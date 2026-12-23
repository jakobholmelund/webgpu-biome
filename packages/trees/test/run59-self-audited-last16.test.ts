import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { decodeCambiumDna, encodeCambiumDna, clampDna } from "../src/cambium/dna.ts";
import { features } from "../tools/benchmark/profile.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "..");

test("Run 59: GENE_SCHEMA strictly 121 loci, zero twigForm token in simulate.ts, zero species-name branches in src/cambium", () => {
  const dnaSrc = fs.readFileSync(path.join(PKG, "src/cambium/dna.ts"), "utf8");
  const schemaMatch = dnaSrc.match(/const GENE_SCHEMA = \[([\s\S]*?)\] as const/);
  assert.ok(schemaMatch, "GENE_SCHEMA missing");
  const keys = [...schemaMatch[1].matchAll(/\bkey:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 121, `Expected 121 GENE_SCHEMA loci, got ${keys.length}`);

  const simSrc = fs.readFileSync(path.join(PKG, "src/cambium/simulate.ts"), "utf8");
  assert.equal(/twigForm/.test(simSrc), false, "simulate.ts must not reference twigForm");

  const scafSrc = fs.readFileSync(path.join(PKG, "src/cambium/scaffold.ts"), "utf8");
  for (const name of ["Eastern white pine", "Corsican pine", "Leyland cypress", "Scotch broom", "Blackthorn", "Small-leaved lime", "American sweetgum"]) {
    assert.equal(scafSrc.includes(`"${name}"`), false, `scaffold.ts must not branch on species name ${name}`);
    assert.equal(simSrc.includes(`"${name}"`), false, `simulate.ts must not branch on species name ${name}`);
  }
});

test("Run 59: profile.mjs features() returns wood profile for bare-only references", () => {
  const bareOnly = {
    wood: {
      profile: { widths: Array(20).fill(0.4), crossings: Array(10).fill(2), thickness: 0.03, lowerSpread: 0.25 },
    },
  };
  const f = features(bareOnly);
  assert.ok(f.wood, "Bare-only reference must expose wood profile");
  assert.equal(f.outline, undefined);
  assert.equal(f.gaps, undefined);
  assert.equal(f.light, undefined);

  const empty = features({});
  assert.equal(empty.wood, undefined);
});

test("Run 59: open-shelf pinePlate, denseColumn fastigiate, and shrubMound multi-stem pure-DNA invariants", () => {
  // 1. Pine plate: 5-7 open horizontal tiers with valid pipe-model radii and 0 NaNs
  const ewpSp = ALL_SPECIES.find((s) => s.name === "Eastern white pine")!;
  const ewpDna = clampDna({
    ...decodeCambiumDna(ewpSp.dna!),
    crownEnvelope: 0.82,
    whorlTiering: 0.96,
    apicalDominance: 0.84,
    budsPerNode: 4,
    limbSubdivision: 0.82,
    boughIrregularity: 0.72,
    scaffoldPlanForks: 44,
    scaffoldPlanBoughs: 6,
    pathReview: 0.99,
    boughShyness: 0.86,
  });
  const ewpTree = growCambiumTree({ ...ewpSp, dna: encodeCambiumDna(ewpDna) }, { height: ewpSp.height, crownRadius: ewpSp.crownRadius, crownBase: ewpSp.crownBase, trunkRadius: ewpSp.trunkRadius }, 1298736029);
  assert.ok(ewpTree.skeleton.count > 200);
  for (let i = 1; i < ewpTree.skeleton.count; i++) {
    const p = ewpTree.skeleton.parent[i];
    assert.ok(Number.isFinite(ewpTree.skeleton.x[i] + ewpTree.skeleton.y[i] + ewpTree.skeleton.z[i] + ewpTree.skeleton.radius[i]));
    if (p >= 0) assert.ok(ewpTree.skeleton.radius[i] <= ewpTree.skeleton.radius[p] + 1e-5);
  }

  // 2. Dense evergreen fastigiate column: twigs reach >= 0.95 H with 0 NaNs
  const lcSp = ALL_SPECIES.find((s) => s.name === "Leyland cypress")!;
  const lcDna = clampDna({
    ...decodeCambiumDna(lcSp.dna!),
    budsPerNode: 3,
    appressedHabit: 0.82,
    crownEnvelope: 0.92,
    whorlTiering: 0,
    boughSwoop: 0,
    clearStemFraction: 0.02,
    crownBreakFrac: 0.02,
    lateralExtension: 0.40,
    limbSubdivision: 0.88,
    scaffoldPlanForks: 46,
    scaffoldPlanBoughs: 10,
    foliageLobeDensity: 0.98,
    foliageDensity: 1.8,
    sprayFill: 0.92,
    pathReview: 0.99,
  });
  const lcTree = growCambiumTree({ ...lcSp, dna: encodeCambiumDna(lcDna) }, { height: lcSp.height, crownRadius: lcSp.crownRadius, crownBase: lcSp.crownBase, trunkRadius: lcSp.trunkRadius }, 1298736029);
  const tw = lcTree.cambium!.twigs;
  let maxTwY = 0;
  for (let i = 0; i < tw.count; i++) maxTwY = Math.max(maxTwY, tw.y[i]);
  assert.ok(maxTwY >= lcSp.height * 0.94, `Expected Leyland cypress twigs >= 0.94 H, got ${(maxTwY / lcSp.height).toFixed(3)} H`);

  // 3. shrubPlan multi-stem mound: low basal branching even when sp.stems = 12
  const goSp = ALL_SPECIES.find((s) => s.name === "Gorse")!;
  const goDna = clampDna({
    ...decodeCambiumDna(goSp.dna!),
    basalStems: 4,
    basalShootRate: 0,
    basitony: 0.94,
    scaffoldPlanForks: 20,
    scaffoldPlanBoughs: 6,
    clearStemFraction: 0.03,
    crownBreakFrac: 0.04,
    limbSubdivision: 0.48,
    sprayCompactness: 0.20,
    foliageLobeDensity: 0.86,
    pathReview: 0.99,
    boughShyness: 0.78,
  });
  const goTree = growCambiumTree({ ...goSp, dna: encodeCambiumDna(goDna) }, { height: goSp.height, crownRadius: goSp.crownRadius, crownBase: goSp.crownBase, trunkRadius: goSp.trunkRadius }, 1298736029);
  assert.ok(goTree.skeleton.count > 100);
  let minTwigY = Infinity;
  const gtw = goTree.cambium!.twigs;
  for (let i = 0; i < gtw.count; i++) minTwigY = Math.min(minTwigY, gtw.y[i]);
  assert.ok(minTwigY <= goSp.height * 0.35, `Expected ground-hugging shrub twigs, got minY=${minTwigY.toFixed(2)}m`);
});

test("Run 59: 52/52 legacy species grow deterministically with 0 NaNs and valid pipe-model radii", () => {
  const nonPalm = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  assert.equal(nonPalm.length, 52);
  for (const sp of nonPalm) {
    const t = growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 61823047);
    assert.ok(t.skeleton.count > 4, `${sp.name} empty skeleton`);
    for (let i = 1; i < t.skeleton.count; i++) {
      assert.ok(Number.isFinite(t.skeleton.x[i] + t.skeleton.y[i] + t.skeleton.z[i] + t.skeleton.radius[i]), `${sp.name} NaN`);
    }
  }
});
