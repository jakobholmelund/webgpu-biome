// Stones: each shape once, as the surface over it and the one under it, on a small square of points. A ground's thousands
// are these, turned, sized and coloured one by one.

import { randomFrom, speckAt, type Random } from "./field.ts";

export interface StoneShape {
  /** Points a side: the square from -1 to 1 of the stone's long half axis. */
  n: number;
  /** The surface over it and under it, in long half axes from its middle. Where there is no stone `top` is below `bottom`. */
  top: Float32Array; bottom: Float32Array;
  /** Its shorter half axis on the ground, and its half height. */
  b: number; c: number;
}
export interface StoneManner {
  /** 0 broken: flat faces and edges, 1 worn round by water. */
  round: number;
  /** Its middle and least half axes for its longest, each from, to: a slate's least one is a tenth. */
  middle: readonly [number, number]; least: readonly [number, number];
  /** How rough its faces are, in half axes (0.02 for a broken one, 0.004 for one worn round). */
  rough?: number;
  /** Its faces lie in beds, as a slate's or a sandstone's do: 0 to 1. */
  bedded?: number;
}

export function growStone(seed: number, manner: StoneManner, n = 72): StoneShape {
  const rnd = randomFrom(seed), within = ([a, b]: readonly [number, number]) => a + (b - a) * rnd();
  const b = within(manner.middle), c = Math.min(b, within(manner.least)), rough = manner.rough ?? 0.02 - 0.016 * manner.round, bedded = manner.bedded ?? 0;
  const top = new Float32Array(n * n), bottom = new Float32Array(n * n);
  // The faces a break leaves: planes about an egg of the stone's three axes, some cutting deeper than others.
  const faces = 11 + Math.floor(rnd() * 7), planes: number[][] = [];
  for (let k = 0; k < faces; k++) {
    const z = 1 - (2 * (k + 0.5)) / faces, a = k * 2.39996 + rnd() * 0.9, r = Math.sqrt(1 - z * z), dir = [r * Math.cos(a) + (rnd() - 0.5) * 0.35, r * Math.sin(a) + (rnd() - 0.5) * 0.35, z + (rnd() - 0.5) * 0.35];
    if (bedded && Math.abs(dir[2]) > 0.45) { dir[0] *= 1 - bedded * 0.94; dir[1] *= 1 - bedded * 0.94; }
    const d = Math.hypot(...dir), [nx, ny, nz] = dir.map((v) => v / d);
    planes.push([nx, ny, nz, Math.hypot(nx, ny * b, nz * c) * (0.97 - 0.3 * rnd() * rnd())]);
  }
  const p = 2 + (1 - manner.round) * 0.8, s = seed * 31;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * 2 - 1, y = ((j + 0.5) / n) * 2 - 1;
    // Round: an egg, a little uneven all about.
    const bump = 1 + 0.16 * speckAt(x * 1.3 + 7 + s * 5.3, y * 1.3 + 3 + s * 2.7) + 0.07 * speckAt(x * 3 + 1 + (s + 1) * 5.3, y * 3 + 9 + (s + 1) * 2.7);
    const q = 1 - (Math.abs(x) / 0.97 / bump) ** p - (Math.abs(y) / (0.97 * b) / bump) ** p, egg = q > 0 ? c * q ** 0.5 : -1;
    // Broken: under every plane.
    let up = 9, down = -9;
    for (const [nx, ny, nz, d] of planes) {
      const z = (d - nx * x - ny * y) / (Math.abs(nz) < 1e-3 ? 1e-3 : nz);
      if (nz > 0) { if (z < up) up = z; } else if (z > down) down = z;
    }
    const o = j * n + i, fine = rough * (speckAt(x * 7 + (s + 2) * 5.3, y * 7 + (s + 2) * 2.7) + 0.55 * speckAt(x * 15 + (s + 3) * 5.3, y * 15 + (s + 3) * 2.7)), broken = up > down;
    const k = manner.round;
    if (k >= 0.999 ? egg < 0 : k <= 0.001 ? !broken : !(egg >= 0 && broken)) { top[o] = -1; bottom[o] = 1; continue; }
    top[o] = (k <= 0.001 ? up : k >= 0.999 ? egg : egg * k + up * (1 - k)) + fine;
    bottom[o] = (k <= 0.001 ? down : k >= 0.999 ? -egg : -egg * k + down * (1 - k)) - fine * 0.5;
  }
  return { n, top: eased(top, bottom, n, 0.35 + manner.round * 0.5), bottom, b, c };
}

/** Takes the edge off where two faces meet: no stone lies long with an edge like a knife. */
function eased(top: Float32Array, bottom: Float32Array, n: number, k: number): Float32Array {
  const out = Float32Array.from(top);
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
    const o = y * n + x;
    if (top[o] <= bottom[o]) continue;
    let sum = 0, all = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = o + j * n + i; if (top[q] > bottom[q]) { sum += top[q]; all++; } }
    out[o] = top[o] + (sum / all - top[o]) * k;
  }
  return out;
}

export const growStones = (count: number, seed: number, manner: StoneManner, n?: number): StoneShape[] => Array.from({ length: count }, (_, i) => growStone(seed * 101 + i, manner, n));
export type { Random };
