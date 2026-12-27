// Where scanned things stand: a typed description of each, packed into the rows `createScannedRocks` takes, seated on the
// host's ground, and the same rows read by a walker who must not go through them.

import { SCANNED_STRIDE, type ScannedAsset } from "./types.ts";

export interface ScannedPlacement {
  x: number;
  z: number;
  /** Which thing: an index into the `assets` given to `createScannedRocks`, its name, or the thing itself. */
  asset: number | string | ScannedAsset;
  /** The height of its ground line (m). Left out, it is seated on `ground`. */
  y?: number;
  /** Times its real size; default 1. */
  scale?: number;
  /** Turn about the vertical (radians); default from `seed`. */
  yaw?: number;
  /** Leaned over by so much (radians), toward the bearing `leanTo` (radians, 0 along +x, a quarter turn along +z). */
  lean?: number;
  leanTo?: number;
  /** How far it lies along the slope it stands on: 0 upright, 1 flat to it. Default 0.75 for wood, 0.6 for stone, 1 for what is low. */
  follow?: number;
  /** Sunk this much deeper (m); default 0. */
  sink?: number;
  /** Its own tone, stretch, moss and markings; default from its place in the list. */
  seed?: number;
  /** Times `environment.moss`; default 1. */
  moss?: number;
  /** How high the soil and leaves are banked round its foot; default 1, and a quarter for pebbles. */
  bed?: number;
}

type Quat = readonly [number, number, number, number];
const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const turned = (q: Quat, x: number, y: number, z: number): [number, number, number] => {
  const [a, b, c, w] = q, tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx];
};
/** The turn that takes straight up to `n` (a unit vector). */
const upTo = (x: number, y: number, z: number): Quat => { const w = Math.sqrt(Math.max(1e-6, (1 + y) / 2)); return [z / (2 * w), 0, -x / (2 * w), w]; };

/** 0..1 from a whole number, evenly. */
export const chance = (n: number): number => {
  let h = Math.imul(n | 0, 0x9e3779b1) ^ 0x85ebca6b;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

const find = (assets: readonly ScannedAsset[], a: ScannedPlacement["asset"], row: number): number => {
  const i = typeof a === "number" ? a : assets.findIndex((s) => s === a || s.name === a);
  if (!assets[i]) throw new RangeError(`webgpu-rocks: placement ${row} is of "${typeof a === "object" ? a.name : a}", which is not among the assets given`);
  return i;
};

/**
 * Pack placements into the rows `createScannedRocks({ instances })` takes. `ground(x, z)` is the host's height: each thing
 * is laid along the slope under its own foot (by `follow`) and let down until no side of that foot stands clear of it.
 */
export function packScannedRocks(placements: readonly ScannedPlacement[], assets: readonly ScannedAsset[], ground?: (x: number, z: number) => number): Float32Array {
  const out = new Float32Array(placements.length * SCANNED_STRIDE);
  placements.forEach((p, i) => {
    const which = find(assets, p.asset, i), a = assets[which], scale = p.scale ?? 1;
    if (!(scale > 0) || !Number.isFinite(p.x + p.z)) throw new RangeError(`webgpu-rocks: placement ${i} has scale ${scale} at ${p.x}, ${p.z}`);
    const seed = p.seed ?? chance(i + 1), own = seed - Math.floor(seed), yaw = p.yaw ?? chance(Math.round(own * 1e6) + 7919) * Math.PI * 2;
    let q: Quat = [0, -Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], y = p.y ?? 0;
    if (p.lean) { const s = Math.sin(p.lean / 2), to = p.leanTo ?? 0; q = mul([Math.sin(to) * s, 0, -Math.cos(to) * s, Math.cos(p.lean / 2)], q); }
    if (p.y === undefined && ground) {
      const n = 10, foot = Math.max(0.05, a.bounds.foot * scale), here = ground(p.x, p.z), round = Array.from({ length: n }, (_, k) => {
        const c = Math.cos((k / n) * 2 * Math.PI) * foot, s = Math.sin((k / n) * 2 * Math.PI) * foot;
        return [c, s, ground(p.x + c, p.z + s)] as const;
      });
      let gx = 0, gz = 0;
      for (const [c, s, h] of round) { gx += (2 * c * h) / (n * foot * foot); gz += (2 * s * h) / (n * foot * foot); }
      const f = p.follow ?? (a.bounds.top < 0.2 ? 1 : a.stuff === "wood" ? 0.75 : 0.6), l = Math.hypot(gx * f, 1, gz * f);
      q = mul(upTo((-gx * f) / l, 1 / l, (-gz * f) / l), q);
      // (Down until its lowest-lying side is in the ground, but never so far that its own underside comes up to it.)
      y = here;
      for (const [c, s, h] of round) y = Math.min(y, h - (gx * f * c + gz * f * s));
      // (What is no higher than a hand is not let down much: it would be gone.)
      y = Math.max(y, here - (a.bounds.top < 0.2 ? a.bounds.under * 0.3 + a.bounds.top * 0.12 : a.bounds.under * 0.75 + a.bounds.top * 0.3) * scale);
    }
    out.set([p.x, y - (p.sink ?? 0), p.z, which, ...q, scale, own, (p.moss ?? 1) * a.moss, p.bed ?? (a.bounds.top < 0.06 ? 0.25 : 1)], i * SCANNED_STRIDE);
  });
  return out;
}

/** A number in 0..1 each time it is asked, the same ones for the same seed. */
export function dice(seed: number): () => number {
  let n = Math.round(seed * 7919) | 0;
  return () => chance(n = (Math.imul(n, 1103515245) + 12345) | 0);
}

export interface StrewOptions {
  x0: number; z0: number; width: number; depth: number;
  /** One try in each square of this side (m), anywhere in it. */
  spacing: number;
  seed?: number;
  /** What lies there, if anything: one thing, a group (`scannedGroup`), or null. */
  at(x: number, z: number, roll: () => number): readonly ScannedPlacement[] | ScannedPlacement | null;
}
/** Go over an area square by square and ask what lies in each. */
export function strewScanned(o: StrewOptions): ScannedPlacement[] {
  const out: ScannedPlacement[] = [];
  for (let j = 0; j * o.spacing < o.depth; j++) for (let i = 0; i * o.spacing < o.width; i++) {
    const roll = dice(chance(i * 7919 + j * 104729 + (o.seed ?? 1) * 1299709) * 65536);
    const got = o.at(o.x0 + (i + roll()) * o.spacing, o.z0 + (j + roll()) * o.spacing, roll);
    if (got) out.push(...(Array.isArray(got) ? got : [got as ScannedPlacement]));
  }
  return out;
}

export interface GroupOptions {
  x: number; z: number;
  main: ScannedAsset;
  scale?: number;
  yaw?: number;
  moss?: number;
  /** What lies about it: mid-sized ones against its foot, and small ones further out. */
  beside?: readonly ScannedAsset[];
  crumbs?: readonly ScannedAsset[];
  /** How many of each; default 2 and 4. */
  count?: readonly [number, number];
  roll: () => number;
}
/** A big stone does not lie alone: smaller ones lean at its foot, more on one side, and what broke off lies about it. */
export function scannedGroup(o: GroupOptions): ScannedPlacement[] {
  const { roll, main, scale = 1, moss = 1 } = o, foot = main.bounds.foot * scale, out: ScannedPlacement[] = [];
  out.push({ x: o.x, z: o.z, asset: main, scale, moss, seed: roll(), yaw: o.yaw ?? roll() * Math.PI * 2 });
  const [some, more] = o.count ?? [2, 4], side = roll() * Math.PI * 2;
  for (let k = 0; k < some && o.beside?.length; k++) {
    const a = o.beside[Math.floor(roll() * o.beside.length)], s = scale * (0.3 + 0.32 * roll()), b = side + (roll() - 0.5) * 2.4 + (k % 3 === 2 ? Math.PI : 0), d = foot * 0.86 + a.bounds.foot * s * (0.62 + 0.5 * roll());
    out.push({ x: o.x + Math.cos(b) * d, z: o.z + Math.sin(b) * d, asset: a, scale: s, seed: roll(), yaw: roll() * Math.PI * 2, lean: 0.24 * roll(), leanTo: b + Math.PI, moss: moss * (0.6 + 0.6 * roll()), sink: a.bounds.top * s * 0.12 * roll() });
  }
  for (let k = 0; k < more && o.crumbs?.length; k++) {
    const a = o.crumbs[Math.floor(roll() * o.crumbs.length)], b = side + (roll() - 0.5) * 4.4, d = foot * (0.95 + 0.9 * roll() ** 1.5) + a.bounds.radius * 0.4;
    out.push({ x: o.x + Math.cos(b) * d, z: o.z + Math.sin(b) * d, asset: a, scale: 0.75 + 0.5 * roll(), seed: roll(), yaw: roll() * Math.PI * 2, moss: moss * roll() });
  }
  return out;
}

export interface ScannedCover {
  readonly nx: number; readonly nz: number; readonly cell: number;
  /** 1 where a thing covers the ground (no grass, no flowers). */
  readonly under: Uint8Array;
  /** How near one is: 1 against it, 0 at `reach` from it. Its shelter and damp, for ferns and for a darker ground. */
  readonly halo: Float32Array;
}
/** What the placed things do to the ground round them, on a grid of the host's. */
export function scannedCover(instances: Float32Array, assets: readonly ScannedAsset[], area: { x0: number; z0: number; width: number; depth: number; cell: number }, reach = 1, ground?: (x: number, z: number) => number): ScannedCover {
  const { cell } = area, nx = Math.ceil(area.width / cell), nz = Math.ceil(area.depth / cell), under = new Uint8Array(nx * nz), halo = new Float32Array(nx * nz), collider = createScannedCollider(instances, assets);
  for (let o = 0; o < instances.length; o += SCANNED_STRIDE) {
    const a = assets[instances[o + 3]], r = a.bounds.radius * instances[o + 8], out = r + reach, tall = Math.min(1, (a.bounds.top * instances[o + 8]) / 0.35), x = instances[o] - area.x0, z = instances[o + 2] - area.z0;
    // (By rays from its middle: how far out it stands on that side, and from there on the halo. A pebble needs few.)
    const rays = r < cell ? 6 : 24, stride = Math.max(0.03, r / (r < cell ? 4 : 14)), edge = new Float32Array(rays);
    for (let k = 0; k < rays; k++) {
      const c = Math.cos((k / rays) * 2 * Math.PI), s = Math.sin((k / rays) * 2 * Math.PI);
      for (let d = r; d > 0; d -= stride) {
        const px = instances[o] + c * d, pz = instances[o + 2] + s * d;
        if (collider.topAt(px, pz) > (ground ? ground(px, pz) : instances[o + 1]) + 0.03) { edge[k] = d; break; }
      }
    }
    for (let j = Math.max(0, Math.floor((z - out) / cell)); j <= Math.min(nz - 1, (z + out) / cell); j++) for (let i = Math.max(0, Math.floor((x - out) / cell)); i <= Math.min(nx - 1, (x + out) / cell); i++) {
      const dx = (i + 0.5) * cell - x, dz = (j + 0.5) * cell - z, d = Math.hypot(dx, dz), k = ((Math.atan2(dz, dx) / (2 * Math.PI)) * rays + rays) % rays, e = edge[Math.floor(k)] * (1 - (k % 1)) + edge[Math.ceil(k) % rays] * (k % 1), at = j * nx + i;
      if (d < e + cell * 0.25) under[at] = 1;
      halo[at] = Math.max(halo[at], tall * Math.min(1, Math.max(0, 1 - (d - e) / reach)));
    }
  }
  return { nx, nz, cell, under, halo };
}

export interface ScannedCollider {
  /** The highest thing's top over a place (m), or `-Infinity` where none stands. */
  topAt(x: number, z: number): number;
  /**
   * Where a walker of this radius ends who wants to stand at (x, z) with his feet at `feet`: outside whatever there is
   * higher than he can step. Lower things he steps onto (`topAt`).
   */
  push(x: number, z: number, radius: number, feet: number, step?: number): [number, number];
}

const bytes = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function createScannedCollider(instances: Float32Array, assets: readonly ScannedAsset[]): ScannedCollider {
  const tops = assets.map((a) => bytes(a.top.values)), CELL = 4, cells = new Map<string, number[]>();
  for (let i = 0; i * SCANNED_STRIDE < instances.length; i++) {
    const o = i * SCANNED_STRIDE, r = assets[instances[o + 3]].bounds.radius * instances[o + 8] * 1.05;
    for (let a = Math.floor((instances[o] - r) / CELL); a <= Math.floor((instances[o] + r) / CELL); a++)
      for (let b = Math.floor((instances[o + 2] - r) / CELL); b <= Math.floor((instances[o + 2] + r) / CELL); b++) {
        const k = `${a},${b}`;
        cells.set(k, [...(cells.get(k) ?? []), i]);
      }
  }
  const topAt = (x: number, z: number): number => {
    let best = -Infinity;
    for (const i of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const o = i * SCANNED_STRIDE, which = instances[o + 3], { half, cells: n, step } = assets[which].top, s = instances[o + 8];
      const q: Quat = [instances[o + 4], instances[o + 5], instances[o + 6], instances[o + 7]];
      const [lx, , lz] = turned([-q[0], -q[1], -q[2], q[3]], x - instances[o], 0, z - instances[o + 2]);
      const c = Math.floor(((lx / s + half) / (2 * half)) * n), r = Math.floor(((lz / s + half) / (2 * half)) * n);
      if (c < 0 || r < 0 || c >= n || r >= n) continue;
      const h = tops[which][r * n + c] * step * s;
      if (h > 0) best = Math.max(best, instances[o + 1] + turned(q, lx, h, lz)[1]);
    }
    return best;
  };
  return {
    topAt,
    push(x, z, radius, feet, step = 0.4) {
      for (let t = 0; t < 12; t++) {
        let ax = 0, az = 0;
        for (let k = 0; k < 12; k++) {
          const c = Math.cos((k / 12) * 2 * Math.PI), s = Math.sin((k / 12) * 2 * Math.PI);
          for (const r of [radius, radius * 0.5]) if (topAt(x + c * r, z + s * r) > feet + step) { ax -= c; az -= s; }
        }
        if (ax === 0 && az === 0) break;
        const l = Math.hypot(ax, az);
        // (Shut in evenly from all sides: any way out will do.)
        if (l < 1e-3) { x += radius * 0.5; continue; }
        x += (ax / l) * radius * 0.25;
        z += (az / l) * radius * 0.25;
      }
      return [x, z];
    },
  };
}
