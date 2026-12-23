import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna } from "../src/index.ts";
import { AnnualShoots } from "../src/cambium/annualShoots.ts";
import { carriedLength } from "../src/cambium/support.ts";
import { CrownSpace } from "../src/cambium/crownSpace.ts";
import { separation, WoodIndex } from "../src/cambium/clearance.ts";
import { simulateCambiumTree } from "../src/cambium/simulate.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const dna = {
  ...decodeCambiumDna(LEGACY_OAK_DNA),
  name: "Anonymous", basalShootRate: 0, basalStems: 1, matureHeight: 18, matureYears: 30,
  scaffoldPlanForks: 77, scaffoldPlanBoughs: 5, scaffoldLeaderRise: .51,
  leaderReleaseHeight: 8, secondaryBranching: .86, terminalFan: 1,
  scaffoldSideBranching: .91, growthMemory: 1, liveLaterals: .001,
  supportTaper: .97, shootGapResponse: 1, crownRecruitment: 0,
};
const run = (fineBranching, overrides = {}) => simulateCambiumTree(
  { ...dna, fineBranching, ...overrides }, 711, { computeShadows: false },
);

test("a competing crown saves room for a third flush without changing established axes", () => {
  const base = run(0);
  const start = base.skeleton.count;
  for (const fraction of [.5, 1]) {
    const tree = run(fraction), s = tree.skeleton;
    assert.equal(tree.scaffold.establishedForks, base.scaffold.establishedForks);
    assert.ok(s.count - start <= Math.round(9000 * fraction));
    for (const key of ["parent", "x", "y", "z", "order"]) {
      assert.deepEqual(s[key].slice(0, start), base.skeleton[key]);
    }
    const depth = new Uint8Array(s.count), children = new Uint8Array(s.count);
    for (let i = start; i < s.count; i++) {
      const p = s.parent[i];
      assert.ok(p >= 0 && p < i && tree.nodeState[p] === 1);
      assert.ok(s.radius[i] > 0 && s.radius[i] <= s.radius[p]);
      depth[i] = 1 + depth[p];
      assert.ok(depth[i] <= dna.matureYears);
      children[p]++;
    }
    assert.ok(depth.some(d => d > 3));
    assert.ok(children.every((n, i) => i < start || n <= 2));
    const twice = children.filter((n, i) => n === 2 && depth[i] === 2 && children[s.parent[i]] === 2);
    assert.ok(twice.length > 10);
  }
});

test("terminal allocation is deterministic and independent of the species label", () => {
  const a = run(1).skeleton;
  run(.25, { shootGapResponse: 0 });
  assert.deepEqual(run(1, { name: "Unrelated" }).skeleton, a);
});

test("lower branching loss carries more daughters into later generations on the same allowance", () => {
  function distribution(branchingLoss) {
    const start = run(0, { branchingLoss }).skeleton.count;
    const s = run(1, { branchingLoss }).skeleton;
    const depth = new Uint8Array(s.count);
    const children = new Uint8Array(s.count);
    const counts = new Uint32Array(dna.matureYears + 1);
    assert.equal(s.count - start, 9000);
    for (let i = start; i < s.count; i++) {
      const parent = s.parent[i];
      depth[i] = depth[parent] + 1;
      assert.ok(depth[i] <= dna.matureYears);
      counts[depth[i]]++;
      children[parent]++;
    }
    const stalled = children.filter((k, i) => depth[i] === 1 && k === 0).length;
    return { first: counts[1], last: counts[3], stalled: stalled / counts[1] };
  }

  const retained = distribution(.02);
  const lost = distribution(.9);
  assert.ok(retained.first < lost.first);
  assert.ok(retained.last > lost.last);
  assert.ok(retained.stalled < lost.stalled);
});

test("most established lower outer families can afford a two-way fork within the same cap", () => {
  const traits = { lowerBoughRetention: 1, apicalDominance: .4, branchingLoss: .16, tipRadiusMm: 3.4 };
  const start = run(0, traits).skeleton.count;
  const s = run(1, traits).skeleton;
  assert.equal(s.count - start, 9000);
  let height = 0, radius = 0;
  for (let i = 0; i < start; i++) {
    height = Math.max(height, s.y[i]);
    radius = Math.max(radius, Math.hypot(s.x[i], s.z[i]));
  }
  const children = new Uint8Array(s.count);
  for (let i = start; i < s.count; i++) children[s.parent[i]]++;
  const sites = new Set(), forked = new Set();
  for (let i = start; i < s.count; i++) {
    const p = s.parent[i];
    if (p >= start || s.y[p] >= .55 * height || Math.hypot(s.x[p], s.z[p]) < .6 * radius) continue;
    sites.add(p);
    if (children[i] === 2) forked.add(p);
  }
  assert.ok(sites.size > 100);
  assert.ok(forked.size > sites.size / 2);
  // Run an unrelated tree between replays to expose stale shared scratch.
  run(.5, { lowerBoughRetention: 0 });
  assert.deepEqual(run(1, { ...traits, name: "Other" }).skeleton, s);
});

test("established axes can feed successive intermediate forks inside the same shoot budget", () => {
  const traits = { lowerBoughRetention: 1, apicalDominance: .4, branchingLoss: .16, tipRadiusMm: 3.4 };
  const old = run(0, traits).skeleton;
  const s = run(1, traits).skeleton;
  assert.equal(s.count - old.count, 9000);
  const kids = new Uint8Array(s.count), prior = new Uint8Array(old.count);
  for (let i = 1; i < old.count; i++) prior[old.parent[i]]++;
  for (let i = old.count; i < s.count; i++) {
    const p = s.parent[i];
    assert.ok(s.radius[i] > 0 && s.radius[i] <= s.radius[p]);
    kids[p]++;
  }
  const budLimit = 10 * Math.max(.0018, traits.tipRadiusMm * .00042);
  let repeated = 0;
  for (let i = old.count; i < s.count; i++) {
    const stem = s.parent[i];
    if (stem >= old.count || old.radius[stem] <= budLimit || prior[stem] !== 1) continue;
    assert.equal(kids[stem], 1);
    if (s.radius[i] > budLimit && kids[i] === 2) repeated++;
  }
  assert.ok(repeated > 10, String(repeated));

  // A substantial fork has to be on the new side axis itself. Both
  // daughters must be thick and support their own two-way forks.
  const substantial = new Uint8Array(s.count);
  const threshold = .00125 * dna.matureHeight;
  for (let i = old.count; i < s.count; i++) {
    if (s.radius[i] >= threshold && kids[i] === 2) substantial[s.parent[i]]++;
  }
  let nested = 0;
  for (let i = old.count; i < s.count; i++) {
    if (s.parent[i] < old.count && prior[s.parent[i]] === 1 && substantial[i] === 2) nested++;
  }
  assert.ok(nested > 10, String(nested));

  // A tip can land in a clear patch after crossing an unrelated limb.
  // Test the entire centreline against the core of the original wood.
  const wood = new WoodIndex(.35);
  const point = i => [s.x[i], s.y[i], s.z[i]];
  for (let i = 1; i < old.count; i++) {
    if (old.radius[i] < budLimit) continue;
    const p = s.parent[i], r = .75 * old.radius[i];
    wood.add({ a: point(p), b: point(i), r0: r, r1: r, tree: old, from: p, to: i });
  }
  for (let i = old.count; i < s.count; i++) {
    const p = s.parent[i], q = s.parent[p], a = point(p), b = point(i);
    for (const edge of wood.near(a, b, 0)) {
      if ([p, q, s.parent[q]].some(k => k === edge.from || k === edge.to)) continue;
      assert.ok(separation(a, b, 0, 0, edge) >= 0, `shoot ${i} crosses limb ${edge.to}`);
    }
  }

  // A previously active family's support must not leak through the
  // extraction scratch into an unrelated tree.
  const inactive = run(1, { ...traits, supportTaper: 0 }).skeleton;
  run(.5, traits);
  assert.deepEqual(run(1, { ...traits, supportTaper: 0 }).skeleton, inactive);
});

test("an annual lateral establishes before its daughters and deposits rings only under load", () => {
  const tree = {
    count: 3, seed: 17, origin: [0, 0, 0], px: [0, 1, 2], py: [2, 2, 2], pz: [0, 0, 0],
    parent: [-1, 0, 1], firstChild: [1, 2, -1], nextSibling: [-1, -1, -1],
    birthYear: [0, 1, 1], alive: [1, 1, 1], order: [0, 1, 1], az: [0, 1, 2], sky: [1, 1, 1],
  };
  const rings = new Float64Array([.15, .08, .04]);
  const grid = { hasObstacles: false, sampleSky: () => 1 };
  const shoots = new AnnualShoots({ ...dna, forkAsymmetry: .87, apicalDominance: .4 }, 1, 20);
  const grow = year => shoots.grow(tree, rings, year, grid, () => [0, 0, 1]);
  grow(1);
  assert.equal(shoots.families.size, 0);
  grow(2);
  const f = shoots.families.get(1);
  const tip = dna.tipRadiusMm / 1000;
  assert.deepEqual(f.map(s => s.born), [2]);
  assert.equal(f[0].radius, tip);
  grow(3);
  assert.deepEqual(f.map(s => s.born), [2, 3, 3]);
  assert.ok(f[0].radius > tip);
  assert.equal(f[1].radius, tip);
  assert.equal(f[2].radius, tip);
  for (let year = 4; year <= 12; year++) {
    const previous = f.map(s => s.radius);
    grow(year);
    if (year === 4) assert.equal(f.length, 7);
    assert.ok(f.length <= 7 + Math.floor(7 * year / dna.matureYears));
    for (const [i, s] of f.entries()) {
      assert.ok(s.radius >= (previous[i] ?? tip));
      assert.ok(s.radius <= (i ? f[s.parent].radius : rings[1]));
      if (i) assert.equal(s.born, f[s.parent].born + 1);
      if (!s.load) assert.equal(s.radius, tip);
    }
  }
  assert.ok(f[1].radius > tip && f[2].radius > tip);
  assert.notEqual(f[1].radius, f[2].radius);
  tree.alive[1] = 0;
  grow(13);
  assert.equal(shoots.families.size, 0);
});

test("a continuing tip spends existing slots only in available light and space", () => {
  const tree = {
    count: 3, seed: 17, origin: [0, 0, 0], px: [0, 1, 2], py: [7, 7, 7], pz: [0, 0, 0],
    parent: [-1, 0, 1], firstChild: [1, 2, -1], nextSibling: [-1, -1, -1],
    birthYear: [0, 1, 1], alive: [1, 1, 1], order: [0, 1, 1], az: [0, 1, 2], sky: [1, 1, 1],
  };
  const rings = new Float64Array([.15, .08, .04]);
  const traits = { ...dna, matureYears: 12, lateralExtension: 1, branchingLoss: 0, forkAsymmetry: .87,
    apicalDominance: .4, shadeTolerance: .25, tipRadiusMm: 3.4 };
  function grow(dark) {
    const model = new AnnualShoots(traits, 1, 85);
    for (let year = 1; year <= 12; year++) {
      const grid = { hasObstacles: false, sampleSky: () => dark && year > 4 ? 0 : 1 };
      model.grow(tree, rings, year, grid, () => [0, 0, 1]);
    }
    return model.families.get(1);
  }
  const lit = grow(false), shaded = grow(true);
  assert.equal(shaded.length, 7);
  assert.ok(shaded[1].radius > shaded[2].radius && shaded[2].radius > traits.tipRadiusMm / 1000);
  assert.ok(shaded.slice(3).every(s => s.radius === traits.tipRadiusMm / 1000));
  assert.ok(lit.some(s => s.depth >= 6));
  assert.ok(lit.length <= 85);
  for (const s of lit.filter(s => s.depth > 3)) {
    assert.ok(lit[s.parent].depth >= 3);
    assert.equal(s.born, lit[s.parent].born + 1);
  }
  const field = new CrownSpace(traits, tree.origin, true);
  const pos = [1, 7, 0], dir = [0, 0, 1], opposite = [0, 0, -1];
  const open = field.roomAhead(pos, dir, 1);
  for (const z of [1, 2.5]) field.claim(1, 7, z);
  assert.ok(field.roomAhead(pos, dir, 1) < open);
  assert.ok(field.roomAhead(pos, dir, 1) < field.roomAhead(pos, opposite, 1));
});

test("a family in open air grows no longer than its founding shoot can carry", () => {
  const tree = {
    count: 3, seed: 17, origin: [0, 0, 0], px: [0, 1, 2], py: [7, 7, 7], pz: [0, 0, 0],
    parent: [-1, 0, 1], firstChild: [1, 2, -1], nextSibling: [-1, -1, -1],
    birthYear: [0, 1, 1], alive: [1, 1, 1], order: [0, 1, 1], az: [0, 1, 2], sky: [1, 1, 1],
  };
  const traits = { ...dna, matureYears: 40, lateralExtension: 1, branchingLoss: 0, forkAsymmetry: .87, tipRadiusMm: 3.4 };
  const grid = { hasObstacles: false, sampleSky: () => 1 };
  let continued = 0;
  for (tree.seed = 1; tree.seed <= 8; tree.seed++) {
    const model = new AnnualShoots(traits, 1, 300);
    for (let year = 1; year <= 40; year++) model.grow(tree, new Float64Array([.15, .08, .04]), year, grid, () => [0, 0, 1]);
    for (const family of model.families.values()) {
      const travel = [];
      family.forEach((s, j) => {
        travel[j] = (s.parent < 0 ? 0 : travel[s.parent]) + s.length;
        assert.ok(Math.abs(s.travel - travel[j]) < 1e-9);
        if (s.depth <= 3) return;
        continued++;
        // Wood only thickens, so what fitted in its year still fits at the end.
        assert.ok(s.travel <= carriedLength(family[0].radius), `${s.travel.toFixed(1)} m on ${(2000 * family[0].radius).toFixed(0)} mm`);
      });
    }
  }
  assert.ok(continued > 20, `${continued} shoots grew on past the founding forks`);
  assert.ok(carriedLength(.005) < 2 && carriedLength(.05) > 8);
});

test("a smaller lateral can outbid a viable leader, fork and pass growth on to its own lateral", () => {
  const tree = {
    count: 3, seed: 19, origin: [0, 0, 0], px: [0, 0, 0], py: [6, 7, 8], pz: [0, 0, 0],
    parent: [-1, 0, 1], firstChild: [1, 2, -1], nextSibling: [-1, -1, -1],
    birthYear: [0, 1, 1], alive: [1, 1, 1], order: [0, 1, 1], az: [0, 1, 2], sky: [1, 1, 1],
  };
  const rings = new Float64Array([.15, .08, .04]);
  const traits = { ...dna, matureYears: 12, lateralExtension: 1, lateralLight: 1,
    branchingLoss: 0, apicalDominance: 0, shadeTolerance: .5, tipRadiusMm: 3.4 };
  // Both tips are viable and seek parallel paths. Give the side tip
  // a brighter opening, then reverse the light with the same seed.
  function replay(light, reverse = false, spread = false, slots = 100) {
    const model = new AnnualShoots(traits, 1, slots);
    const shoot = (parent, depth, x, dominant) => ({
      parent, depth, born: depth + 1, offset: [x, 0, depth * .2], heading: [0, 0, 1],
      length: .2, az: 0, light: 1, load: 0, dominant, vigour: dominant ? 1 : .75,
      radius: depth === 3 ? .0034 : .029,
    });
    const tips = [shoot(1, 3, -1, true), shoot(1, 3, 1, false)];
    if (spread === "inward") {
      tips[0].heading = [1, 0, 0];
      tips[1].heading = [-1, 0, 0];
    } else if (spread) tips[1].heading = [0, 0, -1];
    if (reverse) tips.reverse();
    const f = [shoot(-1, 1, 0, false), shoot(0, 2, 0, true), ...tips];
    model.families.set(1, f);
    const grid = { hasObstacles: false, sampleSky: (x, y, z) => x > 0 ? (typeof light === "function" ? light(z) : light) : .6 };
    model.grow(tree, rings, 5, grid, (x, y, z) => [x, y, z]);
    if (spread) return f;
    assert.equal(f.length, 6);
    assert.equal(f[4].parent, f[5].parent);
    assert.equal(f[f[4].parent].dominant, light < .6);
    assert.ok(f[f[4].parent].radius > .0034);
    return { f, model };
  }
  replay(.2);
  replay(1, true);
  const { f, model } = replay(1);
  const side = f[5];
  assert.equal(side.dominant, false);
  side.offset[0] = 2;
  const grid = { hasObstacles: false, sampleSky: x => x > 1.5 ? 1 : .2 };
  model.grow(tree, rings, 6, grid, () => [0, 0, 1]);
  assert.equal(f.filter(s => s.parent === 5).length, 2);
  assert.equal(f.filter(s => s.parent === 4).length, 0);

  // Opposite, well-lit openings sustain both siblings. A marginally lit
  // second path is viable on its own but cannot justify dividing supply.
  for (tree.seed = 1; tree.seed <= 12; tree.seed++) {
    for (const reverse of [true, false]) {
      const branches = replay(1, reverse, true);
      assert.equal(branches.length, 8);
      for (const i of [2, 3]) {
        assert.equal(branches.filter(s => s.parent === i).length, 2);
        assert.ok(branches[i].radius > .0034);
      }
      // A bright destination can leave a divided run in shade.
      const lateral = branches.slice(4).find(s => s.dominant && !branches[s.parent].dominant);
      const shaded = replay(z => Math.abs(z - lateral.offset[2]) < 1e-6 ? .07 : 1, reverse, true);
      assert.equal(shaded.length, 6);
      // Opposite headings aimed at each other compete for the same gap.
      const inward = replay(1, reverse, "inward");
      assert.equal(inward.length, 6);
      assert.equal(inward[4].parent, inward[5].parent);
      const dim = replay(.07, reverse, true);
      assert.equal(dim.length, 6);
      assert.ok(dim[dim[4].parent].dominant);
      // Only two slots released this season. Preserve both continuations.
      const limited = replay(1, reverse, true, 20);
      assert.equal(limited.length, 6);
      assert.deepEqual(limited.slice(4).map(s => s.parent).sort(), [2, 3]);
      assert.ok(limited.slice(4).every(s => s.dominant));
    }
  }
});

test("a removed straight junction stays on its own run and never steals another family", () => {
  const model = new AnnualShoots(dna, 1, 100);
  const tree = {
    px: [0, .4, .6, .7, .8, .95], py: [0, 0, 0, 0, 0, 0], pz: [0, 0, 0, 0, 0, 0],
    parent: [-1, 0, 1, 2, 2, 4], alive: [1, 1, 1, 0, 1, 1],
    firstChild: [1, 2, 3, -1, 5, -1], nextSibling: [-1, -1, -1, 4, -1, -1],
  };
  const remap = Int32Array.of(0, 1, -1, -1, -1, 2);
  const site = (reach, available = () => true) => model.attachment(tree, remap, 2, reach, available);
  assert.equal(site(.5), 1);
  assert.equal(site(.1), -1);
  assert.equal(site(.5, i => i !== 1), 2);
  model.families.set(1, []);
  assert.equal(site(.5), 2);
  model.families.set(5, []);
  assert.equal(site(.5), -1);
  tree.alive[2] = 0;
  assert.equal(site(1), -1);
});

test("last season's two successful paths get another turn before a family takes a second opening", () => {
  const tree = {
    count: 5, seed: 4, origin: [0, 0, 0], px: [0, -2, 2, -2, 2], py: [0, 6, 6, 7, 7], pz: [0, 0, 0, 0, 0],
    parent: [-1, 0, 0, 1, 2], firstChild: [1, 3, 4, -1, -1], nextSibling: [-1, 2, -1, -1, -1],
    birthYear: [0, 1, 1, 2, 2], alive: [1, 1, 1, 1, 1], order: [0, 1, 1, 1, 1],
    az: [0, 1, 2, 1, 2], sky: [1, 1, 1, 1, 1],
  };
  const shoot = (parent, depth, x, shared = false) => ({
    parent, depth, born: depth, offset: [x, 0, depth * .2], heading: [0, 0, 1],
    length: .2, az: 0, light: 1, load: 0, dominant: true, vigour: 1, shared, radius: .01,
  });
  const traits = { ...dna, matureYears: 5, lateralExtension: 1, lateralLight: 1, branchingLoss: 0, apicalDominance: 0 };
  const grow = shared => {
    // Four existing extensions plus four free slots, enough for two forks.
    const model = new AnnualShoots(traits, 1, 22);
    const paths = [1, 2].map(i => {
      const f = [shoot(-1, 1, 0), shoot(0, 2, 0), shoot(1, 3, -.5, shared), shoot(1, 3, .5, shared),
        shoot(2, 4, -.5), shoot(3, 4, .5)];
      if (i === 2) for (const s of f) s.light = .25;
      model.families.set(i, f);
      return f;
    });
    model.grow(tree, Float64Array.of(.1, .05, .05), 5, { hasObstacles: false, sampleSky: () => 1 },
      (x, y, z) => [x, y, z]);
    return paths.map(f => f.slice(6).map(s => s.parent));
  };
  assert.deepEqual(grow(false), [[5, 5], [5, 5]]);
  assert.deepEqual(grow(true), [[5, 5, 4, 4], []]);
});

test("new shoots reserve space for one another through final load sizing", () => {
  const start = run(0).skeleton.count;
  const s = run(1).skeleton, wood = new WoodIndex(.02 * dna.matureHeight);
  const point = i => [s.x[i], s.y[i], s.z[i]];
  const ancestors = i => [i, s.parent[i], s.parent[s.parent[i]]];
  // Exclude the shared collar. Compare the inner 75% of each finished
  // taper so a small amount of bark contact does not count as a crossing.
  for (let i = start; i < s.count; i++) {
    const p = s.parent[i], a = point(p), b = point(i);
    const r1 = .75 * s.radius[i], r0 = Math.min(.75 * s.radius[p], 1.25 * r1);
    const family = ancestors(p);
    for (const edge of wood.near(a, b, r0)) {
      if (ancestors(edge.from).some(j => j >= 0 && family.includes(j))) continue;
      assert.ok(separation(a, b, r0, r1, edge) >= 0, `shoot ${i} crosses shoot ${edge.to}`);
    }
    wood.add({ a, b, r0, r1, from: p, to: i, tree: s });
  }
});

test("only lit peripheral supports can found a smaller family below the ordinary radius threshold", () => {
  const traits = { ...dna, tipRadiusMm: 3.4, lateralExtension: 1, branchingLoss: 0 };
  const edge = 0.91 / new CrownSpace(traits, [0, 0, 0]).extent(1, 0, 0);
  const grow = ({ x = edge, sky = 1, radius = .016, slots = 38, shift = 0 } = {}) => {
    const tree = {
      count: 3, seed: 17, origin: [shift, 0, 0], px: [shift, shift + x, shift + x + 1],
      py: [6, 6, 6], pz: [0, 0, 0], parent: [-1, 0, 1], firstChild: [1, 2, -1],
      nextSibling: [-1, -1, -1], birthYear: [0, 1, 1], alive: [1, 1, 1],
      order: [0, 1, 1], az: [0, 1, 2], sky: [1, sky, 1],
    };
    const rings = new Float64Array([.15, radius, .004]);
    const model = new AnnualShoots(traits, 1, slots);
    const advance = year => model.grow(tree, rings, year, { hasObstacles: false, sampleSky: () => 1 }, () => [-1, 0, 0]);
    advance(2);
    return { model, tree, advance, family: model.families.get(1) };
  };
  assert.equal(grow({ x: 1 }).family, undefined);
  assert.equal(grow({ sky: .1 }).family, undefined);
  assert.equal(grow({ radius: .005 }).family, undefined);
  assert.equal(grow({ slots: 20 }).family, undefined);
  const { model, tree, advance, family } = grow();
  assert.equal(family.length, 1);
  assert.equal(family[0].length, grow({ shift: 100 }).family[0].length);
  assert.ok(family[0].length < grow({ radius: .024 }).family[0].length);
  assert.equal(family[0].radius, traits.tipRadiusMm / 1000);
  advance(3);
  assert.equal(family.length, 3);
  assert.ok(family[0].radius > family[1].radius);
  advance(4);
  assert.equal(family.length, 7);
  for (let year = 5; year <= traits.matureYears; year++) {
    advance(year);
    assert.ok(family.length <= 7 + 2 + Math.floor(14 * year / traits.matureYears));
  }
  assert.ok(family.some(s => s.depth > 3));
  tree.alive[1] = 0;
  advance(traits.matureYears + 1);
  assert.equal(model.families.size, 0);
});

function stalledBud(edge = 0, slots = 100, supportTaper = dna.supportTaper) {
  const traits = { ...dna, supportTaper, matureYears: 12, internodeLen: .4, lateralExtension: 1,
    branchingLoss: 0, apicalDominance: 0, shadeTolerance: .25, tipRadiusMm: 3.4 };
  const origin = [0, 0, 0];
  const x = edge / new CrownSpace(traits, origin).extent(1, 0, 0);
  const tree = {
    count: 3, seed: 17, origin, px: [0, x, x], py: [5, 6, 7], pz: [0, 0, 0],
    parent: [-1, 0, 1], firstChild: [1, 2, -1], nextSibling: [-1, -1, -1],
    birthYear: [0, 1, 1], alive: [1, 1, 1], order: [0, 1, 1], az: [0, 1, 2], sky: [1, 1, 1],
  };
  const model = new AnnualShoots(traits, 1, slots);
  const family = [1, 2, 3].map(depth => ({
    parent: depth - 2, depth, born: depth + 1, offset: [0, 0, .2 * depth], heading: [0, 0, 1],
    length: .2, az: 0, light: 1, load: 0, dominant: true, vigour: 1, radius: depth === 3 ? .0034 : .03,
  }));
  model.families.set(1, family);
  const grow = (year, sampleSky, cone = () => [0, 0, 1]) => model.grow(tree,
    Float64Array.of(.15, .08, .04), year, { hasObstacles: false, sampleSky }, cone);
  return { family, grow };
}

test("a tip turns along the shoulder when its outward path leaves the crown", () => {
  const { family, grow } = stalledBud(1.04);
  grow(5, () => 1, () => [.8, 0, .6]);
  const next = family[3];
  assert.ok(next.length > .8);
  assert.ok(next.heading[2] > .98 && Math.abs(next.heading[0]) < .1);
  assert.equal(next.parent, 2);
});

test("a short lit run can succeed without spending an extra growth season", () => {
  const full = stalledBud(), short = stalledBud();
  full.grow(5, () => 1);
  short.grow(5, (_x, _y, z) => z <= 1.18 ? 1 : 0);
  const step = short.family[3];
  assert.ok(step.length < full.family[3].length && step.length > 0);
  assert.ok(step.offset[2] <= 1.18);
  assert.equal(step.born, 5);
  assert.equal(step.parent, 2);
});

test("a failed bid has one more season, without duplicating a successful fork or charging a failed attempt", () => {
  const dark = () => 0, sun = () => 1;
  const { family, grow } = stalledBud();
  grow(5, dark);
  assert.equal(family.length, 3);
  grow(6, sun);
  assert.equal(family.length, 5);
  assert.equal(family[3].born, 6);
  grow(7, sun);
  assert.equal(family.filter(q => q.parent === 2).length, 2);
  const expired = stalledBud();
  expired.grow(5, dark);
  expired.grow(6, dark);
  expired.grow(7, sun);
  assert.equal(expired.family.length, 3);
});

test("an incomplete founding fork releases only unused slots after its third season", () => {
  // Seven founding slots and seven more released over twelve seasons.
  const { family, grow } = stalledBud(0, 20);
  family.length = 1;
  grow(3, () => 1);
  assert.equal(family.length, 3);
  let samples = 0;
  grow(4, () => ++samples === 1 ? 0 : 1);
  assert.equal(family.length, 6);
  assert.ok(family.every(s => s.depth <= 3));
  grow(5, () => 1);
  // Two ordinary extensions and the unused fourth daughter's slot.
  assert.equal(family.filter(s => s.depth === 4).length, 3);
  for (let year = 6; year <= 12; year++) {
    grow(year, () => 1);
    assert.ok(family.length <= 7 + Math.floor(7 * year / 12));
  }
});

test("a funded extension that loses the last slot can resume when its sibling is shaded", () => {
  const { family, grow } = stalledBud(0, 20);
  family.push({ ...family[2], offset: [1, 0, .6] });
  for (const parent of [2, 3]) {
    family.push({ ...family[parent], depth: 4, born: 5, parent, offset: [parent === 2 ? -1 : 1, 0, .8] });
  }
  // Seven extension slots over twelve years. Two are already in use,
  // leaving just one new shoot in each of seasons six and seven.
  grow(6, () => 1);
  assert.equal(family.length, 7);
  const deferred = family[6].parent === 4 ? 5 : 4;
  const side = family[deferred].offset[0];
  assert.equal(family[deferred].radius, .0034);
  grow(7, x => x * side > 0 ? 1 : 0);
  assert.equal(family.length, 8);
  assert.equal(family[7].parent, deferred);
  assert.equal(family[7].born, 7);
  assert.ok(family[deferred].radius > .0034);
});

test("loaded wood adds a wider ring under support taper while unloaded tips stay at bud size", () => {
  function advance(supportTaper) {
    const { family, grow } = stalledBud(0, 20, supportTaper);
    for (const s of family) s.radius = .0034;
    grow(5, () => 1);
    return family;
  }
  const neutral = advance(0), supported = advance(1);
  assert.deepEqual(supported.map(s => s.parent), neutral.map(s => s.parent));
  assert.ok(supported[0].radius > neutral[0].radius);
  for (const s of supported) {
    if (!s.load) assert.equal(s.radius, .0034);
    if (s.parent >= 0) assert.ok(s.radius <= supported[s.parent].radius);
  }
});

test("later upper sites can establish without adding slots or bypassing shade", () => {
  const traits = { ...dna, tipRadiusMm: 3.4, lateralExtension: 1, roofFlattening: .5, matureYears: 10 };
  const space = new CrownSpace(traits, [0, 0, 0]);
  const rim = .94 / space.extent(1, 0, 0);
  // The high bud is within the rounded crown, below the usual rim threshold.
  assert.ok(space.extent(0, 16, 0) > .68 && space.extent(0, 16, 0) < .9);
  function grow(shift, light) {
    const tree = {
      count: 9, seed: 17, origin: [0, shift, 0], px: [0, rim, -rim, 0, 0, rim, -rim, 0, 0],
      py: [0, 5, 5, 5, 16, 6, 6, 6, 17].map(y => y + shift), pz: [0, 0, 0, rim, 0, 0, 0, rim, 0],
      parent: [-1, 0, 0, 0, 0, 1, 2, 3, 4], firstChild: [1, 5, 6, 7, 8, -1, -1, -1, -1],
      nextSibling: [-1, 2, 3, 4, -1, -1, -1, -1, -1], birthYear: [0, 1, 1, 1, 2, 1, 1, 1, 2],
      alive: new Uint8Array(9).fill(1), order: new Uint8Array(9).fill(1), az: new Float64Array(9),
      sky: [1, 1, 1, 1, light, 1, 1, 1, 1],
    };
    // The allowance supports three peripheral families, with three
    // equally eligible lower sites already present in season two.
    const model = new AnnualShoots(traits, 1, 110);
    const rings = new Float64Array(9).fill(.016);
    const advance = year => model.grow(tree, rings, year, { hasObstacles: false, sampleSky: () => 1 }, () => [0, 0, 1]);
    advance(2);
    assert.equal(model.families.size, 2);
    assert.ok(!model.families.has(4));
    advance(3);
    assert.equal(model.families.has(4), light === 1);
    if (!light) assert.equal(model.families.size, 2);
    for (let year = 4; year <= traits.matureYears; year++) advance(year);
    // Unclaimed reservations return to the lower sites.
    assert.equal(model.families.size, 3);
    assert.ok([...model.families.values()].flat().length <= 110);
    return [...model.families.keys()];
  }
  assert.deepEqual(grow(0, 1), grow(100, 1));
  assert.ok(!grow(0, 0).includes(4));
});
