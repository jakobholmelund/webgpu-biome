// Which shapes may have a tree on which list this pass, told on the page, before the graphics card counts them.
//
// Every shape of a set brings a draw for each of its parts in each tier, its count written on the card by the
// cull pass (engine.ts `cull`). The page cannot see that count without waiting for the card, so it used to ask
// for them all, in every pass: with two hundred shapes some thousands of draws a frame, most of them of nothing.
// A draw of nothing is still encoded, checked by the browser and read by the card.
//
// So the page goes through the shown trees itself, by the cull pass's own rules (in the picture, how near, how
// large), and leaves out the draws of a shape on a list where none of its trees can be. It may err on one side
// only: a tree the card draws is always here. Therefore every test below is taken a little wider than the card's
// (`SLACK`: the card works in single precision), and what the page does not know, whether nearer trees hide this
// one, it leaves to the card. It is worked out anew for each pass from the very numbers that pass is culled
// with, never carried over from the last, so a camera that jumps, or other trees shown, are never a frame late.

/** How much wider than the card's a test is: of a distance (m) and a share of it, and a share of a size in the picture. */
const SLACK = { m: 0.05, distance: 1e-4, size: 1e-3 } as const;

/** The lists a tree may be on, by their numbers (engine.ts); at most 32. `close`: -1 where the set has none. */
export interface TreeLists {
  near: number;
  mid: number;
  far: number;
  /** The near wood's, one for each depth of its bands: this one and the `bands.length` after it. */
  depths: number;
  footClose: number;
  footFar: number;
  midThin: number;
  close: number;
}

/** What a pass is culled by: the uniforms of the cull pass, under the same names. */
export interface ReachPass {
  /** The picture's six planes, four numbers each. */
  planes: ArrayLike<number>;
  camera: { x: number; y: number; z: number };
  pxPerM: number;
  nearPx: number;
  farPx: number;
  band: number;
  range: number;
  /** 0 dabs, 1 impostor, 2 hybrid, 3 splat, 4 voxels. */
  farMode: number;
  impostorPx: number;
  impFar?: number;
  leavesTo?: number;
  voxelStart: number;
  voxelEnd: number;
  shadow: boolean;
  shadowImpostors: boolean;
  leaves: boolean;
  /** Whether close foliage is drawn (`uDrawClose`). */
  close: boolean;
  footDetailDist: number;
}

/** A list of trees in the order they were given, as many numbers each as `STRIDE`. */
const STRIDE = 10;

export interface ReachOptions {
  shapes: number;
  lists: TreeLists;
  /** The near wood's bands (geometry.ts `WOOD_BANDS`), and the thinnest a limb is drawn, in pixels, leaves on and off. */
  bands: readonly number[];
  keepThin: number;
  keepThinBare: number;
  /** Whether the set's near and middle trees go by the distance as well (engine.ts `activeCambiumTwigs`). */
  byDistance: boolean;
}

/** One tree as the cull pass reads it. */
export interface ReachTree {
  shape: number;
  /** The middle of the ball round it, and that ball's radius. */
  x: number;
  y: number;
  z: number;
  radius: number;
  /** How large it is for choosing its tier (engine.ts `tierSize`), m. */
  size: number;
  /** Its trunk's width over its shape's own radius: a band's edge times this is that limb's width (m). */
  wood: number;
  /** The same of the middle tier's thinnest wood (m), 0 where the set has none apart. */
  thin: number;
  /** How far (m) about its middle its close foliage may begin to be drawn; 0 where it has none. */
  closeWithin: number;
}

export interface ShapesInReach {
  /** Takes the trees that are shown, in place of those before. `read` fills one in and says whether it is shown. */
  setTrees(count: number, read: (i: number, into: ReachTree) => boolean): void;
  /** For each shape the lists it may have a tree on, a bit each. The same array each time. */
  of(pass: ReachPass): Uint32Array;
}

const clamp01 = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);
/** `smoothstep`, its first edge the greater: 1 up to `near`, 0 from `far`. */
const falling = (far: number, near: number, d: number) => {
  const t = clamp01((d - far) / (near - far));
  return t * t * (3 - 2 * t);
};
const rising = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / Math.max(to - from, 1e-9));
  return t * t * (3 - 2 * t);
};

export function shapesInReach({ shapes, lists, bands, keepThin, keepThinBare, byDistance }: ReachOptions): ShapesInReach {
  const got = new Uint32Array(shapes);
  let rows = new Float64Array(0);
  let count = 0;
  const one: ReachTree = { shape: 0, x: 0, y: 0, z: 0, radius: 0, size: 0, wood: 0, thin: 0, closeWithin: 0 };
  const depths = bands.length;
  /** How much of a tree (`px` tall in the picture, `d` m off) is drawn as a mesh of any tier: `impEff` in the cull pass. */
  const asMesh = (p: ReachPass, px: number, d: number): number => {
    const leavesFade = !p.shadow && p.leavesTo !== undefined && p.leavesTo <= 1e8 ? falling(p.leavesTo, p.leavesTo * 0.82, d) : 1;
    if (p.farMode < 0.5 && !(byDistance && p.shadowImpostors)) return leavesFade;
    const share = (edge: number) => clamp01((px - edge * (1 - p.band)) / Math.max(edge * p.band * 2, 1e-9));
    const own = p.farMode < 0.5 ? 1 : p.farMode > 3.5 ? 1 - rising(p.voxelStart, p.voxelEnd, d) : share(p.farMode > 1.5 && p.farMode < 2.5 ? p.impostorPx : p.farPx);
    if (!byDistance) return Math.min(own, leavesFade);
    if (p.shadowImpostors) return 0;
    if (p.farMode < 0.5 || p.farMode > 3.5 || p.shadow) return Math.min(own, leavesFade);
    const scale = Math.min(2.5, Math.max(0.5, 36 / Math.max(p.impostorPx, 8))) * (p.impFar ?? 1);
    return Math.min(own, leavesFade, Math.max(falling(175 * scale, 135 * scale, d), rising(Math.max(p.impostorPx * 1.25, 72), Math.max(p.impostorPx * 1.85, 108), px)));
  };
  return {
    setTrees(n, read) {
      if (rows.length < n * STRIDE) rows = new Float64Array(n * STRIDE);
      count = 0;
      for (let i = 0; i < n; i++) {
        if (!read(i, one)) continue;
        const o = count++ * STRIDE;
        rows[o] = one.x;
        rows[o + 1] = one.y;
        rows[o + 2] = one.z;
        rows[o + 3] = one.radius;
        rows[o + 4] = one.size;
        rows[o + 5] = one.wood;
        rows[o + 6] = one.thin;
        rows[o + 7] = one.closeWithin;
        rows[o + 8] = one.shape;
      }
    },
    of(p) {
      got.fill(0);
      const { planes: q } = p;
      const cx = p.camera.x, cy = p.camera.y, cz = p.camera.z;
      const a0 = q[0], b0 = q[1], c0 = q[2], d0 = q[3] + SLACK.m, a1 = q[4], b1 = q[5], c1 = q[6], d1 = q[7] + SLACK.m;
      const a2 = q[8], b2 = q[9], c2 = q[10], d2 = q[11] + SLACK.m, a3 = q[12], b3 = q[13], c3 = q[14], d3 = q[15] + SLACK.m;
      const a4 = q[16], b4 = q[17], c4 = q[18], d4 = q[19] + SLACK.m, a5 = q[20], b5 = q[21], c5 = q[22], d5 = q[23] + SLACK.m;
      const range = p.range * (1 + SLACK.distance) + SLACK.m, pxPerM = p.pxPerM, shadow = p.shadow, foot = p.footDetailDist;
      const cutoff = !p.leaves && !shadow ? keepThinBare : keepThin;
      // (How many pixels tall a tree is from where its near, and its near and middle, forms begin to be drawn, and from where they are all of it.)
      const nearFrom = p.nearPx * (1 - p.band), nearAll = p.nearPx * (1 + p.band), farFrom = p.farPx * (1 - p.band), farAll = p.farPx * (1 + p.band);
      // (And within how many metres, where a set's near trees go by that as well.)
      const goes = byDistance && !shadow && p.leaves, nearScale = goes ? Math.min(2.2, Math.max(0.5, 255 / Math.max(p.nearPx, 60))) : 1;
      const nearWithin = goes ? 42 * nearScale : Infinity, allNearWithin = goes ? 30 * nearScale : Infinity;
      const onlyMeshes = p.farMode < 0.5 && !(byDistance && p.shadowImpostors) && (p.shadow || !(p.leavesTo !== undefined && p.leavesTo <= 1e8));
      const MID = 1 << lists.mid, FAR = 1 << lists.far, THIN = lists.midThin >= 0 ? 1 << lists.midThin : 0, NEAR = 1 << lists.near;
      for (let o = 0, end = count * STRIDE; o < end; o += STRIDE) {
        const x = rows[o], y = rows[o + 1], z = rows[o + 2], out = -rows[o + 3];
        if (a0 * x + b0 * y + c0 * z + d0 < out || a1 * x + b1 * y + c1 * z + d1 < out || a2 * x + b2 * y + c2 * z + d2 < out) continue;
        if (a3 * x + b3 * y + c3 * z + d3 < out || a4 * x + b4 * y + c4 * z + d4 < out || a5 * x + b5 * y + c5 * z + d5 < out) continue;
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d >= range) continue;
        // (Everything below grows as a tree comes nearer: it is worked out for a little nearer and a little farther.)
        let closest = d * (1 - SLACK.distance) - SLACK.m;
        const farthest = d * (1 + SLACK.distance) + SLACK.m;
        if (closest < 0) closest = 0;
        const tall = rows[o + 4] * pxPerM;
        const most = (tall / (closest > 0.1 ? closest : 0.1)) * (1 + SLACK.size), least = (tall / (farthest > 0.1 ? farthest : 0.1)) * (1 - SLACK.size);
        const mesh = onlyMeshes ? 1 : asMesh(p, most, closest);
        if (mesh <= 0) continue;
        let on = 0;
        if (least < farAll && (onlyMeshes || Math.min(clamp01((least - farFrom) / Math.max(farAll - farFrom, 1e-9)), asMesh(p, least, farthest)) < mesh)) on = FAR;
        if (most > farFrom) {
          if (least < nearAll || farthest > allNearWithin || least < farAll || !onlyMeshes) {
            on |= MID;
            // (Asked the other way about, here and below: what is not a number, a shape with no trunk's width to go by, may be on any.)
            if (THIN && (shadow || !(((rows[o + 6] * pxPerM) / Math.max(closest + out, 0.1)) * (1 + SLACK.size) <= keepThin))) on |= THIN;
          }
          if (most > nearFrom && closest < nearWithin) {
            on |= NEAR;
            if (lists.close >= 0 && p.close && closest <= rows[o + 7]) on |= 1 << lists.close;
            if (closest <= foot) on |= 1 << lists.footClose;
            if (farthest > foot) on |= 1 << lists.footFar;
            // (How many of its bands show, at the least and at the most.)
            const wide = rows[o + 5] * pxPerM;
            const widest = (wide / Math.max(closest + out, 0.1)) * (1 + SLACK.size), narrowest = (wide / Math.max(farthest + out, 0.1)) * (1 - SLACK.size);
            let from = 0, to = 0;
            for (let b = 0; b < depths; b++) {
              if (narrowest * bands[b] >= cutoff) from++;
              if (!(widest * bands[b] < cutoff)) to++;
            }
            for (let b = from; b <= to; b++) on |= 1 << (lists.depths + b);
          }
        }
        got[rows[o + 8]] |= on;
      }
      return got;
    },
  };
}

/** A mesh that draws a part of every shape that has it, a draw each, of the shapes with a tree on its list. */
export interface ShapeDraws {
  /** Sets which draws the mesh asks for by what `ShapesInReach.of` said, for a shadow's pass or another. */
  keep(got: ArrayLike<number>, shadow: boolean): void;
}

/**
 * The draws of one mesh: `offsets` its draws' places in their buffer (bytes), one for each of `shapes`, in the order
 * they are drawn in. That order stays, so the picture does. The list handed to the geometry is made again only when
 * the shapes on it change, one list for the shadows' passes and one for the others, which take turns.
 */
export function shapeDraws(geometry: { indirectOffset: number | number[] }, list: number, shapes: readonly number[], offsets: readonly number[]): ShapeDraws {
  const kept = [0, 1].map(() => ({ on: new Uint8Array(shapes.length), drawn: [] as number[] }));
  return {
    keep(got, shadow) {
      const { on, drawn } = kept[shadow ? 1 : 0];
      let same = true;
      for (let k = 0; k < shapes.length; k++) {
        const now = (got[shapes[k]] >>> list) & 1;
        if (on[k] !== now) {
          on[k] = now;
          same = false;
        }
      }
      if (!same) {
        drawn.length = 0;
        for (let k = 0; k < shapes.length; k++) if (on[k]) drawn.push(offsets[k]);
      }
      geometry.indirectOffset = drawn;
    },
  };
}
