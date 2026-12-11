// Partition Biome rock instances into Cluster-LOD archetypes (`cliff`, `erratic`)
// vs legacy `webgpu-rocks` archetypes (`talus`, `cobble`), and pack `ClusterRockMaterial[]`.

import * as THREE from "three/webgpu";
import { type ClusterInstanceTransform, type ClusterRockMaterial } from "webgpu-clusters";
import { ROCK_STRIDE, type RockArchetype, type RockSpecies, evalRockAspect } from "webgpu-rocks";

export interface PartitionedBiomeRocks {
  clusterInstances: ClusterInstanceTransform[];
  legacyRocks: Float32Array;
  clusterCount: number;
  legacyCount: number;
}

function fractNum(x: number): number {
  return x - Math.floor(x);
}

/** Return true for macro rock archetypes routed to `webgpu-clusters` (`cliff`, `erratic`). */
export function isClusterRockArchetype(archetype: RockArchetype): boolean {
  return archetype === "cliff" || archetype === "erratic";
}

/**
 * Map a biome `RockSpecies` onto one of the 4 baked `.cmesh` rock archetypes:
 *   0 = jagged granite/gneiss crag (`rock-crag.cmesh`)
 *   1 = glacial rounded erratic (`rock-erratic.cmesh`)
 *   2 = terraced striated limestone karst (`rock-karst.cmesh`)
 *   3 = polygonal columnar basalt (`rock-basalt.cmesh`)
 */
export function rockArchetypeMeshId(sp: Pick<RockSpecies, "archetype" | "scanLayer">): number {
  if (sp.archetype === "erratic") return 1;
  if (sp.scanLayer === 4) return 3;
  if (sp.scanLayer === 2 || sp.scanLayer === 3) return 2;
  return 0;
}

/**
 * Split a packed `ROCK_STRIDE`-float rock array into:
 *   - `clusterInstances` for `cliff` & `erratic` with exact `evalRockVertexWorld` transform parity
 *     (`embed`, `evalRockAspect`, and `yaw: -rockYaw`), and
 *   - `legacyRocks` (`Float32Array`) for `talus` & `cobble`.
 */
export function partitionBiomeRocks(
  instances: Float32Array,
  species: readonly RockSpecies[],
): PartitionedBiomeRocks {
  const total = Math.floor(instances.length / ROCK_STRIDE);
  const clusterInstances: ClusterInstanceTransform[] = [];
  const legacyIndices: number[] = [];

  for (let i = 0; i < total; i++) {
    const o = i * ROCK_STRIDE;
    const x = instances[o + 0];
    const y = instances[o + 1];
    const z = instances[o + 2];
    const spIdx = Math.round(instances[o + 3]);
    const sp = spIdx >= 0 && spIdx < species.length ? species[spIdx] : undefined;
    if (!sp || !isClusterRockArchetype(sp.archetype)) {
      legacyIndices.push(i);
      continue;
    }

    const hRaw = instances[o + 4];
    const rRaw = instances[o + 5];
    const height = Number.isFinite(hRaw) && hRaw > 0 ? hRaw : sp.height;
    const radius = Number.isFinite(rRaw) && rRaw > 0 ? rRaw : sp.radius;
    const rockYaw = instances[o + 6];
    const seed = instances[o + 7];
    const seed01 = fractNum(seed * 0.00137);
    const [ax, az] = evalRockAspect(seed01);
    const seedByte = Math.min(255, Math.max(0, Math.round(seed01 * 255)));

    clusterInstances.push({
      x,
      y: y - sp.embed * height,
      z,
      scale: [radius * ax, height, radius * az],
      yaw: -rockYaw,
      meshId: rockArchetypeMeshId(sp),
      materialId: ((spIdx & 0xff) | (seedByte << 8)) >>> 0,
    });
  }

  const legacyRocks = new Float32Array(legacyIndices.length * ROCK_STRIDE);
  for (let k = 0; k < legacyIndices.length; k++) {
    const src = legacyIndices[k] * ROCK_STRIDE;
    legacyRocks.set(instances.subarray(src, src + ROCK_STRIDE), k * ROCK_STRIDE);
  }

  return {
    clusterInstances,
    legacyRocks,
    clusterCount: clusterInstances.length,
    legacyCount: legacyIndices.length,
  };
}

/** Convert `RockSpecies[]` into linear-RGB `ClusterRockMaterial[]` (max 16 entries). */
export function buildClusterRockMaterials(species: readonly RockSpecies[]): ClusterRockMaterial[] {
  const c = new THREE.Color();
  const count = Math.min(16, species.length);
  const out: ClusterRockMaterial[] = [];
  for (let i = 0; i < count; i++) {
    const sp = species[i];
    c.set(sp.baseColor).convertSRGBToLinear();
    const baseColor: [number, number, number] = [c.r, c.g, c.b];
    c.set(sp.veinColor).convertSRGBToLinear();
    const veinColor: [number, number, number] = [c.r, c.g, c.b];
    c.set(sp.lichenColor).convertSRGBToLinear();
    const lichenColor: [number, number, number] = [c.r, c.g, c.b];
    out.push({
      baseColor,
      veinColor,
      lichenColor,
      roughness: sp.roughness,
      strataFreq: sp.strataFreq,
      strataTilt: sp.strataTilt,
      mossAffinity: sp.mossAffinity,
      lichenAffinity: sp.lichenAffinity,
      scanLayer: sp.scanLayer,
      texScale: sp.texScale,
    });
  }
  return out;
}
