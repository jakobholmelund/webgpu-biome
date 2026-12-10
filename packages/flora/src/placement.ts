// Placing plants by hand: a typed description of each plant, packed into the `FLORA_STRIDE` rows that
// `createFlora({ instances })` takes, so a first scene need not remember what each of eight floats means.
// The packed path stays as it is for large scenes (`scatterFlora` writes the same rows).
//
// A row is [x, y, z, speciesIndex, height, radius, yaw, seed].

import type { FloraSpecies } from "./species.ts";
import { FLORA_STRIDE } from "./scatter.ts";

/** One plant placed by hand. */
export interface FloraPlacement {
  /** Where it stands on the ground plane (m). */
  x: number;
  z: number;
  /** The height (m) of the ground it stands on. Left out, it is asked of `ground` (see `packFlora`), else 0. */
  y?: number;
  /** Which species: an index into the `species` list given to `createFlora`, or one of those species. */
  species: number | FloraSpecies;
  /** Size as a share of the species' own (1 its typical size). Ignored for `height`/`radius` given outright. */
  scale?: number;
  /** Height (m); default the species' height times `scale`. */
  height?: number;
  /** Spread radius (m); default the species' radius times `scale`. */
  radius?: number;
  /** Turn about the vertical (radians); default worked out from `seed`. */
  yaw?: number;
  /** Picks this plant's own shape and variation; default from its place in the list. */
  seed?: number;
}

/** A row read back from packed placements. */
export interface PackedFlora {
  x: number;
  y: number;
  z: number;
  species: number;
  height: number;
  radius: number;
  yaw: number;
  seed: number;
}

const hash01 = (n: number): number => {
  let h = Math.imul(n | 0, 0x9e3779b1) ^ 0x85ebca6b;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

const finite = (v: number, what: string): number => {
  if (!Number.isFinite(v)) throw new RangeError(`webgpu-flora: ${what} is ${v}, not a finite number`);
  return v;
};

/**
 * Pack hand-placed plants into the rows `createFlora({ instances })` takes. `species` is the same list
 * given to `createFlora`. `ground(x, z)` gives the host's terrain height, for plants placed without `y`.
 */
export function packFlora(
  placements: readonly FloraPlacement[],
  species: readonly FloraSpecies[],
  ground?: (x: number, z: number) => number,
): Float32Array {
  const out = new Float32Array(placements.length * FLORA_STRIDE);
  placements.forEach((p, i) => {
    const at = `placement ${i}`;
    const k = typeof p.species === "number" ? p.species : species.indexOf(p.species);
    if (!Number.isInteger(k) || k < 0 || k >= species.length) {
      throw new RangeError(`webgpu-flora: ${at}'s species ${typeof p.species === "number" ? p.species : `"${p.species.name}"`} is not in the species list (${species.length})`);
    }
    const sp = species[k];
    const x = finite(p.x, `${at}'s x`);
    const z = finite(p.z, `${at}'s z`);
    const scale = finite(p.scale ?? 1, `${at}'s scale`);
    if (scale <= 0) throw new RangeError(`webgpu-flora: ${at}'s scale is ${scale}, not above 0`);
    const height = finite(p.height ?? sp.height * scale, `${at}'s height`);
    const radius = finite(p.radius ?? sp.radius * scale, `${at}'s radius`);
    const y = p.y !== undefined ? finite(p.y, `${at}'s y`) : ground ? finite(ground(x, z), `the ground at ${at}`) : 0;
    const seed = Math.floor(finite(p.seed ?? hash01(i + 1) * 1_000_000, `${at}'s seed`));
    const yaw = finite(p.yaw ?? hash01(seed + 7919) * Math.PI * 2, `${at}'s yaw`);
    out.set([x, y, z, k, height, radius, yaw, seed], i * FLORA_STRIDE);
  });
  return out;
}

/** Read the `i`th row of packed placements back as named values. */
export function readFlora(instances: Float32Array, i: number): PackedFlora {
  const o = i * FLORA_STRIDE;
  if (!Number.isInteger(i) || i < 0 || o + FLORA_STRIDE > instances.length) throw new RangeError(`webgpu-flora: no row ${i} in ${Math.floor(instances.length / FLORA_STRIDE)}`);
  const r = instances;
  return { x: r[o], y: r[o + 1], z: r[o + 2], species: r[o + 3], height: r[o + 4], radius: r[o + 5], yaw: r[o + 6], seed: r[o + 7] };
}

/**
 * Pack a sequence of holes' flora arrays into one combined `instances` buffer and return each hole's
 * index list for `flora.showFlora(course.holes[h])` so hole switches build zero shaders.
 */
export function courseFlora(holes: readonly Float32Array[]): { instances: Float32Array; holes: Uint32Array[] } {
  let total = 0;
  for (const h of holes) total += Math.floor(h.length / FLORA_STRIDE);
  const instances = new Float32Array(total * FLORA_STRIDE);
  const holeIndices: Uint32Array[] = [];
  let cursor = 0;
  for (const h of holes) {
    const count = Math.floor(h.length / FLORA_STRIDE);
    if (count > 0) instances.set(h.subarray(0, count * FLORA_STRIDE), cursor * FLORA_STRIDE);
    const list = new Uint32Array(count);
    for (let i = 0; i < count; i++) list[i] = cursor + i;
    holeIndices.push(list);
    cursor += count;
  }
  return { instances, holes: holeIndices };
}
