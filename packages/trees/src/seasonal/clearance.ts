// Resolve 3D woody contacts and inward-roofed edge laterals on fitted crowns.
// Rigid rotation around a branch attachment preserves internode lengths,
// parent links, along distances, and clump sizes.
import { OPEN_STAND, type Stand } from "../stand.ts";
import type { Clumps, GrownTree, Skeleton } from "../tree.ts";

const MIN_RADIUS = 0.015;
const MAX_ROOTS_PER_PASS = 48;

export interface BranchContact {
  a: number;
  b: number;
  depth: number;
}

export interface CoveredLateral {
  root: number;
  score: number;
}

export interface BranchClearanceAudit {
  edgeDetail?: number;
  upperContact?: BranchContact;
  upperPairs: number;
  pairs: number;
  worst: number;
  covered: number;
  shelter: number;
  deepest: BranchContact[];
  mostCovered: CoveredLateral[];
}

interface Topology {
  children: number[][];
  contains: (root: number, n: number) => boolean;
  subtree: (n: number) => number[];
}

interface WoodSegment {
  n: number;
  p: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  length: number;
  r: number;
  tip: number;
}

interface TurnTransform {
  point: (x: number, y: number, z: number) => [number, number, number];
  vector: (x: number, y: number, z: number) => [number, number, number];
}

interface RoofCover {
  n: number;
  cover: { x: number; y: number; z: number; r: number }[];
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function radians(angle: number): number {
  return (angle * Math.PI) / 180;
}

function topology(s: Skeleton): Topology {
  const children: number[][] = Array.from({ length: s.count }, () => []);
  const enter = new Int32Array(s.count);
  const leave = new Int32Array(s.count);
  const sequence: number[] = [];
  for (let n = 0; n < s.count; n++) if (s.parent[n] >= 0) children[s.parent[n]].push(n);
  function visit(n: number): void {
    enter[n] = sequence.length;
    sequence.push(n);
    for (const child of children[n]) visit(child);
    leave[n] = sequence.length;
  }
  for (let n = 0; n < s.count; n++) if (s.parent[n] < 0) visit(n);
  return {
    children,
    contains: (root, n) => enter[n] >= enter[root] && enter[n] < leave[root],
    subtree: (n) => sequence.slice(enter[n], leave[n]),
  };
}

function segment(s: Skeleton, n: number): WoodSegment {
  const p = s.parent[n];
  const x = s.x[p];
  const y = s.y[p];
  const z = s.z[p];
  const dx = s.x[n] - x;
  const dy = s.y[n] - y;
  const dz = s.z[n] - z;
  const length = Math.hypot(dx, dy, dz);
  // A daughter starts at its own collar; using parent trunk radius across it would fabricate fork contacts.
  const r = s.order[p] === s.order[n] ? s.radius[p] : Math.min(s.radius[p], 1.5 * s.radius[n]);
  return { n, p, x, y, z, dx, dy, dz, length, r, tip: s.radius[n] };
}

/** Closest separation between two finite wood segments, excluding short fork collars. */
function contact(a: WoodSegment, b: WoodSegment, s: Skeleton): number {
  if (a.p === b.p || a.n === b.p || a.p === b.n) return 0;
  const x = a.x - b.x;
  const y = a.y - b.y;
  const z = a.z - b.z;
  const aa = a.length * a.length;
  const bb = b.length * b.length;
  const ab = a.dx * b.dx + a.dy * b.dy + a.dz * b.dz;
  const ar = a.dx * x + a.dy * y + a.dz * z;
  const br = b.dx * x + b.dy * y + b.dz * z;
  const det = aa * bb - ab * ab;
  let u = det > 1e-12 * aa * bb ? clamp01((ab * br - bb * ar) / det) : 0;
  const v = clamp01((ab * u + br) / bb);
  u = clamp01((ab * v - ar) / aa);
  const distance = Math.hypot(x + u * a.dx - v * b.dx, y + u * a.dy - v * b.dy, z + u * a.dz - v * b.dz);
  const radii = a.r + (a.tip - a.r) * u + b.r + (b.tip - b.r) * v;
  if (distance >= radii) return 0;

  let i = a.n;
  let j = b.n;
  while (i !== j && i >= 0 && j >= 0) {
    if (s.along[i] >= s.along[j]) i = s.parent[i];
    else j = s.parent[j];
  }
  const alongA = s.along[a.p] + u * a.length;
  const alongB = s.along[b.p] + v * b.length;
  const path =
    i < 0 || j < 0
      ? Infinity
      : i === a.n || i === b.n
        ? Math.abs(alongA - alongB)
        : alongA + alongB - 2 * s.along[i];
  return path > Math.max(0.4, 4 * radii) ? radii - distance : 0;
}

class WoodSpatialIndex {
  private readonly s: Skeleton;
  private readonly cells = new Map<number, WoodSegment[]>();
  private readonly segByNode: (WoodSegment | null)[];
  private readonly cellKeysByNode: number[][];
  private readonly stamp: Uint32Array;
  private clock = 0;

  constructor(s: Skeleton) {
    this.s = s;
    this.segByNode = new Array<WoodSegment | null>(s.count).fill(null);
    this.cellKeysByNode = Array.from({ length: s.count }, () => []);
    this.stamp = new Uint32Array(s.count);
    for (let n = 1; n < s.count; n++) {
      this.insertNode(n);
    }
  }

  private collectKeys(a: WoodSegment): number[] {
    const pad = Math.max(a.r, a.tip);
    const x0 = Math.floor(a.x + Math.min(0, a.dx) - pad);
    const x1 = Math.floor(a.x + Math.max(0, a.dx) + pad);
    const y0 = Math.floor(a.y + Math.min(0, a.dy) - pad);
    const y1 = Math.floor(a.y + Math.max(0, a.dy) + pad);
    const z0 = Math.floor(a.z + Math.min(0, a.dz) - pad);
    const z1 = Math.floor(a.z + Math.max(0, a.dz) + pad);
    const keys: number[] = [];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          keys.push((y * 193 + x) * 193 + z);
        }
      }
    }
    return keys;
  }

  private removeNode(n: number): void {
    const old = this.segByNode[n];
    if (!old) return;
    for (const key of this.cellKeysByNode[n]) {
      const bucket = this.cells.get(key);
      if (!bucket) continue;
      const idx = bucket.indexOf(old);
      if (idx >= 0) {
        const last = bucket.pop()!;
        if (idx < bucket.length) bucket[idx] = last;
      }
      if (!bucket.length) this.cells.delete(key);
    }
    this.segByNode[n] = null;
    this.cellKeysByNode[n] = [];
  }

  private insertNode(n: number): void {
    if (n < 1 || this.s.parent[n] < 0 || this.s.radius[n] < MIN_RADIUS) return;
    const a = segment(this.s, n);
    if (a.length < 1e-5) return;
    this.segByNode[n] = a;
    const keys = this.collectKeys(a);
    this.cellKeysByNode[n] = keys;
    for (const key of keys) {
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = [];
        this.cells.set(key, bucket);
      }
      bucket.push(a);
    }
  }

  activeSegments(): WoodSegment[] {
    const out: WoodSegment[] = [];
    for (let n = 1; n < this.segByNode.length; n++) {
      const seg = this.segByNode[n];
      if (seg) out.push(seg);
    }
    return out;
  }

  segmentOf(n: number): WoodSegment | null {
    return this.segByNode[n] ?? null;
  }

  updateSubtree(nodes: readonly number[]): void {
    for (const n of nodes) {
      this.removeNode(n);
      this.insertNode(n);
    }
  }

  nearby(a: WoodSegment, visit: (b: WoodSegment) => void): void {
    this.clock++;
    const clock = this.clock;
    const pad = Math.max(a.r, a.tip);
    const x0 = Math.floor(a.x + Math.min(0, a.dx) - pad);
    const x1 = Math.floor(a.x + Math.max(0, a.dx) + pad);
    const y0 = Math.floor(a.y + Math.min(0, a.dy) - pad);
    const y1 = Math.floor(a.y + Math.max(0, a.dy) + pad);
    const z0 = Math.floor(a.z + Math.min(0, a.dz) - pad);
    const z1 = Math.floor(a.z + Math.max(0, a.dz) + pad);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const bucket = this.cells.get((y * 193 + x) * 193 + z);
          if (!bucket) continue;
          for (const b of bucket) {
            if (this.stamp[b.n] !== clock) {
              this.stamp[b.n] = clock;
              visit(b);
            }
          }
        }
      }
    }
  }
}

function contacts(index: WoodSpatialIndex, s: Skeleton): BranchContact[] {
  const pairs: BranchContact[] = [];
  for (const a of index.activeSegments()) {
    index.nearby(a, (b) => {
      if (b.n >= a.n) return;
      const depth = contact(a, b, s);
      if (depth > 0) pairs.push({ a: a.n, b: b.n, depth });
    });
  }
  return pairs;
}

function rotation(s: Skeleton, root: number, yaw: number, pitch = 0): TurnTransform {
  const p = s.parent[root];
  const ox = s.x[p];
  const oy = s.y[p];
  const oz = s.z[p];
  const azimuth = Math.atan2(s.z[root] - oz, s.x[root] - ox);
  const hx = Math.cos(azimuth);
  const hz = Math.sin(azimuth);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  function vector(x: number, y: number, z: number): [number, number, number] {
    const radial = x * hx + z * hz;
    const change = radial * (cp - 1) + y * sp;
    const u = x + hx * change;
    const w = z + hz * change;
    return [cy * u - sy * w, y * cp - radial * sp, sy * u + cy * w];
  }
  function point(x: number, y: number, z: number): [number, number, number] {
    const [u, v, w] = vector(x - ox, y - oy, z - oz);
    return [ox + u, oy + v, oz + w];
  }
  return { point, vector };
}

function roof(s: Skeleton, cl: Clumps, graph: Topology, root: number): RoofCover | undefined {
  const p = s.parent[root];
  let n = root;
  while (s.along[n] - s.along[p] < 2 && graph.children[n].length) {
    n = graph.children[n].reduce((a, b) => (s.radius[a] >= s.radius[b] ? a : b));
  }
  if (Math.hypot(s.x[n] - s.x[p], s.z[n] - s.z[p]) < 0.5) return undefined;
  const cover: { x: number; y: number; z: number; r: number }[] = [];
  for (let i = 0; i < cl.count; i++) {
    if (graph.contains(root, cl.node[i])) continue;
    cover.push({ x: cl.x[i], y: cl.y[i], z: cl.z[i], r: cl.radius[i] });
  }
  return { n, cover };
}

function shelter(s: Skeleton, root: number, roofCover: RoofCover | undefined, turn: TurnTransform, stand: Stand): number {
  if (!roofCover) return 0;
  const p = s.parent[root];
  const [x, y, z] = turn.point(s.x[roofCover.n], s.y[roofCover.n], s.z[roofCover.n]);
  const reach = Math.hypot(s.x[p], s.z[p]) - Math.hypot(x, z);
  if (reach <= 0.05) return 0;
  let blocked = 0;
  for (const tilt of [-0.25, 0, 0.35]) {
    let transmission = 1;
    for (const c of roofCover.cover) {
      const rise = c.y - y;
      if (rise <= 0 || rise >= 8) continue;
      const distance = Math.hypot(c.x - x - tilt * rise * stand.openX, c.z - z - tilt * rise * stand.openZ);
      transmission *= 1 - clamp01(1 - distance / (c.r + 0.3));
    }
    blocked += 1 - transmission;
  }
  return (reach * blocked) / 3;
}

function isLateral(s: Skeleton, n: number): boolean {
  const p = s.parent[n];
  return p >= 0 && s.order[n] > s.order[p] && s.radius[n] >= MIN_RADIUS;
}

function review(tree: GrownTree, stand: Stand) {
  const s = tree.skeleton;
  const graph = topology(s);
  const index = new WoodSpatialIndex(s);
  const pairs = contacts(index, s);
  const covered: CoveredLateral[] = [];
  if (stand.lopsided > 0) {
    for (let n = 1; n < s.count; n++) {
      if (isLateral(s, n)) {
        const score = shelter(s, n, roof(s, tree.clumps, graph, n), rotation(s, n, 0), stand);
        if (score > 0.1) covered.push({ root: n, score });
      }
    }
  }
  return { graph, index, pairs, covered };
}

/** Measure 3D woody contacts (radius >= 1.5 cm) and roofed inward-reaching edge laterals. */
export function auditBranchClearance(tree: GrownTree, stand: Stand = OPEN_STAND): BranchClearanceAudit {
  const { pairs, covered } = review(tree, stand);
  const ordered = [...pairs].sort((a, b) => b.depth - a.depth);
  const upper = ordered.filter((pair) => tree.skeleton.y[pair.a] > tree.size.height * 0.7);
  const visibleUnderstory = covered.reduce<CoveredLateral | undefined>((best, branch) => {
    const weight = (b: CoveredLateral) => b.score * tree.skeleton.radius[b.root];
    return !best || weight(branch) > weight(best) ? branch : best;
  }, undefined);
  return {
    edgeDetail: visibleUnderstory?.root,
    upperContact: upper[0],
    upperPairs: upper.length,
    pairs: pairs.length,
    worst: ordered[0]?.depth ?? 0,
    covered: covered.length,
    shelter: covered.reduce((total, b) => total + b.score, 0),
    deepest: ordered.slice(0, 3),
    mostCovered: [...covered].sort((a, b) => b.score - a.score).slice(0, 3),
  };
}

function tryTurn(
  tree: GrownTree,
  stand: Stand,
  graph: Topology,
  index: WoodSpatialIndex,
  root: number,
  used: { yaw: number; pitch: number },
): { yaw: number; pitch: number } | null {
  const s = tree.skeleton;
  const cl = tree.clumps;
  const nodes = graph.subtree(root);
  const wood: WoodSegment[] = [];
  for (const n of nodes) {
    const seg = index.segmentOf(n);
    if (seg) wood.push(seg);
  }
  const leaves: number[] = [];
  for (let i = 0; i < cl.count; i++) if (graph.contains(root, cl.node[i])) leaves.push(i);
  const cover = stand.lopsided > 0 && isLateral(s, root) ? roof(s, cl, graph, root) : undefined;

  function evaluate(degrees: number, pitch: number) {
    const turn = rotation(s, root, radians(degrees), radians(pitch));
    let conflict = 0;
    let count = 0;
    let spill = 0;
    for (const a of wood) {
      const [x, y, z] = turn.point(a.x, a.y, a.z);
      const [endX, endY, endZ] = turn.point(a.x + a.dx, a.y + a.dy, a.z + a.dz);
      const moved: WoodSegment = { ...a, x, y, z, dx: endX - x, dy: endY - y, dz: endZ - z };
      spill = Math.max(spill, -endY, endY - tree.size.height);
      index.nearby(moved, (b) => {
        if (graph.contains(root, b.n)) return;
        const depth = contact(moved, b, s);
        if (depth > 0) {
          conflict += depth;
          count++;
        }
      });
    }
    for (const i of leaves) {
      const [x, y, z] = turn.point(cl.x[i], cl.y[i], cl.z[i]);
      spill = Math.max(
        spill,
        Math.hypot(x, z) + cl.radius[i] - tree.size.crownRadius,
        cl.radius[i] + y - tree.size.height,
        tree.size.crownBase - y,
      );
    }
    return { conflict, count, spill, shade: shelter(s, root, cover, turn, stand) };
  }

  const before = evaluate(0, 0);
  if (!before.count && before.shade <= 0.1) return null;
  let best: { yaw: number; pitch: number } | null = null;
  let bestCost = before.conflict * 100 + before.count * 0.2 + before.shade;

  for (const pitch of [0, -8, 8, -16, 16]) {
    for (const degrees of [0, -8, 8, -18, 18, -32, 32, -48, 48]) {
      if ((pitch === 0 && degrees === 0) || Math.abs(used.yaw + degrees) > 65 || Math.abs(used.pitch + pitch) > 22) continue;
      const r = evaluate(degrees, pitch);
      if (r.spill > Math.max(0.015, before.spill + 0.001) || r.count > before.count || r.conflict > before.conflict + 1e-5) continue;
      const cost = r.conflict * 100 + r.count * 0.2 + r.shade + (Math.abs(degrees) + 1.8 * Math.abs(pitch)) * 0.001;
      if (cost < bestCost - 0.005) {
        bestCost = cost;
        best = { yaw: degrees, pitch };
      }
    }
  }
  if (!best) return null;

  const turn = rotation(s, root, radians(best.yaw), radians(best.pitch));
  for (const n of nodes) [s.x[n], s.y[n], s.z[n]] = turn.point(s.x[n], s.y[n], s.z[n]);
  for (const i of leaves) {
    const n = cl.node[i];
    cl.x[i] = s.x[n];
    cl.y[i] = s.y[n];
    cl.z[i] = s.z[n];
    [cl.tx[i], cl.ty[i], cl.tz[i]] = turn.vector(cl.tx[i], cl.ty[i], cl.tz[i]);
    [cl.nx[i], cl.ny[i], cl.nz[i]] = turn.vector(cl.nx[i], cl.ny[i], cl.nz[i]);
  }
  index.updateSubtree(nodes);
  return best;
}

/** Rotate conflicting lateral branch systems around their attachments to clear 3D wood contacts and inward edge crowding. */
export function fitBranchClearance(tree: GrownTree, stand: Stand = OPEN_STAND, maxPasses?: number): GrownTree {
  const s = tree.skeleton;
  if (s.count <= 2) return tree;
  const passes = maxPasses ?? ((stand.lopsided ?? 0) > 0 ? 3 : 2);
  const used = new Map<number, { yaw: number; pitch: number }>();

  for (let pass = 0; pass < passes; pass++) {
    const state = review(tree, stand);
    const { graph, index, pairs, covered } = state;
    const roots = new Set<number>();
    for (const pair of pairs.sort((a, b) => b.depth - a.depth)) {
      const ends: [number, number][] = [
        [pair.a, pair.b],
        [pair.b, pair.a],
      ];
      ends.sort((a, b) => s.radius[a[0]] - s.radius[b[0]]);
      for (const [hit, other] of ends) {
        for (let n = hit; n > 0 && !graph.contains(n, other); n = s.parent[n]) {
          if (isLateral(s, n)) {
            roots.add(n);
            if (roots.size >= MAX_ROOTS_PER_PASS) break;
          }
        }
        if (roots.size >= MAX_ROOTS_PER_PASS) break;
      }
      if (roots.size >= MAX_ROOTS_PER_PASS) break;
    }
    if (roots.size < MAX_ROOTS_PER_PASS) {
      for (const { root } of covered.sort((a, b) => b.score - a.score)) {
        roots.add(root);
        if (roots.size >= MAX_ROOTS_PER_PASS) break;
      }
    }
    let changed = false;
    for (const root of roots) {
      const previous = used.get(root) ?? { yaw: 0, pitch: 0 };
      const angle = tryTurn(tree, stand, graph, index, root, previous);
      if (angle) {
        used.set(root, { yaw: previous.yaw + angle.yaw, pitch: previous.pitch + angle.pitch });
        changed = true;
      }
    }
    if (!changed) break;
  }
  return tree;
}
