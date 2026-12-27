// The leaves that fall: how long each kind is, and what colours it turns. The pictures are the trees' own
// (`webgpu-trees`), so the floor of a wood is made of the leaves of the trees that stand in it.

import type { Span } from "./recipe.ts";

export interface FallenLeaf {
  /** Its length with its stalk (m). */
  long: Span;
  /** What it turns, the commonest first. */
  tones: readonly string[];
  /** How it dries: how far its sides roll up. */
  curl: Span;
  /** Its pictures are of leaves that lie dead already: they keep their own colours. */
  fallen?: boolean;
  /** How many pairs of side veins it has, if they stand in pairs: a dry leaf is folded along them. */
  veins?: number;
  /** The leaf whose pictures it has, if not its own. */
  as?: string;
  /** Its dead leaves in the sheet of them (`GROUND_BITS.dead`), if it is among them. */
  dead?: readonly number[];
  /** There is no picture of it but those. */
  onlyDead?: boolean;
}

export const FALLEN_LEAVES = {
  hazel: { long: [0.07, 0.12], tones: ["#a98a48", "#b99a56", "#8a6d3c"], curl: [0.05, 0.4], veins: 7, dead: [10], onlyDead: true },
  beech: { long: [0.06, 0.1], tones: ["#8f5f38", "#a27247", "#74502f", "#b08a5c", "#6d5842"], curl: [0.05, 0.4], veins: 7, dead: [4, 5, 6, 7] },
  oak: { long: [0.08, 0.13], tones: ["#806340", "#93734a", "#694e33", "#a3875d", "#6f5f4b"], curl: [0.05, 0.45], veins: 6, dead: [0, 1, 2, 3] },
  redOak: { long: [0.13, 0.2], tones: ["#8f4a2a", "#a65f35", "#7a3d25", "#b07a4a"], curl: [0.05, 0.4], veins: 6 },
  maple: { long: [0.09, 0.14], tones: ["#cf5a22", "#dd8428", "#b93a1f", "#e2a83a"], curl: [0, 0.35] },
  norMaple: { long: [0.1, 0.16], tones: ["#d8a92f", "#e2bd4b", "#c8892a", "#ad6c2f"], curl: [0, 0.35], dead: [11] },
  sycMaple: { long: [0.1, 0.17], tones: ["#9a7a3c", "#b0923f", "#7e6035", "#8f8a45"], curl: [0.05, 0.45] },
  bigleafMaple: { long: [0.18, 0.3], tones: ["#cf9f3a", "#b98436", "#94632f", "#d9b85c"], curl: [0, 0.35] },
  birch: { long: [0.035, 0.06], tones: ["#d6a83d", "#c79434", "#a97a32", "#dfbd60"], curl: [0, 0.3], veins: 6, dead: [8, 9] },
  aspen: { long: [0.04, 0.065], tones: ["#e0b43a", "#d3a033", "#b78234", "#e6c565"], curl: [0, 0.3] },
  lime: { long: [0.06, 0.1], tones: ["#cda644", "#b98f3d", "#98743a", "#d7bb67"], curl: [0, 0.35], veins: 7 },
  hornbeam: { long: [0.06, 0.1], tones: ["#b78a40", "#a07438", "#8a6133", "#caa35a"], curl: [0, 0.35], veins: 11 },
  alder: { long: [0.05, 0.09], tones: ["#6d6236", "#7b6a3a", "#5a4b2e", "#8b7a48"], curl: [0.05, 0.4], veins: 7 },
  redAlder: { long: [0.08, 0.13], tones: ["#7a6a3c", "#88723f", "#655234", "#96824f"], curl: [0.05, 0.4], veins: 11 },
  blackPoplar: { long: [0.06, 0.1], tones: ["#c79d3c", "#a97f38", "#8a6534", "#d5b45c"], curl: [0, 0.35] },
  deltoid: { long: [0.05, 0.08], tones: ["#cfa53f", "#b18839", "#8f6a35", "#dab963"], curl: [0, 0.35] },
  whiteWillow: { long: [0.06, 0.1], tones: ["#c2ab57", "#a89350", "#8c7a49", "#cfc07d"], curl: [0, 0.4], veins: 14 },
  crackWillow: { long: [0.09, 0.14], tones: ["#bca350", "#a28a47", "#857043", "#cbb873"], curl: [0, 0.4], veins: 16 },
  willow: { long: [0.08, 0.13], tones: ["#c4a84c", "#ab9047", "#8b7541", "#d2bf73"], curl: [0, 0.4], veins: 16 },
  greyWillow: { long: [0.03, 0.075], tones: ["#7a6640", "#695536", "#8c7d55", "#54432c"], curl: [0, 0.45], veins: 9, as: "elliptic" },
  londonPlane: { long: [0.13, 0.21], tones: ["#a87c43", "#bb9355", "#8d6638", "#c7a56b"], curl: [0.05, 0.45] },
  sycamore: { long: [0.14, 0.23], tones: ["#a97e47", "#bb9458", "#8f6a3d", "#c8a871"], curl: [0.05, 0.45] },
  sweetgum: { long: [0.09, 0.14], tones: ["#a5321f", "#c25a26", "#7d2a33", "#d98f33"], curl: [0, 0.35] },
  sweetChestnut: { long: [0.14, 0.23], tones: ["#b98a45", "#c99d55", "#94683a", "#a87a40"], curl: [0.05, 0.4], veins: 15 },
  magnolia: { long: [0.13, 0.2], tones: ["#8f6039", "#a3764a", "#774c30", "#b48d63"], curl: [0.05, 0.4], veins: 9 },
  holmOak: { long: [0.04, 0.07], tones: ["#8d7450", "#a08a66", "#75603f", "#b09c78"], curl: [-0.3, 0.3], veins: 8 },
  liveOak: { long: [0.035, 0.065], tones: ["#8c7044", "#a08657", "#745a38", "#b09a6d"], curl: [-0.35, 0.3], veins: 7 },
  madrone: { long: [0.08, 0.13], tones: ["#b5612f", "#c98243", "#94502d", "#a98452"], curl: [0, 0.4], veins: 12 },
  poplar: { long: [0.06, 0.1], tones: ["#cda23c", "#b28737", "#8d6834", "#dab75c"], curl: [0, 0.35], veins: 6 },
  ash: { long: [0.13, 0.26], tones: ["#a99a4e", "#8f8145", "#75663a", "#bdae66"], curl: [0, 0.4] },
  rowan: { long: [0.1, 0.17], tones: ["#b4552c", "#c87433", "#8f4a2c", "#cf9a48"], curl: [0, 0.4], as: "ash" },
  hawthorn: { long: [0.03, 0.055], tones: ["#a8843f", "#8f6c36", "#75522f", "#a3573a"], curl: [0, 0.4] },
  blackthorn: { long: [0.025, 0.045], tones: ["#a99044", "#8d7639", "#705a32"], curl: [0, 0.4], veins: 6 },
  elder: { long: [0.05, 0.09], tones: ["#a59a58", "#8b7d48", "#6d5f3a"], curl: [0, 0.45], veins: 7, as: "elliptic" },
  elliptic: { long: [0.04, 0.07], tones: ["#9a8248", "#80693c", "#665232"], curl: [0, 0.4], veins: 7 },
  seaBuckthorn: { long: [0.03, 0.06], tones: ["#a3a083", "#8c876a", "#75694c"], curl: [0, 0.5], as: "whiteWillow" },
  redCedarSpray: { long: [0.06, 0.16], tones: ["#8f5a32", "#a56f40", "#744626"], curl: [-0.1, 0.2] },
  cypress: { long: [0.05, 0.14], tones: ["#85552f", "#9a683c", "#6b4326"], curl: [-0.1, 0.2] },
  leylandSpray: { long: [0.05, 0.14], tones: ["#8a5b34", "#a07043", "#704828"], curl: [-0.1, 0.2] },
  /** Large leathery leaves of a rainforest, as they lie on its floor. */
  tropic: { long: [0.13, 0.26], tones: ["#7a4a2a", "#5f3a22", "#94602f"], curl: [0.05, 0.45], fallen: true },
  eucalyptus: { long: [0.11, 0.18], tones: ["#8f5c3d", "#7a5038", "#9c7350", "#7b7156", "#86463a"], curl: [-0.15, 0.3] },
} as const satisfies Record<string, FallenLeaf>;
export type FallenLeafName = keyof typeof FALLEN_LEAVES;
