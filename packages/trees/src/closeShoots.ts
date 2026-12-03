// Small foliage that can actually be walked around. All positions are in tree
// space. A complete shoot keeps a single wood attachment and wind pivot.
import type { Builder } from "./geometry.ts";
import { type ScanLook, fascicleSize } from "./scans.ts";
import { hash01 } from "./variants.ts";

export interface ShootDetail {
  /** Needle length or length of a leaf blade, in metres. */
  length: number;
  needles: boolean;
  needlesPerFascicle?: ScanLook["needlesPerFascicle"];
  paired: boolean;
  hang: number;
}

export const BLADE = -1;
export const SHOOT_WOOD = -2;
export const NEEDLE = -3;

type Point = number[];
const offset = (p: Point, dir: Point, distance: number) => p.map((v, i) => v + dir[i] * distance);
const normalized = (v: Point) => {
  const len = Math.hypot(...v) || 1;
  return v.map(x => x / len);
};
const cross = (a: Point, b: Point) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalTo = (dir: Point) => normalized(cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));

/** One shoot and the three-dimensional organs it bears. The ordinary atlas sprays cover the rest of its clump. */
export function closeShoot(b: Builder, detail: ShootDetail, root: Point, tangent: Point, canopy: Point, depth: number,
  limb: Point, variant: number, key: number): void {
  const rand = (n: number) => hash01(key, n + 187);
  const L = detail.length * (0.85 + 0.30 * rand(1));
  const stemLength = L * (detail.needles ? 1.9 : 3.4);
  const direction = normalized([0.82 * tangent[0] + 0.4 * canopy[0] + 0.65 * (rand(2) - 0.5),
    0.80 * tangent[1] + 0.26 - 0.82 * detail.hang + 0.32 * (rand(3) - 0.5),
    0.82 * tangent[2] + 0.4 * canopy[2] + 0.65 * (rand(4) - 0.5)]);
  const side = normalTo(direction), up = normalized(cross(direction, side));
  const phase = 2 * Math.PI * rand(5);
  const own = rand(6);
  const [P, DAB, NORMAL, OFFSET, TANGENT, LIMB] =
    ["position", "aDab", "aNormal", "aOffset", "aTangent", "aLimb"].map(k => b.slot(k));
  let tile = 0;
  let organ = 0;
  const vertex = (p: Point, n: Point, mat: number, u = 0, v = 0) => {
    // aTangent is the wood attachment and common wind pivot. A blade's UVs
    // register its foot and tip to one of four small pictures in the atlas.
    const x = mat === BLADE ? (u + 1) / 2 + (tile % 2) - 1 : u;
    const y = mat === BLADE ? (v + 1) / 2 + Math.floor(tile / 2) - 1 : v;
    b.putAt(P, p[0], p[1], p[2]);
    b.putAt(DAB, x, y, 0, own);
    b.putAt(NORMAL, canopy[0], canopy[1], canopy[2], depth);
    b.putAt(OFFSET, n[0], n[1], n[2], mat);
    b.putAt(TANGENT, root[0], root[1], root[2], 0);
    b.putAt(LIMB, limb[0], limb[1], limb[2], variant);
    return b.next();
  };
  const ring = (at: Point, r: number, side: Point, up: Point) => {
    const start = vertex(offset(at, side, r), side, SHOOT_WOOD);
    for (let j = 1; j < 3; j++) {
      const angle = j * 2 * Math.PI / 3;
      const n = side.map((v, i) => v * Math.cos(angle) + up[i] * Math.sin(angle));
      vertex(offset(at, n, r), n, SHOOT_WOOD);
    }
    return start;
  };
  // The current-year growth changes heading slightly after the last bud.
  // Sample exactly the same centreline for twig rings and leaf insertions.
  const wood = (p: Point, axis: Point, length: number, r: number, bend: Point) => {
    const x = normalTo(axis), y = normalized(cross(axis, x));
    const middle = offset(offset(p, axis, length * 0.54), bend, length * 0.042);
    const end = offset(offset(p, axis, length), bend, length * 0.18);
    const point = (t: number) => {
      const a = t < 0.54 ? p : middle, b = t < 0.54 ? middle : end;
      const u = t < 0.54 ? t / 0.54 : (t - 0.54) / 0.46;
      return a.map((v, i) => v + (b[i] - v) * u);
    };
    let last = ring(p, r, x, y);
    for (const [t, radius] of [[0.54, 0.74], [1, 0.21]]) {
      const next = ring(point(t), r * radius, x, y);
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        b.index.push(last + j, next + j, next + k, last + j, next + k, last + k);
      }
      last = next;
    }
    return point;
  };
  const bend = side.map((v, i) => v * Math.cos(phase) + up[i] * Math.sin(phase));
  const stem = wood(root, direction, stemLength, Math.max(0.0013, L * (detail.needles ? 0.024 : 0.030)), bend);

  const blade = (foot: Point, shoot: Point, length: number, roll: number) => {
    // Fold the scanned blade about its midrib.
    tile = Math.floor(rand(220 + organ++) * 4);
    const across = normalTo(shoot);
    const perpendicular = normalized(cross(shoot, across));
    const tilted = normalized(across.map((v, i) => v * Math.cos(roll) + perpendicular[i] * Math.sin(roll)));
    const upper = normalized(cross(tilted, shoot));
    const normal = upper[1] >= 0 ? upper : upper.map(v => -v);
    const mid = offset(foot, shoot, length * 0.49);
    const tip = offset(foot, shoot, length);
    tip[1] -= length * (0.08 + 0.14 * detail.hang);
    const folded = offset(mid, normal, length * 0.075);
    const w = length * 0.67;
    const first = vertex(foot, normal, BLADE, 0, -1);
    vertex(offset(mid, tilted, -w), normalized(offset(normal, tilted, -0.32)), BLADE, -1, 0);
    vertex(folded, normal, BLADE, 0, 0);
    vertex(offset(mid, tilted, w), normalized(offset(normal, tilted, 0.32)), BLADE, 1, 0);
    vertex(tip, normal, BLADE, 0, 1);
    b.index.push(first, first + 1, first + 2, first, first + 2, first + 3,
      first + 1, first + 4, first + 2, first + 2, first + 4, first + 3);
  };
  if (detail.needles) {
    // Three buds carry distinct brushes. Each azimuth holds a thin, planar
    // strip of curved needles. Parallel sides keep the needle lines smooth
    // even when the eye skims along the strip.
    for (let shoot = 0; shoot < 3; shoot++) {
      const turn = phase + shoot * 2.39996;
      const radial = side.map((v, i) => v * Math.cos(turn) + up[i] * Math.sin(turn));
      const axis = normalized(direction.map((v, i) => v + radial[i] * (shoot ? 0.95 : 0.23)));
      const base = stem(shoot ? 0.24 + shoot * 0.18 : 0.78);
      const length = L * (shoot ? 1.15 : 1.65);
      const x = normalTo(axis), y = normalized(cross(axis, x));
      const bud = wood(base, axis, length, Math.max(0.0008, L * 0.017), radial);
      const sectors = 7;
      for (let j = 0; j < sectors; j++) {
        const key = 80 + 9 * (shoot * sectors + j);
        const az = turn + (j + 0.53 * (rand(key) - 0.5)) * 2 * Math.PI / sectors;
        const n = x.map((v, i) => v * Math.cos(az) + y[i] * Math.sin(az));
        const reach = L * (0.68 + 0.39 * rand(key + 1));
        const lean = L * (0.26 + 0.76 * rand(key + 2));
        const a = bud(0.03 + 0.16 * rand(key + 3));
        const z = bud(0.78 + 0.21 * rand(key + 4));
        // The bases run along the bud. A whole strip has one plane, and the
        // seven independently tilted planes supply parallax around the bud.
        const endA = offset(offset(a, n, reach), axis, lean);
        const endZ = offset(offset(z, n, reach), axis, lean);
        tile = Math.floor(rand(400 + organ++) * 4);
        const first = vertex(a, n, BLADE, -1, -1);
        vertex(z, n, BLADE, 1, -1);
        vertex(endA, n, BLADE, -1, 1);
        vertex(endZ, n, BLADE, 1, 1);
        b.index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
      }
    }
  }

  // Needles share the base of each fascicle and diverge towards their tips.
  // Vary age along the shoot: the young terminal needles lean forward, older ones spread.
  const count = detail.needles ? fascicleSize(detail.needlesPerFascicle) : detail.paired ? 2 : 1;
  const stations = detail.needles ? Math.max(3, Math.round(10 / count)) : 7;
  for (let j = 0; j < stations; j++) {
    const u = (j + 0.6) / stations;
    const foot = stem(0.13 + 0.82 * u);
    const angle = phase + j * (detail.paired && !detail.needles ? Math.PI / 2 : 2.39996);
    for (let k = 0; k < count; k++) {
      const a = angle + (detail.needles ? k * 0.21 : k * Math.PI);
      const radial = side.map((v, i) => Math.cos(a) * v + Math.sin(a) * up[i]);
      const lean = detail.needles ? 0.18 + 1.35 * u + k * 0.19 : 0.38 + 0.30 * u;
      const shoot = normalized(radial.map((v, i) => v + lean * direction[i] - (i === 1 && !detail.needles ? 0.32 + detail.hang : 0)));
      const length = L * (0.78 + 0.34 * rand(7 + count * j + k));
      if (detail.needles) {
        const width = Math.max(0.0007, Math.min(0.00165, length * 0.013));
        const edge = normalized(cross(shoot, radial));
        const bow = (0.07 + rand(50 + j * count + k) * 0.17) * length;
        const at = (t: number) => {
          const p = offset(foot, shoot, length * t);
          p[1] -= bow * t * t;
          return p;
        };
        const first = vertex(foot, radial, NEEDLE);
        for (const [t, w] of [[0.26, width], [0.68, width * 0.70]]) {
          vertex(offset(at(t), edge, -w), radial, NEEDLE);
          vertex(offset(at(t), edge, w), radial, NEEDLE);
        }
        vertex(at(1), radial, NEEDLE);
        b.index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2,
          first + 2, first + 3, first + 4, first + 3, first + 5, first + 4);
      } else {
        blade(foot, shoot, length, 0.72 * Math.sin(a));
      }
    }
  }
}
