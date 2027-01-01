// Declarative species table and seasonal phenology curves. The plants of three groups (dry lands, the tropics, wild
// flowers) have lists of their own in `herbs/`, and are part of the one table here.

import { DRY_HABITS, DRY_SPECIES, DRY_WOODY } from "./herbs/drySpecies.ts";
import { TROPIC_HABITS, TROPIC_SPECIES, TROPIC_WOODY } from "./herbs/tropicSpecies.ts";
import { WILD_HABITS, WILD_SPECIES, WILD_WOODY } from "./herbs/wildSpecies.ts";
import { FOREST_HABITS, FOREST_WOODY } from "./herbs/forestSpecies.ts";
import { LEGACY_HABITS, WORLD_HABITS, WORLD_SPECIES, WORLD_WOODY } from "./herbs/worldSpecies.ts";

export type FloraArchetype = "cushion" | "rosette" | "forb" | "fungi" | "deadwood" | "bracket" | "epiphyte";
export const FLORA_ARCHETYPES: readonly FloraArchetype[] = ["cushion", "rosette", "forb", "fungi", "deadwood", "bracket", "epiphyte"];

/**
 * How a species changes through the year. `deciduous`: shrinks back in winter, leafs out in spring, turns
 * in autumn (bilberry, foxglove, cloudberry). `herbaceous`: dies back to the crown, its dead fronds lying
 * brown and low through winter, unfurling again in late spring (lady fern, royal fern, bracken). `summerHerb`: up from
 * the root in April, in flower from June to August, yellowing from September, gone by December (the tall herbs).
 */
export type SeasonMode = "evergreen" | "deciduous" | "vernal" | "heather" | "autumnFungi" | "herbaceous" | "summerHerb";

export const SEASON_CODE: Record<SeasonMode, number> = {
  evergreen: 0,
  deciduous: 1,
  vernal: 2,
  heather: 3,
  autumnFungi: 4,
  herbaceous: 5,
  summerHerb: 6,
};

/**
 * How the plants of `herbs.ts` grow: each habit is its own way of branching, leafing and flowering, drawn from its own
 * pictures. A species with a habit is drawn by it, whatever its archetype; its colours recolour the pictures
 * (a species in the habit's own colours, those of the shipped one, has them as they were taken).
 */
const BASE_HABITS = [
  "umbel", "iris", "reed", "nettle", "spire", "bramble", "lily", "ivyCarpet", "mercury", "clover", "hazel", "rose",
  "daisy", "campion", "meadowsweet", "thistle", "dock",
] as const;
export type FloraHabit =
  | (typeof BASE_HABITS)[number]
  | keyof typeof DRY_HABITS
  | keyof typeof TROPIC_HABITS
  | keyof typeof WILD_HABITS
  | keyof typeof FOREST_HABITS
  | keyof typeof LEGACY_HABITS
  | keyof typeof WORLD_HABITS;
export const FLORA_HABITS: readonly FloraHabit[] = [
  ...BASE_HABITS,
  ...(Object.keys({ ...DRY_HABITS, ...TROPIC_HABITS, ...WILD_HABITS, ...FOREST_HABITS, ...LEGACY_HABITS, ...WORLD_HABITS }) as FloraHabit[]),
];
/** The canes, trunks and stems of these stay through the winter; only their leaves go. */
export const WOODY_HABITS: ReadonlySet<FloraHabit> = new Set<FloraHabit>([
  "bramble", "hazel", "rose", ...DRY_WOODY, ...TROPIC_WOODY, ...WILD_WOODY, ...FOREST_WOODY, ...WORLD_WOODY,
]);

export interface FloraSpecies {
  id: string;
  name: string;
  latin: string;
  archetype: FloraArchetype;
  season: SeasonMode;
  /** Nominal height (m); for `deadwood`, trunk diameter (m). */
  height: number;
  /** Nominal radius (m); for `deadwood`, half-length (m). */
  radius: number;
  /** Primary sRGB hex colour (leaf/sprig/cap/bark). */
  foliageColor: string;
  /** Basal stem, underside gill/pore, or inner wood sRGB hex colour. */
  baseColor: string;
  /** Seasonal accent sRGB hex colour (heather bloom, petals, autumn russet, warts, log moss). */
  accentColor: string;
  /** Accent coverage or intensity in `[0, 1]`. */
  accentShare: number;
  /** Sub-part count (fronds up to 12, forb stalks up to 3, fungi caps up to 3). */
  parts: number;
  /** Form parameter `[0, 1]`: frond arch, cushion flatness, or moss saddle coverage. */
  arch: number;
  /** Leaf form: `0` smooth sedge/grass-like blades, `1` toothed pinnate fern fronds, `2` undivided strap fronds (hart's-tongue). */
  pinnate: number;
  /** Wind resistance `[0, 1]`. */
  stiffness: number;
  /** Maximum draw distance (m) before melting into the ground. */
  maxRange: number;
  /** Drawn as a tall herb, water plant or bramble of this habit (`FLORA_HABITS`). Left out: the archetype's own shapes. */
  habit?: FloraHabit;
}

export interface FloraSeasonState {
  scale: number;
  bloom: number;
  autumn: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate seasonal height/growth scale, bloom intensity, and autumn turn in `[0, 1]`.
 * Mirrored step-for-step in TSL inside `src/flora/engine.ts`.
 */
export function evalFloraSeason(season: SeasonMode, dayOfYear: number): FloraSeasonState {
  const d = ((dayOfYear - 1) % 365 + 365) % 365 + 1;

  if (season === "evergreen") {
    return { scale: 1, bloom: 1, autumn: 0 };
  }

  if (season === "heather") {
    const bloom = clamp01(smoothstep(195, 222, d) * (1 - smoothstep(252, 278, d)));
    return { scale: 1, bloom, autumn: 0 };
  }

  if (season === "deciduous") {
    // (Back to its winter size by late November, the size it keeps until it leafs out: no jump at the new year.)
    const unfurl = smoothstep(88, 128, d);
    const persist = 1 - smoothstep(290, 330, d);
    const scale = clamp01(0.38 + 0.62 * Math.min(unfurl, persist));
    // (Turned from autumn until it leafs out again, through the new year.)
    const autumn = clamp01(Math.max(smoothstep(245, 280, d), 1 - unfurl));
    const bloom = clamp01(smoothstep(140, 170, d) * (1 - smoothstep(235, 265, d)));
    return { scale, bloom, autumn };
  }

  if (season === "herbaceous") {
    // Crosiers unfurl from late April; the fronds turn from September, collapse in October and November,
    // and lie brown at an eighth of their height until the new ones come up.
    const emerge = smoothstep(95, 140, d);
    const dieback = 1 - smoothstep(285, 325, d);
    const scale = clamp01(0.12 + 0.88 * Math.min(emerge, dieback));
    const autumn = clamp01(Math.max(smoothstep(250, 290, d), 1 - emerge));
    return { scale, bloom: 0, autumn };
  }

  if (season === "summerHerb") {
    if (d < 85 || d > 345) return { scale: 0, bloom: 0, autumn: 0 };
    const scale = clamp01(Math.min(smoothstep(85, 145, d), 1 - 0.9 * smoothstep(290, 340, d)));
    return { scale, bloom: clamp01(smoothstep(140, 168, d) * (1 - smoothstep(225, 260, d))), autumn: clamp01(smoothstep(235, 290, d)) };
  }

  if (season === "vernal") {
    if (d < 55 || d > 330) return { scale: 0, bloom: 0, autumn: 0 };
    const emerge = smoothstep(60, 92, d);
    const dieback = 1 - 0.78 * smoothstep(162, 192, d);
    const scale = clamp01(Math.min(emerge, dieback));
    const bloom = clamp01(smoothstep(88, 108, d) * (1 - smoothstep(158, 185, d)));
    return { scale, bloom, autumn: 0 };
  }

  // "autumnFungi"
  if (d < 120 || d > 335) return { scale: 0, bloom: 1, autumn: 0 };
  const early = 0.58 * smoothstep(130, 162, d) * (1 - smoothstep(212, 235, d));
  const autumnFlush = smoothstep(215, 250, d) * (1 - smoothstep(305, 332, d));
  return { scale: clamp01(Math.max(early, autumnFlush)), bloom: 1, autumn: 0 };
}

export const FLORA_SPECIES = {
  heather: {
    id: "heather",
    name: "Common heather (Lyng)",
    latin: "Calluna vulgaris",
    archetype: "cushion",
    season: "heather",
    height: 0.42,
    radius: 0.62,
    foliageColor: "#3e4e2a",
    baseColor: "#2d241b",
    accentColor: "#9c56a8",
    accentShare: 0.88,
    parts: 14,
    arch: 0.35,
    pinnate: 0,
    stiffness: 0.78,
    maxRange: 95,
    habit: "heather",
  },
  bellHeather: {
    id: "bellHeather",
    name: "Bell heather",
    latin: "Erica cinerea",
    archetype: "cushion",
    season: "heather",
    height: 0.34,
    radius: 0.48,
    foliageColor: "#334729",
    baseColor: "#2b211a",
    accentColor: "#b84495",
    accentShare: 0.82,
    parts: 14,
    arch: 0.32,
    pinnate: 0,
    stiffness: 0.8,
    maxRange: 85,
    habit: "bellHeather",
  },
  bilberry: {
    id: "bilberry",
    name: "Bilberry",
    latin: "Vaccinium myrtillus",
    archetype: "cushion",
    season: "deciduous",
    height: 0.36,
    radius: 0.52,
    foliageColor: "#4f7a38",
    baseColor: "#384b26",
    accentColor: "#b85c38",
    accentShare: 0.55,
    parts: 12,
    arch: 0.4,
    pinnate: 1,
    stiffness: 0.72,
    maxRange: 75,
    habit: "bilberry",
  },
  crowberry: {
    id: "crowberry",
    name: "Crowberry",
    latin: "Empetrum nigrum",
    archetype: "cushion",
    season: "evergreen",
    height: 0.24,
    radius: 0.58,
    foliageColor: "#2f4725",
    baseColor: "#241e18",
    accentColor: "#1d1d24",
    accentShare: 0.12,
    parts: 14,
    arch: 0.22,
    pinnate: 0,
    stiffness: 0.85,
    maxRange: 85,
    habit: "crowberry",
  },
  bracken: {
    id: "bracken",
    name: "Bracken",
    latin: "Pteridium aquilinum",
    archetype: "rosette",
    season: "herbaceous",
    height: 1.05,
    radius: 0.92,
    foliageColor: "#487330",
    baseColor: "#3b4c24",
    accentColor: "#9c5625",
    accentShare: 0.9,
    parts: 9,
    arch: 0.68,
    pinnate: 1,
    stiffness: 0.48,
    maxRange: 90,
  },
  ladyFern: {
    id: "ladyFern",
    name: "Lady fern",
    latin: "Athyrium filix-femina",
    archetype: "rosette",
    season: "herbaceous",
    height: 0.74,
    radius: 0.68,
    foliageColor: "#538538",
    baseColor: "#3b5927",
    accentColor: "#987c32",
    accentShare: 0.65,
    parts: 12,
    arch: 0.55,
    pinnate: 1,
    stiffness: 0.4,
    maxRange: 65,
  },
  swordFern: {
    id: "swordFern",
    name: "Sword fern",
    latin: "Blechnum spicant",
    archetype: "rosette",
    season: "evergreen",
    height: 0.52,
    radius: 0.56,
    foliageColor: "#356129",
    baseColor: "#263f1e",
    accentColor: "#4e7030",
    accentShare: 0.2,
    parts: 11,
    arch: 0.48,
    pinnate: 1,
    stiffness: 0.62,
    maxRange: 65,
  },
  forestSedge: {
    id: "forestSedge",
    name: "Wood sedge",
    latin: "Carex sylvatica",
    archetype: "rosette",
    season: "evergreen",
    height: 0.46,
    radius: 0.42,
    foliageColor: "#5f8a42",
    baseColor: "#3d5528",
    accentColor: "#8c9c56",
    accentShare: 0.25,
    parts: 12,
    arch: 0.76,
    pinnate: 0,
    stiffness: 0.32,
    maxRange: 55,
    habit: "forestSedge",
  },
  bluebell: {
    id: "bluebell",
    name: "English bluebell",
    latin: "Hyacinthoides non-scripta",
    archetype: "forb",
    season: "vernal",
    height: 0.36,
    radius: 0.24,
    foliageColor: "#3d6a2d",
    baseColor: "#2d4c21",
    accentColor: "#5c6ee0",
    accentShare: 0.9,
    parts: 3,
    arch: 0.5,
    pinnate: 0,
    stiffness: 0.38,
    maxRange: 55,
    habit: "bluebell",
  },
  woodAnemone: {
    id: "woodAnemone",
    name: "Wood anemone",
    latin: "Anemone nemorosa",
    archetype: "forb",
    season: "vernal",
    height: 0.2,
    radius: 0.19,
    foliageColor: "#4a7334",
    baseColor: "#355224",
    accentColor: "#f3f1ea",
    accentShare: 0.92,
    parts: 2,
    arch: 0.35,
    pinnate: 0,
    stiffness: 0.42,
    maxRange: 42,
    habit: "woodAnemone",
  },
  ramsons: {
    id: "ramsons",
    name: "Ramsons (Wild garlic)",
    latin: "Allium ursinum",
    archetype: "forb",
    season: "vernal",
    height: 0.34,
    radius: 0.28,
    foliageColor: "#4f8435",
    baseColor: "#386026",
    accentColor: "#f6f7f2",
    accentShare: 0.85,
    parts: 2,
    arch: 0.28,
    pinnate: 0,
    stiffness: 0.5,
    maxRange: 50,
    habit: "ramsons",
  },
  foxglove: {
    id: "foxglove",
    name: "Foxglove",
    latin: "Digitalis purpurea",
    archetype: "forb",
    season: "deciduous",
    height: 1.08,
    radius: 0.28,
    foliageColor: "#426a30",
    baseColor: "#2f4d22",
    accentColor: "#be5494",
    accentShare: 0.95,
    parts: 2,
    arch: 0.45,
    pinnate: 0,
    stiffness: 0.55,
    maxRange: 90,
    habit: "spire",
  },
  flyAgaric: {
    id: "flyAgaric",
    name: "Fly agaric",
    latin: "Amanita muscaria",
    archetype: "fungi",
    season: "autumnFungi",
    height: 0.16,
    radius: 0.13,
    foliageColor: "#d6241b",
    baseColor: "#ece4d3",
    accentColor: "#f7f3ea",
    accentShare: 0.85,
    parts: 2,
    arch: 0.4,
    pinnate: 0,
    stiffness: 0.96,
    maxRange: 30,
    habit: "flyAgaric",
  },
  chanterelle: {
    id: "chanterelle",
    name: "Chanterelle",
    latin: "Cantharellus cibarius",
    archetype: "fungi",
    season: "autumnFungi",
    height: 0.09,
    radius: 0.09,
    foliageColor: "#eba81c",
    baseColor: "#d99b2a",
    accentColor: "#f2c14e",
    accentShare: 0.0,
    parts: 3,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.98,
    maxRange: 24,
    habit: "chanterelle",
  },
  boletus: {
    id: "boletus",
    name: "Penny bun (Boletus)",
    latin: "Boletus edulis",
    archetype: "fungi",
    season: "autumnFungi",
    height: 0.15,
    radius: 0.12,
    foliageColor: "#6d4628",
    baseColor: "#e6dcc5",
    accentColor: "#a28558",
    accentShare: 0.0,
    parts: 2,
    arch: 0.5,
    pinnate: 0,
    stiffness: 0.98,
    maxRange: 28,
    habit: "boletus",
  },
  nurseLog: {
    id: "nurseLog",
    name: "Mossy nurse log",
    latin: "Deadwood",
    archetype: "deadwood",
    season: "evergreen",
    height: 0.3,
    radius: 1.45,
    foliageColor: "#463628",
    baseColor: "#2d2118",
    accentColor: "#3f6a28",
    accentShare: 0.72,
    parts: 2,
    arch: 0.5,
    pinnate: 0,
    stiffness: 1.0,
    maxRange: 85,
    habit: "nurseLog",
  },
  tinderConk: {
    id: "tinderConk",
    name: "Tinder bracket fungus",
    latin: "Fomes fomentarius",
    archetype: "bracket",
    season: "evergreen",
    height: 0.14,
    radius: 0.18,
    foliageColor: "#5c4d40",
    baseColor: "#cfc3ad",
    accentColor: "#9c8e7b",
    accentShare: 0.8,
    parts: 3,
    arch: 0.45,
    pinnate: 0,
    stiffness: 0.99,
    maxRange: 38,
    habit: "tinderConk",
  },
  sulphurShelf: {
    id: "sulphurShelf",
    name: "Chicken of the woods",
    latin: "Laetiporus sulphureus",
    archetype: "bracket",
    season: "autumnFungi",
    height: 0.16,
    radius: 0.24,
    foliageColor: "#e07a1e",
    baseColor: "#f2c938",
    accentColor: "#f5d547",
    accentShare: 0.9,
    parts: 3,
    arch: 0.4,
    pinnate: 0,
    stiffness: 0.98,
    maxRange: 42,
    habit: "sulphurShelf",
  },
  climbingIvy: {
    id: "climbingIvy",
    name: "Atlantic ivy",
    latin: "Hedera helix",
    archetype: "epiphyte",
    season: "evergreen",
    height: 1.65,
    radius: 0.28,
    foliageColor: "#274d22",
    baseColor: "#3d3328",
    accentColor: "#598245",
    accentShare: 0.35,
    parts: 10,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.72,
    maxRange: 65,
    habit: "climbingIvy",
  },
  beardLichen: {
    id: "beardLichen",
    name: "Beard lichen",
    latin: "Usnea",
    archetype: "epiphyte",
    season: "evergreen",
    height: 0.62,
    radius: 0.22,
    foliageColor: "#8d9e7e",
    baseColor: "#57634d",
    accentColor: "#b5c4a4",
    accentShare: 0.6,
    parts: 8,
    arch: 0.92,
    pinnate: 0,
    stiffness: 0.18,
    maxRange: 55,
    habit: "beardLichen",
  },
  woodSorrel: {
    id: "woodSorrel",
    name: "Wood sorrel",
    latin: "Oxalis acetosella",
    archetype: "forb",
    season: "vernal",
    height: 0.12,
    radius: 0.16,
    foliageColor: "#578c3a",
    baseColor: "#3c5e28",
    accentColor: "#f5eff7",
    accentShare: 0.88,
    parts: 3,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.35,
    maxRange: 38,
    habit: "woodSorrel",
  },
  cottonGrassTussock: {
    id: "cottonGrassTussock",
    name: "Hare's-tail cotton-grass",
    latin: "Eriophorum vaginatum",
    archetype: "rosette",
    season: "evergreen",
    height: 0.44,
    radius: 0.36,
    foliageColor: "#537843",
    baseColor: "#364a2a",
    accentColor: "#f8f8f5",
    accentShare: 0.98,
    parts: 11,
    arch: 0.42,
    pinnate: 0,
    stiffness: 0.44,
    maxRange: 62,
    habit: "cottonGrassTussock",
  },
  royalFern: {
    id: "royalFern",
    name: "Royal fern",
    latin: "Osmunda regalis",
    archetype: "rosette",
    season: "herbaceous",
    height: 1.18,
    radius: 0.96,
    foliageColor: "#4f8236",
    baseColor: "#3c5725",
    accentColor: "#a8682c",
    accentShare: 0.72,
    parts: 10,
    arch: 0.52,
    pinnate: 1,
    stiffness: 0.52,
    maxRange: 88,
  },
  hartstongueFern: {
    id: "hartstongueFern",
    name: "Hart's-tongue fern",
    latin: "Asplenium scolopendrium",
    archetype: "rosette",
    season: "evergreen",
    height: 0.42,
    radius: 0.44,
    foliageColor: "#3e752c",
    baseColor: "#294d1d",
    accentColor: "#639644",
    accentShare: 0.35,
    parts: 9,
    arch: 0.58,
    pinnate: 2,
    stiffness: 0.58,
    maxRange: 56,
  },
  cistusScrub: {
    id: "cistusScrub",
    name: "Grey-leaved cistus",
    latin: "Cistus albidus",
    archetype: "cushion",
    season: "evergreen",
    height: 0.56,
    radius: 0.64,
    foliageColor: "#687d63",
    baseColor: "#3b352c",
    accentColor: "#d96ba8",
    accentShare: 0.78,
    parts: 12,
    arch: 0.38,
    pinnate: 1,
    stiffness: 0.76,
    maxRange: 85,
    habit: "cistusScrub",
  },
  cloudberry: {
    id: "cloudberry",
    name: "Cloudberry",
    latin: "Rubus chamaemorus",
    archetype: "forb",
    season: "deciduous",
    height: 0.18,
    radius: 0.2,
    foliageColor: "#4e7532",
    baseColor: "#384f24",
    accentColor: "#e89830",
    accentShare: 0.86,
    parts: 2,
    arch: 0.32,
    pinnate: 0,
    stiffness: 0.48,
    maxRange: 38,
    habit: "cloudberry",
  },
  inkcap: {
    id: "inkcap",
    name: "Common inkcap",
    latin: "Coprinopsis atramentaria",
    archetype: "fungi",
    season: "autumnFungi",
    height: 0.13,
    radius: 0.08,
    foliageColor: "#9e9a92",
    baseColor: "#dcd8cf",
    accentColor: "#4a4540",
    accentShare: 0.55,
    parts: 3,
    arch: 0.22,
    pinnate: 0,
    stiffness: 0.95,
    maxRange: 26,
    habit: "inkcap",
  },
  turkeyTail: {
    id: "turkeyTail",
    name: "Turkey tail bracket",
    latin: "Trametes versicolor",
    archetype: "bracket",
    season: "evergreen",
    height: 0.09,
    radius: 0.16,
    foliageColor: "#6e4e38",
    baseColor: "#e6dfd2",
    accentColor: "#c8b08a",
    accentShare: 0.85,
    parts: 3,
    arch: 0.35,
    pinnate: 0,
    stiffness: 0.99,
    maxRange: 34,
    habit: "turkeyTail",
  },
  cowParsley: {
    id: "cowParsley",
    name: "Cow parsley",
    latin: "Anthriscus sylvestris",
    archetype: "forb",
    season: "summerHerb",
    height: 1.05,
    radius: 0.42,
    foliageColor: "#5d7431",
    baseColor: "#838050",
    accentColor: "#e2e0d2",
    accentShare: 0.9,
    parts: 3,
    arch: 0.5,
    pinnate: 0,
    stiffness: 0.34,
    maxRange: 120,
    habit: "umbel",
  },
  yellowFlag: {
    id: "yellowFlag",
    name: "Yellow flag iris",
    latin: "Iris pseudacorus",
    archetype: "rosette",
    season: "summerHerb",
    height: 0.95,
    radius: 0.24,
    foliageColor: "#5e7745",
    baseColor: "#83803f",
    accentColor: "#e9bf43",
    accentShare: 0.75,
    parts: 4,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.5,
    maxRange: 110,
    habit: "iris",
  },
  reedmace: {
    id: "reedmace",
    name: "Bulrush (Reedmace)",
    latin: "Typha latifolia",
    archetype: "rosette",
    season: "summerHerb",
    height: 1.75,
    radius: 0.3,
    foliageColor: "#67765a",
    baseColor: "#5f6f4c",
    accentColor: "#6b4326",
    accentShare: 0.7,
    parts: 2,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.42,
    maxRange: 150,
    habit: "reed",
  },
  stingingNettle: {
    id: "stingingNettle",
    name: "Stinging nettle",
    latin: "Urtica dioica",
    archetype: "forb",
    season: "summerHerb",
    height: 0.95,
    radius: 0.2,
    foliageColor: "#3f5b26",
    baseColor: "#4e5726",
    accentColor: "#a9ab74",
    accentShare: 0.4,
    parts: 5,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.55,
    maxRange: 90,
    habit: "nettle",
  },
  bramble: {
    id: "bramble",
    name: "Bramble (Blackberry)",
    latin: "Rubus fruticosus",
    archetype: "cushion",
    season: "deciduous",
    height: 0.62,
    radius: 1.0,
    foliageColor: "#40602b",
    baseColor: "#6d4636",
    accentColor: "#f0e6e6",
    accentShare: 0.6,
    parts: 7,
    arch: 0.8,
    pinnate: 0,
    stiffness: 0.6,
    maxRange: 100,
    habit: "bramble",
  },
  waterLily: {
    id: "waterLily",
    name: "White water-lily",
    latin: "Nymphaea alba",
    archetype: "rosette",
    season: "summerHerb",
    height: 0.06,
    radius: 0.68,
    foliageColor: "#476a2f",
    baseColor: "#5c6a35",
    accentColor: "#f3f3ea",
    accentShare: 0.7,
    parts: 2,
    arch: 0,
    pinnate: 0,
    stiffness: 0.95,
    maxRange: 110,
    habit: "lily",
  },
  groundIvy: {
    id: "groundIvy",
    name: "Ivy on the ground",
    latin: "Hedera helix",
    archetype: "cushion",
    season: "evergreen",
    height: 0.1,
    radius: 0.5,
    foliageColor: "#48602f",
    baseColor: "#7f7359",
    accentColor: "#598245",
    accentShare: 0.1,
    parts: 7,
    arch: 0,
    pinnate: 0,
    stiffness: 0.9,
    maxRange: 45,
    habit: "ivyCarpet",
  },
  dogsMercury: {
    id: "dogsMercury",
    name: "Dog's mercury",
    latin: "Mercurialis perennis",
    archetype: "forb",
    season: "deciduous",
    height: 0.25,
    radius: 0.27,
    foliageColor: "#4a7031",
    baseColor: "#4e5726",
    accentColor: "#9aa860",
    accentShare: 0.1,
    parts: 8,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.6,
    maxRange: 50,
    habit: "mercury",
  },
  whiteClover: {
    id: "whiteClover",
    name: "White clover",
    latin: "Trifolium repens",
    archetype: "forb",
    season: "summerHerb",
    height: 0.12,
    radius: 0.29,
    foliageColor: "#5f8a3c",
    baseColor: "#83803f",
    accentColor: "#efece0",
    accentShare: 0.7,
    parts: 4,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.7,
    maxRange: 40,
    habit: "clover",
  },
  hazelSapling: {
    id: "hazelSapling",
    name: "Hazel sapling",
    latin: "Corylus avellana",
    archetype: "cushion",
    season: "deciduous",
    height: 1.6,
    radius: 0.75,
    foliageColor: "#5d7c3a",
    baseColor: "#7f7359",
    accentColor: "#c8b070",
    accentShare: 0.1,
    parts: 5,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.55,
    maxRange: 140,
    habit: "hazel",
  },
  dogRose: {
    id: "dogRose",
    name: "Dog rose",
    latin: "Rosa canina",
    archetype: "cushion",
    season: "deciduous",
    height: 1.15,
    radius: 0.95,
    foliageColor: "#5a7a3c",
    baseColor: "#6d4636",
    accentColor: "#f0c3cd",
    accentShare: 0.75,
    parts: 6,
    arch: 0.7,
    pinnate: 0,
    stiffness: 0.58,
    maxRange: 120,
    habit: "rose",
  },
  oxeyeDaisy: {
    id: "oxeyeDaisy",
    name: "Oxeye daisy",
    latin: "Leucanthemum vulgare",
    archetype: "forb",
    season: "summerHerb",
    height: 0.55,
    radius: 0.18,
    foliageColor: "#4c6b33",
    baseColor: "#838050",
    accentColor: "#f4f2ea",
    accentShare: 0.9,
    parts: 6,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.4,
    maxRange: 70,
    habit: "daisy",
  },
  redCampion: {
    id: "redCampion",
    name: "Red campion",
    latin: "Silene dioica",
    archetype: "forb",
    season: "summerHerb",
    height: 0.68,
    radius: 0.18,
    foliageColor: "#4a7031",
    baseColor: "#6d4636",
    accentColor: "#d4568e",
    accentShare: 0.9,
    parts: 5,
    arch: 0.2,
    pinnate: 0,
    stiffness: 0.4,
    maxRange: 70,
    habit: "campion",
  },
  meadowsweet: {
    id: "meadowsweet",
    name: "Meadowsweet",
    latin: "Filipendula ulmaria",
    archetype: "forb",
    season: "summerHerb",
    height: 1.1,
    radius: 0.26,
    foliageColor: "#5a7a3c",
    baseColor: "#6d4636",
    accentColor: "#ece4c8",
    accentShare: 0.85,
    parts: 4,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.42,
    maxRange: 110,
    habit: "meadowsweet",
  },
  spearThistle: {
    id: "spearThistle",
    name: "Spear thistle",
    latin: "Cirsium vulgare",
    archetype: "forb",
    season: "summerHerb",
    height: 1.05,
    radius: 0.3,
    foliageColor: "#5a7442",
    baseColor: "#838050",
    accentColor: "#a8559a",
    accentShare: 0.8,
    parts: 2,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.62,
    maxRange: 90,
    habit: "thistle",
  },
  broadDock: {
    id: "broadDock",
    name: "Broad-leaved dock",
    latin: "Rumex obtusifolius",
    archetype: "forb",
    season: "summerHerb",
    height: 1.0,
    radius: 0.28,
    foliageColor: "#5b7638",
    baseColor: "#6d4636",
    accentColor: "#8a4a2a",
    accentShare: 0.8,
    parts: 2,
    arch: 0.3,
    pinnate: 0,
    stiffness: 0.6,
    maxRange: 90,
    habit: "dock",
  },
  ...DRY_SPECIES,
  ...TROPIC_SPECIES,
  ...WILD_SPECIES,
  ...WORLD_SPECIES,
} satisfies Record<string, FloraSpecies>;

const shipped: readonly FloraSpecies[] = Object.values(FLORA_SPECIES);
/** The herbs, shrubs and water plants with a habit of their own. Apart from `ALL_FLORA_SPECIES`, which hosts plant one of each of: they would fetch every herb's pictures. */
export const HERB_FLORA_SPECIES: readonly FloraSpecies[] = shipped.filter((s) => s.habit && s.id !== "foxglove" && !(s.habit in FOREST_HABITS) && !(s.habit in LEGACY_HABITS));
/** The 28 species a biome is made of. */
export const ALL_FLORA_SPECIES: readonly FloraSpecies[] = shipped.filter((s) => !HERB_FLORA_SPECIES.includes(s));
/** How many species one `createFlora` can draw: all that ship, and some of your own. */
export const MAX_FLORA_SPECIES = 256;
