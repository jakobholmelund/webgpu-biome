// Chance by address instead of in a row: each question of a layout has a number of its own, so that asking one more, or
// one fewer, changes nothing but itself.

const mix = (h: number) => { h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; };
/** 0..1, the same each time: for a seed, a part of the layout, and up to two numbers more. */
export const chance = (seed: number, part: number, i = 0, k = 0): number =>
  mix(Math.imul(seed ^ 0x9e3779b9, 0x27d4eb2f) ^ mix(Math.imul(part + 1, 0x165667b1) ^ mix(Math.imul(i + 1, 0x9e3779b1) ^ (k + 1)))) / 4294967296;

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const between = (a: number, b: number, t: number) => a + (b - a) * t;
export const TAU = Math.PI * 2;
