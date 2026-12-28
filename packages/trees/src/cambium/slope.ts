// A tree on sloping ground.
//
// Its trunk grows up, not square to the ground, and its base runs down to where it meets the hill (geometry.ts). Its
// crown is grown there: the hill hides the low sky on its own side (sky.ts), shoots turn from the hill and stop short of
// it, and limbs settle over it (simulate.ts).
//
// Its trunk and limbs need more than that. Every Cambium tree lays them out in a plan before it grows (scaffold.ts), and
// the plan is of a tree on level ground: left alone, the crown on a slope of 30 degrees kept its reach on every side and
// ran into the hill. So a tree on a slope is grown twice. The first time shows what light the leaves of each arm of the plan
// have there, against the same arm on level ground, and the second time each arm goes where that light takes it
// (`limbAnswers`):
//
//   how far    its leaves feed it as the square of its length, times their light; its wood costs as the cube. Where the
//              two meet, its length goes as the light;
//   which way  it is turned with the light its leaves see, as far as its kind follows light.
//
// The trunk is turned down the hill, to where the sky is open, but it holds itself up as well: it stands where its kind's
// pull to the light and its pull upright meet (`stemAnswer`).
//
// Nothing else is set for the slope. What has been measured is not put in here: it has to come out.
//
//   Trunks  Of some 299,000 leaning ones, 71 % leaned down the hill: beech 77 %, oak 74 %, pine 63 %, Douglas fir 61 %,
//           spruce 52 %, which is chance (Lamprecht et al. 2020, laser scans, Germany). On slopes of 32 to 38 degrees an
//           oak leaned most and a conifer least, as they follow light (Matsuzaki et al. 2006).
//   Crowns  They stand displaced down the hill, broadleaves' more than conifers', and more on steeper ground and among
//           others (Getzin and Wiegand 2007; Perles-Garcia et al. 2022).
//
// For a tree alone it is little, as most of a crown's light is from above. In a wood it is more: the neighbours up the hill
// stand higher, and shade that side (stand.ts `standShare`). Not here, as nothing steady was found: a base bent by the hill
// (that is snow and light, not creeping soil: Phipps 1974), a trunk wider one way, roots to one side.

import { type Slope } from "../stand.ts";
import { type ScaffoldNode } from "./scaffold.ts";

/** What the leaves an arm of the plan bears have, with all the arms that grow on: how many, and the sums of their light and of where it comes from. */
export interface LimbLight { from?: number; leaves: number; sky: number; x: number; y: number; z: number }

/** How an arm answers the light it has: how many times as far it reaches, and how its up is turned, along x and z. */
export interface LimbAnswer { reach: number; x: number; z: number }

/** How far the ground rises at (x, z), over the ground at the tree's foot. */
export function riseAt(slope: Slope | undefined, x: number, z: number): number {
  return slope ? slope[0] * x + slope[1] * z : 0;
}

/** A trunk's surface on one side of it, at a height over the ground there: how far out it is, and how that changes with the height and round it. */
export type TrunkSide = (up: number) => readonly [out: number, byHeight: number, byAngle: number];

/**
 * How far over the tree's foot the ground is that one side of its trunk stands on at a height `h`, and how that changes
 * round it and with the height. `level`: that side as it is on level ground (`TrunkSide`).
 *
 * A trunk's base on a slope is the one it has on level ground, each side of it on the ground under it. Up the hill that is
 * the ground at its outer edge. Down the hill the ground lies lower the further out the wood is, so there each height
 * stands on the ground right under it: the widening then follows the hill down instead of ending in a step.
 */
export function groundUnder(slope: Slope, angle: number, h: number, level: TrunkSide): [ground: number, byAngle: number, byHeight: number] {
  const c = Math.cos(angle), s = Math.sin(angle), rise = slope[0] * c + slope[1] * s, turn = slope[1] * c - slope[0] * s;
  const [edge, , edgeTurn] = level(0);
  if (rise >= 0) return [rise * edge, turn * edge + rise * edgeTurn, 0];
  // (As far out as its surface is at the height it then has over the ground; the further out, the higher, the narrower.)
  let out = edge, at = level(h - rise * out);
  for (let k = 0; k < 6; k++) {
    out = Math.max(0, out - (out - at[0]) / (1 + at[1] * rise));
    at = level(h - rise * out);
  }
  const give = 1 + at[1] * rise, byHeight = at[1] / give, byAngle = (at[2] - at[1] * turn * out) / give;
  // (From one rule to the other with no crease between them, on the sides that face along the hill.)
  const steep = Math.hypot(slope[0], slope[1]), k = Math.min(1, (-1.5 * rise) / steep), part = k * k * (3 - 2 * k), partTurn = k < 1 ? (6 * k * (1 - k) * -1.5 * turn) / steep : 0;
  const reach = edge + (out - edge) * part;
  return [rise * reach, turn * reach + rise * (edgeTurn + (byAngle - edgeTurn) * part + (out - edge) * partTurn), rise * byHeight * part];
}

/**
 * A trunk's widening toward its base, over what it has by its own taper: how much it is at a height, and its change.
 * `radiusAt`: the trunk's radius by height as on level ground; `top`: where the widening ends.
 */
export function widening(radiusAt: (h: number) => number, top: number): (h: number) => readonly [more: number, byHeight: number] {
  // (Its own taper is as much as there is above the widening, or all the way down from its end where that is less: a trunk
  // that divides low down narrows more above than it does by itself.)
  const end = radiusAt(top);
  let taper = (end - radiusAt(1.4 * top)) / (0.4 * top);
  for (let i = 0; i < 24; i++) taper = Math.min(taper, (radiusAt((i / 24) * top) - end) / (top * (1 - i / 24)));
  taper = Math.max(0, taper);
  const more = (h: number) => (h >= top ? 0 : Math.max(0, radiusAt(Math.max(0, h)) - end - taper * (top - Math.max(0, h))));
  return (h) => [more(h), h <= 0 || h >= top ? 0 : (more(h + 0.01) - more(h - 0.01)) / 0.02];
}

/** Where a trunk's widening ends, for the height its flare falls off over (`flareH`). */
export const SWELL_TOP = 3;

/** The arm the stem is, among the answers: the plan's first piece, which is no limb's. */
export const STEM = 0;

/**
 * How a stem answers the light on a slope. It holds itself up, and turns to where the light comes from: it stands where
 * its kind's two pulls, `follows` (`phototropism`) and `upright` (`leaderGravitropism`), meet.
 *
 * Its light is that of the open sky, which it reaches with its top, less what the hill hides. Of an even sky a slope hides
 * a wedge as wide as its own angle, and what is left comes from half that angle out of the vertical, down the hill.
 * Neighbours change nothing in that: on a slope the tops of a wood rise with it, one behind the other. (Not the light its
 * leaves have, as for the limbs: a leaf lies flat, and takes little of the low light that a stem is turned by.)
 */
export function stemAnswer(slope: Slope, follows: number, upright: number): LimbAnswer {
  const steep = Math.hypot(slope[0], slope[1]), pull = Math.max(0, follows), hold = Math.max(0, upright);
  if (!(steep > 0) || !(pull > 0)) return { reach: 1, x: 0, z: 0 };
  const half = 0.5 * Math.atan(steep), turn = (pull * Math.sin(half)) / (hold + pull * Math.cos(half));
  return { reach: 1, x: (-slope[0] / steep) * turn, z: (-slope[1] / steep) * turn };
}

/** The least and the most an arm's reach may change: past these the plan's own forks no longer fit it. */
const REACH_LEAST = 0.6, REACH_MOST = 1.4;
/** An arm of this many leaves is taken half at its own light and half at that of the arm it grows on: one leaf more or less, on so few, is chance. */
const FEW_LEAVES = 8;

/**
 * What each arm does on a slope, from the light its leaves have there and had on level ground (by arm, `ScaffoldNode.limb`).
 * `follows`: how far its kind turns with the light (`phototropism`). All of them together keep the reach they had, as a
 * tree's width is given: light only shares it out.
 */
export function limbAnswers(level: ReadonlyMap<number, LimbLight>, slope: ReadonlyMap<number, LimbLight>, follows: number): Map<number, LimbAnswer> {
  const answers = new Map<number, LimbAnswer>();
  let sum = 0, leaves = 0;
  // (An arm's number is higher than that of the arm it grows on.)
  for (const limb of [...level.keys()].sort((a, b) => a - b)) {
    const a = level.get(limb)!, b = slope.get(limb), under = a.from === undefined ? undefined : answers.get(a.from);
    if (!b || !(a.sky > 0) || !(b.sky > 0) || !(a.y > 0) || !(b.y > 0)) {
      if (under) answers.set(limb, { ...under });
      continue;
    }
    const own = { reach: (b.sky / b.leaves) / (a.sky / a.leaves), x: follows * (b.x / b.y - a.x / a.y), z: follows * (b.z / b.y - a.z / a.y) };
    const sure = under ? Math.min(a.leaves, b.leaves) / (Math.min(a.leaves, b.leaves) + FEW_LEAVES) : 1;
    const answer = under ? { reach: under.reach + (own.reach - under.reach) * sure, x: under.x + (own.x - under.x) * sure, z: under.z + (own.z - under.z) * sure } : own;
    answers.set(limb, answer);
    if (a.from !== undefined) continue;
    sum += a.leaves * answer.reach;
    leaves += a.leaves;
  }
  for (const a of answers.values()) a.reach = Math.min(REACH_MOST, Math.max(REACH_LEAST, (a.reach * leaves) / sum));
  return answers;
}

/**
 * Name each arm of a plan: the wood from where it leaves the stem, or from a fork, on to the next. Side shoots are of the
 * arm they stand on. `whole`: a plant of many stems, each an arm of its own.
 */
export function nameLimbs(nodes: ScaffoldNode[], whole: boolean): void {
  const arms = new Uint8Array(nodes.length);
  for (let i = 1; i < nodes.length; i++) if (!nodes[i].sideShoot && arms[nodes[i].parent] < 2) arms[nodes[i].parent]++;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i], on = nodes[n.parent];
    if (on.limb === undefined) n.limb = whole || n.order > 0 ? i : undefined;
    else n.limb = !n.sideShoot && arms[n.parent] > 1 ? i : on.limb;
  }
}

/** Lay the stem and each arm where its light takes it (`limbAnswers`), piece by piece from the ground up, and what grows on it along. */
export function answerLight(nodes: ScaffoldNode[], answers: ReadonlyMap<number, LimbAnswer>): void {
  const was = nodes.map((n) => [...n.point] as [number, number, number]);
  for (let i = 1; i < nodes.length; i++) {
    const { limb, point, parent } = nodes[i], answer = answers.get(limb ?? STEM);
    const reach = answer?.reach ?? 1, from = nodes[parent].point;
    const x = (was[i][0] - was[parent][0]) * reach, y = was[i][1] - was[parent][1], z = (was[i][2] - was[parent][2]) * reach;
    // (Turned as up is turned to where the light went: about the level line across it.)
    const turn = answer ? Math.hypot(answer.x, answer.z) : 0;
    const u = turn > 1e-6 ? answer!.x / turn : 0, w = turn > 1e-6 ? answer!.z / turn : 0, cos = 1 / Math.hypot(1, turn), sin = turn * cos;
    const along = x * u + z * w, more = along * cos + y * sin - along;
    point[0] = from[0] + x + u * more;
    point[1] = from[1] + y * cos - along * sin;
    point[2] = from[2] + z + w * more;
  }
}
