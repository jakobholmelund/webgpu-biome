import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  FlightDirector,
  FloatingOrigin,
  Layer1TileAtlas,
  type MacroWorldConfig,
  PROVINCE_IDS,
  createEndlessWorld,
  makeWorldEnvSampler,
} from "../src/world/index.ts";

const WORLD_CFG: MacroWorldConfig = {
  seed: 202612,
  ecoregionScaleM: 2800,
  maxReliefM: 220,
  seaCoverage: 0.24,
  windHeadingDeg: 255,
};

test("FlightDirector maintains >= 5 m AGL clearance over 200 steps and cleanly blends manual takeover", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 4, allocateTextures: false });
  const sampler = makeWorldEnvSampler(atlas);
  const flight = new FlightDirector(WORLD_CFG, { startX: 160, startZ: 160, startAglM: 18, speedMps: 30 });
  const origin = new FloatingOrigin();
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.4, 24000);

  let minAgl = Infinity;
  let lastDist = 0;
  for (let i = 0; i < 200; i++) {
    const tel = flight.step(0.1, sampler);
    assert.ok(Number.isFinite(tel.worldX) && Number.isFinite(tel.worldY) && Number.isFinite(tel.worldZ));
    assert.ok(tel.aglM >= 5.0, `AGL dropped below 5 m clearance: ${tel.aglM}`);
    assert.ok(Math.abs(tel.rollRad) <= 0.33, `Roll exceeded bank cap: ${tel.rollRad}`);
    assert.ok(tel.distanceFlownM >= lastDist);
    lastDist = tel.distanceFlownM;
    minAgl = Math.min(minAgl, tel.aglM);
    origin.recenterIfNeeded(tel.worldX, tel.worldZ);
    flight.applyToCamera(camera, origin);
  }
  assert.ok(minAgl >= 5.0);
  assert.ok(lastDist > 400, `Expected > 400 m flown, got ${lastDist}`);

  // Zero-jolt manual takeover drops autopilotWeight smoothly and resumes after > 3.5 s idle
  const beforePos = [flight.worldX, flight.worldY, flight.worldZ];
  flight.setManualInput({ yawRate: 0.4, active: true });
  const takeoverTel = flight.step(0.1, sampler);
  const jumpDist = Math.hypot(takeoverTel.worldX - beforePos[0], takeoverTel.worldZ - beforePos[2]);
  assert.ok(jumpDist < 10, `Manual takeover should not jolt position (jumpDist=${jumpDist})`);
  assert.ok(takeoverTel.autopilotWeight < 1.0);

  flight.setManualInput({ active: false });
  for (let i = 0; i < 42; i++) {
    flight.step(0.1, sampler);
  }
  const resumedTel = flight.getTelemetry();
  assert.ok(resumedTel.autopilotWeight > 0.25, `Expected autopilot resume after >3.5s idle, got ${resumedTel.autopilotWeight}`);

  // Province jumping lands cleanly across multiple distinct provinces
  for (const id of ["temperateBroadleafValley", "montaneLarchAlpine", "redRockSandstoneCanyon"] as const) {
    const anchor = flight.jumpToProvince(id, sampler, 160);
    assert.ok(Number.isFinite(anchor.x) && Number.isFinite(anchor.z));
    const tel = flight.getTelemetry();
    assert.equal(tel.provinceId, id);
    assert.ok(tel.aglM >= 5.0);
  }

  atlas.dispose();
});

test("createEndlessWorld Node lifecycle initializes, jumps provinces, and disposes with zero leaked GPU counts", () => {
  const world = createEndlessWorld({
    seed: 202612,
    atlasSlotsPerSide: 4,
    scans: false,
    growthModel: "seasonal",
    startProvince: "temperateBroadleafValley",
    startAglM: 32,
  });

  try {
    const initialTel = world.getTelemetry();
    assert.ok(PROVINCE_IDS.includes(initialTel.provinceId));
    assert.ok(initialTel.aglM >= 5.0);

    const preCounts = world.getGpuResourceCounts();
    assert.ok(preCounts.buffers >= 0 && preCounts.textures >= 0);

    const alpineAnchor = world.jumpToProvince("montaneLarchAlpine", 180);
    assert.ok(Number.isFinite(alpineAnchor.x) && Number.isFinite(alpineAnchor.z));
    assert.equal(world.getTelemetry().provinceId, "montaneLarchAlpine");

    world.setCameraPose(alpineAnchor.x + 40, alpineAnchor.z - 40, 14, 1.2, -0.1);
    const poseTel = world.getTelemetry();
    assert.ok(Math.abs(poseTel.worldX - (alpineAnchor.x + 40)) < 1e-6);
    assert.ok(poseTel.aglM >= 5.0);
  } finally {
    world.dispose();
  }

  const afterCounts = world.getGpuResourceCounts();
  assert.equal(afterCounts.buffers, 0, "all GPU buffers should be disposed");
  assert.equal(afterCounts.textures, 0, "all GPU textures should be disposed");
});
