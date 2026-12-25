#!/usr/bin/env node
// Writes src/scanned/catalogue.ts from what the bake left (catalogue.json, cover.json) and which files it made.
//   node packages/rocks/tools/scanned/catalogue.mjs
import { readFileSync, writeFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url);
const things = Object.values(JSON.parse(readFileSync(here("catalogue.json"), "utf8")));
const cover = JSON.parse(readFileSync(here("cover.json"), "utf8"));
const url = (f) => `new URL("./assets/${f}", import.meta.url).href`;
const sheets = [...new Set(things.map((t) => t.sheet))];
const vec = (v) => `[${v.join(", ")}]`;

const out = [];
out.push(`// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const SHEETS = {`);
for (const s of sheets) out.push(`  ${s}: { name: "${s}", colour: ${url(`${s}.colour.avif`)}, normal: ${url(`${s}.normal.avif`)}, more: ${url(`${s}.more.avif`)} },`);
out.push(`} as const satisfies Record<string, ScannedSheet>;

/** Everything there is to place. Sizes in metres; \`credit\` says where each came from. */
export const SCANNED = {`);
for (const t of things) {
  const top = Buffer.from(t.top.values).toString("base64");
  out.push(`  ${t.name}: {
    name: "${t.name}", sheet: SHEETS.${t.sheet}, stuff: "${t.stuff}", moss: ${t.moss ?? 1}, mesh: ${url(`${t.name}.mesh`)},
    size: ${t.size}, bounds: { radius: ${t.bounds.radius}, top: ${t.bounds.top}, under: ${t.bounds.under}, foot: ${t.bounds.foot} },
    levels: [${t.levels.map((l) => `{ vertices: ${l.vertices}, corners: ${l.corners}, off: ${l.off} }`).join(", ")}],
    top: { half: ${t.top.half}, cells: ${t.top.cells}, step: ${t.top.step}, values: "${top}" },
    credit: ${JSON.stringify(t.credit)},
  },`);
}
out.push(`} as const satisfies Record<string, ScannedAsset>;
export type ScannedName = keyof typeof SCANNED;

/** The tiles laid over every one of them (tools/scanned/cover.py): three numbers a dot and one more. */
export const COVER = {
  layers: [
${["moss", "lichen", "litter", "grain"].map((n) => `    [${url(`cover.${n}.avif`)}, ${url(`cover.${n}.a.avif`)}],`).join("\n")}
  ],
  /** Moss's colour (sRGB) is base + first * its first number + second * its second. */
  moss: { base: ${vec(cover.moss.base)}, first: ${vec(cover.moss.first)}, second: ${vec(cover.moss.second)} },
} as const;
`);
writeFileSync(here("../../src/scanned/catalogue.ts"), out.join("\n"));
console.log(`${things.length} things on ${sheets.length} sheets`);
