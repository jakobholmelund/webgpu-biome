// Public API for `webgpu-flora`. Imports only `three/*` and its own modules (test/boundary.test.mjs).

export {
  DEFAULT_FLORA_DETAIL,
  type FloraDetail,
  evalFloraVisibility,
  resolveFloraDetail,
} from "./detail.ts";
export {
  FLORA_ATLAS_CELL,
  FLORA_ATLAS_CELLS,
  FLORA_ATLAS_COLS,
  FLORA_ATLAS_HEIGHT,
  FLORA_ATLAS_ROWS,
  FLORA_ATLAS_WIDTH,
  FLORA_SCAN_CELL,
  FLORA_SCAN_HEIGHT,
  FLORA_SCAN_WIDTH,
  type FloraAtlasCell,
  type FloraScanAtlases,
  loadFloraScanAtlases,
  makeFloraAtlasTexture,
  makePlaceholderFloraNormalTexture,
} from "./atlas.ts";
export {
  FLORA_ALPHA_CUT,
  type FloraPixels,
  buildFloraCoverageMips,
  floraCoverage,
} from "./mips.ts";
export {
  type Flora,
  type FloraEnvironment,
  type FloraOptions,
  type FloraWorld,
  createFlora,
} from "./engine.ts";
export {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_SPECIES,
  type FloraArchetype,
  type FloraSpecies,
  MAX_FLORA_SPECIES,
  SEASON_CODE,
  type SeasonMode,
  evalFloraSeason,
} from "./species.ts";
export {
  FLORA_STRIDE,
  type FloraScatterRule,
  type FloraSiteSample,
  type ScatterFloraOptions,
  type ScatterFloraResult,
  type TurfSuppressionGrid,
  makeTurfSuppressionGrid,
  scatterFlora,
  stampTurfSuppression,
} from "./scatter.ts";
export {
  makeArchetypeGeometry,
  makeBracketGeometry,
  makeCushionGeometry,
  makeDeadwoodGeometry,
  makeEpiphyteGeometry,
  makeForbGeometry,
  makeFungiGeometry,
  makeRosetteGeometry,
} from "./geometry.ts";
export { type FloraPlacement, type PackedFlora, packFlora, readFlora } from "./placement.ts";
export { FLORA_SPECIES_RULES, type FloraPresetResult, type FloraSpeciesRule, checkFloraSpecies, parseFloraSpecies } from "./preset.ts";
export {
  FLORA_WIND_PRESETS,
  MAX_WIND_FORCES,
  type BoneSpringState,
  type FloraWindPreset,
  type WindForce,
  type WindForceKind,
  evalGustEnvelopeCpu,
  evalLocalForcesCpu,
  evalWorldGustPhaseCpu,
  skinFloraVertexCpu,
  stepBoneSpringCpu,
  wrapUnitPhaseCpu,
} from "./wind.ts";
