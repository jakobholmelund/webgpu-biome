// A ground from a person's own photograph: held straight down over a path, a beach, a car park. Its edges are laid over
// each other and cut along the line where they differ least, so that it tiles; the light and shade that lie across it are
// taken out; and how high each point lies is judged from the light, as the eye does it: what is lighter than what is round
// it stands up. That is a guess, and the one part of this that is: for a true height, make the ground from a recipe.

import { GROUND_KINDS, clamp01, makeField, softened, toLinear, type GroundKind } from "./field.ts";
import type { GroundPicture } from "./cuts.ts";
import { finishGround, type GroundScan } from "./finish.ts";

export interface PhotoOptions {
  /** How wide the photographed square is (m). The one thing no picture tells: lay a shoe in it. (1.2) */
  size?: number;
  /** Points a side of the finished ground (1024). */
  points?: number;
  /** How far slow changes of light and colour over it are evened out: 0 as it is, 1 altogether (0.65). */
  even?: number;
  /** How far its highest stands over its lowest (m). (0.012) */
  deep?: number;
  /** How rough its lows and its heights are: 1 dull, 0 a mirror. */
  rough?: readonly [number, number];
  /** How much of its colour it keeps (1). */
  colour?: number;
  as?: GroundKind;
}

/** The middle square of a picture as `n` by `n` points of linear colour. */
function squareOf({ width, height, data }: GroundPicture, n: number): Float32Array {
  const side = Math.min(width, height), x0 = (width - side) / 2, y0 = (height - side) / 2, step = side / n, out = new Float32Array(n * n * 3), table = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    // (Shrinking, the mean of what each point covers; growing, between the four round it.)
    const o = (y * n + x) * 3, cx = x0 + (x + 0.5) * step - 0.5, cy = y0 + (y + 0.5) * step - 0.5;
    if (step > 1.2) {
      const a = Math.max(0, Math.round(cx - step / 2 + 0.5)), b = Math.min(width - 1, Math.max(a, Math.round(cx + step / 2 - 0.5))), c = Math.max(0, Math.round(cy - step / 2 + 0.5)), d = Math.min(height - 1, Math.max(c, Math.round(cy + step / 2 - 0.5))), k = 1 / ((b - a + 1) * (d - c + 1));
      for (let v = c; v <= d; v++) for (let u = a; u <= b; u++) for (let q = 0; q < 3; q++) out[o + q] += table[data[(v * width + u) * 4 + q]] * k;
    } else {
      const ix = Math.floor(cx), iy = Math.floor(cy), tx = cx - ix, ty = cy - iy;
      for (let e = 0; e < 4; e++) { const u = Math.min(width - 1, Math.max(0, ix + (e & 1))), v = Math.min(height - 1, Math.max(0, iy + (e >> 1))), k = (e & 1 ? tx : 1 - tx) * (e >> 1 ? ty : 1 - ty); for (let q = 0; q < 3; q++) out[o + q] += table[data[(v * width + u) * 4 + q]] * k; }
    }
  }
  return out;
}

/** The way from one end of a band to the other along which two pictures differ least. `cost[t * span + k]`; `round`: it ends where it began. */
function leastPath(cost: Float32Array, long: number, span: number, round: boolean): Int32Array {
  let best = new Int32Array(long), least = Infinity;
  const sum = new Float32Array(long * span), from = new Int16Array(long * span);
  for (let start = round ? 0 : -1; start < (round ? span : 0); start += round ? 3 : 1) {
    for (let k = 0; k < span; k++) sum[k] = start < 0 || k === start ? cost[k] : Infinity;
    for (let t = 1; t < long; t++) for (let k = 0; k < span; k++) {
      const row = (t - 1) * span;
      let b = k, v = sum[row + k];
      if (k > 0 && sum[row + k - 1] < v) { v = sum[row + k - 1]; b = k - 1; }
      if (k < span - 1 && sum[row + k + 1] < v) { v = sum[row + k + 1]; b = k + 1; }
      sum[t * span + k] = v + cost[t * span + k]; from[t * span + k] = b;
    }
    let end = -1, total = Infinity;
    for (let k = 0; k < span; k++) if (start < 0 || Math.abs(k - start) <= 1) { const v = sum[(long - 1) * span + k]; if (v < total) { total = v; end = k; } }
    if (end < 0 || total >= least) continue;
    least = total;
    best = new Int32Array(long);
    for (let t = long - 1, k = end; t >= 0; t--) { best[t] = k; k = from[t * span + k]; }
  }
  return best;
}

/** A square of `n + over` points a side made one of `n` that wraps (Efros and Freeman's least cut, once each way). */
function wrappedSquare(src: Float32Array, n: number, over: number): Float32Array {
  const M = n + over, SOFT = 2, edge = SOFT + 1, span = over - 2 * edge, mix = (d: number) => { const t = clamp01((d + SOFT) / (2 * SOFT)); return t * t * (3 - 2 * t); };
  const across = new Float32Array(M * span), wide = new Float32Array(n * M * 3), apart = (from: Float32Array, a: number, b: number) => { let d = 0; for (let c = 0; c < 3; c++) { const e = Math.cbrt(from[a * 3 + c]) - Math.cbrt(from[b * 3 + c]); d += e * e; } return d; };
  for (let y = 0; y < M; y++) for (let k = 0; k < span; k++) across[y * span + k] = apart(src, y * M + k + edge, y * M + k + edge + n);
  const one = leastPath(across, M, span, false);
  for (let y = 0; y < M; y++) for (let x = 0; x < n; x++) { const w = x < over ? mix(x - one[y] - edge) : 1, o = (y * n + x) * 3, a = (y * M + x) * 3, b = a + n * 3; for (let c = 0; c < 3; c++) wide[o + c] = w < 1 ? src[a + c] * w + src[b + c] * (1 - w) : src[a + c]; }
  const down = new Float32Array(n * span), out = new Float32Array(n * n * 3);
  for (let x = 0; x < n; x++) for (let k = 0; k < span; k++) down[x * span + k] = apart(wide, (k + edge) * n + x, (k + edge + n) * n + x);
  const two = leastPath(down, n, span, true);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const w = y < over ? mix(y - two[x] - edge) : 1, o = (y * n + x) * 3, b = o + n * n * 3; for (let c = 0; c < 3; c++) out[o + c] = w < 1 ? wide[o + c] * w + wide[b + c] * (1 - w) : wide[o + c]; }
  return out;
}

/** A ground, ready to tile, from one photograph of it taken from straight above. In a page, let a `GroundMaker` do it (`fromPhoto`). */
export function groundFromPhoto(photo: GroundPicture, { size = 1.2, points: n = 1024, even = 0.65, deep = 0.012, rough = [0.95, 0.78], colour = 1, as = "soil" }: PhotoOptions = {}): GroundScan {
  if (Math.min(photo.width, photo.height) < 64) throw new Error(`ground: a photograph of ${photo.width} by ${photo.height} is too small`);
  const over = Math.max(12, Math.round(n * 0.14)), rgb = wrappedSquare(squareOf(photo, n + over), n, over), field = makeField(n, size), light = new Float32Array(n * n), k = n / 1024;
  // (Each of its colours by itself: a shadow is not only darker, it is bluer.)
  for (let c = 0; even > 0 && c < 3; c++) {
    const one = new Float32Array(n * n);
    let mean = 0;
    for (let i = 0; i < n * n; i++) mean += one[i] = rgb[i * 3 + c];
    mean /= n * n;
    const wide = softened(one, n, 72 * k, 3);
    for (let i = 0; i < n * n; i++) rgb[i * 3 + c] *= Math.min(2.2, Math.max(0.45, (mean / Math.max(0.004, wide[i])) ** even));
  }
  for (let i = 0; i < n * n; i++) {
    light[i] = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
    for (let c = 0; c < 3; c++) field.color[i * 3 + c] = Math.max(0, light[i] + (rgb[i * 3 + c] - light[i]) * colour);
  }
  // What is light lies on what is dark (even light reaches a gap last), each against its own surroundings.
  const near = softened(light, n, 1 * k, 1), hand = softened(light, n, 14 * k, 2), high = new Float32Array(n * n), sorted = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) high[i] = sorted[i] = Math.cbrt(near[i]) - 0.55 * Math.cbrt(hand[i]);
  sorted.sort();
  const lo = sorted[Math.floor(n * n * 0.01)], hi = Math.max(lo + 1e-4, sorted[Math.floor(n * n * 0.99)]);
  for (let i = 0; i < n * n; i++) high[i] = clamp01((high[i] - lo) / (hi - lo));
  const soft = softened(high, n, 2 * k, 2), broad = softened(high, n, 10 * k, 2), what = GROUND_KINDS.indexOf(as);
  for (let i = 0; i < n * n; i++) {
    const h = high[i] * 0.3 + soft[i] * 0.4 + broad[i] * 0.3;
    field.height[i] = h * deep; field.rough[i] = rough[0] + (rough[1] - rough[0]) * h; field.kind[i] = what;
  }
  return finishGround(field, { halve: false });
}
