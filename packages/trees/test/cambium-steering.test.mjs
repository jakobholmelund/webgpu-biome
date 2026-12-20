import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES } from "../src/index.ts";
import { decodeCambiumDna as decode, encodeCambiumDna as encode, mutateCambiumDna, crossoverCambiumDna } from "../src/cambium/dna.ts";
import { WoodIndex, separation, hitsObstacle } from "../src/cambium/clearance.ts";
import { steer } from "../src/cambium/steer.ts";
import { liveFamilies, advanceLateral } from "../src/cambium/laterals.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { simulateCambiumGrove } from "../src/cambium/simulate.ts";
import { SkyGrid } from "../src/cambium/sky.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const base = { ...decode(LEGACY_OAK_DNA), matureHeight: 14, basalStems: 1,
  scaffoldPlanForks: 18, scaffoldPlanBoughs: 4, leaderReleaseHeight: 7, scaffoldSideBranching: .9,
  scaffoldLeaderRise: .5, secondaryBranching: .85, forkAsymmetry: .8, liveLaterals: .08 };
const active = { ...base, lateralLight: .9, lateralClearance: 1 };
const sky = () => new SkyGrid([-10, 0, -10], [10, 18, 10], .5);
const origin = [0, 4, 0], direction = [1, 0, 0];
const other = { a: [.24, 4, -1], b: [.24, 4, 1], tree: {}, from: 1, to: 2, r0: .03, r1: .01 };

test("new steering loci have neutral defaults and evolve independently", () => {
  const code = encode(base);
  for (const k of ["lateralClearance", "lateralLight"]) {
    assert.equal(decode(code)[k], 0);
    assert.equal(encode({ ...base, [k]: NaN }), code);
    assert.equal(decode(encode({ ...base, [k]: 3 }))[k], 1);
    const a = { ...base, [k]: .65 };
    assert.equal(encode(decode(encode(a))), encode(a));
    assert.notEqual(mutateCambiumDna(a, 1, 879)[k], .65);
    assert.ok([1, 2, 3, 4, 5].some(i => crossoverCambiumDna(base, a, i)[k] > 0));
  }
});

test("continuous tapered checks detect thin crossings, respect depth and handle parallel runs", () => {
  assert.ok(separation(origin, [1, 4, 0], .02, .01, other) < 0);
  assert.ok(separation(origin, [1, 4, 0], .02, .01, { ...other, a: [.24, 4.1, -1], b: [.24, 4.1, 1] }) > 0);
  assert.ok(separation(origin, [1, 4, 0], .02, .01, { ...other, a: [0, 4.02, 0], b: [1, 4.02, 0] }) < 0);
  assert.ok(separation(origin, [1, 4, 0], .15, .01, { ...other, a: [.99, 4.1, -1], b: [.99, 4.1, 1] }) > 0);
  for (const shape of ["box", "sphere"]) {
    const ob = { kind: "block", shape, center: [.25, 4, 0], halfSize: [.01, .05, .02] };
    assert.ok(hitsObstacle(origin, [1, 4, 0], .01, ob));
    assert.ok(!hitsObstacle(origin, [0, 4, 1], .01, ob));
  }
});

test("mirrored shade alone steers to the brighter side", () => {
  for (const side of [-1, 1]) {
    const field = { hasObstacles: false, sampleSky: (_x, _y, z) => .5 + .48 * Math.tanh(side * z) };
    const trial = light => steer(origin, direction, 1, .05, .03, .3, 0, light, field, 0);
    assert.deepEqual(trial(0).direction, direction);
    assert.ok(trial(1).direction[2] * side > .2);
  }
});

test("a competing stem redirects a proposal independent of insertion order", () => {
  const grid = sky();
  const second = { ...other, a: [.62, 3.6, -1], b: [.62, 3.6, 1] };
  const trial = segments => {
    const index = new WoodIndex(.2);
    for (const s of segments) index.add(s);
    const q = steer(origin, direction, 1, .05, .03, .5, 1, 0, grid, 0, { tree: {}, index, parent: i => i });
    assert.ok(q);
    const end = origin.map((v, i) => v + q.length * q.direction[i]);
    for (const s of segments) assert.ok(separation(origin, end, .05, .03, s) > 0);
    return q;
  };
  assert.deepEqual(trial([other, second]), trial([second, other]));
});

test("an existing collar permits outward growth, unrelated wood at the same position does not", () => {
  const index = new WoodIndex(.5), tree = {};
  index.add({ ...other, tree, a: [-.06, 4, -1], b: [-.06, 4, 1], r0: .16, r1: .16 });
  const trial = owner => steer(origin, direction, .5, .05, .03, .1, 1, 0, sky(), 3,
    { tree: owner, index, parent: x => x, parentOf: () => 1 });
  assert.deepEqual(trial(tree).direction, direction);
  assert.equal(trial({}), undefined);
});

test("a head-on sphere allows a detour, a full enclosure defers and release resumes", () => {
  const grid = sky();
  const ob = { kind: "block", shape: "sphere", center: [.64, 4, 0], halfSize: [.46, .46, .46] };
  grid.setObstacles([ob]);
  const chosen = steer(origin, direction, .5, .11, .09, 1.3, 1, 1, grid, 0);
  assert.ok(chosen && chosen.direction[0] < .6);
  assert.ok(!hitsObstacle(origin, origin.map((x, i) => x + chosen.direction[i] * chosen.length), .11, ob));
  const nodes = planScaffold(active, 19, 0, 0, 0), f = liveFamilies(nodes, active, 19).values().next().value;
  grid.setObstacles([{ kind: "block", shape: "box", center: origin, halfSize: [30, 30, 30] }]);
  const step = (i, y) => advanceLateral(f, nodes, f.slots[i], active, y, grid, p => nodes[p].point);
  const year = nodes[f.slots[0]].year;
  assert.equal(step(0, year).waits, 1);
  assert.equal(step(1, year).action, "rest");
  grid.setObstacles([]);
  assert.ok(step(2, year + 1).node);
});

test("reversing grove input preserves active growth and returns trees in caller order", () => {
  const specs = [71, 203].map((seed, i) => ({ dna: active, x: i * 4, z: 0, seed, years: 15 }));
  const a = simulateCambiumGrove(specs);
  const b = simulateCambiumGrove([...specs].reverse()).reverse();
  for (const [i, t] of a.entries()) {
    assert.ok(t.skeleton.count > 10);
    assert.deepEqual(t.skeleton, b[i].skeleton);
  }
});
