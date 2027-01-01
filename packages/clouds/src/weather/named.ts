// The weathers that have a name. An hour is none of them: how high the sun stands is told by itself, and each of these has its morning and its night.

import { CLOUDS, FAIR, FAIR_ICE, NO_SHEET } from "../forms/kind.ts";
import type { CloudWeather } from "./weather.ts";

/** Fair: what a sky has that is told nothing. All others are told against it. */
const fair: CloudWeather = { coverage: 0.45, kind: FAIR, middle: NO_SHEET, ice: FAIR_ICE, storms: [], wind: { from: 245, speed: 14 }, air: { haze: 1, blue: 1 }, visibility: 60000 };
const weather = (more: Partial<CloudWeather>): CloudWeather => Object.freeze({ ...fair, ...more });

export const WEATHERS = Object.freeze({
  /** Blue, with a few threads of ice. */
  clear: weather({ coverage: 0.05, ice: { ...FAIR_ICE, fibres: 0.45 }, visibility: 90000 }),
  /** Fair-weather clouds, small and large, with much blue. */
  fair: weather({}),
  /** Low rolls with bright seams and holes of blue between them. */
  broken: weather({ coverage: 0.76, kind: CLOUDS.rolls, ice: { ...FAIR_ICE, fibres: 0.5 }, visibility: 40000 }),
  /** A closed grey sky that hangs down in bellies. */
  overcast: weather({ coverage: 0.92, kind: CLOUDS.deck, visibility: 20000 }),
  /** Low, dark and torn, and it rains. */
  rain: weather({ coverage: 0.97, kind: CLOUDS.rain, visibility: 8000 }),
  /** A high sky full of small heaps, in rows and cobbles. */
  flocks: weather({ coverage: 0.05, middle: { cover: 0.6, deep: 3, flocks: 1, high: 4200 }, ice: { ...FAIR_ICE, fibres: 0.4 } }),
  /** A thin white veil with a ring about the sun: rain is a day off. */
  veiled: weather({ coverage: 0.2, ice: { ...FAIR_ICE, fibres: 0.8, veil: 0.7 }, visibility: 35000 }),
  /** Great towers with heads like cauliflowers, open sky between them. */
  towers: weather({ coverage: 0.42, kind: CLOUDS.tall, visibility: 45000 }),
  /** One thundercloud with its anvil, 27 km off, and few others about it. */
  storm: weather({ coverage: 0.22, kind: Object.freeze({ ...CLOUDS.tall, towers: 0.1, base: 1000 }), storms: [{ x: -5000, z: -27000, size: 1, grown: 1 }], wind: { from: 180, speed: 16 }, visibility: 35000 }),
});
export type WeatherName = keyof typeof WEATHERS;
