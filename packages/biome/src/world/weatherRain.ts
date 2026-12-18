// WebGPU TSL port of Couch Golf's single-draw-call depth-tested wind-driven rain streaks.
// Uses zero textures and zero storage buffers (`<= 16` textures & `<= 8` storage buffers).

import * as THREE from "three/webgpu";
import {
  abs,
  add,
  attribute,
  cameraPosition,
  div,
  float,
  fract,
  length,
  mix,
  mul,
  smoothstep,
  sub,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";

export const ENDLESS_RAIN_MAX_DROPS = 6000;
const BOX_XZ_M = 28;
const BOX_Y_M = 16;
const FALL_SPEED_MS = 6.8;
const STREAK_TIME_S = 0.036;

export interface EndlessRain {
  readonly mesh: THREE.LineSegments;
  setRate(mmH: number): void;
  update(
    windX: number,
    windZ: number,
    windSpeed: number,
    timeS: number,
    tint?: readonly [number, number, number],
  ): void;
  getRate(): number;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

/**
 * Create a single-draw-call camera-wrapped GPU rain streak volume (`0` textures, `0` storage buffers).
 */
export function createEndlessRain(maxDrops = ENDLESS_RAIN_MAX_DROPS): EndlessRain {
  const dropCount = Math.max(256, Math.min(ENDLESS_RAIN_MAX_DROPS, Math.floor(maxDrops)));
  const seeds = new Float32Array(dropCount * 2 * 4);
  let s = 0x9e3779b9;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < dropCount; i++) {
    const x = rnd();
    const y = rnd();
    const z = rnd();
    seeds.set([x, y, z, 0, x, y, z, 1], i * 8);
  }

  const geometry = new THREE.BufferGeometry();
  const seedAttr = new THREE.BufferAttribute(seeds, 4);
  const posAttr = new THREE.BufferAttribute(new Float32Array(dropCount * 2 * 3), 3);
  geometry.setAttribute("aSeed", seedAttr);
  geometry.setAttribute("position", posAttr);
  geometry.setDrawRange(0, 0);

  const uTime = uniform(0);
  const uFall = uniform(new THREE.Vector3(0, -FALL_SPEED_MS, 0));
  const uBox = uniform(new THREE.Vector3(BOX_XZ_M, BOX_Y_M, BOX_XZ_M));
  const uStreak = uniform(STREAK_TIME_S);
  const uColor = uniform(new THREE.Color(0.84, 0.88, 0.94));
  const uOpacity = uniform(0);

  const aSeed = attribute("aSeed", "vec4");
  const relX = mul(sub(fract(add(aSeed.x, div(sub(mul(uFall.x, uTime), cameraPosition.x), uBox.x))), float(0.5)), uBox.x);
  const relY = mul(sub(fract(add(aSeed.y, div(sub(mul(uFall.y, uTime), cameraPosition.y), uBox.y))), float(0.5)), uBox.y);
  const relZ = mul(sub(fract(add(aSeed.z, div(sub(mul(uFall.z, uTime), cameraPosition.z), uBox.z))), float(0.5)), uBox.z);
  const basePos = add(cameraPosition, vec3(relX, relY, relZ));
  const p = sub(basePos, mul(uFall, mul(uStreak, aSeed.w)));

  const d = sub(p, cameraPosition);
  const horizDist = length(vec2(d.x, d.z));
  const nearFade = smoothstep(float(2.0), float(5.5), horizDist);
  const radFade = mul(nearFade, sub(float(1), smoothstep(mul(uBox.x, float(0.18)), mul(uBox.x, float(0.48)), horizDist)));
  const vertFade = sub(float(1), smoothstep(mul(uBox.y, float(0.30)), mul(uBox.y, float(0.5)), abs(d.y)));
  const streakFade = mix(float(0.45), float(0.92), aSeed.w);

  const material = new THREE.LineBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
  material.positionNode = p;
  material.colorNode = uColor;
  material.opacityNode = mul(uOpacity, mul(radFade, mul(vertFade, streakFade)));

  const mesh = new THREE.LineSegments(geometry, material);
  mesh.name = "endless-weather-rain";
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;

  let mmH = 0;
  let disposed = false;

  return {
    mesh,
    setRate(nextMmH) {
      if (disposed) return;
      mmH = Math.max(0, nextMmH);
      const share = mmH <= 0.05 ? 0 : Math.min(1, 0.16 + 0.84 * Math.sqrt(Math.min(mmH, 10) / 10));
      const active = Math.round(dropCount * share);
      geometry.setDrawRange(0, active * 2);
      mesh.visible = active > 0;
      uOpacity.value = 0.09 + 0.11 * share;
    },
    update(windX, windZ, windSpeed, timeS, tint) {
      if (disposed) return;
      uTime.value = timeS % 3600;
      const drift = windSpeed * 0.72;
      uFall.value.set(windX * drift, -FALL_SPEED_MS, windZ * drift);
      if (tint) {
        uColor.value.setRGB(
          Math.min(1, 0.48 + tint[0] * 0.42),
          Math.min(1, 0.52 + tint[1] * 0.40),
          Math.min(1, 0.58 + tint[2] * 0.36),
        );
      }
    },
    getRate: () => mmH,
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 2, textures: 0 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
}
