// Host-supplied surface roots and Raile (1982) trunk-foot envelope.
//
// Physics collides with straight 3D tapered capsules along each root's world-space spine points
// [x, y, z, radius] and with Raile's upright axis-symmetric stump flare below 1.3716 m. The helpers here
// pack host roots into a flat Float32Array, expand each root into 1..3 tapered-capsule segments on an
// instanced template mesh with an underground skirt, and evaluate the exact Raile envelope for both CPU
// tests and GPU vertex shaders.

import * as THREE from "three/webgpu";
import { RAILE_BH } from "./geometry.ts";
import { hash01 } from "./variants.ts";

/** One host-supplied surface root: 2 to 4 points from trunk foot to tip in world metres. */
export interface TreeRoot {
  /** Index into `TreesOptions.trees` (for bark texture, tint, stand light, and canopy shade). */
  tree: number;
  /** 2 to 4 `[x, y, z, radius]` points in world metres, largest at the trunk, tapering to the tip. */
  points: readonly (readonly [x: number, y: number, z: number, radius: number])[];
}

/**
 * Packed host roots: 18 floats per root:
 *   [tree, count, x0, y0, z0, r0, x1, y1, z1, r1, x2, y2, z2, r2, x3, y3, z3, r3]
 * `count` is 2, 3, or 4 (explicit so `r = 0` at a pointed tip is never ambiguous with an unused slot).
 * Trailing unused slots (`k >= count`) are ignored.
 */
export const ROOT_STRIDE = 18;

/** 4 vec4s (16 floats) per tapered-capsule root segment on GPU. */
export const ROOT_SEG_FLOATS = 16;

/** Raile (1982, USDA FS NC-224 eq. 2) offset constant (breast height `RAILE_BH` lives in geometry.ts so workers stay Three-free). */
export const RAILE_FOOT = 0.3048;

/** Subtle circumferential fluting amplitude inside the Raile envelope (keeps total sagitta + chord + flute <= 5 mm). */
export const STUMP_FLUTE_MIN_INSET = 0.0012;
export const STUMP_FLUTE_SPAN_INSET = 0.0014;

// (Side subdivisions round the trunk foot when `stump` is active: held with the wood it shapes, geometry.ts, which a
// worker builds without three.)
export { RAILE_BH, STUMP_FOOT_SIDES } from "./geometry.ts";

/** Cross-section angular span of a host-root capsule segment: -35 deg to +215 deg (16 steps = 15.625 deg). */
export const ROOT_SEG_ANGLE_STEPS = 20;
export const ROOT_SEG_THETA_MIN = (-35 * Math.PI) / 180;
export const ROOT_SEG_THETA_MAX = (215 * Math.PI) / 180;
export const ROOT_SEG_CAP_STEPS = 6;
export const ROOT_SEG_BARREL_STEPS = 3;
export const ROOT_SEG_SKIRT_MIN = 0.05;
export const ROOT_SEG_SKIRT_RADII = 0.35;

/** Pack an array of `TreeRoot` objects into a `ROOT_STRIDE`-aligned `Float32Array`. */
export function packRoots(roots: readonly TreeRoot[]): Float32Array {
  const out = new Float32Array(roots.length * ROOT_STRIDE);
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i];
    const count = r.points.length;
    if (count < 2 || count > 4) {
      throw new RangeError(`TreeRoot ${i} must have 2 to 4 points (got ${count})`);
    }
    const o = i * ROOT_STRIDE;
    out[o] = r.tree;
    out[o + 1] = count;
    for (let k = 0; k < count; k++) {
      const pt = r.points[k];
      out[o + 2 + k * 4] = pt[0];
      out[o + 3 + k * 4] = pt[1];
      out[o + 4 + k * 4] = pt[2];
      out[o + 5 + k * 4] = pt[3];
    }
  }
  return out;
}

/**
 * Raile (1982, eq. 2) stump radius envelope at height `h` above the tree's `y`:
 *   r(h) = trunkRadius * (1 + B * (1.3716 - h_c) / (h_c + 0.3048)),  h_c = clamp(h, 0, 1.3716).
 */
export function evalRaileRadius(trunkRadius: number, B: number, h: number): number {
  const hc = Math.min(RAILE_BH, Math.max(0, h));
  return trunkRadius * (1 + (B * (RAILE_BH - hc)) / (hc + RAILE_FOOT));
}

/**
 * Drawn stump radius and axial slope `dr/dh` with subtle bark fluting tucked strictly `0..5 mm` inside `evalRaileRadius`.
 * At `y <= 0` the flare holds its `y = 0` radius vertically downward as an underground skirt.
 */
export function evalStumpFlutedRadius(
  trunkRadius: number,
  B: number,
  y: number,
  angle: number,
  treeOwn: number,
): { r: number; rEnv: number; drDh: number } {
  const hc = Math.min(RAILE_BH, Math.max(0, y));
  const rEnv = evalRaileRadius(trunkRadius, B, hc);
  const phase = treeOwn * Math.PI * 2;
  const wave = 0.5 + 0.35 * Math.sin(5 * angle + phase) + 0.15 * Math.sin(7 * angle - 1.7 * phase);
  const fadeB = Math.min(1, Math.max(0, B / 0.05));
  const uH = 1 - hc / RAILE_BH;
  const fade = y < RAILE_BH ? uH * uH * fadeB : 0;
  const inset = Math.min(0.25 * rEnv, (STUMP_FLUTE_MIN_INSET + STUMP_FLUTE_SPAN_INSET * wave) * fade);
  const drDh = y > 0 && y < RAILE_BH ? (-trunkRadius * ((RAILE_BH + RAILE_FOOT) * B)) / ((hc + RAILE_FOOT) * (hc + RAILE_FOOT)) : 0;
  return { r: Math.max(0.002, rEnv - inset), rEnv, drDh };
}

export interface UnpackedRootSegments {
  /** `segCount * ROOT_SEG_FLOATS` floats (`4 * vec4` per segment). */
  data: Float32Array;
  segCount: number;
  /** Tree indices referenced by at least one valid host root. */
  treesWithRoots: Set<number>;
}

/**
 * Expand `TreeRoot[]` or `ROOT_STRIDE`-packed `Float32Array` into per-segment GPU records (`4 * vec4` each).
 * Maintains a continuous parallel-transported up/side reference vector across each root's spine segments.
 */
export function unpackRootSegments(roots: readonly TreeRoot[] | Float32Array | null | undefined, treeCount: number): UnpackedRootSegments {
  const treesWithRoots = new Set<number>();
  if (!roots || roots.length === 0 || treeCount <= 0) {
    return { data: new Float32Array(0), segCount: 0, treesWithRoots };
  }
  const packed = roots instanceof Float32Array ? roots : packRoots(roots);
  if (packed.length % ROOT_STRIDE !== 0) {
    throw new RangeError(`Packed roots Float32Array length (${packed.length}) must be a multiple of ROOT_STRIDE (${ROOT_STRIDE})`);
  }
  const rootCount = packed.length / ROOT_STRIDE;

  // Worst case: 3 segments per root.
  const scratch = new Float32Array(rootCount * 3 * ROOT_SEG_FLOATS);
  let segCount = 0;

  for (let ri = 0; ri < rootCount; ri++) {
    const o = ri * ROOT_STRIDE;
    const rawTree = packed[o];
    const tree = Math.round(rawTree);
    const count = Math.round(packed[o + 1]);
    if (!Number.isFinite(rawTree) || tree < 0 || tree >= treeCount || count < 2 || count > 4) continue;

    let valid = true;
    for (let k = 0; k < count; k++) {
      const p = o + 2 + k * 4;
      if (!Number.isFinite(packed[p]) || !Number.isFinite(packed[p + 1]) || !Number.isFinite(packed[p + 2]) || !Number.isFinite(packed[p + 3])) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;

    treesWithRoots.add(tree);
    const rootOwn = hash01(ri, 91);
    const r0 = Math.max(0.002, packed[o + 5]);
    const scaleRadius = Math.max(r0, 0.04);
    let along = 0;

    // Seed initial parallel-transported frame vector perpendicular to first non-zero segment.
    let ux = 0;
    let uy = 1;
    let uz = 0;
    let hasPrev = false;

    for (let k = 0; k < count - 1; k++) {
      const pa = o + 2 + k * 4;
      const pb = pa + 4;
      let ax = packed[pa];
      let ay = packed[pa + 1];
      let az = packed[pa + 2];
      let ra = Math.max(0.001, packed[pa + 3]);
      let bx = packed[pb];
      let by = packed[pb + 1];
      let bz = packed[pb + 2];
      let rb = Math.max(0.001, packed[pb + 3]);

      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      const alongA = along;
      const alongB = along - len * 0.85;
      along = alongB;

      // Collapse completely swallowed spheres so sinAlpha never exceeds 1 and the larger sphere still renders cleanly.
      if (len <= Math.abs(ra - rb) + 1e-4) {
        if (ra >= rb) {
          bx = ax;
          by = ay;
          bz = az;
          rb = ra;
        } else {
          ax = bx;
          ay = by;
          az = bz;
          ra = rb;
        }
      }

      const ddx = bx - ax;
      const ddy = by - ay;
      const ddz = bz - az;
      const dLen = Math.hypot(ddx, ddy, ddz);
      if (dLen > 1e-5) {
        const ndx = ddx / dLen;
        const ndy = ddy / dLen;
        const ndz = ddz / dLen;
        if (!hasPrev) {
          const dotUp = ndy;
          let tx = -ndx * dotUp;
          let ty = 1 - ndy * dotUp;
          let tz = -ndz * dotUp;
          let tl = Math.hypot(tx, ty, tz);
          if (tl < 1e-3) {
            tx = 1 - ndx * ndx;
            ty = -ndy * ndx;
            tz = -ndz * ndx;
            tl = Math.hypot(tx, ty, tz) || 1;
          }
          ux = tx / tl;
          uy = ty / tl;
          uz = tz / tl;
          hasPrev = true;
        } else {
          const dotU = ux * ndx + uy * ndy + uz * ndz;
          let tx = ux - ndx * dotU;
          let ty = uy - ndy * dotU;
          let tz = uz - ndz * dotU;
          const tl = Math.hypot(tx, ty, tz);
          if (tl > 1e-3) {
            ux = tx / tl;
            uy = ty / tl;
            uz = tz / tl;
          }
        }
      } else if (!hasPrev) {
        ux = 0;
        uy = 1;
        uz = 0;
      }

      const so = segCount * ROOT_SEG_FLOATS;
      scratch[so] = ax;
      scratch[so + 1] = ay;
      scratch[so + 2] = az;
      scratch[so + 3] = ra;
      scratch[so + 4] = bx;
      scratch[so + 5] = by;
      scratch[so + 6] = bz;
      scratch[so + 7] = rb;
      scratch[so + 8] = tree;
      scratch[so + 9] = alongA;
      scratch[so + 10] = alongB;
      scratch[so + 11] = rootOwn;
      scratch[so + 12] = ux;
      scratch[so + 13] = uy;
      scratch[so + 14] = uz;
      scratch[so + 15] = scaleRadius;
      segCount++;
    }
  }

  return { data: scratch.slice(0, segCount * ROOT_SEG_FLOATS), segCount, treesWithRoots };
}

/**
 * Shared instanced template geometry for one tapered-capsule host root segment plus its underground skirt.
 * Vertex attribute `aRootGrid` holds `[kind, uParam, theta, skirtFlag]`:
 *   - kind = 0 (back hemisphere cap), uParam in `[0, 0.2, 0.4, 0.6, 0.8]`
 *   - kind = 1 (tapered barrel), uParam in `[0, 0.5, 1.0]`
 *   - kind = 2 (front hemisphere cap), uParam in `[0.2, 0.4, 0.6, 0.8, 1.0]`
 * Columns `0` and `18` drop straight down as an underground skirt from the `-35 deg` / `+215 deg` seams.
 */
export function buildRootTemplateGeometry(): THREE.BufferGeometry {
  const rings: [number, number][] = [];
  for (let i = 0; i < ROOT_SEG_CAP_STEPS; i++) rings.push([0, i / ROOT_SEG_CAP_STEPS]);
  for (let i = 0; i < ROOT_SEG_BARREL_STEPS; i++) rings.push([1, i / (ROOT_SEG_BARREL_STEPS - 1)]);
  for (let i = 1; i <= ROOT_SEG_CAP_STEPS; i++) rings.push([2, i / ROOT_SEG_CAP_STEPS]);

  const cols: [number, number][] = [[ROOT_SEG_THETA_MIN, 1]];
  for (let c = 0; c <= ROOT_SEG_ANGLE_STEPS; c++) {
    const theta = ROOT_SEG_THETA_MIN + ((ROOT_SEG_THETA_MAX - ROOT_SEG_THETA_MIN) * c) / ROOT_SEG_ANGLE_STEPS;
    cols.push([theta, 0]);
  }
  cols.push([ROOT_SEG_THETA_MAX, 1]);

  const nRows = rings.length;
  const nCols = cols.length;
  const grid = new Float32Array(nRows * nCols * 4);
  const pos = new Float32Array(nRows * nCols * 3);

  let vi = 0;
  for (let r = 0; r < nRows; r++) {
    const [kind, uParam] = rings[r];
    for (let c = 0; c < nCols; c++) {
      const [theta, skirt] = cols[c];
      grid[vi * 4] = kind;
      grid[vi * 4 + 1] = uParam;
      grid[vi * 4 + 2] = theta;
      grid[vi * 4 + 3] = skirt;
      vi++;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < nRows - 1; r++) {
    for (let c = 0; c < nCols - 1; c++) {
      const v00 = r * nCols + c;
      const v01 = v00 + 1;
      const v10 = (r + 1) * nCols + c;
      const v11 = v10 + 1;
      // Right-handed (w, u, d) frame makes (v01 - v00) x (v10 - v00) = (+theta) x (+phi) face outward everywhere.
      indices.push(v00, v01, v11, v00, v11, v10);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geom.setAttribute("aRootGrid", new THREE.BufferAttribute(grid, 4));
  geom.setIndex(indices);
  return geom;
}

export interface EvaluatedRootVertex {
  position: [number, number, number];
  normal: [number, number, number];
  axis: [number, number, number];
  u: [number, number, number];
  radial: [number, number, number];
  spineY: number;
  radius: number;
  along: number;
}

/** CPU mirror of the host-root vertex shader evaluation (used by tests to verify <5 mm accuracy & winding). */
export function evalRootSegmentVertex(
  segData: Float32Array,
  segIdx: number,
  grid0: number,
  grid1: number,
  grid2: number,
  grid3: number,
): EvaluatedRootVertex {
  const so = segIdx * ROOT_SEG_FLOATS;
  const ax = segData[so];
  const ay = segData[so + 1];
  const az = segData[so + 2];
  const ra = segData[so + 3];
  const bx = segData[so + 4];
  const by = segData[so + 5];
  const bz = segData[so + 6];
  const rb = segData[so + 7];
  const alongA = segData[so + 9];
  const alongB = segData[so + 10];
  let ux = segData[so + 12];
  let uy = segData[so + 13];
  let uz = segData[so + 14];

  const dxRaw = bx - ax;
  const dyRaw = by - ay;
  const dzRaw = bz - az;
  const len = Math.hypot(dxRaw, dyRaw, dzRaw);
  let dx = 1;
  let dy = 0;
  let dz = 0;
  if (len > 1e-5) {
    dx = dxRaw / len;
    dy = dyRaw / len;
    dz = dzRaw / len;
  } else {
    // Collapsed sphere: pick axis orthogonal to frame u.
    dx = 1 - ux * ux;
    dy = -ux * uy;
    dz = -ux * uz;
    const dl = Math.hypot(dx, dy, dz);
    if (dl > 1e-4) {
      dx /= dl;
      dy /= dl;
      dz /= dl;
    } else {
      dx = 0;
      dy = 0;
      dz = 1;
    }
  }

  // Orthonormalize u against d, and define w = u x d so (w, u, d) is right-handed.
  const dotUD = ux * dx + uy * dy + uz * dz;
  ux -= dx * dotUD;
  uy -= dy * dotUD;
  uz -= dz * dotUD;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const wx = uy * dz - uz * dy;
  const wy = uz * dx - ux * dz;
  const wz = ux * dy - uy * dx;

  const sinAlpha = len > 1e-5 ? Math.max(-0.999, Math.min(0.999, (ra - rb) / len)) : 0;
  const alpha = Math.asin(sinAlpha);

  let cx: number;
  let cy: number;
  let cz: number;
  let R: number;
  let phi: number;
  let along: number;
  if (grid0 < 0.5) {
    cx = ax;
    cy = ay;
    cz = az;
    R = ra;
    phi = -Math.PI * 0.5 + grid1 * (alpha + Math.PI * 0.5);
    along = alongA;
  } else if (grid0 < 1.5) {
    cx = ax + (bx - ax) * grid1;
    cy = ay + (by - ay) * grid1;
    cz = az + (bz - az) * grid1;
    R = ra + (rb - ra) * grid1;
    phi = alpha;
    along = alongA + (alongB - alongA) * grid1;
  } else {
    cx = bx;
    cy = by;
    cz = bz;
    R = rb;
    phi = alpha + grid1 * (Math.PI * 0.5 - alpha);
    along = alongB;
  }

  const cs = Math.cos(grid2);
  const sn = Math.sin(grid2);
  const rx = wx * cs + ux * sn;
  const ry = wy * cs + uy * sn;
  const rz = wz * cs + uz * sn;

  const cPhi = Math.cos(phi);
  const sPhi = Math.sin(phi);
  const nx = dx * sPhi + rx * cPhi;
  const ny = dy * sPhi + ry * cPhi;
  const nz = dz * sPhi + rz * cPhi;

  let px = cx + nx * R;
  let py = cy + ny * R;
  let pz = cz + nz * R;
  if (grid3 > 0.5) {
    const drop = ROOT_SEG_SKIRT_MIN + ROOT_SEG_SKIRT_RADII * R;
    // Tuck slightly inward toward the spine horizontally so steep root slopes never expose a skirt past the capsule flank.
    px = cx + (px - cx) * 0.65;
    py -= drop;
    pz = cz + (pz - cz) * 0.65;
  }

  return {
    position: [px, py, pz],
    normal: [nx, ny, nz],
    axis: [dx, dy, dz],
    u: [ux, uy, uz],
    radial: [rx, ry, rz],
    spineY: cy,
    radius: R,
    along,
  };
}
