import { splitNearWoodPieces, TIER_SHAPES } from "../geometry.ts";
import type { GrownTree } from "../tree.ts";
import { separation, WoodIndex, type Point } from "./clearance.ts";

type Face = [Point, Point, Point];
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z]: Point, [u, v, w]: Point): Point => [y * w - z * v, z * u - x * w, x * v - y * u];

function cuts(face: Face, [a, b, c]: Face): boolean {
  const u = minus(b, a), v = minus(c, a);
  for (let i = 0; i < 3; i++) {
    const d = minus(face[(i + 1) % 3], face[i]), s = minus(face[i], a);
    const p = cross(d, v), q = cross(s, u), det = dot(u, p);
    if (Math.abs(det) < 1e-18) continue;
    const t = dot(v, q) / det, r = dot(s, p) / det, w = dot(d, q) / det;
    if (t > 1e-7 && t < 1 - 1e-7 && r > 0 && w > 0 && r + w < 1) return true;
  }
  return false;
}

/** The bark a tree is reviewed by. (Not as it is drawn now: with its lines evened out other limbs would just touch, and the same seed would grow another tree.) */
const BARK = { ...TIER_SHAPES[0], uneven: true };

export interface PathReview {
  parents: Map<number, number>;
  visible: Set<number>;
  crossings: Set<string>;
  involved: Set<number>;
  unresolved: number;
  forks: number;
}

/** Stable signed growth slots survive reindexing. Compare contacts of real
 * bark triangles only where nonlocal tapered wood envelopes overlap. */
export function reviewGrowth(tree: GrownTree, slots: Int32Array, live?: Map<number, number>): PathReview {
  const { parent, radius, count, x, y, z } = tree.skeleton;
  const height = tree.size.height, parents = new Map<number, number>();
  const crossings = new Set<string>(), involved = new Set<number>();
  const review: PathReview = {
    parents: live ?? parents,
    visible: new Set<number>(),
    crossings,
    involved,
    unresolved: 0,
    forks: tree.cambium?.scaffold?.establishedForks ?? 0,
  };
  const wood = new WoodIndex(height * 0.022), flags: [number, number][] = [];
  const groups = new Map<number, Face[]>();
  const point = (j: number): Point => [x[j], y[j], z[j]];
  function collar(j: number, k: number): boolean {
    for (let u = j, i = 0; u >= 0 && i <= 5; u = parent[u], i++) {
      for (let v = k, l = 0; v >= 0 && l <= 5; v = parent[v], l++) if (u === v) return true;
    }
    return false;
  }
  for (let j = 0; j < count; j++) {
    const p = parent[j];
    if (slots[j]) {
      review.visible.add(slots[j]);
      let k = p;
      while (k >= 0 && !slots[k]) k = parent[k];
      parents.set(slots[j], k >= 0 ? slots[k] : 0);
    }
    if (p < 0 || y[j] < height * 0.17 || radius[j] < height * 0.00075) continue;
    const a = point(p), b = point(j), r1 = radius[j], r0 = Math.min(radius[p], 1.25 * r1);
    for (const e of wood.near(a, b, Math.max(r0, r1), 0)) {
      if (collar(j, e.to) || separation(a, b, r0, r1, e) >= 0) continue;
      flags.push([j, e.to]);
      groups.set(j, []);
      groups.set(e.to, []);
    }
    wood.add({ tree, from: p, to: j, a, b, r0, r1 });
  }
  if (!flags.length) return review;
  const { upper } = splitNearWoodPieces([tree], BARK);
  const idx = upper.index, n = upper.vertexNodes;
  if (!n) throw new Error("Path review needs near-wood vertex provenance");
  const { position: { array: pos }, aRadial: { array: rad } } = upper.attributes;
  function vertex(i: number): Point {
    const r = rad[4 * i + 3];
    return [pos[3 * i] + rad[4 * i] * r, pos[3 * i + 1] + rad[4 * i + 1] * r, pos[3 * i + 2] + rad[4 * i + 2] * r];
  }
  for (let i = 0; i < idx.length; i += 3) {
    const p = idx[i], q = idx[i + 1], r = idx[i + 2];
    if (!groups.has(n[p]) && !groups.has(n[q]) && !groups.has(n[r])) continue;
    const f: Face = [vertex(p), vertex(q), vertex(r)];
    for (const k of new Set([n[p], n[q], n[r]])) groups.get(k)?.push(f);
  }
  for (const [j, k] of flags) {
    if (!groups.get(j)!.some((a) => groups.get(k)!.some((b) => cuts(a, b) || cuts(b, a)))) continue;
    const u = slots[j], v = slots[k];
    if (!u || !v) review.unresolved++;
    else crossings.add(Math.min(u, v) + "/" + Math.max(u, v));
    if (u) involved.add(u);
    if (v) involved.add(v);
  }
  return review;
}

export function rejectRoute(base: PathReview, trial: PathReview, steps: Iterable<number>): string | undefined {
  if (trial.forks !== base.forks) return "fork loss";
  // Missing or reparented wood cannot earn an improvement. Follow the
  // entire challenged ancestry, including all sections in the detour.
  const protectedSlots = new Set([...base.involved, ...steps]);
  for (const k of base.involved) if (!trial.visible.has(k)) return "missing section";
  for (const k of base.parents.keys()) if (k < 0) protectedSlots.add(k);
  for (const k of protectedSlots) {
    const p = base.parents.get(k);
    if (p === undefined || trial.parents.get(k) !== p) return k < 0 ? "leader loss" : "path loss";
    if (p) protectedSlots.add(p);
  }
  for (const pair of trial.crossings) if (!base.crossings.has(pair)) return "new contact";
  if (trial.unresolved > base.unresolved) return "unmapped contact";
  if (trial.crossings.size >= base.crossings.size) return "no improvement";
}
