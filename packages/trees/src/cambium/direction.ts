import { hitsObstacle } from "./clearance.ts";
import { hashSeed, Random } from "../random.ts";
import type { CambiumDna } from "./dna.ts";
import { leaderMaturity, type ScaffoldNode } from "./scaffold.ts";
import { CrownSpace } from "./crownSpace.ts";
import { steer, type LateralField, type Neighborhood } from "./steer.ts";

type Point = ScaffoldNode["point"];
type Event = "emerge" | "hold" | "fork" | "release" | "shade" | "detour" | "recover" | "relay";

interface Axis {
  direction: Point;
  drift: Point;
  run: number;
  year: number;
  shade: number;
  recovery?: Point;
  followThrough?: Point;
  event: Event;
  opening?: Point;
}

const add = (a: Point, b: Point, f: number): Point =>
  [a[0] + f * b[0], a[1] + f * b[1], a[2] + f * b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Point, fallback: Point): Point => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-6 ? [v[0] / len, v[1] / len, v[2] / len] : fallback;
};
const blend = (a: Point, b: Point, t: number): Point =>
  unit([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], b);
const zero: Point = [0, 0, 0];

/** One state per installed axis station. A new flush inherits the previous
 * bearing, never a displacement field over wood that grew in earlier years.
 * The simulator subsequently applies mechanical bending separately. */
export class GrowthPath {
  readonly states: (Axis | undefined)[] = [];
  private readonly main: Int32Array;
  private readonly rival: Int32Array;
  private readonly nodes: ScaffoldNode[];
  private readonly dna: CambiumDna;
  private readonly seed: number;
  private readonly strength: number;

  private readonly distal: Uint8Array;
  readonly space: CrownSpace;
  private readonly horizon: Int32Array;
  readonly bough: Int32Array;
  private readonly lookahead: number;
  private readonly scratchRng = new Random(0);
  private readonly sphereTmp = new Float64Array(3);

  constructor(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, origin: readonly [number, number, number] = zero) {
    this.space = new CrownSpace(dna, origin, true);
    this.nodes = nodes;
    this.dna = dna;
    this.seed = hashSeed(seed);
    this.strength = (dna.growthMemory ?? 0) * leaderMaturity(dna);
    // A structural limb can respond like a lateral beyond its last
    // major fork. Keep the load-bearing path to that fork intact.
    this.distal = new Uint8Array(nodes.length);
    this.horizon = new Int32Array(nodes.length);
    this.bough = new Int32Array(nodes.length);
    this.lookahead = (dna.pathReview ?? 0) * leaderMaturity(dna);
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      this.bough[i] = n.order === 0 ? 0 : nodes[n.parent].order === 0 ? i : this.bough[n.parent];
    }
    if (this.space.strength) {
      const run = new Float64Array(nodes.length);
      const splits = new Uint8Array(nodes.length);
      for (const n of nodes) if (!n.sideShoot && n.parent >= 0) splits[n.parent]++;
      for (let i = nodes.length - 1; i > 0; i--) {
        const n = nodes[i], p = n.parent;
        if (n.order && splits[i] < 2) this.distal[i] = 1;
        else if (!n.sideShoot) splits[p] = 2;
        // Estimate remaining reach along one path to a tip. Parallel
        // daughters cannot pool their lengths to reach a distant opening.
        if (!n.sideShoot || !nodes[p].sideShoot) continue;
        const length = run[i] + Math.hypot(...add(n.point, nodes[p].point, -1));
        if (length > run[p]) {
          run[p] = length;
          this.horizon[p] = this.horizon[i] || i;
        }
      }
    }
    this.main = new Int32Array(nodes.length).fill(-1);
    this.rival = new Int32Array(nodes.length).fill(-1);
    for (let i = 1; i < nodes.length; i++) {
      const { parent: p, radius } = nodes[i];
      const first = this.main[p], second = this.rival[p];
      if (first < 0 || radius > nodes[first].radius || (radius === nodes[first].radius && nodes[i].continuation)) {
        this.rival[p] = first;
        this.main[p] = i;
      } else if (second < 0 || radius > nodes[second].radius) this.rival[p] = i;
    }
  }

  competes(i: number): boolean {
    return this.distal[i] === 1;
  }

  /**
   * The next piece of a limb that loses its leaders (`leaderLoss`). Where the leading bud dies, the one at its side goes
   * on at the angle a side shoot leaves at, away from the limb it forks from, and bends back to the light piece by piece:
   * a limb made so runs in short bows with a corner between them. The thinner the wood, the shorter they are.
   */
  private relay(i: number, main: boolean, load: number, rival: number, aim: Point, previous: Point, run: number, length: number, rng: Random): { direction: Point; lost: boolean } | undefined {
    const { dna, nodes } = this, loss = dna.leaderLoss ?? 0;
    if (!loss || !main) return undefined;
    const n = nodes[i], thick = Math.min(1, n.radius / (0.009 * dna.matureHeight));
    const bow = (3.2 + 5.2 * thick) * length / loss, forked = load > 0.3 && rival >= 0;
    if (run < (forked ? 0.3 : 0.55) * bow || (!forked && !rng.chance(Math.min(1, 1.6 * length / bow)))) {
      return { direction: blend(previous, aim, 0.2), lost: false };
    }
    // (The bud on the side the limb has not leaned to, the one with more sky before the one with less.)
    const bud = rng.onSphere(), lean = add(previous, aim, -dot(previous, aim));
    let side: Point = [0.55 * bud[0] - 1.6 * lean[0], 0.55 * bud[1] - 1.6 * lean[1] + 0.3 * dna.phototropism, 0.55 * bud[2] - 1.6 * lean[2]];
    if (forked) {
      const p = nodes[n.parent].guide!, other = unit(add(nodes[rival].guide!, p, -1), aim);
      side = add(side, add(other, aim, -dot(other, aim)), -1.4 * load);
    }
    side = unit(add(side, aim, -dot(side, aim)), aim);
    const turn = loss * rng.range(0.42, 0.92) * (forked ? 0.25 + 0.75 * load : 1);
    return { direction: unit(add(add(zero, aim, Math.cos(turn)), side, Math.sin(turn)), aim), lost: true };
  }

  extend(i: number, at: Point, field: LateralField, year: number, wood?: Neighborhood): Point | undefined {
    const { nodes, dna } = this;
    const n = nodes[i], p = n.parent, parent = nodes[p], prev = this.states[p];
    const np = n.point, pp = parent.point;
    const legX = np[0] - pp[0], legY = np[1] - pp[1], legZ = np[2] - pp[2];
    const ng = n.guide!, pg = parent.guide!;
    let rawX = ng[0] - pg[0], rawY = ng[1] - pg[1], rawZ = ng[2] - pg[2];
    let opening = prev?.opening;
    if (n.sideShoot && !parent.sideShoot && this.horizon[i]) {
      const end = nodes[this.horizon[i]];
      if (end.year > year) {
        const eg = end.guide!;
        const span: Point = [eg[0] - pg[0], eg[1] - pg[1], eg[2] - pg[2]];
        opening = this.space.opening(at, span, end.year - year, field, this.bough[i]);
      }
    }
    // Carry the bearing into later flushes. Otherwise the drift correction
    // would pull the growing axis back towards its original, crowded path.
    if (opening) {
      const size = Math.hypot(rawX, rawY, rawZ);
      const sx = rawX + size * opening[0], sy = rawY + size * opening[1], sz = rawZ + size * opening[2];
      const sn = Math.hypot(sx, sy, sz);
      let tx: number, ty: number, tz: number;
      if (sn > 1e-8) {
        tx = sx / sn; ty = sy / sn; tz = sz / sn;
      } else if (size > 1e-8) {
        tx = rawX / size; ty = rawY / size; tz = rawZ / size;
      } else {
        tx = 0; ty = 1; tz = 0;
      }
      rawX = size * tx; rawY = size * ty; rawZ = size * tz;
    }
    const length = Math.hypot(legX, legY, legZ);
    const rawLen = Math.hypot(rawX, rawY, rawZ);
    const intX = rawLen > 1e-8 ? rawX / rawLen : 0;
    const intY = rawLen > 1e-8 ? rawY / rawLen : 1;
    const intZ = rawLen > 1e-8 ? rawZ / rawLen : 0;
    const rng = this.scratchRng.reseed(this.seed ^ hashSeed(i) ^ hashSeed(year));
    const main = this.main[p] === i;
    const rival = main ? this.rival[p] : this.main[p];
    const load = rival < 0 ? 0 : Math.min(1, nodes[rival].radius / Math.max(1e-6, n.radius));
    const prevDir = prev?.direction;
    const prevX = prevDir ? prevDir[0] : intX;
    const prevY = prevDir ? prevDir[1] : intY;
    const prevZ = prevDir ? prevDir[2] : intZ;
    const turn = (dna.branchBend ?? 0) * dna.gnarl;
    const span = Math.max(dna.internodeLen, dna.matureHeight * (0.045 + 0.08 * (dna.bendScale ?? 0)));
    const distance = prev && main ? prev.run : 0;
    const drift = prev?.drift;
    const drX = drift ? drift[0] : 0, drY = drift ? drift[1] : 0, drZ = drift ? drift[2] : 0;
    // Correct accumulated drift over several internodes, without forcing
    // each new point back through a preassigned junction.
    const kDrift = -0.68 / span;
    const amX = intX + kDrift * drX, amY = intY + kDrift * drY, amZ = intZ + kDrift * drZ;
    const amLen = Math.hypot(amX, amY, amZ);
    const aimX = amLen > 1e-8 ? amX / amLen : intX;
    const aimY = amLen > 1e-8 ? amY / amLen : intY;
    const aimZ = amLen > 1e-8 ? amZ / amLen : intZ;
    const dark = field.sampleSky(at[0] + length * prevX, at[1] + length * prevY, at[2] + length * prevZ) < 0.44 - 0.24 * dna.shadeTolerance;
    const shade = dark ? (prev?.shade ?? 0) + Number(!prev || prev.year !== year) : 0;
    const contest = prev && load > 0.22 && (!main || rng.chance(load * (dna.junctionResponse ?? 0) * 1.4));
    const release = prev && main && ((prevX * aimX + prevY * aimY + prevZ * aimZ) < 0.77 ||
      (prev.year !== year && rng.chance(Math.min(0.86, distance / span) * turn)));
    let event: Event = !prev ? "emerge" : contest || !main ? "fork" :
      prev.recovery ? "recover" : shade >= 2 && prev.year !== year ? "shade" : release ? "release" : "hold";
    let dx: number, dy: number, dz: number, followThrough: Point | undefined;
    const relayed = prev && n.order > 0 ? this.relay(i, main, load, rival, [aimX, aimY, aimZ], [prevX, prevY, prevZ], distance, length, rng) : undefined;
    if (relayed) {
      dx = relayed.direction[0]; dy = relayed.direction[1]; dz = relayed.direction[2];
      event = relayed.lost ? "relay" : "hold";
    } else if (event === "hold") {
      const ft = prev?.followThrough;
      const bx = ft ? ft[0] : aimX, by = ft ? ft[1] : aimY, bz = ft ? ft[2] : aimZ;
      const w = ft ? 0.74 : 0.07;
      const vx = prevX + w * (bx - prevX), vy = prevY + w * (by - prevY), vz = prevZ + w * (bz - prevZ);
      const vn = Math.hypot(vx, vy, vz);
      if (vn > 1e-8) { dx = vx / vn; dy = vy / vn; dz = vz / vn; }
      else { dx = prevX; dy = prevY; dz = prevZ; }
    } else if (event === "recover") {
      const rec = prev!.recovery!;
      const vx = prevX + 0.72 * (rec[0] - prevX), vy = prevY + 0.72 * (rec[1] - prevY), vz = prevZ + 0.72 * (rec[2] - prevZ);
      const vn = Math.hypot(vx, vy, vz);
      if (vn > 1e-8) { dx = vx / vn; dy = vy / vn; dz = vz / vn; }
      else { dx = prevX; dy = prevY; dz = prevZ; }
    } else {
      const inherit = main ? 0.27 : 0.16;
      const w = inherit * (dna.bendInheritance ?? 0);
      const bx = aimX + w * (prevX - aimX), by = aimY + w * (prevY - aimY), bz = aimZ + w * (prevZ - aimZ);
      const bn = Math.hypot(bx, by, bz);
      if (bn > 1e-8) { dx = bx / bn; dy = by / bn; dz = bz / bn; }
      else { dx = aimX; dy = aimY; dz = aimZ; }
      if (event === "fork" && rival >= 0) {
        const rg = nodes[rival].guide!;
        const ox0 = rg[0] - pg[0], oy0 = rg[1] - pg[1], oz0 = rg[2] - pg[2];
        const on = Math.hypot(ox0, oy0, oz0);
        const ox = on > 1e-8 ? ox0 / on : intX, oy = on > 1e-8 ? oy0 / on : intY, oz = on > 1e-8 ? oz0 / on : intZ;
        const od = ox * dx + oy * dy + oz * dz;
        const kFork = -0.47 * load * (dna.junctionResponse ?? 0);
        const fx = dx + kFork * (ox - od * dx), fy = dy + kFork * (oy - od * dy), fz = dz + kFork * (oz - od * dz);
        const fn = Math.hypot(fx, fy, fz);
        if (fn > 1e-8) { dx = fx / fn; dy = fy / fn; dz = fz / fn; }
      }
      // A released bud selects a new plane once. Subsequent extensions keep it.
      const bud = this.sphereTmp;
      rng.onSphereInto(bud);
      const bd = dx * bud[0] + dy * bud[1] + dz * bud[2];
      const deflection = turn * rng.range(0.24, 0.78) * (prev ? 1 : 0.42);
      const fx = dx + deflection * (bud[0] - bd * dx);
      const fy = dy + deflection * (bud[1] - bd * dy);
      const fz = dz + deflection * (bud[2] - bd * dz);
      const fn = Math.hypot(fx, fy, fz);
      if (fn > 1e-8) { dx = fx / fn; dy = fy / fn; dz = fz / fn; }
    }
    // Spread sharp course changes over the next growth increment as well.
    // Never pull a new daughter back into its sibling's collar.
    if (main && prev && !relayed && event !== "hold" && event !== "recover" && (dx * prevX + dy * prevY + dz * prevZ) < 0.87) {
      followThrough = [dx, dy, dz];
      const w = rng.range(0.54, 0.73);
      const vx = prevX + w * (dx - prevX), vy = prevY + w * (dy - prevY), vz = prevZ + w * (dz - prevZ);
      const vn = Math.hypot(vx, vy, vz);
      if (vn > 1e-8) { dx = vx / vn; dy = vy / vn; dz = vz / vn; }
      else { dx = prevX; dy = prevY; dz = prevZ; }
    }
    const ulX = length > 1e-8 ? legX / length : intX;
    const ulY = length > 1e-8 ? legY / length : intY;
    const ulZ = length > 1e-8 ? legZ / length : intZ;
    {
      const w = this.strength;
      const vx = ulX + w * (dx - ulX), vy = ulY + w * (dy - ulY), vz = ulZ + w * (dz - ulZ);
      const vn = Math.hypot(vx, vy, vz);
      if (vn > 1e-8) { dx = vx / vn; dy = vy / vn; dz = vz / vn; }
      else { dx = ulX; dy = ulY; dz = ulZ; }
    }
    let d: Point = [dx, dy, dz];
    if (wood && this.competes(i)) {
      const daughters: Point[] = [];
      const mC = this.main[i], rC = this.rival[i];
      if (mC >= 0) {
        const cg = nodes[mC].guide!;
        const ux = cg[0] - ng[0], uy = cg[1] - ng[1], uz = cg[2] - ng[2], un = Math.hypot(ux, uy, uz);
        daughters.push(un > 1e-8 ? [ux / un, uy / un, uz / un] : [intX, intY, intZ]);
      }
      if (rC >= 0) {
        const cg = nodes[rC].guide!;
        const ux = cg[0] - ng[0], uy = cg[1] - ng[1], uz = cg[2] - ng[2], un = Math.hypot(ux, uy, uz);
        daughters.push(un > 1e-8 ? [ux / un, uy / un, uz / un] : [intX, intY, intZ]);
      }
      d = this.space.choose(at, d, length, n.radius, p, daughters, wood, this.bough[i]);
    }
    let run = length, recovery: Point | undefined;
    const light = event === "shade" ? dna.lateralLight ?? 0 : 0;
    const review = dna.pathReview ?? 0;
    const clearance = (field.hasObstacles || wood) ? (dna.lateralClearance ?? 0) : 0;
    if (review > 0) {
      if (light || (field.hasObstacles && clearance > 0)) {
        const trial = steer(at, d, run, n.radius, n.radius, rng.range(0, 2 * Math.PI),
          field.hasObstacles ? clearance : 0, light, field, p);
        if (trial) {
          if (field.hasObstacles && (trial.length < length || dot(d, trial.direction) < 0.999)) {
            recovery = d;
            followThrough = undefined;
            event = "detour";
          }
          d = trial.direction;
          run = trial.length;
        }
      }
      if (wood && (clearance > 0 || review > 0)) {
        const next: NextRun[] = [];
        const mC = this.main[i], rC = this.rival[i];
        if (mC >= 0) {
          const c = nodes[mC], cg = c.guide!, cp = c.point;
          const ux = cg[0] - ng[0], uy = cg[1] - ng[1], uz = cg[2] - ng[2], un = Math.hypot(ux, uy, uz);
          next.push({
            direction: un > 1e-8 ? [ux / un, uy / un, uz / un] : d,
            length: Math.hypot(cp[0] - np[0], cp[1] - np[1], cp[2] - np[2]),
            radius: c.radius,
          });
        }
        if (rC >= 0) {
          const c = nodes[rC], cg = c.guide!, cp = c.point;
          const ux = cg[0] - ng[0], uy = cg[1] - ng[1], uz = cg[2] - ng[2], un = Math.hypot(ux, uy, uz);
          next.push({
            direction: un > 1e-8 ? [ux / un, uy / un, uz / un] : d,
            length: Math.hypot(cp[0] - np[0], cp[1] - np[1], cp[2] - np[2]),
            radius: c.radius,
          });
        }
        const escStrength = Math.max(this.lookahead, clearance * this.strength, 0.35 * review);
        const alternate = escapeHeading(at, d, run, n.radius, p, next, escStrength, field, wood, review);
        if (alternate !== d) {
          d = alternate;
          followThrough = undefined;
          recovery = undefined;
          event = "detour";
        }
      }
    } else if (light || clearance) {
      const trial = steer(at, d, length, n.radius, n.radius, rng.range(0, 2 * Math.PI),
        clearance, light, field, p, wood);
      if (trial) {
        if ((field.hasObstacles || wood) && (trial.length < length || dot(d, trial.direction) < 0.999)) {
          recovery = d;
          followThrough = undefined;
          event = "detour";
        }
        d = trial.direction;
        run = trial.length;
      }
    }
    const sx = run * d[0], sy = run * d[1], sz = run * d[2];
    const step: Point = [sx, sy, sz];
    this.states[i] = { direction: d, opening, drift: [drX + sx - rawX, drY + sy - rawY, drZ + sz - rawZ], year, event, followThrough,
      run: (event === "hold" ? distance : 0) + run, shade: event === "shade" ? 0 : shade, recovery };
    return step;
  }
}

interface NextRun { direction: Point; length: number; radius: number }

/** Keep the original heading unless it enters occupied space. Rank the
 * current step ahead of the forecast. A clear step cannot be traded for
 * a blocked one even if both daughters would then see open sky. */
export function escapeHeading(
  at: Point, heading: Point, length: number, radius: number,
  parent: number, next: NextRun[], strength: number, field: LateralField, wood: Neighborhood, reserve = 0,
): Point {
  if (strength <= 0 || length < 1e-7) return heading;
  const source = wood.parent(parent);
  const idx = wood.index, wTree = wood.tree, wTrees = idx.trees, wFrom = idx.from, wTo = idx.to;
  const joined = wood.joined;
  const multi = idx.multiTree, sameAll = !multi && idx.singleTree === wTree;
  const filterHits = (nHits: number): number => {
    const hits = idx.hits;
    if (!multi && !sameAll) return nHits;
    let out = 0;
    for (let h = 0; h < nHits; h++) {
      const id = hits[h];
      if (sameAll || wTrees[id] === wTree) {
        if (wFrom[id] === source || wTo[id] === source) continue;
        if (source >= 0 && joined && joined(source, wTo[id])) continue;
      }
      hits[out++] = id;
    }
    return out;
  };
  const allowance = (r: number) => reserve * (0.22 * r + 0.032 * length);
  const cap = allowance(Math.max(radius, 0.32 * length));
  const tip = radius + allowance(radius);
  const r0 = 1.25 * tip;
  const horizon = length * (next.length ? 1 + 0.85 * strength : 1) + r0;
  const atX = at[0], atY = at[1], atZ = at[2];
  const hx = heading[0], hy = heading[1], hz = heading[2];
  const endX = atX + length * hx, endY = atY + length * hy, endZ = atZ + length * hz;
  const nNext = next.length;
  const hasObs = field.hasObstacles;
  const obstacle = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): boolean => {
    if (!hasObs) return false;
    if (field.obstacleForce(bx, by, bz).blocked) return true;
    const shapes = field.obstacleShapes;
    if (!shapes) return false;
    const mr = r > 0.08 ? r : 0.08;
    const a: Point = [ax, ay, az], b: Point = [bx, by, bz];
    for (let si = 0; si < shapes.length; si++) {
      if (shapes[si].kind === "block" && hitsObstacle(a, b, mr, shapes[si])) return true;
    }
    return false;
  };
  const forecast = (px: number, py: number, pz: number, dx: number, dy: number, dz: number, segIds?: Int32Array, segLen = 0): number => {
    let blocked = 0;
    for (let ci = 0; ci < nNext; ci++) {
      const child = next[ci];
      const cLen = (child.length < length ? child.length : length) * 0.85 * strength;
      const minR = radius < child.radius ? radius : child.radius;
      const cRad = minR + allowance(minR);
      const cd = child.direction;
      const ax = cd[0] + 0.6 * dx, ay = cd[1] + 0.6 * dy, az = cd[2] + 0.6 * dz;
      const an = Math.hypot(ax, ay, az);
      const ux = an > 1e-8 ? ax / an : dx, uy = an > 1e-8 ? ay / an : dy, uz = an > 1e-8 ? az / an : dz;
      const qx = px + cLen * ux, qy = py + cLen * uy, qz = pz + cLen * uz;
      if (hasObs && obstacle(px, py, pz, qx, qy, qz, cRad)) { blocked++; continue; }
      if (segIds) {
        if (!idx.isClear(segIds, segLen, px, py, pz, qx, qy, qz, cRad, cRad, radius, reserve, cap, length, false)) blocked++;
      } else {
        const len = filterHits(idx.queryIds(px, py, pz, qx, qy, qz, cRad + cap, 0));
        if (!idx.isClear(idx.hits, len, px, py, pz, qx, qy, qz, cRad, cRad, radius, reserve, cap, length, false)) blocked++;
      }
    }
    return blocked;
  };
  const directLen = filterHits(idx.queryIds(atX, atY, atZ, endX, endY, endZ, r0 + cap, 0));
  const open = idx.isClear(idx.hits, directLen, atX, atY, atZ, endX, endY, endZ, r0, tip, radius, reserve, cap, length, true) &&
    !(reserve && hasObs && obstacle(atX, atY, atZ, endX, endY, endZ, tip));
  if (!open && !reserve && !idx.isClear(idx.hits, directLen, atX, atY, atZ, atX, atY, atZ, r0, r0, radius, reserve, cap, length, true)) {
    return heading;
  }
  const missed = open ? forecast(endX, endY, endZ, hx, hy, hz) : nNext + 1;
  if (!missed) return heading;
  const aroundLen = filterHits(idx.queryIds(atX, atY, atZ, atX, atY, atZ, horizon + cap, 0));
  const around = idx.hits;
  let ux: number, uy: number, uz: number;
  if (Math.abs(hy) < 0.9) {
    const un = Math.hypot(-hz, 0, hx);
    if (un > 1e-8) { ux = -hz / un; uy = 0; uz = hx / un; } else { ux = 1; uy = 0; uz = 0; }
  } else {
    const un = Math.hypot(0, hz, -hy);
    if (un > 1e-8) { ux = 0; uy = hz / un; uz = -hy / un; } else { ux = 1; uy = 0; uz = 0; }
  }
  const vx = hy * uz - hz * uy, vy = hz * ux - hx * uz, vz = hx * uy - hy * ux;
  let bestX = hx, bestY = hy, bestZ = hz, changed = false;
  let cost = missed, exposure = -Infinity;
  const rings = open ? 2 : 4;
  for (let ring = 1; ring <= rings; ring++) {
    const angle = ring * strength * Math.PI / 12;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const ringPen = ring * 0.12;
    for (let j = 0; j < 12; j++) {
      const phi = j * Math.PI / 6;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const tx = cp * ux + sp * vx, ty = cp * uy + sp * vy, tz = cp * uz + sp * vz;
      const dx = ca * hx + sa * tx, dy = ca * hy + sa * ty, dz = ca * hz + sa * tz;
      const qx = atX + length * dx, qy = atY + length * dy, qz = atZ + length * dz;
      if (!idx.isClear(around, aroundLen, atX, atY, atZ, qx, qy, qz, r0, tip, radius, reserve, cap, length, true) ||
        (hasObs && obstacle(atX, atY, atZ, qx, qy, qz, tip))) continue;
      // (It gives way sideways or up before down: one low limb after another dodging into the open air below
      // brought its shoots to the ground.)
      const drop = hy > dy ? hy - dy : 0;
      const score = forecast(qx, qy, qz, dx, dy, dz, around, aroundLen) + ringPen + 0.5 * drop;
      if (score > cost) continue;
      const light = field.sampleSky(qx, qy, qz);
      if (score < cost || light > exposure) { cost = score; exposure = light; bestX = dx; bestY = dy; bestZ = dz; changed = true; }
    }
  }
  return changed ? [bestX, bestY, bestZ] : heading;
}
