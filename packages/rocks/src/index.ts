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
export {
  type RockCliffForm,
  type RockGeometryOptions,
  cliffFormForScanLayer,
  makeRockGeometry,
} from "./geometry.ts";
export {
  MOSS_SCAN_LAYER,
  ROCK_SCAN_IDS,
  ROCK_SCAN_SIZE,
  type RockScanArrays,
  type RockScanId,
  acquireRockScanArrays,
  clearRockCaches,
  loadRockScanArrays,
  makePlaceholderRockArrays,
  rockPictureUrl,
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
  type RockCollider,
  type RockColliderOptions,
  type RockRayHit,
  type RockSphereHit,
  type RockSurfaceHit,
  createRockCollider,
  extractRockTrianglesCpu,
} from "./collide.ts";
export {
  ROCK_PRESETS,
  type RockPreset,
  applyRockPreset,
} from "./presets.ts";
export {
  DEFAULT_ROCK_STYLE,
  PAINTERLY_ROCK_STYLE,
  REAL_ROCK_STYLE,
  ROCK_LOOKS,
  ROCK_LOOK_STYLES,
  ROCK_STYLE_RANGES,
  type RockLook,
  type RockStyle,
  SCULPTED_ROCK_STYLE,
  checkRockStyle,
} from "./styles.ts";
export {
  type RockEnvironment,
  type RockOptions,
  type RockWorld,
  type Rocks,
  type RocksStandIn,
  createRocks,
  createRocksStandIn,
  evalRockAspect,
  evalRockDistanceScale,
  evalRockVertexWorld,
} from "./engine.ts";
export { type PackedRock, type RockPlacement, courseRocks, packRocks, readRock } from "./placement.ts";
export {
  ROCK_LITHOLOGY_LAYERS,
  ROCK_SPECIES_RULES,
  type RockPresetResult,
  type RockSpeciesRule,
  checkRockSpecies,
  parseRockSpecies,
} from "./preset.ts";
