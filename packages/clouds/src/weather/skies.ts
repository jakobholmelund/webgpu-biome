// The seven skies of webgpu-biome: each an hour's air, and the weather that goes with it. Air and weather are told to a sky side by side, so
// `sky.update(…, { time, air: s.air, weather: s.weather })` is the picture biome's clouds of the form "domes" had by that name, and every hour can have
// another weather. (Where the sun stands is in the air, for a frame that does not say.)

import type { SkyAir } from "../air/air.ts";
import { FAIR } from "../forms/kind.ts";
import { WEATHERS } from "./named.ts";
import type { CloudWeather } from "./weather.ts";

export interface NamedSky { readonly air: Readonly<SkyAir>; readonly weather: CloudWeather }
const sky = (air: SkyAir, coverage: number, density: number): NamedSky => Object.freeze({ air: Object.freeze(air), weather: Object.freeze({ ...WEATHERS.fair, coverage, kind: density === FAIR.density ? FAIR : Object.freeze({ ...FAIR, density }) }) });

export const SKIES = Object.freeze({
  /** A low golden sun, small and large heaps. */
  "golden-cumulus": sky({ sunElevationDeg: 12.5, sunAzimuthDeg: 222, sunColor: [1.66, 0.9, 0.38], sunIlluminance: 39, horizonTint: [1.74, 0.56, 0.14], groundAlbedo: [0.34, 0.21, 0.12], rayleighScale: 1.48, mieScale: 0.88, ozoneScale: 2.65, multiScatterFactor: 0.84, ambientLift: 1.08, isNight: false }, 0.54, 1.12),
  /** A summer's noon: the air is `CLEAR_DAY`. */
  "daylight-summer": sky({ sunElevationDeg: 40, sunAzimuthDeg: 195, sunColor: [1.32, 1.22, 1.06], sunIlluminance: 31, horizonTint: [0.42, 0.68, 0.98], groundAlbedo: [0.22, 0.24, 0.24], rayleighScale: 1.46, mieScale: 0.34, ozoneScale: 1.55, multiScatterFactor: 0.85, ambientLift: 1.16, isNight: false }, 0.54, 1.12),
  /** More clouds than blue, the sun behind them. */
  "silver-lining": sky({ sunElevationDeg: 16, sunAzimuthDeg: 220, sunColor: [1.38, 1.3, 1.18], sunIlluminance: 38, horizonTint: [0.36, 0.5, 0.76], groundAlbedo: [0.18, 0.2, 0.24], rayleighScale: 1.22, mieScale: 0.58, ozoneScale: 1.75, multiScatterFactor: 0.88, ambientLift: 0.98, isNight: false }, 0.66, 0.98),
  /** First light, pale rose and gold. */
  "pastel-dawn": sky({ sunElevationDeg: 10, sunAzimuthDeg: 192, sunColor: [1.36, 0.84, 0.68], sunIlluminance: 34, horizonTint: [1.28, 0.68, 0.54], groundAlbedo: [0.28, 0.2, 0.22], rayleighScale: 1.38, mieScale: 0.72, ozoneScale: 2.35, multiScatterFactor: 0.92, ambientLift: 1.24, isNight: false }, 0.54, 1.12),
  /** The last of the sun, red along the horizon. */
  "rose-twilight": sky({ sunElevationDeg: 5, sunAzimuthDeg: 235, sunColor: [1.42, 0.42, 0.18], sunIlluminance: 48, horizonTint: [1.34, 0.26, 0.19], groundAlbedo: [0.32, 0.14, 0.12], rayleighScale: 1.38, mieScale: 0.86, ozoneScale: 2.6, multiScatterFactor: 0.98, ambientLift: 1.04, isNight: false }, 0.54, 1.12),
  /** Dark air under a sky that closes, before a storm. */
  "storm-light": sky({ sunElevationDeg: 14, sunAzimuthDeg: 232, sunColor: [1.08, 0.94, 0.74], sunIlluminance: 14.5, horizonTint: [0.22, 0.31, 0.42], groundAlbedo: [0.11, 0.13, 0.16], rayleighScale: 1.05, mieScale: 0.64, ozoneScale: 1.95, multiScatterFactor: 0.8, ambientLift: 0.95, isNight: false }, 0.72, 1.18),
  /** A night with a moon (it stands where the sun is told to). */
  "moonlit-night": sky({ sunElevationDeg: 28, sunAzimuthDeg: 205, sunColor: [0.64, 0.78, 1], sunIlluminance: 6.2, horizonTint: [0.025, 0.048, 0.1], groundAlbedo: [0.1, 0.14, 0.21], rayleighScale: 1.15, mieScale: 0.58, ozoneScale: 1.25, multiScatterFactor: 0.85, ambientLift: 1.22, isNight: true }, 0.54, 1.12),
});
export type SkyName = keyof typeof SKIES;
