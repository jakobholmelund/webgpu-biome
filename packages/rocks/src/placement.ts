// Placing rocks by hand: a typed description of each stone, packed into the `ROCK_STRIDE` rows that
// `createRocks({ instances })` takes, so a first scene need not remember what each of eight floats means.
// The packed path stays as it is for large scenes (`scatterRocks` writes the same rows).
//
// A row is [x, y, z, speciesIndex, height, radius, yaw, seed].

import type { RockSpecies } from "./species.ts";
import { ROCK_STRIDE } from "./scatter.ts";

/** One stone placed by hand. */
export interface RockPlacement {
  /** Where it stands on the ground plane (m). */
  x: number;
  z: number;
  /**
   * The height (m) of the ground it stands on. Left out, it is asked of `ground` (see `packRocks`); on a
   * slope it is the lowest ground about the stone's foot, as `scatterRocks` seats its stones, so its uphill
   * side is buried and its downhill side does not float (and, its `height` not given, the stone is made a
   * little taller for it, as `scatterRocks` makes it).
   */
  y?: number;
  /** Which species: an index into the `species` list given to `createRocks`, or one of those species. */
  species: number | RockSpecies;
  /** Size as a share of the species' own (1 its typical size). Ignored for `height`/`radius` given outright. */
  scale?: number;
  /** Height (m); default the species' height times `scale`. */
  height?: number;
  /** Footprint radius (m); default the species' radius times `scale`. */
  radius?: number;
  /** Turn about the vertical (radians); default worked out from `seed`. */
  yaw?: number;
  /** Picks this stone's own fracture, aspect and markings; default from its place in the list. */
  seed?: number;
  /** Sunk this much further into the ground (m), beyond the species' own `embed`; default 0. */
  sink?: number;
}

/** A row read back from packed placements. */
export interface PackedRock {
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
  if (!Number.isFinite(v)) throw new RangeError(`webgpu-rocks: ${what} is ${v}, not a finite number`);
  return v;
};

/**
 * Pack hand-placed stones into the rows `createRocks({ instances })` takes. `species` is the same list
 * given to `createRocks`. `ground(x, z)` gives the host's terrain height, for stones placed without `y`.
 */
export function packRocks(
  placements: readonly RockPlacement[],
  species: readonly RockSpecies[],
  ground?: (x: number, z: number) => number,
): Float32Array {
  const out = new Float32Array(placements.length * ROCK_STRIDE);
  placements.forEach((p, i) => {
    const at = `placement ${i}`;
    const k = typeof p.species === "number" ? p.species : species.indexOf(p.species);
    if (!Number.isInteger(k) || k < 0 || k >= species.length) {
      throw new RangeError(`webgpu-rocks: ${at}'s species ${typeof p.species === "number" ? p.species : `"${p.species.name}"`} is not in the species list (${species.length})`);
    }
    const sp = species[k];
    const x = finite(p.x, `${at}'s x`);
    const z = finite(p.z, `${at}'s z`);
    const scale = finite(p.scale ?? 1, `${at}'s scale`);
    if (scale <= 0) throw new RangeError(`webgpu-rocks: ${at}'s scale is ${scale}, not above 0`);
    let height = finite(p.height ?? sp.height * scale, `${at}'s height`);
    const radius = finite(p.radius ?? sp.radius * scale, `${at}'s radius`);
    let y: number;
    let slopeYaw: number | undefined;
    if (p.y !== undefined) y = finite(p.y, `${at}'s y`);
    else if (ground) {
      // Seated as `scatterRocks` seats a stone: down to the lowest ground about its foot, at most half its height.
      const foot = Math.max(0.25, radius * 0.82);
      const here = finite(ground(x, z), `the ground at ${at}`);
      const hPosX = ground(x + foot, z);
      const hNegX = ground(x - foot, z);
      const hPosZ = ground(x, z + foot);
      const hNegZ = ground(x, z - foot);
      const lowest = Math.min(here, hPosX, hNegX, hPosZ, hNegZ);
      const drop = Math.min(height * 0.52, Math.max(0, here - lowest) * 0.82);
      y = here - drop;
      // (And made that much taller, as `scatterRocks` makes it, so as much of it stands clear of the slope.)
      if (p.height === undefined) height += drop * 0.38;
      if (p.yaw === undefined && sp.archetype === "cliff") {
        const dhdx = (hPosX - hNegX) / (2 * foot);
        const dhdz = (hPosZ - hNegZ) / (2 * foot);
        if (Math.hypot(dhdx, dhdz) > 0.03) {
          slopeYaw = ((Math.atan2(-dhdx, -dhdz) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        }
      }
    } else y = 0;
    y -= finite(p.sink ?? 0, `${at}'s sink`);
    const seed = Math.floor(finite(p.seed ?? hash01(i + 1) * 1_000_000, `${at}'s seed`));
    const yaw = finite(p.yaw ?? slopeYaw ?? hash01(seed + 7919) * Math.PI * 2, `${at}'s yaw`);
    out.set([x, y, z, k, height, radius, yaw, seed], i * ROCK_STRIDE);
  });
  return out;
}

/** Read the `i`th row of packed placements back as named values. */
export function readRock(instances: Float32Array, i: number): PackedRock {
  const o = i * ROCK_STRIDE;
  if (!Number.isInteger(i) || i < 0 || o + ROCK_STRIDE > instances.length) throw new RangeError(`webgpu-rocks: no row ${i} in ${Math.floor(instances.length / ROCK_STRIDE)}`);
  const r = instances;
  return { x: r[o], y: r[o + 1], z: r[o + 2], species: r[o + 3], height: r[o + 4], radius: r[o + 5], yaw: r[o + 6], seed: r[o + 7] };
}

/**
 * Pack a sequence of holes' rock arrays into one combined `instances` buffer and return each hole's
 * index list for `rocks.showRocks(course.holes[h])` so hole switches build zero shaders.
 */
export function courseRocks(holes: readonly Float32Array[]): { instances: Float32Array; holes: Uint32Array[] } {
  let total = 0;
  for (const h of holes) total += Math.floor(h.length / ROCK_STRIDE);
  const instances = new Float32Array(total * ROCK_STRIDE);
  const holeIndices: Uint32Array[] = [];
  let cursor = 0;
  for (const h of holes) {
    const count = Math.floor(h.length / ROCK_STRIDE);
    if (count > 0) instances.set(h.subarray(0, count * ROCK_STRIDE), cursor * ROCK_STRIDE);
    const list = new Uint32Array(count);
    for (let i = 0; i < count; i++) list[i] = cursor + i;
    holeIndices.push(list);
    cursor += count;
  }
  return { instances, holes: holeIndices };
}
