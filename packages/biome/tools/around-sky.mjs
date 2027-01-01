#!/usr/bin/env node
// The sky of made places, looked at toward the sun, across it and with it behind one.
//
//   node tools/around-sky.mjs --out <folder> [--keep <folder>] [--up 14] 1 7@12 13@20.5 …
//
// (A number, and the hour of the clock where it is not to be the place's own.) `<number>-<hour>-toward|side|behind.jpg`.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pause, silentChrome } from "./silent-chrome.mjs";

const args = process.argv.slice(2), arg = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const out = resolve(arg("--out", "around-sky")), more = arg("--query", ""), keep = arg("--keep", ""), up = Number(arg("--up", 14)), where = args.map((a) => a.split("@"));
mkdirSync(out, { recursive: true });
const { ask, run, said, home, close } = await silentChrome({ width: 1280, height: 720, keep, minutes: 6 });
let bad = 0;
try {
  for (const [seed, hour] of where) {
    const began = performance.now();
    await ask("Page.navigate", { url: `${home}grove.html?seed=${seed}&quality=high${hour ? `&time=${hour}` : ""}&${more}` });
    let there = false;
    while (!(there = await run(`location.search.includes("seed=${seed}&") && !!(window.__grove && __grove.ready && __grove.pictures && document.querySelector("#view.there"))`)) && performance.now() - began < 60000) await pause(300);
    if (!there) { bad++; console.log(`${seed}: did not come`); continue; }
    await run(`document.head.append(Object.assign(document.createElement("style"), { textContent: "body > :not(#view) { display: none !important } #view { transition: none !important; opacity: 1 !important }" }))`);
    for (const [name, turn] of [["toward", 0], ["side", Math.PI / 2], ["behind", Math.PI]]) {
      await run(`(() => { const s = __grove.grove.sun.value ?? __grove.grove.sun, a = Math.atan2(s.x, s.z) + ${turn}, [x, z] = __grove.at.toArray(); __grove.stand([x, z, x + 100 * Math.sin(a), z + 100 * Math.cos(a), ${up}]); })()`);
      await pause(1600);
      const { result } = await ask("Page.captureScreenshot", { format: "jpeg", quality: 92 });
      writeFileSync(join(out, `${seed}-${hour ?? "own"}-${name}.jpg`), Buffer.from(result.data, "base64"));
    }
    const wrong = await run("[...new Set(window.__grove?.errors ?? ['no page'])].slice(0, 2).join(' | ')");
    if (wrong) { bad++; console.log(`${seed}: ${wrong}`); }
  }
  for (const s of [...new Set(said)].slice(0, 5)) { bad++; console.log(s); }
} finally { await close(); }
console.log(bad ? `${bad} complaints` : `${3 * where.length} pictures, no complaint`);
process.exit(bad ? 1 : 0);
