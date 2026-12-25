#!/usr/bin/env node
// CLI cooker for pre-baked binary `.ctrees` (CTR1) tree asset packs.
//
// Usage:
//   node tools/cook-trees.mjs --preset mixed --growth cambium --look real --out /tmp/mixed.ctrees
//   node tools/cook-trees.mjs --spec forest.json --squeeze --out forest.ctrees   (openCookedTrees reads it)
//   node tools/cook-trees.mjs --spec forest.json --gzip --out forest.ctrees

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import {
  ALL_SPECIES,
  STARTER_SPECIES,
  checkGrownSize,
  checkTreeSize,
  cookTrees,
  createTrees,
  openCookedTrees,
  packCookedTrees,
  squeezeCookedTrees,
  unpackCookedTrees,
} from "../src/index.ts";

function parseArgs(argv) {
  const out = {
    preset: "mixed",
    spec: null,
    growth: "cambium",
    look: "real",
    compact: false,
    gzip: false,
    squeeze: false,
    shapes: 2,
    outPath: "/tmp/cooked-forest.ctrees",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--preset") out.preset = argv[++i];
    else if (a === "--spec") out.spec = argv[++i];
    else if (a === "--growth") out.growth = argv[++i];
    else if (a === "--look") out.look = argv[++i];
    else if (a === "--compact") out.compact = true;
    else if (a === "--gzip") out.gzip = true;
    else if (a === "--squeeze") out.squeeze = true;
    else if (a === "--shapes") out.shapes = Math.max(1, Number(argv[++i]) || 2);
    else if (a === "--out") out.outPath = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: node tools/cook-trees.mjs [--preset mixed|pines|broadleaves|all-starters | --spec file.json] [--growth cambium|seasonal|classic] [--look real|stylized|painterly|sculpted] [--shapes N] [--compact] [--squeeze | --gzip] [--out file.ctrees]",
      );
      process.exit(0);
    }
  }
  return out;
}

function buildPreset(preset, shapes) {
  const namesByPreset = {
    mixed: ["Oak", "Beech", "Silver birch", "Stone pine", "Scots pine", "Douglas fir", "Weeping willow", "Gorse"],
    pines: ["Stone pine", "Scots pine", "Aleppo pine", "Monterey pine", "Torrey pine", "Corsican pine", "Eastern white pine"],
    broadleaves: ["Oak", "Beech", "Silver birch", "Plane", "Weeping willow", "Coast live oak", "Sugar maple", "Hornbeam"],
    "all-starters": STARTER_SPECIES.map((s) => s.name),
  };
  const names = namesByPreset[preset];
  if (!names) {
    throw new Error(`Unknown preset "${preset}". Use mixed | pines | broadleaves | all-starters.`);
  }
  const species = names.map((name) => {
    const sp = ALL_SPECIES.find((s) => s.name === name);
    if (!sp) throw new Error(`Missing species "${name}"`);
    return sp;
  });
  const count = Math.max(64, species.length * 8);
  const trees = Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / 8);
    const col = i % 8;
    const spIdx = i % species.length;
    const sp = species[spIdx];
    const scale = 0.85 + 0.3 * ((i % 4) / 3);
    return {
      x: (col - 3.5) * 18,
      y: 0,
      z: (row - 3.5) * 18,
      species: spIdx,
      height: sp.height * scale,
      crownRadius: sp.crownRadius * scale,
      crownBase: sp.crownBase * scale,
      trunkRadius: sp.trunkRadius * scale,
      seed: i * 17 + 3,
    };
  });
  return { species, trees, variants: { mostShapes: shapes } };
}

const args = parseArgs(process.argv.slice(2));
if (args.squeeze && args.gzip) throw new Error("--squeeze or --gzip, not both: a squeezed pack is deflated already.");
const base = args.spec
  ? JSON.parse(readFileSync(resolve(args.spec), "utf8"))
  : buildPreset(args.preset, args.shapes);

const options = {
  ...base,
  growthModel: base.growthModel ?? args.growth,
  look: base.look ?? args.look,
};

const tCook0 = performance.now();
const pack = cookTrees(options, { includeGeometry: !args.compact });
const bytes = packCookedTrees(pack);
const cookMs = performance.now() - tCook0;

// What a person should look at before a bake is used: sizes its species does not have, and trees that missed theirs.
const cards = pack.variants.map((v) => v.card);
const odd = cards.map((card) => {
  const sp = options.species.find((s) => s.name === card.species);
  return { card, asked: checkTreeSize(sp, card.size), grown: checkGrownSize(card) };
}).filter((o) => !o.asked.fits || o.grown.length > 0);
for (const { card, asked, grown } of odd) {
  console.warn(`[cook-trees] shape ${cards.indexOf(card)}, seed ${card.seed}`);
  for (const w of [...asked.warnings, ...grown]) console.warn(`    ${w.says}`);
  if (!asked.fits) console.warn(`    nearest it grows to: ${asked.nearest.height.toFixed(1)} m tall, crown radius ${asked.nearest.crownRadius.toFixed(1)} m, crown base ${asked.nearest.crownBase.toFixed(1)} m`);
}
console.log(`[cook-trees] sizes: ${cards.length - odd.length} of ${cards.length} shapes as asked and as their species grow`);

const payload = args.squeeze ? await squeezeCookedTrees(bytes) : args.gzip ? gzipSync(bytes, { level: 6 }) : bytes;
const outFile = resolve(args.outPath + (args.gzip && !args.outPath.endsWith(".gz") ? ".gz" : ""));
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, payload);

const gzBytes = args.gzip ? payload.byteLength : gzipSync(bytes, { level: 6 }).byteLength;

// Verify cold unpack + createTrees latency from raw bytes.
const tLoad0 = performance.now();
const unpacked = unpackCookedTrees(args.squeeze ? await openCookedTrees(payload) : bytes);
const trees = createTrees({ ...options, cooked: unpacked });
const coldMs = performance.now() - tLoad0;
trees.dispose();

console.log(
  `[cook-trees] ${options.trees.length} trees, ${pack.variants.length} variants (${options.growthModel}, ${options.look}, ${args.compact ? "compact" : "instant"}) -> ${outFile}`,
);
console.log(
  `[cook-trees] size: ${(bytes.byteLength / 1024).toFixed(1)} KB raw (${(gzBytes / 1024).toFixed(1)} KB gzipped${args.squeeze ? `, ${(payload.byteLength / 1024).toFixed(1)} KB squeezed` : ""}) | cook: ${cookMs.toFixed(1)} ms | cold load: ${coldMs.toFixed(1)} ms`,
);
