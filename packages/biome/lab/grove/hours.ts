// The hours of the grove's day, in plain numbers: where the sun stands and what light it gives. Read by the page and
// by test/grove.test.ts. At half past six in the evening it is the light the grove was first made for.

import { type SkyPresetSpec, SKY_PRESETS, mixSkyPresets } from "../../src/index.ts";

type Rgb = readonly [number, number, number];

/** First light and the last of it, by the clock (summer time): the ends of the slider. */
export const FIRST = 4, LAST = 22.5;
/** The hour the grove opens at. */
export const OPENS = 18.58;

const RAD = Math.PI / 180;
/** Southern Denmark, the first week of July. */
const LATITUDE = 56 * RAD, TILT = 22.6 * RAD;
/** The wood's own north lies this far round from the map's, so that the evening sun comes in over the pond. */
const TURN = -26.2 * RAD;

/** Toward the sun at an hour of the clock (unit length; east +x, south +z). Below the water's level before sunrise and after sunset. */
export function sunAtHour(clock: number): [number, number, number] {
  const h = (clock - 1 - 12) * 15 * RAD;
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
  [-8, { sun: [0, 0, 0], shade: [0.055, 0.075, 0.13], gain: 1.5, sky: 0.7, hue: 0.95, dusk: 1, beams: 0, mist: 0.5, sparks: 1 }],
  [-4, { sun: [0, 0, 0], shade: [0.115, 0.145, 0.235], gain: 1.36, sky: 1.5, hue: 0.9, dusk: 0.85, beams: 0, mist: 0.6, sparks: 1 }],
  [-0.8, { sun: [0, 0, 0], shade: [0.2, 0.225, 0.335], gain: 1.26, sky: 2.8, hue: 0.8, dusk: 0.5, beams: 0, mist: 0.72, sparks: 0.65 }],
  [1, { sun: [0.495, 0.176, 0.061], shade: [0.228, 0.257, 0.369], gain: 1.22, sky: 3.2, hue: 0.72, dusk: 0.36, beams: 0.7, mist: 0.78, sparks: 0.35 }],
  [4, { sun: [1.38, 0.672, 0.276], shade: [0.282, 0.315, 0.428], gain: 1.12, sky: 3, hue: 0.62, dusk: 0.2, beams: 1, mist: 0.85, sparks: 0 }],
  [10, { sun: [1.95, 1.274, 0.663], shade: [0.339, 0.383, 0.493], gain: 1.04, sky: 2.35, hue: 0.42, dusk: 0.06, beams: 0.85, mist: 0.5, sparks: 0 }],
  [22, { sun: [1.95, 1.612, 1.196], shade: [0.414, 0.475, 0.563], gain: 1, sky: 1.7, hue: 0, dusk: 0, beams: 0.4, mist: 0.08, sparks: 0 }],
  [40, { sun: [2.08, 1.898, 1.612], shade: [0.449, 0.51, 0.598], gain: 1.06, sky: 1.65, hue: 0, dusk: 0, beams: 0.22, mist: 0, sparks: 0 }],
  [60, { sun: [2.158, 2.028, 1.794], shade: [0.466, 0.528, 0.616], gain: 1.08, sky: 1.6, hue: 0, dusk: 0, beams: 0.16, mist: 0, sparks: 0 }],
];

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const between = <T,>(a: T, b: T, t: number): T =>
  (typeof a === "number" ? a + ((b as number) - a) * t : (a as unknown as number[]).map((v, i) => v + ((b as unknown as number[])[i] - v) * t)) as T;

/** The light at an hour of the clock. The mist is the morning's: by evening the ground is too warm for much of it. */
export function lightAtHour(clock: number): Light & { toward: [number, number, number]; degrees: number; preset: SkyPresetSpec; skySun: [number, number, number] } {
  const toward = sunAtHour(clock), degrees = Math.asin(toward[1]) / RAD, morning = clock < 13;
  const at = Math.min(ROWS.length - 2, Math.max(0, ROWS.findIndex(([d]) => d > degrees) - 1));
  const [d0, a] = ROWS[at], [d1, b] = ROWS[at + 1], t = Math.min(1, Math.max(0, (degrees - d0) / (d1 - d0)));
  const light = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, between(v, b[k as keyof Light], t)])) as unknown as Light;
  if (morning) { light.sparks *= 0.15; light.mist = Math.min(1, light.mist * 1.15); } else light.mist *= 0.3;
  // (The library's low suns are painted for a flight above the clouds. Under them a good part of the day's own blue is kept.)
  const day = SKY_PRESETS["daylight-summer"], low = mixSkyPresets(day, SKY_PRESETS[morning ? "pastel-dawn" : "golden-cumulus"], morning ? 0.3 : 0.4);
  const preset = mixSkyPresets(mixSkyPresets(mixSkyPresets(day, SKY_PRESETS["rose-twilight"], 0.25), low, smooth(-2, 5, degrees)), day, smooth(8, 21, degrees));
  // (The sky's own light is worked out for a sun that is up: past that it is held there, and `sky` and `hue` do the rest.)
  const flat = Math.hypot(toward[0], toward[2]), up = Math.max(Math.sin(1.4 * RAD), toward[1]), out = Math.sqrt(1 - up * up) / flat;
  return { ...light, toward, degrees, preset, skySun: [toward[0] * out, up, toward[2] * out] };
}

/** 18.58 as "18:35". */
export const clockFace = (clock: number) => { const m = Math.round(clock * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
