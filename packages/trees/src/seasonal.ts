import { growPalm } from "./palm.ts";
import { type TreeSpecies } from "./species.ts";
import { type Stand } from "./stand.ts";
import { type GrownTree, type TreeSize } from "./tree.ts";
import { seasonalTreeOutput } from "./seasonal/output.ts";
import { growSeasonalShoots } from "./seasonal/shoots.ts";
import { type SeasonalGrowthOptions, type SeasonalSkeleton, seasonalSpecimenSize, standAtFlush } from "./seasonal/types.ts";

/** Replay the woody growth of one individual. Use the same species, target size, site and seed to compare flushes. */
export function growSeasonalSkeleton(species: TreeSpecies, size: TreeSize, seed: number, stand?: Stand, options?: SeasonalGrowthOptions): SeasonalSkeleton {
  if (species.architecture === "palm") throw new RangeError("Palms produce a frond crown. Use growSeasonalTree for palms.");
  return growSeasonalShoots(species, seasonalSpecimenSize(species, size), seed, stand, options);
}

/** Attach render foliage and wood to a woody graph, including a tree grown with growSeasonalPatch. */
export function fitSeasonalSkeleton(species: TreeSpecies, size: TreeSize, seed: number, skeleton: SeasonalSkeleton, stand?: Stand, options: SeasonalGrowthOptions = {}): GrownTree {
  if (species.architecture === "palm") throw new RangeError("Palms produce a frond crown. Use growSeasonalTree for palms.");
  return seasonalTreeOutput(species, seasonalSpecimenSize(species, size), seed, skeleton, options, standAtFlush(stand, options.siteHistory, skeleton.flushes));
}

/** Grow a deterministic render variant. Palms use their dedicated frond and pruning model. */
export function growSeasonalTree(species: TreeSpecies, size: TreeSize, seed: number, stand?: Stand, options: SeasonalGrowthOptions = {}): GrownTree {
  const target = seasonalSpecimenSize(species, size);
  if (species.architecture === "palm") return growPalm(species, target, seed, undefined, false, options.singleStem, options.footStems !== undefined);
  const skeleton = growSeasonalShoots(species, target, seed, stand, options);
  const activeStand = standAtFlush(stand, options.siteHistory, skeleton.flushes);
  if (!options.naturalSize) {
    return seasonalTreeOutput(species, target, seed, skeleton, options, activeStand);
  }
  let rawTop = 0.3;
  for (const n of skeleton.nodes) {
    if (n.alive && !n.shed && n.y > rawTop) rawTop = n.y;
  }
  const scale = Math.min(1.45, Math.max(0.08, rawTop / Math.max(0.5, target.height)));
  const emergentTarget: TreeSize = {
    height: Math.max(0.3, target.height * scale),
    crownRadius: Math.max(0.15, target.crownRadius * Math.pow(scale, 0.9)),
    crownBase: target.crownBase * scale,
    trunkRadius: Math.max(0.005, target.trunkRadius * Math.pow(scale, 1.25)),
  };
  const out = seasonalTreeOutput(species, emergentTarget, seed, skeleton, options, activeStand);
  return { ...out, size: target };
}
