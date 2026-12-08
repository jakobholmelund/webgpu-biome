import { Random } from "../random.ts";
import type { TreeSize } from "../tree.ts";

type Point = { x: number; y: number; z: number };
export interface PineWood extends Point {
  parent: number;
  order: number;
  radius: number;
}
export interface PineSite {
  node: number;
  radius: number;
  priority: number;
}
interface Patch extends Point {
  width: number;
  tips: number;
}

const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
const delta = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z;
const magnitude = (a: Point) => Math.hypot(a.x, a.y, a.z);
const distance = (a: Point, b: Point) => magnitude(delta(a, b));
function direction(a: Point, b: Point): Point {
  const d = delta(b, a), len = magnitude(d) || 1;
  return { x: d.x / len, y: d.y / len, z: d.z / len };
}
function group(children: Patch[]): Patch {
  const tips = children.reduce((sum, p) => sum + p.tips, 0);
  let x = 0, y = 0, z = 0;
  for (const p of children) {
    x += p.x * p.tips;
    y += p.y * p.tips;
    z += p.z * p.tips;
  }
  return { x: x / tips, y: y / tips, z: z / tips, width: 0, tips };
}

/** Redistribute the live seasonal shoots into nested, spatially separated branch families.
 * The seasonal crown supplies the occupied regions in 3D. Each fork inherits only its
 * daughters' region, so a large limb and a small shoot both divide a finite span of sky. */
export function nestedPine(
  wood: PineWood[],
  leaves: PineSite[],
  size: TreeSize,
  floor: number,
  seed: number,
): boolean {
  if (leaves.length < 12 || size.height - floor < 0.8) return false;
  const rng = new Random(seed ^ 0x163e79);
  const source = leaves.map((s) => wood[s.node]);
  const centres = [source[rng.int(source.length)]];
  const gap = new Float64Array(source.length).fill(Infinity);
  const limit = Math.min(36, Math.max(6, Math.round(1.35 * Math.sqrt(source.length))));
  while (centres.length < limit) {
    const last = centres[centres.length - 1];
    let best = 0;
    for (let i = 0; i < source.length; i++) {
      gap[i] = Math.min(gap[i], distance(source[i], last));
      if (gap[i] > gap[best]) best = i;
    }
    if (gap[best] < Math.max(0.16, size.crownRadius * 0.085)) break;
    centres.push(source[best]);
  }
  if (centres.length < 4) return false;
  const liveCentre = group(centres.map((p) => ({ ...p, width: 0, tips: 1 })));
  const yaw = rng.range(0, 2 * Math.PI);
  const lean = {
    x: 0.65 * Math.cos(yaw) + 0.35 * liveCentre.x / size.crownRadius,
    z: 0.65 * Math.sin(yaw) + 0.35 * liveCentre.z / size.crownRadius,
  };
  const unit = Math.min(size.crownRadius / 8.8, (size.height - floor) / 9.2);
  const needleRadius = Math.min(0.64, 0.59 * unit);
  function inside(p: Point): Point {
    const available = size.crownRadius - needleRadius, r = Math.hypot(p.x, p.z);
    // Near the envelope compress the remaining extension smoothly. A hard clip
    // lays neighbouring shoots in the same plane on the side of the crown.
    const soft = (v: number, end: number, band: number) =>
      v < end - band ? v : end - band + band * Math.tanh((v - end + band) / band);
    const radial = soft(r, available, Math.max(0.04, available * 0.16)) / Math.max(r, 1e-8);
    const high = soft(p.y, size.height - needleRadius, Math.max(0.08, unit * 0.8));
    return {
      x: p.x * radial,
      z: p.z * radial,
      y: -soft(-high, -floor - 0.52 * needleRadius, Math.max(0.08, unit * 0.6)),
    };
  }
  const patches = centres.map((c) => {
    const nearest = Math.min(...centres.filter((p) => p !== c).map((p) => distance(c, p)));
    const width = Math.min(2.10 * unit, nearest * rng.range(0.58, 0.88));
    const lifted = (c.y - floor) / (size.height - floor);
    const centre = inside({ x: c.x + lean.x * unit * lifted, y: c.y, z: c.z + lean.z * unit * lifted });
    return { ...centre, width, tips: Math.round(rng.range(28, 54) * (0.74 + 0.38 * lifted)) };
  });
  // Follow one continuous length of the lower bole if the original stem has divided.
  let topOfBole = -1;
  for (let i = 0; i < wood.length; i++) {
    const n = wood[i];
    if (n.order === 0 && n.y < floor * 0.53 && (topOfBole < 0 || n.y > wood[topOfBole].y)) topOfBole = i;
  }
  if (topOfBole < 0) return false;
  const basal: PineWood[] = [];
  for (let i = topOfBole; i >= 0; i = wood[i].parent) basal.push(wood[i]);
  basal.reverse();
  wood.length = 0;
  leaves.length = 0;
  const add = (parent: number, p: Point, order: number, radius = 0) =>
    wood.push({ ...p, parent, order, radius }) - 1;
  let trunk = -1;
  for (const b of basal) {
    const t = b.y / size.height, leanAt = size.crownRadius * t * (0.60 + t * 0.72);
    trunk = add(trunk, { x: b.x + lean.x * leanAt, y: b.y, z: b.z + lean.z * leanAt }, 0, b.radius);
  }
  const firstFork = trunk;
  const shoots: number[] = [];
  const forward = { x: 0, y: 1, z: 0 };
  // Annual extension follows the parent, while a side bud departs at a wider
  // angle in the same local fan. The fan rolls gradually between generations.
  function spray(
    base: number,
    axis: Point,
    roll: number,
    run: number,
    buds: number,
    order: number,
    side: number,
  ): void {
    const az = Math.atan2(axis.z, axis.x), pitch = Math.asin(Math.max(-1, Math.min(1, axis.y)));
    const turn = (angle: number, twist: number): Point => {
      const lateral = { x: -Math.sin(az), y: 0, z: Math.cos(az) };
      const vertical = {
        x: -Math.cos(az) * Math.sin(pitch),
        y: Math.cos(pitch),
        z: -Math.sin(az) * Math.sin(pitch),
      };
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const d = {
        x: axis.x * ca + sa * (lateral.x * Math.cos(twist) + vertical.x * Math.sin(twist)),
        y: axis.y * ca + sa * vertical.y * Math.sin(twist) + 0.055,
        z: axis.z * ca + sa * (lateral.z * Math.cos(twist) + vertical.z * Math.sin(twist)),
      };
      const len = magnitude(d);
      return { x: d.x / len, y: d.y / len, z: d.z / len };
    };
    const step = (id: number, d: Point, length: number) => {
      const p = wood[id];
      const node = add(id, { x: p.x + length * d.x, y: p.y + length * d.y, z: p.z + length * d.z }, order);
      shoots.push(node);
      return node;
    };
    const bend = turn(rng.range(-0.16, 0.16), roll);
    const knee = step(base, axis, 0.52 * run);
    const tip = step(knee, bend, 0.48 * run);
    if (buds <= 1 || run < 0.042 * unit) {
      leaves.push({ node: tip, radius: needleRadius * rng.range(0.62, 1.15), priority: rng.range(0.6, 1) });
      return;
    }
    const smaller = Math.max(1, Math.round(buds * rng.range(0.30, 0.46)));
    const leading = turn(-side * rng.range(0.15, 0.45), roll);
    const lateral = turn(side * rng.range(0.68, 1.10), roll + side * rng.range(0.02, 0.29));
    const nextRoll = roll + rng.range(-0.40, 0.40);
    spray(tip, leading, nextRoll, run * rng.range(0.68, 0.85), buds - smaller, order, -side);
    spray(
      rng.chance(0.58) ? knee : tip,
      lateral,
      nextRoll + rng.range(-0.42, 0.42),
      run * rng.range(0.56, 0.77),
      smaller,
      order + 1,
      rng.chance(0.68) ? side : -side,
    );
  }
  function grow(base: number, points: Patch[], incoming: Point, order: number): void {
    const start = wood[base],
      centre = group(points),
      heading = direction(start, centre),
      span = distance(start, centre);
    if (points.length === 1) {
      const patch = points[0], run = Math.min(span * 0.34, patch.width * 0.85);
      const advance = Math.max(0, 1 - 2.7 * run / Math.max(span, 0.001));
      let root = base;
      if (advance > 0.06) {
        const p = mix(start, patch, advance);
        const heel = mix(start, p, 0.48);
        heel.y -= 0.11 * advance * span;
        root = add(add(base, heel, order), p, order);
      }
      spray(root, heading, rng.range(-0.75, 0.75), run, patch.tips, order, rng.chance(0.5) ? 1 : -1);
      return;
    }
    // Divide across this shoot to leave an opening between its daughters.
    // Use the most separated pair in the local cross section rather than
    // assigning a world-space left/right plane to every split.
    let axis = forward, best = -1;
    for (let i = 0; i < points.length; i++) {
      for (let j = 0; j < i; j++) {
        const d = delta(points[i], points[j]), along = dot(d, heading);
        const projected = {
          x: d.x - 0.86 * along * heading.x,
          y: d.y - 0.86 * along * heading.y,
          z: d.z - 0.86 * along * heading.z,
        };
        const score = dot(projected, projected);
        if (score > best) {
          best = score;
          axis = projected;
        }
      }
    }
    const sorted = [...points].sort((a, b) => dot(a, axis) - dot(b, axis));
    const cut = Math.max(1, Math.min(sorted.length - 1, Math.round(sorted.length * rng.range(0.29, 0.58))));
    const halves = [sorted.slice(0, cut), sorted.slice(cut)];
    const means = halves.map(group);
    const leader = means[0].tips > means[1].tips ? 0 : 1;
    const aim = mix(centre, means[leader], 0.21), split = delta(means[0], means[1]);
    const across = Math.sqrt(Math.max(0, dot(split, split) - dot(split, heading) ** 2));
    const advance = Math.min(0.76, Math.max(0.26, 1 - 0.58 * across / Math.max(span * 0.66, 0.001)));
    const end = mix(start, aim, advance);
    const heel = mix(start, end, rng.range(0.51, 0.70)), stride = distance(start, end);
    heel.x += (incoming.x - heading.x) * stride * 0.21;
    heel.z += (incoming.z - heading.z) * stride * 0.21;
    heel.y += (incoming.y - heading.y) * stride * 0.17 - stride * 0.065;
    const knee = add(base, heel, order), fork = add(knee, end, order);
    const dir = direction(heel, end);
    grow(fork, halves[leader], dir, order);
    grow(points.length > 2 && rng.chance(0.67) ? knee : fork, halves[1 - leader], dir, order + 1);
  }
  // The continuing stem follows the remaining upper shoot population. Lower,
  // outlying territories leave it at successively higher, distinct insertions.
  const remaining = patches.sort((a, b) => a.y - b.y);
  while (remaining.length > 3) {
    const anchor = remaining.shift()!;
    const band = [anchor];
    const take = Math.min(remaining.length - 2, 1 + rng.int(3));
    for (let j = 0; j < take; j++) {
      let best = 0;
      for (let i = 1; i < remaining.length; i++) {
        if (distance(anchor, remaining[i]) < distance(anchor, remaining[best])) best = i;
      }
      if (distance(anchor, remaining[best]) > 0.66 * size.crownRadius && band.length > 1) break;
      band.push(remaining.splice(best, 1)[0]);
    }
    const top = group(remaining), branch = group(band), base = wood[trunk];
    const y = Math.min(top.y, Math.max(base.y + 0.043 * size.height, base.y + 0.31 * (branch.y - base.y)));
    const t = Math.min(0.7, (y - base.y) / Math.max(top.y - base.y, 0.01));
    const next = mix(base, top, t);
    next.y = y;
    next.x += lean.x * (y - base.y) * 0.44;
    next.z += lean.z * (y - base.y) * 0.44;
    const port = add(trunk, next, 0);
    trunk = port;
    grow(port, band, direction(base, next), 1);
  }
  grow(trunk, remaining, forward, 0);
  // Fit each shoot to the crown once, after its daughters have inherited their frame.
  // Applying the same compression at every internode folds neighbouring tips together.
  for (const id of shoots) Object.assign(wood[id], inside(wood[id]));
  const load = new Float64Array(wood.length);
  for (const site of leaves) {
    const end = wood[site.node];
    site.radius = Math.min(
      site.radius,
      size.height - end.y,
      2 * (end.y - floor),
      size.crownRadius - Math.hypot(end.x, end.z),
    );
    // Start a living end with the section needed by its own terminal brush.
    load[site.node] = (0.011 * unit * site.radius / needleRadius) ** 2;
  }
  for (let i = wood.length - 1; i > firstFork; i--) {
    const n = wood[i], parent = wood[n.parent], length = distance(n, parent);
    const tip = Math.max(0.0038 * unit, Math.sqrt(load[i]));
    n.radius = tip;
    load[n.parent] += (tip + length * (n.order === 0 ? 0.026 : 0.023)) ** 2;
  }
  // Match the new load-bearing crown to the surveyed bole at its base.
  const scale = Math.min(1.65, wood[firstFork].radius / Math.max(1e-5, Math.sqrt(load[firstFork])));
  for (let i = firstFork + 1; i < wood.length; i++) wood[i].radius *= scale;
  return true;
}
