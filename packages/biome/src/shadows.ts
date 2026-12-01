// Multi-scale world shadows & obstacle map packed into a single filterable RGBA8 DataTexture:
//   R: tree crown (LightVolume) + analytic trunk cylinder shadow stripes
//   G: heightfield ray-marched mountain/dune/karst shadows + solid rock (cliff & erratic) cast shadows
//   B: encoded upwind blocker height hBlocker for 3D ridge/cliff shadows on tree trunks & crowns
//   A: solid rock & root-collar proximity mask for waterline intersection foam

import * as THREE from "three/webgpu";
import { abs, clamp, cos, floor, float, fract, int, ivec2, length, max, mix, select, sin, smoothstep, step, texture, textureLoad, uniform, vec2, vec3, vec4 } from "three/tsl";
import { TREE_STRIDE, type TreeSpecies, type Trees } from "webgpu-trees";
import { ROCK_STRIDE, type RockSpecies } from "webgpu-rocks";
import { type BiomeSubstrate, type SubstrateGrid, type TerrainShape, evalHorizonTerrainHeight } from "./substrate.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

const CASCADE_RES = 1536;
const CASCADE_HALF_M = 48;

export interface HeightfieldRayResult {
  /** Sun transmittance `0..1` along ray against terrain heightfield. */
  terrainSun: number;
  /** World Y height of the shadow-casting ray plane at `(x, z)` from upwind blockers. */
  blockerHeight: number;
}

export interface BiomeShadows {
  readonly shadowTex: THREE.DataTexture;
  readonly cascadeRt: THREE.RenderTarget;
  readonly cascadeSampleRt: THREE.RenderTarget;
  readonly cascadeRenderDepthTex: THREE.DepthTexture;
  readonly cascadeSampleDepthTex: THREE.DepthTexture;
  readonly cascadeCamera: THREE.OrthographicCamera;
  readonly cascadeCullCamera: THREE.PerspectiveCamera;
  readonly resolution: number;
  /** Ground-level sun visibility `(R * G)` blended with the real-time 2048x2048 near shadow cascade (`0..50 m`). */
  groundSunAt(xz: Vec2, yWorld?: Float): Float;
  /** 3D world-space sun visibility `0..1` for trees (`ridge/gorge/cliff` + real-time near cascade). */
  treeSunAt3d(at: Vec3): Float;
  /** Per-fragment direct-sun shadow factor (`0..1`) on near-tier bark & limbs (`0..48 m` near cascade only). */
  woodSunAt3d(at: Vec3, normal: Vec3): Float;
  /** Solid boulder, cliff, and root-collar proximity mask `[0..1]` for shoreline foam. */
  obstacleAt(xz: Vec2): Float;
  /** Update texel-snapped near cascade orthographic camera & view-projection uniforms for this frame. */
  updateCascadeCamera(camera: THREE.PerspectiveCamera, sun: THREE.Vector3, reversedDepth: boolean): void;
  /** Disable near cascade sampling (falls back cleanly to `shadowTex`). */
  disableCascade(): void;
  /** Update dynamic tree/rock obstacles after sandbox mutations. */
  setObjects(trees: Float32Array, rocks: Float32Array): void;
  /** Bake shadow map if sun angle, wind, or foliage retention shifted noticeably. */
  update(sun: THREE.Vector3, treesObj: Trees, foliageRetention: number, wind: readonly [number, number, number], timeS: number): void;
  dispose(): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function fastBilinearHeight(grid: SubstrateGrid, x: number, z: number): number {
  const { nx, nz, x0, z0, cell, heights } = grid;
  const fx = (x - x0) / cell;
  const fz = (z - z0) / cell;
  const i0 = Math.max(0, Math.min(nx - 2, fx | 0));
  const j0 = Math.max(0, Math.min(nz - 2, fz | 0));
  const tx = fx - i0;
  const tz = fz - j0;
  const idx = j0 * nx + i0;
  const a = heights[idx];
  const b = heights[idx + 1];
  const c = heights[idx + nx];
  const d = heights[idx + nx + 1];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

/**
 * Pure-CPU heightfield shadow ray-march toward `sun` across both hero `grid` and outer 5.5 km horizon terrain.
 */
export function evalHeightfieldRayShadow(opts: {
  x: number;
  y: number;
  z: number;
  sun: readonly [number, number, number];
  grid: SubstrateGrid;
  shape: TerrainShape;
  half: number;
  waterLevel?: number;
  maxDist?: number;
  steps?: number;
}): HeightfieldRayResult {
  const { x, y, z, sun, grid, shape, half, waterLevel } = opts;
  const sLen = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const sx = sun[0] / sLen;
  const sy = sun[1] / sLen;
  const sz = sun[2] / sLen;

  if (sy <= 0.01) {
    return { terrainSun: 0.04, blockerHeight: y + 40 };
  }

  const maxDist = opts.maxDist ?? 260;
  const steps = Math.max(6, opts.steps ?? 24);
  const { x0, z0, width, depth } = grid;
  const x1 = x0 + width;
  const z1 = z0 + depth;
  const startY = y + 0.15;
  const invHorizon = 1 / Math.max(0.02, Math.hypot(sx, sz));

  let maxSlopeOver = -1;
  let blockerHeight = y - 10;

  for (let s = 1; s <= steps; s++) {
    const u = s / steps;
    const t = u * u * 0.85 * maxDist + u * 0.15 * maxDist;
    const rx = x + sx * t;
    const rz = z + sz * t;
    const rayY = startY + sy * t;

    const hSample =
      rx >= x0 && rx <= x1 && rz >= z0 && rz <= z1
        ? fastBilinearHeight(grid, rx, rz)
        : evalHorizonTerrainHeight(shape, rx, rz, half, waterLevel);

    const diff = hSample - rayY;
    const horiz = t * Math.hypot(sx, sz);
    const localBlocker = hSample - sy * horiz * invHorizon;
    if (localBlocker > blockerHeight) blockerHeight = localBlocker;

    const slopeOver = diff / Math.max(2.0, t);
    if (slopeOver > maxSlopeOver) maxSlopeOver = slopeOver;
  }

  if (maxSlopeOver <= 0) {
    return { terrainSun: 1, blockerHeight };
  }
  const terrainSun = clamp01(1 - maxSlopeOver * 11.5);
  return { terrainSun: 0.06 + 0.94 * terrainSun, blockerHeight };
}

/**
 * Compute unified heightfield + cliff/erratic + trunk + crown shadow map paired with TSL samplers.
 */
export function createBiomeShadows(opts: {
  grid: SubstrateGrid;
  substrate: BiomeSubstrate;
  shape: TerrainShape;
  waterLevel?: number;
  trees: Float32Array;
  treeSpecies: readonly TreeSpecies[];
  rocks: Float32Array;
  rockSpecies: readonly RockSpecies[];
  resolution?: number;
}): BiomeShadows {
  const { grid, substrate, shape, waterLevel, treeSpecies, rockSpecies } = opts;
  const bounds = substrate.bounds;
  const res = Math.max(128, Math.min(384, opts.resolution ?? Math.round(bounds.width)));
  const half = bounds.width * 0.5;

  let minH = Infinity;
  let maxH = -Infinity;
  for (let k = 0; k < grid.heights.length; k++) {
    const h = grid.heights[k];
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  const hMin = minH - 8;
  const hSpan = Math.max(24, maxH - minH + 64);

  const data = new Uint8Array(res * res * 4);
  data.fill(255);
  for (let k = 0; k < res * res; k++) {
    data[k * 4 + 2] = 0; // blocker height
    data[k * 4 + 3] = 0; // obstacle proximity
  }

  const shadowTex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
  shadowTex.colorSpace = THREE.NoColorSpace;
  shadowTex.magFilter = shadowTex.minFilter = THREE.LinearFilter;
  shadowTex.wrapS = shadowTex.wrapT = THREE.ClampToEdgeWrapping;
  shadowTex.generateMipmaps = false;
  shadowTex.needsUpdate = true;

  const shadowNode = texture(shadowTex);
  const cascadeRenderDepthTex = new THREE.DepthTexture(CASCADE_RES, CASCADE_RES);
  cascadeRenderDepthTex.type = THREE.FloatType;
  cascadeRenderDepthTex.generateMipmaps = false;
  const cascadeRt = new THREE.RenderTarget(CASCADE_RES, CASCADE_RES, {
    samples: 0,
    depthBuffer: true,
    depthTexture: cascadeRenderDepthTex,
  });
  const cascadeSampleDepthTex = new THREE.DepthTexture(CASCADE_RES, CASCADE_RES);
  cascadeSampleDepthTex.type = THREE.FloatType;
  cascadeSampleDepthTex.generateMipmaps = false;
  const cascadeSampleRt = new THREE.RenderTarget(CASCADE_RES, CASCADE_RES, {
    samples: 0,
    depthBuffer: true,
    depthTexture: cascadeSampleDepthTex,
  });
  const cascadeDepthNode = texture(cascadeSampleDepthTex);
  const cascadeCamera = new THREE.OrthographicCamera(
    -CASCADE_HALF_M,
    CASCADE_HALF_M,
    CASCADE_HALF_M,
    -CASCADE_HALF_M,
    1,
    190,
  );
  const cascadeCullCamera = new THREE.PerspectiveCamera(72, 1, 1, 165);
  const uCascadeVP = uniform(new THREE.Matrix4());
  /** `(enabled, reversedDepth, invRes, halfExtent)` */
  const uCascadeInfo = uniform(new THREE.Vector4(0, 1, 1 / CASCADE_RES, CASCADE_HALF_M));
  const uSunY = uniform(0.5);

  const uArea = uniform(new THREE.Vector4(bounds.x0, bounds.z0, 1 / Math.max(1e-4, bounds.width), 1 / Math.max(1e-4, bounds.depth)));
  const uHeightRange = uniform(new THREE.Vector2(hMin, hSpan));
  const uWind = uniform(new THREE.Vector3(1, 0, 2));
  const uTime = uniform(0);

  const _camPosTmp = new THREE.Vector3();
  const _fwdTmp = new THREE.Vector3();
  const _focusTmp = new THREE.Vector3();
  const _lightPosTmp = new THREE.Vector3();
  const _rightTmp = new THREE.Vector3();
  const _upTmp = new THREE.Vector3();
  const _sunTmp = new THREE.Vector3();

  let curTrees = opts.trees;
  let curRocks = opts.rocks;
  const obstacleA = new Uint8Array(res * res);
  let obstaclesDirty = true;

  interface TrunkSeg {
    x: number;
    y: number;
    z: number;
    top: number;
    rad: number;
  }
  interface SolidRock {
    x: number;
    y: number;
    z: number;
    h: number;
    r: number;
    topY: number;
  }

  let trunkSegs: TrunkSeg[] = [];
  let solidRocks: SolidRock[] = [];
  const terrainY = new Float32Array(res * res);
  const cellW = bounds.width / res;
  const cellD = bounds.depth / res;
  for (let j = 0; j < res; j++) {
    const gz = bounds.z0 + (j + 0.5) * cellD;
    for (let i = 0; i < res; i++) {
      const gx = bounds.x0 + (i + 0.5) * cellW;
      terrainY[j * res + i] = fastBilinearHeight(grid, gx, gz);
    }
  }

  const rebuildObstacles = () => {
    obstaclesDirty = false;
    obstacleA.fill(0);
    trunkSegs = [];
    solidRocks = [];

    const treeCount = Math.floor(curTrees.length / TREE_STRIDE);
    for (let t = 0; t < treeCount; t++) {
      const o = t * TREE_STRIDE;
      const tx = curTrees[o];
      const ty = curTrees[o + 1];
      const tz = curTrees[o + 2];
      const sp = treeSpecies[Math.round(curTrees[o + 3])];
      if (!sp) continue;
      const h = Number.isFinite(curTrees[o + 4]) && curTrees[o + 4] > 0 ? curTrees[o + 4] : sp.height;
      const cb = Number.isFinite(curTrees[o + 6]) && curTrees[o + 6] >= 0 ? curTrees[o + 6] : sp.crownBase;
      const tr = Number.isFinite(curTrees[o + 7]) && curTrees[o + 7] > 0 ? curTrees[o + 7] : sp.trunkRadius;
      trunkSegs.push({ x: tx, y: ty, z: tz, top: ty + Math.max(0.8, Math.min(h * 0.85, cb + 1.2)), rad: Math.max(0.08, tr * 1.3) });

      // Stamp subtle root-collar foam footprint only if trunk pierces the waterline (or when waterLevel is unset for tests).
      if (waterLevel === undefined || (ty <= waterLevel + 0.18 && ty >= waterLevel - 0.8)) {
        const colR = Math.max(0.6, tr * 2.4);
        const i0 = Math.max(0, Math.floor((tx - colR - bounds.x0) / cellW));
        const i1 = Math.min(res - 1, Math.ceil((tx + colR - bounds.x0) / cellW));
        const j0 = Math.max(0, Math.floor((tz - colR - bounds.z0) / cellD));
        const j1 = Math.min(res - 1, Math.ceil((tz + colR - bounds.z0) / cellD));
        for (let j = j0; j <= j1; j++) {
          const gz = bounds.z0 + (j + 0.5) * cellD;
          for (let i = i0; i <= i1; i++) {
            const gx = bounds.x0 + (i + 0.5) * cellW;
            const d = Math.hypot(gx - tx, gz - tz);
            if (d < colR) {
              const v = Math.round(clamp01(1 - d / colR) * 200);
              const k = j * res + i;
              if (v > obstacleA[k]) obstacleA[k] = v;
            }
          }
        }
      }
    }

    const rockCount = Math.floor(curRocks.length / ROCK_STRIDE);
    for (let r = 0; r < rockCount; r++) {
      const o = r * ROCK_STRIDE;
      const rx = curRocks[o];
      const ry = curRocks[o + 1];
      const rz = curRocks[o + 2];
      const sp = rockSpecies[Math.round(curRocks[o + 3])];
      if (!sp) continue;
      if (sp.archetype === "cliff" || sp.archetype === "erratic") {
        const rh = Number.isFinite(curRocks[o + 4]) ? curRocks[o + 4] : sp.height;
        const rr = Number.isFinite(curRocks[o + 5]) ? curRocks[o + 5] : sp.radius;
        const baseY = ry - rh * sp.embed;
        const topY = baseY + rh;
        solidRocks.push({ x: rx, y: baseY, z: rz, h: rh, r: rr, topY });

        // Only emergent cliffs & boulders breaking the waterline stamp obstacleA foam halos (never submerged cobbles/talus).
        if (waterLevel === undefined || (baseY < waterLevel + 0.12 && topY > waterLevel + 0.06)) {
          const foamR = rr * 1.08 + 0.18;
          const i0 = Math.max(0, Math.floor((rx - foamR - bounds.x0) / cellW));
          const i1 = Math.min(res - 1, Math.ceil((rx + foamR - bounds.x0) / cellW));
          const j0 = Math.max(0, Math.floor((rz - foamR - bounds.z0) / cellD));
          const j1 = Math.min(res - 1, Math.ceil((rz + foamR - bounds.z0) / cellD));
          for (let j = j0; j <= j1; j++) {
            const gz = bounds.z0 + (j + 0.5) * cellD;
            for (let i = i0; i <= i1; i++) {
              const gx = bounds.x0 + (i + 0.5) * cellW;
              const d = Math.hypot(gx - rx, gz - rz);
              if (d < foamR) {
                const v = Math.round(clamp01((1 - d / foamR) * 1.4) * 255);
                const k = j * res + i;
                if (v > obstacleA[k]) obstacleA[k] = v;
              }
            }
          }
        }
      }
    }
  };

  const lastSun = new THREE.Vector3(0, -1, 0);
  let lastRetention = -1;

  const bakeAll = (sunVec: THREE.Vector3, treesObj: Trees, foliageRetention: number) => {
    if (obstaclesDirty) rebuildObstacles();

    const sun = sunVec.clone().normalize();
    const sArr: [number, number, number] = [sun.x, sun.y, sun.z];

    // 1. Bake LightVolume canopy transmittance using `treesObj.bakeShade`.
    treesObj.bakeShade({
      x0: bounds.x0,
      z0: bounds.z0,
      width: bounds.width,
      depth: bounds.depth,
      cell: bounds.width / res,
    });
    const treeShadeImg = treesObj.shadeTexture.image as { data: Uint8Array; width: number; height: number };
    const tW = Math.max(1, treeShadeImg.width);
    const tH = Math.max(1, treeShadeImg.height);
    const tData = treeShadeImg.data;

    // Seed R with canopy transmittance, G with heightfield ray-marched terrain shadows, B with blocker height, A with obstacles.
    const rChannel = new Float32Array(res * res);
    const gChannel = new Float32Array(res * res);
    const blockers = new Float32Array(res * res);

    for (let j = 0; j < res; j++) {
      const gz = bounds.z0 + (j + 0.5) * cellD;
      const tj = Math.min(tH - 1, Math.floor((j / res) * tH));
      for (let i = 0; i < res; i++) {
        const gx = bounds.x0 + (i + 0.5) * cellW;
        const ti = Math.min(tW - 1, Math.floor((i / res) * tW));
        const k = j * res + i;
        rChannel[k] = (tData[(tj * tW + ti) * 4] ?? 255) / 255;

        const hr = evalHeightfieldRayShadow({
          x: gx,
          y: terrainY[k],
          z: gz,
          sun: sArr,
          grid,
          shape,
          half,
          waterLevel,
          maxDist: 220,
          steps: 20,
        });
        gChannel[k] = hr.terrainSun;
        blockers[k] = hr.blockerHeight;
      }
    }

    // 2. Analytic trunk shadow stripes + solid rock (cliff & erratic) cast shadows & 3D blocker height.
    if (sun.y > 0.03) {
      const slopeH = Math.hypot(sun.x, sun.z) / Math.max(0.05, sun.y);
      const sxH = sun.x / Math.max(0.05, sun.y);
      const szH = sun.z / Math.max(0.05, sun.y);

      for (const tr of trunkSegs) {
        const segH = tr.top - tr.y;
        const dx = -sxH * segH;
        const dz = -szH * segH;
        const minX = Math.min(tr.x, tr.x + dx) - tr.rad * 2.5;
        const maxX = Math.max(tr.x, tr.x + dx) + tr.rad * 2.5;
        const minZ = Math.min(tr.z, tr.z + dz) - tr.rad * 2.5;
        const maxZ = Math.max(tr.z, tr.z + dz) + tr.rad * 2.5;
        const i0 = Math.max(0, Math.floor((minX - bounds.x0) / cellW));
        const i1 = Math.min(res - 1, Math.ceil((maxX - bounds.x0) / cellW));
        const j0 = Math.max(0, Math.floor((minZ - bounds.z0) / cellD));
        const j1 = Math.min(res - 1, Math.ceil((maxZ - bounds.z0) / cellD));
        const segLen2 = dx * dx + dz * dz;
        if (segLen2 < 1e-4) continue;

        for (let j = j0; j <= j1; j++) {
          const gz = bounds.z0 + (j + 0.5) * cellD;
          for (let i = i0; i <= i1; i++) {
            const gx = bounds.x0 + (i + 0.5) * cellW;
            const px = gx - tr.x;
            const pz = gz - tr.z;
            const tProj = Math.min(1, Math.max(0, (px * dx + pz * dz) / segLen2));
            const cx = tr.x + dx * tProj;
            const cz = tr.z + dz * tProj;
            const dist = Math.hypot(gx - cx, gz - cz);
            const penumbra = tr.rad * (0.85 + tProj * 0.95);
            if (dist < penumbra * 1.45) {
              const shade = 0.22 + 0.78 * clamp01((dist - penumbra * 0.45) / (penumbra * 1.0));
              const k = j * res + i;
              rChannel[k] = Math.min(rChannel[k], rChannel[k] * shade + 0.08 * (1 - shade));
            }
          }
        }
      }

      for (const rk of solidRocks) {
        const dropH = rk.h * 1.15;
        const dx = -sxH * dropH;
        const dz = -szH * dropH;
        const rPad = rk.r * 1.35;
        const minX = Math.min(rk.x, rk.x + dx) - rPad;
        const maxX = Math.max(rk.x, rk.x + dx) + rPad;
        const minZ = Math.min(rk.z, rk.z + dz) - rPad;
        const maxZ = Math.max(rk.z, rk.z + dz) + rPad;
        const i0 = Math.max(0, Math.floor((minX - bounds.x0) / cellW));
        const i1 = Math.min(res - 1, Math.ceil((maxX - bounds.x0) / cellW));
        const j0 = Math.max(0, Math.floor((minZ - bounds.z0) / cellD));
        const j1 = Math.min(res - 1, Math.ceil((maxZ - bounds.z0) / cellD));
        const lenXZ = Math.hypot(dx, dz);
        const ux = lenXZ > 1e-4 ? dx / lenXZ : 0;
        const uz = lenXZ > 1e-4 ? dz / lenXZ : 0;

        for (let j = j0; j <= j1; j++) {
          const gz = bounds.z0 + (j + 0.5) * cellD;
          for (let i = i0; i <= i1; i++) {
            const gx = bounds.x0 + (i + 0.5) * cellW;
            const px = gx - rk.x;
            const pz = gz - rk.z;
            const along = px * ux + pz * uz;
            if (along < -rk.r * 0.65 || along > lenXZ + rk.r * 0.8) continue;
            // A rock does not shade its own footprint: its surface is sampled here, and would otherwise sit in
            // its own shadow (sun at most 16%, so every rock drew near black outside the near cascade). Its faces
            // turned from the sun are shaded by their own lighting; its shadow on the ground beyond stays.
            if (px * px + pz * pz < rk.r * rk.r * 0.85) continue;
            const perp = Math.abs(-px * uz + pz * ux);
            const tRatio = clamp01(along / Math.max(0.5, lenXZ));
            const widthAt = rk.r * (0.95 - tRatio * 0.32);
            if (perp < widthAt) {
              const edge = clamp01((widthAt - perp) / Math.max(0.35, widthAt * 0.45));
              const endFade = clamp01(1 - Math.max(0, along - lenXZ * 0.72) / Math.max(0.4, rk.r * 0.85));
              const shadowFactor = 1 - 0.84 * edge * endFade;
              const k = j * res + i;
              gChannel[k] = Math.min(gChannel[k], gChannel[k] * shadowFactor + 0.08 * (1 - shadowFactor));
              const rockBlockY = rk.topY - Math.max(0, along) / Math.max(0.05, slopeH);
              if (rockBlockY > blockers[k]) blockers[k] = rockBlockY;
            }
          }
        }
      }
    }

    for (let k = 0; k < res * res; k++) {
      data[k * 4] = Math.round(clamp01(rChannel[k]) * 255);
      data[k * 4 + 1] = Math.round(clamp01(gChannel[k]) * 255);
      data[k * 4 + 2] = Math.round(clamp01((blockers[k] - hMin) / hSpan) * 255);
      data[k * 4 + 3] = obstacleA[k];
    }
    shadowTex.needsUpdate = true;
    lastSun.copy(sun);
    lastRetention = foliageRetention;
  };

  const sampleCascadeTap = (posW: Vec3, extraBias: Float): Vec2 => {
    const clip = uCascadeVP.mul(vec4(posW, 1));
    const uvC = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
    const zRec = clip.z;
    const boxDist = max(abs(clip.x), abs(clip.y)).mul(uCascadeInfo.w);
    const inRange = float(1)
      .sub(smoothstep(float(38.0), float(46.5), boxDist))
      .mul(uCascadeInfo.x)
      .mul(step(float(0.002), zRec))
      .mul(step(zRec, float(0.998)));
    const bias = extraBias.add(float(0.0028).mul(float(1).sub(clamp(uSunY, float(0.1), float(1)))));

    // Deterministic, zero-noise C1 quadratic B-spline 3x3 PCF filter using textureLoad on the 2048x2048 DepthTexture.
    const st = uvC.mul(float(CASCADE_RES));
    const ic = floor(st);
    const f = fract(st);
    const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5);
    const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x)));
    const wx2 = f.x.mul(f.x).mul(0.5);
    const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5);
    const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y)));
    const wy2 = f.y.mul(f.y).mul(0.5);
    const rev = uCascadeInfo.y.greaterThan(0.5);

    const tapAt = (ox: number, oy: number): Float => {
      const clampedPx = clamp(ic.add(vec2(ox, oy)), vec2(0), vec2(CASCADE_RES - 1));
      const zTex = textureLoad(cascadeDepthNode, ivec2(clampedPx), int(0)).r;
      return select(rev, step(zTex, zRec.add(bias)), step(zRec.sub(bias), zTex));
    };

    const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
    const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
    const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
    const pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2));

    return vec2(pcf, inRange);
  };

  const sampleShadowTex = (xz: Vec2) => {
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    return shadowNode.sample(uv).level(float(0));
  };

  const groundSunAt = (xz: Vec2, yWorld?: Float): Float => {
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
    const s = shadowNode.sample(uv).level(float(0));
    const sBase = s.r;
    const penumbra = clamp(sBase.mul(float(1).sub(sBase)).mul(4), float(0), float(1));
    const wLen = max(length(uWind.xy), float(1e-4));
    const wDir = uWind.xy.div(wLen);
    // Gentle stationary-anchored canopy breeze tremor (no scrolling 2 m wave ripples across sunlit sand).
    const swayAmp = clamp(uWind.z.div(10), float(0.02), float(0.055));
    const gustPhase = xz.x.mul(0.31).add(xz.y.mul(0.23)).sub(uTime.mul(max(uWind.z, float(0.8))).mul(0.35));
    const swayWorld = wDir
      .mul(sin(gustPhase).mul(swayAmp))
      .add(vec2(wDir.y.negate(), wDir.x).mul(cos(gustPhase.mul(1.6)).mul(0.5).mul(swayAmp)));
    const uvSway = clamp(uv.add(vec2(swayWorld.x.mul(uArea.z), swayWorld.y.mul(uArea.w))), vec2(0.001), vec2(0.999));
    const sSway = shadowNode.sample(uvSway).level(float(0)).r;
    const canopySun = clamp(mix(sBase, sSway, penumbra.mul(0.65)), float(0), float(1));
    const farSun = canopySun.mul(s.g);
    const worldY = yWorld ?? substrate.sampleHeightTex(xz);
    const casc = sampleCascadeTap(vec3(xz.x, worldY, xz.y), float(0.0018));
    const nearSun = casc.x.mul(s.g);
    return mix(float(1), mix(farSun, nearSun, casc.y), inside);
  };

  const treeSunAt3d = (at: Vec3): Float => {
    const xz = vec2(at.x, at.z);
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
    const s = sampleShadowTex(xz);
    const hBlocker = uHeightRange.x.add(s.b.mul(uHeightRange.y));
    const ridgeVis = smoothstep(hBlocker.sub(2.2), hBlocker.add(1.8), at.y);
    return mix(float(1), ridgeVis, inside);
  };

  const woodSunAt3d = (at: Vec3, normal: Vec3): Float => {
    const casc = sampleCascadeTap(at.add(normal.mul(0.14)), float(0.0022));
    return mix(float(1), casc.x, casc.y);
  };

  const obstacleAt = (xz: Vec2): Float => sampleShadowTex(xz).a;

  const worldPerTexel = (CASCADE_HALF_M * 2) / CASCADE_RES;

  return {
    shadowTex,
    cascadeRt,
    cascadeSampleRt,
    cascadeRenderDepthTex,
    cascadeSampleDepthTex,
    cascadeCamera,
    cascadeCullCamera,
    resolution: res,
    groundSunAt,
    treeSunAt3d,
    woodSunAt3d,
    obstacleAt,
    updateCascadeCamera(camera, sun, reversedDepth) {
      _sunTmp.copy(sun).normalize();
      camera.getWorldDirection(_fwdTmp);
      // World position: the camera may sit inside a host's moving rig.
      camera.getWorldPosition(_camPosTmp);
      const fwdFlatLen = Math.hypot(_fwdTmp.x, _fwdTmp.z) || 1;
      const fx = _camPosTmp.x + (_fwdTmp.x / fwdFlatLen) * 18;
      const fz = _camPosTmp.z + (_fwdTmp.z / fwdFlatLen) * 18;
      const clampedX = Math.max(bounds.x0 + 10, Math.min(bounds.x0 + bounds.width - 10, fx));
      const clampedZ = Math.max(bounds.z0 + 10, Math.min(bounds.z0 + bounds.depth - 10, fz));
      const groundH = fastBilinearHeight(grid, clampedX, clampedZ);
      _focusTmp.set(clampedX, groundH + 4, clampedZ);

      // Build light basis and snap focus to exact texel increments to prevent shadow swimming.
      _lightPosTmp.copy(_focusTmp).addScaledVector(_sunTmp, 92);
      cascadeCamera.position.copy(_lightPosTmp);
      cascadeCamera.up.set(0, 1, 0);
      if (Math.abs(_sunTmp.y) > 0.96) cascadeCamera.up.set(0, 0, -1);
      cascadeCamera.lookAt(_focusTmp);
      cascadeCamera.updateMatrixWorld(true);
      cascadeCamera.matrixWorld.extractBasis(_rightTmp, _upTmp, _fwdTmp);

      const projX = _focusTmp.dot(_rightTmp);
      const projY = _focusTmp.dot(_upTmp);
      const snapX = Math.round(projX / worldPerTexel) * worldPerTexel - projX;
      const snapY = Math.round(projY / worldPerTexel) * worldPerTexel - projY;
      _focusTmp.addScaledVector(_rightTmp, snapX).addScaledVector(_upTmp, snapY);
      _lightPosTmp.copy(_focusTmp).addScaledVector(_sunTmp, 92);

      cascadeCamera.position.copy(_lightPosTmp);
      cascadeCamera.lookAt(_focusTmp);
      cascadeCamera.coordinateSystem = THREE.WebGPUCoordinateSystem;
      (cascadeCamera as unknown as { _reversedDepth: boolean })._reversedDepth = reversedDepth;
      cascadeCamera.updateProjectionMatrix();
      cascadeCamera.updateMatrixWorld(true);

      cascadeCullCamera.position.copy(_focusTmp).addScaledVector(_sunTmp, 96);
      cascadeCullCamera.up.copy(cascadeCamera.up);
      cascadeCullCamera.lookAt(_focusTmp);
      cascadeCullCamera.updateMatrixWorld(true);
      cascadeCullCamera.updateProjectionMatrix();

      uCascadeVP.value.multiplyMatrices(cascadeCamera.projectionMatrix, cascadeCamera.matrixWorldInverse);
      uCascadeInfo.value.set(1, reversedDepth ? 1 : 0, 1 / CASCADE_RES, CASCADE_HALF_M);
      uSunY.value = _sunTmp.y;
    },
    disableCascade() {
      uCascadeInfo.value.x = 0;
    },
    setObjects(treesArr, rocksArr) {
      curTrees = treesArr;
      curRocks = rocksArr;
      obstaclesDirty = true;
      lastSun.set(0, -1, 0);
    },
    update(sun, treesObj, foliageRetention, wind, timeS) {
      uWind.value.set(wind[0], wind[1], wind[2]);
      uTime.value = timeS;
      if (
        lastSun.y < -0.5 ||
        lastSun.distanceTo(sun) > 0.012 ||
        Math.abs(foliageRetention - lastRetention) > 0.08
      ) {
        bakeAll(sun, treesObj, foliageRetention);
      }
    },
    dispose() {
      cascadeRt.dispose();
      cascadeSampleRt.dispose();
      cascadeRenderDepthTex.dispose();
      cascadeSampleDepthTex.dispose();
      shadowTex.dispose();
    },
  };
}
