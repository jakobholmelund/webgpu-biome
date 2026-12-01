// Public API for `webgpu-rocks`.
// Imports only `three/*` and its own modules (test/boundary.test.mjs).

export {
  DEFAULT_ROCK_DETAIL,
  type RockDetail,
  evalRockVisibility,
  resolveRockDetail,
} from "./detail.ts";
export {
  ALL_ROCK_SPECIES,
  ARCHETYPE_ROCK_ID,
  MAX_ROCK_SPECIES,
  ROCK_ARCHETYPES,
  ROCK_SPECIES,
  type RockArchetype,
  type RockSpecies,
} from "./species.ts";
export { makeRockGeometry } from "./geometry.ts";
export {
  MOSS_SCAN_LAYER,
  ROCK_SCAN_IDS,
  ROCK_SCAN_SIZE,
  type RockScanArrays,
  type RockScanId,
  acquireRockScanArrays,
  loadRockScanArrays,
  makePlaceholderRockArrays,
} from "./scans.ts";
export {
  ROCK_STRIDE,
  type RockPlacementMode,
  type RockScatterRule,
  type RockSiteSample,
  type ScatterRocksOptions,
  type ScatterRocksResult,
  scatterRocks,
} from "./scatter.ts";
export {
  type RockEnvironment,
  type RockOptions,
  type RockWorld,
  type Rocks,
  createRocks,
  evalRockAspect,
  evalRockDistanceScale,
  evalRockVertexWorld,
} from "./engine.ts";
export { type PackedRock, type RockPlacement, packRocks, readRock } from "./placement.ts";
export {
  ROCK_LITHOLOGY_LAYERS,
  ROCK_SPECIES_RULES,
  type RockPresetResult,
  type RockSpeciesRule,
  checkRockSpecies,
  parseRockSpecies,
} from "./preset.ts";
