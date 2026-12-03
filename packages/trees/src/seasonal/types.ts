import { type Stand } from "../stand.ts";
import { type TreeSpecies } from "../species.ts";
import { type TreeSize } from "../tree.ts";

// Large and small blades both occupy the lateral shoots of a branching hardwood crown.
export function bearsLeafySpurs(sp: TreeSpecies): boolean {
  return sp.architecture === "broadleaf" && (sp.leafKind === "broad" || sp.leafKind === "small");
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
  /** Number of growth flushes to replay. Omit to grow a specimen at the requested size. */
  flushes?: number;
  /** Keep one upright lower bole compatible with a host-supplied stump collider. */
  singleStem?: boolean;
  /** Number of stems emerging from the host's root collar. */
  footStems?: number;
  /** Site changes effective at the start of a one-based flush. Use OPEN_STAND to open a clearing. */
  siteHistory?: readonly { fromFlush: number; stand: Stand }[];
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
