import { fitToWorld } from "webgpu-trees";
import type { Biome, BiomePose } from "../src/index.ts";

/** Find a living bough reachable on foot from the recipe's under-canopy stop. */
export function boughPose(biome: Biome, speciesName?: string): BiomePose {
  const anchor = biome.recipe.views?.under ?? biome.recipe.vista;
  const { placements, variants } = biome.trees.plan;
  const bounds = biome.substrate.bounds;
  const eye = 1.65;
  let best = Infinity;
  let pose = anchor;
  for (const tree of placements) {
    const kind = biome.sandbox.species[variants[tree.variant].species];
    const matches = speciesName ? kind?.name === speciesName : kind?.latin?.startsWith("Pinus ");
    if (!matches || tree.size.height < 5) continue;
    const distance = Math.hypot(tree.x - anchor[0], tree.z - anchor[1]);
    const cost = 0.025 * distance + 0.12 * Math.abs(tree.size.height - 11);
    if (cost >= best) continue;
    const grown = biome.trees.grown[tree.variant];
    const fit = { ...tree, grown: grown.size };
    const cl = grown.clumps;
    for (let i = 0; i < cl.count; i++) {
      const [x, y, z] = fitToWorld(fit, [cl.x[i], cl.y[i], cl.z[i]]);
      const dx = x - tree.x, dz = z - tree.z;
      const reach = Math.hypot(dx, dz);
      if (reach < 0.4 * tree.size.crownRadius || reach < 1) continue;
      // Stand outside and to one side of the spray, looking past it into the crown.
      const ex = x + (1.65 * dx - 1.35 * dz) / reach;
      const ez = z + (1.65 * dz + 1.35 * dx) / reach;
      if (ex < bounds.x0 + 2 || ex > bounds.x0 + bounds.width - 2 || ez < bounds.z0 + 2 || ez > bounds.z0 + bounds.depth - 2) continue;
      const ground = biome.substrate.sampleCpu(ex, ez);
      const rise = y - ground.height - eye;
      if (ground.slopeDeg > 23 || ground.height <= (biome.recipe.water?.level ?? -Infinity) || rise < 0.45 || rise > 4) continue;
      const score = cost + Math.abs(rise - 1.4) + ground.slopeDeg * 0.04;
      if (score >= best) continue;
      best = score;
      pose = [ex, ez, eye, Math.atan2(ex - x, ez - z), Math.atan2(rise, Math.hypot(x - ex, z - ez))];
    }
  }
  return pose;
}
