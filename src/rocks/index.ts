// Public API for `webgpu-rocks` (`src/rocks/` incubator).
// Imports strictly `three/*` and `./*.ts` so it can graduate cleanly to `/Users/jakob/Dev/rocks`.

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
