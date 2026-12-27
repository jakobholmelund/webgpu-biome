// Pictures as plain texels: read at a point, made smaller, and written as PNG. Plain arithmetic and `CompressionStream`,
// which a page, a worker and Node all have.

import { type Pixels } from "../mips.ts";

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
/** A byte of sRGB as linear light, 0..1. */
export const linearOf = (byte: number): number => LINEAR[byte];
/** Linear light as a byte of sRGB. */
export function byteOf(linear: number): number {
  return BYTES[Math.min(16383, Math.max(0, Math.round(linear * 16383)))];
}
const BYTES = Uint8Array.from({ length: 16384 }, (_, i) => {
  const c = i / 16383;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});

/**
 * A picture's texels at `u`, `v` (0..1 from its top left), between four of them, into `out` as bytes' fractions. With
 * `cutout`, its colour is weighted by its alpha, so the ground between the leaves never bleeds into them.
 */
export function readAt(p: Pixels, u: number, v: number, out: Float64Array, cutout = false): void {
  const fx = Math.min(p.width - 1, Math.max(0, u * p.width - 0.5)), fy = Math.min(p.height - 1, Math.max(0, v * p.height - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(p.width - 1, x0 + 1), y1 = Math.min(p.height - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0, d = p.data;
  const a = (y0 * p.width + x0) * 4, b = (y0 * p.width + x1) * 4, c = (y1 * p.width + x0) * 4, e = (y1 * p.width + x1) * 4;
  let wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, we = tx * ty;
  out[3] = d[a + 3] * wa + d[b + 3] * wb + d[c + 3] * wc + d[e + 3] * we;
  if (cutout) {
    wa *= d[a + 3], wb *= d[b + 3], wc *= d[c + 3], we *= d[e + 3];
    const sum = wa + wb + wc + we;
    if (sum <= 0) {
      out[0] = d[a], out[1] = d[a + 1], out[2] = d[a + 2];
      return;
    }
    wa /= sum, wb /= sum, wc /= sum, we /= sum;
  }
  for (let k = 0; k < 3; k++) out[k] = d[a + k] * wa + d[b + k] * wb + d[c + k] * wc + d[e + k] * we;
}

/** How much of a cutout there is at `u`, `v`, 0..255, as `readAt` has it. */
export function alphaAt(p: Pixels, u: number, v: number): number {
  const w = p.width, h = p.height, d = p.data;
  const fx = Math.min(w - 1, Math.max(0, u * w - 0.5)), fy = Math.min(h - 1, Math.max(0, v * h - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const a = (y0 * w + x0) * 4 + 3, right = x0 + 1 < w ? 4 : 0, down = y0 + 1 < h ? w * 4 : 0;
  return (d[a] * (1 - tx) + d[a + right] * tx) * (1 - ty) + (d[a + down] * (1 - tx) + d[a + down + right] * tx) * ty;
}

/** `p` at `width` by `height`, each new texel the mean of those it covers. */
export function shrink(p: Pixels, width: number, height: number): Pixels {
  if (p.width === width && p.height === height) return p;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * p.height) / height), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * p.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * p.width) / width), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * p.width) / width));
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const o = (j * p.width + i) * 4;
        r += p.data[o], g += p.data[o + 1], b += p.data[o + 2], a += p.data[o + 3];
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * width + x) * 4;
      data[o] = Math.round(r / n), data[o + 1] = Math.round(g / n), data[o + 2] = Math.round(b / n), data[o + 3] = Math.round(a / n);
    }
  }
  return { data, width, height };
}

/**
 * The colour round a cutout's edges carried out over its empty ground, and its mean over the rest: a reader that makes
 * the picture smaller averages the two, and what is left there (black) would ring every leaf.
 */
export function bleed(p: Pixels, reach = 12): void {
  const { width: w, height: h, data: d } = p;
  const known = new Uint8Array(w * h);
  const mean = [0, 0, 0];
  let covered = 0;
  let edge: number[] = [];
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] > 0) {
    known[i] = 1;
    edge.push(i);
    covered += d[i * 4 + 3];
    for (let k = 0; k < 3; k++) mean[k] += d[i * 4 + k] * d[i * 4 + 3];
  }
  if (covered === 0) return;
  for (let step = 0; step < reach && edge.length; step++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || known[j]) continue;
        known[j] = 1;
        d[j * 4] = d[i * 4], d[j * 4 + 1] = d[i * 4 + 1], d[j * 4 + 2] = d[i * 4 + 2];
        next.push(j);
      }
    }
    edge = next;
  }
  for (let i = 0; i < w * h; i++) if (!known[i]) for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round(mean[k] / covered);
}

/**
 * `p` with a ground that keeps its leaves on at a distance. A reader draws a small picture for what is far off, each dot of
 * it the mean of many: a thin leaf and the empty ground round it come out under the cut together, and a crown goes bare as
 * one walks away from it. So its empty ground gets an alpha of its own, under the cut (`cut`, 0..1) but not by much: as much
 * as leaves the same share of the picture standing at its half, quarter and further sizes. From near by it is what it was.
 */
export function holdCover(p: Pixels, cut: number): Pixels {
  const { width: w, height: h } = p, n = w * h, data = new Uint8Array(p.data);
  // What a dot of a smaller size holds is linear in the ground's alpha: how much leaf there is, and how much of it is ground.
  let leaf = new Float32Array(n), ground = new Float32Array(n), all = 0;
  for (let i = 0; i < n; i++) {
    const a = p.data[i * 4 + 3] / 255;
    leaf[i] = a, ground[i] = Math.max(0, 1 - a / cut), all += a;
  }
  if (all === 0 || all > n * 0.999) return { data, width: w, height: h };
  const sizes: { leaf: Float32Array; ground: Float32Array }[] = [];
  for (let x = w, y = h; sizes.length < 5 && x > 8 && y > 8; ) {
    const X = x >> 1, Y = y >> 1, less = [leaf, ground].map((from) => {
      const to = new Float32Array(X * Y);
      for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) { const o = j * 2 * x + i * 2; to[j * X + i] = (from[o] + from[o + 1] + from[o + x] + from[o + x + 1]) / 4; }
      return to;
    });
    [leaf, ground] = less, x = X, y = Y;
    sizes.push({ leaf, ground });
  }
  /** How much more is left standing than there is, over those sizes: under 0 too little. */
  const over = (alpha: number) => {
    let sum = 0;
    for (const s of sizes) {
      let stands = 0;
      for (let i = 0; i < s.leaf.length; i++) if (s.leaf[i] + alpha * s.ground[i] >= cut) stands++;
      sum += Math.log(Math.max(1, stands) / s.leaf.length / (all / n));
    }
    return sum;
  };
  let lo = 0, hi = cut * 0.9;
  if (over(hi) < 0) lo = hi;
  else for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; if (over(mid) < 0) lo = mid; else hi = mid; }
  const alpha = (lo + hi) / 2, top = Math.ceil(cut * 255) - 1;
  for (let i = 0; i < n; i++) {
    const a = p.data[i * 4 + 3];
    if (a <= top) data[i * 4 + 3] = Math.min(top, Math.round(a + 255 * alpha * Math.max(0, 1 - a / 255 / cut)));
  }
  return { data, width: w, height: h };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

async function deflated(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A picture for `writePng`: its rows from the top, `channels` numbers a point, a byte each or two. */
export interface PngPicture {
  width: number;
  height: number;
  /** 1 grey, 3 colour, 4 colour and alpha. */
  channels: 1 | 3 | 4;
  data: Uint8Array | Uint8ClampedArray | Uint16Array;
}

/** A picture as a PNG file: 8 bits a number, or 16 if it is kept in a `Uint16Array` (a height map's). */
export async function writePng(p: PngPicture): Promise<Uint8Array> {
  const deep = p.data instanceof Uint16Array, n = p.channels * (deep ? 2 : 1), row = p.width * n;
  if (p.data.length !== p.width * p.height * p.channels) throw new Error(`writePng: ${p.data.length} numbers for ${p.width} by ${p.height} of ${p.channels}`);
  return pngOf(p.width, p.height, n, deep ? 16 : 8, p.channels === 1 ? 0 : p.channels === 3 ? 2 : 6, (y, line) => {
    const from = y * p.width * p.channels;
    if (!deep) line.set(p.data.subarray(from, from + row) as Uint8Array);
    else for (let i = 0; i < p.width * p.channels; i++) { const v = p.data[from + i]; line[i * 2] = v >> 8; line[i * 2 + 1] = v & 255; }
  });
}

/** A picture as a PNG file; without its alpha unless `alpha`. */
export async function encodePng(p: Pixels, alpha = false): Promise<Uint8Array> {
  const n = alpha ? 4 : 3;
  return pngOf(p.width, p.height, n, 8, alpha ? 6 : 2, (y, line) => {
    for (let x = 0; x < p.width; x++) for (let k = 0; k < n; k++) line[x * n + k] = p.data[(y * p.width + x) * 4 + k];
  });
}

/** `n`: bytes a point. `read` fills a row. */
async function pngOf(width: number, height: number, n: number, depth: 8 | 16, kind: 0 | 2 | 6, read: (y: number, line: Uint8Array) => void): Promise<Uint8Array> {
  const row = width * n;
  const raw = new Uint8Array((row + 1) * height);
  let before = new Uint8Array(row), line = new Uint8Array(row);
  const tried = Array.from({ length: 5 }, () => new Uint8Array(row));
  for (let y = 0; y < height; y++) {
    read(y, line);
    // (Each row by whichever of PNG's five ways leaves the least of it.)
    let best = 0, least = Infinity;
    for (let f = 0; f < 5; f++) {
      const t = tried[f];
      let sum = 0;
      for (let i = 0; i < row; i++) {
        const a = i >= n ? line[i - n] : 0, b = before[i], c = i >= n ? before[i - n] : 0;
        let guess = 0;
        if (f === 1) guess = a;
        else if (f === 2) guess = b;
        else if (f === 3) guess = (a + b) >> 1;
        else if (f === 4) {
          const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
          guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (line[i] - guess) & 255;
        t[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < least) least = sum, best = f;
    }
    raw[y * (row + 1)] = best;
    raw.set(tried[best], y * (row + 1) + 1);
    [before, line] = [line, before];
  }
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = depth;
  head[9] = kind;
  const parts: [string, Uint8Array][] = [["IHDR", head], ["IDAT", await deflated(raw)], ["IEND", new Uint8Array(0)]];
  const out = new Uint8Array(8 + parts.reduce((s, [, b]) => s + 12 + b.length, 0));
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(out.buffer);
  let at = 8;
  for (const [name, body] of parts) {
    dv.setUint32(at, body.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = name.charCodeAt(i);
    out.set(body, at + 8);
    let c = 0xffffffff;
    for (let i = at + 4; i < at + 8 + body.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    dv.setUint32(at + 8 + body.length, (c ^ 0xffffffff) >>> 0);
    at += 12 + body.length;
  }
  return out;
}
