#!/usr/bin/env node
// The slow frame each time more flowers open: a stand out of flower, then the day of each step of the bloom, with
// flowers and without. The first step also builds the flowers' shaders.
//
//   node tools/flowers/steps.mjs [--shapes 5] [--foliage native]
//
// --shapes   how many different trees the 39 of the stand are: the cost of a step goes with it
//
// Results: docs/MAGNOLIA_FLOWERS.md.

import { parseArgs } from "node:util";
import { start } from "./serve.mjs";

const { values: v } = parseArgs({ options: { shapes: { type: "string", default: "5" }, foliage: { type: "string", default: "native" } } });
const DAYS = [101, 104, 107, 110, 113, 116, 119, 122, 125, 128, 131, 134, 150];

const shapes = Array.from({ length: +v.shapes }, (_, i) => ({ species: 0, seed: i + 3, height: 7 + (i % 5) * 2.5 }));
const trees = Array.from({ length: 39 }, (_, i) => ({ ...shapes[i % shapes.length], x: (((i * 37) % 11) - 5) * 9, y: 0, z: -(i % 13) * 14 - 25, yaw: i }));
const view = { from: [0, 1.65, 0], to: [0, 5, -60], fov: 60 };
const variants = [{ name: "off", flowers: false, day: 90 }, { name: "on", day: 90 }];

const page = await start({ name: "magnolia flowers' bloom steps", width: 1920, height: 1080, alone: true });
try {
  await page.open();
  await page.call("build", { species: ["Southern magnolia"], trees, shapes, foliage: v.foliage, view, variants });
  console.log(`${trees.length} trees of ${shapes.length} shapes, ${v.foliage}: the slowest frame at each step, ms (main thread + till the GPU is done)`);
  for (const name of ["off", "on"]) {
    const slowest = (await page.call("steps", name, DAYS, 30)).map(({ day, list }) => {
      const [main, done] = list.reduce((a, b) => (b[0] + b[1] > a[0] + a[1] ? b : a));
      return `day ${day}: ${(main + done).toFixed(0)} (${main.toFixed(0)} + ${done.toFixed(0)})`;
    });
    console.log(`  ${name.padEnd(4)}${slowest.join(", ")}`);
  }
  if (page.errors.length) process.exitCode = 1;
} finally {
  await page.close();
}
process.exit();
