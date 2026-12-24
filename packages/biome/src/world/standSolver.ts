// Layers 2 & 3: Warped Voronoi stand territories, 512 m far-canopy carpet baking,
// and 128 m (+32 m halo) 4-step competitive self-thinning ecology solver.

import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, createRockCollider } from "webgpu-rocks";
import { ALL_SPECIES, TREE_STRIDE } from "webgpu-trees";
import { evalDeadwoodSurface } from "../epiphytes.ts";
import { LAYER1_NO_WATER_Y, type Layer1Sample } from "./erosionGpu.ts";
import { type MacroSample, type MacroWorldConfig, sampleMacroField } from "./macro.ts";
import { clamp01, fbm2, hash2Vec, hash2f, hashU32, lerp, smoothstep, voronoi2 } from "./noise.ts";
import {
  type ProvinceId,
  PROVINCES,
  type TreeGuildSpec,
  dominantProvince,
  evalEcologicalFitness,
  mapTreeSpeciesToPalette,
} from "./provinces.ts";
import { type Layer1TileAtlas } from "./tileAtlas.ts";

export const LAYER2_TILE_M = 512;
export const LAYER2_HALO_M = 64;
export const LAYER2_TEX_RES = 128; // 4 m per texel over 512 m
export const LAYER2_CELL_M = LAYER2_TILE_M / LAYER2_TEX_RES;

export const LAYER3_TILE_M = 128;
export const LAYER3_HALO_M = 32;

export type DisturbanceKind = "none" | "windthrow" | "screeChute" | "meanderBar";

export interface StandDescriptor {
  standId: number;
  provinceId: ProvinceId;
  dominantSpecies: string;
  coDominantSpecies: string;
  standAge: number;
  disturbance: DisturbanceKind;
  autumnWeight: number;
  coniferShare: number;
}

export interface Layer2StandTile {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  sizeM: number;
  res: number;
  cellM: number;
  /** `RGBA8`: R=canopyHeight/45m, G=canopyDensity, B=coniferRatio, A=autumnWeight */
  farCanopyData: Uint8Array;
  groundHeights: Float32Array;
  standIds: Int32Array;
  standMap: Map<number, StandDescriptor>;
}

const SPECIES_INDEX_BY_NAME = new Map<string, number>(ALL_SPECIES.map((s, i) => [s.name, i]));
const ROCK_INDEX_BY_ID = new Map<string, number>(ALL_ROCK_SPECIES.map((r, i) => [r.id, i]));
const FLORA_INDEX_BY_ID = new Map<string, number>(ALL_FLORA_SPECIES.map((f, i) => [f.id, i]));

export interface WorldEnvSampler {
  sampleLayer1(x: number, z: number): Layer1Sample | null;
  sampleMacro(x: number, z: number): MacroSample;
}

export function makeWorldEnvSampler(atlas: Layer1TileAtlas): WorldEnvSampler {
  return {
    sampleLayer1: (x, z) => atlas.sampleAt(x, z, true),
    sampleMacro: (x, z) => sampleMacroField(x, z, atlas.config),
  };
}

/** Determine coherent warped-Voronoi stand territory properties at any `(x, z)`. */
export function evaluateStandAt(
  x: number,
  z: number,
  l1: Layer1Sample,
  macro: MacroSample,
  config: MacroWorldConfig,
): StandDescriptor {
  const seed = (config.seed | 0) || 1337;
  const warpScale = 0.0085;
  const wx = x * warpScale + 0.55 * fbm2(x * 0.0045, z * 0.0045, seed + 6101, 2);
  const wz = z * warpScale + 0.55 * fbm2(x * 0.0045 + 7.2, z * 0.0045 - 3.9, seed + 6131, 2);
  const vor = voronoi2(wx, wz, seed + 6203, 0.82);

  const standId = ((vor.cellX * 73856093) ^ (vor.cellZ * 19349663) ^ seed) | 0;
  const ageHash = hashU32(standId, seed + 6247) / 4294967296;
  const distHash = hashU32(standId, seed + 6299) / 4294967296;
  const compHash = hashU32(standId, seed + 6353) / 4294967296;

  let disturbance: DisturbanceKind = "none";
  if (l1.talusDepth > 0.32 && l1.slopeDeg > 24 && distHash < 0.45) {
    disturbance = "screeChute";
  } else if (l1.riverDist < 22 && distHash > 0.82) {
    disturbance = "meanderBar";
  } else if (l1.windExposure > 0.62 && distHash > 0.86) {
    disturbance = "windthrow";
  }

  const prov = dominantProvince({
    tempC: macro.tempC,
    precip: macro.precipitation,
    continentalness: macro.continentalness,
    insolation: l1.insolation,
    saltSpray: macro.saltSpray,
    lithology: macro.lithology,
  });

  const spec = PROVINCES[prov.id];
  const standEnv = {
    tempC: macro.tempC,
    precip: macro.precipitation,
    continentalness: macro.continentalness,
    insolation: l1.insolation,
    soilDepth: l1.soilDepth,
    moisture: clamp01(l1.twi * 0.72 + macro.precipitation * 0.32),
    soilPh: macro.basePh,
    fertility: clamp01(l1.soilDepth * 0.55 + l1.twi * 0.35),
    exposure: clamp01(l1.windExposure * 0.75 + macro.saltSpray * 0.45),
    slopeDeg: l1.slopeDeg,
    light: 0.9,
    height: l1.height,
    riverDist: l1.riverDist,
    saltSpray: macro.saltSpray,
    lithology: macro.lithology,
  };

  const isPalmSpecies = (name: string) => name.toLowerCase().includes("palm");
  const allowPalmsHere =
    macro.tempC >= 15 &&
    macro.precipitation >= 0.36 &&
    prov.id !== "redRockSandstoneCanyon" &&
    prov.id !== "mediterraneanLimestoneKarst";

  const candidates = spec.trees
    .filter((t) => (t.role === "canopy" || t.role === "pioneer") && (allowPalmsHere || !isPalmSpecies(t.speciesName)))
    .map((t) => ({
      guild: t,
      score: Math.max(1e-4, t.weight * evalEcologicalFitness(standEnv, t.niche)),
    }))
    .sort((a, b) => b.score - a.score);

  const pickFromTop = (r: number, list: typeof candidates): TreeGuildSpec => {
    if (list.length === 0) return spec.trees[0];
    const total = list.reduce((acc, c) => acc + c.score, 0);
    let acc = r * total;
    for (const item of list) {
      acc -= item.score;
      if (acc <= 0) return item.guild;
    }
    return list[0].guild;
  };

  const dom = pickFromTop(vor.cellHash, candidates);
  const secList = candidates.filter((c) => c.guild.speciesName !== dom.speciesName);
  const coDom = secList.length > 0 ? pickFromTop(compHash, secList) : dom;

  return {
    standId,
    provinceId: prov.id,
    dominantSpecies: dom.speciesName,
    coDominantSpecies: coDom.speciesName,
    standAge: disturbance === "none" ? 0.25 + 0.75 * ageHash : 0.1 + 0.25 * ageHash,
    disturbance,
    autumnWeight: (dom.autumnWeight * 0.68 + coDom.autumnWeight * 0.32),
    coniferShare: (dom.conifer ? 0.68 : 0) + (coDom.conifer ? 0.32 : 0),
  };
}

/** Bake Layer 2 `512 m` stand territories and `128x128` far-canopy carpet texture. */
export function solveLayer2Stands(
  tx: number,
  tz: number,
  sampler: WorldEnvSampler,
  config: MacroWorldConfig,
): Layer2StandTile {
  const x0 = tx * LAYER2_TILE_M;
  const z0 = tz * LAYER2_TILE_M;
  const res = LAYER2_TEX_RES;
  const n = res * res;
  const farCanopyData = new Uint8Array(n * 4);
  const groundHeights = new Float32Array(n);
  const standIds = new Int32Array(n);
  const standMap = new Map<number, StandDescriptor>();

  // Evaluate stand territory & canopy cover on a 16x16 (32 m) grid and fill 8x8 texel blocks (64x faster).
  const coarseRes = 16;
  const block = res / coarseRes; // 8
  const coarseStepM = LAYER2_TILE_M / coarseRes;

  for (let cz = 0; cz < coarseRes; cz++) {
    const wz = z0 + (cz + 0.5) * coarseStepM;
    for (let cx = 0; cx < coarseRes; cx++) {
      const wx = x0 + (cx + 0.5) * coarseStepM;
      const macro = sampler.sampleMacro(wx, wz);
      const rawL1 = sampler.sampleLayer1(wx, wz);
      const l1: Layer1Sample = rawL1 ?? {
        x: wx,
        z: wz,
        height: macro.baseElevationM,
        soilDepth: clamp01(0.42 + macro.precipitation * 0.35 - macro.rockHardness * 0.2),
        talusDepth: 0.08,
        waterY: macro.baseElevationM <= 0.4 ? 0 : LAYER1_NO_WATER_Y,
        flowAccum: macro.precipitation * 0.3,
        riverDist: 160,
        insolation: 0.55,
        windExposure: clamp01(0.25 + macro.uplift * 0.5),
        twi: 0.35,
        slopeRad: 0.14,
        slopeDeg: 8,
        aspectRad: 0,
        normalX: 0,
        normalY: 1,
        normalZ: 0,
      };

      let sid = 0;
      let rVal = 0;
      let gVal = 0;
      let bVal = 0;
      let aVal = 0;
      const hVal = l1.height;

      if (l1.height > 0.4 && !(l1.waterY > LAYER1_NO_WATER_Y + 100 && l1.height <= l1.waterY + 0.15)) {
        const stand = evaluateStandAt(wx, wz, l1, macro, config);
        sid = stand.standId;
        if (!standMap.has(stand.standId)) standMap.set(stand.standId, stand);

        const spec = PROVINCES[stand.provinceId];
        const coldLimit = smoothstep(-2.5, 4.5, macro.tempC);
        const treeline = stand.provinceId === "montaneLarchAlpine" ? 1 - smoothstep(146, 192, l1.height) : 1;
        const precipEff = macro.precipitation * (0.62 + 0.72 * l1.twi);
        const moistureLimit = smoothstep(0.08, 0.44, precipEff);
        const soilLimit = smoothstep(0.08, 0.46, l1.soilDepth);
        const slopeLimit = 1 - smoothstep(32, 52, l1.slopeDeg);
        const ripBoost = smoothstep(24, 4, l1.riverDist) * spec.riparianBoost;
        const uplandDensity = coldLimit * treeline * moistureLimit * soilLimit * spec.canopyCoverScale;
        const density = clamp01(Math.max(uplandDensity, ripBoost * coldLimit) * slopeLimit * (0.38 + 0.62 * stand.standAge));
        const estH = clamp01(
          ((stand.coniferShare > 0.5 ? 28 : 22) * (0.4 + 0.6 * soilLimit) * (1 - 0.38 * l1.windExposure) * coldLimit +
            ripBoost * 8) /
            45,
        );

        rVal = Math.round(estH * density * 255);
        gVal = Math.round(density * 255);
        bVal = Math.round(clamp01(stand.coniferShare) * 255);
        aVal = Math.round(clamp01(stand.autumnWeight) * 255);
      }

      const izBase = cz * block;
      const ixBase = cx * block;
      for (let dz = 0; dz < block; dz++) {
        const rowOff = (izBase + dz) * res + ixBase;
        for (let dx = 0; dx < block; dx++) {
          const k = rowOff + dx;
          standIds[k] = sid;
          groundHeights[k] = hVal;
          farCanopyData[k * 4] = rVal;
          farCanopyData[k * 4 + 1] = gVal;
          farCanopyData[k * 4 + 2] = bVal;
          farCanopyData[k * 4 + 3] = aVal;
        }
      }
    }
  }

  return {
    tx,
    tz,
    x0,
    z0,
    sizeM: LAYER2_TILE_M,
    res,
    cellM: LAYER2_CELL_M,
    farCanopyData,
    groundHeights,
    standIds,
    standMap,
  };
}

export interface OverstorySkeletonTile {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  trees: Float32Array;
  treeCount: number;
  treeLeans: Float32Array;
  treeTints: Float32Array;
  /** Surviving overstory stems across the full 192x192 m (+32 m halo) domain for Layer 3 understory thinning. */
  haloStems: CandidateStem[];
}

export interface SolvedLayer3Tile {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  sizeM: number;
  provinceId: ProvinceId;
  rocks: Float32Array;
  rockCount: number;
  trees: Float32Array;
  treeCount: number;
  /** Number of leading stems (`0 .. overstoryCount - 1`) locked identically to `solveOverstorySkeletonTile`. */
  overstoryCount: number;
  treeLeans: Float32Array;
  treeTints: Float32Array;
  flora: Float32Array;
  floraCount: number;
  /** Interior+halo surviving trees kept for seamless 2 m canopy shelter & litter baking. */
  haloTreesForCanopy: readonly {
    x: number;
    z: number;
    height: number;
    crownRadius: number;
    crownBase: number;
    conifer: boolean;
  }[];
}

export interface CandidateStem {
  cellId: number;
  x: number;
  z: number;
  y: number;
  speciesName: string;
  height: number;
  crownRadius: number;
  crownBase: number;
  trunkRadius: number;
  yaw: number;
  stemSeed: number;
  shadeTolerance: number;
  growthRate: number;
  role: "canopy" | "pioneer" | "riparian" | "mantle";
  conifer: boolean;
  windExposure: number;
  windDirX: number;
  windDirZ: number;
  soilDepth: number;
  moisture: number;
  fertility: number;
  soilPh: number;
  autumnWeight: number;
  alive: boolean;
  overtopShade: number;
}

function packStemsToBuffers(
  stems: readonly CandidateStem[],
  loadedTreeNames?: ReadonlySet<string>,
): { trees: Float32Array; treeLeans: Float32Array; treeTints: Float32Array } {
  const treeCount = stems.length;
  const trees = new Float32Array(treeCount * TREE_STRIDE);
  const treeLeans = new Float32Array(treeCount * 2);
  const treeTints = new Float32Array(treeCount * 3);

  for (let i = 0; i < treeCount; i++) {
    const s = stems[i];
    const resolvedName = loadedTreeNames ? mapTreeSpeciesToPalette(s.speciesName, loadedTreeNames) : s.speciesName;
    const spIdx = SPECIES_INDEX_BY_NAME.get(resolvedName) ?? 0;
    const o = i * TREE_STRIDE;
    trees[o] = s.x;
    trees[o + 1] = s.y;
    trees[o + 2] = s.z;
    trees[o + 3] = spIdx;
    trees[o + 4] = s.height;
    trees[o + 5] = s.crownRadius;
    trees[o + 6] = s.crownBase;
    trees[o + 7] = s.trunkRadius;
    trees[o + 8] = s.yaw;
    trees[o + 9] = s.stemSeed;

    const leanMag = 0.02 + 0.16 * smoothstep(0.42, 0.95, s.windExposure);
    treeLeans[i * 2] = s.windDirX * leanMag;
    treeLeans[i * 2 + 1] = s.windDirZ * leanMag;

    const wetLush = smoothstep(0.45, 0.85, s.moisture) * (0.45 + 0.55 * s.fertility);
    const dryParched = smoothstep(0.42, 0.12, s.moisture) * (0.4 + 0.6 * s.windExposure);
    const acidic = smoothstep(0.4, 0.16, s.soilPh);
    treeTints[i * 3] = Math.min(1.35, Math.max(0.65, 1.0 - 0.12 * wetLush + 0.16 * dryParched + 0.08 * s.autumnWeight + 0.04 * acidic));
    treeTints[i * 3 + 1] = Math.min(1.25, Math.max(0.75, 1.0 + 0.08 * wetLush - 0.02 * dryParched - 0.04 * acidic));
    treeTints[i * 3 + 2] = Math.min(1.2, Math.max(0.6, 1.0 - 0.04 * wetLush - 0.2 * dryParched - 0.14 * s.autumnWeight));
  }
  return { trees, treeLeans, treeTints };
}

/**
 * Deterministic world-locked Tier-1 overstory stand skeleton shared bit-for-bit between
 * `distantForest` SGGX trees (`0 .. 1,360 m`) and `solveLayer3Tile` leading indices (`0 .. overstoryCount - 1`).
 */
export function solveOverstorySkeletonTile(
  tx: number,
  tz: number,
  sampler: WorldEnvSampler,
  config: MacroWorldConfig,
  loadedTreeNames?: ReadonlySet<string>,
): OverstorySkeletonTile {
  const seed = (config.seed | 0) || 1337;
  const x0 = tx * LAYER3_TILE_M;
  const z0 = tz * LAYER3_TILE_M;
  const evalX0 = x0 - LAYER3_HALO_M;
  const evalZ0 = z0 - LAYER3_HALO_M;
  const evalX1 = x0 + LAYER3_TILE_M + LAYER3_HALO_M;
  const evalZ1 = z0 + LAYER3_TILE_M + LAYER3_HALO_M;

  const overstoryStep = 9.8;
  const gxMin = Math.floor(evalX0 / overstoryStep);
  const gxMax = Math.floor(evalX1 / overstoryStep);
  const gzMin = Math.floor(evalZ0 / overstoryStep);
  const gzMax = Math.floor(evalZ1 / overstoryStep);

  const stems: CandidateStem[] = [];

  for (let gz = gzMin; gz <= gzMax; gz++) {
    for (let gx = gxMin; gx <= gxMax; gx++) {
      const [jx, jz] = hash2Vec(gx, gz, seed + 8101);
      const wx = (gx + 0.14 + jx * 0.72) * overstoryStep;
      const wz = (gz + 0.14 + jz * 0.72) * overstoryStep;
      if (wx < evalX0 || wx >= evalX1 || wz < evalZ0 || wz >= evalZ1) continue;

      const l1 = sampler.sampleLayer1(wx, wz);
      if (!l1 || l1.height <= 0.35) continue;
      if (l1.riverDist < 7.2) continue;
      if (l1.waterY > LAYER1_NO_WATER_Y + 100 && l1.height <= l1.waterY + 0.42) continue;
      if (l1.slopeDeg > 47 || l1.soilDepth < 0.06) continue;

      const macro = sampler.sampleMacro(wx, wz);
      const stand = evaluateStandAt(wx, wz, l1, macro, config);
      const spec = PROVINCES[stand.provinceId];

      const ripProx = 1 - smoothstep(7.0, 28, l1.riverDist);
      const gladeWave = 0.5 + 0.5 * fbm2(wx * 0.014 + 3.7, wz * 0.014 - 2.9, seed + 8117, 2);
      const gladeGate =
        (stand.provinceId === "temperateBroadleafValley" || stand.provinceId === "pacificCathedralGorge") &&
        l1.riverDist > 26
          ? smoothstep(0.24, 0.40, gladeWave)
          : 1.0;
      const meadowOpen = stand.disturbance === "windthrow" ? 0.38 : stand.disturbance === "screeChute" ? 0.22 : 1.0;
      const spawnGate = hash2f(gx, gz, seed + 8147);
      const treeline = stand.provinceId === "montaneLarchAlpine" ? 1 - smoothstep(146, 192, l1.height) : 1;
      const precipEff = macro.precipitation * (0.62 + 0.72 * l1.twi);
      const climateCarry =
        smoothstep(-3.0, 3.5, macro.tempC) *
        treeline *
        smoothstep(0.06, 0.36, precipEff) *
        smoothstep(0.05, 0.24, l1.soilDepth);
      const uplandSpawn = 0.88 * meadowOpen * climateCarry * spec.canopyCoverScale * (0.14 + 0.86 * gladeGate);
      const ripSpawn = ripProx * spec.riparianBoost * smoothstep(-3.0, 3.5, macro.tempC);
      if (spawnGate > clamp01(Math.max(uplandSpawn, ripSpawn))) continue;

      const env = {
        tempC: macro.tempC,
        precip: macro.precipitation,
        continentalness: macro.continentalness,
        insolation: l1.insolation,
        soilDepth: l1.soilDepth,
        moisture: clamp01(l1.twi * 0.7 + ripProx * 0.5 + macro.precipitation * 0.3),
        soilPh: macro.basePh,
        fertility: clamp01(l1.soilDepth * 0.55 + l1.twi * 0.35 + ripProx * 0.25),
        exposure: clamp01(l1.windExposure * 0.75 + macro.saltSpray * 0.4),
        slopeDeg: l1.slopeDeg,
        light: 0.9,
        height: l1.height,
        riverDist: l1.riverDist,
        saltSpray: macro.saltSpray,
        lithology: macro.lithology,
      };

      const allowPalmStem =
        macro.tempC >= 15 &&
        macro.precipitation >= 0.36 &&
        stand.provinceId !== "redRockSandstoneCanyon" &&
        stand.provinceId !== "mediterraneanLimestoneKarst";
      const inRedRock = stand.provinceId === "redRockSandstoneCanyon";

      let totalW = 0;
      const scored: Array<{ guild: TreeGuildSpec; w: number }> = [];
      for (const g of spec.trees) {
        if (g.role === "mantle") continue; // mantle shrubs belong to Tier-2 understory
        if (!allowPalmStem && g.speciesName.toLowerCase().includes("palm")) continue;
        if (inRedRock && g.role === "riparian" && l1.riverDist > 30) continue;
        let fit = evalEcologicalFitness(env, g.niche) * g.weight;
        if (g.role === "riparian") {
          fit *= ripProx > 0.1 ? 0.45 + 4.8 * ripProx : 0.04;
        } else if (g.speciesName === stand.dominantSpecies) {
          fit *= 3.8;
        } else if (g.speciesName === stand.coDominantSpecies) {
          fit *= 1.85;
        } else {
          fit *= 0.32;
        }
        if (fit > 1e-4) {
          scored.push({ guild: g, w: fit });
          totalW += fit;
        }
      }
      if (scored.length === 0 || totalW <= 1e-4) continue;

      let bestGuild: TreeGuildSpec | null = null;
      let roll = hash2f(gx + 13, gz - 7, seed + 8209) * totalW;
      for (const item of scored) {
        roll -= item.w;
        if (roll <= 0) {
          bestGuild = item.guild;
          break;
        }
      }
      if (!bestGuild) bestGuild = scored[0].guild;

      const sizeRand = hash2f(gx + 3, gz + 5, seed + 8263);
      const stature =
        (0.62 + 0.38 * stand.standAge) *
        (0.64 + 0.36 * smoothstep(0.1, 0.9, l1.soilDepth)) *
        (1 - 0.44 * smoothstep(0.55, 0.98, env.exposure)) *
        (0.86 + 0.30 * sizeRand);
      const h = Math.max(4.8, bestGuild.niche.maxHeightM * stature);
      const cr = Math.max(1.8, bestGuild.niche.crownRadiusM * (0.76 + 0.4 * stature));
      const trunkR = Math.max(0.1, Math.min(0.95, h * 0.022));

      stems.push({
        cellId: (((gx & 0x7fff) << 16) | (gz & 0xffff)) >>> 0,
        x: wx,
        z: wz,
        y: l1.height - 0.12,
        speciesName: bestGuild.speciesName,
        height: h,
        crownRadius: cr,
        crownBase: h * 0.3,
        trunkRadius: trunkR,
        yaw: hash2f(gx, gz, seed + 8317) * Math.PI * 2,
        stemSeed: hashU32(gx * 73856093 + gz * 19349663, seed + 8353) % 100000,
        shadeTolerance: bestGuild.niche.shadeTolerance,
        growthRate: bestGuild.niche.growthRate,
        role: bestGuild.role,
        conifer: bestGuild.conifer,
        windExposure: env.exposure,
        windDirX: macro.windDirX,
        windDirZ: macro.windDirZ,
        soilDepth: l1.soilDepth,
        moisture: env.moisture,
        fertility: env.fertility,
        soilPh: macro.basePh,
        autumnWeight: bestGuild.autumnWeight,
        alive: true,
        overtopShade: 0,
      });
    }
  }

  // 3-step deterministic symmetrical halo crown-competition thinning
  const binM = 12;
  const binNx = Math.ceil((evalX1 - evalX0) / binM) + 1;
  const bins: number[][] = Array.from({ length: binNx * binNx }, () => []);
  for (let i = 0; i < stems.length; i++) {
    const bx = Math.max(0, Math.min(binNx - 1, Math.floor((stems[i].x - evalX0) / binM)));
    const bz = Math.max(0, Math.min(binNx - 1, Math.floor((stems[i].z - evalZ0) / binM)));
    bins[bz * binNx + bx].push(i);
  }

  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < stems.length; i++) {
      const a = stems[i];
      if (!a.alive) continue;

      const bx = Math.max(0, Math.min(binNx - 1, Math.floor((a.x - evalX0) / binM)));
      const bz = Math.max(0, Math.min(binNx - 1, Math.floor((a.z - evalZ0) / binM)));
      let shadeAcc = 0;
      let crowdAcc = 0;

      for (let dz = -1; dz <= 1; dz++) {
        const nbz = bz + dz;
        if (nbz < 0 || nbz >= binNx) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nbx = bx + dx;
          if (nbx < 0 || nbx >= binNx) continue;
          const cellList = bins[nbz * binNx + nbx];
          for (let m = 0; m < cellList.length; m++) {
            const j = cellList[m];
            if (j === i) continue;
            const b = stems[j];
            if (!b.alive) continue;

            const d = Math.hypot(b.x - a.x, b.z - a.z);
            const minSep = Math.max(2.3, (a.crownRadius + b.crownRadius) * 0.43);
            if (d < minSep) {
              const aScore = a.height * (0.85 + 0.3 * a.growthRate);
              const bScore = b.height * (0.85 + 0.3 * b.growthRate);
              if (bScore > aScore || (Math.abs(bScore - aScore) < 1e-4 && b.cellId > a.cellId)) {
                a.alive = false;
                break;
              }
            }
            const overlap = a.crownRadius + b.crownRadius - d;
            if (overlap > 0) {
              crowdAcc += overlap / Math.max(1, a.crownRadius + b.crownRadius);
              if (b.height > a.height + 1.2) {
                shadeAcc += (overlap / Math.max(1, b.crownRadius * 2)) * clamp01((b.height - a.height) / 14);
              }
            }
          }
          if (!a.alive) break;
        }
        if (!a.alive) break;
      }

      if (!a.alive) continue;
      a.overtopShade = clamp01(shadeAcc);
      if (a.overtopShade > 0.42 + 0.56 * a.shadeTolerance && iter >= 1) {
        a.alive = false;
        continue;
      }
      if (iter === 2) {
        const closed = clamp01(crowdAcc * 0.45);
        a.height *= 1 + 0.08 * closed;
        a.crownBase = a.height * lerp(0.24, 0.50, closed);
        a.crownRadius *= lerp(1.16, 0.88, closed);
      }
    }
  }

  const haloStems: CandidateStem[] = [];
  const interiorStems: CandidateStem[] = [];
  for (const s of stems) {
    if (!s.alive) continue;
    haloStems.push(s);
    if (s.x >= x0 && s.x < x0 + LAYER3_TILE_M && s.z >= z0 && s.z < z0 + LAYER3_TILE_M) {
      interiorStems.push(s);
    }
  }
  const packed = packStemsToBuffers(interiorStems, loadedTreeNames);
  return {
    tx,
    tz,
    x0,
    z0,
    trees: packed.trees,
    treeCount: interiorStems.length,
    treeLeans: packed.treeLeans,
    treeTints: packed.treeTints,
    haloStems,
  };
}

/**
 * Deterministically solve Layer 3 (`128 m` interior + `32 m` halo) across 4 ecology passes:
 * strata-aligned cliffs/talus -> locked Tier-1 overstory skeleton -> Tier-2 understory saplings -> flora & crop.
 */
export function solveLayer3Tile(
  tx: number,
  tz: number,
  sampler: WorldEnvSampler,
  config: MacroWorldConfig,
  loadedTreeNames?: ReadonlySet<string>,
): SolvedLayer3Tile {
  const seed = (config.seed | 0) || 1337;
  const x0 = tx * LAYER3_TILE_M;
  const z0 = tz * LAYER3_TILE_M;
  const evalX0 = x0 - LAYER3_HALO_M;
  const evalZ0 = z0 - LAYER3_HALO_M;
  const evalX1 = x0 + LAYER3_TILE_M + LAYER3_HALO_M;
  const evalZ1 = z0 + LAYER3_TILE_M + LAYER3_HALO_M;

  const centerL1 = sampler.sampleLayer1(x0 + LAYER3_TILE_M * 0.5, z0 + LAYER3_TILE_M * 0.5);
  const centerMacro = sampler.sampleMacro(x0 + LAYER3_TILE_M * 0.5, z0 + LAYER3_TILE_M * 0.5);
  const domProv = dominantProvince({
    tempC: centerMacro.tempC,
    precip: centerMacro.precipitation,
    continentalness: centerMacro.continentalness,
    insolation: centerL1?.insolation ?? 0.5,
    saltSpray: centerMacro.saltSpray,
    lithology: centerMacro.lithology,
  });

  // -------------------------------------------------------------------------
  // Pass 1: Clustered Lithology-Locked Outcrops, Satellites & Downslope Talus
  // -------------------------------------------------------------------------
  const LITHOLOGY_ROCK_MAP: Record<string, readonly string[]> = {
    redSandstone: ["redSandstoneLedge", "screeTalus"],
    limestoneKarst: ["limestoneKarstLedge", "screeTalus"],
    glacialSlate: ["graniteErratic", "screeTalus"],
    granite: ["graniteErratic", "screeTalus"],
    basalt: ["basaltColumn", "screeTalus"],
    alluvialSand: ["riverCobbles", "screeTalus"],
  };
  const rockRaw: number[] = [];
  const placedRockCenters: Array<{ x: number; z: number; r: number }> = [];
  const outcropStep = 24;
  const rxMin = Math.floor(x0 / outcropStep);
  const rxMax = Math.floor((x0 + LAYER3_TILE_M) / outcropStep);
  const rzMin = Math.floor(z0 / outcropStep);
  const rzMax = Math.floor((z0 + LAYER3_TILE_M) / outcropStep);

  const pushValidRock = (
    rx: number,
    rz: number,
    spIdx: number,
    hScale: number,
    rScale: number,
    yaw: number,
    rSeed: number,
  ): boolean => {
    if (rx < x0 || rx >= x0 + LAYER3_TILE_M || rz < z0 || rz >= z0 + LAYER3_TILE_M) return false;
    const rl1 = sampler.sampleLayer1(rx, rz);
    if (!rl1 || rl1.height < -2.5) return false;
    if (rl1.soilDepth >= 0.24 && rl1.talusDepth <= 0.21 && rl1.slopeDeg <= 24.5 && rl1.riverDist >= 14.5) return false;
    const embeddedY = rl1.height - hScale * (0.22 + 0.25 * smoothstep(10, 42, rl1.slopeDeg));
    rockRaw.push(rx, embeddedY, rz, spIdx, hScale, rScale, yaw, rSeed);
    placedRockCenters.push({ x: rx, z: rz, r: rScale });
    return true;
  };

  for (let gz = rzMin; gz <= rzMax; gz++) {
    for (let gx = rxMin; gx <= rxMax; gx++) {
      const [jx, jz] = hash2Vec(gx, gz, seed + 7103);
      const wx = (gx + 0.14 + jx * 0.72) * outcropStep;
      const wz = (gz + 0.14 + jz * 0.72) * outcropStep;
      if (wx < x0 || wx >= x0 + LAYER3_TILE_M || wz < z0 || wz >= z0 + LAYER3_TILE_M) continue;

      const l1 = sampler.sampleLayer1(wx, wz);
      if (!l1 || l1.height < -2.5) continue;

      const isCobble = l1.riverDist < 12;
      const isTalus = l1.talusDepth > 0.25 && l1.slopeDeg > 16;
      const isCliffOutcrop = l1.soilDepth < 0.18 || l1.slopeDeg > 27;
      if (!isCobble && !isTalus && !isCliffOutcrop) continue;

      const prob = hash2f(gx, gz, seed + 7129);
      const gateProb = isCliffOutcrop ? 0.56 : isTalus ? 0.44 : 0.36;
      if (prob > gateProb) continue;

      // Lock boulder rock family strictly to parent macro lithology (no mismatched orange sandstone on pale karst)
      const macro = sampler.sampleMacro(wx, wz);
      const rPool = LITHOLOGY_ROCK_MAP[macro.lithology] ?? ["graniteErratic", "screeTalus"];
      let rockId: string = rPool[0] ?? "graniteErratic";
      if (isCobble) rockId = "riverCobbles";
      else if (isTalus && hash2f(gx + 5, gz - 3, seed + 7159) > 0.45) rockId = "screeTalus";

      const spIdx = ROCK_INDEX_BY_ID.get(rockId) ?? 0;
      const hScale = isCliffOutcrop
        ? 1.55 + 2.35 * hash2f(gx, gz + 11, seed + 7177)
        : 0.55 + 0.95 * hash2f(gx, gz + 11, seed + 7177);
      const rScale = hScale * (1.2 + 0.65 * hash2f(gx + 9, gz, seed + 7193));
      const baseYaw = macro.strikeRad + (hash2f(gx, gz, seed + 7211) - 0.5) * 0.48;
      const rSeed = Math.floor(hash2f(gx + 1, gz + 2, seed + 7229) * 10000);

      pushValidRock(wx, wz, spIdx, hScale, rScale, baseYaw, rSeed);

      // Spawn 2-5 satellite boulders/talus along bedrock strike & downslope fan around each outcrop parent
      const satCount = 2 + Math.floor(hash2f(gx + 17, gz - 11, seed + 7243) * 4);
      const sxDir = Math.cos(macro.strikeRad);
      const szDir = Math.sin(macro.strikeRad);
      const dnLen = Math.hypot(-l1.normalX, -l1.normalZ) || 1;
      const dnX = -l1.normalX / dnLen;
      const dnZ = -l1.normalZ / dnLen;

      for (let sIdx = 0; sIdx < satCount; sIdx++) {
        const u1 = hash2f(gx * 7 + sIdx, gz * 5 - sIdx, seed + 7261);
        const u2 = hash2f(gx * 11 - sIdx, gz * 3 + sIdx, seed + 7283);
        const alongStrike = (u1 - 0.5) * (5.0 + rScale * 2.4);
        const downSlope = (0.15 + u2 * 0.95) * (3.2 + rScale * 1.6);
        const rx = wx + sxDir * alongStrike + dnX * downSlope;
        const rz = wz + szDir * alongStrike + dnZ * downSlope;
        const satId = isCobble ? "riverCobbles" : u2 > 0.52 ? "screeTalus" : rockId;
        const satSpIdx = ROCK_INDEX_BY_ID.get(satId) ?? spIdx;
        const satH = hScale * (0.34 + 0.44 * u1);
        const satR = satH * (1.1 + 0.5 * u2);
        const satYaw = baseYaw + (u1 - 0.5) * 0.9;
        pushValidRock(rx, rz, satSpIdx, satH, satR, satYaw, rSeed + sIdx * 97 + 19);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Pass 2: Locked Tier-1 Overstory Skeleton + Tier-2 Understory/Saplings
  // -------------------------------------------------------------------------
  const overstory = solveOverstorySkeletonTile(tx, tz, sampler, config, loadedTreeNames);
  const lockedHaloStems = overstory.haloStems;
  const understoryStep = 10.4;
  const gxMin = Math.floor(evalX0 / understoryStep);
  const gxMax = Math.floor(evalX1 / understoryStep);
  const gzMin = Math.floor(evalZ0 / understoryStep);
  const gzMax = Math.floor(evalZ1 / understoryStep);

  const understoryStems: CandidateStem[] = [];

  for (let gz = gzMin; gz <= gzMax; gz++) {
    for (let gx = gxMin; gx <= gxMax; gx++) {
      const [jx, jz] = hash2Vec(gx, gz, seed + 8609);
      const wx = (gx + 0.14 + jx * 0.72) * understoryStep;
      const wz = (gz + 0.14 + jz * 0.72) * understoryStep;
      if (wx < evalX0 || wx >= evalX1 || wz < evalZ0 || wz >= evalZ1) continue;

      const l1 = sampler.sampleLayer1(wx, wz);
      if (!l1 || l1.height <= 0.35) continue;
      if (l1.riverDist < 7.2) continue;
      if (l1.waterY > LAYER1_NO_WATER_Y + 100 && l1.height <= l1.waterY + 0.42) continue;
      if (l1.slopeDeg > 47 || l1.soilDepth < 0.06) continue;

      const macro = sampler.sampleMacro(wx, wz);
      const stand = evaluateStandAt(wx, wz, l1, macro, config);
      const spec = PROVINCES[stand.provinceId];

      const ripProx = 1 - smoothstep(7.0, 28, l1.riverDist);
      const gladeWave = 0.5 + 0.5 * fbm2(wx * 0.014 + 3.7, wz * 0.014 - 2.9, seed + 8117, 2);
      const gladeGate =
        (stand.provinceId === "temperateBroadleafValley" || stand.provinceId === "pacificCathedralGorge") &&
        l1.riverDist > 26
          ? smoothstep(0.24, 0.40, gladeWave)
          : 1.0;
      const meadowOpen = stand.disturbance === "windthrow" ? 0.55 : stand.disturbance === "screeChute" ? 0.28 : 1.0;
      const spawnGate = hash2f(gx, gz, seed + 8647);
      const treeline = stand.provinceId === "montaneLarchAlpine" ? 1 - smoothstep(146, 192, l1.height) : 1;
      const precipEff = macro.precipitation * (0.62 + 0.72 * l1.twi);
      const climateCarry =
        smoothstep(-3.0, 3.5, macro.tempC) *
        treeline *
        smoothstep(0.06, 0.36, precipEff) *
        smoothstep(0.05, 0.24, l1.soilDepth);
      const uplandSpawn = 0.62 * meadowOpen * climateCarry * spec.canopyCoverScale * (0.14 + 0.86 * gladeGate);
      const ripSpawn = ripProx * spec.riparianBoost * 0.72 * smoothstep(-3.0, 3.5, macro.tempC);
      if (spawnGate > clamp01(Math.max(uplandSpawn, ripSpawn))) continue;

      const env = {
        tempC: macro.tempC,
        precip: macro.precipitation,
        continentalness: macro.continentalness,
        insolation: l1.insolation,
        soilDepth: l1.soilDepth,
        moisture: clamp01(l1.twi * 0.7 + ripProx * 0.5 + macro.precipitation * 0.3),
        soilPh: macro.basePh,
        fertility: clamp01(l1.soilDepth * 0.55 + l1.twi * 0.35 + ripProx * 0.25),
        exposure: clamp01(l1.windExposure * 0.75 + macro.saltSpray * 0.4),
        slopeDeg: l1.slopeDeg,
        light: 0.78,
        height: l1.height,
        riverDist: l1.riverDist,
        saltSpray: macro.saltSpray,
        lithology: macro.lithology,
      };

      const allowPalmStem =
        macro.tempC >= 15 &&
        macro.precipitation >= 0.36 &&
        stand.provinceId !== "redRockSandstoneCanyon" &&
        stand.provinceId !== "mediterraneanLimestoneKarst";
      const inRedRock = stand.provinceId === "redRockSandstoneCanyon";

      let bestGuild: TreeGuildSpec | null = null;
      let totalW = 0;
      const scored: Array<{ guild: TreeGuildSpec; w: number }> = [];
      for (const g of spec.trees) {
        if (!allowPalmStem && g.speciesName.toLowerCase().includes("palm")) continue;
        if (inRedRock && g.role === "riparian" && l1.riverDist > 30) continue;
        let fit = evalEcologicalFitness(env, g.niche) * g.weight;
        if (g.role === "mantle") {
          const edgeBonus = smoothstep(0.22, 0.85, l1.windExposure) + (stand.disturbance !== "none" ? 0.75 : 0);
          fit *= 0.85 + 1.45 * edgeBonus;
        } else if (g.role === "riparian") {
          fit *= ripProx > 0.1 ? 0.35 + 3.2 * ripProx : 0.04;
        } else if (g.speciesName === stand.coDominantSpecies) {
          fit *= 1.65;
        } else if (g.speciesName === stand.dominantSpecies) {
          fit *= 1.25;
        } else {
          fit *= 0.45;
        }
        if (fit > 1e-4) {
          scored.push({ guild: g, w: fit });
          totalW += fit;
        }
      }
      if (scored.length === 0 || totalW <= 1e-4) continue;

      let roll = hash2f(gx + 13, gz - 7, seed + 8699) * totalW;
      for (const item of scored) {
        roll -= item.w;
        if (roll <= 0) {
          bestGuild = item.guild;
          break;
        }
      }
      if (!bestGuild) bestGuild = scored[0].guild;

      // Understory / sapling / mantle stature capped at <= 12.5 m so Tier-1 overstory dominates the horizon.
      const sizeRand = hash2f(gx + 3, gz + 5, seed + 8731);
      const rawH =
        bestGuild.role === "mantle"
          ? bestGuild.niche.maxHeightM * (0.62 + 0.45 * sizeRand)
          : Math.min(12.5, bestGuild.niche.maxHeightM * (0.30 + 0.28 * sizeRand));
      const h = Math.max(2.1, Math.min(12.5, rawH));
      const cr = Math.max(1.2, bestGuild.niche.crownRadiusM * (0.48 + 0.34 * (h / Math.max(6, bestGuild.niche.maxHeightM))));
      const trunkR = Math.max(0.08, Math.min(0.45, h * 0.022));

      understoryStems.push({
        cellId: ((((gx & 0x7fff) << 16) | (gz & 0xffff)) | 0x40000000) >>> 0,
        x: wx,
        z: wz,
        y: l1.height - 0.12,
        speciesName: bestGuild.speciesName,
        height: h,
        crownRadius: cr,
        crownBase: h * (bestGuild.role === "mantle" ? 0.16 : 0.28),
        trunkRadius: trunkR,
        yaw: hash2f(gx, gz, seed + 8783) * Math.PI * 2,
        stemSeed: hashU32(gx * 73856093 + gz * 19349663, seed + 8819) % 100000,
        shadeTolerance: bestGuild.niche.shadeTolerance,
        growthRate: bestGuild.niche.growthRate,
        role: bestGuild.role,
        conifer: bestGuild.conifer,
        windExposure: env.exposure,
        windDirX: macro.windDirX,
        windDirZ: macro.windDirZ,
        soilDepth: l1.soilDepth,
        moisture: env.moisture,
        fertility: env.fertility,
        soilPh: macro.basePh,
        autumnWeight: bestGuild.autumnWeight,
        alive: true,
        overtopShade: 0,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Pass 3: Symmetrical Tier-2 Thinning Against Locked Tier-1 Overstory Halo
  // -------------------------------------------------------------------------
  const binM = 12;
  const binNx = Math.ceil((evalX1 - evalX0) / binM) + 1;
  const lockedBins: number[][] = Array.from({ length: binNx * binNx }, () => []);
  for (let i = 0; i < lockedHaloStems.length; i++) {
    const bx = Math.max(0, Math.min(binNx - 1, Math.floor((lockedHaloStems[i].x - evalX0) / binM)));
    const bz = Math.max(0, Math.min(binNx - 1, Math.floor((lockedHaloStems[i].z - evalZ0) / binM)));
    lockedBins[bz * binNx + bx].push(i);
  }
  const underBins: number[][] = Array.from({ length: binNx * binNx }, () => []);
  for (let i = 0; i < understoryStems.length; i++) {
    const bx = Math.max(0, Math.min(binNx - 1, Math.floor((understoryStems[i].x - evalX0) / binM)));
    const bz = Math.max(0, Math.min(binNx - 1, Math.floor((understoryStems[i].z - evalZ0) / binM)));
    underBins[bz * binNx + bx].push(i);
  }

  for (let i = 0; i < understoryStems.length; i++) {
    const a = understoryStems[i];
    if (!a.alive) continue;
    const bx = Math.max(0, Math.min(binNx - 1, Math.floor((a.x - evalX0) / binM)));
    const bz = Math.max(0, Math.min(binNx - 1, Math.floor((a.z - evalZ0) / binM)));
    let shadeAcc = 0;

    for (let dz = -1; dz <= 1 && a.alive; dz++) {
      const nbz = bz + dz;
      if (nbz < 0 || nbz >= binNx) continue;
      for (let dx = -1; dx <= 1 && a.alive; dx++) {
        const nbx = bx + dx;
        if (nbx < 0 || nbx >= binNx) continue;
        // Tier-1 overstory always wins on overlap against Tier-2 understory.
        const oList = lockedBins[nbz * binNx + nbx];
        for (let m = 0; m < oList.length; m++) {
          const b = lockedHaloStems[oList[m]];
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < Math.max(2.25, (a.crownRadius + b.crownRadius) * 0.42)) {
            a.alive = false;
            break;
          }
          const overlap = a.crownRadius + b.crownRadius - d;
          if (overlap > 0 && b.height > a.height + 1.2) {
            shadeAcc += (overlap / Math.max(1, b.crownRadius * 2)) * clamp01((b.height - a.height) / 14);
          }
        }
        if (!a.alive) break;
        const uList = underBins[nbz * binNx + nbx];
        for (let m = 0; m < uList.length; m++) {
          const j = uList[m];
          if (j === i) continue;
          const b = understoryStems[j];
          if (!b.alive) continue;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < Math.max(2.25, (a.crownRadius + b.crownRadius) * 0.42)) {
            const aScore = a.height * (0.85 + 0.3 * a.growthRate);
            const bScore = b.height * (0.85 + 0.3 * b.growthRate);
            if (bScore > aScore || (Math.abs(bScore - aScore) < 1e-4 && b.cellId > a.cellId)) {
              a.alive = false;
              break;
            }
          }
        }
      }
    }
    if (!a.alive) continue;
    a.overtopShade = clamp01(shadeAcc);
    if (a.role !== "mantle" && a.overtopShade > 0.45 + 0.52 * a.shadeTolerance) {
      a.alive = false;
    }
  }

  // -------------------------------------------------------------------------
  // Pass 4: Merge Locked Overstory (`0 .. overstoryCount - 1`) + Understory
  // -------------------------------------------------------------------------
  const interiorUnderstory: CandidateStem[] = [];
  const haloTreesForCanopy: SolvedLayer3Tile["haloTreesForCanopy"][number][] = [];

  for (const s of lockedHaloStems) {
    haloTreesForCanopy.push({
      x: s.x,
      z: s.z,
      height: s.height,
      crownRadius: s.crownRadius,
      crownBase: s.crownBase,
      conifer: s.conifer,
    });
  }
  for (const s of understoryStems) {
    if (!s.alive) continue;
    haloTreesForCanopy.push({
      x: s.x,
      z: s.z,
      height: s.height,
      crownRadius: s.crownRadius,
      crownBase: s.crownBase,
      conifer: s.conifer,
    });
    if (s.x >= x0 && s.x < x0 + LAYER3_TILE_M && s.z >= z0 && s.z < z0 + LAYER3_TILE_M) {
      interiorUnderstory.push(s);
    }
  }

  const overstoryCount = overstory.treeCount;
  const interiorOverstory = overstory.haloStems.filter(
    (s) => s.x >= x0 && s.x < x0 + LAYER3_TILE_M && s.z >= z0 && s.z < z0 + LAYER3_TILE_M,
  );
  const interiorStems = [...interiorOverstory, ...interiorUnderstory];
  const underPacked = packStemsToBuffers(interiorUnderstory, loadedTreeNames);
  const treeCount = overstoryCount + interiorUnderstory.length;
  const trees = new Float32Array(treeCount * TREE_STRIDE);
  trees.set(overstory.trees, 0);
  trees.set(underPacked.trees, overstoryCount * TREE_STRIDE);
  const treeLeans = new Float32Array(treeCount * 2);
  treeLeans.set(overstory.treeLeans, 0);
  treeLeans.set(underPacked.treeLeans, overstoryCount * 2);
  const treeTints = new Float32Array(treeCount * 3);
  treeTints.set(overstory.treeTints, 0);
  treeTints.set(underPacked.treeTints, overstoryCount * 3);

  // Clonal undergrowth carpets + riparian sedges/ferns inside 128 m interior
  const floraRaw: number[] = [];
  const floraStep = 4.6;
  const fxMin = Math.floor(x0 / floraStep);
  const fxMax = Math.floor((x0 + LAYER3_TILE_M) / floraStep);
  const fzMin = Math.floor(z0 / floraStep);
  const fzMax = Math.floor((z0 + LAYER3_TILE_M) / floraStep);

  for (let gz = fzMin; gz <= fzMax; gz++) {
    for (let gx = fxMin; gx <= fxMax; gx++) {
      const [jx, jz] = hash2Vec(gx, gz, seed + 9103);
      const wx = (gx + 0.1 + jx * 0.8) * floraStep;
      const wz = (gz + 0.1 + jz * 0.8) * floraStep;
      if (wx < x0 || wx >= x0 + LAYER3_TILE_M || wz < z0 || wz >= z0 + LAYER3_TILE_M) continue;

      const l1 = sampler.sampleLayer1(wx, wz);
      if (!l1 || l1.height < 0.25 || l1.slopeDeg > 42) continue;

      const macro = sampler.sampleMacro(wx, wz);
      const prov = dominantProvince({
        tempC: macro.tempC,
        precip: macro.precipitation,
        continentalness: macro.continentalness,
        insolation: l1.insolation,
        saltSpray: macro.saltSpray,
        lithology: macro.lithology,
      });
      const fPool = PROVINCES[prov.id].flora;
      if (fPool.length === 0) continue;

      // Approximate local tree shelter & nearby outcrop rock shelter at this undergrowth sample
      let localShelter = 0;
      for (let i = 0; i < haloTreesForCanopy.length; i++) {
        const t = haloTreesForCanopy[i];
        const d = Math.hypot(t.x - wx, t.z - wz);
        if (d < t.crownRadius * 1.2) {
          localShelter += 1 - d / Math.max(1, t.crownRadius * 1.2);
        }
      }
      localShelter = clamp01(localShelter * 0.72);

      let rockProx = 0;
      for (let i = 0; i < placedRockCenters.length; i++) {
        const rc = placedRockCenters[i];
        const d = Math.hypot(rc.x - wx, rc.z - wz);
        const reach = rc.r * 2.8 + 4.5;
        if (d < reach) rockProx = Math.max(rockProx, 1 - d / reach);
      }

      // Filter eligible flora guilds by shelter, soil depth, and clustered rock/wash nurse habitats
      let wSum = 0;
      const candidates: Array<{ g: (typeof fPool)[number]; w: number }> = [];
      const openScrubProv =
        prov.id === "mediterraneanLimestoneKarst" ||
        prov.id === "redRockSandstoneCanyon" ||
        prov.id === "montaneLarchAlpine";
      const nearNurseHabitat = rockProx > 0.18 || (l1.riverDist >= 6.5 && l1.riverDist <= 22);
      const inSunlitGlade = localShelter < 0.42 && macro.precipitation > 0.42;
      const minPatch = openScrubProv ? (nearNurseHabitat ? 0.14 : 0.50) : inSunlitGlade ? 0.28 : 0.42;
      for (const g of fPool) {
        if (g.minShelter !== undefined && localShelter < g.minShelter * 0.75) continue;
        if (g.maxShelter !== undefined && localShelter > g.maxShelter + 0.18) continue;
        if (g.minSoilDepth !== undefined && l1.soilDepth < g.minSoilDepth) continue;
        if (g.maxSoilDepth !== undefined && l1.soilDepth > g.maxSoilDepth) continue;
        if (g.riparian && l1.riverDist > 22 && l1.twi < 0.58) continue;

        let w = g.weight;
        if (g.clonal) {
          const patch = 0.5 + 0.5 * fbm2(wx * 0.055 + 1.3, wz * 0.055 - 2.1, seed + 9209, 2);
          if (patch < minPatch) continue;
          w *= smoothstep(minPatch - 0.04, 0.8, patch) * (nearNurseHabitat ? 2.0 : inSunlitGlade ? 1.75 : 1.4);
        } else if (openScrubProv && !nearNurseHabitat && hash2f(gx + 3, gz - 7, seed + 9241) > 0.25) {
          continue;
        }
        if (g.riparian && ((l1.riverDist >= 6.5 && l1.riverDist <= 22) || l1.twi > 0.64)) w *= 3.4;
        if (rockProx > 0.18 && !g.riparian) w *= 1.45;
        candidates.push({ g, w });
        wSum += w;
      }
      if (candidates.length === 0 || wSum <= 1e-4) continue;
      if (hash2f(gx, gz, seed + 9277) > (openScrubProv ? 0.84 : inSunlitGlade ? 0.80 : 0.68)) continue;

      let roll = hash2f(gx + 5, gz + 9, seed + 9311) * wSum;
      let chosen = candidates[0].g;
      for (const c of candidates) {
        roll -= c.w;
        if (roll <= 0) {
          chosen = c.g;
          break;
        }
      }

      const spIdx = FLORA_INDEX_BY_ID.get(chosen.speciesId);
      if (spIdx === undefined) continue;
      const scrubBoost = openScrubProv && localShelter < 0.25 ? 1.35 : 1.0;
      const h = (0.35 + 0.55 * hash2f(gx + 2, gz + 4, seed + 9343)) * scrubBoost;
      const rad = (0.42 + 0.65 * hash2f(gx + 8, gz + 1, seed + 9371)) * scrubBoost;
      const yaw = hash2f(gx, gz, seed + 9397) * Math.PI * 2;
      const fSeed = Math.floor(hash2f(gx + 11, gz + 7, seed + 9421) * 10000);

      floraRaw.push(wx, l1.height - 0.03, wz, spIdx, h, rad, yaw, fSeed);
    }
  }

  // Real `epiphytes.ts` (`webgpu-flora`) pass: trunk-shelf fungi, conifer bough lichen,
  // log-crest ferns/sorrel (`evalDeadwoodSurface`), and rock-crest ferns (`createRockCollider`).
  const maxTileEpiphytes = 96;
  let addedEpi = 0;
  const rockArr = Float32Array.from(rockRaw);
  const tinderIdx = FLORA_INDEX_BY_ID.get("tinderConk");
  const turkeyIdx = FLORA_INDEX_BY_ID.get("turkeyTail");
  const lichenIdx = FLORA_INDEX_BY_ID.get("beardLichen");
  const swordFernIdx = FLORA_INDEX_BY_ID.get("swordFern");
  const sorrelIdx = FLORA_INDEX_BY_ID.get("woodSorrel");
  const nurseLogIdx = FLORA_INDEX_BY_ID.get("nurseLog");
  const spSwordFern = swordFernIdx !== undefined ? ALL_FLORA_SPECIES[swordFernIdx] : undefined;
  const spSorrel = sorrelIdx !== undefined ? ALL_FLORA_SPECIES[sorrelIdx] : undefined;
  const spTinder = tinderIdx !== undefined ? ALL_FLORA_SPECIES[tinderIdx] : undefined;
  const spTurkey = turkeyIdx !== undefined ? ALL_FLORA_SPECIES[turkeyIdx] : undefined;
  const spLichen = lichenIdx !== undefined ? ALL_FLORA_SPECIES[lichenIdx] : undefined;

  // 1. Trunk shelf fungi & bough-curtain beard lichen on mature moist trees
  for (let i = 0; i < treeCount && addedEpi < maxTileEpiphytes; i++) {
    const s = interiorStems[i];
    if (s.height < 6.0 || s.trunkRadius < 0.16) continue;
    const txW = trees[i * TREE_STRIDE];
    const tyW = trees[i * TREE_STRIDE + 1];
    const tzW = trees[i * TREE_STRIDE + 2];
    const crownB = trees[i * TREE_STRIDE + 6];
    const leanX = treeLeans[i * 2] || 0;
    const leanZ = treeLeans[i * 2 + 1] || 0;
    const evalLeanBend = (yRel: number): number => {
      const b = Math.max(0.05, crownB);
      if (yRel <= 0) return yRel;
      if (yRel < b) return yRel - (yRel * yRel * (1 - 0.32) * 0.5) / b;
      return b * (1 - 0.32) * 0.5 + yRel * 0.32;
    };

    if ((s.overtopShade > 0.15 || s.moisture > 0.42) && s.trunkRadius >= 0.22) {
      const hR = hash2f(Math.round(txW * 3), Math.round(tzW * 7), seed + 9511);
      if (hR < 0.38) {
        const shelfIdx = s.conifer ? tinderIdx : turkeyIdx;
        const shelfSp = s.conifer ? spTinder : spTurkey;
        if (shelfIdx !== undefined && shelfSp) {
          const az = hash2f(Math.round(txW * 5), Math.round(tzW * 11), seed + 9533) * Math.PI * 2;
          const dx = Math.cos(az);
          const dz = Math.sin(az);
          const relH = 0.5 + hash2f(Math.round(tzW * 3), Math.round(txW * 9), seed + 9547) * Math.min(2.2, Math.max(0.6, crownB - 0.5));
          const lb = evalLeanBend(relH);
          const rOff = s.trunkRadius * 0.90;
          const sc = 0.85 + hR * 0.55;
          floraRaw.push(
            txW + leanX * lb + dx * rOff,
            tyW + relH,
            tzW + leanZ * lb + dz * rOff,
            shelfIdx,
            shelfSp.height * sc,
            shelfSp.radius * sc,
            Math.atan2(-dx, dz),
            Math.floor(hR * 900000),
          );
          addedEpi++;
        }
      }
    }

    if (s.conifer && s.moisture >= 0.44 && s.height >= 12 && spLichen && lichenIdx !== undefined && addedEpi < maxTileEpiphytes) {
      const hL = hash2f(Math.round(txW * 11), Math.round(tzW * 13), seed + 9587);
      if (hL < 0.44) {
        const copies = hL < 0.18 ? 2 : 1;
        for (let k = 0; k < copies && addedEpi < maxTileEpiphytes; k++) {
          const az = hash2f(Math.round(txW) + k * 37, Math.round(tzW) + k * 53, seed + 9601) * Math.PI * 2;
          const dx = Math.cos(az);
          const dz = Math.sin(az);
          const relH = crownB + 0.15 + hash2f(k + 3, Math.round(txW + tzW), seed + 9619) * Math.max(0.5, (s.height - crownB) * 0.28);
          const lb = evalLeanBend(relH);
          const rOff = s.crownRadius * (0.28 + 0.34 * hL);
          const sc = 0.82 + hash2f(k, Math.round(tzW), seed + 9631) * 0.42;
          floraRaw.push(
            txW + leanX * lb + dx * rOff,
            tyW + relH,
            tzW + leanZ * lb + dz * rOff,
            lichenIdx,
            spLichen.height * sc,
            spLichen.radius * sc,
            Math.atan2(-dx, dz),
            Math.floor((hL + k * 0.17) * 800000) % 1000000,
          );
          addedEpi++;
        }
      }
    }
  }

  // 2. Log-crest ferns & sorrel via `evalDeadwoodSurface`
  if (nurseLogIdx !== undefined && (spSwordFern || spSorrel) && addedEpi < maxTileEpiphytes) {
    const baseFloraCount = floraRaw.length / FLORA_STRIDE;
    for (let f = 0; f < baseFloraCount && addedEpi < maxTileEpiphytes; f++) {
      const fo = f * FLORA_STRIDE;
      if (Math.round(floraRaw[fo + 3]) !== nurseLogIdx) continue;
      const lx = floraRaw[fo];
      const ly = floraRaw[fo + 1];
      const lz = floraRaw[fo + 2];
      const lh = floraRaw[fo + 4];
      const lrad = floraRaw[fo + 5];
      const lyaw = floraRaw[fo + 6];
      const l1 = sampler.sampleLayer1(lx, lz);
      const tNrm: [number, number, number] = l1 ? [l1.normalX, l1.normalY, l1.normalZ] : [0, 1, 0];
      const copies = 2;
      for (let k = 0; k < copies && addedEpi < maxTileEpiphytes; k++) {
        const u = 0.18 + hash2f(Math.round(lx) + k * 41, Math.round(lz), seed + 9719) * 0.64;
        const radOff = (hash2f(Math.round(lz) + k * 43, Math.round(lx), seed + 9733) * 2 - 1) * 0.24;
        const surf = evalDeadwoodSurface(lx, ly, lz, lh, lrad, lyaw, tNrm, u, radOff);
        const useFern = k === 0 && spSwordFern && swordFernIdx !== undefined;
        const sp = useFern ? spSwordFern! : (spSorrel ?? spSwordFern);
        const sIdx = useFern ? swordFernIdx! : (sorrelIdx ?? swordFernIdx);
        if (!sp || sIdx === undefined) continue;
        const sc = useFern ? 0.42 + u * 0.24 : 0.72 + u * 0.30;
        floraRaw.push(
          surf.pos[0],
          surf.pos[1] - 0.01,
          surf.pos[2],
          sIdx,
          sp.height * sc,
          sp.radius * sc,
          u * Math.PI * 2,
          Math.floor((u + k * 0.23) * 700000),
        );
        addedEpi++;
      }
    }
  }

  // 3. Rock-crest ferns on moist mossy woodland/granite boulders via `createRockCollider`
  if (spSwordFern && swordFernIdx !== undefined && addedEpi < maxTileEpiphytes) {
    const rCount = rockArr.length / ROCK_STRIDE;
    const mossyIdx = ROCK_INDEX_BY_ID.get("mossyWoodlandBoulder");
    const graniteIdx = ROCK_INDEX_BY_ID.get("graniteErratic");
    const humidRocks: number[] = [];
    for (let r = 0; r < rCount && humidRocks.length / ROCK_STRIDE < 16; r++) {
      const ro = r * ROCK_STRIDE;
      const rSp = Math.round(rockArr[ro + 3]);
      if (rSp !== mossyIdx && rSp !== graniteIdx) continue;
      if (rockArr[ro + 4] < 0.35 || rockArr[ro + 5] < 0.45) continue;
      const rx = rockArr[ro];
      const rz = rockArr[ro + 2];
      const mac = sampler.sampleMacro(rx, rz);
      if (mac.precipitation < 0.42) continue;
      for (let j = 0; j < ROCK_STRIDE; j++) humidRocks.push(rockArr[ro + j]);
    }
    if (humidRocks.length >= ROCK_STRIDE) {
      const collider = createRockCollider({
        instances: Float32Array.from(humidRocks),
        species: ALL_ROCK_SPECIES,
        includeArchetypes: ["cliff", "erratic"],
      });
      if (collider) {
        const hCount = humidRocks.length / ROCK_STRIDE;
        for (let r = 0; r < hCount && addedEpi < maxTileEpiphytes; r++) {
          const ro = r * ROCK_STRIDE;
          const rx = humidRocks[ro];
          const rz = humidRocks[ro + 2];
          const rR = humidRocks[ro + 5];
          const rSeed = humidRocks[ro + 7];
          const p = hash2f(Math.round(rx * 5), Math.round(rz * 11), seed + 9811);
          if (p > 0.62) continue;
          const ang = p * Math.PI * 2;
          const dist = (0.14 + 0.40 * hash2f(Math.round(rz), Math.round(rx) + rSeed, seed + 9829)) * rR;
          const qx = rx + Math.cos(ang) * dist;
          const qz = rz + Math.sin(ang) * dist;
          const hit = collider.heightAt(qx, qz);
          if (!hit || hit.normal[1] < 0.58) continue;
          const gy = sampler.sampleLayer1(qx, qz)?.height ?? -999;
          if (hit.y <= gy + 0.08) continue;
          const sc = 0.45 + p * 0.28;
          floraRaw.push(
            qx,
            hit.y - 0.012,
            qz,
            swordFernIdx,
            spSwordFern.height * sc,
            spSwordFern.radius * sc,
            ang,
            Math.floor(p * 950000),
          );
          addedEpi++;
        }
      }
    }
  }

  return {
    tx,
    tz,
    x0,
    z0,
    sizeM: LAYER3_TILE_M,
    provinceId: domProv.id,
    rocks: rockArr,
    rockCount: rockArr.length / ROCK_STRIDE,
    trees,
    treeCount,
    overstoryCount,
    treeLeans,
    treeTints,
    flora: Float32Array.from(floraRaw),
    floraCount: floraRaw.length / FLORA_STRIDE,
    haloTreesForCanopy,
  };
}
