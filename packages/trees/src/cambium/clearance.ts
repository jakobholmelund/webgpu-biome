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
  const step = (i: number, p: number) => (p < 0 ? 0 : Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]));
  for (let u = at, i = 0, run = 0; u >= 0 && i <= 5; run += step(u, parent[u]), u = parent[u], i++) {
    for (let v = to, l = 0, side = 0; v >= 0 && l <= 5; side += l ? step(v, parent[v]) : 0, v = parent[v], l++) {
      if (u === v) return Math.max(run, side) <= 3 * radius(u);
    }
  }
  return false;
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

/** Sparse world-space broad phase for woody segments. The light grid
 * contains leaf density only and cannot distinguish two crossing axes. */
export class WoodIndex {
  private bins = new Map<number, WoodSegment[]>();
  private readonly inv: number;
  private stamp = 0;
  private seen = new Map<WoodSegment, number>();

  constructor(cell: number) {
    this.inv = 1 / Math.max(0.1, cell);
  }

  private visit(a: Point, b: Point, pad: number, visit: (key: number) => void): void {
    const low = (i: number) => Math.floor((Math.min(a[i], b[i]) - pad) * this.inv);
    const high = (i: number) => Math.floor((Math.max(a[i], b[i]) + pad) * this.inv);
    const x0 = low(0), x1 = high(0), y0 = low(1), y1 = high(1), z0 = low(2), z1 = high(2);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      visit(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791));
    }
  }

  add(segment: WoodSegment): void {
    this.visit(segment.a, segment.b, Math.max(segment.r0, segment.r1), key => {
      const bin = this.bins.get(key);
      if (bin) bin.push(segment);
      else this.bins.set(key, [segment]);
    });
  }

  near(a: Point, b: Point, pad: number): WoodSegment[] {
    const stamp = ++this.stamp;
    const out: WoodSegment[] = [];
    this.visit(a, b, pad, key => {
      const bin = this.bins.get(key);
      if (!bin) return;
      for (let i = 0; i < bin.length; i++) {
        const segment = bin[i];
        if (this.seen.get(segment) === stamp) continue;
        this.seen.set(segment, stamp);
        out.push(segment);
      }
    });
    return out;
  }
}
