// The stones of a mountain valley (lake.ts) as plain numbers: what lies where, how wide it is, and a name for each that
// stays the same whatever else is changed there. The valley lays them, and a made place tells of them (made/tell.ts).

import { SCANNED, SCANNED_CLIFFS, SCANNED_COAST, type ScannedAsset, type ScannedPlacement, dice, scannedGroup, strewScanned } from "webgpu-rocks/scanned";
import { turned } from "./turned.ts";

// Limestone country, with a granite boulder here and there that the ice brought from elsewhere.
const { limestoneBoulder, limestonePavement, limestoneRubble, limestoneStack } = SCANNED_COAST, S = SCANNED, C = SCANNED_CLIFFS;
const GREY: readonly ScannedAsset[] = [limestoneBoulder, limestoneBoulder, S.boulderErratic, S.stoneAngular, S.stoneRound];
const FLAT: readonly ScannedAsset[] = [limestonePavement, S.stoneSlab], STANDING: readonly ScannedAsset[] = [S.stoneTall], STACKS: readonly ScannedAsset[] = [limestoneStack];
const EXTRA: readonly ScannedAsset[] = [C.graniteCliffWall, C.rockArch, C.rockPinnacle, C.caveMouth, C.hollowLog, C.rootPlate];
export const SMALL: readonly ScannedAsset[] = [limestoneRubble, S.stoneRound, S.stoneAngular], PEBBLES: readonly ScannedAsset[] = [S.cobbles, S.pebbles];
export const ASSETS = [...new Set([...GREY, ...FLAT, ...SMALL, ...PEBBLES, ...STANDING, ...STACKS, ...EXTRA])];

type Roll = () => number;
export const pick = <T,>(of: readonly T[], roll: Roll) => of[Math.floor(roll() * of.length)];
export const bump = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);

/** One stone, without the small ones beside it: how wide it is and how high over the ground (m). */
export interface Stone { name: string; x: number; z: number; kind: StoneShape; wide: number; high: number }
export type StoneShape = "boulder" | "slab" | "standing" | "stack" | "cliff" | "arch" | "pinnacle" | "cave" | "log" | "roots";
const shapeOf = (a: ScannedAsset): StoneShape =>
  FLAT.includes(a) ? "slab"
  : STANDING.includes(a) ? "standing"
  : STACKS.includes(a) ? "stack"
  : a === C.graniteCliffWall ? "cliff"
  : a === C.rockArch ? "arch"
  : a === C.rockPinnacle ? "pinnacle"
  : a === C.caveMouth ? "cave"
  : a === C.hollowLog ? "log"
  : a === C.rootPlate ? "roots"
  : "boulder";
const sizeOf = (a: ScannedAsset, scale: number) => ({ kind: shapeOf(a), wide: 2 * a.bounds.radius * scale, high: a.bounds.top * scale });
/** A stone's name is the half metre it lies on. */
const nameAt = (x: number, z: number) => `b${(Math.round(2 * (x + 160)) * 641 + Math.round(2 * (z + 160))).toString(36)}`;

/** What the ice and the water have left: where the land allows it, and none of those that were taken away (by their names). */
export interface Bed {
  inland(x: number, z: number): number;
  pathAt(x: number, z: number): number;
  beach: number;
  heads: readonly { x: number; z: number; long: number; wide: number }[];
  area: { x0: number; z0: number; width: number; depth: number };
  seed?: number;
  taken?: readonly string[];
}
interface Lying { x: number; z: number; main: ScannedAsset; scale: number; group: ScannedPlacement[] }
/** The stones of a valley, and the one of them that is a tower of slabs (whether it was taken away or not). */
interface Strewn extends Record<"heads" | "edge" | "meadow", Lying[]> { tower: Lying | null }
/** Heads of rock that run out into the water; what lies along its edge; and in the meadow a boulder that the ice once left, here and there. */
export function strewn({ inland, pathAt, area, beach, heads, seed = 0, taken = [] }: Bed, nearTrunk: (x: number, z: number, r: number) => boolean): Strewn {
  const gone = new Set(taken), left = (all: Lying[]) => (gone.size ? all.filter((s) => !gone.has(nameAt(s.x, s.z))) : all), clear = (x: number, z: number, r: number) => pathAt(x, z) < -r && !nearTrunk(x, z, r);
  const lay = (spacing: number, no: number, at: (x: number, z: number, roll: Roll) => Parameters<typeof scannedGroup>[0] | null): Lying[] => {
    const out: Lying[] = [];
    strewScanned({ ...area, spacing, seed: no + seed, at: (x, z, roll) => { const o = at(x, z, roll); if (o) out.push({ x, z, main: o.main, scale: o.scale ?? 1, group: scannedGroup(o) }); return null; } });
    return out;
  };
  const all = {
    heads: lay(3.4, 5, (x, z, roll) => {
      const head = heads.reduce((most, h) => Math.max(most, bump(x, z, h.x, h.z, h.long, h.wide)), 0);
      if (head < 0.3 || inland(x, z) < -7 || roll() > 0.35 + 0.65 * head) return null;
      const main = head > 0.6 && roll() < 0.3 ? pick(STACKS, roll) : roll() < 0.3 ? pick(FLAT, roll) : pick(GREY, roll);
      return { x, z, main, scale: 0.7 + 1.5 * head * roll(), moss: 0.4, beside: SMALL, crumbs: PEBBLES, count: [1 + Math.floor(roll() * 3), 2], roll };
    }),
    edge: lay(5.5, 9, (x, z, roll) => {
      const d = inland(x, z);
      if (d < -5 || d > 8 * beach || roll() > 0.4 * beach) return null;
      return { x, z, main: pick(GREY, roll), scale: 0.25 + 0.95 * roll() ** 2.2, moss: 0.2, beside: SMALL, crumbs: PEBBLES, count: [Math.floor(roll() * 3), 1 + Math.floor(roll() * 3)], roll };
    }),
    meadow: lay(14, 17, (x, z, roll) => (inland(x, z) > 11 && roll() < 0.5 && clear(x, z, 1.6) ? { x, z, main: pick(GREY, roll), scale: 0.4 + 1.1 * roll() ** 1.5, moss: 0.8, beside: SMALL, count: [Math.floor(roll() * 3), 0], roll } : null)),
  };
  // (Chosen before any was taken away: another boulder does not become a tower because the tower went.)
  const rocks = rocksOf({ heads, seed }), towers = all.heads.filter((s) => STACKS.includes(s.main) && rocks(s) === "lime");
  return { heads: left(all.heads), edge: left(all.edge), meadow: left(all.meadow), tower: towers.length ? towers.reduce((most, s) => (s.scale > most.scale ? s : most)) : null };
}

/** What rock a headland is of: limestone, or the granite the ice left, by turns. Nothing where a stone lies on none. */
function rocksOf({ heads, seed = 0 }: Pick<Bed, "heads" | "seed">) {
  const first = dice(311 + seed)() < 0.5 ? 0 : 1;
  return (p: { x: number; z: number }): "lime" | "granite" | null => {
    let most = 0.24, k = -1;
    heads.forEach((h, i) => { const v = bump(p.x, p.z, h.x, h.z, h.long * 1.15, h.wide * 1.15); if (v > most) { most = v; k = i; } });
    return k < 0 ? null : (k + first) % 2 === 0 ? "lime" : "granite";
  };
}
/** Another scan in a stone's place: so much as wide at its foot, and so much of its height let into the ground besides. */
interface Dress { asset: ScannedAsset; much?: number; sunk?: number }
/**
 * Which scan each stone is drawn as, or null where it stays the one it is. A headland is of one rock. Slabs piled into a tower
 * are a rare sight, so of all that were strewn one stands in a place, the largest on a limestone head, and the others are
 * boulders. What somebody asked for by its shape is left as it was asked for.
 */
function dresser(bed: Pick<Bed, "heads" | "seed">, tower: { x: number; z: number } | null, asked: readonly Put[] = []) {
  const rocks = rocksOf(bed), own = asked.filter((s) => s.kind);
  return (p: ScannedPlacement): Dress | null => {
    const was = p.asset as ScannedAsset, stood = was === limestoneStack ? 0.75 : 1, rock = rocks(p), here = (s: { x: number; z: number }) => s.x === p.x && s.z === p.z;
    if (PEBBLES.includes(was) || own.some(here) || (was === limestoneStack && tower && here(tower))) return null;
    if (!rock) return was === limestoneStack ? { asset: limestoneBoulder, much: stood } : FLAT.includes(was) || was === limestoneRubble ? null : { asset: was };
    if (rock === "lime") return was === limestonePavement || was === limestoneRubble ? null : { asset: was === S.stoneSlab ? limestonePavement : limestoneBoulder, much: stood };
    // (A pavement is broad and flat, a tower high: a boulder in place of one is less wide, or it would be a hill.)
    if (was === S.stoneSlab) return null;
    if (was === limestonePavement) return { asset: S.boulderErratic, much: 0.5, sunk: 0.25 };
    return (p.scale ?? 1) * was.bounds.foot > 0.5 ? { asset: S.boulderErratic, much: stood } : { asset: (p.seed ?? 0) < 0.5 ? S.stoneAngular : S.stoneRound };
  };
}
/** The stones as they are drawn: as many, in the same places. No two boulders of one scan lie on the same side. */
export function dressed(bed: Pick<Bed, "heads" | "seed"> & { stones?: readonly Put[] }, tower: { x: number; z: number } | null, laid: readonly ScannedPlacement[], heightAt: (x: number, z: number) => number): ScannedPlacement[] {
  const as = dresser(bed, tower, bed.stones);
  return laid.map((p) => { const to = as(p); return to ? turned(p, to.asset, p.asset as ScannedAsset, heightAt, to.much, to.sunk) : p; });
}
/** All of those that are wider than a step, by name. */
export const LARGE = 0.8;
export function largeStones(bed: Bed, nearTrunk: (x: number, z: number, r: number) => boolean): Stone[] {
  const { tower, heads, edge, meadow } = strewn(bed, nearTrunk), as = dresser(bed, tower);
  return [...heads, ...edge, ...meadow].map(({ x, z, main, scale, group }) => {
    const to = as(group[0]);
    return { name: nameAt(x, z), x, z, ...(to ? sizeOf(to.asset, (scale * main.bounds.foot * (to.much ?? 1)) / to.asset.bounds.foot) : sizeOf(main, scale)) };
  }).filter((s) => s.wide >= LARGE);
}

/** One that was put where it lies. `key`: its chances' own number. */
export interface Put { x: number; z: number; scale: number; key?: number; kind?: StoneShape }
/** At size 1 a stone that was asked for is so wide (m), whatever its shape. Those a place was dealt with have the size they were made in. */
const WIDE = 1.5;
/** Which stone it is, how large, and what lies beside it. */
export function putStone(s: Put, seed: number) {
  const roll = dice(900 + seed + (s.key ?? 0));
  let main: ScannedAsset =
    s.kind === "slab" ? S.stoneSlab
    : s.kind === "standing" ? S.stoneTall
    : s.kind === "stack" ? limestoneStack
    : s.kind === "cliff" ? C.graniteCliffWall
    : s.kind === "arch" ? C.rockArch
    : s.kind === "pinnacle" ? C.rockPinnacle
    : s.kind === "cave" ? C.caveMouth
    : s.kind === "log" ? C.hollowLog
    : s.kind === "roots" ? C.rootPlate
    : pick(GREY, roll);
  if (!s.kind) return { main, scale: s.scale, ...sizeOf(main, s.scale), roll };
  // Large hero formations and deadwood keep their natural world scale (size=1 -> native metres).
  if (s.kind === "cliff" || s.kind === "arch" || s.kind === "pinnacle" || s.kind === "cave" || s.kind === "log" || s.kind === "roots") {
    const scale = s.scale;
    return { main, scale, ...sizeOf(main, scale), roll };
  }
  // (A small one made far larger than it is shows it.)
  if (WIDE * s.scale > 4.4 * main.bounds.radius && s.kind === "boulder") main = limestoneBoulder;
  const scale = (WIDE * s.scale) / (2 * main.bounds.radius);
  return { main, scale, ...sizeOf(main, scale), roll };
}
export const putStones = (stones: readonly Put[], seed: number): ScannedPlacement[] => stones.flatMap((s, i) => {
  const { main, scale, roll } = putStone({ key: i, ...s }, seed);
  // Dealt stones (!s.kind) stay bit-identical for approved seeds 1..24; explicit monoliths/formations stand alone without cairn scatter.
  const lone = s.kind === "standing" || s.kind === "stack" || s.kind === "cliff" || s.kind === "arch" || s.kind === "pinnacle" || s.kind === "cave" || s.kind === "log" || s.kind === "roots";
  const count: [number, number] = !s.kind ? [Math.floor(roll() * 3), 1] : lone ? [0, 0] : [Math.floor(roll() * 2), 0];
  return scannedGroup({ x: s.x, z: s.z, main, scale, moss: 0.8, beside: SMALL, count, roll });
});
