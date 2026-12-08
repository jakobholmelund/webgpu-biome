import { type Stand } from "../stand.ts";
import { type TreeSpecies } from "../species.ts";
import { type TreeSize } from "../tree.ts";

// Large and small blades both occupy the lateral shoots of a branching hardwood crown.
export function bearsLeafySpurs(sp: TreeSpecies): boolean {
  return sp.architecture === "broadleaf" && (sp.leafKind === "broad" || sp.leafKind === "small");
}

/** Whorled conifers with needle or scale sprays (excludes whorled pines). */
export function isWhorledConifer(sp: TreeSpecies): boolean {
  return sp.architecture === "conifer" && (sp.leafKind === "needle" || sp.leafKind === "small");
}

/** Whole-tree growth algorithm selected at construction. */
export type TreeGrowthModel = "classic" | "seasonal";

export function seasonalSpecimenSize(species: TreeSpecies, size: TreeSize): TreeSize {
  const height = Math.max(0.1, Number.isFinite(size.height) ? size.height : species.height);
  return {
    height,
    crownRadius: Math.max(0.05, Number.isFinite(size.crownRadius) ? size.crownRadius : species.crownRadius),
    crownBase: Math.min(0.95 * height, Math.max(0, Number.isFinite(size.crownBase) ? size.crownBase : species.crownBase)),
    trunkRadius: Math.max(0.001, Number.isFinite(size.trunkRadius) ? size.trunkRadius : species.trunkRadius),
  };
}

export interface SeasonalGrowthOptions {
  /** Experimental crown-pine development. The light-only control disables local tip spacing. */
  pineBuds?: "competing" | "light-only";
  /** Resolve crown-pine foliage into branchlets, or rebuild a repeat-flushing pine crown from nested boughs. */
  pineFoliage?: "boughs" | "nested";
  /** On strongly weeping, narrow-leaved broadleaves, defaults to `"outer-whips"`; `true` adds an arch with pendants.
   * "layered" adds unequal leafy fans; "reiterated" repeats the arch from scaffold bough to spray.
   * "overlapping" shares those buds with ascending lateral crowns on the inner wood.
   * "sunlit" allocates foliage on that scaffold according to overhead and lateral sky exposure.
   * "outer-whips" favours long hanging shoots on the outer boughs. Pass `false` to disable. */
  pendulousShoots?: boolean | "layered" | "reiterated" | "overlapping" | "sunlit" | "outer-whips";
  /** Directional-edge light probing on fine-twigged weeping-leader broadleaves (e.g. Silver birch).
   * Defaults to `"probe-light"`; pass `false` to disable. */
  birchEdgeBuds?: boolean | "probe-light";
  /** Balance cross-sectional fork taper and ease tight thick-limb bends on fitted broadleaf crowns (default `true`). */
  balanceTaper?: boolean;
  /** Resolve 3D woody contacts and inward-roofed edge laterals on fitted broadleaf crowns (default `true`). */
  branchClearance?: boolean;
  /** Enable seamless SDF-stitched bark saddles on substantial near-tier broadleaf forks (default `true`). */
  joinedForks?: boolean;
  /** Tiered whorled conifer development (conical spire control, J-curved boughs, herringbone/hanging comb shoots, clothed spire, and taper/clearance). Defaults to `true` on whorled needle/scale conifers; pass `false` to disable. */
  whorledConifers?: boolean;
  /** Number of growth flushes to replay. Omit to grow a specimen at the requested size. */
  flushes?: number;
  /** Keep one upright lower bole compatible with a host-supplied stump collider. */
  singleStem?: boolean;
  /** Number of stems emerging from the host's root collar. */
  footStems?: number;
  /** Site changes effective at the start of a one-based flush. Use OPEN_STAND to open a clearing. */
  siteHistory?: readonly { fromFlush: number; stand: Stand }[];
  /** Keep developmental flush dimensions instead of stretching early flushes to full adult survey size. */
  naturalSize?: boolean;
}

/** Most recent site change effective at this flush. On a tie the last entry wins. */
export function standAtFlush(initial: Stand | undefined, history: SeasonalGrowthOptions["siteHistory"], flush: number): Stand | undefined {
  let selected = initial;
  let latest = 0;
  for (const change of history ?? []) {
    if (Number.isInteger(change.fromFlush) && change.fromFlush >= 1 && change.fromFlush >= latest && change.fromFlush <= flush) {
      selected = change.stand;
      latest = change.fromFlush;
    }
  }
  return selected;
}

/** A woody growth unit in metres. Its index and parent identify it across successive flushes. */
export interface SeasonalNode {
  parent: number;
  x: number;
  y: number;
  z: number;
  order: number;
  born: number;
  axis: number;
  alive: boolean;
  /** This unit has fallen from the tree. Its archival index and parent remain stable. */
  shed?: boolean;
  /** Retained foliage on this unit, from bare (0) to full (1). */
  foliage: number;
  radius: number;
}

/** Developmental wood before fitting a render variant to survey dimensions. Parents precede children. */
export interface SeasonalSkeleton {
  nodes: SeasonalNode[];
  flushes: number;
}
