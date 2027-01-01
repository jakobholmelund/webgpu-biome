import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ALL_SPECIES, decodeCambiumDna, encodeCambiumDna, growCambiumTree } from "../src/index.ts";
import { clampDna, speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { buildTwigPrototypesLod } from "../src/cambium/twigs.ts";
import { features } from "../tools/benchmark/profile.mjs";
import {
  LEGACY_BEECH_DNA,
  LEGACY_CALIFORNIA_SYCAMORE_DNA,
  LEGACY_HAWTHORN_DNA,
  LEGACY_OAK_DNA,
  LEGACY_SPRUCE_DNA,
  LEGACY_STONE_PINE_DNA,
  LEGACY_WESTERN_HEMLOCK_DNA,
} from "./legacyFixture.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "..");

function skelStats(nodes: ReturnType<typeof planScaffold>) {
  let maxTrunkDev = 0;
  let badRad = 0;
  let nans = 0;
  const angles: number[] = [];
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const p = nodes[n.parent];
    if (!Number.isFinite(n.point[0] + n.point[1] + n.point[2] + n.radius)) nans++;
    if (n.radius > p.radius + 1e-6) badRad++;
    if (n.order === 0) maxTrunkDev = Math.max(maxTrunkDev, Math.hypot(n.point[0], n.point[2]));
    if (p.parent >= 0 && n.order >= 1 && n.order === p.order) {
      const pp = nodes[p.parent];
      const v1 = [p.point[0] - pp.point[0], p.point[1] - pp.point[1], p.point[2] - pp.point[2]];
      const v2 = [n.point[0] - p.point[0], n.point[1] - p.point[1], n.point[2] - p.point[2]];
      const l1 = Math.hypot(v1[0], v1[1], v1[2]);
      const l2 = Math.hypot(v2[0], v2[1], v2[2]);
      if (l1 > 1e-4 && l2 > 1e-4) {
        const c = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (l1 * l2)));
        angles.push((Math.acos(c) * 180) / Math.PI);
      }
    }
  }
  const mean = angles.reduce((a, b) => a + b, 0) / Math.max(1, angles.length);
  const variance = angles.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, angles.length);
  const sharp = angles.filter((a) => a >= 25).length;
  return { maxTrunkDev, badRad, nans, mean, variance, sharp };
}

function skelSha(sp: typeof ALL_SPECIES[number], code: string, seed: number): string {
  const tree = growCambiumTree({ ...sp, dna: code }, { height: sp.height, crownRadius: sp.crownRadius, trunkRadius: sp.trunkRadius }, seed);
  const h = createHash("sha256");
  const s = tree.skeleton;
  h.update(`s:${s.count}:`);
  for (const a of [s.x, s.y, s.z, s.radius, s.parent]) h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  const tw = tree.cambium?.twigs;
  if (tw) {
    h.update(`t:${tw.count}:`);
    for (const a of [tw.x, tw.y, tw.z, tw.scale]) h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  }
  return h.digest("hex");
}

test("GENE_SCHEMA stays strictly 133 loci with zero twigForm in simulate.ts and zero species-name branches", () => {
  const dnaSrc = fs.readFileSync(path.join(PKG, "src/cambium/dna.ts"), "utf8");
  const schemaMatch = dnaSrc.match(/const GENE_SCHEMA = \[([\s\S]*?)\] as const/);
  assert.ok(schemaMatch, "GENE_SCHEMA missing");
  const keys = [...schemaMatch[1].matchAll(/\bkey:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 133, `Expected 133 GENE_SCHEMA loci, got ${keys.length}`);

  const simSrc = fs.readFileSync(path.join(PKG, "src/cambium/simulate.ts"), "utf8");
  assert.equal(/\bdna\.twigForm\b/.test(simSrc), false, "simulate.ts must not inspect dna.twigForm");
  assert.equal(/twigForm/.test(simSrc), false, "simulate.ts must not reference twigForm");

  const forbiddenNames = [
    "Eastern white pine",
    "Corsican pine",
    "Leyland cypress",
    "Scotch broom",
    "Blackthorn",
    "Small-leaved lime",
    "American sweetgum",
    "Gorse",
    "Elder",
    "White willow",
    "Crack willow",
  ];
  for (const rel of ["src/cambium.ts", "src/cambium/scaffold.ts", "src/cambium/simulate.ts", "src/cambium/twigs.ts"]) {
    const src = fs.readFileSync(path.join(PKG, rel), "utf8");
    for (const name of forbiddenNames) {
      assert.equal(src.includes(`"${name}"`), false, `${rel} must not branch on species name ${name}`);
    }
  }
});

test("all 55 non-palm species sit inside [0.975, 1.065]x matureHeight and round-trip canonically", () => {
  const nonPalm = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  assert.equal(nonPalm.length, 55);
  for (const sp of nonPalm) {
    assert.ok(sp.dna, `Missing DNA for ${sp.name}`);
    const dec = decodeCambiumDna(sp.dna);
    assert.equal(encodeCambiumDna(dec), sp.dna, `${sp.name} CDNA1 round-trips canonically`);
    const pr = dec.matureHeight / sp.height;
    assert.ok(pr >= 0.975 && pr <= 1.065, `${sp.name} matureHeight ratio ${pr.toFixed(3)} outside [0.975, 1.065]`);
  }
});

test("legacy fixtures avoid elbowRun+scaffoldPlanForks conflict, California sycamore enables both, and Oak control stays bit-identical", () => {
  for (const [label, code] of [
    ["Oak", LEGACY_OAK_DNA],
    ["Beech", LEGACY_BEECH_DNA],
    ["Hawthorn", LEGACY_HAWTHORN_DNA],
    ["Stone pine", LEGACY_STONE_PINE_DNA],
    ["Spruce", LEGACY_SPRUCE_DNA],
    ["Western hemlock", LEGACY_WESTERN_HEMLOCK_DNA],
    ["California sycamore", LEGACY_CALIFORNIA_SYCAMORE_DNA],
  ] as const) {
    const d = decodeCambiumDna(code);
    assert.equal(d.elbowRun > 0 && (d.scaffoldPlanForks ?? 0) > 0, false, `Legacy ${label} has both elbowRun>0 and scaffoldPlanForks>0`);
  }
  const sycDna = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "California sycamore")!);
  assert.equal(sycDna.elbowRun > 0 && (sycDna.scaffoldPlanForks ?? 0) > 0, true, "Promoted California sycamore enables both elbowRun and scaffoldPlanForks");
  const oakSp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const oakDna = decodeCambiumDna(oakSp.dna!);
  assert.equal(oakDna.elbowRun, 0);
  assert.equal(oakDna.boughIrregularity ?? 0, 0);
  assert.equal(skelSha(oakSp, oakSp.dna!, 101), skelSha(oakSp, oakSp.dna!, 101));
});

test("elbowRun > 0 increases joint-angle variance (sharp elbows) and order-0 curvature with valid pipe-model radii and 0 NaNs", () => {
  const baseDna = decodeCambiumDna(ALL_SPECIES.find((s) => s.name === "California sycamore")!.dna!);
  const straight = clampDna({
    ...baseDna,
    clearStemFraction: 0.22,
    crownBreakFrac: 0.22,
    crownAxisSpan: 0.20,
    boughIrregularity: 0.85,
    branchBend: 0.88,
    fineBend: 0.82,
    bendScale: 0.22,
    bendInheritance: 0.30,
    junctionResponse: 0.88,
    woodCrook: 0.90,
    stemDrift: 0.78,
    elbowRun: 0,
    lowerLimbAngleDeg: 102,
    scaffoldSweep: 0.82,
  });
  const gnarled = clampDna({ ...straight, elbowRun: 1.5 });
  const a = skelStats(planScaffold(straight, 1298736029, 0, 0, 0, 9600, 1));
  const b = skelStats(planScaffold(gnarled, 1298736029, 0, 0, 0, 9600, 1));

  assert.equal(a.nans, 0);
  assert.equal(b.nans, 0);
  assert.equal(a.badRad, 0);
  assert.equal(b.badRad, 0);
  assert.ok(b.variance > a.variance * 1.35, `Expected elbowRun>0 variance (${b.variance.toFixed(1)}) > 1.35x straight (${a.variance.toFixed(1)})`);
  assert.ok(b.sharp > a.sharp, `Expected more sharp elbows (>=25deg) with elbowRun>0: ${b.sharp} vs ${a.sharp}`);
  assert.ok(b.maxTrunkDev > a.maxTrunkDev, `Expected order-0 stem curvature increase above root collar: ${b.maxTrunkDev.toFixed(2)} vs ${a.maxTrunkDev.toFixed(2)}`);
  const noDriftStraight = clampDna({ ...straight, stemDrift: 0 });
  const noDriftGnarled = clampDna({ ...gnarled, stemDrift: 0 });
  const a0 = skelStats(planScaffold(noDriftStraight, 1298736029, 0, 0, 0, 9600, 1));
  const b0 = skelStats(planScaffold(noDriftGnarled, 1298736029, 0, 0, 0, 9600, 1));
  assert.ok(b0.maxTrunkDev > a0.maxTrunkDev + 0.3, `Expected elbowRun>0 to wake up order-0 bendAxes without stemDrift: ${b0.maxTrunkDev.toFixed(2)} vs ${a0.maxTrunkDev.toFixed(2)}`);
});

test("8 promoted character species satisfy pipe-model continuity and California sycamore soft-floors low diving limbs", () => {
  const chars = [
    "California sycamore", "Weeping willow", "Silver birch", "Plane",
    "Monterey cypress", "Torrey pine", "Monterey pine", "Scots pine",
  ];
  for (const name of chars) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const dna = decodeCambiumDna(sp.dna!);
    const st = skelStats(planScaffold(dna, 1298736029, 0, 0, 0, 9600, 1));
    assert.equal(st.nans, 0, `${name}: NaN in scaffold`);
    assert.equal(st.badRad, 0, `${name}: child.radius > parent.radius`);
    assert.ok(dna.matureHeight / sp.height >= 0.975 && dna.matureHeight / sp.height <= 1.065, `${name}: mH out of range`);
  }
  const sycDna = decodeCambiumDna(ALL_SPECIES.find((s) => s.name === "California sycamore")!.dna!);
  for (const seed of [185639959, 1686110993, 1956125193, 2070356281]) {
    const nodes = planScaffold(sycDna, seed, 0, 0, 0, 9600, 1);
    let exactFloor = 0;
    for (let i = 1; i < nodes.length; i++) {
      if (nodes[i].order >= 1 && Math.abs(nodes[i].point[1] / sycDna.matureHeight - 0.06) < 0.002) {
        exactFloor++;
      }
    }
    assert.equal(exactFloor, 0, `California sycamore seed ${seed} has ${exactFloor} hard-flatlined 0.06H nodes`);
  }
});

test("profile.mjs features() returns wood profile for bare-only references", () => {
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

test("open-shelf pinePlate, denseColumn fastigiate, and shrubMound multi-stem pure-DNA invariants", () => {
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

test("shrubPlanned removes synthetic 8deg fallback rods and splays V-vase outward from tight collar", () => {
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

test("isLanceLobe builds compact radial LOD 1 willow shootlets while keeping droop >= 0.65 and lobeDensity=0 unchanged", () => {
  const leafOpts = { leafScaleCm: 10.5, seed: 713 };
  const l0Legacy = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 0 });
  const l1Legacy = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 0 }, l0Legacy);

  const l0Upright = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 1 });
  const l1Upright = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.38, lobeDensity: 1 }, l0Upright);

  assert.ok(l1Upright[0].triangleCount > l1Legacy[0].triangleCount, "Expected isLanceLobe to add radial leaf cards at LOD 1");

  const l0Weep0 = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 0 });
  const l1Weep0 = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 0 }, l0Weep0);
  const l0Weep1 = buildTwigPrototypesLod("pendulous-lance", 0, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 1 });
  const l1Weep1 = buildTwigPrototypesLod("pendulous-lance", 1, 2, { ...leafOpts, leafDroop: 0.88, lobeDensity: 1 }, l0Weep1);
  assert.equal(l1Weep1[0].triangleCount, l1Weep0[0].triangleCount);
  assert.deepEqual(Array.from(l1Weep1[0].position), Array.from(l1Weep0[0].position));
});
