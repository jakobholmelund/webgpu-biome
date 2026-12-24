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
  const buckets = new Map<number, number>();
  const next = new Int32Array(n);
  // The cell represents a neighbourhood of one typical spray length.
  let total = 0;
  for (let i = 0; i < n; i++) total += t.scale[i];
  const cell = Math.max(0.1, total / n);
  const key = (a: number, b: number, c: number) => (a * 4096 + b) * 4096 + c;
  for (let i = 0; i < n; i++) {
    const mid = 0.45 * t.scale[i];
    x[i] = (t.x[i] + mid * t.dx[i]) / cell;
    y[i] = (t.y[i] + mid * t.dy[i]) / cell;
    z[i] = (t.z[i] + mid * t.dz[i]) / cell;
    const id = key(Math.floor(x[i]), Math.floor(y[i]), Math.floor(z[i]));
    next[i] = buckets.get(id) ?? -1;
    buckets.set(id, i);
  }
  const c = botanicalClamp > 0 ? (botanicalClamp > 1 ? 1 : botanicalClamp) : 0;
  const relCap = 1.05 + (0.20 - 1.05) * c;
  const absCap = 0.085 * height + (Math.min(0.22, 0.016 * height) - 0.085 * height) * c;
  const maxTotalScale = c > 0 ? 1.24 + (1 - c) * 0.20 : Infinity;
  for (let i = 0; i < n; i++) {
    if (!sk.order[t.nodeIndex[i]]) continue;
    const a = Math.floor(x[i]), b = Math.floor(y[i]), cz = Math.floor(z[i]);
    let crowd = 0;
    for (let u = a - 1; u <= a + 1; u++) {
      for (let v = b - 1; v <= b + 1; v++) {
        for (let w = cz - 1; w <= cz + 1; w++) {
          for (let j = buckets.get(key(u,v,w)) ?? -1; j >= 0; j = next[j]) {
            if (t.nodeIndex[i] === t.nodeIndex[j]) continue;
            const d2 = (x[i]-x[j])**2 + (y[i]-y[j])**2 + (z[i]-z[j])**2;
            if (d2 < 1) crowd += 1 - d2;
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
