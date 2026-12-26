// Written by packages/biome/tools/scans/herbs.mjs from tools/scans/herbs/tropic.mjs: do not edit it by hand.
// Where each picture lies on its 512 x 512 sheet (from the bottom left), how wide the thing is for its height, its mean
// colour (linear); and where each sheet's files are (one line each: a bundler follows only addresses it can read here).

import type { HerbCell, HerbSheetFiles } from "../herbCells.ts";

export const TROPIC_CELLS = {
} as const satisfies Record<string, HerbCell>;

export const TROPIC_SHEETS: Readonly<Record<string, HerbSheetFiles>> = {
};
