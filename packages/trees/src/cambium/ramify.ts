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

/** Single-owner reusable 80x80x80 dense grid + 20x20x20 coarse summary scratch for `Wood.near` (reentrant-safe via `inUse` guard). */
const DENSE_N = 80;
const DENSE_N2 = DENSE_N * DENSE_N;
const DENSE_VOL = DENSE_N * DENSE_N * DENSE_N; // 512,000 cells: [-40..39] x [-8..71] x [-40..39] (36m wide x 32.4m tall at 0.45m)
const DENSE_OX = 40;
const DENSE_OY = 8;
const DENSE_OZ = 40;
const COARSE_N = DENSE_N >> 2; // 20
const COARSE_N2 = COARSE_N * COARSE_N; // 400
const COARSE_VOL = COARSE_N * COARSE_N * COARSE_N; // 8,000 cells

let sharedNearHead: Int32Array | null = null;
let sharedCoarseUsed: Int32Array | null = null;
let sharedCoarseMaxId: Int32Array | null = null;
let sharedCoarseMaskLo: Uint32Array | null = null;
let sharedCoarseMaskHi: Uint32Array | null = null;
let sharedColUsed: Int32Array | null = null;
let sharedColMask: Uint32Array | null = null;
let sharedColMaxId: Int32Array | null = null;
let sharedNearEpoch = 0;
let sharedNearInUse = false;

/** Places in cubes, to find what is near one. Uses an 80^3 dense grid (`[-40..39] x [-8..71] x [-40..39]`,
 * prepend-ordered so the newest `id` is always at `denseHead[slot]`) plus a 20^3 L1-resident coarse occupancy/max-id/64-bit-mask
 * summary and 20^2 column bitmask when requested, with exact collision-free Int32 open-addressed hash fallback. */
export class Near {
  readonly side: number;
  private tableSize = 0;
  tableMask = 0;
  private cellCount = 0;
  cellUsed: Uint8Array = new Uint8Array(0);
  cellA: Int32Array = new Int32Array(0);
  cellB: Int32Array = new Int32Array(0);
  cellC: Int32Array = new Int32Array(0);
  cellHead: Int32Array = new Int32Array(0);
  private cellTail: Int32Array = new Int32Array(0);
  entryId = new Int32Array(2048);
  entryNext = new Int32Array(2048);
  private entryCount = 0;

  denseHead: Int32Array | null = null;
  coarseUsed: Int32Array | null = null;
  coarseMaxId: Int32Array | null = null;
  coarseMaskLo: Uint32Array | null = null;
  coarseMaskHi: Uint32Array | null = null;
  colUsed: Int32Array | null = null;
  colMask: Uint32Array | null = null;
  colMaxId: Int32Array | null = null;
  denseEpoch = 0;
  private ownsSharedDense = false;
  allInDense = false;
  minA = 0x7fffffff; maxA = -0x7fffffff;
  minB = 0x7fffffff; maxB = -0x7fffffff;
  minC = 0x7fffffff; maxC = -0x7fffffff;

  constructor(side: number, initialTable = 2048, useDense = false) {
    this.side = side;
    if (useDense) {
      if (!sharedNearInUse) {
        sharedNearInUse = true;
        this.ownsSharedDense = true;
        if (!sharedNearHead) {
          sharedNearHead = new Int32Array(DENSE_VOL);
          sharedCoarseUsed = new Int32Array(COARSE_VOL);
          sharedCoarseMaxId = new Int32Array(COARSE_VOL);
          sharedCoarseMaskLo = new Uint32Array(COARSE_VOL);
          sharedCoarseMaskHi = new Uint32Array(COARSE_VOL);
          sharedColUsed = new Int32Array(COARSE_N2);
          sharedColMask = new Uint32Array(COARSE_N2);
          sharedColMaxId = new Int32Array(COARSE_N2);
          sharedNearEpoch = 1;
        } else if (++sharedNearEpoch >= 0x7ffffff0) {
          sharedCoarseUsed!.fill(0);
          sharedColUsed!.fill(0);
          sharedNearEpoch = 1;
        }
        this.denseHead = sharedNearHead;
        this.coarseUsed = sharedCoarseUsed;
        this.coarseMaxId = sharedCoarseMaxId;
        this.coarseMaskLo = sharedCoarseMaskLo;
        this.coarseMaskHi = sharedCoarseMaskHi;
        this.colUsed = sharedColUsed;
        this.colMask = sharedColMask;
        this.colMaxId = sharedColMaxId;
        this.denseEpoch = sharedNearEpoch;
      } else {
        this.denseHead = new Int32Array(DENSE_VOL);
        this.coarseUsed = new Int32Array(COARSE_VOL);
        this.coarseMaxId = new Int32Array(COARSE_VOL);
        this.coarseMaskLo = new Uint32Array(COARSE_VOL);
        this.coarseMaskHi = new Uint32Array(COARSE_VOL);
        this.colUsed = new Int32Array(COARSE_N2);
        this.colMask = new Uint32Array(COARSE_N2);
        this.colMaxId = new Int32Array(COARSE_N2);
        this.denseEpoch = 1;
      }
      this.allInDense = true;
    } else {
      let sz = 64;
      while (sz < initialTable) sz <<= 1;
      this.initTable(sz);
    }
  }

  private initTable(sz: number): void {
    this.tableSize = sz;
    this.tableMask = sz - 1;
    this.cellUsed = new Uint8Array(sz);
    this.cellA = new Int32Array(sz);
    this.cellB = new Int32Array(sz);
    this.cellC = new Int32Array(sz);
    this.cellHead = new Int32Array(sz);
    this.cellTail = new Int32Array(sz);
  }

  releaseDense(): void {
    if (this.ownsSharedDense) {
      this.ownsSharedDense = false;
      sharedNearInUse = false;
    }
    this.denseHead = null;
    this.coarseUsed = null;
    this.coarseMaxId = null;
    this.coarseMaskLo = null;
    this.coarseMaskHi = null;
    this.colUsed = null;
    this.colMask = null;
    this.colMaxId = null;
  }

  private rehash(): void {
    const oldSize = this.tableSize;
    const oldUsed = this.cellUsed;
    const oldA = this.cellA, oldB = this.cellB, oldC = this.cellC;
    const oldHead = this.cellHead;
    const oldTail = this.cellTail;
    const newSize = oldSize << 1;
    const mask = newSize - 1;
    const newUsed = new Uint8Array(newSize);
    const newA = new Int32Array(newSize), newB = new Int32Array(newSize), newC = new Int32Array(newSize);
    const newHead = new Int32Array(newSize);
    const newTail = new Int32Array(newSize);
    for (let i = 0; i < oldSize; i++) {
      if (!oldUsed[i]) continue;
      const a = oldA[i], b = oldB[i], c = oldC[i];
      let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
      while (newUsed[slot]) slot = (slot + 1) & mask;
      newUsed[slot] = 1;
      newA[slot] = a; newB[slot] = b; newC[slot] = c;
      newHead[slot] = oldHead[i];
      newTail[slot] = oldTail[i];
    }
    this.tableSize = newSize;
    this.tableMask = mask;
    this.cellUsed = newUsed;
    this.cellA = newA; this.cellB = newB; this.cellC = newC;
    this.cellHead = newHead;
    this.cellTail = newTail;
  }

  put(id: number, x: number, y: number, z: number): void {
    const s = this.side;
    const a = Math.floor(x / s);
    const b = Math.floor(y / s);
    const c = Math.floor(z / s);
    if (!(a === a && b === b && c === c)) return;
    if (a < this.minA) this.minA = a; if (a > this.maxA) this.maxA = a;
    if (b < this.minB) this.minB = b; if (b > this.maxB) this.maxB = b;
    if (c < this.minC) this.minC = c; if (c > this.maxC) this.maxC = c;
    const e = this.entryCount++;
    if (e >= this.entryId.length) {
      const nextCap = this.entryId.length << 1;
      const nId = new Int32Array(nextCap);
      const nNext = new Int32Array(nextCap);
      nId.set(this.entryId);
      nNext.set(this.entryNext);
      this.entryId = nId;
      this.entryNext = nNext;
    }
    this.entryId[e] = id;
    const dHead = this.denseHead;
    if (dHead !== null && a >= -DENSE_OX && a < DENSE_N - DENSE_OX && b >= -DENSE_OY && b < DENSE_N - DENSE_OY && c >= -DENSE_OZ && c < DENSE_N - DENSE_OZ) {
      const da = a + DENSE_OX, db = b + DENSE_OY, dc = c + DENSE_OZ;
      const ca = da >> 2, cb = db >> 2, cc = dc >> 2;
      const cab = ca + COARSE_N * cb;
      const cSlot = cab + COARSE_N2 * cc;
      const subIdx = (da & 3) | ((db & 3) << 2) | ((dc & 3) << 4);
      const slot = da + DENSE_N * db + DENSE_N2 * dc;
      const ep = this.denseEpoch;
      const cUsed = this.coarseUsed!;
      const cMaxId = this.coarseMaxId!;
      const cMaskLo = this.coarseMaskLo!;
      const cMaskHi = this.coarseMaskHi!;
      const colUsed = this.colUsed!;
      const colMask = this.colMask!;
      const colMaxId = this.colMaxId!;
      if (colUsed[cab] !== ep) {
        colUsed[cab] = ep;
        colMask[cab] = 1 << cc;
        colMaxId[cab] = id;
      } else {
        colMask[cab] |= 1 << cc;
        if (id > colMaxId[cab]) colMaxId[cab] = id;
      }
      let wasOcc = false;
      if (cUsed[cSlot] !== ep) {
        cUsed[cSlot] = ep;
        cMaxId[cSlot] = id;
        if (subIdx < 32) {
          cMaskLo[cSlot] = 1 << subIdx;
          cMaskHi[cSlot] = 0;
        } else {
          cMaskLo[cSlot] = 0;
          cMaskHi[cSlot] = 1 << (subIdx - 32);
        }
      } else {
        if (id > cMaxId[cSlot]) cMaxId[cSlot] = id;
        if (subIdx < 32) {
          const bit = 1 << subIdx;
          wasOcc = (cMaskLo[cSlot] & bit) !== 0;
          if (!wasOcc) cMaskLo[cSlot] |= bit;
        } else {
          const bit = 1 << (subIdx - 32);
          wasOcc = (cMaskHi[cSlot] & bit) !== 0;
          if (!wasOcc) cMaskHi[cSlot] |= bit;
        }
      }
      // Prepend to head: since `id` is inserted monotonically, `denseHead[slot]` always holds the newest `id`,
      // allowing `gap(..., since)` to break immediately on the first entry with `j < since`.
      this.entryNext[e] = wasOcc ? dHead[slot] : -1;
      dHead[slot] = e;
      return;
    }
    this.entryNext[e] = -1;
    this.allInDense = false;
    if (this.tableSize === 0) this.initTable(2048);
    if ((this.cellCount + 1) * 2 >= this.tableSize) this.rehash();
    const mask = this.tableMask;
    const used = this.cellUsed;
    const cA = this.cellA, cB = this.cellB, cC = this.cellC;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    while (used[slot] && (cA[slot] !== a || cB[slot] !== b || cC[slot] !== c)) slot = (slot + 1) & mask;
    if (!used[slot]) {
      used[slot] = 1;
      cA[slot] = a; cB[slot] = b; cC[slot] = c;
      this.cellHead[slot] = e;
      this.cellTail[slot] = e;
      this.cellCount++;
    } else {
      this.entryNext[this.cellTail[slot]] = e;
      this.cellTail[slot] = e;
    }
  }

  /** Head entry index for cube `(a, b, c)`, or `-1` if empty. */
  headOf(a: number, b: number, c: number): number {
    const dHead = this.denseHead;
    if (dHead !== null && a >= -DENSE_OX && a < DENSE_N - DENSE_OX && b >= -DENSE_OY && b < DENSE_N - DENSE_OY && c >= -DENSE_OZ && c < DENSE_N - DENSE_OZ) {
      const da = a + DENSE_OX, db = b + DENSE_OY, dc = c + DENSE_OZ;
      const cSlot = (da >> 2) + COARSE_N * (db >> 2) + COARSE_N2 * (dc >> 2);
      if (this.coarseUsed![cSlot] !== this.denseEpoch) return -1;
      const subIdx = (da & 3) | ((db & 3) << 2) | ((dc & 3) << 4);
      const occ = subIdx < 32 ? (this.coarseMaskLo![cSlot] & (1 << subIdx)) !== 0 : (this.coarseMaskHi![cSlot] & (1 << (subIdx - 32))) !== 0;
      return occ ? dHead[da + DENSE_N * db + DENSE_N2 * dc] : -1;
    }
    if (this.tableSize === 0) return -1;
    const mask = this.tableMask;
    const used = this.cellUsed;
    const cA = this.cellA, cB = this.cellB, cC = this.cellC;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    while (used[slot]) {
      if (cA[slot] === a && cB[slot] === b && cC[slot] === c) return this.cellHead[slot];
      slot = (slot + 1) & mask;
    }
    return -1;
  }
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function growF64(a: Float64Array, next: number) {
  const b = new Float64Array(next);
  b.set(a);
  return b;
}

function growI32(a: Int32Array, next: number) {
  const b = new Int32Array(next);
  b.set(a);
  return b;
}

function growU8(a: Uint8Array, next: number) {
  const b = new Uint8Array(next);
  b.set(a);
  return b;
}

/** The wood of a tree while it is laid. A node's own length is the one to its parent. */
class Wood {
  private cap = 1024;
  count = 0;
  x = new Float64Array(1024);
  y = new Float64Array(1024);
  z = new Float64Array(1024);
  parent = new Int32Array(1024);
  radius = new Float64Array(1024);
  /** The node of the tree as it grew that this one is; -2 for one between two of those, -1 for wood laid here. */
  old = new Int32Array(1024);
  readonly kids: number[][] = [];
  /** Which way its own length runs. */
  wx = new Float64Array(1024);
  wy = new Float64Array(1024);
  wz = new Float64Array(1024);
  /** Where a branch may leave: every node but those of a stem below its lowest limb. */
  readonly near = new Near(0.45, 2048, true);
  open = new Uint8Array(1024);
  gone = new Uint8Array(1024);
  stem = new Uint8Array(1024);
  /** How many branches leave the wood close to a node, those farther off counting less. */
  crowd = new Float64Array(1024);
  /** The limb's node the wood at a node sprang from, and how far it has come since (m). */
  base = new Int32Array(1024);
  way = new Float64Array(1024);
  /** How far the wood has come to a node from the middle of the tree, seen from above (m); of a stem's, how far that is from there. */
  out = new Float64Array(1024);
  /** The highest place on the way of its wood since the stem; of a stem's, its own. */
  crest = new Float64Array(1024);
  /** The way its wood has come over its last metres (`SWING`), of a limb or a branch. */
  hx = new Float64Array(1024);
  hy = new Float64Array(1024);
  hz = new Float64Array(1024);
  /** Maximum radius of any open node added so far (for exact shell termination in `gap`). */
  private maxOpenR = 0;
  /** Cached segment length from parent while wood coordinates are immutable (before `settle`). */
  segLen = new Float64Array(1024);
  /** Precomputed horizontal offset from the leaning trunk axis (`x - overX * y`, `z - overZ * y`, `hypot`) before `settle`. */
  nodeAx = new Float64Array(1024);
  nodeAz = new Float64Array(1024);
  nodeOff = new Float64Array(1024);
  /** Per-`from()` cache for `Math.hypot(tx - x[bb], ty - y[bb], tz - z[bb])` keyed by `baseStamp[bb] === fromStamp`. */
  private baseDist = new Float64Array(1024);
  private baseStamp = new Int32Array(1024);
  private fromStamp = 0;
  /** 16-node block AABBs for open nodes: stride 8 `[minX, maxX, minY, maxY, minZ, maxZ, maxR, openCount]`. */
  private blkAabb = new Float64Array((1024 >> 4) * 8);
  /** Reusable traversal stack for `line()`. */
  private stack = new Int32Array(1024);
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

  private ensure(): void {
    const next = this.cap << 1;
    this.cap = next;
    this.x = growF64(this.x, next);
    this.y = growF64(this.y, next);
    this.z = growF64(this.z, next);
    this.parent = growI32(this.parent, next);
    this.radius = growF64(this.radius, next);
    this.old = growI32(this.old, next);
    this.wx = growF64(this.wx, next);
    this.wy = growF64(this.wy, next);
    this.wz = growF64(this.wz, next);
    this.open = growU8(this.open, next);
    this.gone = growU8(this.gone, next);
    this.stem = growU8(this.stem, next);
    this.crowd = growF64(this.crowd, next);
    this.base = growI32(this.base, next);
    this.way = growF64(this.way, next);
    this.out = growF64(this.out, next);
    this.crest = growF64(this.crest, next);
    this.hx = growF64(this.hx, next);
    this.hy = growF64(this.hy, next);
    this.hz = growF64(this.hz, next);
    this.segLen = growF64(this.segLen, next);
    this.nodeAx = growF64(this.nodeAx, next);
    this.nodeAz = growF64(this.nodeAz, next);
    this.nodeOff = growF64(this.nodeOff, next);
    this.baseDist = growF64(this.baseDist, next);
    this.baseStamp = growI32(this.baseStamp, next);
    const nb = new Float64Array((next >> 4) * 8);
    nb.set(this.blkAabb);
    this.blkAabb = nb;
  }

  add(x: number, y: number, z: number, parent: number, radius: number, old = -1, bears = true, stem = false): number {
    const i = this.count;
    if (i >= this.cap) this.ensure();
    this.count = i + 1;
    const laid = old === -1 && parent >= 0;
    this.x[i] = x; this.y[i] = y; this.z[i] = z;
    const nax = x - this.overX * y, naz = z - this.overZ * y;
    this.nodeAx[i] = nax;
    this.nodeAz[i] = naz;
    this.nodeOff[i] = Math.sqrt(nax * nax + naz * naz);
    this.parent[i] = parent;
    this.radius[i] = radius;
    this.old[i] = old;
    this.kids.push([]);
    this.gone[i] = 0;
    this.open[i] = bears ? 1 : 0;
    this.stem[i] = stem ? 1 : 0;
    this.crowd[i] = 0;
    this.base[i] = laid ? this.base[parent] : i;
    const sl = parent >= 0 ? Math.hypot(x - this.x[parent], y - this.y[parent], z - this.z[parent]) : 0;
    this.segLen[i] = sl;
    this.way[i] = laid ? this.way[parent] + sl : 0;
    this.out[i] = parent < 0 || stem ? this.off(x, y, z) : this.out[parent] + this.off(x - this.x[parent], y - this.y[parent], z - this.z[parent]);
    this.crest[i] = parent < 0 || stem ? y : Math.max(y, this.crest[parent]);
    this.wx[i] = 0; this.wy[i] = 1; this.wz[i] = 0;
    if (parent >= 0) {
      this.kids[parent].push(i);
      if (sl < 1e-6) {
        this.wx[i] = this.wx[parent]; this.wy[i] = this.wy[parent]; this.wz[i] = this.wz[parent];
      } else {
        this.wx[i] = (x - this.x[parent]) / sl; this.wy[i] = (y - this.y[parent]) / sl; this.wz[i] = (z - this.z[parent]) / sl;
      }
    }
    let a = i;
    const swingLim = SWING * this.fine;
    const par = this.parent, stm = this.stem, xs = this.x, ys = this.y, zs = this.z, sLens = this.segLen;
    for (let L = 0; !stem && par[a] >= 0 && !stm[a] && L < swingLim; a = par[a]) {
      L += sLens[a];
    }
    const cx = x - xs[a], cy = y - ys[a], cz = z - zs[a], come = Math.hypot(cx, cy, cz) || 1;
    this.hx[i] = cx / come; this.hy[i] = cy / come; this.hz[i] = cz / come;
    if (bears) {
      if (radius > this.maxOpenR) this.maxOpenR = radius;
      this.near.put(i, x, y, z);
      const bo = (i >> 4) * 8, blk = this.blkAabb;
      if (blk[bo + 7] === 0) {
        blk[bo] = x; blk[bo + 1] = x;
        blk[bo + 2] = y; blk[bo + 3] = y;
        blk[bo + 4] = z; blk[bo + 5] = z;
        blk[bo + 6] = radius;
        blk[bo + 7] = 1;
      } else {
        if (x < blk[bo]) blk[bo] = x; else if (x > blk[bo + 1]) blk[bo + 1] = x;
        if (y < blk[bo + 2]) blk[bo + 2] = y; else if (y > blk[bo + 3]) blk[bo + 3] = y;
        if (z < blk[bo + 4]) blk[bo + 4] = z; else if (z > blk[bo + 5]) blk[bo + 5] = z;
        if (radius > blk[bo + 6]) blk[bo + 6] = radius;
        blk[bo + 7]++;
      }
    }
    return i;
  }

  /** How long a way is, seen from above, and as the tree leans: a place's, from the middle of the tree. */
  off(x: number, y: number, z: number): number {
    const dx = x - this.overX * y, dz = z - this.overZ * y;
    return Math.sqrt(dx * dx + dz * dz);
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
  line(): Int32Array {
    const n = this.count;
    if (this.stack.length < n) this.stack = new Int32Array(Math.max(n, this.stack.length << 1));
    const line = new Int32Array(n);
    const stack = this.stack;
    const parent = this.parent, kids = this.kids;
    let sp = 0, lp = 0;
    for (let i = n - 1; i >= 0; i--) if (parent[i] < 0) stack[sp++] = i;
    while (sp > 0) {
      const i = stack[--sp];
      line[lp++] = i;
      const ki = kids[i];
      for (let c = ki.length - 1; c >= 0; c--) stack[sp++] = ki[c];
    }
    return lp === n ? line : line.subarray(0, lp);
  }
  /** How far a way (a unit one) that leaves at `i` turns from the farthest-off heading of the wood it comes by, over its last `over` metres: a cosine. */
  turned(i: number, dx: number, dy: number, dz: number, over: number): number {
    let cos = 1;
    const par = this.parent, stm = this.stem, wx = this.wx, wy = this.wy, wz = this.wz, seg = this.segLen;
    for (let a = i, L = 0; par[a] >= 0 && !stm[a] && L < over; a = par[a]) {
      const c = dx * wx[a] + dy * wy[a] + dz * wz[a];
      if (c < cos) cos = c;
      L += seg[a];
    }
    return cos;
  }
  /** A branch leaves at `j`: there is less room for another by it. */
  leaves(j: number): void {
    const room = clamp(10 * this.radius[j], 0.25, 0.9) * this.fine;
    this.leavesWalk(j, -1, 0, room);
  }

  private leavesWalk(i: number, from: number, off: number, room: number): void {
    this.crowd[i] += 1 - off / room;
    const p = this.parent[i];
    if (p >= 0 && p !== from) {
      const to = off + this.long(i);
      if (to < room) this.leavesWalk(p, i, to, room);
    }
    const ki = this.kids[i];
    for (let c = 0; c < ki.length; c++) {
      const k = ki[c];
      if (k < 0 || k === from) continue;
      const to = off + this.long(k);
      if (to < room) this.leavesWalk(k, i, to, room);
    }
  }

  /** A node on the way from `i`'s parent to `i`, at a share of it. */
  split(i: number, t: number): number {
    const p = this.parent[i];
    const nx = this.x[p] + t * (this.x[i] - this.x[p]);
    const ny = this.y[p] + t * (this.y[i] - this.y[p]);
    const nz = this.z[p] + t * (this.z[i] - this.z[p]);
    const nr = this.radius[p] + t * (this.radius[i] - this.radius[p]);
    const nc = this.crowd[p] + t * (this.crowd[i] - this.crowd[p]);
    const n = this.add(nx, ny, nz, p, nr, this.old[i] === -1 ? -1 : -2, true, this.stem[i] === 1);
    const kp = this.kids[p];
    kp.splice(kp.indexOf(i), 1);
    this.kids[n].push(i);
    this.crowd[n] = nc;
    this.parent[i] = n;
    this.segLen[i] = Math.hypot(this.x[i] - nx, this.y[i] - ny, this.z[i] - nz);
    return n;
  }

  /** The way from a place to the nearest wood of what was added from node `since` on, no farther than `most`. */
  gap(px: number, py: number, pz: number, most: number, since = 0): number {
    const { x, y, z, radius, gone, open, blkAabb } = this, n = this.count;
    let least = most;
    if (since >= n) return least;
    // Fast direct scan for small incremental ranges (`seen[k]` close to `wood.count`).
    if (n - since < 32) {
      for (let i = since; i < n; i++) {
        if (!open[i] || gone[i]) continue;
        const ri = radius[i], within = least + ri;
        if (within <= 0) continue;
        const dx = x[i] - px;
        if (dx >= within || dx <= -within) continue;
        const dy = y[i] - py;
        if (dy >= within || dy <= -within) continue;
        const dz = z[i] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < within * within) least = Math.sqrt(d2) - ri;
      }
      return least;
    }
    // L1-resident 20^3 coarse-shell + 64-bit occupancy-mask path for `gap()` (eliminates `blkAabb` linear fallback).
    const near = this.near;
    if (near.allInDense && near.minA <= near.maxA) {
      const side = near.side, cSide = side * 4, maxR = this.maxOpenR;
      let lim = least + maxR + 1e-9;
      if (lim <= 0) return least;
      const minCA = (near.minA + DENSE_OX) >> 2, maxCA = (near.maxA + DENSE_OX) >> 2;
      const minCB = (near.minB + DENSE_OY) >> 2, maxCB = (near.maxB + DENSE_OY) >> 2;
      const minCC = (near.minC + DENSE_OZ) >> 2, maxCC = (near.maxC + DENSE_OZ) >> 2;
      let ca0 = minCA, ca1 = maxCA, cb0 = minCB, cb1 = maxCB, cc0 = minCC, cc1 = maxCC;
      if (Number.isFinite(lim)) {
        const ra0 = Math.floor((px - lim) / side), ra1 = Math.floor((px + lim) / side);
        const rb0 = Math.floor((py - lim) / side), rb1 = Math.floor((py + lim) / side);
        const rc0 = Math.floor((pz - lim) / side), rc1 = Math.floor((pz + lim) / side);
        const a0 = ra0 > near.minA ? ra0 : near.minA, a1 = ra1 < near.maxA ? ra1 : near.maxA;
        const b0 = rb0 > near.minB ? rb0 : near.minB, b1 = rb1 < near.maxB ? rb1 : near.maxB;
        const c0 = rc0 > near.minC ? rc0 : near.minC, c1 = rc1 < near.maxC ? rc1 : near.maxC;
        if (a0 > a1 || b0 > b1 || c0 > c1) return least;
        ca0 = (a0 + DENSE_OX) >> 2; ca1 = (a1 + DENSE_OX) >> 2;
        cb0 = (b0 + DENSE_OY) >> 2; cb1 = (b1 + DENSE_OY) >> 2;
        cc0 = (c0 + DENSE_OZ) >> 2; cc1 = (c1 + DENSE_OZ) >> 2;
      }
      const rawCA = (Math.floor(px / side) + DENSE_OX) >> 2;
      const rawCB = (Math.floor(py / side) + DENSE_OY) >> 2;
      const rawCC = (Math.floor(pz / side) + DENSE_OZ) >> 2;
      const cca = rawCA < ca0 ? ca0 : rawCA > ca1 ? ca1 : rawCA;
      const ccb = rawCB < cb0 ? cb0 : rawCB > cb1 ? cb1 : rawCB;
      const ccc = rawCC < cc0 ? cc0 : rawCC > cc1 ? cc1 : rawCC;
      let maxShell = cca - ca0;
      if (ca1 - cca > maxShell) maxShell = ca1 - cca;
      if (ccb - cb0 > maxShell) maxShell = ccb - cb0;
      if (cb1 - ccb > maxShell) maxShell = cb1 - ccb;
      if (ccc - cc0 > maxShell) maxShell = ccc - cc0;
      if (cc1 - ccc > maxShell) maxShell = cc1 - ccc;

      const dHead = near.denseHead!, ep = near.denseEpoch;
      const cMaxId = near.coarseMaxId!;
      const cMaskLo = near.coarseMaskLo!, cMaskHi = near.coarseMaskHi!;
      const colUsed = near.colUsed!, colMask = near.colMask!, colMaxId = near.colMaxId!;
      const entryId = near.entryId, entryNext = near.entryNext;
      const ox = -DENSE_OX * side, oy = -DENSE_OY * side, oz = -DENSE_OZ * side;

      for (let r = 0; r <= maxShell; r++) {
        if (r > 0 && (r - 1) * cSide - maxR > least + 1e-9) return least;
        const aLo = cca - r > ca0 ? cca - r : ca0, aHi = cca + r < ca1 ? cca + r : ca1;
        const bLo = ccb - r > cb0 ? ccb - r : cb0, bHi = ccb + r < cb1 ? ccb + r : cb1;
        const cLo = ccc - r > cc0 ? ccc - r : cc0, cHi = ccc + r < cc1 ? ccc + r : cc1;
        const cRangeMask = (((1 << (cHi - cLo + 1)) - 1) << cLo) >>> 0;
        let cEdgeMask = 0;
        if (r > 0) {
          if (ccc - r >= cLo && ccc - r <= cHi) cEdgeMask |= 1 << (ccc - r);
          if (ccc + r >= cLo && ccc + r <= cHi) cEdgeMask |= 1 << (ccc + r);
        }
        for (let ca = aLo; ca <= aHi; ca++) {
          const onA = ca === cca - r || ca === cca + r;
          const x0 = ox + ca * cSide, x1 = x0 + cSide;
          const dxB = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
          lim = least + maxR + 1e-9;
          if (dxB > lim) continue;
          const dxB2 = dxB * dxB;
          const daBase = ca << 2;
          for (let cb = bLo; cb <= bHi; cb++) {
            const cab = ca + COARSE_N * cb;
            if (colUsed[cab] !== ep || (since > 0 && colMaxId[cab] < since)) continue;
            const onAB = onA || cb === ccb - r || cb === ccb + r;
            let cBits = (colMask[cab] & (onAB || r === 0 ? cRangeMask : cEdgeMask)) >>> 0;
            if (cBits === 0) continue;
            const y0 = oy + cb * cSide, y1 = y0 + cSide;
            const dyB = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
            lim = least + maxR + 1e-9;
            if (dyB > lim) continue;
            const dxyB2 = dxB2 + dyB * dyB;
            if (dxyB2 > lim * lim) continue;
            const dbBase = cb << 2;
            while (cBits !== 0) {
              const cLsb = cBits & -cBits;
              cBits ^= cLsb;
              const cc = 31 - Math.clz32(cLsb);
              const cSlot = cab + COARSE_N2 * cc;
              if (since > 0 && cMaxId[cSlot] < since) continue;
              const z0 = oz + cc * cSide, z1 = z0 + cSide;
              const dzB = pz < z0 ? z0 - pz : pz > z1 ? pz - z1 : 0;
              lim = least + maxR + 1e-9;
              if (lim <= 0) return least;
              if (dzB > lim || dxyB2 + dzB * dzB > lim * lim) continue;
              const dcBase = cc << 2;
              for (let half = 0; half < 2; half++) {
                let mask = half === 0 ? cMaskLo[cSlot] : cMaskHi[cSlot];
                while (mask !== 0) {
                  const lsb = mask & -mask;
                  mask ^= lsb;
                  const bit = (31 - Math.clz32(lsb)) + (half << 5);
                  const slot = (daBase | (bit & 3)) + DENSE_N * (dbBase | ((bit >> 2) & 3)) + DENSE_N2 * (dcBase | (bit >> 4));
                  for (let e = dHead[slot]; e >= 0; e = entryNext[e]) {
                    const j = entryId[e];
                    if (j < since) break;
                    if (gone[j]) continue;
                    const ri = radius[j], within = least + ri;
                    if (within <= 0) continue;
                    const dx = x[j] - px;
                    if (dx > within || dx < -within) continue;
                    const dy = y[j] - py;
                    if (dy > within || dy < -within) continue;
                    const dz = z[j] - pz;
                    const d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 <= within * within * (1 + 1e-12)) {
                      const g = Math.sqrt(d2) - ri;
                      if (g < least) least = g;
                    }
                  }
                }
              }
            }
          }
        }
      }
      return least;
    }
    let i = since;
    if ((since & 15) !== 0) {
      const firstBlkEnd = Math.min(n, ((since >> 4) + 1) << 4);
      for (; i < firstBlkEnd; i++) {
        if (!open[i] || gone[i]) continue;
        const ri = radius[i], within = least + ri;
        if (within <= 0) continue;
        const dx = x[i] - px;
        if (dx >= within || dx <= -within) continue;
        const dy = y[i] - py;
        if (dy >= within || dy <= -within) continue;
        const dz = z[i] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < within * within) least = Math.sqrt(d2) - ri;
      }
    }
    const fullEnd = n & ~15;
    for (let blkStart = i; blkStart < fullEnd; blkStart += 16) {
      const bo = (blkStart >> 4) * 8;
      if (blkAabb[bo + 7] === 0) continue;
      const lim = least + blkAabb[bo + 6];
      if (lim <= 0) continue;
      const dxB = px < blkAabb[bo] ? blkAabb[bo] - px : px > blkAabb[bo + 1] ? px - blkAabb[bo + 1] : 0;
      if (dxB > lim) continue;
      const dyB = py < blkAabb[bo + 2] ? blkAabb[bo + 2] - py : py > blkAabb[bo + 3] ? py - blkAabb[bo + 3] : 0;
      if (dyB > lim) continue;
      const dzB = pz < blkAabb[bo + 4] ? blkAabb[bo + 4] - pz : pz > blkAabb[bo + 5] ? pz - blkAabb[bo + 5] : 0;
      if (dxB * dxB + dyB * dyB + dzB * dzB >= lim * lim * (1 + 1e-12)) continue;
      const end = blkStart + 16;
      for (let j = blkStart; j < end; j++) {
        if (!open[j] || gone[j]) continue;
        const ri = radius[j], within = least + ri;
        if (within <= 0) continue;
        const dx = x[j] - px;
        if (dx >= within || dx <= -within) continue;
        const dy = y[j] - py;
        if (dy >= within || dy <= -within) continue;
        const dz = z[j] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < within * within) least = Math.sqrt(d2) - ri;
      }
    }
    for (let j = fullEnd > i ? fullEnd : i; j < n; j++) {
      if (!open[j] || gone[j]) continue;
      const ri = radius[j], within = least + ri;
      if (within <= 0) continue;
      const dx = x[j] - px;
      if (dx >= within || dx <= -within) continue;
      const dy = y[j] - py;
      if (dy >= within || dy <= -within) continue;
      const dz = z[j] - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < within * within) least = Math.sqrt(d2) - ri;
    }
    return least;
  }

  /** What a branch from a place on `i`'s own length costs: its length, less what it gains by leaning along the wood it leaves. */
  private costAt(
    i: number,
    px: number,
    py: number,
    pz: number,
    by: number,
    atNode: boolean,
    tx: number,
    ty: number,
    tz: number,
    tdx: number,
    tdy: number,
    tdz: number,
    cos: number,
    crownRadius: number,
    room: number,
    detour: number,
    most: number,
    hasOnly: boolean,
  ): number {
    const dx = tx - px, dy = ty - py, dz = tz - pz;
    const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (L < 1e-5) return 0;
    const lean = (dx * this.wx[i] + dy * this.wy[i] + dz * this.wz[i]) / L;
    let v = L * (1 - cos * lean);
    // (Back past the level across its parent no branch goes, but where nothing else is near.)
    if (lean < 0.34) v *= 1 + (1.2 + 2 * Math.min(1, L)) * (0.34 - lean);
    // (Nor back the way the wood it leaves has come over its last metres.)
    const against = -(dx * this.hx[i] + dy * this.hy[i] + dz * this.hz[i]) / L;
    if (against > 0) v *= 1 + AGAINST * against * Math.min(1, L / this.fine);
    // (Nor steeply down, but for the last of the way to what hangs.)
    const falls = -dy / L - Math.max(LEVEL, -tdy * Math.min(1, (HANGING * this.fine) / L));
    if (falls > 0) v *= 1 + FALLS * falls * Math.min(1, L / this.fine);
    // (Nor in toward the middle of the tree.)
    const overX = this.overX, overZ = this.overZ;
    const ax = px - overX * py, az = pz - overZ * py, off = Math.sqrt(ax * ax + az * az);
    if (off > 0.05 * crownRadius) v *= 1 + 0.7 * Math.max(0, -0.2 - (ax * dx + az * dz) / (off * L));
    // It comes to its end the way that points, and leaves thin wood sooner than thick.
    v *= 1 + 0.35 * (1 - (dx * tdx + dy * tdy + dz * tdz) / L);
    // (Nor many from one spot.)
    v *= 1 + room * by * Math.max(1, by);
    // (Nor does one go round: what it comes to is about as far from its limb as it is long.)
    const b = this.base[i];
    if (b !== i) {
      const sub = atNode ? 0 : Math.hypot(this.x[i] - px, this.y[i] - py, this.z[i] - pz);
      const gone = this.way[i] - sub + L;
      v += ROUND_ABOUT * Math.max(0, gone - Math.hypot(tx - this.x[b], ty - this.y[b], tz - this.z[b]));
    }
    // (And it comes from wood that has grown outward, there: none that went out comes back in, or on past the middle, or round it.)
    const ox = dx - overX * dy, oz = dz - overZ * dy;
    const offD = Math.sqrt(ox * ox + oz * oz);
    const offSub = atNode ? 0 : this.off(this.x[i] - px, this.y[i] - py, this.z[i] - pz);
    v += detour * Math.max(0, this.out[i] - offSub + offD - most);
    // (Nor does it hang far under the highest place it has come over.)
    const under = (py > this.crest[i] ? py : this.crest[i]) - ty - this.droops;
    if (under > 0) v *= 1 + (ARCHES * under) / this.height;
    if (this.stem[i] && py < this.low && lean > RUNG_STEEP) v *= 1 + UP_THE_STEM * (lean - RUNG_STEEP);
    if (!hasOnly) v *= 1 + FROM_THICK * clamp((this.radius[i] - 0.02) / 0.08, 0, 1);
    // (And none curls back on where it came from, however little it turns at each fork.)
    const turn = this.turns - this.turned(i, dx / L, dy / L, dz / L, this.over - L);
    return turn > 0 ? v * (1 + TURNS_BACK * turn * Math.min(1, (2 * L) / this.fine)) : v;
  }

  /**
   * The node a branch to a place is best to come from, no farther off than `reach`; -1 for none. `room`: what it counts
   * that others leave there. `only`: an arm of a limb, and where it may leave. `detour`: what a way round costs it.
   */
  from(
    tx: number,
    ty: number,
    tz: number,
    tdx: number,
    tdy: number,
    tdz: number,
    reach: number,
    angle: number,
    crownRadius: number,
    room = CROWDED,
    only?: (i: number) => boolean,
    detour = DETOUR,
  ): number {
    const { near, x, y, z, parent, kids, gone, open, crowd, wx, wy, wz, hx, hy, hz, base, way, out, crest, radius, fine, overX, overZ } = this;
    const c = near.side, r2 = reach * reach, cos = Math.cos((angle * Math.PI) / 180);
    const most = (1 + WINDS) * this.off(tx, ty, tz) + SPARE * crownRadius;
    const hasOnly = only !== undefined;
    const minFactor = Math.max(0, (1 - Math.abs(cos) * 1.000001) * 0.99999);
    const minFactor2 = minFactor > 0 ? minFactor * minFactor : 0;
    const hangFine = HANGING * fine;
    const crownOff = 0.05 * crownRadius;
    let pick = -1, low = Infinity, lowPre = Infinity, low2 = Infinity;
    const ra0 = Math.floor((tx - reach) / c), rb0 = Math.floor((ty - reach) / c), rc0 = Math.floor((tz - reach) / c);
    const ra1 = Math.floor((tx + reach) / c), rb1 = Math.floor((ty + reach) / c), rc1 = Math.floor((tz + reach) / c);
    const a0 = ra0 > near.minA ? ra0 : near.minA, a1 = ra1 < near.maxA ? ra1 : near.maxA;
    const b0 = rb0 > near.minB ? rb0 : near.minB, b1 = rb1 < near.maxB ? rb1 : near.maxB;
    const c0 = rc0 > near.minC ? rc0 : near.minC, c1 = rc1 < near.maxC ? rc1 : near.maxC;
    if (a0 > a1 || b0 > b1 || c0 > c1) return -1;
    // (Far round a place there are more cubes than nodes.)
    const n = this.count;
    const linearOrder = (a1 - a0 + 1) * (b1 - b0 + 1) * (c1 - c0 + 1) > n;
    if (near.allInDense) {
      // L1-resident 20^3 coarse-shell + 64-bit occupancy-mask search with exact tie-breaking parity for both linear and cell order.
      const cSide = c * 4;
      let ba0 = a0, ba1 = a1, bb0 = b0, bb1 = b1, bc0 = c0, bc1 = c1;
      if (linearOrder) {
        const ea0 = Math.floor((tx - reach - 1e-9) / c), ea1 = Math.floor((tx + reach + 1e-9) / c);
        const eb0 = Math.floor((ty - reach - 1e-9) / c), eb1 = Math.floor((ty + reach + 1e-9) / c);
        const ec0 = Math.floor((tz - reach - 1e-9) / c), ec1 = Math.floor((tz + reach + 1e-9) / c);
        ba0 = ea0 > near.minA ? ea0 : near.minA; ba1 = ea1 < near.maxA ? ea1 : near.maxA;
        bb0 = eb0 > near.minB ? eb0 : near.minB; bb1 = eb1 < near.maxB ? eb1 : near.maxB;
        bc0 = ec0 > near.minC ? ec0 : near.minC; bc1 = ec1 < near.maxC ? ec1 : near.maxC;
      }
      const ca0 = (ba0 + DENSE_OX) >> 2, ca1 = (ba1 + DENSE_OX) >> 2;
      const cb0 = (bb0 + DENSE_OY) >> 2, cb1 = (bb1 + DENSE_OY) >> 2;
      const cc0 = (bc0 + DENSE_OZ) >> 2, cc1 = (bc1 + DENSE_OZ) >> 2;
      const rawCA = (Math.floor(tx / c) + DENSE_OX) >> 2;
      const rawCB = (Math.floor(ty / c) + DENSE_OY) >> 2;
      const rawCC = (Math.floor(tz / c) + DENSE_OZ) >> 2;
      const cca = rawCA < ca0 ? ca0 : rawCA > ca1 ? ca1 : rawCA;
      const ccb = rawCB < cb0 ? cb0 : rawCB > cb1 ? cb1 : rawCB;
      const ccc = rawCC < cc0 ? cc0 : rawCC > cc1 ? cc1 : rawCC;
      let maxShell = cca - ca0;
      if (ca1 - cca > maxShell) maxShell = ca1 - cca;
      if (ccb - cb0 > maxShell) maxShell = ccb - cb0;
      if (cb1 - ccb > maxShell) maxShell = cb1 - ccb;
      if (ccc - cc0 > maxShell) maxShell = ccc - cc0;
      if (cc1 - ccc > maxShell) maxShell = cc1 - ccc;

      const entryId = near.entryId, entryNext = near.entryNext;
      const dHead = near.denseHead!, ep = near.denseEpoch;
      const cMaskLo = near.coarseMaskLo!, cMaskHi = near.coarseMaskHi!;
      const colUsed = near.colUsed!, colMask = near.colMask!;
      const nodeAx = this.nodeAx, nodeAz = this.nodeAz, nodeOff = this.nodeOff;
      const baseDist = this.baseDist, baseStamp = this.baseStamp;
      let fStamp = ++this.fromStamp;
      if (fStamp >= 0x7ffffff0) { baseStamp.fill(0); this.fromStamp = fStamp = 1; }
      const ox = -DENSE_OX * c, oy = -DENSE_OY * c, oz = -DENSE_OZ * c;
      const reachPad = reach + 1e-9;
      const rPad2 = reachPad * reachPad;
      let pickKey = 0x7fffffff, pickEntry = 0x7fffffff;

      for (let r = 0; r <= maxShell; r++) {
        if (r > 0) {
          const minD = (r - 1) * cSide;
          if (minD > reachPad) break;
          if (minD > 1e-4 && minD * minFactor > lowPre) break;
        }
        const aLo = cca - r > ca0 ? cca - r : ca0, aHi = cca + r < ca1 ? cca + r : ca1;
        const bLo = ccb - r > cb0 ? ccb - r : cb0, bHi = ccb + r < cb1 ? ccb + r : cb1;
        const cLo = ccc - r > cc0 ? ccc - r : cc0, cHi = ccc + r < cc1 ? ccc + r : cc1;
        const cRangeMask = (((1 << (cHi - cLo + 1)) - 1) << cLo) >>> 0;
        let cEdgeMask = 0;
        if (r > 0) {
          if (ccc - r >= cLo && ccc - r <= cHi) cEdgeMask |= 1 << (ccc - r);
          if (ccc + r >= cLo && ccc + r <= cHi) cEdgeMask |= 1 << (ccc + r);
        }
        for (let ca = aLo; ca <= aHi; ca++) {
          const onA = ca === cca - r || ca === cca + r;
          const x0 = ox + ca * cSide, x1 = x0 + cSide;
          const dxB = tx < x0 ? x0 - tx : tx > x1 ? tx - x1 : 0;
          if (dxB > reachPad) continue;
          const dxB2 = dxB * dxB;
          if (dxB2 >= 1e-8 && dxB2 * minFactor2 > low2) continue;
          const daBase = ca << 2;
          for (let cb = bLo; cb <= bHi; cb++) {
            const cab = ca + COARSE_N * cb;
            if (colUsed[cab] !== ep) continue;
            const onAB = onA || cb === ccb - r || cb === ccb + r;
            let cBits = (colMask[cab] & (onAB || r === 0 ? cRangeMask : cEdgeMask)) >>> 0;
            if (cBits === 0) continue;
            const y0 = oy + cb * cSide, y1 = y0 + cSide;
            const dyB = ty < y0 ? y0 - ty : ty > y1 ? ty - y1 : 0;
            if (dyB > reachPad) continue;
            const dxyB2 = dxB2 + dyB * dyB;
            if (dxyB2 > rPad2) continue;
            if (dxyB2 >= 1e-8 && dxyB2 * minFactor2 > low2) continue;
            const dbBase = cb << 2;
            while (cBits !== 0) {
              const cLsb = cBits & -cBits;
              cBits ^= cLsb;
              const cc = 31 - Math.clz32(cLsb);
              const cSlot = cab + COARSE_N2 * cc;
              const z0 = oz + cc * cSide, z1 = z0 + cSide;
              const dzB = tz < z0 ? z0 - tz : tz > z1 ? tz - z1 : 0;
              if (dzB > reachPad) continue;
              const dBox2 = dxyB2 + dzB * dzB;
              if (dBox2 > rPad2) continue;
              if (dBox2 >= 1e-8 && dBox2 * minFactor2 > low2) continue;
              const dcBase = cc << 2;
              for (let half = 0; half < 2; half++) {
                let mask = half === 0 ? cMaskLo[cSlot] : cMaskHi[cSlot];
                while (mask !== 0) {
                  const lsb = mask & -mask;
                  mask ^= lsb;
                  const bit = (31 - Math.clz32(lsb)) + (half << 5);
                  const da = daBase | (bit & 3);
                  const db = dbBase | ((bit >> 2) & 3);
                  const dc = dcBase | (bit >> 4);
                  if (!linearOrder) {
                    const fa = da - DENSE_OX, fb = db - DENSE_OY, fc = dc - DENSE_OZ;
                    if (fa < a0 || fa > a1 || fb < b0 || fb > b1 || fc < c0 || fc > c1) continue;
                  }
                  const cellKey = (da << 14) | (db << 7) | dc;
                  const slot = da + DENSE_N * db + DENSE_N2 * dc;
                  for (let e = dHead[slot]; e >= 0; e = entryNext[e]) {
                    const i = entryId[e];
                    if (gone[i] || !open[i]) continue;
                    const px = x[i], py = y[i], pz = z[i];
                    const dx = tx - px, dy = ty - py, dz = tz - pz;
                    const d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 > r2 || (hasOnly && !only(i))) continue;
                    if (d2 >= 1e-10 && d2 * minFactor2 > low2) continue;
                    let v: number;
                    const L = Math.sqrt(d2);
                    if (L < 1e-5) {
                      v = 0;
                    } else {
                      const lean = (dx * wx[i] + dy * wy[i] + dz * wz[i]) / L;
                      v = L * (1 - cos * lean);
                      if (lean < 0.34) v *= 1 + (1.2 + 2 * (L < 1 ? L : 1)) * (0.34 - lean);
                      if (v > lowPre) continue;
                      const against = -(dx * hx[i] + dy * hy[i] + dz * hz[i]) / L;
                      if (against > 0) {
                        const lf = L / fine;
                        v *= 1 + AGAINST * against * (lf < 1 ? lf : 1);
                        if (v > lowPre) continue;
                      }
                      const hTerm = -tdy * (hangFine / L < 1 ? hangFine / L : 1);
                      const falls = -dy / L - (LEVEL > hTerm ? LEVEL : hTerm);
                      if (falls > 0) {
                        const lf = L / fine;
                        v *= 1 + FALLS * falls * (lf < 1 ? lf : 1);
                        if (v > lowPre) continue;
                      }
                      const off = nodeOff[i];
                      if (off > crownOff) {
                        const inPen = -0.2 - (nodeAx[i] * dx + nodeAz[i] * dz) / (off * L);
                        if (inPen > 0) v *= 1 + 0.7 * inPen;
                      }
                      v *= 1 + 0.35 * (1 - (dx * tdx + dy * tdy + dz * tdz) / L);
                      const by = crowd[i];
                      v *= 1 + room * by * (by > 1 ? by : 1);
                      if (v > low) continue;
                      const bb = base[i];
                      if (bb !== i) {
                        let bd: number;
                        if (baseStamp[bb] === fStamp) {
                          bd = baseDist[bb];
                        } else {
                          bd = Math.hypot(tx - x[bb], ty - y[bb], tz - z[bb]);
                          baseDist[bb] = bd;
                          baseStamp[bb] = fStamp;
                        }
                        const dBase = way[i] + L - bd;
                        if (dBase > 0) v += ROUND_ABOUT * dBase;
                        if (v > low) continue;
                      }
                      const ox2 = dx - overX * dy, oz2 = dz - overZ * dy;
                      const offD = Math.sqrt(ox2 * ox2 + oz2 * oz2);
                      const detPen = out[i] + offD - most;
                      if (detPen > 0) v += detour * detPen;
                      const under = (py > crest[i] ? py : crest[i]) - ty - this.droops;
                      if (under > 0) v *= 1 + (ARCHES * under) / this.height;
                      if (this.stem[i] && py < this.low && lean > RUNG_STEEP) v *= 1 + UP_THE_STEM * (lean - RUNG_STEEP);
                      if (!hasOnly) {
                        const rt = (radius[i] - 0.02) / 0.08;
                        v *= 1 + FROM_THICK * (rt < 0 ? 0 : rt > 1 ? 1 : rt);
                      }
                      if (v > low) continue;
                      const turn = this.turns - this.turned(i, dx / L, dy / L, dz / L, this.over - L);
                      if (turn > 0) v *= 1 + TURNS_BACK * turn * Math.min(1, (2 * L) / fine);
                    }
                    if (v < low) {
                      low = v;
                      lowPre = v * (1 + 1e-5);
                      low2 = lowPre * lowPre;
                      pick = i;
                      pickKey = linearOrder ? i : cellKey;
                      pickEntry = e;
                    } else if (v === low) {
                      const k = linearOrder ? i : cellKey;
                      if (k < pickKey || (k === pickKey && e < pickEntry)) {
                        pick = i;
                        pickKey = k;
                        pickEntry = e;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    } else if (linearOrder) {
      for (let i = 0; i < n; i++) {
        if (gone[i] || !open[i]) continue;
        const px = x[i], py = y[i], pz = z[i];
        const dx = tx - px, dy = ty - py, dz = tz - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2 || (hasOnly && !only(i))) continue;
        if (d2 >= 1e-10 && d2 * minFactor2 > low2) continue;
        let v: number;
        const L = Math.sqrt(d2);
        if (L < 1e-5) {
          v = 0;
        } else {
          const lean = (dx * wx[i] + dy * wy[i] + dz * wz[i]) / L;
          v = L * (1 - cos * lean);
          if (lean < 0.34) v *= 1 + (1.2 + 2 * (L < 1 ? L : 1)) * (0.34 - lean);
          if (v >= lowPre) continue;
          const against = -(dx * hx[i] + dy * hy[i] + dz * hz[i]) / L;
          if (against > 0) {
            const lf = L / fine;
            v *= 1 + AGAINST * against * (lf < 1 ? lf : 1);
            if (v >= lowPre) continue;
          }
          const hTerm = -tdy * (hangFine / L < 1 ? hangFine / L : 1);
          const falls = -dy / L - (LEVEL > hTerm ? LEVEL : hTerm);
          if (falls > 0) {
            const lf = L / fine;
            v *= 1 + FALLS * falls * (lf < 1 ? lf : 1);
            if (v >= lowPre) continue;
          }
          const ax = px - overX * py, az = pz - overZ * py, off = Math.sqrt(ax * ax + az * az);
          if (off > crownOff) {
            const inPen = -0.2 - (ax * dx + az * dz) / (off * L);
            if (inPen > 0) v *= 1 + 0.7 * inPen;
          }
          v *= 1 + 0.35 * (1 - (dx * tdx + dy * tdy + dz * tdz) / L);
          const by = crowd[i];
          v *= 1 + room * by * (by > 1 ? by : 1);
          if (v >= low) continue;
          const b = base[i];
          if (b !== i) {
            const goneLen = way[i] + L;
            const dBase = goneLen - Math.hypot(tx - x[b], ty - y[b], tz - z[b]);
            if (dBase > 0) v += ROUND_ABOUT * dBase;
            if (v >= low) continue;
          }
          const ox = dx - overX * dy, oz = dz - overZ * dy;
          const offD = Math.sqrt(ox * ox + oz * oz);
          const detPen = out[i] + offD - most;
          if (detPen > 0) v += detour * detPen;
          const under = (py > crest[i] ? py : crest[i]) - ty - this.droops;
          if (under > 0) v *= 1 + (ARCHES * under) / this.height;
          if (this.stem[i] && py < this.low && lean > RUNG_STEEP) v *= 1 + UP_THE_STEM * (lean - RUNG_STEEP);
          if (!hasOnly) {
            const rt = (radius[i] - 0.02) / 0.08;
            v *= 1 + FROM_THICK * (rt < 0 ? 0 : rt > 1 ? 1 : rt);
          }
          if (v >= low) continue;
          const turn = this.turns - this.turned(i, dx / L, dy / L, dz / L, this.over - L);
          if (turn > 0) v *= 1 + TURNS_BACK * turn * Math.min(1, (2 * L) / fine);
        }
        if (v < low) { low = v; lowPre = v * (1 + 1e-5); low2 = lowPre * lowPre; pick = i; }
      }
    } else {
      const entryId = near.entryId, entryNext = near.entryNext;
      const dHead = near.denseHead, cUsed = near.coarseUsed, cMaskLo = near.coarseMaskLo, cMaskHi = near.coarseMaskHi, ep = near.denseEpoch;
      const mask = near.tableMask, used = near.cellUsed;
      const cA = near.cellA, cB = near.cellB, cC = near.cellC, head = near.cellHead;
      let pickCellA = 0x7fffffff, pickCellB = 0x7fffffff, pickCellC = 0x7fffffff, pickEntry = 0x7fffffff;
      for (let a = a0; a <= a1; a++) {
        const ha = Math.imul(a, 73856093);
        const aOk = dHead !== null && a >= -DENSE_OX && a < DENSE_N - DENSE_OX;
        for (let b = b0; b <= b1; b++) {
          const hab = ha ^ Math.imul(b, 19349663);
          const abOk = aOk && b >= -DENSE_OY && b < DENSE_N - DENSE_OY;
          for (let d = c0; d <= c1; d++) {
            let e = -1;
            if (abOk && d >= -DENSE_OZ && d < DENSE_N - DENSE_OZ) {
              const da = a + DENSE_OX, db = b + DENSE_OY, dc = d + DENSE_OZ;
              const cSlot = (da >> 2) + COARSE_N * (db >> 2) + COARSE_N2 * (dc >> 2);
              if (cUsed![cSlot] === ep) {
                const subIdx = (da & 3) | ((db & 3) << 2) | ((dc & 3) << 4);
                const occ = subIdx < 32 ? (cMaskLo![cSlot] & (1 << subIdx)) !== 0 : (cMaskHi![cSlot] & (1 << (subIdx - 32))) !== 0;
                if (occ) e = dHead![da + DENSE_N * db + DENSE_N2 * dc];
              }
            } else if (used.length > 0) {
              let slot = (hab ^ Math.imul(d, 83492791)) & mask;
              while (used[slot]) {
                if (cA[slot] === a && cB[slot] === b && cC[slot] === d) { e = head[slot]; break; }
                slot = (slot + 1) & mask;
              }
            }
            for (; e >= 0; e = entryNext[e]) {
              const i = entryId[e];
              if (gone[i] || !open[i]) continue;
              const px = x[i], py = y[i], pz = z[i];
              const dx = tx - px, dy = ty - py, dz = tz - pz;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 > r2 || (hasOnly && !only(i))) continue;
              if (d2 >= 1e-10 && d2 * minFactor2 > low2) continue;
              let v: number;
              const L = Math.sqrt(d2);
              if (L < 1e-5) {
                v = 0;
              } else {
                const lean = (dx * wx[i] + dy * wy[i] + dz * wz[i]) / L;
                v = L * (1 - cos * lean);
                if (lean < 0.34) v *= 1 + (1.2 + 2 * (L < 1 ? L : 1)) * (0.34 - lean);
                if (v > lowPre) continue;
                const against = -(dx * hx[i] + dy * hy[i] + dz * hz[i]) / L;
                if (against > 0) {
                  const lf = L / fine;
                  v *= 1 + AGAINST * against * (lf < 1 ? lf : 1);
                  if (v > lowPre) continue;
                }
                const hTerm = -tdy * (hangFine / L < 1 ? hangFine / L : 1);
                const falls = -dy / L - (LEVEL > hTerm ? LEVEL : hTerm);
                if (falls > 0) {
                  const lf = L / fine;
                  v *= 1 + FALLS * falls * (lf < 1 ? lf : 1);
                  if (v > lowPre) continue;
                }
                const ax = px - overX * py, az = pz - overZ * py, off = Math.sqrt(ax * ax + az * az);
                if (off > crownOff) {
                  const inPen = -0.2 - (ax * dx + az * dz) / (off * L);
                  if (inPen > 0) v *= 1 + 0.7 * inPen;
                }
                v *= 1 + 0.35 * (1 - (dx * tdx + dy * tdy + dz * tdz) / L);
                const by = crowd[i];
                v *= 1 + room * by * (by > 1 ? by : 1);
                if (v > low) continue;
                const bb = base[i];
                if (bb !== i) {
                  const goneLen = way[i] + L;
                  const dBase = goneLen - Math.hypot(tx - x[bb], ty - y[bb], tz - z[bb]);
                  if (dBase > 0) v += ROUND_ABOUT * dBase;
                  if (v > low) continue;
                }
                const ox = dx - overX * dy, oz = dz - overZ * dy;
                const offD = Math.sqrt(ox * ox + oz * oz);
                const detPen = out[i] + offD - most;
                if (detPen > 0) v += detour * detPen;
                const under = (py > crest[i] ? py : crest[i]) - ty - this.droops;
                if (under > 0) v *= 1 + (ARCHES * under) / this.height;
                if (this.stem[i] && py < this.low && lean > RUNG_STEEP) v *= 1 + UP_THE_STEM * (lean - RUNG_STEEP);
                if (!hasOnly) {
                  const rt = (radius[i] - 0.02) / 0.08;
                  v *= 1 + FROM_THICK * (rt < 0 ? 0 : rt > 1 ? 1 : rt);
                }
                if (v > low) continue;
                const turn = this.turns - this.turned(i, dx / L, dy / L, dz / L, this.over - L);
                if (turn > 0) v *= 1 + TURNS_BACK * turn * Math.min(1, (2 * L) / fine);
              }
              if (v < low) {
                low = v; lowPre = v * (1 + 1e-5); low2 = lowPre * lowPre; pick = i;
                pickCellA = a; pickCellB = b; pickCellC = d; pickEntry = e;
              } else if (v === low && a === pickCellA && b === pickCellB && d === pickCellC && e < pickEntry) {
                pick = i; pickEntry = e;
              }
            }
          }
        }
      }
    }
    if (pick < 0) return pick;
    // (Between two nodes, where that is better.)
    let on = -1, share = 1;
    const pk = kids[pick];
    const snapStep = SNAP * fine;
    for (let ki = -1, kLen = pk.length; ki < kLen; ki++) {
      const i = ki < 0 ? pick : pk[ki];
      const p = parent[i];
      if (p < 0 || gone[i] || !open[p] || (hasOnly && !(only(i) && only(p)))) continue;
      const m = Math.floor(this.segLen[i] / snapStep);
      const xp = x[p], yp = y[p], zp = z[p], cp = crowd[p];
      const dxi = x[i] - xp, dyi = y[i] - yp, dzi = z[i] - zp, dci = crowd[i] - cp;
      for (let q = 1; q < m; q++) {
        const t = q / m;
        const v = this.costAt(i, xp + t * dxi, yp + t * dyi, zp + t * dzi, cp + t * dci, false, tx, ty, tz, tdx, tdy, tdz, cos, crownRadius, room, detour, most, hasOnly);
        if (v < BETWEEN * low) { low = v; on = i; share = t; }
      }
    }
    return on < 0 ? pick : this.split(on, share);
  }
}

/** Flat SOA of places wood comes to, and the way it is to come there. */
interface Sites {
  count: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  dx: Float64Array;
  dy: Float64Array;
  dz: Float64Array;
}

/** The largest of a set of values that only shrink, first. */
class Heap {
  private ids = new Int32Array(256);
  private keys = new Float64Array(256);
  size = 0;

  push(id: number, key: number): void {
    let i = this.size++;
    if (i >= this.ids.length) {
      const next = this.ids.length << 1;
      this.ids = growI32(this.ids, next);
      this.keys = growF64(this.keys, next);
    }
    const ids = this.ids, keys = this.keys;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] > key || (keys[p] === key && ids[p] < id)) break;
      ids[i] = ids[p]; keys[i] = keys[p];
      i = p;
    }
    ids[i] = id; keys[i] = key;
  }

  get top(): number {
    return this.keys[0];
  }

  pop(): number {
    const ids = this.ids, keys = this.keys;
    const out = ids[0];
    const n = --this.size;
    if (n > 0) {
      const id = ids[n], key = keys[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && (keys[c + 1] > keys[c] || (keys[c + 1] === keys[c] && ids[c + 1] < ids[c]))) c++;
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
  const par = w.parent, xs = w.x, ys = w.y, zs = w.z;
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = par[i];
    if (p < 0 || !bears[i]) continue;
    bears[p] += bears[i];
    const to = reach[i] + Math.hypot(xs[i] - xs[p], ys[i] - ys[p], zs[i] - zs[p]);
    const eff = strand(i) && !strand(p) ? HANGS * to : to;
    if (eff > reach[p]) reach[p] = eff;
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
  for (let k = 0; k < tw.count; k++) {
    const i = tw.nodeIndex[k];
    bore[i]++;
    const w = 0.6 * tw.scale[k];
    if (w > went[i]) went[i] = w;
  }
  const seq = new Int32Array(s.count);
  for (let i = 0; i < s.count; i++) seq[i] = i;
  carry(seq, s, bore, went, (i) => strand[i] >= 0);
  const nodeState = tree.nodeState;
  const dead = (i: number): boolean => nodeState?.[i] === 2 && !bore[i];
  const trunk = (i: number): boolean => s.order[i] === 0 || s.parent[i] < 0;
  const thick = new Float32Array(s.count);
  for (let i = 0; i < s.count; i++) {
    const r = s.radius[i];
    thick[i] = trunk(i) || !bore[i] ? r : Math.min(r, stout(went[i], tip), 3.2 * tip * bore[i] ** 0.62);
  }
  // (A spruce's boughs and their side shoots are its habit. A bush without a plan has its thick wood stay, but no stem that bears nothing.)
  // (A pine with flat pads has no such boughs, though it keeps its leader in a wood.)
  const boughs = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65 && (!rises || (dna.crownEnvelope ?? 0) > 0), bush = !native.scaffold, least = bush ? 0 : LIMB_LEAST * height * (1 - (1 - KEEPS_WAY) * fullyWeeps(dna));
  const stays = new Uint8Array(s.count);
  for (let i = 0; i < s.count; i++) {
    const keepI = dead(i) || (trunk(i) && !bush) || (bore[i] > 0 && (trunk(i) || (boughs && s.order[i] <= 2) || (planned[i] > 0 && thick[i] >= least)));
    if (keepI) for (let j = i; j >= 0 && !stays[j]; j = s.parent[j]) stays[j] = 1;
  }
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
  try {
  layLimbs({ s, thick, angle: dna.branchAngleDeg, crownRadius, hangs, habit: hangs || boughs, bend: loss ? (BEND - GNARLED * crook) * (1 - loss) + CORNERED * loss : BEND - GNARLED * crook }, stays, wood, bare - 1e-3);

  // Where wood has to come to: the foot of each spray, and of each strand.
  let siteCount = 0;
  for (let k = 0; k < tw.count; k++) if (strand[tw.nodeIndex[k]] < 0) siteCount++;
  for (let i = 0; i < s.count; i++) if (strand[i] === i) siteCount++;
  const sx = new Float64Array(siteCount), sy = new Float64Array(siteCount), sz = new Float64Array(siteCount);
  const sdx = new Float64Array(siteCount), sdy = new Float64Array(siteCount), sdz = new Float64Array(siteCount);
  const of = new Int32Array(siteCount);
  let si = 0;
  for (let k = 0; k < tw.count; k++) if (strand[tw.nodeIndex[k]] < 0) {
    sx[si] = tw.x[k]; sy[si] = tw.y[k]; sz[si] = tw.z[k];
    sdx[si] = tw.dx[k]; sdy[si] = tw.dy[k]; sdz[si] = tw.dz[k];
    of[si++] = k;
  }
  for (let i = 0; i < s.count; i++) if (strand[i] === i) {
    const p = s.parent[i], q = s.parent[p] < 0 ? p : s.parent[p];
    const dx = s.x[p] - s.x[q], dy = s.y[p] - s.y[q], dz = s.z[p] - s.z[q], l = Math.hypot(dx, dy, dz) || 1;
    sx[si] = s.x[p]; sy[si] = s.y[p]; sz[si] = s.z[p];
    sdx[si] = dx / l; sdy[si] = dy / l; sdz[si] = dz / l;
    of[si++] = -1 - i;
  }
  const sites: Sites = { count: siteCount, x: sx, y: sy, z: sz, dx: sdx, dy: sdy, dz: sdz };
  const n = siteCount, narrow = (dna.appressedHabit ?? 0) > 0.3 ? ANGLE_PRESSED : ANGLE_LEAST;
  const branchAngleDeg = dna.branchAngleDeg;
  const angle = (gap: number): number => clamp(branchAngleDeg * (1 + 0.6 * Math.exp(-gap / 0.6)), narrow, ANGLE_MOST);

  // The farthest first, so that the first branches are the long ones and the later spring from them.
  const end = new Int32Array(n).fill(-1);
  const far = new Float64Array(n);
  const seen = new Int32Array(n);
  const lay = (siteIds: ArrayLike<number>, siteLen: number, again = -1): void => {
    const heap = new Heap();
    const curCount = wood.count;
    for (let q = 0; q < siteLen; q++) {
      const k = siteIds[q];
      seen[k] = curCount;
      const g = wood.gap(sx[k], sy[k], sz[k], height);
      far[k] = g;
      heap.push(k, g);
    }
    while (heap.size && heap.top > near) {
      const k = heap.pop(), was = far[k], now = (far[k] = wood.gap(sx[k], sy[k], sz[k], was, seen[k]));
      seen[k] = wood.count;
      if (now <= near) continue;
      // (Wood has come nearer since: it waits its turn.)
      if (now < was && heap.size && now < heap.top) {
        heap.push(k, now);
        continue;
      }
      const j = again >= 0
        ? wood.from(sx[k], sy[k], sz[k], sdx[k], sdy[k], sdz[k], 1.4 * now + 0.3 * fine, angle(now), crownRadius, CROWDED, undefined, again)
        : wood.from(sx[k], sy[k], sz[k], sdx[k], sdy[k], sdz[k], 2.6 * now + 0.6, angle(now), crownRadius);
      if (j < 0) continue;
      end[k] = reachOut(wood, j, sx[k], sy[k], sz[k], sdx[k], sdy[k], sdz[k], 0.002, -1);
    }
  };
  if (bare < own) rungs(wood, sites, crownRadius, clamp(dna.lowerLimbAngleDeg - RUNG_UP, RUNG_ANGLES[0], RUNG_ANGLES[1]), new Random(hashSeed(seed) ^ 0x5d1e88a1), end);
  const allSites = new Int32Array(n);
  for (let k = 0; k < n; k++) allSites[k] = k;
  lay(allSites, n);
  // A long bare way to a spray that other wood has come near since is given up for a short one from there.
  const runScratch: number[] = [];
  for (let k = 0; k < n; k++) {
    const ek = end[k];
    if (ek < 0 || wood.kids[ek].length) continue;
    runScratch.length = 0;
    runScratch.push(ek);
    let L = 0, p = wood.parent[ek];
    for (let i = ek; ; i = p, p = wood.parent[i]) {
      L += wood.long(i);
      if (wood.old[p] !== -1 || wood.kids[p].length > 1) break;
      runScratch.push(p);
    }
    if (L < 0.6) continue;
    for (let r = 0; r < runScratch.length; r++) wood.gone[runScratch[r]] = 1;
    const now = wood.gap(sx[k], sy[k], sz[k], L);
    const j = now < 0.5 * L ? wood.from(sx[k], sy[k], sz[k], sdx[k], sdy[k], sdz[k], 0.62 * L, angle(now), crownRadius) : -1;
    if (j < 0) {
      for (let r = 0; r < runScratch.length; r++) wood.gone[runScratch[r]] = 0;
      continue;
    }
    const top = runScratch[runScratch.length - 1], q = wood.parent[top];
    wood.kids[q].splice(wood.kids[q].indexOf(top), 1);
    end[k] = reachOut(wood, j, sx[k], sy[k], sz[k], sdx[k], sdy[k], sdz[k], 0.002, -1);
  }
  // Every spray and strand springs from the wood by it.
  const foot = new Int32Array(n);
  const angle0 = angle(0);
  const spring = (k: number): void => {
    const tx = sx[k], ty = sy[k], tz = sz[k], tdx = sdx[k], tdy = sdy[k], tdz = sdz[k];
    for (let r = 0.3, j = -1; j < 0; r *= 2) foot[k] = j = wood.from(tx, ty, tz, tdx, tdy, tdz, r, angle0, crownRadius, 0);
  };
  for (let k = 0; k < n; k++) spring(k);
  // What hangs from a long bare wire is laid again from the wood nearest to it, though that came a way round.
  const hasMid = new Uint8Array(n);
  const midX = new Float64Array(n), midY = new Float64Array(n), midZ = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    const k = of[q];
    if (k >= 0) {
      hasMid[q] = 1;
      midX[q] = tw.x[k] + 0.4 * tw.scale[k] * tw.dx[k];
      midY[q] = tw.y[k] + 0.4 * tw.scale[k] * tw.dy[k];
      midZ[q] = tw.z[k] + 0.4 * tw.scale[k] * tw.dz[k];
    }
  }
  unwire(wood, foot, hasMid, midX, midY, midZ, crownRadius, (wireSites, wireLen, detour) => {
    lay(wireSites, wireLen, detour);
    for (let q = 0; q < wireLen; q++) spring(wireSites[q]);
  });
  const load = new Float64Array(n), beyond = new Float64Array(n);
  const firm = dna.weeps ? new Float64Array(n) : undefined;
  for (let q = 0; q < n; q++) {
    const k = of[q];
    load[q] = k >= 0 ? 1 : bore[-1 - k];
    beyond[q] = k >= 0 ? 0.6 * tw.scale[k] : HANGS * went[-1 - k];
    // (All that is on a strand moves with it: one of many leaves holds its place the better.)
    if (firm) firm[q] = k >= 0 ? 1 : Math.sqrt(Math.max(1, bore[-1 - k]));
  }
  const rounds = 9 - 3 * crook - (9 - 3 * crook - CORNER_WIDE) * loss;
  settle(wood, sites, foot, load, beyond, rounds, tip, firm);
  // (A crooked species' twigs are not drawn with a curve.)
  const kink = 0.03 * crook * fine, rng = new Random(hashSeed(seed) ^ 0x3b1f7a55);
  for (let i = 0; i < wood.count; i++) {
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
  } finally {
    wood.near.releaseDense();
  }
}

/**
 * Lays the limbs of the leaves that stand lower than the lowest limb the tree grew (`wood.low`), from the lowest up, round and
 * round the stem. `angle`: how far from upright they leave it (degrees). `end`: the last node of each, for its site.
 */
function rungs(wood: Wood, sites: Sites, crownRadius: number, angle: number, rng: Random, end: Int32Array): void {
  const { x, y, z, height, low, count } = wood, { x: sx, y: sy, z: sz, dx: sdx, dy: sdy, dz: sdz, count: sc } = sites;
  const room = RUNG_ROOM * height, rise = Math.cos((angle * Math.PI) / 180);
  const stem: number[] = [];
  for (let i = 0; i < count; i++) if (wood.stem[i] && wood.open[i] && y[i] < low) stem.push(i);
  if (!stem.length) return;
  let minY = Infinity;
  for (let k = 0; k < sc; k++) if (sy[k] < minY) minY = sy[k];
  let turn = rng.range(0, 2 * Math.PI);
  for (let foot = minY; foot < low; foot += RUNG * height, turn += GOLDEN) {
    let to = -1, most = RUNG_OUT * crownRadius, from = -1, least = Infinity;
    const ct = Math.cos(turn), st = Math.sin(turn);
    for (let k = 0; k < sc; k++) {
      const out = ct * (sx[k] - wood.overX * sy[k]) + st * (sz[k] - wood.overZ * sy[k]);
      if (sy[k] >= foot && sy[k] < foot + 1.5 * RUNG * height && out > most && wood.gap(sx[k], sy[k], sz[k], room) >= room) {
        to = k;
        most = out;
      }
    }
    if (to < 0) continue;
    for (const j of stem) {
      const dy = sy[to] - y[j], L = Math.hypot(sx[to] - x[j], dy, sz[to] - z[j]) || 1e-6, v = L * (1 + 4 * Math.abs(dy / L - rise));
      if (v < least) { least = v; from = j; }
    }
    end[to] = reachOut(wood, from, sx[to], sy[to], sz[to], sdx[to], sdy[to], sdz[to], 0.002, -1);
  }
}

/**
 * The laid branches of a species whose shoots lose their leaders (`loss`) run straight for a piece or a few, turn where a
 * leader died, to one side and then to another, and run straight again. What springs from one goes with it, and an end
 * stays where its spray is. (Most turns are slight and a few are sharp: even ones would make it wind like a worm.)
 */
function corners(wood: Wood, loss: number, rng: Random): void {
  const { x, y, z, old, kids, gone, count: m } = wood, off = new Float64Array(3 * m), far = new Float64Array(m), line = wood.line();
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
  const { y, old, kids, gone, parent, count: m } = wood, off = new Float64Array(m), far = new Float64Array(m), line = wood.line();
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
  const { x, y, z, parent, gone, kids, stem, count: m } = wood, over = CURL_OVER * wood.fine, line = wood.line(), bears = new Float64Array(m);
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
        if (off > most) { most = off; from = a; to = b; }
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
function unwire(
  wood: Wood,
  foot: Int32Array,
  hasAt: Uint8Array,
  atX: Float64Array,
  atY: Float64Array,
  atZ: Float64Array,
  crownRadius: number,
  lay: (sites: Int32Array, len: number, detour: number) => void,
): void {
  const { kids, fine } = wood, by = BY * fine, by2 = by * by, sprays = new Near(by);
  const nSites = foot.length;
  for (let k = 0; k < nSites; k++) if (hasAt[k]) sprays.put(k, atX[k], atY[k], atZ[k]);
  const sprayIds = sprays.entryId, sprayNext = sprays.entryNext;
  let clothedCache = new Uint8Array(Math.max(256, wood.count * 2));
  const clothed = (i: number): boolean => {
    if (i >= clothedCache.length) {
      const next = new Uint8Array(Math.max(i + 1, clothedCache.length << 1));
      next.set(clothedCache);
      clothedCache = next;
    }
    const cached = clothedCache[i];
    if (cached !== 0) return cached === 2;
    const xi = wood.x[i], yi = wood.y[i], zi = wood.z[i];
    const a = Math.floor(xi / by), b = Math.floor(yi / by), c = Math.floor(zi / by);
    // r = 0
    for (let e = sprays.headOf(a, b, c); e >= 0; e = sprayNext[e]) {
      const k = sprayIds[e];
      const dx = atX[k] - xi, dy = atY[k] - yi, dz = atZ[k] - zi;
      if (dx * dx + dy * dy + dz * dz < by2) { clothedCache[i] = 2; return true; }
    }
    // r = 1
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const step = di === 0 && dj === 0 ? 2 : 1;
        for (let dk = -1; dk <= 1; dk += step) {
          for (let e = sprays.headOf(a + di, b + dj, c + dk); e >= 0; e = sprayNext[e]) {
            const k = sprayIds[e];
            const dx = atX[k] - xi, dy = atY[k] - yi, dz = atZ[k] - zi;
            if (dx * dx + dy * dy + dz * dz < by2) { clothedCache[i] = 2; return true; }
          }
        }
      }
    }
    clothedCache[i] = 1;
    return false;
  };
  /** What hangs from every node: a strand counts as enough. */
  const count = (): Float64Array => {
    const bears = new Float64Array(Math.max(256, wood.count * 2)), line = wood.line(), par = wood.parent;
    for (let k = 0; k < nSites; k++) bears[foot[k]] += hasAt[k] ? 1 : FEW;
    for (let q = line.length - 1; q >= 0; q--) {
      const i = line[q], p = par[i];
      if (p >= 0) bears[p] += bears[i];
    }
    return bears;
  };
  const ensureBears = (b: Float64Array, need: number): Float64Array => {
    if (b.length >= need) return b;
    let cap = b.length;
    while (cap < need) cap <<= 1;
    const next = new Float64Array(cap);
    next.set(b);
    return next;
  };
  /** Propagate old `bears` onto any split nodes created in `[beforeLay..wood.count-1]`, then add `wireSites` upward. */
  const applyLaidBears = (b: Float64Array, beforeLay: number, wireSites: Int32Array, wireLen: number): Float64Array => {
    const curCount = wood.count;
    const arr = ensureBears(b, curCount);
    const par = wood.parent;
    for (let j = beforeLay; j < curCount; j++) arr[j] = 0;
    for (let j = beforeLay; j < curCount; j++) {
      const kj = kids[j];
      for (let c = 0; c < kj.length; c++) {
        const ch = kj[c];
        if (ch < beforeLay) {
          const w = arr[ch];
          if (w !== 0) {
            for (let a = j; a >= beforeLay; a = par[a]) arr[a] += w;
          }
        }
      }
    }
    for (let q = 0; q < wireLen; q++) {
      const k = wireSites[q], w = hasAt[k] ? 1 : FEW;
      for (let a = foot[k]; a >= 0; a = par[a]) arr[a] += w;
    }
    return arr;
  };
  const pathBuf: number[] = [];
  /** Of the ways to some sites: the longest bare one to a few sprays (m), and how far over what they may (`IN`, `PAST`) they come back in or go past the middle (of the crown's radius). */
  const worst = (wireSites: Int32Array, wireLen: number, bears: Float64Array): { bare: number; aside: number } => {
    let bare = 0, aside = 0;
    const x = wood.x, y = wood.y, z = wood.z, par = wood.parent, old = wood.old, stem = wood.stem;
    const overX = wood.overX, overZ = wood.overZ;
    for (let s = 0; s < wireLen; s++) {
      const k = wireSites[s];
      pathBuf.length = 0;
      for (let i = foot[k]; i >= 0; i = par[i]) pathBuf.push(i);
      for (let q = pathBuf.length - 1, run = 0, far = 0, fx = 0, fz = 0; q >= 0; q--) {
        const i = pathBuf[q], ax = x[i] - overX * y[i], az = z[i] - overZ * y[i], off = Math.sqrt(ax * ax + az * az);
        if (off > far) { far = off; fx = ax; fz = az; }
        if (stem[i]) continue;
        const a1 = (far - off) / crownRadius - IN;
        const a2 = far > 0.15 * crownRadius ? -(ax * fx + az * fz) / far / crownRadius - PAST : 0;
        if (a1 > aside) aside = a1;
        if (a2 > aside) aside = a2;
        run = old[i] !== -1 || bears[i] >= FEW || clothed(i) ? 0 : run + wood.long(i);
        if (run > bare) bare = run;
      }
    }
    return { bare, aside };
  };
  const wires: number[] = [];
  let bears = count();
  {
    const m = wood.count;
    const bareArr = new Float64Array(m), top = new Int32Array(m).fill(-1), seenTop = new Uint8Array(m);
    const line = wood.line(), par = wood.parent, old = wood.old;
    const bareLim = BARE * fine;
    for (let q = 0; q < line.length; q++) {
      const i = line[q], p = par[i];
      if (p < 0 || old[i] !== -1 || !bears[i] || bears[i] >= FEW || clothed(i)) continue;
      bareArr[i] = bareArr[p] + wood.long(i);
      const t = top[p] >= 0 ? top[p] : i;
      top[i] = t;
      if (bareArr[i] > bareLim && !seenTop[t]) {
        seenTop[t] = 1;
        wires.push(t);
      }
    }
  }
  if (!wires.length) return;
  let inUnder = new Uint8Array(wood.count);
  let underStamp = 0;
  const wireSites = new Int32Array(nSites);
  const stood = new Int32Array(nSites);
  const tries = new Float64Array(AGAIN.length);
  for (let wi = 0; wi < wires.length; wi++) {
    const wire = wires[wi];
    // (With what bears nothing else. A limb that would be left with nothing keeps it.)
    let t = wire;
    while (wood.old[wood.parent[t]] === -1 && bears[wood.parent[t]] <= bears[wire]) t = wood.parent[t];
    const p = wood.parent[t];
    if (wood.gone[t] || bears[p] <= bears[wire]) continue;
    const under: number[] = [t];
    for (let q = 0; q < under.length; q++) {
      const ki = kids[under[q]];
      for (let c = 0; c < ki.length; c++) under.push(ki[c]);
    }
    if (inUnder.length < wood.count) {
      inUnder = new Uint8Array(wood.count * 2);
      underStamp = 0;
    }
    underStamp++;
    if (underStamp === 255) { inUnder.fill(0); underStamp = 1; }
    for (let q = 0; q < under.length; q++) inUnder[under[q]] = underStamp;
    let wireLen = 0;
    for (let k = 0; k < nSites; k++) {
      const fk = foot[k];
      if (fk < inUnder.length && inUnder[fk] === underStamp) {
        wireSites[wireLen] = k;
        stood[wireLen] = fk;
        wireLen++;
      }
    }
    const was = worst(wireSites, wireLen, bears);
    let wireWeight = 0;
    for (let q = 0; q < wireLen; q++) wireWeight += hasAt[wireSites[q]] ? 1 : FEW;
    const place = kids[p].indexOf(t);
    kids[p].splice(place, 1);
    for (let q = 0; q < under.length; q++) wood.gone[under[q]] = 1;
    const parArr = wood.parent;
    for (let a = p; a >= 0; a = parArr[a]) bears[a] -= wireWeight;
    const first = wood.count;
    const crowdSnap = wood.crowd.slice(0, first);
    let best = Infinity, bestIdx = 0;
    for (let ti = 0; ti < AGAIN.length; ti++) {
      const beforeLay = wood.count;
      lay(wireSites, wireLen, AGAIN[ti]);
      bears = applyLaidBears(bears, beforeLay, wireSites, wireLen);
      const now = worst(wireSites, wireLen, bears);
      const curPar = wood.parent;
      for (let q = 0; q < wireLen; q++) {
        const k = wireSites[q], w = hasAt[k] ? 1 : FEW;
        for (let a = foot[k]; a >= 0; a = curPar[a]) bears[a] -= w;
      }
      // (And the new wood goes again, from its ends in. What parted old wood in two stays.)
      for (let more = true; more; ) {
        more = false;
        for (let i = wood.count - 1; i >= first; i--) if (!wood.gone[i] && !kids[i].length) {
          wood.gone[i] = 1;
          more = true;
          const kp = kids[wood.parent[i]];
          kp.splice(kp.indexOf(i), 1);
        }
      }
      wood.crowd.set(crowdSnap, 0);
      for (let q = 0; q < wireLen; q++) foot[wireSites[q]] = stood[q];
      const val = now.aside <= was.aside ? now.bare : Infinity;
      tries[ti] = val;
      if (val < best) { best = val; bestIdx = ti; }
    }
    if (best < was.bare - BETTER * fine) {
      for (let q = 0; q < under.length; q++) bears[under[q]] = 0;
      const beforeLay = wood.count;
      lay(wireSites, wireLen, AGAIN[bestIdx]);
      bears = applyLaidBears(bears, beforeLay, wireSites, wireLen);
    } else {
      for (let q = 0; q < under.length; q++) wood.gone[under[q]] = 0;
      kids[p].splice(place, 0, t);
      const curPar = wood.parent;
      for (let a = p; a >= 0; a = curPar[a]) bears[a] += wireWeight;
    }
  }
}

/** Flat SOA buffer for a limb's way while unfolding and unbending. */
interface WayBuf {
  n: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  r: Float64Array;
  node: Int32Array;
  stem: Uint8Array;
}

/**
 * A limb as it grew may fold back on itself, where its tip died or the light turned it: it is drawn straight across
 * the fold, and across what is left of it, until it folds no more. (Over the top of a tree that weeps it may.)
 */
function unfold(way: WayBuf, over: number, arches: boolean): void {
  const { n, x, y, z, stem } = way;
  let base = 0;
  while (base + 1 < n && stem[base + 1]) base++;
  const at = new Float64Array(n);
  for (let turn = 0; turn < 80; turn++) {
    let most = 0.02 * over, from = -1, to = -1;
    for (let a = base; a < n - 2; a++) {
      const xa = x[a], ya = y[a], za = z[a];
      for (let b = a + 1, L = 0, top = -Infinity; b < n; b++) {
        L += Math.hypot(x[b - 1] - x[b], y[b - 1] - y[b], z[b - 1] - z[b]);
        if (L > over) break;
        const xb = x[b], yb = y[b], zb = z[b];
        const off = L - FOLD * Math.hypot(xa - xb, ya - yb, za - zb);
        const arch = arches && top > (ya > yb ? ya : yb) + 0.1 * L;
        if (off > most && !arch) { most = off; from = a; to = b; }
        if (yb > top) top = yb;
      }
    }
    if (from < 0) return;
    const ax = x[from], ay = y[from], az = z[from];
    const bx = x[to], by = y[to], bz = z[to];
    at[0] = 0;
    for (let k = from + 1; k <= to; k++) {
      at[k - from] = at[k - from - 1] + Math.hypot(x[k - 1] - x[k], y[k - 1] - y[k], z[k - 1] - z[k]);
    }
    const total = at[to - from];
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    for (let k = from + 1; k < to; k++) {
      const t = at[k - from] / total;
      x[k] = ax + t * dx;
      y[k] = ay + t * dy;
      z[k] = az + t * dz;
    }
  }
}

/**
 * Makes thick wood bend no more sharply than round a circle of `least` times its own radius: a corner of it is cut, over
 * as much of it on both sides as that takes. (Thin wood turns within its own piece as it likes.)
 */
function unbend(way: WayBuf, least: number): void {
  const { n, x, y, z, r, stem } = way;
  for (let sweep = 0, most = Infinity; sweep < UNBENDS && most > UNBENT; sweep++) {
    most = 0;
    const odd = sweep & 1;
    for (let q = 1; q < n - 1; q++) {
      // (From the one end and from the other, so that a corner is cut evenly.)
      const k = odd ? n - 1 - q : q;
      if (stem[k]) continue;
      const ax = x[k - 1], ay = y[k - 1], az = z[k - 1];
      const ox = x[k], oy = y[k], oz = z[k];
      const bx = x[k + 1], by = y[k + 1], bz = z[k + 1];
      const ux = ox - ax, uy = oy - ay, uz = oz - az;
      const vx = bx - ox, vy = by - oy, vz = bz - oz;
      const l = Math.hypot(ux, uy, uz), m = Math.hypot(vx, vy, vz);
      if (l < 1e-6 || m < 1e-6) continue;
      const cos = (ux * vx + uy * vy + uz * vz) / (l * m || 1);
      const turn = (((Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI) * Math.PI) / 180;
      const may = (0.5 * (l + m)) / (least * r[k]);
      if (turn <= may) continue;
      if (turn - may > most) most = turn - may;
      const t = l / (l + m), f = 1 - (0.8 * may) / turn;
      x[k] = ox + f * (ax + t * (bx - ax) - ox);
      y[k] = oy + f * (ay + t * (by - ay) - oy);
      z[k] = oz + f * (az + t * (bz - az) - oz);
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
  const at = new Int32Array(s.count).fill(-1);
  const kids: number[][] = new Array(s.count);
  for (let i = 0; i < s.count; i++) kids[i] = [];
  const heap = new Heap(), stem = (i: number): boolean => s.order[i] === 0, cut = new Uint8Array(s.count);
  for (let i = 0; i < s.count; i++) {
    if (!stays[i]) continue;
    if (s.parent[i] >= 0) kids[s.parent[i]].push(i);
    else heap.push(i, Infinity);
  }
  let wayCap = 128;
  const way: WayBuf = {
    n: 0,
    x: new Float64Array(wayCap),
    y: new Float64Array(wayCap),
    z: new Float64Array(wayCap),
    r: new Float64Array(wayCap),
    node: new Int32Array(wayCap),
    stem: new Uint8Array(wayCap),
  };
  const pushWay = (x: number, y: number, z: number, r: number, node: number, isStem: number): void => {
    const idx = way.n++;
    if (idx >= wayCap) {
      wayCap <<= 1;
      way.x = growF64(way.x, wayCap);
      way.y = growF64(way.y, wayCap);
      way.z = growF64(way.z, wayCap);
      way.r = growF64(way.r, wayCap);
      way.node = growI32(way.node, wayCap);
      way.stem = growU8(way.stem, wayCap);
    }
    way.x[idx] = x; way.y[idx] = y; way.z[idx] = z; way.r[idx] = r; way.node[idx] = node; way.stem[idx] = isStem;
  };
  while (heap.size) {
    // One limb, as its thickest wood goes on.
    const run = [heap.pop()];
    for (let i = run[0]; ; run.push(i)) {
      let main = -1;
      const ki = kids[i];
      for (let c = 0; c < ki.length; c++) {
        const ch = ki[c];
        if (main < 0 || (stem(ch) && !stem(main)) || (stem(ch) === stem(main) && thick[ch] > thick[main])) main = ch;
      }
      if (main < 0) break;
      i = main;
    }
    const i = run[0], p = s.parent[i];
    let q = p < 0 ? wood.add(s.x[i], s.y[i], s.z[i], -1, thick[i], i, false, true) : at[p], first = 0;
    if (p < 0) {
      at[i] = q;
      first = 1;
    } else if (!stem(i) && !stem(p)) {
      const now = leanOn(tree, run, wood, q, cut[i] === 1);
      if (!now) continue;
      // (What left the first of it leaves the new way at the same share.)
      for (let k = 0; k < now.length; k++) at[run[k]] = now[k];
      first = now.length;
      if (first) q = now[first - 1];
    }
    if (p >= 0 && !first && wood.kids[q].length) wood.leaves(q);
    // The rest of it in pieces, its folds drawn out.
    way.n = 0;
    pushWay(wood.x[q], wood.y[q], wood.z[q], 0, -1, 1);
    for (let c = first; c < run.length; c++) {
      const ri = run[c], rp = s.parent[ri], isTrunk = stem(ri);
      const prev = way.n - 1;
      const wx0 = way.x[prev], wy0 = way.y[prev], wz0 = way.z[prev];
      const dx = s.x[ri] - wx0, dy = s.y[ri] - wy0, dz = s.z[ri] - wz0;
      // (A stem's own pieces do, but for where it gets limbs it had not.)
      const piece = isTrunk ? (Math.max(wy0, s.y[ri]) > bare && Math.min(wy0, s.y[ri]) < wood.low ? RUNG_PIECE : Infinity) : STEP;
      const m = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / (piece * wood.fine)));
      const r = !isTrunk && stem(rp) ? Math.min(thick[rp], 1.15 * thick[ri]) : thick[rp];
      const dr = thick[ri] - r;
      const trunkFlag = isTrunk ? 1 : 0;
      for (let k = 1; k <= m; k++) {
        const t = k / m;
        pushWay(wx0 + t * dx, wy0 + t * dy, wz0 + t * dz, r + t * dr, k === m ? ri : -2, trunkFlag);
      }
    }
    unfold(way, FOLD_OVER * wood.fine, hangs);
    unbend(way, tree.bend);
    const swing = habit ? way.n - 1 : swingsAt(way, wood, q), last = Math.min(swing, hangsAt(way, wood, q));
    for (let k = 1; k <= last; k++) {
      const wy = way.y[k], node = way.node[k], isTrunk = way.stem[k] === 1;
      q = wood.add(way.x[k], wy, way.z[k], q, way.r[k], node, !isTrunk || wy >= bare, isTrunk);
      if (node >= 0) at[node] = q;
    }
    // (What leaves it, and what went on from its end.)
    for (let c = 0; c < run.length && at[run[c]] >= 0; c++) {
      const ki = kids[run[c]];
      const nextRun = c + 1 < run.length ? run[c + 1] : -1;
      for (let j = 0; j < ki.length; j++) {
        const k = ki[j];
        if (k !== nextRun) heap.push(k, stem(k) ? 100 + thick[k] : thick[k]);
        // (What hung goes, and its sprays get other wood.)
        else if (at[k] < 0 && last === swing) {
          cut[k] = 1;
          heap.push(k, thick[k]);
        }
      }
    }
  }
}

/** Where a limb's way (from node `q` of the wood) turns down to hang (`CANE`): the node to end it at, or its end. */
function hangsAt(way: WayBuf, wood: Wood, q: number): number {
  const { n, x, y, z, stem } = way, end = n - 1;
  const rise = (a: number, b: number): number => (y[b] - y[a]) / (Math.hypot(x[b] - x[a], y[b] - y[a], z[b] - z[a]) || 1);
  if (wood.droops === Infinity) return end;
  for (let k = 1, crest = wood.crest[q]; k <= end; k++) {
    crest = stem[k] ? y[k] : Math.max(crest, y[k]);
    if (crest - y[k] <= CANE * wood.height) continue;
    let a = k;
    for (let L = 0; a > 0 && L < 0.5 * SWING * wood.fine; a--) L += Math.hypot(x[a] - x[a - 1], y[a] - y[a - 1], z[a] - z[a - 1]);
    if (rise(a, k) > -HANGS_DOWN) continue;
    let last = k;
    while (last > 1 && !stem[last] && rise(last - 1, last) < -LEVEL) last--;
    return last;
  }
  return end;
}

/** Where a limb's way (from node `q` of the wood) first swings back on itself, by more than `SWUNG` degrees: the node to end it at, or its end. */
function swingsAt(way: WayBuf, wood: Wood, q: number): number {
  const { n, x, y, z, node, stem } = way, far = SWING * wood.fine;
  const on = new Float64Array(n);
  for (let k = 1; k < n; k++) on[k] = on[k - 1] + Math.hypot(x[k] - x[k - 1], y[k] - y[k - 1], z[k] - z[k - 1]);
  let most = SWUNG, at = -1;
  for (let k = 1; k < n - 1; k++) {
    if (stem[k] || node[k] < 0) continue;
    let a = k, b = k;
    while (a > 0 && on[k] - on[a] < far) a--;
    while (b < n - 1 && on[b] - on[k] < far) b++;
    // (Its way before this may be the wood's it leaves.)
    let fx = x[a], fy = y[a], fz = z[a];
    if (a === 0) {
      let j = q;
      for (let L = on[k]; L < far && wood.parent[j] >= 0 && !wood.stem[wood.parent[j]]; j = wood.parent[j]) L += wood.long(j);
      fx = wood.x[j]; fy = wood.y[j]; fz = wood.z[j];
    }
    const turn = swung(x[k] - fx, y[k] - fy, z[k] - fz, x[b] - x[k], y[b] - y[k], z[b] - z[k], OVER);
    if (turn > most) { most = turn; at = k; }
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
  const own = new Set<number>();
  const way = new Float64Array(run.length);
  for (let a = q; a >= 0 && !wood.stem[a]; a = wood.parent[a]) own.add(a);
  for (let k = 0; k < run.length; k++) {
    const i = run[k], p = s.parent[i];
    way[k] = (k > 0 ? way[k - 1] : 0) + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
  }
  const past = (L: number): number => {
    for (let k = 0; k < run.length; k++) if (way[k] >= L) return k;
    return last;
  };
  for (let L = whole, c = -1; c < last && L <= Math.max(whole, RELAID * wood.fine); L *= 1.6) {
    c = past(L);
    const e = run[c], g = run[past(way[c] + 0.5 * whole)], f = g === e ? s.parent[e] : e;
    const dx = s.x[g] - s.x[f], dy = s.y[g] - s.y[f], dz = s.z[g] - s.z[f], l = Math.hypot(dx, dy, dz) || 1;
    const tx = s.x[e], ty = s.y[e], tz = s.z[e], tdx = dx / l, tdy = dy / l, tdz = dz / l;
    const minRad = 0.9 * thick[e];
    // On its own limb, a thin one on another by it if need be, from wood no thinner, and only where it then runs on without another corner.
    for (let pass = 0; pass < (slender ? 2 : 1); pass++) {
      const useOwn = pass === 0;
      const j = wood.from(tx, ty, tz, tdx, tdy, tdz, 2 * whole + L, angle, crownRadius, 0, (a) => (useOwn ? own.has(a) : !wood.stem[a]) && wood.radius[a] >= minRad);
      if (j < 0) continue;
      const x = tx - wood.x[j], y = ty - wood.y[j], z = tz - wood.z[j];
      const off = between(x, y, z, wood.wx[j], wood.wy[j], wood.wz[j]), comes = between(x, y, z, dx, dy, dz);
      if (off >= 75 || off >= Math.max(turned, swung) || comes >= (slender ? 70 : 50)) continue;
      if (!habit && back(s, run, wood, j, far, Infinity, OVER) > SWUNG) continue;
      const now: number[] = [];
      for (let a = reachOut(wood, j, tx, ty, tz, tdx, tdy, tdz, thick[e], e); a !== j; a = wood.parent[a]) now.push(a);
      now.reverse();
      const res: number[] = new Array(c + 1);
      for (let k = 0; k <= c; k++) res[k] = now[clamp(Math.round((way[k] / way[c]) * now.length) - 1, 0, now.length - 1)];
      return res;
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
  const xq = x[q], yq = y[q], zq = z[q];
  let a = q, b = 0, L = 0;
  for (; wood.parent[a] >= 0 && L < far && (stem || !wood.stem[wood.parent[a]]); a = wood.parent[a]) L += wood.long(a);
  if (!stem && L < 0.4 * wood.fine) return 0;
  let rb = run[b], bx = s.x[rb] - xq, by = s.y[rb] - yq, bz = s.z[rb] - zq;
  while (b < run.length - 1 && Math.hypot(bx, by, bz) < on) {
    b++;
    rb = run[b];
    bx = s.x[rb] - xq; by = s.y[rb] - yq; bz = s.z[rb] - zq;
  }
  return swung(xq - x[a], yq - y[a], zq - z[a], bx, by, bz, over);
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
function reachOut(wood: Wood, j: number, tx: number, ty: number, tz: number, tdx: number, tdy: number, tdz: number, radius: number, old: number): number {
  const fx = wood.x[j], fy = wood.y[j], fz = wood.z[j];
  const cx = tx - fx, cy = ty - fy, cz = tz - fz;
  const L = Math.hypot(cx, cy, cz) || 1e-6;
  const wayX = cx / L, wayY = cy / L, wayZ = cz / L;
  const e0 = wayX + 0.55 * tdx, e1 = wayY + 0.55 * tdy, e2 = wayZ + 0.55 * tdz;
  const eL = Math.hypot(e0, e1, e2) || 1;
  const endX = e0 / eL, endY = e1 / eL, endZ = e2 / eL;
  const across = wayX * endX + wayY * endY + wayZ * endZ;
  const bent = 0.25 * Math.min(1, L / 1.5);
  const s0 = 2 * across * wayX - endX + bent * wood.wx[j];
  const s1 = 2 * across * wayY - endY + bent * wood.wy[j];
  const s2 = 2 * across * wayZ - endZ + bent * wood.wz[j];
  const sL = Math.hypot(s0, s1, s2) || 1;
  const startX = s0 / sL, startY = s1 / sL, startZ = s2 / sL;
  wood.leaves(j);
  const steps = Math.max(1, Math.ceil(L / (STEP * wood.fine) - 0.35)), thick = old >= 0 ? Math.min(wood.radius[j], 1.15 * radius) : radius;
  const dr = radius - thick;
  let i = j;
  for (let q = 1; q <= steps; q++) {
    const t = q / steps, h1 = t * (1 - t) * (1 - t), h2 = t * t * (t - 1), h = t * t * (3 - 2 * t);
    const px = fx + h * cx + L * (h1 * startX + h2 * endX);
    const py = fy + h * cy + L * (h1 * startY + h2 * endY);
    const pz = fz + h * cz + L * (h1 * startZ + h2 * endZ);
    i = wood.add(px, py, pz, i, thick + t * dr, old < 0 ? -1 : q === steps ? old : -2);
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
function settle(wood: Wood, site: Sites, foot: Int32Array, load: Float64Array, beyond: Float64Array, rounds: number, tip: number, firm?: Float64Array): void {
  const m = wood.count, { x, y, z, parent, old, stem, kids } = wood;
  const bears = new Float64Array(m), holds = new Float64Array(m), reach = new Float64Array(m);
  for (let k = 0; k < foot.length; k++) {
    const j = foot[k];
    bears[j] += load[k];
    holds[j] += firm ? firm[k] : 1;
    if (beyond[k] > reach[j]) reach[j] = beyond[k];
  }
  const line = wood.line();
  carry(line, wood, bears, reach, () => false);
  const pull = thickness(wood, line, bears, reach, tip, (i) => stem[i] === 1);
  for (let i = 0; i < m; i++) pull[i] = pull[i] ** PULL;
  // (Where its sprays hold each node: an end where they stood, and the wood on the way half as near to that.)
  const ox = new Float64Array(m), oy = new Float64Array(m), oz = new Float64Array(m);
  const isEnd = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const ki = kids[i];
    let any = false;
    for (let c = 0; c < ki.length; c++) if (bears[ki[c]] > 0) { any = true; break; }
    isEnd[i] = any ? 0 : 1;
  }
  const sx = site.x, sy = site.y, sz = site.z;
  for (let k = 0; k < foot.length; k++) {
    const j = foot[k], near = isEnd[j] ? 1 : 0.5, hj = firm ? holds[j] / firm[k] : holds[j];
    ox[j] += (x[j] + near * (sx[k] - x[j])) / hj;
    oy[j] += (y[j] + near * (sy[k] - y[j])) / hj;
    oz[j] += (z[j] + near * (sz[k] - z[j])) / hj;
  }
  // (How far a limb goes on from each node: its end gives way to the branches that take over from it.)
  const goes = new Float64Array(m);
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = parent[i];
    if (p >= 0 && old[i] !== -1) {
      const g = goes[i] + wood.long(i);
      if (g > goes[p]) goes[p] = g;
    }
  }
  const free = new Int32Array(line.length), hold = new Float64Array(line.length);
  const upX = new Float64Array(m), upY = new Float64Array(m), upZ = new Float64Array(m);
  let freeLen = 0;
  const holdPull = HOLD ** PULL, stepFine = STEP * wood.fine;
  for (let q = 0; q < line.length; q++) {
    const i = line[q], pi = parent[i];
    if (pi < 0 || !bears[i] || (stem[i] && (wood.radius[i] > 0.05 || parent[pi] < 0))) continue;
    let own = holds[i] * (isEnd[i] ? HOLD_END : 1) * holdPull, limb = 0;
    if (stem[i]) {
      const ki = kids[i];
      let k = i;
      for (let c = 0; c < ki.length; c++) if (stem[ki[c]]) { k = ki[c]; break; }
      const l = Math.hypot(x[k] - x[pi], y[k] - y[pi], z[k] - z[pi]) || 1;
      upX[i] = (x[k] - x[pi]) / l;
      upY[i] = (y[k] - y[pi]) / l;
      upZ[i] = (z[k] - z[pi]) / l;
    }
    if (old[i] !== -1) {
      // (A limb rounds its corners over some of its own thicknesses, a crooked species' over fewer.)
      const wide = clamp(rounds * wood.radius[i], Math.min(0.3, 0.05 * rounds), 1.1);
      limb = 2 * pull[i] * (stepFine / wide) ** 2 * (stem[i] ? 1 : Math.min(1, goes[i]) ** 2);
      own += limb;
    }
    // (And a limb its own place.)
    const t = own ? limb / own : 0;
    ox[i] += t * (x[i] - ox[i]); oy[i] += t * (y[i] - oy[i]); oz[i] += t * (z[i] - oz[i]);
    free[freeLen] = i;
    hold[freeLen] = own;
    freeLen++;
  }
  // Flatten live bearing children of `free` nodes into CSR for zero-pointer-chase relaxation sweeps.
  const kOff = new Int32Array(freeLen + 1);
  let totalBearKids = 0;
  for (let q = 0; q < freeLen; q++) {
    const ki = kids[free[q]];
    for (let j = 0; j < ki.length; j++) if (bears[ki[j]]) totalBearKids++;
    kOff[q + 1] = totalBearKids;
  }
  const kList = new Int32Array(totalBearKids);
  for (let q = 0, w = 0; q < freeLen; q++) {
    const ki = kids[free[q]];
    for (let j = 0; j < ki.length; j++) {
      const k = ki[j];
      if (bears[k]) kList[w++] = k;
    }
  }
  for (let sweep = 0; sweep < 14; sweep++) {
    const fwd = (sweep & 1) !== 0;
    for (let q = 0; q < freeLen; q++) {
      const idx = fwd ? q : freeLen - 1 - q;
      const i = free[idx], own = hold[idx], p = parent[i], pi = pull[i];
      let w = pi + own, a = pi * x[p] + own * ox[i], b = pi * y[p] + own * oy[i], c = pi * z[p] + own * oz[i];
      for (let j = kOff[idx], jEnd = kOff[idx + 1]; j < jEnd; j++) {
        const k = kList[j], pk = pull[k];
        w += pk; a += pk * x[k]; b += pk * y[k]; c += pk * z[k];
      }
      const dx = a / w - x[i], dy = b / w - y[i], dz = c / w - z[i];
      if (stem[i]) {
        const ux = upX[i], uy = upY[i], uz = upZ[i];
        const along = dx * ux + dy * uy + dz * uz;
        x[i] += 0.6 * (dx - along * ux); y[i] += 0.6 * (dy - along * uy); z[i] += 0.6 * (dz - along * uz);
      } else {
        x[i] += 0.6 * dx; y[i] += 0.6 * dy; z[i] += 0.6 * dz;
      }
    }
  }
}

/**
 * How thick wood is by what it bears (`bears`) and how far that reaches: what is laid as thick as a branch of this tree
 * grows for it, a limb as it grew but for an end that carries less than it did. From the ends in, a branch is no thinner
 * than what goes on from it, and a limb not much thicker than all that does. `keeps`: wood that stays as it is. A bush
 * (`wood.bush`) has no trunk: see `tapered`.
 */
function thickness(wood: Wood, line: Int32Array, bears: Float64Array, reach: Float64Array, tip: number, keeps: (i: number) => boolean): Float64Array {
  if (wood.bush) return tapered(wood, line, bears, reach, tip);
  const m = wood.count, { stem, old, kids } = wood, wRad = wood.radius;
  // (Its stem says how the wood of this tree thickens with what it bears: as a power of the sprays.)
  const powers: number[] = [];
  for (let i = 0; i < m; i++) if (stem[i] && bears[i] > 20) powers.push(Math.log(wRad[i] / tip) / Math.log(bears[i]));
  const own = powers.length ? powers.sort((a, b) => a - b)[powers.length >> 1] : 0.6, power = clamp(own, 0.42, 0.62);
  const radius = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const bi = bears[i] > 1 ? bears[i] : 1;
    if (old[i] === -1) {
      // (One that reaches far and bears little is more slender than so long a branch would be with all it could bear.)
      const r = tip * bi ** power, long = strong(reach[i]);
      radius[i] = Math.min(r < long ? r ** LIGHT * long ** (1 - LIGHT) : r, slim(reach[i], tip));
    } else if (keeps(i) || !bears[i]) {
      radius[i] = wRad[i];
    } else {
      // (A limb that carries next to nothing now is thin, but no wire.)
      radius[i] = Math.max(reach[i] / WIRE, Math.min(clamp(wRad[i], LEANEST * (tip * bi ** power), STOUTEST * (tip * bi ** own)), stout(reach[i], tip)));
    }
  }
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q];
    if (!bears[i] || keeps(i)) continue;
    let most = 0, all = 0, on = 0;
    const ki = kids[i];
    for (let j = 0; j < ki.length; j++) {
      const c = ki[j];
      if (!bears[c]) continue;
      if (radius[c] > most) most = radius[c];
      const v = radius[c] + TAPER * wood.long(c);
      all += v * v;
      on++;
    }
    if (!on) radius[i] = Math.min(radius[i], ENDS * tip);
    else if (old[i] === -1) radius[i] = Math.max(radius[i], most);
    else radius[i] = Math.min(radius[i], (on > 1 ? 1.2 : 1) * Math.sqrt(all));
  }
  return radius;
}

/**
 * How thick a bush's wood is: every stem, with all that divides from it, thins to its ends without a step. It is as thick as
 * it grew up to the height a stem is measured at (`wood.breast`).
 */
function tapered(wood: Wood, line: Int32Array, bears: Float64Array, reach: Float64Array, tip: number): Float64Array {
  const m = wood.count, radius = wood.radius.slice(0, m), from = new Int32Array(m), forks = new Float64Array(m), thins = new Float64Array(m);
  for (let q = 0; q < line.length; q++) {
    const i = line[q], p = wood.parent[i];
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
function finish(tree: GrownTree, native: CambiumNativeData, wood: Wood, strand: Int32Array, of: Int32Array, foot: Int32Array, tip: number, loss: number, arcs: boolean, hair: number): GrownTree {
  const s = tree.skeleton, t = native.twigs;
  // The strands hang from it as they did.
  const on = new Int32Array(t.count).fill(-1), shift = new Float32Array(3 * t.count), hung = new Int32Array(s.count).fill(-1);
  for (let q = 0; q < of.length; q++) {
    const k = of[q];
    if (k >= 0) on[k] = foot[q];
    else hung[-1 - k] = foot[q];
  }
  const placed = new Int32Array(s.count).fill(-1), move = new Map<number, [number, number, number]>(), bends = new Map<number, [number, number, number]>(), from = new Float64Array(arcs ? s.count : 0);
  /** Where a node of a strand that bends in one arc comes to: the strand sets out the way the wood goes that it is on now, and comes back to where it grew. */
  const bent = (i: number, m: readonly number[]): [number, number, number] => {
    const r = strand[i], p = s.parent[i], root = s.parent[r], onNode = hung[r], q = wood.parent[onNode], l = Math.hypot(s.x[r] - s.x[root], s.y[r] - s.y[root], s.z[r] - s.z[root]) || 1;
    from[i] = (r === i ? 0 : from[p]) + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    const at: [number, number, number] = [s.x[i] + m[0], s.y[i] + m[1], s.z[i] + m[2]];
    if (q < 0 || wood.stem[onNode]) return at;
    const long = Math.hypot(wood.x[onNode] - wood.x[q], wood.y[onNode] - wood.y[q], wood.z[onNode] - wood.z[q]) || 1, by = SETS_OUT * from[i] * Math.exp(-from[i] / COMES_ROUND);
    at[0] += by * ((wood.x[onNode] - wood.x[q]) / long - (s.x[r] - s.x[root]) / l);
    at[1] += by * ((wood.y[onNode] - wood.y[q]) / long - (s.y[r] - s.y[root]) / l);
    at[2] += by * ((wood.z[onNode] - wood.z[q]) / long - (s.z[r] - s.z[root]) / l);
    return at;
  };
  for (let i = 0; i < s.count; i++) if (strand[i] >= 0) {
    const r = strand[i], j = hung[r], p = s.parent[r];
    let m = move.get(r);
    if (!m) {
      m = [wood.x[j] - s.x[p], wood.y[j] - s.y[p], wood.z[j] - s.z[p]];
      move.set(r, m);
    }
    const at = arcs ? bent(i, m) : [s.x[i] + m[0], s.y[i] + m[1], s.z[i] + m[2]];
    if (arcs) bends.set(i, [at[0] - s.x[i], at[1] - s.y[i], at[2] - s.z[i]]);
    placed[i] = wood.add(at[0], at[1], at[2], i === r ? j : placed[s.parent[i]], s.radius[i], i, false);
  }
  for (let k = 0; k < t.count; k++) if (on[k] < 0) {
    const i = t.nodeIndex[k], m = arcs ? bends.get(i)! : move.get(strand[i])!;
    on[k] = placed[i];
    shift[3 * k] = m[0]; shift[3 * k + 1] = m[1]; shift[3 * k + 2] = m[2];
  }
  const m = wood.count, line = wood.line();
  // What each length bears, and how far its farthest end is: both ask for thickness.
  const bears = new Float64Array(m), reach = new Float64Array(m);
  const hanging = (i: number): boolean => wood.old[i] >= 0 && strand[wood.old[i]] >= 0;
  for (let k = 0; k < on.length; k++) {
    const j = on[k];
    bears[j]++;
    const w = 0.6 * t.scale[k];
    if (w > reach[j]) reach[j] = w;
  }
  carry(line, wood, bears, reach, hanging);
  const nodeState = tree.nodeState;
  const stem = (i: number): boolean => wood.stem[i] === 1;
  const dead = (i: number): boolean => !bears[i] && wood.old[i] >= 0 && nodeState?.[wood.old[i]] === 2;
  const radius = thickness(wood, line, bears, reach, tip, (i) => stem(i) || hanging(i));
  // (What hangs from an old tree is as thin as a hair at its end, and little thicker where it sets out.)
  if (hair) for (let i = 0; i < m; i++) if (hanging(i)) radius[i] = Math.min(radius[i], radius[i] + (HAIR + HAIR_GAINS * reach[i] - radius[i]) * hair);
  // From the stem out: no wood is thicker than what it leaves, and what goes on comes down to its own thickness over a short way,
  // so that no limb ends in a blunt stub with a twig on it.
  const coneFine = CONE * wood.fine;
  for (let q = 0; q < line.length; q++) {
    const p = line[q], kp = wood.kids[p];
    let main = -1, side = 0;
    for (let j = 0; j < kp.length; j++) {
      const c = kp[j];
      if (bears[c] || !stem(c)) radius[c] = Math.min(radius[c], (bears[c] ? 1 : 0.7) * radius[p]);
      if (!bears[c]) continue;
      if (main < 0 || radius[c] > radius[main]) main = c;
      side += radius[c] * radius[c];
    }
    if (main < 0 || stem(main) || hanging(main)) continue;
    let mainHasBearingKid = false;
    const km = wood.kids[main];
    for (let j = 0; j < km.length; j++) if (bears[km[j]] > 0) { mainHasBearingKid = true; break; }
    if (!mainHasBearingKid) continue;
    const left = Math.sqrt(Math.max(0, radius[p] * radius[p] - side + radius[main] * radius[main])) - radius[main];
    if (left > 0 && (!stem(p) || !native.scaffold)) radius[main] += left * Math.exp(-wood.long(main) / coneFine);
  }
  // What bears something stays, and the stems of a tree with a plan, and a dead stub where the wood it is on does.
  const hasScaffold = !!native.scaffold;
  const stays = (i: number): boolean => bears[i] > 0 || wood.parent[i] < 0 || (stem(i) && hasScaffold);
  const stub = (i: number): boolean => stays(i) || ((dead(i) || wood.old[i] === -2) && stub(wood.parent[i]));
  const lives = new Uint8Array(m);
  for (let q = line.length - 1; q >= 0; q--) {
    const i = line[q], p = wood.parent[i];
    if (stays(i) || (dead(i) && stub(i))) lives[i] = 1;
    if (p >= 0 && lives[i]) lives[p] = 1;
  }
  // Nodes that lie on the line of their neighbours go; a spray on one hangs from the piece it was on.
  const holds = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    if (stem(i) || wood.parent[i] < 0) { holds[i] = 1; continue; }
    let lc = 0;
    const ki = wood.kids[i];
    for (let j = 0; j < ki.length; j++) if (lives[ki[j]]) lc++;
    if (lc !== 1) holds[i] = 1;
  }
  const index = new Int32Array(m).fill(-1), part = new Float32Array(m).fill(1);
  const used = new Int32Array(m), parentOf = new Int32Array(m);
  let count = 0;
  const runBuf: number[] = [];
  for (let li = 0; li < line.length; li++) {
    const i = line[li];
    if (!lives[i] || !holds[i]) continue;
    // The run up to it, thinned to the corners it needs.
    runBuf.length = 0;
    runBuf.push(i);
    let p = wood.parent[i];
    while (p >= 0 && !holds[p]) { runBuf.push(p); p = wood.parent[p]; }
    if (p >= 0) runBuf.push(p);
    runBuf.reverse();
    const pick = p >= 0 ? (!arcs ? thin(wood, runBuf, radius) : hanging(i) ? thin(wood, runBuf, radius, ARC_STRAY, ARC_PIECE, GAUGE) : thin(wood, runBuf, radius, TWIGS_STRAY, PIECE, GAUGE)) : runBuf;
    let q = p >= 0 ? index[p] : -1;
    for (let pi = 0; pi < pick.length; pi++) {
      const j = pick[pi];
      if (j !== p) { index[j] = count; used[count] = j; parentOf[count] = q; q = count++; }
    }
    for (let a = 0, c = 0; c < runBuf.length; c++) {
      const rc = runBuf[c];
      if (index[rc] >= 0) { if (rc !== i) a = c; continue; }
      let b = c + 1;
      while (index[runBuf[b]] < 0) b++;
      const g = runBuf[a], h = runBuf[b], j = rc;
      const dx = wood.x[h] - wood.x[g], dy = wood.y[h] - wood.y[g], dz = wood.z[h] - wood.z[g];
      index[j] = -2 - index[h];
      part[j] = clamp(((wood.x[j] - wood.x[g]) * dx + (wood.y[j] - wood.y[g]) * dy + (wood.z[j] - wood.z[g]) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
    }
  }
  const skX = new Float32Array(count), skY = new Float32Array(count), skZ = new Float32Array(count), skR = new Float32Array(count);
  for (let q = 0; q < count; q++) {
    const i = used[q];
    skX[q] = wood.x[i]; skY[q] = wood.y[i]; skZ[q] = wood.z[i]; skR[q] = radius[i];
  }
  const sk: Skeleton = {
    count,
    x: skX,
    y: skY,
    z: skZ,
    radius: skR,
    parent: parentOf.slice(0, count),
    order: new Uint8Array(count),
    limb: new Int32Array(count),
    along: new Float32Array(count),
  };
  // (The branch that goes on from a node: its thickest.)
  const first = new Int32Array(count).fill(-1);
  for (let q = 0; q < count; q++) {
    const p = sk.parent[q];
    if (p >= 0 && (first[p] < 0 || radius[used[q]] > sk.radius[first[p]])) first[p] = q;
  }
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
  for (let q = 0; q < count; q++) {
    const p = sk.parent[q];
    limb[q] = wood.old[used[q]] !== -1 || (p >= 0 && limb[p] && first[p] === q) ? 1 : 0;
  }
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
  const twNodeIndex = new Int32Array(t.count);
  const twBoneT = new Float32Array(t.count);
  for (let k = 0; k < t.count; k++) {
    const j = on[k];
    twNodeIndex[k] = index[j] < 0 ? -2 - index[j] : index[j];
    twBoneT[k] = part[j];
  }
  const twigs = {
    ...copied(t, ["x", "y", "z", "dx", "dy", "dz", "upx", "upy", "upz"]),
    nodeIndex: twNodeIndex,
    boneT: twBoneT,
  };
  for (let k = 0; k < t.count; k++) {
    const e = 0.45 * t.scale[k], j = twNodeIndex[k], g = sk.parent[j] > 0 ? sk.parent[j] : 0, u = twBoneT[k];
    const fx = sk.x[g] + u * (sk.x[j] - sk.x[g]), fy = sk.y[g] + u * (sk.y[j] - sk.y[g]), fz = sk.z[g] + u * (sk.z[j] - sk.z[g]);
    const x = t.x[k] + shift[3 * k] + e * t.dx[k] - fx, y = t.y[k] + shift[3 * k + 1] + e * t.dy[k] - fy, z = t.z[k] + shift[3 * k + 2] + e * t.dz[k] - fz;
    const l = Math.hypot(x, y, z) || 1;
    const dx = x / l, dy = y / l, dz = z / l;
    twigs.x[k] = fx; twigs.y[k] = fy; twigs.z[k] = fz;
    twigs.dx[k] = dx; twigs.dy[k] = dy; twigs.dz[k] = dz;
    const ux = t.upx[k], uy = t.upy[k], uz = t.upz[k];
    const dot = ux * dx + uy * dy + uz * dz;
    const ax = ux - dot * dx, ay = uy - dot * dy, az = uz - dot * dz;
    const al = Math.hypot(ax, ay, az) || 1;
    twigs.upx[k] = ax / al; twigs.upy[k] = ay / al; twigs.upz[k] = az / al;
  }
  // What the old wood knew, from the node of it nearest to each.
  const near = new Near(0.6);
  for (let i = 0; i < s.count; i++) near.put(i, s.x[i], s.y[i], s.z[i]);
  const was = new Int32Array(count);
  for (let q = 0; q < count; q++) {
    const i = used[q];
    was[q] = wood.old[i] >= 0 ? wood.old[i] : closest(near, s, wood.x[i], wood.y[i], wood.z[i]);
  }
  const sun = new Float32Array(4 * count);
  const srcSun = native.nodeSunVis4;
  for (let q = 0; q < count; q++) {
    const j4 = 4 * was[q], q4 = 4 * q;
    sun[q4] = srcSun[j4]; sun[q4 + 1] = srcSun[j4 + 1]; sun[q4 + 2] = srcSun[j4 + 2]; sun[q4 + 3] = srcSun[j4 + 3];
  }
  // A leaf mass goes with the wood that bears its own sprays now, by its end nearer to it, and one with none of that in it goes
  // with the nearest. It keeps to its wood: one that has none in it at all moves up to it.
  const goes = new Int32Array(s.count).fill(-1), now = new Near(0.6);
  for (let k = 0; k < t.count; k++) if (goes[t.nodeIndex[k]] < 0) goes[t.nodeIndex[k]] = twNodeIndex[k];
  for (let q = 0; q < count; q++) now.put(q, sk.x[q], sk.y[q], sk.z[q]);
  const clumps = copied(tree.clumps, ["x", "y", "z", "node"]);
  const cx = clumps.x, cy = clumps.y, cz = clumps.z, cn = clumps.node, cr = clumps.radius;
  for (let i = 0; i < clumps.count; i++) {
    const xi = cx[i], yi = cy[i], zi = cz[i], ri = cr[i];
    const endNode = goes[cn[i]], fromNode = endNode < 0 ? -1 : sk.parent[endNode];
    const dFrom = fromNode < 0 ? Infinity : Math.hypot(sk.x[fromNode] - xi, sk.y[fromNode] - yi, sk.z[fromNode] - zi);
    const dEnd = endNode < 0 ? Infinity : Math.hypot(sk.x[endNode] - xi, sk.y[endNode] - yi, sk.z[endNode] - zi);
    let q = dFrom < dEnd ? fromNode : endNode;
    let d = dFrom < dEnd ? dFrom : dEnd;
    if (d > ri) {
      q = closest(now, sk, xi, yi, zi);
      d = q < 0 ? Infinity : Math.hypot(sk.x[q] - xi, sk.y[q] - yi, sk.z[q] - zi);
    }
    const fac = d > ri ? 1 - (0.9 * ri) / d : 0;
    cx[i] = xi + fac * (sk.x[q] - xi);
    cy[i] = yi + fac * (sk.y[q] - yi);
    cz[i] = zi + fac * (sk.z[q] - zi);
    cn[i] = q;
  }
  const plannedOut = new Uint8Array(count);
  for (let q = 0; q < count; q++) plannedOut[q] = wood.old[used[q]] !== -1 ? 1 : 0;
  let nodeStateOut: Uint8Array | undefined;
  if (nodeState) {
    nodeStateOut = new Uint8Array(count);
    for (let q = 0; q < count; q++) {
      const uq = used[q];
      nodeStateOut[q] = bears[uq] ? 1 : stem(uq) ? nodeState[was[q]] : 2;
    }
  }
  return {
    ...tree,
    skeleton: sk,
    clumps,
    ...(tree.grafts ? { grafts: withSprays(tree.grafts, t, twigs) } : {}),
    ...(nodeStateOut ? { nodeState: nodeStateOut } : {}),
    cambium: { ...native, twigs, nodeSunVis4: sun, planned: plannedOut },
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
    const adx = a.dx[i], ady = a.dy[i], adz = a.dz[i];
    const k = closestDir(near, was, a.x[i], a.y[i], a.z[i], adx, ady, adz);
    out.node[i] = now.nodeIndex[k];
    out.x[i] += now.x[k] - was.x[k]; out.y[i] += now.y[k] - was.y[k]; out.z[i] += now.z[k] - was.z[k];
    const x = adx + now.dx[k] - was.dx[k], y = ady + now.dy[k] - was.dy[k], z = adz + now.dz[k] - was.dz[k], l = Math.hypot(x, y, z) || 1;
    const dx = x / l, dy = y / l, dz = z / l;
    out.dx[i] = dx; out.dy[i] = dy; out.dz[i] = dz;
    const ux = a.ux[i], uy = a.uy[i], uz = a.uz[i];
    const dot = ux * dx + uy * dy + uz * dz;
    const ax = ux - dot * dx, ay = uy - dot * dy, az = uz - dot * dz;
    const al = Math.hypot(ax, ay, az) || 1;
    out.ux[i] = ax / al; out.uy[i] = ay / al; out.uz[i] = az / al;
  }
  return out;
}

/**
 * Of a run of nodes, those it takes to stay near the whole of it, its thickness with it (Ramer, Douglas and Peucker), in
 * pieces that still bend in the wind.
 */
function thin(wood: Wood, run: readonly number[], radius: Float64Array, stray = STRAY, piece = PIECE, gauge = 1): number[] {
  const { x, y, z } = wood, out = [run[0]];
  const pieceLim2 = (piece * wood.fine) ** 2, strayFine = stray * wood.fine, gaugeMin = 0.001 * gauge;
  const walk = (a: number, b: number): void => {
    let worst = 1, at = -1;
    const i = run[a], j = run[b], dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i], l2 = dx * dx + dy * dy + dz * dz || 1e-12;
    const long = l2 > pieceLim2, r = a ? radius[i] : Math.min(radius[i], radius[run[1]]);
    const xi = x[i], yi = y[i], zi = z[i], dr = radius[j] - r;
    for (let c = a + 1; c < b; c++) {
      const k = run[c], u = clamp(((x[k] - xi) * dx + (y[k] - yi) * dy + (z[k] - zi) * dz) / l2, 0, 1);
      const off = Math.hypot(x[k] - xi - u * dx, y[k] - yi - u * dy, z[k] - zi - u * dz), thicker = Math.abs(radius[k] - r - u * dr);
      const rk = radius[k];
      const d = off / Math.max(strayFine, 0.4 * rk) + thicker / Math.max(gaugeMin, 0.2 * rk) + (long ? 2 - 2 * Math.abs(2 * u - 1) : 0);
      if (d > worst) { worst = d; at = c; }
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
export function closest(near: Near, s: Places, x: number, y: number, z: number, off?: (id: number) => number): number {
  let node = 0, least = Infinity, least2 = Infinity;
  const side = near.side, sx = s.x, sy = s.y, sz = s.z;
  const a = Math.floor(x / side), b = Math.floor(y / side), c = Math.floor(z / side);
  const entryId = near.entryId, entryNext = near.entryNext;
  const mask = near.tableMask, used = near.cellUsed;
  const cA = near.cellA, cB = near.cellB, cC = near.cellC, head = near.cellHead;
  for (let r = 0; r < 40 && (r - 1) * side < least; r++) {
    for (let i = -r; i <= r; i++) {
      const ai = a + i, absI = i < 0 ? -i : i;
      const ha = Math.imul(ai, 73856093);
      for (let j = -r; j <= r; j++) {
        const bj = b + j, absJ = j < 0 ? -j : j;
        const hab = ha ^ Math.imul(bj, 19349663);
        const step = absI === r || absJ === r || r === 0 ? 1 : 2 * r;
        for (let k = -r; k <= r; k += step) {
          const ck = c + k;
          let slot = (hab ^ Math.imul(ck, 83492791)) & mask;
          while (used[slot]) {
            if (cA[slot] === ai && cB[slot] === bj && cC[slot] === ck) {
              for (let e = head[slot]; e >= 0; e = entryNext[e]) {
                const id = entryId[e];
                const dx = sx[id] - x, dy = sy[id] - y, dz = sz[id] - z;
                if (!off && dx * dx + dy * dy + dz * dz > least2) continue;
                const v = Math.hypot(dx, dy, dz) + (off ? off(id) : 0);
                if (v < least) { least = v; least2 = v * v * (1 + 1e-12); node = id; }
              }
              break;
            }
            slot = (slot + 1) & mask;
          }
        }
      }
    }
  }
  return node;
}

/** The nearest spray in a grid, with direction-match offset (m). */
function closestDir(near: Near, s: Twigs, x: number, y: number, z: number, adx: number, ady: number, adz: number): number {
  let node = 0, least = Infinity, lim2 = Infinity;
  const side = near.side, sx = s.x, sy = s.y, sz = s.z, sdx = s.dx, sdy = s.dy, sdz = s.dz;
  const a = Math.floor(x / side), b = Math.floor(y / side), c = Math.floor(z / side);
  const entryId = near.entryId, entryNext = near.entryNext;
  const mask = near.tableMask, used = near.cellUsed;
  const cA = near.cellA, cB = near.cellB, cC = near.cellC, head = near.cellHead;
  for (let r = 0; r < 40 && (r - 1) * side < least; r++) {
    for (let i = -r; i <= r; i++) {
      const ai = a + i, absI = i < 0 ? -i : i;
      const ha = Math.imul(ai, 73856093);
      for (let j = -r; j <= r; j++) {
        const bj = b + j, absJ = j < 0 ? -j : j;
        const hab = ha ^ Math.imul(bj, 19349663);
        const step = absI === r || absJ === r || r === 0 ? 1 : 2 * r;
        for (let k = -r; k <= r; k += step) {
          const ck = c + k;
          let slot = (hab ^ Math.imul(ck, 83492791)) & mask;
          while (used[slot]) {
            if (cA[slot] === ai && cB[slot] === bj && cC[slot] === ck) {
              for (let e = head[slot]; e >= 0; e = entryNext[e]) {
                const id = entryId[e];
                const dx = sx[id] - x, dy = sy[id] - y, dz = sz[id] - z;
                if (dx * dx + dy * dy + dz * dz > lim2) continue;
                const v = Math.hypot(dx, dy, dz) + 0.05 * (1 - adx * sdx[id] - ady * sdy[id] - adz * sdz[id]);
                if (v < least) {
                  least = v;
                  const bnd = v + 1e-5;
                  lim2 = bnd > 0 ? bnd * bnd : 0;
                  node = id;
                }
              }
              break;
            }
            slot = (slot + 1) & mask;
          }
        }
      }
    }
  }
  return node;
}
