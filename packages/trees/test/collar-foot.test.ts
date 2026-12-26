import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type GrownTree } from "../src/index.ts";
import { FITTED_SHAPES, LINE_STRIDE, TIER_SHAPES, type TierShape, woodLines } from "../src/geometry.ts";
import { FITTED_FROM, FOOT_STRIDE, type LimbFoot, limbFeet } from "../src/limbFoot.ts";

const grow = (name: string, seed: number) => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!;
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed);
};

/** Every limb of at least 20 mm that leaves its parent's side: how many times thicker its parent is, and how many times its own radius its tube swells to, and ends at. */
const joints = (tree: GrownTree, shape: TierShape) => {
  const sk = tree.skeleton, W = woodLines(tree, shape), out: { limb: number; parent: number; swell: number; end: number }[] = [];
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i], line = W.line[i];
    if (p < 0 || !line || W.main[p] === i || sk.radius[i] < 0.02) continue;
    let most = 0;
    for (let o = 0; o < line.length; o += LINE_STRIDE) most = Math.max(most, line[o + 6]);
    out.push({ limb: i, parent: sk.radius[p] / sk.radius[i], swell: most / sk.radius[i], end: line[line.length - LINE_STRIDE + 6] / sk.radius[i] });
  }
  return out;
};

/** How far from a limb's own line its foot's ring on the wood it leaves stands, on average, in the limb's radii. */
const wide = (tree: GrownTree, foot: LimbFoot, limb: number) => {
  const line = woodLines(tree, FITTED_SHAPES[0]).line[limb]!, ring = foot.rings[1];
  let sum = 0;
  for (let m = 0, o = 0; m < ring.sides; m++, o += FOOT_STRIDE) {
    const [x, y, z] = [0, 1, 2].map((k) => ring.at[o + k] + ring.at[o + 10 + k] * ring.at[o + 13]);
    let least = Infinity;
    for (let q = LINE_STRIDE; q < line.length; q += LINE_STRIDE) {
      const [ax, ay, az] = line.subarray(q - LINE_STRIDE, q - LINE_STRIDE + 3);
      const [dx, dy, dz] = [line[q] - ax, line[q + 1] - ay, line[q + 2] - az];
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz)));
      least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy, z - az - t * dz));
    }
    sum += least;
  }
  return sum / ring.sides / tree.skeleton.radius[limb];
};

test("a limb's foot widens into a much thicker parent, on near wood", () => {
  for (const name of ["Spruce", "Oak", "Douglas fir"]) {
    const tree = grow(name, 4);
    for (const shape of [TIER_SHAPES[0], FITTED_SHAPES[0]]) {
      const on = joints(tree, shape).filter((j) => j.parent >= 3.2);
      assert.ok(on.length >= 10, `${name}: ${on.length} limbs on a parent over 3.2 times as thick`);
      // A limb's collar is a swelling of its own tube, most of it inside its parent: any limb's in the drawn looks, a thin one's in the realistic one.
      const collared = on.filter((j) => !shape.fitted || tree.skeleton.radius[j.limb] < FITTED_FROM);
      const fillets = collared.filter((j) => j.swell > 2.2).length;
      assert.ok(collared.length >= 4 && fillets >= 0.8 * collared.length, `${name}: ${fillets} of ${collared.length} feet are over 2.2 times the limb's radius`);
      // The foot never reaches the parent's own thickness, and the tube is the limb's own again by its next node.
      for (const j of on) {
        assert.ok(j.swell <= 0.98 * j.parent, `${name}: a foot ${j.swell} times its limb on a parent ${j.parent} times`);
        assert.ok(j.end < 1.05, `${name}: a limb ${j.end} times its radius at its node`);
      }
      if (!shape.fitted) continue;
      // A thicker one's (`limbFoot`) is laid on its parent's surface, and is as wide as this there, where it is seen.
      const feet = limbFeet(tree, woodLines(tree, shape), () => 16, 18);
      for (const j of on.filter((j) => tree.skeleton.radius[j.limb] >= FITTED_FROM)) {
        assert.ok(j.swell < 1.05, `${name}: limb ${j.limb} on its foot swells ${j.swell} times as well`);
        const across = wide(tree, feet.of.get(j.limb)!, j.limb);
        assert.ok(across > 1.6, `${name}: limb ${j.limb}'s foot is ${across} times its radius on its parent`);
      }
    }
  }
});

test("no foot where the parent is hardly thicker than the limb, nor on the wood of the middle distance", () => {
  for (const name of ["Scots pine", "Oak"]) {
    const tree = grow(name, 4);
    for (const shapes of [TIER_SHAPES, FITTED_SHAPES]) {
      const thin = joints(tree, shapes[0]).filter((j) => j.parent < 1.6);
      // (A Scots pine has 14 such limbs of 20 mm and over, an oak far more.)
      assert.ok(thin.length >= 10, `${name}: ${thin.length} limbs on a parent under 1.6 times as thick`);
      assert.ok(Math.max(...thin.map((j) => j.swell)) < 1.3, `${name}: a foot of ${Math.max(...thin.map((j) => j.swell))} on a thin parent`);
      assert.ok(Math.max(...joints(tree, shapes[1]).map((j) => j.swell)) < 1.05, `${name}: a collar on the middle distance's wood`);
    }
  }
});
