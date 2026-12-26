// The little pictures of the ground maker's page: every ready ground, and the floor under every tree, each made and seen
// from above in a low sun. `lab/assets/ground/{grounds,trees}.avif`, eight to a row, in the order the page has them;
// `cards.json` beside them says what each is, for a page that shows them without the maker (../../index.html).
//
//   node --import ./test/dedupe-three.mjs tools/scans/ground-cards.mjs [grounds|trees|names] [id ...]     (in packages/biome)
//
// With ids, only those are made anew; `names` writes cards.json alone. It takes a few minutes; `avifdec` and `avifenc` as for the other pictures.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_SPECIES } from "webgpu-trees";
import { cutSheet, tileOf } from "../../src/ground-maker/cuts.ts";
import { toLinear, toSrgb } from "../../src/ground-maker/field.ts";
import { makeGround } from "../../src/ground-maker/make.ts";
import { pictureUrls } from "../../src/ground-maker/addresses.ts";
import { GROUND_RECIPES } from "../../src/ground-maker/recipes.ts";
import { floorUnder } from "../../src/ground-maker/under.ts";
import { Img, encode, readImg } from "./build.mjs";

const CARD = 176, ACROSS = 8, POINTS = 512, OUT = fileURLToPath(new URL("../../lab/assets/ground/", import.meta.url));
const SETS = {
  grounds: Object.values(GROUND_RECIPES).map((r) => [r.id, r]),
  trees: [...ALL_SPECIES].map((s) => s.name).sort((a, b) => a.localeCompare(b)).map((name) => [name, floorUnder(name, { fresh: 0.6 })]),
};
const work = mkdtempSync(join(tmpdir(), "ground-cards-")), read = new Map();
/** A shipped picture's points, 8 bits, RGBA. */
const pixels = (url, size) => {
  const png = join(work, `${url.replace(/\W+/g, "_")}.png`);
  if (!existsSync(png)) execFileSync("avifdec", [fileURLToPath(url), png], { stdio: "ignore" });
  const { w, h, data } = readImg(png, { channels: 4, ...(size ? { resize: [size, size] } : {}) });
  return { width: w, height: h, data: Uint8Array.from(data, (v) => Math.round(v * 255)) };
};
const once = (key, make) => { if (!read.has(key)) read.set(key, make()); return read.get(key); };
const each = (urls, one) => Object.fromEntries(Object.entries(urls).map(([id, url]) => [id, one(id, url)]));
const picturesFor = (recipe) => { const u = pictureUrls(recipe); return { leaves: each(u.leaves, (_, l) => once(l.color, () => cutSheet(pixels(l.color), { relief: l.relief ? pixels(l.relief) : undefined }))), bits: each(u.bits, (id, url) => once(url, () => cutSheet(pixels(url), { across: id === "twigs" }))), rocks: each(u.rocks, (_, url) => once(url, () => tileOf(pixels(url, 512)))) }; };

/** The middle of a ground in the sun, with the shadows its own heights throw, laid into `sheet` at a card's place. */
function lay(sheet, at, scan, share) {
  const { n, size, depth } = scan, wide = n * share, step = wide / CARD, from = (n - wide) / 2, high = 0.5, turn = 2.27, L = [Math.cos(turn) * Math.cos(high), Math.sin(turn) * Math.cos(high), Math.sin(high)], ox = (at % ACROSS) * CARD, oy = Math.floor(at / ACROSS) * CARD;
  const h = (x, y) => scan.height[(((Math.round(y) % n) + n) % n) * n + (((Math.round(x) % n) + n) % n)] * depth;
  for (let j = 0; j < CARD; j++) for (let i = 0; i < CARD; i++) {
    const sum = [0, 0, 0], k = Math.max(1, Math.ceil(step));
    for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) {
      const x = Math.floor(from + (i + (u + 0.5) / k) * step), y = Math.floor(from + (j + (v + 0.5) / k) * step), o = y * n + x, N = [0, 1, 2].map((c) => scan.normal[o * 3 + c] / 127.5 - 1), z = h(x, y);
      let sun = 1;
      for (let s = 1.5, q = 0; q < 22; q++, s *= 1.18) { const over = h(x + Math.cos(turn) * s, y - Math.sin(turn) * s) - z - (s * size * Math.tan(high)) / n; if (over > 0) sun = Math.min(sun, 1 - over / (0.0004 + (s * size * 0.05) / n)); }
      const nl = Math.max(0, N[0] * L[0] + N[1] * L[1] + N[2] * L[2]) * Math.max(0, sun), open = (scan.open[o] / 255) ** 2 * (0.62 + 0.38 * N[2]);
      for (let c = 0; c < 3; c++) sum[c] += 0.47 * toLinear(scan.color[o * 3 + c] / 255) * (nl * 3.4 * [1, 0.95, 0.87][c] + open * 1.05 * [0.85, 0.95, 1.1][c]);
    }
    for (let c = 0; c < 3; c++) { const v = sum[c] / (k * k); sheet.data[((oy + j) * sheet.w + ox + i) * 3 + c] = toSrgb(Math.min(1, (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14))); }
  }
}

const [which, ...ids] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "cards.json"), `${JSON.stringify({ grounds: Object.fromEntries(Object.values(GROUND_RECIPES).map((r) => [r.id, r.name])), trees: SETS.trees.map(([name]) => name) })}\n`);
if (which === "names") process.exit(0);
for (const [name, all] of Object.entries(SETS)) {
  if (which && which !== name) continue;
  const sheet = new Img(ACROSS * CARD, Math.ceil(all.length / ACROSS) * CARD, 3), file = join(OUT, `${name}.avif`);
  if (ids.length && existsSync(file)) { const png = join(work, `${name}.png`); execFileSync("avifdec", [file, png], { stdio: "ignore" }); sheet.data.set(readImg(png, { channels: 3 }).data); }
  for (const [i, [id, recipe]] of all.entries()) {
    if (ids.length && !ids.includes(id)) continue;
    // (Half a metre of it: a leaf is a thumbnail's quarter. Paving, ripples and cracks are seen from further off.)
    const share = recipe.bed.paved || recipe.bed.cracks || recipe.bed.ripples ? 0.85 : Math.min(1, 0.62 / recipe.size);
    lay(sheet, i, makeGround(recipe, picturesFor(recipe), { points: POINTS, seed: 1 }), share);
    console.log(`${name} ${i + 1}/${all.length} ${id}`);
  }
  encode(sheet, OUT, name, { quality: 52, yuv: "420" });
}
rmSync(work, { recursive: true, force: true });
