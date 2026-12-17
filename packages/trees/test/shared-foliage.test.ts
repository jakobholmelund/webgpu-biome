import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, cookTrees, growCambiumTree, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { scansSigOf } from "../src/cooked.ts";

const models = ["classic", "seasonal", "cambium"] as const;

test("real shared foliage uses one geometry recipe without accepting a grower's native pack", () => {
  for (const scans of [false, undefined, { shootFoliage: false }, { bakedPineShoots: true }] as const) {
    const common = scansSigOf(scans, "real", "classic", "shared");
    for (const model of models) {
      assert.equal(scansSigOf(scans, "real", model, "shared"), common);
      assert.notEqual(scansSigOf(scans, "real", model), common);
      assert.equal(scansSigOf(scans, "stylized", model, "shared"), scansSigOf(scans, "stylized", model));
    }
  }
  assert.notEqual(scansSigOf({ shootFoliage: false }, "real", "classic", "shared"), scansSigOf({}, "real", "classic", "shared"));
});

for (const growthModel of models) {
  test(`${growthModel} supplies shared near and mid cards and retains its own grown crown`, () => {
    const species = [ALL_SPECIES.find(sp => sp.name === "Oak")!];
    const trees = [{ x: 0, z: 0, species: 0, seed: 9 }];
    const pack = cookTrees({ species, trees, growthModel, look: "real", foliage: "shared" });
    const cooked = unpackCookedTrees(packCookedTrees(pack));
    const geometry = cooked.geometry!;
    assert.equal(cooked.growthModel, growthModel);
    assert.ok(cooked.variants[0].grown.clumps.count > 0);
    assert.equal(geometry.cambiumReal, undefined);
    assert.equal(geometry.scansSig, scansSigOf({ shootFoliage: true }, "real", "classic", "shared"));
    for (const tier of [0, 1]) assert.ok(geometry.dabSets[tier].attributes.position.array.length > 0);
  });
}

test("the same pine skeleton yields identical shared card buffers with or without native grafts", () => {
  const pine = ALL_SPECIES.find(sp => sp.leafKind === "pine")!;
  const size = { height: 18, crownRadius: 4.2, crownBase: 6.5, trunkRadius: 0.34 };
  const tree = growCambiumTree(pine, size, 42, undefined, { years: 26 });
  const grafts = tree.grafts;
  assert.ok(grafts && grafts.count > 0);
  const cards = (growthModel: typeof models[number]) => cookTrees({
    species: [pine], trees: [{ x: 0, z: 0, species: 0, ...size }],
    look: "real", growthModel, foliage: "shared",
    grow: () => growthModel === "cambium" ? tree : { ...tree, grafts: undefined },
  }).geometry!.dabSets;
  const common = cards("classic");
  assert.ok(common[0].index.length > 0 && common[1].index.length > 0);
  for (const model of ["seasonal", "cambium"] as const) {
    const actual = cards(model);
    for (const tier of [0, 1, 2]) {
      assert.deepEqual(actual[tier].index, common[tier].index);
      for (const key of Object.keys(common[tier].attributes)) {
        assert.deepEqual(actual[tier].attributes[key].array, common[tier].attributes[key].array);
      }
    }
  }
  assert.equal(tree.grafts, grafts);
});
