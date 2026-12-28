#!/usr/bin/env node
// Copies the grove's own code (lab/grove) and its baked trees into examples/grove, the folder people copy to start from.
// There it stands on the packages from npm instead of this workspace. What is written for the starter alone (its page, its
// start file, its README) is left as it is. test/starter.test.ts fails where the copy has fallen behind.
//
//   node tools/make-starter.mjs

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = resolve(import.meta.dirname, ".."), FROM = resolve(HERE, "lab/grove");
export const STARTER = resolve(HERE, "../../examples/grove");
/** The grove without what only the site's page has: a tree taken home as a file. */
export const FILES = ["finish", "glow", "hills", "hours", "land", "layout", "levels", "life", "pace", "rebuild", "scene", "shade", "site", "sky", "stones", "water"].map((n) => `${n}.ts`);

/** What reads otherwise outside this repository: [in which file, what, as what]. Each has to be found. */
const SAID = [
  ["scene.ts", `(found.use !== "meshes" && import.meta.env.DEV) || found.missing.length`, "found.missing.length"],
  ["scene.ts", "Run node tools/cook-grove.mjs.", "Run: pnpm grow"],
  ["scene.ts", "(src/ground-scans.ts)", "(webgpu-biome's ground-scans)"],
  ["sky.ts", "(src/world/volumetricSky.ts)", "(webgpu-biome's volumetricSky)"],
  ["hours.ts", "Read by the page and\n// by test/grove.test.ts. At", "At"],
  ["layout.ts", "// trees (tools/cook-grove.mjs).", "// trees (tools/grow.mjs)."],
  ["layout.ts", "that are grown (tools/cook-grove.mjs)", "that are grown (tools/grow.mjs)"],
];

/** A file of the grove as the starter has it. */
export function starterFile(name) {
  let code = readFileSync(resolve(FROM, name), "utf8").replaceAll(`from "../../src/index.ts"`, `from "webgpu-biome"`);
  for (const [file, what, as] of SAID) if (file === name) {
    if (!code.includes(what)) throw new Error(`lab/grove/${name} no longer says "${what}": see SAID in tools/make-starter.mjs`);
    code = code.replaceAll(what, as);
  }
  const strays = code.match(/from "\.\.\/[^"]*"|cook-grove|\btest\/|\bsrc\/|\blab\//g);
  if (strays) throw new Error(`lab/grove/${name} points out of its folder: ${strays.join(", ")}`);
  return code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const to = resolve(STARTER, "src/grove");
  mkdirSync(to, { recursive: true });
  for (const name of FILES) writeFileSync(resolve(to, name), starterFile(name));
  // (Without meshes, as the site has them: the page makes those in a second or two.)
  const trees = resolve(HERE, "public/grove/small/trees.ctrees");
  if (existsSync(trees)) copyFileSync(trees, resolve(to, "trees.ctrees"));
  else console.warn("No public/grove/small/trees.ctrees to copy: node tools/cook-grove.mjs makes it. The starter keeps the trees it has.");
  console.log(`${FILES.length} files${existsSync(trees) ? " and the trees" : ""} -> ${to}`);
}
