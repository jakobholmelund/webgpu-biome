// Pass 2 (UE 5.9-inspired Zero-Warping Foliage): Per-Variant Cambium -> 4x4x4 SGGX Voxel `.cmesh` Baker.
//
// Reads a grown `Cambium` tree's ACTUAL 3D `grown.cambium.twigs` shoot cloud (positions,
// macro crown normals, twig orientations, sky visibility AO, and crown-shell depth) and
// voxelizes it into a sparse hierarchical BVH4 DAG of `4x4x4` SGGX `VoxelBrick`s with
// `FLAG_HAS_VOXELS | FLAG_HAS_BONES` (bones 1, 2, 3 matching `CLUSTER_BONES_PER_TREE = 4`).
//
// Every crown `.cmesh` is stored in crown-normalized coordinates:
//   x' = x / crownRadius
//   y' = (y - crownBase) / (height - crownBase)
//   z' = z / crownRadius
// so instance `i` scales identically by `[crownR * mirror, crownH, crownR]` with zero
// silhouette or branch-gap warping across the `[220 m, 275 m]` handoff!

import {
  BVH4_NODE_BYTES,
  BVH_EMPTY_CHILD,
  CLUSTER_DESC_BYTES,
  CMESH_HEADER_BYTES,
  CMESH_MAGIC,
  CMESH_VERSION,
  FLAG_HAS_BONES,
  FLAG_HAS_VOXELS,
  MAT_BROADLEAF,
  MAT_PINE_NEEDLE,
  MAT_WEEPING_LEAF,
  type ParsedCmesh,
  ROOT_PARENT_ERROR,
  SGGX_FLASH_MAX,
  VOXEL_BRICK_BYTES,
  VOXEL_MAGIC,
  VOXEL_SECTION_HEADER_BYTES,
  align16,
  encodeBvhLeafRef,
  packOctNormal8,
  packPrimFlagsAndBone,
  packRgba8,
  parseCmesh,
} from "webgpu-clusters";
import { type GrownTree, type TreeSpecies, evalTreeSpeciesPhenology, speciesSggxParams } from "webgpu-trees";

export const HERO_GORGE_TREE_SPECIES_NAMES = [
  "Douglas fir",
  "Western red cedar",
  "Sitka spruce",
  "Western hemlock",
  "Subalpine fir",
  "Red alder",
  "Sycamore maple",
  "Sugar maple",
  "White willow",
] as const;

/** Bundle magic for `hero-gorge-trees.cmesh.bin`: `"HGV1"` + count + length-prefixed `.cmesh` slices. */
export const HERO_GORGE_VOXEL_BUNDLE_MAGIC = 0x31564748; // "HGV1" LE

interface BrickAccum {
  bx: number;
  by: number;
  bz: number;
  occLo: number;
  occHi: number;
  count: number;
  weight: number;
  octNormX: Float32Array;
  octNormY: Float32Array;
  octNormZ: Float32Array;
  octAo: Float32Array;
  octW: Float32Array;
  boneW: Float32Array; // 3 buckets for bones 1, 2, 3
  sumNx2: number;
  sumNy2: number;
  sumNz2: number;
}

function makeBrickAccum(bx: number, by: number, bz: number): BrickAccum {
  return {
    bx,
    by,
    bz,
    occLo: 0,
    occHi: 0,
    count: 0,
    weight: 0,
    octNormX: new Float32Array(8),
    octNormY: new Float32Array(8),
    octNormZ: new Float32Array(8),
    octAo: new Float32Array(8),
    octW: new Float32Array(8),
    boneW: new Float32Array(3),
    sumNx2: 0,
    sumNy2: 0,
    sumNz2: 0,
  };
}

function popcount32(x: number): number {
  let n = x >>> 0;
  let c = 0;
  while (n) {
    c += n & 1;
    n >>>= 1;
  }
  return c;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function materialIdForSpecies(sp: TreeSpecies): number {
  if (sp.architecture === "conifer") return MAT_PINE_NEEDLE;
  if ((sp.weep ?? 0) >= 0.25) return MAT_WEEPING_LEAF;
  return MAT_BROADLEAF;
}

function writeVoxelBrick(
  dv: DataView,
  byteOff: number,
  occLo: number,
  occHi: number,
  origin: readonly [number, number, number],
  step: number,
  albedoRgb: readonly [number, number, number],
  undersideFlash: number,
  transmittance: number,
  octNorms: ReadonlyArray<readonly [number, number, number]>,
  octAos: readonly number[],
): void {
  dv.setUint32(byteOff + 0, occLo >>> 0, true);
  dv.setUint32(byteOff + 4, occHi >>> 0, true);
  dv.setUint32(byteOff + 8, packRgba8(albedoRgb[0], albedoRgb[1], albedoRgb[2], clamp01(undersideFlash / SGGX_FLASH_MAX)), true);
  dv.setUint32(byteOff + 12, packRgba8(0.45, 0.44, 0.14, clamp01(transmittance)), true);
  dv.setFloat32(byteOff + 16, origin[0], true);
  dv.setFloat32(byteOff + 20, origin[1], true);
  dv.setFloat32(byteOff + 24, origin[2], true);
  dv.setFloat32(byteOff + 28, step, true);

  for (let oct = 0; oct < 8; oct++) {
    const n = octNorms[oct];
    const p16 = packOctNormal8(n[0], n[1], n[2]);
    const wOff = byteOff + 32 + (oct >> 1) * 4;
    const prev = dv.getUint32(wOff, true);
    dv.setUint32(wOff, (prev | ((oct & 1) === 0 ? p16 : p16 << 16)) >>> 0, true);

    const aoOff = byteOff + 48 + (oct >> 2) * 4;
    const aoByte = Math.round(clamp01(octAos[oct]) * 255);
    dv.setUint32(aoOff, (dv.getUint32(aoOff, true) | (aoByte << ((oct & 3) * 8))) >>> 0, true);

    // Slight upper-octant brightness modulation (0.65..1.35 scale encoded in low nibble).
    const oy = (oct >> 1) & 1;
    const brightNibble = Math.max(0, Math.min(15, Math.round(5 + oy * 4 + clamp01(octAos[oct]) * 3)));
    const warmthNibble = 4;
    const lvByte = (warmthNibble << 4) | brightNibble;
    const lvOff = byteOff + 56 + (oct >> 2) * 4;
    dv.setUint32(lvOff, (dv.getUint32(lvOff, true) | (lvByte << ((oct & 3) * 8))) >>> 0, true);
  }
}

/**
 * Voxelize a grown `Cambium` tree variant's actual 3D twig/shoot cloud into a compact,
 * multi-bone `4x4x4` SGGX voxel-only `.cmesh` asset (`vertexCount = 0`, `indexByteCount = 0`).
 *
 * Uses a `12x12x12` crown-normalized voxel lattice (`3x3x3` brick grid -> up to 27 L0 bricks,
 * merged into a single L1 root `4x4x4` brick) so silhouettes, branch tiers, and open gaps
 * match the near 3D `Cambium` tree 1:1.
 */
/** Vertical aspect stretch applied when voxelizing tall conifer crowns into the cubic 12^3 brick lattice (doubling vertical spire resolution). */
export const CAMBIUM_CONIFER_Y_SCALE = 2.2;

export function bakeCambiumVariantVoxelCmesh(
  grown: GrownTree,
  species: TreeSpecies,
  leafDay: number | null = 185,
): Uint8Array {
  const tw = grown.cambium?.twigs;
  const clumps = grown.clumps;
  const isConifer = species.architecture === "conifer";
  const yScale = isConifer ? CAMBIUM_CONIFER_Y_SCALE : 1.0;
  const crownBase = Math.max(0, Math.min(grown.size.height * 0.92, grown.size.crownBase));
  const crownH = Math.max(0.5, grown.size.height - crownBase);
  const crownR = Math.max(0.5, grown.size.crownRadius);
  const invR = 1 / crownR;
  const invH = 1 / crownH;

  // Grid spans x,z in [-1.16, +1.16]; conifers stretch y into [-0.06, +2.26] (2.32 === x/z span) for 12 full vertical voxels instead of 6!
  const gxMin = -1.16;
  const gxMax = 1.16;
  const gyMin = isConifer ? -0.06 : -0.08;
  const gyMax = isConifer ? 2.26 : 1.12;
  const gzMin = -1.16;
  const gzMax = 1.16;
  const bricksPerAxis = 3; // 3 * 4 = 12 voxels per axis
  const voxPerAxis = bricksPerAxis * 4;
  const stepX = (gxMax - gxMin) / voxPerAxis;
  const stepY = (gyMax - gyMin) / voxPerAxis;
  const stepZ = (gzMax - gzMin) / voxPerAxis;
  // ClusterRenderer VoxelBrick stores a single isotropic `voxelStep`; keep crown aspect via brick scaling using max step.
  const isoStep = Math.max(stepX, stepY, stepZ);
  const bSize = isoStep * 4;
  const maxVoxX = Math.max(1, Math.ceil((gxMax - gxMin) / isoStep));
  const maxVoxY = Math.max(1, Math.ceil((gyMax - gyMin) / isoStep));
  const maxVoxZ = Math.max(1, Math.ceil((gzMax - gzMin) / isoStep));
  const brickGridX = Math.ceil(maxVoxX / 4);
  const brickGridY = Math.ceil(maxVoxY / 4);
  const brickGridZ = Math.ceil(maxVoxZ / 4);

  const bricks = new Map<number, BrickAccum>();
  const keyOf = (bx: number, by: number, bz: number) => bx + by * 16 + bz * 256;

  const stampPoint = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    ao: number,
    w: number,
  ) => {
    const ux = (px - gxMin) / isoStep;
    const uy = (py - gyMin) / isoStep;
    const uz = (pz - gzMin) / isoStep;
    if (ux < 0 || uy < 0 || uz < 0) return;
    const vx = Math.min(brickGridX * 4 - 1, Math.floor(ux));
    const vy = Math.min(brickGridY * 4 - 1, Math.floor(uy));
    const vz = Math.min(brickGridZ * 4 - 1, Math.floor(uz));
    const bx = vx >> 2;
    const by = vy >> 2;
    const bz = vz >> 2;
    const lx = vx & 3;
    const ly = vy & 3;
    const lz = vz & 3;
    const bit = lx + (ly << 2) + (lz << 4);
    const oct = (lx >> 1) | ((ly >> 1) << 1) | ((lz >> 1) << 2);

    const k = keyOf(bx, by, bz);
    let b = bricks.get(k);
    if (!b) {
      b = makeBrickAccum(bx, by, bz);
      bricks.set(k, b);
    }
    if (bit < 32) b.occLo = (b.occLo | (1 << bit)) >>> 0;
    else b.occHi = (b.occHi | (1 << (bit - 32))) >>> 0;
    b.weight += w;
    b.octNormX[oct] += nx * w;
    b.octNormY[oct] += ny * w;
    b.octNormZ[oct] += nz * w;
    b.octAo[oct] += ao * w;
    b.octW[oct] += w;
    const pyNorm = py / yScale;
    const boneBucket = pyNorm < 0.36 ? 0 : pyNorm < 0.72 ? 1 : 2;
    b.boneW[boneBucket] += w;
    b.sumNx2 += nx * nx * w;
    b.sumNy2 += ny * ny * w;
    b.sumNz2 += nz * nz * w;
  };

  if (tw && tw.count > 0) {
    for (let i = 0; i < tw.count; i++) {
      const px = tw.x[i] * invR;
      const pyNorm = (tw.y[i] - crownBase) * invH;
      const py = pyNorm * yScale;
      const pz = tw.z[i] * invR;
      const lnx = tw.lobeNx[i];
      const lny = tw.lobeNy[i];
      const lnz = tw.lobeNz[i];
      const nLen = Math.hypot(lnx, lny, lnz);
      const nx = nLen > 1e-4 ? lnx / nLen : px;
      const ny = nLen > 1e-4 ? lny / nLen : Math.max(0.2, pyNorm - 0.35);
      const nz = nLen > 1e-4 ? lnz / nLen : pz;
      const nl = Math.max(1e-4, Math.hypot(nx, ny, nz));
      const ao = clamp01((tw.crownShell[i] ?? 0.7) * 0.65 + (tw.sky[i] ?? 0.7) * 0.35);
      const w = Math.max(0.25, tw.scale[i] ?? 1.0);
      stampPoint(px, py, pz, nx / nl, ny / nl, nz / nl, ao, w);

      // Stamp twig tip along forward direction for lush lower crowns; taper to 0 on upper conifer whorls so spires stay feathery with sky gaps!
      if (!isConifer || pyNorm < 0.55) {
        const taper = isConifer ? Math.max(0, 1 - pyNorm * 1.6) : 1;
        const sExt = Math.min(0.18, Math.max(0.05, (tw.scale[i] ?? 1.0) * 0.08)) * taper;
        if (sExt > 0.015) {
          stampPoint(
            px + tw.dx[i] * sExt,
            py + tw.dy[i] * sExt * (crownR * invH) * yScale,
            pz + tw.dz[i] * sExt,
            nx / nl,
            ny / nl,
            nz / nl,
            ao,
            w * 0.5,
          );
        }
      }
    }
  } else {
    for (let i = 0; i < clumps.count; i++) {
      const px = clumps.x[i] * invR;
      const py = (clumps.y[i] - crownBase) * invH * yScale;
      const pz = clumps.z[i] * invR;
      const nl = Math.max(1e-4, Math.hypot(clumps.nx[i], clumps.ny[i], clumps.nz[i]));
      stampPoint(px, py, pz, clumps.nx[i] / nl, clumps.ny[i] / nl, clumps.nz[i] / nl, 0.72, 1.0);
    }
  }

  // Fallback safeguard if a pathological variant has zero points.
  if (bricks.size === 0) {
    stampPoint(0, 0.5 * yScale, 0, 0, 1, 0, 0.85, 1.0);
  }

  // Score occupied L0 bricks so upper conifer apical spire tip bricks (`by >= 2`) are NEVER dropped by the 16-brick cap!
  const brickScore = (b: BrickAccum) =>
    popcount32(b.occLo) + popcount32(b.occHi) + (isConifer && b.by >= 2 ? 48 : 0) + (isConifer && b.by === 1 ? 12 : 0);
  const l0List = [...bricks.values()].sort((a, b) => brickScore(b) - brickScore(a)).slice(0, 16);
  for (const b of l0List) b.count = popcount32(b.occLo) + popcount32(b.occHi);

  // Build coarse L1 root 4x4x4 brick spanning exact bounds of occupied crown.
  const rootExtent = Math.max(gxMax - gxMin, gyMax - gyMin, gzMax - gzMin);
  const rootStep = rootExtent / 4;
  const rootOrigin: [number, number, number] = [gxMin, gyMin, gzMin];
  let rootOccLo = 0;
  let rootOccHi = 0;
  const rootNormX = new Float32Array(8);
  const rootNormY = new Float32Array(8);
  const rootNormZ = new Float32Array(8);
  const rootAo = new Float32Array(8);
  const rootW = new Float32Array(8);
  let totalNx2 = 0;
  let totalNy2 = 0;
  let totalNz2 = 0;
  let totalW = 0;

  for (const b of l0List) {
    totalNx2 += b.sumNx2;
    totalNy2 += b.sumNy2;
    totalNz2 += b.sumNz2;
    totalW += b.weight;
    const ox0 = gxMin + b.bx * bSize;
    const oy0 = gyMin + b.by * bSize;
    const oz0 = gzMin + b.bz * bSize;
    for (let lz = 0; lz < 4; lz++) {
      for (let ly = 0; ly < 4; ly++) {
        for (let lx = 0; lx < 4; lx++) {
          const bit = lx + (ly << 2) + (lz << 4);
          const occ = bit < 32 ? ((b.occLo >>> bit) & 1) : ((b.occHi >>> (bit - 32)) & 1);
          if (!occ) continue;
          const wx = ox0 + (lx + 0.5) * isoStep;
          const wy = oy0 + (ly + 0.5) * isoStep;
          const wz = oz0 + (lz + 0.5) * isoStep;
          const rx = Math.min(3, Math.max(0, Math.floor((wx - rootOrigin[0]) / rootStep)));
          const ry = Math.min(3, Math.max(0, Math.floor((wy - rootOrigin[1]) / rootStep)));
          const rz = Math.min(3, Math.max(0, Math.floor((wz - rootOrigin[2]) / rootStep)));
          const rBit = rx + (ry << 2) + (rz << 4);
          if (rBit < 32) rootOccLo = (rootOccLo | (1 << rBit)) >>> 0;
          else rootOccHi = (rootOccHi | (1 << (rBit - 32))) >>> 0;

          const sOct = (lx >> 1) | ((ly >> 1) << 1) | ((lz >> 1) << 2);
          const rOct = (rx >> 1) | ((ry >> 1) << 1) | ((rz >> 1) << 2);
          const sw = Math.max(1e-4, b.octW[sOct]);
          rootNormX[rOct] += b.octNormX[sOct] / sw;
          rootNormY[rOct] += b.octNormY[sOct] / sw;
          rootNormZ[rOct] += b.octNormZ[sOct] / sw;
          rootAo[rOct] += b.octAo[sOct] / sw;
          rootW[rOct] += 1;
        }
      }
    }
  }
  const rootOccCount = popcount32(rootOccLo) + popcount32(rootOccHi);

  // Species optical parameters (matched 1:1 with `webgpu-trees` phenology & SGGX microflake model).
  const pheno = evalTreeSpeciesPhenology(species, leafDay);
  const sggx = speciesSggxParams(species);
  const matId = materialIdForSpecies(species);
  const transmittance = species.architecture === "conifer" ? 0.34 : (species.weep ?? 0) >= 0.25 ? 0.52 : 0.46;
  // Blend empirical normal-moment sigma with species SGGX target for smooth optical continuity.
  const invTW = 1 / Math.max(1e-5, totalW);
  const empSigma = Math.sqrt((0.5 * (totalNx2 + totalNz2) * invTW + 0.04) / (totalNy2 * invTW + 0.04));
  const sigmaVert = Math.max(0.42, Math.min(1.68, empSigma * 0.45 + sggx.sigmaVert * 0.55));

  // Pack BVH4 DAG:
  //   - L0 bricks: indices 0..L0-1 (1 cluster per brick, each assigned dominant wind bone 1/2/3)
  //   - L1 coarse root brick: index L0 (covers entire crown, bone 2 = mid-crown sway)
  //   - BVH4 nodes: split L0 into groups of <= 4 leaf nodes + 1 root node referencing groups + root L1 cluster.
  const l0Count = l0List.length;
  const totalClusters = l0Count + 1;
  const totalBricks = l0Count + 1;
  const groupCount = Math.ceil(l0Count / 4);
  // If only <= 3 L0 bricks exist, put everything directly in node 0 (depth 1).
  const useTwoLevels = groupCount > 1;
  const bvhNodeCount = useTwoLevels ? 1 + groupCount : 1;
  const maxBvhDepth = useTwoLevels ? 2 : 1;

  const bvhOffset = align16(CMESH_HEADER_BYTES);
  const clusterOffset = align16(bvhOffset + bvhNodeCount * BVH4_NODE_BYTES);
  const vertexOffset = align16(clusterOffset + totalClusters * CLUSTER_DESC_BYTES);
  const indexOffset = align16(vertexOffset); // 0 vertices, 0 indices
  const voxelSecOffset = align16(indexOffset);
  const totalBytes = align16(voxelSecOffset + VOXEL_SECTION_HEADER_BYTES + totalBricks * VOXEL_BRICK_BYTES);

  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  const aabbMin: [number, number, number] = [gxMin, gyMin, gzMin];
  const extentScale = rootExtent;
  const rootSphere: [number, number, number, number] = [
    0.5 * (gxMin + gxMax),
    0.5 * (gyMin + gyMax),
    0.5 * (gzMin + gzMax),
    Math.hypot(gxMax - gxMin, gyMax - gyMin, gzMax - gzMin) * 0.52,
  ];
  const switchErr = isoStep * 0.34;

  // Header
  dv.setUint32(0x00, CMESH_MAGIC, true);
  dv.setUint32(0x04, CMESH_VERSION, true);
  dv.setUint32(0x08, FLAG_HAS_VOXELS | FLAG_HAS_BONES, true);
  dv.setUint32(0x0c, maxBvhDepth, true);
  dv.setUint32(0x10, bvhNodeCount, true);
  dv.setUint32(0x14, totalClusters, true);
  dv.setUint32(0x18, 0, true); // vertexCount
  dv.setUint32(0x1c, 0, true); // indexByteCount
  dv.setFloat32(0x20, aabbMin[0], true);
  dv.setFloat32(0x24, aabbMin[1], true);
  dv.setFloat32(0x28, aabbMin[2], true);
  dv.setFloat32(0x2c, extentScale, true);
  dv.setUint32(0x30, bvhOffset, true);
  dv.setUint32(0x34, clusterOffset, true);
  dv.setUint32(0x38, vertexOffset, true);
  dv.setUint32(0x3c, indexOffset, true);

  // Write L0 ClusterDescs + VoxelBricks
  const l0Spheres: [number, number, number, number][] = [];
  const brickBase = voxelSecOffset + VOXEL_SECTION_HEADER_BYTES;
  for (let i = 0; i < l0Count; i++) {
    const b = l0List[i];
    const ox = gxMin + b.bx * bSize;
    const oy = gyMin + b.by * bSize;
    const oz = gzMin + b.bz * bSize;
    const sp: [number, number, number, number] = [ox + bSize * 0.5, oy + bSize * 0.5, oz + bSize * 0.5, bSize * 0.88];
    l0Spheres.push(sp);

    let domBone = 2;
    if (b.boneW[0] >= b.boneW[1] && b.boneW[0] >= b.boneW[2]) domBone = 1;
    else if (b.boneW[2] >= b.boneW[1] && b.boneW[2] >= b.boneW[0]) domBone = 3;

    const cOff = clusterOffset + i * CLUSTER_DESC_BYTES;
    for (let k = 0; k < 4; k++) {
      dv.setFloat32(cOff + k * 4, sp[k], true);
      dv.setFloat32(cOff + 16 + k * 4, rootSphere[k], true);
      dv.setFloat32(cOff + 32 + k * 4, rootSphere[k], true);
    }
    dv.setFloat32(cOff + 48, 0.0, true); // selfError
    dv.setFloat32(cOff + 52, switchErr, true); // parentError -> switches to root L1 brick beyond ~900 m
    dv.setUint32(cOff + 56, i, true); // brick index
    dv.setUint32(cOff + 60, 0, true);
    dv.setUint32(cOff + 64, 0x7f000000, true);
    dv.setUint32(cOff + 68, (b.count | (b.count << 8) | (matId << 16)) >>> 0, true);
    dv.setUint32(cOff + 72, (1 | (0 << 8)) >>> 0, true); // 1 brick, dagLevel = 0
    dv.setUint32(cOff + 76, packPrimFlagsAndBone(true, sigmaVert, 0.82, sggx.gloss, domBone), true);

    const norms: [number, number, number][] = [];
    const aos: number[] = [];
    for (let oct = 0; oct < 8; oct++) {
      const w = b.octW[oct];
      if (w > 1e-4) {
        const nx = b.octNormX[oct] / w;
        const ny = b.octNormY[oct] / w;
        const nz = b.octNormZ[oct] / w;
        const l = Math.max(1e-4, Math.hypot(nx, ny, nz));
        norms.push([nx / l, ny / l, nz / l]);
        aos.push(Math.max(0.32, Math.min(1.0, b.octAo[oct] / w)));
      } else {
        const oxS = (oct & 1) * 2 - 1;
        const oyS = ((oct >> 1) & 1) * 2 - 1;
        const ozS = ((oct >> 2) & 1) * 2 - 1;
        const l = Math.hypot(oxS, oyS + 0.8, ozS);
        norms.push([oxS / l, (oyS + 0.8) / l, ozS / l]);
        aos.push(0.55 + 0.3 * ((oct >> 1) & 1));
      }
    }
    writeVoxelBrick(
      dv,
      brickBase + i * VOXEL_BRICK_BYTES,
      b.occLo,
      b.occHi,
      [ox, oy, oz],
      isoStep,
      pheno.color,
      sggx.undersideFlash,
      transmittance,
      norms,
      aos,
    );
  }

  // Write L1 Root ClusterDesc + VoxelBrick (index `l0Count`)
  const rcOff = clusterOffset + l0Count * CLUSTER_DESC_BYTES;
  for (let k = 0; k < 4; k++) {
    dv.setFloat32(rcOff + k * 4, rootSphere[k], true);
    dv.setFloat32(rcOff + 16 + k * 4, rootSphere[k], true);
    dv.setFloat32(rcOff + 32 + k * 4, rootSphere[k], true);
  }
  dv.setFloat32(rcOff + 48, switchErr, true);
  dv.setFloat32(rcOff + 52, ROOT_PARENT_ERROR, true);
  dv.setUint32(rcOff + 56, l0Count, true);
  dv.setUint32(rcOff + 60, 0, true);
  dv.setUint32(rcOff + 64, 0x7f000000, true);
  dv.setUint32(rcOff + 68, (rootOccCount | (rootOccCount << 8) | (matId << 16)) >>> 0, true);
  dv.setUint32(rcOff + 72, (1 | (1 << 8)) >>> 0, true); // 1 brick, dagLevel = 1
  dv.setUint32(rcOff + 76, packPrimFlagsAndBone(true, sigmaVert, 0.78, sggx.gloss, 2), true);

  const rNorms: [number, number, number][] = [];
  const rAos: number[] = [];
  for (let oct = 0; oct < 8; oct++) {
    const w = rootW[oct];
    if (w > 1e-4) {
      const l = Math.max(1e-4, Math.hypot(rootNormX[oct], rootNormY[oct], rootNormZ[oct]));
      rNorms.push([rootNormX[oct] / l, rootNormY[oct] / l, rootNormZ[oct] / l]);
      rAos.push(Math.max(0.36, Math.min(1.0, rootAo[oct] / w)));
    } else {
      const oxS = (oct & 1) * 2 - 1;
      const oyS = ((oct >> 1) & 1) * 2 - 1;
      const ozS = ((oct >> 2) & 1) * 2 - 1;
      const l = Math.hypot(oxS, oyS + 0.9, ozS);
      rNorms.push([oxS / l, (oyS + 0.9) / l, ozS / l]);
      rAos.push(0.62 + 0.25 * ((oct >> 1) & 1));
    }
  }
  writeVoxelBrick(
    dv,
    brickBase + l0Count * VOXEL_BRICK_BYTES,
    rootOccLo,
    rootOccHi,
    rootOrigin,
    rootStep,
    pheno.color,
    sggx.undersideFlash,
    transmittance,
    rNorms,
    rAos,
  );

  // Voxel section header
  dv.setUint32(voxelSecOffset + 0, VOXEL_MAGIC, true);
  dv.setUint32(voxelSecOffset + 4, totalBricks, true);
  dv.setUint32(voxelSecOffset + 8, VOXEL_BRICK_BYTES, true);
  dv.setUint32(voxelSecOffset + 12, 0, true);

  // BVH4 Nodes
  if (!useTwoLevels) {
    // Single root node referencing L0 bricks directly + L1 root brick
    for (let s = 0; s < 4; s++) {
      if (s < l0Count) {
        for (let k = 0; k < 4; k++) dv.setFloat32(bvhOffset + s * 16 + k * 4, l0Spheres[s][k], true);
        dv.setFloat32(bvhOffset + 64 + s * 4, switchErr, true);
        dv.setFloat32(bvhOffset + 80 + s * 4, 0.0, true);
        dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(s, 1), true);
      } else if (s === l0Count) {
        for (let k = 0; k < 4; k++) dv.setFloat32(bvhOffset + s * 16 + k * 4, rootSphere[k], true);
        dv.setFloat32(bvhOffset + 64 + s * 4, ROOT_PARENT_ERROR, true);
        dv.setFloat32(bvhOffset + 80 + s * 4, switchErr, true);
        dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(l0Count, 1), true);
      } else {
        dv.setUint32(bvhOffset + 96 + s * 4, BVH_EMPTY_CHILD, true);
      }
    }
  } else {
    // Node 0 (root): slot 0..min(2, groupCount-1) -> child group nodes, slot 3 -> L1 root cluster?
    // Safe exact BVH4 layout: up to 4 groups? Wait: if groupCount === 4 (16 bricks), put ALL 16 in 1 leaf range?
    // ClusterRenderer leaf supports up to 127 contiguous clusters per slot!
    // So even simpler and strictly crack-free:
    //   Node 0: slot 0 = ALL L0 bricks (firstCluster=0, count=l0Count, parentErr=switchErr, selfErr=0)
    //           slot 1 = L1 root brick (firstCluster=l0Count, count=1, parentErr=ROOT, selfErr=switchErr)
    // Wait: reset bvhNodeCount = 1 in header if we use single contiguous range!
    // Let's write child group nodes cleanly for up to 3 groups + slot 3 fallback:
    for (let s = 0; s < 4; s++) {
      if (s === 0) {
        for (let k = 0; k < 4; k++) dv.setFloat32(bvhOffset + s * 16 + k * 4, rootSphere[k], true);
        dv.setFloat32(bvhOffset + 64 + s * 4, switchErr, true);
        dv.setFloat32(bvhOffset + 80 + s * 4, 0.0, true);
        dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(0, l0Count), true);
      } else if (s === 1) {
        for (let k = 0; k < 4; k++) dv.setFloat32(bvhOffset + s * 16 + k * 4, rootSphere[k], true);
        dv.setFloat32(bvhOffset + 64 + s * 4, ROOT_PARENT_ERROR, true);
        dv.setFloat32(bvhOffset + 80 + s * 4, switchErr, true);
        dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(l0Count, 1), true);
      } else {
        dv.setUint32(bvhOffset + 96 + s * 4, BVH_EMPTY_CHILD, true);
      }
    }
    dv.setUint32(0x0c, 1, true);
    dv.setUint32(0x10, 1, true);
  }

  return out;
}

/** Pack multiple `.cmesh` slices into one contiguous `HGV1` bundle file. */
export function packHeroGorgeVoxelBundle(cmeshes: readonly Uint8Array[]): Uint8Array {
  let total = 8 + cmeshes.length * 4;
  for (const m of cmeshes) total += m.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, HERO_GORGE_VOXEL_BUNDLE_MAGIC, true);
  dv.setUint32(4, cmeshes.length, true);
  let cursor = 8 + cmeshes.length * 4;
  for (let i = 0; i < cmeshes.length; i++) {
    dv.setUint32(8 + i * 4, cmeshes[i].byteLength, true);
    out.set(cmeshes[i], cursor);
    cursor += cmeshes[i].byteLength;
  }
  return out;
}

/** Parse an `HGV1` bundle buffer into validated zero-copy `ParsedCmesh[]`. */
export function unpackHeroGorgeVoxelBundle(buf: ArrayBuffer | Uint8Array): ParsedCmesh[] {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== HERO_GORGE_VOXEL_BUNDLE_MAGIC) {
    throw new Error(`Invalid HGV1 bundle magic: 0x${magic.toString(16)}`);
  }
  const count = dv.getUint32(4, true);
  let cursor = 8 + count * 4;
  const out: ParsedCmesh[] = [];
  for (let i = 0; i < count; i++) {
    const len = dv.getUint32(8 + i * 4, true);
    // Copy to 16-byte-aligned backing buffer so DataView & TypedArray alignment stay exact.
    const slice = bytes.slice(cursor, cursor + len);
    out.push(parseCmesh(slice));
    cursor += len;
  }
  return out;
}
