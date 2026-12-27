// What the ground maker's page calls things: the shelves its grounds stand on, what a slider moves, what can be added.

import type { FallenLeafName, GroundFall, GroundRecipeId } from "../../src/index.ts";

/** The shelves, and which grounds stand on each. */
export const SHELVES: readonly (readonly [name: string, ids: readonly GroundRecipeId[]])[] = [
  ["Woods", ["beechFloor", "oakFloor", "mapleFall", "birchGold", "mixedWood", "leafMould", "pineFloor", "spruceFloor", "larchGold", "chestnutFloor", "stonePineShade", "gumFloor", "rainforest", "featherMoss", "starMoss"]],
  ["Paths and gardens", ["woodPath", "barkMulch", "crumbSoil", "autumnLawn", "cobbles", "graniteSetts", "brickPath", "flagstones", "gravel"]],
  ["Fields and wet places", ["meadowThatch", "strawField", "puddles", "bog", "reedEdge"]],
  ["Shore and river", ["strandLine", "shellBeach", "blackBeach", "duneSand", "shingle", "riverBed"]],
  ["Dry land and rock", ["crackedMud", "saltPan", "redDesert", "desertPavement", "scree", "slateChips", "lavaGravel", "burntGround"]],
  ["Winter", ["frostyLeaves", "firstSnow", "snowyScree"]],
];

const LEAVES: Readonly<Record<FallenLeafName, string>> = {
  hazel: "Hazel", beech: "Beech", oak: "Oak", redOak: "Red oak", maple: "Maple", norMaple: "Norway maple", sycMaple: "Sycamore maple", bigleafMaple: "Bigleaf maple", birch: "Birch", aspen: "Aspen", lime: "Lime", hornbeam: "Hornbeam",
  alder: "Alder", redAlder: "Red alder", blackPoplar: "Black poplar", deltoid: "Cottonwood", whiteWillow: "White willow", crackWillow: "Crack willow", greyWillow: "Grey willow", willow: "Willow", londonPlane: "Plane", sycamore: "California sycamore", sweetgum: "Sweetgum",
  sweetChestnut: "Sweet chestnut", magnolia: "Magnolia", holmOak: "Holm oak", liveOak: "Live oak", madrone: "Madrone", poplar: "Poplar", ash: "Ash", rowan: "Rowan", hawthorn: "Hawthorn", blackthorn: "Blackthorn", elder: "Elder", elliptic: "Shrub",
  seaBuckthorn: "Sea buckthorn", redCedarSpray: "Red cedar", cypress: "Cypress", leylandSpray: "Leyland cypress", tropic: "Rainforest", eucalyptus: "Eucalyptus",
};
const BITS: Readonly<Record<string, string>> = { cones: "Cones", nuts: "Nuts and husks", bark: "Bark", shells: "Shells", twigs: "Twigs", tropic: "Seeds and pods", seaweed: "Seaweed and driftwood", rosettes: "Small plants", dead: "Dead leaves" };

/** What a slider that moves this fall is called. Falls of one name share a slider. */
export function nameOf(f: GroundFall): string {
  switch (f.fall) {
    case "leaves": {
      const all = [...new Set(f.of.map((id) => LEAVES[id as FallenLeafName] ?? id))];
      return all.length === 1 ? `${all[0]} leaves` : "Mixed leaves";
    }
    case "needles": return "Needles";
    case "sticks": return f.thick[1] > 0.016 ? "Branches" : "Twigs";
    case "blades": return f.wide[1] > 0.011 ? "Reeds" : "Grass blades";
    case "bits": return BITS[f.of] ?? f.of;
    case "moss": return "Moss";
    case "stones": return f.size[1] < 0.012 ? "Grit" : f.size[1] < 0.05 ? "Small stones" : "Stones";
    case "fill": return "Drift between";
    case "roots": return "Roots";
    case "press": return "Trodden flat";
  }
}

/** What anyone may throw on any ground. */
export const EXTRAS: readonly (readonly [group: string, things: readonly (readonly [name: string, fall: GroundFall])[]])[] = [
  ["Leaves", (Object.entries(LEAVES) as [FallenLeafName, string][]).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => [`${name} leaves`, { fall: "leaves", of: [id], deep: 0.35, rot: [0, 0.3], spots: [0, 0.6], limp: [0.1, 0.5] }] as const)],
  ["From trees", [
    ["Twigs", { fall: "sticks", many: 14, long: [0.05, 0.28], thick: [0.0016, 0.007], tones: ["#5f5042", "#75675a", "#4b3d31", "#87796a"] }],
    ["Branches", { fall: "sticks", many: 3, long: [0.3, 0.8], thick: [0.012, 0.03], tones: ["#66574a", "#7a6c5e", "#544538"], bark: 1, crook: 0.5 }],
    ["Pine needles", { fall: "needles", deep: 0.7, long: [0.045, 0.07], wide: 0.0015, bunch: 2, tones: ["#7c4d2b", "#8f5f38", "#66401f", "#a37448"] }],
    ["Cones", { fall: "bits", of: "cones", pick: [0, 1, 2, 7], many: 7, long: [0.04, 0.08], high: 0.88, relief: 1.4, as: "fruit" }],
    ["Nuts and husks", { fall: "bits", of: "nuts", many: 16, long: [0.016, 0.034], high: 0.88, as: "fruit" }],
    ["Bark", { fall: "bits", of: "bark", many: 22, long: [0.02, 0.09], high: 0.18, as: "wood" }],
    ["Roots", { fall: "roots", many: 2.2, thick: [0.012, 0.04], tones: ["#6b5a49", "#7d6c5a", "#584838"], sink: [0.3, 0.6] }],
  ]],
  ["Growing", [
    ["Feather moss", { fall: "moss", of: "feather", deep: 1.2, patch: { cells: 3, share: 0.35, sharp: 0.72 } }],
    ["Star moss", { fall: "moss", of: "star", deep: 1.2, patch: { cells: 3, share: 0.35, sharp: 0.72 } }],
    ["Small plants", { fall: "bits", of: "rosettes", many: 5, long: [0.07, 0.15], high: 0.22, as: "grass" }],
    ["Grass blades", { fall: "blades", deep: 0.5, long: [0.05, 0.14], wide: [0.002, 0.004], tones: ["#6d8238", "#7e9142", "#5a6e30", "#9a9550"], limp: [0.1, 0.6] }],
    ["Straw", { fall: "blades", deep: 0.4, long: [0.06, 0.24], wide: [0.0025, 0.005], tones: ["#b79f62", "#a08850", "#cbb67c"], limp: [0, 0.3] }],
  ]],
  ["Stones and shore", [
    ["Stones", { fall: "stones", cover: 0.14, size: [0.02, 0.11], power: 1.6, round: 0.5, middle: [0.6, 0.95], least: [0.4, 0.7], tones: ["#807c77", "#93908b", "#6b6864", "#8a7f73"], sink: [0.2, 0.5] }],
    ["Pebbles", { fall: "stones", cover: 0.2, size: [0.006, 0.03], power: 1.7, round: 0.95, middle: [0.65, 0.95], least: [0.4, 0.7], tones: ["#8b8378", "#a39a8c", "#6f6a64", "#b3a48c"], sink: [0.15, 0.4] }],
    ["Shells", { fall: "bits", of: "shells", many: 14, long: [0.02, 0.06], high: 0.4, as: "shell" }],
    ["Seaweed and driftwood", { fall: "bits", of: "seaweed", many: 7, long: [0.08, 0.24], high: 0.14, as: "leaf" }],
  ]],
];

/** What `f` is with `k` times as much of it: nothing (null) at 0. */
export function moreOf(f: GroundFall, k: number): GroundFall | null {
  if (k <= 0) return null;
  switch (f.fall) {
    case "leaves": case "needles": case "blades": case "moss": return { ...f, deep: f.deep * k };
    case "sticks": case "bits": case "roots": return { ...f, many: f.many * k };
    case "stones": return { ...f, cover: Math.min(0.97, f.cover * k) };
    case "fill": return { ...f, share: Math.min(0.97, f.share * k) };
    case "press": return { ...f, flat: Math.min(1, f.flat * k) };
  }
}
