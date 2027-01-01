// A cheap eye: sees a layout as a picture of 96 by 54 dots, each with what is there and how far off, without a graphics
// card. It knows shapes and distances and nothing of light or beauty: it can throw a bad picture out, not choose a good one.

import type { Shape } from "../../grove/layout.ts";

const WIDE = 96, HIGH = 54;
/** Half the height and half the width of the picture a metre ahead: 52 degrees up and down, 16 to 9. */
export const UP = 0.4877, ACROSS = 0.867;
export const SKY = 0, GROUND = 1, WATER = 2, LEAVES = 4, TRUNK = 5, ROCK = 6;

export interface Seen { what: Uint8Array; far: Float32Array }
export interface Looked {
  heightAt(x: number, z: number): number;
  trees: readonly { x: number; z: number; y: number; shape: number; scale: number }[];
  shapes: readonly Shape[];
  /** Wood past the trees that are given one by one: how high it stands on the land there (m). */
  woodAt(x: number, z: number, y: number): number;
}

export function look(o: Looked, x: number, z: number, bearing: number, pitch = 0): Seen {
  const eye = Math.max(0, o.heightAt(x, z)) + 1.68, far = new Float32Array(WIDE * HIGH).fill(1e9), what = new Uint8Array(WIDE * HIGH), fx = Math.sin(bearing), fz = -Math.cos(bearing), rx = -fz, rz = fx, tilt = Math.tan((pitch * Math.PI) / 180);
  const row = (v: number) => Math.round(((1 - (v - tilt) / UP) * HIGH) / 2 - 0.5);
  for (let c = 0; c < WIDE; c++) {
    const u = (((c + 0.5) / WIDE) * 2 - 1) * ACROSS;
    let low = HIGH;
    for (let s = 1.2; s < 1500; s *= 1.035) {
      const gx = x + fx * s + rx * u * s, gz = z + fz * s + rz * u * s, h = o.heightAt(gx, gz);
      let y = h, l = GROUND;
      if (h < 0) { y = 0; l = WATER; }
      else if (Math.max(Math.abs(gx), Math.abs(gz)) > 186) { const wood = o.woodAt(gx, gz, h); if (wood > 0) { y += wood; l = LEAVES; } else if (h > 120) l = ROCK; }
      const q = Math.max(0, row((y - eye) / s));
      for (let j = low - 1; j >= q; j--) { far[j * WIDE + c] = s; what[j * WIDE + c] = l; }
      if (q < low) low = q;
    }
  }
  const put = (t: Looked["trees"][number], bottom: number, top: number, radius: number, l: number, point: number) => {
    const dx = t.x - x, dz = t.z - z, s = dx * fx + dz * fz;
    if (s < 0.6) return;
    const u = (dx * rx + dz * rz) / s / ACROSS, half = radius / s / ACROSS;
    if (u + half < -1 || u - half > 1) return;
    const a = row((top - eye) / s), b = row((bottom - eye) / s);
    for (let c = Math.max(0, Math.floor(((u - half + 1) / 2) * WIDE)); c <= Math.min(WIDE - 1, Math.floor(((u + half + 1) / 2) * WIDE)); c++) {
      const q = Math.min(1, Math.abs(((c + 0.5) / WIDE) * 2 - 1 - u) / Math.max(half, 1e-3));
      for (let j = Math.max(0, point ? Math.round(a + (b - a) * q * point) : a); j <= Math.min(HIGH - 1, b); j++) { const i = j * WIDE + c; if (s < far[i]) { far[i] = s; what[i] = l; } }
    }
  };
  for (const t of o.trees) {
    const s = o.shapes[t.shape], k = t.scale;
    if (Math.abs(t.x - x) > 260 || Math.abs(t.z - z) > 260) continue;
    put(t, t.y + s.crownBase * k, t.y + s.height * k, s.crownRadius * k * 0.9, LEAVES, s.id.startsWith("spruce") ? 0.95 : 0.5);
    put(t, t.y, t.y + (s.crownBase + 2) * k, s.trunkRadius * k, TRUNK, 0);
  }
  return { what, far };
}

export interface Measured {
  /** Shares of the picture. */
  sky: number; water: number; rock: number; near: number; mid: number; back: number;
  /** Trees closer than four metres. */
  inFace: number;
  /** How far one sees in its middle (m, the half of it). */
  deep: number;
  /** Leaves and trunks nearer than 60 m at the left, in the middle and at the right. */
  sides: readonly [number, number, number];
  /** How uneven the line is along which it meets the sky (share of its height). */
  line: number;
}
export function measure({ what, far }: Seen): Measured {
  const all = WIDE * HIGH, has = (f: (i: number) => boolean) => { let n = 0; for (let i = 0; i < all; i++) if (f(i)) n++; return n / all; };
  const middle: number[] = [], sides: [number, number, number] = [0, 0, 0], third = WIDE / 3;
  for (let j = Math.round(HIGH * 0.3); j < HIGH * 0.62; j++) for (let c = third; c < 2 * third; c++) middle.push(far[j * WIDE + c]);
  middle.sort((a, b) => a - b);
  for (let i = 0; i < all; i++) if ((what[i] === LEAVES || what[i] === TRUNK) && far[i] < 60) sides[Math.floor((i % WIDE) / third)] += 3 / all;
  const tops = Array.from({ length: WIDE }, (_, c) => { let j = 0; while (j < HIGH && what[j * WIDE + c] === SKY) j++; return j / HIGH; }), mean = tops.reduce((a, b) => a + b, 0) / WIDE;
  return {
    sky: has((i) => what[i] === SKY), water: has((i) => what[i] === WATER), rock: has((i) => what[i] === ROCK), near: has((i) => far[i] < 12), mid: has((i) => far[i] >= 12 && far[i] < 70), back: has((i) => far[i] >= 70 && far[i] < 1e8),
    inFace: has((i) => far[i] < 4 && (what[i] === LEAVES || what[i] === TRUNK)), deep: middle[middle.length >> 1], sides, line: Math.sqrt(tops.reduce((a, b) => a + (b - mean) ** 2, 0) / WIDE),
  };
}

const SMALL = 3;
/** How much of the picture is another thing, or more than twice as far off, in two pictures (0..1): the lesser of as they are and mirrored. */
export function apart(a: Seen, b: Seen): number {
  let plain = 0, turned = 0, n = 0;
  const other = (i: number, k: number) => { const p = a.what[i] === TRUNK ? LEAVES : a.what[i], q = b.what[k] === TRUNK ? LEAVES : b.what[k], f = Math.min(2e3, a.far[i]) / Math.min(2e3, b.far[k]); return p !== q || f > 2 || f < 0.5 ? 1 : 0; };
  for (let j = 1; j < HIGH; j += SMALL) for (let c = 1; c < WIDE; c += SMALL, n++) { plain += other(j * WIDE + c, j * WIDE + c); turned += other(j * WIDE + c, j * WIDE + WIDE - 1 - c); }
  return Math.min(plain, turned) / n;
}

const COLOURS = [[150, 185, 220], [125, 145, 65], [50, 95, 130], [0, 0, 0], [38, 70, 48], [80, 55, 45], [165, 155, 148]];
/** The picture as RGB dots, for a sheet of many. */
export function drawn({ what, far }: Seen): { wide: number; high: number; rgb: Uint8Array } {
  const rgb = new Uint8Array(WIDE * HIGH * 3);
  for (let i = 0; i < what.length; i++) { const f = what[i] === SKY ? 0 : Math.min(0.55, far[i] / 2600); for (let k = 0; k < 3; k++) rgb[i * 3 + k] = COLOURS[what[i]][k] * (1 - f) + [170, 195, 220][k] * f; }
  return { wide: WIDE, high: HIGH, rgb };
}
