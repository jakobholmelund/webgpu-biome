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
  CAMBIUM_CONIFER_Y_SCALE,
  HERO_GORGE_TREE_SPECIES_NAMES,
  unpackHeroGorgeVoxelBundle,
} from "./cambiumVoxelBaker.ts";
import { queryHeroGorgeFlightCorridor } from "./heroGorgeFlight.ts";
import {
  HERO_GORGE_CHAPTERS,
  HERO_GORGE_HALF_M,
  HERO_GORGE_SIZE_M,
  type HeroGorgeDem,
  getHeroGorgeRiverNetwork,
  queryHeroGorgeRiver,
  HERO_GORGE_NARROWS,
} from "./heroGorgeTerrain.ts";
import { clamp01, fbm2, hash2f, lerp } from "./noise.ts";

export const HERO_GORGE_HANDOFF_START_M = 220;
export const HERO_GORGE_HANDOFF_END_M = 275;
export const HERO_GORGE_TREE_FAR_RANGE_M = 2600;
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
    if (name === "Red alder")
      return { ...sp, barkColor: "#544f48", barkPale: 0.04, leafColor: "#3f632b", leafColors: ["#395b26", "#446a2f", "#4c7134"] };
    if (name === "Sycamore maple")
      return { ...sp, barkColor: "#6c5d4e", barkPale: 0.05, leafColor: "#476b2f", leafColors: ["#406229", "#4c7233", "#567b38"] };
    if (name === "Sugar maple")
      return { ...sp, leafColor: "#4d7132", leafColors: ["#45682c", "#527736", "#5c803b"] };
    if (name === "White willow")
      return { ...sp, barkColor: "#575046", barkPale: 0.0, leafColor: "#486b31", leafColors: ["#41632b", "#4d7134", "#557939"] };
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
  STARTER_SPECIES[2], // Rough (wild riverbank turf, #447a33)
  STARTER_SPECIES[3], // Deep rough (dense forest bank sedge/grass, #3a6a2e)
  { ...STARTER_SPECIES[3], name: "Gorge bank grass", height: 0.28, color: "#3c692c", dry: 0.04 },
  { ...STARTER_SPECIES[5], name: "Pacific meadow grass", height: 0.42, color: "#4d7533", seedTint: [1.16, 1.14, 0.88], dry: 0.05 },
];

/**
 * Deterministic ecological forest, understory, mossy boulder, grass & canopy planner
 * run once against the active `HeroGorgeDem`. Zero runtime streaming repacks.
 */
export function planHeroGorgeForest(
  dem: HeroGorgeDem,
  seed: number,
  targetTrees = 13800,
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
  // Keep the view and the flight's way open between the walls of the Ch 1 rapids.
  const isNarrowsClear = (wx: number, wz: number): boolean =>
    Math.hypot(wx - HERO_GORGE_NARROWS.x, wz - HERO_GORGE_NARROWS.z) < 32;

  // Visible steep hillside & flanking upper-ridge backdrop zones verified by camera raycast:
  //   Zone A: Ch 4 `mapleMeadowConfluence` upper-left & back amphitheater (z=-517..160)
  //   Zone B: Ch 5 `gorgeRimOverlook` central peninsula steep face
  //   Zone C: Ch 2 `cathedralCedarNave` far backdrop ridge
  //   Zone D/E: Ch 5 flanking upper-left & upper-right ridges
  const inVistaSteepBackdrop = (wx: number, wz: number): boolean =>
    (wx >= 540 && wx <= 1140 && wz >= -880 && wz <= 160) ||
    Math.hypot(wx - 175, wz - 225) < 255 ||
    (wx >= -30 && wx <= 500 && wz >= 245 && wz <= 560) ||
    (wx >= -680 && wx <= -40 && wz >= -520 && wz <= 260) ||
    (wx >= 360 && wx <= 920 && wz >= -420 && wz <= 420);
  // Calm/bench river reaches where leaning water-edge riparian trees & overhanging sedge frame the meniscus
  const inHeroBankReach = (wx: number, wz: number): boolean =>
    (wz > 140 && wz < 340) ||
    (wx > 340 && wx < 445 && wz > -95 && wz < 55) ||
    (wx > 485 && wx < 710 && wz > -515 && wz < -410);

  // Deterministic corridor- & chapter-prioritized old-growth planner covering the full 2.4 km gorge!
  // Collect all valid sites first (never stop in raster order, which starved the southern half of the map),
  // then keep the highest-priority `targetTrees` covering every chapter bench, canyon wall, and vista ridge.
  interface TreeCand {
    inst: TreeInstance;
    score: number;
  }
  const candidates: TreeCand[] = [];
  const gridStep = 7.7;
  for (let gz = -limit; gz <= limit; gz += gridStep) {
    for (let gx = -limit; gx <= limit; gx += gridStep) {
      const h0 = hash2(gx * 0.083, gz * 0.071, seed + 17);
      const h1 = hash2(gx * 0.137, gz * 0.113, seed + 31);
      const h2 = hash2(gx * 0.067, gz * 0.149, seed + 53);
      const wx = gx + (h0 - 0.5) * gridStep * 0.90;
      const wz = gz + (h1 - 0.5) * gridStep * 0.90;

      if (dem.sampleWaterY(wx, wz) > -500) continue;
      if (isMeadowClear(wx, wz) || isOverlookClear(wx, wz) || isNarrowsClear(wx, wz)) continue;

      const r = queryHeroGorgeRiver(wx, wz, net);
      const inHeroBank = inHeroBankReach(wx, wz);
      // Keep immediate river channel and the 35 m-wide flight corridor glade clear of blocking trunks,
      // while allowing riparian alders/willows closer to calm bench shorelines in Chapters 2/3/4.
      if (r.edgeDist < (inHeroBank ? 2.4 : 5.5)) continue;
      const corrDist = queryHeroGorgeFlightCorridor(wx, wz).dist;
      if (corrDist < 17.5) continue;

      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      const inBackdrop = inVistaSteepBackdrop(wx, wz);
      if (slope > (inBackdrop ? 1.92 : 1.62)) continue;

      const elev = dem.sampleHeight(wx, wz);
      const grove = fbm2(wx * 0.0085, wz * 0.0085, seed + 79, 2);
      const groveCluster = fbm2(wx * 0.015, wz * 0.015, seed + 193, 2);
      const nearBench = r.edgeDist < 185;
      const inNearGlade = r.edgeDist < 28 || corrDist < 42;
      const ridgeOpen = 1.0;
      const keepProb = inNearGlade
        ? (inHeroBank && r.edgeDist < 6.5 ? 0.54 : 0.31)
        : inBackdrop
          ? 0.94
          : slope > 1.18
            ? 0.72
            : r.edgeDist < 215
              ? 0.90 * ridgeOpen
              : 0.88 * ridgeOpen;
      if (inNearGlade) {
        if (h2 > keepProb * (0.82 + 0.36 * grove)) continue;
      } else if (!inBackdrop && h2 > keepProb * (0.78 + 0.38 * grove + 0.22 * groveCluster)) {
        continue;
      } else if (inBackdrop && h2 > keepProb * (0.94 + 0.22 * grove)) {
        continue;
      }

      // Ecological species zoning (riparian -> cathedral cedar nave -> subalpine rim)
      let spIdx = spIndex.douglas;
      if (slope > 1.15) {
        spIdx = h0 < 0.42 ? spIndex.douglas : h0 < 0.76 ? spIndex.hemlock : spIndex.subalpine;
      } else if (r.edgeDist < 22) {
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
      // Wild old-growth age, height & crown-aspect hierarchy: emergent veterans, mid-canopy & young understory.
      const naveBoost = Math.hypot(wx + 45, wz - 165) < 170 && sp.architecture === "conifer" ? 1.24 : 1.0;
      const elevScale = elev > 155 ? lerp(1.0, 0.88, clamp01((elev - 155) / 110)) : 1.0;
      const cliffScale = slope > 1.18 ? (inBackdrop ? 0.90 : 0.82) : 1.0;
      const farRidgeBoost = !inNearGlade && r.edgeDist >= 200 && sp.architecture === "conifer" ? 1.12 : 1.0;
      const isVeteran = (spIdx === spIndex.douglas || spIdx === spIndex.cedar) && h2 < 0.14 && slope < 0.55;
      const isSapling = (spIdx === spIndex.hemlock || spIdx === spIndex.subalpine) && h2 > 0.74;
      const szBase = isVeteran ? 1.42 + h1 * 0.14 : isSapling ? 0.56 + h1 * 0.14 : 0.72 + h1 * 0.52;
      const sz = szBase * naveBoost * elevScale * cliffScale * farRidgeBoost;
      const uplandCrownBoost = !inNearGlade && r.edgeDist >= 75 && sp.architecture === "conifer" ? 1.15 : 1.0;
      const crownAspect =
        (inBackdrop && sp.architecture === "conifer"
          ? 1.22 + h2 * 0.38
          : !inNearGlade && sp.architecture === "conifer"
            ? (r.edgeDist >= 200 ? 1.16 + h2 * 0.38 : 1.04 + h2 * 0.36)
            : 0.86 + h2 * 0.28) * uplandCrownBoost;
      const crownR = sp.crownRadius * sz * crownAspect;
      if (corrDist < crownR + (r.edgeDist < 8.5 ? 5.2 : 3.2)) continue;

      // Balanced non-starving vista priority score covering river glades, peninsula face & far backdrop ridges.
      let minChDist = Infinity;
      for (const ch of HERO_GORGE_CHAPTERS) {
        const d = Math.hypot(wx - ch.anchorX, wz - ch.anchorZ);
        if (d < minChDist) minChDist = d;
      }
      const inPeninsulaOrMeadowBackdrop = inBackdrop ? -28 : 0;
      const score =
        Math.min(r.edgeDist, 230) * 0.52 +
        Math.min(minChDist, 310) * 0.44 +
        inPeninsulaOrMeadowBackdrop +
        h1 * 220;

      candidates.push({
        inst: {
          x: wx,
          y: elev,
          z: wz,
          species: spIdx,
          height: sp.height * sz,
          crownRadius: crownR,
          crownBase: sp.crownBase * sz,
          trunkRadius: sp.trunkRadius * sz,
          ownRoots: slope < 0.24,
          seed: (seed + Math.floor(h0 * 100000) + candidates.length * 37) >>> 0,
        },
        score,
      });
    }
  }

  // Targeted gentle infill across steep bare pockets and Ch 5 flanking upper ridges.
  const infillBoxes: ReadonlyArray<[number, number, number, number, number, number]> = [
    [660, -620, 960, -310, 30, 0.72],  // Zone A core: Ch 4 upper-left visible hillside
    [0, 50, 350, 400, 30, 0.72],       // Zone B core: Ch 5 peninsula steep face
    [10, 340, 430, 520, 30, 0.72],     // Zone C core: Ch 2 far backdrop ridge
    [-680, -520, -40, 260, 70, 0.25],  // Zone D: Ch 5 upper-left flanking ridge
    [360, -420, 920, 420, 70, 0.25],   // Zone E: Ch 5 upper-right flanking ridge
  ];
  for (let bIdx = 0; bIdx < infillBoxes.length; bIdx++) {
    const [bx0, bz0, bx1, bz1, minEdgeDist, minSlope] = infillBoxes[bIdx];
    const xStart = Math.max(-limit, bx0);
    const xEnd = Math.min(limit, bx1);
    const zStart = Math.max(-limit, bz0);
    const zEnd = Math.min(limit, bz1);
    for (let gz = zStart; gz <= zEnd; gz += gridStep * 1.15) {
      for (let gx = xStart; gx <= xEnd; gx += gridStep * 1.15) {
        const hx = gx + gridStep * 0.5;
        const hz = gz + gridStep * 0.5;
        const h0 = hash2(hx * 0.091 + bIdx * 3.1, hz * 0.079, seed + 251);
        const h1 = hash2(hx * 0.127, hz * 0.103 + bIdx * 2.3, seed + 263);
        const h2 = hash2(hx * 0.073, hz * 0.157, seed + 277);
        const wx = hx + (h0 - 0.5) * gridStep * 0.65;
        const wz = hz + (h1 - 0.5) * gridStep * 0.65;
        if (!inVistaSteepBackdrop(wx, wz)) continue;
        if (Math.abs(wx) > limit || Math.abs(wz) > limit) continue;
        if (dem.sampleWaterY(wx, wz) > -500) continue;
        if (isMeadowClear(wx, wz) || isOverlookClear(wx, wz) || isNarrowsClear(wx, wz)) continue;
        const r = queryHeroGorgeRiver(wx, wz, net);
        if (r.edgeDist < minEdgeDist) continue;
        dem.sampleNormal(wx, wz, nrm);
        const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
        if (slope < minSlope || slope > 1.92) continue;
        const elev = dem.sampleHeight(wx, wz);
        const spIdx = h0 < 0.46 ? spIndex.douglas : h0 < 0.78 ? spIndex.hemlock : h0 < 0.90 ? spIndex.cedar : spIndex.subalpine;
        const sp = species[spIdx];
        const sz = (0.78 + h1 * 0.48) * (slope > 1.25 ? 0.88 : 1.0);
        const crownR = sp.crownRadius * sz * (1.24 + h2 * 0.36);
        const corrDist = queryHeroGorgeFlightCorridor(wx, wz).dist;
        if (corrDist < crownR + 3.0) continue;
        let minChDist = Infinity;
        for (const ch of HERO_GORGE_CHAPTERS) {
          const d = Math.hypot(wx - ch.anchorX, wz - ch.anchorZ);
          if (d < minChDist) minChDist = d;
        }
        const score = Math.min(r.edgeDist, 230) * 0.52 + Math.min(minChDist, 310) * 0.44 + h1 * 220 - 32;
        candidates.push({
          inst: {
            x: wx,
            y: elev,
            z: wz,
            species: spIdx,
            height: sp.height * sz,
            crownRadius: crownR,
            crownBase: sp.crownBase * sz,
            trunkRadius: sp.trunkRadius * sz,
            ownRoots: false,
            seed: (seed + Math.floor(h0 * 100000) + candidates.length * 41) >>> 0,
          },
          score,
        });
      }
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  const keepCount = Math.min(targetTrees, candidates.length);
  for (let i = 0; i < keepCount; i++) {
    treeInstances.push(candidates[i].inst);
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

  // Bake coarse 8 m CPU canopy shelter map across 2.4 km gorge (301x301 = fast ~25 ms for 15k trees).
  const canopyFields = bakeCanopyCpu({
    bounds: { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, width: HERO_GORGE_SIZE_M, depth: HERO_GORGE_SIZE_M },
    cell: 8,
    trees: packedTrees,
    species,
  });

  // Pack multi-tier PCG old-growth understory (`webgpu-flora`: ferns, sedges, nurse logs, flowers, epiphytes).
  const floraList: number[] = [];
  const pushFlora = (x: number, y: number, z: number, spIdx: number, scale: number, yaw: number, tilt: number, fSeed: number) => {
    floraList.push(x, y, z, spIdx, scale, yaw, tilt, fSeed);
  };
  const isNearChapterEye = (wx: number, wz: number): boolean => {
    for (const ch of HERO_GORGE_CHAPTERS) {
      if (Math.hypot(wx - ch.anchorX, wz - ch.anchorZ) < 6.5) return true;
    }
    return false;
  };
  const FLORA_CAP = 9600;

  // 1) Evenly distribute lush clustered river-corridor micro-habitats along ALL `net.main` stations!
  // (Iterating the river centerline guarantees upstream, Cedar Nave, Weir Pool & Meadow all get dense carpets.)
  for (let sIdx = 2; sIdx < net.main.length - 2 && floraList.length / FLORA_STRIDE < 6900; sIdx++) {
    const pt = net.main[sIdx];
    const inHeroVista = HERO_GORGE_CHAPTERS.slice(0, 4).some((ch) => Math.hypot(pt.x - ch.anchorX, pt.z - ch.anchorZ) < 130);
    const groupsPerSide = inHeroVista ? 5 : 3;
    for (const sgn of [-1, 1]) {
      const nx = -pt.tz * sgn;
      const nz = pt.tx * sgn;
      for (let g = 0; g < groupsPerSide && floraList.length / FLORA_STRIDE < 6900; g++) {
        const h0 = hash2(sIdx * 1.9 + g * 5.3, sgn * 7.1 + g * 2.7, seed + 503);
        const h1 = hash2(sIdx * 2.7 - g * 3.1, sgn * 4.3 + g * 6.1, seed + 521);
        const bankDist = pt.halfWidth + 1.0 + Math.pow(h0, 1.5) * (inHeroVista ? 30 : 24);
        const wx = pt.x + nx * bankDist + (h1 - 0.5) * 7.2;
        const wz = pt.z + nz * bankDist + (h0 - 0.5) * 7.2;
        if (Math.abs(wx) > HERO_GORGE_HALF_M - 80 || Math.abs(wz) > HERO_GORGE_HALF_M - 80) continue;
        if (dem.sampleWaterY(wx, wz) > -500 || isNearChapterEye(wx, wz)) continue;
        dem.sampleNormal(wx, wz, nrm);
        const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
        if (slope > 0.62) continue;

        const baseSeed = Math.floor(h0 * 99999) + sIdx * 13 + g * 7;
        const nearBank = bankDist - pt.halfWidth < 9.5;
        const clusterSz = inHeroVista ? 4 : 3;
        for (let c = 0; c < clusterSz && floraList.length / FLORA_STRIDE < 6900; c++) {
          const ch0 = hash2(wx + c * 3.1, wz - c * 1.9, seed + 557 + c);
          const ch1 = hash2(wz + c * 2.3, wx + c * 4.1, seed + 563 + c);
          const cx = wx + (ch0 - 0.5) * 3.6;
          const cz = wz + (ch1 - 0.5) * 3.6;
          if (dem.sampleWaterY(cx, cz) > -500 || isNearChapterEye(cx, cz)) continue;
          let sp: number;
          if (nearBank) {
            sp = ch1 < 0.54 ? 3 /* forestSedge */ : ch1 < 0.82 ? 1 /* ladyFern */ : 0 /* swordFern */;
          } else if (isMeadowClear(cx, cz)) {
            sp = ch1 < 0.38 ? 3 /* forestSedge */ : ch1 < 0.68 ? 1 /* ladyFern */ : ch1 < 0.90 ? 5 /* woodAnemone */ : 0 /* swordFern */;
          } else {
            sp = ch1 < 0.44 ? 0 /* swordFern */ : ch1 < 0.70 ? 1 /* ladyFern */ : ch1 < 0.90 ? 2 /* bracken */ : 5 /* woodAnemone */;
          }
          pushFlora(cx, dem.sampleHeight(cx, cz) - 0.05, cz, sp, 0.98 + ch0 * 0.72, ch0 * Math.PI * 2, (ch1 - 0.5) * 0.18, baseSeed + c * 29);
        }
      }
    }
  }

  // 1b) Dedicated water-meniscus sedge & sword-fern fringe breaking up smooth ramp shorelines
  // in Chapters 2 (Cedar Nave), 3 (Weir Pool right apron), 4 (Confluence), and tributary mouth.
  const fringeSets: ReadonlyArray<{ pts: typeof net.main; startIdx: number; endIdx: number; filterFn: (p: (typeof net.main)[number]) => boolean }> = [
    {
      pts: net.main,
      startIdx: 2,
      endIdx: net.main.length - 2,
      filterFn: (p) =>
        (p.z > 145 && p.z < 330) ||
        (p.x > 340 && p.z > -90 && p.z < 50) ||
        (p.x > 485 && p.x < 700 && p.z < -410),
    },
    {
      pts: net.tributary,
      startIdx: Math.max(0, net.tributary.length - 18),
      endIdx: net.tributary.length,
      filterFn: () => true,
    },
  ];
  for (let fs = 0; fs < fringeSets.length; fs++) {
    const fSet = fringeSets[fs];
    for (let sIdx = fSet.startIdx; sIdx < fSet.endIdx && floraList.length / FLORA_STRIDE < 7850; sIdx++) {
      const pt = fSet.pts[sIdx];
      if (!fSet.filterFn(pt)) continue;
      for (const sgn of [-1, 1]) {
        const nx = -pt.tz * sgn;
        const nz = pt.tx * sgn;
        const h0 = hash2(pt.x * 0.21 + sgn * 3.7, pt.z * 0.19, seed + 571 + fs * 17);
        const h1 = hash2(pt.z * 0.23, pt.x * 0.17 - sgn * 2.9, seed + 577 + fs * 19);
        const bankDist = pt.halfWidth + 0.35 + h0 * 2.2;
        const wx = pt.x + nx * bankDist;
        const wz = pt.z + nz * bankDist;
        if (Math.abs(wx) > HERO_GORGE_HALF_M - 80 || Math.abs(wz) > HERO_GORGE_HALF_M - 80) continue;
        if (dem.sampleWaterY(wx, wz) > -500 || isNearChapterEye(wx, wz)) continue;
        dem.sampleNormal(wx, wz, nrm);
        const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
        if (slope > 0.78) continue;
        const clumpSz = h1 > 0.4 ? 4 : 3;
        for (let c = 0; c < clumpSz && floraList.length / FLORA_STRIDE < 7850; c++) {
          const ch0 = hash2(wx + c * 1.7, wz - c * 1.3, seed + 587 + c);
          const ch1 = hash2(wz + c * 1.5, wx + c * 2.1, seed + 593 + c);
          const cx = wx + (ch0 - 0.5) * 2.2;
          const cz = wz + (ch1 - 0.5) * 2.2;
          if (dem.sampleWaterY(cx, cz) > -500 || isNearChapterEye(cx, cz)) continue;
          const sp = ch1 < 0.62 ? 3 /* forestSedge */ : 0 /* swordFern */;
          const tilt = 0.14 + ch0 * 0.12;
          pushFlora(cx, dem.sampleHeight(cx, cz) - 0.06, cz, sp, 1.05 + ch0 * 0.62, Math.atan2(-nx, -nz) + (ch1 - 0.5) * 0.5, tilt, 59000 + fs * 1000 + sIdx * 17 + c);
        }
      }
    }
  }

  // 2) Dress the Chapter 5 `gorgeRimOverlook` foreground crest with dense ferns, bracken, sedge & wildflowers!
  const ov = HERO_GORGE_CHAPTERS[4];
  for (let i = 0; i < 650 && floraList.length / FLORA_STRIDE < 8800; i++) {
    const h0 = hash2(i * 1.73, i * 0.91, seed + 601);
    const h1 = hash2(i * 0.59, i * 1.97, seed + 607);
    const ang = h0 * Math.PI * 2;
    const rad = 7.5 + Math.sqrt(h1) * 86;
    const fx = ov.anchorX + Math.cos(ang) * rad;
    const fz = ov.anchorZ + Math.sin(ang) * rad;
    if (dem.sampleWaterY(fx, fz) > -500) continue;
    dem.sampleNormal(fx, fz, nrm);
    const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
    if (slope > 0.65) continue;
    const sp = h1 < 0.32 ? 0 /* swordFern */ : h1 < 0.56 ? 2 /* bracken */ : h1 < 0.78 ? 3 /* forestSedge */ : h1 < 0.90 && slope < 0.12 && rad > 26 ? 4 /* foxglove */ : 5 /* woodAnemone */;
    pushFlora(fx, dem.sampleHeight(fx, fz) - 0.05, fz, sp, 0.95 + h0 * 0.68, h0 * Math.PI * 2, (h1 - 0.5) * 0.16, 65000 + i * 23);
  }

  // 3) Deeply-forested mossy `nurseLog` trunks oriented tangent to slope contours and capped at both ends
  // with dense sword-fern thickets so hollow octagon ends never face open riverbanks or the camera.
  let nurseCount = 0;
  for (let i = 0; i < treeInstances.length && nurseCount < 28 && floraList.length / FLORA_STRIDE < FLORA_CAP; i += 24) {
    const t = treeInstances[i];
    const r = queryHeroGorgeRiver(t.x, t.z, net);
    if (r.edgeDist <= 30 || r.edgeDist >= 72) continue;
    const h0 = hash2(t.x * 0.31, t.z * 0.31, seed + 613);
    const lx = t.x + (h0 - 0.5) * 8;
    const lz = t.z + (hash2(t.z * 0.27, t.x * 0.27, seed + 617) - 0.5) * 8;
    if (dem.sampleWaterY(lx, lz) > -500 || isNearChapterEye(lx, lz)) continue;
    if (queryHeroGorgeFlightCorridor(lx, lz).dist <= 34) continue;
    dem.sampleNormal(lx, lz, nrm);
    const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
    if (slope >= 0.28) continue;
    const logScale = 1.15 + h0 * 0.55;
    const logYaw = Math.atan2(-nrm[2], nrm[0]) + (h0 - 0.5) * 0.35;
    pushFlora(lx, dem.sampleHeight(lx, lz) - 0.22, lz, 6 /* nurseLog */, logScale, logYaw, 0.04, 70000 + nurseCount * 19);
    const dirX = Math.cos(logYaw);
    const dirZ = Math.sin(logYaw);
    for (const endSgn of [-1, 1]) {
      const ex = lx + dirX * endSgn * 2.2 * logScale;
      const ez = lz + dirZ * endSgn * 2.2 * logScale;
      for (let c = 0; c < 3 && floraList.length / FLORA_STRIDE < FLORA_CAP; c++) {
        const ch0 = hash2(ex + c * 1.9 + endSgn, ez - c * 1.3, seed + 641 + c);
        const ch1 = hash2(ez + c * 1.5 - endSgn, ex + c * 1.1, seed + 647 + c);
        const fx = ex + (ch0 - 0.5) * 1.6;
        const fz = ez + (ch1 - 0.5) * 1.6;
        if (dem.sampleWaterY(fx, fz) > -500) continue;
        pushFlora(fx, dem.sampleHeight(fx, fz) - 0.06, fz, 0 /* swordFern */, 1.25 + ch0 * 0.30, ch0 * Math.PI * 2, 0.08, 74000 + nurseCount * 31 + (endSgn > 0 ? 10 : 0) + c);
      }
    }
    nurseCount++;
  }

  // 3b) Anchor fern & sedge collars directly around foreground riverbank tree trunks (no bare-slope poles!).
  for (let i = 0; i < treeInstances.length && floraList.length / FLORA_STRIDE < FLORA_CAP; i += 2) {
    const t = treeInstances[i];
    const inHero = HERO_GORGE_CHAPTERS.slice(0, 4).some((ch) => Math.hypot(t.x - ch.anchorX, t.z - ch.anchorZ) < 140);
    if (!inHero) continue;
    const r = queryHeroGorgeRiver(t.x, t.z, net);
    if (r.edgeDist > 42) continue;
    for (let c = 0; c < 3 && floraList.length / FLORA_STRIDE < FLORA_CAP; c++) {
      const ang = (c / 3) * Math.PI * 2 + hash2(t.x + c, t.z, seed + 677) * 1.4;
      const rad = 1.1 + hash2(t.z + c, t.x, seed + 683) * 1.8;
      const fx = t.x + Math.cos(ang) * rad;
      const fz = t.z + Math.sin(ang) * rad;
      if (dem.sampleWaterY(fx, fz) > -500 || isNearChapterEye(fx, fz)) continue;
      pushFlora(fx, dem.sampleHeight(fx, fz) - 0.05, fz, c === 2 ? 3 : 0, 1.0 + hash2(fx, fz, seed + 691) * 0.55, ang, 0.08, 78000 + i * 7 + c);
    }
  }

  // 4) Trunk epiphytes (`tinderConk`, `sulphurShelf`, `climbingIvy`, `beardLichen`) near the river corridor!
  let epiCount = 0;
  for (let i = 0; i < treeInstances.length && epiCount < 320 && floraList.length / FLORA_STRIDE < FLORA_CAP; i += 7) {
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

  // Pack clustered mossy woodland & cobble-bar boulders (`webgpu-rocks`) along banks & overlook crest.
  const rockList: number[] = [];
  for (let g = 0; g < 220 && rockList.length / ROCK_STRIDE < 620; g++) {
    const h0 = hash2(g * 1.13, g * 0.71, seed + 823);
    const h1 = hash2(g * 0.67, g * 1.37, seed + 829);
    const pt = net.main[Math.min(net.main.length - 1, Math.floor(h0 * net.main.length))];
    const sgn = (g & 1) === 0 ? 1 : -1;
    const distOff = pt.halfWidth + 1.4 + h1 * 34;
    const gx = pt.x - pt.tz * sgn * distOff;
    const gz = pt.z + pt.tx * sgn * distOff;
    const clusterSz = 2 + (g % 3);
    for (let c = 0; c < clusterSz && rockList.length / ROCK_STRIDE < 620; c++) {
      const ch0 = hash2(gx + c * 2.9, gz - c * 1.7, seed + 839 + c);
      const ch1 = hash2(gz + c * 2.1, gx + c * 3.7, seed + 853 + c);
      const rx = gx + (ch0 - 0.5) * 6.5;
      const rz = gz + (ch1 - 0.5) * 6.5;
      if (Math.abs(rx) > HERO_GORGE_HALF_M - 80 || Math.abs(rz) > HERO_GORGE_HALF_M - 80) continue;
      if (dem.sampleWaterY(rx, rz) > -500) continue;
      const ry = dem.sampleHeight(rx, rz);
      const spIdx = ch0 > 0.28 ? 0 /* mossyWoodlandBoulder */ : 1 /* basaltColumnCrag */;
      const heightM = (c === 0 ? 1.15 : 0.55) + ch1 * (c === 0 ? 1.75 : 0.95);
      const radM = heightM * (0.95 + ch0 * 0.6);
      rockList.push(rx, ry - heightM * 0.22, rz, spIdx, heightM, radM, ch0 * Math.PI * 2, 90000 + g * 41 + c * 11);
    }
  }
  // Overlook crest edge boulders grounding Chapter 5 foreground.
  for (let i = 0; i < 40 && rockList.length / ROCK_STRIDE < 660; i++) {
    const h0 = hash2(i * 2.11, i * 0.83, seed + 877);
    const h1 = hash2(i * 0.77, i * 2.33, seed + 881);
    const ang = h0 * Math.PI * 2;
    const rad = 14 + h1 * 72;
    const rx = ov.anchorX + Math.cos(ang) * rad;
    const rz = ov.anchorZ + Math.sin(ang) * rad;
    if (dem.sampleWaterY(rx, rz) > -500) continue;
    const heightM = 0.65 + h1 * 1.45;
    rockList.push(rx, dem.sampleHeight(rx, rz) - heightM * 0.22, rz, 0, heightM, heightM * 1.2, h0 * Math.PI * 2, 98000 + i * 17);
  }
  const rocksPacked = new Float32Array(rockList);
  const rockCount = Math.floor(rocksPacked.length / ROCK_STRIDE);

  // Build dense grass species map (192x192 over 2.4 km = ~12.5 m/cell) populating meadow, river benches & overlook crest,
  // while leaving deep closed-canopy duff (`shelter > 0.56`) and exposed shoreline cobble/gravel bars bare!
  const sampleShelterAt = (wx: number, wz: number): number => {
    const cf = canopyFields;
    const fx = Math.max(0, Math.min(cf.nx - 1.0001, (wx - cf.x0) / cf.cell - 0.5));
    const fz = Math.max(0, Math.min(cf.nz - 1.0001, (wz - cf.z0) / cf.cell - 0.5));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const ix1 = Math.min(cf.nx - 1, ix + 1);
    const iz1 = Math.min(cf.nz - 1, iz + 1);
    const s00 = cf.shelter[iz * cf.nx + ix];
    const s10 = cf.shelter[iz * cf.nx + ix1];
    const s01 = cf.shelter[iz1 * cf.nx + ix];
    const s11 = cf.shelter[iz1 * cf.nx + ix1];
    return lerp(lerp(s00, s10, tx), lerp(s01, s11, tx), tz);
  };
  const gNx = 192;
  const gCell = HERO_GORGE_SIZE_M / gNx;
  const gIds = new Uint8Array(gNx * gNx).fill(255);
  for (let iz = 0; iz < gNx; iz++) {
    const wz = -HERO_GORGE_HALF_M + (iz + 0.5) * gCell;
    for (let ix = 0; ix < gNx; ix++) {
      const wx = -HERO_GORGE_HALF_M + (ix + 0.5) * gCell;
      if (dem.sampleWaterY(wx, wz) > -500) continue;
      if (sampleShelterAt(wx, wz) > 0.56) continue;
      dem.sampleNormal(wx, wz, nrm);
      const slope = Math.sqrt(Math.max(0, 1 - nrm[1] * nrm[1])) / Math.max(0.08, nrm[1]);
      if (slope > 0.48) continue;
      const idx = iz * gNx + ix;
      const gPatch = fbm2(wx * 0.036, wz * 0.036, seed + 911, 2);
      const r = queryHeroGorgeRiver(wx, wz, net);
      if (r.edgeDist < 5.5 && gPatch < 0.12) continue;
      if (isMeadowClear(wx, wz)) {
        gIds[idx] = gPatch > 0.28 ? 3 /* Hay meadow */ : gPatch > -0.15 ? 2 /* Fescue in seed */ : 1 /* Deep rough */;
      } else if (Math.hypot(wx - ov.anchorX, wz - ov.anchorZ) < 115 || queryHeroGorgeFlightCorridor(wx, wz).dist < 22) {
        gIds[idx] = gPatch > 0.12 ? 2 /* Fescue in seed */ : 1 /* Deep rough */;
      } else {
        if (r.edgeDist < 78) {
          gIds[idx] = r.edgeDist < 16 ? 1 /* Deep rough */ : gPatch > 0.18 ? 3 /* Hay meadow */ : 0 /* Rough */;
        } else if (slope < 0.34) {
          gIds[idx] = 0 /* Rough */;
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

    // 2. Per-variant Cambium 4x4x4 SGGX voxel crown (conifers baked with 2.2x vertical stretch for 12-voxel spire detail).
    const crownScaleY = isConifer ? crownH / CAMBIUM_CONIFER_Y_SCALE : crownH;
    out.push({
      x: crownX,
      y: p.y + crownBase,
      z: crownZ,
      scale: [crownR * mirror, crownScaleY, crownR],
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
  /** Offset in `ClusterRenderer` mesh table where custom tree meshes start (4 for procedural, 8 for the photo scans). */
  rockMeshOffset?: number;
}): Promise<HeroGorgeForestSystem> {
  const { dem, seed, canopy } = opts;
  const scansEnabled = opts.scans !== false;

  const [plan, customTreeMeshes] = await Promise.all([
    Promise.resolve().then(() => planHeroGorgeForest(dem, seed, opts.targetTrees ?? 13800)),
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
      scans: scansEnabled
        ? {
            looks: {
              "Red alder": { bark: "alder", barkFoot: "#3c3832" },
              "Sycamore maple": { bark: "maple", barkFoot: "#4d443a" },
              "White willow": { bark: "willow", barkFoot: "#3d3830", leaves: "crackWillow" },
            },
          }
        : false,
      variants: { shapes: 3, seeds: 1, stands: false },
      impostors: { grid: 8, cell: 128 },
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

  // Single smooth handoff: real 3D Cambium twigs + 3D bark (0..~185 m) -> exact Cambium-baked
  // 128 px Hemi-Octahedral MRT Impostor (~145 m..2.6 km). Zero mid/far dab blobs, zero blocky SGGX voxel boxes!
  trees.detail.farMode = "impostor";
  trees.detail.windMode = "skeleton";
  trees.detail.occlusion = "depth";
  trees.detail.nearPx = 140;
  trees.detail.farPx = 104;
  trees.detail.impostorPx = 46;
  trees.detail.band = 0.36;
  trees.detail.range = HERO_GORGE_TREE_FAR_RANGE_M;
  trees.style.bark = 1.45;
  trees.style.moss = 0.72;
  trees.style.through = 0.48;
  trees.style.selfShade = 0.68;

  const treeAssemblies = buildHeroGorgeTreeAssemblies(
    trees,
    plan.species,
    customTreeMeshes.length,
    opts.rockMeshOffset ?? HERO_GORGE_MESH_OFFSET,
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
    photographed: true,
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
  grass.look.amount = 1.0;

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
