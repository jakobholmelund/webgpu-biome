// Scan asset compiler for `webgpu-biome` Rocks v3 and Flora v3 (`tools/scans/build.mjs`).
// Turns raw PNG scans in `tools/scans/raw/` into tileable PBR `.avif` rock arrays and a `2048x1024`
// coverage-ready botanical flora atlas using ImageMagick (`magick`) and `avifenc`.
//
// Run: node tools/scans/build.mjs [--only rocks|flora|rocks:<layer>]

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
const TMP = join(ROOT, "node_modules/.cache/biome-scans-tmp");

mkdirSync(ROCK_OUT, { recursive: true });
mkdirSync(FLORA_OUT, { recursive: true });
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

function writeAvif(png, file, { quality = 68, alphaQuality = 86, yuv = "444" } = {}) {
  execFileSync(AVIFENC, ["-j", "1", "-s", "4", "-q", String(quality), "--qalpha", String(alphaQuality), "--yuv", yuv, "--ignore-exif", "--ignore-xmp", png, file], { stdio: "ignore" });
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

/** Key out flat cyan (#00FFFF) or magenta (#FF00FF) border background with color spill removal + edge dilation. */
function keyPlantCell(src, keyKind, accentKind, flipYUp = true) {
  const W = 512;
  const H = 512;
  const img = readImg(src, { channels: 3, resize: [W, H] });
  // Sample median border color as actual background key.
  const borderR = [], borderG = [], borderB = [];
  for (let x = 0; x < W; x += 2) for (const y of [2, H - 3]) { borderR.push(img.get(x, y, 0)); borderG.push(img.get(x, y, 1)); borderB.push(img.get(x, y, 2)); }
  for (let y = 0; y < H; y += 2) for (const x of [2, W - 3]) { borderR.push(img.get(x, y, 0)); borderG.push(img.get(x, y, 1)); borderB.push(img.get(x, y, 2)); }
  const kr = quantile(borderR, 0.5);
  const kg = quantile(borderG, 0.5);
  const kb = quantile(borderB, 0.5);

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
      if (keyKind === "cyan") {
        // Cyan background has high G & B vs R. Measure how much cyan dominates.
        const cyanScore = Math.min(g, b) - r;
        const keyScore = Math.min(kg, kb) - kr;
        const dKey = Math.hypot(r - kr, g - kg, b - kb);
        const bgBlend = clamp01((cyanScore / Math.max(0.25, keyScore) - 0.16) / 0.52);
        a = clamp01(1 - bgBlend * clamp01((0.9 - dKey * 0.45)));
        if (cyanScore > keyScore * 0.65 && dKey < 0.28) a = 0;
        // Edge spill suppression against cyan halo.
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
      } else {
        // Magenta background has high R & B vs G.
        const magScore = Math.min(r, b) - g;
        const keyScore = Math.min(kr, kb) - kg;
        const dKey = Math.hypot(r - kr, g - kg, b - kb);
        const bgBlend = clamp01((magScore / Math.max(0.25, keyScore) - 0.12) / 0.5);
        a = clamp01(1 - bgBlend * clamp01(0.95 - dKey * 0.4));
        if (magScore > keyScore * 0.65 && dKey < 0.28) a = 0;
        if (a > 0 && a < 0.98) {
          const maxLeaf = Math.max(g * 1.08, 0.02);
          if (r > maxLeaf && b > maxLeaf) {
            r = r * a + Math.min(r, maxLeaf) * (1 - a);
            b = b * a + Math.min(b, g * 0.95) * (1 - a);
          }
        }
        if (a > 0.05 && a < 0.99) {
          r = clamp01((r - (1 - a) * kr) / Math.max(0.15, a));
          g = clamp01((g - (1 - a) * kg) / Math.max(0.15, a));
          b = clamp01((b - (1 - a) * kb) / Math.max(0.15, a));
        }
      }

      const o = (py * W + px) * 4;
      rgba.data[o] = r;
      rgba.data[o + 1] = g;
      rgba.data[o + 2] = b;
      rgba.data[o + 3] = a;
      L.data[py * W + px] = luminance(toLinear(r), toLinear(g), toLinear(b));

      // Extract species tinting accent mask (`flower/plume` vs vegetative shoots).
      let acc = 0;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = (mx - mn) / Math.max(0.05, mx);
      if (a > 0.15) {
        if (accentKind === "purpleFlower") {
          // Lavender/pink heather flowers & lilac bells: higher R/B relative to G, or pale cream-lilac vs green leaves.
          const floral = (r * 0.72 + b * 0.48) - g;
          acc = clamp01((floral + 0.015) / 0.14) * clamp01((r + b - 0.35) / 0.4);
        } else if (accentKind === "bellFlower") {
          const nonGreen = (Math.max(r, b) - g * 0.96);
          const brightPetal = mx > 0.56 && g <= Math.max(r, b) * 1.03 ? 1 : 0;
          acc = Math.max(brightPetal * 0.9, clamp01((nonGreen + 0.02) / 0.12));
        } else if (accentKind === "whitePlume") {
          acc = clamp01((luminance(r, g, b) - 0.52) / 0.25) * clamp01(1 - (g - Math.max(r, b)) * 6) * clamp01(1 - sat * 1.2);
        } else if (accentKind === "starBlossom") {
          const bright = luminance(r, g, b);
          const warmCenter = r > 0.65 && g > 0.5 && b < 0.45 ? 1 : 0;
          const petal = bright > 0.58 && (g - Math.max(r, b)) < 0.04 ? 1 : 0;
          acc = Math.max(warmCenter, petal);
        } else {
          // Veins / frond ribs accent.
          acc = clamp01((luminance(r, g, b) - 0.32) / 0.35) * 0.4;
        }
      }
      accent[py * W + px] = acc * a;
    }
  }

  // Dilate foreground RGB outward 10 texels into transparent areas so mipmaps never pull cyan/magenta halos.
  let cur = Float32Array.from(rgba.data);
  let nxt = Float32Array.from(cur);
  for (let pass = 0; pass < 10; pass++) {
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
          nxt[o + 3] = cur[o + 3]; // keep true alpha for cutout, mark filled via temp check
          if (pass < 9 && cur[o + 3] <= 0.08) nxt[o + 3] = 0.09; // propagate wave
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

  const Lsmooth = blurGray(L, 1, { passes: 1, wrap: false });
  const nMap = normalsFromHeight(Lsmooth, 3.0, false);
  const norm = new Img(W, H, 4);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    norm.data[o] = nMap.data[i * 3];
    norm.data[o + 1] = nMap.data[i * 3 + 1];
    // Blue = translucency/height; Alpha = flower/plume mask (`0..1`)!
    norm.data[o + 2] = clamp01(0.35 + Lsmooth.data[i] * 0.65);
    norm.data[o + 3] = accent[i];
  }
  return { rgba, norm };
}

function buildOpaquePlantCell(src, tile) {
  const W = 512;
  const H = 512;
  let img = readImg(src, { channels: 3, resize: tile ? [W + 64, H + 64] : [W, H] });
  if (tile) {
    const lin = new Img(img.w, img.h, 3, img.data.map(toLinear));
    const q = quiltTile(lin, 64);
    img = new Img(W, H, 3, q.data.map(toSrgb));
  }
  const rgba = new Img(W, H, 4);
  const norm = new Img(W, H, 4);
  const L = new Img(W, H, 1);
  for (let i = 0; i < W * H; i++) {
    const r = img.data[i * 3];
    const g = img.data[i * 3 + 1];
    const b = img.data[i * 3 + 2];
    rgba.data[i * 4] = r;
    rgba.data[i * 4 + 1] = g;
    rgba.data[i * 4 + 2] = b;
    rgba.data[i * 4 + 3] = 1;
    L.data[i] = luminance(toLinear(r), toLinear(g), toLinear(b));
  }
  const Lsmooth = blurGray(L, 1, { passes: 1, wrap: tile });
  const nMap = normalsFromHeight(Lsmooth, 3.8, tile);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const u = (px + 0.5) / W;
      const v = (py + 0.5) / H;
      const g = img.data[i * 3 + 1];
      const r = img.data[i * 3];
      const b = img.data[i * 3 + 2];
      const mossMask = tile ? clamp01((g - Math.max(r, b) * 0.94) * 5.0) : 0;
      // Scattered organic Amanita velar warts pattern on cuticle half (`v < 0.48`).
      let wart = 0;
      if (!tile && v < 0.48) {
        const gu = u * 8.0;
        const gv = v * 16.0;
        const cu = Math.floor(gu);
        const cv = Math.floor(gv);
        const h1 = Math.sin(cu * 127.1 + cv * 311.7) * 43758.5453;
        const h2 = Math.sin(cu * 269.5 + cv * 183.3) * 43758.5453;
        const r1 = h1 - Math.floor(h1);
        const r2 = h2 - Math.floor(h2);
        if (r1 > 0.42) {
          const cxW = 0.5 + (r1 - 0.5) * 0.38;
          const cyW = 0.5 + (r2 - 0.5) * 0.38;
          const d = Math.hypot((gu - cu) - cxW, (gv - cv) - cyW);
          wart = clamp01(1 - d / 0.22);
          wart = wart * wart * (3 - 2 * wart);
        }
      }
      norm.data[i * 4] = nMap.data[i * 3];
      norm.data[i * 4 + 1] = nMap.data[i * 3 + 1];
      norm.data[i * 4 + 2] = clamp01(Lsmooth.data[i] * 1.4);
      norm.data[i * 4 + 3] = tile ? mossMask : wart;
    }
  }
  return { rgba, norm };
}

function buildFloraAtlas() {
  const specs = [
    { file: "heather_sprig.png", key: "cyan", accent: "purpleFlower" },
    { file: "fern_frond.png", key: "magenta", accent: "veins" },
    { file: "sedge_rush.png", key: "cyan", accent: "whitePlume" },
    { file: "nodding_bells.png", key: "cyan", accent: "bellFlower" },
    { file: "forest_blossoms.png", key: "cyan", accent: "starBlossom" },
    { file: "broad_foliage.png", key: "magenta", accent: "veins" },
    { file: "fungi_cuticle_gill.png", key: "opaque", tile: false },
    { file: "bark_moss_polypore.png", key: "opaque", tile: true },
  ];

  const AW = 2048;
  const AH = 1024;
  const CELL = 512;
  const atlasAlbedo = new Img(AW, AH, 4);
  const atlasNormal = new Img(AW, AH, 4);

  for (let idx = 0; idx < specs.length; idx++) {
    const sp = specs[idx];
    const srcPath = join(RAW_DIR, sp.file);
    if (!existsSync(srcPath)) throw new Error(`Missing raw flora scan: ${srcPath}`);
    const cell = sp.key === "opaque" ? buildOpaquePlantCell(srcPath, sp.tile) : keyPlantCell(srcPath, sp.key, sp.accent, true);
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const ox = col * CELL;
    const oy = row * CELL;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const si = (y * CELL + x) * 4;
        const di = ((oy + y) * AW + (ox + x)) * 4;
        for (let c = 0; c < 4; c++) {
          atlasAlbedo.data[di + c] = cell.rgba.data[si + c];
          atlasNormal.data[di + c] = cell.norm.data[si + c];
        }
      }
    }
    console.log(`  packed flora cell ${idx}: ${sp.file}`);
  }

  encode(atlasAlbedo, FLORA_OUT, "flora.albedo", { quality: 72, alphaQuality: 88, yuv: "444" });
  encode(atlasNormal, FLORA_OUT, "flora.normal", { quality: 74, alphaQuality: 84, yuv: "444" });
}

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : "all";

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

if (only === "all" || only === "flora") {
  buildFloraAtlas();
  console.log("built 2048x1024 flora atlas");
}
