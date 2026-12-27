// A mountain range, raised the way real ones are: the land lifts, rivers find their way down it and cut in, and a slope
// that grows too steep for its rock comes down. First on a coarse grid, where the great valleys find their places, then on
// finer ones. (The river's law as in Braun and Willett 2013, each step solved from the river's mouth up; the steepest a
// slope may stand as in Cordonnier and others 2016.)

import { fbm2, gradNoise2 } from "./noise.ts";

export interface MountainRangeOptions {
  seed: number;
  /** Middle of the square it is raised in, and the square's side (m). */
  x: number; z: number; side: number;
  /** The land without it (m): what does not rise keeps this height, and the rivers run out into it. */
  land(x: number, z: number): number;
  /** How fast it rises at a place: 0 for not at all, about 1 for the highest. */
  rise(x: number, z: number): number;
  /** The highest summit (m over `land`'s zero). */
  top: number;
  /** How thick the beds of its rock are (m): every other one stands steep, and those between them lie back. */
  beds?: number;
  /** How much steeper than fallen rock its walls stand (1). */
  lean?: number;
  /** Rivers' strength against the lifting: high for deep valleys far apart, low for one great wall. */
  rivers?: number;
}
export interface MountainRange {
  /** A square grid, `n` points a side and `cell` metres between them, from (x0, z0). */
  readonly n: number; readonly cell: number; readonly x0: number; readonly z0: number;
  readonly heights: Float32Array;
  /** How much land drains through each point (m²): most of it in the gullies and along the valleys. */
  readonly flow: Float32Array;
  readonly top: number; readonly beds: number;
  at(x: number, z: number): number;
}
/** Which bed of the rock a place lies in: 1 in one that stands as a wall, 0 in one that lies back as a ledge. (The beds are of no even thickness, and lie a little aslant.) */
const bedAt = (x: number, y: number, z: number, beds: number) => { const b = (y + 0.11 * x - 0.06 * z) / beds; return 0.5 + 0.5 * Math.sin(b * 3.14 + 1.3 * Math.sin(b * 1.37) + 0.8 * Math.sin(b * 0.61 + 2)); };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** [cells a side, steps] of each round, coarse to fine: 2^k + 1 a side. */
const ROUNDS = [[129, 70], [257, 18], [513, 6]] as const;

/** The mountains `rise` asks for, with the valleys their rivers cut. A second or two of plain arithmetic: the same options give the same range, in a page, a Web Worker or Node. */
export function raiseRange(o: MountainRangeOptions): MountainRange {
  const x0 = o.x - o.side / 2, z0 = o.z - o.side / 2, beds = o.beds ?? 34, rivers = o.rivers ?? 1;
  let h: Float32Array = new Float32Array(0), flow = h, from = 0;
  // (How fast it all rises, found on the way: as fast as makes the highest summit as high as it should be.)
  const pace = { up: o.top / 24 };
  for (const [n, steps] of ROUNDS) {
    const cell = o.side / (n - 1), lift = new Float32Array(n * n), land = new Float32Array(n * n), hard = new Float32Array(n * n), next = new Float32Array(n * n), still = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + i * cell, z = z0 + j * cell, k = j * n + i, up = o.rise(x, z);
      land[k] = o.land(x, z);
      lift[k] = Math.max(0, up);
      still[k] = up <= 0 || i === 0 || j === 0 || i === n - 1 || j === n - 1 ? 1 : 0;
      hard[k] = 0.75 + 0.55 * fbm2(x / 610 + 3.1, z / 610 - 8.4, o.seed + 40, 3);
      if (!from) next[k] = land[k] + up * (8 + 10 * fbm2(x / 300, z / 300, o.seed, 4));
      else {
        // The coarser round's land, with something for the smaller rivers to begin at.
        const u = Math.min(from - 1.001, (i * (from - 1)) / (n - 1)), v = Math.min(from - 1.001, (j * (from - 1)) / (n - 1)), a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b, q = b * from + a;
        next[k] = still[k] ? land[k] : (h[q] * (1 - s) + h[q + 1] * s) * (1 - t) + (h[q + from] * (1 - s) + h[q + from + 1] * s) * t + up * cell * 0.34 * gradNoise2(x / (cell * 3.1), z / (cell * 3.1), o.seed + n);
      }
    }
    h = next;
    flow = cut(h, land, lift, hard, still, n, cell, steps, { seed: o.seed, top: o.top, beds, rivers, x0, z0, pace, lean: o.lean });
    from = n;
  }
  const n = from, cell = o.side / (n - 1), heights = h;
  const at = (x: number, z: number) => {
    const u = Math.min(n - 1.001, Math.max(0, (x - x0) / cell)), v = Math.min(n - 1.001, Math.max(0, (z - z0) / cell)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * n + i;
    return (heights[k] * (1 - a) + heights[k + 1] * a) * (1 - b) + (heights[k + n] * (1 - a) + heights[k + n + 1] * a) * b;
  };
  return { n, cell, x0, z0, heights, flow, top: o.top, beds, at };
}

/** One round: `steps` times, find where every drop runs to, and let the land rise and the rivers cut. */
function cut(h: Float32Array, land: Float32Array, lift: Float32Array, hard: Float32Array, still: Uint8Array, n: number, cell: number, steps: number, o: { seed: number; top: number; beds: number; rivers: number; x0: number; z0: number; pace: { up: number }; lean?: number }): Float32Array {
  const all = n * n, order = new Uint32Array(all), into = new Int32Array(all), far = new Float32Array(all), area = new Float32Array(all), rank = new Uint32Array(all), seen = new Uint8Array(all), jit = new Float32Array(all * 8);
  const heap = new Uint32Array(all + 1), key = new Float32Array(all);
  const DI = [1, 1, 0, -1, -1, -1, 0, 1], DJ = [0, 1, 1, 1, 0, -1, -1, -1], LONG = DI.map((d, q) => Math.hypot(d, DJ[q]) * cell);
  let s = (o.seed * 2654435761 + n) >>> 0;
  const roll = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // (Each way out of a cell a little longer or shorter than it is, or the rivers would run along the grid.)
  for (let k = 0; k < all * 8; k++) jit[k] = 0.72 + 0.56 * roll();
  for (let step = 0; step < steps; step++) {
    // The lowest first, from the still land inward: a hollow fills till it runs over, so every cell has a way out.
    let size = 0, count = 0;
    const push = (k: number, v: number) => {
      key[k] = v;
      let c = ++size;
      while (c > 1 && key[heap[c >> 1]] > v) { heap[c] = heap[c >> 1]; c >>= 1; }
      heap[c] = k;
    };
    const pop = () => {
      const top = heap[1], last = heap[size--], v = key[last];
      let c = 1;
      for (;;) { let d = c << 1; if (d > size) break; if (d < size && key[heap[d + 1]] < key[heap[d]]) d++; if (key[heap[d]] >= v) break; heap[c] = heap[d]; c = d; }
      heap[c] = last;
      return top;
    };
    seen.fill(0);
    for (let k = 0; k < all; k++) if (still[k]) { h[k] = land[k]; seen[k] = 1; into[k] = -1; push(k, h[k]); }
    while (size) {
      const k = pop(), i = k % n, j = (k / n) | 0;
      rank[k] = count;
      order[count++] = k;
      for (let d = 0; d < 8; d++) {
        const a = i + DI[d], b = j + DJ[d];
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a;
        if (seen[q]) continue;
        seen[q] = 1;
        into[q] = k;
        far[q] = LONG[d];
        push(q, Math.max(h[q], key[k] + 1e-3));
      }
    }
    // Of the neighbours it can run to, the steepest.
    for (let c = 0; c < count; c++) {
      const k = order[c];
      if (into[k] < 0) continue;
      const i = k % n, j = (k / n) | 0;
      let best = 0;
      for (let d = 0; d < 8; d++) {
        const a = i + DI[d], b = j + DJ[d];
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        const q = b * n + a, fall = (key[k] - key[q]) / (LONG[d] * jit[k * 8 + d]);
        if (rank[q] < c && fall > best) { best = fall; into[k] = q; far[k] = LONG[d]; }
      }
    }
    area.fill(cell * cell);
    for (let c = count - 1; c >= 0; c--) { const k = order[c]; if (into[k] >= 0) area[into[k]] += area[k]; }
    // From the mouths up: it rises, its river cuts toward the cell it runs into, and it stands no steeper than its rock can.
    const { up } = o.pace, bite = 0.05 * o.rivers;
    let most = 1;
    for (let c = 0; c < count; c++) {
      const k = order[c], r = into[k];
      if (r < 0) continue;
      const f = (bite * Math.sqrt(area[k])) / far[k] / hard[k], y = (h[k] + up * lift[k] + f * h[r]) / (1 + f);
      const bed = bedAt(o.x0 + (k % n) * cell, y, o.z0 + ((k / n) | 0) * cell, o.beds);
      // (Below, a slope of what has fallen; above it walls and the ledges between them, and the higher the steeper.)
      const up1 = y / o.top, steep = 0.6 + smooth(0.1, 0.36, up1) * (o.lean ?? 1) * (0.05 + 0.5 * up1 + 1.45 * hard[k] * smooth(0.42, 0.74, bed));
      h[k] = Math.min(y, h[r] + steep * far[k]);
      if (h[k] > most) most = h[k];
    }
    o.pace.up *= Math.min(1.25, Math.max(0.8, Math.sqrt(o.top / most)));
  }
  return area;
}
