// The light that a scene under the sky stands in: the sun's or the moon's, what the air leaves of it, and how far an eye has opened to it.

import { CLEAR_DAY, type SkyAir } from "./air/air.ts";
import { clamp01 } from "./num.ts";
import { wayOf } from "./says.ts";

type Rgb = [number, number, number];
type Way = readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number };
const RAD = Math.PI / 180, GROUND_KM = 6371, TOP_KM = 6471;
/** The sun's radius as seen from here, radians. */
const SUN_WIDE = 0.004675;

/** The clear sky's light on level ground, lux, by the sun's height in degrees. From paths of light followed through this air. */
export const SKY_LUX: readonly (readonly [number, number])[] = [
  [-18, 0.0001], [-15, 0.0009], [-12, 0.0083], [-10, 0.058], [-8, 0.506], [-6, 5.29], [-5, 16.2], [-4, 45.7], [-3, 116], [-2, 258], [-1, 501],
  [0, 856], [1, 1300], [3, 2300], [5, 3280], [8, 4520], [10, 5200], [20, 7430], [40, 9740],
];
/** What the air's own glow and the stars give when nothing else does, lux; and how bright that sky is for a sun of 1 (over each steradian). */
export const NIGHT_LUX = 0.0006, NIGHT_GLOW = 1.3e-9;

const luminance = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** From 0 at `a` to 1 at `b`, or the other way where `a` is the greater. */
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** The clear sky's light under a sun so high (degrees), lux. */
export function skyLux(up: number): number {
  const at = SKY_LUX.findIndex(([d]) => d >= up);
  if (at === 0) return SKY_LUX[0][1];
  if (at < 0) return SKY_LUX[SKY_LUX.length - 1][1];
  const [d0, a] = SKY_LUX[at - 1], [d1, b] = SKY_LUX[at];
  return a * (b / a) ** ((up - d0) / (d1 - d0));
}

/** The moon's light beside the sun's, both over the air, by the angle between sun and eye at the moon: 0 at the full moon (Krisciunas and Schaefer, 1991). */
export const moonBeside = (angle: number) => 10 ** (-0.4 * (-12.73 + 0.026 * Math.abs(angle) + 4e-9 * angle ** 4 + 26.74));

/** How much brighter an eye that is used to `lux` sees than one at noon: 1 by day, ever more in the dark, and never so much that a dimmer sky looks brighter. */
export function eyeFor(lux: number): number {
  const s = Math.log(lux);
  return Math.exp(0.2 * Math.log(1 + (2000 / lux) ** 4) * (1 - smooth(Math.log(3000), Math.log(5000), s)));
}

/** What a way of so many km through the air takes, starting `r` km from the Earth's middle and going up by `mu` (0 to 1): gases, dust and ozone, summed up. */
function met(r: number, mu: number, long: number): Rgb {
  const sum: Rgb = [0, 0, 0], N = 40;
  for (let i = 0; i < N; i++) {
    const s = (i + 0.5) / N, t = long * s * s, step = (2 * long * s) / N, h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - GROUND_KM;
    sum[0] += step * Math.exp(-h / 8); sum[1] += step * Math.exp(-h / 1.2); sum[2] += step * Math.max(0, 1 - Math.abs(h - 25) / 15);
  }
  return sum;
}
/**
 * What the air leaves of a light from outside, for red, green and blue, `height` metres over the sea; `up` is the sine of the light's height.
 * Numbers of the air as in air/luts.ts. Where the Earth stands in the way it is 0, softly, as the sun's disc goes under.
 */
export function airLeaves(air: SkyAir, height: number, up: number): Rgb {
  const r = GROUND_KM + Math.min(TOP_KM - GROUND_KM, Math.max(0, height || 0) / 1000), s = GROUND_KM / r, edge = -Math.sqrt(Math.max(0, 1 - s * s));
  const seen = smooth(-s * SUN_WIDE, s * SUN_WIDE, up - edge);
  if (seen === 0) return [0, 0, 0];
  const mu = Math.max(up, edge), low = r * Math.sqrt(Math.max(0, 1 - mu * mu)), out = Math.sqrt(TOP_KM * TOP_KM - low * low);
  // (A way that dips first is two ways up, from where it is lowest.)
  const a = mu < 0 ? met(low, 0, -r * mu) : [0, 0, 0], b = mu < 0 ? met(low, 0, out) : met(r, mu, out - r * mu);
  const gas = (a[0] + b[0]) * air.rayleighScale, dust = (a[1] + b[1]) * air.mieScale * (3.996e-3 + 4.4e-3), ozone = (a[2] + b[2]) * air.ozoneScale;
  return [
    seen * Math.exp(-gas * 5.802e-3 - dust - ozone * 0.65e-3),
    seen * Math.exp(-gas * 13.558e-3 - dust - ozone * 1.881e-3),
    seen * Math.exp(-gas * 33.1e-3 - dust - ozone * 0.085e-3),
  ];
}

export interface LightFrame {
  /** Toward the sun: `skyOf(…).sun`, or any direction. Under the horizon too. */
  sun: Way;
  /** `skyOf(…).moon`, or where a moon is to stand. Left out, there is none. */
  moon?: { toward: Way; distance?: number };
  /** Default `CLEAR_DAY`. */
  air?: SkyAir;
  /** The eye's height over the sea, metres. Default 0. */
  height?: number;
  /** False for an app with an eye of its own: `eye` is then 1, and the night is not blue. */
  eye?: boolean;
}
export interface SkyLight {
  /** Toward the light that throws the shadows, 1 long: the sun, or under -5 degrees of sun the moon. */
  toward: Rgb;
  /** Its colour where the eye stands, the greatest of the three 1; black where there is none. */
  colour: Rgb;
  /** How much of it the air lets down to there, for a sun of 1 over the air. Without clouds, and without the eye. */
  strength: number;
  /** How much brighter the eye sees all of the picture now: exactly 1 with the sun over 10 degrees. For a light: `intensity = 3 * strength * eye`. */
  eye: number;
  /** The same light over the air, beside the sun's: (1, 1, 1) by day. What lights the clouds. */
  over: Rgb;
  /** Whether it is the moon: 0 or 1. */
  moon: number;
  /** What sun and moon each give over the air at any time, beside the sun by day, with the night's blue in it: for the sky's tables, which take both. */
  sunOver: Rgb;
  moonOver: Rgb;
  /** The open sky's light on level ground, lux: what the eye goes by. */
  lux: number;
}

/**
 * The light of an hour, as plain numbers: for a scene's own sun, for grass and fog, and for the sky itself. The same places give the same light.
 * Ask with the sun that the sky was given: with another, light and eye part.
 */
export function lightOf({ sun, moon, air = CLEAR_DAY, height = 0, eye: opens = true }: LightFrame): SkyLight {
  const toSun = wayOf(sun, "sun"), toMoon = moon ? wayOf(moon.toward, "moon.toward") : null;
  const degrees = (way: Rgb) => Math.asin(Math.min(1, Math.max(-1, way[1]))) / RAD, up = degrees(toSun);
  // (The sun is so far off that the angle at the moon is what the two are apart, taken from half a turn.)
  const apart = toMoon ? Math.acos(Math.min(1, Math.max(-1, toSun[0] * toMoon[0] + toSun[1] * toMoon[1] + toSun[2] * toMoon[2]))) / RAD : 0;
  const far = moon?.distance && moon.distance > 0 ? (384400 / moon.distance) ** 2 : 1, full = toMoon ? moonBeside(180 - apart) * far : 0;
  const lux = skyLux(up) + (toMoon ? skyLux(degrees(toMoon)) * full : 0) + NIGHT_LUX;
  // (In the dark an eye sees blue. The three together stay as bright.)
  const blue = opens ? smooth(Math.log(2), Math.log(0.02), Math.log(lux)) : 0, tint: Rgb = [1 - 0.17 * blue, 1 + 0.01 * blue, 1 + 0.4 * blue];
  const times = (k: number): Rgb => [tint[0] * k, tint[1] * k, tint[2] * k];
  // At -5 no cloud has sun any more, and the moon comes in slowly from there: nobody sees one light become the other.
  const byMoon = toMoon !== null && up < -5, over = times(byMoon ? full * smooth(-5, -7, up) : smooth(-5, -4.5, up)), toward = byMoon ? toMoon : toSun;
  const left = airLeaves(air, height, toward[1]), white = luminance(air.sunColor) || 1;
  const here = left.map((v, i) => (v * over[i] * air.sunColor[i]) / white), strength = Math.max(...here);
  return {
    toward, colour: strength > 0 ? [here[0] / strength, here[1] / strength, here[2] / strength] : [0, 0, 0], strength,
    eye: opens ? eyeFor(lux) : 1, over, moon: byMoon ? 1 : 0, sunOver: times(1), moonOver: times(full), lux,
  };
}
