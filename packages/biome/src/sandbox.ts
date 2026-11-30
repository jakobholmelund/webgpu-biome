// Living 3D Forest & Garden Sandbox (`Phase 6`).
// Pure TypeScript + `webgpu-trees` math so both browser WebGPU (`src/engine.ts`)
// and Node headless MCP/tests (`mcp/studio.ts`, `node --test`) share one engine.

import {
  ALL_SPECIES,
  TREE_STRIDE,
  type TreeGenome,
  type TreeSpecies,
  checkSpecies,
  cloneSpecies,
  crossoverGenomes,
  decodeDna,
  encodeDna,
  genomeToSpecies,
  lifeStageSizes,
  mutateGenome,
  speciesToGenome,
} from "webgpu-trees";
import { type MycorrhizaBoost, bakeCanopyCpu, sampleCanopyCpu } from "./canopy.ts";
import { BARE_GROUND, type EcotoneRules, type SolvedBiome, computeTreeEdaphicTints, nicheScore } from "./ecotone.ts";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "./flora/index.ts";
import { ALL_ROCK_SPECIES, ROCK_STRIDE } from "./rocks/index.ts";
import { type SubstrateGrid, deriveLitterSoil, sampleSubstrateCpu } from "./substrate.ts";

export type PlantStage = "sapling" | "young" | "mid" | "mature";

export interface SandboxTreeRecord {
  x: number;
  y: number;
  z: number;
  speciesIndex: number;
  height: number;
  crownRadius: number;
  crownBase: number;
  trunkRadius: number;
  yaw: number;
  seed: number;
  ageYears: number;
  coppiced: boolean;
  dna: string;
  generation: number;
}

export interface MycorrhizaPatch {
  x: number;
  z: number;
  radius: number;
  strength: number;
}

export interface SandboxActionResult {
  ok: boolean;
  action: string;
  year: number;
  note: string;
  changedTrees: boolean;
  changedFlora: boolean;
  treeCount: number;
  floraCount: number;
  meanShelter: number;
  maxGeneration: number;
  wildHybridCount: number;
  localShelter?: number;
}

export interface CreateBiomeSandboxOptions {
  baseSubstrate: SubstrateGrid;
  rules: EcotoneRules;
  initialSolved: SolvedBiome;
  treeSpecies?: readonly TreeSpecies[];
  foliageRetention?: number;
  mapCell?: number;
  canopyCell?: number;
  seed?: number;
  onChange?: (res: SandboxActionResult, solved: SolvedBiome) => void;
}

export interface PlantTreeOptions {
  x: number;
  z: number;
  species?: string | number;
  customSpecies?: TreeSpecies;
  dna?: string;
  cultivarName?: string;
  stage?: PlantStage;
  yaw?: number;
  seed?: number;
}

export interface PlantFloraOptions {
  x: number;
  z: number;
  speciesId: string;
  count?: number;
  colonyRadius?: number;
  seed?: number;
}

export interface InoculateMycorrhizaOptions {
  x: number;
  z: number;
  radius?: number;
  strength?: number;
  seed?: number;
}

export interface TreeEditTargetOptions {
  x: number;
  z: number;
  radius?: number;
}

export interface ManualFloraSnapshot {
  x: number;
  y: number;
  z: number;
  speciesIndex: number;
  height: number;
  radius: number;
  yaw: number;
  seed: number;
  birthYear: number;
  suppressesTurf: boolean;
  isDeadwood: boolean;
}

export interface SandboxTreeInspection {
  index: number;
  record: SandboxTreeRecord;
  species: TreeSpecies;
  fitness: number;
  site: { shelter: number; moisture: number; soilPh: number; exposure: number };
}

export interface BiomeSandboxSnapshot {
  version: 1;
  recipeId?: string;
  year: number;
  actionSeq: number;
  seed: number;
  foliageRetention: number;
  cultivars: Array<{ index: number; species: TreeSpecies }>;
  trees: SandboxTreeRecord[];
  manualFlora: ManualFloraSnapshot[];
  mycoPatches: MycorrhizaPatch[];
}

export interface BiomeSandbox {
  readonly year: number;
  readonly species: readonly TreeSpecies[];
  readonly solved: SolvedBiome;
  readonly maxGeneration: number;
  readonly wildHybridCount: number;
  setFoliageRetention(retention: number): void;
  setOnChange(handler?: (res: SandboxActionResult, solved: SolvedBiome) => void): void;
  registerCultivar(species: TreeSpecies): number;
  plantTree(opts: PlantTreeOptions): SandboxActionResult;
  plantFlora(opts: PlantFloraOptions): SandboxActionResult;
  inoculateMycorrhiza(opts: InoculateMycorrhizaOptions): SandboxActionResult;
  coppiceTree(opts: TreeEditTargetOptions): SandboxActionResult;
  fellTree(opts: TreeEditTargetOptions): SandboxActionResult;
  inspectTree(opts: TreeEditTargetOptions): SandboxTreeInspection | null;
  stepSuccession(years: number): SandboxActionResult;
  exportSnapshot(recipeId?: string): BiomeSandboxSnapshot;
  importSnapshot(snapshot: BiomeSandboxSnapshot): SandboxActionResult;
  reset(): SandboxActionResult;
}

type ManualFloraEntry = ManualFloraSnapshot;

// Keep total species (`52 base + wild`) within WebGPU default `maxTextureDimension2D` (`8192 / 128 = 64` rows).
const MAX_WILD_CULTIVARS = 10;

function evalWildFitness(sp: TreeSpecies, shelter: number, exposure: number, moisture: number): number {
  const light = 1 - shelter;
  const crRatio = sp.crownRadius / Math.max(0.8, sp.height);
  const openness = sp.openness;
  const canopyLift = sp.canopyLift ?? 0;

  // Sunlit gap favors broad vigorous crown reach; shaded forest floor favors shade-tolerant high canopy lift / open foliage.
  const lightFit =
    light > 0.65
      ? (1 - Math.abs(openness - 0.38)) * 0.8 + Math.min(1, crRatio * 1.4) * 0.7
      : (1 - Math.abs(openness - 0.56)) * 0.8 + Math.min(1, canopyLift * 1.5 + 0.25) * 0.6;
  // Wind exposure favors stiffer, compact, thicker trunks.
  const windFit = exposure > 0.5 ? sp.stiffness * 0.9 + (1 - Math.min(1, crRatio * 1.1)) * 0.6 : 0.45;
  // Wet sites slightly boost spreading riparian/humid vigour; dry sites reward high stiffness & compact crowns.
  const moistFit = moisture > 0.58 ? Math.min(1, sp.clumpSize * 0.5 + 0.3) : sp.stiffness * 0.45 + 0.3;
  return lightFit * 0.48 + windFit * 0.32 + moistFit * 0.2;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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

function buildRockCoverGrid(
  baseSubstrate: SubstrateGrid,
  rocks: Float32Array,
  rockCount: number,
  cell = 1,
): { grid: Uint8Array; nx: number; nz: number; cell: number } {
  const nx = Math.max(4, Math.ceil(baseSubstrate.width / cell));
  const nz = Math.max(4, Math.ceil(baseSubstrate.depth / cell));
  const grid = new Uint8Array(nx * nz);
  for (let i = 0; i < rockCount; i++) {
    const o = i * ROCK_STRIDE;
    const rx = rocks[o];
    const rz = rocks[o + 2];
    const sp = ALL_ROCK_SPECIES[Math.round(rocks[o + 3])];
    if (!sp || sp.archetype === "cobble") continue;
    const rad = Math.max(0.5, rocks[o + 5]);
    const xMin = Math.max(0, Math.floor((rx - rad - baseSubstrate.x0) / cell));
    const xMax = Math.min(nx - 1, Math.ceil((rx + rad - baseSubstrate.x0) / cell));
    const zMin = Math.max(0, Math.floor((rz - rad - baseSubstrate.z0) / cell));
    const zMax = Math.min(nz - 1, Math.ceil((rz + rad - baseSubstrate.z0) / cell));
    for (let j = zMin; j <= zMax; j++) {
      const gz = baseSubstrate.z0 + (j + 0.5) * cell;
      for (let ii = xMin; ii <= xMax; ii++) {
        const gx = baseSubstrate.x0 + (ii + 0.5) * cell;
        if (Math.hypot(gx - rx, gz - rz) <= rad * 0.92) {
          grid[j * nx + ii] = 1;
        }
      }
    }
  }
  return { grid, nx, nz, cell };
}

function floraIndexMap(): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < ALL_FLORA_SPECIES.length; i++) map.set(ALL_FLORA_SPECIES[i].id, i);
  return map;
}

function parseTreeRecords(trees: Float32Array, speciesList: readonly TreeSpecies[], speciesDnaCache?: string[]): SandboxTreeRecord[] {
  const count = Math.floor(trees.length / TREE_STRIDE);
  const out: SandboxTreeRecord[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * TREE_STRIDE;
    const spIdx = Math.round(trees[o + 3]);
    const sp = speciesList[spIdx] ?? speciesList[0];
    const h = Number.isFinite(trees[o + 4]) ? trees[o + 4] : sp.height;
    const hFrac = h / Math.max(1, sp.height);
    const recSeed = Number.isFinite(trees[o + 9]) ? Math.round(trees[o + 9]) : 101 + i;
    let dna = speciesDnaCache?.[spIdx];
    if (!dna) {
      dna = encodeDna(speciesToGenome(sp, 101 + spIdx));
      if (speciesDnaCache) speciesDnaCache[spIdx] = dna;
    }
    out.push({
      x: trees[o],
      y: trees[o + 1],
      z: trees[o + 2],
      speciesIndex: spIdx,
      height: h,
      crownRadius: Number.isFinite(trees[o + 5]) ? trees[o + 5] : sp.crownRadius,
      crownBase: Number.isFinite(trees[o + 6]) ? trees[o + 6] : sp.crownBase,
      trunkRadius: Number.isFinite(trees[o + 7]) ? trees[o + 7] : sp.trunkRadius,
      yaw: trees[o + 8],
      seed: recSeed,
      ageYears: Math.max(2, Math.round(Math.min(1.15, Math.max(0.12, hFrac)) * 45)),
      coppiced: false,
      dna,
      generation: 1,
    });
  }
  return out;
}

function packTreeRecords(records: readonly SandboxTreeRecord[]): Float32Array {
  const out = new Float32Array(records.length * TREE_STRIDE);
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const o = i * TREE_STRIDE;
    out[o] = r.x;
    out[o + 1] = r.y;
    out[o + 2] = r.z;
    out[o + 3] = r.speciesIndex;
    out[o + 4] = r.height;
    out[o + 5] = r.crownRadius;
    out[o + 6] = r.crownBase;
    out[o + 7] = r.trunkRadius;
    out[o + 8] = r.yaw;
    out[o + 9] = r.seed;
  }
  return out;
}

/**
 * Create a stateful ecological forest & garden sandbox synced with terrain, canopy, soil,
 * epiphytes, and continuous turf cover.
 */
export function createBiomeSandbox(opts: CreateBiomeSandboxOptions): BiomeSandbox {
  const { baseSubstrate, rules, initialSolved } = opts;
  const canopyCell = Math.max(0.5, opts.canopyCell ?? 2);
  const mapCell = Math.max(0.25, opts.mapCell ?? initialSolved.grassMap.cell ?? 0.5);
  const seed = opts.seed ?? 1337;
  let foliageRetention = opts.foliageRetention ?? 1;
  let onChange = opts.onChange;

  const floraIdxById = floraIndexMap();
  const rockMask = buildRockCoverGrid(baseSubstrate, initialSolved.rocks, initialSolved.rockCount, 1);

  const initialGroundFlora = initialSolved.flora.slice(0, initialSolved.groundFloraCount * FLORA_STRIDE);
  const suppressMap = new Map<number, boolean>();
  for (const fg of rules.flora ?? []) {
    const idx = floraIdxById.get(fg.speciesId);
    if (idx !== undefined) suppressMap.set(idx, Boolean(fg.suppressesTurf));
  }

  let year = 0;
  let actionSeq = 0;
  const baseSpeciesCount = (opts.treeSpecies ?? ALL_SPECIES).length;
  let speciesList: TreeSpecies[] = (opts.treeSpecies ?? ALL_SPECIES).map((s) => cloneSpecies(s));
  const baseDnaCache: string[] = [];
  let trees: SandboxTreeRecord[] = parseTreeRecords(initialSolved.trees, speciesList, baseDnaCache);
  let manualFlora: ManualFloraEntry[] = [];
  let mycoPatches: MycorrhizaPatch[] = [];
  let solved: SolvedBiome = initialSolved;
  const genomeCache = new Map<string, TreeGenome>();
  let wildSeq = 0;

  const currentMaxGeneration = (): number => {
    let m = 1;
    for (const t of trees) if (t.generation > m) m = t.generation;
    return m;
  };
  const currentWildHybrids = (): number => {
    let c = 0;
    for (const t of trees) if (t.generation > 1) c++;
    return c;
  };
  const failResult = (action: string, note: string): SandboxActionResult => ({
    ok: false,
    action,
    year,
    note,
    changedTrees: false,
    changedFlora: false,
    treeCount: solved.treeCount,
    floraCount: solved.floraCount,
    meanShelter: solved.meanShelter,
    maxGeneration: currentMaxGeneration(),
    wildHybridCount: currentWildHybrids(),
  });
  const genomeForTree = (rec: SandboxTreeRecord): TreeGenome => {
    let g = genomeCache.get(rec.dna);
    if (!g) {
      try {
        g = decodeDna(rec.dna);
      } catch {
        g = speciesToGenome(speciesList[rec.speciesIndex] ?? speciesList[0], rec.seed);
      }
      genomeCache.set(rec.dna, g);
    }
    return g;
  };
  const wildSlotIndices: number[] = [];
  const registerWildCultivar = (species: TreeSpecies): number => {
    const existing = speciesList.findIndex((s) => s.name.toLowerCase() === species.name.toLowerCase());
    if (existing >= 0) {
      speciesList[existing] = cloneSpecies(species);
      return existing;
    }
    if (wildSlotIndices.length < MAX_WILD_CULTIVARS) {
      speciesList.push(cloneSpecies(species));
      const idx = speciesList.length - 1;
      wildSlotIndices.push(idx);
      return idx;
    }
    // Reuse an unused wild slot, or fallback to oldest wild slot of same architecture to keep speciesList bounded.
    const used = new Set(trees.map((t) => t.speciesIndex));
    const freeIdx = wildSlotIndices.find((idx) => !used.has(idx));
    if (freeIdx !== undefined) {
      speciesList[freeIdx] = cloneSpecies(species);
      return freeIdx;
    }
    const sameArchIdx = wildSlotIndices.find((idx) => speciesList[idx]?.architecture === species.architecture);
    return sameArchIdx ?? wildSlotIndices[wildSeq % wildSlotIndices.length];
  };

  const insideBounds = (x: number, z: number): boolean =>
    x >= baseSubstrate.x0 + 1 &&
    x <= baseSubstrate.x0 + baseSubstrate.width - 1 &&
    z >= baseSubstrate.z0 + 1 &&
    z <= baseSubstrate.z0 + baseSubstrate.depth - 1;

  const registerCultivar = (species: TreeSpecies): number => {
    const errs = checkSpecies(species);
    if (errs.length > 0) throw new Error(`Invalid TreeSpecies cultivar "${species.name}": ${errs.join("; ")}`);
    const existing = speciesList.findIndex((s) => s.name.toLowerCase() === species.name.toLowerCase());
    if (existing >= 0) {
      speciesList[existing] = cloneSpecies(species);
      return existing;
    }
    speciesList.push(cloneSpecies(species));
    return speciesList.length - 1;
  };

  const resolveTreeSpeciesIndex = (spec: string | number | undefined): number => {
    if (typeof spec === "number" && Number.isInteger(spec) && spec >= 0 && spec < speciesList.length) {
      return spec;
    }
    if (typeof spec === "string" && spec.trim().length > 0) {
      const q = spec.trim().toLowerCase();
      const idx = speciesList.findIndex((s) => s.name.toLowerCase() === q);
      if (idx >= 0) return idx;
    }
    const defName = rules.overstory[0]?.speciesName ?? "Oak";
    const defIdx = speciesList.findIndex((s) => s.name.toLowerCase() === defName.toLowerCase());
    return defIdx >= 0 ? defIdx : 0;
  };

  const recompute = (changedTrees: boolean, changedFlora: boolean): void => {
    const packedTrees = packTreeRecords(trees);
    const treeCount = trees.length;
    const mycorrhizaBoosts: MycorrhizaBoost[] = mycoPatches.map((p) => ({
      x: p.x,
      z: p.z,
      radius: p.radius,
      strength: p.strength,
    }));

    const canopy = bakeCanopyCpu({
      bounds: { x0: baseSubstrate.x0, z0: baseSubstrate.z0, width: baseSubstrate.width, depth: baseSubstrate.depth },
      cell: canopyCell,
      trees: packedTrees,
      species: speciesList,
      foliageRetention,
      mycorrhizaBoosts,
    });

    const soil = deriveLitterSoil(baseSubstrate, canopy.litter, canopy.coniferShare, canopy.nx, canopy.nz);

    // Nurse logs from felled trees slowly enrich surrounding humus fertility as years pass.
    for (const mf of manualFlora) {
      if (!mf.isDeadwood) continue;
      const decayAge = Math.max(0, year - mf.birthYear);
      const boost = Math.min(0.28, decayAge * 0.012);
      if (boost <= 0.005) continue;
      const r = Math.max(2.5, mf.radius * 2.4);
      const i0 = Math.max(0, Math.floor((mf.x - r - baseSubstrate.x0) / baseSubstrate.cell));
      const i1 = Math.min(baseSubstrate.nx - 1, Math.ceil((mf.x + r - baseSubstrate.x0) / baseSubstrate.cell));
      const j0 = Math.max(0, Math.floor((mf.z - r - baseSubstrate.z0) / baseSubstrate.cell));
      const j1 = Math.min(baseSubstrate.nz - 1, Math.ceil((mf.z + r - baseSubstrate.z0) / baseSubstrate.cell));
      for (let j = j0; j <= j1; j++) {
        const gz = baseSubstrate.z0 + j * baseSubstrate.cell;
        for (let i = i0; i <= i1; i++) {
          const gx = baseSubstrate.x0 + i * baseSubstrate.cell;
          const d = Math.hypot(gx - mf.x, gz - mf.z);
          if (d < r) {
            const k = j * baseSubstrate.nx + i;
            soil.fertility[k] = clamp01(soil.fertility[k] + boost * (1 - d / r));
          }
        }
      }
    }

    const effectiveSubstrate: SubstrateGrid = {
      ...baseSubstrate,
      soilPh: soil.soilPh,
      fertility: soil.fertility,
    };

    let shelterSum = 0;
    for (let k = 0; k < canopy.shelter.length; k++) shelterSum += canopy.shelter[k];
    const meanShelter = canopy.shelter.length > 0 ? shelterSum / canopy.shelter.length : 0;

    // Ground flora: keep ecologically compatible baseline ground flora + active manual/recruited flora.
    const keptGround: number[] = [];
    const baseCount = Math.floor(initialGroundFlora.length / FLORA_STRIDE);
    const supNx = Math.max(4, Math.ceil(baseSubstrate.width));
    const supNz = Math.max(4, Math.ceil(baseSubstrate.depth));
    const supGrid = new Uint8Array(supNx * supNz);

    for (let i = 0; i < baseCount; i++) {
      const o = i * FLORA_STRIDE;
      const fx = initialGroundFlora[o];
      const fz = initialGroundFlora[o + 2];
      const spIdx = Math.round(initialGroundFlora[o + 3]);
      const sp = ALL_FLORA_SPECIES[spIdx];
      if (sp) {
        const can = sampleCanopyCpu(canopy, fx, fz);
        // Sun-loving dwarf shrubs (`heather`, `cistusScrub`) thin out under newly closed deep canopy.
        if ((sp.id === "heather" || sp.id === "cistusScrub") && can.shelter > 0.72) continue;
        if (suppressMap.get(spIdx)) {
          const si = Math.min(supNx - 1, Math.max(0, Math.floor(fx - baseSubstrate.x0)));
          const sj = Math.min(supNz - 1, Math.max(0, Math.floor(fz - baseSubstrate.z0)));
          supGrid[sj * supNx + si] = 1;
        }
      }
      for (let c = 0; c < FLORA_STRIDE; c++) keptGround.push(initialGroundFlora[o + c]);
    }

    for (const mf of manualFlora) {
      keptGround.push(mf.x, mf.y, mf.z, mf.speciesIndex, mf.height, mf.radius, mf.yaw, mf.seed);
      if (mf.suppressesTurf) {
        const span = Math.ceil(Math.max(1, mf.radius));
        const siCenter = Math.floor(mf.x - baseSubstrate.x0);
        const sjCenter = Math.floor(mf.z - baseSubstrate.z0);
        for (let dj = -span; dj <= span; dj++) {
          for (let di = -span; di <= span; di++) {
            const si = siCenter + di;
            const sj = sjCenter + dj;
            if (si >= 0 && si < supNx && sj >= 0 && sj < supNz && Math.hypot(di, dj) <= mf.radius + 0.6) {
              supGrid[sj * supNx + si] = 1;
            }
          }
        }
      }
    }

    const groundFloraCount = Math.floor(keptGround.length / FLORA_STRIDE);

    // Recompute tree-hosted epiphytes for current stand.
    const epiRaw: number[] = [];
    if (rules.epiphytes && rules.epiphytes.length > 0 && treeCount > 0) {
      const maxEpiCap = rules.maxEpiphytes ?? 2400;
      const perGuild: { data: [number, number, number, number, number, number, number, number]; prio: number; hk: number }[][] =
        rules.epiphytes.map(() => []);

      for (let gIdx = 0; gIdx < rules.epiphytes.length; gIdx++) {
        const eg = rules.epiphytes[gIdx];
        const spIdx = floraIdxById.get(eg.speciesId);
        if (spIdx === undefined) continue;
        const sp = ALL_FLORA_SPECIES[spIdx];
        const hosts = new Set(eg.hostSpecies);
        const sr = eg.scaleRange ?? [0.8, 1.25];
        const guildCands = perGuild[gIdx];

        for (let t = 0; t < treeCount; t++) {
          const rec = trees[t];
          const treeSp = speciesList[rec.speciesIndex];
          if (!treeSp || !hosts.has(treeSp.name)) continue;
          if (rec.height < 5.0 || rec.trunkRadius < 0.12) continue;

          const sub = sampleSubstrateCpu(effectiveSubstrate, rec.x, rec.z);
          const can = sampleCanopyCpu(canopy, rec.x, rec.z);
          if (eg.minShelter !== undefined && can.shelter < eg.minShelter) continue;
          if (eg.minMoisture !== undefined && sub.moisture < eg.minMoisture) continue;

          const hKey = Math.imul(Math.round(rec.x * 3 + rec.z * 7), 97) + gIdx * 1013 + rec.seed;
          if (hash01(hKey, seed + 701) > eg.chance) continue;

          const copies =
            eg.attachment === "bough-curtain"
              ? 2 + Math.floor(hash01(hKey, seed + 709) * 3)
              : eg.attachment === "trunk-vine"
                ? 1 + Math.floor(hash01(hKey, seed + 709) * 2)
                : 1;

          for (let k = 0; k < copies; k++) {
            const hk = hKey + k * 37;
            const az = hash01(hk, seed + 719) * Math.PI * 2;
            const dx = Math.cos(az);
            const dz = Math.sin(az);
            const yaw = Math.atan2(-dx, dz);
            const scale = sr[0] + hash01(hk, seed + 727) * (sr[1] - sr[0]);
            const eSeed = Math.floor(hash01(hk, seed + 733) * 1_000_000);

            let px = rec.x;
            let py = rec.y;
            let pz = rec.z;
            if (eg.attachment === "trunk-shelf") {
              const rOff = rec.trunkRadius * 0.9;
              px = rec.x + dx * rOff;
              pz = rec.z + dz * rOff;
              py = rec.y + 0.45 + hash01(hk, seed + 739) * Math.min(2.0, Math.max(0.6, rec.crownBase - 0.5));
            } else if (eg.attachment === "trunk-vine") {
              const rOff = rec.trunkRadius * 1.02;
              px = rec.x + dx * rOff;
              pz = rec.z + dz * rOff;
              py = rec.y + 0.85 + hash01(hk, seed + 739) * 0.45;
            } else {
              const rOff = rec.crownRadius * (0.28 + 0.34 * hash01(hk, seed + 743));
              px = rec.x + dx * rOff;
              pz = rec.z + dz * rOff;
              py = rec.y + rec.crownBase + 0.15 + hash01(hk, seed + 739) * Math.max(0.4, (rec.height - rec.crownBase) * 0.28);
            }
            guildCands.push({
              data: [px, py, pz, spIdx, sp.height * scale, sp.radius * scale, yaw, eSeed],
              prio: hash01(hk, seed + 751),
              hk,
            });
          }
        }
        guildCands.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.hk - b.hk));
      }

      const counts = perGuild.map((g) => g.length);
      const totalCands = counts.reduce((acc, v) => acc + v, 0);
      if (totalCands <= maxEpiCap) {
        for (const cands of perGuild) for (const c of cands) epiRaw.push(...c.data);
      } else {
        const shareScale = maxEpiCap / Math.max(1, totalCands);
        for (const cands of perGuild) {
          const lim = Math.min(cands.length, Math.max(1, Math.floor(cands.length * shareScale)));
          for (let k = 0; k < lim && epiRaw.length / FLORA_STRIDE < maxEpiCap; k++) {
            epiRaw.push(...cands[k].data);
          }
        }
      }
    }

    const epiphyteCount = Math.floor(epiRaw.length / FLORA_STRIDE);
    const flora = new Float32Array(keptGround.length + epiRaw.length);
    flora.set(keptGround, 0);
    flora.set(epiRaw, keptGround.length);
    const floraCount = groundFloraCount + epiphyteCount;

    // Re-solve continuous turf grid under updated canopy/soil/nurse-log state.
    const mnx = initialSolved.grassMap.nx;
    const mnz = initialSolved.grassMap.nz;
    const ids = new Uint8Array(mnx * mnz);
    for (let j = 0; j < mnz; j++) {
      const z = effectiveSubstrate.z0 + (j + 0.5) * mapCell;
      for (let i = 0; i < mnx; i++) {
        const x = effectiveSubstrate.x0 + (i + 0.5) * mapCell;
        const idx = j * mnx + i;

        const pathState = rules.pathFn ? rules.pathFn(x, z) : null;
        if (pathState === "bare") {
          ids[idx] = BARE_GROUND;
          continue;
        }
        if (pathState === "mown" && rules.mownRow !== undefined) {
          ids[idx] = rules.mownRow;
          continue;
        }

        const ri = Math.min(rockMask.nx - 1, Math.max(0, Math.floor((x - effectiveSubstrate.x0) / rockMask.cell)));
        const rj = Math.min(rockMask.nz - 1, Math.max(0, Math.floor((z - effectiveSubstrate.z0) / rockMask.cell)));
        if (rockMask.grid[rj * rockMask.nx + ri] === 1) {
          ids[idx] = BARE_GROUND;
          continue;
        }

        const si = Math.min(supNx - 1, Math.max(0, Math.floor(x - effectiveSubstrate.x0)));
        const sj = Math.min(supNz - 1, Math.max(0, Math.floor(z - effectiveSubstrate.z0)));
        if (supGrid[sj * supNx + si] === 1) {
          ids[idx] = BARE_GROUND;
          continue;
        }

        const sub = sampleSubstrateCpu(effectiveSubstrate, x, z);
        if (rules.waterLevel !== undefined && sub.height < rules.waterLevel - 0.04) {
          ids[idx] = BARE_GROUND;
          continue;
        }
        const can = sampleCanopyCpu(canopy, x, z);
        if (sub.slopeDeg > rules.rockSlopeDeg || can.shelter > rules.maxCanopyShelterForGrass || can.litter > rules.maxLitterForGrass) {
          ids[idx] = BARE_GROUND;
          continue;
        }

        const light = 1 - can.shelter;
        const warp = 0.06 * Math.sin(x / 13 + z / 17) + 0.04 * Math.cos(x / 6.3 - z / 7.1);
        let bestScore = 0.025;
        let bestRow = BARE_GROUND;
        for (const tg of rules.turf) {
          const sc =
            tg.weight *
            nicheScore(tg.niche, {
              light,
              moisture: Math.min(1, Math.max(0, sub.moisture + warp * 0.5)),
              soilPh: Math.min(1, Math.max(0, sub.soilPh - warp * 0.3)),
              fertility: sub.fertility,
              elevation: sub.height,
              slopeDeg: sub.slopeDeg,
              exposure: sub.exposure,
            });
          if (sc > bestScore) {
            bestScore = sc;
            bestRow = tg.row;
          }
        }
        ids[idx] = bestRow;
      }
    }

    const nextLeans = new Float32Array(treeCount * 2);
    const carryLeans = Math.min(treeCount, Math.floor(initialSolved.treeLeans.length / 2));
    if (carryLeans > 0) nextLeans.set(initialSolved.treeLeans.subarray(0, carryLeans * 2), 0);
    const nextTints = computeTreeEdaphicTints(packedTrees, treeCount, effectiveSubstrate);

    solved = {
      rocks: initialSolved.rocks,
      rockCount: initialSolved.rockCount,
      trees: packedTrees,
      treeCount,
      treeLeans: nextLeans,
      treeTints: nextTints,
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
        x0: initialSolved.grassMap.x0,
        z0: initialSolved.grassMap.z0,
        cell: mapCell,
      },
    };
    void changedTrees;
    void changedFlora;
  };

  const emitResult = (res: SandboxActionResult): SandboxActionResult => {
    if (res.ok && onChange) onChange(res, solved);
    return res;
  };

  const addManualFloraCluster = (
    speciesId: string,
    cx: number,
    cz: number,
    count: number,
    colonyRadius: number,
    localSeed: number,
    suppressesTurf = false,
    scaleMult = 1,
  ): number => {
    const spIdx = floraIdxById.get(speciesId);
    if (spIdx === undefined) return 0;
    const sp = ALL_FLORA_SPECIES[spIdx];
    let added = 0;
    for (let i = 0; i < count; i++) {
      const ang = hash01(i * 13 + 3, localSeed) * Math.PI * 2;
      const rad = count === 1 ? 0 : Math.sqrt(hash01(i * 29 + 7, localSeed)) * colonyRadius;
      const px = cx + Math.cos(ang) * rad;
      const pz = cz + Math.sin(ang) * rad;
      if (!insideBounds(px, pz)) continue;
      const sub = sampleSubstrateCpu(baseSubstrate, px, pz);
      if (rules.waterLevel !== undefined && sub.height < rules.waterLevel + 0.04) continue;
      const scale = scaleMult * (0.82 + 0.36 * hash01(i * 41 + 11, localSeed));
      manualFlora.push({
        x: px,
        y: sub.height,
        z: pz,
        speciesIndex: spIdx,
        height: sp.height * scale,
        radius: sp.radius * scale,
        yaw: hash01(i * 53 + 19, localSeed) * Math.PI * 2,
        seed: Math.floor(hash01(i * 67 + 23, localSeed) * 1_000_000),
        birthYear: year,
        suppressesTurf: suppressesTurf || sp.archetype === "cushion" || sp.archetype === "deadwood",
        isDeadwood: sp.archetype === "deadwood",
      });
      added++;
    }
    return added;
  };

  const findNearestTreeIndex = (x: number, z: number, radius: number, preferBroadleaf: boolean): number => {
    let bestIdx = -1;
    let bestDist = Infinity;
    let bestFallbackIdx = -1;
    let bestFallbackDist = Infinity;
    for (let i = 0; i < trees.length; i++) {
      const d = Math.hypot(trees[i].x - x, trees[i].z - z);
      if (d > radius) continue;
      const sp = speciesList[trees[i].speciesIndex];
      const isBroad = sp && (sp.architecture === "broadleaf" || sp.architecture === "shrub");
      if (preferBroadleaf && isBroad) {
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      } else if (d < bestFallbackDist) {
        bestFallbackDist = d;
        bestFallbackIdx = i;
      }
    }
    return bestIdx >= 0 ? bestIdx : bestFallbackIdx;
  };

  return {
    get year() {
      return year;
    },
    get species() {
      return speciesList;
    },
    get solved() {
      return solved;
    },
    get maxGeneration() {
      return currentMaxGeneration();
    },
    get wildHybridCount() {
      return currentWildHybrids();
    },
    setFoliageRetention(retention: number) {
      foliageRetention = clamp01(retention);
    },
    setOnChange(handler?: (res: SandboxActionResult, solved: SolvedBiome) => void) {
      onChange = handler;
    },
    registerCultivar,

    plantTree(pOpts) {
      actionSeq++;
      const { x, z } = pOpts;
      if (!insideBounds(x, z)) {
        return failResult("plantTree", `Position (${x.toFixed(1)}, ${z.toFixed(1)}) is outside plot bounds.`);
      }
      const sub = sampleSubstrateCpu(baseSubstrate, x, z);
      if (rules.waterLevel !== undefined && sub.height < rules.waterLevel + 0.06) {
        return failResult("plantTree", `Cannot plant below water table (${sub.height.toFixed(2)} m < ${rules.waterLevel.toFixed(2)} m).`);
      }
      if (sub.slopeDeg > rules.rockSlopeDeg + 8) {
        return failResult("plantTree", `Cliff slope (${sub.slopeDeg.toFixed(1)} deg) is too steep for planting.`);
      }

      let dnaSpecies: TreeSpecies | undefined;
      let decodedGenome: TreeGenome | undefined;
      if (pOpts.dna && pOpts.dna.trim().length > 0) {
        try {
          decodedGenome = decodeDna(pOpts.dna);
          const cname = pOpts.cultivarName?.trim() || `Cultivar ${pOpts.dna.trim().slice(5, 11)}`;
          dnaSpecies = genomeToSpecies(decodedGenome, cname);
        } catch (err) {
          return failResult("plantTree", `Invalid DNA string: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const spIdx = pOpts.customSpecies
        ? registerCultivar(pOpts.customSpecies)
        : dnaSpecies
          ? registerCultivar(dnaSpecies)
          : resolveTreeSpeciesIndex(pOpts.species);
      const sp = speciesList[spIdx];
      const stage = pOpts.stage ?? "young";
      const stages = lifeStageSizes(sp);
      const st = stages.find((s) => s.key === stage) ?? stages[1];
      const ageMap: Record<PlantStage, number> = { sapling: 3, young: 10, mid: 24, mature: 48 };
      const tSeed = pOpts.seed ?? Math.floor(hash01(actionSeq * 101, seed + 17) * 1_000_000);
      const yaw = pOpts.yaw ?? hash01(actionSeq * 37, seed + 53) * Math.PI * 2;
      const treeDna = decodedGenome ? pOpts.dna!.trim() : encodeDna(speciesToGenome(sp, tSeed));
      const treeGen = decodedGenome ? Math.max(1, decodedGenome.generation) : 1;

      trees.push({
        x,
        y: sub.height,
        z,
        speciesIndex: spIdx,
        height: st.size.height,
        crownRadius: st.size.crownRadius,
        crownBase: st.size.crownBase,
        trunkRadius: st.size.trunkRadius,
        yaw,
        seed: tSeed,
        ageYears: ageMap[stage],
        coppiced: false,
        dna: treeDna,
        generation: treeGen,
      });

      recompute(true, true);
      const localShelter = sampleCanopyCpu(solved.canopy, x, z).shelter;
      return emitResult({
        ok: true,
        action: "plantTree",
        year,
        note: `Planted ${stage} ${sp.name} (F${treeGen}) at (${x.toFixed(1)}, ${z.toFixed(1)}).`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: currentMaxGeneration(),
        wildHybridCount: currentWildHybrids(),
        localShelter,
      });
    },

    plantFlora(fOpts) {
      actionSeq++;
      const { x, z, speciesId } = fOpts;
      if (!floraIdxById.has(speciesId)) {
        return failResult("plantFlora", `Unknown flora species "${speciesId}".`);
      }
      if (!insideBounds(x, z)) {
        return failResult("plantFlora", `Position (${x.toFixed(1)}, ${z.toFixed(1)}) is outside plot bounds.`);
      }
      const sp = ALL_FLORA_SPECIES[floraIdxById.get(speciesId)!];
      const count = fOpts.count ?? (sp.archetype === "deadwood" ? 1 : 9);
      const radius = fOpts.colonyRadius ?? (sp.archetype === "deadwood" ? 0.5 : 2.8);
      const added = addManualFloraCluster(speciesId, x, z, count, radius, fOpts.seed ?? seed + actionSeq * 89);
      recompute(false, added > 0);
      return emitResult({
        ok: added > 0,
        action: "plantFlora",
        year,
        note: added > 0 ? `Planted ${added}× ${sp.name} near (${x.toFixed(1)}, ${z.toFixed(1)}).` : "No suitable terrestrial cell found.",
        changedTrees: false,
        changedFlora: added > 0,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: currentMaxGeneration(),
        wildHybridCount: currentWildHybrids(),
        localShelter: sampleCanopyCpu(solved.canopy, x, z).shelter,
      });
    },

    inoculateMycorrhiza(mOpts) {
      actionSeq++;
      const { x, z } = mOpts;
      if (!insideBounds(x, z)) {
        return failResult("inoculateMycorrhiza", `Position (${x.toFixed(1)}, ${z.toFixed(1)}) is outside plot bounds.`);
      }
      const radius = mOpts.radius ?? 9.5;
      const strength = clamp01(mOpts.strength ?? 0.92);
      mycoPatches.push({ x, z, radius, strength });

      const sub = sampleSubstrateCpu(baseSubstrate, x, z);
      const fungiId = sub.soilPh < 0.45 ? "flyAgaric" : sub.moisture > 0.56 ? "chanterelle" : "boletus";
      const fruited = addManualFloraCluster(fungiId, x, z, 8, radius * 0.65, mOpts.seed ?? seed + actionSeq * 131);
      recompute(false, fruited > 0);
      return emitResult({
        ok: true,
        action: "inoculateMycorrhiza",
        year,
        note: `Inoculated ectomycorrhizal root zone (${radius.toFixed(1)} m) and fruited ${fruited} ${fungiId} mushrooms.`,
        changedTrees: false,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: currentMaxGeneration(),
        wildHybridCount: currentWildHybrids(),
        localShelter: sampleCanopyCpu(solved.canopy, x, z).shelter,
      });
    },

    coppiceTree(tOpts) {
      actionSeq++;
      const idx = findNearestTreeIndex(tOpts.x, tOpts.z, tOpts.radius ?? 10, true);
      if (idx < 0) {
        return failResult("coppiceTree", `No tree found within ${(tOpts.radius ?? 10).toFixed(0)} m of (${tOpts.x.toFixed(1)}, ${tOpts.z.toFixed(1)}).`);
      }
      const rec = trees[idx];
      const sp = speciesList[rec.speciesIndex];
      rec.height = Math.max(1.4, sp.height * 0.25);
      rec.crownRadius = Math.max(0.8, sp.crownRadius * 0.36);
      rec.crownBase = Math.min(0.4, sp.crownBase * 0.22);
      rec.trunkRadius = Math.max(0.06, rec.trunkRadius * 0.65);
      rec.ageYears = 3;
      rec.coppiced = true;

      // Sunlit coppice stools flush the clearing edge with woodland forbs.
      addManualFloraCluster("foxglove", rec.x, rec.z, 5, Math.max(2.2, rec.crownRadius * 1.6), seed + actionSeq * 173);
      addManualFloraCluster("woodSorrel", rec.x, rec.z, 4, Math.max(1.8, rec.crownRadius * 1.3), seed + actionSeq * 197);

      recompute(true, true);
      const localShelter = sampleCanopyCpu(solved.canopy, rec.x, rec.z).shelter;
      return emitResult({
        ok: true,
        action: "coppiceTree",
        year,
        note: `Coppiced ${sp.name} stool -> multi-stem regrowth & sunlit glade.`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: currentMaxGeneration(),
        wildHybridCount: currentWildHybrids(),
        localShelter,
      });
    },

    fellTree(tOpts) {
      actionSeq++;
      const idx = findNearestTreeIndex(tOpts.x, tOpts.z, tOpts.radius ?? 10, false);
      if (idx < 0) {
        return failResult("fellTree", `No tree found within ${(tOpts.radius ?? 10).toFixed(0)} m of (${tOpts.x.toFixed(1)}, ${tOpts.z.toFixed(1)}).`);
      }
      const removed = trees.splice(idx, 1)[0];
      const sp = speciesList[removed.speciesIndex];
      const scaleMult = Math.min(1.6, Math.max(0.75, removed.height / 14));

      addManualFloraCluster("nurseLog", removed.x, removed.z, 1, 0.2, seed + actionSeq * 211, true, scaleMult);
      addManualFloraCluster("turkeyTail", removed.x, removed.z, 3, 1.4, seed + actionSeq * 223);
      addManualFloraCluster("foxglove", removed.x, removed.z, 6, Math.max(3.2, removed.crownRadius * 0.9), seed + actionSeq * 239);

      recompute(true, true);
      const localShelter = sampleCanopyCpu(solved.canopy, removed.x, removed.z).shelter;
      return emitResult({
        ok: true,
        action: "fellTree",
        year,
        note: `Felled ${sp.name} -> nurse log, bracket fungi & canopy light gap.`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: currentMaxGeneration(),
        wildHybridCount: currentWildHybrids(),
        localShelter,
      });
    },

    stepSuccession(yearsRaw) {
      actionSeq++;
      const years = Math.max(1, Math.min(100, Math.round(yearsRaw)));
      year += years;

      // 1. Allometric growth along species life stages, modulated by light & coppice vigour.
      for (const rec of trees) {
        const sp = speciesList[rec.speciesIndex];
        if (!sp) continue;
        const can = sampleCanopyCpu(solved.canopy, rec.x, rec.z);
        const lightFactor = 0.65 + 0.55 * (1 - can.shelter * 0.6);
        const coppiceBoost = rec.coppiced ? 1.35 : 1.0;
        const rate = 0.038 * lightFactor * coppiceBoost;
        const tAdvance = 1 - Math.exp(-rate * years);
        rec.ageYears += years;

        const targetH = sp.height * 1.05;
        const targetCr = sp.crownRadius * 1.05;
        const targetCb = Math.min(targetH * 0.68, sp.crownBase * 1.04);
        const targetTr = sp.trunkRadius * 1.08;

        rec.height = Math.max(rec.height, rec.height + (targetH - rec.height) * tAdvance);
        rec.crownRadius = Math.max(rec.crownRadius, rec.crownRadius + (targetCr - rec.crownRadius) * tAdvance * (rec.coppiced ? 1.15 : 1));
        rec.crownBase = Math.min(rec.height * 0.7, rec.crownBase + (targetCb - rec.crownBase) * tAdvance * 0.8);
        rec.trunkRadius = Math.max(rec.trunkRadius, rec.trunkRadius + (targetTr - rec.trunkRadius) * tAdvance);
      }

      // 2. Pioneer recruitment in sunlit canopy gaps & shade-tolerant regeneration under closing woods.
      const pioneerGuild =
        rules.overstory.find((g) => g.role === "pioneer") ??
        rules.overstory.find((g) => g.speciesName === "Silver birch" || g.speciesName === "Rowan" || g.speciesName === "Scots pine") ??
        rules.overstory[rules.overstory.length - 1];
      const climaxGuild = rules.overstory.find((g) => g.role === "canopy") ?? rules.overstory[0];

      let recruitedTrees = 0;
      const maxRecruitTrees = Math.min(18, Math.max(1, Math.round(years * 0.75)));
      const sampleProbes = Math.min(120, Math.max(16, Math.round(years * 6)));
      const maxTreesLimit = (rules.maxTrees ?? 600) + 120;

      for (let p = 0; p < sampleProbes && trees.length < maxTreesLimit; p++) {
        const px = baseSubstrate.x0 + 6 + hash01(p * 31 + actionSeq * 7, seed + 811) * Math.max(4, baseSubstrate.width - 12);
        const pz = baseSubstrate.z0 + 6 + hash01(p * 47 + actionSeq * 11, seed + 823) * Math.max(4, baseSubstrate.depth - 12);
        if (rules.pathFn && rules.pathFn(px, pz) !== null) continue;
        const sub = sampleSubstrateCpu(baseSubstrate, px, pz);
        if (rules.waterLevel !== undefined && sub.height < rules.waterLevel + 0.1) continue;
        if (sub.slopeDeg > rules.rockSlopeDeg) continue;

        const ri = Math.min(rockMask.nx - 1, Math.max(0, Math.floor((px - baseSubstrate.x0) / rockMask.cell)));
        const rj = Math.min(rockMask.nz - 1, Math.max(0, Math.floor((pz - baseSubstrate.z0) / rockMask.cell)));
        if (rockMask.grid[rj * rockMask.nx + ri] === 1) continue;

        const can = sampleCanopyCpu(solved.canopy, px, pz);
        // Check spacing against existing trunks.
        let crowded = false;
        for (const t of trees) {
          if (Math.hypot(t.x - px, t.z - pz) < Math.max(3.4, t.crownRadius * 0.75)) {
            crowded = true;
            break;
          }
        }
        if (crowded) continue;

        const pickParentArchs = (): string[] => {
          const fallbackArch = pioneerGuild
            ? speciesList[resolveTreeSpeciesIndex(pioneerGuild.speciesName)]?.architecture
            : climaxGuild
              ? speciesList[resolveTreeSpeciesIndex(climaxGuild.speciesName)]?.architecture
              : "broadleaf";
          return fallbackArch ? [fallbackArch, "broadleaf", "conifer", "shrub"] : ["broadleaf", "conifer", "shrub"];
        };

        const recruitFromParents = (fallbackSpeciesName: string, ageY: number, useYoungStage: boolean) => {
          const nearby: { rec: SandboxTreeRecord; arch: string; dist: number }[] = [];
          for (const t of trees) {
            if (t.ageYears < 12) continue;
            const d = Math.hypot(t.x - px, t.z - pz);
            if (d > 48) continue;
            const tsp = speciesList[t.speciesIndex];
            if (tsp) nearby.push({ rec: t, arch: tsp.architecture, dist: d });
          }
          let chosenArch: string | null = null;
          for (const a of pickParentArchs()) {
            if (nearby.filter((n) => n.arch === a).length >= 2) {
              chosenArch = a;
              break;
            }
          }
          if (chosenArch) {
            const pool = nearby.filter((n) => n.arch === chosenArch).sort((a, b) => a.dist - b.dist);
            const pA = pool[0].rec;
            const pB = pool[1 + Math.floor(hash01(p * 13 + actionSeq, seed + 919) * Math.min(4, pool.length - 1))].rec;
            const gA = genomeForTree(pA);
            const gB = genomeForTree(pB);
            let bestFitness = -Infinity;
            let bestGenome: TreeGenome | null = null;
            let bestSp: TreeSpecies | null = null;
            for (let c = 0; c < 4; c++) {
              const cSeed = ((seed ^ (actionSeq * 977) ^ (p * 131) ^ (c * 59)) >>> 0) + 1;
              const mut = mutateGenome(crossoverGenomes(gA, gB, { seed: cSeed }), {
                rate: 0.2,
                strength: 0.12,
                seed: cSeed + 17,
              });
              const candSp = genomeToSpecies(mut, `cand_${c}`);
              const fit = evalWildFitness(candSp, can.shelter, sub.exposure, sub.moisture);
              if (fit > bestFitness) {
                bestFitness = fit;
                bestGenome = mut;
                bestSp = candSp;
              }
            }
            if (bestGenome && bestSp) {
              wildSeq++;
              const gen = Math.max(pA.generation, pB.generation) + 1;
              const slotNum = ((wildSeq - 1) % MAX_WILD_CULTIVARS) + 1;
              const namedSp = { ...bestSp, name: `Wild ${chosenArch} F${gen} #${slotNum}` };
              const spIdx = registerWildCultivar(namedSp);
              const sp = speciesList[spIdx];
              const stages = lifeStageSizes(sp);
              const st = useYoungStage ? stages[1] : stages[0];
              const dna = encodeDna(bestGenome);
              genomeCache.set(dna, bestGenome);
              trees.push({
                x: px,
                y: sub.height,
                z: pz,
                speciesIndex: spIdx,
                height: st.size.height,
                crownRadius: st.size.crownRadius,
                crownBase: st.size.crownBase,
                trunkRadius: st.size.trunkRadius,
                yaw: hash01(p * 59, seed + 839) * Math.PI * 2,
                seed: Math.floor(hash01(p * 67, seed + 853) * 1_000_000),
                ageYears: ageY,
                coppiced: false,
                dna,
                generation: gen,
              });
              return;
            }
          }

          const spIdx = resolveTreeSpeciesIndex(fallbackSpeciesName);
          const sp = speciesList[spIdx];
          const stages = lifeStageSizes(sp);
          const initSt = useYoungStage ? stages[1] : stages[0];
          const rSeed = Math.floor(hash01(p * 67, seed + 853) * 1_000_000);
          let dna = baseDnaCache[spIdx];
          if (!dna) {
            dna = encodeDna(speciesToGenome(sp, 101 + spIdx));
            baseDnaCache[spIdx] = dna;
          }
          trees.push({
            x: px,
            y: sub.height,
            z: pz,
            speciesIndex: spIdx,
            height: initSt.size.height,
            crownRadius: initSt.size.crownRadius,
            crownBase: initSt.size.crownBase,
            trunkRadius: initSt.size.trunkRadius,
            yaw: hash01(p * 59, seed + 839) * Math.PI * 2,
            seed: rSeed,
            ageYears: ageY,
            coppiced: false,
            dna,
            generation: 1,
          });
        };

        if (can.shelter < 0.34 && recruitedTrees < maxRecruitTrees && pioneerGuild) {
          recruitFromParents(pioneerGuild.speciesName, years >= 15 ? 8 : 3, years >= 15);
          recruitedTrees++;
          addManualFloraCluster("foxglove", px, pz, 3, 2.4, seed + actionSeq * 307 + p);
        } else if (can.shelter > 0.56 && can.litter > 0.25) {
          if (climaxGuild && recruitedTrees < maxRecruitTrees && hash01(p * 73, seed + 863) < 0.22) {
            recruitFromParents(climaxGuild.speciesName, 3, false);
            recruitedTrees++;
          }
          if (hash01(p * 97, seed + 887) < 0.45) {
            const shadeId = can.mycorrhiza > 0.48 && hash01(p * 103, seed + 907) < 0.4 ? "chanterelle" : "ladyFern";
            addManualFloraCluster(shadeId, px, pz, 2, 1.8, seed + actionSeq * 331 + p);
          }
        }
      }

      // Decay manual pioneer annuals slowly & fade >40yr nurse logs.
      manualFlora = manualFlora.filter((mf) => !(mf.isDeadwood && year - mf.birthYear > 45));

      recompute(true, true);
      const maxGen = currentMaxGeneration();
      const wildHyb = currentWildHybrids();
      return emitResult({
        ok: true,
        action: "stepSuccession",
        year,
        note: `Year ${year} (+${years} yr): ${recruitedTrees} saplings recruited, ${solved.treeCount} trees, F${maxGen} (${wildHyb} wild hybrids), mean shelter ${(solved.meanShelter * 100).toFixed(1)}%.`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: maxGen,
        wildHybridCount: wildHyb,
      });
    },

    exportSnapshot(recipeId?: string): BiomeSandboxSnapshot {
      const cultivars: Array<{ index: number; species: TreeSpecies }> = [];
      for (let i = baseSpeciesCount; i < speciesList.length; i++) {
        cultivars.push({ index: i, species: cloneSpecies(speciesList[i]) });
      }
      return {
        version: 1,
        ...(recipeId ? { recipeId } : {}),
        year,
        actionSeq,
        seed,
        foliageRetention,
        cultivars,
        trees: trees.map((t) => ({ ...t })),
        manualFlora: manualFlora.map((mf) => ({ ...mf })),
        mycoPatches: mycoPatches.map((mp) => ({ ...mp })),
      };
    },

    inspectTree(editOpts: TreeEditTargetOptions): SandboxTreeInspection | null {
      const idx = findNearestTreeIndex(editOpts.x, editOpts.z, editOpts.radius ?? 14, false);
      if (idx < 0) return null;
      const rec = trees[idx];
      const sp = speciesList[rec.speciesIndex] ?? speciesList[0];
      const sub = sampleSubstrateCpu(baseSubstrate, rec.x, rec.z);
      const can = sampleCanopyCpu(solved.canopy, rec.x, rec.z);
      const fitness = evalWildFitness(sp, can.shelter, sub.exposure, sub.moisture);
      return {
        index: idx,
        record: { ...rec },
        species: cloneSpecies(sp),
        fitness,
        site: {
          shelter: can.shelter,
          moisture: sub.moisture,
          soilPh: sub.soilPh,
          exposure: sub.exposure,
        },
      };
    },

    importSnapshot(snapshot: BiomeSandboxSnapshot): SandboxActionResult {
      if (!snapshot || typeof snapshot !== "object" || snapshot.version !== 1 || !Array.isArray(snapshot.trees)) {
        return failResult("importSnapshot", "Invalid BiomeSandboxSnapshot (expected version 1 with trees array).");
      }
      const nextSpecies: TreeSpecies[] = (opts.treeSpecies ?? ALL_SPECIES).map((s) => cloneSpecies(s));
      const nextWildSlots: number[] = [];
      if (Array.isArray(snapshot.cultivars)) {
        const sorted = [...snapshot.cultivars].sort((a, b) => a.index - b.index);
        for (const cv of sorted) {
          const errs = checkSpecies(cv.species);
          if (errs.length > 0) {
            return failResult("importSnapshot", `Invalid cultivar "${cv.species?.name}": ${errs.join("; ")}`);
          }
          const clone = cloneSpecies(cv.species);
          if (cv.index >= nextSpecies.length) {
            nextSpecies[cv.index] = clone;
            if (clone.name.startsWith("Wild ")) nextWildSlots.push(cv.index);
          } else if (cv.index >= baseSpeciesCount) {
            nextSpecies[cv.index] = clone;
            if (clone.name.startsWith("Wild ")) nextWildSlots.push(cv.index);
          }
        }
      }

      const nextTrees: SandboxTreeRecord[] = [];
      for (const raw of snapshot.trees) {
        if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) continue;
        const spIdx = Math.max(0, Math.min(nextSpecies.length - 1, Math.round(raw.speciesIndex)));
        const sp = nextSpecies[spIdx] ?? nextSpecies[0];
        const tSeed = Number.isFinite(raw.seed) ? Math.round(raw.seed) : 101;
        nextTrees.push({
          x: raw.x,
          y: Number.isFinite(raw.y) ? raw.y : sampleSubstrateCpu(baseSubstrate, raw.x, raw.z).height,
          z: raw.z,
          speciesIndex: spIdx,
          height: Number.isFinite(raw.height) ? raw.height : sp.height,
          crownRadius: Number.isFinite(raw.crownRadius) ? raw.crownRadius : sp.crownRadius,
          crownBase: Number.isFinite(raw.crownBase) ? raw.crownBase : sp.crownBase,
          trunkRadius: Number.isFinite(raw.trunkRadius) ? raw.trunkRadius : sp.trunkRadius,
          yaw: Number.isFinite(raw.yaw) ? raw.yaw : 0,
          seed: tSeed,
          ageYears: Number.isFinite(raw.ageYears) ? Math.max(1, Math.round(raw.ageYears)) : 10,
          coppiced: Boolean(raw.coppiced),
          dna: typeof raw.dna === "string" && raw.dna.startsWith("DNA1-") ? raw.dna : encodeDna(speciesToGenome(sp, tSeed)),
          generation: Number.isFinite(raw.generation) ? Math.max(1, Math.round(raw.generation)) : 1,
        });
      }

      speciesList = nextSpecies;
      wildSlotIndices.length = 0;
      wildSlotIndices.push(...nextWildSlots);
      wildSeq = nextWildSlots.length;
      year = Math.max(0, Math.round(Number(snapshot.year) || 0));
      actionSeq = Math.max(0, Math.round(Number(snapshot.actionSeq) || 0));
      if (Number.isFinite(snapshot.foliageRetention)) foliageRetention = clamp01(snapshot.foliageRetention);
      trees = nextTrees;
      manualFlora = Array.isArray(snapshot.manualFlora) ? snapshot.manualFlora.map((mf) => ({ ...mf })) : [];
      mycoPatches = Array.isArray(snapshot.mycoPatches) ? snapshot.mycoPatches.map((mp) => ({ ...mp })) : [];
      recompute(true, true);
      const maxGen = currentMaxGeneration();
      const wildHyb = currentWildHybrids();
      return emitResult({
        ok: true,
        action: "importSnapshot",
        year,
        note: `Imported snapshot (yr ${year}, ${solved.treeCount} trees, F${maxGen}, ${wildHyb} wild hybrids).`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: maxGen,
        wildHybridCount: wildHyb,
      });
    },

    reset() {
      year = 0;
      actionSeq = 0;
      wildSeq = 0;
      wildSlotIndices.length = 0;
      speciesList = (opts.treeSpecies ?? ALL_SPECIES).map((s) => cloneSpecies(s));
      trees = parseTreeRecords(initialSolved.trees, speciesList, baseDnaCache);
      manualFlora = [];
      mycoPatches = [];
      solved = initialSolved;
      return emitResult({
        ok: true,
        action: "reset",
        year: 0,
        note: `Reset stand to Year 0 (${solved.treeCount} trees, ${solved.floraCount} flora).`,
        changedTrees: true,
        changedFlora: true,
        treeCount: solved.treeCount,
        floraCount: solved.floraCount,
        meanShelter: solved.meanShelter,
        maxGeneration: 1,
        wildHybridCount: 0,
      });
    },
  };
}
