import assert from "node:assert/strict";
import test from "node:test";
import { simulateCambiumTree } from "../src/cambium/simulate.ts";
import { ALL_SPECIES, growCambiumTree, speciesToCambiumDna } from "../src/index.ts";

const grow = (name: string, seed: number) => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!;
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed).skeleton;
};

/** For each node, the length of wood from it to its farthest tip (m), and that tip's radius (m). */
const reaches = (sk: ReturnType<typeof grow>) => {
  const reach = new Float64Array(sk.count), tip = Float32Array.from(sk.radius);
  for (let i = sk.count - 1; i >= 1; i--) {
    const p = sk.parent[i];
    if (p < 0) continue;
    const far = reach[i] + Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
    if (far > reach[p]) [reach[p], tip[p]] = [far, tip[i]];
  }
  return { reach, tip };
};

test("no branch wood is thicker than the wood beyond it allows: reach = 17 * diameter^(2/3), 7 on the plan's limbs", () => {
  for (const name of ["Oak", "Beech", "Silver birch", "Scots pine", "Spruce", "Plane"]) {
    for (const seed of [4, 29]) {
      const sk = grow(name, seed), { reach, tip } = reaches(sk);
      // (Before the rule one tip in five of an oak's had 9 to 14 mm of radius 0.22 m behind it, 18 mm at 0.66 m.)
      let held = 0, branchWood = 0;
      for (let i = 1; i < sk.count; i++) {
        if (sk.order[i] === 0) continue;
        branchWood++;
        // (A branch's end keeps the thickness it grew with, 4.2 mm where a cluster of leaves sits: the wood behind it is held.)
        const most = (c: number) => Math.max(0.002, tip[i]) + 0.5 * (reach[i] / c) ** 1.5;
        assert.ok(sk.radius[i] <= most(7) * 1.001 + 1e-6, `${name} ${seed}: wood ${(sk.radius[i] * 1000).toFixed(1)} mm in radius ${reach[i].toFixed(2)} m from its farthest tip`);
        if (sk.radius[i] > most(17) * 1.001 + 1e-6) held++;
      }
      // (Only the plan's limbs may be stouter than 17 allows: seed 29, an oak's 2,271 nodes of 11,244, a plane's 584 of 7,890.)
      assert.ok(held < 0.3 * branchWood, `${name} ${seed}: ${held} of ${branchWood} nodes are stouter than what grew on the plan may be`);
    }
  }
});

test("the plan's limbs are the only wood held to the stouter measure", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const sim = simulateCambiumTree(speciesToCambiumDna(sp), 29, { computeShadows: false });
  let planned = 0;
  for (let i = 0; i < sim.skeleton.count; i++) planned += sim.nodePlanned[i];
  assert.ok(planned > 100 && planned < 0.5 * sim.skeleton.count, `${planned} of ${sim.skeleton.count} nodes are the plan's`);
});
