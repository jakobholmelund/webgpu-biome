// Pass 1 (UE 5.9-inspired Hero Arena): 100% GPU-Resident 2,400 m x 2,400 m
// Pacific Cathedral River Gorge DEM (2048x2048 @ ~1.17 m/texel), startup GPU
// differential hydraulic/thermal erosion (64 iterations), CBT-compatible substrate,
// zero-seam 4-ring outer clipmap skirt, and wall-to-wall 3D Nanite cliff assemblies.
//
// Invariants:
//   - Every WGSL compute shader declares <= 8 storage buffers & <= 16 sampled textures.
//   - Tier-A (`subgroups`) and Tier-B (`workgroup`) safe (pure storage ping-pong).
//   - Zero runtime tile-streaming churn: entire gorge DEM is GPU-resident from frame 1.
//   - All temporary erosion staging buffers are destroyed immediately after boot bake.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  abs,
  clamp,
  dot,
  exp,
  float,
  fract,
  int,
  length,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { ClusterInstanceTransform } from "webgpu-clusters";
import type { PhotogrammetryAssetMeta } from "./heroGorgePhotogrammetry.ts";
import { queryHeroGorgeFlightCorridor } from "./heroGorgeFlight.ts";
import { MOSS_SCAN_LAYER, type RockScanArrays, acquireRockScanArrays } from "webgpu-rocks";
import { type BiomeFloorScanArrays, WOODLAND_FLOOR_LAYER, acquireBiomeFloorScans } from "../floor-scans.ts";
import type { BiomeCanopy } from "../canopy.ts";
import type { BiomeSubstrate, SubstrateGrid } from "../substrate.ts";
import { clamp01, fbm2, hash2f, lerp, ridgedFbm2, smoothstep as cpuSmoothstep } from "./noise.ts";
import { floatToHalfBits } from "./erosionGpu.ts";
import { sampleSkyViewLutTsl } from "./volumetricSky.ts";
import type { EndlessVsmShadows } from "./vsmWorldShadows.ts";
import type { HeroGorgeWorldShadows } from "./heroGorgeShadows.ts";

const hash2 = (x: number, z: number, seed: number): number =>
  hash2f(Math.floor(x * 13.7), Math.floor(z * 13.7), seed);

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export const HERO_GORGE_SIZE_M = 2400;
export const HERO_GORGE_HALF_M = HERO_GORGE_SIZE_M * 0.5; // 1200 m
export const HERO_GORGE_GPU_RES = 2048; // 1.171875 m/texel
export const HERO_GORGE_CPU_RES = 512; // Fast Node/fallback DEM
export const HERO_GORGE_NO_WATER_Y = -9999;

export type HeroGorgeChapterId =
  | "basaltSlotRapids"
  | "cathedralCedarNave"
  | "boulderWeirPool"
  | "mapleMeadowConfluence"
  | "gorgeRimOverlook";

export interface HeroGorgeChapterSpec {
  readonly id: HeroGorgeChapterId;
  readonly label: string;
  readonly shortLabel: string;
  readonly anchorX: number;
  readonly anchorZ: number;
  readonly headingRad: number;
  readonly lowAglM: number;
  readonly highAglM: number;
}

export const HERO_GORGE_CHAPTERS: ReadonlyArray<HeroGorgeChapterSpec> = [
  {
    id: "basaltSlotRapids",
    label: "Basalt Slot Rapids",
    shortLabel: "1 · Slot Rapids",
    anchorX: -435,
    anchorZ: -465,
    headingRad: -2.32, // Forward (-sin h, -cos h) looks SE straight down the slot rapids
    lowAglM: 10.5,
    highAglM: 32,
  },
  {
    id: "cathedralCedarNave",
    label: "Cathedral Cedar & Nurse-Log Nave",
    shortLabel: "2 · Cedar Nave",
    anchorX: -58,
    anchorZ: 176,
    headingRad: -2.39, // Looks SE through mossy cedar nave & river bend
    lowAglM: 11,
    highAglM: 34,
  },
  {
    id: "boulderWeirPool",
    label: "Boulder Weir & Emerald Plunge Pool",
    shortLabel: "3 · Plunge Pool",
    anchorX: 382,
    anchorZ: 34,
    headingRad: 0.14, // Centered cleanly over river channel looking N across boulder weir to emerald plunge pool
    lowAglM: 10.5,
    highAglM: 30,
  },
  {
    id: "mapleMeadowConfluence",
    label: "Sunlit Maple & Meadow Confluence",
    shortLabel: "4 · Meadow",
    anchorX: 500,
    anchorZ: -475,
    headingRad: -1.84, // Looks E across sunlit alluvial meadow confluence
    lowAglM: 10,
    highAglM: 32,
  },
  {
    id: "gorgeRimOverlook",
    label: "Gorge Rim Saddle Overlook",
    shortLabel: "5 · Rim Overlook",
    anchorX: 95,
    anchorZ: 525,
    headingRad: -0.32, // Looks NNE straight down over horseshoe canyon bend toward weir & plunge pool
    lowAglM: 16,
    highAglM: 38,
  },
];

export interface RiverControlPoint {
  x: number;
  z: number;
  waterY: number;
  halfWidth: number;
  benchWidth: number;
  wallHeight: number;
  poolDepth: number;
  isWeir?: boolean;
}

export interface RiverSamplePoint {
  s: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  waterY: number;
  halfWidth: number;
  benchWidth: number;
  wallHeight: number;
  poolDepth: number;
  slope: number;
}

export interface GorgeRiverNetwork {
  readonly main: readonly RiverSamplePoint[];
  readonly tributary: readonly RiverSamplePoint[];
  readonly mainLengthM: number;
  readonly tribLengthM: number;
}

// Art-directed main gorge river (flows monotonically downhill NW -> SE through Chapters 1-4).
// Rescaled 58-88 m canyon walls so 2-tier 3D basalt cliffs + dense conifers clothe waterline to rim.
const MAIN_RIVER_CTRL: readonly RiverControlPoint[] = [
  { x: -1180, z: -900, waterY: 78.0, halfWidth: 9.0, benchWidth: 22, wallHeight: 74, poolDepth: 1.2 },
  { x: -940, z: -760, waterY: 73.5, halfWidth: 10.5, benchWidth: 26, wallHeight: 78, poolDepth: 1.4 },
  { x: -660, z: -610, waterY: 66.5, halfWidth: 12.0, benchWidth: 24, wallHeight: 82, poolDepth: 1.6 },
  { x: -450, z: -475, waterY: 59.5, halfWidth: 13.0, benchWidth: 24, wallHeight: 84, poolDepth: 1.8 },
  { x: -275, z: -315, waterY: 52.0, halfWidth: 13.5, benchWidth: 28, wallHeight: 82, poolDepth: 1.8 },
  { x: -148, z: -105, waterY: 46.2, halfWidth: 15.0, benchWidth: 40, wallHeight: 74, poolDepth: 2.1 },
  { x: -78, z: 160, waterY: 40.5, halfWidth: 16.5, benchWidth: 68, wallHeight: 68, poolDepth: 2.3 },
  { x: 118, z: 365, waterY: 34.8, halfWidth: 17.5, benchWidth: 76, wallHeight: 66, poolDepth: 2.5 },
  { x: 305, z: 318, waterY: 31.2, halfWidth: 16.0, benchWidth: 48, wallHeight: 74, poolDepth: 2.2 },
  { x: 386, z: 118, waterY: 29.4, halfWidth: 15.5, benchWidth: 32, wallHeight: 78, poolDepth: 2.0, isWeir: true },
  { x: 374, z: -68, waterY: 22.8, halfWidth: 17.0, benchWidth: 28, wallHeight: 76, poolDepth: 2.4, isWeir: true },
  { x: 312, z: -235, waterY: 21.8, halfWidth: 25.5, benchWidth: 44, wallHeight: 72, poolDepth: 4.5 }, // Emerald Plunge Pool
  { x: 420, z: -435, waterY: 20.1, halfWidth: 18.0, benchWidth: 88, wallHeight: 62, poolDepth: 2.1 },
  { x: 615, z: -455, waterY: 18.0, halfWidth: 19.5, benchWidth: 120, wallHeight: 58, poolDepth: 2.0 }, // Meadow Confluence
  { x: 825, z: -210, waterY: 15.2, halfWidth: 20.0, benchWidth: 88, wallHeight: 66, poolDepth: 2.2 },
  { x: 960, z: 220, waterY: 12.2, halfWidth: 21.0, benchWidth: 48, wallHeight: 76, poolDepth: 2.4 },
  { x: 1140, z: 620, waterY: 8.6, halfWidth: 22.0, benchWidth: 40, wallHeight: 80, poolDepth: 2.5 },
  { x: 1260, z: 860, waterY: 6.5, halfWidth: 23.0, benchWidth: 40, wallHeight: 80, poolDepth: 2.5 },
];

// Sunlit confluence side creek terminating cleanly at the north bank margin (no main-channel overlap).
const TRIB_RIVER_CTRL: readonly RiverControlPoint[] = [
  { x: 760, z: -1120, waterY: 64.0, halfWidth: 5.5, benchWidth: 14, wallHeight: 72, poolDepth: 0.7 },
  { x: 735, z: -870, waterY: 46.5, halfWidth: 6.2, benchWidth: 18, wallHeight: 68, poolDepth: 0.8 },
  { x: 690, z: -660, waterY: 28.5, halfWidth: 7.2, benchWidth: 32, wallHeight: 60, poolDepth: 1.0 },
  { x: 642, z: -505, waterY: 18.7, halfWidth: 8.4, benchWidth: 64, wallHeight: 52, poolDepth: 1.3 },
  { x: 624, z: -474, waterY: 18.2, halfWidth: 9.2, benchWidth: 72, wallHeight: 48, poolDepth: 1.5 },
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleControlSpline(ctrl: readonly RiverControlPoint[], stepM = 12): RiverSamplePoint[] {
  const dense: Array<Omit<RiverSamplePoint, "tx" | "tz" | "slope">> = [];
  const n = ctrl.length;
  let arc = 0;
  let prevX = ctrl[0].x;
  let prevZ = ctrl[0].z;

  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(n - 1, i + 2)];
    const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const sub = Math.max(4, Math.ceil(segLen / stepM));
    for (let k = 0; k < sub; k++) {
      if (i > 0 && k === 0) continue;
      const t = k / sub;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      // Enforce strictly monotonic downhill waterY along spline.
      let waterY = catmullRom(p0.waterY, p1.waterY, p2.waterY, p3.waterY, t);
      const halfWidth = Math.max(3.5, catmullRom(p0.halfWidth, p1.halfWidth, p2.halfWidth, p3.halfWidth, t));
      const benchWidth = Math.max(8, catmullRom(p0.benchWidth, p1.benchWidth, p2.benchWidth, p3.benchWidth, t));
      const wallHeight = Math.max(40, catmullRom(p0.wallHeight, p1.wallHeight, p2.wallHeight, p3.wallHeight, t));
      const poolDepth = Math.max(0.4, catmullRom(p0.poolDepth, p1.poolDepth, p2.poolDepth, p3.poolDepth, t));
      if (dense.length > 0) {
        arc += Math.hypot(x - prevX, z - prevZ);
        waterY = Math.min(waterY, dense[dense.length - 1].waterY - 0.002);
      }
      prevX = x;
      prevZ = z;
      dense.push({ s: arc, x, z, waterY, halfWidth, benchWidth, wallHeight, poolDepth });
    }
  }
  const last = ctrl[n - 1];
  arc += Math.hypot(last.x - prevX, last.z - prevZ);
  dense.push({
    s: arc,
    x: last.x,
    z: last.z,
    waterY: dense.length > 0 ? Math.min(last.waterY, dense[dense.length - 1].waterY - 0.002) : last.waterY,
    halfWidth: last.halfWidth,
    benchWidth: last.benchWidth,
    wallHeight: last.wallHeight,
    poolDepth: last.poolDepth,
  });

  const out: RiverSamplePoint[] = [];
  for (let i = 0; i < dense.length; i++) {
    const a = dense[Math.max(0, i - 1)];
    const b = dense[Math.min(dense.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dl = Math.max(1e-5, Math.hypot(dx, dz));
    const ds = Math.max(1e-3, b.s - a.s);
    const slope = Math.max(0, (a.waterY - b.waterY) / ds);
    out.push({ ...dense[i], tx: dx / dl, tz: dz / dl, slope });
  }
  return out;
}

let _cachedRiverNetwork: GorgeRiverNetwork | null = null;

export function getHeroGorgeRiverNetwork(): GorgeRiverNetwork {
  if (!_cachedRiverNetwork) {
    const main = sampleControlSpline(MAIN_RIVER_CTRL, 10);
    const tributary = sampleControlSpline(TRIB_RIVER_CTRL, 10);
    _cachedRiverNetwork = {
      main,
      tributary,
      mainLengthM: main[main.length - 1]?.s ?? 0,
      tribLengthM: tributary[tributary.length - 1]?.s ?? 0,
    };
  }
  return _cachedRiverNetwork;
}

export interface RiverQueryResult {
  dist: number; // distance from centerline (m)
  signedOffset: number; // signed perpendicular distance (+ = left bank)
  edgeDist: number; // dist - halfWidth (< 0 inside river)
  waterY: number;
  halfWidth: number;
  benchWidth: number;
  wallHeight: number;
  poolDepth: number;
  slope: number;
  s: number;
  tx: number;
  tz: number;
  isTrib: boolean;
}

function queryPolyline(pts: readonly RiverSamplePoint[], x: number, z: number, isTrib: boolean): RiverQueryResult {
  let bestD2 = Infinity;
  let bestIdx = 0;
  let bestT = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const ab2 = abx * abx + abz * abz;
    const t = ab2 > 1e-6 ? clamp01(((x - a.x) * abx + (z - a.z) * abz) / ab2) : 0;
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const dx = x - px;
    const dz = z - pz;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
      bestT = t;
    }
  }
  const a = pts[bestIdx];
  const b = pts[Math.min(pts.length - 1, bestIdx + 1)];
  const px = lerp(a.x, b.x, bestT);
  const pz = lerp(a.z, b.z, bestT);
  const tx = lerp(a.tx, b.tx, bestT);
  const tz = lerp(a.tz, b.tz, bestT);
  const tl = Math.max(1e-5, Math.hypot(tx, tz));
  const ux = tx / tl;
  const uz = tz / tl;
  const dist = Math.sqrt(bestD2);
  const signedOffset = (x - px) * -uz + (z - pz) * ux;
  const halfWidth = lerp(a.halfWidth, b.halfWidth, bestT);
  return {
    dist,
    signedOffset,
    edgeDist: dist - halfWidth,
    waterY: lerp(a.waterY, b.waterY, bestT),
    halfWidth,
    benchWidth: lerp(a.benchWidth, b.benchWidth, bestT),
    wallHeight: lerp(a.wallHeight, b.wallHeight, bestT),
    poolDepth: lerp(a.poolDepth, b.poolDepth, bestT),
    slope: lerp(a.slope, b.slope, bestT),
    s: lerp(a.s, b.s, bestT),
    tx: ux,
    tz: uz,
    isTrib,
  };
}

export function queryHeroGorgeRiver(x: number, z: number, net = getHeroGorgeRiverNetwork()): RiverQueryResult {
  const m = queryPolyline(net.main, x, z, false);
  const t = queryPolyline(net.tributary, x, z, true);
  // Prefer tributary when noticeably closer to its channel bank.
  const mScore = m.dist / Math.max(1, m.halfWidth + 8);
  const tScore = t.dist / Math.max(1, t.halfWidth + 6);
  return tScore < mScore ? t : m;
}

/**
 * Evaluate the base (pre-erosion) Pacific Cathedral River Gorge height, waterY,
 * and differential basalt hardness at world `(x, z)`.
 */
export function evalHeroGorgeMacroBase(
  x: number,
  z: number,
  seed: number,
  net = getHeroGorgeRiverNetwork(),
): { height: number; waterY: number; hardness: number; riverEdgeDist: number; poolMask: number } {
  const rMain = queryPolyline(net.main, x, z, false);
  const rTrib = queryPolyline(net.tributary, x, z, true);

  // Subtle multi-scale ridge & columnar-basalt mountain structure
  const s = seed * 0.017;
  const wx = x * 0.0014 + s;
  const wz = z * 0.0014 - s * 0.7;
  const macroRidge = ridgedFbm2(wx * 1.15, wz * 1.15, seed + 11, 5);
  const midCrag = ridgedFbm2(x * 0.0062, z * 0.0062, seed + 29, 4);
  const fineStrata = fbm2(x * 0.019, z * 0.019, seed + 53, 3);
  const colNoise = Math.sin(x * 0.042 + z * 0.031 + fineStrata * 2.8) * 0.5 + 0.5;

  // Compute terrain carve for any river channel
  const evalChannelProfile = (r: RiverQueryResult): { h: number; blend: number; inWater: boolean; pool: number } => {
    const warp = (fbm2(x * 0.018, z * 0.018, seed + 97, 2) - 0.5) * 3.8;
    const hw = r.halfWidth + warp * 0.45;
    const d = r.dist;

    if (d <= hw) {
      // Curved cobble channel bed deepest in thalweg, shallowing toward bars.
      const u = clamp01(d / Math.max(0.5, hw));
      const poolShape = Math.pow(1 - u * u, 0.85);
      const cobbleVar = (fbm2(x * 0.11, z * 0.11, seed + 131, 2) - 0.5) * 0.42;
      const bed = r.waterY - r.poolDepth * (0.28 + 0.72 * poolShape) + cobbleVar * (0.35 + 0.65 * u);
      const isPool = r.poolDepth >= 3.2 ? cpuSmoothstep(hw * 1.0, hw * 0.4, d) : 0;
      return { h: bed, blend: 1, inWater: true, pool: isPool };
    }

    // Immediate bank cobble bar -> mossy bench -> steep columnar-basalt canyon wall
    const bankD = d - hw;
    const bankRise = cpuSmoothstep(0, 7.5, bankD) * 2.15 + cpuSmoothstep(2.0, 14.0, bankD) * 2.6;
    const benchSpan = r.benchWidth + (fbm2(x * 0.0085, z * 0.0085, seed + 163, 2) - 0.5) * 18;
    const benchRise = cpuSmoothstep(8, Math.max(18, benchSpan), bankD) * 6.5;

    // Canyon wall rises gracefully beyond the alluvial bench (dramatic sunlit gorge, not a narrow tube).
    const wallStart = Math.max(14, benchSpan * 0.72);
    const wallT = clamp01((bankD - wallStart) / Math.max(66, 112 - r.benchWidth * 0.25));
    // Stepped columnar basalt ledges along steep gorge cliffs
    const wallCurve = Math.pow(wallT, 1.18);
    const tierRaw = wallCurve * 3.2 + fineStrata * 0.14;
    const tierFrac = tierRaw - Math.floor(tierRaw);
    const basaltStep = cpuSmoothstep(0.68, 0.90, tierFrac) * 0.065 * cpuSmoothstep(0.18, 0.55, wallT);
    const cragBoost = (midCrag * 0.62 + macroRidge * 0.38) * 34 * cpuSmoothstep(0.28, 0.95, wallT);
    const canyonH = r.waterY + bankRise + benchRise + (wallCurve + basaltStep) * r.wallHeight + cragBoost + (colNoise - 0.5) * 2.8 * wallT;

    const influ = 1 - cpuSmoothstep(wallStart + 58, wallStart + 210, bankD);
    return { h: canyonH, blend: influ, inWater: false, pool: 0 };
  };

  const cMain = evalChannelProfile(rMain);
  const cTrib = evalChannelProfile(rTrib);

  // Outer perimeter mountain ridge amphitheater so horizon beyond +-1150 m is enclosed cleanly.
  const radNorm = Math.hypot(x, z) / HERO_GORGE_HALF_M;
  const edgeLift = cpuSmoothstep(0.66, 1.05, radNorm) * 76;
  const bgHeight = 102 + macroRidge * 64 + midCrag * 26 + fineStrata * 8 + edgeLift;

  // Smoothly blend river canyon walls into background mountain massif (always taking lower inside carved channel).
  let h = bgHeight;
  if (cMain.blend > 0.001) {
    h = cMain.inWater ? cMain.h : lerp(h, Math.min(h, cMain.h), Math.max(cMain.blend, 1 - cpuSmoothstep(0, rMain.benchWidth + 95, rMain.edgeDist)));
  }
  if (cTrib.blend > 0.001) {
    h = cTrib.inWater ? Math.min(h, cTrib.h) : Math.min(h, lerp(h, cTrib.h, Math.max(cTrib.blend * 0.85, 1 - cpuSmoothstep(0, rTrib.benchWidth + 60, rTrib.edgeDist))));
  }

  // Chapter 5: Carve the scenic Gorge Rim Saddle Overlook lip at (95, +525)
  // so it frames the winding horseshoe canyon bend below flanking peaks.
  const saddleDx = (x - 95) / 155;
  const saddleDz = (z - 525) / 155;
  const saddleR2 = saddleDx * saddleDx + saddleDz * saddleDz;
  if (saddleR2 < 2.2) {
    const sw = Math.exp(-saddleR2 * 1.45);
    h = lerp(h, Math.min(h, 108 + midCrag * 10), sw * 0.88);
  }

  // Ensure Chapter 4 sunlit meadow confluence bench stays open and flat-gently-sloped.
  const meadDx = (x - 585) / 165;
  const meadDz = (z - -455) / 120;
  const meadR2 = meadDx * meadDx + meadDz * meadDz;
  if (meadR2 < 1.8 && !cMain.inWater && !cTrib.inWater) {
    const mw = Math.exp(-meadR2 * 1.9);
    const targetMead = Math.max(rMain.waterY + 1.4, rMain.waterY + 2.2 + fineStrata * 2.2);
    h = lerp(h, Math.min(h, targetMead), mw * 0.62);
  }

  // Keep SE exit valley open so river doesn't hit an artificial lip at the boundary.
  const exitDist = Math.hypot(x - 1180, z - 680);
  if (exitDist < 260 && rMain.edgeDist > 0) {
    const ew = (1 - cpuSmoothstep(0, 260, exitDist)) * (1 - cpuSmoothstep(0, 120, rMain.edgeDist));
    h = lerp(h, Math.min(h, rMain.waterY + 18 + rMain.edgeDist * 0.35), ew);
  }

  // Columnar basalt strata hardness (high on steep cliff bands to resist thermal slump).
  const bandRaw = h * 0.042 + fineStrata * 0.3;
  const basaltBands = cpuSmoothstep(0.35, 0.72, bandRaw - Math.floor(bandRaw));
  const hardness = clamp01(0.45 + 0.42 * basaltBands + (rMain.edgeDist > rMain.benchWidth ? 0.12 : -0.14));

  const inRiver = cMain.inWater || cTrib.inWater;
  const waterY = cMain.inWater
    ? cMain.h <= rMain.waterY + 0.05
      ? rMain.waterY
      : HERO_GORGE_NO_WATER_Y
    : cTrib.inWater
      ? rTrib.waterY
      : HERO_GORGE_NO_WATER_Y;

  const nearestEdge = Math.min(rMain.edgeDist, rTrib.edgeDist);
  return {
    height: h,
    waterY: inRiver ? waterY : HERO_GORGE_NO_WATER_Y,
    hardness,
    riverEdgeDist: nearestEdge,
    poolMask: Math.max(cMain.pool, cTrib.pool),
  };
}

// ---------------------------------------------------------------------------
// GPU Differential Hydraulic + Thermal Erosion Compute Shader (<= 2 storage buffers!)
// ---------------------------------------------------------------------------

export const HERO_GORGE_EROSION_WGSL = /* wgsl */ `
struct GorgeErodeParams {
  res: u32,
  stepIdx: u32,
  cellM: f32,
  erodibility: f32,
  talusSlope: f32,
  talusGain: f32,
  _pad0: f32,
  _pad1: f32,
};

@group(0) @binding(0) var<uniform> p: GorgeErodeParams;
@group(0) @binding(1) var<storage, read> stateIn: array<vec4f>;      // (height, waterY, hardness, sediment)
@group(0) @binding(2) var<storage, read_write> stateOut: array<vec4f>;

fn idxOf(x: i32, z: i32, r: i32) -> u32 {
  let cx = clamp(x, 0, r - 1);
  let cz = clamp(z, 0, r - 1);
  return u32(cz * r + cx);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let r = i32(p.res);
  let x = i32(gid.x);
  let z = i32(gid.y);
  if (x >= r || z >= r) { return; }

  let cIdx = idxOf(x, z, r);
  let c = stateIn[cIdx];
  var h = c.x;
  let waterY = c.y;
  let hard = c.z;
  var sed = c.w;

  // Lock submerged riverbeds strictly against erosion blowouts so optical river depths remain exact.
  if (waterY > -500.0) {
    stateOut[cIdx] = c;
    return;
  }

  let hL = stateIn[idxOf(x - 1, z, r)].x;
  let hR = stateIn[idxOf(x + 1, z, r)].x;
  let hD = stateIn[idxOf(x, z - 1, r)].x;
  let hU = stateIn[idxOf(x, z + 1, r)].x;
  let hMin = min(min(hL, hR), min(hD, hU));
  let hMax = max(max(hL, hR), max(hD, hU));
  let avg = 0.25 * (hL + hR + hD + hU);

  let dx = (hR - hL) / (2.0 * p.cellM);
  let dz = (hU - hD) / (2.0 * p.cellM);
  let slope = sqrt(dx * dx + dz * dz);

  // Differential hydraulic gully incision (soft layers erode faster, basalt benches stay crisp).
  let erod = p.erodibility * (1.0 - hard * 0.72);
  let drop = max(0.0, h - hMin);
  let lap = avg - h;
  let incise = erod * clamp(slope, 0.0, 1.4) * clamp(drop * 0.25, 0.0, 1.0);
  h = h - incise;
  sed = clamp(sed + incise * 0.85, 0.0, 18.0);

  // Thermal talus relaxation with cliff preservation on high-hardness basalt scarps.
  let maxAllowed = p.talusSlope * p.cellM * (1.0 + hard * 1.15);
  let steepExcess = max(0.0, (h - hMin) - maxAllowed);
  let slump = steepExcess * p.talusGain * (1.0 - hard * 0.80);
  // Subtle micro-diffusion strictly on concave debris aprons so scree stays smooth.
  let smoothLap = clamp(lap, -0.35, 0.35) * select(0.04, 0.14, slope < p.talusSlope * 0.9);
  h = h - slump + smoothLap;

  // Deposit fine sediment strictly in concave slope toes.
  if (lap > 0.02 && sed > 0.01 && slope < 0.42) {
    let dep = min(sed, lap * 0.22);
    h = h + dep;
    sed = sed - dep;
  }

  // Clamp subtle boundary drift while preserving full canyon relief.
  h = clamp(h, hMin - 1.5, hMax + 1.5);
  stateOut[cIdx] = vec4f(h, waterY, hard, sed);
}
`;

export interface HeroGorgeDem {
  readonly res: number;
  readonly cellM: number;
  readonly sizeM: number;
  readonly halfM: number;
  readonly height: Float32Array;
  readonly waterY: Float32Array;
  readonly hardness: Float32Array;
  readonly normals: Float32Array; // packed [nx, ny, nz] * res * res
  readonly slopeDeg: Float32Array;
  readonly moisture: Float32Array;
  readonly heightRgba16f: Uint16Array; // r=height, g=nx, b=nz, a=waterPresence (1 in river, 0 dry)
  readonly edaphicRgba8: Uint8Array; // r=moisture, g=fertility, b=soilPh, a=exposure
  readonly erodedOnGpu: boolean;
  readonly bakeMs: number;
  sampleHeight(x: number, z: number): number;
  sampleWaterY(x: number, z: number): number;
  sampleNormal(x: number, z: number, out?: [number, number, number]): [number, number, number];
  sampleSlope(x: number, z: number): number;
  sampleHardness(x: number, z: number): number;
}

function buildDemHelpers(
  res: number,
  cellM: number,
  height: Float32Array,
  waterY: Float32Array,
  hardness: Float32Array,
  normals: Float32Array,
): Pick<HeroGorgeDem, "sampleHeight" | "sampleWaterY" | "sampleNormal" | "sampleSlope" | "sampleHardness"> {
  const halfM = HERO_GORGE_HALF_M;
  const maxI = res - 1;

  const sampleBilinear = (arr: Float32Array, x: number, z: number): number => {
    const fx = Math.max(0, Math.min(maxI - 1e-5, (x + halfM) / cellM - 0.5));
    const fz = Math.max(0, Math.min(maxI - 1e-5, (z + halfM) / cellM - 0.5));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const ix1 = Math.min(maxI, ix + 1);
    const iz1 = Math.min(maxI, iz + 1);
    const a = arr[iz * res + ix];
    const b = arr[iz * res + ix1];
    const c = arr[iz1 * res + ix];
    const d = arr[iz1 * res + ix1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  };

  const sampleHeight = (x: number, z: number) => sampleBilinear(height, x, z);

  const sampleWaterY = (x: number, z: number): number => {
    const fx = Math.max(0, Math.min(maxI - 1e-5, (x + halfM) / cellM - 0.5));
    const fz = Math.max(0, Math.min(maxI - 1e-5, (z + halfM) / cellM - 0.5));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const ix1 = Math.min(maxI, ix + 1);
    const iz1 = Math.min(maxI, iz + 1);
    const w00 = (1 - tx) * (1 - tz);
    const w10 = tx * (1 - tz);
    const w01 = (1 - tx) * tz;
    const w11 = tx * tz;
    const v00 = waterY[iz * res + ix];
    const v10 = waterY[iz * res + ix1];
    const v01 = waterY[iz1 * res + ix];
    const v11 = waterY[iz1 * res + ix1];
    let sum = 0;
    let wt = 0;
    if (v00 > -500) { sum += v00 * w00; wt += w00; }
    if (v10 > -500) { sum += v10 * w10; wt += w10; }
    if (v01 > -500) { sum += v01 * w01; wt += w01; }
    if (v11 > -500) { sum += v11 * w11; wt += w11; }
    return wt > 0.05 ? sum / wt : HERO_GORGE_NO_WATER_Y;
  };

  const sampleNormal = (x: number, z: number, out: [number, number, number] = [0, 1, 0]): [number, number, number] => {
    const ix = Math.max(0, Math.min(maxI, Math.round((x + halfM) / cellM - 0.5)));
    const iz = Math.max(0, Math.min(maxI, Math.round((z + halfM) / cellM - 0.5)));
    const k = (iz * res + ix) * 3;
    out[0] = normals[k];
    out[1] = normals[k + 1];
    out[2] = normals[k + 2];
    return out;
  };

  const sampleSlope = (x: number, z: number): number => {
    const n = sampleNormal(x, z);
    const ny = Math.max(0.05, n[1]);
    return Math.sqrt(Math.max(0, 1 - ny * ny)) / ny;
  };

  const sampleHardness = (x: number, z: number) => sampleBilinear(hardness, x, z);

  return { sampleHeight, sampleWaterY, sampleNormal, sampleSlope, sampleHardness };
}

function finalizeDemArrays(
  res: number,
  height: Float32Array,
  waterY: Float32Array,
  hardness: Float32Array,
  erodedOnGpu: boolean,
  bakeMs: number,
  net = getHeroGorgeRiverNetwork(),
): HeroGorgeDem {
  const cellM = HERO_GORGE_SIZE_M / res;
  const total = res * res;
  const normals = new Float32Array(total * 3);
  const slopeDeg = new Float32Array(total);
  const moisture = new Float32Array(total);
  const heightRgba16f = new Uint16Array(total * 4);
  const edaphicRgba8 = new Uint8Array(total * 4);
  const inv2Cell = 1 / (2 * cellM);

  for (let z = 0; z < res; z++) {
    const zm = Math.max(0, z - 1);
    const zp = Math.min(res - 1, z + 1);
    const wz = -HERO_GORGE_HALF_M + (z + 0.5) * cellM;
    for (let x = 0; x < res; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(res - 1, x + 1);
      const k = z * res + x;
      const dhdx = (height[z * res + xp] - height[z * res + xm]) * inv2Cell;
      const dhdz = (height[zp * res + x] - height[zm * res + x]) * inv2Cell;
      const il = 1 / Math.max(1e-6, Math.hypot(dhdx, 1, dhdz));
      const nx = -dhdx * il;
      const ny = il;
      const nz = -dhdz * il;
      normals[k * 3] = nx;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = nz;
      const sDeg = (Math.acos(Math.max(0, Math.min(1, ny))) * 180) / Math.PI;
      slopeDeg[k] = sDeg;

      const h = height[k];
      const wy = waterY[k];
      const inWater = wy > -500 ? 1 : 0;

      // Fast edaphic approximation matching Pacific Northwest gorge ecology (`R=moisture, G=soilPh, B=fertility, A=exposure`).
      const wx = -HERO_GORGE_HALF_M + (x + 0.5) * cellM;
      const ridgeExp = clamp01((h - 90) / 140);
      const moist = clamp01(
        (inWater ? 1.0 : 0.68 - ridgeExp * 0.22) - clamp01((sDeg - 26) / 38) * 0.28 + (ny > 0.9 ? 0.12 : 0),
      );
      // Keep soilPh >= 0.48 and fertility >= 0.52 on non-beach gorge slopes so CBT never triggers desert sand.
      const fert = clamp01(0.76 - ridgeExp * 0.18 - clamp01((sDeg - 28) / 36) * 0.14 + (Math.sin(wx * 0.013) * Math.cos(wz * 0.017)) * 0.04);
      const soilPh = clamp01(0.50 + (1 - ridgeExp) * 0.08 - (inWater ? 0.02 : 0));
      const exposure = clamp01(0.16 + ridgeExp * 0.62 + (sDeg > 34 ? 0.14 : 0));
      moisture[k] = moist;

      const o = k * 4;
      heightRgba16f[o] = floatToHalfBits(h);
      heightRgba16f[o + 1] = floatToHalfBits(nx);
      heightRgba16f[o + 2] = floatToHalfBits(nz);
      heightRgba16f[o + 3] = floatToHalfBits(inWater);

      edaphicRgba8[o] = Math.round(moist * 255);
      edaphicRgba8[o + 1] = Math.round(soilPh * 255);
      edaphicRgba8[o + 2] = Math.round(fert * 255);
      edaphicRgba8[o + 3] = Math.round(exposure * 255);
    }
  }
  void net;

  const helpers = buildDemHelpers(res, cellM, height, waterY, hardness, normals);
  return {
    res,
    cellM,
    sizeM: HERO_GORGE_SIZE_M,
    halfM: HERO_GORGE_HALF_M,
    height,
    waterY,
    hardness,
    normals,
    slopeDeg,
    moisture,
    heightRgba16f,
    edaphicRgba8,
    erodedOnGpu,
    bakeMs,
    ...helpers,
  };
}

/** Fast CPU gorge DEM bake (for headless Node tests or WebGPU-absent fallback). */
export function solveHeroGorgeDemCpu(seed: number, res = HERO_GORGE_CPU_RES, iterations = 12): HeroGorgeDem {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const net = getHeroGorgeRiverNetwork();
  const cellM = HERO_GORGE_SIZE_M / res;
  const total = res * res;
  const hA = new Float32Array(total);
  const hB = new Float32Array(total);
  const waterY = new Float32Array(total);
  const hard = new Float32Array(total);

  for (let z = 0; z < res; z++) {
    const wz = -HERO_GORGE_HALF_M + (z + 0.5) * cellM;
    for (let x = 0; x < res; x++) {
      const wx = -HERO_GORGE_HALF_M + (x + 0.5) * cellM;
      const b = evalHeroGorgeMacroBase(wx, wz, seed, net);
      const k = z * res + x;
      hA[k] = b.height;
      waterY[k] = b.waterY;
      hard[k] = b.hardness;
    }
  }

  const talusSlope = 0.72;
  for (let it = 0; it < iterations; it++) {
    const src = (it & 1) === 0 ? hA : hB;
    const dst = (it & 1) === 0 ? hB : hA;
    for (let z = 0; z < res; z++) {
      const zm = Math.max(0, z - 1);
      const zp = Math.min(res - 1, z + 1);
      for (let x = 0; x < res; x++) {
        const k = z * res + x;
        if (waterY[k] > -500) {
          dst[k] = src[k];
          continue;
        }
        const xm = Math.max(0, x - 1);
        const xp = Math.min(res - 1, x + 1);
        const h = src[k];
        const hL = src[z * res + xm];
        const hR = src[z * res + xp];
        const hD = src[zm * res + x];
        const hU = src[zp * res + x];
        const hMin = Math.min(hL, hR, hD, hU);
        const avg = 0.25 * (hL + hR + hD + hU);
        const maxAllow = talusSlope * cellM * (1 + hard[k] * 1.15);
        const slump = Math.max(0, h - hMin - maxAllow) * 0.22 * (1 - hard[k] * 0.8);
        const slope = Math.hypot((hR - hL) / (2 * cellM), (hU - hD) / (2 * cellM));
        const incise = 0.04 * (1 - hard[k] * 0.72) * Math.min(1.4, slope) * Math.min(1, Math.max(0, h - hMin) * 0.25);
        const smooth = Math.max(-0.35, Math.min(0.35, avg - h)) * (slope < talusSlope * 0.9 ? 0.14 : 0.04);
        dst[k] = h - slump - incise + smooth;
      }
    }
  }

  const finalH = (iterations & 1) === 0 ? hA : hB;
  const bakeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  return finalizeDemArrays(res, finalH, waterY, hard, false, bakeMs, net);
}

/**
 * Bake the 2048x2048 (~1.17 m/texel) Pacific Cathedral River Gorge DEM once on the GPU
 * with 64 hydraulic + thermal erosion iterations, then read back exact heights so
 * CPU tree roots, rock seats, CBT, and river water stay 100% locked to the GPU surface.
 * Destroys all temporary erosion buffers before returning.
 */
export async function bakeHeroGorgeDemGpu(
  device: GPUDevice,
  seed: number,
  targetRes = HERO_GORGE_GPU_RES,
  iterations = 64,
): Promise<HeroGorgeDem> {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const maxBind = device.limits?.maxStorageBufferBindingSize ?? 134_217_728;
  const res = targetRes * targetRes * 16 <= maxBind ? targetRes : 1024;
  const total = res * res;
  const cellM = HERO_GORGE_SIZE_M / res;
  const net = getHeroGorgeRiverNetwork();

  // Sample macro base on CPU once (fast ~35 ms at 1024 or ~130 ms at 2048).
  // For ultra-fast startup at 2048, evaluate exact base on a 512x512 lattice and bicubic-upsample,
  // then inject exact high-frequency river carve + basalt crags directly at 2048? Actually
  // 2048x2048 pure math is only 4M evals — evaluate at 512x512 base + exact river/noise at res!
  const initState = new Float32Array(total * 4);
  const waterY = new Float32Array(total);
  const hardness = new Float32Array(total);

  // Evaluate smooth macro river/mountain base on 512x512, then refine every texel near river & high slope.
  const baseRes = Math.min(res, 512);
  const baseStep = HERO_GORGE_SIZE_M / baseRes;
  const baseH = new Float32Array(baseRes * baseRes);
  const baseHard = new Float32Array(baseRes * baseRes);
  for (let z = 0; z < baseRes; z++) {
    const wz = -HERO_GORGE_HALF_M + (z + 0.5) * baseStep;
    for (let x = 0; x < baseRes; x++) {
      const wx = -HERO_GORGE_HALF_M + (x + 0.5) * baseStep;
      const b = evalHeroGorgeMacroBase(wx, wz, seed, net);
      const k = z * baseRes + x;
      baseH[k] = b.height;
      baseHard[k] = b.hardness;
    }
  }

  const bMax = baseRes - 1;
  const sampleBase = (arr: Float32Array, wx: number, wz: number): number => {
    const fx = Math.max(0, Math.min(bMax - 1e-5, (wx + HERO_GORGE_HALF_M) / baseStep - 0.5));
    const fz = Math.max(0, Math.min(bMax - 1e-5, (wz + HERO_GORGE_HALF_M) / baseStep - 0.5));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const ix1 = Math.min(bMax, ix + 1);
    const iz1 = Math.min(bMax, iz + 1);
    return lerp(
      lerp(arr[iz * baseRes + ix], arr[iz * baseRes + ix1], tx),
      lerp(arr[iz1 * baseRes + ix], arr[iz1 * baseRes + ix1], tx),
      tz,
    );
  };

  // Pre-rasterize exact river channel footprints into 2048x2048 waterY mask (O(segments * width), instant!).
  waterY.fill(HERO_GORGE_NO_WATER_Y);
  const stampChannel = (pts: readonly RiverSamplePoint[]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const hw = Math.max(a.halfWidth, b.halfWidth) + 2.5;
      const minX = Math.max(0, Math.floor((Math.min(a.x, b.x) - hw + HERO_GORGE_HALF_M) / cellM));
      const maxX = Math.min(res - 1, Math.ceil((Math.max(a.x, b.x) + hw + HERO_GORGE_HALF_M) / cellM));
      const minZ = Math.max(0, Math.floor((Math.min(a.z, b.z) - hw + HERO_GORGE_HALF_M) / cellM));
      const maxZ = Math.min(res - 1, Math.ceil((Math.max(a.z, b.z) + hw + HERO_GORGE_HALF_M) / cellM));
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const ab2 = Math.max(1e-6, abx * abx + abz * abz);
      for (let z = minZ; z <= maxZ; z++) {
        const wz = -HERO_GORGE_HALF_M + (z + 0.5) * cellM;
        for (let x = minX; x <= maxX; x++) {
          const wx = -HERO_GORGE_HALF_M + (x + 0.5) * cellM;
          const t = clamp01(((wx - a.x) * abx + (wz - a.z) * abz) / ab2);
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          const d = Math.hypot(wx - px, wz - pz);
          const warp = (Math.sin(wx * 0.055 + wz * 0.041) * 0.5 + Math.cos(wx * 0.031 - wz * 0.067) * 0.5) * 1.1;
          const localHw = lerp(a.halfWidth, b.halfWidth, t) + warp;
          if (d <= localHw) {
            const wy = lerp(a.waterY, b.waterY, t);
            const k = z * res + x;
            if (waterY[k] < -500 || wy < waterY[k]) {
              waterY[k] = wy;
              const u = clamp01(d / Math.max(0.5, localHw));
              const pool = Math.pow(1 - u * u, 0.82);
              const bedDepth = lerp(a.poolDepth, b.poolDepth, t) * (0.30 + 0.70 * pool);
              const cobble = Math.sin(wx * 0.27) * Math.cos(wz * 0.31) * 0.14;
              initState[k * 4] = wy - bedDepth + cobble * (0.4 + 0.6 * u);
              initState[k * 4 + 1] = wy;
            }
          }
        }
      }
    }
  };
  stampChannel(net.main);
  stampChannel(net.tributary);

  for (let z = 0; z < res; z++) {
    const wz = -HERO_GORGE_HALF_M + (z + 0.5) * cellM;
    for (let x = 0; x < res; x++) {
      const wx = -HERO_GORGE_HALF_M + (x + 0.5) * cellM;
      const k = z * res + x;
      const o = k * 4;
      const hd = sampleBase(baseHard, wx, wz);
      hardness[k] = hd;
      if (waterY[k] < -500) {
        // Aperiodic domain-warped fracture micro-relief (eliminates periodic diagonal corduroy striping).
        const microFrac = (ridgedFbm2(wx * 0.042 + 11.3, wz * 0.042 - 7.1, seed + 193, 2) - 0.5) * 0.65;
        initState[o] = sampleBase(baseH, wx, wz) + microFrac * (0.35 + 0.65 * hd);
        initState[o + 1] = HERO_GORGE_NO_WATER_Y;
      }
      initState[o + 2] = hd;
      initState[o + 3] = 0;
    }
  }

  const byteLen = total * 16;
  const bufA = device.createBuffer({
    label: "hero-gorge-erosion-a",
    size: byteLen,
    usage: 0x0080 /* STORAGE */ | 0x0008 /* COPY_DST */ | 0x0004 /* COPY_SRC */,
  });
  const bufB = device.createBuffer({
    label: "hero-gorge-erosion-b",
    size: byteLen,
    usage: 0x0080 /* STORAGE */ | 0x0008 /* COPY_DST */ | 0x0004 /* COPY_SRC */,
  });
  const paramBuf = device.createBuffer({
    label: "hero-gorge-erosion-params",
    size: 32,
    usage: 0x0040 /* UNIFORM */ | 0x0008 /* COPY_DST */,
  });
  const readBuf = device.createBuffer({
    label: "hero-gorge-erosion-readback",
    size: byteLen,
    usage: 0x0001 /* MAP_READ */ | 0x0008 /* COPY_DST */,
  });

  device.queue.writeBuffer(bufA, 0, initState);

  const shaderMod = device.createShaderModule({ label: "hero-gorge-erosion", code: HERO_GORGE_EROSION_WGSL });
  const pipeline = await device.createComputePipelineAsync({
    label: "hero-gorge-erosion-pipe",
    layout: "auto",
    compute: { module: shaderMod, entryPoint: "main" },
  });
  const bgAB = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: paramBuf } },
      { binding: 1, resource: { buffer: bufA } },
      { binding: 2, resource: { buffer: bufB } },
    ],
  });
  const bgBA = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: paramBuf } },
      { binding: 1, resource: { buffer: bufB } },
      { binding: 2, resource: { buffer: bufA } },
    ],
  });

  const pBuf = new ArrayBuffer(32);
  const pU32 = new Uint32Array(pBuf);
  const pF32 = new Float32Array(pBuf);
  pU32[0] = res;
  pF32[2] = cellM;
  pF32[3] = 0.055; // erodibility
  pF32[4] = 0.72; // talus slope (~35.8 deg base; basalt hardness doubles cliff threshold)
  pF32[5] = 0.24; // talusGain

  const wg = Math.ceil(res / 16);
  const batchSize = 8;
  for (let it = 0; it < iterations; it += batchSize) {
    const end = Math.min(iterations, it + batchSize);
    pU32[1] = it;
    device.queue.writeBuffer(paramBuf, 0, pBuf);
    const enc = device.createCommandEncoder({ label: "hero-gorge-erode-batch" });
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    for (let s = it; s < end; s++) {
      pass.setBindGroup(0, (s & 1) === 0 ? bgAB : bgBA);
      pass.dispatchWorkgroups(wg, wg, 1);
    }
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  const finalBuf = (iterations & 1) === 0 ? bufA : bufB;
  const copyEnc = device.createCommandEncoder({ label: "hero-gorge-erode-copy" });
  copyEnc.copyBufferToBuffer(finalBuf, 0, readBuf, 0, byteLen);
  device.queue.submit([copyEnc.finish()]);

  await readBuf.mapAsync(1 /* MAP_READ */);
  const mapped = new Float32Array(readBuf.getMappedRange());
  const outH = new Float32Array(total);
  for (let k = 0; k < total; k++) outH[k] = mapped[k * 4];
  readBuf.unmap();

  bufA.destroy();
  bufB.destroy();
  paramBuf.destroy();
  readBuf.destroy();

  const bakeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  return finalizeDemArrays(res, outH, waterY, hardness, true, bakeMs, net);
}

// ---------------------------------------------------------------------------
// CBT-Compatible Substrate Wrapper + Outer Bicubic 4-Ring Gorge Clipmap
// ---------------------------------------------------------------------------

export function bakeHeroGorgeMacroShadow(
  dem: HeroGorgeDem,
  packedTrees: Float32Array | null,
  sunDir: readonly [number, number, number],
  res = 1024,
): Uint8Array {
  const sl = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
  const sx = sunDir[0] / sl;
  const sy = Math.max(0.05, sunDir[1] / sl);
  const sz = sunDir[2] / sl;

  const total = res * res;
  const out = new Uint8Array(total * 4);
  const treeSun = new Float32Array(total);
  treeSun.fill(1.0);

  const cellM = dem.sizeM / res;
  const marchSteps = [10, 22, 38, 60, 90, 130, 180, 240, 310, 390, 480, 580, 700, 840];
  const halfM = dem.halfM;

  // Pass A: 14-step 10..840 m DEM canyon-wall shadow (G) and 3D shadow ceiling height (B).
  // Evaluate on at most 512x512 and bilinearly upsample to keep 1024^2 bakes fast (< 18 ms).
  const demRes = Math.min(res, 512);
  const evalDemCell = (wx: number, wz: number): [number, number] => {
    const gY = dem.sampleHeight(wx, wz);
    let maxOcc = 0;
    let pen = 0;
    for (let si = 0; si < marchSteps.length; si++) {
      const t = marchSteps[si];
      const rx = wx + sx * t;
      const rz = wz + sz * t;
      if (Math.abs(rx) > halfM || Math.abs(rz) > halfM) continue;
      const rH = dem.sampleHeight(rx, rz);
      const occAboveGnd = rH - sy * t - gY;
      if (occAboveGnd > maxOcc) maxOcc = occAboveGnd;
      if (occAboveGnd > 0) {
        const p = clamp01(occAboveGnd / (0.042 * t + 1.4));
        if (p > pen) pen = p;
        if (pen >= 0.999 && maxOcc >= 180) break;
      }
    }
    return [1 - pen, clamp01(maxOcc / 180.0)];
  };

  if (demRes === res) {
    for (let iz = 0; iz < res; iz++) {
      const wz = -halfM + (iz + 0.5) * cellM;
      for (let ix = 0; ix < res; ix++) {
        const wx = -halfM + (ix + 0.5) * cellM;
        const [gVal, bVal] = evalDemCell(wx, wz);
        const o = (iz * res + ix) * 4;
        out[o + 1] = Math.round(gVal * 255);
        out[o + 2] = Math.round(bVal * 255);
        out[o + 3] = 255;
      }
    }
  } else {
    const coarseCellM = dem.sizeM / demRes;
    const coarseG = new Float32Array(demRes * demRes);
    const coarseB = new Float32Array(demRes * demRes);
    for (let iz = 0; iz < demRes; iz++) {
      const wz = -halfM + (iz + 0.5) * coarseCellM;
      for (let ix = 0; ix < demRes; ix++) {
        const wx = -halfM + (ix + 0.5) * coarseCellM;
        const [gVal, bVal] = evalDemCell(wx, wz);
        const k = iz * demRes + ix;
        coarseG[k] = gVal;
        coarseB[k] = bVal;
      }
    }
    const maxC = demRes - 1;
    for (let iz = 0; iz < res; iz++) {
      const wz = -halfM + (iz + 0.5) * cellM;
      const fz = Math.max(0, Math.min(maxC - 1e-5, (wz + halfM) / coarseCellM - 0.5));
      const iz0 = Math.floor(fz);
      const iz1 = Math.min(maxC, iz0 + 1);
      const tz = fz - iz0;
      for (let ix = 0; ix < res; ix++) {
        const wx = -halfM + (ix + 0.5) * cellM;
        const fx = Math.max(0, Math.min(maxC - 1e-5, (wx + halfM) / coarseCellM - 0.5));
        const ix0 = Math.floor(fx);
        const ix1 = Math.min(maxC, ix0 + 1);
        const tx = fx - ix0;
        const g00 = coarseG[iz0 * demRes + ix0];
        const g10 = coarseG[iz0 * demRes + ix1];
        const g01 = coarseG[iz1 * demRes + ix0];
        const g11 = coarseG[iz1 * demRes + ix1];
        const b00 = coarseB[iz0 * demRes + ix0];
        const b10 = coarseB[iz0 * demRes + ix1];
        const b01 = coarseB[iz1 * demRes + ix0];
        const b11 = coarseB[iz1 * demRes + ix1];
        const gVal = (g00 * (1 - tx) + g10 * tx) * (1 - tz) + (g01 * (1 - tx) + g11 * tx) * tz;
        const bVal = (b00 * (1 - tx) + b10 * tx) * (1 - tz) + (b01 * (1 - tx) + b11 * tx) * tz;
        const o = (iz * res + ix) * 4;
        out[o + 1] = Math.round(gVal * 255);
        out[o + 2] = Math.round(bVal * 255);
        out[o + 3] = 255;
      }
    }
  }

  const syClamped = Math.max(0.18, sy);
  const cotX = sx / syClamped;
  const cotZ = sz / syClamped;
  const splatShadowDisc = (px: number, pz: number, rEff: number, strength: number, floorVal: number) => {
    const invR = 1 / rEff;
    const ix0 = Math.max(0, Math.floor((px - rEff + halfM) / cellM));
    const ix1 = Math.min(res - 1, Math.ceil((px + rEff + halfM) / cellM));
    const iz0 = Math.max(0, Math.floor((pz - rEff + halfM) / cellM));
    const iz1 = Math.min(res - 1, Math.ceil((pz + rEff + halfM) / cellM));
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = -halfM + (iz + 0.5) * cellM;
      const dz = (cz - pz) * invR;
      const dz2 = dz * dz;
      if (dz2 >= 1.0) continue;
      const row = iz * res;
      for (let ix = ix0; ix <= ix1; ix++) {
        const cx = -halfM + (ix + 0.5) * cellM;
        const dx = (cx - px) * invR;
        const d2 = dx * dx + dz2;
        if (d2 >= 1.0) continue;
        const falloff = 1.0 - d2;
        const idx = row + ix;
        const next = treeSun[idx] * (1.0 - strength * falloff);
        treeSun[idx] = next < floorVal ? floorVal : next;
      }
    }
  };

  // Pass B: Sun-projected directional tree-crown ground shadows for all packedTrees (TREE_STRIDE = 10:
  // [0]=x, [1]=y, [2]=z, [3]=species, [4]=height, [5]=crownRadius, [6]=crownBase, [7]=trunkRadius).
  if (packedTrees && packedTrees.length >= 10) {
    const hFracs = [0.38, 0.62, 0.84];
    const rMuls = [1.05, 0.92, 0.62];

    for (let o = 0; o + 9 < packedTrees.length; o += 10) {
      const tx = packedTrees[o];
      const tz = packedTrees[o + 2];
      const th = packedTrees[o + 4];
      const tRad = Math.max(1.8, packedTrees[o + 5]);
      const tBase = packedTrees[o + 6];
      const crownSpan = Math.max(0.5, th - tBase);

      for (let k = 0; k < 3; k++) {
        const hAbove = tBase + crownSpan * hFracs[k];
        const px = tx - hAbove * cotX;
        const pz = tz - hAbove * cotZ;
        splatShadowDisc(px, pz, tRad * rMuls[k], 0.42, 0.26);
      }
    }
  }

  // Pass C: Project the Chapter 1 `t2_basalt_rock_arch` span deck + left/right pillars into R so
  // water receives a smooth directional arch shadow with zero VSM page-boundary rectangles.
  {
    const net = getHeroGorgeRiverNetwork();
    const archR = queryHeroGorgeRiver(HERO_GORGE_ARCH_CENTER.x, HERO_GORGE_ARCH_CENTER.z, net);
    const archSpanM = Math.max(60, archR.halfWidth * 4.65);
    const archCx = HERO_GORGE_ARCH_CENTER.x + archR.tz * archR.signedOffset;
    const archCz = HERO_GORGE_ARCH_CENTER.z - archR.tx * archR.signedOffset;
    const bankNx = -archR.tz;
    const bankNz = archR.tx;
    // Deck spans across the river (`s = -0.45..0.45 * archSpanM`) ~19..24 m above waterY.
    for (let i = 0; i <= 14; i++) {
      const u = i / 14;
      const lat = (u - 0.5) * 0.90 * archSpanM;
      const ax = archCx + bankNx * lat;
      const az = archCz + bankNz * lat;
      const hDeck = 21.5 + Math.abs(u - 0.5) * 3.0;
      const rDeck = 6.2;
      splatShadowDisc(ax - hDeck * cotX, az - hDeck * cotZ, rDeck, 0.62, 0.22);
      // Pillars at left & right abutments (`|u - 0.5| >= 0.30`).
      if (Math.abs(u - 0.5) >= 0.30) {
        for (const hP of [4, 10, 16]) {
          splatShadowDisc(ax - hP * cotX, az - hP * cotZ, 6.8, 0.58, 0.22);
        }
      }
    }
  }

  for (let i = 0; i < total; i++) {
    out[i * 4] = Math.round(treeSun[i] * 255);
  }
  return out;
}

export interface HeroGorgeTerrainSystem {
  readonly group: THREE.Group;
  readonly depthScene: THREE.Scene;
  readonly dem: HeroGorgeDem;
  readonly substrateGrid: SubstrateGrid;
  readonly substrate: BiomeSubstrate;
  readonly heightTex: THREE.DataTexture;
  readonly edaphicTex: THREE.DataTexture;
  readonly macroShadowTex: THREE.DataTexture;
  readonly scansReady: Promise<boolean>;
  macroSun3d(at: Vec3): Float;
  groundSunAt(xz: Vec2, yWorld?: Float): Float;
  updateMacroShadow(sunDir: THREE.Vector3, packedTrees: Float32Array | null): void;
  setCbtBounds(cx: number, cz: number, half: number, active: boolean): void;
  setSkyViewTexture(tex: THREE.Texture | null, sunColor?: readonly [number, number, number]): void;
  setGroundShadowTexture(tex: THREE.Texture | null): void;
  setCloudShadowTexture(
    tex: THREE.Texture | null,
    bsmBasis?: {
      right: readonly [number, number, number];
      up: readonly [number, number, number];
      halfExtent: number;
      halfExtentV: number;
      cloudMidM?: number;
    },
  ): void;
  setLighting(sunDir: THREE.Vector3, sunTint: THREE.Vector3, shadeTint: THREE.Vector3, skyZen: THREE.Vector3, timeS: number, wetness: number): void;
  setWaterInfo(waterLevelRef: number): void;
  setReflectionClipY(clipY: number): void;
  updateCenter(camX: number, camZ: number, camY?: number): void;
  getGpuResourceCounts(): { buffers: number; textures: number };
  dispose(): void;
}

function buildSeamlessGorgeGrid(halfExtent: number, segs: number): THREE.BufferGeometry {
  const row = segs + 1;
  const pos = new Float32Array(row * row * 3);
  const idx = new Uint32Array(segs * segs * 6);
  for (let iz = 0; iz <= segs; iz++) {
    const z = -halfExtent + (iz / segs) * (halfExtent * 2);
    for (let ix = 0; ix <= segs; ix++) {
      const x = -halfExtent + (ix / segs) * (halfExtent * 2);
      const o = (iz * row + ix) * 3;
      pos[o] = x;
      pos[o + 1] = 0;
      pos[o + 2] = z;
    }
  }
  let p = 0;
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      idx[p++] = a;
      idx[p++] = c;
      idx[p++] = b;
      idx[p++] = b;
      idx[p++] = c;
      idx[p++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 120, 0), halfExtent * 1.9);
  return geo;
}

export function createHeroGorgeTerrainSystem(
  dem: HeroGorgeDem,
  opts: {
    noiseTex: THREE.DataTexture;
    vsmShadows: EndlessVsmShadows;
    worldShadows?: HeroGorgeWorldShadows;
    canopy: BiomeCanopy;
    scans?: boolean;
  },
): HeroGorgeTerrainSystem {
  const { noiseTex, vsmShadows, worldShadows, canopy } = opts;
  const useScans = opts.scans !== false;

  const heightTex = new THREE.DataTexture(dem.heightRgba16f, dem.res, dem.res, THREE.RGBAFormat, THREE.HalfFloatType);
  heightTex.colorSpace = THREE.NoColorSpace;
  heightTex.minFilter = THREE.LinearFilter;
  heightTex.magFilter = THREE.LinearFilter;
  heightTex.wrapS = THREE.ClampToEdgeWrapping;
  heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;

  const edaphicTex = new THREE.DataTexture(dem.edaphicRgba8, dem.res, dem.res, THREE.RGBAFormat, THREE.UnsignedByteType);
  edaphicTex.colorSpace = THREE.NoColorSpace;
  edaphicTex.minFilter = THREE.LinearFilter;
  edaphicTex.magFilter = THREE.LinearFilter;
  edaphicTex.wrapS = THREE.ClampToEdgeWrapping;
  edaphicTex.wrapT = THREE.ClampToEdgeWrapping;
  edaphicTex.generateMipmaps = false;
  edaphicTex.needsUpdate = true;

  const MACRO_SHADOW_RES = 1024;
  const macroShadowData = new Uint8Array(MACRO_SHADOW_RES * MACRO_SHADOW_RES * 4);
  macroShadowData.fill(255);
  const macroShadowTex = new THREE.DataTexture(
    macroShadowData,
    MACRO_SHADOW_RES,
    MACRO_SHADOW_RES,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  macroShadowTex.colorSpace = THREE.NoColorSpace;
  macroShadowTex.minFilter = THREE.LinearFilter;
  macroShadowTex.magFilter = THREE.LinearFilter;
  macroShadowTex.wrapS = THREE.ClampToEdgeWrapping;
  macroShadowTex.wrapT = THREE.ClampToEdgeWrapping;
  macroShadowTex.generateMipmaps = false;
  macroShadowTex.needsUpdate = true;
  let lastMacroShadowKey = "";
  let activeMacroShadowTex: THREE.Texture = macroShadowTex;
  const macroShadowNodes: ReturnType<typeof texture>[] = [];

  // Lightweight SubstrateGrid + BiomeSubstrate adapter for `createBiomeCbtBridge`.
  const substrateGrid: SubstrateGrid = {
    nx: dem.res,
    nz: dem.res,
    x0: -dem.halfM,
    z0: -dem.halfM,
    cell: dem.cellM,
    width: dem.sizeM,
    depth: dem.sizeM,
    heights: dem.height,
    normals: dem.normals,
    slopeDeg: dem.slopeDeg,
    concavity: new Float32Array(0),
    moisture: dem.moisture,
    soilPh: new Float32Array(0),
    fertility: new Float32Array(0),
    exposure: new Float32Array(0),
  };

  const bounds = { x0: -dem.halfM, z0: -dem.halfM, width: dem.sizeM, depth: dem.sizeM };
  const invSize = 1 / dem.sizeM;
  const subUv = (xz: Vec2) =>
    clamp(vec2(xz.x.add(dem.halfM).mul(invSize), xz.y.add(dem.halfM).mul(invSize)), vec2(0.0005), vec2(0.9995));

  const substrate: BiomeSubstrate = {
    grid: substrateGrid,
    bounds,
    edaphicTex,
    heightTex,
    heightAt: (x: number, z: number) => dem.sampleHeight(x, z),
    sample: (xz: Vec2) => {
      const h = texture(heightTex, subUv(xz)).level(float(0));
      const nxz = h.gb;
      const ny = sqrt(max(float(0.05), float(1).sub(dot(nxz, nxz))));
      return { height: h.r, normal: normalize(vec3(nxz.x, ny, nxz.y)) };
    },
    sampleHeightTex: (xz: Vec2) => texture(heightTex, subUv(xz)).level(float(0)).r,
    sampleNormalXZTex: (xz: Vec2) => texture(heightTex, subUv(xz)).level(float(0)).gb,
    sampleEdaphic: (xz: Vec2) => {
      const e = texture(edaphicTex, subUv(xz)).level(float(0));
      return { moisture: e.r, soilPh: e.g, fertility: e.b, exposure: e.a };
    },
    sampleCpu: (x: number, z: number) => {
      const n = dem.sampleNormal(x, z);
      const slopeDeg = (Math.acos(Math.max(0, Math.min(1, n[1]))) * 180) / Math.PI;
      return {
        height: dem.sampleHeight(x, z),
        normal: n,
        slopeDeg,
        aspectRad: Math.atan2(n[2], n[0]),
        concavity: 0,
        moisture: 0.65,
        soilPh: 0.42,
        fertility: 0.6,
        exposure: 0.3,
      };
    },
    refreshEdaphicTexture: () => {},
    dispose: () => {},
  };

  // Optional real PBR rock & woodland-floor scan arrays (reused cleanly across the outer clipmap).
  const placeholderArr = new THREE.DataArrayTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1);
  placeholderArr.minFilter = placeholderArr.magFilter = THREE.LinearFilter;
  placeholderArr.generateMipmaps = false;
  placeholderArr.needsUpdate = true;

  const rockAlbNodes: ReturnType<typeof texture>[] = [];
  const floorAlbNodes: ReturnType<typeof texture>[] = [];
  let activeRockAlb: THREE.DataArrayTexture = placeholderArr;
  let activeFloorAlb: THREE.DataArrayTexture = placeholderArr;
  const uRockScanOn = uniform(0);
  const uFloorScanOn = uniform(0);

  let rockScanHandle: { arrays: RockScanArrays; release(): void } | null = null;
  let floorScanHandle: { arrays: BiomeFloorScanArrays; release(): void } | null = null;
  let disposed = false;

  const scansReady = useScans
    ? Promise.all([acquireRockScanArrays(), acquireBiomeFloorScans()]).then(([r, f]) => {
        if (disposed) {
          r?.release();
          f?.release();
          return false;
        }
        if (r) {
          rockScanHandle = r;
          activeRockAlb = r.arrays.albedo;
          for (const n of rockAlbNodes) n.value = activeRockAlb;
          uRockScanOn.value = 1;
        }
        if (f) {
          floorScanHandle = f;
          activeFloorAlb = f.arrays.albedo;
          for (const n of floorAlbNodes) n.value = activeFloorAlb;
          uFloorScanOn.value = 1;
        }
        return Boolean(r || f);
      })
    : Promise.resolve(false);

  const placeholderSky = new THREE.DataTexture(new Uint8Array([140, 175, 225, 255]), 1, 1, THREE.RGBAFormat);
  placeholderSky.minFilter = placeholderSky.magFilter = THREE.LinearFilter;
  placeholderSky.generateMipmaps = false;
  placeholderSky.needsUpdate = true;
  let activeSkyViewTex: THREE.Texture = placeholderSky;
  const skyViewNodes: ReturnType<typeof texture>[] = [];
  const uSkyViewOn = uniform(0);

  const placeholderCloud = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  placeholderCloud.minFilter = placeholderCloud.magFilter = THREE.LinearFilter;
  placeholderCloud.generateMipmaps = false;
  placeholderCloud.needsUpdate = true;
  let activeBsmTex: THREE.Texture = placeholderCloud;
  const bsmTexNodes: ReturnType<typeof texture>[] = [];
  const uBsmRight = uniform(new THREE.Vector3(1, 0, 0));
  const uBsmUp = uniform(new THREE.Vector3(0, 0, 1));
  const uBsmParams = uniform(new THREE.Vector4(22000, 22000, 3600, 0));

  const uCenter = uniform(new THREE.Vector2(0, 0));
  const uInnerBounds = uniform(new THREE.Vector4(0, 0, 120, 1)); // (cx, cz, halfM, active)
  const uCamPos = uniform(new THREE.Vector3(0, 60, 0));
  const uCbtBounds = uniform(new THREE.Vector4(0, 0, 75, 0)); // (cx, cz, half, active)
  const uSunDir = uniform(new THREE.Vector3(0.45, 0.55, 0.7).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.4, 1.25, 1.0));
  const uShadeTint = uniform(new THREE.Vector3(0.32, 0.44, 0.58));
  const uSkyZen = uniform(new THREE.Vector3(0.28, 0.52, 0.90));
  const uWetness = uniform(0.22);
  const uWaterRef = uniform(-9999);
  const uReflClipY = uniform(-9999);
  const uTime = uniform(0);

  // Vertex- & fragment-safe BeerShadowMap cloud visibility helper.
  const sampleCloudVis = (posW: Vec3): Float => {
    const relBsm = posW.sub(vec3(float(0), uBsmParams.z, float(0)));
    const su = dot(relBsm, uBsmRight).mul(float(0.5).div(max(uBsmParams.x, float(1)))).add(0.5);
    const sv = dot(relBsm, uBsmUp).mul(float(0.5).div(max(uBsmParams.y, float(1)))).add(0.5);
    const bsmNode = texture(activeBsmTex, clamp(vec2(su, sv), vec2(0.01), vec2(0.99)));
    bsmTexNodes.push(bsmNode);
    const bsmRaw = bsmNode.level(float(0));
    return mix(float(1.0), mix(float(0.46), float(1.0), exp(bsmRaw.z.mul(-0.42))), uBsmParams.w);
  };

  // Unified macro gorge + cloud + distant-tree shadow helpers shared by all scene receivers.
  const macroSun3d = (at: Vec3): Float => {
    const mUv = subUv(vec2(at.x, at.z));
    const m = texture(macroShadowTex, mUv).level(float(0));
    const gY = texture(heightTex, mUv).level(float(0)).r;
    const ceilM = m.b.mul(180.0);
    const agl = max(float(0), at.y.sub(gY));
    const canyon3d = mix(m.g, float(1.0), smoothstep(ceilM.sub(4.0), ceilM.add(8.0), agl));
    return canyon3d.mul(sampleCloudVis(at));
  };

  const groundSunAt = (xz: Vec2, yWorld?: Float): Float => {
    const mUv = subUv(xz);
    const m = texture(macroShadowTex, mUv).level(float(0));
    const yAt = yWorld ?? texture(heightTex, mUv).level(float(0)).r;
    const posW = vec3(xz.x, yAt, xz.y);
    const dist = length(posW.sub(uCamPos));
    const vsmS = vsmShadows.sampleVsmAt(vec3(xz.x, yAt.add(0.10), xz.y), float(0.0016));
    const fade = float(1.0).sub(smoothstep(float(215), float(285), dist));
    const caster = mix(m.r, vsmS.x, vsmS.y.mul(fade));
    return caster.mul(m.g).mul(sampleCloudVis(posW));
  };

  // Fast 4-tap cubic B-spline height lookup (exact match with `cbtTerrain.ts` `sampleSmoothHeight`).
  const dimsV = vec2(dem.res, dem.res);
  const invDimsV = vec2(1 / dem.res, 1 / dem.res);
  const sampleSmoothGorge = Fn(([wx, wz]: [Float, Float]) => {
    const uvLin = clamp(
      vec2((wx.add(dem.halfM).mul(invSize)), (wz.add(dem.halfM).mul(invSize))),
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
    const h00 = texture(heightTex, vec2(t0.x, t0.y)).level(float(0));
    const h10 = texture(heightTex, vec2(t1.x, t0.y)).level(float(0));
    const h01 = texture(heightTex, vec2(t0.x, t1.y)).level(float(0));
    const h11 = texture(heightTex, vec2(t1.x, t1.y)).level(float(0));
    return mix(mix(h00, h10, s1.x), mix(h01, h11, s1.x), s1.y);
  });

  // Fast 1-tap hardware-linear height lookup for vertex displacement (keeps 4-tap B-spline in fragment).
  const sampleHeightFast = Fn(([wx, wz]: [Float, Float]) => {
    const uvLin = clamp(
      vec2(wx.add(dem.halfM).mul(invSize), wz.add(dem.halfM).mul(invSize)),
      invDimsV.mul(0.5),
      vec2(1).sub(invDimsV.mul(0.5)),
    );
    return texture(heightTex, uvLin).level(float(0)).r;
  });

  // Unified single-shader 2-ring terrain (ZERO CBT square seam, ZERO Z-fighting, ZERO cracks!):
  //   - Outer 200x200 grid (12.0 m spacing, [-1200, +1200]) discards strictly inside the inner ring.
  //   - Inner 120x120 grid (2.0 m spacing, +-120 m snapped to 12 m) stitches perimeter edges linearly
  //     to the enclosing 12.0 m outer vertices so edges coincide identically with zero T-junction cracks!
  const buildGorgeColorNode = (cutInnerRing: boolean) => Fn(() => {
    const wp = positionWorld;
    Discard(wp.y.lessThan(uReflClipY));

    const xz = vec2(wp.x, wp.z);
    // Discard fragments strictly inside active CBT micropolygon interior (when ?cbt=1 opt-in).
    const cbtDist = max(abs(xz.x.sub(uCbtBounds.x)), abs(xz.y.sub(uCbtBounds.y)));
    Discard(uCbtBounds.w.greaterThan(0.5).and(cbtDist.lessThan(uCbtBounds.z.sub(3.5))));
    if (cutInnerRing) {
      const innerDist = max(abs(xz.x.sub(uInnerBounds.x)), abs(xz.y.sub(uInnerBounds.y)));
      Discard(uInnerBounds.w.greaterThan(0.5).and(innerDist.lessThan(uInnerBounds.z.sub(0.05))));
    }

    // One base TextureNode per material & array texture keeps each WGSL stage well under the 16-texture cap.
    const rockAlbBase = texture(activeRockAlb);
    const floorAlbBase = texture(activeFloorAlb);
    rockAlbNodes.push(rockAlbBase);
    floorAlbNodes.push(floorAlbBase);
    const sampleRockAlb = (uvNode: Vec2, layer: number) => rockAlbBase.sample(uvNode).depth(int(layer)).level(float(0));
    const sampleFloorAlb = (uvNode: Vec2, layer: number) => floorAlbBase.sample(uvNode).depth(int(layer)).level(float(0));
    const heightBase = texture(heightTex);

    const demUv0 = clamp(
      vec2(xz.x.add(dem.halfM).mul(invSize), xz.y.add(dem.halfM).mul(invSize)),
      invDimsV.mul(0.5),
      vec2(1).sub(invDimsV.mul(0.5)),
    );
    // Use 4-tap cubic B-spline only inside the 0..120 m inner ring; 1 hardware-linear tap suffices beyond 120 m.
    const hData = cutInnerRing ? heightBase.sample(demUv0).level(float(0)) : sampleSmoothGorge(xz.x, xz.y);
    const nxzRaw = hData.gb;
    const nyRaw = sqrt(max(float(0.06), float(1).sub(dot(nxzRaw, nxzRaw))));
    const rawN = normalize(vec3(nxzRaw.x, nyRaw, nxzRaw.y));
    const rawSlope = sqrt(max(float(0), float(1).sub(rawN.y.mul(rawN.y)))).div(max(rawN.y, float(0.1)));

    // Smooth steep-slope macro DEM normals via 4-tap +-2.2 m gradient filter (skip on gentle outer slopes).
    const gOff = float(2.2 * invSize);
    const baseN = rawN.toVar();
    const evalSmoothN = () => {
      const hXm = heightBase.sample(clamp(vec2(demUv0.x.sub(gOff), demUv0.y), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)))).level(float(0)).r;
      const hXp = heightBase.sample(clamp(vec2(demUv0.x.add(gOff), demUv0.y), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)))).level(float(0)).r;
      const hZm = heightBase.sample(clamp(vec2(demUv0.x, demUv0.y.sub(gOff)), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)))).level(float(0)).r;
      const hZp = heightBase.sample(clamp(vec2(demUv0.x, demUv0.y.add(gOff)), invDimsV.mul(0.5), vec2(1).sub(invDimsV.mul(0.5)))).level(float(0)).r;
      const smoothN = normalize(vec3(hXm.sub(hXp).div(4.4), float(1.0), hZm.sub(hZp).div(4.4)));
      return normalize(mix(rawN, smoothN, smoothstep(float(0.35), float(0.85), rawSlope).mul(0.78)));
    };
    if (cutInnerRing) {
      If(rawSlope.greaterThan(float(0.34)), () => {
        baseN.assign(evalSmoothN());
      });
    } else {
      baseN.assign(evalSmoothN());
    }
    const slope = sqrt(max(float(0), float(1).sub(baseN.y.mul(baseN.y)))).div(max(baseN.y, float(0.1)));
    const steep = smoothstep(float(0.30), float(0.66), slope);
    const dist = length(wp.sub(uCamPos));

    const canUv = clamp(
      vec2(xz.x.sub(canopy.fields.x0).div(canopy.fields.width), xz.y.sub(canopy.fields.z0).div(canopy.fields.depth)),
      vec2(0.001),
      vec2(0.999),
    );
    const canSample = texture(canopy.canopyTex, canUv).level(float(0));
    const shelter = canSample.r;
    const inWater = hData.a;

    // Multi-scale noise & triplanar fractured columnar-basalt projection (0 extra texture bindings!).
    const nMacro = texture(noiseTex, xz.mul(0.0075)).r;
    const nMid = texture(noiseTex, xz.mul(0.043)).g;
    const nFine = texture(noiseTex, xz.mul(0.21)).b;
    const nWarp = texture(noiseTex, vec2(wp.x.mul(0.017).add(wp.z.mul(0.011)), wp.y.mul(0.019))).rg;

    const absN = abs(baseN);
    const wRaw = pow(max(absN, vec3(0.001)), vec3(4.0));
    const wTri = wRaw.div(max(wRaw.x.add(wRaw.y).add(wRaw.z), float(1e-4)));

    // Single triplanar rock scan sampling eliminates vertical UV stretching on 60 deg walls.
    const rockXy = sampleRockAlb(vec2(wp.x, wp.y).mul(0.048).add(nWarp.mul(0.035)), 4).rgb;
    const rockZy = sampleRockAlb(vec2(wp.z, wp.y).mul(0.048).add(nWarp.mul(0.035)), 4).rgb;
    const rockXz = sampleRockAlb(xz.mul(0.056), 4).rgb;
    const rockScanRaw = rockXy.mul(wTri.z).add(rockZy.mul(wTri.x)).add(rockXz.mul(wTri.y));
    const rockScan = pow(max(rockScanRaw, vec3(0.01)), vec3(2.2));
    const rockLuma = dot(rockScan, vec3(0.299, 0.587, 0.114));

    const mossScanRaw = sampleRockAlb(xz.mul(0.13).add(vec2(wp.y.mul(0.03), float(0))), MOSS_SCAN_LAYER).rgb;
    const mossScan = pow(max(mossScanRaw, vec3(0.01)), vec3(2.2));
    const floorScan = sampleFloorAlb(xz.mul(0.12), WOODLAND_FLOOR_LAYER).rgb;

    // Non-periodic fractured basalt bedding & angular vertical rock facets (zero zebra contour rings!).
    const yBed = wp.y.mul(0.045).add(nMacro.mul(0.65));
    const bedNoiseA = texture(noiseTex, vec2(yBed, nWarp.y.mul(0.45))).r;
    const bedNoiseB = texture(noiseTex, vec2(yBed.mul(2.3).add(0.37), wp.x.add(wp.z).mul(0.0085))).g;
    const bedding = smoothstep(float(0.16), float(0.86), bedNoiseA.mul(0.62).add(bedNoiseB.mul(0.38)));
    const bedCrevice = mix(float(0.55), float(1.0), smoothstep(float(0.10), float(0.55), bedNoiseB));

    const sSide = wp.x.mul(wTri.z).add(wp.z.mul(wTri.x));
    const jointN = texture(noiseTex, vec2(sSide.mul(0.042).add(nWarp.y.mul(0.18)), wp.y.mul(0.022))).rg;
    const jointCrack = mix(float(0.58), float(1.0), smoothstep(float(0.08), float(0.42), abs(jointN.r.sub(0.5)).mul(2.0)));
    const jointFine = mix(float(0.65), float(1.0), smoothstep(float(0.06), float(0.36), abs(jointN.g.sub(0.5)).mul(2.0)));
    const colFracture = min(jointCrack, jointFine);

    const rockCrevice = clamp(colFracture.mul(0.65).add(bedCrevice.mul(0.35)), float(0), float(1));
    const cavityAo = mix(float(0.34), float(1.0), rockCrevice.mul(0.62).add(clamp(rockLuma.mul(1.8), float(0), float(1)).mul(0.38)));

    // Cool dark volcanic slate-basalt palette matched tightly to 3D `rock-crag` ledges.
    const basaltWarm = vec3(0.084, 0.088, 0.094);
    const basaltCool = vec3(0.040, 0.046, 0.054);
    const basaltProc = mix(basaltCool, basaltWarm, bedding.mul(0.52).add(nFine.mul(0.28)).add(jointN.r.mul(0.20)));
    const basaltCol = mix(basaltProc, mix(basaltProc, rockScan.mul(0.76), float(0.78)), uRockScanOn)
      .mul(mix(float(1.0), cavityAo, steep));

    const duffProc = mix(vec3(0.052, 0.042, 0.025), vec3(0.095, 0.076, 0.044), nMid.mul(0.55).add(nFine.mul(0.45)));
    const duffCol = mix(duffProc, mix(duffProc, floorScan.mul(0.84), float(0.82)), uFloorScanOn);

    const mossProc = mix(vec3(0.034, 0.068, 0.022), vec3(0.082, 0.132, 0.040), nMid.mul(0.5).add(nMacro.mul(0.5)));
    const mossCol = mix(mossProc, mix(mossProc, mossScan.mul(0.86), float(0.72)), uRockScanOn);

    // Rich textured meadow/bench turf blended with floor/moss scans (zero flat putting-green patches!).
    const turfTint = mix(vec3(0.064, 0.112, 0.032), vec3(0.118, 0.168, 0.048), nMid.mul(0.55).add(nMacro.mul(0.45)));
    const turfScan = mix(turfTint, turfTint.mul(floorScan.mul(2.1).add(0.48)), uFloorScanOn.mul(0.78));
    const meadowGrass = mix(turfScan, mossCol.mul(1.06), smoothstep(float(0.32), float(0.76), nMid.mul(0.6).add(nFine.mul(0.4))).mul(0.42));

    // Blend: river cobbles/gravel point bars -> woodland duff/moss under trees & slopes -> textured meadow turf -> fractured basalt cliffs/talus.
    // Restrict meadow grass to gentle open benches/meadows; steep un-canopied slopes become dark basalt talus/scree & humus.
    const forestCover = clamp(shelter.mul(1.25), float(0), float(1));
    const slopeDuff = smoothstep(float(0.24), float(0.46), slope);
    const grassFade = float(1.0).sub(smoothstep(float(0.28), float(0.42), slope));
    const rockSlope = smoothstep(
      mix(float(0.36), float(0.62), forestCover),
      mix(float(0.74), float(1.04), forestCover),
      slope,
    );
    const meadowOrDuff = mix(duffCol, meadowGrass, grassFade);
    let albedo = mix(meadowOrDuff, duffCol, smoothstep(float(0.08), float(0.50), shelter));
    const midSlopeMoss = smoothstep(float(0.26), float(0.52), slope).mul(float(1).sub(smoothstep(float(0.72), float(1.02), slope)));
    albedo = mix(albedo, mossCol.mul(1.08), clamp(shelter.mul(0.56).add(slopeDuff.mul(0.30)).add(float(0.30).mul(nMacro)).add(midSlopeMoss.mul(0.40)).mul(float(1).sub(rockSlope.mul(0.78))), float(0), float(1)));
    albedo = mix(albedo, basaltCol, rockSlope);
    // Lush dark moss & pale lichen draping upward-facing basalt ledges & bedding crevices.
    const ledgeUp = smoothstep(float(0.34), float(0.76), baseN.y);
    const rockMoss = ledgeUp.mul(smoothstep(float(0.28), float(0.74), nMacro.mul(0.55).add(bedding.mul(0.45))));
    albedo = mix(albedo, mossCol.mul(0.84), rockMoss.mul(steep).mul(0.78));
    const lichenMask = smoothstep(float(0.70), float(0.92), nMid.mul(0.5).add(rockLuma.mul(0.5))).mul(steep).mul(float(1).sub(inWater));
    albedo = mix(albedo, vec3(0.125, 0.145, 0.118), lichenMask.mul(0.32));

    // Alluvial river-cobble & bleached-gravel point-bar margin on gentle inner riverbanks
    // (gated by `inWater > 0.005` or high `edaphic moisture > 0.84` so sloped downstream banks stay clean).
    const edaphMoist = texture(edaphicTex, demUv0).level(float(0)).r;
    const nearWaterBand = smoothstep(float(0.02), float(0.52), inWater).mul(float(1).sub(steep.mul(0.65)));
    const barAllow = max(smoothstep(float(0.005), float(0.08), inWater), smoothstep(float(0.84), float(0.94), edaphMoist));
    const elevAboveRef = clamp(wp.y.sub(uWaterRef), float(0.0), float(3.0));
    const gravelBar = smoothstep(float(0.24), float(0.08), slope)
      .mul(smoothstep(float(2.2), float(0.15), elevAboveRef))
      .mul(barAllow)
      .mul(smoothstep(float(0.26), float(0.74), nMacro.mul(0.55).add(nMid.mul(0.45))));
    const dryGravelTone = mix(vec3(0.072, 0.070, 0.064), vec3(0.118, 0.114, 0.106), nFine.mul(0.55).add(nMid.mul(0.45)));
    const dryGravelScan = mix(dryGravelTone, dryGravelTone.mul(rockScan.mul(2.0).add(0.45)), uRockScanOn.mul(0.65));
    const cobbleTone = mix(vec3(0.042, 0.040, 0.036), vec3(0.118, 0.110, 0.098), nFine.mul(0.55).add(nMid.mul(0.45)));
    const cobbleScan = mix(cobbleTone, cobbleTone.mul(rockScan.mul(2.0).add(0.45)), uRockScanOn.mul(0.65));
    const bankCollar = clamp(nearWaterBand.mul(smoothstep(float(0.18), float(0.72), nMid.mul(0.5).add(0.5))), float(0), float(1));
    albedo = mix(albedo, dryGravelScan, clamp(gravelBar.mul(0.72), float(0), float(1)));
    albedo = mix(albedo, cobbleScan, bankCollar);

    // Macro evergreen salal/huckleberry shrub & scree relief on distant upland slopes (0 extra bindings).
    const uplandMask = smoothstep(float(55), float(135), dist)
      .mul(float(1.0).sub(smoothstep(float(0.01), float(0.08), inWater)))
      .mul(float(1.0).sub(rockSlope.mul(0.72)));
    const shrubWarp = texture(noiseTex, xz.mul(0.026)).rg.sub(0.5).mul(0.16);
    const shrubN = texture(noiseTex, xz.mul(0.078).add(shrubWarp)).rgb;
    const shrubClump = smoothstep(float(0.28), float(0.76), shrubN.r.mul(0.62).add(nMacro.mul(0.38)));
    const shrubField = shrubN.g.mul(0.58).add(shrubN.b.mul(0.42));
    const salalCol = vec3(0.022, 0.050, 0.019);
    const humusHollow = vec3(0.032, 0.027, 0.018);
    const uplandBreakup = mix(mix(humusHollow, basaltCol.mul(0.85), float(0.22)), salalCol, shrubClump);
    albedo = mix(albedo, uplandBreakup, uplandMask.mul(mix(float(0.42), float(0.76), shrubClump)));
    albedo = albedo.mul(mix(float(1.0), mix(float(0.56), float(1.06), shrubField), uplandMask));

    // Deepen ground beneath closed-canopy conifer crowns for rich old-growth forest-floor depth.
    const canopyAo = mix(float(1.0), float(0.28), clamp(shelter.mul(1.15), float(0), float(1)));
    albedo = albedo.mul(canopyAo);

    // Wet sheen darkening during misty/rainy moods or along damp cobble shorelines
    const wetEff = clamp(uWetness.add(bankCollar.mul(0.72)).add(inWater.mul(0.8)), float(0), float(1));
    albedo = albedo.mul(mix(float(1.0), float(0.62), wetEff.mul(0.68)));

    // Strong triplanar fractured rock + flat woodland duff/moss/cobble + distant shrub-mound micro-normal relief.
    const bedGrad = (bedNoiseA.sub(0.5)).mul(0.44).add(bedNoiseB.sub(0.5).mul(0.34));
    const crackGrad = (jointN.r.sub(0.5)).mul(0.48).add(colFracture.sub(0.78).mul(0.42));
    const scanRelief = (rockLuma.sub(0.30)).mul(0.95).add(nFine.sub(0.5).mul(0.30));
    const rockPerturb = vec3(
      crackGrad.mul(wTri.z).add(scanRelief.mul(0.55)),
      bedGrad.mul(0.85).add(scanRelief.mul(0.35)),
      crackGrad.mul(wTri.x).sub(scanRelief.mul(0.45)),
    ).mul(steep);
    const floorLuma = dot(floorScan, vec3(0.299, 0.587, 0.114));
    const duffRelief = (floorLuma.sub(0.24)).mul(0.52).add(nFine.sub(0.5).mul(0.26));
    const flatPerturb = vec3(
      duffRelief.mul(nMid.sub(0.5).mul(1.8)),
      float(0.0),
      duffRelief.mul(nMacro.sub(0.5).mul(1.8)),
    ).mul(float(1).sub(steep));
    const shrubPerturb = vec3(
      shrubN.r.sub(0.5).mul(0.72),
      float(0.0),
      shrubN.g.sub(0.5).mul(0.72),
    ).mul(uplandMask);
    const nLit = normalize(baseN.add(rockPerturb).add(flatPerturb).add(shrubPerturb));

    // Unified canyon-wall shadow (12-step GPU-baked in `mShad.g`) + 0..2.4 km GPU world shadow.
    const mShadNode = texture(activeMacroShadowTex, demUv0);
    macroShadowNodes.push(mShadNode);
    const mShad = mShadNode.level(float(0));
    const canyonSun = mShad.g;
    const casterSun = worldShadows
      ? worldShadows.sampleSun3d(wp, baseN)
      : (() => {
          const vsmNdotL = clamp(dot(baseN, uSunDir), float(0.18), float(1.0));
          const vsmOff = wp.add(baseN.mul(float(0.11).div(vsmNdotL))).add(uSunDir.mul(float(0.05)));
          const vsmVis = vsmShadows.sampleVsmAt(vsmOff, float(0.0018));
          const vsmFade = float(1.0).sub(smoothstep(float(46), float(60), dist));
          return mix(mShad.r, vsmVis.x, vsmVis.y.mul(vsmFade));
        })();

    const cloudVis = sampleCloudVis(wp);
    const sunVis = canyonSun.mul(casterSun).mul(cloudVis);
    const ndl = clamp(dot(nLit, uSunDir), float(0), float(1));
    // Startup-baked 2048^2 16-azimuth horizon sky-occlusion & bent-normal gorge depth (Lumen-like ambient!)
    const skyOcc = worldShadows ? worldShadows.sampleSkyOcc(vec2(wp.x, wp.z)) : vec4(1.0, 0.5, 0.5, 0.0);
    const bnX = skyOcc.g.mul(2.0).sub(1.0);
    const bnZ = skyOcc.b.mul(2.0).sub(1.0);
    const bnVec = normalize(vec3(bnX.mul(0.55), float(1.0), bnZ.mul(0.55)));
    const skySvf = mix(float(0.32), float(1.06), skyOcc.r);
    const skyHemi = mix(float(0.30), float(1.0), clamp(dot(nLit, bnVec).mul(0.5).add(0.5), float(0), float(1))).mul(skySvf);
    // Subtle sunlit opposite-canyon-wall warm bounce in occluded gorges
    const bounceAlign = clamp(bnX.mul(uSunDir.x.negate()).add(bnZ.mul(uSunDir.z.negate())), float(0), float(1));
    const wallBounce = uSunTint.mul(bounceAlign.mul(float(1.0).sub(skyOcc.r)).mul(0.085));
    // Slightly punchier warm sun vs cool gorge-shadow contrast for stronger 3D canyon depth.
    const dayLight = mix(uShadeTint.mul(0.96).mul(skyHemi).add(wallBounce), uSunTint.mul(1.06), ndl.mul(sunVis));
    let lit = albedo.mul(dayLight);

    // Gentle wet specular glint on basalt & drenched slopes (boosted on wet mossy rock crevices)
    const viewDir = normalize(uCamPos.sub(wp));
    const halfV = normalize(uSunDir.add(viewDir));
    const specPow = mix(float(22), float(38), steep);
    const specAmt = mix(float(0.14), float(0.28), steep.mul(rockCrevice));
    const spec = pow(clamp(dot(nLit, halfV), float(0), float(1)), specPow).mul(clamp(wetEff.add(steep.mul(0.18)), float(0), float(1))).mul(sunVis).mul(specAmt);
    lit = lit.add(uSunTint.mul(spec));

    // Unified Hillaire SkyViewLUT aerial perspective matching clouds & distant SGGX trees
    const aeroT = float(1.0).sub(exp(max(float(0), dist.sub(160)).negate().mul(0.00058)));
    const viewRay = normalize(wp.sub(uCamPos));
    const skyLutNode = texture(activeSkyViewTex, vec2(0.5, 0.5));
    skyViewNodes.push(skyLutNode);
    const lutCol = clamp(
      sampleSkyViewLutTsl(skyLutNode, vec3(viewRay.x, max(viewRay.y, float(0.018)), viewRay.z)),
      vec3(0.02),
      vec3(1.6),
    );
    const hazeCol = mix(uSkyZen.mul(0.55).add(vec3(0.12, 0.15, 0.18)), lutCol, uSkyViewOn);
    lit = mix(lit, hazeCol, clamp(aeroT.mul(0.58), float(0), float(0.56)));

    // Keep unused uniforms referenced cleanly
    void uTime;
    void uWaterRef;

    return max(lit, vec3(0));
  });

  const outerMat = new THREE.MeshBasicNodeMaterial();
  outerMat.side = THREE.FrontSide;
  outerMat.depthTest = true;
  outerMat.depthWrite = true;
  outerMat.toneMapped = true;
  outerMat.fog = false;
  const clampedOuter = clamp(vec2(positionLocal.x, positionLocal.z), vec2(-dem.halfM), vec2(dem.halfM));
  outerMat.positionNode = vec3(clampedOuter.x, sampleHeightFast(clampedOuter.x, clampedOuter.y), clampedOuter.y);
  outerMat.colorNode = buildGorgeColorNode(true)();

  const innerMat = new THREE.MeshBasicNodeMaterial();
  innerMat.side = THREE.FrontSide;
  innerMat.depthTest = true;
  innerMat.depthWrite = true;
  innerMat.toneMapped = true;
  innerMat.fog = false;
  const INNER_HALF_M = 120;
  const OUTER_CELL_M = 12.0;
  const innerWorld = clamp(vec2(positionLocal.x.add(uInnerBounds.x), positionLocal.z.add(uInnerBounds.y)), vec2(-dem.halfM), vec2(dem.halfM));
  const hCenter = sampleHeightFast(innerWorld.x, innerWorld.y);
  // Exact linear edge interpolation to 12 m outer ring vertices eliminates T-junction cracks 100%!
  const onXEdge = abs(positionLocal.x).greaterThan(float(INNER_HALF_M - 0.1));
  const onZEdge = abs(positionLocal.z).greaterThan(float(INNER_HALF_M - 0.1));
  const z0 = innerWorld.y.div(OUTER_CELL_M).floor().mul(OUTER_CELL_M);
  const z1 = z0.add(OUTER_CELL_M);
  const tz = fract(innerWorld.y.div(OUTER_CELL_M));
  const hZEdge = mix(sampleHeightFast(innerWorld.x, z0), sampleHeightFast(innerWorld.x, z1), tz);
  const x0 = innerWorld.x.div(OUTER_CELL_M).floor().mul(OUTER_CELL_M);
  const x1 = x0.add(OUTER_CELL_M);
  const tx = fract(innerWorld.x.div(OUTER_CELL_M));
  const hXEdge = mix(sampleHeightFast(x0, innerWorld.y), sampleHeightFast(x1, innerWorld.y), tx);
  const hStitched = onXEdge.select(hZEdge, onZEdge.select(hXEdge, hCenter));
  innerMat.positionNode = vec3(innerWorld.x, hStitched, innerWorld.y);
  innerMat.colorNode = buildGorgeColorNode(false)();

  const group = new THREE.Group();
  group.name = "hero-gorge-terrain";
  const mainGeo = buildSeamlessGorgeGrid(dem.halfM, 200);
  const innerGeo = buildSeamlessGorgeGrid(INNER_HALF_M, 120);
  const depthGeo = buildSeamlessGorgeGrid(dem.halfM, 128);
  const geos: THREE.BufferGeometry[] = [mainGeo, innerGeo, depthGeo];
  const mainMesh = new THREE.Mesh(mainGeo, outerMat);
  mainMesh.name = "hero-gorge-outer";
  mainMesh.frustumCulled = false;
  mainMesh.renderOrder = -2;
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.name = "hero-gorge-inner";
  innerMesh.frustumCulled = false;
  innerMesh.renderOrder = -2;
  group.add(mainMesh, innerMesh);

  // Lightweight vertex-only depth prepass scene (shared for VSM page marking + Cluster Hi-Z occlusion!)
  const depthScene = new THREE.Scene();
  const depthMat = new THREE.MeshBasicNodeMaterial();
  depthMat.side = THREE.FrontSide;
  const dPosW = clamp(vec2(positionLocal.x, positionLocal.z), vec2(-dem.halfM), vec2(dem.halfM));
  depthMat.positionNode = vec3(dPosW.x, sampleHeightFast(dPosW.x, dPosW.y), dPosW.y);
  depthMat.colorNode = vec4(0, 0, 0, 1);
  const dm = new THREE.Mesh(depthGeo, depthMat);
  dm.frustumCulled = false;
  depthScene.add(dm);
  void uCenter;

  return {
    group,
    depthScene,
    dem,
    substrateGrid,
    substrate,
    heightTex,
    edaphicTex,
    macroShadowTex,
    scansReady,
    macroSun3d,
    groundSunAt,
    updateMacroShadow(sunDir, packedTrees) {
      if (disposed) return;
      const key = `${dem.res}|${packedTrees?.length ?? 0}|${sunDir.x.toFixed(3)},${sunDir.y.toFixed(3)},${sunDir.z.toFixed(3)}`;
      if (key === lastMacroShadowKey) return;
      lastMacroShadowKey = key;
      const baked = bakeHeroGorgeMacroShadow(dem, packedTrees, [sunDir.x, sunDir.y, sunDir.z], MACRO_SHADOW_RES);
      (macroShadowTex.image.data as Uint8Array).set(baked);
      macroShadowTex.needsUpdate = true;
    },
    setCbtBounds(cx, cz, half, active) {
      uCbtBounds.value.set(cx, cz, half, active ? 1 : 0);
    },
    setSkyViewTexture(tex) {
      activeSkyViewTex = tex ?? placeholderSky;
      for (const n of skyViewNodes) n.value = activeSkyViewTex;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    setGroundShadowTexture(tex) {
      activeMacroShadowTex = tex ?? macroShadowTex;
      for (const n of macroShadowNodes) n.value = activeMacroShadowTex;
    },
    setCloudShadowTexture(tex, bsmBasis) {
      activeBsmTex = tex ?? placeholderCloud;
      for (const n of bsmTexNodes) n.value = activeBsmTex;
      if (tex && bsmBasis) {
        uBsmRight.value.set(bsmBasis.right[0], bsmBasis.right[1], bsmBasis.right[2]);
        uBsmUp.value.set(bsmBasis.up[0], bsmBasis.up[1], bsmBasis.up[2]);
        uBsmParams.value.set(bsmBasis.halfExtent, bsmBasis.halfExtentV, bsmBasis.cloudMidM ?? 3600, 1);
      } else {
        uBsmParams.value.w = tex ? 1 : 0;
      }
    },
    setLighting(sunDir, sunTint, shadeTint, skyZen, timeS, wetness) {
      uSunDir.value.copy(sunDir).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uSkyZen.value.copy(skyZen);
      uTime.value = timeS;
      uWetness.value = wetness;
    },
    setWaterInfo(waterLevelRef) {
      uWaterRef.value = waterLevelRef;
    },
    setReflectionClipY(clipY) {
      uReflClipY.value = clipY;
    },
    updateCenter(camX, camZ, camY) {
      const sx = Math.max(-dem.halfM + 120, Math.min(dem.halfM - 120, Math.round(camX / 12) * 12));
      const sz = Math.max(-dem.halfM + 120, Math.min(dem.halfM - 120, Math.round(camZ / 12) * 12));
      uCenter.value.set(sx, sz);
      uInnerBounds.value.set(sx, sz, 120, 1);
      uCamPos.value.set(camX, camY ?? 60, camZ);
    },
    getGpuResourceCounts() {
      return { buffers: 0, textures: disposed ? 0 : 5 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const g of geos) g.dispose();
      outerMat.dispose();
      innerMat.dispose();
      depthMat.dispose();
      heightTex.dispose();
      edaphicTex.dispose();
      macroShadowTex.dispose();
      placeholderArr.dispose();
      placeholderSky.dispose();
      placeholderCloud.dispose();
      rockScanHandle?.release();
      rockScanHandle = null;
      floorScanHandle?.release();
      floorScanHandle = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Wall-to-Wall 3D Nanite Cliff & River-Ledge Assemblies (rock-basalt & crag)
// ---------------------------------------------------------------------------

/**
 * Deterministically pack `2,200-2,800` overlapping 3D `rock-basalt.cmesh` (3),
 * `rock-crag.cmesh` (0), and `rock-erratic.cmesh` (1) assemblies along every steep
 * gorge slope (`slope > 0.49` / `~26 deg`) and rapids overhang bank.
 */
export function buildHeroGorgeCliffAssemblies(
  dem: HeroGorgeDem,
  seed: number,
  targetCount = 2500,
): ClusterInstanceTransform[] {
  const out: ClusterInstanceTransform[] = [];
  const net = getHeroGorgeRiverNetwork();
  const minSlope = 0.50; // ~26.6 deg — authentic basalt cliff faces
  const gridStep = 14;
  const limit = HERO_GORGE_HALF_M - 105;
  const nrm: [number, number, number] = [0, 1, 0];

  // Phase A: Wide horizontally bedded stepped cliff ledges & angular crag strata (no vertical potato blobs!)
  for (let gz = -limit; gz <= limit; gz += gridStep) {
    for (let gx = -limit; gx <= limit; gx += gridStep) {
      if (out.length >= targetCount) break;
      const h0 = hash2(gx * 0.071, gz * 0.071, seed + 401);
      const h1 = hash2(gx * 0.137, gz * 0.097, seed + 409);
      const h2 = hash2(gx * 0.053, gz * 0.119, seed + 421);
      const clusterNoise = fbm2(gx * 0.011, gz * 0.011, seed + 449, 2);
      const wx = gx + (h0 - 0.5) * gridStep * 0.92;
      const wz = gz + (h1 - 0.5) * gridStep * 0.92;
      const wy = dem.sampleWaterY(wx, wz);
      if (wy > -500) continue;

      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope < minSlope) continue;

      const r = queryHeroGorgeRiver(wx, wz, net);
      if (r.edgeDist < 12.0) continue;
      const gY = dem.sampleHeight(wx, wz);
      // Group ledges along horizontal geological bedding horizons instead of vertical ridge stacks.
      const nearGorge = r.dist < 290;
      const strataBand = Math.sin(gY * 0.085 + clusterNoise * 3.1) * 0.5 + 0.5;
      const keepScore = clusterNoise * 0.55 + strataBand * 0.45;
      if (keepScore < (nearGorge ? 0.34 : 0.42)) continue;

      const strikeYaw = Math.atan2(nrm[0], nrm[2]) + (h0 - 0.5) * 0.24;
      const steepBoost = clamp01((slope - minSlope) / 0.85);
      // ~86% angular faceted `rock-crag` cliff ledges, ~14% blocky `rock-basalt` buttress shelves.
      const meshId = h2 > 0.14 ? 0 /* rock-crag */ : 3 /* rock-basalt */;
      const sx = (14.0 + h0 * 12.0) * (nearGorge ? 1.1 : 1.0); // Wide along strike
      const sy = (6.0 + h1 * 6.5 + steepBoost * 2.2) * (meshId === 3 ? 1.08 : 0.95); // Low stepped shelf height
      const sz = 9.0 + h2 * 6.0; // Deeply bedded back into wall
      // Embed >= 62% into the cliff face & seat below lowest footprint corner so zero overhangs float.
      const embedDist = sz * 0.64;
      const px = wx - nrm[0] * embedDist;
      const pz = wz - nrm[2] * embedDist;
      const footR = Math.max(sx, sz) * 0.46;
      if (queryHeroGorgeFlightCorridor(px, pz).dist < Math.max(sx, sz) * 0.5 + 8.0) continue;
      const minFootY = Math.min(
        gY,
        dem.sampleHeight(px + footR, pz),
        dem.sampleHeight(px - footR, pz),
        dem.sampleHeight(px, pz + footR),
        dem.sampleHeight(px, pz - footR),
      );
      const py = minFootY - sy * 0.14;

      out.push({
        x: px,
        y: py,
        z: pz,
        scale: [sx, sy, sz],
        yaw: strikeYaw,
        meshId,
        materialId: meshId,
      });
    }
  }

  // Phase B: Undercut mossy river-bank basalt ledges & talus aprons along main river & plunge pool
  const riverPts = net.main;
  const maxBank = Math.min(targetCount, out.length + 520);
  for (let i = 4; i < riverPts.length - 6 && out.length < maxBank; i += 2) {
    const pt = riverPts[i];
    const side = (i & 2) === 0 ? 1 : -1;
    for (const sgn of [side, -side]) {
      if (out.length >= maxBank) break;
      const h2 = hash2(pt.x * 0.11 + sgn * 7, pt.z * 0.11, seed + 467);
      if (pt.benchWidth > 55 && h2 > 0.38) continue; // Keep Chapter 2/4 meadows open & inviting!
      const bankOff = pt.halfWidth + 2.2 + h2 * 7.5;
      const nx = -pt.tz * sgn;
      const nz = pt.tx * sgn;
      const bx = pt.x + nx * bankOff;
      const bz = pt.z + nz * bankOff;
      const gY = dem.sampleHeight(bx, bz);
      if (gY < pt.waterY - 0.5) continue;
      const isLedge = h2 > 0.45;
      const sx = isLedge ? 4.8 + h2 * 4.2 : 2.8 + h2 * 3.0;
      const sy = isLedge ? 3.8 + h2 * 4.2 : 1.8 + h2 * 2.4;
      const sz = isLedge ? 4.4 + h2 * 3.6 : 2.6 + h2 * 2.8;
      const cxBank = bx + nx * sx * 0.42;
      const czBank = bz + nz * sz * 0.42;
      if (queryHeroGorgeFlightCorridor(cxBank, czBank).dist < Math.max(sx, sz) * 0.5 + 8.0) continue;
      const minBankY = Math.min(gY, dem.sampleHeight(bx - nx * 2, bz - nz * 2));
      out.push({
        x: cxBank,
        y: Math.max(pt.waterY - 1.5, minBankY - sy * 0.08),
        z: czBank,
        scale: [sx, sy, sz],
        yaw: Math.atan2(nx, nz) + (h2 - 0.5) * 0.7,
        meshId: isLedge ? 0 /* rock-crag */ : 1 /* rock-erratic */,
        materialId: isLedge ? 0 : 1,
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 16-Asset Photogrammetry + TRELLIS.2-4B Nanite Cliff & Landmark Placement
// ---------------------------------------------------------------------------

export const HERO_GORGE_ARCH_CENTER = { x: -362, z: -395 } as const;

function packPhotoMatId(layer: number, seed01: number): number {
  const s = Math.max(0, Math.min(255, Math.round(seed01 * 255)));
  return (layer & 0xff) | (s << 8);
}

/**
 * Deterministically dress the 2.4 km Pacific Cathedral River Gorge with:
 *   - Layers 0..3: Poly Haven bulk cliffs & fractured walls (`coastal_cliff_01/02`, `rock_face_01/02`)
 *   - Layers 4..5: Wet shoreline rock shelves & river boulders (`coast_land_rocks_02`, `boulder_01`)
 *   - Layers 6..7: Fallen forest trunks & stumps (`dead_tree_trunk`, `tree_stump_01`)
 *   - Layers 8..15: All 8 bespoke TRELLIS.2-4B hero landmarks (including fly-through basalt rock arch!)
 */
export function buildHeroGorgePhotogrammetryAssemblies(
  dem: HeroGorgeDem,
  seed: number,
  assets: readonly PhotogrammetryAssetMeta[],
  targetCount = 680,
): ClusterInstanceTransform[] {
  const byId = new Map(assets.map((a, idx) => [a.id, { asset: a, meshId: idx }]));
  const out: ClusterInstanceTransform[] = [];
  const net = getHeroGorgeRiverNetwork();
  const nrm: [number, number, number] = [0, 1, 0];

  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _pos = new THREE.Vector3();
  const _scl = new THREE.Vector3();
  const _m = new THREE.Matrix4();

  const pushMatrix = (
    id: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    seed01: number,
    pitch = 0,
    roll = 0,
  ) => {
    const entry = byId.get(id);
    if (!entry) return;
    _e.set(pitch, yaw, roll, "YXZ");
    _q.setFromEuler(_e);
    _pos.set(x, y, z);
    _scl.set(sx, sy, sz);
    _m.compose(_pos, _q, _scl);
    out.push({
      x,
      y,
      z,
      matrix: Array.from(_m.elements),
      meshId: entry.meshId,
      materialId: packPhotoMatId(entry.meshId, seed01),
    });
  };

  /** Sample min/max terrain height across center + 8 perimeter points so no skirt corner ever floats or overhangs. */
  const sampleFootprintRangeY = (wx: number, wz: number, footR: number): { minY: number; maxY: number } => {
    let minY = dem.sampleHeight(wx, wz);
    let maxY = minY;
    const r = Math.max(1.0, footR);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const py = dem.sampleHeight(wx + Math.cos(a) * r, wz + Math.sin(a) * r);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return { minY, maxY };
  };
  const sampleMinFootprintY = (wx: number, wz: number, footR: number): number =>
    sampleFootprintRangeY(wx, wz, footR).minY;

  /** Seat asset centered at `(wx, wz)` with base sunk by `sinkFrac` of scaled height. */
  const pushSeated = (
    id: string,
    wx: number,
    wz: number,
    targetDimM: number,
    fitAxis: "width" | "height" | "maxXZ" | "max",
    yaw: number,
    seed01: number,
    opts: {
      sinkFrac?: number;
      yOverride?: number;
      useMinFoot?: boolean;
      footRadiusMul?: number;
      scaleYMul?: number;
      scaleXZMul?: number;
      pitch?: number;
      roll?: number;
    } = {},
  ) => {
    const entry = byId.get(id);
    if (!entry) return;
    const { min, max, size } = entry.asset.bounds;
    const ref =
      fitAxis === "width"
        ? Math.max(0.05, size[0])
        : fitAxis === "height"
          ? Math.max(0.05, size[1])
          : fitAxis === "maxXZ"
            ? Math.max(0.05, Math.max(size[0], size[2]))
            : Math.max(0.05, Math.max(size[0], size[1], size[2]));
    const s = targetDimM / ref;
    const sx = s * (opts.scaleXZMul ?? 1);
    const sy = s * (opts.scaleYMul ?? 1);
    const sz = s * (opts.scaleXZMul ?? 1);
    const cx = (min[0] + max[0]) * 0.5;
    const cz = (min[2] + max[2]) * 0.5;
    const footR = Math.max(size[0] * sx, size[2] * sz) * 0.42 * (opts.footRadiusMul ?? 1.0);
    const groundY = opts.yOverride ?? (opts.useMinFoot ? sampleMinFootprintY(wx, wz, footR) : dem.sampleHeight(wx, wz));
    const sinkY = size[1] * sy * (opts.sinkFrac ?? 0.16);
    const pitch = opts.pitch ?? 0;
    const roll = opts.roll ?? 0;
    _e.set(pitch, yaw, roll, "YXZ");
    _q.setFromEuler(_e);
    const off = new THREE.Vector3(-cx * sx, -min[1] * sy - sinkY, -cz * sz).applyQuaternion(_q);
    pushMatrix(id, wx + off.x, groundY + off.y, wz + off.z, sx, sy, sz, yaw, seed01, pitch, roll);
  };

  /** Place a bank prop strictly on dry mossy land outside the river edge (`sideSgn = ±1`). */
  const pushOnDryBank = (
    id: string,
    nearX: number,
    nearZ: number,
    sideSgn: 1 | -1,
    bankMarginM: number,
    targetDimM: number,
    fitAxis: "width" | "height" | "maxXZ" | "max",
    yaw: number,
    seed01: number,
    sinkFrac = 0.22,
    checkCorridor = false,
  ) => {
    const r = queryHeroGorgeRiver(nearX, nearZ, net);
    const cx = nearX + r.tz * r.signedOffset;
    const cz = nearZ - r.tx * r.signedOffset;
    const nx = -r.tz * sideSgn;
    const nz = r.tx * sideSgn;
    let margin = bankMarginM;
    let bx = cx + nx * (r.halfWidth + margin);
    let bz = cz + nz * (r.halfWidth + margin);
    for (let k = 0; k < 5 && dem.sampleWaterY(bx, bz) > -500; k++) {
      margin += 3.5;
      bx = cx + nx * (r.halfWidth + margin);
      bz = cz + nz * (r.halfWidth + margin);
    }
    if (checkCorridor && queryHeroGorgeFlightCorridor(bx, bz).dist < targetDimM * 0.5 + 6.0) return;
    pushSeated(id, bx, bz, targetDimM, fitAxis, yaw, seed01, {
      useMinFoot: true,
      footRadiusMul: 0.85,
      sinkFrac,
    });
  };

  // --- 1) 8 Bespoke TRELLIS.2-4B Hero Landmarks (placed first, grounded strictly via minFootprintY) ---
  // Note: TRELLIS.2 assets face local `-Z` at `yaw = 0`, so to face world `(fx, fz)` use `atan2(-fx, -fz)`.
  const archR = queryHeroGorgeRiver(HERO_GORGE_ARCH_CENTER.x, HERO_GORGE_ARCH_CENTER.z, net);
  {
    const archEntry = byId.get("t2_basalt_rock_arch");
    if (archEntry) {
      // Align tunnel opening (local Z) strictly with river tangent `(archR.tx, archR.tz)`.
      const archSpanM = Math.max(60, archR.halfWidth * 4.65);
      const archS = archSpanM / Math.max(0.1, archEntry.asset.bounds.size[0]);
      const archH = archEntry.asset.bounds.size[1] * archS;
      const archYaw = Math.atan2(archR.tx, archR.tz);
      const archCx = HERO_GORGE_ARCH_CENTER.x + archR.tz * archR.signedOffset;
      const archCz = HERO_GORGE_ARCH_CENTER.z - archR.tx * archR.signedOffset;
      // Anchor pillars 4.2 m below river surface into solid 64 m banks; inner vault clears ~22-25 m!
      pushSeated("t2_basalt_rock_arch", archCx, archCz, archSpanM, "width", archYaw, 0.42, {
        yOverride: archR.waterY - Math.min(4.2, archH * 0.11),
        sinkFrac: 0.0,
      });
    }
  }

  // Ch 3 Emerald Plunge Pool west bank amphitheater (clear of river flight corridor!) + grounded bank ledges
  pushSeated("t2_waterfall_amphitheater", 262, -238, 74, "width", Math.atan2(0.95, 0.31) + Math.PI, 0.31, {
    yOverride: 20.4,
    sinkFrac: 0.12,
    scaleYMul: 1.22,
  });
  for (const [lx, lz, sgn, yaw, s01] of [
    [374, -74, 1, Math.atan2(0.85, -0.52), 0.54],
    [374, -62, -1, Math.atan2(-0.85, -0.52), 0.72],
  ] as const) {
    const lr = queryHeroGorgeRiver(lx, lz, net);
    const lcx = lx + lr.tz * lr.signedOffset;
    const lcz = lz - lr.tx * lr.signedOffset;
    const lbx = lcx + -lr.tz * sgn * (lr.halfWidth + 6.5);
    const lbz = lcz + lr.tx * sgn * (lr.halfWidth + 6.5);
    pushSeated("t2_waterfall_basalt_ledge", lbx, lbz, 22, "maxXZ", yaw, s01, {
      yOverride: lr.waterY - 1.5,
      sinkFrac: 0.35,
    });
  }

  // Towering fractured columnar basalt spires (strictly on solid dry cliff walls via 8-point minFootprintY!)
  const spirePlacements: ReadonlyArray<[number, number, number, number, number]> = [
    [-295, -430, 56, 0.65, 0.18], // Flanking Ch 1 arch left wall (well outside river!)
    [-418, -320, 54, 2.15, 0.46], // Flanking Ch 1 arch right wall
    [242, 208, 52, 1.25, 0.29],   // Grounded safely on Ch 5 peninsula ridge (clear of flight loop!)
    [775, -415, 68, 1.92, 0.84],  // Ch 4 meadow far backdrop monolith
  ];
  for (const [sx, sz, hM, yaw, s01] of spirePlacements) {
    pushSeated("t2_basalt_spire_buttress", sx, sz, hM, "height", yaw, s01, {
      useMinFoot: true,
      footRadiusMul: 0.9,
      sinkFrac: 0.38,
    });
  }

  // Grounded columnar cliff buttresses flanking Ch 1 arch, Ch 3 plunge pool & Ch 5 rim (NEVER in river!)
  pushOnDryBank("t2_basalt_column_cliff", -358, -400, -1, 24, 38, "height", Math.atan2(-0.66, 0.75), 0.36, 0.38);
  pushOnDryBank("t2_basalt_column_cliff", -358, -400, 1, 24, 40, "height", Math.atan2(0.66, -0.75), 0.58, 0.38);
  pushOnDryBank("t2_basalt_column_cliff", 312, -210, -1, 22, 46, "height", Math.atan2(1, -0.1), 0.22, 0.40);
  pushOnDryBank("t2_basalt_column_cliff", 312, -210, 1, 22, 44, "height", Math.atan2(-1, -0.1), 0.76, 0.40);
  pushOnDryBank("t2_basalt_column_cliff", 382, 20, -1, 22, 34, "height", Math.atan2(-1, 0.2), 0.44, 0.38);

  // Ch 2 Cathedral Cedar Nave & Ch 4 Meadow Confluence weathered mossy cedar snags & nurse-log arches (100% dry bank!)
  pushOnDryBank("t2_cedar_root_snag", -32, 212, -1, 6.0, 12.5, "height", 2.3, 0.33, 0.16);
  pushOnDryBank("t2_cedar_root_snag", 2, 248, 1, 6.5, 13.5, "height", -0.8, 0.67, 0.16);
  pushOnDryBank("t2_cedar_root_snag", 552, -468, -1, 7.0, 12.0, "height", 1.4, 0.51, 0.16);
  pushOnDryBank("t2_mossy_nurse_log_arch", -40, 198, 1, 6.5, 14.5, "maxXZ", 0.58, 0.27, 0.18);
  pushOnDryBank("t2_mossy_nurse_log_arch", 34, 276, -1, 6.0, 14.0, "maxXZ", 1.92, 0.71, 0.18);
  pushOnDryBank("t2_mossy_nurse_log_arch", 568, -456, 1, 6.5, 14.5, "maxXZ", 0.45, 0.48, 0.18);

  // Ch 3 Boulder Weir & Ch 1/2 Rapids mossy boulder clusters (seated firmly into riverbed/bank!)
  const weirClusters: ReadonlyArray<[number, number, number, number]> = [
    [379, -28, 12.5, 0.21],
    [369, -58, 13.5, 0.47],
    [386, -74, 11.8, 0.68],
    [-392, -412, 10.5, 0.35],
    [-46, 162, 10.0, 0.82],
  ];
  for (const [bx, bz, wM, s01] of weirClusters) {
    const r = queryHeroGorgeRiver(bx, bz, net);
    pushSeated("t2_mossy_boulder_cluster", bx, bz, wM, "maxXZ", s01 * Math.PI * 2, s01, {
      yOverride: r.waterY - 1.95,
      sinkFrac: 0.20,
    });
  }

  // --- 2) 2-Tier Grounded Closed-Volume Basalt Cliff Assemblies (waterline to rim!) ---
  // Cover lower cliff toes (0..28 m) AND upper rim ledges (24..58 m) with deeply embedded
  // TRELLIS.2 columnar buttresses & spires while rejecting extreme convex drop-offs where
  // flat skirts could overhang (`maxFootY - minFootY <= 22 m`).
  interface WallCand {
    wx: number;
    wz: number;
    nx: number;
    nz: number;
    gY: number;
    h0: number;
    h1: number;
    h2: number;
    score: number;
  }
  const cands: WallCand[] = [];
  const gridStep = 21;
  const limit = HERO_GORGE_HALF_M - 100;
  for (let gz = -limit; gz <= limit; gz += gridStep) {
    for (let gx = -limit; gx <= limit; gx += gridStep) {
      const h0 = hash2(gx * 0.053, gz * 0.071, seed + 811);
      const h1 = hash2(gx * 0.097, gz * 0.061, seed + 823);
      const h2 = hash2(gx * 0.043, gz * 0.109, seed + 829);
      const wx = gx + (h0 - 0.5) * gridStep * 0.85;
      const wz = gz + (h1 - 0.5) * gridStep * 0.85;
      if (Math.hypot(wx - HERO_GORGE_ARCH_CENTER.x, wz - HERO_GORGE_ARCH_CENTER.z) < 42) continue;
      if (dem.sampleWaterY(wx, wz) > -500) continue;

      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope < 0.36) continue;

      const r = queryHeroGorgeRiver(wx, wz, net);
      const inVistaZone =
        (wx > 550 && wz > -860 && wz < 140) ||
        Math.hypot(wx - 175, wz - 225) < 220 ||
        (wx > -20 && wx < 480 && wz > 250 && wz < 540);
      const isUpperScarp = slope >= (inVistaZone ? 0.80 : 0.88);
      if (r.edgeDist < 12 || r.edgeDist > (isUpperScarp ? (inVistaZone ? 340 : 220) : 78)) continue;
      const gY = dem.sampleHeight(wx, wz);
      if (gY - r.waterY >= (isUpperScarp ? (inVistaZone ? 195 : 165) : 58)) continue;
      const rng = sampleFootprintRangeY(wx, wz, 13.0);
      if (rng.maxY - rng.minY > (isUpperScarp ? 30.0 : 22.0)) continue;

      let minChDist = Infinity;
      for (const ch of HERO_GORGE_CHAPTERS) {
        const d = Math.hypot(wx - ch.anchorX, wz - ch.anchorZ);
        if (d < minChDist) minChDist = d;
      }
      const vistaCliffBonus = isUpperScarp && inVistaZone ? -210 : 0;
      const score = minChDist * 0.58 + Math.min(r.dist, 180) * 0.62 + vistaCliffBonus + h2 * 38;
      cands.push({ wx, wz, nx: nrm[0], nz: nrm[2], gY, h0, h1, h2, score });
    }
  }
  cands.sort((a, b) => a.score - b.score);

  const wallLimit = Math.min(targetCount - 210, out.length + 345);
  for (let i = 0; i < cands.length && out.length < wallLimit; i++) {
    const c = cands[i];
    // TRELLIS.2 assets face local `-Z` at `yaw = 0`, so face outward along `(c.nx, c.nz)` via `atan2(-c.nx, -c.nz)`.
    const outYaw = Math.atan2(-c.nx, -c.nz) + (c.h0 - 0.5) * 0.42;
    const isSpire = c.h2 > 0.70;
    const id = isSpire ? "t2_basalt_spire_buttress" : "t2_basalt_column_cliff";
    const targetH = isSpire ? 28 + c.h0 * 14 : 24 + c.h0 * 14;
    const embed = isSpire ? 6.2 : 6.8;
    const px = c.wx - c.nx * embed;
    const pz = c.wz - c.nz * embed;
    const entry = byId.get(id);
    const estR = entry ? Math.max(entry.asset.bounds.size[0], entry.asset.bounds.size[2]) * (targetH / Math.max(0.05, entry.asset.bounds.size[1])) * 0.5 : 14;
    if (queryHeroGorgeFlightCorridor(px, pz).dist < estR + 6.0) continue;
    pushSeated(id, px, pz, targetH, "height", outYaw, c.h1, {
      useMinFoot: true,
      footRadiusMul: 1.05,
      sinkFrac: 0.52,
    });
  }

  // --- 3) Wet Shoreline Rock Shelves (`coast_land_rocks_02`) & River Boulders (`boulder_01`) ---
  const shoreMax = Math.min(targetCount - 60, out.length + 280);
  const riverPts = net.main;
  for (let i = 4; i < riverPts.length - 6 && out.length < shoreMax; i += 2) {
    const pt = riverPts[i];
    if (Math.hypot(pt.x - HERO_GORGE_ARCH_CENTER.x, pt.z - HERO_GORGE_ARCH_CENTER.z) < 30) continue;
    const inFocusBank =
      (pt.z > 145 && pt.z < 325) ||
      (pt.x > 345 && pt.z > -95 && pt.z < 50) ||
      (pt.x > 485 && pt.x < 690 && pt.z < -415);
    for (const sgn of [-1, 1]) {
      if (out.length >= shoreMax) break;
      const h0 = hash2(pt.x * 0.08 + sgn * 13, pt.z * 0.09, seed + 907);
      const h1 = hash2(pt.x * 0.13 + sgn * 5, pt.z * 0.11, seed + 919);
      if (!inFocusBank && pt.benchWidth > 62 && h0 > 0.36) continue;
      const nx = -pt.tz * sgn;
      const nz = pt.tx * sgn;
      const lat = inFocusBank
        ? pt.halfWidth - 0.4 + h0 * 3.0
        : pt.halfWidth + (h1 > 0.42 ? 1.5 + h0 * 5.2 : -h0 * (pt.halfWidth * 0.72));
      const bx = pt.x + nx * lat;
      const bz = pt.z + nz * lat;
      const isShelf = inFocusBank ? h1 > 0.38 : (lat > pt.halfWidth && h1 > 0.52);
      if (isShelf) {
        const shelfDim = 8.5 + h0 * 6.5;
        if (queryHeroGorgeFlightCorridor(bx, bz).dist < shelfDim * 0.5 + 6.0) continue;
        pushSeated("coast_land_rocks_02", bx, bz, shelfDim, "maxXZ", Math.atan2(pt.tx, pt.tz) + (h0 - 0.5) * 0.5, h1, {
          yOverride: pt.waterY - (inFocusBank ? 0.55 : 0.45),
          sinkFrac: inFocusBank ? 0.38 : 0.34,
          scaleYMul: 1.25,
        });
      } else {
        const emergent = h0 > 0.35;
        const bDim = 2.2 + h1 * 3.4;
        if (emergent && queryHeroGorgeFlightCorridor(bx, bz).dist < bDim * 0.5 + 6.0) continue;
        pushSeated("boulder_01", bx, bz, bDim, "maxXZ", h0 * Math.PI * 2, h1, {
          yOverride: emergent ? pt.waterY - 0.55 - h0 * 0.35 : pt.waterY - 1.35 - h0 * 0.45,
          sinkFrac: 0.18,
          scaleYMul: 0.85 + h0 * 0.3,
        });
      }
    }
  }

  // --- 4) Fallen Forest Trunks (`dead_tree_trunk`), Stumps (`tree_stump_01`) & Riverbank Boulders (`boulder_01`) ---
  const bankProps: ReadonlyArray<[string, number, number, 1 | -1, number, number, number]> = [
    ["dead_tree_trunk", -26, 224, -1, 5.5, 9.5, 0.72],
    ["dead_tree_trunk", -48, 206, 1, 7.0, 8.8, 1.35],
    ["dead_tree_trunk", 22, 286, 1, 6.0, 10.2, -0.65],
    ["dead_tree_trunk", 522, -462, -1, 6.5, 9.0, 0.44],
    ["dead_tree_trunk", 574, -444, 1, 6.5, 10.5, -1.12],
    ["tree_stump_01", -28, 200, -1, 5.0, 3.2, 0.2],
    ["tree_stump_01", 8, 256, 1, 5.5, 3.8, 1.8],
    ["tree_stump_01", 535, -492, -1, 6.0, 3.1, 2.9],
    // Extra grounded Chapter 2 (`cathedralCedarNave`, z=150..290) closed-mesh bank dressing
    ["dead_tree_trunk", -52, 162, -1, 6.5, 9.2, 1.15],
    ["dead_tree_trunk", -38, 184, 1, 7.2, 8.6, -0.82],
    ["dead_tree_trunk", -14, 240, -1, 6.8, 9.8, 0.34],
    ["dead_tree_trunk", 16, 272, 1, 6.4, 9.1, 2.05],
    ["tree_stump_01", -44, 174, 1, 5.8, 3.4, 1.4],
    ["tree_stump_01", -6, 228, 1, 6.0, 3.0, -0.5],
    ["boulder_01", -46, 156, 1, 4.8, 4.2, 0.6],
    ["boulder_01", 2, 266, -1, 5.2, 3.9, 2.4],
    // Extra grounded Chapter 4 (`mapleMeadowConfluence`, x=490..610, z=-495..-430) closed-mesh bank dressing
    ["dead_tree_trunk", 498, -482, -1, 6.8, 9.4, 0.92],
    ["dead_tree_trunk", 548, -468, 1, 7.0, 9.6, -1.45],
    ["dead_tree_trunk", 596, -448, -1, 6.8, 8.8, 0.56],
    ["tree_stump_01", 512, -478, 1, 6.2, 3.3, 0.75],
    ["boulder_01", 528, -456, 1, 4.8, 4.4, 1.9],
    ["boulder_01", 588, -438, -1, 5.4, 4.1, 3.1],
    // Extra grounded Ch 3 right grassy apron (x=388..406, z=-45..20) & Ch 4 tributary mouth (x=525..555, z=-495..-472)
    ["coast_land_rocks_02", 394, -36, 1, 1.8, 9.2, 0.25],
    ["boulder_01", 398, -22, 1, 2.2, 4.6, 1.1],
    ["dead_tree_trunk", 401, -6, 1, 3.2, 9.8, 1.75],
    ["coast_land_rocks_02", 396, 10, 1, 1.6, 8.8, -0.35],
    ["boulder_01", 392, 18, 1, 2.0, 4.2, 2.6],
    ["coast_land_rocks_02", 529, -490, -1, 1.8, 8.6, 0.88],
    ["boulder_01", 536, -482, -1, 2.1, 4.5, 2.1],
    ["dead_tree_trunk", 542, -478, -1, 2.8, 9.2, 0.42],
    ["boulder_01", 549, -475, -1, 2.0, 3.9, 1.35],
    ["coast_land_rocks_02", 554, -492, 1, 1.9, 8.4, -0.62],
  ];
  for (let i = 0; i < bankProps.length; i++) {
    const [id, x, z, sgn, margin, dim, yaw] = bankProps[i];
    if (out.length >= targetCount) break;
    pushOnDryBank(id, x, z, sgn, margin, dim, "maxXZ", yaw, hash2(x, z, seed + 971), 0.24, i >= 8);
  }
  if (out.length < targetCount) {
    pushSeated("tree_stump_01", 108, 502, 3.4, "maxXZ", 0.9, 0.38, { useMinFoot: true, sinkFrac: 0.22 });
  }
  if (out.length < targetCount) {
    pushSeated("tree_stump_01", 74, 496, 2.8, "maxXZ", 2.2, 0.74, { useMinFoot: true, sinkFrac: 0.22 });
  }

  return out;
}
