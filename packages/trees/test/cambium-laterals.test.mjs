import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree } from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const sp = { ...ALL_SPECIES.find(s => s.name === "Oak"), dna: LEGACY_OAK_DNA };
const base = { ...decode(sp.dna), matureHeight: 18, basalStems: 1, scaffoldPlanForks: 77, scaffoldPlanBoughs: 5,
  leaderReleaseHeight: 7, scaffoldSweep: .7, scaffoldLeaderRise: .65, scaffoldSideBranching: .83, lowerBoughRetention: .92,
  leaderSuccession: .86, forkAsymmetry: .87, junctionResponse: .83, lateGirth: .9,
  branchBend: .8, fineBend: .8, stemDiameterRatio: .075, terminalFan: .7 };
const extra = { secondaryBranching: .9, axisTaper: .72 };
const plan = (seed, controls) => planScaffold({ ...base, ...controls }, seed, 0, 0, 0);

test("secondary branching and taper round trip independently, including the previous succession code", () => {
  for (const original of [sp.dna, encode(base)]) {
    const d = decode(original);
    assert.equal(encode(d), original);
    for (const [key,value] of Object.entries(extra)) {
      assert.equal(d[key], 0);
      assert.equal(encode({ ...d, [key]: NaN }), original);
      const code = encode({ ...d, [key]: value });
      assert.equal(decode(code)[key], value);
      assert.equal(encode(decode(code)), code);
      assert.equal(decode(encode({ ...d, [key]: 2 }))[key], 1);
    }
  }
});

test("distal taper preserves the scaffold shape, stem and first daughters", () => {
  const a = plan(18, { ...extra, axisTaper: 0 }), b = plan(18, extra);
  assert.equal(a.length, b.length);
  let reduced = 0;
  for (const [i,n] of b.entries()) {
    assert.deepEqual({ ...n, radius: a[i].radius }, a[i]);
    assert.ok(n.radius > 0 && n.radius <= a[i].radius);
    if (!n.order || !b[n.parent].order) assert.equal(n.radius, a[i].radius);
    else {
      assert.ok(n.radius <= b[n.parent].radius);
      if (n.radius < .86 * a[i].radius) reduced++;
    }
  }
  assert.ok(reduced > .1 * a.length);
});

test("rising secondary wood leaves the structural budget and juvenile geometry intact", () => {
  for (const matureHeight of [1.6, 5.5, 7]) {
    assert.deepEqual(plan(43, { matureHeight }), plan(43, { matureHeight, ...extra }));
  }
  for (const seed of [21, 660, 971]) {
    const a = plan(seed, {}), b = plan(seed, extra);
    assert.deepEqual(b, plan(seed, extra));
    const main = nodes => nodes.filter(n => !n.sideShoot).map(n => [n.order, n.year, n.continuation]);
    assert.deepEqual(main(b), main(a));
    const mid = nodes => nodes.filter(n => n.sideShoot && n.point[1] > 5.4 && n.point[1] < 11.7 && n.radius > .045);
    assert.ok(mid(b).length > mid(a).length);
    for (const [i,n] of b.entries()) assert.ok(n.parent < i && n.point.every(Number.isFinite));
  }
  const tree = growCambiumTree({ ...sp, dna: encode({ ...base, ...extra }) },
    { height: 18, crownRadius: 11, crownBase: 3, trunkRadius: .5 }, 19, undefined, { years: 42, footStems: 1 });
  assert.equal(tree.cambium.scaffold.establishedForks, 77);
});

test("optional shoots leave room for annual growth in individual and grove arenas", () => {
  const dense = { ...base, scaffoldPlanBoughs: 2, scaffoldPlanForks: 84, matureHeight: 29,
    scaffoldCrownLimit: 19, scaffoldSideBranching: 1, terminalFan: 1, secondaryBranching: 1 };
  for (const maxNodes of [4600, 9600]) {
    const nodes = planScaffold(dense, 1012, 0, 0, 0, maxNodes);
    assert.ok(nodes.length < maxNodes);
    const forks = new Uint8Array(nodes.length);
    for (const node of nodes) if (!node.sideShoot && node.parent >= 0 && nodes[node.parent].order) forks[node.parent]++;
    assert.equal(forks.filter(n => n === 2).length, 84);
  }
});
