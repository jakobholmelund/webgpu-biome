// What the air is like, and the sun in it: the numbers the scattered light is worked out from.

/**
 * The air over a place and the light in it. `CLEAR_DAY` is one to start from: `{ ...CLEAR_DAY, mieScale: 2 }` is the same day with twice
 * the haze.
 */
export interface SkyAir {
  /** Where the sun stands when a frame does not say: degrees over the horizon, and round from +z towards +x. */
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  /** The sun's own colour (linear, about 1), and its strength at the top of the air. */
  sunColor: readonly [number, number, number];
  sunIlluminance: number;
  /** The glow along the horizon under a low sun. */
  horizonTint: readonly [number, number, number];
  /** The land's colour, which lights the air from below. */
  groundAlbedo: readonly [number, number, number];
  /** How much there is of the air's gases (blue), its dust and damp (white) and its ozone (deep blue at dusk). At 1 it is Earth's as measured. */
  rayleighScale: number;
  mieScale: number;
  ozoneScale: number;
  /** How much of the light scattered more than once counts, 1 for all of it. */
  multiScatterFactor: number;
  /** How much of the sky's light the clouds' shaded sides take. */
  ambientLift: number;
  /** The light is the moon's. */
  isNight: boolean;
}

/** Blue air after rain, the sun 40 degrees up. */
export const CLEAR_DAY: Readonly<SkyAir> = {
  sunElevationDeg: 40,
  sunAzimuthDeg: 195,
  sunColor: [1.32, 1.22, 1.06],
  sunIlluminance: 31,
  horizonTint: [0.42, 0.68, 0.98],
  groundAlbedo: [0.22, 0.24, 0.24],
  rayleighScale: 1.46,
  mieScale: 0.34,
  ozoneScale: 1.55,
  multiScatterFactor: 0.85,
  ambientLift: 1.16,
  isNight: false,
};

/** Every number of `a` moved `t` (0 to 1) of the way to `b`'s. What is no number is the nearer one's. */
export function mixSkyAir<T extends SkyAir>(a: T, b: T, t: number): T {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const between = (p: unknown, q: unknown): unknown =>
    typeof p === "number" ? p + ((q as number) - p) * t : Array.isArray(p) ? p.map((v, i) => between(v, (q as number[])[i])) : t < 0.5 ? p : q;
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, between(v, b[k as keyof T])])) as unknown as T;
}

/** What of the air the baked light depends on: another string, another bake. */
export const airKey = (a: SkyAir) =>
  [a.rayleighScale, a.mieScale, a.ozoneScale, a.sunIlluminance, a.multiScatterFactor, ...a.groundAlbedo, ...a.horizonTint, ...a.sunColor].map((v) => v.toFixed(2)).join() + a.isNight;
