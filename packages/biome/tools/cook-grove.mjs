#!/usr/bin/env node
// Grows the trees of a place (its `SHAPES`) with Cambium at its perfected setting and writes them to public/grove, where
// the pages find them: the grove's own (lab/grove/layout.ts) to trees.ctrees, with --place jungle or lake those of
// lab/places/jungleWood.ts or lakeWood.ts to jungle.ctrees or lake.ctrees, each a second time without meshes to small/,
// which is what a build ships (vite.config.ts): the page makes the meshes itself in a second or two. With --place studio
// it grows one of every kind (lab/studio/wood.ts), without meshes, each to a file of its own in studio/, for studio.html,
// which shows one at a time. Growing takes minutes, so it is done here once and never on the page. Each tree is kept in
// node_modules/.cache/grove, so only what is new or changed is grown; --fresh grows them all, which a change to the
// grower itself asks for.
//
//   node tools/cook-grove.mjs [--place jungle|lake|studio] [--jobs 4] [--nodes 1500] [--fresh]

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ALL_SPECIES, TREES_VERSION, checkGrownSize, cookTrees, growCambiumTree, packCookedTrees, squeezeCookedTrees } from "../../trees/src/index.ts";
import { CAMBIUM_GROWTH_RECIPE } from "../../trees/src/tree.ts";

const WOODS = { grove: { from: "../lab/grove/layout.ts", to: "trees.ctrees" }, jungle: { from: "../lab/places/jungleWood.ts", to: "jungle.ctrees" }, lake: { from: "../lab/places/lakeWood.ts", to: "lake.ctrees" }, studio: { from: "../lab/studio/wood.ts" } };
const place = isMainThread ? (process.argv.includes("--place") ? process.argv[process.argv.indexOf("--place") + 1] : "grove") : workerData.place, wood = WOODS[place];
if (!wood) throw new Error(`[cook-grove] no place "${place}": ${Object.keys(WOODS).join(", ")}`);
const { LEAVES, SCANS, SHAPES, SPECIES } = await import(wood.from);
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? Number(process.argv[i + 1]) : fallback; };
const species = SPECIES.map((name) => { const s = ALL_SPECIES.find((q) => q.name === name); return LEAVES[name] ? { ...s, leafColor: LEAVES[name] } : s; });
const sizeOf = ({ height, crownRadius, crownBase, trunkRadius }) => ({ height, crownRadius, crownBase, trunkRadius });

if (!isMainThread) {
  parentPort.on("message", (i) => {
    const s = SHAPES[i], t0 = performance.now();
    const tree = growCambiumTree(species[s.species], sizeOf(s), s.seed, undefined, { ideal: s.ideal ?? 1, targetWoodNodes: s.nodes ?? workerData.nodes });
    parentPort.postMessage({ i, tree, ms: performance.now() - t0 });
  });
} else {
  const jobs = arg("--jobs", 4), nodes = arg("--nodes", 1500), grown = new Array(SHAPES.length);
  // (The tallest first: they take longest.)
  const kept = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/.cache/grove");
  mkdirSync(kept, { recursive: true });
  const fileOf = (s) => resolve(kept, `${s.id}-${[SPECIES[s.species], ...Object.values(sizeOf(s)), s.seed, s.ideal ?? 1, s.nodes ?? nodes, TREES_VERSION, `r${CAMBIUM_GROWTH_RECIPE}`].join("-").replace(/[^\w.-]/g, "")}.v8`);
  if (!process.argv.includes("--fresh")) SHAPES.forEach((s, i) => { if (existsSync(fileOf(s))) grown[i] = deserialize(readFileSync(fileOf(s))); });
  const queue = SHAPES.map((_, i) => i).filter((i) => !grown[i]).sort((a, b) => SHAPES[b].height - SHAPES[a].height);
  console.log(`[cook-grove] ${SHAPES.length - queue.length} kept, ${queue.length} to grow`);
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, () => new Promise((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { nodes, place } });
    const next = () => (queue.length ? worker.postMessage(queue.shift()) : void worker.terminate().then(done));
    worker.on("error", fail);
    worker.on("message", ({ i, tree, ms }) => {
      grown[i] = tree;
      writeFileSync(fileOf(SHAPES[i]), serialize(tree));
      console.log(`[cook-grove] ${SHAPES[i].id}: ${(ms / 1000).toFixed(1)} s, ${tree.skeleton.count} wood nodes, ${tree.clumps.count} sprays`);
      next();
    });
    next();
  })));
  /** The shapes of these numbers as one file. */
  const bake = async (which, compact) => {
    const pack = cookTrees({
      look: "real", growthModel: "cambium", species, trees: [], scans: SCANS,
      shapes: which.map((i) => ({ species: SHAPES[i].species, seed: SHAPES[i].seed, ...sizeOf(SHAPES[i]) })),
      grow: (sp, _size, seed) => { const i = SHAPES.findIndex((s) => species[s.species].name === sp.name && s.seed === seed); if (i < 0) throw new Error(`${sp.name} ${seed} was not grown`); return { ...grown[i], species: sp }; },
    }, { includeGeometry: !compact });
    if (compact) for (const [k, v] of pack.variants.entries()) for (const w of checkGrownSize(v.card)) console.log(`[cook-grove] ${SHAPES[which[k]].id}: ${w.says}`);
    return squeezeCookedTrees(packCookedTrees(pack));
  };
  const out = resolve(dirname(fileURLToPath(import.meta.url)), "../public/grove", wood.to ?? place), all = SHAPES.map((_, i) => i);
  // (One of its own for each, or one for them all, twice: with meshes, and in small/ without.)
  const files = wood.to ? [[out, all, false], [resolve(out, "../small", wood.to), all, true]] : all.map((i) => [resolve(out, `${SHAPES[i].id}.ctrees`), [i], true]);
  if (!wood.to) rmSync(out, { recursive: true, force: true });
  let bytes = 0;
  for (const [to, which, compact] of files) {
    const file = await bake(which, compact);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, file);
    bytes += file.byteLength;
    if (wood.to) console.log(`[cook-grove] ${SHAPES.length} shapes${compact ? " without meshes" : ""}, ${(file.byteLength / 1e6).toFixed(2)} MB -> ${to}`);
  }
  if (!wood.to) console.log(`[cook-grove] ${files.length} files, ${(bytes / 1e6).toFixed(2)} MB -> ${out}`);
}
