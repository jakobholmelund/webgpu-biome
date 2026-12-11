// Build hierarchical Cluster-LOD tree assemblies (watertight wood trunk + multi-bone 4x4x4 SGGX
// voxel crown) and seasonal per-species SGGX tree materials for `webgpu-biome`.
//
// Each tree `i` binds directly to the zero-readback `webgpu-trees` GPU `SO(3)` wind buffer
// (`boneBase = i * CLUSTER_BONES_PER_TREE`, `0 = trunk`, `1..3 = lower/mid/upper crown`).

import * as THREE from "three/webgpu";
import {
  BONE_UNSKINNED,
  type ClusterInstanceTransform,
  type ClusterTreeMaterial,
  TREE_CROWN_REF_ASPECTS,
} from "webgpu-clusters";
import {
  CLUSTER_BONES_PER_TREE,
  type Plan,
  type TreeSpecies,
  evalTreeSpeciesPhenology,
  speciesSggxParams,
} from "webgpu-trees";

/** Local archetype offsets within the 10-mesh tree bundle (added to `meshOffset`, e.g. `4` after 4 rock meshes). */
export const TREE_TRUNK_SPIRE_SLOT = 0;
export const TREE_TRUNK_FORK_SLOT = 1;
export const TREE_TRUNK_PALM_SLOT = 2;
export const TREE_CROWN_CONIFER_SPIRE_SLOT = 3;
export const TREE_CROWN_PINE_UMBRELLA_SLOT = 4;
export const TREE_CROWN_BROADLEAF_DOME_SLOT = 5;
export const TREE_CROWN_WEEPING_BIRCH_SLOT = 6;
export const TREE_CROWN_SHRUB_MANTLE_SLOT = 7;
export const TREE_CROWN_PALM_FRONDS_SLOT = 8;
export const TREE_CROWN_LARCH_OPEN_SLOT = 9;

/** Number of baked tree prototypes (3 trunks + 7 voxel crowns). */
export const TREE_ARCHETYPE_COUNT = 10;

/** Matches `LEAN_CROWN_SLOPE` in `webgpu-trees/src/light.ts` for exact C1 J-curve trunk/crown lean alignment. */
const LEAN_CROWN_SLOPE = 0.08;

/** C1 gravitropic J-curve vertical weighting matching `leanBend` in `webgpu-trees/src/light.ts`. */
export function evalTreeLeanBend(y: number, crownBase: number): number {
  const b = Math.max(crownBase, 0.05);
  if (y <= 0) return y;
  if (y < b) return y - ((1 - LEAN_CROWN_SLOPE) * 0.5 * y * y) / b;
  return (1 - LEAN_CROWN_SLOPE) * 0.5 * b + LEAN_CROWN_SLOPE * y;
}

export interface TreeArchetypeAssignment {
  trunkSlot: number;
  crownSlot: number;
  refAspect: number;
}

export interface BuiltClusterTreeAssemblies {
  /** Flat GPU instances (2 per tree: 1 trunk + 1 multi-bone voxel crown, or 1 crown for tiny shrubs). */
  instances: ClusterInstanceTransform[];
  /** Unique species indices used by this stand (mapped to `0..31` in `uTreeMaterials`). */
  usedSpecies: number[];
  /** Number of logical trees packed (`boneCount = treeCount * CLUSTER_BONES_PER_TREE`). */
  treeCount: number;
}

/**
 * Map any `TreeSpecies` onto its closest baked trunk (`0..2`) and 4x4x4 SGGX voxel crown (`3..9`) prototype.
 */
export function treeArchetypeForSpecies(
  sp: Pick<TreeSpecies, "architecture" | "leafKind" | "height" | "crownRadius" | "weep" | "pads"> & {
    openness?: number;
    deciduous?: boolean;
  },
): TreeArchetypeAssignment {
  if (sp.architecture === "palm") {
    return {
      trunkSlot: TREE_TRUNK_PALM_SLOT,
      crownSlot: TREE_CROWN_PALM_FRONDS_SLOT,
      refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_PALM_FRONDS_SLOT - 3],
    };
  }
  if (sp.architecture === "shrub" || (sp.architecture === "broadleaf" && sp.leafKind === "small" && sp.height <= 9.0)) {
    return {
      trunkSlot: TREE_TRUNK_FORK_SLOT,
      crownSlot: TREE_CROWN_SHRUB_MANTLE_SLOT,
      refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_SHRUB_MANTLE_SLOT - 3],
    };
  }
  if (sp.leafKind === "pine") {
    const aspect = sp.height / Math.max(0.5, sp.crownRadius);
    if (sp.architecture === "conifer" && aspect >= 4.2) {
      return {
        trunkSlot: TREE_TRUNK_SPIRE_SLOT,
        crownSlot: TREE_CROWN_CONIFER_SPIRE_SLOT,
        refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_CONIFER_SPIRE_SLOT - 3],
      };
    }
    return {
      trunkSlot: TREE_TRUNK_FORK_SLOT,
      crownSlot: TREE_CROWN_PINE_UMBRELLA_SLOT,
      refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_PINE_UMBRELLA_SLOT - 3],
    };
  }
  if (sp.architecture === "conifer") {
    if ((sp.openness ?? 0) >= 0.42 || sp.deciduous === true) {
      return {
        trunkSlot: TREE_TRUNK_SPIRE_SLOT,
        crownSlot: TREE_CROWN_LARCH_OPEN_SLOT,
        refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_LARCH_OPEN_SLOT - 3],
      };
    }
    return {
      trunkSlot: TREE_TRUNK_SPIRE_SLOT,
      crownSlot: TREE_CROWN_CONIFER_SPIRE_SLOT,
      refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_CONIFER_SPIRE_SLOT - 3],
    };
  }
  // Broadleaf: weeping/drooping crowns (birch, willow, eucalyptus) vs rounded dome crowns (oak, beech, maple, etc.)
  const weep = sp.weep ?? 0;
  if (weep >= 0.25) {
    return {
      trunkSlot: TREE_TRUNK_FORK_SLOT,
      crownSlot: TREE_CROWN_WEEPING_BIRCH_SLOT,
      refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_WEEPING_BIRCH_SLOT - 3],
    };
  }
  return {
    trunkSlot: TREE_TRUNK_FORK_SLOT,
    crownSlot: TREE_CROWN_BROADLEAF_DOME_SLOT,
    refAspect: TREE_CROWN_REF_ASPECTS[TREE_CROWN_BROADLEAF_DOME_SLOT - 3],
  };
}

/**
 * Pack 5-bit species slot (`0..31`) + three 6-bit linear per-tree tint multipliers (`0.5..1.5`)
 * into a 23-bit exact integer stored in `InstanceDesc.scaleInfo.w` (`f32`).
 */
export function packTreeMaterialWord(spSlot: number, tintR: number, tintG: number, tintB: number): number {
  const s = Math.max(0, Math.min(31, spSlot | 0));
  const q = (v: number) => Math.max(0, Math.min(63, Math.round((v - 0.5) * 63)));
  return (s | (q(tintR) << 5) | (q(tintG) << 11) | (q(tintB) << 17)) >>> 0;
}

/** Unpack a 23-bit tree material word (mirrors WGSL `RESOLVE_VISBUFFER_WGSL` decoding). */
export function unpackTreeMaterialWord(word: number): {
  spSlot: number;
  tint: [number, number, number];
} {
  const u = Math.max(0, Math.round(word)) >>> 0;
  return {
    spSlot: u & 31,
    tint: [
      0.5 + ((u >>> 5) & 63) / 63,
      0.5 + ((u >>> 11) & 63) / 63,
      0.5 + ((u >>> 17) & 63) / 63,
    ],
  };
}

/**
 * Expand `trees.plan` into hierarchical `ClusterInstanceTransform[]` records (1 trunk + 1 voxel crown per tree),
 * matching `webgpu-trees` row indices 1:1 so `boneBase = treeIdx * CLUSTER_BONES_PER_TREE` stays in exact GPU lockstep.
 */
export function buildClusterTreeAssemblies(
  plan: Pick<Plan, "placements" | "variants">,
  species: readonly TreeSpecies[],
  meshOffset = 4,
): BuiltClusterTreeAssemblies {
  const placements = plan.placements;
  const variants = plan.variants;
  const instances: ClusterInstanceTransform[] = [];
  const usedSpecies: number[] = [];
  const speciesToSlot = new Map<number, number>();

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const variant = variants[p.variant];
    if (!variant) continue;
    const spIdx = variant.species;
    const sp = species[spIdx];
    if (!sp) continue;

    let slot = speciesToSlot.get(spIdx);
    if (slot === undefined) {
      slot = Math.min(31, usedSpecies.length);
      speciesToSlot.set(spIdx, slot);
      if (usedSpecies.length < 32) usedSpecies.push(spIdx);
    }

    const arch = treeArchetypeForSpecies(sp);
    const h = Math.max(0.6, p.size.height);
    const crownBase = Math.max(0, Math.min(h * 0.92, p.size.crownBase));
    const crownH = Math.max(0.5, h - crownBase);
    const crownR = Math.max(0.35, p.size.crownRadius);
    const trunkR = Math.max(0.05, p.size.trunkRadius);
    const mirror = p.mirror < 0 ? -1 : 1;
    const yawC = Math.cos(p.yaw);
    const yawS = Math.sin(p.yaw);

    // Match webgpu-trees C1 J-curve basal lean displacement at crown base so crown sits centred atop the leaning bole.
    const leanBaseY = evalTreeLeanBend(crownBase, crownBase);
    const lx = p.leanX * leanBaseY;
    const lz = p.leanZ * leanBaseY;
    const crownX = p.x + lx * yawC + lz * yawS;
    const crownZ = p.z + lz * yawC - lx * yawS;

    const matWord = packTreeMaterialWord(slot, p.tint[0], p.tint[1], p.tint[2]);
    const boneBase = i * CLUSTER_BONES_PER_TREE;

    // 1. Watertight wood trunk: shear column 1 along the exact lean J-curve so the bole stays
    // anchored at `(p.x, p.y, p.z)` and terminates directly inside the leaning crown (`det > 0`).
    if (sp.architecture !== "shrub" || h >= 2.2) {
      const trunkHeightScale = Math.max(
        0.4,
        arch.trunkSlot === TREE_TRUNK_SPIRE_SLOT
          ? h * 0.88
          : arch.trunkSlot === TREE_TRUNK_PALM_SLOT
            ? Math.max(crownBase + crownH * 0.30, h * 0.78)
            : Math.min(h * 0.72, crownBase + crownH * 0.38),
      );
      const leanTopY = evalTreeLeanBend(trunkHeightScale, crownBase);
      const txTop = (p.leanX * leanTopY) * yawC + (p.leanZ * leanTopY) * yawS;
      const tzTop = (p.leanZ * leanTopY) * yawC - (p.leanX * leanTopY) * yawS;
      const trunkYaw = mirror < 0 ? p.yaw + Math.PI : p.yaw;
      const tc = Math.cos(trunkYaw);
      const ts = Math.sin(trunkYaw);
      const trunkMatrix = [
        tc * trunkR, 0, -ts * trunkR, 0,
        txTop, trunkHeightScale, tzTop, 0,
        ts * trunkR, 0, tc * trunkR, 0,
        p.x, p.y, p.z, 1,
      ];
      instances.push({
        x: p.x,
        y: p.y,
        z: p.z,
        matrix: trunkMatrix,
        meshId: meshOffset + arch.trunkSlot,
        boneBase,
        socketBoneIdx: 0,
        maxBoneDisp: h * 0.14,
        materialId: matWord,
      });
    }

    // 2. Multi-bone 4x4x4 SGGX voxel crown (internal bones 1, 2, 3 sway hierarchically via SO(3) wind bridge).
    instances.push({
      x: crownX,
      y: p.y + crownBase,
      z: crownZ,
      scale: [crownR * mirror, crownH / arch.refAspect, crownR],
      yaw: p.yaw,
      meshId: meshOffset + arch.crownSlot,
      boneBase,
      socketBoneIdx: BONE_UNSKINNED,
      maxBoneDisp: h * 0.14,
      materialId: matWord,
    });
  }

  return {
    instances,
    usedSpecies,
    treeCount: placements.length,
  };
}

/**
 * Build seasonal per-species linear-RGB SGGX material descriptors (`uTreeMaterials`, max 32 entries)
 * matching `webgpu-trees` `evalTreeSpeciesPhenology` and `speciesSggxParams` 1:1.
 */
export function buildClusterTreeMaterials(
  species: readonly TreeSpecies[],
  usedSpecies: readonly number[],
  leafDay: number | null,
): ClusterTreeMaterial[] {
  const c = new THREE.Color();
  const count = Math.min(32, usedSpecies.length);
  const out: ClusterTreeMaterial[] = [];

  for (let i = 0; i < count; i++) {
    const sp = species[usedSpecies[i]];
    if (!sp) {
      out.push({
        leafColor: [0.10, 0.22, 0.06],
        barkColor: [0.14, 0.10, 0.07],
        throughTint: [0.22, 0.34, 0.08],
        sigmaVert: 0.95,
        undersideFlash: 0.12,
        transmittance: 0.42,
      });
      continue;
    }

    const pheno = evalTreeSpeciesPhenology(sp, leafDay);
    const sggx = speciesSggxParams(sp);
    const [lr, lg, lb] = pheno.color;

    // `THREE.Color.set(hex)` already decodes sRGB hex to linear working space (matching `webgpu-trees/src/engine.ts`).
    c.set(sp.barkColor);
    const barkColor: [number, number, number] = [c.r, c.g, c.b];

    // Species subsurface through-light tint (brightens gently in autumn gold/amber).
    const aut = pheno.autumn;
    const throughTint: [number, number, number] = [
      Math.min(1.0, sp.throughTint[0] * (1.0 + aut * 0.25)),
      Math.min(1.0, sp.throughTint[1] * (1.0 - aut * 0.08)),
      Math.min(1.0, sp.throughTint[2]),
    ];

    const transmittance =
      sp.architecture === "conifer"
        ? sp.leafKind === "pine"
          ? 0.36
          : 0.32
        : sp.architecture === "palm"
          ? 0.42
          : (sp.weep ?? 0) >= 0.35
            ? 0.54
            : 0.48;

    out.push({
      leafColor: [lr, lg, lb],
      barkColor,
      throughTint,
      sigmaVert: sggx.sigmaVert,
      undersideFlash: sggx.undersideFlash,
      transmittance,
    });
  }

  return out;
}
