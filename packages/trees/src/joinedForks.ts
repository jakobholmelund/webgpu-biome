// Join the open tube rings of a mature fork with a single indexed bark surface.
// Plain arithmetic, no `three`: runs identically inside Web Workers and on the page.
import type { Builder, WoodLines } from "./geometry.ts";
import type { Skeleton } from "./tree.ts";

class Vec3 {
  x: number;
  y: number;
  z: number;
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z);
  }
  copy(v: Vec3): this {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }
  add(v: Vec3): this {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }
  sub(v: Vec3): this {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }
  addScaledVector(v: Vec3, s: number): this {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }
  multiplyScalar(s: number): this {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }
  negate(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }
  dot(v: Vec3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  length(): number {
    return Math.hypot(this.x, this.y, this.z);
  }
  normalize(): this {
    const l = this.length();
    if (l > 0) {
      this.x /= l;
      this.y /= l;
      this.z /= l;
    }
    return this;
  }
  angleTo(v: Vec3): number {
    const d = Math.sqrt(this.lengthSq() * v.lengthSq());
    return d > 0 ? Math.acos(Math.max(-1, Math.min(1, this.dot(v) / d))) : Math.PI * 0.5;
  }
  fromArray(arr: ArrayLike<number>, offset = 0): this {
    this.x = arr[offset];
    this.y = arr[offset + 1];
    this.z = arr[offset + 2];
    return this;
  }
  toArray(target: number[] = [], offset = 0): number[] {
    target[offset] = this.x;
    target[offset + 1] = this.y;
    target[offset + 2] = this.z;
    return target;
  }
}

interface HullFace {
  a: number;
  b: number;
  c: number;
  nx: number;
  ny: number;
  nz: number;
  d: number;
  alive: boolean;
}

/**
 * Pure-TS incremental 3D convex hull returning outward CCW triangles `[a, b, c]` over unit-sphere directions.
 * Uses tiny deterministic radial perturbation (1e-10) so coplanar port rings triangulate as a manifold without
 * ever disturbing real ring vertices (whose chord sagittas exceed 1e-4).
 */
function convexHullFaces(points: readonly Vec3[]): [Vec3, Vec3, Vec3][] {
  const n = points.length;
  if (n < 4) return [];

  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const jitter = 1 + 1e-10 * ((((i + 1) * 2654435761) >>> 0) / 4294967296 - 0.5);
    px[i] = points[i].x * jitter;
    py[i] = points[i].y * jitter;
    pz[i] = points[i].z * jitter;
  }

  // Deduplicate near-coincident directions
  const active: number[] = [];
  for (let i = 0; i < n; i++) {
    let dup = false;
    for (let j = 0; j < active.length; j++) {
      const k = active[j];
      const dx = px[i] - px[k];
      const dy = py[i] - py[k];
      const dz = pz[i] - pz[k];
      if (dx * dx + dy * dy + dz * dz < 1e-18) {
        dup = true;
        break;
      }
    }
    if (!dup) active.push(i);
  }
  if (active.length < 4) return [];

  // Select 4 non-coplanar tetrahedron vertices
  const i0 = active[0];
  let i1 = active[1];
  let bestD2 = -1;
  for (const idx of active) {
    const dx = px[idx] - px[i0];
    const dy = py[idx] - py[i0];
    const dz = pz[idx] - pz[i0];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > bestD2) {
      bestD2 = d2;
      i1 = idx;
    }
  }
  const ex = px[i1] - px[i0];
  const ey = py[i1] - py[i0];
  const ez = pz[i1] - pz[i0];
  let i2 = i1;
  let bestA2 = -1;
  for (const idx of active) {
    if (idx === i0 || idx === i1) continue;
    const fx = px[idx] - px[i0];
    const fy = py[idx] - py[i0];
    const fz = pz[idx] - pz[i0];
    const cx = ey * fz - ez * fy;
    const cy = ez * fx - ex * fz;
    const cz = ex * fy - ey * fx;
    const a2 = cx * cx + cy * cy + cz * cz;
    if (a2 > bestA2) {
      bestA2 = a2;
      i2 = idx;
    }
  }
  const gx = px[i2] - px[i0];
  const gy = py[i2] - py[i0];
  const gz = pz[i2] - pz[i0];
  const fnx = ey * gz - ez * gy;
  const fny = ez * gx - ex * gz;
  const fnz = ex * gy - ey * gx;
  let i3 = i2;
  let bestVol = -1;
  for (const idx of active) {
    if (idx === i0 || idx === i1 || idx === i2) continue;
    const vol = Math.abs((px[idx] - px[i0]) * fnx + (py[idx] - py[i0]) * fny + (pz[idx] - pz[i0]) * fnz);
    if (vol > bestVol) {
      bestVol = vol;
      i3 = idx;
    }
  }
  if (bestVol <= 1e-14) return [];

  const cx = 0.25 * (px[i0] + px[i1] + px[i2] + px[i3]);
  const cy = 0.25 * (py[i0] + py[i1] + py[i2] + py[i3]);
  const cz = 0.25 * (pz[i0] + pz[i1] + pz[i2] + pz[i3]);

  const faces: HullFace[] = [];
  const edgeToFace = new Map<number, number>();
  const edgeKey = (u: number, v: number) => u * n + v;

  const makeFace = (a: number, b: number, c: number, orient = false): number => {
    const abx = px[b] - px[a];
    const aby = py[b] - py[a];
    const abz = pz[b] - pz[a];
    const acx = px[c] - px[a];
    const acy = py[c] - py[a];
    const acz = pz[c] - pz[a];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    if (orient) {
      const outDot = nx * (px[a] - cx) + ny * (py[a] - cy) + nz * (pz[a] - cz);
      if (outDot < 0) {
        const tmp = b;
        b = c;
        c = tmp;
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const d = nx * px[a] + ny * py[a] + nz * pz[a];
    const fi = faces.length;
    faces.push({ a, b, c, nx, ny, nz, d, alive: true });
    edgeToFace.set(edgeKey(a, b), fi);
    edgeToFace.set(edgeKey(b, c), fi);
    edgeToFace.set(edgeKey(c, a), fi);
    return fi;
  };

  makeFace(i0, i1, i2, true);
  makeFace(i0, i1, i3, true);
  makeFace(i1, i2, i3, true);
  makeFace(i2, i0, i3, true);

  const seedSet = new Set([i0, i1, i2, i3]);
  const eps = 1e-13;
  for (const k of active) {
    if (seedSet.has(k)) continue;
    const kx = px[k];
    const ky = py[k];
    const kz = pz[k];

    let bestF = -1;
    let bestDist = eps;
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      if (!f.alive) continue;
      const dist = f.nx * kx + f.ny * ky + f.nz * kz - f.d;
      if (dist > bestDist) {
        bestDist = dist;
        bestF = fi;
      }
    }
    if (bestF < 0) continue;

    // Connected visible patch via half-edge BFS
    const visible = new Set<number>([bestF]);
    const queue = [bestF];
    for (let qi = 0; qi < queue.length; qi++) {
      const f = faces[queue[qi]];
      const pairs: [number, number][] = [
        [f.b, f.a],
        [f.c, f.b],
        [f.a, f.c],
      ];
      for (const [u, v] of pairs) {
        const nf = edgeToFace.get(edgeKey(u, v));
        if (nf === undefined || visible.has(nf) || !faces[nf].alive) continue;
        const g = faces[nf];
        if (g.nx * kx + g.ny * ky + g.nz * kz - g.d > eps) {
          visible.add(nf);
          queue.push(nf);
        }
      }
    }

    // Collect horizon directed edges (owned by visible faces, opposite non-visible) BEFORE mutating edgeToFace
    const horizon: [number, number][] = [];
    for (const fi of visible) {
      const f = faces[fi];
      const edges: [number, number][] = [
        [f.a, f.b],
        [f.b, f.c],
        [f.c, f.a],
      ];
      for (const [u, v] of edges) {
        const nf = edgeToFace.get(edgeKey(v, u));
        if (nf !== undefined && !visible.has(nf)) horizon.push([u, v]);
      }
    }

    for (const fi of visible) {
      const f = faces[fi];
      f.alive = false;
      edgeToFace.delete(edgeKey(f.a, f.b));
      edgeToFace.delete(edgeKey(f.b, f.c));
      edgeToFace.delete(edgeKey(f.c, f.a));
    }

    for (const [u, v] of horizon) {
      makeFace(u, v, k);
    }
  }

  const out: [Vec3, Vec3, Vec3][] = [];
  for (const f of faces) {
    if (f.alive) out.push([points[f.a], points[f.b], points[f.c]]);
  }
  return out;
}

const stride = 9;
interface Port {
  node: number;
  incoming: boolean;
  /** The wood that comes in runs on into it. */
  main: boolean;
  station: number;
  row: number[];
  direction: Vec3;
  aperture: number;
  first: number;
  sides: number;
}
interface Junction {
  node: number;
  origin: Vec3;
  ports: Port[];
  /** Each port's wood as it is drawn, from where its line starts at the node to the port: rows of the line. */
  arms: number[][][];
}
interface Cut {
  start?: Port;
  end?: Port;
}
interface Path {
  line: Float64Array;
  arc: number[];
  length: number;
}

function path(line: Float64Array): Path {
  const arc = [0];
  for (let k = stride; k < line.length; k += stride)
    arc.push(
      arc[arc.length - 1] +
        Math.hypot(line[k] - line[k - stride], line[k + 1] - line[k + 1 - stride], line[k + 2] - line[k + 2 - stride]),
    );
  return { line, arc, length: arc[arc.length - 1] };
}

function sample(p: Path, station: number): number[] {
  let j = 1;
  while (j < p.arc.length - 1 && p.arc[j] < station) j++;
  const f = Math.max(0, Math.min(1, (station - p.arc[j - 1]) / Math.max(1e-9, p.arc[j] - p.arc[j - 1])));
  const row = Array.from(
    { length: stride },
    (_, k) => p.line[(j - 1) * stride + k] * (1 - f) + p.line[j * stride + k] * f,
  );
  new Vec3(row[3], row[4], row[5]).normalize().toArray(row, 3);
  return row;
}

/** A piece of a limb its foot (`limbFoot`) lies on: whose foot, and how far along the piece it reaches (m). */
export type FootHold = { limb: number; to: number };

/**
 * A limb at least this share as thick as the wood it leaves divides it, and the two are one surface; a thinner one
 * grows out of its side, on a foot or collar of its own (limbFoot.ts, geometry.ts). Joined as well, a conifer's bough
 * a tenth as thick as its trunk stood on a cone of bark as deep as the trunk.
 */
const DIVIDES = 0.5;

/** The rows of a limb's lines from the node on (or back from it) to `port`. */
function armOf(sk: Skeleton, wood: WoodLines, root: number, port: Port): number[][] {
  const rows: number[][] = [];
  for (let id = root; ; id = port.incoming ? sk.parent[id] : wood.main[id]) {
    const p = path(wood.line[id]!), n = p.arc.length;
    for (let q = 0; q < n; q++) {
      const j = port.incoming ? n - 1 - q : q;
      if (id !== port.node || (port.incoming ? p.arc[j] > port.station + 1e-6 : p.arc[j] < port.station - 1e-6)) rows.push([...p.line.subarray(j * stride, (j + 1) * stride)]);
    }
    if (id === port.node) break;
  }
  rows.push(port.row);
  return rows;
}

export function planJoinedForks(sk: Skeleton, wood: WoodLines, nodeState?: Uint8Array, held?: ReadonlyMap<number, FootHold>) {
  const cuts = new Map<number, Cut>(),
    lines = new Map<number, Float64Array>(),
    junctions: Junction[] = [];
  const children = new Map<number, number[]>(),
    hidden = new Set<number>();
  const degree = new Uint16Array(sk.count);
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p >= 0) degree[p]++;
    if (p < 0 || nodeState?.[i] === 2 || nodeState?.[p] === 2 || sk.radius[i] < 0.044 || sk.radius[p] < 0.085 || sk.parent[p] < 0 || sk.y[p] < 2.8) continue;
    if (wood.main[p] !== i && sk.radius[i] < DIVIDES * sk.radius[p]) continue;
    const group = children.get(p);
    if (group) group.push(i);
    else children.set(p, [i]);
  }
  // Larger forks get first choice of station. Never consume the same length of tube twice.
  const candidates = [...children]
    .filter(([p, group]) => group.length >= 2 && group.includes(wood.main[p]))
    .sort(([a], [b]) => sk.radius[b] - sk.radius[a]);
  for (const [node, group] of candidates) {
    const into = wood.line[node];
    const origin = into ? new Vec3(into[into.length - stride], into[into.length - stride + 1], into[into.length - stride + 2]) : new Vec3(sk.x[node], sk.y[node], sk.z[node]);
    const roots = [node, ...group],
      reach = roots.map((id) => Math.max(2.3 * sk.radius[node], 3.3 * sk.radius[id]));
    let ports: Port[] = [],
      swallowed: number[] = [];
    // A short shaping internode can lie entirely within the saddle. Continue
    // through it until the two arms have separate openings, or another fork starts.
    for (let attempt = 0; attempt < 4; attempt++) {
      ports = [];
      swallowed = [];
      const retry = new Set<number>();
      for (let ix = 0; ix < roots.length; ix++) {
        let id = roots[ix],
          remaining = reach[ix];
        const incoming = ix === 0;
        for (let step = 0; step < 5; step++) {
          const line = wood.line[id];
          if (!line || hidden.has(id)) break;
          const p = path(line),
            reserved = cuts.get(id);
          // (A limb's foot keeps the length it lies on, unless the fork it leaves is itself joined.)
          const hold = incoming ? held?.get(id) : undefined;
          const footed = hold !== undefined && !hidden.has(hold.limb) && !cuts.get(hold.limb)?.start;
          const low = reserved?.start?.station ?? (footed ? Math.min(hold.to, p.length) : 0),
            high = reserved?.end?.station ?? p.length;
          const room = high - low;
          const next = incoming ? sk.parent[id] : wood.main[id];
          const canExtend =
            step < 4 &&
            !reserved &&
            !footed &&
            next >= 0 &&
            !hidden.has(next) &&
            nodeState?.[next] !== 2 &&
            (incoming ? degree[next] === 1 && sk.parent[next] >= 0 && sk.y[next] > 2.65 : degree[id] === 1);
          if (remaining > room * 0.9 && canExtend) {
            swallowed.push(id);
            remaining -= room;
            id = next;
            continue;
          }
          const trim = Math.min(0.86 * room, remaining);
          const station = incoming ? high - trim : low + trim;
          const row = sample(p, station),
            toward = new Vec3(...row.slice(0, 3)).sub(origin);
          const distance = toward.length();
          if (
            distance < row[6] * 1.25 ||
            toward.normalize().dot(new Vec3(...row.slice(3, 6))) * (incoming ? -1 : 1) < 0.65
          )
            retry.add(ix);
          if ((incoming && row[1] < 2.65) || row[6] < 0.021) {
            ports = [];
            break;
          }
          ports.push({
            node: id,
            incoming,
            main: roots[ix] === wood.main[node],
            station,
            row,
            direction: toward,
            aperture: Math.atan2(row[6], distance),
            first: -1,
            sides: 0,
          });
          break;
        }
      }
      if (ports.length !== roots.length) {
        ports = [];
        break;
      }
      for (let i = 0; i < ports.length; i++)
        for (let j = i + 1; j < ports.length; j++) {
          const a = ports[i],
            b = ports[j];
          if (a.direction.angleTo(b.direction) < a.aperture + b.aperture + 0.08) {
            retry.add(i);
            retry.add(j);
          }
        }
      if (!retry.size) break;
      for (const i of retry) reach[i] *= 1.55;
      ports = [];
    }
    if (!ports.length) continue;
    for (const id of swallowed) hidden.add(id);
    for (const port of ports) {
      const cut = cuts.get(port.node) ?? {};
      if (port.incoming) cut.end = port;
      else cut.start = port;
      cuts.set(port.node, cut);
    }
    junctions.push({ node, origin, ports, arms: ports.map((port, i) => armOf(sk, wood, roots[i], port)) });
  }
  for (const [id, cut] of cuts) {
    const p = path(wood.line[id]!);
    const lo = cut.start?.station ?? 0,
      hi = cut.end?.station ?? p.length;
    const rows = [...(cut.start?.row ?? sample(p, 0))];
    for (let j = 1; j < p.arc.length - 1; j++)
      if (p.arc[j] > lo + 1e-6 && p.arc[j] < hi - 1e-6) rows.push(...p.line.subarray(j * stride, (j + 1) * stride));
    rows.push(...(cut.end?.row ?? sample(p, p.length)));
    lines.set(id, new Float64Array(rows));
  }
  return { cuts, lines, junctions, hidden };
}

function vec(b: Builder, key: string, i: number): Vec3 {
  return new Vec3().fromArray(b.floats[key], (b.start.vertex + i) * b.sizes[key]);
}

// A smooth union of tapered limb segments supplies positions and shared surface normals.
// At the ends reuse the actual tube vertices, including their bark and deformation attributes.
/**
 * The way bark runs over wood that divides, in one number, as `aWood`'s last holds it, under 0: a whole number for the
 * way (by its angle from straight up, in 14 steps, and its bearing, in 32), and a fraction, up to 0.75, for how much of
 * that bark is drawn there (engine.ts `vForkGrain`). A vertex's numbers are held 16-bit (half.ts): under 512 they keep
 * quarters, and over it only halves, which lost that share on every steep fork, and its bark was drawn out in smears.
 */
export const GRAIN_TILTS = 14;
export const GRAIN_BEARINGS = 32;
export const GRAIN_FULL = 0.75;
export function barkGrain(x: number, y: number, z: number): number {
  const bearing = Math.round((Math.atan2(z, x) / (2 * Math.PI) + 1) * GRAIN_BEARINGS) % GRAIN_BEARINGS;
  const tilt = Math.round((Math.acos(Math.min(1, Math.max(-1, y / (Math.hypot(x, y, z) || 1)))) / Math.PI) * GRAIN_TILTS);
  return 1 + GRAIN_BEARINGS * tilt + bearing;
}

/** How wide the hollow is that a limb leaves a fork's stem in, in the limb's radii, and over which last share of the way to a port it closes. */
const HOLLOW = 0.9;
const HOLLOW_CLOSES = 0.3;
/**
 * It opens over this much of the limb's way from where it starts inside the stem, in its radii: on the stem's far side there is none.
 * (There was, and the stem stood out all round; opened over half a radius, its edge ran round the stem as a wrinkle.)
 */
const HOLLOW_OPENS = 3;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function joinForkSurface(b: Builder, junction: Junction, triangles: number[]) {
  const { ports, origin } = junction;
  const ends = ports.map((p) => new Vec3(...p.row.slice(0, 3)).sub(origin));
  const lengths = ends.map((v) => v.length());
  const radii = ports.map((p) => p.row[6]);
  // A negative aWood.w identifies local fork grain. Its integer encodes the
  // incoming tangent and its fractional part fades the projection at the rims.
  const grain = ports[0].direction.clone().negate();
  const grainCode = barkGrain(grain.x, grain.y, grain.z);
  const core = Math.max(...radii) * 0.78;
  // Each arm is its own tube, just as thick and where it is drawn without the fork: so the surface is the tube's at
  // every port. (Drawn from the node at one thickness for all, the trunk drew in there and stood out again in a ring.)
  const arms = junction.arms.map((rows, i) => {
    const pieces = [];
    for (let q = 1; q < rows.length; q++) {
      const start = new Vec3(...rows[q - 1].slice(0, 3)).sub(origin);
      const delta = new Vec3(...rows[q].slice(0, 3)).sub(origin).sub(start);
      if (delta.lengthSq() < 1e-12) continue;
      pieces.push({ start, delta, inverseLengthSq: 1 / delta.lengthSq(), r0: rows[q - 1][6], dr: rows[q][6] - rows[q - 1][6] });
    }
    // (A limb's line starts back inside the stem, under the node.)
    const start = pieces[0].start, way = ends[i].clone().sub(start), length = way.length();
    return { pieces, stem: ports[i].incoming || ports[i].main, start, way: way.multiplyScalar(1 / length), length, radius: radii[i] };
  });
  const off = (arm: (typeof arms)[number], point: Vec3): number => {
    let closest = Infinity;
    for (const { start, delta, inverseLengthSq, r0, dr } of arm.pieces) {
      const x = point.x - start.x, y = point.y - start.y, z = point.z - start.z;
      const t = Math.max(0, Math.min(1, (x * delta.x + y * delta.y + z * delta.z) * inverseLengthSq));
      closest = Math.min(closest, Math.sqrt((x - t * delta.x) ** 2 + (y - t * delta.y) ** 2 + (z - t * delta.z) ** 2) - r0 - t * dr);
    }
    return closest;
  };
  const stem = arms.filter((arm) => arm.stem), limbs = arms.filter((arm) => !arm.stem);
  /** How far out toward an arm's port a point is, along the straight way there from its start. (By the nearest piece of the arm it jumped at every bend, and the light with it.) */
  const out = ({ start, way }: (typeof arms)[number], point: Vec3) => (point.x - start.x) * way.x + (point.y - start.y) * way.y + (point.z - start.z) * way.z;
  // The stem runs on through the fork, and each limb leaves it in a hollow as wide as the limb asks, which closes before the ports.
  function field(point: Vec3) {
    let distance = Infinity, open = 1;
    for (const arm of stem) distance = Math.min(distance, off(arm, point));
    for (const arm of arms) open *= smooth((1 - out(arm, point) / arm.length) / HOLLOW_CLOSES);
    for (const arm of limbs) {
      const d = off(arm, point);
      const k = Math.max(1e-6, HOLLOW * arm.radius * open * smooth(out(arm, point) / (HOLLOW_OPENS * arm.radius)));
      const overlap = Math.max(0, k - Math.abs(distance - d));
      distance = Math.min(distance, d) - (overlap * overlap) / (4 * k);
    }
    return distance;
  }
  const points: Vec3[] = [],
    ids = new Map<Vec3, number>(),
    owners = new Map<Vec3, number>();
  ports.forEach((port, i) => {
    if (port.first < 0 || port.sides < 3) throw Error("Missing fork boundary ring");
    let outerAngle = 0;
    for (let j = 0; j < port.sides; j++) {
      const id = port.first + j,
        r = b.floats.aRadial[(b.start.vertex + id) * 4 + 3];
      const pt = vec(b, "position", id)
        .addScaledVector(vec(b, "aRadial", id), r)
        .sub(origin)
        .normalize();
      outerAngle = Math.max(outerAngle, pt.angleTo(port.direction));
      points.push(pt);
      ids.set(pt, port.first + j);
      owners.set(pt, i);
      b.floats.aWood[(b.start.vertex + port.first + j) * 4 + 3] = -grainCode;
    }
    port.aperture = outerAngle;
  });
  b.setNode(junction.node);
  const directions = Math.min(800, Math.round(180 + 1150 * core));
  const borderAngle = 0.65 * Math.sqrt((4 * Math.PI) / directions);
  for (let j = 0; j < directions; j++) {
    const y = 1 - (2 * (j + 0.5)) / directions,
      h = Math.sqrt(1 - y * y),
      a = j * 2.399963229728653;
    const dir = new Vec3(h * Math.cos(a), y, h * Math.sin(a));
    if (ports.some((p) => p.direction.dot(dir) > Math.cos(p.aperture + borderAngle))) continue;
    // (Out from the node to where the way first leaves the wood: past there it may run into an arm again.)
    let lo = 0,
      hi = Math.max(...lengths) + 2 * Math.max(...radii);
    for (let it = 0, s = 0; it < 40 && s < hi; it++) {
      const f = field(dir.clone().multiplyScalar(s));
      if (f >= 0) hi = s;
      else (lo = s), (s += Math.max(-f, 0.02 * core));
    }
    for (let it = 0; it < 12; it++) {
      const mid = 0.5 * (lo + hi);
      if (field(dir.clone().multiplyScalar(mid)) < 0) lo = mid;
      else hi = mid;
    }
    const local = dir.clone().multiplyScalar((lo + hi) * 0.5);
    const step = Math.max(0.0001, core * 0.005);
    const gradient = new Vec3();
    for (const axis of ["x", "y", "z"] as const) {
      const probe = local.clone();
      probe[axis] += step;
      const plus = field(probe);
      probe[axis] -= 2 * step;
      gradient[axis] = plus - field(probe);
    }
    gradient.normalize();
    const surface = local.clone().add(origin);
    const weights = ports.map(
      (p) => 1 / Math.max(0.065, Math.acos(Math.max(-1, Math.min(1, p.direction.dot(dir)))) - p.aperture) ** 2,
    );
    const sum = weights.reduce((s, w) => s + w, 0);
    const frame = new Vec3(),
      axis = new Vec3(),
      limb = new Vec3(),
      radial = new Vec3(),
      wood = [0, 0, 0, 0];
    let radius = 0;
    ports.forEach((p, i) => {
      const w = weights[i] / sum,
        f = p.first,
        tangent = vec(b, "aAxis", f);
      frame.addScaledVector(vec(b, "aFrame", f), w);
      axis.addScaledVector(tangent, w);
      limb.addScaledVector(vec(b, "aLimb", f), w);
      radius += w * radii[i];
      const off = local.clone().addScaledVector(p.direction, -local.dot(p.direction));
      radial.addScaledVector(off.normalize(), w);
      for (let c = 0; c < 4; c++) wood[c] += w * b.floats.aWood[(b.start.vertex + f) * 4 + c];
      wood[0] += w * tangent.dot(local.clone().sub(ends[i]));
    });
    axis.normalize();
    frame.addScaledVector(axis, -frame.dot(axis)).normalize();
    if (frame.lengthSq() < 0.1) frame.copy(vec(b, "aFrame", ports[0].first));
    if (radial.lengthSq() < 0.001) radial.copy(gradient);
    radial.normalize();
    let fade = 1;
    for (let i = 0; i < ports.length; i++) {
      const tangent = ports[i].row;
      const offset = local.clone().sub(ends[i]);
      const axial = offset.x * tangent[3] + offset.y * tangent[4] + offset.z * tangent[5];
      const radialDistance = Math.sqrt(Math.max(0, offset.lengthSq() - axial * axial));
      const rimDistance = Math.hypot(axial, radialDistance - radii[i]);
      fade = Math.min(fade, rimDistance / (0.8 * radii[i]));
    }
    wood[3] = -(grainCode + GRAIN_FULL * fade * fade * (3 - 2 * fade));
    const center = surface.clone().addScaledVector(radial, -radius);
    const id = b.vertex({
      position: center.toArray(),
      aRadial: [...radial.toArray(), radius],
      aNormal: gradient.toArray(),
      aAxis: axis.toArray(),
      aFrame: frame.toArray(),
      aLimb: [...limb.toArray(), b.floats.aLimb[(b.start.vertex + ports[0].first) * 4 + 3]],
      aWood: wood,
    });
    points.push(dir);
    ids.set(dir, id);
  }
  for (const [a, c, d] of convexHullFaces(points)) {
    const owner = owners.get(a);
    if (owner !== undefined && owners.get(c) === owner && owners.get(d) === owner) continue;
    // Wood ring strips wind inward, with explicit outward shading normals.
    triangles.push(ids.get(a)!, ids.get(d)!, ids.get(c)!);
  }
}
