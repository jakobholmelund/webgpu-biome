// The flora lab's controls, one per `FloraSpecies` setting (test/studio.test.ts checks none is left out).
// Hard limits come from `FLORA_SPECIES_RULES`; the slider ranges are the useful part of them.

import type { FieldSpec } from "../../../tooling/studio/form.ts";
import { DRY_HABITS, FLORA_ARCHETYPES, FLORA_HABITS, FLORA_SPECIES_RULES, type FloraHabit, LEGACY_HABITS, SEASON_CODE, TROPIC_HABITS, WILD_HABITS, FOREST_HABITS, WORLD_HABITS } from "../src/index.ts";

const ARCHETYPE_LABEL: Record<(typeof FLORA_ARCHETYPES)[number], string> = {
  cushion: "Cushion (heather, bilberry, moss)",
  rosette: "Rosette (ferns, sedges)",
  forb: "Forb (stalked flowers)",
  fungi: "Fungi (caps on the ground)",
  deadwood: "Deadwood (a fallen log)",
  bracket: "Bracket (shelf fungi on a trunk)",
  epiphyte: "Epiphyte (ivy, lichen on a trunk)",
};

const SEASON_LABEL: Record<keyof typeof SEASON_CODE, string> = {
  evergreen: "Evergreen",
  deciduous: "Deciduous (unfurls in spring, turns in autumn)",
  vernal: "Vernal (spring flowers, gone by summer)",
  heather: "Heather (blooms late summer)",
  autumnFungi: "Autumn fungi (fruit in autumn)",
  herbaceous: "Herbaceous (dies back to the crown in winter)",
  summerHerb: "Summer herb (up in spring, flowers June to August, gone by winter)",
};

const HABIT_LABEL: Record<FloraHabit, string> = {
  umbel: "Umbels on branching stems (cow parsley)",
  iris: "Sword leaves (yellow flag)",
  reed: "Reed blades and brown heads (reedmace)",
  nettle: "Upright stems, paired leaves (nettle)",
  spire: "Spire of bells over a rosette (foxglove)",
  bramble: "Arching canes (bramble)",
  lily: "Floating pads (water-lily)",
  ivyCarpet: "Runners over the ground (ivy)",
  mercury: "Low leafy stems (dog's mercury)",
  clover: "Three leaflets on a stalk (clover)",
  hazel: "Many-stemmed shrub (hazel)",
  rose: "Arching shrub in flower (dog rose)",
  daisy: "Single daisies (oxeye daisy)",
  campion: "Branching, five petals (red campion)",
  meadowsweet: "Cream plumes (meadowsweet)",
  thistle: "Prickly, purple heads (thistle)",
  dock: "Broad leaves, rusty spikes (dock)",
  ...DRY_HABITS, ...TROPIC_HABITS, ...WILD_HABITS, ...FOREST_HABITS, ...LEGACY_HABITS, ...WORLD_HABITS,
};

const number = (key: keyof typeof FLORA_SPECIES_RULES, label: string, slider: readonly [number, number], step: number, extra: Partial<FieldSpec> = {}): FieldSpec => {
  const rule = FLORA_SPECIES_RULES[key];
  if (rule.kind !== "number") throw new Error(`${key} is not a number setting`);
  return { key, label, kind: "number", slider, step, min: rule.min, max: rule.max, integer: rule.integer, ...extra };
};

export const FLORA_FIELDS: readonly FieldSpec[] = [
  { key: "name", label: "Name", kind: "text" },
  { key: "latin", label: "Latin name", kind: "text" },
  { key: "id", label: "Id", kind: "text", help: "Names the preset; species used together need different ids." },
  { key: "archetype", label: "Form", kind: "choice", choices: FLORA_ARCHETYPES.map((a) => ({ value: a, label: ARCHETYPE_LABEL[a] })) },
  { key: "habit", label: "Habit", kind: "choice", help: "A tall herb, water plant or shrub of its own growth, in place of the form's shapes.", choices: [{ value: "", label: "None: the form's own shapes" }, ...FLORA_HABITS.map((h) => ({ value: h, label: HABIT_LABEL[h] }))] },
  { key: "season", label: "Season", kind: "choice", choices: (Object.keys(SEASON_CODE) as (keyof typeof SEASON_CODE)[]).map((s) => ({ value: s, label: SEASON_LABEL[s] })) },
  number("height", "Height", [0.02, 2.5], 0.01, { unit: "m", help: "For deadwood, the log's diameter." }),
  number("radius", "Spread", [0.02, 2.5], 0.01, { unit: "m", help: "Its radius; for deadwood, half the log's length." }),
  number("parts", "Parts", [1, 16], 1, { help: "Fronds, stalks or caps." }),
  number("arch", "Arch", [0, 1], 0.01, { help: "Frond arch, cushion flatness, or how much of a log is mossed." }),
  {
    key: "pinnate",
    label: "Leaf",
    kind: "choice",
    choices: [
      { value: 0, label: "Smooth blades (sedge, grass-like)" },
      { value: 1, label: "Pinnate fronds (toothed fern)" },
      { value: 2, label: "Strap fronds (undivided, hart's-tongue)" },
    ],
  },
  number("stiffness", "Stiffness", [0, 1], 0.01, { help: "How little the wind moves it." }),
  { key: "foliageColor", label: "Leaf colour", kind: "hex" },
  { key: "baseColor", label: "Base colour", kind: "hex", help: "Stems, gills or the inner wood." },
  { key: "accentColor", label: "Accent colour", kind: "hex", help: "Flowers, autumn turn, warts or moss." },
  number("accentShare", "Accent", [0, 1], 0.01, { help: "How much of it the accent covers." }),
  number("maxRange", "Draw distance", [10, 300], 1, { unit: "m" }),
];

/** Four days of the year that show a species' season mode, with what each shows. */
export const SEASON_DAYS: Record<keyof typeof SEASON_CODE, readonly [number, string][]> = {
  evergreen: [[30, "Jan 30"], [120, "Apr 30"], [200, "Jul 19"], [300, "Oct 27"]],
  deciduous: [[85, "Mar 26 · before"], [125, "May 5 · unfurling"], [200, "Jul 19 · summer"], [285, "Oct 12 · turned"]],
  vernal: [[70, "Mar 11 · emerging"], [105, "Apr 15 · flowering"], [150, "May 30 · seeding"], [200, "Jul 19 · gone back"]],
  heather: [[160, "Jun 9 · green"], [212, "Jul 31 · coming out"], [235, "Aug 23 · full bloom"], [290, "Oct 17 · over"]],
  autumnFungi: [[110, "Apr 20 · none"], [180, "Jun 29 · early"], [255, "Sep 12 · flush"], [320, "Nov 16 · going"]],
  herbaceous: [[60, "Mar 1 · dead fronds"], [125, "May 5 · unfurling"], [200, "Jul 19 · summer"], [295, "Oct 22 · dying back"]],
  summerHerb: [[115, "Apr 25 · coming up"], [150, "May 30 · in leaf"], [188, "Jul 7 · in flower"], [300, "Oct 27 · dying back"]],
};
