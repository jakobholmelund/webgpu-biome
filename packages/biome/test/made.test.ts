// Places made from a number (lab/places/made): the same number is the same place, and each of them can be stood in.

import assert from "node:assert/strict";
import { test } from "node:test";
import { SHAPES } from "../lab/places/lakeWood.ts";
import { type Plan, LAYOUTS, compose, groundOf, layoutFor, opening, planFor } from "../lab/places/made/compose.ts";
import { apart } from "../lab/places/made/eye.ts";

const MANY = 120, plans: Plan[] = Array.from({ length: MANY }, (_, i) => compose({ seed: i + 1 }, i % 3));
const numbers = (v: unknown, at = ""): string[] => (typeof v === "number" ? (Number.isFinite(v) ? [] : [at]) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, w]) => numbers(w, `${at}.${k}`)) : []);

test("a number is always the same place, and a place is plain data", () => {
  for (const seed of [1, 7, 24, 900001]) {
    const p = planFor({ seed });
    assert.deepEqual(planFor({ seed }), p);
    assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
  }
  for (const p of plans) assert.deepEqual(numbers(p), [], `seed ${p.seed}`);
});

test("every layout comes once in each six numbers in a row", () => {
  for (let block = 0; block < 40; block++) assert.equal(new Set(LAYOUTS.map((_, i) => layoutFor(block * LAYOUTS.length + i))).size, LAYOUTS.length);
});

test("one stands on dry ground, clear of trunks, and the first view is where one stands", () => {
  for (const p of plans) {
    const g = groundOf(p);
    assert.equal(p.views.length, 6, `seed ${p.seed} (${p.layout}) has ${p.views.length} views`);
    assert.deepEqual(p.views[0].slice(0, 2), [p.stand.x, p.stand.z]);
    for (const [x, z] of p.views) {
      assert.ok(g.inland(x, z) > 0.4, `seed ${p.seed} (${p.layout}): a view at ${x.toFixed(1)}, ${z.toFixed(1)} stands in the water`);
      assert.ok(p.trees.every((t) => Math.hypot(t.x - x, t.z - z) > SHAPES[t.shape].trunkRadius * t.scale + 0.3), `seed ${p.seed}: a view stands in a trunk`);
    }
  }
});

test("the path is dry and can be walked", () => {
  for (const p of plans) {
    const g = groundOf(p);
    assert.ok(p.path.length > 40, `seed ${p.seed} (${p.layout}) has no path`);
    let steep = 0, long = 0;
    for (let i = 1; i < p.path.length; i++) {
      const [ax, az] = p.path[i - 1], [bx, bz] = p.path[i], d = Math.hypot(bx - ax, bz - az);
      if (d < 0.05) continue;
      assert.ok(g.inland(bx, bz) > 0.3, `seed ${p.seed} (${p.layout}): the path goes through water at ${bx.toFixed(1)}, ${bz.toFixed(1)}`);
      long += d;
      if (Math.abs(g.heightAt(bx, bz) - g.heightAt(ax, az)) / d > 0.3) steep += d;
    }
    assert.ok(steep / long < 0.06, `seed ${p.seed} (${p.layout}): ${(100 * steep / long).toFixed(0)} % of the path is steeper than 3 in 10`);
  }
});

test("no tree stands in the water or on the path, and there are never more than can be drawn", () => {
  for (const p of plans) {
    const g = groundOf(p);
    assert.ok(p.trees.length <= 860 && p.trees.length > 250, `seed ${p.seed}: ${p.trees.length} trees`);
    for (const t of p.trees) assert.ok(g.inland(t.x, t.z) > 0.8 && g.pathAt(t.x, t.z) < -0.8, `seed ${p.seed} (${p.layout}): a tree at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`);
  }
});

test("the land has no steps and no banks one would slide down, and laid out once it is the same land", () => {
  for (const p of plans.slice(0, 24)) {
    const g = groundOf(p), fine = groundOf(p, true);
    for (let i = 0; i < 1500; i++) {
      const x = ((i * 73.13) % 360) - 180, z = ((i * 41.71) % 360) - 180, y = g.heightAt(x, z);
      const fall = 10 * Math.hypot(g.heightAt(x + 0.1, z) - y, g.heightAt(x, z + 0.1) - y);
      assert.ok(fall < 0.85, `seed ${p.seed} (${p.layout}): the land falls ${fall.toFixed(2)} in 1 at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      assert.ok(Math.abs(fine.heightAt(x, z) - y) < 0.09, `seed ${p.seed}: laid out, the land lies ${Math.abs(fine.heightAt(x, z) - y).toFixed(3)} m off`);
    }
  }
});

test("the openings are not one picture over and over", () => {
  const seen = plans.slice(0, 24).map((p) => opening(p)), by = seen.flatMap((a, i) => seen.slice(0, i).map((b) => apart(a, b))).sort((a, b) => a - b);
  assert.ok(by[by.length >> 1] > 0.38, `half of all pairs differ in less than ${by[by.length >> 1].toFixed(2)} of the picture`);
  assert.ok(by[0] > 0.08, `two of them are nearly one: ${by[0].toFixed(2)}`);
});

/** Places 1 to 24 were looked at together on 29 December 2026, none left out, and all of them were kept. A change that moves one is a change to what was approved: draw the sheet again (tools/place-sheet.mjs) and have it looked at before these numbers are changed. */
const KEPT: readonly (readonly [seed: number, pick: number, layout: string, date: number, clock: number, trees: number, east: number, south: number, path: number, stones: number])[] = [
  [1, 0, "across", 168, 8.45, 860, -7909, 86466, 112, 2],
  [2, 0, "shore", 260, 17.95, 860, 66658, 49083, 136, 1],
  [3, 0, "stream", 260, 16.35, 860, -2511, 520, 140, 1],
  [4, 0, "edge", 168, 8.65, 860, -497, 3204, 168, 3],
  [5, 0, "high", 168, 17.95, 860, -22692, 47181, 172, 3],
  [6, 0, "high", 257, 17.7, 860, 10282, 57071, 200, 2],
  [7, 0, "edge", 168, 19.5, 860, -596, 1191, 172, 5],
  [8, 0, "shore", 168, 7.45, 860, 82084, -2253, 144, 2],
  [9, 0, "across", 168, 7.35, 860, 23630, 79642, 148, 2],
  [10, 0, "stream", 168, 19.05, 860, -4031, -4178, 160, 2],
  [11, 1, "tarn", 168, 7.1, 860, -191, -4907, 176, 3],
  [12, 0, "stream", 260, 8.1, 860, -2220, 4269, 144, 3],
  [13, 0, "high", 168, 7.75, 860, 16338, 47063, 172, 1],
  [14, 0, "across", 168, 6.65, 860, -10696, 91378, 140, 0],
  [15, 1, "edge", 168, 19.5, 860, -659, 487, 164, 2],
  [16, 0, "tarn", 168, 6.65, 860, -4822, 2357, 168, 4],
  [17, 0, "shore", 168, 7.8, 860, 82403, -11657, 168, 1],
  [18, 0, "high", 168, 7.2, 860, -12698, 48479, 204, 3],
  [19, 0, "shore", 168, 7.55, 860, 87206, 12001, 152, 1],
  [20, 0, "tarn", 254, 17.45, 860, -2919, 1539, 208, 1],
  [21, 0, "stream", 260, 17.95, 860, 174, 497, 172, 3],
  [22, 0, "across", 257, 9.1, 860, 29045, 65206, 156, 4],
  [23, 2, "edge", 255, 7.55, 860, -1453, 3982, 156, 2],
  [24, 0, "edge", 258, 17.2, 860, -434, 1120, 152, 2],
];
test("the 24 places that were approved are still those", () => {
  for (const [seed, pick, layout, date, clock, trees, east, south, path, stones] of KEPT) {
    const p = planFor({ seed }), sum = (f: (t: Plan["trees"][number]) => number) => p.trees.reduce((a, t) => a + f(t), 0);
    assert.deepEqual([p.pick, p.layout, p.sun.date, p.sun.clock, p.trees.length, p.path.length, p.stones.length], [pick, layout, date, clock, trees, path, stones], `seed ${seed}`);
    assert.ok(Math.abs(sum((t) => t.x) - east) < 2 && Math.abs(sum((t) => t.z) - south) < 2, `seed ${seed}: its trees stand elsewhere`);
  }
});
