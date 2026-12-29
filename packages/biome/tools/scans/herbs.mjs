// The tall herbs' pictures for `webgpu-flora` (src/herbs.ts): cuts each leaf, flower and stem out of its raw picture
// and lays it on a sheet of 512 x 512, with a sheet of 256 x 256 beside it for the bumps. What is on each sheet is
// written down in herbs/<group>.mjs. What lies where, how wide it is for its height and its mean colour go into
// src/herbs/<group>Cells.ts, which this writes: do not edit those files by hand.
//
// Run: node tools/scans/herbs.mjs <group> [sheet ...]     (group: base, dry, tropic, wild or forest; no sheet: all of its)

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = join(HERE, "raw"), FLORA = join(HERE, "../../../flora/src"), OUT = join(FLORA, "assets");
const TMP = mkdtempSync(join(tmpdir(), "herbs-"));
const S = 512;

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
  if (SKIN.includes(name)) {
    // (A skin that fills its picture to the edge: nothing behind it to cut away.)
    const box = { id: 1, size: W * W, x0: 0, y0: 0, x1: W / 4 - 1, y1: W / 4 - 1 }, skin = { W, rgb: Float32Array.from({ length: n * 3 }, (_, k) => toLinear(buf[k] / 255)), alpha: new Float32Array(n).fill(1), light: Float32Array.from({ length: n }, (_, k) => (0.3 * buf[k * 3] + 0.59 * buf[k * 3 + 1] + 0.11 * buf[k * 3 + 2]) / 255), skin: true, seen: new Int32Array((W / 4) ** 2).fill(1), Q: W / 4, parts: [box], all: [box] };
    cutouts.set(name, skin);
    return skin;
  }
  // The backdrop as it is in this picture: the middle value along its rim.
  const rim = [[], [], []];
  for (let i = 0; i < W; i += 3) for (const k of [i + W * 3, i + W * (W - 4), 3 + W * i, W - 4 + W * i]) for (let c = 0; c < 3; c++) rim[c].push(buf[k * 3 + c] / 255);
  const back = rim.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  const rgb = new Float32Array(n * 3), alpha = new Float32Array(n), light = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const p = [buf[k * 3] / 255, buf[k * 3 + 1] / 255, buf[k * 3 + 2] / 255];
    // The least a thing in front must cover for the backdrop to look like this through it.
    let least = 0;
    for (let c = 0; c < 3; c++) least = Math.max(least, p[c] > back[c] ? (p[c] - back[c]) / Math.max(0.12, 1 - back[c]) : (back[c] - p[c]) / Math.max(0.12, back[c]));
    const a = clamp01((least - 0.1) / (SOLID[name] ?? 0.5));
    alpha[k] = a;
    light[k] = 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2];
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
  const cut = { W, rgb, alpha, light, magenta: back[0] > 0.5 && back[2] > 0.4, red: back[0] > 0.5 && back[2] <= 0.4, seen, Q, parts: parts.filter((p) => p.size > most * 0.12).sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1), all: parts.filter((p) => p.size > 6) };
  cutouts.set(name, cut);
  return Object.assign(cut, { buf, back, hues: {} });
}

/** The same cut by the backdrop's hue and not by its lightness, for a thing whose own colour leans `own` of the way (0 to 1) to that hue; `thin`: cut closer. */
function byHue(c, own, thin) {
  const key = `${own} ${thin}`;
  if (c.hues[key]) return c.hues[key];
  const { buf, back } = c, n = c.alpha.length, m = (back[0] + back[1] + back[2]) / 3, way = back.map((v) => v - m), size = way[0] ** 2 + way[1] ** 2 + way[2] ** 2, rgb = new Float32Array(n * 3), alpha = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const p = [buf[k * 3] / 255, buf[k * 3 + 1] / 255, buf[k * 3 + 2] / 255], most = Math.max(...p, 0.02), leans = (p[0] * way[0] + p[1] * way[1] + p[2] * way[2]) / (size * most), much = clamp01((leans - own) / (0.86 - own));
    alpha[k] = clamp01(((thin ? 0.75 : 0.9) - much) / 0.6);
    for (let q = 0; q < 3; q++) rgb[k * 3 + q] = toLinear(clamp01((p[q] - much * most * back[q]) / Math.max(0.3, 1 - much)));
  }
  return (c.hues[key] = { rgb, alpha });
}

/** The dots inside a rectangle that hang together with the one at `from`: one leaf of a twig, without the tips of its neighbours. */
function patch({ W, alpha }, x0, y0, x1, y1, [sx, sy]) {
  const got = new Set([Math.round(sy) * W + Math.round(sx)]), todo = [...got];
  while (todo.length) {
    const k = todo.pop(), i = k % W, j = (k / W) | 0;
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { const q = b * W + a; if (a >= x0 && a < x1 && b >= y0 && b < y1 && !got.has(q) && alpha[q] > 0.3) { got.add(q); todo.push(q); } }
  }
  // (Its soft rim with it.)
  for (const k of [...got]) for (const d of [1, -1, W, -W]) got.add(k + d);
  return got;
}

/**
 * The skin of a cactus without the spines that lie over it in the picture: the shape brings its own, and two sets of them point two ways. Skin is
 * what has much more green than blue, not more red than green (`red`, `blue`: how much at most) and is no lighter than the skin above and below it
 * (`light`); the rest takes that skin's colour. `keep` holds the cushions, [u, v] in their row, how wide and how high; `twin`: its left half is its
 * right one the other way round (one side of a rib is in the light in the raw picture, and grey).
 */
function bare(rgb, alpha, w, h, { red, blue, light = 1.14, keep = [], twin = false, up = 60, across = 2 }) {
  const lum = (o) => 0.3 * rgb[o * 3] + 0.59 * rgb[o * 3 + 1] + 0.11 * rgb[o * 3 + 2], green = (o) => alpha[o] > 0.6 && rgb[o * 3] < rgb[o * 3 + 1] * red && rgb[o * 3 + 2] < rgb[o * 3 + 1] * blue;
  const held = (i, j) => { let d = 9; for (const [u, v, a, b] of keep) d = Math.min(d, Math.hypot((i / w - u) / a, (j / h - v) / b)); return clamp01((1.15 - d) / 0.3); };
  let own = new Float32Array(w * h);
  // (What the skin is like round a place: the middle one of all skin in its column, near enough up and down.)
  const mid = Array.from({ length: w }, (_, i) => { const all = []; for (let j = 0; j < h; j++) if (green(j * w + i)) all.push(lum(j * w + i)); return all.sort((a, b) => a - b)[all.length >> 1] ?? 0; });
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = j * w + i, near = mid.slice(Math.max(0, i - 3), i + 4).reduce((a, b) => Math.max(a, b), 0); own[o] = green(o) && lum(o) < near * light && lum(o) > near * 0.55 ? 1 : 0; }
  const hole = own.slice();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!own[j * w + i]) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < w && y < h) hole[y * w + x] = 0; }
  const soft = blur(hole, w, h, 2), was = rgb.slice();
  const skin = (i, j) => {
    const s = [0, 0, 0]; let sum = 0;
    for (let reach = 1; reach <= 5 && sum < 4; reach++) { s.fill(0); sum = 0; for (let b = -up * reach; b <= up * reach; b += reach) for (let a = -across * reach; a <= across * reach; a++) {
      const x = i + a, y = j + b, k = y * w + x;
      if (x < 0 || y < 0 || x >= w || y >= h || !hole[k]) continue;
      const g = Math.exp(-((a / (across * reach)) ** 2) - (b / (0.45 * up * reach)) ** 2);
      sum += g; for (let q = 0; q < 3; q++) s[q] += was[k * 3 + q] * g;
    } }
    return sum > 0 ? s.map((v) => v / sum) : null;
  };
  const out = rgb.slice();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, x = twin && i < w / 2 ? w - 1 - i : i, k = j * w + x;
    if (alpha[o] <= 0) continue;
    const base = soft[k] < 0.999 ? skin(x, j) : null, m = hole[k] ? soft[k] : 0, grain = 0.975 + 0.05 * (Math.abs(Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1), kept = held(i, j);
    for (let q = 0; q < 3; q++) { const v = base ? base[q] * grain * (1 - m) + was[k * 3 + q] * m : was[k * 3 + q]; out[o * 3 + q] = v + (was[o * 3 + q] - v) * kept; }
  }
  rgb.set(out);
}

/** What is darker than its surroundings within an oval ([u, v in their row, half its width, half its height]) takes on a colour, the more the darker it is. */
function veins(rgb, w, h, [u, v, a, b, colour]) {
  const lum = Float32Array.from({ length: w * h }, (_, o) => 0.3 * rgb[o * 3] + 0.59 * rgb[o * 3 + 1] + 0.11 * rgb[o * 3 + 2]), round = blur(lum, w, h, 6);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, far = Math.hypot((i / w - u) / a, (j / h - v) / b), here = clamp01((1 - far) / 0.5), k = here * clamp01((1 - lum[o] / Math.max(1e-4, round[o])) * 7);
    for (let q = 0; q < 3; q++) rgb[o * 3 + q] *= 1 + (colour[q] - 1) * k;
  }
}

/** A leaf whose side veins stand out so much that it is striped across from a step away: along its length its light and dark are evened out, `much` of the way (0 to 1); its midrib and its edge stay. */
function calm(rgb, w, h, much) {
  const lum = Float32Array.from({ length: w * h }, (_, o) => 0.3 * rgb[o * 3] + 0.59 * rgb[o * 3 + 1] + 0.11 * rgb[o * 3 + 2]), reach = Math.round(h / 14);
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
    let s = 0, n = 0;
    for (let d = -reach; d <= reach; d++) if (j + d >= 0 && j + d < h) { s += lum[(j + d) * w + i]; n++; }
    const o = j * w + i, k = 1 + (s / n / Math.max(1e-4, lum[o]) - 1) * much;
    for (let q = 0; q < 3; q++) rgb[o * 3 + q] *= k;
  }
}

/** The same for a flat pad: pale strokes thinner than its cushions go, the brown cushions stay (`shorn`: how much lighter than the skin round it a stroke is). */
function shorn(rgb, alpha, w, h, much) {
  const lum = new Float32Array(w * h), stroke = new Uint8Array(w * h), was = rgb.slice(), wide = 7;
  for (let o = 0; o < w * h; o++) lum[o] = alpha[o] > 0.5 ? 0.3 * was[o * 3] + 0.59 * was[o * 3 + 1] + 0.11 * was[o * 3 + 2] : -1;
  const round = (i, j) => { const all = []; for (let b = -wide; b <= wide; b++) for (let a = -wide; a <= wide; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < w && y < h && lum[y * w + x] >= 0) all.push(lum[y * w + x]); } return all.sort((a, b) => a - b)[all.length >> 1] ?? 0; };
  const brown = (o) => was[o * 3] > was[o * 3 + 1] * 1.14;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = j * w + i; if (lum[o] >= 0 && !brown(o) && lum[o] > round(i, j) * much) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < w && y < h && !brown(y * w + x)) stroke[y * w + x] = 1; } }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i, s = [0, 0, 0]; let sum = 0;
    if (!stroke[o]) continue;
    for (let b = -9; b <= 9; b++) for (let a = -9; a <= 9; a++) { const x = i + a, y = j + b, k = y * w + x; if (x < 0 || y < 0 || x >= w || y >= h || lum[k] < 0 || stroke[k] || brown(k)) continue; const g = Math.exp(-(a * a + b * b) / 18); sum += g; for (let q = 0; q < 3; q++) s[q] += was[k * 3 + q] * g; }
    if (sum > 0) for (let q = 0; q < 3; q++) rgb[o * 3 + q] = s[q] / sum;
  }
}

/** One piece at its size on the sheet: linear colour spread out under the clear parts, and alpha. */
function piece([name, raw, part, [, , w, h], opt = {}]) {
  // (`grey`: a grey, dusty or violet thing is cut by the backdrop's hue; by its lightness a middling grey is taken for something half clear.)
  const whole = cutout(raw), c = !whole || opt.grey === undefined ? whole : { ...whole, ...byHue(whole, opt.grey, !!opt.thin) };
  if (!c) return null;
  const { W, Q } = c, boxes = part === "all" ? c.all : [c.parts[part]];
  if (!boxes[0]) throw new Error(`${name}: ${raw} has ${c.parts.length} parts, no part ${part}`);
  const ids = new Set(boxes.map((b) => b.id));
  let x0 = Math.min(...boxes.map((b) => b.x0)) * 4 - 3, x1 = Math.max(...boxes.map((b) => b.x1)) * 4 + 7, y0 = Math.min(...boxes.map((b) => b.y0)) * 4 - 3, y1 = Math.max(...boxes.map((b) => b.y1)) * 4 + 7;
  if (opt.box) [x0, y0, x1, y1] = opt.box;
  if (opt.cut) { const [a, b, d, e] = opt.cut, bw = x1 - x0, bh = y1 - y0; x1 = x0 + d * bw; x0 += a * bw; y1 = y0 + e * bh; y0 += b * bh; }
  const mine = (x, y) => { const q = c.seen[Math.min(Q - 1, y >> 2) * Q + Math.min(Q - 1, x >> 2)]; return q === 0 || ids.has(q); };
  const inside = (x, y) => { let odd = false; for (let i = 0, p = opt.within, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) odd = !odd; return odd; };
  const slant = ((opt.turn ?? 0) * Math.PI) / 180, more = opt.turn ? (y1 - y0) / 2 : 0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hung = opt.alone ? patch(c, x0 - more, y0 - more, x1 + more, y1 + more, opt.alone) : null, egg = (x, y) => !opt.oval || (((x - x0) / (x1 - x0)) * 2 - 1) ** 2 + (((y - y0) / (y1 - y0)) * 2 - 1) ** 2 < opt.oval ** 2, off = (x, y) => opt.without?.some(([a, b, d, e]) => x >= a && y >= b && x < d && y < e);
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= W || !mine(x, y) || (opt.within && !inside(x, y)) || (hung && !hung.has(y * W + x)) || (!slant && !egg(x, y)) || off(x, y) ? 0 : opt.fine ? clamp01((c.light[y * W + x] - 0.17) / 0.13) : c.alpha[y * W + x]);
  // (A stem fills its strip: each row from its left side to its right.)
  const rows = [];
  if (opt.strip) {
    y0 = Math.max(2, y0); y1 = Math.min(W - 3, y1);
    for (let y = Math.floor(y0); y <= y1; y++) { let l = Math.floor(x0), r = Math.ceil(x1); while (l < r && at(l, y) < 0.9) l++; while (r > l && at(r, y) < 0.9) r--; rows.push([l + 1.5, Math.max(l + 3, r - 0.5)]); }
  }
  // (`stamps`: a piece put together out of others, the foremost first: each [a box of the raw picture, where that lies on this piece in shares of it (its left more than its right: the other way round), how light].)
  const stamped = (u, v) => { for (const [[a, b, d, e], [l, t, r, f], light] of opt.stamps) { const x = Math.floor(a + ((u - l) / (r - l)) * (d - a)), y = Math.floor(b + ((v - t) / (f - t)) * (e - b)); if (x >= a && x < d && y >= b && y < e && at(x, y) > 0.5) return [x, y, light]; } return null; };
  // (`axis`: a thing that lies askew, read along its own middle line, from its foot to its tip.)
  const [fx, fy, tx, ty, across] = opt.axis ?? [], far = Math.hypot(tx - fx, ty - fy);
  const m = opt.strip ? 0 : 3, rgb = new Float32Array(w * h * 3), alpha = new Float32Array(w * h), sub = 4;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let r = 0, g = 0, b = 0, sum = 0;
    for (let sj = 0; sj < sub; sj++) for (let si = 0; si < sub; si++) {
      const u = (i + (si + 0.5) / sub - m) / (w - 2 * m), v = (j + (sj + 0.5) / sub - m) / (h - 2 * m);
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      const q = (u - 0.5) * across, down = opt.axis ? Math.floor(ty + (fy - ty) * v + (q * (tx - fx)) / far) : Math.min(W - 1, Math.floor(y0 + v * (y1 - y0))), row = rows[down - Math.floor(y0)];
      let x = Math.floor(opt.axis ? tx + (fx - tx) * v - (q * (ty - fy)) / far : row ? row[0] + u * (row[1] - row[0]) : x0 + u * (x1 - x0)), y = down;
      // (Leaning in the picture, upright on the sheet; the oval is upright too.)
      if (slant) { if (!egg(x, y)) continue; const dx = x - cx, dy = y - cy; x = Math.round(cx + dx * Math.cos(slant) - dy * Math.sin(slant)); y = Math.round(cy + dx * Math.sin(slant) + dy * Math.cos(slant)); }
      const stamp = opt.stamps ? stamped(u, v) : null;
      if (opt.stamps) { if (!stamp) continue; [x, y] = stamp; }
      const a = row ? 1 : at(x, y), k = (y * W + x) * 3;
      if (a <= 0) continue;
      const [cr, cg, cb] = opt.fine ? opt.fine.map((v) => v * toLinear(c.light[k / 3])) : [0, 1, 2].map((q) => c.rgb[k + q] * (stamp?.[2] ?? 1));
      r += cr * a; g += cg * a; b += cb * a; sum += a;
    }
    const o = j * w + i;
    alpha[o] = opt.strip ? 1 : sum / (sub * sub);
    if (sum > 0) { rgb[o * 3] = r / sum; rgb[o * 3 + 1] = g / sum; rgb[o * 3 + 2] = b / sum; }
    if (opt.grey !== undefined || c.skin) continue; // (Cut by hue, it has none of its backdrop left; a skin had none.)
    // What the backdrop threw on it: pink from a magenta one, blue from a blue one, red from a red one.
    if (c.magenta) { const spill = Math.max(0, Math.min(rgb[o * 3], rgb[o * 3 + 2]) - rgb[o * 3 + 1]); rgb[o * 3] -= spill; rgb[o * 3 + 2] -= spill; }
    // (Red shows on a violet flower as on a green stem: neither has more of it than this.)
    if (c.red) { rgb[o * 3] = Math.min(rgb[o * 3], Math.max(rgb[o * 3 + 1] * 1.12, rgb[o * 3 + 2] * 0.62)); continue; }
    if (opt.leafy) rgb[o * 3] = Math.min(rgb[o * 3], rgb[o * 3 + 1] * opt.leafy);
    if (opt.white) rgb[o * 3] = Math.min(rgb[o * 3], rgb[o * 3 + 1] * 1.04);
    if (opt.plain) { const grey = Math.max(rgb[o * 3], rgb[o * 3 + 1]), blue = Math.max(0, rgb[o * 3 + 2] - grey); if (blue > 0) { const k = clamp01(blue / 0.08), v = (grey + blue) * (1 - (1 - opt.plain) * k); rgb[o * 3] += (v - rgb[o * 3]) * k; rgb[o * 3 + 1] += (v - rgb[o * 3 + 1]) * k; rgb[o * 3 + 2] = v; } }
    // (`petal`: [light, pale, mark]. A blue petal is written down as blue and nothing else, times `light`, with `pale` of it white: whatever a texel has more of blue
    // than of the others takes the colour of the plant's species, see TWO_TONED in flora/src/herbs/wildSpecies.ts, and white marks, green and stalks stay as they are; `mark` of a white mark takes it too, or a whole spire seen from afar is striped.)
    if (opt.petal) { const [r, g, b] = rgb.subarray(o * 3, o * 3 + 3), k = Math.max(clamp01(((b - g) / Math.max(1e-4, b) - 0.12) / 0.4), (opt.petal[2] ?? 0) * clamp01((b / Math.max(1e-4, r, g) - 0.6) / 0.25)), v = b * opt.petal[0]; rgb[o * 3] = r + (v * opt.petal[1] - r) * k; rgb[o * 3 + 1] = g + (v * opt.petal[1] - g) * k; rgb[o * 3 + 2] = b + (v - b) * k; }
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
  // (`thin`: twigs have hardly a texel with whole ones all round it, so there each keeps its own colour.)
  const known = Float32Array.from(alpha, (_, o) => ((opt.thin ? alpha[o] > 0.2 : near.every(([di, dj]) => full((o % w) + di, ((o / w) | 0) + dj)) && alpha[o] > 0.96) ? 1 : 0));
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
  if (opt.veins) veins(rgb, w, h, opt.veins);
  if (opt.shorn) shorn(rgb, alpha, w, h, opt.shorn);
  if (opt.bare) bare(rgb, alpha, w, h, opt.bare);
  if (opt.calm) calm(rgb, w, h, opt.calm);
  if (opt.tint) for (let o = 0; o < w * h * 3; o++) rgb[o] *= opt.tint[o % 3];
  return { rgb, alpha, mean: mean.map((v, q) => v * tint[q]), aspect: opt.axis ? across / far : (x1 - x0) / (y1 - y0) };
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

const [group, ...wanted] = process.argv.slice(2);
if (!group || !existsSync(join(HERE, "herbs", `${group}.mjs`))) throw new Error("which group? base, dry, tropic, wild or forest");
// (SOLID: raw pictures of pale things near their backdrop's colour, a blue flower on magenta: how far from it they are already whole, 0.5 if not said.)
// (SKIN: raw pictures that are one surface from edge to edge, with no backdrop.)
const { SHEETS, SOLID = {}, SKIN = [] } = await import(`./herbs/${group}.mjs`), TABLE = join(FLORA, "herbs", `${group}Cells.ts`), GROUP = group.toUpperCase();
mkdirSync(OUT, { recursive: true });
const table = {};
if (existsSync(TABLE)) Object.assign(table, JSON.parse(readFileSync(TABLE, "utf8").match(new RegExp(`${GROUP}_CELLS = (\\{[\\s\\S]*?\\n?\\}) as const`))?.[1].replace(/,(\s*[}\]])/g, "$1") ?? "{}"));
// (What is no longer on any of the group's sheets goes.)
for (const [name, c] of Object.entries(table)) if (!SHEETS[c.sheet]?.some((p) => p[0] === name)) delete table[name];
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
      // (A petal laid down as plain blue is as light as its blue, or beside a white mark it would be taken for a hollow.)
      light[o] = toSrgb(spec[4]?.petal ? Math.max(p.rgb[o * 3], p.rgb[o * 3 + 1], p.rgb[o * 3 + 2]) : 0.3 * p.rgb[o * 3] + 0.59 * p.rgb[o * 3 + 1] + 0.11 * p.rgb[o * 3 + 2]);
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
const lines = Object.entries(table).map(([name, c]) => `  "${name}": ${JSON.stringify(c)},\n`).join("");
const files = [...new Set(Object.values(table).map((c) => c.sheet))].map((q) => `  ${q}: () => [new URL("../assets/herb_${q}.albedo.avif", import.meta.url).href, new URL("../assets/herb_${q}.normal.avif", import.meta.url).href],\n`).join("");
writeFileSync(TABLE, `// Written by packages/biome/tools/scans/herbs.mjs from tools/scans/herbs/${group}.mjs: do not edit it by hand.
// Where each picture lies on its 512 x 512 sheet (from the bottom left), how wide the thing is for its height, its mean
// colour (linear); and where each sheet's files are (one line each: a bundler follows only addresses it can read here).

import type { HerbCell, HerbSheetFiles } from "../herbCells.ts";

export const ${GROUP}_CELLS = {
${lines}} as const satisfies Record<string, HerbCell>;

export const ${GROUP}_SHEETS: Readonly<Record<string, HerbSheetFiles>> = {
${files}};
`);
