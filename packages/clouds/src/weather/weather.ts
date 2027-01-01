// Weathers, and how one goes over into another. Only numbers: no three.js, no graphics card and no clock of its own, so that a game, a test and a
// server all come to the same sky for the same time.

import { type CloudKind, type IceSheet, type MiddleSheet, greyNumbers } from "../forms/kind.ts";
import { type StormPlace, MOST_STORMS } from "../forms/solids.ts";
import { says } from "../says.ts";
import { rainAt as sampleRainAt } from "./flashes.ts";
import { between, resting, sameStorm } from "./mix.ts";
import { type WeatherName, WEATHERS } from "./named.ts";

/** What a weather does to the air of the hour, each as many times: the hour's own colours stay. */
export interface AirChange {
  /** The dust and damp in it (`SkyAir.mieScale`), and its blue (`rayleighScale`). */
  haze: number; blue: number;
}

/** A weather: all that a sky is made of but the hour. Plain numbers; take one of `WEATHERS` and change what you like. */
export interface CloudWeather {
  /** How cloudy it is, 0.05 to 0.95, as `VolumetricSkyFrame.coverage`. */
  coverage: number;
  /** What kind of cloud the low ones are. */
  kind: CloudKind;
  /** The thin sheets over them: halfway up, and of ice. */
  middle: MiddleSheet; ice: IceSheet;
  /** Thunderclouds, 4 at most. x and z are told from where the weather is (`around`), metres. */
  storms: readonly StormPlace[];
  /** The wind up there. from: degrees from +x towards +z; speed: metres a second. */
  wind: { from: number; speed: number };
  air: AirChange;
  /** How far one sees over the land, metres. The sky does not draw this: it is for your own fog, whose density is 3.9 / visibility. */
  visibility: number;
}

/** A storm as it stands in a moment. home: the place it was told, by which it is known. leaves: it is on its way out. (stays, runs: of a change, that it was there before, and how far it still runs on.) */
export interface StormStands { x: number; z: number; size: number; grown: number; home: readonly [number, number]; leaves?: boolean; stays?: boolean; runs?: readonly [number, number] }
/** A weather as it is in a moment. axis: the wind that rows, rain and storms came with, degrees: they do not turn with a later one. */
export interface WeatherNow extends Standing { axis: number }
export interface Standing extends Omit<CloudWeather, "storms"> { storms: readonly StormStands[] }

type Parts<T> = { [K in keyof T]?: T[K] extends readonly unknown[] | number | undefined ? T[K] : Partial<T[K]> };
/** A weather by its name, one of your own, or only what is to be otherwise: than in the one named by `like`, or without it than in the one before. */
export type NextWeather = WeatherName | (Parts<CloudWeather> & { like?: WeatherName });

export interface WeatherChange {
  /** How long it takes, seconds of the sky's time. 0 is a cut. Default 300, which is quick for a real sky; in 60 one sees the clouds grow. */
  over?: number;
  /** When it begins. Default: the time the sky was last drawn for. Give it where two machines are to have the same sky. */
  from?: number;
  /** The place that storms are told from, x and z in metres. Default: the one of the weather. */
  around?: readonly [number, number];
}

export interface Weather {
  /**
   * Goes over into another weather, from the one that is there at that moment, be it itself half-way. Asked again for the one it goes to already it does nothing, so a game may ask every frame.
   * Changes that were to begin later than this one are dropped.
   */
  to(next: NextWeather, change?: WeatherChange): Weather;
  /** The sky's numbers at a time, always the same ones: in any order, forth and back. */
  at(time: number): WeatherNow;
  /** Whether it is on its way into another at that time. */
  changes(time: number): boolean;
  /** The skies still to come from that time on, a few of them: so that whoever draws them can get ready. Another list only after another `to`. */
  ahead(time: number): readonly WeatherNow[];
  /** `at`, for whoever draws: a `to` without `from` begins at the last time given here. */
  play(time: number): WeatherNow;
  /** Rain intensity (0 to 1) at world `(x, y, z)` at `time`, matching the GPU curtains and `sky.rain`. */
  rainAt(x: number, z: number, time: number, y?: number): number;
}

/** One change of the log. axis and drift are settled when it is written down, by the sky it starts from. */
interface Change { from: number; over: number; next: Standing; axis: number; drift: readonly [number, number] }

const RAD = Math.PI / 180;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function wrong(what: string): never { throw new Error(`webgpu-clouds: ${what}`); }

/** `more` over `base`, part by part; a list is taken whole. */
function laid(base: Record<string, unknown>, more: Record<string, unknown>, where: string): Record<string, unknown> {
  const all = { ...base };
  for (const [k, v] of Object.entries(more)) {
    if (v === undefined) continue;
    if (!(k in base) && k !== "rows") wrong(`a weather has no "${where}${k}". It has: ${Object.keys(base).join(", ")}.`);
    all[k] = isRecord(base[k]) && isRecord(v) ? laid(base[k], v, `${where}${k}.`) : Array.isArray(v) ? v.map((o) => (isRecord(o) ? { ...o } : o)) : v;
  }
  return all;
}
function sound(v: unknown, where: string) {
  if (typeof v === "number") { if (!Number.isFinite(v)) wrong(`the weather's ${where} is ${v}.`); }
  else if (Array.isArray(v)) v.forEach((o, i) => sound(o, `${where}[${i}]`));
  else if (isRecord(v)) for (const [k, o] of Object.entries(v)) { if (o !== undefined) sound(o, where ? `${where}.${k}` : k); }
  else wrong(`the weather's ${where} is no number but ${String(v)}.`);
}
const same = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => same(v, (b as Record<string, unknown>)[k])));

/** What a name, or a change of one, comes to: a copy of its own, looked through once. */
export function weatherOf(next: NextWeather, before: CloudWeather = WEATHERS.fair): CloudWeather {
  const named = (name: string): CloudWeather => {
    if (Object.hasOwn(WEATHERS, name)) return WEATHERS[name as WeatherName];
    throw says.weather(name, Object.keys(WEATHERS));
  };
  if (typeof next === "string") return named(next);
  if (!isRecord(next)) wrong(`a weather is a name or an object, not ${String(next)}.`);
  const { like, ...more } = next, all = laid((like === undefined ? before : named(like)) as unknown as Record<string, unknown>, more, "") as unknown as CloudWeather;
  sound(all, "");
  if (all.storms.length > MOST_STORMS) wrong(`${all.storms.length} storms at once; there can be ${MOST_STORMS}.`);
  if (!(all.visibility > 0) || !(all.air.haze > 0) || !(all.air.blue > 0)) wrong("a weather's visibility and what it does to the air must be over 0.");
  if (!(all.kind.tops[0] <= all.kind.tops[1]) || !(all.kind.tops[1] > 0) || !(all.kind.lid > 0)) wrong("a cloud's tops are told as the lowest and the highest, over 0.");
  return all;
}

/** Where storms stand in the sky's own places. */
const standing = (w: CloudWeather, around: readonly [number, number]): Standing =>
  ({ ...w, storms: w.storms.map((s) => { const x = s.x + around[0], z = s.z + around[1]; return { x, z, size: s.size ?? 1, grown: s.grown ?? 1, home: [x, z] as const }; }) });
/** Whether something is there that lies along a heading. */
const headed = (w: Standing) => w.kind.rolls > 0 || w.kind.falls > 0 || w.storms.length > 0;

/**
 * A weather that can go over into others: `const weather = createWeather("fair"); weather.to("storm", { over: 300 });`, and `sky.update(…, { time, weather })`.
 * around: where it is, for the places of its storms (default: the scene's middle).
 */
export function createWeather(first: NextWeather = "fair", options: { around?: readonly [number, number] } = {}): Weather {
  const home = options.around ?? [0, 0], begun = weatherOf(first), start: WeatherNow = { ...standing(begun, home), axis: begun.wind.from };
  const log: Change[] = [];
  /** What it goes to last, as it was asked for. */
  let goal = begun, goalAround = home, played = 0, soon: { list: readonly WeatherNow[]; until: number } | null = null;

  /** After the first so many changes. */
  const after = (many: number, time: number): WeatherNow => {
    let i = many;
    while (i > 0 && time < log[i - 1].from) i--;
    if (i === 0) return start;
    const { from, over, next, axis, drift } = log[i - 1], s = over > 0 ? Math.min((time - from) / over, 1) : 1;
    if (s >= 1) return { ...next, storms: next.storms.map((o) => resting(o, 1)), axis };
    // (It is taken along little by little, and at last as fast as the wind is.)
    const gone = over * (s ** 3 - s ** 4 / 2);
    return between(after(i - 1, time), next, s, axis, [drift[0] * gone, drift[1] * gone]);
  };
  const at = (time: number) => after(log.length, Number.isFinite(time) ? time : played);

  const weather: Weather = {
    to(next, { over = 300, from, around = goalAround } = {}) {
      if (!(over >= 0) || !Number.isFinite(over)) wrong(`a weather cannot change over ${over} seconds.`);
      if (from !== undefined && !Number.isFinite(from)) wrong(`a change of weather cannot begin at ${from}.`);
      const all = weatherOf(next, goal), begins = from ?? played;
      if (same(all, goal) && same([...around], [...goalAround]) && (log.length === 0 || begins >= log[log.length - 1].from)) return weather;
      while (log.length && log[log.length - 1].from >= begins) log.pop();
      const now = at(begins), dir = now.wind.from * RAD, to = standing(all, around), rising = log.length ? log[log.length - 1].next.storms : [];
      // A storm that is there already stays the same one, where it is by now: and if it was on its way out it comes to rest little by little.
      const storms = to.storms.map((one): StormStands => {
        const is = now.storms.find((o) => sameStorm(o, one)) ?? rising.find((o) => sameStorm(o, one)), was = is?.leaves && at(begins - 0.01).storms.find((o) => sameStorm(o, one));
        return is ? { ...one, x: is.x, z: is.z, stays: true, runs: was ? [(is.x - was.x) * 50 * over, (is.z - was.z) * 50 * over] : [0, 0] } : one;
      });
      log.push({ from: begins, over, next: { ...to, storms }, axis: headed(now) ? now.axis : all.wind.from, drift: [-Math.cos(dir) * now.wind.speed, -Math.sin(dir) * now.wind.speed] });
      goal = all; goalAround = around; soon = null;
      return weather;
    },
    at,
    changes: (time) => log.some((c) => time >= c.from && time < c.from + c.over),
    ahead(time) {
      if (soon && time < soon.until) return soon.list;
      const left = log.filter((c) => c.from + c.over > time);
      soon = { list: left.flatMap((c) => [0.1, 0.35, 0.65, 0.9, 1].map((s) => at(c.from + s * c.over))), until: left.length ? Math.min(...left.map((c) => c.from + c.over)) : Infinity };
      return soon.list;
    },
    play(time) { if (Number.isFinite(time)) played = time; return at(time); },
    rainAt(x, z, time, y = 0) {
      const now = at(time), rad = now.axis * RAD;
      return sampleRainAt(x, z, { base: now.kind.base, falls: greyNumbers(now.kind, now.coverage)[5], storms: now.storms, wind: [-Math.cos(rad), -Math.sin(rad)] }, y);
    },
  };
  return weather;
}
