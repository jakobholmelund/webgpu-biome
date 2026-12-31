// Where the sun, the moon and the stars stand at a moment and a place. Sums from the Astronomical Almanac and from Meeus, Astronomical
// Algorithms (1998). Beside JPL Horizons from 1901 to 2099: a hundredth of a degree off at most for the sun, 0.36 for the moon.

import { says } from "./says.ts";

type Way = [number, number, number];
const RAD = Math.PI / 180, DAY_MS = 86400000;
const EARTH_KM = 6378.14, SUN_KM = 149597871, MONTH = 29.530589;
const sin = (deg: number) => Math.sin(deg * RAD), cos = (deg: number) => Math.cos(deg * RAD);
const round = (deg: number) => ((deg % 360) + 360) % 360;

/** A moment and a place. */
export interface SkyMoment {
  /** A Date, or milliseconds since 1970 (UTC): a moment, whatever the clock on the wall says there. */
  date: Date | number;
  /** Degrees north, and degrees east (west is below 0). */
  latitude: number;
  longitude: number;
  /** Whether the air's bending of light is IN. Default true: sun and moon stand where an eye sees them. False: where they truly are. */
  refraction?: boolean;
}
/** An hour by the sun, for a game that has no year. */
export interface SkyHour {
  /** Day of the year, 1 to 366, and hour by the sun: 12 when it is highest, wherever that is. */
  day: number;
  hour: number;
  /** Degrees north. */
  latitude: number;
  /** Days since the new moon, 0 to 29.5. Default 14.8, a full one. */
  age?: number;
  refraction?: boolean;
}
export interface SkyMoon {
  /** Toward it, 1 long, as seen from the place itself. */
  toward: Way;
  /** How far it is round its month: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
  phase: number;
  /** How much of its face is lit, 0 to 1. */
  lit: number;
  /** From the place, km. */
  distance: number;
}
export interface SkyPlaces {
  /** Toward the sun, 1 long. x east, y up, z south, as everywhere here. */
  sun: Way;
  /** From the Earth, km. */
  sunDistance: number;
  moon: SkyMoon;
  /** The sky's turn, degrees: which right ascension stands due south (or north) at its highest. Local sidereal time. */
  sidereal: number;
  /**
   * From the stars' own axes to x east, y up, z south: nine numbers, column by column, as `Matrix3.fromArray` takes them. A star at right
   * ascension a and declination d is (cos d cos a, cos d sin a, sin d) before. Never bent by the air: a turn cannot be.
   */
  stars: number[];
}

/** A place among the stars (degrees, for the equator of the date), how far off (km), and how far round the sun's yearly way (degrees). */
export interface Among { ascension: number; declination: number; distance: number; round: number }

/** Centuries since noon of 1 January 2000. */
export const centuries = (ms: number) => (ms / DAY_MS - 10957.5) / 36525;
/** How far the Earth's axis leans, degrees. */
const leanAt = (T: number) => 23.439291 - 0.0130042 * T + 0.00256 * cos(125.04 - 1934.136 * T);

function amongStars(longitude: number, latitude: number, T: number, distance: number): Among {
  const e = leanAt(T), x = cos(latitude) * cos(longitude), y = cos(latitude) * sin(longitude), z = sin(latitude);
  const north = y * cos(e) - z * sin(e), up = y * sin(e) + z * cos(e);
  return { ascension: round(Math.atan2(north, x) / RAD), declination: Math.asin(Math.min(1, Math.max(-1, up))) / RAD, distance, round: round(longitude) };
}

/** The sun as the Earth's middle sees it (Meeus, chapter 25, the shorter way). */
export function sunAmong(T: number): Among {
  const g = 357.52911 + (35999.05029 - 0.0001537 * T) * T;
  const more = (1.914602 - 0.004817 * T) * sin(g) + (0.019993 - 0.000101 * T) * sin(2 * g) + 0.000289 * sin(3 * g);
  const longitude = 280.46646 + (36000.76983 + 0.0003032 * T) * T + more - 0.00569 - 0.00478 * sin(125.04 - 1934.136 * T);
  const flat = 0.016708634 - 0.000042037 * T;
  return amongStars(longitude, 0, T, (SUN_KM * 1.000001018 * (1 - flat * flat)) / (1 + flat * cos(g + more)));
}

/** The moon as the Earth's middle sees it (the Astronomical Almanac's short sum). */
export function moonAmong(T: number): Among {
  const a = 135.0 + 477198.87 * T, b = 259.3 - 413335.36 * T, c = 235.7 + 890534.22 * T, d = 269.9 + 954397.74 * T;
  const longitude = 218.32 + 481267.881 * T + 6.29 * sin(a) - 1.27 * sin(b) + 0.66 * sin(c) + 0.21 * sin(d) - 0.19 * sin(357.5 + 35999.05 * T) - 0.11 * sin(186.5 + 966404.03 * T);
  const latitude = 5.13 * sin(93.3 + 483202.02 * T) + 0.28 * sin(228.2 + 960400.89 * T) - 0.28 * sin(318.3 + 6003.15 * T) - 0.17 * sin(217.6 - 407332.21 * T);
  const wide = 0.9508 + 0.0518 * cos(a) + 0.0095 * cos(b) + 0.0078 * cos(c) + 0.0028 * cos(d);
  return amongStars(longitude, latitude, T, EARTH_KM / sin(wide));
}

/** Which right ascension stands highest over Greenwich, degrees (Meeus, chapter 12). */
export const greenwich = (T: number) => round(280.46061837 + 360.98564736629 * 36525 * T + 0.000387933 * T * T);

/** From the stars' axes to x east, y up, z south. */
export function starTurn(sidereal: number, latitude: number): number[] {
  const s = sin(sidereal), c = cos(sidereal), n = sin(latitude), e = cos(latitude);
  return [-s, e * c, n * c, c, e * s, n * s, 0, n, -e];
}
const turned = (m: readonly number[], { ascension, declination }: Among): Way => {
  const x = cos(declination) * cos(ascension), y = cos(declination) * sin(ascension), z = sin(declination);
  return [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
};

/**
 * How far the air lifts what stands `up` degrees over the horizon, degrees: half a degree at the horizon, nothing overhead (Saemundsson, in
 * Meeus, chapter 16; at 10 degrees and sea level). What is a degree under the horizon and more is not seen: from there to 4 degrees under
 * it the lift goes to nothing, so that dusk is counted by the sun's true depth, as almanacs do.
 */
export function lift(up: number): number {
  const seen = Math.max(up, -1), t = Math.min(1, Math.max(0, (up + 4) / 3));
  return (Math.max(0, 1.02 / Math.tan((seen + 10.3 / (seen + 5.11)) * RAD)) / 60) * t * t * (3 - 2 * t);
}
function lifted(way: Way): Way {
  const flat = Math.hypot(way[0], way[2]), up = Math.atan2(way[1], flat) / RAD;
  if (flat < 1e-9) return way;
  const now = up + lift(up), k = cos(now) / flat;
  return [way[0] * k, sin(now), way[2] * k];
}

const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Sun, moon and stars for a date and a place, or for an hour of a day without a year. The same moment gives the same sky in any time zone. */
export function skyOf(at: SkyMoment | SkyHour): SkyPlaces {
  if (typeof at !== "object" || at === null || !("date" in at || "day" in at || "hour" in at)) throw says.moment(at);
  const { latitude, refraction = true } = at;
  if (!number(latitude) || Math.abs(latitude) > 90) throw says.latitude(latitude, "date" in at ? at.longitude : undefined);
  let sun: Among, moon: Among, sidereal: number;
  if ("date" in at) {
    const { longitude } = at;
    const ms = at.date instanceof Date ? at.date.getTime() : at.date;
    if (!number(ms)) throw says.date(at.date);
    if (!number(longitude) || longitude < -180 || longitude > 360) throw says.longitude(longitude);
    const T = centuries(ms);
    sun = sunAmong(T); moon = moonAmong(T); sidereal = round(greenwich(T) + longitude);
  } else {
    const { day, hour, age = MONTH / 2 } = at;
    if (!number(day) || !number(hour)) throw says.hourOfDay(day, hour);
    if (!number(age)) throw says.age(age);
    // (Any year without a leap day does. The moon goes along the sun's own yearly way.)
    const T = centuries(Date.UTC(2001, 0, 1) + (day - 1 + hour / 24) * DAY_MS);
    sun = sunAmong(T); moon = amongStars(sun.round + (360 * age) / MONTH, 0, T, 384400);
    sidereal = round(sun.ascension + 15 * (hour - 12));
  }
  const stars = starTurn(sidereal, latitude);
  const toSun = turned(stars, sun), fromMiddle = turned(stars, moon);
  // (The moon is so near that it stands up to a degree lower for someone on the ground than for the Earth's middle.)
  const off = [fromMiddle[0] * moon.distance, fromMiddle[1] * moon.distance - EARTH_KM, fromMiddle[2] * moon.distance], distance = Math.hypot(off[0], off[1], off[2]);
  const toMoon: Way = [off[0] / distance, off[1] / distance, off[2] / distance];
  const between = Math.acos(Math.min(1, Math.max(-1, toSun[0] * toMoon[0] + toSun[1] * toMoon[1] + toSun[2] * toMoon[2])));
  const corner = Math.atan2(sun.distance * Math.sin(between), distance - sun.distance * Math.cos(between));
  return {
    sun: refraction ? lifted(toSun) : toSun,
    sunDistance: sun.distance,
    moon: { toward: refraction ? lifted(toMoon) : toMoon, phase: round(moon.round - sun.round) / 360, lit: (1 + Math.cos(corner)) / 2, distance },
    sidereal, stars,
  };
}
