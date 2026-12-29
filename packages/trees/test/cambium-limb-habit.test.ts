// How a tree carries its limbs: at the angle they left a through-going leader at, widest at the foot of the crown; off a
// trunk that divides low, in the oaks and the hawthorn; or off two or three unequal stems over a short straight bole, in
// the blue gum.
//
//   node --test test/cambium-limb-habit.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const SEEDS = [7, 11, 23], kind = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grow = (name: string, seed: number, ideal: number, k = 1): GrownTree => {
  const s = kind(name);
  return growCambiumTree(s, { height: k * s.height, crownRadius: k * s.crownRadius, crownBase: k * s.crownBase, trunkRadius: k * s.trunkRadius }, seed, undefined, { ideal });
};
const middle = (a: number[]): number => a.sort((x, y) => x - y)[a.length >> 1];

/** Every limb off the stem, the thickest way up from the ground: the height it leaves at (a share of the tree's) and its angle from upright, degrees. */
function limbs({ skeleton: s }: GrownTree, height: number): { at: number; angle: number }[] {
  const main = new Int32Array(s.count).fill(-1), long = new Float64Array(s.count), stem = new Uint8Array(s.count), all: { at: number; angle: number }[] = [];
  const gap = (a: number, b: number): number => Math.hypot(s.x[a] - s.x[b], s.y[a] - s.y[b], s.z[a] - s.z[b]);
  for (let i = 0; i < s.count; i++) { const p = s.parent[i]; if (p >= 0 && (main[p] < 0 || s.radius[i] > s.radius[main[p]])) main[p] = i; }
  for (let i = s.count - 1; i > 0; i--) { const p = s.parent[i]; if (p >= 0) long[p] = Math.max(long[p], long[i] + gap(i, p)); }
  for (let i = 0; i >= 0; i = main[i]) stem[i] = 1;
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || stem[i] || !stem[p] || long[i] + gap(i, p) < 0.07 * height) continue;
    let j = i, run = gap(i, p);
    while (main[j] >= 0 && run < 0.06 * height) { run += gap(j, main[j]); j = main[j]; }
    all.push({ at: s.y[p] / height, angle: Math.acos((s.y[j] - s.y[p]) / gap(j, p)) * 180 / Math.PI });
  }
  return all;
}

/** The thickest piece of wood at a height: its share of the trunk's radius, and the next one's share of it. */
function thickest({ skeleton: s }: GrownTree, y: number, trunk: number): { stem: number; next: number } {
  const r: number[] = [];
  for (let i = 0; i < s.count; i++) { const p = s.parent[i]; if (p >= 0 && s.y[i] > y !== s.y[p] > y) r.push(s.radius[i]); }
  r.sort((a, b) => b - a);
  return { stem: r[0] / trunk, next: r[1] / r[0] };
}

// Before, the lowest limbs climbed for the crown's roof and stood the steepest: 22, 35 and 30 degrees from upright, and
// 38, 53 and 38 at the top.
for (const name of ["Aspen", "Black alder", "American sweetgum"]) test(`${name}: its lowest limbs leave the widest and the upper ones steeper`, () => {
  for (const ideal of [0, 1]) for (const k of [0.6, 1, 1.3]) {
    const all = SEEDS.flatMap((seed) => limbs(grow(name, seed, ideal, k), k * kind(name).height));
    const low = middle(all.filter((l) => l.at < 0.4).map((l) => l.angle)), top = middle(all.filter((l) => l.at > 0.65).map((l) => l.angle));
    assert.ok(low > 55 && low < 95, `${ideal ? "perfected" : "natural"}, ${k} of its size: its low limbs leave at ${low.toFixed(0)} degrees`);
    assert.ok(low > top + 12, `${ideal ? "perfected" : "natural"}, ${k} of its size: ${low.toFixed(0)} degrees low, ${top.toFixed(0)} at the top`);
  }
});

// Before, one mast ran on through them: at 0.45 of the height it had 0.50 to 0.71 of the trunk's radius, and the next
// piece of wood was half as thick as it.
for (const name of ["Coast live oak", "Holm oak", "Hawthorn"]) test(`${name}: its trunk divides low into limbs of a like size`, () => {
  const s = kind(name);
  for (const ideal of [0, 1]) for (const seed of SEEDS) {
    const { stem, next } = thickest(grow(name, seed, ideal), 0.45 * s.height, s.trunkRadius), what = `${ideal ? "perfected" : "natural"}, seed ${seed}`;
    assert.ok(stem < 0.46, `${what}: a mast of ${stem.toFixed(2)} of the trunk's radius`);
    assert.ok(next > 0.7, `${what}: the next limb is ${next.toFixed(2)} as thick as the thickest`);
  }
});

// Before, its trunk was bare for 0.23 of its height, and the lowest limb left it near level and then turned straight up.
test("a hawthorn divides near the ground, into limbs that rise", () => {
  for (const ideal of [0, 1]) for (const k of [0.6, 1, 1.3]) {
    // (A dozen trees: one bears some four such limbs, and the middle of a few trees' moves by five degrees with the seeds.)
    const all = [7, 11, 23, 42, 1, 2, 3, 4, 5, 6, 8, 9].map((seed) => limbs(grow("Hawthorn", seed, ideal, k), k * kind("Hawthorn").height)), what = `${ideal ? "perfected" : "natural"}, ${k} of its size`;
    const lowest = middle(all.map((a) => Math.min(...a.map((l) => l.at)))), angle = middle(all.flatMap((a) => a.filter((l) => l.at < 0.3).map((l) => l.angle)));
    assert.ok(lowest < 0.21, `${what}: its lowest limb leaves at ${lowest.toFixed(2)} of its height`);
    assert.ok(angle < 60, `${what}: its low limbs leave at ${angle.toFixed(0)} degrees from upright`);
  }
});

test("a holm oak's low limbs rise, a coast live oak's lie wide", () => {
  const low = (name: string): number => middle(SEEDS.flatMap((seed) => limbs(grow(name, seed, 0), kind(name).height)).filter((l) => l.at < 0.4).map((l) => l.angle));
  const live = low("Coast live oak"), holm = low("Holm oak");
  assert.ok(live > 55 && holm < 55 && live > holm + 6, `${live.toFixed(0)} and ${holm.toFixed(0)} degrees from upright`);
});

/** The middle of each piece of wood at a height, the thickest first: across, and its radius. */
function cut({ skeleton: s }: GrownTree, y: number): { x: number; z: number; r: number }[] {
  const all: { x: number; z: number; r: number }[] = [];
  for (let i = 0; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.y[i] > y === s.y[p] > y) continue;
    const t = (y - s.y[p]) / (s.y[i] - s.y[p]);
    all.push({ x: s.x[p] + t * (s.x[i] - s.x[p]), z: s.z[p] + t * (s.z[i] - s.z[p]), r: s.radius[i] });
  }
  return all.sort((a, b) => b.r - a.r);
}

// As the pictures it is held to show it. Before, three alike stems left one crotch (the second 0.8 to 0.99 as thick as
// the first), stood 0.12 to 0.24 of the height apart at once and no farther at the top, on a bole bowed by 0.6 to 1 % of
// the height; and after that one mast ran on through the crown.
test("a blue gum's straight bole forks low into unequal stems that part all the way up", () => {
  const s = kind("Eucalyptus"), H = s.height, far = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z) / H;
  for (const k of [0.6, 1, 1.3]) for (const ideal of [0, 1]) for (const seed of [7, 11, 23, 42]) {
    const tree = grow("Eucalyptus", seed, ideal, k), at = (y: number) => cut(tree, y * k * H), what = `${ideal ? "perfected" : "natural"}, seed ${seed}, ${k} of its size`;
    const [foot, mid, top] = [0.03, 0.1, 0.17].map((y) => at(y)), bow = far({ x: (foot[0].x + top[0].x) / 2, z: (foot[0].z + top[0].z) / 2 }, mid[0]) / k;
    assert.equal(top.length, 1, `${what}: ${top.length} pieces of wood at 0.17 of its height`);
    assert.ok(bow < 0.004, `${what}: its bole is bowed by ${(100 * bow).toFixed(2)} % of its height`);
    const [first, second] = at(0.35);
    assert.ok(second.r > 0.5 * first.r && second.r < 0.88 * first.r, `${what}: the second stem is ${(second.r / first.r).toFixed(2)} as thick as the first`);
    assert.ok(first.r < 0.8 * k * s.trunkRadius, `${what}: a mast of ${(first.r / k / s.trunkRadius).toFixed(2)} of the trunk's radius`);
  }
});

test("a gum's stems lean a little, and are farther apart the higher up", () => {
  const s = kind("Eucalyptus"), dna = speciesToCambiumDna(s, { height: s.height, crownRadius: s.crownRadius, crownBase: s.crownBase, trunkRadius: s.trunkRadius });
  for (const seed of [7, 11, 23, 31, 42, 77]) {
    // (As planned: the wood of a grown tree has no names for its stems. A stem's pieces are the thickest way on from its foot.)
    const nodes = planScaffold(dna, seed, s.crownBase, 0, 0), next = new Int32Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => { if (n.parent >= 0 && (next[n.parent] < 0 || n.radius > nodes[next[n.parent]].radius)) next[n.parent] = i; });
    const fork = nodes.findIndex((n, i) => n.order === 0 && nodes.filter((m) => m.parent === i && m.order === 1).length > 1);
    const stems = nodes.flatMap((n, i) => (n.parent === fork && n.order === 1 ? [i] : []));
    assert.ok(stems.length === 2 || stems.length === 3, `seed ${seed}: ${stems.length} stems`);
    const on = (i: number, y: number): readonly number[] => { while (next[i] >= 0 && nodes[i].point[1] < y * dna.matureHeight) i = next[i]; return nodes[i].point; };
    for (const i of stems) for (const j of stems) if (i < j) {
      const apart = [0.35, 0.5, 0.65].map((y) => Math.hypot(on(i, y)[0] - on(j, y)[0], on(i, y)[2] - on(j, y)[2]) / dna.matureHeight);
      assert.ok(apart[1] > apart[0] + 0.02 && apart[2] > apart[1] + 0.02, `seed ${seed}: ${apart.map((v) => v.toFixed(2)).join(", ")} of the height apart`);
    }
  }
});

// Before, the wood grown over a dead leader could make a limb a few hundredths thicker than the wood it grows from.
test("a limb that lost a leader is nowhere thicker than what it grows from", () => {
  for (const name of ["Hawthorn", "Holm oak"]) for (const seed of SEEDS) {
    const s = grow(name, seed, 0).skeleton;
    for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) assert.ok(s.radius[i] <= 1.02 * s.radius[s.parent[i]], `${name}, seed ${seed}, node ${i}`);
  }
});
