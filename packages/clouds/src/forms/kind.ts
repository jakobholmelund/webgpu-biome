/**
 * A kind of cloud: numbers of one body (forms/domes.ts). None of them is a scale of the map or of a noise: a scale that went over into
 * another would send all the clouds rushing off, while a height or a share that does so lets them grow where they stand.
 */
export interface CloudKind {
  /** How high their flat base lies over the sea, metres. */
  base: number;
  /** How high they stand over it, metres: the lowest and the highest of them. */
  tops: readonly [number, number];
  /** How fast they reach that height from the rim in: 5.5 for heaps, 18 for upright ones. */
  round: number;
  /** What a small one has of its height, 0 to 1, and how far inside its rim a cloud counts as a large one. */
  small: number; full: number;
  /** Whether their flanks are measured to the metre (1), as steep ones have to be, or as fair-weather clouds are (0). */
  exact: number;
  /** A level that cuts their tops off, metres over the base, and over how many metres it bends them. 20000: none. */
  lid: number; bend: number;
  /** How far their lumps stand out, and how much deeper the middle of each hangs, metres. */
  lumps: number; hang: number;
  /** In how many squares of 9 km a tower stands, 0 to 1, up to 5 km high. */
  towers: number;
  /** How far the great bulges of a tower stand out, each a kilometre and a half wide, metres. */
  bulges: number;
  /** Over how many metres the mist at their foot becomes whole cloud. */
  mist: number;
  /** How much of a metre of cloud there is: 1.12 for heaps, half of that for sheets. */
  density: number;
  /** How thick a cloud must be to hold the light that is thrown about in it. */
  holds: number;
  /** What a closing sky leaves of their height. */
  flattens: number;
  /** Drawn out into rolls before the wind: how much, and how wide each is, metres. */
  rolls: number; wave: number;
  /** A sheet that hangs down in wide bellies: how far its base rises between them, and how much lower its top lies where it is thin, metres. */
  shelves: number; thins: number;
  /** Torn shreds under the base: how much of them there is, 0 to 1, and how many metres they have there under the lowest belly. */
  shreds: number; under: number;
  /** How far the air under them lies in their shade, 0 to 1: then the horizon is as grey as they are. */
  gloom: number;
  /** How much rain falls from them, 0 to 1: grey curtains between the base and the land. */
  falls: number;
}

/** No lid. */
const OPEN = 20000;
/** Fair-weather clouds: the numbers all the others are told against. */
const HEAPS: CloudKind = {
  base: 1800, tops: [700, 2300], round: 5.5, small: 0.45, full: 0.16, exact: 0, lid: OPEN, bend: 1, lumps: 330, hang: 0, towers: 0, bulges: 0,
  mist: 400, density: 1.12, holds: 2.03, flattens: 0.55, rolls: 0, wave: 1500,
  shelves: 0, thins: 0, shreds: 0, under: 0, gloom: 0, falls: 0,
};
const kind = (more: Partial<CloudKind>): CloudKind => Object.freeze({ ...HEAPS, ...more });

export const CLOUDS = Object.freeze({
  /** Fair-weather clouds (cumulus). */
  heaps: kind({}),
  /** Towers of cloud with a head like a cauliflower (cumulus congestus). */
  tall: kind({ base: 1100, tops: [600, 2300], towers: 0.6, mist: 250, density: 1.2 }),
  /** A low layer in rolls, with bright seams between them (stratocumulus). */
  rolls: kind({ base: 1200, tops: [1400, 1600], round: 8, exact: 1, lid: 500, bend: 250, lumps: 150, hang: 60, mist: 90, density: 0.7, holds: 0.3, flattens: 1, rolls: 0.14, wave: 1700, shelves: 160, thins: 260, gloom: 0.35 }),
  /** The same, closed (stratocumulus). */
  deck: kind({ base: 850, tops: [2200, 2400], round: 3, small: 0.8, exact: 1, lid: 1300, bend: 250, lumps: 180, hang: 60, mist: 200, density: 0.6, holds: 0.08, flattens: 1, shelves: 460, thins: 900, gloom: 0.6 }),
  /** An even grey sheet (stratus). */
  sheet: kind({ base: 450, tops: [2500, 2500], round: 12, exact: 1, lid: 480, bend: 200, lumps: 40, mist: 300, density: 0.55, holds: 0.6, flattens: 1, shelves: 90, thins: 230, gloom: 0.8 }),
  /** The thick, dark sheet of a rainy day (nimbostratus). */
  rain: kind({ base: 550, tops: [16000, 16000], round: 12, exact: 1, lid: 4000, bend: 450, lumps: 220, mist: 400, density: 0.65, holds: 0.25, flattens: 1, shelves: 550, thins: 3200, shreds: 0.9, under: 350, gloom: 1, falls: 1 }),
});
export const FAIR = CLOUDS.heaps;

import { EXTRA_LONG } from "../sky/numbers.ts";
export { EXTRA_LONG };

/** The sky's numbers for a kind in a frame: `extra.e[20]` on. `EXTRA_LONG`: how many vec4 all of them are, with those every sky has. */
export const KIND_AT = 80;
export const BASE = "extra.e[20].x", DEEP = "extra.e[20].y";
/** The thin sheets: cover, optical depth, how far in flocks, height; and of the ice its height, fibres, veil, and what all of them leave of the sun. */
export const MIDDLE = "extra.e[32]", ROWS = "extra.e[35].z", SWELLS = "extra.e[35].w", ICE = "extra.e[33]";
/** The shaders' names for them. */
export const KIND_WGSL = {
  low: "extra.e[20].z", high: "extra.e[20].w",
  round: "extra.e[21].x", small: "extra.e[21].y", full: "extra.e[21].z", exact: "extra.e[21].w",
  lid: "extra.e[22].x", bend: "extra.e[22].y", lumps: "extra.e[22].z", hang: "extra.e[22].w",
  mist: "extra.e[23].x", holds: "extra.e[23].y", far: "extra.e[23].z",
  level: "extra.e[24].x", shut: "extra.e[24].y", fadeLow: "extra.e[24].z", fadeHigh: "extra.e[24].w",
  shelves: "extra.e[34].x", thins: "extra.e[34].y", shreds: "extra.e[34].z", under: "extra.e[34].w", gloom: "extra.e[35].x", falls: "extra.e[35].y",
  rolls: "extra.e[25].x", wave: "extra.e[25].y", across: "extra.e[25].zw", bulges: "extra.e[26].x", towers: "extra.e[26].y",
};

/** A sheet of cloud halfway up (altocumulus, altostratus): thin, its heaps some 150 m high. */
export interface MiddleSheet {
  /** How much of the sky it takes, 0 to 1, and its optical depth: 2 the sun shines through, 12 it is a pale spot. */
  cover: number; deep: number;
  /** 0 an even sheet, 1 flocks of small heaps. */
  flocks: number;
  /** Metres over the sea. */
  high: number;
  /** How the heaps stand: 0 like cobbles, 1 in rows across the wind that bend slowly. 0.5, as without it: now so, now so. */
  rows?: number;
}
/** Ice, highest of all (cirrus, cirrostratus): fibres (1: a fair day's), and an even veil with a ring round the sun (0 to 1). */
export interface IceSheet { fibres: number; veil: number; high: number }
export const NO_SHEET: MiddleSheet = Object.freeze({ cover: 0, deep: 4, flocks: 1, high: 4200 }), FAIR_ICE: IceSheet = Object.freeze({ fibres: 1, veil: 0, high: 9200 });
export function sheetNumbers(m: MiddleSheet, ice: IceSheet): number[] {
  // (A sheet that has only begun is thin as well: else the first of it would be there at once.)
  return [m.cover, m.deep * Math.min(m.cover * 10, 1), m.flocks, m.high, ice.high, ice.fibres, ice.veil, (1 - m.cover * (1 - 1 / (1 + 0.11 * m.deep)) * 0.95) * (1 - 0.12 * ice.veil)];
}

const step = (a: number, b: number, v: number) => { const t = Math.min(Math.max((v - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

/** From the base to over the highest of them. (Without a leap from kind to kind: heaps and towers have a depth of their own.) */
export function deepOf(k: CloudKind): number {
  const own = Math.max(Math.min(k.tops[1] + 200, k.lid) + 300, 700), low = Math.max(Math.min(k.tops[1] + 200, k.lid) + 200, 2700);
  const deep = low + (own - low) * Math.min(k.exact * 10, 1);
  return deep + Math.max(6200 - deep, 0) * step(0, 0.1, k.towers);
}
/** How far a kind is one that a lid cuts off: 0 heaps, 1 from a lid at 4 km down. A sheet leaves other light to the land than heaps do. */
export const liddedOf = (k: CloudKind) => Math.min(Math.max((1 / k.lid - 1 / OPEN) / (1 / 4000 - 1 / OPEN), 0), 1);

/** What a grey sky has more, `extra.e[34]` on: none of it is in any other, whose shaders are told so (sky/variants.ts). */
export const GREY_AT = 136;
/** How the heaps of the middle sheet stand (ROWS). */
export const ROWS_AT = 142;
/** How much steeper the few low clouds under a middle sheet rise from their rims than the map has them (SWELLS): in so open a sky all of them would be rims. */
export const SWELLS_AT = 143;
export const swellsOf = (m: MiddleSheet, cover: number) => step(0, 0.3, m.cover) * (1 - step(0.08, 0.3, cover));
export const greyNumbers = (k: CloudKind, cover: number) => [k.shelves, k.thins, k.shreds, k.under, k.gloom * step(0.55, 0.85, cover), k.falls * step(0.6, 0.9, cover)];

/** What a kind comes to under a sky covered so far: how high the map must stand to be a cloud, how much of the light is thrown back down. */
export function kindNow(k: CloudKind, cover: number) {
  // (The land under fair-weather clouds is lit as it always was; under a sheet by what comes through it.)
  // (A grey sky that is all but closed is closed.)
  const level = 0.79 - 0.41 * cover - 0.2 * step(0.64, 0.86, cover) - 0.13 * k.gloom * step(0.84, 0.92, cover), closed = step(0.2, 0.85, cover);
  const deep = 0.085 * k.density * Math.max(Math.min(k.lid, k.tops[1]) - 0.375 * k.mist - 80 - k.under - 0.5 * (k.shelves + k.thins), 0), shut = closed * (0.46 + (1 - 1 / (1 + 0.11 * deep) - 0.46) * liddedOf(k));
  return { level, shut, flat: 1 + (k.flattens - 1) * step(0.55, 0.8, cover) };
}

/** As the shaders have them. `wind`: where to it blows. */
export function kindNumbers(k: CloudKind, cover: number, wind: readonly [number, number]): number[] {
  const { level, shut, flat } = kindNow(k, cover), low = Math.max(0.012 + (k.base - 1800) / 93200, 0.002);
  return [
    k.base, deepOf(k), k.tops[0] * flat, k.tops[1] * flat,
    k.round, k.small, k.full, k.exact,
    k.lid, k.bend, k.lumps, k.hang,
    k.mist, k.holds, k.exact * 0.45, 0,
    // (They fade over the horizon where they are as far off as those with a high base: 26 to 93 km.)
    level, shut, low, Math.max(0.068 + (k.base - 1800) / 25700, low + 0.004),
    k.rolls, k.wave, -wind[1], wind[0],
    k.bulges, k.towers,
  ];
}
/** (What stands kilometres above its lid only makes it flatter.) */
const highOf = (m: number, lid: number) => Math.min(m, lid) / 4000 + 0.15 * Math.log(Math.max(m / lid, 1));
/** The same for telling two frames apart: each so that 1 is as much as all the sky's cover. */
export const kindApart = (k: CloudKind) => [k.base / 4000, highOf(k.tops[0], k.lid), highOf(k.tops[1], k.lid), k.round / 20, k.small, k.exact, Math.log(k.lid) / 4, k.lumps / 1500, k.hang / 1500, k.mist / 1500, k.density, k.holds / 2, k.rolls * 3, k.bulges / 1500, k.towers, k.shelves / 1500, k.thins / 4000, k.shreds, k.under / 1500, k.gloom, k.falls];
