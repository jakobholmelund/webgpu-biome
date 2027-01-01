/** The planet and its air, and where the clouds lie in it. */

export const ATMOS_CONSTANTS = Object.freeze({
  R_EARTH_M: 6371000.0,
  R_EARTH_KM: 6371.0,
  R_ATMOS_KM: 6471.0,
  CLOUD_BOT_M: 1800.0,
  CLOUD_TOP_M: 5400.0,
  CLOUD_MID_M: 3600.0,
  CIRRUS_ALT_M: 9400.0,
  BSM_HALF_EXTENT_M: 22000.0,
  BSM_Z_OFFSET_M: 36000.0,
  FLUID_GRID_SIZE: 64,
  FLUID_SLICES_PER_FRAME: 16,
});

/**
 * How much of its sun the sky is drawn with, by day and under a moon: less than all of it, for a blue that reads deeper. The clouds in it
 * are lit by the same share, or they would stand far too bright before it. Asks for an `isNight` where it is written.
 */
export const SUN_SHARE_WGSL = "select(0.54, 0.18, isNight > 0.5)";
