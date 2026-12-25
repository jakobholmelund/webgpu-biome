// The ferns' picture sheets (`packages/flora/src/assets/fern_<sheet>.{albedo,normal,alpha}.avif`) and the outlines of
// what is on them (`packages/flora/src/fernOutline.ts`), made from the raw leaflet pictures in `raw/`.
//
// Single leaflets are keyed, straightened and laid on the sheet; the whole fronds on it are then PUT TOGETHER from
// those same leaflets with the same spacing the geometry uses (`fernSheet.ts`), so a frond far off is the frond that
// stands close by. Every smaller copy (mip) is made here too and packed beside the sheet: the page only cuts them out,
// and each keeps the share of ground its leaflets cover, so ferns do not thin out with distance.
//
// Run: node tools/scans/ferns.mjs [sheet…]      (in packages/biome; needs `magick` and `avifenc`)

import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "../../../flora/src/fernSheet.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const RAW = join(ROOT, "tools/scans/raw");
const OUT = join(ROOT, "../flora/src/assets");
const TMP = join(ROOT, "node_modules/.cache/biome-scans-tmp");
mkdirSync(TMP, { recursive: true });
const N = S.FERN_SHEET_SIZE, PAD = S.FERN_CELL_PAD * N, OUTLINE = 9;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lin = (s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
const srgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.max(0, l) ** (1 / 2.4) - 0.055);

/** Premultiplied linear RGBA and a height (also times alpha): five floats a texel. */
class Pic {
  constructor(w, h) { this.w = w; this.h = h; this.d = new Float32Array(w * h * 5); }
}

function readRaw(file) {
  const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", file]).toString().trim().split(" ").map(Number);
  const b = execFileSync("magick", [file, "-depth", "8", "rgb:-"], { maxBuffer: 1 << 29 });
  return { w, h, b };
}

/** Cut a picture from its flat ground. `flip` puts row 0 at the bottom, `turn` lays an upright plant along x. */
function key(file, { ground = "magenta", turn = false, x0 = 0, x1 = 1, green = false } = {}) {
  const { w, h, b } = readRaw(join(RAW, file));
  const at = Math.round(x0 * w), cw = Math.round((x1 - x0) * w);
  const p = turn ? new Pic(h, cw) : new Pic(cw, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < cw; x++) {
    const i = (y * w + x + at) * 3, r = b[i] / 255, g = b[i + 1] / 255, bl = b[i + 2] / 255;
    // How much of the texel is ground: pure ground gives 1, leaf gives 0 or less.
    const m = ground === "magenta" ? Math.min(r, bl) - g : Math.min(g, bl) - r;
    let a = clamp01((1 - m) / 1.02 * 1.12 - 0.1);
    if (m > 0.62) a *= clamp01((0.95 - m) / 0.33);
    if (a < 0.04) a = 0;
    const k = ground === "magenta" ? [1, 0, 1] : [0, 1, 1];
    const un = (c, kc) => clamp01((c - (1 - a) * kc) / Math.max(a, 0.2));
    let R = un(r, k[0]), G = un(g, k[1]), B = un(bl, k[2]);
    // What is left of the ground's colour in the edges: no leaf here is pink, and none is cyan.
    if (ground === "magenta") { B = Math.min(B, Math.max(G * 0.92, R * 0.62)); if (a < 0.98) R = Math.min(R, Math.max(G * 1.02, r * a + G * (1 - a) * 1.02)); }
    else { B = Math.min(B, Math.max(R, G * 0.75)); if (a < 0.98) G = Math.min(G, R * 1.35 + 0.02); }
    const o = turn ? (x * h + (h - 1 - y)) * 5 : ((h - 1 - y) * cw + x) * 5;
    const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    p.d[o] = lin(R) * a; p.d[o + 1] = lin(G) * a; p.d[o + 2] = lin(B) * a; p.d[o + 3] = a; p.d[o + 4] = L * a;
  }
  // The rim of a leaf still holds some of the ground's red: there a green leaf takes the green of what lies inside it.
  if (green) {
    const A = new Float32Array(p.w * p.h); for (let i = 0; i < A.length; i++) A[i] = p.d[i * 5 + 3];
    const soft = blur(A, p.w, p.h, 3);
    for (let i = 0; i < A.length; i++) if (A[i] > 0) { const o = i * 5, rim = clamp01((0.97 - soft[i]) / 0.25), top = p.d[o + 1] * 0.72; if (p.d[o] > top) p.d[o] += (top - p.d[o]) * rim; if (p.d[o + 2] > p.d[o + 1] * 0.42) p.d[o + 2] += (p.d[o + 1] * 0.42 - p.d[o + 2]) * rim; }
  }
  return p;
}

/** The plant's own box and the line its midrib runs on, from the stalk's cut end to the tip. */
function frame(p, y0 = 0, y1 = p.h) {
  let lo = p.w, hi = 0, top = y0, bot = y1;
  for (let y = y0; y < y1; y++) for (let x = 0; x < p.w; x++) if (p.d[(y * p.w + x) * 5 + 3] > 0.5) { lo = Math.min(lo, x); hi = Math.max(hi, x); bot = Math.min(bot, y); top = Math.max(top, y); }
  const mean = (a, b) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = a; x < b; x++) { const q = p.d[(y * p.w + x) * 5 + 3]; s += q * y; n += q; } return s / Math.max(n, 1e-6); };
  return { lo, hi, top, bot, foot: mean(lo, lo + 5), tip: mean(hi - 5, hi + 1), len: hi - lo };
}

/** Rows of separate leaflets in one picture, from the bottom up. */
function rows(p) {
  const out = []; let from = -1;
  for (let y = 0; y <= p.h; y++) {
    let n = 0; if (y < p.h) for (let x = 0; x < p.w; x++) if (p.d[(y * p.w + x) * 5 + 3] > 0.5) n++;
    if (n > 3 && from < 0) from = y;
    if (n <= 3 && from >= 0) { if (y - from > 40) out.push([from, y]); from = -1; }
  }
  return out;
}

const halved = (p) => {
  const q = new Pic(p.w >> 1, p.h >> 1);
  for (let y = 0; y < q.h; y++) for (let x = 0; x < q.w; x++) for (let c = 0; c < 5; c++) {
    const i = (y * 2 * p.w + x * 2) * 5 + c;
    q.d[(y * q.w + x) * 5 + c] = (p.d[i] + p.d[i + 5] + p.d[i + p.w * 5] + p.d[i + p.w * 5 + 5]) / 4;
  }
  return q;
};

/** A leaflet ready to be laid down: its smaller copies, its foot, tip and length. */
function leaflet(p, y0, y1) {
  const f = frame(p, y0, y1), levels = [p];
  while (levels.at(-1).w > 64) levels.push(halved(levels.at(-1)));
  return { levels, f, y0: y0 ?? 0, y1: y1 ?? p.h };
}

/** Lay leaflet `lf` on `dst`: foot at (x, y), `len` texels long, turned `a` rad, `wide` times its own width, `side` -1 mirrors it. */
function lay(dst, lf, x, y, a, len, wide = 1, side = 1, box = [0, 0, dst.w, dst.h], tone = 1, curl = 0) {
  const { f } = lf, k = f.len / len;
  const lv = Math.max(0, Math.min(lf.levels.length - 1, Math.floor(Math.log2(Math.max(k, 1)) + 0.35))), src = lf.levels[lv], div = 2 ** lv;
  const ca = Math.cos(a), sa = Math.sin(a), half = Math.max(f.top - f.foot, f.foot - f.bot) / k * wide + 3, slope = (f.tip - f.foot) / f.len;
  const reach = Math.hypot(len + 4, half);
  const X0 = Math.max(box[0], Math.floor(x - reach)), X1 = Math.min(box[2], Math.ceil(x + reach)), Y0 = Math.max(box[1], Math.floor(y - reach)), Y1 = Math.min(box[3], Math.ceil(y + reach));
  const acc = new Float32Array(5);
  for (let py = Y0; py < Y1; py++) for (let px = X0; px < X1; px++) {
    acc.fill(0);
    for (let s = 0; s < 4; s++) {
      const dx = px + 0.25 + (s & 1) * 0.5 - x, dy = py + 0.25 + (s >> 1) * 0.5 - y;
      let u = dx * ca + dy * sa, v = (-dx * sa + dy * ca);
      v -= curl * u * u / len;
      if (u < -3 || u > len + 3 || Math.abs(v) > half) continue;
      const sy = f.foot + slope * u * k + (v * side * k) / wide;
      if (sy < lf.y0 || sy > lf.y1) continue;
      const fx = (f.lo + u * k) / div - 0.5, fy = sy / div - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const xx = ix + i, yy = iy + j; if (xx < 0 || yy < 0 || xx >= src.w || yy >= src.h) continue;
        const wt = (i ? tx : 1 - tx) * (j ? ty : 1 - ty) * 0.25, o = (yy * src.w + xx) * 5;
        for (let c = 0; c < 5; c++) acc[c] += src.d[o + c] * wt;
      }
    }
    if (acc[3] < 0.003) continue;
    const o = (py * dst.w + px) * 5, keep = 1 - acc[3];
    for (let c = 0; c < 5; c++) dst.d[o + c] = dst.d[o + c] * keep + acc[c] * (c < 3 ? tone : 1);
    // (A leaflet on top of another also stands higher, so its edge catches the light.)
    dst.d[o + 4] += acc[3] * 0.05;
  }
}

function stalk(dst, x0, x1, y, w0, w1, col, box) {
  for (let px = Math.floor(x0); px < x1; px++) {
    const t = (px - x0) / (x1 - x0), w = w0 + (w1 - w0) * t;
    for (let py = Math.floor(y - w); py <= y + w; py++) {
      if (py < box[1] || py >= box[3]) continue;
      const a = clamp01(w / 2 + 0.5 - Math.abs(py + 0.5 - y)), o = (py * dst.w + px) * 5;
      for (let c = 0; c < 3; c++) dst.d[o + c] = dst.d[o + c] * (1 - a) + col[c] * a;
      dst.d[o + 3] = dst.d[o + 3] * (1 - a) + a; dst.d[o + 4] = dst.d[o + 4] * (1 - a) + a * 0.75;
    }
  }
}

/** The same leaflet withered: its own light and dark in another colour (for a plant without a raw picture of its dead leaf). */
function withered(lf, [r, g, b]) {
  const levels = lf.levels.map((p) => { const q = new Pic(p.w, p.h); q.d.set(p.d); for (let i = 0; i < q.d.length; i += 5) { const L = 0.2126 * q.d[i] + 0.7152 * q.d[i + 1] + 0.0722 * q.d[i + 2]; q.d[i] = L * r; q.d[i + 1] = L * g; q.d[i + 2] = L * b; } return q; });
  return { ...lf, levels };
}

/** Bring leaflets from different pictures to one green: `k` of the way to `to` (linear), each keeping its own light and dark. */
function matched(set, to, k = 0.85) {
  const out = {};
  for (const [name, lf] of Object.entries(set)) {
    const p = lf.levels[Math.min(2, lf.levels.length - 1)], sum = [0, 0, 0]; let n = 0;
    for (let y = Math.floor(lf.y0 * p.h / lf.levels[0].h); y < Math.ceil(lf.y1 * p.h / lf.levels[0].h); y++) for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * 5; n += p.d[i + 3]; for (let c = 0; c < 3; c++) sum[c] += p.d[i + c]; }
    const gain = sum.map((v, c) => 1 + ((to[c] * n) / v - 1) * k);
    out[name] = { ...lf, levels: lf.levels.map((q) => { const r = new Pic(q.w, q.h); r.d.set(q.d); for (let i = 0; i < r.d.length; i += 5) for (let c = 0; c < 3; c++) r.d[i + c] *= gain[c]; return r; }) };
  }
  return out;
}

/** Takes the light and dark bands across a strap out of its picture (`k` of the way): its waves are in the geometry, and lit there. */
function even(lf, k = 0.8) {
  const levels = lf.levels.map((q) => {
    const r = new Pic(q.w, q.h), lum = new Float32Array(q.w), wt = new Float32Array(q.w); r.d.set(q.d);
    const y0 = Math.floor(lf.y0 * q.h / lf.levels[0].h), y1 = Math.ceil(lf.y1 * q.h / lf.levels[0].h), wide = Math.max(1, Math.round(q.w / 90));
    for (let y = y0; y < y1; y++) for (let x = 0; x < q.w; x++) { const i = (y * q.w + x) * 5, L = 0.2126 * r.d[i] + 0.7152 * r.d[i + 1] + 0.0722 * r.d[i + 2]; lum[x] += L; wt[x] += r.d[i + 3]; }
    const all = lum.reduce((a, b) => a + b, 0) / Math.max(1e-6, wt.reduce((a, b) => a + b, 0));
    // (Each side of the midrib has bands of its own.)
    const mid = (y0 + y1) / 2, half = [new Float32Array(q.w * 2), new Float32Array(q.w * 2)];
    for (let y = y0; y < y1; y++) for (let x = 0; x < q.w; x++) { const i = (y * q.w + x) * 5, h = half[y < mid ? 0 : 1]; h[x * 2] += 0.2126 * r.d[i] + 0.7152 * r.d[i + 1] + 0.0722 * r.d[i + 2]; h[x * 2 + 1] += r.d[i + 3]; }
    const gain = half.map((h) => Float32Array.from({ length: q.w }, (_, x) => { let a = 0, b = 0; for (let j = -wide; j <= wide; j++) { const X = Math.min(q.w - 1, Math.max(0, x + j)); a += h[X * 2]; b += h[X * 2 + 1]; } return b > 0.5 ? (all / Math.max(1e-4, a / b)) ** k : 1; }));
    for (let y = y0; y < y1; y++) for (let x = 0; x < q.w; x++) { const i = (y * q.w + x) * 5, t = Math.min(1, Math.max(0, (y - mid) / (0.12 * (y1 - y0)) + 0.5)), g = gain[0][x] * (1 - t) + gain[1][x] * t; for (let c = 0; c < 3; c++) r.d[i + c] *= g; }
    return r;
  });
  return { ...lf, levels };
}

const RIB = { green: [0.23, 0.27, 0.085], dead: [0.16, 0.085, 0.035] };
const sheets = {
  lady() {
    const g = matched({ a: leaflet(key("fern_lady_pinna.jpg", { green: true })), b: leaflet(key("fern_male_pinna.jpg", { green: true })), c: leaflet(key("fern_male_pinna_old.jpg", { green: true })) }, [0.135, 0.205, 0.05]);
    const d = matched({ a: leaflet(key("fern_lady_pinna_dead.jpg")), b: leaflet(key("fern_lady_pinna_autumn.jpg")) }, [0.2, 0.115, 0.05], 0.7); d.c = d.a;
    return { green: g, dead: d, whole: { frond0: [S.ladySpots(0), S.LADY_TIP, 0.03], frond1: [S.ladySpots(1), S.LADY_TIP, -0.03] }, trans: [0.52, 0.95], relief: 3.4 };
  },
  bracken() {
    const g = matched({ a: leaflet(key("fern_bracken_leaflet.jpg", { x0: 0.062, green: true })) }, [0.1, 0.17, 0.042]); g.b = g.a;
    const d = { a: withered(g.a, [1.55, 0.66, 0.22]), b: withered(g.a, [1.35, 0.88, 0.38]) };
    return { green: g, dead: d, whole: { pinna: [S.brackenLeaflets(15), S.LEAFLET_TIP, 0.04], blade: [S.brackenSpots(), S.BRACKEN_TIP, 0.02] }, trans: [0.4, 0.8], relief: 3.6, stiff: true };
  },
  sword() {
    const p = key("fern_sword_pinnae.jpg"), r = rows(p), at = (i) => leaflet(p, r[i][0], r[i][1]);
    // (Rows from the bottom up: dead, yellow, then four green ones.)
    return { green: { a: at(5), b: at(4), c: at(3), d: at(2) }, dead: matched({ a: at(0), b: at(1), c: at(0), d: at(1) }, [0.2, 0.118, 0.048], 0.8), whole: { frond0: [S.swordSpots(0), S.SWORD_TIP, 0.05], frond1: [S.swordSpots(1), S.SWORD_TIP, 0.05] }, trans: [0.18, 0.46], relief: 3 };
  },
  royal() {
    const g = { ...matched({ a: leaflet(key("royal_fern_frond.png", { ground: "cyan", turn: true, x0: 0, x1: 0.56 })) }, [0.095, 0.175, 0.045]), fertile: leaflet(key("royal_fern_frond.png", { ground: "cyan", turn: true, x0: 0.57, x1: 1 })) };
    return { green: g, dead: { a: withered(g.a, [2.1, 1.2, 0.34]), fertile: withered(g.fertile, [1.1, 0.95, 0.8]) }, whole: { frond0: [S.royalSpots(0), S.ROYAL_TIP, 0.03], frond1: [S.royalSpots(1), S.ROYAL_TIP, 0.03] }, trans: [0.45, 0.9], relief: 2.8 };
  },
  hart() {
    const p = key("fern_hartstongue_straps.jpg"), r = rows(p), at = (i) => leaflet(p, r[i][0], r[i][1]);
    return { green: matched({ a: even(at(2)), b: even(at(1)) }, [0.075, 0.155, 0.034]), dead: { a: at(0), b: at(0) }, whole: {}, trans: [0.24, 0.6], relief: 1.3 };
  },
};

/** Draw one cell; says how long its plant is on the sheet (in sheet units). */
function drawCell(dst, sheetId, spec, name, dead) {
  const c = S.FERN_SHEETS[sheetId].cells[name], off = dead ? S.FERN_SHEETS[sheetId].dead : [0, 0];
  const x = (c.x + off[0]) * N, y = (c.y + off[1]) * N, w = c.w * N, h = c.h * N, box = [x, y, x + w, y + h].map(Math.round), mid = y + h / 2;
  const set = dead ? spec.dead : spec.green;
  if (set[name]) {
    const f = set[name].f, half = Math.max(f.top - f.foot, f.foot - f.bot) / f.len, run = Math.min(w - 2 * PAD, (h / 2 - 3) / half);
    lay(dst, set[name], x + PAD, mid, 0, run, 1, 1, box);
    return run / N;
  }
  const [spots, tip, curl] = spec.whole[name], run0 = w - 2 * PAD;
  const pics = (s) => set[s.cell] ?? null;
  let reach = 0; for (const s of spots) reach = Math.max(reach, s.len * Math.sin(s.turn) + 0.03);
  const run = Math.min(run0, (h / 2 - 2) / reach), foot = x + PAD;
  // (`-side`: a leaflet's upper edge looks to the tip of what carries it, as in the geometry.)
  // Upper leaflets first: the lower ones lie over them, as on the plant.
  for (const s of [...spots].sort((a, b) => b.t - a.t)) {
    const px = foot + s.t * run, a = s.side * s.turn, L = s.len * run, tone = 0.86 + 0.26 * s.luck;
    if (s.cell === "pinna") {
      const sub = dead ? spec.pinnaDead : spec.pinnaGreen;
      lay(dst, sub, px, mid, a, L, s.wide, -s.side, box, tone, -s.side * 0.05);
    } else lay(dst, pics(s), px, mid, a, L, s.wide, -s.side, box, tone, -s.side * curl * 2);
  }
  lay(dst, set[tip.cell], foot + tip.from * run, mid, 0, tip.len * run, tip.wide, 1, box);
  stalk(dst, foot, foot + run * 0.96, mid, name === "blade" ? 3.2 : 2.6, 0.7, dead ? RIB.dead : RIB.green, box);
  return run / N;
}

/** A piece of the sheet as a leaflet of its own (bracken's side branches, laid on the blade). */
function cut(dst, sheetId, name, dead, run) {
  const c = S.FERN_SHEETS[sheetId].cells[name], off = dead ? S.FERN_SHEETS[sheetId].dead : [0, 0];
  const x = Math.round((c.x + off[0]) * N), y = Math.round((c.y + off[1]) * N), w = Math.round(c.w * N), h = Math.round(c.h * N), p = new Pic(w, h);
  for (let j = 0; j < h; j++) p.d.set(dst.d.subarray(((y + j) * N + x) * 5, ((y + j) * N + x + w) * 5), j * w * 5);
  const lf = leaflet(p); lf.f.foot = h / 2; lf.f.tip = h / 2; lf.f.lo = PAD; lf.f.len = run * N; return lf;
}

/** How far the plant reaches above and below its midrib, at nine places along it, in lengths of itself. */
function outline(dst, sheetId, name, run) {
  const c = S.FERN_SHEETS[sheetId].cells[name], dead = S.FERN_SHEETS[sheetId].dead, up = [], down = [];
  for (let k = 0; k < OUTLINE; k++) {
    let hi = 0, lo = 0;
    for (const off of [[0, 0], dead]) {
      const x0 = (c.x + off[0]) * N + PAD, mid = (c.y + off[1] + c.h / 2) * N, step = (run * N) / (OUTLINE - 1);
      for (let x = Math.max((c.x + off[0]) * N, Math.floor(x0 + (k - 0.62) * step)); x < Math.min((c.x + off[0] + c.w) * N, x0 + (k + 0.62) * step); x++) for (let y = Math.round((c.y + off[1]) * N); y < Math.round((c.y + off[1] + c.h) * N); y++) if (dst.d[(y * N + x) * 5 + 3] > 0.3) { hi = Math.max(hi, y + 1 - mid); lo = Math.max(lo, mid - y); }
    }
    // (A little room round it, but never past the cell's own edge: the next picture starts there.)
    const most = (c.h / 2) * N - 0.5, room = (r) => +(Math.min(most, r + 1.5) / (run * N)).toFixed(4);
    up.push(room(hi)); down.push(room(lo));
  }
  return { run: +run.toFixed(5), up, down };
}

function blur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) { let s = 0; for (let k = -r; k <= r; k++) s += src[y * w + Math.min(w - 1, Math.max(0, k))]; for (let x = 0; x < w; x++) { tmp[y * w + x] = s / n; s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)]; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x]; for (let y = 0; y < h; y++) { out[y * w + x] = s / n; s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; } }
  return out;
}

function finish(id, dst, spec) {
  const n = N * N, alpha = new Float32Array(n), height = new Float32Array(n);
  // Fill the ground with the nearest leaf colour, smeared outward level by level (no dark or pink rims when it is made small).
  const fill = [dst]; while (fill.at(-1).w > 2) fill.push(halved(fill.at(-1)));
  const col = new Float32Array(n * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x; alpha[i] = clamp01(dst.d[i * 5 + 3]);
    for (let l = 0; l < fill.length; l++) {
      const f = fill[l], o = (Math.min(f.h - 1, y >> l) * f.w + Math.min(f.w - 1, x >> l)) * 5, a = f.d[o + 3];
      if (a > (l ? 0.02 : 0.35)) { for (let c = 0; c < 3; c++) col[i * 3 + c] = f.d[o + c] / a; height[i] = f.d[o + 4] / a; break; }
    }
  }
  // Relief: the veins and lobes from the picture's own light and dark, over a leaflet that is a little domed.
  const fine = blur(height, N, N, 1), broad = blur(height, N, N, 7), dome = blur(alpha, N, N, 4), dome2 = blur(alpha, N, N, 9);
  const H = new Float32Array(n); for (let i = 0; i < n; i++) H[i] = (fine[i] - broad[i]) * 3.2 + dome[i] * 0.9 + dome2[i] * 0.7;
  const nrm = new Float32Array(n * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = H[y * N + Math.min(N - 1, x + 1)] - H[y * N + Math.max(0, x - 1)], dy = H[Math.min(N - 1, y + 1) * N + x] - H[Math.max(0, y - 1) * N + x];
    const X = -dx * spec.relief * 0.5, Y = -dy * spec.relief * 0.5, k = 1 / Math.hypot(X, Y, 1);
    nrm[i * 3] = X * k; nrm[i * 3 + 1] = Y * k;
    // What passes light: thin blade much, veins and stalks little.
    const [lo, hi] = spec.trans, L = 0.2126 * col[i * 3] + 0.7152 * col[i * 3 + 1] + 0.0722 * col[i * 3 + 2];
    let t = lo + (hi - lo) * clamp01(0.55 + (fine[i] - broad[i]) * 3 + (L - 0.12) * 1.6);
    for (const [name, c] of Object.entries(S.FERN_SHEETS[id].cells)) for (const off of [[0, 0], S.FERN_SHEETS[id].dead]) {
      const u = x / N - c.x - off[0], v = y / N - c.y - off[1]; if (u < 0 || v < 0 || u >= c.w || v >= c.h) continue;
      const d = Math.abs(v - c.h / 2) * N; t *= 1 - 0.75 * Math.exp(-((d / (name.length > 1 ? 1.6 : 2.6)) ** 2));
    }
    nrm[i * 3 + 2] = t;
  }
  // The sheet and all its smaller copies in one picture, the small ones stacked in a column at its right.
  const W = N * 1.5, colB = Buffer.alloc(W * N * 3), nrmB = Buffer.alloc(W * N * 3, 128), alB = Buffer.alloc(W * N);
  let lvC = Float32Array.from(col), lvN = nrm, lvA = alpha, size = N, ox = 0, oy = 0;
  const cells = Object.values(S.FERN_SHEETS[id].cells).flatMap((c) => [[c.x, c.y, c.w, c.h], [c.x + S.FERN_SHEETS[id].dead[0], c.y + S.FERN_SHEETS[id].dead[1], c.w, c.h]]);
  const share = (A, s, [cx, cy, cw, ch], k = 1) => { let m = 0, t = 0; for (let y = Math.round(cy * s); y < Math.round((cy + ch) * s); y++) for (let x = Math.round(cx * s); x < Math.round((cx + cw) * s); x++) { m += clamp01((clamp01(A[y * s + x] * k) - 0.5) * 2 + 0.5); t++; } return m / Math.max(t, 1); };
  // Made small, the gaps between a leaflet's lobes close (what one sees through them is more fern): the cover aimed at
  // goes from the picture's own to that of the same shape with its narrow gaps filled.
  const grown = (A, r, most) => {
    const side = (src, along) => { const o = new Float32Array(n); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = most ? 0 : 1; for (let d = -r; d <= r; d++) { const a = along ? src[y * N + Math.min(N - 1, Math.max(0, x + d))] : src[Math.min(N - 1, Math.max(0, y + d)) * N + x]; v = most ? Math.max(v, a) : Math.min(v, a); } o[y * N + x] = v; } return o; };
    return side(side(A, true), false);
  };
  // (Less so in the pictures of whole fronds: the gaps between their leaflets are the leaflet cards' own, and stay.)
  const pace = Object.keys(S.FERN_SHEETS[id].cells).flatMap((n) => { const p = /^(frond|blade|pinna)/.test(n) ? 0.08 : 0.3; return [p, p]; });
  const shut = grown(grown(alpha, 6, true), 6, false), want = cells.map((c) => share(alpha, N, c)), full = cells.map((c) => share(shut, N, c));
  while (size >= 16) {
    let shown = lvA;
    if (size < N) {
      shown = Float32Array.from(lvA);
      cells.forEach((c, ci) => {
        const lv = Math.log2(N / size), aim = want[ci] + (full[ci] - want[ci]) * Math.min(1, pace[ci] * lv);
        let lo = 0.6, hi = 5; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (share(lvA, size, c, m) < aim) lo = m; else hi = m; }
        const [cx, cy, cw, ch] = c; for (let y = Math.round(cy * size); y < Math.round((cy + ch) * size); y++) for (let x = Math.round(cx * size); x < Math.round((cx + cw) * size); x++) shown[y * size + x] = clamp01(lvA[y * size + x] * lo);
      });
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, o = (oy + y) * W + ox + x;
      for (let c = 0; c < 3; c++) colB[o * 3 + c] = Math.round(clamp01(srgb(lvC[i * 3 + c])) * 255);
      nrmB[o * 3] = Math.round((lvN[i * 3] * 0.5 + 0.5) * 255); nrmB[o * 3 + 1] = Math.round((lvN[i * 3 + 1] * 0.5 + 0.5) * 255); nrmB[o * 3 + 2] = Math.round(clamp01(lvN[i * 3 + 2]) * 255);
      alB[o] = Math.round(shown[i] * 255);
    }
    if (size === N) ox = N; else oy += size;
    const s2 = size >> 1, C = new Float32Array(s2 * s2 * 3), M = new Float32Array(s2 * s2 * 3), A = new Float32Array(s2 * s2);
    for (let y = 0; y < s2; y++) for (let x = 0; x < s2; x++) {
      let wa = 0; const o = y * s2 + x;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const q = (y * 2 + j) * size + x * 2 + i, a = lvA[q] + 0.01; wa += a; A[o] += lvA[q] / 4; for (let c = 0; c < 3; c++) { C[o * 3 + c] += lvC[q * 3 + c] * a; M[o * 3 + c] += lvN[q * 3 + c] * a; } }
      for (let c = 0; c < 3; c++) { C[o * 3 + c] /= wa; M[o * 3 + c] /= wa; }
    }
    lvC = C; lvN = M; lvA = A; size = s2;
  }
  const put = (kind, buf, fmt, args) => {
    const png = join(TMP, `fern_${id}_${kind}.png`), out = join(OUT, `fern_${id}.${kind}.avif`);
    execFileSync("magick", ["-size", `${W}x${N}`, "-depth", "8", `${fmt}:-`, "-strip", png], { input: buf });
    execFileSync("avifenc", ["-j", "6", "-s", "4", ...args, "--ignore-exif", "--ignore-xmp", png, out], { stdio: "ignore" });
    return Math.round(statSync(out).size / 1024);
  };
  const kb = [put("albedo", colB, "rgb", ["-q", "62", "--yuv", "420"]), put("normal", nrmB, "rgb", ["-q", "58", "--yuv", "444"]), put("alpha", alB, "gray", ["-q", "60", "--yuv", "400"])];
  console.log(`${id}: ${kb.join(" + ")} KB`);
}

const outlineFile = join(ROOT, "../flora/src/fernOutline.ts");
let outlines = {};
try { outlines = structuredClone((await import(outlineFile)).FERN_OUTLINES); } catch { /* first run */ }
const only = process.argv.slice(2);
for (const [id, make] of Object.entries(sheets)) {
  if (only.length && !only.includes(id)) continue;
  const spec = make(), dst = new Pic(N, N), order = Object.keys(S.FERN_SHEETS[id].cells);
  outlines[id] = {};
  for (const name of order) {
    let run = 0;
    for (const dead of [false, true]) {
      run = drawCell(dst, id, spec, name, dead);
      if (name === "pinna") { if (dead) spec.pinnaDead = cut(dst, id, name, true, run); else spec.pinnaGreen = cut(dst, id, name, false, run); }
    }
    outlines[id][name] = outline(dst, id, name, run);
  }
  finish(id, dst, spec);
}
writeFileSync(outlineFile, `// Made by packages/biome/tools/scans/ferns.mjs. How long each picture's plant is on its sheet (\`run\`, sheet units) and how
// far it reaches above and below its midrib at nine places from foot to tip, in lengths of itself.
export interface FernOutline { readonly run: number; readonly up: readonly number[]; readonly down: readonly number[] }
export const FERN_OUTLINES: Readonly<Record<string, Readonly<Record<string, FernOutline>>>> = {
${Object.entries(outlines).map(([id, cells]) => `  ${id}: {\n${Object.entries(cells).map(([n, o]) => `    ${n}: { run: ${o.run}, up: [${o.up.join(", ")}], down: [${o.down.join(", ")}] },`).join("\n")}\n  },`).join("\n")}
};
`);
