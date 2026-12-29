// Two twigs plainer than the plain one, made from a bank's own, so that a pack baked before them has them too. The
// sparse one stands between the plain one and the last: half the plain one's leaves, each half as large again in area as
// it needs to cover for its neighbour, and no wood (a needled conifer's: as large as `COVER` says). The few are
// three leaves in ten of the last one's, as far apart as they come and with the area of them all, for a tree so far off
// that a leaf of the last one is a dot. And, where the plain one has no wood of its own (a needled conifer's: its sprays'
// pictures have it), the bare one that stands for it once its needles have fallen: the near one's wood.
//
// Plain arithmetic, no three: the tests read it as it is.

/** Numbers to a corner in the bank of twigs (`buildTwigPrototypeBank`): place and u, turn and v, a leaf's own four. */
const ROW = 12;
/** What a sparse twig's leaf grows by, along and across, to cover for the one beside it that is left out. */
const GROW = Math.SQRT2;
/**
 * How many sprays a needled conifer's sparse twig keeps of its plain one's 32 (twigs.ts, `clothedFronds`): half of
 * them and no more, for a wood is drawn with twice a hundred thousand of these twigs.
 */
const SPRAYS = 16;
/** And how much of the area of them all they have: a clothed twig's lie over one another, and with all of it the few that are kept hid more sky than they all. (A larch's stand apart.) */
const COVER = 0.74, COVER_LARCH = 0.84;
/** How many of the last twig's leaves the few are. */
const FEW = 0.3;

export interface PlainerShoots {
  /** Corners, six to a leaf (a, b, c, a, c, d), one shape after another, each filled up to its slot. */
  verts: Float32Array;
  /** The first corner of each species' first shape. */
  from: Int32Array;
  /** Corners to a shape, by form. */
  slots: number[];
}

/** Where a bank keeps the twigs to start from. */
export interface ShootBank {
  verts: Float32Array;
  /** The first corner of a species' first shape, null where it has none. */
  from: (si: number) => number | null;
  /** Each species' form. */
  formOf: ArrayLike<number>;
  /** Corners to a shape of each form. */
  slots: readonly number[];
  /** How many shapes a species has. */
  shapes: number;
  /** A needled conifer's twigs, whose sprays run all along their wood: 'clothed', or a larch's, bare between its rosettes. */
  needled?: (si: number) => "clothed" | "larch" | false;
}

/** The sparse twigs of a bank's plain ones. */
export function sparseShoots(plain: ShootBank): PlainerShoots {
  // (Two by two: leaves stand by turns left and right of a shoot, and every other one would be all of one side. Grown about
  // its foot: where it flutters least, a corner or the middle of an edge.)
  return chosen(plain, (leaves, si) => {
    const needled = plain.needled?.(si);
    return needled ? spread(plain.verts, leaves, SPRAYS, needled === "larch" ? COVER_LARCH : COVER) : { leaves: leaves.filter((_, i) => i % 4 === 0 || i % 4 === 3), grow: GROW };
  }, (P, k) => {
    const corners = [0, 1, 2, 5], still = Math.min(...corners.map((j) => P[(k + j) * ROW + 11]));
    return corners.filter((j) => P[(k + j) * ROW + 11] <= still + 1e-6);
  });
}

/** The few twigs of a bank's last ones. */
export function fewShoots(last: ShootBank): PlainerShoots {
  return chosen(last, (all) => spread(last.verts, all, Math.max(2, Math.round(all.length * FEW)), 1), () => [0, 1, 2, 5]);
}

/**
 * The bare twigs of the species whose plain ones have no wood: the near ones' wood, a plain one's slot each, so that they
 * are drawn among those. Null where all have their own. (`from`: -1 for a species that has.)
 */
export function bareShoots(near: ShootBank, plain: ShootBank): { verts: Float32Array; from: Int32Array } | null {
  const { formOf, shapes } = plain, from = new Int32Array(formOf.length).fill(-1), found: Float32Array[] = [];
  const isWood = (P: Float32Array, k: number) => P[k * ROW + 8] < 0.5 && span(P, k) >= 1e-12;
  let at = 0;
  for (let si = 0; si < formOf.length; si++) {
    const start = plain.from(si), first = near.from(si), slot = plain.slots[formOf[si]], nearSlot = near.slots[formOf[si]];
    if (start === null || first === null || !plain.needled?.(si)) continue;
    let own = false;
    for (let k = start; k + 2 < start + shapes * slot && !own; k += 3) own = isWood(plain.verts, k);
    if (own) continue;
    const out = new Float32Array(shapes * slot * ROW);
    for (let v = 0; v < shapes; v++) {
      const to = v * slot;
      let n = 0;
      for (let k = first + v * nearSlot; k + 2 < first + (v + 1) * nearSlot && n + 3 <= slot; k += 3) {
        if (!isWood(near.verts, k)) continue;
        out.set(near.verts.subarray(k * ROW, (k + 3) * ROW), (to + n) * ROW);
        n += 3;
      }
      if (n) for (let k = to + n; k < to + slot; k++) out.copyWithin(k * ROW, (to + n - 1) * ROW, (to + n) * ROW);
    }
    from[si] = at;
    at += shapes * slot;
    found.push(out);
  }
  if (!found.length) return null;
  const verts = new Float32Array(at * ROW);
  let cursor = 0;
  for (const f of found) { verts.set(f, cursor); cursor += f.length; }
  return { verts, from };
}

/** `count` of a twig's leaves, as far apart as they come, grown to have `cover` of the area of them all. */
function spread(P: Float32Array, all: number[], count: number, cover: number): { leaves: number[]; grow: number } {
  const middle = all.map((k) => [0, 1, 2].map((i) => (P[k * ROW + i] + P[(k + 2) * ROW + i]) / 2));
  const turn = all.map((k) => square(P, k));
  // (The first the one farthest from the shoot's foot, then each time the one farthest from those there are. Two that
  // cross each other in one place count as apart too: seen along the one, the other is what is left of the shoot.)
  const apart = (i: number, j: number) => Math.hypot(...[0, 1, 2].map((x) => middle[i][x] - middle[j][x])) + 0.4 * (1 - Math.abs([0, 1, 2].reduce((sum, x) => sum + turn[i].n[x] * turn[j].n[x], 0)));
  const want = Math.min(all.length, count), taken: number[] = [];
  while (taken.length < want) {
    let best = -1, most = -1;
    all.forEach((_, i) => {
      if (taken.includes(i)) return;
      const far = taken.length ? Math.min(...taken.map((j) => apart(i, j))) : Math.hypot(...middle[i]);
      if (far > most) { most = far; best = i; }
    });
    taken.push(best);
  }
  const area = (list: number[]) => list.reduce((sum, i) => sum + turn[i].area, 0);
  return { leaves: taken.sort((a, b) => a - b).map((i) => all[i]), grow: Math.sqrt((cover * area(all.map((_, i) => i))) / Math.max(area(taken), 1e-9)) };
}

/** Twigs of some of a bank's leaves, each grown about the middle of the corners `about` names. */
function chosen(bank: ShootBank, pick: (leaves: number[], si: number) => { leaves: number[]; grow: number }, about: (P: Float32Array, k: number) => number[]): PlainerShoots {
  const { verts, from, formOf, slots, shapes } = bank;
  const kept: { si: number; leaves: number[]; grow: number }[] = [];
  const room = slots.map(() => 0), first = new Int32Array(formOf.length);
  for (let si = 0; si < formOf.length; si++) {
    const start = from(si), slot = slots[formOf[si]];
    if (start === null) continue;
    for (let v = 0; v < shapes; v++) {
      const at = start + v * slot, all: number[] = [];
      // (Not its wood, nor the corners that fill a slot up: all in one place.)
      for (let k = 0; k + 5 < slot; k += 6) if (verts[(at + k) * ROW + 8] >= 0.5 && span(verts, at + k) >= 1e-12) all.push(at + k);
      const some = pick(all, si);
      kept.push({ si, ...some });
      room[formOf[si]] = Math.max(room[formOf[si]], some.leaves.length * 6);
    }
  }
  const out = new Float32Array(Math.max(3, kept.reduce((sum, { si }) => sum + room[formOf[si]], 0)) * ROW);
  let at = 0, last = -1;
  for (const { si, leaves, grow } of kept) {
    if (si !== last) first[last = si] = at;
    leaves.forEach((k, i) => grown(verts, k, out, at + i * 6, grow, about(verts, k)));
    const full = at + leaves.length * 6;
    if (leaves.length) for (let k = full; k < at + room[formOf[si]]; k++) out.copyWithin(k * ROW, (full - 1) * ROW, full * ROW);
    at += room[formOf[si]];
  }
  return { verts: out, from: first, slots: room };
}

/** The square of the first side of a corner's triangle. */
function span(P: Float32Array, k: number): number {
  const a = k * ROW, b = a + ROW;
  return (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2;
}

/** A leaf's area, and which way it faces. */
function square(P: Float32Array, k: number): { area: number; n: number[] } {
  const side = (i: number, j: number) => [0, 1, 2].map((x) => P[(k + j) * ROW + x] - P[(k + i) * ROW + x]);
  const over = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const one = over(side(0, 1), side(0, 2)), two = over(side(0, 2), side(0, 5)), long = Math.hypot(...one);
  return { area: (long + Math.hypot(...two)) / 2, n: one.map((x) => x / Math.max(long, 1e-12)) };
}

/** A leaf's six corners, grown about the middle of some of them. */
function grown(P: Float32Array, k: number, out: Float32Array, at: number, by: number, about: number[]): void {
  out.set(P.subarray(k * ROW, (k + 6) * ROW), at * ROW);
  for (let i = 0; i < 3; i++) {
    const f = about.reduce((sum, j) => sum + P[(k + j) * ROW + i], 0) / about.length;
    for (let j = 0; j < 6; j++) out[(at + j) * ROW + i] = f + (P[(k + j) * ROW + i] - f) * by;
  }
}
