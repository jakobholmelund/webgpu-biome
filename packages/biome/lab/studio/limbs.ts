// A grown tree's main limbs by name, and what is done to a tree once it stands: a limb cut off where it leaves the trunk,
// a limb bent with all it bears, all of them raised or let hang, its wood made crooked, the whole of it leaning as in a
// steady wind, its leaves thinned. Plain arithmetic on the tree as it was grown (webgpu-trees, `GrownTree`): nothing is
// grown again, so it takes a moment, and the limbs stay the same limbs. (The grower has genes for some of this. Asked
// for limbs that rise or a tree grown in wind, it changes them by a few degrees and deals another tree: measured on six
// kinds, 29 December 2026.) The names are given to the tree as it grew, so whatever is done after, they stay; and one
// tree has the same names wherever it is grown.

import type { GrownTree } from "webgpu-trees";

/** Wood that bears more than this share of the leaves is still trunk, whatever it came from: an oak's goes on through its first forks. */
const TRUNK = 0.22;
/** A branch that bears less than this share of the leaves is a twig on the trunk, and has no name. */
const NAMED = 0.004;

export interface Limb {
  name: string;
  /** Its first node; and how high it leaves the trunk (m), 0 for a stem of its own. */
  node: number;
  high: number;
  /** Which way it goes: degrees round the tree from its front (+z), 90 to the right of who looks at the front (+x). */
  way: number;
  /** How steeply it rises to the middle of its leaves: 0 level, 90 upright, less than 0 hanging. */
  rises: number;
  /** From the trunk to its farthest end along the wood, and through at its foot (m). */
  long: number;
  thick: number;
  /** How much of the tree's leaves it bears, 0..1. */
  bears: number;
  /** A stem from the ground, of a tree with several. */
  stem?: true;
}
export interface Bend { /** Degrees raised, or lowered where less than 0. */ up: number; /** Degrees round the trunk, the way `Limb.way` counts. */ round: number }
/** What is done to a tree by hand. */
export interface Work {
  cuts: readonly string[];
  /** Every limb that leaves the trunk lower than this is off (m). */
  clear: number;
  bends: Readonly<Record<string, Bend>>;
  /** How its limbs go, beside how they grew: -1 lowered to 1 raised; -1 their ends turned up to 1 hanging; 0 as they grew to 1 crooked. */
  rise: number;
  droop: number;
  gnarled: number;
  /** How far it leans (degrees at its foot), and which way (as `Limb.way`). */
  lean: number;
  toward: number;
  /** How much it is in leaf: 1 as it grew. */
  leaves: number;
}
export const NO_WORK: Work = { cuts: [], clear: 0, bends: {}, rise: 0, droop: 0, gnarled: 0, lean: 0, toward: 90, leaves: 1 };
/** Degrees that every limb is raised at most by `rise`, that its end hangs by `droop`, and the most a tree leans. */
const RAISED = 28, HUNG = 50;
export const MOST_LEAN = 30;

type V3 = [number, number, number];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const DEG = 180 / Math.PI, turnOf = (x: number, z: number) => (((Math.atan2(x, z) * DEG) % 360) + 360) % 360;
/** A number of its own for each pair, 0..1, always the same. */
const chance = (i: number, salt: number) => { let h = Math.imul(i ^ Math.imul(salt, 0x9e3779b1), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

/** A branch off the trunk, with everything on it. */
interface Bough extends Omit<Limb, "name"> { nodes: number[]; sprays: number[] }
interface Anatomy {
  /** 1 where the wood is trunk. */
  trunk: Uint8Array;
  /** What each piece of wood bears: its leaves, as an area; and all of them. */
  leaf: Float64Array;
  boughs: Bough[];
  /** Which bough each piece of wood is of, -1 the trunk; how far out along it, 0..1; and where its own line of wood began. */
  of: Int32Array;
  out: Float32Array;
  line: Int32Array;
}
const known = new WeakMap<GrownTree, Anatomy>();
function anatomyOf(tree: GrownTree): Anatomy {
  const had = known.get(tree);
  if (had) return had;
  const s = tree.skeleton, { twigs } = tree.cambium!, n = s.count, leaf = new Float64Array(n), at = new Float64Array(3 * n), far = new Float64Array(n), from = new Float64Array(n), trunk = new Uint8Array(n), of = new Int32Array(n).fill(-1), out = new Float32Array(n), line = new Int32Array(n), next = new Int32Array(n).fill(-1);
  let all = 0, stems = 0;
  for (let i = 0; i < twigs.count; i++) {
    const a = twigs.scale[i] ** 2, k = twigs.nodeIndex[i];
    leaf[k] += a; at[3 * k] += a * twigs.x[i]; at[3 * k + 1] += a * twigs.y[i]; at[3 * k + 2] += a * twigs.z[i];
    all += a;
  }
  const length = (i: number) => { const p = s.parent[i]; return p < 0 ? 0 : Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]); };
  // (Parents come before what grows from them.)
  for (let i = n - 1; i >= 0; i--) {
    const p = s.parent[i];
    if (p < 0) { stems++; continue; }
    leaf[p] += leaf[i]; for (let k = 0; k < 3; k++) at[3 * p + k] += at[3 * i + k];
    far[p] = Math.max(far[p], far[i] + length(i));
    if (next[p] < 0 || s.radius[i] >= s.radius[next[p]]) next[p] = i;
  }
  const boughs: Bough[] = [];
  for (let i = 0; i < n; i++) {
    const p = s.parent[i], stem = p < 0;
    line[i] = !stem && next[p] === i ? line[p] : i;
    trunk[i] = stem ? (stems === 1 || leaf[i] > TRUNK * all ? 1 : 0) : trunk[p] && (s.order[i] === 0 || leaf[i] > TRUNK * all) ? 1 : 0;
    if (trunk[i]) continue;
    if (stem || trunk[p]) {
      const j = stem ? i : p, bears = leaf[i] > 0, x = (bears ? at[3 * i] / leaf[i] : s.x[i] + 1e-3) - s.x[j], y = (bears ? at[3 * i + 1] / leaf[i] : s.y[i]) - s.y[j], z = (bears ? at[3 * i + 2] / leaf[i] : s.z[i]) - s.z[j];
      of[i] = boughs.length;
      boughs.push({ node: i, high: s.y[j], way: turnOf(x, z), rises: Math.atan2(y, Math.hypot(x, z)) * DEG, long: far[i] + length(i), thick: 2 * s.radius[i], bears: leaf[i] / all, ...(stem ? { stem: true as const } : {}), nodes: [], sprays: [] });
    } else of[i] = of[p];
    const b = boughs[of[i]];
    b.nodes.push(i);
    from[i] = (i === b.node ? 0 : from[p]) + length(i);
    out[i] = Math.min(1, from[i] / Math.max(1e-6, b.long));
  }
  for (let i = 0; i < twigs.count; i++) { const b = of[twigs.nodeIndex[i]]; if (b >= 0) boughs[b].sprays.push(i); }
  const made = { trunk, leaf, boughs, of, out, line };
  known.set(tree, made);
  return made;
}

/** Its limbs, from the ground up. */
export function limbsOf(tree: GrownTree): Limb[] {
  // (By the hand's width and the degree: a tree that lay baked has its numbers rounded, and must have the same names.)
  const step = (l: { high: number }) => Math.round(l.high * 20);
  return anatomyOf(tree).boughs.filter((b) => b.bears >= NAMED).sort((a, b) => step(a) - step(b) || Math.round(a.way) - Math.round(b.way) || a.node - b.node).map(({ nodes: _, sprays: __, ...l }, i) => ({ name: `limb${i + 1}`, ...l }));
}
/** Which limb each piece of wood is of, by its place in `limbs`; -1: the trunk, and the twigs on it. */
export function limbAt(tree: GrownTree, limbs: readonly Limb[]): Int16Array {
  const { boughs, of } = anatomyOf(tree), place = new Map(limbs.map((l, i) => [l.node, i]));
  return Int16Array.from(of, (b) => (b < 0 ? -1 : (place.get(boughs[b].node) ?? -1)));
}
/** The limbs that are gone, by name. */
export const goneOf = (limbs: readonly Limb[], { cuts, clear }: Work): Set<string> => new Set(limbs.filter((l) => cuts.includes(l.name) || (!l.stem && l.high < clear)).map((l) => l.name));

// --- bending ---

/** Turns a way in space. `loose`: how far what goes that way hangs by its own weight, and keeps hanging. `much`: how much of the turn is done there. */
export type Turn = (v: V3, loose: number, much?: number) => V3;
/** Raises by `up` in the upright plane that a limb going `way` lies in, then turns by `round`. */
export function turning(way: number, { up, round }: Bend): Turn {
  const w = way / DEG, ax = Math.sin(w), az = Math.cos(w);
  return ([x, y, z], loose, much = 1) => {
    const u = (up / DEG) * (1 - loose) * much, c = Math.cos(u), s = Math.sin(u), r = (round / DEG) * much, cr = Math.cos(r), sr = Math.sin(r), out = x * ax + z * az, on = out * c - y * s, X = x + (on - out) * ax, Z = z + (on - out) * az;
    return [X * cr + Z * sr, y * c + out * s, Z * cr - X * sr];
  };
}
/** How much of its bend a limb has where it has gone this share of its length: it leaves the trunk as it grew, so that the joint stays whole, and comes round in a curve. */
export const bentBy = (out: number) => 0.15 + 0.85 * smooth(0, 0.16, out);
/** What hangs by its own weight (a birch's tresses, a willow's whips) goes on hanging: 1 where it does. */
const hangs = (y: number, order: number) => (order >= 3 ? smooth(0.55, 0.88, -y) : 0);
/** No limb is raised closer to upright, or lowered closer to straight down, than this (degrees). */
const STEEPEST = 82, LOWEST = -62;
/** As much of a bend as a bough can take: it stays off its own trunk, and off the ground. */
function held(tree: GrownTree, b: Bough, bend: Bend): Bend {
  const s = tree.skeleton, { twigs } = tree.cambium!, { out } = anatomyOf(tree), up = clamp(bend.up, Math.min(0, LOWEST - b.rises), Math.max(0, STEEPEST - b.rises));
  if (up >= 0) return { up: Math.round(up), round: bend.round };
  const y = new Map<number, number>(), least = (degrees: number) => {
    const turn = turning(b.way, { up: degrees, round: 0 });
    let low = Infinity;
    for (const i of b.nodes) {
      const p = s.parent[i];
      if (p < 0) { y.set(i, s.y[i]); continue; }
      const v: V3 = [s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]], h = (y.get(p) ?? s.y[p]) + turn(v, hangs(v[1] / (Math.hypot(...v) || 1), s.order[i]), bentBy(out[i]))[1];
      y.set(i, h);
      low = Math.min(low, h);
    }
    for (const i of b.sprays) low = Math.min(low, y.get(twigs.nodeIndex[i])! + Math.min(0, twigs.y[i] - s.y[twigs.nodeIndex[i]]));
    return low;
  };
  // (Its leaves may come as low as they were, or to a hand over the ground.)
  const floor = Math.min(least(0) - 0.01, 0.2);
  let a = Math.round(up), over = 0;
  if (least(a) >= floor) return { up: a, round: bend.round };
  while (over - a > 1) { const m = Math.round((a + over) / 2); if (least(m) >= floor) over = m; else a = m; }
  return { up: over, round: bend.round };
}
/** How far a bough is raised with all the others: one that stands nearly upright goes on as the trunk, and is left as it is. (Lowered less than raised: the crown opens round that one.) */
const withAll = (b: Bough, rise: number) => rise * RAISED * (rise < 0 ? 0.6 : 1) * (1 - smooth(58, 80, b.rises));
const boughOf = (tree: GrownTree, limb: Limb) => anatomyOf(tree).boughs.find((b) => b.node === limb.node)!;
/** As much of a bend as this limb can take, beside how all of them are raised. */
export function within(tree: GrownTree, limb: Limb, bend: Bend, rise: number): Bend {
  const b = boughOf(tree, limb), all = held(tree, b, { up: withAll(b, rise), round: 0 }).up;
  return { up: held(tree, b, { up: all + bend.up, round: 0 }).up - all, round: bend.round };
}

/** The tree with all of its limbs still on it, each where `work` puts it. */
function bent(tree: GrownTree, limbs: readonly Limb[], work: Work): GrownTree {
  const { rise, droop, gnarled, lean, toward, leaves } = work;
  if (!rise && !droop && !gnarled && !lean && leaves === 1 && !Object.keys(work.bends).length) return tree;
  const s = tree.skeleton, n = s.count, { trunk, boughs, of, out, line } = anatomyOf(tree), names = new Map(limbs.map((l) => [l.node, l.name])), high = Math.max(...s.y);
  const turns = boughs.map((b): Turn | null => { const own = work.bends[names.get(b.node) ?? ""], up = withAll(b, rise) + (own?.up ?? 0); return up || own?.round ? turning(b.way, held(tree, b, { up, round: own?.round ?? 0 })) : null; });
  const lifts = boughs.map((b) => Math.min(withAll(b, rise), withAll(b, rise) + (work.bends[names.get(b.node) ?? ""]?.up ?? 0)));
  const lx = Math.sin(toward / DEG), lz = Math.cos(toward / DEG), blown = lean / MOST_LEAN;
  /** Over toward where it leans, by `a` (radians). */
  const over = ([x, y, z]: V3, a: number): V3 => { const c = Math.cos(a), d = Math.sin(a), on = x * lx + z * lz, to = on * c + y * d; return [x + (to - on) * lx, y * c - on * d, z + (to - on) * lz]; };
  /** Lets a way hang by so many degrees more (or turns it up), never past upright. */
  const sag = (v: V3, by: number, way: number): V3 => {
    const l = Math.hypot(...v), flat = Math.hypot(v[0], v[2]), e = Math.atan2(v[1], flat) * DEG, to = by > 0 ? Math.min(e, Math.max(-84, e - by)) : Math.max(e, Math.min(80, e - by));
    if (to === e || l < 1e-9) return v;
    const [ax, az] = flat > 0.05 * l ? [v[0] / flat, v[2] / flat] : [Math.sin(way / DEG), Math.cos(way / DEG)], c = Math.cos(to / DEG) * l;
    return [ax * c, Math.sin(to / DEG) * l, az * c];
  };
  /** How much of the hanging each bough takes: one that goes on as the trunk takes half, and none hangs so far that it comes nearer to the ground than it was, or than a grown person's height (a tenth of the tree's, for a small one). */
  const hung = boughs.map((b, k) => {
    const most = 1 - 0.5 * smooth(58, 80, b.rises);
    if (droop <= 0) return droop ? 1 : 0;
    const h = new Map<number, number>(), least = (much: number) => {
      let low = Infinity;
      for (const i of b.nodes) {
        const p = s.parent[i];
        if (p < 0) { h.set(i, s.y[i]); continue; }
        const v: V3 = [s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]], t = turns[k], to = (h.get(p) ?? s.y[p]) + sag(t ? t(v, hangs(v[1] / (Math.hypot(...v) || 1), s.order[i]), bentBy(out[i])) : v, droop * HUNG * much * smooth(0.05, 1, out[i]), b.way)[1];
        h.set(i, to);
        low = Math.min(low, to);
      }
      return low;
    };
    const floor = Math.min(least(0), 1.8, high * 0.1) - 0.01;
    let much = most;
    while (much > 0.05 && least(much) < floor) much -= 0.1;
    return Math.max(0, much);
  });
  /** A line of wood's own crookedness where it has gone `on` steps: smooth, and none on the whole. */
  const crook = (from: number, on: number, salt: number) => { const k = Math.floor(on), t = on - k, a = chance(from * 131 + k, salt) - 0.5, b = chance(from * 131 + k + 1, salt) - 0.5; return a + (b - a) * t * t * (3 - 2 * t); };
  const stride = clamp(high * 0.045, 0.16, 0.7);
  /** Where a way of the wood at node `i`, or of what hangs on it, goes. `frame`: one of a leaf's own ways, that is only turned. */
  const go = (i: number, v: V3, loose: number, wood: boolean, frame = false): V3 => {
    const b = of[i];
    let w = v;
    if (b >= 0) {
      if (turns[b]) w = turns[b](w, loose, bentBy(out[i]));
      // (Raising a limb swings it in its own upright plane, which leaves what grows across it as low as it was: that comes up by a good half of it too.)
      if (rise > 0 && !frame && lifts[b] > 0) {
        const steep = ([a, c, e]: V3) => Math.atan2(c, Math.hypot(a, e)) * DEG, short = 0.6 * lifts[b] * bentBy(out[i]) * (1 - loose) - (steep(w) - steep(v));
        if (short > 0) w = sag(w, -short, boughs[b].way);
      }
      if (droop && !frame) w = sag(w, droop * HUNG * hung[b] * smooth(0.05, 1, out[i]) * (droop < 0 ? 1 - loose : 1), boughs[b].way);
    }
    const run = Math.hypot(...w);
    if (wood && gnarled && s.radius[i] > 0.004 && run > 1e-6) {
      const l = run, a = 1.15 * gnarled * (trunk[i] ? 0.3 : 1) * l, k = s.along[i] / stride, [ux, uy, uz] = [w[0] / l, w[1] / l, w[2] / l], flat = Math.hypot(ux, uz) || 1, [px, pz] = [-uz / flat, ux / flat], g = crook(line[i], k, 7) * a, h = crook(line[i], k, 8) * a;
      w = [w[0] + px * g - uy * (ux / flat) * h, w[1] + flat * h, w[2] + pz * g - uy * (uz / flat) * h];
      const m = l / (Math.hypot(...w) || 1);
      w = [w[0] * m, w[1] * m, w[2] * m];
    }
    if (lean) {
      // (The trunk goes over and rights itself a little toward the light; its limbs less, and they trail away from the wind: short on the side it comes from, longer on the other.)
      if (b < 0) return over(w, (lean / DEG) * (1.1 - 0.45 * clamp(s.y[i] / high, 0, 1)));
      w = over(w, (lean / DEG) * 0.3 * (1 - loose));
      if (frame) return w;
      const l = Math.hypot(...w);
      if (l < 1e-9) return w;
      const facing = (w[0] * lx + w[2] * lz) / l, push = blown * 0.75 * (0.3 + 0.7 * out[i]) * (1 - 0.6 * loose), q: V3 = [w[0] / l + lx * push, w[1] / l, w[2] / l + lz * push], m = ((wood ? 1 + blown * (facing < 0 ? 0.45 * facing : 0.12 * facing) : 1) * l) / (Math.hypot(...q) || 1);
      return [q[0] * m, q[1] * m, q[2] * m];
    }
    return w;
  };
  const x = s.x.slice(), y = s.y.slice(), z = s.z.slice(), along = s.along.slice();
  for (let i = 0; i < n; i++) {
    const p = s.parent[i];
    if (p < 0) continue;
    const v: V3 = [s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]], [a, b, c] = go(i, v, hangs(v[1] / (Math.hypot(...v) || 1), s.order[i]), true);
    // (What comes down to the ground lies on it.)
    x[i] = x[p] + a; y[i] = Math.max(y[p] + b, Math.min(s.y[i], 0.12)); z[i] = z[p] + c;
    along[i] = along[p] + Math.hypot(a, b, c);
  }
  /** Things hung on the wood go with it: where they are, and the ways they face (the first says whether they hang). */
  const carried = <T extends object>(o: T, node: Int32Array, ways: readonly (readonly [string, string, string])[]): T => {
    const from = o as unknown as Record<string, Float32Array>, to: Record<string, Float32Array> = {};
    for (const k of ["x", "y", "z", ...ways.flat()]) to[k] = from[k].slice();
    for (let i = 0; i < node.length; i++) {
      const k = node[i], loose = hangs(from[ways[0][1]][i], s.order[k]), [a, b, c] = go(k, [from.x[i] - s.x[k], from.y[i] - s.y[k], from.z[i] - s.z[k]], loose, false);
      to.x[i] = x[k] + a; to.y[i] = y[k] + b; to.z[i] = z[k] + c;
      ways.forEach((w, q) => { [to[w[0]][i], to[w[1]][i], to[w[2]][i]] = go(k, [from[w[0]][i], from[w[1]][i], from[w[2]][i]], loose, false, q > 0); });
    }
    return { ...o, ...to };
  };
  const { clumps, grafts } = tree, cambium = tree.cambium!, twigs = carried(cambium.twigs, cambium.twigs.nodeIndex, [["dx", "dy", "dz"], ["upx", "upy", "upz"], ["lobeNx", "lobeNy", "lobeNz"]]);
  // (Fuller than it grew: each spray a little larger. Thinner: fewer of them, `worked`.)
  if (leaves > 1) twigs.scale = twigs.scale.map((v) => v * Math.sqrt(leaves));
  return {
    ...tree, skeleton: { ...s, x, y, z, along }, clumps: carried(clumps, clumps.node, [["tx", "ty", "tz"], ["nx", "ny", "nz"]]), ...(grafts ? { grafts: carried(grafts, grafts.node, [["dx", "dy", "dz"], ["ux", "uy", "uz"]]) } : {}),
    cambium: { ...cambium, twigs },
  };
}

/** Where a limb leaves the trunk as the tree stands now, whether it is still there or cut. */
export function jointOf(tree: GrownTree, limbs: readonly Limb[], work: Work, l: Limb): V3 {
  const { x, y, z, parent } = bent(tree, limbs, work).skeleton, p = Math.max(0, parent[l.node]);
  return [x[p], y[p], z[p]];
}

/** Limbs whose thick wood a bent one now runs through, by name (or "the trunk"). */
export function runsInto(tree: GrownTree, limbs: readonly Limb[], work: Work, name: string): string[] {
  const l = limbs.find((k) => k.name === name)!, s = tree.skeleton, { boughs, of } = anatomyOf(tree), names = new Map(limbs.map((k) => [k.node, k.name])), gone = goneOf(limbs, work), { x, y, z } = bent(tree, limbs, work).skeleton, own = of[l.node], root = Math.max(0, s.parent[l.node]), hit = new Set<string>();
  const thick: number[] = [];
  for (let i = 0; i < s.count; i++) if (s.parent[i] >= 0 && s.radius[i] > 0.02) thick.push(i);
  for (const i of thick) if (of[i] === own) {
    const p = s.parent[i];
    if (Math.hypot(x[i] - x[root], y[i] - y[root], z[i] - z[root]) < 1.2 + 4 * s.radius[l.node]) continue;
    for (const j of thick) if (of[j] !== own) {
      const q = s.parent[j], reach = s.radius[i] + s.radius[j];
      if (Math.abs(y[i] - y[j]) > 2 || Math.abs(x[i] - x[j]) > 2 || Math.abs(z[i] - z[j]) > 2) continue;
      // (Where the two pieces come nearest, looked for by the seventh of each.)
      for (let k = 0; k < 64; k++) {
        const a = (k & 7) / 7, b = (k >> 3) / 7;
        if (Math.hypot(x[p] + (x[i] - x[p]) * a - x[q] - (x[j] - x[q]) * b, y[p] + (y[i] - y[p]) * a - y[q] - (y[j] - y[q]) * b, z[p] + (z[i] - z[p]) * a - z[q] - (z[j] - z[q]) * b) >= reach) continue;
        const to = of[j] < 0 ? "the trunk" : names.get(boughs[of[j]].node);
        if (to && !gone.has(to)) hit.add(to);
        break;
      }
    }
  }
  return [...hit];
}

// --- cutting ---

/** Lists that belong together, with only what `keep` marks: a list may have several numbers for each. */
function sift<T extends object>(o: T, count: number, keep: (i: number) => boolean): T {
  const to = { ...o } as Record<string, unknown>;
  let left = 0;
  for (let i = 0; i < count; i++) if (keep(i)) left++;
  for (const [k, v] of Object.entries(o)) if (ArrayBuffer.isView(v)) { const list = v as unknown as Float32Array, each = list.length / count; to[k] = list.filter((_, i) => keep(Math.floor(i / each))); }
  if ("count" in o) to.count = left;
  return to as T;
}

/** How thick the wood is once those boughs are off. A trunk is as thick as what it bears, so above a heavy limb it is suddenly thinner: the limb hides that step, and its cut would show it. So the trunk goes over from one to the other within a few metres, as one that has grown on since. */
function healed({ skeleton: s }: GrownTree, { trunk, boughs }: Anatomy, lost: readonly boolean[]): Float32Array {
  const radius = s.radius.slice(), kids = new Map<number, number[]>(), at = new Map<number, { off: number; all: number }>();
  boughs.forEach((b, k) => { const p = s.parent[b.node]; if (p < 0) return; const joint = at.get(p) ?? { off: 0, all: 0 }, a = s.radius[b.node] ** 2; joint.all += a; if (lost[k]) joint.off += a; at.set(p, joint); });
  for (let i = 0; i < s.count; i++) if (trunk[i] && s.parent[i] >= 0) { const p = s.parent[i], list = kids.get(p); if (list) list.push(i); else kids.set(p, [i]); }
  const more = new Float64Array(s.count), thick = (nodes: readonly number[]) => nodes.reduce((sum, i) => sum + s.radius[i] ** 2, 0);
  for (const [joint, { off, all }] of at) {
    const on = kids.get(joint) ?? [], step = Math.max(0, s.radius[joint] ** 2 - thick(on)) * (off / all), reach = Math.min(6 * s.radius[joint], 0.8 * s.along[joint]);
    if (!on.length || step < 1e-6 || reach < 0.05) continue;
    const gone = (along: number) => smooth(-reach, reach, along - s.along[joint]);
    for (let i = joint; i >= 0 && s.along[joint] - s.along[i] < reach; i = s.parent[i]) more[i] -= step * gone(s.along[i]);
    const up = (nodes: readonly number[], much: number) => { const sum = thick(nodes); for (const i of nodes) { const share = (much * s.radius[i] ** 2) / sum; if (s.along[i] - s.along[joint] >= reach) continue; more[i] += share * (1 - gone(s.along[i])); up(kids.get(i) ?? [], share); } };
    up(on, step);
  }
  for (let i = 0; i < s.count; i++) if (more[i]) radius[i] = Math.sqrt(Math.max(0.25 * s.radius[i] ** 2, s.radius[i] ** 2 + more[i]));
  return radius;
}

/** The tree as it is left when all of `work` is done, and for each piece of its wood the place in `limbs` of the limb it is of (-1: none). */
export function worked(tree: GrownTree, limbs: readonly Limb[], work: Work): { tree: GrownTree; of: Int16Array } {
  const whole = bent(tree, limbs, work), gone = goneOf(limbs, work), anatomy = anatomyOf(tree), { boughs, of: bough, leaf } = anatomy, place = new Map(limbs.map((l, i) => [l.node, i])), of = limbAt(tree, limbs);
  if (!gone.size && work.clear <= 0 && work.leaves >= 1) return { tree: whole, of };
  const { skeleton: s, clumps, grafts, clumpEthylene, nodeState } = whole, cambium = whole.cambium!, { twigs } = cambium, off = new Uint8Array(s.count), left = new Float64Array(s.count);
  // (The twigs under the height a trunk is cleared to go with the limbs there.)
  const lost = boughs.map((b) => { const i = place.get(b.node); return i !== undefined ? gone.has(limbs[i].name) : !b.stem && b.high < work.clear; });
  for (let i = 0; i < s.count; i++) off[i] = bough[i] >= 0 && lost[bough[i]] ? 1 : 0;
  for (let i = 0; i < twigs.count; i++) if (!off[twigs.nodeIndex[i]]) left[twigs.nodeIndex[i]] += twigs.scale[i] ** 2;
  for (let i = s.count - 1; i > 0; i--) if (s.parent[i] >= 0) left[s.parent[i]] += left[i];
  // (Wood that bore leaves and bears none now is cut back to the next living branch, as one cuts: no bare pole is left standing.)
  const keep = (i: number) => !off[i] && (left[i] > 0 || leaf[i] === 0), index = new Int32Array(s.count), on = (nodes: Int32Array) => (i: number) => keep(nodes[i]);
  let n = 0;
  for (let i = 0; i < s.count; i++) index[i] = keep(i) ? n++ : -1;
  const again = (nodes: Int32Array) => nodes.map((i) => (i < 0 ? i : index[i])), skeleton = sift({ ...s, radius: healed(tree, anatomy, lost) }, s.count, keep);
  const cl = sift(clumps, clumps.count, on(clumps.node)), gr = grafts && sift(grafts, grafts.count, on(grafts.node)), tw = sift(twigs, twigs.count, (i) => keep(twigs.nodeIndex[i]) && (work.leaves >= 1 || chance(i, 19) < work.leaves));
  return {
    of: of.filter((_, i) => keep(i)),
    tree: {
      ...whole, skeleton: { ...skeleton, parent: again(skeleton.parent), limb: again(skeleton.limb) }, clumps: { ...cl, node: again(cl.node) }, ...(gr ? { grafts: { ...gr, node: again(gr.node) } } : {}),
      ...(nodeState ? { nodeState: nodeState.filter((_, i) => keep(i)) } : {}), ...(clumpEthylene ? { clumpEthylene: clumpEthylene.filter((_, i) => keep(clumps.node[i])) } : {}),
      cambium: { ...cambium, nodeSunVis4: cambium.nodeSunVis4.filter((_, i) => keep(i >> 2)), ...(cambium.planned ? { planned: cambium.planned.filter((_, i) => keep(i)) } : {}), twigs: { ...tw, nodeIndex: again(tw.nodeIndex) } },
    },
  };
}
