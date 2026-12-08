// QSM / Reference Profile -> `CDNA1` inverse fitter & skeleton morphometry tests.
//
//   node --test test/dna-calibrate.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CAMBIUM_ARCHETYPES,
  cambiumToGrownTree,
  decodeCambiumDna,
  simulateCambiumTree,
} from "../src/cambium/index.ts";
import { growCambiumTree } from "../src/cambium.ts";
import {
  type CambiumQsmMetrics,
  fitCambiumDnaToTargets,
  measureSkeletonQsm,
  referenceProfileToQsmTargets,
} from "../src/cambium/calibrate.ts";
import { type ReferenceProfile, profileToCambiumTargets } from "../src/referenceCalibration.ts";
import { ALL_SPECIES } from "../src/species.ts";

test("measureSkeletonQsm distinguishes upright narrow Poplar, pendulous Willow, and multi-stem Gorse", () => {
  const poplarDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Lombardy Poplar")!;
  const willowDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Weeping Willow")!;
  const oakSp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const gorseSp = ALL_SPECIES.find((s) => s.name === "Gorse")!;

  const poplar = measureSkeletonQsm(
    cambiumToGrownTree(simulateCambiumTree(poplarDna, 77, { years: 20, computeShadows: false }), oakSp),
  );
  const willow = measureSkeletonQsm(
    cambiumToGrownTree(simulateCambiumTree(willowDna, 77, { years: 20, computeShadows: false }), oakSp),
  );
  const gorse = measureSkeletonQsm(
    growCambiumTree(
      gorseSp,
      { height: gorseSp.height, crownRadius: gorseSp.crownRadius, crownBase: gorseSp.crownBase, trunkRadius: gorseSp.trunkRadius },
      42,
      undefined,
      { naturalSize: true, years: 16 },
    ),
  );

  assert.ok(poplar.rOverH < 0.22, `Poplar rOverH should be narrow, got ${poplar.rOverH.toFixed(3)}`);
  assert.ok(willow.rOverH > poplar.rOverH + 0.2, `Willow rOverH (${willow.rOverH.toFixed(3)}) > Poplar (${poplar.rOverH.toFixed(3)})`);
  assert.ok(willow.pendulousShare > poplar.pendulousShare + 0.35, `Willow pendulous (${willow.pendulousShare.toFixed(2)}) >> Poplar (${poplar.pendulousShare.toFixed(2)})`);
  assert.ok(gorse.basalStems >= 4, `Gorse should measure multi-stem basalStems >= 4, got ${gorse.basalStems}`);

  for (const m of [poplar, willow, gorse]) {
    assert.ok(m.pipeExponent >= 1.85 && m.pipeExponent <= 2.7, `pipeExponent out of bounds: ${m.pipeExponent}`);
    assert.ok(m.skyPorosity >= 0 && m.skyPorosity <= 1, `skyPorosity out of bounds: ${m.skyPorosity}`);
    assert.ok(m.pendulousShare >= 0 && m.pendulousShare <= 1, `pendulousShare out of bounds: ${m.pendulousShare}`);
    assert.ok(Number.isInteger(m.basalStems) && m.basalStems >= 1);
  }
});

test("fitCambiumDnaToTargets fits contrasting Lombardy Poplar from Pedunculate Oak deterministically", () => {
  const oakDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Pedunculate Oak")!;
  const poplarDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Lombardy Poplar")!;
  const oakSp = ALL_SPECIES.find((s) => s.name === "Oak")!;

  const refSim = simulateCambiumTree(poplarDna, 101, { years: 20, computeShadows: false });
  const refTree = cambiumToGrownTree(refSim, oakSp);
  const targets = measureSkeletonQsm(refTree);

  const t0 = performance.now();
  const result = fitCambiumDnaToTargets(targets, { baseDna: oakDna, seed: 2025, iterations: 16 });
  const elapsedMs = performance.now() - t0;

  assert.ok(
    result.finalLoss < result.initialLoss * 0.65,
    `Expected >35% loss reduction: initial=${result.initialLoss.toFixed(3)}, final=${result.finalLoss.toFixed(3)}`,
  );
  assert.ok(result.code.startsWith("CDNA1-"), `Expected CDNA1- prefix, got ${result.code.slice(0, 12)}`);
  const decoded = decodeCambiumDna(result.code);
  assert.ok(Math.abs(decoded.apicalDominance - result.dna.apicalDominance) <= 0.002);
  assert.ok(Math.abs(decoded.branchAngleDeg - result.dna.branchAngleDeg) <= 0.05);
  assert.ok(Math.abs(decoded.lateralExtension - result.dna.lateralExtension) <= 0.002);

  // History must be non-increasing and end at finalLoss.
  assert.equal(result.history.length, 17);
  for (let i = 1; i < result.history.length; i++) {
    assert.ok(result.history[i] <= result.history[i - 1] + 1e-12, `history[${i}] should not increase`);
  }
  assert.ok(Math.abs(result.history[result.history.length - 1] - result.finalLoss) < 1e-9);
  assert.ok(elapsedMs < 3500, `Expected fast optimization, took ${elapsedMs.toFixed(0)}ms`);

  // Identical seed produces bit-identical code and history.
  const repeat = fitCambiumDnaToTargets(targets, { baseDna: oakDna, seed: 2025, iterations: 16 });
  assert.equal(repeat.code, result.code);
  assert.deepEqual(repeat.history, result.history);
  assert.equal(repeat.initialLoss, result.initialLoss);
  assert.equal(repeat.finalLoss, result.finalLoss);
});

test("referenceProfileToQsmTargets maps all ReferenceProfile structural fields accurately", () => {
  const sampleProfile: ReferenceProfile = {
    macroView: "fairway60",
    rOverH: 0.42,
    baseOverH: 0.31,
    crownPeak: 0.48,
    crownRound: 2.2,
    skyPorosity: 0.27,
    meanGapSpanNorm: 0.14,
    trunkGirthOverH: 0.024,
    trunkLeanDeg: 11.5,
    lowForkOverH: 0.28,
    perimeterWireShare: 0.03,
    canopyContrastRatio: 2.8,
    groundShadowContrast: 2.4,
    foliageSunHex: "#557a33",
    foliageShadeHex: "#243818",
    lowerBarkHex: "#6e6258",
    upperBarkHex: "#7b6e62",
    viewsUsed: ["tee", "fairway60"],
  };

  const mapped: Partial<CambiumQsmMetrics> = referenceProfileToQsmTargets(sampleProfile, 20);
  assert.equal(mapped.height, 20);
  assert.ok(Math.abs(mapped.crownRadius! - 8.4) < 1e-9);
  assert.ok(Math.abs(mapped.crownBase! - 6.2) < 1e-9);
  assert.ok(Math.abs(mapped.trunkRadius! - 0.48) < 1e-9);
  assert.equal(mapped.rOverH, 0.42);
  assert.equal(mapped.baseOverH, 0.31);
  assert.equal(mapped.trunkGirthOverH, 0.024);
  assert.equal(mapped.trunkLeanDeg, 11.5);
  assert.equal(mapped.crownBreakFrac, 0.28);
  assert.equal(mapped.skyPorosity, 0.27);

  // Also verify wrapper in referenceCalibration.ts matches and handles null lowForkOverH.
  assert.deepEqual(profileToCambiumTargets(sampleProfile, 20), mapped);
  const noFork = referenceProfileToQsmTargets({ ...sampleProfile, lowForkOverH: null });
  assert.equal(noFork.height, 18);
  assert.equal("crownBreakFrac" in noFork, false);

  // Fitting from referenceProfileToQsmTargets reduces loss smoothly as well.
  const spruce = CAMBIUM_ARCHETYPES.find((d) => d.name === "Norway Spruce")!;
  const fitted = fitCambiumDnaToTargets(mapped, { baseDna: spruce, seed: 99, iterations: 12 });
  assert.ok(fitted.finalLoss < fitted.initialLoss * 0.65);
  assert.ok(fitted.code.startsWith("CDNA1-"));
});
