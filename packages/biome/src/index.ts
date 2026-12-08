// Public API for `webgpu-biome`. Both `lab/` and external hosts import strictly from here.

export {
  BIOME_QUALITY_PRESETS,
  type BiomeDetail,
  type BiomeDetailPatch,
  type BiomeGrassDetail,
  type BiomePostDetail,
  type BiomeQualityPreset,
  TONE_MAP_MODES,
  type ToneMapMode,
  biomeDetailForPreset,
  resolveBiomeDetail,
  resolvePostDetail,
} from "./detail.ts";
export { type Biome, type BiomeOptions, type BiomeStats, createBiome } from "./engine.ts";
export {
  type BiomeSandbox,
  type BiomeSandboxSnapshot,
  type CreateBiomeSandboxOptions,
  type InoculateMycorrhizaOptions,
  type ManualFloraSnapshot,
  type MycorrhizaPatch,
  type PlantFloraOptions,
  type PlantStage,
  type PlantTreeOptions,
  type SandboxActionResult,
  type SandboxCommand,
  type SandboxTreeInspection,
  type SandboxTreeRecord,
  type TreeEditTargetOptions,
  applySandboxCommand,
  createBiomeSandbox,
} from "./sandbox.ts";
export {
  BIOME_ECOLOGY_SPECS,
  type BiomeCameraStops,
  type BiomeEcologySpec,
  type BiomePose,
  type BiomeRecipeId,
  DEFAULT_SOLVE_SETTINGS,
  type SolveRecipeResult,
  solveRecipeBiome,
} from "./recipe-specs.ts";
export { BIOME_RECIPES, type BiomeRecipe } from "./recipes.ts";
export {
  type BiomeSubstrate,
  type EdaphicSample,
  type LitterSoil,
  type SubstrateBounds,
  type SubstrateGrid,
  TERRAIN_SHAPES,
  type TerrainShape,
  applyLitterEdaphics,
  bakeSubstrateGrid,
  createSubstrate,
  deriveLitterSoil,
  evalHorizonTerrainHeight,
  evalTerrainShapeHeight,
  makePresetTerrain,
  sampleSubstrateCpu,
} from "./substrate.ts";
export {
  type BakeCanopyOptions,
  type BiomeCanopy,
  type CanopyFields,
  type CanopySample,
  bakeCanopyCpu,
  createCanopyMap,
  sampleCanopyCpu,
} from "./canopy.ts";
export {
  type ClimateOptions,
  DEFAULT_CLIMATE,
  type PhenologyState,
  type SeasonPreset,
  effectiveSnow,
  evalDaylightTints,
  evalPhenology,
  evalSolarDirection,
  seasonPresetForDay,
  windVectorFrom,
} from "./climate.ts";
export {
  BARE_GROUND,
  type EcotoneRules,
  type EpiphyteAttachment,
  type EpiphyteGuild,
  type FloraGuild,
  type NicheEnvelope,
  type OverstoryGuild,
  type Range2,
  type RockGuild,
  type SolvedBiome,
  type TurfGuild,
  nicheScore,
  solveBiomeStrata,
} from "./ecotone.ts";
export { type BiomeGround, createBiomeGround, makeSharedNoiseTexture } from "./ground.ts";
export { type BiomeHorizon, createBiomeHorizon } from "./horizon.ts";
export { type BiomeParticles, createBiomeParticles } from "./particles.ts";
export { type BiomePostPipeline, type BiomePostUpdateParams, createBiomePostPipeline } from "./post.ts";
export { type BiomeShadows, type HeightfieldRayResult, createBiomeShadows, evalHeightfieldRayShadow } from "./shadows.ts";
export { type BiomeSky, createBiomeSky, evalCloudCoverageSample } from "./sky.ts";
export { type BiomeWater, type WaterConfig, createBiomeWater } from "./water.ts";
export { type BiomeWind, type UnderstoryWindShelterSample, type WindForce, type WindForceKind, createBiomeWind, evalUnderstoryWindShelterCpu } from "./wind.ts";
// The libraries' types that biome's own options and results name, so a host that installs only
// webgpu-biome can name them too. Their functions and catalogues (species lists, `createTrees`, ...) are
// the libraries' own: a host that builds its own recipes or draws a library alone installs that library.
export type { Atmosphere, AtmosphereOptions, CambiumGrowthOptions, OcclusionMode, SeasonalGrowthOptions, TreeDetail, TreeGrowthModel, TreeLook, TreeRoot, TreeSpecies, TreeWindMode, Trees, TreesOptions } from "webgpu-trees";
export type { Grass, GrassDistance, GrassMix, GrassTransitions, MapSource, Species as GrassSpecies } from "webgpu-grass";
export type { RockDetail, RockPlacementMode, RockSpecies, Rocks } from "webgpu-rocks";
export type { Flora, FloraDetail, TurfSuppressionGrid } from "webgpu-flora";
