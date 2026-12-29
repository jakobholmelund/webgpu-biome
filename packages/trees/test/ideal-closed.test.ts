import assert from "node:assert/strict";
import test from "node:test";
import { withoutWires } from "../src/cambium/ideal.ts";
import { growCambiumTree } from "../src/cambium.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const SEEDS = [7, 11, 42], mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

const grow = (name: string, seed: number): GrownTree => {
  const species = ALL_SPECIES.find((s) => s.name === name)!, { height, crownRadius, crownBase, trunkRadius } = species;
  return growCambiumTree(species, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal: 1 });
};

/** Every spray as five places along it, x, y and z. */
function leaves({ cambium }: GrownTree): [number, number, number][] {
  const t = cambium!.twigs, out: [number, number, number][] = [];
  for (let i = 0; i < t.count; i++) for (const f of [0.15, 0.35, 0.55, 0.75, 0.95]) out.push([0, 1, 2].map((c) => [t.x, t.y, t.z][c][i] + f * t.scale[i] * [t.dx, t.dy, t.dz][c][i]) as [number, number, number]);
  return out;
}

/** A picture of points, `cell` m to a cell, each `wide` cells to every side; gives which cells are covered. */
function covered(points: [number, number][], cell: number, wide: number): (u: number, v: number) => boolean {
  const on = new Set<number>(), key = (u: number, v: number) => u * 4096 + v;
  for (const [u, v] of points) for (let a = -wide; a <= wide; a++) for (let b = -wide; b <= wide; b++) on.add(key(Math.round(u / cell) + a, Math.round(v / cell) + b));
  return (u, v) => on.has(key(u, v));
}

/** How much sky one sees through the crown from straight below, beyond a third of its reach and within three quarters (%). */
function skyFromBelow(tree: GrownTree): number {
  const all = leaves(tree), cell = 0.15, reach = all.map(([x, , z]) => Math.hypot(x, z)).sort((a, b) => a - b)[Math.floor(0.97 * all.length)], on = covered(all.map(([x, , z]) => [x, z]), cell, 1), n = Math.ceil(reach / cell);
  let sky = 0, cells = 0;
  for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
    const r = Math.hypot(a, b) * cell / reach;
    if (r < 0.33 || r > 0.75) continue;
    cells++;
    if (!on(a, b)) sky++;
  }
  return (100 * sky) / cells;
}

/** The largest hole one sees through the crown, level from eight sides, the mean of the sides (m²). */
function hole(tree: GrownTree): number {
  const all = leaves(tree), cell = 0.1, high = Math.ceil(tree.size.height / cell) + 5;
  return mean(Array.from({ length: 8 }, (_, side) => {
    const a = (side * Math.PI) / 8, on = covered(all.map(([x, y, z]) => [x * Math.cos(a) + z * Math.sin(a), y]), cell, 1), wide = Math.ceil((1.6 * tree.size.crownRadius) / cell), seen = new Set<number>();
    const fill = (u: number, v: number): number => {
      const todo = [[u, v]];
      let cells = 0;
      while (todo.length) {
        const [p, q] = todo.pop()!, k = p * 4096 + q;
        if (Math.abs(p) > wide || q < 0 || q > high || seen.has(k) || on(p, q)) continue;
        seen.add(k);
        cells++;
        todo.push([p + 1, q], [p - 1, q], [p, q + 1], [p, q - 1]);
      }
      return cells;
    };
    fill(-wide, high);
    let most = 0;
    for (let u = -wide; u <= wide; u++) for (let v = 0; v <= high; v++) most = Math.max(most, fill(u, v));
    return most * cell * cell;
  }));
}

/** The thick wood of the limbs that hangs more than 1 m below the top of its own way out (m). */
function hooks({ skeleton: s }: GrownTree): number {
  const top = new Float64Array(s.count), thick = 0.06 * s.radius.reduce((a, r, i) => (s.parent[i] < 0 ? Math.max(a, r) : a), 0);
  let long = 0;
  for (let i = 0; i < s.count; i++) {
    const p = s.parent[i];
    top[i] = p >= 0 && s.order[p] > 0 ? Math.max(top[p], s.y[i]) : s.y[i];
    if (p >= 0 && s.order[i] > 0 && s.radius[i] > thick && top[i] - s.y[i] > 1) long += Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
  }
  return long;
}

// (A quarter of its leaves went with the wires they stood on before its wood was laid: 2.6 % sky over limbs left bare.)
test("an ideal Stone pine is one roof, closed over its limbs", () => {
  const sky = mean(SEEDS.map((seed) => skyFromBelow(grow("Stone pine", seed))));
  assert.ok(sky < 1.2, `${sky.toFixed(1)} % sky seen from below`);
});

// (Every mass was closed by itself, and one looked through where their thin places fell behind each other: 0.33 m² and 0.24 m².)
for (const [name, most] of [["Black alder", 0.22], ["White willow", 0.2]] as const) {
  test(`an ideal ${name}'s crown has no large hole`, () => {
    const largest = mean(SEEDS.map((seed) => hole(grow(name, seed))));
    assert.ok(largest < most, `${largest.toFixed(2)} m² at the largest`);
  });
}

// (Sprays that closed a window low in the crown stood on branches that arched over, and those came out thick: 2.4 m of such wood.)
test("an ideal Southern magnolia's closed windows make no hooks of its low limbs", () => {
  const long = mean([23, 42, 77].map((seed) => hooks(grow("Southern magnolia", seed))));
  assert.ok(long < 0.5, `${long.toFixed(1)} m of thick wood hang`);
});

test("no spray of a finished perfected pine hangs on a wire", () => {
  // (Which do was judged on wood laid by another rule than the tree is finished with, and up to one in forty stayed.)
  for (const [name, seed] of [["Scots pine", 3], ["Scots pine", 11], ["Monterey pine", 3]] as const) {
    const tree = grow(name, seed), all = tree.cambium!.twigs.count, left = withoutWires(tree, 1, (t) => t, 1).cambium!.twigs.count;
    assert.ok(all - left <= 0.002 * all, `${name}, seed ${seed}: ${all - left} of ${all}`);
  }
});
