// Continuous 11-axis ecological niches across 9 real-world biogeographical provinces,
// built strictly from existing verified `webgpu-trees`, `webgpu-flora`, `webgpu-rocks`, and `webgpu-grass` assets.

import { ROCK_SPECIES } from "webgpu-rocks";
import { GRASSES, MORE_GRASSES, NATIVE_GRASSES, type Species as GrassSpecies } from "webgpu-grass";
import { clamp01, smoothstep } from "./noise.ts";
import { type LithologyId, type MacroWorldConfig, sampleMacroField } from "./macro.ts";

export type ProvinceId =
  | "temperateBroadleafValley"
  | "autumnContinentalRidge"
  | "pacificCathedralGorge"
  | "montaneLarchAlpine"
  | "nordicBorealTaiga"
  | "atlanticCoastalHeath"
  | "mediterraneanLimestoneKarst"
  | "subtropicalPalmLagoon"
  | "redRockSandstoneCanyon";

export const PROVINCE_IDS: readonly ProvinceId[] = [
  "temperateBroadleafValley",
  "autumnContinentalRidge",
  "pacificCathedralGorge",
  "montaneLarchAlpine",
  "nordicBorealTaiga",
  "atlanticCoastalHeath",
  "mediterraneanLimestoneKarst",
  "subtropicalPalmLagoon",
  "redRockSandstoneCanyon",
];

/** Exact 16 curated grass species keys (stays within `webgpu-grass` MAX_SPECIES = 16). */
export const CURATED_ENDLESS_GRASS_KEYS = [
  "hayMeadow",
  "fescueInSeed",
  "redFescueRough",
  "softRush",
  "marram",
  "sheepsFescue",
  "commonBent",
  "yorkshireFog",
  "wavyHairGrass",
  "creepingBent",
  "saltmarshRush",
  "purpleMoorGrass",
  "cottonGrass",
  "pendulousSedge",
  "lymeGrass",
  "tuftedHairGrass",
] as const;

export type CuratedGrassKey = (typeof CURATED_ENDLESS_GRASS_KEYS)[number];

/** Build the ordered 16-species array matching `CURATED_ENDLESS_GRASS_KEYS` indices `0..15`. */
export function buildEndlessGrassSpecies(): GrassSpecies[] {
  const table: Record<string, GrassSpecies> = {
    ...GRASSES,
    marram: MORE_GRASSES.marram,
    ...NATIVE_GRASSES,
  };
  return CURATED_ENDLESS_GRASS_KEYS.map((k) => {
    const sp = table[k];
    if (!sp) throw new Error(`Missing curated endless grass species: ${k}`);
    return sp;
  });
}

export const CURATED_GRASS_INDEX: Readonly<Record<CuratedGrassKey, number>> = Object.fromEntries(
  CURATED_ENDLESS_GRASS_KEYS.map((k, i) => [k, i]),
) as Record<CuratedGrassKey, number>;

/** Curated GPU tree palette loaded cleanly at endless-world boot (`<= 20` diverse architectures across all 9 provinces). */
export const ENDLESS_GPU_TREE_SPECIES: readonly string[] = [
  "Oak",
  "Beech",
  "Ash",
  "Black alder",
  "Crack willow",
  "Hawthorn",
  "Sugar maple",
  "Red oak",
  "Douglas fir",
  "Western red cedar",
  "European larch",
  "Spruce",
  "Scots pine",
  "Silver birch",
  "Corsican pine",
  "Gorse",
  "Stone pine",
  "Holm oak",
  "Canary date palm",
  "California sycamore",
];

const TREE_PALETTE_FALLBACK: Readonly<Record<string, string>> = {
  Hornbeam: "Beech",
  "Sycamore maple": "Sugar maple",
  "Sweet chestnut": "Oak",
  "Small-leaved lime": "Beech",
  "White willow": "Crack willow",
  "Black poplar": "Ash",
  Blackthorn: "Hawthorn",
  Elder: "Hawthorn",
  "Eastern white pine": "Scots pine",
  "American sweetgum": "Sugar maple",
  "Norway maple": "Sugar maple",
  "Western hemlock": "Douglas fir",
  "Sitka spruce": "Spruce",
  "Red alder": "Black alder",
  "Subalpine fir": "Spruce",
  "White spruce": "Spruce",
  Rowan: "Silver birch",
  Aspen: "Silver birch",
  "Sea buckthorn": "Gorse",
  "Scotch broom": "Gorse",
  "Aleppo pine": "Stone pine",
  "Monterey cypress": "Corsican pine",
  "Coast live oak": "Holm oak",
  "Queen palm": "Canary date palm",
  "Mexican fan palm": "Canary date palm",
  "California fan palm": "Canary date palm",
  "Torrey pine": "Corsican pine",
  "Monterey pine": "Corsican pine",
  "Southern magnolia": "Holm oak",
  "Canary Island pine": "Stone pine",
};

/** Resolve an ecological species name onto the actively loaded GPU tree palette (identity when loaded). */
export function mapTreeSpeciesToPalette(speciesName: string, loadedNames: ReadonlySet<string>): string {
  if (loadedNames.has(speciesName)) return speciesName;
  const fb = TREE_PALETTE_FALLBACK[speciesName];
  if (fb && loadedNames.has(fb)) return fb;
  for (const cand of ENDLESS_GPU_TREE_SPECIES) {
    if (loadedNames.has(cand)) return cand;
  }
  return loadedNames.values().next().value ?? speciesName;
}

export interface EcologicalEnv {
  tempC: number;
  precip: number;
  continentalness: number;
  insolation: number;
  soilDepth: number;
  moisture: number;
  soilPh: number;
  fertility: number;
  exposure: number;
  slopeDeg: number;
  light: number;
  height: number;
  riverDist: number;
  saltSpray: number;
  lithology: LithologyId;
}

export interface EcologicalNiche {
  tempC: readonly [number, number];
  precip: readonly [number, number];
  continentalness?: readonly [number, number];
  insolation?: readonly [number, number];
  soilDepth?: readonly [number, number];
  moisture?: readonly [number, number];
  soilPh?: readonly [number, number];
  fertility?: readonly [number, number];
  exposure?: readonly [number, number];
  maxSlopeDeg?: number;
  light?: readonly [number, number];
  /** Tolerance to canopy shading (`0` = obligate pioneer, `1` = deep shade climax). */
  shadeTolerance: number;
  /** Competitive stem extension / dominance rate `[0..1]`. */
  growthRate: number;
  /** Root anchorage depth multiplier `[0..1]`. */
  rootDepth: number;
  maxHeightM: number;
  crownRadiusM: number;
  lithologyAffinity?: readonly LithologyId[];
}

function bandFit(v: number, band: readonly [number, number] | undefined, pad: number): number {
  if (!band) return 1;
  const [lo, hi] = band;
  if (v >= lo && v <= hi) return 1;
  const d = v < lo ? lo - v : v - hi;
  return Math.exp(-0.5 * (d / Math.max(1e-4, pad)) ** 2);
}

/** Smooth multiplicative 11-axis Gaussian/plateau ecological suitability in `[0, 1]`. */
export function evalEcologicalFitness(env: EcologicalEnv, niche: EcologicalNiche): number {
  if (niche.maxSlopeDeg !== undefined && env.slopeDeg > niche.maxSlopeDeg + 10) return 0;
  const slopeFit =
    niche.maxSlopeDeg !== undefined && env.slopeDeg > niche.maxSlopeDeg
      ? Math.max(0, 1 - (env.slopeDeg - niche.maxSlopeDeg) / 10)
      : 1;

  let lithBoost = 1;
  if (niche.lithologyAffinity && niche.lithologyAffinity.length > 0) {
    lithBoost = niche.lithologyAffinity.includes(env.lithology) ? 1.18 : 0.78;
  }

  const lightScore = bandFit(env.light, niche.light ?? [1 - niche.shadeTolerance * 0.92, 1], 0.24);

  return clamp01(
    slopeFit *
      lithBoost *
      bandFit(env.tempC, niche.tempC, 4.5) *
      bandFit(env.precip, niche.precip, 0.22) *
      bandFit(env.continentalness, niche.continentalness, 0.25) *
      bandFit(env.insolation, niche.insolation, 0.22) *
      bandFit(env.soilDepth, niche.soilDepth, 0.22) *
      bandFit(env.moisture, niche.moisture, 0.24) *
      bandFit(env.soilPh, niche.soilPh, 0.22) *
      bandFit(env.fertility, niche.fertility, 0.24) *
      bandFit(env.exposure, niche.exposure, 0.25) *
      lightScore,
  );
}

export interface TreeGuildSpec {
  speciesName: string;
  weight: number;
  role: "canopy" | "pioneer" | "riparian" | "mantle";
  autumnWeight: number;
  conifer: boolean;
  niche: EcologicalNiche;
}

export interface FloraGuildSpec {
  speciesId: string;
  weight: number;
  clonal: boolean;
  riparian?: boolean;
  minShelter?: number;
  maxShelter?: number;
  minSoilDepth?: number;
  maxSoilDepth?: number;
  insolationRange?: readonly [number, number];
}

export interface ProvinceSpec {
  id: ProvinceId;
  label: string;
  climateTarget: {
    tempC: readonly [number, number];
    precip: readonly [number, number];
    continentalness: readonly [number, number];
    insolation?: readonly [number, number];
    saltSpray?: readonly [number, number];
    lithology?: readonly LithologyId[];
  };
  clouds: {
    formation: "fair-cumulus" | "towering-thunderhead" | "wispy-cirrus-mix" | "lenticular-waves" | "stratocumulus-sea";
    skyPreset: "golden-cumulus" | "daylight-summer" | "silver-lining" | "pastel-dawn" | "storm-light";
    coverage: number;
    valleyMist: number;
  };
  waterTint: readonly [number, number, number];
  waterAbsorb: readonly [number, number, number];
  /** Biome upland canopy cover scalar `[0..1]` differentiating closed forests vs open karst/canyon scrub. */
  canopyCoverScale: number;
  /** Strength of riparian cottonwood/alder/palm oases near water channels `[0..1]`. */
  riparianBoost: number;
  trees: readonly TreeGuildSpec[];
  rocks: readonly (keyof typeof ROCK_SPECIES)[];
  flora: readonly FloraGuildSpec[];
  grass: {
    primary: CuratedGrassKey;
    secondary: CuratedGrassKey;
    wet: CuratedGrassKey;
    maxLitterForGrass: number;
  };
}

const makeNiche = (
  partial: Partial<EcologicalNiche> & Pick<EcologicalNiche, "tempC" | "precip" | "maxHeightM" | "crownRadiusM">,
): EcologicalNiche => ({
  shadeTolerance: 0.5,
  growthRate: 0.6,
  rootDepth: 0.6,
  maxSlopeDeg: 44,
  ...partial,
});

export const PROVINCES: Record<ProvinceId, ProvinceSpec> = {
  temperateBroadleafValley: {
    id: "temperateBroadleafValley",
    label: "Temperate Broadleaf River Valleys",
    climateTarget: {
      tempC: [9, 17],
      precip: [0.42, 0.78],
      continentalness: [0.22, 0.78],
      lithology: ["alluvialSand", "granite", "limestoneKarst"],
    },
    clouds: { formation: "fair-cumulus", skyPreset: "daylight-summer", coverage: 0.56, valleyMist: 0.42 },
    waterTint: [0.06, 0.22, 0.24],
    waterAbsorb: [0.38, 0.14, 0.16],
    canopyCoverScale: 0.90,
    riparianBoost: 0.55,
    trees: [
      {
        speciesName: "Oak",
        weight: 1.15,
        role: "canopy",
        autumnWeight: 0.45,
        conifer: false,
        niche: makeNiche({ tempC: [8, 19], precip: [0.35, 0.85], soilDepth: [0.35, 2.5], insolation: [0.4, 0.95], shadeTolerance: 0.48, growthRate: 0.62, rootDepth: 0.9, maxHeightM: 25, crownRadiusM: 7.5 }),
      },
      {
        speciesName: "Beech",
        weight: 1.1,
        role: "canopy",
        autumnWeight: 0.62,
        conifer: false,
        niche: makeNiche({ tempC: [7, 16], precip: [0.45, 0.9], soilDepth: [0.3, 2.5], insolation: [0.2, 0.72], shadeTolerance: 0.86, growthRate: 0.7, rootDepth: 0.72, maxHeightM: 28, crownRadiusM: 7.2 }),
      },
      {
        speciesName: "Ash",
        weight: 0.75,
        role: "canopy",
        autumnWeight: 0.35,
        conifer: false,
        niche: makeNiche({ tempC: [8, 17], precip: [0.45, 0.88], soilDepth: [0.4, 2.5], moisture: [0.45, 0.95], shadeTolerance: 0.42, growthRate: 0.78, rootDepth: 0.75, maxHeightM: 24, crownRadiusM: 6.2 }),
      },
      {
        speciesName: "Hornbeam",
        weight: 0.55,
        role: "canopy",
        autumnWeight: 0.42,
        conifer: false,
        niche: makeNiche({ tempC: [7, 16], precip: [0.4, 0.82], soilDepth: [0.3, 2.0], shadeTolerance: 0.82, growthRate: 0.56, rootDepth: 0.7, maxHeightM: 18, crownRadiusM: 5.2 }),
      },
      {
        speciesName: "Black alder",
        weight: 1.1,
        role: "riparian",
        autumnWeight: 0.25,
        conifer: false,
        niche: makeNiche({ tempC: [6, 17], precip: [0.4, 0.98], soilDepth: [0.25, 2.5], moisture: [0.65, 1.0], shadeTolerance: 0.45, growthRate: 0.74, rootDepth: 0.85, maxHeightM: 18, crownRadiusM: 4.8 }),
      },
      {
        speciesName: "Crack willow",
        weight: 1.0,
        role: "riparian",
        autumnWeight: 0.25,
        conifer: false,
        niche: makeNiche({ tempC: [7, 19], precip: [0.35, 0.95], moisture: [0.7, 1.0], shadeTolerance: 0.28, growthRate: 0.85, rootDepth: 0.8, maxHeightM: 16, crownRadiusM: 5.5 }),
      },
      {
        speciesName: "Hawthorn",
        weight: 0.75,
        role: "mantle",
        autumnWeight: 0.35,
        conifer: false,
        niche: makeNiche({ tempC: [6, 18], precip: [0.32, 0.85], insolation: [0.45, 1.0], shadeTolerance: 0.3, growthRate: 0.45, rootDepth: 0.55, maxHeightM: 7.5, crownRadiusM: 3.1 }),
      },
      {
        speciesName: "Elder",
        weight: 0.5,
        role: "mantle",
        autumnWeight: 0.2,
        conifer: false,
        niche: makeNiche({ tempC: [7, 18], precip: [0.4, 0.9], fertility: [0.45, 1.0], shadeTolerance: 0.55, growthRate: 0.55, rootDepth: 0.45, maxHeightM: 6.0, crownRadiusM: 2.6 }),
      },
    ],
    rocks: ["mossyWoodlandBoulder", "riverCobbles", "graniteErratic"],
    flora: [
      { speciesId: "bluebell", weight: 1.1, clonal: true, minShelter: 0.28, minSoilDepth: 0.25 },
      { speciesId: "woodAnemone", weight: 0.85, clonal: true, minShelter: 0.32 },
      { speciesId: "ramsons", weight: 0.8, clonal: true, minShelter: 0.35, riparian: true },
      { speciesId: "ladyFern", weight: 0.95, clonal: false, minShelter: 0.3 },
      { speciesId: "foxglove", weight: 0.65, clonal: false, maxShelter: 0.55 },
      { speciesId: "forestSedge", weight: 1.0, clonal: true, riparian: true },
      { speciesId: "nurseLog", weight: 0.45, clonal: false, minShelter: 0.42 },
    ],
    grass: { primary: "hayMeadow", secondary: "yorkshireFog", wet: "pendulousSedge", maxLitterForGrass: 0.65 },
  },

  autumnContinentalRidge: {
    id: "autumnContinentalRidge",
    label: "Autumn Continental Deciduous Ridges",
    climateTarget: {
      tempC: [5, 12],
      precip: [0.42, 0.74],
      continentalness: [0.48, 0.98],
      lithology: ["granite", "glacialSlate"],
    },
    clouds: { formation: "fair-cumulus", skyPreset: "golden-cumulus", coverage: 0.44, valleyMist: 0.48 },
    waterTint: [0.07, 0.2, 0.22],
    waterAbsorb: [0.4, 0.16, 0.18],
    canopyCoverScale: 0.88,
    riparianBoost: 0.50,
    trees: [
      {
        speciesName: "Sugar maple",
        weight: 1.25,
        role: "canopy",
        autumnWeight: 0.98,
        conifer: false,
        niche: makeNiche({ tempC: [3, 14], precip: [0.4, 0.85], soilDepth: [0.35, 2.4], shadeTolerance: 0.8, growthRate: 0.68, rootDepth: 0.78, maxHeightM: 26, crownRadiusM: 6.8 }),
      },
      {
        speciesName: "Red oak",
        weight: 1.0,
        role: "canopy",
        autumnWeight: 0.88,
        conifer: false,
        niche: makeNiche({ tempC: [4, 15], precip: [0.35, 0.8], insolation: [0.45, 0.98], shadeTolerance: 0.44, growthRate: 0.7, rootDepth: 0.85, maxHeightM: 25, crownRadiusM: 7.0 }),
      },
      {
        speciesName: "American sweetgum",
        weight: 0.7,
        role: "canopy",
        autumnWeight: 0.92,
        conifer: false,
        niche: makeNiche({ tempC: [7, 17], precip: [0.45, 0.88], soilDepth: [0.4, 2.5], shadeTolerance: 0.38, growthRate: 0.72, rootDepth: 0.75, maxHeightM: 24, crownRadiusM: 5.8 }),
      },
      {
        speciesName: "Eastern white pine",
        weight: 0.65,
        role: "canopy",
        autumnWeight: 0.0,
        conifer: true,
        niche: makeNiche({ tempC: [2, 13], precip: [0.35, 0.82], soilDepth: [0.22, 1.8], shadeTolerance: 0.46, growthRate: 0.76, rootDepth: 0.7, maxHeightM: 28, crownRadiusM: 5.4 }),
      },
      {
        speciesName: "Silver birch",
        weight: 0.75,
        role: "pioneer",
        autumnWeight: 0.85,
        conifer: false,
        niche: makeNiche({ tempC: [1, 14], precip: [0.3, 0.85], shadeTolerance: 0.16, growthRate: 0.82, rootDepth: 0.52, maxHeightM: 17, crownRadiusM: 4.1 }),
      },
    ],
    rocks: ["graniteErratic", "mossyWoodlandBoulder", "screeTalus"],
    flora: [
      { speciesId: "bracken", weight: 1.0, clonal: true, maxShelter: 0.6 },
      { speciesId: "woodSorrel", weight: 0.8, clonal: true, minShelter: 0.38 },
      { speciesId: "chanterelle", weight: 0.55, clonal: false, minShelter: 0.48 },
      { speciesId: "boletus", weight: 0.45, clonal: false, minShelter: 0.45 },
      { speciesId: "turkeyTail", weight: 0.4, clonal: false, minShelter: 0.45 },
    ],
    grass: { primary: "redFescueRough", secondary: "fescueInSeed", wet: "wavyHairGrass", maxLitterForGrass: 0.58 },
  },

  pacificCathedralGorge: {
    id: "pacificCathedralGorge",
    label: "Pacific Cathedral Conifer Gorges",
    climateTarget: {
      tempC: [5, 13],
      precip: [0.68, 1.0],
      continentalness: [0.1, 0.55],
      insolation: [0.05, 0.62],
      lithology: ["granite", "basalt", "glacialSlate"],
    },
    clouds: { formation: "towering-thunderhead", skyPreset: "silver-lining", coverage: 0.66, valleyMist: 0.82 },
    waterTint: [0.04, 0.24, 0.22],
    waterAbsorb: [0.36, 0.12, 0.14],
    canopyCoverScale: 1.0,
    riparianBoost: 0.62,
    trees: [
      {
        speciesName: "Douglas fir",
        weight: 1.35,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [4, 15], precip: [0.55, 1.0], soilDepth: [0.32, 2.8], shadeTolerance: 0.52, growthRate: 0.9, rootDepth: 0.88, maxHeightM: 38, crownRadiusM: 5.6 }),
      },
      {
        speciesName: "Western red cedar",
        weight: 1.15,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [4, 14], precip: [0.62, 1.0], insolation: [0.08, 0.68], moisture: [0.5, 0.96], shadeTolerance: 0.88, growthRate: 0.78, rootDepth: 0.82, maxHeightM: 34, crownRadiusM: 5.8 }),
      },
      {
        speciesName: "Western hemlock",
        weight: 0.9,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [3, 13], precip: [0.65, 1.0], insolation: [0.05, 0.6], shadeTolerance: 0.94, growthRate: 0.7, rootDepth: 0.75, maxHeightM: 31, crownRadiusM: 5.0 }),
      },
      {
        speciesName: "Sitka spruce",
        weight: 0.75,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [4, 13], precip: [0.65, 1.0], continentalness: [0.05, 0.42], shadeTolerance: 0.7, growthRate: 0.82, rootDepth: 0.72, maxHeightM: 32, crownRadiusM: 5.2 }),
      },
      {
        speciesName: "Red alder",
        weight: 0.95,
        role: "riparian",
        autumnWeight: 0.35,
        conifer: false,
        niche: makeNiche({ tempC: [5, 15], precip: [0.55, 1.0], moisture: [0.62, 1.0], shadeTolerance: 0.25, growthRate: 0.86, rootDepth: 0.7, maxHeightM: 18, crownRadiusM: 4.5 }),
      },
    ],
    rocks: ["mossyWoodlandBoulder", "graniteErratic", "riverCobbles"],
    flora: [
      { speciesId: "swordFern", weight: 1.35, clonal: true, minShelter: 0.32 },
      { speciesId: "woodSorrel", weight: 1.0, clonal: true, minShelter: 0.45 },
      { speciesId: "nurseLog", weight: 0.68, clonal: false, minShelter: 0.5 },
      { speciesId: "chanterelle", weight: 0.45, clonal: false, minShelter: 0.55 },
      { speciesId: "royalFern", weight: 0.7, clonal: false, riparian: true },
    ],
    grass: { primary: "pendulousSedge", secondary: "wavyHairGrass", wet: "softRush", maxLitterForGrass: 0.44 },
  },

  montaneLarchAlpine: {
    id: "montaneLarchAlpine",
    label: "Montane Larch & Alpine Crags",
    climateTarget: {
      tempC: [0.5, 8.5],
      precip: [0.42, 0.82],
      continentalness: [0.25, 0.95],
      lithology: ["granite", "glacialSlate", "basalt"],
    },
    clouds: { formation: "lenticular-waves", skyPreset: "daylight-summer", coverage: 0.52, valleyMist: 0.30 },
    waterTint: [0.06, 0.3, 0.34],
    waterAbsorb: [0.34, 0.1, 0.08],
    canopyCoverScale: 0.50,
    riparianBoost: 0.42,
    trees: [
      {
        speciesName: "European larch",
        weight: 1.25,
        role: "canopy",
        autumnWeight: 0.95,
        conifer: true,
        niche: makeNiche({ tempC: [-1, 8.5], precip: [0.35, 0.85], insolation: [0.42, 1.0], soilDepth: [0.14, 1.5], shadeTolerance: 0.22, growthRate: 0.65, rootDepth: 0.75, maxHeightM: 22, crownRadiusM: 4.3, maxSlopeDeg: 46 }),
      },
      {
        speciesName: "Subalpine fir",
        weight: 0.95,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [-2, 6.5], precip: [0.48, 0.92], insolation: [0.05, 0.64], shadeTolerance: 0.84, growthRate: 0.56, rootDepth: 0.72, maxHeightM: 21, crownRadiusM: 3.6, maxSlopeDeg: 48 }),
      },
      {
        speciesName: "Spruce",
        weight: 1.05,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [0, 8], precip: [0.45, 0.92], insolation: [0.08, 0.68], shadeTolerance: 0.78, growthRate: 0.68, rootDepth: 0.68, maxHeightM: 25, crownRadiusM: 4.0 }),
      },
      {
        speciesName: "Scots pine",
        weight: 0.85,
        role: "pioneer",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [0, 11], precip: [0.24, 0.68], insolation: [0.5, 1.0], soilDepth: [0.1, 1.4], shadeTolerance: 0.2, growthRate: 0.62, rootDepth: 0.85, maxHeightM: 19, crownRadiusM: 4.2, maxSlopeDeg: 48 }),
      },
      {
        speciesName: "Rowan",
        weight: 0.55,
        role: "mantle",
        autumnWeight: 0.72,
        conifer: false,
        niche: makeNiche({ tempC: [-1, 10], precip: [0.35, 0.9], soilDepth: [0.12, 1.4], shadeTolerance: 0.42, growthRate: 0.5, rootDepth: 0.6, maxHeightM: 10, crownRadiusM: 3.0 }),
      },
    ],
    rocks: ["alpineSchistCrag", "basaltColumnCrag", "glacialSlateScree", "screeTalus"],
    flora: [
      { speciesId: "bilberry", weight: 1.15, clonal: true, minShelter: 0.15 },
      { speciesId: "heather", weight: 0.95, clonal: true, maxShelter: 0.55 },
      { speciesId: "swordFern", weight: 0.55, clonal: true, minShelter: 0.35, insolationRange: [0.0, 0.55] },
      { speciesId: "cottonGrassTussock", weight: 0.75, clonal: true, riparian: true },
    ],
    grass: { primary: "sheepsFescue", secondary: "fescueInSeed", wet: "softRush", maxLitterForGrass: 0.52 },
  },

  nordicBorealTaiga: {
    id: "nordicBorealTaiga",
    label: "Nordic Boreal Taiga & Glacial Tarns",
    climateTarget: {
      tempC: [-2, 6.5],
      precip: [0.38, 0.78],
      continentalness: [0.32, 0.92],
      lithology: ["granite", "glacialSlate"],
    },
    clouds: { formation: "wispy-cirrus-mix", skyPreset: "silver-lining", coverage: 0.46, valleyMist: 0.64 },
    waterTint: [0.11, 0.13, 0.08],
    waterAbsorb: [0.22, 0.32, 0.46],
    canopyCoverScale: 0.80,
    riparianBoost: 0.48,
    trees: [
      {
        speciesName: "Spruce",
        weight: 1.25,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [-3, 7.5], precip: [0.4, 0.88], soilPh: [0.15, 0.58], shadeTolerance: 0.82, growthRate: 0.66, rootDepth: 0.64, maxHeightM: 24, crownRadiusM: 3.8 }),
      },
      {
        speciesName: "White spruce",
        weight: 0.95,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [-4, 6.5], precip: [0.35, 0.82], soilPh: [0.2, 0.65], shadeTolerance: 0.74, growthRate: 0.6, rootDepth: 0.66, maxHeightM: 22, crownRadiusM: 3.6 }),
      },
      {
        speciesName: "Scots pine",
        weight: 1.1,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [-2, 9], precip: [0.24, 0.72], soilPh: [0.15, 0.55], insolation: [0.44, 1.0], shadeTolerance: 0.22, growthRate: 0.64, rootDepth: 0.84, maxHeightM: 21, crownRadiusM: 4.4 }),
      },
      {
        speciesName: "Silver birch",
        weight: 0.85,
        role: "pioneer",
        autumnWeight: 0.88,
        conifer: false,
        niche: makeNiche({ tempC: [-2, 9], precip: [0.32, 0.85], shadeTolerance: 0.18, growthRate: 0.8, rootDepth: 0.52, maxHeightM: 17, crownRadiusM: 3.9 }),
      },
      {
        speciesName: "Aspen",
        weight: 0.68,
        role: "pioneer",
        autumnWeight: 0.94,
        conifer: false,
        niche: makeNiche({ tempC: [-2, 9], precip: [0.32, 0.82], shadeTolerance: 0.14, growthRate: 0.84, rootDepth: 0.62, maxHeightM: 19, crownRadiusM: 3.8 }),
      },
      {
        speciesName: "Black alder",
        weight: 0.65,
        role: "riparian",
        autumnWeight: 0.2,
        conifer: false,
        niche: makeNiche({ tempC: [0, 10], precip: [0.45, 0.95], moisture: [0.65, 1.0], shadeTolerance: 0.45, growthRate: 0.7, rootDepth: 0.8, maxHeightM: 15, crownRadiusM: 4.0 }),
      },
    ],
    rocks: ["graniteErratic", "peatHagBank", "riverCobbles"],
    flora: [
      { speciesId: "bilberry", weight: 1.2, clonal: true, minShelter: 0.22 },
      { speciesId: "heather", weight: 1.0, clonal: true, maxShelter: 0.55 },
      { speciesId: "crowberry", weight: 0.9, clonal: true },
      { speciesId: "cloudberry", weight: 0.7, clonal: true, riparian: true },
      { speciesId: "cottonGrassTussock", weight: 0.95, clonal: true, riparian: true },
      { speciesId: "flyAgaric", weight: 0.35, clonal: false, minShelter: 0.38 },
    ],
    grass: { primary: "wavyHairGrass", secondary: "purpleMoorGrass", wet: "cottonGrass", maxLitterForGrass: 0.48 },
  },

  atlanticCoastalHeath: {
    id: "atlanticCoastalHeath",
    label: "Atlantic Coastal Heath & Dunes",
    climateTarget: {
      tempC: [7, 15],
      precip: [0.45, 0.88],
      continentalness: [0.0, 0.32],
      saltSpray: [0.22, 1.0],
      lithology: ["alluvialSand", "granite"],
    },
    clouds: { formation: "stratocumulus-sea", skyPreset: "silver-lining", coverage: 0.56, valleyMist: 0.36 },
    waterTint: [0.05, 0.2, 0.28],
    waterAbsorb: [0.32, 0.16, 0.12],
    canopyCoverScale: 0.34,
    riparianBoost: 0.40,
    trees: [
      {
        speciesName: "Corsican pine",
        weight: 1.05,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [6, 17], precip: [0.38, 0.88], continentalness: [0.0, 0.45], exposure: [0.2, 0.92], shadeTolerance: 0.28, growthRate: 0.7, rootDepth: 0.88, maxHeightM: 18, crownRadiusM: 4.5 }),
      },
      {
        speciesName: "Scots pine",
        weight: 0.8,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [5, 16], precip: [0.35, 0.85], continentalness: [0.0, 0.5], exposure: [0.15, 0.82], shadeTolerance: 0.22, growthRate: 0.62, rootDepth: 0.8, maxHeightM: 15, crownRadiusM: 4.2 }),
      },
      {
        speciesName: "Silver birch",
        weight: 0.65,
        role: "pioneer",
        autumnWeight: 0.6,
        conifer: false,
        niche: makeNiche({ tempC: [6, 16], precip: [0.4, 0.88], exposure: [0.05, 0.68], shadeTolerance: 0.18, growthRate: 0.74, rootDepth: 0.55, maxHeightM: 14, crownRadiusM: 3.8 }),
      },
      {
        speciesName: "Sea buckthorn",
        weight: 0.95,
        role: "mantle",
        autumnWeight: 0.2,
        conifer: false,
        niche: makeNiche({ tempC: [6, 18], precip: [0.32, 0.85], continentalness: [0.0, 0.35], exposure: [0.35, 1.0], shadeTolerance: 0.12, growthRate: 0.52, rootDepth: 0.75, maxHeightM: 4.2, crownRadiusM: 2.2 }),
      },
      {
        speciesName: "Gorse",
        weight: 1.15,
        role: "mantle",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [6, 17], precip: [0.38, 0.88], exposure: [0.25, 0.96], soilPh: [0.15, 0.55], shadeTolerance: 0.12, growthRate: 0.48, rootDepth: 0.65, maxHeightM: 2.8, crownRadiusM: 2.0 }),
      },
    ],
    rocks: ["coastalGraniteOutcrop", "peatHagBank", "coastalShingle"],
    flora: [
      { speciesId: "heather", weight: 1.4, clonal: true, maxShelter: 0.48 },
      { speciesId: "bellHeather", weight: 1.1, clonal: true, maxShelter: 0.45 },
      { speciesId: "crowberry", weight: 0.75, clonal: true },
      { speciesId: "bracken", weight: 0.75, clonal: true, maxShelter: 0.55 },
    ],
    grass: { primary: "marram", secondary: "sheepsFescue", wet: "saltmarshRush", maxLitterForGrass: 0.72 },
  },

  mediterraneanLimestoneKarst: {
    id: "mediterraneanLimestoneKarst",
    label: "Mediterranean Limestone Karst & Coves",
    climateTarget: {
      tempC: [14, 23],
      precip: [0.14, 0.45],
      continentalness: [0.05, 0.72],
      insolation: [0.55, 1.0],
      lithology: ["limestoneKarst", "basalt"],
    },
    clouds: { formation: "fair-cumulus", skyPreset: "golden-cumulus", coverage: 0.50, valleyMist: 0.16 },
    waterTint: [0.06, 0.42, 0.48],
    waterAbsorb: [0.26, 0.08, 0.08],
    canopyCoverScale: 0.28,
    riparianBoost: 0.52,
    trees: [
      {
        speciesName: "Stone pine",
        weight: 1.25,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [12, 24], precip: [0.12, 0.52], insolation: [0.48, 1.0], soilPh: [0.48, 1.0], shadeTolerance: 0.18, growthRate: 0.65, rootDepth: 0.9, maxHeightM: 21, crownRadiusM: 6.4 }),
      },
      {
        speciesName: "Aleppo pine",
        weight: 1.1,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [13, 25], precip: [0.08, 0.48], insolation: [0.5, 1.0], soilPh: [0.55, 1.0], soilDepth: [0.08, 1.6], shadeTolerance: 0.16, growthRate: 0.62, rootDepth: 0.92, maxHeightM: 18, crownRadiusM: 5.0, maxSlopeDeg: 48 }),
      },
      {
        speciesName: "Holm oak",
        weight: 1.05,
        role: "canopy",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [12, 24], precip: [0.18, 0.55], soilPh: [0.45, 0.95], shadeTolerance: 0.62, growthRate: 0.54, rootDepth: 0.92, maxHeightM: 17, crownRadiusM: 5.8 }),
      },
      {
        speciesName: "Monterey cypress",
        weight: 0.72,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [11, 21], precip: [0.22, 0.62], continentalness: [0.0, 0.35], exposure: [0.25, 0.92], shadeTolerance: 0.34, growthRate: 0.66, rootDepth: 0.85, maxHeightM: 19, crownRadiusM: 5.4 }),
      },
      {
        speciesName: "Gorse",
        weight: 0.75,
        role: "mantle",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [10, 23], precip: [0.14, 0.52], insolation: [0.5, 1.0], shadeTolerance: 0.12, growthRate: 0.45, rootDepth: 0.6, maxHeightM: 2.6, crownRadiusM: 1.9 }),
      },
    ],
    rocks: ["limestoneKarstLedge", "limestonePavement", "travertineBoulder", "screeTalus", "coastalShingle"],
    flora: [
      { speciesId: "cistusScrub", weight: 1.35, clonal: true, maxShelter: 0.48, insolationRange: [0.48, 1.0] },
      { speciesId: "hartstongueFern", weight: 0.55, clonal: false, minShelter: 0.35, maxSoilDepth: 0.45 },
      { speciesId: "climbingIvy", weight: 0.5, clonal: true, minShelter: 0.4 },
    ],
    grass: { primary: "fescueInSeed", secondary: "sheepsFescue", wet: "redFescueRough", maxLitterForGrass: 0.75 },
  },

  subtropicalPalmLagoon: {
    id: "subtropicalPalmLagoon",
    label: "Subtropical Palm Lagoons & Deltas",
    climateTarget: {
      tempC: [18, 28],
      precip: [0.44, 0.92],
      continentalness: [0.0, 0.42],
      lithology: ["alluvialSand", "limestoneKarst"],
    },
    clouds: { formation: "fair-cumulus", skyPreset: "pastel-dawn", coverage: 0.45, valleyMist: 0.34 },
    waterTint: [0.05, 0.46, 0.48],
    waterAbsorb: [0.24, 0.08, 0.09],
    canopyCoverScale: 0.56,
    riparianBoost: 0.60,
    trees: [
      {
        speciesName: "Canary date palm",
        weight: 1.25,
        role: "canopy",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [16, 29], precip: [0.3, 0.95], continentalness: [0.0, 0.55], shadeTolerance: 0.32, growthRate: 0.62, rootDepth: 0.78, maxHeightM: 16, crownRadiusM: 4.5 }),
      },
      {
        speciesName: "Mexican fan palm",
        weight: 0.95,
        role: "canopy",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [17, 29], precip: [0.24, 0.92], shadeTolerance: 0.24, growthRate: 0.72, rootDepth: 0.72, maxHeightM: 21, crownRadiusM: 3.4 }),
      },
      {
        speciesName: "California fan palm",
        weight: 0.85,
        role: "riparian",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [16, 30], precip: [0.18, 0.92], moisture: [0.55, 1.0], shadeTolerance: 0.25, growthRate: 0.65, rootDepth: 0.8, maxHeightM: 18, crownRadiusM: 3.8 }),
      },
      {
        speciesName: "Torrey pine",
        weight: 0.7,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [15, 25], precip: [0.2, 0.65], continentalness: [0.0, 0.45], shadeTolerance: 0.22, growthRate: 0.64, rootDepth: 0.85, maxHeightM: 17, crownRadiusM: 4.6 }),
      },
      {
        speciesName: "Southern magnolia",
        weight: 0.78,
        role: "canopy",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [15, 28], precip: [0.45, 0.95], soilDepth: [0.35, 2.5], shadeTolerance: 0.68, growthRate: 0.6, rootDepth: 0.8, maxHeightM: 20, crownRadiusM: 5.5 }),
      },
    ],
    rocks: ["travertineBoulder", "coastalGraniteOutcrop", "coastalShingle"],
    flora: [
      { speciesId: "royalFern", weight: 1.0, clonal: false, riparian: true },
      { speciesId: "swordFern", weight: 0.9, clonal: true, minShelter: 0.25 },
      { speciesId: "forestSedge", weight: 1.15, clonal: true, riparian: true },
    ],
    grass: { primary: "marram", secondary: "creepingBent", wet: "saltmarshRush", maxLitterForGrass: 0.72 },
  },

  redRockSandstoneCanyon: {
    id: "redRockSandstoneCanyon",
    label: "Red-Rock Sandstone Canyons & Riparian Oases",
    climateTarget: {
      tempC: [8.5, 28],
      precip: [0.0, 0.34],
      continentalness: [0.38, 1.0],
      insolation: [0.5, 1.0],
      lithology: ["redSandstone"],
    },
    clouds: { formation: "wispy-cirrus-mix", skyPreset: "golden-cumulus", coverage: 0.48, valleyMist: 0.18 },
    waterTint: [0.16, 0.24, 0.2],
    waterAbsorb: [0.38, 0.2, 0.16],
    canopyCoverScale: 0.06,
    riparianBoost: 0.82,
    trees: [
      {
        speciesName: "California sycamore",
        weight: 1.3,
        role: "riparian",
        autumnWeight: 0.55,
        conifer: false,
        niche: makeNiche({ tempC: [11, 27], precip: [0.05, 0.55], moisture: [0.58, 1.0], soilDepth: [0.3, 2.4], shadeTolerance: 0.35, growthRate: 0.76, rootDepth: 0.9, maxHeightM: 22, crownRadiusM: 6.2 }),
      },
      {
        speciesName: "Crack willow",
        weight: 1.0,
        role: "riparian",
        autumnWeight: 0.3,
        conifer: false,
        niche: makeNiche({ tempC: [10, 27], precip: [0.05, 0.6], moisture: [0.68, 1.0], shadeTolerance: 0.25, growthRate: 0.82, rootDepth: 0.85, maxHeightM: 15, crownRadiusM: 4.8 }),
      },
      {
        speciesName: "Gorse",
        weight: 0.95,
        role: "mantle",
        autumnWeight: 0,
        conifer: false,
        niche: makeNiche({ tempC: [8, 28], precip: [0.0, 0.36], soilDepth: [0.06, 1.2], insolation: [0.45, 1.0], shadeTolerance: 0.12, growthRate: 0.45, rootDepth: 0.85, maxHeightM: 2.6, crownRadiusM: 1.8 }),
      },
      {
        speciesName: "Aleppo pine",
        weight: 0.9,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [12, 27], precip: [0.05, 0.38], soilDepth: [0.08, 1.4], insolation: [0.45, 1.0], shadeTolerance: 0.16, growthRate: 0.54, rootDepth: 0.92, maxHeightM: 14, crownRadiusM: 4.0, maxSlopeDeg: 48 }),
      },
      {
        speciesName: "Torrey pine",
        weight: 0.7,
        role: "canopy",
        autumnWeight: 0,
        conifer: true,
        niche: makeNiche({ tempC: [13, 26], precip: [0.06, 0.42], soilDepth: [0.1, 1.5], shadeTolerance: 0.18, growthRate: 0.52, rootDepth: 0.9, maxHeightM: 13, crownRadiusM: 3.8 }),
      },
    ],
    rocks: ["redSandstoneLedge", "screeTalus", "riverCobbles"],
    flora: [
      { speciesId: "forestSedge", weight: 1.2, clonal: true, riparian: true },
      { speciesId: "royalFern", weight: 0.75, clonal: false, riparian: true },
      { speciesId: "cistusScrub", weight: 0.65, clonal: true, maxShelter: 0.4 },
    ],
    grass: { primary: "sheepsFescue", secondary: "fescueInSeed", wet: "softRush", maxLitterForGrass: 0.7 },
  },
};

/** Compute normalized continuous affinity weights across all 9 provinces at an ecological state. */
export function computeProvinceWeights(env: {
  tempC: number;
  precip: number;
  continentalness: number;
  insolation: number;
  saltSpray: number;
  lithology: LithologyId;
}): Record<ProvinceId, number> {
  const raw: Record<ProvinceId, number> = {
    temperateBroadleafValley: 0,
    autumnContinentalRidge: 0,
    pacificCathedralGorge: 0,
    montaneLarchAlpine: 0,
    nordicBorealTaiga: 0,
    atlanticCoastalHeath: 0,
    mediterraneanLimestoneKarst: 0,
    subtropicalPalmLagoon: 0,
    redRockSandstoneCanyon: 0,
  };

  let sum = 0;
  for (const id of PROVINCE_IDS) {
    const t = PROVINCES[id].climateTarget;
    let w =
      bandFit(env.tempC, t.tempC, 4.2) *
      bandFit(env.precip, t.precip, 0.18) *
      bandFit(env.continentalness, t.continentalness, 0.22);
    if (t.insolation) w *= bandFit(env.insolation, t.insolation, 0.22);
    if (t.saltSpray) w *= 0.45 + 0.85 * bandFit(env.saltSpray, t.saltSpray, 0.18);
    if (t.lithology) w *= t.lithology.includes(env.lithology) ? 1.65 : 0.48;
    w = Math.pow(Math.max(1e-5, w), 1.65);
    raw[id] = w;
    sum += w;
  }

  const inv = 1 / Math.max(1e-6, sum);
  for (const id of PROVINCE_IDS) raw[id] *= inv;
  return raw;
}

export function dominantProvince(env: Parameters<typeof computeProvinceWeights>[0]): {
  id: ProvinceId;
  weight: number;
  weights: Record<ProvinceId, number>;
} {
  const weights = computeProvinceWeights(env);
  let best: ProvinceId = PROVINCE_IDS[0];
  let bestW = -1;
  for (const id of PROVINCE_IDS) {
    if (weights[id] > bestW) {
      bestW = weights[id];
      best = id;
    }
  }
  return { id: best, weight: bestW, weights };
}

export interface ProvinceAnchor {
  provinceId: ProvinceId;
  x: number;
  z: number;
  score: number;
  elevationM: number;
  headingRad?: number;
}

/** Deterministic world search locating scene-framed, interior-pure representative sites for all 9 provinces. */
export function findProvinceLocations(
  config: MacroWorldConfig,
  searchRadiusM = 27000,
  stepM = 540,
): Record<ProvinceId, ProvinceAnchor> {
  interface Cand {
    x: number;
    z: number;
    w: number;
    preScore: number;
    elev: number;
    tempC: number;
    precip: number;
    lithology: LithologyId;
  }
  const continentalSet = new Set<ProvinceId>([
    "redRockSandstoneCanyon",
    "montaneLarchAlpine",
    "temperateBroadleafValley",
    "autumnContinentalRidge",
    "nordicBorealTaiga",
  ]);
  const seaCoverage = Math.min(0.65, Math.max(0.05, config.seaCoverage ?? 0.26));
  const seaThresh = 0.28 + (seaCoverage - 0.26) * 0.65;
  const topCands: Record<ProvinceId, Cand[]> = {
    temperateBroadleafValley: [],
    autumnContinentalRidge: [],
    pacificCathedralGorge: [],
    montaneLarchAlpine: [],
    nordicBorealTaiga: [],
    atlanticCoastalHeath: [],
    mediterraneanLimestoneKarst: [],
    subtropicalPalmLagoon: [],
    redRockSandstoneCanyon: [],
  };

  for (let z = -searchRadiusM; z <= searchRadiusM; z += stepM) {
    for (let x = -searchRadiusM; x <= searchRadiusM; x += stepM) {
      const m = sampleMacroField(x, z, config);
      if (m.baseElevationM < 2.0) continue;
      const weights = computeProvinceWeights({
        tempC: m.tempC,
        precip: m.precipitation,
        continentalness: m.continentalness,
        insolation: 0.5,
        saltSpray: m.saltSpray,
        lithology: m.lithology,
      });

      let domId: ProvinceId = PROVINCE_IDS[0];
      let domW = -1;
      for (const id of PROVINCE_IDS) {
        if (weights[id] > domW) {
          domW = weights[id];
          domId = id;
        }
      }

      let preScore = domW;
      if (continentalSet.has(domId)) {
        preScore += m.continentalness * 0.35;
        if (m.continentalness < seaThresh + 0.14) preScore -= 0.45;
      }
      if (domId === "redRockSandstoneCanyon") {
        if (m.lithology === "redSandstone") preScore += 0.65;
        if (m.baseElevationM >= 38 && m.baseElevationM <= 125) preScore += 0.25;
      } else if (domId === "montaneLarchAlpine") {
        if (m.baseElevationM >= 52 && m.baseElevationM <= 112 && m.tempC >= 1.5 && m.tempC <= 6.8) preScore += 0.75;
      } else if (domId === "temperateBroadleafValley") {
        if (
          m.tempC >= 11 &&
          m.tempC <= 18.5 &&
          m.precipitation >= 0.48 &&
          m.baseElevationM >= 16 &&
          m.baseElevationM <= 82 &&
          m.lithology !== "limestoneKarst" &&
          m.lithology !== "redSandstone"
        ) {
          preScore += 0.85;
        }
      }

      const list = topCands[domId];
      const cand: Cand = {
        x,
        z,
        w: domW,
        preScore,
        elev: m.baseElevationM,
        tempC: m.tempC,
        precip: m.precipitation,
        lithology: m.lithology,
      };
      if (list.length < 64) {
        list.push(cand);
        if (list.length === 64) list.sort((a, b) => a.preScore - b.preScore);
      } else if (preScore > list[0].preScore) {
        list[0] = cand;
        list.sort((a, b) => a.preScore - b.preScore);
      }
    }
  }

  const best: Partial<Record<ProvinceId, ProvinceAnchor>> = {};

  for (const id of PROVINCE_IDS) {
    const cands = topCands[id];
    if (cands.length === 0) {
      best[id] = { provinceId: id, x: 0, z: 0, score: 0, elevationM: 12, headingRad: 0.45 };
      continue;
    }

    let bestAnchor: ProvinceAnchor | null = null;
    for (const c of cands) {
      let puritySum = 0;
      let oceanHits = 0;
      let minRayH = c.elev;
      let maxRayH = c.elev;
      let bestRayHeading = 0.45;
      let bestRayScore = -Infinity;
      let bestRayOceanHits = 0;
      let bestRayPurity2400 = 0;

      for (let r = 0; r < 8; r++) {
        const ang = (r / 8) * Math.PI * 2;
        const dx = Math.sin(ang);
        const dz = Math.cos(ang);
        const flankAngL = ang - 0.52;
        const flankAngR = ang + 0.52;

        const m420 = sampleMacroField(c.x + dx * 420, c.z + dz * 420, config);
        const m1100 = sampleMacroField(c.x + dx * 1100, c.z + dz * 1100, config);
        const m1800 = sampleMacroField(c.x + dx * 1800, c.z + dz * 1800, config);
        const m2400 = sampleMacroField(c.x + dx * 2400, c.z + dz * 2400, config);
        const mFlankL = sampleMacroField(c.x + Math.sin(flankAngL) * 1400, c.z + Math.cos(flankAngL) * 1400, config);
        const mFlankR = sampleMacroField(c.x + Math.sin(flankAngR) * 1400, c.z + Math.cos(flankAngR) * 1400, config);

        const w1100 = computeProvinceWeights({
          tempC: m1100.tempC,
          precip: m1100.precipitation,
          continentalness: m1100.continentalness,
          insolation: 0.5,
          saltSpray: m1100.saltSpray,
          lithology: m1100.lithology,
        })[id];
        const w2400 = computeProvinceWeights({
          tempC: m2400.tempC,
          precip: m2400.precipitation,
          continentalness: m2400.continentalness,
          insolation: 0.5,
          saltSpray: m2400.saltSpray,
          lithology: m2400.lithology,
        })[id];
        puritySum += w1100 * 0.65 + w2400 * 0.35;

        let coneOceanHits = 0;
        if (m420.baseElevationM < 1) coneOceanHits++;
        if (m1100.baseElevationM < 1) coneOceanHits++;
        if (m1800.baseElevationM < 1) coneOceanHits++;
        if (m2400.baseElevationM < 1) coneOceanHits++;
        if (mFlankL.baseElevationM < 1) coneOceanHits++;
        if (mFlankR.baseElevationM < 1) coneOceanHits++;
        if (coneOceanHits > 0) oceanHits += coneOceanHits;

        minRayH = Math.min(minRayH, m420.baseElevationM, m1100.baseElevationM);
        maxRayH = Math.max(maxRayH, m420.baseElevationM, m1100.baseElevationM, m2400.baseElevationM);

        let rayScore = 0;
        if (id === "redRockSandstoneCanyon") {
          const cliffGain420 = Math.max(0, m420.baseElevationM - c.elev);
          const cliffGain1100 = Math.max(0, m1100.baseElevationM - c.elev);
          rayScore =
            cliffGain420 * 0.55 +
            cliffGain1100 * 0.45 +
            w1100 * 24 +
            w2400 * 26 -
            coneOceanHits * 90;
        } else if (id === "montaneLarchAlpine") {
          const nearLarch = m420.baseElevationM >= 55 && m420.baseElevationM <= 118 ? 22 : -14;
          const farPeaks = smoothstep(130, 195, Math.max(m1100.baseElevationM, m2400.baseElevationM)) * 38;
          rayScore = nearLarch + farPeaks + w1100 * 22 + w2400 * 14 - coneOceanHits * 75;
        } else {
          rayScore =
            Math.abs(m420.baseElevationM - c.elev) * 0.45 +
            w1100 * 18 +
            w2400 * 14 -
            (continentalSet.has(id) ? coneOceanHits * 60 : 0);
        }
        if (rayScore > bestRayScore) {
          bestRayScore = rayScore;
          bestRayHeading = ang;
          bestRayOceanHits = coneOceanHits;
          bestRayPurity2400 = w2400;
        }
      }

      const purityAvg = puritySum / 8;
      const relief = maxRayH - minRayH;
      let totalScore = c.w * 1.1 + purityAvg * 0.9 + smoothstep(14, 72, relief) * 0.35;

      if (continentalSet.has(id)) {
        if (oceanHits > 0) totalScore -= 0.55 * Math.min(1, oceanHits / 8);
        if (bestRayOceanHits > 0) totalScore -= 1.8;
      }

      if (id === "redRockSandstoneCanyon") {
        // Require pure inland red sandstone lithology + deep stepped mesa canyon vista
        if (c.lithology === "redSandstone") totalScore += 0.85;
        totalScore += bestRayPurity2400 * 0.90 + smoothstep(18, 70, maxRayH - c.elev) * 0.70;
        if (c.elev > 135) totalScore -= 0.30;
      } else if (id === "montaneLarchAlpine") {
        // Anchor in the subalpine golden-larch treeline ecotone (52..118 m macro) looking up at 155+ m snowy peaks
        const inLarchBand = c.elev >= 52 && c.elev <= 118 && c.tempC >= 1.2 && c.tempC <= 7.0 ? 1.15 : -0.60;
        const seesPeaks = smoothstep(145, 200, maxRayH) * 0.85;
        totalScore += inLarchBand + seesPeaks;
      } else if (id === "temperateBroadleafValley") {
        const lushValley =
          c.tempC >= 11 &&
          c.tempC <= 18.5 &&
          c.precip >= 0.48 &&
          c.elev >= 16 &&
          c.elev <= 82 &&
          c.lithology !== "limestoneKarst" &&
          c.lithology !== "redSandstone"
            ? 0.95
            : -0.35;
        totalScore += lushValley;
      }

      if (!bestAnchor || totalScore > bestAnchor.score) {
        bestAnchor = {
          provinceId: id,
          x: c.x,
          z: c.z,
          score: totalScore,
          elevationM: c.elev,
          headingRad: bestRayHeading,
        };
      }
    }

    if (bestAnchor) best[id] = bestAnchor;
  }

  return best as Record<ProvinceId, ProvinceAnchor>;
}
