// Unified culling, LOD, and distant-view controls across trees, grass, flora, and rocks.

import {
  DEFAULT_DISTANCE,
  DEFAULT_TRANSITIONS,
  type GrassDistance,
  type GrassTransitions,
  resolveDistance,
  resolveTransitions,
} from "webgpu-grass";
import {
  DEFAULT_DETAIL,
  FAR_MODES,
  OCCLUSION_MODES,
  type TreeDetail,
  WIND_MODES,
  checkDetail,
} from "webgpu-trees";
import { DEFAULT_FLORA_DETAIL, type FloraDetail, resolveFloraDetail } from "webgpu-flora";
import { DEFAULT_ROCK_DETAIL, type RockDetail, resolveRockDetail } from "webgpu-rocks";

export const BIOME_QUALITY_PRESETS = ["ultra", "balanced", "fast"] as const;
export type BiomeQualityPreset = (typeof BIOME_QUALITY_PRESETS)[number];

export const TONE_MAP_MODES = ["neutral", "agx", "aces", "none"] as const;
export type ToneMapMode = (typeof TONE_MAP_MODES)[number];

export interface BiomePostDetail {
  enabled: boolean;
  toneMapping: ToneMapMode;
  autoExposure: boolean;
  ao: boolean;
  aoStrength: number;
  contactShadows: boolean;
  bloom: number;
  godRays: number;
  planarReflections: boolean;
  nearShadows: boolean;
  horizon: boolean;
  particles: number;
}

export interface BiomeGrassDetail {
  amount: number;
  tufts: boolean;
  fineLeaves: boolean;
  leafShadows: boolean;
  distance: GrassDistance;
  transitions: GrassTransitions;
}

export interface BiomeDetail {
  preset: BiomeQualityPreset | "custom";
  trees: TreeDetail;
  grass: BiomeGrassDetail;
  flora: FloraDetail;
  rocks: RockDetail;
  post: BiomePostDetail;
}

export interface BiomeDetailPatch {
  preset?: BiomeQualityPreset | "custom";
  trees?: Partial<TreeDetail>;
  grass?: Partial<Omit<BiomeGrassDetail, "distance" | "transitions">> & {
    distance?: boolean | Partial<GrassDistance>;
    transitions?: Partial<GrassTransitions>;
  };
  flora?: Partial<FloraDetail>;
  rocks?: Partial<RockDetail>;
  post?: Partial<BiomePostDetail>;
}

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return n < min ? min : n > max ? max : n;
}

/** Canonical preset defaults for `ultra`, `balanced`, and `fast` LOD, culling & post tiers. */
export function biomeDetailForPreset(preset: BiomeQualityPreset): BiomeDetail {
  if (preset === "ultra") {
    return {
      preset: "ultra",
      trees: {
        ...DEFAULT_DETAIL,
        nearPx: 220,
        farPx: 56,
        impostorPx: 24,
        band: 0.24,
        range: 3600,
        farMode: "hybrid",
        occlusion: "depth",
        stochasticBark: true,
      },
      grass: {
        amount: 1,
        tufts: true,
        fineLeaves: true,
        leafShadows: false,
        distance: { ...DEFAULT_DISTANCE },
        transitions: { ...DEFAULT_TRANSITIONS, reachScale: 1.05 },
      },
      flora: { rangeScale: 1.35, densityScale: 1, frustumCull: true, minScreenPx: 0.45, lodDistance: 32 },
      rocks: { rangeScale: 1.3, densityScale: 1, frustumCull: true, minScreenPx: 0.5, depthPrepass: true, lodDistance: 85 },
      post: {
        enabled: true,
        toneMapping: "neutral",
        autoExposure: true,
        ao: true,
        aoStrength: 0.95,
        contactShadows: true,
        bloom: 0.18,
        godRays: 0.5,
        planarReflections: true,
        nearShadows: true,
        horizon: true,
        particles: 0.32,
      },
    };
  }
  if (preset === "fast") {
    return {
      preset: "fast",
      trees: {
        ...DEFAULT_DETAIL,
        nearPx: 340,
        farPx: 105,
        impostorPx: 52,
        band: 0.16,
        range: 2000,
        farMode: "splat",
        occlusion: "canopy",
        stochasticBark: false,
        windMode: "sway",
        footDetailDist: 0,
      },
      grass: {
        amount: 0.55,
        tufts: true,
        fineLeaves: true,
        leafShadows: false,
        distance: { ...DEFAULT_DISTANCE, horizonLod: false, hexGround: false, windSheen: false },
        transitions: { ...DEFAULT_TRANSITIONS, reachScale: 0.72, heightThinFrom: 2.0, heightThinLeast: 0.2 },
      },
      flora: { rangeScale: 0.62, densityScale: 0.6, frustumCull: true, minScreenPx: 1.6, lodDistance: 14 },
      rocks: { rangeScale: 0.7, densityScale: 0.75, frustumCull: true, minScreenPx: 1.8, depthPrepass: false, lodDistance: 34 },
      post: {
        enabled: false,
        toneMapping: "neutral",
        autoExposure: false,
        ao: false,
        aoStrength: 0,
        contactShadows: false,
        bloom: 0,
        godRays: 0,
        planarReflections: false,
        nearShadows: false,
        horizon: true,
        particles: 0,
      },
    };
  }
  return {
    preset: "balanced",
    trees: {
      ...DEFAULT_DETAIL,
      nearPx: 255,
      farPx: 78,
      impostorPx: 36,
      band: 0.2,
      occlusion: "depth",
    },
    grass: {
      amount: 1,
      tufts: true,
      fineLeaves: true,
      leafShadows: false,
      distance: { ...DEFAULT_DISTANCE },
      transitions: {
        ...DEFAULT_TRANSITIONS,
        reachScale: 0.88,
        heightThinFrom: 3.2,
        heightThinLeast: 0.22,
      },
    },
    flora: { ...DEFAULT_FLORA_DETAIL },
    rocks: { ...DEFAULT_ROCK_DETAIL },
    post: {
      enabled: true,
      toneMapping: "neutral",
      autoExposure: true,
      ao: true,
      aoStrength: 0.82,
      contactShadows: true,
      bloom: 0.15,
      godRays: 0.4,
      planarReflections: true,
      nearShadows: true,
      horizon: true,
      particles: 0.22,
    },
  };
}

function resolveTreeDetail(base: TreeDetail, patch?: Partial<TreeDetail>): TreeDetail {
  const merged: TreeDetail = {
    nearPx: clampNum(patch?.nearPx, base.nearPx, 20, 800),
    farPx: clampNum(patch?.farPx, base.farPx, 8, 400),
    impostorPx: clampNum(patch?.impostorPx, base.impostorPx, 4, 300),
    band: clampNum(patch?.band, base.band, 0, 1),
    range: clampNum(patch?.range, base.range, 100, 10000),
    farMode: patch?.farMode && FAR_MODES.includes(patch.farMode) ? patch.farMode : base.farMode,
    occlusion: patch?.occlusion && OCCLUSION_MODES.includes(patch.occlusion) ? patch.occlusion : base.occlusion,
    stochasticBark: patch?.stochasticBark !== undefined ? Boolean(patch.stochasticBark) : base.stochasticBark,
    windMode: patch?.windMode && WIND_MODES.includes(patch.windMode) ? patch.windMode : base.windMode,
    footDetailDist: clampNum(patch?.footDetailDist, base.footDetailDist, 0, 500),
  };
  merged.farPx = Math.min(merged.farPx, Math.max(8, merged.nearPx - 4));
  merged.impostorPx = Math.min(merged.impostorPx, Math.max(4, Math.floor(merged.farPx * 0.8)));
  if (checkDetail(merged).length > 0) return { ...base };
  return merged;
}

export function resolvePostDetail(
  base: BiomePostDetail = biomeDetailForPreset("balanced").post,
  patch?: Partial<BiomePostDetail>,
): BiomePostDetail {
  return {
    enabled: patch?.enabled !== undefined ? Boolean(patch.enabled) : Boolean(base.enabled),
    toneMapping: patch?.toneMapping && TONE_MAP_MODES.includes(patch.toneMapping) ? patch.toneMapping : base.toneMapping,
    autoExposure: patch?.autoExposure !== undefined ? Boolean(patch.autoExposure) : Boolean(base.autoExposure),
    ao: patch?.ao !== undefined ? Boolean(patch.ao) : Boolean(base.ao),
    aoStrength: clampNum(patch?.aoStrength, base.aoStrength, 0, 1.5),
    contactShadows: patch?.contactShadows !== undefined ? Boolean(patch.contactShadows) : Boolean(base.contactShadows),
    bloom: clampNum(patch?.bloom, base.bloom, 0, 0.8),
    godRays: clampNum(patch?.godRays, base.godRays, 0, 1.2),
    planarReflections: patch?.planarReflections !== undefined ? Boolean(patch.planarReflections) : Boolean(base.planarReflections),
    nearShadows: patch?.nearShadows !== undefined ? Boolean(patch.nearShadows) : Boolean(base.nearShadows),
    horizon: patch?.horizon !== undefined ? Boolean(patch.horizon) : Boolean(base.horizon),
    particles: clampNum(patch?.particles, base.particles, 0, 1),
  };
}

/** Merge and clamp a `BiomeDetail` configuration from a preset name or partial nested overrides. */
export function resolveBiomeDetail(
  base: BiomeDetail = biomeDetailForPreset("balanced"),
  patch?: BiomeQualityPreset | BiomeDetailPatch,
): BiomeDetail {
  if (!patch) {
    return {
      preset: base.preset,
      trees: resolveTreeDetail(base.trees),
      grass: {
        amount: clampNum(base.grass.amount, 1, 0.05, 1),
        tufts: Boolean(base.grass.tufts),
        fineLeaves: Boolean(base.grass.fineLeaves),
        leafShadows: Boolean(base.grass.leafShadows),
        distance: resolveDistance(base.grass.distance),
        transitions: resolveTransitions(base.grass.transitions),
      },
      flora: resolveFloraDetail(base.flora),
      rocks: resolveRockDetail(base.rocks),
      post: resolvePostDetail(base.post),
    };
  }

  if (typeof patch === "string") {
    return biomeDetailForPreset(BIOME_QUALITY_PRESETS.includes(patch) ? patch : "balanced");
  }

  const start =
    patch.preset && patch.preset !== "custom" && BIOME_QUALITY_PRESETS.includes(patch.preset)
      ? biomeDetailForPreset(patch.preset)
      : resolveBiomeDetail(base);

  const hasSubPatch = Boolean(patch.trees || patch.grass || patch.flora || patch.rocks || patch.post);
  const preset: BiomeDetail["preset"] =
    patch.preset && (patch.preset === "custom" || BIOME_QUALITY_PRESETS.includes(patch.preset))
      ? hasSubPatch && patch.preset !== "custom"
        ? "custom"
        : patch.preset
      : hasSubPatch
        ? "custom"
        : start.preset;

  const grassPatch = patch.grass;
  const distArg =
    grassPatch?.distance === undefined
      ? start.grass.distance
      : typeof grassPatch.distance === "boolean"
        ? grassPatch.distance
        : { ...start.grass.distance, ...grassPatch.distance };

  return {
    preset,
    trees: resolveTreeDetail(start.trees, patch.trees),
    grass: {
      amount: clampNum(grassPatch?.amount, start.grass.amount, 0.05, 1),
      tufts: grassPatch?.tufts !== undefined ? Boolean(grassPatch.tufts) : start.grass.tufts,
      fineLeaves: grassPatch?.fineLeaves !== undefined ? Boolean(grassPatch.fineLeaves) : start.grass.fineLeaves,
      leafShadows: grassPatch?.leafShadows !== undefined ? Boolean(grassPatch.leafShadows) : start.grass.leafShadows,
      distance: resolveDistance(distArg),
      transitions: resolveTransitions({ ...start.grass.transitions, ...(grassPatch?.transitions ?? {}) }),
    },
    flora: resolveFloraDetail({ ...start.flora, ...(patch.flora ?? {}) }),
    rocks: resolveRockDetail({ ...start.rocks, ...(patch.rocks ?? {}) }),
    post: resolvePostDetail(start.post, patch.post),
  };
}
