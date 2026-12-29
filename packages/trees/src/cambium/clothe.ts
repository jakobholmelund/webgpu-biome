import type { GrownTree, TwigInstances } from "../tree.ts";

/**
 * A needled evergreen's thin wood, clothed. Its needles last some five to ten years, so its last year's shoot and the wood of
 * the years before it are green all along; growth, though, hangs a twig on a branch here and there, one at its end, and
 * leaves up to half a metre of it bare between: a bush of needles on a thread. Where a thin living branch has none, this
 * lays more of the tree's own twigs along it, end to end. Growth is not touched (a grown tree's own twigs come first and
 * stay as they are): this is how it is dressed when its geometry is built.
 */

/** Wood no thicker than this (its radius, m) still has its needles. */
const YOUNG = 0.0042;
/** No twig is laid along less bare wood than this (m). */
const LEAST = 0.13;
/** How far a twig of size 1 clothes the wood it runs along, and how far to either side. */
const LONG = 0.95, WIDE = 0.2;
/** The smallest and the largest such twig, of its prototype. */
const SMALL = 0.22, LARGE = 0.6;
const STEP = 0.02;

type V3 = [number, number, number];

export function clothedTwigs(g: GrownTree, own: TwigInstances, nodeT?: ArrayLike<number>): TwigInstances {
  const sk = g.skeleton, near = grid(own), n = sk.count;
  // (Living wood that bears a twig further out: what is dead stays bare.)
  const alive = new Uint8Array(n), wayOn = new Int32Array(n).fill(-1), reach = new Float32Array(n);
  for (let i = 0; i < own.count; i++) alive[own.nodeIndex[i]] = 1;
  for (let i = n - 1; i > 0; i--) {
    const p = sk.parent[i];
    if (p < 0 || !alive[i]) continue;
    alive[p] = 1;
    const far = reach[i] + sk.along[i] - sk.along[p];
    if (wayOn[p] < 0 || far > reach[p]) { reach[p] = far; wayOn[p] = i; }
  }
  const thin = (i: number) => sk.radius[i] <= YOUNG && sk.order[i] > 0 && g.nodeState?.[i] !== 2;
  const more: { at: V3; dir: V3; scale: number; node: number; like: number }[] = [];
  for (let i = n - 1; i > 0; i--) {
    // (Each branch once, from its end inwards.)
    if (!alive[i] || !thin(i) || (sk.parent[i] >= 0 && wayOn[sk.parent[i]] === i && thin(sk.parent[i]))) continue;
    const line: { at: V3; node: number; s: number }[] = [];
    let k = i, s = 0;
    // (Outwards from the thickest of it that is young.)
    const from = sk.parent[i] >= 0 ? sk.parent[i] : i;
    line.push({ at: [sk.x[from], sk.y[from], sk.z[from]], node: from, s: 0 });
    while (k >= 0) {
      const at: V3 = [sk.x[k], sk.y[k], sk.z[k]], last = line[line.length - 1];
      const d = Math.hypot(at[0] - last.at[0], at[1] - last.at[1], at[2] - last.at[2]);
      for (let q = STEP; q < d; q += STEP) line.push({ at: [0, 1, 2].map((j) => last.at[j] + ((at[j] - last.at[j]) * q) / d) as V3, node: q < d / 2 ? last.node : k, s: s + q });
      s += d;
      line.push({ at, node: k, s });
      k = wayOn[k];
    }
    const bare = line.map((p) => !near.clothed(p.at));
    for (let a = 0; a < line.length; a++) {
      if (!bare[a]) continue;
      let b = a;
      while (b + 1 < line.length && bare[b + 1]) b++;
      const long = line[b].s - line[a].s;
      if (long >= LEAST) {
        const count = Math.max(1, Math.round(long / (LONG * 0.8 * LARGE)));
        for (let q = 0; q < count; q++) {
          const p = line[a + Math.floor(((b - a) * q) / count)], e = line[Math.min(line.length - 1, a + Math.floor(((b - a) * (q + 1)) / count))];
          const dir = [0, 1, 2].map((j) => e.at[j] - p.at[j]) as V3, d = Math.hypot(...dir);
          if (d < STEP) continue;
          // (In the light of the twig nearest to its own place: by the light at the branch's end, those further in shone.)
          more.push({ at: p.at, dir: dir.map((x) => x / d) as V3, scale: Math.min(LARGE, Math.max(SMALL, (1.1 * d) / LONG)), node: p.node, like: near.nearest(p.at) });
        }
      }
      a = b;
    }
  }
  if (!more.length) return own;
  const out = {} as Record<string, unknown>, count = own.count + more.length;
  for (const [key, list] of Object.entries(own) as [string, Float32Array | number][]) {
    if (typeof list === "number") continue;
    const wide = list.length / own.count | 0, all = new (list.constructor as Float32ArrayConstructor)(count * wide);
    all.set(list.subarray(0, own.count * wide));
    more.forEach((t, i) => all.set(list.subarray(t.like * wide, (t.like + 1) * wide), (own.count + i) * wide));
    out[key] = all;
  }
  const tw = { ...out, count } as unknown as TwigInstances;
  more.forEach((t, i) => {
    const o = own.count + i;
    [tw.x[o], tw.y[o], tw.z[o]] = t.at;
    [tw.dx[o], tw.dy[o], tw.dz[o]] = t.dir;
    // (Its back to the sky, as far as its way lets it.)
    const up = [-t.dir[0] * t.dir[1], 1 - t.dir[1] * t.dir[1], -t.dir[2] * t.dir[1]], l = Math.hypot(...up);
    if (l > 0.2) [tw.upx[o], tw.upy[o], tw.upz[o]] = up.map((x) => x / l);
    tw.scale[o] = t.scale;
    tw.nodeIndex[o] = t.node;
    tw.boneT[o] = nodeT?.[t.node] ?? 1;
    tw.variant[o] = (own.variant[t.like] + i) % 3;
  });
  return tw;
}

/** Whether a twig clothes a place on the wood, and which stands nearest to it. */
function grid(tw: TwigInstances): { clothed(p: V3): boolean; nearest(p: V3): number } {
  const cell = 0.4, cells = new Map<number, number[]>(), at = (v: number) => Math.floor(v / cell) + 512;
  for (let i = 0; i < tw.count; i++) {
    const long = LONG * tw.scale[i], steps = Math.max(1, Math.ceil((2 * long) / cell));
    for (let s = 0; s <= steps; s++) {
      const t = (long * s) / steps, k = (at(tw.x[i] + tw.dx[i] * t) * 1024 + at(tw.y[i] + tw.dy[i] * t)) * 1024 + at(tw.z[i] + tw.dz[i] * t), list = cells.get(k);
      if (!list) cells.set(k, [i]);
      else if (list[list.length - 1] !== i) list.push(i);
    }
  }
  return {
    clothed([px, py, pz]) {
      const cx = at(px), cy = at(py), cz = at(pz);
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
        const list = cells.get((x * 1024 + y) * 1024 + z);
        if (list) for (const i of list) {
          const qx = px - tw.x[i], qy = py - tw.y[i], qz = pz - tw.z[i], t = qx * tw.dx[i] + qy * tw.dy[i] + qz * tw.dz[i], size = tw.scale[i];
          if (t <= -0.03 || t >= LONG * size) continue;
          // (As wide as its forks have spread there.)
          const wide = 0.02 + WIDE * Math.min(size, 1.4 * Math.max(t, 0));
          if (qx * qx + qy * qy + qz * qz - t * t < wide * wide) return true;
        }
      }
      return false;
    },
    nearest([px, py, pz]) {
      let by = 0, least = Infinity;
      for (let i = 0; i < tw.count; i++) {
        const d = (px - tw.x[i]) ** 2 + (py - tw.y[i]) ** 2 + (pz - tw.z[i]) ** 2;
        if (d < least) [by, least] = [i, d];
      }
      return by;
    },
  };
}
