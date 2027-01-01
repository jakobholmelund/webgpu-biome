#!/usr/bin/env node
// Writes src/scanned/catalogue.ts (the woodland's), desert.ts and coast.ts from what the bakes left (<group>.json,
// cover.json) and which files they made.
//   node packages/rocks/tools/scanned/catalogue.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url);
const read = (f) => (existsSync(here(f)) ? JSON.parse(readFileSync(here(f), "utf8")) : {});
const url = (f) => `new URL("./assets/${f}", import.meta.url).href`;
const vec = (v) => `[${v.join(", ")}]`;

/** The sheets and things of one book, under these names. */
function list(things, sheetsName, name, type, about) {
  const sheets = [...new Set(things.map((t) => t.sheet))], out = [];
  out.push(`// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const ${sheetsName} = {`);
  for (const s of sheets) out.push(`  ${s}: { name: "${s}", colour: ${url(`${s}.colour.avif`)}, normal: ${url(`${s}.normal.avif`)}, more: ${url(`${s}.more.avif`)} },`);
  out.push(`} as const satisfies Record<string, ScannedSheet>;

/** ${about} */
export const ${name} = {`);
  for (const t of things) {
    const top = Buffer.from(t.top.values).toString("base64");
    out.push(`  ${t.name}: {
    name: "${t.name}", sheet: ${sheetsName}.${t.sheet}, stuff: "${t.stuff}", moss: ${t.moss ?? 1},${["grain", "shine"].map((k) => (t[k] === undefined ? "" : ` ${k}: ${t[k]},`)).join("")} mesh: ${url(`${t.name}.mesh`)},
    size: ${t.size}, bounds: { radius: ${t.bounds.radius}, top: ${t.bounds.top}, under: ${t.bounds.under}, foot: ${t.bounds.foot} },
    levels: [${t.levels.map((l) => `{ vertices: ${l.vertices}, corners: ${l.corners}, off: ${l.off} }`).join(", ")}],
    top: { half: ${t.top.half}, cells: ${t.top.cells}, step: ${t.top.step}, values: "${top}" },
    credit: ${JSON.stringify(t.credit)},
  },`);
  }
  out.push(`} as const satisfies Record<string, ScannedAsset>;
export type ${type} = keyof typeof ${name};
`);
  console.log(`${name}: ${things.length} things on ${sheets.length} sheets`);
  return out;
}

const cover = read("cover.json");
const base = list(Object.values(read("catalogue.json")), "SHEETS", "SCANNED", "ScannedName", "Everything there is to place. Sizes in metres; `credit` says where each came from.");
base.push(`/** The tiles laid over every one of them (tools/scanned/cover.py): three numbers a dot and one more. */
export const COVER = {
  layers: [
${["moss", "lichen", "litter", "grain"].map((n) => `    [${url(`cover.${n}.avif`)}, ${url(`cover.${n}.a.avif`)}],`).join("\n")}
  ],
  /** Moss's colour (sRGB) is base + first * its first number + second * its second. */
  moss: { base: ${vec(cover.moss.base)}, first: ${vec(cover.moss.first)}, second: ${vec(cover.moss.second)} },
} as const;
`);
writeFileSync(here("../../src/scanned/catalogue.ts"), base.join("\n"));
for (const [group, about] of [
  ["desert", "The rocks of the dry lands: red sandstone, and what volcanoes leave."],
  ["coast", "The rocks of the coast and the hills: chalk, limestone and slate."],
  ["cliffs", "Modular cliff faces, hero formations, and woodland dead wood."],
]) {
  const G = group.toUpperCase();
  writeFileSync(here(`../../src/scanned/${group}.ts`), list(Object.values(read(`${group}.json`)), `${G}_SHEETS`, `SCANNED_${G}`, `Scanned${group[0].toUpperCase()}${group.slice(1)}Name`, about).join("\n"));
}
