import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { packClusterInstances } from "webgpu-clusters";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, evalRockVertexWorld } from "webgpu-rocks";
import {
  BIOME_ECOLOGY_SPECS,
  BIOME_QUALITY_PRESETS,
  DEFAULT_CLUSTER_DETAIL,
  biomeDetailForPreset,
  buildClusterRockMaterials,
  createBiome,
  isClusterRockArchetype,
  partitionBiomeRocks,
  resolveBiomeDetail,
  resolveClusterDetail,
  rockArchetypeMeshId,
  solveRecipeBiome,
} from "../src/index.ts";

test("partitionBiomeRocks splits cliff/erratic vs talus/cobble and matches evalRockVertexWorld transforms", () => {
  const solved = solveRecipeBiome(BIOME_ECOLOGY_SPECS.montaneValley, { side: 160, seed: 1337 });
  const part = partitionBiomeRocks(solved.solved.rocks, ALL_ROCK_SPECIES);

  assert.equal(part.clusterCount + part.legacyCount, solved.solved.rockCount);
  assert.ok(part.clusterCount > 0, `expected > 0 cluster rocks on montaneValley, got ${part.clusterCount}`);

  // Every legacy instance must NOT be cliff or erratic
  for (let i = 0; i < part.legacyCount; i++) {
    const spIdx = Math.round(part.legacyRocks[i * ROCK_STRIDE + 3]);
    const sp = ALL_ROCK_SPECIES[spIdx];
    if (sp) assert.equal(isClusterRockArchetype(sp.archetype), false);
  }

  // Exact vertex-position parity check across varied cliff & erratic instances
  const cliffIdx = ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "cliff");
  const erraticIdx = ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "erratic");
  const karstIdx = ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "cliff" && (s.scanLayer === 2 || s.scanLayer === 3));
  const basaltIdx = ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "cliff" && s.scanLayer === 4);
  assert.equal(rockArchetypeMeshId({ archetype: "cliff", scanLayer: 0 }), 0);
  assert.equal(rockArchetypeMeshId({ archetype: "erratic", scanLayer: 0 }), 1);
  assert.equal(rockArchetypeMeshId({ archetype: "cliff", scanLayer: 2 }), 2);
  assert.equal(rockArchetypeMeshId({ archetype: "cliff", scanLayer: 4 }), 3);
  if (karstIdx >= 0) assert.equal(rockArchetypeMeshId(ALL_ROCK_SPECIES[karstIdx]), 2);
  if (basaltIdx >= 0) assert.equal(rockArchetypeMeshId(ALL_ROCK_SPECIES[basaltIdx]), 3);
  const sampleBuf = new Float32Array([
    12.5, 4.2, -9.8, cliffIdx, 5.4, 3.8, 1.37, 421,
    -24.0, 1.1, 18.4, erraticIdx, 2.7, 3.1, -0.92, 9913,
  ]);
  const testPart = partitionBiomeRocks(sampleBuf, ALL_ROCK_SPECIES);
  assert.equal(testPart.clusterCount, 2);
  assert.equal(testPart.legacyCount, 0);
  assert.equal(testPart.clusterInstances[0].meshId, rockArchetypeMeshId(ALL_ROCK_SPECIES[cliffIdx]));
  assert.equal(testPart.clusterInstances[1].meshId, 1);

  const packed = packClusterInstances(testPart.clusterInstances);
  const localSamples: [number, number, number][] = [
    [0.45, 0.85, -0.35],
    [-0.72, 0.15, 0.61],
    [0.0, -0.25, 0.22],
  ];

  for (let i = 0; i < 2; i++) {
    const o = i * ROCK_STRIDE;
    const sp = ALL_ROCK_SPECIES[Math.round(sampleBuf[o + 3])];
    const po = i * 16;
    for (const lp of localSamples) {
      const expected = evalRockVertexWorld(lp, {
        x: sampleBuf[o + 0],
        y: sampleBuf[o + 1],
        z: sampleBuf[o + 2],
        height: sampleBuf[o + 4],
        radius: sampleBuf[o + 5],
        yaw: sampleBuf[o + 6],
        seed: sampleBuf[o + 7],
      }, sp.embed);
      assert.ok(expected !== null);
      const wx = packed[po + 0] * lp[0] + packed[po + 1] * lp[1] + packed[po + 2] * lp[2] + packed[po + 3];
      const wy = packed[po + 4] * lp[0] + packed[po + 5] * lp[1] + packed[po + 6] * lp[2] + packed[po + 7];
      const wz = packed[po + 8] * lp[0] + packed[po + 9] * lp[1] + packed[po + 10] * lp[2] + packed[po + 11];
      assert.ok(Math.abs(wx - expected[0]) < 1e-5, `wx mismatch: ${wx} vs ${expected[0]}`);
      assert.ok(Math.abs(wy - expected[1]) < 1e-5, `wy mismatch: ${wy} vs ${expected[1]}`);
      assert.ok(Math.abs(wz - expected[2]) < 1e-5, `wz mismatch: ${wz} vs ${expected[2]}`);
    }
  }
});

test("buildClusterRockMaterials converts linear RGB and resolveClusterDetail clamps bounds", () => {
  const mats = buildClusterRockMaterials(ALL_ROCK_SPECIES);
  assert.equal(mats.length, Math.min(16, ALL_ROCK_SPECIES.length));
  assert.ok(mats.every((m) => m.baseColor.every((c) => c >= 0 && c <= 1)));

  assert.equal(biomeDetailForPreset("fast").clusters.enabled, false);
  assert.equal(biomeDetailForPreset("balanced").clusters.enabled, false);
  assert.equal(biomeDetailForPreset("ultra").clusters.enabled, true);

  const clamped = resolveClusterDetail(DEFAULT_CLUSTER_DETAIL, {
    enabled: false,
    tau: 99,
    shadowErrorTexels: 0.01,
    swThresholdPx: -5,
    debugMode: "hwVsSw",
    freezeCulling: true,
  });
  assert.equal(clamped.enabled, false);
  assert.equal(clamped.tau, 8.0);
  assert.equal(clamped.shadowErrorTexels, 0.5);
  assert.equal(clamped.swThresholdPx, 0);
  assert.equal(clamped.debugMode, "hwVsSw");
  assert.equal(clamped.freezeCulling, true);

  const patched = resolveBiomeDetail(biomeDetailForPreset("balanced"), {
    clusters: { tau: 2.25 },
  });
  assert.equal(patched.preset, "custom");
  assert.equal(patched.clusters.tau, 2.25);
});

test("Node createBiome toggles clusters detail and disposes cleanly without GPU device", () => {
  const pre = solveRecipeBiome(BIOME_ECOLOGY_SPECS.montaneValley, { side: 120, seed: 1337 });
  const biome = createBiome({
    recipe: "montaneValley",
    preSolved: { baseGrid: pre.grid, solved: pre.solved },
    growthModel: "classic",
    scans: false,
  });
  try {
    assert.equal(biome.clusters.enabled, false);
    assert.ok(biome.clusters.instanceCount > 0);
    assert.equal(biome.clusters.stats, null);

    biome.setDetail({ clusters: { enabled: true, tau: 1.2 } });
    assert.equal(biome.clusters.enabled, true);
    assert.equal(biome.detail.clusters.tau, 1.2);

    biome.setDetail({ clusters: { enabled: false } });
    assert.equal(biome.clusters.enabled, false);
    assert.equal(biome.clusters.mesh.visible, false);

    biome.setDetail({ modes: { rocks: "clusters" } });
    assert.equal(biome.clusters.enabled, true);

    const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 2000);
    cam.position.set(0, 15, 35);
    cam.lookAt(0, 0, 0);
    const stubRenderer = new Proxy(
      {
        reversedDepthBuffer: true,
        getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
        getRenderTarget: () => null,
        setRenderTarget: () => undefined,
        render: () => undefined,
      },
      { get: (o, k) => (k in o ? o[k as string] : () => undefined) },
    ) as unknown as THREE.WebGPURenderer;
    biome.update(stubRenderer, cam, 1.0);
  } finally {
    biome.dispose();
  }
});
