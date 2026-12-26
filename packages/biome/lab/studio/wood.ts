// The trees the studio has standing ready: one of each kind, at its own size, as it is at its best. Read by the tool
// that grows them (tools/cook-grove.mjs --place studio).

import type { Shape } from "../grove/layout.ts";
import { TREES } from "./words.ts";

export const SPECIES = TREES.map((s) => s.name);
export const LEAVES: Readonly<Record<string, string>> = {};
export const SCANS = {} as const;
export const SHAPES: readonly Shape[] = TREES.map(({ name, height, crownRadius, crownBase, trunkRadius }, species) => ({ id: name.replace(/\W+/g, "_"), species, height, crownRadius, crownBase, trunkRadius, seed: 1, ideal: 1 }));
