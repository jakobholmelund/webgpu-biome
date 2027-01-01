// One scan, many boulders: turned onto another side it is another stone. The scans are closed all round, and
// tools/turned-stones.mjs finds the ways each of them would lie.

import type { ScannedAsset, ScannedPlacement } from "webgpu-rocks/scanned";

/** Leaned so far toward there (its own axes); how high over its own middle the ground then comes, how far out it meets it, and round where. */
interface Way { lean: number; to: number; rise: number; foot: number; x: number; z: number }
/** By a scan's name. Each also stands as it was photographed. */
const WAYS: Readonly<Record<string, readonly Way[]>> = {
  // (Cut flat underneath: only so far that the cut stays in the ground.)
  limestoneBoulder: [
    { lean: 0.45, to: 0, rise: -0.12, foot: 0.94, x: 0.19, z: -0.03 },
    { lean: 0.8, to: 1.57, rise: -0.19, foot: 0.87, x: 0.04, z: 0.25 },
    { lean: 0.45, to: 3.14, rise: -0.16, foot: 0.82, x: -0.17, z: -0.02 },
    { lean: 0.8, to: 4.71, rise: -0.25, foot: 0.8, x: -0.02, z: -0.23 },
  ],
  boulderErratic: [
    { lean: 2.4, to: 1.05, rise: -0.91, foot: 0.85, x: 0.18, z: 0.35 },
    { lean: 1.95, to: 4.19, rise: -0.72, foot: 0.82, x: -0.25, z: -0.39 },
    { lean: 0.8, to: 1.05, rise: -0.17, foot: 0.81, x: 0.09, z: 0.37 },
    { lean: 1.2, to: 4.71, rise: -0.36, foot: 0.78, x: 0.04, z: -0.6 },
  ],
  stoneAngular: [{ lean: 2.4, to: 0, rise: -0.39, foot: 0.35, x: 0.18, z: -0.02 }],
  stoneRound: [
    { lean: 2.8, to: 4.19, rise: -0.34, foot: 0.37, x: -0.03, z: -0.11 },
    { lean: 1.2, to: 0, rise: -0.16, foot: 0.34, x: 0.25, z: 0.02 },
    { lean: 0.45, to: 3.14, rise: -0.04, foot: 0.33, x: -0.11, z: 0.03 },
    { lean: 1.57, to: 1.57, rise: -0.27, foot: 0.31, x: 0.02, z: 0.18 },
  ],
};

/** The same stone in the same place, as `asset` (as wide at its foot as it was, times `much`) and lying the way its own number says. `sunk`: how much of its height goes into the ground besides. */
export function turned(p: ScannedPlacement, asset: ScannedAsset, was: ScannedAsset, heightAt: (x: number, z: number) => number, much = 1, sunk = 0): ScannedPlacement {
  const scale = ((p.scale ?? 1) * was.bounds.foot * much) / asset.bounds.foot, chance = (k: number) => { const v = Math.sin(((p.seed ?? 0.37) + k) * 917.31) * 43758.5; return v - Math.floor(v); };
  const ways = WAYS[asset.name] ?? [], way = ways[Math.floor(chance(1) * (ways.length + 1))], yaw = chance(2) * Math.PI * 2, down = (p.sink ?? 0) + sunk * asset.bounds.top * scale, { y: _, ...rest } = p;
  if (!way) return { ...rest, asset, scale, yaw, sink: down };
  const c = Math.cos(yaw), s = Math.sin(yaw), here = heightAt(p.x, p.z);
  let least = here;
  for (let k = 0; k < 10; k++) least = Math.min(least, heightAt(p.x + Math.cos(k * 0.628) * way.foot * scale, p.z + Math.sin(k * 0.628) * way.foot * scale));
  return { ...rest, asset, scale, x: p.x - (way.x * c - way.z * s) * scale, z: p.z - (way.x * s + way.z * c) * scale, y: here + (Math.max(least - here, -0.45 * scale)) * 0.8 - way.rise * scale, yaw, lean: way.lean, leanTo: way.to + yaw, sink: down };
}
