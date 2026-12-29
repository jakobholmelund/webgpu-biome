// Which shoots of a grown tree carry a flower. PROVISIONAL: stands in for a rule of growth (which buds of the year
// turn to flowers), and is one function, `floweringShoots`, so that such a rule can take its place.
//
// What it goes by: a magnolia's flowers sit singly at the ends of its shoots, on the outside of the crown at every
// height (Wikipedia: "emerges from the tips of twigs on mature trees"; H. Zell's photograph of a whole tree).

import type { GrownTree, TwigInstances } from "../tree.ts";

export interface FloweringShoot {
  /** Which twig of the tree's (`TwigInstances`). */
  twig: number;
  /** 0..1, no two alike in a tree: it is open while the species' bloom is over this. */
  rank: number;
}

/** The most flowers a tree carries, whatever its size. */
export const MOST_FLOWERS = 640;

/** The share of the tree's twigs, the best lit first, that flowers are chosen from. */
const LIT_SHARE = 0.5;
/** No flower on the lowest tenth of the crown: shaded, and the last to be mature. */
const LEAST_HEIGHT = 0.1;
/** The least a flowering shoot rises (its direction's y): a hanging one bears none. */
const LEAST_RISE = -0.2;
/** How far apart two flowers stand at the least (m). */
const APART = 0.35;

function hash(i: number, seed: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(Math.round(seed) + 0x51ed, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** The surface of a crown (m2), as an ellipsoid's of its height and radius (Knud Thomsen's formula). */
export function crownSurface(size: GrownTree["size"]): number {
  const p = 1.6075;
  const a = size.crownRadius ** p;
  const c = (Math.max(0.1, size.height - size.crownBase) / 2) ** p;
  return 4 * Math.PI * ((a * a + 2 * a * c) / 3) ** (1 / p);
}

/** The most flowers a tree of this size may have: room for `floweringShoots`, known without picking them. */
export const flowerRoom = (size: GrownTree["size"], perM2: number) => Math.min(MOST_FLOWERS, Math.max(0, Math.round(crownSurface(size) * perM2)));

/** How large a flower is drawn over its true size, and how far out along its shoot it stands. */
export interface FlowerForm {
  size: number;
  reach: number;
}

/**
 * What keeps the share of the crown that is flower at what it is 40 m off, whatever form the tree is drawn in: once the
 * tree has gone over to its `far` form, and in its `flat` picture, the impostor. (Close by, its own size and place.)
 *
 * Its own twigs grow with distance, to `growth` times their length: so does the crown's radius, by the twigs' mean
 * length to it, and the flowers as much. The flat picture is drawn from twigs 1.12 long, and needs no more.
 *
 * In cards the numbers are fitted to pictures of trees of 7 to 28 m from eight sides, four to a size. The far cards'
 * crown is wider than the near ones' by the fourth root of its radius over 4.35 m, narrower under it, and hides less
 * of a small tree's flowers, which stand further in for it. The flat picture hides less of a large tree's.
 *
 * With shoots near by and cards past them (`instanced`) a flower stands past its shoot, seen better than among cards,
 * so a small tree's stand less far in and are larger in the flat picture (up to 1.13, fitted on trees 7 m tall).
 */
export function farFlower(size: GrownTree["size"], twigs: TwigInstances, growth: number | "cards" | "shoots"): { far: FlowerForm; flat: FlowerForm } {
  const radius = Math.sqrt(crownSurface(size) / (4 * Math.PI));
  if (typeof growth !== "number") {
    const shoots = growth === "shoots";
    return {
      far: { size: (radius / 4.35) ** 0.25, reach: Math.max(shoots ? 0.25 : 0, 1 - (2.6 / radius) ** 2.5) },
      flat: { size: shoots ? Math.min(1.13, (6 / radius) ** 0.5) : Math.min(1, (5.5 / radius) ** 0.5), reach: Math.min(1, 2.9 / radius) },
    };
  }
  let length = 0;
  for (let i = 0; i < twigs.count; i++) length += twigs.scale[i] / twigs.count;
  const grown = 1 + (growth - 1) * (length / radius);
  return { far: { size: grown, reach: 1 }, flat: { size: grown, reach: 1.12 } };
}

/** How well lit a twig is: half the sky it sees, half the sun, over the sun's four stored directions. */
const lightOf = (t: TwigInstances, i: number) =>
  0.5 * t.sky[i] + 0.125 * (t.sunVis4[i * 4] + t.sunVis4[i * 4 + 1] + t.sunVis4[i * 4 + 2] + t.sunVis4[i * 4 + 3]);

/**
 * The shoots of a tree that flower: of its lit twigs that end their axis, high enough and not hanging, `perM2` to a
 * square metre of its crown, spread over it by the seed. The first has the lowest rank.
 */
export function floweringShoots(tree: Pick<GrownTree, "size" | "skeleton">, twigs: TwigInstances, seed: number, perM2: number): FloweringShoot[] {
  const { size, skeleton } = tree;
  const wanted = flowerRoom(size, perM2);
  if (wanted <= 0 || twigs.count === 0) return [];
  const goesOn = new Uint8Array(skeleton.count);
  for (let n = 0; n < skeleton.count; n++) if (skeleton.parent[n] >= 0) goesOn[skeleton.parent[n]] = 1;
  const light = Float32Array.from({ length: twigs.count }, (_, i) => lightOf(twigs, i));
  const lit = light.slice().sort()[Math.floor(twigs.count * (1 - LIT_SHARE))];
  const floor = size.crownBase + LEAST_HEIGHT * (size.height - size.crownBase);
  const able: number[] = [];
  for (let i = 0; i < twigs.count; i++) {
    if (goesOn[twigs.nodeIndex[i]] || light[i] < lit || twigs.y[i] < floor || twigs.dy[i] < LEAST_RISE) continue;
    able.push(i);
  }
  const drawn = Float64Array.from({ length: twigs.count }, (_, i) => hash(i, seed));
  able.sort((a, b) => drawn[a] - drawn[b] || a - b);
  const chosen: number[] = [];
  for (const i of able) {
    if (chosen.length >= wanted) break;
    const apart = (j: number) => (twigs.x[i] - twigs.x[j]) ** 2 + (twigs.y[i] - twigs.y[j]) ** 2 + (twigs.z[i] - twigs.z[j]) ** 2 >= APART ** 2;
    if (chosen.every(apart)) chosen.push(i);
  }
  return chosen.map((twig, k) => ({ twig, rank: (k + 0.5) / chosen.length }));
}
