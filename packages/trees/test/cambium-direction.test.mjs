import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES } from "../src/index.ts";
import { decodeCambiumDna as decode, encodeCambiumDna as encode, mutateCambiumDna, crossoverCambiumDna } from "../src/cambium/dna.ts";
import { GrowthPath } from "../src/cambium/direction.ts";
import { advanceLateral } from "../src/cambium/laterals.ts";
import { simulateCambiumTree } from "../src/cambium/simulate.ts";
import { hitsObstacle } from "../src/cambium/clearance.ts";
import { SkyGrid } from "../src/cambium/sky.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const base = { ...decode(LEGACY_OAK_DNA), supportTaper: .97, matureHeight: 16,
  matureYears: 22, basalStems: 1, scaffoldPlanForks: 32, leaderReleaseHeight: 7, scaffoldLeaderRise: .65,
  secondaryBranching: .9, branchBend: .86, lateralClearance: 1, lateralLight: 1, liveLaterals: .001 };
const active = { ...base, growthMemory: 1 };
const sky = { hasObstacles: false, sampleSky: () => 1 };
const line = () => Array.from({ length: 8 }, (_, i) => ({ parent: i - 1, guide: [i, 4, 0], point: [i, 4, 0],
  year: i, radius: .05, order: i ? 1 : 0, continuation: true, buds: 0 }));
const plus = (a, b) => a.map((v, i) => v + b[i]);

test("growth memory preserves old codes, including support alone, and evolves independently", () => {
  for (const b of [base, { ...base, supportTaper: 0 }, { ...base, lateralLight: 0 }]) {
    assert.equal(encode(decode(encode(b))), encode(b));
    assert.equal(encode({ ...b, growthMemory: NaN }), encode(b));
  }
  const a = { ...active, growthMemory: .5, supportTaper: 0 };
  assert.equal(decode(encode(a)).growthMemory, .5);
  assert.equal(decode(encode({ ...a, growthMemory: 2 })).growthMemory, 1);
  assert.notEqual(mutateCambiumDna(a, 1, 71).growthMemory, .5);
  assert.ok([1, 2, 3, 4, 5].some(i => crossoverCambiumDna(base, a, i).growthMemory > 0));
});

test("a temporary obstruction redirects new wood and leaves established headings intact", () => {
  const nodes = line(), saved = structuredClone(nodes);
  const a = new GrowthPath(nodes, active, 41);
  const p = plus(nodes[0].point, a.extend(1, nodes[0].point, sky, 1));
  const past = structuredClone(a.states[1]);
  const obstacle = { shape: "sphere", kind: "block", center: plus(p, [.72, 0, 0]), halfSize: [.3, .3, .3] };
  const field = new SkyGrid([-5, 0, -5], [10, 10, 5], .4);
  field.setObstacles([obstacle]);
  const q = plus(p, a.extend(2, p, field, 2));
  assert.equal(a.states[2].event, "detour");
  assert.ok(!hitsObstacle(p, q, .05, obstacle));
  a.extend(3, q, sky, 3);
  assert.equal(a.states[3].event, "recover");
  assert.deepEqual(a.states[1], past);
  assert.deepEqual(nodes, saved);
});

test("shade must persist across years and turns follow the opening", () => {
  for (const sign of [-1, 1]) {
    const nodes = line(), path = new GrowthPath(nodes, { ...active, branchBend: 0 }, 25);
    const field = { hasObstacles: false, sampleSky: (x, y, z) => z * sign > .2 ? 1 : .01 };
    let at = nodes[0].point;
    for (const i of [1, 2, 3]) at = plus(at, path.extend(i, at, field, i < 3 ? 1 : 2));
    assert.equal(path.states[2].event, "hold");
    assert.equal(path.states[3].event, "shade");
    assert.ok(sign * at[2] > .2);
  }
});

test("losing the leader releases the best viable daughter without moving its origin or spending the budget twice", () => {
  const nodes = line();
  const tip = { parent: 1, heading: [1, 0, 0], radius: .05, order: 1, budget: 4, length: 2, wood: .005,
    run: 1, key: 47, continuation: true, restUntil: 0, leader: true };
  const heir = { ...tip, parent: 2, leader: false, key: 49, heading: [0, 1, 0] };
  const dormant = { ...heir, parent: 3, key: 60, radius: .08, restUntil: 6 };
  const f = { tips: [dormant, heir, tip] };
  const at = i => i === 1 ? undefined : nodes[i].point;
  const loss = advanceLateral(f, nodes, 4, active, 4, sky, at);
  assert.equal(loss.promotedTo, 2);
  assert.equal(heir.leader, true);
  assert.equal(heir.budget, 8);
  assert.equal(heir.wood, .01);
  const next = advanceLateral(f, nodes, 5, active, 5, sky, at);
  assert.equal(next.node.parent, 2);
  assert.ok(next.node.point[1] > nodes[2].point[1] + .3);
});

test("new bearings retain the main fork budget and replay after neutral and juvenile runs", () => {
  const run = d => simulateCambiumTree(d, 71);
  const old = run(base), a = run(active);
  assert.equal(a.scaffold.establishedForks, old.scaffold.establishedForks);
  assert.notDeepEqual(a.skeleton.x, old.skeleton.x);
  // Bearings stay dormant until release, but seasonal support now grows
  // the juvenile stem. Only the radii may differ at this stage.
  const juvenile = d => run({ ...d, matureHeight: 5 }).skeleton;
  const { radius, ...path } = juvenile(active);
  const { radius: reserved, ...neutralPath } = juvenile(base);
  assert.deepEqual(path, neutralPath);
  assert.notDeepEqual(radius, reserved);
  assert.deepEqual(juvenile({ ...active, supportTaper: 0 }), juvenile({ ...base, supportTaper: 0 }));
  assert.deepEqual(juvenile(active), { radius, ...path });
  assert.deepEqual(run(active).skeleton, a.skeleton);
});
