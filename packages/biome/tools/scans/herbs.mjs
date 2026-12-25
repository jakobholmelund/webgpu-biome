// The tall herbs' pictures for `webgpu-flora` (src/herbs.ts): cuts each leaf, flower and stem out of its raw picture
// and lays it on a sheet of 512 x 512, with a sheet of 256 x 256 beside it for the bumps. What lies where, how wide it
// is for its height and its mean colour go into src/herbCells.ts, which this writes: do not edit that file by hand.
//
// Run: node tools/scans/herbs.mjs [sheet ...]     (no sheet: all of them)

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = join(HERE, "raw"), OUT = join(HERE, "../../../flora/src/assets"), TABLE = join(HERE, "../../../flora/src/herbCells.ts");
const TMP = mkdtempSync(join(tmpdir(), "herbs-"));
const S = 512;

// A piece: [name, raw picture, which part of it counted from the left ("all": everything in it), [x, y, w, h] on the sheet
// (y from the top, sides powers of two), options]. `strip`: a stem, each row stretched to the full width, opaque.
// `tint`: the picture came out darker or greyer than the plant in the open. `fill`: a skin to wrap round a body, no clear parts. `white`: a white flower, a last blush of the backdrop is taken out. `leafy`: a stem among leaves no redder than this many times its green. `cut`: [x0, y0, x1, y1] of the part to use, 0 to 1.
const SHEETS = {
  stems: [
    ["stemUmbel", "herb_stems", 0, [0, 0, 64, 512], { strip: true }],
    ["stemNettle", "herb_stems", 1, [64, 0, 64, 512], { strip: true, tint: [1.25, 1.6, 1.2] }],
    ["stemCane", "herb_stems", 2, [128, 0, 64, 512], { strip: true }],
    ["stemWood", "herb_stems", 3, [192, 0, 64, 512], { strip: true }],
    ["leafIvyA", "climbing_ivy_leaf", 0, [256, 0, 128, 256], { tint: [1.15, 1.15, 1.1] }],
    ["leafIvyB", "climbing_ivy_leaf", 1, [384, 0, 128, 256], { tint: [1.15, 1.15, 1.1] }],
    ["leafRamsons", "bluebell_ramsons_leaf", 2, [256, 256, 128, 256], {}],
    ["leafSorrel", "wood_sorrel_leaf", 0, [384, 256, 128, 128], {}],
    ["leafAnemone", "anemone_cloudberry_leaf", 0, [384, 384, 128, 128], {}],
  ],
  umbel: [
    ["umbelTop", "herb_umbel_top", "all", [0, 0, 256, 256], { white: true, tint: [0.84, 0.85, 0.8] }],
    ["umbellet", "herb_umbellet", "all", [256, 0, 256, 256], { white: true, tint: [0.84, 0.85, 0.8] }],
    ["umbelSide", "herb_umbel_side", "all", [0, 256, 256, 256], { white: true, tint: [0.84, 0.85, 0.8], cut: [0, 0, 1, 0.5] }],
    ["leafUmbel", "herb_parsley_leaf", "all", [256, 256, 256, 256], {}],
  ],
  iris: [
    ["bladeIrisA", "herb_iris_blades", 0, [0, 0, 64, 512], {}],
    ["bladeIrisB", "herb_iris_blades", 1, [64, 0, 64, 512], {}],
    ["bladeIrisC", "herb_iris_blades", 2, [128, 0, 64, 512], {}],
    ["bladeIrisD", "herb_iris_blades", 3, [192, 0, 64, 512], {}],
    ["irisFall", "herb_iris_fall", "all", [256, 0, 256, 256], {}],
    ["irisFlower", "herb_iris_flower", "all", [256, 256, 256, 256], {}],
  ],
  reed: [
    ["bladeReedA", "herb_reed_blades", 0, [0, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedB", "herb_reed_blades", 1, [64, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedC", "herb_reed_blades", 2, [128, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedD", "herb_reed_blades", 3, [192, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["reedHead", "herb_reed_head", "all", [256, 0, 128, 512], { strip: true }],
    ["reedSide", "herb_reed_head", "all", [384, 0, 64, 512], {}],
  ],
  nettle: [
    ["leafNettleA", "herb_nettle_leaf", 0, [0, 0, 256, 256], { tint: [1.6, 1.5, 1.05] }],
    ["leafNettleB", "herb_nettle_leaf", 1, [256, 0, 256, 256], { tint: [1.6, 1.5, 1.05] }],
    ["nettleTassel", "herb_nettle_tassel", "all", [0, 256, 256, 256], { tint: [0.4, 0.56, 0.4], cut: [0.27, 0.1, 0.73, 1] }],
    ["nettleSide", "herb_nettle_side", "all", [256, 256, 128, 256], { tint: [0.54, 0.74, 0.5] }],
  ],
  foxglove: [
    ["leafFoxglove", "foxglove_leaf", "all", [0, 0, 128, 256], {}],
    ["foxgloveMouth", "herb_foxglove_mouth", "all", [0, 256, 128, 128], {}],
    ["foxgloveSpire", "herb_foxglove_spire", "all", [128, 0, 128, 512], {}],
    ["foxgloveBell", "herb_foxglove_bell", "all", [256, 0, 256, 512], { cut: [0.05, 0.22, 0.6, 0.84], fill: true }],
  ],
  bramble: [
    ["leafletBrambleA", "herb_bramble_leaflet", 0, [0, 0, 128, 256], { tint: [1.45, 1.4, 1.1] }],
    ["leafletBrambleB", "herb_bramble_leaflet", 1, [128, 0, 128, 256], { tint: [1.45, 1.4, 1.1] }],
    ["leafletBrambleC", "herb_bramble_leaflet", 2, [256, 0, 128, 256], { tint: [1.35, 1.3, 1.1] }],
    ["brambleSpray", "herb_bramble_spray", "all", [384, 0, 128, 256], { tint: [1.35, 1.4, 1.2], leafy: 1.0 }],
    ["brambleFlower", "herb_bramble_flower", "all", [0, 256, 256, 256], {}],
    ["brambleBerries", "herb_bramble_berries", "all", [256, 256, 256, 256], {}],
  ],
  lily: [
    ["lilyPad", "herb_lily_pad", "all", [0, 0, 512, 512], {}],
  ],
  lilyFlower: [
    ["lilyFlower", "herb_lily_flower", "all", [0, 0, 256, 256], {}],
    ["lilyPetal", "herb_lily_petal", "all", [256, 0, 128, 256], {}],
    ["lilyHeart", "herb_lily_flower", "all", [384, 0, 128, 128], { cut: [0.35, 0.35, 0.65, 0.65] }],
  ],
  floor: [
    ["leafClover", "herb_clover_leaf", "all", [0, 0, 256, 256], { cut: [0, 0, 1, 0.84] }],
    ["cloverFlower", "herb_clover_flower", "all", [256, 0, 128, 256], {}],
    ["leafMercuryA", "herb_mercury_leaf", 0, [0, 256, 128, 256], { tint: [1.7, 1.65, 1.3] }],
    ["leafMercuryB", "herb_mercury_leaf", 1, [128, 256, 128, 256], { tint: [1.8, 1.75, 1.3] }],
  ],
  shrub: [
    ["leafHazelA", "herb_hazel_leaf", 0, [0, 0, 128, 256], { tint: [1.3, 1.3, 1.2] }],
    ["leafHazelB", "herb_hazel_leaf", 1, [128, 0, 128, 256], { tint: [1.0, 1.05, 0.8] }],
    ["hazelSpray", "herb_hazel_spray", "all", [256, 0, 256, 256], { tint: [1.15, 1.15, 1.15] }],
    ["leafRose", "herb_rose_leaf", "all", [0, 256, 128, 256], { tint: [0.86, 1.02, 0.95] }],
    ["roseSpray", "herb_rose_spray", "all", [128, 256, 128, 256], { tint: [0.92, 1.1, 1.0], leafy: 0.95 }],
    ["roseFlower", "herb_rose_flower", "all", [256, 256, 256, 256], {}],
  ],
  meadow: [
    ["daisyFlower", "herb_daisy_flower", "all", [0, 0, 256, 256], {}],
    ["campionFlower", "herb_campion_flower", "all", [256, 0, 128, 128], {}],
    ["leafDaisyA", "herb_daisy_leaves", 0, [384, 0, 64, 256], { tint: [1.25, 1.35, 1.2] }],
    ["leafDaisyB", "herb_daisy_leaves", 1, [448, 0, 64, 256], { tint: [1.35, 1.45, 1.2] }],
    ["meadowsweet", "herb_meadowsweet", "all", [0, 256, 256, 256], { white: true }],
    ["thistleHead", "herb_thistle_head", "all", [256, 128, 128, 128], {}],
    ["leafThistle", "herb_thistle_leaf", "all", [256, 256, 256, 256], { tint: [1.1, 1.2, 1.0] }],
  ],
  dock: [
    ["dockSpike", "herb_dock_spike", "all", [0, 0, 128, 512], { tint: [0.86, 1.18, 0.98] }],
    ["leafDock", "herb_dock_leaf", "all", [128, 0, 256, 512], { tint: [0.68, 0.8, 0.66] }],
  ],
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const toLinear = (s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
const toSrgb = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.max(0, l) ** (1 / 2.4) - 0.055);

/** A raw picture, cut from its flat backdrop: linear colour and alpha, and its parts from left to right. */
const cutouts = new Map();
function cutout(name) {
  if (cutouts.has(name)) return cutouts.get(name);
  const file = [".jpg", ".png"].map((e) => join(RAW, name + e)).find(existsSync);
  if (!file) return null;
  const W = 1024, n = W * W, buf = execFileSync("magick", [file, "-resize", `${W}x${W}!`, "-depth", "8", "rgb:-"], { maxBuffer: 1 << 28 });
  // The backdrop as it is in this picture: the middle value along its rim.
  const rim = [[], [], []];
  for (let i = 0; i < W; i += 3) for (const k of [i + W * 3, i + W * (W - 4), 3 + W * i, W - 4 + W * i]) for (let c = 0; c < 3; c++) rim[c].push(buf[k * 3 + c] / 255);
  const back = rim.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  const rgb = new Float32Array(n * 3), alpha = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const p = [buf[k * 3] / 255, buf[k * 3 + 1] / 255, buf[k * 3 + 2] / 255];
    // The least a thing in front must cover for the backdrop to look like this through it.
    let least = 0;
    for (let c = 0; c < 3; c++) least = Math.max(least, p[c] > back[c] ? (p[c] - back[c]) / Math.max(0.12, 1 - back[c]) : (back[c] - p[c]) / Math.max(0.12, back[c]));
    const a = clamp01((least - 0.1) / 0.5);
    alpha[k] = a;
    for (let c = 0; c < 3; c++) rgb[k * 3 + c] = toLinear(a > 0.02 ? clamp01((p[c] - (1 - a) * back[c]) / a) : 0);
  }
  // Parts: patches of the cut-out that hang together, looked for at a quarter of the size.
  const Q = W / 4, seen = new Int32Array(Q * Q), parts = [];
  const solid = (i, j) => alpha[(j * 4 + 2) * W + i * 4 + 2] > 0.35 || alpha[(j * 4 + 1) * W + i * 4 + 1] > 0.35;
  for (let s = 0; s < Q * Q; s++) {
    if (seen[s] || !solid(s % Q, (s / Q) | 0)) continue;
    const id = parts.length + 1, todo = [s], box = { id, size: 0, x0: Q, y0: Q, x1: 0, y1: 0 };
    seen[s] = id;
    while (todo.length) {
      const k = todo.pop(), i = k % Q, j = (k / Q) | 0;
      box.size++; box.x0 = Math.min(box.x0, i); box.x1 = Math.max(box.x1, i); box.y0 = Math.min(box.y0, j); box.y1 = Math.max(box.y1, j);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, q = b * Q + a;
        if (a >= 0 && b >= 0 && a < Q && b < Q && !seen[q] && solid(a, b)) { seen[q] = id; todo.push(q); }
      }
    }
    parts.push(box);
  }
  const most = Math.max(...parts.map((p) => p.size));
  const cut = { W, rgb, alpha, magenta: back[0] > 0.5, seen, Q, parts: parts.filter((p) => p.size > most * 0.12).sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1), all: parts.filter((p) => p.size > 6) };
  cutouts.set(name, cut);
  return cut;
}

/** One piece at its size on the sheet: linear colour spread out under the clear parts, and alpha. */
function piece([name, raw, part, [, , w, h], opt]) {
  const c = cutout(raw);
  if (!c) return null;
  const { W, Q } = c, boxes = part === "all" ? c.all : [c.parts[part]];
  if (!boxes[0]) throw new Error(`${name}: ${raw} has ${c.parts.length} parts, no part ${part}`);
  const ids = new Set(boxes.map((b) => b.id));
  let x0 = Math.min(...boxes.map((b) => b.x0)) * 4 - 3, x1 = Math.max(...boxes.map((b) => b.x1)) * 4 + 7, y0 = Math.min(...boxes.map((b) => b.y0)) * 4 - 3, y1 = Math.max(...boxes.map((b) => b.y1)) * 4 + 7;
  if (opt.cut) { const [a, b, d, e] = opt.cut, bw = x1 - x0, bh = y1 - y0; x1 = x0 + d * bw; x0 += a * bw; y1 = y0 + e * bh; y0 += b * bh; }
  const mine = (x, y) => { const q = c.seen[Math.min(Q - 1, y >> 2) * Q + Math.min(Q - 1, x >> 2)]; return q === 0 || ids.has(q); };
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= W || !mine(x, y) ? 0 : c.alpha[y * W + x]);
  // (A stem fills its strip: each row from its left side to its right.)
  const rows = [];
  if (opt.strip) {
    y0 = Math.max(2, y0); y1 = Math.min(W - 3, y1);
    for (let y = Math.floor(y0); y <= y1; y++) { let l = Math.floor(x0), r = Math.ceil(x1); while (l < r && at(l, y) < 0.9) l++; while (r > l && at(r, y) < 0.9) r--; rows.push([l + 1.5, Math.max(l + 3, r - 0.5)]); }
  }
  const m = opt.strip ? 0 : 3, rgb = new Float32Array(w * h * 3), alpha = new Float32Array(w * h), sub = 4;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let r = 0, g = 0, b = 0, sum = 0;
    for (let sj = 0; sj < sub; sj++) for (let si = 0; si < sub; si++) {
      const u = (i + (si + 0.5) / sub - m) / (w - 2 * m), v = (j + (sj + 0.5) / sub - m) / (h - 2 * m);
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      const y = Math.min(W - 1, Math.floor(y0 + v * (y1 - y0))), row = rows[y - Math.floor(y0)];
      const x = Math.floor(row ? row[0] + u * (row[1] - row[0]) : x0 + u * (x1 - x0)), a = row ? 1 : at(x, y), k = (y * W + x) * 3;
      if (a <= 0) continue;
      r += c.rgb[k] * a; g += c.rgb[k + 1] * a; b += c.rgb[k + 2] * a; sum += a;
    }
    const o = j * w + i;
    alpha[o] = opt.strip ? 1 : sum / (sub * sub);
    if (sum > 0) { rgb[o * 3] = r / sum; rgb[o * 3 + 1] = g / sum; rgb[o * 3 + 2] = b / sum; }
    // What the backdrop threw on it: pink from a magenta one, blue from a blue one.
    if (c.magenta) { const spill = Math.max(0, Math.min(rgb[o * 3], rgb[o * 3 + 2]) - rgb[o * 3 + 1]); rgb[o * 3] -= spill; rgb[o * 3 + 2] -= spill; }
    if (opt.leafy) rgb[o * 3] = Math.min(rgb[o * 3], rgb[o * 3 + 1] * opt.leafy);
    if (opt.white) rgb[o * 3] = Math.min(rgb[o * 3], rgb[o * 3 + 1] * 1.04);
    if (!c.magenta) rgb[o * 3 + 2] = Math.min(rgb[o * 3 + 2], Math.max(rgb[o * 3], rgb[o * 3 + 1]));
  }
  const mean = [0, 0, 0], tint = opt.tint ?? [1, 1, 1];
  let area = 0;
  for (let o = 0; o < w * h; o++) { const a = alpha[o] > 0.5 ? 1 : 0; area += a; for (let q = 0; q < 3; q++) mean[q] += rgb[o * 3 + q] * a; }
  for (let q = 0; q < 3; q++) mean[q] /= area || 1;
  // The rim still has some backdrop in it: it takes the colour of the whole texels beside it, and the clear part takes
  // the rim's, so that nothing shows where a texel is half clear. (A stalk too thin to have a whole middle keeps its own.)
  const near = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  const full = (i, j) => i < 0 || j < 0 || i >= w || j >= h || alpha[j * w + i] > 0.96;
  const known = Float32Array.from(alpha, (_, o) => (near.every(([di, dj]) => full((o % w) + di, ((o / w) | 0) + dj)) && alpha[o] > 0.96 ? 1 : 0));
  for (let pass = 0; pass < 28; pass++) {
    if (pass === 3) for (let o = 0; o < w * h; o++) if (alpha[o] > 0.35) known[o] = 1;
    const was = known.slice();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = j * w + i;
      if (was[o]) continue;
      let n = 0; const s = [0, 0, 0];
      for (const [di, dj] of near) { const a = i + di, b = j + dj, k = b * w + a; if (a >= 0 && b >= 0 && a < w && b < h && was[k]) { n++; for (let q = 0; q < 3; q++) s[q] += rgb[k * 3 + q]; } }
      if (n) { known[o] = 1; for (let q = 0; q < 3; q++) rgb[o * 3 + q] = s[q] / n; }
    }
  }
  for (let o = 0; o < w * h; o++) if (!known[o]) for (let q = 0; q < 3; q++) rgb[o * 3 + q] = mean[q];
  if (opt.fill) alpha.fill(1);
  if (opt.tint) for (let o = 0; o < w * h * 3; o++) rgb[o] *= opt.tint[o % 3];
  return { rgb, alpha, mean: mean.map((v, q) => v * tint[q]), aspect: (x1 - x0) / (y1 - y0) };
}

const blur = (src, w, h, r) => {
  let a = src;
  for (const along of [true, false]) {
    const b = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0; for (let d = -r; d <= r; d++) s += along ? a[j * w + Math.min(w - 1, Math.max(0, i + d))] : a[Math.min(h - 1, Math.max(0, j + d)) * w + i]; b[j * w + i] = s / (2 * r + 1); }
    a = b;
  }
  return a;
};

const save = (rgba, side, name, quality) => {
  const png = join(TMP, `${name}.png`);
  execFileSync("magick", ["-size", `${side}x${side}`, "-depth", "8", "rgba:-", "-strip", `png32:${png}`], { input: rgba });
  execFileSync("avifenc", ["-j", "4", "-s", "4", "-q", String(quality), "--qalpha", "90", "--yuv", "444", "--ignore-exif", "--ignore-xmp", png, join(OUT, `${name}.avif`)], { stdio: "ignore" });
};

const wanted = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const table = {};
if (existsSync(TABLE)) Object.assign(table, JSON.parse(readFileSync(TABLE, "utf8").match(/HERB_CELLS = (\{[\s\S]*?\n\}) as const/)?.[1].replace(/,(\s*[}\]])/g, "$1") ?? "{}"));
for (const [sheet, pieces] of Object.entries(SHEETS)) {
  if (wanted.length && !wanted.includes(sheet)) continue;
  const missing = pieces.filter((p) => !cutout(p[1]));
  if (missing.length) { console.log(`${sheet}: left out, no raw picture for ${missing.map((p) => p[1]).join(", ")}`); continue; }
  const albedo = Buffer.alloc(S * S * 4), bumps = Buffer.alloc((S / 2) ** 2 * 4, 128);
  for (const spec of pieces) {
    const [name, , , [x, y, w, h]] = spec, p = piece(spec);
    // (Rows run upward on the sheet, as v does.)
    const put = (i, j) => (S - 1 - (y + j)) * S + x + i;
    const light = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = j * w + i, k = put(i, j) * 4;
      for (let q = 0; q < 3; q++) albedo[k + q] = Math.round(clamp01(toSrgb(p.rgb[o * 3 + q])) * 255);
      albedo[k + 3] = Math.round(clamp01(p.alpha[o]) * 255);
      light[o] = toSrgb(0.3 * p.rgb[o * 3] + 0.59 * p.rgb[o * 3 + 1] + 0.11 * p.rgb[o * 3 + 2]);
    }
    // Bumps from light and dark: fine ones and broad ones together. Blue holds how deep in a fold a place is.
    const fine = blur(light, w, h, 1), broad = blur(light, w, h, 4), wide = blur(light, w, h, 10);
    for (let j = 0; j < h; j += 2) for (let i = 0; i < w; i += 2) {
      const d = (f, a, b) => f[Math.min(h - 1, Math.max(0, j + b)) * w + Math.min(w - 1, Math.max(0, i + a))];
      const nx = (d(fine, -2, 0) - d(fine, 2, 0)) * 2.2 + (d(broad, -4, 0) - d(broad, 4, 0)) * 2.2, ny = (d(fine, 0, 2) - d(fine, 0, -2)) * 2.2 + (d(broad, 0, 4) - d(broad, 0, -4)) * 2.2;
      const k = ((S - 2 - (y + j)) / 2) * (S / 2) + (x + i) / 2;
      bumps[k * 4] = Math.round(clamp01(nx * 0.5 + 0.5) * 255);
      bumps[k * 4 + 1] = Math.round(clamp01(-ny * 0.5 + 0.5) * 255);
      bumps[k * 4 + 2] = Math.round(clamp01(0.5 + (fine[j * w + i] - wide[j * w + i]) * 2.4) * 255);
      bumps[k * 4 + 3] = 255;
    }
    table[name] = { sheet, x, y: S - y - h, w, h, aspect: Number(p.aspect.toFixed(3)), mean: p.mean.map((v) => Number(v.toFixed(4))) };
  }
  save(albedo, S, `herb_${sheet}.albedo`, 78);
  save(bumps, S / 2, `herb_${sheet}.normal`, 74);
  console.log(`${sheet}: ${pieces.length} pieces`);
}
const lines = Object.entries(table).map(([name, c]) => `  "${name}": ${JSON.stringify(c)},`).join("\n");
writeFileSync(TABLE, `// Written by packages/biome/tools/scans/herbs.mjs: where each picture lies on its 512 x 512 sheet (from the bottom left),
// how wide the thing is for its height, and its mean colour (linear).

export interface HerbCell { sheet: string; x: number; y: number; w: number; h: number; aspect: number; mean: readonly number[] }

export const HERB_CELLS = {
${lines}
} as const satisfies Record<string, HerbCell>;

export type HerbCellName = keyof typeof HERB_CELLS;
`);
