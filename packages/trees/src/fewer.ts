// Fewer shapes for a set of trees, where its plan (variants.ts) asks for more than a host wants to load.
//
// Every shape is a tree to download, to build and to draw by itself, and a plan makes one for each size, way of
// standing and slope there is, however few trees have it: of the shapes of one large planting on hills, a third stood for
// three trees or fewer. So the shapes that are missed least are given up, one at a time, until there are as few as asked for:
//
//   each tree goes to whichever shape left is nearest to it, whatever way of standing or slope that one was grown for;
//   what that costs is how much further it has to be stretched, how much less its shape is grown for the light and the
//   hill it has, and how many more of its kind round it look the same;
//   a tall tree counts for more than a low one, and one inside a wood for little, as it is hardly seen.
//
// Then each tree in turn takes the shape and seed that suit it best beside those already standing round it, so that no
// two of the same stand side by side where another would do nearly as well.
//
// A shape that stays has the size and the stand the plan gave it. One grown from several seeds may keep fewer of them:
// where its species' trees differ in form (one stem or several), those are other seeds, spread over the forms again.
// A tree on level ground never gets a shape grown for a hill, which leans. One on a hill may get a level one: it stands
// plumb there, and what is lost is that its crown keeps clear of the hill. For a narrow tree that is next to nothing, so
// firs give up theirs first, and wide crowns keep them.

import { type Stand, slopeClassOf, slopeOf } from "./stand.ts";
import { type TreeSize } from "./tree.ts";

/** A shape of the plan: a size, a stand, and how many trees are grown for it. */
export interface PlannedShape {
  /** Which shapes may stand in for each other: those of one number (a species'). */
  kind: number;
  size: TreeSize;
  /** What decides how far a tree is stretched to it, each in units of as far as a tree may be (variants.ts). */
  fit: readonly number[];
  stand: Stand;
  seeds: number;
  /** Trees of the plan's other shapes may not take it, nor its own another: a palm's, by its height. */
  alone?: boolean;
}

/** A tree of the plan. */
export interface PlannedTree {
  /** Its shape in the plan. */
  shape: number;
  size: TreeSize;
  fit: readonly number[];
  stand: Stand;
  /** Whether it stands inside a wood. */
  inside: boolean;
  /** Where it stands, and a number of its own (0 to 1) that says which seed it takes where any would do. */
  x: number;
  z: number;
  own: number;
}

/** How much a tree inside a wood counts beside one that is seen. [judgement] */
const INSIDE = 0.35;
/** How far apart two stands are (enclosure and lopsidedness together) that count as much as a stretch as far as a tree may be. [judgement] */
const STAND_STEP = 0.5;
/** On a hill other than the one a shape was grown for, how far off the hill the rim of its crown is, as a share of the tree's height, that counts as much. [judgement] */
const HILL_STEP = 0.08;
/** A stretch counts by its square, and one past what a tree may be stretched by more: this share of its fourth power. */
const FAR_STRETCH = 0.25;
/** A tree of the same shape and seed within this distance (m) counts as a stretch as far as a tree may be, less the further off it is. [judgement] */
const TWINS = 30;
/** Costs are told apart to this many parts of one, so that every machine gives up the same shapes. */
const PARTS = 1e6;
const CLASSES = 3;

const steepness = (stand: Stand): number => (slopeClassOf(stand) ? Math.hypot(...slopeOf(stand)!) : 0);

/** How badly a tree is served by a shape; no number where it cannot have it. */
function misfit(tree: PlannedTree, steep: number, shape: PlannedShape, grown: number): number {
  if (grown > 0 && !(steep > 0)) return Infinity;
  let sum = ((tree.stand.enclosure - shape.stand.enclosure) ** 2 + (tree.stand.lopsided - shape.stand.lopsided) ** 2) / STAND_STEP ** 2;
  for (let q = 0; q < 3; q++) {
    const off = (tree.fit[q] - shape.fit[q]) ** 2;
    sum += off + FAR_STRETCH * off * off;
  }
  sum += (((steep - grown) * tree.size.crownRadius) / (HILL_STEP * tree.size.height)) ** 2;
  return Math.round(sum * PARTS) / PARTS;
}

/** The shapes of one kind and the trees that wear them, while shapes are given up. */
class Kind {
  readonly shapes: number[];
  readonly trees: number[];
  readonly seeds: number[];
  /** By place in `trees`: the shape it wears and the one it would take next (places in `shapes`; -1 none). */
  private readonly best: Int32Array;
  private readonly then: Int32Array;
  private readonly cost: Float64Array;
  private readonly weight: Float64Array;
  private readonly steep: Uint8Array;
  /** The weight of all the trees of each class of slope, and of those of each class that wear each shape. */
  private readonly all = new Float64Array(CLASSES);
  private readonly worn: Float64Array;
  /** The shape that is missed least, and by how much. */
  least = -1;
  loss = Infinity;

  constructor(shapes: readonly PlannedShape[], own: number[], trees: readonly PlannedTree[], members: number[]) {
    this.shapes = own;
    this.trees = members;
    this.seeds = own.map((s) => shapes[s].seeds);
    const S = own.length, N = members.length, grown = own.map((s) => steepness(shapes[s].stand));
    this.cost = new Float64Array(N * S);
    this.weight = new Float64Array(N);
    this.steep = new Uint8Array(N);
    this.best = new Int32Array(N);
    this.then = new Int32Array(N);
    this.worn = new Float64Array(S * CLASSES);
    const alone = own.some((s) => shapes[s].alone);
    members.forEach((i, t) => {
      const tree = trees[i], steep = steepness(tree.stand);
      this.steep[t] = slopeClassOf(tree.stand);
      this.weight[t] = Math.sqrt(tree.size.height) * (tree.inside ? INSIDE : 1);
      this.all[this.steep[t]] += this.weight[t];
      for (let s = 0; s < S; s++) this.cost[t * S + s] = alone ? (own[s] === tree.shape ? 0 : Infinity) : misfit(tree, steep, shapes[own[s]], grown[s]);
      this.choose(t);
    });
    this.count();
    this.weigh();
  }

  /** The nearest shape of those left to a tree, and the next. */
  private choose(t: number): void {
    const S = this.shapes.length;
    let best = -1, then = -1, least = Infinity, next = Infinity;
    for (let s = 0; s < S; s++) {
      const c = this.cost[t * S + s];
      if (this.seeds[s] === 0 || c >= next) continue;
      if (c < least) [then, next, best, least] = [best, least, s, c];
      else [then, next] = [s, c];
    }
    this.best[t] = best;
    this.then[t] = then;
  }

  private count(): void {
    this.worn.fill(0);
    for (let t = 0; t < this.trees.length; t++) this.worn[this.best[t] * CLASSES + this.steep[t]] += this.weight[t];
  }

  /** What it costs that trees look alike: for each of them, how much of its kind on such ground wears its shape and seed. */
  private alike(s: number, seeds: number, more?: Float64Array, at = 0): number {
    let sum = 0;
    for (let c = 0; c < CLASSES; c++) {
      const w = this.worn[s * CLASSES + c] + (more ? more[at + c] : 0);
      if (w > 0) sum += (w * w) / (seeds * this.all[c]);
    }
    return sum;
  }

  /** Find the shape, or the seed of one, that is missed least. */
  private weigh(): void {
    const S = this.shapes.length, moved = new Float64Array(S * S * CLASSES), lost = new Float64Array(S), to = new Uint8Array(S * S);
    for (let t = 0; t < this.trees.length; t++) {
      const from = this.best[t], next = this.then[t];
      if (next < 0) {
        lost[from] = Infinity;
        continue;
      }
      lost[from] += this.weight[t] * (this.cost[t * S + next] - this.cost[t * S + from]);
      moved[(from * S + next) * CLASSES + this.steep[t]] += this.weight[t];
      to[from * S + next] = 1;
    }
    this.least = -1;
    this.loss = Infinity;
    for (let s = 0; s < S; s++) {
      const seeds = this.seeds[s];
      if (seeds === 0) continue;
      let loss: number;
      if (seeds > 1) loss = this.alike(s, seeds - 1) - this.alike(s, seeds);
      else {
        loss = lost[s] - this.alike(s, 1);
        for (let n = 0; n < S; n++) if (to[s * S + n]) loss += this.alike(n, this.seeds[n], moved, (s * S + n) * CLASSES) - this.alike(n, this.seeds[n]);
      }
      loss = Math.round(loss * PARTS) / PARTS;
      if (loss < this.loss) [this.loss, this.least] = [loss, s];
    }
  }

  /** Give up the one that is missed least. */
  drop(): void {
    const gone = this.least;
    if (--this.seeds[gone] === 0) {
      for (let t = 0; t < this.trees.length; t++) if (this.best[t] === gone || this.then[t] === gone) this.choose(t);
      this.count();
    }
    this.weigh();
  }

  /** Each tree's shape and seed of those left, as places in `shapes` and from 0, one after another beside those that stand already. */
  settle(trees: readonly PlannedTree[]): [shape: number, seed: number][] {
    const S = this.shapes.length, most = Math.max(...this.seeds), twins = new Float64Array(S * most), cells = new Map<string, number[]>();
    const worn = new Int32Array(this.trees.length);
    this.trees.forEach((i, t) => {
      const { x, z, own } = trees[i], cx = Math.floor(x / TWINS), cz = Math.floor(z / TWINS);
      twins.fill(0);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const u of cells.get(`${cx + a}|${cz + b}`) ?? []) {
            const o = trees[this.trees[u]], far = Math.sqrt((o.x - x) ** 2 + (o.z - z) ** 2);
            if (far < TWINS) twins[worn[u]] += 1 - far / TWINS;
          }
      let best = -1, least = Infinity;
      for (let s = 0; s < S; s++)
        for (let k = 0, n = this.seeds[s]; k < n; k++) {
          const at = s * most + ((k + Math.floor(own * n)) % n), c = Math.round((this.cost[t * S + s] + twins[at]) * PARTS) / PARTS;
          if (c < least) [least, best] = [c, at];
        }
      worn[t] = best;
      const cell = cells.get(`${cx}|${cz}`);
      if (cell) cell.push(t);
      else cells.set(`${cx}|${cz}`, [t]);
    });
    return Array.from(worn, (at) => [Math.floor(at / most), at % most]);
  }
}

/**
 * Which of a plan's shapes are kept so that no more than `most` trees are grown: from how many seeds each (0: given up),
 * and each tree's shape and which of its seeds. The same every time and on every machine. More than `most` are left only where no more can go: a
 * kind keeps at least one shape for its trees on level ground.
 */
export function fewerShapes(shapes: readonly PlannedShape[], trees: readonly PlannedTree[], most: number): { seeds: number[]; shape: Int32Array; seed: Int32Array } {
  const own = new Map<number, [shapes: number[], trees: number[]]>();
  shapes.forEach(({ kind }, s) => (own.get(kind) ?? own.set(kind, [[], []]).get(kind)!)[0].push(s));
  trees.forEach(({ shape }, i) => own.get(shapes[shape].kind)![1].push(i));
  const kinds = [...own.values()].map(([s, t]) => new Kind(shapes, s, trees, t));
  for (let left = shapes.reduce((sum, { seeds }) => sum + seeds, 0); left > most; left--) {
    let least = kinds[0];
    for (const k of kinds) if (k.loss < least.loss) least = k;
    if (!(least.loss < Infinity)) break;
    least.drop();
  }
  const seeds = new Array<number>(shapes.length).fill(0), shape = new Int32Array(trees.length), seed = new Int32Array(trees.length);
  for (const k of kinds) {
    k.shapes.forEach((s, j) => (seeds[s] = k.seeds[j]));
    k.settle(trees).forEach(([s, n], t) => ([shape[k.trees[t]], seed[k.trees[t]]] = [k.shapes[s], n]));
  }
  return { seeds, shape, seed };
}
