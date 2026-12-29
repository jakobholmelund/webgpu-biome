// The leaf clumps of a crown made ideal (ideal.ts), for the looks that draw clumps and not sprays (the painterly, the
// sculpted, the drawn), and for every look far off: gathered from its sprays where they came to stand, each facing as
// its leaf mass does there. The clumps it was grown with, carried along with their wood, had the crown's outline and
// none of its masses: they lay across the gaps between them and faced every way.
import { crownLobes } from "../lobes.ts";
import type { Clumps, Skeleton, TwigInstances } from "../tree.ts";

/** How far apart two sprays that face opposite ways count beside where they are, in clumps' widths: one clump is not made of two masses' faces. */
const FACES = 0.55;
/** Rounds of drawing each clump to its sprays. */
const ROUNDS = 4;

/** How much larger or smaller than the mean a clump may be. */
const MOST = 1.45;

/**
 * As many clumps as the tree grew (`grown`), with as much leaf between them (their radii squared, summed): so the
 * crown is as dense as its kind's in a look whose marks are sized for it. `fill`: so many times that, for a crown
 * that was given boughs the tree had not. `billows`: gathered into so many round masses, the clumps on their skins:
 * the masses its sprays are laid in are not much larger than a clump, and in broad marks would not be seen. `cone`:
 * they face out from the stem, as a spire's whole side does, more than round the bough each is on.
 */
export function clumpsOfSprays(t: TwigInstances, sk: Skeleton, grown: Clumps, { fill = 1, billows = 0, cone = false } = {}): Clumps {
  const n = t.count, want = Math.min(Math.round(grown.count * fill), n);
  if (want < 2) return grown;
  const px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n), area = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const e = 0.55 * t.scale[i];
    px[i] = t.x[i] + e * t.dx[i];
    py[i] = t.y[i] + e * t.dy[i];
    pz[i] = t.z[i] + e * t.dz[i];
    area[i] = t.scale[i] * t.scale[i];
  }
  // Starts: each the spray farthest from those before it, so the crown's rim and its small masses have theirs.
  const { seeds, width } = apart(px, py, pz, want);
  const turn = (FACES * Math.max(width, 0.05)) ** 2;
  const c = seeds.map((i) => [px[i], py[i], pz[i], t.lobeNx[i], t.lobeNy[i], t.lobeNz[i]]);
  const of = new Int32Array(n), sum = new Float64Array(want * 11);
  for (let round = 0; ; round++) {
    // (Each clump by the cube it is in: a spray looks only at those near it.)
    const cube = Math.max(0.1, 1.6 * width), cubes = new Map<number, number[]>();
    const at = (x: number, y: number, z: number) => ((Math.floor(x / cube) + 65536) * 131072 + Math.floor(y / cube) + 65536) * 131072 + Math.floor(z / cube) + 65536;
    c.forEach((m, k) => { const key = at(m[0], m[1], m[2]), list = cubes.get(key); if (list) list.push(k); else cubes.set(key, [k]); });
    sum.fill(0);
    for (let i = 0; i < n; i++) {
      let best = -1, near = Infinity;
      const look = (k: number) => {
        const m = c[k], d = (px[i] - m[0]) ** 2 + (py[i] - m[1]) ** 2 + (pz[i] - m[2]) ** 2 + turn * (1 - (t.lobeNx[i] * m[3] + t.lobeNy[i] * m[4] + t.lobeNz[i] * m[5]));
        if (d < near) [near, best] = [d, k];
      };
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let e = -1; e <= 1; e++) cubes.get(at(px[i] + a * cube, py[i] + b * cube, pz[i] + e * cube))?.forEach(look);
      if (best < 0) c.forEach((_, k) => look(k));
      of[i] = best;
      const o = best * 11, w = area[i];
      const add = [px[i], py[i], pz[i], t.lobeNx[i], t.lobeNy[i], t.lobeNz[i], t.dx[i], t.dy[i], t.dz[i], t.sky[i], 1];
      for (let q = 0; q < 11; q++) sum[o + q] += w * add[q];
    }
    for (let k = 0; k < want; k++) {
      const o = k * 11, w = sum[o + 10];
      if (w <= 0) continue;
      const d = Math.hypot(sum[o + 3], sum[o + 4], sum[o + 5]) || 1;
      c[k] = [sum[o] / w, sum[o + 1] / w, sum[o + 2] / w, sum[o + 3] / d, sum[o + 4] / d, sum[o + 5] / d];
    }
    if (round === ROUNDS) break;
  }

  // The wood each hangs on: its own spray's nearest its middle.
  const node = new Int32Array(want).fill(-1), near = new Float32Array(want).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const k = of[i], d = (px[i] - c[k][0]) ** 2 + (py[i] - c[k][1]) ** 2 + (pz[i] - c[k][2]) ** 2;
    if (d < near[k]) [near[k], node[k]] = [d, t.nodeIndex[i]];
  }
  const kept = Array.from({ length: want }, (_, k) => k).filter((k) => node[k] >= 0), m = kept.length;
  const leaf = fill * grown.radius.reduce((p, r) => p + r * r, 0), mean = Math.sqrt(leaf / m);
  // (By how much leaf each gathered, within limits; then all to the leaf the crown has.)
  const weight = kept.map((k) => Math.sqrt(sum[k * 11 + 10])), usual = Math.sqrt(weight.reduce((p, w) => p + w * w, 0) / m) || 1;
  const radius = Float32Array.from(weight, (w) => mean * Math.min(MOST, Math.max(1 / MOST, w / usual)));
  const fit = Math.sqrt(leaf / radius.reduce((p, r) => p + r * r, 0));
  const out: Clumps = {
    count: m,
    x: new Float32Array(m), y: new Float32Array(m), z: new Float32Array(m),
    radius: radius.map((r) => r * fit),
    nx: new Float32Array(m), ny: new Float32Array(m), nz: new Float32Array(m),
    node: new Int32Array(m),
    depth: new Float32Array(m),
    tx: new Float32Array(m), ty: new Float32Array(m), tz: new Float32Array(m),
  };
  kept.forEach((k, i) => {
    const o = k * 11, [x, y, z, a, b, e] = c[k], j = node[k], p = sk.parent[j];
    out.x[i] = x;
    out.y[i] = Math.max(y, 0.96 * out.radius[i] + 0.01);
    out.z[i] = z;
    const away = cone ? 1.2 / (Math.hypot(x - sk.x[0], z - sk.z[0]) || 1) : 0, nx = a + away * (x - sk.x[0]), nz = e + away * (z - sk.z[0]), l = Math.hypot(nx, b, nz) || 1;
    [out.nx[i], out.ny[i], out.nz[i]] = [nx / l, b / l, nz / l];
    out.node[i] = j;
    // (As deep as a grown clump of so much sky: 0.25 in the open, 0.75 in the dark of the crown.)
    out.depth[i] = 0.78 - 0.56 * (sum[o + 9] / sum[o + 10]);
    let d: [number, number, number] = [sum[o + 6], sum[o + 7], sum[o + 8]], long = Math.hypot(...d);
    // (Sprays that point every way say nothing: its wood's own way.)
    if (long < 0.2 * sum[o + 10] && p >= 0) long = Math.hypot(...(d = [sk.x[j] - sk.x[p], sk.y[j] - sk.y[p], sk.z[j] - sk.z[p]]));
    if (long < 1e-9) [d, long] = [[0, 1, 0], 1];
    [out.tx[i], out.ty[i], out.tz[i]] = [d[0] / long, d[1] / long, d[2] / long];
  });
  if (billows > 1) billow(out, billows);
  return out;
}

/**
 * `want` of these points, the highest first and then each time the one farthest from those before it (of two as far,
 * the first in their list), and how far off the last look found the farthest left (`width`). The points stand in cubes,
 * each with its farthest: a new start is no nearer to those in most of them than what they have.
 */
function apart(px: Float32Array, py: Float32Array, pz: Float32Array, want: number): { seeds: number[]; width: number } {
  const n = px.length, least = new Float32Array(n).fill(Infinity), seeds: number[] = [];
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  [px, py, pz].forEach((p, k) => { for (let i = 0; i < n; i++) { low[k] = Math.min(low[k], p[i]); high[k] = Math.max(high[k], p[i]); } });
  const side = Math.max(1e-6, Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 12), cubes = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const key = (Math.floor((px[i] - low[0]) / side) * 16 + Math.floor((py[i] - low[1]) / side)) * 16 + Math.floor((pz[i] - low[2]) / side), at = cubes.get(key);
    if (at) at.push(i);
    else cubes.set(key, [i]);
  }
  /** A cube's points in their order, the box they fill, and the farthest of them. */
  const held = [...cubes.values()].map((of) => {
    const box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const i of of) [px, py, pz].forEach((p, k) => { box[2 * k] = Math.min(box[2 * k], p[i]); box[2 * k + 1] = Math.max(box[2 * k + 1], p[i]); });
    return { of, box, far: Infinity, first: of[0] };
  });
  const beyond = (v: number, a: number, b: number) => (v < a ? a - v : v > b ? v - b : 0);
  let next = 0, width = 1;
  for (let i = 1; i < n; i++) if (py[i] > py[next]) next = i;
  for (let k = 0; k < want; k++) {
    seeds.push(next);
    const x = px[next], y = py[next], z = pz[next];
    let far = -1, at = 0;
    for (const h of held) {
      const { of, box } = h, dx = beyond(x, box[0], box[1]), dy = beyond(y, box[2], box[3]), dz = beyond(z, box[4], box[5]);
      // (With room for the rounding of what is kept.)
      if ((dx * dx + dy * dy + dz * dz) * (1 - 1e-6) <= h.far) {
        h.far = -1;
        for (const i of of) {
          const d = (px[i] - x) ** 2 + (py[i] - y) ** 2 + (pz[i] - z) ** 2;
          if (d < least[i]) least[i] = d;
          if (least[i] > h.far) [h.far, h.first] = [least[i], i];
        }
      }
      if (h.far > far || (h.far === far && h.first < at)) [far, at] = [h.far, h.first];
    }
    next = at;
    width = Math.sqrt(far);
  }
  return { seeds, width };
}

/** Turn the clumps of each of the crown's great masses to face out of it, and draw in those that stand out of its round skin. (None is pushed out: that broke the crown's outline.) */
function billow(cl: Clumps, count: number): void {
  const masses = crownLobes(cl, count), of = new Int32Array(cl.count), far = new Float32Array(cl.count), by: number[][] = masses.map(() => []);
  for (let i = 0; i < cl.count; i++) {
    far[i] = Infinity;
    masses.forEach((m, g) => { const d = Math.hypot(cl.x[i] - m.x, cl.y[i] - m.y, cl.z[i] - m.z); if (d < far[i]) [far[i], of[i]] = [d, g]; });
    by[of[i]].push(far[i]);
  }
  const skin = by.map((d) => d.sort((p, q) => p - q)[Math.floor(0.7 * d.length)] ?? 0);
  for (let i = 0; i < cl.count; i++) {
    const m = masses[of[i]], r = skin[of[i]], d = far[i];
    // (Those in its middle stay there: they close the gaps between its outer ones.)
    if (!(r > 0) || d < 0.45 * r) continue;
    const s = d > r ? (d + 0.6 * (r - d)) / d : 1;
    const way = [(cl.x[i] - m.x) / d, (cl.y[i] - m.y) / d, (cl.z[i] - m.z) / d];
    cl.x[i] = m.x + (cl.x[i] - m.x) * s;
    cl.y[i] = Math.max(m.y + (cl.y[i] - m.y) * s, 0.96 * cl.radius[i] + 0.01);
    cl.z[i] = m.z + (cl.z[i] - m.z) * s;
    const nx = cl.nx[i] + 1.5 * way[0], ny = cl.ny[i] + 1.5 * way[1], nz = cl.nz[i] + 1.5 * way[2], l = Math.hypot(nx, ny, nz) || 1;
    [cl.nx[i], cl.ny[i], cl.nz[i]] = [nx / l, ny / l, nz / l];
  }
}

/** Two clumps make one crown whose middles are nearer than this share of their radii together. */
export const TOUCHES = 0.74;

/**
 * Clumps with none clear of the crown: a ball of leaves on a stick is a mistake to the eye in a look that draws clumps, where
 * the sprays themselves, on the same shoot, are none. Those that hang together with no more than a few others are drawn in to
 * the crown until they touch it, the nearest first, with the ones they hang together with.
 */
export function drawnTogether(cl: Clumps): Clumps {
  const n = cl.count, out = { ...cl, x: cl.x.slice(), y: cl.y.slice(), z: cl.z.slice() }, { x, y, z } = out, r = cl.radius;
  const gap = (i: number, k: number): number => Math.sqrt((x[i] - x[k]) ** 2 + (y[i] - y[k]) ** 2 + (z[i] - z[k]) ** 2) - TOUCHES * (r[i] + r[k]);
  const of = new Int32Array(n).fill(-1), groups: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (of[i] >= 0) continue;
    const group = [i];
    of[i] = groups.length;
    for (const a of group) for (let b = 0; b < n; b++) if (of[b] < 0 && gap(a, b) < 0) { of[b] = of[i]; group.push(b); }
    groups.push(group);
  }
  groups.sort((a, b) => b.length - a.length || a[0] - b[0]);
  // (For each group how far it is from the crown, and by which two clumps: what joins the crown can only bring it nearer.)
  let joined = groups.shift() ?? [];
  const left = groups.map((of) => ({ of, d: Infinity, i: 0, k: 0 }));
  while (left.length) {
    for (const g of left) for (const i of g.of) for (const k of joined) { const d = gap(i, k); if (d < g.d) [g.d, g.i, g.k] = [d, i, k]; }
    const at = left.reduce((p, g, q) => (g.d < left[p].d ? q : p), 0), [{ of: group, d, i, k }] = left.splice(at, 1);
    const by = Math.max(0, d) / (Math.sqrt((x[i] - x[k]) ** 2 + (y[i] - y[k]) ** 2 + (z[i] - z[k]) ** 2) || 1), way = [(x[k] - x[i]) * by, (y[k] - y[i]) * by, (z[k] - z[i]) * by];
    for (const g of group) { x[g] += way[0]; y[g] = Math.max(y[g] + way[1], 0.96 * r[g] + 0.01); z[g] += way[2]; }
    joined = group;
  }
  return out;
}

/** How deep in the crown a clump in the open is said to be, and one with leaves all over it; and how much what is over it counts. */
const OPEN_DEPTH = 0.28, UNDER_DEPTH = 0.74, SHADES = 1.8;

/**
 * Clumps each as deep in the crown as the others over it make it: for a crown whose sprays know no more of their light than
 * that there is little, so that by them its top would be as dark as its middle.
 */
export function inItsShade(cl: Clumps): Clumps {
  const depth = Float32Array.from({ length: cl.count }, (_, i) => {
    let over = 0;
    for (let k = 0; k < cl.count; k++) {
      const up = cl.y[k] - cl.y[i], d2 = (cl.x[k] - cl.x[i]) ** 2 + up * up + (cl.z[k] - cl.z[i]) ** 2;
      if (k !== i && up > 0) over += (cl.radius[k] ** 2 / Math.max(d2, cl.radius[k] ** 2)) * (up / Math.sqrt(d2)) ** 2;
    }
    return OPEN_DEPTH + (UNDER_DEPTH - OPEN_DEPTH) * (1 - Math.exp(-SHADES * over));
  });
  return { ...cl, depth };
}

/** What each of these clumps has of what was said of others (`values`, by clump): the nearest one's. */
export function fromNearest(clumps: Clumps, others: Clumps, values: Float32Array): Float32Array {
  return Float32Array.from({ length: clumps.count }, (_, i) => {
    let best = 0, near = Infinity;
    for (let k = 0; k < others.count; k++) {
      const d = (others.x[k] - clumps.x[i]) ** 2 + (others.y[k] - clumps.y[i]) ** 2 + (others.z[k] - clumps.z[i]) ** 2;
      if (d < near) [near, best] = [d, k];
    }
    return values[best];
  });
}
