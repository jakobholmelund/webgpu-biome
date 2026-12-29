import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { clampDna, decodeCambiumDna, encodeCambiumDna } from "../src/cambium/dna.ts";
import { buildTwigPrototypesLod } from "../src/cambium/twigs.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "..");

test("Run 60: GENE_SCHEMA strictly 133 loci, zero twigForm in simulate.ts, zero species-name branches", () => {
  const dnaSrc = fs.readFileSync(path.join(PKG, "src/cambium/dna.ts"), "utf8");
  const schemaMatch = dnaSrc.match(/const GENE_SCHEMA = \[([\s\S]*?)\] as const/);
  assert.ok(schemaMatch, "GENE_SCHEMA missing");
  const keys = [...schemaMatch[1].matchAll(/\bkey:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 133, `Expected 133 GENE_SCHEMA loci, got ${keys.length}`);

  const simSrc = fs.readFileSync(path.join(PKG, "src/cambium/simulate.ts"), "utf8");
  assert.equal(/twigForm/.test(simSrc), false, "simulate.ts must not reference twigForm");

  for (const rel of ["src/cambium.ts", "src/cambium/scaffold.ts", "src/cambium/twigs.ts"]) {
    const src = fs.readFileSync(path.join(PKG, rel), "utf8");
    for (const nm of ["Blackthorn", "Gorse", "Scotch broom", "Elder", "White willow", "Crack willow"]) {
      assert.equal(src.includes(`"${nm}"`), false, `${rel} must not branch on species name ${nm}`);
    }
  }
});

test("Run 60: shrubPlanned removes synthetic 8deg fallback rods and splays V-vase outward from tight collar", () => {
  for (const [nm, basalStems] of [["Gorse", 6], ["Scotch broom", 5], ["Blackthorn", 5], ["Elder", 5]] as const) {
    const sp = ALL_SPECIES.find((s) => s.name === nm)!;
    const dna = clampDna({
      ...decodeCambiumDna(sp.dna!),
      basalStems,
      // (The plan of a few stems, not a stool's.)
      stoolShoots: 0,
      basalShootRate: 0,
      basitony: 0.90,
      clearStemFraction: 0.025,
      crownBreakFrac: 0.03,
      scaffoldPlanForks: 26,
      scaffoldPlanBoughs: 6,
      scaffoldSweep: 0.80,
      lateralExtension: 1.15,
      lowerLimbAngleDeg: 88,
      boughArch: 0.65,
      crownDomeTaper: 0.72,
      woodCrook: 0.70,
      branchBend: 0.72,
      elbowRun: 0.90,
      pathReview: 0.99,
      boughShyness: 0.72,
    });
    const tree = growCambiumTree(
      { ...sp, dna: encodeCambiumDna(dna) },
      { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius },
      1298736029,
    );
    const sk = tree.skeleton;
    let baseMaxR = 0;
    let topMaxR = 0;
    let rootCount = 0;
    for (let i = 0; i < sk.count; i++) {
      assert.ok(Number.isFinite(sk.x[i] + sk.y[i] + sk.z[i] + sk.radius[i]), `${nm} NaN`);
      const r = Math.hypot(sk.x[i], sk.z[i]);
      if (sk.parent[i] === -1) {
        rootCount++;
        baseMaxR = Math.max(baseMaxR, r);
      } else if (sk.order[i] === 0 && sk.y[i] >= sp.height * 0.25) {
        topMaxR = Math.max(topMaxR, r);
      }
      if (sk.parent[i] >= 0) {
        assert.ok(sk.radius[i] <= sk.radius[sk.parent[i]] + 1e-5, `${nm} radius inversion`);
      }
      if (sk.order[i] === 0 && sk.y[i] > sp.height * 0.75) {
        assert.fail(`${nm} unexpected tall order-0 rod at y=${sk.y[i].toFixed(2)}m (> 0.75H)`);
      }
    }
    assert.ok(rootCount >= 2 && rootCount <= 6, `${nm} expected 2..6 real roots, got ${rootCount}`);
    assert.ok(topMaxR > baseMaxR * 2.5, `${nm} expected outward V-vase splay topMaxR=${topMaxR.toFixed(2)} > 2.5 * baseMaxR=${baseMaxR.toFixed(2)}`);
  }
});

test("Run 60: isLanceLobe builds compact radial LOD 1 willow shootlets while keeping droop >= 0.65 and lobeDensity=0 unchanged", () => {
  const leafOpts = { leafScaleCm: 10.5, seed: 713 };
  const l0Legacy = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 0 });
  const l1Legacy = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 0 }, l0Legacy);

  const l0Upright = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 1 });
  const l1Upright = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 1 }, l0Upright);

  // Upright non-curtain willow uses 10 radial slots instead of 8 narrow drooping spear slots
  assert.ok(l1Upright[0].triangleCount > l1Legacy[0].triangleCount, "Expected isLanceLobe to add radial leaf cards at LOD 1");

  // Weeping willow (droop >= 0.65) stays untouched by isLanceLobe
  const l0Weep0 = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 0 });
  const l1Weep0 = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 0 }, l0Weep0);
  const l0Weep1 = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 1 });
  const l1Weep1 = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 1 }, l0Weep1);
  assert.equal(l1Weep1[0].triangleCount, l1Weep0[0].triangleCount);
  assert.deepEqual(Array.from(l1Weep1[0].position), Array.from(l1Weep0[0].position));
});
