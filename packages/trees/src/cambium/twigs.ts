// Procedural 3D Botanical Twig Prototypes (`twigs.ts`) for Cambium.
//
// Builds real 3D woody shootlets + cambered, V-folded 3D leaf blades and 3D needle
// fascicles/combs for each `TwigForm`. Pure typed arrays (no `three` dependency).

import { planShoot } from "./shoot.ts";
import { type TwigForm } from "./dna.ts";
import { type LeafSet, type LeafSprite, type NeedleSpray } from "../scans.ts";
import { Random, hashSeed } from "../random.ts";

export interface TwigPrototype {
  form: TwigForm;
  spriteMapped: boolean;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /**
   * `[isLeaf (0 wood / 1 leaf), translucency, leafVariation, flutterWeight]`. On wood the second is its radius (m), by
   * which the engine draws wood under a pixel across a pixel wide: positive on a tube, and negative on a ribbon, whose
   * `normal` is its axis (its two edges stand the radius to either side of it, across the axis and the up direction).
   * And on wood the fourth, where negative, is minus its shoot's number in (0, 1) (`StemPath.keep`), by which the
   * engine drops a spray's thin twigs whole as they shrink with distance, and one more on a hanging strand, which
   * goes sooner; wood with a fourth of 0 or more always stays.
   */
  aLeafMeta: Float32Array;
  index: Uint16Array;
  vertexCount: number;
  triangleCount: number;
  baseStemRadius: number;
  /** The centre lines of the spray's wood, by which its reduced forms draw it as ribbons. Not cooked. */
  stems?: readonly StemPath[];
}

/** The number of a spray's axis, which is drawn for as long as any of its wood is. */
const STEM_KEPT = 0.02;

/** A shoot's centre line through `pts`, and its radius at each (m). */
export interface StemPath {
  pts: V3[];
  radii: number[];
  /** Its number in (0, 1) for thinning at a distance (`aLeafMeta`); none: always drawn. */
  keep?: number;
  /** A hanging strand, which thins sooner: told as its number and one more. */
  soon?: boolean;
}

export interface TwigBuildOptions {
  leafScaleCm?: number;
  tipRadiusM?: number;
  leafDroop?: number;
  seed?: number;
  leafSet?: LeafSet;
  variantIndex?: number;
  lobeDensity?: number;
  /** A needled conifer's whose sheet is drawn needle by needle (cambium/needleSprays.ts): its twigs are clothed all along. */
  needleSpray?: NeedleSpray;
  /** A broadleaf's side twigs leave its shoot in pairs (maples, ashes: opposite leaves), not one by one. */
  pairedTwigs?: boolean;
}

type V3 = [number, number, number];

function norm(x: number, y: number, z: number): V3 {
  const l = Math.hypot(x, y, z);
  return l > 1e-9 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

class MeshAcc {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  meta: number[] = [];
  idx: number[] = [];
  stems: StemPath[] = [];

  addVertex(p: V3, n: V3, u: number, v: number, isLeaf: number, trans: number, varId: number, flutter: number): number {
    const k = this.pos.length / 3;
    const un = norm(n[0], n[1], n[2]);
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(un[0], un[1], un[2]);
    this.uv.push(u, v);
    this.meta.push(isLeaf, trans, varId, flutter);
    return k;
  }

  addTri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }
}

/** Add a tapered 3D woody shootlet segment from `p0` to `p1` with `sides` sides. */
function addStemSegment(
  acc: MeshAcc,
  p0: V3,
  p1: V3,
  r0: number,
  r1: number,
  sides: number,
  varId: number,
  flutter0: number,
  flutter1: number,
): void {
  acc.stems.push({ pts: [p0, p1], radii: [r0, r1] });
  const dir = norm(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const ref: V3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(...cross(ref, dir));
  const w = cross(dir, u);

  const ring0: number[] = [];
  const ring1: number[] = [];
  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    const n: V3 = [u[0] * cs + w[0] * sn, u[1] * cs + w[1] * sn, u[2] * cs + w[2] * sn];
    ring0.push(
      acc.addVertex([p0[0] + n[0] * r0, p0[1] + n[1] * r0, p0[2] + n[2] * r0], n, s / sides, 0, 0, r0, varId, flutter0),
    );
    ring1.push(
      acc.addVertex([p1[0] + n[0] * r1, p1[1] + n[1] * r1, p1[2] + n[2] * r1], n, s / sides, 1, 0, r1, varId, flutter1),
    );
  }
  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    acc.addTri(ring0[s], ring1[s], ring1[sn]);
    acc.addTri(ring0[s], ring1[sn], ring0[sn]);
  }
}

/**
 * A shoot of wood through `pts`, each with its radius: one tube of `sides`, whose rings are shared by the segments
 * that meet at them, so that a bend in a twig costs a ring and not a tube. `keep` is the shoot's number for thinning at
 * a distance (`aLeafMeta`): `STEM_KEPT` for the axis a spray's other wood leaves, any other in (0, 1] for the rest.
 */
function addStemPath(acc: MeshAcc, pts: V3[], radii: number[], sides: number, varId: number, keep: number, soon = false): void {
  acc.stems.push({ pts, radii, keep, soon });
  const told = -(keep + (soon ? 1 : 0));
  let before: number[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], p = pts[k], r = radii[k];
    const dir = norm(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const u = norm(...cross(Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], dir));
    const w = cross(dir, u);
    const along = k / (pts.length - 1), ring: number[] = [];
    for (let s = 0; s < sides; s++) {
      const turn = (s / sides) * Math.PI * 2, cs = Math.cos(turn), sn = Math.sin(turn);
      const n: V3 = [u[0] * cs + w[0] * sn, u[1] * cs + w[1] * sn, u[2] * cs + w[2] * sn];
      ring.push(acc.addVertex([p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r], n, s / sides, along, 0, r, varId, told));
    }
    for (let s = 0; k && s < sides; s++) {
      const next = (s + 1) % sides;
      acc.addTri(before[s], ring[s], ring[next]);
      acc.addTri(before[s], ring[next], before[next]);
    }
    before = ring;
  }
}

/** The point at `t` of the curve that leaves `a`, passes `through` at its middle and ends at `b`. */
function bowed(a: V3, through: V3, b: V3, t: number): V3 {
  const s = 1 - t;
  return [0, 1, 2].map(j => s * s * a[j] + 2 * s * t * (2 * through[j] - 0.5 * (a[j] + b[j])) + t * t * b[j]) as V3;
}

/**
 * The wood of a broadleaf's leafy shoot: its axis from the foot to its tip by way of `mid`, and a side twig to each of
 * `ends`, where the shoot's leaves stand in rosettes. Real side twigs leave one by one, each from its own node, the
 * axis giving a little to the other side at each (or in pairs from a straight axis, where the leaves are opposite);
 * they leave wide and bend toward the tip, no two alike, and wood runs out to where the last leaves sit. Returns the
 * middle of each twig, for the leaves that sit along it.
 */
function leafyShootWood(
  acc: MeshAcc, rng: Random, mid: V3, tip: V3, ends: readonly { to: V3; from: number; side: number }[], length: number, r: number, paired: boolean,
): V3[] {
  const onAxis = (f: number): V3 => {
    const z = f * length, k = z < mid[2] ? z / mid[2] : (z - mid[2]) / (tip[2] - mid[2]);
    return z < mid[2] ? [mid[0] * k, mid[1] * k, z] : lerpV3(mid, tip, k);
  };
  const order = ends.map((_, i) => i).sort((i, j) => ends[i].from - ends[j].from);
  const axis: V3[] = [[0, 0, 0]], girth = [r], nodeOf: number[] = [];
  for (const i of order) {
    const { from, side } = ends[i], last = axis[axis.length - 1];
    const at = onAxis(from);
    // (A pair shares its node.)
    if (paired && at[2] - last[2] < 0.03 * length && axis.length > 1) {
      nodeOf[i] = axis.length - 1;
      continue;
    }
    if (!paired) at[0] -= side * rng.range(0.003, 0.011);
    at[1] += rng.range(-0.006, 0.006);
    nodeOf[i] = axis.length;
    axis.push(at);
    girth.push(r * (1 - 0.62 * from));
  }
  // (The leading shoot beyond the last twig is not a ruler either.)
  const last = axis[axis.length - 1], tail = lerpV3(last, tip, rng.range(0.4, 0.6));
  axis.push([tail[0] + rng.range(-0.02, 0.02), tail[1] + rng.range(-0.005, 0.02), tail[2]], tip);
  girth.push(0.5 * (girth[girth.length - 1] + 0.3 * r), 0.3 * r);
  addStemPath(acc, axis, girth, 3, 0.15, STEM_KEPT);

  const middles: V3[] = [];
  for (const [i, { to, side }] of ends.entries()) {
    const a = axis[nodeOf[i]], reach = Math.hypot(to[0] - a[0], to[1] - a[1], to[2] - a[2]);
    const dir = norm(to[0] - a[0], to[1] - a[1], to[2] - a[2]);
    // Out from the axis, square to the twig's own line: the way it bows.
    const out = norm(side - dir[0] * side * dir[0], -dir[1] * side * dir[0], -dir[2] * side * dir[0]);
    const bow = reach * rng.range(0.06, 0.13), rise = reach * rng.range(-0.03, 0.06);
    const through: V3 = [0.5 * (a[0] + to[0]) + out[0] * bow, 0.5 * (a[1] + to[1]) + out[1] * bow + rise, 0.5 * (a[2] + to[2]) + out[2] * bow];
    const kink = reach * rng.range(0.008, 0.02) * (rng.next() < 0.5 ? -1 : 1);
    const pts: V3[] = [a, bowed(a, through, to, 0.3), bowed(a, through, to, 0.66), to];
    pts[1] = [pts[1][0] + out[0] * kink, pts[1][1] + rng.range(-0.01, 0.01), pts[1][2] + out[2] * kink];
    pts[2] = [pts[2][0] - out[0] * kink, pts[2][1] + rng.range(-0.01, 0.01), pts[2][2] - out[2] * kink];
    const foot = 0.6 * girth[nodeOf[i]];
    addStemPath(acc, pts, [foot, 0.75 * foot, 0.52 * foot, 0.34 * foot], 3, 0.15, rng.range(0.05, 0.99));
    middles.push(bowed(a, through, to, 0.5));
  }
  return middles;
}

/**
 * The wood of a hanging strand through `pts`, to its last leaf: a curve, with a point more in each long span, thinning
 * from `r` to a quarter of it. Returns the curve, for the leaves that hang from it.
 */
function strandWood(acc: MeshAcc, rng: Random, pts: V3[], r: number, varId: number, keep: number): V3[] {
  const path: V3[] = [pts[0]];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], span = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (span > 0.2) path.push([0.5 * (a[0] + b[0]) + rng.range(-0.03, 0.03) * span, 0.5 * (a[1] + b[1]) + rng.range(0.01, 0.05) * span, 0.5 * (a[2] + b[2])]);
    path.push(b);
  }
  addStemPath(acc, path, path.map((_, k) => r * (1 - 0.74 * k / (path.length - 1))), 3, varId, keep, true);
  return path;
}

/** The point of `path`, which runs along +Z, at `z`. */
function atZ(path: V3[], z: number): V3 {
  let k = 1;
  while (k < path.length - 1 && path[k][2] < z) k++;
  return lerpV3(path[k - 1], path[k], clamp((z - path[k - 1][2]) / (path[k][2] - path[k - 1][2]), 0, 1));
}

interface BladeStyle {
  length: number;
  width: number;
  arch: number;
  foldV: number;
  lobed?: boolean;
  palmate?: boolean;
}

/**
 * Add a 3D cambered, V-folded leaf blade rooted at `origin` pointing along `dir` with dorsal `up`.
 * Each blade has 3 stations along length x 3 across (left edge, midrib, right edge) -> 8 crisp 3D triangles.
 */
function addLeafBlade(
  acc: MeshAcc,
  origin: V3,
  dirIn: V3,
  upIn: V3,
  style: BladeStyle,
  varId: number,
  flutterBase: number,
): void {
  const dir = norm(dirIn[0], dirIn[1], dirIn[2]);
  const sideRaw = cross(dir, upIn);
  const side = Math.hypot(sideRaw[0], sideRaw[1], sideRaw[2]) > 1e-6 ? norm(...sideRaw) : norm(...cross(dir, [0, 1, 0]));
  const up = norm(...cross(side, dir));

  const L = style.length;
  const W = style.width * 0.5;
  const rows = style.lobed ? 7 : style.palmate ? 4 : 3;
  const cols = 3; // left (-1), midrib (0), right (+1)

  const verts: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const t = r / (rows - 1); // 0 petiole base -> 1 apex
    // Width profile along leaf
    let wShape: number;
    if (style.palmate) {
      wShape = t < 0.12 ? t * 3.5 : Math.sin(Math.PI * Math.pow(t, 0.72)) * (t > 0.35 && t < 0.75 ? 1.15 : 0.92);
    } else if (style.lobed) {
      const base = Math.sin(Math.PI * Math.pow(t, 0.85));
      const lobeWave = 0.70 + 0.42 * Math.abs(Math.sin(t * Math.PI * 3.5));
      wShape = t === 0 ? 0.08 : t === 1 ? 0.04 : base * lobeWave;
    } else {
      wShape = t === 0 ? 0.08 : t === 1 ? 0.02 : Math.sin(Math.PI * Math.pow(t, 0.78));
    }

    const droopY = style.arch * L * (t * 0.35 - t * t * 1.15);
    const rowIds: number[] = [];
    for (let c = 0; c < cols; c++) {
      const s = c - 1; // -1, 0, +1
      const lateral = s * W * wShape;
      const vLift = Math.abs(s) * style.foldV * W * wShape;
      const px = origin[0] + dir[0] * (t * L) + side[0] * lateral + up[0] * (droopY + vLift);
      const py = origin[1] + dir[1] * (t * L) + side[1] * lateral + up[1] * (droopY + vLift);
      const pz = origin[2] + dir[2] * (t * L) + side[2] * lateral + up[2] * (droopY + vLift);

      // Tilted 3D leaf normal reflecting midrib V-fold & camber
      const tiltSide = -s * style.foldV * 0.55;
      const tiltFwd = -style.arch * (0.35 - 2.3 * t) * 0.5;
      const n = norm(
        up[0] + side[0] * tiltSide + dir[0] * tiltFwd,
        up[1] + side[1] * tiltSide + dir[1] * tiltFwd,
        up[2] + side[2] * tiltSide + dir[2] * tiltFwd,
      );
      const trans = 0.45 + 0.4 * t + 0.1 * Math.abs(s);
      const flutter = flutterBase * (0.2 + 0.8 * t);
      rowIds.push(acc.addVertex([px, py, pz], n, 0.5 + 0.5 * s, t, 1, trans, varId, flutter));
    }
    verts.push(rowIds);
  }

  for (let r = 0; r < rows - 1; r++) {
    // Left half
    acc.addTri(verts[r][0], verts[r + 1][0], verts[r + 1][1]);
    acc.addTri(verts[r][0], verts[r + 1][1], verts[r][1]);
    // Right half
    acc.addTri(verts[r][1], verts[r + 1][1], verts[r + 1][2]);
    acc.addTri(verts[r][1], verts[r + 1][2], verts[r][2]);
  }
}

/** Add a 3D V-section needle (two angled faces so it catches light from every view, 4 triangles). */
function addNeedle3D(
  acc: MeshAcc,
  origin: V3,
  dirIn: V3,
  upIn: V3,
  length: number,
  halfWidth: number,
  varId: number,
  flutter: number,
): void {
  const dir = norm(dirIn[0], dirIn[1], dirIn[2]);
  const sideRaw = cross(dir, upIn);
  const side = Math.hypot(sideRaw[0], sideRaw[1], sideRaw[2]) > 1e-6 ? norm(...sideRaw) : norm(...cross(dir, [0, 1, 0]));
  const up = norm(...cross(side, dir));

  const mid: V3 = [
    origin[0] + dir[0] * length * 0.52 + up[0] * length * 0.04,
    origin[1] + dir[1] * length * 0.52 + up[1] * length * 0.04,
    origin[2] + dir[2] * length * 0.52 + up[2] * length * 0.04,
  ];
  const tip: V3 = [
    origin[0] + dir[0] * length,
    origin[1] + dir[1] * length,
    origin[2] + dir[2] * length,
  ];
  const ridge = halfWidth * 0.7;

  const bL = acc.addVertex(
    [origin[0] - side[0] * halfWidth, origin[1] - side[1] * halfWidth, origin[2] - side[2] * halfWidth],
    norm(up[0] - side[0] * 0.5, up[1] - side[1] * 0.5, up[2] - side[2] * 0.5),
    0,
    0,
    1,
    0.55,
    varId,
    flutter * 0.2,
  );
  const bR = acc.addVertex(
    [origin[0] + side[0] * halfWidth, origin[1] + side[1] * halfWidth, origin[2] + side[2] * halfWidth],
    norm(up[0] + side[0] * 0.5, up[1] + side[1] * 0.5, up[2] + side[2] * 0.5),
    1,
    0,
    1,
    0.55,
    varId,
    flutter * 0.2,
  );
  const mL = acc.addVertex(
    [mid[0] - side[0] * halfWidth * 0.85, mid[1] - side[1] * halfWidth * 0.85, mid[2] - side[2] * halfWidth * 0.85],
    norm(up[0] - side[0] * 0.5, up[1] - side[1] * 0.5, up[2] - side[2] * 0.5),
    0,
    0.5,
    1,
    0.72,
    varId,
    flutter * 0.6,
  );
  const mC = acc.addVertex(
    [mid[0] + up[0] * ridge, mid[1] + up[1] * ridge, mid[2] + up[2] * ridge],
    up,
    0.5,
    0.5,
    1,
    0.72,
    varId,
    flutter * 0.6,
  );
  const mR = acc.addVertex(
    [mid[0] + side[0] * halfWidth * 0.85, mid[1] + side[1] * halfWidth * 0.85, mid[2] + side[2] * halfWidth * 0.85],
    norm(up[0] + side[0] * 0.5, up[1] + side[1] * 0.5, up[2] + side[2] * 0.5),
    1,
    0.5,
    1,
    0.72,
    varId,
    flutter * 0.6,
  );
  const tp = acc.addVertex(tip, up, 0.5, 1, 1, 0.9, varId, flutter);

  acc.addTri(bL, mL, mC);
  acc.addTri(bL, mC, bR);
  acc.addTri(bR, mC, mR);
  acc.addTri(mL, tp, mC);
  acc.addTri(mC, tp, mR);
}

/**
 * Add a 2-triangle (4-vertex) V-cambered sprite quad mapped cleanly onto an exact `LeafSprite` sub-rect
 * for near-mid and mid-distance 3D twig LODs (`lod = 1 | 2`), preserving exact UVs & orientation.
 */
function addScannedLeafQuadSimple(
  acc: MeshAcc,
  origin: V3,
  dir: V3,
  upHint: V3,
  sprite: LeafSprite,
  sheetW: number,
  sheetH: number,
  lengthM: number,
  arch: number,
  foldV: number,
  flip: boolean,
  varId: number,
  flutter: number,
  translucency = 0.72,
  narrow = 1,
): void {
  const f = norm(dir[0], dir[1], dir[2]);
  const sd = cross(f, upHint);
  const sl3 = Math.hypot(sd[0], sd[1], sd[2]);
  const side: V3 = sl3 > 1e-5 ? [sd[0] / sl3, sd[1] / sl3, sd[2] / sl3] : norm(...cross(f, [1, 0, 0]));
  const up = norm(...cross(side, f));

  const ax = sprite.tip[0] - sprite.base[0];
  const ay = sprite.tip[1] - sprite.base[1];
  const sl = Math.hypot(ax, ay) || 1;
  const ux = ax / sl;
  const uy = ay / sl;
  const rx = -uy;
  const ry = ux;
  const flipSign = flip ? -1 : 1;

  const verts: number[] = [];
  for (const vBox of [0, 1]) {
    const py = vBox * sprite.h;
    const pyClamped = 0.35 + vBox * Math.max(0.5, sprite.h - 0.7);
    const vv = (sprite.y + pyClamped) / sheetH;
    for (const uBox of [0, 1]) {
      const px = uBox * sprite.w;
      const pxClamped = 0.35 + uBox * Math.max(0.5, sprite.w - 0.7);
      const uu = (sprite.x + pxClamped) / sheetW;

      const dx = px - sprite.base[0];
      const dy = py - sprite.base[1];
      const alongN = (dx * ux + dy * uy) / sl;
      const acrossN = ((dx * rx + dy * ry) / sl) * flipSign;
      const tC = clamp(alongN, 0, 1.15);

      const dispAlong = alongN * lengthM;
      const dispSide = acrossN * lengthM * narrow;
      const dispUp = (-arch * tC * tC + foldV * Math.abs(acrossN) * narrow) * lengthM;

      const p: V3 = [
        origin[0] + f[0] * dispAlong + side[0] * dispSide + up[0] * dispUp,
        origin[1] + f[1] * dispAlong + side[1] * dispSide + up[1] * dispUp,
        origin[2] + f[2] * dispAlong + side[2] * dispSide + up[2] * dispUp,
      ];
      const tiltAlong = -arch * 1.4 * tC;
      const tiltSide = (acrossN >= 0 ? -1 : 1) * foldV * 0.65;
      const n = norm(
        up[0] + f[0] * tiltAlong + side[0] * tiltSide,
        up[1] + f[1] * tiltAlong + side[1] * tiltSide,
        up[2] + f[2] * tiltAlong + side[2] * tiltSide,
      );
      const fl = clamp(flutter * (0.25 + 0.75 * tC), 0, 1);
      verts.push(acc.addVertex(p, n, uu, vv, 1, translucency * (0.65 + 0.35 * tC), varId, fl));
    }
  }
  acc.addTri(verts[0], verts[1], verts[3]);
  acc.addTri(verts[0], verts[3], verts[2]);
}

/** Add a simple 2-triangle procedural leaf blade for `!leafSet` LOD 1/2 prototypes. */
function addSimpleProceduralBlade(
  acc: MeshAcc,
  origin: V3,
  dirIn: V3,
  upIn: V3,
  lengthM: number,
  widthM: number,
  arch: number,
  varId: number,
  flutter: number,
): void {
  const f = norm(dirIn[0], dirIn[1], dirIn[2]);
  const sd = cross(f, upIn);
  const side: V3 = Math.hypot(sd[0], sd[1], sd[2]) > 1e-6 ? norm(...sd) : norm(...cross(f, [0, 1, 0]));
  const up = norm(...cross(side, f));
  const hw = widthM * 0.5;
  const midOff = lengthM * 0.52;
  const droopMid = -arch * 0.25 * lengthM;
  const droopTip = -arch * 0.75 * lengthM;
  const b = acc.addVertex(origin, up, 0.5, 0, 1, 0.72, varId, flutter * 0.2);
  const l = acc.addVertex(
    [origin[0] + f[0] * midOff - side[0] * hw + up[0] * droopMid, origin[1] + f[1] * midOff - side[1] * hw + up[1] * droopMid, origin[2] + f[2] * midOff - side[2] * hw + up[2] * droopMid],
    norm(up[0] - side[0] * 0.3, up[1] - side[1] * 0.3, up[2] - side[2] * 0.3),
    0,
    0.5,
    1,
    0.76,
    varId,
    flutter * 0.65,
  );
  const r = acc.addVertex(
    [origin[0] + f[0] * midOff + side[0] * hw + up[0] * droopMid, origin[1] + f[1] * midOff + side[1] * hw + up[1] * droopMid, origin[2] + f[2] * midOff + side[2] * hw + up[2] * droopMid],
    norm(up[0] + side[0] * 0.3, up[1] + side[1] * 0.3, up[2] + side[2] * 0.3),
    1,
    0.5,
    1,
    0.76,
    varId,
    flutter * 0.65,
  );
  const t = acc.addVertex(
    [origin[0] + f[0] * lengthM + up[0] * droopTip, origin[1] + f[1] * lengthM + up[1] * droopTip, origin[2] + f[2] * lengthM + up[2] * droopTip],
    up,
    0.5,
    1,
    1,
    0.85,
    varId,
    flutter,
  );
  // (The tip third: the engine lights a plain leaf at the middle between the first and the third of its six corners.)
  acc.addTri(b, r, t);
  acc.addTri(b, t, l);
}

/**
 * Add a 3x3 cambered, V-folded 3D sprite blade mapped cleanly onto an exact `LeafSprite` sub-rect
 * in a `LeafSet` atlas (`u, v` clamped strictly inside the sprite bounds `[s.x, s.x+s.w] x [s.y, s.y+s.h]`).
 */
function addScannedLeafQuad3D(
  acc: MeshAcc,
  origin: V3,
  dir: V3,
  upHint: V3,
  sprite: LeafSprite,
  sheetW: number,
  sheetH: number,
  lengthM: number,
  arch: number,
  foldV: number,
  flip: boolean,
  varId: number,
  flutter: number,
  translucency = 0.72,
): void {
  const f = norm(dir[0], dir[1], dir[2]);
  const sd = cross(f, upHint);
  const sl3 = Math.hypot(sd[0], sd[1], sd[2]);
  const side: V3 = sl3 > 1e-5 ? [sd[0] / sl3, sd[1] / sl3, sd[2] / sl3] : norm(...cross(f, [1, 0, 0]));
  const up = norm(...cross(side, f));

  const ax = sprite.tip[0] - sprite.base[0];
  const ay = sprite.tip[1] - sprite.base[1];
  const sl = Math.hypot(ax, ay) || 1;
  const ux = ax / sl;
  const uy = ay / sl;
  const rx = -uy;
  const ry = ux;
  const flipSign = flip ? -1 : 1;

  const verts: number[] = [];
  for (let iv = 0; iv <= 2; iv++) {
    const vBox = iv * 0.5;
    const py = vBox * sprite.h;
    const pyClamped = 0.35 + vBox * Math.max(0.5, sprite.h - 0.7);
    const vv = (sprite.y + pyClamped) / sheetH;
    for (let iu = 0; iu <= 2; iu++) {
      const uBox = iu * 0.5;
      const px = uBox * sprite.w;
      const pxClamped = 0.35 + uBox * Math.max(0.5, sprite.w - 0.7);
      const uu = (sprite.x + pxClamped) / sheetW;

      const dx = px - sprite.base[0];
      const dy = py - sprite.base[1];
      const alongN = (dx * ux + dy * uy) / sl;
      const acrossN = ((dx * rx + dy * ry) / sl) * flipSign;
      const tC = clamp(alongN, 0, 1.15);

      const dispAlong = alongN * lengthM;
      const dispSide = acrossN * lengthM;
      const dispUp = (-arch * tC * tC + foldV * Math.abs(acrossN)) * lengthM;

      const p: V3 = [
        origin[0] + f[0] * dispAlong + side[0] * dispSide + up[0] * dispUp,
        origin[1] + f[1] * dispAlong + side[1] * dispSide + up[1] * dispUp,
        origin[2] + f[2] * dispAlong + side[2] * dispSide + up[2] * dispUp,
      ];
      const tiltAlong = -arch * 1.4 * tC;
      const tiltSide = (acrossN >= 0 ? -1 : 1) * foldV * 0.85;
      const n = norm(
        up[0] + f[0] * tiltAlong + side[0] * tiltSide,
        up[1] + f[1] * tiltAlong + side[1] * tiltSide,
        up[2] + f[2] * tiltAlong + side[2] * tiltSide,
      );
      const fl = clamp(flutter * (0.25 + 0.75 * tC), 0, 1);
      verts.push(acc.addVertex(p, n, uu, vv, 1, translucency * (0.65 + 0.35 * tC), varId, fl));
    }
  }

  for (let iv = 0; iv < 2; iv++) {
    for (let iu = 0; iu < 2; iu++) {
      const i00 = verts[iv * 3 + iu];
      const i10 = verts[iv * 3 + iu + 1];
      const i01 = verts[(iv + 1) * 3 + iu];
      const i11 = verts[(iv + 1) * 3 + iu + 1];
      acc.addTri(i00, i10, i11);
      acc.addTri(i00, i11, i01);
    }
  }
}

/** Rotate `v` around unit `axis` by `angle` radians (Rodrigues). */
function rotateAroundAxis(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const cr = cross(axis, v);
  return norm(
    v[0] * c + cr[0] * s + axis[0] * dot * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * dot * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * dot * (1 - c),
  );
}

// Represent the same tapered internodes by ribbons in the middle tier.
// Each pair straddles the centreline, so a leaf can still root on the wood.
function stemRibbon(acc: MeshAcc, a: V3, b: V3, base: number, tip: number): void {
  const axis = norm(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
  const side = norm(...cross(axis, [0, 1, 0]));
  const start = acc.pos.length / 3;
  for (const end of [0, 1]) {
    const p = end ? b : a, r = end ? tip : base;
    for (const sign of [-1, 1]) {
      const q: V3 = [p[0]+sign*r*side[0], p[1]+sign*r*side[1], p[2]+sign*r*side[2]];
      acc.addVertex(q, axis, (sign+1)/2, end, 0, -r, 0.2, 0.05 + 0.45*p[2]);
    }
  }
  acc.addTri(start, start+1, start+3);
  acc.addTri(start, start+3, start+2);
}

/** A shoot's centre line as a ribbon through a few of its points: the first, the last, and as many between as `keep` has. */
function stemRibbonPath(acc: MeshAcc, stem: StemPath, keep: number): void {
  const n = stem.pts.length, count = Math.min(n, Math.max(2, keep));
  let before: [number, number] | undefined;
  for (let c = 0; c < count; c++) {
    const k = Math.round((c * (n - 1)) / (count - 1)), kBefore = Math.round((Math.max(0, c - 1) * (n - 1)) / (count - 1)), kAfter = Math.round((Math.min(count - 1, c + 1) * (n - 1)) / (count - 1));
    const p = stem.pts[k], a = stem.pts[kBefore], b = stem.pts[kAfter], r = stem.radii[k];
    const axis = norm(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const side = norm(...cross(axis, [0, 1, 0]));
    const pair = [-1, 1].map(sign => acc.addVertex([p[0] + sign * r * side[0], p[1] + sign * r * side[1], p[2] + sign * r * side[2]], axis, (sign + 1) / 2, c / (count - 1), 0, -r, 0.2, stem.keep ? -(stem.keep + (stem.soon ? 1 : 0)) : 0.2)) as [number, number];
    if (before) {
      acc.addTri(before[0], before[1], pair[1]);
      acc.addTri(before[0], pair[1], pair[0]);
    }
    before = pair;
  }
}

// Camber moves the surface under the scanned petiole, especially on
// coarse meshes. Evaluate the containing UV triangle at the base pixel
// and translate that blade so the petiole lands exactly on the bud.
function pinPetiole(acc: MeshAcc, start: number, sprite: LeafSprite, origin: V3, cells: 1 | 2): void {
  const u = cells * clamp((sprite.base[0]-0.35) / (sprite.w-0.7), 0, 1);
  const v = cells * clamp((sprite.base[1]-0.35) / (sprite.h-0.7), 0, 1);
  const i = Math.min(cells-1, Math.floor(u)), j = Math.min(cells-1, Math.floor(v));
  const x = u-i, y = v-j;
  const a = start + j*(cells+1) + i, b = a + (x > y ? 1 : cells+1), c = a+cells+2;
  // Suppress wind displacement on the row supporting the petiole.
  const row = Math.round(v);
  for (let p = 0; p <= cells; p++) acc.meta[(start + row*(cells+1) + p)*4+3] = 0;
  for (let k = 0; k < 3; k++) {
    const anchor = (1-Math.max(x,y))*acc.pos[3*a+k] + Math.abs(x-y)*acc.pos[3*b+k] + Math.min(x,y)*acc.pos[3*c+k];
    for (let p = 3*start+k; p < acc.pos.length; p += 3) acc.pos[p] += origin[k] - anchor;
  }
}

/**
 * One brush at the end of each of a shoot's twigs (cambium/needleStars.ts): crossed pictures of it from the side and one
 * end-on, so it is a ball of needles from wherever it is seen. Further off fewer pictures, each a little larger.
 */
function needleBrushes(acc: MeshAcc, brushes: {at: V3; axis: V3}[], sheet: LeafSet, lod: 0 | 1 | 2, variant: number, rng: Random): void {
  const needle = sheet.lengthCm / 100;
  const quad = (sprite: LeafSprite, at: V3, axis: V3, up: V3, size: number) => {
    const start = acc.pos.length / 3;
    addScannedLeafQuadSimple(acc, at, axis, up, sprite, sheet.size[0], sheet.size[1], size, 0, 0, rng.next() < 0.5, rng.next(), 0.35 + 0.5 * at[2], 0.45);
    pinPetiole(acc, start, sprite, at, 1);
  };
  brushes.slice(0, [6, 4, 3][lod]).forEach(({ at, axis }, i) => {
    const size = needle * [1, 1.15, 1.45][lod] * rng.range(0.86, 1.08);
    const up = rotateAroundAxis([0, 1, 0], axis, rng.range(-0.8, 0.8));
    const across = norm(...cross(axis, up));
    const one = (i + variant) % 2;
    if (lod < 2 || i % 2 === 0) quad(sheet.sprites[one], at, axis, up, size);
    if (lod === 0) quad(sheet.sprites[1 - one], at, axis, across, size);
    if (lod < 2 || i % 2 === 1) quad(sheet.sprites[2 + one], at, norm(...cross(across, axis)), axis, size);
  });
}

/** How long a needled conifer's shoot picture is laid on a twig of size 1 (m). */
export function combSpan(sheet: LeafSet, sprite: LeafSprite): number {
  return 0.94 * clamp((sheet.lengthCm * sprite.size / 100) * 1.42, 0.24, 0.42);
}

const scaled = (p: V3, k: number): V3 => [k * p[0], k * p[1], k * p[2]];

/** One spray of a clothed twig: where its foot stands, which way its leading shoot grows, how it is turned about that, and how large it is. */
interface Frond { at: V3; axis: V3; roll: number; size: number }
/** How many sprays a clothed twig has: twice that near to, where each has a slimmer one across it. */
const FRONDS = 32;
/** How much longer its wood is laid out than a twig's whose leaves stand at its buds alone, to reach as far with its last sprays set back on it. */
const CLOTHED_REACH = 1.25;
/** Its sprays beside those of such a twig: those along its wood, those between, and near to those across. */
const ALONG = 0.95, BETWEEN = 0.84, ACROSS = 0.88;

/**
 * A needled conifer's twig as it stands for the five to ten years its needles last: all its wood runs up the middle of one
 * spray after another, whose leading shoots are that wood with its needles on, the last on each reaching beyond its end.
 * What sprays are left stand out between, to either hand in turn, as side shoots do. (With a few broad ones at its buds
 * alone, as others' leaves are, it was a leaf on a bare stalk.)
 */
function clothedFronds(stems: readonly { a: V3; b: V3 }[], span: number, narrow: number, rng: Random, droop: number): Frond[] {
  const fronds: Frond[] = [], lift = 0.16 - 0.53 * droop, longer = Math.pow(0.6 / narrow, 0.3), own = ALONG * longer * span;
  // (Slim ones are longer, and flat and on edge by turns: from wherever a twig is seen, half of them show their face.)
  const add = (at: V3, axis: V3, size: number) => {
    const i = fronds.length;
    fronds.push({ at, axis, roll: (i % 4 < 2 ? -1 : 1) * (i % 2 ? rng.range(1, 1.4) : rng.range(0.1, 0.7)), size: longer * size });
  };
  const wood = stems.map(({ a, b }) => {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return { a, b, long: Math.hypot(...d), axis: norm(...d), goesOn: stems.some((s) => s.a.every((x, k) => x === b[k])) };
  });
  for (const { a, b, long, axis, goesOn } of wood) {
    // (The foot of the last: with its end where the wood's is, or half of it beyond.)
    const last = Math.max(0, long - (goesOn ? 0.95 : 0.55) * own), n = last < 0.15 * own ? 1 : 1 + Math.ceil(last / own);
    for (let i = 0; i < n; i++) add(n > 1 ? lerpV3(a, b, (last * i) / (n - 1) / long) : a, axis, ALONG * rng.range(0.95, 1.08));
  }
  const step = wood.reduce((sum, { long }) => sum + long, 0) / (FRONDS - fronds.length);
  let next = 0.6 * step, hand = rng.next() < 0.5 ? 1 : -1;
  for (const { a, b, long, axis: [x, y, z] } of wood) {
    for (; next < long && fronds.length < FRONDS; next += step) {
      hand = -hand;
      const turn = hand * rng.range(0.5, 0.8), c = Math.cos(turn), s = Math.sin(turn);
      add(lerpV3(a, b, next / long), norm(x * c + z * s, 0.6 * y + lift + rng.range(-0.2, 0.2), z * c - x * s), BETWEEN * rng.range(0.85, 1.1));
    }
    next -= long;
  }
  return fronds;
}

function branchedShoot(
  form: "pine-tuft" | "conifer-comb" | "shrub-sprig", lod: 0 | 1 | 2, options: TwigBuildOptions, near?: TwigPrototype,
): TwigPrototype {
  const pine = form === "pine-tuft";
  const comb = form === "conifer-comb";
  const v = options.variantIndex ?? 0, seed = (options.seed ?? 713) + 197*v;
  const droop = options.leafDroop ?? 0.2;
  const shoot = planShoot(form, seed, droop, lod === 1 && !pine ? 0 : lod, options.lobeDensity ?? 0);
  const rng = new Random(hashSeed(seed) ^ 0xa8701c2);
  const acc = new MeshAcc();
  const baseStemRadius = options.tipRadiusM ?? 0.004;
  const r = baseStemRadius * (comb || pine ? 1 : 0.68);
  const sheet = options.leafSet?.sprites.length ? options.leafSet : undefined;
  // (Not from far off: no wood is drawn there, and four large sprays hide where it would be.)
  const clothed = Boolean(sheet && comb && options.needleSpray && lod < 2);
  const stems = clothed ? shoot.stems.map((s) => ({ ...s, a: scaled(s.a, CLOTHED_REACH), b: scaled(s.b, CLOTHED_REACH) })) : shoot.stems;
  // (A clothed twig's is in its sprays' pictures, but near to; and there it runs up the middle of them, so flat will do.)
  if (!clothed || lod === 0) for (const {a, b, r0, r1} of stems) {
    if (lod === 0 && !clothed) addStemSegment(acc, a, b, r*r0, r*r1, 3, 0.2, 0.05+0.45*a[2], 0.05+0.45*b[2]);
    else stemRibbon(acc, a, b, r*r0, r*r1);
  }

  if (sheet?.stars) {
    needleBrushes(acc, shoot.brushes, sheet, lod, v, rng);
    return {
      form, spriteMapped: true, position: new Float32Array(acc.pos), normal: new Float32Array(acc.nrm),
      uv: new Float32Array(acc.uv), aLeafMeta: new Float32Array(acc.meta), index: new Uint16Array(acc.idx),
      vertexCount: acc.pos.length/3, triangleCount: acc.idx.length/3, baseStemRadius,
    };
  }

  const blades: {start: number; origin: V3}[] = [];
  const length = clamp((options.leafScaleCm ?? 9) * 0.024, 0.08, 0.42);
  if (sheet && clothed) {
    const narrow = options.needleSpray!.narrow ?? 1;
    const fronds = clothedFronds(stems, combSpan(sheet, sheet.sprites[0]), narrow, rng, droop);
    const lay = ({ at, axis, roll, size }: Frond, i: number) => {
      const start = acc.pos.length / 3, sprite = sheet.sprites[(i + 3 * v) % sheet.sprites.length];
      // (Less light through each than through a lone leaf: they stand close.)
      addScannedLeafQuadSimple(acc, at, axis, rotateAroundAxis([0, 1, 0], axis, roll), sprite, sheet.size[0], sheet.size[1], combSpan(sheet, sprite) * size,
        0.06, 0.1, (i + v) % 2 === 1, rng.next(), 0.35 + 0.5 * at[2], 0.36, narrow);
      pinPetiole(acc, start, sprite, at, 1);
    };
    fronds.forEach(lay);
    // (Near to, needles stand all round a shoot.)
    if (lod === 0) fronds.forEach((f, i) => lay({ ...f, roll: f.roll + 1.4, size: ACROSS * f.size }, i + 1));
  } else if (!sheet && comb && lod === 0) {
    // Untextured combs grow opposite pairs along every woody axis.
    const n = Math.max(0.075, length * 1.35);
    for (const {a, b, r0} of shoot.stems) {
      const axis = norm(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
      const side = norm(...cross(axis, [0, 1, 0]));
      const pairs = Math.max(2, Math.round(4*r0 + 1));
      for (let i = 0; i < pairs; i++) {
        const p = lerpV3(a, b, (i+0.65)/pairs);
        for (const sign of [-1, 1]) {
          const d = norm(0.58*axis[0]+0.82*sign*side[0], 0.58*axis[1]+rng.range(-0.07,0.22), 0.58*axis[2]+0.82*sign*side[2]);
          addNeedle3D(acc, p, d, [0,1,0], n*rng.range(0.78,1.02), 0.18*n, rng.next(), 0.35);
        }
      }
    }
  } else {
    for (const [i, bud] of shoot.buds.entries()) {
      const {origin, axis, size} = bud;
      const up = rotateAroundAxis([0, 1, 0], axis, bud.roll);
      const start = acc.pos.length / 3;
      const flutter = 0.35 + 0.50 * origin[2];
      if (lod !== 0 && !pine) blades.push({start, origin});
      if (sheet) {
        const sprite = sheet.sprites[(i + 3*v) % sheet.sprites.length];
        const metres = sheet.lengthCm * sprite.size / 100;
        // Whole shoot photographs already contain overlapping needles.
        // Limit the reach at each tier instead of restoring raw quad area.
        const span = pine ? clamp(metres*1.15, 0.28, 0.39) * [1, 1.54, 2.16][lod] : lod < 2
          ? (comb ? combSpan(sheet, sprite) : clamp(metres*1.24, 0.12, 0.42))
          : clamp(metres*1.46*1.72, 0.22, 0.72);
        const folded = lod === 0 && bud.folded;
        const blade = folded ? addScannedLeafQuad3D : addScannedLeafQuadSimple;
        blade(acc, origin, axis, up, sprite, sheet.size[0], sheet.size[1], span * size,
          pine ? 0.08 : comb ? 0.14 : 0.2 + 0.24*droop, folded ? 0.2 : 0.10, (i+v)%2 === 1, rng.next(), flutter, pine ? 0.52 : comb ? 0.46 : 0.68);
        pinPetiole(acc, start, sprite, origin, folded ? 2 : 1);
      } else if (lod === 0) {
        const span = 0.13 * size;
        addLeafBlade(acc, origin, axis, up, {length:span, width:0.58*span, arch:0.22+0.22*droop, foldV:0.26}, rng.next(), flutter);
      } else {
        const span = (lod === 1 ? clamp(length*1.8, 0.15, 0.54) : clamp(length*2.37, 0.22, 0.68)) * size;
        addSimpleProceduralBlade(acc, origin, axis, up, span, 0.78*span, 0.2, rng.next(), flutter);
      }
    }
  }
  if (!pine && near && lod) preserveBladeArea(acc, blades, near, lod);
  return {
    form, spriteMapped: !!sheet, position: new Float32Array(acc.pos), normal: new Float32Array(acc.nrm),
    uv: new Float32Array(acc.uv), aLeafMeta: new Float32Array(acc.meta), index: new Uint16Array(acc.idx),
    vertexCount: acc.pos.length/3, triangleCount: acc.idx.length/3, baseStemRadius,
  };
}

/**
 * Build an indexed 3D twig prototype mesh in local twig space:
 * root attaches at `(0, 0, 0)` pointing along `+Z`, with dorsal sky side along `+Y`.
 */
export function buildTwigPrototype(form: TwigForm, options?: TwigBuildOptions): TwigPrototype {
  if (form === "conifer-comb" || form === "shrub-sprig" || (form === "pine-tuft" && options?.leafSet?.sprites.length)) return branchedShoot(form, 0, options ?? {});
  const leafCm = options?.leafScaleCm ?? 9;
  const rBase = options?.tipRadiusM ?? 0.004;
  const droop = options?.leafDroop ?? 0.2;
  const leafSet = options?.leafSet;
  const vIdx = options?.variantIndex ?? 0;
  const hasSprites = Boolean(leafSet && leafSet.sprites.length > 0);
  const rng = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197) ^ form.length * 97);
  const acc = new MeshAcc();

  const leafLen = Math.max(0.08, Math.min(0.42, (leafCm / 100) * 2.4));

  if (hasSprites && leafSet) {
    const sprites = leafSet.sprites;
    const sheetW = leafSet.size[0];
    const sheetH = leafSet.size[1];
    const spriteOff = vIdx * 3;
    const pickSprite = (idx: number): LeafSprite => sprites[(idx + spriteOff) % sprites.length];

    if (form === "scale-pad") {
      // Crisp 0.78m flat-shingled spruce bough wedge (12 dorsal shingles + 8 shallow side combs with subtle tip J-lift)
      const shootLen = 0.78;
      const latSplay = 1 + (vIdx === 1 ? 0.08 : vIdx === 2 ? -0.07 : 0);
      const mid: V3 = [vIdx === 1 ? -0.015 : vIdx === 2 ? 0.015 : 0, 0.014, shootLen * 0.50];
      const tip: V3 = [0, 0.036, shootLen];
      const sideL1: V3 = [-0.26 * latSplay, -0.01, shootLen * 0.54];
      const sideR1: V3 = [0.26 * latSplay, -0.01, shootLen * 0.56];
      const sideL2: V3 = [-0.18 * latSplay, 0.015, shootLen * 0.82];
      const sideR2: V3 = [0.18 * latSplay, 0.015, shootLen * 0.84];
      addStemSegment(acc, [0, 0, 0], mid, rBase, rBase * 0.72, 4, 0.2, 0.05, 0.25);
      addStemSegment(acc, mid, lerpV3(mid, tip, 0.55), rBase * 0.72, rBase * 0.40, 4, 0.2, 0.25, 0.45);
      addStemSegment(acc, [0, 0.008, shootLen * 0.20], lerpV3([0, 0.008, shootLen * 0.20], sideL1, 0.62), rBase * 0.62, rBase * 0.34, 3, 0.2, 0.18, 0.42);
      addStemSegment(acc, [0, 0.008, shootLen * 0.22], lerpV3([0, 0.008, shootLen * 0.22], sideR1, 0.62), rBase * 0.62, rBase * 0.34, 3, 0.2, 0.18, 0.42);
      addStemSegment(acc, mid, lerpV3(mid, sideL2, 0.56), rBase * 0.50, rBase * 0.30, 3, 0.2, 0.24, 0.46);
      addStemSegment(acc, mid, lerpV3(mid, sideR2, 0.56), rBase * 0.50, rBase * 0.30, 3, 0.2, 0.24, 0.46);

      const sprays: { p: V3; d: V3; up: V3; roll: number; sc: number }[] = [
        // 12 flat shingled dorsal/lateral top sprays + outer J-lift
        { p: [0, 0.008, 0.08], d: [-0.54, 0.04, 0.84], up: [0, 1, 0], roll: 0.18, sc: 0.96 },
        { p: [0, 0.008, 0.10], d: [0.54, 0.04, 0.84], up: [0, 1, 0], roll: -0.18, sc: 0.96 },
        { p: [0, 0.012, shootLen * 0.34], d: [-0.62, 0.02, 0.78], up: [0, 1, 0], roll: 0.28, sc: 1.0 },
        { p: [0, 0.012, shootLen * 0.36], d: [0.62, 0.02, 0.78], up: [0, 1, 0], roll: -0.28, sc: 1.0 },
        { p: mid, d: [0, 0.12, 0.99], up: [0, 1, 0], roll: 0.08, sc: 1.04 },
        { p: sideL1, d: [-0.58, 0.05, 0.81], up: [0, 1, 0], roll: 0.26, sc: 0.90 },
        { p: sideR1, d: [0.58, 0.05, 0.81], up: [0, 1, 0], roll: -0.26, sc: 0.90 },
        { p: sideL2, d: [-0.44, 0.10, 0.89], up: [0, 1, 0], roll: 0.20, sc: 0.88 },
        { p: sideR2, d: [0.44, 0.10, 0.89], up: [0, 1, 0], roll: -0.20, sc: 0.88 },
        { p: tip, d: [0, 0.20, 0.98], up: [0, 1, 0], roll: 0.0, sc: 0.92 },
        { p: tip, d: [-0.36, 0.22, 0.91], up: [0, 1, 0], roll: 0.22, sc: 0.82 },
        { p: tip, d: [0.36, 0.22, 0.91], up: [0, 1, 0], roll: -0.22, sc: 0.82 },
        // 8 shallow (~30 deg) outer comb sprigs along underside flanks
        { p: [0, 0.0, shootLen * 0.24], d: [-0.42, -0.42, 0.80], up: [0.35, 0.72, 0.48], roll: 0.36, sc: 0.94 },
        { p: [0, 0.0, shootLen * 0.26], d: [0.42, -0.42, 0.80], up: [-0.35, 0.72, 0.48], roll: -0.36, sc: 0.94 },
        { p: [-0.14, 0.0, shootLen * 0.46], d: [-0.46, -0.46, 0.76], up: [0.40, 0.68, 0.45], roll: 0.42, sc: 0.96 },
        { p: [0.14, 0.0, shootLen * 0.48], d: [0.46, -0.46, 0.76], up: [-0.40, 0.68, 0.45], roll: -0.42, sc: 0.96 },
        { p: sideL1, d: [-0.38, -0.44, 0.81], up: [0.32, 0.74, 0.42], roll: 0.34, sc: 0.90 },
        { p: sideR1, d: [0.38, -0.44, 0.81], up: [-0.32, 0.74, 0.42], roll: -0.34, sc: 0.90 },
        { p: sideL2, d: [-0.30, -0.36, 0.88], up: [0.28, 0.78, 0.42], roll: 0.24, sc: 0.86 },
        { p: sideR2, d: [0.30, -0.36, 0.88], up: [-0.28, 0.78, 0.42], roll: -0.24, sc: 0.86 },
      ];
      for (let i = 0; i < sprays.length; i++) {
        const sp = pickSprite(i);
        const sSpec = sprays[i];
        const axis = norm(sSpec.d[0], sSpec.d[1], sSpec.d[2]);
        const up = rotateAroundAxis(norm(sSpec.up[0], sSpec.up[1], sSpec.up[2]), axis, sSpec.roll);
        const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.42 * sSpec.sc, 0.24, 0.42);
        addScannedLeafQuad3D(acc, sSpec.p, axis, up, sp, sheetW, sheetH, lenM, 0.16, 0.18, i % 2 === 1, rng.next(), 0.40, 0.46);
      }
    } else if (form === "pendulous-lance") {
      // Distinguish broad-scaled pendulous lance bouquets (e.g. Eucalyptus, leafScaleCm >= 15 + lobeDensity > 0)
      // from narrow-leaf weeping willow streamers, purely from physical leaf & lobe traits.
      const lobeOpt = clamp(options?.lobeDensity ?? 0, 0, 1);
      const isLanceBouquet = lobeOpt > 0 && leafCm >= 15;
      if (isLanceBouquet) {
        const bouquetLen = 0.92;
        const wood = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197) ^ 0x51ab7e);
        const strands: V3[][] = [];
        for (let s = 0; s < 3; s++) {
          const az = (s * Math.PI * 2) / 3 + (vIdx * 0.72) + rng.range(-0.18, 0.18);
          const rad = 0.17 + 0.04 * (s % 2);
          const ca = Math.cos(az), sa = Math.sin(az);
          const p0: V3 = [ca * 0.025, sa * 0.025, 0.06 * s];
          const p1: V3 = [ca * rad * 0.72, sa * rad * 0.72, bouquetLen * 0.34];
          const p2: V3 = [ca * rad * 1.02, sa * rad * 1.02, bouquetLen * 0.68];
          const p3: V3 = [ca * rad * 0.78, sa * rad * 0.78, bouquetLen * (0.94 + 0.08 * (s === 0 ? 1 : 0))];
          // (The second and third leave the first, a little way up it.)
          strands.push(strandWood(acc, wood, [s === 0 ? [0, 0, 0] : atZ(strands[0], p0[2]), p1, p2, p3], rBase * (s === 0 ? 0.95 : 0.68), 0.2, s === 0 ? STEM_KEPT : wood.range(0.05, 0.99)));
        }
        const totalLeaves = 36;
        for (let i = 0; i < totalLeaves; i++) {
          const strandIdx = i % 3;
          const pts = strands[strandIdx];
          const sp = pickSprite(i * 2 + strandIdx);
          const f = (Math.floor(i / 3) + 0.5) / (totalLeaves / 3);
          const seg = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
          const lf = f * (pts.length - 1) - seg;
          const a = pts[seg], b = pts[seg + 1];
          const org: V3 = [a[0] + (b[0] - a[0]) * lf, a[1] + (b[1] - a[1]) * lf, a[2] + (b[2] - a[2]) * lf];
          const az = i * 2.399963 + rng.range(-0.22, 0.22);
          const splay = 0.14 + 0.10 * rng.next();
          const d = norm(Math.cos(az) * splay, Math.sin(az) * splay, 0.96);
          const upHint: V3 = [Math.cos(az + 1.57), Math.sin(az + 1.57), 0.12];
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.18 * (0.86 + 0.26 * rng.next()), 0.18, 0.30);
          addScannedLeafQuad3D(acc, org, d, upHint, sp, sheetW, sheetH, lenM, 0.14, 0.16, (i + vIdx) % 2 === 1, rng.next(), 0.52 + 0.44 * f, 0.78);
        }
      } else {
      // 3-strand cascading willow veil (1.52 m) aligned along local +Z with distal wood ending behind terminal foliage
      const waveSign = vIdx === 1 ? -1 : 1;
      const latSplay = 0.22 + 0.04 * (vIdx % 2);
      const c1: V3 = [0.02 * waveSign, 0.02, 0.44];
      const c2: V3 = [-0.02 * waveSign, 0.0, 0.96];
      const c3: V3 = [0.01 * waveSign, -0.02, 1.52];
      const l0: V3 = [-0.04, 0.01, 0.14];
      const l1: V3 = [-latSplay, 0.02, 0.52];
      const l2: V3 = [-latSplay * 1.06, 0.0, 0.94];
      const l3: V3 = [-latSplay * 0.88, -0.03, 1.32];
      const r0: V3 = [0.04, 0.0, 0.18];
      const r1: V3 = [latSplay, -0.01, 0.54];
      const r2: V3 = [latSplay * 1.04, -0.02, 0.90];
      const r3: V3 = [latSplay * 0.85, -0.04, 1.20];

      // Each strand is wood to its last leaf, the side strands leaving the middle one; its leaves hang from the curve.
      const wood = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197) ^ 0x51ab7e);
      const centre = strandWood(acc, wood, [[0, 0, 0], c1, c2, c3], rBase, 0.2, STEM_KEPT);
      const left = strandWood(acc, wood, [atZ(centre, l0[2]), l1, l2, l3], rBase * 0.64, 0.2, wood.range(0.05, 0.99));
      const right = strandWood(acc, wood, [atZ(centre, r0[2]), r1, r2, r3], rBase * 0.62, 0.2, wood.range(0.05, 0.99));

      const populateStrand = (pts: V3[], count: number, idxOff: number, upTilt: V3) => {
        for (let i = 0; i < count; i++) {
          const sp = pickSprite(i + idxOff);
          const f = (i + 0.5) / count;
          const seg = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
          const lf = f * (pts.length - 1) - seg;
          const a = pts[seg];
          const b = pts[seg + 1];
          const org: V3 = [a[0] + (b[0] - a[0]) * lf, a[1] + (b[1] - a[1]) * lf, a[2] + (b[2] - a[2]) * lf];
          const sideSign = i % 2 === 0 ? 1 : -1;
          const d = norm(sideSign * 0.36 + rng.range(-0.10, 0.10), 0.10 - 0.18 * f, 0.92);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.44 * (0.86 + 0.28 * rng.next()), 0.19, 0.32);
          addScannedLeafQuad3D(
            acc,
            org,
            d,
            [sideSign * 0.25 + upTilt[0], upTilt[1], upTilt[2]],
            sp,
            sheetW,
            sheetH,
            lenM,
            0.18,
            0.18,
            (i + idxOff) % 2 === 1,
            rng.next(),
            0.52 + 0.45 * f,
            0.80,
          );
        }
      };
      populateStrand(centre, 26, 0, [0, 0.94, -0.1]);
      populateStrand(left, 15, 7, [-0.18, 0.92, -0.1]);
      populateStrand(right, 15, 15, [0.18, 0.92, -0.1]);
      }
    } else if (form === "broad-ovate" && droop >= 0.40) {
      // Airy 3-strand pendulous birch branchlet veil cascading off ascending white boughs
      const shootLen = 1.08;
      const waveSign = vIdx === 1 ? -1 : 1;
      const lat = 0.22 + 0.04 * (vIdx % 2);
      const c1: V3 = [0.02 * waveSign, -0.04, 0.36];
      const c2: V3 = [-0.03 * waveSign, -0.15, 0.71];
      const c3: V3 = [0.04 * waveSign, -0.34, shootLen - 0.03];
      const l0: V3 = [-0.03, -0.01, 0.16];
      const l1: V3 = [-lat * 0.9, -0.06, 0.48];
      const l2: V3 = [-lat * 1.3, -0.26, 0.80];
      const r0: V3 = [0.03, -0.01, 0.18];
      const r1: V3 = [lat * 0.9, -0.11, 0.54];
      const r2: V3 = [lat * 1.15, -0.31, 0.86];

      // Each strand is wood to its last leaf, the side strands leaving the middle one; its leaves hang from the curve.
      const twigR = rBase * 0.60;
      const wood = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197) ^ 0x51ab7e);
      const centre = strandWood(acc, wood, [[0, 0, 0], c1, c2, c3], twigR, 0.15, STEM_KEPT);
      const left = strandWood(acc, wood, [atZ(centre, l0[2]), l1, l2], twigR * 0.58, 0.15, wood.range(0.05, 0.99));
      const right = strandWood(acc, wood, [atZ(centre, r0[2]), r1, r2], twigR * 0.56, 0.15, wood.range(0.05, 0.99));

      const populateBirch = (pts: V3[], count: number, idxOff: number) => {
        for (let i = 0; i < count; i++) {
          const sp = pickSprite(i + idxOff);
          // (Each leaf hangs on a long thin stalk of its own, turned as it likes: set out evenly they were the teeth of a comb.)
          const f = (i + 0.5 + rng.range(-0.4, 0.4)) / count;
          const seg = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
          const lf = f * (pts.length - 1) - seg;
          const a = pts[seg];
          const b = pts[seg + 1];
          const org: V3 = [a[0] + (b[0] - a[0]) * lf, a[1] + (b[1] - a[1]) * lf, a[2] + (b[2] - a[2]) * lf];
          const sSign = i % 2 === 0 ? 1 : -1;
          const d = norm(sSign * rng.range(0.25, 0.85), rng.range(-0.75, 0.2) - 0.24 * f, rng.range(0.35, 0.9));
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.24 * (0.86 + 0.28 * rng.next()), 0.11, 0.19);
          addScannedLeafQuad3D(
            acc,
            org,
            d,
            [sSign * 0.22, 0.92, 0.12],
            sp,
            sheetW,
            sheetH,
            lenM,
            0.22,
            0.20,
            (i + idxOff) % 2 === 1,
            rng.next(),
            0.52 + 0.42 * f,
            0.76,
          );
        }
      };
      populateBirch(centre, 20, 0);
      populateBirch(left, 12, 5);
      populateBirch(right, 12, 11);
    } else {
      // Shingled plagiotropic solar monolayer: flatter leaf pads with 10-15% crisp sky pinholes
      const isPalmate = form === "broad-palmate";
      const shootLen = isPalmate ? 1.04 : 0.96;
      const skewX = vIdx === 1 ? -0.05 : vIdx === 2 ? 0.05 : 0;
      const liftY = vIdx === 2 ? 0.015 : 0;

      const mid: V3 = [skewX * 0.4, 0.012 + liftY * 0.5, shootLen * 0.48];
      const tip: V3 = [0.02 + skewX, 0.022 + liftY, shootLen];
      // Where each side twig leaves the axis, as a share of its length, and where its rosette of leaves stands. One by
      // one each twig has its own node, the nodes unevenly apart, and its leaves move half as far as its foot did.
      const paired = options?.pairedTwigs === true;
      const wood = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197) ^ 0x51ab7e);
      const twig = (x: number, y: number, z: number, was: number, from: number, side: number) => {
        const at = paired ? was : from + wood.range(-0.015, 0.015), far = paired ? 1 : wood.range(0.88, 1.12);
        return { to: [x * far + skewX * 0.4, y + (paired ? 0 : wood.range(-0.03, 0.03)), shootLen * (z + 0.5 * (at - was) + (far - 1) * (z - was))] as V3, from: at, side };
      };
      const twigs = [
        twig(-0.40, 0.03, 0.66, 0.28, 0.33, -1), twig(0.40, -0.01 + liftY, 0.64, 0.28, 0.39, 1),
        twig(-0.25 + skewX * 0.1, 0.07 + liftY, 0.90, 0.48, 0.52, -1), twig(0.25 + skewX * 0.1, 0.06 + liftY, 0.88, 0.48, 0.60, 1),
        twig(-0.28 - skewX * 0.4, -0.01, 0.36, 0.18, 0.10, -1), twig(0.26 - skewX * 0.4, 0.03, 0.40, 0.18, 0.20, 1),
      ];
      const [forkA, forkB, forkC, forkD, forkE, forkF] = twigs.map(w => w.to);
      const twigR = rBase * 0.68;
      const [alongA, alongB] = leafyShootWood(acc, wood, mid, tip, twigs, shootLen, twigR, paired);

      const mounts: { p: V3; d: V3; up: V3; f: number; sc: number }[] = [
        // Terminal convex crown dome + forward skirt
        { p: tip, d: [0, 0.06 - 0.20 * droop, 1], up: [0, 0.94, 0.24], f: 0.94, sc: 1.06 },
        { p: tip, d: [-0.74, 0.04 - 0.20 * droop, 0.62], up: [-0.36, 0.88, 0.22], f: 0.90, sc: 1.04 },
        { p: tip, d: [0.76, 0.02 - 0.20 * droop, 0.60], up: [0.36, 0.88, 0.22], f: 0.90, sc: 1.04 },
        { p: tip, d: [0.06, 0.24 - 0.14 * droop, 0.88], up: [0, 0.92, -0.22], f: 0.84, sc: 0.98 },
        { p: tip, d: [-0.52, -0.22 - 0.22 * droop, 0.80], up: [-0.42, 0.78, 0.36], f: 0.78, sc: 0.96 },
        { p: tip, d: [0.50, -0.24 - 0.22 * droop, 0.80], up: [0.42, 0.78, 0.36], f: 0.78, sc: 0.96 },
        { p: [tip[0], tip[1] - 0.05, tip[2] - 0.04], d: [-0.08, -0.28 - 0.20 * droop, 0.88], up: [0, 0.74, 0.56], f: 0.74, sc: 0.94 },
        // Rosette C (left upper-outer cupped dome lobe)
        { p: forkC, d: [-0.82, 0.04 - 0.18 * droop, 0.52], up: [-0.44, 0.84, 0.20], f: 0.86, sc: 1.04 },
        { p: forkC, d: [-0.25, 0.14 - 0.18 * droop, 0.92], up: [-0.14, 0.92, 0.28], f: 0.88, sc: 1.02 },
        { p: forkC, d: [-0.56, 0.22 - 0.14 * droop, 0.72], up: [-0.28, 0.90, -0.18], f: 0.82, sc: 0.96 },
        { p: forkC, d: [0.22, 0.12 - 0.18 * droop, 0.92], up: [0.16, 0.92, 0.26], f: 0.80, sc: 0.96 },
        { p: [forkC[0], forkC[1] - 0.05, forkC[2]], d: [-0.66, -0.26 - 0.18 * droop, 0.62], up: [-0.48, 0.76, 0.32], f: 0.70, sc: 0.92 },
        // Rosette D (right upper-outer cupped dome lobe)
        { p: forkD, d: [0.82, 0.02 - 0.18 * droop, 0.52], up: [0.44, 0.84, 0.20], f: 0.86, sc: 1.04 },
        { p: forkD, d: [0.28, 0.12 - 0.18 * droop, 0.90], up: [0.14, 0.92, 0.28], f: 0.88, sc: 1.02 },
        { p: forkD, d: [0.56, 0.20 - 0.14 * droop, 0.72], up: [0.28, 0.90, -0.18], f: 0.82, sc: 0.96 },
        { p: forkD, d: [-0.22, 0.12 - 0.18 * droop, 0.92], up: [-0.16, 0.92, 0.26], f: 0.80, sc: 0.96 },
        { p: [forkD[0], forkD[1] - 0.05, forkD[2]], d: [0.66, -0.26 - 0.18 * droop, 0.62], up: [0.48, 0.76, 0.32], f: 0.70, sc: 0.92 },
        // Rosette A (left flanking billowing skirt)
        { p: forkA, d: [-0.92, -0.06 - 0.18 * droop, 0.36], up: [-0.50, 0.82, 0.18], f: 0.78, sc: 1.04 },
        { p: forkA, d: [-0.46, 0.08 - 0.18 * droop, 0.86], up: [-0.24, 0.88, 0.30], f: 0.80, sc: 0.98 },
        { p: forkA, d: [-0.66, 0.20 - 0.14 * droop, 0.52], up: [-0.36, 0.90, 0.08], f: 0.76, sc: 0.94 },
        { p: [forkA[0], forkA[1] - 0.05, forkA[2]], d: [-0.74, -0.28 - 0.18 * droop, 0.56], up: [-0.48, 0.74, 0.32], f: 0.68, sc: 0.92 },
        { p: alongA, d: [-0.90, -0.04 - 0.16 * droop, 0.22], up: [-0.46, 0.84, 0.14], f: 0.68, sc: 0.96 },
        { p: [alongA[0], alongA[1] - 0.06, alongA[2]], d: [-0.84, -0.28 - 0.16 * droop, 0.32], up: [-0.48, 0.76, 0.20], f: 0.60, sc: 0.88 },
        // Rosette B (right flanking billowing skirt)
        { p: forkB, d: [0.92, -0.08 - 0.18 * droop, 0.36], up: [0.50, 0.82, 0.18], f: 0.78, sc: 1.04 },
        { p: forkB, d: [0.46, 0.08 - 0.18 * droop, 0.86], up: [0.24, 0.88, 0.30], f: 0.80, sc: 0.98 },
        { p: forkB, d: [0.66, 0.18 - 0.14 * droop, 0.52], up: [0.36, 0.90, 0.08], f: 0.76, sc: 0.94 },
        { p: [forkB[0], forkB[1] - 0.05, forkB[2]], d: [0.74, -0.28 - 0.18 * droop, 0.56], up: [0.48, 0.74, 0.32], f: 0.68, sc: 0.92 },
        { p: alongB, d: [0.90, -0.04 - 0.16 * droop, 0.24], up: [0.46, 0.84, 0.14], f: 0.68, sc: 0.96 },
        { p: [alongB[0], alongB[1] - 0.05, alongB[2]], d: [0.84, -0.28 - 0.16 * droop, 0.32], up: [0.48, 0.76, 0.20], f: 0.60, sc: 0.88 },
        // Inner dome bridge & cross-rolled volume cards (eliminates horizontal see-through cutouts)
        { p: mid, d: [-0.52, 0.20 - 0.16 * droop, 0.74], up: [-0.46, 0.82, 0.24], f: 0.70, sc: 1.00 },
        { p: mid, d: [0.54, 0.18 - 0.16 * droop, 0.72], up: [0.46, 0.82, 0.24], f: 0.70, sc: 1.00 },
        { p: forkE, d: [-0.88, -0.04 - 0.16 * droop, 0.36], up: [-0.48, 0.82, 0.18], f: 0.60, sc: 0.96 },
        { p: forkE, d: [-0.54, 0.14 - 0.16 * droop, 0.74], up: [-0.34, 0.88, 0.24], f: 0.62, sc: 0.94 },
        { p: forkF, d: [0.88, -0.02 - 0.16 * droop, 0.38], up: [0.48, 0.82, 0.18], f: 0.60, sc: 0.96 },
        { p: forkF, d: [0.54, 0.14 - 0.16 * droop, 0.72], up: [0.34, 0.88, 0.24], f: 0.62, sc: 0.94 },
        { p: [0, 0.03, shootLen * 0.84], d: [0.02, 0.18 - 0.14 * droop, 0.92], up: [0, 0.76, 0.58], f: 0.82, sc: 0.96 },
        { p: [0, 0.02, shootLen * 0.58], d: [-0.28, -0.22 - 0.14 * droop, 0.86], up: [-0.48, 0.82, 0.22], f: 0.72, sc: 0.98 },
        { p: [0, 0.02, shootLen * 0.60], d: [0.28, -0.22 - 0.14 * droop, 0.86], up: [0.48, 0.82, 0.22], f: 0.72, sc: 0.98 },
        { p: [0, 0.01, shootLen * 0.34], d: [0.04, 0.26 - 0.12 * droop, 0.88], up: [0, 0.80, -0.52], f: 0.62, sc: 0.92 },
        { p: [0, -0.03, shootLen * 0.70], d: [0, -0.32 - 0.16 * droop, 0.84], up: [0, 0.66, 0.68], f: 0.74, sc: 0.96 },
      ];
      const count = isPalmate ? 36 : Math.min(40, mounts.length);
      const baseScaleMult = isPalmate ? 1.54 : 1.46;
      // (Under 10 cm the forty to sixty-six leaves of a shoot no longer clothe a small-leaved crown.)
      const minCardM = 0.1;
      const maxCardM = isPalmate ? 0.35 : 0.29;
      for (let i = 0; i < count; i++) {
        const sp = pickSprite(i);
        const m = mounts[i];
        const lenM = clamp((leafCm * sp.size / 100) * baseScaleMult * m.sc * (0.86 + 0.28 * rng.next()), minCardM, maxCardM);
        addScannedLeafQuad3D(
          acc,
          m.p,
          m.d,
          m.up,
          sp,
          sheetW,
          sheetH,
          lenM,
          0.24 + 0.24 * droop,
          0.22,
          (i + vIdx) % 2 === 1,
          rng.next(),
          m.f,
          0.68,
        );
      }
      const lobeD = clamp(options?.lobeDensity ?? 0, 0, 1);
      if (lobeD > 0) {
        const extra0 = Math.round(26 * lobeD);
        const anchors: V3[] = [mid, forkA, forkB, forkC, forkD, forkE, forkF, tip];
        for (let e = 0; e < extra0; e++) {
          const anchor = anchors[e % anchors.length];
          const az = e * 2.399963 + rng.range(-0.35, 0.35);
          const rad = rng.range(0.14, 0.36);
          const p: V3 = [
            anchor[0] + Math.cos(az) * rad * 0.65,
            anchor[1] + rng.range(-0.08, 0.14),
            anchor[2] + Math.sin(az) * rad * 0.55,
          ];
          const d = norm(Math.cos(az) * 0.72, rng.range(-0.32, 0.42) - 0.16 * droop, Math.sin(az) * 0.72 + 0.35);
          const up = norm(Math.cos(az) * 0.32, 0.85, Math.sin(az) * 0.32);
          const sp = pickSprite(count + e);
          const lenM = clamp((leafCm * sp.size / 100) * baseScaleMult * rng.range(0.86, 1.06), minCardM, maxCardM);
          addScannedLeafQuad3D(
            acc,
            p,
            d,
            up,
            sp,
            sheetW,
            sheetH,
            lenM,
            0.22 + 0.22 * droop,
            0.22,
            (e + vIdx) % 2 === 1,
            rng.next(),
            0.66 + 0.22 * (e % 3) / 2,
            0.66,
          );
        }
      }
    }

    return {
      form,
      spriteMapped: true,
      position: new Float32Array(acc.pos),
      normal: new Float32Array(acc.nrm),
      uv: new Float32Array(acc.uv),
      aLeafMeta: new Float32Array(acc.meta),
      index: new Uint16Array(acc.idx),
      vertexCount: acc.pos.length / 3,
      triangleCount: acc.idx.length / 3,
      baseStemRadius: rBase,
      stems: acc.stems,
    };
  }

  if (form === "pine-tuft") {
    const shootLen = Math.max(0.52, leafLen * 2.5);
    const mid: V3 = [0, 0.035, shootLen * 0.52];
    const tip: V3 = [0, 0.075, shootLen];
    const sideL: V3 = [-0.22, 0.04, shootLen * 0.85];
    const sideR: V3 = [0.23, 0.045, shootLen * 0.82];
    const sideU: V3 = [0.02, 0.16, shootLen * 0.86];
    addStemSegment(acc, [0, 0, 0], mid, rBase, rBase * 0.82, 5, 0.2, 0.05, 0.25);
    addStemSegment(acc, mid, lerpV3(mid, tip, 0.48), rBase * 0.82, rBase * 0.55, 4, 0.2, 0.25, 0.45);
    addStemSegment(acc, [0, 0.02, shootLen * 0.38], lerpV3([0, 0.02, shootLen * 0.38], sideL, 0.55), rBase * 0.68, rBase * 0.45, 4, 0.2, 0.15, 0.4);
    addStemSegment(acc, [0, 0.02, shootLen * 0.42], lerpV3([0, 0.02, shootLen * 0.42], sideR, 0.55), rBase * 0.68, rBase * 0.45, 4, 0.2, 0.15, 0.4);
    addStemSegment(acc, mid, lerpV3(mid, sideU, 0.52), rBase * 0.62, rBase * 0.42, 4, 0.2, 0.2, 0.42);

    // 4-candle cluster of readable 3D pine needle fascicles
    const nLen = Math.max(0.16, leafLen * 1.15);
    const nHalfW = Math.max(0.014, nLen * 0.11);
    const addCandle = (org: V3, dirAxis: V3, count: number, radScale: number) => {
      const axis = norm(dirAxis[0], dirAxis[1], dirAxis[2]);
      const sd = norm(...cross(axis, [0, 1, 0]));
      const up = norm(...cross(sd, axis));
      for (let i = 0; i < count; i++) {
        const f = i / Math.max(1, count - 1);
        const p: V3 = [org[0] + axis[0] * (0.06 + 0.22 * f), org[1] + axis[1] * (0.06 + 0.22 * f), org[2] + axis[2] * (0.06 + 0.22 * f)];
        const phi = i * 2.39996 + rng.range(-0.18, 0.18);
        const cone = (0.44 + 0.86 * (1 - f)) * (0.86 + 0.24 * rng.next());
        const dLocal = [Math.sin(cone) * Math.cos(phi), Math.sin(cone) * Math.sin(phi) + 0.12, Math.cos(cone)];
        const dWorld = norm(
          sd[0] * dLocal[0] + up[0] * dLocal[1] + axis[0] * dLocal[2],
          sd[1] * dLocal[0] + up[1] * dLocal[1] + axis[1] * dLocal[2],
          sd[2] * dLocal[0] + up[2] * dLocal[1] + axis[2] * dLocal[2],
        );
        addNeedle3D(acc, p, dWorld, up, nLen * radScale * (0.85 + 0.25 * rng.next()), nHalfW, rng.next(), 0.55);
      }
    };
    addCandle([0, 0.035, shootLen * 0.52], [0, 0.08, 1], 20, 1.05);
    addCandle([0, 0.02, shootLen * 0.38], [-0.58, 0.16, 0.80], 14, 0.90);
    addCandle([0, 0.02, shootLen * 0.42], [0.60, 0.14, 0.78], 14, 0.90);
    addCandle(mid, [0.05, 0.42, 0.90], 12, 0.88);
    addCandle(lerpV3(mid, tip, 0.72), [0, 0.12, 0.99], 14, 1.0);
  } else if (form === "scale-pad") {
    const shootLen = 0.72;
    const mid: V3 = [0, 0.016, shootLen * 0.5];
    const tip: V3 = [0, 0.008, shootLen];
    addStemSegment(acc, [0, 0, 0], mid, rBase, rBase * 0.65, 4, 0.2, 0.05, 0.25);
    addStemSegment(acc, mid, lerpV3(mid, tip, 0.48), rBase * 0.65, rBase * 0.38, 4, 0.2, 0.25, 0.45);
    const fans: [V3, V3, number][] = [
      [[0, 0.006, 0.10], [-0.32, 0.015, 0.34], 0.32],
      [[0, 0.008, 0.15], [0.34, 0.015, 0.38], 0.32],
      [[0, 0.010, 0.30], [-0.28, 0.015, 0.58], 0.30],
      [[0, 0.010, 0.32], [0.28, 0.015, 0.60], 0.30],
      [[0, 0.010, 0.54], [0, 0.018, 0.88], 0.34],
    ];
    for (const [org, target, len] of fans) {
      const d = norm(target[0] - org[0], target[1] - org[1], target[2] - org[2]);
      addLeafBlade(acc, org, d, [0, 1, 0], { length: len, width: len * 0.74, arch: 0.22, foldV: 0.15 }, rng.next(), 0.35);
    }
  } else if (form === "pendulous-lance") {
    const p1: V3 = [0.02, -0.14, 0.34];
    const p2: V3 = [-0.02, -0.45, 0.68];
    const p3: V3 = [0.01, -0.88, 1.05];
    const p3Stem = lerpV3(p2, p3, 0.45);
    addStemSegment(acc, [0, 0, 0], p1, rBase, rBase * 0.78, 4, 0.2, 0.1, 0.35);
    addStemSegment(acc, p1, p2, rBase * 0.78, rBase * 0.58, 3, 0.2, 0.35, 0.65);
    addStemSegment(acc, p2, p3Stem, rBase * 0.58, rBase * 0.35, 3, 0.2, 0.65, 0.95);

    const pts: V3[] = [[0, 0, 0], p1, p2, p3];
    const lLen = clamp(leafLen * 1.25, 0.20, 0.36);
    const leaves = 28;
    for (let i = 0; i < leaves; i++) {
      const f = (i + 0.5) / leaves;
      const seg = Math.min(2, Math.floor(f * 3));
      const lf = f * 3 - seg;
      const a = pts[seg];
      const b = pts[seg + 1];
      const org: V3 = [a[0] + (b[0] - a[0]) * lf, a[1] + (b[1] - a[1]) * lf, a[2] + (b[2] - a[2]) * lf];
      const side = i % 2 === 0 ? 1 : -1;
      const d = norm(side * 0.55 + rng.range(-0.12, 0.12), -0.68 - 0.25 * f, 0.45);
      addLeafBlade(
        acc,
        org,
        d,
        [side * 0.3, 0.85, 0.3],
        { length: lLen, width: lLen * 0.30, arch: 0.28, foldV: 0.22 },
        rng.next(),
        0.55 + 0.45 * f,
      );
    }
  } else {
    // Broadleaves & Shrubs: volumetric 3D forked compound spray (~0.94m) + 24 readable 3D leaf blades
    const isLobed = form === "broad-lobed";
    const isPalmate = form === "broad-palmate";
    const shootLen = isPalmate ? 1.02 : 0.94;

    const mid: V3 = [0, 0.03, shootLen * 0.48];
    const tip: V3 = [0.02, 0.05, shootLen];
    const forkA: V3 = [-0.38, 0.08, shootLen * 0.72];
    const forkB: V3 = [0.38, -0.04, shootLen * 0.68];
    const forkC: V3 = [-0.24, 0.18, shootLen * 0.90];
    const forkD: V3 = [0.24, 0.14, shootLen * 0.88];

    addStemSegment(acc, [0, 0, 0], mid, rBase, rBase * 0.74, 4, 0.15, 0.05, 0.25);
    addStemSegment(acc, mid, lerpV3(mid, tip, 0.46), rBase * 0.74, rBase * 0.45, 4, 0.15, 0.25, 0.5);
    addStemSegment(acc, [0, 0.015, shootLen * 0.26], lerpV3([0, 0.015, shootLen * 0.26], forkA, 0.55), rBase * 0.62, rBase * 0.36, 3, 0.15, 0.2, 0.48);
    addStemSegment(acc, [0, 0.016, shootLen * 0.32], lerpV3([0, 0.016, shootLen * 0.32], forkB, 0.55), rBase * 0.62, rBase * 0.36, 3, 0.15, 0.22, 0.48);
    addStemSegment(acc, mid, lerpV3(mid, forkC, 0.50), rBase * 0.52, rBase * 0.32, 3, 0.15, 0.28, 0.52);
    addStemSegment(acc, mid, lerpV3(mid, forkD, 0.50), rBase * 0.52, rBase * 0.32, 3, 0.15, 0.28, 0.52);

    const bLen = clamp(leafLen * 1.42, 0.20, 0.42);
    const bWidth = isPalmate ? bLen * 0.96 : isLobed ? bLen * 0.84 : bLen * 0.76;
    const style: BladeStyle = {
      length: bLen,
      width: bWidth,
      arch: 0.22 + 0.22 * droop,
      foldV: isPalmate ? 0.18 : 0.26,
      lobed: isLobed,
      palmate: isPalmate,
    };

    const mounts: { p: V3; d: V3; up: V3; f: number }[] = [
      // Terminal rosette around tip
      { p: tip, d: [0, 0.14 - 0.30 * droop, 1], up: [0, 1, 0.15], f: 0.92 },
      { p: tip, d: [-0.74, 0.24 - 0.28 * droop, 0.62], up: [-0.2, 1, 0.1], f: 0.88 },
      { p: tip, d: [0.76, 0.20 - 0.28 * droop, 0.60], up: [0.2, 1, 0.1], f: 0.88 },
      { p: tip, d: [0.08, 0.52 - 0.20 * droop, 0.62], up: [0, 0.9, -0.3], f: 0.82 },
      { p: tip, d: [-0.15, -0.22 - 0.25 * droop, 0.88], up: [0, 0.95, 0.25], f: 0.80 },
      // Sub-shootlet C & D (upper crown fullness)
      { p: forkC, d: [-0.80, 0.24 - 0.25 * droop, 0.54], up: [-0.2, 1, 0.1], f: 0.85 },
      { p: forkC, d: [-0.25, 0.36 - 0.25 * droop, 0.88], up: [0, 1, 0.2], f: 0.86 },
      { p: forkC, d: [-0.52, 0.58 - 0.20 * droop, 0.44], up: [-0.15, 0.9, -0.2], f: 0.82 },
      { p: forkD, d: [0.80, 0.22 - 0.25 * droop, 0.54], up: [0.2, 1, 0.1], f: 0.85 },
      { p: forkD, d: [0.28, 0.34 - 0.25 * droop, 0.86], up: [0, 1, 0.2], f: 0.86 },
      { p: forkD, d: [0.54, 0.54 - 0.20 * droop, 0.44], up: [0.15, 0.9, -0.2], f: 0.82 },
      // Lateral fork A (left wing)
      { p: forkA, d: [-0.92, 0.14 - 0.24 * droop, 0.36], up: [-0.22, 1, 0], f: 0.78 },
      { p: forkA, d: [-0.46, 0.28 - 0.24 * droop, 0.84], up: [0, 1, 0.2], f: 0.80 },
      { p: forkA, d: [-0.72, -0.26 - 0.22 * droop, 0.58], up: [-0.15, 0.95, 0.1], f: 0.72 },
      { p: [-0.18, 0.04, shootLen * 0.50], d: [-0.90, 0.12 - 0.20 * droop, 0.16], up: [-0.25, 1, 0], f: 0.68 },
      // Lateral fork B (right wing & lower skirt)
      { p: forkB, d: [0.92, 0.10 - 0.24 * droop, 0.36], up: [0.22, 1, 0], f: 0.78 },
      { p: forkB, d: [0.46, 0.26 - 0.24 * droop, 0.84], up: [0, 1, 0.2], f: 0.80 },
      { p: forkB, d: [0.72, -0.28 - 0.22 * droop, 0.58], up: [0.15, 0.95, 0.1], f: 0.72 },
      { p: [0.18, -0.01, shootLen * 0.48], d: [0.90, 0.12 - 0.20 * droop, 0.18], up: [0.25, 1, 0], f: 0.68 },
      // Basal & mid 3D canopy dome/skirt pairs
      { p: [0, 0.01, shootLen * 0.18], d: [-0.86, 0.14 - 0.20 * droop, 0.38], up: [-0.15, 1, 0.1], f: 0.52 },
      { p: [0, 0.01, shootLen * 0.22], d: [0.86, 0.14 - 0.20 * droop, 0.38], up: [0.15, 1, 0.1], f: 0.52 },
      { p: mid, d: [-0.48, 0.48 - 0.22 * droop, 0.68], up: [-0.1, 0.95, 0.2], f: 0.68 },
      { p: mid, d: [0.50, 0.44 - 0.22 * droop, 0.66], up: [0.1, 0.95, 0.2], f: 0.68 },
      { p: mid, d: [0.04, -0.34 - 0.22 * droop, 0.82], up: [0, 0.9, 0.35], f: 0.62 },
    ];

    const count = isPalmate ? 18 : mounts.length;
    for (let i = 0; i < count; i++) {
      const m = mounts[i];
      const sc = 0.88 + 0.28 * rng.next();
      addLeafBlade(
        acc,
        m.p,
        m.d,
        m.up,
        { ...style, length: style.length * sc, width: style.width * sc },
        rng.next(),
        m.f,
      );
    }
  }

  return {
    form,
    spriteMapped: false,
    position: new Float32Array(acc.pos),
    normal: new Float32Array(acc.nrm),
    uv: new Float32Array(acc.uv),
    aLeafMeta: new Float32Array(acc.meta),
    index: new Uint16Array(acc.idx),
    vertexCount: acc.pos.length / 3,
    triangleCount: acc.idx.length / 3,
    baseStemRadius: rBase,
    stems: acc.stems,
  };
}

/** Build `variantCount` organically distinct 3D twig prototypes so instanced crowns show zero stamp repetition. */
export function buildTwigPrototypes(
  form: TwigForm,
  variantCount = 3,
  options?: TwigBuildOptions,
): TwigPrototype[] {
  const count = Math.max(1, Math.min(8, Math.round(variantCount)));
  const out: TwigPrototype[] = [];
  for (let v = 0; v < count; v++) {
    out.push(buildTwigPrototype(form, variantOptions(options, v)));
  }
  return out;
}

// Share the variant seed with every distance tier of the same shoot.
function variantOptions(options: TwigBuildOptions | undefined, variantIndex: number): TwigBuildOptions {
  return { ...options, variantIndex, seed: (options?.seed ?? 713) + variantIndex * 197 };
}

function leafTriangleArea(position: ArrayLike<number>, indices: ArrayLike<number>, meta: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (meta[indices[i] * 4] < 0.5) continue;
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
  }
  return sum;
}

function preserveBladeArea(
  acc: MeshAcc, blades: {start: number; origin: V3}[], detailed: TwigPrototype, lod: 1 | 2,
): void {
  const referenceArea = leafTriangleArea(detailed.position, detailed.index, detailed.aLeafMeta);
  const reducedArea = leafTriangleArea(acc.pos, acc.idx, acc.meta);
  const gain = clamp(Math.sqrt(referenceArea * (lod === 1 ? 0.90 : 0.80) / Math.max(1e-8, reducedArea)), 1, 1.9);
  for (let b = 0; b < blades.length; b++) {
    const { start, origin } = blades[b];
    const end = blades[b + 1]?.start ?? acc.pos.length / 3;
    for (let k = start * 3; k < end * 3; k++) acc.pos[k] = origin[k % 3] + (acc.pos[k] - origin[k % 3]) * gain;
  }
}

/**
 * The near shoot with fewer triangles: its own leaves in their own places and size, each eight-triangle card flattened
 * to two, and one side of its stems' three. The last tier keeps every fourth leaf, twice as long, and no wood.
 */
function flattenedShoot(near: TwigPrototype, lod: 1 | 2): TwigPrototype {
  const acc = new MeshAcc();
  const every = lod === 1 ? 1 : 4, grow = Math.sqrt(every);
  const copy = (k: number, from = k, by = 1) => {
    const p = near.position, n = near.normal, m = near.aLeafMeta;
    const at = (j: number) => p[from * 3 + j] + (p[k * 3 + j] - p[from * 3 + j]) * by;
    return acc.addVertex([at(0), at(1), at(2)], [n[k * 3], n[k * 3 + 1], n[k * 3 + 2]], near.uv[k * 2], near.uv[k * 2 + 1], m[k * 4], m[k * 4 + 1], m[k * 4 + 2], m[k * 4 + 3]);
  };
  let first = 0;
  while (first < near.vertexCount && near.aLeafMeta[first * 4] < 0.5) first++;
  // (The near one's wood, each shoot a ribbon the engine turns to the eye, through half of its bends.)
  if (lod === 1) for (const stem of near.stems ?? []) stemRibbonPath(acc, stem, Math.max(3, Math.ceil(stem.pts.length / 2)));
  for (let card = 0, k = first; k + 8 < near.vertexCount; card++, k += 9) {
    if (card % every) continue;
    // (The petiole is the card's least fluttering edge.)
    let foot = k;
    for (let j = 1; j < 9; j++) if (near.aLeafMeta[(k + j) * 4 + 3] < near.aLeafMeta[foot * 4 + 3]) foot = k + j;
    const [a, b, c, d] = [k, k + 2, k + 6, k + 8].map(v => copy(v, foot, grow));
    acc.addTri(a, b, d);
    acc.addTri(a, d, c);
  }
  return {
    form: near.form,
    spriteMapped: near.spriteMapped,
    position: new Float32Array(acc.pos),
    normal: new Float32Array(acc.nrm),
    uv: new Float32Array(acc.uv),
    aLeafMeta: new Float32Array(acc.meta),
    index: new Uint16Array(acc.idx),
    vertexCount: acc.pos.length / 3,
    triangleCount: acc.idx.length / 3,
    baseStemRadius: near.baseStemRadius,
  };
}

/**
 * Build distance-banded 3D twig prototypes matching the exact `TwigForm` & `LeafSet` atlas UVs:
 * - LOD 0 uses detailed branches and cambered blades.
 * - LOD 1 of a photographed broadleaf, willow or scale-leaved shoot is the near one with its cards flat (`flattenedShoot`);
 *   other shoots use simplified wood and fewer sprays.
 * - LOD 2 uses a few aggregate sprays without wood.
 */
export function buildTwigPrototypesLod(
  form: TwigForm,
  lod: 0 | 1 | 2,
  variantCount = 3,
  options?: TwigBuildOptions,
  nearPrototypes?: readonly TwigPrototype[],
): TwigPrototype[] {
  if (lod === 0) return buildTwigPrototypes(form, variantCount, options);
  // Comb conifers already carry complete needle sprays at distance. Increasing their
  // area widened the photographed spruce silhouette at all four tested seeds.
  const near = form === "conifer-comb" || (form === "pine-tuft" && options?.leafSet?.sprites.length) ? [] : nearPrototypes ?? buildTwigPrototypes(form, variantCount, options);
  const count = Math.max(1, Math.min(8, Math.round(variantCount)));
  const leafCm = options?.leafScaleCm ?? 9;
  const rBase = options?.tipRadiusM ?? 0.004;
  const droop = options?.leafDroop ?? 0.2;
  const leafSet = options?.leafSet;
  const hasSprites = Boolean(leafSet && leafSet.sprites.length > 0);
  const leafLen = Math.max(0.08, Math.min(0.42, (leafCm / 100) * 2.4));

  const out: TwigPrototype[] = [];
  for (let vIdx = 0; vIdx < count; vIdx++) {
    if (form === "conifer-comb" || form === "shrub-sprig" || (form === "pine-tuft" && options?.leafSet?.sprites.length)) {
      const settings = variantOptions(options, vIdx);
      out.push(branchedShoot(form, lod, settings, near[vIdx]));
      continue;
    }
    // (Fewer and larger leaves here, and the crown's leaves grow as the camera leaves it.)
    if (hasSprites && near[vIdx]) {
      out.push(flattenedShoot(near[vIdx], lod));
      continue;
    }
    const rng = new Random(hashSeed((options?.seed ?? 713) + vIdx * 197 + lod * 4099) ^ form.length * 97);
    const acc = new MeshAcc();
    const blades: { start: number; origin: V3 }[] = [];
    const sheetW = leafSet?.size[0] ?? 1;
    const sheetH = leafSet?.size[1] ?? 1;
    const sprites = leafSet?.sprites ?? [];
    const pickSprite = (idx: number): LeafSprite => sprites[(idx + vIdx * 3) % sprites.length];

    const lobeOpt = clamp(options?.lobeDensity ?? 0, 0, 1);
    const isLanceLobe = form === "pendulous-lance" && droop < 0.65 && lobeOpt > 0;
    const isWeep = form === "pendulous-lance" && !isLanceLobe;
    const isBirchWeep = form === "broad-ovate" && droop >= 0.40;
    const isPine = form === "pine-tuft";
    const isConifer = form === "scale-pad";
    const scaleComp = lod === 1 ? 1.36 : 1.72;

    if (lod === 1) {
      // Single tapered 3-sided central shootlet + cambered LeafSprite blades (3D 3-strand bouquet for pendulous-lance)
      const isLanceBouquet1 = isWeep && lobeOpt > 0 && leafCm >= 15;
      if (isWeep && hasSprites && leafSet) {
        const shootLen = isLanceBouquet1 ? 0.86 : 1.24;
        const strands: V3[][] = [];
        for (let s = 0; s < 3; s++) {
          const az = (s * Math.PI * 2) / 3 + vIdx * 0.72 + rng.range(-0.15, 0.15);
          const rad = isLanceBouquet1 ? 0.16 + 0.04 * (s % 2) : 0.13 + 0.03 * (s % 2);
          const ca = Math.cos(az), sa = Math.sin(az);
          const p0: V3 = [ca * 0.02, sa * 0.02, 0.04 * s];
          const p1: V3 = [ca * rad * 0.78, sa * rad * 0.78, shootLen * 0.45];
          const p2: V3 = [ca * rad * 0.88, sa * rad * 0.88, shootLen * (0.86 + 0.08 * (s === 0 ? 1 : 0))];
          addStemSegment(acc, s === 0 ? [0, 0, 0] : p0, p1, rBase * (s === 0 ? 0.90 : 0.62), rBase * 0.50, 3, 0.18, 0.08, 0.40);
          addStemSegment(acc, p1, lerpV3(p1, p2, 0.72), rBase * 0.50, rBase * 0.28, 3, 0.18, 0.40, 0.68);
          strands.push([p0, p1, p2]);
        }
        const total = 22 + (lobeOpt > 0 ? Math.round(6 * lobeOpt) : 0);
        for (let i = 0; i < total; i++) {
          const pts = strands[i % 3];
          const f = (Math.floor(i / 3) + 0.45) / Math.max(1, Math.ceil(total / 3));
          const seg = f < 0.5 ? 0 : 1;
          const lf = f < 0.5 ? f * 2 : (f - 0.5) * 2;
          const a = pts[seg], b = pts[seg + 1];
          const p: V3 = [a[0] + (b[0] - a[0]) * lf, a[1] + (b[1] - a[1]) * lf, a[2] + (b[2] - a[2]) * lf];
          const az = i * 2.399963 + rng.range(-0.22, 0.22);
          const splay = isLanceBouquet1 ? 0.12 + 0.14 * rng.next() : 0.14 + 0.16 * rng.next();
          const d = norm(Math.cos(az) * splay, Math.sin(az) * splay, 0.96);
          const up: V3 = [Math.cos(az + 1.57), Math.sin(az + 1.57), 0.14];
          const sp = pickSprite(i);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.18 * (0.88 + 0.24 * rng.next()), 0.18, 0.34);
          blades.push({ start: acc.pos.length / 3, origin: p });
          addScannedLeafQuadSimple(acc, p, d, up, sp, sheetW, sheetH, lenM, 0.16, 0.18, (i + vIdx) % 2 === 1, rng.next(), 0.55 + 0.38 * f, 0.78);
        }
      } else {
      const shootLen = isWeep ? 1.36 : isBirchWeep ? 1.02 : isPine ? 0.60 : 0.88;
      const mid: V3 = [0, isWeep ? -0.02 : isPine ? 0.05 : 0.02, shootLen * 0.5];
      const tipStem: V3 = [0, isWeep ? -0.04 : isPine ? 0.12 : 0.03, shootLen * 0.85];
      addStemSegment(acc, [0, 0, 0], mid, rBase, rBase * 0.68, 3, 0.18, 0.05, 0.35);
      addStemSegment(acc, mid, tipStem, rBase * 0.68, rBase * 0.34, 3, 0.18, 0.35, 0.65);

      const slots: { p: V3; d: V3; up: V3; sc: number; f: number }[] = isPine
        ? [
            { p: [0, 0.03, shootLen * 0.36], d: [0, 0.28, 0.96], up: [0, 1, 0], sc: 1.05, f: 0.45 },
            { p: [0, 0.03, shootLen * 0.38], d: [-0.62, 0.25, 0.74], up: [-0.3, 1, 0.1], sc: 1.0, f: 0.5 },
            { p: [0, 0.03, shootLen * 0.40], d: [0.62, 0.25, 0.74], up: [0.3, 1, 0.1], sc: 1.0, f: 0.5 },
            { p: mid, d: [-0.36, 0.45, 0.81], up: [-0.2, 0.9, 0.2], sc: 0.98, f: 0.55 },
            { p: mid, d: [0.36, 0.45, 0.81], up: [0.2, 0.9, 0.2], sc: 0.98, f: 0.55 },
            { p: mid, d: [0, 0.72, 0.69], up: [0, 0.7, -0.7], sc: 0.94, f: 0.58 },
            { p: tipStem, d: [0, 0.38, 0.92], up: [0, 1, 0], sc: 1.02, f: 0.65 },
            { p: tipStem, d: [-0.42, 0.16, 0.89], up: [-0.35, 0.92, 0.1], sc: 0.95, f: 0.65 },
            { p: tipStem, d: [0.42, 0.16, 0.89], up: [0.35, 0.92, 0.1], sc: 0.95, f: 0.65 },
          ]
        : isConifer
          ? [
              { p: [0, 0.01, shootLen * 0.18], d: [-0.58, 0.02, 0.81], up: [-0.2, 0.98, 0], sc: 1.02, f: 0.35 },
              { p: [0, 0.01, shootLen * 0.20], d: [0.58, 0.02, 0.81], up: [0.2, 0.98, 0], sc: 1.02, f: 0.35 },
              { p: mid, d: [-0.66, -0.05, 0.75], up: [-0.32, 0.94, 0.1], sc: 1.04, f: 0.45 },
              { p: mid, d: [0.66, -0.05, 0.75], up: [0.32, 0.94, 0.1], sc: 1.04, f: 0.45 },
              { p: mid, d: [0, 0.14, 0.99], up: [0, 1, 0], sc: 1.05, f: 0.48 },
              { p: mid, d: [-0.36, -0.45, 0.81], up: [-0.5, 0.75, 0.3], sc: 0.96, f: 0.42 },
              { p: mid, d: [0.36, -0.45, 0.81], up: [0.5, 0.75, 0.3], sc: 0.96, f: 0.42 },
              { p: tipStem, d: [0, 0.22, 0.97], up: [0, 1, 0], sc: 0.96, f: 0.55 },
              { p: tipStem, d: [-0.38, 0.16, 0.91], up: [-0.25, 0.96, 0], sc: 0.90, f: 0.55 },
              { p: tipStem, d: [0.38, 0.16, 0.91], up: [0.25, 0.96, 0], sc: 0.90, f: 0.55 },
            ]
          : isWeep || isBirchWeep
            ? [
                { p: [0, 0, shootLen * 0.16], d: [-0.42, -0.08, 0.90], up: [-0.2, 0.98, 0], sc: 1.02, f: 0.55 },
                { p: [0, 0, shootLen * 0.24], d: [0.42, -0.10, 0.90], up: [0.2, 0.98, 0], sc: 1.02, f: 0.58 },
                { p: [0, -0.01, shootLen * 0.40], d: [-0.36, -0.14, 0.92], up: [-0.22, 0.96, 0.1], sc: 1.04, f: 0.65 },
                { p: [0, -0.02, shootLen * 0.48], d: [0.36, -0.14, 0.92], up: [0.22, 0.96, 0.1], sc: 1.04, f: 0.68 },
                { p: [0, -0.02, shootLen * 0.66], d: [-0.30, -0.18, 0.94], up: [-0.18, 0.96, 0.15], sc: 1.0, f: 0.78 },
                { p: [0, -0.03, shootLen * 0.72], d: [0.30, -0.18, 0.94], up: [0.18, 0.96, 0.15], sc: 1.0, f: 0.80 },
                { p: [0, -0.03, shootLen * 0.88], d: [-0.16, -0.20, 0.96], up: [-0.1, 0.94, 0.2], sc: 0.96, f: 0.90 },
                { p: [0, -0.04, shootLen * 0.94], d: [0.16, -0.22, 0.96], up: [0.1, 0.94, 0.2], sc: 0.96, f: 0.92 },
              ]
            : [
                { p: [0, 0.01, shootLen * 0.25], d: [-0.88, -0.04, 0.44], up: [-0.45, 0.86, 0.16], sc: 1.02, f: 0.62 },
                { p: [0, 0.01, shootLen * 0.28], d: [0.88, -0.04, 0.44], up: [0.45, 0.86, 0.16], sc: 1.02, f: 0.62 },
                { p: mid, d: [-0.56, 0.20, 0.80], up: [-0.36, 0.88, 0.2], sc: 1.05, f: 0.72 },
                { p: mid, d: [0.56, 0.20, 0.80], up: [0.36, 0.88, 0.2], sc: 1.05, f: 0.72 },
                { p: mid, d: [-0.74, -0.26, 0.62], up: [-0.46, 0.78, 0.3], sc: 0.96, f: 0.68 },
                { p: mid, d: [0.74, -0.26, 0.62], up: [0.46, 0.78, 0.3], sc: 0.96, f: 0.68 },
                { p: tipStem, d: [-0.48, 0.12, 0.86], up: [-0.28, 0.92, 0.2], sc: 1.04, f: 0.84 },
                { p: tipStem, d: [0.48, 0.12, 0.86], up: [0.28, 0.92, 0.2], sc: 1.04, f: 0.84 },
                { p: tipStem, d: [0, 0.06, 1.0], up: [0, 0.94, 0.25], sc: 1.06, f: 0.90 },
                { p: tipStem, d: [0, -0.32, 0.90], up: [0, 0.72, 0.60], sc: 0.96, f: 0.78 },
              ];

      for (let i = 0; i < slots.length; i++) {
        const sSpec = slots[i];
        blades.push({ start: acc.pos.length / 3, origin: sSpec.p });
        if (hasSprites && leafSet) {
          const sp = pickSprite(i);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.44 * scaleComp * sSpec.sc, 0.15, 0.56);
          addScannedLeafQuadSimple(
            acc,
            sSpec.p,
            sSpec.d,
            sSpec.up,
            sp,
            sheetW,
            sheetH,
            lenM,
            0.22 + 0.20 * droop,
            0.20,
            (i + vIdx) % 2 === 1,
            rng.next(),
            sSpec.f,
            isPine ? 0.52 : isConifer ? 0.46 : isWeep || isBirchWeep ? 0.78 : 0.68,
          );
        } else {
          const bLen = clamp(leafLen * 1.35 * scaleComp * sSpec.sc, 0.16, 0.52);
          addSimpleProceduralBlade(acc, sSpec.p, sSpec.d, sSpec.up, bLen, bLen * (isWeep ? 0.34 : 0.76), 0.22, rng.next(), sSpec.f);
        }
      }
      const lobeD1 = clamp(options?.lobeDensity ?? 0, 0, 1);
      if (lobeD1 > 0 && hasSprites && leafSet && !isPine && !isConifer && !isWeep && !isBirchWeep) {
        const extra1 = Math.round(9 * lobeD1);
        for (let e = 0; e < extra1; e++) {
          const az = e * 2.399963 + rng.range(-0.3, 0.3);
          const p: V3 = [Math.cos(az) * rng.range(0.10, 0.30), rng.range(-0.06, 0.12), rng.range(0.20, 0.84)];
          const d = norm(Math.cos(az) * 0.78, rng.range(-0.28, 0.36) - 0.14 * droop, Math.sin(az) * 0.68 + 0.32);
          const up = norm(Math.cos(az) * 0.32, 0.86, Math.sin(az) * 0.28);
          const sp = pickSprite(slots.length + e);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.44 * scaleComp * rng.range(0.90, 1.06), 0.15, 0.56);
          blades.push({ start: acc.pos.length / 3, origin: p });
          addScannedLeafQuadSimple(acc, p, d, up, sp, sheetW, sheetH, lenM, 0.22 + 0.20 * droop, 0.20, (e + vIdx) % 2 === 1, rng.next(), 0.72, 0.66);
        }
      }
      }
    } else if (isWeep && hasSprites && leafSet) {
      // lod === 2 for pendulous-lance: 12 golden-angle 3D hanging lance quads (soft cloud vs 4 giant blades)
      for (let i = 0; i < 12; i++) {
        const az = i * 2.399963 + vIdx * 0.9 + rng.range(-0.20, 0.20);
        const rad = 0.06 + 0.14 * ((i % 3) / 2);
        const p: V3 = [Math.cos(az) * rad, Math.sin(az) * rad, 0.08 + 0.60 * (i / 11)];
        const splay = 0.14 + 0.14 * rng.next();
        const d = norm(Math.cos(az) * splay, Math.sin(az) * splay, 0.95);
        const up: V3 = [Math.cos(az + 1.57), Math.sin(az + 1.57), 0.16];
        const sp = pickSprite(i);
        const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.38 * (0.90 + 0.20 * rng.next()), 0.20, 0.38);
        blades.push({ start: acc.pos.length / 3, origin: p });
        addScannedLeafQuadSimple(acc, p, d, up, sp, sheetW, sheetH, lenM, 0.16, 0.18, (i + vIdx) % 2 === 1, rng.next(), 0.58, 0.76);
      }
    } else {
      // lod === 2: 4 crossed cambered sprites (8 tris, 0 stem tris) preserving silhouette volume at ~64-150 m
      const slots: { p: V3; d: V3; up: V3; sc: number }[] = [
        { p: [0, 0, 0.12], d: [-0.62, 0.08, 0.78], up: [-0.36, 0.90, 0.16], sc: 1.02 },
        { p: [0, 0, 0.14], d: [0.62, 0.08, 0.78], up: [0.36, 0.90, 0.16], sc: 1.02 },
        { p: [0, 0.02, 0.34], d: [0, 0.26, 0.96], up: [0, 0.94, -0.24], sc: 1.06 },
        { p: [0, -0.02, 0.36], d: [0, -0.28, 0.94], up: [0, 0.78, 0.56], sc: 0.98 },
      ];
      for (let i = 0; i < slots.length; i++) {
        const sSpec = slots[i];
        blades.push({ start: acc.pos.length / 3, origin: sSpec.p });
        if (hasSprites && leafSet) {
          const sp = pickSprite(i * 2);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.46 * scaleComp * sSpec.sc, 0.22, 0.72);
          addScannedLeafQuadSimple(
            acc,
            sSpec.p,
            sSpec.d,
            sSpec.up,
            sp,
            sheetW,
            sheetH,
            lenM,
            0.20,
            0.20,
            (i + vIdx) % 2 === 1,
            rng.next(),
            0.55,
            isPine ? 0.52 : isConifer ? 0.46 : 0.68,
          );
        } else {
          const bLen = clamp(leafLen * 1.38 * scaleComp * sSpec.sc, 0.22, 0.68);
          addSimpleProceduralBlade(acc, sSpec.p, sSpec.d, sSpec.up, bLen, bLen * 0.78, 0.20, rng.next(), 0.55);
        }
      }
      const lobeD2 = clamp(options?.lobeDensity ?? 0, 0, 1);
      if (lobeD2 > 0 && hasSprites && leafSet && !isPine && !isConifer && !isWeep && !isBirchWeep) {
        const extra2 = Math.round(4 * lobeD2);
        for (let e = 0; e < extra2; e++) {
          const az = e * 2.399963 + rng.range(-0.3, 0.3);
          const p: V3 = [Math.cos(az) * rng.range(0.08, 0.22), rng.range(-0.04, 0.10), rng.range(0.14, 0.42)];
          const d = norm(Math.cos(az) * 0.70, rng.range(-0.24, 0.34), Math.sin(az) * 0.65 + 0.35);
          const up = norm(Math.cos(az) * 0.28, 0.88, Math.sin(az) * 0.24);
          const sp = pickSprite(slots.length + e * 2);
          const lenM = clamp((leafSet.lengthCm * sp.size / 100) * 1.46 * scaleComp * rng.range(0.92, 1.08), 0.22, 0.72);
          blades.push({ start: acc.pos.length / 3, origin: p });
          addScannedLeafQuadSimple(acc, p, d, up, sp, sheetW, sheetH, lenM, 0.20, 0.20, (e + vIdx) % 2 === 1, rng.next(), 0.55, 0.66);
        }
      }
    }

    // A leaf scan and a whole conifer spray cover very different areas. Reducing
    // both to the same number of cards thins oak and eucalyptus disproportionately.
    // Recover the missing area at each blade's petiole, leaving the shoot attached.
    const detailed = near[vIdx];
    if (detailed) {
      preserveBladeArea(acc, blades, detailed, lod);
    }
    out.push({
      form,
      spriteMapped: hasSprites,
      position: new Float32Array(acc.pos),
      normal: new Float32Array(acc.nrm),
      uv: new Float32Array(acc.uv),
      aLeafMeta: new Float32Array(acc.meta),
      index: new Uint16Array(acc.idx),
      vertexCount: acc.pos.length / 3,
      triangleCount: acc.idx.length / 3,
      baseStemRadius: rBase,
    });
  }
  return out;
}

function lerpV3(a: V3, b: V3, t: number): V3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
