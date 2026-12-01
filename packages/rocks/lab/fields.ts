// The rock lab's controls, one per `RockSpecies` setting (test/lab-fields.test.ts checks none is left out).
// Hard limits come from `ROCK_SPECIES_RULES`; the slider ranges are the useful part of them.

import type { FieldSpec } from "../../../tooling/studio/form.ts";
import { ROCK_ARCHETYPES, ROCK_SPECIES_RULES } from "../src/index.ts";

const ARCHETYPE_LABEL: Record<(typeof ROCK_ARCHETYPES)[number], string> = {
  erratic: "Erratic (a boulder on its own)",
  cliff: "Cliff (a face or crag)",
  talus: "Talus (scree blocks)",
  cobble: "Cobble (rounded stones)",
};

/** The scan layers a species may use for its stone, by `scanLayer`. */
export const LITHOLOGY_LABEL = ["Granite", "Slate and schist", "Sandstone", "Limestone", "Basalt"] as const;

const number = (key: keyof typeof ROCK_SPECIES_RULES, label: string, slider: readonly [number, number], step: number, extra: Partial<FieldSpec> = {}): FieldSpec => {
  const rule = ROCK_SPECIES_RULES[key];
  if (rule.kind !== "number") throw new Error(`${key} is not a number setting`);
  return { key, label, kind: "number", slider, step, min: rule.min, max: rule.max, integer: rule.integer, ...extra };
};

export const ROCK_FIELDS: readonly FieldSpec[] = [
  { key: "name", label: "Name", kind: "text" },
  { key: "id", label: "Id", kind: "text", help: "Names the preset; species used together need different ids." },
  { key: "archetype", label: "Form", kind: "choice", choices: ROCK_ARCHETYPES.map((a) => ({ value: a, label: ARCHETYPE_LABEL[a] })) },
  { key: "scanLayer", label: "Lithology", kind: "choice", help: "Which scanned stone its surface is.", choices: LITHOLOGY_LABEL.map((label, value) => ({ value, label })) },
  number("height", "Height", [0.05, 12], 0.01, { unit: "m", help: "Above-ground height before each stone's own scale." }),
  number("radius", "Radius", [0.05, 12], 0.01, { unit: "m", help: "Half its width across." }),
  number("embed", "Embed", [0, 0.9], 0.01, { help: "Share of its height sunk below the ground, so it never floats." }),
  number("strataFreq", "Strata", [0, 8], 0.05, { unit: "per m", help: "Bedding or foliation bands." }),
  number("strataTilt", "Strata tilt", [-1, 1], 0.01),
  number("roughness", "Roughness", [0, 1], 0.01, { help: "Fracture and surface relief." }),
  number("mossAffinity", "Moss", [0, 1], 0.01, { help: "How readily moss takes on its tops and shaded sides." }),
  number("lichenAffinity", "Lichen", [0, 1], 0.01),
  number("texScale", "Scan repeat", [0.05, 2], 0.01, { unit: "per m" }),
  { key: "baseColor", label: "Base colour", kind: "hex" },
  { key: "veinColor", label: "Vein colour", kind: "hex" },
  { key: "lichenColor", label: "Lichen colour", kind: "hex" },
  number("maxRange", "Draw distance", [20, 800], 5, { unit: "m", help: "Beyond this it is not drawn." }),
];
