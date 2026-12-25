// Small foliage that can actually be walked around. All positions are in tree
// space. A complete shoot keeps a single wood attachment and wind pivot.
import type { Builder } from "./geometry.ts";
import { type ScanLook, fascicleSize } from "./scans.ts";
import { broadleafNodes } from "./sprays.ts";
import { hash01 } from "./variants.ts";

export interface ShootDetail {
  /** Needle length or length of a leaf blade, in metres. */
  length: number;
  needles: boolean;
  /** A coarse bough is represented by individual shoots within touching distance. */
  replaceBough?: boolean;
  needlesPerFascicle?: ScanLook["needlesPerFascicle"];
  paired: boolean;
  /** The photographed sprig has a main shoot and shorter leafy laterals. */
  branched?: { reach: number; perSpray?: number; gather?: number };
  hang: number;
}

export const BLADE = -1;
export const SHOOT_WOOD = -2;
export const NEEDLE = -3;
export const NEEDLE_ARC = -4;
export const CONE_ORGAN = -5;

export interface GraftShootTarget {
  node: number;
  root: Point;
  axis: Point;
  up: Point;
  canopy: Point;
  depth: number;
  scale: number;
  ethylene: number;
  sunVis: number;
  kind: number;
}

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
  const stemLength = detail.branched?.reach ?? L * (detail.needles ? 1.9 : 3.4);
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
  const vertex = (p: Point, n: Point, mat: number, u = 0, v = 0, bow = 0, fresh = 0) => {
    // aTangent is the wood attachment and common wind pivot. A blade's UVs
    // register its foot and tip to one of four small pictures in the atlas.
    const x = mat === BLADE ? (u + 1) / 2 + (tile % 2) - 1 : u;
    const y = mat === BLADE ? (v + 1) / 2 + Math.floor(tile / 2) - 1 : v;
    b.putAt(P, p[0], p[1], p[2]);
    b.putAt(DAB, x, y, bow, own);
    b.putAt(NORMAL, canopy[0], canopy[1], canopy[2], depth);
    b.putAt(OFFSET, n[0], n[1], n[2], mat);
    b.putAt(TANGENT, root[0], root[1], root[2], fresh);
    b.putAt(LIMB, limb[0], limb[1], limb[2], variant);
    return b.next();
  };
  const ring = (at: Point, r: number, side: Point, up: Point, along: number) => {
    const height = detail.needles ? along : 0;
    const start = vertex(offset(at, side, r), side, SHOOT_WOOD, 0, height, 0, Number(detail.needles));
    for (let j = 1; j < 3; j++) {
      const angle = j * 2 * Math.PI / 3;
      const n = side.map((v, i) => v * Math.cos(angle) + up[i] * Math.sin(angle));
      vertex(offset(at, n, r), n, SHOOT_WOOD, detail.needles ? j / 3 : 0, height, 0, Number(detail.needles));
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
    let last = ring(p, r, x, y, 0);
    for (const [t, radius] of [[0.54, 0.74], [1, 0.21]]) {
      const next = ring(point(t), r * radius, x, y, t);
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        b.index.push(last + j, next + j, next + k, last + j, next + k, last + k);
      }
      last = next;
    }
    return point;
  };
  const bend = side.map((v, i) => v * Math.cos(phase) + up[i] * Math.sin(phase));
  const stem = wood(root, direction, stemLength, Math.max(0.0013, L * (detail.needles ? 0.038 : 0.030)), bend);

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
    // The transparent atlas gutter (~4% of a blade) lies behind the insertion.
    // Cover the full scan so basal ears and asymmetric lobes survive the fold.
    const base = offset(foot, shoot, -0.04 * length);
    const end = offset(tip, shoot, 0.04 * length);
    const left = normalized(offset(normal, tilted, -0.32));
    const right = normalized(offset(normal, tilted, 0.32));
    const first = vertex(offset(base, tilted, -w), left, BLADE, -1, -1);
    vertex(offset(base, tilted, w), right, BLADE, 1, -1);
    vertex(folded, normal, BLADE, 0, 0);
    vertex(offset(end, tilted, -w), left, BLADE, -1, 1);
    vertex(offset(end, tilted, w), right, BLADE, 1, 1);
    b.index.push(first, first + 2, first + 1, first, first + 3, first + 2,
      first + 2, first + 3, first + 4, first + 2, first + 4, first + 1);
  };
  const radialAt = (side: Point, up: Point, angle: number) =>
    side.map((v, i) => v * Math.cos(angle) + up[i] * Math.sin(angle));

  if (detail.needles) {
    const count = fascicleSize(detail.needlesPerFascicle);
    // The needles grow from staggered fascicle sheaths in a spiral around each bud.
    const fascicles = (twig: (t: number) => Point, axis: Point, stations: number, start: number, old: boolean, id: number) => {
      const side = normalTo(axis), up = normalized(cross(axis, side));
      const spin = phase + 2 * Math.PI * rand(id);
      for (let j = 0; j < stations; j++) {
        const k = id + 1 + j * 32;
        const u = (j + 0.15 + rand(k) * 0.70) / stations;
        // Current needles gather around the maturing bud. Older wood keeps
        // longer exposed intervals between the sheaths it still carries.
        const t = start + (0.96 - start) * (old ? u : u ** 0.78);
        const foot = twig(t);
        const angle = spin + j * 2.39996 + 0.95 * (rand(k + 1) - 0.5);
        const pitch = 0.21 + (1 - u) * (old ? 1.18 : 0.64) + 0.32 * rand(k + 2);
        const size = L * (old ? 0.93 : 1) * (0.75 + 0.37 * rand(k + 3)) * (1 - 0.23 * u ** 3);
        const fresh = (old ? 0.06 : 0.15) + 0.43 * u + 0.41 * rand(k + 4);
        const splay = 0.23 + 0.55 * rand(k + 5);
        for (let member = 0; member < count; member++) {
          const m = k + 6 + 4 * member;
          const split = (member + 0.35 * rand(m)) / count - 0.5;
          const radial = radialAt(side, up, angle + split * splay);
          const normal = normalized(cross(axis, radial));
          const theta = pitch + split * 0.44;
          const shoot = axis.map((v, i) => v * Math.cos(theta) + radial[i] * Math.sin(theta));
          const len = size * (0.85 + 0.21 * rand(m + 1));
          const width = Math.max(0.0007, Math.min(0.00130, L * 0.011)) * (0.9 + 0.24 * rand(m + 2));
          // The free end bends progressively under its own weight. A small
          // sideways sweep separates the two tips even in profile.
          const bow = 0.08 + 0.19 * rand(m + 3);
          const sag = (old ? 0.45 : 0.29) * (1 - 0.5 * u) * Math.min(1.1, len / 0.095);
          const center = (t: number) => {
            const p = offset(foot, shoot, len * t);
            for (let i = 0; i < 3; i++) p[i] += len * (radial[i] * bow * t * (1 - t)
              + normal[i] * (split * 0.29) * t * t);
            p[1] -= len * sag * t * t;
            return p;
          };
          const edge = normalized(radialAt(normal, radial, 0.62 * split));
          const ridge = normalized(cross(edge, shoot));
          if (member > 0) {
            // A quadratic curve lies in the plane of its ends and midpoint.
            // The shader clips this little parallelogram to ONE needle along
            // that curve. Each needle has its own plane, curvature and tip.
            const end = center(1), mid = center(0.5);
            const bend = mid.map((v, i) => v - (foot[i] + end[i]) * 0.5);
            const bowRatio = Math.hypot(...bend) / width;
            const lateral = bowRatio > 1e-4 ? normalized(bend) : edge;
            const lo = -1.05, hi = bowRatio + 1.05;
            const first = vertex(offset(foot, lateral, lo * width), ridge, NEEDLE_ARC, lo, 0, bowRatio, fresh);
            vertex(offset(foot, lateral, hi * width), ridge, NEEDLE_ARC, hi, 0, bowRatio, fresh);
            vertex(offset(end, lateral, lo * width), ridge, NEEDLE_ARC, lo, 1, bowRatio, fresh);
            vertex(offset(end, lateral, hi * width), ridge, NEEDLE_ARC, hi, 1, bowRatio, fresh);
            b.index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
            continue;
          }
          const first = vertex(foot, ridge, NEEDLE, 0, 0, 0, fresh);
          const near = center(0.29), far = center(0.72);
          const leftNormal = normalized(offset(ridge, edge, -0.82)), rightNormal = normalized(offset(ridge, edge, 0.82));
          vertex(offset(near, edge, -width), leftNormal, NEEDLE, 0, 0.29, 0, fresh);
          vertex(offset(near, edge, width), rightNormal, NEEDLE, 0, 0.29, 0, fresh);
          vertex(offset(far, edge, -0.66 * width), leftNormal, NEEDLE, 0, 0.72, 0, fresh);
          vertex(offset(far, edge, 0.66 * width), rightNormal, NEEDLE, 0, 0.72, 0, fresh);
          vertex(center(1), ridge, NEEDLE, 0, 1, 0, fresh);
          b.index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2,
            first + 2, first + 3, first + 4, first + 3, first + 5, first + 4);
        }
      }
    };
    // A tapered resting bud at the woody tip. Individual overlapping scales
    // lift off its flanks, with their dry edges catching light at arm's length.
    const bud = (at: Point, axis: Point, len: number, id: number) => {
      const x = normalTo(axis), y = normalized(cross(axis, x));
      const end = offset(at, axis, len);
      const crest = offset(at, axis, 0.40 * len);
      const radius = len * 0.24;
      const phase = rand(id) * 2 * Math.PI;
      const sides = 5;
      const base = vertex(at, axis, SHOOT_WOOD, 1.2, 0, 0, 1);
      const tip = vertex(end, axis, SHOOT_WOOD, 1.9, 1, 0, 1);
      for (let j = 0; j < sides; j++) {
        const n = radialAt(x, y, phase + 2 * Math.PI * j / sides);
        vertex(offset(crest, n, radius), n, SHOOT_WOOD, 1.4 + rand(id + 1 + j) * 0.4, 0.4, 0, 1);
      }
      for (let j = 0; j < sides; j++) {
        const prev = tip + 1 + j, next = tip + 1 + ((j + 1) % sides);
        b.index.push(base, next, prev, prev, next, tip);
        const normal = radialAt(x, y, phase + 2 * Math.PI * (j + 0.5) / sides);
        const point = offset(offset(crest, axis, len * (0.26 + rand(id + 7 + j) * 0.23)), normal, radius * 0.82);
        b.index.push(prev, next, vertex(point, normal, SHOOT_WOOD, 1.88, 0.8, 0, 1));
      }
    };
    // The older wood shows between annual shoots. Its few retained fascicles
    // spread outward, while this year's terminal and lateral brushes point on.
    fascicles(stem, direction, detail.replaceBough ? 17 : 7, detail.replaceBough ? 0.16 : 0.35, true, 105);
    const brushes = rand(8) < 0.4 ? 3 : 2;
    for (let j = 0; j < brushes; j++) {
      const k = 70 + j * 7;
      const turn = phase + j * 2.39996 + 0.66 * (rand(k) - 0.5);
      const radial = radialAt(side, up, turn);
      const terminal = j === 0;
      const spread = terminal ? 0.19 : 0.56 + 0.75 * rand(k + 1);
      const lift = 0.48 + 0.42 * rand(k + 6) - 0.45 * Math.min(0, direction[1]);
      const axis = normalized(direction.map((v, i) => v + radial[i] * spread + (i === 1 ? lift : 0)));
      const base = stem(terminal ? 0.96 : 0.34 + 0.36 * rand(k + 2));
      const length = L * (terminal ? 1.72 : 0.97) * (0.86 + 0.39 * rand(k + 3));
      const twig = wood(base, axis, length, Math.max(0.001, L * 0.024), radial);
      const stations = Math.max(2, Math.round(((terminal ? 103 : 89 / (brushes - 1)) + 12 * rand(k + 4)) / count));
      fascicles(twig, axis, stations, 0.05 + 0.17 * rand(k + 5), false, 900 + 2400 * j);
      const tip = twig(1), middle = twig(0.54);
      const distal = normalized(tip.map((v, i) => v - middle[i]));
      const budLength = Math.max(0.006, Math.min(0.023, L * (terminal ? 0.19 : 0.12)));
      bud(tip, distal, budLength, 12000 + 47 * j);
    }
    return;
  }

  if (detail.branched) {
    const { perSpray, gather } = detail.branched;
    const fill = (twig: (t: number) => Point, axis: Point, span: number, main: boolean, start: number, twist: number) => {
      const side = normalTo(axis), up = normalized(cross(axis, side));
      const middle = twig(0.54);
      const along = normalized(twig(1).map((v, i) => v - middle[i]));
      let k = start;
      broadleafNodes(L, span, main, detail.paired, Math.min(perSpray ?? 8, 16), () => rand(k++), (t, angle, size) => {
        const around = twist + 1.4 * t + 0.42 * (rand(k + 120) - 0.5);
        const outward = radialAt(side, up, around);
        const dir = normalized(along.map((v, i) => v * Math.cos(angle) + outward[i] * Math.sin(angle)
          - (i === 1 ? 0.12 + 0.18 * rand(k + 121) : 0)));
        blade(twig(t), dir, size, 0.34 * Math.sin(around) + 0.62 * (rand(k + 122) - 0.5));
      }, gather);
    };
    fill(stem, direction, stemLength, true, 600, phase);
    for (let j = 0; j < 2; j++) {
      const turn = phase + j * 2.40 + 0.5 * (rand(760 + j) - 0.5);
      const radial = radialAt(side, up, turn);
      const spread = 0.82 + 0.38 * rand(770 + j);
      const axis = normalized(direction.map((v, i) => v + radial[i] * spread));
      const length = stemLength * (0.44 + 0.16 * rand(780 + j));
      const base = stem(0.20 + 0.29 * j + 0.08 * rand(790 + j));
      const twig = wood(base, axis, length, Math.max(0.0009, L * 0.018), radial);
      fill(twig, axis, length, false, 900 + j * 290, turn);
    }
    return;
  }

  const count = detail.paired ? 2 : 1;
  const stations = 7;
  for (let j = 0; j < stations; j++) {
    const u = (j + 0.6) / stations;
    const foot = stem(0.13 + 0.82 * u);
    const angle = phase + j * (detail.paired ? Math.PI / 2 : 2.39996);
    for (let k = 0; k < count; k++) {
      const a = angle + k * Math.PI;
      const radial = radialAt(side, up, a);
      const lean = 0.38 + 0.30 * u;
      const shoot = normalized(radial.map((v, i) => v + lean * direction[i] - (i === 1 ? 0.32 + detail.hang : 0)));
      const length = L * (0.78 + 0.34 * rand(7 + count * j + k));
      blade(foot, shoot, length, 0.72 * Math.sin(a));
    }
  }
}

/**
 * Oriented 3D botanical graft assembly emitted from Cambium `TreeGrafts`:
 * anchors wood/blades/fascicles to the simulated phyllotactic `(axis, up)` frame,
 * carries per-shoot `ethylene` senescence onto blades, and attaches 3D conifer cones
 * (`kind === 1`) or pendulous catkins / seed racemes (`kind === 2`) via `CONE_ORGAN`.
 */
export function graftShoot(
  b: Builder,
  detail: ShootDetail,
  graft: GraftShootTarget,
  limb: Point,
  variant: number,
  key: number,
): void {
  const rand = (n: number) => hash01(key, n + 311);
  const eth = Math.max(0, Math.min(1, graft.ethylene));
  const scl = Math.max(0.45, Math.min(1.45, graft.scale)) * (1 - 0.28 * eth);
  const L = detail.length * scl * (0.88 + 0.24 * rand(1));
  const direction = normalized(graft.axis);
  const up0 = graft.up;
  const projUp = up0[0] * direction[0] + up0[1] * direction[1] + up0[2] * direction[2];
  const orthUp = [up0[0] - direction[0] * projUp, up0[1] - direction[1] * projUp, up0[2] - direction[2] * projUp];
  const sideRaw = cross(orthUp, direction);
  const side = Math.hypot(...sideRaw) > 1e-4 ? normalized(sideRaw) : normalTo(direction);
  const up = normalized(cross(direction, side));
  const root = graft.root;
  const canopy = graft.canopy;
  const phase = 2 * Math.PI * rand(5);
  const own = rand(6);
  const [P, DAB, NORMAL, OFFSET, TANGENT, LIMB] =
    ["position", "aDab", "aNormal", "aOffset", "aTangent", "aLimb"].map(k => b.slot(k));
  let tile = 0;
  let organ = 0;

  const vertex = (p: Point, n: Point, mat: number, u = 0, v = 0, bow = 0, fresh = 0) => {
    const x = mat === BLADE ? (u + 1) / 2 + (tile % 2) - 1 : u;
    const y = mat === BLADE ? (v + 1) / 2 + Math.floor(tile / 2) - 1 : v;
    b.putAt(P, p[0], p[1], p[2]);
    b.putAt(DAB, x, y, bow, own);
    b.putAt(NORMAL, canopy[0], canopy[1], canopy[2], graft.depth);
    b.putAt(OFFSET, n[0], n[1], n[2], mat);
    b.putAt(TANGENT, root[0], root[1], root[2], fresh);
    b.putAt(LIMB, limb[0], limb[1], limb[2], variant);
    return b.next();
  };

  const ring = (at: Point, r: number, rx: Point, ry: Point, along: number) => {
    const height = detail.needles ? along : 0;
    const start = vertex(offset(at, rx, r), rx, SHOOT_WOOD, 0, height, 0, Number(detail.needles));
    for (let j = 1; j < 3; j++) {
      const angle = (j * 2 * Math.PI) / 3;
      const n = rx.map((v, i) => v * Math.cos(angle) + ry[i] * Math.sin(angle));
      vertex(offset(at, n, r), n, SHOOT_WOOD, detail.needles ? j / 3 : 0, height, 0, Number(detail.needles));
    }
    return start;
  };

  const wood = (p: Point, axis: Point, length: number, r: number, bend: Point) => {
    const x = normalTo(axis), y = normalized(cross(axis, x));
    const middle = offset(offset(p, axis, length * 0.54), bend, length * 0.042);
    const end = offset(offset(p, axis, length), bend, length * 0.16);
    const point = (t: number) => {
      const a = t < 0.54 ? p : middle, bv = t < 0.54 ? middle : end;
      const u = t < 0.54 ? t / 0.54 : (t - 0.54) / 0.46;
      return a.map((v, i) => v + (bv[i] - v) * u);
    };
    let last = ring(p, r, x, y, 0);
    for (const [t, radius] of [[0.54, 0.74], [1, 0.22]]) {
      const next = ring(point(t), r * radius, x, y, t);
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        b.index.push(last + j, next + j, next + k, last + j, next + k, last + k);
      }
      last = next;
    }
    return point;
  };

  const radialAt = (rx: Point, ry: Point, angle: number) =>
    rx.map((v, i) => v * Math.cos(angle) + ry[i] * Math.sin(angle));

  const stemLength = detail.branched?.reach ?? L * (detail.needles ? 1.85 : 3.2);
  const stem = wood(root, direction, stemLength, Math.max(0.0012, L * (detail.needles ? 0.036 : 0.028)), up);

  const addConeOrCatkin = (anchor: Point, axisDir: Point, isCone: boolean) => {
    const cAxis = isCone
      ? normalized([axisDir[0] * 0.45, -0.78 + 0.25 * Math.max(0, axisDir[1]), axisDir[2] * 0.45])
      : [0, -1, 0];
    const rx = normalTo(cAxis), ry = normalized(cross(cAxis, rx));
    const len = Math.max(0.028, Math.min(0.11, L * (isCone ? 0.85 : 1.05)));
    const rad = len * (isCone ? 0.34 : 0.16);
    const mid = offset(anchor, cAxis, len * 0.44);
    const tip = offset(anchor, cAxis, len);
    const sides = 5;
    const baseIdx = vertex(anchor, cAxis.map(v => -v), CONE_ORGAN, 0.2, 0, 0, eth);
    const tipIdx = vertex(tip, cAxis, CONE_ORGAN, 0.9, 1, 0, eth);
    const ringStart = tipIdx + 1;
    for (let j = 0; j < sides; j++) {
      const n = radialAt(rx, ry, (j * 2 * Math.PI) / sides);
      vertex(offset(mid, n, rad), n, CONE_ORGAN, 0.55, 0.5, 0, eth);
    }
    for (let j = 0; j < sides; j++) {
      const prev = ringStart + j;
      const next = ringStart + ((j + 1) % sides);
      b.index.push(baseIdx, prev, next, prev, tipIdx, next);
    }
  };

  const blade = (foot: Point, shoot: Point, length: number, roll: number) => {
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
    const base = offset(foot, shoot, -0.04 * length);
    const end = offset(tip, shoot, 0.04 * length);
    const left = normalized(offset(normal, tilted, -0.32));
    const right = normalized(offset(normal, tilted, 0.32));
    const first = vertex(offset(base, tilted, -w), left, BLADE, -1, -1, 0, eth);
    vertex(offset(base, tilted, w), right, BLADE, 1, -1, 0, eth);
    vertex(folded, normal, BLADE, 0, 0, 0, eth);
    vertex(offset(end, tilted, -w), left, BLADE, -1, 1, 0, eth);
    vertex(offset(end, tilted, w), right, BLADE, 1, 1, 0, eth);
    b.index.push(first, first + 2, first + 1, first, first + 3, first + 2,
      first + 2, first + 3, first + 4, first + 2, first + 4, first + 1);
  };

  if (detail.needles) {
    const count = fascicleSize(detail.needlesPerFascicle);
    const fascicles = (twig: (t: number) => Point, axis: Point, stations: number, start: number, old: boolean, id: number) => {
      const rx = normalTo(axis), ry = normalized(cross(axis, rx));
      const spin = phase + 2 * Math.PI * rand(id);
      for (let j = 0; j < stations; j++) {
        const k = id + 1 + j * 32;
        const u = (j + 0.15 + rand(k) * 0.70) / stations;
        const t = start + (0.96 - start) * (old ? u : u ** 0.78);
        const foot = twig(t);
        const angle = spin + j * 2.39996 + 0.90 * (rand(k + 1) - 0.5);
        const pitch = 0.21 + (1 - u) * (old ? 1.15 : 0.62) + 0.30 * rand(k + 2);
        const size = L * (old ? 0.92 : 1) * (0.76 + 0.34 * rand(k + 3)) * (1 - 0.22 * u ** 3);
        const fresh = Math.max(0.05, ((old ? 0.08 : 0.18) + 0.42 * u + 0.36 * rand(k + 4)) * (1 - 0.45 * eth));
        const splay = 0.24 + 0.52 * rand(k + 5);
        for (let member = 0; member < count; member++) {
          const m = k + 6 + 4 * member;
          const split = (member + 0.35 * rand(m)) / count - 0.5;
          const radial = radialAt(rx, ry, angle + split * splay);
          const normal = normalized(cross(axis, radial));
          const theta = pitch + split * 0.42;
          const shoot = axis.map((v, i) => v * Math.cos(theta) + radial[i] * Math.sin(theta));
          const len = size * (0.85 + 0.21 * rand(m + 1));
          const width = Math.max(0.0007, Math.min(0.0013, L * 0.011)) * (0.9 + 0.22 * rand(m + 2));
          const bow = 0.08 + 0.18 * rand(m + 3);
          const sag = (old ? 0.42 : 0.28) * (1 - 0.5 * u) * Math.min(1.1, len / 0.095);
          const center = (tt: number) => {
            const p = offset(foot, shoot, len * tt);
            for (let i = 0; i < 3; i++) p[i] += len * (radial[i] * bow * tt * (1 - tt) + normal[i] * (split * 0.28) * tt * tt);
            p[1] -= len * sag * tt * tt;
            return p;
          };
          const edge = normalized(radialAt(normal, radial, 0.62 * split));
          const ridge = normalized(cross(edge, shoot));
          const end = center(1), mid = center(0.5);
          const bend = mid.map((v, i) => v - (foot[i] + end[i]) * 0.5);
          const bowRatio = Math.hypot(...bend) / width;
          const lateral = bowRatio > 1e-4 ? normalized(bend) : edge;
          const lo = -1.05, hi = bowRatio + 1.05;
          const first = vertex(offset(foot, lateral, lo * width), ridge, NEEDLE_ARC, lo, 0, bowRatio, fresh);
          vertex(offset(foot, lateral, hi * width), ridge, NEEDLE_ARC, hi, 0, bowRatio, fresh);
          vertex(offset(end, lateral, lo * width), ridge, NEEDLE_ARC, lo, 1, bowRatio, fresh);
          vertex(offset(end, lateral, hi * width), ridge, NEEDLE_ARC, hi, 1, bowRatio, fresh);
          b.index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
        }
      }
    };
    fascicles(stem, direction, 8, 0.32, true, 105);
    const brushes = 2;
    for (let j = 0; j < brushes; j++) {
      const turn = phase + j * 2.39996;
      const radial = radialAt(side, up, turn);
      const axis = normalized(direction.map((v, i) => v + radial[i] * (j === 0 ? 0.22 : 0.64)));
      const twig = wood(stem(j === 0 ? 0.94 : 0.42), axis, L * (j === 0 ? 1.65 : 0.95), Math.max(0.001, L * 0.022), radial);
      fascicles(twig, axis, Math.max(3, Math.round(48 / count)), 0.12, false, 900 + j * 1400);
    }
    if (graft.kind === 1) addConeOrCatkin(stem(0.68), direction, true);
    return;
  }

  const count = detail.paired ? 2 : 1;
  const stations = 6;
  for (let j = 0; j < stations; j++) {
    const u = (j + 0.5) / stations;
    const foot = stem(0.14 + 0.80 * u);
    const angle = phase + j * (detail.paired ? Math.PI / 2 : 2.39996);
    for (let k = 0; k < count; k++) {
      const a = angle + k * Math.PI;
      const radial = radialAt(side, up, a);
      const shoot = normalized(radial.map((v, i) => v + (0.40 + 0.28 * u) * direction[i] - (i === 1 ? 0.28 + detail.hang : 0)));
      blade(foot, shoot, L * (0.78 + 0.30 * rand(11 + count * j + k)), 0.68 * Math.sin(a));
    }
  }
  if (graft.kind === 2) addConeOrCatkin(stem(0.55), direction, false);
}
