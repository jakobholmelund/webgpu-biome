import type { Skeleton, TwigInstances } from "../tree.ts";

/**
 * Give open sprays more growing room. Sample neighbouring foliage at the
 * midpoint of each shoot, after fitting the skeleton to the requested size.
 * All queries use the original scales so the result is independent of order.
 * Neither the attachment nor the number of shoots changes.
 */
export function fillSprays(t: TwigInstances, sk: Skeleton, height: number, strength: number, botanicalClamp = 0): void {
  if (!strength || !t.count) return;
  const n = t.count;
  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
  const cx = new Int32Array(n), cy = new Int32Array(n), cz = new Int32Array(n);
  const next = new Int32Array(n);
  // The cell represents a neighbourhood of one typical spray length.
  let total = 0;
  for (let i = 0; i < n; i++) total += t.scale[i];
  const cell = Math.max(0.1, total / n);
  const invCell = 1 / cell;
  let minA = 0x7fffffff, maxA = -0x7fffffff;
  let minB = 0x7fffffff, maxB = -0x7fffffff;
  let minC = 0x7fffffff, maxC = -0x7fffffff;
  for (let i = 0; i < n; i++) {
    const mid = 0.45 * t.scale[i];
    const xi = (t.x[i] + mid * t.dx[i]) / cell;
    const yi = (t.y[i] + mid * t.dy[i]) / cell;
    const zi = (t.z[i] + mid * t.dz[i]) / cell;
    x[i] = xi; y[i] = yi; z[i] = zi;
    const a = Math.floor(x[i]), b = Math.floor(y[i]), c0 = Math.floor(z[i]);
    cx[i] = a; cy[i] = b; cz[i] = c0;
    if (a < minA) minA = a; if (a > maxA) maxA = a;
    if (b < minB) minB = b; if (b > maxB) maxB = b;
    if (c0 < minC) minC = c0; if (c0 > maxC) maxC = c0;
  }
  void invCell;
  const nx = maxA - minA + 1, ny = maxB - minB + 1, nz = maxC - minC + 1;
  const vol = nx * ny * nz;
  const useDense = vol > 0 && vol <= 65536 && maxA < 2048 && minA > -2048 && maxB < 2048 && minB > -2048 && maxC < 2048 && minC > -2048;
  const nyz = ny * nz;
  let dHead: Int32Array | null = null;
  let hKeys: Float64Array | null = null;
  let hHead: Int32Array | null = null;
  let hUsed: Uint8Array | null = null;
  let hMask = 0;
  const key = (a: number, b: number, c0: number) => (a * 4096 + b) * 4096 + c0;
  if (useDense) {
    dHead = new Int32Array(vol).fill(-1);
    for (let i = 0; i < n; i++) {
      const slot = (cx[i] - minA) * nyz + (cy[i] - minB) * nz + (cz[i] - minC);
      next[i] = dHead[slot];
      dHead[slot] = i;
    }
  } else {
    let cap = 256;
    while (cap < n * 2) cap <<= 1;
    hMask = cap - 1;
    hKeys = new Float64Array(cap);
    hHead = new Int32Array(cap);
    hUsed = new Uint8Array(cap);
    for (let i = 0; i < n; i++) {
      const id = key(cx[i], cy[i], cz[i]);
      let slot = (Math.imul(cx[i], 73856093) ^ Math.imul(cy[i], 19349663) ^ Math.imul(cz[i], 83492791)) & hMask;
      while (hUsed[slot] && hKeys[slot] !== id) slot = (slot + 1) & hMask;
      if (!hUsed[slot]) { hUsed[slot] = 1; hKeys[slot] = id; next[i] = -1; hHead[slot] = i; }
      else { next[i] = hHead[slot]; hHead[slot] = i; }
    }
  }
  const c = botanicalClamp > 0 ? (botanicalClamp > 1 ? 1 : botanicalClamp) : 0;
  const relCap = 1.05 + (0.20 - 1.05) * c;
  const absCap = 0.085 * height + (Math.min(0.22, 0.016 * height) - 0.085 * height) * c;
  const maxTotalScale = c > 0 ? 1.24 + (1 - c) * 0.20 : Infinity;
  const nodeIndex = t.nodeIndex, skOrder = sk.order;
  for (let i = 0; i < n; i++) {
    const ni = nodeIndex[i];
    if (!skOrder[ni]) continue;
    const a = cx[i], b = cy[i], c0 = cz[i];
    const xi = x[i], yi = y[i], zi = z[i];
    let crowd = 0;
    if (useDense) {
      const u0 = a - 1 > minA ? a - 1 : minA, u1 = a + 1 < maxA ? a + 1 : maxA;
      const v0 = b - 1 > minB ? b - 1 : minB, v1 = b + 1 < maxB ? b + 1 : maxB;
      const w0 = c0 - 1 > minC ? c0 - 1 : minC, w1 = c0 + 1 < maxC ? c0 + 1 : maxC;
      for (let u = u0; u <= u1; u++) {
        const uOff = (u - minA) * nyz;
        for (let v = v0; v <= v1; v++) {
          const uvOff = uOff + (v - minB) * nz - minC;
          for (let w = w0; w <= w1; w++) {
            for (let j = dHead![uvOff + w]; j >= 0; j = next[j]) {
              if (ni === nodeIndex[j]) continue;
              const dx = xi - x[j], dy = yi - y[j], dz = zi - z[j];
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < 1) crowd += 1 - d2;
            }
          }
        }
      }
    } else {
      for (let u = a - 1; u <= a + 1; u++) {
        const hu = Math.imul(u, 73856093);
        for (let v = b - 1; v <= b + 1; v++) {
          const huv = hu ^ Math.imul(v, 19349663);
          for (let w = c0 - 1; w <= c0 + 1; w++) {
            const id = key(u, v, w);
            let slot = (huv ^ Math.imul(w, 83492791)) & hMask;
            while (hUsed![slot] && hKeys![slot] !== id) slot = (slot + 1) & hMask;
            if (!hUsed![slot]) continue;
            for (let j = hHead![slot]; j >= 0; j = next[j]) {
              if (ni === nodeIndex[j]) continue;
              const dx = xi - x[j], dy = yi - y[j], dz = zi - z[j];
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < 1) crowd += 1 - d2;
            }
          }
        }
      }
    }
    const room = 1 / (1 + crowd * 0.08);
    // Taper the response on small trees and keep hanging sprays above ground.
    const reach = Math.min(relCap * t.scale[i], absCap) * strength * room;
    const clearance = t.y[i] / Math.max(0.25, -1.6 * t.dy[i]) - t.scale[i];
    const nextScale = t.scale[i] + Math.max(0, Math.min(reach, clearance));
    t.scale[i] = c > 0 ? Math.min(maxTotalScale, nextScale) : nextScale;
  }
}

/**
 * No spray larger than this many times the tree's median spray. The largest stood at the crown's top and edge (an oak's
 * up to 1.57 times its median), three to a place on its finest wood, and read as single feathers clear of the crown.
 * Chosen blind on the oak and the beech against none, and against 1.0, which thinned the oak in leaf
 * (docs/CAMBIUM_BENCHMARK.md).
 */
export const LARGEST_SPRAY = 1.15;

/** Hold a tree's largest sprays to `LARGEST_SPRAY`. After growth, which reads its own sprays: the wood is not changed. */
export function capSprays(t: TwigInstances): void {
  if (!t.count) return;
  const most = LARGEST_SPRAY * Float32Array.from(t.scale).sort()[t.count >> 1];
  for (let i = 0; i < t.count; i++) if (t.scale[i] > most) t.scale[i] = most;
}
