import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three/webgpu";
import {
  HERO_GORGE_MOODS,
  HERO_GORGE_MOOD_ORDER,
  biomeDetailForPreset,
  createBiomePostPipeline,
  halton23,
} from "../src/index.ts";

describe("Pass 4: Halton-Jittered TAA & Curated Pacific Gorge Moods", () => {
  it("generates an 8-phase Halton(2,3) sequence centered strictly within [-0.5, +0.5]", () => {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < 8; i++) {
      const [jx, jy] = halton23(i);
      assert.ok(jx >= -0.5 && jx <= 0.5, `jx out of bounds: ${jx}`);
      assert.ok(jy >= -0.5 && jy <= 0.5, `jy out of bounds: ${jy}`);
      sx += jx;
      sy += jy;
    }
    assert.ok(Math.abs(sx / 8) < 0.12, "Halton X mean should stay near zero");
    assert.ok(Math.abs(sy / 8) < 0.12, "Halton Y mean should stay near zero");
  });

  it("keeps TAA disabled by default across createBiome() presets for backward compatibility", () => {
    for (const preset of ["ultra", "balanced", "fast"] as const) {
      assert.equal(biomeDetailForPreset(preset).post.taa, false);
    }
  });

  it("defines 3 distinct Pacific Gorge lighting moods", () => {
    assert.deepEqual([...HERO_GORGE_MOOD_ORDER], ["cathedral-morning", "golden-gorge", "pacific-mist"]);
    assert.ok(HERO_GORGE_MOODS["golden-gorge"].sunElevDeg < HERO_GORGE_MOODS["cathedral-morning"].sunElevDeg);
    assert.ok(HERO_GORGE_MOODS["pacific-mist"].wetness > HERO_GORGE_MOODS["cathedral-morning"].wetness);
    assert.ok(HERO_GORGE_MOODS["pacific-mist"].mist > HERO_GORGE_MOODS["cathedral-morning"].mist);
  });

  it("syncs camera coordinateSystem and reversedDepth before saving Frame-0 TAA jitter baseline", () => {
    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.35, 11000);
    const refCam = new THREE.PerspectiveCamera(62, 16 / 9, 0.35, 11000);
    const refAny = refCam as unknown as { coordinateSystem: number; _reversedDepth: boolean };
    refAny.coordinateSystem = 2001;
    refAny._reversedDepth = true;
    refCam.updateProjectionMatrix();

    const mockRenderer = {
      coordinateSystem: 2001,
      reversedDepthBuffer: true,
      toneMapping: THREE.NoToneMapping,
      toneMappingExposure: 1,
      getDrawingBufferSize: (out: THREE.Vector2) => out.set(1280, 720),
    } as unknown as THREE.WebGPURenderer;

    const post = createBiomePostPipeline(mockRenderer, new THREE.Scene(), cam, { enabled: true, taa: true });
    try {
      post.applyCameraJitter();
      const camAny = cam as unknown as { coordinateSystem: number; reversedDepth: boolean };
      assert.equal(camAny.coordinateSystem, 2001);
      assert.equal(camAny.reversedDepth, true);
      post.clearCameraJitter();
      for (let i = 0; i < 16; i++) {
        assert.ok(
          Math.abs(cam.projectionMatrix.elements[i] - refCam.projectionMatrix.elements[i]) < 1e-6,
          `projectionMatrix[${i}] mismatch: ${cam.projectionMatrix.elements[i]} vs ${refCam.projectionMatrix.elements[i]}`,
        );
      }
    } finally {
      post.dispose();
    }
  });
});
