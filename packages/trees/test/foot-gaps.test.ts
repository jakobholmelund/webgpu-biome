// The far foot of a trunk keeps fewer rings than the close one, but must not end short of where the wood goes on.

import assert from "node:assert/strict";
import { test } from "node:test";
import { splitNearWoodPieces, tierShapesOf } from "../src/geometry.ts";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";

/** The highest point on the centre line of each separate tube in a mesh. */
function tubeTops(position: ArrayLike<number>, index: ArrayLike<number>): number[][] {
  const to = Int32Array.from({ length: position.length / 3 }, (_, i) => i);
  const root = (i: number) => { while (to[i] !== i) i = to[i] = to[to[i]]; return i; };
  for (let t = 0; t < index.length; t += 3) for (const k of [1, 2]) to[root(index[t + k])] = root(index[t]);
  const top = new Map<number, number>();
  for (const i of Array.from(index)) {
    const r = root(i), was = top.get(r);
    if (was === undefined || position[3 * i + 1] > position[3 * was + 1]) top.set(r, i);
  }
  return [...top.values()].map((i) => [position[3 * i], position[3 * i + 1], position[3 * i + 2]]);
}

test("a trunk that forks low has no slice of sky through its far foot", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "California sycamore")!, f = 11 / sp.height;
  const tree = growCambiumTree(sp, { height: 11, crownRadius: sp.crownRadius * f, crownBase: sp.crownBase * f, trunkRadius: sp.trunkRadius * f }, 1);
  for (const real of [false, true]) {
    const { footClose, footFar } = splitNearWoodPieces([tree], tierShapesOf(real)[0]);
    const topsOf = (p: typeof footFar) => tubeTops(p.attributes.position.array, p.index);
    // (Where each tube ends, not only what points there are: the next tube starts at the very point one stopped short of.)
    const tops = topsOf(footClose), far = topsOf(footFar);
    assert.ok(tops.length > 1, "this tree's trunk forks inside its foot");
    for (const [x, y, z] of tops) {
      const near = Math.min(...far.map((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z)));
      assert.ok(near < 0.02, `the far foot stops ${near.toFixed(2)} m short, ${y.toFixed(2)} m up`);
    }
  }
});
