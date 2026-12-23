import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree,
} from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const species = { ...ALL_SPECIES.find(s => s.name === "Oak"), dna: LEGACY_OAK_DNA };
const base = decode(species.dna);
const planned = { ...base, basalStems: 1, scaffoldPlanForks: 66, scaffoldPlanBoughs: 3,
  scaffoldLeaderRise: .8, scaffoldSweep: .7, clearStemFraction: .25, crownBreakFrac: .29 };
const genes = { leaderReleaseHeight: 6, terminalFan: .82, sprayCompactness: .91, crownLayerDepth: .8 };
const specimen = { ...species, dna: encode({ ...planned, ...genes }) };

test("developmental genes are optional and preserve CDNA1 with the old bough tail", () => {
  for (const original of [base, { ...planned, boughCoordination: .7, shadeResponse: .6 }]) {
    const legacy = encode(original);
    const old = decode(legacy);
    assert.equal(encode(old), legacy);
    for (const [key, value] of Object.entries(genes)) {
      assert.equal(old[key], 0);
      const on = decode(encode({ ...old, [key]: value }));
      assert.equal(on[key], value);
      assert.equal(encode({ ...on, [key]: NaN }), legacy);
    }
  }
});

test("release transfers the crown from a central axis to leaders as stature increases", () => {
  const heights = [1.5, 6, 12];
  const plans = heights.map(matureHeight => planScaffold({ ...planned, ...genes, matureHeight }, 713, 0, 0, 0));
  const divisions = plans.map((nodes, i) => {
    const stem = nodes.filter(n => n.order === 0);
    for (let k = 1; k < nodes.length; k++) {
      const node = nodes[k];
      assert.ok(node.parent >= 0 && node.parent < k);
      assert.ok(node.point.every(Number.isFinite) && node.radius > 0);
      assert.ok(node.year >= nodes[node.parent].year);
    }
    return stem.at(-1).point[1] / heights[i];
  });
  assert.ok(divisions[0] > .75 && divisions[0] > divisions[1] && divisions[1] > divisions[2]);
  assert.ok(Math.abs(divisions[2] - planned.crownBreakFrac) < .02);
  assert.ok(plans[0].some(n => n.sideShoot && n.point[1] < .5));
  assert.equal(speciesToCambiumDna(specimen, {height: 8, crownRadius: 4, trunkRadius: .2, crownBase: 2}).crownBreakFrac, .29);
});

test("terminal fans preserve the principal wood and the mature fork count", () => {
  const d = { ...planned, ...genes, matureHeight: 15 };
  const a = planScaffold({ ...d, terminalFan: 0 }, 712, 0, 0, 0);
  const b = planScaffold(d, 712, 0, 0, 0);
  assert.ok(b.length > a.length);
  const main = ns => ns.filter(n => !n.sideShoot).map(n => n.point);
  assert.deepEqual(main(a), main(b));
  const size = { height: species.height, crownRadius: species.crownRadius, trunkRadius: species.trunkRadius, crownBase: species.crownBase };
  const grow = () => growCambiumTree(specimen, size, 713, undefined, { years: 40, footStems: 1 });
  const first = grow();
  assert.equal(first.cambium.scaffold.establishedForks, 66);
  assert.deepEqual(first.skeleton, grow().skeleton);
});

test("deeper layers lower the outer crown without moving the trunk or losing the apex", () => {
  const d = { ...planned, matureHeight: 16, terminalFan: 0 };
  const measure = crownLayerDepth => {
    const plan = planScaffold({ ...d, crownLayerDepth }, 715, 0, 0, 0);
    const parents = new Set(plan.map(n => n.parent));
    const tips = plan.filter((n, i) => !parents.has(i));
    const outer = tips.filter(n => Math.hypot(n.point[0], n.point[2]) > 5);
    return {
      trunk: plan.filter(n => n.order === 0).map(n => n.point),
      top: Math.max(...tips.map(n => n.point[1])),
      shoulder: outer.reduce((s, n) => s + n.point[1], 0) / outer.length,
    };
  };
  const a = measure(0), b = measure(.8);
  assert.deepEqual(a.trunk, b.trunk);
  assert.ok(b.shoulder < a.shoulder - .6);
  assert.ok(b.top > a.top * .95);
});

test("compact sprays fit the juvenile axis without changing the major fork budget", () => {
  const size = { height: 2, crownRadius: .85, crownBase: .26, trunkRadius: .03 };
  const sample = sprayCompactness => growCambiumTree(
    { ...species, dna: encode({ ...planned, ...genes, sprayCompactness }) },
    size, 941, undefined, { footStems: 1 },
  ).cambium;
  const a = sample(0), b = sample(1);
  const mean = twigs => twigs.scale.reduce((sum, s) => sum + s, 0) / twigs.count;
  assert.ok(mean(b.twigs) > 0 && mean(b.twigs) < .5 * mean(a.twigs));
  assert.equal(b.scaffold.plannedForks, 66);
  assert.equal(b.scaffold.establishedForks, 0);
  assert.deepEqual(b.scaffold, a.scaffold);
});

const early = { juvenileCrownBase: .24, juvenileStagger: .9, juvenileSpread: .6, juvenileSlenderness: .8 };
const axis = { ...planned, ...genes, stemDrift: .28, stemDiameterRatio: .074, fineBranching: .8,
  lowerBoughRetention: .95, phyllotaxis: "spiral", budsPerNode: 3 };

test("juvenile controls are optional after the crown retention tail", () => {
  const prior = encode(axis);
  const old = decode(prior);
  assert.equal(encode(old), prior);
  const code = encode({ ...old, ...early });
  const next = decode(code);
  assert.equal(encode(next), code);
  for (const [key, value] of Object.entries(early)) {
    assert.equal(old[key], 0);
    assert.equal(next[key], value);
    assert.equal(encode({ ...old, [key]: NaN }), prior);
  }
});

test("temporary laterals follow the bud arrangement above the juvenile crown base", () => {
  const d = { ...axis, ...early, matureHeight: 2 };
  const plan = opts => planScaffold({ ...d, ...opts }, 877, 0, 0, 0);
  const origins = nodes => nodes.filter(n => n.order === 1 && n.sideShoot && nodes[n.parent].order === 0)
    .map(n => nodes[n.parent].point[1]);
  const turns = origins(plan({}));
  const rings = origins(plan({ juvenileStagger: 0 }));
  assert.ok(turns.length > 6);
  assert.equal(turns.length, rings.length);
  assert.ok(turns.every(h => h >= d.matureHeight * early.juvenileCrownBase));
  assert.equal(new Set(turns).size, turns.length);
  assert.equal(new Set(rings).size * d.budsPerNode, rings.length);
  assert.equal(new Set(origins(plan({ phyllotaxis: "whorled" }))).size, new Set(rings).size);
  const pairs = origins(plan({ phyllotaxis: "opposite", budsPerNode: 2 }));
  assert.equal(new Set(pairs).size * 2, pairs.length);
  const width = nodes => Math.max(...nodes.map(n => Math.hypot(n.point[0], n.point[2])));
  assert.ok(width(plan({})) > width(plan({ juvenileSpread: 0 })));
});

test("slenderness leaves a sapling's asked girth alone and the juvenile controls leave released trees unchanged", () => {
  const sample = (height, extra) => growCambiumTree({ ...species, dna: encode({ ...axis, ...extra }) },
    { height, crownBase: height * .21, crownRadius: height * .49, trunkRadius: height * .032 },
    721);
  const a = sample(2, early), b = sample(2, { ...early, juvenileSlenderness: 0 });
  assert.deepEqual(a.skeleton, b.skeleton);
  assert.deepEqual(a.skeleton, sample(2, early).skeleton);
  const before = sample(14, {}), after = sample(14, early);
  assert.deepEqual(before.skeleton, after.skeleton);
  assert.deepEqual(before.cambium.twigs, after.cambium.twigs);
  assert.deepEqual(before.cambium.scaffold, after.cambium.scaffold);
});
