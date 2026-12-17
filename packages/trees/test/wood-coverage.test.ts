import assert from "node:assert/strict";
import { test } from "node:test";
import type { MeshBasicNodeMaterial } from "three/webgpu";
import { ALL_SPECIES, TREE_LOOKS, createTrees } from "../src/index.ts";

for (const look of TREE_LOOKS) {
  test(`${look}: near twig coverage stays on the shared opaque wood material`, () => {
    const made = createTrees({
      species: ALL_SPECIES.filter(s => s.name === "Oak"),
      trees: [{ x: 0, y: 0, z: 0, species: 0 }],
      growthModel: "cambium",
      look,
      scans: false,
    });
    try {
      const near = new Set<MeshBasicNodeMaterial>();
      let depths = 0;
      made.object.traverse(o => {
        const m = (o as { material?: MeshBasicNodeMaterial }).material;
        if (!m || !/^trees-(wood-|foot)/.test(m.name)) return;
        const filtered = m.name === "trees-wood-0";
        assert.equal(m.alphaToCoverage, filtered, m.name);
        assert.equal(Boolean(m.opacityNode), filtered, m.name);
        assert.ok(m.depthWrite && !m.transparent, m.name);
        if (filtered) {
          near.add(m);
          depths++;
        }
      });
      assert.ok(depths > 1);
      assert.equal(near.size, 1);
    } finally {
      made.dispose();
    }
  });
}
