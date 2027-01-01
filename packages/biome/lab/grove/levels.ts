// The four levels of the picture. The place is the same at each: every tree, stone and path. What changes is how finely
// it is drawn, and how often what hardly changes is drawn again.

export const LEVEL_NAMES = ["low", "medium", "high", "ultra"] as const;
export type LevelName = (typeof LEVEL_NAMES)[number];

export interface Level {
  /** Frames a second it is made to hold. */
  rate: 30 | 60;
  /** Dots of the finished picture to one of the page's, at most (a fine screen has two). */
  sharp: number;
  /**
   * How wide and high the drawn picture is as a share of the finished one, the least and the most: the rest is rebuilt out
   * of the frames before (rebuild.ts). Detail is chosen for the most of it, so that none comes and goes with the share.
   */
  share: readonly [number, number];
  /** webgpu-trees' `detail`, by the dots of the drawn picture. */
  trees: { nearPx: number; farPx: number; impostorPx: number; twigReach: number; farMode: "leaves" | "hybrid" };
  flora: { rangeScale: number; densityScale: number; minScreenPx: number; lodDistance: number };
  /** `amount`: of the plants; `reach`: how far its fine leaves go; `tufts`: of the coarse ones past them; `shadows`: whether they shade each other; `farStreaks`: persistent tile-cached far meadow streaks. */
  grass: { amount: number; reach: number; tufts: number; shadows: boolean; horizon: boolean; farStreaks: boolean };
  /** Loose leaves, twigs and cones on the ground. */
  litter: boolean;
  /** The sun's picture of what stands round the walker and the light laid out from it (dots a side), every how many frames; a tree taller than `near` dots is whole in it, one under `card` a card. */
  shade: { side: number; ground: number; every: number; near: number; card: number };
  /** The pond's picture: its size beside the drawn one's, every how many frames, and its trees as above, by its own dots. */
  mirror: { size: number; every: number; near: number; card: number };
  /** The clouds: their picture's size beside the drawn one's, and steps along a ray through them. */
  sky: { size: number; steps: number };
  /** Steps along a sunbeam, and places looked at for how shut in a dot is. */
  beams: number;
  corners: number;
}

export const LEVELS: Readonly<Record<LevelName, Level>> = {
  ultra: {
    rate: 60, sharp: 2, share: [0.67, 1],
    trees: { nearPx: 260, farPx: 70, impostorPx: 32, twigReach: 0.7, farMode: "leaves" }, flora: { rangeScale: 1, densityScale: 1, minScreenPx: 0.75, lodDistance: 22 }, grass: { amount: 1, reach: 1, tufts: 1, shadows: true, horizon: true, farStreaks: true }, litter: true,
    shade: { side: 2048, ground: 1536, every: 2, near: 460, card: 32 }, mirror: { size: 0.5, every: 2, near: 450, card: 60 }, sky: { size: 1, steps: 64 }, beams: 28, corners: 12,
  },
  high: {
    rate: 60, sharp: 1.5, share: [0.5, 0.67],
    trees: { nearPx: 520, farPx: 100, impostorPx: 32, twigReach: 0.7, farMode: "leaves" }, flora: { rangeScale: 1, densityScale: 1, minScreenPx: 0.75, lodDistance: 22 }, grass: { amount: 1, reach: 1, tufts: 1, shadows: true, horizon: true, farStreaks: true }, litter: true,
    shade: { side: 2048, ground: 1536, every: 2, near: 460, card: 32 }, mirror: { size: 0.5, every: 2, near: 450, card: 60 }, sky: { size: 1, steps: 64 }, beams: 20, corners: 8,
  },
  medium: {
    rate: 60, sharp: 1, share: [0.5, 0.67],
    trees: { nearPx: 1100, farPx: 110, impostorPx: 36, twigReach: 0.45, farMode: "hybrid" }, flora: { rangeScale: 0.8, densityScale: 1, minScreenPx: 1.2, lodDistance: 14 }, grass: { amount: 0.75, reach: 0.75, tufts: 0.5, shadows: false, horizon: true, farStreaks: false }, litter: true,
    shade: { side: 1536, ground: 1024, every: 3, near: 700, card: 120 }, mirror: { size: 0.5, every: 3, near: 1e4, card: 200 }, sky: { size: 0.75, steps: 64 }, beams: 14, corners: 6,
  },
  low: {
    rate: 30, sharp: 1, share: [0.4, 0.6],
    trees: { nearPx: 9000, farPx: 130, impostorPx: 60, twigReach: 0.25, farMode: "hybrid" }, flora: { rangeScale: 0.65, densityScale: 1, minScreenPx: 1.4, lodDistance: 8 }, grass: { amount: 0.55, reach: 0.5, tufts: 0.4, shadows: false, horizon: false, farStreaks: false }, litter: false,
    shade: { side: 1024, ground: 768, every: 3, near: 1e4, card: 260 }, mirror: { size: 0.4, every: 3, near: 1e4, card: 1e4 }, sky: { size: 0.6, steps: 64 }, beams: 10, corners: 4,
  },
};
