import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";

const grow = (name: string, seed: number, dna?: Record<string, number>) => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!;
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed, undefined, dna ? { dna } : {});
};

/** The limbs in the order they leave the stem, each with its reach, and the stem from its last fork to its end. */
const shape = (tree: ReturnType<typeof grow>) => {
  const s = tree.skeleton, reach = new Map<number, number>();
  let top = 0, end = 0;
  for (let i = 1; i < s.count; i++) {
    top = Math.max(top, s.y[i]);
    if (s.order[i] === 0) { end = i; continue; }
    const limb = s.limb[i], from = s.parent[limb];
    if (s.order[from] === 0) reach.set(limb, Math.max(reach.get(limb) ?? 0, Math.hypot(s.x[i] - s.x[from], s.z[i] - s.z[from])));
  }
  const limbs = [...reach].map(([i, r]) => ({ y: s.y[s.parent[i]], reach: r })).sort((a, b) => a.y - b.y);
  return { limbs, top, endRadius: s.radius[end], endY: s.y[end], endOut: Math.hypot(s.x[end], s.z[end]) };
};

test("a red cedar's and a hemlock's limbs leave singly at every height, small ones between the big", () => {
  for (const name of ["Western red cedar", "Western hemlock"]) for (const seed of [4, 19]) {
    const H = ALL_SPECIES.find((s) => s.name === name)!.height, label = `${name} seed ${seed}`;
    const { limbs } = shape(grow(name, seed)), crown = limbs.filter((l) => l.y < 0.85 * H);
    // They stood in 15 whorls, with up to a tenth of the height of bare stem between two.
    const heights = new Set(crown.map((l) => l.y.toFixed(2))).size;
    assert.ok(heights > 0.9 * crown.length, `${label}: ${crown.length} limbs leave at ${heights} heights`);
    const bare = Math.max(...crown.slice(1).map((l, i) => l.y - crown[i].y));
    assert.ok(bare < 0.03 * H, `${label}: ${bare.toFixed(2)} m of bare stem between two limbs`);
    // Of ten limbs that follow each other, some are much shorter than the longest.
    const middle = crown.filter((l) => l.y > 0.2 * H && l.y < 0.7 * H);
    let short = 0;
    for (let i = 0; i + 10 <= middle.length; i += 10) { const ten = middle.slice(i, i + 10), most = Math.max(...ten.map((l) => l.reach)); short += ten.filter((l) => l.reach < 0.7 * most).length; }
    assert.ok(short > 0.3 * middle.length, `${label}: ${short} of ${middle.length} limbs are smaller ones`);
  }
});

test("the tip of a hemlock's leader nods, a red cedar's a little, and the tree is as tall as asked", () => {
  for (const [name, out, falls] of [["Western hemlock", 0.02, true], ["Western red cedar", 0.008, false]] as const) for (const seed of [4, 19]) {
    const H = ALL_SPECIES.find((s) => s.name === name)!.height, t = shape(grow(name, seed)), up = shape(grow(name, seed, { leaderNod: 0 }));
    assert.ok(Math.abs(t.top - up.top) < 0.01 * H, `${name}: ${t.top.toFixed(2)} m, upright ${up.top.toFixed(2)} m`);
    assert.ok(t.endOut - up.endOut > out * H, `${name}: the tip hangs ${t.endOut.toFixed(2)} m to the side`);
    assert.ok(t.endRadius < 0.008, `${name}: the leader's end is ${(t.endRadius * 1000).toFixed(1)} mm`);
    if (falls) assert.ok(t.top - t.endY > 0.002 * H, `${name}: the tip ends ${(t.top - t.endY).toFixed(2)} m under the top of its arch`);
  }
});

test("with these genes at 0 a fir keeps its whorls", () => {
  const as = grow("Subalpine fir", 7).skeleton, off = grow("Subalpine fir", 7, { limbScatter: 0, leaderNod: 0, limbsBetween: 0 }).skeleton;
  assert.deepEqual([off.count, ...off.x], [as.count, ...as.x]);
  assert.deepEqual([...off.y], [...as.y]);
});
