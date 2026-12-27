// The ground's photographs (tools/scans/raw/ground/*.jpg) as tiles for src/ground-scans.ts: for each layer
// `<id>.albedo.avif` (its colour, evened out over the tile; alpha: how high it lies, 0.25 to 1) and `<id>.normal.avif`
// (relief x, y; how rough; how open to the sky).
//
//   node tools/scans/build-ground.mjs [layer ...]
//
// The pictures are AI-generated (Nano Banana via Antigravity, 2026-12-26): each "a seamless tileable photographic texture
// scan of the ground seen straight from above, under perfectly even overcast light", of what `LAYERS` says.

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { BIOME_OUT, Img, RAW_DIR, blurGray, clamp01, encode, luminance, normalsFromHeight, quiltTile, readImg, toLinear, toSrgb } from "./build.mjs";

const N = 1024;
/** `even`: how far slow changes of tone over the tile are taken out. `relief`: how steep it is. `rough`: [its lows, its heights]. `sat`: how much of its colour it keeps (the image tool paints dead leaves redder than they lie). */
const LAYERS = {
  "oak-litter": { what: "a deep layer of last autumn's oak and beech leaves, twigs, acorn cups, a little moss", sat: 0.68, even: 0.6, relief: 5, rough: [0.95, 0.72] },
  needles: { what: "Scots pine needles, twigs, small open cones, flakes of bark", sat: 0.66, even: 0.6, relief: 4.4, rough: [0.95, 0.82] },
  moss: { what: "a soft carpet of feather moss and star moss", even: 0.75, relief: 4.6, rough: [0.95, 0.85] },
  path: { what: "a trodden path: pale brown earth, grit, half-buried stones", sat: 0.72, even: 0.7, relief: 3.6, rough: [0.92, 0.8] },
  thatch: { what: "the bottom of a meadow: green shoots, straw, clover, plantain, bits of soil", even: 0.7, relief: 4.2, rough: [0.95, 0.85] },
  shore: { what: "the wet edge of a pond: dark mud with smooth rounded pebbles", even: 0.6, relief: 4.6, rough: [0.5, 0.34] },
  soil: { what: "dark crumbly forest soil, fine roots, small stones", sat: 0.85, even: 0.7, relief: 4.4, rough: [0.96, 0.88] },
};

const out = join(BIOME_OUT, "ground");
mkdirSync(out, { recursive: true });
const wanted = process.argv.slice(2);
for (const [id, { even, relief, rough, sat = 1 }] of Object.entries(LAYERS)) {
  if (wanted.length && !wanted.includes(id)) continue;
  const file = join(RAW_DIR, "ground", `${id}.jpg`);
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
  const overlap = 96, M = N + overlap;
  const raw = readImg(file, { channels: 3, resize: [M, M] });
  const tile = quiltTile(new Img(M, M, 3, raw.data.map(toLinear)), overlap);
  const L = new Img(N, N, 1);
  let mean = 0;
  for (let i = 0; i < N * N; i++) mean += L.data[i] = luminance(tile.data[i * 3], tile.data[i * 3 + 1], tile.data[i * 3 + 2]);
  mean /= N * N;
  const wide = blurGray(L, 72, { passes: 3 });
  for (let i = 0; i < N * N; i++) {
    const gain = Math.min(1.8, Math.max(0.55, (mean / Math.max(0.004, wide.data[i])) ** even));
    for (let c = 0; c < 3; c++) tile.data[i * 3 + c] = (L.data[i] + (tile.data[i * 3 + c] - L.data[i]) * sat) * gain;
    L.data[i] *= gain;
  }
  // How high: what is light lies on what is dark (even light reaches a gap last), each against its own surroundings.
  const near = blurGray(L, 1, { passes: 1 }), hand = blurGray(L, 14, { passes: 2 });
  const H = new Img(N, N, 1), sorted = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) H.data[i] = sorted[i] = Math.cbrt(near.data[i]) - 0.55 * Math.cbrt(hand.data[i]);
  sorted.sort();
  const lo = sorted[Math.floor(N * N * 0.01)], hi = sorted[Math.floor(N * N * 0.99)];
  for (let i = 0; i < N * N; i++) H.data[i] = clamp01((H.data[i] - lo) / (hi - lo));
  const soft = blurGray(H, 2, { passes: 2 }), broad = blurGray(H, 10, { passes: 2 });
  const both = new Img(N, N, 1, H.data.map((h, i) => h * 0.45 + soft.data[i] * 0.55));
  const bump = normalsFromHeight(both, relief), round = normalsFromHeight(broad, relief * 3);
  const albedo = new Img(N, N, 4), normal = new Img(N, N, 4);
  for (let i = 0; i < N * N; i++) {
    for (let c = 0; c < 3; c++) albedo.data[i * 4 + c] = clamp01(toSrgb(tile.data[i * 3 + c]));
    albedo.data[i * 4 + 3] = 0.25 + 0.75 * both.data[i];
    const open = clamp01(0.42 + 1.5 * (soft.data[i] - broad.data[i] + 0.38));
    for (let c = 0; c < 2; c++) normal.data[i * 4 + c] = clamp01(0.5 + (bump.data[i * 3 + c] - 0.5) * 0.75 + (round.data[i * 3 + c] - 0.5) * 0.45);
    normal.data[i * 4 + 2] = rough[0] + (rough[1] - rough[0]) * both.data[i];
    normal.data[i * 4 + 3] = 0.25 + 0.75 * open;
  }
  encode(albedo, out, `${id}.albedo`, { quality: 60, alphaQuality: 60, yuv: "444" });
  encode(normal, out, `${id}.normal`, { quality: 58, alphaQuality: 60, yuv: "444" });
  const m = [0, 1, 2].map((c) => tile.data.reduce((s, v, i) => (i % 3 === c ? s + v : s), 0) / (N * N));
  console.log(`${id}: mean ${m.map((v) => v.toFixed(3)).join(", ")}`);
}
