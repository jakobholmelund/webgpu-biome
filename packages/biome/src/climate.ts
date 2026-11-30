// Solar ephemeris, physically grounded daylight tints, wind vector conversion,
// and continuous 365-day botanical phenology shared across trees, flora, and grass.

import { type AtmosphereOptions, DEFAULT_ATMOSPHERE, evalSkyScattering } from "webgpu-trees";

export interface ClimateOptions {
  /** Site latitude in degrees (-66..66). */
  latitude: number;
  /** Day of the year (1..365, where 1 = Jan 1). */
  day: number;
  /** Local solar hour (0..24). */
  hour: number;
  /** Wind heading in degrees clockwise from +z toward +x. */
  windHeading: number;
  /** Wind speed in metres per second. */
  windSpeed: number;
  /** Surface wetness / dew in `[0, 1]`. */
  wetness: number;
  /** Manual snow cover boost / override in `[0, 1]` (combines with `PhenologyState.winterSnow`). */
  snow: number;
  /** Summer turf drought stress in `[0, 1]`. */
  drought: number;
  /** Drifting cloud shadow cover in `[0, 1]`. */
  cloudCover: number;
  /** Bark crustose/foliose lichen cover in `[0, 1]`. */
  lichen: number;
  /** Physical atmosphere scattering parameters. */
  atmosphere: AtmosphereOptions;
}

export const DEFAULT_CLIMATE: ClimateOptions = {
  latitude: 55.7,
  day: 172,
  hour: 9.5,
  windHeading: 245,
  windSpeed: 4.2,
  wetness: 0.08,
  snow: 0,
  drought: 0,
  cloudCover: 0.22,
  lichen: 0.45,
  atmosphere: { ...DEFAULT_ATMOSPHERE },
};

export interface PhenologyState {
  /** Deciduous tree canopy leaf retention in `[0, 1]` (0 = winter bare, 1 = full summer canopy). */
  foliageRetention: number;
  /** Spring budburst freshness `[0, 1]`. */
  springFlush: number;
  /** Autumn senescence warmth `[0, 1]`. */
  autumnTurn: number;
  /** Turf strain variegation strength (`grass.look.strains`), strongest in spring & autumn. */
  strains: number;
  /** Late-summer heather (*Calluna*) bloom peak `[0, 1]`. */
  heatherBloom: number;
  /** Autumn mycorrhizal fungi fruiting window `[0, 1]`. */
  fungiSeason: number;
  /** Seasonal winter snowpack curve `[0, 0.86]` peaking in Jan/Feb & late Dec. */
  winterSnow: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Compute unit vector pointing toward the sun (`+x` east, `+y` up, `-z` north)
 * from site latitude (deg), day of year (1..365), and solar hour (0..24).
 * Clamps extreme low elevation gently above `-0.04` so shader lighting stays stable at dusk/dawn.
 */
export function evalSolarDirection(latitudeDeg: number, dayOfYear: number, hour: number): [number, number, number] {
  const d = ((dayOfYear - 1) % 365 + 365) % 365 + 1;
  // Cooper's solar declination equation.
  const decl = (23.44 * Math.PI) / 180 * Math.sin(((2 * Math.PI) / 365) * (d - 81));
  const lat = (Math.max(-66, Math.min(66, latitudeDeg)) * Math.PI) / 180;
  const ha = ((hour - 12) * 15 * Math.PI) / 180;

  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const east = -Math.cos(decl) * Math.sin(ha);
  const north = Math.cos(lat) * Math.sin(decl) - Math.sin(lat) * Math.cos(decl) * Math.cos(ha);
  const up = Math.max(0.035, sinAlt);

  const len = Math.hypot(east, up, north) || 1;
  return [east / len, up / len, -north / len];
}

/**
 * Evaluate continuous temperate/boreal phenology curves from day of year `1..365`.
 */
export function evalPhenology(dayOfYear: number): PhenologyState {
  const day = ((dayOfYear - 1) % 365 + 365) % 365 + 1;

  // Budburst days ~95..135; leaf-fall days ~275..322.
  const leafOut = smoothstep(95, 138, day);
  const leafKeep = 1 - smoothstep(275, 325, day);
  const foliageRetention = clamp01(Math.min(leafOut, leafKeep));

  const springFlush = clamp01(smoothstep(88, 120, day) * (1 - smoothstep(138, 175, day)));
  const autumnTurn = clamp01(smoothstep(245, 282, day) * (1 - smoothstep(318, 342, day)));
  const strains = clamp01(0.18 + 0.72 * Math.max(springFlush, autumnTurn));
  const heatherBloom = clamp01(smoothstep(205, 228, day) * (1 - smoothstep(252, 275, day)));
  const fungiSeason = clamp01(smoothstep(225, 258, day) * (1 - smoothstep(302, 330, day)));
  const winterSnow = clamp01(Math.min(0.86, 1 - smoothstep(42, 76, day) + smoothstep(322, 348, day)));

  return { foliageRetention, springFlush, autumnTurn, strains, heatherBloom, fungiSeason, winterSnow };
}

export type SeasonPreset = "Spring" | "Summer" | "LateSummer" | "Autumn" | "Winter";

/** Map a day of the year (`1..365`) to its nearest season preset label. */
export function seasonPresetForDay(dayOfYear: number): SeasonPreset {
  const d = ((dayOfYear - 1) % 365 + 365) % 365 + 1;
  if (d < 75 || d >= 330) return "Winter";
  if (d < 152) return "Spring";
  if (d < 210) return "Summer";
  if (d < 256) return "LateSummer";
  return "Autumn";
}

/** Combine explicit climate `snow` cover (`0..1`) truthfully without overriding user settings. */
export function effectiveSnow(
  climate: Pick<ClimateOptions, "snow">,
  _phenology?: Pick<PhenologyState, "winterSnow">,
): number {
  return clamp01(climate.snow);
}

/**
 * Derive balanced linear RGB `sunTint` and `shadeTint` from solar elevation and
 * `evalSkyScattering`, calibrated to match `webgpu-trees` and `webgpu-grass`.
 */
export function evalDaylightTints(
  sunDir: readonly [number, number, number],
  atm?: Partial<AtmosphereOptions>,
): { sunTint: [number, number, number]; shadeTint: [number, number, number] } {
  const elevDeg = (Math.asin(Math.min(1, Math.max(-1, sunDir[1]))) * 180) / Math.PI;
  const low = 1 - clamp01((elevDeg - 4) / 28);
  const s = low * low * (3 - 2 * low);

  // Sample zenith sky scattering to anchor cool ambient shade tone subtly to turbidity/ozone.
  const skyZenith = evalSkyScattering([0, 0.92, 0.39], sunDir, atm);
  const skyMax = Math.max(0.05, skyZenith[0], skyZenith[1], skyZenith[2]);
  const skyNorm: [number, number, number] = [skyZenith[0] / skyMax, skyZenith[1] / skyMax, skyZenith[2] / skyMax];

  const sunTint: [number, number, number] = [
    1.14 + 0.22 * s,
    1.04 - 0.14 * s,
    0.86 - 0.34 * s,
  ];
  const shadeTint: [number, number, number] = [
    (0.58 - 0.08 * s) * (0.85 + 0.15 * skyNorm[0]),
    (0.69 - 0.10 * s) * (0.85 + 0.15 * skyNorm[1]),
    (0.88 - 0.04 * s) * (0.85 + 0.15 * skyNorm[2]),
  ];
  return { sunTint, shadeTint };
}

/** Convert wind heading (deg) and speed (m/s) into `TreeEnvironment.wind` / `Grass.environment.wind`. */
export function windVectorFrom(headingDeg: number, speedMs: number): [number, number, number] {
  const rad = (headingDeg * Math.PI) / 180;
  return [Math.sin(rad), Math.cos(rad), Math.max(0, speedMs)];
}
