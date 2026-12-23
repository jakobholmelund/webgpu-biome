// Turns a flower's description into a mesh: plain arithmetic on plain arrays, no renderer and no other module.
//
// The mesh is in millimetres, y up, standing upright with the foot of its tepals at the origin and its stub of
// shoot below. Whoever places it scales it, leans it and turns it.

import type { FlowerDescription, Triple } from "./description.ts";

/** What each vertex belongs to (`FlowerMesh.part`). */
export const PART = { stalk: 0, tepal: 1, stamen: 2, cone: 3 } as const;

export interface FlowerMesh {
  /** x, y, z in millimetres. */
  positions: Float32Array;
  /** Unit normals; a tepal's points to its upper (inner) face. Tepals are single sheets: draw both sides. */
  normals: Float32Array;
  /** Triangles, wound anticlockwise seen from the side the normal points to. */
  indices: Uint16Array;
  /** Per vertex: `PART`. */
  part: Uint8Array;
  /** Per vertex: 0 at the foot of the tepal, stamen, cone or stalk to 1 at its tip, to colour along it. */
  along: Float32Array;
}

export interface BuildOptions {
  /** 0 is the cup of its first day, 1 the saucer of its second (default 1). */
  openness?: number;
  /** Which small differences between its tepals (default 1). The description's sizes are kept to within 5 %. */
  seed?: number;
  /** `"full"` for close by; `"reduced"` a few metres off, about an eighth of the triangles, the same outline; `"bowl"` for far off. */
  detail?: "full" | "reduced" | "bowl";
}

type V3 = readonly [number, number, number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A number in [-1, 1) that depends only on the two whole numbers. */
function vary(k: number, seed: number): number {
  let h = Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(seed + 17, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
}

/** A tepal's half-width at `s` along it, as a share of its greatest: narrow foot, widest past the middle, round tip. */
export function tepalOutline(d: Pick<FlowerDescription, "tepalWidestAt" | "tepalClaw">, s: number): number {
  const w = d.tepalWidestAt;
  if (s <= w) return d.tepalClaw + (1 - d.tepalClaw) * Math.sin((clamp01(s / w) * Math.PI) / 2) ** 1.35;
  return Math.sqrt(1 - clamp01((s - w) / (1 - w)) ** 2.3);
}

const FULL = { rows: 8, cols: 4, pleats: 16, coneSides: 10, styles: 28, stalkSides: 8 };

export function buildFlower(d: FlowerDescription, options: BuildOptions = {}): FlowerMesh {
  const open = clamp01(options.openness ?? 1);
  const seed = Math.round(options.seed ?? 1);
  if (options.detail === "bowl") return buildBowl(buildFlower(d, { ...options, detail: "reduced" }));
  const reduced = options.detail === "reduced";
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const part: number[] = [];
  const along: number[] = [];

  const put = (p: V3, n: V3, kind: number, s: number): number => {
    positions.push(...p);
    normals.push(...n);
    part.push(kind);
    along.push(s);
    return part.length - 1;
  };

  /** A sheet of rows of points; its normals are its own, turned to the side of `facing`. */
  const sheet = (pts: readonly (readonly V3[])[], at: (row: number) => number, facing: V3, kind: number) => {
    const rows = pts.length;
    const cols = pts[0].length;
    const normal = (r: number, c: number): V3 => {
      const up = sub(pts[Math.min(rows - 1, r + 1)][c], pts[Math.max(0, r - 1)][c]);
      const over = sub(pts[r][Math.min(cols - 1, c + 1)], pts[r][Math.max(0, c - 1)]);
      return unit(cross(over, up));
    };
    const flip = dot(normal(rows >> 1, cols >> 1), facing) < 0;
    const ids = pts.map((row, r) =>
      row.map((p, c) => {
        const n = normal(r, c);
        return put(p, flip ? [-n[0], -n[1], -n[2]] : n, kind, at(r));
      }),
    );
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const [a, b, e, f] = [ids[r][c], ids[r][c + 1], ids[r + 1][c], ids[r + 1][c + 1]];
        if (flip) indices.push(a, e, b, b, e, f);
        else indices.push(a, b, e, b, f, e);
      }
    }
  };

  /** A piece turned round the flower's axis from [radius, height] rings, foot first, with folds `pleat` deep. */
  const turned = (rings: readonly (readonly [number, number])[], sides: number, pleat: number, kind: number) => {
    const ids = rings.map(([r, y], j) => {
      const [r0, y0] = rings[Math.max(0, j - 1)];
      const [r1, y1] = rings[Math.min(rings.length - 1, j + 1)];
      return Array.from({ length: sides + 1 }, (_, i) => {
        const a = (i / sides) * Math.PI * 2;
        const rr = r * (i % 2 === 0 ? 1 : 1 - pleat);
        return put([Math.cos(a) * rr, y, Math.sin(a) * rr], unit([(y1 - y0) * Math.cos(a), r0 - r1, (y1 - y0) * Math.sin(a)]), kind, j / (rings.length - 1));
      });
    });
    for (let j = 0; j + 1 < rings.length; j++) {
      for (let i = 0; i < sides; i++) {
        const [a, b, e, f] = [ids[j][i], ids[j][i + 1], ids[j + 1][i], ids[j + 1][i + 1]];
        indices.push(a, e, b);
        if (rings[j + 1][0] > 0) indices.push(b, e, f);
      }
    }
  };

  // Tepals. Each whorl stands in the gaps of the one outside it.
  const whorls = Math.ceil(d.tepals / d.tepalsPerWhorl);
  // Rows crowd towards the round tip. Reduced, a foot, a blade and a cut tip hold the outline.
  const stations = reduced ? [0, 0.45, 0.82, 1] : Array.from({ length: FULL.rows + 1 }, (_, i) => 1 - (1 - i / FULL.rows) ** 1.55);
  const cols = reduced ? 2 : FULL.cols;
  for (let k = 0; k < d.tepals; k++) {
    const whorl = Math.floor(k / d.tepalsPerWhorl);
    // (More than three whorls share out the three described between them.)
    const w = whorls > 3 ? (whorl * 2) / (whorls - 1) : whorl;
    const w0 = Math.min(1, Math.floor(w));
    const of = (t: Triple) => mix(t[w0], t[w0 + 1], w - w0);
    const length = of(d.tepalLength) * (1 + vary(k, seed) * 0.05);
    const half = (of(d.tepalWidth) / 2) * (1 + vary(k + 100, seed) * 0.05);
    const lift = vary(k + 200, seed) * 7;
    const foot = mix(of(d.slope.cup.foot), of(d.slope.saucer.foot), open) + lift;
    const tip = mix(of(d.slope.cup.tip), of(d.slope.saucer.tip), open) + lift + vary(k + 300, seed) * 10;
    const spoon = mix(d.tepalSpoon.cup, d.tepalSpoon.saucer, open) + 0.1 * w;
    const ruffle = vary(k + 400, seed) * 0.05;
    const az = ((k % d.tepalsPerWhorl) + whorl * 0.5) * ((Math.PI * 2) / d.tepalsPerWhorl) + vary(k + 500, seed) * 0.16;
    const [ox, oz] = [Math.cos(az), Math.sin(az)];

    // The midrib, walked out from the receptacle with its slope going from the foot's to the tip's.
    const midrib = (s: number) => {
      const steps = 32;
      let r = d.receptacle.width / 2;
      let y = 1 + whorl * 1.6;
      for (let i = 0; i < steps; i++) {
        const a = (mix(foot, tip, (s * (i + 0.5)) / steps) * Math.PI) / 180;
        r += (Math.cos(a) * length * s) / steps;
        y += (Math.sin(a) * length * s) / steps;
      }
      const a = (mix(foot, tip, s) * Math.PI) / 180;
      return { r, y, face: [-Math.sin(a) * ox, Math.cos(a), -Math.sin(a) * oz] as V3 };
    };
    const pts = stations.map((s) => {
      const m = midrib(s);
      // (The tip is a short edge, not a point: a point would pinch the shading.)
      const hw = half * Math.max(reduced ? 0.4 : 0.12, tepalOutline(d, s));
      return Array.from({ length: cols + 1 }, (_, c): V3 => {
        const x = (c / cols) * 2 - 1;
        const up = hw * (spoon * x * x + (reduced ? 0 : ruffle * Math.sin(s * 7 + x * 1.4) * Math.abs(x)));
        const over = hw * x;
        return [ox * m.r - oz * over + m.face[0] * up, m.y + m.face[1] * up, oz * m.r + ox * over + m.face[2] * up];
      });
    });
    sheet(pts, (r) => stations[r], midrib(stations[stations.length >> 1]).face, PART.tepal);
  }

  // Stamens stand packed round their axis on the first day and lean away from it on the second.
  const recR = d.receptacle.width / 2;
  const coneR = d.cone.width / 2;
  const coneTop = d.receptacle.height + d.cone.height;
  const stamenR = recR + 3.5 + open * 4.5;
  const stamenTop = Math.sqrt(Math.max(0, d.stamen.length ** 2 - (stamenR - recR) ** 2));
  if (reduced) {
    turned([[recR, 0], [stamenR, stamenTop], [0, coneTop]], 4, 0, PART.cone);
  } else {
    turned([[recR, 0], [mix(recR, stamenR, 0.36), stamenTop * 0.42], [stamenR, stamenTop]], FULL.pleats * 2, 0.17, PART.stamen);
    // (The stamens' tips seen from above, down to the cone.)
    turned([[stamenR * 0.86, stamenTop], [coneR * 0.9, stamenTop * 0.72]], FULL.pleats, 0, PART.stamen);
    const ring = (t: number): readonly [number, number] => [coneR * Math.sqrt(Math.max(0, 1 - (t * 2 - 1) ** 2)), d.receptacle.height + d.cone.height * t];
    turned([ring(0.12), ring(0.5), ring(0.76), ring(0.92), [0, coneTop]], FULL.coneSides, 0, PART.cone);
    // Each carpel ends in a style curled outwards and down.
    for (let i = 0; i < FULL.styles; i++) {
      const [r, y] = ring(0.34 + 0.62 * ((i + 0.5) / FULL.styles));
      const a = i * 2.399963;
      const [ox, oz] = [Math.cos(a), Math.sin(a)];
      const reach = d.style.length * (1 + vary(i + 600, seed) * 0.2);
      const curl: readonly (readonly [number, number, number])[] = [[r * 0.9, y, 0.95], [r + reach * 0.62, y + reach * 0.55, 0.72], [r + reach, y, 0.48]];
      sheet(curl.map(([pr, py, hw]) => [-hw, hw].map((x): V3 => [ox * pr - oz * x, py, oz * pr + ox * x])), (j) => j / 2, [ox * 0.3, 1, oz * 0.3], PART.cone);
    }
    turned([[(d.stalk.width / 2) * 0.86, -d.stalk.length], [d.stalk.width / 2, -1], [recR, 1.5]], FULL.stalkSides, 0, PART.stalk);
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint16Array.from(indices),
    part: Uint8Array.from(part),
    along: Float32Array.from(along),
  };
}

/** How wide a bowl's middle ring is of its rim, and how high. */
const BOWL = { sides: 6, middle: 0.62, middleHeight: 0.34 };

/**
 * A flower a few pixels across: one petal-coloured bowl of 18 triangles, covering as much of the picture from above
 * as the flower it stands for, and as high.
 */
function buildBowl(flower: FlowerMesh): FlowerMesh {
  const P = flower.positions;
  // (The outline from above: how far the tepals reach each way round, and the area inside that.)
  const ways = 72;
  const reach = new Float32Array(ways);
  let top = 0;
  for (let i = 0; i < flower.part.length; i++) {
    if (flower.part[i] !== PART.tepal) continue;
    top = Math.max(top, P[i * 3 + 1]);
  }
  for (let t = 0; t < flower.indices.length; t += 3) {
    const [a, b, c] = [flower.indices[t], flower.indices[t + 1], flower.indices[t + 2]];
    if (flower.part[a] !== PART.tepal) continue;
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      for (let k = 0; k <= 8; k++) {
        const x = mix(P[i * 3], P[j * 3], k / 8);
        const z = mix(P[i * 3 + 2], P[j * 3 + 2], k / 8);
        const w = Math.floor(((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * ways) % ways;
        reach[w] = Math.max(reach[w], Math.hypot(x, z));
      }
    }
  }
  const area = reach.reduce((s, r) => s + (Math.PI / ways) * r * r, 0);
  const { sides } = BOWL;
  const rim = Math.sqrt(area / ((sides / 2) * Math.sin((Math.PI * 2) / sides)));
  const positions = [0, 0, 0];
  const normals = [0, 1, 0];
  const along = [0];
  const indices: number[] = [];
  for (const [r, y, s, lean] of [[rim * BOWL.middle, top * BOWL.middleHeight, 0.6, 0.35], [rim, top * 0.8, 1, 0.6]]) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      positions.push(Math.cos(a) * r, y, Math.sin(a) * r);
      const up = Math.sqrt(1 - lean * lean);
      normals.push(-Math.cos(a) * lean, up, -Math.sin(a) * lean);
      along.push(s);
    }
  }
  for (let i = 0; i < sides; i++) {
    const [a, b] = [1 + i, 1 + ((i + 1) % sides)];
    indices.push(0, b, a, a, b, a + sides, b, b + sides, a + sides);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint16Array.from(indices),
    part: new Uint8Array(along.length).fill(PART.tepal),
    along: Float32Array.from(along),
  };
}
