import { type Point } from "./clearance.ts";
import type { CambiumDna } from "./dna.ts";
import { crownLift, leaderMaturity, matureSpread } from "./scaffold.ts";
import type { LateralField, Neighborhood } from "./steer.ts";

type Direction = [number, number, number];

/** Flat Int32 open-addressed map<int32, int32> with O(1) epoch clear (zero heap allocations). */
class KeyCountMap {
  private cap: number;
  private halfCap: number;
  private mask: number;
  private count = 0;
  private epoch = 1;
  private used: Int32Array;
  private keys: Int32Array;
  private vals: Int32Array;

  constructor(initial = 256) {
    let cap = 64;
    while (cap < initial) cap <<= 1;
    this.cap = cap;
    this.halfCap = cap >> 1;
    this.mask = cap - 1;
    this.used = new Int32Array(cap);
    this.keys = new Int32Array(cap);
    this.vals = new Int32Array(cap);
  }

  clear(): void {
    this.count = 0;
    if (++this.epoch >= 0x7ffffff0) {
      this.used.fill(0);
      this.epoch = 1;
    }
  }

  private rehash(): void {
    const oldCap = this.cap, oldUsed = this.used, oldKeys = this.keys, oldVals = this.vals, ep = this.epoch;
    const newCap = oldCap << 1, mask = newCap - 1;
    const nUsed = new Int32Array(newCap), nKeys = new Int32Array(newCap), nVals = new Int32Array(newCap);
    for (let i = 0; i < oldCap; i++) {
      if (oldUsed[i] !== ep) continue;
      const k = oldKeys[i];
      let slot = Math.imul(k, 0x9e3779b1) & mask;
      while (nUsed[slot] === ep) slot = (slot + 1) & mask;
      nUsed[slot] = ep; nKeys[slot] = k; nVals[slot] = oldVals[i];
    }
    this.cap = newCap; this.halfCap = newCap >> 1; this.mask = mask;
    this.used = nUsed; this.keys = nKeys; this.vals = nVals;
  }

  get(key: number): number {
    const ep = this.epoch, mask = this.mask, used = this.used, keys = this.keys;
    let slot = Math.imul(key, 0x9e3779b1) & mask;
    while (used[slot] === ep) {
      if (keys[slot] === key) return this.vals[slot];
      slot = (slot + 1) & mask;
    }
    return 0;
  }

  inc(key: number): void {
    if (this.count + 1 >= this.halfCap) this.rehash();
    const ep = this.epoch, mask = this.mask, used = this.used, keys = this.keys;
    let slot = Math.imul(key, 0x9e3779b1) & mask;
    while (used[slot] === ep) {
      if (keys[slot] === key) { this.vals[slot]++; return; }
      slot = (slot + 1) & mask;
    }
    used[slot] = ep;
    keys[slot] = key;
    this.vals[slot] = 1;
    this.count++;
  }
}

/**
 * Flat Int32 open-addressed cell -> insertion-order family count table with inline first-owner fast path
 * and O(1) epoch clear (eliminates Map/MapIterator/[f,cnt] allocations while preserving exact sum order).
 */
class CellOwnersMap {
  private cap: number;
  private mask: number;
  private count = 0;
  private epoch = 1;
  private used: Int32Array;
  private keys: Int32Array;
  private fam0: Int32Array;
  private cnt0: Int32Array;
  private head: Int32Array;
  private tail: Int32Array;
  private oCount = 0;
  private oFam = new Int32Array(128);
  private oCnt = new Int32Array(128);
  private oNext = new Int32Array(128);
  /** 2048-bit L1-resident occupancy Bloom filter (256 B) so empty `foreignWeighted` probes exit in 1 bit test. */
  private occ = new Uint32Array(64);

  constructor(initial = 1024) {
    let cap = 64;
    while (cap < initial) cap <<= 1;
    this.cap = cap;
    this.mask = cap - 1;
    this.used = new Int32Array(cap);
    this.keys = new Int32Array(cap);
    this.fam0 = new Int32Array(cap);
    this.cnt0 = new Int32Array(cap);
    this.head = new Int32Array(cap);
    this.tail = new Int32Array(cap);
  }

  clear(): void {
    this.count = 0;
    this.oCount = 0;
    this.occ.fill(0);
    if (++this.epoch >= 0x7ffffff0) {
      this.used.fill(0);
      this.epoch = 1;
    }
  }

  private rehash(): void {
    const oldCap = this.cap, oldUsed = this.used, oldKeys = this.keys, ep = this.epoch;
    const oldFam0 = this.fam0, oldCnt0 = this.cnt0, oldHead = this.head, oldTail = this.tail;
    const newCap = oldCap << 1, mask = newCap - 1;
    const nUsed = new Int32Array(newCap), nKeys = new Int32Array(newCap);
    const nFam0 = new Int32Array(newCap), nCnt0 = new Int32Array(newCap);
    const nHead = new Int32Array(newCap), nTail = new Int32Array(newCap);
    for (let i = 0; i < oldCap; i++) {
      if (oldUsed[i] !== ep) continue;
      const k = oldKeys[i];
      let slot = Math.imul(k, 0x9e3779b1) & mask;
      while (nUsed[slot] === ep) slot = (slot + 1) & mask;
      nUsed[slot] = ep; nKeys[slot] = k;
      nFam0[slot] = oldFam0[i]; nCnt0[slot] = oldCnt0[i];
      nHead[slot] = oldHead[i]; nTail[slot] = oldTail[i];
    }
    this.cap = newCap; this.mask = mask;
    this.used = nUsed; this.keys = nKeys;
    this.fam0 = nFam0; this.cnt0 = nCnt0;
    this.head = nHead; this.tail = nTail;
  }

  inc(key: number, family: number): void {
    if ((this.count + 1) * 2 >= this.cap) this.rehash();
    const ep = this.epoch, mask = this.mask, used = this.used, keys = this.keys;
    const h = Math.imul(key, 0x9e3779b1);
    let slot = h & mask;
    while (used[slot] === ep && keys[slot] !== key) slot = (slot + 1) & mask;
    if (used[slot] !== ep) {
      this.occ[(h >>> 21) & 63] |= 1 << ((h >>> 16) & 31);
      used[slot] = ep;
      keys[slot] = key;
      this.fam0[slot] = family;
      this.cnt0[slot] = 1;
      this.head[slot] = -1;
      this.tail[slot] = -1;
      this.count++;
      return;
    }
    if (this.fam0[slot] === family) {
      this.cnt0[slot]++;
      return;
    }
    const oFam = this.oFam, oNext = this.oNext;
    for (let e = this.head[slot]; e >= 0; e = oNext[e]) {
      if (oFam[e] === family) {
        this.oCnt[e]++;
        return;
      }
    }
    const e = this.oCount++;
    if (e >= this.oFam.length) {
      const next = this.oFam.length << 1;
      const nf = new Int32Array(next); nf.set(this.oFam); this.oFam = nf;
      const nc = new Int32Array(next); nc.set(this.oCnt); this.oCnt = nc;
      const nn = new Int32Array(next); nn.set(this.oNext); this.oNext = nn;
    }
    this.oFam[e] = family;
    this.oCnt[e] = 1;
    this.oNext[e] = -1;
    const t = this.tail[slot];
    if (t < 0) {
      this.head[slot] = e;
      this.tail[slot] = e;
    } else {
      this.oNext[t] = e;
      this.tail[slot] = e;
    }
  }

  foreignWeighted(key: number, family: number, weight: number, acc: number): number {
    const h = Math.imul(key, 0x9e3779b1);
    if ((this.occ[(h >>> 21) & 63] & (1 << ((h >>> 16) & 31))) === 0) return acc;
    const ep = this.epoch, mask = this.mask, used = this.used, keys = this.keys;
    let slot = h & mask;
    while (used[slot] === ep) {
      if (keys[slot] === key) {
        let sum = acc;
        if (this.fam0[slot] !== family) sum += this.cnt0[slot] * weight;
        let e = this.head[slot];
        if (e >= 0) {
          const oFam = this.oFam, oCnt = this.oCnt, oNext = this.oNext;
          for (; e >= 0; e = oNext[e]) if (oFam[e] !== family) sum += oCnt[e] * weight;
        }
        return sum;
      }
      slot = (slot + 1) & mask;
    }
    return acc;
  }

  foreignSum(key: number, family: number): number {
    const h = Math.imul(key, 0x9e3779b1);
    if ((this.occ[(h >>> 21) & 63] & (1 << ((h >>> 16) & 31))) === 0) return 0;
    const ep = this.epoch, mask = this.mask, used = this.used, keys = this.keys;
    let slot = h & mask;
    while (used[slot] === ep) {
      if (keys[slot] === key) {
        let sum = this.fam0[slot] !== family ? this.cnt0[slot] : 0;
        let e = this.head[slot];
        if (e >= 0) {
          const oFam = this.oFam, oCnt = this.oCnt, oNext = this.oNext;
          for (; e >= 0; e = oNext[e]) if (oFam[e] !== family) sum += oCnt[e];
        }
        return sum;
      }
      slot = (slot + 1) & mask;
    }
    return 0;
  }
}

/** Vertical extent of the rounded crown above its equator, relative
 * to the span used for the current stage of growth. */
export function crownDepthFraction(dna: CambiumDna): number {
  const dome = dna.crownDomeTaper ?? 0;
  return 0.48 + 0.22 * dna.roofFlattening + 0.24 * dome * (1 - 0.5 * dna.roofFlattening);
}

/** Crown-local exposure. At the apex the nearest free boundary is above
 * the bud. On a shoulder it is mainly beside it, even on a low bough. */
export class CrownSpace {
  readonly strength: number;
  private readonly claims = new KeyCountMap(512);
  private readonly width: number;
  private readonly invWidth: number;
  private readonly centre: number;
  private readonly depth: number;
  private readonly invDepth: number;
  private readonly cellScale: number;

  private readonly dna: CambiumDna;
  private readonly origin: Point;

  // Only annual growth needs a 3D history in addition to the surface patches.
  private readonly branches?: KeyCountMap;
  private readonly shyness: number;
  private readonly shyScale: number;
  private readonly owners?: CellOwnersMap;
  readonly stats = { shootChecks: 0, shootSteered: 0 };

  constructor(dna: CambiumDna, origin: Point, growing = false) {
    this.dna = dna;
    this.origin = origin;
    this.strength = leaderMaturity(dna) * (dna.growthMemory ?? 0) *
      (dna.secondaryBranching ?? 0) * (dna.shootGapResponse ?? 0);
    const height = dna.matureHeight;
    const span = height - crownLift(dna);
    if (growing && this.strength) this.branches = new KeyCountMap(512);
    this.width = span * matureSpread(dna);
    this.invWidth = 1 / this.width;
    this.depth = span * crownDepthFraction(dna);
    this.invDepth = 1 / this.depth;
    this.cellScale = 8 / this.depth;
    this.centre = height - this.depth;
    this.shyness = dna.boughShyness ?? 0;
    this.shyScale = 1 / Math.max(0.35, 0.11 * this.depth);
    if (this.shyness > 0) this.owners = new CellOwnersMap(1024);
  }

  /** Clear accumulated claims for reuse across years in `AnnualShoots` (zero reallocations). */
  clear(): void {
    this.claims.clear();
    this.branches?.clear();
    this.owners?.clear();
    this.stats.shootChecks = 0;
    this.stats.shootSteered = 0;
  }

  // Project onto the crown ellipsoid. Branches below its equator compete
  // by bearing and height along the skirt, without being pulled down.
  /** Distance from the crown axis in units of the DNA envelope.
   * Coordinates are relative to the foot, as in claim(). */
  extent(x: number, y: number, z: number): number {
    const dy = y - this.centre;
    return Math.hypot(x / this.width, dy > 0 ? dy / this.depth : 0, z / this.width);
  }

  private patch(x: number, y: number, z: number): number {
    const invW = this.invWidth, h = (y - this.centre) * this.invDepth;
    const xw = x * invW, hp = h > 0 ? h : 0, zw = z * invW;
    const d2 = xw * xw + hp * hp + zw * zw;
    const scale = d2 <= 0.202499999 ? (16 / 0.45) : (16 / Math.sqrt(d2));
    const ax = xw * scale, az = zw * scale, ah = h * (h < 0 ? 16 : scale);
    const iax = Math.floor(ax + 0.5), iaz = Math.floor(az + 0.5), iah = Math.floor(ah + 0.5);
    const fx = ax - iax, fz = az - iaz, fh = ah - iah;
    // Fast path is provably bit-identical whenever no coordinate lies within 1e-6 of a half-integer boundary.
    if (fx > -0.499999 && fx < 0.499999 && fz > -0.499999 && fz < 0.499999 && fh > -0.499999 && fh < 0.499999) {
      return iax + 64 * iaz + 4096 * iah;
    }
    const w = this.width, he = (y - this.centre) / this.depth;
    const sc = 16 / Math.max(0.45, Math.hypot(x / w, Math.max(0, he), z / w));
    return Math.round(x * sc / w) + 64 * Math.round(z * sc / w) + 4096 * Math.round(he * (he < 0 ? 16 : sc));
  }

  private foreignPenalty(x: number, y: number, z: number, family: number): number {
    const owners = this.owners;
    if (!this.shyness || !owners || family <= 0) return 0;
    const sc = this.shyScale;
    const ix = Math.floor(x * sc), iy = Math.floor(y * sc), iz = Math.floor(z * sc);
    const base = ix + 256 * iy + 65536 * iz;
    let foreign = owners.foreignWeighted(base, family, 1, 0);
    foreign = owners.foreignWeighted(base + 1, family, 0.30, foreign);
    foreign = owners.foreignWeighted(base - 1, family, 0.30, foreign);
    foreign = owners.foreignWeighted(base + 256, family, 0.30, foreign);
    foreign = owners.foreignWeighted(base - 256, family, 0.30, foreign);
    foreign = owners.foreignWeighted(base + 65536, family, 0.30, foreign);
    foreign = owners.foreignWeighted(base - 65536, family, 0.30, foreign);
    return this.shyness * Math.min(1.5, foreign * 0.45);
  }

  private coreBackSprayPenalty(x: number, y: number, z: number, dx: number, dz: number): number {
    if (!this.shyness || y <= this.centre - 0.15 * this.depth) return 0;
    const rH = Math.hypot(x, z);
    if (rH <= 0.25 * this.width) return 0;
    const inward = -(x * dx + z * dz) / rH;
    return inward > 0.12 ? this.shyness * 1.15 * (inward - 0.12) : 0;
  }

  /** Coordinates relative to the foot. Only accepted shoots reserve a patch. */
  claim(x: number, y: number, z: number, family = 0): void {
    this.claims.inc(this.patch(x, y, z));
    if (this.branches) {
      this.branches.inc(this.cell(x, y, z));
    }
    if (this.owners && family > 0) {
      const sc = this.shyScale;
      const ck = Math.floor(x * sc) + 256 * Math.floor(y * sc) + 65536 * Math.floor(z * sc);
      this.owners.inc(ck, family);
    }
  }

  /** Claim into `this` and optionally into `other` (with identical dimensions), computing `patch` and `owners` key once. */
  claimPair(x: number, y: number, z: number, family: number, other?: CrownSpace): void {
    const pk = this.patch(x, y, z);
    this.claims.inc(pk);
    if (this.branches) this.branches.inc(this.cell(x, y, z));
    if (other) {
      other.claims.inc(pk);
      if (other.branches) other.branches.inc(other.cell(x, y, z));
    }
    if (this.owners && family > 0) {
      const sc = this.shyScale;
      const ck = Math.floor(x * sc) + 256 * Math.floor(y * sc) + 65536 * Math.floor(z * sc);
      this.owners.inc(ck, family);
      if (other?.owners) other.owners.inc(ck, family);
    }
  }

  private cell(x: number, y: number, z: number): number {
    const s = this.cellScale;
    return Math.floor(x * s) + 256 * Math.floor(y * s) + 65536 * Math.floor(z * s);
  }

  /** Choose an opening while there are still several seasons to reach it.
   * Sample installed shoots and the current sky, never future occupancy.
   * Return a change in unit bearing to carry down the lateral. */
  opening(at: Point, span: Direction, seasons: number, field: LateralField, family = 0): Direction | undefined {
    const size = Math.hypot(span[0], span[1], span[2]);
    const branches = this.branches;
    if (!branches || size < 1e-6 || seasons <= 0) return;
    const ox = this.origin[0], oy = this.origin[1], oz = this.origin[2];
    const x = at[0] - ox, y = at[1] - oy, z = at[2] - oz;
    const hLen = Math.hypot(x, z) || 1;
    const sideX = -z / hLen, sideZ = x / hLen;
    const outX = x / hLen, outZ = z / hLen;
    const bLen = size || 1;
    const bx = span[0] / bLen, by = span[1] / bLen, bz = span[2] / bLen;
    const strength = this.strength * Math.min(1, seasons / 3, size / (this.depth * 0.27));
    const latLight = this.dna.lateralLight ?? 0;
    const wInv = this.width, cY = this.centre, dY = this.depth;

    let lastShy = 0;
    const score = (dx: number, dy: number, dz: number): number => {
      let value = dx * bx + dy * by + dz * bz;
      let shyTerm = 0;
      for (let ti = 0; ti < 2; ti++) {
        const t = ti === 0 ? 0.5 : 1;
        const u = x + t * size * dx, v = y + t * size * dy, w = z + t * size * dz;
        const count = branches.get(this.cell(u, v, w));
        const sky = field.sampleSky(u + ox, v + oy, w + oz);
        const reach = Math.hypot(u, w) / wInv;
        const rise = Math.max(0, (v - cY) / dY);
        const border = Math.hypot(reach, rise);
        const shyPen = this.foreignPenalty(u, v, w, family) + (ti === 1 ? this.coreBackSprayPenalty(x, y, z, dx, dz) : 0);
        shyTerm += shyPen;
        value += strength * (2.2 / (2 + count) + latLight * sky * 0.36 - 2 * Math.max(0, border - 1)) - shyPen;
      }
      lastShy = shyTerm;
      return value;
    };

    const baseVal = score(bx, by, bz);
    const baseShy = lastShy;
    let bestX = bx, bestY = by, bestZ = bz, picked = false;
    let high = baseVal, bestShy = baseShy;
    if (this.shyness > 0) this.stats.shootChecks++;
    // Keep the planned bearing as the default. Offer less radial paths
    // unless boughShyness protects the inner core from back-spray.
    const inwardPull = -0.22 * (1 - 0.85 * this.shyness);
    const archBase = this.dna.boughArch ?? 0;
    const archLift = archBase > 0.30 && by < 0 ? -0.45 * archBase : 0;
    for (let ti = 0; ti < 3; ti++) {
      const turn = ti === 0 ? -0.6 : ti === 1 ? 0 : 0.6;
      const rx = bx + strength * (inwardPull * outX + turn * sideX);
      const rz = bz + strength * (inwardPull * outZ + turn * sideZ);
      for (let li = 0; li < 3; li++) {
        const lift = li === 0 ? -0.35 : li === 1 ? 0.15 : 0.65;
        const ry = by + strength * (lift + archLift);
        const n = Math.hypot(rx, ry, rz) || 1;
        const dx = rx / n, dy = ry / n, dz = rz / n;
        const val = score(dx, dy, dz);
        if (val > high + 1e-9) {
          high = val; bestX = dx; bestY = dy; bestZ = dz; bestShy = lastShy; picked = true;
        }
      }
    }
    if (!picked) return;
    if (this.shyness > 0 && bestShy < baseShy - 1e-4) this.stats.shootSteered++;
    return [bestX - bx, bestY - by, bestZ - bz];
  }

  /** Divert an outward heading along the local tangent of the crown.
   * Use the gradient of the same ellipsoid as the occupancy check. */
  alongSurface(at: Point, d: Direction): Direction | undefined {
    const x = at[0] - this.origin[0], y = at[1] - this.origin[1], z = at[2] - this.origin[2];
    if (this.extent(x, y, z) < 0.8) return;
    const ww = this.width * this.width, dd = this.depth * this.depth;
    const gx = x / ww, gy = Math.max(0, y - this.centre) / dd, gz = z / ww;
    const gl = Math.hypot(gx, gy, gz) || 1;
    const nx = gx / gl, ny = gy / gl, nz = gz / gl;
    const outward = nx * d[0] + ny * d[1] + nz * d[2];
    if (outward <= 0 || outward >= 1 - 1e-8) return;
    const rx = d[0] - outward * nx, ry = d[1] - outward * ny, rz = d[2] - outward * nz;
    const rl = Math.hypot(rx, ry, rz) || 1;
    return [rx / rl, ry / rl, rz / rl];
  }

  /** How much unoccupied crown can a growing tip reach in this direction?
   * Check both the next internode and the space beyond it. The first
   * sample prevents an empty distant patch drawing a tip through a crowd. */
  roomAhead(at: Point, d: Direction, length: number, family = 0): number {
    const branches = this.branches;
    if (!branches) return 0;
    const ox = at[0] - this.origin[0], oy = at[1] - this.origin[1], oz = at[2] - this.origin[2];
    const dx = d[0], dy = d[1], dz = d[2];
    const corePen = this.coreBackSprayPenalty(ox, oy, oz, dx, dz);
    let room = 0;
    for (let ti = 0; ti < 2; ti++) {
      const t = ti === 0 ? 1 : 2.5;
      const x = ox + dx * length * t;
      const y = oy + dy * length * t;
      const z = oz + dz * length * t;
      const count = branches.get(this.cell(x, y, z));
      const edge = this.extent(x, y, z);
      const inside = Math.max(0, Math.min(1, (1.08 - edge) * 6));
      const shyScale = Math.max(0.15, 1 - 0.55 * this.foreignPenalty(x, y, z, family) - (ti === 0 ? 0.5 * corePen : 0));
      room += inside * shyScale * (0.35 * this.vacancy(x, y, z) + 0.65 / (1 + count));
    }
    return room * 0.5;
  }

  private vacancy(x: number, y: number, z: number): number {
    return 1 / (1 + this.claims.get(this.patch(x, y, z)));
  }

  /** Fine buds keep their fork plane unless another tip has already
   * occupied that opening. Never spend another bud on a failed attempt. */
  tip(x: number, y: number, z: number, d: Direction, length: number, family = 0): Direction {
    const rise = Math.max(0.04 * this.depth, y - this.centre);
    const r = Math.hypot(x / this.width, rise / this.depth, z / this.width);
    const k = Math.max(0, Math.min(1, (1 - r) * 4)) / (Math.hypot(x, rise, z) || 1);
    const nx = x * k, ny = rise * k, nz = z * k;
    const light = this.dna.phototropism;
    const shoulder = this.strength * Math.min(1, Math.hypot(x, z) / (0.67 * this.width));
    const arch = this.dna.boughArch ?? 0;
    const archRelax = arch > 0.20 ? 1 - Math.max(0, Math.min(1, (arch - 0.20) * 1.2)) : 1;
    const lift = d[1] < 0.4 ? (light - 0.25 * d[1]) * (1 - shoulder) * archRelax : 0;
    const droop = arch > 0.20 ? -arch * 0.48 * light : 0;
    const w = shoulder * light;
    const rx = d[0] + w * nx, ry = d[1] + w * ny + lift + droop, rz = d[2] + w * nz;
    const rl = Math.hypot(rx, ry, rz) || 1;
    const bx = rx / rl, by = ry / rl, bz = rz / rl;

    const tx0 = x + bx * length, ty0 = y + by * length, tz0 = z + bz * length;
    const baseScore = this.vacancy(tx0, ty0, tz0) - 0.55 * (this.foreignPenalty(tx0, ty0, tz0, family) + this.coreBackSprayPenalty(x, y, z, bx, bz));
    if (baseScore >= 1) return [bx, by, bz];
    let bestX = bx, bestY = by, bestZ = bz, score = baseScore, changed = false;
    if (this.shyness > 0) this.stats.shootChecks++;
    const sl = Math.hypot(-z, x) || 1;
    const sideX = -z / sl, sideZ = x / sl;
    const turnMag = 0.52 * (shoulder + 0.45 * this.shyness * (1 - shoulder));
    for (let si = 0; si < 2; si++) {
      const turn = si === 0 ? -turnMag : turnMag;
      const ox = bx + turn * sideX, oy = by - Math.abs(turn) * 0.2, oz = bz + turn * sideZ;
      const ol = Math.hypot(ox, oy, oz) || 1;
      const vx = ox / ol, vy = oy / ol, vz = oz / ol;
      const tx = x + vx * length, ty = y + vy * length, tz = z + vz * length;
      const f = this.vacancy(tx, ty, tz) - 0.55 * (this.foreignPenalty(tx, ty, tz, family) + this.coreBackSprayPenalty(x, y, z, vx, vz));
      const value = f - (1 - (vx * bx + vy * by + vz * bz));
      if (value > score) { score = value; bestX = vx; bestY = vy; bestZ = vz; changed = true; }
    }
    if (this.shyness > 0 && changed && score > baseScore + 1e-4) this.stats.shootSteered++;
    return [bestX, bestY, bestZ];
  }

  /** Compare complete internodes, including the space that the next
   * division would need. Only installed wood claims space permanently. */
  choose(at: Point, heading: Direction, length: number, radius: number, parent: number,
    daughters: Direction[], wood: Neighborhood, family = 0): Direction {
    if (!this.strength || length <= 1e-8) return heading;
    const atX = at[0], atY = at[1], atZ = at[2];
    const x = atX - this.origin[0], y = atY - this.origin[1], z = atZ - this.origin[2];
    const rise = Math.max(0.04 * this.depth, y - this.centre);
    const rExp = Math.hypot(x / this.width, rise / this.depth, z / this.width);
    const kExp = Math.max(0, Math.min(1, (1 - rExp) * 4)) / (Math.hypot(x, rise, z) || 1);
    const nx = x * kExp, ny = rise * kExp, nz = z * kExp;
    const xz = Math.hypot(x, z);
    const weight = this.strength * Math.min(1, xz / (0.55 * this.depth));
    // At the shoulder the local horizon is a better route to the
    // boundary than another upward turn. Preserve each fork's bearing
    // and fade the correction toward the apex and the main stem.
    const flank = this.strength * Math.min(1, Math.max(0, xz / this.width * 2 - 0.65)) *
      Math.min(1, Math.max(0, (this.dna.matureHeight - y) / (0.55 * this.depth)));
    const hx = heading[0], hy = heading[1], hz = heading[2];
    const gyRaw = hy * (1 - 0.48 * flank);
    const gLen = Math.hypot(hx, gyRaw, hz) || 1;
    const gx = hx / gLen, gy = gyRaw / gLen, gz = hz / gLen;
    const clearance = this.dna.lateralClearance ?? 0;
    const margin = length * 0.48;
    const source = wood.parent(parent);
    const reachLimit = length * (daughters.length ? 2 : 1) + margin + radius;
    const idx = clearance ? wood.index : undefined;
    let nearLen = 0;
    let nearIds: Int32Array | undefined;
    if (idx) {
      const nHits = idx.queryIds(atX, atY, atZ, atX, atY, atZ, reachLimit, 0);
      const hits = idx.hits, trees = idx.trees, wFrom = idx.from, wTo = idx.to, wTree = wood.tree;
      if (!idx.multiTree) {
        if (idx.singleTree === wTree) {
          for (let h = 0; h < nHits; h++) {
            const id = hits[h];
            if (wFrom[id] !== source && wTo[id] !== source) hits[nearLen++] = id;
          }
        } else {
          nearLen = nHits;
        }
      } else {
        for (let h = 0; h < nHits; h++) {
          const id = hits[h];
          if (!(trees[id] === wTree && (wFrom[id] === source || wTo[id] === source))) hits[nearLen++] = id;
        }
      }
      nearIds = hits;
    }
    const sl = xz || 1;
    const sideX = -z / sl, sideZ = x / sl;
    const margin2 = margin * margin;
    const dLen = daughters.length;
    const strClear = this.strength * clearance;
    let bestX = hx, bestY = hy, bestZ = hz, changed = false;
    let score = -Infinity, headShy = 0, bestShy = 0;
    if (this.shyness > 0) this.stats.shootChecks++;
    const reach = weight * 0.38;
    const turnScale = Math.max(this.strength, 0.55 * this.shyness) * 0.86;
    const baseGx = gx + reach * nx, baseGy = gy + reach * ny, baseGz = gz + reach * nz;
    for (let cand = 0; cand < 4; cand++) {
      let dx: number, dy: number, dz: number;
      const isBase = cand === 0;
      if (isBase) {
        dx = hx; dy = hy; dz = hz;
      } else {
        const turn = cand === 1 ? 0 : cand === 2 ? -turnScale : turnScale;
        const cx = baseGx + turn * sideX, cy = baseGy, cz = baseGz + turn * sideZ;
        const cl = Math.hypot(cx, cy, cz) || 1;
        dx = cx / cl; dy = cy / cl; dz = cz / cl;
      }
      const alignment = dx * gx + dy * gy + dz * gz;
      if (dx * hx + dy * hy + dz * hz < 0.12) continue;
      const lx = x + dx * length, ly = y + dy * length, lz = z + dz * length;
      const open = this.vacancy(lx, ly, lz);
      const shy = 0.7 * this.foreignPenalty(lx, ly, lz, family) + this.coreBackSprayPenalty(x, y, z, dx, dz);
      if (isBase) headShy = shy;
      const pre = alignment + weight * (0.38 * (nx * dx + ny * dy + nz * dz) + 0.52 * open);
      // Since free <= 1 and next <= 1, skip expensive WoodIndex clearance queries when even free=1, next=1 cannot beat `score`.
      if (strClear >= 0 && pre + strClear * 0.97 - shy + 1e-12 <= score) continue;
      const ex = atX + dx * length, ey = atY + dy * length, ez = atZ + dz * length;
      let free = 1;
      if (nearLen) {
        const g = idx!.minSepBelow(nearIds!, nearLen, atX, atY, atZ, ex, ey, ez, radius, radius, margin2, 0);
        free = g < 0 ? -2 : g / margin2;
      }
      if (strClear >= 0 && pre + strClear * (0.65 * free + 0.32) - shy + 1e-12 <= score) continue;
      let next = 1;
      if (dLen && nearLen) {
        const rChild = radius * 0.72;
        for (let ci = 0; ci < dLen; ci++) {
          const child = daughters[ci];
          const aimX = child[0] + dx * 0.45, aimY = child[1] + dy * 0.45, aimZ = child[2] + dz * 0.45;
          const aimL = Math.hypot(aimX, aimY, aimZ) || 1;
          const tx = ex + (aimX / aimL) * length, ty = ey + (aimY / aimL) * length, tz = ez + (aimZ / aimL) * length;
          const lim = next * margin2;
          const g = idx!.minSepBelow(nearIds!, nearLen, ex, ey, ez, tx, ty, tz, rChild, rChild, lim, 0);
          if (g < lim) {
            const nr = g < 0 ? -2 : g / margin2;
            if (nr < next) next = nr;
            if (next < 0) break;
          }
        }
      }
      const value = pre + strClear * (0.65 * free + 0.32 * next) - shy;
      if (value > score) { score = value; bestX = dx; bestY = dy; bestZ = dz; bestShy = shy; changed = !isBase; }
    }
    if (this.shyness > 0 && changed && bestShy < headShy - 1e-4) this.stats.shootSteered++;
    return changed ? [bestX, bestY, bestZ] : heading;
  }
}

/** Competition for a limited flush of shoots. Use local coordinates and a
 * pair of nested grids so a small gap inside a crowded branch family is
 * worth less than an equally open gap in a sparse part of the crown. */
export class BudCompetition {
  private readonly local = new KeyCountMap(256);
  private readonly region = new KeyCountMap(128);
  private readonly scale: number;
  private readonly spread: number;
  private readonly light: number;
  private readonly height: number;
  private readonly depth: number;
  private readonly shyness: number;
  private readonly shyScale: number;
  private readonly owners?: CellOwnersMap;
  readonly stats = { shootChecks: 0, shootSteered: 0 };

  constructor(dna: CambiumDna, height: number, radius: number) {
    // 24 cells across the height, grouped three across per region.
    this.height = height;
    this.scale = 24 / height;
    this.spread = 1 / radius;
    this.light = dna.phototropism;
    this.depth = height * crownDepthFraction(dna);
    this.shyness = dna.boughShyness ?? 0;
    this.shyScale = this.scale * 0.5;
    if (this.shyness > 0) this.owners = new CellOwnersMap(256);
  }

  private key(x: number, y: number, z: number, scale: number): number {
    return Math.floor(x * scale) + 1024 * (Math.floor(y * scale) + 1024 * Math.floor(z * scale));
  }

  private foreignPenalty(x: number, y: number, z: number, family: number): number {
    const owners = this.owners;
    if (!this.shyness || !owners || family <= 0) return 0;
    const foreign = owners.foreignSum(this.key(x, y, z, this.shyScale), family);
    if (!foreign) return 0;
    return this.shyness * Math.min(1.5, foreign * 0.35);
  }

  private coreBackSprayPenalty(x: number, y: number, z: number, dx: number, dz: number): number {
    if (!this.shyness) return 0;
    const h = Math.hypot(x, z);
    if (h * this.spread <= 0.35 || y <= this.height - 1.1 * this.depth) return 0;
    const len = Math.hypot(dx, dz) || 1;
    const inward = -(x * dx + z * dz) / ((h || 1) * len);
    return inward > 0.12 ? this.shyness * 1.1 * (inward - 0.12) : 0;
  }

  claim(x: number, y: number, z: number, family = 0): void {
    this.local.inc(this.key(x, y, z, this.scale));
    this.region.inc(this.key(x, y, z, this.scale / 3));
    if (this.owners && family > 0) {
      this.owners.inc(this.key(x, y, z, this.shyScale), family);
    }
  }

  // Use the growing tree's dimensions. On the skirt, aim at the sides
  // of the crown rather than the ground below the lowest limb.
  private edge(x: number, y: number, z: number): number {
    const rise = Math.max(0, 1 + (y - this.height) / this.depth);
    return Math.hypot(x * this.spread, z * this.spread, rise);
  }

  /** Project the current bearing one and two cells forward. Reward
   * progress toward the surface only if there is room for the next fork.
   * Sampling in crown cells keeps the same rule at different tree sizes. */
  openingAhead(x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const length = Math.hypot(dx, dy, dz);
    if (!length) return 0;
    const step = 1 / (this.scale * length);
    const edge = this.edge(x, y, z);
    const regScale = this.scale / 3;
    let score = 0;
    for (let ti = 0; ti < 2; ti++) {
      const t = ti === 0 ? step : 2 * step;
      const u = x + t * dx, v = y + t * dy, w = z + t * dz;
      const next = this.edge(u, v, w);
      const near = this.local.get(this.key(u, v, w, this.scale));
      const wide = this.region.get(this.key(u, v, w, regScale));
      const exposure = Math.max(0, 1 - 4 * Math.abs(0.96 - next));
      const progress = Math.max(0, Math.min(1, 0.5 + (next - edge) * 8));
      score += exposure * (0.5 + progress) / Math.sqrt((1 + near) * (1 + wide / 12));
    }
    return score * 0.5;
  }

  // Favour the shoulder just inside the estimated surface. The local
  // and regional occupancy penalties in priority still apply.
  private opportunity(x: number, y: number, z: number): number {
    const edge = this.edge(x, y, z);
    return Math.max(0, 1 - 3 * Math.abs(0.9 - edge));
  }

  /** Compare the next internode and the gap its daughters would inherit.
   * Keep the original bearing as a candidate so a crowded crown cannot
   * force every shoot into the same radial pose. */
  outward(x: number, y: number, z: number, base: Direction, length: number, strength: number, family = 0): Direction {
    const effStrength = Math.max(strength, 0.45 * this.shyness);
    if (!effStrength || !length) return base;
    const edge = this.edge(x, y, z);
    const weight = effStrength * Math.min(1, Math.max(0, (edge - 0.38) * 3));
    if (!weight) return base;
    const sl = Math.hypot(-z, x) || 1;
    const sideX = -z / sl, sideZ = x / sl;
    const nxRaw = x * this.spread, nyRaw = Math.max(0, 1 + (y - this.height) / this.depth), nzRaw = z * this.spread;
    const nl = Math.hypot(nxRaw, nyRaw, nzRaw) || 1;
    const nx = nxRaw / nl, ny = nyRaw / nl, nz = nzRaw / nl;
    const bx = base[0], by = base[1], bz = base[2];
    const edgeClamped = Math.max(-1, Math.min(1, (1 - edge) * 8));

    let lastShy = 0;
    const score = (dx: number, dy: number, dz: number): number => {
      let room = 0;
      let shyPen = this.coreBackSprayPenalty(x, y, z, dx, dz);
      for (let ti = 0; ti < 2; ti++) {
        const t = ti === 0 ? 1 : 2.5;
        const u = x + t * length * dx, v = y + t * length * dy, w = z + t * length * dz;
        const count = this.local.get(this.key(u, v, w, this.scale));
        room += 1 / (1 + count);
        shyPen += 0.55 * this.foreignPenalty(u, v, w, family);
      }
      const alignment = bx * dx + by * dy + bz * dz;
      const progress = (nx * dx + ny * dy + nz * dz) * edgeClamped;
      lastShy = shyPen;
      return alignment + weight * (0.85 * room + progress) - shyPen;
    };

    const baseVal = score(bx, by, bz);
    const baseShy = lastShy;
    let bestX = bx, bestY = by, bestZ = bz, changed = false;
    let high = baseVal, bestShy = baseShy;
    if (this.shyness > 0) this.stats.shootChecks++;
    for (let ti = 0; ti < 3; ti++) {
      const turn = ti === 0 ? -0.8 : ti === 1 ? 0 : 0.8;
      const rx = bx + weight * (nx + turn * sideX);
      const rz = bz + weight * (nz + turn * sideZ);
      for (let li = 0; li < 2; li++) {
        const lift = li === 0 ? -0.45 : 0.45;
        const ry = by + weight * (ny + lift);
        const rl = Math.hypot(rx, ry, rz) || 1;
        const dx = rx / rl, dy = ry / rl, dz = rz / rl;
        const val = score(dx, dy, dz);
        if (val > high) { bestX = dx; bestY = dy; bestZ = dz; high = val; bestShy = lastShy; changed = true; }
      }
    }
    if (this.shyness > 0 && changed && bestShy < baseShy - 1e-4) this.stats.shootSteered++;
    return changed ? [bestX, bestY, bestZ] : base;
  }

  priority(x: number, y: number, z: number, establishment = 0, response = 0, family = 0): number {
    const near = this.local.get(this.key(x, y, z, this.scale));
    const wide = this.region.get(this.key(x, y, z, this.scale / 3));
    const height = Math.min(1, Math.max(0, y * this.scale / 24));
    const reach = Math.min(1, Math.hypot(x, z) * this.spread);
    // Sunlit leaders compete with renewal on the lower, proximal
    // sections of limbs. The latter still need space at both scales.
    // Offset both counts so a single new tip cannot monopolize a cell.
    const lift = this.light * height ** 4;
    const renewal = (1 - reach) ** 2 * (1 - height);
    // A lower bough can establish a new site along its exposed length,
    // even far from the trunk where proximal renewal is weak. Both
    // neighbourhoods still compete for it. The advantage fades at the apex.
    const lateral = establishment * (1 - height) * (1 + reach);
    const outer = response ? response * this.opportunity(x, y, z) : 0;
    const foreign = this.foreignPenalty(x, y, z, family);
    return (0.1 + 2 * lift + 2 * renewal + lateral + 2 * outer) /
      (Math.sqrt((4 + near) * (24 + wide)) * (1 + foreign));
  }
}
