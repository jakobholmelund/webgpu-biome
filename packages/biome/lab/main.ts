// Interactive WebGPU Biome Lab.
// Reaches `webgpu-biome` strictly through `../src/index.ts`.

import * as THREE from "three/webgpu";
import {
  Fn,
  clamp,
  dot,
  float,
  length,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import GUI from "three/addons/libs/lil-gui.module.min.js";
import {
  BIOME_QUALITY_PRESETS,
  BIOME_RECIPES,
  type Biome,
  type BiomeCbtDetail,
  type BiomeDetail,
  type BiomeDetailPatch,
  type BiomePostDetail,
  type BiomePostPipeline,
  type BiomeQualityPreset,
  type BiomeRecipe,
  type BiomeRecipeId,
  type BiomeSandboxSnapshot,
  CBT_DEBUG_MODES,
  CBT_QUALITY_TIERS,
  type CbtDebugMode,
  type CbtQualityTier,
  DEFAULT_CLIMATE,
  type DeformationStampInput,
  type PlantStage,
  type SandboxCommand,
  applySandboxCommand,
  type SandboxTreeInspection,
  type SolvedBiome,
  type SubstrateGrid,
  POST_MODES,
  type PostMode,
  ROCK_MODES,
  type RockMode,
  SHADOW_MODES,
  type ShadowMode,
  TERRAIN_MODES,
  type TerrainMode,
  TONE_MAP_MODES,
  type ToneMapMode,
  VSM_DEBUG_MODES,
  type VsmDebugMode,
  VSM_DYNAMIC_MODES,
  type VsmDynamicMode,
  type BiomeVsmDetail,
  type TreeGrowthModel,
  biomeDetailForPreset,
  biomeQualityLevel,
  cbtDetailForTier,
  createBiome,
  createBiomePostPipeline,
  evalDaylightTints,
  evalSolarDirection,
  makeSharedNoiseTexture,
  resolveBiomeDetail,
  sampleCanopyCpu,
  seasonPresetForDay,
  windVectorFrom,
} from "../src/index.ts";
import {
  ALL_SPECIES,
  type BredCohort,
  FAR_MODES,
  type FarMode,
  LOCUS_NAMES,
  type LocusName,
  OCCLUSION_MODES,
  type OcclusionMode,
  TREE_LOOKS,
  TREE_STRIDE,
  type TreeGenome,
  type TreeLook,
  type TreeSpecies,
  type Trees,
  WIND_MODES,
  breedCohort,
  createAtmosphere,
  createTrees,
  decodeDna,
  speciesToGenome,
} from "webgpu-trees";
import { ROCK_ARCHETYPES, ROCK_SPECIES, ROCK_STRIDE, type RockArchetype, type Rocks, createRocks } from "webgpu-rocks";
import { initWebGpuRenderer } from "webgpu-stage";
import { CLUSTER_DEBUG_MODES, type ClusterDebugMode } from "webgpu-clusters";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_SPECIES,
  FLORA_STRIDE,
  type Flora,
  type FloraArchetype,
  createFlora,
} from "webgpu-flora";
import { type BridgeView, createLabReplayer } from "./bridge-state.ts";
import { boughPose } from "./bough.ts";
import { connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";

type StudioMode = "biome" | "flora" | "rocks" | "nursery";
type ViewId = "vista" | "edge" | "under" | "floor" | "bough";
type FloraViewId = "specimen" | "grazing" | "crown" | "far";
type RockViewId = "outcrop" | "cleavage" | "cliffWall" | "shoreline" | "far";
type NurseryViewId = "overview" | "front" | "crown" | "low";

// The reference plates live with their libraries' labs (rocks/lab/references, flora/lab/references).
const STUDIO_REFS = import.meta.glob(["../../rocks/lab/references/*.jpg", "../../flora/lab/references/*.jpg"], { eager: true, import: "default" }) as Record<string, string>;

function camelToKebab(id: string): string {
  return id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

const FLORA_VIEW_STOPS: Record<FloraViewId, { label: string; pose: readonly [number, number, number, number, number] }> = {
  specimen: { label: "Specimen", pose: [0, 1.85, 0.72, 0, -0.3] },
  grazing: { label: "Grazing", pose: [0, 0.95, 0.14, 0, -0.02] },
  crown: { label: "Crown / Gill", pose: [0, 0.65, 1.65, 0, -1.16] },
  far: { label: "Distant LOD", pose: [0, 24, 2.2, 0, -0.09] },
};

const ROCK_VIEW_STOPS: Record<RockViewId, { label: string; pose: readonly [number, number, number, number, number] }> = {
  outcrop: { label: "Outcrop", pose: [0, 5.2, 1.8, 0, -0.24] },
  cleavage: { label: "Macro Cleavage", pose: [0, 2.35, 1.05, 0.22, -0.14] },
  cliffWall: { label: "Cliff Wall", pose: [3.8, 2.8, 1.4, 0.92, -0.18] },
  shoreline: { label: "Wet Shoreline", pose: [0, 3.6, 0.78, 0, -0.14] },
  far: { label: "Distant LOD", pose: [0, 62, 4.8, 0, -0.08] },
};

const NURSERY_VIEW_STOPS: Record<NurseryViewId, { label: string; pose: readonly [number, number, number, number, number] }> = {
  overview: { label: "Overview", pose: [0, 35, 8.6, 0, -0.22] },
  front: { label: "Front Row", pose: [0, 23, 2.2, 0, 0.04] },
  crown: { label: "Close Crown", pose: [0, 6.8, 3.6, 0.22, -0.02] },
  low: { label: "Low Silhouette", pose: [-24, 19, 1.8, -0.82, 0.08] },
};

const LOCUS_LABELS: Record<LocusName, string> = {
  architecture: "Architecture",
  crown: "Crown",
  tropism: "Tropism",
  foliageBark: "Foliage & Bark",
  phenologyVigour: "Phenology",
};

const FEATURED_FLORA = ["heather", "ladyFern", "bluebell", "foxglove", "flyAgaric", "nurseLog", "climbingIvy", "turkeyTail"] as const;
const FEATURED_ROCKS = [
  "graniteErratic",
  "alpineSchistCrag",
  "basaltColumnCrag",
  "redSandstoneLedge",
  "glacialSlateScree",
  "riverCobbles",
  "limestonePavement",
] as const;

const HOUR_PRESETS: [string, number][] = [
  ["Dawn", 6.0],
  ["Morning", 9.5],
  ["Noon", 13.0],
  ["Golden", 18.15],
];

const SEASON_DAYS: Record<string, number> = {
  Spring: 112,
  Summer: 172,
  LateSummer: 225,
  Autumn: 282,
  Winter: 15,
};

function fail(text: string): never {
  document.getElementById("fail-text")!.textContent = text;
  document.getElementById("fail")!.classList.add("on");
  throw new Error(text);
}

async function start() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  if (!("gpu" in navigator)) fail("This page needs WebGPU, which this browser does not have.");

  const boot = await initWebGpuRenderer(canvas, {
    antialias: true,
    alpha: false,
    timestamps: true,
  });
  if (!boot) {
    fail("WebGPU could not be started here.");
  }
  const { renderer, device: gpuDevice, hasAtomicVec2uMinMax, hasSubgroups } = boot;
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    fail("This page needs WebGPU; only WebGL is available here.");
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));

  const gpuErrors: string[] = [];
  (window as unknown as Record<string, unknown>).__gpuErrors = gpuErrors;
  gpuDevice.addEventListener("uncapturederror", (e) => {
    if (gpuErrors.length < 5) gpuErrors.push((e as GPUUncapturedErrorEvent).error.message);
  });

  const query = new URLSearchParams(location.search);
  const treeName = query.get("boughSpecies")?.trim().toLowerCase();
  const boughSpecies = treeName ? ALL_SPECIES.find((sp) => sp.name.toLowerCase() === treeName || sp.latin?.toLowerCase() === treeName)?.name : undefined;
  const VIEW_STOPS: Record<ViewId, { label: string; pose: (b: Biome) => readonly [number, number, number, number, number] }> = {
    vista: { label: "Vista", pose: (b) => b.recipe.vista },
    edge: { label: "Wood Edge", pose: (b) => b.recipe.views?.edge ?? [-12, 22, 1.75, 0.25, -0.06] },
    under: { label: "Under Canopy", pose: (b) => b.recipe.views?.under ?? [-6, -24, 1.7, -0.3, 0.08] },
    bough: { label: `${boughSpecies ?? "Pine"} Bough`, pose: (b) => boughPose(b, boughSpecies) },
    floor: { label: "Forest Floor", pose: (b) => b.recipe.views?.floor ?? [8, 18, 0.35, 0.4, -0.18] },
  };
  const studioParam = query.get("studio");
  const initialStudio = (
    studioParam === "flora" || studioParam === "rocks" || studioParam === "nursery" ? studioParam : "biome"
  ) as StudioMode;
  const queryFlora = query.get("flora") ?? query.get("species") ?? "";
  const queryRock = query.get("rock") ?? query.get("species") ?? "";
  const initialFloraId = queryFlora in FLORA_SPECIES ? queryFlora : "heather";
  const initialRockId = queryRock in ROCK_SPECIES ? queryRock : "graniteErratic";
  const rawBiomeParam = query.get("biome");
  const normalizedBiomeParam = rawBiomeParam === "coastalDunes" ? "danishCoastalHeath" : rawBiomeParam;
  const initialRecipe = (
    normalizedBiomeParam && normalizedBiomeParam in BIOME_RECIPES ? normalizedBiomeParam : "woodlandMeadow"
  ) as BiomeRecipeId;
  const initialLook = (
    TREE_LOOKS.includes(query.get("look") as TreeLook) ? query.get("look") : "real"
  ) as TreeLook;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 1, 0.05, 12000);

  const initialHour = Number.isFinite(Number(query.get("hour"))) && query.has("hour") ? Number(query.get("hour")) : 9.5;
  const initialDay = Number.isFinite(Number(query.get("day"))) && query.has("day") ? Number(query.get("day")) : 172;
  const initialQuality = (
    biomeQualityLevel(query.get("quality")) ?? "high"
  ) as BiomeQualityPreset;
  const initialFarMode = query.get("far") && FAR_MODES.includes(query.get("far") as FarMode) ? (query.get("far") as FarMode) : undefined;
  const initialOcclusion = query.get("occlusion") && OCCLUSION_MODES.includes(query.get("occlusion") as OcclusionMode)
    ? (query.get("occlusion") as OcclusionMode)
    : undefined;
  const rawCbtTier = query.get("cbtTier");
  const initialCbtTier =
    rawCbtTier && CBT_QUALITY_TIERS.includes(rawCbtTier as CbtQualityTier) ? (rawCbtTier as CbtQualityTier) : undefined;
  const rawCbtDebug = query.get("cbtDebug");
  const initialCbtDebug =
    rawCbtDebug && CBT_DEBUG_MODES.includes(rawCbtDebug as CbtDebugMode) ? (rawCbtDebug as CbtDebugMode) : undefined;
  const rawShadows = query.get("shadows");
  const initialShadows =
    rawShadows && SHADOW_MODES.includes(rawShadows as ShadowMode) ? (rawShadows as ShadowMode) : undefined;
  const rawVsmDebug = query.get("vsmDebug");
  const initialVsmDebug =
    rawVsmDebug && VSM_DEBUG_MODES.includes(rawVsmDebug as VsmDebugMode) ? (rawVsmDebug as VsmDebugMode) : undefined;
  const rawVsmDynamic = query.get("vsmDynamic");
  const initialVsmDynamic =
    rawVsmDynamic && VSM_DYNAMIC_MODES.includes(rawVsmDynamic as VsmDynamicMode) ? (rawVsmDynamic as VsmDynamicMode) : undefined;
  const initialVsmTierB = query.get("vsmTierB") === "1";
  const initialVoxelTrees = query.get("voxelTrees") === "1" ? true : query.get("voxelTrees") === "0" ? false : undefined;
  const rawVoxelHandoff = query.get("voxelHandoff");
  const initialVoxelHandoff = rawVoxelHandoff && Number.isFinite(Number(rawVoxelHandoff)) ? Number(rawVoxelHandoff) : undefined;
  const rawClusterDebug = query.get("clusterDebug");
  const initialClusterDebug =
    rawClusterDebug && CLUSTER_DEBUG_MODES.includes(rawClusterDebug as ClusterDebugMode)
      ? (rawClusterDebug as ClusterDebugMode)
      : undefined;
  const initialClusterHwOnly = query.get("clusterHwOnly") === "1";
  const hasQueryDetailOverrides = Boolean(
    initialFarMode ||
    initialOcclusion ||
    initialCbtTier ||
    initialCbtDebug ||
    initialShadows ||
    initialVsmDebug ||
    initialVsmDynamic ||
    initialVsmTierB ||
    initialVoxelTrees !== undefined ||
    initialVoxelHandoff !== undefined ||
    initialClusterDebug ||
    initialClusterHwOnly,
  );
  let detailState: BiomeDetail = hasQueryDetailOverrides
    ? resolveBiomeDetail(biomeDetailForPreset(initialQuality), {
        ...(initialFarMode || initialOcclusion
          ? {
              trees: {
                ...(initialFarMode ? { farMode: initialFarMode } : {}),
                ...(initialOcclusion ? { occlusion: initialOcclusion } : {}),
              },
            }
          : {}),
        ...(initialShadows ? { modes: { shadows: initialShadows } } : {}),
        ...(initialVoxelTrees !== undefined || initialVoxelHandoff !== undefined || initialClusterDebug || initialClusterHwOnly
          ? {
              clusters: {
                ...(initialVoxelTrees !== undefined ? { voxelTrees: initialVoxelTrees } : {}),
                ...(initialVoxelHandoff !== undefined ? { voxelHandoffDist: initialVoxelHandoff } : {}),
                ...(initialClusterDebug ? { debugMode: initialClusterDebug } : {}),
                ...(initialClusterHwOnly ? { forceHwOnly: true } : {}),
              },
            }
          : {}),
        ...(initialCbtTier || initialCbtDebug
          ? {
              cbt: {
                ...(initialCbtTier ? cbtDetailForTier(initialCbtTier) : {}),
                ...(initialCbtDebug ? { debugMode: initialCbtDebug } : {}),
              },
            }
          : {}),
        ...(initialVsmDebug || initialVsmDynamic || initialVsmTierB
          ? {
              vsm: {
                ...(initialVsmDebug ? { debugMode: initialVsmDebug } : {}),
                ...(initialVsmDynamic ? { dynamicMode: initialVsmDynamic } : {}),
                ...(initialVsmTierB ? { forceTierB: true } : {}),
              },
            }
          : {}),
      })
    : biomeDetailForPreset(initialQuality);

  const applyPixelRatio = () => {
    const dpr =
      detailState.preset === "ultra"
        ? Math.min(devicePixelRatio, 1.5)
        : 1;
    if (renderer.getPixelRatio() !== dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  };
  applyPixelRatio();

  const postPipeline: BiomePostPipeline = createBiomePostPipeline(renderer, scene, camera, detailState.post);
  (window as unknown as Record<string, unknown>).__postPipeline = postPipeline;
  window.addEventListener("pagehide", () => {
    postPipeline.dispose();
    renderer.dispose();
  });

  const growthAsked = query.get("growth");
  const initialGrowthModel: TreeGrowthModel =
    growthAsked === "classical" ? "classic" : growthAsked === "classic" || growthAsked === "seasonal" ? growthAsked : "cambium";

  const state = {
    studio: initialStudio,
    floraSpecies: initialFloraId,
    rockSpecies: initialRockId,
    floraView: (query.get("view") && query.get("view")! in FLORA_VIEW_STOPS ? query.get("view") : "specimen") as FloraViewId,
    rockView: (query.get("view") && query.get("view")! in ROCK_VIEW_STOPS ? query.get("view") : "outcrop") as RockViewId,
    nurseryView: (query.get("view") && query.get("view")! in NURSERY_VIEW_STOPS ? query.get("view") : "overview") as NurseryViewId,
    recipe: initialRecipe,
    look: initialLook,
    growthModel: initialGrowthModel,
    view: (query.get("view") && query.get("view")! in VIEW_STOPS ? query.get("view") : "vista") as ViewId,
    hour: initialHour,
    day: initialDay,
    season: seasonPresetForDay(initialDay) as string,
    windSpeed: Number.isFinite(Number(query.get("wind"))) && query.has("wind") ? Number(query.get("wind")) : DEFAULT_CLIMATE.windSpeed,
    windHeading: DEFAULT_CLIMATE.windHeading,
    wetness: DEFAULT_CLIMATE.wetness,
    snow: Number.isFinite(Number(query.get("snow"))) && query.has("snow") ? Number(query.get("snow")) : DEFAULT_CLIMATE.snow,
    drought: DEFAULT_CLIMATE.drought,
    cloudCover: DEFAULT_CLIMATE.cloudCover,
    lichen: DEFAULT_CLIMATE.lichen,
    turbidity: DEFAULT_CLIMATE.atmosphere.turbidity,
    hazeDensity: DEFAULT_CLIMATE.atmosphere.hazeDensity,
    occlusion: detailState.trees.occlusion,
    showWater: true,
  };

  const lodCtrl = {
    preset: detailState.preset as string,
    terrainMode: detailState.modes.terrain,
    rockMode: detailState.modes.rocks,
    shadowMode: detailState.modes.shadows,
    postMode: detailState.modes.post,
    treeFarMode: detailState.trees.farMode,
    treeNearPx: detailState.trees.nearPx,
    treeFarPx: detailState.trees.farPx,
    treeImpostorPx: detailState.trees.impostorPx,
    treeRange: detailState.trees.range,
    treeWindMode: detailState.trees.windMode,
    treeStochasticBark: detailState.trees.stochasticBark,
    treeFootDetailDist: detailState.trees.footDetailDist,
    grassAmount: detailState.grass.amount,
    grassTufts: detailState.grass.tufts,
    grassFineLeaves: detailState.grass.fineLeaves,
    grassLeafShadows: detailState.grass.leafShadows,
    grassHorizonCull: detailState.grass.distance.horizonCull,
    grassHorizonLod: detailState.grass.distance.horizonLod,
    grassHexGround: detailState.grass.distance.hexGround,
    grassWindSheen: detailState.grass.distance.windSheen,
    grassReachScale: detailState.grass.transitions.reachScale,
    floraRangeScale: detailState.flora.rangeScale,
    floraDensityScale: detailState.flora.densityScale,
    floraFrustumCull: detailState.flora.frustumCull,
    floraLodDistance: detailState.flora.lodDistance,
    rockRangeScale: detailState.rocks.rangeScale,
    rockDepthPrepass: detailState.rocks.depthPrepass,
    rockLodDistance: detailState.rocks.lodDistance,
    clusterEnabled: detailState.clusters.enabled,
    clusterVoxelTrees: detailState.clusters.voxelTrees,
    clusterVoxelHandoffDist: detailState.clusters.voxelHandoffDist,
    clusterDebugMode: detailState.clusters.debugMode,
    clusterTau: detailState.clusters.tau,
    clusterShadowErrorTexels: detailState.clusters.shadowErrorTexels,
    clusterEnableHiZ: detailState.clusters.enableHiZ,
    clusterSwThresholdPx: detailState.clusters.swThresholdPx,
    clusterForceHwOnly: detailState.clusters.forceHwOnly,
    clusterFreezeCulling: detailState.clusters.freezeCulling,
    cbtEnabled: detailState.cbt.enabled,
    cbtDebugMode: detailState.cbt.debugMode,
    cbtTargetEdgePx: detailState.cbt.targetEdgePx,
    cbtMaxDepth: detailState.cbt.maxDepth,
    cbtEnableHiZ: detailState.cbt.enableHiZ,
    cbtForceTierB: detailState.cbt.forceTierB,
    cbtFreezeSubdivision: detailState.cbt.freezeSubdivision,
    cbtDisplacementScale: detailState.cbt.displacementScale,
    vsmEnabled: detailState.vsm.enabled,
    vsmDynamicMode: detailState.vsm.dynamicMode,
    vsmDebugMode: detailState.vsm.debugMode,
    vsmCanopyTransmittance: detailState.vsm.canopyTransmittance,
    vsmFreezePages: detailState.vsm.freezePages,
    vsmForceTierB: detailState.vsm.forceTierB,
    vsmMaxDirtyPagesPerFrame: detailState.vsm.maxDirtyPagesPerFrame,
  };

  const bakedPineAsked = query.get("bakedPine");
  const bakedPineOverride = bakedPineAsked === "1" ? true : bakedPineAsked === "0" ? false : null;
  const bakedPineEnabled = () => bakedPineOverride ?? (state.growthModel === "seasonal");
  const postCtrl: BiomePostDetail = { ...detailState.post };

  const syncLodCtrl = () => {
    lodCtrl.preset = detailState.preset;
    lodCtrl.terrainMode = detailState.modes.terrain;
    lodCtrl.rockMode = detailState.modes.rocks;
    lodCtrl.shadowMode = detailState.modes.shadows;
    lodCtrl.postMode = detailState.modes.post;
    lodCtrl.treeFarMode = detailState.trees.farMode;
    lodCtrl.treeNearPx = detailState.trees.nearPx;
    lodCtrl.treeFarPx = detailState.trees.farPx;
    lodCtrl.treeImpostorPx = detailState.trees.impostorPx;
    lodCtrl.treeRange = detailState.trees.range;
    lodCtrl.treeWindMode = detailState.trees.windMode;
    lodCtrl.treeStochasticBark = detailState.trees.stochasticBark;
    lodCtrl.treeFootDetailDist = detailState.trees.footDetailDist;
    lodCtrl.grassAmount = detailState.grass.amount;
    lodCtrl.grassTufts = detailState.grass.tufts;
    lodCtrl.grassFineLeaves = detailState.grass.fineLeaves;
    lodCtrl.grassLeafShadows = detailState.grass.leafShadows;
    lodCtrl.grassHorizonCull = detailState.grass.distance.horizonCull;
    lodCtrl.grassHorizonLod = detailState.grass.distance.horizonLod;
    lodCtrl.grassHexGround = detailState.grass.distance.hexGround;
    lodCtrl.grassWindSheen = detailState.grass.distance.windSheen;
    lodCtrl.grassReachScale = detailState.grass.transitions.reachScale;
    lodCtrl.floraRangeScale = detailState.flora.rangeScale;
    lodCtrl.floraDensityScale = detailState.flora.densityScale;
    lodCtrl.floraFrustumCull = detailState.flora.frustumCull;
    lodCtrl.floraLodDistance = detailState.flora.lodDistance;
    lodCtrl.rockRangeScale = detailState.rocks.rangeScale;
    lodCtrl.rockDepthPrepass = detailState.rocks.depthPrepass;
    lodCtrl.rockLodDistance = detailState.rocks.lodDistance;
    lodCtrl.clusterEnabled = detailState.clusters.enabled;
    lodCtrl.clusterVoxelTrees = detailState.clusters.voxelTrees;
    lodCtrl.clusterVoxelHandoffDist = detailState.clusters.voxelHandoffDist;
    lodCtrl.clusterDebugMode = detailState.clusters.debugMode;
    lodCtrl.clusterTau = detailState.clusters.tau;
    lodCtrl.clusterShadowErrorTexels = detailState.clusters.shadowErrorTexels;
    lodCtrl.clusterEnableHiZ = detailState.clusters.enableHiZ;
    lodCtrl.clusterSwThresholdPx = detailState.clusters.swThresholdPx;
    lodCtrl.clusterForceHwOnly = detailState.clusters.forceHwOnly;
    lodCtrl.clusterFreezeCulling = detailState.clusters.freezeCulling;
    lodCtrl.cbtEnabled = detailState.cbt.enabled;
    lodCtrl.cbtDebugMode = detailState.cbt.debugMode;
    lodCtrl.cbtTargetEdgePx = detailState.cbt.targetEdgePx;
    lodCtrl.cbtMaxDepth = detailState.cbt.maxDepth;
    lodCtrl.cbtEnableHiZ = detailState.cbt.enableHiZ;
    lodCtrl.cbtForceTierB = detailState.cbt.forceTierB;
    lodCtrl.cbtFreezeSubdivision = detailState.cbt.freezeSubdivision;
    lodCtrl.cbtDisplacementScale = detailState.cbt.displacementScale;
    lodCtrl.vsmEnabled = detailState.vsm.enabled;
    lodCtrl.vsmDynamicMode = detailState.vsm.dynamicMode;
    lodCtrl.vsmDebugMode = detailState.vsm.debugMode;
    lodCtrl.vsmCanopyTransmittance = detailState.vsm.canopyTransmittance;
    lodCtrl.vsmFreezePages = detailState.vsm.freezePages;
    lodCtrl.vsmForceTierB = detailState.vsm.forceTierB;
    lodCtrl.vsmMaxDirtyPagesPerFrame = detailState.vsm.maxDirtyPagesPerFrame;
    state.occlusion = detailState.trees.occlusion;
    Object.assign(postCtrl, detailState.post);
    postPipeline.setSettings(detailState.post);
    applyPixelRatio();
  };

  const floraShow: Record<FloraArchetype, boolean> = {
    cushion: true,
    rosette: true,
    forb: true,
    fungi: true,
    deadwood: true,
    bracket: true,
    epiphyte: true,
  };
  const rockShow: Record<RockArchetype, boolean> = {
    erratic: true,
    cliff: true,
    talus: true,
    cobble: true,
  };

  const cam = { x: 14, z: 58, eye: 4.5, yaw: 0.2, pitch: -0.1 };
  let biome: Biome | null = null;
  let studioFlora: Flora | null = null;
  let studioRocks: Rocks | null = null;
  let studioNursery: Trees | null = null;
  let nurseryBare = false;
  let nurseryCohort: BredCohort | null = null;
  let nurseryCustomParent: TreeGenome | null = null;
  const nurserySelected = new Set<number>([0]);
  const nurseryLocked = new Set<LocusName>();
  let nurseryMutation = 0.22;
  let nurserySeedSeq = 101;
  const nurserySlotCoords: Array<[number, number]> = [];
  const nurseryRings: THREE.Mesh[] = [];

  const studioGroup = new THREE.Group();
  studioGroup.name = "specimen-studio";
  studioGroup.visible = false;
  scene.add(studioGroup);

  const studioAtmosphere = createAtmosphere(DEFAULT_CLIMATE.atmosphere);
  const studioSkyMesh = studioAtmosphere.makeSkyMesh(4000);
  studioSkyMesh.frustumCulled = false;
  studioGroup.add(studioSkyMesh);

  const studioNoiseTex = makeSharedNoiseTexture(128);
  const uStudioSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uStudioSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uStudioShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** `(wetness, snow, isRockMode, contactRadius)` */
  const uStudioEnv = uniform(new THREE.Vector4(0.1, 0, 0, 1.8));

  const plinthMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  plinthMat.colorNode = Fn(() => {
    const xz = positionWorld.xz;
    const nMacro = texture(studioNoiseTex, xz.mul(0.06)).r;
    const nMed = texture(studioNoiseTex, xz.mul(0.42)).g;
    const nFine = texture(studioNoiseTex, xz.mul(2.1)).b;
    const turf = mix(vec3(0.095, 0.165, 0.045), vec3(0.165, 0.245, 0.072), nMacro.mul(0.6).add(nMed.mul(0.4)));
    const moss = mix(vec3(0.065, 0.135, 0.036), vec3(0.125, 0.215, 0.055), nFine);
    const gravel = mix(vec3(0.16, 0.145, 0.125), vec3(0.24, 0.22, 0.195), nFine);
    const soilMix = smoothstep(float(0.58), float(0.86), nMacro.mul(0.7).add(nMed.mul(0.3)));
    const meadow = mix(turf, moss, smoothstep(float(0.35), float(0.78), nMed));
    const centerRing = float(1).sub(smoothstep(float(0.6), uStudioEnv.w.mul(1.8), length(xz)));
    const rockPad = mix(meadow, gravel, clamp(soilMix.mul(0.65).add(centerRing.mul(0.32)), float(0), float(1)));
    let alb = mix(meadow, rockPad, uStudioEnv.z);
    const snowMask = clamp(uStudioEnv.y.mul(float(0.72).add(nMacro.mul(0.4))), float(0), float(0.92));
    alb = mix(alb, vec3(0.84, 0.88, 0.94), snowMask);

    const contactAo = mix(float(0.38), float(1), smoothstep(float(0.15), max(uStudioEnv.w, float(0.5)), length(xz)));
    const ndl = max(uStudioSun.y, float(0));
    const direct = uStudioSunTint.mul(clamp(ndl.mul(0.88).add(0.12), float(0), float(1)));
    const sky = uStudioShadeTint.mul(0.76);
    const wetDark = float(1).sub(clamp(uStudioEnv.x, float(0), float(1)).mul(0.26));
    const lit = alb.mul(mix(sky, direct, clamp(ndl.mul(1.2), float(0.15), float(1)))).mul(contactAo).mul(wetDark);
    return studioAtmosphere.air(lit, positionWorld);
  })();
  const studioPlinth = new THREE.Mesh(new THREE.CircleGeometry(240, 64), plinthMat);
  studioPlinth.rotation.x = -Math.PI / 2;
  studioPlinth.position.y = -0.005;
  studioGroup.add(studioPlinth);

  const barkColMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  barkColMat.colorNode = Fn(() => {
    const u = uv();
    const nB = texture(studioNoiseTex, vec2(u.x.mul(3.5), u.y.mul(1.8))).r;
    const ridge = sin(u.x.mul(6.2832 * 10).add(nB.mul(3.2))).mul(0.5).add(0.5);
    const bark = mix(vec3(0.08, 0.065, 0.05), vec3(0.18, 0.145, 0.115), ridge.mul(0.75).add(nB.mul(0.25)));
    const mossPatch = smoothstep(float(0.55), float(0.82), texture(studioNoiseTex, u.mul(vec2(2.2, 4.0))).g).mul(0.45);
    const alb = mix(bark, vec3(0.075, 0.14, 0.042), mossPatch);
    const n = normalize(normalWorld);
    const ndl = max(dot(n, uStudioSun), float(0));
    const lit = alb.mul(mix(uStudioShadeTint.mul(0.68), uStudioSunTint, clamp(ndl.mul(0.85).add(0.15), float(0), float(1))));
    return studioAtmosphere.air(lit, positionWorld);
  })();
  const studioTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 2.6, 24, 8), barkColMat);
  studioTrunk.position.set(0, 1.25, 0);
  studioTrunk.visible = false;
  studioGroup.add(studioTrunk);

  const studioWaterMat = new THREE.MeshBasicMaterial({
    color: 0x164a54,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const studioWater = new THREE.Mesh(new THREE.CircleGeometry(28, 48), studioWaterMat);
  studioWater.rotation.x = -Math.PI / 2;
  studioWater.position.y = 0.03;
  studioWater.visible = false;
  studioGroup.add(studioWater);

  const nurseryPanelEl = document.getElementById("nursery-panel")!;
  const nurseryGenEl = document.getElementById("nursery-gen")!;
  const nurseryNoteEl = document.getElementById("nursery-note")!;
  const nurseryBareBtn = document.getElementById("nursery-bare") as HTMLButtonElement;
  const nurserySelA = document.getElementById("nursery-a") as HTMLSelectElement;
  const nurserySelB = document.getElementById("nursery-b") as HTMLSelectElement;
  const nurseryMutInput = document.getElementById("nursery-mut") as HTMLInputElement;
  const nurseryMutVal = document.getElementById("nursery-mut-val")!;
  const nurseryLocksEl = document.getElementById("nursery-locks")!;
  const nurserySlotsEl = document.getElementById("nursery-slots")!;
  const pedigreeCardEl = document.getElementById("pedigree-card")!;
  const pedTitleEl = document.getElementById("ped-title")!;
  const pedMetaEl = document.getElementById("ped-meta")!;
  const pedDnaEl = document.getElementById("ped-dna")!;
  let activeInspected: SandboxTreeInspection | null = null;

  for (const sp of ALL_SPECIES) {
    const oa = document.createElement("option");
    oa.value = sp.name;
    oa.textContent = sp.name;
    nurserySelA.appendChild(oa);
    nurserySelB.appendChild(oa.cloneNode(true));
  }
  nurserySelA.value = "Oak";
  nurserySelB.value = ALL_SPECIES.some((s) => s.name === "Silver birch") ? "Silver birch" : ALL_SPECIES[1].name;

  for (const loc of LOCUS_NAMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plain";
    btn.textContent = `Lock ${LOCUS_LABELS[loc]}`;
    btn.setAttribute("aria-pressed", "false");
    btn.onclick = () => {
      if (nurseryLocked.has(loc)) nurseryLocked.delete(loc);
      else nurseryLocked.add(loc);
      btn.setAttribute("aria-pressed", String(nurseryLocked.has(loc)));
    };
    nurseryLocksEl.appendChild(btn);
  }

  const ringGeo = new THREE.RingGeometry(1.75, 2.25, 36);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x2f7a4c, side: THREE.DoubleSide });
  for (let i = 0; i < 9; i++) {
    const col = (i % 3) - 1;
    const row = Math.floor(i / 3) - 1;
    const x = col * 15;
    const z = row * 15;
    nurserySlotCoords.push([x, z]);
    const mesh = new THREE.Mesh(ringGeo, ringMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.03, z);
    mesh.visible = false;
    studioGroup.add(mesh);
    nurseryRings.push(mesh);
  }

  const syncNurseryUi = () => {
    nurseryPanelEl.hidden = state.studio !== "nursery";
    for (let i = 0; i < nurseryRings.length; i++) {
      nurseryRings[i].visible = state.studio === "nursery" && nurserySelected.has(i);
    }
    nurserySlotsEl.querySelectorAll("button").forEach((b, idx) => {
      b.setAttribute("aria-pressed", String(nurserySelected.has(idx)));
    });
    const selCount = nurserySelected.size;
    nurseryNoteEl.textContent =
      selCount === 0
        ? "Select 1–3 trees in the clearing or slots below"
        : `Selected parents: ${[...nurserySelected].map((i) => `#${i + 1}`).join(", ")}`;
  };

  const spawnNurseryCohort = (parents?: readonly (TreeGenome | TreeSpecies)[]) => {
    if (studioNursery) {
      studioGroup.remove(studioNursery.object);
      studioNursery.dispose();
      studioNursery = null;
    }
    const rawParents =
      parents && parents.length > 0
        ? parents
        : nurseryCustomParent
          ? [nurseryCustomParent, ALL_SPECIES.find((s) => s.name === nurserySelB.value) ?? ALL_SPECIES[1]]
          : [
              ALL_SPECIES.find((s) => s.name === nurserySelA.value) ?? ALL_SPECIES[0],
              ALL_SPECIES.find((s) => s.name === nurserySelB.value) ?? ALL_SPECIES[1],
            ];
    const baseParents = rawParents.map((p) => ("name" in p ? { ...speciesToGenome(p), generation: 0 } : p));
    nurseryCohort = breedCohort(baseParents, {
      count: 9,
      keepElites: 1,
      mutationRate: nurseryMutation,
      lockedLoci: [...nurseryLocked],
      seed: nurserySeedSeq++,
    });

    const arr = new Float32Array(9 * TREE_STRIDE);
    for (let i = 0; i < 9; i++) {
      const o = i * TREE_STRIDE;
      const [sx, sz] = nurserySlotCoords[i];
      const sp = nurseryCohort.species[i];
      arr[o] = sx;
      arr[o + 1] = 0;
      arr[o + 2] = sz;
      arr[o + 3] = i;
      arr[o + 4] = sp.height;
      arr[o + 5] = sp.crownRadius;
      arr[o + 6] = sp.crownBase;
      arr[o + 7] = sp.trunkRadius;
      arr[o + 8] = (i * 0.65) % (Math.PI * 2);
      arr[o + 9] = nurseryCohort.genomes[i].seed;
    }

    studioNursery = createTrees({
      trees: arr,
      species: nurseryCohort.species,
      growthModel: state.growthModel,
      look: state.look,
      ...(bakedPineEnabled() ? { scans: { bakedPineShoots: true } } : {}),
      world: {
        ground: () => float(0),
        sun: () => float(1),
        air: (c, p) => studioAtmosphere.air(c, p),
      },
    });
    studioNursery.show.leaves = !nurseryBare;
    studioGroup.add(studioNursery.object);

    nurserySelected.clear();
    nurserySelected.add(0);
    nurseryGenEl.textContent = `DNA Nursery · F${nurseryCohort.generation}`;
    nurserySlotsEl.innerHTML = "";
    for (let i = 0; i < 9; i++) {
      const sp = nurseryCohort.species[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nursery-slot";
      btn.setAttribute("aria-pressed", String(i === 0));
      btn.innerHTML = `#${i + 1} ${sp.height.toFixed(1)}m<span>${sp.architecture} · ${sp.shape}</span>`;
      btn.onclick = () => {
        if (nurserySelected.has(i)) {
          if (nurserySelected.size > 1) nurserySelected.delete(i);
        } else {
          if (nurserySelected.size >= 3) {
            const first = nurserySelected.values().next().value;
            if (first !== undefined) nurserySelected.delete(first);
          }
          nurserySelected.add(i);
        }
        syncNurseryUi();
      };
      nurserySlotsEl.appendChild(btn);
    }
    syncNurseryUi();
    pushClimate();
  };

  nurseryMutInput.oninput = () => {
    nurseryMutation = Number(nurseryMutInput.value);
    nurseryMutVal.textContent = nurseryMutation.toFixed(2);
  };
  nurseryBareBtn.onclick = () => {
    nurseryBare = !nurseryBare;
    nurseryBareBtn.setAttribute("aria-pressed", String(nurseryBare));
    if (studioNursery) studioNursery.show.leaves = !nurseryBare;
  };
  document.getElementById("nursery-seed")!.onclick = () => {
    nurseryCustomParent = null;
    spawnNurseryCohort();
  };
  document.getElementById("nursery-breed")!.onclick = () => {
    if (!nurseryCohort) {
      spawnNurseryCohort();
      return;
    }
    const chosen = [...nurserySelected].map((i) => nurseryCohort!.genomes[i]).filter(Boolean);
    spawnNurseryCohort(chosen.length > 0 ? chosen : [nurseryCohort.genomes[0]]);
  };
  document.getElementById("nursery-copy")!.onclick = () => {
    if (!nurseryCohort) return;
    const winIdx = nurserySelected.values().next().value ?? 0;
    const dna = nurseryCohort.dnaCodes[winIdx];
    gardenCtrl.cultivarDna = dna;
    void navigator.clipboard?.writeText(dna).catch(() => undefined);
    nurseryNoteEl.textContent = `Copied ${dna.slice(0, 22)}… to Cultivar DNA & clipboard`;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };
  document.getElementById("nursery-plant")!.onclick = () => {
    if (!nurseryCohort || !biome) return;
    const winIdx = nurserySelected.values().next().value ?? 0;
    const dna = nurseryCohort.dnaCodes[winIdx];
    const spName = nurseryCohort.species[winIdx].name;
    gardenCtrl.cultivarDna = dna;
    gardenCtrl.tool = "Plant Tree";
    canvas.style.cursor = "crosshair";
    setStudioMode("biome", false);
    document.getElementById("biome-summary")!.textContent = `Ready to plant #${winIdx + 1} (${spName}, F${nurseryCohort.generation}): click anywhere on terrain.`;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };

  document.getElementById("ped-close")!.onclick = () => {
    pedigreeCardEl.hidden = true;
  };
  document.getElementById("ped-copy")!.onclick = () => {
    if (!activeInspected) return;
    const dna = activeInspected.record.dna;
    gardenCtrl.cultivarDna = dna;
    void navigator.clipboard?.writeText(dna).catch(() => undefined);
    pedTitleEl.textContent = `Copied ${activeInspected.species.name} DNA1`;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };
  document.getElementById("ped-breed")!.onclick = () => {
    if (!activeInspected) return;
    try {
      nurseryCustomParent = decodeDna(activeInspected.record.dna);
    } catch {
      nurseryCustomParent = speciesToGenome(activeInspected.species, activeInspected.record.seed);
    }
    const baseMatch = ALL_SPECIES.find((s) => s.name === activeInspected!.species.name);
    if (baseMatch) nurserySelA.value = baseMatch.name;
    pedigreeCardEl.hidden = true;
    setStudioMode("nursery", false);
  };

  const refCardEl = document.getElementById("ref-card")!;
  const refImgEl = document.getElementById("ref-img") as HTMLImageElement;
  const refTitleEl = document.getElementById("ref-title")!;
  const refMetaEl = document.getElementById("ref-meta")!;
  const refToggleBtn = document.getElementById("ref-toggle")!;
  refToggleBtn.onclick = () => {
    const collapsed = refCardEl.classList.toggle("collapsed");
    refToggleBtn.textContent = collapsed ? "Show" : "Hide";
  };

  const findStudioRef = (kind: "flora" | "rocks", id: string): string | undefined => {
    const slug = camelToKebab(id);
    return STUDIO_REFS[`../../${kind}/lab/references/${slug}.jpg`];
  };

  const syncRefCard = () => {
    if (state.studio === "biome" || state.studio === "nursery") {
      refCardEl.hidden = true;
      return;
    }
    if (state.studio === "flora") {
      const sp = FLORA_SPECIES[state.floraSpecies as keyof typeof FLORA_SPECIES] ?? ALL_FLORA_SPECIES[0];
      const url = findStudioRef("flora", sp.id);
      refTitleEl.textContent = sp.name;
      refMetaEl.textContent = `${sp.latin} · ${sp.archetype} · h ${(sp.height * 100).toFixed(0)} cm · ${sp.season}`;
      if (url) {
        refImgEl.src = url;
        refImgEl.hidden = false;
      } else {
        refImgEl.hidden = true;
      }
      refCardEl.hidden = false;
      return;
    }
    const sp = ROCK_SPECIES[state.rockSpecies as keyof typeof ROCK_SPECIES] ?? ROCK_SPECIES.graniteErratic;
    const url = findStudioRef("rocks", sp.id);
    refTitleEl.textContent = sp.name;
    refMetaEl.textContent = `${sp.archetype} · h ${sp.height.toFixed(1)} m · r ${sp.radius.toFixed(1)} m · strata ${sp.strataFreq.toFixed(1)}`;
    if (url) {
      refImgEl.src = url;
      refImgEl.hidden = false;
    } else {
      refImgEl.hidden = true;
    }
    refCardEl.hidden = false;
  };

  const rebuildStudioSpecimen = (autoSeason = true) => {
    if (studioFlora) {
      studioGroup.remove(studioFlora.object);
      studioFlora.dispose();
      studioFlora = null;
    }
    if (studioRocks) {
      studioGroup.remove(studioRocks.object);
      studioRocks.dispose();
      studioRocks = null;
    }
    if (studioNursery) {
      studioGroup.remove(studioNursery.object);
      studioNursery.dispose();
      studioNursery = null;
    }

    if (state.studio === "nursery") {
      studioTrunk.visible = false;
      studioWater.visible = false;
      uStudioEnv.value.z = 0;
      uStudioEnv.value.w = 2.4;
      spawnNurseryCohort();
      document.getElementById("biome-summary")!.textContent = `DNA Nursery · 9 cultivars (${nurseryCohort?.species[0].architecture ?? "tree"})`;
    } else if (state.studio === "flora") {
      const sp = FLORA_SPECIES[state.floraSpecies as keyof typeof FLORA_SPECIES] ?? ALL_FLORA_SPECIES[0];
      const spIdx = Math.max(0, ALL_FLORA_SPECIES.findIndex((s) => s.id === sp.id));
      if (autoSeason && !query.has("day")) {
        if (sp.season === "vernal") state.day = 115;
        else if (sp.season === "heather") state.day = 225;
        else if (sp.season === "autumnFungi") state.day = 260;
        else state.day = 172;
        state.season = seasonPresetForDay(state.day);
      }

      const isHosted = sp.archetype === "bracket" || sp.archetype === "epiphyte";
      studioTrunk.visible = isHosted;
      studioWater.visible = false;
      uStudioEnv.value.z = 0;
      uStudioEnv.value.w = Math.max(0.6, sp.radius * 1.6);

      const n = 11;
      const arr = new Float32Array(n * FLORA_STRIDE);
      for (let i = 0; i < n; i++) {
        const o = i * FLORA_STRIDE;
        if (isHosted) {
          const az = i === 0 ? 0 : ((i - 1) / (n - 1) - 0.5) * 2.2;
          const distTrunk = 0.295;
          arr[o] = Math.sin(az) * distTrunk;
          arr[o + 1] = i === 0 ? 1.05 : 0.48 + ((i * 0.37) % 1.45);
          arr[o + 2] = Math.cos(az) * distTrunk;
          arr[o + 3] = spIdx;
          const sc = i === 0 ? 1.35 : 0.85 + ((i * 23) % 4) * 0.1;
          arr[o + 4] = sp.height * sc;
          arr[o + 5] = sp.radius * sc;
          arr[o + 6] = az;
          arr[o + 7] = 101 + i * 97;
        } else {
          const ang = (i / Math.max(1, n - 1)) * Math.PI * 2 + (i % 3) * 0.24;
          const ringR = i === 0 ? 0 : (0.85 + (i % 3) * 0.42) * Math.max(0.55, sp.radius * 2.1);
          arr[o] = Math.cos(ang) * ringR;
          arr[o + 1] = 0;
          arr[o + 2] = Math.sin(ang) * ringR;
          arr[o + 3] = spIdx;
          const sc = i === 0 ? 1.2 : 0.78 + ((i * 17) % 5) * 0.11;
          arr[o + 4] = sp.height * sc;
          arr[o + 5] = sp.radius * sc;
          arr[o + 6] = (i * 1.37) % (Math.PI * 2);
          arr[o + 7] = 211 + i * 131;
        }
      }

      studioFlora = createFlora({
        photographed: true,
        instances: arr,
        species: ALL_FLORA_SPECIES,
        detail: detailState.flora,
        world: {
          height: () => ({ height: float(0), normal: vec3(0, 1, 0) }),
          sun: () => float(1),
          sky: () => float(1),
          air: (c, p) => studioAtmosphere.air(c, p),
        },
      });
      studioGroup.add(studioFlora.object);
      document.getElementById("biome-summary")!.textContent = `${sp.name} (${sp.latin}) · ${sp.archetype}`;
    } else if (state.studio === "rocks") {
      const sp = ROCK_SPECIES[state.rockSpecies as keyof typeof ROCK_SPECIES] ?? ROCK_SPECIES.graniteErratic;
      const allRocks = Object.values(ROCK_SPECIES);
      const spIdx = Math.max(0, allRocks.findIndex((s) => s.id === sp.id));
      studioTrunk.visible = false;
      uStudioEnv.value.z = 1;
      uStudioEnv.value.w = Math.max(1.2, sp.radius * 1.4);

      const slots: [number, number, number, number][] =
        sp.archetype === "cliff"
          ? [
              [0, -1.4, 1.12, 0.06],
              [-4.2, -2.5, 0.85, -0.42],
              [4.1, -2.3, 0.82, 0.48],
              [-7.5, -5.2, 0.7, -0.8],
              [7.2, -4.9, 0.68, 0.75],
            ]
          : sp.archetype === "erratic"
            ? [
                [0, 0, 1.15, 0.4],
                [-3.4, -1.9, 0.82, 1.7],
                [3.3, -1.6, 0.78, 3.1],
                [-1.8, -4.6, 0.68, 4.9],
                [2.4, -4.8, 0.65, 0.9],
              ]
            : [
                [0, 0.1, 1.2, 0.3],
                [-1.7, -0.7, 1.05, 1.6],
                [1.8, -0.5, 1.08, 2.7],
                [-0.9, 1.25, 0.95, 4.2],
                [1.1, 1.15, 0.92, 5.1],
                [-3.2, -2.1, 0.85, 0.9],
                [3.3, -2.0, 0.88, 3.6],
              ];
      const arr = new Float32Array(slots.length * ROCK_STRIDE);
      for (let i = 0; i < slots.length; i++) {
        const [x, z, sc, yaw] = slots[i];
        const o = i * ROCK_STRIDE;
        arr[o] = x;
        arr[o + 1] = 0;
        arr[o + 2] = z;
        arr[o + 3] = spIdx;
        arr[o + 4] = sp.height * sc;
        arr[o + 5] = sp.radius * sc;
        arr[o + 6] = yaw;
        arr[o + 7] = 503 + i * 173;
      }

      studioRocks = createRocks({
        instances: arr,
        species: allRocks,
        detail: detailState.rocks,
        world: {
          ground: () => float(0),
          sun: () => float(1),
          sky: () => float(1),
          air: (c, p) => studioAtmosphere.air(c, p),
        },
      });
      studioGroup.add(studioRocks.object);
      document.getElementById("biome-summary")!.textContent = `${sp.name} · ${sp.archetype}`;
    }
    syncRefCard();
    pushClimate();
  };

  const applyViewPose = (viewId: string) => {
    if (state.studio === "flora") {
      const key = (viewId in FLORA_VIEW_STOPS ? viewId : "specimen") as FloraViewId;
      state.floraView = key;
      const [x, z, eye, yaw, pitch] = FLORA_VIEW_STOPS[key].pose;
      cam.x = x;
      cam.z = z;
      cam.eye = eye;
      cam.yaw = yaw;
      cam.pitch = pitch;
      syncSegButtons();
      return;
    }
    if (state.studio === "rocks") {
      const key = (viewId in ROCK_VIEW_STOPS ? viewId : "outcrop") as RockViewId;
      state.rockView = key;
      const [x, z, eye, yaw, pitch] = ROCK_VIEW_STOPS[key].pose;
      cam.x = x;
      cam.z = z;
      cam.eye = eye;
      cam.yaw = yaw;
      cam.pitch = pitch;
      pushClimate();
      syncSegButtons();
      return;
    }
    if (state.studio === "nursery") {
      const key = (viewId in NURSERY_VIEW_STOPS ? viewId : "overview") as NurseryViewId;
      state.nurseryView = key;
      const [x, z, eye, yaw, pitch] = NURSERY_VIEW_STOPS[key].pose;
      cam.x = x;
      cam.z = z;
      cam.eye = eye;
      cam.yaw = yaw;
      cam.pitch = pitch;
      syncSegButtons();
      return;
    }
    if (!biome) return;
    const key = (viewId in VIEW_STOPS ? viewId : "vista") as ViewId;
    state.view = key;
    const [x, z, eye, yaw, pitch] = VIEW_STOPS[key].pose(biome);
    cam.x = x;
    cam.z = z;
    cam.eye = eye;
    cam.yaw = yaw;
    cam.pitch = pitch;
    syncSegButtons();
  };

  const pushClimate = () => {
    const dir = evalSolarDirection(DEFAULT_CLIMATE.latitude, state.day, state.hour);
    const sunVec = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    Object.assign(studioAtmosphere.options, {
      ...DEFAULT_CLIMATE.atmosphere,
      turbidity: state.turbidity,
      hazeDensity: state.hazeDensity,
    });
    studioAtmosphere.update(sunVec);
    const { sunTint, shadeTint } = evalDaylightTints(dir, {
      ...DEFAULT_CLIMATE.atmosphere,
      turbidity: state.turbidity,
      hazeDensity: state.hazeDensity,
    });
    const wind = windVectorFrom(state.windHeading, state.windSpeed);
    scene.background = null;
    uStudioSun.value.copy(sunVec);
    uStudioSunTint.value.set(sunTint[0], sunTint[1], sunTint[2]);
    uStudioShadeTint.value.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    uStudioEnv.value.x = state.wetness;
    uStudioEnv.value.y = state.snow;

    if (studioFlora) {
      studioFlora.environment.sun.copy(sunVec);
      studioFlora.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      studioFlora.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      studioFlora.environment.wind.set(wind[0], wind[1], wind[2]);
      studioFlora.environment.day = state.day;
      studioFlora.environment.wetness = state.wetness;
      studioFlora.environment.snow = state.snow;
    }
    if (studioRocks) {
      const rSp = ROCK_SPECIES[state.rockSpecies as keyof typeof ROCK_SPECIES] ?? ROCK_SPECIES.graniteErratic;
      const wetRing = state.studio === "rocks" && (state.rockView === "shoreline" || rSp.archetype === "cobble");
      studioWater.visible = wetRing;
      studioRocks.environment.sun.copy(sunVec);
      studioRocks.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      studioRocks.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      studioRocks.environment.moss = 1.0;
      studioRocks.environment.lichen = state.lichen;
      studioRocks.environment.wetness = state.wetness;
      studioRocks.environment.snow = state.snow;
      studioRocks.environment.waterLevel = wetRing ? 0.03 : -999;
    }
    if (studioNursery) {
      studioNursery.environment.sun.copy(sunVec);
      studioNursery.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      studioNursery.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      studioNursery.environment.wind.set(wind[0], wind[1], wind[2]);
      studioNursery.environment.day = state.day;
      studioNursery.environment.wetness = state.wetness;
      studioNursery.environment.snow = state.snow;
      studioNursery.style.lichen = state.lichen;
    }

    biome?.setClimate({
      hour: state.hour,
      day: state.day,
      windSpeed: state.windSpeed,
      windHeading: state.windHeading,
      wetness: state.wetness,
      snow: state.snow,
      drought: state.drought,
      cloudCover: state.cloudCover,
      lichen: state.lichen,
      atmosphere: {
        ...DEFAULT_CLIMATE.atmosphere,
        turbidity: state.turbidity,
        hazeDensity: state.hazeDensity,
      },
    });
  };

  let syncInspector = () => {};

  const loadBiome = (
    recipeId: BiomeRecipeId | BiomeRecipe,
    keepView = false,
    preSolved?: { baseGrid: SubstrateGrid; solved: SolvedBiome },
  ) => {
    if (biome) {
      postPipeline.setShadows(null);
      scene.remove(biome.object);
      biome.dispose();
    }
    const rec = typeof recipeId === "string" ? BIOME_RECIPES[recipeId] : recipeId;
    state.recipe = rec.id;
    if (!keepView && !query.has("day") && rec.climate.day !== undefined) state.day = rec.climate.day;
    if (!keepView && !query.has("hour") && rec.climate.hour !== undefined) state.hour = rec.climate.hour;
    if (!keepView && !query.has("snow")) state.snow = rec.climate.snow ?? DEFAULT_CLIMATE.snow;
    if (!keepView) {
      state.wetness = rec.climate.wetness ?? DEFAULT_CLIMATE.wetness;
      state.drought = rec.climate.drought ?? DEFAULT_CLIMATE.drought;
      state.cloudCover = rec.climate.cloudCover ?? DEFAULT_CLIMATE.cloudCover;
      state.lichen = rec.climate.lichen ?? DEFAULT_CLIMATE.lichen;
      if (!query.has("wind")) state.windSpeed = rec.climate.windSpeed ?? DEFAULT_CLIMATE.windSpeed;
      state.windHeading = rec.climate.windHeading ?? DEFAULT_CLIMATE.windHeading;
      state.turbidity = rec.climate.atmosphere?.turbidity ?? DEFAULT_CLIMATE.atmosphere.turbidity;
      state.hazeDensity = rec.climate.atmosphere?.hazeDensity ?? DEFAULT_CLIMATE.atmosphere.hazeDensity;
    }
    state.season = seasonPresetForDay(state.day);

    biome = createBiome({
      recipe: rec,
      look: state.look,
      growthModel: state.growthModel,
      ...(bakedPineEnabled() ? { scans: { bakedPineShoots: true } } : {}),
      detail: detailState,
      occlusion: state.occlusion,
      preSolved,
      climate: {
        hour: state.hour,
        day: state.day,
        windSpeed: state.windSpeed,
        windHeading: state.windHeading,
        wetness: state.wetness,
        snow: state.snow,
        drought: state.drought,
        cloudCover: state.cloudCover,
        lichen: state.lichen,
        atmosphere: {
          ...DEFAULT_CLIMATE.atmosphere,
          ...(rec.climate.atmosphere ?? {}),
          turbidity: state.turbidity,
          hazeDensity: state.hazeDensity,
        },
      },
    });
    scene.add(biome.object);
    for (const a of FLORA_ARCHETYPES) biome.flora.show[a] = floraShow[a];
    for (const a of ROCK_ARCHETYPES) biome.rocks.show[a] = rockShow[a];
    if (biome.water) biome.water.mesh.visible = state.showWater;
    document.getElementById("biome-summary")!.textContent = rec.subtitle;
    if (!keepView) applyViewPose(state.view);
    syncSegButtons();
    syncInspector();
  };

  let solveWorker: Worker | null = null;
  let solveSeq = 0;
  let solvingTitle: string | null = null;
  const pendingSolves = new Map<number, (payload: { baseGrid: SubstrateGrid; solved: SolvedBiome } | null) => void>();

  const getSolveWorker = (): Worker | null => {
    if (solveWorker || typeof Worker === "undefined") return solveWorker;
    try {
      solveWorker = new Worker(new URL("./solve-worker.ts", import.meta.url), { type: "module" });
      solveWorker.onmessage = (ev: MessageEvent<{ seq: number; baseGrid: SubstrateGrid; solved: SolvedBiome }>) => {
        const res = ev.data;
        const cb = pendingSolves.get(res.seq);
        pendingSolves.delete(res.seq);
        if (cb) cb(res.seq === solveSeq ? { baseGrid: res.baseGrid, solved: res.solved } : null);
      };
      solveWorker.onerror = () => {
        for (const [, cb] of pendingSolves) cb(null);
        pendingSolves.clear();
        solveWorker?.terminate();
        solveWorker = null;
      };
    } catch {
      solveWorker = null;
    }
    return solveWorker;
  };

  const loadBiomeAsync = async (recipeId: BiomeRecipeId, keepView = false): Promise<void> => {
    const rec = BIOME_RECIPES[recipeId];
    const nextDay = !keepView && !query.has("day") && rec.climate.day !== undefined ? rec.climate.day : state.day;
    const seq = ++solveSeq;
    const worker = getSolveWorker();
    if (!worker) {
      loadBiome(recipeId, keepView);
      return;
    }
    solvingTitle = rec.title;
    document.getElementById("biome-summary")!.textContent = `Solving ${rec.title}…`;
    const solvedPayload = await new Promise<{ baseGrid: SubstrateGrid; solved: SolvedBiome } | null>((resolveSolve) => {
      pendingSolves.set(seq, resolveSolve);
      worker.postMessage({ seq, recipeId, side: rec.defaultSide, day: nextDay });
    });
    if (seq !== solveSeq) return;
    solvingTitle = null;
    if (solvedPayload) {
      loadBiome(recipeId, keepView, solvedPayload);
    } else {
      loadBiome(recipeId, keepView);
    }
  };

  // ---- Top Bar Controls ----
  const studioHost = document.getElementById("studio-mode")!;
  const biomesHost = document.getElementById("biomes")!;
  const viewsHost = document.getElementById("views")!;
  const hoursHost = document.getElementById("hours")!;

  const rebuildTopSegments = () => {
    biomesHost.innerHTML = "";
    viewsHost.innerHTML = "";

    if (state.studio === "biome") {
      for (const id of Object.keys(BIOME_RECIPES) as BiomeRecipeId[]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = BIOME_RECIPES[id].shortTitle ?? BIOME_RECIPES[id].title;
        btn.dataset.id = id;
        btn.onclick = () => void loadBiomeAsync(id, false);
        biomesHost.appendChild(btn);
      }
      for (const id of Object.keys(VIEW_STOPS) as ViewId[]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = VIEW_STOPS[id].label;
        btn.dataset.id = id;
        btn.onclick = () => applyViewPose(id);
        viewsHost.appendChild(btn);
      }
    } else if (state.studio === "flora") {
      for (const id of FEATURED_FLORA) {
        const sp = FLORA_SPECIES[id];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = sp.name.split(" (")[0];
        btn.dataset.id = id;
        btn.onclick = () => {
          state.floraSpecies = id;
          rebuildStudioSpecimen(true);
          syncSegButtons();
          gui.controllersRecursive().forEach((c) => c.updateDisplay());
        };
        biomesHost.appendChild(btn);
      }
      for (const id of Object.keys(FLORA_VIEW_STOPS) as FloraViewId[]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = FLORA_VIEW_STOPS[id].label;
        btn.dataset.id = id;
        btn.onclick = () => applyViewPose(id);
        viewsHost.appendChild(btn);
      }
    } else if (state.studio === "nursery") {
      for (const id of Object.keys(NURSERY_VIEW_STOPS) as NurseryViewId[]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = NURSERY_VIEW_STOPS[id].label;
        btn.dataset.id = id;
        btn.onclick = () => applyViewPose(id);
        viewsHost.appendChild(btn);
      }
    } else {
      for (const id of FEATURED_ROCKS) {
        const sp = ROCK_SPECIES[id];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = sp.name.split(" (")[0];
        btn.dataset.id = id;
        btn.onclick = () => {
          state.rockSpecies = id;
          rebuildStudioSpecimen(false);
          syncSegButtons();
          gui.controllersRecursive().forEach((c) => c.updateDisplay());
        };
        biomesHost.appendChild(btn);
      }
      for (const id of Object.keys(ROCK_VIEW_STOPS) as RockViewId[]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = ROCK_VIEW_STOPS[id].label;
        btn.dataset.id = id;
        btn.onclick = () => applyViewPose(id);
        viewsHost.appendChild(btn);
      }
    }
    syncSegButtons();
  };

  const setStudioMode = (mode: StudioMode, keepView = false) => {
    state.studio = mode;
    if (biome) biome.object.visible = mode === "biome";
    studioGroup.visible = mode !== "biome";
    if (mode !== "biome") pedigreeCardEl.hidden = true;
    rebuildTopSegments();
    if (mode === "biome") {
      scene.background = null;
      refCardEl.hidden = true;
      nurseryPanelEl.hidden = true;
      if (biome) document.getElementById("biome-summary")!.textContent = biome.recipe.subtitle;
      if (!keepView) applyViewPose(state.view);
    } else {
      rebuildStudioSpecimen(true);
      syncNurseryUi();
      if (!keepView) applyViewPose(mode === "flora" ? state.floraView : mode === "nursery" ? state.nurseryView : state.rockView);
    }
    syncSegButtons();
  };

  studioHost.querySelectorAll("button").forEach((b) => {
    (b as HTMLButtonElement).onclick = () => {
      const m = ((b as HTMLButtonElement).dataset.studio ?? "biome") as StudioMode;
      setStudioMode(m, false);
    };
  });

  const barEl = document.getElementById("bar")!;
  const syncBarHeight = () => {
    document.documentElement.style.setProperty("--bar-bottom", `${Math.ceil(barEl.getBoundingClientRect().bottom + 10)}px`);
  };
  new ResizeObserver(syncBarHeight).observe(barEl);
  syncBarHeight();
  rebuildTopSegments();

  for (const [label, hourVal] of HOUR_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.dataset.hour = String(hourVal);
    btn.onclick = () => {
      state.hour = hourVal;
      pushClimate();
      syncSegButtons();
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
    };
    hoursHost.appendChild(btn);
  }

  function syncSegButtons() {
    studioHost.querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-pressed", String((b as HTMLButtonElement).dataset.studio === state.studio));
    });
    biomesHost.querySelectorAll("button").forEach((b) => {
      const targetId =
        state.studio === "biome" ? state.recipe : state.studio === "flora" ? state.floraSpecies : state.rockSpecies;
      b.setAttribute("aria-pressed", String(b.dataset.id === targetId));
    });
    viewsHost.querySelectorAll("button").forEach((b) => {
      const targetView =
        state.studio === "biome"
          ? state.view
          : state.studio === "flora"
            ? state.floraView
            : state.studio === "nursery"
              ? state.nurseryView
              : state.rockView;
      b.setAttribute("aria-pressed", String(b.dataset.id === targetView));
    });
    hoursHost.querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-pressed", String(Math.abs(Number(b.dataset.hour) - state.hour) < 0.25));
    });
  }

  const bareBtn = document.getElementById("bare")!;
  bareBtn.onclick = () => {
    const on = document.body.classList.toggle("bare");
    bareBtn.setAttribute("aria-pressed", String(on));
  };

  // ---- lil-gui Inspector ----
  const gui = new GUI({ container: document.getElementById("gui-host")! });
  syncInspector = () => gui.controllersRecursive().forEach((c) => c.updateDisplay());
  const envFolder = gui.addFolder("Light & Season");
  envFolder.add(state, "hour", 5.2, 20.5, 0.05).name("Solar hour").onChange(() => {
    pushClimate();
    syncSegButtons();
  });
  envFolder.add(state, "day", 1, 365, 1).name("Day of year").onChange(() => {
    state.season = seasonPresetForDay(state.day);
    pushClimate();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  });
  envFolder.add(state, "season", Object.keys(SEASON_DAYS)).name("Season preset").onChange((k: string) => {
    state.day = SEASON_DAYS[k] ?? 172;
    state.season = seasonPresetForDay(state.day);
    state.snow = k === "Winter" ? 0.78 : (BIOME_RECIPES[state.recipe].climate.snow ?? 0);
    pushClimate();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  });
  envFolder.add(state, "windSpeed", 0, 18, 0.2).name("Wind (m/s)").onChange(pushClimate);
  envFolder.add(state, "windHeading", 0, 360, 1).name("Wind heading").onChange(pushClimate);
  envFolder.add(state, "wetness", 0, 1, 0.02).name("Wetness / dew").onChange(pushClimate);
  envFolder.add(state, "snow", 0, 1, 0.02).name("Snow cover").onChange(pushClimate);
  envFolder.add(state, "drought", 0, 1, 0.02).name("Summer drought").onChange(pushClimate);
  envFolder.add(state, "cloudCover", 0, 1, 0.02).name("Cloud shadows").onChange(pushClimate);
  envFolder.add(state, "lichen", 0, 1, 0.02).name("Bark lichen").onChange(pushClimate);

  const cbtActions = {
    brushKind: "auto" as "auto" | NonNullable<DeformationStampInput["kind"]>,
    stampAhead: () => {
      if (!biome) return;
      const fx = cam.x - Math.sin(cam.yaw) * 3.2;
      const fz = cam.z - Math.cos(cam.yaw) * 3.2;
      const autoKind =
        biome.stats.snow > 0.35
          ? "snow"
          : biome.recipe.terrain === "coastal-dunes" || biome.recipe.terrain === "palm-lagoon"
            ? "sand"
            : "mud";
      biome.stampDeformation({
        x: fx,
        z: fz,
        radius: 0.55,
        depth: 0.14,
        dirX: -Math.sin(cam.yaw),
        dirZ: -Math.cos(cam.yaw),
        kind: cbtActions.brushKind === "auto" ? autoKind : cbtActions.brushKind,
      });
    },
    clearDeformations: () => {
      biome?.clearDeformations();
    },
  };

  const pushLod = (patch: BiomeQualityPreset | BiomeDetailPatch) => {
    detailState = resolveBiomeDetail(detailState, patch);
    biome?.setDetail(patch);
    if (studioFlora) Object.assign(studioFlora.detail, detailState.flora);
    if (studioRocks) Object.assign(studioRocks.detail, detailState.rocks);
    syncLodCtrl();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  };

  const pipelineFolder = gui.addFolder("Quality & Pipeline");
  pipelineFolder.add(lodCtrl, "preset", [...BIOME_QUALITY_PRESETS, "custom"]).name("Preset").onChange((v: string) => {
    if (v !== "custom") pushLod(v as BiomeQualityPreset);
  });
  pipelineFolder.add(lodCtrl, "terrainMode", [...TERRAIN_MODES]).name("Terrain").onChange((v: TerrainMode) => pushLod({ modes: { terrain: v } }));
  pipelineFolder.add(lodCtrl, "rockMode", [...ROCK_MODES]).name("Rocks").onChange((v: RockMode) => pushLod({ modes: { rocks: v } }));
  pipelineFolder.add(lodCtrl, "shadowMode", [...SHADOW_MODES]).name("Shadows").onChange((v: ShadowMode) => pushLod({ modes: { shadows: v } }));
  pipelineFolder.add(lodCtrl, "postMode", [...POST_MODES]).name("Post").onChange((v: PostMode) => pushLod({ modes: { post: v } }));
  pipelineFolder.add(cbtActions, "stampAhead").name("Stamp crater ahead");
  pipelineFolder.add(cbtActions, "clearDeformations").name("Clear deformations");

  const airFolder = gui.addFolder("Atmosphere");
  airFolder.add(state, "turbidity", 1, 10, 0.1).name("Turbidity").onChange(pushClimate);
  airFolder.add(state, "hazeDensity", 0, 3.5, 0.05).name("Haze density").onChange(pushClimate);
  airFolder.add(state, "showWater").name("Water surface").onChange((v: boolean) => {
    if (biome?.water) biome.water.mesh.visible = v;
  });
  airFolder.close();

  const advFolder = gui.addFolder("Advanced & Debug");
  advFolder.close();

  const treesAdvFolder = advFolder.addFolder("Trees & Legacy Growers");
  treesAdvFolder.add(state, "look", [...TREE_LOOKS]).name("Tree look").onChange(() => {
    loadBiome(state.recipe, true);
  });
  treesAdvFolder.add(state, "growthModel", ["cambium", "classic", "seasonal"]).name("Tree growth").onChange((m: TreeGrowthModel) => {
    const url = new URL(location.href);
    if (m !== "cambium") url.searchParams.set("growth", m);
    else url.searchParams.delete("growth");
    history.replaceState(null, "", url);
    loadBiome(state.recipe, true);
    if (state.studio === "nursery") rebuildStudioSpecimen(false);
  });
  treesAdvFolder.add(state, "occlusion", [...OCCLUSION_MODES]).name("Hi-Z occlusion").onChange((m: OcclusionMode) => {
    pushLod({ trees: { occlusion: m } });
  });
  treesAdvFolder.add(lodCtrl, "treeFarMode", [...FAR_MODES]).name("Tree far mode").onChange((v: FarMode) => pushLod({ trees: { farMode: v } }));
  treesAdvFolder.add(lodCtrl, "treeNearPx", 80, 500, 5).name("Tree near (px)").onChange((v: number) => pushLod({ trees: { nearPx: v } }));
  treesAdvFolder.add(lodCtrl, "treeFarPx", 24, 220, 2).name("Tree far (px)").onChange((v: number) => pushLod({ trees: { farPx: v } }));
  treesAdvFolder.add(lodCtrl, "treeImpostorPx", 8, 140, 2).name("Impostor (px)").onChange((v: number) => pushLod({ trees: { impostorPx: v } }));
  treesAdvFolder.add(lodCtrl, "treeRange", 400, 5000, 100).name("Tree max range (m)").onChange((v: number) => pushLod({ trees: { range: v } }));
  treesAdvFolder.add(lodCtrl, "treeWindMode", [...WIND_MODES]).name("Tree wind").onChange((v: (typeof WIND_MODES)[number]) => pushLod({ trees: { windMode: v } }));
  treesAdvFolder.add(lodCtrl, "treeStochasticBark").name("Stochastic bark").onChange((v: boolean) => pushLod({ trees: { stochasticBark: v } }));
  treesAdvFolder.add(lodCtrl, "treeFootDetailDist", 0, 200, 5).name("Root flare dist (m)").onChange((v: number) => pushLod({ trees: { footDetailDist: v } }));
  treesAdvFolder.close();

  const lodFolder = advFolder.addFolder("Grass, Flora & Rocks LOD");
  lodFolder.add(lodCtrl, "grassAmount", 0.1, 1.0, 0.05).name("Grass density").onChange((v: number) => pushLod({ grass: { amount: v } }));
  lodFolder.add(lodCtrl, "grassTufts").name("Grass tufts").onChange((v: boolean) => pushLod({ grass: { tufts: v } }));
  lodFolder.add(lodCtrl, "grassFineLeaves").name("Grass fine leaves").onChange((v: boolean) => pushLod({ grass: { fineLeaves: v } }));
  lodFolder.add(lodCtrl, "grassLeafShadows").name("Grass leaf shadows").onChange((v: boolean) => pushLod({ grass: { leafShadows: v } }));
  lodFolder.add(lodCtrl, "grassHorizonCull").name("Grass horizon cull").onChange((v: boolean) => pushLod({ grass: { distance: { horizonCull: v } } }));
  lodFolder.add(lodCtrl, "grassHorizonLod").name("Grass 84m horizon").onChange((v: boolean) => pushLod({ grass: { distance: { horizonLod: v } } }));
  lodFolder.add(lodCtrl, "grassHexGround").name("Grass hex ground").onChange((v: boolean) => pushLod({ grass: { distance: { hexGround: v } } }));
  lodFolder.add(lodCtrl, "grassWindSheen").name("Grass wind sheen").onChange((v: boolean) => pushLod({ grass: { distance: { windSheen: v } } }));
  lodFolder.add(lodCtrl, "grassReachScale", 0.35, 1.05, 0.02).name("Grass reach scale").onChange((v: number) => pushLod({ grass: { transitions: { reachScale: v } } }));
  lodFolder.add(lodCtrl, "floraRangeScale", 0.2, 2.5, 0.05).name("Flora range x").onChange((v: number) => pushLod({ flora: { rangeScale: v } }));
  lodFolder.add(lodCtrl, "floraDensityScale", 0.1, 1.0, 0.05).name("Flora density").onChange((v: number) => pushLod({ flora: { densityScale: v } }));
  lodFolder.add(lodCtrl, "floraFrustumCull").name("Flora frustum cull").onChange((v: boolean) => pushLod({ flora: { frustumCull: v } }));
  lodFolder.add(lodCtrl, "floraLodDistance", 6, 80, 1).name("Flora LOD dist (m)").onChange((v: number) => pushLod({ flora: { lodDistance: v } }));
  lodFolder.add(lodCtrl, "rockRangeScale", 0.2, 2.5, 0.05).name("Rock range x").onChange((v: number) => pushLod({ rocks: { rangeScale: v } }));
  lodFolder.add(lodCtrl, "rockDepthPrepass").name("Rock depth prepass").onChange((v: boolean) => pushLod({ rocks: { depthPrepass: v } }));
  lodFolder.add(lodCtrl, "rockLodDistance", 15, 160, 2).name("Rock LOD dist (m)").onChange((v: number) => pushLod({ rocks: { lodDistance: v } }));
  lodFolder.close();

  const clusterFolder = advFolder.addFolder("Cluster Debug & Tuning");
  clusterFolder.add(lodCtrl, "clusterVoxelTrees").name("Nanite voxel far trees").onChange((v: boolean) => pushLod({ clusters: { voxelTrees: v } }));
  clusterFolder.add(lodCtrl, "clusterVoxelHandoffDist", 28, 220, 2).name("Voxel handoff (m)").onChange((v: number) => pushLod({ clusters: { voxelHandoffDist: v } }));
  clusterFolder.add(lodCtrl, "clusterDebugMode", [...CLUSTER_DEBUG_MODES]).name("Debug view").onChange((v: ClusterDebugMode) => pushLod({ clusters: { debugMode: v } }));
  clusterFolder.add(lodCtrl, "clusterTau", 0.25, 4.0, 0.05).name("LOD threshold (px)").onChange((v: number) => pushLod({ clusters: { tau: v } }));
  clusterFolder.add(lodCtrl, "clusterShadowErrorTexels", 0.5, 4.0, 0.1).name("Shadow error (texels)").onChange((v: number) => pushLod({ clusters: { shadowErrorTexels: v } }));
  clusterFolder.add(lodCtrl, "clusterEnableHiZ").name("2-pass Hi-Z").onChange((v: boolean) => pushLod({ clusters: { enableHiZ: v } }));
  clusterFolder.add(lodCtrl, "clusterSwThresholdPx", 0, 96, 4).name("SW threshold (px)").onChange((v: number) => pushLod({ clusters: { swThresholdPx: v } }));
  clusterFolder.add(lodCtrl, "clusterForceHwOnly").name("Force Tier-B HW").onChange((v: boolean) => pushLod({ clusters: { forceHwOnly: v } }));
  clusterFolder.add(lodCtrl, "clusterFreezeCulling").name("Freeze culling cam").onChange((v: boolean) => pushLod({ clusters: { freezeCulling: v } }));
  clusterFolder.close();

  const cbtFolder = advFolder.addFolder("CBT Debug & Tuning");
  cbtFolder.add(lodCtrl, "cbtDebugMode", [...CBT_DEBUG_MODES]).name("Debug view").onChange((v: CbtDebugMode) => pushLod({ cbt: { debugMode: v } }));
  cbtFolder.add(lodCtrl, "cbtTargetEdgePx", 1.0, 16.0, 0.25).name("Target edge (px)").onChange((v: number) => pushLod({ cbt: { targetEdgePx: v } }));
  cbtFolder.add(lodCtrl, "cbtMaxDepth", 10, 24, 1).name("Max LEB depth").onChange((v: number) => pushLod({ cbt: { maxDepth: v } }));
  cbtFolder.add(lodCtrl, "cbtDisplacementScale", 0.0, 1.5, 0.05).name("Micro-displacement").onChange((v: number) => pushLod({ cbt: { displacementScale: v } }));
  cbtFolder.add(lodCtrl, "cbtEnableHiZ").name("Hi-Z pruning").onChange((v: boolean) => pushLod({ cbt: { enableHiZ: v } }));
  cbtFolder.add(lodCtrl, "cbtForceTierB").name("Force Tier-B reduce").onChange((v: boolean) => pushLod({ cbt: { forceTierB: v } }));
  cbtFolder.add(lodCtrl, "cbtFreezeSubdivision").name("Freeze subdivision").onChange((v: boolean) => pushLod({ cbt: { freezeSubdivision: v } }));
  cbtFolder.add(cbtActions, "brushKind", ["auto", "sand", "mud", "loam", "snow"]).name("Stamp brush");
  cbtFolder.close();

  const vsmFolder = advFolder.addFolder("VSM 16K Virtual Shadows");
  vsmFolder.add(lodCtrl, "vsmDynamicMode", [...VSM_DYNAMIC_MODES]).name("Dynamic foliage").onChange((v: VsmDynamicMode) => pushLod({ vsm: { dynamicMode: v } }));
  vsmFolder.add(lodCtrl, "vsmDebugMode", [...VSM_DEBUG_MODES]).name("Debug view").onChange((v: VsmDebugMode) => pushLod({ vsm: { debugMode: v } }));
  vsmFolder.add(lodCtrl, "vsmCanopyTransmittance").name("Canopy transmittance").onChange((v: boolean) => pushLod({ vsm: { canopyTransmittance: v } }));
  vsmFolder.add(lodCtrl, "vsmFreezePages").name("Freeze pages").onChange((v: boolean) => pushLod({ vsm: { freezePages: v } }));
  vsmFolder.add(lodCtrl, "vsmForceTierB").name("Force Tier-B mark").onChange((v: boolean) => pushLod({ vsm: { forceTierB: v } }));
  vsmFolder.add(lodCtrl, "vsmMaxDirtyPagesPerFrame", 4, 192, 4).name("Max dirty pages").onChange((v: number) => pushLod({ vsm: { maxDirtyPagesPerFrame: v } }));
  vsmFolder.add({ invalidate: () => biome?.vsm.invalidateAll() }, "invalidate").name("Invalidate VSM cache");
  vsmFolder.close();

  const postFolder = advFolder.addFolder("Post Fine-Tuning");
  postFolder.add(postCtrl, "toneMapping", [...TONE_MAP_MODES]).name("Tone mapping").onChange((v: ToneMapMode) => pushLod({ post: { toneMapping: v } }));
  postFolder.add(postCtrl, "autoExposure").name("Auto-exposure").onChange((v: boolean) => pushLod({ post: { autoExposure: v } }));
  postFolder.add(postCtrl, "ao").name("Half-res GTAO").onChange((v: boolean) => pushLod({ post: { ao: v } }));
  postFolder.add(postCtrl, "aoStrength", 0, 1.4, 0.05).name("GTAO strength").onChange((v: number) => pushLod({ post: { aoStrength: v } }));
  postFolder.add(postCtrl, "contactShadows").name("Contact shadows").onChange((v: boolean) => pushLod({ post: { contactShadows: v } }));
  postFolder.add(postCtrl, "bloom", 0, 0.6, 0.02).name("HDR bloom").onChange((v: number) => pushLod({ post: { bloom: v } }));
  postFolder.add(postCtrl, "godRays", 0, 1.0, 0.05).name("Crepuscular rays").onChange((v: number) => pushLod({ post: { godRays: v } }));
  postFolder.add(postCtrl, "planarReflections").name("Water reflections").onChange((v: boolean) => pushLod({ post: { planarReflections: v } }));
  postFolder.add(postCtrl, "horizon").name("5.5 km horizon").onChange((v: boolean) => pushLod({ post: { horizon: v } }));
  postFolder.add(postCtrl, "particles", 0, 1.0, 0.05).name("Ambient life").onChange((v: number) => pushLod({ post: { particles: v } }));
  postFolder.close();

  const studioFolder = gui.addFolder("Specimen Studio");
  studioFolder.add(state, "floraSpecies", ALL_FLORA_SPECIES.map((s) => s.id)).name("Flora specimen (28)").onChange(() => {
    if (state.studio !== "flora") setStudioMode("flora", false);
    else {
      rebuildStudioSpecimen(true);
      syncSegButtons();
    }
  });
  studioFolder.add(state, "rockSpecies", Object.keys(ROCK_SPECIES)).name("Rock lithology (14)").onChange(() => {
    if (state.studio !== "rocks") setStudioMode("rocks", false);
    else {
      rebuildStudioSpecimen(false);
      syncSegButtons();
    }
  });
  studioFolder.close();

  const floraFolder = gui.addFolder("Undergrowth (Flora)");
  const floraLabels: Record<FloraArchetype, string> = {
    cushion: "Heather & cushions",
    rosette: "Ferns & sedges",
    forb: "Woodland flowers",
    fungi: "Forest mushrooms",
    deadwood: "Mossy nurse logs",
    bracket: "Bracket shelf fungi",
    epiphyte: "Ivy & beard lichen",
  };
  for (const a of FLORA_ARCHETYPES) {
    floraFolder.add(floraShow, a).name(floraLabels[a]).onChange((v: boolean) => {
      if (biome) biome.flora.show[a] = v;
    });
  }

  const rockFolder = gui.addFolder("Geology (Rocks)");
  const rockLabels: Record<RockArchetype, string> = {
    erratic: "Boulders & erratics",
    cliff: "Cliff slabs & crags",
    talus: "Angular talus scree",
    cobble: "Cobbles & shingle",
  };
  for (const a of ROCK_ARCHETYPES) {
    rockFolder.add(rockShow, a).name(rockLabels[a]).onChange((v: boolean) => {
      if (biome) biome.rocks.show[a] = v;
    });
  }

  type GardenTool = "Walk / Look" | "Inspect Tree DNA" | "Plant Tree" | "Plant Flora" | "Inoculate Fungi" | "Coppice Tree" | "Fell Tree";
  const groundFloraIds = ALL_FLORA_SPECIES.filter((f) => f.archetype !== "epiphyte" && f.archetype !== "bracket").map((f) => f.id);
  const gardenCtrl = {
    tool: "Walk / Look" as GardenTool,
    treeSpecies: "Oak",
    stage: "young" as PlantStage,
    cultivarDna: "",
    floraId: groundFloraIds.includes("foxglove") ? "foxglove" : groundFloraIds[0],
    step1: () => {
      if (!biome) return;
      const res = biome.sandbox.stepSuccession(1);
      document.getElementById("biome-summary")!.textContent = res.note;
    },
    step5: () => {
      if (!biome) return;
      const res = biome.sandbox.stepSuccession(5);
      document.getElementById("biome-summary")!.textContent = res.note;
    },
    step20: () => {
      if (!biome) return;
      const res = biome.sandbox.stepSuccession(20);
      document.getElementById("biome-summary")!.textContent = res.note;
    },
    resetStand: () => {
      if (!biome) return;
      const res = biome.sandbox.reset();
      document.getElementById("biome-summary")!.textContent = res.note;
    },
    exportSnapshot: () => {
      if (!biome) return;
      const snap = biome.sandbox.exportSnapshot(biome.recipe.id);
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `biome-stand-yr${snap.year}.json`;
      a.click();
      URL.revokeObjectURL(url);
      document.getElementById("biome-summary")!.textContent = `Exported yr ${snap.year} snapshot (${snap.trees.length} trees, F${biome.stats.maxGeneration}).`;
    },
    importSnapshotFile: () => {
      if (!biome) return;
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,application/json";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file || !biome) return;
        try {
          const parsed = JSON.parse(await file.text()) as BiomeSandboxSnapshot;
          const res = biome.sandbox.importSnapshot(parsed);
          document.getElementById("biome-summary")!.textContent = res.note;
        } catch (err) {
          document.getElementById("biome-summary")!.textContent = `Snapshot import failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      };
      input.click();
    },
  };
  const gardenFolder = gui.addFolder("Garden & Succession");
  gardenFolder
    .add(gardenCtrl, "tool", ["Walk / Look", "Inspect Tree DNA", "Plant Tree", "Plant Flora", "Inoculate Fungi", "Coppice Tree", "Fell Tree"])
    .name("Click tool")
    .onChange((t: GardenTool) => {
      canvas.style.cursor = t === "Walk / Look" ? "" : "crosshair";
    });
  gardenFolder.add(gardenCtrl, "treeSpecies", ALL_SPECIES.map((s) => s.name)).name("Tree species");
  gardenFolder.add(gardenCtrl, "stage", ["sapling", "young", "mid", "mature"]).name("Plant stage");
  gardenFolder.add(gardenCtrl, "cultivarDna").name("Cultivar DNA");
  gardenFolder.add(gardenCtrl, "floraId", groundFloraIds).name("Flora species");
  gardenFolder.add(gardenCtrl, "step1").name("Step +1 Year");
  gardenFolder.add(gardenCtrl, "step5").name("Step +5 Years");
  gardenFolder.add(gardenCtrl, "step20").name("Step +20 Years");
  gardenFolder.add(gardenCtrl, "resetStand").name("Reset Stand");
  gardenFolder.add(gardenCtrl, "exportSnapshot").name("Export Stand JSON");
  gardenFolder.add(gardenCtrl, "importSnapshotFile").name("Import Stand JSON");

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();

  // ---- Camera Walk & Pointer Look ----
  const keys = new Set<string>();
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const k = e.key.toLowerCase();
    if (k === "h") {
      bareBtn.click();
      return;
    }
    keys.add(k);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

  let dragging = false;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    downX = e.clientX;
    downY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.classList.add("dragging");
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    cam.yaw -= (e.clientX - lastX) * 0.0042;
    cam.pitch = Math.max(-1.42, Math.min(1.42, cam.pitch - (e.clientY - lastY) * 0.0042));
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const planeHit = new THREE.Vector3();
  const endDrag = (e?: PointerEvent) => {
    const moved = e ? Math.hypot(e.clientX - downX, e.clientY - downY) : 999;
    dragging = false;
    canvas.classList.remove("dragging");
    if (!e || moved >= 5) return;

    const rect = canvas.getBoundingClientRect();
    pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    if (state.studio === "nursery" && nurseryCohort) {
      if (raycaster.ray.intersectPlane(groundPlane, planeHit)) {
        let bestIdx = -1;
        let bestDist = 7.2;
        for (let i = 0; i < nurserySlotCoords.length; i++) {
          const [sx, sz] = nurserySlotCoords[i];
          const d = Math.hypot(planeHit.x - sx, planeHit.z - sz);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          if (nurserySelected.has(bestIdx)) {
            if (nurserySelected.size > 1) nurserySelected.delete(bestIdx);
          } else {
            if (nurserySelected.size >= 3) {
              const first = nurserySelected.values().next().value;
              if (first !== undefined) nurserySelected.delete(first);
            }
            nurserySelected.add(bestIdx);
          }
          syncNurseryUi();
        }
      }
      return;
    }

    if (state.studio === "biome" && biome && (gardenCtrl.tool !== "Walk / Look" || e.shiftKey)) {
      const hits = raycaster.intersectObject(biome.ground.mesh, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        if (gardenCtrl.tool === "Inspect Tree DNA" || (gardenCtrl.tool === "Walk / Look" && e.shiftKey)) {
          const info = biome.sandbox.inspectTree({ x: pt.x, z: pt.z, radius: 14 });
          if (info) {
            activeInspected = info;
            pedTitleEl.textContent = `${info.species.name} · F${info.record.generation}`;
            pedMetaEl.textContent =
              `Age ${info.record.ageYears} yr · Height ${info.record.height.toFixed(1)} m · Fitness ${(info.fitness * 100).toFixed(0)}% · ` +
              `Shelter ${(info.site.shelter * 100).toFixed(0)}% · Moisture ${(info.site.moisture * 100).toFixed(0)}% · pH ${(3.5 + info.site.soilPh * 5).toFixed(1)}`;
            pedDnaEl.textContent = info.record.dna;
            pedigreeCardEl.hidden = false;
            document.getElementById("biome-summary")!.textContent = `Inspected ${info.species.name} (F${info.record.generation}, age ${info.record.ageYears} yr).`;
          } else {
            document.getElementById("biome-summary")!.textContent = "No tree within 14 m of clicked spot.";
          }
          return;
        }
        let res;
        if (gardenCtrl.tool === "Plant Tree") {
          const dnaTrim = gardenCtrl.cultivarDna.trim();
          res = biome.sandbox.plantTree({
            x: pt.x,
            z: pt.z,
            species: gardenCtrl.treeSpecies,
            ...(dnaTrim.startsWith("DNA1-") ? { dna: dnaTrim } : {}),
            stage: gardenCtrl.stage,
          });
        } else if (gardenCtrl.tool === "Plant Flora") {
          res = biome.sandbox.plantFlora({ x: pt.x, z: pt.z, speciesId: gardenCtrl.floraId });
        } else if (gardenCtrl.tool === "Inoculate Fungi") {
          res = biome.sandbox.inoculateMycorrhiza({ x: pt.x, z: pt.z });
        } else if (gardenCtrl.tool === "Coppice Tree") {
          res = biome.sandbox.coppiceTree({ x: pt.x, z: pt.z });
        } else {
          res = biome.sandbox.fellTree({ x: pt.x, z: pt.z });
        }
        document.getElementById("biome-summary")!.textContent = res.note;
      }
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", () => {
    dragging = false;
    canvas.classList.remove("dragging");
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const scale = Math.exp(e.deltaY * 0.0012);
      cam.eye = Math.max(0.18, Math.min(80, cam.eye * scale));
    },
    { passive: false },
  );

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  };
  window.addEventListener("resize", resize);
  resize();

  loadBiome(state.recipe, false);
  if (state.studio !== "biome") setStudioMode(state.studio, false);

  const statusLine = document.getElementById("status-line")!;
  let lastTime = performance.now();
  let lastRenderMs = lastTime;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let fpsDisplay = 0;
  let renderCpuEmaMs = 0;

  const renderOnce = (nowMs: number, fixedDt?: number) => {
    if (!biome) return;
    const renderDt = fixedDt ?? Math.min(0.1, Math.max(0.004, (nowMs - lastRenderMs) * 0.001));
    lastRenderMs = nowMs;
    const fwdX = -Math.sin(cam.yaw);
    const fwdZ = -Math.cos(cam.yaw);
    const groundY = state.studio === "biome" ? biome.substrate.sampleCpu(cam.x, cam.z).height : 0;
    camera.position.set(cam.x, groundY + cam.eye, cam.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set(cam.pitch, cam.yaw, 0);
    camera.updateMatrixWorld();

    if (state.studio === "biome") {
      const lookDist = Math.max(2, cam.eye * 2.5);
      const lookX = cam.x + fwdX * lookDist;
      const lookZ = cam.z + fwdZ * lookDist;
      const lookY = biome.substrate.sampleCpu(lookX, lookZ).height;
      biome.update(renderer, camera, nowMs * 0.001, { x: lookX, y: lookY, z: lookZ });
      const shelterAtCam = sampleCanopyCpu(biome.canopy.fields, cam.x, cam.z).shelter;
      const st = biome.stats;
      const tRender0 = performance.now();
      postPipeline.update({
        sun: biome.trees.environment.sun,
        sunTint: biome.trees.environment.sunTint,
        sunElevDeg: st.sunElevationDeg,
        shelterAtCam,
        snow: st.snow,
        dt: renderDt,
        shadows: biome.shadows,
        reversedDepth: Boolean(renderer.reversedDepthBuffer),
        haze: Math.min(1, state.wetness * 0.45 + Math.max(0, state.hazeDensity - 0.65) * 0.48),
      });
      postPipeline.render();
      const rMs = performance.now() - tRender0;
      renderCpuEmaMs = renderCpuEmaMs === 0 ? rMs : renderCpuEmaMs * 0.8 + rMs * 0.2;
      return;
    } else if (state.studio === "flora" && studioFlora) {
      studioFlora.update(renderer, camera, nowMs * 0.001);
    } else if (state.studio === "rocks" && studioRocks) {
      studioRocks.update(renderer, camera);
    } else if (state.studio === "nursery" && studioNursery) {
      studioNursery.update(renderer, camera, nowMs * 0.001);
    }
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.render(scene, camera);
  };

  interface McpPayload {
    studio?: StudioMode;
    studioSpecies?: string;
    studioView?: string;
    recipe?: BiomeRecipeId;
    look?: TreeLook;
    view?: string;
    pose?: number[];
    hour?: number;
    day?: number;
    windSpeed?: number;
    windHeading?: number;
    wetness?: number;
    snow?: number;
    drought?: number;
    cloudCover?: number;
    lichen?: number;
    turbidity?: number;
    hazeDensity?: number;
    occlusion?: OcclusionMode;
    quality?: BiomeQualityPreset;
    detail?: BiomeDetailPatch;
    post?: Partial<BiomePostDetail>;
    floraShow?: Partial<Record<FloraArchetype, boolean>>;
    rockShow?: Partial<Record<RockArchetype, boolean>>;
    showWater?: boolean;
    sandboxActions?: SandboxCommand[];
    importSnapshot?: BiomeSandboxSnapshot;
    customSpec?: {
      baseRecipe?: BiomeRecipeId;
      title?: string;
      subtitle?: string;
      terrain?: BiomeRecipe["terrain"];
      defaultSide?: number;
      water?: BiomeRecipe["water"] | null;
      rules?: Partial<BiomeRecipe["rules"]>;
      climate?: Partial<BiomeRecipe["climate"]>;
    };
  }

  const applyMcpPayload = async (p: McpPayload) => {
    let customRecipe: BiomeRecipe | null = null;
    if (p.customSpec) {
      const baseId = p.customSpec.baseRecipe && p.customSpec.baseRecipe in BIOME_RECIPES ? p.customSpec.baseRecipe : state.recipe;
      const baseRec = BIOME_RECIPES[baseId];
      customRecipe = {
        ...baseRec,
        ...(p.customSpec.title ? { title: p.customSpec.title } : {}),
        ...(p.customSpec.subtitle ? { subtitle: p.customSpec.subtitle } : {}),
        ...(p.customSpec.terrain ? { terrain: p.customSpec.terrain } : {}),
        ...(typeof p.customSpec.defaultSide === "number" ? { defaultSide: p.customSpec.defaultSide } : {}),
        water: p.customSpec.water === null ? undefined : (p.customSpec.water ?? baseRec.water),
        climate: { ...baseRec.climate, ...(p.customSpec.climate ?? {}) },
        rules: { ...baseRec.rules, ...(p.customSpec.rules ?? {}) },
      };
    }

    let rebuild = Boolean(customRecipe);
    if (p.recipe && p.recipe in BIOME_RECIPES && p.recipe !== state.recipe) {
      state.recipe = p.recipe;
      rebuild = true;
    }
    if (p.look && TREE_LOOKS.includes(p.look) && p.look !== state.look) {
      state.look = p.look;
      rebuild = true;
    }
    if (typeof p.hour === "number") state.hour = p.hour;
    if (typeof p.day === "number") state.day = p.day;
    if (typeof p.windSpeed === "number") state.windSpeed = p.windSpeed;
    if (typeof p.windHeading === "number") state.windHeading = p.windHeading;
    if (typeof p.wetness === "number") state.wetness = p.wetness;
    if (typeof p.snow === "number") state.snow = p.snow;
    if (typeof p.drought === "number") state.drought = p.drought;
    if (typeof p.cloudCover === "number") state.cloudCover = p.cloudCover;
    if (typeof p.lichen === "number") state.lichen = p.lichen;
    if (typeof p.turbidity === "number") state.turbidity = p.turbidity;
    if (typeof p.hazeDensity === "number") state.hazeDensity = p.hazeDensity;
    if (p.quality) {
      detailState = biomeDetailForPreset(p.quality);
      biome?.setDetail(detailState);
      syncLodCtrl();
    }
    if (p.detail) {
      detailState = resolveBiomeDetail(detailState, p.detail);
      biome?.setDetail(detailState);
      syncLodCtrl();
    }
    if (p.post) {
      detailState = resolveBiomeDetail(detailState, { post: p.post });
      biome?.setDetail(detailState);
      syncLodCtrl();
    }
    if (p.occlusion && OCCLUSION_MODES.includes(p.occlusion)) {
      detailState = resolveBiomeDetail(detailState, { trees: { occlusion: p.occlusion } });
      biome?.setDetail(detailState);
      syncLodCtrl();
    }
    if (p.floraShow) {
      for (const a of FLORA_ARCHETYPES) {
        if (typeof p.floraShow[a] === "boolean") {
          floraShow[a] = p.floraShow[a]!;
          if (biome) biome.flora.show[a] = floraShow[a];
        }
      }
    }
    if (p.rockShow) {
      for (const a of ROCK_ARCHETYPES) {
        if (typeof p.rockShow[a] === "boolean") {
          rockShow[a] = p.rockShow[a]!;
          if (biome) biome.rocks.show[a] = rockShow[a];
        }
      }
    }
    if (typeof p.showWater === "boolean") {
      state.showWater = p.showWater;
      if (biome?.water) biome.water.mesh.visible = state.showWater;
    }
    if (customRecipe) loadBiome(customRecipe, false);
    else if (rebuild) await loadBiomeAsync(state.recipe, false);
    else pushClimate();
    state.season = seasonPresetForDay(state.day);
    if (p.studio && (p.studio === "biome" || p.studio === "flora" || p.studio === "rocks")) {
      state.studio = p.studio;
    }
    if (typeof p.studioSpecies === "string") {
      if (state.studio === "flora" && p.studioSpecies in FLORA_SPECIES) state.floraSpecies = p.studioSpecies;
      if (state.studio === "rocks" && p.studioSpecies in ROCK_SPECIES) state.rockSpecies = p.studioSpecies;
    }
    if (p.studio || p.studioSpecies) {
      setStudioMode(state.studio, Boolean(p.pose));
    }
    const reqView = p.studioView ?? p.view;
    if (reqView) applyViewPose(reqView);
    if (p.pose && Array.isArray(p.pose) && p.pose.length === 5 && p.pose.every(Number.isFinite)) {
      [cam.x, cam.z, cam.eye, cam.yaw, cam.pitch] = p.pose as [number, number, number, number, number];
    }
    if (biome && Array.isArray(p.sandboxActions)) {
      for (const act of p.sandboxActions) applySandboxCommand(biome.sandbox, act);
    }
    if (biome && p.importSnapshot) {
      biome.sandbox.importSnapshot(p.importSnapshot);
    }
    syncSegButtons();
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    if (biome) await biome.ready;
  };

  const scratch = document.createElement("canvas");
  const sctx = scratch.getContext("2d");

  const captureMcpViews = async (msg: { views?: string[]; maxPx?: number; payload?: McpPayload }) => {
    try {
      if (!sctx || !biome) return { ok: false, error: "Canvas or biome unavailable" };
      const was = {
        x: cam.x,
        z: cam.z,
        eye: cam.eye,
        yaw: cam.yaw,
        pitch: cam.pitch,
        view: state.studio === "flora" ? state.floraView : state.studio === "rocks" ? state.rockView : state.view,
      };
      if (msg.payload) await applyMcpPayload(msg.payload);
      renderOnce(performance.now(), 0.016);
      await biome.ready;
      const defaultViews = state.studio === "flora" ? ["specimen", "grazing", "far"] : state.studio === "rocks" ? ["outcrop", "cleavage", "shoreline"] : ["vista", "under", "floor"];
      const reqViews = Array.isArray(msg.views) && msg.views.length > 0 ? msg.views : defaultViews;
      const maxPx = Math.max(256, Math.min(1600, Number(msg.maxPx) || 800));
      const shots: { view: string; width: number; height: number; data: string }[] = [];
      try {
        for (const vKey of reqViews) {
          applyViewPose(vKey);
          for (let i = 0; i < 4; i++) {
            renderOnce(performance.now());
            await yieldToPage();
          }
          renderOnce(performance.now());
          const scale = Math.min(1, maxPx / Math.max(canvas.width, canvas.height));
          const dw = Math.max(64, Math.round(canvas.width * scale));
          const dh = Math.max(64, Math.round(canvas.height * scale));
          scratch.width = dw;
          scratch.height = dh;
          sctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, dw, dh);
          const dataUrl = scratch.toDataURL("image/png");
          shots.push({ view: vKey, width: dw, height: dh, data: dataUrl.replace(/^data:image\/png;base64,/, "") });
        }
      } finally {
        cam.x = was.x;
        cam.z = was.z;
        cam.eye = was.eye;
        cam.yaw = was.yaw;
        cam.pitch = was.pitch;
        if (state.studio === "flora") state.floraView = was.view as FloraViewId;
        else if (state.studio === "rocks") state.rockView = was.view as RockViewId;
        else state.view = was.view as ViewId;
        syncSegButtons();
        renderOnce(performance.now());
      }
      return { ok: true, shots };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  if (import.meta.hot) {
    // Settings and one-time commands from the bridge (lab/bridge-state.ts): each command applies once, in
    // order, whether it arrives live or on a reload, and the stand is reported back after each one.
    const replayer = createLabReplayer({
      applySettings: (settings) => applyMcpPayload(settings as McpPayload),
      applyCommand: (command) => applyMcpPayload(command as McpPayload),
      importSnapshot: async (snapshot) => {
        if (biome) biome.sandbox.importSnapshot(snapshot as BiomeSandboxSnapshot);
      },
    });
    const reportStand = () => {
      if (!biome) return;
      void fetch("/__mcp/snapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: replayer.appliedSeq, recipe: biome.recipe.id, snapshot: biome.sandbox.exportSnapshot(biome.recipe.id) }),
      }).catch(() => undefined);
    };
    connectStudio<McpPayload & Record<string, unknown>>(import.meta.hot, {
      channel: "biome",
      onPush: async (payload, seq) => {
        if (typeof seq !== "number") return;
        const isCommand = Boolean(payload.sandboxActions || payload.importSnapshot);
        const applied = await replayer.receive({ seq, payload: payload as Record<string, unknown> });
        if (applied && isCommand) reportStand();
      },
      onCatchUp: (body) => {
        const view = body as unknown as BridgeView;
        if (Array.isArray(view.commands)) return replayer.catchUp(view);
      },
      onCapture: (ask) => captureMcpViews(ask),
    });
  }

  let paused = query.get("paused") === "1";
  const frame = (now: number) => {
    if (paused) {
      requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;

    if (biome) {
      const speed = (keys.has("shift") ? 22 : 8) * Math.max(0.6, Math.sqrt(cam.eye / 1.7));
      const fwdX = -Math.sin(cam.yaw);
      const fwdZ = -Math.cos(cam.yaw);
      const rightX = Math.cos(cam.yaw);
      const rightZ = -Math.sin(cam.yaw);

      let mx = 0;
      let mz = 0;
      if (keys.has("w") || keys.has("arrowup")) {
        mx += fwdX;
        mz += fwdZ;
      }
      if (keys.has("s") || keys.has("arrowdown")) {
        mx -= fwdX;
        mz -= fwdZ;
      }
      if (keys.has("d") || keys.has("arrowright")) {
        mx += rightX;
        mz += rightZ;
      }
      if (keys.has("a") || keys.has("arrowleft")) {
        mx -= rightX;
        mz -= rightZ;
      }
      const mLen = Math.hypot(mx, mz);
      if (mLen > 0) {
        const b = biome.substrate.bounds;
        cam.x = Math.max(b.x0 + 2, Math.min(b.x0 + b.width - 2, cam.x + (mx / mLen) * speed * dt));
        cam.z = Math.max(b.z0 + 2, Math.min(b.z0 + b.depth - 2, cam.z + (mz / mLen) * speed * dt));
      }

      renderOnce(now);

      fpsAccum += dt;
      fpsFrames++;
      if (fpsAccum >= 0.4) {
        fpsDisplay = Math.round(fpsFrames / fpsAccum);
        fpsAccum = 0;
        fpsFrames = 0;
        const st = biome.stats;
        const snowTag = st.snow > 0.02 ? ` · snow ${Math.round(st.snow * 100)}%` : "";
        if (state.studio === "flora") {
          const sp = FLORA_SPECIES[state.floraSpecies as keyof typeof FLORA_SPECIES] ?? ALL_FLORA_SPECIES[0];
          statusLine.textContent = `Flora Studio · ${sp.name} (${sp.latin}) · ${sp.archetype} · lodDist ${detailState.flora.lodDistance} m · day ${Math.round(state.day)} · eye ${cam.eye.toFixed(2)} m · ${fpsDisplay} fps`;
        } else if (state.studio === "rocks") {
          const sp = ROCK_SPECIES[state.rockSpecies as keyof typeof ROCK_SPECIES] ?? ROCK_SPECIES.graniteErratic;
          statusLine.textContent = `Rock Studio · ${sp.name} · ${sp.archetype} · lodDist ${detailState.rocks.lodDistance} m · ${studioWater.visible ? "waterline 0.03 m · " : ""}eye ${cam.eye.toFixed(2)} m · ${fpsDisplay} fps`;
        } else if (state.studio === "nursery") {
          statusLine.textContent = `DNA Nursery · F${nurseryCohort?.generation ?? 1} · ${nurserySelected.size} selected · ${nurseryBare ? "Bare Wood" : state.look} · eye ${cam.eye.toFixed(2)} m · ${fpsDisplay} fps`;
        } else {
          const genTag = st.wildHybridCount > 0 ? ` · gen F${st.maxGeneration} (${st.wildHybridCount} hybrids)` : ` · gen F${st.maxGeneration}`;
          const solveTag = solvingTitle ? ` · solving ${solvingTitle}…` : "";
          const tm = biome.timings;
          const m = biome.detail.modes;
          const vs = biome.vsm.stats;
          const vsmTag = vs ? ` vsm ${tm.vsmGpuMs.toFixed(1)} (${Math.round(vs.cacheHitRate * 100)}% hit, ${vs.residentPages}/512p, dyn=${vs.dynamicMode}:${vs.dynamicPagesThisFrame})` : "";
          const frameMs = fpsDisplay > 0 ? (1000 / fpsDisplay).toFixed(1) : "—";
          statusLine.textContent = `${biome.recipe.title} · yr ${st.year}${genTag} · ${biome.detail.preset} (${m.terrain}/${m.rocks}/${m.shadows}/${m.post}) · upd ${tm.updateCpuMs.toFixed(1)} ren ${renderCpuEmaMs.toFixed(1)} cbt ${tm.cbtGpuMs.toFixed(1)} clus ${tm.clustersGpuMs.toFixed(1)}${vsmTag} ms · ${fpsDisplay} fps (${frameMs} ms)${snowTag}${solveTag}`;
        }
      }
    }

    requestAnimationFrame(frame);
  };

  const waitGpu = async () => {
    const dev = (renderer.backend as unknown as { device?: GPUDevice }).device;
    if (dev?.queue?.onSubmittedWorkDone) await dev.queue.onSubmittedWorkDone();
  };

  (window as unknown as Record<string, unknown>).__biomeLab = {
    get biome() {
      return biome;
    },
    hasAtomicVec2uMinMax,
    hasSubgroups,
    get timings() {
      return biome ? { ...biome.timings, renderCpuMs: Number(renderCpuEmaMs.toFixed(2)) } : null;
    },
    get clusterStats() {
      return biome?.clusters.stats ?? null;
    },
    get clusterAssetMetrics() {
      return biome?.clusters.assetMetrics ?? null;
    },
    get clusterGpuResources() {
      return biome?.clusters.getGpuResourceCounts() ?? null;
    },
    get cbtStats() {
      return biome?.cbt.stats ?? null;
    },
    get vsmStats() {
      return biome?.vsm.stats ?? null;
    },
    stampDeformation(stamp: DeformationStampInput) {
      biome?.stampDeformation(stamp);
    },
    clearDeformations() {
      biome?.clearDeformations();
    },
    setShadowMode(mode: ShadowMode) {
      pushLod({ modes: { shadows: mode } });
    },
    setVsmDebugMode(mode: VsmDebugMode) {
      pushLod({ vsm: { debugMode: mode } });
    },
    setVsmDynamicMode(mode: VsmDynamicMode) {
      pushLod({ vsm: { dynamicMode: mode } });
    },
    setVsmDetail(patch: Partial<BiomeVsmDetail>) {
      pushLod({ vsm: patch });
    },
    invalidateVsm() {
      biome?.vsm.invalidateAll();
    },
    setCbtDebugMode(mode: CbtDebugMode) {
      pushLod({ cbt: { debugMode: mode } });
    },
    setCbtTier(tier: CbtQualityTier) {
      pushLod({ cbt: cbtDetailForTier(tier) });
    },
    setCbtDetail(patch: Partial<BiomeCbtDetail>) {
      pushLod({ cbt: patch });
    },
    state,
    cam,
    renderer,
    camera,
    scene,
    renderOnce,
    applyViewPose,
    applyMcpPayload,
    captureMcpViews,
    loadBiomeAsync,
    setForces(forces: import("../src/index.ts").WindForce[]) {
      biome?.setForces(forces);
    },
    setPaused(v: boolean) {
      paused = v;
    },
    async settleAndCapture(viewKey: string, timeMs = 0, maxPx = 640) {
      const wasPaused = paused;
      paused = true;
      try {
        if (!sctx || !biome) return { ok: false, error: "Canvas or biome unavailable" };
        applyViewPose(viewKey);
        renderOnce(timeMs, 0.016);
        await biome.ready;
        renderOnce(timeMs, 10);
        await Promise.race([biome.groundBaked, new Promise((r) => setTimeout(r, 15000))]);
        await yieldToPage();
        for (let i = 0; i < 6; i++) {
          renderOnce(timeMs, 10);
          await waitGpu();
        }
        renderOnce(timeMs, 10);
        const scale = Math.min(1, maxPx / Math.max(canvas.width, canvas.height));
        const dw = Math.max(64, Math.round(canvas.width * scale));
        const dh = Math.max(64, Math.round(canvas.height * scale));
        scratch.width = dw;
        scratch.height = dh;
        sctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, dw, dh);
        await waitGpu();
        const dataUrl = scratch.toDataURL("image/png");
        return { ok: true, view: viewKey, width: dw, height: dh, data: dataUrl.replace(/^data:image\/png;base64,/, "") };
      } finally {
        paused = wasPaused;
      }
    },
    async measureGpuFrames(count = 15, startMs = 1000) {
      const wasPaused = paused;
      paused = true;
      try {
        // (three.js draws a pass once for each of its own frames, and several of these fall between two of the screen's: without
        // a frame of its own each, all but one would leave the scene out.)
        const nodeFrame = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame;
        for (let i = 0; i < 3; i++) {
          nodeFrame.update();
          renderOnce(startMs);
          await waitGpu();
        }
        const times: number[] = [];
        for (let i = 0; i < count; i++) {
          nodeFrame.update();
          const t0 = performance.now();
          renderOnce(startMs + i * 16.67);
          await waitGpu();
          times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        const sum = times.reduce((a, b) => a + b, 0);
        const mid = Math.floor(times.length / 2);
        const median = times.length % 2 === 1 ? times[mid] : (times[mid - 1] + times[mid]) * 0.5;
        return {
          gpuMeanMs: Number((sum / Math.max(1, times.length)).toFixed(2)),
          gpuMedianMs: Number(median.toFixed(2)),
        };
      } finally {
        paused = wasPaused;
      }
    },
  };

  requestAnimationFrame(frame);
}

void start();
