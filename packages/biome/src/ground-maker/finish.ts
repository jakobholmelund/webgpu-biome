// A ground, made: what a renderer needs of it. Its relief and how open each point is to the sky are worked out from how
// high things really lie, not guessed from how light a picture is, so light from any side falls on it as it should.

import { clamp01, toSrgb, type GroundField } from "./field.ts";

/** A finished ground: everything a renderer, or another program, wants to know of it. Each map is `n` by `n`, wraps, and has its top row first. */
export interface GroundScan {
  n: number;
  /** How wide it lies (m). */
  size: number;
  /** How far its lowest point is under its highest (m): what `height` 0 to 1 spans. */
  depth: number;
  /** sRGB, three bytes a point, no light in it. */
  color: Uint8Array;
  /** Which way it faces: x right, y up the picture, z out of it, as glTF and three.js have it. Three bytes a point. */
  normal: Uint8Array;
  /** 0 the lowest point, 1 the highest. */
  height: Float32Array;
  roughness: Uint8Array;
  /** How open to the sky it is: 255 all of it. (Ambient occlusion.) */
  open: Uint8Array;
  /** What it is, in the order of `GROUND_KINDS`. */
  kind: Uint8Array;
}

/** How much of the sky each point sees, 0..1: the height of what stands round it, in twelve directions. */
export function openness(height: Float32Array, n: number, step: number): Float32Array {
  const out = new Float32Array(n * n), DIRS = 12, FAR = [1, 2, 3, 5, 8, 12, 18, 27, 40];
  const horizon = new Float32Array(n);
  for (let d = 0; d < DIRS; d++) {
    const a = ((d + 0.5) / DIRS) * Math.PI * 2, hops = FAR.map((f) => [Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f)]).filter(([x, y], i, all) => (x || y) && all.findIndex(([p, q]) => p === x && q === y) === i);
    for (let y = 0; y < n; y++) {
      horizon.fill(0);
      const o = y * n;
      for (const [hx, hy] of hops) {
        const k = 1 / (Math.hypot(hx, hy) * step), row = (((y + hy) % n + n) % n) * n, shift = ((hx % n) + n) % n;
        // (In two runs, so that the inside of the loop has no wrap to work out.)
        for (let x = 0, q = row + shift, e = n - shift; x < e; x++, q++) { const s = (height[q] - height[o + x]) * k; if (s > horizon[x]) horizon[x] = s; }
        for (let x = n - shift, q = row; x < n; x++, q++) { const s = (height[q] - height[o + x]) * k; if (s > horizon[x]) horizon[x] = s; }
      }
      // (The share of an even sky's light that a horizon this high shuts out is the square of its sine.)
      for (let x = 0; x < n; x++) { const s = horizon[x]; out[o + x] += 1 - (s * s) / (1 + s * s); }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= DIRS;
  return out;
}

export interface FinishOptions {
  /** Half as many points a side as it was made at, each the mean of four: no jagged edges. True unless said. */
  halve?: boolean;
  /** How strong its relief is (1: as it is). */
  relief?: number;
}

/** The lean between a point's two neighbours. Where one side drops off an edge, that of the other side: a leaf faces the same way right up to where it ends. */
function slope(a: number, b: number, m: number): number {
  const p = a / m, q = b / m, P = Math.abs(p), Q = Math.abs(q);
  if (P < 0.8 && Q < 0.8) return (p + q) / 2;
  return P < Q ? p + (q - p) * 0.5 * Math.max(0, 1 - (Q - P) / 1.2) : q + (p - q) * 0.5 * Math.max(0, 1 - (P - Q) / 1.2);
}

export function finishGround(field: GroundField, { halve = true, relief = 1 }: FinishOptions = {}): GroundScan {
  const { n, size } = field, m = size / n, h = field.height;
  const N = halve ? n >> 1 : n, k = halve ? 2 : 1, P = N * N;
  const color = new Uint8Array(P * 3), normal = new Uint8Array(P * 3), height = new Float32Array(P), roughness = new Uint8Array(P), open = new Uint8Array(P), kind = new Uint8Array(P);
  const even = h;
  let lo = Infinity, hi = -Infinity;
  const lows = new Float32Array(P);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x;
    let r = 0, g = 0, b = 0, z = 0, ro = 0, nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      const X = x * k + i, Y = y * k + j, at = Y * n + X;
      r += field.color[at * 3]; g += field.color[at * 3 + 1]; b += field.color[at * 3 + 2]; z += h[at]; ro += field.rough[at];
      const e = X + 1 === n ? 0 : X + 1, w = X ? X - 1 : n - 1, s = (Y + 1 === n ? 0 : Y + 1) * n, u = (Y ? Y - 1 : n - 1) * n, here = even[at];
      const dx = slope(even[Y * n + e] - here, here - even[Y * n + w], m) * relief - field.lean[at * 2], dy = slope(even[s + X] - here, here - even[u + X], m) * relief - field.lean[at * 2 + 1], l = 1 / Math.sqrt(1 + dx * dx + dy * dy);
      nx -= dx * l; ny += dy * l; nz += l;
    }
    const q = 1 / (k * k), l = 1 / (Math.hypot(nx, ny, nz) || 1);
    color[o * 3] = Math.round(clamp01(toSrgb(r * q)) * 255); color[o * 3 + 1] = Math.round(clamp01(toSrgb(g * q)) * 255); color[o * 3 + 2] = Math.round(clamp01(toSrgb(b * q)) * 255);
    normal[o * 3] = Math.round((nx * l * 0.5 + 0.5) * 255); normal[o * 3 + 1] = Math.round((ny * l * 0.5 + 0.5) * 255); normal[o * 3 + 2] = Math.round((nz * l * 0.5 + 0.5) * 255);
    height[o] = z * q; roughness[o] = Math.round(clamp01(ro * q) * 255); kind[o] = field.kind[(y * k) * n + x * k];
    lows[o] = height[o];
  }
  const sky = openness(height, N, size / N);
  for (let i = 0; i < P; i++) open[i] = Math.round(clamp01(sky[i]) * 255);
  // (One pebble on another must not flatten the rest: the lowest and highest two in a thousand are held in.)
  lows.sort();
  lo = lows[Math.floor(P * 0.001)]; hi = lows[Math.floor(P * 0.999)];
  const depth = Math.max(1e-4, hi - lo);
  for (let i = 0; i < P; i++) height[i] = clamp01((height[i] - lo) / depth);
  return { n: N, size, depth, color, normal, height, roughness, open, kind };
}

/** A ground as `layGrounds` lays it: two pictures, RGBA, a byte each. Keep them as files of your own and a page need not make the ground again. */
export interface PackedGround {
  n: number;
  /** How wide it lies (m). */
  size: number;
  /** Its colour, with its height in alpha (a quarter for the lowest point). */
  albedo: Uint8Array;
  /** Its relief (x, y), its roughness, and in alpha how open to the sky it is (a quarter for not at all). */
  normal: Uint8Array;
}
/** Packs a made ground, as the ones `loadGroundScans` reads are packed. */
export function packLayer(scan: GroundScan): PackedGround {
  const P = scan.n * scan.n, albedo = new Uint8Array(P * 4), normal = new Uint8Array(P * 4);
  for (let i = 0; i < P; i++) {
    albedo[i * 4] = scan.color[i * 3]; albedo[i * 4 + 1] = scan.color[i * 3 + 1]; albedo[i * 4 + 2] = scan.color[i * 3 + 2]; albedo[i * 4 + 3] = Math.round((0.25 + 0.75 * scan.height[i]) * 255);
    normal[i * 4] = scan.normal[i * 3]; normal[i * 4 + 1] = scan.normal[i * 3 + 1]; normal[i * 4 + 2] = scan.roughness[i]; normal[i * 4 + 3] = Math.round((0.25 + (0.75 * scan.open[i]) / 255) * 255);
  }
  return { n: scan.n, size: scan.size, albedo, normal };
}
