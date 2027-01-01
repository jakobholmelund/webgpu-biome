#!/usr/bin/env node
// Whether the clouds are what they were, to the last bit: both kinds are drawn with the time, the sun and the wind set by
// hand, and each picture's digest is held against those written down before.
//
//   node tools/clouds-proof.mjs --write <file.json> [--views <folder>]    writes them down
//   node tools/clouds-proof.mjs --check <file.json> [--views <folder>]    says which are otherwise
//
// The digests hold on one graphics card and one version of Chrome: write them down on the code before a change, and
// check after it on the same machine.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { silentChrome } from "./silent-chrome.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : ""; };
const write = arg("--write"), check = arg("--check"), views = arg("--views");
if (!write && !check) { console.error("say --write <file.json> or --check <file.json>"); process.exit(2); }
const chrome = await silentChrome({ width: 700, height: 400, keep: arg("--keep"), minutes: 4 });
let proofs;
try {
  await chrome.ask("Page.navigate", { url: `${chrome.home}LICENSE` });
  proofs = await chrome.run(`import("/tools/clouds-proof.ts").then((m) => m.prove(${JSON.stringify(arg("--only"))})).then((p) => p, (e) => String(e.stack ?? e))`);
} finally { await chrome.close(); }
if (!Array.isArray(proofs) || !proofs.length) { console.error("no proof:", proofs, [...new Set(chrome.said)].slice(0, 5).join("\n")); process.exit(1); }
if (views) { mkdirSync(resolve(views), { recursive: true }); for (const { name, view } of proofs) writeFileSync(join(resolve(views), `${name}.png`), Buffer.from(view.split(",")[1], "base64")); }
const now = Object.fromEntries(proofs.map(({ name, picture, shadow }) => [name, { picture, shadow }]));
if (write) { writeFileSync(resolve(write), `${JSON.stringify(now, null, 2)}\n`); console.log(`${proofs.length} written down`); }
let otherwise = 0;
if (check) {
  const was = JSON.parse(readFileSync(resolve(check), "utf8"));
  for (const name of Object.keys(arg("--only") ? now : { ...was, ...now })) for (const what of ["picture", "shadow"]) if (was[name]?.[what] !== now[name]?.[what]) { otherwise++; console.log(`otherwise: ${name}, its ${what}`); }
  console.log(otherwise ? `${otherwise} are otherwise` : `all ${proofs.length} are as they were, to the last bit`);
}
process.exit(otherwise ? 1 : 0);
