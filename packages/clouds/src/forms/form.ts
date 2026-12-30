/** What the march needs of a kind of cloud: its body, its walk along the ray, how fast the air takes it, and the thin cloud over it. */
export interface CloudForm {
  /** Has also `cloudExact(pos, high)`, the cloud at its finest however far off, and `cloudMaybe(pos, high)`, false where there is surely none. */
  body: string;
  /** Whether the veil has a sheet of cloud halfway up: then `midSeen` is how much of it is seen, and `midFar` how far off. */
  sheets?: boolean;
  top: string; haze: string; walk: string; veil: string;
  /** The height of their base, where it is a number of the frame: else CLOUD_BOT. */
  base?: string;
  /** From where to where, as a ray's rise, they fade over the horizon: 0.012 to 0.068. */
  fades?: readonly [string, string];
  /** Whether storms can stand over the others: then `stormSpan` says where on a ray. */
  spans?: boolean;
  /** For a kind that shuts the light out: how far the air under it lies in its shade, 0 to 1. Then `airUnder` says what that looks like. */
  grey?: string;
  /** Whether rain can fall from it: then `rainOf` says what of a ray's way is behind it. */
  rains?: boolean;
  /** What stands at binding 4, a volume: the towers' plumes if it is not said. */
  volume?: string;
}

/**
 * What a cloud takes of the light, the same for the eye, for the sun's way in and for the shadow on the land.
 * A metre of whole cloud takes SIGMA of a ray. But most of what a droplet takes it throws on, nearly the same way: of the sun's light
 * only the share ASIDE is lost to a point inside, and only SHADE to the land below, where what went round about comes in as well.
 * SOFT_RIM: for both the cloud's edge is drawn out over so many metres, for they look at it in long strides.
 */
export const CLOUD_LIGHT_WGSL = /* wgsl */ `const SIGMA: f32 = 0.085;
const ASIDE: f32 = 0.61;
const SHADE: f32 = 0.42;
const SOFT_RIM: f32 = 60.0;`;

/** How far a cloud leans before the wind for each metre up: more by the minute, and never over 0.3 m. (Without an end to it a sky some hours old is all slices.) */
export const DOMES_LEAN = 0.00005, TOWERS_LEAN = 0.24 / 3600, MOST_LEAN = 0.3;
export const leanOf = (rate: number, blown: number): number => Math.min(rate * Math.max(blown, 0), MOST_LEAN);
