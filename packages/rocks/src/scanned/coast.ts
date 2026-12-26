// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const COAST_SHEETS = {
} as const satisfies Record<string, ScannedSheet>;

/** The rocks of the coast and the hills: chalk, limestone and slate. */
export const SCANNED_COAST = {
} as const satisfies Record<string, ScannedAsset>;
export type ScannedCoastName = keyof typeof SCANNED_COAST;
