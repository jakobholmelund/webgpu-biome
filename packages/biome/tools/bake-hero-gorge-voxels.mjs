#!/usr/bin/env node
// Pre-bake 2 wood trunk `.cmesh`es (spire + fork) + 27 exact Cambium variant 4x4x4 SGGX
// voxel `.cmesh` crowns into `packages/biome/src/world/assets/hero-gorge-trees.cmesh.bin` (`HGV1`).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_SPECIES, cookTrees } from "webgpu-trees";
import {
  HERO_GORGE_TREE_SPECIES_NAMES,
  bakeCambiumVariantVoxelCmesh,
  packHeroGorgeVoxelBundle,
} from "../src/world/cambiumVoxelBaker.ts";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "../../..");
const OUT_FILE = resolve(ROOT, "packages/biome/src/world/assets/hero-gorge-trees.cmesh.bin");

const spireTrunk = new Uint8Array(readFileSync(resolve(ROOT, "packages/clusters/src/assets/tree-trunk-spire.cmesh")));
const forkTrunk = new Uint8Array(readFileSync(resolve(ROOT, "packages/clusters/src/assets/tree-trunk-fork.cmesh")));

const species = HERO_GORGE_TREE_SPECIES_NAMES.map((name) => {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  if (!sp) throw new Error(`Missing species: ${name}`);
  return sp;
});

const trees = [];
for (let spIdx = 0; spIdx < species.length; spIdx++) {
  const sp = species[spIdx];
  for (let s = 0; s < 3; s++) {
    const sc = 0.80 + 0.18 * s;
    trees.push({
      x: (spIdx * 3 + s) * 18,
      y: 0,
      z: 0,
      species: spIdx,
      height: sp.height * sc,
      crownRadius: sp.crownRadius * sc,
      crownBase: sp.crownBase * sc,
      trunkRadius: sp.trunkRadius * sc,
      seed: 1000 + (spIdx * 3 + s) * 37,
    });
  }
}

const t0 = performance.now();
const pack = cookTrees(
  {
    trees,
    species,
    growthModel: "cambium",
    cambium: { joinedForks: false },
    look: "real",
    scans: {},
    variants: { shapes: 3, seeds: 1, stands: false },
  },
  { includeGeometry: false },
);

const slices = [spireTrunk, forkTrunk];
const manifest = [];
for (let i = 0; i < pack.variants.length; i++) {
  const v = pack.variants[i];
  const sp = species.find((s) => s.name === v.speciesName);
  if (!sp) throw new Error(`Unknown variant species: ${v.speciesName}`);
  const cmesh = bakeCambiumVariantVoxelCmesh(v.grown, sp);
  slices.push(cmesh);
  manifest.push({
    idx: i,
    species: v.speciesName,
    twigs: v.grown.cambium?.twigs?.count ?? 0,
    bytes: cmesh.byteLength,
  });
}

const bundle = packHeroGorgeVoxelBundle(slices);
mkdirSync(dirname(OUT_FILE), { recursive: true });
writeFileSync(OUT_FILE, bundle);

console.log(
  `[bake-hero-gorge-voxels] Baked 2 trunks + ${pack.variants.length} exact Cambium SGGX crowns -> ${OUT_FILE} (${(bundle.byteLength / 1024).toFixed(1)} KB in ${Math.round(performance.now() - t0)} ms)`,
);
console.log(manifest.slice(0, 6));
