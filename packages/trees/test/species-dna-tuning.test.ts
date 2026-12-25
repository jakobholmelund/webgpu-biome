import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  checkSpecies,
  compileCambiumDnaFromTraits,
  decodeCambiumDna,
  growCambiumTree,
  growTree,
  simulateCambiumTree,
  speciesToCambiumDna,
} from "../src/index.ts";

test("all 54 woody species carry valid CDNA1 genotypes while the 4 palms omit dna", () => {
  const woody = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  const palms = ALL_SPECIES.filter((s) => s.architecture === "palm");
  assert.equal(woody.length, 54);
  assert.equal(palms.length, 4);

  for (const sp of woody) {
    assert.deepEqual(checkSpecies(sp), [], `${sp.name} passes checkSpecies`);
    assert.ok(typeof sp.dna === "string" && sp.dna.startsWith("CDNA1-"), `${sp.name} has CDNA1 genotype`);
    const decoded = decodeCambiumDna(sp.dna);
    assert.equal(decoded.leafColor, sp.leafColor, `${sp.name} decoded DNA leafColor matches species`);
  }

  for (const p of palms) {
    assert.equal(p.dna, undefined, `${p.name} palm leaves dna undefined`);
    assert.deepEqual(checkSpecies(p), [], `${p.name} passes checkSpecies`);
  }
});

test("Tuned species DNA achieves low 1:1 emergent height, R/H, and base/H error across all 54 woody species", () => {
  const woody = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  let sumRelH = 0;
  let sumErrR = 0;
  let sumErrB = 0;

  for (const sp of woody) {
    const dna = speciesToCambiumDna(sp);
    const sim = simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: false });
    const specR = sp.crownRadius / sp.height;
    const specB = sp.crownBase / sp.height;
    const twR = new Float64Array(sim.twigs.count);
    for (let k = 0; k < sim.twigs.count; k++) {
      twR[k] = Math.hypot(sim.twigs.x[k], sim.twigs.z[k]) + 0.25;
    }
    twR.sort();
    const crownR = sim.twigs.count > 0 ? twR[Math.min(sim.twigs.count - 1, Math.floor(sim.twigs.count * 0.95))] : sim.crownRadius;
    const simR = crownR / Math.max(0.1, sim.height);
    const simB = sim.crownBase / Math.max(0.1, sim.height);
    sumRelH += Math.abs(sim.height - sp.height) / sp.height;
    sumErrR += Math.abs(simR - specR);
    sumErrB += Math.abs(simB - specB);
  }

  const meanRelH = sumRelH / woody.length;
  const meanErrR = sumErrR / woody.length;
  const meanErrB = sumErrB / woody.length;
  assert.ok(meanRelH < 0.12, `Mean emergent height error ${(meanRelH * 100).toFixed(1)}% < 12%`);
  assert.ok(meanErrR < 0.08, `Mean emergent R/H error ${meanErrR.toFixed(3)} < 0.08`);
  assert.ok(meanErrB < 0.08, `Mean emergent base/H error ${meanErrB.toFixed(3)} < 0.08`);
});

test("compileCambiumDnaFromTraits keeps narrow conifers non-columnar and wide crowns wide", () => {
  for (const name of ["Douglas fir", "Western hemlock"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const trait = compileCambiumDnaFromTraits(sp);
    assert.ok(trait.lowerLimbAngleDeg >= 95, `${name}: lowerLimbAngleDeg=${trait.lowerLimbAngleDeg} >= 95`);
    assert.ok(trait.lateralPlagiotropism >= 0.70, `${name}: conifer stays plagiotropic`);
  }

  for (const name of ["Stone pine", "Coast live oak", "Monterey cypress"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const trait = compileCambiumDnaFromTraits(sp);
    assert.ok(trait.lateralExtension >= 0.90, `${name}: lateralExtension=${trait.lateralExtension.toFixed(2)} >= 0.90`);
  }
});

test("Contextual plasticity and explicit trait overrides modulate calibrated sp.dna cleanly", () => {
  const closedStand = { enclosure: 0.85, lopsided: 0, openX: 1, openZ: 0, canopy: 1, gap: 0.08 };
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const oakSz = { height: oak.height, crownRadius: oak.crownRadius, crownBase: oak.crownBase, trunkRadius: oak.trunkRadius };
  const openOak = speciesToCambiumDna(oak, oakSz);
  const forestOak = speciesToCambiumDna(oak, oakSz, closedStand);
  assert.ok(forestOak.apicalDominance > openOak.apicalDominance, "stand increases apicalDominance");
  assert.ok(forestOak.crownBreakFrac > openOak.crownBreakFrac, "stand raises crownBreakFrac");
  assert.ok(forestOak.lateralExtension < openOak.lateralExtension, "stand narrows lateralExtension");

  const stonePine = ALL_SPECIES.find((s) => s.name === "Stone pine")!;
  const youngStone = speciesToCambiumDna(stonePine, { height: 5.7, crownRadius: 2.2, crownBase: 1.5, trunkRadius: 0.14 });
  const matureStone = speciesToCambiumDna(stonePine, {
    height: stonePine.height,
    crownRadius: stonePine.crownRadius,
    crownBase: stonePine.crownBase,
    trunkRadius: stonePine.trunkRadius,
  });
  assert.ok(youngStone.roofFlattening < matureStone.roofFlattening - 0.15, "young stone pine rounds crown vs mature umbrella");
  assert.equal(speciesToCambiumDna({ ...stonePine, canopyLift: 0 }).undersideLift, 0, "canopyLift: 0 zeroes undersideLift");

  const syc = ALL_SPECIES.find((s) => s.name === "California sycamore")!;
  assert.equal(speciesToCambiumDna({ ...syc, lean: 0 }).trunkLeanDeg, 0, "lean: 0 zeroes trunkLeanDeg");
  assert.equal(speciesToCambiumDna({ ...syc, zigzagRun: undefined }).elbowRun, 0, "zigzagRun: undefined zeroes elbowRun");
});

test("Cambium v2 foliage clumps maintain radius gradation, balanced LAI, and smooth broadleaf domes", () => {
  for (const name of ["Beech", "Sugar maple", "Hornbeam", "Plane", "Ash"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    assert.ok(compileCambiumDnaFromTraits(sp).subCrownClumping <= 0.28, `${name} trait subCrownClumping <= 0.28`);
    assert.ok(speciesToCambiumDna(sp).subCrownClumping <= 0.78, `${name} DNA subCrownClumping <= 0.78`);
  }

  for (const sp of ALL_SPECIES) {
    if (sp.architecture === "palm") continue;
    const dna = speciesToCambiumDna(sp);
    assert.ok(dna.matureYears <= 36, `${sp.name} matureYears=${dna.matureYears} <= 36`);
    const sz = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const cls = growTree(sp, sz, 42);
    const cam = growCambiumTree(sp, sz, 42);
    let clsSumR2 = 0;
    for (let i = 0; i < cls.clumps.count; i++) clsSumR2 += cls.clumps.radius[i] ** 2;
    let camSumR2 = 0;
    let minR = Infinity;
    let maxR = 0;
    for (let i = 0; i < cam.clumps.count; i++) {
      const r = cam.clumps.radius[i];
      camSumR2 += r * r;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
    const laiRatio = camSumR2 / Math.max(1e-3, clsSumR2);
    const rGrad = maxR / Math.max(1e-3, minR);
    assert.ok(laiRatio >= 0.58 && laiRatio <= 2.65, `${sp.name} LAI ratio ${laiRatio.toFixed(2)} in [0.58, 2.65]`);
    // (1.30 until the crowns came out at the width asked for: Scotch broom's was up to 30 % too wide.)
    assert.ok(rGrad >= 1.25, `${sp.name} clump radius gradation ${rGrad.toFixed(2)} >= 1.25`);
  }
});
