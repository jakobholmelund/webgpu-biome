#!/usr/bin/env node
// Grows the trees of src/grove/layout.ts (`SHAPES`) and writes them to src/grove/trees.ctrees, which the page draws them
// from. Run it after changing a shape or adding one: `pnpm grow`. Moving, turning or scaling trees does not need it.
// All of them take under a minute on a fast computer. Each is kept in node_modules/.cache/grove, so the next time only what
// has changed is grown.
//
//   node tools/grow.mjs [--jobs 4] [--fresh]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { ALL_SPECIES, cookTrees, growCambiumTree, packCookedTrees, squeezeCookedTrees } from "webgpu-trees";
import { LEAVES, SCANS, SHAPES, SPECIES } from "../src/grove/layout.ts";

const species = SPECIES.map((name) => {
  const s = ALL_SPECIES.find((q) => q.name === name);
  if (!s) throw new Error(`webgpu-trees has no "${name}". It has: ${ALL_SPECIES.map((q) => q.name).join(", ")}`);
  return LEAVES[name] ? { ...s, leafColor: LEAVES[name] } : s;
});
const sizeOf = ({ height, crownRadius, crownBase, trunkRadius }) => ({ height, crownRadius, crownBase, trunkRadius });

if (!isMainThread) {
  parentPort.on("message", (i) => {
    const s = SHAPES[i], begun = performance.now();
    parentPort.postMessage({ i, tree: growCambiumTree(species[s.species], sizeOf(s), s.seed, undefined, { ideal: s.ideal ?? 1, targetWoodNodes: s.nodes ?? 1500 }), ms: performance.now() - begun });
  });
} else {
  const here = resolve(import.meta.dirname, ".."), kept = resolve(here, "node_modules/.cache/grove"), out = resolve(here, "src/grove/trees.ctrees");
  const { version } = JSON.parse(readFileSync(resolve(here, "node_modules/webgpu-trees/package.json"), "utf8"));
  const fileOf = (s) => resolve(kept, `${[s.id, SPECIES[s.species], ...Object.values(sizeOf(s)), s.seed, s.ideal ?? 1, s.nodes ?? 1500, version].join("-").replace(/[^\w.-]/g, "")}.v8`);
  mkdirSync(kept, { recursive: true });
  const twin = SHAPES.find((s, i) => SHAPES.findIndex((q) => q.species === s.species && q.seed === s.seed) !== i);
  if (twin) throw new Error(`"${twin.id}" has the species and the seed of another shape: give it a seed of its own`);

  const grown = SHAPES.map((s) => (!process.argv.includes("--fresh") && existsSync(fileOf(s)) ? deserialize(readFileSync(fileOf(s))) : null));
  // (The tallest first: they take longest.)
  const queue = SHAPES.map((_, i) => i).filter((i) => !grown[i]).sort((a, b) => SHAPES[b].height - SHAPES[a].height);
  const flag = process.argv.indexOf("--jobs"), jobs = flag > 0 ? Number(process.argv[flag + 1]) : 4;
  console.log(`${SHAPES.length - queue.length} kept from before, ${queue.length} to grow`);
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, () => new Promise((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url));
    const next = () => (queue.length ? worker.postMessage(queue.shift()) : void worker.terminate().then(done));
    worker.on("error", fail);
    worker.on("message", ({ i, tree, ms }) => {
      grown[i] = tree;
      writeFileSync(fileOf(SHAPES[i]), serialize(tree));
      console.log(`${SHAPES[i].id}: ${(ms / 1000).toFixed(1)} s`);
      next();
    });
    next();
  })));
  const pack = cookTrees({
    look: "real", growthModel: "cambium", species, trees: [], scans: SCANS,
    shapes: SHAPES.map((s) => ({ species: s.species, seed: s.seed, ...sizeOf(s) })),
    grow: (sp, _size, seed) => ({ ...grown[SHAPES.findIndex((s) => species[s.species].name === sp.name && s.seed === seed)], species: sp }),
  }, { includeGeometry: false });
  const file = await squeezeCookedTrees(packCookedTrees(pack));
  writeFileSync(out, file);
  console.log(`${SHAPES.length} shapes, ${(file.byteLength / 1e6).toFixed(1)} MB -> ${out}`);
}
