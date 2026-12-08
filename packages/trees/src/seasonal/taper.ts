import type { GrownTree, Skeleton } from "../tree.ts";

/** Allocate cross-sectional area to the wood actually carried by each scaffold. */
export function balanceBranchTaper(skeleton: Skeleton, breastHeightY = 1.3716): void {
  const { count, parent, radius, x, y, z, order } = skeleton;
  const load = new Float64Array(count);
  const requested = new Float64Array(count);
  const childrenArea = new Float64Array(count);
  const taper = new Float64Array(count);
  const preserveHeight = Math.max(1.3716, breastHeightY);

  for (let i = count - 1; i >= 0; i--) {
    const raw = radius[i] ** 2;
    load[i] = Math.max(raw, load[i]);
    // Share any mismatch between widening parent support and tapering the distal limb.
    requested[i] = raw > 0 ? raw * (load[i] / raw) ** 0.65 : load[i];
    const p = parent[i];
    if (p < 0) continue;
    const metres = Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    taper[i] = 1 + 0.016 * metres;
    load[p] += load[i] * taper[i];
    childrenArea[p] += requested[i] * taper[i];
  }

  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p < 0) continue;
    // Preserve surveyed DBH and root flare on the lower bole untouched.
    if (order[i] === 0 && y[i] <= preserveHeight) continue;
    const share = childrenArea[p] > 0 ? Math.min(1, radius[p] ** 2 / childrenArea[p]) : 1;
    radius[i] = Math.max(1e-4, Math.sqrt(Math.min(requested[i], requested[i] * share)));
  }
}

/** Ease abrupt bends that try to carry a thick branch round a corner shorter than its diameter. */
export function easeScaffoldBends(tree: GrownTree): void {
  const s = tree.skeleton;
  const { count, parent, radius, x, y, z } = s;
  const main = new Int32Array(count).fill(-1);
  const strength = new Float64Array(count);

  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p < 0 || radius[i] < 0.045) continue;
    const g = parent[p];
    const dx = x[i] - x[p];
    const dy = y[i] - y[p];
    const dz = z[i] - z[p];
    let alignment = 1;
    if (g >= 0) {
      const gx = x[p] - x[g];
      const gy = y[p] - y[g];
      const gz = z[p] - z[g];
      alignment = (gx * dx + gy * dy + gz * dz) / (Math.hypot(gx, gy, gz) * Math.hypot(dx, dy, dz) || 1);
    }
    const score = radius[i] ** 2 * (0.7 + 0.3 * alignment);
    if (score > strength[p]) {
      main[p] = i;
      strength[p] = score;
    }
  }

  for (let pass = 0; pass < 3; pass++) {
    const updates: [number, number, number, number][] = [];
    for (let i = 1; i < count; i++) {
      const p = parent[i];
      const c = main[i];
      if (c < 0 || p < 0 || radius[i] < 0.075 || y[i] < 2.75) continue;
      const dx = x[i] - x[p];
      const dy = y[i] - y[p];
      const dz = z[i] - z[p];
      const ex = x[c] - x[i];
      const ey = y[c] - y[i];
      const ez = z[c] - z[i];
      const a = Math.hypot(dx, dy, dz);
      const b = Math.hypot(ex, ey, ez);
      if (a + b < 1e-8) continue;
      const cosine = Math.max(-1, Math.min(1, (dx * ex + dy * ey + dz * ez) / (a * b || 1)));
      const turn = Math.acos(cosine);
      if (turn < 0.34) continue;
      const bendRadius = Math.min(a, b) / (2 * Math.tan(turn * 0.5));
      const influence = Math.max(0, 1 - bendRadius / (4 * radius[i]));
      if (!influence) continue;
      const t = a / (a + b);
      const vx = x[p] + t * (x[c] - x[p]) - x[i];
      const vy = y[p] + t * (y[c] - y[p]) - y[i];
      const vz = z[p] + t * (z[c] - z[p]) - z[i];
      const f = Math.min(0.57 * influence, (0.48 * radius[i]) / (Math.hypot(vx, vy, vz) || 1));
      updates.push([i, vx * f, vy * f, vz * f]);
    }
    for (const [i, dx, dy, dz] of updates) {
      x[i] += dx;
      y[i] += dy;
      z[i] += dz;
    }
  }

  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p >= 0) s.along[i] = s.along[p] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
  }

  const leaves = tree.clumps;
  for (let i = 0; i < leaves.count; i++) {
    const n = leaves.node[i];
    const p = parent[n];
    leaves.x[i] = x[n];
    leaves.y[i] = y[n];
    leaves.z[i] = z[n];
    if (p < 0) continue;
    const dx = x[n] - x[p];
    const dy = y[n] - y[p];
    const dz = z[n] - z[p];
    const length = Math.hypot(dx, dy, dz) || 1;
    leaves.tx[i] = dx / length;
    leaves.ty[i] = dy / length;
    leaves.tz[i] = dz / length;
  }
}
