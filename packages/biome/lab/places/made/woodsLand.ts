// What lies and grows on the ground of a made place that stands in other woods than the mountains' own (woods.ts): its
// floors and its path, the plants under its trees and in its meadow, its grasses, the colour of its water, and what an
// autumn does to all that. `clad` puts it on a valley as the lake's file lays it out (../lake.ts), whose land, water and
// stones stay where they are. For the mountains' own wood it gives the valley back untouched.

import type * as THREE from "three/webgpu";
import { abs, float, max, mix, sin, smoothstep, step, texture, uniform, vec3 } from "three/tsl";
import { FLORA_SPECIES, type FloraScatterRule, type FloraSiteSample, type FloraSpecies } from "webgpu-flora";
import { GRASSES, MORE_PLANTS, NO_GRASS, type Species, cloneSpecies } from "webgpu-grass";
import type { ScannedPlacement } from "webgpu-rocks/scanned";
import { ALL_SPECIES, type TreeSpecies, evalTreeSpeciesPhenology, isDeciduousTree } from "webgpu-trees";
import { GROUND_RECIPES, type GroundRecipe } from "../../../src/index.ts";
import { type Season as YearsDay, seasonOn } from "../../grove/hours.ts";
import { castOf } from "../crowns.ts";
import type { PlaceGrounds } from "../grounds.ts";
import { GROUNDS as LAKE_GROUNDS, type Valley } from "../lake.ts";
import type { PlaceOf, Site, Spot } from "../make.ts";
import type { RangeLook } from "../mountains.ts";
import { clamp01, smooth } from "./chance.ts";
import type { Plan } from "./compose.ts";
import { type WoodSet, plantsOf, woodsOf } from "./woods.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;
type Rgb = readonly [number, number, number];
type SetName = WoodSet["name"];

/** What the rules of a set ask of a spot. */
interface Here {
  /** Dry ground with nothing in the way (0 or 1), and how open it is (0..1). */
  soil(s: FloraSiteSample): number; open(s: FloraSiteSample): number;
  /** Under the crowns, and at their edge, half in the light. */
  cover(s: FloraSiteSample): number; rim(s: FloraSiteSample): number;
  /** Beside a stone, at the foot of a tree, beside the path, within `r` metres of where one stands. */
  halo(s: FloraSiteSample): number; foot(s: FloraSiteSample): number; verge(s: FloraSiteSample): number; near(s: FloraSiteSample, r: number): number;
  /** Between so many metres in from the water's edge (less than 0: out in it). */
  bank(s: FloraSiteSample, from: number, to: number): number;
  /** A slow pattern of its own for each `k` (0..1), its patches `size` times as wide. */
  patch(s: FloraSiteSample, k: number, size?: number): number;
  /** Where the leading flowers stand (0..1), and where low shrubs do instead of grass. */
  drift(s: FloraSiteSample): number; shrubs(s: FloraSiteSample): number;
}
/** A kind, how far one is from the next (m), how wide a colony of it is (m; 0: as `much` says and no other way), its sizes, and how much of it stands at a spot. */
type Row = readonly [id: string, apart: number, colony: number, sizes: readonly [number, number], much: (s: FloraSiteSample) => number, more?: Partial<FloraScatterRule>];

interface Dress {
  grounds: PlaceGrounds;
  /** Its water, over the shallows and over the deep (linear); left out: the lake's own. */
  water?: { shallow: Rgb; deep: Rgb };
  /** Which plants there are, and where. */
  rows(h: Here): readonly Row[];
  /** Trodden or shaded, the meadow's own, a second one in patches, what stands at the water, and heather, where the set has any. */
  grasses(season?: YearsDay): Species[];
  /** What grows in among a stand's own grass: the row of `grasses` where chance is low, and where it is high. (One kind to a stand is a field sown by a machine.) */
  among: readonly (readonly [stand: number, low: number, high: number])[];
  /** How much of the grass the crowns' shade takes (1: all of it), how wide the wet edge's own grass reaches (m, beside the beach), and from which share of its pattern on. */
  shade: number; damp: readonly [number, number];
  /** Where dwarf shrubs stand in place of grass, as the pattern has it (0..1): left out, nowhere. */
  shrubs?(open: number, pattern: number, cover: number): number;
  /** What an autumn makes of the floor of its wood, and of its grass (times its colour). */
  gold: Rgb; straw: Rgb;
  /** The floor under its crowns times its picture's colour, all the year; left out, as it is. */
  floor?: Rgb;
  /** Plants in other colours than the library's: `foliageColor`, `accentColor` (sRGB). */
  dyes?: Readonly<Record<string, Partial<Pick<FloraSpecies, "foliageColor" | "accentColor">>>>;
  /** How far the moss in its meadow goes dull with them (0..1); left out, not at all. */
  dull?: number;
  /** Loose on the wood's floor (0..1). */
  loose: { leaves: number; twigs: number; cones: number; /** How many of its trees have leaves that come down one by one. */ over: number };
  /** How many of the stones along the water are there; left out: all. */
  stony?: number;
}

const F = FLORA_SPECIES as Readonly<Record<string, FloraSpecies>>, R = GROUND_RECIPES, [PEBBLES, BED] = LAKE_GROUNDS.of;
const toned = (r: GroundRecipe, id: string, tone: string, tone2: string): GroundRecipe => ({ ...r, id, bed: { ...r.bed, tone, tone2 } });
const GREY_WOOD = ["#5f5042", "#75675a", "#4b3d31", "#87796a"], NEEDLES = ["#7c4d2b", "#8f5f38", "#66401f", "#a37448"];
/** Between heather: black peaty earth with old stems, needles and cushions of moss on it. */
const HEATH_SOIL: GroundRecipe = {
  id: "heathSoil", name: "Between heather", size: 1.2,
  bed: { as: "soil", tone: "#3b2e24", tone2: "#4d3d30", broad: 0.03, fine: 0.012, crumbs: { cover: 0.5, size: [0.002, 0.009] } },
  falls: [
    { fall: "needles", deep: 0.5, long: [0.03, 0.06], wide: 0.0014, bunch: 1, tones: NEEDLES, drift: 0.4 },
    { fall: "sticks", many: 60, long: [0.03, 0.2], thick: [0.001, 0.004], tones: GREY_WOOD },
    { fall: "moss", of: "feather", deep: 1.2, patch: { cells: 3, share: 0.34, sharp: 0.6 } },
    { fall: "blades", deep: 0.35, long: [0.04, 0.16], wide: [0.0008, 0.002], tones: ["#a8935f", "#8c7a4c", "#bfa873"], limp: [0.2, 0.7], patch: { cells: 4, share: 0.6, sharp: 0.2 } },
  ],
};
/** A path over sand, pressed by feet, with what the pines drop on it. */
const SAND_PATH: GroundRecipe = {
  id: "sandPath", name: "Sandy path", size: 1.4,
  bed: { as: "sand", tone: "#b39c78", tone2: "#c6b08c", broad: 0.026, fine: 0.004, rough: 0.94 },
  falls: [
    { fall: "stones", cover: 0.05, size: [0.004, 0.026], power: 2.2, round: 0.6, middle: [0.6, 0.95], least: [0.4, 0.7], tones: ["#a59a88", "#8b8478", "#bdb29c", "#7d7468"], rock: "granite", own: 0.5, sink: [0.3, 0.7], dust: 0.6, dustTone: "#b39c78" },
    { fall: "needles", deep: 0.12, long: [0.04, 0.065], wide: 0.0014, bunch: 2, tones: NEEDLES, patch: { cells: 3, share: 0.6, sharp: 0.1 } },
    { fall: "sticks", many: 5, long: [0.03, 0.14], thick: [0.0014, 0.005], tones: GREY_WOOD },
  ],
};
/** The path through a wood where the ground stays damp: the same, in dark mud. */
const MUD_PATH: GroundRecipe = (({ falls, ...r }) => ({ ...r, falls: falls.map((f) => (f.fall === "fill" ? { ...f, tone: "#4f4536", tone2: "#5f5343" } : f)) }))(toned(R.woodPath, "wetPath", "#463c2f", "#554a3b"));

const bloom = (flower: string, perM2: number, cover: number, site = 0) => ({ flower, perM2, cover, site, where: "drifts" as const });
/** Kinds of the grass library with something of their own; soft at the edges, where one kind goes over into the next. */
const sown = (...kinds: (readonly [Species, Partial<Species>])[]) => cloneSpecies(kinds.map(([s]) => s)).map((s, i) => Object.assign(s, { edgeBlend: 1.1, variation: 0.3, blooms: [] }, kinds[i][1]));

/**
 * Heather is drawn as the grass is: a close stand of thin woody sprigs, low, in cushions that run together, with the
 * flowers at their tips alone. (As single bushes it is a field of cabbages.) Its colours are those of the day (linear):
 * dark green with last year's brown until July; from August a dull mauve over that same green, for a sprig is leaves and
 * wood for two thirds of its length; then the dry flowers' brown that it keeps through the winter. (Its sprigs go well out
 * from their root and end in thin spikes: upright and with full heads, those of one root closed to a dark flame each.)
 */
const ling = (season?: YearsDay, set: Partial<Species> = {}): readonly [Species, Partial<Species>] => {
  const date = season?.date ?? 168, out = smooth(198, 224, date) * (1 - smooth(250, 272, date)), over = smooth(250, 280, date), by = season?.grass ?? [1, 1, 1];
  const mixed = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as unknown as Rgb;
  // (No blue in it to speak of: in the shade the sky gives it more than enough, and it went the colour of ink.)
  const leaf: Rgb = mixed(mixed([0.086, 0.1, 0.042], [0.098, 0.098, 0.062], out), [0.13, 0.112, 0.07], over), head = mixed(mixed([0.11, 0.12, 0.054], [0.25, 0.165, 0.25], out), [0.2, 0.155, 0.105], over), to = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
  const tint = head.map((v, i) => v / leaf[i]) as [number, number, number], own = leaf.map((v, i) => v / by[i]);
  return [GRASSES.wavyHairGrass, {
    name: "Heather", height: 0.18, heightSpread: 0.6, density: 3.6, tufted: true, width: 0.0016, widthSpread: 0.0005, splay: 1.05, droop: 0.16, twist: 0.8, seedHead: 0.36, seedShare: 1, seedShape: "spike", stem: 0, stiffness: 0.92, clump: 1, clumpScale: 1.1, tussock: 0.24, disorder: 0.9,
    color: `#${own.map(to).join("")}`, tipTint: tint.map((v) => 1 + 0.75 * (v - 1)) as [number, number, number], seedTint: tint, rootShade: 0.68, variation: 0.22, dry: 0.06, sheen: 0, patchKind: "blotches", patch: 0.3, patchSize: 2.4, patchSite: 0, patchTint: [0.84, 0.96, 0.8], patchTall: 0.72, mosaic: 0.25, mosaicSize: 1.1, edgeBlend: 1.4, ...set,
  }];
};
/** Plants that are there for their leaves, all the year or until the frost: the flowers of a summer are gone by October. */
const lasts: ReadonlySet<string> = new Set(["bracken", "ladyFern", "royalFern", "hazelSapling", "bilberry", "crowberry", "cottonGrassTussock", "reedmace", "horsetail", "giantHorsetail", "yellowFlag", "dogsMercury", "heather", "bellHeather", "bramble", "boletus", "flyAgaric", "chanterelle", "inkcap"]);
/** And these stand on as dry stalks with their seed: fewer of them than flowered. */
const STALKS: ReadonlySet<string> = new Set(["yarrow", "fireweed", "meadowsweet", "spearThistle", "cowParsley"]);
/** Toadstools come up with the autumn, and hardly before September. */
const CAPS: ReadonlySet<string> = new Set(["boletus", "flyAgaric", "chanterelle", "inkcap"]);
/** What the words for heather ask for: not plants of their own, but more of that. */
const LING: ReadonlySet<string> = new Set(["heather", "bellHeather"]);

const DRESS: Readonly<Record<SetName, Dress>> = {
  beech: {
    grounds: { file: "grove/beech.grounds", of: [PEBBLES, BED, { recipe: R.meadowThatch, seed: 6 }, { recipe: R.woodPath, seed: 3 }, { recipe: R.beechFloor, seed: 5 }] },
    water: { shallow: [0.085, 0.175, 0.14], deep: [0.014, 0.064, 0.064] },
    rows: (h) => [
      ["oxeyeDaisy", 0.45, 3.4, [0.8, 1.2], (s) => h.open(s) * h.patch(s, 13) ** 2 * 0.8 * h.near(s, 95)],
      ["redCampion", 0.5, 2, [0.85, 1.3], (s) => (h.rim(s) * 0.9 + h.verge(s) * 0.25 * h.open(s)) * h.patch(s, 27)],
      ["cowParsley", 0.7, 4, [0.75, 1.15], (s) => (h.rim(s) * 0.7 + h.verge(s) * 0.35) * h.patch(s, 2) ** 2 * h.near(s, 100)],
      ["foxglove", 0.75, 3, [0.8, 1.2], (s) => h.rim(s) * h.patch(s, 6) ** 3 * h.near(s, 110)],
      ["yarrow", 0.6, 2.4, [0.7, 1.2], (s) => h.open(s) * (0.08 + 0.3 * h.verge(s)) * h.near(s, 70)],
      ["bracken", 0.85, 6, [0.7, 1.2], (s) => h.rim(s) * h.patch(s, 9, 1.4) ** 2 * 1.3, { suppressesTurf: true }],
      ["ladyFern", 1.05, 3, [0.6, 1.1], (s) => (h.cover(s) * 0.35 + h.rim(s) * 0.3) * h.patch(s, 11) + 0.3 * h.foot(s)],
      ["ramsons", 0.36, 7, [0.9, 1.35], (s) => h.cover(s) * smooth(0.35, 0.7, h.patch(s, 33, 1.4)) * 1.2 * h.near(s, 80)],
      ["bluebell", 0.36, 7, [0.85, 1.25], (s) => (h.cover(s) * 0.8 + h.rim(s) * 0.7) * smooth(0.6, 0.3, h.patch(s, 33, 1.4)) * h.near(s, 80)],
      ["woodAnemone", 0.4, 3, [0.9, 1.3], (s) => (h.cover(s) * 0.4 + h.rim(s) * 0.4) * h.patch(s, 36) * h.near(s, 60)],
      ["woodSorrel", 0.4, 1.6, [0.9, 1.3], (s) => h.cover(s) * h.patch(s, 38) * 0.8 * h.near(s, 45)],
      ["dogsMercury", 0.45, 4, [0.75, 1.2], (s) => h.cover(s) * h.patch(s, 37, 1.3) ** 2 * 0.9 * h.near(s, 70)],
      ["hazelSapling", 2.4, 6, [0.6, 1.4], (s) => h.rim(s) * h.patch(s, 10) * 0.9, { suppressesTurf: true }],
      ["bramble", 1.3, 4, [0.6, 1], (s) => h.rim(s) * h.patch(s, 56, 1.2) ** 3 * 0.8, { suppressesTurf: true }],
      ["spearThistle", 1.2, 3, [0.6, 0.95], (s) => h.open(s) * h.patch(s, 57) ** 3 * 0.45 * h.near(s, 70)],
      ["chanterelle", 0.6, 1.6, [0.7, 1.3], (s) => (h.rim(s) * 0.6 + h.cover(s) * 0.4) * h.patch(s, 54, 0.8) ** 3 * h.near(s, 32)],
      ["inkcap", 0.5, 1.4, [0.7, 1.3], (s) => (h.verge(s) * 0.4 + h.open(s) * 0.4) * h.patch(s, 55, 0.7) ** 5 * h.near(s, 32)],
      ["meadowsweet", 0.7, 2.6, [0.7, 1.1], (s) => h.bank(s, 1.5, 8) * h.patch(s, 24) ** 2 * h.open(s)],
      ["marshMarigold", 0.7, 2, [0.8, 1.3], (s) => h.bank(s, -0.8, 2.4) * h.patch(s, 17) * 0.5],
    ],
    grasses: () => sown(
      [GRASSES.rough, { color: "#66703d", height: 0.1, dry: 0.2, tip: "point", blooms: [bloom("daisy", 14, 0.2), bloom("clover", 12, 0.2), bloom("selfheal", 8, 0.14)] }],
      [GRASSES.hayMeadow, { color: "#70804c", height: 0.32, heightSpread: 0.75, width: 0.0034, widthSpread: 0.0022, density: 0.68, dry: 0.14, seedShare: 0.1, patchKind: "blotches", patch: 0.34, patchSize: 5, patchSite: -0.3, patchTint: [0.84, 0.92, 0.82], patchTall: 1.25, mosaic: 0.22, mosaicSize: 2.6, blooms: [bloom("buttercup", 26, 0.4, -0.3), bloom("redClover", 13, 0.2), bloom("knapweed", 6, 0.12)] }],
      [GRASSES.crestedDogsTail, { color: "#86924f", density: 0.95, height: 0.27, blooms: [bloom("oxeye", 12, 0.2), bloom("buttercup", 14, 0.24)] }],
      [GRASSES.tuftedHairGrass, { color: "#6b8248", height: 0.5, dry: 0.25 }],
      [GRASSES.commonBent, { color: "#6f7d45", height: 0.12, density: 1.2, dry: 0.16, seedShare: 0.06 }],
      [GRASSES.sweetVernal, { color: "#5f7442", height: 0.11, width: 0.0028, density: 1.1, dry: 0.1, seedShare: 0.04 }],
      [GRASSES.yorkshireFog, { color: "#83905e", height: 0.27, width: 0.004, widthSpread: 0.0016, density: 0.62, dry: 0.14, seedShare: 0.14, seedTint: [1.5, 1.2, 1.08] }],
      [GRASSES.commonBent, { color: "#697a46", height: 0.37, density: 0.9, dry: 0.16, seedShare: 0.22, seedTint: [1.4, 1.2, 1] }]),
    among: [[0, 4, 5], [1, 6, 7], [2, 7, 1]],
    shade: 1, damp: [6, 0.6], gold: [0.94, 1.06, 1], floor: [0.82, 0.96, 1.04], straw: [1.2, 0.93, 1.25], dull: 1, loose: { leaves: 0.95, twigs: 0.45, cones: 0, over: 1 },
  },

  larch: {
    grounds: { file: "grove/larch.grounds", of: [PEBBLES, BED, { recipe: R.meadowThatch, seed: 6 }, { recipe: toned(R.gravel, "gravel", "#857a68", "#978c78"), seed: 3 }, { recipe: R.larchGold, seed: 5 }] },
    rows: (h) => [
      ["gentian", 0.35, 1.4, [1, 1.6], (s) => (0.7 * h.halo(s) + 0.3 * h.verge(s) + 0.45 * h.open(s) * h.patch(s, 15) ** 2) * h.near(s, 46)],
      ["edelweiss", 0.35, 1.1, [1, 1.5], (s) => (h.halo(s) * 0.9 + 0.25 * h.open(s) * h.patch(s, 18) ** 3) * h.near(s, 46)],
      ["thrift", 0.45, 1.2, [0.7, 1], (s) => h.halo(s) * 0.3 * h.near(s, 50)],
      ["oxeyeDaisy", 0.5, 3, [0.6, 0.95], (s) => h.open(s) * h.patch(s, 13) ** 3 * 0.6 * h.near(s, 80)],
      ["yarrow", 0.6, 2.4, [0.6, 1], (s) => h.open(s) * (0.06 + 0.26 * h.verge(s)) * h.near(s, 70)],
      ["bilberry", 0.6, 2.4, [0.6, 1.1], (s) => ((h.halo(s) * 0.3 + h.rim(s) * 0.4 + h.cover(s) * 0.4 + h.open(s) * 0.22 * (1 - h.shrubs(s))) * h.patch(s, 44) ** 2 + 0.3 * h.foot(s)) * h.near(s, 90), { suppressesTurf: true }],
      ["heather", 0.46, 0, [0.4, 0.75], (s) => (h.shrubs(s) * 0.8 + 0.3 * h.halo(s) + 0.4 * h.open(s) * h.patch(s, 53, 0.7) ** 4) * h.near(s, 60)],
      ["crowberry", 0.5, 2.6, [0.55, 1.15], (s) => (h.halo(s) * 0.4 + h.open(s) * 0.9 * smooth(0.66, 0.92, h.patch(s, 46, 0.8))) * h.near(s, 55), { suppressesTurf: true }],
      ["cottonGrassTussock", 0.8, 3, [0.6, 1], (s) => h.bank(s, 0.4, 7) * h.patch(s, 22, 1.4) ** 2 * 0.7],
      ["boletus", 0.7, 2.2, [0.6, 1.1], (s) => (h.rim(s) * 0.5 + h.cover(s) * 0.3) * h.patch(s, 54, 0.8) ** 3 * h.near(s, 32)],
      ["fireweed", 0.6, 4, [0.6, 1], (s) => h.rim(s) * h.patch(s, 6) ** 4 * 0.4],
      ["ladyFern", 1.1, 2.4, [0.6, 1], (s) => h.cover(s) * h.patch(s, 11) ** 2 * 0.5],
      ["marshMarigold", 0.7, 2, [0.8, 1.3], (s) => h.bank(s, -0.8, 2.4) * h.patch(s, 17) * 0.4],
    ],
    grasses: (season) => sown(
      [GRASSES.rough, { color: "#7a7d48", height: 0.075, dry: 0.24, tip: "point", blooms: [bloom("birdsfoot", 14, 0.24), bloom("daisy", 10, 0.16), bloom("selfheal", 8, 0.12)] }],
      [GRASSES.sheepsFescue, { color: "#828f50", height: 0.19, density: 1.15, dry: 0.2, seedShare: 0.12, patchKind: "blotches", patch: 0.36, patchSize: 4, patchSite: 0, patchTint: [0.86, 0.94, 0.84], patchTall: 1.2, mosaic: 0.24, mosaicSize: 2.2, blooms: [bloom("buttercup", 10, 0.2), bloom("harebell", 10, 0.18), bloom("birdsfoot", 14, 0.2)] }],
      [GRASSES.wavyHairGrass, { color: "#96955a", height: 0.25, seedShare: 0.35, dry: 0.25, blooms: [bloom("harebell", 8, 0.16), bloom("catsear", 6, 0.12)] }],
      [MORE_PLANTS.rush, { height: 0.42, color: "#66793f" }],
      ling(season, { height: 0.16 }),
      [GRASSES.commonBent, { color: "#76804a", height: 0.1, density: 1.2, dry: 0.2, seedShare: 0.06 }],
      [GRASSES.sweetVernal, { color: "#667345", height: 0.1, width: 0.0026, density: 1.1, dry: 0.16, seedShare: 0.05 }],
      [GRASSES.commonBent, { color: "#76834d", height: 0.24, density: 1, dry: 0.2, seedShare: 0.2, seedTint: [1.4, 1.2, 1] }],
      [GRASSES.crestedDogsTail, { color: "#8a8d5c", height: 0.2, density: 1, dry: 0.28, seedShare: 0.16 }]),
    among: [[0, 5, 6], [1, 7, 8], [2, 7, 1]],
    shade: 0.3, damp: [6, 0.64], shrubs: (open, pattern, cover) => smooth(0.72, 0.86, pattern) * clamp01(open + 0.1 * cover),
    gold: [2, 1.5, 0.8], straw: [1.12, 0.92, 1.55], dull: 0.5, loose: { leaves: 0, twigs: 0.5, cones: 0.5, over: 0 }, dyes: { bilberry: { foliageColor: "#4c5c34" }, fireweed: { accentColor: "#a56f9a" } },
  },

  heath: {
    grounds: { file: "grove/heath.grounds", of: [PEBBLES, BED, { recipe: HEATH_SOIL, seed: 6 }, { recipe: SAND_PATH, seed: 3 }, { recipe: R.pineFloor, seed: 5 }] },
    water: { shallow: [0.12, 0.12, 0.07], deep: [0.022, 0.034, 0.032] },
    rows: (h) => [
      // (Bushes near by, and between them and beyond them the close mat of `ling`: either alone was a field of cabbages, or of pink grass.)
      ["heather", 0.44, 0, [0.42, 0.95], (s) => (h.shrubs(s) * (0.45 + 0.75 * h.patch(s, 51, 0.6)) + 0.25 * h.halo(s)) * h.near(s, 62)],
      ["bellHeather", 0.55, 1.6, [0.45, 0.85], (s) => (h.shrubs(s) * h.patch(s, 52, 0.7) ** 2 + 0.3 * h.halo(s)) * h.near(s, 50)],
      ["bilberry", 0.5, 3, [0.42, 0.72], (s) => ((h.cover(s) * 0.6 + h.rim(s) * 0.15) * h.patch(s, 44) ** 2 + 0.35 * h.foot(s)) * h.near(s, 95), { suppressesTurf: true }],
      ["crowberry", 0.7, 2, [0.7, 1.15], (s) => (h.halo(s) * 0.3 + h.cover(s) * 0.3) * h.patch(s, 46) ** 2 * h.near(s, 60), { suppressesTurf: true }],
      ["bracken", 0.85, 6, [0.6, 1.05], (s) => h.rim(s) * h.patch(s, 9, 1.4) ** 3 * 1.2, { suppressesTurf: true }],
      // (Of these a heath has a few at the wood's edge, and no more: they are flowers of better ground.)
      ["fireweed", 0.8, 3, [0.6, 0.95], (s) => h.rim(s) * h.patch(s, 6) ** 5 * 0.4],
      ["cottonGrassTussock", 0.75, 3, [0.8, 1.3], (s) => h.bank(s, 0.2, 7) * h.patch(s, 22, 1.4) ** 2 * 0.9],
      ["boletus", 0.8, 2, [0.6, 1.1], (s) => h.rim(s) * h.patch(s, 54, 0.8) ** 3 * 0.5 * h.near(s, 32)],
      ["flyAgaric", 0.8, 1.6, [0.6, 1.1], (s) => h.rim(s) * h.patch(s, 55, 0.8) ** 4 * 0.6 * h.near(s, 32)],
    ],
    grasses: (season) => sown(
      [GRASSES.sheepsFescue, { color: "#8a8d55", height: 0.1, dry: 0.3, blooms: [bloom("birdsfoot", 8, 0.14), bloom("harebell", 5, 0.1)] }],
      [GRASSES.wavyHairGrass, { color: "#8f9055", height: 0.24, density: 0.9, seedShare: 0.4, dry: 0.28, patchKind: "blotches", patch: 0.3, patchSize: 4, patchSite: 0, patchTint: [0.86, 0.92, 0.84], patchTall: 1.2, blooms: [bloom("harebell", 8, 0.16)] }],
      [GRASSES.purpleMoorGrass, { color: "#727b52", height: 0.3, density: 0.75, seedShare: 0.3, seedTint: [1.25, 1.02, 1.2], dry: 0.16 }],
      [MORE_PLANTS.rush, { height: 0.5, color: "#5f6b41" }],
      ling(season),
      [GRASSES.commonBent, { color: "#7f854e", height: 0.13, density: 1.1, dry: 0.24, seedShare: 0.08 }],
      [GRASSES.commonBent, { color: "#7c8550", height: 0.26, density: 0.95, dry: 0.24, seedShare: 0.24, seedTint: [1.4, 1.2, 1] }],
      [GRASSES.yorkshireFog, { color: "#8d9468", height: 0.24, width: 0.0036, widthSpread: 0.0014, density: 0.6, dry: 0.2, seedShare: 0.2, seedTint: [1.4, 1.15, 1.1] }]),
    among: [[0, 5, 0], [1, 6, 7], [2, 6, 1]],
    shade: 0.6, damp: [7, 0.5], shrubs: (open, pattern, cover) => smooth(0.36, 0.52, pattern) * clamp01(open - 0.1 * cover),
    gold: [1.2, 1.02, 0.8], floor: [0.68, 0.84, 1], straw: [1.1, 0.94, 1.4], dyes: { bilberry: { foliageColor: "#2f4024" }, bracken: { foliageColor: "#445c30" }, fireweed: { accentColor: "#a56f9a" }, foxglove: { accentColor: "#a8628c" } }, loose: { leaves: 0.12, twigs: 0.5, cones: 0.45, over: 0.35 },
  },

  wet: {
    grounds: { file: "grove/wet.grounds", of: [{ recipe: R.reedEdge, seed: 4 }, { recipe: toned(R.riverBed, "darkBed", "#5d5442", "#6c6250"), seed: 2 }, { recipe: toned(R.meadowThatch, "wetThatch", "#33291c", "#3f3425"), seed: 6 }, { recipe: MUD_PATH, seed: 3 }, { recipe: R.leafMould, seed: 5 }] },
    water: { shallow: [0.075, 0.105, 0.062], deep: [0.014, 0.036, 0.03] },
    rows: (h) => [
      ["yellowFlag", 0.42, 2.6, [0.7, 1], (s) => h.bank(s, -1.6, 2.2) * (0.12 + h.patch(s, 22, 1.5) ** 2)],
      ["reedmace", 0.38, 4.5, [0.8, 1.2], (s) => h.bank(s, -6, -0.4) * smooth(0.5, 0.75, h.patch(s, 26, 1.5)) * 1.4],
      ["waterLily", 0.95, 5, [0.8, 1.3], (s) => h.bank(s, -13, -5) * h.patch(s, 7) * 1.1 * h.near(s, 110), { standsAt: () => 0.004 }],
      ["marshMarigold", 0.55, 2.4, [0.9, 1.4], (s) => (h.bank(s, -1, 4) * 0.8 + 0.25 * h.open(s) * h.bank(s, 2, 16)) * h.patch(s, 17)],
      ["meadowsweet", 0.75, 3.4, [0.5, 0.85], (s) => (h.bank(s, 1.5, 22) * 0.5 + 0.08 * h.open(s)) * h.patch(s, 24) ** 3 * h.near(s, 100)],
      ["redCampion", 0.5, 2.6, [0.8, 1.25], (s) => (h.rim(s) * 0.8 + h.open(s) * 0.35) * h.patch(s, 27) ** 2 * h.near(s, 90)],
      ["cowParsley", 0.7, 4, [0.75, 1.15], (s) => (h.rim(s) * 0.6 + h.verge(s) * 0.3) * h.patch(s, 2) ** 2 * h.near(s, 100)],
      ["horsetail", 0.36, 3, [0.8, 1.4], (s) => (h.bank(s, -0.6, 5) + h.cover(s) * 0.4) * h.patch(s, 19, 1.4) ** 2],
      ["giantHorsetail", 0.55, 4, [0.6, 1], (s) => (h.rim(s) * 0.7 + h.bank(s, 1, 8) * 0.5) * h.patch(s, 20, 1.3) ** 3],
      ["royalFern", 1.4, 4, [0.6, 1], (s) => (h.bank(s, 1, 9) * 0.35 + h.cover(s) * 0.25) * h.patch(s, 28) ** 3, { suppressesTurf: true }],
      ["ladyFern", 1, 3, [0.65, 1.1], (s) => h.cover(s) * h.patch(s, 11) * 0.7 + 0.35 * h.foot(s)],
      ["stingingNettle", 0.45, 3, [0.7, 1.2], (s) => h.rim(s) * h.patch(s, 3) ** 3 * 1.2, { suppressesTurf: true }],
    ],
    grasses: () => sown(
      [GRASSES.rough, { color: "#66793a", height: 0.12, dry: 0.08, tip: "point", blooms: [bloom("clover", 10, 0.16), bloom("speedwell", 10, 0.16), bloom("buttercup", 8, 0.16)] }],
      [GRASSES.hayMeadow, { color: "#6d8644", height: 0.46, heightSpread: 0.75, width: 0.0038, widthSpread: 0.0024, density: 0.7, dry: 0.08, seedShare: 0.14, patchKind: "blotches", patch: 0.36, patchSize: 6, patchSite: -0.3, patchTint: [0.82, 0.92, 0.84], patchTall: 1.3, mosaic: 0.24, mosaicSize: 3, blooms: [bloom("buttercup", 30, 0.46, -0.2), bloom("redClover", 8, 0.14)] }],
      [GRASSES.yorkshireFog, { color: "#7d9058", height: 0.42, density: 0.85, seedShare: 0.35, seedTint: [1.32, 1.04, 1.12], dry: 0.06, blooms: [bloom("buttercup", 14, 0.26)] }],
      [GRASSES.pendulousSedge, { color: "#5a7a3c", height: 0.7, dry: 0.14 }],
      [GRASSES.commonBent, { color: "#6b7d42", height: 0.14, density: 1.2, dry: 0.1, seedShare: 0.06 }],
      [GRASSES.sweetVernal, { color: "#5a7340", height: 0.13, width: 0.0028, density: 1.1, dry: 0.08, seedShare: 0.05 }],
      [GRASSES.tuftedHairGrass, { color: "#647d44", height: 0.5, width: 0.0034, density: 0.8, dry: 0.12, seedShare: 0.2 }],
      [GRASSES.commonBent, { color: "#6b8048", height: 0.44, density: 0.9, dry: 0.1, seedShare: 0.26, seedTint: [1.4, 1.15, 1.02] }]),
    among: [[0, 4, 5], [1, 6, 7], [2, 7, 1]],
    shade: 0.8, damp: [15, 0.42], floor: [1.1, 1.24, 1.2], gold: [1.4, 1.08, 0.62], straw: [1.08, 0.92, 1.4], loose: { leaves: 0.4, twigs: 0.5, cones: 0.1, over: 0.8 }, stony: 0.3, dyes: { royalFern: { foliageColor: "#44662f" }, meadowsweet: { accentColor: "#ddd3b4" } },
  },
};

/** How far the woods have turned (0..1), for the mountains' own: a page has one place at a time. */
const uTurned = uniform(0);
/** The colour of a set's wood where it stands too far off for trees (`RangeLook.leaves`): its own low down or high up, dark with needles elsewhere, the one in tongues in the other. */
export const leavesOf = ({ tone: { green, turned, share }, far }: WoodSet): NonNullable<RangeLook["leaves"]> => (needles, up, xz) => {
  const lit = needles.y.sub(0.029).div(0.051).clamp(0, 1), own = mix(mix(vec3(...green[0]), vec3(...green[1]), lit), mix(vec3(...turned[0]), vec3(...turned[1]), lit), uTurned);
  const tongues = sin(xz.x.mul(0.019).add(sin(xz.y.mul(0.013)).mul(2))).mul(sin(xz.y.mul(0.023).add(sin(xz.x.mul(0.011)).mul(1.7)))), stands = mix(float(share[0]), float(share[1]), smoothstep(far.from, far.to, up.add(tongues.mul(24))));
  // (Where the trees themselves stand on it, it is what one sees between them: the dark under a wood.)
  const between = smoothstep(360, 640, xz.length()).mul(0.62).add(0.38);
  return mix(needles, own, smoothstep(stands.oneMinus().sub(0.18), stands.oneMinus().add(0.18), tongues.mul(0.5).add(0.5))).mul(between) as unknown as Vec3;
};
const FINER = 0.5;
/** The flowers of the grass itself go with the summer: from the end of September there are none. */
const past = (list: Species[], season?: YearsDay): Species[] => (season && season.date > 266 ? list.map((s) => ({ ...s, blooms: [] })) : list);
/** What a set's wood does to a day of the year: the grass goes to its own straw. */
export const yearOf = (set: WoodSet) => (date: number): YearsDay => { const s = seasonOn(date), { straw } = DRESS[set.name]; return { ...s, grass: s.grass.map((v, i) => v * (1 + s.turned * (straw[i] - 1))) as unknown as Rgb }; };
/** The grounds of a set, for the page and for the tool that makes them (tools/cook-grounds.mjs). */
export const groundsFor = (set: WoodSet): PlaceGrounds => DRESS[set.name].grounds;

/** The valley `land` of `g` with a set of woods on it: for a plan in the mountains' own wood, `land` as it came. */
export function clad(p: Plan, g: Valley, land: PlaceOf): PlaceOf {
  const set = woodsOf(p.woods);
  if (!set) return land;
  const d = DRESS[set.name], { inland, pathAt, beach, middle } = g, [east, south] = g.shift ?? [0, 0], uGold = uniform(0);
  const patchAt = (x: number, z: number, k: number, size = 1) => { const u = x + east, v = z + south; return clamp01(0.5 + 1.1 * Math.sin((u * 0.13 + k * 2.1) / size + 1.4 * Math.sin((v * 0.1 + k) / size)) * Math.sin((v * 0.15 - k * 1.3) / size + 1.2 * Math.sin((u * 0.08 - k) / size))); };
  const drift = (x: number, z: number) => g.drift?.(x, z) ?? 0;
  /** How much of a spot low shrubs take from the grass: none on the path, none in the wet, and room for the drifts where something else leads. */
  const shrubsAt = (x: number, z: number, site: Pick<Site, "coverAt">) => {
    if (!d.shrubs) return 0;
    const cover = site.coverAt(x, z), dry = smooth(5 * beach, 11 * beach, inland(x, z)) * smooth(-0.5, -1.3, pathAt(x, z));
    return dry > 0 ? clamp01(d.shrubs(clamp01(1 - 1.6 * cover), clamp01(patchAt(x, z, 40, 1.5) + (heathLeads ? 0.5 * drift(x, z) : 0)), cover) + sownLing(x, z)) * dry : 0;
  };
  /** Heather asked for by hand, in a patch of its own. */
  const sownLing = (x: number, z: number) => (g.sown ?? []).reduce((v, q) => (q.kinds.some((k) => LING.has(k)) ? Math.max(v, q.much * smooth(1.05, 0.7, Math.hypot(x - q.x, z - q.z) / q.r + 0.35 * (patchAt(x, z, 31, 0.5) - 0.5))) : v), 0);
  const lead = Object.values(set.leads)[p.drift.leads] ?? {}, heathLeads = (lead.heather ?? 0) + (lead.bellHeather ?? 0) > 0.5, base = d.rows(NOWHERE).map(([id]) => id);
  const ids = [...new Set([...base, ...Object.values(set.leads).flatMap((l) => Object.keys(l)), ...plantsOf(set, "any")])].filter((id) => !LING.has(id) || base.includes(id)), species = ids.map((id) => { if (!F[id]) throw new Error(`no plant "${id}"`); return d.dyes?.[id] ? { ...F[id], ...d.dyes[id] } : F[id]; }), ends = 1 - smooth(255, 274, p.sun.date), caps = smooth(236, 262, p.sun.date);
  const { grass, plants, trees, stones, lies, tone, marksAt } = land, kinds: TreeSpecies[] = set.species.map((n) => {
    const s = { ...ALL_SPECIES.find((q) => q.name === n)!, ...(set.leaves[n] && { leafColor: set.leaves[n] }), ...(set.barks[n] && { barkColor: set.barks[n] }) }, [r, g, b] = linear(s.leafColor);
    return isDeciduousTree(s) ? { ...s, leafColors: [hexOf([r, g, b * BLUER])] } : s;
  });
  const broad = (s: ScannedPlacement) => { const kind = typeof s.asset === "object" ? s.asset : stones!.assets.find((q, i) => i === s.asset || q.name === s.asset); return 0.8 * (kind?.bounds.foot ?? 0.5) * (s.scale ?? 1); };
  /** How much the crowns' own floor lies there. (It thins out into the meadow in tongues and single patches: with a border of its own each tree stood on a round mat.) */
  const woodAt = ({ field, outside, wide, small }: Spot): Float => smoothstep(0.34, 0.86, max(field.b, outside.mul(0.85)).mul(0.82).add(0.16).add(wide.r.sub(0.5).mul(0.7).add(small.g.sub(0.5).mul(1.05)).mul(smoothstep(0.0, 0.12, max(field.b, outside))))) as unknown as Float;

  return {
    ...land,
    grounds: d.grounds,
    marksAt: (x, z, site) => { const [a, , c] = marksAt(x, z, site); return [a, shrubsAt(x, z, site), c]; },
    lies: (o) => { const [shore, under, meadow, path, wood] = lies(o); return [shore, under, meadow, path, wood]; },
    tone: (o, laid) => {
      const own = tone ? tone(o, laid) : (vec3(1) as unknown as Vec3), { xz, noise } = o;
      // (This autumn's needles and leaves lie gold on last year's, thick here and thin there.)
      const slow = texture(noise, xz.div(29)), gold = woodAt(o).mul(uGold).mul(smoothstep(0.25, 0.6, laid.height.add(slow.b.sub(0.5).mul(1.2)))), floor = own.mul(mix(vec3(1), vec3(...(d.floor ?? [1, 1, 1])), woodAt(o))).mul(mix(vec3(1), vec3(...d.gold), gold));
      // (The moss between the grass goes dull with the year; left as it is, it lies lime green along the path.)
      const green = laid.color.g.sub(laid.color.r).div(laid.color.g.add(0.01)).smoothstep(0.02, 0.2);
      return floor.mul(mix(vec3(1), vec3(1.14, 0.72, 0.9), uTurned.mul(green).mul(d.dull ?? 0))) as unknown as Vec3;
    },
    // (And none that a tree stands on, or that leans on one: the stones were laid for other trees.)
    stones: stones && { ...stones, lay: (site) => stones.lay(site).filter((s) => (d.stony === undefined || inland(s.x, s.z) > 9 || luckAt(s.x, s.z) < d.stony) && !site.nearTrunk(s.x, s.z, 0.4 + broad(s))) },
    plants: {
      ...plants, species, seed: (plants.seed ?? 0) + 5,
      rules: (site, everywhere = false) => {
        const soil: Here["soil"] = (s) => (s.height > 0.12 && !site.onRock(s.x, s.z) && !site.nearTrunk(s.x, s.z, 0.35) && pathAt(s.x, s.z) < -0.35 ? 1 : 0);
        const h: Here = {
          soil, open: (s) => clamp01(1 - 2.2 * site.coverAt(s.x, s.z)) * smooth(5 * beach, 9 * beach, inland(s.x, s.z)), cover: (s) => clamp01(site.coverAt(s.x, s.z) * 1.5 - 0.35), rim: (s) => { const c = site.coverAt(s.x, s.z); return smooth(0.02, 0.22, c) * (1 - smooth(0.45, 0.85, c)); },
          halo: (s) => site.halo(s.x, s.z), foot: (s) => (site.nearTrunk(s.x, s.z, 1.1) ? 1 : 0), verge: (s) => smooth(-3.4, -1, pathAt(s.x, s.z)), near: (s, r) => (everywhere ? 1 : 1 - smooth(r * 0.7, r, Math.hypot(s.x - middle[0], s.z - middle[1]))),
          bank: (s, from, to) => { const i = inland(s.x, s.z); return smooth(from - 0.6, from + 0.4, i) * (1 - smooth(to * 0.8, to + 0.6, i)); }, patch: (s, k, size) => patchAt(s.x, s.z, k, size), drift: (s) => drift(s.x, s.z), shrubs: (s) => shrubsAt(s.x, s.z, site),
        };
        const rows = d.rows(h), here = new Set(rows.map(([id]) => id)), bare = (id: string): Row => [id, F[id].height > 0.9 ? 0.7 : 0.45, 2.6, [0.8, 1.2], () => 0], { sown: byHand = [] } = g;
        return [...rows, ...ids.filter((id) => !here.has(id)).map(bare)].map(([id, spacing, colonyRadius, scaleRange, much, more]): FloraScatterRule => {
          // (What stands in the water asks nothing of the soil.)
          const wet = ["yellowFlag", "reedmace", "waterLily"].includes(id), most = lead[id] ?? 0, led = d.shrubs ? 0.5 : 0.75, stands = (s: FloraSiteSample) => (wet ? (site.onRock(s.x, s.z) || pathAt(s.x, s.z) > -0.3 ? 0 : 1) : soil(s));
          const own = (s: FloraSiteSample) => { const there = stands(s); if (!there) return 0; const by = drift(s.x, s.z); return (CAPS.has(id) ? caps : lasts.has(id) ? 1 : STALKS.has(id) ? 0.45 + 0.55 * ends : 0.05 + 0.95 * ends) * clamp01(much(s) * (1 - (most ? 0 : led) * by) + most * by * (wet && inland(s.x, s.z) > 12 ? 0.5 : 1) * clamp01(1 - 2.2 * site.coverAt(s.x, s.z))); };
          // (Nothing as tall as a walker's waist right before his feet: it would be the whole picture.)
          const clear = (s: FloraSiteSample) => (F[id].height > 0.7 ? smooth(2.5, 6.5, Math.hypot(s.x - p.stand.x, s.z - p.stand.z)) : 1);
          const mine = byHand.filter((q) => q.kinds.includes(id)), alone = mine.filter((q) => q.much > 0 && q.kinds.length === 1);
          return {
            speciesIndex: ids.indexOf(id), spacing, colonyRadius, scaleRange, ...more,
            // (As in lake.ts: what is sown stands between its colonies too, only thinner.)
            ...(alone.length && { even: (s: FloraSiteSample) => 0.4 * alone.reduce((v, q) => Math.max(v, smooth(1.05, 0.7, Math.hypot(s.x - q.x, s.z - q.z) / q.r)), 0) }),
            suitability: mine.length ? (s) => mine.reduce((v, q) => { const r = Math.hypot(s.x - q.x, s.z - q.z) / q.r; if (r > 1.15) return v; const inside = smooth(1.05, 0.7, r + 0.35 * (patchAt(s.x, s.z, 31, 0.5) - 0.5)); return v * (1 - inside) + inside * q.much * stands(s); }, own(s) * clear(s)) : (s) => own(s) * clear(s),
          };
        });
      },
    },
    grass: grass && {
      afar: true, species: past(d.grasses(), yearOf(set)(p.sun.date)), through: (season) => past(d.grasses(season), season),
      kindAt: (x, z, site) => {
        const was = grass.kindAt(x, z, site);
        if (was === NO_GRASS) return was;
        const i = inland(x, z), path = pathAt(x, z);
        if (d.shrubs && shrubsAt(x, z, site) > 0.5) return 4;
        return g.water && i < d.damp[0] * Math.max(0.5, beach) && patchAt(x, z, 22, 1.6) > d.damp[1] && path < -0.9 ? 3 : was === 3 ? 1 : was;
      },
      much: (field, marks, xz, noise) => {
        const wide = texture(noise, xz.div(11.9).add(0.37)).level(float(0)), small = texture(noise, xz.div(2.1).add(0.11)).level(float(0)), hand = texture(noise, xz.div(0.53)).level(float(0));
        const rag = wide.g.sub(0.5).mul(0.9).add(small.r.sub(0.5).mul(0.7)).add(hand.b.sub(0.5).mul(0.35));
        const light = float(1).sub(smoothstep(0.4, 0.95, field.b.add(rag.mul(0.7))).mul(d.shade)), off = float(1).sub(smoothstep(-0.7, 0.1, field.g.add(rag.mul(0.7)))), shore = float(1).sub(smoothstep(0.35, 0.95, marks.x.add(rag.mul(0.75))).mul(set.name === "wet" ? 0.55 : 1));
        const stands = light.mul(off).mul(shore).mul(float(1).sub(field.a.mul(0.85)));
        return vec3(stands, mix(float(0.45), float(1), smoothstep(0.25, 0.95, light.mul(off).mul(shore))), small.a.mul(0.45).add(hand.g.mul(0.55))) as unknown as Vec3;
      },
      among: (kind, which) => d.among.reduce<Float>((row, [stand, low, high]) => mix(row, mix(mix(float(low), float(stand), step(0.44, which)), float(high), step(0.56, which)), step(abs(kind.sub(stand)), 0.5)) as unknown as Float, kind),
    },
    // (Its own trees keep their twigs for longer than the approved wood's do before they turn into pictures: `FINER`. A tree somebody kept in the studio is no row of `set.shapes`: it brings its own colours.)
    trees: trees && { ...trees, finer: FINER, turns: true, castOf: (t) => castOf(set.species[set.shapes[t.shape]?.species], t.x + east, t.z + south), tintOf: (t, date) => { if (!set.shapes[t.shape]) return [1, 1, 1]; const { species, far } = set.shapes[t.shape], own = tintOf(t.x, t.z, kinds[species], date), toned = far && FAR_TONE[kinds[species].name]; return toned ? (own.map((v, i) => v * toned[i]) as unknown as Rgb) : own; }, pack: `${set.file}.ctrees`, shapes: set.shapes, options: { species: kinds, scans: set.scans as NonNullable<PlaceOf["trees"]>["options"]["scans"] } },
    water: land.water && { ...land.water, ...d.water },
    litter: { kinds: ["leaves", "twigs", "cones"], lies: (o) => {
      // (Many blow out onto the path, the stones' lee and the short grass round the wood: fewer the farther from it.)
      const wood = woodAt(o), dry = smoothstep(0.03, 0.1, o.field.r), under = smoothstep(0.0, 0.4, o.field.b.add(o.wide.g.sub(0.42).mul(0.5))).mul(dry), blown = under.mul(uGold.mul(0.62).add(0.08)).add(uGold.mul(0.3).mul(dry).mul(smoothstep(0.38, 0.64, o.wide.g))), { leaves, twigs, cones, over } = d.loose;
      return { leaves: wood.mul(dry).mul(leaves).add(blown.mul(leaves)), twigs: wood.mul(dry).mul(twigs), cones: wood.mul(dry).mul(cones), over: smoothstep(0.02, 0.3, o.field.b).mul(dry).mul(over) };
    } },
    year: ({ date, fresh }) => { uGold.value = fresh; uTurned.value = smooth(248, 282, date); },
  };
}

/**
 * What a kind's leaves turn to (sRGB): from the latest to the first that are brown. A beech is ochre, copper and tan, never
 * the red of a maple; a larch is dull gold; an ash hardly turns before it is bare. (The library has one colour for each.)
 */
const TURNS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/beech/i, ["#a0844a", "#a67f48", "#a4703f", "#99663f", "#825640"]],
  [/hornbeam/i, ["#98844a", "#a2824a", "#9e7848"]],
  [/oak/i, ["#7f7a42", "#8f7544", "#836142"]],
  [/larch/i, ["#ac9646", "#bd9c48", "#c0954a", "#b18046"]],
  [/birch/i, ["#a59a48", "#ba9e4c", "#bf9c50"]],
  [/ash/i, ["#8a7e4e", "#948452", "#9c8754"]],
  [/aspen/i, ["#a89f4a", "#bca04e", "#c09a4e"]],
];
const linear = (hex: string): Rgb => [1, 3, 5].map((i) => { const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as unknown as Rgb;
const hexOf = (c: Rgb) => `#${c.map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join("")}`;
const TURNED = TURNS.map(([kind, to]) => ({ kind, to: to.map(linear) }));
/** The library lets a tree's own tint be 0.35 to 1.8 times its kind's colour, and an autumn orange has almost no blue: a copper is three times that. So the kind's own palette has this much more of it, and each tree's tint takes off what it does not want. (No more than that: a tree seen far off is tinted with its trunk.) */
const BLUER = 1.8;
/** Across a lake a pine's needles are a dot of sky each and went blue grey, and a birch's small leaves went lime: both are taken back to what they are close to. */
const FAR_TONE: Readonly<Record<string, Rgb>> = { "Scots pine": [0.86, 0.84, 0.58], "Silver birch": [0.8, 0.74, 0.8] };
/** One tree's leaves on a day, beside its kind's: some are late and some early, whole slopes together and each tree a little its own way. In summer they differ by a few hundredths, and needles hardly ever. */
function tintOf(x: number, z: number, kind: TreeSpecies, date: number): Rgb {
  const a = luckAt(x, z), b = luckAt(z + 3.1, x - 7.7), slope = Math.sin(x * 0.017 + 1.3 * Math.sin(z * 0.011)) * Math.sin(z * 0.021 + 0.8), own = TURNED.find((q) => q.kind.test(kind.name)), much = own ? (/larch/i.test(kind.name) ? 0.55 : 1) : 0.25, tone = 1 - much * 0.26 * b;
  const late = 0.1 * much * smooth(0.4, 0.9, a + 0.22 * slope), green: Rgb = [tone * (1 - late), tone, tone * (1 - 0.5 * late)];
  if (!kind.leafColors) return green;
  const { autumn, color } = evalTreeSpeciesPhenology(kind, date), palette = linear(kind.leafColors[0]), leaf = linear(kind.leafColor), at = clamp01(0.5 + 0.85 * (a - 0.5) + 0.3 * slope), to = own?.to ?? [color, color], i = Math.min(to.length - 2, Math.floor(at * (to.length - 1))), f = at * (to.length - 1) - i, gone = autumn * clamp01(0.62 + 1.9 * at);
  const by = green.map((v, k) => { const summer = autumn > 0 ? leaf[k] * (1 - 0.2 * autumn) : color[k]; return (v * (summer * (1 - gone) + (to[i][k] * (1 - f) + to[i + 1][k] * f) * gone)) / color[k]; });
  return [by[0], by[1], Math.min(by[2], 2.6 * Math.max(by[0], 0.85 * by[1]))].map((v, k) => (v * leaf[k]) / palette[k]) as unknown as Rgb;
}
/** A number of its own for a spot (0..1). */
const luckAt = (x: number, z: number) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Rules asked only for which plants they are of. */
const NOWHERE = Object.fromEntries(["soil", "open", "cover", "rim", "halo", "foot", "verge", "near", "bank", "patch", "drift", "shrubs"].map((k) => [k, () => 0])) as unknown as Here;
