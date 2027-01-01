// Renderer input shared by all growers. The only source of shoot positions is the common
// skeleton/clump contract. The existing extinction volume includes both wood and foliage.
import { type LightVolume, SIGMA_MAX, bakeSky, getQuantizedLight, skyAt } from "./light.ts";
import { type GrownTree, type TwigInstances } from "./tree.ts";
import { type TreeBoneRig } from "./skeletonRig.ts";
import { hash01 } from "./variants.ts";
import { CAMBIUM_SUN_CARDINALS } from "./cambium/sky.ts";

export const CANOPY_SIDE = 16;
export const SHOOT_LIMIT = 384;
export const SHOOT_FULL_M = 7;
export const SHOOT_END_M = 19;

export const SUN_DIRECTIONS = CAMBIUM_SUN_CARDINALS.map(([x, y, z]) => {
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len] as const;
});

/** Use the same linear sweep as diffuse sky, preserving each azimuth independently.
 * Reuse the original volume's density and leave its diffuse result untouched. */
export function directionalCanopy(volume: LightVolume): LightVolume[] {
  return SUN_DIRECTIONS.map(([x, y, z]) => {
    const result = { ...volume, sky: new Float32Array(volume.sky.length) };
    bakeSky(result, [[x, y, z, 1]]);
    return result;
  });
}

export function writeCanopyAtlas(
  volume: LightVolume, directions: readonly LightVolume[],
  sun: Uint8Array, meta: Uint8Array, width: number, ox: number, oz: number,
) {
  const n = CANOPY_SIDE;
  const [x0, y0, z0] = volume.min;
  const [sx, sy, sz] = volume.size;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + (i + 0.5) * sx / n;
    const y = y0 + (j + 0.5) * sy / n;
    const z = z0 + (k + 0.5) * sz / n;
    const dst = (((oz + k) * n + j) * width + ox + i) * 4;
    const sky = skyAt(volume, x, y, z);
    for (let d = 0; d < 4; d++) sun[dst + d] = Math.round(255 * skyAt(directions[d], x, y, z));
    meta[dst] = Math.round(255 * sky);
    meta[dst + 1] = Math.round(255 * (1 - sky));
    // Light intercepted by neighbouring leaves and still exposed to the sky.
    meta[dst + 2] = Math.round(255 * sky * (1 - sky));
    meta[dst + 3] = 0;
  }
}

/** Even sampling keeps a dense crown's last limbs represented when we hit the instance budget. */
export function shootAtClump(c: number, count: number): boolean {
  return count <= SHOOT_LIMIT || Math.floor((c + 1) * SHOOT_LIMIT / count) !== Math.floor(c * SHOOT_LIMIT / count);
}

export function attachShoots(tree: GrownTree, rig: TreeBoneRig, volume: LightVolume, sun: readonly LightVolume[]): TwigInstances {
  const { skeleton: sk, clumps: cl } = tree;
  const count = tree.palm ? 0 : Math.min(cl.count, SHOOT_LIMIT);
  const f = () => new Float32Array(count);
  const tw: TwigInstances = {
    count, nodeIndex: new Int32Array(count), boneT: f(),
    x: f(), y: f(), z: f(), dx: f(), dy: f(), dz: f(), upx: f(), upy: f(), upz: f(),
    lobeNx: f(), lobeNy: f(), lobeNz: f(), scale: f(), sky: f(), crownShell: f(),
    variant: new Uint8Array(count), sunVis4: new Float32Array(count * 4),
  };
  for (let c = 0, i = 0; c < cl.count && i < count; c++) {
    if (!shootAtClump(c, cl.count)) continue;
    const node = cl.node[c];
    const x = sk.x[node], y = sk.y[node], z = sk.z[node];
    tw.nodeIndex[i] = node;
    tw.boneT[i] = rig.nodeT[node];
    tw.x[i] = x; tw.y[i] = y; tw.z[i] = z;
    // The first part follows the wood. Turn the shoot slightly towards its crown surface.
    let dx = cl.tx[c] + 0.28 * cl.nx[c];
    let dy = cl.ty[c] + 0.28 * cl.ny[c];
    let dz = cl.tz[c] + 0.28 * cl.nz[c];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) { dx = 0; dy = 1; dz = 0; }
    else { dx /= len; dy /= len; dz /= len; }
    tw.dx[i] = dx; tw.dy[i] = dy; tw.dz[i] = dz;
    // Project up onto the normal plane. Vertical shoots need a horizontal reference.
    const vertical = Math.abs(dy) > 0.96;
    const dot = vertical ? dx : dy;
    const norm = Math.sqrt(Math.max(1e-8, 1 - dot * dot));
    tw.upx[i] = (Number(vertical) - dx * dot) / norm;
    tw.upy[i] = (Number(!vertical) - dy * dot) / norm;
    tw.upz[i] = -dz * dot / norm;
    tw.lobeNx[i] = cl.nx[c]; tw.lobeNy[i] = cl.ny[c]; tw.lobeNz[i] = cl.nz[c];
    tw.scale[i] = Math.min(1.1, Math.max(0.22, cl.radius[c] * 1.2)) * (0.88 + hash01(node, 74) * 0.24);
    tw.crownShell[i] = 1 - cl.depth[c];
    tw.variant[i] = Math.floor(hash01(node, 41) * 3);
    const reach = 0.45 * tw.scale[i];
    const px = x + reach * dx, py = y + reach * dy, pz = z + reach * dz;
    tw.sky[i] = skyAt(volume, px, py, pz);
    for (let d = 0; d < 4; d++) tw.sunVis4[i * 4 + d] = skyAt(sun[d], px, py, pz);
    i++;
  }
  return tw;
}

const EXP_LUT_MAX = 10;
const EXP_LUT_N = 4096;
const EXP_LUT_SCALE = (EXP_LUT_N - 1) / EXP_LUT_MAX;
const EXP_LUT = Float32Array.from({ length: EXP_LUT_N }, (_, i) => Math.exp(-i / EXP_LUT_SCALE));
const SIGMA_LUT = Float32Array.from({ length: 256 }, (_, i) => {
  const t = i / 255;
  return t * t * SIGMA_MAX;
});
const SKY_LUT = Float32Array.from({ length: 256 }, (_, i) => i / 255);

// Reusable scratch buffers for `packClumpFarTwigsVariant` (avoids per-variant TypedArray churn).
let scLayer = 0;
let scCells = 0;
let scDim = 0;
let scAbove = new Float32Array(0);
let scHere = new Float32Array(0);
let scSigAbove = new Float32Array(0);
let scSigHere = new Float32Array(0);
let scVis4: [Float32Array, Float32Array, Float32Array, Float32Array] = [
  new Float32Array(0),
  new Float32Array(0),
  new Float32Array(0),
  new Float32Array(0),
];
let scI0 = new Int32Array(0);
let scK0 = new Int32Array(0);
let scTi = new Float32Array(0);
let scTk = new Float32Array(0);
let scIIn = new Uint8Array(0);
let scKIn = new Uint8Array(0);

function ensureCanopyScratch(nx: number, ny: number, nz: number): void {
  const layer = nx * nz;
  const cells = layer * ny;
  const dim = Math.max(nx, nz);
  if (layer > scLayer) {
    scLayer = layer;
    scAbove = new Float32Array(layer);
    scHere = new Float32Array(layer);
    scSigAbove = new Float32Array(layer);
    scSigHere = new Float32Array(layer);
  }
  if (cells > scCells) {
    scCells = cells;
    scVis4 = [
      new Float32Array(cells),
      new Float32Array(cells),
      new Float32Array(cells),
      new Float32Array(cells),
    ];
  }
  if (dim > scDim) {
    scDim = dim;
    scI0 = new Int32Array(dim);
    scK0 = new Int32Array(dim);
    scTi = new Float32Array(dim);
    scTk = new Float32Array(dim);
    scIIn = new Uint8Array(dim);
    scKIn = new Uint8Array(dim);
  }
}

/** Compact light-volume input accepted by `packClumpFarTwigsVariant` (either full `LightVolume` or quantized worker payload). */
export interface ClumpFarLightInput {
  nx: number;
  ny: number;
  nz: number;
  min: [number, number, number];
  size: [number, number, number];
  sigma?: Float32Array;
  sky?: Float32Array;
  sigmaQ?: Uint8Array;
  skyQ?: Uint8Array;
}

/**
 * Fast, far-leaves-only shoot packer for one clump variant (`20` floats per shoot, matching `packTwigAssets`).
 * Reads quantized `sigmaQ`/`skyQ` directly when available (zero `bakeSky` rebuild, zero `Float32Array` decode,
 * zero 3D atlas allocation) and uses an optical-depth `EXP_LUT` sweep for the 4 directional canopy channels.
 */
export function packClumpFarTwigsVariant(
  tree: GrownTree,
  rig: TreeBoneRig,
  light: LightVolume | ClumpFarLightInput,
  v: number,
): Float32Array {
  if (tree.palm || tree.clumps.count === 0) return new Float32Array(0);
  const { skeleton: sk, clumps: cl } = tree;
  const count = Math.min(cl.count, SHOOT_LIMIT);
  const { nx, ny, nz, min, size } = light;
  const layer = nx * nz;
  const cells = layer * ny;
  ensureCanopyScratch(nx, ny, nz);

  const qPre = "sigmaQ" in light && (light.sigmaQ || light.skyQ)
    ? { sigmaQ: light.sigmaQ, skyQ: light.skyQ }
    : getQuantizedLight(light as LightVolume);
  const sigmaQ = qPre?.sigmaQ && qPre.sigmaQ.length === cells ? qPre.sigmaQ : null;
  const skyQ = qPre?.skyQ && qPre.skyQ.length === cells ? qPre.skyQ : null;
  const sigmaF = sigmaQ ? null : (light.sigma ?? null);
  let skyF = skyQ ? null : (light.sky && light.sky.length === cells ? light.sky : null);

  // Rare fallback: live-grown volume whose `sky` was zeroed without quantized bytes.
  if (!skyQ && !skyF && sigmaF) {
    const tmpSky = new Float32Array(cells);
    bakeSky({ nx, ny, nz, min, size, sigma: sigmaF, sky: tmpSky, leafArea: 0, woodShadow: 0 });
    skyF = tmpSky;
  }

  const cx = size[0] / nx;
  const cy = size[1] / ny;
  const cz = size[2] / nz;
  let above = scAbove;
  let here = scHere;
  let sigAbove = scSigAbove;
  let sigHere = scSigHere;
  const nxM2 = Math.max(0, nx - 2);
  const nzM2 = Math.max(0, nz - 2);

  for (let d = 0; d < 4; d++) {
    const [dx, dy, dz] = SUN_DIRECTIONS[d];
    const run = cy / dy;
    const halfRun = 0.5 * run;
    const si = (dx * run) / cx;
    const skStep = (dz * run) / cz;
    for (let i = 0; i < nx; i++) {
      const f = i + si;
      scIIn[i] = f < -0.5 || f > nx - 0.5 ? 0 : 1;
      const c = f < 0 ? 0 : f > nx - 1 ? nx - 1 : f;
      const i0 = Math.min(nxM2, c | 0);
      scI0[i] = i0;
      scTi[i] = c - i0;
    }
    for (let k = 0; k < nz; k++) {
      const f = k + skStep;
      scKIn[k] = f < -0.5 || f > nz - 0.5 ? 0 : 1;
      const c = f < 0 ? 0 : f > nz - 1 ? nz - 1 : f;
      const k0 = Math.min(nzM2, c | 0);
      scK0[k] = k0;
      scTk[k] = c - k0;
    }
    const out = scVis4[d];
    for (let j = ny - 1; j >= 0; j--) {
      const jOff = j * layer;
      if (j === ny - 1) {
        for (let q = 0; q < layer; q++) {
          const s = sigmaQ ? SIGMA_LUT[sigmaQ[jOff + q]] : (sigmaF ? sigmaF[jOff + q] : 0);
          sigHere[q] = s;
          const h = s * halfRun;
          here[q] = h;
          out[jOff + q] = h <= 0 ? 1 : h >= EXP_LUT_MAX ? 0 : EXP_LUT[(h * EXP_LUT_SCALE + 0.5) | 0];
        }
      } else {
        for (let k = 0; k < nz; k++) {
          const row = k * nx;
          if (!scKIn[k]) {
            for (let i = 0; i < nx; i++) {
              const q = row + i;
              const s = sigmaQ ? SIGMA_LUT[sigmaQ[jOff + q]] : (sigmaF ? sigmaF[jOff + q] : 0);
              sigHere[q] = s;
              const h = s * halfRun;
              here[q] = h;
              out[jOff + q] = h <= 0 ? 1 : h >= EXP_LUT_MAX ? 0 : EXP_LUT[(h * EXP_LUT_SCALE + 0.5) | 0];
            }
          } else {
            const k0 = scK0[k] * nx;
            const k1 = k0 + nx;
            const tk = scTk[k];
            const tk1 = 1 - tk;
            for (let i = 0; i < nx; i++) {
              const q = row + i;
              const s = sigmaQ ? SIGMA_LUT[sigmaQ[jOff + q]] : (sigmaF ? sigmaF[jOff + q] : 0);
              sigHere[q] = s;
              let h: number;
              if (!scIIn[i]) {
                h = s * halfRun;
              } else {
                const i0 = scI0[i];
                const ti = scTi[i];
                const ti1 = 1 - ti;
                const r0 = k0 + i0;
                const r1 = k1 + i0;
                const ab = (above[r0] * ti1 + above[r0 + 1] * ti) * tk1 + (above[r1] * ti1 + above[r1 + 1] * ti) * tk;
                const sa = (sigAbove[r0] * ti1 + sigAbove[r0 + 1] * ti) * tk1 + (sigAbove[r1] * ti1 + sigAbove[r1 + 1] * ti) * tk;
                h = ab + (s + sa) * halfRun;
              }
              here[q] = h;
              out[jOff + q] = h <= 0 ? 1 : h >= EXP_LUT_MAX ? 0 : EXP_LUT[(h * EXP_LUT_SCALE + 0.5) | 0];
            }
          }
        }
      }
      const tmpA = above; above = here; here = tmpA;
      const tmpS = sigAbove; sigAbove = sigHere; sigHere = tmpS;
    }
  }

  const out = new Float32Array(count * 20);
  const maxNode = Math.max(0, (sk?.count ?? 1) - 1);
  const min0 = min[0], min1 = min[1], min2 = min[2];
  const inv0 = nx / size[0], inv1 = ny / size[1], inv2 = nz / size[2];
  const nyM2 = Math.max(0, ny - 2);
  const v0 = scVis4[0], v1 = scVis4[1], v2 = scVis4[2], v3 = scVis4[3];

  for (let c = 0, i = 0; c < cl.count && i < count; c++) {
    if (!shootAtClump(c, cl.count)) continue;
    const node = cl.node[c];
    const x = sk.x[node], y = sk.y[node], z = sk.z[node];
    let dx = cl.tx[c] + 0.28 * cl.nx[c];
    let dy = cl.ty[c] + 0.28 * cl.ny[c];
    let dz = cl.tz[c] + 0.28 * cl.nz[c];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) { dx = 0; dy = 1; dz = 0; }
    else { dx /= len; dy /= len; dz /= len; }
    const vertical = Math.abs(dy) > 0.96;
    const dDot = vertical ? dx : dy;
    const norm = Math.sqrt(Math.max(1e-8, 1 - dDot * dDot));
    const upx = (Number(vertical) - dx * dDot) / norm;
    const upy = (Number(!vertical) - dy * dDot) / norm;
    const upz = (-dz * dDot) / norm;
    const scale = Math.min(1.1, Math.max(0.22, cl.radius[c] * 1.2)) * (0.88 + hash01(node, 74) * 0.24);
    const shell = 1 - cl.depth[c];
    const variant = Math.floor(hash01(node, 41) * 3);
    const fracH = ((Math.imul((i + 1) ^ (v * 97), 2654435761) >>> 0) % 1024) / 1024;
    const seedVar = ((variant % 3) + fracH * 0.98) / 3;

    const reach = 0.45 * scale;
    const px = x + reach * dx, py = y + reach * dy, pz = z + reach * dz;
    let fx = (px - min0) * inv0 - 0.5;
    fx = fx < 0 ? 0 : fx > nx - 1 ? nx - 1 : fx;
    let fy = (py - min1) * inv1 - 0.5;
    fy = fy < 0 ? 0 : fy > ny - 1 ? ny - 1 : fy;
    let fz = (pz - min2) * inv2 - 0.5;
    fz = fz < 0 ? 0 : fz > nz - 1 ? nz - 1 : fz;
    const i0 = Math.min(nxM2, fx | 0);
    const j0 = Math.min(nyM2, fy | 0);
    const k0 = Math.min(nzM2, fz | 0);
    const tx = fx - i0, ty = fy - j0, tz = fz - k0;
    const tx1 = 1 - tx, ty1 = 1 - ty, tz1 = 1 - tz;
    const b00 = (j0 * nz + k0) * nx + i0;
    const b01 = b00 + nx;
    const b10 = b00 + layer;
    const b11 = b01 + layer;
    const w000 = tx1 * tz1 * ty1, w100 = tx * tz1 * ty1, w010 = tx1 * tz * ty1, w110 = tx * tz * ty1;
    const w001 = tx1 * tz1 * ty,  w101 = tx * tz1 * ty,  w011 = tx1 * tz * ty,  w111 = tx * tz * ty;

    const skyVal = skyQ
      ? SKY_LUT[skyQ[b00]] * w000 + SKY_LUT[skyQ[b00 + 1]] * w100 + SKY_LUT[skyQ[b01]] * w010 + SKY_LUT[skyQ[b01 + 1]] * w110
        + SKY_LUT[skyQ[b10]] * w001 + SKY_LUT[skyQ[b10 + 1]] * w101 + SKY_LUT[skyQ[b11]] * w011 + SKY_LUT[skyQ[b11 + 1]] * w111
      : skyF
        ? skyF[b00] * w000 + skyF[b00 + 1] * w100 + skyF[b01] * w010 + skyF[b01 + 1] * w110
          + skyF[b10] * w001 + skyF[b10 + 1] * w101 + skyF[b11] * w011 + skyF[b11 + 1] * w111
        : 1;
    const s0 = v0[b00] * w000 + v0[b00 + 1] * w100 + v0[b01] * w010 + v0[b01 + 1] * w110
      + v0[b10] * w001 + v0[b10 + 1] * w101 + v0[b11] * w011 + v0[b11 + 1] * w111;
    const s1 = v1[b00] * w000 + v1[b00 + 1] * w100 + v1[b01] * w010 + v1[b01 + 1] * w110
      + v1[b10] * w001 + v1[b10 + 1] * w101 + v1[b11] * w011 + v1[b11 + 1] * w111;
    const s2 = v2[b00] * w000 + v2[b00 + 1] * w100 + v2[b01] * w010 + v2[b01 + 1] * w110
      + v2[b10] * w001 + v2[b10 + 1] * w101 + v2[b11] * w011 + v2[b11 + 1] * w111;
    const s3 = v3[b00] * w000 + v3[b00 + 1] * w100 + v3[b01] * w010 + v3[b01 + 1] * w110
      + v3[b10] * w001 + v3[b10 + 1] * w101 + v3[b11] * w011 + v3[b11 + 1] * w111;

    const rawNode = Math.max(0, Math.min(maxNode, node | 0));
    const boneIdx = Math.max(0, rig.nodeBone[rawNode] ?? 0);
    const boneT = Math.min(1, Math.max(0, rig.nodeT[rawNode] ?? 0));
    const shellQ = Math.min(255, Math.max(0, Math.round(shell * 255)));
    const tQ = Math.min(0.99, Math.max(0, boneT * 0.99));

    const base = i * 20;
    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = z;
    out[base + 3] = scale;
    out[base + 4] = dx;
    out[base + 5] = dy;
    out[base + 6] = dz;
    out[base + 7] = skyVal;
    out[base + 8] = upx;
    out[base + 9] = upy;
    out[base + 10] = upz;
    out[base + 11] = seedVar;
    out[base + 12] = s0;
    out[base + 13] = s1;
    out[base + 14] = s2;
    out[base + 15] = s3;
    out[base + 16] = cl.nx[c];
    out[base + 17] = cl.ny[c];
    out[base + 18] = cl.nz[c];
    out[base + 19] = boneIdx * 256 + shellQ + tQ;
    i++;
  }
  return out;
}

/** Concatenate per-variant packed clump far-leaf twigs (computing any missing variants via `packClumpFarTwigsVariant`). */
export function packClumpFarTwigsAll(
  grown: readonly GrownTree[],
  variants: readonly { species: number }[],
  boneRigs: readonly TreeBoneRig[],
  volumes: readonly LightVolume[],
  buckets: readonly number[],
  prepacked?: readonly (Float32Array | undefined)[],
): { twigs: Float32Array; varTwigs: Float32Array } {
  const V = variants.length;
  const V1 = Math.max(1, V);
  const perVar: Float32Array[] = new Array(V);
  let totalTwigs = 0;
  for (let v = 0; v < V; v++) {
    const pre = prepacked?.[v];
    const arr = pre !== undefined ? pre : packClumpFarTwigsVariant(grown[v], boneRigs[v], volumes[v], v);
    perVar[v] = arr;
    totalTwigs += Math.floor(arr.length / 20);
  }
  const twigs = new Float32Array(Math.max(1, totalTwigs) * 20);
  const varTwigs = new Float32Array(V1 * 4);
  let cursor = 0;
  for (let v = 0; v < V; v++) {
    const arr = perVar[v];
    const tc = Math.floor(arr.length / 20);
    const spIdx = variants[v].species;
    varTwigs.set([cursor, tc, buckets[spIdx] ?? 0, spIdx], v * 4);
    if (tc > 0) {
      twigs.set(arr, cursor * 20);
      cursor += tc;
    }
  }
  return { twigs, varTwigs };
}
