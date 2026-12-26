#!/usr/bin/env node
// Grows the trees of a place (its `SHAPES`) with Cambium at its perfected setting and writes them to public/grove, where
// lab/grove.html finds them: the grove's own (lab/grove/layout.ts) to trees.ctrees, with --place jungle those of
// lab/places/jungleWood.ts to jungle.ctrees, and with --place studio one of every kind (lab/studio/wood.ts, always
// --compact) to studio.ctrees, for lab/studio.html. Growing takes minutes, so it is done here once and never on the page. Each
// tree is kept in node_modules/.cache/grove, so only what is new or changed is grown; --fresh grows them all, which a
// change to the grower itself asks for.
// --compact leaves the meshes out: a file a fraction of the size, and a page that spends its start making them.
//
//   node tools/cook-grove.mjs [--place jungle|studio] [--jobs 4] [--nodes 1500] [--fresh] [--compact]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ALL_SPECIES, TREES_VERSION, checkGrownSize, cookTrees, growCambiumTree, packCookedTrees, squeezeCookedTrees } from "../../trees/src/index.ts";

const WOODS = { grove: { from: "../lab/grove/layout.ts", to: "trees.ctrees" }, jungle: { from: "../lab/places/jungleWood.ts", to: "jungle.ctrees" }, studio: { from: "../lab/studio/wood.ts", to: "studio.ctrees", compact: true } };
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
  const fileOf = (s) => resolve(kept, `${s.id}-${[SPECIES[s.species], ...Object.values(sizeOf(s)), s.seed, s.ideal ?? 1, s.nodes ?? nodes, TREES_VERSION].join("-").replace(/[^\w.-]/g, "")}.v8`);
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
  const pack = cookTrees({
    look: "real", growthModel: "cambium", species, trees: [], scans: SCANS,
    shapes: SHAPES.map((s) => ({ species: s.species, seed: s.seed, ...sizeOf(s) })),
    grow: (sp, _size, seed) => { const i = SHAPES.findIndex((s) => species[s.species].name === sp.name && s.seed === seed); if (i < 0) throw new Error(`${sp.name} ${seed} was not grown`); return { ...grown[i], species: sp }; },
  }, { includeGeometry: !wood.compact && !process.argv.includes("--compact") });
  for (const [i, v] of pack.variants.entries()) for (const w of checkGrownSize(v.card)) console.log(`[cook-grove] ${SHAPES[i].id}: ${w.says}`);
  const raw = packCookedTrees(pack), file = await squeezeCookedTrees(raw);
  const out = resolve(dirname(fileURLToPath(import.meta.url)), `../public/grove/${wood.to}`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, file);
  console.log(`[cook-grove] ${pack.variants.length} shapes, ${(raw.byteLength / 1e6).toFixed(1)} MB, squeezed to ${(file.byteLength / 1e6).toFixed(2)} MB -> ${out}`);
}
