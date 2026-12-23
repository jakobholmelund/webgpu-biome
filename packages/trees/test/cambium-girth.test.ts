import assert from "node:assert/strict";
import test from "node:test";
import { breastHeight } from "../src/grow.ts";
import { ALL_SPECIES, type GrownTree, growCambiumTree } from "../src/index.ts";

/** The radius of the area a tree's stems have together at breast height. */
function girth(tree: GrownTree): number {
  const s = tree.skeleton, cut = breastHeight(tree.size) - 1e-4;
  let area = 0;
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.order[i] || s.y[p] >= cut || s.y[i] < cut) continue;
    const t = (cut - s.y[p]) / (s.y[i] - s.y[p]);
    area += (s.radius[p] + t * (s.radius[i] - s.radius[p])) ** 2;
  }
  return Math.sqrt(area);
}

const grow = (name: string, share: number, seed: number, options = {}): GrownTree => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!;
  const size = { height: sp.height * share, crownRadius: sp.crownRadius * share, crownBase: sp.crownBase * share, trunkRadius: sp.trunkRadius * share };
  return growCambiumTree(sp, size, seed, undefined, options);
};

test("a trunk is as thick at breast height as it was asked to be: gallery or host, sapling or grown, one stem or several", () => {
  // (Oak 3 forks under breast height. An oak's and a Torrey pine's cut was once counted twice in a host.)
  for (const [name, seed] of [["Oak", 3], ["Torrey pine", 7], ["Silver birch", 13], ["Small-leaved lime", 7], ["Elder", 13]] as const) {
    for (const share of [0.15, 1]) {
      for (const options of [{}, { footStems: 1 }]) {
        const tree = grow(name, share, seed, options);
        const got = girth(tree) / tree.size.trunkRadius;
        assert.ok(Math.abs(got - 1) < 0.01, `${name}, seed ${seed}, ${share} of its height, ${JSON.stringify(options)}: ${got.toFixed(3)} of the radius asked for`);
      }
    }
  }
});

test("sizing the trunk keeps the forks' area and leaves no thick cut ends", () => {
  for (const name of ["Aspen", "Small-leaved lime"]) {
    const s = grow(name, 1, 13).skeleton;
    const kids: number[][] = Array.from({ length: s.count }, () => []);
    for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) kids[s.parent[i]].push(i);
    const carried: number[] = [];
    for (let i = 0; i < s.count; i++) {
      const p = s.parent[i];
      if (p >= 0) assert.ok(s.radius[i] <= s.radius[p] + 1e-7, `${name}: wood ${i} is thicker than what carries it`);
      if (!kids[i].length && s.order[i] >= 2) assert.ok(s.radius[i] < 0.0053, `${name}: end ${i} is ${(1000 * s.radius[i]).toFixed(1)} mm`);
      if (s.order[i] === 0 && kids[i].length > 1 && kids[i].some((k) => s.radius[k] < s.radius[i] && s.radius[k] > 0.2 * s.radius[i] && s.order[k] > 0)) {
        carried.push(kids[i].reduce((a, k) => a + s.radius[k] ** 2, 0) / s.radius[i] ** 2);
      }
    }
    carried.sort((a, b) => a - b);
    const mid = carried[carried.length >> 1];
    assert.ok(mid > 0.85 && mid < 1.2, `${name}: a limb's union carries on ${mid.toFixed(2)} of the stem's area`);
  }
});
