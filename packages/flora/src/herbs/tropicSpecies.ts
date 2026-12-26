// The tropics: the plants of rainforest floors, and warm gardens. How each grows is in tropic.ts.

import type { FloraSpecies } from "../species.ts";

/** Each habit's name in the code, and what the lab calls it. */
export const TROPIC_HABITS = {
} as const satisfies Record<string, string>;

/** Those whose stems and trunks stand all year; in winter only their leaves go, if they are not evergreen. */
export const TROPIC_WOODY: readonly (keyof typeof TROPIC_HABITS)[] = [];

export const TROPIC_SPECIES = {
} as const satisfies Record<string, FloraSpecies>;
