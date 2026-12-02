// The near mesh follows the area carried by a mature fork's two large outgoing limbs.
import type { Skeleton } from "./tree.ts";

interface Fork {
  limbs: [number, number];
  across: number[];
  heading: number[];
  reach: number;
  logStretch: number;
}

export interface ForkRing {
  across: number[];
  stretch: number;
  slope: number;
}

export function forkSections(sk: Skeleton, main: Int32Array, directions: number[][]): Map<number, Fork> {
  const groups = new Map<number, number[]>();
  const limbMinimum = Math.max(0.045, 0.13 * sk.radius[0]);
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.parent[p] < 0 || sk.radius[i] < Math.max(limbMinimum, 0.37 * sk.radius[p])) continue;
    // Keep the host's lower-stem mesh and its transition untouched.
    if (sk.y[p] - 3 * sk.radius[p] <= 2.65) continue;
    const group = groups.get(p);
    if (group) group.push(i);
    else groups.set(p, [i]);
  }
  const forks = new Map<number, Fork>();
  for (const [p, kids] of groups) {
    if (kids.length !== 2 || !kids.includes(main[p])) continue;
    if (sk.y[sk.parent[p]] < 2.65 || kids.some(i => sk.y[i] < 2.65)) continue;
    const [a, b] = kids;
    const da = directions[a], db = directions[b];
    const spread = Math.hypot(da[0] - db[0], da[1] - db[1], da[2] - db[2]);
    if (spread < 0.25 || spread > 1.93) continue;
    const wa = sk.radius[a] ** 2, wb = sk.radius[b] ** 2;
    const total = wa + wb;
    const balance = 4 * wa * wb / (total * total);
    const heading = da.map((v, j) => (v * wa + db[j] * wb) / total);
    const length = Math.hypot(...heading);
    if (length < 1e-5) continue;
    forks.set(p, { limbs: [a, b], heading: heading.map(x => x / length), across: da.map((v, j) => (v - db[j]) / spread),
      reach: 2.7 * sk.radius[p], logStretch: 0.24 * balance * Math.min(1, spread) });
  }
  return forks;
}

/** Bound the curvature of the same cubic Hermite centre line used by the wood renderer.
 * On the inside of a bend a ring folds back once curvature × its radial reach exceeds one. */
function bendRatio(chord: number[], start: number[], end: number[], length: number, radius: number): number {
  if (length < 1e-5) return Infinity;
  let worst = 0;
  for (let j = 0; j <= 8; j++) {
    const t = j / 8, t2 = t * t;
    const dc = 6 * (t - t2), ds = 3 * t2 - 4 * t + 1, de = 3 * t2 - 2 * t;
    const ac = 6 - 12 * t, as = 6 * t - 4, ae = 6 * t - 2;
    const x = dc * chord[0] + ds * start[0] + de * end[0];
    const y = dc * chord[1] + ds * start[1] + de * end[1];
    const z = dc * chord[2] + ds * start[2] + de * end[2];
    const ax = ac * chord[0] + as * start[0] + ae * end[0];
    const ay = ac * chord[1] + as * start[1] + ae * end[1];
    const az = ac * chord[2] + as * start[2] + ae * end[2];
    const speed = Math.hypot(x, y, z);
    if (speed < 1e-5) return Infinity;
    worst = Math.max(worst, Math.hypot(y * az - z * ay, z * ax - x * az, x * ay - y * ax) / speed ** 3);
  }
  return worst * radius / length;
}

/** Give a fork its full conducting-area shape when its adjacent segments have bending room.
 * Short internodes ease toward the existing sweep so that their inner rings stay in order. */
export function steerForks(forks: Map<number, Fork>, sk: Skeleton, main: Int32Array, directions: number[][], lengths: Float64Array, tangents: number[][]): void {
  for (const [i, fork] of forks) {
    const p = sk.parent[i], c = main[i];
    const original = tangents[i];
    const target = fork.heading.map((v, j) => v + directions[i][j]);
    const mag = Math.hypot(...target);
    if (mag < 1e-5) { forks.delete(i); continue; }
    const candidate = (weight: number) => {
      const mixed = target.map((v, j) => (1 - weight) * original[j] + weight * v / mag);
      const l = Math.hypot(...mixed);
      return mixed.map(v => v / l);
    };
    const safe = (w: number) => {
      const d = candidate(w), width = Math.exp(w * fork.logStretch);
      const below = bendRatio(directions[i], tangents[p], d, lengths[i], Math.max(sk.radius[p], sk.radius[i]) * width);
      const above = bendRatio(directions[c], d, tangents[c], lengths[c], Math.max(sk.radius[i], sk.radius[c]) * width);
      return Math.max(below, above) <= 0.90;
    };
    let amount = 1;
    if (!safe(1)) {
      if (!safe(0)) { forks.delete(i); continue; }
      let hi = 1, lo = 0;
      for (let step = 0; step < 6; step++) {
        const mid = (lo + hi) / 2;
        if (safe(mid)) lo = mid;
        else hi = mid;
      }
      amount = lo;
    }
    tangents[i] = candidate(amount);
    fork.logStretch *= amount;
  }
}

/** The supporting tube broadens in the plane of the split. Its smooth falloff reaches zero slope
 * both at the fork and where circular wood resumes. Limit influence to this end of the internode. */
export function forkRing(fork: Fork | undefined, offset: number, length: number): ForkRing | undefined {
  if (!fork) return;
  const extent = Math.min(fork.reach, 0.47 * length);
  const t = Math.abs(offset) / Math.max(1e-6, extent);
  if (t >= 1) return;
  return { across: fork.across, stretch: fork.logStretch * (1 - t * t * (3 - 2 * t)),
    slope: -Math.sign(offset) * fork.logStretch * 6 * t * (1 - t) / extent };
}
