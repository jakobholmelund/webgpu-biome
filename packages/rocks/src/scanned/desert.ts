// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const DESERT_SHEETS = {
} as const satisfies Record<string, ScannedSheet>;

/** The rocks of the dry lands: red sandstone, and what volcanoes leave. */
export const SCANNED_DESERT = {
} as const satisfies Record<string, ScannedAsset>;
export type ScannedDesertName = keyof typeof SCANNED_DESERT;
