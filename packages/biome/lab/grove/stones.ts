// The grove's stones and dead wood: which lie where. Plain numbers, worked out before anything is drawn.

import { SCANNED, type ScannedAsset, type ScannedPlacement, createScannedCollider, packScannedRocks, scannedCover, scannedGroup, strewScanned } from "webgpu-rocks/scanned";
import { CLEARINGS, heightAt, isCleared, pathAt, shore } from "./layout.ts";

const S = SCANNED;
/** What is used: only these are fetched. */
export const STONES: readonly ScannedAsset[] = Object.values(SCANNED);
const BIG = [S.boulderErratic, S.boulderRugged, S.boulderSplit], MIDDLING = [S.stoneAngular, S.stoneRound, S.stoneSlab, S.stoneTall, S.stoneAngular];
const LOOSE = [S.cobbles, S.pebbles], TWIGS = [S.branchForked, S.branchShort];

export interface StoneSite {
  /** Half the side of the square they lie in (m), round the pond. */
  half: number;
  canopyAt(x: number, z: number): number;
  nearTrunk(x: number, z: number, r: number): boolean;
}

export function layStones({ half, canopyAt, nearTrunk }: StoneSite) {
  const area = { x0: -half, z0: -half, width: 2 * half, depth: 2 * half }, all: ScannedPlacement[] = [];
  const knoll = (x: number, z: number) => Math.max(0, 1.2 - Math.hypot(x - 35, z + 46) / 21);
  const free = (x: number, z: number, r: number) => pathAt(x, z) < -r - 0.25 && !nearTrunk(x, z, r + 0.35);
  const pick = <T,>(from: readonly T[], roll: () => number) => from[Math.floor(roll() * from.length)];

  // Set by hand, where a walker comes past: the great stone by the path, bedrock on the way up the knoll, a fallen tree in the bay.
  const n = (() => { let k = 0; return () => { k = (k * 16807 + 12345) % 2147483647; return k / 2147483647; }; })();
  all.push(
    ...scannedGroup({ x: 11.4, z: 31.6, main: S.boulderErratic, scale: 0.95, yaw: 2.2, moss: 1, beside: MIDDLING, crumbs: LOOSE, count: [3, 6], roll: n }),
    ...scannedGroup({ x: -35.5, z: 11.2, main: S.outcropSlabs, scale: 1.05, yaw: 0.4, moss: 1, beside: MIDDLING, crumbs: LOOSE, count: [3, 5], roll: n }),
    ...scannedGroup({ x: 25.8, z: -45.4, main: S.outcropSlabs, scale: 1.35, yaw: 2.6, moss: 0.95, beside: BIG, crumbs: LOOSE, count: [4, 6], roll: n }),
    ...scannedGroup({ x: 32.6, z: -48.2, main: S.boulderErratic, scale: 1.12, yaw: 5.1, moss: 0.9, beside: MIDDLING, crumbs: LOOSE, count: [3, 5], roll: n }),
  );
  // The knoll: one block after another, down its slope.
  all.push(...strewScanned({ ...area, spacing: 6.5, seed: 3, at: (x, z, roll) => {
    if (roll() > knoll(x, z) * 0.75 || !free(x, z, 1.6) || shore(x, z) < 1.3) return null;
    const main = roll() < 0.3 ? S.outcropSlabs : pick(BIG, roll);
    return scannedGroup({ x, z, main, scale: 0.7 + 0.5 * roll(), moss: 0.7 + 0.5 * roll(), beside: MIDDLING, crumbs: LOOSE, count: [Math.floor(roll() * 4), Math.floor(roll() * 5)], roll });
  } }));
  // The wood: a stone here and there, greener the deeper the shade.
  all.push(...strewScanned({ ...area, spacing: 9, seed: 8, at: (x, z, roll) => {
    const c = canopyAt(x, z);
    if (roll() > 0.06 + 0.2 * c || !free(x, z, 1.3) || shore(x, z) < 1.3) return null;
    return scannedGroup({ x, z, main: pick(BIG, roll), scale: 0.45 + 0.6 * roll() ** 1.5, moss: 0.55 + 0.55 * c + 0.2 * roll(), beside: MIDDLING, crumbs: LOOSE, count: [Math.floor(roll() * 3), Math.floor(roll() * 4)], roll });
  } }));
  // The pond's edge: blocks standing in the water, shingle between them, in stretches.
  const stony = (x: number, z: number) => Math.sin(x * 0.17 + z * 0.09 + 2.2) + 0.5 * Math.sin(x * 0.41 - z * 0.3);
  all.push(...strewScanned({ x0: -40, z0: -28, width: 80, depth: 48, spacing: 2.1, seed: 5, at: (x, z, roll) => {
    const d = shore(x, z), y = heightAt(x, z);
    if (d < 0.9 || d > 1.12 || y < -0.55 || y > 0.35 || stony(x, z) < 0.35 || roll() > 0.62 || pathAt(x, z) > -0.4) return null;
    return { x, z, asset: pick(MIDDLING, roll), scale: 0.3 + 0.55 * roll() ** 1.7, seed: roll(), moss: y > 0.05 ? 0.75 : 0.45, lean: 0.2 * roll(), leanTo: roll() * 6.3, bed: 0.3, sink: 0.06 * roll() };
  } }));
  all.push(...strewScanned({ x0: -40, z0: -28, width: 80, depth: 48, spacing: 0.72, seed: 6, at: (x, z, roll) => {
    const y = heightAt(x, z), s = stony(x, z);
    if (y < -0.2 || y > 0.16 || shore(x, z) > 1.2 || s < -0.05 || roll() > 0.35 + s * 0.4) return null;
    return { x, z, asset: roll() < 0.45 ? S.cobbles : S.pebbles, scale: 0.8 + 0.6 * roll(), seed: roll(), moss: 0.3, bed: 0.1, sink: 0.01 + 0.035 * roll() };
  } }));
  // Along the path: what feet have kicked aside, thick in some stretches and none in others.
  all.push(...strewScanned({ ...area, spacing: 0.7, seed: 12, at: (x, z, roll) => {
    const p = pathAt(x, z), much = 0.5 + 0.5 * Math.sin(x * 0.31 + z * 0.23 + 1.3 * Math.sin(z * 0.11));
    if (p < -0.6 || p > 0.08 || roll() > 0.03 + 0.42 * much ** 3) return null;
    return { x, z, asset: roll() < 0.3 ? S.cobbles : S.pebbles, scale: 0.55 + 0.6 * roll(), seed: roll(), moss: 0.4 * roll(), sink: 0.012 * roll() };
  } }));
  // Dead wood: a trunk down now and then, stumps, a snag, and twigs and boughs under every crown.
  all.push(...strewScanned({ ...area, spacing: 11, seed: 21, at: (x, z, roll) => {
    const c = canopyAt(x, z);
    if (roll() > c * 0.5 || !free(x, z, 1.4) || shore(x, z) < 1.25) return null;
    const what = roll(), yaw = roll() * 6.28;
    if (what < 0.22) return { x, z, asset: S.fallenLog, scale: 1 + 0.7 * roll(), yaw, seed: roll(), moss: 0.7 + 0.6 * c * roll() };
    if (what < 0.52) return { x, z, asset: S.trunkDown, scale: 0.85 + 0.35 * roll(), yaw, seed: roll(), moss: 0.7 + 0.6 * c * roll() };
    if (what < 0.72) return { x, z, asset: S.snag, scale: 0.85 + 0.4 * roll(), yaw, seed: roll(), moss: 0.7 + 0.5 * roll() };
    return { x, z, asset: S.stump, scale: 0.85 + 0.5 * roll(), yaw, seed: roll(), moss: 0.6 + 0.6 * roll() };
  } }));
  all.push(...strewScanned({ ...area, spacing: 2.6, seed: 31, at: (x, z, roll) => {
    if (roll() > canopyAt(x, z) * 0.32 || pathAt(x, z) > -0.3 || shore(x, z) < 1.15) return null;
    return { x, z, asset: pick(TWIGS, roll), scale: 0.6 + 0.8 * roll(), seed: roll(), moss: 1.2 * roll(), bed: 0.5 };
  } }));

  const instances = packScannedRocks(CLEARINGS.length ? all.filter((p) => !isCleared(p.x, p.z, Math.max(0.3, (p.asset as ScannedAsset).bounds.foot * (p.scale ?? 1)))) : all, STONES, heightAt);
  return { instances, cover: scannedCover(instances, STONES, { ...area, cell: 0.5 }, 1.1, heightAt), collider: createScannedCollider(instances, STONES) };
}
