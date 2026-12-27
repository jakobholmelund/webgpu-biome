// The things a ground is made of that have a photograph: leaves, moss, cones, bark, shells. Each is cut out of its sheet
// once, at every size it may be drawn, with how thick it is worked out from its outline.

import { clamp01, toLinear, type Rgb } from "./field.ts";

/** A picture as it comes off a canvas or out of a decoder: sRGB, not multiplied by its alpha, top row first. */
export interface GroundPicture { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

/** A wrapped picture of a rock's face. */
export interface GroundTile {
  n: number;
  /** Its colour (linear), and which way its grain leans. */
  rgb: Float32Array; lean: Float32Array;
  mean: Rgb; light: number;
}

/** A piece at one size. */
export interface CutLevel {
  w: number; h: number;
  /** Colour (linear) times cover, and cover. */
  rgba: Float32Array;
  /** Its fine relief: which way each point leans, times cover. */
  lean: Float32Array;
}
export interface GroundCut {
  /** From the sharpest down, each half the one before. */
  levels: CutLevel[];
  /** How wide it is for its length (its length runs up the picture). */
  wide: number;
  /** Its mean colour (linear), and how light that is. */
  mean: Rgb; light: number;
  /** A coarse map of how far in from its edge each point is, in widths of the piece: `depth[y * dw + x]`. */
  depth: Float32Array; dw: number; dh: number;
  /** The most of it: half the piece's thickness, if it is as thick as it is wide. */
  deepest: number;
  /** The same for each row up its length: for what is long and thin, as a twig. */
  along: Float32Array;
  /** Its relief is a normal map's, not guessed from its colour. */
  real: boolean;
  /** Where it begins and ends from side to side, for each row of `along`: two shares of its width a row. */
  sides: Float32Array;
}

const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Every piece in a sheet, cut out by its own outline, row by row from the top left. `across`: they lie left to right, not
 * up. What is smaller than `least` of the sheet (0.002) is a crumb and left out. `relief`: the sheet's normal map, if it
 * has one (y up the picture); without it, what is lighter is taken to stand higher.
 */
export function cutSheet(sheet: GroundPicture, { across = false, least = 0.002, relief }: { across?: boolean; least?: number; relief?: GroundPicture } = {}): GroundCut[] {
  if (relief && (relief.width !== sheet.width || relief.height !== sheet.height)) throw new Error("ground: a sheet and its relief are not of one size");
  const { width: W, height: H, data } = sheet, mark = new Int32Array(W * H), stack = new Int32Array(W * H), found: { l: number; r: number; t: number; b: number; id: number }[] = [];
  let id = 0;
  for (let i = 0; i < W * H; i++) {
    if (mark[i] || data[i * 4 + 3] <= 100) continue;
    // One piece: every point that touches it, corners too.
    id++;
    let top = 0, area = 0, l = W, r = 0, t = H, b = 0;
    stack[top++] = i; mark[i] = id;
    while (top) {
      const at = stack[--top], x = at % W, y = (at - x) / W;
      area++; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) { const q = v * W + u; if (!mark[q] && data[q * 4 + 3] > 100) { mark[q] = id; stack[top++] = q; } }
    }
    if (area >= least * W * H) found.push({ l, r, t, b, id });
  }
  // (Row by row: a piece whose middle is above another's top is in a row before it.)
  found.sort((p, q) => (p.b + p.t) / 2 - (q.b + q.t) / 2);
  const rows: (typeof found)[] = [];
  for (const p of found) { const row = rows.at(-1); if (row && (p.t + p.b) / 2 < Math.max(...row.map((q) => q.b)) - (p.b - p.t) * 0.15) row.push(p); else rows.push([p]); }
  return rows.flatMap((row) => row.sort((p, q) => p.l - q.l)).map(({ l, r, t, b, id: own }) => {
    const pw = r - l + 3, ph = b - t + 3, w = across ? ph : pw, h = across ? pw : ph, rgba = new Float32Array(w * h * 4), lean = relief ? new Float32Array(w * h * 2) : undefined;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = (across ? h - 1 - y : x) + l - 1, sy = (across ? x : y) + t - 1;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const i = sy * W + sx, o = (y * w + x) * 4, a = mark[i] === own || mark[i] === 0 ? clamp01((data[i * 4 + 3] / 255 - 0.12) / 0.76) : 0;
      rgba[o] = toLinear(data[i * 4] / 255) * a; rgba[o + 1] = toLinear(data[i * 4 + 1] / 255) * a; rgba[o + 2] = toLinear(data[i * 4 + 2] / 255) * a; rgba[o + 3] = a;
      if (lean && relief) { lean[(y * w + x) * 2] = (relief.data[i * 4] / 127.5 - 1) * a; lean[(y * w + x) * 2 + 1] = (1 - relief.data[i * 4 + 1] / 127.5) * a; }
    }
    return cutOf(rgba, w, h, lean);
  });
}

/** (A twig's stub is not its side: each row's is what the rows round it have in the middle of them.) */
function sidesOf(l: CutLevel, rows: number): Float32Array {
  const lo = new Float32Array(rows).fill(0), hi = new Float32Array(rows).fill(1), out = new Float32Array(rows * 2);
  for (let r = 0; r < rows; r++) {
    const y = Math.min(l.h - 1, Math.floor(((r + 0.5) / rows) * l.h));
    let a = -1, b = -1;
    for (let x = 0; x < l.w; x++) if (l.rgba[(y * l.w + x) * 4 + 3] > 0.5) { if (a < 0) a = x; b = x; }
    if (a >= 0) { lo[r] = a / l.w; hi[r] = (b + 1) / l.w; }
  }
  const middle = (from: Float32Array, r: number) => { const near: number[] = []; for (let k = -3; k <= 3; k++) near.push(from[Math.max(0, Math.min(rows - 1, r + k))]); return near.sort((p, q) => p - q)[3]; };
  for (let r = 0; r < rows; r++) { out[r * 2] = middle(lo, r); out[r * 2 + 1] = middle(hi, r); }
  return out;
}

function cutOf(rgba: Float32Array, w: number, h: number, relief?: Float32Array): GroundCut {
  const levels: CutLevel[] = [];
  for (let now = rgba, lw = w, lh = h, rel = relief; ; ) {
    levels.push({ w: lw, h: lh, rgba: now, lean: rel ?? leansOf(now, lw, lh) });
    if (Math.min(lw, lh) <= 4) break;
    const nw = Math.ceil(lw / 2), nh = Math.ceil(lh / 2), next = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let k = 0; k < 4; k++) {
      const x1 = Math.min(lw - 1, x * 2 + 1), y1 = Math.min(lh - 1, y * 2 + 1);
      next[(y * nw + x) * 4 + k] = (now[(y * 2 * lw + x * 2) * 4 + k] + now[(y * 2 * lw + x1) * 4 + k] + now[(y1 * lw + x * 2) * 4 + k] + now[(y1 * lw + x1) * 4 + k]) / 4;
    }
    if (rel) {
      const half = new Float32Array(nw * nh * 2);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let k = 0; k < 2; k++) { const x1 = Math.min(lw - 1, x * 2 + 1), y1 = Math.min(lh - 1, y * 2 + 1); half[(y * nw + x) * 2 + k] = (rel[(y * 2 * lw + x * 2) * 2 + k] + rel[(y * 2 * lw + x1) * 2 + k] + rel[(y1 * lw + x * 2) * 2 + k] + rel[(y1 * lw + x1) * 2 + k]) / 4; }
      rel = half;
    }
    now = next; lw = nw; lh = nh;
  }
  let r = 0, g = 0, b = 0, a = 0;
  for (let i = 0; i < rgba.length; i += 4) { r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; a += rgba[i + 3]; }
  const mean: Rgb = [r / a, g / a, b / a];
  // How far in from the edge: measured on a copy of about 64 points across, by two sweeps.
  const from = levels.reduce((best, l) => (Math.min(l.w, l.h) >= 40 ? l : best), levels[0]), dw = from.w + 2, dh = from.h + 2, depth = new Float32Array(dw * dh);
  for (let y = 0; y < from.h; y++) for (let x = 0; x < from.w; x++) depth[(y + 1) * dw + x + 1] = from.rgba[(y * from.w + x) * 4 + 3] > 0.5 ? 1e6 : 0;
  const D = Math.SQRT2;
  for (let y = 1; y < dh - 1; y++) for (let x = 1; x < dw - 1; x++) { const i = y * dw + x; if (depth[i]) depth[i] = Math.min(depth[i], depth[i - 1] + 1, depth[i - dw] + 1, depth[i - dw - 1] + D, depth[i - dw + 1] + D); }
  let deepest = 0;
  const along = new Float32Array(dh);
  for (let y = dh - 2; y > 0; y--) for (let x = dw - 2; x > 0; x--) {
    const i = y * dw + x;
    if (depth[i]) depth[i] = Math.min(depth[i], depth[i + 1] + 1, depth[i + dw] + 1, depth[i + dw + 1] + D, depth[i + dw - 1] + D);
  }
  for (let i = 0; i < depth.length; i++) { depth[i] /= from.w; const y = Math.floor(i / dw); if (depth[i] > along[y]) along[y] = depth[i]; if (depth[i] > deepest) deepest = depth[i]; }
  return { levels, wide: w / h, mean, light: Math.max(1e-3, lightOf(...mean)), depth, dw, dh, deepest, along, real: relief !== undefined, sides: sidesOf(levels[0], dh) };
}

/** A rock's face, as `StoneLook.tile` wants it: a square picture that wraps. */
export function tileOf(picture: GroundPicture): GroundTile {
  const n = picture.width, rgb = new Float32Array(n * n * 3), lean = new Float32Array(n * n * 2), l = new Float32Array(n * n), sum = [0, 0, 0];
  if (picture.height !== n) throw new Error(`ground: a rock's face is ${n} by ${picture.height}, not square`);
  for (let i = 0; i < n * n; i++) { for (let c = 0; c < 3; c++) sum[c] += rgb[i * 3 + c] = toLinear(picture.data[i * 4 + c] / 255); l[i] = Math.cbrt(lightOf(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x; lean[i * 2] = -(l[y * n + ((x + 1) % n)] - l[y * n + ((x + n - 1) % n)]) * 0.9; lean[i * 2 + 1] = -(l[((y + 1) % n) * n + x] - l[((y + n - 1) % n) * n + x]) * 0.9; }
  const mean: Rgb = [sum[0] / (n * n), sum[1] / (n * n), sum[2] / (n * n)];
  return { n, rgb, lean, mean, light: lightOf(...mean) };
}

/** Which way a picture's fine relief leans, if what is lighter there stands higher. */
function leansOf(rgba: Float32Array, w: number, h: number): Float32Array {
  const l = new Float32Array(w * h), out = new Float32Array(w * h * 2);
  let sum = 0, all = 0;
  for (let i = 0; i < l.length; i++) { const a = rgba[i * 4 + 3]; if (a > 0.3) { const v = Math.cbrt(lightOf(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) / a); l[i] = v; sum += v; all++; } else l[i] = -1; }
  const mean = all ? sum / all : 0.5;
  for (let i = 0; i < l.length; i++) if (l[i] < 0) l[i] = mean;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = rgba[i * 4 + 3];
    if (a < 0.6) continue;
    out[i * 2] = -(l[y * w + Math.min(w - 1, x + 1)] - l[y * w + Math.max(0, x - 1)]) * a;
    out[i * 2 + 1] = -(l[Math.min(h - 1, y + 1) * w + x] - l[Math.max(0, y - 1) * w + x]) * a;
  }
  return out;
}
