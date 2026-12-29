import { breastHeight } from "../grow.ts";
import type { GrownTree, Skeleton } from "../tree.ts";
import { type CambiumDna, fullyWeeps } from "./dna.ts";
import { slenderMost } from "./slender.ts";

/**
 * Three published sets of measured stems, by the country they were measured in: how wide a stem is at a share `z` of its
 * height, for its width at 1.3 m (cm) and its height (m). A set is only there for the kinds it has.
 */
const UKRAINE = {
  pine: [0.97673, 1, 0.0094, 0.43295, -0.34121, 0.4669, 0.1834, -0.00444, 0.06732],
  birch: [0.94447, 0.94671, 0.07287, 0.59929, -0.28265, 0.49778, 0.82755, 0.00599, 0.07901],
  spruce: undefined,
};
const NORWAY = {
  pine: [1.14798036, 0.90295964, 1.00118665, 0.24116857, -0.09667025, -0.50359177, 0.32132441, 0.05546691],
  birch: [0.9810885, 0.9936293, 0.9941538, 0.8526987, -0.1819791, 0.4687623, -0.2198294, 0.1591102],
  spruce: [1.062501, 0.9590684, 0.9982461, 2.2909135, -0.520123, 3.8808849, -2.1078922, 0.1695809],
};
const LITHUANIA = {
  pine: [0.0734, 1.1571, 0.9282, -0.245, 0.5821, -1.3718, 0.3076, -1.9119, 5.0282, 0.3],
  birch: [0.3393, 0.9509, 0.9908, 0.3502, -0.018, -0.9653, 0.0869, -1.3239, 9.6494, 0.13],
  spruce: [0.3376, 0.9468, 0.9578, -0.2098, 0.122, -1.186, 0.0339, -0.8099, 7.9206, 0.25],
};
export type StemKind = keyof typeof NORWAY;

/** How wide a stem is at `z` by each set (cm). */
function widths(kind: StemKind, D: number, H: number, z: number): number[] {
  const a = UKRAINE[kind], b = NORWAY[kind], c = LITHUANIA[kind], out: number[] = [];
  if (a) {
    const q = 1 - Math.cbrt(z), x = q / (1 - Math.cbrt(1.3 / H));
    out.push(a[0] * D ** a[1] * H ** a[2] * x ** (a[3] * z ** 4 + a[4] / Math.exp(D / H) + a[5] * x ** 0.1 + a[6] / D + a[7] * H ** q + a[8] * x));
  }
  const s = (1 - Math.sqrt(z)) / (1 - Math.sqrt(0.2));
  out.push(b[0] * D ** b[1] * b[2] ** D * s ** (b[3] * z * z + b[4] * Math.log(z + 0.001) + b[5] * Math.sqrt(z) + b[6] * Math.exp(z) + (b[7] * D) / H));
  // (This set has a curve for the butt and one for the rest, a step of 4 % between them: here the one goes over into the other.)
  const butt = (c[6] - c[7] * (1 - Math.exp((1 - c[8]) * z))) ** (1 / (1 - c[8])), rest = c[4] * (z - 1) + c[5] * (z * z - 1);
  const u = Math.min(1, Math.max(0, (z - c[9]) / 0.16 + 0.5)), part = u * u * (3 - 2 * u);
  out.push((c[0] + c[1] * D ** c[2] * (1 - z ** 8 + 0.0001) ** c[3]) * (butt + part * (rest - butt)));
  return out;
}

/** The curves are of trees over some 5 m: a smaller one is taken for one of 5 m of its form, and from there to `YOUNGEST` (m) it goes back to the stem it grew. */
const SMALLEST = 5, YOUNGEST = 2;

/** A stem's radius at `z` of its height, as a share of what it is at `from` of it: the mean of the sets. */
export function stemShare(kind: StemKind, D: number, H: number, z: number, from: number): number {
  const up = Math.max(1, SMALLEST / H), at = widths(kind, D * up, H * up, Math.min(z, 1 - 1e-6)), foot = widths(kind, D * up, H * up, from);
  return at.reduce((sum, w, k) => sum + w / foot[k], 0) / at.length;
}

/** The thickest a limb is where it leaves, as a share of the stem there. (Not measured: our own figures.) */
const LIMB: Record<StemKind, number> = { pine: 0.6, birch: 0.6, spruce: 0.4 };
/**
 * What stands on a stem's end goes on from it if it rises from there, is at least this share as thick, and, there and at
 * each fork further on, at least this share of the thickest.
 */
const GOES_ON = 0.25, GOES_ON_BESIDE = 0.4;
/**
 * From here up (a share of its height), or over the last so much of it where it ends lower, a stem is a cone to its end:
 * a twig, or this share of the curve, and never thicker than it grew.
 */
const CONE_FROM = 0.9, CONE_LEAST = 0.04, ENDS = 0.75;

/**
 * Give the stem of a finished tree the taper of measured ones (`stemTaper`). As many pipes run through a stem at its
 * lowest limb as at its foot, so it grew as thick there. Its radius at breast height stays, with all under it. Where it
 * forks at its end the leaders have its cross section together: the one that goes highest is the stem from there on, and
 * the others are no more than one limb between them. A limb too thick for the stem now gives way with all that is on it,
 * by a power of how much thicker the wood is than the twigs it ends in, so those stay as they are.
 */
export function taperStem(tree: GrownTree, dna: CambiumDna): GrownTree {
  const { skeleton: sk, size } = tree, { count, parent, order, x, y, z, radius: grown } = sk;
  if (!dna.stemTaper || !count) return tree;
  const kind = dna.twigForm === "pine-tuft" ? "pine" : dna.twigForm === "conifer-comb" || dna.twigForm === "scale-pad" ? "spruce" : "birch";
  const radius = grown.slice(), breast = breastHeight(size) - 1e-4, kids: number[][] = Array.from({ length: count }, () => []);
  const highest = Int32Array.from({ length: count }, (_, i) => i);
  // The thickest twig each node ends in. (Wood that ends thicker than a twig is a stub, and gives way like the rest.)
  const twig = new Float64Array(count);
  for (let i = count - 1; i >= 0; i--) {
    const p = parent[i];
    if (!kids[i].length) twig[i] = Math.min(grown[i], 0.002 * dna.tipRadiusMm);
    if (p < 0) continue;
    kids[p].push(i);
    twig[p] = Math.max(twig[p], twig[i]);
    if (y[highest[i]] > y[highest[p]]) highest[p] = highest[i];
  }
  const goesHighest = (of: readonly number[]): number => of.reduce((a, b) => (a < 0 || y[highest[b]] > y[highest[a]] ? b : a), -1);
  // (The wood ends a little under the leaves, and a tree grown to its own size may be lower than the one asked for.)
  const top = grown.reduce((most, _, i) => Math.max(most, y[i]), 0), tall = Math.min(1.1 * top, Math.max(top, size.height));
  // Which nodes are the stem's, and by what power each limb gives way.
  const stem = new Uint8Array(count), power = new Float64Array(count).fill(1);
  let taper = 0;
  const give = (i: number, most: number): number => {
    const to = grown[i] * Math.min(1, Math.max(twig[i], most) / grown[i]) ** taper;
    if (to < grown[i]) power[i] = Math.log(to / twig[i]) / Math.log(grown[i] / twig[i]);
    return to;
  };
  for (let root = 0; root < count; root++) {
    if (parent[root] >= 0) continue;
    const line = [root];
    for (let i = root; i >= 0; ) if ((i = goesHighest(kids[i].filter((c) => order[c] === 0))) >= 0) line.push(i);
    const fork = line[line.length - 1], over = line.findIndex((i) => y[i] >= breast);
    if (over < 1) continue;
    const a = line[over - 1], b = line[over], foot = grown[a] + ((breast - y[a]) / (y[b] - y[a])) * (grown[b] - grown[a]);
    // The leader, and how far along it each of its nodes is: it may lean, but it thins evenly on its way.
    const leader: number[] = [], way = [0];
    for (let at = fork; at >= 0; ) {
      const thickest = Math.max(at === fork ? GOES_ON * grown[at] : 0, ...kids[at].map((c) => GOES_ON_BESIDE * grown[c]));
      const on = goesHighest(kids[at].filter((c) => grown[c] >= thickest && y[highest[c]] > y[at]));
      if (on >= 0) {
        leader.push(on);
        way.push(way[way.length - 1] + Math.hypot(x[on] - x[at], y[on] - y[at], z[on] - z[at]));
      }
      at = on;
    }
    // (A stem of several is as tall as its own wood is beside the others'.)
    const height = (tall * y[highest[root]]) / top, first = leader[0] ?? -1, end = leader[leader.length - 1] ?? fork, ends = y[end];
    taper = dna.stemTaper * Math.min(1, Math.max(0, (height - YOUNGEST) / (SMALLEST - YOUNGEST)));
    const share = (h: number): number => foot * stemShare(kind, 200 * foot, height, h / height, breast / height);
    const cone = Math.min(CONE_FROM * height, ends - CONE_LEAST * height), from = share(cone), last = Math.min(grown[end], Math.max(twig[end], ENDS * share(ends)));
    const wide = (h: number): number => (h <= cone ? share(h) : last + (from - last) * ((ends - h) / (ends - cone)));
    const set = (i: number, h: number, part: number): void => { if (y[i] > breast + 2e-4) radius[i] = Math.max(twig[i], grown[i] ** (1 - taper) * (part * wide(h)) ** taper); };
    // (A leader is no thicker than other wood with so little beyond it: a thick old pine's would end blunt. The stem
    // under it comes down to that over a way.)
    const long = way[way.length - 1];
    const hold = (i: number, beyond: number): void => { if (y[i] > breast + 2e-4) radius[i] = Math.min(radius[i], slenderMost(beyond, last, true)); };
    for (const i of line) {
      set(i, y[i], 1);
      if (first >= 0) hold(i, long + 2 * (y[fork] - y[i]));
    }
    // The leaders' parts of the stem's cross section. (Where none goes on from it, what stands there are limbs like any other.)
    const arms = kids[fork].filter((c) => c !== first), all = Math.hypot(...arms.map((c) => grown[c])), most = LIMB[kind] * radius[fork];
    const theirs = Math.hypot(...arms.map((c) => give(c, first < 0 ? most : (most * grown[c]) / all)));
    const part = Math.sqrt(Math.max(0, 1 - (theirs / radius[fork]) ** 2));
    leader.forEach((i, k) => {
      set(i, y[fork] + ((ends - y[fork]) * way[k + 1]) / long, part);
      hold(i, long - way[k + 1]);
    });
    line.push(...leader);
    for (const i of line) stem[i] = 1;
    for (const i of line) if (i !== fork) for (const c of kids[i]) if (!stem[c]) give(c, LIMB[kind] * radius[i]);
  }
  for (let i = 0; i < count; i++) {
    const p = parent[i];
    if (stem[i] || p < 0) continue;
    if (!stem[p]) power[i] = power[p];
    if (power[i] !== 1) radius[i] = twig[i] * (grown[i] / twig[i]) ** power[i];
  }
  if (dna.limbWood) weighLimbs(sk, radius, stem, twig, LIMB[kind], dna.limbWood * stoutness(sk, radius, stem, tall, breast) ** SLENDER * (10 / tall) ** TALLER, fullyWeeps(dna) > 0);
  // (Nothing is thinner than what it carries.)
  for (let i = count - 1; i > 0; i--) if (parent[i] >= 0) radius[parent[i]] = Math.max(radius[parent[i]], radius[i]);
  return { ...tree, skeleton: { ...sk, radius } };
}

/** By what power of its stem's thickness for its height a tree has more wood in its branches (`limbWood`), and by what power of its height, from ten metres on, less. */
const SLENDER = 1.1, TALLER = 0.5;
/** The least and the most the limbs a tree grew are thinned or thickened to have the wood they should. */
const THINNED_MOST = 0.5, THICKENED_MOST = 2.4;
/** How stout branch wood may get by it for the wood beyond it, of radius r and with its farthest tip l away: l = STOUTEST * (2r)^(2/3), in metres, over the thickness of that tip. */
const STOUTEST = 6.5;
/** The same for the wood behind shoots as thin as hair: as the plan's limbs are held to when they grow. */
const HAIRY_STOUTEST = 7;

/** How thick a tree's stem is at breast height for its height, in centimetres a metre. */
function stoutness({ count, parent, y }: Skeleton, radius: ArrayLike<number>, stem: Uint8Array, tall: number, breast: number): number {
  let area = 0;
  for (let i = 1; i < count; i++) if (stem[i] && y[i] >= breast && y[parent[i]] < breast) area += radius[i] ** 2;
  return (200 * Math.sqrt(area)) / tall;
}

/**
 * Give the branches of a finished tree the wood that measured ones have for their stem: `share` of the stem's. How thick a
 * limb grew goes with what it bears, and that with how wide a crown was asked for, so a small slim birch had half the wood
 * in its branches that it should and a wide one twice. All get thicker or thinner alike down to their twigs, which stay as
 * they are, and none thicker than `most` of the stem where it leaves, or than what is beyond it asks for (STOUTEST). `hairy`: nor was any
 * laid as it asks, as an old weeping tree's was not.
 */
function weighLimbs({ count, parent, x, y, z }: Skeleton, radius: Float32Array | Float64Array, stem: Uint8Array, twig: Float64Array, most: number, share: number, hairy: boolean): void {
  const long = new Float64Array(count), room = new Float64Array(count).fill(THICKENED_MOST), reach = new Float64Array(count), stoutest = Float64Array.from(radius, (r) => Math.max(0.002, r));
  let trunk = 0;
  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p < 0) continue;
    long[i] = Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    if (stem[i]) trunk += (long[i] * (radius[i] ** 2 + radius[i] * radius[p] + radius[p] ** 2)) / 3;
    else if (!stem[p]) room[i] = room[p];
    else if (radius[i] > twig[i]) room[i] = Math.max(1, Math.min(room[i], (most * radius[p] - twig[i]) / (radius[i] - twig[i])));
  }
  for (let i = count - 1; i > 0; i--) {
    const p = parent[i];
    if (p >= 0 && reach[i] + long[i] > reach[p]) [reach[p], stoutest[p]] = [reach[i] + long[i], stoutest[i]];
  }
  for (let i = 1; i < count; i++) stoutest[i] += 0.5 * (reach[i] / STOUTEST) ** 1.5;
  const at = (i: number, by: number): number => {
    const r = twig[i] + (radius[i] - twig[i]) * Math.min(by, room[i]);
    return r > radius[i] ? Math.max(radius[i], Math.min(r, stoutest[i])) : r;
  };
  let lo = THINNED_MOST, hi = THICKENED_MOST;
  for (let k = 0; k < 16; k++) {
    const by = 0.5 * (lo + hi);
    let wood = 0;
    for (let i = 1; i < count; i++) {
      const p = parent[i];
      if (p < 0 || stem[i]) continue;
      const r = at(i, by), q = stem[p] ? r : at(p, by);
      wood += (long[i] * (r * r + r * q + q * q)) / 3;
    }
    if (wood < share * trunk) lo = by;
    else hi = by;
  }
  for (let i = 1; i < count; i++) if (parent[i] >= 0 && !stem[i]) radius[i] = at(i, hi);
  if (!hairy) return;
  // (Shoots as thin as hair ask for less under them than the wood was laid with, and than their ends had before this.)
  const end = Float64Array.from(radius, (r) => Math.max(0.002, r));
  for (let i = count - 1; i > 0; i--) if (parent[i] >= 0 && reach[parent[i]] === reach[i] + long[i]) end[parent[i]] = end[i];
  for (let i = 1; i < count; i++) if (parent[i] >= 0 && !stem[i]) radius[i] = Math.min(radius[i], end[i] + 0.5 * (reach[i] / HAIRY_STOUTEST) ** 1.5);
}
