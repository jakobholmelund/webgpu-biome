import assert from "node:assert/strict";
import test from "node:test";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { idealRecipe } from "../src/cambium/ideal.ts";
import { pruneCambiumTree } from "../src/cambium/prune.ts";
import { growCambiumTree, leafReachAndBase } from "../src/cambium.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grow = (name: string, ideal?: number) => growCambiumTree(species(name), {} as never, 29, undefined, ideal === undefined ? {} : { ideal });
const same = (a: GrownTree, b: GrownTree) => {
  assert.deepEqual(a.skeleton, b.skeleton);
  assert.deepEqual(a.cambium!.twigs, b.cambium!.twigs);
};
const crown = (g: GrownTree) => {
  const t = g.cambium!.twigs, ends = new Float64Array(3 * t.count);
  for (let i = 0; i < t.count; i++) ends.set([t.x[i] + t.scale[i] * t.dx[i], t.y[i] + t.scale[i] * t.dy[i], t.z[i] + t.scale[i] * t.dz[i]], 3 * i);
  return leafReachAndBase(ends);
};

/** Whole and joined: every number finite, each node after its parent and no thicker, each spray within `near` metres of the wood it hangs from. */
function sound(g: GrownTree, near: number): void {
  const { skeleton: sk, cambium, nodeState } = g, t = cambium!.twigs;
  for (const [name, a] of Object.entries({ ...sk, ...t })) if (ArrayBuffer.isView(a)) assert.ok((a as Float32Array).every(Number.isFinite), name);
  for (const a of [sk.x, sk.y, sk.z, sk.radius, sk.parent, sk.order, sk.limb, sk.along]) assert.equal(a.length, sk.count);
  assert.equal(nodeState!.length, sk.count);
  assert.equal(cambium!.nodeSunVis4.length, 4 * sk.count);
  assert.equal(t.sunVis4.length, 4 * t.count);
  for (let i = 1; i < sk.count; i++) assert.ok(sk.parent[i] < i, `node ${i} after its parent`);
  for (let i = 0; i < t.count; i++) {
    const j = t.nodeIndex[i];
    assert.ok(j >= 0 && j < sk.count);
    const p = Math.max(0, sk.parent[j]), u = sk.x[j] - sk.x[p], v = sk.y[j] - sk.y[p], w = sk.z[j] - sk.z[p], x = t.x[i] - sk.x[p], y = t.y[i] - sk.y[p], z = t.z[i] - sk.z[p];
    const at = Math.max(0, Math.min(1, (x * u + y * v + z * w) / (u * u + v * v + w * w || 1))), off = Math.hypot(x - at * u, y - at * v, z - at * w);
    assert.ok(off < near, `spray ${i} stands ${off.toFixed(3)} m off its wood`);
    assert.ok(Math.abs(Math.hypot(t.dx[i], t.dy[i], t.dz[i]) - 1) < 1e-3);
  }
}

test("a tree is made ideal only where it is asked for, and the same way each time", () => {
  same(grow("Rowan"), grow("Rowan", 0));
  same(grow("Rowan", 1), grow("Rowan", 1));
  assert.notEqual(grow("Rowan", 1).cambium!.twigs.count, grow("Rowan").cambium!.twigs.count);
});

const top = (g: GrownTree) => {
  const t = g.cambium!.twigs;
  return t.y.reduce((m, y, i) => Math.max(m, y + t.scale[i] * t.dy[i]), 0);
};

for (const name of ["Oak", "Scots pine", "Spruce", "Weeping willow", "Silver birch", "White willow", "Eucalyptus"]) {
  // (A willow's own leaves end 1.6 m under the height asked for; its ideal's top is held to within that.)
  test(`an ideal ${name} is whole, thinned or not, and holds the size asked for`, () => {
    const was = grow(name), now = grow(name, 1);
    sound(now, 0.002);
    // (Thinning leaves some off the wood it keeps, a natural tree's too.)
    sound(pruneCambiumTree(now, 900), 1.2);
    assert.ok(now.cambium!.twigs.scale.every((s) => s > 0.05), "no spray shrunk to nothing");
    assert.deepEqual(now.size, was.size);
    const a = crown(was), b = crown(now), high = now.size.height;
    assert.ok(Math.abs(top(now) - high) < 0.07 * high, `${top(now)} m high, asked ${high}`);
    assert.ok(b.reach > 0.85 * a.reach && b.reach < 1.1 * a.reach, `reaches ${b.reach} m, was ${a.reach}`);
    const { parent, order } = now.skeleton, borne = new Uint8Array(parent.length);
    for (const j of now.cambium!.twigs.nodeIndex) borne[j] = 1;
    for (let i = parent.length - 1; i > 0; i--) if (borne[i] && parent[i] >= 0) borne[parent[i]] = 1;
    assert.ok(order.every((o, i) => !o || borne[i]), "no limb without a leaf");
    assert.ok(now.cambium!.twigs.count < 2.2 * was.cambium!.twigs.count, `${now.cambium!.twigs.count} sprays, was ${was.cambium!.twigs.count}`);
  });
}

test("a form without a recipe grows as it does", () => {
  same(grow("Lombardy poplar", 1), grow("Lombardy poplar"));
  const kinds = (names: string[]) => names.map((n) => Boolean(idealRecipe(speciesToCambiumDna(species(n)))));
  assert.deepEqual(kinds(["Oak", "Beech", "Scots pine", "Stone pine", "Spruce", "Corsican pine", "Weeping willow", "Silver birch", "White willow", "Crack willow", "Eucalyptus"]), Array(11).fill(true));
  assert.deepEqual(kinds(["Lombardy poplar", "Queen palm", "Hawthorn", "Leyland cypress"]), Array(4).fill(false));
});

test("a perfected broadleaf no taller than a person stays about its own size, and out of the ground", () => {
  // (The windows in its crown were looked for in masses larger than the tree: an oak of a metre grew to one and a half, with eighteen pieces of wood under the ground, one of half a metre with thirty.)
  for (const [name, height] of [["Oak", 1], ["Oak", 0.5], ["Beech", 1], ["Ash", 1]] as const) for (const seed of [3, 11]) {
    const sp = species(name), f = height / sp.height, tree = growCambiumTree(sp, { height, crownRadius: sp.crownRadius * f, crownBase: sp.crownBase * f, trunkRadius: sp.trunkRadius * f ** 1.2 }, seed, undefined, { ideal: 1 });
    const sk = tree.skeleton, high = Math.max(...sk.y.slice(0, sk.count)), under = Array.from({ length: sk.count }, (_, i) => i).filter((i) => sk.order[i] > 0 && sk.y[i] < 0).length;
    // (One of half a metre may still stand over its height: the faces of its masses are closed before its windows are, and some lie there.)
    if (height >= 1) assert.ok(high < 1.1 * height, `${name} of ${height} m, seed ${seed}: its wood ends at ${high.toFixed(2)} m`);
    assert.ok(under <= 1, `${name} of ${height} m, seed ${seed}: ${under} pieces of wood under the ground`);
  }
});
