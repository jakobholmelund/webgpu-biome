// Canonical ecological recipe specs and shared CPU solve helper for `webgpu-biome`.
// Pure ES2022 + `.ts` + `webgpu-trees` (zero runtime `"webgpu-grass"` import) so
// both Node (`mcp/studio.ts`, `node --test`) and the WebGPU engine solve the exact same world.

import { ALL_SPECIES } from "webgpu-trees";
import { type ClimateOptions, DEFAULT_CLIMATE, type PhenologyState, evalPhenology } from "./climate.ts";
import { type EcotoneRules, type SolvedBiome, solveBiomeStrata } from "./ecotone.ts";
import { REDWOOD_TRAIL_SPEC, type SubstrateGrid, type TerrainShape, evalFootpathProfile, makePresetTerrain } from "./substrate.ts";
import { type WaterConfig } from "./water.ts";

export type BiomeRecipeId =
  | "woodlandMeadow"
  | "danishCoastalHeath"
  | "montaneValley"
  | "mediterraneanKarst"
  | "borealTaiga"
  | "palmLagoon"
  | "coastRedwood";

export type BiomePose = readonly [number, number, number, number, number];
export type BiomeCameraStops = Partial<Record<"edge" | "under" | "floor", BiomePose>>;

export const DEFAULT_SOLVE_SETTINGS = {
  terrainCell: 1,
  mapCell: 0.5,
  canopyCell: 2,
  seed: 1337,
} as const;

export interface BiomeEcologySpec {
  id: BiomeRecipeId;
  title: string;
  shortTitle?: string;
  subtitle: string;
  terrain: TerrainShape;
  defaultSide: number;
  climate: Partial<ClimateOptions>;
  water?: WaterConfig;
  mow?: { width?: number; heading?: number; x?: number; z?: number };
  rules: EcotoneRules;
  /** Default camera pose `[x, z, eyeHeight, yaw, pitch]`. */
  vista: BiomePose;
  /** Curated preset camera stops inside dry, representative zones of this biome. */
  views?: BiomeCameraStops;
}

export interface SolveRecipeResult {
  grid: SubstrateGrid;
  solved: SolvedBiome;
  phenology: PhenologyState;
  side: number;
  day: number;
  seed: number;
}

/** Canonical ecosystem solve shared between Biome Studio MCP and `createBiome`. */
export function solveRecipeBiome(
  spec: BiomeEcologySpec,
  opts?: { side?: number; day?: number; seed?: number; rules?: EcotoneRules },
): SolveRecipeResult {
  const side = opts?.side ?? spec.defaultSide;
  const day = opts?.day ?? spec.climate.day ?? DEFAULT_CLIMATE.day;
  const seed = opts?.seed ?? DEFAULT_SOLVE_SETTINGS.seed;
  const phenology = evalPhenology(day);
  const grid = makePresetTerrain(spec.terrain, side, DEFAULT_SOLVE_SETTINGS.terrainCell);
  const solved = solveBiomeStrata({
    substrate: grid,
    rules: opts?.rules ?? spec.rules,
    treeSpecies: ALL_SPECIES,
    mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
    canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
    foliageRetention: phenology.foliageRetention,
    windHeading: spec.climate.windHeading,
    seed,
    rootHeave: true,
  });
  return { grid, solved, phenology, side, day, seed };
}

export const BIOME_ECOLOGY_SPECS: Record<BiomeRecipeId, BiomeEcologySpec> = {
  woodlandMeadow: {
    id: "woodlandMeadow",
    title: "Woodland Meadow",
    shortTitle: "Woodland",
    subtitle: "Oak & beech wood grading through a hawthorn mantle into wildflower meadows and a mown ride.",
    terrain: "woodland-meadow",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 55.7,
      day: 172,
      hour: 9.5,
      windHeading: 245,
      windSpeed: 4.0,
    },
    water: {
      level: -1.75,
      shallowColor: [0.08, 0.14, 0.08],
      deepColor: [0.02, 0.045, 0.035],
      clarity: 1.4,
      ripple: 0.35,
    },
    mow: { width: 2.8, heading: 82 },
    vista: [0, 82, 4.5, 0.08, -0.1],
    views: {
      edge: [-40, -28, 1.78, -3.14, -0.07],
      under: [20, -28, 1.72, 0.45, 0.03],
      floor: [5, 26, 0.62, 2.94, -0.2],
    },
    rules: {
      treeSpacing: 6.8,
      maxTrees: 950,
      rockSlopeDeg: 32,
      maxCanopyShelterForGrass: 0.72,
      maxLitterForGrass: 0.76,
      waterLevel: -1.75,
      maxRocks: 650,
      rocks: [
        { speciesId: "mossyWoodlandBoulder", mode: "outcrop", spacing: 8.5, colonyRadius: 9, weight: 1.0, niche: { moisture: [0.35, 0.85], elevation: [0.2, 12], maxSlopeDeg: 28 }, scaleRange: [0.75, 1.35] },
        { speciesId: "graniteErratic", mode: "outcrop", spacing: 18.0, colonyRadius: 12, weight: 0.65, niche: { elevation: [0.5, 12], maxSlopeDeg: 26 }, scaleRange: [0.8, 1.4] },
        { speciesId: "riverCobbles", mode: "streambed", spacing: 3.4, colonyRadius: 6, weight: 1.1, suppressesTurf: false, niche: { moisture: [0.72, 1.0], elevation: [-4, -1.15], maxSlopeDeg: 18 }, scaleRange: [0.7, 1.25] },
      ],
      mownRow: 0,
      pathFn(x, z) {
        // Winding meadow ride + realistic double-rut woodland lane with a grassy center median.
        const rideZ = 34 + 10 * Math.sin(x / 36) + 1.4 * Math.sin(x / 11);
        const pathX = -14 + 9 * Math.sin(z / 28) + 1.2 * Math.cos(z / 9.5);
        const dLane = Math.abs(x - pathX);
        if (z < rideZ + 1.4 && dLane < 2.35 + 0.45 * Math.sin(z * 0.21)) {
          const rutW = 0.46 + 0.1 * Math.sin(z * 0.31 + x * 0.19);
          if (Math.abs(dLane - 0.98) < rutW) return "bare";
          return "mown";
        }
        const dRide = Math.abs(z - rideZ);
        if (dRide < 3.15 + 0.5 * Math.sin(x * 0.14)) {
          if (Math.abs(dRide - 1.05) < 0.42 && Math.sin(x * 0.08 + 0.4) > -0.25) return "bare";
          return "mown";
        }
        return null;
      },
      overstory: [
        { speciesName: "Oak", weight: 2.1, role: "canopy", niche: { moisture: [0.32, 0.78], soilPh: [0.42, 0.82], elevation: [-1, 10], maxSlopeDeg: 28 } },
        { speciesName: "Sweet chestnut", weight: 1.35, role: "canopy", niche: { moisture: [0.28, 0.68], soilPh: [0.3, 0.7], elevation: [1.0, 12], maxSlopeDeg: 28 } },
        { speciesName: "Beech", weight: 1.9, role: "canopy", niche: { moisture: [0.34, 0.72], soilPh: [0.45, 0.8], fertility: [0.42, 0.9], elevation: [1.5, 12], maxSlopeDeg: 30 } },
        { speciesName: "Silver birch", weight: 1.5, role: "pioneer", niche: { moisture: [0.22, 0.68], soilPh: [0.22, 0.72], elevation: [0.5, 12], maxSlopeDeg: 32 } },
        { speciesName: "Scots pine", weight: 2.2, role: "canopy", niche: { moisture: [0.15, 0.56], soilPh: [0.15, 0.52], elevation: [1.8, 12], maxSlopeDeg: 32 } },
        { speciesName: "Black alder", weight: 2.4, role: "canopy", niche: { moisture: [0.68, 1.0], fertility: [0.45, 1.0], elevation: [-4, 1.8], maxSlopeDeg: 22 } },
        { speciesName: "Crack willow", weight: 1.4, role: "canopy", niche: { moisture: [0.65, 1.0], elevation: [-4, 2.2], maxSlopeDeg: 24 } },
        { speciesName: "Hawthorn", weight: 1.3, role: "mantle", niche: { moisture: [0.3, 0.72], elevation: [0.4, 3.2], maxSlopeDeg: 26 } },
        { speciesName: "Blackthorn", weight: 1.0, role: "mantle", niche: { moisture: [0.32, 0.7], elevation: [0.6, 2.8], maxSlopeDeg: 24 } },
        { speciesName: "Elder", weight: 0.9, role: "mantle", niche: { moisture: [0.48, 0.85], fertility: [0.55, 1.0], elevation: [0.2, 2.8], maxSlopeDeg: 24 } },
      ],
      maxFlora: 13500,
      maxEpiphytes: 1800,
      flora: [
        { speciesId: "bluebell", spacing: 0.82, colonyRadius: 11.5, weight: 1.15, minShelter: 0.25, niche: { moisture: [0.35, 0.8], fertility: [0.35, 0.9], maxSlopeDeg: 26 } },
        { speciesId: "woodAnemone", spacing: 0.9, colonyRadius: 9.0, weight: 1.0, minShelter: 0.3, niche: { moisture: [0.4, 0.85], soilPh: [0.35, 0.85], maxSlopeDeg: 24 } },
        { speciesId: "woodSorrel", spacing: 0.88, colonyRadius: 8.5, weight: 1.0, minShelter: 0.28, niche: { moisture: [0.35, 0.9], soilPh: [0.15, 0.75], maxSlopeDeg: 26 } },
        { speciesId: "ramsons", spacing: 0.96, colonyRadius: 11.0, weight: 1.05, minShelter: 0.35, niche: { moisture: [0.6, 0.98], fertility: [0.52, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "ladyFern", spacing: 1.45, colonyRadius: 4.4, weight: 0.95, minShelter: 0.32, niche: { moisture: [0.5, 0.95], maxSlopeDeg: 28 } },
        { speciesId: "hartstongueFern", spacing: 1.4, colonyRadius: 3.6, weight: 0.85, minShelter: 0.28, niche: { moisture: [0.45, 0.9], maxSlopeDeg: 28 } },
        { speciesId: "forestSedge", spacing: 1.28, colonyRadius: 9.5, weight: 0.88, minShelter: 0.28, niche: { moisture: [0.42, 0.88], maxSlopeDeg: 26 } },
        { speciesId: "forestSedge", spacing: 0.82, colonyRadius: 7.5, weight: 1.35, emergentDepth: 0.25, maxAboveWater: 0.34, scaleRange: [1.2, 1.85], clonal: false, niche: { moisture: [0.55, 1.0], maxSlopeDeg: 22 } },
        { speciesId: "royalFern", spacing: 1.35, colonyRadius: 4.5, weight: 0.95, emergentDepth: 0.08, maxAboveWater: 0.6, scaleRange: [0.9, 1.35], niche: { moisture: [0.62, 1.0], maxSlopeDeg: 22 } },
        { speciesId: "bracken", spacing: 1.35, colonyRadius: 14.0, weight: 1.15, maxShelter: 0.58, niche: { soilPh: [0.1, 0.52], moisture: [0.2, 0.65], maxSlopeDeg: 28 } },
        { speciesId: "foxglove", spacing: 2.2, colonyRadius: 4.0, weight: 0.72, maxShelter: 0.55, niche: { light: [0.42, 0.92], soilPh: [0.15, 0.6], maxSlopeDeg: 28 } },
        { speciesId: "chanterelle", spacing: 1.9, colonyRadius: 2.4, weight: 0.85, minShelter: 0.3, minMycorrhiza: 0.35, niche: { moisture: [0.4, 0.82], maxSlopeDeg: 22 } },
        { speciesId: "flyAgaric", spacing: 2.6, colonyRadius: 2.8, weight: 0.78, minMycorrhiza: 0.4, niche: { soilPh: [0.1, 0.58], moisture: [0.3, 0.78], maxSlopeDeg: 22 } },
        { speciesId: "boletus", spacing: 2.8, colonyRadius: 2.8, weight: 0.72, minShelter: 0.25, minMycorrhiza: 0.38, niche: { moisture: [0.35, 0.78], maxSlopeDeg: 22 } },
        { speciesId: "inkcap", spacing: 2.1, colonyRadius: 2.2, weight: 0.75, minShelter: 0.2, niche: { moisture: [0.45, 0.9], fertility: [0.4, 1.0], maxSlopeDeg: 22 } },
        { speciesId: "nurseLog", spacing: 7.5, colonyRadius: 8.0, weight: 0.65, minShelter: 0.42, suppressesTurf: true, niche: { moisture: [0.32, 0.9], maxSlopeDeg: 20 } },
      ],
      epiphytes: [
        { speciesId: "climbingIvy", hostSpecies: ["Oak", "Sweet chestnut", "Beech", "Black alder", "Ash"], attachment: "trunk-vine", chance: 0.48, minShelter: 0.25 },
        { speciesId: "tinderConk", hostSpecies: ["Silver birch", "Beech", "Black alder"], attachment: "trunk-shelf", chance: 0.28, minShelter: 0.3 },
        { speciesId: "sulphurShelf", hostSpecies: ["Oak", "Sweet chestnut"], attachment: "trunk-shelf", chance: 0.22, minShelter: 0.2 },
        { speciesId: "turkeyTail", hostSpecies: ["Oak", "Beech", "Silver birch"], attachment: "trunk-shelf", chance: 0.24, minShelter: 0.22 },
      ],
      turf: [
        { row: 1, weight: 1.8, niche: { light: [0.55, 1.0], moisture: [0.58, 1.0], fertility: [0.5, 1.0] } },
        { row: 2, weight: 1.6, niche: { light: [0.62, 1.0], moisture: [0.28, 0.68], soilPh: [0.42, 0.95] } },
        { row: 3, weight: 1.5, niche: { light: [0.26, 0.72], moisture: [0.32, 0.82], soilPh: [0.35, 0.85] } },
        { row: 4, weight: 1.4, niche: { light: [0.22, 0.62], moisture: [0.18, 0.65] } },
        { row: 5, weight: 1.7, niche: { light: [0.35, 1.0], soilPh: [0.05, 0.44], moisture: [0.15, 0.6] } },
        { row: 6, weight: 1.6, niche: { light: [0.25, 0.75], moisture: [0.7, 1.0] } },
        { row: 7, weight: 1.5, niche: { light: [0.55, 1.0], moisture: [0.35, 0.72], soilPh: [0.48, 0.9] } },
      ],
    },
  },
  danishCoastalHeath: {
    id: "danishCoastalHeath",
    title: "Danish Coastal Heath",
    shortTitle: "Coastal Heath",
    subtitle: "Wind-sculpted dunes, sea buckthorn & gorse scrub, coastal slacks, and Scots/Corsican pine shelterbelts.",
    terrain: "coastal-dunes",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 56.4,
      day: 224,
      hour: 16.5,
      windHeading: 278,
      windSpeed: 6.4,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 2.6, hazeDensity: 1.35, hazeScaleHeight: 160 },
    },
    water: {
      level: -1.5,
      shallowColor: [0.08, 0.17, 0.15],
      deepColor: [0.02, 0.05, 0.06],
      clarity: 1.6,
      ripple: 0.5,
    },
    vista: [-22, -64, 5.2, -0.45, -0.12],
    views: {
      edge: [-48, -52, 1.78, 1.57, -0.07],
      under: [-76, -56, 1.7, -0.45, 0.03],
      floor: [31, 54, 0.62, 3.03, -0.2],
    },
    rules: {
      treeSpacing: 7.4,
      maxTrees: 700,
      rockSlopeDeg: 25,
      maxCanopyShelterForGrass: 0.68,
      maxLitterForGrass: 0.72,
      waterLevel: -1.5,
      allowDryBareGround: true,
      maxRocks: 750,
      rocks: [
        { speciesId: "coastalGraniteOutcrop", mode: "outcrop", spacing: 11.0, colonyRadius: 10, weight: 1.0, niche: { exposure: [0.35, 1.0], elevation: [2.4, 16], maxSlopeDeg: 28 }, scaleRange: [0.75, 1.4] },
        { speciesId: "graniteErratic", mode: "outcrop", spacing: 16.0, colonyRadius: 10, weight: 0.7, niche: { soilPh: [0.05, 0.48], elevation: [2.0, 14], maxSlopeDeg: 26 }, scaleRange: [0.7, 1.25] },
        { speciesId: "peatHagBank", mode: "outcrop", spacing: 11.5, colonyRadius: 8, weight: 0.95, niche: { soilPh: [0.05, 0.44], moisture: [0.42, 0.92], maxSlopeDeg: 22 }, scaleRange: [0.8, 1.28] },
        { speciesId: "coastalShingle", mode: "streambed", spacing: 3.2, colonyRadius: 7, weight: 1.05, suppressesTurf: false, niche: { fertility: [0.0, 0.4], elevation: [-2.2, -0.95], maxSlopeDeg: 22 }, scaleRange: [0.75, 1.3] },
      ],
      pathFn(x, z) {
        // Parabolic wind-scoured quartz dune blowouts elongated along the westerly wind axis.
        const wx = x + 6 * Math.sin(z / 16);
        const wz = z + 5 * Math.cos(x / 22);
        const parabolic =
          0.55 * Math.sin(wx * 0.032 + 0.6) * Math.cos((wz + 26) * 0.075) +
          0.3 * Math.sin(wx * 0.11 - wz * 0.14) +
          0.15 * Math.cos((wx + wz) * 0.24);
        if (z < 10 && parabolic > 0.44) return "bare";
        return null;
      },
      overstory: [
        { speciesName: "Corsican pine", weight: 2.0, role: "canopy", niche: { exposure: [0.1, 0.74], moisture: [0.14, 0.58], elevation: [2.2, 16], maxSlopeDeg: 28 } },
        { speciesName: "Scots pine", weight: 1.8, role: "canopy", niche: { exposure: [0.05, 0.68], soilPh: [0.1, 0.52], elevation: [2.6, 16], maxSlopeDeg: 28 } },
        { speciesName: "Silver birch", weight: 1.2, role: "pioneer", niche: { exposure: [0.0, 0.56], moisture: [0.35, 0.78], elevation: [1.5, 12], maxSlopeDeg: 26 } },
        { speciesName: "Sea buckthorn", weight: 2.2, role: "mantle", niche: { exposure: [0.3, 0.92], soilPh: [0.42, 0.9], elevation: [0.8, 9], maxSlopeDeg: 28 } },
        { speciesName: "Gorse", weight: 1.85, role: "mantle", niche: { exposure: [0.22, 0.85], soilPh: [0.15, 0.58], elevation: [1.2, 12], maxSlopeDeg: 28 } },
        { speciesName: "Scotch broom", weight: 1.4, role: "mantle", niche: { exposure: [0.15, 0.72], soilPh: [0.15, 0.52], elevation: [1.5, 12], maxSlopeDeg: 26 } },
      ],
      maxFlora: 17500,
      maxEpiphytes: 1400,
      flora: [
        { speciesId: "heather", spacing: 0.72, colonyRadius: 17.5, weight: 2.6, maxShelter: 0.44, suppressesTurf: true, scaleRange: [0.94, 1.46], niche: { soilPh: [0.05, 0.52], moisture: [0.12, 0.68], exposure: [0.12, 0.88], maxSlopeDeg: 26 } },
        { speciesId: "bellHeather", spacing: 0.8, colonyRadius: 13.0, weight: 1.9, maxShelter: 0.42, suppressesTurf: true, scaleRange: [0.9, 1.4], niche: { soilPh: [0.05, 0.5], moisture: [0.1, 0.6], exposure: [0.16, 0.9], maxSlopeDeg: 26 } },
        { speciesId: "crowberry", spacing: 0.86, colonyRadius: 13.5, weight: 1.6, maxShelter: 0.4, suppressesTurf: true, scaleRange: [0.9, 1.38], niche: { exposure: [0.38, 0.96], soilPh: [0.05, 0.54], moisture: [0.1, 0.6], maxSlopeDeg: 28 } },
        { speciesId: "bilberry", spacing: 1.15, colonyRadius: 10.5, weight: 0.95, minShelter: 0.16, niche: { soilPh: [0.05, 0.46], moisture: [0.25, 0.75], maxSlopeDeg: 26 } },
        { speciesId: "bracken", spacing: 1.45, colonyRadius: 13.0, weight: 1.0, maxShelter: 0.6, niche: { soilPh: [0.05, 0.48], moisture: [0.25, 0.7], exposure: [0.05, 0.6], maxSlopeDeg: 26 } },
        { speciesId: "cottonGrassTussock", spacing: 1.35, colonyRadius: 10.5, weight: 0.95, maxShelter: 0.32, niche: { moisture: [0.65, 1.0], soilPh: [0.05, 0.5], maxSlopeDeg: 18 } },
        { speciesId: "cottonGrassTussock", spacing: 0.95, colonyRadius: 6.5, weight: 1.2, emergentDepth: 0.2, maxAboveWater: 0.35, scaleRange: [1.15, 1.7], clonal: false, niche: { moisture: [0.65, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "forestSedge", spacing: 0.88, colonyRadius: 6.5, weight: 1.15, emergentDepth: 0.22, maxAboveWater: 0.32, scaleRange: [1.15, 1.75], clonal: false, niche: { moisture: [0.6, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "flyAgaric", spacing: 2.5, colonyRadius: 2.8, weight: 0.82, minMycorrhiza: 0.38, niche: { soilPh: [0.05, 0.5], moisture: [0.2, 0.72], maxSlopeDeg: 22 } },
        { speciesId: "boletus", spacing: 2.8, colonyRadius: 2.8, weight: 0.75, minMycorrhiza: 0.4, niche: { soilPh: [0.05, 0.5], moisture: [0.22, 0.72], maxSlopeDeg: 22 } },
      ],
      epiphytes: [
        { speciesId: "tinderConk", hostSpecies: ["Silver birch"], attachment: "trunk-shelf", chance: 0.3, minMoisture: 0.35 },
        { speciesId: "beardLichen", hostSpecies: ["Scots pine", "Corsican pine"], attachment: "bough-curtain", chance: 0.32, minShelter: 0.2 },
      ],
      turf: [
        { row: 0, weight: 2.2, niche: { light: [0.65, 1.0], exposure: [0.56, 0.94], fertility: [0.0, 0.38], elevation: [1.4, 14] } },
        { row: 1, weight: 1.5, niche: { light: [0.45, 1.0], moisture: [0.14, 0.56], exposure: [0.2, 0.78] } },
        { row: 2, weight: 1.7, niche: { light: [0.35, 1.0], soilPh: [0.05, 0.44], moisture: [0.24, 0.72] } },
        { row: 3, weight: 1.8, niche: { light: [0.5, 1.0], moisture: [0.56, 0.86], fertility: [0.3, 0.9] } },
        { row: 4, weight: 2.2, niche: { light: [0.55, 1.0], moisture: [0.76, 1.0], elevation: [-3, 2.2] } },
        { row: 5, weight: 1.9, niche: { light: [0.6, 1.0], exposure: [0.5, 0.92], elevation: [0.6, 12] } },
      ],
    },
  },
  montaneValley: {
    id: "montaneValley",
    title: "Montane Valley & Crags",
    shortTitle: "Montane Crags",
    subtitle: "Alder & willow stream bottom rising through mixed fir-larch flanks to spruce ridges and bare rock crags.",
    terrain: "montane-ridge",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 48.2,
      day: 278,
      hour: 8.8,
      windHeading: 305,
      windSpeed: 3.6,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 1.8, hazeDensity: 1.1, hazeScaleHeight: 280 },
    },
    water: {
      level: -2.65,
      shallowColor: [0.07, 0.22, 0.21],
      deepColor: [0.02, 0.08, 0.11],
      clarity: 2.4,
      ripple: 0.55,
    },
    vista: [-8, 72, 8.6, 0.04, -0.14],
    views: {
      edge: [28, 20, 1.8, -3.14, -0.07],
      under: [48, 40, 1.75, 0.42, 0.03],
      floor: [-25, -79, 0.64, -0.1, -0.19],
    },
    rules: {
      treeSpacing: 6.6,
      maxTrees: 1100,
      rockSlopeDeg: 28,
      maxCanopyShelterForGrass: 0.7,
      maxLitterForGrass: 0.74,
      waterLevel: -2.65,
      maxRocks: 1200,
      rocks: [
        { speciesId: "alpineSchistCrag", mode: "cliff-contour", spacing: 5.4, colonyRadius: 20, weight: 2.2, niche: { elevation: [3, 30], minSlopeDeg: 18.5, maxSlopeDeg: 75 }, scaleRange: [0.85, 1.45] },
        { speciesId: "basaltColumnCrag", mode: "cliff-contour", spacing: 6.4, colonyRadius: 18, weight: 1.6, niche: { elevation: [5, 30], minSlopeDeg: 19.5, maxSlopeDeg: 75 }, scaleRange: [0.85, 1.4] },
        { speciesId: "limestoneKarstLedge", mode: "cliff-contour", spacing: 6.8, colonyRadius: 16, weight: 1.35, niche: { elevation: [0, 22], minSlopeDeg: 19, maxSlopeDeg: 60 }, scaleRange: [0.8, 1.35] },
        { speciesId: "screeTalus", mode: "talus-foot", spacing: 2.8, colonyRadius: 9, weight: 2.0, minConcavity: 0.02, niche: { elevation: [-1, 26], minSlopeDeg: 13, maxSlopeDeg: 34 }, scaleRange: [0.8, 1.3] },
        { speciesId: "glacialSlateScree", mode: "talus-foot", spacing: 3.1, colonyRadius: 9, weight: 1.75, minConcavity: 0.02, niche: { elevation: [3, 28], minSlopeDeg: 13, maxSlopeDeg: 36 }, scaleRange: [0.8, 1.25] },
        { speciesId: "graniteErratic", mode: "outcrop", spacing: 11.5, colonyRadius: 9, weight: 0.85, niche: { elevation: [-1, 24], maxSlopeDeg: 26 }, scaleRange: [0.75, 1.35] },
        { speciesId: "riverCobbles", mode: "streambed", spacing: 2.8, colonyRadius: 5, weight: 1.25, suppressesTurf: false, niche: { moisture: [0.76, 1.0], elevation: [-8, -2.05], maxSlopeDeg: 16 }, scaleRange: [0.75, 1.25] },
      ],
      overstory: [
        { speciesName: "Black alder", weight: 2.2, role: "canopy", niche: { moisture: [0.68, 1.0], elevation: [-8, 2.5], maxSlopeDeg: 20 } },
        { speciesName: "White willow", weight: 1.6, role: "canopy", niche: { moisture: [0.72, 1.0], elevation: [-8, 1.8], maxSlopeDeg: 18 } },
        { speciesName: "Rowan", weight: 1.3, role: "pioneer", niche: { moisture: [0.3, 0.72], elevation: [2, 18], maxSlopeDeg: 30 } },
        { speciesName: "Silver birch", weight: 1.4, role: "pioneer", niche: { moisture: [0.35, 0.75], elevation: [0, 14], maxSlopeDeg: 28 } },
        { speciesName: "European larch", weight: 1.8, role: "canopy", niche: { moisture: [0.28, 0.65], elevation: [3, 22], maxSlopeDeg: 28 } },
        { speciesName: "Douglas fir", weight: 2.1, role: "canopy", niche: { moisture: [0.38, 0.72], elevation: [1.5, 19], maxSlopeDeg: 27 } },
        { speciesName: "Sitka spruce", weight: 1.7, role: "canopy", niche: { moisture: [0.5, 0.85], elevation: [2, 20], maxSlopeDeg: 26 } },
        { speciesName: "Subalpine fir", weight: 1.8, role: "canopy", niche: { moisture: [0.3, 0.75], elevation: [10, 29], maxSlopeDeg: 30 } },
        { speciesName: "Spruce", weight: 2.0, role: "canopy", niche: { moisture: [0.25, 0.68], elevation: [7, 28], maxSlopeDeg: 29 } },
        { speciesName: "Scots pine", weight: 1.8, role: "canopy", niche: { moisture: [0.15, 0.55], elevation: [8, 28], maxSlopeDeg: 30 } },
      ],
      maxFlora: 10500,
      maxEpiphytes: 1800,
      flora: [
        { speciesId: "swordFern", spacing: 1.25, colonyRadius: 4.5, weight: 1.05, minShelter: 0.25, niche: { moisture: [0.42, 0.9], elevation: [-4, 18], maxSlopeDeg: 28 } },
        { speciesId: "ladyFern", spacing: 1.4, colonyRadius: 4.0, weight: 0.92, minShelter: 0.22, niche: { moisture: [0.58, 0.98], elevation: [-6, 12], maxSlopeDeg: 26 } },
        { speciesId: "forestSedge", spacing: 0.86, colonyRadius: 5.5, weight: 1.25, emergentDepth: 0.22, maxAboveWater: 0.38, scaleRange: [1.15, 1.8], clonal: false, niche: { moisture: [0.6, 1.0], maxSlopeDeg: 22 } },
        { speciesId: "woodSorrel", spacing: 0.96, colonyRadius: 9.0, weight: 0.95, minShelter: 0.3, niche: { moisture: [0.4, 0.88], elevation: [-2, 16], maxSlopeDeg: 26 } },
        { speciesId: "bilberry", spacing: 0.74, colonyRadius: 9.5, weight: 1.1, minShelter: 0.16, scaleRange: [0.95, 1.4], niche: { soilPh: [0.05, 0.44], moisture: [0.28, 0.68], elevation: [6, 24], maxSlopeDeg: 27 } },
        { speciesId: "heather", spacing: 0.76, colonyRadius: 10.5, weight: 1.05, maxShelter: 0.45, suppressesTurf: false, scaleRange: [0.95, 1.42], niche: { soilPh: [0.05, 0.42], moisture: [0.14, 0.48], elevation: [9, 26], maxSlopeDeg: 26 } },
        { speciesId: "nurseLog", spacing: 7.2, colonyRadius: 8.0, weight: 0.7, minShelter: 0.35, suppressesTurf: true, niche: { moisture: [0.35, 0.9], maxSlopeDeg: 20 } },
        { speciesId: "boletus", spacing: 2.6, colonyRadius: 2.8, weight: 0.8, minMycorrhiza: 0.36, niche: { moisture: [0.3, 0.78], maxSlopeDeg: 22 } },
        { speciesId: "chanterelle", spacing: 2.2, colonyRadius: 2.6, weight: 0.82, minMycorrhiza: 0.36, niche: { moisture: [0.38, 0.85], maxSlopeDeg: 22 } },
        { speciesId: "flyAgaric", spacing: 2.8, colonyRadius: 2.6, weight: 0.75, minMycorrhiza: 0.4, niche: { soilPh: [0.05, 0.55], maxSlopeDeg: 22 } },
      ],
      epiphytes: [
        { speciesId: "beardLichen", hostSpecies: ["Spruce", "Sitka spruce", "Subalpine fir", "Douglas fir", "European larch"], attachment: "bough-curtain", chance: 0.55, minShelter: 0.2 },
        { speciesId: "tinderConk", hostSpecies: ["Black alder", "Silver birch", "Rowan"], attachment: "trunk-shelf", chance: 0.34, minMoisture: 0.4 },
      ],
      turf: [
        { row: 0, weight: 2.3, niche: { light: [0.45, 1.0], moisture: [0.76, 1.0], elevation: [-8, 1.5] } },
        { row: 1, weight: 1.8, niche: { light: [0.45, 1.0], moisture: [0.54, 0.84], elevation: [-6, 6] } },
        { row: 2, weight: 1.6, niche: { light: [0.45, 1.0], moisture: [0.28, 0.62], elevation: [1, 16] } },
        { row: 3, weight: 1.5, niche: { light: [0.5, 1.0], moisture: [0.1, 0.45], elevation: [8, 28] } },
        { row: 4, weight: 1.4, niche: { light: [0.25, 0.78], soilPh: [0.1, 0.48], elevation: [5, 28] } },
      ],
    },
  },
  mediterraneanKarst: {
    id: "mediterraneanKarst",
    title: "Mediterranean Stone Pine & Karst",
    shortTitle: "Med Karst",
    subtitle: "Umbrella stone pines, Aleppo pines & Mediterranean scrub above stepped limestone karst cliffs and a turquoise cove.",
    terrain: "karst-gorge",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 41.8,
      day: 162,
      hour: 10.2,
      windHeading: 215,
      windSpeed: 3.4,
      drought: 0.42,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 2.0, hazeDensity: 0.9, hazeScaleHeight: 240 },
    },
    water: {
      level: -1.1,
      shallowColor: [0.04, 0.28, 0.26],
      deepColor: [0.01, 0.07, 0.14],
      clarity: 2.6,
      ripple: 0.45,
    },
    vista: [40, 48, 4.2, 0.36, -0.14],
    views: {
      edge: [64, 48, 1.85, -1.57, -0.08],
      under: [12, 20, 1.75, -0.45, 0.04],
      floor: [28, -14, 0.64, -1.73, -0.2],
    },
    rules: {
      treeSpacing: 7.5,
      maxTrees: 720,
      rockSlopeDeg: 22.5,
      maxCanopyShelterForGrass: 0.64,
      maxLitterForGrass: 0.68,
      waterLevel: -1.1,
      allowDryBareGround: true,
      maxRocks: 1550,
      rocks: [
        { speciesId: "limestoneKarstLedge", mode: "cliff-contour", spacing: 5.2, colonyRadius: 20, weight: 2.3, niche: { elevation: [-0.8, 22], minSlopeDeg: 17.5, maxSlopeDeg: 75 }, scaleRange: [0.85, 1.45] },
        { speciesId: "limestonePavement", mode: "outcrop", spacing: 8.5, colonyRadius: 11, weight: 1.3, niche: { elevation: [1.0, 18], maxSlopeDeg: 24 }, scaleRange: [0.8, 1.38] },
        { speciesId: "travertineBoulder", mode: "outcrop", spacing: 11.0, colonyRadius: 8, weight: 0.9, niche: { elevation: [-0.6, 12], maxSlopeDeg: 26 }, scaleRange: [0.75, 1.3] },
        { speciesId: "screeTalus", mode: "talus-foot", spacing: 2.8, colonyRadius: 10, weight: 2.1, minConcavity: 0.01, niche: { elevation: [-0.8, 18], minSlopeDeg: 11, maxSlopeDeg: 32 }, scaleRange: [0.75, 1.25] },
        { speciesId: "coastalShingle", mode: "streambed", spacing: 3.0, colonyRadius: 6, weight: 1.1, suppressesTurf: false, niche: { elevation: [-1.8, -0.55], maxSlopeDeg: 20 }, scaleRange: [0.75, 1.3] },
      ],
      overstory: [
        { speciesName: "Stone pine", weight: 2.3, role: "canopy", niche: { elevation: [0.5, 15], soilPh: [0.5, 1.0], maxSlopeDeg: 26 } },
        { speciesName: "Aleppo pine", weight: 1.9, role: "canopy", niche: { elevation: [2.0, 20], exposure: [0.25, 1.0], maxSlopeDeg: 30 } },
        { speciesName: "Monterey cypress", weight: 1.4, role: "canopy", niche: { elevation: [0.8, 12], exposure: [0.4, 1.0], maxSlopeDeg: 28 } },
        { speciesName: "Holm oak", weight: 1.8, role: "canopy", niche: { moisture: [0.2, 0.72], elevation: [0.5, 14], maxSlopeDeg: 28 } },
        { speciesName: "Coast live oak", weight: 1.5, role: "canopy", niche: { moisture: [0.25, 0.75], elevation: [0.2, 12], maxSlopeDeg: 26 } },
        { speciesName: "Gorse", weight: 1.5, role: "mantle", niche: { exposure: [0.25, 0.95], elevation: [1.0, 14], maxSlopeDeg: 28 } },
        { speciesName: "Scotch broom", weight: 1.3, role: "mantle", niche: { exposure: [0.15, 0.85], elevation: [1.5, 14], maxSlopeDeg: 28 } },
      ],
      maxFlora: 9500,
      maxEpiphytes: 900,
      flora: [
        { speciesId: "cistusScrub", spacing: 0.96, colonyRadius: 13.5, weight: 1.75, maxShelter: 0.48, suppressesTurf: true, niche: { soilPh: [0.45, 1.0], exposure: [0.18, 1.0], maxSlopeDeg: 28 } },
        { speciesId: "bracken", spacing: 1.75, colonyRadius: 12.0, weight: 0.95, maxShelter: 0.55, niche: { moisture: [0.22, 0.65], maxSlopeDeg: 26 } },
        { speciesId: "hartstongueFern", spacing: 1.65, colonyRadius: 3.6, weight: 0.85, minShelter: 0.25, niche: { moisture: [0.4, 0.88], maxSlopeDeg: 28 } },
        { speciesId: "swordFern", spacing: 1.8, colonyRadius: 3.6, weight: 0.78, minShelter: 0.25, niche: { moisture: [0.42, 0.88], maxSlopeDeg: 26 } },
        { speciesId: "forestSedge", spacing: 1.6, colonyRadius: 9.0, weight: 0.78, niche: { moisture: [0.5, 0.92], maxSlopeDeg: 24 } },
        { speciesId: "forestSedge", spacing: 0.92, colonyRadius: 6.0, weight: 1.15, emergentDepth: 0.2, maxAboveWater: 0.32, scaleRange: [1.1, 1.7], clonal: false, niche: { moisture: [0.55, 1.0], maxSlopeDeg: 22 } },
      ],
      epiphytes: [
        { speciesId: "climbingIvy", hostSpecies: ["Holm oak", "Coast live oak", "Stone pine"], attachment: "trunk-vine", chance: 0.3, minShelter: 0.2 },
      ],
      turf: [
        { row: 0, weight: 1.8, niche: { light: [0.55, 1.0], elevation: [1.8, 15], moisture: [0.24, 0.68], maxSlopeDeg: 21 } },
        { row: 1, weight: 1.7, niche: { light: [0.5, 1.0], soilPh: [0.6, 1.0], moisture: [0.22, 0.6], maxSlopeDeg: 19 } },
        { row: 2, weight: 1.6, niche: { light: [0.42, 1.0], moisture: [0.42, 0.88], elevation: [-0.8, 5], maxSlopeDeg: 21 } },
        { row: 3, weight: 1.4, niche: { light: [0.22, 0.72], moisture: [0.3, 0.82], maxSlopeDeg: 21 } },
      ],
    },
  },
  borealTaiga: {
    id: "borealTaiga",
    title: "Nordic Boreal Taiga",
    shortTitle: "Boreal Taiga",
    subtitle: "Spruce, Scots pine, European larch & silver birch over bilberry-heather shield granite bordering a dark boreal tarn.",
    terrain: "glacial-tarn",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 63.4,
      day: 262,
      hour: 10.5,
      windHeading: 285,
      windSpeed: 3.8,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 1.6, hazeDensity: 1.05, hazeScaleHeight: 240 },
    },
    water: {
      level: -1.2,
      shallowColor: [0.09, 0.07, 0.03],
      deepColor: [0.015, 0.02, 0.025],
      clarity: 1.1,
      ripple: 0.35,
    },
    vista: [-32, 72, 5.2, -0.18, -0.12],
    views: {
      edge: [44, -40, 1.78, -3.14, -0.07],
      under: [48, -20, 1.72, -1.85, 0.04],
      floor: [53, -38, 0.62, -0.06, -0.19],
    },
    rules: {
      treeSpacing: 6.4,
      maxTrees: 1050,
      rockSlopeDeg: 29,
      maxCanopyShelterForGrass: 0.68,
      maxLitterForGrass: 0.72,
      waterLevel: -1.2,
      maxRocks: 1100,
      rocks: [
        { speciesId: "graniteErratic", mode: "outcrop", spacing: 8.8, colonyRadius: 9, weight: 1.15, niche: { elevation: [-0.8, 16], maxSlopeDeg: 28 }, scaleRange: [0.8, 1.45] },
        { speciesId: "mossyWoodlandBoulder", mode: "outcrop", spacing: 9.2, colonyRadius: 8, weight: 1.0, niche: { moisture: [0.4, 0.9], maxSlopeDeg: 26 }, scaleRange: [0.75, 1.3] },
        { speciesId: "peatHagBank", mode: "outcrop", spacing: 11.5, colonyRadius: 8, weight: 0.85, niche: { soilPh: [0.05, 0.45], moisture: [0.45, 0.92], maxSlopeDeg: 20 }, scaleRange: [0.8, 1.25] },
        { speciesId: "riverCobbles", mode: "streambed", spacing: 3.0, colonyRadius: 6, weight: 1.15, suppressesTurf: false, niche: { elevation: [-1.8, -0.65], maxSlopeDeg: 18 }, scaleRange: [0.75, 1.25] },
      ],
      overstory: [
        { speciesName: "Spruce", weight: 2.3, role: "canopy", niche: { soilPh: [0.1, 0.55], elevation: [0.5, 16], maxSlopeDeg: 28 } },
        { speciesName: "White spruce", weight: 1.8, role: "canopy", niche: { soilPh: [0.1, 0.55], elevation: [1.5, 16], maxSlopeDeg: 28 } },
        { speciesName: "Subalpine fir", weight: 1.4, role: "canopy", niche: { soilPh: [0.1, 0.55], elevation: [4.0, 16], maxSlopeDeg: 28 } },
        { speciesName: "Scots pine", weight: 2.2, role: "canopy", niche: { soilPh: [0.05, 0.48], moisture: [0.15, 0.65], elevation: [1.2, 16], maxSlopeDeg: 30 } },
        { speciesName: "European larch", weight: 1.5, role: "canopy", niche: { elevation: [2.0, 16], maxSlopeDeg: 28 } },
        { speciesName: "Rowan", weight: 1.2, role: "pioneer", niche: { moisture: [0.25, 0.75], elevation: [1.0, 14], maxSlopeDeg: 28 } },
        { speciesName: "Silver birch", weight: 1.6, role: "pioneer", niche: { moisture: [0.25, 0.8], elevation: [0.0, 12], maxSlopeDeg: 28 } },
        { speciesName: "Aspen", weight: 1.2, role: "pioneer", niche: { moisture: [0.3, 0.78], elevation: [0.5, 12], maxSlopeDeg: 26 } },
        { speciesName: "Black alder", weight: 1.9, role: "canopy", niche: { moisture: [0.7, 1.0], elevation: [-1.1, 1.2], maxSlopeDeg: 20 } },
        { speciesName: "White willow", weight: 1.3, role: "mantle", niche: { moisture: [0.72, 1.0], elevation: [-1.1, 1.0], maxSlopeDeg: 18 } },
      ],
      maxFlora: 14500,
      maxEpiphytes: 1800,
      flora: [
        { speciesId: "bilberry", spacing: 0.88, colonyRadius: 15.0, weight: 1.45, minShelter: 0.14, niche: { soilPh: [0.05, 0.48], moisture: [0.25, 0.78], maxSlopeDeg: 26 } },
        { speciesId: "heather", spacing: 0.96, colonyRadius: 16.0, weight: 1.35, maxShelter: 0.48, suppressesTurf: true, niche: { soilPh: [0.05, 0.46], maxSlopeDeg: 26 } },
        { speciesId: "crowberry", spacing: 1.1, colonyRadius: 12.0, weight: 1.0, maxShelter: 0.42, suppressesTurf: true, niche: { soilPh: [0.05, 0.48], maxSlopeDeg: 28 } },
        { speciesId: "cloudberry", spacing: 1.15, colonyRadius: 10.5, weight: 1.0, niche: { moisture: [0.52, 0.94], soilPh: [0.05, 0.48], maxSlopeDeg: 20 } },
        { speciesId: "cottonGrassTussock", spacing: 1.3, colonyRadius: 10.0, weight: 0.92, maxShelter: 0.35, niche: { moisture: [0.68, 1.0], soilPh: [0.05, 0.5], maxSlopeDeg: 18 } },
        { speciesId: "cottonGrassTussock", spacing: 0.9, colonyRadius: 6.5, weight: 1.3, emergentDepth: 0.22, maxAboveWater: 0.38, scaleRange: [1.15, 1.75], clonal: false, niche: { moisture: [0.65, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "forestSedge", spacing: 0.8, colonyRadius: 6.5, weight: 1.35, emergentDepth: 0.26, maxAboveWater: 0.35, scaleRange: [1.2, 1.85], clonal: false, niche: { moisture: [0.62, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "swordFern", spacing: 1.6, colonyRadius: 4.0, weight: 0.85, minShelter: 0.25, niche: { moisture: [0.42, 0.92], maxSlopeDeg: 26 } },
        { speciesId: "flyAgaric", spacing: 2.2, colonyRadius: 2.8, weight: 0.9, minMycorrhiza: 0.32, niche: { soilPh: [0.05, 0.55], maxSlopeDeg: 22 } },
        { speciesId: "chanterelle", spacing: 2.0, colonyRadius: 2.6, weight: 0.88, minMycorrhiza: 0.34, niche: { moisture: [0.35, 0.85], maxSlopeDeg: 22 } },
        { speciesId: "boletus", spacing: 2.4, colonyRadius: 2.8, weight: 0.85, minMycorrhiza: 0.34, niche: { maxSlopeDeg: 22 } },
        { speciesId: "nurseLog", spacing: 7.0, colonyRadius: 7.5, weight: 0.75, minShelter: 0.32, suppressesTurf: true, niche: { moisture: [0.35, 0.9], maxSlopeDeg: 20 } },
      ],
      epiphytes: [
        { speciesId: "beardLichen", hostSpecies: ["Spruce", "White spruce", "Subalpine fir", "Scots pine", "European larch"], attachment: "bough-curtain", chance: 0.62, minShelter: 0.18 },
        { speciesId: "tinderConk", hostSpecies: ["Silver birch", "Black alder", "Aspen", "Rowan"], attachment: "trunk-shelf", chance: 0.36, minMoisture: 0.35 },
      ],
      turf: [
        { row: 0, weight: 1.8, niche: { light: [0.28, 1.0], soilPh: [0.05, 0.48] } },
        { row: 1, weight: 1.5, niche: { light: [0.45, 1.0], moisture: [0.1, 0.52] } },
        { row: 2, weight: 2.2, niche: { light: [0.45, 1.0], moisture: [0.76, 1.0], elevation: [-1.1, 1.0] } },
        { row: 3, weight: 1.7, niche: { light: [0.4, 1.0], moisture: [0.5, 0.85] } },
        { row: 4, weight: 1.8, niche: { light: [0.45, 1.0], moisture: [0.55, 0.9], soilPh: [0.05, 0.5] } },
        { row: 5, weight: 2.0, niche: { light: [0.5, 1.0], moisture: [0.72, 1.0], soilPh: [0.05, 0.48] } },
      ],
    },
  },
  palmLagoon: {
    id: "palmLagoon",
    title: "Coastal Palm Lagoon",
    shortTitle: "Palm Lagoon",
    subtitle: "Canary date palms, fan & queen palms, coastal Torrey pines, and fern-edged sandspits framing a turquoise tidal lagoon.",
    terrain: "palm-lagoon",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 28.5,
      day: 172,
      hour: 15.8,
      windHeading: 195,
      windSpeed: 4.8,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 2.2, hazeDensity: 1.15, hazeScaleHeight: 200 },
    },
    water: {
      level: -0.85,
      shallowColor: [0.05, 0.34, 0.3],
      deepColor: [0.01, 0.1, 0.16],
      clarity: 2.8,
      ripple: 0.4,
    },
    vista: [-24, 72, 6.4, -0.3, -0.11],
    views: {
      edge: [-64, 72, 1.82, 1.57, -0.07],
      under: [-68, -56, 1.75, 0.55, 0.04],
      floor: [79, 38, 0.62, -1.59, -0.19],
    },
    rules: {
      treeSpacing: 7.0,
      maxTrees: 760,
      rockSlopeDeg: 28,
      maxCanopyShelterForGrass: 0.7,
      maxLitterForGrass: 0.72,
      waterLevel: -0.85,
      allowDryBareGround: true,
      maxRocks: 850,
      rocks: [
        { speciesId: "coastalGraniteOutcrop", mode: "outcrop", spacing: 11.5, colonyRadius: 9, weight: 1.0, niche: { elevation: [1.6, 10], minSlopeDeg: 9, maxSlopeDeg: 28 }, scaleRange: [0.75, 1.35] },
        { speciesId: "travertineBoulder", mode: "outcrop", spacing: 10.5, colonyRadius: 8, weight: 0.95, niche: { elevation: [1.8, 9], minSlopeDeg: 11, maxSlopeDeg: 26 }, scaleRange: [0.75, 1.3] },
        { speciesId: "limestoneKarstLedge", mode: "cliff-contour", spacing: 10.5, weight: 0.9, niche: { elevation: [0.5, 12], minSlopeDeg: 18, maxSlopeDeg: 65 }, scaleRange: [0.75, 1.2] },
        { speciesId: "redSandstoneLedge", mode: "cliff-contour", spacing: 12.0, weight: 0.85, niche: { elevation: [1.5, 12], minSlopeDeg: 20, maxSlopeDeg: 68 }, scaleRange: [0.75, 1.25] },
        { speciesId: "coastalShingle", mode: "streambed", spacing: 3.2, colonyRadius: 6, weight: 1.1, suppressesTurf: false, niche: { elevation: [-1.5, -0.32], maxSlopeDeg: 18 }, scaleRange: [0.75, 1.25] },
      ],
      overstory: [
        { speciesName: "Canary date palm", weight: 2.2, role: "canopy", niche: { elevation: [-0.4, 6], maxSlopeDeg: 22 } },
        { speciesName: "Queen palm", weight: 1.9, role: "canopy", niche: { elevation: [-0.2, 5.5], moisture: [0.3, 0.85], maxSlopeDeg: 22 } },
        { speciesName: "Mexican fan palm", weight: 2.0, role: "canopy", niche: { elevation: [0.0, 8], maxSlopeDeg: 25 } },
        { speciesName: "California fan palm", weight: 1.6, role: "canopy", niche: { elevation: [0.2, 7.5], moisture: [0.35, 0.9], maxSlopeDeg: 24 } },
        { speciesName: "Torrey pine", weight: 1.5, role: "canopy", niche: { elevation: [1.8, 10], exposure: [0.35, 1.0], maxSlopeDeg: 28 } },
        { speciesName: "Monterey pine", weight: 1.4, role: "canopy", niche: { elevation: [2.0, 10], maxSlopeDeg: 28 } },
        { speciesName: "Coast live oak", weight: 1.5, role: "canopy", niche: { elevation: [0.8, 8], moisture: [0.3, 0.78], maxSlopeDeg: 26 } },
        { speciesName: "California sycamore", weight: 1.4, role: "canopy", niche: { elevation: [-0.3, 3.0], moisture: [0.55, 1.0], maxSlopeDeg: 20 } },
      ],
      maxFlora: 6800,
      maxEpiphytes: 900,
      flora: [
        { speciesId: "royalFern", spacing: 1.65, colonyRadius: 4.8, weight: 1.05, minShelter: 0.22, niche: { moisture: [0.6, 0.98], maxSlopeDeg: 24 } },
        { speciesId: "swordFern", spacing: 1.35, colonyRadius: 5.0, weight: 1.15, minShelter: 0.24, niche: { moisture: [0.56, 0.96], maxSlopeDeg: 26 } },
        { speciesId: "hartstongueFern", spacing: 1.55, colonyRadius: 4.0, weight: 0.85, minShelter: 0.24, niche: { moisture: [0.58, 0.95], maxSlopeDeg: 26 } },
        { speciesId: "ladyFern", spacing: 1.5, colonyRadius: 4.2, weight: 0.95, minShelter: 0.25, niche: { moisture: [0.62, 0.98], maxSlopeDeg: 24 } },
        { speciesId: "forestSedge", spacing: 1.35, colonyRadius: 8.5, weight: 0.95, niche: { moisture: [0.64, 1.0], maxSlopeDeg: 22 } },
        { speciesId: "forestSedge", spacing: 0.86, colonyRadius: 6.0, weight: 1.25, emergentDepth: 0.22, maxAboveWater: 0.36, scaleRange: [1.2, 1.85], clonal: false, niche: { moisture: [0.62, 1.0], maxSlopeDeg: 20 } },
        { speciesId: "royalFern", spacing: 1.25, colonyRadius: 4.5, weight: 1.05, emergentDepth: 0.1, maxAboveWater: 0.55, scaleRange: [0.95, 1.4], niche: { moisture: [0.62, 1.0], maxSlopeDeg: 22 } },
      ],
      epiphytes: [
        { speciesId: "climbingIvy", hostSpecies: ["Coast live oak", "California sycamore"], attachment: "trunk-vine", chance: 0.38, minShelter: 0.2 },
      ],
      turf: [
        { row: 0, weight: 1.6, niche: { light: [0.55, 1.0], elevation: [0.65, 7.5], moisture: [0.38, 0.62], exposure: [0.35, 1.0] } },
        { row: 1, weight: 1.7, niche: { light: [0.48, 1.0], elevation: [0.95, 9.0], moisture: [0.46, 0.72] } },
        { row: 2, weight: 1.6, niche: { light: [0.35, 1.0], moisture: [0.54, 0.78], elevation: [0.25, 6.0] } },
        { row: 3, weight: 2.1, niche: { light: [0.38, 1.0], moisture: [0.74, 1.0], elevation: [-0.8, 1.4] } },
        { row: 4, weight: 1.9, niche: { light: [0.35, 0.95], moisture: [0.76, 1.0], elevation: [-0.8, 1.2] } },
      ],
    },
  },
  coastRedwood: {
    id: "coastRedwood",
    title: "Coast Redwood Grove",
    shortTitle: "Redwood",
    subtitle: "Cathedral Western red cedar, Douglas fir & hemlock over a double-rut duff footpath, mossy granite terraces, hollow nurse logs, sword ferns & wood sorrel.",
    terrain: "redwood-ravine",
    defaultSide: 320,
    climate: {
      ...DEFAULT_CLIMATE,
      latitude: 41.4,
      day: 172,
      hour: 6.95,
      windHeading: 260,
      windSpeed: 2.2,
      wetness: 0.24,
      lichen: 0.14,
      atmosphere: { ...DEFAULT_CLIMATE.atmosphere, turbidity: 2.35, hazeDensity: 1.75, hazeScaleHeight: 165 },
    },
    vista: [1.76, 40, 3.0, -0.10, -0.06],
    views: {
      edge: [-3.78, 28, 1.72, -0.45, -0.09],
      under: [-0.4, 25.5, 1.75, -0.34, 0.11],
      floor: [2.22, 28, 0.84, 0.08, -0.10],
    },
    rules: {
      continuousCanopy: true,
      treeSpacing: 4.2,
      maxTrees: 2600,
      rockSlopeDeg: 28,
      maxCanopyShelterForGrass: 0.28,
      maxLitterForGrass: 0.30,
      allowDryBareGround: true,
      pathFn(x, z) {
        return evalFootpathProfile(x, z, REDWOOD_TRAIL_SPEC).inTread ? "bare" : null;
      },
      maxRocks: 1050,
      rocks: [
        { speciesId: "mossyWoodlandBoulder", mode: "outcrop", spacing: 6.4, colonyRadius: 9, weight: 1.35, niche: { moisture: [0.35, 0.98], maxSlopeDeg: 28 }, scaleRange: [0.85, 1.65] },
        { speciesId: "graniteErratic", mode: "outcrop", spacing: 11.5, colonyRadius: 10, weight: 0.9, niche: { maxSlopeDeg: 26 }, scaleRange: [0.85, 1.55] },
        { speciesId: "screeTalus", mode: "talus-foot", spacing: 4.4, colonyRadius: 7, weight: 0.95, suppressesTurf: false, niche: { minSlopeDeg: 14, maxSlopeDeg: 36 }, scaleRange: [0.7, 1.25] },
      ],
      overstory: [
        { speciesName: "Western red cedar", weight: 4.8, role: "canopy", scaleRange: [1.3, 1.75], niche: { moisture: [0.30, 0.98], soilPh: [0.20, 0.72], maxSlopeDeg: 30 } },
        { speciesName: "Douglas fir", weight: 2.8, role: "canopy", scaleRange: [1.15, 1.55], niche: { moisture: [0.22, 0.92], maxSlopeDeg: 30 } },
        { speciesName: "Western hemlock", weight: 2.6, role: "canopy", scaleRange: [1.0, 1.38], niche: { moisture: [0.34, 0.98], maxSlopeDeg: 30 } },
        { speciesName: "Sitka spruce", weight: 1.3, role: "canopy", scaleRange: [1.05, 1.38], niche: { moisture: [0.40, 0.98], maxSlopeDeg: 28 } },
        { speciesName: "Red alder", weight: 0.55, role: "pioneer", niche: { moisture: [0.45, 0.98], maxSlopeDeg: 25 } },
        { speciesName: "Elder", weight: 0.25, role: "mantle", scaleRange: [0.50, 0.85], niche: { moisture: [0.32, 0.95], maxSlopeDeg: 28 } },
      ],
      maxFlora: 40000,
      maxEpiphytes: 3400,
      flora: [
        { speciesId: "swordFern", spacing: 0.65, colonyRadius: 15.0, weight: 4.2, minShelter: 0.03, niche: { moisture: [0.30, 0.98], maxSlopeDeg: 30 }, scaleRange: [1.15, 1.85] },
        { speciesId: "ladyFern", spacing: 0.88, colonyRadius: 12.0, weight: 2.3, minShelter: 0.05, niche: { moisture: [0.36, 0.98], maxSlopeDeg: 28 }, scaleRange: [1.0, 1.55] },
        { speciesId: "woodSorrel", spacing: 0.30, colonyRadius: 24.0, weight: 5.4, minShelter: 0.04, clonal: true, suppressesTurf: true, niche: { moisture: [0.32, 0.98], maxSlopeDeg: 28 }, scaleRange: [1.45, 2.20] },
        { speciesId: "nurseLog", spacing: 4.0, colonyRadius: 10.0, weight: 1.7, minShelter: 0.06, suppressesTurf: true, niche: { moisture: [0.32, 0.98], maxSlopeDeg: 22 }, scaleRange: [1.15, 1.65] },
        { speciesId: "bilberry", spacing: 2.0, colonyRadius: 5.5, weight: 0.35, minShelter: 0.12, niche: { soilPh: [0.15, 0.58], moisture: [0.28, 0.88], maxSlopeDeg: 28 } },
        { speciesId: "chanterelle", spacing: 3.4, colonyRadius: 3.0, weight: 0.45, minMycorrhiza: 0.22, niche: { moisture: [0.40, 0.92], maxSlopeDeg: 22 } },
        { speciesId: "boletus", spacing: 3.6, colonyRadius: 3.0, weight: 0.40, minMycorrhiza: 0.22, niche: { maxSlopeDeg: 22 } },
        { speciesId: "flyAgaric", spacing: 3.5, colonyRadius: 2.8, weight: 0.40, minMycorrhiza: 0.22, niche: { soilPh: [0.15, 0.60], maxSlopeDeg: 22 } },
      ],
      epiphytes: [
        { speciesId: "tinderConk", hostSpecies: ["Western red cedar", "Douglas fir", "Western hemlock", "Sitka spruce"], attachment: "trunk-shelf", chance: 0.42, minShelter: 0.20, scaleRange: [0.95, 1.45] },
        { speciesId: "turkeyTail", hostSpecies: ["Western red cedar", "Douglas fir", "Red alder"], attachment: "trunk-shelf", chance: 0.32, minMoisture: 0.38, scaleRange: [0.9, 1.35] },
        { speciesId: "beardLichen", hostSpecies: ["Western hemlock", "Douglas fir", "Sitka spruce"], attachment: "bough-curtain", chance: 0.55, minShelter: 0.22 },
        { speciesId: "swordFern", hostSpecies: ["mossyWoodlandBoulder", "graniteErratic"], attachment: "rock-crest", chance: 0.62, minMoisture: 0.36, scaleRange: [0.42, 0.72] },
        { speciesId: "swordFern", hostSpecies: ["nurseLog"], attachment: "log-crest", chance: 0.78, minShelter: 0.22, scaleRange: [0.38, 0.65] },
        { speciesId: "woodSorrel", hostSpecies: ["nurseLog"], attachment: "log-crest", chance: 0.72, minShelter: 0.24, scaleRange: [0.7, 1.05] },
      ],
      turf: [
        { row: 0, weight: 0.62, niche: { light: [0.76, 1.0], elevation: [6.0, 24], moisture: [0.42, 0.92] } },
        { row: 1, weight: 0.56, niche: { light: [0.78, 1.0], elevation: [6.0, 24], moisture: [0.22, 0.65] } },
        { row: 2, weight: 0.58, niche: { light: [0.76, 1.0], elevation: [6.0, 24], moisture: [0.38, 0.85] } },
        { row: 3, weight: 0.56, niche: { light: [0.76, 1.0], elevation: [6.0, 24], soilPh: [0.15, 0.56] } },
      ],
    },
  },
};
