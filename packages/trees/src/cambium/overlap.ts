import type { TwigInstances } from "../tree.ts";

/** Where the leaves of a hanging spray are, at a scale of 1: beside its axis, over it, and along it (as `twigs.ts` sets them out). */
const LEAVES: readonly (readonly [number, number, number])[] = [
  ...Array.from({ length: 10 }, (_, i) => { const f = (i + 0.5) / 10; return [i % 2 ? 0.04 : -0.04, -0.34 * f * f, 1.05 * f] as const; }),
  ...[1, -1].flatMap((side) => Array.from({ length: 6 }, (_, i) => { const f = (i + 0.5) / 6; return [side * 0.27 * Math.min(1, 1.5 * f) + (i % 2 ? 0.04 : -0.04), -0.28 * f * f, 0.17 + 0.66 * f] as const; })),
];
/** The sides a crown is looked at from, level and over half a turn, and those it is looked up into from under it; how steep that is (radians); and how fine (m): about a leaf. */
const ROUND = 8, UNDER = 4, STEEP = 0.7, FINE = 0.05;

/**
 * The sprays of a crown that show: without those of which hardly anything is seen from any side, as others hang before
 * and behind them. One by one the spray that adds the least goes, until each that is left alone covers `least` of what it
 * covers at all. Those on a crown's outside and in its thin places stay, so that it is as full to the eye as it was, and
 * its outline the same. Gives which stay, in their order.
 */
export function spraysThatShow(t: TwigInstances, least: number): number[] {
  const n = t.count, views: [number, number, number, number, number, number][] = [];
  for (let v = 0; v < ROUND + UNDER; v++) {
    // (Across the picture, and up it.)
    const a = Math.PI * (v < ROUND ? v / ROUND : (2 * (v - ROUND) + 0.5) / UNDER), up = v < ROUND ? 0 : Math.sin(STEEP), c = Math.cos(a), s = Math.sin(a);
    views.push([c, 0, s, -s * up, v < ROUND ? 1 : Math.cos(STEEP), c * up]);
  }
  let far = 1, deep = Infinity, high = -Infinity;
  for (let k = 0; k < n; k++) {
    far = Math.max(far, Math.hypot(t.x[k], t.z[k]) + 1.2 * t.scale[k]);
    deep = Math.min(deep, t.y[k] - 1.2 * t.scale[k]);
    high = Math.max(high, t.y[k] + 1.2 * t.scale[k]);
  }
  // (Looked up into, a crown on a tall bare stem is lower in the picture than its lowest spray is level.)
  const wide = Math.ceil((2 * far) / FINE) + 1, low = Math.min(deep - far, Math.cos(STEEP) * deep - Math.sin(STEEP) * far), tall = Math.ceil((high - low + far) / FINE) + 1, area = wide * tall;
  const over = new Uint16Array(area * views.length), whose = new Int32Array(area * views.length), dots: Int32Array[] = [], own = new Int32Array(n), at = new Int32Array(LEAVES.length * views.length);
  for (let k = 0; k < n; k++) {
    const dx = t.dx[k], dy = t.dy[k], dz = t.dz[k], ux = t.upx[k], uy = t.upy[k], uz = t.upz[k], sx = uy * dz - uz * dy, sy = uz * dx - ux * dz, sz = ux * dy - uy * dx, r = t.scale[k];
    let m = 0;
    for (const [a, b, c] of LEAVES) {
      const x = t.x[k] + r * (a * sx + b * ux + c * dx), y = t.y[k] + r * (a * sy + b * uy + c * dy), z = t.z[k] + r * (a * sz + b * uz + c * dz);
      views.forEach(([ax, , az, bx, by, bz], v) => {
        at[m++] = v * area + Math.floor((bx * x + by * y + bz * z - low) / FINE) * wide + Math.floor((ax * x + az * z + far) / FINE);
      });
    }
    // (Each dot once.)
    at.sort();
    dots.push(at.filter((d, i) => !i || d !== at[i - 1]));
    for (const d of dots[k]) { over[d]++; whose[d] ^= k; }
  }
  for (let k = 0; k < n; k++) for (const d of dots[k]) if (over[d] === 1) own[k]++;
  // (Sorted by what each adds, in steps of a hundredth: as one goes, those it hung before add more, and move up.)
  const steps = Math.ceil(100 * least), shelf: number[][] = Array.from({ length: steps }, () => []), share = (k: number): number => Math.floor((100 * own[k]) / dots[k].length);
  for (let k = 0; k < n; k++) if (share(k) < steps) shelf[share(k)].push(k);
  const gone = new Uint8Array(n);
  for (let s = 0; s < steps; s++) for (let i = 0; i < shelf[s].length; i++) {
    const k = shelf[s][i], now = share(k);
    if (now >= steps || gone[k]) continue;
    if (now > s) { shelf[now].push(k); continue; }
    gone[k] = 1;
    for (const d of dots[k]) {
      whose[d] ^= k;
      if (--over[d] === 1) own[whose[d]]++;
    }
  }
  return Array.from({ length: n }, (_, k) => k).filter((k) => !gone[k]);
}
