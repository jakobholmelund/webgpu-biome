import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { LINE_STRIDE, TIER_SHAPES, woodLines } from "../src/geometry.ts";

const grow = (name: string, seed: number) => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!;
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed);
};

/** Every limb of at least 20 mm that leaves its parent's side: how many times thicker its parent is, and how many times its own radius its tube swells to, and ends at. */
const joints = (name: string, seed: number, tier: number) => {
  const tree = grow(name, seed), sk = tree.skeleton, W = woodLines(tree, TIER_SHAPES[tier]), out: { parent: number; swell: number; end: number }[] = [];
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i], line = W.line[i];
    if (p < 0 || !line || W.main[p] === i || sk.radius[i] < 0.02) continue;
    let most = 0;
    for (let o = 0; o < line.length; o += LINE_STRIDE) most = Math.max(most, line[o + 6]);
    out.push({ parent: sk.radius[p] / sk.radius[i], swell: most / sk.radius[i], end: line[line.length - LINE_STRIDE + 6] / sk.radius[i] });
  }
  return out;
};

test("a limb's foot widens into a much thicker parent, on near wood", () => {
  for (const name of ["Spruce", "Oak", "Douglas fir"]) {
    const on = joints(name, 4, 0).filter((j) => j.parent >= 3.2);
    assert.ok(on.length >= 10, `${name}: ${on.length} limbs on a parent over 3.2 times as thick`);
    const fillets = on.filter((j) => j.swell > 2.2).length;
    assert.ok(fillets >= 0.8 * on.length, `${name}: ${fillets} of ${on.length} feet are over 2.2 times the limb's radius`);
    // The foot never reaches the parent's own thickness, and the tube is the limb's own again by its next node.
    for (const j of on) {
      assert.ok(j.swell <= 0.98 * j.parent, `${name}: a foot ${j.swell} times its limb on a parent ${j.parent} times`);
      assert.ok(j.end < 1.05, `${name}: a limb ${j.end} times its radius at its node`);
    }
  }
});

test("no foot where the parent is hardly thicker than the limb, nor on the wood of the middle distance", () => {
  for (const name of ["Scots pine", "Oak"]) {
    const thin = joints(name, 4, 0).filter((j) => j.parent < 1.6);
    // (A Scots pine has 14 such limbs of 20 mm and over, an oak far more.)
    assert.ok(thin.length >= 10, `${name}: ${thin.length} limbs on a parent under 1.6 times as thick`);
    assert.ok(Math.max(...thin.map((j) => j.swell)) < 1.3, `${name}: a foot of ${Math.max(...thin.map((j) => j.swell))} on a thin parent`);
    assert.ok(Math.max(...joints(name, 4, 1).map((j) => j.swell)) < 1.05, `${name}: a collar on the middle distance's wood`);
  }
});
