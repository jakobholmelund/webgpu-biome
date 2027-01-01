// What the studio's page calls things, the shelves they stand on, and the ground that belongs under each.

import { PLAIN_FLORA_SPECIES } from "webgpu-flora";
import { SCANNED, SCANNED_CLIFFS, SCANNED_COAST, SCANNED_DESERT, type ScannedAsset } from "webgpu-rocks/scanned";
import { ALL_SPECIES, type TreeSpecies } from "webgpu-trees";
import type { GroundRecipeId } from "../../src/index.ts";

export const KINDS = ["tree", "plant", "rock"] as const;
export type Kind = (typeof KINDS)[number];
export interface Thing { kind: Kind; id: string; name: string; latin?: string; shelf: string; /** What lies under it; a tree's own floor is made from the tree. */ ground?: Floor }
/** A ground of the library's, or a pond's water. */
export type Floor = GroundRecipeId | "water";

const shelved = (shelves: readonly (readonly [string, readonly string[], Floor?])[], ids: readonly string[], rest: string): { id: string; shelf: string; ground?: Floor }[] => {
  const known = new Set(ids), placed = shelves.flatMap(([shelf, on, ground]) => on.filter((id) => known.delete(id)).map((id) => ({ id, shelf, ground })));
  return [...placed, ...[...known].map((id) => ({ id, shelf: rest }))];
};

/** Grown too thin or too square as the grower has them now (December 2026): look at them again when it has changed. */
const NOT_YET: ReadonlySet<string> = new Set(["Subalpine fir"]);
/** As wide as its photograph has it: the library's own row for it makes a spire. */
const WIDER: Readonly<Record<string, Partial<TreeSpecies>>> = { "Western hemlock": { height: 28, crownRadius: 6.96, crownBase: 2.48 }, "Grey willow": { height: 5, crownRadius: 3.9, crownBase: 1, trunkRadius: 0.1 } };
/** Palms are drawn by the library, but their fronds have no file yet. */
export const TREES: readonly TreeSpecies[] = ALL_SPECIES.filter((s) => s.architecture !== "palm" && s.name !== "Shrub" && !NOT_YET.has(s.name)).map((s) => ({ ...s, ...WIDER[s.name] }));
const TREE_SHELVES: [string, string[]][] = [
  ["Broadleaved", ["Oak", "Beech", "Ash", "Silver birch", "Hornbeam", "Small-leaved lime", "Sycamore maple", "Norway maple", "Sugar maple", "Bigleaf maple", "Red oak", "Sweet chestnut", "Aspen", "Rowan", "Black alder", "Red alder", "White willow", "Crack willow", "Weeping willow", "Black poplar", "Lombardy poplar", "Plane", "California sycamore", "American sweetgum"]],
  ["Evergreen", ["Holm oak", "Coast live oak", "Eucalyptus", "Southern magnolia", "Pacific madrone"]],
  ["Conifers", ["Scots pine", "Stone pine", "Corsican pine", "Aleppo pine", "Monterey pine", "Torrey pine", "Canary Island pine", "Eastern white pine", "Spruce", "Sitka spruce", "White spruce", "Douglas fir", "Subalpine fir", "Western hemlock", "Western red cedar", "European larch", "Monterey cypress", "Leyland cypress"]],
  ["Small trees and shrubs", ["Hawthorn", "Blackthorn", "Elder", "Grey willow", "Sea buckthorn", "Gorse", "Scotch broom"]],
];
const PLANT_SHELVES: [string, string[], Floor][] = [
  ["Ferns", ["ladyFern", "bracken", "royalFern", "swordFern", "hartstongueFern", "maidenhairFern", "staghornFern"], "leafMould"],
  ["Woodland", ["foxglove", "bluebell", "woodAnemone", "ramsons", "woodSorrel", "cowParsley", "redCampion", "dogsMercury", "groundIvy", "bramble", "hazelSapling", "fireweed", "snowdrop", "forestSedge", "climbingIvy", "wildStrawberry", "lilyOfTheValley", "primrose", "herbRobert", "deadNettle", "trillium", "bleedingHeart", "solomonsSeal"], "leafMould"],
  ["Fungi and lichens", ["flyAgaric", "chanterelle", "boletus", "inkcap", "morel", "puffball", "parasolMushroom", "tinderConk", "sulphurShelf", "turkeyTail", "beardLichen", "reindeerLichen", "nurseLog"], "leafMould"],
  ["Heath and bog", ["bilberry", "crowberry", "cloudberry", "cottonGrassTussock", "bogMyrtle", "bogAsphodel", "sundew"], "leafMould"],
  ["Meadow and wayside", ["oxeyeDaisy", "poppy", "cornflower", "yarrow", "whiteClover", "redClover", "daffodil", "lupin", "lupinPink", "lupinWhite", "sunflower", "goldenrod", "spearThistle", "broadDock", "stingingNettle", "dogRose", "buttercup", "dandelion", "purpleLoosestrife", "wildCarrot", "knapweed", "chicory", "eveningPrimrose", "blackEyedSusan", "purpleConeflower"], "meadowThatch"],
  ["Open water", ["waterLily", "lotus"], "water"],
  ["Wet ground", ["yellowFlag", "reedmace", "marshMarigold", "meadowsweet", "giantHorsetail", "horsetail", "waterMint", "arrowhead", "sweetFlag", "pickerelweed"], "reedEdge"],
  ["Mountain and shore", ["edelweiss", "gentian", "thrift", "seaHolly", "samphire", "seaKale", "yellowHornedPoppy", "seaLavender", "icePlant", "alpinePasqueflower", "mountainAvens", "purpleSaxifrage", "alpineArnica", "arcticPoppy"], "scree"],
  ["Dry land", ["saguaro", "pricklyPear", "barrelCactus", "agave", "agaveMast", "yucca", "aloe", "cistusScrub", "sagebrush", "lavender", "brittlebush", "tumbleweed", "rosemary", "thyme", "agapanthus", "redHotPoker", "desertMarigold", "acanthus"], "desertPavement"],
  ["Rainforest", ["monstera", "banana", "elephantEar", "treeFern", "birdsNestFern", "heliconia", "bamboo", "bromeliad", "calathea", "birdOfParadise", "anthurium", "gingerTorch", "gingerLily"], "rainforest"],
];

const all = (g: object) => Object.values(g) as ScannedAsset[], spoken = (id: string) => id.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).replace(/ [A-Z]/g, (c) => c.toLowerCase());
export const ROCKS: readonly ScannedAsset[] = [...all(SCANNED), ...all(SCANNED_DESERT), ...all(SCANNED_COAST), ...all(SCANNED_CLIFFS)];
const ROCK_NAMES: Readonly<Record<string, string>> = {
  boulderRugged: "Rugged boulder", boulderErratic: "Boulder left by the ice", boulderSplit: "Split boulder", outcropSlabs: "Outcrop in slabs", stoneAngular: "Angular stone", stoneRound: "Round stone", stoneSlab: "Flat stone", stoneTall: "Tall stone",
  branchForked: "Forked branch", branchShort: "Short branch", trunkDown: "Fallen trunk", snag: "Dead standing trunk",
  sandstoneHoodoo: "Balanced rock", basaltColumnFallen: "Fallen basalt column", lavaRope: "Ropy lava", lavaCinders: "Cinders", obsidianChunk: "Obsidian",
  graniteCliffWall: "Granite cliff wall", graniteCliffCorner: "Granite cliff corner",
  limestoneCliffWall: "Limestone cliff wall", limestoneCliffCorner: "Limestone cliff corner",
  sandstoneCliffWall: "Sandstone cliff wall", sandstoneCliffCorner: "Sandstone cliff corner",
  rockArch: "Natural stone arch", seaStack: "Coastal sea stack", caveMouth: "Cave mouth", rockPinnacle: "Alpine rock pinnacle",
  riverBoulder: "River-worn boulder", moraineHeap: "Glacial moraine heap", mossyBoulderGroup: "Mossy boulder group",
  rootPlate: "Upturned root plate", hollowLog: "Hollow decaying log", driftwood: "Bleached driftwood", exposedRoots: "Exposed surface roots",
};
const ROCK_SHELVES: [string, string[], Floor][] = [
  ["Stones of the woods", all(SCANNED).filter((a) => a.stuff === "stone").map((a) => a.name), "mixedWood"],
  ["Deadwood", [...all(SCANNED).filter((a) => a.stuff === "wood").map((a) => a.name), "rootPlate", "hollowLog", "driftwood", "exposedRoots"], "leafMould"],
  ["Cliff faces", ["graniteCliffWall", "graniteCliffCorner", "limestoneCliffWall", "limestoneCliffCorner", "sandstoneCliffWall", "sandstoneCliffCorner"], "scree"],
  ["Rock formations", ["rockArch", "seaStack", "caveMouth", "rockPinnacle", "riverBoulder", "moraineHeap", "mossyBoulderGroup"], "scree"],
  ["Red sandstone", ["sandstoneHoodoo", "sandstoneLedge", "sandstoneBoulder", "sandstoneBlock", "sandstoneStone", "sandstoneSlabs", "sandstoneRubble"], "redDesert"],
  ["Volcanic rock", ["basaltColumns", "basaltColumnFallen", "lavaBlock", "lavaRope", "lavaCinders", "obsidianChunk"], "lavaGravel"],
  ["Limestone and chalk", ["limestoneBoulder", "limestoneStack", "limestonePavement", "limestoneRubble", "chalkBlock"], "scree"],
  ["Granite and slate", ["graniteTor", "slateOutcrop", "slateStack", "slateChips"], "slateChips"],
  ["Shore", ["seaBoulder", "seaCobbles", "flints"], "shingle"],
];

/** How much moss and lichen has grown on a rock when it is taken from its shelf (0..2 and 0..1.5); on all others 0.6 and 0.4. */
const GROWN: Readonly<Record<string, readonly [number, number]>> = { "Red sandstone": [0, 0.08], "Volcanic rock": [0, 0.25], "Limestone and chalk": [0.45, 0.25], Shore: [0, 0.15] };
export const grownOn = (thing: Thing): readonly [number, number] => GROWN[thing.shelf] ?? [0.6, 0.4];

export const THINGS: Readonly<Record<Kind, readonly Thing[]>> = {
  tree: shelved(TREE_SHELVES, TREES.map((s) => s.name), "More trees").map((t) => ({ ...t, kind: "tree", name: t.id === "Spruce" ? "Norway spruce" : t.id, latin: TREES.find((s) => s.name === t.id)!.latin })),
  plant: shelved(PLANT_SHELVES, PLAIN_FLORA_SPECIES.map((s) => s.id), "More plants").map((t) => { const s = PLAIN_FLORA_SPECIES.find((k) => k.id === t.id)!; return { ground: "meadowThatch", ...t, kind: "plant", name: s.name, latin: s.latin }; }),
  rock: shelved(ROCK_SHELVES, ROCKS.map((a) => a.name), "More rocks").map((t) => ({ ground: "scree", ...t, kind: "rock", name: ROCK_NAMES[t.id] ?? spoken(t.id) })),
};
export const thingOf = (kind: string, id: string): Thing | undefined => THINGS[kind as Kind]?.find((t) => t.id === id);

/** What each level of detail is for. */
export const LEVELS: Readonly<Record<Kind, readonly string[]>> = { tree: ["Close", "Middle", "Far", "Farthest"], plant: ["Close", "Middle", "Far"], rock: ["Close", "Middle", "Far", "Farthest"] };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const dayName = (day: number): string => { const d = new Date(Date.UTC(2023, 0, Math.round(day))); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
export const long = (m: number): string => (m >= 10 ? `${m.toFixed(0)} m` : m >= 1 ? `${m.toFixed(1)} m` : `${(m * 100).toFixed(0)} cm`);
