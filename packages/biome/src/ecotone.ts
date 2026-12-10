// Declarative ecological niche solver: places overstory trees and shrub mantles
// from terrain/edaphic suitability, bakes canopy shelter & litter, and resolves
// continuous turf species & bare ground (`NO_GRASS`) masks.
//
// Pure TypeScript + `webgpu-trees` math so `node --test` verifies ecology headlessly.

import { TREE_STRIDE, type TreeSpecies, lifeStageSizes } from "webgpu-trees";
import { type CanopyFields, bakeCanopyCpu, sampleCanopyCpu } from "./canopy.ts";
import { ALL_FLORA_SPECIES, FLORA_STRIDE, type FloraScatterRule, scatterFlora } from "webgpu-flora";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, type RockPlacementMode, type RockScatterRule, scatterRocks } from "webgpu-rocks";
import { type LitterSoil, type SubstrateGrid, applyRootHeaveMounds, deriveLitterSoil, sampleSubstrateCpu } from "./substrate.ts";
import { type RockCoverGrid, buildTurfSuppression, classifyTurf, createShrubHaloField } from "./turf.ts";
import { placeEpiphytes } from "./epiphytes.ts";

/** Constant matching `NO_GRASS` in `webgpu-grass`. */
export const BARE_GROUND = 255;

export type Range2 = readonly [number, number];

export interface NicheEnvelope {
  /** Open-sky light availability `[0, 1]` (`1 - shelter`). */
  light?: Range2;
  /** Topographic moisture `[0, 1]`. */
  moisture?: Range2;
  /** Soil pH channel `[0, 1]`. */
  soilPh?: Range2;
  /** Soil fertility `[0, 1]`. */
  fertility?: Range2;
  /** Elevation in metres. */
  elevation?: Range2;
  /** Minimum terrain slope in degrees. */
  minSlopeDeg?: number;
  /** Maximum terrain slope in degrees. */
  maxSlopeDeg?: number;
  /** Wind/coastal exposure `[0, 1]`. */
  exposure?: Range2;
}

export interface OverstoryGuild {
  /** Exact name in `webgpu-trees` `ALL_SPECIES`. */
  speciesName: string;
  weight: number;
  niche: NicheEnvelope;
  role?: "canopy" | "mantle" | "pioneer";
  scaleRange?: Range2;
}

export interface TurfGuild {
  row: number;
  weight: number;
  niche: NicheEnvelope;
}

export interface FloraGuild {
  /** Exact id in `ALL_FLORA_SPECIES` (e.g. `"heather"`, `"ladyFern"`, `"bluebell"`, `"flyAgaric"`). */
  speciesId: string;
  spacing: number;
  colonyRadius: number;
  weight: number;
  niche: NicheEnvelope;
  minShelter?: number;
  maxShelter?: number;
  minMycorrhiza?: number;
  /** Maximum submergence depth (m below `waterLevel`) for emergent wetland reeds/sedges (`0` or omitted = terrestrial only). */
  emergentDepth?: number;
  /** Optional upper height ceiling (m above `waterLevel`) so emergent guilds stay near shoreline margins. */
  maxAboveWater?: number;
  suppressesTurf?: boolean;
  /** Override automatic clonal carpet grouping (`true` = coalescing 8-25 m mat). */
  clonal?: boolean;
  scaleRange?: Range2;
}

export type EpiphyteAttachment = "trunk-shelf" | "trunk-vine" | "bough-curtain" | "rock-crest" | "log-crest";

export interface EpiphyteGuild {
  /** Exact id in `ALL_FLORA_SPECIES` (`"tinderConk"`, `"sulphurShelf"`, `"climbingIvy"`, `"beardLichen"`). */
  speciesId: string;
  hostSpecies: readonly string[];
  attachment: EpiphyteAttachment;
  chance: number;
  minShelter?: number;
  minMoisture?: number;
  scaleRange?: Range2;
}

export interface RockGuild {
  /** Exact id in `ALL_ROCK_SPECIES`. */
  speciesId: string;
  mode: RockPlacementMode;
  spacing: number;
  colonyRadius?: number;
  weight: number;
  niche: NicheEnvelope;
  minConcavity?: number;
  maxConcavity?: number;
  suppressesTurf?: boolean;
  scaleRange?: Range2;
}

export interface EcotoneRules {
  treeSpacing: number;
  maxTrees: number;
  rockSlopeDeg: number;
  maxCanopyShelterForGrass: number;
  maxLitterForGrass: number;
  pathFn?: (x: number, z: number) => "mown" | "bare" | null;
  mownRow?: number;
  /** Submerged terrain elevation threshold; trees/flora stay ashore above `waterLevel`. */
  waterLevel?: number;
  /** Keep pixels where no turf guild scores above threshold bare (coral sandspits, limestone pavement, heath blowouts). */
  allowDryBareGround?: boolean;
  /** Disable meadow-glade clearing so closed-canopy old-growth forests span the full terrain (default `false`). */
  continuousCanopy?: boolean;
  rocks?: readonly RockGuild[];
  maxRocks?: number;
  overstory: readonly OverstoryGuild[];
  flora?: readonly FloraGuild[];
  epiphytes?: readonly EpiphyteGuild[];
  maxFlora?: number;
  maxEpiphytes?: number;
  turf: readonly TurfGuild[];
}

export interface SolvedBiome {
  rocks: Float32Array;
  rockCount: number;
  trees: Float32Array;
  treeCount: number;
  /** Per-tree world-space lean `[leanX, leanZ]` (`2 * treeCount`, `sin(angle)`). */
  treeLeans: Float32Array;
  /** Per-tree linear edaphic foliar tint `[r, g, b]` (`3 * treeCount`). */
  treeTints: Float32Array;
  canopy: CanopyFields;
  meanShelter: number;
  soil: LitterSoil;
  flora: Float32Array;
  groundFloraCount: number;
  epiphyteCount: number;
  floraCount: number;
  grassMap: {
    ids: Uint8Array;
    nx: number;
    nz: number;
    x0: number;
    z0: number;
    cell: number;
  };
  /** Per tree: `1` for a shrub-mantle stem or sapling that gives the ground round it a collar (turf.ts). */
  treeCollars: Uint8Array;
  /** Where solid rock covers the ground (`webgpu-rocks` `rockCoverGrid`), or `null` without rocks. */
  rockCover: RockCoverGrid | null;
  /** Per ground flora row: `1` if it keeps turf off the ground under it (`webgpu-flora` `suppressesTurf`). */
  groundFloraSuppressesTurf: Uint8Array;
}

function hash01(index: number, seed: number): number {
  let h = Math.imul(index ^ seed, 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepNum(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
  return t * t * (3 - 2 * t);
}

const CLONAL_CARPET_SPECIES = new Set<string>([
  "heather",
  "bellHeather",
  "crowberry",
  "bilberry",
  "bracken",
  "ramsons",
  "woodAnemone",
  "bluebell",
  "woodSorrel",
  "cistusScrub",
  "forestSedge",
  "cottonGrassTussock",
  "cloudberry",
]);

function bandScore(v: number, range: Range2 | undefined, pad: number): number {
  if (!range) return 1;
  const [lo, hi] = range;
  if (v >= lo && v <= hi) return 1;
  if (v < lo) return Math.max(0, 1 - (lo - v) / Math.max(1e-4, pad));
  return Math.max(0, 1 - (v - hi) / Math.max(1e-4, pad));
}

/** Smooth trapezoidal ecological suitability score in `[0, 1]`. */
export function nicheScore(
  env: NicheEnvelope,
  sample: {
    light: number;
    moisture: number;
    soilPh: number;
    fertility: number;
    elevation: number;
    slopeDeg: number;
    exposure: number;
  },
): number {
  if (env.maxSlopeDeg !== undefined && sample.slopeDeg > env.maxSlopeDeg) return 0;
  if (env.minSlopeDeg !== undefined && sample.slopeDeg < env.minSlopeDeg) return 0;
  const sMaxSlope =
    env.maxSlopeDeg !== undefined && sample.slopeDeg > env.maxSlopeDeg * 0.85
      ? Math.max(0, 1 - (sample.slopeDeg - env.maxSlopeDeg * 0.85) / Math.max(1, env.maxSlopeDeg * 0.15))
      : 1;
  const sMinSlope =
    env.minSlopeDeg !== undefined && sample.slopeDeg < env.minSlopeDeg * 1.15
      ? Math.max(0, (sample.slopeDeg - env.minSlopeDeg) / Math.max(1, env.minSlopeDeg * 0.15))
      : 1;

  return (
    sMaxSlope *
    sMinSlope *
    bandScore(sample.light, env.light, 0.18) *
    bandScore(sample.moisture, env.moisture, 0.2) *
    bandScore(sample.soilPh, env.soilPh, 0.18) *
    bandScore(sample.fertility, env.fertility, 0.2) *
    bandScore(sample.elevation, env.elevation, 4) *
    bandScore(sample.exposure, env.exposure, 0.22)
  );
}

/** Continuous per-tree edaphic foliar tint (`[r, g, b]` linear, `3 * treeCount`) from local moisture, fertility, pH, & exposure. */
export function computeTreeEdaphicTints(trees: Float32Array, treeCount: number, effectiveSubstrate: SubstrateGrid): Float32Array {
  const treeTints = new Float32Array(treeCount * 3);
  for (let t = 0; t < treeCount; t++) {
    const tx = trees[t * TREE_STRIDE];
    const tz = trees[t * TREE_STRIDE + 2];
    const es = sampleSubstrateCpu(effectiveSubstrate, tx, tz);
    const wetLush = smoothstepNum(0.48, 0.86, es.moisture) * (0.45 + 0.55 * es.fertility);
    const dryParched = smoothstepNum(0.44, 0.12, es.moisture) * (0.4 + 0.6 * es.exposure);
    const acidic = smoothstepNum(0.4, 0.16, es.soilPh);
    const r = 1.0 - 0.14 * wetLush + 0.15 * dryParched + 0.05 * acidic;
    const g = 1.0 + 0.08 * wetLush - 0.01 * dryParched - 0.04 * acidic;
    const b = 1.0 - 0.05 * wetLush - 0.22 * dryParched - 0.11 * acidic;
    treeTints[t * 3] = Math.min(1.35, Math.max(0.65, r));
    treeTints[t * 3 + 1] = Math.min(1.25, Math.max(0.75, g));
    treeTints[t * 3 + 2] = Math.min(1.2, Math.max(0.6, b));
  }
  return treeTints;
}

/**
 * Solve overstory trees, canopy feedback fields, and turf/forest-floor species grid
 * from terrain `substrate` and declarative `EcotoneRules`.
 */
export function solveBiomeStrata(opts: {
  substrate: SubstrateGrid;
  rules: EcotoneRules;
  treeSpecies: readonly TreeSpecies[];
  mapCell?: number;
  canopyCell?: number;
  foliageRetention?: number;
  windHeading?: number;
  seed?: number;
  /**
   * Raise root-heave mounds round trunk feet (`applyRootHeaveMounds`, which changes `substrate`, tree
   * and ground-flora heights in place) before classifying turf, so turf is read from the ground as drawn.
   */
  rootHeave?: boolean;
}): SolvedBiome {
  const { substrate, rules, treeSpecies } = opts;
  const seed = opts.seed ?? 1337;
  const spByName = new Map<string, number>();
  for (let i = 0; i < treeSpecies.length; i++) spByName.set(treeSpecies[i].name, i);

  for (const g of rules.overstory) {
    if (!spByName.has(g.speciesName)) {
      throw new Error(`Unknown tree species "${g.speciesName}" in EcotoneRules`);
    }
  }

  // ---- Stage 0.5: Geological bedrock, cliffs, talus & boulders (`webgpu-rocks`) ----
  let rocks: Float32Array = new Float32Array(0);
  let rockCount = 0;
  let rockCoverGrid: Uint8Array | null = null;
  let haloGrid: Float32Array | null = null;
  let rockNx = 0;
  let rockNz = 0;
  let rockCell = 1;

  if (rules.rocks && rules.rocks.length > 0) {
    const rockById = new Map<string, number>();
    for (let i = 0; i < ALL_ROCK_SPECIES.length; i++) rockById.set(ALL_ROCK_SPECIES[i].id, i);

    const rockRules: RockScatterRule[] = rules.rocks.map((rg) => {
      const spIdx = rockById.get(rg.speciesId);
      if (spIdx === undefined) {
        throw new Error(`Unknown rock species "${rg.speciesId}" in EcotoneRules`);
      }
      return {
        speciesIndex: spIdx,
        mode: rg.mode,
        spacing: rg.spacing,
        colonyRadius: rg.colonyRadius,
        scaleRange: rg.scaleRange,
        suppressesTurf: rg.suppressesTurf,
        suitability(s) {
          if (rules.pathFn && rules.pathFn(s.x, s.z) === "mown") return 0;
          if (rules.waterLevel !== undefined && s.height < rules.waterLevel - (rg.mode === "streambed" ? 0.65 : 0.15)) return 0;
          if (rules.waterLevel !== undefined && rg.mode === "streambed" && s.height > rules.waterLevel + 0.35) return 0;
          if (rg.minConcavity !== undefined && s.concavity < rg.minConcavity) return 0;
          if (rg.maxConcavity !== undefined && s.concavity > rg.maxConcavity) return 0;
          return (
            rg.weight *
            nicheScore(rg.niche, {
              light: 1,
              moisture: s.moisture,
              soilPh: s.soilPh,
              fertility: s.fertility,
              elevation: s.height,
              slopeDeg: s.slopeDeg,
              exposure: s.exposure,
            })
          );
        },
      };
    });

    const scatteredRocks = scatterRocks({
      x0: substrate.x0,
      z0: substrate.z0,
      width: substrate.width,
      depth: substrate.depth,
      maxInstances: rules.maxRocks ?? 1800,
      seed: seed + 313,
      species: ALL_ROCK_SPECIES,
      rules: rockRules,
      sampleAt(x, z) {
        const sub = sampleSubstrateCpu(substrate, x, z);
        return {
          x,
          z,
          height: sub.height,
          normalX: sub.normal[0],
          normalY: sub.normal[1],
          normalZ: sub.normal[2],
          slopeDeg: sub.slopeDeg,
          concavity: sub.concavity,
          moisture: sub.moisture,
          soilPh: sub.soilPh,
          fertility: sub.fertility,
          exposure: sub.exposure,
        };
      },
    });
    rocks = scatteredRocks.instances;
    rockCount = scatteredRocks.count;
    rockCoverGrid = scatteredRocks.rockCoverGrid;
    haloGrid = scatteredRocks.haloGrid;
    rockNx = scatteredRocks.gridNx;
    rockNz = scatteredRocks.gridNz;
    rockCell = scatteredRocks.gridCell;
  }

  const sampleRockMask = (x: number, z: number): { covered: boolean; halo: number } => {
    if (!rockCoverGrid || !haloGrid) return { covered: false, halo: 0 };
    const ri = Math.min(rockNx - 1, Math.max(0, Math.floor((x - substrate.x0) / rockCell)));
    const rj = Math.min(rockNz - 1, Math.max(0, Math.floor((z - substrate.z0) / rockCell)));
    const idx = rj * rockNx + ri;
    return { covered: rockCoverGrid[idx] === 1, halo: haloGrid[idx] };
  };

  const tooCloseToRock = (x: number, z: number): boolean => {
    if (sampleRockMask(x, z).covered) return true;
    for (let i = 0; i < rockCount; i++) {
      const o = i * ROCK_STRIDE;
      const rx = rocks[o];
      const rz = rocks[o + 2];
      const minR = rocks[o + 5] * 0.65;
      if ((x - rx) * (x - rx) + (z - rz) * (z - rz) < minR * minR) return true;
    }
    return false;
  };

  // Shrub & sapling collar field (turf.ts) so heather, cistus, ferns & tall tussocks nestle round shrub bases.
  const shrubHalo = createShrubHaloField(substrate);
  const stampShrubHalo = shrubHalo.stamp;
  const sampleShrubHalo = shrubHalo.sample;

  // ---- Stage 1: Hierarchical Multi-Age Groves, Mantle Skirts & Swept Glades ----
  const domainMinSide = Math.min(substrate.width, substrate.depth);
  const gladeBlend = rules.continuousCanopy ? 0 : smoothstepNum(140, 230, domainMinSide);
  // Larger domains space primary founder checks wider while nucleating multi-age cohorts around mother trees.
  const spacing = Math.max(1.5, rules.treeSpacing * (1 + 0.35 * gladeBlend));
  const cols = Math.max(1, Math.floor(substrate.width / spacing));
  const rows = Math.max(1, Math.floor(substrate.depth / spacing));
  const placed: number[] = [];
  const placedRoles: ("canopy" | "mantle" | "pioneer")[] = [];
  const placedCollars: number[] = [];

  // Multi-nucleus domain-warped grove field leaving 35-90 m swept open glades between structured multi-age groves.
  const groveCellM = 62;
  const evalGroveField = (x: number, z: number, concavity: number): number => {
    if (gladeBlend <= 0.01) return 1;
    const wx = x + 9.5 * Math.sin(z * 0.032 + x * 0.019) + 4.2 * Math.cos(x * 0.068 - z * 0.052);
    const wz = z + 9.5 * Math.cos(x * 0.029 - z * 0.021) + 4.2 * Math.sin(z * 0.064 + x * 0.048);
    const gx0 = Math.floor(wx / groveCellM);
    const gz0 = Math.floor(wz / groveCellM);
    let best = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ix = gx0 + dx;
        const iz = gz0 + dz;
        const hCell = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ Math.imul(seed + 409, 83492791)) >>> 0;
        // ~46% of 62 m macro-cells host active woodland groves, preserving genuine open glades & blowouts.
        if (hash01(hCell, seed + 419) > 0.46) continue;
        const cx = (ix + 0.2 + 0.6 * hash01(hCell, seed + 431)) * groveCellM;
        const cz = (iz + 0.2 + 0.6 * hash01(hCell, seed + 443)) * groveCellM;
        const reach = 21 + 14 * hash01(hCell, seed + 457);
        const dist = Math.hypot(wx - cx, wz - cz);
        if (dist < reach * 1.45) {
          const val = Math.exp(-((dist / reach) ** 2) * 1.32);
          if (val > best) best = val;
        }
      }
    }
    const shelterBias = clamp01(best + clamp01(concavity * 0.16) * 0.18);
    return 1 + (shelterBias - 1) * gladeBlend;
  };

  // Spatial grid to prevent unnatural overlapping trunks while allowing dense woods.
  const guardCell = 4;
  const buckets = new Map<string, number[]>();
  const canPlace = (x: number, z: number, crownR: number, isMantle: boolean, cohortFactor = 0.68): boolean => {
    const cx = Math.floor(x / guardCell);
    const cz = Math.floor(z / guardCell);
    const minFactor = isMantle ? Math.min(0.52, cohortFactor) : cohortFactor;
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const list = buckets.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const idx of list) {
          const o = idx * TREE_STRIDE;
          const ox = placed[o];
          const oz = placed[o + 2];
          const or = placed[o + 5];
          if (Math.hypot(x - ox, z - oz) < minFactor * (crownR + or)) return false;
        }
      }
    }
    return true;
  };

  const totalCells = rows * cols;
  const order = new Uint32Array(totalCells);
  for (let i = 0; i < totalCells; i++) order[i] = i;
  order.sort((a, b) => {
    const ha = hash01(a, seed + 7);
    const hb = hash01(b, seed + 7);
    return ha !== hb ? ha - hb : a - b;
  });

  const mantleGuilds = rules.overstory.filter((g) => g.role === "mantle");

  const sizeForStage = (
    sp: TreeSpecies,
    role: "canopy" | "mantle" | "pioneer" | undefined,
    scaleRange: Range2 | undefined,
    stageIdx: number,
    sub: { exposure: number },
    uMult: number,
  ) => {
    const stages = lifeStageSizes(sp);
    const baseSize = stages[Math.min(stages.length - 1, Math.max(0, stageIdx))].size;
    const mult = scaleRange ? scaleRange[0] + uMult * (scaleRange[1] - scaleRange[0]) : 0.88 + uMult * 0.24;
    const isMantle = role === "mantle";
    const isPalm = sp.architecture === "palm";
    const isSapling = !isMantle && stageIdx === 0;
    const isYoung = !isMantle && stageIdx === 1;

    let h = baseSize.height * mult;
    let cr = baseSize.crownRadius * mult;
    let cb = Math.min(h * 0.72, baseSize.crownBase * mult);
    let tr = baseSize.trunkRadius * mult;

    if (isMantle) {
      h = baseSize.height * mult * (0.68 + 0.2 * (1 - sub.exposure));
      cr = baseSize.crownRadius * mult * 1.24;
      cb = Math.min(h * 0.1, baseSize.crownBase * mult * 0.2);
    } else if (isSapling) {
      if (isPalm) {
        h = Math.max(2.3, baseSize.height * mult * 0.88);
        cr = baseSize.crownRadius * mult * 1.12;
        cb = Math.max(0.42, h * 0.24);
        tr = Math.min(baseSize.trunkRadius * mult * 0.52, cr * 0.13);
      } else {
        h = baseSize.height * mult * 0.88;
        cr = Math.max(baseSize.crownRadius * mult * 1.5, h * 0.45);
        cb = Math.min(h * 0.09, 0.2);
        tr = baseSize.trunkRadius * mult * 1.15;
      }
    } else if (isYoung) {
      if (isPalm) {
        h = baseSize.height * mult * 0.9;
        cr = baseSize.crownRadius * mult * 1.18;
        cb = Math.min(h * 0.36, baseSize.crownBase * mult * 0.62);
        tr = baseSize.trunkRadius * mult * 1.22;
      } else {
        h = baseSize.height * mult;
        cr = Math.max(baseSize.crownRadius * mult * 1.32, h * 0.38);
        cb = Math.min(h * (0.14 + 0.08 * (1 - sub.exposure)), baseSize.crownBase * mult * 0.52);
        tr = baseSize.trunkRadius * mult * 1.1;
      }
    }
    return { h, cr, cb, tr, isMantle, isPalm, isSapling };
  };

  for (let oi = 0; oi < totalCells && placed.length / TREE_STRIDE < rules.maxTrees; oi++) {
    const cellId = order[oi];
    const r = Math.floor(cellId / cols);
    const c = cellId - r * cols;
    const jx = (hash01(cellId, seed + 11) - 0.5) * 0.85;
    const jz = (hash01(cellId, seed + 23) - 0.5) * 0.85;
    const x = substrate.x0 + (c + 0.5 + jx) * spacing;
    const z = substrate.z0 + (r + 0.5 + jz) * spacing;

    if (rules.pathFn && rules.pathFn(x, z) !== null) continue;
    if (tooCloseToRock(x, z)) continue;
    const sub = sampleSubstrateCpu(substrate, x, z);
    if (rules.waterLevel !== undefined && sub.height < rules.waterLevel + 0.08) continue;

    const grove = evalGroveField(x, z, sub.concavity);
    const isGlade = gladeBlend > 0.05 && grove < 0.28;
    const isEdgeBelt = gladeBlend > 0.05 && grove >= 0.26 && grove <= 0.58;
    const isGroveCore = gladeBlend > 0.05 && grove > 0.56;

    let total = 0;
    const candidates: { guild: OverstoryGuild; spIdx: number; score: number }[] = [];
    for (const guild of rules.overstory) {
      let groveGuildMul = 1;
      if (guild.role === "mantle") {
        groveGuildMul = isEdgeBelt ? 3.2 : isGroveCore ? 0.2 : isGlade ? 0.45 : 1;
      } else {
        groveGuildMul = isGlade ? 0.14 : isGroveCore ? 1.45 : 1;
      }
      const sc =
        guild.weight *
        groveGuildMul *
        nicheScore(guild.niche, {
          light: 1,
          moisture: sub.moisture,
          soilPh: sub.soilPh,
          fertility: sub.fertility,
          elevation: sub.height,
          slopeDeg: sub.slopeDeg,
          exposure: sub.exposure,
        });
      if (sc > 0.04) {
        total += sc;
        candidates.push({ guild, spIdx: spByName.get(guild.speciesName)!, score: sc });
      }
    }
    if (total <= 0) continue;

    // Presence probability scales with ecological fit and grove field so open glades remain wide and swept.
    const groveGateMul = isGlade ? 0.24 : isEdgeBelt ? 1.18 : 1.05;
    const densityGate = Math.min(0.94, total * 0.42 * groveGateMul);
    if (hash01(cellId, seed + 31) > densityGate) continue;

    let pick = hash01(cellId, seed + 37) * total;
    let chosen = candidates[candidates.length - 1];
    for (const cand of candidates) {
      pick -= cand.score;
      if (pick <= 0) {
        chosen = cand;
        break;
      }
    }

    const sp = treeSpecies[chosen.spIdx];
    const uAge = hash01(cellId, seed + 53);
    // In structured groves, primary founders skew mature/veteran and nucleate asymmetric young cohorts.
    const stageIdx =
      chosen.guild.role === "pioneer"
        ? uAge < 0.18
          ? 0
          : uAge < 0.52
            ? 1
            : uAge < 0.85
              ? 2
              : 3
        : chosen.guild.role === "mantle"
          ? uAge < 0.2
            ? 1
            : uAge < 0.6
              ? 2
              : 3
          : isGlade
            ? uAge < 0.45
              ? 2
              : 3
            : gladeBlend > 0.4
              ? uAge < 0.08
                ? 1
                : uAge < 0.48
                  ? 2
                  : 3
              : uAge < 0.1
                ? 0
                : uAge < 0.28
                  ? 1
                  : uAge < 0.65
                    ? 2
                    : 3;

    const uMult = hash01(cellId, seed + 61);
    const { h, cr, cb, tr, isMantle, isPalm, isSapling } = sizeForStage(
      sp,
      chosen.guild.role,
      chosen.guild.scaleRange,
      stageIdx,
      sub,
      uMult,
    );

    if (!canPlace(x, z, cr, isMantle)) continue;

    const pushStem = (
      sx: number,
      sy: number,
      sz: number,
      spIdx: number,
      sh: number,
      scr: number,
      scb: number,
      str: number,
      syaw: number,
      sseed: number,
      withCollar: boolean,
      role: "canopy" | "mantle" | "pioneer",
    ) => {
      const ti = placed.length / TREE_STRIDE;
      placed.push(sx, sy, sz, spIdx, sh, scr, scb, str, syaw, sseed);
      placedRoles.push(role);
      placedCollars.push(withCollar ? 1 : 0);
      const bk = `${Math.floor(sx / guardCell)},${Math.floor(sz / guardCell)}`;
      let bl = buckets.get(bk);
      if (!bl) buckets.set(bk, (bl = []));
      bl.push(ti);
      // From the values the packed row will hold, so the sandbox rebuilds the same field from its records.
      if (withCollar) stampShrubHalo(Math.fround(sx), Math.fround(sz), Math.fround(scr));
    };

    const yaw = hash01(cellId, seed + 71) * Math.PI * 2;
    const tSeed = Math.floor(hash01(cellId, seed + 97) * 1_000_000);
    const founderRole = chosen.guild.role ?? "canopy";
    pushStem(x, sub.height, z, chosen.spIdx, h, cr, cb, tr, yaw, tSeed, isMantle || isSapling, founderRole);

    // Mother-tree nucleation: surround mature/veteran founders with 3-7 asymmetric pole/sapling offspring
    // plus 1-3 sunlit mantle skirt shrubs (or dense multi-stemmed cohorts for mantle shrubs).
    if (!isMantle && stageIdx >= 2 && !isGlade && gladeBlend > 0.2) {
      const cohortTarget = 3 + Math.floor(hash01(cellId, seed + 131) * 5);
      const dispAngle = hash01(cellId, seed + 139) * Math.PI * 2;
      for (let sk = 0; sk < cohortTarget && placed.length / TREE_STRIDE < rules.maxTrees; sk++) {
        const arc = dispAngle + (hash01(cellId + sk * 19, seed + 149) - 0.32) * 2.5;
        const sdist = cr * (0.9 + 2.2 * hash01(cellId + sk * 31, seed + 163)) + 1.4;
        const sx = x + Math.cos(arc) * sdist;
        const sz = z + Math.sin(arc) * sdist;
        if (
          sx < substrate.x0 + 2 ||
          sx > substrate.x0 + substrate.width - 2 ||
          sz < substrate.z0 + 2 ||
          sz > substrate.z0 + substrate.depth - 2
        ) {
          continue;
        }
        if (rules.pathFn && rules.pathFn(sx, sz) !== null) continue;
        if (tooCloseToRock(sx, sz)) continue;
        const ssub = sampleSubstrateCpu(substrate, sx, sz);
        if (rules.waterLevel !== undefined && ssub.height < rules.waterLevel + 0.08) continue;
        if (ssub.slopeDeg > rules.rockSlopeDeg) continue;

        const subStage = hash01(cellId + sk * 41, seed + 173) < 0.56 ? 0 : 1;
        const off = sizeForStage(
          sp,
          founderRole,
          chosen.guild.scaleRange,
          subStage,
          ssub,
          hash01(cellId + sk * 43, seed + 181),
        );
        if (!canPlace(sx, sz, off.cr, false, 0.5)) continue;
        pushStem(
          sx,
          ssub.height,
          sz,
          chosen.spIdx,
          off.h,
          off.cr,
          off.cb,
          off.tr,
          arc + 0.8,
          Math.floor(hash01(cellId + sk * 59, seed + 197) * 1_000_000),
          subStage === 0,
          founderRole,
        );
      }

      if (mantleGuilds.length > 0 && !isGroveCore) {
        const mTarget = 1 + Math.floor(hash01(cellId, seed + 211) * 3);
        for (let mk = 0; mk < mTarget && placed.length / TREE_STRIDE < rules.maxTrees; mk++) {
          const mg = mantleGuilds[(cellId + mk) % mantleGuilds.length];
          const mspIdx = spByName.get(mg.speciesName);
          if (mspIdx === undefined) continue;
          const msp = treeSpecies[mspIdx];
          const arc = dispAngle + (hash01(cellId + mk * 23, seed + 223) - 0.5) * 2.8;
          const mdist = cr * (1.05 + 1.45 * hash01(cellId + mk * 37, seed + 229)) + 1.8;
          const mx = x + Math.cos(arc) * mdist;
          const mz = z + Math.sin(arc) * mdist;
          if (
            mx < substrate.x0 + 2 ||
            mx > substrate.x0 + substrate.width - 2 ||
            mz < substrate.z0 + 2 ||
            mz > substrate.z0 + substrate.depth - 2
          ) {
            continue;
          }
          if (rules.pathFn && rules.pathFn(mx, mz) !== null) continue;
          if (tooCloseToRock(mx, mz)) continue;
          const msub = sampleSubstrateCpu(substrate, mx, mz);
          if (rules.waterLevel !== undefined && msub.height < rules.waterLevel + 0.08) continue;
          const mfit = nicheScore(mg.niche, {
            light: 1,
            moisture: msub.moisture,
            soilPh: msub.soilPh,
            fertility: msub.fertility,
            elevation: msub.height,
            slopeDeg: msub.slopeDeg,
            exposure: msub.exposure,
          });
          if (mfit < 0.12) continue;
          const mStage = 1 + Math.floor(hash01(cellId + mk * 47, seed + 233) * 2);
          const ms = sizeForStage(msp, "mantle", mg.scaleRange, mStage, msub, hash01(cellId + mk * 53, seed + 239));
          if (!canPlace(mx, mz, ms.cr, true, 0.45)) continue;
          pushStem(
            mx,
            msub.height,
            mz,
            mspIdx,
            ms.h,
            ms.cr,
            ms.cb,
            ms.tr,
            arc + 1.4,
            Math.floor(hash01(cellId + mk * 61, seed + 241) * 1_000_000),
            true,
            "mantle",
          );
        }
      }
    } else {
      // Cluster mantle shrubs & isolated non-palm saplings into multi-stemmed low-crowned cohorts nested in collars.
      const spawnCompanions = isMantle || (isSapling && !isPalm && hash01(cellId, seed + 137) > 0.38);
      if (spawnCompanions) {
        const satTarget = isMantle ? (hash01(cellId, seed + 131) > 0.35 ? 2 : 1) : 1;
        for (let sk = 0; sk < satTarget && placed.length / TREE_STRIDE < rules.maxTrees; sk++) {
          const sang = yaw + (sk + 1) * 2.25 + (hash01(cellId + sk * 17, seed + 149) - 0.5) * 0.9;
          const sdist = isMantle
            ? Math.max(0.95, Math.min(2.15, cr * (0.58 + 0.28 * hash01(cellId + sk * 31, seed + 163))))
            : 1.0 + 0.85 * hash01(cellId + sk * 31, seed + 163);
          const sx = x + Math.cos(sang) * sdist;
          const sz = z + Math.sin(sang) * sdist;
          if (
            sx < substrate.x0 + 2 ||
            sx > substrate.x0 + substrate.width - 2 ||
            sz < substrate.z0 + 2 ||
            sz > substrate.z0 + substrate.depth - 2
          ) {
            continue;
          }
          if (rules.pathFn && rules.pathFn(sx, sz) !== null) continue;
          if (tooCloseToRock(sx, sz)) continue;
          const ssub = sampleSubstrateCpu(substrate, sx, sz);
          if (rules.waterLevel !== undefined && ssub.height < rules.waterLevel + 0.1) continue;
          if (ssub.slopeDeg > rules.rockSlopeDeg) continue;
          const smult = isMantle
            ? 0.62 + 0.22 * hash01(cellId + sk * 43, seed + 181)
            : 0.6 + 0.2 * hash01(cellId + sk * 43, seed + 181);
          const sh = h * smult;
          const scr = isMantle ? cr * (0.7 + 0.18 * smult) : Math.max(cr * 0.75, sh * 0.44);
          const scb = isMantle ? Math.min(sh * 0.09, 0.16) : Math.min(sh * 0.08, 0.15);
          const str = Math.max(0.02, tr * smult * 0.85);
          pushStem(
            sx,
            ssub.height,
            sz,
            chosen.spIdx,
            sh,
            scr,
            scb,
            str,
            sang + 1.1,
            Math.floor(hash01(cellId + sk * 59, seed + 197) * 1_000_000),
            true,
            founderRole,
          );
        }
      }
    }
  }

  const trees = Float32Array.from(placed);
  const treeCount = Math.floor(trees.length / TREE_STRIDE);

  // ---- Stage 1.5: Stand-Adaptive Architecture & Physical Phototropic / Shoreline / Wind Leans ----
  const treeLeans = new Float32Array(treeCount * 2);
  const windRad = ((opts.windHeading ?? 235) * Math.PI) / 180;
  const windDirX = Math.sin(windRad);
  const windDirZ = Math.cos(windRad);

  for (let t = 0; t < treeCount; t++) {
    const o = t * TREE_STRIDE;
    const tx = trees[o];
    const tz = trees[o + 2];
    const sp = treeSpecies[Math.round(trees[o + 3])];
    const th = trees[o + 4];
    const tcr = trees[o + 5];
    const tcb = trees[o + 6];
    const ttr = trees[o + 7];
    const tSeed = trees[o + 9];
    const role = placedRoles[t] ?? "canopy";
    const isPalm = sp.architecture === "palm";
    const isMantle = role === "mantle";

    const bx = Math.floor(tx / guardCell);
    const bz = Math.floor(tz / guardCell);
    let closureRaw = 0;
    let openAccX = 0;
    let openAccZ = 0;
    const maxNbrDist = Math.max(12, tcr * 2.4 + 7.5);
    const cellSpan = Math.ceil(maxNbrDist / guardCell);

    for (let dz = -cellSpan; dz <= cellSpan; dz++) {
      for (let dx = -cellSpan; dx <= cellSpan; dx++) {
        const list = buckets.get(`${bx + dx},${bz + dz}`);
        if (!list) continue;
        for (const j of list) {
          if (j === t) continue;
          const jo = j * TREE_STRIDE;
          const jx = trees[jo];
          const jz = trees[jo + 2];
          const jh = trees[jo + 4];
          const jcr = trees[jo + 5];
          if (jh < th * 0.42 && jh < 4.0) continue;
          const reach = Math.max(8, (tcr + jcr) * 1.32 + 4.0);
          const dist = Math.hypot(tx - jx, tz - jz);
          if (dist < 0.05 || dist > reach) continue;
          const prox = Math.pow(1 - dist / reach, 1.35) * Math.min(1.4, jh / Math.max(3, th));
          closureRaw += prox;
          openAccX += ((tx - jx) / dist) * prox;
          openAccZ += ((tz - jz) / dist) * prox;
        }
      }
    }

    const closure = 1 - Math.exp(-closureRaw * 0.68);
    const openLen = Math.hypot(openAccX, openAccZ);
    const lopsided = closureRaw > 0.08 ? Math.min(1, openLen / Math.max(0.35, closureRaw + 0.12)) : 0;
    const openX = openLen > 1e-4 ? openAccX / openLen : 0;
    const openZ = openLen > 1e-4 ? openAccZ / openLen : 0;

    const uVar = hash01(t, tSeed + 101);
    const azJit = (hash01(t, tSeed + 313) - 0.5) * 0.85;
    const sub = sampleSubstrateCpu(substrate, tx, tz);

    // Self-pruning in closed stands (`closure > 0.58`) vs low sweeping boughs on open-grown veterans (`closure < 0.24`).
    if (!isMantle && !isPalm && th >= 4.5) {
      if (closure > 0.56) {
        const tClose = smoothstepNum(0.56, 0.86, closure);
        const closedCb = th * (0.56 + 0.15 * uVar);
        trees[o + 6] = Math.min(th * 0.78, tcb + (closedCb - tcb) * tClose);
        trees[o + 5] = tcr * (1 - 0.24 * tClose);
        trees[o + 4] = th * (1 + 0.06 * tClose);
      } else if (closure < 0.24 && th >= 5.5) {
        const tOpen = smoothstepNum(0.24, 0.03, closure);
        const openCb = th * (0.12 + 0.09 * uVar);
        trees[o + 6] = Math.min(tcb, tcb + (openCb - tcb) * tOpen);
        trees[o + 5] = tcr * (1 + 0.2 * tOpen);
        trees[o + 7] = ttr * (1 + 0.12 * tOpen);
      }
      // On hillsides, raise crownBase slightly so pistol-butt sweep curves through 24-32% of the bole before straightening vertical.
      if (sub.slopeDeg > 12) {
        const hillMinCb = th * (0.24 + 0.08 * smoothstepNum(12, 30, sub.slopeDeg));
        if (trees[o + 6] < hillMinCb) trees[o + 6] = hillMinCb;
      }
    }

    // Gravitropic basal-sweep leans: phototropic gap sweep, varied lagoon palm arches, gentle wind flagging & hillside pistol-butt sweep.
    let lx = 0;
    let lz = 0;

    if (closure > 0.14 && closure < 0.82 && lopsided > 0.2) {
      const photoMag = (0.05 + 0.1 * lopsided) * (isPalm ? 1.1 : 1.0);
      lx += openX * photoMag;
      lz += openZ * photoMag;
    }

    if (isPalm && rules.waterLevel !== undefined) {
      const relWater = sub.height - rules.waterLevel;
      if (relWater >= 0 && relWater < 4.5) {
        let wdx = 0;
        let wdz = 0;
        for (let a = 0; a < 8; a++) {
          const ang = (a * Math.PI) / 4;
          const ax = Math.cos(ang);
          const az = Math.sin(ang);
          const sx = Math.min(substrate.x0 + substrate.width - 1, Math.max(substrate.x0 + 1, tx + ax * 10));
          const sz = Math.min(substrate.z0 + substrate.depth - 1, Math.max(substrate.z0 + 1, tz + az * 10));
          const sh = sampleSubstrateCpu(substrate, sx, sz).height;
          if (sh < sub.height) {
            const drop = sub.height - sh;
            wdx += ax * drop;
            wdz += az * drop;
          }
        }
        const wLen = Math.hypot(wdx, wdz);
        if (wLen > 0.08) {
          // Mix upright, gentle-arc, and ~28% hero curved palms with per-tree azimuth variety rather than parallel clones.
          const shoreFrac = 1 - clamp01(relWater / 4.5);
          const palmLean =
            uVar > 0.72
              ? 0.2 + 0.16 * shoreFrac
              : uVar > 0.34
                ? 0.06 + 0.09 * shoreFrac
                : 0.015 + 0.03 * uVar;
          const baseAng = Math.atan2(wdz, wdx) + azJit;
          lx += Math.cos(baseAng) * palmLean;
          lz += Math.sin(baseAng) * palmLean;
        }
      }
    }

    if (sub.exposure > 0.48) {
      const expT = smoothstepNum(0.48, 0.92, sub.exposure);
      const windMag = (0.035 + 0.075 * expT) * (isPalm ? 0.5 : 1.0) * (0.65 + 0.7 * uVar);
      lx += windDirX * windMag;
      lz += windDirZ * windMag;
      // Wind-sheared coastal/alpine stature compaction.
      if (!isPalm) {
        trees[o + 4] *= 1 - 0.13 * expT;
      }
    }

    if (sub.slopeDeg > 10 && !isPalm) {
      const nLenXZ = Math.hypot(sub.normal[0], sub.normal[2]);
      if (nLenXZ > 0.05) {
        const slopeLean = (0.12 + 0.18 * uVar) * smoothstepNum(10, 30, sub.slopeDeg);
        lx += (sub.normal[0] / nLenXZ) * slopeLean;
        lz += (sub.normal[2] / nLenXZ) * slopeLean;
      }
    }

    const leanCap = isPalm ? 0.36 : sub.slopeDeg > 14 ? 0.32 : 0.16;
    const totalMag = Math.hypot(lx, lz);
    if (totalMag > leanCap) {
      const kClamp = leanCap / totalMag;
      lx *= kClamp;
      lz *= kClamp;
    }
    treeLeans[t * 2] = lx;
    treeLeans[t * 2 + 1] = lz;
  }

  // ---- Stage 2: Bake canopy shelter, sky, litter & derive non-mutating topsoil chemistry ----
  const canopy = bakeCanopyCpu({
    bounds: { x0: substrate.x0, z0: substrate.z0, width: substrate.width, depth: substrate.depth },
    cell: opts.canopyCell ?? 2,
    trees,
    species: treeSpecies,
    foliageRetention: opts.foliageRetention,
  });

  const soil = deriveLitterSoil(substrate, canopy.litter, canopy.coniferShare, canopy.nx, canopy.nz);
  const effectiveSubstrate: SubstrateGrid = {
    ...substrate,
    soilPh: soil.soilPh,
    fertility: soil.fertility,
  };

  const treeTints = computeTreeEdaphicTints(trees, treeCount, effectiveSubstrate);

  let shelterSum = 0;
  for (let k = 0; k < canopy.shelter.length; k++) shelterSum += canopy.shelter[k];
  const meanShelter = canopy.shelter.length > 0 ? shelterSum / canopy.shelter.length : 0;

  // ---- Stage 2.5: Discrete undergrowth & forest fungi (`webgpu-flora`) ----
  let flora: Float32Array = new Float32Array(0);
  let groundFloraCount = 0;
  let epiphyteCount = 0;
  let scatterSuppressesTurf: Uint8Array | null = null;

  if (rules.flora && rules.flora.length > 0) {
    const floraById = new Map<string, number>();
    for (let i = 0; i < ALL_FLORA_SPECIES.length; i++) floraById.set(ALL_FLORA_SPECIES[i].id, i);

    const scatterRules: FloraScatterRule[] = rules.flora.map((fg) => {
      const spIdx = floraById.get(fg.speciesId);
      if (spIdx === undefined) {
        throw new Error(`Unknown flora species "${fg.speciesId}" in EcotoneRules`);
      }
      return {
        speciesIndex: spIdx,
        spacing: fg.spacing,
        colonyRadius: fg.colonyRadius,
        scaleRange: fg.scaleRange,
        suppressesTurf: fg.suppressesTurf,
        clonal: fg.clonal ?? CLONAL_CARPET_SPECIES.has(fg.speciesId),
        suitability(s) {
          if (rules.pathFn && rules.pathFn(s.x, s.z) !== null) return 0;
          let shoreMul = 1;
          if (rules.waterLevel !== undefined) {
            const relH = s.height - rules.waterLevel;
            if (fg.emergentDepth !== undefined && fg.emergentDepth > 0) {
              if (relH < -fg.emergentDepth || (fg.maxAboveWater !== undefined && relH > fg.maxAboveWater)) return 0;
              // Clumped shoreline reed/sedge colonies wading into sheltered shallow water, avoiding sterile uniform borders.
              const bedWave =
                0.5 +
                0.28 * Math.sin(s.x * 0.14 + s.z * 0.11 + spIdx * 1.7) +
                0.22 * Math.cos(s.x * 0.33 - s.z * 0.27);
              if (bedWave < 0.36) return 0;
              const edgeBell = Math.max(0.25, 1 - Math.abs(relH + 0.04) / Math.max(0.18, fg.emergentDepth + 0.18));
              shoreMul = edgeBell * (0.75 + 0.85 * Math.min(1, Math.max(0, bedWave)));
            } else if (s.height < rules.waterLevel + 0.06) {
              return 0;
            }
          }
          if (fg.minShelter !== undefined && s.shelter < fg.minShelter) return 0;
          const isCollarGuild =
            fg.speciesId === "heather" ||
            fg.speciesId === "bellHeather" ||
            fg.speciesId === "crowberry" ||
            fg.speciesId === "bilberry" ||
            fg.speciesId === "cistusScrub" ||
            fg.speciesId === "bracken" ||
            fg.speciesId === "swordFern" ||
            fg.speciesId === "ladyFern" ||
            fg.speciesId === "forestSedge";
          const isRockSkirtGuild =
            fg.speciesId === "hartstongueFern" ||
            fg.speciesId === "ladyFern" ||
            fg.speciesId === "swordFern" ||
            fg.speciesId === "woodSorrel" ||
            fg.speciesId === "bilberry" ||
            fg.speciesId === "heather" ||
            fg.speciesId === "forestSedge";
          const shHalo = isCollarGuild ? sampleShrubHalo(s.x, s.z) : 0;
          const rHalo = isRockSkirtGuild ? sampleRockMask(s.x, s.z).halo : 0;
          if (fg.maxShelter !== undefined && s.shelter > fg.maxShelter + shHalo * 0.3) return 0;
          if (fg.minMycorrhiza !== undefined && s.mycorrhiza < fg.minMycorrhiza) return 0;
          const mycoMul = fg.minMycorrhiza !== undefined ? Math.min(1, s.mycorrhiza / Math.max(0.15, fg.minMycorrhiza)) : 1;
          const collarBoost = (1 + shHalo * 1.45) * (1 + rHalo * 0.95);
          return (
            fg.weight *
            mycoMul *
            shoreMul *
            collarBoost *
            nicheScore(fg.niche, {
              light: 1 - s.shelter,
              moisture: s.moisture,
              soilPh: s.soilPh,
              fertility: s.fertility,
              elevation: s.height,
              slopeDeg: s.slopeDeg,
              exposure: s.exposure,
            })
          );
        },
      };
    });

    const scattered = scatterFlora({
      x0: effectiveSubstrate.x0,
      z0: effectiveSubstrate.z0,
      width: effectiveSubstrate.width,
      depth: effectiveSubstrate.depth,
      maxInstances: rules.maxFlora ?? 10000,
      seed: seed + 511,
      species: ALL_FLORA_SPECIES,
      rules: scatterRules,
      sampleAt(x, z) {
        const sub = sampleSubstrateCpu(effectiveSubstrate, x, z);
        const can = sampleCanopyCpu(canopy, x, z);
        const { halo } = sampleRockMask(x, z);
        return {
          x,
          z,
          height: sub.height,
          slopeDeg: sub.slopeDeg,
          moisture: Math.min(1, sub.moisture + halo * 0.14),
          soilPh: sub.soilPh,
          fertility: sub.fertility,
          exposure: sub.exposure,
          shelter: Math.min(1, can.shelter + halo * 0.16),
          litter: can.litter,
          coniferShare: can.coniferShare,
          mycorrhiza: can.mycorrhiza,
        };
      },
    });

    flora = scattered.instances;
    groundFloraCount = scattered.count;
    scatterSuppressesTurf = scattered.suppressesTurf;

    // Colonize fallen nurse logs with saprotrophic bracket/inkcap fungi & log-crest ferns/sorrel.
    const nurseSpIdx = floraById.get("nurseLog");
    const logColonizers = ["inkcap", "woodSorrel", "ladyFern", "swordFern"]
      .map((id) => floraById.get(id))
      .filter((idx): idx is number => idx !== undefined);
    const maxGroundFlora = rules.maxFlora ?? 10000;
    if (nurseSpIdx !== undefined && logColonizers.length > 0 && groundFloraCount < maxGroundFlora) {
      const extras: number[] = [];
      for (let i = 0; i < groundFloraCount && groundFloraCount + extras.length / FLORA_STRIDE < maxGroundFlora; i++) {
        const o = i * FLORA_STRIDE;
        if (Math.round(flora[o + 3]) !== nurseSpIdx) continue;
        const lx = flora[o];
        const ly = flora[o + 1];
        const lz = flora[o + 2];
        const lH = flora[o + 4];
        const lRad = flora[o + 5];
        const lyaw = flora[o + 6];
        const lSeed = flora[o + 7];
        const colCount = lSeed % 3 === 0 ? 1 : 2;
        for (let c = 0; c < colCount && groundFloraCount + extras.length / FLORA_STRIDE < maxGroundFlora; c++) {
          const spCIdx = logColonizers[(lSeed + c) % logColonizers.length];
          const spC = ALL_FLORA_SPECIES[spCIdx];
          const along = (c === 0 ? -0.38 : 0.32) * lRad;
          const cx = lx + Math.cos(lyaw) * along;
          const cz = lz + Math.sin(lyaw) * along;
          const cY = ly + lH * 0.42;
          const scMult = spC.archetype === "rosette" ? 0.52 : 0.85;
          extras.push(
            cx,
            cY,
            cz,
            spCIdx,
            spC.height * scMult,
            spC.radius * scMult,
            (lSeed + c * 1.9) % (Math.PI * 2),
            (lSeed + 31 + c * 47) % 1000000,
          );
        }
      }
      if (extras.length > 0) {
        const merged = new Float32Array(flora.length + extras.length);
        merged.set(flora, 0);
        merged.set(extras, flora.length);
        flora = merged;
        groundFloraCount = Math.floor(flora.length / FLORA_STRIDE);
      }
    }

    // Forest-floor woody micro-debris: fallen branch chunks, palm rachises/husks & weathered bark nestled near roots & boulder toes.
    if (nurseSpIdx !== undefined && groundFloraCount < maxGroundFlora) {
      const debrisCap = Math.min(maxGroundFlora - groundFloraCount, Math.max(24, Math.min(260, treeCount + Math.floor(rockCount * 0.35))));
      const nurseSp = ALL_FLORA_SPECIES[nurseSpIdx];
      const dExtras: number[] = [];
      for (let t = 0; t < treeCount && dExtras.length / FLORA_STRIDE < debrisCap; t++) {
        const o = t * TREE_STRIDE;
        const tx = trees[o];
        const tz = trees[o + 2];
        const tcr = trees[o + 5];
        const ttr = trees[o + 7];
        const tsIdx = Math.round(trees[o + 3]);
        const tsp = treeSpecies[tsIdx];
        const isPalm = tsp?.architecture === "palm";
        if (!isPalm && ttr < 0.16 && t < treeCount - 1) continue;
        const pieceCount = isPalm ? 2 : ttr > 0.28 ? 2 : 1;
        for (let p = 0; p < pieceCount && dExtras.length / FLORA_STRIDE < debrisCap; p++) {
          const hk = t * 53 + p * 17;
          if (hash01(hk, seed + 881) > (isPalm ? 0.62 : 0.42)) continue;
          const ang = hash01(hk, seed + 887) * Math.PI * 2;
          const dist = ttr * 1.8 + 0.65 + hash01(hk, seed + 907) * (isPalm ? tcr * 0.72 : tcr * 0.48 + 1.2);
          const dx = tx + Math.cos(ang) * dist;
          const dz = tz + Math.sin(ang) * dist;
          if (dx < substrate.x0 + 2 || dx > substrate.x0 + substrate.width - 2 || dz < substrate.z0 + 2 || dz > substrate.z0 + substrate.depth - 2) {
            continue;
          }
          if (rules.pathFn && rules.pathFn(dx, dz) !== null) continue;
          const dsub = sampleSubstrateCpu(effectiveSubstrate, dx, dz);
          if (rules.waterLevel !== undefined && dsub.height < rules.waterLevel + 0.08) continue;
          const sc = isPalm ? 0.18 + hash01(hk, seed + 911) * 0.14 : 0.16 + hash01(hk, seed + 911) * 0.2;
          dExtras.push(
            dx,
            dsub.height - sc * 0.06,
            dz,
            nurseSpIdx,
            nurseSp.height * sc,
            nurseSp.radius * sc,
            hash01(hk, seed + 919) * Math.PI * 2,
            Math.floor(hash01(hk, seed + 929) * 1_000_000),
          );
        }
      }
      if (dExtras.length > 0) {
        const merged = new Float32Array(flora.length + dExtras.length);
        merged.set(flora, 0);
        merged.set(dExtras, flora.length);
        flora = merged;
        groundFloraCount = Math.floor(flora.length / FLORA_STRIDE);
      }
    }
  }

  // ---- Root heave: raise the ground round trunk feet (changes substrate, tree, and ground-flora heights) ----
  if (opts.rootHeave) {
    applyRootHeaveMounds(substrate, trees, treeCount, flora, groundFloraCount, rules.waterLevel);
  }

  // ---- Stage 2.6: Tree-, rock-, and log-hosted epiphytes (epiphytes.ts, shared with the sandbox) ----
  const epiRaw = placeEpiphytes({
    rules,
    trees,
    treeCount,
    treeLeans,
    treeSpecies,
    rocks,
    rockCount,
    groundFlora: flora,
    groundFloraCount,
    substrate: effectiveSubstrate,
    canopy,
    waterLevel: rules.waterLevel,
    seed,
  });
  if (epiRaw.length > 0) {
    epiphyteCount = Math.floor(epiRaw.length / FLORA_STRIDE);
    const merged = new Float32Array(flora.length + epiRaw.length);
    merged.set(flora, 0);
    merged.set(epiRaw, flora.length);
    flora = merged;
  }

  const floraCount = groundFloraCount + epiphyteCount;

  // ---- Stage 3: Solve continuous turf & bare ground (`BARE_GROUND`) grid (turf.ts, shared with the sandbox) ----
  const mapCell = Math.max(0.25, opts.mapCell ?? 0.5);
  const mnx = Math.max(4, Math.floor(effectiveSubstrate.width / mapCell));
  const mnz = Math.max(4, Math.floor(effectiveSubstrate.depth / mapCell));
  const groundFloraSuppressesTurf = new Uint8Array(groundFloraCount);
  if (scatterSuppressesTurf) groundFloraSuppressesTurf.set(scatterSuppressesTurf);
  const rockCover: RockCoverGrid | null = rockCoverGrid ? { grid: rockCoverGrid, nx: rockNx, nz: rockNz, cell: rockCell } : null;
  const ids = classifyTurf({
    substrate: effectiveSubstrate,
    rules,
    canopy,
    layout: { nx: mnx, nz: mnz, x0: effectiveSubstrate.x0, z0: effectiveSubstrate.z0, cell: mapCell },
    rockCover,
    flora,
    groundFloraCount,
    suppression: buildTurfSuppression(effectiveSubstrate, flora, groundFloraCount, groundFloraSuppressesTurf),
    shrubHalo,
  });

  return {
    rocks,
    rockCount,
    trees,
    treeCount,
    treeLeans,
    treeTints,
    canopy,
    meanShelter,
    soil,
    flora,
    groundFloraCount,
    epiphyteCount,
    floraCount,
    grassMap: {
      ids,
      nx: mnx,
      nz: mnz,
      x0: effectiveSubstrate.x0,
      z0: effectiveSubstrate.z0,
      cell: mapCell,
    },
    treeCollars: Uint8Array.from(placedCollars),
    rockCover,
    groundFloraSuppressesTurf,
  };
}
