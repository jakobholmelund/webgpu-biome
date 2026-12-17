import { test } from "node:test";
import assert from "node:assert/strict";
import { WoodIndex } from "../src/cambium/clearance.ts";
import { GrowthPath } from "../src/cambium/direction.ts";
import { BudCompetition, CrownSpace } from "../src/cambium/crownSpace.ts";

const dna = {
  matureHeight: 16, growthMemory: 1, leaderReleaseHeight: 8, secondaryBranching: 1, shootGapResponse: 1,
  roofFlattening: .5, apicalDominance: .4, lateralExtension: 1, hydraulicResistance: 1,
  lateralClearance: 1, phototropism: .6,
};
const origin = [0, 0, 0];

test("the apex retains lift while the flank seeks the dome, easing off at its edge", () => {
  const space = new CrownSpace(dna, origin);
  const d = [0, 0, 1];
  const top = space.tip(0, 14, 0, d, 1);
  const side = space.tip(7, 7, 0, d, 1);
  assert.ok(top[1] > .45 && side[1] < .1 && side[0] > .4);
  assert.deepEqual(space.tip(12, 7, 0, d, 1), d);
  for (const change of [{ matureHeight: 8 }, { growthMemory: 0 }, { shootGapResponse: 0 }, { secondaryBranching: 0 }]) {
    assert.equal(new CrownSpace({ ...dna, ...change }, origin).strength, 0);
  }
});

test("only committed openings deflect competing tips and neither request changes shoot length", () => {
  const space = new CrownSpace(dna, origin);
  const next = () => space.tip(7, 7, 0, [1, 0, 0], 1);
  const a = next();
  assert.deepEqual(next(), a);
  space.claim(7 + a[0], 7 + a[1], a[2]);
  const b = next();
  assert.ok(Math.abs(b[2]) > .3);
  assert.ok(Math.abs(Math.hypot(...b) - 1) < 1e-10);
  space.claim(7 + b[0], 7 + b[1], b[2]);
  assert.ok(next()[2] * b[2] < 0);
});

test("a crossing beyond the first step steers the parent only when its daughter needs the space", () => {
  function check(offset) {
    const space = new CrownSpace(dna, [offset, 0, 0]);
    const at = [offset + 7, 7, 0], index = new WoodIndex(.5);
    const wood = { index, tree: {}, parent: () => 1 };
    const choose = children => space.choose(at, [1, 0, 0], 1, .04, 0, children, wood);
    const open = choose([]);
    index.add({ tree: {}, from: 1, to: 2, a: [offset + 8.65, 6, 0], b: [offset + 8.65, 8, 0], r0: .12, r1: .12 });
    assert.deepEqual(choose([]), open);
    const aimed = choose([[1, 0, 0]]);
    assert.ok(Math.abs(aimed[2]) > .4);
    return aimed;
  }
  assert.deepEqual(check(0), check(100));
});

test("competition leaves the route to a future major fork alone and releases its daughters", () => {
  const nodes = [-1, 0, 1, 2, 2, 3, 1].map((parent, i) => ({
    parent, radius: .1, order: i === 0 ? 0 : 1, sideShoot: i === 6,
  }));
  const mask = d => {
    const path = new GrowthPath(nodes, d, 1);
    return nodes.map((_, i) => path.competes(i));
  };
  assert.deepEqual(mask(dna), [false, false, false, true, true, true, true]);
  assert.equal(mask({ ...dna, growthMemory: 0 }).some(Boolean), false);
});

test("an exposed daughter turns out earlier on a shoulder than near the apex", () => {
  const space = new CrownSpace(dna, origin);
  const wood = { index: new WoodIndex(.5), tree: {}, parent: () => 1 };
  const aim = at => space.choose(at, [.6, .8, 0], 1, .04, 1, [], wood);
  assert.ok(aim([9, 7, 0])[1] < aim([0, 14, 0])[1] - .15);
});

test("competition responds to both local tips and neighbouring families at the same tree scale", () => {
  const buds = new BudCompetition(dna, 24, 12);
  const read = () => buds.priority(1.25, 13.25, 1.25);
  const open = read();
  assert.equal(read(), open);
  buds.claim(5, 13.25, 1.25);
  assert.equal(read(), open);
  buds.claim(2.25, 13.25, 1.25);
  const shared = read();
  assert.ok(shared < open);
  const nearby = new BudCompetition(dna, 24, 12);
  nearby.claim(1.5, 13.25, 1.25);
  assert.ok(nearby.priority(1.25, 13.25, 1.25) < shared);
  const scaled = new BudCompetition(dna, 12, 6);
  scaled.claim(1.125, 6.625, .625);
  assert.equal(scaled.priority(.625, 6.625, .625), shared);
});

test("equal crowding preserves proximal renewal and DNA-driven lift near the apex", () => {
  const buds = new BudCompetition(dna, 16, 8);
  assert.ok(buds.priority(8, 13, 0) > buds.priority(8, 8, 0));
  assert.ok(buds.priority(-3, 8, 0) > buds.priority(-7, 8, 0));
  const neutral = new BudCompetition({ ...dna, phototropism: 0 }, 16, 8);
  assert.equal(neutral.priority(8, 13, 0), neutral.priority(8, 8, 0));
});

test("a new lateral can see competition several seasons away, relative to its own tree", () => {
  const sky = { sampleSky: () => 1 };
  const check = offset => {
    const space = new CrownSpace(dna, [offset, 0, 0], true);
    const choose = () => space.opening([offset + 4, 6, 0], [4, 0, 0], 4, sky);
    assert.equal(choose(), undefined);
    space.claim(8, 6, 0);
    const turn = choose();
    assert.ok(Math.hypot(...turn) > .1);
    assert.deepEqual(choose(), turn);
    return turn;
  };
  assert.deepEqual(check(0), check(100));
});

test("multi-season shoots carry the lit bearing without changing step length or moving the plan", () => {
  const nodes = Array.from({ length: 6 }, (_, i) => ({
    parent: i - 1, guide: [4 + i, 6, 0], point: [4 + i, 6, 0],
    year: i, radius: .05, order: i ? 1 : 0, continuation: true, sideShoot: i > 0,
  }));
  const saved = structuredClone(nodes);
  for (const sign of [-1, 1]) {
    const path = new GrowthPath(nodes, { ...dna, branchBend: 0, lateralLight: 1 }, 45);
    let at = nodes[0].point;
    for (let i = 1; i < nodes.length; i++) {
      const field = { hasObstacles: false, sampleSky: (x, y, z) => i > 1 || z * sign > .1 ? 1 : 0 };
      const step = path.extend(i, at, field, i);
      assert.ok(Math.abs(Math.hypot(...step) - 1) < 1e-10);
      at = at.map((v, k) => v + step[k]);
      assert.deepEqual(path.states[i].opening, path.states[1].opening);
    }
    assert.ok(sign * at[2] > 1);
  }
  assert.deepEqual(nodes, saved);
  for (const change of [{ shootGapResponse: 0 }, { matureHeight: 8 }, { secondaryBranching: 0 }, {}]) {
    const path = new GrowthPath(nodes, { ...dna, branchBend: 0, lateralLight: 1, ...change }, 45);
    const year = Object.keys(change).length ? 1 : 5;
    const step = path.extend(1, nodes[0].point, { sampleSky: (x, y, z) => z > .1 ? 1 : 0 }, year);
    assert.equal(path.states[1].opening, undefined);
    assert.deepEqual(step, [1, 0, 0]);
  }
});

test("establishment helps exposed lower and middle sites while respecting both scales of crowding", () => {
  const buds = new BudCompetition(dna, 24, 12);
  const gain = (x, y) => buds.priority(x, y, 0, .6) - buds.priority(x, y, 0);
  assert.ok(gain(11, 8) > gain(11, 14));
  assert.ok(gain(11, 14) > gain(2, 14));
  assert.equal(gain(11, 24), 0);
  const opening = () => buds.priority(11, 13, 0, .6);
  const open = opening();
  buds.claim(9, 13, 0);
  const shared = opening();
  assert.ok(shared < open);
  buds.claim(11, 13, 0);
  assert.ok(opening() < shared);
  assert.equal(buds.priority(11, 13, 0, 0), buds.priority(11, 13, 0));
});

test("an open shoulder wins fine growth until neighbouring buds fill it", () => {
  const buds = new BudCompetition(dna, 16, 8);
  const score = (x, response) => buds.priority(x, 6, 0, 0, response);
  assert.equal(score(3, 1), score(3, 0));
  assert.ok(score(7.2, 1) > score(3, 1));
  assert.ok(score(7.2, 1) > score(9.6, 1));
  for (let i = 0; i < 24; i++) buds.claim(7.2, 6, 0);
  assert.ok(score(7.2, 1) < score(3, 1));
});

test("fine tips turn into unclaimed outer gaps at either scale without lengthening the internode", () => {
  const base = [0, 0, 1];
  function run(scale) {
    const buds = new BudCompetition(dna, 16 * scale, 8 * scale);
    const aim = response => buds.outward(6 * scale, 6 * scale, 0, base, scale, response);
    assert.deepEqual(aim(0), base);
    assert.deepEqual(buds.outward(0, 6 * scale, 0, base, scale, 1), base);
    const first = aim(1);
    assert.ok(first[0] > .4);
    assert.deepEqual(aim(1), first);
    for (const t of [1, 2.5]) {
      buds.claim((6 + t * first[0]) * scale, (6 + t * first[1]) * scale, t * first[2] * scale);
    }
    const next = aim(1);
    assert.notDeepEqual(next, first);
    assert.ok(next[0] > 0);
    for (const d of [first, next]) assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-12);
    assert.deepEqual(base, [0, 0, 1]);
    return [first, next];
  }
  assert.deepEqual(run(1), run(2));
});

test("outer openings follow the incoming axis and close as nearby shoots claim space", () => {
  function sample(scale) {
    const buds = new BudCompetition(dna, 24 * scale, 12 * scale);
    const score = (x, dx) => buds.openingAhead(x * scale, 6 * scale, 0, dx * scale, 0, 0);
    const before = score(10, .2);
    assert.ok(before > .55);
    assert.equal(score(10, 0), 0);
    assert.ok(score(10, -.2) < before);
    assert.ok(score(1, .2) < before);
    assert.ok(score(13, .2) < before);
    assert.equal(score(10, .4), before);
    for (let i = 0; i < 4; i++) {
      buds.claim(11 * scale, 6 * scale, 0);
      buds.claim(12 * scale, 6 * scale, 0);
    }
    const crowded = score(10, .2);
    assert.ok(crowded < .55);
    assert.equal(score(-10, -.2), before);
    return [before, crowded];
  }
  assert.deepEqual(sample(1), sample(2));
});
