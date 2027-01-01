// What can be changed in a made place once it is there. Every place is told from the walker as the place first opens:
// `ahead` metres before them and `right` metres to the right (less than 0: behind, to the left). That spot never moves,
// so that an edit means the same whatever is changed before or after it.

import type { Arg, Edit, Words } from "../../steer/words.ts";

/** How high each of the trees here is full-grown (m, as in lakeWood.ts). */
export const FULL_GROWN = { spruce: 25, youngSpruce: 5.5, pine: 21, birch: 19, slimBirch: 13.5 } as const;
/** The trees by their names here, and the shapes of the pack they are (lakeWood.ts). */
export const TREE_KINDS = { spruce: "spruceTall", youngSpruce: "spruceYoung", pine: "pineTall", birch: "birchTall", slimBirch: "birchSlim" } as const;
/** The plants by their names here, and the kinds of the flora library they are. */
export const FLOWER_KINDS = {
  lupin: ["lupin"], pinkLupin: ["lupinPink"], whiteLupin: ["lupinWhite"], daisy: ["oxeyeDaisy"], poppy: ["poppy"], cornflower: ["cornflower"], yarrow: ["yarrow"], fireweed: ["fireweed"], gentian: ["gentian"], edelweiss: ["edelweiss"],
  meadowsweet: ["meadowsweet"], redCampion: ["redCampion"], fern: ["ladyFern"], bilberry: ["bilberry"],
  any: ["lupin", "lupinPink", "lupinWhite", "oxeyeDaisy", "poppy", "cornflower", "yarrow", "fireweed", "gentian", "edelweiss", "meadowsweet", "redCampion", "ladyFern", "bilberry"],
} as const;
/** The days of the year on which they flower, all of them (the flora library's own season for them; the fern has no flowers). */
export const FLOWERING = [153, 244] as const;
export const STONE_KINDS = ["boulder", "slab", "standing", "stack", "cliff", "arch", "pinnacle", "cave", "log", "roots"] as const;
export const PLACE_WEATHERS = ["clear", "fair", "broken", "overcast", "rain", "flocks", "veiled", "towers", "storm"] as const;
export type TreeKind = keyof typeof TREE_KINDS;
export type FlowerKind = keyof typeof FLOWER_KINDS;
export type StoneKind = (typeof STONE_KINDS)[number];
export type PlaceWeather = (typeof PLACE_WEATHERS)[number];

const ahead: Arg = { is: "number", least: -120, most: 170, unit: "m", says: "Metres ahead of where one stands as the place opens; less than 0 is behind." };
const right: Arg = { is: "number", least: -170, most: 170, unit: "m", says: "Metres to the right of there; less than 0 is to the left." };
export const PLACE_WORDS = {
  trees: { says: "Plants trees: one, or a few that belong together, the tallest in the middle. What stands in their way makes room.", args: {
    kind: { is: "word", of: Object.keys(TREE_KINDS), says: "What they are." }, ahead, right,
    count: { is: "number", least: 1, most: 60, whole: true, usual: 1, says: "How many." }, across: { is: "number", least: 0, most: 80, unit: "m", usual: 10, says: "How wide the group is, or a little wider where they would grow into one another. One tree alone stands just where it was asked for." },
    size: { is: "number", least: 0.3, most: 1.3, may: true, says: `How large the tallest is beside a full-grown one (1: ${Object.entries(FULL_GROWN).map(([k, m]) => `${k} ${m} m`).join(", ")}). Usually 0.95; a tree of the person's own stands as large as it was kept.` },
    turn: { is: "number", least: -180, most: 180, unit: "degrees", may: true, says: "Which side of the first is seen from where the place opens: 0 its front, 90 its right side, as in the studio's pictures. Left out, chance turns it; a tree of the person's own shows its front." } } },
  clearing: { says: "Takes away every tree in a circle. Grass and flowers of the open meadow come in their place; stones stay.", args: { ahead, right, across: { is: "number", least: 3, most: 120, unit: "m", usual: 20, says: "How wide it is." } } },
  remove: { says: "Takes one tree or stone away, by the name that `look` with `near`, the map or the answer to a change gives it.", args: { id: { is: "id", says: "Its name, such as w3817." } } },
  stone: { says: "Puts a stone, cliff face, rock formation, or dead wood down.", args: { ahead, right, kind: { is: "word", of: STONE_KINDS, usual: "boulder", says: "Its shape: boulder, slab, standing stone, limestone stack, cliff wall, stone arch, rock pinnacle, cave mouth, hollow log, or upturned root plate." }, size: { is: "number", least: 0.3, most: 3, usual: 1, says: "1 is 1.5 m wide for stones, or natural full size for cliffs, formations, and dead wood." } } },
  flowers: { says: "Sows one kind of flower in a patch, or takes it out of there (much: 0). `any` with much 0 leaves plain grass. They flower from 2 June to 1 September; on other days there are only leaves.", args: {
    kind: { is: "word", of: Object.keys(FLOWER_KINDS), says: "Which." }, ahead, right, across: { is: "number", least: 2, most: 120, unit: "m", usual: 14, says: "How wide the patch is." }, much: { is: "number", least: 0, most: 1, usual: 0.8, says: "How thick it stands there." } } },
  path: { says: "Lays the path anew through these points, round water and the steepest ground. Without points there is no path.", args: { points: { is: "points", most: 12, may: true, says: "Where it goes by, in order, each as [ahead, right]." } } },
  hill: { says: "Raises a hill, on what is there already. The water stays where it is; trees and flowers stand on the new land. Near the water it hardly rises: about 25 m from it a hill of 4 m has its height. The path goes over it, or round it where it is steep.", args: { ahead, right, high: { is: "number", least: 0.5, most: 16, unit: "m", usual: 4, says: "How high. No hill is steeper than one can walk: a high one has to be wide. Hills on the same spot are at most 16 m together." }, across: { is: "number", least: 12, most: 120, unit: "m", usual: 44, says: "How wide its foot is." } } },
  shore: { says: "Brings the lake nearer or puts it farther off. Not for a stream, a meadow without water, or a place that opens beside the shore.", args: { ahead: { is: "number", least: 12, most: 130, unit: "m", says: "How far ahead its near shore lies." }, beach: { is: "number", least: 0.25, most: 1.6, may: true, says: "How wide its pebbles are: 1 as at most lakes, 0.3 grass down to the water." } } },
  start: { says: "Moves the spot where a visitor stands as the place opens, and where they look. Distances go on being told from the first spot.", args: { ahead, right, toward: { is: "number", least: -180, most: 180, unit: "degrees", usual: 0, says: "Where they look: 0 the way the place first opened, 90 to the right, -90 to the left." }, up: { is: "number", least: -30, most: 30, unit: "degrees", usual: 0, says: "Up, or down where less than 0." } } },
  light: { says: "Sets the hour, the day, and from where the sun shines. A day without an hour keeps the sun about as high as it was.", args: {
    hour: { is: "number", least: 0, most: 24, may: true, says: "Hour of the day, 0 to 24: 6.5 is half past six; past sunset and before sunrise are dusk and night." }, day: { is: "number", least: 128, most: 262, whole: true, may: true, says: "Day of the year: 135 the middle of May, 168 the middle of June, 227 of August, 258 of September, when the birches are golden." },
    from: { is: "number", least: -180, most: 180, unit: "degrees", may: true, says: "Where the sun stands at that hour, beside the way the place opens: 0 straight ahead, 90 to the right, 180 behind." } } },
  sky: { says: "Sets clouds, mist, weather and light shafts.", args: {
    clouds: { is: "number", least: 0, most: 1, may: true, says: "How much of the sky they take." },
    mist: { is: "number", least: 0, most: 2, may: true, says: "0 to 1 for morning/evening mist; 1 to 2 for thick valley mist even by day." },
    weather: { is: "word", of: PLACE_WEATHERS, may: true, says: "Named sky weather." },
    shafts: { is: "word", of: ["on", "off"], may: true, says: "Light shafts through cloud gaps." },
  } },
} as const satisfies Words;
export type PlaceEdit = Edit;
/** The same words where the visitor has trees of their own, kept in the studio: those can be planted by their names. */
export const placeWords = (own: readonly string[], words: Words = PLACE_WORDS): Words => {
  const { trees } = words, { kind } = trees.args;
  return own.length && kind.is === "word" ? { ...words, trees: { ...trees, args: { ...trees.args, kind: { is: "word", of: [...kind.of, ...own], says: `What they are. ${own.join(", ")}: the person's own, made and kept in the studio. The first time one is grown here, which can take 40 seconds.` } } } } : words;
};

/** Words for a new place, beside its number: not edits, but what it is dealt from. */
export const MOUNTAINS = ["one", "twins", "wall", "three"] as const;
export const LEADERS = ["lupins", "daisies", "cornflowers", "poppies"] as const;
export type Mountains = (typeof MOUNTAINS)[number];
export type Leader = (typeof LEADERS)[number];

/** A number of its own for an edit's chances (the same words, the same trees wherever they are read). */
export function numberOf(...of: (string | number)[]): number {
  let h = 2166136261;
  for (const c of of.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
