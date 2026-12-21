// Pass 3 (UE 5.9-inspired Physical Gorge Hydrology):
//   - High-density continuous river ribbon (`~0.85 m` lateral / `~3.2 m` longitudinal)
//     across the carved 2.4 km gorge main river, Chapter 3 stepped boulder weir,
//     48 m Emerald Plunge Pool, and northern tributary creek.
//   - ~420 real 3D submerged & emergent `webgpu-rocks` river boulders.
//   - 512x512 2D obstacle-aware flow/Froude/V-wake field `(velX, velZ, froudeFoam, boulderWake)`.
//   - Optical Beer-Lambert emerald-slate refraction + dual-layer solar caustics over
//     submerged boulders & cobbles, half-res planar reflection blended with a 128-bearing
//     local gorge-wall/canopy skyline table + Hillaire SkyViewLUT, aerated whitewater foam,
//     and 32 drifting 3D volumetric gorge river-mist ribbons.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  abs,
  atan,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { ROCK_SPECIES, type Rocks, createRocks } from "webgpu-rocks";
import {
  HERO_GORGE_HALF_M,
  HERO_GORGE_SIZE_M,
  type HeroGorgeDem,
  type RiverSamplePoint,
  getHeroGorgeRiverNetwork,
  queryHeroGorgeRiver,
} from "./heroGorgeTerrain.ts";
import { clamp01, hash2f, lerp } from "./noise.ts";
import { sampleSkyViewLutTsl } from "./volumetricSky.ts";
import type { EndlessVsmShadows } from "./vsmWorldShadows.ts";
import type { HeroGorgeWorldShadows } from "./heroGorgeShadows.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export const HERO_GORGE_FLOW_RES = 512;
export const HERO_GORGE_SKYLINE_BINS = 128;

export interface HeroGorgeRiverBoulder {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly waterY: number;
  readonly radius: number;
  readonly height: number;
  readonly submerged: boolean;
}

export interface HeroGorgeWaterGeometryStats {
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly minWaterY: number;
  readonly maxWaterY: number;
}

export interface HeroGorgeWaterSystem {
  readonly group: THREE.Group;
  readonly waterMesh: THREE.Mesh;
  readonly mistMesh: THREE.Mesh;
  readonly riverRocks: Rocks;
  readonly boulders: readonly HeroGorgeRiverBoulder[];
  readonly flowTex: THREE.DataTexture;
  readonly skylineTex: THREE.DataTexture;
  readonly reflRt: THREE.RenderTarget;
  readonly reflCam: THREE.PerspectiveCamera;
  readonly stats: HeroGorgeWaterGeometryStats;
  readonly boulderCount: number;
  setSkyViewTexture(tex: THREE.Texture | null): void;
  setGroundShadowTexture(tex: THREE.Texture | null): void;
  setBeerShadowTexture(
    tex: THREE.Texture | null,
    bsmBasis?: {
      right: readonly [number, number, number];
      up: readonly [number, number, number];
      halfExtent: number;
      halfExtentV: number;
      cloudMidM?: number;
    },
  ): void;
  updatePlanarReflection(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    sceneRoot: THREE.Object3D,
    hiddenForRefl: ReadonlyArray<THREE.Object3D | null | undefined>,
    onClipY: (clipY: number) => void,
    localWaterY: number,
  ): void;
  update(
    camera: THREE.PerspectiveCamera,
    sunDir: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    timeS: number,
    mistStrength: number,
    wetness: number,
    renderer?: THREE.WebGPURenderer,
  ): void;
  getGpuResourceCounts(): { buffers: number; textures: number };
  dispose(): void;
}

const hash2 = (x: number, z: number, seed: number): number =>
  hash2f(Math.floor(x * 17.3), Math.floor(z * 17.3), seed);

/**
 * Build a smooth high-density water-surface ribbon mesh along one river polyline,
 * widening into lateral bank skirts (`+2.2 m`) so water seals cleanly into carved DEM banks.
 */
export function buildHeroGorgeRiverRibbon(
  pts: readonly RiverSamplePoint[],
  crossSteps = 12,
  bankSkirtM = 2.4,
  mouthFadeM = 0,
): { geometry: THREE.BufferGeometry; stats: HeroGorgeWaterGeometryStats } {
  const pos: number[] = [];
  const flowAttr: number[] = []; // (tx, tz, slopeFoam, poolMask)
  const mouthAlpha: number[] = [];
  const idx: number[] = [];
  const cols = crossSteps + 1;
  const totalS = pts.length > 0 ? pts[pts.length - 1].s : 0;
  let minWaterY = Infinity;
  let maxWaterY = -Infinity;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.waterY < minWaterY) minWaterY = p.waterY;
    if (p.waterY > maxWaterY) maxWaterY = p.waterY;

    const nx = -p.tz;
    const nz = p.tx;
    // Slight elevation boost (+0.08 m) guarantees water surface cleanly clears interpolated 1.17 m cobble lips.
    const y = p.waterY + 0.08;
    const halfSpan = p.halfWidth + bankSkirtM;
    const slopeFoam = clamp01((p.slope - 0.028) * 18.0);
    const poolMask = p.poolDepth >= 3.2 ? clamp01((p.poolDepth - 2.8) / 1.5) : 0;
    const mA = mouthFadeM > 0 ? clamp01((totalS - p.s) / mouthFadeM) : 1.0;

    for (let c = 0; c <= crossSteps; c++) {
      const u = (c / crossSteps) * 2 - 1; // -1..+1
      const lat = u * halfSpan;
      pos.push(p.x + nx * lat, y, p.z + nz * lat);
      flowAttr.push(p.tx, p.tz, slopeFoam, poolMask);
      mouthAlpha.push(mA);
    }

    if (i > 0) {
      const rowA = (i - 1) * cols;
      const rowB = i * cols;
      for (let c = 0; c < crossSteps; c++) {
        const a = rowA + c;
        const b = a + 1;
        const d = rowB + c;
        const e = d + 1;
        // Upward (+Y) winding: (b - a) x (d - a) = N x T = (0, +1, 0)
        idx.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("aFlow", new THREE.Float32BufferAttribute(flowAttr, 4));
  geo.setAttribute("aMouthAlpha", new THREE.Float32BufferAttribute(mouthAlpha, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    stats: {
      vertexCount: pos.length / 3,
      triangleCount: idx.length / 3,
      minWaterY: Number.isFinite(minWaterY) ? minWaterY : 0,
      maxWaterY: Number.isFinite(maxWaterY) ? maxWaterY : 0,
    },
  };
}

/** Merge two indexed river ribbon geometries into a single zero-overhead draw call. */
function mergeRiverGeometries(
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const pa = a.getAttribute("position").array as Float32Array;
  const pb = b.getAttribute("position").array as Float32Array;
  const fa = a.getAttribute("aFlow").array as Float32Array;
  const fb = b.getAttribute("aFlow").array as Float32Array;
  const ma = a.getAttribute("aMouthAlpha").array as Float32Array;
  const mb = b.getAttribute("aMouthAlpha").array as Float32Array;
  const ia = a.getIndex()!.array;
  const ib = b.getIndex()!.array;

  const pos = new Float32Array(pa.length + pb.length);
  pos.set(pa, 0);
  pos.set(pb, pa.length);

  const flw = new Float32Array(fa.length + fb.length);
  flw.set(fa, 0);
  flw.set(fb, fa.length);

  const mth = new Float32Array(ma.length + mb.length);
  mth.set(ma, 0);
  mth.set(mb, ma.length);

  const base = pa.length / 3;
  const idx = new Uint32Array(ia.length + ib.length);
  for (let i = 0; i < ia.length; i++) idx[i] = ia[i];
  for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + base;

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("aFlow", new THREE.BufferAttribute(flw, 4));
  out.setAttribute("aMouthAlpha", new THREE.BufferAttribute(mth, 1));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  a.dispose();
  b.dispose();
  return out;
}

/**
 * Scatter `380-460` real 3D submerged & emergent river boulders (concentrated in Chapter 1
 * Slot Rapids, Chapter 3 stepped Boulder Weir, shallow riffles, and Emerald Plunge Pool margins).
 */
export function planHeroGorgeRiverBoulders(
  dem: HeroGorgeDem,
  seed: number,
  targetCount = 430,
): { boulders: HeroGorgeRiverBoulder[]; packed: Float32Array } {
  const net = getHeroGorgeRiverNetwork();
  const boulders: HeroGorgeRiverBoulder[] = [];
  const packedList: number[] = [];
  const pts = net.main;

  for (let i = 3; i < pts.length - 4 && boulders.length < targetCount; i++) {
    const pt = pts[i];
    const isSlot = i < 75;
    const isWeir = pt.z > -120 && pt.z < 140 && pt.x > 330;
    const isPool = pt.poolDepth >= 3.2;
    const spawnProb = isWeir ? 0.96 : isSlot ? 0.85 : isPool ? 0.45 : 0.62;

    const tries = isWeir ? 3 : isSlot ? 2 : 1;
    for (let k = 0; k < tries && boulders.length < targetCount; k++) {
      const h0 = hash2(i * 1.13 + k * 7.1, k * 2.7, seed + 1201);
      const h1 = hash2(i * 0.71, k * 5.3 + i * 0.2, seed + 1217);
      const h2 = hash2(i * 0.37 + k, i * 1.9, seed + 1231);
      if (h0 > spawnProb) continue;

      // In pools keep boulders clustered near banks so the emerald mirror center stays dramatic!
      const u = isPool
        ? (h1 < 0.5 ? -1 : 1) * (0.58 + h2 * 0.40)
        : (h1 * 2 - 1) * (isWeir ? 0.92 : 0.84);
      const nx = -pt.tz;
      const nz = pt.tx;
      const bx = pt.x + nx * u * pt.halfWidth;
      const bz = pt.z + nz * u * pt.halfWidth;
      const bedY = dem.sampleHeight(bx, bz);

      const radius = isWeir ? 1.1 + h2 * 1.55 : isSlot ? 0.85 + h2 * 1.4 : 0.65 + h2 * 1.05;
      // Mix emergent wet rapids boulders (~55%) with shallowly submerged optical boulders (~45%)!
      const submerged = isWeir ? h0 < 0.30 : h0 < 0.48;
      const targetTopY = submerged
        ? pt.waterY - (0.14 + h2 * 0.58)
        : pt.waterY + (0.28 + h2 * 1.05);
      const height = Math.max(0.65, targetTopY - bedY + 0.35);
      const yBase = bedY - 0.35;

      boulders.push({ x: bx, y: yBase, z: bz, waterY: pt.waterY, radius, height, submerged });
      const spIdx = h1 > 0.42 ? 0 /* basaltColumnCrag */ : 1 /* mossyWoodlandBoulder */;
      packedList.push(bx, yBase, bz, spIdx, height, radius, h2 * Math.PI * 2, 50000 + boulders.length * 17);
    }
  }

  return { boulders, packed: new Float32Array(packedList) };
}

/**
 * Bake `512x512` obstacle-aware 2D river flow, Froude aeration & boulder V-wake field
 * covering `[-1200, +1200]`: `R = velX`, `G = velZ`, `B = froudeFoam`, `A = boulderWake`.
 */
export function bakeHeroGorgeFlowField(
  dem: HeroGorgeDem,
  boulders: readonly HeroGorgeRiverBoulder[],
  res = HERO_GORGE_FLOW_RES,
): { data: Uint8Array; maxFoam: number; maxWake: number } {
  const data = new Uint8Array(res * res * 4);
  const net = getHeroGorgeRiverNetwork();
  const invRes = 1 / res;

  let maxFoam = 0;
  let maxWake = 0;

  // Initialize base flow + Froude foam strictly inside/near river channels.
  for (let iz = 0; iz < res; iz++) {
    const wz = -HERO_GORGE_HALF_M + (iz + 0.5) * invRes * HERO_GORGE_SIZE_M;
    for (let ix = 0; ix < res; ix++) {
      const wx = -HERO_GORGE_HALF_M + (ix + 0.5) * invRes * HERO_GORGE_SIZE_M;
      const o = (iz * res + ix) * 4;
      const r = queryHeroGorgeRiver(wx, wz, net);
      if (r.edgeDist > 6.0) {
        data[o] = 128;
        data[o + 1] = 128;
        data[o + 2] = 0;
        data[o + 3] = 0;
        continue;
      }
      const bedY = dem.sampleHeight(wx, wz);
      const depth = Math.max(0.05, r.waterY - bedY);
      const isPool = r.poolDepth >= 3.2;
      const speed = isPool ? 0.35 : clamp01(0.55 + r.slope * 22.0);
      // Bank shoreline shallow foam + steep slope / boulder weir Froude whitewater!
      const bankFoam = clamp01(1 - depth / 0.22) * 0.42;
      const froude = clamp01((r.slope - 0.026) * 20.0) * (isPool ? 0.08 : 0.72);
      const foam = clamp01(Math.max(bankFoam, froude));
      if (foam > maxFoam) maxFoam = foam;

      data[o] = Math.round((r.tx * speed * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((r.tz * speed * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(foam * 255);
      data[o + 3] = 0;
    }
  }

  // Stamp upstream bow cushions & downstream turbulent V-wakes for every 3D river boulder!
  const cellM = HERO_GORGE_SIZE_M / res;
  for (let bi = 0; bi < boulders.length; bi++) {
    const b = boulders[bi];
    const r = queryHeroGorgeRiver(b.x, b.z, net);
    if (r.poolDepth >= 3.5 && b.submerged) continue;
    const tx = r.tx;
    const tz = r.tz;
    const nx = -tz;
    const nz = tx;
    const wakeLen = b.radius * 7.5 + 4.5;
    const padPx = Math.ceil((wakeLen + b.radius) / cellM);
    const cx = Math.floor(((b.x + HERO_GORGE_HALF_M) / HERO_GORGE_SIZE_M) * res);
    const cz = Math.floor(((b.z + HERO_GORGE_HALF_M) / HERO_GORGE_SIZE_M) * res);
    const x0 = Math.max(0, cx - padPx);
    const x1 = Math.min(res - 1, cx + padPx);
    const z0 = Math.max(0, cz - padPx);
    const z1 = Math.min(res - 1, cz + padPx);
    const wakeGain = b.submerged ? 0.22 : 0.78;

    for (let iz = z0; iz <= z1; iz++) {
      const wz = -HERO_GORGE_HALF_M + (iz + 0.5) * invRes * HERO_GORGE_SIZE_M;
      for (let ix = x0; ix <= x1; ix++) {
        const wx = -HERO_GORGE_HALF_M + (ix + 0.5) * invRes * HERO_GORGE_SIZE_M;
        const dx = wx - b.x;
        const dz = wz - b.z;
        const s = dx * tx + dz * tz; // +downstream, -upstream
        const t = dx * nx + dz * nz; // lateral across flow
        const absT = Math.abs(t);
        let w = 0;
        if (s < 0 && s > -b.radius * 2.1 && absT < b.radius * 1.45) {
          // Upstream whitewater bow-wave cushion
          const dNorm = Math.hypot(s / (b.radius * 1.8), t / (b.radius * 1.25));
          w = Math.max(w, clamp01(1 - dNorm) * 0.95);
        } else if (s >= 0 && s < wakeLen) {
          // Downstream turbulent V-wake expanding at ~20 deg
          const spread = b.radius * 0.85 + s * 0.34;
          const tailFade = clamp01(1 - s / wakeLen);
          const ridge = Math.exp(-Math.pow((absT - spread * 0.72) / Math.max(0.9, b.radius * 0.58), 2));
          const centerBoil = Math.exp(-Math.pow(absT / Math.max(0.8, b.radius * 0.65), 2)) * clamp01(1 - s / (wakeLen * 0.55));
          w = Math.max(w, Math.max(ridge * 0.78, centerBoil * 0.65) * tailFade);
        }
        w *= wakeGain;
        if (w <= 0.02) continue;
        const o = (iz * res + ix) * 4;
        const prev = data[o + 3] / 255;
        const next = Math.min(1, Math.max(prev, w));
        data[o + 3] = Math.round(next * 255);
        if (next > maxWake) maxWake = next;

        // Deflect flow tangent laterally around boulder!
        if (absT > 0.05 && Math.hypot(dx, dz) < b.radius * 2.8) {
          const push = (t >= 0 ? 1 : -1) * 0.38 * clamp01(1 - Math.hypot(dx, dz) / (b.radius * 2.8));
          const dvx = clamp01((data[o] / 255) + nx * push * 0.5);
          const dvz = clamp01((data[o + 1] / 255) + nz * push * 0.5);
          data[o] = Math.round(dvx * 255);
          data[o + 1] = Math.round(dvz * 255);
        }
      }
    }
  }

  return { data, maxFoam, maxWake };
}

/**
 * Compute 128-bearing local gorge-wall + conifer-canopy skyline horizon table
 * around `(cx, cz, refY)` so sloped rapids reflect accurate basalt walls & forest rims!
 */
export function buildGorgeSkylineTable(
  dem: HeroGorgeDem,
  cx: number,
  cz: number,
  refY: number,
  out: Uint8Array,
): void {
  const bins = HERO_GORGE_SKYLINE_BINS;
  for (let i = 0; i < bins; i++) {
    const az = (i / bins) * Math.PI * 2;
    const dx = Math.sin(az);
    const dz = Math.cos(az);
    let maxElev = 0;
    for (const d of [32, 72, 130, 210, 320]) {
      const wx = cx + dx * d;
      const wz = cz + dz * d;
      if (Math.abs(wx) > HERO_GORGE_HALF_M - 10 || Math.abs(wz) > HERO_GORGE_HALF_M - 10) continue;
      const h = dem.sampleHeight(wx, wz) + 12; // include average conifer crown height!
      const elev = (h - refY) / d;
      if (elev > maxElev) maxElev = elev;
    }
    const elevNorm = clamp01(Math.atan(maxElev) / (Math.PI * 0.42));
    // Dark emerald-basalt gorge silhouette tint vs open sky reflection
    out[i * 4] = Math.round(elevNorm * 255);
    out[i * 4 + 1] = Math.round(lerp(0.28, 0.06, elevNorm) * 255);
    out[i * 4 + 2] = Math.round(lerp(0.38, 0.09, elevNorm) * 255);
    out[i * 4 + 3] = 255;
  }
}

export function createHeroGorgeWater(opts: {
  dem: HeroGorgeDem;
  seed: number;
  noiseTex: THREE.Texture;
  heightTex: THREE.Texture;
  macroShadowTex: THREE.Texture;
  vsmShadows: EndlessVsmShadows;
  worldShadows?: HeroGorgeWorldShadows;
  groundHeightTex: (xz: Vec2) => Float;
  skyAt: (xz: Vec2) => Float;
  tintAt: (xz: Vec2) => Vec3;
  sunAt: (xz: Vec2) => Float;
  air: (col: Vec3, at: Vec3) => Vec3;
  scans?: boolean;
}): HeroGorgeWaterSystem {
  const { dem, seed, noiseTex, heightTex, macroShadowTex, worldShadows } = opts;
  let activeMacroShadowTex: THREE.Texture = macroShadowTex;
  const macroShadowNodes: ReturnType<typeof texture>[] = [];
  const scansEnabled = opts.scans !== false;
  const net = getHeroGorgeRiverNetwork();

  const mainRib = buildHeroGorgeRiverRibbon(net.main, 12, 2.4, 0);
  const tribRib = buildHeroGorgeRiverRibbon(net.tributary, 8, 1.8, 16);
  const mergedGeo = mergeRiverGeometries(mainRib.geometry, tribRib.geometry);
  const stats: HeroGorgeWaterGeometryStats = {
    vertexCount: mainRib.stats.vertexCount + tribRib.stats.vertexCount,
    triangleCount: mainRib.stats.triangleCount + tribRib.stats.triangleCount,
    minWaterY: Math.min(mainRib.stats.minWaterY, tribRib.stats.minWaterY),
    maxWaterY: Math.max(mainRib.stats.maxWaterY, tribRib.stats.maxWaterY),
  };

  // Real 3D submerged & emergent river boulders (`webgpu-rocks`)
  const { boulders, packed } = planHeroGorgeRiverBoulders(dem, seed, 430);
  const riverRocks = createRocks({
    instances: packed,
    species: [ROCK_SPECIES.basaltColumnCrag, ROCK_SPECIES.mossyWoodlandBoulder],
    scans: scansEnabled,
    world: {
      ground: opts.groundHeightTex,
      sun: opts.sunAt,
      sky: opts.skyAt,
      tint: opts.tintAt,
      air: opts.air,
    },
  });
  riverRocks.environment.wetness = 0.96;
  riverRocks.environment.moss = 0.72;
  riverRocks.environment.lichen = 0.14;

  // Obstacle-aware 2D flow / Froude / V-wake texture
  const flowRes = HERO_GORGE_FLOW_RES;
  const flowBaked = bakeHeroGorgeFlowField(dem, boulders, flowRes);
  const flowTex = new THREE.DataTexture(flowBaked.data, flowRes, flowRes, THREE.RGBAFormat, THREE.UnsignedByteType);
  flowTex.colorSpace = THREE.NoColorSpace;
  flowTex.minFilter = THREE.LinearFilter;
  flowTex.magFilter = THREE.LinearFilter;
  flowTex.wrapS = THREE.ClampToEdgeWrapping;
  flowTex.wrapT = THREE.ClampToEdgeWrapping;
  flowTex.generateMipmaps = false;
  flowTex.needsUpdate = true;

  // 128-bearing local gorge-wall + conifer-canopy skyline reflection table
  const skylineData = new Uint8Array(HERO_GORGE_SKYLINE_BINS * 4);
  buildGorgeSkylineTable(dem, -435, -465, 59.5, skylineData);
  const skylineTex = new THREE.DataTexture(skylineData, HERO_GORGE_SKYLINE_BINS, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  skylineTex.colorSpace = THREE.NoColorSpace;
  skylineTex.minFilter = THREE.LinearFilter;
  skylineTex.magFilter = THREE.LinearFilter;
  skylineTex.wrapS = THREE.RepeatWrapping;
  skylineTex.wrapT = THREE.ClampToEdgeWrapping;
  skylineTex.generateMipmaps = false;
  skylineTex.needsUpdate = true;

  // Quarter-res planar reflection RenderTarget (rendered on calm pool/meadow frames).
  const reflRt = new THREE.RenderTarget(192, 108, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    generateMipmaps: false,
  });
  const reflCam = new THREE.PerspectiveCamera();

  const placeholderSky = new THREE.DataTexture(new Uint8Array([140, 175, 225, 255]), 1, 1, THREE.RGBAFormat);
  placeholderSky.minFilter = placeholderSky.magFilter = THREE.LinearFilter;
  placeholderSky.generateMipmaps = false;
  placeholderSky.needsUpdate = true;
  let activeSkyViewTex: THREE.Texture = placeholderSky;
  const skyViewNodes: ReturnType<typeof texture>[] = [];
  const uSkyViewOn = uniform(0);

  const placeholderBsm = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  placeholderBsm.minFilter = placeholderBsm.magFilter = THREE.LinearFilter;
  placeholderBsm.generateMipmaps = false;
  placeholderBsm.needsUpdate = true;
  let activeBsmTex: THREE.Texture = placeholderBsm;
  const bsmNodes: ReturnType<typeof texture>[] = [];
  const uBsmRight = uniform(new THREE.Vector3(1, 0, 0));
  const uBsmUp = uniform(new THREE.Vector3(0, 0, 1));
  const uBsmParams = uniform(new THREE.Vector4(22000, 22000, 3600, 0));

  const uReflVP = uniform(new THREE.Matrix4());
  const uReflActive = uniform(0);
  const uReflWaterY = uniform(21.8);
  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(0.45, 0.55, 0.7).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.4, 1.25, 1.0));
  const uShadeTint = uniform(new THREE.Vector3(0.32, 0.44, 0.58));
  const uMist = uniform(0.32);

  const invSize = 1 / HERO_GORGE_SIZE_M;
  const dimsV = vec2(dem.res, dem.res);
  const invDimsV = vec2(1 / dem.res, 1 / dem.res);
  // 4-tap cubic B-spline bed height (exact match with `heroGorgeTerrain.ts` `sampleSmoothGorge`, zero extra bindings).
  const sampleSmoothBedH = Fn(([wx, wz]: [Float, Float]) => {
    const uvLin = clamp(
      vec2(wx.add(HERO_GORGE_HALF_M).mul(invSize), wz.add(HERO_GORGE_HALF_M).mul(invSize)),
      invDimsV.mul(0.5),
      vec2(1).sub(invDimsV.mul(0.5)),
    );
    const tc = uvLin.mul(dimsV).sub(0.5);
    const f = fract(tc);
    const f2 = f.mul(f);
    const f3 = f2.mul(f);
    const w0 = f2.mul(0.5).sub(f3.mul(1 / 6)).sub(f.mul(0.5)).add(1 / 6);
    const w1 = f3.mul(0.5).sub(f2).add(2 / 3);
    const w2 = f2.mul(0.5).sub(f3.mul(0.5)).add(f.mul(0.5)).add(1 / 6);
    const w3 = f3.mul(1 / 6);
    const s0 = w0.add(w1);
    const s1 = w2.add(w3);
    const f0 = w1.div(max(s0, vec2(1e-5)));
    const f1 = w3.div(max(s1, vec2(1e-5)));
    const t0 = clamp(tc.sub(f).sub(0.5).add(f0).mul(invDimsV), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)));
    const t1 = clamp(tc.sub(f).add(1.5).add(f1).mul(invDimsV), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)));
    const h00 = texture(heightTex, vec2(t0.x, t0.y)).level(float(0)).r;
    const h10 = texture(heightTex, vec2(t1.x, t0.y)).level(float(0)).r;
    const h01 = texture(heightTex, vec2(t0.x, t1.y)).level(float(0)).r;
    const h11 = texture(heightTex, vec2(t1.x, t1.y)).level(float(0)).r;
    return mix(mix(h00, h10, s1.x), mix(h01, h11, s1.x), s1.y);
  });
  const aFlow = attribute("aFlow", "vec4") as unknown as Vec4;
  const aMouthAlpha = attribute("aMouthAlpha", "float") as unknown as Float;

  const waterMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    fog: false,
  });
  waterMat.toneMapped = true;

  waterMat.colorNode = Fn(() => {
    const wp = positionWorld;
    const xz = vec2(wp.x, wp.z);
    const demUv = clamp(
      vec2(xz.x.add(HERO_GORGE_HALF_M).mul(invSize), xz.y.add(HERO_GORGE_HALF_M).mul(invSize)),
      vec2(0.0005),
      vec2(0.9995),
    );
    const terrainH = sampleSmoothBedH(wp.x, wp.z);
    const depth = max(float(0), wp.y.sub(terrainH));

    // Discard buried skirt outside wet channel while preserving feathered shoreline margin.
    Discard(depth.lessThan(float(0.0005)).or(aMouthAlpha.lessThan(float(0.015))));

    const flowTexSample = texture(flowTex, demUv).level(float(0));
    const flowVel = flowTexSample.rg.mul(2).sub(1); // world XZ flow vector
    const froude = max(flowTexSample.b, aFlow.z);
    const wake = flowTexSample.a;
    const poolMask = aFlow.w;

    // Dual-phase flow-advected multi-octave wave normals!
    const t0 = fract(uTime.mul(0.82));
    const t1 = fract(uTime.mul(0.82).add(0.5));
    const phaseW = abs(t0.mul(2).sub(1));
    const uvA = xz.mul(0.11).sub(flowVel.mul(t0.mul(1.8)));
    const uvB = xz.mul(0.11).sub(flowVel.mul(t1.mul(1.8))).add(vec2(0.37, 0.61));
    const uvFine = xz.mul(0.31).sub(flowVel.mul(uTime.mul(0.45)));
    const wA = texture(noiseTex, uvA);
    const wB = texture(noiseTex, uvB);
    const wF = texture(noiseTex, uvFine);
    const waveMix = mix(wA, wB, phaseW);

    const roughAmp = mix(float(0.055), float(0.24), clamp(froude.add(wake.mul(0.65)), float(0), float(1)));
    const nx = waveMix.r.sub(0.5).mul(2).add(wF.g.sub(0.5).mul(0.75)).mul(roughAmp);
    const nz = waveMix.g.sub(0.5).mul(2).add(wF.b.sub(0.5).mul(0.75)).mul(roughAmp);
    const N = normalize(vec3(nx, float(1.0), nz));
    const V = normalize(cameraPosition.sub(wp));
    const ndv = clamp(dot(N, V), float(0.01), float(1.0));
    const fresnel = clamp(float(0.04).add(float(0.92).mul(pow(float(1.0).sub(ndv), float(4.1)))), float(0.04), float(0.96));

    // Unified canyon-wall shadow + resident-gated VSM (arch & bank trees) falling back smoothly to baked tree shadow.
    const evalWaterSun = (stepDist: number, k: number) => {
      const sp = wp.add(uSunDir.mul(stepDist));
      const sUv = clamp(
        vec2(sp.x.add(HERO_GORGE_HALF_M).mul(invSize), sp.z.add(HERO_GORGE_HALF_M).mul(invSize)),
        invDimsV.mul(0.5),
        vec2(1).sub(invDimsV.mul(0.5)),
      );
      const sH = texture(heightTex, sUv).level(float(0)).r;
      return smoothstep(float(0.0), float(k), sH.sub(sp.y)).negate().add(float(1.0));
    };
    const tSunW = evalWaterSun(16, 5.0)
      .mul(evalWaterSun(38, 10.0))
      .mul(evalWaterSun(82, 18.0))
      .mul(evalWaterSun(155, 28.0))
      .mul(evalWaterSun(260, 42.0));
    const mShadWNode = texture(activeMacroShadowTex, demUv);
    macroShadowNodes.push(mShadWNode);
    const mShadW = mShadWNode.level(float(0));
    const canyonWaterSun = min(tSunW, mShadW.g);
    const waterCasterSun = worldShadows ? worldShadows.sampleCascade3d(wp, vec3(0, 1, 0)) : mShadW.r;
    const relBsm = wp.sub(vec3(float(0), uBsmParams.z, float(0)));
    const su = dot(relBsm, uBsmRight).mul(float(0.5).div(max(uBsmParams.x, float(1)))).add(0.5);
    const sv = dot(relBsm, uBsmUp).mul(float(0.5).div(max(uBsmParams.y, float(1)))).add(0.5);
    const bsmNode = texture(activeBsmTex, clamp(vec2(su, sv), vec2(0.01), vec2(0.99)));
    bsmNodes.push(bsmNode);
    const bsmRaw = bsmNode.level(float(0));
    const cloudVis = mix(float(1.0), mix(float(0.46), float(1.0), exp(bsmRaw.z.mul(-0.42))), uBsmParams.w);
    const sunVis = canyonWaterSun.mul(waterCasterSun).mul(cloudVis);

    // Beer-Lambert crystalline emerald-obsidian gorge water absorption + sharp dual-layer shallow solar caustics!
    const absorb = exp(depth.negate().mul(vec3(1.55, 0.62, 0.50)));
    const shallowCobble = mix(vec3(0.048, 0.046, 0.038), vec3(0.118, 0.108, 0.086), wF.r);
    const deepEmerald = vec3(0.005, 0.030, 0.034);
    const poolBoost = mix(vec3(1.0), vec3(0.76, 1.38, 1.18), poolMask);
    const cUv0 = xz.mul(0.26).add(vec2(uTime.mul(0.06), uTime.mul(-0.04)));
    const cUv1 = vec2(xz.y, xz.x.negate()).mul(0.31).add(vec2(uTime.mul(-0.05), uTime.mul(0.07)));
    const c0 = abs(texture(noiseTex, cUv0).r.sub(0.5)).mul(2);
    const c1 = abs(texture(noiseTex, cUv1).g.sub(0.5)).mul(2);
    const shallowGate = smoothstep(float(1.3), float(0.15), depth);
    const caustics = pow(clamp(float(1).sub(min(c0, c1)), float(0), float(1)), float(5.2))
      .mul(exp(depth.negate().mul(1.15)))
      .mul(shallowGate)
      .mul(sunVis)
      .mul(0.88);
    const waterBody = mix(deepEmerald.mul(poolBoost), shallowCobble.add(uSunTint.mul(caustics.mul(0.42))), absorb);

    // Reflection: Hillaire SkyViewLUT + 128-bearing gorge-wall skyline occlusion + half-res planar reflection!
    const R = normalize(V.negate().sub(N.mul(dot(V.negate(), N).mul(2.0))));
    const rDir = normalize(vec3(R.x, max(R.y, float(0.02)), R.z));
    const skyLutNode = texture(activeSkyViewTex, vec2(0.5, 0.5));
    skyViewNodes.push(skyLutNode);
    const skyRefl = clamp(sampleSkyViewLutTsl(skyLutNode, rDir), vec3(0.03), vec3(1.8));
    const azU = atan(rDir.x, rDir.z).mul(float(0.15915494)).add(0.5);
    const skyLine = texture(skylineTex, vec2(azU, float(0.5))).level(float(0));
    const wallHit = smoothstep(skyLine.r.add(0.05), skyLine.r.sub(0.05), rDir.y);
    const gorgeWallTint = vec3(0.018, 0.038, 0.028).mul(uShadeTint.mul(1.45).add(uSunTint.mul(0.24)));
    let reflCol = mix(skyRefl, gorgeWallTint, wallHit.mul(0.84));

    // Blend live half-res planar reflection on calm pools & reaches near the camera.
    const rClip = uReflVP.mul(vec4(wp.x, wp.y, wp.z, float(1.0)));
    const rWOk = smoothstep(float(0.15), float(0.85), rClip.w);
    const rNdc = vec2(rClip.x.div(max(rClip.w, float(0.001))), rClip.y.div(max(rClip.w, float(0.001))));
    const rRawUv = vec2(rNdc.x.mul(0.5).add(0.5), float(0.5).sub(rNdc.y.mul(0.5)));
    const rEdge = smoothstep(float(0.0), float(0.16), min(rRawUv.x, float(1.0).sub(rRawUv.x)))
      .mul(smoothstep(float(0.0), float(0.16), min(rRawUv.y, float(1.0).sub(rRawUv.y))));
    const rUv = clamp(rRawUv.add(vec2(nx, nz).mul(0.05)), vec2(0.005), vec2(0.995));
    const planarCol = texture(reflRt.texture, rUv).rgb;
    const sameLevel = smoothstep(float(18.0), float(4.5), abs(wp.y.sub(uReflWaterY)));
    const planarWeight = uReflActive.mul(sameLevel).mul(rWOk).mul(rEdge).mul(mix(float(0.62), float(0.92), poolMask));
    reflCol = mix(reflCol, planarCol, planarWeight);

    // Crisp HDR solar specular glints + broad anisotropic wave-sheen reflection lobe
    const H = normalize(uSunDir.add(V));
    const ndh = clamp(dot(N, H), float(0), float(1));
    const tightSpec = pow(ndh, mix(float(300), float(76), froude)).mul(mix(float(3.1), float(1.15), froude));
    const broadSheen = pow(ndh, mix(float(24), float(12), froude)).mul(mix(float(0.36), float(0.22), froude));
    const spec = tightSpec.add(broadSheen).mul(sunVis);

    const bodyLit = waterBody.mul(uShadeTint.mul(0.55).add(uSunTint.mul(0.32).mul(sunVis.mul(0.75).add(0.25))));
    let col = mix(bodyLit, reflCol, fresnel).add(uSunTint.mul(spec));

    // Lacy flow-stretched whitewater rapids, boulder V-wakes & crisp shoreline meniscus (glassy calm reaches!)
    const flowDir = normalize(vec2(flowVel.x, flowVel.y).add(vec2(1e-4, 0.0)));
    const flowPerp = vec2(flowDir.y.negate(), flowDir.x);
    const alongCoord = dot(xz, flowDir);
    const acrossCoord = dot(xz, flowPerp);
    const streakUv0 = vec2(acrossCoord.mul(0.24), alongCoord.mul(0.048).sub(uTime.mul(0.36))).add(waveMix.rg.mul(0.18));
    const streakUv1 = vec2(acrossCoord.mul(0.52), alongCoord.mul(0.11).sub(uTime.mul(0.52))).add(wF.rg.mul(0.22));
    const s0 = texture(noiseTex, streakUv0).r;
    const s1 = texture(noiseTex, streakUv1).g;
    const lacyMask = smoothstep(float(0.54), float(0.82), s0.mul(0.62).add(s1.mul(0.38)));
    const rapidGate = smoothstep(float(0.18), float(0.62), froude);
    const rapidFoam = rapidGate.mul(lacyMask).mul(0.78);
    const wakeFoam = wake.mul(lacyMask.mul(0.88).add(0.12)).mul(0.76);
    const meniscusBand = smoothstep(float(0.24), float(0.04), depth).mul(smoothstep(float(0.01), float(0.05), depth));
    const meniscusFoam = meniscusBand.mul(smoothstep(float(0.56), float(0.84), wF.b.mul(0.65).add(waveMix.b.mul(0.35)))).mul(0.62);
    const foamAmt = clamp(max(max(meniscusFoam, rapidFoam), wakeFoam), float(0), float(0.92));
    const foamCol = mix(uShadeTint.mul(0.78), uSunTint.mul(0.86).add(vec3(0.26, 0.29, 0.32)), sunVis.mul(0.78).add(0.22));
    col = mix(col, foamCol, foamAmt);

    // Hillaire aerial perspective
    const dist = length(wp.sub(cameraPosition));
    const aeroT = float(1.0).sub(exp(max(float(0), dist.sub(160)).negate().mul(0.00058)));
    const viewRay = normalize(wp.sub(cameraPosition));
    const hazeCol = sampleSkyViewLutTsl(skyLutNode, vec3(viewRay.x, max(viewRay.y, float(0.018)), viewRay.z));
    col = mix(col, clamp(hazeCol, vec3(0.02), vec3(1.6)), clamp(aeroT.mul(0.55), float(0), float(0.52)).mul(uSkyViewOn));

    return max(col, vec3(0));
  })();

  waterMat.opacityNode = Fn(() => {
    const wp = positionWorld;
    const xz = vec2(wp.x, wp.z);
    const demUv = clamp(
      vec2(xz.x.add(HERO_GORGE_HALF_M).mul(invSize), xz.y.add(HERO_GORGE_HALF_M).mul(invSize)),
      vec2(0.0005),
      vec2(0.9995),
    );
    const terrainH = sampleSmoothBedH(wp.x, wp.z);
    const depth = max(float(0), wp.y.sub(terrainH));
    const flowS = texture(flowTex, demUv).level(float(0));
    const froude = max(flowS.b, aFlow.z);
    const foamOp = max(smoothstep(float(0.18), float(0.62), froude).mul(0.42), flowS.a.mul(0.55));
    const edgeAlpha = smoothstep(float(0.015), float(0.42), depth);
    const bodyAlpha = mix(float(0.28), float(0.92), smoothstep(float(0.08), float(1.85), depth));
    return clamp(edgeAlpha.mul(bodyAlpha.add(foamOp.mul(0.6))).mul(aMouthAlpha), float(0), float(0.96));
  })();

  const waterMesh = new THREE.Mesh(mergedGeo, waterMat);
  waterMesh.name = "hero-gorge-water";
  waterMesh.frustumCulled = false;
  waterMesh.renderOrder = 2;

  // 52 drifting 3D volumetric gorge river-mist plumes (34 low river-corridor + 18 distant valley-bend veils)!
  const mistCount = 52;
  const mistPlane = new THREE.PlaneGeometry(1, 1);
  const mistGeo = new THREE.InstancedBufferGeometry();
  mistGeo.index = mistPlane.index;
  mistGeo.setAttribute("position", mistPlane.getAttribute("position"));
  mistGeo.setAttribute("uv", mistPlane.getAttribute("uv"));
  const mistPos = new Float32Array(mistCount * 4); // (x, y, z, scale)
  const mistPhase = new Float32Array(mistCount * 3); // (phase, opacityMul, isDistantVeil)
  for (let i = 0; i < mistCount; i++) {
    const isFar = i >= 34;
    if (!isFar) {
      const idx = Math.floor(((i + 0.5) / 34) * (net.main.length - 12)) + 4;
      const pt = net.main[idx];
      const h = hash2(pt.x, pt.z, seed + 1601);
      mistPos[i * 4] = pt.x + (h - 0.5) * 14;
      mistPos[i * 4 + 1] = pt.waterY + 4.5 + h * 5.0;
      mistPos[i * 4 + 2] = pt.z + (hash2(pt.z, pt.x, seed + 1613) - 0.5) * 14;
      mistPos[i * 4 + 3] = 24 + h * 26;
      mistPhase[i * 3] = h * 6.283;
      mistPhase[i * 3 + 1] = pt.poolDepth >= 3.0 ? 1.0 : 0.72;
      mistPhase[i * 3 + 2] = 0.0;
    } else {
      const j = i - 34;
      const idx = Math.floor(((j + 0.5) / 18) * (net.main.length - 16)) + 8;
      const pt = net.main[idx];
      const h = hash2(pt.x * 0.73, pt.z * 0.89, seed + 1721);
      mistPos[i * 4] = pt.x + (h - 0.5) * 28;
      mistPos[i * 4 + 1] = pt.waterY + 14.0 + h * 16.0;
      mistPos[i * 4 + 2] = pt.z + (hash2(pt.z * 0.81, pt.x * 0.67, seed + 1741) - 0.5) * 28;
      mistPos[i * 4 + 3] = 54 + h * 38;
      mistPhase[i * 3] = h * 6.283;
      mistPhase[i * 3 + 1] = 0.42;
      mistPhase[i * 3 + 2] = 1.0;
    }
  }
  const mistPosAttr = new THREE.InstancedBufferAttribute(mistPos, 4);
  const mistPhaseAttr = new THREE.InstancedBufferAttribute(mistPhase, 3);
  mistGeo.setAttribute("aMistPos", mistPosAttr);
  mistGeo.setAttribute("aMistPhase", mistPhaseAttr);
  mistGeo.instanceCount = mistCount;
  mistGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40, 0), HERO_GORGE_HALF_M * 1.4);

  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));
  const mistMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
  });
  const aMistPos = attribute("aMistPos", "vec4") as unknown as Vec4;
  const aMistPhase = attribute("aMistPhase", "vec3") as unknown as Vec3;
  const pLocal = positionGeometry;
  const driftX = sin(uTime.mul(0.08).add(aMistPhase.x)).mul(9.0);
  const driftY = cos(uTime.mul(0.11).add(aMistPhase.x)).mul(1.8);
  const mistCenter = vec3(aMistPos.x.add(driftX), aMistPos.y.add(driftY), aMistPos.z);
  const billSize = aMistPos.w;
  mistMat.positionNode = mistCenter
    .add(uCamRight.mul(pLocal.x.mul(billSize.mul(1.6))))
    .add(uCamUp.mul(pLocal.y.mul(billSize.mul(0.62))));

  const mUv = pLocal.xy.add(0.5);
  const mRad = length(mUv.sub(0.5).mul(vec2(1.9, 2.1)));
  const mSoft = smoothstep(float(1.0), float(0.12), mRad);
  const mNoise = texture(noiseTex, mUv.mul(1.6).add(vec2(uTime.mul(0.02), aMistPhase.x))).r;
  const mDist = length(mistCenter.sub(cameraPosition));
  const mNearFade = mix(smoothstep(float(16), float(52), mDist), smoothstep(float(95), float(220), mDist), aMistPhase.z);
  const mBottomFade = smoothstep(float(0.02), float(0.38), mUv.y);
  mistMat.colorNode = mix(uShadeTint.mul(1.15), uSunTint.mul(0.95), float(0.45));
  mistMat.opacityNode = mSoft.mul(mBottomFade).mul(mNoise).mul(mNearFade).mul(aMistPhase.y).mul(uMist).mul(0.26);

  const mistMesh = new THREE.Mesh(mistGeo, mistMat);
  mistMesh.name = "hero-gorge-river-mist";
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 4;

  const group = new THREE.Group();
  group.name = "hero-gorge-water-group";
  group.add(riverRocks.object, waterMesh, mistMesh);

  let frameCounter = 0;
  let lastSkylineX = Infinity;
  let lastSkylineZ = Infinity;
  const _reflVP = new THREE.Matrix4();
  const _camFwd = new THREE.Vector3();
  let disposed = false;

  return {
    group,
    waterMesh,
    mistMesh,
    riverRocks,
    boulders,
    flowTex,
    skylineTex,
    reflRt,
    reflCam,
    stats,
    boulderCount: boulders.length,

    setSkyViewTexture(tex) {
      activeSkyViewTex = tex ?? placeholderSky;
      for (const n of skyViewNodes) n.value = activeSkyViewTex;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    setGroundShadowTexture(tex) {
      activeMacroShadowTex = tex ?? macroShadowTex;
      for (const n of macroShadowNodes) n.value = activeMacroShadowTex;
    },

    setBeerShadowTexture(tex, bsmBasis) {
      activeBsmTex = tex ?? placeholderBsm;
      for (const n of bsmNodes) n.value = activeBsmTex;
      if (tex && bsmBasis) {
        uBsmRight.value.set(bsmBasis.right[0], bsmBasis.right[1], bsmBasis.right[2]);
        uBsmUp.value.set(bsmBasis.up[0], bsmBasis.up[1], bsmBasis.up[2]);
        uBsmParams.value.set(bsmBasis.halfExtent, bsmBasis.halfExtentV, bsmBasis.cloudMidM ?? 3600, 1);
      } else {
        uBsmParams.value.w = tex ? 1 : 0;
      }
    },

    updatePlanarReflection(renderer, camera, sceneRoot, hiddenForRefl, onClipY, localWaterY) {
      if (disposed) return;
      frameCounter++;
      // Refresh planar reflection every 12th frame once warm (and skip on high overland ridge away from river).
      if (Math.abs(camera.position.y - localWaterY) > 75) {
        uReflActive.value = 0;
        return;
      }
      if (frameCounter % 12 !== 1 && uReflActive.value > 0.5) return;

      uReflWaterY.value = localWaterY;
      if (camera.position.y < localWaterY + 0.35) {
        uReflActive.value = 0;
        return;
      }

      const rAny = renderer as unknown as { coordinateSystem?: number; reversedDepthBuffer?: boolean };
      const rcAny = reflCam as unknown as { coordinateSystem?: number; reversedDepth?: boolean; _reversedDepth?: boolean };
      if (rAny.reversedDepthBuffer === true && rcAny.reversedDepth !== true) rcAny._reversedDepth = true;
      if (rAny.coordinateSystem !== undefined && rcAny.coordinateSystem !== rAny.coordinateSystem) rcAny.coordinateSystem = rAny.coordinateSystem;
      reflCam.fov = camera.fov;
      reflCam.aspect = camera.aspect;
      reflCam.near = camera.near;
      reflCam.far = camera.far;
      reflCam.updateProjectionMatrix();
      reflCam.position.set(camera.position.x, 2 * localWaterY - camera.position.y, camera.position.z);
      camera.getWorldDirection(_camFwd);
      reflCam.up.set(0, 1, 0);
      reflCam.lookAt(
        reflCam.position.x + _camFwd.x,
        reflCam.position.y - _camFwd.y,
        reflCam.position.z + _camFwd.z,
      );
      reflCam.updateMatrixWorld(true);
      _reflVP.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse);
      uReflVP.value.copy(_reflVP);

      const saved: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
      for (const obj of hiddenForRefl) {
        if (!obj) continue;
        saved.push({ obj, vis: obj.visible });
        obj.visible = false;
      }
      const prevRt = renderer.getRenderTarget();
      try {
        onClipY(localWaterY - 0.65);
        renderer.setRenderTarget(reflRt);
        renderer.clear();
        renderer.render(sceneRoot, reflCam);
        uReflActive.value = 1;
      } finally {
        renderer.setRenderTarget(prevRt);
        onClipY(-9999);
        for (let i = saved.length - 1; i >= 0; i--) saved[i].obj.visible = saved[i].vis;
      }
    },

    update(camera, sunDir, sunTint, shadeTint, timeS, mistStrength, wetness, renderer) {
      if (disposed) return;
      uTime.value = timeS;
      uSunDir.value.copy(sunDir).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uMist.value = mistStrength;

      // Refresh local 128-bearing gorge-wall skyline reflection table when camera travels > 45 m.
      if (Math.hypot(camera.position.x - lastSkylineX, camera.position.z - lastSkylineZ) > 45) {
        lastSkylineX = camera.position.x;
        lastSkylineZ = camera.position.z;
        const r = queryHeroGorgeRiver(camera.position.x, camera.position.z, net);
        buildGorgeSkylineTable(dem, camera.position.x, camera.position.z, r.waterY, skylineData);
        skylineTex.needsUpdate = true;
      }

      // Camera billboard basis for soft drifting river-mist plumes
      camera.matrixWorld.extractBasis(uCamRight.value, uCamUp.value, _camFwd);
      uCamRight.value.normalize();
      uCamUp.value.normalize();

      riverRocks.environment.sun.copy(sunDir);
      riverRocks.environment.sunTint.copy(sunTint);
      riverRocks.environment.shadeTint.copy(shadeTint);
      riverRocks.environment.wetness = Math.max(0.86, wetness);
      if (renderer) {
        riverRocks.update(renderer, camera);
      }
    },

    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 0, textures: 5 }; // flowTex + skylineTex + reflRt + placeholderSky + placeholderBsm
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      mergedGeo.dispose();
      waterMat.dispose();
      mistPlane.dispose();
      mistGeo.dispose();
      mistPosAttr.dispose();
      mistPhaseAttr.dispose();
      mistMat.dispose();
      riverRocks.dispose();
      flowTex.dispose();
      skylineTex.dispose();
      reflRt.dispose();
      placeholderSky.dispose();
      placeholderBsm.dispose();
    },
  };
}
