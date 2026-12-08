// Author small groups together. Each tree's evolving wood remains local to its
// root. Only the shared light calculation uses the relative world positions.
import type { TreeSpecies } from "../species.ts";
import type { Stand } from "../stand.ts";
import type { TreeSize } from "../tree.ts";
import { startSeasonalShoots } from "./shoots.ts";
import { CrownShadow, ShootSky, type NeighbourShade } from "./sky.ts";
import { seasonalSpecimenSize, standAtFlush, type SeasonalGrowthOptions, type SeasonalSkeleton } from "./types.ts";

export interface SeasonalPatchTree {
  /** Unique, stable identifier. The seed determines the individual's own random stream. */
  id: string;
  species: TreeSpecies;
  seed: number;
  /** Horizontal position and optional soil elevation in world metres. */
  x: number;
  z: number;
  y?: number;
  size?: TreeSize;
  /** Additional shelter outside this patch. Trees in this list supply their own shade. */
  stand?: Stand;
  growth?: Omit<SeasonalGrowthOptions, "flushes">;
}

export interface SeasonalPatchOptions {
  /** Shared number of flushes (1–40). Omit to use each individual's normal specimen age. */
  flushes?: number;
}

export interface SeasonalPatchResult {
  id: string;
  x: number;
  y: number;
  z: number;
  /** Raw developmental wood in metres relative to this individual's root. */
  skeleton: SeasonalSkeleton;
}

/**
 * Grow up to 24 woody individuals in a shared light field, with independent random streams.
 * Each flush reads the last completed foliage of every tree before any tree advances. Results
 * follow input order. At mixed default ages a finished specimen continues casting shade.
 */
export function growSeasonalPatch(trees: readonly SeasonalPatchTree[], options: SeasonalPatchOptions = {}): SeasonalPatchResult[] {
  if (trees.length > 24) throw new RangeError("Seasonal patches support up to 24 trees.");
  const ids = new Set<string>();
  const members = trees.map(tree => {
    if (typeof tree.id !== "string" || !tree.id.length || ids.has(tree.id)) throw new RangeError("Seasonal patch tree IDs must be unique, nonempty strings.");
    ids.add(tree.id);
    if (tree.species.architecture === "palm") throw new RangeError("Seasonal patches support woody trees and shrubs. Palms use the frond model.");
    const y = tree.y ?? 0;
    if (![tree.x, y, tree.z, tree.seed].every(Number.isFinite)) throw new RangeError("Seasonal patch positions and seeds must be finite.");
    const size = seasonalSpecimenSize(tree.species, tree.size ?? tree.species);
    const state = startSeasonalShoots(tree.species, size, tree.seed, { ...tree.growth, flushes: options.flushes });
    return { tree, y, size, state };
  });
  // Optical densities are added in canonical order independent of caller iteration order.
  const ordered = [...members].sort((a, b) => a.tree.id < b.tree.id ? -1 : a.tree.id > b.tree.id ? 1 : 0);
  const last = members.reduce((max, m) => Math.max(max, m.state.flushes), 0);
  for (let flush = 1; flush <= last; flush++) {
    const shadows = ordered.length > 1 ? ordered.map(m => new CrownShadow(m.state.nodes, m.size)) : [];
    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      if (flush > m.state.flushes) continue;
      const site = standAtFlush(m.tree.stand, m.tree.growth?.siteHistory, flush);
      const neighbours: { crown: CrownShadow; dx: number; dy: number; dz: number }[] = [];
      for (let j = 0; j < shadows.length; j++) {
        if (i === j) continue;
        const other = ordered[j];
        const dx = m.tree.x - other.tree.x, dy = m.y - other.y, dz = m.tree.z - other.tree.z;
        if (shadows[j].canReach(shadows[i].bounds, dx, dy, dz)) neighbours.push({ crown: shadows[j], dx, dy, dz });
      }
      const shade: NeighbourShade | undefined = neighbours.length ? (bud, ray) => {
        let density = 0;
        for (const n of neighbours) density += n.crown.density(bud.x + n.dx, bud.y + n.dy, bud.z + n.dz, ray);
        return density;
      } : undefined;
      const sky = new ShootSky(m.state.nodes, m.size, site, shade);
      m.state.advance(flush, sky, site);
    }
  }
  return members.map(({ tree, y, state }) => ({ id: tree.id, x: tree.x, y, z: tree.z, skeleton: { nodes: state.nodes, flushes: state.flushes } }));
}
