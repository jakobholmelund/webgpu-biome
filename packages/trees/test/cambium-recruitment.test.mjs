import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna } from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const dna = {
  ...decodeCambiumDna(LEGACY_OAK_DNA),
  matureHeight: 18, matureYears: 30, scaffoldLeaderRise: .55, leaderReleaseHeight: 8,
  scaffoldPlanForks: 55, scaffoldPlanBoughs: 5, leaderSuccession: .8,
  secondaryBranching: .85, scaffoldSideBranching: .9, terminalFan: 1,
  growthMemory: 1, shootGapResponse: 1, lowerBoughRetention: 1, crownLayerDepth: .9,
};
const plan = (d, limit, seed = 114) => planScaffold(d, seed, 0, 0, 0, limit);
const length = (a, i, key) => Math.hypot(...a[i][key].map((v, k) => v - a[a[i].parent][key][k]));

test("bud competition reallocates complete laterals without moving main forks or spending growth slots", () => {
  for (const limit of [4600, 9600]) {
    const a = plan({ ...dna, shootGapResponse: 0 }, limit), b = plan(dna, limit);
    assert.equal(a.length, b.length);
    const hosts = new Set();
    for (let i = 1; i < b.length; i++) {
      const n = b[i];
      assert.equal(n.year, a[i].year);
      assert.equal(n.buds, a[i].buds);
      assert.equal(n.radius, a[i].radius);
      assert.ok(n.parent < i && b[n.parent].year <= n.year);
      if (!n.sideShoot) assert.deepEqual(n, a[i]);
      for (const key of ["point", "guide"]) assert.ok(Math.abs(length(a, i, key) - length(b, i, key)) < 1e-10);
      if (n.parent === a[i].parent) continue;
      assert.ok(n.sideShoot && !b[n.parent].sideShoot && !a[a[i].parent].sideShoot);
      assert.ok(b[n.parent].radius >= n.radius && !hosts.has(n.parent));
      assert.ok(b[n.parent].point[1] < a[a[i].parent].point[1]);
      hosts.add(n.parent);
    }
    assert.ok(hosts.size > 0);
    assert.deepEqual(plan(dna, limit), b);
  }
});

test("unreleased or inactive crowns keep their original assignment", () => {
  for (const change of [{ matureHeight: 5 }, { growthMemory: 0 }, { secondaryBranching: 0 }]) {
    const d = { ...dna, ...change };
    assert.deepEqual(plan(d, 4600), plan({ ...d, shootGapResponse: 0 }, 4600));
  }
});

test("retained lower families can start sooner and fork again on the same annual calendar", () => {
  const active = { ...dna, name: "Anonymous", supportTaper: .97 };
  for (const limit of [4600, 9600]) {
    const a = plan({ ...active, supportTaper: 0 }, limit), b = plan(active, limit);
    const costs = nodes => nodes.slice(1).map(({ radius, buds }, i) =>
      [radius, buds, ...["point", "guide"].map(k => length(nodes, i + 1, k).toFixed(8))]).sort();
    assert.deepEqual(costs(b), costs(a));
    assert.deepEqual(b.map(n => n.year), a.map(n => n.year));
    const previous = new Map(a.map(n => [n.point.join(), n]));
    const forks = nodes => {
      const kids = new Uint16Array(nodes.length), depth = new Uint16Array(nodes.length);
      for (const n of nodes.slice(1)) kids[n.parent]++;
      for (let i = nodes.length - 1; i > 0; i--) {
        if (kids[i] > 1) depth[i]++;
        const p = nodes[i].parent;
        depth[p] = Math.max(depth[p], depth[i]);
      }
      return new Map(nodes.map((n, i) => [n, depth[i]]));
    };
    const before = forks(a), after = forks(b);
    let early = 0;
    for (let i = 1; i < b.length; i++) {
      const n = b[i], p = b[n.parent];
      assert.ok(n.parent < i && p.year <= n.year);
      if (!n.sideShoot) assert.deepEqual(n, a[i]);
      if (!n.sideShoot || p.sideShoot) continue;
      const old = previous.get(n.point.join());
      if (!old || old.year <= n.year) continue;
      assert.ok(p.point[1] < active.matureHeight * .55);
      assert.equal(before.get(old), 1);
      assert.ok(after.get(n) >= 2);
      early++;
    }
    assert.ok(early > 0);
    assert.deepEqual(plan({ ...active, name: "Other" }, limit), b);
  }
});
