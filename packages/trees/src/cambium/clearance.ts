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
export function separationRaw(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number,
  sax: number, say: number, saz: number, sbx: number, sby: number, sbz: number, sr0: number, sr1: number,
  start = 0,
): number {
  const x = ax - sax, y = ay - say, z = az - saz, r = r0 + sr0;
  const ux = bx - ax, uy = by - ay, uz = bz - az, du = r1 - r0;
  const vx = sax - sbx, vy = say - sby, vz = saz - sbz, dv = sr1 - sr0;
  const A = ux * ux + uy * uy + uz * uz - du * du;
  const B = ux * vx + uy * vy + uz * vz - du * dv;
  const C = vx * vx + vy * vy + vz * vz - dv * dv;
  const D = ux * x + uy * y + uz * z - du * r;
  const E = vx * x + vy * y + vz * z - dv * r;
  const F = x * x + y * y + z * z - r * r;
  const D2 = 2 * D, E2 = 2 * E, B2 = 2 * B;
  const v00 = F + start * (A * start + D2);
  const v01 = F + start * (A * start + D2 + B2) + (C + E2);
  const v10 = F + (A + D2);
  const v11 = F + (A + D2 + B2) + (C + E2);
  let best = v00 < v01 ? v00 : v01;
  if (v10 < best) best = v10;
  if (v11 < best) best = v11;
  if (A > 0) {
    let u0 = -D / A;
    if (u0 < start) u0 = start;
    else if (u0 > 1) u0 = 1;
    const val0 = F + u0 * (A * u0 + D2);
    if (val0 < best) best = val0;
    let u1 = -(D + B) / A;
    if (u1 < start) u1 = start;
    else if (u1 > 1) u1 = 1;
    const val1 = F + u1 * (A * u1 + D2 + B2) + (C + E2);
    if (val1 < best) best = val1;
  }
  if (C > 0) {
    let v0 = -(E + B * start) / C;
    if (v0 < 0) v0 = 0;
    else if (v0 > 1) v0 = 1;
    const val0 = F + start * (A * start + D2 + B2 * v0) + v0 * (C * v0 + E2);
    if (val0 < best) best = val0;
    let v1 = -(E + B) / C;
    if (v1 < 0) v1 = 0;
    else if (v1 > 1) v1 = 1;
    const val1 = F + (A + D2 + B2 * v1) + v1 * (C * v1 + E2);
    if (val1 < best) best = val1;
  }
  const det = A * C - B * B;
  if (det > 0 && A > 0) {
    const u = (B * E - C * D) / det, v = (B * D - A * E) / det;
    if (u > start && u < 1 && v > 0 && v < 1) {
      const val = F + u * (A * u + D2 + B2 * v) + v * (C * v + E2);
      if (val < best) best = val;
    }
  }
  return best;
}

export function separation(a: Point, b: Point, r0: number, r1: number, s: WoodSegment, start = 0): number {
  return separationRaw(a[0], a[1], a[2], b[0], b[1], b[2], r0, r1, s.a[0], s.a[1], s.a[2], s.b[0], s.b[1], s.b[2], s.r0, s.r1, start);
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

/** Rounding never decides whether a segment is within reach (m). */
const REACH_SLACK = 1e-6;

/** Sparse world-space broad phase for woody segments. The light grid
 * contains leaf density only and cannot distinguish two crossing axes. */
export class WoodIndex {
  private inv: number;
  private sub = 1;
  private subInv: number;
  private maxSegR = 0;
  private stamp = 0;

  // Flat segment storage:
  // `aabb`: stride 8 [x0, x1, y0, y1, z0, z1, maxR, 0] (1 cache line per segment for fast broad-phase / AABB reject)
  // `seg`:  stride 8 [ax, ay, az, bx, by, bz, r0, r1]  (touched only when AABB reject passes)
  count = 0;
  private segCap = 1024;
  aabb = new Float64Array(1024 * 8);
  seg = new Float64Array(1024 * 8);
  maxR = new Float64Array(1024);
  from = new Int32Array(1024);
  to = new Int32Array(1024);
  private stamps = new Int32Array(1024);
  trees: (object | undefined)[] = [];
  singleTree: object | undefined;
  multiTree = false;
  private segObjs: (WoodSegment | undefined)[] = [];

  // Direct dense subcell grid with L1-resident `(i, j)` row occupancy bitmasks (eliminates empty-cell scans
  // and 16 KB strides while preserving exact `(i, j, k)` traversal & `hits[]` order; O(1) epoch clear).
  // Falls back seamlessly to the exact collision-free open-addressed hash table outside that box.
  private readonly isLarge: boolean;
  private readonly dMinXZ: number;
  private readonly dMaxXZ: number;
  private readonly dOffXZ: number;
  private readonly dMinY = -4;
  private readonly dMaxY: number;
  private readonly dOffY = 4;
  private readonly dShiftY: number;
  private planeEpoch: Int32Array;
  private rowEpoch: Int32Array;
  private rowLo: Uint32Array;
  private rowHi: Uint32Array;
  private denseHead: Int32Array;
  private allInDense = true;

  // Exact collision-free open-addressed 3D spatial hash table with epoch clear & linked lists
  private tableCap = 4096;
  private tableMask = 4095;
  private cellCount = 0;
  private cellEpoch = 1;
  private cellUsed = new Int32Array(4096);
  private cellI = new Int32Array(4096);
  private cellJ = new Int32Array(4096);
  private cellK = new Int32Array(4096);
  private cellHead = new Int32Array(4096);
  private minI = 0x7fffffff;
  private maxI = -0x7fffffff;
  private minJ = 0x7fffffff;
  private maxJ = -0x7fffffff;
  private minK = 0x7fffffff;
  private maxK = -0x7fffffff;

  private entryCount = 0;
  private entryCap = 16384;
  private entrySeg = new Int32Array(16384);
  private entryNext = new Int32Array(16384);

  /** Reusable hit buffer written by `queryIds` (valid until next `queryIds` on this index). */
  hits = new Int32Array(512);

  constructor(cell: number, large = false) {
    this.isLarge = large;
    if (large) {
      this.dMinXZ = -32; this.dMaxXZ = 31; this.dOffXZ = 32;
      this.dMaxY = 59; this.dShiftY = 6;
      this.planeEpoch = new Int32Array(64);
      this.rowEpoch = new Int32Array(4096);
      this.rowLo = new Uint32Array(4096);
      this.rowHi = new Uint32Array(4096);
      this.denseHead = new Int32Array(262144);
    } else {
      this.dMinXZ = -16; this.dMaxXZ = 15; this.dOffXZ = 16;
      this.dMaxY = 27; this.dShiftY = 5;
      this.planeEpoch = new Int32Array(32);
      this.rowEpoch = new Int32Array(1024);
      this.rowLo = new Uint32Array(1024);
      this.rowHi = new Uint32Array(0);
      this.denseHead = new Int32Array(32768);
    }
    const c = Math.max(0.1, cell);
    const inv = 1 / c;
    this.inv = inv;
    // Power-of-two subdivision keeps `x * (sub * inv) === sub * (x * inv)` exact in IEEE 754 binary64,
    // so coarse cell `m` is the exact union of subcells `[m * sub, (m + 1) * sub - 1]`.
    const sub = c >= 2.0 ? 4 : c >= 1.0 ? 2 : 1;
    this.sub = sub;
    this.subInv = sub * inv;
  }

  /** Reset for reuse without reallocating backing typed arrays. */
  clear(cell: number): void {
    const c = Math.max(0.1, cell);
    const inv = 1 / c;
    this.inv = inv;
    const sub = c >= 2.0 ? 4 : c >= 1.0 ? 2 : 1;
    this.sub = sub;
    this.subInv = sub * inv;
    this.maxSegR = 0;
    this.count = 0;
    this.cellCount = 0;
    this.entryCount = 0;
    this.minI = 0x7fffffff; this.maxI = -0x7fffffff;
    this.minJ = 0x7fffffff; this.maxJ = -0x7fffffff;
    this.minK = 0x7fffffff; this.maxK = -0x7fffffff;
    this.trees.length = 0;
    this.singleTree = undefined;
    this.multiTree = false;
    this.segObjs.length = 0;
    this.allInDense = true;
    if (++this.cellEpoch >= 0x7ffffff0) {
      this.cellUsed.fill(0);
      this.planeEpoch.fill(0);
      this.rowEpoch.fill(0);
      this.cellEpoch = 1;
    }
    if (++this.stamp >= 0x7ffffff0) {
      this.stamps.fill(0);
      this.stamp = 1;
    }
  }

  private growSegs(): void {
    const next = this.segCap * 2;
    const na = new Float64Array(next * 8); na.set(this.aabb); this.aabb = na;
    const ns = new Float64Array(next * 8); ns.set(this.seg); this.seg = ns;
    const nm = new Float64Array(next); nm.set(this.maxR); this.maxR = nm;
    const nf = new Int32Array(next); nf.set(this.from); this.from = nf;
    const nt = new Int32Array(next); nt.set(this.to); this.to = nt;
    const np = new Int32Array(next); np.set(this.stamps); this.stamps = np;
    this.segCap = next;
  }

  private growEntries(): void {
    const next = this.entryCap * 2;
    const s = new Int32Array(next); s.set(this.entrySeg); this.entrySeg = s;
    const n = new Int32Array(next); n.set(this.entryNext); this.entryNext = n;
    this.entryCap = next;
  }

  private rehash(): void {
    const oldCap = this.tableCap, oldUsed = this.cellUsed;
    const oldI = this.cellI, oldJ = this.cellJ, oldK = this.cellK;
    const oldHead = this.cellHead, epoch = this.cellEpoch;
    const nextCap = oldCap * 2, nextMask = nextCap - 1;
    const nUsed = new Int32Array(nextCap);
    const nI = new Int32Array(nextCap), nJ = new Int32Array(nextCap), nK = new Int32Array(nextCap);
    const nHead = new Int32Array(nextCap);
    for (let s = 0; s < oldCap; s++) {
      if (oldUsed[s] !== epoch) continue;
      const ci = oldI[s], cj = oldJ[s], ck = oldK[s];
      let slot = (Math.imul(ci, 73856093) ^ Math.imul(cj, 19349663) ^ Math.imul(ck, 83492791)) & nextMask;
      while (nUsed[slot] === epoch) slot = (slot + 1) & nextMask;
      nUsed[slot] = epoch;
      nI[slot] = ci; nJ[slot] = cj; nK[slot] = ck;
      nHead[slot] = oldHead[s];
    }
    this.tableCap = nextCap;
    this.tableMask = nextMask;
    this.cellUsed = nUsed;
    this.cellI = nI; this.cellJ = nJ; this.cellK = nK;
    this.cellHead = nHead;
  }

  addRaw(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    r0: number, r1: number, from: number, to: number, tree?: object, segment?: WoodSegment,
  ): void {
    const r = r0 > r1 ? r0 : r1;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const inv = this.subInv;
    const i0 = Math.floor((lx0 - r) * inv), i1 = Math.floor((lx1 + r) * inv);
    const j0 = Math.floor((ly0 - r) * inv), j1 = Math.floor((ly1 + r) * inv);
    const k0 = Math.floor((lz0 - r) * inv), k1 = Math.floor((lz1 + r) * inv);
    if (!(i0 <= i1 && j0 <= j1 && k0 <= k1)) return;
    const id = this.count;
    if (id >= this.segCap) this.growSegs();
    this.count = id + 1;
    if (r > this.maxSegR) this.maxSegR = r;
    const o = id * 8;
    const aabb = this.aabb, seg = this.seg;
    aabb[o] = lx0; aabb[o + 1] = lx1;
    aabb[o + 2] = ly0; aabb[o + 3] = ly1;
    aabb[o + 4] = lz0; aabb[o + 5] = lz1;
    aabb[o + 6] = r;
    seg[o] = ax; seg[o + 1] = ay; seg[o + 2] = az;
    seg[o + 3] = bx; seg[o + 4] = by; seg[o + 5] = bz;
    seg[o + 6] = r0; seg[o + 7] = r1;
    this.maxR[id] = r;
    this.from[id] = from; this.to[id] = to;
    if (!this.multiTree) {
      if (id === 0) this.singleTree = tree;
      else if (tree !== this.singleTree) {
        this.multiTree = true;
        for (let q = 0; q < id; q++) this.trees[q] = this.singleTree;
        this.trees[id] = tree;
      }
    } else {
      this.trees[id] = tree;
    }
    if (segment !== undefined) this.segObjs[id] = segment;
    if (i0 < this.minI) this.minI = i0; if (i1 > this.maxI) this.maxI = i1;
    if (j0 < this.minJ) this.minJ = j0; if (j1 > this.maxJ) this.maxJ = j1;
    if (k0 < this.minK) this.minK = k0; if (k1 > this.maxK) this.maxK = k1;
    const epoch = this.cellEpoch;
    const isLarge = this.isLarge;
    const pEp = this.planeEpoch, rEp = this.rowEpoch, rLo = this.rowLo, rHi = this.rowHi, dHead = this.denseHead;
    const dMinXZ = this.dMinXZ, dMaxXZ = this.dMaxXZ, dOffXZ = this.dOffXZ;
    const dMinY = this.dMinY, dMaxY = this.dMaxY, dOffY = this.dOffY;
    const dShiftY = this.dShiftY;
    const needEntries = this.entryCount + (i1 - i0 + 1) * (j1 - j0 + 1) * (k1 - k0 + 1);
    while (needEntries > this.entryCap) this.growEntries();
    const entrySeg = this.entrySeg, entryNext = this.entryNext;
    const inDenseBox = i0 >= dMinXZ && i1 <= dMaxXZ && j0 >= dMinY && j1 <= dMaxY && k0 >= dMinXZ && k1 <= dMaxXZ;
    if (inDenseBox) {
      let ec = this.entryCount;
      for (let i = i0; i <= i1; i++) {
        const di = i + dOffXZ;
        pEp[di] = epoch;
        const rowI = di << dShiftY;
        for (let j = j0; j <= j1; j++) {
          const row = rowI | (j + dOffY);
          if (rEp[row] !== epoch) {
            rEp[row] = epoch;
            rLo[row] = 0;
            if (isLarge) rHi[row] = 0;
          }
          const rowBase = row << dShiftY;
          for (let k = k0; k <= k1; k++) {
            const dk = k + dOffXZ;
            const slot = rowBase | dk;
            const e = ec++;
            entrySeg[e] = id;
            if (dk < 32) {
              const bit = 1 << dk;
              if ((rLo[row] & bit) === 0) { rLo[row] |= bit; entryNext[e] = -1; }
              else entryNext[e] = dHead[slot];
            } else {
              const bit = 1 << (dk - 32);
              if ((rHi[row] & bit) === 0) { rHi[row] |= bit; entryNext[e] = -1; }
              else entryNext[e] = dHead[slot];
            }
            dHead[slot] = e;
          }
        }
      }
      this.entryCount = ec;
    } else {
      this.allInDense = false;
      for (let i = i0; i <= i1; i++) {
        const ki = Math.imul(i, 73856093);
        const iOk = i >= dMinXZ && i <= dMaxXZ;
        for (let j = j0; j <= j1; j++) {
          const kij = ki ^ Math.imul(j, 19349663);
          const ijOk = iOk && j >= dMinY && j <= dMaxY;
          for (let k = k0; k <= k1; k++) {
            const e = this.entryCount++;
            entrySeg[e] = id;
            if (ijOk && k >= dMinXZ && k <= dMaxXZ) {
              const di = i + dOffXZ, dk = k + dOffXZ;
              pEp[di] = epoch;
              const row = (di << dShiftY) | (j + dOffY);
              if (rEp[row] !== epoch) {
                rEp[row] = epoch;
                rLo[row] = 0;
                if (isLarge) rHi[row] = 0;
              }
              const slot = (row << dShiftY) | dk;
              if (dk < 32) {
                const bit = 1 << dk;
                if ((rLo[row] & bit) === 0) { rLo[row] |= bit; entryNext[e] = -1; }
                else entryNext[e] = dHead[slot];
              } else {
                const bit = 1 << (dk - 32);
                if ((rHi[row] & bit) === 0) { rHi[row] |= bit; entryNext[e] = -1; }
                else entryNext[e] = dHead[slot];
              }
              dHead[slot] = e;
            } else {
              if (this.cellCount * 2 >= this.tableCap) this.rehash();
              const mask = this.tableMask, used = this.cellUsed;
              const cI = this.cellI, cJ = this.cellJ, cK = this.cellK;
              let slot = (kij ^ Math.imul(k, 83492791)) & mask;
              while (used[slot] === epoch && (cI[slot] !== i || cJ[slot] !== j || cK[slot] !== k)) {
                slot = (slot + 1) & mask;
              }
              if (used[slot] !== epoch) {
                used[slot] = epoch;
                cI[slot] = i; cJ[slot] = j; cK[slot] = k;
                entryNext[e] = -1;
                this.cellHead[slot] = e;
                this.cellCount++;
              } else {
                entryNext[e] = this.cellHead[slot];
                this.cellHead[slot] = e;
              }
            }
          }
        }
      }
    }
  }

  /** Batch-index all live tree segments in one call (avoids per-segment 12-float argument boxing). */
  indexTree(
    parent: Int32Array,
    alive: Uint8Array,
    order: Uint8Array,
    radius: Float64Array,
    plannedRadius: Float32Array | undefined,
    px: Float64Array,
    py: Float64Array,
    pz: Float64Array,
    fromIdx: number,
    nodeCount: number,
    usePlanR: boolean,
    tree: object,
  ): void {
    if (!this.multiTree) {
      if (this.count === 0) this.singleTree = tree;
      else if (tree !== this.singleTree) {
        this.multiTree = true;
        for (let q = 0; q < this.count; q++) this.trees[q] = this.singleTree;
      }
    }
    const writeTrees = this.multiTree;
    const inv = this.subInv, epoch = this.cellEpoch, isLarge = this.isLarge;
    const pEp = this.planeEpoch, rEp = this.rowEpoch, rLo = this.rowLo, rHi = this.rowHi, dHead = this.denseHead;
    const dMinXZ = this.dMinXZ, dMaxXZ = this.dMaxXZ, dOffXZ = this.dOffXZ;
    const dMinY = this.dMinY, dMaxY = this.dMaxY, dOffY = this.dOffY;
    const dShiftY = this.dShiftY;
    for (let idx = fromIdx; idx < nodeCount; idx++) {
      const p = parent[idx];
      if (p < 0 || alive[idx] !== 1 || alive[p] !== 1) continue;
      let r1 = radius[idx];
      if (usePlanR && order[idx] <= 2) {
        const pr = 0.55 * plannedRadius![idx];
        if (pr > r1) r1 = pr;
      }
      let rp = radius[p];
      if (usePlanR && order[p] <= 2) {
        const pr = 0.55 * plannedRadius![p];
        if (pr > rp) rp = pr;
      }
      const r0 = rp < 1.25 * r1 ? rp : 1.25 * r1;
      const ax = px[p], ay = py[p], az = pz[p];
      const bx = px[idx], by = py[idx], bz = pz[idx];
      const id = this.count;
      if (id >= this.segCap) this.growSegs();
      this.count = id + 1;
      const r = r0 > r1 ? r0 : r1;
      if (r > this.maxSegR) this.maxSegR = r;
      const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
      const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
      const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
      const o = id * 8;
      const aabb = this.aabb, seg = this.seg;
      aabb[o] = lx0; aabb[o + 1] = lx1;
      aabb[o + 2] = ly0; aabb[o + 3] = ly1;
      aabb[o + 4] = lz0; aabb[o + 5] = lz1;
      aabb[o + 6] = r;
      seg[o] = ax; seg[o + 1] = ay; seg[o + 2] = az;
      seg[o + 3] = bx; seg[o + 4] = by; seg[o + 5] = bz;
      seg[o + 6] = r0; seg[o + 7] = r1;
      this.maxR[id] = r;
      this.from[id] = p; this.to[id] = idx;
      if (writeTrees) this.trees[id] = tree;

      const i0 = Math.floor((lx0 - r) * inv), i1 = Math.floor((lx1 + r) * inv);
      const j0 = Math.floor((ly0 - r) * inv), j1 = Math.floor((ly1 + r) * inv);
      const k0 = Math.floor((lz0 - r) * inv), k1 = Math.floor((lz1 + r) * inv);
      if (!(i0 <= i1 && j0 <= j1 && k0 <= k1)) continue;
      if (i0 < this.minI) this.minI = i0; if (i1 > this.maxI) this.maxI = i1;
      if (j0 < this.minJ) this.minJ = j0; if (j1 > this.maxJ) this.maxJ = j1;
      if (k0 < this.minK) this.minK = k0; if (k1 > this.maxK) this.maxK = k1;
      const needEntries = this.entryCount + (i1 - i0 + 1) * (j1 - j0 + 1) * (k1 - k0 + 1);
      while (needEntries > this.entryCap) this.growEntries();
      const entrySeg = this.entrySeg, entryNext = this.entryNext;
      if (i0 >= dMinXZ && i1 <= dMaxXZ && j0 >= dMinY && j1 <= dMaxY && k0 >= dMinXZ && k1 <= dMaxXZ) {
        let ec = this.entryCount;
        if (i0 === i1 && j0 === j1 && k0 === k1) {
          const di = i0 + dOffXZ, dk = k0 + dOffXZ;
          pEp[di] = epoch;
          const row = (di << dShiftY) | (j0 + dOffY);
          if (rEp[row] !== epoch) {
            rEp[row] = epoch;
            rLo[row] = 0;
            if (isLarge) rHi[row] = 0;
          }
          const slot = (row << dShiftY) | dk;
          const e = ec++;
          entrySeg[e] = id;
          if (dk < 32) {
            const bit = 1 << dk;
            if ((rLo[row] & bit) === 0) { rLo[row] |= bit; entryNext[e] = -1; }
            else entryNext[e] = dHead[slot];
          } else {
            const bit = 1 << (dk - 32);
            if ((rHi[row] & bit) === 0) { rHi[row] |= bit; entryNext[e] = -1; }
            else entryNext[e] = dHead[slot];
          }
          dHead[slot] = e;
        } else {
          for (let i = i0; i <= i1; i++) {
            const di = i + dOffXZ;
            pEp[di] = epoch;
            const rowI = di << dShiftY;
            for (let j = j0; j <= j1; j++) {
              const row = rowI | (j + dOffY);
              let lo: number, hi: number;
              if (rEp[row] !== epoch) {
                rEp[row] = epoch;
                lo = 0;
                hi = 0;
              } else {
                lo = rLo[row];
                hi = isLarge ? rHi[row] : 0;
              }
              const rowBase = row << dShiftY;
              for (let k = k0; k <= k1; k++) {
                const dk = k + dOffXZ;
                const slot = rowBase | dk;
                const e = ec++;
                entrySeg[e] = id;
                if (dk < 32) {
                  const bit = 1 << dk;
                  if ((lo & bit) === 0) { lo |= bit; entryNext[e] = -1; }
                  else entryNext[e] = dHead[slot];
                } else {
                  const bit = 1 << (dk - 32);
                  if ((hi & bit) === 0) { hi |= bit; entryNext[e] = -1; }
                  else entryNext[e] = dHead[slot];
                }
                dHead[slot] = e;
              }
              rLo[row] = lo;
              if (isLarge) rHi[row] = hi;
            }
          }
        }
        this.entryCount = ec;
      } else {
        this.allInDense = false;
        for (let i = i0; i <= i1; i++) {
          const ki = Math.imul(i, 73856093);
          const iOk = i >= dMinXZ && i <= dMaxXZ;
          for (let j = j0; j <= j1; j++) {
            const kij = ki ^ Math.imul(j, 19349663);
            const ijOk = iOk && j >= dMinY && j <= dMaxY;
            for (let k = k0; k <= k1; k++) {
              const e = this.entryCount++;
              entrySeg[e] = id;
              if (ijOk && k >= dMinXZ && k <= dMaxXZ) {
                const di = i + dOffXZ, dk = k + dOffXZ;
                pEp[di] = epoch;
                const row = (di << dShiftY) | (j + dOffY);
                if (rEp[row] !== epoch) {
                  rEp[row] = epoch;
                  rLo[row] = 0;
                  if (isLarge) rHi[row] = 0;
                }
                const slot = (row << dShiftY) | dk;
                if (dk < 32) {
                  const bit = 1 << dk;
                  if ((rLo[row] & bit) === 0) { rLo[row] |= bit; entryNext[e] = -1; }
                  else entryNext[e] = dHead[slot];
                } else {
                  const bit = 1 << (dk - 32);
                  if ((rHi[row] & bit) === 0) { rHi[row] |= bit; entryNext[e] = -1; }
                  else entryNext[e] = dHead[slot];
                }
                dHead[slot] = e;
              } else {
                if (this.cellCount * 2 >= this.tableCap) this.rehash();
                const mask = this.tableMask, used = this.cellUsed;
                const cI = this.cellI, cJ = this.cellJ, cK = this.cellK;
                let slot = (kij ^ Math.imul(k, 83492791)) & mask;
                while (used[slot] === epoch && (cI[slot] !== i || cJ[slot] !== j || cK[slot] !== k)) {
                  slot = (slot + 1) & mask;
                }
                if (used[slot] !== epoch) {
                  used[slot] = epoch;
                  cI[slot] = i; cJ[slot] = j; cK[slot] = k;
                  entryNext[e] = -1;
                  this.cellHead[slot] = e;
                  this.cellCount++;
                } else {
                  entryNext[e] = this.cellHead[slot];
                  this.cellHead[slot] = e;
                }
              }
            }
          }
        }
      }
    }
  }

  add(segment: WoodSegment): void {
    const { a, b, r0, r1, from, to, tree } = segment;
    this.addRaw(a[0], a[1], a[2], b[0], b[1], b[2], r0, r1, from, to, tree, segment);
  }

  /** Zero-allocation broad-phase query returning count of matching segment IDs written into `this.hits`. */
  queryIds(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number, pad: number, share?: number,
  ): number {
    const segCount = this.count;
    if (segCount === 0) return 0;
    const origInv = this.inv, sub = this.sub, subInv = this.subInv;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const close = share !== undefined, own = 1 + (share ?? 0), reach = pad + REACH_SLACK;
    const ci0 = Math.floor((lx0 - pad) * origInv), ci1 = Math.floor((lx1 + pad) * origInv);
    const cj0 = Math.floor((ly0 - pad) * origInv), cj1 = Math.floor((ly1 + pad) * origInv);
    const ck0 = Math.floor((lz0 - pad) * origInv), ck1 = Math.floor((lz1 + pad) * origInv);
    const ci1p = ci1 + 1, cj1p = cj1 + 1, ck1p = ck1 + 1;
    let si0: number, si1: number, sj0: number, sj1: number, sk0: number, sk1: number;
    if (sub === 1) {
      si0 = ci0; si1 = ci1; sj0 = cj0; sj1 = cj1; sk0 = ck0; sk1 = ck1;
    } else if (close) {
      const shareMax = share > 0 ? share * this.maxSegR : 0;
      const maxC = Math.max(Math.abs(lx0), Math.abs(lx1), Math.abs(ly0), Math.abs(ly1), Math.abs(lz0), Math.abs(lz1));
      const subPad = pad + REACH_SLACK + shareMax + 1e-9 + 1e-12 * maxC;
      const csi0 = ci0 * sub, csi1 = ci1p * sub - 1;
      const csj0 = cj0 * sub, csj1 = cj1p * sub - 1;
      const csk0 = ck0 * sub, csk1 = ck1p * sub - 1;
      const pi0 = Math.floor((lx0 - subPad) * subInv), pi1 = Math.floor((lx1 + subPad) * subInv);
      const pj0 = Math.floor((ly0 - subPad) * subInv), pj1 = Math.floor((ly1 + subPad) * subInv);
      const pk0 = Math.floor((lz0 - subPad) * subInv), pk1 = Math.floor((lz1 + subPad) * subInv);
      si0 = pi0 > csi0 ? pi0 : csi0; si1 = pi1 < csi1 ? pi1 : csi1;
      sj0 = pj0 > csj0 ? pj0 : csj0; sj1 = pj1 < csj1 ? pj1 : csj1;
      sk0 = pk0 > csk0 ? pk0 : csk0; sk1 = pk1 < csk1 ? pk1 : csk1;
    } else {
      si0 = ci0 * sub; si1 = ci1p * sub - 1;
      sj0 = cj0 * sub; sj1 = cj1p * sub - 1;
      sk0 = ck0 * sub; sk1 = ck1p * sub - 1;
    }
    const i0 = si0 > this.minI ? si0 : this.minI, i1 = si1 < this.maxI ? si1 : this.maxI;
    const j0 = sj0 > this.minJ ? sj0 : this.minJ, j1 = sj1 < this.maxJ ? sj1 : this.maxJ;
    const k0 = sk0 > this.minK ? sk0 : this.minK, k1 = sk1 < this.maxK ? sk1 : this.maxK;
    if (!(i0 <= i1 && j0 <= j1 && k0 <= k1)) return 0;

    const aabb = this.aabb;
    let hits = this.hits, n = 0;

    const cells = (i1 - i0 + 1) * (j1 - j0 + 1) * (k1 - k0 + 1);
    if (cells > segCount) {
      for (let id = 0, o = 0; id < segCount; id++, o += 8) {
        const r = aabb[o + 6];
        const hx0 = aabb[o], hx1 = aabb[o + 1];
        if (!((hx0 - r) * origInv < ci1p && (hx1 + r) * origInv >= ci0)) continue;
        const hy0 = aabb[o + 2], hy1 = aabb[o + 3];
        if (!((hy0 - r) * origInv < cj1p && (hy1 + r) * origInv >= cj0)) continue;
        const hz0 = aabb[o + 4], hz1 = aabb[o + 5];
        if (!((hz0 - r) * origInv < ck1p && (hz1 + r) * origInv >= ck0)) continue;
        if (close) {
          const most = reach + own * r;
          const dx = hx0 > lx1 ? hx0 - lx1 : lx0 > hx1 ? lx0 - hx1 : 0;
          if (dx > most) continue;
          const dy = hy0 > ly1 ? hy0 - ly1 : ly0 > hy1 ? ly0 - hy1 : 0;
          if (dy > most) continue;
          const dz = hz0 > lz1 ? hz0 - lz1 : lz0 > hz1 ? lz0 - hz1 : 0;
          if (dx * dx + dy * dy + dz * dz > most * most) continue;
        }
        if (n >= hits.length) {
          const grown = new Int32Array(hits.length * 2);
          grown.set(hits);
          this.hits = hits = grown;
        }
        hits[n++] = id;
      }
      return n;
    }

    let stamp = ++this.stamp;
    if (stamp >= 0x7ffffff0) {
      this.stamps.fill(0);
      this.stamp = stamp = 1;
    }
    const epoch = this.cellEpoch, isLarge = this.isLarge;
    const entrySeg = this.entrySeg, entryNext = this.entryNext;
    const stamps = this.stamps;
    const pEp = this.planeEpoch, rEp = this.rowEpoch, rLo = this.rowLo, rHi = this.rowHi, dHead = this.denseHead;
    const dMinXZ = this.dMinXZ, dMaxXZ = this.dMaxXZ, dOffXZ = this.dOffXZ;
    const dMinY = this.dMinY, dMaxY = this.dMaxY, dOffY = this.dOffY;
    const dShiftY = this.dShiftY;

    if (this.allInDense) {
      // Dense box is `[-16..15]x[-4..27]x[-16..15]` (small) or `[-32..31]x[-4..59]x[-32..31]` (large).
      // Bitmask scan visits only occupied `k`-cells in strictly ascending `(i, j, k)` order, preserving `hits[]` order.
      const dk0 = k0 + dOffXZ, dk1 = k1 + dOffXZ;
      const loMask = dk0 < 32 ? ((0xffffffff >>> (31 - ((dk1 < 31 ? dk1 : 31) - dk0))) << dk0) : 0;
      const hiMask = isLarge && dk1 >= 32 ? ((0xffffffff >>> (31 - (dk1 - (dk0 > 32 ? dk0 : 32)))) << (dk0 > 32 ? dk0 - 32 : 0)) : 0;
      const halfStart = loMask !== 0 ? 0 : 1, halfEnd = hiMask !== 0 ? 2 : 1;
      for (let i = i0; i <= i1; i++) {
        const di = i + dOffXZ;
        if (pEp[di] !== epoch) continue;
        const rowI = di << dShiftY;
        for (let j = j0; j <= j1; j++) {
          const row = rowI | (j + dOffY);
          if (rEp[row] !== epoch) continue;
          const rowBase = row << dShiftY;
          for (let half = halfStart; half < halfEnd; half++) {
            let bits = half === 0 ? (rLo[row] & loMask) : (rHi[row] & hiMask);
            const kOff = half << 5;
            while (bits !== 0) {
              const lsb = bits & -bits;
              bits ^= lsb;
              const slot = rowBase | (kOff + (31 - Math.clz32(lsb)));
              for (let e = dHead[slot]; e !== -1; e = entryNext[e]) {
                const id = entrySeg[e];
                if (stamps[id] === stamp) continue;
                stamps[id] = stamp;
                if (close) {
                  const o = id * 8;
                  const r = aabb[o + 6];
                  const most = reach + own * r;
                  const hx0 = aabb[o], hx1 = aabb[o + 1];
                  const dx = hx0 > lx1 ? hx0 - lx1 : lx0 > hx1 ? lx0 - hx1 : 0;
                  if (dx > most) continue;
                  const hy0 = aabb[o + 2], hy1 = aabb[o + 3];
                  const dy = hy0 > ly1 ? hy0 - ly1 : ly0 > hy1 ? ly0 - hy1 : 0;
                  if (dy > most) continue;
                  const hz0 = aabb[o + 4], hz1 = aabb[o + 5];
                  const dz = hz0 > lz1 ? hz0 - lz1 : lz0 > hz1 ? lz0 - hz1 : 0;
                  if (dx * dx + dy * dy + dz * dz > most * most) continue;
                }
                if (n >= hits.length) {
                  const grown = new Int32Array(hits.length * 2);
                  grown.set(hits);
                  this.hits = hits = grown;
                }
                hits[n++] = id;
              }
            }
          }
        }
      }
      return n;
    }

    const mask = this.tableMask;
    const used = this.cellUsed, cI = this.cellI, cJ = this.cellJ, cK = this.cellK, head = this.cellHead;
    for (let i = i0; i <= i1; i++) {
      const ki = Math.imul(i, 73856093);
      const iOk = i >= dMinXZ && i <= dMaxXZ;
      for (let j = j0; j <= j1; j++) {
        const kij = ki ^ Math.imul(j, 19349663);
        const ijOk = iOk && j >= dMinY && j <= dMaxY;
        const row = ijOk ? (((i + dOffXZ) << dShiftY) | (j + dOffY)) : -1;
        const rowLive = ijOk && rEp[row] === epoch;
        const rowBase = rowLive ? (row << dShiftY) : 0;
        for (let k = k0; k <= k1; k++) {
          let e = -1;
          if (ijOk && k >= dMinXZ && k <= dMaxXZ) {
            if (rowLive) {
              const dk = k + dOffXZ;
              if (dk < 32 ? (rLo[row] & (1 << dk)) !== 0 : (rHi[row] & (1 << (dk - 32))) !== 0) e = dHead[rowBase | dk];
            }
          } else {
            let slot = (kij ^ Math.imul(k, 83492791)) & mask;
            while (used[slot] === epoch) {
              if (cI[slot] === i && cJ[slot] === j && cK[slot] === k) { e = head[slot]; break; }
              slot = (slot + 1) & mask;
            }
          }
          for (; e !== -1; e = entryNext[e]) {
            const id = entrySeg[e];
            if (stamps[id] === stamp) continue;
            stamps[id] = stamp;
            if (close) {
              const o = id * 8;
              const r = aabb[o + 6];
              const most = reach + own * r;
              const hx0 = aabb[o], hx1 = aabb[o + 1];
              const dx = hx0 > lx1 ? hx0 - lx1 : lx0 > hx1 ? lx0 - hx1 : 0;
              if (dx > most) continue;
              const hy0 = aabb[o + 2], hy1 = aabb[o + 3];
              const dy = hy0 > ly1 ? hy0 - ly1 : ly0 > hy1 ? ly0 - hy1 : 0;
              if (dy > most) continue;
              const hz0 = aabb[o + 4], hz1 = aabb[o + 5];
              const dz = hz0 > lz1 ? hz0 - lz1 : lz0 > hz1 ? lz0 - hz1 : 0;
              if (dx * dx + dy * dy + dz * dz > most * most) continue;
            }
            if (n >= hits.length) {
              const grown = new Int32Array(hits.length * 2);
              grown.set(hits);
              this.hits = hits = grown;
            }
            hits[n++] = id;
          }
        }
      }
    }
    return n;
  }

  /**
   * Fused broad-phase + exact penetration check: returns `true` if segment `(ax..bz, r0, r1)` is clear
   * (no non-skipped segment within the broad-phase cells has `separation(r0+room, r1+room) < 0`).
   * Eliminates `hits[]` buffer writes and stops on the very first penetration.
   */
  fitsClear(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    r0: number, r1: number, pad: number, share: number, roomScale: number, roomBase: number,
    skipTo: (to: number, arg: number) => boolean,
    skipArg = 0,
  ): boolean {
    const segCount = this.count;
    if (segCount === 0) return true;
    const origInv = this.inv, sub = this.sub, subInv = this.subInv;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const rMax = r0 > r1 ? r0 : r1;
    const queryPad = rMax + pad;
    const ci0 = Math.floor((lx0 - queryPad) * origInv), ci1 = Math.floor((lx1 + queryPad) * origInv);
    const cj0 = Math.floor((ly0 - queryPad) * origInv), cj1 = Math.floor((ly1 + queryPad) * origInv);
    const ck0 = Math.floor((lz0 - queryPad) * origInv), ck1 = Math.floor((lz1 + queryPad) * origInv);
    const ci1p = ci1 + 1, cj1p = cj1 + 1, ck1p = ck1 + 1;
    let si0: number, si1: number, sj0: number, sj1: number, sk0: number, sk1: number;
    if (sub === 1) {
      si0 = ci0; si1 = ci1; sj0 = cj0; sj1 = cj1; sk0 = ck0; sk1 = ck1;
    } else {
      const shareMax = share > 0 ? share * this.maxSegR : 0;
      const maxC = Math.max(Math.abs(lx0), Math.abs(lx1), Math.abs(ly0), Math.abs(ly1), Math.abs(lz0), Math.abs(lz1));
      const subPad = queryPad + REACH_SLACK + shareMax + 1e-9 + 1e-12 * maxC;
      const csi0 = ci0 * sub, csi1 = ci1p * sub - 1;
      const csj0 = cj0 * sub, csj1 = cj1p * sub - 1;
      const csk0 = ck0 * sub, csk1 = ck1p * sub - 1;
      const pi0 = Math.floor((lx0 - subPad) * subInv), pi1 = Math.floor((lx1 + subPad) * subInv);
      const pj0 = Math.floor((ly0 - subPad) * subInv), pj1 = Math.floor((ly1 + subPad) * subInv);
      const pk0 = Math.floor((lz0 - subPad) * subInv), pk1 = Math.floor((lz1 + subPad) * subInv);
      si0 = pi0 > csi0 ? pi0 : csi0; si1 = pi1 < csi1 ? pi1 : csi1;
      sj0 = pj0 > csj0 ? pj0 : csj0; sj1 = pj1 < csj1 ? pj1 : csj1;
      sk0 = pk0 > csk0 ? pk0 : csk0; sk1 = pk1 < csk1 ? pk1 : csk1;
    }
    const i0 = si0 > this.minI ? si0 : this.minI, i1 = si1 < this.maxI ? si1 : this.maxI;
    const j0 = sj0 > this.minJ ? sj0 : this.minJ, j1 = sj1 < this.maxJ ? sj1 : this.maxJ;
    const k0 = sk0 > this.minK ? sk0 : this.minK, k1 = sk1 < this.maxK ? sk1 : this.maxK;
    if (!(i0 <= i1 && j0 <= j1 && k0 <= k1)) return true;

    let stamp = ++this.stamp;
    if (stamp >= 0x7ffffff0) {
      this.stamps.fill(0);
      this.stamp = stamp = 1;
    }
    const epoch = this.cellEpoch, isLarge = this.isLarge;
    const aabb = this.aabb, seg = this.seg, wTo = this.to;
    const entrySeg = this.entrySeg, entryNext = this.entryNext, stamps = this.stamps;
    const pEp = this.planeEpoch, rEp = this.rowEpoch, rLo = this.rowLo, rHi = this.rowHi, dHead = this.denseHead;
    const dMinXZ = this.dMinXZ, dMaxXZ = this.dMaxXZ, dOffXZ = this.dOffXZ;
    const dMinY = this.dMinY, dMaxY = this.dMaxY, dOffY = this.dOffY;
    const dShiftY = this.dShiftY;
    const own = 1 + share, reach = queryPad + REACH_SLACK;
    const hasRoom = roomScale !== 0 || roomBase !== 0;

    if (this.allInDense) {
      const dk0 = k0 + dOffXZ, dk1 = k1 + dOffXZ;
      const loMask = dk0 < 32 ? ((0xffffffff >>> (31 - ((dk1 < 31 ? dk1 : 31) - dk0))) << dk0) : 0;
      const hiMask = isLarge && dk1 >= 32 ? ((0xffffffff >>> (31 - (dk1 - (dk0 > 32 ? dk0 : 32)))) << (dk0 > 32 ? dk0 - 32 : 0)) : 0;
      const halfStart = loMask !== 0 ? 0 : 1, halfEnd = hiMask !== 0 ? 2 : 1;
      for (let i = i0; i <= i1; i++) {
        const di = i + dOffXZ;
        if (pEp[di] !== epoch) continue;
        const rowI = di << dShiftY;
        for (let j = j0; j <= j1; j++) {
          const row = rowI | (j + dOffY);
          if (rEp[row] !== epoch) continue;
          const rowBase = row << dShiftY;
          for (let half = halfStart; half < halfEnd; half++) {
            let bits = half === 0 ? (rLo[row] & loMask) : (rHi[row] & hiMask);
            const kOff = half << 5;
            while (bits !== 0) {
              const lsb = bits & -bits;
              bits ^= lsb;
              const slot = rowBase | (kOff + (31 - Math.clz32(lsb)));
              for (let e = dHead[slot]; e !== -1; e = entryNext[e]) {
                const id = entrySeg[e];
                if (stamps[id] === stamp) continue;
                stamps[id] = stamp;
                const o = id * 8;
                const sr = aabb[o + 6];
                const most = reach + own * sr;
                if (most < 0) continue;
                const room = hasRoom ? roomScale * sr + roomBase : 0;
                const rSum = rMax + room + sr;
                if (rSum < 0) continue;
                const bound = rSum < most ? rSum : most;
                const hx0 = aabb[o], hx1 = aabb[o + 1];
                const dx = hx0 > lx1 ? hx0 - lx1 : lx0 > hx1 ? lx0 - hx1 : 0;
                if (dx > bound + 1e-6) continue;
                const hy0 = aabb[o + 2], hy1 = aabb[o + 3];
                const dy = hy0 > ly1 ? hy0 - ly1 : ly0 > hy1 ? ly0 - hy1 : 0;
                if (dy > bound + 1e-6) continue;
                const hz0 = aabb[o + 4], hz1 = aabb[o + 5];
                const dz = hz0 > lz1 ? hz0 - lz1 : lz0 > hz1 ? lz0 - hz1 : 0;
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 > most * most || d2 > rSum * rSum * (1 + 1e-12) + 1e-12) continue;
                if (separationRaw(
                  ax, ay, az, bx, by, bz, r0 + room, r1 + room,
                  seg[o], seg[o + 1], seg[o + 2], seg[o + 3], seg[o + 4], seg[o + 5], seg[o + 6], seg[o + 7], 0,
                ) < 0 && !skipTo(wTo[id], skipArg)) return false;
              }
            }
          }
        }
      }
      return true;
    }

    const mask = this.tableMask;
    const used = this.cellUsed, cI = this.cellI, cJ = this.cellJ, cK = this.cellK, head = this.cellHead;
    for (let i = i0; i <= i1; i++) {
      const ki = Math.imul(i, 73856093);
      const iOk = i >= dMinXZ && i <= dMaxXZ;
      for (let j = j0; j <= j1; j++) {
        const kij = ki ^ Math.imul(j, 19349663);
        const ijOk = iOk && j >= dMinY && j <= dMaxY;
        const row = ijOk ? (((i + dOffXZ) << dShiftY) | (j + dOffY)) : -1;
        const rowLive = ijOk && rEp[row] === epoch;
        const rowBase = rowLive ? (row << dShiftY) : 0;
        for (let k = k0; k <= k1; k++) {
          let e = -1;
          if (ijOk && k >= dMinXZ && k <= dMaxXZ) {
            if (rowLive) {
              const dk = k + dOffXZ;
              if (dk < 32 ? (rLo[row] & (1 << dk)) !== 0 : (rHi[row] & (1 << (dk - 32))) !== 0) e = dHead[rowBase | dk];
            }
          } else {
            let slot = (kij ^ Math.imul(k, 83492791)) & mask;
            while (used[slot] === epoch) {
              if (cI[slot] === i && cJ[slot] === j && cK[slot] === k) { e = head[slot]; break; }
              slot = (slot + 1) & mask;
            }
          }
          for (; e !== -1; e = entryNext[e]) {
            const id = entrySeg[e];
            if (stamps[id] === stamp) continue;
            stamps[id] = stamp;
            const o = id * 8;
            const sr = aabb[o + 6];
            const most = reach + own * sr;
            if (most < 0) continue;
            const room = hasRoom ? roomScale * sr + roomBase : 0;
            const rSum = rMax + room + sr;
            if (rSum < 0) continue;
            const bound = rSum < most ? rSum : most;
            const hx0 = aabb[o], hx1 = aabb[o + 1];
            const dx = hx0 > lx1 ? hx0 - lx1 : lx0 > hx1 ? lx0 - hx1 : 0;
            if (dx > bound + 1e-6) continue;
            const hy0 = aabb[o + 2], hy1 = aabb[o + 3];
            const dy = hy0 > ly1 ? hy0 - ly1 : ly0 > hy1 ? ly0 - hy1 : 0;
            if (dy > bound + 1e-6) continue;
            const hz0 = aabb[o + 4], hz1 = aabb[o + 5];
            const dz = hz0 > lz1 ? hz0 - lz1 : lz0 > hz1 ? lz0 - hz1 : 0;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > most * most || d2 > rSum * rSum * (1 + 1e-12) + 1e-12) continue;
            if (separationRaw(
              ax, ay, az, bx, by, bz, r0 + room, r1 + room,
              seg[o], seg[o + 1], seg[o + 2], seg[o + 3], seg[o + 4], seg[o + 5], seg[o + 6], seg[o + 7], 0,
            ) < 0 && !skipTo(wTo[id], skipArg)) return false;
          }
        }
      }
    }
    return true;
  }

  /** Separation of segment `(ax..bz, r0, r1)` against indexed segment `id`. */
  sepTo(
    id: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number, start = 0,
  ): number {
    const o = id * 8, s = this.seg;
    return separationRaw(
      ax, ay, az, bx, by, bz, r0, r1,
      s[o], s[o + 1], s[o + 2], s[o + 3], s[o + 4], s[o + 5], s[o + 6], s[o + 7], start,
    );
  }

  /** Exact `sepTo` when squared separation minus squared radius could be `< limit`, else returns `limit` after a fast AABB reject. */
  sepToBelow(
    id: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number, limit: number, start = 0,
  ): number {
    const o = id * 8, aabb = this.aabb;
    const rSum = (r0 > r1 ? r0 : r1) + aabb[o + 6];
    const thresh2 = limit + rSum * rSum + 1e-12;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const dx = aabb[o] > lx1 ? aabb[o] - lx1 : lx0 > aabb[o + 1] ? lx0 - aabb[o + 1] : 0;
    const dx2 = dx * dx;
    if (dx2 > thresh2) return limit;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const dy = aabb[o + 2] > ly1 ? aabb[o + 2] - ly1 : ly0 > aabb[o + 3] ? ly0 - aabb[o + 3] : 0;
    const dxy2 = dx2 + dy * dy;
    if (dxy2 > thresh2) return limit;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const dz = aabb[o + 4] > lz1 ? aabb[o + 4] - lz1 : lz0 > aabb[o + 5] ? lz0 - aabb[o + 5] : 0;
    if (dxy2 + dz * dz > thresh2) return limit;
    const s = this.seg;
    return separationRaw(
      ax, ay, az, bx, by, bz, r0, r1,
      s[o], s[o + 1], s[o + 2], s[o + 3], s[o + 4], s[o + 5], s[o + 6], s[o + 7], start,
    );
  }

  /**
   * Minimum separation over `ids[0..len)` clamped above by `limit`, returning early as soon as `< stopBelow`.
   * Hoists query AABB outside the loop and reads interleaved `aabb` (eliminates per-segment float-arg boxing).
   */
  minSepBelow(
    ids: Int32Array, len: number,
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    r0: number, r1: number, limit: number, stopBelow = -Infinity, start = 0,
  ): number {
    const aabb = this.aabb, seg = this.seg;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const rMax = r0 > r1 ? r0 : r1;
    let gap = limit;
    for (let h = 0; h < len; h++) {
      const o = ids[h] * 8;
      const rSum = rMax + aabb[o + 6];
      const thresh2 = gap + rSum * rSum + 1e-12;
      const dx = aabb[o] > lx1 ? aabb[o] - lx1 : lx0 > aabb[o + 1] ? lx0 - aabb[o + 1] : 0;
      const dx2 = dx * dx;
      if (dx2 > thresh2) continue;
      const dy = aabb[o + 2] > ly1 ? aabb[o + 2] - ly1 : ly0 > aabb[o + 3] ? ly0 - aabb[o + 3] : 0;
      const dxy2 = dx2 + dy * dy;
      if (dxy2 > thresh2) continue;
      const dz = aabb[o + 4] > lz1 ? aabb[o + 4] - lz1 : lz0 > aabb[o + 5] ? lz0 - aabb[o + 5] : 0;
      if (dxy2 + dz * dz > thresh2) continue;
      const s = separationRaw(
        ax, ay, az, bx, by, bz, r0, r1,
        seg[o], seg[o + 1], seg[o + 2], seg[o + 3], seg[o + 4], seg[o + 5], seg[o + 6], seg[o + 7], start,
      );
      if (s < gap) {
        gap = s;
        if (gap < stopBelow) return gap;
      }
    }
    return gap;
  }

  /**
   * Batch clearance check for `escapeHeading` (`direction.ts`), checking `ids[0..len)` with hoisted query AABB
   * and interleaved `aabb`/`seg` loads (zero per-segment call boxing).
   */
  isClear(
    ids: Int32Array, len: number,
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    base: number, tip: number, radius: number, reserve: number, cap: number, length: number, isAt: boolean,
  ): boolean {
    const aabb = this.aabb, seg = this.seg;
    const lx0 = ax < bx ? ax : bx, lx1 = ax > bx ? ax : bx;
    const ly0 = ay < by ? ay : by, ly1 = ay > by ? ay : by;
    const lz0 = az < bz ? az : bz, lz1 = az > bz ? az : bz;
    const rMaxBase = base > tip ? base : tip;
    if (!reserve) {
      for (let h = 0; h < len; h++) {
        const o = ids[h] * 8;
        const rSum = rMaxBase + aabb[o + 6];
        const thresh2 = -1e-10 + rSum * rSum + 1e-12;
        const dx = aabb[o] > lx1 ? aabb[o] - lx1 : lx0 > aabb[o + 1] ? lx0 - aabb[o + 1] : 0;
        const dx2 = dx * dx;
        if (dx2 > thresh2) continue;
        const dy = aabb[o + 2] > ly1 ? aabb[o + 2] - ly1 : ly0 > aabb[o + 3] ? ly0 - aabb[o + 3] : 0;
        const dxy2 = dx2 + dy * dy;
        if (dxy2 > thresh2) continue;
        const dz = aabb[o + 4] > lz1 ? aabb[o + 4] - lz1 : lz0 > aabb[o + 5] ? lz0 - aabb[o + 5] : 0;
        if (dxy2 + dz * dz > thresh2) continue;
        if (separationRaw(
          ax, ay, az, bx, by, bz, base, tip,
          seg[o], seg[o + 1], seg[o + 2], seg[o + 3], seg[o + 4], seg[o + 5], seg[o + 6], seg[o + 7], 0,
        ) < -1e-10) return false;
      }
      return true;
    }
    const lenOff = 0.032 * length;
    for (let h = 0; h < len; h++) {
      const o = ids[h] * 8;
      const sr = aabb[o + 6];
      const allow = reserve * (0.22 * sr + lenOff);
      const room = allow < cap ? allow : cap;
      const rSum = rMaxBase + room + sr;
      const thresh2 = -1e-10 + rSum * rSum + 1e-12;
      const dx = aabb[o] > lx1 ? aabb[o] - lx1 : lx0 > aabb[o + 1] ? lx0 - aabb[o + 1] : 0;
      const dx2 = dx * dx;
      if (dx2 > thresh2) continue;
      const dy = aabb[o + 2] > ly1 ? aabb[o + 2] - ly1 : ly0 > aabb[o + 3] ? ly0 - aabb[o + 3] : 0;
      const dxy2 = dx2 + dy * dy;
      if (dxy2 > thresh2) continue;
      const dz = aabb[o + 4] > lz1 ? aabb[o + 4] - lz1 : lz0 > aabb[o + 5] ? lz0 - aabb[o + 5] : 0;
      if (dxy2 + dz * dz > thresh2) continue;
      const sax = seg[o], say = seg[o + 1], saz = seg[o + 2];
      const sbx = seg[o + 3], sby = seg[o + 4], sbz = seg[o + 5];
      const sr0 = seg[o + 6], sr1 = seg[o + 7];
      const gap = separationRaw(ax, ay, az, bx, by, bz, base + room, tip + room, sax, say, saz, sbx, sby, sbz, sr0, sr1, 0);
      if (gap >= -1e-10) continue;
      if (!isAt) return false;
      const start = separationRaw(ax, ay, az, ax, ay, az, base + room, base + room, sax, say, saz, sbx, sby, sbz, sr0, sr1, 0);
      if (start >= -1e-10 || gap < start - 1e-10 ||
        separationRaw(bx, by, bz, bx, by, bz, tip + room, tip + room, sax, say, saz, sbx, sby, sbz, sr0, sr1, 0) < -1e-10) return false;
      const initial = separationRaw(ax, ay, az, ax, ay, az, 1.25 * radius, 1.25 * radius, sax, say, saz, sbx, sby, sbz, sr0, sr1, 0);
      if (separationRaw(ax, ay, az, bx, by, bz, 1.25 * radius, radius, sax, say, saz, sbx, sby, sbz, sr0, sr1, 0) < (initial < 0 ? initial : 0) - 1e-10) return false;
    }
    return true;
  }

  /** The segments in the cells round an axis from `a` to `b` with a margin `pad`. With `share`, only those whose bark
   * can be within `pad` of that axis and `share` of their own radius more: for who asks what is that near, not how far
   * the nearest is. */
  near(a: Point, b: Point, pad: number, share?: number): WoodSegment[] {
    const n = this.queryIds(a[0], a[1], a[2], b[0], b[1], b[2], pad, share);
    const out: WoodSegment[] = new Array(n);
    const hits = this.hits, segObjs = this.segObjs, seg = this.seg;
    for (let q = 0; q < n; q++) {
      const id = hits[q];
      let sObj = segObjs[id];
      if (!sObj) {
        const o = id * 8;
        sObj = {
          a: [seg[o], seg[o + 1], seg[o + 2]],
          b: [seg[o + 3], seg[o + 4], seg[o + 5]],
          r0: seg[o + 6],
          r1: seg[o + 7],
          tree: (this.multiTree ? this.trees[id] : this.singleTree)!,
          from: this.from[id],
          to: this.to[id],
        };
        segObjs[id] = sObj;
      }
      out[q] = sObj;
    }
    return out;
  }
}
