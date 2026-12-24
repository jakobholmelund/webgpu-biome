// Layer 0: Infinite stateless macro climate, tectonics, parent lithology, and upwind orographic rain shadow.
// Zero DOM/WebGPU dependencies so Node tests, Web Workers, and GPU tile uploaders share exact values.

import { clamp01, fbm2, hash2f, lerp, ridgedFbm2, smoothstep, voronoi2, warpedFbm2 } from "./noise.ts";

export const MACRO_TILE_SIZE_M = 4096;
export const DEFAULT_ECOREGION_SCALE_M = 3000;
export const SEA_LEVEL_M = 0;

export const LITHOLOGY_IDS = [
  "granite",
  "limestoneKarst",
  "basalt",
  "redSandstone",
  "glacialSlate",
  "alluvialSand",
] as const;

export type LithologyId = (typeof LITHOLOGY_IDS)[number];

export interface LithologySpec {
  id: LithologyId;
  /** Erodibility resistance in `[0, 1]` (`1` = very hard cliff-forming rock, `0.2` = soft sand/alluvium). */
  hardness: number;
  /** Normalized soil pH in `[0, 1]` (~3.5..8.5). */
  basePh: number;
  /** Angle of repose for talus scree in degrees. */
  talusAngleDeg: number;
  /** Structural strata bench amplitude (m). */
  strataAmp: number;
  /** Vertical strata bench frequency (rad/m). */
  strataFreq: number;
  /** Primary `ROCK_SCAN_IDS` layer index hint (`0..4`). */
  bedrockLayerIndex: number;
}

export const LITHOLOGY_SPECS: Record<LithologyId, LithologySpec> = {
  granite: {
    id: "granite",
    hardness: 0.86,
    basePh: 0.34,
    talusAngleDeg: 37,
    strataAmp: 2.4,
    strataFreq: 0.04,
    bedrockLayerIndex: 0,
  },
  limestoneKarst: {
    id: "limestoneKarst",
    hardness: 0.74,
    basePh: 0.84,
    talusAngleDeg: 36,
    strataAmp: 6.8,
    strataFreq: 0.12,
    bedrockLayerIndex: 3,
  },
  basalt: {
    id: "basalt",
    hardness: 0.90,
    basePh: 0.58,
    talusAngleDeg: 38,
    strataAmp: 5.0,
    strataFreq: 0.09,
    bedrockLayerIndex: 4,
  },
  redSandstone: {
    id: "redSandstone",
    hardness: 0.60,
    basePh: 0.66,
    talusAngleDeg: 35,
    strataAmp: 7.6,
    strataFreq: 0.13,
    bedrockLayerIndex: 2,
  },
  glacialSlate: {
    id: "glacialSlate",
    hardness: 0.68,
    basePh: 0.42,
    talusAngleDeg: 34,
    strataAmp: 3.8,
    strataFreq: 0.08,
    bedrockLayerIndex: 1,
  },
  alluvialSand: {
    id: "alluvialSand",
    hardness: 0.26,
    basePh: 0.54,
    talusAngleDeg: 31,
    strataAmp: 0.6,
    strataFreq: 0.02,
    bedrockLayerIndex: 2,
  },
};

export interface MacroWorldConfig {
  seed: number;
  /** Characteristic ecoregion radius in metres (default `3000`). */
  ecoregionScaleM?: number;
  /** Peak alpine relief in metres above sea level (default `240`). */
  maxReliefM?: number;
  /** Target fraction of ocean shelf coverage in `[0.05, 0.65]` (default `0.26`). */
  seaCoverage?: number;
  /** Prevailing regional wind heading in degrees clockwise from `+z` toward `+x` (default `255`). */
  windHeadingDeg?: number;
}

export interface MacroSample {
  x: number;
  z: number;
  continentalness: number;
  uplift: number;
  baseElevationM: number;
  lithology: LithologyId;
  secondaryLithology: LithologyId;
  lithologyBlend: number;
  rockHardness: number;
  basePh: number;
  strikeRad: number;
  dipRad: number;
  seaLevelTempC: number;
  tempC: number;
  windDirX: number;
  windDirZ: number;
  precipitation: number;
  orographicDelta: number;
  saltSpray: number;
  glacialFactor: number;
}

function resolveMacroParams(config: MacroWorldConfig) {
  const seed = (config.seed | 0) || 1337;
  const ecoregionScaleM = Math.max(800, config.ecoregionScaleM ?? DEFAULT_ECOREGION_SCALE_M);
  const maxReliefM = Math.max(40, config.maxReliefM ?? 240);
  const seaCoverage = Math.min(0.65, Math.max(0.05, config.seaCoverage ?? 0.26));
  const seaThresh = 0.28 + (seaCoverage - 0.26) * 0.65;
  const windHeadingDeg = config.windHeadingDeg ?? 255;
  const windRad = (windHeadingDeg * Math.PI) / 180;
  const windDirX = Math.sin(windRad);
  const windDirZ = Math.cos(windRad);
  return { seed, ecoregionScaleM, maxReliefM, seaThresh, windDirX, windDirZ };
}

function sampleRawElevation(
  x: number,
  z: number,
  seed: number,
  invEco: number,
  maxReliefM: number,
  seaThresh: number,
): { continentalness: number; uplift: number; baseElevationM: number } {
  const cNoise = clamp01(0.5 + 0.92 * warpedFbm2(x * invEco * 0.44, z * invEco * 0.44, seed + 11, 0.52, 0.85, 4));
  const cMacro = clamp01(0.5 + 0.92 * fbm2(x * invEco * 0.19 + 4.3, z * invEco * 0.19 - 2.1, seed + 29, 2));
  const continentalness = clamp01(smoothstep(0.14, 0.86, cNoise * 0.72 + cMacro * 0.28));

  const landMask = smoothstep(seaThresh - 0.04, seaThresh + 0.24, continentalness);
  const deepSeaMask = smoothstep(seaThresh + 0.01, seaThresh - 0.22, continentalness);

  const ridge = ridgedFbm2(x * invEco * 0.62, z * invEco * 0.62, seed + 67, 5);
  const plateau = clamp01(0.5 + 0.85 * warpedFbm2(x * invEco * 0.38, z * invEco * 0.38, seed + 109, 0.4, 0.9, 3));
  const upliftRaw = clamp01(ridge * 0.72 + plateau * 0.28);
  const uplift = clamp01(upliftRaw * (0.25 + 0.75 * landMask));

  const shelfH = smoothstep(seaThresh - 0.02, seaThresh + 0.16, continentalness) * 16;
  // Purely zero-extra-noise tectonic differentiation using already-computed elevation primitives:
  const alpineW = smoothstep(0.45, 0.85, uplift);
  const mesaW = smoothstep(0.30, 0.72, plateau) * (1 - alpineW);
  const rawPlateau = Math.pow(plateau, 1.15) * 92;
  const pStep = 30;
  const pPhase = rawPlateau / pStep;
  const pFloor = Math.floor(pPhase);
  const steppedPlateau = (pFloor + smoothstep(0.52, 0.86, pPhase - pFloor)) * pStep;
  const plateauH = lerp(rawPlateau * 0.55, steppedPlateau, 0.82 * mesaW) * landMask;
  const mountainH = Math.pow(uplift, 1.55) * (0.85 + 0.30 * Math.pow(ridge, 1.32) * alpineW) * maxReliefM * landMask;
  const seaFloor = -34 * deepSeaMask;
  const baseElevationM = seaFloor + shelfH + plateauH + mountainH;

  return { continentalness, uplift, baseElevationM };
}

/**
 * Pure stateless query of all Layer 0 macro climate, geology, and orographic fields at world `(x, z)`.
 * Produces bit-identical results regardless of tile origin or evaluation order.
 */
export function sampleMacroField(x: number, z: number, config: MacroWorldConfig): MacroSample {
  const { seed, ecoregionScaleM, maxReliefM, seaThresh, windDirX, windDirZ } = resolveMacroParams(config);
  const invEco = 1 / ecoregionScaleM;

  const { continentalness, uplift, baseElevationM } = sampleRawElevation(
    x,
    z,
    seed,
    invEco,
    maxReliefM,
    seaThresh,
  );

  // Parent bedrock lithology via domain-warped Voronoi geological provinces.
  const wx = x * invEco * 0.58 + 0.32 * fbm2(x * invEco * 0.35, z * invEco * 0.35, seed + 313, 3);
  const wz = z * invEco * 0.58 + 0.32 * fbm2(x * invEco * 0.35 + 9.1, z * invEco * 0.35 - 5.4, seed + 331, 3);
  const vor = voronoi2(wx, wz, seed + 401, 0.76);
  const bedrockPool: readonly LithologyId[] = ["granite", "limestoneKarst", "basalt", "redSandstone", "glacialSlate"];
  const pickLith = (h: number, alt: number): LithologyId => {
    const idx = Math.min(bedrockPool.length - 1, Math.floor(h * bedrockPool.length));
    return bedrockPool[(idx + (alt ? 1 : 0)) % bedrockPool.length];
  };

  const isLowCoast = continentalness < seaThresh + 0.14 && uplift < 0.32;
  const primaryBase = pickLith(vor.cellHash, 0);
  const lithology: LithologyId = isLowCoast && baseElevationM < 18 ? "alluvialSand" : primaryBase;
  const secHash = hash2f(vor.cellX + 3, vor.cellZ - 5, seed + 457);
  const secondaryLithology: LithologyId = isLowCoast ? primaryBase : pickLith(secHash, 1);
  const lithologyBlend = clamp01(1 - smoothstep(0.02, 0.22, vor.edgeDist));

  const specA = LITHOLOGY_SPECS[lithology];
  const specB = LITHOLOGY_SPECS[secondaryLithology];
  const rockHardness = lerp(specA.hardness, specB.hardness, lithologyBlend * 0.5);
  const basePh = lerp(specA.basePh, specB.basePh, lithologyBlend * 0.5);
  const strikeRad = vor.cellHash * Math.PI * 2;
  const dipRad = 0.08 + 0.22 * hash2f(vor.cellX - 2, vor.cellZ + 7, seed + 499);

  // Temperature: macro latitudinal/regional baseline minus scenic elevation lapse rate.
  const tMacro = fbm2(x * invEco * 0.23, z * invEco * 0.23, seed + 701, 3);
  const seaLevelTempC = Math.min(26, Math.max(-1, 12.2 + 21.0 * tMacro));
  const tempC = seaLevelTempC - Math.max(0, baseElevationM) * 0.065;

  // Regional baseline moisture + 8-step upwind orographic rain-shadow march.
  const pNoise = clamp01(0.5 + 0.72 * warpedFbm2(x * invEco * 0.31, z * invEco * 0.31, seed + 907, 0.42, 0.8, 3));
  const maritimeBoost = 0.20 * (1 - smoothstep(seaThresh, seaThresh + 0.55, continentalness));
  const pBase = clamp01(pNoise + maritimeBoost);

  let maxUpwindH = -Infinity;
  let nearUpwindH = baseElevationM;
  const stepDistM = 280;
  for (let s = 1; s <= 8; s++) {
    const ux = x - windDirX * stepDistM * s;
    const uz = z - windDirZ * stepDistM * s;
    const uh = sampleRawElevation(ux, uz, seed, invEco, maxReliefM, seaThresh).baseElevationM;
    if (s <= 2) nearUpwindH = Math.min(nearUpwindH, uh);
    if (uh > maxUpwindH) maxUpwindH = uh;
  }

  const localH = Math.max(0, baseElevationM);
  const climbM = Math.max(0, localH - Math.max(0, nearUpwindH));
  const windwardLift = 0.32 * smoothstep(6, 85, climbM);
  const shadowExcessM = Math.max(0, maxUpwindH - localH - 8);
  const rainShadow = 0.48 * smoothstep(0, 105, shadowExcessM);
  const orographicDelta = windwardLift - rainShadow;
  const precipitation = clamp01(pBase + orographicDelta);

  const coastProximity = 1 - smoothstep(seaThresh - 0.02, seaThresh + 0.16, continentalness);
  const saltSpray = clamp01(coastProximity * smoothstep(26, 0, baseElevationM) * (0.45 + 0.55 * smoothstep(-0.2, 0.6, windwardLift * 3)));
  const glacialFactor = clamp01(
    smoothstep(9, 1.5, tempC) * smoothstep(0.32, 0.78, uplift) * smoothstep(0.28, 0.75, precipitation),
  );

  return {
    x,
    z,
    continentalness,
    uplift,
    baseElevationM,
    lithology,
    secondaryLithology,
    lithologyBlend,
    rockHardness,
    basePh,
    strikeRad,
    dipRad,
    seaLevelTempC,
    tempC,
    windDirX,
    windDirZ,
    precipitation,
    orographicDelta,
    saltSpray,
    glacialFactor,
  };
}

export interface MacroTileGrid {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  sizeM: number;
  res: number;
  cellM: number;
  baseElevationM: Float32Array;
  rockHardness: Float32Array;
  precipitation: Float32Array;
  tempC: Float32Array;
  continentalness: Float32Array;
  basePh: Float32Array;
  saltSpray: Float32Array;
  glacialFactor: Float32Array;
}

/** Bake a `(res × res)` coarse Layer 0 macro grid covering `MACRO_TILE_SIZE_M` for fast caching/GPU upload. */
export function bakeMacroTile(tx: number, tz: number, config: MacroWorldConfig, res = 33): MacroTileGrid {
  const r = Math.max(4, Math.floor(res));
  const x0 = tx * MACRO_TILE_SIZE_M;
  const z0 = tz * MACRO_TILE_SIZE_M;
  const cellM = MACRO_TILE_SIZE_M / (r - 1);
  const n = r * r;

  const baseElevationM = new Float32Array(n);
  const rockHardness = new Float32Array(n);
  const precipitation = new Float32Array(n);
  const tempC = new Float32Array(n);
  const continentalness = new Float32Array(n);
  const basePh = new Float32Array(n);
  const saltSpray = new Float32Array(n);
  const glacialFactor = new Float32Array(n);

  for (let j = 0; j < r; j++) {
    const z = z0 + j * cellM;
    for (let i = 0; i < r; i++) {
      const x = x0 + i * cellM;
      const s = sampleMacroField(x, z, config);
      const k = j * r + i;
      baseElevationM[k] = s.baseElevationM;
      rockHardness[k] = s.rockHardness;
      precipitation[k] = s.precipitation;
      tempC[k] = s.tempC;
      continentalness[k] = s.continentalness;
      basePh[k] = s.basePh;
      saltSpray[k] = s.saltSpray;
      glacialFactor[k] = s.glacialFactor;
    }
  }

  return {
    tx,
    tz,
    x0,
    z0,
    sizeM: MACRO_TILE_SIZE_M,
    res: r,
    cellM,
    baseElevationM,
    rockHardness,
    precipitation,
    tempC,
    continentalness,
    basePh,
    saltSpray,
    glacialFactor,
  };
}
