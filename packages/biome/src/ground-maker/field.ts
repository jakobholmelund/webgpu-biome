// A square of ground in the making: how high it is at each point, and what lies on top there. Its right edge meets its
// left one and its top its bottom, for everything is laid by wrapped steps, so it tiles without a seam to hide.
// Plain arithmetic: it runs in a page, in a worker and in Node, and one seed gives one ground, to the bit.

/** What a point of the ground is, for masks and for a host that wants to know what is walked on. */
export const GROUND_KINDS = ["soil", "stone", "leaf", "needle", "wood", "moss", "fruit", "grass", "shell", "sand", "snow", "water"] as const;
export type GroundKind = (typeof GROUND_KINDS)[number];

export interface GroundField {
  /** Points a side. */
  readonly n: number;
  /** How wide it is (m). */
  readonly size: number;
  /** How high each point lies (m). */
  readonly height: Float32Array;
  /** Its colour (linear), three numbers a point, with no light in it. */
  readonly color: Float32Array;
  readonly rough: Float32Array;
  /** The lean of what is too fine for the height: a leaf's veins, a stone's grain (x, y a point). */
  readonly lean: Float32Array;
  /** What it is, in the order of `GROUND_KINDS`. */
  readonly kind: Uint8Array;
}

export function makeField(n: number, size: number): GroundField {
  const p = n * n;
  return { n, size, height: new Float32Array(p), color: new Float32Array(p * 3), rough: new Float32Array(p).fill(0.9), lean: new Float32Array(p * 2), kind: new Uint8Array(p) };
}

export interface Random {
  (): number;
  /**
   * Starts it over, each `i` at a place of its own. So the hundredth leaf falls where it falls however many tries the
   * ninety-ninth took: a small ground is the large one's likeness, and asking for more leaves moves none that lie there.
   */
  again(i: number): void;
}
/** The same numbers for the same seed, everywhere. */
export function randomFrom(seed: number): Random {
  const first = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  let a = first;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, { again(i: number) { let h = Math.imul(i + 1, 0x85ebca6b) ^ first; h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); a = (h ^ (h >>> 16)) >>> 0; } });
}

const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const wrap = (i: number, n: number): number => { const r = i % n; return r < 0 ? r + n : r; };
const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth noise, -1 to 1, that comes round again after `period` cells. */
export function noiseAt(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const corner = (cx: number, cy: number): number => {
    const a = hash(wrap(ix + cx, period), wrap(iy + cy, period), seed) * Math.PI * 2;
    return Math.cos(a) * (fx - cx) + Math.sin(a) * (fy - cy);
  };
  const u = ease(fx), v = ease(fy);
  const a = corner(0, 0), b = corner(1, 0), c = corner(0, 1), d = corner(1, 1);
  return 1.5 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
}

const SPECK = 256, SPECK_CELLS = 32;
let specks: Float32Array | null = null;
/** Smooth noise again, about -1 to 1, off a table: for what is asked millions of times and need not wrap with the ground. */
export function speckAt(x: number, y: number): number {
  if (!specks) { specks = new Float32Array(SPECK * SPECK); for (let v = 0; v < SPECK; v++) for (let u = 0; u < SPECK; u++) specks[v * SPECK + u] = noiseAt((u * SPECK_CELLS) / SPECK, (v * SPECK_CELLS) / SPECK, SPECK_CELLS, 4711); }
  const fx = x * (SPECK / SPECK_CELLS), fy = y * (SPECK / SPECK_CELLS), ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, x0 = ix & (SPECK - 1), x1 = (ix + 1) & (SPECK - 1), a = (iy & (SPECK - 1)) * SPECK, b = ((iy + 1) & (SPECK - 1)) * SPECK;
  const p = specks[a + x0], q = specks[b + x0], top = p + (specks[a + x1] - p) * tx;
  return top + (q + (specks[b + x1] - q) * tx - top) * ty;
}

/** `octaves` of it over the whole square, from `cells` across: about -1 to 1. */
export function noiseField(n: number, cells: number, octaves: number, seed: number, fall = 0.5): Float32Array {
  const out = new Float32Array(n * n);
  let size = 1, sum = 0, c = Math.max(1, Math.round(cells));
  for (let o = 0; o < octaves; o++) {
    const step = c / n;
    if (step > 0.5) break;
    // (A coarse octave is worked out on fewer points and drawn between them.)
    const m = Math.min(n, Math.max(16, c * 6));
    if (m < n) { const coarse = new Float32Array(m * m); addNoise(coarse, m, c, 1, seed + o * 17); addSmoothly(out, n, coarse, m, size); }
    else addNoise(out, n, c, size, seed + o * 17);
    sum += size * size; size *= fall; c *= 2;
  }
  const k = 0.75 / Math.sqrt(Math.max(1e-6, sum));
  for (let i = 0; i < out.length; i++) out[i] *= k / 0.75;
  return out;
}

/** Adds `noiseAt` over a whole square, `cells` across: each corner's lean is worked out once. */
function addNoise(to: Float32Array, n: number, cells: number, k: number, seed: number): void {
  const gx = new Float32Array(cells * cells), gy = new Float32Array(cells * cells), left = new Int32Array(n), right = new Int32Array(n), fx = new Float32Array(n), ux = new Float32Array(n);
  for (let y = 0, i = 0; y < cells; y++) for (let x = 0; x < cells; x++, i++) { const a = hash(x, y, seed) * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  for (let x = 0; x < n; x++) { const p = (x * cells) / n, i = Math.floor(p); left[x] = i % cells; right[x] = (i + 1) % cells; fx[x] = p - i; ux[x] = ease(p - i); }
  for (let y = 0, o = 0; y < n; y++) {
    const r0 = left[y] * cells, r1 = right[y] * cells, f = fx[y], v = ux[y];
    for (let x = 0; x < n; x++, o++) {
      const l = left[x], r = right[x], e = fx[x], u = ux[x], a = gx[r0 + l] * e + gy[r0 + l] * f, b = gx[r0 + r] * (e - 1) + gy[r0 + r] * f, c = gx[r1 + l] * e + gy[r1 + l] * (f - 1), d = gx[r1 + r] * (e - 1) + gy[r1 + r] * (f - 1);
      to[o] += 1.5 * k * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
    }
  }
}

/** Adds a coarser wrapped square to a finer one, `k` times, drawn smoothly between its points. */
function addSmoothly(to: Float32Array, n: number, from: Float32Array, m: number, k: number): void {
  const at = new Int32Array(n * 4), by = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = (i * m) / n, b = Math.floor(p), t = p - b;
    for (let q = 0; q < 4; q++) at[i * 4 + q] = wrap(b - 1 + q, m);
    by[i * 4] = ((-t + 2) * t - 1) * t * 0.5; by[i * 4 + 1] = ((3 * t - 5) * t * t + 2) * 0.5; by[i * 4 + 2] = ((-3 * t + 4) * t + 1) * t * 0.5; by[i * 4 + 3] = (t - 1) * t * t * 0.5;
  }
  const rows = new Float32Array(m * n);
  for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) {
    let s = 0;
    for (let q = 0; q < 4; q++) s += from[y * m + at[x * 4 + q]] * by[x * 4 + q];
    rows[y * n + x] = s;
  }
  for (let y = 0; y < n; y++) for (let q = 0; q < 4; q++) {
    const row = at[y * 4 + q] * n, w = by[y * 4 + q] * k, o = y * n;
    for (let x = 0; x < n; x++) to[o + x] += rows[row + x] * w;
  }
}

/** A wrapped square made soft over `radius` points. */
export function softened(from: Float32Array, n: number, radius: number, passes = 2): Float32Array {
  const r = Math.max(0, Math.round(radius));
  const a = Float32Array.from(from);
  if (!r) return a;
  const b = new Float32Array(n * n), k = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < n; y++) {
      const o = y * n;
      let s = 0;
      for (let q = -r; q <= r; q++) s += a[o + wrap(q, n)];
      for (let x = 0; x < n; x++) { b[o + x] = s * k; s += a[o + wrap(x + r + 1, n)] - a[o + wrap(x - r, n)]; }
    }
    const sum = new Float64Array(n);
    for (let q = -r; q <= r; q++) { const o = wrap(q, n) * n; for (let x = 0; x < n; x++) sum[x] += b[o + x]; }
    for (let y = 0; y < n; y++) {
      const o = y * n, add = wrap(y + r + 1, n) * n, drop = wrap(y - r, n) * n;
      for (let x = 0; x < n; x++) { a[o + x] = sum[x] * k; sum[x] += b[add + x] - b[drop + x]; }
    }
  }
  return a;
}

/** The value a share `q` of them lies under. */
export function quantileOf(values: Float32Array, q: number, step = 7): number {
  const some = new Float32Array(Math.ceil(values.length / step));
  for (let i = 0; i < some.length; i++) some[i] = values[i * step];
  some.sort();
  return some[Math.min(some.length - 1, Math.max(0, Math.floor(q * some.length)))];
}

export const wrapped = wrap;
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const toLinear = (s: number): number => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
export const toSrgb = (l: number): number => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
export type Rgb = readonly [number, number, number];
/** A colour as it is written on the web, as the light it gives back. */
export const linearOf = (hex: string): Rgb => { const v = Number.parseInt(hex.slice(1), 16); return [toLinear((v >> 16) / 255), toLinear(((v >> 8) & 255) / 255), toLinear((v & 255) / 255)]; };
