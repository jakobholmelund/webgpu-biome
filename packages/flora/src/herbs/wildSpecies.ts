// Wild flowers: the plants of meadows, mountains, coasts and wet ground. How each grows is in wild.ts.

import type { FloraSpecies } from "../species.ts";

/** Each habit's name in the code, and what the lab calls it. */
export const WILD_HABITS = {
  poppy: "Silk bowls on hairy stalks (field poppy)",
  cornflower: "Ragged blue heads (cornflower)",
  lupin: "Pea-flower spires (lupin)",
  fireweed: "Magenta spires over narrow leaves (fireweed)",
  sunflower: "Heavy golden heads (sunflower)",
  daffodil: "Trumpets in clumps (daffodil)",
  snowdrop: "Hanging white bells in clumps (snowdrop)",
  horsetail: "Whorls of green rods (horsetail)",
  giantHorsetail: "Tall white stems in bottle brushes (great horsetail)",
  lotus: "Round leaves over water (lotus)",
  thrift: "Pink balls over a cushion (thrift)",
  marshMarigold: "Golden cups by water (marsh marigold)",
  yarrow: "White plates over feathery leaves (yarrow)",
  goldenrod: "Golden plumes (goldenrod)",
  edelweiss: "Woolly stars (edelweiss)",
  gentian: "Deep blue trumpets on the turf (gentian)",
} as const satisfies Record<string, string>;

/**
 * Flowers of two colours. The species' colour does not lie over the whole of their pictures: it takes the place of what is blue in them, and a white
 * mark, a green calyx or a stalk keeps its own. A flower's own number is its age, 0 the oldest: up to `faded` it is still turning redder, by `old`.
 */
export const TWO_TONED: ReadonlySet<string> = new Set<keyof typeof WILD_HABITS>(["lupin"]);
export const PETAL_AGE = { old: [0.98, 0.52, 0.7], faded: 0.34 } as const;
/** Those whose stems and trunks stand all year; in winter only their leaves go, if they are not evergreen. */
export const WILD_WOODY: readonly (keyof typeof WILD_HABITS)[] = [];

/**
 * Some keep to none of the season modes. The day they begin to come up and are up, the first flower and all of them, the
 * flowers begin to go and are over, the plant begins to go back and is gone. (Up from day 0 and never back: there all year.)
 * It turns yellow as it goes back, or from the ninth of these days to the tenth.
 */
const YEARS: Partial<Record<keyof typeof WILD_HABITS, readonly [number, number, number, number, number, number, number, number, number?, number?]>> = {
  daffodil: [36, 78, 72, 92, 112, 134, 150, 196],
  snowdrop: [4, 38, 26, 44, 78, 98, 108, 146],
  thrift: [0, 0, 118, 145, 196, 226, 999, 999],
  marshMarigold: [58, 108, 84, 112, 150, 188, 255, 318],
  goldenrod: [82, 215, 196, 226, 262, 294, 290, 342],
  // (`summerHerb` as it is, for these two are in SPROUTS.)
  lupin: [85, 145, 140, 168, 225, 260, 290, 340, 235, 290],
  fireweed: [85, 145, 140, 168, 225, 260, 290, 340, 235, 290],
};
/** Green to the tip until they flower: over these days the leaves with a number over 0.97 (`SPROUT` in ./wild.ts) give way to the flowers. */
const SPROUTS: Partial<Record<keyof typeof WILD_HABITS, readonly [number, number]>> = { goldenrod: [190, 222], lupin: [138, 166], fireweed: [138, 166] };
const ease = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** What `evalFloraSeason` says, for a habit with a year of its own. */
export function wildYear(habit: string, day: number): { scale: number; bloom: number; autumn: number; leaf: number } | undefined {
  const y = YEARS[habit as keyof typeof YEARS], green = SPROUTS[habit as keyof typeof SPROUTS];
  if (!y) return undefined;
  const d = (((day - 1) % 365) + 365) % 365 + 1, stays = y[7] > 365;
  return { leaf: green ? 1 - 0.05 * ease(...green, d) : 1, scale: stays ? 1 : Math.min(ease(y[0], y[1], d), 1 - ease(y[6], y[7], d)), bloom: ease(y[2], y[3], d) * (1 - ease(y[4], y[5], d)), autumn: stays ? 0 : ease(y[8] ?? y[6] - 12, y[9] ?? (y[6] + y[7]) / 2, d) };
}

export const WILD_SPECIES = {
  poppy: {
    id: "poppy", name: "Field poppy", latin: "Papaver rhoeas", archetype: "forb", season: "summerHerb", height: 0.58, radius: 0.2,
    foliageColor: "#6b8a55", baseColor: "#6f8a50", accentColor: "#d4301f", accentShare: 0.9, parts: 6, arch: 0.3, pinnate: 0, stiffness: 0.25, maxRange: 80, habit: "poppy",
  },
  cornflower: {
    id: "cornflower", name: "Cornflower", latin: "Centaurea cyanus", archetype: "forb", season: "summerHerb", height: 0.68, radius: 0.2,
    foliageColor: "#7d9165", baseColor: "#7f9172", accentColor: "#4a5fc4", accentShare: 0.9, parts: 7, arch: 0.3, pinnate: 0, stiffness: 0.3, maxRange: 70, habit: "cornflower",
  },
  lupin: {
    id: "lupin", name: "Lupin", latin: "Lupinus polyphyllus", archetype: "forb", season: "summerHerb", height: 0.92, radius: 0.34,
    foliageColor: "#4d7238", baseColor: "#6f8a50", accentColor: "#4f3a9c", accentShare: 0.9, parts: 3, arch: 0.25, pinnate: 1, stiffness: 0.45, maxRange: 90, habit: "lupin",
  },
  lupinPink: {
    id: "lupinPink", name: "Lupin (pink)", latin: "Lupinus polyphyllus", archetype: "forb", season: "summerHerb", height: 0.86, radius: 0.33,
    foliageColor: "#4d7238", baseColor: "#6f8a50", accentColor: "#bf6390", accentShare: 0.9, parts: 3, arch: 0.25, pinnate: 1, stiffness: 0.45, maxRange: 90, habit: "lupin",
  },
  // (The flowers' pictures are white: this one is the others' model, see HABIT_MODEL in ../herbLayer.ts.)
  lupinWhite: {
    id: "lupinWhite", name: "Lupin (white)", latin: "Lupinus polyphyllus", archetype: "forb", season: "summerHerb", height: 0.92, radius: 0.34,
    foliageColor: "#4d7238", baseColor: "#6f8a50", accentColor: "#efeee6", accentShare: 0.9, parts: 3, arch: 0.25, pinnate: 1, stiffness: 0.45, maxRange: 90, habit: "lupin",
  },
  fireweed: {
    id: "fireweed", name: "Fireweed", latin: "Chamaenerion angustifolium", archetype: "forb", season: "summerHerb", height: 1.36, radius: 0.3,
    foliageColor: "#4c6f3a", baseColor: "#8a4a3c", accentColor: "#b45aa2", accentShare: 0.9, parts: 3, arch: 0.2, pinnate: 0, stiffness: 0.4, maxRange: 110, habit: "fireweed",
  },
  sunflower: {
    id: "sunflower", name: "Sunflower", latin: "Helianthus annuus", archetype: "forb", season: "summerHerb", height: 2.0, radius: 0.42,
    foliageColor: "#4f6f45", baseColor: "#8a9a58", accentColor: "#e6a912", accentShare: 0.9, parts: 1, arch: 0.4, pinnate: 0, stiffness: 0.6, maxRange: 140, habit: "sunflower",
  },
  daffodil: {
    id: "daffodil", name: "Daffodil", latin: "Narcissus pseudonarcissus", archetype: "forb", season: "vernal", height: 0.38, radius: 0.16,
    foliageColor: "#5f836f", baseColor: "#5f836f", accentColor: "#e9c62c", accentShare: 0.9, parts: 6, arch: 0.3, pinnate: 0, stiffness: 0.35, maxRange: 70, habit: "daffodil",
  },
  snowdrop: {
    id: "snowdrop", name: "Snowdrop", latin: "Galanthus nivalis", archetype: "forb", season: "vernal", height: 0.16, radius: 0.09,
    foliageColor: "#5f836f", baseColor: "#5f836f", accentColor: "#f2f3ee", accentShare: 0.9, parts: 10, arch: 0.3, pinnate: 0, stiffness: 0.35, maxRange: 45, habit: "snowdrop",
  },
  giantHorsetail: {
    id: "giantHorsetail", name: "Great horsetail", latin: "Equisetum telmateia", archetype: "forb", season: "summerHerb", height: 1.4, radius: 0.36,
    foliageColor: "#7b9a4e", baseColor: "#a3b07a", accentColor: "#c59a6c", accentShare: 0.5, parts: 3, arch: 0.2, pinnate: 1, stiffness: 0.5, maxRange: 120, habit: "giantHorsetail",
  },
  horsetail: {
    id: "horsetail", name: "Field horsetail", latin: "Equisetum arvense", archetype: "forb", season: "summerHerb", height: 0.5, radius: 0.15,
    foliageColor: "#7b9a4e", baseColor: "#8fa062", accentColor: "#c59a6c", accentShare: 0.5, parts: 3, arch: 0.2, pinnate: 1, stiffness: 0.45, maxRange: 70, habit: "horsetail",
  },
  lotus: {
    id: "lotus", name: "Sacred lotus", latin: "Nelumbo nucifera", archetype: "forb", season: "summerHerb", height: 1.05, radius: 0.75,
    foliageColor: "#5b7f63", baseColor: "#8a9a58", accentColor: "#dc8fa6", accentShare: 0.8, parts: 8, arch: 0.2, pinnate: 0, stiffness: 0.6, maxRange: 140, habit: "lotus",
  },
  thrift: {
    id: "thrift", name: "Thrift", latin: "Armeria maritima", archetype: "forb", season: "heather", height: 0.18, radius: 0.15,
    foliageColor: "#53713c", baseColor: "#5f836f", accentColor: "#cf8fb6", accentShare: 0.9, parts: 12, arch: 0.6, pinnate: 0, stiffness: 0.5, maxRange: 60, habit: "thrift",
  },
  marshMarigold: {
    id: "marshMarigold", name: "Marsh marigold", latin: "Caltha palustris", archetype: "forb", season: "vernal", height: 0.26, radius: 0.22,
    foliageColor: "#3f6b32", baseColor: "#5f836f", accentColor: "#e6ba12", accentShare: 0.9, parts: 8, arch: 0.4, pinnate: 0, stiffness: 0.45, maxRange: 60, habit: "marshMarigold",
  },
  yarrow: {
    id: "yarrow", name: "Yarrow", latin: "Achillea millefolium", archetype: "forb", season: "summerHerb", height: 0.5, radius: 0.16,
    foliageColor: "#5b7a45", baseColor: "#5b7a45", accentColor: "#ece9dc", accentShare: 0.9, parts: 4, arch: 0.2, pinnate: 1, stiffness: 0.5, maxRange: 70, habit: "yarrow",
  },
  goldenrod: {
    id: "goldenrod", name: "Goldenrod", latin: "Solidago canadensis", archetype: "forb", season: "summerHerb", height: 1.05, radius: 0.25,
    foliageColor: "#55733a", baseColor: "#5b7a45", accentColor: "#d9a91c", accentShare: 0.9, parts: 4, arch: 0.3, pinnate: 0, stiffness: 0.4, maxRange: 100, habit: "goldenrod",
  },
  edelweiss: {
    id: "edelweiss", name: "Edelweiss", latin: "Leontopodium nivale", archetype: "forb", season: "summerHerb", height: 0.14, radius: 0.08,
    foliageColor: "#8c9a80", baseColor: "#7f9172", accentColor: "#d6d8cd", accentShare: 0.9, parts: 6, arch: 0.3, pinnate: 0, stiffness: 0.6, maxRange: 40, habit: "edelweiss",
  },
  gentian: {
    id: "gentian", name: "Stemless gentian", latin: "Gentiana acaulis", archetype: "forb", season: "summerHerb", height: 0.08, radius: 0.07,
    foliageColor: "#4f7a2e", baseColor: "#5b7a45", accentColor: "#2f49b0", accentShare: 0.9, parts: 4, arch: 0.3, pinnate: 0, stiffness: 0.8, maxRange: 35, habit: "gentian",
  },
} as const satisfies Record<string, FloraSpecies>;
