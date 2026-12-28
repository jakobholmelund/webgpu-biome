import { hitsObstacle, separation, type WoodSegment } from "./clearance.ts";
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
  const n = Math.hypot(...v);
  return n > 1e-8 ? [v[0] / n, v[1] / n, v[2] / n] : fallback;
};
const blend = (a: Point, b: Point, w: number) => unit(add(a, add(b, a, -1), w), a);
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
    const legacy = add(n.point, parent.point, -1);
    let raw = add(n.guide!, parent.guide!, -1);
    let opening = prev?.opening;
    if (n.sideShoot && !parent.sideShoot && this.horizon[i]) {
      const end = nodes[this.horizon[i]];
      if (end.year > year) {
        const span = add(end.guide!, parent.guide!, -1);
        opening = this.space.opening(at, span, end.year - year, field, this.bough[i]);
      }
    }
    // Carry the bearing into later flushes. Otherwise the drift correction
    // would pull the growing axis back towards its original, crowded path.
    if (opening) {
      const size = Math.hypot(...raw);
      const turned = unit(add(raw, opening, size), unit(raw, [0, 1, 0]));
      raw = add(zero, turned, size);
    }
    const length = Math.hypot(...legacy);
    const intended = unit(raw, [0, 1, 0]);
    const rng = new Random(this.seed ^ hashSeed(i) ^ hashSeed(year));
    const main = this.main[p] === i;
    const rival = main ? this.rival[p] : this.main[p];
    const load = rival < 0 ? 0 : Math.min(1, nodes[rival].radius / Math.max(1e-6, n.radius));
    const previous = prev?.direction ?? intended;
    const turn = (dna.branchBend ?? 0) * dna.gnarl;
    const span = Math.max(dna.internodeLen, dna.matureHeight * (0.045 + 0.08 * (dna.bendScale ?? 0)));
    const distance = prev && main ? prev.run : 0;
    const drift = prev?.drift ?? zero;
    // Correct accumulated drift over several internodes, without forcing
    // each new point back through a preassigned junction.
    const aim = unit(add(intended, drift, -0.68 / span), intended);
    const dark = field.sampleSky(...add(at, previous, length)) < 0.44 - 0.24 * dna.shadeTolerance;
    const shade = dark ? (prev?.shade ?? 0) + Number(!prev || prev.year !== year) : 0;
    const contest = prev && load > 0.22 && (!main || rng.chance(load * (dna.junctionResponse ?? 0) * 1.4));
    const release = prev && main && (dot(previous, aim) < 0.77 ||
      (prev.year !== year && rng.chance(Math.min(0.86, distance / span) * turn)));
    let event: Event = !prev ? "emerge" : contest || !main ? "fork" :
      prev.recovery ? "recover" : shade >= 2 && prev.year !== year ? "shade" : release ? "release" : "hold";
    let d: Point, followThrough: Point | undefined;
    const relayed = prev && n.order > 0 ? this.relay(i, main, load, rival, aim, previous, distance, length, rng) : undefined;
    if (relayed) {
      d = relayed.direction;
      event = relayed.lost ? "relay" : "hold";
    } else if (event === "hold") {
      d = prev?.followThrough ? blend(previous, prev.followThrough, 0.74) : blend(previous, aim, 0.07);
    } else if (event === "recover") {
      d = blend(previous, prev!.recovery!, 0.72);
    } else {
      const inherit = main ? 0.27 : 0.16;
      d = blend(aim, previous, inherit * (dna.bendInheritance ?? 0));
      if (event === "fork" && rival >= 0) {
        const other = unit(add(nodes[rival].guide!, parent.guide!, -1), intended);
        const across = add(other, d, -dot(other, d));
        d = unit(add(d, across, -0.47 * load * (dna.junctionResponse ?? 0)), d);
      }
      // A released bud selects a new plane once. Subsequent extensions keep it.
      const bud = rng.onSphere();
      const normal = add(bud, d, -dot(d, bud));
      const deflection = turn * rng.range(0.24, 0.78) * (prev ? 1 : 0.42);
      d = unit(add(d, normal, deflection), d);
    }
    // Spread sharp course changes over the next growth increment as well.
    // Never pull a new daughter back into its sibling's collar.
    if (main && prev && !relayed && event !== "hold" && event !== "recover" && dot(d, previous) < 0.87) {
      followThrough = d;
      d = blend(previous, d, rng.range(0.54, 0.73));
    }
    d = blend(unit(legacy, intended), d, this.strength);
    if (wood && this.competes(i)) {
      const daughters: Point[] = [];
      for (const child of [this.main[i], this.rival[i]]) {
        if (child >= 0) daughters.push(unit(add(nodes[child].guide!, n.guide!, -1), intended));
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
        for (const child of [this.main[i], this.rival[i]]) {
          if (child < 0) continue;
          const c = nodes[child];
          next.push({
            direction: unit(add(c.guide!, n.guide!, -1), d),
            length: Math.hypot(...add(c.point, n.point, -1)),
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
    const step: Point = [run * d[0], run * d[1], run * d[2]];
    this.states[i] = { direction: d, opening, drift: add(add(drift, step, 1), raw, -1), year, event, followThrough,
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
  const related = (segment: WoodSegment): boolean => {
    if (segment.tree !== wood.tree) return false;
    if (segment.from === source || segment.to === source) return true;
    return source >= 0 && !!wood.joined?.(source, segment.to);
  };
  const allowance = (r: number) => reserve * (0.22 * r + 0.032 * length);
  const cap = allowance(Math.max(radius, 0.32 * length));
  const tip = radius + allowance(radius);
  const r0 = 1.25 * tip;
  const horizon = length * (next.length ? 1 + 0.85 * strength : 1) + r0;
  const end = add(at, heading, length);
  const forecasts = next.map(child => ({
    length: Math.min(child.length, length) * 0.85 * strength,
    direction: child.direction,
    radius: Math.min(radius, child.radius) + allowance(Math.min(radius, child.radius)),
  }));
  const near = (a: Point, b: Point, pad: number) => wood.index.near(a, b, pad + cap, 0).filter(s => !related(s));
  const obstacle = (a: Point, b: Point, r: number) => field.hasObstacles &&
    (field.obstacleForce(...b).blocked || field.obstacleShapes?.some(o =>
      o.kind === "block" && hitsObstacle(a, b, Math.max(0.08, r), o)));
  const clear = (a: Point, b: Point, base: number, t: number, segments: WoodSegment[]) =>
    !segments.some(s => {
      if (!reserve) return separation(a, b, base, t, s) < -1e-10;
      const room = Math.min(cap, allowance(Math.max(s.r0, s.r1)));
      const gap = separation(a, b, base + room, t + room, s);
      if (gap >= -1e-10) return false;
      if (a !== at) return true;
      const start = separation(a, a, base + room, base + room, s);
      if (start >= -1e-10 || gap < start - 1e-10 || separation(b, b, t + room, t + room, s) < -1e-10) return true;
      const initial = separation(a, a, 1.25 * radius, 1.25 * radius, s);
      return separation(a, b, 1.25 * radius, radius, s) < Math.min(0, initial) - 1e-10;
    });
  const forecast = (p: Point, d: Point, segments?: WoodSegment[]) => {
    let blocked = 0;
    for (const child of forecasts) {
      const dir = unit(add(child.direction, d, 0.6), d);
      const q = add(p, dir, child.length);
      if (obstacle(p, q, child.radius) || !clear(p, q, child.radius, child.radius,
        segments ?? near(p, q, child.radius))) blocked++;
    }
    return blocked;
  };
  const direct = near(at, end, r0);
  const open = clear(at, end, r0, tip, direct) && !(reserve && obstacle(at, end, tip));
  const missed = open ? forecast(end, heading) : next.length + 1;
  if (!missed) return heading;
  if (!reserve && !open && !clear(at, at, r0, r0, direct)) return heading;
  const around = near(at, at, horizon);
  const u = unit(Math.abs(heading[1]) < 0.9 ? [-heading[2], 0, heading[0]] : [0, heading[2], -heading[1]], [1, 0, 0]);
  const v: Point = [heading[1] * u[2] - heading[2] * u[1], heading[2] * u[0] - heading[0] * u[2], heading[0] * u[1] - heading[1] * u[0]];
  let best = heading, cost = missed, exposure = -Infinity;
  const rings = open ? 2 : 4;
  for (let ring = 1; ring <= rings; ring++) {
    const angle = ring * strength * Math.PI / 12;
    for (let j = 0; j < 12; j++) {
      const phi = j * Math.PI / 6;
      const tangent = add(add(zero, u, Math.cos(phi)), v, Math.sin(phi));
      const d = add(add(zero, heading, Math.cos(angle)), tangent, Math.sin(angle));
      const q = add(at, d, length);
      if (!clear(at, q, r0, tip, around) || obstacle(at, q, tip)) continue;
      // (It gives way sideways or up before down: one low limb after another dodging into the open air below
      // brought its shoots to the ground.)
      const score = forecast(q, d, around) + ring * 0.12 + 0.5 * Math.max(0, heading[1] - d[1]);
      if (score > cost) continue;
      const light = field.sampleSky(...q);
      if (score < cost || light > exposure) { cost = score; exposure = light; best = d; }
    }
  }
  return best;
}
