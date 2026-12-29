// The plants of woods, heaths and bogs: when in the year they do what. How each grows is in forest.ts; the species themselves stand in
// ../species.ts, among the first 28.

import type { SeasonMode } from "../species.ts";

/** Each habit's name in the code, and what the lab calls it. */
export const FOREST_HABITS = {
  bilberry: "A low thicket of green twigs (bilberry)",
  crowberry: "A mat of needled shoots (crowberry)",
  bluebell: "Bells to one side of a nodding stem (bluebell)",
  woodAnemone: "White stars over cut leaves (wood anemone)",
  ramsons: "Broad leaves and balls of white stars (ramsons)",
  woodSorrel: "A carpet of folded hearts (wood sorrel)",
  cottonGrassTussock: "A tussock with white brushes (cotton grass)",
  cistusScrub: "A grey-leaved bush with crumpled flowers (cistus)",
  cloudberry: "Round leaves and one amber berry (cloudberry)",
  heather: "Woody shoots under spikes of small flowers (heather)",
  bellHeather: "Needled shoots hung with bells (bell heather)",
} as const satisfies Record<string, string>;

/** Those whose stems stand all year; in winter only their leaves go, if they are not evergreen. */
export const FOREST_WOODY: readonly (keyof typeof FOREST_HABITS)[] = ["bilberry", "crowberry", "cistusScrub", "heather", "bellHeather"];
/** Those whose leaves turn red in autumn, and not yellow; their stems keep their colour. */
export const FOREST_RED: ReadonlySet<string> = new Set<keyof typeof FOREST_HABITS>(["bilberry", "cloudberry"]);

type Spell = readonly [begins: number, full: number, ends: number, over: number];
/**
 * Those that do not keep to their season mode's dates: the days on which they, their leaves, their flowers and their fruit begin to come, are all
 * there, begin to go and are over, and those on which they begin to turn and have turned. It holds for a species of the mode `of`; one made
 * from it with another mode keeps to that.
 */
const YEARS: Partial<Record<keyof typeof FOREST_HABITS, { of: SeasonMode; stands?: Spell; leaf?: Spell; bloom: Spell; fruit?: Spell; turns?: readonly [number, number] }>> = {
  bilberry: { of: "deciduous", leaf: [96, 138, 288, 330], bloom: [112, 132, 152, 172], fruit: [188, 212, 250, 282], turns: [250, 292] },
  crowberry: { of: "evergreen", bloom: [90, 105, 120, 140], fruit: [196, 220, 300, 350] },
  // Those of the spring wood: up before the trees are in leaf, and gone again by high summer.
  bluebell: { of: "vernal", stands: [56, 98, 178, 218], bloom: [98, 116, 156, 182], turns: [160, 200] },
  woodAnemone: { of: "vernal", stands: [58, 88, 164, 200], bloom: [74, 92, 134, 168], turns: [150, 188] },
  ramsons: { of: "vernal", stands: [52, 94, 176, 214], bloom: [104, 122, 156, 182], turns: [156, 198] },
  // (Its leaves last until the frosts, long after its flowers.)
  woodSorrel: { of: "vernal", stands: [58, 92, 305, 340], bloom: [92, 112, 150, 176] },
  // (What stands for its bloom is the white hair of its seeds.)
  cottonGrassTussock: { of: "evergreen", bloom: [126, 144, 186, 216] },
  cistusScrub: { of: "evergreen", bloom: [76, 100, 160, 186] },
  cloudberry: { of: "deciduous", stands: [118, 150, 280, 312], bloom: [144, 162, 176, 194], fruit: [194, 212, 244, 272], turns: [236, 274] },
  // (What stands for their fruit are the flowers themselves, dried: brown spikes from September until the new shoots of the next spring.)
  heather: { of: "heather", bloom: [196, 224, 252, 284], fruit: [238, 282, 440, 482] },
  bellHeather: { of: "heather", bloom: [164, 196, 248, 282], fruit: [226, 276, 425, 470] },
};
const ease = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** (A spell may run on over the new year: its last days are then more than 365.) */
const spell = (s: Spell | undefined, d: number, none: number) => (s ? Math.max(...[d, d + 365].map((x) => ease(s[0], s[1], x) * (1 - ease(s[2], s[3], x)))) : none);
/** What `evalHerbYear` says, for a habit of this group with a year of its own. */
export function forestYear(habit: string, season: SeasonMode, day: number): { scale: number; leaf: number; bloom: number; fruit: number; autumn: number } | undefined {
  const y = YEARS[habit as keyof typeof YEARS];
  if (y?.of !== season) return undefined;
  const d = (((day - 1) % 365) + 365) % 365 + 1;
  return { scale: spell(y.stands, d, 1), leaf: spell(y.leaf, d, 1), bloom: spell(y.bloom, d, 0), fruit: spell(y.fruit, d, 0), autumn: y.turns ? ease(...y.turns, d) : 0 };
}
