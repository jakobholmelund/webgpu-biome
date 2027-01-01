// Grounds ready to make. Each is a place somebody has walked: what lies at the bottom, and what has fallen on it since.

import type { GroundRecipe, SticksFall } from "./recipe.ts";

const GREY_WOOD = ["#5f5042", "#75675a", "#4b3d31", "#87796a"] as const;
const twigs = (many: number, more: Partial<SticksFall> = {}): SticksFall => ({ fall: "sticks", many, long: [0.05, 0.28], thick: [0.0016, 0.007], tones: GREY_WOOD, ...more });
const SCREE = ["#807c77", "#93908b", "#6b6864", "#8a7f73"] as const;
const CINDER = ["#45403e", "#524a46", "#37322f", "#6d4334"] as const;
/** What takes the red out of the pictured cones: one that has lain in the wet is brown. */
export const CONE = "#a6ac9a";
/** Feather moss in the shade: a deeper green than in the light its picture was taken in. */
const MOSS = ["#606a31", "#707837", "#505b2c"] as const;
const LOAM = { as: "soil", tone: "#3b2e23", tone2: "#4d3c2d" } as const;

export const GROUND_RECIPES = {
  // --- the floors of woods ---
  beechFloor: {
    id: "beechFloor", name: "Beech wood, autumn", size: 1.2,
    bed: { ...LOAM, broad: 0.022, fine: 0.008, crumbs: { cover: 0.4, size: [0.002, 0.008] } },
    falls: [
      { fall: "leaves", of: ["beech"], deep: 3, rot: [0.1, 1], spots: [0.1, 0.9] }, twigs(8),
      { fall: "bits", of: "nuts", pick: [3, 4, 5], many: 9, long: [0.014, 0.026], high: 0.8, as: "fruit" },
      { fall: "leaves", of: ["beech"], deep: 0.8, rot: [0, 0.2], spots: [0, 0.5] },
    ],
  },
  oakFloor: {
    id: "oakFloor", name: "Oak wood, late autumn", size: 1.5,
    bed: { ...LOAM, broad: 0.026, fine: 0.009, crumbs: { cover: 0.4, size: [0.002, 0.009] } },
    falls: [
      { fall: "leaves", of: ["oak"], deep: 2.8, rot: [0.1, 1], spots: [0.1, 0.9] },
      { fall: "moss", of: "feather", deep: 0.5, patch: { cells: 3, share: 0.14, sharp: 0.7 } }, twigs(9, { thick: [0.002, 0.011], long: [0.07, 0.4] }),
      { fall: "bits", of: "nuts", pick: [0, 1, 2], many: 12, long: [0.022, 0.034], high: 0.9, as: "fruit" },
      { fall: "leaves", of: ["oak"], deep: 0.7, rot: [0, 0.2], spots: [0, 0.5] },
    ],
  },
  mapleFall: {
    id: "mapleFall", name: "Maples, the week they drop", size: 1.5,
    bed: { ...LOAM, broad: 0.02, fine: 0.008, crumbs: { cover: 0.4, size: [0.002, 0.008] } },
    falls: [
      { fall: "leaves", of: ["maple"], deep: 1.6, rot: [0.2, 0.9], spots: [0.2, 0.9], tones: ["#8a5a35", "#7a4a2c", "#9a6a3a"] }, twigs(5),
      { fall: "leaves", of: ["maple", "maple", "norMaple"], deep: 1.7, rot: [0, 0.12], spots: [0, 0.55], limp: [0.1, 0.5] },
    ],
  },
  birchGold: {
    id: "birchGold", name: "Birch and aspen gold", size: 1.1,
    bed: { ...LOAM, broad: 0.02, fine: 0.008, crumbs: { cover: 0.5, size: [0.002, 0.007] } },
    falls: [
      { fall: "leaves", of: ["birch"], deep: 1.8, rot: [0.3, 1], spots: [0.2, 0.9] }, twigs(14, { thick: [0.001, 0.004] }),
      { fall: "leaves", of: ["birch", "birch", "aspen"], deep: 1.3, rot: [0, 0.15], spots: [0, 0.5] },
    ],
  },
  mixedWood: {
    id: "mixedWood", name: "Mixed wood, October", size: 1.5,
    bed: { ...LOAM, broad: 0.026, fine: 0.01, crumbs: { cover: 0.4, size: [0.002, 0.009] } },
    falls: [
      { fall: "leaves", of: ["oak", "beech", "hazel"], deep: 2.2, rot: [0.2, 1], spots: [0.2, 0.9] }, twigs(8, { thick: [0.002, 0.01], long: [0.07, 0.38] }),
      { fall: "leaves", of: ["oak", "beech", "birch", "norMaple", "sycMaple", "hazel", "lime"], deep: 1.3, rot: [0, 0.2], spots: [0, 0.6] },
      { fall: "bits", of: "nuts", many: 9, long: [0.016, 0.032], high: 0.85, as: "fruit" },
    ],
  },
  leafMould: {
    id: "leafMould", name: "Leaf mould in spring", size: 1.2, wet: 0.45,
    bed: { as: "soil", tone: "#2e241b", tone2: "#3f3124", broad: 0.024, fine: 0.012, crumbs: { cover: 0.8, size: [0.002, 0.011] } },
    falls: [
      { fall: "leaves", of: ["oak", "beech", "hazel"], deep: 1.5, rot: [0.55, 1], spots: [0.4, 1], torn: 0.6, limp: [0.6, 1] }, twigs(12),
      { fall: "leaves", of: ["oak", "beech"], deep: 0.35, rot: [0.2, 0.7], spots: [0.2, 0.9], limp: [0.4, 0.8] },
      { fall: "moss", of: "feather", deep: 0.7, patch: { cells: 3, share: 0.22, sharp: 0.7 } },
    ],
  },
  // (What has lain a winter is no longer rust: rain takes the red out of a needle, and light bleaches it grey.
  // `rustyNeedles` in under.ts gives the orange both floors had before.)
  pineFloor: {
    id: "pineFloor", name: "Under Scots pines", size: 1.2,
    bed: { as: "soil", tone: "#392d22", tone2: "#493a2c", broad: 0.02, fine: 0.008, crumbs: { cover: 0.4, size: [0.002, 0.007] } },
    falls: [
      { fall: "needles", deep: 2.6, long: [0.045, 0.07], wide: 0.0015, bunch: 2, tones: ["#6b513b", "#7c6047", "#573f2d", "#8f7355"] },
      { fall: "bits", of: "bark", pick: [0, 1, 2], many: 26, long: [0.012, 0.04], high: 0.12, as: "wood", tint: "#b4b4ac" }, twigs(9),
      { fall: "moss", of: "feather", deep: 0.9, patch: { cells: 3, share: 0.1, sharp: 0.55 }, tones: MOSS },
      { fall: "bits", of: "cones", pick: [0, 1, 7], many: 6.5, long: [0.04, 0.058], high: 0.9, sink: [0.1, 0.25], as: "fruit", relief: 1.4, tint: CONE },
      { fall: "needles", deep: 0.5, long: [0.045, 0.07], wide: 0.0015, bunch: 2, tones: ["#8a6d51", "#a08667", "#71563f"] },
    ],
  },
  spruceFloor: {
    id: "spruceFloor", name: "Under spruces", size: 1.2,
    bed: { as: "soil", tone: "#30271f", tone2: "#403429", broad: 0.024, fine: 0.01, crumbs: { cover: 0.5, size: [0.002, 0.007] } },
    falls: [
      { fall: "needles", deep: 1.7, long: [0.012, 0.022], wide: 0.0013, bunch: 1, tones: ["#5b4331", "#6a4f3a", "#483325", "#786049"], drift: 0.4 },
      { fall: "bits", of: "bark", pick: [3, 7, 0], many: 90, long: [0.005, 0.016], high: 0.12, as: "wood", tint: "#b4b4ac" }, twigs(34, { thick: [0.001, 0.005], long: [0.03, 0.2] }),
      { fall: "needles", deep: 0.6, long: [0.012, 0.022], wide: 0.0013, bunch: 1, tones: ["#6e543e", "#836850", "#978065"], patch: { cells: 4, share: 0.5, sharp: 0.2 } },
      { fall: "leaves", of: ["birch", "beech"], deep: 0.03, rot: [0.1, 0.7], spots: [0.1, 0.9], limp: [0.4, 0.8] },
      { fall: "moss", of: "feather", deep: 1.3, patch: { cells: 3, share: 0.42, sharp: 0.55 }, tones: MOSS, drift: 0.35 },
      { fall: "bits", of: "cones", pick: [2, 8], many: 3.6, long: [0.09, 0.13], high: 0.9, sink: [0.1, 0.25], as: "fruit", relief: 1.3, tint: CONE },
      { fall: "needles", deep: 0.18, long: [0.012, 0.022], wide: 0.0013, bunch: 1, tones: ["#7d6249", "#9b8266"] },
    ],
  },
  larchGold: {
    id: "larchGold", name: "Larch needles, November", size: 1,
    bed: { ...LOAM, broad: 0.02, fine: 0.008, crumbs: { cover: 0.5, size: [0.002, 0.007] } },
    falls: [
      { fall: "needles", deep: 1.6, long: [0.02, 0.034], wide: 0.0011, bunch: 1, tones: ["#7a5a34", "#8a6536", "#66492c", "#96713d"], drift: 0.35 }, twigs(24, { thick: [0.0012, 0.005] }),
      { fall: "moss", of: "feather", deep: 1, patch: { cells: 3, share: 0.12, sharp: 0.7 } },
      { fall: "needles", deep: 0.9, long: [0.02, 0.034], wide: 0.0011, bunch: 1, tones: ["#b08a4e", "#c29a57", "#9d763f", "#a89a52"], patch: { cells: 4, share: 0.62, sharp: 0.15 }, drift: 0.3 },
      { fall: "leaves", of: ["birch", "alder"], deep: 0.05, rot: [0, 0.5], spots: [0.1, 0.8] },
      { fall: "bits", of: "cones", pick: [3], many: 9, long: [0.026, 0.036], high: 0.95, sink: [0.1, 0.25], as: "fruit", relief: 1.3 },
    ],
  },
  chestnutFloor: {
    id: "chestnutFloor", name: "Under sweet chestnuts", size: 1.5,
    bed: { ...LOAM, broad: 0.026, fine: 0.009, crumbs: { cover: 0.4, size: [0.002, 0.009] } },
    falls: [
      { fall: "leaves", of: ["sweetChestnut"], deep: 2.4, rot: [0.1, 1], spots: [0.1, 0.9] }, twigs(7),
      { fall: "leaves", of: ["sweetChestnut"], deep: 0.8, rot: [0, 0.2], spots: [0, 0.5] },
      { fall: "bits", of: "nuts", pick: [7], many: 5, long: [0.05, 0.075], high: 0.85, sink: [0, 0.1], as: "fruit", relief: 1.5 }, { fall: "bits", of: "nuts", pick: [6], many: 8, long: [0.024, 0.032], high: 0.8, as: "fruit" },
    ],
  },
  stonePineShade: {
    id: "stonePineShade", name: "Stone pines by the sea", size: 1.4,
    bed: { as: "sand", tone: "#b59a72", tone2: "#c4aa82", broad: 0.026, fine: 0.006, ripples: { apart: 0.16, high: 0.003, turn: 0.8, even: 0.2 } },
    falls: [
      { fall: "needles", deep: 0.9, long: [0.09, 0.15], wide: 0.0017, bunch: 2, tones: ["#8a5a35", "#a1703f", "#744a2b", "#b98a55"], patch: { cells: 3, share: 0.72, sharp: 0.1 }, drift: 0.3 },
      { fall: "bits", of: "bark", pick: [0, 1, 2], many: 30, long: [0.015, 0.05], high: 0.13, as: "wood" }, twigs(6),
      { fall: "bits", of: "cones", pick: [0, 6], many: 3.5, long: [0.08, 0.115], high: 0.85, sink: [0.1, 0.25], as: "fruit", relief: 1.4 }, { fall: "bits", of: "nuts", pick: [1], many: 6, long: [0.012, 0.018], high: 0.9, as: "fruit", tint: "#8a7a6a" },
    ],
  },
  featherMoss: {
    id: "featherMoss", name: "Feather moss", size: 0.9,
    bed: { as: "soil", tone: "#2c2a17", tone2: "#3a321d", broad: 0.035, fine: 0.014 },
    falls: [{ fall: "moss", of: "feather", deep: 5 }, { fall: "needles", deep: 0.05, long: [0.012, 0.022], wide: 0.0013, bunch: 1, tones: ["#8f6038", "#a57548"] }, { fall: "leaves", of: ["birch"], deep: 0.05, rot: [0, 0.3] }],
  },
  starMoss: {
    id: "starMoss", name: "Star moss", size: 0.8,
    bed: { as: "soil", tone: "#2f2a19", tone2: "#3a3320", broad: 0.035, fine: 0.014 },
    falls: [{ fall: "moss", of: "star", deep: 5, long: [0.03, 0.05] }, { fall: "moss", of: "star", deep: 3, long: [0.024, 0.04] }],
  },
  rainforest: {
    id: "rainforest", name: "Rainforest floor", size: 2, wet: 0.5,
    bed: { as: "soil", tone: "#4a2f1e", tone2: "#5b3b26", broad: 0.03, fine: 0.012, crumbs: { cover: 0.5, size: [0.003, 0.012] } },
    falls: [
      { fall: "roots", many: 3, thick: [0.018, 0.045], tones: ["#5a4636", "#6b5644"], sink: [0.35, 0.65] },
      { fall: "leaves", of: ["tropic"], deep: 2, rot: [0.6, 1], spots: [0.4, 1], limp: [0.5, 0.95] },
      { fall: "moss", of: "feather", deep: 0.8, patch: { cells: 3, share: 0.12, sharp: 0.7 } }, twigs(7, { long: [0.1, 0.5], thick: [0.003, 0.012] }),
      { fall: "leaves", of: ["tropic"], deep: 0.7, rot: [0.35, 0.85], spots: [0.2, 1], limp: [0.2, 0.7] }, { fall: "leaves", of: ["tropic"], deep: 0.1, rot: [0, 0.3], spots: [0, 0.6] },
    ],
  },
  gumFloor: {
    id: "gumFloor", name: "Under gum trees", size: 1.5,
    bed: { as: "soil", tone: "#7a4f33", tone2: "#8d6243", broad: 0.02, fine: 0.007, crumbs: { cover: 0.4, size: [0.002, 0.01] } },
    falls: [
      { fall: "leaves", of: ["eucalyptus"], deep: 1.1, rot: [0.1, 0.7], spots: [0, 0.6], limp: [0.4, 0.85], drift: 0.25 },
      { fall: "bits", of: "bark", pick: [3, 5, 6], many: 14, long: [0.03, 0.09], high: 0.14, as: "wood" }, twigs(16, { long: [0.06, 0.4] }),
      { fall: "leaves", of: ["eucalyptus"], deep: 0.45, rot: [0, 0.15], spots: [0, 0.5], limp: [0.25, 0.7] },
      { fall: "leaves", of: ["eucalyptus"], deep: 0.06, green: 0.06, tones: ["#6f7050", "#7d7c5c"], rot: [0, 0.05], spots: [0, 0.3], limp: [0.2, 0.5] },
    ],
  },
  barkMulch: {
    id: "barkMulch", name: "Bark mulch", size: 1,
    bed: { as: "soil", tone: "#4a3325", tone2: "#5a4130", broad: 0.02, fine: 0.01 },
    falls: [
      { fall: "blades", deep: 1.6, long: [0.008, 0.04], wide: [0.0012, 0.005], tones: ["#5f412c", "#70503a", "#4a3325", "#86654a"], limp: [0.5, 0.9] },
      { fall: "bits", of: "bark", pick: [3, 7, 7, 5, 6, 0], many: 2600, long: [0.007, 0.026], high: 0.16, sink: [0.05, 0.25], as: "wood", tint: "#a08a78" },
      { fall: "bits", of: "bark", pick: [3, 7, 0, 1, 2, 5, 6, 8], many: 640, long: [0.022, 0.07], high: 0.13, sink: [0.1, 0.3], as: "wood", tint: "#bca794" },
      { fall: "blades", deep: 0.12, long: [0.01, 0.05], wide: [0.001, 0.003], tones: ["#86654a", "#a08362"], limp: [0.3, 0.7] },
    ],
  },
  // --- earth ---
  woodPath: {
    id: "woodPath", name: "Trodden path through a wood", size: 1.6,
    bed: { as: "soil", tone: "#6b553f", tone2: "#7f6850", broad: 0.03, fine: 0.012, crumbs: { cover: 0.6, size: [0.002, 0.012] } },
    falls: [
      { fall: "stones", cover: 0.07, size: [0.006, 0.06], power: 2.4, round: 0.45, middle: [0.6, 0.95], least: [0.4, 0.7], tones: ["#6d6459", "#7c7266", "#584f46"], rock: "granite", own: 0.5, sink: [0.5, 0.85], dust: 0.9, dustTone: "#7a644c" },
      { fall: "roots", many: 2.4, thick: [0.022, 0.055], tones: ["#6b5a49", "#7a6856"], sink: [0.3, 0.55] },
      { fall: "fill", share: 0.5, tone: "#745e47", tone2: "#86705a", uneven: 0.006 }, { fall: "press", flat: 0.7 },
      { fall: "leaves", of: ["beech", "oak"], deep: 0.16, rot: [0.1, 0.7], spots: [0, 0.8] }, twigs(5, { long: [0.04, 0.16] }),
    ],
  },
  crumbSoil: {
    id: "crumbSoil", name: "Dug garden soil", size: 1,
    bed: { as: "soil", tone: "#4f3d2d", tone2: "#64503d", broad: 0.03, fine: 0.018, crumbs: { cover: 1.8, size: [0.002, 0.026], round: 0.7 } },
    falls: [{ fall: "stones", cover: 0.02, size: [0.006, 0.022], round: 0.6, middle: [0.6, 0.95], least: [0.45, 0.75], tones: ["#8d8478", "#a09687"], dust: 0.6, dustTone: "#574434" }, { fall: "blades", deep: 0.03, long: [0.03, 0.09], wide: [0.0008, 0.0016], tones: ["#a58a5c", "#8b7048"] }],
  },
  crackedMud: {
    id: "crackedMud", name: "Dried lake bed", size: 1.6,
    bed: { as: "soil", tone: "#a38a6b", tone2: "#b39b7c", broad: 0.012, fine: 0.004, rough: 0.92, cracks: { plate: 0.17, gap: 0.012, deep: 0.03, curl: 0.009 } },
    falls: [{ fall: "stones", cover: 0.01, size: [0.003, 0.012], round: 0.5, middle: [0.6, 0.95], least: [0.45, 0.75], tones: ["#9d8468", "#b49c7e"] }],
  },
  puddles: {
    id: "puddles", name: "Mud after rain", size: 1.8, wet: 0.6, water: 0.3, waterTone: "#3d3020",
    bed: { as: "soil", tone: "#64503c", tone2: "#756049", broad: 0.085, fine: 0.014, rough: 0.8, crumbs: { cover: 0.5, size: [0.003, 0.014] } },
    falls: [{ fall: "stones", cover: 0.05, size: [0.006, 0.035], round: 0.6, middle: [0.6, 0.95], least: [0.4, 0.7], tones: ["#7f766b", "#968c7f"], rock: "granite", sink: [0.3, 0.7], dust: 0.6 }, { fall: "press", flat: 0.45 }, { fall: "leaves", of: ["oak", "birch"], deep: 0.09, rot: [0.1, 0.6], limp: [0.8, 1] }],
  },
  strawField: {
    id: "strawField", name: "Straw after harvest", size: 1.2,
    bed: { as: "soil", tone: "#6a543d", tone2: "#7a6349", broad: 0.02, fine: 0.012, crumbs: { cover: 1, size: [0.002, 0.018] } },
    falls: [{ fall: "blades", deep: 1.5, long: [0.08, 0.32], wide: [0.0022, 0.005], tones: ["#c9ab6a", "#b8965a", "#d8bf85", "#a08350"], combed: 0.55, limp: [0.1, 0.4] }],
  },
  meadowThatch: {
    id: "meadowThatch", name: "Under a meadow's grass", size: 1,
    bed: { as: "soil", tone: "#3d3424", tone2: "#4c412d", broad: 0.024, fine: 0.012, crumbs: { cover: 0.5, size: [0.002, 0.01] } },
    falls: [
      { fall: "blades", deep: 1.9, long: [0.05, 0.18], wide: [0.0014, 0.0034], tones: ["#9c8856", "#87734a", "#b39e6c", "#6f5f3e"], limp: [0.4, 0.9], drift: 0.35 }, { fall: "moss", of: "feather", deep: 0.8, patch: { cells: 3, share: 0.25, sharp: 0.4 } },
      { fall: "bits", of: "rosettes", pick: [0, 1, 2, 3, 4, 6, 8], many: 22, long: [0.05, 0.12], high: 0.12, sink: [0.1, 0.4], as: "grass" },
      { fall: "blades", deep: 0.55, long: [0.04, 0.14], wide: [0.0016, 0.0032], tones: ["#55702f", "#668038", "#465f28"], tips: ["#8a964e"], limp: [0.1, 0.6], patch: { cells: 4, share: 0.7, sharp: 0.1 } },
      { fall: "blades", deep: 0.12, long: [0.06, 0.2], wide: [0.0012, 0.0026], tones: ["#c2ad79", "#a8935f"], limp: [0.1, 0.5] },
    ],
  },
  autumnLawn: {
    id: "autumnLawn", name: "Lawn in October", size: 1.1,
    bed: { as: "soil", tone: "#3d3420", tone2: "#4a4027", broad: 0.02, fine: 0.01 },
    falls: [
      { fall: "blades", deep: 3.4, long: [0.03, 0.075], wide: [0.0018, 0.0032], tones: ["#445a28", "#52682f", "#384c20", "#66763a"], tips: ["#5f7636", "#7a8648"], limp: [0.15, 0.6] },
      { fall: "moss", of: "star", deep: 0.9, long: [0.02, 0.034], patch: { cells: 3, share: 0.16, sharp: 0.3 } },
      { fall: "blades", deep: 0.5, long: [0.03, 0.07], wide: [0.001, 0.002], tones: ["#9a8a55", "#ab9b66", "#857746"], limp: [0.5, 0.9] },
      { fall: "bits", of: "rosettes", pick: [3, 4, 4, 0, 2], many: 16, long: [0.045, 0.1], high: 0.1, sink: [0.2, 0.5], as: "grass", patch: { cells: 3, share: 0.5, sharp: 0.2 } },
      { fall: "blades", deep: 0.9, long: [0.03, 0.07], wide: [0.0018, 0.003], tones: ["#526b2e", "#5f7736", "#465e27"], tips: ["#6d823f"], limp: [0.1, 0.5], patch: { cells: 5, share: 0.7, sharp: 0.1 }, drift: 0.35 },
      { fall: "leaves", of: ["norMaple", "birch", "lime"], deep: 0.22, rot: [0, 0.2], spots: [0, 0.5], limp: [0.05, 0.4] },
    ],
  },
  // --- laid by hand ---
  cobbles: {
    id: "cobbles", name: "Old cobbled street", size: 1.8,
    bed: { as: "soil", tone: "#5a4d3e", tone2: "#6b5d4c", broad: 0.014, fine: 0.005, paved: { laid: "rows", long: 0.125, wide: 0.1, joint: 0.013, deep: 0.03, round: 0.55, uneven: 0.75, tones: ["#7d7a75", "#8d8982", "#6c6966", "#8f8272", "#77797a"], rock: "granite", own: 0.7, flecks: 0.4, rough: 0.6, grime: 0.25 } },
    falls: [
      { fall: "stones", cover: 0.02, size: [0.002, 0.008], round: 0.4, middle: [0.6, 0.95], least: [0.45, 0.75], tones: ["#8d8478", "#6d6459"], on: ["soil"] },
      { fall: "moss", of: "star", deep: 0.55, long: [0.012, 0.024], on: ["soil"], patch: { cells: 3, share: 0.5, sharp: 0.3 } },
      { fall: "leaves", of: ["lime", "birch"], deep: 0.05, rot: [0, 0.5], spots: [0.1, 0.8] },
    ],
  },
  graniteSetts: {
    id: "graniteSetts", name: "Granite setts after rain", size: 1.6, wet: 0.55,
    bed: { as: "sand", tone: "#7c7060", tone2: "#8a7e6d", broad: 0.008, fine: 0.004, paved: { laid: "rows", long: 0.19, wide: 0.105, joint: 0.009, deep: 0.017, round: 0.16, uneven: 0.4, tones: ["#8b8a88", "#9c9a96", "#7b7a79", "#a08f84"], rock: "granite", own: 0.9, flecks: 0.6, rough: 0.55, grime: 0.12 } },
    falls: [{ fall: "bits", of: "nuts", pick: [8], many: 7, long: [0.03, 0.045], high: 0.14, as: "leaf" }, { fall: "leaves", of: ["norMaple", "lime"], deep: 0.045, rot: [0, 0.3], limp: [0.7, 1] }],
  },
  brickPath: {
    id: "brickPath", name: "Brick path, herringbone", size: 1.76,
    bed: { as: "soil", tone: "#5d5141", tone2: "#6f6250", broad: 0.012, fine: 0.004, paved: { laid: "herringbone", long: 0.212, wide: 0.102, joint: 0.008, deep: 0.013, round: 0.08, uneven: 0.45, tones: ["#96513a", "#a86047", "#84452f", "#8f5a45", "#b07556"], rock: "sandstone", own: 0.5, flecks: 0.3, rough: 0.82, grime: 0.35, dirt: "#5a4a3a" } },
    falls: [{ fall: "moss", of: "star", deep: 0.6, long: [0.008, 0.018], on: ["soil"], patch: { cells: 3, share: 0.6, sharp: 0.3 } }, { fall: "leaves", of: ["birch"], deep: 0.04, rot: [0, 0.5] }],
  },
  flagstones: {
    id: "flagstones", name: "Mossy flagstones", size: 2,
    bed: { as: "soil", tone: "#42382b", tone2: "#54483a", broad: 0.016, fine: 0.007, crumbs: { cover: 0.2, size: [0.002, 0.006] }, paved: { laid: "fitted", long: 0.42, wide: 0.42, joint: 0.032, deep: 0.03, round: 0.09, uneven: 0.6, tones: ["#7e8078", "#8f8f86", "#6f7270", "#8b8272"], rock: "slate_schist", own: 0.85, flecks: 0.2, rough: 0.74, grime: 0.35 } },
    falls: [
      { fall: "moss", of: "feather", deep: 1.6, long: [0.018, 0.034], on: ["soil", "moss"] }, { fall: "moss", of: "star", deep: 0.05, long: [0.012, 0.026], patch: { cells: 4, share: 0.25, sharp: 0.6 } },
      { fall: "bits", of: "rosettes", pick: [3, 8, 1], many: 5, long: [0.05, 0.1], high: 0.14, sink: [0.2, 0.5], as: "grass", on: ["moss", "soil"] }, { fall: "leaves", of: ["beech", "hazel"], deep: 0.05, rot: [0.1, 0.7] },
    ],
  },
  // --- burnt, dried, salted ---
  saltPan: {
    id: "saltPan", name: "Salt pan", size: 2.4,
    bed: { as: "sand", tone: "#b7a68c", tone2: "#c6b79f", broad: 0.01, fine: 0.004, rough: 0.8, cracks: { plate: 0.42, gap: 0.005, deep: 0.004, curl: 0.016 }, bloom: { share: 0.86, tone: "#ece8df" } },
    falls: [],
  },
  burntGround: {
    id: "burntGround", name: "After the fire", size: 1.4,
    bed: { as: "soil", tone: "#2a2522", tone2: "#3b332d", broad: 0.026, fine: 0.012, crumbs: { cover: 0.7, size: [0.002, 0.012] }, bloom: { share: 0.34, tone: "#a19a92" } },
    falls: [
      twigs(46, { tones: ["#1d1a19", "#282423", "#34302e"], long: [0.02, 0.24], thick: [0.002, 0.013], bark: 1 }),
      { fall: "bits", of: "bark", pick: [3, 7, 5], many: 110, long: [0.01, 0.05], high: 0.2, as: "wood", tint: "#3a3432" },
      { fall: "stones", cover: 0.03, size: [0.008, 0.05], round: 0.3, middle: [0.6, 0.95], least: [0.3, 0.5], tones: ["#48423c", "#585048"], rock: "granite", sink: [0.35, 0.65], dust: 0.9, dustTone: "#2f2926" },
      { fall: "bits", of: "rosettes", pick: [7, 7, 7, 1, 2], many: 9, long: [0.05, 0.13], high: 0.3, sink: [0.1, 0.3], as: "grass", patch: { cells: 3, share: 0.4, sharp: 0.3 } },
    ],
  },
  redDesert: {
    id: "redDesert", name: "Red desert sand", size: 1.8,
    bed: { as: "sand", tone: "#a4532e", tone2: "#b4633a", broad: 0.024, fine: 0.003, rough: 0.96, ripples: { apart: 0.075, high: 0.0055, turn: 0.5, even: 0.45 } },
    falls: [
      { fall: "stones", cover: 0.035, size: [0.003, 0.035], power: 2.6, round: 0.45, middle: [0.6, 0.95], least: [0.35, 0.7], tones: ["#6d3a28", "#80472f", "#4f2f26"], rock: "sandstone", own: 0.6, sink: [0.2, 0.6], dust: 0.5, dustTone: "#a4532e", patch: { cells: 3, share: 0.5, sharp: 0.2 } },
      { fall: "blades", deep: 0.03, long: [0.06, 0.22], wide: [0.0012, 0.0022], tones: ["#b59a62", "#a08550"], limp: [0, 0.2], patch: { cells: 3, share: 0.2, sharp: 0.6 } }, twigs(3, { long: [0.05, 0.3] }),
    ],
  },
  // --- stone ---
  gravel: {
    id: "gravel", name: "Crushed granite", size: 0.8,
    bed: { as: "soil", tone: "#6f675d", tone2: "#7f776c", broad: 0.01, fine: 0.005 },
    falls: [{ fall: "stones", cover: 0.96, size: [0.008, 0.028], power: 1.4, round: 0.12, middle: [0.6, 0.95], least: [0.45, 0.75], tones: ["#8f8b85", "#a19d97", "#7a7671", "#96897c", "#b0aca6"], rock: "granite", flecks: 0.6, sink: [0, 0.1], dust: 0.15, jagged: 0.03 }],
  },
  riverBed: {
    id: "riverBed", name: "River stones", size: 1.4,
    bed: { as: "sand", tone: "#8a7b66", tone2: "#9a8b76", broad: 0.02, fine: 0.008 },
    falls: [
      { fall: "stones", cover: 0.86, size: [0.018, 0.13], power: 2.4, round: 0.94, middle: [0.62, 0.95], least: [0.35, 0.6], tones: ["#8a8781", "#a49e94", "#6f6d6a", "#9a8a78", "#7f8a88", "#b5aea2", "#7d6a5c"], rock: "granite", own: 0.45, flecks: 0.35, bands: 0.35, rough: 0.55, sink: [0.1, 0.3], dust: 0.25, dustTone: "#8a7b66" },
      { fall: "fill", share: 0.12, tone: "#8d7e69", tone2: "#9f907b", uneven: 0.004, as: "sand" },
    ],
  },
  shingle: {
    id: "shingle", name: "Flint shingle", size: 1,
    bed: { as: "sand", tone: "#8f7d63", broad: 0.02, fine: 0.006 },
    falls: [{ fall: "stones", cover: 0.97, size: [0.012, 0.05], power: 1.5, round: 0.9, middle: [0.62, 0.95], least: [0.35, 0.62], tones: ["#9a7c58", "#b59a75", "#7d6c5c", "#a8977f", "#6a625c", "#c4b193", "#8f6a4c", "#8b857c"], rock: "granite", own: 0.5, flecks: 0.35, bands: 0.35, rough: 0.5, sink: [0, 0.12], dust: 0 }],
  },
  scree: {
    id: "scree", name: "Mountain scree", size: 2,
    bed: { as: "soil", tone: "#5f5a53", tone2: "#6c665e", broad: 0.04, fine: 0.015 },
    falls: [
      { fall: "stones", cover: 0.9, size: [0.012, 0.05], power: 1.6, round: 0, middle: [0.5, 0.9], least: [0.25, 0.5], tones: SCREE, rock: "slate_schist", own: 0.8, rough: 0.88, sink: [0, 0.15], dust: 0.25, jagged: 0.025 },
      { fall: "stones", cover: 0.72, size: [0.03, 0.2], power: 1.8, round: 0, middle: [0.5, 0.9], least: [0.22, 0.45], tones: SCREE, rock: "slate_schist", own: 0.8, bands: 0.2, rough: 0.85, sink: [0.1, 0.35], dust: 0.1, jagged: 0.025, as: "stone" },
    ],
  },
  slateChips: {
    id: "slateChips", name: "Slate shards", size: 1.2,
    bed: { as: "soil", tone: "#4a4a4c", tone2: "#55555a", broad: 0.02, fine: 0.008 },
    falls: [{ fall: "stones", cover: 0.97, size: [0.02, 0.12], power: 1.7, round: 0, middle: [0.4, 0.85], least: [0.08, 0.2], bedded: 0.95, tones: ["#5c6068", "#6d7178", "#4c5058", "#6a6470", "#5b655f"], rock: "slate_schist", own: 0.5, rough: 0.62, sink: [0, 0.15], dust: 0.1 }],
  },
  lavaGravel: {
    id: "lavaGravel", name: "Black lava cinders", size: 1,
    bed: { as: "soil", tone: "#3a3432", tone2: "#4a3d37", broad: 0.02, fine: 0.008 },
    falls: [
      { fall: "stones", cover: 0.95, size: [0.004, 0.014], power: 1.4, round: 0.25, middle: [0.65, 0.98], least: [0.5, 0.8], tones: CINDER, flecks: 0.5, rough: 0.95, sink: [0, 0.2], dust: 0 },
      { fall: "stones", cover: 0.6, size: [0.01, 0.055], power: 2.2, round: 0.25, middle: [0.65, 0.98], least: [0.5, 0.8], tones: CINDER, rock: "basalt", own: 0.7, flecks: 0.5, pits: 0.55, rough: 0.95, sink: [0.1, 0.35], dust: 0, jagged: 0.09, as: "stone" },
    ],
  },
  desertPavement: {
    id: "desertPavement", name: "Desert pavement", size: 1.4,
    bed: { as: "sand", tone: "#b58b62", tone2: "#c49c72", broad: 0.02, fine: 0.006, rough: 0.95 },
    falls: [
      { fall: "stones", cover: 0.5, size: [0.006, 0.07], power: 2.4, round: 0.35, middle: [0.6, 0.95], least: [0.35, 0.65], tones: ["#7d5a44", "#94704f", "#66493a", "#a98a68"], rock: "sandstone", own: 0.7, rough: 0.7, sink: [0.15, 0.5], dust: 0.5, dustTone: "#b58b62" },
      { fall: "fill", share: 0.32, tone: "#b98f66", tone2: "#c8a077", uneven: 0.004, as: "sand" },
    ],
  },
  // --- sand and sea ---
  duneSand: {
    id: "duneSand", name: "Wind-rippled sand", size: 1.6,
    bed: { as: "sand", tone: "#c9a877", tone2: "#d6b888", broad: 0.02, fine: 0.002, rough: 0.96, ripples: { apart: 0.09, high: 0.008, turn: 0.25, even: 0.6 } },
    falls: [],
  },
  strandLine: {
    id: "strandLine", name: "Where the tide turned", size: 1.6, wet: 0.2,
    bed: { as: "sand", tone: "#ab9470", tone2: "#bda683", broad: 0.02, fine: 0.004, rough: 0.9, ripples: { apart: 0.12, high: 0.005, turn: 1.4, even: 0.3 } },
    falls: [
      { fall: "stones", cover: 0.04, size: [0.004, 0.03], round: 0.95, middle: [0.6, 0.95], least: [0.4, 0.65], tones: ["#8a8781", "#a49e94", "#6f6d6a", "#b0906c"], sink: [0.2, 0.5], dust: 0.4, dustTone: "#ab9470" },
      { fall: "bits", of: "shells", many: 42, long: [0.012, 0.05], high: 0.35, sink: [0.1, 0.45], as: "shell" },
      { fall: "bits", of: "shells", many: 160, long: [0.004, 0.012], high: 0.3, sink: [0.1, 0.4], as: "shell" },
      { fall: "bits", of: "seaweed", pick: [0, 1, 3, 4, 5, 6], many: 60, long: [0.06, 0.2], high: 0.1, sink: [0, 0.2], as: "grass", tint: "#b8b0a0", patch: { cells: 2, share: 0.3, sharp: 0.7 } },
    ],
  },
  blackBeach: {
    id: "blackBeach", name: "Black sand, white shells", size: 1.4, wet: 0.35,
    bed: { as: "sand", tone: "#343336", tone2: "#403e40", broad: 0.016, fine: 0.004, rough: 0.85, ripples: { apart: 0.14, high: 0.004, turn: 1.1, even: 0.2 } },
    falls: [
      { fall: "stones", cover: 0.12, size: [0.005, 0.06], power: 2.4, round: 0.96, middle: [0.6, 0.95], least: [0.35, 0.6], tones: ["#3a3a3d", "#47474a", "#2c2c2f", "#5c5a58"], rock: "basalt", own: 0.4, bands: 0.2, rough: 0.5, sink: [0.15, 0.45], dust: 0.2, dustTone: "#343336", patch: { cells: 2, share: 0.55, sharp: 0.2 } },
      { fall: "bits", of: "shells", pick: [1, 2, 4, 5, 7, 8], many: 26, long: [0.014, 0.05], high: 0.35, sink: [0.1, 0.4], as: "shell" }, { fall: "bits", of: "shells", pick: [1, 5, 7, 8], many: 220, long: [0.003, 0.009], high: 0.3, sink: [0.1, 0.4], as: "shell" },
      { fall: "bits", of: "seaweed", pick: [5, 0], many: 3, long: [0.06, 0.14], high: 0.1, sink: [0, 0.2], as: "grass" },
    ],
  },
  shellBeach: {
    id: "shellBeach", name: "Shell bank", size: 0.8,
    bed: { as: "sand", tone: "#c2ad8c", tone2: "#d2bf9f", broad: 0.02, fine: 0.006 },
    falls: [
      { fall: "bits", of: "shells", many: 5200, long: [0.004, 0.013], high: 0.3, sink: [0, 0.2], as: "shell", tint: "#e0d4c4" }, { fall: "stones", cover: 0.05, size: [0.004, 0.016], round: 0.95, middle: [0.6, 0.95], least: [0.4, 0.65], tones: ["#8a8781", "#b0906c", "#6f6d6a"] },
      { fall: "bits", of: "shells", many: 900, long: [0.012, 0.03], high: 0.32, sink: [0, 0.2], as: "shell" }, { fall: "bits", of: "shells", many: 170, long: [0.025, 0.055], high: 0.36, sink: [0, 0.2], as: "shell" },
    ],
  },
  // --- wet ---
  bog: {
    id: "bog", name: "Bog moss", size: 1, wet: 0.35, water: 0.14, waterTone: "#2a2013",
    bed: { as: "soil", tone: "#2f2618", tone2: "#3c3120", broad: 0.06, fine: 0.02 },
    falls: [
      { fall: "moss", of: "star", deep: 4, long: [0.02, 0.036], tones: ["#7f8a3c", "#94974a", "#6b7a35", "#a39a55"], drift: 0.3 }, { fall: "moss", of: "star", deep: 1.6, long: [0.018, 0.032], tones: ["#8f3f35", "#a5563f", "#7a3230", "#9a7a48"], patch: { cells: 3, share: 0.42, sharp: 0.2 }, drift: 0.3 },
      { fall: "blades", deep: 0.1, long: [0.05, 0.16], wide: [0.0009, 0.0018], tones: ["#a08b55", "#8c7a48"], limp: [0.1, 0.5] }, { fall: "leaves", of: ["birch"], deep: 0.03, rot: [0.1, 0.7] },
    ],
  },
  reedEdge: {
    id: "reedEdge", name: "Fallen reeds at the water", size: 1.6, wet: 0.5, water: 0.26, waterTone: "#33301f",
    bed: { as: "soil", tone: "#4c4030", tone2: "#5b4e3c", broad: 0.07, fine: 0.012, rough: 0.8 },
    falls: [{ fall: "blades", deep: 0.75, long: [0.15, 0.6], wide: [0.004, 0.011], tones: ["#a8925c", "#917c4c", "#bda873", "#786742"], combed: 0.6, limp: [0.3, 0.8], patch: { cells: 2, share: 0.75, sharp: 0.2 } }, { fall: "blades", deep: 0.12, long: [0.06, 0.2], wide: [0.002, 0.004], tones: ["#55703a", "#688244"], limp: [0.1, 0.5] }],
  },
  // --- cold ---
  frostyLeaves: {
    id: "frostyLeaves", name: "Hard frost on leaves", size: 1.2, frost: 0.62,
    bed: { ...LOAM, broad: 0.024, fine: 0.009, crumbs: { cover: 0.4, size: [0.002, 0.009] } },
    falls: [{ fall: "leaves", of: ["oak", "beech", "norMaple"], deep: 2.6, rot: [0.1, 0.8], spots: [0.1, 0.9] }, { fall: "blades", deep: 0.1, long: [0.03, 0.1], wide: [0.0016, 0.003], tones: ["#546b34", "#68803e"], limp: [0, 0.3] }, twigs(8)],
  },
  firstSnow: {
    id: "firstSnow", name: "First snow on oak leaves", size: 1.4, snow: 0.3,
    bed: { ...LOAM, broad: 0.026, fine: 0.009, crumbs: { cover: 0.4, size: [0.002, 0.009] } },
    falls: [{ fall: "leaves", of: ["oak", "beech"], deep: 2.8, rot: [0.1, 0.9], spots: [0.1, 0.9] }, twigs(9, { thick: [0.002, 0.01], long: [0.07, 0.4] })],
  },
  snowyScree: {
    id: "snowyScree", name: "Snow in the scree", size: 2, snow: 0.7, wet: 0.6,
    bed: { as: "soil", tone: "#5f5a53", tone2: "#6c665e", broad: 0.04, fine: 0.015 },
    falls: [
      { fall: "stones", cover: 0.6, size: [0.02, 0.05], power: 1.6, round: 0, middle: [0.5, 0.9], least: [0.25, 0.5], tones: SCREE, rock: "slate_schist", own: 0.8, rough: 0.88, sink: [0, 0.15], dust: 0.25, jagged: 0.025 },
      { fall: "stones", cover: 0.6, size: [0.035, 0.24], power: 1.8, round: 0, middle: [0.5, 0.9], least: [0.22, 0.45], tones: SCREE, rock: "slate_schist", own: 0.8, bands: 0.2, rough: 0.85, sink: [0.15, 0.4], dust: 0.1, jagged: 0.025, as: "stone" },
    ],
  },
} as const satisfies Record<string, GroundRecipe>;
export type GroundRecipeId = keyof typeof GROUND_RECIPES;
