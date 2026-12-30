// No leaves in the air. In the middle distance a tree's thin short wood is left out, as its leaves hide it. Where a side of
// wood has no leaves about it on its way to its spray, that spray stood by itself in the sky, a metre and more off the crown.
//
//   node --test test/open-wood.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { FITTED_SHAPES, woodPieces } from "../src/geometry.ts";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";

/** How far (squared) a point is from the piece a-b. */
function off(p: number[], a: number[], b: number[]): number {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  const f = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l2)) : 0;
  return (p[0] - a[0] - f * d[0]) ** 2 + (p[1] - a[1] - f * d[1]) ** 2 + (p[2] - a[2] - f * d[2]) ** 2;
}

test("in the middle distance no wood is left out where one would see that it is missing", () => {
  let open = 0;
  for (const [name, height, crownRadius, crownBase, trunkRadius, seed] of [
    ["Silver birch", 18.5, 5, 3.33, 0.31, 708], ["Silver birch", 20, 5.4, 3.6, 0.34, 709], ["Ash", 18, 6, 4, 0.36, 7], ["European larch", 19, 3.9, 2.8, 0.25, 325],
  ] as [string, number, number, number, number, number][]) {
    const tree = growCambiumTree(ALL_SPECIES.find((s) => s.name === name)!, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal: 1, targetWoodNodes: 1500 });
    // (The sprays, which are what is drawn. Not its shoots, `grafts`: they do not have the sprays' full size.)
    const s = tree.skeleton, g = tree.cambium!.twigs, at = (i: number) => [s.x[i], s.y[i], s.z[i]];
    // How far the wood goes on past each node's piece, that piece with it.
    const side = new Float64Array(s.count);
    for (let i = s.count - 1; i > 0; i--) if (s.parent[i] >= 0) { side[i] += s.along[i] - s.along[s.parent[i]]; side[s.parent[i]] = Math.max(side[s.parent[i]], side[i]); }
    const { attributes: { position: { array: p } }, index } = woodPieces([tree], FITTED_SHAPES[1]), ix = (index as { array?: ArrayLike<number> }).array ?? (index as unknown as ArrayLike<number>);
    const corner = (k: number) => [p[3 * ix[k]], p[3 * ix[k] + 1], p[3 * ix[k] + 2]];
    for (let i = 1; i < s.count; i++) {
      if (s.parent[i] < 0 || side[i] < 0.031 * height || tree.nodeState?.[i] === 2) continue;
      const a = at(i), b = at(s.parent[i]), m = a.map((v, k) => (v + b[k]) / 2);
      let leaves = Infinity;
      for (let k = 0; k < g.count && leaves > 0; k++) leaves = Math.min(leaves, off(m, [g.x[k], g.y[k], g.z[k]], [g.x[k] + g.scale[k] * g.dx[k], g.y[k] + g.scale[k] * g.dy[k], g.z[k] + g.scale[k] * g.dz[k]]));
      if (Math.sqrt(leaves) < 0.16 + 0.005 * height) continue;
      open++;
      let wood = Infinity;
      for (let k = 0; k < ix.length && wood > 0.01; k += 3) wood = Math.min(wood, off(m, corner(k), corner(k + 1)), off(m, corner(k + 1), corner(k + 2)), off(m, corner(k + 2), corner(k)));
      assert.ok(Math.sqrt(wood) < 0.15, `${name}, ${height} m: a side of wood ${side[i].toFixed(2)} m long is not drawn, ${Math.sqrt(leaves).toFixed(2)} m from the nearest leaves`);
    }
  }
  assert.ok(open > 100, `${open} pieces stand in the open`);
});

test("in the middle distance a tree's stem is drawn to its top, and no shoots stand in the air over it", () => {
  for (const [name, height, crownRadius, crownBase, trunkRadius, seed] of [
    ["European larch", 19, 3.9, 2.8, 0.25, 325], ["Spruce", 16, 3.1, 1.2, 0.21, 98614], ["Silver birch", 8.7, 3.2, 1.7, 0.12, 45],
  ] as [string, number, number, number, number, number][]) {
    const tree = growCambiumTree(ALL_SPECIES.find((s) => s.name === name)!, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal: 1 }), s = tree.skeleton;
    let top = 0;
    for (let i = 1; i < s.count; i++) if (s.order[i] === 0 && s.y[i] > s.y[top] && tree.nodeState?.[i] !== 2) top = i;
    const { attributes: { position: { array: p } } } = woodPieces([tree], FITTED_SHAPES[1]);
    let short = Infinity;
    for (let k = 0; k < p.length; k += 3) short = Math.min(short, Math.hypot(p[k] - s.x[top], p[k + 1] - s.y[top], p[k + 2] - s.z[top]));
    assert.ok(short < 0.05, `${name}, ${height} m: its stem ends ${short.toFixed(2)} m short of its top`);
  }
});
