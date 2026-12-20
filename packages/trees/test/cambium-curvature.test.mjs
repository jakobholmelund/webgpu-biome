import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna as decode, encodeCambiumDna as encode, growCambiumTree } from "../src/index.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { branchTurns } from "../tools/benchmark/structure.mjs";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const species = { ...ALL_SPECIES.find(sp => sp.name === "Oak"), dna: LEGACY_OAK_DNA };
const plan = { ...decode(species.dna), basalStems: 1, scaffoldPlanForks: 56, scaffoldPlanBoughs: 4,
  scaffoldLeaderRise: .7, scaffoldLoadResponse: .8, leaderReleaseHeight: 7, terminalFan: .8, juvenileStagger: .9 };
const bend = { branchBend: .82, bendScale: .39, bendInheritance: .63, fineBend: .5 };

test("bend controls preserve older genomes and survive CDNA1 round trips", () => {
  for (const legacy of [species.dna, encode(plan)]) {
    const original = decode(legacy);
    assert.equal(encode(original), legacy);
    const code = encode({ ...original, ...bend });
    const result = decode(code);
    assert.equal(encode(result), code);
    for (const [key, value] of Object.entries(bend)) {
      assert.equal(original[key], 0);
      assert.equal(result[key], value);
      assert.equal(encode({ ...original, [key]: NaN }), legacy);
      assert.equal(decode(encode({ ...original, [key]: 3 }))[key], 1);
    }
  }
});

test("bends change branch headings without moving the stem, changing forks or touching juveniles", () => {
  const make = (matureHeight, extra) => planScaffold({ ...plan, matureHeight, ...extra }, 59, 0, 0, 0);
  for (const h of [2, 5.5, 7]) assert.deepEqual(make(h, bend), make(h, {}));
  const a = make(18, {}), b = make(18, bend);
  assert.deepEqual(b, make(18, bend));
  assert.equal(b.length, a.length);
  let moved = 0;
  for (let i = 0; i < a.length; i++) {
    const { point, ...rest } = b[i];
    assert.deepEqual({ ...rest, point: a[i].point }, a[i]);
    if (!a[i].order) assert.deepEqual(point, a[i].point);
    else {
      const p = a[i].parent;
      const edge = list => list[i].point.map((x,k) => x - list[p].point[k]);
      const v = edge(a), w = edge(b);
      const dot = v.reduce((s,x,k) => s + x*w[k], 0);
      assert.ok(dot >= .82 * Math.hypot(...v) * Math.hypot(...w) - 1e-9);
      if (Math.hypot(...point.map((x,k) => x-a[i].point[k])) > .01) moved++;
    }
  }
  assert.ok(moved > a.length * .25);
  for (const k of Object.keys(bend)) assert.notDeepEqual(make(18, { ...bend, [k]: 0 }), b);
});

test("curved wood grows in the same annual queue with the planned fork budget", () => {
  const size = { height: 18, crownRadius: 11, crownBase: 3, trunkRadius: .5 };
  const grow = extra => growCambiumTree({ ...species, dna: encode({ ...plan, ...extra }) }, size, 19,
    undefined, { years: 40, footStems: 1 });
  const a = grow({}), b = grow(bend);
  assert.deepEqual(a.cambium.scaffold, b.cambium.scaffold);
  assert.equal(b.cambium.scaffold.establishedForks, 56);
  assert.deepEqual(b.skeleton, grow(bend).skeleton);
  assert.ok(branchTurns(b).daughterMedium > branchTurns(a).daughterMedium);
});

test("turns use distance along living wood and classify daughters separately", () => {
  const tree = { size: { height: 45 }, nodeState: [1,1,1,1,1,1,2], skeleton: {
    count: 7, parent: [-1,0,1,2,1,4,3], order: [0,1,1,1,2,2,1],
    radius: [1,.8,.7,.6,.5,.4,.3], x: [0,.5,1,2,.5,.5,2], y: [0,0,0,0,1,1,1], z: [0,0,0,0,0,1,0],
  }};
  const v = branchTurns(tree);
  assert.equal(v.primaryShort, 0);
  assert.equal(v.daughterShort, 90);
  assert.equal(v.primaryMedium, null);
  assert.equal(v.daughterLong, null);
});
