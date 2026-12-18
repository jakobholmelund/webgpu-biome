// Phase 4: Three-Tier Multi-Elevation Hydrology Rendering
//   1. Monotonic flowing river ribbon meshes along Layer 0 splines with bank skirts & rapids foam
//   2. Variable-elevation alpine lake / glacial tarn basin surfaces
//   3. Infinite sea-level ocean clipmap skirt with Schlick Fresnel & Beer-Lambert optics

import * as THREE from "three/webgpu";
import {
  add,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  mul,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sub,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { SEA_LEVEL_M, sampleMacroField } from "./macro.ts";
import { type LakeBasin, type RiverSegment, queryHydrologyForBounds } from "./riverGraph.ts";
import { type Layer1TileAtlas } from "./tileAtlas.ts";

export interface BuiltWaterGeometry {
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Build monotonic downhill river ribbon triangles with lateral bank-embedded skirts
 * and `(flowDirX, flowDirZ, flowSpeed, foamFactor)` attributes.
 */
export function buildRiverRibbonGeometry(
  segments: readonly RiverSegment[],
  originWorldX: number,
  originWorldZ: number,
): BuiltWaterGeometry {
  const positions: number[] = [];
  const flows: number[] = []; // flowDirX, flowDirZ, flowSpeed, foamFactor
  const indices: number[] = [];

  for (const seg of segments) {
    const dirX = seg.flowDirX;
    const dirZ = seg.flowDirZ;
    const perpX = -dirZ;
    const perpZ = dirX;
    const halfW = Math.max(1.4, seg.widthM * 0.56);
    const bankW = halfW + 1.4; // tucks into carved channel sides
    const flowSpeed = Math.min(4.8, 0.85 + Math.sqrt(Math.max(0, seg.slope)) * 12);
    const foam = seg.isRapid ? 0.85 : Math.min(0.45, Math.max(0, seg.slope - 0.01) * 18);

    const lx0 = seg.x0 - originWorldX;
    const lz0 = seg.z0 - originWorldZ;
    const lx1 = seg.x1 - originWorldX;
    const lz1 = seg.z1 - originWorldZ;

    // Ensure strict monotonic downhill vertex height (y0 >= y1), lifted +0.25 m above coarse clipmap beds
    const y0 = Math.max(seg.y0, seg.y1) + 0.25;
    const y1 = Math.min(seg.y0, seg.y1) + 0.25;

    // 4 cross-section vertices per end: left-skirt (-bankW, y-0.85), left-edge (-halfW, y), right-edge (+halfW, y), right-skirt (+bankW, y-0.85)
    const base = positions.length / 3;
    const pushRow = (cx: number, cy: number, cz: number, edgeFoam: number) => {
      positions.push(
        cx - perpX * bankW, cy - 0.85, cz - perpZ * bankW,
        cx - perpX * halfW, cy, cz - perpZ * halfW,
        cx + perpX * halfW, cy, cz + perpZ * halfW,
        cx + perpX * bankW, cy - 0.85, cz + perpZ * bankW,
      );
      flows.push(
        dirX, dirZ, flowSpeed, Math.min(1, foam + 0.25 + edgeFoam),
        dirX, dirZ, flowSpeed, foam + edgeFoam * 0.35,
        dirX, dirZ, flowSpeed, foam + edgeFoam * 0.35,
        dirX, dirZ, flowSpeed, Math.min(1, foam + 0.25 + edgeFoam),
      );
    };

    pushRow(lx0, y0, lz0, 0.08);
    pushRow(lx1, y1, lz1, 0.08);

    for (let col = 0; col < 3; col++) {
      const a = base + col;
      const b = base + col + 1;
      const c = base + 4 + col;
      const d = base + 4 + col + 1;
      // Right-handed +Y upward normal: (b - a) = +perp, (c - a) = +flowDir -> +perp x +dir = +Y
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

/** Build triangulated multi-elevation alpine lake / tarn surfaces at exact `lake.waterY`. */
export function buildLakeBasinGeometry(
  lakes: readonly LakeBasin[],
  originWorldX: number,
  originWorldZ: number,
): BuiltWaterGeometry {
  const positions: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];
  const segs = 24;

  for (const lake of lakes) {
    const cx = lake.centerX - originWorldX;
    const cz = lake.centerZ - originWorldZ;
    const y = lake.waterY;
    const c = Math.cos(lake.yaw);
    const s = Math.sin(lake.yaw);
    const centerIdx = positions.length / 3;

    positions.push(cx, y, cz);
    flows.push(0.2, 0.1, 0.18, 0.0);

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const px = Math.cos(a) * (lake.radiusX + 1.8);
      const pz = Math.sin(a) * (lake.radiusZ + 1.8);
      const rx = px * c - pz * s;
      const rz = px * s + pz * c;
      positions.push(cx + rx, y - 0.15, cz + rz);
      flows.push(0.2, 0.1, 0.18, 0.28);
    }

    for (let i = 0; i < segs; i++) {
      indices.push(centerIdx, centerIdx + 2 + i, centerIdx + 1 + i);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

/** Build radial sea-level ocean mesh extending out to `radiusM`. */
export function buildOceanSkirtGeometry(radiusM = 7680): BuiltWaterGeometry {
  const rings = [0, 96, 360, 1200, 3200, radiusM];
  const segs = 48;
  const positions: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const rad = rings[r];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      positions.push(Math.cos(a) * rad, SEA_LEVEL_M - 0.14, Math.sin(a) * rad);
      flows.push(0.85, 0.52, 0.45, 0.06);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < segs; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

export interface RiverWaterEnv {
  timeS: number;
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  skyZenithTint: readonly [number, number, number];
  skyHorizonTint: readonly [number, number, number];
  waterTint: readonly [number, number, number];
  waterAbsorb: readonly [number, number, number];
}

export interface EndlessWaterSystem {
  readonly group: THREE.Group;
  readonly riverMesh: THREE.Mesh;
  readonly lakeMesh: THREE.Mesh;
  readonly oceanMesh: THREE.Mesh;
  readonly regionRadiusM: number;
  rebuildIfNeeded(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    force?: boolean,
  ): boolean;
  update(camWorldX: number, camWorldZ: number, originWorldX: number, originWorldZ: number, env: RiverWaterEnv): void;
  getStats(): { riverSegments: number; lakes: number; oceanVisible: boolean };
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

/**
 * Create the unified WebGPU water system combining monotonic river ribbons,
 * alpine lake basins, and the infinite sea-level ocean skirt.
 */
export function createEndlessWaterSystem(atlas: Layer1TileAtlas, regionRadiusM = 2800): EndlessWaterSystem {
  const group = new THREE.Group();
  group.name = "endless-water-system";

  const uTime = uniform(0);
  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uCamWorldXZ = uniform(new THREE.Vector2(0, 0));
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.6, 0.5).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.2, 1.08, 0.9));
  const uSkyZenith = uniform(new THREE.Vector3(0.14, 0.34, 0.68));
  const uSkyHorizon = uniform(new THREE.Vector3(0.55, 0.68, 0.85));
  const uWaterTint = uniform(new THREE.Vector3(0.06, 0.24, 0.26));

  const buildWaterMaterial = (isRiver: boolean): THREE.MeshStandardNodeMaterial => {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });

    const aFlow = attribute("aFlow", "vec4");
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const flowDir = vec2(aFlow.x, aFlow.y);
    const flowSpeed = aFlow.z;
    const foamAttr = aFlow.w;

    const dist = length(sub(vec2(wx, wz), uCamWorldXZ));
    const rippleFade = exp(mul(dist, float(-0.0055)));

    const advect = mul(flowDir, mul(flowSpeed, uTime));
    const waveCoordA = sub(vec2(mul(wx, float(0.24)), mul(wz, float(0.24))), mul(advect, float(1.1)));
    const waveCoordB = add(vec2(mul(wx, float(0.58)), mul(wz, float(0.58))), mul(advect, float(0.8)));

    const rx = mul(
      add(
        mul(cos(add(waveCoordA.x, mul(waveCoordA.y, float(0.37)))), float(0.05)),
        mul(sin(sub(mul(waveCoordB.x, float(0.6)), waveCoordB.y)), float(0.025)),
      ),
      rippleFade,
    );
    const rz = mul(
      add(
        mul(sin(sub(waveCoordA.y, mul(waveCoordA.x, float(0.41)))), float(0.05)),
        mul(cos(add(waveCoordB.y, mul(waveCoordB.x, float(0.55)))), float(0.025)),
      ),
      rippleFade,
    );
    const nrm = normalize(vec3(rx, float(1), rz));
    mat.normalNode = nrm;

    const viewDir = normalize(sub(cameraPosition, positionWorld));
    const nDotV = clamp(dot(nrm, viewDir), float(0), float(1));
    const fresnel = add(float(0.04), mul(float(0.90), pow(sub(float(1), nDotV), float(5))));

    // Preserve cool upper-sky zenith reflection and prevent sunset tint from turning bays muddy brown
    const zenithRefl = max(uSkyZenith, vec3(0.16, 0.34, 0.62));
    const horizRefl = mix(vec3(0.24, 0.39, 0.58), uSkyHorizon, float(0.55));
    const reflCol = mix(horizRefl, zenithRefl, clamp(nDotV, float(0), float(1)));

    const halfVec = normalize(add(uSunDir, viewDir));
    const nDotH = max(float(0), dot(nrm, halfVec));
    const broadSheen = mul(uSunTint, mul(pow(nDotH, float(64)), float(0.28)));
    const tightGlint = mul(uSunTint, mul(pow(nDotH, float(isRiver ? 280 : 380)), float(1.15)));
    const glint = mul(add(broadSheen, tightGlint), add(float(0.22), mul(float(0.78), rippleFade)));

    // Turbulent rapid whitewater + bank foam (faded cleanly over range to prevent Nyquist stripes)
    const foamOct1 = sin(add(mul(waveCoordA.x, float(0.9)), mul(waveCoordA.y, float(0.7))));
    const foamOct2 = cos(sub(mul(waveCoordA.x, float(1.5)), mul(waveCoordA.y, float(1.2))));
    const foamNoise = add(float(0.5), mul(float(0.5), add(mul(foamOct1, float(0.6)), mul(foamOct2, float(0.4)))));
    const rapidFoam = clamp(mul(mul(foamAttr, rippleFade), smoothstep(float(0.25), float(0.85), foamNoise)), float(0), float(0.85));

    const oceanDeepAbsorb = vec3(0.014, 0.088, 0.185);
    const riverCleanTint = mix(uWaterTint, vec3(0.025, 0.145, 0.215), float(0.38));
    const baseTint = isRiver ? riverCleanTint : mix(oceanDeepAbsorb, uWaterTint, float(0.25));
    const waterBody = mul(baseTint, add(float(0.48), mul(float(0.52), max(float(0.22), uSunDir.y))));
    let surf = mix(waterBody, reflCol, fresnel);
    surf = add(surf, glint);
    surf = mix(surf, vec3(0.88, 0.92, 0.95), rapidFoam);

    const farHaze = clamp(sub(float(1), exp(mul(dist, float(-0.00018)))), float(0), float(0.88));
    surf = mix(surf, horizRefl, farHaze);

    mat.colorNode = surf;
    mat.opacityNode = isRiver ? float(0.92) : float(0.95);
    if (!isRiver) {
      // Gently displace ocean to follow camera XZ smoothly in vertex shader
      mat.positionNode = vec3(
        add(positionLocal.x, sub(uCamWorldXZ.x, uOrigin.x)),
        positionLocal.y,
        add(positionLocal.z, sub(uCamWorldXZ.y, uOrigin.y)),
      );
    }
    return mat;
  };

  const riverMat = buildWaterMaterial(true);
  const lakeMat = buildWaterMaterial(true);
  const oceanMat = buildWaterMaterial(false);

  const initRiver = buildRiverRibbonGeometry([], 0, 0);
  const initLake = buildLakeBasinGeometry([], 0, 0);
  const oceanBuilt = buildOceanSkirtGeometry(7680);

  const riverMesh = new THREE.Mesh(initRiver.geometry, riverMat);
  riverMesh.name = "endless-rivers";
  riverMesh.frustumCulled = false;

  const lakeMesh = new THREE.Mesh(initLake.geometry, lakeMat);
  lakeMesh.name = "endless-lakes";
  lakeMesh.frustumCulled = false;

  const oceanMesh = new THREE.Mesh(oceanBuilt.geometry, oceanMat);
  oceanMesh.name = "endless-ocean";
  oceanMesh.frustumCulled = false;

  group.add(riverMesh, lakeMesh, oceanMesh);

  let lastBuildOriginX = 0;
  let lastBuildOriginZ = 0;
  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastRiverSegCount = 0;
  let lastLakeCount = 0;
  let disposed = false;

  const rebuildIfNeeded = (
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    force = false,
  ): boolean => {
    if (disposed) return false;
    const movedSinceBuild = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
    const originChanged = originWorldX !== lastBuildOriginX || originWorldZ !== lastBuildOriginZ;
    if (!force && !originChanged && movedSinceBuild < 480) {
      return false;
    }

    lastCenterX = camWorldX;
    lastCenterZ = camWorldZ;
    lastBuildOriginX = originWorldX;
    lastBuildOriginZ = originWorldZ;

    const hydro = queryHydrologyForBounds(
      camWorldX - regionRadiusM,
      camWorldZ - regionRadiusM,
      camWorldX + regionRadiusM,
      camWorldZ + regionRadiusM,
      atlas.config,
      atlas.getBasinCache(),
      200,
    );

    const groundAt = (wx: number, wz: number): number =>
      atlas.sampleAt(wx, wz, false)?.height ?? sampleMacroField(wx, wz, atlas.config).baseElevationM;

    const groundedSegs = hydro.segments.filter((seg) => {
      const g0 = groundAt(seg.x0, seg.z0);
      const g1 = groundAt(seg.x1, seg.z1);
      return seg.y0 <= g0 + 0.9 && seg.y1 <= g1 + 0.9 && seg.y0 > SEA_LEVEL_M - 0.5 && seg.y1 > SEA_LEVEL_M - 0.5;
    });
    const groundedLakes = hydro.lakes.filter((lake) => lake.waterY <= groundAt(lake.centerX, lake.centerZ) + 1.5);

    const nextRiver = buildRiverRibbonGeometry(groundedSegs, originWorldX, originWorldZ);
    riverMesh.geometry.dispose();
    riverMesh.geometry = nextRiver.geometry;
    riverMesh.visible = groundedSegs.length > 0;
    lastRiverSegCount = groundedSegs.length;

    const nextLake = buildLakeBasinGeometry(groundedLakes, originWorldX, originWorldZ);
    lakeMesh.geometry.dispose();
    lakeMesh.geometry = nextLake.geometry;
    lakeMesh.visible = groundedLakes.length > 0;
    lastLakeCount = groundedLakes.length;
    return true;
  };

  return {
    group,
    riverMesh,
    lakeMesh,
    oceanMesh,
    regionRadiusM,
    rebuildIfNeeded,
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, env) {
      if (disposed) return;
      uTime.value = env.timeS;
      uOrigin.value.set(originWorldX, originWorldZ);
      uCamWorldXZ.value.set(camWorldX, camWorldZ);
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uSkyZenith.value.set(env.skyZenithTint[0], env.skyZenithTint[1], env.skyZenithTint[2]);
      uSkyHorizon.value.set(env.skyHorizonTint[0], env.skyHorizonTint[1], env.skyHorizonTint[2]);
      uWaterTint.value.set(env.waterTint[0], env.waterTint[1], env.waterTint[2]);

      rebuildIfNeeded(camWorldX, camWorldZ, originWorldX, originWorldZ, false);
    },
    getStats() {
      return { riverSegments: lastRiverSegCount, lakes: lastLakeCount, oceanVisible: oceanMesh.visible };
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 6, textures: 0 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      riverMesh.geometry.dispose();
      lakeMesh.geometry.dispose();
      oceanMesh.geometry.dispose();
      riverMat.dispose();
      lakeMat.dispose();
      oceanMat.dispose();
    },
  };
}
