// Multi-scale world shadows & obstacle map packed into a single filterable RGBA8 DataTexture:
//   R: tree crown (LightVolume) + analytic trunk cylinder shadow stripes
//   G: heightfield ray-marched mountain/dune/karst shadows + solid rock (cliff & erratic) cast shadows
//   B: encoded upwind blocker height hBlocker for 3D ridge/cliff shadows on tree trunks & crowns
//   A: solid rock & root-collar proximity mask for waterline intersection foam

import * as THREE from "three/webgpu";
import { Fn, abs, bitXor, clamp, cos, dot, floor, float, fract, int, ivec2, length, log2, max, min, mix, select, shiftRight, sin, smoothstep, step, storage, texture, textureLoad, uint, uniform, vec2, vec3, vec4 } from "three/tsl";
import { TREE_STRIDE, type TreeSpecies, type Trees } from "webgpu-trees";
import { ROCK_STRIDE, type RockSpecies } from "webgpu-rocks";
import { snapOrthoShadowCamera } from "webgpu-stage";
import { type BiomeSubstrate, type SubstrateBounds, type SubstrateGrid, type TerrainShape, evalHorizonTerrainHeight } from "./substrate.ts";
import {
  VSM_CLIP_PAGE_COUNT,
  VSM_DEPTH_HALF,
  VSM_FLAG_DIRTY_RECENT,
  VSM_FLAG_RESIDENT,
  VSM_HALF_EXTENTS,
  VSM_PAGE_ACTIVE_RES,
  VSM_PAGE_BORDER,
  VSM_PAGE_RES,
  VSM_PAGE_SIZES_M,
  VSM_PAGE_TABLE_WORDS,
  VSM_PHYS_TEX_H,
  VSM_PHYS_TEX_W,
  VSM_STATE_WORDS,
  VSM_VIRTUAL_PAGES,
  type VsmLightBasis,
} from "./vsmShadows.ts";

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
  readonly cascadeViewProj: THREE.Matrix4;
  readonly cascadeResolution: number;
  readonly cascadeEnabled: boolean;
  readonly cascadeReversedDepth: boolean;
  readonly vsmEnabled: boolean;
  readonly vsmPhysicalDepthTex: THREE.DepthTexture;
  readonly vsmPhysicalRt: THREE.RenderTarget;
  readonly vsmStateAttr: THREE.StorageBufferAttribute;
  readonly vsmStateData: Uint32Array;
  readonly vsmPageTableTex: THREE.DataTexture;
  readonly vsmBasisU: THREE.Vector3;
  readonly vsmBasisV: THREE.Vector3;
  readonly vsmOrigins: readonly THREE.Vector4[];
  readonly vsmDepthInfo: THREE.Vector4;
  readonly vsmCamPos: THREE.Vector3;
  readonly vsmCanopyTransmittance: boolean;
  readonly vsmDebugMode: number;
  readonly bounds: SubstrateBounds;
  readonly resolution: number;
  /** Ground-level sun visibility `(R * G)` blended with the active real-time shadow map (VSM 16K or 1536 near cascade). */
  groundSunAt(xz: Vec2, yWorld?: Float): Float;
  /** 3D world-space sun visibility `0..1` for trees (`ridge/gorge/cliff` + real-time shadow). */
  treeSunAt3d(at: Vec3): Float;
  /** Tight-bias real-time shadow + far canopy/ridge shadows for understory flora, logs & trunk brackets. */
  floraSunAt3d(at: Vec3, normal: Vec3): Float;
  /** Per-fragment direct-sun shadow factor (`0..1`) on near-tier bark & limbs. */
  woodSunAt3d(at: Vec3, normal: Vec3): Float;
  /** Branchless VSM debug overlay color (`vec4(rgb, alpha)`; alpha == 0 when debug mode is shaded). */
  vsmDebugColorAt(posW: Vec3): THREE.Node<"vec4">;
  /** Solid boulder, cliff, and root-collar proximity mask `[0..1]` for shoreline foam. */
  obstacleAt(xz: Vec2): Float;
  /** Update texel-snapped near cascade orthographic camera & view-projection uniforms for this frame. */
  updateCascadeCamera(camera: THREE.PerspectiveCamera, sun: THREE.Vector3, reversedDepth: boolean): void;
  /** Activate or update Stage 2 VSM shader uniforms & texture binding (`cascadeDepthNode` swaps to `vsmPhysicalDepthTex`). */
  setVsmActive(opts: {
    active: boolean;
    camPos: readonly [number, number, number];
    basis: VsmLightBasis;
    originsU: Int32Array;
    originsV: Int32Array;
    reversedDepth: boolean;
    canopyTransmittance: boolean;
    debugMode: number;
  }): void;
  /** Disable near cascade & VSM sampling (falls back cleanly to `shadowTex`). */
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
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: cascadeRenderDepthTex,
  });
  const cascadeSampleDepthTex = new THREE.DepthTexture(CASCADE_RES, CASCADE_RES);
  cascadeSampleDepthTex.type = THREE.FloatType;
  cascadeSampleDepthTex.generateMipmaps = false;
  const cascadeSampleRt = new THREE.RenderTarget(CASCADE_RES, CASCADE_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: cascadeSampleDepthTex,
  });
  const cascadeDepthNode = texture(cascadeSampleDepthTex);

  // Stage 2 Paged 16K x 16K VSM Physical Pool + Consolidated `vsmState` Storage Buffer (`+0` textures on BiomeGround!).
  const vsmPhysicalDepthTex = new THREE.DepthTexture(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H);
  vsmPhysicalDepthTex.type = THREE.FloatType;
  vsmPhysicalDepthTex.generateMipmaps = false;
  const vsmPhysicalRt = new THREE.RenderTarget(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: vsmPhysicalDepthTex,
  });
  const vsmStateData = new Uint32Array(VSM_STATE_WORDS);
  const vsmStateAttr = new THREE.StorageBufferAttribute(vsmStateData, 1);
  const vsmStateNode = storage(vsmStateAttr, "uint", VSM_STATE_WORDS).toReadOnly();
  const vsmPageTableBytes = new Uint8Array(VSM_PAGE_TABLE_WORDS * 4);
  for (let k = 0; k < VSM_PAGE_TABLE_WORDS; k++) vsmPageTableBytes[k * 4] = 255;
  const vsmPageTableTex = new THREE.DataTexture(
    vsmPageTableBytes,
    VSM_VIRTUAL_PAGES,
    VSM_CLIP_PAGE_COUNT / VSM_VIRTUAL_PAGES * 5,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  vsmPageTableTex.colorSpace = THREE.NoColorSpace;
  vsmPageTableTex.magFilter = THREE.NearestFilter;
  vsmPageTableTex.minFilter = THREE.NearestFilter;
  vsmPageTableTex.generateMipmaps = false;
  vsmPageTableTex.needsUpdate = true;

  const uVsmBasisU = uniform(new THREE.Vector3(1, 0, 0));
  const uVsmBasisV = uniform(new THREE.Vector3(0, 0, 1));
  const uVsmCamPos = uniform(new THREE.Vector3(0, 0, 0));
  /** `(zAnchor + depthHalf, 1 / (2 * depthHalf), vsmMode + revFlag, debugMode + canopyFlag)` */
  const uVsmDepth = uniform(new THREE.Vector4(VSM_DEPTH_HALF, 1 / (2 * VSM_DEPTH_HALF), 0, 0));
  const uVsmMode = uniform(0); // 0 = cascade/off, 1 = vsm active
  const uVsmCanopy = uniform(1); // 0 | 1
  const uVsmDebug = uniform(0); // 0..4
  const uVsmOrigins = VSM_HALF_EXTENTS.map((_, i) =>
    uniform(new THREE.Vector4(-64, -64, VSM_PAGE_SIZES_M[i], 1 / VSM_PAGE_SIZES_M[i])),
  );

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
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());

  const uArea = uniform(new THREE.Vector4(bounds.x0, bounds.z0, 1 / Math.max(1e-4, bounds.width), 1 / Math.max(1e-4, bounds.depth)));
  const uHeightRange = uniform(new THREE.Vector2(hMin, hSpan));
  const uWind = uniform(new THREE.Vector3(1, 0, 2));
  const uTime = uniform(0);

  const _camPosTmp = new THREE.Vector3();
  const _fwdTmp = new THREE.Vector3();
  const _focusTmp = new THREE.Vector3();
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

  const selectVsmOrigin = Fn(([clipF]: [Float]) =>
    select(
      clipF.lessThan(0.5),
      uVsmOrigins[0],
      select(
        clipF.lessThan(1.5),
        uVsmOrigins[1],
        select(clipF.lessThan(2.5), uVsmOrigins[2], select(clipF.lessThan(3.5), uVsmOrigins[3], uVsmOrigins[4])),
      ),
    ),
  );

  // Returns vec4(wordF32_bits_as_uint_via_data, residentF, lu, lv) — wait: return packed via two Fn calls or single vec4 + uint lookup!
  const evalVsmLookupFn = Fn(([posW, clipOffset]: [Vec3, Float]) => {
    const distV = length(posW.sub(uVsmCamPos)).toConst();
    const baseC = clamp(floor(log2(max(distV.mul(0.2), float(1.0)))), float(0), float(4)).toConst();
    const c = min(baseC.add(clipOffset), float(4.0)).toConst();
    const org = selectVsmOrigin(c).toConst();
    const pu = dot(posW, uVsmBasisU).mul(org.w).toConst();
    const pv = dot(posW, uVsmBasisV).mul(org.w).toConst();
    const wu = floor(pu).toConst();
    const wv = floor(pv).toConst();
    const inWin = wu
      .greaterThanEqual(org.x)
      .and(wu.lessThan(org.x.add(float(VSM_VIRTUAL_PAGES))))
      .and(wv.greaterThanEqual(org.y))
      .and(wv.lessThan(org.y.add(float(VSM_VIRTUAL_PAGES))))
      .toConst();
    const wrapU = uint(int(wu)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const wrapV = uint(int(wv)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const idx = uint(c).mul(uint(VSM_CLIP_PAGE_COUNT)).add(wrapV.mul(uint(VSM_VIRTUAL_PAGES))).add(wrapU).toConst();
    const word = vsmStateNode.element(select(inWin, idx, uint(0))).toConst();
    const resident = select(inWin.and(word.bitAnd(uint(VSM_FLAG_RESIDENT)).notEqual(uint(0))), float(1.0), float(0.0));
    // Encode idx if resident else 0, wait: we can return vec4(float(idx), resident, pu - wu, pv - wv) — idx <= 81919 is exact in f32!
    // Even better: encode (physY * 32 + physX) in x (< 512 exact!), (resident + ageAndDirty) in y!
    const physSlot = word.shiftRight(uint(5)).bitAnd(uint(15)).mul(uint(32)).add(word.bitAnd(uint(31)));
    return vec4(float(physSlot), resident, pu.sub(wu), pv.sub(wv));
  });

  const sampleCascadeTap = (posW: Vec3, extraBias: Float): Vec2 => {
    // Shared loop-free cascade + Stage 2 Paged 16K VSM receiver evaluation (exact 9 textureLoad calls, compact WGSL).
    const useVsm = uVsmMode.greaterThan(0.5).toConst();
    const rev = uCascadeInfo.y.greaterThan(0.5).toConst();

    // 1. Legacy 1536x1536 cascade coordinates
    const clipC = uCascadeVP.mul(vec4(posW, 1)).toConst();
    const uvC = vec2(clipC.x.mul(0.5).add(0.5), float(0.5).sub(clipC.y.mul(0.5))).toConst();
    const zRecC = clipC.z.toConst();
    const boxDist = max(abs(clipC.x), abs(clipC.y)).mul(uCascadeInfo.w);
    const inRangeC = float(1)
      .sub(smoothstep(float(38.0), float(46.5), boxDist))
      .mul(uCascadeInfo.x)
      .mul(step(float(0.002), zRecC))
      .mul(step(zRecC, float(0.998)))
      .toConst();
    const biasC = extraBias.add(float(0.0028).mul(float(1).sub(clamp(uSunY, float(0.1), float(1))))).toConst();
    const stC = uvC.mul(float(CASCADE_RES)).toConst();

    // 2. Stage 2 VSM primary + 1-level fallback clipmap lookup (2 Fn calls, branchless)
    const l0 = evalVsmLookupFn(posW, float(0.0)).toConst();
    const l1 = evalVsmLookupFn(posW, float(1.0)).toConst();
    const use0 = l0.y.greaterThan(0.5).toConst();
    const hasWin = use0.or(l1.y.greaterThan(0.5)).toConst();
    const winSlotF = select(use0, l0.x, l1.x).toConst();
    const lu = clamp(select(use0, l0.z, l1.z), float(0.0), float(1.0)).toConst();
    const lv = clamp(select(use0, l0.w, l1.w), float(0.0), float(1.0)).toConst();
    const physSlotU = uint(winSlotF).toConst();
    const physX = physSlotU.bitAnd(uint(31)).toConst();
    const physY = physSlotU.shiftRight(uint(5)).toConst();
    const minPxV = vec2(float(physX.mul(uint(VSM_PAGE_RES))), float(physY.mul(uint(VSM_PAGE_RES)))).toConst();
    const maxPxV = minPxV.add(float(VSM_PAGE_RES - 1)).toConst();
    const stV = minPxV.add(float(VSM_PAGE_BORDER)).add(vec2(lu, lv).mul(float(VSM_PAGE_ACTIVE_RES))).toConst();
    const zStdV = uVsmDepth.x.sub(dot(posW, uSunDir)).mul(uVsmDepth.y).toConst();
    const zRecV = select(rev, float(1).sub(zStdV), zStdV).toConst();
    const inRangeV = select(hasWin, float(1), float(0))
      .mul(step(float(0.002), zRecV))
      .mul(step(zRecV, float(0.998)))
      .toConst();
    const distV = length(posW.sub(uVsmCamPos)).toConst();
    const c0 = clamp(floor(log2(max(distV.mul(0.2), float(1.0)))), float(0), float(4)).toConst();
    const winC = select(use0, c0, min(c0.add(1.0), float(4.0))).toConst();
    const pageSizeV = float(1.0).mul(select(winC.lessThan(0.5), float(1), select(winC.lessThan(1.5), float(2), select(winC.lessThan(2.5), float(4), select(winC.lessThan(3.5), float(8), float(16)))))).toConst();
    const biasV = extraBias
      .mul(0.26)
      .add(float(0.00018).mul(pageSizeV).mul(float(2.0).sub(clamp(uSunY, float(0.15), float(1)))))
      .toConst();

    // 3. Mux coordinates ONCE into `let` consts before the 9 textureLoad calls
    const st = select(useVsm, stV, stC).toConst();
    const minPx = select(useVsm, minPxV, vec2(0.0)).toConst();
    const maxPx = select(useVsm, maxPxV, vec2(CASCADE_RES - 1)).toConst();
    const zRec = select(useVsm, zRecV, zRecC).toConst();
    const bias = select(useVsm, biasV, biasC).toConst();
    const inRange = select(useVsm, inRangeV, inRangeC).toConst();

    const ic = floor(st).toConst();
    const f = fract(st).toConst();
    const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5).toConst();
    const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x))).toConst();
    const wx2 = f.x.mul(f.x).mul(0.5).toConst();
    const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5).toConst();
    const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y))).toConst();
    const wy2 = f.y.mul(f.y).mul(0.5).toConst();

    const tapAt = (ox: number, oy: number): Float => {
      const clampedPx = clamp(ic.add(vec2(ox, oy)), minPx, maxPx);
      const zTex = textureLoad(cascadeDepthNode, ivec2(clampedPx), int(0)).r.toConst();
      return select(rev, step(zTex, zRec.add(bias)), step(zRec.sub(bias), zTex));
    };

    const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
    const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
    const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
    const pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2)).toConst();

    // 4. Porous-canopy Beer-Lambert transmittance from consolidated `vsmState` (0 textures, 0 loops)
    const tx = uint(clamp(floor(lu.mul(64.0)), float(0), float(63))).toConst();
    const ty = uint(clamp(floor(lv.mul(64.0)), float(0), float(63))).toConst();
    const tWordIdx = select(
      useVsm.and(uVsmCanopy.greaterThan(0.5)).and(hasWin),
      uint(VSM_PAGE_TABLE_WORDS).add(physSlotU.mul(uint(1024))).add(ty.mul(uint(16))).add(tx.shiftRight(uint(2))),
      uint(0),
    );
    const tWord = vsmStateNode.element(tWordIdx);
    const byteShift = tx.bitAnd(uint(3)).mul(uint(8));
    const canTrans = select(
      useVsm.and(uVsmCanopy.greaterThan(0.5)).and(hasWin),
      float(tWord.shiftRight(byteShift).bitAnd(uint(255))).div(255.0),
      float(0.0),
    );
    const vis = pcf.add(float(1.0).sub(pcf).mul(canTrans));

    return vec2(vis, inRange);
  };

  const vsmDebugColorFn = Fn(([posW]: [Vec3]) => {
    const active = uVsmMode.greaterThan(0.5).and(uVsmDebug.greaterThan(0.5)).toConst();
    const distV = length(posW.sub(uVsmCamPos)).toConst();
    const c0 = clamp(floor(log2(max(distV.mul(0.2), float(1.0)))), float(0), float(4)).toConst();
    const org = selectVsmOrigin(c0).toConst();
    const pu = dot(posW, uVsmBasisU).mul(org.w).toConst();
    const pv = dot(posW, uVsmBasisV).mul(org.w).toConst();
    const wuF = floor(pu).toConst();
    const wvF = floor(pv).toConst();
    const lu = pu.sub(wuF).toConst();
    const lv = pv.sub(wvF).toConst();
    const inWin = wuF
      .greaterThanEqual(org.x)
      .and(wuF.lessThan(org.x.add(float(VSM_VIRTUAL_PAGES))))
      .and(wvF.greaterThanEqual(org.y))
      .and(wvF.lessThan(org.y.add(float(VSM_VIRTUAL_PAGES))))
      .toConst();
    const wrapU = uint(int(wuF)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const wrapV = uint(int(wvF)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const idx = uint(c0).mul(uint(VSM_CLIP_PAGE_COUNT)).add(wrapV.mul(uint(VSM_VIRTUAL_PAGES))).add(wrapU).toConst();
    const word = vsmStateNode.element(select(active.and(inWin), idx, uint(0))).toConst();
    const hasWin = inWin.and(word.bitAnd(uint(VSM_FLAG_RESIDENT)).notEqual(uint(0))).toConst();

    const clipCol = select(
      c0.lessThan(0.5),
      vec3(0.15, 0.85, 0.95),
      select(
        c0.lessThan(1.5),
        vec3(0.22, 0.92, 0.34),
        select(
          c0.lessThan(2.5),
          vec3(0.96, 0.84, 0.16),
          select(c0.lessThan(3.5), vec3(0.98, 0.44, 0.14), vec3(0.86, 0.22, 0.92)),
        ),
      ),
    ).toConst();
    const h = bitXor(uint(int(wuF)).mul(uint(73856093)), uint(int(wvF)).mul(uint(19349663)).bitXor(uint(c0).mul(uint(83492791))));
    const h2 = bitXor(h, shiftRight(h, uint(15))).mul(uint(0x7feb352d)).toConst();
    const pageColRaw = vec3(
      float(h2.bitAnd(uint(255))).div(255.0).mul(0.75).add(0.18),
      float(shiftRight(h2, uint(8)).bitAnd(uint(255))).div(255.0).mul(0.75).add(0.18),
      float(shiftRight(h2, uint(16)).bitAnd(uint(255))).div(255.0).mul(0.75).add(0.18),
    );
    const borderDist = min(min(lu, float(1).sub(lu)), min(lv, float(1).sub(lv))).toConst();
    const gridLine = float(1.0).sub(smoothstep(float(0.0), float(0.025), borderDist)).toConst();
    const pageCol = select(hasWin, mix(pageColRaw, vec3(0.04, 0.04, 0.05), gridLine.mul(0.7)), vec3(0.16, 0.06, 0.08));

    const heat = float(word.shiftRight(uint(12)).bitAnd(uint(255))).div(255.0);
    const dirtyNow = word.bitAnd(uint(VSM_FLAG_DIRTY_RECENT)).notEqual(uint(0));
    const heatCol = select(
      hasWin,
      select(dirtyNow, vec3(1.0, 0.25, 0.12), mix(vec3(0.08, 0.22, 0.65), vec3(0.15, 0.92, 0.45), heat)),
      vec3(0.08, 0.08, 0.1),
    );

    const physSlotT = word.shiftRight(uint(5)).bitAnd(uint(15)).mul(uint(32)).add(word.bitAnd(uint(31))).toConst();
    const txT = uint(clamp(floor(lu.mul(64.0)), float(0), float(63))).toConst();
    const tyT = uint(clamp(floor(lv.mul(64.0)), float(0), float(63))).toConst();
    const transVal = float(
      vsmStateNode
        .element(
          select(
            active.and(hasWin),
            uint(VSM_PAGE_TABLE_WORDS).add(physSlotT.mul(uint(1024))).add(tyT.mul(uint(16))).add(txT.shiftRight(uint(2))),
            uint(0),
          ),
        )
        .shiftRight(txT.bitAnd(uint(3)).mul(uint(8)))
        .bitAnd(uint(255)),
    ).div(255.0);
    const transCol = mix(vec3(0.06, 0.08, 0.18), vec3(0.95, 0.92, 0.25), transVal);

    const chosen = select(
      uVsmDebug.lessThan(1.5),
      mix(clipCol, vec3(0.05), gridLine.mul(0.35)),
      select(uVsmDebug.lessThan(2.5), pageCol, select(uVsmDebug.lessThan(3.5), heatCol, transCol)),
    );
    return select(active, vec4(chosen, float(0.88)), vec4(0, 0, 0, 0));
  });
  const vsmDebugColorAt = (posW: Vec3): THREE.Node<"vec4"> => vsmDebugColorFn(posW);

  const sampleShadowTex = (xz: Vec2) => {
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    return shadowNode.sample(uv).level(float(0));
  };

  const groundSunAt = (xz: Vec2, yWorld?: Float): Float => {
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
    const wLen = max(length(uWind.xy), float(1e-4));
    const wDir = uWind.xy.div(wLen);
    // Gentle stationary-anchored canopy breeze tremor (zero at calm wind; no wave ripples).
    const swayAmp = clamp(uWind.z.mul(0.004), float(0), float(0.04));
    const gustPhase = xz.x.mul(0.31).add(xz.y.mul(0.23)).sub(uTime.mul(uWind.z.mul(0.28)));
    const swayWorld = wDir
      .mul(sin(gustPhase).mul(swayAmp))
      .add(vec2(wDir.y.negate(), wDir.x).mul(cos(gustPhase.mul(1.6)).mul(0.5).mul(swayAmp)));
    const uvSway = clamp(uv.add(vec2(swayWorld.x.mul(uArea.z), swayWorld.y.mul(uArea.w))), vec2(0.001), vec2(0.999));
    const s = shadowNode.sample(uvSway).level(float(0));
    const farSun = s.r.mul(s.g);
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

  const floraSunAt3d = (at: Vec3, normal: Vec3): Float => {
    const xz = vec2(at.x, at.z);
    const uv = clamp(vec2(xz.x.sub(uArea.x).mul(uArea.z), xz.y.sub(uArea.y).mul(uArea.w)), vec2(0.001), vec2(0.999));
    const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
    const s = sampleShadowTex(xz);
    const farSun = s.r.mul(s.g);
    const hBlocker = uHeightRange.x.add(s.b.mul(uHeightRange.y));
    const ridgeVis = smoothstep(hBlocker.sub(2.2), hBlocker.add(1.8), at.y);
    const pBiased = at.add(normal.mul(0.05)).add(uSunDir.mul(0.025));
    const casc = sampleCascadeTap(pBiased, float(0.0018));
    return mix(float(1), mix(farSun, casc.x.mul(ridgeVis), casc.y), inside);
  };

  const woodSunAt3d = (at: Vec3, normal: Vec3): Float => {
    const casc = sampleCascadeTap(at.add(normal.mul(0.14)), float(0.0022));
    return mix(float(1), casc.x, casc.y);
  };

  const obstacleAt = (xz: Vec2): Float => sampleShadowTex(xz).a;

  return {
    shadowTex,
    cascadeRt,
    cascadeSampleRt,
    cascadeRenderDepthTex,
    cascadeSampleDepthTex,
    cascadeCamera,
    cascadeCullCamera,
    cascadeViewProj: uCascadeVP.value,
    cascadeResolution: CASCADE_RES,
    get cascadeEnabled() {
      return uCascadeInfo.value.x > 0.5 || uVsmMode.value > 0.5;
    },
    get cascadeReversedDepth() {
      return uCascadeInfo.value.y > 0.5;
    },
    get vsmEnabled() {
      return uVsmMode.value > 0.5;
    },
    vsmPhysicalDepthTex,
    vsmPhysicalRt,
    vsmStateAttr,
    vsmStateData,
    vsmPageTableTex,
    vsmBasisU: uVsmBasisU.value,
    vsmBasisV: uVsmBasisV.value,
    vsmOrigins: uVsmOrigins.map((u) => u.value),
    vsmDepthInfo: uVsmDepth.value,
    vsmCamPos: uVsmCamPos.value,
    get vsmCanopyTransmittance() {
      return uVsmCanopy.value > 0.5;
    },
    get vsmDebugMode() {
      return uVsmDebug.value;
    },
    bounds,
    resolution: res,
    groundSunAt,
    treeSunAt3d,
    floraSunAt3d,
    woodSunAt3d,
    vsmDebugColorAt,
    obstacleAt,
    updateCascadeCamera(camera, sun, reversedDepth) {
      cascadeDepthNode.value = cascadeSampleDepthTex;
      uVsmMode.value = 0;
      uVsmDebug.value = 0;
      _sunTmp.copy(sun).normalize();
      uSunDir.value.copy(_sunTmp);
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

      snapOrthoShadowCamera({
        camera: cascadeCamera,
        sunDir: _sunTmp,
        focus: _focusTmp,
        halfExtent: CASCADE_HALF_M,
        resolution: CASCADE_RES,
        distance: 92,
        reversedDepth,
        outViewProj: uCascadeVP.value,
        outSnappedFocus: _focusTmp,
      });

      cascadeCullCamera.position.copy(_focusTmp).addScaledVector(_sunTmp, 96);
      cascadeCullCamera.up.copy(cascadeCamera.up);
      cascadeCullCamera.lookAt(_focusTmp);
      cascadeCullCamera.updateMatrixWorld(true);
      cascadeCullCamera.updateProjectionMatrix();

      uCascadeInfo.value.set(1, reversedDepth ? 1 : 0, 1 / CASCADE_RES, CASCADE_HALF_M);
      uSunY.value = _sunTmp.y;
    },
    setVsmActive({ active, camPos, basis, originsU, originsV, reversedDepth, canopyTransmittance, debugMode }) {
      if (!active) {
        uVsmMode.value = 0;
        uVsmDebug.value = 0;
        cascadeDepthNode.value = cascadeSampleDepthTex;
        return;
      }
      cascadeDepthNode.value = vsmPhysicalDepthTex;
      uVsmMode.value = 1;
      uVsmCanopy.value = canopyTransmittance ? 1 : 0;
      uVsmDebug.value = debugMode;
      uVsmCamPos.value.set(camPos[0], camPos[1], camPos[2]);
      uSunDir.value.set(basis.sunDir[0], basis.sunDir[1], basis.sunDir[2]).normalize();
      uSunY.value = uSunDir.value.y;
      uVsmBasisU.value.set(basis.basisU[0], basis.basisU[1], basis.basisU[2]);
      uVsmBasisV.value.set(basis.basisV[0], basis.basisV[1], basis.basisV[2]);
      uVsmDepth.value.set(
        basis.zAnchor + VSM_DEPTH_HALF,
        1 / (2 * VSM_DEPTH_HALF),
        canopyTransmittance ? 1 : 0,
        debugMode,
      );
      for (let c = 0; c < uVsmOrigins.length; c++) {
        uVsmOrigins[c].value.set(originsU[c], originsV[c], VSM_PAGE_SIZES_M[c], 1 / VSM_PAGE_SIZES_M[c]);
      }
      uCascadeInfo.value.set(1, reversedDepth ? 1 : 0, 1 / CASCADE_RES, CASCADE_HALF_M);
    },
    disableCascade() {
      uCascadeInfo.value.x = 0;
      uVsmMode.value = 0;
      uVsmDebug.value = 0;
      cascadeDepthNode.value = cascadeSampleDepthTex;
    },
    setObjects(treesArr, rocksArr) {
      curTrees = treesArr;
      curRocks = rocksArr;
      obstaclesDirty = true;
      lastSun.set(0, -1, 0);
    },
    update(sun, treesObj, foliageRetention, wind, timeS) {
      uSunDir.value.copy(sun).normalize();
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
      vsmPhysicalRt.dispose();
      vsmPhysicalDepthTex.dispose();
      vsmStateAttr.dispose();
      vsmPageTableTex.dispose();
      cascadeRt.dispose();
      cascadeSampleRt.dispose();
      cascadeRenderDepthTex.dispose();
      cascadeSampleDepthTex.dispose();
      shadowTex.dispose();
    },
  };
}
