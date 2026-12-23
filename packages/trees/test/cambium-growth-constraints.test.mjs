import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna } from "../src/index.ts";
import { planScaffold, leaderMaturity } from "../src/cambium/scaffold.ts";
import { liveFamilies, advanceLateral } from "../src/cambium/laterals.ts";
import { simulateCambiumTree } from "../src/cambium/simulate.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const dna = {
  ...decodeCambiumDna(LEGACY_OAK_DNA),
  basalShootRate: 0, basalStems: 1, matureHeight: 21, matureYears: 36,
  scaffoldPlanForks: 77, scaffoldPlanBoughs: 5, scaffoldLeaderRise: .51,
  leaderReleaseHeight: 8, secondaryBranching: .86, terminalFan: 1,
  scaffoldSideBranching: .91, growthMemory: 1, fineBranching: 1, liveLaterals: .001,
};

test("leader response ramps up during release and leaves fully released trees at full strength", () => {
  const maturity = matureHeight => leaderMaturity({ ...dna, matureHeight });
  assert.equal(maturity(8), 0);
  assert.ok(maturity(8.1) > 0 && maturity(8.1) < .01);
  assert.equal(maturity(10), .5);
  assert.equal(maturity(12), 1);
  assert.equal(leaderMaturity({ ...dna, leaderReleaseHeight: 0 }), 1);
});

test("optional shoots scale with expanding crown area without cutting the primary fork plan", () => {
  for (const matureHeight of [7, 8, 9, 10, 11]) {
    const d = { ...dna, matureHeight };
    const plan = cap => planScaffold(d, 71, 0, 0, 0, cap);
    const a = plan(4600), b = plan(9600);
    const primary = ns => ns.filter(n => !n.sideShoot).map(n => [n.order, n.year, n.point]);
    assert.deepEqual(primary(a), primary(b));
    assert.ok(a.length < 4600 && b.length < 9600);
    // The planner checks space between complete shoot groups.
    assert.ok(a.length <= Math.max(primary(a).length, 4600 * 5 / 6 * (matureHeight / 12) ** 2) + 100);
  }
});

test("live lateral daughters share material without converting parallel paths into one long leader", () => {
  const field = { hasObstacles: false, sampleSky: () => 1 };
  for (const seed of [71, 83, 139]) {
    const nodes = planScaffold(dna, seed, 0, 0, 0);
    const family = liveFamilies(nodes, dna, seed).values().next().value;
    const path = new Map([[family.root, 0]]);
    const distance = n => Math.hypot(...n.point.map((x, i) => x - nodes[n.parent].point[i]));
    for (const i of family.slots) path.set(i, path.get(nodes[i].parent) + distance(nodes[i]));
    const limit = Math.max(...path.values());
    assert.ok(limit < family.length);
    path.clear();
    path.set(family.root, 0);
    let splits = 0, length = 0;
    for (const i of family.slots) {
      const e = advanceLateral(family, nodes, i, dna, nodes[i].year, field, j => nodes[j].point);
      if (!e.node) continue;
      const step = distance(e.node);
      length += step;
      nodes[i] = e.node;
      path.set(i, path.get(e.node.parent) + step);
      assert.ok(step > 0 && path.get(i) <= limit + 1e-8);
      if (e.action === "split") splits++;
    }
    assert.ok(length <= family.length + 1e-8 && splits >= 2);
  }
});

test("the planned scaffold and lateral growth replay after growing a sparser tree", () => {
  const run = d => {
    let last;
    const g = simulateCambiumTree(d, 711, { onGrowthYear: f => { last = f; } });
    assert.equal(last.installed.length, planScaffold(d, 711, 0, 0, 0).length);
    assert.ok(last.x.length <= 9600);
    assert.equal(g.scaffold.establishedForks, d.scaffoldPlanForks);
    return g.skeleton;
  };
  const first = run(dna);
  run({ ...dna, secondaryBranching: 0, fineBranching: 0, scaffoldPlanForks: 24 });
  assert.deepEqual(run(dna), first);
});

test("successive lateral forks use the original fan slots and flush years in solo and grove plans", () => {
  // Before distributing the fans, seed 71 had 26 side forks carrying
  // two medium daughters in each plan. Pin the slot and year budgets.
  for (const [capacity, count, calendar] of [[4600, 3843, 2845118670], [9600, 8019, 1938490287]]) {
    const nodes = planScaffold(dna, 71, 0, 0, 0, capacity);
    const daughters = new Uint8Array(count);
    let years = 0;
    assert.equal(nodes.length, count);
    for (let i = 1; i < count; i++) {
      const { parent, year, radius, point } = nodes[i];
      assert.ok(parent >= 0 && parent < i && year >= nodes[parent].year);
      assert.ok(point.every(Number.isFinite) && radius > 0);
      years = (Math.imul(years, 31) + year) >>> 0;
      if (radius > 0.00125 * dna.matureHeight) daughters[parent]++;
    }
    assert.equal(years, calendar);
    assert.ok(nodes.filter((n, i) => n.sideShoot && daughters[i] >= 2).length > 2 * 26);
  }
});
