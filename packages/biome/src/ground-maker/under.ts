// The floor of a wood, for any tree there is: what `webgpu-trees`' species let fall. Its own leaves or needles, at their
// own length, its cones and nuts, its bark if it sheds it, on the soil it likes, with the moss its shade lets grow.

import { type TreeSpecies, scanLookOf } from "webgpu-trees";
import { CONE } from "./recipes.ts";
import type { BitsFall, GroundBed, GroundFall, GroundRecipe, Span } from "./recipe.ts";

type Few = readonly [sheet: "cones" | "nuts" | "bark", pick: readonly number[], long: Span, many: number, more?: Partial<BitsFall>];
interface Sheds {
  /** Its leaf on the ground (`FALLEN_LEAVES`), if not the sheet its crown is drawn with. */
  leaf?: string;
  /** Its needles: how long, how wide (m), how many to a bunch. (A pine's come from its look.) */
  needles?: readonly [long: Span, wide: number, bunch: number];
  tones?: readonly string[];
  few?: readonly Few[];
  soil?: "loam" | "sand" | "peat" | "red";
  moss?: number;
}
const NEEDLES = ["#6a503a", "#7d6248", "#573f2e", "#907558"] as const, RUST = ["#7d5230", "#93653d", "#684224", "#a5784c"] as const, STRAW = ["#a58c5e", "#8c744b", "#b9a274", "#766142"] as const;
const acorns = (from: number, to: number): Few => ["nuts", [0, 1, 2], [from, to], 11];
const keys: Few = ["nuts", [8], [0.03, 0.045], 14, { high: 0.25 }], flakes: Few = ["bark", [0, 1, 2], [0.012, 0.045], 24, { high: 0.12, as: "wood" }];
const cones = (pick: readonly number[], from: number, to: number, many: number, more?: Partial<BitsFall>): Few => ["cones", pick, [from, to], many, { relief: 1.4, sink: [0.1, 0.25], tint: CONE, ...more }];

const SHEDS: Readonly<Record<string, Sheds>> = {
  Oak: { few: [acorns(0.022, 0.034)], moss: 0.14 },
  "Red oak": { few: [acorns(0.02, 0.03)], moss: 0.08 },
  "Holm oak": { few: [acorns(0.018, 0.028)], soil: "sand" },
  "Coast live oak": { few: [acorns(0.022, 0.035)], soil: "sand" },
  Beech: { few: [["nuts", [3, 4], [0.014, 0.026], 12]] },
  "Sweet chestnut": { few: [["nuts", [7], [0.05, 0.075], 5, { relief: 1.5, sink: [0, 0.1] }], ["nuts", [6], [0.024, 0.032], 8]] },
  "American sweetgum": { few: [["nuts", [7], [0.026, 0.036], 9, { tint: "#a98f6e", relief: 1.5, sink: [0, 0.15] }]] },
  Plane: { few: [["bark", [0, 1, 2], [0.03, 0.11], 9, { high: 0.08, as: "wood", tint: "#cbd0b0" }]] },
  "California sycamore": { few: [["bark", [0, 1, 2], [0.03, 0.1], 7, { high: 0.08, as: "wood", tint: "#d3d3bd" }]], soil: "sand" },
  "Sycamore maple": { few: [keys], moss: 0.08 }, "Norway maple": { few: [keys] }, "Sugar maple": { few: [keys] }, "Bigleaf maple": { few: [keys], moss: 0.4 },
  Ash: { moss: 0.1 }, Rowan: { leaf: "rowan", moss: 0.25, soil: "peat" }, Elder: { leaf: "elder", moss: 0.1 },
  Hawthorn: { leaf: "hawthorn", moss: 0.08 }, Blackthorn: { moss: 0.05 }, "Sea buckthorn": { leaf: "seaBuckthorn", soil: "sand" },
  "Silver birch": { few: [["bark", [4], [0.02, 0.06], 4, { high: 0.35, as: "wood" }]], moss: 0.2 },
  "Black alder": { few: [cones([4], 0.012, 0.022, 26)], soil: "peat", moss: 0.12 }, "Red alder": { few: [cones([4], 0.013, 0.024, 24)], moss: 0.35 },
  "Small-leaved lime": {}, Hornbeam: {}, Aspen: { moss: 0.08 }, "Weeping willow": { soil: "peat" }, "White willow": { soil: "peat" }, "Crack willow": { soil: "peat" }, "Grey willow": { leaf: "greyWillow", soil: "peat", moss: 0.15 },
  Eucalyptus: { few: [["bark", [3, 5, 6], [0.03, 0.12], 14, { high: 0.14, as: "wood", tint: "#c8a88f" }]], soil: "red" },
  "Pacific madrone": { few: [["bark", [0, 1, 2], [0.015, 0.05], 22, { high: 0.1, as: "wood", tint: "#d98a63" }]], moss: 0.1 },
  "Southern magnolia": { few: [cones([1], 0.05, 0.09, 1.6, { tint: "#a8937f" })] },
  Spruce: { needles: [[0.012, 0.022], 0.0013, 1], few: [cones([2, 8], 0.09, 0.14, 3.4), ["bark", [3, 7, 0], [0.005, 0.016], 80, { high: 0.12, as: "wood" }]], moss: 0.36 },
  "Sitka spruce": { needles: [[0.015, 0.025], 0.0012, 1], few: [cones([2], 0.05, 0.085, 5, { tint: "#d8b890" }), ["bark", [0, 1], [0.008, 0.024], 50, { high: 0.12, as: "wood", tint: "#a89888" }]], moss: 0.5 },
  "White spruce": { needles: [[0.01, 0.018], 0.0012, 1], few: [cones([6, 2], 0.032, 0.052, 9)], moss: 0.3 },
  "Douglas fir": { needles: [[0.018, 0.03], 0.0014, 1], few: [cones([5], 0.05, 0.085, 5)], moss: 0.38 },
  "Western hemlock": { needles: [[0.008, 0.018], 0.0016, 1], few: [cones([6], 0.017, 0.026, 26)], moss: 0.5 },
  "Subalpine fir": { needles: [[0.018, 0.03], 0.0016, 1], few: [["bark", [0, 1], [0.008, 0.018], 60, { high: 0.1, as: "wood", tint: "#8f7a66" }]], moss: 0.2 },
  "European larch": { needles: [[0.018, 0.032], 0.001, 1], tones: ["#b08a4e", "#c29a57", "#9d763f", "#a89a52"], few: [cones([3], 0.026, 0.038, 9)], moss: 0.12 },
  "Western red cedar": { few: [cones([6], 0.009, 0.013, 30)], moss: 0.4 }, "Monterey cypress": { few: [cones([4], 0.022, 0.036, 7, { tint: "#c9a98c" })], soil: "sand" }, "Leyland cypress": { few: [cones([4], 0.012, 0.019, 7)] },
  "Scots pine": { few: [cones([0, 1, 7], 0.036, 0.062, 6.5), flakes], moss: 0.1 }, "Corsican pine": { few: [cones([0, 1], 0.05, 0.085, 5), flakes], soil: "sand" },
  "Monterey pine": { few: [cones([1, 7], 0.08, 0.13, 3), flakes], soil: "sand" }, "Canary Island pine": { few: [cones([0], 0.1, 0.17, 1.8), flakes], soil: "red" }, "Torrey pine": { few: [cones([0], 0.09, 0.14, 1.8), flakes], soil: "sand" },
  "Aleppo pine": { few: [cones([1, 0], 0.06, 0.1, 4), flakes], soil: "red" }, "Stone pine": { few: [cones([0, 6], 0.08, 0.115, 3.4), flakes], soil: "sand" }, "Eastern white pine": { few: [cones([2], 0.09, 0.17, 3.6, { tint: "#b89a7e" })], moss: 0.12 },
  Gorse: { needles: [[0.012, 0.024], 0.0013, 1], tones: ["#8f7446", "#a58a58", "#75603a"], soil: "peat", moss: 0.12 }, "Scotch broom": { needles: [[0.014, 0.05], 0.0014, 1], tones: ["#6f6338", "#877848", "#5a4c2e"], soil: "sand", moss: 0.1 },
};
const BEDS: Readonly<Record<NonNullable<Sheds["soil"]>, GroundBed>> = {
  loam: { as: "soil", tone: "#3b2e23", tone2: "#4d3c2d", broad: 0.024, fine: 0.009, crumbs: { cover: 0.4, size: [0.002, 0.008] } },
  peat: { as: "soil", tone: "#2b2119", tone2: "#3a2d21", broad: 0.028, fine: 0.012, crumbs: { cover: 0.5, size: [0.002, 0.009] } },
  sand: { as: "sand", tone: "#94795a", tone2: "#aa8f69", broad: 0.024, fine: 0.007, crumbs: { cover: 0.1, size: [0.001, 0.004] } },
  red: { as: "soil", tone: "#7a4f33", tone2: "#8d6243", broad: 0.02, fine: 0.007, crumbs: { cover: 0.4, size: [0.002, 0.01] } },
};

/** A tree's name inside a sentence: "beech", but "Scots pine". */
const said = (name: string) => (/^(Aleppo|American|California|Canary|Corsican|Douglas|European|Leyland|Lombardy|Mexican|Monterey|Norway|Pacific|Scot|Sitka|Torrey)/.test(name) ? name : name[0].toLowerCase() + name.slice(1));

export interface FloorOptions {
  /** How much of this year's leaf has come down: 0 in summer, when last year's lies there brown; 1 when the trees stand bare (0.5). */
  fresh?: number;
  /** How much of it is under moss (0..1). Left out: as much as grows under that tree. */
  moss?: number;
  /** How deep the litter lies, for what it does in an old wood (1). */
  deep?: number;
  /** How wide the ground is (m). */
  size?: number;
}

/**
 * The floor under a tree, or under several that stand together: `floorUnder("Beech")`, `floorUnder(["Oak", "Scots pine"])`.
 * What comes back is a recipe like any other, to be changed.
 */
export function floorUnder(trees: string | TreeSpecies | readonly (string | TreeSpecies)[], { fresh = 0.5, moss, deep = 1, size = 1.4 }: FloorOptions = {}): GroundRecipe {
  const all = (Array.isArray(trees) ? trees : [trees]) as readonly (string | TreeSpecies)[], names = all.map((t) => (typeof t === "string" ? t : t.name)), part = 1 / all.length;
  if (!all.length) throw new Error("ground: a floor under no tree");
  const old: GroundFall[] = [], few: GroundFall[] = [], young: GroundFall[] = [], last: GroundFall[] = [];
  let mossy = 0, twiggy = 0, needled = false;
  for (const [i, name] of names.entries()) {
    const t = all[i], sheds = SHEDS[name] ?? {}, look = scanLookOf(typeof t === "string" ? ({ name } as TreeSpecies) : t);
    mossy += (sheds.moss ?? 0) * part;
    const pine = look.spray === "tufts" && look.needleCm;
    const needles = sheds.needles ?? (pine ? ([[(look.needleCm! / 100) * 0.8, (look.needleCm! / 100) * 1.15], 0.0011 + look.needleCm! * 4e-5, look.needlesPerFascicle ?? 2] as const) : undefined);
    if (needles) {
      const [long, wide, bunch] = needles, tones = sheds.tones ?? NEEDLES, k = pine ? 1.3 : 1;
      old.push({ fall: "needles", deep: 1.7 * k * part * deep, long, wide, bunch, tones: NEEDLES, drift: 0.35 });
      young.push({ fall: "needles", deep: (0.15 + 0.6 * fresh) * k * part * deep, long, wide, bunch, tones });
      if (long[1] < 0.08) last.push({ fall: "needles", deep: 0.05 * k * part, long, wide, bunch, tones });
      twiggy += 12 * part; needled = true;
    } else if (look.spray === "whole" || look.spray === "fan") {
      // (A palm keeps its leaves for years and drops them whole; what lies under it is their threads.)
      old.push({ fall: "blades", deep: 0.7 * part * deep, long: [0.06, 0.34], wide: [0.002, 0.009], tones: STRAW, limp: [0.3, 0.8], patch: { cells: 3, share: 0.7, sharp: 0.1 } });
      young.push({ fall: "blades", deep: 0.16 * part * deep, long: [0.1, 0.5], wide: [0.004, 0.014], tones: ["#b7a27a", "#9c865e", "#8a8a5c"], limp: [0.1, 0.5] });
    } else {
      const of = [sheds.leaf ?? look.leaves];
      old.push({ fall: "leaves", of, deep: 2.5 * part * deep, rot: [0.2, 1], spots: [0.2, 0.9] });
      young.push({ fall: "leaves", of, deep: (0.15 + 1.1 * fresh) * part * deep, rot: [0, 0.35 - 0.2 * fresh], spots: [0, 0.6], limp: [0.12, 0.55] });
      twiggy += 8 * part;
    }
    for (const [of, pick, long, many, more] of sheds.few ?? []) few.push({ fall: "bits", of, pick, long, many: many * part, high: 0.88, as: "fruit", ...more });
  }
  const soil = SHEDS[names[0]]?.soil ?? (scanLookOf({ name: names[0] } as TreeSpecies).spray === "whole" ? "sand" : "loam"), green = moss ?? mossy;
  return {
    id: `under-${names.join("-").toLowerCase().replace(/\s+/g, "-")}`, name: `Under ${names.length > 1 ? `${names.slice(0, -1).map(said).join(", ")} and ` : ""}${said(names.at(-1)!)}`, size,
    bed: BEDS[soil],
    falls: [
      ...old,
      ...(green > 0.02 ? [{ fall: "moss", of: "feather", deep: 1.2, patch: { cells: 3, share: Math.min(0.95, green), sharp: 0.72 } } as const] : []),
      { fall: "sticks", many: twiggy, long: [0.04, 0.26], thick: [0.0014, 0.007], tones: ["#5f5042", "#75675a", "#4b3d31", "#87796a"] },
      // (Leaves cover a cone. Needles would stand round it like a burr: it lies on them, and a few short ones on it.)
      ...(needled ? [...young, ...few, ...last] : [...few, ...young]),
    ],
  };
}

/** A floor with its needles as orange as rust, which is how every floor of needles was made up to 0.2: `rustyNeedles(floorUnder("Spruce"))`. */
export const rustyNeedles = (recipe: GroundRecipe): GroundRecipe => ({ ...recipe, falls: recipe.falls.map((f) => (f.fall === "needles" ? { ...f, tones: RUST } : f)) });
