// Wild flowers: the plants of meadows, mountains, coasts and wet ground. How each grows is in wild.ts.

import type { FloraSpecies } from "../species.ts";

/** Each habit's name in the code, and what the lab calls it. */
export const WILD_HABITS = {
} as const satisfies Record<string, string>;

/** Those whose stems and trunks stand all year; in winter only their leaves go, if they are not evergreen. */
export const WILD_WOODY: readonly (keyof typeof WILD_HABITS)[] = [];

export const WILD_SPECIES = {
} as const satisfies Record<string, FloraSpecies>;
