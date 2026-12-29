// What each bark's two pictures come to on a tree some way off, where a dot holds three centimetres of it or so.
//
// The near wood wears the photograph and is lit by its relief dot by dot (engine.ts `shadeScannedWood`). The wood past it
// has neither, and has to come to the same colour and the same light. Two things of the pictures say what that is:
//
// - Their colour as the graphics card gives it there. It averages a picture's numbers before they are turned to light, and
//   a bark of pale plates and black cracks comes out darker so than its mean light (`BarkSet.meanLinear`): a black
//   alder's or a Monterey pine's by a quarter, a birch's or a beech's not at all.
// - How high its lit parts stand between its cracks (0 to 1), by which the relief keeps the sky from it: a birch's smooth
//   skin hardly at all, a spruce's scales by a third.
//
// Read from the pictures averaged over 32 texels each way: [red, green, blue (linear), height], the height being the one
// that dims the sky as much as all its dots do together, each by its brightness. A set made anew has its row read anew.

import { type BarkSet, barkSet } from "./scans.ts";

/** A bark's colour some way off (linear), and the height its lit parts stand at (0..1). */
export type BarkFar = readonly [r: number, g: number, b: number, height: number];

export const BARK_FAR: Readonly<Record<string, BarkFar>> = {
  eucalyptus: [0.324, 0.293, 0.249, 0.75],
  eucalyptusUpper: [0.423, 0.372, 0.299, 0.75],
  plane: [0.616, 0.603, 0.420, 0.57],
  beech: [0.248, 0.247, 0.236, 0.54],
  birch: [0.657, 0.646, 0.608, 0.89],
  oak: [0.191, 0.184, 0.161, 0.80],
  ridged: [0.239, 0.185, 0.142, 0.51],
  pine: [0.135, 0.085, 0.049, 0.55],
  pineFlakes: [0.455, 0.120, 0.041, 0.61],
  spruce: [0.293, 0.267, 0.237, 0.51],
  douglas: [0.200, 0.136, 0.081, 0.55],
  fibrous: [0.097, 0.044, 0.020, 0.59],
  palmRings: [0.339, 0.283, 0.225, 0.52],
  palmLattice: [0.118, 0.077, 0.050, 0.64],
  palmPineapple: [0.224, 0.136, 0.083, 0.61],
  stonePine: [0.303, 0.160, 0.110, 0.74],
  alder: [0.061, 0.052, 0.044, 0.55],
  liveOak: [0.250, 0.234, 0.194, 0.64],
  birchFoot: [0.092, 0.082, 0.072, 0.60],
  willow: [0.142, 0.110, 0.085, 0.67],
  poplar: [0.073, 0.061, 0.053, 0.63],
  torreyPine: [0.154, 0.088, 0.066, 0.65],
  redOak: [0.152, 0.134, 0.119, 0.67],
  maple: [0.161, 0.136, 0.116, 0.68],
  montereyPine: [0.045, 0.029, 0.023, 0.56],
  aleppoPine: [0.098, 0.064, 0.053, 0.64],
  corsicanPine: [0.118, 0.108, 0.113, 0.69],
  whitePine: [0.094, 0.083, 0.079, 0.69],
  sitkaSpruce: [0.220, 0.184, 0.172, 0.66],
  whiteSpruce: [0.323, 0.281, 0.258, 0.66],
  cypress: [0.228, 0.174, 0.134, 0.66],
  ash: [0.272, 0.238, 0.196, 0.67],
  sycMaple: [0.301, 0.221, 0.162, 0.68],
  whiteWillow: [0.163, 0.125, 0.092, 0.66],
  larch: [0.178, 0.109, 0.087, 0.65],
  lime: [0.172, 0.135, 0.099, 0.64],
  hemlock: [0.087, 0.037, 0.023, 0.59],
  redAlder: [0.500, 0.482, 0.449, 0.58],
  norMaple: [0.181, 0.155, 0.128, 0.63],
  magnolia: [0.279, 0.248, 0.214, 0.59],
  sweetgum: [0.151, 0.117, 0.094, 0.66],
  hornbeam: [0.211, 0.201, 0.179, 0.55],
  aspen: [0.368, 0.341, 0.243, 0.77],
  leylandCypress: [0.229, 0.142, 0.098, 0.67],
  rowan: [0.244, 0.222, 0.196, 0.65],
  sweetChestnut: [0.194, 0.146, 0.095, 0.71],
  blackPoplar: [0.091, 0.081, 0.061, 0.63],
  holmOak: [0.097, 0.080, 0.062, 0.55],
  hawthorn: [0.168, 0.123, 0.080, 0.61],
  platanusFoot: [0.227, 0.160, 0.110, 0.69],
  subalpineFir: [0.367, 0.346, 0.325, 0.68],
  redCedar: [0.306, 0.156, 0.096, 0.68],
  queenPalm: [0.399, 0.389, 0.382, 0.70],
  filiferaPalm: [0.229, 0.163, 0.123, 0.66],
  elder: [0.300, 0.247, 0.167, 0.65],
  gorse: [0.228, 0.184, 0.097, 0.60],
  madrone: [0.436, 0.191, 0.077, 0.69],
  madroneFoot: [0.140, 0.104, 0.086, 0.67],
  bigleafMaple: [0.194, 0.162, 0.128, 0.69],
};

const luminance = (c: readonly number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** What `barkFarRow` packs a share between, for the shader that unpacks it: from, and how much to its 63rd step. */
export const BARK_FAR_SHARE = [0.5, 0.55] as const;

/** A bark set some way off. (One with no row here, its mean light, dimmed as most barks are.) */
export const barkFar = (set: BarkSet): BarkFar => BARK_FAR[set.id] ?? [...set.meanLinear, 0.65];
/** ... and how much of its mean light is left of it: what is laid over the photograph dot by dot is dimmed with it. */
export const barkFarShare = (set: BarkSet): number => luminance(barkFar(set)) / luminance(set.meanLinear);

/**
 * A species' two barks some way off in three numbers a shader reads at once: the lower's colour and the upper's, each packed
 * as an upper bark's own is (scans.ts `upperColorCode`), and of both the height and the share of their mean light, 6 bits each.
 */
export function barkFarRow(lower: string, upper: string): [number, number, number] {
  const sets = [barkSet(lower), barkSet(upper)];
  const step = (x: number, most: number) => Math.min(most, Math.max(0, Math.round(x * most)));
  const colour = (set?: BarkSet) => (set ? barkFar(set).slice(0, 3).reduce((code, c) => code * 256 + step(c ** (1 / 2.2), 255), 0) + 1 : 0);
  const light = (set?: BarkSet) => (set ? step(barkFar(set)[3], 63) * 64 + step((barkFarShare(set) - BARK_FAR_SHARE[0]) / BARK_FAR_SHARE[1], 63) : 0);
  return [colour(sets[0]), colour(sets[1]), light(sets[0]) * 4096 + light(sets[1])];
}
