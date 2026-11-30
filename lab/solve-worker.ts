// Off-thread ecological strata solver for Biome Lab.
// Imports strictly from `../src/index.ts` to obey the two-wall package boundary rule.

import {
  BIOME_ECOLOGY_SPECS,
  type BiomeRecipeId,
  DEFAULT_SOLVE_SETTINGS,
  type SolvedBiome,
  type SubstrateGrid,
  solveRecipeBiome,
} from "../src/index.ts";

export interface SolveWorkerRequest {
  seq: number;
  recipeId: BiomeRecipeId;
  side?: number;
  day?: number;
  seed?: number;
}

export interface SolveWorkerResponse {
  seq: number;
  recipeId: BiomeRecipeId;
  day: number;
  baseGrid: SubstrateGrid;
  solved: SolvedBiome;
}

self.onmessage = (ev: MessageEvent<SolveWorkerRequest>) => {
  const { seq, recipeId, side, day, seed } = ev.data;
  const spec = BIOME_ECOLOGY_SPECS[recipeId] ?? BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const res = solveRecipeBiome(spec, {
    side: side ?? spec.defaultSide,
    day,
    seed: seed ?? DEFAULT_SOLVE_SETTINGS.seed,
  });
  const reply: SolveWorkerResponse = {
    seq,
    recipeId: spec.id,
    day: res.day,
    baseGrid: res.grid,
    solved: res.solved,
  };
  self.postMessage(reply);
};
