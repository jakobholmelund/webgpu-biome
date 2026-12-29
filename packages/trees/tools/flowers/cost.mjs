#!/usr/bin/env node
// What the southern magnolia's flowers add to a frame: the same stand several times over in one page, drawn turn about
// in a random order. "off again" is a second copy without flowers: how far it is from the first is the noise.
//
//   node tools/flowers/cost.mjs [--views face,close,group,stand] [--foliage native,shared,instanced] [--ratio 2]
//                               [--paced] [--runs 10] [--rounds 50] [--base <checkout>] [--set flowers|winter|none]
//                               [--out <folder>] [--pictures]
//
// --views     face: a flower half a metre off; close: a 7 m tree 3 m off; group: 20 trees 22-50 m off (as many as
//             fit); stand: 240 trees 40-260 m off
// --paced     one frame to a screen refresh, as a game draws. The GPU then runs slower and the times scatter more:
//             give it --runs 12 --rounds 80
// --base      another checkout of the library, drawn as well. The other two sets need it:
//             winter: magnolias out of flower, this checkout against that one; none: oaks and pines against that one
// --out       keeps every frame's times there, as JSON
//
// Each line: the median of all rounds' differences, and the range that holds 95 % of 2,000 redraws of the rounds,
// taken ten at a time. About a minute a view; run nothing heavy beside it. Results: docs/MAGNOLIA_FLOWERS.md.

import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { stand } from "./stands.mjs";
import { start } from "./serve.mjs";

const { values: v } = parseArgs({
  options: {
    views: { type: "string", default: "group,stand" },
    foliage: { type: "string", default: "native" },
    ratio: { type: "string", default: "1" },
    paced: { type: "boolean", default: false },
    runs: { type: "string", default: "10" },
    rounds: { type: "string", default: "50" },
    base: { type: "string" },
    set: { type: "string", default: "flowers" },
    out: { type: "string" },
    pictures: { type: "boolean", default: false },
  },
});

const SETS = {
  flowers: [
    { name: "off", flowers: false, day: 150 },
    { name: "on", day: 150 },
    ...(v.base ? [{ name: "base", lib: "base", day: 150 }] : []),
    { name: "off again", flowers: false, day: 150 },
  ],
  winter: [
    { name: "off", lib: "base", day: 20 },
    { name: "on", day: 20 },
    { name: "on, was in flower", day: 20, before: 150 },
    { name: "off again", lib: "base", day: 20 },
  ],
  none: [
    { name: "off", lib: "base", day: 150 },
    { name: "on", day: 150 },
    { name: "off again", lib: "base", day: 150 },
  ],
};
if (!SETS[v.set]) throw new Error(`--set is one of ${Object.keys(SETS).join(", ")}`);
if (v.set !== "flowers" && !v.base) throw new Error(`--set ${v.set} needs --base <checkout>`);
if (v.pictures && !v.out) throw new Error("--pictures needs --out <folder>");

const TIMES = {
  "GPU passes": (f) => f[1] + f[2],
  "handed over to done": (f) => f[3],
  "main thread": (f) => f[0],
};

function median(list) {
  const s = list.sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The median difference of two sets, and its 95 % range. */
function difference(runs, a, b, time) {
  const blocks = runs.flatMap((r) => {
    const d = r[a].map((f, i) => time(f) - time(r[b][i]));
    return Array.from({ length: Math.ceil(d.length / 10) }, (_, k) => d.slice(k * 10, k * 10 + 10));
  });
  const again = Array.from({ length: 2000 }, () => median(blocks.flatMap(() => blocks[Math.floor(Math.random() * blocks.length)])));
  again.sort((x, y) => x - y);
  return [median(blocks.flat()), again[50], again[1949]];
}

const ms = ([mid, least, most]) => `${mid.toFixed(3)} (${least.toFixed(3)} to ${most.toFixed(3)})`;
const views = v.views.split(",");
const foliages = v.foliage.split(",");
const page = await start({ name: "magnolia flowers' frame cost", base: v.base, width: 1920, height: 1080, ratio: +v.ratio, alone: true, minutes: 3 * views.length * foliages.length });
try {
  await page.open();
  const info = await page.call("info");
  console.log(`${info.adapter}, ${info.drawing.join(" x ")}${v.paced ? ", one frame to a screen refresh" : ""}; ms, "on" less "off"`);
  for (const foliage of foliages) {
    for (const view of views) {
      const variants = SETS[v.set];
      const { face, ...what } = stand(view, v.set === "none" ? ["Oak", "Scots pine"] : undefined);
      const load = loadavg()[0];
      await page.call("build", { ...what, foliage, variants });
      if (face) {
        await page.call("face", "on", face);
        await page.call("run", 20, false);
      }
      const drawn = await page.call("counts", "on");
      const runs = [];
      for (let k = 0; k < +v.runs; k++) runs.push(await page.call("run", +v.rounds, v.paced));
      const flowers = Object.entries(drawn).filter(([k]) => /flowers/.test(k)).reduce((n, [, q]) => n + q, 0);
      console.log(`\n${view}, ${foliage}: ${what.trees.length} trees, ${flowers} flowers drawn, ${runs.length * runs[0].off.length} rounds, load ${load.toFixed(1)}`);
      for (const [label, time] of Object.entries(TIMES)) {
        const usual = median(runs.flatMap((r) => r.off.map(time)));
        const others = variants.slice(1).map(({ name }) => `${name} ${ms(difference(runs, name, "off", time))}`);
        console.log(`  ${label.padEnd(20)} off ${usual.toFixed(2)} | ${others.join(" | ")}`);
      }
      if (!v.out) continue;
      mkdirSync(resolve(v.out), { recursive: true });
      const file = join(resolve(v.out), `${v.set}-${foliage}-${view}-r${v.ratio}${v.paced ? "-paced" : ""}`);
      writeFileSync(`${file}.json`, JSON.stringify({ set: v.set, foliage, view, trees: what.trees.length, paced: v.paced, info, load, drawn, runs }));
      if (v.pictures) {
        await page.call("draw", "on");
        await page.picture(`${file}.png`);
      }
    }
  }
  if (page.errors.length) process.exitCode = 1;
} finally {
  await page.close();
}
process.exit();
