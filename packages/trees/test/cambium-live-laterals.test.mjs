import test from "node:test";
import assert from "node:assert/strict";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { decodeCambiumDna as decode, encodeCambiumDna as encode, mutateCambiumDna, crossoverCambiumDna } from "../src/cambium/dna.ts";
import { liveFamilies, advanceLateral } from "../src/cambium/laterals.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { SkyGrid } from "../src/cambium/sky.ts";
import { LEGACY_OAK_DNA } from "./legacyFixture.ts";

const species = { ...ALL_SPECIES.find(s => s.name === "Oak"), dna: LEGACY_OAK_DNA };
const base = { ...decode(species.dna), matureHeight: 18, basalStems: 1, scaffoldPlanForks: 35,
  scaffoldPlanBoughs: 4, leaderReleaseHeight: 7, scaffoldSideBranching: .9, scaffoldLeaderRise: .5,
  forkAsymmetry: .87, junctionResponse: .83, leaderSuccession: .85, branchBend: .8,
  secondaryBranching: .86, axisTaper: .73, terminalFan: .7 };
const live = { ...base, liveLaterals: .001 };
const seed = 71;

test("live laterals append one optional locus while earlier codes and neutral mutations stay stable", () => {
  for (const a of [species.dna, encode(base), encode(live)]) assert.equal(encode(decode(a)), a);
  assert.equal(encode({ ...base, liveLaterals: NaN }), encode(base));
  assert.equal(decode(encode({ ...base, liveLaterals: 2 })).liveLaterals, 1);
  assert.equal(decode(encode(live)).liveLaterals, .001);
  const genes = { ...live, liveLaterals: .5 };
  assert.notEqual(mutateCambiumDna(genes, 1, seed).liveLaterals, .5);
  assert.ok([1, 2, 3, 4, 5].some(i => crossoverCambiumDna(base, genes, i).liveLaterals > 0));
});

function trial(obstacles = [], shade = false) {
  const nodes = planScaffold(live, seed, 0, 0, 0);
  const map = liveFamilies(nodes, live, seed);
  const [family] = new Set(map.values());
  assert.equal(new Set(map.values()).size, 1);
  const original = structuredClone(nodes);
  const grid = new SkyGrid([-20, 0, -20], [20, 25, 20], 1);
  const events = [];
  const birth = nodes[family.root].year;
  let length = 0, wood = 0, depth = 0;
  const splits = new Map([[family.root, 0]]);
  for (const slot of family.slots) {
    const year = Math.max(1, nodes[slot].year);
    if (year > birth && obstacles.length && !grid.hasObstacles) grid.setObstacles(obstacles);
    const field = shade && year === birth + 1 ? { hasObstacles: false, sampleSky: () => 0 } : grid;
    const event = advanceLateral(family, nodes, slot, live, year, field, p => nodes[p].point);
    events.push({ year, ...event });
    const n = event.node;
    if (!n) continue;
    assert.ok(n.parent < slot && splits.has(n.parent));
    assert.ok(n.radius > 0 && n.radius <= nodes[n.parent].radius);
    assert.ok(n.point.every(Number.isFinite));
    assert.ok(nodes[n.parent].year <= year);
    if (event.action === "split") assert.ok(event.share > .5 && event.share < 1);
    splits.set(slot, splits.get(n.parent) + Number(event.action === "split"));
    depth = Math.max(depth, splits.get(slot));
    const len = Math.hypot(...n.point.map((v, j) => v - nodes[n.parent].point[j]));
    length += len;
    wood += len * n.radius ** 2;
    nodes[slot] = n;
  }
  assert.ok(length <= family.length + 1e-8 && wood <= family.wood + 1e-8);
  for (let i = 0; i < nodes.length; i++) if (!map.has(i)) assert.deepEqual(nodes[i], original[i]);
  return { events, depth, birth };
}

test("the live frontier replays successive unequal splits under the original length, material and slot limits", () => {
  const a = trial();
  assert.ok(a.depth >= 2);
  assert.deepEqual(trial(), a);
  const nodes = planScaffold(base, seed, 0, 0, 0);
  assert.equal(liveFamilies(nodes, base, seed), undefined);
  assert.equal(liveFamilies(nodes, { ...live, matureHeight: 5 }, seed), undefined);
});

test("a newly blocked family cannot use its old planned descendants and resting tips can resume", () => {
  const control = trial();
  const sealed = trial([{ kind: "block", shape: "box", center: [0, 10, 0], halfSize: [50, 50, 50] }]);
  const early = r => r.events.filter(e => e.year <= r.birth);
  assert.deepEqual(early(sealed), early(control));
  assert.ok(sealed.events.some(e => e.action === "blocked"));
  assert.ok(!sealed.events.some(e => e.year > sealed.birth && e.node));
  const shaded = trial([], true);
  assert.ok(shaded.events.some(e => e.action === "shade"));
  assert.ok(shaded.events.some(e => e.year > shaded.birth + 1 && e.node));
});

test("annual installation keeps the major fork census, leaves the legacy arena reusable and respects the capacity limit", () => {
  const grow = d => growCambiumTree({ ...species, dna: encode(d) },
    { height: 18, crownRadius: 11, crownBase: 3, trunkRadius: .5 }, seed, undefined,
    { years: 30, footStems: 1, onGrowthYear: frame => assert.ok(frame.x.length <= 9600) });
  const a = grow(base), b = grow(live), c = grow({ ...live, liveLaterals: 1 });
  assert.ok(a.cambium.scaffold.establishedForks > 1);
  for (const tree of [b, c]) assert.deepEqual(a.cambium.scaffold, tree.cambium.scaffold);
  assert.notDeepEqual(b.skeleton.x, a.skeleton.x);
  assert.deepEqual(grow({ ...live, liveLaterals: 0 }).skeleton, a.skeleton);
});
