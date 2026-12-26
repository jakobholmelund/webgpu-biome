#!/usr/bin/env node
// The little pictures on the studio's shelves (lab/studio.html): every tree, plant and rock as its own file has it, one
// sheet a kind, taken by the studio itself in a headless, silent Chrome. Run it again when a thing is new or has changed.
//
//   node tools/cook-cards.mjs [--kinds tree,plant,rock] [--only id,id] [--side 192] [--keep <folder>] [--large <folder>]
//
// --only looks at a few and writes no sheet but to --large, which takes each picture on its own. The trees come from
// public/grove/studio.ctrees (tools/cook-grove.mjs --place studio). It needs `magick` and `avifenc`.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pause, silentChrome } from "./silent-chrome.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const kinds = arg("--kinds", "tree,plant,rock").split(","), only = arg("--only", "").split(",").filter(Boolean), large = arg("--large", ""), side = Number(arg("--side", large ? "480" : "192"));
const assets = resolve(import.meta.dirname, "../lab/assets/studio"), cards = JSON.parse(readFileSync(join(assets, "cards.json"), "utf8")), scratch = mkdtempSync(join(tmpdir(), "biome-cards-"));
if (large) mkdirSync(large, { recursive: true });
const chrome = await silentChrome({ width: 1400, height: 900, keep: arg("--keep", "") });
let failed = false;
try {
  await chrome.ask("Page.navigate", { url: `${chrome.home}lab/studio.html#rock/stoneRound/1` });
  for (let t = 0; !(await chrome.run("!!globalThis.__studio && document.documentElement.dataset.studio === 'made'")); t++) {
    // (A cold server may take minutes over it; a module that cannot be served never comes.)
    const why = chrome.said.find((s) => s.startsWith("exception") || s.includes("status of 5"));
    if (why || t > 1200) throw new Error(`the studio did not open: ${why ?? "ten minutes gone"}`);
    await pause(500);
  }
  for (const kind of kinds) {
    const ids = (await chrome.run(`__studio.things(${JSON.stringify(kind)})`)).filter((id) => !only.length || only.includes(id)), done = [];
    for (const id of ids) {
      const t0 = performance.now(), got = await chrome.run(`__studio.card(${JSON.stringify(kind)}, ${JSON.stringify(id)}, ${side})`);
      if (!got) { console.log(`${kind} ${id}: ${chrome.said.at(-1) ?? "no picture"}`); failed = true; continue; }
      const file = join(large || scratch, `${kind}-${id.replace(/\W+/g, "_")}.png`);
      writeFileSync(file, Buffer.from(got.picture.split(",")[1], "base64"));
      done.push({ id, file });
      console.log(`${kind} ${id}: ${got.says}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    if (only.length || large) continue;
    const sheet = join(scratch, `${kind}.png`);
    execFileSync("magick", ["montage", ...done.map((d) => d.file), "-tile", "8x", "-geometry", `${side}x${side}+0+0`, "-background", "#2b352c", sheet]);
    execFileSync("avifenc", ["-q", "62", "-s", "4", sheet, join(assets, `${kind}s.avif`)], { stdio: "ignore" });
    cards[kind] = done.map((d) => d.id);
    writeFileSync(join(assets, "cards.json"), `${JSON.stringify(cards)}\n`);
  }
} catch (e) { console.log(String(e)); failed = true; } finally {
  for (const s of [...new Set(chrome.said)].filter((s) => /^(error|exception)/.test(s)).slice(0, 8)) console.log(s);
  await chrome.close();
}
process.exit(failed ? 1 : 0);
