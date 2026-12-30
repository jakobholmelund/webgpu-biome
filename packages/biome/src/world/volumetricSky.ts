// The endless world's sky by its own names: which air and which clouds a place has. The clouds themselves, and the light in the air, are
// webgpu-clouds'.

import type * as THREE from "three/webgpu";
import { type BeerShadowBasis, type SkyAir, type VolumetricSkyPicture, computeBeerShadowBasis, computeSunDirection, createVolumetricSky, mixSkyAir } from "webgpu-clouds";
import { clamp01 } from "./noise.ts";
import { PROVINCES, type ProvinceId } from "./provinces.ts";

export { type BeerShadowBasis, SKY_HDR_GAIN, computeBeerShadowBasis, computeSunDirection, sampleSkyViewLutTsl } from "webgpu-clouds";
export * from "webgpu-clouds/shaders";

export type SkyPresetId =
  | "golden-cumulus"
  | "daylight-summer"
  | "silver-lining"
  | "pastel-dawn"
  | "rose-twilight"
  | "storm-light"
  | "moonlit-night";

/** A sky by name: its air and light (`SkyAir` of webgpu-clouds). The numbers written out here are kept with it, and no shader reads them. */
export interface SkyPresetSpec extends SkyAir {
  id: SkyPresetId;
  label: string;
  sunIntensity: number;
  skyTint: readonly [number, number, number];
  haloStrength: number;
  starVisibility: number;
  brightnessCeiling: number;
}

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
export const mixSkyPresets = (a: SkyPresetSpec, b: SkyPresetSpec, t: number): SkyPresetSpec => mixSkyAir(a, b, t);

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

const clampRange = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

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
  /** The colour of the land under the clouds (linear, 0 to 1), which lights them from below: the preset's `groundAlbedo` where it is left out (`clouds: "domes"`). */
  land?: readonly [number, number, number];
  /** How much of the sun the clouds get, 1 (default) as much as the blue behind them is drawn with (`clouds: "domes"`). */
  cloudLight?: number;
  /** The scene's depth as it was last drawn: hidden clouds are then drawn only now and then (`clouds: "domes"`; see `VolumetricSkyFrame.depth`). */
  depth?: THREE.Texture;
}

export type VolumetricSkyReflectionState = VolumetricSkyPicture;

export interface EndlessVolumetricSky {
  readonly skyMesh: THREE.Mesh;
  /** The clouds seen from the sun, of `clouds: "towers"`. (For the domes, and for any material of your own, ask `transmission`.) */
  readonly beerShadowTex: THREE.Texture;
  readonly skyViewTex: THREE.Texture;
  readonly transLutTex: THREE.Texture;
  getSunDirection(presetId?: SkyPresetId): [number, number, number];
  getBeerShadowBasis(presetId?: SkyPresetId): BeerShadowBasis;
  /** For a material: how much of the sun comes through the clouds to a place (metres, as `camWorldX` and the others tell the eye's), 0 to 1. */
  transmission(position: THREE.Node<"vec3">): THREE.Node<"float">;
  getReflectionState(): VolumetricSkyReflectionState;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, env: VolumetricSkyUpdateEnv): void;
  getGpuResourceCounts(): VolumetricSkyGpuCounts;
  dispose(): void;
}

/** The sky of the endless world: `createVolumetricSky` of webgpu-clouds, asked by the names of a preset and a formation. */
export function createEndlessVolumetricSky(opts: { /** Steps along a ray (default 96). */ qualitySteps?: number; /** Wears away the small lumps between the banks, 0 (default: all of them stay) to 1. */ tidy?: number;
  /** "towers" (default): banks cut out of a slab of noise, tall and quick. "domes": fair-weather clouds with a flat base and a round top, large and small, that change slowly. */ clouds?: "towers" | "domes" } = {}): EndlessVolumetricSky {
  const sky = createVolumetricSky({ form: opts.clouds ?? "towers", steps: opts.qualitySteps ?? 96, tidy: opts.tidy });
  sky.mesh.name = "endless-volumetric-sky";
  const sunOf = (presetId: SkyPresetId = "daylight-summer") => computeSunDirection(SKY_PRESETS[presetId].sunElevationDeg, SKY_PRESETS[presetId].sunAzimuthDeg);
  return {
    skyMesh: sky.mesh,
    get beerShadowTex() { return sky.shadowMap; },
    get skyViewTex() { return sky.skyView; },
    get transLutTex() { return sky.transmittance; },
    getSunDirection: sunOf,
    transmission: (position) => sky.transmission(position),
    getBeerShadowBasis: (presetId) => computeBeerShadowBasis(sunOf(presetId)),
    getReflectionState: () => sky.picture(),
    update(renderer, camera, env) {
      const form = CLOUD_FORMATIONS[env.formationId ?? "fair-cumulus"];
      sky.update(renderer, camera, {
        time: env.timeS, eye: [env.camWorldX, env.camWorldY, env.camWorldZ], sun: env.sunDir, air: env.preset ?? SKY_PRESETS[env.presetId ?? "daylight-summer"],
        coverage: env.coverage ?? form.coverage, density: form.densityScale, tall: form.cloudType, anvil: form.anvilSpread, torn: form.erosion,
        windAngleDeg: env.windAngleDeg, seed: env.seed, sunOnClouds: env.sunOnClouds, steps: env.steps, pictureHeight: env.pictureHeight, land: env.land, cloudLight: env.cloudLight, depth: env.depth,
      });
    },
    getGpuResourceCounts: () => sky.gpuCounts(),
    dispose: () => sky.dispose(),
  };
}
