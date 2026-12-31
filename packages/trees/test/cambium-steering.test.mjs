import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { decodeCambiumDna as decode, encodeCambiumDna as encode, mutateCambiumDna, crossoverCambiumDna } from "../src/cambium/dna.ts";
import { WoodIndex, separation, hitsObstacle } from "../src/cambium/clearance.ts";
import { CrownSpace } from "../src/cambium/crownSpace.ts";
import { SupportLoads, growSupportRings } from "../src/cambium/support.ts";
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

test("WoodIndex preserves exact coarse-cell boundary hits across subcell grids", () => {
  const tree = {};
  const boundarySeg = { a: [2.47, 0, 0], b: [2.87, 0, 0], r0: 0.1, r1: 0.1, tree, from: 0, to: 1 };
  const idx = new WoodIndex(2.37);
  idx.add(boundarySeg);
  assert.deepEqual(idx.near([0, 0, 0], [0.5, 0, 0], 0.1), [boundarySeg]);

  for (const cell of [0.37, 1.0, 1.37, 2.0, 2.37, 3.11]) {
    idx.clear(cell);
    const inv = 1 / cell;
    const segs = [];
    for (const m of [-20, -2, -1, 0, 1, 2, 20]) {
      for (const r of [0, 0.1, 0.25]) {
        const base = m * cell + r;
        const s = { a: [base, base * 0.5, -base], b: [base + 0.4, base * 0.5 + 0.2, -base + 0.3], r0: r, r1: r, tree, from: segs.length, to: segs.length + 1 };
        segs.push(s);
        idx.add(s);
      }
    }
    for (const qBase of [-20 * cell, -cell, 0, cell, 20 * cell]) {
      const qa = [qBase, qBase * 0.5, -qBase];
      const qb = [qBase + 0.5, qBase * 0.5 + 0.3, -qBase + 0.2];
      const pad = 0.1;
      for (const share of [undefined, 0, 0.25]) {
        const ci0 = Math.floor((Math.min(qa[0], qb[0]) - pad) * inv), ci1 = Math.floor((Math.max(qa[0], qb[0]) + pad) * inv);
        const cj0 = Math.floor((Math.min(qa[1], qb[1]) - pad) * inv), cj1 = Math.floor((Math.max(qa[1], qb[1]) + pad) * inv);
        const ck0 = Math.floor((Math.min(qa[2], qb[2]) - pad) * inv), ck1 = Math.floor((Math.max(qa[2], qb[2]) + pad) * inv);
        const x0 = Math.min(qa[0], qb[0]), x1 = Math.max(qa[0], qb[0]);
        const y0 = Math.min(qa[1], qb[1]), y1 = Math.max(qa[1], qb[1]);
        const z0 = Math.min(qa[2], qb[2]), z1 = Math.max(qa[2], qb[2]);
        const expected = new Set(segs.filter((s) => {
          const r = Math.max(s.r0, s.r1);
          const hx0 = Math.min(s.a[0], s.b[0]), hx1 = Math.max(s.a[0], s.b[0]);
          const hy0 = Math.min(s.a[1], s.b[1]), hy1 = Math.max(s.a[1], s.b[1]);
          const hz0 = Math.min(s.a[2], s.b[2]), hz1 = Math.max(s.a[2], s.b[2]);
          if (Math.floor((hx0 - r) * inv) > ci1 || Math.floor((hx1 + r) * inv) < ci0) return false;
          if (Math.floor((hy0 - r) * inv) > cj1 || Math.floor((hy1 + r) * inv) < cj0) return false;
          if (Math.floor((hz0 - r) * inv) > ck1 || Math.floor((hz1 + r) * inv) < ck0) return false;
          if (share !== undefined) {
            const dx = hx0 > x1 ? hx0 - x1 : x0 > hx1 ? x0 - hx1 : 0;
            const dy = hy0 > y1 ? hy0 - y1 : y0 > hy1 ? y0 - hy1 : 0;
            const dz = hz0 > z1 ? hz0 - z1 : z0 > hz1 ? z0 - hz1 : 0;
            const most = pad + 1e-6 + (1 + share) * r;
            if (dx * dx + dy * dy + dz * dz > most * most) return false;
          }
          return true;
        }));
        const got = new Set(idx.near(qa, qb, pad, share));
        assert.equal(got.size, expected.size, `cell=${cell} qBase=${qBase} share=${share}`);
        for (const s of expected) assert.ok(got.has(s), `missing segment cell=${cell} qBase=${qBase} share=${share}`);
      }
    }
  }
});

test("WoodIndex guards NaN, 32-bit wraparound, negative-most fitsClear, and large 64^3 dense grid", () => {
  const tree = {};
  for (const large of [false, true]) {
    const idx = new WoodIndex(0.5, large);
    const valid = { a: [0, 0, 0], b: [0.1, 0, 0], r0: 0.05, r1: 0.05, tree, from: 0, to: 1 };
    idx.add(valid);
    idx.add({ a: [NaN, 0, 0], b: [NaN, 0, 0], r0: 0.05, r1: 0.05, tree, from: 0, to: 2 });
    assert.deepEqual(idx.near([0, 0, 0], [0.1, 0, 0], 0.1), [valid]);

    // 32-bit bitwise wraparound: (0x100000000 - off) must NOT alias into dense slot 0
    for (const off of [16, 32]) {
      const bigX = (0x100000000 - off) * 0.5 + 0.1;
      const wIdx = new WoodIndex(0.5, large);
      wIdx.add({ a: [bigX, 0, 0], b: [bigX + 0.1, 0, 0], r0: 0.05, r1: 0.05, tree, from: 0, to: 9 });
      assert.equal(wIdx.near([0, 0, 0], [0.1, 0, 0], 0.1).length, 0);
    }

    // fitsClear detects overlapping segments and safely skips when most < 0
    const fcIdx = new WoodIndex(0.5, large);
    fcIdx.add({ a: [0, 0, 0], b: [1, 0, 0], r0: 0.2, r1: 0.2, tree, from: 0, to: 1 });
    assert.equal(fcIdx.fitsClear(0, 0, 0, 1, 0, 0, 0.2, 0.2, 0, 0, 0, 0, () => false), false);
    assert.equal(fcIdx.fitsClear(0, 0, 0, 1, 0, 0, 0.2, 0.2, 0, -2.00001, 0, 0, () => false), true);

    // large=true exact boundary parity on cell=2.37
    const bIdx = new WoodIndex(2.37, large);
    const bSeg = { a: [2.47, 0, 0], b: [2.87, 0, 0], r0: 0.1, r1: 0.1, tree, from: 0, to: 1 };
    bIdx.add(bSeg);
    assert.deepEqual(bIdx.near([0, 0, 0], [0.5, 0, 0], 0.1), [bSeg]);
  }
});

test("CrownSpace.foreignPenalty preserves exact running-sum floating-point associativity", () => {
  const dna = { ...base, boughShyness: 0.8 };
  const cs = new CrownSpace(dna, [0, 0, 0], true);
  // Claim 1 foreign family in base cell (0,0,0) and 3 in neighbor (+1,0,0)
  const step = 1 / cs["shyScale"];
  cs.claim(0.1 * step, 0.1 * step, 0.1 * step, 2);
  cs.claim(1.1 * step, 0.1 * step, 0.1 * step, 3);
  cs.claim(1.2 * step, 0.1 * step, 0.1 * step, 4);
  cs.claim(1.3 * step, 0.1 * step, 0.1 * step, 5);
  const got = cs["foreignPenalty"](0.1 * step, 0.1 * step, 0.1 * step, 1);
  // Exact running sum: (((1 + 0.30) + 0.30) + 0.30) * 0.45 * 0.8 = 0.6840000000000002 (NOT 1 + (0.30+0.30+0.30) -> 0.684)
  const expected = 0.8 * Math.min(1.5, ((((1 + 0.30) + 0.30) + 0.30)) * 0.45);
  assert.ok(Object.is(got, expected), `got=${got} expected=${expected}`);
});

test("growSupportRings ignores loads when growthMemory is 0 on single-child nodes", () => {
  const dna = { ...base, growthMemory: 0, supportTaper: 0.5, matureYears: 20, matureHeight: 14, leaderReleaseHeight: 7, pipeExponent: 2.5, tipRadiusMm: 2, thigmoThickening: 0 };
  const tree = {
    dna,
    parent: new Int32Array([-1, 0, 1]),
    firstChild: new Int32Array([1, 2, -1]),
    nextSibling: new Int32Array([-1, -1, -1]),
    alive: new Uint8Array([1, 1, 1]),
    order: new Uint8Array([0, 1, 2]),
    radius: new Float64Array([0.1, 0.05, 0.01]),
    pipeArea: new Float64Array([0.01, 0.005, 0.001]),
    mass: new Float64Array([0, 0, 0]),
    px: new Float64Array([0, 1, 2]),
    pz: new Float64Array([0, 0, 0]),
    cmX: new Float64Array([0, 1, 2]),
    cmZ: new Float64Array([0, 0, 0]),
  };
  const live = new Int32Array([0, 1, 2]);
  const planned = new Float32Array([0.15, 0.08, 0.02]);
  const ringsNoLoads = new Float64Array(3);
  const ringsWithLoads = new Float64Array(3);
  const loads = new SupportLoads(3);
  loads.mass[1] = 10; loads.mx[1] = 5;
  growSupportRings(tree, live, 3, planned, ringsNoLoads, 10);
  growSupportRings(tree, live, 3, planned, ringsWithLoads, 10, loads);
  for (let i = 0; i < 3; i++) {
    assert.ok(Object.is(ringsWithLoads[i], ringsNoLoads[i]), `node ${i}: ${ringsWithLoads[i]} !== ${ringsNoLoads[i]}`);
  }
});

test("growCambiumTree with ideal:1 and onGrowthYear matches output without onGrowthYear bit-for-bit", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak");
  assert.ok(oak);
  const size = { height: 10, crownRadius: 5, crownBase: 2.5, trunkRadius: 0.25 };
  let years = 0;
  const a = growCambiumTree(oak, size, 77, undefined, { ideal: 1 });
  const b = growCambiumTree(oak, size, 77, undefined, { ideal: 1, onGrowthYear: () => { years++; } });
  assert.ok(years > 0);
  assert.deepEqual(b.skeleton, a.skeleton);
  assert.deepEqual(b.clumps, a.clumps);
});

test("nested growCambiumTree inside onGrowthYear preserves outer simulation state", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak");
  const shrub = ALL_SPECIES.find((s) => s.name === "Shrub");
  assert.ok(oak && shrub);
  const size = { height: 10, crownRadius: 4, crownBase: 2.5, trunkRadius: 0.2 };
  const subSize = { height: 5, crownRadius: 2, crownBase: 1, trunkRadius: 0.1 };
  const clean = growCambiumTree(oak, size, 404);
  let nestedRuns = 0;
  const nested = growCambiumTree(oak, size, 404, undefined, {
    onGrowthYear: (ev) => {
      if (nestedRuns === 0 && ev.year === 3) {
        nestedRuns++;
        growCambiumTree(shrub, subSize, 405);
      }
    },
  });
  assert.equal(nestedRuns, 1);
  assert.deepEqual(nested.skeleton, clean.skeleton);
  assert.deepEqual(nested.clumps, clean.clumps);
});
