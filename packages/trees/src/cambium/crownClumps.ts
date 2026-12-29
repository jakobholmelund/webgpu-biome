// The leaf clumps of a birch's crown, for the looks that draw clumps and not sprays. A few hundred balls of leaves stand
// for some thousand sprays. Each in the middle of its sprays, they were as dense as the crown and not as large: it was
// broken by gaps the leaves have not, its stem stood bare in them, and boughs ended in the air short of the ball that was
// theirs. So they are laid one by one, each where it shows the most of what the crown shows that none shows yet: its
// outline seen from all round, its stem behind leaves, and leaves on the end of each bough.
import type { Clumps, Skeleton, TwigInstances } from "../tree.ts";
import { TOUCHES } from "./clumps.ts";

/** The sides the crown is seen from, level and over half a turn, and those it is looked up at from; how steeply that is (radians). */
const ROUND = 8, UNDER = 4, STEEP = 0.6;
/** How fine it is seen: so many dots to a clump's radius. */
const DOTS = 2.5;
/** Where one ball of leaves is before another there is still a little to gain. */
const AGAIN = 0.25;
/** How wide a clump of leaves the least and the most make, beside the usual one. */
const LEAST = 0.8, MOST = 1.3;
/** A look may leave out wood thinner than this (m, its radius): what is left of a bough ends there, and ends in leaves; so far in one, over its radius. */
const SHOWN = 0.02, WITHIN = 0.75;
/** From how far up its crown a stem is behind leaves, how many sides that is seen from, how much of a clump hides it, and how much that counts beside the outline (a dot of it each). */
const STEM_FROM = 0.12, STEM_SIDES = 16, HIDES = 0.85, STEM_COUNTS = 6;
/** Where along a spray a clump may stand, and of how many such places they are chosen at most. */
const ALONG = [0.55, 0.95, 0.2], PLACES = 3600;

interface Ball { x: number; y: number; z: number; r: number }

/** As many clumps as the tree grew (`grown`), with `fill` times as much leaf between them (their radii squared, summed). */
export function clumpsOverCrown(t: TwigInstances, sk: Skeleton, grown: Clumps, fill: number): Clumps {
  const n = t.count, want = Math.min(grown.count, n);
  if (want < 2) return grown;
  const leaf = fill * grown.radius.reduce((p, r) => p + r * r, 0), mean = Math.sqrt(leaf / want);
  const middle = Array.from({ length: n }, (_, i) => { const e = 0.55 * t.scale[i]; return [t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]]; });
  const foot = middle.reduce((p, m) => Math.min(p, m[1]), Infinity), top = middle.reduce((p, m) => Math.max(p, m[1]), 0);
  // How much leaf is about each spray, and by that how wide a clump there is.
  const cubes = new Map<string, number[]>(), cube = (v: number): number => Math.floor(v / mean);
  middle.forEach((p, i) => { const key = p.map(cube).join(), at = cubes.get(key); if (at) at.push(i); else cubes.set(key, [i]); });
  const about = (p: readonly number[], reach: number): number[] => {
    const out: number[] = [], [a, b, c] = p.map(cube), far = Math.ceil(reach / mean);
    for (let i = a - far; i <= a + far; i++) for (let j = b - far; j <= b + far; j++) for (let k = c - far; k <= c + far; k++) for (const q of cubes.get(`${i},${j},${k}`) ?? []) if (Math.hypot(middle[q][0] - p[0], middle[q][1] - p[1], middle[q][2] - p[2]) < reach) out.push(q);
    return out;
  };
  const step = Math.max(1, (ALONG.length * n) / PLACES), at = Array.from({ length: Math.floor((ALONG.length * n) / step) }, (_, k) => {
    const q = Math.floor(k * step), i = Math.floor(q / ALONG.length), e = ALONG[q % ALONG.length] * t.scale[i];
    return [t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]];
  });
  const mass = at.map((p) => about(p, mean).reduce((s, q) => s + t.scale[q] ** 2, 0)), usual = mass.slice().sort((a, b) => a - b)[mass.length >> 1] || 1;
  const width = mass.map((s) => Math.min(MOST, Math.max(LEAST, (s / usual) ** 0.25))), usually = mean / Math.sqrt(width.reduce((p, w) => p + w * w, 0) / width.length);
  const places: Ball[] = at.map(([x, y, z], k) => { const r = usually * width[k]; return { x, y: Math.max(y, 0.96 * r + 0.01), z, r }; });

  // What the crown shows from each side: dots, each as much as there are leaves in it.
  const fine = mean / DOTS, views = Array.from({ length: ROUND + UNDER }, (_, v) => {
    const a = Math.PI * (v < ROUND ? v / ROUND : (2 * (v - ROUND) + 0.5) / UNDER), s = v < ROUND ? 0 : Math.sin(STEEP), c = Math.cos(a), d = Math.sin(a);
    return [c, d, -d * s, v < ROUND ? 1 : Math.cos(STEEP), c * s];
  });
  let far = 1, high = 1;
  for (const [x, y, z] of middle) { far = Math.max(far, Math.hypot(x, z) + 3 * mean); high = Math.max(high, y + 3 * mean); }
  const wide = Math.ceil((2 * far) / fine) + 1, low = -far, tall = Math.ceil((high + far - low) / fine) + 1, area = wide * tall;
  const disc = (v: number, x: number, y: number, z: number, r: number, each: (dot: number) => void): void => {
    const [ax, az, bx, by, bz] = views[v], u = (ax * x + az * z + far) / fine, w = (bx * x + by * y + bz * z - low) / fine, q = r / fine;
    for (let b = Math.max(0, Math.ceil(w - q)); b <= Math.min(tall - 1, w + q); b++) { const h = Math.sqrt(q * q - (b - w) ** 2); for (let a = Math.max(0, Math.ceil(u - h)); a <= Math.min(wide - 1, u + h); a++) each(v * area + b * wide + a); }
  };
  // The stem, where it stands in the crown.
  const from = foot + STEM_FROM * (top - foot), stem: number[][] = [], ends: number[][] = [];
  const bears = new Uint8Array(sk.count);
  for (let i = sk.count - 1; i > 0; i--) if (sk.parent[i] >= 0 && sk.radius[i] >= SHOWN) bears[sk.parent[i]] = 1;
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.radius[i] < SHOWN) continue;
    const way = [sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]], long = Math.hypot(...way) || 1;
    if (sk.order[i] === 0) for (let k = 0, m = Math.ceil(long / fine); k < m; k++) { const f = (k + 0.5) / m, y = sk.y[p] + f * way[1]; if (y > from) stem.push([sk.x[p] + f * way[0], y, sk.z[p] + f * way[2]]); }
    else if (!bears[i]) ends.push([sk.x[i], sk.y[i], sk.z[i], ...way.map((v) => v / long)]);
  }
  const dots = views.length * area, weight = new Float32Array(dots + STEM_SIDES * stem.length).fill(STEM_COUNTS, dots), over = new Uint8Array(weight.length);
  for (let i = 0; i < n; i++) for (const f of [0.15, 0.55, 0.95]) for (let v = 0; v < views.length; v++) disc(v, t.x[i] + f * t.scale[i] * t.dx[i], t.y[i] + f * t.scale[i] * t.dy[i], t.z[i] + f * t.scale[i] * t.dz[i], 0.5 * mean, (d) => { weight[d] = Math.min(1, weight[d] + 0.34); });
  const sides = Array.from({ length: STEM_SIDES }, (_, q) => [Math.cos((2 * Math.PI * q) / STEM_SIDES), Math.sin((2 * Math.PI * q) / STEM_SIDES)]);
  const shows = ({ x, y, z, r }: Ball): number[] => {
    const out: number[] = [];
    for (let v = 0; v < views.length; v++) disc(v, x, y, z, r, (d) => { if (weight[d]) out.push(d); });
    stem.forEach((p, i) => {
      const dx = x - p[0], dy = y - p[1], dz = z - p[2];
      if (Math.abs(dy) < HIDES * r) sides.forEach(([u, w], q) => { const l = dx * u + dz * w; if (l > 0 && Math.hypot(dx - l * u, dy, dz - l * w) < HIDES * r) out.push(dots + i * STEM_SIDES + q); });
    });
    return out;
  };

  // Each place's own dots, how much of them none shows yet, and how far it is from the nearest clump (`by`) that it would touch.
  const laid: Ball[] = [], seen: (number[] | undefined)[] = [], gain = new Float64Array(places.length).fill(Infinity), off = new Float64Array(places.length).fill(Infinity), by = new Int32Array(places.length);
  const lay = (b: Ball, of = shows(b)): void => {
    laid.push(b);
    for (const d of of) over[d]++;
    places.forEach((p, i) => { const d = Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z) - TOUCHES * (p.r + b.r); if (d < off[i]) [off[i], by[i]] = [d, laid.length - 1]; });
  };
  /** One more clump, from the `k`th on the way to a place: whether it stands there. */
  const toward = (to: readonly number[], k: number): boolean => {
    const b = laid[k], way = [to[0] - b.x, to[1] - b.y, to[2] - b.z], long = Math.hypot(...way), go = Math.min(1, (0.98 * TOUCHES * (mean + b.r)) / (long || 1));
    lay({ x: b.x + go * way[0], y: Math.max(b.y + go * way[1], 0.96 * mean + 0.01), z: b.z + go * way[2], r: mean });
    return go === 1;
  };
  lay(places.reduce((a, b) => (b.y > a.y ? b : a)));
  // First to the ends of the boughs, each from the nearest clump there is, so that they hang together.
  const open = ends.map(([x, y, z, a, b, c]) => ({ x, y, z, to: [x + 0.5 * WITHIN * mean * a, y + 0.5 * WITHIN * mean * b, z + 0.5 * WITHIN * mean * c] }));
  for (let known = 0, near = open.map(() => ({ d: Infinity, k: 0 })); open.length && laid.length < want; ) {
    for (; known < laid.length; known++) open.forEach((e, i) => { const d = Math.hypot(e.x - laid[known].x, e.y - laid[known].y, e.z - laid[known].z) - WITHIN * laid[known].r; if (d < near[i].d) near[i] = { d, k: known }; });
    const at = near.reduce((p, e, i) => (e.d < near[p].d ? i : p), 0), { d, k } = near[at];
    if (d > 0 && !toward(open[at].to, k)) continue;
    open.splice(at, 1);
    near.splice(at, 1);
  }
  // Then each time the place that shows the most, for each clump it takes to get there. (What one shows of its own only grows less: it is looked at again when its turn comes.)
  const worth = (i: number): number => (seen[i] ??= shows(places[i])).reduce((p, d) => p + weight[d] * (over[d] ? (over[d] > 1 ? 0 : AGAIN) : 1), 0);
  const takes = (i: number): number => 1 + Math.max(0, Math.ceil(off[i] / (1.96 * TOUCHES * mean)));
  while (laid.length < want) {
    let best = 0, most = -1;
    for (let i = 0; i < places.length; i++) {
      const by = takes(i);
      if (gain[i] / by <= most) continue;
      const v = (gain[i] = worth(i)) / by;
      if (v > most) [best, most] = [i, v];
    }
    if (off[best] > 0) toward([places[best].x, places[best].y, places[best].z], by[best]);
    else lay(places[best], seen[best]);
  }

  const m = laid.length;
  const none = (): Float32Array => new Float32Array(m);
  const out: Clumps = { count: m, x: none(), y: none(), z: none(), radius: none(), nx: none(), ny: none(), nz: none(), node: new Int32Array(m), depth: none(), tx: none(), ty: none(), tz: none() };
  laid.forEach((b, i) => {
    [out.x[i], out.y[i], out.z[i], out.radius[i]] = [b.x, b.y, b.z, b.r];
    // It faces and lies as the leaves in it do, and hangs on the wood of the nearest of them.
    const p = [b.x, b.y, b.z];
    let own = about(p, 1.2 * b.r);
    const off = (q: number): number => Math.hypot(middle[q][0] - b.x, middle[q][1] - b.y, middle[q][2] - b.z);
    if (!own.length) own = [middle.reduce((a, _, q) => (off(q) < off(a) ? q : a), 0)];
    const sum = [0, 0, 0, 0, 0, 0];
    for (const q of own) [t.lobeNx[q], t.lobeNy[q], t.lobeNz[q], t.dx[q], t.dy[q], t.dz[q]].forEach((v, k) => { sum[k] += t.scale[q] ** 2 * v; });
    const face = Math.hypot(sum[0], sum[1], sum[2]), long = Math.hypot(sum[3], sum[4], sum[5]);
    [out.nx[i], out.ny[i], out.nz[i]] = face > 1e-6 ? [sum[0] / face, sum[1] / face, sum[2] / face] : [0, 1, 0];
    [out.tx[i], out.ty[i], out.tz[i]] = long > 1e-6 ? [sum[3] / long, sum[4] / long, sum[5] / long] : [0, 1, 0];
    out.node[i] = t.nodeIndex[own.reduce((a, q) => (off(q) < off(a) ? q : a))];
  });
  return out;
}
