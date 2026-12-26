// Dry lands: the plants of deserts, steppes and the Mediterranean. How each grows is in dry.ts.

import type { FloraSpecies } from "../species.ts";

/** Each habit's name in the code, and what the lab calls it. */
export const DRY_HABITS = {
} as const satisfies Record<string, string>;

/** Those whose stems and trunks stand all year; in winter only their leaves go, if they are not evergreen. */
export const DRY_WOODY: readonly (keyof typeof DRY_HABITS)[] = [];

export const DRY_SPECIES = {
} as const satisfies Record<string, FloraSpecies>;
