#!/usr/bin/env node
// Real pictures of many made places (`grove.html?seed=…`), one after the other in the shared, headless, silent Chrome.
//
//   node tools/place-sheet.mjs --out <folder> --seeds 1-24 [--views 1] [--size 1600x900] [--query layout=tarn]
//        [--keep <folder>] [--wait 2.5]
//
// Two or three of these beside each other, each with a `--keep` of its own and a share of the seeds, are done soonest.
// `--sheet <file.jpg>` lays the pictures that lie in --out out on one sheet instead, `--columns` in a row, numbered
// (`--only 7,8,9`: those of these seeds).

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { openPage } from "../../../tooling/browser.mjs";
import { pause, silentChrome } from "./silent-chrome.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const out = resolve(arg("--out", "place-pictures"));
mkdirSync(out, { recursive: true });
let failed = false;
if (arg("--sheet", "")) {
  const columns = Number(arg("--columns", 4)), wide = Number(arg("--wide", 600)), high = Math.round((wide * 9) / 16), only = arg("--only", "").split(",").filter(Boolean);
  const files = readdirSync(out).filter((f) => /^\d+-\d+\.jpg$/.test(f) && (!only.length || only.includes(f.split("-")[0]))).sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]) || a.localeCompare(b)), rows = Math.ceil(files.length / columns);
  if (!files.length) throw new Error(`no pictures in ${out}`);
  const page = await openPage({ name: "biome place-sheet", width: wide * columns, height: high * rows, minutes: 3 });
  try {
    const cells = files.map((f) => `<figure><img src="data:image/jpeg;base64,${readFileSync(join(out, f)).toString("base64")}"><figcaption>${f.replace(/-1\.jpg|\.jpg/, "")}</figcaption></figure>`).join("");
    const { frameTree } = await page.send("Page.getFrameTree");
    await page.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<style>body{margin:0;display:grid;grid-template-columns:repeat(${columns},${wide}px)}figure{margin:0;position:relative;height:${high}px}img{width:100%;height:100%;display:block}figcaption{position:absolute;left:0;top:0;background:#000a;color:#fff;font:600 17px system-ui;padding:3px 9px}</style>${cells}` });
    await pause(900);
    const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 88 });
    writeFileSync(resolve(arg("--sheet")), Buffer.from(data, "base64"));
  } finally { await page.close(); }
} else {
  const [a, b] = arg("--seeds", "1-6").split("-").map(Number), listed = arg("--list", ""), seeds = listed ? listed.split(",").map(Number) : Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i), views = arg("--views", "1").split(",").map(Number), [width, height] = arg("--size", "1600x900").split("x").map(Number);
  const chrome = await silentChrome({ width, height, keep: arg("--keep", ""), minutes: 15 }), { ask, run, said } = chrome;
  try {
    for (const seed of seeds) {
      const t0 = performance.now(), before = said.length;
      await ask("Page.navigate", { url: `${chrome.home}grove.html?seed=${seed}&quality=high&${arg("--query", "")}` });
      let there = false;
      while (!(there = await run(`location.search.includes("seed=${seed}&") && !!(window.__grove && __grove.ready && __grove.pictures && document.querySelector("#view.there"))`)) && performance.now() - t0 < 60000 && !said.slice(before).some((s) => s.startsWith("exception"))) await pause(250);
      const took = (performance.now() - t0) / 1000;
      if (!there) { failed = true; console.log(`${seed}: did not come: ${said.slice(before).join(" | ").slice(0, 600)}`); continue; }
      await run(`document.head.append(Object.assign(document.createElement("style"), { textContent: "body > :not(#view) { display: none !important } #view { transition: none !important; opacity: 1 !important }" }))`);
      for (const v of views) {
        await run(`__grove.stand(${v})`);
        await pause(Number(arg("--wait", "2.5")) * 1000);
        const shot = await ask("Page.captureScreenshot", { format: "jpeg", quality: 90 });
        writeFileSync(join(out, `${seed}-${v}.jpg`), Buffer.from(shot.result.data, "base64"));
      }
      const { errors, counts, steps } = await run("({ errors: [...new Set(__grove.errors)].slice(0, 3), counts: __grove.counts, steps: __grove.steps })");
      console.log(`${seed}: there after ${took.toFixed(1)} s, made in ${((steps.made - steps["Raising the mountains"]) / 1000).toFixed(1)}`, JSON.stringify(counts), errors.length ? errors : "", [...new Set(said.slice(before))].slice(0, 3).join(" | ").slice(0, 500));
      if (errors.length) failed = true;
    }
  } finally { await chrome.close(); }
}
process.exit(failed ? 1 : 0);
