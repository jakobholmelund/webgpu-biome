// What the air is like, and the sun in it: the numbers the scattered light is worked out from.

import { clamp01 } from "../num.ts";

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
  /** The light is the moon's (legacy night air, not for use with `night`). */
  isNight: boolean;
  /** Meteorological visibility in metres (Koschmieder: -ln(0.02) / extinction). Omitted: the air's own clarity. */
  visibility?: number;
}
export type Air = SkyAir;

/** Blue air after rain, the sun 40 degrees up. */
export const CLEAR_DAY: Readonly<SkyAir> = Object.freeze<SkyAir>({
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
});

/** Named airs by hour (never night: hours after sunset keep the day/evening air and let the sun go down). */
export const AIRS = Object.freeze({
  day: CLEAR_DAY,
  dawn: Object.freeze<SkyAir>({
    sunElevationDeg: 10,
    sunAzimuthDeg: 192,
    sunColor: [1.36, 0.84, 0.68],
    sunIlluminance: 34,
    horizonTint: [1.28, 0.68, 0.54],
    groundAlbedo: [0.28, 0.2, 0.22],
    rayleighScale: 1.38,
    mieScale: 0.72,
    ozoneScale: 2.35,
    multiScatterFactor: 0.92,
    ambientLift: 1.24,
    isNight: false,
  }),
  evening: Object.freeze<SkyAir>({
    sunElevationDeg: 5,
    sunAzimuthDeg: 235,
    sunColor: [1.42, 0.42, 0.18],
    sunIlluminance: 48,
    horizonTint: [1.34, 0.26, 0.19],
    groundAlbedo: [0.32, 0.14, 0.12],
    rayleighScale: 1.38,
    mieScale: 0.86,
    ozoneScale: 2.6,
    multiScatterFactor: 0.98,
    ambientLift: 1.04,
    isNight: false,
  }),
});

/** Base green extinction at sea level (per km) of an air before any extra visibility haze. */
export function airBaseExtinction(air: SkyAir): number {
  return 13.558e-3 * air.rayleighScale + (3.996e-3 + 4.40e-3) * air.mieScale;
}

/** Extra haze extinction per km over `air`'s own for a given meteorological visibility (metres). */
export function extraHazePerKm(air: SkyAir, visibilityM: number): number {
  if (!(visibilityM > 0) || !Number.isFinite(visibilityM)) return 0;
  return Math.max(0, 3.912 / (visibilityM * 0.001) - airBaseExtinction(air));
}

/** Every number of `a` moved `t` (0 to 1) of the way to `b`'s. Visibility mixes as 1 / visibility. What is no number is the nearer one's. */
export function mixSkyAir<T extends SkyAir>(a: T, b: T, t: number): T {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const between = (p: unknown, q: unknown): unknown =>
    typeof p === "number" ? p + ((q as number) - p) * t : Array.isArray(p) ? p.map((v, i) => between(v, (q as number[])[i])) : t < 0.5 ? p : q;
  const out = Object.fromEntries(
    Object.entries(a)
      .filter(([k]) => k !== "visibility")
      .map(([k, v]) => [k, between(v, b[k as keyof T])]),
  ) as Record<string, unknown>;
  if (a.visibility !== undefined || b.visibility !== undefined) {
    const va = a.visibility ?? 3912 / Math.max(airBaseExtinction(a), 1e-4);
    const vb = b.visibility ?? 3912 / Math.max(airBaseExtinction(b), 1e-4);
    out.visibility = 1 / (1 / va + (1 / vb - 1 / va) * t);
  }
  return out as unknown as T;
}
export const mixAir = mixSkyAir;

const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Smooth air for a sun direction or elevation (degrees): `AIRS.day` from 35 deg up, easing toward `AIRS.evening` at low sun.
 * Stops at `AIRS.evening` so dusk and night keep one physical atmosphere instead of darkening twice.
 */
export function airAt(sun: readonly [number, number, number] | { readonly y: number } | number): SkyAir {
  const deg = typeof sun === "number"
    ? sun
    : (Math.asin(Math.max(-1, Math.min(1, Array.isArray(sun) ? sun[1] : (sun as { y: number }).y))) * 180) / Math.PI;
  if (deg >= 35) return AIRS.day;
  if (deg <= 2) return AIRS.evening;
  if (deg < 12) return mixSkyAir(AIRS.evening, AIRS.dawn, smooth(2, 12, deg));
  return mixSkyAir(AIRS.dawn, AIRS.day, smooth(12, 35, deg));
}

/** What of the air the baked light depends on: another string, another bake. */
export const airKey = (a: SkyAir) => {
  const base = [a.rayleighScale, a.mieScale, a.ozoneScale, a.sunIlluminance, a.multiScatterFactor, ...a.groundAlbedo, ...a.horizonTint, ...a.sunColor]
    .map((v) => v.toFixed(2))
    .join() + a.isNight;
  return a.visibility !== undefined ? `${base}:${(1000 / Math.max(a.visibility, 1)).toFixed(4)}` : base;
};
