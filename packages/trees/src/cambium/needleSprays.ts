import type { LeafSet, LeafSprite, NeedleSpray } from "../scans.ts";
import { Random, hashSeed } from "../random.ts";
import { linearRgb } from "../variants.ts";

/**
 * A spruce's, a fir's, a hemlock's or a larch's shoots as Cambium's twigs carry them (`ScanLook.needleSpray`), drawn
 * needle by needle over the photographs, each in its own rectangle of the sheet: a leading shoot with side shoots to
 * either hand from its foot on, a feather, its needles as long as the species' are. The photographs are one shoot or
 * three, laid some 35 cm long, and averaged down for distance their needles, a texel wide, closed to a smooth green lobe:
 * an oak's leaf from 3 to 12 m.
 *
 * The first five mips are a drawing each: its needles as wide as its texels show and as many fewer, so that a shoot's
 * edge stays broken and the sky stays between two shoots for as long as either is a texel wide. The rest, which a tree
 * shows from some 20 to 40 m on, by the size of its twigs, are the photographs' own averages, thinned for the sprays being
 * more than they were (twigs.ts, `clothedFronds`). (In the last that is drawn a shoot is a texel or two wide, and those of
 * one spray run together: so it is laid slim there, `NeedleSpray.narrow`, a brush and not a blade.)
 */

/** The alpha a twig's leaf is cut out at (engine.ts, the twigs' `Discard`). */
export const TWIG_CUT = 0.22;
/** The size of a crown's twigs beside their prototype's, where a species' own is not given (`NeedleSpray.twig`): a shoot is drawn true at this size. */
export const TWIG_SIZE = 0.75;
export const twigSize = (spray: NeedleSpray): number => spray.twig ?? TWIG_SIZE;
/** The mips that are drawn. In the next a shoot is half a texel wide, and the photographs' averages say as much. */
const DRAWN = 5;
/** How much of a shoot's outline its needles close. */
const FILLED = 0.7;
/**
 * How much of its rectangle a spray covers: what its photograph does, but where that is one fat shoot, filling a narrow
 * rectangle up to three quarters, only this much of what is over `OPEN`, or no air was left between slim ones. (A crown
 * is within 2 points of its photographs' fullness so, at every distance.)
 */
const OPEN = 0.42;
const SHUT = [0.85, 0.85, 0.8, 0.72, 0.8];
/**
 * And how much of that, now that a twig is clothed (twigs.ts, `clothedFronds`), and has more sprays. In the last that is
 * drawn as much as before: the step to the photographs' averages is long.
 */
const AIRY = [0.8, 0.8, 0.8, 0.8, 1];
/** A larch's, whose rosettes have air between them as it is. */
const AIRY_LARCH = 0.9;
const coverAt = (spray: NeedleSpray, level: number, photo: number): number =>
  // (A larch's as its photographs in the last: their next closes by a third at once.)
  spray.rosetteCm && level === DRAWN - 1 ? photo : (spray.rosetteCm ? AIRY_LARCH : AIRY[level]) * Math.min(photo, OPEN + SHUT[level] * (photo - OPEN));
/**
 * How much thinner the averages of a photograph are laid, after those that are drawn, for what it shuts of its rectangle
 * over `OPEN`: there are more of them.
 */
const FAR = 1.5;
/**
 * How far a mip's spray is turned towards its photographs' mean colour: not at all near to, where needles have the
 * photograph's greens and their twig its brown; far away as its mips mixed the two, for a tree there to keep its colour.
 */
const hueAt = (level: number): number => clamp((level - 1) / 4, 0, 1);
/** How wide a larch's rosette opens (radians). */
const FAN = 3.7;
/** How much of its leader a spray's side shoots leave, from its foot on. */
const FORKED = 0.66;
/** And how near two of one hand stand, of their width: nearer, and they close to a blade. */
const NEXT = 0.72;
/**
 * The air between two needles, in texels of the mip they are drawn for: less where a needle is no more to be told from the
 * next, and a shoot is a slim brush. (With as much there, its edge was an oak's.)
 */
const AIR = [2, 2, 2, 1.5, 0.5];
/** From where on a shoot narrows to its bud. */
const YOUNG = 0.35;
/**
 * How much shorter its last needles are, and how much closer they lie, mip by mip: near to it is a brush up to its bud (as
 * pointed there as further off, it was a thorn), further off, where it is a few texels wide, a point.
 */
const SHORT = [0.35, 0.35, 0.5, 0.55, 0.55];
const CLOSE = [0.5, 0.5, 0.65, 0.65, 0.65];
/** How far apart two side shoots of one hand are at least, in texels of the mip they are drawn for: nearer, and the sky between them closes. */
const PART = 3.6;
/** (In the last mip that is drawn, where a shoot is a texel wide: fewer were one lump.) */
const PART_LAST = 2.2;
/** How far out of its leader's needles a side shoot's own begin, of their reach: from its foot on, they closed the fork to a leaf's blade. */
const BARE = 1.1;
/** How far a needle's surface turns to its own side (of 127): a shoot is round, and no two needles shine together. */
const TURN = 110;
/** A needle's half width (cm), its light side and its shade. */
const NEEDLE = 0.055;
/** A leading shoot's twig: its half width beside its needles' length, and the widest (cm). (One width for all drew White spruce's and hemlock's crowns brown.) */
const TWIG = 0.085;
const TWIG_MOST = 0.19;
/** How much of its colour is hidden by the needles on its back, where they are `crowded`: with all of it, a shoot was a fern's leaf with its rib. */
const HIDDEN = 0.5;
/** A needle's half width: at least this much of a texel, so that it is over the cut wherever it falls. */
const THIN = 0.34;

/** How far its photographs' colours are turned to its needles' own (`NeedleSpray.hue`). The rest is what tells one needle from the next. */
const TURNED = 0.8;

type P = [number, number];
interface Shoot {
  pts: P[];
  /** Its length (cm), and how much light it has (0 deep in the spray, 1 at its rim). */
  len: number;
  lit: number;
  wood: number;
  /** Its needles' length beside the leader's. */
  slim: number;
  /** Which hand of the leader it is on, and how far up its line lies from the leader's foot, across its own way (cm). */
  hand: number;
  up: number;
  /** How much of it at its foot is bare, under its leader's needles (cm). */
  bare: number;
}
/** A side shoot's needles beside its leader's, which are the longer. */
const SLIM = 0.88;

const lum = (c: ArrayLike<number>, i = 0): number => 0.2126 * c[i] + 0.7152 * c[i + 1] + 0.0722 * c[i + 2];
/**
 * A colour (linear) of a species' photographs as daylight shows it, no lighter and no darker. The mean of some turned is
 * their mean turned: so a sheet's, by which the shader lays the species' colour over it, is `inDaylight` of its photographs'.
 */
export function inDaylight(spray: NeedleSpray, c: readonly number[]): number[] {
  if (!spray.hue) return [...c];
  const own = linearRgb(spray.hue), light = lum(c) / lum(own);
  return c.map((v, k) => v + (light * own[k] - v) * TURNED);
}
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const at = (s: Shoot, t: number): { p: P; dir: P } => {
  const f = clamp(t, 0, 1) * (s.pts.length - 1), i = Math.min(s.pts.length - 2, Math.floor(f)), k = f - i;
  const [a, b] = [s.pts[i], s.pts[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
};
const turned = ([x, y]: P, a: number): P => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/**
 * A sprite's shoots, in cm from its foot, the way it grows along +y: `left` and `right` its box's reach to either side,
 * `h` its length. As many side shoots as fill `area` (cm2) at the species' own width, and no more: the sky, or the dark
 * of the crown, is seen between them.
 */
function shootsOf(spray: NeedleSpray, left: number, right: number, h: number, area: number, rng: Random): Shoot[] {
  const reach = halfWidth(spray), filled = spray.rosetteCm ? 0.45 : FILLED;
  const grow = (from: P, dir: P, len: number, curl: number, lit: number, wood: number, slim: number, hand = 0, up = 0, bare = 0): Shoot => {
    const pts: P[] = [from];
    let d = dir, p = from;
    for (let i = 0; i < 5; i++) {
      p = [p[0] + (d[0] * len) / 5, p[1] + (d[1] * len) / 5];
      pts.push(p);
      d = turned(d, curl / 5 + rng.range(-0.05, 0.05));
    }
    return { pts, len, lit, wood, slim, hand, up, bare };
  };
  const most = spray.rosetteCm ? 0.2 : 0.14, bow = rng.range(-most, most);
  const leader = grow([0, 0], turned([0, 1], -bow / 2), h - 0.8 * spray.needleCm, bow, 0.8, 1, 1);
  // (In pairs, not quite opposite, from the leader's foot on, the lowest the longest: a feather, its leader well ahead of
  // them all. Bunched half way up and ending level, they were an oak's leaf on its stalk. As many as come nearest to filling
  // the sheet as `coverAt` says, and no more than there is sky between.)
  const slim = SLIM * reach, wanted = Math.max(0, area / (2 * reach * filled) - leader.len) / SLIM;
  let sides: Shoot[] = [], off = Infinity;
  // (A larch's long shoot bears tufts, and no room for another beside it.)
  const pairs = spray.rosetteCm ? 0 : Math.max(2, Math.floor((FORKED * leader.len * Math.sin(spray.angle)) / (NEXT * 2 * slim)));
  for (let n = pairs; n >= 2; n--) {
    const turn = new Random(hashSeed(rng.int(1 << 30) + n));
    let sum = 0;
    const these: Shoot[] = [], first = turn.next() < 0.5 ? 1 : -1;
    for (let i = 0; i < 2 * n; i++) {
      const hand = i % 2 ? -first : first, t = 0.03 + (FORKED * ((i >> 1) + (i % 2 ? 0.45 : 0) + turn.range(0, 0.2))) / n, { p, dir } = at(leader, t);
      // (As far out as the picture has room for on that side, and the less the higher up.)
      const room = Math.max(0.1, (hand > 0 ? right : left) - hand * p[0] - 0.75 * slim), out = spray.angle * turn.range(0.92, 1.08), taper = 1 - 0.6 * t;
      const len = Math.min(spray.sideCm * taper * turn.range(0.9, 1.1), (taper * room * turn.range(0.85, 1.1)) / Math.sin(0.82 * out), (1 - t) * leader.len * 0.8);
      const bare = (BARE * reach) / Math.sin(out);
      if (len < bare + slim) continue;
      these.push(grow(p, turned(dir, -hand * out), len, 0.35 * hand * out, turn.range(0.15, 0.95), 0.6, SLIM, hand, t * leader.len * Math.sin(out), bare));
      sum += len - bare;
    }
    if (Math.abs(sum - wanted) < off) [sides, off] = [these, Math.abs(sum - wanted)];
  }
  // (The shaded ones under the lit ones, the leader over them all.)
  sides.sort((a, b) => a.lit - b.lit);
  return [...sides, leader];
}

/** How far a shoot's needles stand out from its middle (cm). */
export function halfWidth(spray: NeedleSpray): number {
  return spray.rosetteCm ? 0.85 * spray.needleCm : spray.needleCm * Math.sin(spray.lean);
}

interface Layer {
  n: number;
  /** Colour times cover (linear), cover, and the surface's turn times cover. */
  rgb: Float32Array;
  a: Float32Array;
  turn: Float32Array;
}
/** From cm in a sprite to texels of the drawing, and how large a texel is (cm). */
interface Frame {
  to(p: P): P;
  back: [number, number, number, number];
  box: [number, number, number, number];
  texel: number;
}

function stroke(L: Layer, F: Frame, a: P, b: P, ra: number, rb: number, from: readonly number[], to: readonly number[], turn: P): void {
  const [ax, ay] = F.to(a), [bx, by] = F.to(b), r = Math.max(ra, rb) / F.texel + 1.2;
  const x0 = Math.max(F.box[0], Math.floor(Math.min(ax, bx) - r * 1.3)), x1 = Math.min(F.box[1], Math.ceil(Math.max(ax, bx) + r * 1.3));
  const y0 = Math.max(F.box[2], Math.floor(Math.min(ay, by) - r * 1.3)), y1 = Math.min(F.box[3], Math.ceil(Math.max(ay, by) + r * 1.3));
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1e-9;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const qx = x + 0.5 - ax, qy = y + 0.5 - ay;
      const px = F.back[0] * qx + F.back[1] * qy, py = F.back[2] * qx + F.back[3] * qy;
      const t = clamp((px * dx + py * dy) / len2, 0, 1);
      const c = clamp((ra + (rb - ra) * t - Math.hypot(px - dx * t, py - dy * t)) / F.texel + 0.5, 0, 1);
      if (c <= 0) continue;
      const i = y * L.n + x;
      for (let k = 0; k < 3; k++) L.rgb[i * 3 + k] += (from[k] + (to[k] - from[k]) * t - L.rgb[i * 3 + k]) * c;
      L.turn[i * 2] += (turn[0] - L.turn[i * 2]) * c;
      L.turn[i * 2 + 1] += (turn[1] - L.turn[i * 2 + 1]) * c;
      L.a[i] += (1 - L.a[i]) * c;
    }
  }
}

interface Hues {
  dark: number[];
  mid: number[];
  light: number[];
  wood: number[];
  /** The whole sheet's mean, its twigs in it. */
  mean: number[];
}

/** Draws one sprite's spray at one mip. */
function drawSpray(L: Layer, F: Frame, spray: NeedleSpray, shoots: readonly Shoot[], hues: Hues, seed: number, level: number): void {
  const calm = 0.6 * hueAt(level), apart = level === DRAWN - 1 ? PART_LAST : PART;
  const thin = Math.max(NEEDLE * (spray.rosetteCm ? 0.8 : 1.3), THIN * F.texel);
  // (As many needles to a side as leave air between two that the cut does not close, and never more than grow there.)
  const pitch = Math.max(0.14, (2 * thin + AIR[level] * F.texel) / Math.sin(spray.lean));
  const tone = (c: readonly number[], k: number) => c.map((v) => v * k);
  const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((v, k) => v + (b[k] - v) * t);
  // (Far off fewer side shoots, those that stay as they were, the longest first.)
  const kept: Shoot[] = [];
  for (const s of [...shoots].sort((a, b) => b.len - a.len)) if (!s.hand || kept.every((k) => k.hand !== s.hand || Math.abs(k.up - s.up) > apart * F.texel)) kept.push(s);
  shoots.forEach((s, si) => {
    if (!kept.includes(s)) return;
    const rng = new Random(hashSeed(seed + si * 131));
    const shade = 0.32 + 0.85 * s.lit, long = spray.needleCm * s.slim;
    // (Dark at its foot, light at its tip.)
    const needle = (p: P, dir: P, a: number, len: number, k: number): void => {
      const way = turned(dir, a), end: P = [p[0] + way[0] * len, p[1] + way[1] * len];
      // (None that its rectangle would cut: many ends on one line are the edge of a card.)
      const [x, y] = F.to(end);
      if (x < F.box[0] + 0.5 || x > F.box[1] - 0.5 || y < F.box[2] + 0.5) return;
      // (Its light and shade the less, the fewer stand for all: a texel light beside a dark one would glitter as one walks.)
      const lit = 1 + (k - 1) * (1 - calm);
      stroke(L, F, p, end, thin, 0.6 * thin, tone(mix(hues.dark, hues.mid, calm), lit), tone(mix(hues.mid, hues.light, clamp(1.4 * k - 0.5, 0, 1) * (1 - calm)), lit), way);
    };
    const wood = (over: number): void => {
      const own = Math.min(TWIG_MOST, TWIG * spray.needleCm) * s.wood, r = Math.max(own, 0.45 * F.texel), shown = clamp(own / r, 0, 1) * over;
      const c = tone(mix(hues.mid, hues.wood, shown), 0.8 + 0.4 * s.lit);
      for (let i = 1; i < s.pts.length; i++) stroke(L, F, s.pts[i - 1], s.pts[i], r, r * (i === s.pts.length - 1 ? 0.6 : 1), c, c, [0, 0]);
    };
    if (spray.rosetteCm) {
      // (The rosettes to either hand in turn, the bare twig between them.)
      const gap = Math.max(spray.rosetteCm, 1.7 * F.texel);
      let hand = rng.next() < 0.5 ? 1 : -1;
      for (let q = 0.3 * gap; q <= s.len; q += gap * rng.range(0.85, 1.15)) {
        const { p, dir } = at(s, q / s.len), last = q + gap > s.len, k = shade * rng.range(0.65, 1.3);
        hand = -hand;
        const out = last ? 0 : hand * rng.range(1.15, 1.5), n = Math.round(clamp((FAN * spray.needleCm) / (2 * thin + 1.4 * AIR[0] * F.texel), 5, 15));
        for (let i = 0; i < n; i++) {
          const a = ((i + rng.range(0.35, 0.65)) / n - 0.5) * FAN;
          needle(p, dir, out + a, spray.needleCm * (0.8 + 0.2 * Math.cos(a)) * rng.range(0.75, 1.1), k * rng.range(0.7, 1.3));
        }
      }
      wood(1);
      return;
    }
    // (A comb to either hand, as even as a shoot's are: jumbled, they closed to a cypress's scales. Between two of them the
    // dark of those below, short of their tips.)
    const count = Math.max(2, Math.round(s.len / pitch));
    const comb = (from: number, reach: number, light: number, loose: number): void => {
      for (let i = 0; i <= count; i++) for (const hand of [-1, 1]) {
        const t = (i + from + hand * 0.25 + rng.range(-loose, loose)) / count;
        if (t * s.len < s.bare || t > 1) continue;
        // (Shorter towards the shoot's end, where the young ones close round its bud.)
        const young = clamp((t - YOUNG) / (1 - YOUNG), 0, 1), { p, dir } = at(s, t);
        needle(p, dir, hand * spray.lean * (1 - CLOSE[level] * young) * rng.range(1 - loose, 1 + loose), long * reach * (1 - SHORT[level] * young) * rng.range(0.84, 1.08), shade * light * (0.85 + 0.3 * t) * rng.range(0.78, 1.22));
      }
    };
    comb(0.5, 0.52 * Math.max(1, spray.crowded ?? 0), 0.34, 0.1);
    comb(0, 1, 1, 0.1);
    // (Its twig, and over it the needles on its back, towards the light, seen shorter.)
    wood(1 - HIDDEN * Math.min(1, spray.crowded ?? 0));
    if (spray.crowded && F.texel < 0.25) for (let i = 0; i < 1.1 * count * spray.crowded; i++) {
      const { p, dir } = at(s, rng.next());
      needle(p, dir, spray.lean * rng.range(-0.8, 0.8), long * rng.range(0.4, 0.6), shade * rng.range(0.85, 1.3));
    }
  });
}

/** The colours a photographed sheet's needles have in their shade, their middle and their light, and its twigs' (linear). */
function huesOf(albedo: Uint8Array): Hues {
  const green: number[][] = [], brown: number[][] = [], mean = [0, 0, 0];
  let cover = 0;
  for (let i = 0; i < albedo.length; i += 4) {
    if (albedo[i + 3] < 128) continue;
    const c = [0, 1, 2].map((k) => Math.pow(albedo[i + k] / 255, 2.2));
    c.forEach((v, k) => (mean[k] += v * albedo[i + 3]));
    cover += albedo[i + 3];
    (c[0] > 1.05 * c[1] ? brown : green).push(c);
  }
  green.sort((a, b) => lum(a) - lum(b));
  const part = (list: number[][], from: number, to: number) => {
    const some = list.slice(Math.floor(from * list.length), Math.max(1, Math.ceil(to * list.length)));
    return [0, 1, 2].map((k) => some.reduce((sum, c) => sum + c[k], 0) / Math.max(1, some.length));
  };
  const mid = part(green, 0.3, 0.7);
  return { dark: part(green, 0, 0.3), mid, light: part(green, 0.75, 1), wood: brown.length ? part(brown, 0, 1) : mid.map((v) => 0.6 * v), mean: mean.map((v) => v / Math.max(1, cover)) };
}

const half = (px: Float32Array, n: number, ch: number): Float32Array => {
  const m = n >> 1, out = new Float32Array(m * m * ch);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < ch; k++) {
    const o = (2 * y * n + 2 * x) * ch + k;
    out[(y * m + x) * ch + k] = (px[o] + px[o + ch] + px[o + n * ch] + px[o + (n + 1) * ch]) / 4;
  }
  return out;
};

/** The rectangle of a sprite in a sheet drawn `n` texels square. */
const boxOf = (set: LeafSet, s: LeafSprite, n: number): [number, number, number, number] => [
  Math.round((s.x * n) / set.size[0]), Math.round(((s.x + s.w) * n) / set.size[0]), Math.round((s.y * n) / set.size[1]), Math.round(((s.y + s.h) * n) / set.size[1]),
];

/**
 * A sheet's mips, its full size first, with its sprays drawn in place of its photographs: colour (sRGB, by a gamma of
 * 2.2, as the shader reads it) and cover, and the surface's turn and the light let through. `albedo` and `normal` are
 * the photographs resampled to `size` texels square; `spanCm` says how long a sprite is laid on a twig of size 1.
 */
export function drawNeedleSprays(...of: Parameters<typeof needleSpraySteps>): { albedo: Uint8Array[]; normal: Uint8Array[] } {
  for (const steps = needleSpraySteps(...of); ; ) { const r = steps.next(); if (r.done) return r.value; }
}

/** `drawNeedleSprays` a sprite at a time: a page that shows something meanwhile takes its turn at each `yield`. */
export function* needleSpraySteps(set: LeafSet, spray: NeedleSpray, spanCm: (s: LeafSprite) => number, size: number, albedo: Uint8Array, normal: Uint8Array): Generator<undefined, { albedo: Uint8Array[]; normal: Uint8Array[] }, undefined> {
  const taken = huesOf(albedo), day = (c: number[]) => inDaylight(spray, c), size1 = twigSize(spray), narrow = spray.narrow ?? 1;
  // (Its twigs keep their brown.)
  const hues: Hues = { dark: day(taken.dark), mid: day(taken.mid), light: day(taken.light), wood: taken.wood, mean: day(taken.mean) };
  const out: { albedo: Uint8Array[]; normal: Uint8Array[] } = { albedo: [], normal: [] };
  const full = Float32Array.from({ length: size * size }, (_, i) => albedo[i * 4 + 3] / 255);
  let photo: Float32Array = full;
  let through = 0, covered = 0;
  for (let i = 0; i < size * size; i++) {
    through += normal[i * 4 + 2] * photo[i];
    covered += photo[i];
  }
  through = Math.round(through / Math.max(1, covered));
  const shoots: ReturnType<typeof shootsOf>[] = [];
  for (const [q, s] of set.sprites.entries()) {
    const u = Math.hypot(s.tip[0] - s.base[0], s.tip[1] - s.base[1]) / (spanCm(s) * size1);
    const area = coverAt(spray, 0, shutOf(photo, size, boxOf(set, s, size))) * ((narrow * s.w) / u) * (s.h / u);
    shoots.push(shootsOf(spray, (narrow * s.base[0]) / u, (narrow * (s.w - s.base[0])) / u, s.base[1] / u, area, new Random(hashSeed(4177 + q * 71))));
    yield;
  }
  for (let level = 0, n = size; level < DRAWN && n >= 1; level++, n >>= 1) {
    if (level > 0) photo = half(photo, n * 2, 1);
    const L: Layer = { n, rgb: new Float32Array(n * n * 3), a: new Float32Array(n * n), turn: new Float32Array(n * n * 2) };
    for (const [q, s] of set.sprites.entries()) {
      // (A sheet's rows run down from a shoot's tip to its foot.)
      const cm = (spanCm(s) * size1) / Math.hypot(s.tip[0] - s.base[0], s.tip[1] - s.base[1]);
      const kx = n / set.size[0] / (cm * narrow), ky = n / set.size[1] / cm;
      const F: Frame = {
        to: ([x, y]) => [((s.x + s.base[0]) * n) / set.size[0] + x * kx, ((s.y + s.base[1]) * n) / set.size[1] - y * ky],
        back: [1 / kx, 0, 0, -1 / ky], box: boxOf(set, s, n), texel: 1 / Math.sqrt(kx * ky),
      };
      drawSpray(L, F, spray, shoots[q], hues, 977 + q * 5003, level);
      yield;
    }
    out.albedo.push(new Uint8Array(n * n * 4));
    out.normal.push(new Uint8Array(n * n * 4));
    finish(set, spray, L, level, photo, hues, through, out.albedo[level], out.normal[level]);
    yield;
  }
  const whole = set.sprites.reduce((sum, s) => sum + shutOf(full, size, boxOf(set, s, size)), 0) / set.sprites.length;
  const thin = spray.rosetteCm ? 1 : clamp(1 - FAR * (whole - OPEN), 0.5, 1);
  for (const mip of averaged(albedo, size)) {
    for (let i = 0; i < mip.length; i += 4) {
      if (spray.hue) day([0, 1, 2].map((k) => Math.pow(mip[i + k] / 255, 2.2))).forEach((v, k) => (mip[i + k] = Math.round(255 * Math.pow(clamp(v, 0, 1), 1 / 2.2))));
      mip[i + 3] = Math.round(mip[i + 3] * thin);
    }
    out.albedo.push(mip);
  }
  out.normal.push(...averaged(normal, size));
  return out;
}

/** A photographed sheet's mips after those that are drawn, averaged four texels to one as the graphics card does. */
function averaged(px: Uint8Array, size: number): Uint8Array[] {
  const mips: Uint8Array[] = [];
  let from: Float32Array = Float32Array.from(px);
  for (let level = 1, n = size >> 1; n >= 1; level++, n >>= 1) {
    from = half(from, n * 2, 4);
    if (level >= DRAWN) mips.push(Uint8Array.from(from, Math.round));
  }
  return mips;
}

/**
 * Cover as a card shows it, between texels too, four places to a texel, its rim blended with the empty texels round it:
 * the share of a rectangle at each of 512 depths.
 */
function depths(a: Float32Array, n: number, [x0, x1, y0, y1]: readonly number[]): Float64Array {
  const seen = new Float64Array(513), one = 1 / Math.max(1, (x1 - x0) * (y1 - y0) * 4);
  const read = (x: number, y: number) => (x < x0 || x >= x1 || y < y0 || y >= y1 ? 0 : a[y * n + x]);
  for (let y = y0 - 1; y < y1; y++) for (let x = x0 - 1; x < x1; x++) {
    const p = read(x, y), q = read(x + 1, y), u = read(x, y + 1), v = read(x + 1, y + 1);
    if (p + q + u + v === 0) continue;
    for (const [fx, fy] of PLACES) {
      if ((x < x0 && fx < 0.5) || (x === x1 - 1 && fx > 0.5) || (y < y0 && fy < 0.5) || (y === y1 - 1 && fy > 0.5)) continue;
      seen[Math.min(512, Math.floor(512 * ((p * (1 - fx) + q * fx) * (1 - fy) + (u * (1 - fx) + v * fx) * fy)))] += one;
    }
  }
  for (let i = 511; i >= 0; i--) seen[i] += seen[i + 1];
  return seen;
}
const PLACES = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;

/** How much of a sprite's rectangle a twig's leaf leaves shut at a mip whose cover is `a`. */
const shutOf = (a: Float32Array, n: number, box: readonly number[]): number => depths(a, n, box)[Math.ceil(512 * TWIG_CUT)];

/** A mip's texels from its drawing: as much of each sprite over the cut as of its photograph, and its mean colour. */
function finish(set: LeafSet, spray: NeedleSpray, L: Layer, level: number, photo: Float32Array, hues: Hues, through: number, albedo: Uint8Array, normal: Uint8Array): void {
  const { n, a } = L, { mean } = hues, gain = new Float32Array(n * n).fill(1);
  for (const s of set.sprites) {
    const box = boxOf(set, s, n), [x0, x1, y0, y1] = box;
    if ((x1 - x0) * (y1 - y0) < 6) continue;
    const want = coverAt(spray, level, shutOf(photo, n, box)), own = depths(a, n, box);
    let cut = 512;
    while (cut > 8 && own[cut] < want) cut--;
    const k = (512 * TWIG_CUT) / cut;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) gain[y * n + x] = k;
  }
  // (As light as the photographs are together, and near to in their own greens and their twigs' brown, side by side, where the
  // photographs' mips mixed them to an olive.)
  const sum = [0, 0, 0];
  let cover = 0;
  for (let i = 0; i < n * n; i++) {
    if (a[i] * gain[i] < TWIG_CUT) continue;
    cover++;
    for (let k = 0; k < 3; k++) sum[k] += L.rgb[i * 3 + k] / a[i];
  }
  const far = hueAt(level), light = lum(mean) / Math.max(1e-6, lum(sum));
  const tint = sum.map((v, k) => (light * (1 - far) + (mean[k] / Math.max(1e-6, v)) * far) * cover);
  for (let i = 0; i < n * n; i++) {
    const c = a[i];
    for (let k = 0; k < 3; k++) albedo[i * 4 + k] = Math.round(255 * Math.pow(clamp(c > 0.02 ? (L.rgb[i * 3 + k] / c) * tint[k] : mean[k], 0, 1), 1 / 2.2));
    albedo[i * 4 + 3] = Math.round(255 * Math.min(1, c * gain[i]));
    normal[i * 4] = Math.round(128 + (c > 0.02 ? (TURN * L.turn[i * 2]) / c : 0));
    normal[i * 4 + 1] = Math.round(128 + (c > 0.02 ? (TURN * L.turn[i * 2 + 1]) / c : 0));
    normal[i * 4 + 2] = through;
    normal[i * 4 + 3] = 255;
  }
}
