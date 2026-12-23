import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumGrove, growCambiumTree } from "../src/index.ts";
import { sharedCollar } from "../src/cambium/clearance.ts";

const find = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const sizeOf = ({ height, crownRadius, crownBase, trunkRadius }: (typeof ALL_SPECIES)[number]) => ({ height, crownRadius, crownBase, trunkRadius });

test("a single stem keeps the limbs above its clear bole, and no spray hangs without wood", () => {
  for (const name of ["Stone pine", "Eucalyptus", "Oak", "Spruce"]) {
    const sp = find(name), size = sizeOf(sp), clear = Math.max(size.crownBase, 1.3716);
    const { skeleton: s, cambium } = growCambiumTree(sp, size, 3, undefined, { singleStem: true, dna: { pathReview: 0 } });
    const free = growCambiumTree(sp, size, 3, undefined, { footStems: 1, dna: { pathReview: 0 } });
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (s.order[i] > 0 && s.order[p] === 0) assert.ok(s.y[p] >= clear - 1e-3, `${name}: a limb leaves the stem at ${s.y[p]}`);
    }
    const { twigs } = cambium!;
    for (let k = 0; k < twigs.count; k++) {
      const n = twigs.nodeIndex[k], p = Math.max(0, s.parent[n]);
      const a = [s.x[p], s.y[p], s.z[p]], b = [s.x[n], s.y[n], s.z[n]], t = twigs.boneT[k];
      const gap = Math.hypot(...[twigs.x[k], twigs.y[k], twigs.z[k]].map((v, i) => v - a[i] - t * (b[i] - a[i])));
      assert.ok(gap < s.radius[p] + 0.1, `${name}: spray ${k} starts ${gap.toFixed(2)} m from its branch`);
    }
    assert.ok(s.count > 0.8 * free.skeleton.count, `${name}: ${s.count} of ${free.skeleton.count} nodes left`);
  }
});

test("a lone grove member grows as much wood as the same single tree", () => {
  const species = find("Beech");
  const [member] = growCambiumGrove([{ species, x: 0, z: 0, seed: 11 }]);
  const single = growCambiumTree(species, sizeOf(species), 11);
  assert.ok(member.skeleton.count > 0.85 * single.skeleton.count);
});

test("wood shares a fork by distance and not by the number of nodes", () => {
  // Two arms leave node 1. Their second nodes stand 0.2 m and 1.2 m out.
  const parent = [-1, 0, 1, 2, 1, 4], x = [0, 0, 0.2, 1.2, -0.2, -1.2], y = [0, 1, 1.2, 2.2, 1.2, 2.2], z = [0, 0, 0, 0, 0, 0];
  const radius = () => 0.1;
  assert.equal(sharedCollar(parent, x, y, z, radius, 2, 4), true);
  assert.equal(sharedCollar(parent, x, y, z, radius, 2, 5), true);
  assert.equal(sharedCollar(parent, x, y, z, radius, 3, 5), false);
});
