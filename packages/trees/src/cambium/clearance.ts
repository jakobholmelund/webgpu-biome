import type { EnvironmentObstacle } from "./sky.ts";

export type Point = readonly [number, number, number];
export interface WoodSegment {
  a: Point;
  b: Point;
  r0: number;
  r1: number;
  tree: object;
  from: number;
  to: number;
}

/**
 * Minimum of squared separation minus squared combined radius over two
 * linearly tapered centerlines. The quadratic reaches its minimum on an
 * edge of the parameter rectangle or at its interior stationary point.
 * Negative means penetration. No sampling interval can miss a thin crossing.
 */
export function separation(a: Point, b: Point, r0: number, r1: number, s: WoodSegment, start = 0): number {
  const x = a[0] - s.a[0], y = a[1] - s.a[1], z = a[2] - s.a[2], r = r0 + s.r0;
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], du = r1 - r0;
  const vx = s.a[0] - s.b[0], vy = s.a[1] - s.b[1], vz = s.a[2] - s.b[2], dv = s.r1 - s.r0;
  const A = ux * ux + uy * uy + uz * uz - du * du;
  const B = ux * vx + uy * vy + uz * vz - du * dv;
  const C = vx * vx + vy * vy + vz * vz - dv * dv;
  const D = ux * x + uy * y + uz * z - du * r;
  const E = vx * x + vy * y + vz * z - dv * r;
  const F = x * x + y * y + z * z - r * r;
  const value = (u: number, v: number) => F + u * (A * u + 2 * D + 2 * B * v) + v * (C * v + 2 * E);
  let best = Math.min(value(start, 0), value(start, 1), value(1, 0), value(1, 1));
  if (A > 0) {
    const u0 = Math.max(start, Math.min(1, -D / A));
    const u1 = Math.max(start, Math.min(1, -(D + B) / A));
    best = Math.min(best, value(u0, 0), value(u1, 1));
  }
  if (C > 0) {
    const v0 = Math.max(0, Math.min(1, -(E + B * start) / C));
    const v1 = Math.max(0, Math.min(1, -(E + B) / C));
    best = Math.min(best, value(start, v0), value(1, v1));
  }
  const det = A * C - B * B;
  if (det > 0 && A > 0) {
    const u = (B * E - C * D) / det, v = (B * D - A * E) / det;
    if (u > start && u < 1 && v > 0 && v < 1) best = Math.min(best, value(u, v));
  }
  return best;
}

/** Whether an axis leaving node `at` and the older segment that ends in
 * `to` still share the swelling of the fork between them. Measured in
 * wood, not in nodes: beyond three radii of that fork they are neighbours
 * and must pass clear of each other like any two branches. */
export function sharedCollar(
  parent: ArrayLike<number>, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>,
  radius: (node: number) => number, at: number, to: number,
): boolean {
  // (The fork first, by its number: most pairs share none, and it is the lengths that cost.)
  let fork = -1;
  for (let u = at, i = 0; fork < 0 && u >= 0 && i <= 5; u = parent[u], i++) {
    for (let v = to, l = 0; v >= 0 && l <= 5; v = parent[v], l++) if (u === v) { fork = u; break; }
  }
  if (fork < 0) return false;
  const step = (i: number, p: number) => (p < 0 ? 0 : Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]));
  let run = 0, side = 0;
  for (let u = at; u !== fork; u = parent[u]) run += step(u, parent[u]);
  for (let v = to; v !== fork; v = parent[v]) if (v !== to) side += step(v, parent[v]);
  return Math.max(run, side) <= 3 * radius(fork);
}

// A swept radius against a padded box or ellipsoid, including the endpoints.
export function hitsObstacle(a: Point, b: Point, radius: number, obstacle: EnvironmentObstacle): boolean {
  let lo = 0, hi = 1, vv = 0, pv = 0, pp = 0;
  for (let i = 0; i < 3; i++) {
    const p = a[i] - obstacle.center[i], v = b[i] - a[i];
    const h = obstacle.halfSize[i] + radius;
    if (obstacle.shape === "box") {
      if (v === 0) {
        if (Math.abs(p) > h) return false;
      } else {
        const t0 = (-h - p) / v, t1 = (h - p) / v;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
        if (hi < lo) return false;
      }
    } else {
      const inv = 1 / Math.max(0.1, h) ** 2;
      vv += v * v * inv;
      pv += p * v * inv;
      pp += p * p * inv;
    }
  }
  if (obstacle.shape === "box") return true;
  const t = vv > 0 ? Math.max(0, Math.min(1, -pv / vv)) : 0;
  return pp + t * (2 * pv + t * vv) <= 1;
}

/** A segment as the index holds it: the box its axis fills, its greatest radius, and the last search that met it. */
interface Held {
  segment: WoodSegment;
  x0: number; x1: number; y0: number; y1: number; z0: number; z1: number;
  r: number;
  stamp: number;
}
/** Rounding never decides whether a segment is within reach (m). */
const REACH_SLACK = 1e-6;
const cellKey = (x: number, y: number, z: number) => Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);

/** Sparse world-space broad phase for woody segments. The light grid
 * contains leaf density only and cannot distinguish two crossing axes. */
export class WoodIndex {
  private readonly bins = new Map<number, Held[]>();
  private readonly inv: number;
  private stamp = 0;

  constructor(cell: number) {
    this.inv = 1 / Math.max(0.1, cell);
  }

  add(segment: WoodSegment): void {
    const { a, b, r0, r1 } = segment, { inv, bins } = this, r = Math.max(r0, r1);
    const held: Held = {
      segment, r, stamp: 0,
      x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]),
      z0: Math.min(a[2], b[2]), z1: Math.max(a[2], b[2]),
    };
    const i1 = Math.floor((held.x1 + r) * inv), j1 = Math.floor((held.y1 + r) * inv), k1 = Math.floor((held.z1 + r) * inv);
    const j0 = Math.floor((held.y0 - r) * inv), k0 = Math.floor((held.z0 - r) * inv);
    for (let i = Math.floor((held.x0 - r) * inv); i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      const key = cellKey(i, j, k), bin = bins.get(key);
      if (bin) bin.push(held);
      else bins.set(key, [held]);
    }
  }

  /** The segments in the cells round an axis from `a` to `b` with a margin `pad`. With `share`, only those whose bark
   * can be within `pad` of that axis and `share` of their own radius more: for who asks what is that near, not how far
   * the nearest is. */
  near(a: Point, b: Point, pad: number, share?: number): WoodSegment[] {
    const { inv, bins } = this, stamp = ++this.stamp, out: WoodSegment[] = [];
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const z0 = Math.min(a[2], b[2]), z1 = Math.max(a[2], b[2]);
    const i1 = Math.floor((x1 + pad) * inv), j1 = Math.floor((y1 + pad) * inv), k1 = Math.floor((z1 + pad) * inv);
    const j0 = Math.floor((y0 - pad) * inv), k0 = Math.floor((z0 - pad) * inv);
    const close = share !== undefined, own = 1 + (share ?? 0), reach = pad + REACH_SLACK;
    for (let i = Math.floor((x0 - pad) * inv); i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      const bin = bins.get(cellKey(i, j, k));
      if (!bin) continue;
      for (let q = 0; q < bin.length; q++) {
        const h = bin[q];
        if (h.stamp === stamp) continue;
        h.stamp = stamp;
        if (close) {
          const dx = h.x0 > x1 ? h.x0 - x1 : x0 > h.x1 ? x0 - h.x1 : 0;
          const dy = h.y0 > y1 ? h.y0 - y1 : y0 > h.y1 ? y0 - h.y1 : 0;
          const dz = h.z0 > z1 ? h.z0 - z1 : z0 > h.z1 ? z0 - h.z1 : 0;
          const most = reach + own * h.r;
          if (dx * dx + dy * dy + dz * dz > most * most) continue;
        }
        out.push(h.segment);
      }
    }
    return out;
  }
}
