// Unified WebGPU water surface with half-res planar reflections, Beer-Lambert depth absorption,
// animated wind ripples, shallow solar caustics, rock/root intersection foam, and winter ice freeze-over.
// Zero `webgpu-grass` dependency so Node 22 WGSL shader tests can compile directly.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Atmosphere } from "webgpu-trees";
import { type BiomeCanopy } from "./canopy.ts";
import { type BiomeSubstrate, type SubstrateGrid } from "./substrate.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface WaterConfig {
  /** Water surface elevation in world metres. */
  level: number;
  /** Shallow nearshore linear RGB tint. */
  shallowColor: readonly [number, number, number];
  /** Deep open-water linear RGB tint. */
  deepColor: readonly [number, number, number];
  /** Exponential clarity scale depth (m); higher values stay clear deeper. */
  clarity: number;
  /** Ripple wave amplitude weight (`0..1`, default `0.45`). */
  ripple?: number;
}

export interface BiomeWater {
  readonly mesh: THREE.Mesh;
  readonly level: number;
  readonly hasSurface: boolean;
  readonly bounds: THREE.Box3;
  /** Bind or clear the half-resolution planar reflection RenderTarget texture + mirrored VP matrix. */
  setReflection(tex: THREE.Texture | null, viewProj: THREE.Matrix4, active: boolean): void;
  update(
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    wind: readonly [number, number, number],
    timeS: number,
    snow?: number,
  ): void;
  dispose(): void;
}

/** Build a pruned submerged-basin water mesh shaded with Beer-Lambert absorption, planar reflections, caustics & foam. */
export function createBiomeWater(opts: {
  grid: SubstrateGrid;
  substrate: BiomeSubstrate;
  canopy: BiomeCanopy;
  atmosphere: Atmosphere;
  config: WaterConfig;
  sunAt?: (xz: Vec2) => Float;
  obstacleAt?: (xz: Vec2) => Float;
  inlandBasin?: boolean;
  /** Optional sky color provider (e.g. `webgpu-clouds` sky) for wave-reflected fallback when planar reflection is off or at edges. */
  sky?: { color(dir: Vec3, roughness?: number | Float): Vec3 };
}): BiomeWater {
  const { grid, substrate, canopy, atmosphere, config, inlandBasin = false } = opts;
  const { nx, nz, x0, z0, cell, width } = grid;
  const half = width * 0.5;
  const level = config.level;
  const threshold = level + 0.45;

  // Prune dry highland cells: keep only quads where any corner sits below `level + 0.45`.
  const vertIndex = new Int32Array(nx * nz).fill(-1);
  const posList: number[] = [];
  const normList: number[] = [];
  const indices: number[] = [];

  const getVert = (i: number, j: number): number => {
    const k = j * nx + i;
    if (vertIndex[k] >= 0) return vertIndex[k];
    const vIdx = posList.length / 3;
    vertIndex[k] = vIdx;
    posList.push(x0 + i * cell, level, z0 + j * cell);
    normList.push(0, 1, 0);
    return vIdx;
  };

  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      const minH = Math.min(grid.heights[a], grid.heights[b], grid.heights[c], grid.heights[d]);
      if (minH > threshold) continue;
      const va = getVert(i, j);
      const vb = getVert(i + 1, j);
      const vc = getVert(i, j + 1);
      const vd = getVert(i + 1, j + 1);
      indices.push(va, vc, vb, vb, vc, vd);
    }
  }

  const hasSurface = posList.length > 0;
  // Fallback degenerate triangle when dry so buffer creation never sees empty geometry.
  if (!hasSurface) {
    posList.push(x0, level - 50, z0, x0 + 0.1, level - 50, z0, x0, level - 50, z0 + 0.1);
    normList.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    indices.push(0, 1, 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(posList), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(normList), 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  const bounds = new THREE.Box3();
  if (hasSurface && geo.boundingBox) {
    bounds.copy(geo.boundingBox);
    bounds.min.y = level - 0.6;
    bounds.max.y = level + 0.6;
  }

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** `(windX, windZ, speedMs, timeS)` */
  const uWindTime = uniform(new THREE.Vector4(0.8, 0.6, 3.5, 0));
  /** `(level, clarity, ripple, snow)` */
  const uWater = uniform(new THREE.Vector4(level, config.clarity, config.ripple ?? 0.45, 0));
  const uShallow = uniform(new THREE.Vector3(...config.shallowColor));
  const uDeep = uniform(new THREE.Vector3(...config.deepColor));

  const placeholderReflTex = new THREE.DataTexture(new Uint8Array([90, 120, 160, 255]), 1, 1, THREE.RGBAFormat);
  placeholderReflTex.colorSpace = THREE.NoColorSpace;
  placeholderReflTex.magFilter = placeholderReflTex.minFilter = THREE.LinearFilter;
  placeholderReflTex.wrapS = placeholderReflTex.wrapT = THREE.ClampToEdgeWrapping;
  placeholderReflTex.needsUpdate = true;
  const reflTexNode = texture(placeholderReflTex);
  const uReflVP = uniform(new THREE.Matrix4());
  const uReflActive = uniform(0);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

  mat.colorNode = Fn(() => {
    const posW = positionWorld;
    const xz = vec2(posW.x, posW.z);
    const bedY = substrate.sampleHeightTex(xz);
    const depth = uWater.x.sub(bedY);
    Discard(depth.lessThan(-0.02));

    const sunLeft = opts.sunAt ? opts.sunAt(xz) : float(1);
    const obstacle = opts.obstacleAt ? opts.obstacleAt(xz) : float(0);
    const skyVis = canopy.skyAt(xz);
    const windDir = normalize(vec2(uWindTime.x, uWindTime.y).add(vec2(1e-4, 0)));
    const windSpeed = max(uWindTime.z, float(0.4));
    const timeS = uWindTime.w;
    const rippleAmp = uWater.z;
    const snowAmt = clamp(uWater.w, float(0), float(1));
    const iceMask = smoothstep(float(0.32), float(0.72), snowAmt.add(smoothstep(float(0.8), float(0), depth).mul(0.22)));

    // 5-octave downwind + cross-chop + capillary shimmer normal spectrum damped along shorelines & ice.
    const shoreDamp = smoothstep(float(0), float(0.45), depth).mul(float(1).sub(iceMask.mul(0.85)));
    const shelterDamp = mix(float(0.6), float(1), skyVis);
    const waveGain = rippleAmp.mul(shoreDamp).mul(shelterDamp);
    const crossDir = vec2(windDir.y.negate(), windDir.x);

    const k1 = normalize(windDir.mul(0.92).add(crossDir.mul(0.18)));
    const k2 = normalize(windDir.mul(0.68).sub(crossDir.mul(0.72)));
    const k3 = normalize(windDir.mul(0.42).add(crossDir.mul(0.91)));
    const k4 = normalize(windDir.mul(-0.35).add(crossDir.mul(0.94)));
    const k5 = normalize(windDir.mul(0.84).sub(crossDir.mul(0.54)));

    const p1 = dot(xz, k1).mul(1.65).sub(timeS.mul(windSpeed).mul(0.88)).add(sin(dot(xz, crossDir).mul(0.19)).mul(1.65));
    const p2 = dot(xz, k2).mul(2.9).sub(timeS.mul(1.55)).add(cos(dot(xz, windDir).mul(0.23)).mul(1.35));
    const p3 = dot(xz, k3).mul(5.1).add(timeS.mul(2.05)).add(sin(xz.x.mul(0.37).sub(xz.y.mul(0.29))).mul(1.1));
    const p4 = dot(xz, k4).mul(8.6).sub(timeS.mul(2.85));
    const p5 = dot(xz, k5).mul(14.5).add(timeS.mul(3.4));

    const s1 = cos(p1).mul(0.042);
    const s2 = cos(p2).mul(0.03);
    const s3 = cos(p3).mul(0.02);
    const s4 = sin(p4).mul(0.013);
    const s5 = sin(p5).mul(0.008);

    const toCamW = cameraPosition.sub(posW);
    const camDistW = length(toCamW);
    const farWaveDamp = float(1).sub(smoothstep(float(42), float(175), camDistW).mul(0.72));
    const slopeXZ = k1.mul(s1).add(k2.mul(s2)).add(k3.mul(s3)).add(k4.mul(s4)).add(k5.mul(s5));
    const nWater = normalize(vec3(slopeXZ.x.mul(waveGain).mul(farWaveDamp), float(1), slopeXZ.y.mul(waveGain).mul(farWaveDamp)));

    const viewDir = toCamW.div(max(camDistW, float(1e-4)));
    const ndv = clamp(dot(nWater, viewDir), float(0), float(1));
    const fresnel = float(0.02).add(float(0.98).mul(pow(float(1).sub(ndv), float(5))));

    // Beer-Lambert column absorption, shallow wave bed refraction shimmer & translucent littoral glow.
    const absorb = float(1).sub(exp(depth.negate().div(max(uWater.y, float(0.1)))));
    const shallowZone = smoothstep(float(0.65), float(0.02), depth);
    const swashRefract = clamp(dot(slopeXZ, vec2(uSun.x, uSun.z)).mul(7.5), float(-0.2), float(0.28)).mul(shallowZone).mul(sunLeft);
    const scatterGlow = sunLeft.mul(shallowZone).mul(0.045);

    const bodyCol = mix(uShallow, uDeep, clamp(absorb, float(0), float(1)))
      .mul(mix(uShadeTint.mul(skyVis), uSunTint, sunLeft.mul(0.65).add(0.2)))
      .add(uShallow.mul(scatterGlow.add(swashRefract.mul(0.14))));

    // Planar reflection lookup distorted by wave normals, fading cleanly only in outermost 2% border.
    const skyFallback = opts.sky
      ? opts.sky.color(reflect(viewDir.negate(), nWater) as unknown as Vec3, 0.05).mul(skyVis)
      : mix(uDeep.mul(0.85), uShadeTint.mul(0.68).add(uSunTint.mul(0.12)), fresnel.mul(0.75)).mul(skyVis);
    const clipR = uReflVP.mul(vec4(posW, 1));
    const ndcX = clipR.x.div(max(abs(clipR.w), float(1e-4)));
    const ndcY = clipR.y.div(max(abs(clipR.w), float(1e-4)));
    const baseReflUv = vec2(ndcX.mul(0.5).add(0.5), float(0.5).sub(ndcY.mul(0.5)));
    const edgeVig = smoothstep(float(0.0), float(0.024), min(min(baseReflUv.x, float(1).sub(baseReflUv.x)), min(baseReflUv.y, float(1).sub(baseReflUv.y))));
    const distort = vec2(nWater.x.mul(0.05), nWater.z.mul(0.05)).mul(shoreDamp).mul(edgeVig);
    const reflUv = clamp(baseReflUv.add(distort), vec2(0.002), vec2(0.998));
    const planarSample = reflTexNode.sample(reflUv).rgb;
    const skyRefl = mix(skyFallback, planarSample, clamp(uReflActive.mul(edgeVig), float(0), float(1)));
    const waterLit = mix(bodyCol, skyRefl, fresnel.mul(0.92));

    // Dual-lobe solar sparkle + shoreline & boulder/root intersection meniscus foam.
    const halfVec = normalize(uSun.add(viewDir));
    const ndh = max(dot(nWater, halfVec), float(0));
    const sunGlint = pow(ndh, float(420)).mul(3.6).add(pow(ndh, float(44)).mul(0.22));
    const sunPath = sunGlint.mul(sunLeft).mul(float(1).sub(iceMask.mul(0.88)));

    const windChop = smoothstep(float(3.2), float(9.5), windSpeed);
    const frothNoise = sin(xz.x.mul(5.3).add(xz.y.mul(4.7)).add(timeS.mul(1.4)))
      .mul(cos(xz.y.mul(6.1).sub(xz.x.mul(3.9)).sub(timeS.mul(1.1))))
      .mul(0.5)
      .add(0.5);
    const swashPhase = sin(depth.mul(95).sub(timeS.mul(2.1)).add(frothNoise.mul(3.2))).mul(0.5).add(0.5);
    const shoreLine = max(
      smoothstep(float(0.028), float(0.002), depth),
      smoothstep(float(0.075), float(0.008), depth).mul(pow(swashPhase, float(6))).mul(0.42),
    );
    const obsLine = smoothstep(float(0.45), float(0.85), obstacle).mul(smoothstep(float(0.06), float(0.004), depth));
    const shoreFoam = max(shoreLine, obsLine.mul(0.8))
      .mul(smoothstep(float(0.35), float(0.82), frothNoise))
      .mul(mix(float(0.025), float(0.14), windChop))
      .mul(float(1).sub(iceMask));
    const liquid = waterLit.add(uSunTint.mul(sunPath)).add(vec3(shoreFoam));

    // Shore-first winter ice sheet with multi-scale crystal mottling & frost specular.
    const iceFine = sin(xz.x.mul(2.7).sub(xz.y.mul(2.3))).mul(cos(xz.y.mul(3.1).add(xz.x.mul(1.9)))).mul(0.5).add(0.5);
    const iceNoise = sin(xz.x.mul(0.9).add(xz.y.mul(0.7))).mul(cos(xz.y.mul(1.4).sub(xz.x.mul(1.1)))).mul(0.35).add(0.5).add(iceFine.mul(0.15));
    const iceAlb = mix(vec3(0.7, 0.8, 0.9), vec3(0.89, 0.93, 0.98), clamp(iceNoise, float(0), float(1)));
    const iceGlint = pow(ndh, float(64)).mul(0.22).mul(sunLeft);
    const iceLit = iceAlb.mul(mix(uShadeTint.mul(skyVis), uSunTint, sunLeft.mul(0.75).add(0.15))).add(uSunTint.mul(iceGlint));

    const col = mix(liquid, iceLit, iceMask);
    const liquidAlpha = clamp(smoothstep(float(-0.015), float(0.06), depth).mul(mix(float(0.38), float(0.96), smoothstep(float(0.04), float(0.85), depth))), float(0), float(0.97));
    const borderDist = min(float(half).sub(abs(posW.x)), float(half).sub(abs(posW.z)));
    const edgeFeather = inlandBasin
      ? smoothstep(float(2.5), float(16.0), borderDist)
      : smoothstep(float(1.5), float(15.0), borderDist);
    const alpha = clamp(mix(liquidAlpha, float(0.98), iceMask).mul(edgeFeather), float(0), float(0.98));
    return vec4(atmosphere.air(col, posW) as Vec3, alpha);
  })() as unknown as Vec4;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "biome-water";
  mesh.frustumCulled = false;

  return {
    mesh,
    level,
    hasSurface,
    bounds,
    setReflection(tex, viewProj, active) {
      reflTexNode.value = tex ?? placeholderReflTex;
      uReflVP.value.copy(viewProj);
      uReflActive.value = active && tex ? 1 : 0;
    },
    update(sun, sunTint, shadeTint, wind, timeS, snow = 0) {
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uWindTime.value.set(wind[0], wind[1], wind[2], timeS);
      uWater.value.w = Math.min(1, Math.max(0, snow));
    },
    dispose() {
      reflTexNode.value = placeholderReflTex;
      placeholderReflTex.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
