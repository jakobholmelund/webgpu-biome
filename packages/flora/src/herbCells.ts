// Where each picture of the plants with a habit lies, all groups together. The groups' own tables are written by
// packages/biome/tools/scans/herbs.mjs.

import { BASE_CELLS, BASE_SHEETS } from "./herbs/baseCells.ts";
import { DRY_CELLS, DRY_SHEETS } from "./herbs/dryCells.ts";
import { TROPIC_CELLS, TROPIC_SHEETS } from "./herbs/tropicCells.ts";
import { WILD_CELLS, WILD_SHEETS } from "./herbs/wildCells.ts";
import { FOREST_CELLS, FOREST_SHEETS } from "./herbs/forestCells.ts";
import { WORLD_CELLS, WORLD_SHEETS } from "./herbs/worldCells.ts";

export interface HerbCell { sheet: string; x: number; y: number; w: number; h: number; aspect: number; mean: readonly number[] }
/** The addresses of a sheet's colour and of its bumps. */
export type HerbSheetFiles = () => [string, string];

export const HERB_CELLS = { ...BASE_CELLS, ...DRY_CELLS, ...TROPIC_CELLS, ...WILD_CELLS, ...FOREST_CELLS, ...WORLD_CELLS };
export type HerbCellName = keyof typeof HERB_CELLS;
export const HERB_SHEETS: Readonly<Record<string, HerbSheetFiles>> = { ...BASE_SHEETS, ...DRY_SHEETS, ...TROPIC_SHEETS, ...WILD_SHEETS, ...FOREST_SHEETS, ...WORLD_SHEETS };
