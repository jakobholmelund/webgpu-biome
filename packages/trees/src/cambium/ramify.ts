import type { CambiumNativeData, GrownTree, Skeleton, TreeGrafts } from "../tree.ts";
import { breastHeight } from "../grow.ts";
import { hashSeed, Random } from "../random.ts";
import { fullyWeeps, type CambiumDna } from "./dna.ts";
import { slenderEnds } from "./slender.ts";

/*
 * How a tree divides between its main limbs and its leaves.
 *
 * The simulation decides where the limbs go, where the leaves are and how thick the trunk is. What it laid between the
 * two grew one shoot at a time toward the light, and came out as a tree does not divide: long bare rods side by side from
 * a thick limb straight to the leaves, branches that left backward or headed in to the stem, corners where nothing forks.
 * A tree's branch divides step by step: each gives off smaller ones all along it, leaning the way it grows, and gets
 * thinner at every one. `ramify` keeps the stems, the planned limbs and every spray, and lays the wood between them so.
 */

// Lengths are metres, of a tree 12 m tall and over; a lower plant has them shorter, down to `FINEST` of them (`Wood.fine`).
const TALL = 12, FINEST = 0.3;
/** How near wood comes to every spray. */
const REACH = 0.14;
/** The pieces wood is laid in, and how near a node a branch leaves at the node. */
const STEP = 0.26, SNAP = 0.07;
/** Of a planned limb, what is thinner than this share of the tree's height is laid like any other branch. */
const LIMB_LEAST = 0.0015;
/** An arm thinner than this may leave another limb than its own. */
const ARM_THIN = 0.06;
/**
 * A branch leaves its limb at its species' angle, a short one wider, but no wider and no narrower than these (degrees);
 * narrower only where the species holds its branches to the stem (`ANGLE_PRESSED`).
 */
const ANGLE_MOST = 66, ANGLE_LEAST = 38, ANGLE_PRESSED = 14;
/** How much it costs a branch to leave by others, to go round about, to leave thick wood, and to head back the way that came. */
const CROWDED = 0.5, ROUND_ABOUT = 0.4, FROM_THICK = 0.35, AGAINST = 2;
/** No branch turns back on where its wood came from: a turn past this (a cosine) from any heading of that wood, over so much of the tree's height, costs it this much. */
const TURNS = 0.05, TURNS_OVER = 0.2, TURNS_BACK = 8;
/**
 * And so much sooner (a cosine) in a tree whose limbs lose their leaders (`leaderLoss`): its branches get their corners once
 * they are laid, and those turn them farther. (A bush's hardly curl.)
 */
const TURNS_SPARE = 0.45;
/** How steeply a branch may head down (as a share of its length) before that costs it, and how much; over so much of its way it may go down with what it comes to. */
const LEVEL = 0.35, FALLS = 5, HANGING = 0.8;
/**
 * How much farther than straight out from the middle of the tree the wood of a branch may have come to where it goes, seen
 * from above (as a share of that way, and of the crown's radius), before it costs it, and how much each metre more does.
 */
const WINDS = 0.25, SPARE = 0.06, DETOUR = 1.2;
/**
 * Fewer sprays than `FEW` do not hang from wood that goes `BARE` with no spray within `BY` of it, where other wood is
 * nearer: they are laid again from there, though that came a way round (at no cost, or at some of it). `BETTER`:
 * by how much less bare that has to be; `IN` and `PAST`: how far back in, and on past the middle, its wood may come (of
 * the crown's radius).
 */
const FEW = 20, BARE = 1, BY = 0.5, AGAIN = [0, 0.4], BETTER = 0.15, IN = 0.11, PAST = 0.07;
/** A place between two nodes has to be better than the node by this much. */
const BETWEEN = 0.9;
/** How far a laid path may stray from what it was, and how long a piece may be before it is divided to bend in the wind. */
const STRAY = 0.034, PIECE = 0.8;
/**
 * The same for a tree that weeps with age (`weeps`), whose crown is all fine twigs, and for the shoots that hang from it:
 * those bend over in one arc, which had two corners in it, and then hang straight, in longer pieces. `GAUGE`: how much
 * farther than on another tree a piece's thickness may be from what it was, where a twig is a few millimetres through.
 */
const TWIGS_STRAY = 0.045, ARC_STRAY = 0.018, ARC_PIECE = 1.2, GAUGE = 2.5;
/** How much thicker a limb gets toward its stem with nothing leaving it (m of radius a metre), and the way over which wood comes down to the thickness of what goes on from it. */
const TAPER = 0.03, CONE = 0.35;
/** Past a limb at least this share of its thickness, wood that goes on as thick as this at least comes down to its own no faster than this (m per m). */
const SIDE_LIMB = 0.25, GOES_ON = 0.7, EASES = 0.2;
/** Thick wood bends no more sharply than round a circle of this many times its own radius: of a straight species, and how many fewer of one whose limbs are as crooked as an oak's. */
const BEND = 9, GNARLED = 4.5;
/** And of one whose limbs lose their leaders (`leaderLoss`): where a new one took over the corner stays, rounded only by the wood grown over it since. */
const CORNERED = 1.4, CORNER_WIDE = 1.2;
/** How far such a one's branch stands off its line at a corner, of a piece's length. */
const CORNER_OFF = 0.36;
/** Its corners make no curl: over `CURL_OVER` metres no branch goes more than this many times the straight way. */
const CURL = 1.12, CURL_OVER = 1.5;
/** How much thicker a limb of it is where it turned, of its thickness, for a right angle: the wood that closed over the dead leader. */
const SWELLS = 0.22;
/** Corners are cut in sweeps along the limb, until none is over what it may be by more than this (radians). */
const UNBENDS = 4000, UNBENT = 0.02;
/** A limb folds back on itself where it goes this many times as far as it gets, over no more than this length of it. */
const FOLD = 1.45, FOLD_OVER = 3.6;
/** An arm swings back that has turned by more than `SWUNG` degrees after this length of it; of one, no more than `RELAID` is laid anew. */
const SWING = 2.4, SWUNG = 95, RELAID = 7;
/** One that comes down after it rose arches over: what heads down more steeply than `LEVEL` has turned by so many degrees more. */
const OVER = 30;
/**
 * A limb rises or runs out, and droops at its thin end alone. A branch may come down so far below the highest place on its way
 * (`DROOPS`, of the tree's height); what goes lower costs it `ARCHES` times more for each height of the tree. And a planned
 * limb that is `CANE` down and still falls more steeply than `HANGS_DOWN` (as a share of its length) ends where it turned down.
 */
const DROOPS = 0.02, ARCHES = 40, CANE = 0.04, HANGS_DOWN = 0.5;
/**
 * Leaves that stand lower than the lowest limb get limbs of their own from the stem, where they hung from the limbs over
 * them: one every `RUNG` of the tree's height, to the place farthest out on its side with no wood within `RUNG_ROOM` of it
 * (of the height) and no nearer in than `RUNG_OUT` (of the crown's radius). They leave a little nearer to upright than the
 * species' lower limbs (`RUNG_UP`, degrees), but between the two of `RUNG_ANGLES`.
 */
const RUNG = 0.055, RUNG_ROOM = 0.08, RUNG_OUT = 0.35, RUNG_UP = 10, RUNG_ANGLES = [55, 80];
/** The stem bears those from so far under its lowest leaves on (of its height), the lowest of them, a `STRAY_LEAF` of all, left out, and in pieces this long (m). */
const RUNG_UNDER = 0.02, STRAY_LEAF = 0.02, RUNG_PIECE = 0.4;
/** Down there no branch leaves the stem nearer to upright than this (a cosine), but at such a cost: what stands higher has its own place higher up. */
const RUNG_STEEP = 0.5, UP_THE_STEM = 25;
/** The turn from one limb to the next round a stem. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Places in cubes, to find what is near one. */
export class Near {
  readonly side: number;
  readonly at = new Map<number, number[]>();
  constructor(side: number) {
    this.side = side;
  }
  key(a: number, b: number, c: number): number {
    return (a + 2048) * 16777216 + (b + 2048) * 4096 + (c + 2048);
  }
  put(id: number, x: number, y: number, z: number): void {
    const s = this.side, k = this.key(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s)), c = this.at.get(k);
    if (c) c.push(id);
    else this.at.set(k, [id]);
  }
  /** What is in the cubes `r` cubes out from the one a place is in. */
  ring(x: number, y: number, z: number, r: number, visit: (id: number) => void): void {
    const s = this.side, a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const step = Math.abs(i) === r || Math.abs(j) === r || r === 0 ? 1 : 2 * r;
      for (let k = -r; k <= r; k += step) this.at.get(this.key(a + i, b + j, c + k))?.forEach(visit);
    }
  }
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The wood of a tree while it is laid. A node's own length is the one to its parent. */
class Wood {
  readonly x: number[] = [];
  readonly y: number[] = [];
  readonly z: number[] = [];
  readonly parent: number[] = [];
  readonly radius: number[] = [];
  /** The node of the tree as it grew that this one is; -2 for one between two of those, -1 for wood laid here. */
  readonly old: number[] = [];
  readonly kids: number[][] = [];
  /** Which way its own length runs. */
  readonly wx: number[] = [];
  readonly wy: number[] = [];
  readonly wz: number[] = [];
  /** Where a branch may leave: every node but those of a stem below its lowest limb. */
  readonly near = new Near(0.45);
  readonly open: boolean[] = [];
  readonly gone: boolean[] = [];
  readonly stem: boolean[] = [];
  /** How many branches leave the wood close to a node, those farther off counting less. */
  readonly crowd: number[] = [];
  /** The limb's node the wood at a node sprang from, and how far it has come since (m). */
  readonly base: number[] = [];
  readonly way: number[] = [];
  /** How far the wood has come to a node from the middle of the tree, seen from above (m); of a stem's, how far that is from there. */
  readonly out: number[] = [];
  /** The highest place on the way of its wood since the stem; of a stem's, its own. */
  readonly crest: number[] = [];
  /** The way its wood has come over its last metres (`SWING`), of a limb or a branch. */
  readonly hx: number[] = [];
  readonly hy: number[] = [];
  readonly hz: number[] = [];
  /** What a length is here of what it is on a tall tree (`TALL`). */
  readonly fine: number;
  /** How far back along it the way of a branch counts for what springs from it (m). */
  readonly over: number;
  /** From which turn on (a cosine) it costs a branch to head back on that way. */
  readonly turns: number;
  /** How far the middle of the tree moves over for each metre up: it runs from the tree's foot through its crown, as the tree leans. */
  readonly overX: number;
  readonly overZ: number;
  /** Whether this is a bush, of stems and no trunk. */
  readonly bush: boolean;
  /** How high a stem's thickness is measured (m). */
  readonly breast: number;
  readonly height: number;
  /** How far a branch may come down from the highest place on its way (m). */
  readonly droops: number;
  /** Below this the stem bears only what grows for the leaves there (m). */
  low = -Infinity;
  constructor(height: number, overX: number, overZ: number, bush: boolean, breast: number, loss: number, droops: number) {
    this.bush = bush;
    this.breast = breast;
    this.height = height;
    this.droops = droops;
    this.fine = clamp(height / TALL, FINEST, 1);
    this.over = TURNS_OVER * height;
    this.turns = (bush ? 0 : TURNS_SPARE * loss) - TURNS;
    this.overX = overX;
    this.overZ = overZ;
  }
  add(x: number, y: number, z: number, parent: number, radius: number, old = -1, bears = true, stem = false): number {
    const i = this.x.length, laid = old === -1 && parent >= 0;
    this.x.push(x); this.y.push(y); this.z.push(z);
    this.parent.push(parent);
    this.radius.push(radius);
    this.old.push(old);
    this.kids.push([]);
    this.gone.push(false);
    this.open.push(bears);
    this.stem.push(stem);
    this.crowd.push(0);
    this.base.push(laid ? this.base[parent] : i);
    this.way.push(laid ? this.way[parent] + Math.hypot(x - this.x[parent], y - this.y[parent], z - this.z[parent]) : 0);
    this.out.push(parent < 0 || stem ? this.off(x, y, z) : this.out[parent] + this.off(x - this.x[parent], y - this.y[parent], z - this.z[parent]));
    this.crest.push(parent < 0 || stem ? y : Math.max(y, this.crest[parent]));
    this.wx.push(0); this.wy.push(1); this.wz.push(0);
    if (parent >= 0) {
      this.kids[parent].push(i);
      this.turn(i);
    }
    let a = i;
    for (let L = 0; !stem && this.parent[a] >= 0 && !this.stem[a] && L < SWING * this.fine; a = this.parent[a]) L += this.long(a);
    const cx = x - this.x[a], cy = y - this.y[a], cz = z - this.z[a], come = Math.hypot(cx, cy, cz) || 1;
    this.hx.push(cx / come); this.hy.push(cy / come); this.hz.push(cz / come);
    if (bears) this.near.put(i, x, y, z);
    return i;
  }
  /** How long a way is, seen from above, and as the tree leans: a place's, from the middle of the tree. */
  off(x: number, y: number, z: number): number {
    return Math.sqrt((x - this.overX * y) ** 2 + (z - this.overZ * y) ** 2);
  }
  /** How long a node's own length is. */
  long(i: number): number {
    const p = this.parent[i];
    return Math.hypot(this.x[i] - this.x[p], this.y[i] - this.y[p], this.z[i] - this.z[p]);
  }
  turn(i: number): void {
    const p = this.parent[i], l = this.long(i);
    this.wx[i] = l < 1e-6 ? this.wx[p] : (this.x[i] - this.x[p]) / l;
    this.wy[i] = l < 1e-6 ? this.wy[p] : (this.y[i] - this.y[p]) / l;
    this.wz[i] = l < 1e-6 ? this.wz[p] : (this.z[i] - this.z[p]) / l;
  }
  /** Every node, each after its parent and a branch before the next. */
  line(): number[] {
    const line: number[] = [], stack: number[] = [];
    for (let i = this.x.length - 1; i >= 0; i--) if (this.parent[i] < 0) stack.push(i);
    while (stack.length) {
      const i = stack.pop()!;
      line.push(i);
      for (let c = this.kids[i].length - 1; c >= 0; c--) stack.push(this.kids[i][c]);
    }
    return line;
  }
  /** How far a way (a unit one) that leaves at `i` turns from the farthest-off heading of the wood it comes by, over its last `over` metres: a cosine. */
  turned(i: number, dx: number, dy: number, dz: number, over: number): number {
    let cos = 1;
    for (let a = i, L = 0; this.parent[a] >= 0 && !this.stem[a] && L < over; a = this.parent[a]) {
      cos = Math.min(cos, dx * this.wx[a] + dy * this.wy[a] + dz * this.wz[a]);
      L += this.long(a);
    }
    return cos;
  }
  /** A branch leaves at `j`: there is less room for another by it. */
  leaves(j: number): void {
    const room = clamp(10 * this.radius[j], 0.25, 0.9) * this.fine;
    const walk = (i: number, from: number, off: number): void => {
      this.crowd[i] += 1 - off / room;
      for (const k of [this.parent[i], ...this.kids[i]]) {
        if (k < 0 || k === from) continue;
        const to = off + this.long(k === this.parent[i] ? i : k);
        if (to < room) walk(k, i, to);
      }
    };
    walk(j, -1, 0);
  }
  /** A node on the way from `i`'s parent to `i`, at a share of it. */
  split(i: number, t: number): number {
    const p = this.parent[i], at = (a: readonly number[]): number => a[p] + t * (a[i] - a[p]);
    const n = this.add(at(this.x), at(this.y), at(this.z), p, at(this.radius), this.old[i] === -1 ? -1 : -2, true, this.stem[i]);
    this.kids[p].splice(this.kids[p].indexOf(i), 1);
    this.kids[n].push(i);
    this.crowd[n] = at(this.crowd);
    this.parent[i] = n;
    return n;
  }
  /** The way from a place to the nearest wood of what was added from node `since` on, no farther than `most`. */
  gap(to: Site, most: number, since = 0): number {
    const { x, y, z, radius, gone, open } = this, [px, py, pz] = to, n = x.length;
    let least = most;
    for (let i = since; i < n; i++) {
      const dx = x[i] - px, dy = y[i] - py, dz = z[i] - pz, within = least + radius[i], d2 = dx * dx + dy * dy + dz * dz;
      if (within > 0 && d2 < within * within && open[i] && !gone[i]) least = Math.sqrt(d2) - radius[i];
    }
    return least;
  }
  /**
   * The node a branch to a place is best to come from, no farther off than `reach`; -1 for none. `room`: what it counts
   * that others leave there. `only`: an arm of a limb, and where it may leave. `detour`: what a way round costs it.
   */
  from(to: Site, reach: number, angle: number, crownRadius: number, room = CROWDED, only?: (i: number) => boolean, detour = DETOUR): number {
    const { near, x, y, z, wx, wy, wz, hx, hy, hz, radius, parent, kids, gone, crowd, base, way, out, crest, overX, overZ } = this;
    const c = near.side, r2 = reach * reach, cos = Math.cos((angle * Math.PI) / 180), most = (1 + WINDS) * this.off(to[0], to[1], to[2]) + SPARE * crownRadius;
    let pick = -1, low = Infinity;
    /** What a branch from a place on `i`'s own length costs: its length, less what it gains by leaning along the wood it leaves. */
    const cost = (i: number, px: number, py: number, pz: number, by: number): number => {
      const dx = to[0] - px, dy = to[1] - py, dz = to[2] - pz, L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L < 1e-5) return 0;
      const lean = (dx * wx[i] + dy * wy[i] + dz * wz[i]) / L;
      let v = L * (1 - cos * lean);
      // (All that follows only adds to it: what is dearer already than the best so far is not worked out.)
      if (v >= low) return v;
      // (Back past the level across its parent no branch goes, but where nothing else is near.)
      if (lean < 0.34) v *= 1 + (1.2 + 2 * Math.min(1, L)) * (0.34 - lean);
      // (Nor back the way the wood it leaves has come over its last metres.)
      const against = -(dx * hx[i] + dy * hy[i] + dz * hz[i]) / L;
      if (against > 0) v *= 1 + AGAINST * against * Math.min(1, L / this.fine);
      // (Nor steeply down, but for the last of the way to what hangs.)
      const falls = -dy / L - Math.max(LEVEL, -to[4] * Math.min(1, (HANGING * this.fine) / L));
      if (falls > 0) v *= 1 + FALLS * falls * Math.min(1, L / this.fine);
      // (Nor in toward the middle of the tree.)
      const ax = px - overX * py, az = pz - overZ * py, off = Math.sqrt(ax * ax + az * az);
      if (off > 0.05 * crownRadius) v *= 1 + 0.7 * Math.max(0, -0.2 - (ax * dx + az * dz) / (off * L));
      if (v >= low) return v;
      // It comes to its end the way that points, and leaves thin wood sooner than thick.
      v *= 1 + 0.35 * (1 - (dx * to[3] + dy * to[4] + dz * to[5]) / L);
      // (Nor many from one spot.)
      v *= 1 + room * by * Math.max(1, by);
      // (Nor does one go round: what it comes to is about as far from its limb as it is long.)
      const b = base[i];
      if (b !== i) {
        const gone = way[i] - Math.hypot(x[i] - px, y[i] - py, z[i] - pz) + L;
        v += ROUND_ABOUT * Math.max(0, gone - Math.hypot(to[0] - x[b], to[1] - y[b], to[2] - z[b]));
      }
      // (And it comes from wood that has grown outward, there: none that went out comes back in, or on past the middle, or round it.)
      v += detour * Math.max(0, out[i] - this.off(x[i] - px, y[i] - py, z[i] - pz) + this.off(dx, dy, dz) - most);
      // (Nor does it hang far under the highest place it has come over.)
      const under = Math.max(py, crest[i]) - to[1] - this.droops;
      if (under > 0) v *= 1 + (ARCHES * under) / this.height;
      if (this.stem[i] && py < this.low && lean > RUNG_STEEP) v *= 1 + UP_THE_STEM * (lean - RUNG_STEEP);
      if (!only) v *= 1 + FROM_THICK * clamp((radius[i] - 0.02) / 0.08, 0, 1);
      // (And none curls back on where it came from, however little it turns at each fork.)
      if (v >= low) return v;
      const turn = this.turns - this.turned(i, dx / L, dy / L, dz / L, this.over - L);
      return turn > 0 ? v * (1 + TURNS_BACK * turn * Math.min(1, (2 * L) / this.fine)) : v;
    };
    const look = (i: number): void => {
      if ((x[i] - to[0]) ** 2 + (y[i] - to[1]) ** 2 + (z[i] - to[2]) ** 2 > r2 || gone[i] || !this.open[i] || (only && !only(i))) return;
      const v = cost(i, x[i], y[i], z[i], crowd[i]);
      if (v < low) [low, pick] = [v, i];
    };
    const [a0, b0, c0] = [0, 1, 2].map((k) => Math.floor((to[k] - reach) / c)), [a1, b1, c1] = [0, 1, 2].map((k) => Math.floor((to[k] + reach) / c));
    // (Far round a place there are more cubes than nodes.)
    if ((a1 - a0 + 1) * (b1 - b0 + 1) * (c1 - c0 + 1) > x.length) for (let i = 0; i < x.length; i++) look(i);
    else for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) for (let d = c0; d <= c1; d++) near.at.get(near.key(a, b, d))?.forEach(look);
    if (pick < 0) return pick;
    // (Between two nodes, where that is better.)
    let on = -1, share = 1;
    for (const i of [pick, ...kids[pick]]) {
      const p = parent[i];
      if (p < 0 || gone[i] || !this.open[p] || (only && !(only(i) && only(p)))) continue;
      const m = Math.floor(this.long(i) / (SNAP * this.fine));
      for (let q = 1; q < m; q++) {
        const t = q / m, at = (a: readonly number[]): number => a[p] + t * (a[i] - a[p]), v = cost(i, at(x), at(y), at(z), at(crowd));
        if (v < BETWEEN * low) [low, on, share] = [v, i, t];
      }
    }
    return on < 0 ? pick : this.split(on, share);
  }
}

/** A place wood comes to, and the way it is to come there. */
type Site = readonly [x: number, y: number, z: number, dx: number, dy: number, dz: number];

/** The largest of a set of values that only shrink, first. */
class Heap {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];
  push(id: number, key: number): void {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id); keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] > key || (keys[p] === key && ids[p] < id)) break;
      ids[i] = ids[p]; keys[i] = keys[p];
      i = p;
    }
    ids[i] = id; keys[i] = key;
  }
  get size(): number {
    return this.ids.length;
  }
  get top(): number {
    return this.keys[0];
  }
  pop(): number {
    const { ids, keys } = this, out = ids[0], id = ids.pop()!, key = keys.pop()!;
    if (ids.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= ids.length) break;
        if (c + 1 < ids.length && (keys[c + 1] > keys[c] || (keys[c + 1] === keys[c] && ids[c + 1] < ids[c]))) c++;
        if (key > keys[c] || (key === keys[c] && id < ids[c])) break;
        ids[i] = ids[c]; keys[i] = keys[c];
        i = c;
      }
      ids[i] = id; keys[i] = key;
    }
    return out;
  }
}

/** Of the thickness wood of this tree has for what it bears, the least and the most a limb keeps. */
const LEANEST = 0.85, STOUTEST = 1.7;
/** No limb is thinner than its reach over this (radius). */
const WIRE = 500;
/** The thickest a limb is that reaches so far, the thickest a branch laid here, and how thick one is to bear itself well (m, radius). */
const stout = (reach: number, tip: number): number => tip + 0.5 * (reach / 12) ** 1.5;
const slim = (reach: number, tip: number): number => tip + 0.5 * (reach / 17) ** 1.5, strong = (reach: number): number => 0.5 * (reach / 28) ** 1.5;
/** Of a long branch's thickness, how much what it bears counts against how far it reaches (as powers). */
const LIGHT = 0.3;
/** Of a strand's length, what counts for the wood that carries it. */
const HANGS = 0.3;
/** Wood ends no thicker than this many of its thinnest, however many sprays spring from its end. */
const ENDS = 2.4;
/**
 * A bush's stem thins all the way from breast height to its thinnest at its ends, by what the wood bears at a place and by how
 * far it reaches on from there, each as a power of its share of what it was there. What it bears counts for as much as it does on
 * a tree, no more: the rest is thinned along the way, where it makes no step. An end's own reach is some `END_REACH` (m).
 */
const FORKS = [0.36, 0.5], THINS = [0.3, 1], END_REACH = 0.3;

/** Places by their coordinates, and nodes that know the one they come from. */
interface Places {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  z: ArrayLike<number>;
}
interface Nodes extends Places {
  parent: ArrayLike<number>;
}

/** What each node bears (sprays), and how far its farthest end is (m), summed toward the stem; `line` goes from the stem out. */
function carry(line: ArrayLike<number>, w: Nodes, bears: Float64Array, reach: Float64Array, strand: (i: number) => boolean): void {
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = w.parent[i];
    if (p < 0 || !bears[i]) continue;
    bears[p] += bears[i];
    const to = reach[i] + Math.hypot(w.x[i] - w.x[p], w.y[i] - w.y[p], w.z[i] - w.z[p]);
    reach[p] = Math.max(reach[p], strand(i) && !strand(p) ? HANGS * to : to);
  }
}

/** A species with curtains longer than this weeps; one with shorter ones (a gum, a white willow) only nods at its shoots' ends. */
const WEEPS = 0.6;
/** How high a branch of an old weeping tree stands off its straight way, of its length and at the most (m), and of the thickness of a limb that keeps its own way how thin one may be there. */
const ARCH = 0.1, ARCH_MOST = 0.3, KEEPS_WAY = 0.35;
/** How thin a shoot that hangs from an old tree is at its end, and how much thicker it gets a metre (m of radius). */
const HAIR = 0.0009, HAIR_GAINS = 0.0003;
/** Wood that falls steeper than this, and thinner than `STRAND_THIN` (m, radius), is a hanging strand, and all on it, if no more than `STRAND_FLAT` (m) of that runs flat. */
const STRAND_FALL = -0.6, STRAND_THIN = 0.02, STRAND_FLAT = 0.5;

/** A piece of wood belongs to the bend of the strand that goes on from it where it turns down by more than this from the piece before it (radians). */
const STRAND_BENDS = 0.03;
/** How much of the way of the wood it is on such a strand sets out with, and over what length it comes back to its own (m). */
const SETS_OUT = 0.9, COMES_ROUND = 0.25;

/**
 * Have each strand begin where it begins to bend over, not where it first falls. The way up to there was laid anew like any
 * twig, and what falls hung from the end of one that rises: a corner of a right angle in every shoot. (Of a tree that weeps
 * with its age, whose shoots each bend in one arc.)
 */
function wholeBends(s: GrownTree["skeleton"], strand: Int32Array, planned: ArrayLike<number>): void {
  const kids = new Int32Array(s.count), root = Int32Array.from({ length: s.count }, (_, i) => i);
  for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) kids[s.parent[i]]++;
  const pitch = (i: number): number => {
    const p = s.parent[i], x = s.x[i] - s.x[p], y = s.y[i] - s.y[p], z = s.z[i] - s.z[p];
    return Math.atan2(y, Math.hypot(x, z));
  };
  for (let i = 1; i < s.count; i++) if (strand[i] === i) {
    let r = i;
    for (let p = s.parent[r]; s.parent[p] >= 0 && s.order[p] > 0 && !planned[p] && kids[p] === 1 && strand[p] < 0 && s.radius[p] < STRAND_THIN; p = s.parent[r]) {
      // (A twig that droops, with a shoot on it that sets out level, is no part of the shoot's bend.)
      if (s.parent[s.parent[p]] < 0 || pitch(p) < pitch(r) || pitch(s.parent[p]) - pitch(p) < STRAND_BENDS) break;
      r = p;
    }
    root[i] = r;
    for (let j = s.parent[i]; r !== i && j !== s.parent[r]; j = s.parent[j]) strand[j] = r;
  }
  for (let i = 0; i < s.count; i++) if (strand[i] >= 0) strand[i] = root[strand[i]];
}

/**
 * The tree with its wood laid anew between the stems, the main limbs and the sprays. The same tree every time. `rises`: no
 * limb of it arches over and hangs, unless its species does by habit.
 */
export function ramify(tree: GrownTree, dna: CambiumDna, seed: number, rises = false): GrownTree {
  const native = tree.cambium, planned = native?.planned;
  if (!native || !planned || !native.twigs.count) return tree;
  const s = tree.skeleton, tw = native.twigs, { height, crownRadius } = tree.size;
  const crook = clamp(dna.woodCrook ?? 0, 0, 1), loss = clamp(dna.leaderLoss ?? 0, 0, 1), tip = 0.0006 * dna.tipRadiusMm;

  // What stays: the stems, each strand that hangs, with the place it hangs from, and the plan's limbs, as far as they are limbs:
  // an end of one that carries little is thinner than it grew, and where it is a branch like any other it is laid like one.
  const strand = new Int32Array(s.count).fill(-1), hangs = dna.curtainOrder <= 4 && dna.curtainLength > WEEPS;
  // (Of a tree that weeps with its age the limbs rise, as any tree's do: only its shoots hang from them.)
  if (hangs || dna.weeps) {
    // (How much of the wood from here on does not fall: a wire that dips and runs on is no strand yet.)
    const flat = new Float64Array(s.count), long = (i: number, p: number): number => Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    for (let i = s.count - 1; i > 0; i--) {
      const p = s.parent[i];
      if (p < 0) continue;
      const l = long(i, p);
      if (s.y[i] - s.y[p] > 0.5 * STRAND_FALL * l) flat[i] += l;
      flat[p] += flat[i];
    }
    for (let i = 0; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0 || s.order[i] === 0 || planned[i]) continue;
      if (strand[p] >= 0) strand[i] = strand[p];
      else if (s.radius[i] < STRAND_THIN && s.y[i] - s.y[p] < STRAND_FALL * long(i, p) && flat[i] < STRAND_FLAT) strand[i] = i;
    }
    if (dna.weeps) wholeBends(s, strand, planned);
  }
  const bore = new Float64Array(s.count), went = new Float64Array(s.count);
  for (let k = 0; k < tw.count; k++) { const i = tw.nodeIndex[k]; bore[i]++; went[i] = Math.max(went[i], 0.6 * tw.scale[k]); }
  carry(Int32Array.from({ length: s.count }, (_, i) => i), s, bore, went, (i) => strand[i] >= 0);
  const dead = (i: number): boolean => tree.nodeState?.[i] === 2 && !bore[i], trunk = (i: number): boolean => s.order[i] === 0 || s.parent[i] < 0;
  const thick = Float32Array.from(s.radius, (r, i) => (trunk(i) || !bore[i] ? r : Math.min(r, stout(went[i], tip), 3.2 * tip * bore[i] ** 0.62)));
  // (A spruce's boughs and their side shoots are its habit. A bush without a plan has its thick wood stay, but no stem that bears nothing.)
  // (A pine with flat pads has no such boughs, though it keeps its leader in a wood.)
  const boughs = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65 && (!rises || (dna.crownEnvelope ?? 0) > 0), bush = !native.scaffold, least = bush ? 0 : LIMB_LEAST * height * (1 - (1 - KEEPS_WAY) * fullyWeeps(dna));
  const keep = (i: number): boolean => {
    if (dead(i) || (trunk(i) && !bush)) return true;
    return bore[i] > 0 && (trunk(i) || (boughs && s.order[i] <= 2) || (planned[i] > 0 && thick[i] >= least));
  };
  const stays = new Uint8Array(s.count);
  for (let i = 0; i < s.count; i++) if (keep(i)) for (let j = i; j >= 0 && !stays[j]; j = s.parent[j]) stays[j] = 1;
  // (Under the lowest it bore as it grew, a limb or a spray, the stem stays clear.)
  let bare = Infinity;
  for (let i = 1; i < s.count; i++) if (bore[i] && s.order[i] > 0 && s.parent[i] >= 0 && s.order[s.parent[i]] === 0) bare = Math.min(bare, s.y[s.parent[i]]);
  for (let k = 0; k < tw.count; k++) if (s.order[tw.nodeIndex[k]] === 0) bare = Math.min(bare, tw.y[k]);
  // (Nor does it stay clear where the leaves now stand lower than that: they get limbs from it.)
  const own = bare, upright = rises && !hangs && !dna.weeps && !boughs;
  if (upright) {
    const leaves = Float32Array.from(tw.y.subarray(0, tw.count)).sort()[Math.floor(STRAY_LEAF * tw.count)] - RUNG_UNDER * height;
    if (leaves < own - CANE * height) bare = Math.min(own, Math.max(tree.size.crownBase, leaves));
  }
  const fine = clamp(height / TALL, FINEST, 1), near = REACH * fine;
  // (The middle of the tree goes up through the mean place of its sprays.)
  let mx = 0, my = 0, mz = 0;
  for (let k = 0; k < tw.count; k++) { mx += tw.x[k]; my += tw.y[k]; mz += tw.z[k]; }
  const wood = new Wood(height, my > 0 ? mx / my : 0, my > 0 ? mz / my : 0, dna.basitony > 0.65, breastHeight(tree.size), loss, upright ? DROOPS * height : Infinity);
  if (bare < own) wood.low = own;
  layLimbs({ s, thick, angle: dna.branchAngleDeg, crownRadius, hangs, habit: hangs || boughs, bend: loss ? (BEND - GNARLED * crook) * (1 - loss) + CORNERED * loss : BEND - GNARLED * crook }, stays, wood, bare - 1e-3);

  // Where wood has to come to: the foot of each spray, and of each strand.
  const site: Site[] = [], of: number[] = [];
  for (let k = 0; k < tw.count; k++) if (strand[tw.nodeIndex[k]] < 0) {
    site.push([tw.x[k], tw.y[k], tw.z[k], tw.dx[k], tw.dy[k], tw.dz[k]]);
    of.push(k);
  }
  for (let i = 0; i < s.count; i++) if (strand[i] === i) {
    const p = s.parent[i], q = s.parent[p] < 0 ? p : s.parent[p], x = s.x[p] - s.x[q], y = s.y[p] - s.y[q], z = s.z[p] - s.z[q], l = Math.hypot(x, y, z) || 1;
    site.push([s.x[p], s.y[p], s.z[p], x / l, y / l, z / l]);
    of.push(-1 - i);
  }
  const n = site.length, narrow = (dna.appressedHabit ?? 0) > 0.3 ? ANGLE_PRESSED : ANGLE_LEAST;
  const angle = (gap: number): number => clamp(dna.branchAngleDeg * (1 + 0.6 * Math.exp(-gap / 0.6)), narrow, ANGLE_MOST);

  // The farthest first, so that the first branches are the long ones and the later spring from them.
  const end = new Int32Array(n).fill(-1);
  const lay = (sites: readonly number[], again = -1): void => {
    const heap = new Heap(), far = new Float64Array(n), seen = new Int32Array(n).fill(wood.x.length);
    for (const k of sites) heap.push(k, (far[k] = wood.gap(site[k], height)));
    while (heap.size && heap.top > near) {
      const k = heap.pop(), was = far[k], now = (far[k] = wood.gap(site[k], was, seen[k]));
      seen[k] = wood.x.length;
      if (now <= near) continue;
      // (Wood has come nearer since: it waits its turn.)
      if (now < was && heap.size && now < heap.top) {
        heap.push(k, now);
        continue;
      }
      const j = again >= 0 ? wood.from(site[k], 1.4 * now + 0.3 * fine, angle(now), crownRadius, CROWDED, undefined, again) : wood.from(site[k], 2.6 * now + 0.6, angle(now), crownRadius);
      if (j < 0) continue;
      end[k] = reachOut(wood, j, site[k], 0.002, -1);
    }
  };
  if (bare < own) rungs(wood, site, crownRadius, clamp(dna.lowerLimbAngleDeg - RUNG_UP, RUNG_ANGLES[0], RUNG_ANGLES[1]), new Random(hashSeed(seed) ^ 0x5d1e88a1), end);
  lay(Array.from({ length: n }, (_, k) => k));
  // A long bare way to a spray that other wood has come near since is given up for a short one from there.
  for (let k = 0; k < n; k++) {
    if (end[k] < 0 || wood.kids[end[k]].length) continue;
    const run = [end[k]];
    let L = 0, p = wood.parent[end[k]];
    for (let i = end[k]; ; i = p, p = wood.parent[i]) {
      L += wood.long(i);
      if (wood.old[p] !== -1 || wood.kids[p].length > 1) break;
      run.push(p);
    }
    if (L < 0.6) continue;
    for (const i of run) wood.gone[i] = true;
    const now = wood.gap(site[k], L), j = now < 0.5 * L ? wood.from(site[k], 0.62 * L, angle(now), crownRadius) : -1;
    if (j < 0) {
      for (const i of run) wood.gone[i] = false;
      continue;
    }
    const top = run[run.length - 1], q = wood.parent[top];
    wood.kids[q].splice(wood.kids[q].indexOf(top), 1);
    end[k] = reachOut(wood, j, site[k], 0.002, -1);
  }
  // Every spray and strand springs from the wood by it.
  const foot = new Int32Array(n);
  const spring = (k: number): void => { for (let r = 0.3, j = -1; j < 0; r *= 2) foot[k] = j = wood.from(site[k], r, angle(0), crownRadius, 0); };
  for (let k = 0; k < n; k++) spring(k);
  // What hangs from a long bare wire is laid again from the wood nearest to it, though that came a way round.
  const middle = of.map((k) => (k >= 0 ? [tw.x[k] + 0.4 * tw.scale[k] * tw.dx[k], tw.y[k] + 0.4 * tw.scale[k] * tw.dy[k], tw.z[k] + 0.4 * tw.scale[k] * tw.dz[k]] : null));
  unwire(wood, foot, middle, crownRadius, (sites, detour) => {
    lay(sites, detour);
    sites.forEach(spring);
  });
  settle(wood, site, foot, of.map((k) => (k >= 0 ? 1 : bore[-1 - k])), of.map((k) => (k >= 0 ? 0.6 * tw.scale[k] : HANGS * went[-1 - k])), 9 - 3 * crook - (9 - 3 * crook - CORNER_WIDE) * loss, tip,
    // (All that is on a strand moves with it: one of many leaves holds its place the better.)
    dna.weeps ? of.map((k) => (k >= 0 ? 1 : Math.sqrt(Math.max(1, bore[-1 - k])))) : undefined);
  // (A crooked species' twigs are not drawn with a curve.)
  const kink = 0.03 * crook * fine, rng = new Random(hashSeed(seed) ^ 0x3b1f7a55);
  for (let i = 0; i < wood.x.length; i++) {
    if (wood.old[i] !== -1) continue;
    const a = rng.range(0, 2 * Math.PI), u = rng.range(-1, 1), r = kink * rng.range(0.3, 1), c = Math.sqrt(1 - u * u);
    wood.x[i] += r * c * Math.cos(a);
    wood.y[i] += r * u;
    wood.z[i] += r * c * Math.sin(a);
  }
  archOver(wood, fullyWeeps(dna));
  if (loss) {
    corners(wood, loss, new Random(hashSeed(seed) ^ 0x19c6a4e3));
    uncurl(wood, foot);
  }
  return finish(tree, native, wood, strand, of, foot, tip, loss, Boolean(dna.weeps), fullyWeeps(dna));
}

/**
 * Lays the limbs of the leaves that stand lower than the lowest limb the tree grew (`wood.low`), from the lowest up, round and
 * round the stem. `angle`: how far from upright they leave it (degrees). `end`: the last node of each, for its site.
 */
function rungs(wood: Wood, site: readonly Site[], crownRadius: number, angle: number, rng: Random, end: Int32Array): void {
  const { x, y, z, height, low } = wood, room = RUNG_ROOM * height, rise = Math.cos((angle * Math.PI) / 180);
  const stem = Array.from(x.keys()).filter((i) => wood.stem[i] && wood.open[i] && y[i] < low);
  if (!stem.length) return;
  let turn = rng.range(0, 2 * Math.PI);
  for (let foot = site.reduce((a, s) => Math.min(a, s[1]), Infinity); foot < low; foot += RUNG * height, turn += GOLDEN) {
    let to = -1, most = RUNG_OUT * crownRadius, from = -1, least = Infinity;
    site.forEach((s, k) => {
      const out = Math.cos(turn) * (s[0] - wood.overX * s[1]) + Math.sin(turn) * (s[2] - wood.overZ * s[1]);
      if (s[1] >= foot && s[1] < foot + 1.5 * RUNG * height && out > most && wood.gap(s, room) >= room) [to, most] = [k, out];
    });
    if (to < 0) continue;
    for (const j of stem) {
      const dy = site[to][1] - y[j], L = Math.hypot(site[to][0] - x[j], dy, site[to][2] - z[j]) || 1e-6, v = L * (1 + 4 * Math.abs(dy / L - rise));
      if (v < least) [least, from] = [v, j];
    }
    end[to] = reachOut(wood, from, site[to], 0.002, -1);
  }
}

/**
 * The laid branches of a species whose shoots lose their leaders (`loss`) run straight for a piece or a few, turn where a
 * leader died, to one side and then to another, and run straight again. What springs from one goes with it, and an end
 * stays where its spray is. (Most turns are slight and a few are sharp: even ones would make it wind like a worm.)
 */
function corners(wood: Wood, loss: number, rng: Random): void {
  const { x, y, z, old, kids, gone } = wood, m = x.length, off = new Float64Array(3 * m), far = new Float64Array(m), line = wood.line();
  const goesOn = (i: number): number => kids[i].reduce((a, k) => (old[k] === -1 && !gone[k] && (a < 0 || far[k] > far[a]) ? k : a), -1);
  for (let q = line.length - 1; q >= 0; q--) if (wood.parent[line[q]] >= 0) far[wood.parent[line[q]]] = Math.max(far[wood.parent[line[q]]], far[line[q]] + wood.long(line[q]));
  const main = Int32Array.from({ length: m }, (_, i) => goesOn(i));
  for (const i of line) {
    const p = wood.parent[i];
    if (p < 0 || old[i] !== -1 || (old[p] === -1 && main[p] === i)) continue;
    let side = [0, 0, 0], from = p;
    for (let next = i; next >= 0; ) {
      // The straight way to the next corner, or to the end.
      const run = [next];
      for (let on = 1 + Math.floor(-1.9 * Math.log(1 - 0.95 * rng.next())); on > 0 && main[run[run.length - 1]] >= 0; on--) run.push(main[run[run.length - 1]]);
      const to = run[run.length - 1], ux = x[to] - x[from], uy = y[to] - y[from], uz = z[to] - z[from], l = Math.hypot(ux, uy, uz) || 1, at = [0, 0, 0];
      if (main[to] >= 0) {
        const b = rng.onSphere(), v = side.map((c, k) => b[k] - 0.7 * c), a = (v[0] * ux + v[1] * uy + v[2] * uz) / (l * l);
        const w = [v[0] - a * ux, v[1] - a * uy, v[2] - a * uz], n = Math.hypot(w[0], w[1], w[2]) || 1, d = loss * CORNER_OFF * Math.min(l, 0.9 * wood.fine) * (0.12 + 0.88 * rng.next() ** 2);
        side = w.map((c) => c / n);
        for (let c = 0; c < 3; c++) at[c] = d * side[c];
      }
      let along = 0;
      const all = run.reduce((t, k) => t + wood.long(k), 0) || 1;
      for (const k of run) {
        along += wood.long(k) / all;
        for (let c = 0; c < 3; c++) off[3 * k + c] = off[3 * from + c] + Math.min(1, along) * (at[c] - off[3 * from + c]);
      }
      from = to;
      next = main[to];
    }
  }
  for (let i = 0; i < m; i++) { x[i] += off[3 * i]; y[i] += off[3 * i + 1]; z[i] += off[3 * i + 2]; }
}

/**
 * The laid branches of a tree that has come to weep bend over under what hangs from them (`by`, 0 to 1): each sets out
 * steeper than straight to where it goes and comes down to it. What springs from one goes with it, and its end stays.
 */
function archOver(wood: Wood, by: number): void {
  if (!by) return;
  const { y, old, kids, gone, parent } = wood, m = y.length, off = new Float64Array(m), far = new Float64Array(m), line = wood.line();
  for (let q = line.length - 1; q >= 0; q--) if (parent[line[q]] >= 0) far[parent[line[q]]] = Math.max(far[parent[line[q]]], far[line[q]] + wood.long(line[q]));
  const main = Int32Array.from({ length: m }, (_, i) => kids[i].reduce((a, k) => (old[k] === -1 && !gone[k] && (a < 0 || far[k] > far[a]) ? k : a), -1));
  for (const i of line) {
    const p = parent[i];
    if (p < 0 || old[i] !== -1 || (old[p] === -1 && main[p] === i)) continue;
    const run = [i];
    while (main[run[run.length - 1]] >= 0) run.push(main[run[run.length - 1]]);
    const long = run.reduce((t, k) => t + wood.long(k), 0) || 1, high = by * Math.min(ARCH * long, ARCH_MOST * wood.fine);
    let s = 0;
    for (const k of run) {
      s += wood.long(k) / long;
      const t = Math.min(1, s);
      off[k] = off[p] * (1 - t) + high * 6.75 * t * (1 - t) ** 2 * (1 - t / 3);
    }
  }
  for (let i = 0; i < m; i++) y[i] += off[i];
}

/** Opens the curls of a crooked species' branches: a stretch that goes too far round (`CURL`) comes nearer to its straight line. */
function uncurl(wood: Wood, foot: Int32Array): void {
  const { x, y, z, parent, gone, kids, stem } = wood, over = CURL_OVER * wood.fine, line = wood.line(), m = x.length, bears = new Float64Array(m);
  for (const j of foot) if (j >= 0) bears[j]++;
  for (let q = line.length - 1; q >= 0; q--) if (parent[line[q]] >= 0) bears[parent[line[q]]] += bears[line[q]];
  // (A branch goes on in the one that bears the most.)
  const on = Int32Array.from({ length: m }, (_, i) => kids[i].reduce((a, k) => (gone[k] || stem[k] || !bears[k] || (a >= 0 && bears[k] <= bears[a]) ? a : k), -1));
  const gap = (a: number, b: number): number => Math.hypot(x[a] - x[b], y[a] - y[b], z[a] - z[b]);
  for (const i of line) {
    const p = parent[i];
    if (p < 0 || stem[i] || gone[i] || (!stem[p] && on[p] === i)) continue;
    const way = [p];
    for (let k = i; k >= 0; k = on[k]) way.push(k);
    for (let turn = 0; turn < 60; turn++) {
      let most = 0.01 * over, from = -1, to = -1;
      for (let a = 0; a < way.length - 2; a++) for (let b = a + 1, L = 0; b < way.length; b++) {
        L += gap(way[b - 1], way[b]);
        if (L > over) break;
        const off = L - CURL * gap(way[a], way[b]);
        if (off > most) [most, from, to] = [off, a, b];
      }
      if (from < 0) break;
      const a = way[from], b = way[to], at = [0];
      for (let k = from + 1; k <= to; k++) at.push(at[at.length - 1] + gap(way[k - 1], way[k]));
      for (let k = from + 1; k < to; k++) {
        const t = at[k - from] / at[to - from], j = way[k];
        x[j] += 0.35 * (x[a] + t * (x[b] - x[a]) - x[j]);
        y[j] += 0.35 * (y[a] + t * (y[b] - y[a]) - y[j]);
        z[j] += 0.35 * (z[a] + t * (z[b] - z[a]) - z[j]);
      }
    }
  }
}

/**
 * The laid branches that are long bare wires to a few sprays, each taken away and its sprays laid again (`lay`), where
 * that is less bare and grows no worse. `at`: where each site's spray is (a strand has none, and keeps its wood).
 */
function unwire(wood: Wood, foot: Int32Array, at: readonly (readonly number[] | null)[], crownRadius: number, lay: (sites: number[], detour: number) => void): void {
  const { x, y, z, parent, kids, old, gone, stem, fine } = wood, by = BY * fine, sprays = new Near(by);
  at.forEach((p, k) => { if (p) sprays.put(k, p[0], p[1], p[2]); });
  const clothed = (i: number): boolean => {
    let is = false;
    const see = (k: number): void => { is ||= (at[k]![0] - x[i]) ** 2 + (at[k]![1] - y[i]) ** 2 + (at[k]![2] - z[i]) ** 2 < by * by; };
    for (let r = 0; r <= 1 && !is; r++) sprays.ring(x[i], y[i], z[i], r, see);
    return is;
  };
  /** What hangs from every node: a strand counts as enough. */
  const count = (): Float64Array => {
    const bears = new Float64Array(x.length), line = wood.line();
    foot.forEach((j, k) => { bears[j] += at[k] ? 1 : FEW; });
    for (let q = line.length - 1; q >= 0; q--) if (parent[line[q]] >= 0) bears[parent[line[q]]] += bears[line[q]];
    return bears;
  };
  /** Of the ways to some sites: the longest bare one to a few sprays (m), and how far over what they may (`IN`, `PAST`) they come back in or go past the middle (of the crown's radius). */
  const worst = (sites: readonly number[], bears: Float64Array): { bare: number; aside: number } => {
    let bare = 0, aside = 0;
    for (const k of sites) {
      const line: number[] = [];
      for (let i = foot[k]; i >= 0; i = parent[i]) line.push(i);
      for (let q = line.length - 1, run = 0, far = 0, fx = 0, fz = 0; q >= 0; q--) {
        const i = line[q], ax = x[i] - wood.overX * y[i], az = z[i] - wood.overZ * y[i], off = Math.sqrt(ax * ax + az * az);
        if (off > far) [far, fx, fz] = [off, ax, az];
        if (stem[i]) continue;
        aside = Math.max(aside, (far - off) / crownRadius - IN, far > 0.15 * crownRadius ? -(ax * fx + az * fz) / far / crownRadius - PAST : 0);
        run = old[i] !== -1 || bears[i] >= FEW || clothed(i) ? 0 : run + wood.long(i);
        bare = Math.max(bare, run);
      }
    }
    return { bare, aside };
  };
  const wires: number[] = [];
  let bears = count();
  {
    const bare = new Float64Array(x.length), top = new Int32Array(x.length).fill(-1), found = new Set<number>();
    for (const i of wood.line()) {
      const p = parent[i];
      if (p < 0 || old[i] !== -1 || !bears[i] || bears[i] >= FEW || clothed(i)) continue;
      bare[i] = bare[p] + wood.long(i);
      top[i] = top[p] >= 0 ? top[p] : i;
      if (bare[i] > BARE * fine) found.add(top[i]);
    }
    wires.push(...found);
  }
  for (const wire of wires) {
    // (With what bears nothing else. A limb that would be left with nothing keeps it.)
    let t = wire;
    while (old[parent[t]] === -1 && bears[parent[t]] <= bears[wire]) t = parent[t];
    const p = parent[t];
    if (gone[t] || bears[p] <= bears[wire]) continue;
    const under: number[] = [t];
    for (let q = 0; q < under.length; q++) under.push(...kids[under[q]]);
    const is = new Set(under), sites = Array.from(foot.keys()).filter((k) => is.has(foot[k])), was = worst(sites, bears), stood = sites.map((k) => foot[k]);
    const place = kids[p].indexOf(t);
    kids[p].splice(place, 1);
    for (const i of under) gone[i] = true;
    const first = x.length, crowd = wood.crowd.slice(), tries = AGAIN.map((detour) => {
      lay(sites, detour);
      const now = worst(sites, count());
      // (And the new wood goes again, from its ends in. What parted old wood in two stays.)
      for (let more = true; more; ) {
        more = false;
        for (let i = x.length - 1; i >= first; i--) if (!gone[i] && !kids[i].length) {
          gone[i] = more = true;
          kids[parent[i]].splice(kids[parent[i]].indexOf(i), 1);
        }
      }
      crowd.forEach((c, i) => { wood.crowd[i] = c; });
      sites.forEach((k, q) => { foot[k] = stood[q]; });
      return now.aside <= was.aside ? now.bare : Infinity;
    });
    const best = Math.min(...tries);
    if (best < was.bare - BETTER * fine) lay(sites, AGAIN[tries.indexOf(best)]);
    else {
      for (const i of under) gone[i] = false;
      kids[p].splice(place, 0, t);
    }
    bears = count();
  }
}

/** A place on the way of a limb: x, y, z, its radius, the node it is (-2: none, between two) and whether it is a stem's. */
type Piece = [x: number, y: number, z: number, radius: number, node: number, stem: boolean];

/**
 * A limb as it grew may fold back on itself, where its tip died or the light turned it: it is drawn straight across
 * the fold, and across what is left of it, until it folds no more. (Over the top of a tree that weeps it may.)
 */
function unfold(way: Piece[], over: number, arches: boolean): void {
  const n = way.length, gap = (a: Piece, b: Piece): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let base = 0;
  while (base + 1 < n && way[base + 1][5]) base++;
  for (let turn = 0; turn < 80; turn++) {
    let most = 0.02 * over, from = -1, to = -1;
    for (let a = base; a < n - 2; a++) for (let b = a + 1, L = 0, top = -Infinity; b < n; b++) {
      L += gap(way[b - 1], way[b]);
      if (L > over) break;
      const off = L - FOLD * gap(way[a], way[b]), arch = arches && top > Math.max(way[a][1], way[b][1]) + 0.1 * L;
      if (off > most && !arch) [most, from, to] = [off, a, b];
      top = Math.max(top, way[b][1]);
    }
    if (from < 0) return;
    const a = way[from], b = way[to], at = [0];
    for (let k = from + 1; k <= to; k++) at.push(at[at.length - 1] + gap(way[k - 1], way[k]));
    for (let k = from + 1; k < to; k++) {
      const t = at[k - from] / at[to - from];
      for (const c of [0, 1, 2] as const) way[k][c] = a[c] + t * (b[c] - a[c]);
    }
  }
}

/**
 * Makes thick wood bend no more sharply than round a circle of `least` times its own radius: a corner of it is cut, over
 * as much of it on both sides as that takes. (Thin wood turns within its own piece as it likes.)
 */
function unbend(way: Piece[], least: number): void {
  const n = way.length;
  for (let sweep = 0, most = Infinity; sweep < UNBENDS && most > UNBENT; sweep++) {
    most = 0;
    for (let q = 1; q < n - 1; q++) {
      // (From the one end and from the other, so that a corner is cut evenly.)
      const k = sweep & 1 ? n - 1 - q : q, a = way[k - 1], o = way[k], b = way[k + 1];
      if (o[5]) continue;
      const ux = o[0] - a[0], uy = o[1] - a[1], uz = o[2] - a[2], vx = b[0] - o[0], vy = b[1] - o[1], vz = b[2] - o[2], l = Math.hypot(ux, uy, uz), m = Math.hypot(vx, vy, vz);
      if (l < 1e-6 || m < 1e-6) continue;
      const turn = (between(ux, uy, uz, vx, vy, vz) * Math.PI) / 180, may = (0.5 * (l + m)) / (least * o[3]);
      if (turn <= may) continue;
      most = Math.max(most, turn - may);
      const t = l / (l + m), f = 1 - (0.8 * may) / turn;
      for (const c of [0, 1, 2] as const) o[c] += f * (a[c] + t * (b[c] - a[c]) - o[c]);
    }
  }
}

/** A tree as it grew: its wood, how thick that is for what it bears, and the ways of its species. */
interface Grown {
  s: Skeleton;
  thick: Float32Array;
  angle: number;
  crownRadius: number;
  /** It weeps: its wood may go over the top. */
  hangs: boolean;
  /** Its limbs lie as they do by habit, strands or whorled boughs: none is given up. */
  habit: boolean;
  /** The sharpest its thick wood may bend: the radius of the bend, in the wood's own. */
  bend: number;
}

/**
 * The limbs that stay, in lengths no longer than a branch needs to leave them anywhere, the thickest first. An arm that
 * left its limb backward leaves it nearer the stem instead, from where it can lean the way the limb goes; and so does what
 * goes on from where a limb swings back on itself. Where there is no such place it does not stay, and other wood comes to
 * its sprays. `bare`: how high the stem bears nothing.
 */
function layLimbs(tree: Grown, stays: Uint8Array, wood: Wood, bare: number): void {
  const { s, thick, hangs, habit } = tree;
  const at = new Int32Array(s.count).fill(-1), kids: number[][] = Array.from({ length: s.count }, () => []);
  const heap = new Heap(), stem = (i: number): boolean => s.order[i] === 0, cut = new Set<number>();
  for (let i = 0; i < s.count; i++) {
    if (!stays[i]) continue;
    if (s.parent[i] >= 0) kids[s.parent[i]].push(i);
    else heap.push(i, Infinity);
  }
  while (heap.size) {
    // One limb, as its thickest wood goes on.
    const run = [heap.pop()];
    for (let i = run[0]; ; run.push(i)) {
      let main = -1;
      for (const c of kids[i]) if (main < 0 || (stem(c) && !stem(main)) || (stem(c) === stem(main) && thick[c] > thick[main])) main = c;
      if (main < 0) break;
      i = main;
    }
    const i = run[0], p = s.parent[i];
    let q = p < 0 ? wood.add(s.x[i], s.y[i], s.z[i], -1, thick[i], i, false, true) : at[p], first = 0;
    if (p < 0) {
      at[i] = q;
      first = 1;
    } else if (!stem(i) && !stem(p)) {
      const now = leanOn(tree, run, wood, q, cut.has(i));
      if (!now) continue;
      // (What left the first of it leaves the new way at the same share.)
      now.forEach((j, k) => { at[run[k]] = j; });
      first = now.length;
      if (first) q = now[first - 1];
    }
    if (p >= 0 && !first && wood.kids[q].length) wood.leaves(q);
    // The rest of it in pieces, its folds drawn out.
    const way: Piece[] = [[wood.x[q], wood.y[q], wood.z[q], 0, -1, true]];
    for (let c = first; c < run.length; c++) {
      const i = run[c], p = s.parent[i], trunk = stem(i), [x, y, z] = way[way.length - 1], dx = s.x[i] - x, dy = s.y[i] - y, dz = s.z[i] - z;
      // (A stem's own pieces do, but for where it gets limbs it had not.)
      const piece = trunk ? (Math.max(y, s.y[i]) > bare && Math.min(y, s.y[i]) < wood.low ? RUNG_PIECE : Infinity) : STEP;
      const m = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / (piece * wood.fine)));
      const r = !trunk && stem(p) ? Math.min(thick[p], 1.15 * thick[i]) : thick[p];
      for (let k = 1; k <= m; k++) {
        const t = k / m;
        way.push([x + t * dx, y + t * dy, z + t * dz, r + t * (thick[i] - r), k === m ? i : -2, trunk]);
      }
    }
    unfold(way, FOLD_OVER * wood.fine, hangs);
    unbend(way, tree.bend);
    const swing = habit ? way.length - 1 : swingsAt(way, wood, q), last = Math.min(swing, hangsAt(way, wood, q));
    for (const [x, y, z, r, node, trunk] of way.slice(1, last + 1)) {
      q = wood.add(x, y, z, q, r, node, !trunk || y >= bare, trunk);
      if (node >= 0) at[node] = q;
    }
    // (What leaves it, and what went on from its end.)
    for (let c = 0; c < run.length && at[run[c]] >= 0; c++) for (const k of kids[run[c]]) {
      if (k !== run[c + 1]) heap.push(k, stem(k) ? 100 + thick[k] : thick[k]);
      // (What hung goes, and its sprays get other wood.)
      else if (at[k] < 0 && last === swing) {
        cut.add(k);
        heap.push(k, thick[k]);
      }
    }
  }
}

/** Where a limb's way (from node `q` of the wood) turns down to hang (`CANE`): the node to end it at, or its end. */
function hangsAt(way: readonly Piece[], wood: Wood, q: number): number {
  const end = way.length - 1, rise = (a: number, b: number): number => (way[b][1] - way[a][1]) / (Math.hypot(way[b][0] - way[a][0], way[b][1] - way[a][1], way[b][2] - way[a][2]) || 1);
  if (wood.droops === Infinity) return end;
  for (let k = 1, crest = wood.crest[q]; k <= end; k++) {
    crest = way[k][5] ? way[k][1] : Math.max(crest, way[k][1]);
    if (crest - way[k][1] <= CANE * wood.height) continue;
    let a = k;
    for (let L = 0; a > 0 && L < 0.5 * SWING * wood.fine; a--) L += Math.hypot(way[a][0] - way[a - 1][0], way[a][1] - way[a - 1][1], way[a][2] - way[a - 1][2]);
    if (rise(a, k) > -HANGS_DOWN) continue;
    let last = k;
    while (last > 1 && !way[last][5] && rise(last - 1, last) < -LEVEL) last--;
    return last;
  }
  return end;
}

/** Where a limb's way (from node `q` of the wood) first swings back on itself, by more than `SWUNG` degrees: the node to end it at, or its end. */
function swingsAt(way: readonly Piece[], wood: Wood, q: number): number {
  const n = way.length, far = SWING * wood.fine, on = [0];
  for (let k = 1; k < n; k++) on.push(on[k - 1] + Math.hypot(way[k][0] - way[k - 1][0], way[k][1] - way[k - 1][1], way[k][2] - way[k - 1][2]));
  let most = SWUNG, at = -1;
  for (let k = 1; k < n - 1; k++) {
    if (way[k][5] || way[k][4] < 0) continue;
    let a = k, b = k;
    while (a > 0 && on[k] - on[a] < far) a--;
    while (b < n - 1 && on[b] - on[k] < far) b++;
    // (Its way before this may be the wood's it leaves.)
    let from = [way[a][0], way[a][1], way[a][2]];
    if (a === 0) {
      let j = q;
      for (let L = on[k]; L < far && wood.parent[j] >= 0 && !wood.stem[wood.parent[j]]; j = wood.parent[j]) L += wood.long(j);
      from = [wood.x[j], wood.y[j], wood.z[j]];
    }
    const turn = swung(way[k][0] - from[0], way[k][1] - from[1], way[k][2] - from[2], way[b][0] - way[k][0], way[b][1] - way[k][1], way[b][2] - way[k][2], OVER);
    if (turn > most) [most, at] = [turn, k];
    else if (at >= 0 && turn < SWUNG) break;
  }
  return at < 0 ? n - 1 : at;
}

/**
 * An arm that turns back where it leaves its limb (at `q`), swings back soon after or heads back as a whole leaves it at a
 * better place instead and joins its own way past the turn: where each of the nodes up to there is then, or none where it
 * stays as it grew; `null` where it heads back and there is no better place. `cut`: it goes on from where a limb swung back.
 */
function leanOn(tree: Grown, run: readonly number[], wood: Wood, q: number, cut: boolean): number[] | null {
  const { s, thick, angle, crownRadius, hangs, habit } = tree;
  const near = clamp(6 * wood.radius[q], 0.3 * wood.fine, 1), far = SWING * wood.fine, turned = back(s, run, wood, q, near, near, 0, true);
  const swung = hangs ? 0 : Math.max(back(s, run, wood, q, far, far, habit ? 0 : OVER), habit ? 0 : back(s, run, wood, q, far, Infinity, OVER)), stays = habit || (swung <= SWUNG && !cut) ? [] : null;
  if (!cut && turned <= clamp(angle + 20, 68, 90) && swung <= SWUNG) return [];
  const slender = thick[run[0]] < ARM_THIN, whole = clamp(12 * thick[run[0]], 0.8 * wood.fine, 2.2), last = run.length - 1;
  const own = new Set<number>(), way: number[] = [];
  for (let a = q; a >= 0 && !wood.stem[a]; a = wood.parent[a]) own.add(a);
  for (const i of run) {
    const p = s.parent[i];
    way.push((way[way.length - 1] ?? 0) + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]));
  }
  const past = (L: number): number => {
    const c = way.findIndex((w) => w >= L);
    return c < 0 ? last : c;
  };
  for (let L = whole, c = -1; c < last && L <= Math.max(whole, RELAID * wood.fine); L *= 1.6) {
    c = past(L);
    const e = run[c], g = run[past(way[c] + 0.5 * whole)], f = g === e ? s.parent[e] : e;
    const dx = s.x[g] - s.x[f], dy = s.y[g] - s.y[f], dz = s.z[g] - s.z[f], l = Math.hypot(dx, dy, dz) || 1;
    const to: Site = [s.x[e], s.y[e], s.z[e], dx / l, dy / l, dz / l];
    // On its own limb, a thin one on another by it if need be, from wood no thinner, and only where it then runs on without another corner.
    for (const only of slender ? [own, null] : [own]) {
      const j = wood.from(to, 2 * whole + L, angle, crownRadius, 0, (a) => (only ? only.has(a) : !wood.stem[a]) && wood.radius[a] >= 0.9 * thick[e]);
      if (j < 0) continue;
      const x = to[0] - wood.x[j], y = to[1] - wood.y[j], z = to[2] - wood.z[j];
      const off = between(x, y, z, wood.wx[j], wood.wy[j], wood.wz[j]), comes = between(x, y, z, dx, dy, dz);
      if (off >= 75 || off >= Math.max(turned, swung) || comes >= (slender ? 70 : 50)) continue;
      if (!habit && back(s, run, wood, j, far, Infinity, OVER) > SWUNG) continue;
      const now: number[] = [];
      for (let a = reachOut(wood, j, to, thick[e], e); a !== j; a = wood.parent[a]) now.unshift(a);
      return run.slice(0, c + 1).map((_, k) => now[clamp(Math.round((way[k] / way[c]) * now.length) - 1, 0, now.length - 1)]);
    }
  }
  return stays;
}

/**
 * How far an arm has turned from the way its limb comes to `q` over its last `far` metres, over the first `on` of its own
 * (degrees, `over` more where it goes over and down); 0 where the limb has hardly left its stem, but if the stem counts with it.
 */
function back(s: Skeleton, run: readonly number[], wood: Wood, q: number, far: number, on: number, over: number, stem = false): number {
  const { x, y, z } = wood;
  const to = (b: number): [number, number, number] => [s.x[run[b]] - x[q], s.y[run[b]] - y[q], s.z[run[b]] - z[q]];
  let a = q, b = 0, L = 0;
  for (; wood.parent[a] >= 0 && L < far && (stem || !wood.stem[wood.parent[a]]); a = wood.parent[a]) L += wood.long(a);
  if (!stem && L < 0.4 * wood.fine) return 0;
  while (b < run.length - 1 && Math.hypot(...to(b)) < on) b++;
  return swung(x[q] - x[a], y[q] - y[a], z[q] - z[a], ...to(b), over);
}

/** How far a way has swung round from the one before it (degrees), by `over` more if that rose and it comes down. */
function swung(ux: number, uy: number, uz: number, vx: number, vy: number, vz: number, over: number): number {
  return between(ux, uy, uz, vx, vy, vz) + (uy > 0 && vy < -LEVEL * Math.hypot(vx, vy, vz) ? over : 0);
}

/** The angle between two directions (degrees). */
function between(ux: number, uy: number, uz: number, vx: number, vy: number, vz: number): number {
  const cos = (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1);
  return (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI;
}

/** A branch from node `j` to a place: it leaves so that it bends evenly, and comes to its end the way that points. */
function reachOut(wood: Wood, j: number, to: Site, radius: number, old: number): number {
  const f = [wood.x[j], wood.y[j], wood.z[j]], c = [to[0] - f[0], to[1] - f[1], to[2] - f[2]], L = Math.hypot(c[0], c[1], c[2]) || 1e-6;
  const unit = (a: number[]): number[] => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return a.map((v) => v / l);
  };
  const way = c.map((v) => v / L), end = unit(way.map((v, a) => v + 0.55 * to[3 + a]));
  const across = way[0] * end[0] + way[1] * end[1] + way[2] * end[2], axis = [wood.wx[j], wood.wy[j], wood.wz[j]], bent = 0.25 * Math.min(1, L / 1.5);
  const start = unit(way.map((v, a) => 2 * across * v - end[a] + bent * axis[a]));
  wood.leaves(j);
  const steps = Math.max(1, Math.ceil(L / (STEP * wood.fine) - 0.35)), thick = old >= 0 ? Math.min(wood.radius[j], 1.15 * radius) : radius;
  let i = j;
  for (let q = 1; q <= steps; q++) {
    const t = q / steps, h1 = t * (1 - t) * (1 - t), h2 = t * t * (t - 1), h = t * t * (3 - 2 * t);
    const p = [0, 1, 2].map((a) => f[a] + h * c[a] + L * (h1 * start[a] + h2 * end[a]));
    i = wood.add(p[0], p[1], p[2], i, thick + t * (radius - thick), old < 0 ? -1 : q === steps ? old : -2);
  }
  return i;
}

/**
 * Let the wood settle: every node goes toward the middle of those it joins, the thicker the wood between them the more.
 * A fork's arms come to lie as their thickness asks (the pull goes as its power `PULL`: two equal arms stand some 70 degrees
 * apart), a corner spreads over the wood on both sides. A spray holds its place, one at an end the more, where nothing goes
 * on to pull the other way; and so do the limbs, but for their corners. A stem gives way sideways alone: it is as thick at a
 * height as it grew. `site`: where each spray stood, `foot` the node it springs from now, and `load` and `beyond` how many
 * hang from there, and how far they reach. `firm`: how many times firmer than one spray each holds its place.
 */
const PULL = 1.4, HOLD = 0.004, HOLD_END = 8;
function settle(wood: Wood, site: readonly Site[], foot: Int32Array, load: readonly number[], beyond: readonly number[], rounds: number, tip: number, firm?: readonly number[]): void {
  const m = wood.x.length, { x, y, z, parent, old } = wood, bears = new Float64Array(m), holds = new Float64Array(m), reach = new Float64Array(m);
  foot.forEach((j, k) => { bears[j] += load[k]; holds[j] += firm ? firm[k] : 1; reach[j] = Math.max(reach[j], beyond[k]); });
  const line = wood.line();
  carry(line, wood, bears, reach, () => false);
  const pull = thickness(wood, line, bears, reach, tip, (i) => wood.stem[i]).map((r) => r ** PULL);
  // (Where its sprays hold each node: an end where they stood, and the wood on the way half as near to that.)
  const ox = new Float64Array(m), oy = new Float64Array(m), oz = new Float64Array(m), stem = (i: number) => wood.stem[i];
  const ends = (i: number) => !wood.kids[i].some((k) => bears[k] > 0);
  foot.forEach((j, k) => {
    const near = ends(j) ? 1 : 0.5, of = firm ? holds[j] / firm[k] : holds[j];
    ox[j] += (x[j] + near * (site[k][0] - x[j])) / of;
    oy[j] += (y[j] + near * (site[k][1] - y[j])) / of;
    oz[j] += (z[j] + near * (site[k][2] - z[j])) / of;
  });
  // (How far a limb goes on from each node: its end gives way to the branches that take over from it.)
  const goes = new Float64Array(m);
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = parent[i];
    if (p >= 0 && old[i] !== -1) goes[p] = Math.max(goes[p], goes[i] + wood.long(i));
  }
  const free: number[] = [], hold: number[] = [], up = new Map<number, [number, number, number]>();
  for (const i of line) {
    if (parent[i] < 0 || !bears[i] || (stem(i) && (wood.radius[i] > 0.05 || parent[parent[i]] < 0))) continue;
    let own = holds[i] * (ends(i) ? HOLD_END : 1) * HOLD ** PULL, limb = 0;
    if (stem(i)) {
      const p = parent[i], k = wood.kids[i].find(stem) ?? i, l = Math.hypot(x[k] - x[p], y[k] - y[p], z[k] - z[p]) || 1;
      up.set(i, [(x[k] - x[p]) / l, (y[k] - y[p]) / l, (z[k] - z[p]) / l]);
    }
    if (old[i] !== -1) {
      // (A limb rounds its corners over some of its own thicknesses, a crooked species' over fewer.)
      const wide = clamp(rounds * wood.radius[i], Math.min(0.3, 0.05 * rounds), 1.1);
      limb = 2 * pull[i] * ((STEP * wood.fine) / wide) ** 2 * (stem(i) ? 1 : Math.min(1, goes[i]) ** 2);
      own += limb;
    }
    // (And a limb its own place.)
    const t = own ? limb / own : 0;
    ox[i] += t * (x[i] - ox[i]); oy[i] += t * (y[i] - oy[i]); oz[i] += t * (z[i] - oz[i]);
    free.push(i);
    hold.push(own);
  }
  for (let sweep = 0; sweep < 14; sweep++) {
    for (let q = 0; q < free.length; q++) {
      const i = sweep & 1 ? free[q] : free[free.length - 1 - q], own = sweep & 1 ? hold[q] : hold[free.length - 1 - q], p = parent[i];
      let w = pull[i] + own, a = pull[i] * x[p] + own * ox[i], b = pull[i] * y[p] + own * oy[i], c = pull[i] * z[p] + own * oz[i];
      for (const k of wood.kids[i]) if (bears[k]) { w += pull[k]; a += pull[k] * x[k]; b += pull[k] * y[k]; c += pull[k] * z[k]; }
      const [ux, uy, uz] = up.get(i) ?? [0, 0, 0], dx = a / w - x[i], dy = b / w - y[i], dz = c / w - z[i], along = dx * ux + dy * uy + dz * uz;
      x[i] += 0.6 * (dx - along * ux); y[i] += 0.6 * (dy - along * uy); z[i] += 0.6 * (dz - along * uz);
    }
  }
}

/**
 * How thick wood is by what it bears (`bears`) and how far that reaches: what is laid as thick as a branch of this tree
 * grows for it, a limb as it grew but for an end that carries less than it did. From the ends in, a branch is no thinner
 * than what goes on from it, and a limb not much thicker than all that does. `keeps`: wood that stays as it is. A bush
 * (`wood.bush`) has no trunk: see `tapered`.
 */
function thickness(wood: Wood, line: readonly number[], bears: Float64Array, reach: Float64Array, tip: number, keeps: (i: number) => boolean): Float64Array {
  if (wood.bush) return tapered(wood, line, bears, reach, tip);
  const m = wood.x.length;
  // (Its stem says how the wood of this tree thickens with what it bears: as a power of the sprays.)
  const powers: number[] = [];
  for (let i = 0; i < m; i++) if (wood.stem[i] && bears[i] > 20) powers.push(Math.log(wood.radius[i] / tip) / Math.log(bears[i]));
  const own = powers.length ? powers.sort((a, b) => a - b)[powers.length >> 1] : 0.6, power = clamp(own, 0.42, 0.62);
  const radius = Float64Array.from({ length: m }, (_, i) => {
    const usual = (of: number): number => tip * Math.max(1, bears[i]) ** of;
    if (wood.old[i] === -1) {
      // (One that reaches far and bears little is more slender than so long a branch would be with all it could bear.)
      const r = usual(power), long = strong(reach[i]);
      return Math.min(r < long ? r ** LIGHT * long ** (1 - LIGHT) : r, slim(reach[i], tip));
    }
    // (A limb that carries next to nothing now is thin, but no wire.)
    return keeps(i) || !bears[i] ? wood.radius[i] : Math.max(reach[i] / WIRE, Math.min(clamp(wood.radius[i], LEANEST * usual(power), STOUTEST * usual(own)), stout(reach[i], tip)));
  });
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q];
    if (!bears[i] || keeps(i)) continue;
    let most = 0, all = 0, on = 0;
    for (const c of wood.kids[i]) {
      if (!bears[c]) continue;
      most = Math.max(most, radius[c]);
      all += (radius[c] + TAPER * wood.long(c)) ** 2;
      on++;
    }
    if (!on) radius[i] = Math.min(radius[i], ENDS * tip);
    else if (wood.old[i] === -1) radius[i] = Math.max(radius[i], most);
    else radius[i] = Math.min(radius[i], (on > 1 ? 1.2 : 1) * Math.sqrt(all));
  }
  return radius;
}

/**
 * How thick a bush's wood is: every stem, with all that divides from it, thins to its ends without a step. It is as thick as
 * it grew up to the height a stem is measured at (`wood.breast`).
 */
function tapered(wood: Wood, line: readonly number[], bears: Float64Array, reach: Float64Array, tip: number): Float64Array {
  const m = wood.x.length, radius = Float64Array.from(wood.radius), from = new Int32Array(m), forks = new Float64Array(m), thins = new Float64Array(m);
  for (const i of line) {
    const p = wood.parent[i];
    if (p < 0 || (from[p] === p && wood.stem[i] && wood.y[p] < wood.breast)) {
      if (p >= 0) radius[i] = Math.min(radius[i], radius[p]);
      const all = Math.log(Math.max(1, radius[i] / tip)), way = Math.log(Math.max(1.5, reach[i] / END_REACH)), many = Math.log(Math.max(2, bears[i]));
      from[i] = i;
      forks[i] = clamp((all - THINS[0] * way) / many, FORKS[0], FORKS[1]);
      thins[i] = clamp((all - forks[i] * many) / way, THINS[0], THINS[1]);
      continue;
    }
    const f = (from[i] = from[p]);
    if (bears[i]) radius[i] = Math.max(Math.min(tip, radius[f]), radius[f] * (bears[i] / bears[f]) ** forks[f] * (reach[i] / reach[f]) ** thins[f]);
  }
  return radius;
}

/** The tree on its new wood: how thick it is, and all that sits on it. `arcs`: what hangs from it keeps its curve. */
function finish(tree: GrownTree, native: CambiumNativeData, wood: Wood, strand: Int32Array, of: readonly number[], foot: Int32Array, tip: number, loss: number, arcs: boolean, hair: number): GrownTree {
  const s = tree.skeleton, t = native.twigs;
  // The strands hang from it as they did.
  const on = new Int32Array(t.count).fill(-1), shift = new Float32Array(3 * t.count), hung = new Int32Array(s.count).fill(-1);
  of.forEach((k, q) => { if (k >= 0) on[k] = foot[q]; else hung[-1 - k] = foot[q]; });
  const placed = new Int32Array(s.count).fill(-1), move = new Map<number, [number, number, number]>(), bends = new Map<number, [number, number, number]>(), from = new Float64Array(arcs ? s.count : 0);
  /** Where a node of a strand that bends in one arc comes to: the strand sets out the way the wood goes that it is on now, and comes back to where it grew. */
  const bent = (i: number, m: readonly number[]): [number, number, number] => {
    const r = strand[i], p = s.parent[i], root = s.parent[r], on = hung[r], q = wood.parent[on], l = Math.hypot(s.x[r] - s.x[root], s.y[r] - s.y[root], s.z[r] - s.z[root]) || 1;
    from[i] = (r === i ? 0 : from[p]) + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    const at: [number, number, number] = [s.x[i] + m[0], s.y[i] + m[1], s.z[i] + m[2]];
    if (q < 0 || wood.stem[on]) return at;
    const long = Math.hypot(wood.x[on] - wood.x[q], wood.y[on] - wood.y[q], wood.z[on] - wood.z[q]) || 1, by = SETS_OUT * from[i] * Math.exp(-from[i] / COMES_ROUND);
    at[0] += by * ((wood.x[on] - wood.x[q]) / long - (s.x[r] - s.x[root]) / l);
    at[1] += by * ((wood.y[on] - wood.y[q]) / long - (s.y[r] - s.y[root]) / l);
    at[2] += by * ((wood.z[on] - wood.z[q]) / long - (s.z[r] - s.z[root]) / l);
    return at;
  };
  for (let i = 0; i < s.count; i++) if (strand[i] >= 0) {
    const r = strand[i], j = hung[r], p = s.parent[r];
    if (!move.has(r)) move.set(r, [wood.x[j] - s.x[p], wood.y[j] - s.y[p], wood.z[j] - s.z[p]]);
    const m = move.get(r)!, at = arcs ? bent(i, m) : [s.x[i] + m[0], s.y[i] + m[1], s.z[i] + m[2]];
    if (arcs) bends.set(i, [at[0] - s.x[i], at[1] - s.y[i], at[2] - s.z[i]]);
    placed[i] = wood.add(at[0], at[1], at[2], i === r ? j : placed[s.parent[i]], s.radius[i], i, false);
  }
  for (let k = 0; k < t.count; k++) if (on[k] < 0) {
    const i = t.nodeIndex[k], m = arcs ? bends.get(i)! : move.get(strand[i])!;
    on[k] = placed[i];
    shift.set(m, 3 * k);
  }
  const m = wood.x.length, line = wood.line();
  // What each length bears, and how far its farthest end is: both ask for thickness.
  const bears = new Float64Array(m), reach = new Float64Array(m), hanging = (i: number) => wood.old[i] >= 0 && strand[wood.old[i]] >= 0;
  on.forEach((j, k) => { bears[j]++; reach[j] = Math.max(reach[j], 0.6 * t.scale[k]); });
  carry(line, wood, bears, reach, hanging);
  const stem = (i: number) => wood.stem[i], dead = (i: number) => !bears[i] && wood.old[i] >= 0 && tree.nodeState?.[wood.old[i]] === 2;
  const radius = thickness(wood, line, bears, reach, tip, (i) => stem(i) || hanging(i));
  // (What hangs from an old tree is as thin as a hair at its end, and little thicker where it sets out.)
  if (hair) for (let i = 0; i < m; i++) if (hanging(i)) radius[i] = Math.min(radius[i], radius[i] + (HAIR + HAIR_GAINS * reach[i] - radius[i]) * hair);
  // From the stem out: no wood is thicker than what it leaves, and what goes on comes down to its own thickness over a short way,
  // so that no limb ends in a blunt stub with a twig on it.
  for (const p of line) {
    let main = -1, side = 0;
    for (const c of wood.kids[p]) {
      if (bears[c] || !stem(c)) radius[c] = Math.min(radius[c], (bears[c] ? 1 : 0.7) * radius[p]);
      if (!bears[c]) continue;
      if (main < 0 || radius[c] > radius[main]) main = c;
      side += radius[c] ** 2;
    }
    if (main < 0 || stem(main) || hanging(main) || !wood.kids[main].some((c) => bears[c] > 0)) continue;
    const left = Math.sqrt(Math.max(0, radius[p] ** 2 - side + radius[main] ** 2)) - radius[main];
    if (left > 0 && (!stem(p) || !native.scaffold)) radius[main] += left * Math.exp(-wood.long(main) / (CONE * wood.fine));
  }
  // What bears something stays, and the stems of a tree with a plan, and a dead stub where the wood it is on does.
  const stays = (i: number): boolean => bears[i] > 0 || wood.parent[i] < 0 || (stem(i) && !!native.scaffold);
  const stub = (i: number): boolean => stays(i) || ((dead(i) || wood.old[i] === -2) && stub(wood.parent[i]));
  const lives = new Uint8Array(m), live = (i: number) => lives[i] === 1;
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = wood.parent[i];
    if (stays(i) || (dead(i) && stub(i))) lives[i] = 1;
    if (p >= 0 && lives[i]) lives[p] = 1;
  }
  // Nodes that lie on the line of their neighbours go; a spray on one hangs from the piece it was on.
  const holds = (i: number) => stem(i) || wood.parent[i] < 0 || wood.kids[i].filter(live).length !== 1;
  const index = new Int32Array(m).fill(-1), part = new Float32Array(m).fill(1), used: number[] = [], parentOf: number[] = [];
  for (const i of line) {
    if (!live(i) || !holds(i)) continue;
    // The run up to it, thinned to the corners it needs.
    const run = [i];
    let p = wood.parent[i];
    while (p >= 0 && !holds(p)) { run.push(p); p = wood.parent[p]; }
    if (p >= 0) run.push(p);
    run.reverse();
    const pick = p >= 0 ? (!arcs ? thin(wood, run, radius) : hanging(i) ? thin(wood, run, radius, ARC_STRAY, ARC_PIECE, GAUGE) : thin(wood, run, radius, TWIGS_STRAY, PIECE, GAUGE)) : run;
    let q = p >= 0 ? index[p] : -1;
    for (const j of pick) if (j !== p) { index[j] = used.length; used.push(j); parentOf.push(q); q = index[j]; }
    for (let a = 0, c = 0; c < run.length; c++) {
      if (index[run[c]] >= 0) { if (run[c] !== i) a = c; continue; }
      let b = c + 1;
      while (index[run[b]] < 0) b++;
      const g = run[a], h = run[b], j = run[c], dx = wood.x[h] - wood.x[g], dy = wood.y[h] - wood.y[g], dz = wood.z[h] - wood.z[g];
      index[j] = -2 - index[h];
      part[j] = clamp(((wood.x[j] - wood.x[g]) * dx + (wood.y[j] - wood.y[g]) * dy + (wood.z[j] - wood.z[g]) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
    }
  }
  const count = used.length, all = (a: ArrayLike<number>): Float32Array => Float32Array.from(used, (i) => a[i]);
  const sk: Skeleton = {
    count,
    x: all(wood.x),
    y: all(wood.y),
    z: all(wood.z),
    radius: all(radius),
    parent: Int32Array.from(parentOf),
    order: new Uint8Array(count),
    limb: new Int32Array(count),
    along: new Float32Array(count),
  };
  // (The branch that goes on from a node: its thickest.)
  const first = new Int32Array(count).fill(-1);
  used.forEach((i, q) => {
    const p = sk.parent[q];
    if (p >= 0 && (first[p] < 0 || radius[i] > sk.radius[first[p]])) first[p] = q;
  });
  for (let q = 0; q < count; q++) {
    const p = sk.parent[q];
    if (p < 0) {
      sk.limb[q] = q;
      continue;
    }
    sk.order[q] = stem(used[q]) ? 0 : sk.order[p] > 0 && first[p] === q ? sk.order[p] : Math.min(9, sk.order[p] + 1);
    sk.limb[q] = sk.order[q] > 0 && sk.order[p] === 0 ? q : sk.limb[p];
    sk.along[q] = sk.along[p] + Math.hypot(sk.x[q] - sk.x[p], sk.y[q] - sk.y[p], sk.z[q] - sk.z[p]);
  }
  // (No blunt ends. What goes on from a limb's end is held to the limb's measure: it does not step down at once.)
  const limb = new Uint8Array(count);
  used.forEach((i, q) => {
    const p = sk.parent[q];
    limb[q] = wood.old[i] !== -1 || (p >= 0 && limb[p] && first[p] === q) ? 1 : 0;
  });
  slenderEnds(sk, (q) => limb[q] === 1);
  for (let q = 0; q < count; q++) if (sk.order[q] > 0) sk.radius[q] = Math.min(sk.radius[q], sk.radius[sk.parent[q]]);
  // (Nor does a trunk step in opposite a limb: what it loses there it loses over a way.)
  const beside = new Float32Array(count), eased = new Uint8Array(count);
  for (let q = 0; q < count; q++) {
    const p = sk.parent[q];
    if (p >= 0 && first[p] !== q && bears[used[q]]) beside[p] = Math.max(beside[p], sk.radius[q]);
  }
  for (let q = 0; q < count; q++) {
    const p = sk.parent[q], r = p < 0 ? 0 : sk.radius[p] - EASES * (sk.along[q] - sk.along[p]);
    if (r <= sk.radius[q] || first[p] !== q || sk.parent[p] < 0 || sk.radius[q] < GOES_ON * sk.radius[p]) continue;
    if (!eased[p] && (beside[p] < SIDE_LIMB * sk.radius[p] || beside[p] > sk.radius[q])) continue;
    sk.radius[q] = r;
    eased[q] = 1;
  }
  // (Where a limb turned at a dead leader, the wood that closed over it is a little thicker.)
  if (loss) {
    const swell = new Float32Array(count).fill(1);
    for (let q = 0; q < count; q++) {
      const p = sk.parent[q], g = p < 0 ? -1 : sk.parent[p];
      if (g < 0 || first[p] !== q || sk.order[p] === 0 || !limb[p]) continue;
      const turn = between(sk.x[p] - sk.x[g], sk.y[p] - sk.y[g], sk.z[p] - sk.z[g], sk.x[q] - sk.x[p], sk.y[q] - sk.y[p], sk.z[q] - sk.z[p]);
      swell[p] = 1 + loss * SWELLS * clamp((turn - 12) / 78, 0, 1);
    }
    // (Not over the wood it leaves, nor over the limb's own below it: a limb is nowhere thicker than what it grows from.)
    for (let q = 0; q < count; q++) if (swell[q] > 1) sk.radius[q] = Math.min(sk.radius[q] * swell[q], sk.radius[sk.parent[q]]);
  }
  // The leaves of a spray stay where they were; its foot is on the wood.
  const twigs = {
    ...copied(t, ["x", "y", "z", "dx", "dy", "dz", "upx", "upy", "upz"]),
    nodeIndex: on.map((j) => (index[j] < 0 ? -2 - index[j] : index[j])),
    boneT: Float32Array.from(on, (j) => part[j]),
  };
  for (let k = 0; k < t.count; k++) {
    const e = 0.45 * t.scale[k], j = twigs.nodeIndex[k], g = Math.max(0, sk.parent[j]), u = twigs.boneT[k];
    const fx = sk.x[g] + u * (sk.x[j] - sk.x[g]), fy = sk.y[g] + u * (sk.y[j] - sk.y[g]), fz = sk.z[g] + u * (sk.z[j] - sk.z[g]);
    const x = t.x[k] + shift[3 * k] + e * t.dx[k] - fx, y = t.y[k] + shift[3 * k + 1] + e * t.dy[k] - fy, z = t.z[k] + shift[3 * k + 2] + e * t.dz[k] - fz;
    const l = Math.hypot(x, y, z) || 1;
    [twigs.x[k], twigs.y[k], twigs.z[k]] = [fx, fy, fz];
    [twigs.dx[k], twigs.dy[k], twigs.dz[k]] = [x / l, y / l, z / l];
    [twigs.upx[k], twigs.upy[k], twigs.upz[k]] = across(t.upx[k], t.upy[k], t.upz[k], x / l, y / l, z / l);
  }
  // What the old wood knew, from the node of it nearest to each.
  const near = new Near(0.6);
  for (let i = 0; i < s.count; i++) near.put(i, s.x[i], s.y[i], s.z[i]);
  const was = Int32Array.from(used, (i) => (wood.old[i] >= 0 ? wood.old[i] : closest(near, s, wood.x[i], wood.y[i], wood.z[i])));
  const sun = new Float32Array(4 * count);
  was.forEach((j, q) => sun.set(native.nodeSunVis4.subarray(4 * j, 4 * j + 4), 4 * q));
  // A leaf mass goes with the wood that bears its own sprays now, by its end nearer to it, and one with none of that in it goes
  // with the nearest. It keeps to its wood: one that has none in it at all moves up to it.
  const goes = new Int32Array(s.count).fill(-1), now = new Near(0.6);
  for (let k = 0; k < t.count; k++) if (goes[t.nodeIndex[k]] < 0) goes[t.nodeIndex[k]] = twigs.nodeIndex[k];
  for (let q = 0; q < count; q++) now.put(q, sk.x[q], sk.y[q], sk.z[q]);
  const clumps = copied(tree.clumps, ["x", "y", "z", "node"]);
  for (let i = 0; i < clumps.count; i++) {
    const { x, y, z, node } = clumps, off = (q: number): number => (q < 0 ? Infinity : Math.hypot(sk.x[q] - x[i], sk.y[q] - y[i], sk.z[q] - z[i]));
    const end = goes[node[i]], from = end < 0 ? -1 : sk.parent[end];
    let q = off(from) < off(end) ? from : end;
    if (off(q) > clumps.radius[i]) q = closest(now, sk, x[i], y[i], z[i]);
    const d = off(q), t = d > clumps.radius[i] ? 1 - (0.9 * clumps.radius[i]) / d : 0;
    [x[i], y[i], z[i], node[i]] = [x[i] + t * (sk.x[q] - x[i]), y[i] + t * (sk.y[q] - y[i]), z[i] + t * (sk.z[q] - z[i]), q];
  }
  return {
    ...tree,
    skeleton: sk,
    clumps,
    ...(tree.grafts ? { grafts: withSprays(tree.grafts, t, twigs) } : {}),
    ...(tree.nodeState ? { nodeState: Uint8Array.from(was, (j, q) => (bears[used[q]] ? 1 : stem(used[q]) ? tree.nodeState![j] : 2)) } : {}),
    cambium: { ...native, twigs, nodeSunVis4: sun, planned: Uint8Array.from(used, (i) => (wood.old[i] !== -1 ? 1 : 0)) },
  };
}

type Twigs = CambiumNativeData["twigs"];

/** A record with some of its arrays copied, to be changed. */
function copied<T, K extends keyof T>(a: T, keys: readonly K[]): T {
  const out = { ...a };
  for (const k of keys) out[k] = (a[k] as Float32Array).slice() as T[K];
  return out;
}

/** The shoots drawn close to, each moved and turned as its spray was: the one it stands on and points with. */
function withSprays(a: TreeGrafts, was: Twigs, now: Twigs): TreeGrafts {
  const near = new Near(0.6), out = copied(a, ["node", "x", "y", "z", "dx", "dy", "dz", "ux", "uy", "uz"]);
  for (let k = 0; k < was.count; k++) near.put(k, was.x[k], was.y[k], was.z[k]);
  for (let i = 0; i < a.count; i++) {
    const k = closest(near, was, a.x[i], a.y[i], a.z[i], (j) => 0.05 * (1 - a.dx[i] * was.dx[j] - a.dy[i] * was.dy[j] - a.dz[i] * was.dz[j]));
    out.node[i] = now.nodeIndex[k];
    out.x[i] += now.x[k] - was.x[k]; out.y[i] += now.y[k] - was.y[k]; out.z[i] += now.z[k] - was.z[k];
    const x = a.dx[i] + now.dx[k] - was.dx[k], y = a.dy[i] + now.dy[k] - was.dy[k], z = a.dz[i] + now.dz[k] - was.dz[k], l = Math.hypot(x, y, z) || 1;
    [out.dx[i], out.dy[i], out.dz[i]] = [x / l, y / l, z / l];
    [out.ux[i], out.uy[i], out.uz[i]] = across(a.ux[i], a.uy[i], a.uz[i], x / l, y / l, z / l);
  }
  return out;
}

/** What is left of a direction square to another (a unit one). */
function across(ux: number, uy: number, uz: number, x: number, y: number, z: number): [number, number, number] {
  const a = ux * x + uy * y + uz * z, l = Math.hypot(ux - a * x, uy - a * y, uz - a * z) || 1;
  return [(ux - a * x) / l, (uy - a * y) / l, (uz - a * z) / l];
}

/**
 * Of a run of nodes, those it takes to stay near the whole of it, its thickness with it (Ramer, Douglas and Peucker), in
 * pieces that still bend in the wind.
 */
function thin(wood: Wood, run: readonly number[], radius: Float64Array, stray = STRAY, piece = PIECE, gauge = 1): number[] {
  const { x, y, z } = wood, out = [run[0]];
  const walk = (a: number, b: number): void => {
    let worst = 1, at = -1;
    const i = run[a], j = run[b], dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i], l2 = dx * dx + dy * dy + dz * dz || 1e-12;
    const long = l2 > (piece * wood.fine) ** 2, r = a ? radius[i] : Math.min(radius[i], radius[run[1]]);
    for (let c = a + 1; c < b; c++) {
      const k = run[c], u = clamp(((x[k] - x[i]) * dx + (y[k] - y[i]) * dy + (z[k] - z[i]) * dz) / l2, 0, 1);
      const off = Math.hypot(x[k] - x[i] - u * dx, y[k] - y[i] - u * dy, z[k] - z[i] - u * dz), thicker = Math.abs(radius[k] - r - u * (radius[j] - r));
      const d = off / Math.max(stray * wood.fine, 0.4 * radius[k]) + thicker / Math.max(0.001 * gauge, 0.2 * radius[k]) + (long ? 2 - 2 * Math.abs(2 * u - 1) : 0);
      if (d > worst) [worst, at] = [d, c];
    }
    if (at < 0) out.push(run[b]);
    else {
      walk(a, at);
      walk(at, b);
    }
  };
  if (run.length > 1) walk(0, run.length - 1);
  return out;
}

/** The nearest of the places a grid holds; `off` counts as distance too (m). */
export function closest(near: Near, s: Places, x: number, y: number, z: number, off: (id: number) => number = () => 0): number {
  let node = 0, least = Infinity;
  const look = (id: number): void => {
    const v = Math.hypot(s.x[id] - x, s.y[id] - y, s.z[id] - z) + off(id);
    if (v < least) [least, node] = [v, id];
  };
  for (let r = 0; r < 40 && (r - 1) * near.side < least; r++) near.ring(x, y, z, r, look);
  return node;
}
