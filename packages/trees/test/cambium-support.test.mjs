import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES } from "../src/index.ts";
import { decodeCambiumDna as decode, encodeCambiumDna as encode, mutateCambiumDna, crossoverCambiumDna } from "../src/cambium/dna.ts";
import { simulateCambiumTree } from "../src/cambium/simulate.ts";
import { growSupportRings, SupportLoads } from "../src/cambium/support.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const original = LEGACY_OAK_DNA;
const base = { ...decode(original), matureHeight: 18, matureYears: 24, basalStems: 1, scaffoldPlanForks: 35,
  scaffoldPlanBoughs: 4, leaderReleaseHeight: 7, scaffoldSideBranching: .9, scaffoldLeaderRise: .5,
  forkAsymmetry: .87, leaderSuccession: .85, secondaryBranching: .86, axisTaper: .73,
  liveLaterals: .001, lateralClearance: 1, lateralLight: 1 };

test("support taper preserves older DNA, clamps and breeds only an active locus", () => {
  for (const s of [original, encode(base), encode({ ...base, lateralLight: 0 })]) assert.equal(encode(decode(s)), s);
  for (const supportTaper of [NaN, -1, 0, Infinity]) assert.equal(encode({ ...base, supportTaper }), encode(base));
  assert.equal(decode(encode({ ...base, supportTaper: 2 })).supportTaper, 1);
  const active = { ...base, supportTaper: .5 };
  assert.equal(decode(encode(active)).supportTaper, .5);
  assert.notEqual(mutateCambiumDna(active, 1, 71).supportTaper, .5);
  assert.ok([1, 2, 3, 4, 5].some(i => crossoverCambiumDna(base, active, i).supportTaper > 0));
});

function fork() {
  return {
    dna: { ...base, supportTaper: 1 },
    parent: [-1, 0, 1, 1, 2, 2], firstChild: [1, 2, 4, -1, -1, -1], nextSibling: [-1, -1, 3, -1, 5, -1],
    alive: [1, 1, 1, 1, 1, 1], order: [0, 1, 1, 2, 1, 2], radius: [1, .9, .85, .85, .8, .8],
    pipeArea: [10, 10, 5, 5, 4, 1], mass: [10, 10, 5, 5, 4, 1],
    px: [0, 0, 0, 0, 0, 0], pz: [0, 0, 0, 0, 0, 0], cmX: [0, 0, 0, 0, 0, 0], cmZ: [0, 0, 0, 0, 0, 0],
  };
}
function step(tree, rings = new Float64Array(6), year = 24) {
  const live = tree.alive.flatMap((a, i) => a === 1 ? [i] : []);
  growSupportRings(tree, live, live.length, tree.radius, rings, year);
  return rings;
}

test("equal reservations respond independently to descendant pipes, carried mass and lever", () => {
  const a = fork();
  const r = step(a);
  assert.equal(r[2], r[3]);
  assert.ok(r[1] > r[2] && r[2] > r[4] && r[4] > r[5]);
  for (const key of ["mass", "pipeArea", "cmZ"]) {
    const tree = fork();
    tree[key][3] += 3;
    if (key === "pipeArea") tree.pipeArea[1] += 3;
    const q = step(tree);
    assert.ok(q[3] > q[2] && q[3] > r[3], key);
    assert.ok(q.every((v, i) => v > 0 && v <= tree.radius[i]));
  }
});

test("growth retains old wood through pruning and reallocates subsequent rings", () => {
  const a = fork();
  const r = step(a, undefined, 12);
  const before = r.slice();
  a.alive[3] = 2;
  a.pipeArea[1] = 5;
  step(a, r, 13);
  assert.ok(r[2] > before[2]);
  assert.equal(r[3], before[3]);
  a.pipeArea[2] = 1;
  a.pipeArea[1] = 8;
  a.alive[4] = 0;
  a.mass[2] = 1;
  const retained = r[2];
  step(a, r, 14);
  assert.equal(r[2], retained);
});

test("annual support leaves the growth graph unchanged, resets pooled state and respects juvenile release", () => {
  function run(supportTaper, height = 18) {
    let prev;
    const g = simulateCambiumTree({ ...base, matureHeight: height, supportTaper }, 71, {
      onGrowthYear: f => {
        if (supportTaper && height === 18 && prev) for (const i of prev.installed) {
          if (i > 0 && f.alive[i] === 1) assert.ok(f.radius[i] >= prev.radius[i]);
        }
        prev = f;
      },
    });
    return { sk: g.skeleton, f: prev };
  }
  const a = run(0), b = run(1);
  for (const key of ["parent", "birthYear", "installed", "alive", "x", "y", "z"]) assert.deepEqual(a.f[key], b.f[key]);
  for (const key of ["x", "y", "z", "parent", "order"]) assert.deepEqual(a.sk[key], b.sk[key]);
  assert.equal(a.sk.radius[0], b.sk.radius[0]);
  assert.ok(b.f.radius.some((v, i) => v < .85 * a.f.radius[i]));
  for (let i = 1; i < b.sk.count; i++) assert.ok(b.sk.radius[i] > 0 && b.sk.radius[b.sk.parent[i]] >= b.sk.radius[i]);
  assert.deepEqual(a.sk, run(0).sk);
  assert.deepEqual(run(1, 5).sk, run(0, 5).sk);
});

test("new wood grows in rings under sustained load, even on a single unbranched axis", () => {
  function grow(mass, arm, pipe = 1, response = 1) {
    const tree = fork();
    tree.dna = { ...tree.dna, growthMemory: 1, thigmoThickening: response };
    tree.firstChild[1] = -1;
    tree.px[1] = arm;
    tree.pipeArea[0] = tree.pipeArea[1] = pipe * (tree.dna.tipRadiusMm / 1000) ** tree.dna.pipeExponent;
    const loads = new SupportLoads(6), rings = new Float64Array(6);
    const result = [];
    for (let year = 10; year <= 15; year++) {
      loads.mass[1] = mass;
      growSupportRings(tree, [0, 1], 2, tree.radius, rings, year, loads);
      result.push(rings[1]);
    }
    return result;
  }
  const light = grow(1, 1), heavy = grow(8, 1), long = grow(8, 5);
  assert.ok(light[0] > 0 && long[0] < .1 * fork().radius[1]);
  assert.ok(light.every((v, i) => v < heavy[i] && heavy[i] < long[i] && (!i || v > light[i - 1])));
  assert.ok(grow(1, 1, 5)[0] > light[0]);
  assert.deepEqual(grow(8, 1, 1, 0), grow(8, 5, 1, 0));
});

test("support uses living descendant mass and cancels opposing moments about a translated pivot", () => {
  const a = fork(), loads = new SupportLoads(6);
  a.px.fill(15);
  a.pz.fill(-8);
  a.px[4] += 2;
  a.px[5] -= 1;
  a.pz[2] += 1;
  loads.mass.set([0, 0, 1, 0, 1, 2]);
  loads.collect(a, [0, 1, 2, 3, 4, 5], 6);
  assert.equal(loads.mass[1], 4);
  assert.equal(loads.mx[1], 0);
  assert.equal(loads.mz[1], 1);
  a.alive[5] = 2;
  loads.mass.set([0, 0, 1, 0, 1, 2]);
  loads.collect(a, [0, 1, 2, 3, 4], 5);
  assert.equal(loads.mass[1], 2);
  assert.equal(loads.mx[1], 2);
  assert.equal(loads.mz[1], 1);
});

test("trunk and primary leader add wood under sustained load and keep it after losing the crown", () => {
  function grow(mass, arm) {
    const a = fork();
    a.order[1] = 0;
    a.firstChild[1] = 2;
    a.nextSibling[2] = -1;
    a.firstChild[2] = -1;
    a.dna = { ...a.dna, growthMemory: 1, thigmoThickening: 1 };
    a.pipeArea.fill((a.dna.tipRadiusMm / 1000) ** a.dna.pipeExponent);
    a.px[2] = arm;
    const loads = new SupportLoads(6), rings = new Float64Array(6);
    for (let year = 1; year <= 4; year++) {
      const prev = rings.slice();
      loads.mass.fill(0);
      loads.mass[2] = mass;
      growSupportRings(a, [0, 1, 2], 3, a.radius, rings, year, loads);
      for (let i = 0; i < 3; i++) assert.ok(rings[i] > prev[i] && rings[i] < a.radius[i]);
      assert.ok(rings[0] >= rings[1] && rings[1] >= rings[2]);
    }
    const last = rings.slice();
    loads.mass.fill(0);
    a.alive[2] = 2;
    growSupportRings(a, [0, 1], 2, a.radius, rings, 5, loads);
    assert.ok(rings[0] >= last[0] && rings[1] >= last[1]);
    return last;
  }
  const light = grow(1, 0), heavy = grow(12, 0), extended = grow(12, 4);
  for (let i = 0; i < 3; i++) assert.ok(light[i] < heavy[i] && heavy[i] < extended[i]);
});

test("seasonal bole growth works on both sides of leader release without changing the growth schedule", () => {
  for (const height of [5, 18]) {
    function run(supportTaper) {
      const frames = [];
      simulateCambiumTree({ ...base, name: "Anonymous", growthMemory: 1, matureHeight: height, supportTaper }, 86,
        { onGrowthYear: f => frames.push(f) });
      return frames;
    }
    const reserved = run(0), grown = run(.97);
    assert.equal(grown.length, reserved.length);
    assert.ok(grown[0].radius[0] > 0 && grown[0].radius[0] < reserved[0].radius[0]);
    assert.ok(grown.at(-1).radius[0] > grown[0].radius[0]);
    for (const [year, frame] of grown.entries()) {
      for (const k of ["parent", "birthYear", "installed", "alive", "x", "y", "z"]) assert.deepEqual(frame[k], reserved[year][k]);
      for (const i of frame.installed) {
        if (i < 0 || frame.alive[i] !== 1) continue;
        const p = frame.parent[i];
        if (p >= 0) assert.ok(frame.radius[p] >= frame.radius[i]);
        if (year && grown[year - 1].alive[i] === 1) assert.ok(frame.radius[i] >= grown[year - 1].radius[i]);
      }
    }
  }
});
