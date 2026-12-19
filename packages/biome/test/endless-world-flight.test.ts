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

test("FlightDirector maintains 5..55 m low-altitude wingsuit envelope and persistent manual takeover", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 7, allocateTextures: false });
  const sampler = makeWorldEnvSampler(atlas);
  const flight = new FlightDirector(WORLD_CFG, { startX: 160, startZ: 160, startAglM: 18, speedMps: 30 });
  const origin = new FloatingOrigin();
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.4, 24000);

  let minAgl = Infinity;
  let maxAgl = 0;
  let lastDist = 0;
  for (let i = 0; i < 200; i++) {
    const tel = flight.step(0.1, sampler);
    assert.ok(Number.isFinite(tel.worldX) && Number.isFinite(tel.worldY) && Number.isFinite(tel.worldZ));
    assert.ok(tel.aglM >= 5.0, `AGL dropped below 5 m clearance: ${tel.aglM}`);
    assert.ok(tel.aglM <= 55.5, `AGL exceeded low-altitude wingsuit ceiling 55.5 m: ${tel.aglM}`);
    assert.ok(Math.abs(tel.rollRad) <= 0.33, `Roll exceeded bank cap: ${tel.rollRad}`);
    assert.ok(tel.distanceFlownM >= lastDist);
    lastDist = tel.distanceFlownM;
    minAgl = Math.min(minAgl, tel.aglM);
    maxAgl = Math.max(maxAgl, tel.aglM);
    origin.recenterIfNeeded(tel.worldX, tel.worldZ);
    flight.applyToCamera(camera, origin);
  }
  assert.ok(minAgl >= 5.0 && maxAgl <= 55.5);
  assert.ok(lastDist > 400, `Expected > 400 m flown, got ${lastDist}`);

  // Zero-jolt manual takeover disengages autopilot persistently (never hijacks back after > 4 s idle)
  const beforePos = [flight.worldX, flight.worldY, flight.worldZ];
  flight.setManualInput({ yawRate: 0.4, active: true });
  const takeoverTel = flight.step(0.1, sampler);
  const jumpDist = Math.hypot(takeoverTel.worldX - beforePos[0], takeoverTel.worldZ - beforePos[2]);
  assert.ok(jumpDist < 10, `Manual takeover should not jolt position (jumpDist=${jumpDist})`);
  assert.equal(takeoverTel.autopilotEnabled, false);
  assert.ok(takeoverTel.autopilotWeight < 1.0);

  flight.setManualInput({ active: false });
  for (let i = 0; i < 45; i++) {
    flight.step(0.1, sampler);
  }
  const manualIdleTel = flight.getTelemetry();
  assert.equal(manualIdleTel.autopilotEnabled, false, "manual mode must remain active after >4.5s idle");
  assert.equal(manualIdleTel.autopilotWeight, 0, "autopilotWeight must stay 0 in persistent manual mode");

  // Explicit setAutopilot(true) smoothly blends back into autopilot
  flight.setAutopilot(true);
  for (let i = 0; i < 12; i++) {
    flight.step(0.1, sampler);
  }
  const resumedTel = flight.getTelemetry();
  assert.equal(resumedTel.autopilotEnabled, true);
  assert.ok(resumedTel.autopilotWeight > 0.8, `Expected smooth autopilot re-blend, got ${resumedTel.autopilotWeight}`);

  // Province jumping lands cleanly across multiple distinct provinces
  for (const id of ["temperateBroadleafValley", "montaneLarchAlpine", "redRockSandstoneCanyon"] as const) {
    const anchor = flight.jumpToProvince(id, sampler, 18);
    assert.ok(Number.isFinite(anchor.x) && Number.isFinite(anchor.z));
    const tel = flight.getTelemetry();
    assert.equal(tel.provinceId, id);
    assert.ok(tel.aglM >= 5.0);
  }

  atlas.dispose();
});

test("FlightDirector kinematic smoothness bounds yaw/pitch/vertical acceleration at 60 Hz", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 7, allocateTextures: false });
  const sampler = makeWorldEnvSampler(atlas);
  const flight = new FlightDirector(WORLD_CFG, { startX: 180, startZ: 180, startAglM: 28, speedMps: 30 });
  const dt = 1 / 60;

  let prevHeading = flight.headingRad;
  let prevYawRate = 0;
  let prevPitch = flight.pitchRad;
  let prevWorldY = flight.worldY;
  let prevVy = 0;
  let maxDeltaYawRate = 0;
  let maxDeltaPitch = 0;
  let maxDeltaVy = 0;

  for (let i = 0; i < 300; i++) {
    const tel = flight.step(dt, sampler);
    assert.ok(tel.aglM >= 5.0, `AGL dropped below 5 m clearance: ${tel.aglM}`);
    let dH = tel.headingRad - prevHeading;
    while (dH > Math.PI) dH -= Math.PI * 2;
    while (dH < -Math.PI) dH += Math.PI * 2;
    const yawRate = dH / dt;
    const vy = (tel.worldY - prevWorldY) / dt;
    if (i >= 2) {
      maxDeltaYawRate = Math.max(maxDeltaYawRate, Math.abs(yawRate - prevYawRate));
      maxDeltaPitch = Math.max(maxDeltaPitch, Math.abs(tel.pitchRad - prevPitch));
      maxDeltaVy = Math.max(maxDeltaVy, Math.abs(vy - prevVy));
    }
    prevHeading = tel.headingRad;
    prevYawRate = yawRate;
    prevPitch = tel.pitchRad;
    prevWorldY = tel.worldY;
    prevVy = vy;
  }

  assert.ok(maxDeltaYawRate < 0.025, `expected |ΔyawRate| < 0.025 rad/s per 60 Hz frame, got ${maxDeltaYawRate.toFixed(5)}`);
  assert.ok(maxDeltaPitch < 0.015, `expected |Δpitch| < 0.015 rad per 60 Hz frame, got ${maxDeltaPitch.toFixed(5)}`);
  assert.ok(maxDeltaVy < 0.6, `expected |Δvy| < 0.6 m/s per 60 Hz frame, got ${maxDeltaVy.toFixed(4)}`);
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
