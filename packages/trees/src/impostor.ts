// Hemi-octahedral G-buffer impostors for distant trees: math, atlas layout,
// bounds, and CPU reference baking/sampling.
//
// Plain arithmetic, no three: the tests read it as it is.

import { type LightVolume, skyAt } from "./light.ts";
import { type TreeSpecies } from "./species.ts";
import { type GrownTree } from "./tree.ts";
import { linearRgb } from "./variants.ts";

/** Default grid of viewing directions along each axis of the hemi-octahedron. */
export const IMPOSTOR_GRID = 8;
/**
 * How far below the horizon the hemi-octahedron reaches (sin of depression angle):
 * 0.2 lets elevated cameras look down at distant valleys and valley cameras look up at ridges.
 */
export const IMPOSTOR_COLLAR = 0.2;
/** Default square atlas page size (texels) packing multiple variant sheets per array layer. */
export const IMPOSTOR_ATLAS_SIZE = 1024;
/** Gutter (texels) kept clear inside each view cell so bilinear filtering never bleeds across views. */
export const IMPOSTOR_GUTTER = 2;

export interface ImpostorOptions {
  /** Views per axis in the hemi-octahedral grid (default 8 -> 64 views). */
  grid?: number;
  /** Texels per view cell (default 64 up to 128 variants, 32 beyond). */
  cell?: number;
}

export interface ImpostorLayout {
  grid: number;
  cell: number;
  sheetSize: number;
  perRow: number;
  perLayer: number;
  layers: number;
  atlasSize: number;
}

/**
 * Pack `variants` impostor sheets into a 2D texture array whose layer count stays
 * well within WebGPU's guaranteed 256-layer limit even for hundreds of variants.
 */
export function impostorLayout(variants: number, options?: ImpostorOptions): ImpostorLayout {
  const n = Math.max(1, variants);
  const grid = Math.max(2, Math.min(16, Math.round(options?.grid ?? IMPOSTOR_GRID)));
  let cell = Math.max(16, Math.min(128, Math.round(options?.cell ?? (n <= 128 ? 64 : 32))));
  let sheetSize = grid * cell;
  let atlasSize = Math.max(IMPOSTOR_ATLAS_SIZE, sheetSize);
  // Round atlasSize up to a power of two >= sheetSize.
  let pow2 = 256;
  while (pow2 < atlasSize) pow2 <<= 1;
  atlasSize = pow2;
  let perRow = Math.max(1, Math.floor(atlasSize / sheetSize));
  let perLayer = perRow * perRow;
  let layers = Math.ceil(n / perLayer);
  // If user forced huge grid/cell with many variants, shrink cell until layers <= 256.
  while (layers > 256 && cell > 16) {
    cell = Math.max(16, cell >> 1);
    sheetSize = grid * cell;
    perRow = Math.max(1, Math.floor(atlasSize / sheetSize));
    perLayer = perRow * perRow;
    layers = Math.ceil(n / perLayer);
  }
  return { grid, cell, sheetSize, perRow, perLayer, layers, atlasSize };
}

export interface ImpostorBounds {
  cx: number;
  cy: number;
  cz: number;
  radius: number;
}

/** Tight bounding sphere in the grown variant's own metre space enclosing all wood, clumps, and palm fronds. */
export function impostorBounds(tree: GrownTree): ImpostorBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const include = (x: number, y: number, z: number, r: number) => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r);
    maxY = Math.max(maxY, y + r);
    minZ = Math.min(minZ, z - r);
    maxZ = Math.max(maxZ, z + r);
  };

  const sk = tree.skeleton;
  for (let i = 0; i < sk.count; i++) {
    include(sk.x[i], sk.y[i], sk.z[i], sk.radius[i]);
  }
  const cl = tree.clumps;
  for (let i = 0; i < cl.count; i++) {
    // Cards/dabs can extend ~1.45x clump radius around the clump centre.
    include(cl.x[i], cl.y[i], cl.z[i], cl.radius[i] * 1.45);
  }
  if (tree.palm) {
    for (const f of tree.palm.fronds) {
      const pad = Math.max(0.2, f.width);
      for (const p of f.points) include(p[0], p[1], p[2], pad);
    }
  }
  const tw = tree.cambium?.twigs;
  if (tw) {
    for (let i = 0; i < tw.count; i++) {
      include(tw.x[i], tw.y[i], tw.z[i], Math.max(0.25, tw.scale[i] * 0.58));
    }
  }

  if (!Number.isFinite(minX)) {
    const r = Math.max(0.25, tree.size.height * 0.5, tree.size.crownRadius);
    return { cx: 0, cy: tree.size.height * 0.5, cz: 0, radius: r };
  }

  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  const cz = 0.5 * (minZ + maxZ);
  let r2 = 0;
  const expand = (x: number, y: number, z: number, pad: number) => {
    const d = Math.hypot(x - cx, y - cy, z - cz) + pad;
    if (d > r2) r2 = d;
  };
  for (let i = 0; i < sk.count; i++) expand(sk.x[i], sk.y[i], sk.z[i], sk.radius[i]);
  for (let i = 0; i < cl.count; i++) expand(cl.x[i], cl.y[i], cl.z[i], cl.radius[i] * 1.45);
  if (tree.palm) {
    for (const f of tree.palm.fronds) {
      const pad = Math.max(0.2, f.width);
      for (const p of f.points) expand(p[0], p[1], p[2], pad);
    }
  }
  if (tw) {
    for (let i = 0; i < tw.count; i++) {
      expand(tw.x[i], tw.y[i], tw.z[i], Math.max(0.25, tw.scale[i] * 0.58));
    }
  }
  return { cx, cy, cz, radius: Math.max(0.25, r2 + 1e-3) };
}

/**
 * Extended hemi-octahedral direction -> UV in [0, 1]^2.
 * `dir` points from the tree centre toward the camera.
 */
export function dirToHemiOct(dx: number, dy: number, dz: number, collar = IMPOSTOR_COLLAR): [number, number] {
  const len = Math.hypot(dx, dy, dz) || 1;
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  const yc = Math.max(ny, -collar);
  const h = (yc + collar) / (1 + collar);
  const l1 = Math.abs(nx) + Math.abs(nz);
  if (l1 < 1e-8) return [0.5, 0.5];
  const ox = (1 - h) * (nx / l1);
  const oz = (1 - h) * (nz / l1);
  return [0.5 * (ox - oz + 1), 0.5 * (ox + oz + 1)];
}

/**
 * Exact inverse of `dirToHemiOct` for all directions down to `dy >= -collar`.
 */
export function hemiOctToDir(u: number, v: number, collar = IMPOSTOR_COLLAR): [number, number, number] {
  const a = 2 * u - 1;
  const b = 2 * v - 1;
  const ox = 0.5 * (a + b);
  const oz = 0.5 * (b - a);
  const h = Math.max(0, 1 - Math.abs(ox) - Math.abs(oz));
  const dy = Math.min(1, Math.max(-1, h * (1 + collar) - collar));
  const rh = Math.sqrt(Math.max(0, 1 - dy * dy));
  const l2 = Math.hypot(ox, oz);
  if (l2 < 1e-8) return [0, 1, 0];
  return [(ox / l2) * rh, dy, (oz / l2) * rh];
}

export interface HemiOctBlend {
  i0: number;
  j0: number;
  i1: number;
  j1: number;
  i2: number;
  j2: number;
  w0: number;
  w1: number;
  w2: number;
}

/**
 * 3-view simplex barycentric interpolation on a `grid x grid` cell-centred hemi-octahedral grid.
 * Splitting along `fu >= fv` keeps weights continuous across every cell edge and diagonal.
 */
export function hemiOctBlend(u: number, v: number, grid = IMPOSTOR_GRID): HemiOctBlend {
  const maxC = grid - 1;
  const gu = Math.min(maxC - 1e-6, Math.max(0, u * grid - 0.5));
  const gv = Math.min(maxC - 1e-6, Math.max(0, v * grid - 0.5));
  const i0 = Math.floor(gu);
  const j0 = Math.floor(gv);
  const fu = gu - i0;
  const fv = gv - j0;
  if (fu >= fv) {
    return {
      i0,
      j0,
      i1: i0 + 1,
      j1: j0,
      i2: i0 + 1,
      j2: j0 + 1,
      w0: 1 - fu,
      w1: fu - fv,
      w2: fv,
    };
  }
  return {
    i0,
    j0,
    i1: i0,
    j1: j0 + 1,
    i2: i0 + 1,
    j2: j0 + 1,
    w0: 1 - fv,
    w1: fv - fu,
    w2: fu,
  };
}

/** Encode a unit normal into [0, 1]^2 using standard octahedral mapping. */
export function octEncodeNormal(nx: number, ny: number, nz: number): [number, number] {
  const len = Math.hypot(nx, ny, nz) || 1;
  let x = nx / len;
  let y = ny / len;
  let z = nz / len;
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z);
  x /= l1;
  y /= l1;
  if (z < 0) {
    const ox = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
    const oy = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    x = ox;
    y = oy;
  }
  return [x * 0.5 + 0.5, y * 0.5 + 0.5];
}

/** Decode an octahedral [0, 1]^2 pair back to a unit normal. */
export function octDecodeNormal(ux: number, uy: number): [number, number, number] {
  let x = ux * 2 - 1;
  let y = uy * 2 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const ox = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
    const oy = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    x = ox;
    y = oy;
  }
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export interface ImpostorSheet {
  grid: number;
  cell: number;
  width: number;
  height: number;
  bounds: ImpostorBounds;
  /** Premultiplied sRGB albedo + alpha (RGBA8). */
  albedoAlpha: Uint8Array;
  /** Premultiplied octNormal.xy, normalized view depth, sky AO (RGBA8). */
  normalDepthSky: Uint8Array;
}

/** Orthonormal view basis (right, up, forward-toward-camera) matching GPU billboard orientation. */
export function viewBasisForDir(dx: number, dy: number, dz: number): { right: [number, number, number]; up: [number, number, number]; fwd: [number, number, number] } {
  const len = Math.hypot(dx, dy, dz) || 1;
  const fx = dx / len;
  const fy = dy / len;
  const fz = dz / len;
  // Choose a stable up reference when looking nearly straight down.
  const refX = Math.abs(fy) > 0.99 ? 0 : 0;
  const refY = Math.abs(fy) > 0.99 ? 0 : 1;
  const refZ = Math.abs(fy) > 0.99 ? 1 : 0;
  let rx = refY * fz - refZ * fy;
  let ry = refZ * fx - refX * fz;
  let rz = refX * fy - refY * fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl;
  ry /= rl;
  rz /= rl;
  const ux = fy * rz - fz * ry;
  const uy = fz * rx - fx * rz;
  const uz = fx * ry - fy * rx;
  return { right: [rx, ry, rz], up: [ux, uy, uz], fwd: [fx, fy, fz] };
}

/**
 * CPU reference G-buffer baker for unit testing and offline inspection.
 * Renders clumps and wood segments orthographically into every cell of the hemi-octahedral grid.
 */
export function bakeImpostorCpu(tree: GrownTree, species: TreeSpecies, volume: LightVolume, grid = IMPOSTOR_GRID, cell = 32): ImpostorSheet {
  const width = grid * cell;
  const height = grid * cell;
  const albedoAlpha = new Uint8Array(width * height * 4);
  const normalDepthSky = new Uint8Array(width * height * 4);
  const bounds = impostorBounds(tree);
  const leafCol = linearRgb(species.leafColor);
  const barkCol = linearRgb(species.barkColor);
  const cl = tree.clumps;
  const sk = tree.skeleton;
  const pad = IMPOSTOR_GUTTER;
  const usable = Math.max(1, cell - 2 * pad);

  for (let row = 0; row < grid; row++) {
    for (let col = 0; col < grid; col++) {
      const dir = hemiOctToDir((col + 0.5) / grid, (row + 0.5) / grid);
      const { right, up, fwd } = viewBasisForDir(dir[0], dir[1], dir[2]);
      const cellDepth = new Float32Array(cell * cell).fill(-Infinity);

      for (let py = pad; py < cell - pad; py++) {
        const ny = ((py + 0.5 - pad) / usable) * 2 - 1;
        for (let px = pad; px < cell - pad; px++) {
          const nx = ((px + 0.5 - pad) / usable) * 2 - 1;
          const ox = bounds.cx + (right[0] * nx + up[0] * ny) * bounds.radius;
          const oy = bounds.cy + (right[1] * nx + up[1] * ny) * bounds.radius;
          const oz = bounds.cz + (right[2] * nx + up[2] * ny) * bounds.radius;

          let bestT = -Infinity;
          let hitR = 0;
          let hitG = 0;
          let hitB = 0;
          let hitNx = 0;
          let hitNy = 1;
          let hitNz = 0;
          let hitSky = 1;

          // Ray-sphere intersection against clumps.
          for (let c = 0; c < cl.count; c++) {
            const cr = cl.radius[c] * 1.15;
            const dx = ox - cl.x[c];
            const dy = oy - cl.y[c];
            const dz = oz - cl.z[c];
            const b = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
            const c0 = dx * dx + dy * dy + dz * dz - cr * cr;
            const disc = b * b - c0;
            if (disc < 0) continue;
            // Nearest hit along +fwd (front of tree facing camera).
            const t = -b + Math.sqrt(disc);
            if (t > bestT) {
              bestT = t;
              const hx = ox + fwd[0] * t;
              const hy = oy + fwd[1] * t;
              const hz = oz + fwd[2] * t;
              const nl = Math.hypot(hx - cl.x[c], hy - cl.y[c], hz - cl.z[c]) || 1;
              hitNx = (0.4 * (hx - cl.x[c])) / nl + 0.6 * cl.nx[c];
              hitNy = (0.4 * (hy - cl.y[c])) / nl + 0.6 * cl.ny[c];
              hitNz = (0.4 * (hz - cl.z[c])) / nl + 0.6 * cl.nz[c];
              const hl = Math.hypot(hitNx, hitNy, hitNz) || 1;
              hitNx /= hl;
              hitNy /= hl;
              hitNz /= hl;
              hitR = leafCol[0];
              hitG = leafCol[1];
              hitB = leafCol[2];
              hitSky = skyAt(volume, hx, hy, hz) * (1 - cl.depth[c] * 0.35);
            }
          }

          // Ray-capsule approximation against wood segments.
          for (let s = 0; s < sk.count; s++) {
            const p = sk.parent[s];
            if (p < 0) continue;
            const sr = Math.max(sk.radius[s], sk.radius[p]);
            if (sr * cell < bounds.radius * 0.45) continue;
            const ax = sk.x[p];
            const ay = sk.y[p];
            const az = sk.z[p];
            const vx = sk.x[s] - ax;
            const vy = sk.y[s] - ay;
            const vz = sk.z[s] - az;
            const mx = 0.5 * (ax + sk.x[s]);
            const my = 0.5 * (ay + sk.y[s]);
            const mz = 0.5 * (az + sk.z[s]);
            const segHalf = 0.5 * Math.hypot(vx, vy, vz) + sr;
            const dx = ox - mx;
            const dy = oy - my;
            const dz = oz - mz;
            const b = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
            const c0 = dx * dx + dy * dy + dz * dz - segHalf * segHalf;
            if (b * b - c0 < 0) continue;
            // Closest approach between ray ox + t * fwd and segment a -> a + v.
            const vv = vx * vx + vy * vy + vz * vz;
            const fv = fwd[0] * vx + fwd[1] * vy + fwd[2] * vz;
            const denom = Math.max(1e-6, vv - fv * fv);
            const da = (ox - ax) * vx + (oy - ay) * vy + (oz - az) * vz;
            const df = (ox - ax) * fwd[0] + (oy - ay) * fwd[1] + (oz - az) * fwd[2];
            const uSeg = Math.min(1, Math.max(0, (da - fv * df) / denom));
            const cxp = ax + vx * uSeg;
            const cyp = ay + vy * uSeg;
            const czp = az + vz * uSeg;
            const rx = ox - cxp;
            const ry = oy - cyp;
            const rz = oz - czp;
            const rb = rx * fwd[0] + ry * fwd[1] + rz * fwd[2];
            const rc = rx * rx + ry * ry + rz * rz - sr * sr;
            const rdisc = rb * rb - rc;
            if (rdisc < 0) continue;
            const t = -rb + Math.sqrt(rdisc);
            if (t > bestT) {
              bestT = t;
              const hx = ox + fwd[0] * t;
              const hy = oy + fwd[1] * t;
              const hz = oz + fwd[2] * t;
              const nl = Math.hypot(hx - cxp, hy - cyp, hz - czp) || 1;
              hitNx = (hx - cxp) / nl;
              hitNy = (hy - cyp) / nl;
              hitNz = (hz - czp) / nl;
              hitR = barkCol[0];
              hitG = barkCol[1];
              hitB = barkCol[2];
              hitSky = skyAt(volume, hx, hy, hz) * 0.85;
            }
          }

          if (bestT > -Infinity) {
            const idx = (row * cell + py) * width + (col * cell + px);
            const o = idx * 4;
            cellDepth[py * cell + px] = bestT;
            const depth01 = Math.min(1, Math.max(0, 0.5 + bestT / (2 * bounds.radius)));
            const [onu, onv] = octEncodeNormal(hitNx, hitNy, hitNz);
            albedoAlpha[o] = Math.round(Math.sqrt(Math.min(1, Math.max(0, hitR))) * 255);
            albedoAlpha[o + 1] = Math.round(Math.sqrt(Math.min(1, Math.max(0, hitG))) * 255);
            albedoAlpha[o + 2] = Math.round(Math.sqrt(Math.min(1, Math.max(0, hitB))) * 255);
            albedoAlpha[o + 3] = 255;
            normalDepthSky[o] = Math.round(onu * 255);
            normalDepthSky[o + 1] = Math.round(onv * 255);
            normalDepthSky[o + 2] = Math.round(depth01 * 255);
            normalDepthSky[o + 3] = Math.round(Math.min(1, Math.max(0, hitSky)) * 255);
          }
        }
      }
    }
  }
  return { grid, cell, width, height, bounds, albedoAlpha, normalDepthSky };
}

export interface ImpostorSample {
  alpha: number;
  albedo: [number, number, number];
  normal: [number, number, number];
  depth01: number;
  sky: number;
}

/**
 * Sample a CPU-baked impostor sheet from camera direction `(dx, dy, dz)` and quad coordinates
 * `(localX, localY)` in `[-1, 1]^2` using 3-view simplex blending and depth parallax.
 */
export function sampleImpostorCpu(sheet: ImpostorSheet, dx: number, dy: number, dz: number, localX: number, localY: number): ImpostorSample {
  const [ou, ov] = dirToHemiOct(dx, dy, dz);
  const b = hemiOctBlend(ou, ov, sheet.grid);
  const { right, up, fwd } = viewBasisForDir(dx, dy, dz);
  const usable = Math.max(1, sheet.cell - 2 * IMPOSTOR_GUTTER);

  const sampleView = (ci: number, cj: number, sx: number, sy: number) => {
    const px = Math.min(sheet.cell - 1, Math.max(0, IMPOSTOR_GUTTER + (sx * 0.5 + 0.5) * usable));
    const py = Math.min(sheet.cell - 1, Math.max(0, IMPOSTOR_GUTTER + (sy * 0.5 + 0.5) * usable));
    const ix0 = Math.min(sheet.cell - 2, Math.floor(px));
    const iy0 = Math.min(sheet.cell - 2, Math.floor(py));
    const fx = px - ix0;
    const fy = py - iy0;
    const out = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let dyi = 0; dyi < 2; dyi++) {
      for (let dxi = 0; dxi < 2; dxi++) {
        const w = (dxi ? fx : 1 - fx) * (dyi ? fy : 1 - fy);
        const o = ((cj * sheet.cell + iy0 + dyi) * sheet.width + (ci * sheet.cell + ix0 + dxi)) * 4;
        for (let ch = 0; ch < 4; ch++) {
          out[ch] += (sheet.albedoAlpha[o + ch] / 255) * w;
          out[4 + ch] += (sheet.normalDepthSky[o + ch] / 255) * w;
        }
      }
    }
    return out;
  };

  // First pass to estimate depth for subtle parallax offset across the 3 blended views.
  const taps: [number, number, number][] = [
    [b.i0, b.j0, b.w0],
    [b.i1, b.j1, b.w1],
    [b.i2, b.j2, b.w2],
  ];
  let accR = 0;
  let accG = 0;
  let accB = 0;
  let accA = 0;
  let accNu = 0;
  let accNv = 0;
  let accD = 0;
  let accS = 0;

  for (const [ci, cj, w] of taps) {
    if (w <= 0) continue;
    const raw0 = sampleView(ci, cj, localX, localY);
    const vDir = hemiOctToDir((ci + 0.5) / sheet.grid, (cj + 0.5) / sheet.grid);
    const dOff = (raw0[6] / Math.max(raw0[3], 1e-4) - 0.5) * 0.35;
    const pxOff = ((vDir[0] - fwd[0]) * right[0] + (vDir[1] - fwd[1]) * right[1] + (vDir[2] - fwd[2]) * right[2]) * dOff;
    const pyOff = ((vDir[0] - fwd[0]) * up[0] + (vDir[1] - fwd[1]) * up[1] + (vDir[2] - fwd[2]) * up[2]) * dOff;
    const raw = sampleView(ci, cj, localX + pxOff, localY + pyOff);
    accR += raw[0] * w;
    accG += raw[1] * w;
    accB += raw[2] * w;
    accA += raw[3] * w;
    accNu += raw[4] * w;
    accNv += raw[5] * w;
    accD += raw[6] * w;
    accS += raw[7] * w;
  }

  const invA = accA > 1e-4 ? 1 / accA : 0;
  const r = (accR * invA) ** 2;
  const g = (accG * invA) ** 2;
  const bl = (accB * invA) ** 2;
  const normal = octDecodeNormal(accNu * invA, accNv * invA);
  return {
    alpha: accA,
    albedo: [r, g, bl],
    normal,
    depth01: accD * invA,
    sky: accS * invA,
  };
}
