#!/usr/bin/env node
// The share of a southern magnolia's crown that is flower, 40 m off and further, where it should stay what it is at 40 m
// (`farFlower` in src/flowers/shoots.ts). Run it after a change to that function, to the far cards or to the impostor.
//
//   node tools/flowers/share.mjs [--foliage native,shared,instanced] [--heights 7,12,20] [--seeds 3] [--at 40,80,150]
//                                [--hang]
//
// --at     distances in m; the first is what the others are held against
// --hang   also how many flowers stand over 10 and 20 cm from any leaf or wood in the picture (slower)
//
// Each tree is framed alike at every distance, in the form it has there in a picture 1,400 pixels high with a field of
// view of 40 degrees, and seen from eight sides. In the impostor a flower cannot be told from a leaf, so its share is
// measured by the light the flowers add, always against the same at 40 m. Results: docs/MAGNOLIA_FLOWERS.md.

import { parseArgs } from "node:util";
import { start } from "./serve.mjs";

const { values: v } = parseArgs({
  options: {
    foliage: { type: "string", default: "native" },
    heights: { type: "string", default: "7,12,20" },
    seeds: { type: "string", default: "3" },
    at: { type: "string", default: "40,80,150" },
    hang: { type: "boolean", default: false },
  },
});
const numbers = (text) => text.split(",").map(Number);
const SIZE = 1000;
const SIDES = 8;

/** A tree `height` m tall framed to fill the picture from `distance` m, from side `k`. */
function framed(height, distance, k, flat = false) {
  const a = (k / SIDES) * 2 * Math.PI;
  const half = (height * 0.68) / distance;
  return {
    view: { from: [distance * Math.sin(a), 1.65, distance * Math.cos(a)], to: [0, height * 0.54, 0], fov: (2 * Math.atan(half) * 180) / Math.PI },
    forms: ((SIZE / 1400) * Math.tan(Math.PI / 9)) / half,
    flat,
  };
}

const sides = Array.from({ length: SIDES }, (_, k) => k);
const distances = numbers(v.at);
const page = await start({ name: "magnolia flowers' share of the crown", width: SIZE, height: SIZE, query: "flat" });
try {
  await page.open();
  for (const foliage of v.foliage.split(",")) {
    for (const height of numbers(v.heights)) {
      const at = distances.map(() => ({ crown: 0, seen: 0, free: 0, gaps: [] }));
      const near = { added: 0, crown: 0 };
      const flat = { added: 0, crown: 0 };
      for (const seed of numbers(v.seeds)) {
        const tree = { species: 0, seed, height };
        const variants = [{ name: "off", flowers: false, day: 150 }, { name: "on", day: 150 }];
        await page.call("build", { species: ["Southern magnolia"], trees: [{ ...tree, x: 0, y: 0, z: 0, yaw: 0 }], shapes: [tree], foliage, variants, view: framed(height, distances[0], 0).view });
        const add = (sum, got) => {
          sum.added += got.added;
          sum.crown += got.crown;
        };
        for (const k of sides) add(near, await page.call("light", framed(height, 40, k)));
        for (const k of sides) add(flat, await page.call("light", framed(height, Math.max(200, height * 30), k, true)));
        for (const [i, d] of distances.entries()) {
          for (const k of sides) {
            const got = await page.call("ids", framed(height, d, k), v.hang ? SIZE / (1.36 * height) : undefined);
            for (const key of ["crown", "seen", "free"]) at[i][key] += got[key];
            at[i].gaps.push(...(got.gaps ?? []));
          }
        }
      }
      const share = (q) => q.seen / q.crown;
      const told = at.map((q, i) => `${distances[i]} m ${(100 * share(q)).toFixed(2)} %${i ? ` (x${(share(q) / share(at[0])).toFixed(2)})` : ""}`);
      console.log(`${foliage}, ${height} m tall: ${told.join(", ")}, impostor x${(flat.added / flat.crown / (near.added / near.crown)).toFixed(2)} of 40 m`);
      if (!v.hang) continue;
      for (const [i, q] of at.entries()) {
        const over = (m) => q.gaps.filter((g) => g > m).length;
        console.log(`  ${distances[i]} m off: ${over(0.1)} over 10 cm from leaf or wood, ${over(0.2)} over 20 cm, of ${q.gaps.length} seen from ${SIDES} sides`);
      }
    }
  }
  if (page.errors.length) process.exitCode = 1;
} finally {
  await page.close();
}
process.exit();
