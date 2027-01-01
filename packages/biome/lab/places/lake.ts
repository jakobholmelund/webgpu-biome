// A lake in the mountains in June: lupins down to a shore of pebbles, turquoise water, and across it the summits, which
// have the first of the sun and the last of it.

import * as THREE from "three/webgpu";
import { abs, cameraPosition, clamp, dot, float, max, mix, pow, smoothstep, step, texture, vec3 } from "three/tsl";
import { FLORA_SPECIES, type FloraScatterRule, type FloraSiteSample, type FloraSpecies } from "webgpu-flora";
import { GRASSES, MORE_PLANTS, NO_GRASS, cloneSpecies } from "webgpu-grass";
import { dice, packScannedRocks, strewScanned } from "webgpu-rocks/scanned";
import { ALL_SPECIES } from "webgpu-trees";
import { GROUND_RECIPES, type GroundRecipe, type MountainRange, raiseRange } from "../../src/index.ts";
import type { Placed } from "../grove/layout.ts";
import { castOf, ownOf } from "./crowns.ts";
import type { Place } from "./index.ts";
import type { PlaceGrounds } from "./grounds.ts";
import { LEAVES, SCANS, SHAPES, SPECIES } from "./lakeWood.ts";
import { type PlaceOf, makePlace } from "./make.ts";
import { bearingOf, createRange, layRange, noonOf, survey } from "./mountains.ts";
import { gradNoise2 } from "./noise.ts";
import { distanceTo } from "./path.ts";
import { ASSETS, type Bed, PEBBLES, type Put, bump, dressed, pick, putStones, strewn } from "./stones.ts";

type Float = THREE.Node<"float">;
const SIDE = 384, FAR = 440;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const nearShore = (x: number) => -14 + 6 * Math.sin(x * 0.034 + 0.5) + 2.6 * Math.sin(x * 0.093 - 0.8) + 0.7 * Math.sin(x * 0.31) - 430 * (Math.max(0, Math.abs(x) - 150) / 520) ** 2;
const farShore = (x: number) => -470 + 28 * Math.sin(x * 0.0061 + 1) + 12 * Math.sin(x * 0.021);
/** Metres in from the water's edge: positive on land. */
export const inland = (x: number, z: number) => Math.max(z - nearShore(x), farShore(x) - z);

/** The land near by. */
export function heightAt(x: number, z: number): number {
  const d = inland(x, z);
  if (d < 0) return -0.082 * Math.min(-d, 8) - 6 * smooth(8, 40, -d) + 0.04 * Math.sin(x * 0.7 + z * 0.4) * smooth(0, 2, -d);
  const roll = (0.55 * Math.sin(x * 0.061 + 0.6) * Math.sin(z * 0.068 - 0.3) + 0.22 * Math.sin(x * 0.17 + z * 0.11) + 0.07 * Math.sin(z * 0.43 - x * 0.31)) * smooth(9, 26, d);
  const hills = 4.6 * bump(x, z, -52, 26, 21, 18) + 3.4 * bump(x, z, 70, 24, 28, 20) + 15 * smooth(58, 190, d) + 24 * smooth(190, 420, d);
  return 0.072 * Math.min(d, 8) + 0.8 * smooth(6, 10.5, d + 0.7 * Math.sin(x * 0.19) + 0.4 * Math.sin(x * 0.53)) + 0.016 * Math.max(0, d - 9) + roll + hills * smooth(9, 24, d);
}

const fromPath = distanceTo([[-150, 44], [-104, 22], [-72, 8], [-40, 6], [-14, 1.5], [10, 5.5], [36, 7], [66, -1], [104, 6], [150, 20]]);
const pathAt = (x: number, z: number) => 0.55 + 0.16 * Math.sin(x * 0.9 + z * 0.6) - fromPath(x, z);

// ---- The mountains ----
/** One massif: how much of it is at a place. `turn` is the bearing of its long side. */
const massif = (x: number, z: number, cx: number, cz: number, long: number, wide: number, turn: number) => {
  const s = Math.sin(turn), c = Math.cos(turn), u = ((x - cx) * s - (z - cz) * c) / long, v = ((x - cx) * c + (z - cz) * s) / wide;
  return Math.max(0, 1 - u * u - v * v) ** 1.2;
};
/** How fast the land rises at a place: three summits and a lower ridge behind them across the water, one mountain on either hand, hills behind the meadow. */
function rise(x: number, z: number): number {
  const away = z < -240 ? smooth(20, 240, inland(x, z)) : smooth(330, 620, Math.hypot(x, z));
  return away * (0.03 + Math.max(
    massif(x, z, -270, -1030, 300, 210, 0.9), 0.72 * massif(x, z, -640, -1010, 280, 200, -0.6), 0.7 * massif(x, z, 300, -1000, 380, 250, -1), 0.5 * massif(x, z, 30, -1340, 330, 180, 1.4),
    0.7 * massif(x, z, -1010, -430, 460, 300, 0.3), 0.6 * massif(x, z, 1010, -420, 430, 300, -0.3), 0.25 * massif(x, z, 0, 900, 1200, 420, 1.57)));
}
const RANGE = { seed: 41, x: 0, z: -250, side: 2660, top: 400, beds: 30, lean: 1.15, rivers: 1 } as const;
/** The mountains, and the whole land with them: what lies near is as `heightAt` has it, and theirs from 420 m out. */
export function raiseLand() {
  const range = raiseRange({ ...RANGE, land: heightAt, rise });
  return { range, landAt: (x: number, z: number) => { const r = Math.hypot(x, z); if (r < 300) return heightAt(x, z); const t = smooth(300, 420, r); return heightAt(x, z) * (1 - t) + range.at(x, z) * t; } };
}
/** No tree stands higher (m over the water). */
const TREES_END = 150;
/** How thick the wood stands on the mountains (0..1): thinner toward its upper edge, in no place where stones or snow come down. */
export function woodAt(x: number, z: number, y: number, steep: number, hollow: number): number {
  if (y < 1.2 || (z > -240 && Math.hypot(x, z) < 330)) return 0;
  const patches = Math.sin(x * 0.0113 + 2) * Math.sin(z * 0.0147 + x * 0.0041) + 0.5 * Math.sin(x * 0.031 - z * 0.023 + 1);
  const edge = TREES_END + 26 * patches + 14 * Math.sin(x * 0.047) * Math.sin(z * 0.053);
  return smooth(edge, edge - 62, y) * (1 - smooth(0.2, 0.32, steep)) * (1 - 0.85 * smooth(0.3, 0.75, hollow)) * smooth(-1.35, -0.75, patches + 0.5 * smooth(70, 10, y));
}

/** The wood on the mountains as it is drawn: `woodAt`, with glades in it and lanes where stones and snow come down, and an upper edge that runs up into the hollows and thins out. `flow`: how much land drains through the place (m²). */
export function standAt(x: number, z: number, y: number, steep: number, hollow: number, flow: number): number {
  if (y < 1.2 || y > 300 || steep > 0.36) return 0;
  const patch = gradNoise2(x / 96 + 3.7, z / 96 - 1.9, 77), rag = gradNoise2(x / 27, z / 27, 78), lane = smooth(7.6, 8.7, Math.log(flow) + 0.5 * rag) * smooth(0.1, 0.45, hollow) * smooth(18, 60, y);
  const edge = TREES_END - 22 + 62 * patch + 26 * rag + 34 * smooth(-0.1, 0.5, hollow) * (1 - lane);
  const thick = smooth(edge + 14, edge - 74, y) * (1 - smooth(0.22, 0.36, steep)), glade = smooth(0.27, 0.42, gradNoise2(x / 63 - 8.1, z / 48 + 2.2, 79) + 0.25 * rag) * smooth(8, 24, y);
  return thick * (1 - 0.94 * lane) * (1 - 0.92 * glade);
}
/** Beyond 420 m from the middle the trees of `out` from number `from` on stand as `standAt` has it: some of them go, others come, smaller toward the upper edge, and birches among the spruces low down. Nearer than that none is touched. `other`: makes a tree one of another wood's, by its height on the mountain, by a pattern (-1..1) and by the company it keeps (about 1), and says how much room it takes (m). */
export function farStand(out: Placed[], from: number, range: MountainRange, landAt: (x: number, z: number) => number, most: number, seed: number, other?: (t: Placed, y: number, pattern: number, tall: number, roll: () => number) => number): void {
  const { n, cell, x0, z0, heights, flow } = range, lies = survey(range), roll = dice(seed), id = (name: string) => SHAPES.findIndex((s) => s.id === name), spruce = id("spruceTall"), young = id("spruceYoung"), birches = [id("birchTall"), id("birchSlim")];
  const near = new Map<number, Placed[]>(), cellOf = (x: number, z: number) => Math.floor(x / 8) * 4096 + Math.floor(z / 8), put = (t: Placed) => { const c = cellOf(t.x, t.z); (near.get(c) ?? near.set(c, []).get(c)!).push(t); };
  const free = (x: number, z: number, r: number) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (near.get(cellOf(x + a * 8, z + b * 8))?.some((t) => Math.hypot(t.x - x, t.z - z) < r)) return false; return true; };
  const look = (x: number, z: number) => { const k = Math.round((z - z0) / cell) * n + Math.round((x - x0) / cell), [gx, gz] = lies.fall(k), y = heights[k]; return { y, away: (gx * x + gz * z) / Math.hypot(x, z) < -0.12, thick: standAt(x, z, y, 1 - 1 / Math.hypot(gx, 1, gz), -lies.near(k) / 12, flow[k]) }; };
  /** Makes a tree what stands at its place: how tall by its height on the mountain and by the company it keeps, and of which kind. Says how much room it takes (m). */
  const dress = (t: Placed, y: number) => {
    const kind = gradNoise2(t.x / 70 + 1.3, t.z / 70 + 6.1, 81), tall = 1 + 0.42 * gradNoise2(t.x / 44, t.z / 44, 82), low = smooth(95, 20, y);
    if (other) return other(t, y, kind, tall, roll);
    const r = roll();
    t.shape = r < 0.008 + 0.24 * low * smooth(0.1, 0.4, kind) ? birches[Math.floor(roll() * 2)] : roll() < 0.16 + 0.3 * smooth(80, 150, y) ? young : spruce;
    t.scale = Math.max(0.26, (0.5 + 0.72 * roll() ** 1.4) * tall * (t.shape === spruce || t.shape === young ? 1 : 0.74) * (1 - 0.62 * smooth(70, 170, y)));
    return 3.2;
  };
  let kept = from;
  for (let i = from; i < out.length; i++) {
    const t = out[i];
    if (Math.hypot(t.x, t.z) > 420) { const { y, thick } = look(t.x, t.z); if (roll() > smooth(0, 0.42, thick)) continue; dress(t, y); }
    put(t);
    out[kept++] = t;
  }
  out.length = kept;
  for (let tries = 0; tries < 60000 && out.length < from + most; tries++) {
    const x = (roll() - 0.5) * 1800, z = -1000 + roll() * 1340, r = Math.hypot(x, z);
    if (r < 420 || r > 940 || roll() > smooth(1000, 560, r)) continue;
    const { y, away, thick } = look(x, z);
    if (away || roll() > thick || landAt(x, z) < 0.6 || !free(x, z, 3.2)) continue;
    const t = { x, z, y: landAt(x, z) - 0.05, shape: spruce, scale: 1, yaw: roll() * Math.PI * 2 }, room = dress(t, y);
    if (room > 3.2 && !free(x, z, room)) continue;
    put(t);
    out.push(t);
  }
}

// ---- Trees: the grove's own spruces, pines and birches ----
export function plant(landAt: (x: number, z: number) => number, range: MountainRange): Placed[] {
  const out: Placed[] = [], roll = dice(4711), shape = (id: string) => SHAPES.findIndex((s) => s.id === id), near = new Map<number, Placed[]>(), cellOf = (x: number, z: number) => Math.floor(x / 8) * 4096 + Math.floor(z / 8);
  const put = (x: number, z: number, id: string, scale: number) => {
    const t = { x, z, y: landAt(x, z) - 0.05, shape: shape(id), scale, yaw: roll() * Math.PI * 2 }, c = cellOf(x, z);
    out.push(t);
    (near.get(c) ?? near.set(c, []).get(c)!).push(t);
  };
  const free = (x: number, z: number, r: number) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (near.get(cellOf(x + a * 8, z + b * 8))?.some((t) => Math.hypot(t.x - x, t.z - z) < r)) return false; return true; };
  // By hand, where a walker sees them close: spruces on both points, a birch or two before them.
  for (const [x, z, id, s] of [[-54, 22, "spruceTall", 0.95], [-61, 29, "spruceTall", 0.82], [-48, 33, "birchTall", 0.9], [-66, 18, "spruceTall", 1.04], [-44, 25, "spruceYoung", 0.8], [-58, 14, "spruceYoung", 1], [58, 20, "spruceTall", 0.92], [66, 14, "spruceTall", 1.06], [72, 23, "spruceTall", 0.78], [63, 28, "spruceTall", 0.84], [80, 17, "spruceTall", 0.98], [53, 26, "spruceYoung", 1], [76, 31, "birchSlim", 1], [49, 21, "spruceYoung", 0.6]] as const) put(x, z, id, s);
  // The wood behind the meadow, and round both ends of it.
  for (let tries = 0; tries < 9000 && out.length < 430; tries++) {
    const x = (roll() - 0.5) * 372, z = -60 + roll() * 246, d = inland(x, z), edge = Math.max(smooth(66, 112, d), smooth(96, 150, Math.abs(x)) * smooth(16, 40, d));
    if (roll() > edge || pathAt(x, z) > -3) continue;
    const young = roll() < 0.24, id = young ? "spruceYoung" : (["spruceTall", "spruceTall", "spruceTall", "spruceTall", "pineTall", "birchTall"] as const)[Math.floor(roll() * 6)];
    if (free(x, z, young ? 2 : 4.2)) put(x, z, id, (young ? 0.6 : 0.78) + 0.42 * roll());
  }
  // The mountains' own, as far as one is more than a dot from the meadow: across the water, and on both flanks.
  const { n, cell, x0, z0, heights } = range, lies = survey(range), here = out.length;
  for (let tries = 0; tries < 60000 && out.length < here + 6200; tries++) {
    const x = (roll() - 0.5) * 1800, z = -1000 + roll() * 1060, r = Math.hypot(x, z);
    if (r > 940 || (z > -240 && r < 380) || roll() > smooth(1000, 560, r)) continue;
    const k = Math.round((z - z0) / cell) * n + Math.round((x - x0) / cell), [gx, gz] = lies.fall(k);
    // (Not on a slope that is turned away: it is not seen.)
    if ((gx * x + gz * z) / r < -0.12 || roll() > woodAt(x, z, heights[k], 1 - 1 / Math.hypot(gx, 1, gz), -lies.near(k) / 12) || landAt(x, z) < 0.6 || !free(x, z, 3.6)) continue;
    put(x, z, roll() < 0.16 ? "spruceYoung" : "spruceTall", (0.5 + 0.72 * roll() ** 1.4) * (1 - 0.45 * smooth(90, TREES_END, heights[k])));
  }
  farStand(out, here, range, landAt, 6200, 4712);
  return out;
}

// ---- Rock (stones.ts) ----
function layStones(g: Valley, site: { nearTrunk(x: number, z: number, r: number): boolean }) {
  const { inland, area, beach, seed = 0 } = g, { heads, edge, meadow, tower } = strewn(g, site.nearTrunk), all = (of: typeof heads) => of.flatMap((s) => s.group);
  const strand = strewScanned({ ...area, spacing: 1.9, seed: 12 + seed, at: (x, z, roll) => { const d = inland(x, z); return d > -2.4 && d < 6.5 * beach && roll() < 0.5 ? { x, z, asset: pick(PEBBLES, roll), scale: 0.7 + 0.7 * roll(), seed: roll(), moss: 0 } : null; } });
  return { laid: [...all(heads), ...all(edge), ...strand, ...all(meadow), ...putStones(g.stones ?? [], seed)], tower };
}

// ---- Plants ----
const F = FLORA_SPECIES as Readonly<Record<string, FloraSpecies>>;
const PLANTS = ["lupin", "lupinPink", "lupinWhite", "yarrow", "oxeyeDaisy", "poppy", "cornflower", "fireweed", "gentian", "edelweiss", "marshMarigold", "horsetail", "giantHorsetail", "yellowFlag", "meadowsweet", "cottonGrassTussock", "ladyFern", "bilberry", "redCampion"].map((id) => F[id]);
/** The flowers of the meadow and its edge, which make room where one of them is sown by hand. */
const MAKES_ROOM: ReadonlySet<string> = new Set(["lupin", "lupinPink", "lupinWhite", "yarrow", "oxeyeDaisy", "poppy", "cornflower", "fireweed", "gentian", "edelweiss", "meadowsweet", "redCampion"]);
const row = (id: string) => { const i = PLANTS.findIndex((s) => s.id === id); if (i < 0) throw new Error(`no plant "${id}"`); return i; };
const patchAt = (x: number, z: number, k: number, size = 1) => clamp01(0.5 + 1.1 * Math.sin((x * 0.13 + k * 2.1) / size + 1.4 * Math.sin((z * 0.1 + k) / size)) * Math.sin((z * 0.15 - k * 1.3) / size + 1.2 * Math.sin((x * 0.08 - k) / size)));
/** Where lupins stand (0..1): in broad drifts from the pebbles up over the bank, and none on the path. */
const lupins = (x: number, z: number) => {
  const d = inland(x, z);
  return smooth(2.2, 5.5, d) * (1 - 0.86 * smooth(24, 46, d)) * smooth(0.18, 0.55, patchAt(x, z, 2.2, 1.5)) * smooth(-0.25, -0.8, pathAt(x, z));
};

/** What the rules below ask of a valley. The lake's own answers are under them; made places (made/) have others. */
export interface Valley {
  /** Metres in from the water's edge, and from the path's: positive on land, and on the path. */
  inland(x: number, z: number): number;
  pathAt(x: number, z: number): number;
  /** Height of the land near by, for what grows by the water. */
  heightAt(x: number, z: number): number;
  /** Where lupins stand (0..1). */
  lupins(x: number, z: number): number;
  /** How wide its beach is beside the lake's own (1). */
  beach: number;
  /** Rock that runs out into the water: where, and how far each way. */
  heads: readonly { x: number; z: number; long: number; wide: number }[];
  /** Boulders put by hand, the square the rest are strewn in, and those of them that were taken away. */
  stones?: readonly Put[];
  taken?: Bed["taken"];
  area: { x0: number; z0: number; width: number; depth: number };
  /** Round where the flowers of the open meadow stand thickest. */
  middle: readonly [number, number];
  /** Another kind that leads in place of the lupins, how much of it stands where, and what is left of the others (1). */
  lead?: Readonly<Record<string, number>>;
  drift?(x: number, z: number): number;
  rest?: Readonly<Record<string, number>>;
  /** Kinds sown by hand in a patch, or taken out of one (0): by their ids in the flora library. */
  sown?: readonly { kinds: readonly string[]; x: number; z: number; r: number; much: number }[];
  /** Moves its patches along, so that no two valleys have the same. */
  shift?: readonly [number, number];
  seed?: number;
  /** How far its birches have turned (0..1): June's not at all. */
  turned?: number;
  water: PlaceOf["water"];
  life: PlaceOf["life"];
}

// Three stands and the rushes: the short grass beside the path and under the trees, the meadow, and what has gone to seed on the
// dry rises. No stand is one grass: the first four rows are the stands' own (`kindAt`), the rest grow in among them (`AMONG`),
// each its own height, breadth and green, so that no two tufts are quite alike. All of them grew: none has a mown tip.
const grasses = () => {
  const { commonBent, sweetVernal, crestedDogsTail, yorkshireFog, hayMeadow, fescueInSeed } = GRASSES;
  const sown = cloneSpecies([commonBent, hayMeadow, fescueInSeed, MORE_PLANTS.rush, sweetVernal, crestedDogsTail, yorkshireFog, commonBent]);
  const lawn = { edgeBlend: 1.1, tussock: 0, blooms: [{ flower: "daisy", perM2: 18, cover: 0.24, site: 0, where: "drifts" }, { flower: "clover", perM2: 12, cover: 0.2, site: 0, where: "drifts" }, { flower: "selfheal", perM2: 9, cover: 0.14, site: 0, where: "drifts" }] };
  const meadow = { edgeBlend: 1.1, tussock: 0, variation: 0.34, patchKind: "blotches", patch: 0.34, patchSize: 5, patchSite: -0.3, patchTint: [0.86, 0.92, 0.88], patchTall: 1.25, mosaic: 0.2, mosaicSize: 2.6, blooms: [
    { flower: "buttercup", perM2: 24, cover: 0.36, site: -0.3, where: "drifts" }, { flower: "redClover", perM2: 13, cover: 0.2, site: 0, where: "drifts" }, { flower: "oxeye", perM2: 15, cover: 0.24, site: 0.1, where: "drifts" }] };
  Object.assign(sown[0], lawn, { color: "#6f8040", variation: 0.32, height: 0.12, density: 1.3, dry: 0.13, seedShare: 0.06, seedTint: [1.35, 1.18, 0.96] });
  Object.assign(sown[4], lawn, { color: "#7a8544", variation: 0.32, height: 0.1, density: 1.1, dry: 0.13, seedShare: 0.05 });
  Object.assign(sown[5], lawn, { color: "#687b42", variation: 0.32, height: 0.14, density: 1.2, dry: 0.13, seedShare: 0.08 });
  Object.assign(sown[1], meadow, { color: "#778a48", height: 0.32, heightSpread: 0.75, width: 0.0036, widthSpread: 0.0024, density: 0.64, dry: 0.14, seedShare: 0.1 });
  Object.assign(sown[6], meadow, { color: "#87945a", height: 0.27, width: 0.0042, widthSpread: 0.0018, density: 0.6, dry: 0.14, seedShare: 0.12, seedTint: [1.5, 1.22, 1.05] });
  Object.assign(sown[7], meadow, { color: "#718142", height: 0.38, density: 0.84, dry: 0.15, seedShare: 0.2, seedTint: [1.4, 1.2, 0.98] });
  Object.assign(sown[2], { color: "#8f9461", density: 0.95, height: 0.26, clump: 0.8, seedShare: 0.28, variation: 0.3, edgeBlend: 1.1 });
  sown[3].edgeBlend = 1.1;
  return sown;
};
/** What grows in among a stand's own grass, where `which` is low and where it is high. */
const AMONG: readonly (readonly [stand: number, low: number, high: number])[] = [[0, 4, 5], [1, 6, 7]];

// What the ice ground off the mountains and the lake has washed: pale limestone, with slate and a little of what is brown.
const PALE = ["#b3afa5", "#9c9a94", "#c6c2b6", "#84858a", "#a5aaa6", "#d0cbbd", "#99897a", "#8f938f"];
const pebbles: GroundRecipe = {
  id: "lakePebbles", name: "Pebbles of a mountain lake", size: 1.3,
  bed: { as: "sand", tone: "#a39b8b", tone2: "#b3ab9b", broad: 0.025, fine: 0.006 },
  falls: [
    { fall: "stones", cover: 0.95, size: [0.012, 0.05], power: 1.5, round: 0.92, middle: [0.6, 0.95], least: [0.28, 0.55], tones: PALE, rock: "granite", own: 0.4, flecks: 0.15, bands: 0.3, rough: 0.6, sink: [0, 0.15], dust: 0.06 },
    { fall: "stones", cover: 0.3, size: [0.045, 0.11], power: 2, round: 0.95, middle: [0.62, 0.92], least: [0.3, 0.5], tones: PALE, rock: "granite", own: 0.45, flecks: 0.15, bands: 0.4, rough: 0.6, sink: [0.1, 0.3], dust: 0.05 },
    { fall: "sticks", many: 5, long: [0.04, 0.2], thick: [0.002, 0.007], tones: ["#a8a297", "#8f877a", "#beb8ab"] },
  ],
};
const bed: GroundRecipe = { ...GROUND_RECIPES.riverBed, id: "lakeBed", bed: { ...GROUND_RECIPES.riverBed.bed, tone: "#a8a392", tone2: "#b9b4a4" }, falls: GROUND_RECIPES.riverBed.falls.map((f) => (f.fall === "stones" ? { ...f, cover: 0.6, tones: PALE, dustTone: "#a8a392" } : f.fall === "fill" ? { ...f, share: 0.3, tone: "#aaa594", tone2: "#bbb6a6" } : f)) };
// What feet have made of it: earth trodden hard, the lake's own small stones pressed into it, and a few that lie loose.
const trodden: GroundRecipe = {
  id: "lakePath", name: "Trodden path by a mountain lake", size: 1.5,
  bed: { as: "soil", tone: "#665742", tone2: "#796951", broad: 0.018, fine: 0.008, crumbs: { cover: 0.5, size: [0.002, 0.009] } },
  falls: [
    { fall: "stones", cover: 0.46, size: [0.005, 0.03], power: 1.9, round: 0.4, middle: [0.6, 0.95], least: [0.35, 0.65], tones: ["#8f8676", "#7b7264", "#a09684", "#6c6457", "#887a66"], rock: "granite", own: 0.35, flecks: 0.2, rough: 0.8, sink: [0.3, 0.7], dust: 0.55, dustTone: "#726249" },
    { fall: "stones", cover: 0.05, size: [0.03, 0.075], power: 2, round: 0.5, middle: [0.6, 0.92], least: [0.3, 0.5], tones: ["#918979", "#7b7467", "#a29888"], rock: "granite", own: 0.4, rough: 0.75, sink: [0.5, 0.8], dust: 0.6, dustTone: "#726249" },
    { fall: "fill", share: 0.46, tone: "#6c5c46", tone2: "#817159", uneven: 0.005 }, { fall: "press", flat: 0.6 },
    { fall: "stones", cover: 0.09, size: [0.004, 0.015], power: 1.6, round: 0.3, middle: [0.6, 0.95], least: [0.4, 0.7], tones: ["#989080", "#80786a", "#a89e8d", "#73695c"], rock: "granite", own: 0.3, rough: 0.8, sink: [0, 0.2], dust: 0.2, dustTone: "#786850", patch: { cells: 3, share: 0.6, sharp: 0.1 } },
    { fall: "blades", deep: 0.03, long: [0.03, 0.1], wide: [0.001, 0.002], tones: ["#a8956a", "#8d7a52"], limp: [0.3, 0.9] },
    { fall: "sticks", many: 4, long: [0.03, 0.12], thick: [0.0014, 0.004], tones: ["#75675a", "#5f5042"] },
  ],
};

export const GROUNDS: PlaceGrounds = {
  file: "grove/lake.grounds",
  of: [
    { recipe: pebbles, seed: 4 },
    { recipe: bed, seed: 2 },
    { recipe: GROUND_RECIPES.meadowThatch, seed: 6 },
    { recipe: trodden, seed: 3 },
    { recipe: GROUND_RECIPES.spruceFloor, seed: 5 },
  ],
};

const LAKE_VALLEY: Valley = {
  inland, pathAt, heightAt, lupins, beach: 1, middle: [0, 6], area: { x0: -150, z0: -34, width: 300, depth: 130 },
  // One head of rock on either hand.
  heads: [{ x: -38, z: nearShore(-38) - 1, long: 11, wide: 9 }, { x: 43, z: nearShore(43) - 2, long: 9, wide: 8 }],
  water: { x: 0, z: -240, width: 1400, depth: 500, shallow: [0.1, 0.27, 0.25], deep: [0.012, 0.1, 0.125] },
  life: { meadow: [[4, 8], [-9, 12], [14, 4], [-20, 14], [24, 13], [-2, 18], [31, 9]], edge: [] },
};
export const lakeLand = (landAt: (x: number, z: number) => number, skyline: PlaceOf["skyline"], stand: readonly Placed[]): PlaceOf => valleyLand(LAKE_VALLEY, landAt, skyline, stand);

/** A mountain valley in June with the lake's grounds, stones, plants, grass and trees, laid out as `g` says. */
export function valleyLand(g: Valley, landAt: (x: number, z: number) => number, skyline: PlaceOf["skyline"], stand: readonly Placed[]): PlaceOf {
  let tower: { x: number; z: number } | null = null;
  // How much of its shore is beach at a spot. A small water has no waves to wash one: a bar of gravel here, and there turf down to the water's edge.
  const banks = smooth(0.95, 0.5, g.beach);
  const sandyAt = (noise: THREE.Texture, xz: THREE.Node<"vec2">, marks: THREE.Node<"vec4">): Float => !banks ? (marks.x as unknown as Float) : marks.x.sub(smoothstep(0.44, 0.6, texture(noise, xz.div(43).add(0.61)).level(float(0)).g).mul(banks)).max(0) as unknown as Float;
  /** Noise as fine as a hand. */
  const handAt = (noise: THREE.Texture, xz: THREE.Node<"vec2">) => texture(noise, xz.div(0.47)).level(clamp(cameraPosition.xz.distance(xz).div(14), 0, 4));
  const { inland, pathAt, heightAt, lupins, beach, turned = 0 } = g, [east, south] = g.shift ?? [0, 0], patch = (x: number, z: number, k: number, size = 1) => patchAt(x + east, z + south, k, size);
  return {
    side: SIDE, cell: 0.75, far: FAR, heightAt: landAt, pathAt,
    marksAt: (x, z, site) => { const d = inland(x, z); return [smooth(9.6 * beach, 6 * beach, d + 1.6 * beach * (patch(x, z, 5, 0.6) - 0.5)), Math.max(site.halo(x, z), 0), smooth(1.6, 0.4, d)]; },
    grounds: GROUNDS,
    lies: ({ field, marks, wide, small, outside, xz, noise }) => {
      const rag = wide.r.sub(0.5).add(small.g.sub(0.5).mul(0.6)), inner = float(1).sub(outside), hand = handAt(noise, xz), sandy = sandyAt(noise, xz, marks);
      // (Neither old grass nor needles lie under water: seen through it they were rust.)
      const beach = smoothstep(0.3, 0.7, sandy.add(rag.mul(0.7))).toVar(), under = smoothstep(0.085, -0.035, field.r.add(rag.mul(0.08))).toVar(), dry = float(1).sub(under);
      // (Trodden bare where feet fall, whatever the noise says: only the edge is ragged, or grass would cut the path into patches.)
      const trod = max(smoothstep(-0.08, 0.1, field.g), smoothstep(-0.2, 0.14, field.g.add(wide.r.sub(0.5).mul(0.34)).add(small.g.sub(0.5).mul(0.36)).add(hand.r.sub(0.5).mul(0.3)))).mul(inner).toVar();
      // (Past the fine square nobody has worked out where crowns are: old grass and needles by turns, under what `tone` lays over them.)
      const wood = smoothstep(0.3, 0.75, max(field.b, outside.mul(0.56)).add(rag.mul(mix(float(0.4), float(0.8), outside)))).mul(float(1).sub(trod.mul(0.8)));
      return [beach.mul(dry).mul(float(1).sub(trod.mul(0.8))), under, float(1).sub(beach).mul(float(1).sub(trod)).mul(float(1).sub(wood.mul(0.85))).mul(dry), trod.mul(dry), wood.mul(float(1).sub(beach)).mul(dry)];
    },
    // What grows on a forest's floor and is not drawn there: bilberry, moss and young ferns. Plants stand near the eye only,
    // and past the fine square not at all, where bare needles would colour whole hillsides brown. It keeps the relief of what it covers.
    tone: ({ xz, noise, field, marks, outside, small, wide }, laid) => {
      const far = texture(noise, xz.div(117)), drift = texture(noise, xz.div(27).add(0.43)).level(float(0)), away = cameraPosition.xz.distance(xz);
      const grown = smoothstep(0.36, 0.62, drift.g.add(small.b.sub(0.5).mul(0.5))), under = max(outside.mul(0.9), smoothstep(0.35, 0.8, field.b).mul(smoothstep(14, 55, away)).mul(0.75)).mul(grown.mul(0.7).add(0.3));
      const relief = dot(laid.color, vec3(0.2126, 0.7152, 0.0722)).div(0.11).clamp(0.35, 1.9), green = mix(vec3(0.036, 0.056, 0.016), vec3(0.066, 0.082, 0.024), drift.r).mul(relief);
      // (A path is not of one colour: damp and dark here, dusty there, and darker where it is trodden less.)
      // Its middle is dust and pressed so hard that no stone stands out of it; its rims lie lower than the turf beside them, in its shade.
      const on = smoothstep(-0.22, 0.12, field.g).mul(float(1).sub(outside)).toVar(), mid = smoothstep(-0.05, 0.5, field.g.add(small.r.sub(0.5).mul(0.5)).add(wide.b.sub(0.5).mul(0.3))).toVar();
      const worn = mix(vec3(1), mix(vec3(0.6, 0.59, 0.56), vec3(1.2, 1.15, 1.06), mid).mul(wide.b.mul(0.5).add(0.75)).mul(pow(dot(laid.color, vec3(0.2126, 0.7152, 0.0722)).div(0.115).clamp(0.2, 4), mix(float(-0.12), float(-0.42), mid))), on);
      // (Beside the path the ground under the meadow lies open: its moss is a brighter yellow than any grass there, and is taken back.)
      const bare = float(1).sub(outside).mul(float(1).sub(smoothstep(0.2, 0.6, sandyAt(noise, xz, marks)))).mul(float(1).sub(smoothstep(0.3, 0.7, field.b))), yellow = smoothstep(0.4, 0.7, float(1).sub(laid.color.z.div(max(laid.color.x, laid.color.y).add(0.01))));
      return mix(vec3(0.88, 0.9, 0.9), vec3(1.1, 1.08, 1.04), far.r).mul(worn).mul(mix(vec3(1), vec3(0.96, 1.02, 0.92), smoothstep(-0.35, 0, field.g))).mul(mix(vec3(1), vec3(0.56, 0.54, 0.8), bare.mul(yellow))).mul(mix(vec3(1), green.div(max(laid.color, vec3(0.004))), under)) as unknown as THREE.Node<"vec3">;
    },
    // (Wet as high as the last small wave ran up.)
    wet: ({ field, small }) => smoothstep(0.17, 0.05, field.r.add(small.r.sub(0.5).mul(0.12))) as unknown as THREE.Node<"float">,
    stones: { assets: ASSETS, half: 150, lay: (site) => { const { laid, tower: of } = layStones(g, site); tower = of; return laid; }, drawn: (laid, _, site) => packScannedRocks(dressed(g, tower, laid, site.heightAt), ASSETS, site.heightAt), moss: 0.55, lichen: 0.85 },
    // (Loose on the path and most along its edges, against the stones, and thinly among the pebbles; cones and twigs under the trees.)
    litter: { kinds: ["pebbles", "twigs", "cones"], rock: [[0.23, 0.195, 0.145], [0.47, 0.42, 0.32]], lies: ({ field, marks, wide, small }) => {
      const edge = smoothstep(-0.55, -0.1, field.g).mul(float(1).sub(smoothstep(0.05, 0.6, field.g).mul(0.72))), dry = smoothstep(0.03, 0.1, field.r), wood = smoothstep(0.25, 0.7, field.b).mul(dry).toVar(), drift = small.r.mul(0.7).add(wide.b.mul(0.7));
      return { pebbles: max(edge.mul(0.62).mul(drift), max(smoothstep(0.55, 0.95, marks.y).mul(0.5), smoothstep(0.4, 0.8, marks.x).mul(0.22).mul(drift))).mul(dry), twigs: wood.mul(0.42).mul(drift).add(marks.x.mul(0.05).mul(dry)), cones: wood.mul(0.3).mul(drift) };
    } },
    plants: {
      species: PLANTS, half: 120, most: 42000, seed: 21 + (g.seed ?? 0),
      rules: (site, everywhere = false) => {
        const soil = (s: FloraSiteSample) => (s.height > 0.12 && !site.onRock(s.x, s.z) && !site.nearTrunk(s.x, s.z, 0.4) && pathAt(s.x, s.z) < -0.35 ? 1 : 0), open = (s: FloraSiteSample) => clamp01(1 - 2.2 * site.coverAt(s.x, s.z)) * smooth(8 * beach, 13 * beach, inland(s.x, s.z));
        const wetEdge = (s: FloraSiteSample) => { const d = inland(s.x, s.z); return smooth(-1.6, 0.2, d) * (1 - smooth(2.6, 5, d)); }, near = (s: FloraSiteSample, r: number) => (everywhere ? 1 : 1 - smooth(r * 0.7, r, Math.hypot(s.x - g.middle[0], s.z - g.middle[1]))), verge = (s: FloraSiteSample) => smooth(-3.4, -1, pathAt(s.x, s.z));
        const hue = (s: FloraSiteSample) => patch(s.x, s.z, 8.4, 0.7);
        /** `own` where `much` is more than nothing, and else 0 without asking: `much` is a factor of it, and most of the land is too far away or too dry for the smallest kinds, which are asked after the most. */
        const only = (much: (s: FloraSiteSample) => number, own: (s: FloraSiteSample) => number) => (s: FloraSiteSample) => (much(s) > 0 ? own(s) : 0);
        const rules: FloraScatterRule[] = [
          { speciesIndex: row("lupin"), spacing: 0.42, colonyRadius: 4, scaleRange: [0.72, 1.25], suppressesTurf: false, suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.4 + 0.6 * smooth(0.25, 0.6, hue(s))) },
          { speciesIndex: row("lupinPink"), spacing: 0.55, colonyRadius: 3, scaleRange: [0.72, 1.2], suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.12 + 0.88 * smooth(0.55, 0.2, hue(s))) },
          { speciesIndex: row("lupinWhite"), spacing: 0.8, colonyRadius: 3, scaleRange: [0.7, 1.15], suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.1 + 0.5 * patch(s.x, s.z, 11, 0.6)) },
          { speciesIndex: row("oxeyeDaisy"), spacing: 0.45, colonyRadius: 3.4, scaleRange: [0.8, 1.2], suitability: only((s) => near(s, 95), (s) => soil(s) * open(s) * patch(s.x, s.z, 13) ** 2 * 0.8 * near(s, 95) * (1 - 0.7 * lupins(s.x, s.z))) },
          { speciesIndex: row("poppy"), spacing: 0.5, colonyRadius: 3, scaleRange: [0.75, 1.2], suitability: only((s) => near(s, 80), (s) => soil(s) * open(s) * patch(s.x, s.z, 4.1, 0.9) ** 3 * near(s, 80) * (1 - lupins(s.x, s.z))) },
          { speciesIndex: row("cornflower"), spacing: 0.6, colonyRadius: 3, scaleRange: [0.7, 1.05], suitability: only((s) => near(s, 60), (s) => soil(s) * open(s) * 0.7 * patch(s.x, s.z, 5.6, 0.9) ** 4 * near(s, 60) * (1 - lupins(s.x, s.z))) },
          { speciesIndex: row("yarrow"), spacing: 0.6, colonyRadius: 2.4, scaleRange: [0.7, 1.2], suitability: (s) => soil(s) * open(s) * (0.12 + 0.3 * verge(s)) * near(s, 80) },
          { speciesIndex: row("fireweed"), spacing: 0.6, colonyRadius: 4, scaleRange: [0.7, 1.15], suitability: (s) => { const c = site.coverAt(s.x, s.z); return soil(s) * smooth(0.02, 0.2, c) * (1 - smooth(0.4, 0.8, c)) * patch(s.x, s.z, 6) * 1.3; } },
          { speciesIndex: row("gentian"), spacing: 0.3, colonyRadius: 1.2, scaleRange: [0.9, 1.5], suitability: only((s) => near(s, 46), (s) => soil(s) * (0.7 * site.halo(s.x, s.z) + 0.24 * verge(s)) * patch(s.x, s.z, 15) * near(s, 46)) },
          { speciesIndex: row("edelweiss"), spacing: 0.34, colonyRadius: 1, scaleRange: [0.9, 1.4], suitability: only((s) => site.halo(s.x, s.z), (s) => soil(s) * site.halo(s.x, s.z) * (1 - patch(s.x, s.z, 15)) * 0.9 * near(s, 46)) },
          { speciesIndex: row("marshMarigold"), spacing: 0.7, colonyRadius: 2, scaleRange: [0.8, 1.3], suitability: only(wetEdge, (s) => soil(s) * wetEdge(s) * patch(s.x, s.z, 17) * 0.4) },
          { speciesIndex: row("horsetail"), spacing: 0.34, colonyRadius: 2.6, scaleRange: [0.7, 1.2], suitability: only(wetEdge, (s) => soil(s) * wetEdge(s) * patch(s.x, s.z, 19, 1.4) ** 2) },
          { speciesIndex: row("yellowFlag"), spacing: 0.45, colonyRadius: 1.8, scaleRange: [0.8, 1.15], standsAt: () => 0.02, suitability: (s) => (s.height > -0.24 && s.height < 0.16 && !site.onRock(s.x, s.z) ? patch(s.x, s.z, 22, 1.6) ** 3 : 0) },
          { speciesIndex: row("meadowsweet"), spacing: 0.7, colonyRadius: 2.6, scaleRange: [0.7, 1.1], suitability: (s) => { const d = inland(s.x, s.z); return soil(s) * smooth(5, 8, d) * (1 - smooth(11, 15, d)) * patch(s.x, s.z, 24) ** 2 * (1 - lupins(s.x, s.z)); } },
          { speciesIndex: row("ladyFern"), spacing: 1.1, colonyRadius: 2.4, suitability: only((s) => site.coverAt(s.x, s.z), (s) => soil(s) * site.coverAt(s.x, s.z) * 0.6) },
          { speciesIndex: row("bilberry"), spacing: 0.7, colonyRadius: 3.4, suppressesTurf: true, suitability: only((s) => site.coverAt(s.x, s.z), (s) => soil(s) * site.coverAt(s.x, s.z) * 0.9) },
          { speciesIndex: row("redCampion"), spacing: 0.6, colonyRadius: 1.8, suitability: (s) => { const c = site.coverAt(s.x, s.z); return soil(s) * c * (1 - c) * patch(s.x, s.z, 27) * 2; } },
        ];
        const { lead, drift, rest, sown = [] } = g;
        // (The last word on a spot holds. A patch thins out toward its edge, which is ragged. What is sown stands thicker than it would by itself, and the other flowers make room for it: among a full meadow's it would hardly be seen.)
        const byHand = (r: FloraScatterRule): FloraScatterRule => {
          const { id } = PLANTS[r.speciesIndex], own = r.suitability, mine = sown.filter((p) => p.kinds.includes(id) || (p.much > 0 && MAKES_ROOM.has(id)));
          if (!mine.length) return r;
          // (By themselves they stand in colonies, with bare ground between; one kind that is sown stands there too, only thinner.)
          const alone = mine.filter((p) => p.much > 0 && p.kinds.length === 1 && p.kinds[0] === id), even = (s: FloraSiteSample) => 0.4 * alone.reduce((v, p) => Math.max(v, smooth(1.05, 0.7, Math.hypot(s.x - p.x, s.z - p.z) / p.r)), 0);
          return { ...r, ...(alone.length && { even }), suitability(s: FloraSiteSample) {
            // (From the last to the first, for as long as anything of what lay there before shows through: sixty patches on one meadow cost no more than a few.)
            let through = 1, laid = 0, rag = NaN, ground = NaN;
            for (let i = mine.length - 1; i >= 0 && through > 1e-3; i--) {
              const p = mine[i], dx = s.x - p.x, dz = s.z - p.z, far = dx * dx + dz * dz;
              if (far > 1.3225 * p.r * p.r) continue;
              if (rag !== rag) rag = 0.35 * (patch(s.x, s.z, 31, 0.5) - 0.5);
              const in_ = smooth(1.05, 0.7, Math.sqrt(far) / p.r + rag);
              if (!in_) continue;
              if (p.kinds.includes(id)) { if (p.much) laid += through * in_ * p.much * (p.kinds.length > 1 ? 1 : 1.8) * (ground !== ground ? (ground = soil(s)) : ground); through *= 1 - in_; } else through *= 1 - 0.8 * in_ * p.much;
            }
            return laid + (through > 1e-3 ? through * own(s) : 0);
          } };
        };
        if (!lead || !drift) return sown.length ? rules.map(byHand) : rules;
        return rules.map((r) => { const { id } = PLANTS[r.speciesIndex], most = lead[id] ?? 0, left = rest?.[id] ?? 1, own = r.suitability, shy = id.startsWith("lupin"); return { ...r, suitability: (s: FloraSiteSample) => clamp01(own(s) * left * (shy ? open(s) : 1) + (most ? most * soil(s) * open(s) * drift(s.x, s.z) : 0)) }; }).map(byHand);
      },
    },
    grass: {
      afar: true, species: grasses(),
      kindAt: (x, z, site) => {
        const y = heightAt(x, z), d = inland(x, z), path = pathAt(x, z), wx = x + east, wz = z + south, wild = Math.sin(wx * 0.083 + 1.1) * Math.sin(wz * 0.071 - 0.6) + 0.5 * Math.sin(wx * 0.19 - wz * 0.13);
        return y < 0.05 || d > 200 ? NO_GRASS : d < 6 * beach && patch(x, z, 22, 1.6) > 0.6 ? 3 : path > -1.2 || site.coverAt(x, z) > 0.3 ? 0 : wild > 0.35 ? 2 : 1;
      },
      much: (field, marks, xz, noise) => {
        const wide = texture(noise, xz.div(11.9).add(0.37)).level(float(0)), small = texture(noise, xz.div(2.1).add(0.11)).level(float(0)), hand = texture(noise, xz.div(0.53)).level(float(0));
        const rag = wide.g.sub(0.5).mul(0.9).add(small.r.sub(0.5).mul(0.7)).add(hand.b.sub(0.5).mul(0.35));
        const light = float(1).sub(smoothstep(0.4, 0.95, field.b.add(rag.mul(0.7)))), off = float(1).sub(max(smoothstep(-0.07, 0.11, field.g), smoothstep(-0.42, 0.2, field.g.add(rag.mul(0.62)))));
        // (It thins out into the pebbles, in tufts, and ends at the water: the ground takes the colour of what grows on it, and a lake's bed came out as old hay.)
        const shore = float(1).sub(smoothstep(0.35, 0.95, sandyAt(noise, xz, marks).add(rag.mul(0.75)))).mul(smoothstep(0.015, 0.075, field.r));
        const stands = light.mul(off).mul(shore).mul(float(1).sub(field.a.mul(0.85)));
        return vec3(stands, mix(float(0.45), float(1), smoothstep(0.25, 0.95, light.mul(off).mul(shore))), small.a.mul(0.45).add(hand.g.mul(0.55)));
      },
      among: (kind, which) => AMONG.reduce<Float>((row, [stand, low, high]) => mix(row, mix(mix(float(low), float(stand), step(0.44, which)), float(high), step(0.56, which)), step(abs(kind.sub(stand)), 0.5)) as unknown as Float, kind),
    },
    trees: {
      pack: "grove/lake.ctrees", shapes: SHAPES, stand, options: { species: SPECIES.map((n) => { const s = ALL_SPECIES.find((q) => q.name === n)!; return LEAVES[n] ? { ...s, leafColor: LEAVES[n] } : s; }), scans: SCANS },
      // (The birches less lime than their kind until they turn.)
      tintOf: (t) => (SPECIES[SHAPES[t.shape]?.species] === "Silver birch" ? ownOf([0.88 + 0.16 * turned, 0.8 + 0.2 * turned, 1.05 - 0.05 * turned], t.x + east, t.z + south, 0.44 - 0.2 * turned) : [1, 1, 1]),
      castOf: (t) => castOf(SPECIES[SHAPES[t.shape]?.species], t.x + east, t.z + south),
    },
    water: g.water,
    life: g.life,
    air: { turbidity: 2.2, hazeDensity: 0.34, hazeScaleHeight: 170 },
    skyline,
  };
}

export const LAKE: Place = {
  says: "A mountain lake in June: lupins down to a pebble shore, turquoise water, snow on the summits across it",
  where: { latitude: 45, turn: -8, beams: 0.5, mist: 0 },
  opens: { clock: 8.6, date: 168 },
  day: [4.4, 21.9],
  year: [128, 262],
  clouds: { cover: 0.5, seed: 64 },
  wind: new THREE.Vector3(0.9, 0.4, 2),
  views: [[9, 19, -12, -40, -1], [-8, 1, -60, -60, 1], [22, -3, -30, -40, 0], [-30, 16, 20, -30, -2], [40, 26, -20, 0, -4], [2, 62, 0, 0, 1]],
  heightAt,
  grounds: GROUNDS,
  dry: (x, z) => inland(x, z) > -0.4 && Math.abs(x) < 128 && z < 132,
  async make(renderer, clouds, first, telling) {
    telling("Raising the mountains");
    await new Promise((r) => setTimeout(r));
    const { range, landAt } = raiseLand();
    const look = { wood: (x: number, z: number, y: number, steep: number, hollow: number, flow: number) => (z > -240 && Math.hypot(x, z) < 330 ? 0 : standAt(x, z, y, steep, hollow, flow)), bare: 150, snow: 196, from: FAR - 14, to: 1390, noon: noonOf(LAKE.where, LAKE.opens.date), stone: { ribs: 0.55, beds: 0.5, warm: 0.5 }, seed: RANGE.seed, faces: bearingOf(LAKE.views[0]) };
    return makePlace(lakeLand(landAt, (o) => createRange(o, layRange(range, look), look), plant(landAt, range)), renderer, clouds, LAKE.wind, first, telling);
  },
};
