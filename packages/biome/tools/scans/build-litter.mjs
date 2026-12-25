// Twelve fallen leaves (tools/scans/raw/ground/leaves-brown.jpg: AI-generated, Nano Banana via Antigravity, 2026-12-26) cut from
// their magenta and put into one sheet of 4 by 3 cells for src/ground-litter.ts, each upright with its stalk down and filling
// its cell: `ground/leaves.avif`. Row 0 oak, row 1 beech, row 2 birch, birch, hazel, maple.
//
//   node tools/scans/build-litter.mjs

import { join } from "node:path";
import { BIOME_OUT, Img, RAW_DIR, clamp01, encode, readImg } from "./build.mjs";

const raw = readImg(join(RAW_DIR, "ground/leaves-brown.jpg"), { channels: 3 }), { w, h } = raw;
const CELL = 256, out = new Img(CELL * 4, CELL * 3, 4);
const at = (x, y, c) => raw.data[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 3 + c];
/** 1 on a leaf, 0 on the magenta. */
const isLeaf = (x, y) => { const r = at(x, y, 0), g = at(x, y, 1), b = at(x, y, 2); return clamp01(1 - (Math.min(r, b) - g - 0.1) / 0.5); };
for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
  const x0 = Math.floor((col * w) / 4), y0 = Math.floor((row * h) / 3), x1 = Math.floor(((col + 1) * w) / 4), y1 = Math.floor(((row + 1) * h) / 3);
  let lx = x1, ly = y1, hx = x0, hy = y0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (isLeaf(x, y) > 0.6) { lx = Math.min(lx, x); hx = Math.max(hx, x); ly = Math.min(ly, y); hy = Math.max(hy, y); }
  // (All of a leaf to the same scale both ways, its longer side filling the cell but for a rim.)
  const side = Math.max(hx - lx, hy - ly) * 1.06, cx = (lx + hx) / 2, cy = (ly + hy) / 2;
  const mean = [0, 0, 0]; let n = 0;
  for (let y = ly; y < hy; y++) for (let x = lx; x < hx; x++) if (isLeaf(x, y) > 0.98) { for (let c = 0; c < 3; c++) mean[c] += at(x, y, c); n++; }
  for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) {
    const X = cx + ((i + 0.5) / CELL - 0.5) * side, Y = cy + ((j + 0.5) / CELL - 0.5) * side, o = ((row * CELL + j) * out.w + col * CELL + i) * 4;
    let a = 0; const sum = [0, 0, 0];
    for (let q = 0; q < 9; q++) {
      const x = Math.floor(X + ((q % 3) / 3 - 0.33) * (side / CELL)), y = Math.floor(Y + (Math.floor(q / 3) / 3 - 0.33) * (side / CELL)), l = isLeaf(x, y);
      a += l;
      if (l > 0.9) for (let c = 0; c < 3; c++) sum[c] += at(x, y, c) * l; else for (let c = 0; c < 3; c++) sum[c] += (mean[c] / n) * 0.02;
    }
    const all = sum.map((_, c) => sum[c]), weight = Math.max(1e-3, [...Array(9)].reduce((s, _, q) => { const x = Math.floor(X + ((q % 3) / 3 - 0.33) * (side / CELL)), y = Math.floor(Y + (Math.floor(q / 3) / 3 - 0.33) * (side / CELL)), l = isLeaf(x, y); return s + (l > 0.9 ? l : 0.02); }, 0));
    const grey = all.reduce((s, v) => s + v, 0) / 3 / weight;
    for (let c = 0; c < 3; c++) out.data[o + c] = clamp01(grey + (all[c] / weight - grey) * 0.72);
    // (Never quite clear: a browser gives back no colour where nothing covers, and the leaves' rims would be dark.)
    out.data[o + 3] = 0.02 + 0.98 * (a / 9);
  }
}
encode(out, join(BIOME_OUT, "ground"), "leaves", { quality: 62, alphaQuality: 70, yuv: "444" });
console.log("ground/leaves.avif: 4 by 3 cells");
