// A trunk does not end in a shoulder at its first fork: past it the drawn wood narrows along its length.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawnRadii } from "../src/geometry.ts";
import type { GrownTree } from "../src/tree.ts";

/** A trunk of 0.8 m up to 3 m, there forking into a leader (0.6) and a limb (0.4); the leader goes on up at 0.6 and 0.55. */
const skeleton = (limb: number) =>
  ({
    count: 6,
    parent: Int32Array.from([-1, 0, 1, 1, 2, 4]),
    x: Float32Array.from([0, 0, 0, 1, 0, 0]),
    y: Float32Array.from([0, 3, 3.3, 3.5, 4, 6]),
    z: new Float32Array(6),
    radius: Float32Array.from([0.8, 0.8, 0.6, limb, 0.6, 0.55]),
  }) as unknown as GrownTree["skeleton"];
const main = Int32Array.from([1, 2, 4, -1, 5, -1]);

test("past a fork the wood narrows gradually, and never under what grew", () => {
  const sk = skeleton(0.4), r = drawnRadii(sk, main);
  assert.ok(Math.abs(r[2] - 0.74) < 1e-6 && r[4] < r[2] && r[4] >= 0.6, `${[...r]}`);
  assert.ok(Math.abs(r[5] - 0.55) < 1e-6, "back to its own radius further on");
  assert.ok(Math.abs(r[3] - 0.4) < 1e-6, "the limb is its own");
  for (let i = 0; i < 6; i++) assert.ok(r[i] >= sk.radius[i] - 1e-6);
});

test("a stem that only puts out a twig is drawn as it grew", () => {
  const sk = skeleton(0.05);
  assert.deepEqual([...drawnRadii(sk, main)], [...sk.radius]);
});
