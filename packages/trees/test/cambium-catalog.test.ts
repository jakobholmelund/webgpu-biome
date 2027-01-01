import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES,
  type Species,
  compileCambiumDnaFromTraits,
  growCambium,
  growCambiumTree,
  growTree,
  simulateCambiumTree,
  speciesToCambiumDna,
} from "../src/index.ts";

// Shared seed-42 caches so all 55/59-species catalog invariants reuse one grow per species.
const specSizeOf = (sp: Species) => ({
  height: sp.height,
  crownRadius: sp.crownRadius,
  crownBase: sp.crownBase,
  trunkRadius: sp.trunkRadius,
});

const cambiumCache = new Map<string, ReturnType<typeof growCambiumTree>>();
const classicCache = new Map<string, ReturnType<typeof growTree>>();
const simulatedCache = new Map<string, ReturnType<typeof simulateCambiumTree>>();

function getCambium(sp: Species) {
  let g = cambiumCache.get(sp.name);
  if (!g) {
    g = growCambiumTree(sp, specSizeOf(sp), 42);
    cambiumCache.set(sp.name, g);
  }
  return g;
}

function getClassic(sp: Species) {
  let g = classicCache.get(sp.name);
  if (!g) {
    g = growTree(sp, specSizeOf(sp), 42);
    classicCache.set(sp.name, g);
  }
  return g;
}

function getSimulated(sp: Species) {
  let s = simulatedCache.get(sp.name);
  if (!s) {
    const dna = speciesToCambiumDna(sp);
    s = simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: false });
    simulatedCache.set(sp.name, s);
  }
  return s;
}

test("All 59 species grow cleanly via growCambiumTree with valid skeletons and pipe radii", () => {
  for (const sp of ALL_SPECIES) {
    const grown = getCambium(sp);
    const sk = grown.skeleton;
    assert.ok(sk.count >= 2, `${sp.name}: skeleton count >= 2`);
    for (let i = 0; i < sk.count; i++) {
      assert.ok(Number.isFinite(sk.x[i]) && Number.isFinite(sk.y[i]) && Number.isFinite(sk.z[i]), `${sp.name}: finite node ${i}`);
      assert.ok(Number.isFinite(sk.radius[i]) && sk.radius[i] > 0, `${sp.name}: positive radius ${i}`);
      const p = sk.parent[i];
      if (p >= 0) {
        assert.ok(p < i, `${sp.name}: topological parent order (${p} < ${i})`);
        assert.ok(sk.radius[p] >= sk.radius[i] * 0.98, `${sp.name}: pipe-model radius parent >= child`);
      }
    }
    assert.ok(grown.clumps.count > 0, `${sp.name}: produces clumps`);
  }
});

test("Tuned species DNA achieves low 1:1 emergent height, R/H, and base/H error across all 55 woody species", () => {
  const woody = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  let sumRelH = 0;
  let sumErrR = 0;
  let sumErrB = 0;

  for (const sp of woody) {
    const sim = getSimulated(sp);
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
    const cls = getClassic(sp);
    const cam = getCambium(sp);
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

test("All 59 species habits and growCambium backward-compat", () => {
  assert.equal(ALL_SPECIES.length, 59, "59 species present in ALL_SPECIES");

  // 1. Morphological guild verification across compiled CambiumDna
  const poplarSp = ALL_SPECIES.find((s) => s.name === "Lombardy poplar")!;
  const eucalyptusSp = ALL_SPECIES.find((s) => s.name === "Eucalyptus")!;
  const subalpineSp = ALL_SPECIES.find((s) => s.name === "Subalpine fir")!;
  const leylandSp = ALL_SPECIES.find((s) => s.name === "Leyland cypress")!;
  const montereyCypSp = ALL_SPECIES.find((s) => s.name === "Monterey cypress")!;
  const sugarMaple = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Sugar maple")!);
  const ash = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Ash")!);
  const whiteWillow = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "White willow")!);
  const montereyCyp = speciesToCambiumDna(montereyCypSp);

  assert.equal(sugarMaple.phyllotaxis, "opposite");
  assert.equal(sugarMaple.budsPerNode, 2);
  assert.equal(ash.phyllotaxis, "opposite");
  assert.equal(ash.budsPerNode, 2);
  assert.equal(montereyCyp.twigForm, "scale-pad");
  assert.equal(whiteWillow.twigForm, "pendulous-lance");
  assert.ok(whiteWillow.leafDroop < 0.65 && (whiteWillow.curtainLength ?? 0) < 0.35, "White willow is upright lance willow, not weeping willow curtain");

  const popTree = getSimulated(poplarSp);
  const eucTree = getSimulated(eucalyptusSp);
  const subTree = getSimulated(subalpineSp);
  const leyTree = getSimulated(leylandSp);
  const cypTree = getSimulated(montereyCypSp);
  const oakSp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const redOakSp = ALL_SPECIES.find((s) => s.name === "Red oak")!;
  const torreySp = ALL_SPECIES.find((s) => s.name === "Torrey pine")!;
  const oakSim = getSimulated(oakSp);
  const redOakSim = getSimulated(redOakSp);
  const torreySim = getSimulated(torreySp);

  assert.ok(popTree.crownRadius / popTree.height >= 0.07 && popTree.crownRadius / popTree.height <= 0.24, `Lombardy poplar R/H=${(popTree.crownRadius / popTree.height).toFixed(3)} not in [0.07, 0.24]`);
  assert.ok(eucTree.crownRadius / eucTree.height >= 0.38, `Eucalyptus R/H=${(eucTree.crownRadius / eucTree.height).toFixed(3)} < 0.38`);
  assert.ok(redOakSim.crownRadius / redOakSim.height < oakSim.crownRadius / oakSim.height, `Red oak R/H=${(redOakSim.crownRadius / redOakSim.height).toFixed(3)} should be narrower than Oak ${(oakSim.crownRadius / oakSim.height).toFixed(3)}`);
  assert.ok(torreySim.crownBase / torreySim.height <= 0.48, `Torrey pine CB/H=${(torreySim.crownBase / torreySim.height).toFixed(3)} > 0.48`);
  assert.ok(subTree.crownRadius / subTree.height < 0.28, `Subalpine fir R/H=${(subTree.crownRadius / subTree.height).toFixed(3)} < 0.28`);
  assert.ok(leyTree.crownRadius / leyTree.height < 0.28, `Leyland cypress R/H=${(leyTree.crownRadius / leyTree.height).toFixed(3)} < 0.28`);
  assert.ok(cypTree.crownRadius / cypTree.height > 0.42, `Monterey cypress R/H=${(cypTree.crownRadius / cypTree.height).toFixed(3)} > 0.42`);

  for (const sp of ALL_SPECIES) {
    if (sp.architecture === "palm") continue;
    const sim = getSimulated(sp);
    assert.ok(sim.twigs.count >= 180, `${sp.name}: expected twigs >= 180, got ${sim.twigs.count}`);

    const specSize = specSizeOf(sp);
    const classicGrown = getClassic(sp);
    const cambiumGrown = getCambium(sp);
    let classicSumR2 = 0;
    for (let i = 0; i < classicGrown.clumps.count; i++) classicSumR2 += classicGrown.clumps.radius[i] ** 2;
    let cambiumSumR2 = 0;
    for (let i = 0; i < cambiumGrown.clumps.count; i++) cambiumSumR2 += cambiumGrown.clumps.radius[i] ** 2;
    assert.ok(
      cambiumSumR2 >= 0.60 * classicSumR2,
      `${sp.name}: expected cambium sumR2 ${cambiumSumR2.toFixed(1)} >= 0.60 * classic ${classicSumR2.toFixed(1)}`,
    );

    const sk = cambiumGrown.skeleton;
    const cl = cambiumGrown.clumps;
    const hasChild = new Uint8Array(sk.count);
    for (let i = 1; i < sk.count; i++) if (sk.parent[i] >= 0) hasChild[sk.parent[i]] = 1;
    const maxTipGap = Math.max(1.2, 0.18 * specSize.height);
    for (let i = 1; i < sk.count; i++) {
      if (hasChild[i] || sk.order[i] < 1 || cambiumGrown.nodeState?.[i] === 2) continue;
      let minDist = Infinity;
      for (let c = 0; c < cl.count; c++) {
        const d = Math.hypot(sk.x[i] - cl.x[c], sk.y[i] - cl.y[c], sk.z[i] - cl.z[c]);
        if (d < minDist) minDist = d;
      }
      assert.ok(
        minDist <= maxTipGap,
        `${sp.name}: terminal branch node ${i} nearest clump ${minDist.toFixed(2)}m > ${maxTipGap.toFixed(2)}m`,
      );
    }
  }

  // Backward-compatible growCambium helper also works cleanly
  const compat = growCambium(oakSp, specSizeOf(oakSp), 42);
  assert.ok(compat.skeleton.count > 10 && compat.clumps.count > 0);
});
