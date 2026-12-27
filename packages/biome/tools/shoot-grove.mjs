#!/usr/bin/env node
// Pictures of grove.html from its set places, taken in the headless, silent Chrome all checks share, and what the page had to say.
//
//   node tools/shoot-grove.mjs --out <folder> [--views 1,2,3] [--size 1600x900] [--wait 3] [--query cover=0.4]
//        [--at x,z,towardX,towardZ,upDegrees;...] [--keep <folder>]
//
// --cost says what each part of the scene costs and how fast each place is drawn (it waits until no other check runs),
// --walk where the water and a trunk stop a walker.
// --url takes a built or hosted page instead of this checkout's.
// --keep holds Vite's cache from one run to the next, which starts the page sooner.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pause, silentChrome } from "./silent-chrome.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const out = resolve(arg("--out", "grove-pictures")), views = arg("--views", "1,2,3,4,5,6").split(",").map(Number);
const [width, height] = arg("--size", "1600x900").split("x").map(Number), wait = Number(arg("--wait", "3")) * 1000;
mkdirSync(out, { recursive: true });

const cost = process.argv.includes("--cost"), chrome = await silentChrome({ width, height, keep: arg("--keep", ""), free: cost, alone: cost });
const { ask, run, said } = chrome;
const places = [...(arg("--at", "") ? arg("--at", "").split(";").map((p, i) => [`at${i + 1}`, `[${p}]`]) : []), ...(arg("--at", "") && !process.argv.includes("--views") ? [] : views.map((v) => [v, v]))];
let failed = false;
try {
  const t0 = performance.now();
  await ask("Page.navigate", { url: `${arg("--url", `${chrome.home}grove.html`)}?view=${views[0]}&${arg("--query", "")}` });
  while (!(await run("!!(window.__grove && __grove.ready && __grove.pictures && __grove.frames > 20)"))) {
    if (performance.now() - t0 > 90000 || said.some((s) => s.startsWith("exception"))) { said.push(`gave up at: ${await run("document.querySelector('#say')?.textContent")}`); failed = true; break; }
    await pause(400);
  }
  console.log(`ready after ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify(await run("({steps: __grove.steps, counts: __grove.counts})")));
  await run("document.querySelector('p').style.display = 'none'");
  // --cost: what each part of the scene costs, by leaving it out for a second and a half.
  if (!failed && cost) for (const part of ["", "clouds", "mirror", "grass", "flora", "rocks", "trees", ""]) {
    await run(`__grove.off.clear(); __grove.off.add("${part}")`);
    await pause(700);
    const f0 = await run("__grove.frames"), s0 = performance.now();
    await pause(1500);
    console.log(`without ${part || "nothing"}: ${((performance.now() - s0) / ((await run("__grove.frames")) - f0)).toFixed(1)} ms a frame`);
  }
  // --walk: hold W from places facing the water and a trunk, and say where that ends.
  if (!failed && process.argv.includes("--walk")) for (const from of ["[0,24,0,-20,0]", "[33,31,27,24,0]"]) {
    await run(`__grove.stand(${from}); dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" })); dispatchEvent(new KeyboardEvent("keydown", { code: "ShiftLeft" }))`);
    await pause(4000);
    console.log(`walked from ${from} to ${await run("dispatchEvent(new Event('blur')); __grove.at.toArray().map((v) => v.toFixed(1)).join()")}`);
  }
  for (const [v, place] of failed ? [] : places) {
    await run(`__grove.stand(${place})`);
    await pause(wait);
    if (cost) {
      const f0 = await run("__grove.frames"), s0 = performance.now();
      await pause(1000);
      console.log(`${v}: ${(((await run("__grove.frames")) - f0) / ((performance.now() - s0) / 1000)).toFixed(1)} frames a second`);
    }
    const shot = await ask("Page.captureScreenshot", { format: "jpeg", quality: 92 });
    writeFileSync(join(out, `grove-${v}.jpg`), Buffer.from(shot.result.data, "base64"));
  }
  console.log(JSON.stringify(await run("(({ready, frames, pictures, errors}) => ({ready, frames, pictures, errors: [...new Set(errors)].slice(0, 4)}))(window.__grove ?? {})")));
  for (const s of [...new Set(said)].slice(0, 14)) console.log(s);
} finally {
  await chrome.close();
}
process.exit(failed ? 1 : 0);
