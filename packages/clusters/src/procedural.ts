// Lightweight pure-TypeScript procedural `.cmesh` v1 builder for unit tests and asset-free fallbacks.
// For high-poly (100k–2M+ tri) assets, use `tooling/cluster-baker` (Rust + meshopt clusterlod).

import {
  BONE_UNSKINNED,
  BVH4_NODE_BYTES,
  BVH_EMPTY_CHILD,
  CLUSTER_DESC_BYTES,
  CLUSTER_FLAG_VOXEL,
  CMESH_HEADER_BYTES,
  CMESH_MAGIC,
  CMESH_VERSION,
  FLAG_HAS_UVS,
  FLAG_HAS_VOXELS,
  MAT_PINE_NEEDLE,
  PACKED_VERTEX_BYTES,
  type ParsedCmesh,
  ROOT_PARENT_ERROR,
  VOXEL_BRICK_BYTES,
  VOXEL_MAGIC,
  VOXEL_SECTION_HEADER_BYTES,
  align4,
  align16,
  dequantizePos21,
  encodeBvhLeafRef,
  packOctNormal,
  packOctNormal8,
  packPos21Bits,
  packPrimFlagsAndBone,
  packRgba8,
  packUvF16,
  parseCmesh,
  quantizePos21,
  unpackOctNormal,
  unpackPos21Bits,
} from "./format.ts";

function rockPos(dx: number, dy: number, dz: number, radius: number, seed: number): [number, number, number] {
  const len = Math.max(1e-8, Math.hypot(dx, dy, dz));
  const x = dx / len;
  const y = dy / len;
  const z = dz / len;
  const s = seed * 0.137;
  const ridge =
    Math.sin(x * 4.3 + s) * Math.cos(z * 3.9 - s) * 0.18 +
    Math.sin(y * 9.5 + x * 2.1) * 0.08 +
    Math.cos(x * 11.0 - y * 7.0 + z * 8.0) * 0.04;
  const r = radius * Math.max(0.45, 1 + ridge);
  return [x * r * 1.15, (y * r + radius * 0.65) * 1.25, z * r * 0.9];
}

function unitRockPos(dx: number, dy: number, dz: number, _radius: number, seed: number): [number, number, number] {
  const len = Math.max(1e-8, Math.hypot(dx, dy, dz));
  const x = dx / len;
  const y = dy / len;
  const z = dz / len;
  const s = seed * 0.213;
  const plan = Math.pow(Math.pow(Math.abs(x), 3.0) + Math.pow(Math.abs(z), 3.0), 1 / 3);
  const sq = Math.pow(Math.max(1e-6, Math.pow(plan, 5.5) + Math.pow(Math.abs(y), 5.5)), -1 / 5.5);
  const ridge =
    Math.sin(x * 3.8 + s) * Math.cos(z * 3.5 - s) * 0.14 +
    Math.sin(y * 7.5 + x * 2.3) * 0.06 +
    Math.cos(x * 9.5 - y * 6.0 + z * 7.2) * 0.03;
  const d = Math.max(0.5, 1 + ridge);
  let px = x * sq * d;
  const pyRaw = y * sq * d;
  let pz = z * sq * d * (z < 0 ? 0.95 : 0.78);
  const py = pyRaw >= 0 ? pyRaw * 0.92 : pyRaw * 0.40;
  px = Math.max(-1.05, Math.min(1.05, px));
  pz = Math.max(-1.02, Math.min(0.88, pz));
  return [px, Math.max(-0.42, Math.min(1.02, py)), pz];
}

interface BuiltCluster {
  positions: [number, number, number][];
  normals: [number, number, number][];
  uvs: [number, number][];
  indices: number[];
  dagLevel: number;
  groupId: number;
  selfError: number;
  parentError: number;
  cullSphere: [number, number, number, number];
  selfGroupSphere: [number, number, number, number];
  parentGroupSphere: [number, number, number, number];
}

function sphereOf(points: readonly [number, number, number][]): [number, number, number, number] {
  let cx = 0, cy = 0, cz = 0;
  for (const p of points) {
    cx += p[0]; cy += p[1]; cz += p[2];
  }
  const n = Math.max(1, points.length);
  cx /= n; cy /= n; cz /= n;
  let r = 0;
  for (const p of points) {
    const d = Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
    if (d > r) r = d;
  }
  return [cx, cy, cz, r * (1 + 1e-4) + 1e-5];
}

function buildFaceMesh(
  subdiv: number,
  radius: number,
  seed: number,
  unitSpace = false,
): {
  positions: [number, number, number][];
  normals: [number, number, number][];
  uvs: [number, number][];
  faceQuads: [number, number, number, number][][];
} {
  // 6 cube faces with outward CCW winding
  const faces: [[number, number, number], [number, number, number], [number, number, number]][] = [
    [[1, -1, 1], [0, 0, -2], [0, 2, 0]],
    [[-1, -1, -1], [0, 0, 2], [0, 2, 0]],
    [[-1, 1, 1], [2, 0, 0], [0, 0, -2]],
    [[-1, -1, -1], [2, 0, 0], [0, 0, 2]],
    [[-1, -1, 1], [2, 0, 0], [0, 2, 0]],
    [[1, -1, -1], [-2, 0, 0], [0, 2, 0]],
  ];

  const vidMap = new Map<string, number>();
  const positions: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const allIndices: number[] = [];
  const faceQuads: [number, number, number, number][][] = [];

  for (const [start, uStep, vStep] of faces) {
    const row = subdiv + 1;
    const grid = new Int32Array(row * row);
    for (let v = 0; v <= subdiv; v++) {
      for (let u = 0; u <= subdiv; u++) {
        const gx = Math.round(start[0] * subdiv + u * uStep[0] + v * vStep[0]);
        const gy = Math.round(start[1] * subdiv + u * uStep[1] + v * vStep[1]);
        const gz = Math.round(start[2] * subdiv + u * uStep[2] + v * vStep[2]);
        const key = `${gx},${gy},${gz}`;
        let id = vidMap.get(key);
        if (id === undefined) {
          id = positions.length;
          vidMap.set(key, id);
          const p = unitSpace ? unitRockPos(gx, gy, gz, radius, seed) : rockPos(gx, gy, gz, radius, seed);
          positions.push(p);
          const uvU = Math.atan2(gz, gx) / (Math.PI * 2) + 0.5;
          if (unitSpace) {
            const h01 = Math.max(0, Math.min(1, (p[1] + 0.42) / 1.44));
            uvs.push([uvU, h01]);
          } else {
            const uvV = (gy / Math.max(1, subdiv)) * 0.5 + 0.5;
            uvs.push([uvU * 3, uvV * 3]);
          }
        }
        grid[v * row + u] = id;
      }
    }
    const quads: [number, number, number, number][] = [];
    for (let v = 0; v < subdiv; v++) {
      for (let u = 0; u < subdiv; u++) {
        const i00 = grid[v * row + u];
        const i10 = grid[v * row + u + 1];
        const i11 = grid[(v + 1) * row + u + 1];
        const i01 = grid[(v + 1) * row + u];
        quads.push([i00, i10, i11, i01]);
        allIndices.push(i00, i10, i11, i00, i11, i01);
      }
    }
    faceQuads.push(quads);
  }

  // Area-weighted smooth vertex normals
  const normals: [number, number, number][] = positions.map(() => [0, 0, 0]);
  for (let i = 0; i < allIndices.length; i += 3) {
    const a = positions[allIndices[i]];
    const b = positions[allIndices[i + 1]];
    const c = positions[allIndices[i + 2]];
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (let k = 0; k < 3; k++) {
      const n = normals[allIndices[i + k]];
      n[0] += nx; n[1] += ny; n[2] += nz;
    }
  }
  for (const n of normals) {
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len > 1e-8) {
      n[0] /= len; n[1] /= len; n[2] /= len;
    } else {
      n[0] = 0; n[1] = 1; n[2] = 0;
    }
  }

  return { positions, normals, uvs, faceQuads };
}

/**
 * Build a valid, 16-byte-aligned 3-level crack-free `.cmesh` v1 binary buffer in pure TypeScript.
 * Level 0: `subdiv=14` (`2,352` tris in 24 clusters), Level 1: `subdiv=7` (`588` tris in 6 clusters),
 * Level 2 (root): `subdiv=2` (`48` tris in 1 cluster).
 * Each LOD level is a complete closed manifold switching atomically as one group so cuts are 100% crack-free.
 */
export function buildProceduralCmesh(radius = 5.0, seed = 42, unitSpace = false): Uint8Array {
  const errScale = unitSpace ? 1.0 : radius;
  const levelSpecs = [
    { subdiv: 14, tile: 7, selfError: 0.0, parentError: errScale * 0.025 },
    { subdiv: 7, tile: 7, selfError: errScale * 0.025, parentError: errScale * 0.14 },
    { subdiv: 2, tile: 2, selfError: errScale * 0.14, parentError: ROOT_PARENT_ERROR },
  ];

  // Collect all level geometries first so mesh-global AABB covers every LOD level identically.
  const levels = levelSpecs.map((spec) => ({
    spec,
    mesh: buildFaceMesh(spec.subdiv, radius, seed, unitSpace),
  }));

  const aabbMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const aabbMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const l of levels) {
    for (const p of l.mesh.positions) {
      for (let k = 0; k < 3; k++) {
        if (p[k] < aabbMin[k]) aabbMin[k] = p[k];
        if (p[k] > aabbMax[k]) aabbMax[k] = p[k];
      }
    }
  }
  const extentScale = Math.max(
    aabbMax[0] - aabbMin[0],
    aabbMax[1] - aabbMin[1],
    aabbMax[2] - aabbMin[2],
    1e-6,
  );

  // Global enclosing sphere shared across atomic level transitions
  const allPts: [number, number, number][] = [];
  for (const l of levels) {
    for (const p of l.mesh.positions) {
      const q = quantizePos21(p[0], p[1], p[2], aabbMin, extentScale);
      allPts.push(dequantizePos21(q[0], q[1], q[2], aabbMin, extentScale));
    }
  }
  const globalSphere = sphereOf(allPts);

  const clusters: BuiltCluster[] = [];
  for (let lvl = 0; lvl < levels.length; lvl++) {
    const { spec, mesh } = levels[lvl];
    if (lvl === levels.length - 1) {
      // Single root cluster containing all 6 faces of subdiv=2 (26 verts, 48 tris)
      const indices: number[] = [];
      for (const quads of mesh.faceQuads) {
        for (const [a, b, c, d] of quads) {
          indices.push(a, b, c, a, c, d);
        }
      }
      clusters.push({
        positions: mesh.positions,
        normals: mesh.normals,
        uvs: mesh.uvs,
        indices,
        dagLevel: lvl,
        groupId: lvl,
        selfError: spec.selfError,
        parentError: spec.parentError,
        cullSphere: globalSphere,
        selfGroupSphere: globalSphere,
        parentGroupSphere: globalSphere,
      });
      continue;
    }

    const tilesPerSide = spec.subdiv / spec.tile;
    for (let f = 0; f < 6; f++) {
      const quads = mesh.faceQuads[f];
      for (let ty = 0; ty < tilesPerSide; ty++) {
        for (let tx = 0; tx < tilesPerSide; tx++) {
          const localMap = new Map<number, number>();
          const cPos: [number, number, number][] = [];
          const cNorm: [number, number, number][] = [];
          const cUv: [number, number][] = [];
          const cIdx: number[] = [];
          const addV = (orig: number) => {
            let l = localMap.get(orig);
            if (l === undefined) {
              l = cPos.length;
              localMap.set(orig, l);
              cPos.push(mesh.positions[orig]);
              cNorm.push(mesh.normals[orig]);
              cUv.push(mesh.uvs[orig]);
            }
            return l;
          };
          for (let qy = ty * spec.tile; qy < (ty + 1) * spec.tile; qy++) {
            for (let qx = tx * spec.tile; qx < (tx + 1) * spec.tile; qx++) {
              const [a, b, c, d] = quads[qy * spec.subdiv + qx];
              const la = addV(a), lb = addV(b), lc = addV(c), ld = addV(d);
              cIdx.push(la, lb, lc, la, lc, ld);
            }
          }
          clusters.push({
            positions: cPos,
            normals: cNorm,
            uvs: cUv,
            indices: cIdx,
            dagLevel: lvl,
            groupId: lvl,
            selfError: spec.selfError,
            parentError: spec.parentError,
            cullSphere: sphereOf(cPos),
            selfGroupSphere: globalSphere,
            parentGroupSphere: globalSphere,
          });
        }
      }
    }
  }

  // Build simple 2-level BVH4: root node 0 has 3 children (one per LOD level; level 0 split into 2 leaves of 12).
  // Leaf slices: [0..12), [12..24), [24..30), [30..31) => all 4 fit directly in root node 0!
  const leafSlices: { first: number; count: number; maxParent: number; minSelf: number }[] = [
    { first: 0, count: 12, maxParent: levelSpecs[0].parentError, minSelf: levelSpecs[0].selfError },
    { first: 12, count: 12, maxParent: levelSpecs[0].parentError, minSelf: levelSpecs[0].selfError },
    { first: 24, count: 6, maxParent: levelSpecs[1].parentError, minSelf: levelSpecs[1].selfError },
    { first: 30, count: 1, maxParent: levelSpecs[2].parentError, minSelf: levelSpecs[2].selfError },
  ];

  // Pack vertices and 4-byte-aligned index bytes
  const packedVerts: number[] = [];
  const indexChunks: Uint8Array[] = [];
  let totalIndexBytes = 0;
  const clusterVertOffsets: number[] = [];
  const clusterTriOffsets: number[] = [];

  for (const c of clusters) {
    clusterVertOffsets.push(packedVerts.length / 4);
    clusterTriOffsets.push(totalIndexBytes);
    for (let i = 0; i < c.positions.length; i++) {
      const p = c.positions[i];
      const q = quantizePos21(p[0], p[1], p[2], aabbMin, extentScale);
      const [pos0, pos1] = packPos21Bits(q[0], q[1], q[2], false);
      const n = c.normals[i];
      const uv = c.uvs[i];
      packedVerts.push(pos0, pos1, packOctNormal(n[0], n[1], n[2]), packUvF16(uv[0], uv[1]));
    }
    const paddedLen = align4(c.indices.length);
    const chunk = new Uint8Array(paddedLen);
    for (let i = 0; i < c.indices.length; i++) chunk[i] = c.indices[i];
    indexChunks.push(chunk);
    totalIndexBytes += paddedLen;
  }

  const bvhNodeCount = 1;
  const bvhBytesLen = bvhNodeCount * BVH4_NODE_BYTES;
  const clusterBytesLen = clusters.length * CLUSTER_DESC_BYTES;
  const vertexBytesLen = (packedVerts.length / 4) * PACKED_VERTEX_BYTES;
  const indexBytesLen = align4(totalIndexBytes);

  const bvhOffset = align16(CMESH_HEADER_BYTES);
  const clusterOffset = align16(bvhOffset + bvhBytesLen);
  const vertexOffset = align16(clusterOffset + clusterBytesLen);
  const indexOffset = align16(vertexOffset + vertexBytesLen);
  const totalBytes = align16(indexOffset + indexBytesLen);

  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  // Header
  dv.setUint32(0x00, CMESH_MAGIC, true);
  dv.setUint32(0x04, CMESH_VERSION, true);
  dv.setUint32(0x08, FLAG_HAS_UVS, true);
  dv.setUint32(0x0c, 1, true); // maxBvhDepth
  dv.setUint32(0x10, bvhNodeCount, true);
  dv.setUint32(0x14, clusters.length, true);
  dv.setUint32(0x18, packedVerts.length / 4, true);
  dv.setUint32(0x1c, indexBytesLen, true);
  dv.setFloat32(0x20, aabbMin[0], true);
  dv.setFloat32(0x24, aabbMin[1], true);
  dv.setFloat32(0x28, aabbMin[2], true);
  dv.setFloat32(0x2c, extentScale, true);
  dv.setUint32(0x30, bvhOffset, true);
  dv.setUint32(0x34, clusterOffset, true);
  dv.setUint32(0x38, vertexOffset, true);
  dv.setUint32(0x3c, indexOffset, true);

  // Root BVH4Node (slot 0)
  for (let s = 0; s < 4; s++) {
    const leaf = leafSlices[s];
    if (!leaf) {
      dv.setUint32(bvhOffset + 96 + s * 4, BVH_EMPTY_CHILD, true);
      continue;
    }
    dv.setFloat32(bvhOffset + s * 16 + 0, globalSphere[0], true);
    dv.setFloat32(bvhOffset + s * 16 + 4, globalSphere[1], true);
    dv.setFloat32(bvhOffset + s * 16 + 8, globalSphere[2], true);
    dv.setFloat32(bvhOffset + s * 16 + 12, globalSphere[3], true);
    dv.setFloat32(bvhOffset + 64 + s * 4, leaf.maxParent, true);
    dv.setFloat32(bvhOffset + 80 + s * 4, leaf.minSelf, true);
    dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(leaf.first, leaf.count), true);
  }

  // ClusterDesc[]
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const b = clusterOffset + i * CLUSTER_DESC_BYTES;
    for (let k = 0; k < 4; k++) {
      dv.setFloat32(b + 0 + k * 4, c.selfGroupSphere[k], true);
      dv.setFloat32(b + 16 + k * 4, c.parentGroupSphere[k], true);
      dv.setFloat32(b + 32 + k * 4, c.cullSphere[k], true);
    }
    dv.setFloat32(b + 48, c.selfError, true);
    dv.setFloat32(b + 52, c.parentError, true);
    dv.setUint32(b + 56, clusterVertOffsets[i], true);
    dv.setUint32(b + 60, clusterTriOffsets[i], true);
    // Degenerate cone (cutoff = 127) since procedural helper doesn't run meshopt bounds
    dv.setUint32(b + 64, 0x7f000000, true);
    const countsAndMat = ((c.positions.length & 0xff) | (((c.indices.length / 3) & 0xff) << 8)) >>> 0;
    dv.setUint32(b + 68, countsAndMat, true);
    dv.setUint32(b + 72, ((c.dagLevel & 0xff) | ((c.groupId & 0xffffff) << 8)) >>> 0, true);
    dv.setUint32(b + 76, 0, true);
  }

  // VertexPool
  for (let i = 0; i < packedVerts.length; i++) {
    dv.setUint32(vertexOffset + i * 4, packedVerts[i], true);
  }

  // IndexPool
  let curIdx = indexOffset;
  for (const chunk of indexChunks) {
    out.set(chunk, curIdx);
    curIdx += chunk.byteLength;
  }

  return out;
}

/**
 * Build a pure-TypeScript unit-rock `.cmesh` v1 asset normalized in `webgpu-rocks` space
 * (`x,z in ~[-1, 1]`, `y in ~[-0.42, 1.02]`, `uv.y = h01`) for instant frame-0 startup and Node tests.
 */
export function buildProceduralUnitRockCmesh(opts?: { seed?: number }): ParsedCmesh {
  return parseCmesh(buildProceduralCmesh(1.0, opts?.seed ?? 77, true));
}

/**
 * Build a pure-TypeScript 2-level hybrid triangle->voxel `.cmesh` asset (`FLAG_HAS_VOXELS`):
 * Level 0 contains 3D double-sided foliage leaf clusters; Level 1 (root) is a `4x4x4` SGGX `VoxelBrick`
 * covering 100% of the leaf volume with strict monotonic `selfError <= tau < parentError`.
 */
export function buildProceduralFoliageCmesh(opts?: {
  radius?: number;
  sigmaVert?: number;
  materialId?: number;
  albedo?: readonly [number, number, number];
}): Uint8Array {
  const rad = opts?.radius ?? 0.9;
  const sigmaVert = opts?.sigmaVert ?? 0.95;
  const matId = opts?.materialId ?? MAT_PINE_NEEDLE;
  const albedo = opts?.albedo ?? [0.11, 0.24, 0.07];

  // Build 16 crossed 3D leaf diamonds inside [-rad, rad]^3 -> 64 verts, 32 tris in 1 Level-0 cluster
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  let occLo = 0;
  let occHi = 0;
  const origin: [number, number, number] = [-rad, -rad, -rad];
  const step = (rad * 2) / 4;

  for (let i = 0; i < 16; i++) {
    const u = ((i * 7 + 3) % 16) / 16;
    const v = ((i * 11 + 5) % 16) / 16;
    const w = ((i * 13 + 1) % 16) / 16;
    const cx = (u * 0.72 + 0.14) * 2 * rad - rad;
    const cy = (v * 0.72 + 0.14) * 2 * rad - rad;
    const cz = (w * 0.72 + 0.14) * 2 * rad - rad;
    const ang = i * 2.39996;
    const s = rad * 0.24;
    const dx = Math.cos(ang) * s;
    const dz = Math.sin(ang) * s;
    const base = positions.length;
    positions.push([cx - dx, cy - s * 0.2, cz - dz]);
    positions.push([cx + dx, cy - s * 0.2, cz + dz]);
    positions.push([cx, cy + s * 0.65, cz]);
    const nx = -Math.sin(ang);
    const ny = 0.65;
    const nz = Math.cos(ang);
    const nl = Math.hypot(nx, ny, nz);
    for (let k = 0; k < 3; k++) {
      normals.push([nx / nl, ny / nl, nz / nl]);
    }
    uvs.push([0, 0], [1, 0], [0.5, 1]);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 1);
    const gx = Math.min(3, Math.max(0, Math.floor((cx - origin[0]) / step)));
    const gy = Math.min(3, Math.max(0, Math.floor((cy - origin[1]) / step)));
    const gz = Math.min(3, Math.max(0, Math.floor((cz - origin[2]) / step)));
    const bit = gx + (gy << 2) + (gz << 4);
    if (bit < 32) occLo = (occLo | (1 << bit)) >>> 0;
    else occHi = (occHi | (1 << (bit - 32))) >>> 0;
  }

  const aabbMin: [number, number, number] = [-rad, -rad, -rad];
  const extentScale = rad * 2;
  const sphere: [number, number, number, number] = [0, 0, 0, rad * 1.75];
  const switchErr = step * 0.55;

  const bvhOffset = align16(CMESH_HEADER_BYTES);
  const clusterOffset = align16(bvhOffset + BVH4_NODE_BYTES);
  const vertexOffset = align16(clusterOffset + 2 * CLUSTER_DESC_BYTES);
  const indexOffset = align16(vertexOffset + positions.length * PACKED_VERTEX_BYTES);
  const indexBytesLen = align4(indices.length);
  const voxelSecOffset = align16(indexOffset + indexBytesLen);
  const totalBytes = align16(voxelSecOffset + VOXEL_SECTION_HEADER_BYTES + VOXEL_BRICK_BYTES);

  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  dv.setUint32(0x00, CMESH_MAGIC, true);
  dv.setUint32(0x04, CMESH_VERSION, true);
  dv.setUint32(0x08, FLAG_HAS_UVS | FLAG_HAS_VOXELS, true);
  dv.setUint32(0x0c, 1, true);
  dv.setUint32(0x10, 1, true);
  dv.setUint32(0x14, 2, true);
  dv.setUint32(0x18, positions.length, true);
  dv.setUint32(0x1c, indexBytesLen, true);
  dv.setFloat32(0x20, aabbMin[0], true);
  dv.setFloat32(0x24, aabbMin[1], true);
  dv.setFloat32(0x28, aabbMin[2], true);
  dv.setFloat32(0x2c, extentScale, true);
  dv.setUint32(0x30, bvhOffset, true);
  dv.setUint32(0x34, clusterOffset, true);
  dv.setUint32(0x38, vertexOffset, true);
  dv.setUint32(0x3c, indexOffset, true);

  // BVH4 node 0: slot 0 = cluster 0 (L0 triangles), slot 1 = cluster 1 (L1 voxel brick)
  for (let s = 0; s < 4; s++) {
    if (s < 2) {
      for (let k = 0; k < 4; k++) dv.setFloat32(bvhOffset + s * 16 + k * 4, sphere[k], true);
      dv.setFloat32(bvhOffset + 64 + s * 4, s === 0 ? switchErr : ROOT_PARENT_ERROR, true);
      dv.setFloat32(bvhOffset + 80 + s * 4, s === 0 ? 0.0 : switchErr, true);
      dv.setUint32(bvhOffset + 96 + s * 4, encodeBvhLeafRef(s, 1), true);
    } else {
      dv.setUint32(bvhOffset + 96 + s * 4, BVH_EMPTY_CHILD, true);
    }
  }

  // Cluster 0: Level-0 3D foliage triangles
  const c0 = clusterOffset;
  for (let k = 0; k < 4; k++) {
    dv.setFloat32(c0 + k * 4, sphere[k], true);
    dv.setFloat32(c0 + 16 + k * 4, sphere[k], true);
    dv.setFloat32(c0 + 32 + k * 4, sphere[k], true);
  }
  dv.setFloat32(c0 + 48, 0.0, true);
  dv.setFloat32(c0 + 52, switchErr, true);
  dv.setUint32(c0 + 56, 0, true);
  dv.setUint32(c0 + 60, 0, true);
  dv.setUint32(c0 + 64, 0x7f000000, true);
  dv.setUint32(c0 + 68, (positions.length | ((indices.length / 3) << 8) | (matId << 16)) >>> 0, true);
  dv.setUint32(c0 + 72, 0, true);
  dv.setUint32(c0 + 76, packPrimFlagsAndBone(false, sigmaVert, 1.0, 0.16, BONE_UNSKINNED), true);

  // Cluster 1: Level-1 root 4x4x4 SGGX VoxelBrick
  const c1 = clusterOffset + CLUSTER_DESC_BYTES;
  const pop = (x: number) => {
    let n = x >>> 0, c = 0;
    while (n) { c += n & 1; n >>>= 1; }
    return c;
  };
  const occCount = pop(occLo) + pop(occHi);
  for (let k = 0; k < 4; k++) {
    dv.setFloat32(c1 + k * 4, sphere[k], true);
    dv.setFloat32(c1 + 16 + k * 4, sphere[k], true);
    dv.setFloat32(c1 + 32 + k * 4, sphere[k], true);
  }
  dv.setFloat32(c1 + 48, switchErr, true);
  dv.setFloat32(c1 + 52, ROOT_PARENT_ERROR, true);
  dv.setUint32(c1 + 56, 0, true); // brick index 0
  dv.setUint32(c1 + 60, 0, true);
  dv.setUint32(c1 + 64, 0x7f000000, true);
  dv.setUint32(c1 + 68, (occCount | (occCount << 8) | (matId << 16)) >>> 0, true);
  dv.setUint32(c1 + 72, (1 | (1 << 8)) >>> 0, true);
  dv.setUint32(c1 + 76, packPrimFlagsAndBone(true, sigmaVert, 0.72, 0.18, BONE_UNSKINNED), true);

  // Vertices & indices
  for (let i = 0; i < positions.length; i++) {
    const q = quantizePos21(positions[i][0], positions[i][1], positions[i][2], aabbMin, extentScale);
    const [p0, p1] = packPos21Bits(q[0], q[1], q[2], false);
    const vo = vertexOffset + i * PACKED_VERTEX_BYTES;
    dv.setUint32(vo + 0, p0, true);
    dv.setUint32(vo + 4, p1, true);
    dv.setUint32(vo + 8, packOctNormal(normals[i][0], normals[i][1], normals[i][2]), true);
    dv.setUint32(vo + 12, packUvF16(uvs[i][0], uvs[i][1]), true);
  }
  for (let i = 0; i < indices.length; i++) out[indexOffset + i] = indices[i];

  // VoxelSectionHeader + VoxelBrick 0
  dv.setUint32(voxelSecOffset + 0, VOXEL_MAGIC, true);
  dv.setUint32(voxelSecOffset + 4, 1, true);
  dv.setUint32(voxelSecOffset + 8, VOXEL_BRICK_BYTES, true);
  dv.setUint32(voxelSecOffset + 12, 0, true);

  const vb = voxelSecOffset + VOXEL_SECTION_HEADER_BYTES;
  dv.setUint32(vb + 0, occLo, true);
  dv.setUint32(vb + 4, occHi, true);
  dv.setUint32(vb + 8, packRgba8(albedo[0], albedo[1], albedo[2], 0.35), true);
  dv.setUint32(vb + 12, packRgba8(0.45, 0.42, 0.12, 0.45), true);
  dv.setFloat32(vb + 16, origin[0], true);
  dv.setFloat32(vb + 20, origin[1], true);
  dv.setFloat32(vb + 24, origin[2], true);
  dv.setFloat32(vb + 28, step, true);
  for (let oct = 0; oct < 8; oct++) {
    const ox = (oct & 1) * 2 - 1;
    const oy = ((oct >> 1) & 1) * 2 - 1;
    const oz = ((oct >> 2) & 1) * 2 - 1;
    const p16 = packOctNormal8(ox * 0.4, oy * 0.4 + 0.8, oz * 0.4);
    const wOff = vb + 32 + (oct >> 1) * 4;
    const prev = dv.getUint32(wOff, true);
    dv.setUint32(wOff, (prev | ((oct & 1) === 0 ? p16 : p16 << 16)) >>> 0, true);
    const aoOff = vb + 48 + (oct >> 2) * 4;
    const aoByte = Math.round((0.55 + 0.35 * ((oct >> 1) & 1)) * 255);
    dv.setUint32(aoOff, (dv.getUint32(aoOff, true) | (aoByte << ((oct & 3) * 8))) >>> 0, true);
    const lvOff = vb + 56 + (oct >> 2) * 4;
    dv.setUint32(lvOff, (dv.getUint32(lvOff, true) | (0x48 << ((oct & 3) * 8))) >>> 0, true);
  }

  return out;
}

const ROCK_ARCHETYPE_ASSET_FILES = [
  "rock-crag.cmesh",
  "rock-erratic.cmesh",
  "rock-karst.cmesh",
  "rock-basalt.cmesh",
] as const;

export const TREE_ARCHETYPE_ASSET_FILES = [
  "tree-trunk-spire.cmesh",
  "tree-trunk-fork.cmesh",
  "tree-trunk-palm.cmesh",
  "crown-conifer-spire.cmesh",
  "crown-pine-umbrella.cmesh",
  "crown-broadleaf-dome.cmesh",
  "crown-weeping-birch.cmesh",
  "crown-shrub-mantle.cmesh",
  "crown-palm-fronds.cmesh",
  "crown-larch-open.cmesh",
] as const;

/** Reference `crownHeight / crownRadius` baked into each of the 7 voxel crown prototypes (indices 3..9). */
export const TREE_CROWN_REF_ASPECTS = [
  3.2, // crown-conifer-spire
  1.4, // crown-pine-umbrella
  1.4, // crown-broadleaf-dome
  2.0, // crown-weeping-birch
  1.2, // crown-shrub-mantle
  1.1, // crown-palm-fronds
  2.6, // crown-larch-open
] as const;

export interface TreeArchetypeLoadResult {
  meshes: ParsedCmesh[];
  totalBytes: number;
  loadMs: number;
}

let cachedDefaultRockCmeshPromise: Promise<ParsedCmesh | null> | null = null;
let cachedRockArchetypesPromise: Promise<ParsedCmesh[] | null> | null = null;
let cachedTreeArchetypesPromise: Promise<TreeArchetypeLoadResult | null> | null = null;
let cachedRockArchetypesBytes = 0;

/**
 * Fetch and parse the Rust-baked 43k-tri `rock-crag.cmesh` asset (module-cached).
 * Returns `null` cleanly when running offline or in Node without `fetch`.
 */
export function acquireDefaultRockCmesh(): Promise<ParsedCmesh | null> {
  if (cachedDefaultRockCmeshPromise) return cachedDefaultRockCmeshPromise;
  if (typeof fetch !== "function") {
    return Promise.resolve(null);
  }
  let p: Promise<ParsedCmesh | null> | null = null;
  p = (async () => {
    try {
      const url = new URL("./assets/rock-crag.cmesh", import.meta.url);
      const res = await fetch(url);
      if (!res.ok) {
        if (cachedDefaultRockCmeshPromise === p) cachedDefaultRockCmeshPromise = null;
        return null;
      }
      const buf = await res.arrayBuffer();
      return parseCmesh(new Uint8Array(buf));
    } catch {
      if (cachedDefaultRockCmeshPromise === p) cachedDefaultRockCmeshPromise = null;
      return null;
    }
  })();
  cachedDefaultRockCmeshPromise = p;
  return p;
}

/**
 * Fetch and parse all 4 Rust-baked unit-rock archetype `.cmesh` assets
 * (`rock-crag`, `rock-erratic`, `rock-karst`, `rock-basalt`, module-cached).
 * Returns `null` cleanly when running offline, in Node without `fetch`, or if any asset is unavailable.
 */
export function acquireRockArchetypeCmeshes(): Promise<ParsedCmesh[] | null> {
  if (cachedRockArchetypesPromise) return cachedRockArchetypesPromise;
  if (typeof fetch !== "function") {
    return Promise.resolve(null);
  }
  let p: Promise<ParsedCmesh[] | null> | null = null;
  p = (async () => {
    try {
      let bytes = 0;
      const loaded = await Promise.all(
        ROCK_ARCHETYPE_ASSET_FILES.map(async (file) => {
          const url = new URL(`./assets/${file}`, import.meta.url);
          const res = await fetch(url);
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          bytes += buf.byteLength;
          return parseCmesh(new Uint8Array(buf));
        }),
      );
      if (loaded.every((m): m is ParsedCmesh => m !== null)) {
        cachedRockArchetypesBytes = bytes;
        return loaded;
      }
      if (cachedRockArchetypesPromise === p) cachedRockArchetypesPromise = null;
      return null;
    } catch {
      if (cachedRockArchetypesPromise === p) cachedRockArchetypesPromise = null;
      return null;
    }
  })();
  cachedRockArchetypesPromise = p;
  return p;
}

/** Return total compressed `.cmesh` bytes loaded by `acquireRockArchetypeCmeshes()` (0 before load). */
export function getRockArchetypeAssetBytes(): number {
  return cachedRockArchetypesBytes;
}

/** Build 4 deterministic procedural fallback rock `.cmesh` archetypes for asset-free/Node execution. */
export function buildProceduralRockArchetypeCmeshes(): ParsedCmesh[] {
  return [77, 101, 202, 303].map((seed) => buildProceduralUnitRockCmesh({ seed }));
}

/**
 * Fetch and parse all 10 Rust-baked Cambium/Palm tree archetype `.cmesh` assets
 * (3 watertight wood trunks + 7 species-matched `4x4x4` SGGX voxel-only crowns, module-cached).
 * Returns `null` cleanly when running offline, in Node without `fetch`, or if any asset is unavailable.
 */
export function acquireTreeArchetypeCmeshes(): Promise<TreeArchetypeLoadResult | null> {
  if (cachedTreeArchetypesPromise) return cachedTreeArchetypesPromise;
  if (typeof fetch !== "function") {
    return Promise.resolve(null);
  }
  let p: Promise<TreeArchetypeLoadResult | null> | null = null;
  p = (async () => {
    try {
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      let totalBytes = 0;
      const loaded = await Promise.all(
        TREE_ARCHETYPE_ASSET_FILES.map(async (file) => {
          const url = new URL(`./assets/${file}`, import.meta.url);
          const res = await fetch(url);
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          totalBytes += buf.byteLength;
          return parseCmesh(new Uint8Array(buf));
        }),
      );
      if (!loaded.every((m): m is ParsedCmesh => m !== null)) {
        if (cachedTreeArchetypesPromise === p) cachedTreeArchetypesPromise = null;
        return null;
      }
      const loadMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      return { meshes: loaded, totalBytes, loadMs };
    } catch {
      if (cachedTreeArchetypesPromise === p) cachedTreeArchetypesPromise = null;
      return null;
    }
  })();
  cachedTreeArchetypesPromise = p;
  return p;
}

/** Build 10 deterministic procedural fallback tree `.cmesh` archetypes (3 trunks + 7 voxel crowns) for asset-free/Node tests. */
export function buildProceduralTreeArchetypeCmeshes(): ParsedCmesh[] {
  const trunks = [11, 22, 33].map((seed) => parseCmesh(buildProceduralCmesh(0.5, seed, true)));
  const crowns = [0.95, 0.90, 0.58, 1.48, 0.72, 0.68, 0.98].map((sigmaVert) =>
    parseCmesh(buildProceduralFoliageCmesh({ radius: 0.95, sigmaVert })),
  );
  return [...trunks, ...crowns];
}

export interface CoarsestCmeshGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  triangleCount: number;
  clusterCount: number;
}

/**
 * Extract the coarsest watertight root cut (`parentError >= 1e15`, or highest DAG level)
 * from a parsed `.cmesh` asset for ultra-low-poly proxy uses such as water planar reflections.
 */
export function extractCoarsestCmeshGeometry(cmesh: ParsedCmesh): CoarsestCmeshGeometry {
  const cDv = new DataView(cmesh.clusterBytes.buffer, cmesh.clusterBytes.byteOffset, cmesh.clusterBytes.byteLength);
  const vDv = new DataView(cmesh.vertexBytes.buffer, cmesh.vertexBytes.byteOffset, cmesh.vertexBytes.byteLength);
  const iBytes = cmesh.indexBytes;

  const rootClusters: number[] = [];
  let maxLevel = 0;
  for (let cid = 0; cid < cmesh.header.clusterCount; cid++) {
    const off = cid * CLUSTER_DESC_BYTES;
    const primFlags = cDv.getUint32(off + 76, true);
    if ((primFlags & CLUSTER_FLAG_VOXEL) !== 0) continue;
    const parentErr = cDv.getFloat32(off + 52, true);
    const dagLevel = cDv.getUint32(off + 72, true) & 0xff;
    if (dagLevel > maxLevel) maxLevel = dagLevel;
    if (parentErr >= ROOT_PARENT_ERROR * 0.5 || !Number.isFinite(parentErr)) {
      rootClusters.push(cid);
    }
  }
  if (rootClusters.length === 0) {
    for (let cid = 0; cid < cmesh.header.clusterCount; cid++) {
      const off = cid * CLUSTER_DESC_BYTES;
      const primFlags = cDv.getUint32(off + 76, true);
      if ((primFlags & CLUSTER_FLAG_VOXEL) !== 0) continue;
      const dagLevel = cDv.getUint32(off + 72, true) & 0xff;
      if (dagLevel === maxLevel) rootClusters.push(cid);
    }
  }

  let totalVerts = 0;
  let totalIndices = 0;
  for (const cid of rootClusters) {
    const counts = cDv.getUint32(cid * CLUSTER_DESC_BYTES + 68, true);
    totalVerts += counts & 0xff;
    totalIndices += ((counts >>> 8) & 0xff) * 3;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);
  const aabbMin = cmesh.header.aabbMin;
  const extentScale = cmesh.header.extentScale;

  let vCursor = 0;
  let iCursor = 0;
  for (const cid of rootClusters) {
    const off = cid * CLUSTER_DESC_BYTES;
    const vertexOffset = cDv.getUint32(off + 56, true);
    const triByteOffset = cDv.getUint32(off + 60, true);
    const counts = cDv.getUint32(off + 68, true);
    const vertCount = counts & 0xff;
    const triCount = (counts >>> 8) & 0xff;
    const baseVertex = vCursor;

    for (let v = 0; v < vertCount; v++) {
      const vo = (vertexOffset + v) * PACKED_VERTEX_BYTES;
      const p0 = vDv.getUint32(vo + 0, true);
      const p1 = vDv.getUint32(vo + 4, true);
      const nPacked = vDv.getUint32(vo + 8, true);
      const { q } = unpackPos21Bits(p0, p1);
      const pos = dequantizePos21(q[0], q[1], q[2], aabbMin, extentScale);
      const nrm = unpackOctNormal(nPacked);
      positions[vCursor * 3 + 0] = pos[0];
      positions[vCursor * 3 + 1] = pos[1];
      positions[vCursor * 3 + 2] = pos[2];
      normals[vCursor * 3 + 0] = nrm[0];
      normals[vCursor * 3 + 1] = nrm[1];
      normals[vCursor * 3 + 2] = nrm[2];
      vCursor++;
    }

    const triIdxCount = triCount * 3;
    for (let t = 0; t < triIdxCount; t++) {
      indices[iCursor++] = baseVertex + iBytes[triByteOffset + t];
    }
  }

  return {
    positions,
    normals,
    indices,
    triangleCount: Math.floor(totalIndices / 3),
    clusterCount: rootClusters.length,
  };
}
