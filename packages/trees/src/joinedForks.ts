// Join the open tube rings of a mature fork with a single indexed bark surface.
import { Vector3 } from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import type { Builder, WoodLines } from "./geometry.ts";
import type { Skeleton } from "./tree.ts";

const stride = 9;
interface Port {
  node: number;
  incoming: boolean;
  station: number;
  row: number[];
  direction: Vector3;
  aperture: number;
  first: number;
  sides: number;
}
interface Junction {
  node: number;
  origin: Vector3;
  ports: Port[];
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
  new Vector3(row[3], row[4], row[5]).normalize().toArray(row, 3);
  return row;
}

export function planJoinedForks(sk: Skeleton, wood: WoodLines) {
  const cuts = new Map<number, Cut>(),
    lines = new Map<number, Float64Array>(),
    junctions: Junction[] = [];
  const children = new Map<number, number[]>(),
    hidden = new Set<number>();
  const degree = new Uint16Array(sk.count);
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p >= 0) degree[p]++;
    if (p < 0 || sk.radius[i] < 0.044 || sk.radius[p] < 0.085 || sk.parent[p] < 0 || sk.y[p] < 2.8) continue;
    const group = children.get(p);
    if (group) group.push(i);
    else children.set(p, [i]);
  }
  // Larger forks get first choice of station. Never consume the same length of tube twice.
  const candidates = [...children]
    .filter(([p, group]) => group.length >= 2 && group.includes(wood.main[p]))
    .sort(([a], [b]) => sk.radius[b] - sk.radius[a]);
  for (const [node, group] of candidates) {
    const origin = new Vector3(sk.x[node], sk.y[node], sk.z[node]);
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
          const low = reserved?.start?.station ?? 0,
            high = reserved?.end?.station ?? p.length;
          const room = high - low;
          const next = incoming ? sk.parent[id] : wood.main[id];
          const canExtend =
            step < 4 &&
            !reserved &&
            next >= 0 &&
            !hidden.has(next) &&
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
            toward = new Vector3(...row.slice(0, 3)).sub(origin);
          const distance = toward.length();
          if (
            distance < row[6] * 1.25 ||
            toward.normalize().dot(new Vector3(...row.slice(3, 6))) * (incoming ? -1 : 1) < 0.65
          )
            retry.add(ix);
          ports.push({
            node: id,
            incoming,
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
    junctions.push({ node, origin, ports });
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

function vec(b: Builder, key: string, i: number): Vector3 {
  return new Vector3().fromArray(b.floats[key], (b.start.vertex + i) * b.sizes[key]);
}

// A smooth union of tapered limb segments supplies positions and shared surface normals.
// At the ends reuse the actual tube vertices, including their bark and deformation attributes.
export function joinForkSurface(b: Builder, junction: Junction, triangles: number[]) {
  const { ports, origin } = junction;
  const ends = ports.map((p) => new Vector3(...p.row.slice(0, 3)).sub(origin));
  const lengths = ends.map((v) => v.length());
  const radii = ports.map((p) => p.row[6]);
  // A negative aWood.w identifies local fork grain. Its integer encodes the
  // incoming tangent and its fractional part fades the projection at the rims.
  const grain = ports[0].direction.clone().negate();
  const yaw = Math.round((Math.atan2(grain.z, grain.x) / (2 * Math.PI) + 1) * 32) % 32;
  const elevation = Math.round((grain.y + 1) * 8);
  const grainCode = 1 + 32 * elevation + yaw;
  const core = Math.max(...radii) * 0.78;
  const k = core * 0.36;
  // Match the centerline tangent at each cut. A straight capsule can meet a
  // turning bough obliquely and leave a folded lip on the inside of the elbow.
  const segments = ports.map((port, i) => {
    const tangent = new Vector3(...port.row.slice(3, 6)).multiplyScalar(port.incoming ? -1 : 1);
    const end = ends[i],
      control = end.clone().addScaledVector(tangent, -lengths[i] * 0.45);
    const pieces = [];
    let start = new Vector3();
    for (let n = 1; n <= 5; n++) {
      const t = n / 5;
      const stop = control
        .clone()
        .multiplyScalar(2 * (1 - t) * t)
        .addScaledVector(end, t * t);
      const delta = stop.clone().sub(start);
      pieces.push({
        start,
        delta,
        inverseLengthSq: 1 / Math.max(1e-12, delta.lengthSq()),
        r0: core + ((radii[i] - core) * (n - 1)) / 5,
        dr: (radii[i] - core) / 5,
      });
      start = stop;
    }
    return pieces;
  });
  function field(point: Vector3) {
    let distance = Infinity;
    for (const arm of segments) {
      let closest = Infinity;
      for (const { start, delta, inverseLengthSq, r0, dr } of arm) {
        const x = point.x - start.x,
          y = point.y - start.y,
          z = point.z - start.z;
        const t = Math.max(0, Math.min(1, (x * delta.x + y * delta.y + z * delta.z) * inverseLengthSq));
        closest = Math.min(
          closest,
          Math.sqrt((x - t * delta.x) ** 2 + (y - t * delta.y) ** 2 + (z - t * delta.z) ** 2) - r0 - t * dr,
        );
      }
      const overlap = Math.max(0, k - Math.abs(distance - closest));
      distance = Math.min(distance, closest) - (overlap * overlap) / (4 * k);
    }
    return distance;
  }
  const points: Vector3[] = [],
    ids = new Map<Vector3, number>(),
    owners = new Map<Vector3, number>();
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
    const dir = new Vector3(h * Math.cos(a), y, h * Math.sin(a));
    if (ports.some((p) => p.direction.dot(dir) > Math.cos(p.aperture + borderAngle))) continue;
    let lo = 0,
      hi = Math.max(...lengths) + 2 * Math.max(...radii);
    for (let it = 0; it < 14; it++) {
      const mid = 0.5 * (lo + hi);
      if (field(dir.clone().multiplyScalar(mid)) < 0) lo = mid;
      else hi = mid;
    }
    const local = dir.clone().multiplyScalar((lo + hi) * 0.5);
    const step = Math.max(0.0001, core * 0.005);
    const gradient = new Vector3();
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
    const frame = new Vector3(),
      axis = new Vector3(),
      limb = new Vector3(),
      radial = new Vector3(),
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
    wood[3] = -(grainCode + 0.94 * fade * fade * (3 - 2 * fade));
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
  const hull = new ConvexHull().setFromPoints(points);

  for (const face of hull.faces) {
    const edge = face.edge,
      a = edge.head().point,
      c = edge.next.head().point,
      d = edge.next.next.head().point;
    const owner = owners.get(a);
    if (owner !== undefined && owners.get(c) === owner && owners.get(d) === owner) continue;
    // Wood ring strips wind inward, with explicit outward shading normals.
    triangles.push(ids.get(a)!, ids.get(d)!, ids.get(c)!);
  }
}
