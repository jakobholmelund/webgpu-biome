// Tight per-variant bounds and per-instance culling spheres matching the vertex shader's
// piecewise vertical fit, C1 gravitropic J-curve lean, yaw, mirroring, dab scale, and wind margin.
//
// Plain arithmetic (no Three.js): shared by engine.ts and unit tests.

import { type Pieces } from "./geometry.ts";
import { fromHalf } from "./half.ts";
import { LEAN_CROWN_SLOPE } from "./light.ts";
import { RAILE_BH } from "./roots.ts";
import { type GrownTree } from "./tree.ts";

/** Variant-space bounds used to build the culling sphere of every tree wearing this shape. */
export interface VariantCullBounds {
  cx: number;
  cz: number;
  /** Horizontal radius from `(cx, cz)` covering wood, foliage, shoots, and dab discs at `dabScale = 1`. */
  rXZ: number;
  /** 3D bounding-sphere radius from `(cx, 0.5*(minY+maxY), cz)` covering the same geometry at `dabScale = 1`. */
  rSph: number;
  /** Largest dab disc half-extent (including per-dab jitter) included in the bounds. */
  dabPad: number;
  minY: number;
  maxY: number;
}

/** World-space culling sphere plus the tree-frame centre `(qx, cyF, qz)` before yaw. */
export interface CullSphere {
  x: number;
  y: number;
  z: number;
  radius: number;
  qx: number;
  cyF: number;
  qz: number;
}

/** Minimal attribute view satisfied by both `Pieces["attributes"][k]` and `THREE.BufferAttribute`. */
interface AttrView {
  array: ArrayLike<number>;
  itemSize?: number;
  size?: number;
}

/** One piece buffer paired with its optional packed/drawn attributes and index. */
export interface PieceBoundsSource {
  pieces: Pieces;
  attributes?: ReadonlyMap<string, AttrView>;
  index?: ArrayLike<number>;
}

const isUint16 = (a: ArrayLike<number>): a is Uint16Array => a instanceof Uint16Array;

const readAt = (arr: ArrayLike<number>, i: number, half: boolean): number => (half ? fromHalf(arr[i]) : arr[i]);

/** C1 gravitropic J-curve vertical weighting matching `engine.ts` `leanBendNode` exactly (regular & stump modes). */
export function leanBendAt(y: number, crownBase: number, height: number, isStump: boolean): number {
  if (isStump) {
    const yHold = Math.max(RAILE_BH, crownBase);
    if (y <= yHold) return 0;
    const ySub = y - yHold;
    const bSub = Math.max((height - yHold) * 0.5, 0.25);
    return ySub < bSub ? (ySub * ySub * LEAN_CROWN_SLOPE * 0.5) / bSub : (ySub - bSub * 0.5) * LEAN_CROWN_SLOPE;
  }
  if (y <= 0) return y;
  const b = Math.max(crownBase, 0.05);
  return y < b ? y - ((1 - LEAN_CROWN_SLOPE) * 0.5 * y * y) / b : (1 - LEAN_CROWN_SLOPE) * 0.5 * b + LEAN_CROWN_SLOPE * y;
}

function getAttr(src: PieceBoundsSource, name: string): { arr: ArrayLike<number>; stride: number; half: boolean } | null {
  const drawn = src.attributes?.get(name);
  if (drawn) {
    return { arr: drawn.array, stride: drawn.itemSize ?? drawn.size ?? 4, half: isUint16(drawn.array) };
  }
  const raw = src.pieces.attributes[name];
  if (!raw) return null;
  return { arr: raw.array, stride: raw.size, half: false };
}

/** Visit every vertex index referenced by variant `v`'s range in `src`. */
function forRangeVertices(
  src: PieceBoundsSource,
  v: number,
  visit: (vi: number, inCardPrefix: boolean) => void,
): void {
  const range = src.pieces.ranges[v];
  if (!range || range.indexCount <= 0) return;
  const idx = src.index ?? src.pieces.index;
  const first = range.firstIndex;
  const end = first + range.indexCount;
  const base = range.baseVertex;
  const cardEnd = range.close ? first + range.close.cardIndexCount : end;
  // Track unique indices within the range via a compact generation-free set? Ranges can be small or large;
  // for typical wood/dab buffers a local Uint8Array over [0..span] is fast and avoids duplicate math.
  let minI = Infinity;
  let maxI = -1;
  for (let k = first; k < end; k++) {
    const raw = idx[k];
    if (raw < minI) minI = raw;
    if (raw > maxI) maxI = raw;
  }
  if (maxI < minI) return;
  // When cards and physical shoots share a range, visit the two sub-ranges cleanly so dab padding applies only to cards.
  const span = maxI - minI + 1;
  if (span <= 262144 && cardEnd === end) {
    const seen = new Uint8Array(span);
    for (let k = first; k < end; k++) {
      const local = idx[k] - minI;
      if (seen[local]) continue;
      seen[local] = 1;
      visit(base + idx[k], true);
    }
    return;
  }
  if (cardEnd < end && span <= 262144) {
    const seen = new Uint8Array(span);
    for (let k = first; k < cardEnd; k++) {
      const local = idx[k] - minI;
      if (seen[local]) continue;
      seen[local] = 1;
      visit(base + idx[k], true);
    }
    for (let k = cardEnd; k < end; k++) {
      const local = idx[k] - minI;
      if (seen[local] & 2) continue;
      seen[local] |= 2;
      visit(base + idx[k], false);
    }
    return;
  }
  for (let k = first; k < end; k++) visit(base + idx[k], k < cardEnd);
}

/**
 * Compute tight variant-space bounds for variant `v` over its grown data (skeleton, clumps,
 * palm fronds, twigs) and built geometry buffers (`dabs`, `sheets`, `fronds`, `wood`).
 */
export function computeVariantCullBounds(
  grown: GrownTree,
  v: number,
  sources: {
    dabs?: readonly PieceBoundsSource[];
    sheets?: readonly PieceBoundsSource[];
    fronds?: readonly PieceBoundsSource[];
    wood?: readonly PieceBoundsSource[];
    painterly?: boolean;
  } = {},
): VariantCullBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let dabPad = 0;

  const includeAABB = (x: number, y: number, z: number, padXZ: number, padY = padXZ) => {
    if (x - padXZ < minX) minX = x - padXZ;
    if (x + padXZ > maxX) maxX = x + padXZ;
    if (y - padY < minY) minY = y - padY;
    if (y + padY > maxY) maxY = y + padY;
    if (z - padXZ < minZ) minZ = z - padXZ;
    if (z + padXZ > maxZ) maxZ = z + padXZ;
  };

  const dabSizeMul = sources.painterly ? 1.13 : 1;
  const hasDabs = Boolean(sources.dabs && sources.dabs.length > 0);

  const visitAll = (onPoint: (x: number, y: number, z: number, padXZ: number) => void) => {
    const sk = grown.skeleton;
    for (let i = 0; i < sk.count; i++) onPoint(sk.x[i], sk.y[i], sk.z[i], sk.radius[i]);
    const cl = grown.clumps;
    const clumpMul = hasDabs ? 1 : 1.45;
    for (let i = 0; i < cl.count; i++) onPoint(cl.x[i], cl.y[i], cl.z[i], cl.radius[i] * clumpMul);
    if (grown.palm) {
      for (const f of grown.palm.fronds) {
        const pad = Math.max(0.2, f.width);
        for (const p of f.points) onPoint(p[0], p[1], p[2], pad);
      }
    }
    const tw = grown.cambium?.twigs;
    if (tw) {
      for (let i = 0; i < tw.count; i++) {
        const sc = tw.scale[i];
        const x = tw.x[i];
        const y = tw.y[i];
        const z = tw.z[i];
        onPoint(x, y, z, Math.max(0.25, sc * 0.65));
        onPoint(x + tw.dx[i] * sc, y + tw.dy[i] * sc, z + tw.dz[i] * sc, Math.max(0.1, sc * 0.15));
      }
    }
    if (sources.sheets) {
      for (const src of sources.sheets) {
        const pos = getAttr(src, "position");
        if (!pos) continue;
        forRangeVertices(src, v, (vi) => {
          const o = vi * pos.stride;
          onPoint(readAt(pos.arr, o, pos.half), readAt(pos.arr, o + 1, pos.half), readAt(pos.arr, o + 2, pos.half), 0);
        });
      }
    }
    if (sources.fronds) {
      for (const src of sources.fronds) {
        const pos = getAttr(src, "position");
        if (!pos) continue;
        forRangeVertices(src, v, (vi) => {
          const o = vi * pos.stride;
          onPoint(readAt(pos.arr, o, pos.half), readAt(pos.arr, o + 1, pos.half), readAt(pos.arr, o + 2, pos.half), 0);
        });
      }
    }
    if (sources.wood) {
      for (const src of sources.wood) {
        const pos = getAttr(src, "position");
        const rad = getAttr(src, "aRadial");
        if (!pos) continue;
        forRangeVertices(src, v, (vi) => {
          const po = vi * pos.stride;
          let x = readAt(pos.arr, po, pos.half);
          let y = readAt(pos.arr, po + 1, pos.half);
          let z = readAt(pos.arr, po + 2, pos.half);
          if (rad) {
            const ro = vi * rad.stride;
            const r = readAt(rad.arr, ro + 3, rad.half);
            x += readAt(rad.arr, ro, rad.half) * r;
            y += readAt(rad.arr, ro + 1, rad.half) * r;
            z += readAt(rad.arr, ro + 2, rad.half) * r;
          }
          onPoint(x, y, z, 0);
        });
      }
    }
    if (sources.dabs) {
      for (const src of sources.dabs) {
        const pos = getAttr(src, "position");
        const dab = getAttr(src, "aDab");
        if (!pos) continue;
        forRangeVertices(src, v, (vi, inCardPrefix) => {
          const po = vi * pos.stride;
          const x = readAt(pos.arr, po, pos.half);
          const y = readAt(pos.arr, po + 1, pos.half);
          const z = readAt(pos.arr, po + 2, pos.half);
          const pad = inCardPrefix && dab ? Math.max(0, readAt(dab.arr, vi * dab.stride + 2, dab.half)) * dabSizeMul : 0;
          if (pad > dabPad) dabPad = pad;
          onPoint(x, y, z, pad);
        });
      }
    }
  };

  visitAll((x, y, z, pad) => includeAABB(x, y, z, pad));

  if (!Number.isFinite(minX)) {
    const h = Math.max(0.25, grown.size.height);
    const r = Math.max(0.25, grown.size.crownRadius);
    return {
      cx: 0,
      cz: 0,
      rXZ: r,
      rSph: Math.hypot(r, h * 0.5),
      dabPad: 0,
      minY: 0,
      maxY: h,
    };
  }

  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  const cz = 0.5 * (minZ + maxZ);
  let rXZ = 0;
  let rSph = 0;
  visitAll((x, y, z, pad) => {
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const dXZ = Math.hypot(dx, dz) + pad;
    if (dXZ > rXZ) rXZ = dXZ;
    const dSph = Math.hypot(dx, dy, dz) + pad;
    if (dSph > rSph) rSph = dSph;
  });

  return { cx, cz, rXZ: Math.max(0.25, rXZ), rSph: Math.max(0.25, rSph), dabPad, minY, maxY };
}

/**
 * Compute the world-space culling sphere of one placed tree from its variant bounds,
 * matching the vertex shader's piecewise height fit, J-curve lean, yaw, mirroring, dab scale,
 * and a 6% height wind-sway margin.
 */
export function treeCullSphere(
  tree: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    height: number;
    crownBase: number;
    crownRadius: number;
    leanX: number;
    leanZ: number;
    mirror: number;
    isStump: boolean;
  },
  grownSize: { height: number; crownBase: number; crownRadius: number },
  bounds: VariantCullBounds,
  dabScale = 1,
): CullSphere {
  const across = tree.crownRadius / Math.max(grownSize.crownRadius, 1e-4);
  const trunkUp = tree.crownBase / Math.max(grownSize.crownBase, 0.01);
  const crownUp = (tree.height - tree.crownBase) / Math.max(grownSize.height - grownSize.crownBase, 0.01);
  const fitY = (y: number) =>
    y < 0 ? y * Math.max(trunkUp, 0.75) : y < grownSize.crownBase ? y * trunkUp : tree.crownBase + (y - grownSize.crownBase) * crownUp;

  const yLo = fitY(bounds.minY);
  const yHi = fitY(bounds.maxY);
  const cyF = 0.5 * (yLo + yHi);
  const halfY = 0.5 * (yHi - yLo);

  const lyMid = leanBendAt(cyF, tree.crownBase, tree.height, tree.isStump);
  const lyLo = leanBendAt(yLo, tree.crownBase, tree.height, tree.isStump);
  const lyHi = leanBendAt(yHi, tree.crownBase, tree.height, tree.isStump);

  const qx = bounds.cx * tree.mirror * across + tree.leanX * lyMid;
  const qz = bounds.cz * across + tree.leanZ * lyMid;
  const yawC = Math.cos(tree.yaw);
  const yawS = Math.sin(tree.yaw);

  const leanSpread = Math.hypot(tree.leanX, tree.leanZ) * Math.max(Math.abs(lyHi - lyMid), Math.abs(lyLo - lyMid));
  const fitSize = 0.5 * (across + crownUp);
  const ds = Math.max(dabScale, 1);
  const dabExtraXZ = Math.max(0, ds * fitSize - across) * bounds.dabPad;
  const dabExtraY = Math.max(0, ds * fitSize - crownUp) * bounds.dabPad;
  const cylR = Math.hypot(bounds.rXZ * across + dabExtraXZ + leanSpread, halfY + dabExtraY);
  const maxScale = Math.max(across, crownUp, Math.max(trunkUp, 0.75));
  const cyErr = Math.abs(fitY(0.5 * (bounds.minY + bounds.maxY)) - cyF);
  const sphR = bounds.rSph * maxScale + Math.max(0, ds * fitSize - maxScale) * bounds.dabPad + cyErr + leanSpread;

  const radius = Math.min(cylR, sphR) + tree.height * 0.06;

  return {
    x: tree.x + qx * yawC + qz * yawS,
    y: tree.y + cyF,
    z: tree.z + qz * yawC - qx * yawS,
    radius,
    qx,
    cyF,
    qz,
  };
}
