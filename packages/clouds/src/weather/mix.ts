// A sky between two skies. Numbers are mixed, never pictures: so half-way is a sky of its own, with clouds that have a shape and a light.
// What stands in a sky swells and shrinks where it is. Nothing that would make it rush off is ever mixed: no scale of a map or a noise, no
// heading of rows that are there, no place of a storm.

import { type CloudKind, type IceSheet, type MiddleSheet, FAIR } from "../forms/kind.ts";
import { MOST_STORMS } from "../forms/solids.ts";
import type { AirChange, CloudWeather, Standing, StormStands, WeatherNow } from "./weather.ts";

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const line = (a: number, b: number, t: number) => (a === b ? a : a + (b - a) * t);
/** For what is told in times as much: half-way between 1 and 4 is 2. */
const times = (a: number, b: number, t: number) => (a === b ? a : a > 0 && b > 0 ? a * (b / a) ** t : line(a, b, t));
/** 0 before `from`, 1 after `to`, and neither begins nor ends with a jerk. */
export const eased = (v: number, from = 0, to = 1) => { const t = clamp((v - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };

/**
 * How much of the sky is cloud under each cover, from 0 to 1 in steps of 0.05: counted on the map (a rim that is no cloud yet left out). A sky
 * is to close evenly, and by its cover it would do nothing for a while and then all at once.
 */
const SHARES: readonly number[] = [0.0127, 0.0202, 0.0305, 0.0447, 0.0636, 0.0875, 0.1179, 0.1548, 0.1991, 0.25, 0.3061, 0.3667, 0.4303, 0.4992, 0.6783, 0.896, 0.9839, 0.9964, 0.9982, 0.9993, 0.9998];
/** (With a little of the cover itself: so it goes up everywhere, and there is a way back.) */
const much = SHARES.map((v, i) => v + 0.03 * i);
const COVER_STEP = 0.05, LAST = much.length - 1;
/** The share of the sky that a cover comes to, 0 to 1. */
export const shareOf = (cover: number) => { const at = clamp(cover / COVER_STEP, 0, LAST), i = Math.min(Math.floor(at), LAST - 1); return line(SHARES[i], SHARES[i + 1], at - i); };
function mixCover(a: number, b: number, t: number): number {
  if (a === b) return a;
  const told = (cover: number) => { const at = clamp(cover / COVER_STEP, 0, LAST), i = Math.min(Math.floor(at), LAST - 1); return line(much[i], much[i + 1], at - i); };
  const want = line(told(a), told(b), t);
  let i = 0;
  while (i < LAST - 1 && much[i + 1] < want) i++;
  return clamp((i + (want - much[i]) / (much[i + 1] - much[i])) * COVER_STEP, Math.min(a, b), Math.max(a, b));
}

/** How far to the second when each counts for as much as there is of it: what is not there has no say in how it looks. */
const byMuch = (a: number, b: number, t: number) => { const to = b * t, from = a * (1 - t); return to + from > 0 ? to / (to + from) : t; };

/**
 * How high they stand and where a lid cuts them off belong together. Mixed one by one, a hill of 16 km under a lid at 4 km (that is how a rain cloud
 * comes to be flat) would on its way from a fair day stand 6 km high with no lid over it. So: how high they are with the lid, and then how far the lid lies over
 * them or they over it.
 */
function mixTops(a: CloudKind, b: CloudKind, t: number): Pick<CloudKind, "tops" | "lid"> {
  if (a.lid === b.lid && a.tops[1] === b.tops[1]) return { lid: a.lid, tops: [line(a.tops[0], b.tops[0], t), a.tops[1]] };
  const high = line(Math.min(a.tops[1], a.lid), Math.min(b.tops[1], b.lid), t), past = times(a.tops[1] / a.lid, b.tops[1] / b.lid, t), low = line(a.tops[0] / a.tops[1], b.tops[0] / b.tops[1], t);
  const top = high * Math.max(past, 1);
  return { tops: [top * low, top], lid: high / Math.min(past, 1) };
}

/** What only a whole sheet has: its steps, its rags, its thin places. On a single cloud they are holes with hard edges. */
const SHEETLY = ["shelves", "shreds", "thins", "under"] as const;
/** `t`: how far to `b`. `sheet`: how far with what only a sheet has. `s`: how far the whole change has come: rain has its own time in it. */
function mixKind(a: CloudKind, b: CloudKind, t: number, sheet: number, s: number): CloudKind {
  if (a === b) return a;
  const all = {} as Record<keyof CloudKind, unknown>;
  for (const k of Object.keys(FAIR) as (keyof CloudKind)[]) if (k !== "tops") all[k] = line(a[k] as number, b[k] as number, t);
  for (const k of SHEETLY) all[k] = line(a[k], b[k], sheet);
  Object.assign(all, mixTops(a, b, t));
  // (A thick sheet holds a twenty-fifth of what a heap does: by equal steps it would all come in the last moment.)
  all.holds = times(a.holds, b.holds, t);
  all.bend = times(a.bend, b.bend, t);
  // (There is no width half-way between rolls and none.)
  all.wave = line(a.wave, b.wave, byMuch(a.rolls, b.rolls, t));
  // It rains only when the sky has closed, and has stopped before it opens.
  all.falls = line(a.falls, b.falls, b.falls > a.falls ? eased(s, 0.45, 1) : eased(s, 0, 0.55));
  return all as unknown as CloudKind;
}

function mixMiddle(a: MiddleSheet, b: MiddleSheet, t: number): MiddleSheet {
  if (a === b) return a;
  const w = byMuch(a.cover, b.cover, t);
  return { cover: line(a.cover, b.cover, t), deep: line(a.deep, b.deep, w), flocks: line(a.flocks, b.flocks, w), high: line(a.high, b.high, w), rows: line(a.rows ?? 0.5, b.rows ?? 0.5, w) };
}
const mixIce = (a: IceSheet, b: IceSheet, t: number): IceSheet =>
  a === b ? a : { fibres: line(a.fibres, b.fibres, t), veil: line(a.veil, b.veil, t), high: line(a.high, b.high, byMuch(a.fibres + a.veil, b.fibres + b.veil, t)) };
const mixAir = (a: AirChange, b: AirChange, t: number): AirChange => (a === b ? a : { haze: times(a.haze, b.haze, t), blue: times(a.blue, b.blue, t) });

const RAD = Math.PI / 180;
/** (As the wind itself: one that turns right round dies down before it blows from the other side.) */
function mixWind(a: CloudWeather["wind"], b: CloudWeather["wind"], t: number): CloudWeather["wind"] {
  if (a.from === b.from) return a.speed === b.speed ? a : { from: a.from, speed: line(a.speed, b.speed, t) };
  const x = line(Math.cos(a.from * RAD) * a.speed, Math.cos(b.from * RAD) * b.speed, t), z = line(Math.sin(a.from * RAD) * a.speed, Math.sin(b.from * RAD) * b.speed, t), speed = Math.hypot(x, z);
  return { from: speed > 1e-6 ? Math.atan2(z, x) / RAD : b.from, speed };
}

export const sameStorm = (a: StormStands, b: StormStands) => a.home[0] === b.home[0] && a.home[1] === b.home[1];

/** Where one has come to that still ran on when it was called back. */
export const resting = (o: StormStands, s: number): StormStands => ({ x: o.x + (o.runs?.[0] ?? 0) * s * (2 - s), z: o.z + (o.runs?.[1] ?? 0) * s * (2 - s), size: o.size, grown: o.grown, home: o.home });

/** Storms rise from nothing where they are to stand; they go by growing less, and the wind takes them along. `gone`: how far it would by now, metres. */
function mixStorms(a: readonly StormStands[], b: readonly StormStands[], s: number, gone: readonly [number, number]): readonly StormStands[] {
  if (a.length === 0 && b.length === 0) return a;
  const all: StormStands[] = [];
  for (const one of a) {
    if (b.some((o) => o.stays && sameStorm(o, one))) continue;
    // (One that was on its way out already goes on as it did.)
    const go = one.leaves ? [0, 0] : gone;
    all.push({ ...one, x: one.x + go[0], z: one.z + go[1], grown: one.grown * (1 - eased(s, 0, 0.95)), leaves: true });
  }
  for (const next of b) {
    // (One that both have stays the same one.)
    const was = next.stays ? a.find((o) => sameStorm(o, next)) : undefined, own = resting(next, s), t = eased(s);
    all.push(was ? { ...own, size: line(was.size, next.size, t), grown: line(was.grown, next.grown, t) } : { ...own, grown: next.grown * (next.stays ? t : eased(s, 0.02, 1)) });
  }
  const there = all.filter((o) => o.grown > 0);
  if (there.length <= MOST_STORMS) return there;
  // (More than can be drawn: the largest stay, and one that is about to lose its place has shrunk to nothing by then.)
  const sorted = [...there].sort((p, q) => q.grown - p.grown), over = sorted[MOST_STORMS].grown;
  return there.filter((o) => sorted.indexOf(o) < MOST_STORMS).map((o) => ({ ...o, grown: o.grown * clamp((o.grown - over) / Math.min(0.25, over), 0, 1) })).filter((o) => o.grown > 0);
}

/** Few clouds have little say in what kind they are, but some. */
const seenOf = (w: Standing) => 0.08 + 0.92 * eased(w.coverage, 0.1, 0.35);

/** How far a sky has closed. Only a sheet can be thick, soft and dark below: a single cloud with that look is a smooth pillar of grey. */
const closedOf = (cover: number, least = 0.64) => eased(cover, least, 0.96);
/** So from single clouds to a sheet the clouds first draw together as what they are, and become the sheet as it closes; and the other way round. */
function byClosing(a: number, b: number, now: number, t: number, least: number, much: number): number {
  const from = closedOf(a, least), by = closedOf(b, least) - from;
  return by === 0 ? t : line(t, clamp((closedOf(now, least) - from) / by, 0, 1), much * Math.min(4 * Math.abs(by), 1));
}

/**
 * So far (`s`, 0 to 1) on the way from `a` to `b`. `axis`: the heading that rolls, rain and storms keep for all of the change. At 0 and 1 it is the one and the
 * other to the last digit (but for storms that stand where they had drifted to).
 */
export function between(a: WeatherNow, b: Standing, s: number, axis: number, gone: readonly [number, number]): WeatherNow {
  const storms = mixStorms(a.storms, b.storms, s, gone);
  if (s <= 0) return { ...a, storms, axis };
  if (s >= 1) return { ...b, storms, axis };
  const t = eased(s), coverage = mixCover(a.coverage, b.coverage, t), kind = byMuch(seenOf(a), seenOf(b), t);
  return {
    coverage, kind: mixKind(a.kind, b.kind, byClosing(a.coverage, b.coverage, coverage, kind, 0.64, 0.8), byClosing(a.coverage, b.coverage, coverage, kind, 0.78, 1), s), middle: mixMiddle(a.middle, b.middle, t), ice: mixIce(a.ice, b.ice, t),
    storms, wind: mixWind(a.wind, b.wind, t), air: mixAir(a.air, b.air, t),
    // (One sees so far as there is little in the air: that is what is mixed.)
    visibility: a.visibility === b.visibility ? a.visibility : 1 / line(1 / a.visibility, 1 / b.visibility, t), axis,
  };
}
