// The trees of the lake, in plain numbers: those of the grove's that stand there, and no others, so that nobody waits for
// oaks to see a spruce. Read by the page and by the tool that bakes them (tools/cook-grove.mjs --place lake).

import { LEAVES, SCANS, SHAPES as GROVE, SPECIES as KINDS, type Shape } from "../grove/layout.ts";

const HERE = GROVE.filter((s) => ["spruceTall", "spruceYoung", "pineTall", "birchTall", "birchSlim"].includes(s.id)), kinds = [...new Set(HERE.map((s) => s.species))];
export { LEAVES, SCANS };
export const SPECIES = kinds.map((k) => KINDS[k]);
export const SHAPES: readonly Shape[] = HERE.map((s) => ({ ...s, species: kinds.indexOf(s.species) }));
