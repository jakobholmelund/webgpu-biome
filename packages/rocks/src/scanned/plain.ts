// A scanned rock or log as plain triangles and pictures, for a file or for another renderer: what `engine.ts` lays on it
// from dot to dot (its grain, moss and lichen) is laid on here once, into pictures of its own.

import { COVER } from "./catalogue.ts";
import { type ScannedMesh, loadScannedMesh } from "./mesh.ts";
import { readScannedPicture } from "./pictures.ts";
import type { ScannedAsset } from "./types.ts";

export interface PlainRockOptions {
  /** How mossy: 0 bare (as it was scanned, moss of its own included), 1 as in a damp wood, 2 smothered (0.6). Times how gladly moss takes to it. */
  moss?: number;
  /** Lichen on what is dry and open, 0..1.5 (0.4). */
  lichen?: number;
  /** Where its moss and lichen grow: any number (1). */
  seed?: number;
  /** Times its own size (1). */
  size?: number;
  /** The longer side of its pictures, a power of two (1024). At 2048 its grain shows from a step away. */
  texture?: number;
}

/** A rock at one distance: metres, y up, the ground line at 0; triangles run counter-clockwise seen from outside. */
export interface PlainRockLevel {
  position: Float32Array;
  normal: Float32Array;
  /** Toward the picture's right, and which hand its up is on (glTF's `TANGENT`). */
  tangent: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
}
export interface PlainRockPicture { width: number; height: number; data: Uint8Array }
export interface PlainRock {
  /** Nearest first. */
  levels: PlainRockLevel[];
  /** sRGB, no light in it. */
  color: PlainRockPicture;
  /** y up the picture, as glTF has it. */
  normal: PlainRockPicture;
  /** Occlusion in red, roughness in green. */
  surface: PlainRockPicture;
  credit: string;
}

/** Pixels of a picture `size` dots a side, four bytes each. */
export type ReadPicture = (url: string, size: number) => Promise<ArrayLike<number>>;
export interface PlainRockSource { mesh?: ScannedMesh; read?: ReadPicture }

type V3 = [number, number, number];
const fract = (x: number) => x - Math.floor(x), clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)), mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const unit = (x: number, y: number, z: number): V3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** The shader's own noise (`engine.ts`), so that moss takes the same places. */
const hash = (x: number, y: number, z: number): number => { const a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(z * 0.1031), d = a * (c + 31.32) + b * (b + 31.32) + c * (a + 31.32); return fract((a + d + b + d) * (c + d)); };
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), w = h * h * (3 - 2 * h);
  return mix(mix(mix(hash(i, j, k), hash(i + 1, j, k), u), mix(hash(i, j + 1, k), hash(i + 1, j + 1, k), u), v), mix(mix(hash(i, j, k + 1), hash(i + 1, j, k + 1), u), mix(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), u), v), w);
}

/** How ready a place is for moss, over 0 where it grows (`mossAt` in `engine.ts`): where the host wants none there is none. */
function mossAt(x: number, y: number, z: number, up: number, open: number, seed: number, wanted: number, wood: number, host: number): number {
  const a = x + seed * 37.1, b = y + seed * 11.7, c = z + seed * 23.3;
  return up * 0.72 + (1 - open) * 0.45 + (noise(a * 1.55, b * 1.55, c * 1.55) * 0.62 + noise(a * 4.7, b * 4.7, c * 4.7) * 0.38 - 0.5) * 1.5 + wanted * 0.95 - 1.47 + wood * 0.12 - (1 - smooth(0, 0.05, host)) * 0.8;
}

/** A tile's own two ways on what faces one of thirteen ways: across, and up it. */
type Way = readonly [V3, V3];
const WAYS = new Map<number, Way>();
function wayOf(x: number, y: number, z: number): Way {
  const key = x * 9 + y * 3 + z;
  let way = WAYS.get(key);
  if (!way) {
    const v = unit(x, y, z), across: V3 = x || z ? unit(z, 0, -x) : [1, 0, 0];
    WAYS.set(key, (way = [across, [v[1] * across[2] - v[2] * across[1], v[2] * across[0] - v[0] * across[2], v[0] * across[1] - v[1] * across[0]]]));
  }
  return way;
}
/** The two of a cube's sides, edges and corners that a place faces most, and the first one's share: the shader's own rule (`engine.ts`). */
export function twoWays(N: V3): [Way, Way, number] {
  const hand = N.map((x) => (x >= 0 ? 1 : -1)), side = N.map(Math.abs), m = side[0] > side[1] && side[0] > side[2] ? 0 : side[1] > side[2] ? 1 : 2, l = side[0] <= side[1] && side[0] <= side[2] ? 0 : side[1] <= side[2] ? 1 : 2;
  const a = side[m], c = side[l], b = side[0] + side[1] + side[2] - a - c, squarely = [a, (a + b) * Math.SQRT1_2, (a + b + c) / Math.sqrt(3)], best = [0, 1, 2].sort((i, j) => squarely[j] - squarely[i] || i - j);
  const third = Math.max(squarely[best[2]], (a + c) * Math.SQRT1_2, (a + b - c) / Math.sqrt(3), b), w1 = Math.max(0, squarely[best[0]] - third) ** 2 + 1e-7, w2 = Math.max(0, squarely[best[1]] - third) ** 2;
  const way = (i: number) => wayOf(...([0, 1, 2].map((k) => (i === 2 || (i === 1 ? k !== l : k === m) ? hand[k] : 0)) as V3));
  return [way(best[0]), way(best[1]), w1 / (w1 + w2)];
}

/** A tile that repeats, at each of its smaller sizes; read between dots. */
class Tile {
  readonly sizes: { n: number; d: Uint8Array }[] = [];
  constructor(rgb: ArrayLike<number>, a: ArrayLike<number>, n: number) {
    let d = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) { for (let k = 0; k < 3; k++) d[i * 4 + k] = rgb[i * 4 + k]; d[i * 4 + 3] = a[i * 4]; }
    this.sizes.push({ n, d });
    while (n > 4) {
      const m = n / 2, e = new Uint8Array(m * m * 4);
      for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < 4; k++) e[(y * m + x) * 4 + k] = (d[(y * 2 * n + x * 2) * 4 + k] + d[(y * 2 * n + x * 2 + 1) * 4 + k] + d[((y * 2 + 1) * n + x * 2) * 4 + k] + d[((y * 2 + 1) * n + x * 2 + 1) * 4 + k] + 2) >> 2;
      this.sizes.push({ n: m, d: e });
      n = m; d = e;
    }
  }
  /** `step`: how many tiles one dot of the picture being made covers. */
  at(u: number, v: number, step: number, share: number, out: Float64Array): void {
    const { n, d } = this.sizes[Math.min(this.sizes.length - 1, Math.max(0, Math.round(Math.log2(Math.max(1e-6, step * this.sizes[0].n)))))];
    const x = fract(u) * n - 0.5, y = fract(v) * n - 0.5, i = Math.floor(x), j = Math.floor(y), p = x - i, q = y - j, a = ((i % n) + n) % n, b = ((j % n) + n) % n, c = (a + 1) % n, e = (b + 1) % n;
    for (let k = 0; k < 4; k++) out[k] += (share / 255) * ((d[(b * n + a) * 4 + k] * (1 - p) + d[(b * n + c) * 4 + k] * p) * (1 - q) + (d[(e * n + a) * 4 + k] * (1 - p) + d[(e * n + c) * 4 + k] * p) * q);
  }
}

const TILE = 1024;
let tiles: { read: ReadPicture; all: Promise<Tile[]> } | null = null;
function coverTiles(read: ReadPicture): Promise<Tile[]> {
  if (tiles?.read !== read) {
    tiles = { read, all: Promise.all(COVER.layers.map(async ([rgb, a]) => { const [c, b] = await Promise.all([read(rgb, TILE), read(a, TILE)]); return new Tile(c, b, TILE); })) };
    tiles.all.catch(() => { tiles = null; });
  }
  return tiles.all;
}

/** Each corner's tangent, square to its normal, and the hand of the picture's up. */
function tangentsOf(position: Float32Array, normal: Float32Array, uv: Float32Array, index: Uint32Array): Float32Array {
  const n = position.length / 3, along = new Float64Array(n * 3), up = new Float64Array(n * 3), out = new Float32Array(n * 4);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]], e = [0, 1, 2].map((k) => position[b * 3 + k] - position[a * 3 + k]), f = [0, 1, 2].map((k) => position[c * 3 + k] - position[a * 3 + k]);
    const u1 = uv[b * 2] - uv[a * 2], v1 = uv[b * 2 + 1] - uv[a * 2 + 1], u2 = uv[c * 2] - uv[a * 2], v2 = uv[c * 2 + 1] - uv[a * 2 + 1], det = u1 * v2 - u2 * v1;
    if (Math.abs(det) < 1e-14) continue;
    // (By the triangle's own size, not its share of the picture.)
    const s = Math.sign(det);
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) { along[i * 3 + k] += s * (e[k] * v2 - f[k] * v1); up[i * 3 + k] -= s * (f[k] * u1 - e[k] * u2); }
  }
  for (let i = 0; i < n; i++) {
    const N = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], A = [along[i * 3], along[i * 3 + 1], along[i * 3 + 2]], d = N[0] * A[0] + N[1] * A[1] + N[2] * A[2];
    let T = unit(A[0] - N[0] * d, A[1] - N[1] * d, A[2] - N[2] * d);
    if (!(Math.hypot(...T) > 0.5)) T = Math.abs(N[0]) < 0.8 ? unit(1 - N[0] * N[0], -N[0] * N[1], -N[0] * N[2]) : unit(-N[2] * N[0], -N[2] * N[1], 1 - N[2] * N[2]);
    const B = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]];
    out.set([...T, B[0] * up[i * 3] + B[1] * up[i * 3 + 1] + B[2] * up[i * 3 + 2] < 0 ? -1 : 1], i * 4);
  }
  return out;
}

const byte = (l: number) => Math.round(255 * clamp(l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055, 0, 1));

/** `asset` at each of its distances, with the pictures it wears. In a page or a worker as it stands; elsewhere give it `source`. */
export async function plainRock(asset: ScannedAsset, { moss = 0.6, lichen = 0.4, seed = 1, size = 1, texture = 1024 }: PlainRockOptions = {}, source: PlainRockSource = {}): Promise<PlainRock> {
  const read = source.read ?? readScannedPicture, S = 1024;
  const [mesh, colour, bumps, more, cover] = await Promise.all([source.mesh ?? loadScannedMesh(asset), read(asset.sheet.colour, S), read(asset.sheet.normal, S), read(asset.sheet.more, S), coverTiles(read)]);
  const wood = asset.stuff === "wood" ? 1 : 0, gritty = asset.grain ?? 1, shine = asset.shine ?? 0, wanted = clamp(moss * asset.moss, 0, 2), [MOSS, LICHEN, , GRAIN] = cover;

  // Its own part of the sheet, which it may share with other things.
  let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
  for (let i = 0; i < mesh.map.length; i += 2) { const u = mesh.map[i] / 65535, v = mesh.map[i + 1] / 65535; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const rim = 6 / S, wide = Math.min(1, u1 + rim) - (u0 = Math.max(0, u0 - rim)), tall = Math.min(1, v1 + rim) - (v0 = Math.max(0, v0 - rim));
  const pow2 = (x: number) => 2 ** Math.round(Math.log2(Math.max(32, x))), W = wide >= tall ? pow2(texture) : pow2((texture * wide) / tall), H = tall > wide ? pow2(texture) : pow2((texture * tall) / wide);

  const place = (i: number, k: number) => Math.max(-1, mesh.place[i * 4 + k] / 32767) * asset.size;
  const levels = mesh.levels.map((l, no): PlainRockLevel => {
    const n = asset.levels[no].vertices, position = new Float32Array(n * 3), normal = new Float32Array(n * 3), uv = new Float32Array(n * 2), index = Uint32Array.from(mesh.index.subarray(l.firstCorner, l.firstCorner + l.corners));
    for (let i = 0; i < n; i++) {
      const v = l.firstVertex + i, N = unit(mesh.normal[v * 4], mesh.normal[v * 4 + 1], mesh.normal[v * 4 + 2]), P = [0, 1, 2].map((k) => place(v, k));
      // (Moss stands a finger off the stone, in the outline too.)
      const off = smooth(0, 0.4, mossAt(P[0], P[1], P[2], N[1], mesh.place[v * 4 + 3] / 32767, seed, wanted, wood, moss)) * 0.016 * smooth(0.1, 0.5, asset.bounds.radius) * (moss > 0 ? 1 : 0);
      for (let k = 0; k < 3; k++) { position[i * 3 + k] = (P[k] + N[k] * off) * size; normal[i * 3 + k] = N[k]; }
      uv[i * 2] = (mesh.map[v * 2] / 65535 - u0) / wide; uv[i * 2 + 1] = (mesh.map[v * 2 + 1] / 65535 - v0) / tall;
    }
    // (Seen from outside, whichever way round the scan has them.)
    let turned = 0;
    for (let t = 0; t < index.length; t += 3) { const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3], e = [0, 1, 2].map((k) => position[b + k] - position[a + k]), f = [0, 1, 2].map((k) => position[c + k] - position[a + k]); turned += Math.sign((e[1] * f[2] - e[2] * f[1]) * normal[a] + (e[2] * f[0] - e[0] * f[2]) * normal[a + 1] + (e[0] * f[1] - e[1] * f[0]) * normal[a + 2]); }
    if (turned < 0) for (let t = 0; t < index.length; t += 3) { const b = index[t + 1]; index[t + 1] = index[t + 2]; index[t + 2] = b; }
    return { position, normal, tangent: tangentsOf(position, normal, uv, index), uv, index };
  });

  // ---- Its pictures: each dot knows the place on the stone it lies on. ----
  const color: PlainRockPicture = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) }, normal: PlainRockPicture = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) }, surface: PlainRockPicture = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
  const done = new Uint8Array(W * H), L = levels[0], first = mesh.levels[0].firstVertex, spot = new Float64Array(12), g = new Float64Array(4), gg = new Float64Array(4), cr = new Float64Array(4), pad = new Float64Array(4), pad2 = new Float64Array(4);
  const from = (d: ArrayLike<number>, u: number, v: number, to: number, n: number) => {
    const x = clamp(u * S - 0.5, 0, S - 1), y = clamp(v * S - 0.5, 0, S - 1), i = Math.floor(x), j = Math.floor(y), p = x - i, q = y - j, i1 = Math.min(S - 1, i + 1), j1 = Math.min(S - 1, j + 1);
    for (let k = 0; k < n; k++) spot[to + k] = ((d[(j * S + i) * 4 + k] * (1 - p) + d[(j * S + i1) * 4 + k] * p) * (1 - q) + (d[(j1 * S + i) * 4 + k] * (1 - p) + d[(j1 * S + i1) * 4 + k] * p) * q) / 255;
  };
  const M = COVER.moss;

  /** One dot: where it lies, the way the stone faces there, the picture's own axes there, how many metres it covers. */
  const paint = (o: number, u: number, v: number, x: number, y: number, z: number, N: V3, T: V3, hand: number, metres: number) => {
    from(colour, u0 + u * wide, v0 + v * tall, 0, 3); from(bumps, u0 + u * wide, v0 + v * tall, 3, 3); from(more, u0 + u * wide, v0 + v * tall, 6, 2);
    const open = spot[6], wore = spot[7], n = unit(spot[3] * 2 - 1, spot[4] * 2 - 1, spot[5] * 2 - 1);
    // Two layings of a tile, from the two ways of thirteen the stone faces most (as `engine.ts` lays them).
    const [A, B, one] = twoWays(N);
    const slow = noise(x * 1.9 + seed * 61, y * 1.9 + seed * 61, z * 1.9 + seed * 61), spread = slow * 0.65 + noise(x * 6.1 + seed * 17, y * 6.1 + seed * 17, z * 6.1 + seed * 17) * 0.35;
    const flat = ([u, v]: Way): [number, number] => [x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]];
    const lay = (tile: Tile, wideOf: number, shift: number, a: Float64Array, b: Float64Array, all: Float64Array | null) => {
      const k = 1 / wideOf, ox = seed * (5.3 + shift) + slow * 0.05 * k, oy = seed * (3.1 + shift) + shift - slow * 0.04 * k, p = flat(A), q = flat(B);
      a.fill(0); b.fill(0);
      tile.at(p[0] * k + ox, p[1] * k + oy, metres * k, 1, a);
      if (one < 0.999) tile.at(q[0] * k + ox, q[1] * k + oy, metres * k, 1, b); else b.set(a);
      if (all) for (let i = 0; i < 4; i++) all[i] = mix(b[i], a[i], one);
    };
    /** A tile's relief as a push on the normal. */
    const push = (a: Float64Array, b: Float64Array, much: number) => {
      for (const [[u, v], t, share] of [[A, a, one], [B, b, 1 - one]] as const) {
        const p = (t[2] * 2 - 1) * share * much, q = (1 - t[3] * 2) * share * much;
        for (let k = 0; k < 3; k++) n[k] += u[k] * p + v[k] * q;
      }
    };
    const all = new Float64Array(4), c = [0, 1, 2].map((k) => Math.max(0.002, spot[k]) ** 2.2 * (wood ? [1, 0.98, 0.95] : [1.17, 1.09, 0.96])[k]);
    // Its grain, as far as a dot of this size can show it.
    if (gritty > 0) {
      lay(GRAIN, 0.34, 0, g, gg, all); const fine = mix(1, all[0] * all[0] * 2.5, (wood ? 0.4 : 0.95) * gritty);
      push(g, gg, (wood ? 0.26 : 0.62) * gritty);
      lay(GRAIN, 1.21, 3, g, gg, all); const broad = mix(1, all[0] * all[0] * 2.5, wood ? 0 : 0.7 * gritty);
      if (!wood) push(g, gg, 0.6 * gritty);
      for (let k = 0; k < 3; k++) c[k] *= fine * broad;
    }
    const nn = unit(n[0], n[1], n[2]);
    // Lichen, on what is dry and open.
    let crust = 0;
    if (lichen > 0) {
      lay(LICHEN, 0.62, 1, g, gg, cr);
      const dry = smooth(-0.35, 0.35, N[1]) * smooth(0.35, 0.8, open) * smooth(0.05, 0.4, y), want = clamp(lichen, 0, 1.5);
      crust = smooth(0.35, 0.65, cr[3] * smooth(0.72 - want * 0.3, 0.84 - want * 0.3, spread)) * dry * clamp(want * 3, 0, 1) * (wood ? 0.55 : 0.92) * (1 - smooth(0.5, 0.85, shine));
      for (let k = 0; k < 3; k++) c[k] = mix(c[k], Math.max(0.002, cr[k]) ** 2.2 * 0.62, crust);
    }
    // Moss: where the scan wore it first, then wherever it would come next.
    let green = 0, tuft = 0;
    const face: V3 = [...nn];
    if (moss > 0) {
      lay(MOSS, clamp(asset.bounds.top * 0.7, 0.17, 0.46), 2, pad, pad2, all);
      tuft = all[0];
      const ready = mossAt(x, y, z, mix(N[1], nn[1], 0.35), open, seed, wanted, wood, moss) + wore * smooth(0, 0.25, moss) * 0.9 + smooth(0.45, 0.05, y) * 0.16, thick = ready + (tuft - 0.5) * 0.3;
      green = smooth(0, 0.12, thick);
      const deep = smooth(0.02, 0.5, ready), patch = smooth(0.3, 0.68, spread), foot = 1 - smooth(-0.16, 0, thick) * (1 - green) * 0.45;
      const m = [0, 1, 2].map((k) => Math.max(0.004, M.base[k] + M.first[k] * all[0] + M.second[k] * all[1]) ** 2.2 * mix([1.02, 1.24, 0.78][k], [0.68, 1.12, 0.74][k], patch) * mix(0.86, 1.2, deep)), l = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
      for (let k = 0; k < 3; k++) c[k] = mix(c[k] * foot, mix(l, m[k], 0.88), green);
      if (green > 0) {
        n[0] = N[0] + nn[0] * 0.35; n[1] = N[1] + nn[1] * 0.35; n[2] = N[2] + nn[2] * 0.35;
        const t = unit(n[0], n[1], n[2]);
        n[0] = t[0]; n[1] = t[1]; n[2] = t[2];
        push(pad, pad2, 1);
        const f = unit(n[0], n[1], n[2]), s = unit(mix(nn[0], f[0], green), mix(nn[1], f[1], green), mix(nn[2], f[2], green));
        face[0] = s[0]; face[1] = s[1]; face[2] = s[2];
      }
    }
    // The way it faces, told in the picture's own axes.
    const Bx = (N[1] * T[2] - N[2] * T[1]) * hand, By = (N[2] * T[0] - N[0] * T[2]) * hand, Bz = (N[0] * T[1] - N[1] * T[0]) * hand;
    const out = unit(face[0] * T[0] + face[1] * T[1] + face[2] * T[2], face[0] * Bx + face[1] * By + face[2] * Bz, Math.max(0.12, face[0] * N[0] + face[1] * N[1] + face[2] * N[2]));
    for (let k = 0; k < 3; k++) { color.data[o * 4 + k] = byte(c[k]); normal.data[o * 4 + k] = Math.round(out[k] * 127.5 + 127.5); }
    surface.data[o * 4] = Math.round(255 * clamp(mix(open, 1, green * 0.35) * mix(1, tuft * 0.75 + 0.4, green), 0, 1));
    surface.data[o * 4 + 1] = Math.round(255 * mix(mix(wood ? 0.9 : 0.78, 0.3, shine), 0.95, Math.max(green, crust)));
    surface.data[o * 4 + 2] = 0;
  };

  for (let t = 0; t < L.index.length; t += 3) {
    const tri = [L.index[t], L.index[t + 1], L.index[t + 2]], X = tri.map((i) => L.uv[i * 2] * W), Y = tri.map((i) => L.uv[i * 2 + 1] * H), area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
    if (Math.abs(area) < 1e-9) continue;
    const P = tri.map((i) => [0, 1, 2].map((k) => place(first + i, k))), e = [0, 1, 2].map((k) => P[1][k] - P[0][k]), f = [0, 1, 2].map((k) => P[2][k] - P[0][k]);
    const metres = Math.sqrt(Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / Math.abs(area)), hand = L.tangent[tri[0] * 4 + 3];
    // (Half a dot past its edges, so that no crack stays between neighbours.)
    const slack = [0, 1, 2].map((k) => (0.72 * Math.hypot(X[(k + 1) % 3] - X[(k + 2) % 3], Y[(k + 1) % 3] - Y[(k + 2) % 3])) / Math.abs(area));
    for (let j = Math.max(0, Math.floor(Math.min(...Y) - 1)); j <= Math.min(H - 1, Math.ceil(Math.max(...Y) + 1)); j++) for (let i = Math.max(0, Math.floor(Math.min(...X) - 1)); i <= Math.min(W - 1, Math.ceil(Math.max(...X) + 1)); i++) {
      const px = i + 0.5, py = j + 0.5, b1 = ((px - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (py - Y[0])) / area, b2 = ((X[1] - X[0]) * (py - Y[0]) - (px - X[0]) * (Y[1] - Y[0])) / area, b0 = 1 - b1 - b2, o = j * W + i;
      const inside = b0 >= 0 && b1 >= 0 && b2 >= 0;
      if (done[o] === 2 || (done[o] && !inside) || b0 < -slack[0] || b1 < -slack[1] || b2 < -slack[2]) continue;
      done[o] = inside ? 2 : 1;
      const at = (d: Float32Array, n: number, k: number) => d[tri[0] * n + k] * b0 + d[tri[1] * n + k] * b1 + d[tri[2] * n + k] * b2, N = unit(at(L.normal, 3, 0), at(L.normal, 3, 1), at(L.normal, 3, 2));
      let T = [at(L.tangent, 4, 0), at(L.tangent, 4, 1), at(L.tangent, 4, 2)] as V3;
      const d = T[0] * N[0] + T[1] * N[1] + T[2] * N[2];
      T = unit(T[0] - N[0] * d, T[1] - N[1] * d, T[2] - N[2] * d);
      paint(o, px / W, py / H, P[0][0] * b0 + P[1][0] * b1 + P[2][0] * b2, P[0][1] * b0 + P[1][1] * b1 + P[2][1] * b2, P[0][2] * b0 + P[1][2] * b1 + P[2][2] * b2, N, T, hand, metres);
    }
  }
  // (Between its parts their edges run on, so that a smaller size of the picture mixes in nothing else.)
  let edge: number[] = [];
  for (let o = 0; o < W * H; o++) if (done[o]) { const x = o % W; if ((x && !done[o - 1]) || (x < W - 1 && !done[o + 1]) || (o >= W && !done[o - W]) || (o < W * (H - 1) && !done[o + W])) edge.push(o); }
  while (edge.length) {
    const next: number[] = [];
    for (const o of edge) for (const q of [o % W ? o - 1 : -1, o % W < W - 1 ? o + 1 : -1, o - W, o + W]) if (q >= 0 && q < W * H && !done[q]) { done[q] = 1; for (const p of [color, normal, surface]) p.data.copyWithin(q * 4, o * 4, o * 4 + 4); next.push(q); }
    edge = next;
  }
  return { levels, color, normal, surface, credit: asset.credit };
}
