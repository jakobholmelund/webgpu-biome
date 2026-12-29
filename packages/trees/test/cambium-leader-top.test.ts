import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { hasSpireTop } from "../src/cambium/scaffold.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grow = (name: string, seed: number) => {
  const sp = species(name);
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed);
};
type Tree = ReturnType<typeof grow>;

const SPIRES = ["Spruce", "Sitka spruce", "Douglas fir", "Western red cedar", "European larch", "White spruce", "Western hemlock", "Subalpine fir"];
/** Their limbs leave singly and their tips nod: `cambium-limb-scatter.test.ts` holds their tops. */
const NODDING = ["Western red cedar", "Western hemlock"];

/**
 * The leader's end, the whorls under it (where its boughs leave it, with the leader's radius and how far they reach from it there), and the highest wood that is not the leader.
 * A whorl is three boughs or more that leave together: all at one height, or each a little over the last (under a fifth of a yearly shoot, `shoot`, m) on a leader
 * with smaller limbs between its whorls. One of those by itself is no whorl.
 */
const top = (tree: Tree, shoot: number) => {
  const s = tree.skeleton, kids = new Uint16Array(s.count);
  for (let i = 1; i < s.count; i++) kids[s.parent[i]]++;
  let apex = 0, other = 0;
  for (let i = 1; i < s.count; i++) {
    if (s.order[i] === 0) { if (s.y[i] > s.y[apex]) apex = i; }
    else other = Math.max(other, s.y[i]);
  }
  const reach = new Map<number, number>();
  for (let i = 1; i < s.count; i++) {
    if (s.order[i] === 0) continue;
    const limb = s.limb[i], from = s.parent[limb], d = Math.hypot(s.x[i] - s.x[from], s.z[i] - s.z[from]);
    reach.set(limb, Math.max(reach.get(limb) ?? 0, d));
  }
  const all: { y: number; radius: number; reach: number; upTo: number; boughs: number }[] = [], boughs: { y: number; radius: number; reach: number }[] = [];
  for (let i = 1; i < s.count; i++) if (s.order[i] === 1 && s.limb[i] === i) boughs.push({ y: s.y[s.parent[i]], radius: s.radius[s.parent[i]], reach: reach.get(i) ?? 0 });
  for (const bough of boughs.sort((a, b) => a.y - b.y)) {
    const at = all[all.length - 1];
    if (at && bough.y - at.upTo < 0.2 * shoot) Object.assign(at, { reach: Math.max(at.reach, bough.reach), upTo: bough.y, boughs: at.boughs + 1 });
    else all.push({ ...bough, upTo: bough.y, boughs: 1 });
  }
  const whorls = all.filter((w) => w.boughs >= 3);
  const sprays: number[] = [], t = tree.cambium!.twigs;
  for (let k = 0; k < t.count; k++) if (t.nodeIndex[k] === apex) sprays.push(t.dy[k]);
  return { apexY: s.y[apex], apexRadius: s.radius[apex], apexKids: kids[apex], other, whorls, sprays };
};

test("a tiered leader ends in a spire: yearly whorls that shorten to one upright shoot", () => {
  for (const name of SPIRES.filter((n) => !NODDING.includes(n))) {
    const dna = speciesToCambiumDna(species(name));
    assert.ok(hasSpireTop(dna), `${name} has a spire top`);
    for (const seed of [4, 19]) {
      const tree = grow(name, seed), t = top(tree, dna.internodeLen), H = species(name).height, label = `${name} seed ${seed}`;
      // The leader's end is one shoot: nothing grows from it, it is as thin as a tip, it is the highest wood, and its spray stands.
      assert.equal(t.apexKids, 0, `${label}: nothing grows from the leader's end`);
      assert.ok(t.apexRadius < 0.008, `${label}: the leader's end is ${(t.apexRadius * 1000).toFixed(1)} mm`);
      assert.ok(t.other <= t.apexY + 0.005 * H, `${label}: wood ${(t.other - t.apexY).toFixed(2)} m over the leader's end`);
      assert.ok(t.sprays.length >= 1 && t.sprays.every((dy) => dy > 0.8), `${label}: the leader's spray stands (${t.sprays.map((d) => d.toFixed(2))})`);
      // The last whorl is one yearly shoot under the end, where the stem was bare for the last 7 % of the height before.
      const last = t.whorls[t.whorls.length - 1];
      assert.ok(t.apexY - last.y < 1.7 * dna.internodeLen, `${label}: ${(t.apexY - last.y).toFixed(2)} m of leader over the last whorl`);
      assert.ok(t.apexY - last.y > 0.4 * dna.internodeLen, `${label}: the last whorl is a shoot under the end`);
      // The stem is thin there (it was as thick as an arm), and the last whorls' boughs shorten upward.
      assert.ok(last.radius < 0.03, `${label}: the stem is ${(last.radius * 1000).toFixed(0)} mm at the last whorl`);
      const under = t.whorls[t.whorls.length - 2];
      assert.ok(last.reach < 0.75 * under.reach, `${label}: the last whorl reaches ${last.reach.toFixed(2)} m, the one under it ${under.reach.toFixed(2)} m`);
    }
  }
});

test("pines' plates, columns and broadleaves keep their tops", () => {
  for (const name of ["Corsican pine", "Eastern white pine", "Canary Island pine", "Scots pine", "Stone pine", "Leyland cypress", "Lombardy poplar", "Oak", "Beech"]) {
    assert.equal(hasSpireTop(speciesToCambiumDna(species(name))), false, name);
  }
  assert.deepEqual(ALL_SPECIES.filter((s) => s.dna && hasSpireTop(speciesToCambiumDna(s))).map((s) => s.name).sort(), [...SPIRES].sort());
});
