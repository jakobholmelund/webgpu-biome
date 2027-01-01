import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { BONE_UNSKINNED } from "webgpu-clusters";
import { ALL_SPECIES, CLUSTER_BONES_PER_TREE } from "webgpu-trees";
import {
  BIOME_ECOLOGY_SPECS,
  BIOME_QUALITY_PRESETS,
  TREE_ARCHETYPE_COUNT,
  TREE_CROWN_BROADLEAF_DOME_SLOT,
  TREE_CROWN_CONIFER_SPIRE_SLOT,
  TREE_CROWN_LARCH_OPEN_SLOT,
  TREE_CROWN_PALM_FRONDS_SLOT,
  TREE_CROWN_PINE_UMBRELLA_SLOT,
  TREE_CROWN_SHRUB_MANTLE_SLOT,
  TREE_CROWN_WEEPING_BIRCH_SLOT,
  TREE_TRUNK_FORK_SLOT,
  TREE_TRUNK_PALM_SLOT,
  TREE_TRUNK_SPIRE_SLOT,
  biomeDetailForPreset,
  buildClusterTreeAssemblies,
  buildClusterTreeMaterials,
  createBiome,
  evalTreeLeanBend,
  packTreeMaterialWord,
  resolveBiomeDetail,
  solveRecipeBiome,
  treeArchetypeForSpecies,
  unpackTreeMaterialWord,
} from "../src/index.ts";

test("treeArchetypeForSpecies maps all webgpu-trees species onto valid trunk and voxel crown slots", () => {
  for (const sp of ALL_SPECIES) {
    const a = treeArchetypeForSpecies(sp);
    assert.ok(a.trunkSlot >= 0 && a.trunkSlot <= 2, `${sp.name}: invalid trunkSlot ${a.trunkSlot}`);
    assert.ok(a.crownSlot >= 3 && a.crownSlot < TREE_ARCHETYPE_COUNT, `${sp.name}: invalid crownSlot ${a.crownSlot}`);
    assert.ok(Number.isFinite(a.refAspect) && a.refAspect > 0.5, `${sp.name}: invalid refAspect ${a.refAspect}`);
  }

  const byName = (name: string) => {
    const sp = ALL_SPECIES.find((s) => s.name === name);
    assert.ok(sp, `missing species ${name}`);
    return treeArchetypeForSpecies(sp);
  };
  assert.equal(byName("Western red cedar").trunkSlot, TREE_TRUNK_SPIRE_SLOT);
  assert.equal(byName("Western red cedar").crownSlot, TREE_CROWN_CONIFER_SPIRE_SLOT);
  assert.equal(byName("European larch").trunkSlot, TREE_TRUNK_SPIRE_SLOT);
  assert.equal(byName("European larch").crownSlot, TREE_CROWN_LARCH_OPEN_SLOT);
  assert.equal(byName("Scots pine").crownSlot, TREE_CROWN_PINE_UMBRELLA_SLOT);
  assert.equal(byName("Oak").trunkSlot, TREE_TRUNK_FORK_SLOT);
  assert.equal(byName("Oak").crownSlot, TREE_CROWN_BROADLEAF_DOME_SLOT);
  assert.equal(byName("Silver birch").crownSlot, TREE_CROWN_WEEPING_BIRCH_SLOT);
  assert.equal(byName("Hawthorn").crownSlot, TREE_CROWN_SHRUB_MANTLE_SLOT);
  assert.equal(byName("Canary date palm").trunkSlot, TREE_TRUNK_PALM_SLOT);
  assert.equal(byName("Canary date palm").crownSlot, TREE_CROWN_PALM_FRONDS_SLOT);
});

test("packTreeMaterialWord / unpackTreeMaterialWord round-trips 23-bit exact f32 values", () => {
  const cases: [number, number, number, number][] = [
    [0, 1.0, 1.0, 1.0],
    [31, 0.5, 1.5, 0.85],
    [13, 0.72, 1.18, 0.64],
    [7, 1.48, 0.52, 1.02],
  ];
  for (const [spSlot, r, g, b] of cases) {
    const packed = packTreeMaterialWord(spSlot, r, g, b);
    assert.ok(packed <= 0x7fffff, `packed word ${packed} exceeds 23-bit f32 exact range`);
    assert.equal(Math.fround(packed), packed, `packed word ${packed} lost precision in f32`);
    const dec = unpackTreeMaterialWord(packed);
    assert.equal(dec.spSlot, spSlot);
    assert.ok(Math.abs(dec.tint[0] - r) <= 1 / 63 + 1e-6);
    assert.ok(Math.abs(dec.tint[1] - g) <= 1 / 63 + 1e-6);
    assert.ok(Math.abs(dec.tint[2] - b) <= 1 / 63 + 1e-6);
  }
});

test("resolveBiomeDetail keeps trees.farMode === 'voxels' and clusters.voxelTrees synchronized", () => {
  for (const preset of BIOME_QUALITY_PRESETS) {
    const d = biomeDetailForPreset(preset);
    assert.equal(d.clusters.voxelTrees, false, `${preset} keeps voxelTrees opt-in before A/B gate`);
  }
  assert.equal(biomeDetailForPreset("ultra").clusters.voxelHandoffDist, 122);

  const viaFar = resolveBiomeDetail(biomeDetailForPreset("ultra"), { trees: { farMode: "voxels" } });
  assert.equal(viaFar.trees.farMode, "voxels");
  assert.equal(viaFar.clusters.voxelTrees, true);

  const backToHybrid = resolveBiomeDetail(viaFar, { trees: { farMode: "hybrid" } });
  assert.equal(backToHybrid.trees.farMode, "hybrid");
  assert.equal(backToHybrid.clusters.voxelTrees, false);

  const viaCluster = resolveBiomeDetail(biomeDetailForPreset("balanced"), {
    clusters: { voxelTrees: true, voxelHandoffDist: 999 },
  });
  assert.equal(viaCluster.trees.farMode, "voxels");
  assert.equal(viaCluster.clusters.voxelTrees, true);
  assert.equal(viaCluster.clusters.voxelHandoffDist, 260);

  const disabledCluster = resolveBiomeDetail(viaCluster, { clusters: { voxelTrees: false } });
  assert.equal(disabledCluster.clusters.voxelTrees, false);
  assert.equal(disabledCluster.trees.farMode, "hybrid");
});

test("buildClusterTreeAssemblies, seasonal buildClusterTreeMaterials, and Node biome voxelTrees toggle work cleanly", () => {
  const pre = solveRecipeBiome(BIOME_ECOLOGY_SPECS.montaneValley, { side: 140, seed: 1337 });
  const biome = createBiome({
    recipe: "montaneValley",
    preSolved: { baseGrid: pre.grid, solved: pre.solved },
    growthModel: "classic",
    scans: false,
  });
  try {
    const built = buildClusterTreeAssemblies(biome.trees.plan, biome.sandbox.species, 4);
    assert.equal(built.treeCount, biome.trees.plan.placements.length);
    assert.ok(built.instances.length >= built.treeCount);
    assert.ok(built.usedSpecies.length > 0 && built.usedSpecies.length <= 32);

    let trunkCount = 0;
    let crownCount = 0;
    for (const inst of built.instances) {
      assert.ok(inst.meshId !== undefined && inst.meshId >= 4 && inst.meshId < 4 + TREE_ARCHETYPE_COUNT);
      assert.equal((inst.boneBase ?? 0) % CLUSTER_BONES_PER_TREE, 0);
      if (inst.meshId < 7) {
        trunkCount++;
        assert.equal(inst.socketBoneIdx, 0);
        const m = inst.matrix;
        assert.ok(m && m.length === 16, "trunk must provide lean-aligned 4x4 matrix");
        const det =
          m[0] * (m[5] * m[10] - m[9] * m[6]) -
          m[4] * (m[1] * m[10] - m[9] * m[2]) +
          m[8] * (m[1] * m[6] - m[5] * m[2]);
        assert.ok(det > 0, `trunk matrix det must be positive, got ${det}`);
      } else {
        crownCount++;
        assert.equal(inst.socketBoneIdx, BONE_UNSKINNED);
      }
    }
    assert.equal(crownCount, built.treeCount);
    assert.ok(trunkCount > 0);

    // Bark colors must decode sRGB -> linear exactly once (matching `new THREE.Color(hex)` in webgpu-trees, no double-gamma)
    const summerMats = buildClusterTreeMaterials(biome.sandbox.species, built.usedSpecies, 172);
    const autumnMats = buildClusterTreeMaterials(biome.sandbox.species, built.usedSpecies, 278);
    assert.equal(summerMats.length, built.usedSpecies.length);
    assert.equal(autumnMats.length, built.usedSpecies.length);
    for (let s = 0; s < built.usedSpecies.length; s++) {
      const sp = biome.sandbox.species[built.usedSpecies[s]];
      const expected = new THREE.Color(sp.barkColor);
      assert.ok(
        Math.abs(summerMats[s].barkColor[0] - expected.r) < 1e-5 &&
          Math.abs(summerMats[s].barkColor[1] - expected.g) < 1e-5 &&
          Math.abs(summerMats[s].barkColor[2] - expected.b) < 1e-5,
        `${sp.name} barkColor linear mismatch (possible double-gamma): got ${summerMats[s].barkColor} expected [${expected.r},${expected.g},${expected.b}]`,
      );
    }
    // Lean J-curve continuity & exact value at crownBase (`0.54 * b` for LEAN_CROWN_SLOPE = 0.08)
    assert.ok(Math.abs(evalTreeLeanBend(5, 5) - 5 * 0.54) < 1e-6);
    assert.ok(Math.abs(evalTreeLeanBend(10, 5) - (5 * 0.46 + 10 * 0.08)) < 1e-6);
    const larchSlot = built.usedSpecies.findIndex((si) => biome.sandbox.species[si]?.name === "European larch");
    if (larchSlot >= 0) {
      assert.ok(
        autumnMats[larchSlot].leafColor[0] > summerMats[larchSlot].leafColor[0],
        "expected European larch autumn leaf red channel to rise in autumn",
      );
    }

    // Toggle voxelTrees live on Biome in Node without GPU device
    assert.equal(biome.clusters.voxelTreesEnabled, false);
    biome.setDetail({ trees: { farMode: "voxels" }, clusters: { voxelHandoffDist: 68 } });
    assert.equal(biome.clusters.voxelTreesEnabled, true);
    assert.equal(biome.detail.trees.farMode, "voxels");
    assert.equal(biome.detail.clusters.voxelHandoffDist, 68);
    assert.ok(biome.clusters.instanceCount >= built.instances.length);

    const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 2000);
    cam.position.set(0, 18, 45);
    cam.lookAt(0, 0, 0);
    const stubRenderer = new Proxy(
      {
        reversedDepthBuffer: true,
        getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 960),
        getRenderTarget: () => null,
        setRenderTarget: () => undefined,
        render: () => undefined,
      },
      { get: (o, k) => (k in o ? o[k as string] : () => undefined) },
    ) as unknown as THREE.WebGPURenderer;
    biome.update(stubRenderer, cam, 1.0);

    biome.setDetail({ clusters: { voxelTrees: false } });
    assert.equal(biome.clusters.voxelTreesEnabled, false);
    assert.equal(biome.detail.trees.farMode, "hybrid");
  } finally {
    biome.dispose();
  }
});
