// Pass 2 (UE 5.9-inspired Zero-Warping Foliage): 9-species Pacific Northwest
// Cambium 3D-twig old-growth forest (`growthModel: "cambium"`, `look: "real"`,
// `cambium: { joinedForks: false }`) locked 1:1 to pre-baked per-variant `4x4x4`
// SGGX Nanite voxel `.cmesh` crowns (`hero-gorge-trees.cmesh.bin`), sharing a single
// GPU `SO(3)` wind bone buffer (`trees.syncClusterWind`) across `[220 m, 275 m]`,
// plus multi-tier PCG understory (nurse logs, ferns, sedges, wildflowers, epiphytes,
// mossy woodland boulders, Living Fields grass, and drifting forest motes).

import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import {
  BONE_UNSKINNED,
  type ClusterInstanceTransform,
  type ClusterTreeMaterial,
  type ParsedCmesh,
  buildProceduralTreeArchetypeCmeshes,
} from "webgpu-clusters";
import {
  FLORA_SPECIES,
  FLORA_STRIDE,
  type Flora,
  type FloraSpecies,
  createFlora,
} from "webgpu-flora";
import {
  type Grass,
  type GrassMap,
  STARTER_SPECIES,
  type Species as GrassSpecies,
  createGrass,
  speciesMap,
} from "webgpu-grass";
import {
  ROCK_SPECIES,
  ROCK_STRIDE,
  type Rocks,
  createRocks,
} from "webgpu-rocks";
import {
  ALL_SPECIES,
  CLUSTER_BONES_PER_TREE,
  TREE_STRIDE,
  type TreeInstance,
  type TreeSpecies,
  type Trees,
  createTreesAsync,
  leafDayOf,
} from "webgpu-trees";
import {
  type BiomeCanopy,
  type CanopyFields,
  bakeCanopyCpu,
} from "../canopy.ts";
import {
  buildClusterTreeMaterials,
  evalTreeLeanBend,
  packTreeMaterialWord,
} from "../cluster-trees.ts";
import { type BiomeParticles, createBiomeParticles } from "../particles.ts";
import {
  HERO_GORGE_TREE_SPECIES_NAMES,
  unpackHeroGorgeVoxelBundle,
} from "./cambiumVoxelBaker.ts";
import {
  HERO_GORGE_CHAPTERS,
  HERO_GORGE_HALF_M,
  HERO_GORGE_SIZE_M,
  type HeroGorgeDem,
  getHeroGorgeRiverNetwork,
  queryHeroGorgeRiver,
} from "./heroGorgeTerrain.ts";
import { clamp01, fbm2, hash2f, lerp } from "./noise.ts";

export const HERO_GORGE_HANDOFF_START_M = 220;
export const HERO_GORGE_HANDOFF_END_M = 275;
export const HERO_GORGE_TREE_FAR_RANGE_M = 290;
export const HERO_GORGE_MESH_OFFSET = 4;

export interface HeroGorgeForestPlan {
  readonly species: readonly TreeSpecies[];
  readonly treeInstances: readonly TreeInstance[];
  readonly packedTrees: Float32Array;
  readonly floraPacked: Float32Array;
  readonly floraSpecies: readonly FloraSpecies[];
  readonly floraCount: number;
  readonly rocksPacked: Float32Array;
  readonly rockSpecies: readonly (typeof ROCK_SPECIES)[keyof typeof ROCK_SPECIES][];
  readonly rockCount: number;
  readonly grassMap: GrassMap;
  readonly grassSpecies: readonly GrassSpecies[];
  readonly canopyFields: CanopyFields;
}

export interface HeroGorgeForestSystem {
  readonly group: THREE.Group;
  readonly trees: Trees;
  readonly flora: Flora;
  readonly rocks: Rocks;
  readonly grass: Grass;
  readonly particles: BiomeParticles;
  readonly plan: HeroGorgeForestPlan;
  readonly treeAssemblies: readonly ClusterInstanceTransform[];
  readonly treeMaterials: readonly ClusterTreeMaterial[];
  readonly customTreeMeshes: readonly ParsedCmesh[];
  readonly treeCount: number;
  readonly floraCount: number;
  readonly rockCount: number;
  setEnvironment(env: {
    sunDir: THREE.Vector3;
    sunTint: THREE.Vector3;
    shadeTint: THREE.Vector3;
    timeS: number;
    wetness: number;
    snow: number;
  }): void;
  dispose(): void;
}

const hash2 = (x: number, z: number, seed: number): number =>
  hash2f(Math.floor(x * 11.3), Math.floor(z * 11.3), seed);

export function resolveHeroGorgeTreeSpecies(): TreeSpecies[] {
  return HERO_GORGE_TREE_SPECIES_NAMES.map((name) => {
    const sp = ALL_SPECIES.find((s) => s.name === name);
    if (!sp) throw new Error(`Missing PNW species in webgpu-trees: ${name}`);
    return sp;
  });
}

// Module-level cached voxel bundle (`157.7 KB`) so `?cycle=2` rebuilds instantaneously.
let cachedBundlePromise: Promise<ParsedCmesh[]> | null = null;

export function loadHeroGorgeVoxelBundle(): Promise<ParsedCmesh[]> {
  if (cachedBundlePromise) return cachedBundlePromise;
  cachedBundlePromise = (async () => {
    try {
      const url = new URL("./assets/hero-gorge-trees.cmesh.bin", import.meta.url);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      return unpackHeroGorgeVoxelBundle(buf);
    } catch {
      return buildProceduralTreeArchetypeCmeshes();
    }
  })();
  return cachedBundlePromise;
}

const HERO_GORGE_FLORA_LIST: readonly FloraSpecies[] = [
  FLORA_SPECIES.swordFern,        // 0
  FLORA_SPECIES.ladyFern,         // 1
  FLORA_SPECIES.bracken,          // 2
  FLORA_SPECIES.forestSedge,      // 3
  FLORA_SPECIES.foxglove,         // 4
  FLORA_SPECIES.woodAnemone,      // 5
  FLORA_SPECIES.nurseLog,         // 6
  FLORA_SPECIES.tinderConk,       // 7
  FLORA_SPECIES.sulphurShelf,     // 8
  FLORA_SPECIES.climbingIvy,      // 9
  FLORA_SPECIES.beardLichen,      // 10
];

const HERO_GORGE_BENCH_ROCK_SPECIES = [
  ROCK_SPECIES.mossyWoodlandBoulder,
  ROCK_SPECIES.basaltColumnCrag,
] as const;

const HERO_GORGE_GRASS_SPECIES: readonly GrassSpecies[] = [
  STARTER_SPECIES[1], // Mown sward (short meadow turf)
  STARTER_SPECIES[2], // Rough
  STARTER_SPECIES[3], // Deep rough
  STARTER_SPECIES[5], // Hay meadow
];

/**
 * Deterministic ecological forest, understory, mossy boulder, grass & canopy planner
 * run once against the active `HeroGorgeDem`. Zero runtime streaming repacks.
 */
export function planHeroGorgeForest(
  dem: HeroGorgeDem,
  seed: number,
  targetTrees = 5600,
): HeroGorgeForestPlan {
  const species = resolveHeroGorgeTreeSpecies();
  const net = getHeroGorgeRiverNetwork();
  const spIndex = {
    douglas: 0,
    cedar: 1,
    spruce: 2,
    hemlock: 3,
    subalpine: 4,
    alder: 5,
    sycamore: 6,
    sugar: 7,
    willow: 8,
  };

  const treeInstances: TreeInstance[] = [];
  const limit = HERO_GORGE_HALF_M - 85;
  const nrm: [number, number, number] = [0, 1, 0];

  // Clear Chapter 4 sunlit meadow oval & Chapter 5 overlook crest for dramatic vista framing.
  const isMeadowClear = (wx: number, wz: number): boolean => {
    const mdx = (wx - 595) / 86;
    const mdz = (wz + 455) / 62;
    return mdx * mdx + mdz * mdz < 1.0;
  };
  const isOverlookClear = (wx: number, wz: number): boolean =>
    Math.hypot(wx - HERO_GORGE_CHAPTERS[4].anchorX, wz - HERO_GORGE_CHAPTERS[4].anchorZ) < 38;

  // Deterministic jittered grid covering the 2.4 km gorge; lush old-growth along benches & steep fir shoulders.
  const gridStep = 14;
  for (let gz = -limit; gz <= limit; gz += gridStep) {
    for (let gx = -limit; gx <= limit; gx += gridStep) {
      if (treeInstances.length >= targetTrees) break;
      const h0 = hash2(gx * 0.083, gz * 0.071, seed + 17);
      const h1 = hash2(gx * 0.137, gz * 0.113, seed + 31);
      const h2 = hash2(gx * 0.067, gz * 0.149, seed + 53);
      const wx = gx + (h0 - 0.5) * gridStep * 0.88;
      const wz = gz + (h1 - 0.5) * gridStep * 0.88;

      if (dem.sampleWaterY(wx, wz) > -500) continue;
      if (isMeadowClear(wx, wz) || isOverlookClear(wx, wz)) continue;

      const r = queryHeroGorgeRiver(wx, wz, net);
      // Keep immediate river channel and low-altitude wingsuit corridor clear of blocking trunks.
      if (r.edgeDist < 5.5) continue;

      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope > 1.05) continue;

      const elev = dem.sampleHeight(wx, wz);
      const grove = fbm2(wx * 0.0085, wz * 0.0085, seed + 79, 2);
      const nearBench = r.edgeDist < 140;
      const keepProb = slope > 0.78 ? 0.36 : slope > 0.55 ? 0.56 : nearBench ? 0.90 : elev > 145 ? 0.70 : 0.78;
      if (h2 > keepProb * (0.68 + 0.52 * grove)) continue;

      // Ecological species zoning (riparian -> cathedral cedar nave -> subalpine rim)
      let spIdx = spIndex.douglas;
      if (r.edgeDist < 22) {
        spIdx = h0 < 0.34 ? spIndex.alder : h0 < 0.58 ? spIndex.willow : h0 < 0.80 ? spIndex.sycamore : spIndex.cedar;
      } else if (Math.hypot(wx - 595, wz + 455) < 165) {
        spIdx = h0 < 0.36 ? spIndex.sugar : h0 < 0.62 ? spIndex.sycamore : h0 < 0.82 ? spIndex.cedar : spIndex.spruce;
      } else if (elev > 135) {
        spIdx = h0 < 0.44 ? spIndex.subalpine : h0 < 0.78 ? spIndex.hemlock : spIndex.douglas;
      } else if (nearBench && h0 < 0.36) {
        spIdx = spIndex.cedar;
      } else if (nearBench && h0 < 0.58) {
        spIdx = spIndex.spruce;
      } else if (h0 < 0.80) {
        spIdx = spIndex.douglas;
      } else {
        spIdx = spIndex.hemlock;
      }

      const sp = species[spIdx];
      // Monumental old-growth scale on deep alluvial benches & Chapter 2 Cathedral Nave.
      const naveBoost = Math.hypot(wx + 45, wz - 165) < 170 && sp.architecture === "conifer" ? 1.24 : 1.0;
      const elevScale = elev > 155 ? lerp(1.0, 0.72, clamp01((elev - 155) / 110)) : 1.0;
      const sz = (0.76 + h1 * 0.48) * naveBoost * elevScale;

      treeInstances.push({
        x: wx,
        y: elev - 0.18,
        z: wz,
        species: spIdx,
        height: sp.height * sz,
        crownRadius: sp.crownRadius * sz,
        crownBase: sp.crownBase * sz,
        trunkRadius: sp.trunkRadius * sz,
        seed: (seed + Math.floor(h0 * 100000) + treeInstances.length * 37) >>> 0,
      });
    }
  }

  // Pack trees into TREE_STRIDE for CPU canopy shelter map & VSM transmittance.
  const packedTrees = new Float32Array(treeInstances.length * TREE_STRIDE);
  for (let i = 0; i < treeInstances.length; i++) {
    const t = treeInstances[i];
    const sp = species[t.species];
    const o = i * TREE_STRIDE;
    packedTrees[o] = t.x;
    packedTrees[o + 1] = t.y;
    packedTrees[o + 2] = t.z;
    packedTrees[o + 3] = t.species;
    packedTrees[o + 4] = t.height ?? sp.height;
    packedTrees[o + 5] = t.crownRadius ?? sp.crownRadius;
    packedTrees[o + 6] = t.crownBase ?? sp.crownBase;
    packedTrees[o + 7] = t.trunkRadius ?? sp.trunkRadius;
    packedTrees[o + 8] = t.seed ?? 0;
  }

  // Bake coarse 6 m CPU canopy shelter map across 2.4 km gorge (401x401 = super fast ~20 ms, rich duff & shade!).
  const canopyFields = bakeCanopyCpu({
    bounds: { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, width: HERO_GORGE_SIZE_M, depth: HERO_GORGE_SIZE_M },
    cell: 6,
    trees: packedTrees,
    species,
  });

  // Pack multi-tier PCG old-growth understory (`webgpu-flora`: ferns, sedges, nurse logs, flowers, epiphytes).
  const floraList: number[] = [];
  const pushFlora = (x: number, y: number, z: number, spIdx: number, scale: number, yaw: number, tilt: number, fSeed: number) => {
    floraList.push(x, y, z, spIdx, scale, yaw, tilt, fSeed);
  };

  // Focus dense hero flora around the 5 chapters & alluvial river benches (0..180 m around flight loop).
  const benchStep = 6.8;
  for (let gz = -860; gz <= 740; gz += benchStep) {
    for (let gx = -760; gx <= 920; gx += benchStep) {
      if (floraList.length / FLORA_STRIDE >= 4400) break;
      const h0 = hash2(gx * 0.17, gz * 0.13, seed + 503);
      const h1 = hash2(gx * 0.23, gz * 0.19, seed + 521);
      const wx = gx + (h0 - 0.5) * benchStep * 0.9;
      const wz = gz + (h1 - 0.5) * benchStep * 0.9;
      if (dem.sampleWaterY(wx, wz) > -500) continue;
      const r = queryHeroGorgeRiver(wx, wz, net);
      if (r.edgeDist < 0.8 || r.edgeDist > 92) continue;
      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope > 0.55) continue;

      const elev = dem.sampleHeight(wx, wz);
      const yaw = h0 * Math.PI * 2;
      if (r.edgeDist < 6.5) {
        // Riparian forest sedge & damp bank ferns
        const sp = h1 < 0.68 ? 3 /* forestSedge */ : 1 /* ladyFern */;
        pushFlora(wx, elev - 0.05, wz, sp, 0.9 + h0 * 0.55, yaw, (h1 - 0.5) * 0.15, Math.floor(h0 * 99999));
      } else if (isMeadowClear(wx, wz)) {
        // Wildflower drifts in Chapter 4 sunlit meadow
        if (h0 < 0.36) {
          const sp = h1 < 0.55 ? 4 /* foxglove */ : 5 /* woodAnemone */;
          pushFlora(wx, elev - 0.04, wz, sp, 0.85 + h1 * 0.45, yaw, (h0 - 0.5) * 0.1, Math.floor(h1 * 99999));
        }
      } else {
        // Lush conifer-shade sword fern, lady fern & bracken carpet
        const sp = h1 < 0.46 ? 0 /* swordFern */ : h1 < 0.72 ? 1 /* ladyFern */ : h1 < 0.90 ? 2 /* bracken */ : 5 /* woodAnemone */;
        pushFlora(wx, elev - 0.04, wz, sp, 0.95 + h0 * 0.65, yaw, (h1 - 0.5) * 0.18, Math.floor(h0 * 99999));
      }
    }
  }

  // Add monumental mossy fallen `nurseLog` trunks on alluvial benches & Chapter 2 Cathedral Nave.
  let nurseCount = 0;
  for (let i = 0; i < treeInstances.length && nurseCount < 42; i += 23) {
    const t = treeInstances[i];
    const r = queryHeroGorgeRiver(t.x, t.z, net);
    if (r.edgeDist < 8 || r.edgeDist > 68) continue;
    const h0 = hash2(t.x * 0.31, t.z * 0.31, seed + 613);
    const lx = t.x + (h0 - 0.5) * 10;
    const lz = t.z + (hash2(t.z * 0.27, t.x * 0.27, seed + 617) - 0.5) * 10;
    if (dem.sampleWaterY(lx, lz) > -500) continue;
    pushFlora(lx, dem.sampleHeight(lx, lz) - 0.08, lz, 6 /* nurseLog */, 1.15 + h0 * 0.65, h0 * Math.PI * 2, 0.05, 70000 + nurseCount * 19);
    nurseCount++;
  }

  // Add trunk epiphytes (`tinderConk`, `sulphurShelf`, `climbingIvy`, `beardLichen`) on real conifer/alder trunks near the river!
  let epiCount = 0;
  for (let i = 0; i < treeInstances.length && epiCount < 240; i += 9) {
    const t = treeInstances[i];
    const r = queryHeroGorgeRiver(t.x, t.z, net);
    if (r.edgeDist > 52) continue;
    const sp = species[t.species];
    const h0 = hash2(t.x * 0.43, t.z * 0.43, seed + 709);
    const ang = h0 * Math.PI * 2;
    const attachR = Math.max(0.18, (t.trunkRadius ?? sp.trunkRadius) * 0.85);
    const ex = t.x + Math.cos(ang) * attachR;
    const ez = t.z + Math.sin(ang) * attachR;
    const ey = t.y + (sp.architecture === "conifer" ? 2.4 + h0 * 5.2 : 1.6 + h0 * 2.8);
    const eSp = h0 < 0.28 ? 7 /* tinderConk */ : h0 < 0.52 ? 8 /* sulphurShelf */ : h0 < 0.78 ? 9 /* climbingIvy */ : 10 /* beardLichen */;
    pushFlora(ex, ey, ez, eSp, 0.9 + h0 * 0.55, ang, 0, 80000 + epiCount * 13);
    epiCount++;
  }

  const floraPacked = new Float32Array(floraList);
  const floraCount = Math.floor(floraPacked.length / FLORA_STRIDE);

  // Pack mossy woodland boulders (`webgpu-rocks`) seated on alluvial forest benches.
  const rockList: number[] = [];
  for (let i = 0; i < 420; i++) {
    const h0 = hash2(i * 1.13, i * 0.71, seed + 823);
    const h1 = hash2(i * 0.67, i * 1.37, seed + 829);
    const pt = net.main[Math.min(net.main.length - 1, Math.floor(h0 * net.main.length))];
    const sgn = (i & 1) === 0 ? 1 : -1;
    const distOff = pt.halfWidth + 4.5 + h1 * 48;
    const rx = pt.x - pt.tz * sgn * distOff;
    const rz = pt.z + pt.tx * sgn * distOff;
    if (Math.abs(rx) > HERO_GORGE_HALF_M - 80 || Math.abs(rz) > HERO_GORGE_HALF_M - 80) continue;
    if (dem.sampleWaterY(rx, rz) > -500) continue;
    const ry = dem.sampleHeight(rx, rz);
    const spIdx = h0 > 0.35 ? 0 /* mossyWoodlandBoulder */ : 1 /* basaltColumnCrag */;
    const heightM = 0.85 + h1 * 1.95;
    const radM = heightM * (0.95 + h0 * 0.55);
    rockList.push(rx, ry - heightM * 0.16, rz, spIdx, heightM, radM, h0 * Math.PI * 2, 90000 + i * 29);
  }
  const rocksPacked = new Float32Array(rockList);
  const rockCount = Math.floor(rocksPacked.length / ROCK_STRIDE);

  // Build grass species map (256x256 over 2.4 km = ~9.4 m/cell) populating sunny meadow, benches & glades.
  const gNx = 192;
  const gCell = HERO_GORGE_SIZE_M / gNx;
  const gIds = new Uint8Array(gNx * gNx).fill(255);
  for (let iz = 0; iz < gNx; iz++) {
    const wz = -HERO_GORGE_HALF_M + (iz + 0.5) * gCell;
    for (let ix = 0; ix < gNx; ix++) {
      const wx = -HERO_GORGE_HALF_M + (ix + 0.5) * gCell;
      if (dem.sampleWaterY(wx, wz) > -500) continue;
      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope > 0.44) continue;
      const idx = iz * gNx + ix;
      if (isMeadowClear(wx, wz)) {
        gIds[idx] = fbm2(wx * 0.04, wz * 0.04, seed + 911, 2) > 0.48 ? 3 /* Hay meadow */ : 1 /* Rough */;
      } else {
        const r = queryHeroGorgeRiver(wx, wz, net);
        if (r.edgeDist < 68) {
          gIds[idx] = r.edgeDist < 18 ? 2 /* Deep rough */ : 0 /* Mown sward/short turf */;
        } else if (slope < 0.28) {
          gIds[idx] = 1;
        }
      }
    }
  }
  const grassMap: GrassMap = { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, nx: gNx, nz: gNx, cell: gCell, ids: gIds };

  return {
    species,
    treeInstances,
    packedTrees,
    floraPacked,
    floraSpecies: HERO_GORGE_FLORA_LIST,
    floraCount,
    rocksPacked,
    rockSpecies: HERO_GORGE_BENCH_ROCK_SPECIES,
    rockCount,
    grassMap,
    grassSpecies: HERO_GORGE_GRASS_SPECIES,
    canopyFields,
  };
}

/**
 * Build 1:1 synchronized `ClusterInstanceTransform[]` records (1 trunk + 1 exact per-variant
 * Cambium `4x4x4` SGGX voxel crown per tree) locked to `trees.plan` row indices so
 * `boneBase = treeIdx * CLUSTER_BONES_PER_TREE` stays in exact GPU `SO(3)` lockstep.
 */
export function buildHeroGorgeTreeAssemblies(
  trees: Pick<Trees, "plan">,
  species: readonly TreeSpecies[],
  customMeshesCount: number,
  meshOffset = HERO_GORGE_MESH_OFFSET,
): ClusterInstanceTransform[] {
  const placements = trees.plan.placements;
  const variants = trees.plan.variants;
  const out: ClusterInstanceTransform[] = [];

  // Map each `trees.plan.variants` index -> species-local shape rank (0, 1, 2) matching `hero-gorge-trees.cmesh.bin`!
  const hasFullBundle = customMeshesCount >= 2 + species.length * 3;
  const spCounts = new Int32Array(species.length);
  const variantToCrownOffset = new Int32Array(variants.length);
  for (let v = 0; v < variants.length; v++) {
    const spIdx = variants[v].species;
    const rank = Math.min(2, spCounts[spIdx]++);
    variantToCrownOffset[v] = hasFullBundle ? 2 + spIdx * 3 + rank : 3 + (spIdx < 5 ? 0 : 2);
  }

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const variant = variants[p.variant];
    if (!variant) continue;
    const spIdx = variant.species;
    const sp = species[spIdx];
    if (!sp) continue;

    const h = Math.max(1.2, p.size.height);
    const crownBase = Math.max(0, Math.min(h * 0.9, p.size.crownBase));
    const crownH = Math.max(0.6, h - crownBase);
    const crownR = Math.max(0.45, p.size.crownRadius);
    const trunkR = Math.max(0.06, p.size.trunkRadius);
    const mirror = p.mirror < 0 ? -1 : 1;
    const yawC = Math.cos(p.yaw);
    const yawS = Math.sin(p.yaw);

    const leanBaseY = evalTreeLeanBend(crownBase, crownBase);
    const lx = p.leanX * leanBaseY;
    const lz = p.leanZ * leanBaseY;
    const crownX = p.x + lx * yawC + lz * yawS;
    const crownZ = p.z + lz * yawC - lx * yawS;

    const matWord = packTreeMaterialWord(spIdx, p.tint[0], p.tint[1], p.tint[2]);
    const boneBase = i * CLUSTER_BONES_PER_TREE;
    const isConifer = sp.architecture === "conifer";
    const trunkSlot = isConifer ? 0 : 1;

    // 1. Watertight wood trunk sheared identically to `webgpu-trees` C1 J-curve lean.
    const trunkH = isConifer ? h * 0.88 : Math.min(h * 0.72, crownBase + crownH * 0.38);
    const leanTopY = evalTreeLeanBend(trunkH, crownBase);
    const txTop = p.leanX * leanTopY * yawC + p.leanZ * leanTopY * yawS;
    const tzTop = p.leanZ * leanTopY * yawC - p.leanX * leanTopY * yawS;
    const trunkYaw = mirror < 0 ? p.yaw + Math.PI : p.yaw;
    const tc = Math.cos(trunkYaw);
    const ts = Math.sin(trunkYaw);
    out.push({
      x: p.x,
      y: p.y,
      z: p.z,
      matrix: [
        tc * trunkR, 0, -ts * trunkR, 0,
        txTop, trunkH, tzTop, 0,
        ts * trunkR, 0, tc * trunkR, 0,
        p.x, p.y, p.z, 1,
      ],
      meshId: meshOffset + trunkSlot,
      boneBase,
      socketBoneIdx: 0,
      maxBoneDisp: h * 0.14,
      materialId: matWord,
    });

    // 2. Per-variant Cambium 4x4x4 SGGX voxel crown (already normalized Y in [0,1], X/Z in [-1,1]).
    out.push({
      x: crownX,
      y: p.y + crownBase,
      z: crownZ,
      scale: [crownR * mirror, crownH, crownR],
      yaw: p.yaw,
      meshId: meshOffset + variantToCrownOffset[p.variant],
      boneBase,
      socketBoneIdx: BONE_UNSKINNED,
      maxBoneDisp: h * 0.14,
      materialId: matWord,
    });
  }

  return out;
}

/** Create the full zero-warping Cambium forest + per-variant SGGX voxel bundle + PCG understory. */
export async function createHeroGorgeForest(opts: {
  dem: HeroGorgeDem;
  seed: number;
  canopy: BiomeCanopy;
  heightSource: import("webgpu-grass").HeightSource;
  groundSample: (xz: THREE.Node<"vec2">) => { height: THREE.Node<"float">; normal: THREE.Node<"vec3"> };
  groundHeightTex: (xz: THREE.Node<"vec2">) => THREE.Node<"float">;
  treeSunAt3d: (at: THREE.Node<"vec3">, n: THREE.Node<"vec3">) => THREE.Node<"float">;
  woodSunAt3d: (at: THREE.Node<"vec3">, n: THREE.Node<"vec3">) => THREE.Node<"float">;
  floraSunAt3d: (at: THREE.Node<"vec3">, n: THREE.Node<"vec3">) => THREE.Node<"float">;
  rockSunAt: (xz: THREE.Node<"vec2">) => THREE.Node<"float">;
  air: (col: THREE.Node<"vec3">, at: THREE.Node<"vec3">) => THREE.Node<"vec3">;
  scans?: boolean;
  targetTrees?: number;
}): Promise<HeroGorgeForestSystem> {
  const { dem, seed, canopy } = opts;
  const scansEnabled = opts.scans !== false;

  const [plan, customTreeMeshes] = await Promise.all([
    Promise.resolve().then(() => planHeroGorgeForest(dem, seed, opts.targetTrees ?? 5600)),
    loadHeroGorgeVoxelBundle(),
  ]);

  // Update real CPU canopy shelter/duff/mycorrhiza map so CBT, outer terrain, grass & flora share exact canopy shade!
  canopy.update(plan.canopyFields, 0.24);

  const trees = await createTreesAsync(
    {
      trees: plan.treeInstances,
      species: plan.species,
      growthModel: "cambium",
      cambium: { joinedForks: false },
      look: "real",
      scans: scansEnabled ? {} : false,
      variants: { shapes: 3, seeds: 1, stands: false },
      world: {
        ground: opts.groundHeightTex,
        sun: opts.rockSunAt,
        sun3d: (at) => opts.treeSunAt3d(at, vec3(0, 1, 0)),
        woodSun: opts.woodSunAt3d,
        air: opts.air,
      },
    },
    { cache: true },
  );

  trees.detail.farMode = "voxels";
  trees.detail.windMode = "skeleton";
  trees.detail.occlusion = "depth";
  trees.detail.range = HERO_GORGE_TREE_FAR_RANGE_M;
  trees.setVoxelHandoff(HERO_GORGE_HANDOFF_START_M, HERO_GORGE_HANDOFF_END_M);
  trees.style.bark = 1.45;
  trees.style.moss = 0.72;
  trees.style.through = 0.85;
  trees.style.selfShade = 0.82;

  const treeAssemblies = buildHeroGorgeTreeAssemblies(
    trees,
    plan.species,
    customTreeMeshes.length,
    HERO_GORGE_MESH_OFFSET,
  );
  const rawTreeMaterials = buildClusterTreeMaterials(
    plan.species,
    plan.species.map((_, idx) => idx),
    leafDayOf(trees.environment),
  );
  // Gently deepen pale riparian willow/alder SGGX albedo so voxel crowns harmonize with dark mossy riverbanks.
  const treeMaterials = rawTreeMaterials.map((m, idx) =>
    idx === 8 || idx === 5
      ? {
          ...m,
          leafColor: [m.leafColor[0] * 0.68, m.leafColor[1] * 0.74, m.leafColor[2] * 0.62] as [number, number, number],
          throughTint: [m.throughTint[0] * 0.78, m.throughTint[1] * 0.84, m.throughTint[2] * 0.68] as [number, number, number],
        }
      : m,
  );

  // Understory flora (`webgpu-flora`: nurse logs, ferns, sedges, wildflowers, epiphytes)
  const flora = createFlora({
    instances: plan.floraPacked,
    species: plan.floraSpecies,
    look: "real",
    scans: scansEnabled,
    capacity: Math.max(2048, plan.floraCount + 256),
    world: {
      height: opts.groundSample,
      sun: opts.rockSunAt,
      sun3d: opts.floraSunAt3d,
      sky: (xz) => canopy.skyAt(xz),
      tint: (xz) => canopy.tintAt(xz),
      air: opts.air,
    },
  });

  // Mossy woodland bench boulders (`webgpu-rocks`)
  const rocks = createRocks({
    instances: plan.rocksPacked,
    species: plan.rockSpecies,
    scans: scansEnabled,
    world: {
      ground: opts.groundHeightTex,
      sun: opts.rockSunAt,
      sky: (xz) => canopy.skyAt(xz),
      tint: (xz) => canopy.tintAt(xz),
      air: opts.air,
    },
  });
  rocks.environment.moss = 1.05;
  rocks.environment.lichen = 0.25;

  // Living Fields grass (`webgpu-grass`, 4 curated species <= 16 cap)
  const gMapSource = speciesMap(plan.grassMap, plan.grassSpecies.length);
  const grass = createGrass({
    species: plan.grassSpecies,
    map: gMapSource,
    height: opts.heightSource,
    livingFields: true,
    world: {
      sun: opts.rockSunAt,
      shelter: (xz) => canopy.shelterAt(xz),
      sky: (xz) => canopy.skyAt(xz),
      tint: (xz) => canopy.tintAt(xz),
      light: (xz) => canopy.lightAt(xz),
      air: opts.air,
    },
  });
  grass.look.amount = 0.92;

  // Ambient drifting forest motes (pollen, needles, valley mist particles)
  const particles = createBiomeParticles({ recipeId: "coastRedwood" });

  const group = new THREE.Group();
  group.name = "hero-gorge-forest";
  group.add(trees.object, flora.object, rocks.object, grass.object, particles.object);

  return {
    group,
    trees,
    flora,
    rocks,
    grass,
    particles,
    plan,
    treeAssemblies,
    treeMaterials,
    customTreeMeshes,
    treeCount: plan.treeInstances.length,
    floraCount: plan.floraCount,
    rockCount: plan.rockCount,
    setEnvironment(env) {
      trees.environment.sun.copy(env.sunDir);
      trees.environment.sunTint.copy(env.sunTint);
      trees.environment.shadeTint.copy(env.shadeTint);
      trees.environment.wetness = env.wetness;
      trees.environment.snow = env.snow;
      trees.environment.wind.set(-2.4, 0, -0.7);

      flora.environment.sun.copy(env.sunDir);
      flora.environment.sunTint.copy(env.sunTint);
      flora.environment.shadeTint.copy(env.shadeTint);
      flora.environment.wetness = env.wetness;
      flora.environment.snow = env.snow;
      flora.environment.wind.set(-1.6, 0, -0.5);

      rocks.environment.sun.copy(env.sunDir);
      rocks.environment.sunTint.copy(env.sunTint);
      rocks.environment.shadeTint.copy(env.shadeTint);
      rocks.environment.wetness = env.wetness;
      rocks.environment.snow = env.snow;

      grass.environment.sun.copy(env.sunDir);
      grass.environment.sunTint.copy(env.sunTint);
      grass.environment.shadeTint.copy(env.shadeTint);
      grass.environment.wind.set(-2.2, 0, -0.6);
      grass.look.wet = env.wetness;
    },
    dispose() {
      trees.dispose();
      flora.dispose();
      rocks.dispose();
      grass.dispose();
      gMapSource.dispose();
      particles.dispose();
    },
  };
}
