import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, cookTrees, createTrees, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { SHOOT_LIMIT, directionalCanopy, shootAtClump } from "../src/canopy.ts";
import { INSTANCED_HANDOFF, INSTANCED_NEIGHBOUR } from "../src/geometry.ts";
import { fromHalf } from "../src/half.ts";
import { scansSigOf } from "../src/cooked.ts";
import { cellIndex, type LightVolume } from "../src/light.ts";

test("four sun sweeps respond to a one-sided occluder without overwriting diffuse sky", () => {
  const v: LightVolume = {
    nx: 8, ny: 8, nz: 8, min: [0, 0, 0], size: [8, 8, 8], sky: new Float32Array(512).fill(0.5),
    sigma: new Float32Array(512), leafArea: 0, woodShadow: 0,
  };
  const clear = directionalCanopy(v);
  for (const dir of clear) assert.ok(dir.sky.every(x => x === 1));
  for (let z = 0; z < 8; z++) for (let x = 4; x < 8; x++) v.sigma[cellIndex(v, x, 4, z)] = 6;
  const lights = directionalCanopy(v);
  const i = cellIndex(v, 3, 2, 3);
  assert.ok(lights[0].sky[i] < 0.25 && lights[3].sky[i] < 0.25);
  assert.ok(lights[1].sky[i] > 0.95 && lights[2].sky[i] > 0.95);
  assert.ok(v.sky.every(x => x === 0.5));
});

test("bounded shoot selection covers the whole crown", () => {
  for (const count of [1, 187, SHOOT_LIMIT, 500, 2400]) {
    const selected = Array.from({ length: count }, (_, i) => i).filter(i => shootAtClump(i, count));
    assert.equal(selected.length, Math.min(count, SHOOT_LIMIT));
    assert.equal(selected.at(-1), count - 1);
  }
});

const species = [ALL_SPECIES.find(sp => sp.name === "Oak")!];
const trees = [{ x: 0, z: 0, species: 0, seed: 9 }];
for (const growthModel of ["classic", "seasonal", "cambium"] as const) {
  test(`${growthModel} uses the common twig, light and wind data and preserves its distance cards`, () => {
    const opts = { species, trees, growthModel, look: "real" as const, foliage: "instanced" as const };
    const pack = cookTrees(opts);
    const { geometry, variants } = unpackCookedTrees(packCookedTrees(pack));
    const g = variants[0].grown;
    if (growthModel !== "cambium") assert.equal(g.cambium, undefined);
    const bank = geometry!.cambiumReal!;
    assert.ok(bank && bank.totalTwigs > 0);
    assert.equal(bank.totalTwigs, Math.min(g.clumps.count, SHOOT_LIMIT));
    assert.ok(bank.volSun.some(n => n < 200) && bank.volSun.some(n => n > 230));
    assert.ok(bank.volMeta.some(n => n > 0));
    assert.ok(geometry!.dabSets.every(d => d.index.length > 0));
    assert.ok(bank.bucketMaxVerts!.every(lods => lods[2] === 0), "no distant twig prototypes");
    const tags = (tier: number) => {
      const { array, halfBits } = geometry!.dabSets[tier].attributes.aOffset;
      const values = halfBits ? Float32Array.from(halfBits, fromHalf) : array;
      return values.filter((_, k) => k % 4 === 3);
    };
    const near = tags(0);
    // Six vertices per curved spray, one replacement for each packed instance.
    assert.equal(near.filter(n => n === INSTANCED_HANDOFF).length, bank.totalTwigs * 6);
    assert.ok(near.some(n => n === INSTANCED_NEIGHBOUR));
    assert.ok(!tags(1).some(n => n === INSTANCED_HANDOFF || n === INSTANCED_NEIGHBOUR));
    assert.equal(geometry!.scansSig, scansSigOf({}, "real", "classic", "instanced"));
    for (const mode of ["native", "shared"] as const) assert.notEqual(geometry!.scansSig, scansSigOf({}, "real", growthModel, mode));
    let i = 0;
    for (let c = 0; c < g.clumps.count; c++) {
      if (!shootAtClump(c, g.clumps.count)) continue;
      const node = g.clumps.node[c], a = bank.twigs.subarray(20 * i, 20 * i + 20);
      assert.ok(a.every(Number.isFinite));
      assert.deepEqual([...a.slice(0, 3)], [g.skeleton.x[node], g.skeleton.y[node], g.skeleton.z[node]]);
      assert.equal(Math.floor(a[19] / 256), geometry!.boneRigs[0].nodeBone[node]);
      assert.ok(Math.abs(a[4] * a[8] + a[5] * a[9] + a[6] * a[10]) < 1e-5);
      assert.ok(a.slice(12, 16).every(x => x >= 0 && x <= 1));
      i++;
    }
  });
}

test("palms keep their fronds and no twig passes", () => {
  const palm = ALL_SPECIES.find(sp => sp.architecture === "palm")!;
  const made = createTrees({ species: [palm], trees, look: "real", foliage: "instanced", scans: false });
  try {
    assert.ok(made.grown[0].palm);
    assert.ok(!made.object.children.some(c => c.name.includes("-twig-")));
  } finally {
    made.dispose();
  }
});
