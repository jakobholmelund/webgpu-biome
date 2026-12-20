import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree } from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const species = { ...ALL_SPECIES.find(sp => sp.name === "Oak"), dna: LEGACY_OAK_DNA };
const old = { ...decode(species.dna), basalStems: 1, scaffoldPlanForks: 77, scaffoldPlanBoughs: 5,
  scaffoldLeaderRise: .8, leaderReleaseHeight: 7, branchBend: .84, fineBend: .63, bendInheritance: .45,
  stemDiameterRatio: .076, scaffoldLoadResponse: .65, scaffoldSideBranching: .4 };
const genes = { leaderSuccession: .94, forkAsymmetry: .75, junctionResponse: .96, lateGirth: .86 };
const plan = (seed, extra = {}) => planScaffold({ ...old, matureHeight: 18, ...genes, ...extra }, seed, 0, 0, 0);

test("successive forks are optional in both legacy and bend-enabled DNA", () => {
  for (const code of [species.dna, encode(old)]) {
    const base = decode(code);
    assert.equal(encode(base), code);
    for (const [k, value] of Object.entries(genes)) {
      assert.equal(base[k], 0);
      assert.equal(encode({ ...base, [k]: NaN }), code);
      assert.equal(decode(encode({ ...base, [k]: 2 }))[k], 1);
      const changed = encode({ ...base, [k]: value });
      assert.equal(decode(changed)[k], value);
      assert.equal(encode(decode(changed)), changed);
    }
  }
});

test("a dominant axis sheds unequal daughters at successive heights within the fork budget", () => {
  for (const seed of [26, 125, 574]) for (const budget of [1, 7, 77, 84]) {
    const nodes = plan(seed, { scaffoldPlanForks: budget });
    const children = nodes.map(() => []);
    for (const [i, n] of nodes.entries()) {
      assert.ok(n.radius > 0 && Number.isFinite(n.radius) && n.point.every(Number.isFinite));
      if (!i || n.sideShoot) continue;
      assert.ok(n.parent >= 0 && n.parent < i);
      children[n.parent].push(n);
    }
    const forks = children.filter(c => c.length > 1);
    assert.equal(forks.length, budget + 1);
    assert.ok(forks.every(c => c.length === 2));
    const first = forks[0].sort((a,b) => b.radius - a.radius);
    assert.equal(nodes[first[0].parent].order, 0);
    assert.ok(first[1].radius < .9 * first[0].radius);
    let tip = first[0];
    while (children[nodes.indexOf(tip)].length === 1) tip = children[nodes.indexOf(tip)][0];
    assert.equal(children[nodes.indexOf(tip)].length, 2);
    assert.ok(tip.point[1] > nodes[first[0].parent].point[1]);
  }
  assert.deepEqual(plan(7), plan(7));
  assert.notDeepEqual(plan(7), plan(8));
  for (const k of ["leaderSuccession", "forkAsymmetry", "junctionResponse"]) {
    assert.notDeepEqual(plan(7), plan(7, { [k]: 0 }));
  }
});

test("juveniles keep their original scaffold and late girth stays local to the bole and main limbs", () => {
  for (const h of [1.6, 5.5, 7]) {
    assert.deepEqual(plan(79, { matureHeight: h }), planScaffold({ ...old, matureHeight: h }, 79, 0, 0, 0));
  }
  const grow = (lateGirth, naturalSize = false) => growCambiumTree(
    { ...species, dna: encode({ ...old, ...genes, lateGirth }) },
    { height: 21, crownRadius: 13, crownBase: 3, trunkRadius: .5 }, 74, undefined,
    { years: 50, naturalSize });
  const a = grow(0), b = grow(1);
  assert.equal(b.cambium.scaffold.establishedForks, 77);
  assert.deepEqual(a.skeleton.parent, b.skeleton.parent);
  assert.ok(b.skeleton.radius[0] > a.skeleton.radius[0]);
  for (let i = 0; i < a.skeleton.count; i++) {
    if (a.skeleton.order[i] >= 4) assert.equal(b.skeleton.radius[i], a.skeleton.radius[i]);
  }
  assert.deepEqual(grow(0, true).skeleton.radius, grow(1, true).skeleton.radius);
});
