// A course's trees made once and shown a hole at a time (`courseTrees`, `Trees.showTrees`): every tree once,
// each hole's by number, and a tree left out never promoted for the wind.

import assert from "node:assert/strict";
import { test } from "node:test";
import { courseTrees, type TreeInstance } from "../src/variants.ts";
import { createPromotedSlotAllocator } from "../src/wind.ts";

const tree = (x: number, z: number, species = 0, height = 10): TreeInstance => ({ x, y: 1, z, species, height });

test("courseTrees keeps a tree two holes share once, and numbers each hole's trees in the course's list", () => {
  const shared = tree(5, 5);
  const one = [tree(0, 0), shared, tree(1, 0)];
  // (The second hole's copy of the shared tree is another object, as a host reading its data again makes it.)
  const two = [{ ...shared, height: 12 }, tree(9, 9), tree(5, 5, 1)];
  const made = courseTrees([one, two]);
  assert.equal(made.trees.length, 5);
  assert.deepEqual(Array.from(made.holes[0]), [0, 1, 2]);
  assert.deepEqual(Array.from(made.holes[1]), [1, 3, 4]);
  // (The first hole's: a tree is the same tree by its place and its species.)
  assert.equal(made.trees[1], shared);
  // (Another species at the same place is another tree.)
  assert.equal(made.trees[4].species, 1);
  for (const [h, list] of [one, two].entries()) {
    list.forEach((t, k) => {
      const c = made.trees[made.holes[h][k]];
      assert.deepEqual([c.x, c.y, c.z, c.species], [t.x, t.y, t.z, t.species]);
    });
  }
});

test("courseTrees of no holes, and of one, is that hole's list in order", () => {
  assert.deepEqual(courseTrees([]), { trees: [], holes: [] });
  const list = [tree(0, 0), tree(3, 4), tree(6, 8)];
  const made = courseTrees([list]);
  assert.deepEqual(made.trees, list);
  assert.deepEqual(Array.from(made.holes[0]), [0, 1, 2]);
});

test("the wind's promoted slots go only to trees shown, and the same ones as with the others left out of the list", () => {
  const SLOTS = 8;
  const N = 40;
  const cx = new Float32Array(N);
  const cy = new Float32Array(N).fill(6);
  const cz = new Float32Array(N);
  const radius = new Float32Array(N).fill(4);
  const heightScale = new Float32Array(N).fill(1);
  for (let i = 0; i < N; i++) {
    const r = 5 + i * 0.8;
    const a = i * 2.39996;
    cx[i] = Math.cos(a) * r;
    cz[i] = Math.sin(a) * r;
  }
  // (Every other tree shown: the nearest half of them would otherwise take every slot.)
  const shown = new Uint32Array(N);
  for (let i = 0; i < N; i += 2) shown[i] = 1;
  const alloc = createPromotedSlotAllocator(SLOTS, N);
  alloc.update({ cx, cy, cz, radius, heightScale, shown }, { camX: 0, camY: 2, camZ: 0, dt: 0, instant: true });
  const owners = Array.from(alloc.slotOwner).filter((id) => id >= 0);
  assert.equal(owners.length, SLOTS);
  for (const id of owners) assert.equal(shown[id], 1, `hidden tree ${id} holds a slot`);

  // (The shown trees alone, as a set made of them would have them: the same trees promoted.)
  const ids = Array.from({ length: N / 2 }, (_, k) => k * 2);
  const pick = (a: Float32Array) => Float32Array.from(ids, (i) => a[i]);
  const alone = createPromotedSlotAllocator(SLOTS, ids.length);
  alone.update({ cx: pick(cx), cy: pick(cy), cz: pick(cz), radius: pick(radius), heightScale: pick(heightScale) }, { camX: 0, camY: 2, camZ: 0, dt: 0, instant: true });
  const aloneOwners = Array.from(alone.slotOwner).filter((id) => id >= 0).map((k) => ids[k]);
  assert.deepEqual([...owners].sort((a, b) => a - b), [...aloneOwners].sort((a, b) => a - b));
});
