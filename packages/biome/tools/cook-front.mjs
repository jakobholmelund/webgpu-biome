#!/usr/bin/env node
// Takes the pictures that the site shows of its places, from the places themselves (grove.html) in a headless, silent
// Chrome: the large ones at the top of a page, the front page's four cards, what stands there while a place opens or
// where one cannot be drawn (of the studio and the ground maker too), and what a link to the site is shown with. When a place, its trees or its light have changed:
//
//   node tools/cook-front.mjs [--only pond,trees] [--keep <folder>] [--raw <folder>]
//
// --keep holds Vite's cache from one run to the next, --raw keeps the pictures as they were taken.
// Needs `avifenc` (libavif) and `magick` (ImageMagick).

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pause, silentChrome } from "./silent-chrome.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const assets = resolve(import.meta.dirname, "../lab/assets"), WIDE = [2560, 1440], LONG = [2560, 1097], TALL = [1080, 1920];
/** `[file, width, height, quality]`, cut from the middle of the picture; a `.jpg` is a shared link's. */
const card = (name) => [[`front/${name}-1600.avif`, 1600, 900, 50], [`front/${name}-800.avif`, 800, 450, 54]];
const top = (name) => [[`front/${name}-2560.avif`, 2560, 1440, 50], [`front/${name}-1600.avif`, 1600, 900, 52], [`share/${name}.jpg`, 1200, 630, 84]];
const opening = (name) => [`opening/${name}.avif`, 1920, 823, 48], share = (name) => [`share/${name}.jpg`, 1200, 630, 84];
/** `at`: one of the place's views, or [x, z, towards x, towards z, degrees up]; `rise`: so many metres over a walker's eye; `time` and `date`: an hour and a day of the year other than those the place opens at. */
const SHOTS = {
  pond: { place: "grove", at: [20, 30, 4, 8, 9], size: WIDE, to: [["front/pond-2560.avif", 2560, 1440, 52], ["front/pond-1440.avif", 1440, 810, 55], ["share/front.jpg", 1200, 630, 84]] },
  pondTall: { place: "grove", at: [20, 30, 4, 8, 9], size: TALL, to: [["front/pond-tall.avif", 900, 1600, 52]] },
  grove: { place: "grove", at: 3, size: WIDE, to: card("grove") },
  trees: { place: "grove", at: [-56, 8, -32, 2, 6], time: 9, date: 284, size: WIDE, to: top("trees") },
  groveOpening: { place: "grove", at: 1, size: LONG, to: [opening("grove")] },
  desert: { place: "desert", at: 1, size: LONG, to: [...card("desert"), opening("desert"), share("desert")] },
  rocks: { place: "desert", at: 4, size: WIDE, to: top("rocks") },
  lake: { place: "lake", at: 1, size: LONG, to: [...card("lake"), opening("lake"), share("lake")] },
  flora: { place: "lake", at: 1, size: WIDE, to: top("flora") },
  jungle: { place: "jungle", at: 1, size: LONG, to: [...card("jungle"), opening("jungle"), share("jungle")] },
};
/** The makers' own tables, without what stands round them. */
const TABLES = {
  studio: { page: "studio.html#tree/Oak", ready: "document.documentElement.dataset.studio === 'made' && !!document.documentElement.dataset.floor", settle: "(() => { const { camera, controls: { target }, controls, drawn } = __studio.view; camera.position.sub(target).multiplyScalar(0.7).add(target); controls.update(); return drawn(true); })()", size: LONG, to: [opening("studio"), share("studio")] },
  ground: { page: "ground.html#beechFloor/1", ready: "document.documentElement.dataset.ground === 'made'", settle: "__ground.view.drawn()", size: LONG, to: [opening("ground"), share("ground")] },
};
const only = arg("--only", ""), asked = Object.keys(SHOTS).filter((n) => !only || only.split(",").includes(n)), raw = resolve(arg("--raw", mkdtempSync(join(tmpdir(), "biome-front-"))));
mkdirSync(raw, { recursive: true });
for (const f of ["front", "opening", "share"]) mkdirSync(join(assets, f), { recursive: true });
/** Takes the window as it is, and lays it down in each size asked for. */
async function keep(name, to) {
  const png = join(raw, `${name}.png`);
  writeFileSync(png, Buffer.from((await c.ask("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
  for (const [file, w, h, quality] of to) {
    const out = join(assets, file), cut = join(raw, "cut.png"), fit = ["-resize", `${w}x${h}^`, "-gravity", "center", "-crop", `${w}x${h}+0+0`, "+repage", "-strip"];
    if (file.endsWith(".jpg")) execFileSync("magick", [png, ...fit, "-interlace", "Plane", "-quality", String(quality), out]);
    else {
      execFileSync("magick", [png, ...fit, cut]);
      execFileSync("avifenc", ["-s", "4", "-q", String(quality), "--jobs", "4", cut, out], { stdio: "ignore" });
      rmSync(cut);
    }
    console.log(file, `${w} × ${h}`, `${Math.round(statSync(out).size / 1024)} kB`);
  }
}
const c = await silentChrome({ width: WIDE[0], height: WIDE[1], keep: arg("--keep", ""), free: true });
try {
  for (const place of new Set(asked.map((n) => SHOTS[n].place))) {
    await c.ask("Page.navigate", { url: `${c.home}grove.html?place=${place}&quality=ultra&sharp=1&view=1` });
    const since = performance.now();
    while (!(await c.run("!!(globalThis.__grove?.ready && __grove.pictures)"))) {
      if (performance.now() - since > 300000 || c.said.some((s) => s.startsWith("exception"))) throw new Error(`${place} did not open: ${c.said.slice(0, 3).join("; ")}`);
      await pause(300);
    }
    await c.run("document.head.append(Object.assign(document.createElement('style'), { textContent: '#foot, #fine, #bar, #take, #mark, #still { display: none !important; } #view { opacity: 1 !important; transition: none !important; }' }))");
    for (const name of asked.filter((n) => SHOTS[n].place === place)) {
      const { at, rise = 0, time, date, size: [width, height], to } = SHOTS[name];
      await c.ask("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      // (The picture is gathered from many: so many frames after a change of place, it stands.)
      await c.run(`(async () => { globalThis.opened ??= { ...__grove.day }; __grove.day.clock = ${time ?? "opened.clock"}; __grove.day.date = ${date ?? "opened.date"}; __grove.rise = ${rise}; __grove.stand(${JSON.stringify(at)}); const to = __grove.frames + 90; while (__grove.frames < to) await new Promise((r) => setTimeout(r, 30)); })()`);
      await keep(name, to);
    }
  }
  for (const [name, { page, ready, settle, size: [width, height], to }] of Object.entries(TABLES).filter(([n]) => !only || only.split(",").includes(n))) {
    await c.ask("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await c.ask("Page.navigate", { url: c.home + page });
    const since = performance.now();
    while (!(await c.run(ready))) {
      if (performance.now() - since > 300000 || c.said.some((s) => s.startsWith("exception"))) throw new Error(`${name} did not open: ${c.said.slice(0, 3).join("; ")}`);
      await pause(300);
    }
    await c.run("document.head.append(Object.assign(document.createElement('style'), { textContent: '#foot, .pane { display: none !important; }' }))");
    await c.run(settle);
    await keep(name, to);
  }
} finally {
  await c.close();
}
if (c.said.length) console.log(`The page had this to say:\n  ${[...new Set(c.said)].slice(0, 8).join("\n  ")}`);
process.exit(0);
