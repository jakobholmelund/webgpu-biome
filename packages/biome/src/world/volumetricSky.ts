// Volumetric sky and clouds. The shaders come from Tripmosphere, an earlier project by the same author:
// Hillaire (2020) Atmosphere LUTs, Live 64^3 Thermal Plumes, 512x512 BeerShadowMap,
// Biome-Reactive Weather, and Height-Aware Valley Mist.
//
// Every WGSL stage stays strictly within <= 8 storage buffers and <= 16 sampled textures.

import * as THREE from "three/webgpu";
import {
  abs,
  add,
  atan,
  clamp,
  div,
  floor,
  float,
  fract,
  int,
  ivec2,
  length,
  max,
  mul,
  positionLocal,
  screenUV,
  select,
  sqrt,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import { clamp01 } from "./noise.ts";
import { PROVINCES, type ProvinceId } from "./provinces.ts";

const GPU_BUF = {
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
} as const;

const GPU_TEX = {
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
  RENDER_ATTACHMENT: 0x10,
} as const;

const GPU_STAGE = {
  VERTEX: 0x1,
  FRAGMENT: 0x2,
  COMPUTE: 0x4,
} as const;

export const ATMOS_CONSTANTS = Object.freeze({
  R_EARTH_M: 6371000.0,
  R_EARTH_KM: 6371.0,
  R_ATMOS_KM: 6471.0,
  CLOUD_BOT_M: 1800.0,
  CLOUD_TOP_M: 5400.0,
  CLOUD_MID_M: 3600.0,
  CIRRUS_ALT_M: 9400.0,
  BSM_HALF_EXTENT_M: 22000.0,
  BSM_Z_OFFSET_M: 36000.0,
  FLUID_GRID_SIZE: 64,
  FLUID_SLICES_PER_FRAME: 16,
});

export type SkyPresetId =
  | "golden-cumulus"
  | "daylight-summer"
  | "silver-lining"
  | "pastel-dawn"
  | "rose-twilight"
  | "storm-light"
  | "moonlit-night";

export interface SkyPresetSpec {
  id: SkyPresetId;
  label: string;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  skyTint: readonly [number, number, number];
  horizonTint: readonly [number, number, number];
  sunColor: readonly [number, number, number];
  groundAlbedo: readonly [number, number, number];
  rayleighScale: number;
  mieScale: number;
  ozoneScale: number;
  sunIlluminance: number;
  multiScatterFactor: number;
  ambientLift: number;
  haloStrength: number;
  starVisibility: number;
  brightnessCeiling: number;
  isNight: boolean;
}

export const SKY_HDR_GAIN = 0.24;

export const SKY_PRESETS: Readonly<Record<SkyPresetId, SkyPresetSpec>> = {
  "golden-cumulus": {
    id: "golden-cumulus",
    label: "Golden Hour",
    sunElevationDeg: 12.5,
    sunAzimuthDeg: 222,
    sunIntensity: 2.05,
    skyTint: [0.016, 0.11, 0.84],
    horizonTint: [1.74, 0.56, 0.14],
    sunColor: [1.66, 0.90, 0.38],
    groundAlbedo: [0.34, 0.21, 0.12],
    rayleighScale: 1.48,
    mieScale: 0.88,
    ozoneScale: 2.65,
    sunIlluminance: 39.0,
    multiScatterFactor: 0.84,
    ambientLift: 1.08,
    haloStrength: 1.24,
    starVisibility: 0.0,
    brightnessCeiling: 0.98,
    isNight: false,
  },
  "daylight-summer": {
    id: "daylight-summer",
    label: "Summer Daylight",
    sunElevationDeg: 40,
    sunAzimuthDeg: 195,
    sunIntensity: 1.75,
    skyTint: [0.028, 0.18, 0.76],
    horizonTint: [0.42, 0.68, 0.98],
    sunColor: [1.32, 1.22, 1.06],
    groundAlbedo: [0.22, 0.24, 0.24],
    rayleighScale: 1.46,
    mieScale: 0.34,
    ozoneScale: 1.55,
    sunIlluminance: 31.0,
    multiScatterFactor: 0.85,
    ambientLift: 1.16,
    haloStrength: 0.38,
    starVisibility: 0.0,
    brightnessCeiling: 0.98,
    isNight: false,
  },
  "silver-lining": {
    id: "silver-lining",
    label: "Silver Lining",
    sunElevationDeg: 16,
    sunAzimuthDeg: 220,
    sunIntensity: 1.66,
    skyTint: [0.022, 0.10, 0.42],
    horizonTint: [0.36, 0.50, 0.76],
    sunColor: [1.38, 1.30, 1.18],
    groundAlbedo: [0.18, 0.2, 0.24],
    rayleighScale: 1.22,
    mieScale: 0.58,
    ozoneScale: 1.75,
    sunIlluminance: 38.0,
    multiScatterFactor: 0.88,
    ambientLift: 0.98,
    haloStrength: 1.32,
    starVisibility: 0.0,
    brightnessCeiling: 0.96,
    isNight: false,
  },
  "pastel-dawn": {
    id: "pastel-dawn",
    label: "Pastel Dawn",
    sunElevationDeg: 10,
    sunAzimuthDeg: 192,
    sunIntensity: 1.45,
    skyTint: [0.068, 0.14, 0.48],
    horizonTint: [1.28, 0.68, 0.54],
    sunColor: [1.36, 0.84, 0.68],
    groundAlbedo: [0.28, 0.2, 0.22],
    rayleighScale: 1.38,
    mieScale: 0.72,
    ozoneScale: 2.35,
    sunIlluminance: 34.0,
    multiScatterFactor: 0.92,
    ambientLift: 1.24,
    haloStrength: 0.78,
    starVisibility: 0.12,
    brightnessCeiling: 0.95,
    isNight: false,
  },
  "rose-twilight": {
    id: "rose-twilight",
    label: "Rose Twilight",
    sunElevationDeg: 5,
    sunAzimuthDeg: 235,
    sunIntensity: 1.4,
    skyTint: [0.026, 0.044, 0.24],
    horizonTint: [1.34, 0.26, 0.19],
    sunColor: [1.42, 0.42, 0.18],
    groundAlbedo: [0.32, 0.14, 0.12],
    rayleighScale: 1.38,
    mieScale: 0.86,
    ozoneScale: 2.6,
    sunIlluminance: 48.0,
    multiScatterFactor: 0.98,
    ambientLift: 1.04,
    haloStrength: 1.12,
    starVisibility: 0.48,
    brightnessCeiling: 0.92,
    isNight: false,
  },
  "storm-light": {
    id: "storm-light",
    label: "Storm Light",
    sunElevationDeg: 14,
    sunAzimuthDeg: 232,
    sunIntensity: 1.05,
    skyTint: [0.015, 0.048, 0.11],
    horizonTint: [0.22, 0.31, 0.42],
    sunColor: [1.08, 0.94, 0.74],
    groundAlbedo: [0.11, 0.13, 0.16],
    rayleighScale: 1.05,
    mieScale: 0.64,
    ozoneScale: 1.95,
    sunIlluminance: 14.5,
    multiScatterFactor: 0.8,
    ambientLift: 0.95,
    haloStrength: 0.72,
    starVisibility: 0.0,
    brightnessCeiling: 0.84,
    isNight: false,
  },
  "moonlit-night": {
    id: "moonlit-night",
    label: "Moonlit Night",
    sunElevationDeg: 28,
    sunAzimuthDeg: 205,
    sunIntensity: 0.72,
    skyTint: [0.008, 0.018, 0.058],
    horizonTint: [0.025, 0.048, 0.1],
    sunColor: [0.64, 0.78, 1.0],
    groundAlbedo: [0.1, 0.14, 0.21],
    rayleighScale: 1.15,
    mieScale: 0.58,
    ozoneScale: 1.25,
    sunIlluminance: 6.2,
    multiScatterFactor: 0.85,
    ambientLift: 1.22,
    haloStrength: 0.55,
    starVisibility: 1.0,
    brightnessCeiling: 0.76,
    isNight: true,
  },
};

/** A sky between two: every number of `a` moved `t` (0..1) of the way to `b`'s. Its name and its night are the nearer one's. */
export function mixSkyPresets(a: SkyPresetSpec, b: SkyPresetSpec, t: number): SkyPresetSpec {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const between = (p: unknown, q: unknown): unknown =>
    typeof p === "number" ? p + ((q as number) - p) * t : Array.isArray(p) ? p.map((v, i) => between(v, (q as number[])[i])) : t < 0.5 ? p : q;
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, between(v, b[k as keyof SkyPresetSpec])])) as unknown as SkyPresetSpec;
}

/** What of a preset the baked light depends on: another string, another bake. */
const mediumOf = (p: SkyPresetSpec) => [p.rayleighScale, p.mieScale, p.ozoneScale, p.sunIlluminance, p.multiScatterFactor, ...p.groundAlbedo, ...p.skyTint, ...p.horizonTint].map((v) => v.toFixed(2)).join();

export type CloudFormationId =
  | "fair-cumulus"
  | "towering-thunderhead"
  | "wispy-cirrus-mix"
  | "lenticular-waves"
  | "mammatus-canopy"
  | "stratocumulus-sea"
  | "supercell-meso"
  | "sea-of-clouds";

export interface CloudFormationSpec {
  id: CloudFormationId;
  kind: number;
  label: string;
  baseLight: number;
  textureStrength: number;
  coverage: number;
  cloudType: number;
  densityScale: number;
  anvilSpread: number;
  cirrusAmount: number;
  erosion: number;
}

export const CLOUD_FORMATIONS: Readonly<Record<CloudFormationId, CloudFormationSpec>> = {
  "fair-cumulus": {
    id: "fair-cumulus",
    kind: 0,
    label: "Cumulus",
    baseLight: 0.26,
    textureStrength: 1.0,
    coverage: 0.54,
    cloudType: 0.64,
    densityScale: 1.12,
    anvilSpread: 0.18,
    cirrusAmount: 0.24,
    erosion: 0.82,
  },
  "towering-thunderhead": {
    id: "towering-thunderhead",
    kind: 1,
    label: "Cumulonimbus",
    baseLight: 0.3,
    textureStrength: 1.0,
    coverage: 0.62,
    cloudType: 0.94,
    densityScale: 1.28,
    anvilSpread: 0.78,
    cirrusAmount: 0.34,
    erosion: 0.82,
  },
  "wispy-cirrus-mix": {
    id: "wispy-cirrus-mix",
    kind: 2,
    label: "Cirrus",
    baseLight: 0.35,
    textureStrength: 0.55,
    coverage: 0.44,
    cloudType: 0.48,
    densityScale: 0.68,
    anvilSpread: 0.14,
    cirrusAmount: 0.92,
    erosion: 0.88,
  },
  "lenticular-waves": {
    id: "lenticular-waves",
    kind: 3,
    label: "Lenticular",
    baseLight: 0.22,
    textureStrength: 0.26,
    coverage: 0.42,
    cloudType: 0.54,
    densityScale: 0.95,
    anvilSpread: 0.18,
    cirrusAmount: 0.28,
    erosion: 0.3,
  },
  "mammatus-canopy": {
    id: "mammatus-canopy",
    kind: 4,
    label: "Mammatus",
    baseLight: 0.24,
    textureStrength: 0.44,
    coverage: 0.8,
    cloudType: 0.66,
    densityScale: 1.08,
    anvilSpread: 0.32,
    cirrusAmount: 0.14,
    erosion: 0.42,
  },
  "stratocumulus-sea": {
    id: "stratocumulus-sea",
    kind: 5,
    label: "Stratocumulus",
    baseLight: 0.32,
    textureStrength: 0.92,
    coverage: 0.66,
    cloudType: 0.34,
    densityScale: 0.98,
    anvilSpread: 0.08,
    cirrusAmount: 0.18,
    erosion: 0.84,
  },
  "supercell-meso": {
    id: "supercell-meso",
    kind: 6,
    label: "Supercell",
    baseLight: 0.18,
    textureStrength: 0.92,
    coverage: 0.72,
    cloudType: 0.96,
    densityScale: 1.18,
    anvilSpread: 0.96,
    cirrusAmount: 0.22,
    erosion: 0.68,
  },
  "sea-of-clouds": {
    id: "sea-of-clouds",
    kind: 7,
    label: "Sea of Clouds",
    baseLight: 0.3,
    textureStrength: 0.92,
    coverage: 0.84,
    cloudType: 0.44,
    densityScale: 1.12,
    anvilSpread: 0.16,
    cirrusAmount: 0.22,
    erosion: 0.78,
  },
};

function clampRange(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

export function computeSunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const elev = (clampRange(elevationDeg, -8, 88) * Math.PI) / 180;
  const azim = ((Number.isFinite(azimuthDeg) ? azimuthDeg : 215) * Math.PI) / 180;
  const cosEl = Math.cos(elev);
  const x = cosEl * Math.sin(azim);
  const y = Math.sin(elev);
  const z = cosEl * Math.cos(azim);
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export function transmittanceLutUv(radiusKm: number, cosZenith: number): [number, number] {
  const Rg = ATMOS_CONSTANTS.R_EARTH_KM;
  const Rt = ATMOS_CONSTANTS.R_ATMOS_KM;
  const r = clampRange(radiusKm, Rg, Rt);
  const mu = clampRange(cosZenith, -1, 1);
  const H = Math.sqrt(Math.max(0, Rt * Rt - Rg * Rg));
  const rho = Math.sqrt(Math.max(0, r * r - Rg * Rg));
  const disc = r * r * (mu * mu - 1) + Rt * Rt;
  const d = Math.max(0, -r * mu + Math.sqrt(Math.max(0, disc)));
  const dMin = Rt - r;
  const dMax = rho + H;
  return [clamp01((d - dMin) / Math.max(dMax - dMin, 1e-5)), clamp01(rho / Math.max(H, 1e-5))];
}

export function skyViewLutUv(dir: readonly [number, number, number]): [number, number] {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const nx = dir[0] / len;
  const ny = clampRange(dir[1] / len, -1, 1);
  const nz = dir[2] / len;
  const elev = Math.asin(ny);
  const azim = Math.atan2(nx, nz);
  const u = clamp01(azim / (2 * Math.PI) + 0.5);
  const signE = elev >= 0 ? 1 : -1;
  const v = clamp01(0.5 + 0.5 * signE * Math.sqrt(Math.abs(elev) / (Math.PI * 0.5)));
  return [u, v];
}

export function getBayerOffset2x2(frameIndex: number): [number, number] {
  const idx = ((Math.floor(frameIndex) % 4) + 4) % 4;
  if (idx === 0) return [0, 0];
  if (idx === 1) return [1, 1];
  if (idx === 2) return [1, 0];
  return [0, 1];
}

export interface BeerShadowBasis {
  shadowDir: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  origin: [number, number, number];
  halfExtent: number;
  halfExtentV: number;
  zOffset: number;
}

export function computeBeerShadowBasis(sunDir: readonly [number, number, number]): BeerShadowBasis {
  const clampedY = Math.max(sunDir[1], 0.115);
  const sLen = Math.hypot(sunDir[0], clampedY, sunDir[2]) || 1;
  const shadowDir: [number, number, number] = [sunDir[0] / sLen, clampedY / sLen, sunDir[2] / sLen];
  const refUp = Math.abs(shadowDir[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
  const rx = refUp[1] * shadowDir[2] - refUp[2] * shadowDir[1];
  const ry = refUp[2] * shadowDir[0] - refUp[0] * shadowDir[2];
  const rz = refUp[0] * shadowDir[1] - refUp[1] * shadowDir[0];
  const rLen = Math.hypot(rx, ry, rz) || 1;
  const right: [number, number, number] = [rx / rLen, ry / rLen, rz / rLen];

  const ux = shadowDir[1] * right[2] - shadowDir[2] * right[1];
  const uy = shadowDir[2] * right[0] - shadowDir[0] * right[2];
  const uz = shadowDir[0] * right[1] - shadowDir[1] * right[0];
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const up: [number, number, number] = [ux / uLen, uy / uLen, uz / uLen];

  const halfExtent = ATMOS_CONSTANTS.BSM_HALF_EXTENT_M;
  const halfExtentV = Math.max(6000, halfExtent * (0.26 + 0.74 * shadowDir[1]));
  const zOffset = Math.max(
    ATMOS_CONSTANTS.BSM_Z_OFFSET_M,
    Math.ceil((6800 - ATMOS_CONSTANTS.CLOUD_MID_M + halfExtentV + 2500) / shadowDir[1]),
  );

  return {
    shadowDir,
    right,
    up,
    origin: [0, ATMOS_CONSTANTS.R_EARTH_M + ATMOS_CONSTANTS.CLOUD_MID_M, 0],
    halfExtent,
    halfExtentV,
    zOffset,
  };
}

export function projectToBeerShadow(
  pos: readonly [number, number, number],
  basis: BeerShadowBasis,
): { u: number; v: number; depthKm: number } {
  const rx = pos[0] - basis.origin[0];
  const ry = pos[1] - basis.origin[1];
  const rz = pos[2] - basis.origin[2];
  const projR = rx * basis.right[0] + ry * basis.right[1] + rz * basis.right[2];
  const projU = rx * basis.up[0] + ry * basis.up[1] + rz * basis.up[2];
  const projS = rx * basis.shadowDir[0] + ry * basis.shadowDir[1] + rz * basis.shadowDir[2];
  return {
    u: projR / (2 * basis.halfExtent) + 0.5,
    v: projU / (2 * basis.halfExtentV) + 0.5,
    depthKm: (basis.zOffset - projS) * 0.001,
  };
}

export function evaluateHGDraine(cosTheta: number, dropletDiameterUm = 14): number {
  const d = clampRange(dropletDiameterUm, 5, 50);
  const c = clampRange(cosTheta, -1, 1);
  const gHG = Math.exp(-0.0990567 * Math.pow(d, -1.67154));
  const gD = Math.exp(-2.20679 / (d + 3.91029) - 0.428934);
  const alphaD = Math.exp(3.62489 - 8.29288 / (d + 5.52825));
  const wD = clamp01(Math.exp(-0.599085 / (d - 0.641583) - 0.665888));

  const denomHG = Math.max(1e-5, 1 + gHG * gHG - 2 * gHG * c);
  const hg = ((1 - gHG * gHG) / (4 * Math.PI)) / Math.pow(denomHG, 1.5);
  const denomD = Math.max(1e-5, 1 + gD * gD - 2 * gD * c);
  const draineNorm = 1 + alphaD * ((1 + 2 * gD * gD) / 3);
  const draine = (((1 - gD * gD) / (4 * Math.PI)) / Math.pow(denomD, 1.5)) * ((1 + alphaD * c * c) / Math.max(1e-5, draineNorm));
  return Math.max(0, wD * draine + (1 - wD) * hg);
}

export function agxTonemapRgb(r: number, g: number, b: number): [number, number, number] {
  const mr = Math.max(1e-5, Number.isFinite(r) ? r : 0);
  const mg = Math.max(1e-5, Number.isFinite(g) ? g : 0);
  const mb = Math.max(1e-5, Number.isFinite(b) ? b : 0);
  const enc = (x: number) => {
    const t = clamp01((Math.log2(Math.max(1e-5, x)) + 12.47393) / 16.5);
    const x2 = t * t;
    const x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * t + 31.96 * x4 - 6.868 * x2 * t + 0.4298 * x2 + 0.1191 * t - 0.00232;
  };
  const v0 = enc(0.84247906 * mr + 0.0784336 * mg + 0.07922375 * mb);
  const v1 = enc(0.04232824 * mr + 0.87846864 * mg + 0.07916613 * mb);
  const v2 = enc(0.04237565 * mr + 0.0784336 * mg + 0.87914297 * mb);

  let o0 = Math.pow(clamp01(1.196879 * v0 - 0.09802088 * v1 - 0.09902974 * v2), 1.12);
  let o1 = Math.pow(clamp01(-0.05289685 * v0 + 1.15190313 * v1 - 0.09804345 * v2), 1.12);
  let o2 = Math.pow(clamp01(-0.05297163 * v0 - 0.09896118 * v1 + 1.15107367 * v2), 1.12);
  const luma = 0.2126 * o0 + 0.7152 * o1 + 0.0722 * o2;
  return [
    clamp01(luma + (o0 - luma) * 1.12),
    clamp01(luma + (o1 - luma) * 1.12),
    clamp01(luma + (o2 - luma) * 1.12),
  ];
}

export interface BiomeCloudMood {
  presetId: SkyPresetId;
  formationId: CloudFormationId;
  coverage: number;
  valleyMist: number;
  windAngleDeg: number;
}

/** Couple volumetric cloud formation, coverage, and valley mist smoothly to active ecological province & elevation. */
export function selectBiomeCloudState(provinceId: ProvinceId, uplift = 0.4, precip = 0.5): BiomeCloudMood {
  const p = PROVINCES[provinceId];
  let formationId: CloudFormationId = p.clouds.formation;
  if (uplift > 0.68 && precip > 0.35 && provinceId === "montaneLarchAlpine") {
    formationId = "lenticular-waves";
  }
  return {
    presetId: p.clouds.skyPreset,
    formationId,
    coverage: clampRange(p.clouds.coverage * 0.72 + precip * 0.28, 0.2, 0.85),
    valleyMist: clampRange(p.clouds.valleyMist * (0.65 + 0.45 * precip), 0.12, 1.1),
    windAngleDeg: 245,
  };
}

// ---------------------------------------------------------------------------
// Compute and raymarch shaders in WGSL, from the author's own project Tripmosphere
// (Strictly <= 8 storage buffers & <= 16 sampled textures per shader stage)
// ---------------------------------------------------------------------------

export const BAKE_NOISE_3D_WGSL = /* wgsl */ `
@group(0) @binding(0) var outTex: texture_storage_3d<rgba8unorm, write>;

fn hash3(p: vec3<i32>, period: i32) -> vec3<f32> {
  let q = ((p % vec3<i32>(period)) + vec3<i32>(period)) % vec3<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(q.z) * 2147483647u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  let r1 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2654435761u + 1013904223u;
  let r2 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2246822519u + 3266489917u;
  let r3 = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  return vec3<f32>(r1, r2, r3);
}

fn perlinTile3D(uvw: vec3<f32>, period: f32) -> f32 {
  let p = uvw * period;
  let ip = vec3<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
  let per = i32(period);
  var acc = 0.0;
  for (var dz = 0; dz <= 1; dz++) {
    for (var dy = 0; dy <= 1; dy++) {
      for (var dx = 0; dx <= 1; dx++) {
        let cell = ip + vec3<i32>(dx, dy, dz);
        let grad = normalize(hash3(cell, per) * 2.0 - 1.0 + vec3<f32>(1e-4, 2e-4, -1e-4));
        let d = fp - vec3<f32>(f32(dx), f32(dy), f32(dz));
        let wx = select(1.0 - u.x, u.x, dx == 1);
        let wy = select(1.0 - u.y, u.y, dy == 1);
        let wz = select(1.0 - u.z, u.z, dz == 1);
        acc += dot(grad, d) * wx * wy * wz;
      }
    }
  }
  return clamp(acc * 0.92 + 0.5, 0.0, 1.0);
}

fn worleyTile3D(uvw: vec3<f32>, period: f32) -> f32 {
  let p = uvw * period;
  let ip = vec3<i32>(floor(p));
  let fp = fract(p);
  let per = i32(period);
  var minDist = 4.0;
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let neighbor = vec3<i32>(dx, dy, dz);
        let rnd = hash3(ip + neighbor, per);
        let diff = vec3<f32>(neighbor) + rnd * 0.9 - fp;
        minDist = min(minDist, dot(diff, diff));
      }
    }
  }
  return pow(clamp(1.0 - sqrt(max(minDist, 0.0)) * 0.92, 1e-5, 1.0), 1.16);
}

fn perlinFbm3D(uvw: vec3<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var freq = 4.0;
  for (var i = 0; i < 4; i++) {
    sum += (perlinTile3D(uvw, freq) - 0.5) * 1.48 * amp;
    freq *= 2.0;
    amp *= 0.48;
  }
  return clamp(sum + 0.5, 0.0, 1.0);
}

fn worleyFbm3D(uvw: vec3<f32>, basePeriod: f32) -> f32 {
  let w0 = worleyTile3D(uvw, basePeriod);
  let w1 = worleyTile3D(uvw, basePeriod * 2.0);
  let w2 = worleyTile3D(uvw, basePeriod * 4.0);
  return clamp(w0 * 0.625 + w1 * 0.25 + w2 * 0.125, 0.0, 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn bakeShape3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outTex);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  let pf = perlinFbm3D(uvw);
  let w0 = worleyFbm3D(uvw, 4.0);
  let w1 = worleyFbm3D(uvw, 8.0);
  let w2 = worleyFbm3D(uvw, 16.0);
  let pw = clamp(mix(pf, w0, 0.52) * 1.24 - 0.11, 0.0, 1.0);
  textureStore(outTex, id, vec4<f32>(pw, w0, w1, w2));
}

@compute @workgroup_size(4, 4, 4)
fn bakeDetail3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(outTex);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  let w0 = worleyTile3D(uvw, 4.0);
  let w1 = worleyTile3D(uvw, 8.0);
  let w2 = worleyTile3D(uvw, 16.0);
  let pCurl = perlinTile3D(uvw, 4.0);
  textureStore(outTex, id, vec4<f32>(w0, w1, w2, pCurl));
}
`;

const HASH_2D_WGSL = /* wgsl */ `fn hash2Tile(p: vec2<i32>, period: i32) -> f32 {
  let q = ((p % vec2<i32>(period)) + vec2<i32>(period)) % vec2<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
}

fn hash2Vec(p: vec2<i32>, period: i32) -> vec2<f32> {
  let q = ((p % vec2<i32>(period)) + vec2<i32>(period)) % vec2<i32>(period);
  var n = u32(q.x) * 374761393u + u32(q.y) * 668265263u + u32(period) * 1597334677u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  let rx = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  n = n * 2654435761u + 1013904223u;
  let ry = f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
  return vec2<f32>(rx, ry);
}
`;

export const BAKE_WEATHER_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var weatherOut: texture_storage_2d<rgba8unorm, write>;

${HASH_2D_WGSL}
fn tileNoise2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * (3.0 - 2.0 * fp);
  let per = i32(period);
  return mix(
    mix(hash2Tile(ip, per), hash2Tile(ip + vec2<i32>(1, 0), per), u.x),
    mix(hash2Tile(ip + vec2<i32>(0, 1), per), hash2Tile(ip + vec2<i32>(1, 1), per), u.x),
    u.y
  );
}

fn tileWorley2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let per = i32(period);
  var minD = 4.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let nb = vec2<i32>(dx, dy);
      let rnd = hash2Vec(ip + nb, per);
      let diff = vec2<f32>(nb) + rnd * 0.88 - fp;
      minD = min(minD, dot(diff, diff));
    }
  }
  return clamp(1.0 - sqrt(max(minD, 0.0)) * 0.92, 0.0, 1.0);
}

fn tileFbm2D(uv: vec2<f32>, basePeriod: f32, octaves: i32) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var norm = 0.0;
  var freq = basePeriod;
  for (var i = 0; i < 4; i++) {
    if (i >= octaves) { break; }
    sum += tileNoise2D(uv, freq) * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.48;
  }
  return clamp(sum / max(norm, 1e-4), 0.0, 1.0);
}

@compute @workgroup_size(8, 8, 1)
fn bakeWeather2D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(weatherOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let wx = tileFbm2D(uv + vec2<f32>(0.13, 0.41), 3.0, 3);
  let wy = tileFbm2D(uv + vec2<f32>(0.67, 0.29), 3.0, 3);
  let warpedUv = fract(uv + (vec2<f32>(wx, wy) - 0.5) * 0.20);
  // Macro synoptic deck envelope separates broad sweeping cloud streets from open clear blue skies
  let deckMask = smoothstep(0.32, 0.72, tileFbm2D(warpedUv, 2.0, 3));
  let macroBand = tileFbm2D(warpedUv, 3.0, 4);
  let cumulusCells = tileWorley2D(warpedUv, 3.0);
  let ridgeBreak = tileFbm2D(fract(warpedUv * 1.5 + vec2<f32>(0.41, 0.23)), 4.0, 3);
  let covRaw = clamp(macroBand * 0.58 + cumulusCells * 0.28 + ridgeBreak * 0.18 - 0.04, 0.0, 1.0);
  let covField = clamp(mix(covRaw * 0.68, covRaw * 1.20, deckMask), 0.0, 1.0);
  let towerCluster = tileFbm2D(fract(uv * 2.0 + vec2<f32>(0.37, 0.19)), 3.0, 4);
  let towerPeaks = tileWorley2D(fract(warpedUv + vec2<f32>(0.52, 0.14)), 4.0);
  let typeField = clamp((towerCluster * 0.54 + towerPeaks * 0.50 - 0.04) * mix(0.4, 1.15, deckMask), 0.0, 1.0);
  textureStore(weatherOut, id.xy, vec4<f32>(covField, typeField, wx, wy));
}
`;

/**
 * The weather of `clouds: "domes"`: a map of hills, on which a cloud stands wherever the land is over the day's level. So a cloud has a
 * middle and a rim, small ones stand among large ones, and its height follows from how far inside it one is.
 */
export const BAKE_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var weatherOut: texture_storage_2d<rgba16float, write>;

${HASH_2D_WGSL}
fn slopes(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
  var sum = 0.0;
  for (var dy = 0; dy <= 1; dy++) {
    for (var dx = 0; dx <= 1; dx++) {
      let a = hash2Tile(ip + vec2<i32>(dx, dy), i32(period)) * 6.28318530718;
      let w = select(1.0 - u.x, u.x, dx == 1) * select(1.0 - u.y, u.y, dy == 1);
      sum += dot(vec2<f32>(cos(a), sin(a)), fp - vec2<f32>(f32(dx), f32(dy))) * w;
    }
  }
  return sum;
}

/** Round hills, one to a square and each its own size: 1 on the top of one, 0 from its foot on. */
fn hills(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  var best = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let cell = ip + vec2<i32>(dx, dy);
      let wide = 0.35 + 0.6 * hash2Tile(cell + vec2<i32>(5, 3), i32(period));
      let off = (vec2<f32>(cell) + 0.15 + 0.7 * hash2Vec(cell, i32(period)) - p) / wide;
      let near = max(0.0, 1.0 - dot(off, off));
      best = 1.0 - (1.0 - best) * (1.0 - near * near);
    }
  }
  return best;
}

/** r: the hills. g: how high the air carries a cloud there. b: the broad land alone, as high as r on the whole. a: fine fibres, for the thin cloud high up. */
@compute @workgroup_size(8, 8, 1)
fn bakeDomes2D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(weatherOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let at = uv + vec2<f32>(slopes(uv, 9.0), slopes(uv + vec2<f32>(0.31, 0.62), 9.0)) * 0.03;
  let broad = 0.26 + 0.5 * slopes(at, 3.0) + 0.30 * hills(at, 6.0);
  let land = broad + 0.22 * hills(at, 13.0) + 0.22 * slopes(at, 12.0) + 0.14 * slopes(at, 25.0) + 0.12 * hills(at, 29.0);
  let carries = 0.5 + 0.9 * slopes(uv, 5.0) + 0.5 * slopes(uv, 11.0);
  let bent = uv + vec2<f32>(slopes(uv, 6.0), slopes(uv + vec2<f32>(0.4, 0.1), 6.0)) * 0.05;
  let fibre = 0.5 + 0.7 * slopes(bent, 10.0) + 0.5 * slopes(bent, 23.0) + 0.36 * slopes(bent, 47.0) + 0.25 * slopes(bent, 97.0);
  textureStore(weatherOut, id.xy, clamp(vec4<f32>(land, carries, broad + 0.151, fibre), vec4<f32>(0.0), vec4<f32>(1.0)));
}
`;

/**
 * A hill that is steeper than it is wide would be a tower or a horn on a cloud, or a cone all by itself. So what stands out of the land
 * within some 350 m to each side is taken down: less of it the higher it is, so that every top stays round and none is cut flat. Once,
 * before the dips are filled.
 */
export const ROUND_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var roundOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var before: texture_2d<f32>;
@group(0) @binding(2) var land: texture_2d<f32>;

/** The lowest of a texel's neighbours, or the highest: those at the corners a little less, for a round reach. */
fn around(id: vec2<u32>, sign: f32) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(before));
  let own = textureLoad(before, vec2<i32>(id), 0);
  var most = -9.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { most = max(most, sign * textureLoad(before, (vec2<i32>(id) + vec2<i32>(x, y) + dims) % dims, 0).r - select(0.0, 0.006, x != 0 && y != 0)); }
  }
  return vec4<f32>(sign * most, own.gba);
}

@compute @workgroup_size(8, 8, 1)
fn lower(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(roundOut, id.xy, around(id.xy, -1.0)); }

@compute @workgroup_size(8, 8, 1)
fn widen(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(roundOut, id.xy, around(id.xy, 1.0)); }

@compute @workgroup_size(8, 8, 1)
fn cap(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = textureLoad(land, vec2<i32>(id.xy), 0);
  let out = max(own.r - textureLoad(before, vec2<i32>(id.xy), 0).r, 0.0);
  textureStore(roundOut, id.xy, vec4<f32>(own.r - out + out / (1.0 + out * 45.0), own.gba));
}
`;

/**
 * Hills that stand in a ring would be a cloud with a hole in it. So every closed dip in the land is filled, once, after the land is made:
 * all of it is raised by 0.12 and let down again from wherever there is a way out, a texel a turn. What has none stays filled up to its
 * lowest rim, or by 0.12 where it is deeper than that; every hill and every valley stands as it stood.
 */
export const FILL_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var filledOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var land: texture_2d<f32>;
@group(0) @binding(2) var before: texture_2d<f32>;

@compute @workgroup_size(8, 8, 1)
fn raise(@builtin(global_invocation_id) id: vec3<u32>) {
  textureStore(filledOut, id.xy, textureLoad(land, vec2<i32>(id.xy), 0) + vec4<f32>(0.12, 0.0, 0.0, 0.0));
}

@compute @workgroup_size(8, 8, 1)
fn settle(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(land));
  let own = textureLoad(land, vec2<i32>(id.xy), 0);
  var least = 9.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { least = min(least, textureLoad(before, (vec2<i32>(id.xy) + vec2<i32>(x, y) + dims) % dims, 0).r); }
  }
  textureStore(filledOut, id.xy, vec4<f32>(max(own.r, least), own.gba));
}
`;

/**
 * The body of the clouds of `clouds: "domes"`, once for everything that asks for it: the picture, the sun's way through them and the
 * shadow they throw on the land. All of it in metres over the clouds' base. Needs uni, extra, weatherTex, shapeTex and linWrapSampler.
 */
const DOMES_WGSL = /* wgsl */ `
/** The weather over a place. x: how far inside a cloud it stands (under 0: beside it), y: how high the air carries it, z: a slow noise. */
fn airAt(xz: vec2<f32>) -> vec3<f32> {
  let boil = uni.u[13].w;
  let uvA = (xz + extra.e[14].zw + uni.u[14].xy * 55.0 + uni.u[13].xy * uni.u[13].z) * 0.000038;
  let a = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let b = textureSampleLevel(weatherTex, linWrapSampler, uvA * 1.44 + vec2<f32>(0.37 + boil * 0.016, 0.11 - boil * 0.012), 0.0);
  // (From the second only its broad land: two fine ones over each other would leave gaps between them, whatever each is by itself.)
  let cover = uni.u[11].x;
  // (A sky that closes is a low lid: the more of it is cloud, the less of it is a tower.)
  let lift = smoothstep(0.2, 0.9, a.g * 0.7 + b.g * 0.3);
  let level = 0.79 - 0.41 * cover - 0.2 * smoothstep(0.64, 0.86, cover);
  // (High only where the broad land carries it. One small hill that stood up by itself was a column with a skirt: smoke, not weather.)
  let broad = smoothstep(-0.06, 0.16, a.b * 0.7 + b.b * 0.3 - level);
  let reach = mix(700.0, 2300.0, lift * lift * broad) * mix(0.72, 1.0, broad) * mix(1.0, 0.55, smoothstep(0.55, 0.8, cover));
  return vec3<f32>(a.r * 0.7 + b.b * 0.3 - level, reach, b.b);
}

/** How high a cloud stands so far inside its rim: steep at the rim, round on top. */
fn domeTop(inside: f32, reach: f32) -> f32 {
  // (A small one is wider than it is high.)
  return reach * mix(0.45, 1.0, smoothstep(0.02, 0.16, inside)) * select(1.0 - exp(-5.5 * inside), 5.5 * inside, inside < 0.0);
}

/** Metres to the cloud's skin before it has any lumps, over 0 inside. (The way up to the top is longer than the way out where it is steep.) */
fn domeDepth(high: f32, air: vec3<f32>) -> f32 {
  let steep = air.y * 5.5 * exp(-5.5 * max(air.x, 0.0)) / 3600.0;
  return (domeTop(air.x, air.y) - high) / sqrt(1.0 + steep * steep);
}

/** How far its lumps stand out and its folds go in, metres: a small cloud has small ones. */
fn domeLumps(air: vec3<f32>) -> f32 { return 330.0 * smoothstep(-0.02, 0.23, air.x); }

/** Where a point stands in the noises: they go with the wind, the tops a little faster. */
fn noisePlace(pos: vec3<f32>, high: f32) -> vec3<f32> {
  return pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w) + vec3<f32>(uni.u[14].x, 0.0, uni.u[14].y) * 32.0
    + vec3<f32>(uni.u[13].x, 0.0, uni.u[13].y) * (uni.u[13].z * (1.0 + high * 0.00005));
}

/** x: metres inside the cloud's skin; y: its lumps there, 1 on a lump, 0 in a fold. */
fn domeBody(at: vec3<f32>, depth: f32, air: vec3<f32>) -> vec2<f32> {
  let s = textureSampleLevel(shapeTex, linWrapSampler, at * 0.00022 + vec3<f32>(0.0, -uni.u[13].w * 0.22, 0.0), 0.0);
  let lumps = clamp((mix(s.b, s.g, smoothstep(0.03, 0.2, air.x)) * 0.8 + s.a * 0.2 - 0.24) * 2.1, 0.0, 1.0);
  // (A fold never goes through to the base, or there would be a hole in the cloud.)
  // (And a lump that stands out farther than it is fast would be a speck beside it: past a third of its height there is less and less of it.)
  let most = domeLumps(air);
  // (Measured as depth is, across the skin and not straight up: on a steep flank that is far less than its height.)
  let floor0 = domeDepth(0.0, vec3<f32>(max(air.x, 0.0), air.yz));
  let out = max((lumps * 1.75 - 0.85) * most, -0.6 * floor0) - max(-depth - 0.3 * most, 0.0) * 2.0;
  return vec2<f32>(depth + out, lumps);
}

/** How much of a cloud there is at all so near its rim. (A hill that only just comes up through the level would be a speck.) */
fn domeThere(air: vec3<f32>) -> f32 { let much = smoothstep(0.015, 0.12, air.x); return much * much; }

/** The flat base: the air's level at which water comes out, almost the same everywhere. */
fn domeFoot(high: f32, air: vec3<f32>, lumps: f32) -> f32 {
  let level = air.z * 50.0 + (1.0 - lumps) * 90.0;
  return smoothstep(level, level + 50.0, high);
}
`;

export const ATMOS_LUT_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var linClampSampler: sampler;
@group(0) @binding(3) var transLutIn: texture_2d<f32>;
@group(0) @binding(4) var multiScatIn: texture_2d<f32>;
@group(0) @binding(5) var lutOut: texture_storage_2d<rgba16float, write>;

const PI: f32 = 3.14159265359;
const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;
const RAYLEIGH_BASE: vec3<f32> = vec3<f32>(5.802e-3, 13.558e-3, 33.1e-3);
const MIE_SCAT_BASE: f32 = 3.996e-3;
const MIE_ABS_BASE: f32 = 4.40e-3;
const OZONE_BASE: vec3<f32> = vec3<f32>(0.650e-3, 1.881e-3, 0.085e-3);

struct MediumSample {
  scatR: vec3<f32>,
  scatM: vec3<f32>,
  ext: vec3<f32>,
};

fn sampleMedium(altKm: f32) -> MediumSample {
  let h = max(0.0, altKm);
  let rayScale = extra.e[7].x;
  let mieScale = extra.e[7].y;
  let ozScale = extra.e[6].w;
  let dR = exp(-h / 8.0) * rayScale;
  let dM = exp(-h / 1.2) * mieScale;
  let dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * ozScale;
  var m: MediumSample;
  m.scatR = RAYLEIGH_BASE * dR;
  m.scatM = vec3<f32>(MIE_SCAT_BASE * dM);
  let absM = vec3<f32>(MIE_ABS_BASE * dM);
  let absO = OZONE_BASE * dO;
  m.ext = m.scatR + m.scatM + absM + absO;
  return m;
}

fn raySphereIntersectNearest(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> f32 {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return -1.0; }
  let sq = sqrt(max(disc, 0.0));
  let t0 = -b - sq;
  let t1 = -b + sq;
  if (t0 >= 0.0) { return t0; }
  if (t1 >= 0.0) { return t1; }
  return -1.0;
}

fn rayleighPhase(cosTheta: f32) -> f32 {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

fn mieCornetteShanksPhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let num = (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  let denom = max(1e-5, (2.0 + g2) * pow(max(1e-5, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  return (3.0 / (8.0 * PI)) * (num / denom);
}

fn transmittanceUV(rKm: f32, mu: f32) -> vec2<f32> {
  let r = clamp(rKm, RG_KM, RT_KM);
  let m = clamp(mu, -1.0, 1.0);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = sqrt(max(0.0, r * r - RG_KM * RG_KM));
  let disc = r * r * (m * m - 1.0) + RT_KM * RT_KM;
  let d = max(0.0, -r * m + sqrt(max(0.0, disc)));
  let dMin = RT_KM - r;
  let dMax = rho + H;
  return vec2<f32>(
    clamp((d - dMin) / max(dMax - dMin, 1e-5), 0.0, 1.0),
    clamp(rho / max(H, 1e-5), 0.0, 1.0)
  );
}

@compute @workgroup_size(8, 8, 1)
fn bakeTransmittanceLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = H * uv.y;
  let r = sqrt(rho * rho + RG_KM * RG_KM);
  let dMin = RT_KM - r;
  let dMax = rho + H;
  let d = dMin + uv.x * (dMax - dMin);
  let mu = select(clamp((H * H - rho * rho - d * d) / max(2.0 * r * d, 1e-5), -1.0, 1.0), 1.0, d <= 1e-5);
  let ro = vec3<f32>(0.0, r, 0.0);
  let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
  let rd = vec3<f32>(sinTheta, mu, 0.0);
  let dt = d / 40.0;
  var optDepth = vec3<f32>(0.0);
  for (var i = 0; i < 40; i++) {
    let p = ro + rd * ((f32(i) + 0.5) * dt);
    optDepth += sampleMedium(length(p) - RG_KM).ext * dt;
  }
  textureStore(lutOut, id.xy, vec4<f32>(exp(-optDepth), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn bakeMultiScatteringLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let sunCos = clamp(uv.x * 2.0 - 1.0, -1.0, 1.0);
  let sunSin = sqrt(max(0.0, 1.0 - sunCos * sunCos));
  let sunDir = vec3<f32>(sunSin, sunCos, 0.0);
  let altKm = clamp(uv.y, 0.0, 1.0) * (RT_KM - RG_KM);
  let ro = vec3<f32>(0.0, RG_KM + max(altKm, 0.05), 0.0);
  let groundAlbedo = extra.e[6].xyz;
  var lumTotal = vec3<f32>(0.0);
  var fmsTotal = vec3<f32>(0.0);
  let invSamples = 1.0 / 64.0;
  let goldenAngle = 2.399963229728653;

  for (var s = 0; s < 64; s++) {
    let z = 1.0 - (2.0 * (f32(s) + 0.5)) * invSamples;
    let rXY = sqrt(max(0.0, 1.0 - z * z));
    let phi = f32(s) * goldenAngle;
    let rd = vec3<f32>(cos(phi) * rXY, z, sin(phi) * rXY);
    let tGround = raySphereIntersectNearest(ro, rd, RG_KM);
    let tAtmos = raySphereIntersectNearest(ro, rd, RT_KM);
    let hitGround = tGround >= 0.0;
    let tMax = select(tAtmos, tGround, hitGround);
    if (tMax <= 0.0) { continue; }
    let dt = tMax / 18.0;
    var trans = vec3<f32>(1.0);
    var L = vec3<f32>(0.0);
    var fms = vec3<f32>(0.0);
    for (var i = 0; i < 18; i++) {
      let p = ro + rd * ((f32(i) + 0.35) * dt);
      let rP = length(p);
      let med = sampleMedium(rP - RG_KM);
      let stepTrans = exp(-med.ext * dt);
      let upP = p / max(rP, 1e-4);
      let sunMu = dot(upP, sunDir);
      let tSun = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(rP, sunMu), 0.0).rgb;
      let earthShadow = select(1.0, 0.0, raySphereIntersectNearest(p + upP * 0.01, sunDir, RG_KM) >= 0.0);
      let scat = med.scatR + med.scatM;
      let S = scat * tSun * earthShadow / (4.0 * PI);
      L += trans * ((S - S * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
      fms += trans * ((scat - scat * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
      trans *= stepTrans;
    }
    if (hitGround) {
      let upG = normalize(ro + rd * tGround);
      let ndl = max(0.0, dot(upG, sunDir));
      let tSunG = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(RG_KM + 0.01, ndl), 0.0).rgb;
      L += trans * tSunG * (groundAlbedo / PI) * ndl;
    }
    lumTotal += L * invSamples;
    fmsTotal += fms * invSamples;
  }
  let psiMs = lumTotal / max(vec3<f32>(0.05), vec3<f32>(1.0) - fmsTotal);
  textureStore(lutOut, id.xy, vec4<f32>(min(psiMs, vec3<f32>(6.0)), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn bakeSkyViewLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let u = (f32(id.x) + 0.5) / f32(dims.x);
  let v = f32(id.y) / max(f32(dims.y - 1u), 1.0);
  let azim = (u - 0.5) * 2.0 * PI;
  var elev = 0.0;
  if (v < 0.5) {
    let coord = 1.0 - 2.0 * v;
    elev = -coord * coord * (PI * 0.5);
  } else {
    let coord = 2.0 * v - 1.0;
    elev = coord * coord * (PI * 0.5);
  }
  let cosEl = cos(elev);
  let rd = vec3<f32>(cosEl * sin(azim), sin(elev), cosEl * cos(azim));
  let ro = vec3<f32>(0.0, RG_KM + max(0.12, extra.e[13].w * 0.001), 0.0);
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let msFactor = extra.e[7].w;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, sunDir.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let sunTintNorm = uni.u[8].xyz / sunMean;
  let daySpectrum = mix(
    vec3<f32>(1.0, 0.995, 0.985),
    mix(vec3<f32>(1.0), sunTintNorm, 0.46),
    lowSun * (1.0 - smoothstep(0.05, 0.58, max(0.0, rd.y))),
  );
  let solarSpectrum = select(daySpectrum, vec3<f32>(0.52, 0.68, 1.0), isNight > 0.5);
  let tGround = raySphereIntersectNearest(ro, rd, RG_KM);
  let tAtmos = raySphereIntersectNearest(ro, rd, RT_KM);
  let tMax = select(tAtmos, min(tGround, tAtmos), tGround >= 0.0);
  if (tMax <= 0.0) {
    textureStore(lutOut, id.xy, vec4<f32>(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let cosTheta = dot(rd, sunDir);
  let phaseR = rayleighPhase(cosTheta);
  let phaseM = min(mieCornetteShanksPhase(cosTheta, 0.78), 3.4);
  var trans = vec3<f32>(1.0);
  var accum = vec3<f32>(0.0);
  var prevT = 0.0;
  for (var i = 0; i < 32; i++) {
    let fNext = f32(i + 1) / 32.0;
    let tNext = tMax * (fNext * fNext);
    let dt = max(tNext - prevT, 1e-4);
    let tMid = prevT + dt * 0.5;
    prevT = tNext;
    let p = ro + rd * tMid;
    let rP = length(p);
    let altKm = max(0.0, rP - RG_KM);
    let med = sampleMedium(altKm);
    let stepTrans = exp(-med.ext * dt);
    let upP = p / max(rP, 1e-4);
    let sunMu = dot(upP, sunDir);
    let tSun = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(rP, sunMu), 0.0).rgb;
    let earthShadow = select(1.0, 0.0, raySphereIntersectNearest(p + upP * 0.01, sunDir, RG_KM) >= 0.0);
    let msUv = vec2<f32>(sunMu * 0.5 + 0.5, clamp(altKm / (RT_KM - RG_KM), 0.0, 1.0));
    let psiMs = textureSampleLevel(multiScatIn, linClampSampler, msUv, 0.0).rgb * msFactor;
    let singleScat = (med.scatR * phaseR + med.scatM * phaseM) * tSun * earthShadow;
    let multiScat = (med.scatR + med.scatM) * psiMs;
    let skyIllumScale = select(0.54, 0.18, isNight > 0.5);
    let S = (singleScat + multiScat * 0.64) * sunIllum * skyIllumScale * solarSpectrum;
    accum += trans * ((S - S * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
    trans *= stepTrans;
  }
  if (lowSun > 0.001) {
    let sunH = normalize(vec2<f32>(sunDir.x, sunDir.z) + vec2<f32>(1e-5, 0.0));
    let rayH = normalize(vec2<f32>(rd.x, rd.z) + vec2<f32>(1e-5, 0.0));
    let azimWarm = 0.48 + 0.52 * smoothstep(-0.95, 0.95, dot(rayH, sunH));
    let horizBelt = exp(-max(0.0, rd.y) * 9.5) * smoothstep(-0.12, 0.015, rd.y);
    let apricotCol = mix(uni.u[10].xyz, vec3<f32>(1.65, 0.88, 0.38), 0.45);
    accum += apricotCol * (lowSun * azimWarm * horizBelt * sunIllum * 0.042);
  }
  if (isNight > 0.5) {
    accum += vec3<f32>(0.003, 0.007, 0.020) * (0.55 + 0.45 * clamp(rd.y, 0.0, 1.0));
  }
  textureStore(lutOut, id.xy, vec4<f32>(max(accum, vec3<f32>(0.0)), 1.0));
}
`;

export const FLUID_PLUME_3D_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var fluidIn: texture_3d<f32>;
@group(0) @binding(3) var shapeTex: texture_3d<f32>;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(5) var fluidOut: texture_storage_3d<rgba16float, write>;

const TAU: f32 = 6.28318530718;
const PI: f32 = 3.14159265359;

fn potentialPsi(p: vec3<f32>, t: f32) -> vec3<f32> {
  let a = p * TAU;
  let b = p * (TAU * 2.0);
  let capEnv = sin(clamp(p.y, 0.0, 1.0) * PI);
  let px = (sin(a.y + t * 0.38) * cos(a.z - t * 0.29) * 0.62 + sin(b.z + a.x + t * 0.56) * 0.28) * (0.35 + 0.65 * capEnv);
  let py = sin(a.z - t * 0.34) * cos(a.x + t * 0.27) * 0.58 + cos(b.x - a.y + t * 0.52) * 0.26;
  let pz = (sin(a.x + t * 0.33) * cos(a.y + t * 0.40) * 0.62 + sin(b.y + a.z - t * 0.49) * 0.28) * (0.35 + 0.65 * capEnv);
  return vec3<f32>(px, py, pz);
}

fn divergenceFreeCurl(uvw: vec3<f32>, t: f32) -> vec3<f32> {
  let eps = 0.012;
  let px1 = potentialPsi(uvw + vec3<f32>(eps, 0.0, 0.0), t);
  let px0 = potentialPsi(uvw - vec3<f32>(eps, 0.0, 0.0), t);
  let py1 = potentialPsi(uvw + vec3<f32>(0.0, eps, 0.0), t);
  let py0 = potentialPsi(uvw - vec3<f32>(0.0, eps, 0.0), t);
  let pz1 = potentialPsi(uvw + vec3<f32>(0.0, 0.0, eps), t);
  let pz0 = potentialPsi(uvw - vec3<f32>(0.0, 0.0, eps), t);
  let inv2e = 1.0 / (2.0 * eps);
  return vec3<f32>(
    (py1.z - py0.z - (pz1.y - pz0.y)) * inv2e,
    (pz1.x - pz0.x - (px1.z - px0.z)) * inv2e,
    (px1.y - px0.y - (py1.x - py0.x)) * inv2e
  );
}

fn evalFluidVelocity(uvw: vec3<f32>, temp: f32, t: f32, buoyancy: f32) -> vec3<f32> {
  let curlVel = divergenceFreeCurl(uvw, t * 0.36) * 0.040 * (0.35 + buoyancy * 0.65);
  let wallFade = sin(clamp(uvw.y, 0.0, 1.0) * PI);
  let upVel = (0.026 + temp * 0.088) * buoyancy * wallFade;
  return vec3<f32>(curlVel.x, upVel + curlVel.y * 0.55, curlVel.z);
}

@compute @workgroup_size(4, 4, 4)
fn initFluid3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(fluidOut);
  if (any(id >= dims)) { return; }
  let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
  let s0 = textureSampleLevel(shapeTex, linWrapSampler, uvw * vec3<f32>(1.0, 1.25, 1.0), 0.0);
  let s1 = textureSampleLevel(shapeTex, linWrapSampler, uvw * 2.0 + vec3<f32>(0.21, 0.43, 0.17), 0.0);
  let verticalEnv = smoothstep(0.02, 0.22, uvw.y) * (1.0 - smoothstep(0.76, 0.98, uvw.y));
  let plume = clamp((s0.r * 0.58 + s1.g * 0.42) * (0.38 + 0.68 * verticalEnv), 0.08, 0.90);
  let temp = clamp((1.0 - uvw.y * 0.72) * (s0.g * 0.65 + s1.b * 0.35), 0.05, 0.92);
  let curlVal = clamp(0.5 + (s1.b - s0.b) * 0.45, 0.12, 0.88);
  textureStore(fluidOut, id, vec4<f32>(plume, temp, curlVal, verticalEnv));
}

@compute @workgroup_size(4, 4, 4)
fn advectPlumes3D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(fluidOut);
  let sliceStart = u32(extra.e[5].x);
  let sliceCount = u32(extra.e[5].y);
  let zIdx = sliceStart + id.z;
  if (id.x >= dims.x || id.y >= dims.y || id.z >= sliceCount || zIdx >= dims.z) { return; }
  let coord = vec3<u32>(id.x, id.y, zIdx);
  let uvw = (vec3<f32>(coord) + 0.5) / vec3<f32>(dims);
  let t = uni.u[0].z;
  let stepDt = extra.e[5].z;
  let buoyancy = extra.e[5].w;
  let cur = textureSampleLevel(fluidIn, linWrapSampler, uvw, 0.0);
  let vel0 = evalFluidVelocity(uvw, cur.g, t, buoyancy);
  let midUvw = vec3<f32>(fract(uvw.x - vel0.x * stepDt * 0.5), clamp(uvw.y - vel0.y * stepDt * 0.5, 0.015, 0.985), fract(uvw.z - vel0.z * stepDt * 0.5));
  let midCur = textureSampleLevel(fluidIn, linWrapSampler, midUvw, 0.0);
  let velMid = evalFluidVelocity(midUvw, midCur.g, t, buoyancy);
  let backUvw = vec3<f32>(fract(uvw.x - velMid.x * stepDt), clamp(uvw.y - velMid.y * stepDt, 0.015, 0.985), fract(uvw.z - velMid.z * stepDt));
  let adv = textureSampleLevel(fluidIn, linWrapSampler, backUvw, 0.0);
  let seedNoise = textureSampleLevel(shapeTex, linWrapSampler, vec3<f32>(uvw.x + t * 0.008, uvw.y - t * 0.018, uvw.z - t * 0.006), 0.0);
  let verticalEnv = smoothstep(0.02, 0.22, uvw.y) * (1.0 - smoothstep(0.76, 0.98, uvw.y));
  let targetMoisture = clamp((seedNoise.r * 0.58 + seedNoise.g * 0.42) * (0.38 + 0.68 * verticalEnv), 0.08, 0.90);
  let targetTemp = clamp((1.0 - uvw.y * 0.72) * (seedNoise.g * 0.65 + seedNoise.b * 0.35), 0.05, 0.92);
  let baseZone = 1.0 - smoothstep(0.04, 0.28, uvw.y);
  let topEvap = smoothstep(0.76, 0.98, uvw.y);
  let relaxM = clamp((0.20 + baseZone * 0.85) * stepDt * (0.45 + 0.55 * buoyancy), 0.0, 0.36);
  let relaxT = clamp((0.24 + baseZone * 0.95) * stepDt * (0.45 + 0.55 * buoyancy), 0.0, 0.40);
  let condense = clamp((adv.g - 0.45) * 0.14 * stepDt * buoyancy * (1.0 - topEvap), 0.0, 0.08);
  let nextMoisture = clamp(mix(adv.r, targetMoisture, relaxM) * (1.0 - topEvap * 0.45 * stepDt) + condense, 0.05, 0.92);
  let nextTemp = clamp(mix(adv.g, targetTemp, relaxT), 0.04, 0.94);
  let curlSignal = clamp(0.5 + (velMid.x - velMid.z) * 5.0, 0.08, 0.92);
  let nextVort = mix(adv.b, curlSignal, clamp(stepDt * 3.5, 0.0, 0.45));
  let nextAge = clamp(mix(adv.a, verticalEnv, 0.25), 0.0, 1.0);
  textureStore(fluidOut, coord, vec4<f32>(nextMoisture, nextTemp, nextVort, nextAge));
}
`;

const TOWERS_SHADOW_WGSL = /* wgsl */ `fn heightGradient(h: f32, cloudType: f32, anvilSpread: f32) -> f32 {
  let stratus = smoothstep(0.015, 0.11, h) * (1.0 - smoothstep(0.28, 0.50, h));
  let cumulus = smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.58, 0.88, h));
  let towerTop = mix(0.94, 1.0, anvilSpread);
  let tower = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.76, towerTop, h));
  let lowMid = mix(stratus, cumulus, clamp(cloudType * 2.0, 0.0, 1.0));
  return mix(lowMid, tower, clamp((cloudType - 0.45) * 1.82, 0.0, 1.0));
}

fn sampleWeather(xz: vec2<f32>) -> vec3<f32> {
  let coverage = uni.u[11].x;
  let cloudType = uni.u[11].y;
  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldXZ = xz + extra.e[14].zw;
  let uvA = (worldXZ + seedOff * 55.0 + windDir * windDist) * 0.000038;
  let wA = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let uvB = uvA * 1.44 + (wA.ba - 0.5) * 0.11 + vec2<f32>(boilPhase * 0.016, -boilPhase * 0.012);
  let wB = textureSampleLevel(weatherTex, linWrapSampler, uvB, 0.0);
  let rawCov = clamp(wA.r * 0.74 + wB.g * 0.32 - 0.06, 0.0, 1.0);
  let covLow = 0.58 - coverage * 0.52;
  let cov = smoothstep(covLow, min(0.98, covLow + 0.26), rawCov);
  let localType = clamp(cloudType * 0.74 + wB.r * 0.46 - 0.08, 0.0, 1.0);
  return vec3<f32>(cov, localType, rawCov);
}

fn sampleMacroDensityBSM(pos: vec3<f32>) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return -1.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.005) { return -1.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  let bound = vGrad + weather.x * 0.92 - 0.91;
  if (bound <= 0.0) { return -1.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let plume = textureSampleLevel(fluidTex, linWrapSampler, vec3<f32>(pShifted.x * 0.00024, clamp(h, 0.015, 0.985), pShifted.z * 0.00024), 0.0);
  let uvwShape = pShifted * 0.00022 + vec3<f32>(0.0, -boilPhase * 0.22, 0.0);
  let s = textureSampleLevel(shapeTex, linWrapSampler, uvwShape, 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let baseShape = clamp(baseRaw + (plume.r - 0.46) * 0.16, 0.0, 1.0) * vGrad;
  let cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  return clamp(cloud * uni.u[11].z * 0.78, 0.0, 1.0);
}
`;

const DOMES_SHADOW_WGSL = /* wgsl */ `${DOMES_WGSL}
fn sampleMacroDensityBSM(pos: vec3<f32>) -> f32 {
  let high = length(pos) - R_EARTH - CLOUD_BOT;
  let air = airAt(pos.xz);
  let depth = domeDepth(high, air);
  if (high <= 0.0 || depth <= -0.55 * domeLumps(air)) { return -1.0; }
  let body = domeBody(noisePlace(pos, high), depth, air);
  return smoothstep(0.0, 170.0, body.x) * domeFoot(high, air, body.y) * domeThere(air) * uni.u[11].z * 0.78;
}
`;

const beerShadowMapWgsl = (body: string) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var fluidTex: texture_3d<f32>;
@group(0) @binding(4) var weatherTex: texture_2d<f32>;
@group(0) @binding(5) var linWrapSampler: sampler;
@group(0) @binding(6) var bsmOut: texture_storage_2d<rgba16float, write>;

const R_EARTH: f32 = 6371000.0;
const CLOUD_BOT: f32 = 1800.0;
const CLOUD_TOP: f32 = 5400.0;

fn remap(val: f32, lo: f32, hi: f32, outLo: f32, outHi: f32) -> f32 {
  return clamp(outLo + ((val - lo) / max(hi - lo, 1e-4)) * (outHi - outLo), outLo, outHi);
}

fn intersectShell(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> vec2<f32> {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2<f32>(-1.0, -1.0); }
  let sq = sqrt(max(disc, 0.0));
  return vec2<f32>(-b - sq, -b + sq);
}

${body}

@compute @workgroup_size(8, 8, 1)
fn bakeBeerShadowMap(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(bsmOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let bsmRight = extra.e[2].xyz;
  let halfExtentU = extra.e[2].w;
  let bsmUp = extra.e[3].xyz;
  let halfExtentV = extra.e[3].w;
  let shadowDir = extra.e[4].xyz;
  let cloudMid = extra.e[4].w;
  let zOffset = extra.e[1].w;

  let bsmOrigin = vec3<f32>(0.0, R_EARTH + cloudMid, 0.0);
  let planePos = bsmOrigin + bsmRight * ((uv.x * 2.0 - 1.0) * halfExtentU) + bsmUp * ((uv.y * 2.0 - 1.0) * halfExtentV);
  let ro = planePos + shadowDir * zOffset;
  let rd = -shadowDir;
  let hitTop = intersectShell(ro, rd, R_EARTH + CLOUD_TOP);
  if (hitTop.y <= 0.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let hitBot = intersectShell(ro, rd, R_EARTH + CLOUD_BOT);
  let tEnter = max(0.0, hitTop.x);
  var tExit = hitTop.y;
  if (hitBot.x > tEnter) { tExit = min(tExit, hitBot.x); }
  tExit = min(tExit, tEnter + 42000.0);
  if (tExit <= tEnter + 10.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }

  let baseStep = clamp((tExit - tEnter) / 28.0, 220.0, 620.0);
  var frontM = 1000000.0;
  var backM = tEnter;
  var opticalDepth = 0.0;
  var t = tEnter;
  for (var i = 0; i < 28; i++) {
    if (t >= tExit || opticalDepth > 18.0) { break; }
    let d = sampleMacroDensityBSM(ro + rd * t);
    if (d < 0.0) {
      t += baseStep * 2.0;
      continue;
    }
    if (d > 0.004) {
      if (frontM > 900000.0) { frontM = t; }
      backM = t;
      opticalDepth += d * baseStep * 0.046;
    }
    t += baseStep;
  }
  if (opticalDepth <= 1e-4 || frontM > 900000.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let frontKm = clamp(frontM * 0.001, 0.0, 200.0);
  let thickKm = clamp(max(backM - frontM, 350.0) * 0.001, 0.35, 60.0);
  let totalTau = clamp(opticalDepth, 0.0, 160.0);
  textureStore(bsmOut, id.xy, vec4<f32>(frontKm, clamp(totalTau / thickKm, 0.0, 160.0), totalTau, thickKm));
}
`;

export const BEER_SHADOW_MAP_WGSL = beerShadowMapWgsl(TOWERS_SHADOW_WGSL);
/** The same for `clouds: "domes"`. */
export const DOMES_SHADOW_MAP_WGSL = beerShadowMapWgsl(DOMES_SHADOW_WGSL);

export const FILTER_BEER_SHADOW_WGSL = /* wgsl */ `
@group(0) @binding(0) var bsmIn: texture_2d<f32>;
@group(0) @binding(1) var bsmOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn filterBeerShadowMap(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(bsmOut);
  if (any(id.xy >= dims)) { return; }
  let maxC = vec2<i32>(dims) - vec2<i32>(1, 1);
  let center = vec2<i32>(id.xy);
  var blurTau = 0.0;
  var frontAcc = 0.0;
  var thickAcc = 0.0;
  var hitW = 0.0;
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let w = select(1.0, 2.0, ox == 0) * select(1.0, 2.0, oy == 0) / 16.0;
      let s = textureLoad(bsmIn, clamp(center + vec2<i32>(ox, oy), vec2<i32>(0, 0), maxC), 0);
      blurTau += s.z * w;
      if (s.z > 1e-4 && s.x < 500.0) {
        frontAcc += s.x * w;
        thickAcc += s.w * w;
        hitW += w;
      }
    }
  }
  if (hitW <= 1e-4 || blurTau <= 1e-4) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let frontKm = clamp(frontAcc / hitW, 0.0, 200.0);
  let thickKm = clamp(thickAcc / hitW, 0.35, 60.0);
  textureStore(bsmOut, id.xy, vec4<f32>(frontKm, clamp(blurTau / thickKm, 0.0, 160.0), clamp(blurTau, 0.0, 160.0), thickKm));
}
`;

/** Quarter-res 2x2 Bayer checkerboard volumetric cloud + atmosphere raymarcher (7 textures, 0 storage). */
/** What the march needs of a kind of cloud: its body, its walk along the ray, how fast the air takes it, and the thin cloud over it. */
interface CloudForm { body: string; top: string; haze: string; walk: string; veil: string; disc: string }

const TOWERS_FORM: CloudForm = {
  top: "CLOUD_TOP",
  haze: "0.000046",
  disc: "",
  body: /* wgsl */ `fn heightGradient(h: f32, cloudType: f32, anvilSpread: f32) -> f32 {
  let stratus = smoothstep(0.015, 0.11, h) * (1.0 - smoothstep(0.28, 0.50, h));
  let cumulus = smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.58, 0.88, h));
  let tower = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.76, mix(0.94, 1.0, anvilSpread), h));
  let lowMid = mix(stratus, cumulus, clamp(cloudType * 2.0, 0.0, 1.0));
  return mix(lowMid, tower, clamp((cloudType - 0.45) * 1.82, 0.0, 1.0));
}

fn sampleWeather(xz: vec2<f32>) -> vec3<f32> {
  let coverage = uni.u[11].x;
  let cloudType = uni.u[11].y;
  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldXZ = xz + extra.e[14].zw;
  let uvA = (worldXZ + seedOff * 55.0 + windDir * windDist) * 0.000038;
  let wA = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let uvB = uvA * 1.44 + (wA.ba - 0.5) * 0.11 + vec2<f32>(boilPhase * 0.016, -boilPhase * 0.012);
  let wB = textureSampleLevel(weatherTex, linWrapSampler, uvB, 0.0);
  let rawCov = clamp(wA.r * 0.74 + wB.g * 0.32 - 0.06, 0.0, 1.0);
  let covLow = 0.58 - coverage * 0.52;
  let cov = smoothstep(covLow, min(0.98, covLow + 0.26), rawCov);
  let localType = clamp(cloudType * 0.74 + wB.r * 0.46 - 0.08, 0.0, 1.0);
  return vec3<f32>(cov, localType, rawCov);
}

fn inCloudEnvelope(pos: vec3<f32>) -> bool {
  let alt = length(pos) - R_EARTH;
  let h = (alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT);
  if (h <= 0.001 || h >= 0.999) { return false; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return false; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  return vGrad + weather.x * 0.92 - 0.91 > 0.0;
}

fn sampleCloudShadowDensity(pos: vec3<f32>) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return 0.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return 0.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  if (vGrad + weather.x * 0.92 - 0.91 <= 0.0) { return 0.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let densityScale = uni.u[11].z;

  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let s = textureSampleLevel(shapeTex, linWrapSampler, pShifted * 0.00022 + vec3<f32>(0.0, -boilPhase * 0.22, 0.0), 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let baseShape = baseRaw * vGrad;
  let cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  return clamp(cloud * densityScale, 0.0, 1.0);
}

fn sampleCloudDensity(pos: vec3<f32>, detailMode: i32) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return 0.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return 0.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  if (vGrad + weather.x * 0.92 - 0.91 <= 0.0) { return 0.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let densityScale = uni.u[11].z;
  let erosionStr = uni.u[11].w;
  let fluidCap = clamp(uni.u[15].w, 0.0, 1.8);

  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let plume = textureSampleLevel(fluidTex, linWrapSampler, vec3<f32>(pShifted.x * 0.00024, clamp(h, 0.015, 0.985), pShifted.z * 0.00024), 0.0);
  let plumeSwirl = (plume.b - 0.5) * 0.06 * fluidCap;
  let plumeLift = (plume.g - 0.45) * 0.05 * fluidCap;
  let uvwShape = pShifted * 0.00022 + vec3<f32>(plumeSwirl * 0.5, -boilPhase * 0.22 - plumeLift, -plumeSwirl * 0.5);
  let s = textureSampleLevel(shapeTex, linWrapSampler, uvwShape, 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let plumeMask = smoothstep(0.08, 0.38, baseRaw) * (1.0 - baseRaw * 0.55);
  let baseShape = clamp(baseRaw + (plume.r - 0.46) * 0.18 * fluidCap * plumeMask, 0.0, 1.0) * vGrad;
  var cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  // (Tidied: at the edge of a bank single peaks of the noise stand alone, as lumps. They are worn away, and what is left there is thin.)
  let bankEdge = uni.u[15].y * (1.0 - smoothstep(0.26, 0.6, weather.x));
  cloud = remap(cloud, bankEdge * 0.22, 1.0, 0.0, 1.0);
  if (cloud <= 0.002) { return 0.0; }

  if (detailMode >= 1) {
    let d1 = textureSampleLevel(detailTex, linWrapSampler, pShifted * 0.00145 + vec3<f32>(plumeSwirl * 0.65, -boilPhase * 0.65 - plumeLift, -plumeSwirl * 0.65), 0.0);
    let erode1 = 1.0 - (d1.r * 0.625 + d1.g * 0.25 + d1.b * 0.125);
    cloud = remap(cloud, erode1 * 0.52 * erosionStr * mix(0.86, 1.0, smoothstep(0.0, 0.45, h)), 1.0, 0.0, 1.0);
  }
  let baseSharp = smoothstep((1.0 - lowWorley) * 0.045, (1.0 - lowWorley) * 0.045 + 0.022, h);
  return clamp(cloud * baseSharp * densityScale * (1.0 - bankEdge * 0.6), 0.0, 1.0);
}
`,
  walk: /* wgsl */ `    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < 0.025) { break; }
      let stepNow = clamp((zenithFine + max(0.0, dist - 2200.0) * 0.013), 18.0, 760.0);
      let farFade = pow(1.0 - smoothstep(24000.0, 66000.0, dist), 2.5);
      if (farFade <= 0.001) { break; }
      let p = ro + rd * dist;
      if (fineSteps <= 0) {
        if (!inCloudEnvelope(p)) {
          dist += stepNow * 2.2;
          continue;
        }
        dist = max(tStart, dist - stepNow * 1.1);
        fineSteps = 4;
        continue;
      }
      let useDetail = select(0, 1, dist < 24000.0 && transmittance > 0.18);
      let d = sampleCloudDensity(p, useDetail) * farFade;
      if (d > 0.002) {
        fineSteps = 3;
        var tau = 0.0;
        var sd = 38.0;
        for (var ls = 0; ls < 3; ls++) {
          tau += sampleCloudShadowDensity(p + sunDir * sd) * sd * 0.052;
          sd *= 2.6;
        }
        let h = clamp((length(p) - R_EARTH - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
        let directScatter = p0 * exp(-tau) + 0.52 * p1 * exp(-tau * 0.34);
        let sunRad = solarSpectrum * tSunGround * sunIllum * (directScatter + 0.07 * exp(-tau * 0.22)) * 0.27;
        let warmRimBoost = 1.0 + 0.38 * lowSun;
        let skyAmb = mix(horizSkyCol * 0.4 + zenithSkyCol, zenithSkyCol * 1.7, smoothstep(0.08, 0.72, h)) * uni.u[9].w * 1.35;
        let apricotBounce = mix(uni.u[10].xyz, vec3<f32>(1.68, 0.92, 0.44), 0.48)
          * (lowSun * (1.0 - smoothstep(0.02, 0.56, h)) * (0.34 + 0.48 * exp(-tau * 0.55)));
        let rad = sunRad * warmRimBoost + skyAmb + apricotBounce;
        let ext = d * 0.085;
        let stepTrans = exp(-ext * stepNow);
        let stepInt = (rad - rad * stepTrans) / max(ext, 1e-5);
        accumLight += transmittance * stepInt * ext;
        let w = transmittance * (1.0 - stepTrans);
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      } else {
        fineSteps = fineSteps - 1;
      }
      dist += stepNow;
    }
`,
  veil: /* wgsl */ `  // Zero-extra-binding high-altitude wispy cirrus veil (~9.2 km AGL) reusing weatherTex
  var cirrusHdr = vec3<f32>(0.0);
  var cirrusTrans = 1.0;
  if (rd.y > 0.025) {
    let tCirrus = 9200.0 / max(rd.y, 0.025);
    if (tCirrus < 140000.0) {
      let cPosXZ = ro.xz + rd.xz * tCirrus + extra.e[14].zw + uni.u[13].xy * (uni.u[13].z * 1.8);
      let cUv1 = cPosXZ * 0.000018;
      let cUv2 = cPosXZ * 0.000047 + vec2<f32>(0.37, -0.21);
      let cw1 = textureSampleLevel(weatherTex, linWrapSampler, cUv1, 0.0);
      let cw2 = textureSampleLevel(weatherTex, linWrapSampler, cUv2, 0.0);
      let streakUv = cUv1 * vec2<f32>(2.4, 0.58) + (cw1.ba - 0.5) * 0.35;
      let cwStreak = textureSampleLevel(weatherTex, linWrapSampler, streakUv, 0.0);
      let cirrusRaw = cwStreak.r * 0.55 + cw2.g * 0.45;
      let cirrusCov = clamp(0.28 + uni.u[11].x * 0.48, 0.0, 0.85);
      let cirrusMask = smoothstep(0.76 - cirrusCov * 0.36, 0.96 - cirrusCov * 0.14, cirrusRaw);
      let cHorizFade = smoothstep(0.025, 0.14, rd.y) * (1.0 - smoothstep(65000.0, 140000.0, tCirrus));
      let cDensity = cirrusMask * cHorizFade * 0.52 * effTrans;
      if (cDensity > 0.003) {
        let cScatter = solarSpectrum * tSunGround * (0.42 + 0.58 * p0 * 1.4) + horizSkyCol * 0.28;
        cirrusHdr = cScatter * cDensity * 0.82;
        cirrusTrans = 1.0 - cDensity * 0.62;
      }
    }
  }
`,
};

const DOMES_FORM: CloudForm = {
  top: "CLOUD_BOT + 2700.0",
  haze: "0.00002",
  // (The sky's own sun is held over the horizon after it has set. Its face is not to be seen there.)
  disc: " * smoothstep(0.86, 0.97, 1.0 - uni.u[15].z)",
  body: /* wgsl */ `${DOMES_WGSL}
/** How much of the sun's light is taken on its way in to a point: near by the weather is the same, so it is asked for once more only, far out. */
fn domeShade(p: vec3<f32>, sunDir: vec3<f32>, air: vec3<f32>) -> f32 {
  var tau = 0.0;
  for (var i = 0; i < 3; i++) {
    let way = array<f32, 3>(45.0, 150.0, 460.0)[i];
    let q = p + sunDir * way;
    let high = length(q) - R_EARTH - CLOUD_BOT;
    var here = air;
    if (i == 2) { here = airAt(q.xz); }
    let depth = domeDepth(high, here);
    if (high > 0.0 && depth > -0.55 * domeLumps(here)) {
      tau += smoothstep(0.0, 110.0, domeBody(noisePlace(q, high), depth, here).x) * array<f32, 3>(90.0, 170.0, 520.0)[i];
    }
  }
  return tau * 0.052 * uni.u[11].z;
}
`,
  walk: /* wgsl */ `    let sunLeft = 1.0 - uni.u[15].z;
    var lastSkin = -1000.0;
    var lastDist = dist;
    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < 0.025) { break; }
      let farFade = 1.0 - smoothstep(38000.0, 66000.0, dist);
      if (farFade <= 0.001) { break; }
      // How far it is to the skin is known everywhere: long strides through open air, short ones where a cloud begins.
      let stride = clamp(zenithFine + max(0.0, dist - 2200.0) * 0.013, 18.0, 760.0);
      let p = ro + rd * dist;
      let high = length(p) - R_EARTH - CLOUD_BOT;
      let air = airAt(p.xz);
      let depth = domeDepth(high, air);
      let stick = 0.55 * domeLumps(air);
      if (high <= 0.0 || depth <= -stick) {
        lastSkin = min(depth, -1.0);
        lastDist = dist;
        dist += clamp(-depth - stick, stride * 0.9, stride * 3.0) * (0.8 + 0.4 * fract(jitter + f32(s) * 0.618));
        continue;
      }
      let at = noisePlace(p, high);
      let body = domeBody(at, depth, air);
      var skin = body.x;
      var folds = body.y;
      var foot = high;
      // The small lumps are only for the skin: deep inside they would change nothing, and far off they are finer than the picture.
      if ((abs(skin) < 130.0 || (skin > 0.0 && high < 240.0)) && dist < 26000.0) {
        let boil = vec3<f32>(0.0, -uni.u[13].w * 0.65, 0.0);
        let a = textureSampleLevel(detailTex, linWrapSampler, at * 0.00145 + boil, 0.0);
        let small = a.r * 0.6 + a.g * 0.28 + a.b * 0.12 - 0.5;
        // (Round lumps above, and the same turned inside out for the torn shreds of the lower rim.)
        let torn = 1.0 - smoothstep(60.0, 420.0, high);
        folds += small * 1.6;
        foot += small * 80.0;
        // (At a thin rim they would come loose as drops.)
        let holds = mix(0.35, 1.0, smoothstep(0.03, 0.12, air.x));
        skin += mix(small * 200.0, -small * 300.0, torn) * holds * (1.0 - smoothstep(16000.0, 26000.0, dist));
        if (dist < 14000.0) {
          let b = textureSampleLevel(detailTex, linWrapSampler, at * 0.0047 + boil * 2.0, 0.0);
          let least = (b.r * 0.7 + b.g * 0.3 - 0.5) * (1.0 - smoothstep(8000.0, 14000.0, dist));
          skin += mix(80.0, -130.0, torn) * least * holds;
          foot += least * 60.0;
          folds += least * 0.7;
        }
      }
      // Where a stride has gone in through the skin, go back to it: else the strides show on a wall as steps.
      if (lastSkin < 0.0 && skin > 25.0) {
        dist = mix(lastDist, dist, lastSkin / (lastSkin - skin)) + 20.0 * jitter;
        lastSkin = 1.0;
        continue;
      }
      lastSkin = skin;
      lastDist = dist;
      // (A near one has a crisp edge; far off, one finer than a step would flicker. And what stands far out of the body is thin.)
      let edge = clamp(dist * 0.009, 16.0, 60.0) + 0.6 * max(-depth, 0.0);
      let d = smoothstep(0.0, mix(edge * 3.6, edge, smoothstep(80.0, 600.0, high)), skin) * domeFoot(foot, air, body.y) * uni.u[11].z * farFade * domeThere(air);
      let stepNow = stride * mix(0.42, 1.0, smoothstep(40.0, 260.0, min(abs(skin), high))) * (0.8 + 0.4 * fract(jitter + f32(s) * 0.618));
      if (d > 0.002) {
        let tau = domeShade(p, sunDir, air) + 0.9 * (1.0 - smoothstep(0.2, 0.75, folds));
        let top = domeTop(air.x, air.y);
        let over = max(top - high, 0.0);
        let directScatter = p0 * exp(-tau) + 0.52 * p1 * exp(-tau * 0.34);
        let sunRad = solarSpectrum * tSunGround * sunIllum * sunLeft * (directScatter + 0.07 * exp(-tau * 0.22)) * 0.095;
        let warmRimBoost = 1.0 + 0.38 * lowSun;
        // The sky's light is shut out by the cloud above, and by the lumps on either side of a fold. What still comes through has been
        // thrown about so often that it is grey, and holds some of the sun's: much where it is thin, so that a base is bright at its rims
        // and dark in the middle, and no ceiling of one grey.
        let shut = exp(-over / 320.0);
        // (Under it only the broad lumps show, as soft bands of light and dark: the small ones were a quilt.)
        let under = 1.0 - smoothstep(60.0, 420.0, high);
        let fold = mix(mix(0.5, 1.0, smoothstep(0.1, 0.85, folds)), 0.72 + 0.4 * smoothstep(0.1, 0.9, body.y), under);
        let blue = mix(horizSkyCol * 0.4 + zenithSkyCol, zenithSkyCol * 1.7, smoothstep(0.0, 1.0, high / max(top, 1.0))) * uni.u[9].w * 1.35;
        // (Its skin too has thrown much of it about: with all of its blue, the shaded side of a white cloud is a stain.)
        let sky = mix(vec3<f32>(dot(blue, vec3<f32>(0.25, 0.6, 0.15))), blue, 0.6);
        let grey = dot(sky, vec3<f32>(0.25, 0.6, 0.15)) * vec3<f32>(0.94, 1.0, 1.08) * 0.36 + solarSpectrum * tSunGround * sunIllum * sunLeft * (0.0034 + 0.024 / (1.0 + over / 130.0));
        let skyAmb = mix(grey, sky, 0.75 * shut) * fold;
        let apricotBounce = mix(uni.u[10].xyz, vec3<f32>(1.68, 0.92, 0.44), 0.48)
          * (lowSun * sunLeft * (1.0 - smoothstep(70.0, 2000.0, high)) * (0.34 + 0.48 * exp(-tau * 0.55)) * 0.18);
        let rad = sunRad * warmRimBoost + skyAmb + apricotBounce;
        let stepTrans = exp(-d * 0.085 * stepNow);
        accumLight += transmittance * rad * (1.0 - stepTrans);
        let w = transmittance * (1.0 - stepTrans);
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      }
      dist += stepNow;
    }`,
  // Thin cloud of ice, 9 km up: fibres drawn out long by the wind there, in fields with open sky between them.
  veil: /* wgsl */ `  var cirrusHdr = vec3<f32>(0.0);
  var cirrusTrans = 1.0;
  if (rd.y > 0.03) {
    let far = 9200.0 / rd.y;
    let place = (ro.xz + rd.xz * far + extra.e[14].zw + uni.u[14].xy * 90.0 + uni.u[13].xy * (uni.u[13].z * 1.8)) * 0.00001;
    let along = uni.u[13].xy;
    let field = textureSampleLevel(weatherTex, linWrapSampler, place * 1.3, 0.0);
    let turned = vec2<f32>(dot(place, along), dot(place, vec2<f32>(-along.y, along.x)));
    let bent = turned + (field.bb - 0.5) * vec2<f32>(0.05, 0.07);
    let fibre = textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(0.7, 5.0), 0.0).a * 0.62
      + textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(1.3, 11.0) + 0.3, 0.0).a * 0.38;
    let patches = smoothstep(0.46, 0.86, field.b * 0.6 + field.a * 0.4 + 0.06);
    let thin = patches * smoothstep(0.36, 0.86, fibre) * smoothstep(0.03, 0.2, rd.y) * 0.42 * effTrans;
    cirrusHdr = (solarSpectrum * tSunGround * (1.0 - uni.u[15].z) * (0.42 + 0.58 * p0 * 1.4) + horizSkyCol * 1.5) * thin * 0.2;
    cirrusTrans = 1.0 - thin * 0.62;
  }`,
};
const cloudRaymarchWgsl = (form: CloudForm) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var detailTex: texture_3d<f32>;
@group(0) @binding(4) var fluidTex: texture_3d<f32>;
@group(0) @binding(5) var weatherTex: texture_2d<f32>;
@group(0) @binding(6) var transLutTex: texture_2d<f32>;
@group(0) @binding(7) var skyViewLutTex: texture_2d<f32>;
@group(0) @binding(8) var beerShadowTex: texture_2d<f32>;
@group(0) @binding(9) var linWrapSampler: sampler;
@group(0) @binding(10) var linClampSampler: sampler;
@group(0) @binding(11) var skyViewSampler: sampler;

struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

const PI: f32 = 3.14159265359;
const R_EARTH: f32 = 6371000.0;
const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;
const CLOUD_BOT: f32 = 1800.0;
const CLOUD_TOP: f32 = 5400.0;

fn remap(val: f32, lo: f32, hi: f32, outLo: f32, outHi: f32) -> f32 {
  return clamp(outLo + ((val - lo) / max(hi - lo, 1e-4)) * (outHi - outLo), outLo, outHi);
}

fn ignNoise(pix: vec2<f32>, frameIdx: f32) -> f32 {
  let m = vec2<f32>(pix.x + frameIdx * 5.588238, pix.y + frameIdx * 5.588238);
  return fract(52.9829189 * fract(dot(m, vec2<f32>(0.06711056, 0.00583715))));
}

fn transmittanceUV(rKm: f32, mu: f32) -> vec2<f32> {
  let r = clamp(rKm, RG_KM, RT_KM);
  let m = clamp(mu, -1.0, 1.0);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = sqrt(max(0.0, r * r - RG_KM * RG_KM));
  let disc = r * r * (m * m - 1.0) + RT_KM * RT_KM;
  let d = max(0.0, -r * m + sqrt(max(0.0, disc)));
  return vec2<f32>(clamp((d - (RT_KM - r)) / max(rho + H - (RT_KM - r), 1e-5), 0.0, 1.0), clamp(rho / max(H, 1e-5), 0.0, 1.0));
}

fn skyViewUV(rd: vec3<f32>) -> vec2<f32> {
  let elev = asin(clamp(rd.y, -1.0, 1.0));
  let azim = atan2(rd.x, rd.z);
  let u = fract(azim / (2.0 * PI) + 0.5);
  let signE = select(-1.0, 1.0, elev >= 0.0);
  let vRaw = 0.5 + 0.5 * signE * sqrt(max(0.0, abs(elev) / (PI * 0.5)));
  let skyH = max(f32(textureDimensions(skyViewLutTex).y), 2.0);
  let v = clamp((vRaw * (skyH - 1.0) + 0.5) / skyH, 0.5 / skyH, (skyH - 0.5) / skyH);
  return vec2<f32>(u, v);
}

fn hgDrainePhase(cosTheta: f32, gScale: f32) -> f32 {
  let c = clamp(cosTheta, -1.0, 1.0);
  let gHG = clamp(0.86 * gScale, 0.0, 0.92);
  let gD = clamp(0.575 * gScale, 0.0, 0.88);
  let alphaD = mix(0.25, 4.2, clamp(gScale, 0.0, 1.0));
  let dHG = max(1e-5, 1.0 + gHG * gHG - 2.0 * gHG * c);
  let pHG = ((1.0 - gHG * gHG) / (4.0 * PI)) / pow(dHG, 1.5);
  let dD = max(1e-5, 1.0 + gD * gD - 2.0 * gD * c);
  let normD = 1.0 + alphaD * ((1.0 + 2.0 * gD * gD) / 3.0);
  let pD = (((1.0 - gD * gD) / (4.0 * PI)) / pow(dD, 1.5)) * ((1.0 + alphaD * c * c) / max(1e-5, normD));
  return mix(pHG, pD, 0.48);
}

fn hgPhaseNorm(cosTheta: f32, g: f32) -> f32 {
  let c = clamp(cosTheta, -1.0, 1.0);
  let g2 = g * g;
  return (1.0 - g2) / pow(max(1e-4, 1.0 + g2 - 2.0 * g * c), 1.5);
}

fn intersectShell(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> vec2<f32> {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2<f32>(-1.0, -1.0); }
  let sq = sqrt(max(disc, 0.0));
  return vec2<f32>(-b - sq, -b + sq);
}

${form.body}

fn computeSunDisc(rd: vec3<f32>) -> vec3<f32> {
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, sunDir.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let sunTintNorm = uni.u[8].xyz / sunMean;
  let dayCloudSpec = mix(vec3<f32>(1.0, 0.995, 0.985), mix(vec3<f32>(1.0), sunTintNorm, 0.62), lowSun);
  let solarSpectrum = select(dayCloudSpec, vec3<f32>(0.72, 0.84, 1.0), isNight > 0.5);
  let cosSun = clamp(dot(rd, sunDir), -1.0, 1.0);
  let horizonMask = smoothstep(-0.012, 0.015, rd.y);
  let rNorm = acos(cosSun) / 0.0052;
  let discMask = smoothstep(1.06, 0.92, rNorm) * horizonMask;
  let corona = pow(max(cosSun, 1e-4), 480.0) * 0.18 * horizonMask;
  if (discMask + corona <= 0.0004) { return vec3<f32>(0.0); }
  let tSun = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.12, max(sunDir.y, -0.01)), 0.0).rgb;
  return solarSpectrum * tSun * (discMask * sunIllum * 3.8 + corona * sunIllum * 0.6);
}

@fragment
fn fsMain(in: VSOut) -> @location(0) vec4<f32> {
  let fullRes = extra.e[0].xy;
  let bayerOff = extra.e[1].xy;
  let frameIdx = uni.u[0].w;
  let tilePix = floor(in.pos.xy);
  let fullPix = tilePix * 2.0 + bayerOff + vec2<f32>(0.5, 0.5);
  let uv = clamp(fullPix / fullRes, vec2<f32>(0.0), vec2<f32>(1.0));
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);

  let forward = uni.u[1].xyz;
  let tanHalfFov = uni.u[1].w;
  let right = uni.u[2].xyz;
  let aspect = uni.u[2].w;
  let up = uni.u[3].xyz;
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, sunDir.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let sunTintNorm = uni.u[8].xyz / sunMean;
  let dayCloudSpec = mix(vec3<f32>(1.0, 0.995, 0.985), mix(vec3<f32>(1.0), sunTintNorm, 0.62), lowSun);
  let solarSpectrum = select(dayCloudSpec, vec3<f32>(0.68, 0.82, 1.0), isNight > 0.5);

  let rd = normalize(forward + right * (ndc.x * aspect * tanHalfFov) + up * (ndc.y * tanHalfFov));
  let skyRd = normalize(vec3<f32>(rd.x, max(rd.y, 0.004), rd.z));
  let skyCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(skyRd), 0.0).rgb, vec3<f32>(0.0));
  let sunDisc = computeSunDisc(rd)${form.disc};

  if (rd.y <= 0.012) {
    return vec4<f32>(skyCol + sunDisc, 1.0);
  }

  let obsAltM = extra.e[13].w;
  let ro = vec3<f32>(0.0, R_EARTH + obsAltM, 0.0);
  let hitBot = intersectShell(ro, rd, R_EARTH + CLOUD_BOT);
  let hitTop = intersectShell(ro, rd, R_EARTH + ${form.top});
  let tStart = max(0.0, hitBot.y);
  let tEnd = min(68000.0, max(tStart + 1.0, hitTop.y));

  let maxSteps = clamp(i32(uni.u[14].w), 28, 128);
  let zenithFine = mix(38.0, 22.0, smoothstep(0.30, 0.80, abs(rd.y)));
  let initStep = clamp(zenithFine + max(0.0, tStart - 2200.0) * 0.012, 16.0, 460.0);
  let jitter = ignNoise(fullPix, frameIdx % 8.0);
  var dist = tStart + initStep * jitter;

  var accumLight = vec3<f32>(0.0);
  var transmittance = 1.0;
  let cosTheta = dot(rd, sunDir);
  let tSunGround = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb;
  let p0 = min(hgDrainePhase(cosTheta, 1.0) * (4.0 * PI), 9.0) + 0.24 * min(hgPhaseNorm(cosTheta, 0.88), 16.0);
  let p1 = min(hgDrainePhase(cosTheta, 0.5) * (4.0 * PI), 9.0);
  let zenithSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb;
  let horizSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(sunDir.x * 0.35, 0.055, sunDir.z * 0.35))), 0.0).rgb;

  var weightedDist = 0.0;
  var weightSum = 0.0;
  var fineSteps: i32 = 0;

  if (tEnd > tStart + 1.0 && tStart <= 66000.0) {
${form.walk}
  }

  let avgDist = select(tStart, weightedDist / max(weightSum, 1e-4), weightSum > 1e-4);
  let horizVis = smoothstep(0.012, 0.068, rd.y);
  let effTrans = mix(1.0, transmittance, horizVis);
  let aerialTrans = exp(-avgDist * ${form.haze});
  let cloudLit = mix(skyCol * (1.0 - effTrans), accumLight * horizVis, aerialTrans);

${form.veil}

  let finalHdr = (skyCol * effTrans + sunDisc * effTrans + cloudLit) * cirrusTrans + cirrusHdr;
  return vec4<f32>(max(finalHdr, vec3<f32>(0.0)), effTrans * cirrusTrans);
}
`;

export const CLOUD_RAYMARCH_WGSL = cloudRaymarchWgsl(TOWERS_FORM);
/** The same for `clouds: "domes"`. */
export const DOMES_RAYMARCH_WGSL = cloudRaymarchWgsl(DOMES_FORM);

export const TEMPORAL_RESOLVE_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var currTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linClampSampler: sampler;

struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

fn rgbToYcocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn ycocgToRgb(yc: vec3<f32>) -> vec3<f32> {
  let tmp = yc.x - yc.z;
  return max(vec3<f32>(tmp + yc.y, yc.x + yc.z, tmp - yc.y), vec3<f32>(0.0));
}

@fragment
fn fsMain(in: VSOut) -> @location(0) vec4<f32> {
  let fullDims = extra.e[0].xy;
  let halfDims = extra.e[0].zw;
  let bayerX = i32(extra.e[1].x);
  let bayerY = i32(extra.e[1].y);
  let framesSinceReset = extra.e[1].z;

  let fullPix = vec2<i32>(floor(in.pos.xy));
  let uv = (vec2<f32>(fullPix) + 0.5) / fullDims;
  let isCurrentSample = ((fullPix.x & 1) == bayerX) && ((fullPix.y & 1) == bayerY);
  let tileCoord = clamp(fullPix / vec2<i32>(2, 2), vec2<i32>(0, 0), vec2<i32>(halfDims) - vec2<i32>(1, 1));
  let currExact = textureLoad(currTex, tileCoord, 0);
  let subUv = clamp(((vec2<f32>(fullPix) - vec2<f32>(f32(bayerX), f32(bayerY))) * 0.5 + 0.5) / halfDims, vec2<f32>(0.0), vec2<f32>(1.0));
  let currInterp = textureSampleLevel(currTex, linClampSampler, subUv, 0.0);
  let freshColor = select(currInterp.rgb, currExact.rgb, isCurrentSample);
  let freshVis = select(currInterp.a, currExact.a, isCurrentSample);

  if (uni.u[3].w > 0.5 || framesSinceReset < 0.5) {
    return vec4<f32>(freshColor, freshVis);
  }

  let maxTile = vec2<i32>(halfDims) - vec2<i32>(1, 1);
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var visMin = 1.0;
  var visMax = 0.0;
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let s = textureLoad(currTex, clamp(tileCoord + vec2<i32>(ox, oy), vec2<i32>(0, 0), maxTile), 0);
      let y = rgbToYcocg(s.rgb);
      m1 += y;
      m2 += y * y;
      visMin = min(visMin, s.a);
      visMax = max(visMax, s.a);
    }
  }

  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let rd = normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
  let pz = dot(rd, uni.u[4].xyz);
  if (pz <= 0.05) { return vec4<f32>(freshColor, freshVis); }
  let prevNdcX = dot(rd, uni.u[5].xyz) / (pz * uni.u[5].w * uni.u[4].w);
  let prevNdcY = dot(rd, uni.u[6].xyz) / (pz * uni.u[4].w);
  let prevUv = vec2<f32>(prevNdcX * 0.5 + 0.5, 0.5 - prevNdcY * 0.5);
  if (any(prevUv < vec2<f32>(0.0)) || any(prevUv > vec2<f32>(1.0))) { return vec4<f32>(freshColor, freshVis); }

  let mu = m1 / 9.0;
  let sigma = sqrt(max(vec3<f32>(0.0), m2 / 9.0 - mu * mu));
  let rad = select(1.85, 1.45, isCurrentSample);
  let hist = textureSampleLevel(historyTex, linClampSampler, prevUv, 0.0);
  let histClamped = ycocgToRgb(clamp(rgbToYcocg(hist.rgb), mu - sigma * rad, mu + sigma * rad));
  let blend = select(uni.u[6].w, 0.65, isCurrentSample);
  return vec4<f32>(mix(freshColor, histClamped, blend), clamp(mix(freshVis, hist.a, blend), visMin, visMax));
}
`;

export interface VolumetricSkyGpuCounts {
  buffers: number;
  textures: number;
}

export interface VolumetricSkyUpdateEnv {
  timeS: number;
  camWorldX: number;
  camWorldY: number;
  camWorldZ: number;
  presetId?: SkyPresetId;
  formationId?: CloudFormationId;
  coverage?: number;
  valleyMist?: number;
  windAngleDeg?: number;
  seed?: number;
  /** Where the sun stands (unit length), when it is not where the preset has it. The shadow basis is then `computeBeerShadowBasis` of the same. */
  sunDir?: readonly [number, number, number];
  /** The preset itself, in place of the one `presetId` names: for a sky between two of them (`mixSkyPresets`), as a day goes by. */
  preset?: SkyPresetSpec;
  /** The height in pixels of the sky's picture, where it need not be the drawing buffer's: clouds are soft, and a smaller one costs less by its square. */
  pictureHeight?: number;
  /** Steps along a ray through the clouds, in place of the `qualitySteps` it was made with. */
  steps?: number;
  /** How much of the sun still reaches the clouds, 1 (default) to 0: after it has set (`clouds: "domes"`). */
  sunOnClouds?: number;
}

export interface VolumetricSkyReflectionState {
  readonly hdrTex: THREE.Texture;
  readonly active: boolean;
  readonly forward: readonly [number, number, number];
  readonly right: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly tanHalfFov: number;
  readonly aspect: number;
  readonly coverage: number;
  readonly windOffsetXZ: readonly [number, number];
}

export interface EndlessVolumetricSky {
  readonly skyMesh: THREE.Mesh;
  readonly beerShadowTex: THREE.Texture;
  readonly skyViewTex: THREE.Texture;
  readonly transLutTex: THREE.Texture;
  getSunDirection(presetId?: SkyPresetId): [number, number, number];
  getBeerShadowBasis(presetId?: SkyPresetId): BeerShadowBasis;
  getReflectionState(): VolumetricSkyReflectionState;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, env: VolumetricSkyUpdateEnv): void;
  getGpuResourceCounts(): VolumetricSkyGpuCounts;
  dispose(): void;
}

/**
 * Sample Hillaire `SkyViewLUT` (`192x108` equirectangular-squared) along world ray `dirNode`,
 * scaled by `0.14` to match `skyMesh`'s `uSkyGain` HDR exposure range.
 */
export function sampleSkyViewLutTsl(
  skyTexNode: THREE.TextureNode,
  dirNode: THREE.Node<"vec3">,
): THREE.Node<"vec3"> {
  const azim = atan(dirNode.x, dirNode.z);
  const u = fract(add(div(azim, float(Math.PI * 2)), float(0.5)));
  const horiz = max(float(1e-5), length(vec2(dirNode.x, dirNode.z)));
  const elev = atan(dirNode.y, horiz);
  const signE = select(elev.greaterThanEqual(float(0)), float(1), float(-1));
  const vRaw = add(float(0.5), mul(mul(float(0.5), signE), sqrt(div(abs(elev), float(Math.PI * 0.5)))));
  const v = clamp(add(mul(vRaw, float(107 / 108)), float(0.5 / 108)), float(0.005), float(0.995));
  const rawRgb = skyTexNode.sample(vec2(u, v)).level(float(0)).rgb;
  return mul(rawRgb, float(SKY_HDR_GAIN));
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _drawSize = new THREE.Vector2();

type BackendAccess = {
  device?: GPUDevice;
};

/**
 * Create the WebGPU Tripmosphere volumetric sky & cloud system composited seamlessly
 * into `THREE.WebGPURenderer` via `THREE.ExternalTexture`.
 */
export function createEndlessVolumetricSky(opts: { qualitySteps?: number; /** Wears away the small lumps between the banks, 0 (default: all of them stay) to 1. */ tidy?: number;
  /** "towers" (default): banks cut out of a slab of noise, tall and quick. "domes": fair-weather clouds with a flat base and a round top, large and small, that change slowly. */ clouds?: "towers" | "domes" } = {}): EndlessVolumetricSky {
  const domes = opts.clouds === "domes";
  const placeholderHdr = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderHdr.minFilter = THREE.NearestFilter;
  placeholderHdr.magFilter = THREE.NearestFilter;
  placeholderHdr.generateMipmaps = false;
  placeholderHdr.needsUpdate = true;

  const placeholderBsm = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderBsm.minFilter = THREE.LinearFilter;
  placeholderBsm.magFilter = THREE.LinearFilter;
  placeholderBsm.generateMipmaps = false;
  placeholderBsm.needsUpdate = true;

  const placeholderReflHdr = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderReflHdr.minFilter = THREE.LinearFilter;
  placeholderReflHdr.magFilter = THREE.LinearFilter;
  placeholderReflHdr.wrapS = THREE.ClampToEdgeWrapping;
  placeholderReflHdr.wrapT = THREE.ClampToEdgeWrapping;
  placeholderReflHdr.generateMipmaps = false;
  placeholderReflHdr.needsUpdate = true;

  const uSkySize = uniform(new THREE.Vector2(1, 1));
  const uSkyGain = uniform(SKY_HDR_GAIN); // aligns Tripmosphere radiometric sky (~12 HDR) to Three.js scene exposure

  const skyGeo = new THREE.BufferGeometry();
  skyGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  skyGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const skyMesh = buildSkyCompositeMesh(skyGeo, placeholderHdr, uSkySize, uSkyGain);

  let disposed = false;
  let initialized = false;
  let initFailed = false;
  let device: GPUDevice | null = null;

  // GPU resource handles for clean tracking and disposal
  const buffers: GPUBuffer[] = [];
  const textures: GPUTexture[] = [];
  let uniformBuf: GPUBuffer | null = null;
  let extraBuf: GPUBuffer | null = null;
  let linWrapSampler: GPUSampler | null = null;
  let linClampSampler: GPUSampler | null = null;
  let skyViewSampler: GPUSampler | null = null;

  let shapeTex: GPUTexture | null = null;
  let detailTex: GPUTexture | null = null;
  let weatherTex: GPUTexture | null = null;
  let fluidTex: [GPUTexture, GPUTexture] | null = null;
  let transTex: GPUTexture | null = null;
  let multiTex: GPUTexture | null = null;
  let skyViewGpuTex: GPUTexture | null = null;
  let bsmRawTex: GPUTexture | null = null;
  let bsmGpuTex: GPUTexture | null = null;

  let currTex: GPUTexture | null = null;
  let historyTex: [GPUTexture, GPUTexture] | null = null;
  let currView: GPUTextureView | null = null;
  let historyViews: [GPUTextureView, GPUTextureView] | null = null;

  let fluidAdvectPipe: GPUComputePipeline | null = null;
  let fluidAdvectBgs: GPUBindGroup[] = [];
  let transPipe: GPUComputePipeline | null = null;
  let transBg: GPUBindGroup | null = null;
  let multiPipe: GPUComputePipeline | null = null;
  let multiBg: GPUBindGroup | null = null;
  let skyLutPipe: GPUComputePipeline | null = null;
  let skyLutBg: GPUBindGroup | null = null;
  let bsmPipe: GPUComputePipeline | null = null;
  let bsmBgs: GPUBindGroup[] = [];
  let bsmFilterPipe: GPUComputePipeline | null = null;
  let bsmFilterBg: GPUBindGroup | null = null;
  let rayPipe: GPURenderPipeline | null = null;
  let rayBgs: GPUBindGroup[] = [];
  let rayBgl: GPUBindGroupLayout | null = null;
  let taaPipe: GPURenderPipeline | null = null;
  let taaBgl: GPUBindGroupLayout | null = null;
  let taaBgs: [GPUBindGroup, GPUBindGroup] | null = null;

  let bsmExternal: THREE.ExternalTexture | null = null;
  let skyExternal: THREE.ExternalTexture | null = null;
  let transExternal: THREE.ExternalTexture | null = null;
  const histExternal: [THREE.ExternalTexture | null, THREE.ExternalTexture | null] = [null, null];
  const reflHistExternal: [THREE.ExternalTexture | null, THREE.ExternalTexture | null] = [null, null];
  let activeReflHdrTex: THREE.Texture = placeholderReflHdr;
  let reflActive = false;
  let lastCoverage = 0.5;
  let lastWindOffX = 0;
  let lastWindOffZ = 0;
  let curBasis = {
    forward: [0, 0, -1] as [number, number, number],
    right: [1, 0, 0] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    tanHalfFov: 0.65,
    aspect: 1.77,
  };

  const bsmOutTex = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  const skyViewOutTex = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  const transOutTex = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);

  let fullW = 0;
  let fullH = 0;
  let halfW = 0;
  let halfH = 0;
  let frameIndex = 0;
  let pingIdx = 0;
  let fluidReadIdx = 0;
  let fluidSliceStart = 0;
  let lutBaked = false;
  let lastMediumKey = "";
  let prevBasis = { forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], tanHalfFov: 0.65, aspect: 1.77 };

  const uniF32 = new Float32Array(64);
  const extraF32 = new Float32Array(80);
  const qualitySteps = opts.qualitySteps ?? 96;

  const ensureGpuInit = (dev: GPUDevice) => {
    if (initialized || initFailed || disposed) return;
    initialized = true;
    device = dev;

    try {
      const shapeMod = dev.createShaderModule({ code: BAKE_NOISE_3D_WGSL });
      const weatherMod = dev.createShaderModule({ code: domes ? BAKE_DOMES_2D_WGSL : BAKE_WEATHER_2D_WGSL });
      const atmosMod = dev.createShaderModule({ code: ATMOS_LUT_WGSL });
      const fluidMod = dev.createShaderModule({ code: FLUID_PLUME_3D_WGSL });
      const bsmMod = dev.createShaderModule({ code: domes ? DOMES_SHADOW_MAP_WGSL : BEER_SHADOW_MAP_WGSL });
      const bsmFilterMod = dev.createShaderModule({ code: FILTER_BEER_SHADOW_WGSL });
      const rayMod = dev.createShaderModule({ code: domes ? DOMES_RAYMARCH_WGSL : CLOUD_RAYMARCH_WGSL });
      const taaMod = dev.createShaderModule({ code: TEMPORAL_RESOLVE_WGSL });

      uniformBuf = dev.createBuffer({ label: "esky-uni", size: 256, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
      extraBuf = dev.createBuffer({ label: "esky-extra", size: 320, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
      buffers.push(uniformBuf, extraBuf);

      linWrapSampler = dev.createSampler({ addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat", magFilter: "linear", minFilter: "linear" });
      linClampSampler = dev.createSampler({ addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge", magFilter: "linear", minFilter: "linear" });
      skyViewSampler = dev.createSampler({ addressModeU: "repeat", addressModeV: "clamp-to-edge", magFilter: "linear", minFilter: "linear" });

      shapeTex = dev.createTexture({ label: "esky-shape", size: [128, 128, 128], dimension: "3d", format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      detailTex = dev.createTexture({ label: "esky-detail", size: [64, 64, 64], dimension: "3d", format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      // (A hill of 0.25 is a whole cloud: in 256 steps its flanks would be terraces.)
      const weatherFormat = domes ? "rgba16float" : "rgba8unorm";
      weatherTex = dev.createTexture({ label: "esky-weather", size: [512, 512], format: weatherFormat, usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING | (domes ? GPU_TEX.COPY_DST : 0) });
      fluidTex = [
        dev.createTexture({ label: "esky-fluid-0", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
        dev.createTexture({ label: "esky-fluid-1", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
      ];
      transTex = dev.createTexture({ label: "esky-trans", size: [256, 64], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      multiTex = dev.createTexture({ label: "esky-multi", size: [32, 32], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      skyViewGpuTex = dev.createTexture({ label: "esky-skyview", size: [192, 108], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      bsmRawTex = dev.createTexture({ label: "esky-bsm-raw", size: [512, 512], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      bsmGpuTex = dev.createTexture({ label: "esky-bsm", size: [512, 512], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      textures.push(shapeTex, detailTex, weatherTex, fluidTex[0], fluidTex[1], transTex, multiTex, skyViewGpuTex, bsmRawTex, bsmGpuTex);

      const shapeView = shapeTex.createView({ dimension: "3d" });
      const detailView = detailTex.createView({ dimension: "3d" });
      const weatherView = weatherTex.createView();
      const fluidViews = [fluidTex[0].createView({ dimension: "3d" }), fluidTex[1].createView({ dimension: "3d" })];
      const transView = transTex.createView();
      const multiView = multiTex.createView();
      const skyVView = skyViewGpuTex.createView();
      const bsmRawView = bsmRawTex.createView();
      const bsmView = bsmGpuTex.createView();

      bsmExternal = new THREE.ExternalTexture(bsmGpuTex);
      skyExternal = new THREE.ExternalTexture(skyViewGpuTex);
      skyExternal.wrapS = THREE.RepeatWrapping;
      skyExternal.wrapT = THREE.ClampToEdgeWrapping;
      skyExternal.minFilter = THREE.LinearFilter;
      skyExternal.magFilter = THREE.LinearFilter;
      skyExternal.generateMipmaps = false;
      transExternal = new THREE.ExternalTexture(transTex);
      transExternal.wrapS = THREE.ClampToEdgeWrapping;
      transExternal.wrapT = THREE.ClampToEdgeWrapping;
      transExternal.minFilter = THREE.LinearFilter;
      transExternal.magFilter = THREE.LinearFilter;
      transExternal.generateMipmaps = false;

      // One-shot startup bake (3D shape/detail + 2D weather + initial fluid plumes)
      const bakeBgl = dev.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "3d" } }],
      });
      const shapePipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeShape3D" } });
      const detailPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeDetail3D" } });

      const wBgl = dev.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: weatherFormat, viewDimension: "2d" } }],
      });
      const wPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [wBgl] }), compute: { module: weatherMod, entryPoint: domes ? "bakeDomes2D" : "bakeWeather2D" } });

      const fInitBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } },
        ],
      });
      const fInitPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fInitBgl] }), compute: { module: fluidMod, entryPoint: "initFluid3D" } });

      const enc = dev.createCommandEncoder({ label: "esky-init" });
      for (const [pipe, view, wg] of [
        [shapePipe, shapeView, 32],
        [detailPipe, detailView, 16],
      ] as const) {
        const bg = dev.createBindGroup({ layout: bakeBgl, entries: [{ binding: 0, resource: view }] });
        const p = enc.beginComputePass();
        p.setPipeline(pipe);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(wg, wg, wg);
        p.end();
      }
      {
        const bg = dev.createBindGroup({ layout: wBgl, entries: [{ binding: 0, resource: weatherView }] });
        const p = enc.beginComputePass();
        p.setPipeline(wPipe);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(64, 64, 1);
        p.end();
      }
      if (domes) {
        // (Once. After 50 turns nothing moves any more.)
        const filled = [0, 1].map((i) => dev.createTexture({ label: `esky-weather-filled-${i}`, size: [512, 512], format: weatherFormat, usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_SRC }));
        textures.push(...filled);
        const views = filled.map((t) => t.createView());
        {
          const module = dev.createShaderModule({ code: ROUND_DOMES_2D_WGSL }), [lower, widen, cap] = ["lower", "widen", "cap"].map((entryPoint) => dev.createComputePipeline({ layout: "auto", compute: { module, entryPoint } }));
          const p = enc.beginComputePass(), turns = 7;
          for (let turn = 0; turn < turns * 2; turn++) {
            const pipe = turn < turns ? lower : widen;
            p.setPipeline(pipe);
            p.setBindGroup(0, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: views[turn % 2] }, { binding: 1, resource: turn ? views[1 - (turn % 2)] : weatherView }] }));
            p.dispatchWorkgroups(64, 64, 1);
          }
          p.setPipeline(cap);
          p.setBindGroup(0, dev.createBindGroup({ layout: cap.getBindGroupLayout(0), entries: [{ binding: 0, resource: views[0] }, { binding: 1, resource: views[1] }, { binding: 2, resource: weatherView }] }));
          p.dispatchWorkgroups(64, 64, 1);
          p.end();
          enc.copyTextureToTexture({ texture: filled[0] }, { texture: weatherTex }, [512, 512]);
        }
        const module = dev.createShaderModule({ code: FILL_DOMES_2D_WGSL });
        const raise = dev.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "raise" } }), settle = dev.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "settle" } });
        const up = dev.createBindGroup({ layout: raise.getBindGroupLayout(0), entries: [{ binding: 0, resource: views[0] }, { binding: 1, resource: weatherView }] });
        const down = [0, 1].map((i) => dev.createBindGroup({ layout: settle.getBindGroupLayout(0), entries: [{ binding: 0, resource: views[1 - i] }, { binding: 1, resource: weatherView }, { binding: 2, resource: views[i] }] }));
        const p = enc.beginComputePass();
        p.setPipeline(raise);
        p.setBindGroup(0, up);
        p.dispatchWorkgroups(64, 64, 1);
        p.setPipeline(settle);
        for (let turn = 0; turn < 50; turn++) { p.setBindGroup(0, down[turn % 2]); p.dispatchWorkgroups(64, 64, 1); }
        p.end();
        enc.copyTextureToTexture({ texture: filled[0] }, { texture: weatherTex }, [512, 512]);
      }
      for (let i = 0; i < 2; i++) {
        const bg = dev.createBindGroup({
          layout: fInitBgl,
          entries: [
            { binding: 3, resource: shapeView },
            { binding: 4, resource: linWrapSampler },
            { binding: 5, resource: fluidViews[i] },
          ],
        });
        const p = enc.beginComputePass();
        p.setPipeline(fInitPipe);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(16, 16, 16);
        p.end();
      }
      dev.queue.submit([enc.finish()]);

      // Dynamic pipelines
      const fAdvBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } },
        ],
      });
      fluidAdvectPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fAdvBgl] }), compute: { module: fluidMod, entryPoint: "advectPlumes3D" } });
      fluidAdvectBgs = [0, 1].map((ri) =>
        dev.createBindGroup({
          layout: fAdvBgl,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf! } },
            { binding: 1, resource: { buffer: extraBuf! } },
            { binding: 2, resource: fluidViews[ri] },
            { binding: 3, resource: shapeView },
            { binding: 4, resource: linWrapSampler! },
            { binding: 5, resource: fluidViews[1 - ri] },
          ],
        }),
      );

      const tBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      transPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [tBgl] }), compute: { module: atmosMod, entryPoint: "bakeTransmittanceLUT" } });
      transBg = dev.createBindGroup({ layout: tBgl, entries: [{ binding: 1, resource: { buffer: extraBuf } }, { binding: 5, resource: transView }] });

      const mBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      multiPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [mBgl] }), compute: { module: atmosMod, entryPoint: "bakeMultiScatteringLUT" } });
      multiBg = dev.createBindGroup({
        layout: mBgl,
        entries: [
          { binding: 1, resource: { buffer: extraBuf } },
          { binding: 2, resource: linClampSampler },
          { binding: 3, resource: transView },
          { binding: 5, resource: multiView },
        ],
      });

      const sBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      skyLutPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [sBgl] }), compute: { module: atmosMod, entryPoint: "bakeSkyViewLUT" } });
      skyLutBg = dev.createBindGroup({
        layout: sBgl,
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: extraBuf } },
          { binding: 2, resource: linClampSampler },
          { binding: 3, resource: transView },
          { binding: 4, resource: multiView },
          { binding: 5, resource: skyVView },
        ],
      });

      const bsmBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 6, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      bsmPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bsmBgl] }), compute: { module: bsmMod, entryPoint: "bakeBeerShadowMap" } });
      bsmBgs = [0, 1].map((ri) =>
        dev.createBindGroup({
          layout: bsmBgl,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf! } },
            { binding: 1, resource: { buffer: extraBuf! } },
            { binding: 2, resource: shapeView },
            { binding: 3, resource: fluidViews[ri] },
            { binding: 4, resource: weatherView },
            { binding: 5, resource: linWrapSampler! },
            { binding: 6, resource: bsmRawView },
          ],
        }),
      );

      const bfBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      bsmFilterPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bfBgl] }), compute: { module: bsmFilterMod, entryPoint: "filterBeerShadowMap" } });
      bsmFilterBg = dev.createBindGroup({ layout: bfBgl, entries: [{ binding: 0, resource: bsmRawView }, { binding: 1, resource: bsmView }] });

      rayBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 3, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 5, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 6, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 7, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 8, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 9, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 10, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 11, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
        ],
      });
      rayPipe = dev.createRenderPipeline({
        layout: dev.createPipelineLayout({ bindGroupLayouts: [rayBgl] }),
        vertex: { module: rayMod, entryPoint: "vsMain" },
        fragment: { module: rayMod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }] },
        primitive: { topology: "triangle-list" },
      });
      rayBgs = [0, 1].map((ri) =>
        dev.createBindGroup({
          layout: rayBgl!,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf! } },
            { binding: 1, resource: { buffer: extraBuf! } },
            { binding: 2, resource: shapeView },
            { binding: 3, resource: detailView },
            { binding: 4, resource: fluidViews[ri] },
            { binding: 5, resource: weatherView },
            { binding: 6, resource: transView },
            { binding: 7, resource: skyVView },
            { binding: 8, resource: bsmView },
            { binding: 9, resource: linWrapSampler! },
            { binding: 10, resource: linClampSampler! },
            { binding: 11, resource: skyViewSampler! },
          ],
        }),
      );

      taaBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 3, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 4, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
        ],
      });
      taaPipe = dev.createRenderPipeline({
        layout: dev.createPipelineLayout({ bindGroupLayouts: [taaBgl] }),
        vertex: { module: taaMod, entryPoint: "vsMain" },
        fragment: { module: taaMod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }] },
        primitive: { topology: "triangle-list" },
      });
    } catch {
      initFailed = true;
    }
  };

  const ensureRenderTargets = (w: number, h: number) => {
    if (!device || !taaBgl || !linClampSampler) return;
    if (currTex && fullW === w && fullH === h) return;

    const killTex = (t: GPUTexture | null) => {
      if (!t) return;
      const idx = textures.indexOf(t);
      if (idx >= 0) textures.splice(idx, 1);
      t.destroy();
    };
    killTex(currTex);
    if (historyTex) {
      killTex(historyTex[0]);
      killTex(historyTex[1]);
    }
    histExternal[0]?.dispose();
    histExternal[1]?.dispose();
    histExternal[0] = null;
    histExternal[1] = null;
    reflHistExternal[0]?.dispose();
    reflHistExternal[1]?.dispose();
    reflHistExternal[0] = null;
    reflHistExternal[1] = null;
    activeReflHdrTex = placeholderReflHdr;
    reflActive = false;

    fullW = Math.max(320, Math.round(w));
    fullH = Math.max(200, Math.round(h));
    halfW = Math.max(160, Math.ceil(fullW / 2));
    halfH = Math.max(100, Math.ceil(fullH / 2));

    currTex = device.createTexture({ label: "esky-curr", size: [halfW, halfH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    historyTex = [
      device.createTexture({ label: "esky-hist-0", size: [fullW, fullH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }),
      device.createTexture({ label: "esky-hist-1", size: [fullW, fullH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }),
    ];
    textures.push(currTex, historyTex[0], historyTex[1]);
    currView = currTex.createView();
    historyViews = [historyTex[0].createView(), historyTex[1].createView()];
    histExternal[0] = new THREE.ExternalTexture(historyTex[0]);
    histExternal[1] = new THREE.ExternalTexture(historyTex[1]);
    reflHistExternal[0] = new THREE.ExternalTexture(historyTex[0]);
    reflHistExternal[1] = new THREE.ExternalTexture(historyTex[1]);
    for (const ext of reflHistExternal) {
      if (!ext) continue;
      ext.wrapS = THREE.ClampToEdgeWrapping;
      ext.wrapT = THREE.ClampToEdgeWrapping;
      ext.minFilter = THREE.LinearFilter;
      ext.magFilter = THREE.LinearFilter;
      ext.generateMipmaps = false;
    }

    taaBgs = [
      device.createBindGroup({
        layout: taaBgl,
        entries: [
          { binding: 0, resource: { buffer: uniformBuf! } },
          { binding: 1, resource: { buffer: extraBuf! } },
          { binding: 2, resource: currView },
          { binding: 3, resource: historyViews[1] },
          { binding: 4, resource: linClampSampler },
        ],
      }),
      device.createBindGroup({
        layout: taaBgl,
        entries: [
          { binding: 0, resource: { buffer: uniformBuf! } },
          { binding: 1, resource: { buffer: extraBuf! } },
          { binding: 2, resource: currView },
          { binding: 3, resource: historyViews[0] },
          { binding: 4, resource: linClampSampler },
        ],
      }),
    ];
    frameIndex = 0;
  };

  return {
    skyMesh,
    get beerShadowTex() {
      return (bsmExternal as unknown as THREE.Texture) ?? bsmOutTex;
    },
    get skyViewTex() {
      return (skyExternal as unknown as THREE.Texture) ?? skyViewOutTex;
    },
    get transLutTex() {
      return (transExternal as unknown as THREE.Texture) ?? transOutTex;
    },
    getSunDirection(presetId = "daylight-summer") {
      const p = SKY_PRESETS[presetId];
      return computeSunDirection(p.sunElevationDeg, p.sunAzimuthDeg);
    },
    getBeerShadowBasis(presetId = "daylight-summer") {
      const p = SKY_PRESETS[presetId];
      return computeBeerShadowBasis(computeSunDirection(p.sunElevationDeg, p.sunAzimuthDeg));
    },
    getReflectionState() {
      return {
        hdrTex: activeReflHdrTex,
        active: reflActive,
        forward: curBasis.forward,
        right: curBasis.right,
        up: curBasis.up,
        tanHalfFov: curBasis.tanHalfFov,
        aspect: curBasis.aspect,
        coverage: lastCoverage,
        windOffsetXZ: [lastWindOffX, lastWindOffZ],
      };
    },
    update(renderer, camera, env) {
      if (disposed) return;
      const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device ?? null;
      if (!dev) return;
      ensureGpuInit(dev);
      if (initFailed || !device || !uniformBuf || !extraBuf) return;

      renderer.getDrawingBufferSize(_drawSize);
      const share = env.pictureHeight && _drawSize.y ? env.pictureHeight / _drawSize.y : 1;
      const dw = Math.max(320, Math.round((_drawSize.x || 1280) * share));
      const dh = Math.max(200, Math.round((_drawSize.y || 720) * share));
      ensureRenderTargets(dw, dh);
      if (!currView || !historyViews || !taaBgs) return;

      const preset = env.preset ?? SKY_PRESETS[env.presetId ?? "daylight-summer"];
      const form = CLOUD_FORMATIONS[env.formationId ?? "fair-cumulus"];
      const sunDir = env.sunDir ?? computeSunDirection(preset.sunElevationDeg, preset.sunAzimuthDeg);
      const bsmBasis = computeBeerShadowBasis(sunDir);

      camera.updateMatrixWorld();
      const me = camera.matrixWorld.elements;
      _right.set(me[0], me[1], me[2]).normalize();
      _up.set(me[4], me[5], me[6]).normalize();
      _fwd.set(-me[8], -me[9], -me[10]).normalize();
      const tanHalfFov = Math.tan(((camera.fov * 0.5) * Math.PI) / 180);
      const aspect = camera.aspect || dw / dh;

      const t = env.timeS;
      const windAng = ((env.windAngleDeg ?? 245) * Math.PI) / 180;
      const windDirX = Math.cos(windAng);
      const windDirZ = Math.sin(windAng);
      const windDist = t * 14;
      const boilPhase = t * (domes ? 0.0045 : 0.038);
      const seed = env.seed ?? 255;

      uniF32[0] = dw;
      uniF32[1] = dh;
      uniF32[2] = t;
      uniF32[3] = frameIndex;
      uniF32[4] = _fwd.x;
      uniF32[5] = _fwd.y;
      uniF32[6] = _fwd.z;
      uniF32[7] = tanHalfFov;
      uniF32[8] = _right.x;
      uniF32[9] = _right.y;
      uniF32[10] = _right.z;
      uniF32[11] = aspect;
      uniF32[12] = _up.x;
      uniF32[13] = _up.y;
      uniF32[14] = _up.z;
      uniF32[15] = frameIndex === 0 ? 1 : 0;

      uniF32[16] = prevBasis.forward[0];
      uniF32[17] = prevBasis.forward[1];
      uniF32[18] = prevBasis.forward[2];
      uniF32[19] = prevBasis.tanHalfFov;
      uniF32[20] = prevBasis.right[0];
      uniF32[21] = prevBasis.right[1];
      uniF32[22] = prevBasis.right[2];
      uniF32[23] = prevBasis.aspect;
      uniF32[24] = prevBasis.up[0];
      uniF32[25] = prevBasis.up[1];
      uniF32[26] = prevBasis.up[2];
      uniF32[27] = 0.86;

      uniF32[28] = sunDir[0];
      uniF32[29] = sunDir[1];
      uniF32[30] = sunDir[2];
      uniF32[31] = preset.sunIntensity;
      uniF32[32] = preset.sunColor[0];
      uniF32[33] = preset.sunColor[1];
      uniF32[34] = preset.sunColor[2];
      uniF32[35] = env.sunDir ? Math.asin(clampRange(sunDir[1], -1, 1)) : (preset.sunElevationDeg * Math.PI) / 180;
      uniF32[36] = preset.skyTint[0];
      uniF32[37] = preset.skyTint[1];
      uniF32[38] = preset.skyTint[2];
      uniF32[39] = preset.ambientLift;
      uniF32[40] = preset.horizonTint[0];
      uniF32[41] = preset.horizonTint[1];
      uniF32[42] = preset.horizonTint[2];
      uniF32[43] = preset.starVisibility;

      uniF32[44] = clampRange(env.coverage ?? form.coverage, 0.05, 0.95);
      uniF32[45] = form.cloudType;
      uniF32[46] = form.densityScale;
      uniF32[47] = form.erosion;
      uniF32[48] = form.anvilSpread;
      uniF32[49] = form.cirrusAmount;
      uniF32[50] = 0;
      uniF32[51] = Math.max(0, env.camWorldY);
      uniF32[52] = windDirX;
      uniF32[53] = windDirZ;
      uniF32[54] = windDist;
      uniF32[55] = boilPhase;
      uniF32[56] = ((seed * 37.13) % 400) - 200;
      uniF32[57] = ((seed * 73.91) % 400) - 200;
      uniF32[58] = preset.brightnessCeiling;
      uniF32[59] = env.steps ?? qualitySteps;
      uniF32[60] = preset.isNight ? 1 : 0;
      uniF32[61] = opts.tidy ?? 0;
      uniF32[62] = 1 - clampRange(env.sunOnClouds ?? 1, 0, 1);
      uniF32[63] = 0.85;

      const [bayerX, bayerY] = getBayerOffset2x2(frameIndex);
      extraF32[0] = dw;
      extraF32[1] = dh;
      extraF32[2] = halfW;
      extraF32[3] = halfH;
      extraF32[4] = bayerX;
      extraF32[5] = bayerY;
      extraF32[6] = frameIndex;
      extraF32[7] = bsmBasis.zOffset;
      extraF32[8] = bsmBasis.right[0];
      extraF32[9] = bsmBasis.right[1];
      extraF32[10] = bsmBasis.right[2];
      extraF32[11] = bsmBasis.halfExtent;
      extraF32[12] = bsmBasis.up[0];
      extraF32[13] = bsmBasis.up[1];
      extraF32[14] = bsmBasis.up[2];
      extraF32[15] = bsmBasis.halfExtentV;
      extraF32[16] = bsmBasis.shadowDir[0];
      extraF32[17] = bsmBasis.shadowDir[1];
      extraF32[18] = bsmBasis.shadowDir[2];
      extraF32[19] = ATMOS_CONSTANTS.CLOUD_MID_M;
      extraF32[20] = fluidSliceStart;
      extraF32[21] = ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME;
      extraF32[22] = 0.04;
      extraF32[23] = 0.85;
      extraF32[24] = preset.groundAlbedo[0];
      extraF32[25] = preset.groundAlbedo[1];
      extraF32[26] = preset.groundAlbedo[2];
      extraF32[27] = preset.ozoneScale;
      extraF32[28] = preset.rayleighScale;
      extraF32[29] = preset.mieScale;
      extraF32[30] = preset.sunIlluminance;
      extraF32[31] = preset.multiScatterFactor;
      extraF32[32] = form.kind;
      extraF32[33] = preset.haloStrength;
      extraF32[34] = form.baseLight;
      extraF32[35] = form.textureStrength;
      extraF32[51] = env.valleyMist ?? 0.5;
      extraF32[55] = Math.max(0, env.camWorldY);
      extraF32[58] = env.camWorldX;
      extraF32[59] = env.camWorldZ;

      device.queue.writeBuffer(uniformBuf, 0, uniF32.buffer);
      device.queue.writeBuffer(extraBuf, 0, extraF32.buffer);

      const enc = device.createCommandEncoder({ label: "esky-frame" });
      const medKey = `${env.preset ? mediumOf(env.preset) : preset.id}:${Math.round(env.camWorldY / 25)}${env.sunDir ? `:${sunDir.map((v) => v.toFixed(3)).join()}` : ""}`;
      const needLutBake = !lutBaked || medKey !== lastMediumKey;
      if (needLutBake) {
        lastMediumKey = medKey;
        lutBaked = true;
        if (transPipe && transBg && multiPipe && multiBg) {
          const tp = enc.beginComputePass();
          tp.setPipeline(transPipe);
          tp.setBindGroup(0, transBg);
          tp.dispatchWorkgroups(32, 8, 1);
          tp.end();

          const mp = enc.beginComputePass();
          mp.setPipeline(multiPipe);
          mp.setBindGroup(0, multiBg);
          mp.dispatchWorkgroups(4, 4, 1);
          mp.end();
        }
        if (skyLutPipe && skyLutBg) {
          const sp = enc.beginComputePass();
          sp.setPipeline(skyLutPipe);
          sp.setBindGroup(0, skyLutBg);
          sp.dispatchWorkgroups(24, 14, 1);
          sp.end();
        }
      }

      // Rolling-slice 64^3 fluid thermal plumes + BSM
      if (fluidAdvectPipe && !domes) {
        const fp = enc.beginComputePass();
        fp.setPipeline(fluidAdvectPipe);
        fp.setBindGroup(0, fluidAdvectBgs[fluidReadIdx]);
        fp.dispatchWorkgroups(16, 16, ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME / 4);
        fp.end();
        fluidSliceStart = (fluidSliceStart + ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME) % ATMOS_CONSTANTS.FLUID_GRID_SIZE;
        if (fluidSliceStart === 0) fluidReadIdx = 1 - fluidReadIdx;
      }

      if ((needLutBake || (frameIndex & 15) === 0) && bsmPipe && bsmFilterPipe && bsmFilterBg) {
        const bp = enc.beginComputePass();
        bp.setPipeline(bsmPipe);
        bp.setBindGroup(0, bsmBgs[fluidReadIdx]);
        bp.dispatchWorkgroups(64, 64, 1);
        bp.end();

        const bfp = enc.beginComputePass();
        bfp.setPipeline(bsmFilterPipe);
        bfp.setBindGroup(0, bsmFilterBg);
        bfp.dispatchWorkgroups(64, 64, 1);
        bfp.end();
      }

      if (rayPipe) {
        const rp = enc.beginRenderPass({
          colorAttachments: [{ view: currView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
        });
        rp.setPipeline(rayPipe);
        rp.setBindGroup(0, rayBgs[fluidReadIdx]);
        rp.draw(3);
        rp.end();
      }

      const writeIdx = pingIdx;
      if (taaPipe) {
        const tp = enc.beginRenderPass({
          colorAttachments: [{ view: historyViews[writeIdx], loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
        });
        tp.setPipeline(taaPipe);
        tp.setBindGroup(0, taaBgs[writeIdx]);
        tp.draw(3);
        tp.end();
      }

      device.queue.submit([enc.finish()]);

      uSkySize.value.set(dw, dh);
      const extHist = histExternal[writeIdx];
      if (extHist && skyMesh.userData.texNode) {
        (skyMesh.userData.texNode as THREE.TextureNode).value = extHist;
      }
      const extRefl = reflHistExternal[writeIdx];
      activeReflHdrTex = (extRefl as unknown as THREE.Texture) ?? placeholderReflHdr;
      reflActive = Boolean(extRefl);
      curBasis = {
        forward: [_fwd.x, _fwd.y, _fwd.z],
        right: [_right.x, _right.y, _right.z],
        up: [_up.x, _up.y, _up.z],
        tanHalfFov,
        aspect,
      };
      lastCoverage = uniF32[44];
      lastWindOffX = windDirX * windDist + uniF32[56] * 55;
      lastWindOffZ = windDirZ * windDist + uniF32[57] * 55;

      pingIdx = 1 - writeIdx;
      frameIndex++;
      prevBasis = {
        forward: [_fwd.x, _fwd.y, _fwd.z],
        right: [_right.x, _right.y, _right.z],
        up: [_up.x, _up.y, _up.z],
        tanHalfFov,
        aspect,
      };
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: buffers.length, textures: textures.length };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const b of buffers) b.destroy();
      for (const t of textures) t.destroy();
      buffers.length = 0;
      textures.length = 0;
      bsmExternal?.dispose();
      skyExternal?.dispose();
      transExternal?.dispose();
      histExternal[0]?.dispose();
      histExternal[1]?.dispose();
      reflHistExternal[0]?.dispose();
      reflHistExternal[1]?.dispose();
      bsmExternal = null;
      skyExternal = null;
      transExternal = null;
      histExternal[0] = null;
      histExternal[1] = null;
      reflHistExternal[0] = null;
      reflHistExternal[1] = null;
      activeReflHdrTex = placeholderReflHdr;
      reflActive = false;
      skyGeo.dispose();
      (skyMesh.material as THREE.Material).dispose();
      placeholderHdr.dispose();
      placeholderBsm.dispose();
      placeholderReflHdr.dispose();
      bsmOutTex.dispose();
      skyViewOutTex.dispose();
      transOutTex.dispose();
    },
  };
}

function buildSkyCompositeMesh(
  geo: THREE.BufferGeometry,
  initialTex: THREE.Texture,
  uSkySize: THREE.UniformNode<"vec2", THREE.Vector2>,
  uSkyGain: THREE.UniformNode<"float", number>,
): THREE.Mesh {
  const texNode = texture(initialTex);
  const px = ivec2(clamp(floor(screenUV.mul(uSkySize)), vec2(0, 0), uSkySize.sub(1)));
  const hdr = textureLoad(texNode as unknown as THREE.Texture, px, int(0));
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.DoubleSide;
  mat.depthTest = false;
  mat.depthWrite = false;
  mat.toneMapped = true;
  mat.vertexNode = vec4(positionLocal.xy, 0.0, 1.0);
  // Subtle zenith/horizon floor guarantees valid blue gradient even before first GPU external texture frame arrives
  mat.colorNode = add(mul(hdr.rgb, uSkyGain), vec4(0.03, 0.06, 0.12, 0).rgb);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "endless-volumetric-sky";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.userData.texNode = texNode;
  return mesh;
}
