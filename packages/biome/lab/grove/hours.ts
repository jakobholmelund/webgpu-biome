// The hours of the grove's day, in plain numbers: where the sun stands and what light it gives. Read by the page and
// by test/grove.test.ts. At half past six in the evening it is the light the grove was first made for.

import { type SkyPresetSpec, SKY_PRESETS, mixSkyPresets } from "../../src/index.ts";

type Rgb = readonly [number, number, number];

/** First light and the last of it, by the clock (summer time): the ends of the slider. */
export const FIRST = 4, LAST = 22.5;
/** The hour the grove opens at. */
export const OPENS = 18.58;

const RAD = Math.PI / 180;
/** The day of the year the grove opens on, the first week of July, and the ends of its year: the first leaves and the last. */
export const SUMMER = 188, YEAR_FIRST = 104, YEAR_LAST = 322;
/** How far north of the equator the sun stands on a day of the year. */
const tiltOn = (date: number) => 23.505 * Math.sin(((date - 80.5) / 365.25) * Math.PI * 2) * RAD;

/** Where on Earth a place lies, and what its light and its year are like there. */
export interface Where {
  /** Degrees north. */
  latitude: number;
  /** How far round its own north lies from the map's (degrees), so that the sun comes in from where it is wanted. */
  turn: number;
  /** What its ground and its air make of the light: the sun's and the shade's colour, how much a beam shows, how much mist lies (each beside the grove's own). */
  sun?: Rgb; shade?: Rgb; beams?: number; mist?: number;
  /** Its mist lies as thick in the evening as in the morning. */
  still?: boolean;
  /** How far an eye closes to a high sun there, where the ground itself is bright: what is left of the picture's brightness at noon (1). */
  eye?: number;
  /** What a day of its year does to it (`seasonOn`, a northern wood's). */
  season?: (date: number) => Season;
}
/** Southern Denmark, its evening sun coming in over the pond. */
export const GROVE: Where = { latitude: 56, turn: -26.2 };

/** Toward the sun at an hour of the clock (unit length; east +x, south +z). Below the water's level before sunrise and after sunset. */
export function sunAtHour(clock: number, date = SUMMER, where: Where = GROVE): [number, number, number] {
  const TILT = tiltOn(date), h = (clock - 1 - 12) * 15 * RAD, LATITUDE = where.latitude * RAD, TURN = where.turn * RAD;
  const up = Math.sin(LATITUDE) * Math.sin(TILT) + Math.cos(LATITUDE) * Math.cos(TILT) * Math.cos(h);
  const east = -Math.cos(TILT) * Math.sin(h), north = Math.cos(LATITUDE) * Math.sin(TILT) - Math.sin(LATITUDE) * Math.cos(TILT) * Math.cos(h);
  const c = Math.cos(TURN), s = Math.sin(TURN);
  return [east * c + north * s, up, -(north * c - east * s)];
}

/** What the light is with the sun at a height. */
export interface Light {
  /** A leaf in the sun, and one that only the sky reaches. */
  sun: Rgb; shade: Rgb;
  /** The whole picture's brightness, as an eye that has got used to the hour sees it. */
  gain: number;
  /** The sky's, beside it, and how far it has turned to the colours of a low sun (0..1). */
  sky: number; hue: number;
  /** How far the eye has lost its colours to the dark (0..1). */
  dusk: number;
  /** How much the air shows the sun's beams, and how thick the mist lies over the water (0..1). */
  beams: number; mist: number;
  /** Fireflies out (0..1). */
  sparks: number;
}

/** By the sun's height in degrees. The row at 22 is the grove's own evening. */
const ROWS: readonly (readonly [number, Light])[] = [
  [-8, { sun: [0, 0, 0], shade: [0.115, 0.158, 0.262], gain: 1.62, sky: 1.9, hue: 0.95, dusk: 1, beams: 0, mist: 0.5, sparks: 1 }],
  [-4, { sun: [0, 0, 0], shade: [0.158, 0.2, 0.312], gain: 1.42, sky: 2.1, hue: 0.9, dusk: 0.85, beams: 0, mist: 0.6, sparks: 1 }],
  [-0.8, { sun: [0, 0, 0], shade: [0.212, 0.24, 0.352], gain: 1.27, sky: 2.4, hue: 0.8, dusk: 0.5, beams: 0, mist: 0.72, sparks: 0.65 }],
  [1, { sun: [0.495, 0.176, 0.061], shade: [0.268, 0.3, 0.418], gain: 1.3, sky: 2.42, hue: 0.72, dusk: 0.36, beams: 0.7, mist: 0.78, sparks: 0.35 }],
  [4, { sun: [1.38, 0.672, 0.276], shade: [0.38, 0.422, 0.548], gain: 1.24, sky: 2.3, hue: 0.62, dusk: 0.2, beams: 1, mist: 0.85, sparks: 0 }],
  [10, { sun: [1.95, 1.274, 0.663], shade: [0.478, 0.534, 0.65], gain: 1.13, sky: 2.25, hue: 0.42, dusk: 0.06, beams: 0.85, mist: 0.5, sparks: 0 }],
  [22, { sun: [1.95, 1.612, 1.196], shade: [0.468, 0.537, 0.636], gain: 1, sky: 2.3, hue: 0, dusk: 0, beams: 0.4, mist: 0.08, sparks: 0 }],
  [40, { sun: [2.08, 1.898, 1.612], shade: [0.485, 0.551, 0.646], gain: 1.06, sky: 2.2, hue: 0, dusk: 0, beams: 0.22, mist: 0, sparks: 0 }],
  [60, { sun: [2.158, 2.028, 1.794], shade: [0.494, 0.56, 0.653], gain: 1.08, sky: 2.2, hue: 0, dusk: 0, beams: 0.16, mist: 0, sparks: 0 }],
];

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const between = <T,>(a: T, b: T, t: number): T =>
  (typeof a === "number" ? a + ((b as number) - a) * t : (a as unknown as number[]).map((v, i) => v + ((b as unknown as number[])[i] - v) * t)) as T;

/** What a day of the year has done to the grove: the trees, the ferns and the flowers know the year themselves (webgpu-trees, webgpu-flora). */
export interface Season {
  date: number;
  /** How far the leaves have turned, 0..1. */
  turned: number;
  /** What the grass's colour is multiplied by, and how much of its height it has. */
  grass: Rgb; tall: number;
  /** The meadow in flower. */
  flowers: boolean;
  /** New leaves on the ground, and how many are in the air (0..1). */
  fresh: number; falling: number;
}
export function seasonOn(date: number): Season {
  const spring = 1 - smooth(116, 158, date), turned = smooth(256, 296, date), late = smooth(290, 322, date);
  const grass = [0, 1, 2].map((i) => 1 + spring * [-0.1, 0.06, -0.16][i] + turned * [0.1, -0.03, -0.2][i] + late * [0.07, -0.06, -0.06][i]) as unknown as Rgb;
  return { date, turned, grass, tall: 1 - 0.5 * spring - 0.22 * turned - 0.13 * late, flowers: date > 112 && date < 284, fresh: smooth(262, 304, date), falling: smooth(262, 288, date) * (1 - 0.75 * smooth(306, 322, date)) };
}

/** The light at an hour of the clock. The mist is the morning's: by evening the ground is too warm for much of it. */
export function lightAtHour(clock: number, date = SUMMER, where: Where = GROVE): Light & { season: Season } & { toward: [number, number, number]; degrees: number; preset: SkyPresetSpec; skySun: [number, number, number] } {
  const toward = sunAtHour(clock, date, where), season = (where.season ?? seasonOn)(date), degrees = Math.asin(toward[1]) / RAD, eve = smooth(12, 14, clock);
  const over = ROWS.findIndex(([d]) => d > degrees), at = over < 0 ? ROWS.length - 2 : Math.max(0, over - 1);
  const [d0, a] = ROWS[at], [d1, b] = ROWS[at + 1], t = Math.min(1, Math.max(0, (degrees - d0) / (d1 - d0)));
  const light = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, between(v, b[k as keyof Light], t)])) as unknown as Light;
  // (A morning has more mist than an evening and hardly a firefly. Through noon the one becomes the other.)
  light.sparks *= between(0.15, 1, eve);
  light.mist = between(Math.min(1, light.mist * (1.15 + 0.5 * season.turned) + 0.12 * season.turned), light.mist * (0.3 + 0.7 * season.turned), where.still ? 0 : eve);
  const by = (c: Rgb, k?: Rgb): Rgb => (k ? [c[0] * k[0], c[1] * k[1], c[2] * k[2]] : c);
  light.sun = by(light.sun, where.sun);
  light.shade = by(light.shade, where.shade);
  light.beams *= where.beams ?? 1;
  light.gain *= 1 + ((where.eye ?? 1) - 1) * smooth(12, 48, degrees);
  light.mist = Math.min(1.6, light.mist * (where.mist ?? 1));
  // (The library's low suns are painted for a flight above the clouds. Under them a good part of the day's own blue is kept.)
  const day = SKY_PRESETS["daylight-summer"], dawn = mixSkyPresets(day, SKY_PRESETS["pastel-dawn"], 0.3), low = eve > 0 ? mixSkyPresets(dawn, mixSkyPresets(day, SKY_PRESETS["golden-cumulus"], 0.4), eve) : dawn;
  const preset = mixSkyPresets(mixSkyPresets(mixSkyPresets(day, SKY_PRESETS["rose-twilight"], 0.25), low, smooth(-2, 5, degrees)), day, smooth(8, 21, degrees));
  // (The sky's own light is worked out for a sun that is up: past that it is held there, and `sky` and `hue` do the rest.)
  const flat = Math.hypot(toward[0], toward[2]) || 1, up = Math.max(Math.sin(1.4 * RAD), toward[1]), out = Math.sqrt(1 - up * up) / flat;
  return { ...light, season, toward, degrees, preset, skySun: [toward[0] * out, up, toward[2] * out] };
}

/** 18.58 as "18:35". */
export const clockFace = (clock: number) => { const m = Math.round(clock * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** 188 as "7 July". */
export const dateFace = (date: number) => { let d = Math.round(date), m = 0; while (m < 11 && d > LENGTHS[m]) d -= LENGTHS[m++]; return `${d} ${MONTHS[m]}`; };
