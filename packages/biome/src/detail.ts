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
  TWIG_TRIMS,
  WIND_MODES,
  checkDetail,
} from "webgpu-trees";
import { DEFAULT_FLORA_DETAIL, type FloraDetail, resolveFloraDetail } from "webgpu-flora";
import { DEFAULT_ROCK_DETAIL, type RockDetail, resolveRockDetail } from "webgpu-rocks";
import { CLUSTER_DEBUG_MODES, type ClusterDebugMode } from "webgpu-clusters";

export interface BiomeClusterDetail {
  enabled: boolean;
  /** Route mid/far-field trees (`R..horizon`) through Pillar 1 Nanite `4x4x4` SGGX voxel assemblies (synced with `trees.farMode = "voxels"`). */
  voxelTrees: boolean;
  /** Midpoint distance (m) for smooth screen-door handoff from near Cambium 3D twigs to far Nanite voxel crowns (`24..260`). */
  voxelHandoffDist: number;
  tau: number;
  shadowErrorTexels: number;
  enableHiZ: boolean;
  swThresholdPx: number;
  forceHwOnly: boolean;
  debugMode: ClusterDebugMode;
  freezeCulling: boolean;
}

export const DEFAULT_CLUSTER_DETAIL: BiomeClusterDetail = {
  enabled: true,
  voxelTrees: false,
  voxelHandoffDist: 122,
  tau: 1.0,
  shadowErrorTexels: 1.5,
  enableHiZ: true,
  swThresholdPx: 32,
  forceHwOnly: false,
  debugMode: "shaded",
  freezeCulling: false,
};

export const CBT_DEBUG_MODES = ["shaded", "cbtWireframe", "cbtEdgePx", "deformationHeatmap"] as const;
export type CbtDebugMode = (typeof CBT_DEBUG_MODES)[number];

export const CBT_QUALITY_TIERS = ["low", "medium", "high", "ultra"] as const;
export type CbtQualityTier = (typeof CBT_QUALITY_TIERS)[number];

export interface BiomeCbtDetail {
  enabled: boolean;
  /** Target longest triangle edge length in screen pixels (`~2.0` ultra, `~3.5` high, `~5.5` medium, `~10.0` low). */
  targetEdgePx: number;
  /** Optional sliding patch span in `grid.cell` units (`64` default, or `128` for wider aerial arenas). */
  patchCells?: number;
  /** Maximum LEB subdivision depth (`6..24`; allocated heap supports up to `24`). */
  maxDepth: number;
  /** Enable conservative previous-frame Hi-Z pruning of occluded CBT triangles. */
  enableHiZ: boolean;
  /** Force Tier-B workgroup shared-memory reduction fallback even on `subgroups` devices. */
  forceTierB: boolean;
  /** Freeze split/merge updates so active LEB tessellation can be inspected from other angles. */
  freezeSubdivision: boolean;
  /** Vertical micro-displacement amplitude multiplier (`0..1.5`). */
  displacementScale: number;
  /** Debug visualization mode (`"shaded" | "cbtWireframe" | "cbtEdgePx" | "deformationHeatmap"`). */
  debugMode: CbtDebugMode;
}

export function cbtDetailForTier(tier: CbtQualityTier): BiomeCbtDetail {
  if (tier === "ultra") {
    return {
      enabled: true,
      targetEdgePx: 2.0,
      maxDepth: 22,
      enableHiZ: true,
      forceTierB: false,
      freezeSubdivision: false,
      displacementScale: 1.0,
      debugMode: "shaded",
    };
  }
  if (tier === "high") {
    return {
      enabled: true,
      targetEdgePx: 3.5,
      maxDepth: 20,
      enableHiZ: true,
      forceTierB: false,
      freezeSubdivision: false,
      displacementScale: 1.0,
      debugMode: "shaded",
    };
  }
  if (tier === "medium") {
    return {
      enabled: true,
      targetEdgePx: 5.5,
      maxDepth: 18,
      enableHiZ: true,
      forceTierB: false,
      freezeSubdivision: false,
      displacementScale: 0.9,
      debugMode: "shaded",
    };
  }
  return {
    enabled: true,
    targetEdgePx: 10.0,
    maxDepth: 14,
    enableHiZ: true,
    forceTierB: false,
    freezeSubdivision: false,
    displacementScale: 0.75,
    debugMode: "shaded",
  };
}

export const DEFAULT_CBT_DETAIL: BiomeCbtDetail = cbtDetailForTier("high");

/** The four levels, dearest first: a card with power to spare, a strong laptop or desktop, a light laptop, a weak one. */
export const BIOME_QUALITY_PRESETS = ["ultra", "high", "medium", "low"] as const;
export type BiomeQualityLevel = (typeof BIOME_QUALITY_PRESETS)[number];
/** What two of them were called while there were three. Both names are still taken, and `preset` then holds the one asked for. */
export const BIOME_PRESET_ALIASES = { balanced: "high", fast: "low" } as const satisfies Readonly<Record<string, BiomeQualityLevel>>;
export type BiomeQualityPreset = BiomeQualityLevel | keyof typeof BIOME_PRESET_ALIASES;

/** The level a preset's name stands for, old names included; undefined for any other word. */
export function biomeQualityLevel(name: unknown): BiomeQualityLevel | undefined {
  if (typeof name !== "string") return undefined;
  if (Object.prototype.hasOwnProperty.call(BIOME_PRESET_ALIASES, name)) return BIOME_PRESET_ALIASES[name as keyof typeof BIOME_PRESET_ALIASES];
  return BIOME_QUALITY_PRESETS.find((level) => level === name);
}

export const TERRAIN_MODES = ["standard", "standard+pom", "cbt"] as const;
export type TerrainMode = (typeof TERRAIN_MODES)[number];

export const ROCK_MODES = ["instanced", "clusters"] as const;
export type RockMode = (typeof ROCK_MODES)[number];

export const SHADOW_MODES = ["baked", "cascade", "vsm"] as const;
export type ShadowMode = (typeof SHADOW_MODES)[number];

export const VSM_DEBUG_MODES = ["shaded", "vsmClipmap", "vsmPages", "vsmCacheHeat", "vsmTransmittance"] as const;
export type VsmDebugMode = (typeof VSM_DEBUG_MODES)[number];

export const VSM_DYNAMIC_MODES = ["static", "refresh", "split"] as const;
export type VsmDynamicMode = (typeof VSM_DYNAMIC_MODES)[number];

export interface BiomeVsmDetail {
  enabled: boolean;
  /** Force Tier-B non-subgroup compute fallback for page marking. */
  forceTierB: boolean;
  /** Freeze virtual shadow page allocation/eviction so page layout & fallback can be inspected while moving. */
  freezePages: boolean;
  /** Enable porous-canopy Beer-Lambert transmittance modulation inside VSM penumbras. */
  canopyTransmittance: boolean;
  /** Max dirty `128x128` virtual shadow pages rendered per frame (`4..192`). */
  maxDirtyPagesPerFrame: number;
  /** Wind-animated foliage mode (`"static" | "refresh" | "split"`). */
  dynamicMode: VsmDynamicMode;
  /** VSM debug visualization mode (`"shaded" | "vsmClipmap" | "vsmPages" | "vsmCacheHeat" | "vsmTransmittance"`). */
  debugMode: VsmDebugMode;
}

export const DEFAULT_VSM_DETAIL: BiomeVsmDetail = {
  enabled: true,
  forceTierB: false,
  freezePages: false,
  canopyTransmittance: true,
  maxDirtyPagesPerFrame: 32,
  dynamicMode: "refresh",
  debugMode: "shaded",
};

export const POST_MODES = ["none", "filmic", "cinematic"] as const;
export type PostMode = (typeof POST_MODES)[number];

export interface BiomePipelineModes {
  terrain: TerrainMode;
  rocks: RockMode;
  shadows: ShadowMode;
  post: PostMode;
}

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
  groundPom: boolean;
  horizon: boolean;
  particles: number;
  taa?: boolean;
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
  modes: BiomePipelineModes;
  trees: TreeDetail;
  grass: BiomeGrassDetail;
  flora: FloraDetail;
  rocks: RockDetail;
  clusters: BiomeClusterDetail;
  cbt: BiomeCbtDetail;
  vsm: BiomeVsmDetail;
  post: BiomePostDetail;
}

export interface BiomeDetailPatch {
  preset?: BiomeQualityPreset | "custom";
  modes?: Partial<BiomePipelineModes>;
  trees?: Partial<TreeDetail>;
  grass?: Partial<Omit<BiomeGrassDetail, "distance" | "transitions">> & {
    distance?: boolean | Partial<GrassDistance>;
    transitions?: Partial<GrassTransitions>;
  };
  flora?: Partial<FloraDetail>;
  rocks?: Partial<RockDetail>;
  clusters?: Partial<BiomeClusterDetail>;
  cbt?: Partial<BiomeCbtDetail>;
  vsm?: Partial<BiomeVsmDetail>;
  post?: Partial<BiomePostDetail>;
}

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return n < min ? min : n > max ? max : n;
}

function equalPlain(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  const ka = Object.keys(oa);
  const kb = Object.keys(ob);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(ob, k) || !equalPlain(oa[k], ob[k])) return false;
  }
  return true;
}

function derivePipelineModes(cbt: BiomeCbtDetail, clusters: BiomeClusterDetail, vsm: BiomeVsmDetail, post: BiomePostDetail): BiomePipelineModes {
  const terrain: TerrainMode = cbt.enabled ? "cbt" : post.groundPom ? "standard+pom" : "standard";
  const rocks: RockMode = clusters.enabled ? "clusters" : "instanced";
  const shadows: ShadowMode = !post.nearShadows ? "baked" : vsm.enabled ? "vsm" : "cascade";
  const hasCinematic =
    post.enabled &&
    (post.ao || post.contactShadows || post.godRays > 0.01 || post.bloom > 0.001 || post.planarReflections);
  const postMode: PostMode = !post.enabled ? "none" : hasCinematic ? "cinematic" : "filmic";
  return { terrain, rocks, shadows, post: postMode };
}

/** Canonical preset defaults for the `ultra`, `high`, `medium` and `low` LOD, culling & post tiers (and `balanced` and `fast`, the old names of `high` and `low`). */
export function biomeDetailForPreset(preset: BiomeQualityPreset): BiomeDetail {
  const level = biomeQualityLevel(preset);
  if (level === "ultra") {
    return {
      preset: "ultra",
      modes: { terrain: "cbt", rocks: "clusters", shadows: "vsm", post: "cinematic" },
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
      clusters: { ...DEFAULT_CLUSTER_DETAIL, enabled: true, tau: 0.75, shadowErrorTexels: 1.0 },
      cbt: cbtDetailForTier("ultra"),
      vsm: { ...DEFAULT_VSM_DETAIL, enabled: true, dynamicMode: "split", maxDirtyPagesPerFrame: 48 },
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
        groundPom: false,
        horizon: true,
        particles: 0.32,
        taa: false,
      },
    };
  }
  if (level === "medium") {
    return {
      preset,
      modes: { terrain: "cbt", rocks: "instanced", shadows: "vsm", post: "filmic" },
      trees: {
        ...DEFAULT_DETAIL,
        nearPx: 330,
        farPx: 92,
        impostorPx: 48,
        band: 0.18,
        range: 2600,
        occlusion: "depth",
        windMode: "sway",
        twigReach: 0.6,
      },
      grass: {
        amount: 0.75,
        tufts: true,
        fineLeaves: true,
        leafShadows: false,
        distance: { ...DEFAULT_DISTANCE },
        transitions: { ...DEFAULT_TRANSITIONS, reachScale: 0.78, tuftShare: 0.6, heightThinFrom: 2.6, heightThinLeast: 0.2 },
      },
      flora: { rangeScale: 0.8, densityScale: 0.8, frustumCull: true, minScreenPx: 1.1, lodDistance: 17 },
      rocks: { rangeScale: 0.85, densityScale: 0.9, frustumCull: true, minScreenPx: 1.2, depthPrepass: false, lodDistance: 44 },
      clusters: { ...DEFAULT_CLUSTER_DETAIL, enabled: false, tau: 1.4, shadowErrorTexels: 1.9 },
      cbt: cbtDetailForTier("low"),
      vsm: { ...DEFAULT_VSM_DETAIL, enabled: true, dynamicMode: "static", maxDirtyPagesPerFrame: 16 },
      post: {
        enabled: true,
        toneMapping: "neutral",
        autoExposure: true,
        ao: false,
        aoStrength: 0,
        contactShadows: false,
        bloom: 0,
        godRays: 0,
        planarReflections: false,
        nearShadows: true,
        groundPom: false,
        horizon: true,
        particles: 0.1,
        taa: false,
      },
    };
  }
  if (level === "low") {
    return {
      preset,
      modes: { terrain: "standard", rocks: "instanced", shadows: "baked", post: "filmic" },
      trees: {
        ...DEFAULT_DETAIL,
        nearPx: 360,
        farPx: 96,
        impostorPx: 52,
        band: 0.16,
        range: 2000,
        farMode: "hybrid",
        occlusion: "canopy",
        stochasticBark: false,
        windMode: "sway",
        footDetailDist: 0,
        twigReach: 0.4,
      },
      grass: {
        amount: 0.55,
        tufts: true,
        fineLeaves: true,
        leafShadows: false,
        distance: { ...DEFAULT_DISTANCE, horizonLod: false, hexGround: false, windSheen: false },
        transitions: { ...DEFAULT_TRANSITIONS, reachScale: 0.72, tuftShare: 0.5, heightThinFrom: 2.0, heightThinLeast: 0.2 },
      },
      flora: { rangeScale: 0.62, densityScale: 0.6, frustumCull: true, minScreenPx: 1.6, lodDistance: 14 },
      rocks: { rangeScale: 0.7, densityScale: 0.75, frustumCull: true, minScreenPx: 1.8, depthPrepass: false, lodDistance: 34 },
      clusters: { ...DEFAULT_CLUSTER_DETAIL, enabled: false, tau: 1.5, shadowErrorTexels: 2.0 },
      cbt: { ...cbtDetailForTier("low"), enabled: false },
      vsm: { ...DEFAULT_VSM_DETAIL, enabled: false, dynamicMode: "static" },
      post: {
        enabled: true,
        toneMapping: "neutral",
        autoExposure: false,
        ao: false,
        aoStrength: 0,
        contactShadows: false,
        bloom: 0,
        godRays: 0,
        planarReflections: false,
        nearShadows: false,
        groundPom: false,
        horizon: true,
        particles: 0,
        taa: false,
      },
    };
  }
  return {
    preset: level ? preset : "high",
    modes: { terrain: "cbt", rocks: "instanced", shadows: "vsm", post: "filmic" },
    trees: {
      ...DEFAULT_DETAIL,
      nearPx: 290,
      farPx: 88,
      impostorPx: 40,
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
    clusters: { ...DEFAULT_CLUSTER_DETAIL, enabled: false, tau: 1.25, shadowErrorTexels: 1.75 },
    cbt: cbtDetailForTier("medium"),
    vsm: { ...DEFAULT_VSM_DETAIL, enabled: true, dynamicMode: "refresh", maxDirtyPagesPerFrame: 32 },
    post: {
      enabled: true,
      toneMapping: "neutral",
      autoExposure: true,
      ao: false,
      aoStrength: 0,
      contactShadows: false,
      bloom: 0,
      godRays: 0,
      planarReflections: false,
      nearShadows: true,
      groundPom: false,
      horizon: true,
      particles: 0.18,
      taa: false,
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
    twigReach: clampNum(patch?.twigReach, base.twigReach, 0.05, 1),
    twigTrim: patch?.twigTrim && TWIG_TRIMS.includes(patch.twigTrim) ? patch.twigTrim : base.twigTrim,
  };
  merged.farPx = Math.min(merged.farPx, Math.max(8, merged.nearPx - 4));
  merged.impostorPx = Math.min(merged.impostorPx, Math.max(4, Math.floor(merged.farPx * 0.8)));
  if (checkDetail(merged).length > 0) return { ...base };
  return merged;
}

export function resolveClusterDetail(
  base: BiomeClusterDetail = DEFAULT_CLUSTER_DETAIL,
  patch?: Partial<BiomeClusterDetail>,
): BiomeClusterDetail {
  return {
    enabled: patch?.enabled !== undefined ? Boolean(patch.enabled) : Boolean(base.enabled),
    voxelTrees: patch?.voxelTrees !== undefined ? Boolean(patch.voxelTrees) : Boolean(base.voxelTrees),
    voxelHandoffDist: clampNum(patch?.voxelHandoffDist, base.voxelHandoffDist, 24, 260),
    tau: clampNum(patch?.tau, base.tau, 0.25, 8.0),
    shadowErrorTexels: clampNum(patch?.shadowErrorTexels, base.shadowErrorTexels, 0.5, 6.0),
    enableHiZ: patch?.enableHiZ !== undefined ? Boolean(patch.enableHiZ) : Boolean(base.enableHiZ),
    swThresholdPx: clampNum(patch?.swThresholdPx, base.swThresholdPx, 0, 128),
    forceHwOnly: patch?.forceHwOnly !== undefined ? Boolean(patch.forceHwOnly) : Boolean(base.forceHwOnly),
    debugMode: patch?.debugMode && CLUSTER_DEBUG_MODES.includes(patch.debugMode) ? patch.debugMode : base.debugMode,
    freezeCulling: patch?.freezeCulling !== undefined ? Boolean(patch.freezeCulling) : Boolean(base.freezeCulling),
  };
}

export function resolveCbtDetail(
  base: BiomeCbtDetail = DEFAULT_CBT_DETAIL,
  patch?: Partial<BiomeCbtDetail>,
): BiomeCbtDetail {
  const patchCells = patch?.patchCells !== undefined ? (patch.patchCells >= 96 ? 128 : 64) : base.patchCells;
  return {
    enabled: patch?.enabled !== undefined ? Boolean(patch.enabled) : Boolean(base.enabled),
    targetEdgePx: clampNum(patch?.targetEdgePx, base.targetEdgePx, 1.0, 24.0),
    maxDepth: Math.round(clampNum(patch?.maxDepth, base.maxDepth, 6, 24)),
    ...(patchCells !== undefined ? { patchCells } : {}),
    enableHiZ: patch?.enableHiZ !== undefined ? Boolean(patch.enableHiZ) : Boolean(base.enableHiZ),
    forceTierB: patch?.forceTierB !== undefined ? Boolean(patch.forceTierB) : Boolean(base.forceTierB),
    freezeSubdivision: patch?.freezeSubdivision !== undefined ? Boolean(patch.freezeSubdivision) : Boolean(base.freezeSubdivision),
    displacementScale: clampNum(patch?.displacementScale, base.displacementScale, 0.0, 1.5),
    debugMode: patch?.debugMode && CBT_DEBUG_MODES.includes(patch.debugMode) ? patch.debugMode : base.debugMode,
  };
}

export function resolveVsmDetail(
  base: BiomeVsmDetail = DEFAULT_VSM_DETAIL,
  patch?: Partial<BiomeVsmDetail>,
): BiomeVsmDetail {
  return {
    enabled: patch?.enabled !== undefined ? Boolean(patch.enabled) : Boolean(base.enabled),
    forceTierB: patch?.forceTierB !== undefined ? Boolean(patch.forceTierB) : Boolean(base.forceTierB),
    freezePages: patch?.freezePages !== undefined ? Boolean(patch.freezePages) : Boolean(base.freezePages),
    canopyTransmittance: patch?.canopyTransmittance !== undefined ? Boolean(patch.canopyTransmittance) : Boolean(base.canopyTransmittance),
    maxDirtyPagesPerFrame: Math.round(clampNum(patch?.maxDirtyPagesPerFrame, base.maxDirtyPagesPerFrame, 4, 192)),
    dynamicMode: patch?.dynamicMode && VSM_DYNAMIC_MODES.includes(patch.dynamicMode) ? patch.dynamicMode : base.dynamicMode,
    debugMode: patch?.debugMode && VSM_DEBUG_MODES.includes(patch.debugMode) ? patch.debugMode : base.debugMode,
  };
}

export function resolvePostDetail(
  base: BiomePostDetail = biomeDetailForPreset("high").post,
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
    groundPom: patch?.groundPom !== undefined ? Boolean(patch.groundPom) : Boolean(base.groundPom),
    horizon: patch?.horizon !== undefined ? Boolean(patch.horizon) : Boolean(base.horizon),
    particles: clampNum(patch?.particles, base.particles, 0, 1),
    taa: patch?.taa !== undefined ? Boolean(patch.taa) : Boolean(base.taa),
  };
}

/** Merge and clamp a `BiomeDetail` configuration from a preset name or partial nested overrides. */
export function resolveBiomeDetail(
  base: BiomeDetail = biomeDetailForPreset("high"),
  patch?: BiomeQualityPreset | BiomeDetailPatch,
): BiomeDetail {
  if (!patch) {
    const cbt = resolveCbtDetail(base.cbt);
    const clusters = resolveClusterDetail(base.clusters);
    const vsm = resolveVsmDetail(base.vsm);
    const post = resolvePostDetail(base.post);
    const trees = resolveTreeDetail(base.trees);
    if (trees.farMode === "voxels") clusters.voxelTrees = true;
    else if (clusters.voxelTrees) trees.farMode = "voxels";
    if (cbt.enabled && post.groundPom) post.groundPom = false;
    return {
      preset: base.preset,
      modes: derivePipelineModes(cbt, clusters, vsm, post),
      trees,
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
      clusters,
      cbt,
      vsm,
      post,
    };
  }

  if (typeof patch === "string") {
    return biomeDetailForPreset(biomeQualityLevel(patch) ? patch : "high");
  }

  const isExplicitPreset = biomeQualityLevel(patch.preset) !== undefined;
  const start = isExplicitPreset
    ? biomeDetailForPreset(patch.preset as BiomeQualityPreset)
    : resolveBiomeDetail(base);

  const grassPatch = patch.grass;
  const distArg =
    grassPatch?.distance === undefined
      ? start.grass.distance
      : typeof grassPatch.distance === "boolean"
        ? grassPatch.distance
        : { ...start.grass.distance, ...grassPatch.distance };

  const clusters = resolveClusterDetail(start.clusters, patch.clusters);
  const cbt = resolveCbtDetail(start.cbt, patch.cbt);
  const vsm = resolveVsmDetail(start.vsm, patch.vsm);
  const post = resolvePostDetail(start.post, patch.post);

  // Enforce mutually exclusive pipeline modes: `patch.modes` wins if provided, else legacy nested flags sync cleanly.
  const m = patch.modes;
  if (m?.terrain && TERRAIN_MODES.includes(m.terrain)) {
    if (m.terrain === "cbt") {
      cbt.enabled = true;
      post.groundPom = false;
    } else if (m.terrain === "standard+pom") {
      cbt.enabled = false;
      post.groundPom = true;
    } else {
      cbt.enabled = false;
      post.groundPom = false;
    }
  } else if (patch.cbt?.enabled === true) {
    post.groundPom = false;
  } else if (patch.post?.groundPom === true) {
    cbt.enabled = false;
  } else if (cbt.enabled && post.groundPom) {
    post.groundPom = false;
  }

  if (m?.rocks && ROCK_MODES.includes(m.rocks)) {
    clusters.enabled = m.rocks === "clusters";
  }

  if (m?.shadows && SHADOW_MODES.includes(m.shadows)) {
    if (m.shadows === "vsm") {
      post.nearShadows = true;
      vsm.enabled = true;
    } else if (m.shadows === "cascade") {
      post.nearShadows = true;
      vsm.enabled = false;
    } else {
      post.nearShadows = false;
      vsm.enabled = false;
      post.contactShadows = false;
    }
  } else if (patch.vsm?.enabled === true) {
    post.nearShadows = true;
  } else if (patch.post?.nearShadows === false) {
    vsm.enabled = false;
  }

  if (m?.post && POST_MODES.includes(m.post)) {
    if (m.post === "none") {
      post.enabled = false;
      post.toneMapping = "none";
      post.autoExposure = false;
      post.ao = false;
      post.aoStrength = 0;
      post.contactShadows = false;
      post.bloom = 0;
      post.godRays = 0;
      post.planarReflections = false;
    } else if (m.post === "filmic") {
      post.enabled = true;
      if (post.toneMapping === "none") post.toneMapping = "neutral";
      if (patch.post?.autoExposure === undefined) post.autoExposure = true;
      post.ao = false;
      post.aoStrength = 0;
      post.contactShadows = false;
      post.bloom = 0;
      post.godRays = 0;
      post.planarReflections = false;
    } else {
      post.enabled = true;
      if (post.toneMapping === "none") post.toneMapping = "neutral";
      post.autoExposure = true;
      post.ao = true;
      post.aoStrength = Math.max(0.85, post.aoStrength);
      post.contactShadows = true;
      post.bloom = Math.max(0.15, post.bloom);
      post.godRays = Math.max(0.4, post.godRays);
      post.planarReflections = true;
    }
  }

  const trees = resolveTreeDetail(start.trees, patch.trees);
  if (patch.trees?.farMode !== undefined) {
    clusters.voxelTrees = trees.farMode === "voxels";
  } else if (patch.clusters?.voxelTrees !== undefined) {
    if (clusters.voxelTrees) {
      trees.farMode = "voxels";
    } else if (trees.farMode === "voxels") {
      trees.farMode = "hybrid";
    }
  } else if (trees.farMode === "voxels") {
    clusters.voxelTrees = true;
  } else if (clusters.voxelTrees) {
    trees.farMode = "voxels";
  }

  const body = {
    modes: derivePipelineModes(cbt, clusters, vsm, post),
    trees,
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
    clusters,
    cbt,
    vsm,
    post,
  };

  let preset: BiomeDetail["preset"];
  if (patch.preset === "custom") {
    preset = "custom";
  } else if (isExplicitPreset) {
    const { preset: _sp, ...startBody } = start;
    preset = equalPlain(body, startBody) ? start.preset : "custom";
  } else if (start.preset !== "custom") {
    const { preset: _sp, ...startBody } = biomeDetailForPreset(start.preset);
    preset = equalPlain(body, startBody) ? start.preset : "custom";
  } else {
    preset = "custom";
  }

  return {
    preset,
    ...body,
  };
}
