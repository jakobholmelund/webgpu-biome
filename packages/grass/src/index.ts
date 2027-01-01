// The package's public face. The lab (../lab) imports from here and from
// nowhere else in the package, and nothing in src/ imports anything but three
// and its own modules: test/boundary.test.mjs holds both.

export { DEFAULT_LAYERS, type Grass, type GrassLayer, type GrassThing, MAX_THINGS, MAX_TRAIL, standTop, thingMiddleFor, standTone, type GrassLayers, type GrassOptions, type LivingFieldsOptions, type PlaceKnown, type WorldLight, MAX_LEAF_TEXTURES, GROUND_LAYER_SIZE, type NearLayer, type Specimen, type SpecimenKind, createGrass } from "./engine.ts";
export { DEFAULT_DISTANCE, type GrassDistance, frustumPlanesPad, hexTileWeights, inFrustumSphere, isHorizonOccluded, resolveDistance } from "./distance.ts";
export { DEFAULT_TRANSITIONS, type GrassTransitions, clampTransitions, groundUnderFar, leafSeenShare, leavesAtShare, resolveTransitions, tuftHalfWidth, tuftWidth } from "./transitions.ts";
export { type FieldMap, type GrassMap, type HeightGrid, type HeightSource, type MapSource, type MowSource, type MowStripes, type MowPattern, type CourseMower, MOW_PATTERNS, NO_GRASS, type SpeciesMapSource, type FieldMapSource, type HeightGridSource, heightAt, fieldMap, heightGrid, mowStripes, speciesMap } from "./field.ts";
export { GRASSES, type GrassName, MAX_SPECIES, MORE_GRASSES, MORE_PLANTS, MORE_TURF, NATIVE_GRASSES, WORLD_GRASSES, type PatchKind, STARTER_SPECIES, TURF_SPECIES, type Species, type TextureMode, type TipShape, checkSpecies, cloneSpecies, parseSpecies } from "./species.ts";
export { type Bloom, FLOWERS, type Flower, MAX_BLOOMS, MAX_FLOWERS, MAX_PETALS } from "./flowers.ts";
export { type SeedShape } from "./seedHeads.ts";
export { mixedMap } from "./mix.ts";
export { GRASS_PRESETS, type GrassPreset, applyPreset } from "./presets.ts";
export { type GrassMix, type MixMember, mixAt, mixChances, mostCover } from "./mixshare.ts";
export { probePlacement } from "./placement.ts";
export { createStillwater, type StillwaterFocus } from "./stillwater.ts";
export { RANK_SIDE, finePlace, grassRanks, rankMatrix, rankOf } from "./rank.ts";
export {
  GUST_ADVECT_RATE,
  GUST_WAVELENGTH_M,
  MAX_WIND_FORCES,
  type GustLightInput,
  type WindForce,
  type WindForceKind,
  evalGustEnvelopeCpu,
  evalGustLightCpu,
  evalGustLightGpu,
  evalLocalForcesCpu,
  evalWorldGustPhaseCpu,
  packWindForces,
} from "./wind.ts";
export { MAX_IMPRINTS, type TurfImprint } from "./imprints.ts";
export { DEFAULT_FAR_STREAKS, type FarStreaksOptions } from "./streaks.ts";
