// Lays a mountain valley out from a number: first where the walker stands and what the opening picture is of, then the
// land, the water, the summits, the path, the trees and the light to suit that picture. All of it is plain data (`Plan`),
// and `groundOf` reads the land out of it. Metres; east is +x, south +z, and the water stands at y = 0.
// `f` is how far ahead of the walker something is, `r` how far to the right.

import { WEATHERS } from "webgpu-clouds";
import type { Placed, Shape } from "../../grove/layout.ts";
import { clockFace, dateFace, sunAtHour } from "../../grove/hours.ts";
import { treeIn, trunkFor } from "../../studio/edits.ts";
import type { Kept } from "../../studio/kept.ts";
import { SHAPES as LAKE_SHAPES, SPECIES } from "../lakeWood.ts";
import { distanceTo } from "../path.ts";
import { type Bed, type Stone, largeStones, putStone } from "../stones.ts";
import { TAU, between, chance, clamp01, smooth } from "./chance.ts";
import { ACROSS, type Measured, type Seen, UP, look, measure } from "./eye.ts";
import { FLOWERING, type FlowerKind, LEADERS, type Leader, MOUNTAINS, type Mountains, type PlaceEdit, type PlaceWeather, type StoneKind, TREE_KINDS, type TreeKind, numberOf } from "./edits.ts";
import { wayThrough } from "./way.ts";
import { type Season, WOODS, type Woods, dayOf, dealt, woodsOf } from "./woods.ts";

/** What the opening looks at: over a lake, along its shore, down on it from a rise, a small lake in the wood, a slow stream, or a meadow from the wood's edge. */
export const LAYOUTS = ["across", "shore", "high", "tarn", "stream", "edge"] as const;
export type Layout = (typeof LAYOUTS)[number];
export interface Choice {
  seed: number;
  layout?: Layout;
  /** How much of the land the wood takes, and how much of the meadow the flowers (0..1). */
  wood?: number; flowers?: number;
  /** What wood it stands in (woods.ts): "mountain", the lake's spruces, pines and birches, where nothing is said. */
  woods?: Woods;
  /** "june" with its flowers, or "september" with its birches turning; other woods have others besides. */
  season?: Season;
  /** "clear" with the sun well up, or "low", an hour from its rise or its setting. */
  light?: Light;
  /** What stands across the water, and which flowers lead in the meadow. */
  mountains?: Mountains; leader?: Leader | (string & {});
  /** Named weather of webgpu-clouds, and optional crepuscular light shafts. */
  weather?: PlaceWeather; shafts?: boolean;
  /** What was changed in it by hand, in order (edits.ts). */
  edits?: readonly PlaceEdit[];
  /** The visitor's own trees that are planted in it, made and kept in the studio (../../studio/kept.ts). */
  own?: readonly Kept[];
}
/** One of them as a place has it. Its shape comes after the place's own (`shapesOf`). */
export interface OwnTree extends Kept { shape: Shape }
/** So many kinds of the visitor's own a place grows, and so many trees of them. */
export const MOST_OWN = { kinds: 6, trees: 600 };
/** A kept tree as a place plants it, or null where its recipe is none. */
export function ownTree({ name, recipe }: Kept): OwnTree | null {
  const state = treeIn(recipe);
  if (!state?.tree) return null;
  const { id, seed, tree: { shape } } = state, { height, crownRadius, crownBase } = shape;
  return { name, recipe, shape: { id: `own:${recipe}`, species: SPECIES.length, height, crownRadius, crownBase, trunkRadius: trunkFor(id, shape), seed } };
}
/** The trees a plan is dealt from: the mountains' own, or those of the woods it stands in. */
export const dealtShapes = (p: Pick<Plan, "woods">): readonly Shape[] => woodsOf(p.woods)?.shapes ?? LAKE_SHAPES;
/** All shapes a plan's trees are of: those, and after them the visitor's own. */
export const shapesOf = (p: Pick<Plan, "own" | "woods">): readonly Shape[] => (p.own.length ? [...dealtShapes(p), ...p.own.map((o) => o.shape)] : dealtShapes(p));
export { SEASONS, type Season } from "./woods.ts";
export const LIGHTS = ["clear", "low"] as const;
export type Light = (typeof LIGHTS)[number];
type Point = readonly [number, number];
export interface Plan {
  version: 1;
  seed: number; pick: number; layout: Layout; wood: number; flowers: number;
  /** Left out: the mountains' own. `trees[].shape` is a row of `shapesOf`. */
  woods?: Woods;
  /** Which hand the picture leans to: 1 as it is thought out, -1 mirrored. */
  hand: 1 | -1;
  stand: { x: number; z: number; bearing: number; rise: number };
  /** Near and far shore ahead of the stand, how wide its beach is beside the lake's, and the numbers its shore line winds by. */
  water: { near: number; far: number; beach: number; winds: number[]; /** How slantwise the near shore runs. */ slant: number; /** An island out in the lake. */ isle?: { x: number; z: number; long: number; wide: number; turn: number } };
  swells: { x: number; z: number; high: number; wide: number }[];
  roll: number[];
  peaks: { x: number; z: number; share: number; long: number; wide: number; turn: number }[];
  path: Point[];
  /** `id`: a name that stays the same whatever else is changed. */
  trees: { id: string; x: number; z: number; shape: number; scale: number; yaw: number }[];
  /** The visitor's own among them: which they are, and how each is grown. */
  own: OwnTree[];
  drift: { x: number; z: number; long: number; wide: number; turn: number; leads: number }; 
  heads: { x: number; z: number; long: number; wide: number }[];
  stones: { id: string; x: number; z: number; scale: number; /** Its chances' own number, and its shape where that was asked for. */ key: number; kind?: StoneKind }[];
  /** Boulders of the land itself that were taken away, by their names (../stones.ts). */
  taken?: string[];
  /** Flowers sown by hand, or taken out of a patch (0). */
  sown: { kind: FlowerKind; x: number; z: number; r: number; much: number }[];
  /** The day of the year (168 is the middle of June), the hour, and how far the sky is turned. */
  sun: { date: number; clock: number; turn: number };
  sky: { cover: number; seed: number; mist: number; /** The mist was asked for: it lies as thick in the evening as in the morning. */ asked?: true; weather?: PlaceWeather; shafts?: boolean };
  /** From (x, z), toward (x, z), degrees up. */
  views: [number, number, number, number, number][];
  /** The changes that were asked for, and what became of each. */
  edits: PlaceEdit[]; became: { done: boolean; says: string }[];
}

export const SIDE = 384, JUNE = 168, LATITUDE = 45;
/** Which of a set's own leads an address asks for; none, or one of other woods: the number's. */
const leadOf = (of: readonly string[], leader: string | undefined, luck: number) => { const i = leader ? of.indexOf(leader) : -1; return i < 0 ? Math.floor(luck * of.length) : i; };
const RAD = Math.PI / 180, HALF = SIDE / 2, WALK = 126;
/** Hills raised by hand: no higher than this together (m), and no steeper with all that lies under them than one can walk (rise over run). */
const HIGHEST = 16, STEEPEST = 0.58;
/** How nearly two trees of a group that was asked for may stand, beside the radius of both their crowns. */
const APART = 0.52;
/** Whole metres round a spot, the nearest first. */
const ROUND = Array.from({ length: 81 * 81 }, (_, i) => [(i % 81) - 40, Math.floor(i / 81) - 40] as const).filter(([a, b]) => Math.hypot(a, b) <= 40).sort(([a, b], [c, d]) => Math.hypot(a, b) - Math.hypot(c, d));
const rowOf = (shapes: readonly Shape[], id: string) => { const i = shapes.findIndex((s) => s.id === id); if (i < 0) throw new Error(`no shape "${id}"`); return i; };
const PARTS_HERE = ["spruceTall", "spruceYoung", "pineTall", "birchTall", "birchSlim"].map((id) => rowOf(LAKE_SHAPES, id));

/** The first number that may stand in other woods than the mountains' own: those before it are as they were chosen. */
export const WOODS_FROM = 25;
/** The woods a number is dealt where none are asked for: of each eight in a row four are the mountains' own, and each of the others comes once. */
export function woodsFor(seed: number): Woods {
  if (seed < WOODS_FROM) return "mountain";
  const others = WOODS.slice(1), bag: Woods[] = [...others, ...others.map(() => WOODS[0])], n = bag.length, block = Math.floor((seed - WOODS_FROM) / n);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(chance(block, 62, i) * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  return bag[(seed - WOODS_FROM) % n];
}
/** The season a number is dealt where none is asked for. */
export function seasonFor(seed: number, woods?: Woods): Season { const stock = woodsOf(woods), luck = chance(seed, 60); return stock ? dealt(stock, luck) : luck < 0.34 ? "september" : "june"; }
/** Every layout once in each six numbers in a row, in an order of its own. */
export function layoutFor(seed: number): Layout {
  const n = LAYOUTS.length, bag = LAYOUTS.map((_, i) => i), block = Math.floor(seed / n);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(chance(block, 0, i) * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  return LAYOUTS[bag[((seed % n) + n) % n]];
}
/** Whether it is one lake that goes on past the ground that is drawn finely. */
const broad = (layout: Layout) => layout === "across" || layout === "shore" || layout === "high";
const highAt = (clock: number, date: number) => Math.asin(sunAtHour(clock, date, { latitude: LATITUDE, turn: 0 })[1]) / RAD;
/** The hour on another day that has the sun as high as `clock` had it, where by the clock alone it would be about to set there, or gone. */
export function hourLike(clock: number, from: number, to: number): number {
  const was = highAt(clock, from), now = highAt(clock, to);
  if (was < 1 || now > 6 || now >= was) return clock;
  let [a, b] = clock > 13 ? [13, 21.9] : [13, 4.4];
  for (let i = 0; i < 30; i++) { const c = (a + b) / 2; if (highAt(c, to) > was) a = c; else b = c; }
  return Math.round(a * 20) / 20;
}
const winding = (x: number, z: number, p: number) => Math.sin(x * 0.041 + p) * Math.sin(z * 0.047 - p * 1.7) + 0.5 * Math.sin(x * 0.093 - z * 0.071 + p * 2.3);

export interface Ground {
  /** Metres in from the water's edge: positive on land. */
  inland(x: number, z: number): number;
  heightAt(x: number, z: number): number;
  /** Metres in from the path's edge: positive on it. */
  pathAt(x: number, z: number): number;
  /** How far ahead and to the right of the walker a place is, and the other way about. */
  ahead(x: number, z: number): number; aside(x: number, z: number): number;
  at(f: number, r: number): [number, number];
  /** How fast the mountains rise at a place. */
  rise(x: number, z: number): number;
  /** Metres out of the open middle that the wood stands round. */
  outward(x: number, z: number): number;
}

type Land = Pick<Plan, "layout" | "hand" | "stand" | "water" | "swells" | "roll" | "peaks" | "path">;
/** The land of a plan. `grid`: its heights are laid out once and read back, for whoever asks many thousand times. */
export function groundOf(p: Land, grid = false): Ground {
  const { x: sx, z: sz, bearing } = p.stand, m = p.hand, w = p.water, [p0, p1, p2, amp = 0, bend = 0, off = 0] = w.winds, sin = Math.sin(bearing), cos = Math.cos(bearing), lake = broad(p.layout), b = w.beach;
  const ahead = (x: number, z: number) => (x - sx) * sin - (z - sz) * cos, aside = (x: number, z: number) => (x - sx) * cos + (z - sz) * sin, at = (f: number, r: number): [number, number] => [sx + f * sin + r * cos, sz - f * cos + r * sin];
  const wave = (v: number) => amp * Math.sin(v * 0.034 + p0) + 0.42 * amp * Math.sin(v * 0.093 + p1) + 0.7 * Math.sin(v * 0.31 + p2), opposite = (f: number, r: number) => f - w.far - 28 * Math.sin(r * 0.0061 + p1) - 12 * Math.sin(r * 0.021);
  const mainland = ((): Ground["inland"] => {
    if (p.layout === "across" || p.layout === "high") return (x, z) => { const f = ahead(x, z), r = aside(x, z); return Math.max((w.near + 60 * w.slant * Math.tanh(r / 60) + wave(r) - wave(0) + 430 * (Math.max(0, Math.abs(r) - 150) / 520) ** 2 - f) / Math.sqrt(1 + w.slant ** 2), opposite(f, r)); };
    // (The shore runs ahead beside the walker, and then away from the water: the lake lies ahead and to one hand.)
    if (p.layout === "shore") {
      const line = (f: number) => off - bend * smooth(12, 150, f) + 0.6 * (wave(f) - wave(0)) + 0.004 * Math.min(0, f + 10) ** 2;
      return (x, z) => { const f = ahead(x, z), r = aside(x, z) * m, s = (line(f + 2) - line(f - 2)) / 4; return Math.max((line(f) - r) / Math.sqrt(1 + s * s), opposite(f, r), r - 420 - 30 * Math.sin(f * 0.011 + p2)); };
    }
    if (p.layout === "tarn") {
      const deep = (w.far - w.near) / 2, wide = deep * bend;
      return (x, z) => { const u = aside(x, z) - off * m, v = ahead(x, z) - w.near - deep, t = Math.atan2(v / deep, u / wide), out = 1 + 0.1 * Math.sin(2 * t + p0) + 0.07 * Math.sin(3 * t + p1) + 0.03 * Math.sin(7 * t + p2); return (Math.sqrt((u / wide) ** 2 + (v / deep) ** 2) / out - 1) * (deep + (wide - deep) * Math.abs(Math.cos(t))); };
    }
    if (p.layout === "stream") {
      const line = (f: number) => m * (between(off, -6, smooth(10, 95, f)) + 0.02 * Math.min(0, f - 6) ** 2 * smooth(-60, 6, f) + (f < -60 ? -0.4 * (f + 60) : 0)) + amp * Math.sin(f / 34 + p0) * smooth(18, 60, f);
      return (x, z) => { const f = ahead(x, z), s = (line(f + 2) - line(f - 2)) / 4; return Math.abs(aside(x, z) - line(f)) / Math.sqrt(1 + s * s) - bend * (1 + 0.16 * Math.sin(f * 0.21 + p1) + 0.1 * Math.sin(f * 0.53 + p2)); };
    }
    return () => 60;
  })();
  const isle = w.isle, iu = isle ? Math.sin(isle.turn) : 0, iv = isle ? Math.cos(isle.turn) : 0;
  const inland: Ground["inland"] = isle ? (x, z) => {
    const dx = x - isle.x, dz = z - isle.z, far = Math.max(Math.abs(dx), Math.abs(dz)), a = Math.atan2(dz, dx);
    return far > 170 ? mainland(x, z) : Math.max(mainland(x, z), (1 - Math.hypot((dx * iu - dz * iv) / isle.long, (dx * iv + dz * iu) / isle.wide) / (1 + 0.14 * Math.sin(2 * a + p1) + 0.09 * Math.sin(5 * a + p2))) * isle.wide);
  } : mainland;
  const bank = (d: number) => (0.072 * Math.min(d / b, 8) + 0.8 * smooth(6, b < 1 ? 20 : 10.5, d / b)) * (0.45 + 0.55 * b) + 0.016 * Math.max(0, Math.min(d, 60) - 9);
  const reach = p.layout === "tarn" ? w.far : p.layout === "stream" || p.layout === "edge" ? 70 : 0;
  const outward = (x: number, z: number) => { const f = ahead(x, z), r = aside(x, z); return Math.hypot(r, f < 0 ? f : Math.max(0, f - reach)); };
  const [q0, q1] = p.roll, high = p.layout === "high", dStand = inland(sx, sz);
  /** Dry land, before it is made to suit who stands on it. */
  const plain = (x: number, z: number, d: number) => {
    const q = lake ? d : outward(x, z);
    let y = 15 * smooth(58, 190, q) + 24 * smooth(190, 420, q);
    for (const s of p.swells) y += s.high * Math.exp(-((x - s.x) ** 2 + (z - s.z) ** 2) / s.wide ** 2);
    const roll = (0.5 * Math.sin(x * 0.061 + q0) * Math.sin(z * 0.068 - q1) + 0.2 * Math.sin(x * 0.17 + z * 0.11 + q1) + 0.07 * Math.sin(z * 0.43 - x * 0.31)) * smooth(9 * b, 26 * b, d);
    // (The higher a hill, the farther it keeps from the water: its foot is never a bank.)
    return bank(d) + y * smooth(9 * b, 9 * b + 15 + 3.4 * y, d) + roll;
  };
  // The stand is as high as it was wished: on a low mound; or, for the wide view, at the top of a slope that is steepest
  // at the walker's feet and runs out toward the shore. (Over a round brow it would hide itself.)
  const lift = p.stand.rise - plain(sx, sz, dStand);
  const raw = (x: number, z: number) => {
    const d = inland(x, z);
    if (d < 0) return p.layout === "stream" ? -0.13 * Math.min(-d, 6) : -0.082 * Math.min(-d, 8) - (lake ? 6 * smooth(8, 40, -d) : 1.5 * smooth(3, 14, -d)) + 0.03 * Math.sin(x * 0.7 + z * 0.4) * smooth(0, 2, -d);
    return plain(x, z, d) + lift * (high ? clamp01((d - 5) / (dStand - 5)) ** 1.5 : Math.exp(-((x - sx) ** 2 + (z - sz) ** 2) / 256) * smooth(0, Math.min(14, dStand), d));
  };
  let heightAt = raw;
  if (grid) {
    const cell = 0.75, n = SIDE / cell + 1, h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = raw(i * cell - HALF, j * cell - HALF);
    heightAt = (x, z) => {
      if (Math.abs(x) > HALF || Math.abs(z) > HALF) return raw(x, z);
      const u = Math.min(n - 1.0001, (x + HALF) / cell), v = Math.min(n - 1.0001, (z + HALF) / cell), i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, k = j * n + i;
      return (h[k] * (1 - s) + h[k + 1] * s) * (1 - t) + (h[k + n] * (1 - s) + h[k + n + 1] * s) * t;
    };
  }
  const rise = (x: number, z: number) => {
    let k = 0;
    for (const { x: cx, z: cz, share, long, wide, turn } of p.peaks) { const s = Math.sin(turn), c = Math.cos(turn), u = ((x - cx) * s - (z - cz) * c) / long, v = ((x - cx) * c + (z - cz) * s) / wide; k = Math.max(k, share * Math.max(0, 1 - u * u - v * v) ** 1.2); }
    return (0.03 + k) * smooth(330, 620, Math.hypot(x, z)) * (lake ? smooth(4, 120, inland(x, z)) : 1);
  };
  const from = p.path.length > 1 ? distanceTo(p.path) : null;
  return { inland, heightAt, ahead, aside, at, rise, outward, pathAt: (x, z) => (from ? 0.55 + 0.16 * Math.sin(x * 0.9 + z * 0.6) - from(x, z) : -60) };
}

/** One try at a plan. */
export function compose({ seed, layout = layoutFor(seed), woods, wood = 0.5, flowers = 0.5, season = seasonFor(seed, woods), light = chance(seed, 61) < 0.4 ? "low" : "clear", mountains, leader, weather, shafts, edits = [], own: kept = [] }: Choice, pick = 0, moved: { clock?: number; date?: number } = {}): Plan {
  const own = kept.flatMap((k) => ownTree(k) ?? []), shapes = shapesOf({ own, woods });
  /** Other woods play the same five parts, each in more forms than one; where each tree stands is the number's. */
  const stock = woodsOf(woods), SHAPES = stock?.shapes ?? LAKE_SHAPES, shapeOf = (id: string) => rowOf(SHAPES, id), [SPRUCE, YOUNG, PINE, BIRCH, SLIM] = stock ? (["tall", "young", "second", "light", "slim"] as const).map((part) => stock.parts[part][0]) : PARTS_HERE;
  const form = (shape: number, part: number, i: number) => { if (!stock) return shape; const forms = Object.values(stock.parts).find((of) => of[0] === shape)!; return forms[Math.floor(chance(seed, 700 + 64 * pick, part, i) * forms.length)]; };
  /** What becomes of each change, in the order they were asked for. */
  const became: Plan["became"] = edits.map(() => ({ done: false, says: "" })), each = <T,>(name: string, act: (e: T, i: number) => string | { not: string }) => edits.forEach((e, i) => { if (e.do !== name) return; const said = act(e as T, i); became[i] = typeof said === "string" ? { done: true, says: said } : { done: false, says: said.not }; });
  const R = (part: number, i = 0, k = 0) => chance(seed, part + 64 * pick, i, k), of = (a: number, b: number, part: number, i = 0, k = 0) => between(a, b, R(part, i, k));
  const [low, tall] = { across: [1.8, 3.6], shore: [1.6, 3], high: [17, 24], tarn: [2.4, 4.4], stream: [2.2, 3.6], edge: [1.4, 2.6] }[layout], m = R(4) < 0.5 ? -1 : 1, bearing = of(-25, 25, 4, 1) * RAD, h0 = of(low, tall, 1), eye = h0 + 1.68;
  const stand = { x: of(-6, 6, 4, 2), z: of(10, 20, 4, 3), bearing, rise: h0 }, winds = [0, 1, 2].map((i) => R(1, 1, i) * TAU), water: Plan["water"] = { near: 0, far: 0, beach: 1, winds, slant: layout === "across" ? m * of(-0.1, 0.55, 1, 7) : layout === "high" ? m * of(-0.15, 0.3, 1, 7) : 0 };
  // How much of the picture's height the water takes, and from that where its shore lies.
  const strip = (least: number, most: number) => (2 * UP * of(least, most, 1, 2)) / eye;
  if (layout === "across" || layout === "high") { const g = layout === "high" ? strip(0.17, 0.25) : strip(0.1, 0.18); water.far = of(380, 520, 1, 3); water.near = 1 / (g + 1 / water.far); winds.push(of(4, 11, 1, 4)); }
  else if (layout === "shore") { water.far = of(400, 540, 1, 3); winds.push(of(3, 9, 1, 4), of(30, 95, 1, 5), of(8, 13, 1, 6)); }
  else if (layout === "tarn") { const g = strip(0.09, 0.17), long = of(34, 62, 1, 3); water.near = (-long + Math.sqrt(long * long + (4 * long) / g)) / 2; water.far = water.near + long; water.beach = 0.42; winds.push(0, of(1.25, 1.9, 1, 4), of(0, 10, 1, 5)); }
  else if (layout === "stream") { water.beach = 0.32; winds.push(of(7, 16, 1, 4), of(3.4, 5.6, 1, 2), of(10, 16, 1, 3)); }
  each<{ ahead: number; beach?: number }>("shore", (e) => {
    if (layout !== "across" && layout !== "high" && layout !== "tarn") return { not: layout === "shore" ? "this place opens beside its shore; move the start instead" : "there is no lake here whose shore could be moved" };
    const long = water.far - water.near, near = Math.max(layout === "high" ? 2.8 * h0 + 14 : 12, e.ahead);
    water.near = near;
    water.far = layout === "tarn" ? near + long : Math.max(water.far, near + 260);
    water.beach = e.beach ?? water.beach;
    return `the near shore lies ${Math.round(near)} m ahead${near > e.ahead + 0.5 ? ": any nearer, and the way down to it would be a cliff" : ""}`;
  });

  if (broad(layout) && R(14) < 0.5) {
    const f = (layout === "shore" ? 60 : water.near + 34) + of(0, 60, 14, 1), u = (layout === "shore" ? -m * of(0.25, 0.75, 14, 2) : (R(14, 3) < 0.7 ? -m : m) * of(0.12, 0.6, 14, 2)), r = u * ACROSS * f, x = stand.x + f * Math.sin(bearing) + r * Math.cos(bearing), z = stand.z - f * Math.cos(bearing) + r * Math.sin(bearing);
    if (Math.max(Math.abs(x), Math.abs(z)) < 168) water.isle = { x, z, long: of(13, 26, 14, 4), wide: of(8, 13, 14, 5), turn: bearing + TAU / 4 + of(-0.4, 0.4, 14, 6) };
  }

  // ---- The summits: one, two that stand together, a wall, or three ----
  const peaks: Plan["peaks"] = [], summit = (u: number, away: number, share: number, long: number, wide: number, turn: number) => { const a = bearing + Math.atan(u * ACROSS); peaks.push({ x: stand.x + Math.sin(a) * away, z: stand.z - Math.cos(a) * away, share, long, wide, turn }); };
  const kind = mountains ? MOUNTAINS.indexOf(mountains) : Math.floor(R(3) * 4), main = of(-0.42, 0.42, 3, 1), other = main > 0 ? -1 : 1;
  if (kind === 0) { summit(main, of(900, 1040, 3, 2), 1, of(300, 380, 3, 3), of(230, 290, 3, 4), R(3, 5) * 3.1); summit(main + other * of(0.75, 1.05, 3, 6), 1180, of(0.3, 0.5, 3, 7), 380, 220, R(3, 8) * 3.1); }
  else if (kind === 1) { summit(main, of(930, 1050, 3, 2), 1, 260, 200, R(3, 5) * 3.1); summit(main + other * of(0.3, 0.42, 3, 6), of(980, 1100, 3, 3), of(0.75, 0.92, 3, 7), 280, 200, R(3, 8) * 3.1); summit(-main + other * 0.5, 1190, of(0.3, 0.55, 3, 9), 320, 200, R(3, 10) * 3.1); }
  else if (kind === 2) { const lie = -bearing + of(-0.35, 0.35, 3, 5); summit(main * 0.5, of(1000, 1100, 3, 2), 0.92, 760, of(200, 250, 3, 4), Math.PI / 2 + bearing + lie * 0.4); summit(main, 1040, 1, 260, 220, R(3, 6) * 3.1); }
  else { summit(main, of(950, 1090, 3, 2), 1, 300, 210, R(3, 5) * 3.1); summit(main + other * of(0.42, 0.7, 3, 6), of(960, 1110, 3, 3), of(0.55, 0.8, 3, 7), 300, 210, R(3, 8) * 3.1); summit(main - other * of(0.5, 0.8, 3, 9), 1060, of(0.35, 0.65, 3, 10), 290, 200, R(3, 11) * 3.1); }
  for (const s of [-1, 1]) { const a = bearing + s * of(1.12, 1.5, 3, 12, s + 1); peaks.push({ x: Math.sin(a) * 1050, z: -Math.cos(a) * 1050, share: of(0.35, 0.72, 3, 13, s + 1), long: 440, wide: 300, turn: a + 1.5 }); }

  // ---- Swells of the land, on one hand near and on the other farther, one behind the water ----
  const land: Land = { layout, hand: m, stand, water, swells: [], roll: [R(2, 9) * TAU, R(2, 10) * TAU], peaks, path: [] }, flat = groundOf(land), { at, inland } = flat;
  const swell = (f: number, r: number, i: number, high: number) => { const [x, z] = at(f, r); land.swells.push({ x, z, high, wide: of(17, 30, 2, i, 3) }); };
  swell(of(26, 70, 2, 0), m * of(36, 64, 2, 0, 1), 0, of(2.5, 6.5, 2, 0, 2));
  swell(of(50, 110, 2, 1), -m * of(40, 76, 2, 1, 1), 1, of(2, 6, 2, 1, 2));
  if (!broad(layout)) swell((water.far || 70) + of(24, 50, 2, 2), of(-40, 40, 2, 2, 1), 2, of(4, 9, 2, 2, 2));
  swell(-of(30, 70, 2, 3), of(-40, 40, 2, 3, 1), 3, of(2, 6, 2, 3, 2));

  // The hills raised by hand come last among the swells, and are judged with all that lies under them.
  const dealt = land.swells.length, hills: { i: number; x: number; z: number; high: number; wide: number }[] = [], spotAt = (e: { ahead: number; right: number }, good: (x: number, z: number) => boolean) => { for (const [a, b] of ROUND) { const f = Math.round(e.ahead) + a, r = Math.round(e.right) + b; if (good(...at(f, r))) return `ahead ${f}, right ${r}`; } return ""; };
  /** The nearest spot in whole metres, as it is told and asked for again, where that would be done. */
  const instead = (e: { ahead: number; right: number }, good: (x: number, z: number) => boolean) => { const p = spotAt(e, good); return p && `; the nearest good spot is ${p}`; };
  each<{ ahead: number; right: number; high: number; across: number }>("hill", (e, i) => {
    const [x, z] = at(e.ahead, e.right), wide = e.across / 2.6, before = groundOf(land), within = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) <= HALF - 12;
    /** How much of what was asked for the land bears there: less where it is steep or high already. */
    const borne = (x: number, z: number) => {
      const seen: [number, number, number, number, number, number][] = [];
      for (let q = 0; q < 9; q++) for (let k = 0; k < (q ? 20 : 1); k++) {
        const a = (k / 20) * TAU, px = x + Math.sin(a) * q * 0.22 * wide, pz = z + Math.cos(a) * q * 0.22 * wide, slope = (s: { x: number; z: number; high: number; wide: number }) => { const y = s.high * Math.exp(-((px - s.x) ** 2 + (pz - s.z) ** 2) / s.wide ** 2); return [y, (-2 * (px - s.x) * y) / s.wide ** 2, (-2 * (pz - s.z) * y) / s.wide ** 2]; };
        let there = 0, gx = 0, gz = 0;
        for (const [n, s] of land.swells.entries()) { const [y, u, v] = slope(s); gx += u; gz += v; if (n >= dealt) there += y; }
        const [y, u, v] = slope({ x, z, high: e.high, wide });
        seen.push([there, gx, gz, y, u, v]);
      }
      let least = 0, most = 1;
      const fits = (k: number) => seen.every(([there, gx, gz, y, u, v]) => there + k * y <= HIGHEST + 0.01 && (Math.hypot(gx + k * u, gz + k * v) <= STEEPEST || k * Math.hypot(u, v) < 0.01));
      if (fits(1)) return e.high;
      for (let n = 0; n < 12; n++) { const k = (least + most) / 2; if (fits(k)) least = k; else most = k; }
      return e.high * least;
    };
    /** How much higher the land there would be: near the water it hardly rises, or its foot would be a bank. */
    const gain = (x: number, z: number, high: number) => groundOf({ ...land, swells: [...land.swells, { x, z, high, wide }] }).heightAt(x, z) - before.heightAt(x, z);
    const rises = (x: number, z: number, share: number) => { if (!within(x, z) || inland(x, z) < 9 * water.beach + 2) return false; const high = borne(x, z); return high > 0.4 && gain(x, z, high) >= share * high; };
    const better = () => instead(e, (x, z) => rises(x, z, 0.7)) || instead(e, (x, z) => rises(x, z, 0.25));
    if (!within(x, z)) return { not: `that is outside the land one can walk on${better()}` };
    if (inland(x, z) < 0) return { not: `that is in the water${better()}` };
    if (!rises(x, z, 0.25)) return { not: `${borne(x, z) > 0.4 ? "that is so near the water that a hill there would be a bank" : "the land there is as high or as steep already as one can walk"}${better()}` };
    const high = borne(x, z), real = gain(x, z, high), there = hills.reduce((y, h) => y + h.high * Math.exp(-((x - h.x) ** 2 + (z - h.z) ** 2) / h.wide ** 2), 0), wet = real < 0.8 * high ? spotAt(e, (x, z) => rises(x, z, 0.8)) : "";
    land.swells.push({ x, z, high, wide });
    hills.push({ i, x, z, high, wide });
    // (Who stands on its foot or its top is lifted with it.)
    if (layout !== "high") stand.rise += high * Math.exp(-((stand.x - x) ** 2 + (stand.z - z) ** 2) / wide ** 2);
    return `a hill ${real.toFixed(1)} m high${there > 0.5 ? `, on one that was raised there before: ${(there + real).toFixed(1)} m in all` : ""}${high < e.high - 0.05 ? `: no higher, or at ${Math.round(e.across)} m across it would be too steep or too high` : ""}${real < 0.8 * high ? `; so near the water it rises no more${wet && `, at ${wet} it would`}` : ""}`;
  });

  // ---- The path: from behind, past the walker on one hand, to the water or the wood, and on out of sight ----
  const drifts = R(8) < 0.7 ? m : -m, hand = layout === "stream" || layout === "shore" ? -m : -drifts, dry = 3.6 * Math.max(0.75, water.beach), clip = ([x, z]: Point): Point => [Math.min(108, Math.max(-108, x)), Math.min(108, Math.max(-108, z))];
  const solid = groundOf(land), even = hills.length ? groundOf({ ...land, stand: { ...stand, rise: h0 }, swells: land.swells.slice(0, dealt) }) : solid, tarn = layout === "tarn" ? { deep: (water.far - water.near) / 2, wide: ((water.far - water.near) / 2) * winds[4] } : null;
  // (A place to pass by that lies in the water is drawn back to the walker until it is well on land.)
  const ashore = ([x, z]: Point): Point => { for (let i = 0; i < 40 && inland(x, z) < dry + 2.5; i++) { x += (stand.x - x) * 0.06; z += (stand.z - z) * 0.06; } return [x, z]; };
  const stops: Point[] = [at(-96, hand * of(6, 40, 9)), at(-1.5, hand * of(2, 2.8, 9, 1)), ...((): Point[] => {
    if (layout === "tarn") return [at(water.near + tarn!.deep, hand * (tarn!.wide + 9)), at(water.far + 16, hand * 8), at(water.far + 70, -hand * 20)];
    if (layout === "stream") return [at(26, hand * of(3, 9, 9, 2)), at(62, hand * of(12, 24, 9, 3)), at(112, hand * of(16, 40, 9, 4))];
    if (layout === "edge") return [at(24, hand * of(-2, 6, 9, 2)), at(56, hand * of(-14, 4, 9, 3)), at(112, hand * of(-10, 24, 9, 4))];
    if (layout === "shore") return [at(28, -m * 3), at(70, -m * (winds[4] * smooth(12, 150, 70) + 2)), at(120, -m * (winds[4] + 6))];
    const down = Math.min(water.near - 9, 40);
    return [at(down, hand * of(5, 13, 9, 2)), at(water.near - of(9, 14, 9, 3), hand * 52), at(water.near - 24, hand * 112)];
  })()].map(clip).map(ashore);
  const way = (through: Point[], on: Ground) => (wayThrough(through, on.heightAt, (x, z) => inland(x, z) >= dry, layout === "high" ? 0.2 : 0.09) ?? []) as Point[];
  /** What the hills by hand have done to the path, by their place in the list. */
  let trodden = new Map<number, string>();
  // The path goes as it would without the hills raised by hand, up and over them; only where one is too steep for it, it goes round that one.
  const laid = (through: Point[]): Point[] => {
    const line = way(through, even), out: Point[] = [], up = ([x, z]: Point) => solid.heightAt(x, z) - even.heightAt(x, z);
    trodden = new Map();
    for (let i = 0; i < line.length; i++) {
      let j = i;
      while (j < line.length && up(line[j]) > 0.25) j++;
      if (j === i) { out.push(line[i]); continue; }
      const on = line.slice(i, j), top = on.reduce((a, b) => (up(b) > up(a) ? b : a)), hill = hills.reduce((a, b) => { const [p, q] = [a, b].map((h) => h.high * Math.exp(-((top[0] - h.x) ** 2 + (top[1] - h.z) ** 2) / h.wide ** 2)); return q > p ? b : a; });
      const steep = on.some((p, k) => { const q = on[Math.min(on.length - 1, k + 3)], run = Math.hypot(q[0] - p[0], q[1] - p[1]); return run > 1 && Math.abs(solid.heightAt(...q) - solid.heightAt(...p)) / run > 0.26; });
      const round = steep ? way([line[Math.max(0, i - 1)], line[Math.min(line.length - 1, j)]], solid) : [];
      if (round.length) trodden.set(hill.i, "; the path goes round it now"); else if (up(top) > 0.8) trodden.set(hill.i, "; the path goes over it");
      out.push(...(round.length ? round.slice(1, -1) : on));
      i = j - 1;
    }
    return out;
  };
  land.path = laid(stops);
  each<{ points?: Point[] }>("path", ({ points = [] }) => {
    if (points.length < 2) { land.path = []; return "no path"; }
    const was = trodden, line = laid(points.map(([f, r]) => ashore(clip(at(f, r)))));
    if (!line.length) { trodden = was; return { not: "no dry way leads through those points" }; }
    land.path = line;
    return "the path goes that way";
  });
  if (land.path.length) for (const [i, said] of trodden) became[i].says += said;
  const ground = groundOf(land), { pathAt, heightAt } = ground;

  // ---- Trees ----
  const trees: Plan["trees"] = [], near = new Map<number, Plan["trees"]>(), key = (x: number, z: number) => Math.floor(x / 12) * 4096 + Math.floor(z / 12), radius = (shape: number, scale: number) => shapes[shape].crownRadius * scale;
  const free = (x: number, z: number, r: number, close = 0.5) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (near.get(key(x + a * 12, z + b * 12))?.some((t) => Math.hypot(t.x - x, t.z - z) < close * (r + radius(t.shape, t.scale)))) return false; return true; };
  const wild = (shape: number) => (stock ? SHAPES[shape].id.startsWith("spruce") : shape === SPRUCE || shape === YOUNG);
  // (A spruce's shoots do not bear a close look yet: none stands by the walker as the place opens.)
  const may = (x: number, z: number) => inland(x, z) > 3 * Math.max(0.6, water.beach) + 0.6 && pathAt(x, z) < -1.5 && Math.hypot(x - stand.x, z - stand.z) > 5.5;
  const put = (id: string, x: number, z: number, as: number, scale: number, yaw: number) => { const close = wild(as) && Math.hypot(x - stand.x, z - stand.z) < 22, shape = close ? (yaw < TAU / 2 ? PINE : BIRCH) : as, t = { id, x, z, shape, scale, yaw }, k = key(x, z); trees.push(t); (near.get(k) ?? near.set(k, []).get(k)!).push(t); };
  /** A few that belong together, the tallest in the middle: ahead `f`, at `u` of the picture's half width. */
  const group = (f: number, u: number, many: number, shape: number, part: number, size = 1) => {
    for (let i = 0, left = many; i < many * 6 && left > 0; i++) {
      const a = R(6, part, i) * TAU, out = i ? of(2.6, 5 + many, 6, part + 50, i) : 0, [x, z] = at(f + Math.cos(a) * out, u * ACROSS * f + Math.sin(a) * out), kin = R(6, part + 100, i), as = i === 0 ? shape : kin < 0.34 ? YOUNG : kin < 0.5 ? (shape === BIRCH ? SPRUCE : BIRCH) : shape, s = form(as, part, i), scale = (i === 0 ? 1.04 : of(0.6, 0.95, 6, part + 150, i)) * (as === YOUNG ? 1.1 : size);
      if (!may(x, z) || !free(x, z, radius(s, scale), 0.42)) continue;
      put(`g${part}.${i}`, x, z, s, scale, R(6, part + 200, i) * TAU);
      left--;
    }
  };
  /** One close by whose top touches the picture's upper edge. */
  const frame = (f: number, u: number, shape: number, reach: number) => { const [x, z] = at(f, u * ACROSS * f); if (may(x, z)) put("front", x, z, shape, Math.min(1.15, Math.max(0.5, (UP * f * reach + eye - heightAt(x, z)) / shapes[shape].height)), R(5, 9) * TAU); };
  const lone = form([SLIM, PINE, PINE, BIRCH][Math.floor(R(5, 10) * 4)], 20, 0), framed = R(5, 11);
  if (layout === "tarn") {
    if (framed < 0.75) frame(of(10, 17, 5), -m * of(0.6, 0.86, 5, 1), lone, of(0.85, 1.25, 5, 2));
    group(of(water.near + 4, water.far, 5, 3), m * of(0.72, 1, 5, 4), 3 + Math.floor(R(5, 5) * 3), R(5, 6) < 0.4 ? BIRCH : SPRUCE, 1);
    group(water.far + 5, -m * of(0.1, 0.4, 5, 7), 2 + Math.floor(R(5, 8) * 3), R(5, 12) < 0.5 ? BIRCH : SPRUCE, 2);
  } else if (layout === "edge") {
    // (Trunks of the wood one stands in: more on one hand than on the other, never a gate.)
    const two = m, heavy = R(5, 1) < 0.7 ? PINE : BIRCH, post = (f: number, u: number, i: number) => { const [x, z] = at(f, u * ACROSS * f); if (may(x, z)) put(`post${i}`, x, z, form(heavy, 21, i), of(0.86, 1.12, 5, 20, i), R(5, 21, i) * TAU); };
    post(of(6.5, 9, 5, 2), two * of(0.72, 0.9, 5, 3), 0);
    post(of(11, 17, 5, 4), two * of(0.38, 0.62, 5, 5), 1);
    if (R(5, 6) < 0.55) post(of(15, 25, 5, 7), -two * of(0.62, 0.92, 5, 8), 2);
    group(of(42, 70, 5, 13), -m * of(0.1, 0.5, 5, 14), 3 + Math.floor(R(5, 15) * 4), R(5, 16) < 0.5 ? BIRCH : SPRUCE, 1);
  } else if (layout === "stream") {
    group(of(24, 42, 5, 2), -m * of(0.45, 0.8, 5, 3), 4, R(5, 4) < 0.45 ? BIRCH : SPRUCE, 1);
    group(of(58, 88, 5, 5), m * of(0.25, 0.6, 5, 6), 4, SPRUCE, 2);
    if (framed < 0.3) frame(of(11, 16, 5), m * of(0.7, 0.9, 5, 1), lone, 1.1);
  } else if (layout === "shore") {
    for (let i = 0; i < 4; i++) group(of(24, 40, 5, i) * (1 + i * 0.75), -m * of(0.4, 0.75, 5, i + 4) * (1 - i * 0.1), 2 + Math.floor(R(5, i + 8) * 4), R(5, i + 12) < 0.35 ? BIRCH : SPRUCE, i + 1);
    if (framed < 0.35) frame(of(11, 16, 5, 20), -m * of(0.6, 0.85, 5, 21), lone, 1.1);
  } else if (layout === "high") {
    // (On the slope below, so that one looks over their tops: a wood on one hand, a few on the other.)
    for (let i = 0; i < 3; i++) group(of(30, 44, 5, 2, i) + i * 13, m * of(0.42, 0.78, 5, 3, i), 5, i === 1 && R(5, 7) < 0.5 ? BIRCH : SPRUCE, 1 + i, 0.86);
    group(of(46, 72, 5, 4), -m * of(0.3, 0.7, 5, 5), 3 + Math.floor(R(5, 6) * 4), R(5, 7) < 0.5 ? BIRCH : PINE, 5, 0.8);
    if (framed < 0.4) frame(of(11, 17, 5), -m * of(0.66, 0.88, 5, 1), lone, 1.15);
  } else {
    if (framed < 0.45) group(Math.max(24, water.near * of(0.6, 0.85, 5, 2)), m * of(0.5, 0.86, 5, 3), 4, SPRUCE, 1);
    else frame(of(11, 17, 5), m * of(0.62, 0.86, 5, 1), lone, of(0.9, 1.2, 5, 4));
    if (R(5, 5) < 0.4) group(water.near * 0.9, -m * of(0.6, 0.95, 5, 6), 3, BIRCH, 2);
  }
  if (water.isle) for (let i = 0; i < 26; i++) {
    const { x, z, long, wide, turn } = water.isle, a = R(15, i) * TAU, q = 0.7 * Math.sqrt(R(15, i, 1)), u = Math.cos(a) * q * long, v = Math.sin(a) * q * wide, px = x + u * Math.sin(turn) + v * Math.cos(turn), pz = z - u * Math.cos(turn) + v * Math.sin(turn), k = R(15, i, 2), shape = form(k < 0.5 ? SPRUCE : k < 0.72 ? PINE : k < 0.86 ? BIRCH : YOUNG, 22, i), scale = of(0.5, 0.86, 15, i, 3);
    if (may(px, pz) && free(px, pz, radius(shape, scale), 0.4)) put(`isle${i}`, px, pz, shape, scale, R(15, i, 4) * TAU);
  }
  // The wood: thinner toward its edge, which comes forward in tongues and stands open where one looks out.
  const E = { across: 62, shore: 34, high: 66, tarn: 46, stream: 44, edge: 42 }[layout] * between(1.45, 0.55, wood), clear = { across: water.near, high: water.near, shore: 170, tarn: water.far, stream: 95, edge: 78 }[layout], middle = layout === "shore" ? m * 0.12 : of(-0.12, 0.12, 7, 1), open = of(0.24, 0.42, 7, 2), birches = of(0.08, 0.45, 7, 3), pines = of(0.05, 0.3, 7, 4);
  const gaps = Array.from({ length: 2 }, (_, i) => ({ a: (i ? 1 : -1) * of(0.12, 0.6, 7, 5, i), half: of(0.05, 0.12, 7, 6, i) })), wanted: { x: number; z: number; w: number; u: number; c: number }[] = [], step = 4.6, rows = Math.floor(372 / step);
  for (let j = 0; j < rows; j++) for (let i = 0; i < rows; i++) {
    const c = j * 128 + i, x = -186 + (i + R(10, c)) * step, z = -186 + (j + R(10, c, 1)) * step;
    if (!may(x, z)) continue;
    const f = ground.ahead(x, z), r = ground.aside(x, z), far = Math.hypot(f, r), a = Math.atan2(r, f), out = Math.abs(a - middle);
    if (water.isle && Math.hypot(x - water.isle.x, z - water.isle.z) < water.isle.long + 6) continue;
    const seen = (1 - smooth(open, open + 0.12, out)) * (1 - smooth(clear, clear + 16, far)), gap = layout === "tarn" || layout === "edge" || layout === "stream" ? Math.max(...gaps.map((g) => 1 - smooth(g.half, g.half + 0.05, Math.abs(a - g.a)))) * (1 - smooth(170, 200, far)) : 0;
    const q = layout === "across" ? inland(x, z) + Math.max(0, Math.abs(r) - 70) * 0.5 : layout === "shore" ? inland(x, z) : layout === "high" ? Math.hypot(r * 0.9, Math.min(0, f)) : layout === "edge" && f < 4 ? 90 : ground.outward(x, z) * (layout === "tarn" && f > water.far ? 2.2 : 1);
    const w = smooth(E - 16, E + 22, q + 17 * winding(x * 0.7, z * 0.7, winds[0]) + 8 * winding(x * 2.1, z * 2.1, winds[1])) * (1 - seen) * (1 - 0.92 * gap) * 0.97, u = R(10, c, 2);
    if (u < w) wanted.push({ x, z, w, u, c });
  }
  wanted.sort((a, b) => a.u - b.u || a.c - b.c);
  const most = Math.round(between(480, 1240, wood));
  for (const t of wanted) {
    if (trees.length >= most) break;
    const patch = winding(t.x * 0.8 + 90, t.z * 0.8, winds[2]), rim = 1 - smooth(0.35, 0.9, t.w), k = R(10, t.c, 4), young = R(10, t.c, 3) < 0.16 + 0.3 * rim, birch = birches * (0.5 + 0.9 * rim) + 0.5 * smooth(0.5, 1.1, patch), shape = form(young ? YOUNG : k < birch ? (R(10, t.c, 6) < 0.35 ? SLIM : BIRCH) : k < birch + pines ? PINE : SPRUCE, 23, t.c), scale = young ? of(0.55, 1.25, 10, t.c, 5) : of(0.72, 1.14, 10, t.c, 5);
    if (free(t.x, t.z, radius(shape, scale))) put(`w${t.c}`, t.x, t.z, shape, scale, R(10, t.c, 7) * TAU);
  }

  // ---- Flowers, rocks, light ----
  const length = of(17, 26, 8, 1), [dx, dz] = at(length * 0.72, drifts * length * 0.2), drift = { x: dx, z: dz, long: length, wide: of(6, 10.5, 8, 2), turn: bearing + drifts * of(-0.5, 0.1, 8, 3), leads: stock ? leadOf(Object.keys(stock.leads), leader, R(8, 4)) : leader ? LEADERS.indexOf(leader as Leader) : Math.floor(R(8, 4) * 5) };
  const heads: Plan["heads"] = [], waterside = (r: number) => { for (let f = 4; f < 130; f += 1) { const [x, z] = at(f, r); if (inland(x, z) < 1) return [x, z] as const; } return null; };
  if (layout !== "edge") for (const [i, s] of [drifts, -drifts].entries()) { const there = R(11, i) < (i ? 0.55 : 0.85) ? waterside(s * of(12, 34, 11, i, 1)) : null; if (there) heads.push({ x: there[0], z: there[1], long: of(7, 12, 11, i, 2) * (broad(layout) ? 1 : 0.6), wide: of(6, 9, 11, i, 3) * (broad(layout) ? 1 : 0.6) }); }
  const stones: Plan["stones"] = [];
  for (let i = 0; i < 5; i++) { const f = of(7, 15, 11, 10, i) * (1 + i * 0.55), [x, z] = at(f, (i % 2 ? -1 : 1) * -drifts * of(0.4, 0.82, 11, 11, i) * ACROSS * f); if (R(11, 12, i) < 0.7 && inland(x, z) > 5 * water.beach && pathAt(x, z) < -1.6 && free(x, z, 0.5)) stones.push({ id: `s${i}`, x, z, scale: of(0.55, 1.5, 11, 13, i), key: stones.length }); }
  const off = { across: [75, 112], shore: [60, 105], high: [70, 112], tarn: [48, 80], stream: [70, 112], edge: [36, 64] }[layout], side = layout === "edge" ? -m : R(12) < 0.6 ? m : -m, wantedSun = bearing + side * of(off[0], off[1], 12, 1) * RAD, evening = R(12, 2) < 0.5, dim = light === "low", date = season === "june" ? JUNE : dayOf(season, R(12, 4), stock), up = Math.sin((dim ? of(8, 14, 12, 3) : of(15, 34, 12, 3)) * RAD);
  let [a, b] = evening ? [13, 21] : [13, 4.6];
  for (let i = 0; i < 30; i++) { const c = (a + b) / 2; if (sunAtHour(c, date, { latitude: LATITUDE, turn: 0 })[1] > up) a = c; else b = c; }
  const turned = (clock: number, date: number, toward: number) => { const there = sunAtHour(clock, date, { latitude: LATITUDE, turn: 0 }); return (((toward - Math.atan2(there[0], -there[2])) / RAD + 540) % 360 + 360) % 360 - 180; }, clock = Math.round(a * 20) / 20, sun = { date, clock, turn: turned(clock, date, wantedSun) };
  const sky: Plan["sky"] = { cover: weather ? WEATHERS[weather].coverage : of(0.28, 0.62, 13), seed: Math.floor(R(13, 1) * 1000), mist: (layout === "tarn" || layout === "stream" ? 0.5 : 0.12) + (dim && !evening ? 0.45 : 0), ...(weather ? { weather } : {}), ...(shafts ? { shafts: true } : {}) };

  // ---- Where it is worth standing ----
  const clearOf = (x: number, z: number) => trees.every((t) => Math.hypot(t.x - x, t.z - z) > shapes[t.shape].trunkRadius * t.scale + 0.9) && stones.every((s) => Math.hypot(s.x - x, s.z - z) > 2.2 * s.scale + 0.8), ok = (x: number, z: number) => inland(x, z) > 0.5 && Math.max(Math.abs(x), Math.abs(z)) < WALK - 4 && clearOf(x, z);
  const views: Plan["views"] = [], first = at(60, 0), pitch = { across: 0, shore: 0, high: -4.5, tarn: 0, stream: -1, edge: 2 }[layout];
  views.push([stand.x, stand.z, first[0], first[1], pitch]);
  const view = (x: number, z: number, tx: number, tz: number, up: number) => { for (let i = 0; i < 40; i++) { const a = i * 2.4, q = i * 0.22, [px, pz] = [x + Math.cos(a) * q, z + Math.sin(a) * q]; if (ok(px, pz)) return void views.push([px, pz, tx, tz, up]); } };
  const top = peaks[0], shoreAt = layout === "edge" ? at(38, 4 * m) : (waterside(-drifts * 9) ?? at(30, 0)), towardTop = (x: number, z: number, u: number): Point => { const a = Math.atan2(top.x - x, -(top.z - z)) + u; return [x + Math.sin(a) * 60, z - Math.cos(a) * 60]; };
  view(shoreAt[0], shoreAt[1], ...towardTop(shoreAt[0], shoreAt[1], 0.35 * m), 1);
  view(drift.x, drift.z, ...towardTop(drift.x, drift.z, -0.25 * drifts), 0);
  const line = land.path.filter(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) < WALK - 6), on = (share: number) => Math.min(line.length - 8, Math.floor(line.length * share));
  if (line.length > 20) for (const share of [0.12, 0.62, 0.85]) { const k = on(share), [x, z] = line[k], [tx, tz] = line[k + 7]; view(x, z, x + (tx - x) * 6, z + (tz - z) * 6, 0); }
  for (let i = 0; i < 12 && views.length < 6; i++) { const [x, z] = at(-30 + 9 * i, 20 * (i % 2 ? 1 : -1)), [tx, tz] = at(200, 0); view(x, z, tx, tz, 0); }

  // ---- What was changed by hand. All else is dealt before this and stays as it was: a tree more here moves none elsewhere ----
  const sown: Plan["sown"] = [], taken: string[] = [], from = { f: (x: number, z: number) => Math.round(ground.ahead(x, z)), r: (x: number, z: number) => Math.round(ground.aside(x, z)) };
  /** The spot nearest to a place that is good, within `most` metres of it. */
  const nearest = (x: number, z: number, good: (x: number, z: number) => boolean, most: number): Point | null => { for (let q = 0; q <= most; q += q < 6 ? 0.5 : 1.5) for (let i = 0, n = Math.max(1, Math.round(q * 5)); i < n; i++) { const a = (i / n) * TAU, px = x + Math.sin(a) * q, pz = z - Math.cos(a) * q; if (good(px, pz)) return [px, pz]; } return null; };
  const where = (x: number, z: number) => (inland(x, z) < 0.8 ? "that is in the water" : pathAt(x, z) > -0.9 ? "that is on the path" : Math.max(Math.abs(x), Math.abs(z)) > HALF - 6 ? "that is outside the land one can walk on" : "that is where one stands as the place opens");
  const stands = (x: number, z: number) => inland(x, z) > 0.8 && pathAt(x, z) < -0.9 && Math.max(Math.abs(x), Math.abs(z)) < HALF - 6 && Math.hypot(x - views[0][0], z - views[0][1]) > 2.2;
  const drop = <T,>(list: T[], gone: (t: T) => boolean) => { let n = 0; for (let i = list.length; i--; ) if (gone(list[i])) { list.splice(i, 1); n++; } return n; };
  const round = (e: { ahead: number; right: number }) => at(e.ahead, e.right);
  const by: { [name: string]: (e: any, i: number) => string | { not: string } } = {
    trees(e: { kind: string; ahead: number; right: number; count: number; across: number; size?: number; turn?: number }) {
      const [cx, cz] = round(e), mine = own.findIndex((o) => o.name === e.kind), shape = mine < 0 ? shapeOf(stock ? stock.kinds[e.kind] : TREE_KINDS[e.kind as TreeKind]) : SHAPES.length + mine, no = numberOf("trees", e.kind.toLowerCase(), e.ahead, e.right), set: Plan["trees"] = [], size = e.size ?? (mine < 0 ? 0.95 : 1);
      if (mine >= 0) {
        const there = trees.filter((t) => t.shape >= SHAPES.length), kinds = new Set(there.map((t) => t.shape));
        if (!kinds.has(shape) && kinds.size >= MOST_OWN.kinds) return { not: `a place grows at most ${MOST_OWN.kinds} kinds of one's own, and has them` };
        if (there.length + e.count > MOST_OWN.trees) return { not: `a place holds at most ${MOST_OWN.trees} trees of one's own, and has ${there.length}` };
      }
      if (!stands(cx, cz) && e.count === 1) return { not: where(cx, cz) + instead(e, stands) };
      // (In the circle that was asked for as long as there is room; then a little out of it, so that none grows into another.)
      const tries = e.count * 16;
      let wide = e.across;
      for (let i = 0; i < 2 * tries && set.length < e.count; i++) {
        const a = chance(no, 1, i) * TAU, q = e.count === 1 || i === 0 ? 0 : (Math.sqrt(chance(no, 2, i)) * e.across * Math.max(1, i / tries)) / 2 + Math.max(0, i / tries - 1) * 3, x = cx + Math.cos(a) * q, z = cz + Math.sin(a) * q, scale = size * (set.length ? between(0.62, 0.97, chance(no, 3, i)) : 1), r = radius(shape, scale);
        if (!stands(x, z) || set.some((t) => Math.hypot(t.x - x, t.z - z) < APART * (r + radius(t.shape, t.scale)))) continue;
        set.push({ id: `t${no.toString(36)}.${set.length}`, x, z, shape, scale, yaw: set.length || (e.turn === undefined && mine < 0) ? chance(no, 4, i) * TAU : Math.atan2(views[0][0] - x, views[0][1] - z) - (e.turn ?? 0) * RAD });
        wide = Math.max(wide, 2 * q);
      }
      if (!set.length) return { not: where(cx, cz) + instead(e, stands) };
      const gone = drop(trees, (t) => set.some((s) => s.id === t.id || Math.hypot(t.x - s.x, t.z - s.z) < 0.36 * (radius(t.shape, t.scale) + radius(s.shape, s.scale))));
      trees.push(...set);
      const named = set[0].id.slice(0, -1), tall = Math.round(shapes[shape].height * set[0].scale);
      return `${set.length}${set.length < e.count ? ` of ${e.count}` : ""} planted${set.length < e.count ? ", for no more fit there" : ""}, ${set.length > 1 ? `the tallest ${tall} m high, named ${named}0 to ${named}${set.length - 1}` : `${tall} m high, named ${named}0`}${wide > e.across + 0.5 && set.length > 1 ? `; ${Math.round(wide)} m across, for there was no room nearer` : ""}${gone ? `; ${gone} made room` : ""}`;
    },
    clearing(e: { ahead: number; right: number; across: number }) {
      const [x, z] = round(e), n = drop(trees, (t) => Math.hypot(t.x - x, t.z - z) < e.across / 2);
      return n ? `${n === 1 ? "one tree" : `${n} trees`} taken away` : "no tree stood there";
    },
    remove(e: { id: string }) {
      if (drop(trees, (t) => t.id === e.id)) return "the tree is gone";
      if (drop(stones, (s) => s.id === e.id)) return "the stone is gone";
      if (!/^b[0-9a-z]+$/.test(e.id) || !bouldersOf({ ...land, trees, own, woods, heads, seed, taken }, ground).some((s) => s.name === e.id)) return { not: `there is no "${e.id}" here` };
      taken.push(e.id);
      return "the stone is gone, with the small ones at its foot";
    },
    stone(e: { ahead: number; right: number; kind: StoneKind; size: number }) {
      const [x, z] = round(e), good = (x: number, z: number) => inland(x, z) > -5 && pathAt(x, z) < -0.7 * e.size && Math.max(Math.abs(x), Math.abs(z)) < HALF - 42 && Math.hypot(x - views[0][0], z - views[0][1]) > 1.2 + 1.2 * e.size && trees.every((t) => Math.hypot(t.x - x, t.z - z) > shapes[t.shape].trunkRadius * t.scale + 0.6 * e.size), key = 1000 + (numberOf("stone", e.kind, e.ahead, e.right) % 1e6);
      if (!good(x, z)) return { not: `a stone does not lie there: in deep water, on the path, against a trunk, or in the visitor's way${instead(e, good)}` };
      const stone = { id: `r${key.toString(36)}`, x, z, scale: e.size, key, kind: e.kind }, { wide, high } = putStone(stone, seed * 13);
      stones.push(stone);
      const labels: Record<StoneKind, string> = { boulder: "boulder", slab: "flat stone", standing: "standing stone", stack: "stone stack", cliff: "cliff face", arch: "stone arch", pinnacle: "rock pinnacle", cave: "cave mouth", log: "hollow log", roots: "upturned root plate" };
      const label = labels[e.kind];
      return `a ${label} ${wide.toFixed(1)} m wide and ${high.toFixed(1)} m high lies there, named ${stone.id}`;
    },
    flowers(e: { kind: FlowerKind; ahead: number; right: number; across: number; much: number }) {
      const [x, z] = round(e), r = e.across / 2, near = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) <= 118, dry = (x: number, z: number) => [0, 1, 2, 3, 4, 5, 6, 7].some((i) => inland(x + Math.sin(i) * r * 0.6, z + Math.cos(i) * r * 0.6) > 1), good = (x: number, z: number) => near(x, z) && dry(x, z);
      if (!near(x, z)) return { not: `flowers stand no farther than 118 m from the middle of the place${instead(e, good)}` };
      if (e.much && !dry(x, z)) return { not: `that is in the water${instead(e, good)}` };
      sown.push({ kind: e.kind, x, z, r, much: e.much });
      return e.much ? `${e.kind === "any" ? "flowers of every kind" : e.kind} sown, ${Math.round(e.across)} m across${inland(x, z) < 1 ? ", where it is dry" : ""}` : "taken out of there";
    },
    start(e: { ahead: number; right: number; toward: number; up: number }) {
      const [x, z] = round(e), p = nearest(x, z, ok, 9), a = bearing + e.toward * RAD;
      if (!p) return { not: `one cannot stand there: ${inland(x, z) <= 0.5 ? "it is in the water" : "trees or stones are in the way, or it is too far out"}${instead(e, ok)}` };
      views[0] = [p[0], p[1], p[0] + Math.sin(a) * 60, p[1] - Math.cos(a) * 60, e.up];
      return `one stands at ahead ${from.f(...p)}, right ${from.r(...p)}`;
    },
    light(e: { hour?: number; day?: number; from?: number }) {
      const was = { ...sun };
      sun.date = e.day ?? sun.date;
      // (An evening in June is night in September. Who asks for the day alone means the light they had.)
      sun.clock = e.hour ?? hourLike(sun.clock, was.date, sun.date);
      if (e.from !== undefined) sun.turn = turned(sun.clock, sun.date, bearing + e.from * RAD);
      const [x, y, z] = sunAtHour(sun.clock, sun.date, { latitude: LATITUDE, turn: sun.turn }), high = Math.asin(y) / RAD, side = Math.round((((Math.atan2(x, -z) - bearing) / RAD + 540) % 360 + 360) % 360 - 180);
      if (high < -1) return "the sun is down at that hour";
      const tops = skylineAt(ground, stand.x, stand.z, x, z);
      return `the sun stands ${Math.max(0, Math.round(high))} degrees high, ${Math.abs(side) < 8 ? "straight ahead" : Math.abs(side) > 172 ? "straight behind" : `${Math.abs(side)} degrees to the ${side > 0 ? "right" : "left"}`}${sun.clock !== was.clock && e.hour === undefined ? `; it is ${clockFace(sun.clock)} now, for by ${clockFace(was.clock)} it would be down on ${dateFace(sun.date)}` : ""}${high < tops - 3 ? "; it is behind the mountains then, and the valley lies in their shade" : high < tops + 3 ? "; that is about as high as the mountains there: look whether it shines into the valley" : ""}`;
    },
    sky(e: { clouds?: number; mist?: number; weather?: PlaceWeather; shafts?: "on" | "off" }) {
      if (e.weather !== undefined) {
        sky.weather = e.weather;
        if (e.clouds === undefined) sky.cover = WEATHERS[e.weather].coverage;
      }
      if (e.clouds !== undefined) sky.cover = e.clouds;
      if (e.mist !== undefined) Object.assign(sky, { mist: e.mist, asked: true });
      if (e.shafts !== undefined) {
        if (e.shafts === "on") sky.shafts = true;
        else delete sky.shafts;
      }
      return [
        e.weather === undefined ? "" : `weather is ${e.weather}`,
        e.clouds === undefined ? "" : `clouds take ${Math.round(100 * e.clouds)}% of the sky`,
        e.mist === undefined ? "" : e.mist > 1 ? `thick mist (${e.mist}) lies over water and meadow` : e.mist ? `mist ${e.mist} of 1 lies over water and meadow` : "no mist",
        e.shafts === undefined ? "" : `light shafts ${e.shafts}`,
      ].filter(Boolean).join(", ") || "nothing was asked for";
    },
  };
  edits.forEach((e, i) => { const act = by[e.do]; if (!act) return; const said = act(e, i); became[i] = typeof said === "string" ? { done: true, says: said } : { done: false, says: said.not }; });
  // What the day and the hour that came of it all have done to flowers and mist.
  const seen = { ...sun, ...moved }, high = highAt(seen.clock, seen.date), green = seen.date < FLOWERING[0] || seen.date > FLOWERING[1], late = edits.map((e) => e.do).lastIndexOf("light");
  edits.forEach((e, i) => {
    if (!became[i].done) return;
    if (e.do === "flowers" && e.much && green && e.kind !== "fern") became[i].says += `, but not in flower on ${dateFace(seen.date)}: that is from ${dateFace(FLOWERING[0])} to ${dateFace(FLOWERING[1])}`;
    if (i === late && e.day !== undefined && green && sown.some((p) => p.much && p.kind !== "fern")) became[i].says += `; the flowers sown here are not in flower on ${dateFace(seen.date)}`;
    if (e.do === "sky" && typeof e.mist === "number" && e.mist > 0 && e.mist <= 1 && high > 18) became[i].says += `, but it shows only while the sun is lower than about 18 degrees, and it stands ${Math.round(high)} degrees high`;
  });
  // (Where a visitor would now stand in a tree, they stand beside it.)
  if (edits.length) for (let i = views.length; i--; ) { const [x, z, tx, tz, up] = views[i], p = ok(x, z) ? null : nearest(x, z, ok, 12); if (p) views[i] = [p[0], p[1], tx + p[0] - x, tz + p[1] - z, up]; else if (i && !ok(x, z)) views.splice(i, 1); }
  return { version: 1, seed, pick, layout, wood, flowers, ...(stock && { woods }), hand: m, stand, water, swells: land.swells, roll: land.roll, peaks, path: land.path, trees, own, drift, heads, stones, ...(taken.length ? { taken } : {}), sown, sun, sky, views, edits: [...edits], became };
}

/** How high the mountains stand over a place toward (x, z), degrees. They are raised later and not just so: measured on eight places it is right to 3 degrees or so, and nowhere are they lower than 5. */
function skylineAt(ground: Ground, x: number, z: number, dx: number, dz: number): number {
  const far = Math.hypot(dx, dz) || 1, eye = ground.heightAt(x, z);
  let most = 0;
  for (let s = 150; s < 1500; s *= 1.05) { const px = x + (dx / far) * s, pz = z + (dz / far) * s; most = Math.max(most, (400 * Math.max(0, ground.rise(px, pz) - 0.03) - eye) / s); }
  return Math.max(5.5, Math.atan(most) / RAD);
}
/** The boulders that the land itself has, which no edit put there: all that are wider than a step. */
export function bouldersOf(p: Pick<Plan, "trees" | "own" | "woods" | "water" | "heads" | "seed" | "taken">, ground: Pick<Ground, "inland" | "pathAt">): Stone[] {
  const shapes = shapesOf(p);
  return largeStones(bedOf(p, ground), (x, z, r) => p.trees.some((t) => Math.abs(x - t.x) < r + 1.5 && Math.hypot(x - t.x, z - t.z) < r + shapes[t.shape].trunkRadius * t.scale));
}
/** Where stones lie in a plan's valley (../stones.ts). */
export const bedOf = (p: Pick<Plan, "water" | "heads" | "seed" | "taken">, { inland, pathAt }: Pick<Ground, "inland" | "pathAt">): Bed => ({ inland, pathAt, beach: p.water.beach, heads: p.heads, area: { x0: -130, z0: -130, width: 260, depth: 230 }, seed: p.seed * 13, ...(p.taken ? { taken: p.taken } : {}) });

/** Where the wood of the mountains stands, and how high it is on the land that the eye sees there. */
export function farWood(p: Plan): (x: number, z: number, y: number) => number {
  return (x, z, y) => (y > 1.2 && y < 150 && winding(x * 0.4, z * 0.4, p.roll[0]) > -0.75 ? 17 : 0);
}
/** The trees as they stand on their land. */
export const placedOf = (p: Plan, ground: Pick<Ground, "heightAt">): Placed[] => p.trees.map((t) => ({ ...t, y: ground.heightAt(t.x, t.z) - 0.05 }));

/** What a plan's opening looks like to the eye. */
export function opening(p: Plan, view = 0): Seen {
  const ground = groundOf(p), [x, z, tx, tz, pitch] = p.views[view];
  return look({ heightAt: (a, b) => ground.heightAt(a, b) + 400 * Math.max(0, ground.rise(a, b) - 0.03), trees: placedOf(p, ground), shapes: shapesOf(p), woodAt: farWood(p) }, x, z, Math.atan2(tx - x, -(tz - z)), pitch);
}
/** How sound a picture is (0..1): nothing in one's face, a way to look, water where it is about water, weight on one hand more than the other. */
export function sound(p: Pick<Plan, "layout">, s: Measured): number {
  const up = (a: number, b: number, v: number) => clamp01((v - a) / (b - a)), wet = { across: 0.07, shore: 0.09, high: 0.08, tarn: 0.05, stream: 0.025, edge: 0 }[p.layout], [left, centre, right] = s.sides;
  const terms: [number, number][] = [
    [1 - up(0.02, 0.08, s.inFace), 2], [up(10, 34, s.deep), 1.5], [wet ? up(wet * 0.35, wet, s.water) : 1, 1.5], [1 - up(0.3, 0.6, centre), 1.2],
    [up(0, 0.1, Math.abs(left - right) + 0.4 * s.rock), 0.8], [Math.min(up(0.04, 0.14, s.sky), 1 - up(0.5, 0.66, s.sky)), 0.8], [up(0.015, 0.05, s.line), 0.6], [up(0.01, 0.045, s.rock), 1], [up(0.02, 0.1, s.mid), 0.6],
  ];
  return Math.exp(terms.reduce((a, [v, w]) => a + w * Math.log(Math.max(0.02, v)), 0) / terms.reduce((a, [, w]) => a + w, 0));
}
export const TRIES = 8;
/** The soundest of a few tries. It is chosen by the number and the layout alone: more wood, or a change by hand, is the same place with more wood. (To 1/1024: browsers do not agree on the last digit of a sine.) */
export function pickFor({ seed, layout }: Pick<Choice, "seed" | "layout">, tries = TRIES): number {
  let best = 0, most = -1;
  for (let pick = 0; pick < tries; pick++) {
    const p = compose({ seed, layout }, pick), score = Math.round(1024 * sound(p, measure(opening(p)))) / 1024;
    if (score > most) { most = score; best = pick; }
    if (score > 0.93) break;
  }
  return best;
}
export const planFor = (choice: Choice, tries = TRIES): Plan => compose(choice, pickFor(choice, tries));
