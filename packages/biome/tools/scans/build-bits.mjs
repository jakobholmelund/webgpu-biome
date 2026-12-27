// The loose things a ground is made of (src/ground-maker): each sheet of tools/scans/raw/ground/bits/*.jpg cut from its
// magenta, `src/assets/ground/bits/<id>.avif`, 1024 x 1024 with alpha. The maker finds the pieces by their outlines, so
// a sheet has no cells to write down: its pieces only must not touch.
//
//   node tools/scans/build-bits.mjs [sheet ...]
//
// The pictures are AI-generated (Nano Banana via Antigravity, 2026-12-26). What each was asked for is in ASSETS.md.

import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BIOME_OUT, Img, RAW_DIR, clamp01, encode, readImg } from "./build.mjs";

/** `lace`: where a piece is a net one looks through ([left, top, right, bottom] as shares of the sheet): only its threads are kept. */
const SHEETS = {
  "moss-feather": {}, "moss-star": {}, cones: {}, nuts: {}, bark: {}, shells: {}, twigs: {}, seaweed: {}, rosettes: {},
  tropic: { lace: [0.67, 0.34, 1, 0.68] },
};
const N = 1024, out = join(BIOME_OUT, "ground/bits"), wanted = process.argv.slice(2);
mkdirSync(out, { recursive: true });
for (const [id, { lace }] of Object.entries(SHEETS)) {
  if (wanted.length && !wanted.includes(id)) continue;
  const raw = readImg(join(RAW_DIR, `ground/bits/${id}.jpg`), { channels: 3, resize: [N, N] }), there = new Float32Array(N * N), sheet = new Img(N, N, 4);
  // How much of the magenta a point has is how much of the thing is not there.
  for (let i = 0; i < N * N; i++) there[i] = 1 - clamp01((Math.min(raw.data[i * 3], raw.data[i * 3 + 2]) - raw.data[i * 3 + 1] - 0.055) / 0.745);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, w = there[i], net = lace && x > lace[0] * N && y > lace[1] * N && x < lace[2] * N && y < lace[3] * N;
    // (A JPEG spreads colour over its neighbours: a point is no more there than the least of those round it, or nearly.)
    let least = w;
    if (x > 0) least = Math.min(least, there[i - 1]); if (x < N - 1) least = Math.min(least, there[i + 1]);
    if (y > 0) least = Math.min(least, there[i - N]); if (y < N - 1) least = Math.min(least, there[i + N]);
    const c = [0, 1, 2].map((k) => (w > 0.05 ? (raw.data[i * 3 + k] - (1 - w) * (k === 1 ? 0 : 1)) / w : 0)), spill = Math.max(0, Math.min(c[0], c[2]) - c[1]) * 0.9;
    c[0] -= spill; c[2] -= spill;
    if (net) { const l = clamp01(0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2]); c[0] = 0.3 + 0.62 * l; c[1] = 0.23 + 0.6 * l; c[2] = 0.14 + 0.5 * l; }
    for (let k = 0; k < 3; k++) sheet.data[i * 4 + k] = clamp01(c[k]);
    sheet.data[i * 4 + 3] = net ? clamp01((w - 0.5) / 0.3) : 0.35 * w + 0.65 * least;
  }
  // Outside its edge a thing's colour goes on, so that nothing but the thing's own shows where the edge is soft.
  for (let pass = 0; pass < 6; pass++) {
    const from = Float32Array.from(sheet.data);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const i = (y * N + x) * 4;
      if (from[i + 3] > 0.3 || (pass && from[i] + from[i + 1] + from[i + 2] > 0 && from[i + 3] > 0)) continue;
      const sum = [0, 0, 0]; let all = 0;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const q = i + (v * N + u) * 4, w = from[q + 3] > 0.3 ? from[q + 3] : from[q] + from[q + 1] + from[q + 2] > 0 ? 0.05 : 0; if (w) { for (let k = 0; k < 3; k++) sum[k] += from[q + k] * w; all += w; } }
      if (all) for (let k = 0; k < 3; k++) sheet.data[i + k] = sum[k] / all;
    }
  }
  encode(sheet, out, id, { quality: 58, alphaQuality: 72, yuv: "444" });
  console.log(`ground/bits/${id}.avif: ${Math.round(statSync(join(out, `${id}.avif`)).size / 1000)} kB`);
}
