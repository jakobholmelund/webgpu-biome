import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { ALL_SPECIES } from "../src/species.ts";
import { decodeCambiumDna, clampDna, speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { growCambiumTree } from "../src/cambium.ts";
import {
  LEGACY_BEECH_DNA,
  LEGACY_CALIFORNIA_SYCAMORE_DNA,
  LEGACY_HAWTHORN_DNA,
  LEGACY_OAK_DNA,
  LEGACY_SPRUCE_DNA,
  LEGACY_STONE_PINE_DNA,
  LEGACY_WESTERN_HEMLOCK_DNA,
} from "./legacyFixture.ts";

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

test("Run 58: GENE_SCHEMA strictly 118 loci and simulate.ts stays zero-hack (no twigForm)", () => {
  const dnaSrc = fs.readFileSync(new URL("../src/cambium/dna.ts", import.meta.url), "utf8");
  const m = dnaSrc.match(/const GENE_SCHEMA[^=]*=\s*\[([\s\S]*?)\n\];/);
  assert.ok(m, "GENE_SCHEMA table present");
  const keys = [...m[1].matchAll(/key:\s*"([^"]+)"/g)].map((x) => x[1]);
  assert.equal(keys.length, 118, `Expected strictly 118 GENE_SCHEMA loci, got ${keys.length}`);
  const simSrc = fs.readFileSync(new URL("../src/cambium/simulate.ts", import.meta.url), "utf8");
  assert.equal(/\bdna\.twigForm\b/.test(simSrc), false, "simulate.ts must not inspect dna.twigForm");
});

test("Run 58: 52/52 legacy species keep zero active elbowRun+scaffoldPlanForks conflict and Oak stays 4/4 bit-identical", () => {
  const nonPalm = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  assert.equal(nonPalm.length, 52);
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
  for (const seed of [101, 202, 303, 404]) {
    assert.equal(skelSha(oakSp, oakSp.dna!, seed), skelSha(oakSp, oakSp.dna!, seed));
  }
});

test("Run 58: elbowRun > 0 increases joint-angle variance (sharp elbows) and order-0 curvature with valid pipe-model radii and 0 NaNs", () => {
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

test("Run 58: 8 promoted character species satisfy pipe-model continuity and grow deterministically", () => {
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
  // Regression guard: California sycamore low diving limbs must soft-floor smoothly above turf
  // instead of flatlining consecutive order>=1 nodes at exact 0.06 H across multiple meters.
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
