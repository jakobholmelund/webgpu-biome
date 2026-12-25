// Scan asset compiler for `webgpu-biome` Rocks v3 and Flora v4 (`tools/scans/build.mjs`).
// Turns raw PNG scans in `tools/scans/raw/` into tileable PBR `.avif` rock/lab arrays and 32 per-cell `256x256`
// botanical & mycological flora scan pairs using ImageMagick (`magick`) and `avifenc`.
//
// Run: node tools/scans/build.mjs [--only biome|rocks|flora|flora-lab|rocks:<layer>|flora:<cell>]

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAGICK = process.env.MAGICK ?? "magick";
const AVIFENC = process.env.AVIFENC ?? "avifenc";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const RAW_DIR = join(ROOT, "tools/scans/raw");
const ROCK_OUT = join(ROOT, "../rocks/src/assets");
const FLORA_OUT = join(ROOT, "../flora/src/assets");
const FLORA_LAB_OUT = join(ROOT, "../flora/lab/assets");
const BIOME_OUT = join(ROOT, "src/assets");
const TMP = join(ROOT, "node_modules/.cache/biome-scans-tmp");

mkdirSync(ROCK_OUT, { recursive: true });
mkdirSync(FLORA_OUT, { recursive: true });
mkdirSync(FLORA_LAB_OUT, { recursive: true });
mkdirSync(BIOME_OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });

class Img {
  constructor(w, h, c, data) {
    this.w = w;
    this.h = h;
    this.c = c;
    this.data = data ?? new Float32Array(w * h * c);
  }
  get(x, y, k) {
    return this.data[(y * this.w + x) * this.c + k];
  }
  set(x, y, k, v) {
    this.data[(y * this.w + x) * this.c + k] = v;
  }
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const toLinear = (s) => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
const toSrgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(Math.max(0, l), 1 / 2.4) - 0.055);
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function sizeOf(file) {
  const [w, h] = execFileSync(MAGICK, ["identify", "-format", "%w %h", `${file}[0]`]).toString().trim().split(" ").map(Number);
  return { w, h };
}

function readImg(file, { channels = 3, resize = null } = {}) {
  const args = [file];
  if (resize) args.push("-filter", "Lanczos", "-resize", `${resize[0]}x${resize[1]}!`);
  const { w, h } = resize ? { w: resize[0], h: resize[1] } : sizeOf(file);
  const fmt = channels === 1 ? "gray" : channels === 3 ? "rgb" : "rgba";
  args.push("-depth", "16", `${fmt}:-`);
  const buf = execFileSync(MAGICK, args, { maxBuffer: 1 << 29 });
  const n = w * h * channels;
  if (buf.length !== n * 2) throw new Error(`${file}: expected ${n * 2} bytes, got ${buf.length}`);
  const img = new Img(w, h, channels);
  for (let i = 0; i < n; i++) img.data[i] = buf.readUInt16LE(i * 2) / 65535;
  return img;
}

function writePng(img, file) {
  const fmt = img.c === 4 ? "rgba" : img.c === 3 ? "rgb" : "gray";
  const n = img.w * img.h * img.c;
  const buf = Buffer.alloc(n);
  for (let i = 0; i < n; i++) buf[i] = Math.round(clamp01(img.data[i]) * 255);
  const outFmt = img.c === 4 ? "png32" : img.c === 3 ? "png24" : "png";
  execFileSync(MAGICK, ["-size", `${img.w}x${img.h}`, "-depth", "8", `${fmt}:-`, "-strip", `${outFmt}:${file}`], { input: buf });
}

function writeAvif(png, file, { quality = 68, alphaQuality = 86, yuv = "444", tiled8k = false } = {}) {
  const args = ["-j", "4", "-s", "6", "-q", String(quality), "--qalpha", String(alphaQuality), "--yuv", yuv];
  if (tiled8k) args.push("--tilerowslog2", "2", "--tilecolslog2", "3");
  args.push("--ignore-exif", "--ignore-xmp", png, file);
  execFileSync(AVIFENC, args, { stdio: "ignore" });
}

function encode(img, outDir, name, opts) {
  const png = join(TMP, `${name.replace(/\//g, "_")}.png`);
  writePng(img, png);
  writeAvif(png, join(outDir, `${name}.avif`), opts);
}

function blurGray(img, r, { passes = 3, wrap = true } = {}) {
  const { w, h } = img;
  let a = Float32Array.from(img.data);
  const b = new Float32Array(w * h);
  const at = (i, n) => (wrap ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
  const norm = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[y * w + at(k, w)];
      for (let x = 0; x < w; x++) {
        b[y * w + x] = s * norm;
        s += a[y * w + at(x + r + 1, w)] - a[y * w + at(x - r, w)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += b[at(k, h) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s * norm;
        s += b[at(y + r + 1, h) * w + x] - b[at(y - r, h) * w + x];
      }
    }
  }
  return new Img(w, h, 1, a);
}

function quantile(values, q) {
  const arr = Float32Array.from(values);
  arr.sort();
  return arr.length ? arr[Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))))] : 0;
}

/** Efros-Freeman minimum-error-boundary quilt tiling (`M` -> `M - m`) in linear space. */
function quiltTile(src, m) {
  const M = src.w;
  const n = M - m;
  const C = 3;
  const F = 2;
  const diff = (ia, ib) => {
    let d = 0;
    for (let c = 0; c < C; c++) {
      const e = src.data[ia * C + c] - src.data[ib * C + c];
      d += e * e;
    }
    return d;
  };
  const path = (len, lo, hi, cost, round) => {
    const span = hi - lo + 1;
    const cs = new Float64Array(len * span);
    for (let t = 0; t < len; t++) for (let k = 0; k < span; k++) cs[t * span + k] = cost(t, lo + k);
    const run = (start) => {
      const D = new Float64Array(len * span).fill(Infinity);
      const from = new Int16Array(len * span);
      for (let k = 0; k < span; k++) if (start < 0 || k === start) D[k] = cs[k];
      for (let t = 1; t < len; t++) {
        for (let k = 0; k < span; k++) {
          let best = Infinity;
          let bk = k;
          for (let dk = -1; dk <= 1; dk++) {
            const j = k + dk;
            if (j < 0 || j >= span) continue;
            const v = D[(t - 1) * span + j];
            if (v < best) {
              best = v;
              bk = j;
            }
          }
          D[t * span + k] = best + cs[t * span + k];
          from[t * span + k] = bk;
        }
      }
      let end = 0;
      let total = Infinity;
      for (let k = 0; k < span; k++) {
        if (start >= 0 && Math.abs(k - start) > 1) continue;
        if (D[(len - 1) * span + k] < total) {
          total = D[(len - 1) * span + k];
          end = k;
        }
      }
      const p = new Int32Array(len);
      for (let t = len - 1, k = end; t >= 0; t--) {
        p[t] = lo + k;
        k = from[t * span + k];
      }
      return { p, total };
    };
    if (!round) return run(-1).p;
    let best = null;
    for (let s = 0; s < span; s += 2) {
      const r = run(s);
      if (!best || r.total < best.total) best = r;
    }
    return best.p;
  };
  const smooth = (d) => {
    const t = clamp01((d + F) / (2 * F));
    return t * t * (3 - 2 * t);
  };
  const p = path(M, F + 1, m - F - 2, (y, x) => diff(y * M + x, y * M + x + n), false);
  const A = new Img(n, M, C);
  for (let y = 0; y < M; y++) {
    for (let x = 0; x < n; x++) {
      const w = x < m ? smooth(x - p[y]) : 1;
      for (let c = 0; c < C; c++) {
        A.data[(y * n + x) * C + c] = x < m ? src.get(x + n, y, c) * (1 - w) + src.get(x, y, c) * w : src.get(x, y, c);
      }
    }
  }
  const diffA = (ia, ib) => {
    let d = 0;
    for (let c = 0; c < C; c++) {
      const e = A.data[ia * C + c] - A.data[ib * C + c];
      d += e * e;
    }
    return d;
  };
  const qPath = (len, lo, hi) => {
    const span = hi - lo + 1;
    const cs = new Float64Array(len * span);
    for (let x = 0; x < len; x++) for (let k = 0; k < span; k++) cs[x * span + k] = diffA((lo + k) * n + x, (lo + k + n) * n + x);
    let best = null;
    for (let s = 0; s < span; s += 2) {
      const D = new Float64Array(len * span).fill(Infinity);
      const from = new Int16Array(len * span);
      D[s] = cs[s];
      for (let t = 1; t < len; t++) {
        for (let k = 0; k < span; k++) {
          let bVal = Infinity;
          let bk = k;
          for (let dk = -1; dk <= 1; dk++) {
            const j = k + dk;
            if (j < 0 || j >= span) continue;
            if (D[(t - 1) * span + j] < bVal) {
              bVal = D[(t - 1) * span + j];
              bk = j;
            }
          }
          D[t * span + k] = bVal + cs[t * span + k];
          from[t * span + k] = bk;
        }
      }
      let end = 0;
      let total = Infinity;
      for (let k = 0; k < span; k++) {
        if (Math.abs(k - s) <= 1 && D[(len - 1) * span + k] < total) {
          total = D[(len - 1) * span + k];
          end = k;
        }
      }
      const pArr = new Int32Array(len);
      for (let t = len - 1, k = end; t >= 0; t--) {
        pArr[t] = lo + k;
        k = from[t * span + k];
      }
      if (!best || total < best.total) best = { p: pArr, total };
    }
    return best.p;
  };
  const q = qPath(n, F + 1, m - FU_SAFE(m, F));
  const out = new Img(n, n, C);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const w = y < m ? smooth(y - q[x]) : 1;
      for (let c = 0; c < C; c++) {
        out.data[(y * n + x) * C + c] = y < m ? A.get(x, y + n, c) * (1 - w) + A.get(x, y, c) * w : A.get(x, y, c);
      }
    }
  }
  return out;
}
function FU_SAFE(m, F) {
  return Math.max(F + 2, m - F - 2);
}

function normalsFromHeight(H, strength, wrap = true) {
  const { w, h } = H;
  const out = new Img(w, h, 3);
  const at = (i, n) => (wrap ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const hx0 = H.get(at(x - 1, w), y, 0);
      const hx1 = H.get(at(x + 1, w), y, 0);
      const hy0 = H.get(x, at(y - 1, h), 0);
      const hy1 = H.get(x, at(y + 1, h), 0);
      const dx = (hx0 - hx1) * strength;
      const dy = (hy1 - hy0) * strength;
      const len = Math.hypot(dx, dy, 1);
      out.set(x, y, 0, clamp01((dx / len) * 0.5 + 0.5));
      out.set(x, y, 1, clamp01((dy / len) * 0.5 + 0.5));
      out.set(x, y, 2, H.get(x, y, 0));
    }
  }
  return out;
}

/** Build a seamless 512x512 rock/moss albedo + normal `.avif` pair. */
/**
 * Tone a rock layer whose raw scan is far from the stone it stands for. `mean` is the target mean linear
 * luminance and `contrast` the exponent on each texel's luminance relative to the mean (1 keeps it, below 1
 * flattens it). The basalt scan was generated "charcoal-black": mean 0.020, 10th to 90th percentile 0.002 to
 * 0.043 (21×), where real basalt reflects about 0.08 and the other scans span 2 to 3×. Untoned, a basalt crag
 * drew near black in any shade, and its mipmaps (averaged in sRGB) darker still.
 */
const ROCK_TONE = { basalt: { mean: 0.08, contrast: 0.5 } };

function toneRock(tiledLin, n, { mean, contrast }) {
  let m = 0;
  for (let i = 0; i < n; i++) m += luminance(tiledLin.data[i * 3], tiledLin.data[i * 3 + 1], tiledLin.data[i * 3 + 2]);
  m /= n;
  // Each texel's luminance becomes mean × (l / m)^contrast; its colour keeps its own ratios.
  let after = 0;
  const gains = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = Math.max(1e-5, luminance(tiledLin.data[i * 3], tiledLin.data[i * 3 + 1], tiledLin.data[i * 3 + 2]));
    gains[i] = (mean * Math.pow(l / m, contrast)) / l;
    after += l * gains[i];
  }
  // (The power changes the mean a little: scale once more so it lands on `mean`.)
  const fix = mean / (after / n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) tiledLin.data[i * 3 + c] = Math.min(1, tiledLin.data[i * 3 + c] * gains[i] * fix);
}

function buildRockTile(id) {
  const srcPath = join(RAW_DIR, `${id}.png`);
  if (!existsSync(srcPath)) throw new Error(`Missing raw rock scan: ${srcPath}`);
  const N = 512;
  const OVL = 64;
  const M = N + OVL;
  const raw = readImg(srcPath, { channels: 3 });
  const cropSide = Math.round(Math.min(raw.w, raw.h) * 0.92);
  const x0 = Math.round((raw.w - cropSide) / 2);
  const y0 = Math.round((raw.h - cropSide) / 2);

  // Resample central square to `M x M` in linear space.
  const sq = new Img(M, M, 3);
  const k = cropSide / M;
  for (let y = 0; y < M; y++) {
    const yy0 = Math.floor(y0 + y * k);
    const yy1 = Math.min(raw.h, Math.ceil(y0 + (y + 1) * k));
    for (let x = 0; x < M; x++) {
      const xx0 = Math.floor(x0 + x * k);
      const xx1 = Math.min(raw.w, Math.ceil(x0 + (x + 1) * k));
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let yy = yy0; yy < yy1; yy++) {
        for (let xx = xx0; xx < xx1; xx++) {
          r += toLinear(raw.get(xx, yy, 0));
          g += toLinear(raw.get(xx, yy, 1));
          b += toLinear(raw.get(xx, yy, 2));
          cnt++;
        }
      }
      sq.set(x, y, 0, r / Math.max(1, cnt));
      sq.set(x, y, 1, g / Math.max(1, cnt));
      sq.set(x, y, 2, b / Math.max(1, cnt));
    }
  }

  const tiledLin = quiltTile(sq, OVL);
  // Subtle long-range lighting equalization so repeated tiles show zero dark/bright patches.
  const L = new Img(N, N, 1);
  let meanL = 0;
  for (let i = 0; i < N * N; i++) {
    const l = luminance(tiledLin.data[i * 3], tiledLin.data[i * 3 + 1], tiledLin.data[i * 3 + 2]);
    L.data[i] = l;
    meanL += l;
  }
  meanL /= N * N;
  const broadL = blurGray(L, 42, { passes: 2, wrap: true });
  for (let i = 0; i < N * N; i++) {
    const gain = clamp01(Math.pow(meanL / Math.max(0.02, broadL.data[i]), 0.45) * 0.55) / 0.55;
    for (let c = 0; c < 3; c++) tiledLin.data[i * 3 + c] *= gain;
  }
  if (ROCK_TONE[id]) toneRock(tiledLin, N * N, ROCK_TONE[id]);

  const fine = blurGray(L, 1, { passes: 1, wrap: true });
  const localBroad = blurGray(L, 28, { passes: 2, wrap: true });
  const hRaw = fine.data.map((v, i) => Math.log(v + 0.015) - Math.log(localBroad.data[i] + 0.015));
  const lo = quantile(hRaw, 0.015);
  const hi = quantile(hRaw, 0.985);
  const H = new Img(N, N, 1, hRaw.map((v) => clamp01((v - lo) / Math.max(1e-4, hi - lo))));
  const cavity = blurGray(H, 4, { passes: 2, wrap: true });
  const nMap = normalsFromHeight(H, id === "bryophyte_moss" ? 3.8 : 4.6, true);

  const albedoOut = new Img(N, N, 4);
  const normalOut = new Img(N, N, 4);
  for (let i = 0; i < N * N; i++) {
    albedoOut.data[i * 4] = toSrgb(tiledLin.data[i * 3]);
    albedoOut.data[i * 4 + 1] = toSrgb(tiledLin.data[i * 3 + 1]);
    albedoOut.data[i * 4 + 2] = toSrgb(tiledLin.data[i * 3 + 2]);
    albedoOut.data[i * 4 + 3] = clamp01(0.93 - 0.24 * H.data[i]);

    normalOut.data[i * 4] = nMap.data[i * 3];
    normalOut.data[i * 4 + 1] = nMap.data[i * 3 + 1];
    normalOut.data[i * 4 + 2] = H.data[i];
    normalOut.data[i * 4 + 3] = clamp01(0.5 + (H.data[i] - cavity.data[i]) * 2.8);
  }

  encode(albedoOut, ROCK_OUT, `${id}.albedo`, { quality: 72, alphaQuality: 84, yuv: "444" });
  encode(normalOut, ROCK_OUT, `${id}.normal`, { quality: 76, alphaQuality: 86, yuv: "444" });
}

/** Compute multi-scale Sobel relief normal (`0.65 fine + 0.35 mid`) from normalized height `H`. */
function multiScaleNormals(H, strength, wrap = true) {
  const fine = normalsFromHeight(blurGray(H, 1, { passes: 1, wrap }), strength * 0.72, wrap);
  const mid = normalsFromHeight(blurGray(H, 3, { passes: 1, wrap }), strength * 0.45, wrap);
  const out = new Img(H.w, H.h, 3);
  for (let i = 0; i < H.w * H.h; i++) {
    const nx = (fine.data[i * 3] - 0.5) * 0.65 + (mid.data[i * 3] - 0.5) * 0.35;
    const ny = (fine.data[i * 3 + 1] - 0.5) * 0.65 + (mid.data[i * 3 + 1] - 0.5) * 0.35;
    out.data[i * 3] = clamp01(0.5 + nx);
    out.data[i * 3 + 1] = clamp01(0.5 + ny);
    out.data[i * 3 + 2] = H.data[i];
  }
  return out;
}

/** Estimate background chroma key color from image border pixels. */
function sampleBorderKeyColor(img) {
  const W = img.w;
  const H = img.h;
  const borderR = [], borderG = [], borderB = [];
  for (let x = 0; x < W; x += 2) for (const y of [2, H - 3]) { borderR.push(img.get(x, y, 0)); borderG.push(img.get(x, y, 1)); borderB.push(img.get(x, y, 2)); }
  for (let y = 0; y < H; y += 2) for (const x of [2, W - 3]) { borderR.push(img.get(x, y, 0)); borderG.push(img.get(x, y, 1)); borderB.push(img.get(x, y, 2)); }
  return { kr: quantile(borderR, 0.5), kg: quantile(borderG, 0.5), kb: quantile(borderB, 0.5) };
}

/** Key out flat cyan, magenta, or green background from an RGB Img into RGBA + luminance + accent buffers. */
function keyImageChroma(img, keyKind, accentKind, flipYUp = true) {
  const W = img.w;
  const H = img.h;
  const { kr, kg, kb } = sampleBorderKeyColor(img);
  const rgba = new Img(W, H, 4);
  const accent = new Float32Array(W * H);
  const L = new Img(W, H, 1);

  for (let py = 0; py < H; py++) {
    const sy = flipYUp ? H - 1 - py : py;
    for (let px = 0; px < W; px++) {
      let r = img.get(px, sy, 0);
      let g = img.get(px, sy, 1);
      let b = img.get(px, sy, 2);

      let a = 1;
      if (keyKind === "cyan" && accentKind === "whitePlume" && g > 0.54 && b > 0.54 && Math.min(g, b) > r + 0.04) {
        const linR = toLinear(r);
        const linKr = toLinear(kr);
        a = clamp01((linR - linKr) / Math.max(0.12, 0.92 - linKr));
        if (a < 0.025) {
          a = 0;
        } else {
          r = clamp01((r - (1 - a) * kr) / Math.max(0.18, a));
          const maxSilk = Math.max(r * 1.02, r + 0.015);
          g = clamp01(Math.min((g - (1 - a) * kg) / Math.max(0.18, a), maxSilk));
          b = clamp01(Math.min((b - (1 - a) * kb) / Math.max(0.18, a), maxSilk));
        }
      } else if (keyKind === "cyan") {
        const cyanScore = Math.min(g, b) - r;
        const keyScore = Math.min(kg, kb) - kr;
        const dKey = Math.hypot(r - kr, g - kg, b - kb);
        const bgBlend = clamp01((cyanScore / Math.max(0.25, keyScore) - 0.16) / 0.52);
        a = clamp01(1 - bgBlend * clamp01(0.9 - dKey * 0.45));
        if (cyanScore > keyScore * 0.65 && dKey < 0.28) a = 0;
        if (a > 0 && a < 0.99 && b > Math.max(r, g) * 1.02 && accentKind !== "purpleFlower") {
          const cap = Math.max(r, g * 0.96);
          b = b * a + cap * (1 - a);
        }
        if (accentKind === "starBlossom" && a > 0 && a < 0.99 && r > 0.35 && Math.min(g, b) > r) {
          const lift = Math.max(r, (g + b) * 0.46);
          g = g * a + lift * (1 - a);
          b = b * a + lift * (1 - a);
        }
        if (a > 0.05 && a < 0.99) {
          r = clamp01((r - (1 - a) * kr) / Math.max(0.15, a));
          g = clamp01((g - (1 - a) * kg) / Math.max(0.15, a));
          b = clamp01((b - (1 - a) * kb) / Math.max(0.15, a));
        }
      } else if (keyKind === "green") {
        const greenScore = g - Math.max(r, b);
        const keyScore = kg - Math.max(kr, kb);
        const dKey = Math.hypot(r - kr, g - kg, b - kb);
        const bgBlend = clamp01((greenScore / Math.max(0.25, keyScore) - 0.14) / 0.48);
        a = clamp01(1 - bgBlend * clamp01(0.94 - dKey * 0.4));
        if (greenScore > keyScore * 0.62 && dKey < 0.30) a = 0;
        if (a > 0 && a < 0.98) {
          const rbCap = Math.max(r, b);
          if (g > rbCap * 1.02) g = g * a + Math.min(g, rbCap * 0.98) * (1 - a);
        }
        if (a > 0.05 && a < 0.99) {
          r = clamp01((r - (1 - a) * kr) / Math.max(0.15, a));
          g = clamp01((g - (1 - a) * kg) / Math.max(0.15, a));
          b = clamp01((b - (1 - a) * kb) / Math.max(0.15, a));
        }
      } else {
        const magScore = Math.min(r, b) - g;
        const keyScore = Math.min(kr, kb) - kg;
        const dKey = Math.hypot(r - kr, g - kg, b - kb);
        const softRamp = accentKind === "usneaFibril" ? 0.64 : 0.5;
        const softBias = accentKind === "usneaFibril" ? 0.10 : 0.12;
        const bgBlend = clamp01((magScore / Math.max(0.25, keyScore) - softBias) / softRamp);
        a = clamp01(1 - bgBlend * clamp01(0.95 - dKey * (accentKind === "usneaFibril" ? 0.32 : 0.4)));
        const snapFrac = accentKind === "usneaFibril" ? 0.88 : 0.65;
        const snapDist = accentKind === "usneaFibril" ? 0.13 : 0.28;
        if (magScore > keyScore * snapFrac && dKey < snapDist) a = 0;
        if (a > 0 && a < 0.98) {
          const maxLeaf = Math.max(g * 1.06, 0.02);
          if (r > maxLeaf && b > maxLeaf) {
            r = r * a + Math.min(r, maxLeaf) * (1 - a);
            b = b * a + Math.min(b, g * 0.95) * (1 - a);
          }
        }
        if (a > 0.04 && a < 0.99) {
          r = clamp01((r - (1 - a) * kr) / Math.max(accentKind === "usneaFibril" ? 0.22 : 0.15, a));
          g = clamp01((g - (1 - a) * kg) / Math.max(accentKind === "usneaFibril" ? 0.22 : 0.15, a));
          b = clamp01((b - (1 - a) * kb) / Math.max(accentKind === "usneaFibril" ? 0.22 : 0.15, a));
          if (accentKind === "usneaFibril" && Math.min(r, b) > g * 1.02) {
            r = Math.min(r, g * 1.01);
            b = Math.min(b, g * 0.96);
          }
        }
      }

      const o = (py * W + px) * 4;
      rgba.data[o] = r;
      rgba.data[o + 1] = g;
      rgba.data[o + 2] = b;
      rgba.data[o + 3] = a;
      L.data[py * W + px] = luminance(toLinear(r), toLinear(g), toLinear(b));

      let acc = 0;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = (mx - mn) / Math.max(0.05, mx);
      if (a > 0.15) {
        if (accentKind === "purpleFlower") {
          const floral = r * 0.72 + b * 0.48 - g;
          acc = clamp01((floral + 0.015) / 0.14) * clamp01((r + b - 0.35) / 0.4);
        } else if (accentKind === "royalSplit") {
          acc = (px / W > 0.55) ? clamp01((r - g * 0.72) * 3.2) : clamp01((luminance(r, g, b) - 0.3) / 0.4) * 0.35;
        } else if (accentKind === "whitePlume") {
          acc = clamp01((luminance(r, g, b) - 0.52) / 0.25) * clamp01(1 - (g - Math.max(r, b)) * 6) * clamp01(1 - sat * 1.2);
        } else if (accentKind === "starBlossom") {
          const warmCenter = r > 0.65 && g > 0.5 && b < 0.45 ? 1 : 0;
          const petal = luminance(r, g, b) > 0.56 ? 0.85 : 0.45;
          acc = Math.max(warmCenter, petal);
        } else {
          acc = clamp01((luminance(r, g, b) - 0.32) / 0.35) * 0.4;
        }
      }
      accent[py * W + px] = acc * a;
    }
  }
  return { rgba, L, accent };
}

/** Dilate foreground RGB outward `passes` texels into transparent pixels so downsampling & mips never pull chroma halos. */
function dilateRgba(rgba, passes = 10) {
  const W = rgba.w;
  const H = rgba.h;
  let cur = Float32Array.from(rgba.data);
  let nxt = Float32Array.from(cur);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (cur[o + 3] > 0.08) continue;
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(H - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(W - 1, Math.max(0, x + dx));
            const no = (yy * W + xx) * 4;
            const wgt = cur[no + 3];
            if (wgt > 0.08) {
              sr += cur[no] * wgt;
              sg += cur[no + 1] * wgt;
              sb += cur[no + 2] * wgt;
              sw += wgt;
            }
          }
        }
        if (sw > 0) {
          nxt[o] = sr / sw;
          nxt[o + 1] = sg / sw;
          nxt[o + 2] = sb / sw;
          nxt[o + 3] = cur[o + 3];
          if (pass < passes - 1 && cur[o + 3] <= 0.08) nxt[o + 3] = 0.09;
        }
      }
    }
    const tmp = cur; cur = nxt; nxt = tmp;
  }
  for (let i = 0; i < W * H; i++) {
    rgba.data[i * 4] = cur[i * 4];
    rgba.data[i * 4 + 1] = cur[i * 4 + 1];
    rgba.data[i * 4 + 2] = cur[i * 4 + 2];
  }
}

/** Build normal + transmittance + roughness map from keyed RGBA + linear luminance L. */
function finalizeCutoutNormals(rgba, L, accent, opts = {}) {
  const { roughBase = 0.56, roughSpan = 0.22, transLo = 0.34, transHi = 0.94, keepAccentAlpha = false, accentKind = "veins" } = opts;
  const W = rgba.w;
  const H = rgba.h;
  const Lsmooth = blurGray(L, 1, { passes: 1, wrap: false });
  const Lbroad = blurGray(L, 6, { passes: 2, wrap: false });
  const nMap = multiScaleNormals(L, accentKind === "usneaFibril" ? 4.2 : 3.8, false);
  const norm = new Img(W, H, 4);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    const microCav = Lsmooth.data[i] - Lbroad.data[i];
    const rough = clamp01(roughBase - microCav * roughSpan * 2.2);
    norm.data[o] = nMap.data[i * 3];
    norm.data[o + 1] = nMap.data[i * 3 + 1];
    norm.data[o + 2] = clamp01(transLo + Lsmooth.data[i] * (transHi - transLo));
    norm.data[o + 3] = keepAccentAlpha ? accent[i] : rough;
  }
  return { rgba, norm };
}

/** Key out flat cyan (#00FFFF), magenta (#FF00FF), or green (#00FF00) border background with spill removal + edge dilation. */
function keyPlantCell(src, keyKind, accentKind, flipYUp = true, opts = {}) {
  const W = 512;
  const H = 512;
  const img = readImg(src, { channels: 3, resize: [W, H] });
  const { rgba, L, accent } = keyImageChroma(img, keyKind, accentKind, flipYUp);
  dilateRgba(rgba, 10);
  return finalizeCutoutNormals(rgba, L, accent, { ...opts, accentKind });
}

/** Bilinear sample of an RGBA Img (optionally gated by a per-pixel binary mask for isolated organ extraction). */
function sampleBilinearRgba(img, x, y, mask = null) {
  const W = img.w;
  const H = img.h;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  let r = 0, g = 0, b = 0, a = 0, wSum = 0;
  for (let dy = 0; dy <= 1; dy++) {
    const yy = Math.min(H - 1, Math.max(0, y0 + dy));
    const wy = dy === 0 ? 1 - ty : ty;
    for (let dx = 0; dx <= 1; dx++) {
      const xx = Math.min(W - 1, Math.max(0, x0 + dx));
      const wx = dx === 0 ? 1 - tx : tx;
      const w = wx * wy;
      const pi = yy * W + xx;
      if (mask && mask[pi] === 0) continue;
      const o = pi * 4;
      const aa = img.data[o + 3];
      r += img.data[o] * aa * w;
      g += img.data[o + 1] * aa * w;
      b += img.data[o + 2] * aa * w;
      a += aa * w;
      wSum += w;
    }
  }
  if (wSum <= 1e-6 || a <= 1e-6) return [0, 0, 0, 0];
  const invA = 1 / a;
  return [clamp01(r * invA), clamp01(g * invA), clamp01(b * invA), clamp01(a / wSum)];
}

/** Find foreground bounding box inside `rgba` for `alpha > minAlpha`. */
function foregroundBBox(rgba, minAlpha = 0.25, filterFn = null) {
  let minX = rgba.w, maxX = -1, minY = rgba.h, maxY = -1;
  for (let y = 0; y < rgba.h; y++) {
    for (let x = 0; x < rgba.w; x++) {
      if (rgba.data[(y * rgba.w + x) * 4 + 3] <= minAlpha) continue;
      if (filterFn && !filterFn(x, y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY };
}

/** Fit an axis-aligned crop of `srcRgba` into destination box `[dx0..dx1, dy0..dy1]` of `dstRgba`. */
function blitBoxBilinear(srcRgba, sx0, sy0, sx1, sy1, dstRgba, dx0, dy0, dx1, dy1, mask = null, preserveAspect = false) {
  const sw = sx1 - sx0;
  const sh = sy1 - sy0;
  const dw = dx1 - dx0;
  const dh = dy1 - dy0;
  let ox = dx0, oy = dy0, tw = dw, th = dh;
  if (preserveAspect) {
    const scale = Math.min(dw / Math.max(1, sw), dh / Math.max(1, sh));
    tw = sw * scale;
    th = sh * scale;
    ox = dx0 + (dw - tw) * 0.5;
    oy = dy0 + (dh - th) * 0.5;
  }
  for (let py = Math.floor(oy); py <= Math.ceil(oy + th); py++) {
    if (py < 0 || py >= dstRgba.h) continue;
    const v = (py - oy) / Math.max(1, th);
    if (v < 0 || v > 1) continue;
    const sy = sy0 + v * sh;
    for (let px = Math.floor(ox); px <= Math.ceil(ox + tw); px++) {
      if (px < 0 || px >= dstRgba.w) continue;
      const u = (px - ox) / Math.max(1, tw);
      if (u < 0 || u > 1) continue;
      const sx = sx0 + u * sw;
      const [r, g, b, a] = sampleBilinearRgba(srcRgba, sx, sy, mask);
      if (a <= 0.01) continue;
      const o = (py * dstRgba.w + px) * 4;
      dstRgba.data[o] = r;
      dstRgba.data[o + 1] = g;
      dstRgba.data[o + 2] = b;
      dstRgba.data[o + 3] = a;
    }
  }
}

/** 4-connected foreground components in `rgba` where `allowedFn(x, y)` holds. */
function findComponents(rgba, alphaThresh, allowedFn) {
  const W = rgba.w;
  const H = rgba.h;
  const vis = new Uint8Array(W * H);
  const qx = new Int32Array(W * H);
  const qy = new Int32Array(W * H);
  const comps = [];
  for (let sy = 0; sy < H; sy++) {
    for (let sx = 0; sx < W; sx++) {
      const si = sy * W + sx;
      if (vis[si] || rgba.data[si * 4 + 3] <= alphaThresh || !allowedFn(sx, sy)) continue;
      vis[si] = 1;
      let head = 0, tail = 0;
      qx[tail] = sx;
      qy[tail] = sy;
      tail++;
      const pixels = [];
      let minX = sx, maxX = sx, minY = sy, maxY = sy;
      while (head < tail) {
        const x = qx[head];
        const y = qy[head];
        head++;
        pixels.push(y * W + x);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const nbrs = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
        for (const [nx, ny] of nbrs) {
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (vis[ni] || rgba.data[ni * 4 + 3] <= alphaThresh || !allowedFn(nx, ny)) continue;
          vis[ni] = 1;
          qx[tail] = nx;
          qy[tail] = ny;
          tail++;
        }
      }
      comps.push({ pixels, area: pixels.length, minX, maxX, minY, maxY, meanY: (minY + maxY) * 0.5 });
    }
  }
  return comps;
}

/** Remove residual magenta/chroma fringe on semi-transparent border pixels before dilation. */
function scrubCutoutEdgeSpill(rgba, minAlpha = 0.22) {
  const N = rgba.w * rgba.h;
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const a = rgba.data[o + 3];
    if (a <= minAlpha) {
      rgba.data[o + 3] = 0;
      continue;
    }
    let r = rgba.data[o];
    let g = rgba.data[o + 1];
    let b = rgba.data[o + 2];
    if (a < 0.96 && (r > g * 0.94 || b > g * 0.90)) {
      const capR = g * 0.88;
      const capB = g * 0.72;
      r = Math.min(r, capR);
      b = Math.min(b, capB);
      rgba.data[o] = clamp01(r);
      rgba.data[o + 2] = clamp01(b);
    }
  }
}

/**
 * Dual-purpose `512×512` fern cell (`fern_frond`, `sword_fern_frond`):
 * - Left strip `px ∈ [8, 172], py ∈ [16, 496]`: complete upright frond (`tier = 1` distant LOD)
 * - Right 3 horizontal rows `px ∈ [204, 500]`: basal, middle, and upper individual pinnae (`~10×` texel density for 3D pinna strips)
 */
function buildDualFernPinnaCell(src, opts = {}) {
  const R = 1024;
  const img = readImg(src, { channels: 3, resize: [R, R] });
  const { rgba: full } = keyImageChroma(img, opts.key ?? "magenta", opts.accent ?? "veins", true);
  scrubCutoutEdgeSpill(full, 0.24);
  for (let i = 0; i < R * R; i++) {
    if (full.data[i * 4 + 3] < 0.34) full.data[i * 4 + 3] = 0;
  }
  dilateRgba(full, 6);
  const bbox = foregroundBBox(full, 0.3);

  const W = 512;
  const H = 512;
  const out = new Img(W, H, 4);

  // Left whole-frond strip for `tier = 1` LOD.
  blitBoxBilinear(full, bbox.minX - 4, bbox.minY - 4, bbox.maxX + 4, bbox.maxY + 4, out, 8, 16, 172, 496, null, false);

  // Locate central rachis column (`bestCol`) and measure right edge of the stem so zero rachis slivers leak into pinnae.
  let bestCol = Math.round((bbox.minX + bbox.maxX) * 0.5);
  let bestScore = -1;
  for (let x = bestCol - 32; x <= bestCol + 32; x++) {
    let score = 0;
    for (let y = Math.floor(bbox.minY + (bbox.maxY - bbox.minY) * 0.16); y <= Math.floor(bbox.minY + (bbox.maxY - bbox.minY) * 0.78); y++) {
      if (full.data[(y * R + x) * 4 + 3] > 0.55) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCol = x;
    }
  }

  const baseSeverX = bestCol + 12;
  let severX = baseSeverX;
  let comps = [];
  for (const dxTry of [0, 8, 16, 28, 44, 64, 78]) {
    const sxTry = baseSeverX + dxTry;
    const found = findComponents(full, 0.42, (x) => x > sxTry)
      .filter((c) => c.area >= 900 && c.maxX - c.minX >= 55 && c.maxY - c.minY <= 155 && (c.maxY - c.minY) / Math.max(1, c.maxX - c.minX) <= 0.98)
      .sort((a, b) => a.meanY - b.meanY);
    if (found.length >= comps.length) {
      severX = sxTry;
      comps = found;
    }
    if (comps.length >= 5) break;
  }
  if (comps.length < 3) {
    throw new Error(`${src}: expected >= 3 isolated right-hand pinnae, found ${comps.length}`);
  }

  const picks = [
    comps[0],
    comps[Math.min(comps.length - 1, Math.floor(comps.length * 0.45))],
    comps[comps.length - 1],
  ];
  const rowBoxes = [
    [16, 160],
    [184, 328],
    [352, 496],
  ];

  // Track which pixels belong to OTHER pinnae / the stem so 2-px anti-aliasing dilation only spreads into clear background.
  const allOtherFg = new Uint8Array(R * R);
  for (let i = 0; i < R * R; i++) {
    if (full.data[i * 4 + 3] > 0.35) allOtherFg[i] = 1;
  }

  for (let rIdx = 0; rIdx < 3; rIdx++) {
    const comp = picks[rIdx];
    const [ry0, ry1] = rowBoxes[rIdx];
    const mask = new Uint8Array(R * R);
    for (const pi of comp.pixels) mask[pi] = 1;
    const dilated = Uint8Array.from(mask);
    for (let dPass = 0; dPass < 3; dPass++) {
      const next = Uint8Array.from(dilated);
      for (let y = Math.max(0, comp.minY - 6); y <= Math.min(R - 1, comp.maxY + 6); y++) {
        for (let x = Math.max(severX + 1, comp.minX - 4); x <= Math.min(R - 1, comp.maxX + 6); x++) {
          const i = y * R + x;
          if (dilated[i] || (allOtherFg[i] && !mask[i])) continue;
          if (
            (x > 0 && dilated[i - 1]) ||
            (x + 1 < R && dilated[i + 1]) ||
            (y > 0 && dilated[i - R]) ||
            (y + 1 < R && dilated[i + R])
          ) {
            next[i] = 1;
          }
        }
      }
      dilated.set(next);
    }

    const spanX = Math.max(10, comp.maxX - comp.minX);
    let bx = 0, by = 0, bc = 0, tx = 0, ty = 0, tc = 0;
    for (const pi of comp.pixels) {
      const px = pi % R;
      const py = Math.floor(pi / R);
      if (px <= comp.minX + spanX * 0.12) { bx += px; by += py; bc++; }
      if (px >= comp.maxX - spanX * 0.08) { tx += px; ty += py; tc++; }
    }
    const xBase = bx / Math.max(1, bc);
    const yBase = by / Math.max(1, bc);
    const xTip = tx / Math.max(1, tc);
    const yTip = ty / Math.max(1, tc);
    const ang = Math.atan2(yTip - yBase, xTip - xBase);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    let minA = Infinity, maxA = -Infinity, minP = Infinity, maxP = -Infinity;
    for (const pi of comp.pixels) {
      const dx = (pi % R) - xBase;
      const dy = Math.floor(pi / R) - yBase;
      const along = dx * ca + dy * sa;
      const perp = -dx * sa + dy * ca;
      if (along < minA) minA = along;
      if (along > maxA) maxA = along;
      if (perp < minP) minP = perp;
      if (perp > maxP) maxP = perp;
    }
    minA -= 2; maxA += 3; minP -= 3; maxP += 3;
    const lenA = Math.max(20, maxA - minA);
    const lenP = Math.max(12, maxP - minP);

    const dstX0 = 206;
    const dstX1 = 498;
    const dstW = dstX1 - dstX0;
    const dstH = ry1 - ry0;
    const midP = (minP + maxP) * 0.5;
    const midRowY = (ry0 + ry1) * 0.5;
    const halfScaleY = (dstH * 0.92) / lenP;
    const fitScale = Math.min(dstW / lenA, halfScaleY);
    const scaledP = lenP * fitScale;
    const yStart = Math.floor(midRowY - scaledP * 0.5) - 1;
    const yEnd = Math.ceil(midRowY + scaledP * 0.5) + 1;

    for (let py = Math.max(ry0, yStart); py <= Math.min(ry1, yEnd); py++) {
      const localP = midP + (py - midRowY) / fitScale;
      for (let px = dstX0; px <= dstX1; px++) {
        // Fill full `[dstX0..dstX1]` horizontal pinna length (`u ∈ [0, 1]`) so pinna base sits cleanly at `dstX0` and tip at `dstX1`.
        const fracA = (px - dstX0) / Math.max(1, dstW);
        const localA = minA + fracA * lenA;
        const sx = xBase + localA * ca - localP * sa;
        const sy = yBase + localA * sa + localP * ca;
        const [r, g, b, a] = sampleBilinearRgba(full, sx, sy, dilated);
        if (a <= 0.01) continue;
        const o = (py * W + px) * 4;
        out.data[o] = r;
        out.data[o + 1] = g;
        out.data[o + 2] = b;
        out.data[o + 3] = a;
      }
    }
  }

  scrubCutoutEdgeSpill(out, 0.24);
  dilateRgba(out, 14);
  const L = new Img(W, H, 1);
  const accent = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = out.data[i * 4];
    const g = out.data[i * 4 + 1];
    const b = out.data[i * 4 + 2];
    const a = out.data[i * 4 + 3];
    L.data[i] = luminance(toLinear(r), toLinear(g), toLinear(b));
    accent[i] = a > 0.15 ? clamp01((luminance(r, g, b) - 0.32) / 0.35) * 0.4 * a : 0;
  }
  return finalizeCutoutNormals(out, L, accent, opts);
}

/**
 * Dual-purpose `512×512` `wood_sorrel_leaf` cell:
 * - Left half `px ∈ [10, 234], py ∈ [60, 452]`: complete 3-leaflet shamrock (`tier = 1` / nurseLog dorsal fallback)
 * - Right half `px ∈ [268, 500], py ∈ [48, 464]`: isolated top single obcordate heart leaflet (hub base at `v ~ 0.09`, heart notch at `v ~ 0.91`)
 */
function buildWoodSorrelCell(src, opts = {}) {
  const R = 1024;
  const img = readImg(src, { channels: 3, resize: [R, R] });
  const { rgba: full } = keyImageChroma(img, opts.key ?? "magenta", "veins", true);
  scrubCutoutEdgeSpill(full, 0.24);
  const bbox = foregroundBBox(full, 0.3);

  const W = 512;
  const H = 512;
  const out = new Img(W, H, 4);

  // Left half: complete 3-leaflet shamrock preserved isotropically.
  blitBoxBilinear(full, bbox.minX - 6, bbox.minY - 6, bbox.maxX + 6, bbox.maxY + 6, out, 10, 60, 234, 452, null, true);

  const hubX = Math.round((bbox.minX + bbox.maxX) * 0.5);
  let hubY = Math.round((bbox.minY + bbox.maxY) * 0.5);
  let minSpan = Infinity;
  for (let y = Math.round(R * 0.44); y <= Math.round(R * 0.55); y++) {
    let fg = 0;
    for (let x = hubX - 60; x <= hubX + 60; x++) {
      if (full.data[(y * R + x) * 4 + 3] > 0.4) fg++;
    }
    if (fg > 2 && fg < minSpan) {
      minSpan = fg;
      hubY = y;
    }
  }

  const topComps = findComponents(full, 0.38, (x, y) => y >= hubY - 4 && y - (hubY - 4) >= Math.abs(x - hubX) * 0.52)
    .sort((a, b) => b.area - a.area);
  if (topComps.length === 0 || topComps[0].area < 2500) {
    throw new Error(`${src}: failed to isolate top single sorrel leaflet (found ${topComps[0]?.area ?? 0} px)`);
  }
  const topLeaf = topComps[0];
  const mask = new Uint8Array(R * R);
  for (const pi of topLeaf.pixels) mask[pi] = 1;
  const dilated = Uint8Array.from(mask);
  for (let dPass = 0; dPass < 4; dPass++) {
    const next = Uint8Array.from(dilated);
    for (let y = Math.max(0, topLeaf.minY - 6); y <= Math.min(R - 1, topLeaf.maxY + 6); y++) {
      for (let x = Math.max(0, topLeaf.minX - 6); x <= Math.min(R - 1, topLeaf.maxX + 6); x++) {
        const i = y * R + x;
        if (dilated[i]) continue;
        if (
          (x > 0 && dilated[i - 1]) ||
          (x + 1 < R && dilated[i + 1]) ||
          (y > 0 && dilated[i - R]) ||
          (y + 1 < R && dilated[i + R])
        ) {
          next[i] = 1;
        }
      }
    }
    dilated.set(next);
  }

  blitBoxBilinear(
    full,
    topLeaf.minX - 4,
    topLeaf.minY - 4,
    topLeaf.maxX + 4,
    topLeaf.maxY + 4,
    out,
    268,
    48,
    500,
    464,
    dilated,
    false,
  );

  scrubCutoutEdgeSpill(out, 0.24);
  dilateRgba(out, 14);
  const L = new Img(W, H, 1);
  const accent = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = out.data[i * 4];
    const g = out.data[i * 4 + 1];
    const b = out.data[i * 4 + 2];
    const a = out.data[i * 4 + 3];
    L.data[i] = luminance(toLinear(r), toLinear(g), toLinear(b));
    accent[i] = a > 0.15 ? clamp01((luminance(r, g, b) - 0.32) / 0.35) * 0.4 * a : 0;
  }
  return finalizeCutoutNormals(out, L, accent, opts);
}

function buildOpaquePlantCell(src, tile, mode = "generic", opts = {}) {
  const W = 512;
  const H = 512;
  const { roughBase = 0.56, roughSpan = 0.24, transLo = 0.16, transHi = 0.72 } = opts;
  let img = readImg(src, { channels: 3, resize: tile ? [W + 64, H + 64] : [W, H] });
  if (tile) {
    const lin = new Img(img.w, img.h, 3, img.data.map(toLinear));
    const q = quiltTile(lin, 64);
    img = new Img(W, H, 3, q.data.map(toSrgb));
  }
  const rgba = new Img(W, H, 4);
  const norm = new Img(W, H, 4);
  const L = new Img(W, H, 1);
  const Hstruct = new Img(W, H, 1);
  for (let i = 0; i < W * H; i++) {
    const r = img.data[i * 3];
    const g = img.data[i * 3 + 1];
    const b = img.data[i * 3 + 2];
    rgba.data[i * 4] = r;
    rgba.data[i * 4 + 1] = g;
    rgba.data[i * 4 + 2] = b;
    rgba.data[i * 4 + 3] = 1;
    const lum = luminance(toLinear(r), toLinear(g), toLinear(b));
    L.data[i] = lum;
    if (mode === "foxSpot") {
      // Attenuate dark leopard pigment spots so normal relief captures papery petal wrinkles, not ink craters.
      const isSpot = clamp01((0.36 - luminance(r, g, b)) * 3.8) * clamp01((r - g) * 2.8);
      Hstruct.data[i] = lum * (1 - isSpot) + 0.58 * isSpot;
    } else if (mode === "turkeyZoned") {
      // Compress coarse albedo band jumps into micro-velvet fiber relief along concentric bands.
      Hstruct.data[i] = Math.pow(Math.max(0.01, lum), 0.35);
    } else {
      Hstruct.data[i] = lum;
    }
  }
  const Hflat = mode === "turkeyZoned" ? blurGray(Hstruct, 5, { passes: 2, wrap: tile }) : null;
  if (Hflat) {
    for (let i = 0; i < W * H; i++) {
      Hstruct.data[i] = clamp01(0.5 + (Hstruct.data[i] - Hflat.data[i]) * 2.4 + Hflat.data[i] * 0.25);
    }
  }
  const Lsmooth = blurGray(L, 2, { passes: 1, wrap: tile });
  const Lbroad = blurGray(Hstruct, 7, { passes: 2, wrap: tile });
  const nMap = multiScaleNormals(Hstruct, tile ? 4.4 : mode === "gills" || mode === "bracketThick" ? 4.8 : 3.9, tile);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const g = img.data[i * 3 + 1];
      const r = img.data[i * 3];
      const b = img.data[i * 3 + 2];
      const lum = luminance(r, g, b);
      const microCav = Hstruct.data[i] - Lbroad.data[i];
      let rough = clamp01(roughBase - microCav * roughSpan * 2.0);
      if (mode === "flyWart") {
        // Viscid crimson cuticle (glossy 0.20) vs matte chalky cream universal veil warts (0.86).
        const wartMask = clamp01(((g + b) * 0.62 - (r - g) * 0.85) * 2.2);
        rough = clamp01(0.20 * (1 - wartMask) + 0.86 * wartMask - microCav * 0.14);
      } else if (mode === "inkcap") {
        // Dry fibrillose scaly cap crown (0.74) grading down into wet deliquescent glossy ink margin (0.16).
        const vt = py / H;
        const inkWet = clamp01((vt - 0.55) / 0.38) * clamp01((0.42 - lum) * 3.0);
        rough = clamp01(0.72 * (1 - inkWet) + 0.16 * inkWet - microCav * 0.18);
      } else if (mode === "fruitSplit") {
        // Upper amber cloudberry (0.28), lower-left dusty glaucous bilberry (0.48), lower-right glossy crowberry (0.18).
        const isLower = py >= H * 0.5;
        const isRight = px >= W * 0.5;
        rough = !isLower ? 0.26 : isRight ? 0.18 : 0.48;
      } else if (mode === "foxSpot") {
        rough = clamp01(0.68 - microCav * 0.22);
      }
      norm.data[i * 4] = nMap.data[i * 3];
      norm.data[i * 4 + 1] = nMap.data[i * 3 + 1];
      norm.data[i * 4 + 2] = clamp01(transLo + Lsmooth.data[i] * (transHi - transLo));
      norm.data[i * 4 + 3] = rough;
    }
  }
  return { rgba, norm };
}

/**
 * Composite Cell 31 (`512x512`, top-to-bottom PNG orientation matching opaque cells):
 * - Left half `u in [0..0.5], v in [0..1]`: seamless quilted rough decaying oak bark (`norm.a = mossMask`)
 * - Upper-right quadrant `u in [0.5..1], v in [0..0.5]`: weathered split heartwood end-grain & radial checks
 * - Lower-right quadrant `u in [0.5..1], v in [0.5..1]`: seamless tiled `256x256` bryophyte star/feather moss
 */
function buildCompositeDeadwoodCell(barkSrc, mossSrc) {
  const W = 512;
  const H = 512;
  const half = 256;
  const barkRaw = readImg(barkSrc, { channels: 3, resize: [half + 48, half + 48] });
  const barkLin = new Img(barkRaw.w, barkRaw.h, 3, barkRaw.data.map(toLinear));
  const barkTile = quiltTile(barkLin, 48);

  const mossRaw = readImg(mossSrc, { channels: 3, resize: [half + 48, half + 48] });
  const mossLin = new Img(mossRaw.w, mossRaw.h, 3, mossRaw.data.map(toLinear));
  const mossTile = quiltTile(mossLin, 48);

  const rgba = new Img(W, H, 4);
  const L = new Img(W, H, 1);

  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let lr = 0, lg = 0, lb = 0;
      if (px < half) {
        const bx = px;
        const by = py % half;
        lr = barkTile.get(bx, by, 0);
        lg = barkTile.get(bx, by, 1);
        lb = barkTile.get(bx, by, 2);
      } else if (py >= half) {
        const mx = px - half;
        const my = py - half;
        lr = mossTile.get(mx, my, 0);
        lg = mossTile.get(mx, my, 1);
        lb = mossTile.get(mx, my, 2);
      } else {
        // Weathered pale-golden oak split heartwood growth rings + radial drying checks + wood fiber grain.
        const hx = (px - half) / half - 0.5;
        const hy = py / half - 0.5;
        const rad = Math.hypot(hx, hy) * 2;
        const ang = Math.atan2(hy, hx);
        const warp = 0.04 * Math.sin(ang * 5 + rad * 4) + 0.025 * Math.cos(ang * 11 - rad * 6);
        const ringPhase = Math.sin((rad + warp) * Math.PI * 16);
        const rings = 0.5 + 0.5 * ringPhase;
        const radialCrack = Math.pow(Math.max(0, 1 - Math.abs(Math.sin(ang * 6.0 + warp * 4.5)) * 12.0), 1.6) * clamp01((rad - 0.08) / 0.45);
        const rayMed = 0.5 + 0.5 * Math.sin(ang * 44 + rad * 8);
        const rotCore = clamp01(1 - rad * 1.45) * 0.25;
        const bx = ((px - half) + 137) % half;
        const by = (py + 91) % half;
        const barkGrain = luminance(barkTile.get(bx, by, 0), barkTile.get(bx, by, 1), barkTile.get(bx, by, 2));
        const heartL = clamp01((0.12 + 0.14 * rings + 0.04 * rayMed + barkGrain * 0.45 - rotCore) * (1 - radialCrack * 0.72));
        lr = heartL * 1.18;
        lg = heartL * 0.88;
        lb = heartL * 0.56;
      }
      const sr = toSrgb(lr);
      const sg = toSrgb(lg);
      const sb = toSrgb(lb);
      const o = (py * W + px) * 4;
      rgba.data[o] = sr;
      rgba.data[o + 1] = sg;
      rgba.data[o + 2] = sb;
      rgba.data[o + 3] = 1;
      L.data[py * W + px] = luminance(lr, lg, lb);
    }
  }

  const Lsmooth = blurGray(L, 1, { passes: 1, wrap: false });
  const nMap = multiScaleNormals(L, 4.4, false);
  const norm = new Img(W, H, 4);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const r = rgba.data[i * 4];
      const g = rgba.data[i * 4 + 1];
      const b = rgba.data[i * 4 + 2];
      norm.data[i * 4] = nMap.data[i * 3];
      norm.data[i * 4 + 1] = nMap.data[i * 3 + 1];
      norm.data[i * 4 + 2] = clamp01((px >= half && py >= half ? 0.34 : 0.08) + Lsmooth.data[i] * 0.45);
      norm.data[i * 4 + 3] = px >= half && py >= half ? 0.92 : clamp01((g - Math.max(r, b) * 0.94) * 5.0);
    }
  }
  return { rgba, norm };
}

/** Supersampled 512->256 box/normal downsample preserving cutout needle/edge alpha & unit tangent vectors. */
function downsampleCell2x(rgba512, norm512, isCutout) {
  const S = 256;
  const rgba = new Img(S, S, 4);
  const norm = new Img(S, S, 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = [
        ((y * 2) * 512 + x * 2) * 4,
        ((y * 2) * 512 + x * 2 + 1) * 4,
        ((y * 2 + 1) * 512 + x * 2) * 4,
        ((y * 2 + 1) * 512 + x * 2 + 1) * 4,
      ];
      let sr = 0, sg = 0, sb = 0, sa = 0;
      let mr = 0, mg = 0, mb = 0;
      let nrx = 0, nry = 0, nrz = 0, nb = 0, na = 0;
      for (const o of idx) {
        const a = rgba512.data[o + 3];
        const lr = toLinear(rgba512.data[o]);
        const lg = toLinear(rgba512.data[o + 1]);
        const lb = toLinear(rgba512.data[o + 2]);
        sr += lr * a;
        sg += lg * a;
        sb += lb * a;
        mr += lr;
        mg += lg;
        mb += lb;
        sa += a;

        const nx = norm512.data[o] * 2 - 1;
        const ny = norm512.data[o + 1] * 2 - 1;
        const nz = Math.sqrt(Math.max(0.01, 1 - Math.min(0.99, nx * nx + ny * ny)));
        nrx += nx;
        nry += ny;
        nrz += nz;
        nb += norm512.data[o + 2];
        na += norm512.data[o + 3];
      }
      const di = (y * S + x) * 4;
      const avgA = sa * 0.25;
      if (sa > 1e-4) {
        rgba.data[di] = toSrgb(sr / sa);
        rgba.data[di + 1] = toSrgb(sg / sa);
        rgba.data[di + 2] = toSrgb(sb / sa);
      } else {
        rgba.data[di] = toSrgb(mr * 0.25);
        rgba.data[di + 1] = toSrgb(mg * 0.25);
        rgba.data[di + 2] = toSrgb(mb * 0.25);
      }
      rgba.data[di + 3] = isCutout ? clamp01(avgA * 1.04) : avgA;

      const nLen = Math.hypot(nrx, nry, nrz) || 1;
      norm.data[di] = clamp01((nrx / nLen) * 0.5 + 0.5);
      norm.data[di + 1] = clamp01((nry / nLen) * 0.5 + 0.5);
      norm.data[di + 2] = nb * 0.25;
      norm.data[di + 3] = na * 0.25;
    }
  }
  return { rgba, norm };
}

function buildFloraAtlas(onlyCellId = null) {
  const specs = [
    // Row 0 (0..7): Ferns, Sedges & Plumes
    { id: "heather_sprig", file: "heather_sprig.png", key: "cyan", accent: "purpleFlower", keepAccentAlpha: true, transLo: 0.22, transHi: 0.74 },
    { id: "fern_frond", file: "fern_frond.png", key: "magenta", accent: "veins", dualPinna: true, roughBase: 0.42, roughSpan: 0.2, transLo: 0.42, transHi: 0.92 },
    { id: "sword_fern_frond", file: "sword_fern_frond.png", key: "magenta", accent: "veins", dualPinna: true, roughBase: 0.24, roughSpan: 0.16, transLo: 0.3, transHi: 0.78 },
    { id: "royal_fern_frond", file: "royal_fern_frond.png", key: "cyan", accent: "royalSplit", roughBase: 0.42, roughSpan: 0.18, transLo: 0.4, transHi: 0.9 },
    { id: "bracken_pinna", file: "bracken_pinna.png", key: "magenta", accent: "veins", roughBase: 0.46, roughSpan: 0.2, transLo: 0.38, transHi: 0.88 },
    { id: "hartstongue_strap", file: "hartstongue_strap.png", key: "magenta", accent: "veins", roughBase: 0.24, roughSpan: 0.16, transLo: 0.32, transHi: 0.82 },
    { id: "sedge_blade", file: "sedge_blade.png", key: "magenta", accent: "veins", roughBase: 0.38, roughSpan: 0.18, transLo: 0.32, transHi: 0.82 },
    { id: "cottongrass_plume", file: "cottongrass_plume.png", key: "cyan", accent: "whitePlume", roughBase: 0.78, roughSpan: 0.18, transLo: 0.56, transHi: 0.98 },
    // Row 1 (8..15): Forb, Shrub & Epiphyte Leaves
    { id: "cistus_foliage", file: "cistus_foliage.png", key: "magenta", accent: "veins", roughBase: 0.86, roughSpan: 0.14, transLo: 0.26, transHi: 0.68 },
    { id: "bilberry_foliage", file: "bilberry_foliage.png", key: "magenta", accent: "veins", roughBase: 0.36, roughSpan: 0.16, transLo: 0.36, transHi: 0.84 },
    { id: "foxglove_leaf", file: "foxglove_leaf.png", key: "magenta", accent: "veins", roughBase: 0.82, roughSpan: 0.18, transLo: 0.34, transHi: 0.8 },
    { id: "bluebell_ramsons_leaf", file: "bluebell_ramsons_leaf.png", key: "magenta", accent: "veins", roughBase: 0.28, roughSpan: 0.16, transLo: 0.38, transHi: 0.86 },
    { id: "anemone_cloudberry_leaf", file: "anemone_cloudberry_leaf.png", key: "magenta", accent: "veins", roughBase: 0.54, roughSpan: 0.18, transLo: 0.38, transHi: 0.86 },
    { id: "wood_sorrel_leaf", file: "wood_sorrel_leaf.png", key: "magenta", accent: "veins", woodSorrelDual: true, roughBase: 0.36, roughSpan: 0.16, transLo: 0.48, transHi: 0.94 },
    { id: "climbing_ivy_leaf", file: "climbing_ivy_leaf.png", key: "magenta", accent: "veins", roughBase: 0.24, roughSpan: 0.16, transLo: 0.22, transHi: 0.64 },
    { id: "beard_lichen_thallus", file: "beard_lichen_thallus.png", key: "magenta", accent: "usneaFibril", roughBase: 0.84, roughSpan: 0.14, transLo: 0.44, transHi: 0.92 },
    // Row 2 (16..23): Blossoms, Corollas, Berries & Stems
    { id: "cistus_blossom", file: "cistus_blossom.png", key: "green", accent: "starBlossom", roughBase: 0.62, roughSpan: 0.16, transLo: 0.55, transHi: 0.96 },
    { id: "foxglove_bell", file: "foxglove_bell.png", key: "opaque", tile: false, mode: "foxSpot", transLo: 0.52, transHi: 0.92 },
    { id: "bluebell_corolla", file: "bluebell_corolla.png", key: "opaque", tile: false, mode: "generic", roughBase: 0.36, roughSpan: 0.14, transLo: 0.48, transHi: 0.9 },
    { id: "anemone_star_flower", file: "anemone_star_flower.png", key: "green", accent: "starBlossom", roughBase: 0.52, roughSpan: 0.14, transLo: 0.56, transHi: 0.96 },
    { id: "ramsons_sorrel_flower", file: "ramsons_sorrel_flower.png", key: "green", accent: "starBlossom", roughBase: 0.52, roughSpan: 0.14, transLo: 0.56, transHi: 0.96 },
    { id: "cloudberry_flower_fruit", file: "cloudberry_flower_fruit.png", key: "opaque", tile: false, mode: "fruitSplit", transLo: 0.32, transHi: 0.88 },
    { id: "fern_crozier_stipe", file: "fern_crozier_stipe.png", key: "opaque", tile: true, mode: "generic", roughBase: 0.68, roughSpan: 0.22, transLo: 0.1, transHi: 0.34 },
    { id: "herbaceous_stalk", file: "herbaceous_stalk.png", key: "opaque", tile: true, mode: "generic", roughBase: 0.58, roughSpan: 0.2, transLo: 0.16, transHi: 0.44 },
    // Row 3 (24..31): Mycology & Forest Wood
    { id: "fly_agaric_cap", file: "fly_agaric_cap.png", key: "opaque", tile: false, mode: "flyWart", transLo: 0.18, transHi: 0.64 },
    { id: "boletus_chanterelle_cap", file: "boletus_chanterelle_cap.png", key: "opaque", tile: false, mode: "generic", roughBase: 0.78, roughSpan: 0.18, transLo: 0.16, transHi: 0.56 },
    { id: "inkcap_cuticle", file: "inkcap_cuticle.png", key: "opaque", tile: false, mode: "inkcap", transLo: 0.22, transHi: 0.7 },
    { id: "agaric_inkcap_gills", file: "agaric_inkcap_gills.png", key: "opaque", tile: false, mode: "gills", roughBase: 0.62, roughSpan: 0.2, transLo: 0.24, transHi: 0.72 },
    { id: "chanterelle_boletus_hymenium", file: "chanterelle_boletus_hymenium.png", key: "opaque", tile: false, mode: "gills", roughBase: 0.68, roughSpan: 0.2, transLo: 0.18, transHi: 0.64 },
    { id: "turkey_tail_top", file: "turkey_tail_top.png", key: "opaque", tile: false, mode: "turkeyZoned", roughBase: 0.86, roughSpan: 0.14, transLo: 0.12, transHi: 0.42 },
    { id: "sulphur_tinder_top", file: "sulphur_tinder_top.png", key: "opaque", tile: false, mode: "bracketThick", roughBase: 0.88, roughSpan: 0.14, transLo: 0.14, transHi: 0.48 },
    { id: "bark_moss_polypore", file: "bark_moss_polypore.png", key: "compositeDeadwood", mossFile: "bryophyte_moss.png" },
  ];

  const target = onlyCellId ? specs.filter((s) => s.id === onlyCellId) : specs;
  if (onlyCellId && target.length === 0) throw new Error(`no flora cell "${onlyCellId}"`);

  for (let idx = 0; idx < target.length; idx++) {
    const sp = target[idx];
    const srcPath = join(RAW_DIR, sp.file);
    if (!existsSync(srcPath)) throw new Error(`Missing raw flora scan: ${srcPath}`);
    const cell512 = sp.dualPinna
      ? buildDualFernPinnaCell(srcPath, sp)
      : sp.woodSorrelDual
        ? buildWoodSorrelCell(srcPath, sp)
        : sp.key === "compositeDeadwood"
          ? buildCompositeDeadwoodCell(srcPath, join(RAW_DIR, sp.mossFile))
          : sp.key === "opaque"
            ? buildOpaquePlantCell(srcPath, sp.tile, sp.mode ?? "generic", sp)
            : keyPlantCell(srcPath, sp.key, sp.accent, true, sp);
    if (sp.dualPinna || sp.woodSorrelDual) {
      writePng(cell512.rgba, join(TMP, `${sp.id}.512.png`));
    }
    const isCutout = sp.key !== "compositeDeadwood" && sp.key !== "opaque";
    const { rgba, norm } = downsampleCell2x(cell512.rgba, cell512.norm, isCutout);
    encode(rgba, FLORA_OUT, `${sp.id}.albedo`, { quality: 74, alphaQuality: 88, yuv: "444" });
    encode(norm, FLORA_OUT, `${sp.id}.normal`, { quality: 76, alphaQuality: 84, yuv: "444" });
    console.log(`  built 256x256 flora scan pair: ${sp.id}`);
  }
}

function buildFloraLabTile(id) {
  const srcPath = join(RAW_DIR, `${id}.png`);
  if (!existsSync(srcPath)) throw new Error(`Missing raw lab scan: ${srcPath}`);
  const N = 1024;
  const OVL = 64;
  const M = N + OVL;
  const raw = readImg(srcPath, { channels: 3, resize: [M, M] });
  const lin = new Img(M, M, 3, raw.data.map(toLinear));
  const tiled = quiltTile(lin, OVL);
  const L = new Img(N, N, 1);
  let meanL = 0;
  for (let i = 0; i < N * N; i++) {
    const l = luminance(tiled.data[i * 3], tiled.data[i * 3 + 1], tiled.data[i * 3 + 2]);
    L.data[i] = l;
    meanL += l;
  }
  meanL /= N * N;
  const broadL = blurGray(L, 64, { passes: 2, wrap: true });
  for (let i = 0; i < N * N; i++) {
    const gain = clamp01(Math.pow(meanL / Math.max(0.02, broadL.data[i]), 0.35) * 0.55) / 0.55;
    for (let c = 0; c < 3; c++) tiled.data[i * 3 + c] *= gain;
  }
  const nMap = multiScaleNormals(L, 4.6, true);
  const albOut = new Img(N, N, 4);
  const nrmOut = new Img(N, N, 4);
  for (let i = 0; i < N * N; i++) {
    const sr = toSrgb(tiled.data[i * 3]);
    const sg = toSrgb(tiled.data[i * 3 + 1]);
    const sb = toSrgb(tiled.data[i * 3 + 2]);
    albOut.data[i * 4] = sr;
    albOut.data[i * 4 + 1] = sg;
    albOut.data[i * 4 + 2] = sb;
    albOut.data[i * 4 + 3] = 1;
    const mossMask = clamp01((sg - Math.max(sr, sb) * 0.94) * 5.0);
    nrmOut.data[i * 4] = nMap.data[i * 3];
    nrmOut.data[i * 4 + 1] = nMap.data[i * 3 + 1];
    nrmOut.data[i * 4 + 2] = L.data[i];
    nrmOut.data[i * 4 + 3] = mossMask;
  }
  encode(albOut, FLORA_LAB_OUT, `${id}.albedo`, { quality: 76, alphaQuality: 86, yuv: "444" });
  encode(nrmOut, FLORA_LAB_OUT, `${id}.normal`, { quality: 78, alphaQuality: 86, yuv: "444" });
  console.log(`  built lab scan tile: ${id}`);
}

function buildBiomeFloorTile(rawId, outId, size = 512) {
  const srcPath = join(RAW_DIR, `${rawId}.png`);
  if (!existsSync(srcPath)) throw new Error(`Missing raw biome scan: ${srcPath}`);
  const N = size;
  const OVL = Math.round(size / 16);
  const M = N + OVL;
  const raw = readImg(srcPath, { channels: 3, resize: [M, M] });
  const lin = new Img(M, M, 3, raw.data.map(toLinear));
  const tiled = quiltTile(lin, OVL);
  const L = new Img(N, N, 1);
  let meanL = 0;
  for (let i = 0; i < N * N; i++) {
    const l = luminance(tiled.data[i * 3], tiled.data[i * 3 + 1], tiled.data[i * 3 + 2]);
    L.data[i] = l;
    meanL += l;
  }
  meanL /= N * N;
  const broadL = blurGray(L, Math.max(16, Math.round(N / 16)), { passes: 2, wrap: true });
  for (let i = 0; i < N * N; i++) {
    const gain = clamp01(Math.pow(meanL / Math.max(0.02, broadL.data[i]), 0.35) * 0.55) / 0.55;
    for (let c = 0; c < 3; c++) tiled.data[i * 3 + c] *= gain;
  }
  const nMap = multiScaleNormals(L, 4.6, true);
  const albOut = new Img(N, N, 4);
  const nrmOut = new Img(N, N, 4);
  for (let i = 0; i < N * N; i++) {
    const sr = toSrgb(tiled.data[i * 3]);
    const sg = toSrgb(tiled.data[i * 3 + 1]);
    const sb = toSrgb(tiled.data[i * 3 + 2]);
    albOut.data[i * 4] = sr;
    albOut.data[i * 4 + 1] = sg;
    albOut.data[i * 4 + 2] = sb;
    albOut.data[i * 4 + 3] = 1;
    const mossMask = clamp01((sg - Math.max(sr, sb) * 0.94) * 5.0);
    nrmOut.data[i * 4] = nMap.data[i * 3];
    nrmOut.data[i * 4 + 1] = nMap.data[i * 3 + 1];
    nrmOut.data[i * 4 + 2] = L.data[i];
    nrmOut.data[i * 4 + 3] = mossMask;
  }
  encode(albOut, BIOME_OUT, `${outId}.albedo`, { quality: 74, alphaQuality: 84, yuv: "444" });
  encode(nrmOut, BIOME_OUT, `${outId}.normal`, { quality: 74, alphaQuality: 84, yuv: "444" });
  console.log(`  built biome floor/bark scan tile (${N}x${N}): ${outId}`);
}

const onlyIdx = process.argv.indexOf("--only");
// (Its helpers are lent to build-ground.mjs, which imports this file: nothing is built then.)
const started = process.argv[1] === fileURLToPath(import.meta.url);
const only = !started ? "nothing" : onlyIdx >= 0 ? process.argv[onlyIdx + 1] : "all";

// `--only rocks:basalt` builds one rock layer.
const rockIds = ["granite", "slate_schist", "sandstone", "limestone", "basalt", "bryophyte_moss"];
if (only.startsWith("rocks:")) {
  const id = only.slice("rocks:".length);
  if (!rockIds.includes(id)) throw new Error(`no rock layer "${id}" (${rockIds.join(", ")})`);
  buildRockTile(id);
  console.log(`built rock tile: ${id}`);
}
if (only === "all" || only === "rocks") {
  for (const id of rockIds) {
    buildRockTile(id);
    console.log(`built rock tile: ${id}`);
  }
}

if (only.startsWith("flora:")) {
  const id = only.slice("flora:".length);
  buildFloraAtlas(id);
  console.log(`built 256x256 flora scan pair: ${id}`);
}
if (only === "all" || only === "flora") {
  buildFloraAtlas();
  console.log("built 32 256x256 flora scan layer pairs");
}
if (only === "all" || only === "flora" || only === "flora-lab") {
  buildFloraLabTile("lab_woodland_floor");
  buildFloraLabTile("lab_oak_moss_bark");
  console.log("built flora lab staging textures");
}
if (only === "all" || only === "biome") {
  buildBiomeFloorTile("lab_woodland_floor", "woodland_floor", 512);
  buildBiomeFloorTile("lab_oak_moss_bark", "oak_moss_bark", 512);
  console.log("built 512x512 biome floor & bark scan tiles");
}

export { BIOME_OUT, Img, RAW_DIR, blurGray, clamp01, encode, luminance, normalsFromHeight, quiltTile, readImg, toLinear, toSrgb };
