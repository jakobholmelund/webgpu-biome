import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode,
  growCambiumTree, simulateCambiumGrove, simulateCambiumTree,
} from "../src/index.ts";
import { cambiumTreeAsGrown } from "../src/cambium.ts";
import { BoughGrowth } from "../src/cambium/boughs.ts";
import { countBoughForks } from "../tools/boughs.mjs";
import { variantFor } from "../tools/calibration/metrics.mjs";
import { LEGACY_HAWTHORN_DNA, LEGACY_STONE_PINE_DNA } from "./legacyFixture.ts";

const species = name => ALL_SPECIES.find(s => s.name === name);
const dna = decode(LEGACY_HAWTHORN_DNA);
const trial = { ...dna, boughCoordination: .72, shadeResponse: .8 };

test("both annual controls are opt-in, independently encoded, and preserve earlier CDNA1 tails", () => {
  for (const extra of [{}, { shootCohesion: .36 }, { shootGapResponse: .7, innerShootReduction: .5 }]) {
    const legacy = encode({ ...dna, ...extra });
    const original = decode(legacy);
    assert.equal(BoughGrowth.create(1, original), undefined);
    assert.equal(encode({ ...original, boughCoordination: NaN, shadeResponse: -1 }), legacy);
    for (const [coord, response] of [[.623, 0], [0, .94], [1, 1]]) {
      const d = decode(encode({ ...original, boughCoordination: coord, shadeResponse: response }));
      assert.equal(d.boughCoordination, coord);
      assert.equal(d.shadeResponse, response);
      assert.equal(encode({ ...d, boughCoordination: 0, shadeResponse: 0 }), legacy);
    }
  }
});

// A stem and a primary bough with two daughters. The left daughter also
// supports a fine continuation. Only foliage contributes to the centroid.
const axes = {
  parent: Int32Array.of(-1, 0, 1, 1, 2),
  order: Uint8Array.of(0, 1, 2, 2, 2),
  isCont: Uint8Array.of(0, 0, 0, 0, 1),
};
const ids = Int32Array.of(0, 1, 2, 3, 4);
function year(growth, left, tip, opening = 0) {
  const probes = [];
  for (const i of ids) {
    growth.start(i, [0, 0, -1, 1, -1][i], 1, 0, [1, 1, left, 1, tip][i], i >= 2 ? 1 : 0);
  }
  for (let i = 4; i > 0; i--) growth.include(axes.parent[i], i);
  growth.develop(axes, ids, ids.length, {
    sampleColonizationInto(x, y, z, reach, out) {
      // Only the primary sees the opening. Its daughters inherit the bias.
      probes.push(x);
      out.set([0, 0, opening, probes.length === 1 ? 1 : 0]);
    },
  });
  return probes;
}

test("nested families inherit and remember an opening while daughter groups separate", () => {
  const g = BoughGrowth.create(5, { ...trial, shadeResponse: 0 });
  assert.deepEqual(year(g, .2, .2, 1), [-1 / 3, -1, 1]);
  const left = [...g.steer(2, -1, 1, 0)];
  assert.deepEqual([...g.steer(4, -1, 1, 0)], left);
  assert.ok(left[0] < 0 && g.steer(3, 1, 1, 0)[0] > 0);
  assert.ok(left[2] > 0);
  assert.ok(g.share[2] < g.share[3]);
  assert.equal(g.share[4], 1);
  year(g, .2, .2);
  assert.ok(g.steer(2, -1, 1, 0)[2] > 0);
  assert.equal(g.shed(2, true), true);
});

test("chronic shade costs vigor and eventually sheds a lateral, while renewed light repays it", () => {
  const g = BoughGrowth.create(5, { ...dna, shadeResponse: 1 });
  year(g, 0, 0);
  assert.equal(g.shed(2, true), false);
  const stressed = g.share[2];
  assert.ok(stressed < 1);
  year(g, 1, 1);
  assert.ok(g.share[2] > stressed);
  year(g, 1, 1);
  assert.equal(g.share[2], 1);
  assert.equal(g.shed(2, false), false);
  for (let i = 0; i < 6; i++) year(g, 0, 0);
  assert.equal(g.shed(2, false), true);
  assert.equal(g.shed(3, false), false);
  assert.equal(g.share[3], 1);
  const support = BoughGrowth.create(5, { ...dna, shadeResponse: 1 });
  for (let i = 0; i < 8; i++) year(support, 0, 1);
  assert.equal(support.shed(2, false), false);
});

test("annual growth is name independent and pooled seedling state never crosses trees", () => {
  const grow = d => simulateCambiumTree(d, 723717, { computeShadows: false });
  const before = grow(dna), active = grow(trial);
  assert.notDeepEqual(active.skeleton, before.skeleton);
  assert.deepEqual(grow(dna).skeleton, before.skeleton);
  const repeat = grow({ ...trial, name: "Another tree", scanSpecies: "Another scan" });
  assert.deepEqual(repeat.skeleton, active.skeleton);
  assert.deepEqual(repeat.twigs, active.twigs);
});

test("mixed grove growth is repeatable with both active and inactive neighbors", () => {
  const run = () => simulateCambiumGrove([
    { dna: trial, seed: 37421, years: 14, x: 0, z: 0 },
    { dna, seed: 771, years: 12, x: 1.8, z: 0.3 },
  ], { computeShadows: false });
  const a = run(), b = run();
  for (const [i, tree] of a.entries()) {
    assert.ok(tree.skeleton.count > 1);
    assert.deepEqual(tree.skeleton, b[i].skeleton);
  }
});

test("annual competition leaves the planned forks in place", () => {
  const sp = species("Stone pine");
  const code = encode({ ...decode(LEGACY_STONE_PINE_DNA), scaffoldPlanForks: 66, scaffoldPlanBoughs: 2,
    scaffoldLeaderRise: .86, scaffoldForkRun: .188, scaffoldDaughterRatio: .8, clearStemFraction: .245,
    scaffoldSweep: .85, scaffoldSideBranching: 1, scaffoldLoadResponse: .94,
    boughCoordination: .72, shadeResponse: .8 });
  for (const seed of [44027, 532819, 934561]) {
    const v = variantFor(sp, seed);
    // (As grown: the wood laid after it, src/cambium/ramify.ts, thins a limb to what it bears.)
    const { tree } = cambiumTreeAsGrown({ ...sp, dna: code }, v.size, v.seed);
    assert.equal(countBoughForks(tree).substantialForks, 66);
  }
});
