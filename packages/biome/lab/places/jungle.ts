// A pool in the rain forest, one morning: the sun comes in where a great tree has fallen, over a wall of mossy rock and
// down through the steam, on tree ferns, bananas and lotus.

import * as THREE from "three/webgpu";
import { float, length, max, mix, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, type FloraSpecies } from "webgpu-flora";
import { SCANNED, SCANNED_STRIDE, type ScannedPlacement, dice, scannedGroup, strewScanned } from "webgpu-rocks/scanned";
import { ALL_SPECIES } from "webgpu-trees";
import { GROUND_RECIPES, type GroundRecipe } from "../../src/index.ts";
import { seasonOn } from "../grove/hours.ts";
import type { Placed } from "../grove/layout.ts";
import type { Place } from "./index.ts";
import { LEAVES, SCANS, SHAPES, SPECIES } from "./jungleWood.ts";
import type { PlaceGrounds } from "./grounds.ts";
import { type PlaceOf, makePlace } from "./make.ts";
import { distanceTo } from "./path.ts";
import type { Vine } from "./vines.ts";

const SIDE = 256, FAR = 230, TAU = Math.PI * 2;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);

/** How far out from the pool's middle a place is: 1 at its edge. */
export function shore(x: number, z: number): number {
  const a = Math.atan2(z + 3, x), wobble = 1 + 0.09 * Math.sin(a * 2 + 0.4) + 0.08 * Math.sin(a * 3 + 1.2) + 0.03 * Math.sin(a * 7);
  return Math.hypot(x / 14.5, (z + 3) / 8.6) / wobble;
}
/** Metres in behind the foot of the wall of rock at the pool's north side: positive on it. */
const behind = (x: number, z: number) => -12 + 0.017 * x * x + 0.9 * Math.sin(x * 0.42 + 1) + 0.4 * Math.sin(x * 1.13) - z;
/** How much of the wall there is, along it: whole behind the pool, and gone into the slope on either hand. */
const wall = (x: number) => 1 - smooth(13, 27, Math.abs(x + 1) + 1.6 * Math.sin(x * 0.31));
/** Where a stream comes over it: how far east, and how high the wall is there. */
const FALL = -3.4, TOP = 6.6;
/** Metres to either side of the stream's middle, above the wall. */
const beside = (x: number, b: number) => Math.abs(x - FALL - 0.5 * Math.sin(Math.max(0, b - 3) * 0.4));

export function heightAt(x: number, z: number): number {
  const s = shore(x, z), r = Math.hypot(x, z), b = behind(x, z), w = wall(x);
  const bed = -1.5 * (1 - smooth(0.25, 1.02, s)), bank = 0.34 * smooth(0.98, 1.25, s) + 0.5 * smooth(1.25, 2.4, s);
  const roll = (0.6 * Math.sin(x * 0.083 + 0.7) * Math.sin(z * 0.091 - 0.4) + 0.22 * Math.sin(x * 0.21 - z * 0.17) + 0.05 * Math.sin(x * 0.71 + z * 0.53)) * smooth(1.2, 2.4, s);
  // (In two steps, with a ledge between them that ferns stand on.)
  const cliff = w * (3.3 * smooth(0, 1.5, b) + 3.1 * smooth(2.5, 4, b + 0.5 * Math.sin(x * 0.5)) + 1.4 * smooth(5, 18, b));
  const y = bed + bank + roll + cliff + 3.6 * bump(x, z, -44, 16, 20, 18) + 3 * bump(x, z, 40, 26, 18, 16) + 30 * smooth(38, 190, r);
  // The stream: a bed for it above the wall, one upright face under its lip, and deep water before that.
  const run = smooth(2, 1.05, beside(x, b)) * smooth(-2.4, -1, b) * (1 - smooth(16, 22, b));
  return run > 0 ? y + (Math.min(y, -0.62) * (1 - smooth(1.15, 1.6, b)) + (TOP - 0.12 + 0.05 * Math.max(0, b - 1.6)) * smooth(1.15, 1.6, b) - y) * run : y;
}

const fromPath = distanceTo([[26, 92], [17, 66], [9, 44], [4, 27], [-6, 15.5], [-17.5, 9], [-23, -2], [-29, -14], [-39, -26], [-54, -36], [-78, -44]]);
const pathAt = (x: number, z: number) => 0.7 + 0.2 * Math.sin(x * 0.8 + z * 0.7) - fromPath(x, z);
const patch = (x: number, z: number, k: number, size = 1) => clamp01(0.5 + 1.1 * Math.sin((x * 0.17 + k * 2.1) / size + 1.4 * Math.sin((z * 0.13 + k) / size)) * Math.sin((z * 0.19 - k * 1.3) / size + 1.2 * Math.sin((x * 0.1 - k) / size)));

// ---- Trees ----
/** Where the great tree stood that let the light in: a gap in the wood toward the morning sun (bearing, 0 north, east positive). */
const GAP = 0.52;
export function plant(): Placed[] {
  const out: Placed[] = [], roll = dice(907), shape = (id: string) => { const i = SHAPES.findIndex((s) => s.id === id); if (i < 0) throw new Error(`no shape "${id}"`); return i; };
  const put = (x: number, z: number, id: string, scale: number) => out.push({ x, z, y: heightAt(x, z) - 0.06, shape: shape(id), scale, yaw: roll() * Math.PI * 2 });
  const gap = (x: number, z: number) => { const b = Math.atan2(x, -z) - GAP, off = Math.atan2(Math.sin(b), Math.cos(b)); return Math.exp(-((off / 0.3) ** 2)) * (1 - smooth(62, 92, Math.hypot(x, z))); };
  // By hand, round the pool: a giant on the bank behind the walker, one across the water, palms that lean in from the edge.
  for (const [x, z, id, s] of [[-24, 17, "giant", 1], [22, -21, "giantLean", 0.94], [-15, -25, "giantLean", 1], [21, 13, "canopyWide", 0.94], [12.5, 22, "palmTall", 1], [15.4, 19.6, "palm", 1], [-19.6, 1.6, "palm", 0.92], [18.6, -8.6, "palmTall", 0.9], [4, -21, "palm", 1.05], [30, -4, "longleafWide", 0.95], [-32, -10, "canopyWide", 0.9], [-9, 29, "longleafTall", 0.95], [-20.5, -14, "palm", 0.8], [17, 27.5, "longleafYoung", 1.05], [-12.6, 21.6, "longleafYoung", 0.9]] as const) put(x, z, id, s);
  const reach = (t: Placed) => SHAPES[t.shape].crownRadius * t.scale;
  // The wood itself: crowns that touch and overlap.
  for (let tries = 0; tries < 20000 && out.length < 330; tries++) {
    const a = roll() * Math.PI * 2, r = 25 + 98 * Math.sqrt(roll()), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (pathAt(x, z) > -2.2 || shore(x, z) < 1.7 || Math.abs(behind(x, z) - 2) < 3 * wall(x) || (behind(x, z) > 0 && Math.abs(x - FALL) < 3 && z > -36) || roll() < 0.97 * gap(x, z)) continue;
    // (Round the clearing palms and giants on tall bare trunks, which let the light in; the closed crowns stand behind them.)
    const what = roll() * (r < 58 ? 0.7 : 1), id = what < 0.09 ? "giant" : what < 0.2 ? "giantLean" : what < 0.33 ? "palmTall" : what < 0.4 ? "palm" : what < 0.5 ? "longleafWide" : what < 0.62 ? "longleafTall" : what < 0.8 ? "canopyWide" : "canopyTall", scale = 0.82 + 0.34 * roll(), own = SHAPES[shape(id)].crownRadius * scale;
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 0.62 * (reach(t) + own))) continue;
    put(x, z, id, scale);
  }
  // What waits under it for a gap, thickest where one is. Farther in it closes the wood: no light comes through it from beyond.
  const tall = out.length;
  for (let tries = 0; tries < 16000 && out.length < tall + 520; tries++) {
    const a = roll() * Math.PI * 2, r = 20 + 104 * roll() ** 0.62, x = Math.cos(a) * r, z = Math.sin(a) * r, g = gap(x, z);
    if (pathAt(x, z) > -1.6 || shore(x, z) < 1.9 || Math.abs(behind(x, z) - 2) < 2.6 * wall(x) || (behind(x, z) > 0 && Math.abs(x - FALL) < 2.4 && z > -36) || (r < 40 && roll() < 0.6 * g) || out.some((t, i) => Math.hypot(t.x - x, t.z - z) < (i < tall ? 1.9 : 3.4))) continue;
    const what = roll();
    put(x, z, r < 58 ? (what < 0.45 ? "palm" : what < 0.75 ? "edgeLong" : "longleafYoung") : what < 0.14 ? "palm" : what < 0.44 ? "edge" : what < 0.72 ? "edgeLong" : what < 0.86 ? "magnoliaYoung" : "longleafYoung", (0.55 + 0.6 * roll()) * (1 - 0.35 * g));
  }
  return out;
}

/** Lianas, leafy climbers, and hanging moss curtains round the clearing and down the north cliff wall. */
function hang(stand: readonly Placed[]): Vine[] {
  const roll = dice(311), out: Vine[] = [], big = stand.filter((t) => ["giant", "giantLean", "canopyWide", "canopyTall", "longleafWide", "longleafTall"].includes(SHAPES[t.shape].id) && Math.hypot(t.x, t.z) < 62);
  const up = (t: Placed, out2: number, a: number, y: number): [number, number, number] => [t.x + Math.sin(a) * out2, t.y + y, t.z + Math.cos(a) * out2];
  for (const t of big) {
    const s = SHAPES[t.shape], base = s.crownBase * t.scale, reach = s.crownRadius * t.scale;
    for (let k = Math.floor(1 + roll() * 5); k > 0; k--) {
      const a = roll() * TAU, from = up(t, (0.2 + 0.45 * roll()) * reach, a, base + (0.1 + 0.25 * roll()) * (s.height * t.scale - base)), land = heightAt(from[0], from[2]);
      if (pathAt(from[0], from[2]) > -1) continue;
      out.push({ from, down: roll() < 0.3 ? land - 0.1 : land + 1.4 + 4.5 * roll(), thick: 0.025 + 0.055 * roll() ** 2, seed: roll(), kind: "liana", leafy: roll() < 0.58, leafScale: 0.85 + 0.5 * roll() });
    }
    // Delicate hanging moss & beard-lichen curtains draping from clearing-edge boughs
    if (Math.hypot(t.x, t.z) < 42) {
      for (let c = Math.floor(2 + roll() * 4); c > 0; c--) {
        const a = roll() * TAU, from = up(t, (0.28 + 0.52 * roll()) * reach, a, base + (0.04 + 0.2 * roll()) * (s.height * t.scale - base)), land = heightAt(from[0], from[2]);
        const drop = Math.min(from[1] - (land + 1.8), 1.6 + 3.2 * roll());
        if (drop < 1.0 || pathAt(from[0], from[2]) > -0.6) continue;
        out.push({ from, down: from[1] - drop, thick: 0.045 + 0.04 * roll(), seed: roll(), kind: "curtain" });
      }
    }
    for (const q of big) {
      const d = Math.hypot(q.x - t.x, q.z - t.z);
      if (q === t || d > 17 || d < 5 || roll() > 0.16) continue;
      const a = Math.atan2(q.x - t.x, q.z - t.z), y = base * (0.75 + 0.3 * roll()), from = up(t, SHAPES[t.shape].trunkRadius * t.scale * 0.6, a, y), to = up(q, SHAPES[q.shape].trunkRadius * q.scale * 0.6, a + Math.PI, SHAPES[q.shape].crownBase * q.scale * (0.75 + 0.3 * roll()));
      const mid = heightAt((from[0] + to[0]) / 2, (from[2] + to[2]) / 2), sag = Math.min(0.45 * d, (from[1] + to[1]) / 2 - mid - 2.6);
      if (sag > 0.5) out.push({ from, to, sag: sag * (0.45 + 0.55 * roll()), thick: 0.035 + 0.06 * roll(), seed: roll(), kind: "liana", leafy: roll() < 0.55, leafScale: 0.9 + 0.45 * roll() });
    }
  }
  // Leafy cliff climbers draping freely down the front of the mossy north rock wall beside the waterfall
  const wallRoll = dice(619);
  for (let x = -15; x <= 14; x += 1.65) {
    if (Math.abs(x - FALL) < 2.8 || wall(x) < 0.35 || wallRoll() < 0.25) continue;
    const jx = x + (wallRoll() - 0.5) * 0.8;
    const zFoot = behind(jx, 0);
    const zTop = zFoot - (1.2 + 0.6 * wallRoll());
    const yTop = Math.max(5.8, heightAt(jx, zTop) + 0.45);
    const drop = 2.6 + 3.0 * wallRoll();
    const zBot = zFoot + (0.45 + 0.55 * wallRoll());
    out.push({
      from: [jx, yTop, zTop],
      to: [jx + (wallRoll() - 0.5) * 0.65, Math.max(0.65, yTop - drop), zBot],
      sag: 0.35 + 0.4 * wallRoll(),
      thick: 0.014 + 0.008 * wallRoll(),
      seed: wallRoll(),
      kind: "climber",
      leafy: true,
      leafScale: 0.95 + 0.45 * wallRoll(),
    });
  }
  return out;
}

// ---- Rock and dead wood ----
const S = SCANNED, BIG = [S.boulderErratic, S.boulderRugged, S.boulderSplit], MIDDLING = [S.stoneAngular, S.stoneRound, S.stoneSlab, S.stoneTall], LOOSE = [S.cobbles, S.pebbles], TWIGS = [S.branchForked, S.branchShort];
function layStones(site: { coverAt(x: number, z: number): number; nearTrunk(x: number, z: number, r: number): boolean }): ScannedPlacement[] {
  const all: ScannedPlacement[] = [], area = { x0: -72, z0: -72, width: 144, depth: 144 }, pick = <T,>(of: readonly T[], roll: () => number) => of[Math.floor(roll() * of.length)];
  const clear = (x: number, z: number, r: number) => pathAt(x, z) < -r && !site.nearTrunk(x, z, r);
  // The wall: great blocks one over another, up both its steps.
  all.push(...strewScanned({ x0: -28, z0: -26, width: 56, depth: 30, spacing: 1.5, seed: 4, at: (x, z, roll) => {
    const b = behind(x, z), w = wall(x);
    if (w < 0.15 || b < -1.3 || b > 5.4 || roll() > 0.35 + 0.6 * w || Math.abs(x - FALL) < 1.9) return null;
    const main = roll() < 0.42 ? S.outcropSlabs : pick(BIG, roll), step = Math.min(Math.abs(b - 0.75), Math.abs(b - 3.2));
    return { x, z, asset: main, scale: (0.85 + 1.1 * roll()) * (1.25 - 0.32 * Math.min(1.6, step)), yaw: roll() * 6.28, seed: roll(), moss: 0.8 + 0.4 * roll(), sink: 0.1 + 0.2 * roll(), bed: 0.35 };
  } }));
  // The two jambs the stream comes down between, and what has broken off them.
  const by = (dx: number, b: number, asset: (typeof S)[keyof typeof S], scale: number, yaw: number, sink = 0.15) => { const x = FALL + dx; all.push({ x, z: behind(x, 0) - b, asset, scale, yaw, seed: Math.abs(Math.sin(dx * 7 + b)), moss: 1, sink, bed: 0.3 }); };
  by(-2.3, 0.5, S.outcropSlabs, 1.5, 0.3); by(-2.2, 2.1, S.boulderErratic, 1.7, 1.4); by(-2.5, 3.4, S.outcropSlabs, 1.6, 2.8); by(-1.75, 2.5, S.boulderRugged, 1.1, 0.9);
  by(2.4, 0.7, S.boulderErratic, 1.6, 4.1); by(2.2, 2.2, S.outcropSlabs, 1.7, 5.2); by(2.6, 3.6, S.boulderRugged, 1.8, 2.2); by(1.7, 2.7, S.boulderSplit, 0.9, 3.4);
  // On its lip, by hand and by height, for the ground falls away beside it: one at either end, and one that parts the thin strand from the rest.
  for (const [dx, b, asset, scale, yaw, y] of [[-1.3, 1.78, S.stoneAngular, 0.78, 2.6, 0.24], [-1.55, 2.75, S.boulderRugged, 0.72, 0.4, 0.2], [0.87, 1.62, S.stoneAngular, 0.44, 1.2, 0.14], [1.86, 1.86, S.stoneRound, 1.3, 3.3, 0.48], [1.7, 3, S.stoneAngular, 0.8, 4.4, 0.2]] as const) all.push({ x: FALL + dx, z: behind(FALL + dx, 0) - b, y: TOP - y, asset, scale, yaw, seed: Math.abs(Math.sin(dx * 5 + b)), moss: 0.9, bed: 0 });
  by(-2, -1.1, S.boulderSplit, 0.85, 2.1, 0.3); by(1.9, -1.5, S.boulderRugged, 0.95, 0.5, 0.25); by(0.7, -2.6, S.stoneRound, 0.9, 1.1, 0.2); by(-1.1, -2.2, S.stoneAngular, 0.7, 5, 0.2);
  // Round the pool: blocks with their feet in the water, and smaller ones between them.
  all.push(...strewScanned({ x0: -22, z0: -18, width: 44, depth: 32, spacing: 1.9, seed: 5, at: (x, z, roll) => {
    const s = shore(x, z);
    if (s < 0.86 || s > 1.2 || pathAt(x, z) > -0.5 || roll() > 0.32 + 0.4 * patch(x, z, 3)) return null;
    return { x, z, asset: roll() < 0.3 ? pick(BIG, roll) : pick(MIDDLING, roll), scale: 0.35 + 0.75 * roll() ** 1.6, yaw: roll() * 6.28, seed: roll(), moss: 0.75 + 0.35 * roll(), lean: 0.16 * roll(), leanTo: roll() * 6.28, sink: 0.05 * roll(), bed: 0.3 };
  } }));
  all.push(...strewScanned({ x0: -22, z0: -18, width: 44, depth: 32, spacing: 0.8, seed: 6, at: (x, z, roll) => { const y = heightAt(x, z); return y > -0.3 && y < 0.24 && shore(x, z) < 1.3 && roll() < 0.42 ? { x, z, asset: pick(LOOSE, roll), scale: 0.8 + 0.7 * roll(), seed: roll(), moss: 0.35 * roll(), sink: 0.02 * roll() } : null; } }));
  // The wood: a mossy stone here and there, and what has fallen from above.
  all.push(...strewScanned({ ...area, spacing: 7, seed: 8, at: (x, z, roll) => (roll() < 0.34 && clear(x, z, 1.4) && shore(x, z) > 1.35 ? scannedGroup({ x, z, main: pick(BIG, roll), scale: 0.45 + 0.75 * roll() ** 1.4, moss: 0.9 + 0.3 * roll(), beside: MIDDLING, crumbs: LOOSE, count: [Math.floor(roll() * 3), Math.floor(roll() * 4)], roll }) : null) }));
  all.push({ x: 13.4, z: -15.5, asset: S.trunkDown, scale: 2.1, yaw: 0.9, seed: 0.3, moss: 1.15, sink: 0.12 }, { x: 9.6, z: 14.2, asset: S.trunkDown, scale: 1.25, yaw: 2.6, seed: 0.7, moss: 1.1 });
  all.push(...strewScanned({ ...area, spacing: 9, seed: 21, at: (x, z, roll) => {
    if (roll() > 0.55 * site.coverAt(x, z) || !clear(x, z, 1.5) || shore(x, z) < 1.4) return null;
    const what = roll();
    return { x, z, asset: what < 0.3 ? S.fallenLog : what < 0.62 ? S.trunkDown : what < 0.76 ? S.snag : S.stump, scale: 0.9 + 0.6 * roll(), yaw: roll() * 6.28, seed: roll(), moss: 0.95 + 0.3 * roll() };
  } }));
  all.push(...strewScanned({ ...area, spacing: 1.9, seed: 31, at: (x, z, roll) => (roll() < 0.3 * site.coverAt(x, z) && pathAt(x, z) < -0.4 && shore(x, z) > 1.2 ? { x, z, asset: pick(TWIGS, roll), scale: 0.6 + 0.9 * roll(), seed: roll(), moss: 1.2 * roll(), bed: 0.5 } : null) }));
  return all;
}

/**
 * A block on the wall stands on the ledge, on another block, or it is part of the wall. Those that had nothing under them
 * hung in the air by their backs: they are let into the rock behind them until no light shows under their front.
 */
function setIn(rows: Float32Array): Float32Array {
  const out = rows.slice(), assets = Object.values(SCANNED), n = SCANNED_STRIDE;
  // (Each as an egg: its middle, half its height, half its width.)
  const all = Array.from({ length: rows.length / n }, (_, i) => { const r = rows.subarray(i * n, i * n + n), a = assets[r[3]], { top, under, foot } = a.bounds, s = r[8]; return { i, x: r[0], y: r[1] + ((top - under) / 2) * s, z: r[2], tall: ((top + under) / 2) * s, wide: foot * s * 1.05, stone: a.stuff === "stone" && top > 0.2 }; }).filter((t) => t.stone && Math.abs(t.x) < 34 && t.z < 1 && t.z > -34);
  const steepAt = (x: number, z: number) => { const e = 0.6; return [(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)] as const; };
  for (const t of all.sort((p, q) => p.y - q.y)) {
    const [gx, gz] = steepAt(t.x, t.z), steep = Math.hypot(gx, gz);
    // (The jambs and the lip of the stream were set by hand, stone by stone.)
    if (steep < 0.45 || Math.abs(t.x - FALL) < 3.1) continue;
    const dx = -gx / steep, dz = -gz / steep, beside = all.filter((o) => o !== t && o.y < t.y - 0.1 && Math.hypot(o.x - t.x, o.z - t.z) < o.wide + t.wide);
    /** The most air there is under its front, let in so far. */
    const gap = (into: number) => Math.max(...[0.15, 0.4, 0.65].map((d) => {
      const x = t.x + dx * (d * t.wide - into), z = t.z + dz * (d * t.wide - into), low = t.y - t.tall * Math.sqrt(1 - d * d);
      return low - beside.reduce((h, o) => { const q = Math.hypot(o.x - x, o.z - z) / o.wide; return q < 1 ? Math.max(h, o.y + o.tall * Math.sqrt(1 - q * q)) : h; }, heightAt(x, z));
    }));
    let into = 0;
    while (gap(into) > 0.06 && into < 1.25 * t.wide) into += 0.08 * t.wide;
    t.x -= dx * into; t.z -= dz * into;
    out[t.i * n] = t.x; out[t.i * n + 2] = t.z;
  }
  return out;
}

// ---- Plants ----
const F = FLORA_SPECIES as Readonly<Record<string, FloraSpecies>>;
const PLANTS = ["treeFern", "banana", "bamboo", "elephantEar", "monstera", "heliconia", "birdsNestFern", "bromeliad", "calathea", "birdOfParadise", "lotus", "royalFern", "ladyFern", "swordFern", "hartstongueFern", "groundIvy", "nurseLog"].map((id) => F[id]);
const row = (id: string) => { const i = PLANTS.findIndex((s) => s.id === id); if (i < 0) throw new Error(`no plant "${id}"`); return i; };

const wetter = (r: GroundRecipe, tone: string, tone2: string): GroundRecipe => ({ ...r, bed: { ...r.bed, tone, tone2 } });
/** What the wood drops goes to earth within months here: browns that are nearly grey, and here and there a leaf that has just come down. */
const ROTTED = ["#5a4a38", "#6b5842", "#4a3c2d", "#7a674b", "#61553c", "#83704f"];
const litter: GroundRecipe = { ...GROUND_RECIPES.rainforest, id: "jungleLitter", bed: { ...GROUND_RECIPES.rainforest.bed, tone: "#38291c", tone2: "#463525" }, falls: GROUND_RECIPES.rainforest.falls.map((f) => (f.fall === "leaves" ? { ...f, of: ["tropic", "magnolia"], tones: (f.deep ?? 1) < 0.2 ? ["#8d7a3c", "#7d6d45", "#6d6b35"] : ROTTED } : f.fall === "moss" ? { ...f, patch: { cells: 3, share: 0.3, sharp: 0.7 } } : f)) };

/** And what has lain longest: nearly soil, with moss on it. */
const mould: GroundRecipe = { ...litter, id: "jungleMould", bed: { ...litter.bed, tone: "#2b2118", tone2: "#392c1f" }, falls: litter.falls.map((f) => (f.fall === "leaves" ? { ...f, deep: (f.deep ?? 1) * 0.55, tones: ["#46392b", "#574733", "#3b3024", "#5f5340"], rot: [0.75, 1] as [number, number] } : f.fall === "moss" ? { ...f, patch: { cells: 3, share: 0.4, sharp: 0.7 } } : f)) };

const GROUNDS: PlaceGrounds = {
  file: "grove/jungle.grounds",
  of: [
    { recipe: litter, seed: 3 },
    { recipe: mould, seed: 5 },
    { recipe: GROUND_RECIPES.featherMoss, seed: 2 },
    { recipe: wetter(GROUND_RECIPES.riverBed, "#4b4231", "#5c523d"), seed: 4 },
    { recipe: GROUND_RECIPES.woodPath, seed: 6 },
  ],
};

const STAND = plant();
export const JUNGLE_LAND: PlaceOf = {
  side: SIDE, cell: 0.5, far: FAR, heightAt, pathAt,
  // (Wet stones by the water and in the stream; rock near by; where moss lies.)
  marksAt: (x, z, site) => [Math.max(smooth(1.32, 1.04, shore(x, z) + 0.16 * (patch(x, z, 5, 0.5) - 0.5)), smooth(2.5, 1.5, beside(x, behind(x, z))) * smooth(-1, 0.5, behind(x, z)) * smooth(24, 16, behind(x, z))), site.halo(x, z), clamp01(0.75 * patch(x, z, 9, 0.8) + 0.8 * smooth(18, 34, site.slopeAt(x, z)))],
  laidAt: (xz, height) => vec2(xz.x, xz.y.sub(height)) as unknown as THREE.Node<"vec2">,
  grounds: GROUNDS,
  // (A gneiss much like the boulders'. Moss has the ledges on it and whatever is not quite upright.)
  face: { rock: "slate_schist", wide: 4.2, tone: [0.13, 0.119, 0.098], from: 0.84, to: 0.66, moss: { tone: [0.03, 0.045, 0.012], much: 0.5 } },
  lies: ({ field, marks, wide, small, outside, up }) => {
    const rag = wide.r.sub(0.5).add(small.g.sub(0.5).mul(0.6)), inner = float(1).sub(outside);
    const mud = smoothstep(0.25, 0.75, marks.x.add(rag.mul(0.7))).mul(smoothstep(0.55, 0.8, up.y)).toVar(), trod = smoothstep(-0.4, 0.4, field.g.add(rag.mul(0.8))).mul(inner).toVar(), moss = smoothstep(0.42, 0.72, max(marks.y.mul(0.85), marks.z.mul(0.8)).add(rag.mul(0.6))).mul(float(1).sub(mud)).mul(float(1).sub(trod)).toVar();
    const rest = float(1).sub(mud).mul(float(1).sub(trod)).mul(float(1).sub(moss.mul(0.92))).toVar(), old = smoothstep(0.36, 0.64, wide.g.add(small.r.sub(0.5).mul(0.3)));
    return [rest.mul(float(1).sub(old)), rest.mul(old), moss, mud, trod.mul(float(1).sub(mud.mul(0.6)))];
  },
  // (Damp all of it, and darker where the crowns close. Deep in the wood one sees what grows on it, not the ground.)
  tone: ({ xz, noise, field, up }) => {
    const far = texture(noise, xz.div(61)), deep = smoothstep(44, 84, length(xz)), upright = smoothstep(0.75, 0.5, up.y);
    return mix(vec3(0.62, 0.72, 0.76), vec3(0.8, 0.88, 0.9), far.r).mul(mix(float(1), float(0.78), field.b)).mul(mix(vec3(1), vec3(0.72, 0.8, 0.72), upright)).mul(mix(vec3(1), vec3(0.34, 0.86, 0.42), deep)) as unknown as THREE.Node<"vec3">;
  },
  wet: ({ field, small, wide }) => max(smoothstep(0.26, 0.04, field.r.add(small.r.sub(0.5).mul(0.16))), smoothstep(0.56, 0.74, wide.b).mul(0.45)) as unknown as THREE.Node<"float">,
  stones: { assets: Object.values(SCANNED), half: 72, lay: layStones, drawn: (_, rows) => setIn(rows), moss: 1.1, lichen: 0.35, litter: 0.35 },
  litter: { kinds: ["pebbles", "twigs"], rock: [[0.1, 0.095, 0.08], [0.24, 0.23, 0.2]], lies: ({ field, marks, small, wide }) => {
    const drift = small.r.mul(0.7).add(wide.b.mul(0.7)), dry = smoothstep(0.03, 0.12, field.r), path = smoothstep(-0.6, -0.1, field.g).mul(float(1).sub(smoothstep(0.1, 0.7, field.g).mul(0.7)));
    return { pebbles: max(marks.x.mul(0.3), path.mul(0.4)).mul(drift).mul(dry), twigs: smoothstep(0.1, 0.6, field.b).mul(0.55).add(0.08).mul(drift).mul(dry) };
  } },
  plants: {
    species: PLANTS, half: 100, most: 36000, seed: 12, posts: { treeFern: 0.2, bamboo: 0.7, banana: 0.2 },
    rules: (site) => {
      type At = FloraSiteSample;
      const soil = (s: At, r = 0.5) => (s.height > 0.1 && (Math.abs(s.x - FALL) > 1.25 || Math.abs(behind(s.x, s.z) - 8) > 9.5) && !site.onRock(s.x, s.z) && !site.nearTrunk(s.x, s.z, 0.35) && pathAt(s.x, s.z) < -r ? 1 : 0), cover = (s: At) => site.coverAt(s.x, s.z), out = (s: At) => shore(s.x, s.z);
      const near = (s: At, r: number) => 1 - smooth(r * 0.7, r, Math.hypot(s.x, s.z)), edge = (s: At) => { const c = cover(s); return clamp01(1.3 - 1.2 * c) * smooth(1.18, 1.5, out(s)); }, verge = (s: At) => smooth(-5, -1.2, pathAt(s.x, s.z)), wet = (s: At) => 1 - smooth(1.25, 1.8, out(s));
      /** Nothing tall between the south bank and the water: it is what one has come to see. */
      const sight = (s: At) => 1 - bump(s.x, s.z, -1, 12, 9, 7), ledge = (s: At) => wall(s.x) * bump(behind(s.x, s.z), 0, 2, 0, 1.3, 1), bamboos = (s: At) => bump(s.x, s.z, -41, -22, 17, 14);
      return [
        { speciesIndex: row("bamboo"), spacing: 3.3, colonyRadius: 6, scaleRange: [0.8, 1.25], suitability: (s) => soil(s, 1.7) * (1.3 * bamboos(s) + 0.05 * edge(s) * (Math.hypot(s.x, s.z) > 26 ? 1 : 0)) },
        { speciesIndex: row("treeFern"), spacing: 4, colonyRadius: 9, scaleRange: [0.62, 1.35], suitability: (s) => soil(s, 1.5) * sight(s) * (1 - bamboos(s)) * (0.42 + 0.7 * ledge(s) + 0.3 * verge(s)) * smooth(1.22, 1.5, out(s)) },
        { speciesIndex: row("banana"), spacing: 3, colonyRadius: 5, scaleRange: [0.6, 1.2], suitability: (s) => soil(s, 1.6) * sight(s) * (1 - bamboos(s)) * edge(s) * patch(s.x, s.z, 7, 0.9) * 1.1 },
        { speciesIndex: row("elephantEar"), spacing: 1.7, colonyRadius: 4, scaleRange: [0.55, 1.25], suitability: (s) => soil(s, 1) * sight(s) * (0.75 * wet(s) * patch(s.x, s.z, 11, 0.7) + 0.16 * edge(s)) },
        { speciesIndex: row("heliconia"), spacing: 1.7, colonyRadius: 4, scaleRange: [0.6, 1.15], suitability: (s) => soil(s, 1.1) * sight(s) * edge(s) * patch(s.x, s.z, 15, 0.8) ** 2 * 1.2 },
        { speciesIndex: row("birdOfParadise"), spacing: 1.4, colonyRadius: 3, scaleRange: [0.7, 1.15], suitability: (s) => soil(s, 0.9) * edge(s) * patch(s.x, s.z, 18, 0.8) ** 3 * 0.9 },
        { speciesIndex: row("monstera"), spacing: 1.8, colonyRadius: 4, scaleRange: [0.5, 1.25], suitability: (s) => soil(s, 0.9) * (0.35 + 0.65 * sight(s)) * near(s, 74) * (0.3 + 0.3 * cover(s) + 0.4 * ledge(s)) * smooth(1.15, 1.35, out(s)) * patch(s.x, s.z, 21, 0.8) * 1.3 },
        { speciesIndex: row("birdsNestFern"), spacing: 1.7, colonyRadius: 3, scaleRange: [0.5, 1.3], suitability: (s) => soil(s, 0.8) * near(s, 70) * (0.2 * cover(s) + 0.5 * ledge(s) + 0.3 * site.halo(s.x, s.z) + 0.12) },
        { speciesIndex: row("royalFern"), spacing: 1.6, colonyRadius: 3, scaleRange: [0.6, 1.1], suitability: (s) => soil(s, 0.8) * (0.4 * wet(s) + 0.14 * cover(s)) },
        { speciesIndex: row("calathea"), spacing: 0.62, colonyRadius: 4, scaleRange: [0.6, 1.25], suitability: (s) => soil(s, 0.5) * near(s, 62) * smooth(0.02, 0.4, cover(s) + 0.4 * verge(s) + 0.2) * patch(s.x, s.z, 24, 0.7) ** 2 * smooth(1.2, 1.4, out(s)) },
        { speciesIndex: row("bromeliad"), spacing: 0.6, colonyRadius: 2, scaleRange: [0.8, 1.4], suitability: (s) => soil(s, 0.4) * near(s, 40) * (0.42 * site.halo(s.x, s.z) + 0.3 * ledge(s) + 0.1 * verge(s)) * patch(s.x, s.z, 27, 0.6) },
        { speciesIndex: row("ladyFern"), spacing: 0.82, colonyRadius: 3, scaleRange: [0.7, 1.3], suitability: (s) => soil(s, 0.4) * (0.65 + 0.4 * ledge(s) + 0.3 * site.halo(s.x, s.z)) * patch(s.x, s.z, 30, 0.9) * smooth(1.12, 1.3, out(s)) },
        { speciesIndex: row("swordFern"), spacing: 0.68, colonyRadius: 3, scaleRange: [0.8, 1.5], suitability: (s) => soil(s, 0.35) * (0.72 + 0.4 * ledge(s)) * (1 - patch(s.x, s.z, 30, 0.9)) * smooth(1.12, 1.3, out(s)) },
        { speciesIndex: row("hartstongueFern"), spacing: 0.6, colonyRadius: 2, scaleRange: [0.8, 1.5], suitability: (s) => soil(s, 0.3) * near(s, 46) * (0.55 * site.halo(s.x, s.z) + 0.4 * ledge(s)) },
        { speciesIndex: row("groundIvy"), spacing: 0.62, colonyRadius: 4, scaleRange: [0.7, 1.4], suitability: (s) => soil(s, 0.25) * near(s, 66) * (0.6 + 0.3 * cover(s)) * patch(s.x, s.z, 37, 1.1) },
        { speciesIndex: row("nurseLog"), spacing: 9, colonyRadius: 3, scaleRange: [0.9, 1.6], suitability: (s) => soil(s, 1.8) * cover(s) * 0.4 },
        { speciesIndex: row("lotus"), spacing: 0.85, colonyRadius: 3, scaleRange: [0.6, 1.05], standsAt: () => 0, suitability: (s) => (s.height < -0.3 && !site.onRock(s.x, s.z) ? 1.25 * bump(s.x, s.z, 8.4, -1.5, 4.6, 4.2) + 0.8 * bump(s.x, s.z, -9.5, -4.6, 2.8, 2.6) : 0) },
      ];
    },
  },
  trees: { pack: "grove/jungle.ctrees", shapes: SHAPES, stand: STAND, options: { species: SPECIES.map((n) => { const s = ALL_SPECIES.find((q) => q.name === n)!; return LEAVES[n] ? { ...s, leafColor: LEAVES[n] } : s; }), scans: SCANS } },
  water: { x: 0, z: -3, width: 40, depth: 28, shallow: [0.055, 0.085, 0.04], deep: [0.008, 0.024, 0.014], murk: 0.45 },
  falls: [
    { x: FALL, y: TOP + 0.02, z: behind(FALL, 0) - 1.5, foot: 0, toward: 0, speed: 1.15, wide: 1.5, opens: 0.35, much: 0.95,
      stream: Array.from({ length: 34 }, (_, i) => { const b = 1.45 + i * 0.5, x = FALL + 0.5 * Math.sin(Math.max(0, b - 3) * 0.4); return { x, y: TOP + 0.005 + 0.05 * Math.max(0, b - 1.6), z: behind(x, 0) - b, wide: 1.75 + 2 * smooth(1.6, 4.2, b) }; }) },
    { x: FALL + 1.15, y: TOP - 0.1, z: behind(FALL + 1.15, 0) - 1.45, foot: 0, toward: 0.12, speed: 0.95, wide: 0.42, opens: 0.2, much: 0.5 },
  ],
  vines: hang(STAND),
  life: { swallows: false, meadow: [[4, 10], [-8, 9], [11, 4], [-14, 2], [0, -8], [8, -9]], edge: [[-18, 6], [14, 10], [18, -4], [-8, -13], [6, 17]] },
  air: { turbidity: 3, hazeDensity: 1.8, hazeScaleHeight: 40 },
};

export const JUNGLE: Place = {
  says: "A pool in the rain forest in the morning: sunbeams through the steam, tree ferns, bananas and bamboo, lotus on the water",
  where: { latitude: 10, turn: -57, shade: [0.77, 0.86, 0.73], beams: 1.7, mist: 1.25, season: () => ({ ...seasonOn(190) }) },
  opens: { clock: 9, date: 100 },
  day: [6.1, 19.3],
  clouds: { cover: 0.42, seed: 24 },
  wind: new THREE.Vector3(0.4, 0.5, 0.9),
  views: [[-1, 13, -2, -12, 6], [6, 36, -2, 8, 0], [12.5, 6.5, 2, -6, -7], [-17.5, 9, 0, -8, 2], [-9.5, -18.8, 2, 8, -12], [14.5, 9, 26, -30, 20]],
  heightAt,
  grounds: GROUNDS,
  dry: (x, z) => shore(x, z) > 1.03 && Math.hypot(x, z) < 66 && Math.abs(behind(x, z) - 2) > 2.4 * wall(x),
  make: (renderer, clouds, first, telling) => makePlace(JUNGLE_LAND, renderer, clouds, JUNGLE.wind, first, telling),
};
