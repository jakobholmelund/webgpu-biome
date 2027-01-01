// The woods a made place may stand in (`&woods=beech`), in plain numbers: which trees play which part in a plan, what
// flowers there, when it is at its best, and what it is told by. Where a tree stands is the number's own business
// (compose.ts); a set of woods says only what it is. Read by the page, by the tool that bakes its trees
// (tools/cook-grove.mjs --place woods) and by its tests. What grows on the ground is in woodsLand.ts.
// "mountain" is the spruces, pines and birches of the lake (../lakeWood.ts), and knows nothing of all this.

import { LEAVES, SCANS, SHAPES as GROVE, SPECIES as KINDS, type Shape } from "../../grove/layout.ts";
import type { Word } from "../../steer/words.ts";
import { PLACE_WORDS, TREE_KINDS } from "./edits.ts";

export const WOODS = ["mountain", "beech", "larch", "heath", "wet"] as const;
export type Woods = (typeof WOODS)[number];
/** The parts a plan deals: the tall one that fills the wood, its young, a second tall one with a bare trunk, and two lighter ones at the edge. */
export const PARTS = ["tall", "young", "second", "light", "slim"] as const;
export type Part = (typeof PARTS)[number];
export const SEASONS = ["may", "june", "august", "september", "october"] as const;
export type Season = (typeof SEASONS)[number];

type Rgb = readonly [number, number, number];
/** What is done to a tree once it is grown (tools/finish-trees.mjs): one that is only ever seen from afar, or a conifer whose stem runs out to a tip. */
export interface Finish { far?: true; spire?: true }
export interface WoodSet {
  name: Exclude<Woods, "mountain">;
  /** Its file under public/, without its ending: .ctrees and .grounds. */
  file: string;
  species: readonly string[]; leaves: Readonly<Record<string, string>>; /** Bark in another colour than the library's (sRGB). */ barks: Readonly<Record<string, string>>; scans: object;
  shapes: readonly (Shape & Finish)[];
  /** Which shapes play each part: the first is the size its room is dealt by, and all of them take turns, or a wood would be one tree again and again. */
  parts: Readonly<Record<Part, readonly number[]>>;
  /** The mountains' wood: what stands high up, what stands low, and between which heights (m over the water) the one gives way to the other. */
  far: { high: readonly number[]; low: readonly number[]; from: number; to: number };
  /** Its own trees seen from so far that they are one colour, in summer and once they have turned (linear; the darker and the lighter of it). */
  tone: { green: readonly [Rgb, Rgb]; turned: readonly [Rgb, Rgb]; /** How much of the wood down there and up there is of that colour, and not dark with needles (0..1). */ share: readonly [number, number] };
  /** How often a number is dealt each season, and the days of the year it lies between there. */
  seasons: Readonly<Partial<Record<Season, number>>>;
  days: Readonly<Record<Season, readonly [number, number]>>;
  /** The ends of its year on the page's slider. */
  year: readonly [number, number];
  /** What may lead in its meadow, by the name it is asked for, and how thick each kind stands in the drifts. */
  leads: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Its trees and its flowers by the names an edit has for them. */
  kinds: Readonly<Record<string, string>>;
  flowers: Readonly<Record<string, readonly string[]>>;
  /** What one looks at, for those who have it read to them. */
  says: { wood: string; among: string; meadow: string };
}

/** The studio's own trees (../../studio/wood.ts) have the library's sizes; those the sets take are written out here, so that a plan can be read without the libraries. test/woods.test.ts holds them together. */
const studio = (kind: string, height: number, crownRadius: number, crownBase: number, trunkRadius: number): Grown => ({ id: kind.replace(/\W+/g, "_"), kind, height, crownRadius, crownBase, trunkRadius, seed: 1, ideal: 1 });
interface Grown extends Omit<Shape, "species">, Finish { kind: string }
/** Trees of the studio's, and those grown for the sets alone: a second and a third form of what fills a wood, and its young. */
const MORE: readonly Grown[] = [
  studio("Hornbeam", 16, 7.4, 2.2, 0.45), studio("Aspen", 18, 4.9, 5, 0.32), studio("Black alder", 15, 6.5, 2.8, 0.32), studio("White willow", 18, 7.5, 2.5, 0.5), studio("Grey willow", 5, 3.9, 1, 0.1),
  { id: "beechMast", kind: "Beech", height: 27, crownRadius: 6, crownBase: 11.5, trunkRadius: 0.37, seed: 33 },
  // (At the edge of a wood, or alone, a beech keeps its limbs down to where a cow can reach.)
  { id: "beechEdge", kind: "Beech", height: 21, crownRadius: 8.4, crownBase: 2.2, trunkRadius: 0.5, seed: 64, ideal: 0.8 },
  { id: "larchTall", kind: "European larch", height: 28, crownRadius: 5.6, crownBase: 7, trunkRadius: 0.42, seed: 12, spire: true },
  { id: "larchSlim", kind: "European larch", height: 23, crownRadius: 3.8, crownBase: 3.4, trunkRadius: 0.3, seed: 66, ideal: 0.6, spire: true },
  { id: "larchOld", kind: "European larch", height: 20, crownRadius: 6.4, crownBase: 4.4, trunkRadius: 0.58, seed: 27, ideal: 0.5, spire: true },
  { id: "larchYoung", kind: "European larch", height: 7, crownRadius: 2.1, crownBase: 0.5, trunkRadius: 0.08, seed: 19, ideal: 0.4, nodes: 520, spire: true },
  // (A pine is a spire until it is old and stands free: in a wood most are.)
  { id: "pineSpire", kind: "Scots pine", height: 19, crownRadius: 3.7, crownBase: 6.4, trunkRadius: 0.27, seed: 65, ideal: 0.4 },
  { id: "pineMid", kind: "Scots pine", height: 10, crownRadius: 2.9, crownBase: 1.8, trunkRadius: 0.15, seed: 67, ideal: 0.3, nodes: 900 },
  { id: "pineYoung", kind: "Scots pine", height: 4.8, crownRadius: 1.7, crownBase: 0.4, trunkRadius: 0.07, seed: 41, ideal: 0.4, nodes: 520 },
  { id: "alderYoung", kind: "Black alder", height: 6.4, crownRadius: 2, crownBase: 0.8, trunkRadius: 0.07, seed: 29, ideal: 0, nodes: 420 },
  { id: "aspenTall", kind: "Aspen", height: 21, crownRadius: 4.6, crownBase: 7.5, trunkRadius: 0.3, seed: 22, ideal: 0.4 },
  // Those of the slopes over the water, seen from two hundred metres and more. They are in leaf down to the ground, as a wood
  // is at its edge, and grown rough, with fewer and bigger twigs: even crowns on bare stems are a shelf of toys from there.
  { id: "beechFar", kind: "Beech", height: 22, crownRadius: 8.6, crownBase: 1.4, trunkRadius: 0.42, seed: 51, ideal: 0.4, nodes: 700, far: true },
  { id: "beechFarTall", kind: "Beech", height: 26, crownRadius: 7.2, crownBase: 2.4, trunkRadius: 0.42, seed: 52, ideal: 0.2, nodes: 700, far: true },
  { id: "oakFar", kind: "Oak", height: 17, crownRadius: 9, crownBase: 1, trunkRadius: 0.5, seed: 53, ideal: 0.3, nodes: 700, far: true },
  { id: "hornbeamFar", kind: "Hornbeam", height: 17, crownRadius: 6.6, crownBase: 1.2, trunkRadius: 0.35, seed: 54, ideal: 0.3, nodes: 600, far: true },
  { id: "larchFar", kind: "European larch", height: 25, crownRadius: 4.6, crownBase: 1, trunkRadius: 0.36, seed: 55, ideal: 0.5, nodes: 800, far: true, spire: true },
  { id: "larchFarSlim", kind: "European larch", height: 21, crownRadius: 3.4, crownBase: 0.8, trunkRadius: 0.27, seed: 56, ideal: 0.3, nodes: 650, far: true, spire: true },
  { id: "pineFar", kind: "Scots pine", height: 17, crownRadius: 4.4, crownBase: 3.4, trunkRadius: 0.32, seed: 57, ideal: 0.3, nodes: 700, far: true },
  { id: "pineFarWide", kind: "Scots pine", height: 14, crownRadius: 5.4, crownBase: 2.8, trunkRadius: 0.34, seed: 58, ideal: 0.2, nodes: 700, far: true },
  { id: "birchFar", kind: "Silver birch", height: 17, crownRadius: 4.2, crownBase: 1.6, trunkRadius: 0.2, seed: 59, ideal: 0, nodes: 650, far: true },
  { id: "alderFar", kind: "Black alder", height: 15, crownRadius: 5, crownBase: 0.9, trunkRadius: 0.26, seed: 60, ideal: 0.3, nodes: 700, far: true },
  { id: "willowFar", kind: "White willow", height: 13, crownRadius: 6.6, crownBase: 0.5, trunkRadius: 0.4, seed: 62, ideal: 0.3, nodes: 700, far: true },
  { id: "aspenFar", kind: "Aspen", height: 19, crownRadius: 4.2, crownBase: 2.6, trunkRadius: 0.26, seed: 63, ideal: 0.3, nodes: 600, far: true },
];
const known = new Map<string, Grown>([...GROVE.map(({ species, ...s }) => [s.id, { ...s, kind: KINDS[species] }] as const), ...MORE.map((s) => [s.id, s] as const)]);

interface Asked extends Omit<WoodSet, "file" | "species" | "shapes" | "leaves" | "barks" | "scans" | "parts" | "far" | "kinds"> {
  parts: Readonly<Record<Part, readonly string[]>>;
  far: { high: readonly string[]; low: readonly string[]; from: number; to: number };
  kinds: Readonly<Record<string, string>>;
  leaves?: Readonly<Record<string, string>>;
  barks?: Readonly<Record<string, string>>;
  /** Pictures set otherwise than the library has them, by the kind, beside those of ../../grove/layout.ts. */
  looks?: Readonly<Record<string, object>>;
}
function setOf({ parts, far, kinds, leaves, barks = {}, looks, ...rest }: Asked): WoodSet {
  const ids = [...new Set([...PARTS.flatMap((p) => parts[p]), ...far.high, ...far.low, ...Object.values(kinds)])], grown = ids.map((id) => { const s = known.get(id); if (!s) throw new Error(`no tree "${id}"`); return s; });
  const species = [...new Set(grown.map((s) => s.kind))], at = (list: readonly string[]) => list.map((id) => ids.indexOf(id));
  return {
    ...rest, file: `grove/${rest.name}`, species, shapes: grown.map(({ kind, ...s }) => ({ ...s, species: species.indexOf(kind) })),
    leaves: { ...LEAVES, ...leaves }, barks, scans: { ...SCANS, looks: { ...SCANS.looks, ...looks } }, kinds,
    parts: Object.fromEntries(PARTS.map((p) => [p, at(parts[p])])) as unknown as WoodSet["parts"], far: { ...far, high: at(far.high), low: at(far.low) },
  };
}

/** The middle of each month is what a season is told by; October's days are those of the set's own gold. */
const DAYS = { may: [136, 143], june: [168, 168], august: [234, 242], september: [253, 262], october: [282, 288] } as const;

const SETS: Readonly<Record<WoodSet["name"], WoodSet>> = {
  // A beech wood of the hills, with an ash or an oak where there is light, and hornbeams along its edge.
  beech: setOf({
    name: "beech",
    parts: { tall: ["beechTall", "beechEdge", "beechMast", "beechOld"], young: ["beechYoung", "beechYoung", "oakYoung"], second: ["beechOld", "oakTall", "beechEdge"], light: ["ash", "oakRound"], slim: ["Hornbeam"] },
    far: { high: ["spruceTall", "spruceTall", "spruceTall", "spruceYoung"], low: ["beechFar", "beechFarTall", "beechFar", "oakFar", "beechFarTall", "hornbeamFar"], from: 34, to: 104 },
    tone: { green: [[0.022, 0.036, 0.012], [0.075, 0.108, 0.034]], turned: [[0.03, 0.02, 0.01], [0.13, 0.08, 0.034]], share: [0.95, 0.06] },
    seasons: { may: 0.28, june: 0.2, october: 0.52 }, days: { ...DAYS, october: [284, 292] }, year: [112, 300],
    leads: { daisies: { oxeyeDaisy: 0.95, redCampion: 0.3 }, campion: { redCampion: 0.9, oxeyeDaisy: 0.35 }, foxgloves: { foxglove: 0.5, oxeyeDaisy: 0.4 }, cowParsley: { cowParsley: 0.55, redCampion: 0.45 } },
    kinds: { beech: "beechTall", oldBeech: "beechOld", broadBeech: "beechEdge", youngBeech: "beechYoung", oak: "oakTall", roundOak: "oakRound", ash: "ash", hornbeam: "Hornbeam", spruce: "spruceTall" },
    flowers: { daisy: ["oxeyeDaisy"], redCampion: ["redCampion"], foxglove: ["foxglove"], cowParsley: ["cowParsley"], ramsons: ["ramsons"], bluebell: ["bluebell"], woodAnemone: ["woodAnemone"], woodSorrel: ["woodSorrel"], fern: ["ladyFern"], bracken: ["bracken"], hazel: ["hazelSapling"], yarrow: ["yarrow"] },
    leaves: { Beech: "#5f6f3e", Hornbeam: "#5c6c3e", Oak: "#58673c", Ash: "#677648" },
    barks: { Beech: "#857f74", Hornbeam: "#7a7468", Ash: "#7d786c" },
    says: { wood: "a beech wood", among: "in a beech wood", meadow: "a mountain meadow" },
  }),
  // The high valley, where larches stand open over short grass, and dark spruces among them.
  larch: setOf({
    name: "larch",
    parts: { tall: ["larchTall", "larchSlim", "larchTall", "larchOld"], young: ["larchYoung", "larchYoung", "spruceYoung"], second: ["spruceTall", "larchOld", "larchTall"], light: ["larchOld", "larchSlim"], slim: ["larchSlim"] },
    far: { high: ["larchFar", "larchFarSlim", "larchFar", "spruceTall", "larchFarSlim"], low: ["spruceTall", "larchFar", "larchFarSlim", "spruceTall"], from: 24, to: 74 },
    tone: { green: [[0.026, 0.042, 0.016], [0.082, 0.112, 0.04]], turned: [[0.08, 0.054, 0.016], [0.25, 0.17, 0.05]], share: [0.5, 0.8] },
    seasons: { june: 0.2, august: 0.2, october: 0.6 }, days: { ...DAYS, october: [280, 285] }, year: [128, 296],
    leads: { gentians: { gentian: 0.9, oxeyeDaisy: 0.25 }, edelweiss: { edelweiss: 0.8, gentian: 0.45 }, heather: { heather: 0.7, bellHeather: 0.4 }, daisies: { oxeyeDaisy: 0.9, gentian: 0.4 } },
    kinds: { larch: "larchTall", slimLarch: "larchSlim", oldLarch: "larchOld", youngLarch: "larchYoung", spruce: "spruceTall", youngSpruce: "spruceYoung" },
    flowers: { gentian: ["gentian"], edelweiss: ["edelweiss"], thrift: ["thrift"], heather: ["heather"], bellHeather: ["bellHeather"], bilberry: ["bilberry"], daisy: ["oxeyeDaisy"], yarrow: ["yarrow"], fireweed: ["fireweed"], fern: ["ladyFern"] },
    barks: { "European larch": "#6a6054" },
    // (An old larch is grey brown outside and wine red only where a plate has come off: the scan has the red all over.)
    looks: { "European larch": { barkFoot: "#625a50", upper: { set: "larch", from: 0.01, to: 0.08, color: "#5c6058" } } },
    says: { wood: "larches", among: "among larches", meadow: "a high meadow" },
  }),
  // Pines and birches that stand far apart over heather, on ground too poor for anything else.
  heath: setOf({
    name: "heath",
    parts: { tall: ["pineTall", "pineSpire", "pineLow", "pineSpire"], young: ["pineYoung", "birchYoung", "pineMid"], second: ["pineWide", "pineSpire"], light: ["birchTall", "birchWide"], slim: ["birchSlim", "birchYoung"] },
    far: { high: ["spruceTall", "pineTall", "spruceTall", "spruceYoung"], low: ["pineFar", "spruceTall", "pineFarWide", "birchFar", "pineFar", "spruceTall", "pineFar"], from: 40, to: 112 },
    tone: { green: [[0.024, 0.036, 0.018], [0.072, 0.09, 0.042]], turned: [[0.05, 0.04, 0.014], [0.17, 0.12, 0.03]], share: [0.6, 0.15] },
    seasons: { june: 0.15, august: 0.65, october: 0.2 }, days: { ...DAYS, october: [277, 283] }, year: [128, 296],
    leads: { heather: { heather: 0.95, bellHeather: 0.45 }, bellHeather: { bellHeather: 0.95, heather: 0.4 }, fireweed: { heather: 0.75, fireweed: 0.03 }, bilberry: { heather: 0.7, bilberry: 0.7 } },
    kinds: { pine: "pineTall", widePine: "pineWide", lowPine: "pineLow", slimPine: "pineSpire", youngPine: "pineYoung", birch: "birchTall", wideBirch: "birchWide", slimBirch: "birchSlim", youngBirch: "birchYoung", spruce: "spruceTall" },
    flowers: { heather: ["heather"], bellHeather: ["bellHeather"], bilberry: ["bilberry"], crowberry: ["crowberry"], fireweed: ["fireweed"], foxglove: ["foxglove"], bracken: ["bracken"], cottonGrass: ["cottonGrassTussock"] },
    leaves: { "Silver birch": "#75884a" },
    // (A pine's copper is a dull one, and only in its upper half: the scan of its flaking bark is brick red whatever is laid
    // over it, so its limbs have the plates of its foot, warmer.)
    looks: { "Scots pine": { upper: { set: "pine", from: 0.3, to: 0.7, color: "#a86f48" } } },
    says: { wood: "pines and birches", among: "among pines and birches", meadow: "a heath" },
  }),
  // The floor of a valley that never quite dries: alders with their feet in the water, willows, and aspens where it is a little drier.
  wet: setOf({
    name: "wet",
    parts: { tall: ["Black_alder", "alder", "Black_alder", "alder"], young: ["alderYoung", "Grey_willow", "birchYoung", "Grey_willow"], second: ["White_willow", "Black_alder"], light: ["aspenTall", "Aspen", "birchSlim"], slim: ["alder", "birchSlim"] },
    far: { high: ["spruceTall", "spruceTall", "aspenFar", "spruceYoung"], low: ["alderFar", "willowFar", "alderFar", "aspenFar"], from: 18, to: 84 },
    tone: { green: [[0.022, 0.034, 0.014], [0.078, 0.1, 0.044]], turned: [[0.07, 0.052, 0.012], [0.24, 0.17, 0.034]], share: [0.95, 0.15] },
    seasons: { may: 0.2, june: 0.65, october: 0.15 }, days: { ...DAYS, october: [276, 282] }, year: [112, 296],
    leads: { flags: { yellowFlag: 0.3, redCampion: 0.3 }, meadowsweet: { meadowsweet: 0.13, redCampion: 0.35 }, campion: { redCampion: 0.7, meadowsweet: 0.05 }, marigolds: { marshMarigold: 0.8, redCampion: 0.3 } },
    kinds: { alder: "Black_alder", slimAlder: "alder", youngAlder: "alderYoung", willow: "White_willow", greyWillow: "Grey_willow", youngBirch: "birchYoung", slimBirch: "birchSlim", aspen: "Aspen", tallAspen: "aspenTall", spruce: "spruceTall" },
    flowers: { yellowFlag: ["yellowFlag"], meadowsweet: ["meadowsweet"], marshMarigold: ["marshMarigold"], redCampion: ["redCampion"], cowParsley: ["cowParsley"], reedmace: ["reedmace"], horsetail: ["horsetail", "giantHorsetail"], royalFern: ["royalFern"], fern: ["ladyFern"], nettle: ["stingingNettle"] },
    leaves: { "Black alder": "#4b6033", "Silver birch": "#75884a", "White willow": "#6d7c52", "Grey willow": "#5c6643", Aspen: "#6c7c4c" },
    // (The library's grey willow is pictured by whole sprigs, their pale undersides up: a cream ball of it in the sun. Plain leaves here.)
    looks: { Aspen: { barkScale: 1.5, barkFoot: "#6a655a" }, "Grey willow": { leaves: "elliptic", leafCm: 5, spray: "alternate", perSpray: 12, flowers: undefined, flowering: undefined } },
    says: { wood: "alders and willows", among: "among alders and willows", meadow: "a wet meadow" },
  }),
};

/** A set by its name; nothing for the mountains' own wood, which compose.ts knows by itself. */
export const woodsOf = (name?: Woods): WoodSet | undefined => (name && name !== "mountain" ? SETS[name] : undefined);
export const WOOD_SETS = Object.values(SETS);

/** The season a number is dealt in these woods. */
export function dealt({ seasons }: WoodSet, luck: number): Season {
  const all = Object.entries(seasons) as [Season, number][];
  let left = luck * all.reduce((n, [, share]) => n + share, 0);
  return (all.find(([, share]) => (left -= share) < 0) ?? all[all.length - 1])[0];
}
/** The day of the year a season is shown on, by a number of the plan's own. */
export const dayOf = (season: Season, luck: number, set?: WoodSet): number => { const [a, b] = (set?.days ?? DAYS)[season]; return Math.round(a + (b - a) * luck); };
export const MONTH: Readonly<Record<Season, string>> = { may: "May", june: "June", august: "August", september: "September", october: "October" };
/** The month's name a day falls in, as far as a place's year goes. */
export const monthOf = (date: number): string => ["April", "May", "June", "July", "August", "September", "October"][[120, 151, 181, 212, 243, 273].filter((last) => date > last).length];

/** Which tree of a set stands in the mountains' wood at a height (m over the water): by two numbers of its own, and a slow pattern of the place (-1..1) that lets the one wood run up into the other in tongues. */
export function farTree({ far }: WoodSet, y: number, luck: number, which: number, pattern: number): number {
  const t = Math.min(1, Math.max(0, (y + 26 * pattern - far.from) / (far.to - far.from))), list = luck < t * t * (3 - 2 * t) ? far.high : far.low;
  return list[Math.floor(which * list.length)];
}

/** What a picture of a layout shows, for those who have it read to them. */
export function sayOf({ says: { wood, among, meadow } }: WoodSet, layout: "across" | "shore" | "high" | "tarn" | "stream" | "edge", month: string): string {
  if (layout === "across") return `A mountain lake in ${month}, seen across ${meadow}, with ${wood} beside it`;
  if (layout === "shore") return `The shore of a mountain lake in ${month}, with ${wood} on one hand`;
  if (layout === "high") return `A mountain lake in ${month}, seen from a rise above it, with ${wood} on the slope`;
  if (layout === "tarn") return `A small mountain lake ${among} in ${month}`;
  if (layout === "stream") return `A slow stream through ${meadow} in ${month}, with ${wood} round it`;
  return `${among[0].toUpperCase()}${among.slice(1)}, at the edge of ${meadow} in ${month}`;
}

/** The trees of a place by the names an edit has for them, and the shapes they are. */
export const kindsIn = (name?: Woods): Readonly<Record<string, string>> => woodsOf(name)?.kinds ?? TREE_KINDS;
/** The words of a place in these woods, for its desk: those of every place (edits.ts), with its own trees, flowers and days. */
export function wordsFor(name?: Woods) {
  const set = woodsOf(name);
  if (!set) return PLACE_WORDS;
  const { trees, flowers, light } = PLACE_WORDS, [first, last] = set.year, tall = set.shapes[set.parts.tall[0]], light0 = set.shapes[set.parts.light[0]], called = (id: string) => Object.keys(set.kinds).find((k) => set.kinds[k] === id)!;
  return {
    ...PLACE_WORDS,
    trees: { ...trees, args: { ...trees.args, kind: { ...trees.args.kind, of: Object.keys(set.kinds) }, size: { ...trees.args.size, says: `How large the tallest is beside a full-grown one (1: ${called(tall.id)} of ${Math.round(tall.height)} m, ${called(light0.id)} of ${Math.round(light0.height)} m).` } } },
    flowers: { ...flowers, says: "Sows one kind of flower in a patch, or takes it out of there (much: 0). `any` with much 0 leaves plain grass. Each flowers in its own weeks; on other days there are only leaves.", args: { ...flowers.args, kind: { ...flowers.args.kind, of: [...Object.keys(set.flowers), "any"] } } },
    light: { ...light, args: { ...light.args, day: { ...light.args.day, least: first, most: last, says: "Day of the year: 135 the middle of May, 168 of June, 227 of August, 258 of September, 284 the second week of October, when the leaves have turned." } } },
  } satisfies Record<keyof typeof PLACE_WORDS, Word>;
}
/** The kinds of the flora library an edit's flower stands for; "any" is all of them. */
export const plantsOf = (set: WoodSet, kind: string): readonly string[] => (kind === "any" ? Object.values(set.flowers).flat() : (set.flowers[kind] ?? []));
