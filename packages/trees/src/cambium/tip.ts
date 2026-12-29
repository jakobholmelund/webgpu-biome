import { hashSeed, Random } from "../random.ts";
import type { GrownTree, TreeGrafts, TwigInstances } from "../tree.ts";
import { withSprays } from "./ideal.ts";

// The top of a tree whose leader stands clear of its limbs (a birch while it is slim): its last year or two of growth, on
// which the simulation leaves one spray at the very end or none, and so a bare spike or a wand with one tuft. A leader is
// leafy to its end: short shoots go up from it round and round, each year's longer than those over it.

// Lengths are metres.
/** How near a leaf is to the stem to clothe it there, how much more one over it or under it counts as off, how far apart the shoots leave it, and how many such places in a row are clothed where the crown begins. */
const NEAR = 0.17, BESIDE = 2.2, APART = [0.075, 0.125], CLAD = 3;
/** As far down as it is looked at, at least (a tuft at its very end has bare stem under it) and at most, of the tree's height. */
const DOWN_LEAST = 0.07, DOWN = 0.1;
/** How far out from the stem the leaves of a shoot begin: at its end, and for each metre under it; and at most. */
const OUT = 0.03, OUT_MORE = 0.42, OUT_MOST = 0.32;
/** How far a shoot leans from the stem at its end and far under it (radians). */
const LEANS = [0.45, 0.95];
/** How far the end of the leader leans over, of its clear length, at most. */
const NODS = 0.22;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** The tree with shoots on the bare end of each of its stems, for its wood to be laid to. The same for the same seed; each tree's fuller or slighter, and straight or a little bent over. */
export function leafyTips(tree: GrownTree, seed: number): GrownTree {
  const native = tree.cambium;
  if (!native?.twigs.count) return tree;
  const t = native.twigs, s = tree.skeleton, { height } = tree.size, ends = new Uint8Array(s.count).fill(1);
  for (let i = 1; i < s.count; i++) if (s.order[i] === 0 && s.parent[i] >= 0) ends[s.parent[i]] = 0;
  const x = s.x.slice(), z = s.z.slice(), more: { like: number; node: number; at: number[]; way: number[]; scale: number }[] = [], moved = new Map<number, [number, number]>();
  for (let end = 1; end < s.count; end++) {
    if (s.order[end] !== 0 || !ends[end] || s.y[end] < 0.6 * height) continue;
    const rng = new Random(hashSeed(seed) ^ 0x6b0f2d17 ^ (7919 * end)), full = rng.range(0.7, 1.25), top = s.y[end];
    // The leaves by it: where each spray begins, its middle and near its end.
    const leaf: number[][] = [];
    for (let k = 0; k < t.count; k++) if (t.y[k] > top - DOWN * height - 1) for (const f of [0.15, 0.5, 0.85]) {
      const p = [t.x[k] + f * t.scale[k] * t.dx[k], t.y[k] + f * t.scale[k] * t.dy[k], t.z[k] + f * t.scale[k] * t.dz[k]];
      if (Math.hypot(p[0] - s.x[end], p[2] - s.z[end]) < 1.5) leaf.push(p);
    }
    const at = rng.range(0, 2 * Math.PI), shoots: { down: number; node: number; p: number[]; turn: number }[] = [];
    let clad = 0, down = 0, turn = at, node = end, passed = 0;
    for (; (clad < CLAD || down < DOWN_LEAST * height) && down < DOWN * height; down += rng.range(APART[0], APART[1]) * (1 + 0.6 * Math.min(1, down)), turn += GOLDEN) {
      // (The stem so far under its end, and the piece of it there.)
      let long = 0, p = s.parent[node];
      while (p >= 0 && down > passed + (long = Math.hypot(s.x[node] - s.x[p], s.y[node] - s.y[p], s.z[node] - s.z[p]))) { passed += long; node = p; p = s.parent[node]; }
      if (p < 0) break;
      const f = Math.min(1, (down - passed) / (long || 1)), q = [s.x[node] + f * (s.x[p] - s.x[node]), s.y[node] + f * (s.y[p] - s.y[node]), s.z[node] + f * (s.z[p] - s.z[node])];
      const by = leaf.filter((l) => Math.hypot(l[0] - q[0], BESIDE * (l[1] - q[1]), l[2] - q[2]) < NEAR).length;
      // (Clothed all round takes a few leaves; at the very end, one spray.)
      if (by >= (down ? 6 : 2)) { clad++; continue; }
      clad = 0;
      shoots.push({ down, node, p: q, turn });
    }
    if (!shoots.length) continue;
    const clear = shoots[shoots.length - 1].down;
    let like = 0, near = Infinity;
    for (let k = 0; k < t.count; k++) { const d = Math.hypot(t.x[k] - x[end], t.y[k] - top, t.z[k] - z[end]); if (d < near) [near, like] = [d, k]; }
    const size = Array.from(t.scale.subarray(0, t.count)).filter((_, k) => t.y[k] > top - 0.2 * height).sort((a, b) => a - b), usual = size[size.length >> 1] ?? t.scale[like];
    // (A leader is straight, or its soft end leans over a little.)
    const nod = NODS * clear * rng.next() ** 2, nx = Math.cos(at), nz = Math.sin(at), over = (y: number): number => nod * Math.max(0, 1 - (top - y) / (clear || 1)) ** 2;
    if (clear > 0) for (let i = end; i >= 0 && s.y[i] > top - clear; i = s.parent[i]) { const m = over(s.y[i]); moved.set(i, [m * nx, m * nz]); x[i] += m * nx; z[i] += m * nz; }
    for (const { down, node, p, turn } of shoots) {
      const lean = down ? LEANS[0] + (LEANS[1] - LEANS[0]) * Math.min(1, down / 1.2) + rng.range(-0.12, 0.12) : 0, out = down ? Math.min(OUT_MOST, OUT + OUT_MORE * down) * full * rng.range(0.6, 1.2) : 0, m = over(p[1]);
      const way = [Math.sin(lean) * Math.cos(turn), Math.cos(lean), Math.sin(lean) * Math.sin(turn)];
      more.push({ like, node, at: [p[0] + m * nx + out * way[0], p[1] + out * way[1], p[2] + m * nz + out * way[2]], way, scale: usual * rng.range(0.85, 1.1) });
    }
  }
  if (!more.length) return tree;
  const all = Array.from({ length: t.count }, (_, k) => k), twigs = withSprays(t, [...all, ...more.map((n) => n.like)]);
  for (const k of all) { const m = moved.get(t.nodeIndex[k]); if (m) { twigs.x[k] += m[0]; twigs.z[k] += m[1]; } }
  const square = (d: number[]): number[] => { const l = Math.hypot(d[0], d[2]) || 1, f = Math.hypot(d[0], d[2]); return f < 1e-3 ? [1, 0, 0] : [(-d[1] * d[0]) / l, f, (-d[1] * d[2]) / l]; };
  more.forEach((n, i) => {
    const k = t.count + i, up = square(n.way);
    twigs.nodeIndex[k] = n.node;
    [twigs.x[k], twigs.y[k], twigs.z[k]] = n.at;
    [twigs.dx[k], twigs.dy[k], twigs.dz[k]] = n.way;
    [twigs.upx[k], twigs.upy[k], twigs.upz[k]] = up;
    [twigs.lobeNx[k], twigs.lobeNy[k], twigs.lobeNz[k]] = n.way;
    twigs.scale[k] = n.scale;
    twigs.variant[k] = i % 3;
  });
  return { ...tree, skeleton: { ...s, x, z }, ...(tree.grafts?.count ? { grafts: withShoots(tree.grafts, moved, twigs, t.count) } : {}), cambium: { ...native, twigs } };
}

/** The tree's shoots (`grafts`), one more for each spray from the `first` new one on: as the shoot nearest to it, where and how the spray is. */
function withShoots(g: TreeGrafts, moved: ReadonlyMap<number, readonly [number, number]>, t: TwigInstances, first: number): TreeGrafts {
  const more = t.count - first, like = Array.from({ length: g.count + more }, (_, i) => {
    if (i < g.count) return i;
    const k = first + i - g.count;
    let best = 0, near = Infinity;
    for (let j = 0; j < g.count; j++) { const d = (g.x[j] - t.x[k]) ** 2 + (g.y[j] - t.y[k]) ** 2 + (g.z[j] - t.z[k]) ** 2; if (d < near) [near, best] = [d, j]; }
    return best;
  });
  const out = Object.fromEntries(Object.entries(g).map(([name, a]) => [name, ArrayBuffer.isView(a) ? (a.constructor as Float32ArrayConstructor).from(like, (i) => (a as Float32Array)[i]) : like.length])) as unknown as TreeGrafts;
  for (let i = 0; i < g.count; i++) { const m = moved.get(g.node[i]); if (m) { out.x[i] += m[0]; out.z[i] += m[1]; } }
  for (let k = first, i = g.count; k < t.count; k++, i++) {
    out.node[i] = t.nodeIndex[k];
    out.kind[i] = 0;
    [out.x[i], out.y[i], out.z[i]] = [t.x[k], t.y[k], t.z[k]];
    [out.dx[i], out.dy[i], out.dz[i]] = [t.dx[k], t.dy[k], t.dz[k]];
    [out.ux[i], out.uy[i], out.uz[i]] = [t.upx[k], t.upy[k], t.upz[k]];
  }
  return out;
}
