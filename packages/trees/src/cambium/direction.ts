import { hashSeed, Random } from "../random.ts";
import type { CambiumDna } from "./dna.ts";
import { leaderMaturity, type ScaffoldNode } from "./scaffold.ts";
import { CrownSpace } from "./crownSpace.ts";
import { steer, type LateralField, type Neighborhood } from "./steer.ts";

type Point = ScaffoldNode["point"];
type Event = "emerge" | "hold" | "fork" | "release" | "shade" | "detour" | "recover";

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
        opening = this.space.opening(at, span, end.year - year, field);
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
    if (event === "hold") {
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
    if (main && prev && event !== "hold" && event !== "recover" && dot(d, previous) < 0.87) {
      followThrough = d;
      d = blend(previous, d, rng.range(0.54, 0.73));
    }
    d = blend(unit(legacy, intended), d, this.strength);
    if (wood && this.competes(i)) {
      const daughters: Point[] = [];
      for (const child of [this.main[i], this.rival[i]]) {
        if (child >= 0) daughters.push(unit(add(nodes[child].guide!, n.guide!, -1), intended));
      }
      d = this.space.choose(at, d, length, n.radius, p, daughters, wood);
    }
    let run = length, recovery: Point | undefined;
    const light = event === "shade" ? dna.lateralLight ?? 0 : 0;
    const clearance = (field.hasObstacles || wood) ? (dna.lateralClearance ?? 0) : 0;
    if (light || clearance) {
      const trial = steer(at, d, length, n.radius, n.radius, rng.range(0, 2 * Math.PI),
        clearance, light, field, p, wood);
      if (!trial) return undefined;
      if ((field.hasObstacles || wood) && (trial.length < length || dot(d, trial.direction) < 0.999)) {
        recovery = d;
        followThrough = undefined;
        event = "detour";
      }
      d = trial.direction;
      run = trial.length;
    }
    const step: Point = [run * d[0], run * d[1], run * d[2]];
    this.states[i] = { direction: d, opening, drift: add(add(drift, step, 1), raw, -1), year, event, followThrough,
      run: (event === "hold" ? distance : 0) + run, shade: event === "shade" ? 0 : shade, recovery };
    return step;
  }
}
