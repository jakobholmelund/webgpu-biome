import { separation, type Point } from "./clearance.ts";
import type { CambiumDna } from "./dna.ts";
import { leaderMaturity, matureSpread } from "./scaffold.ts";
import type { LateralField, Neighborhood } from "./steer.ts";

type Direction = [number, number, number];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(x: number, y: number, z: number): Direction {
  const n = Math.hypot(x, y, z) || 1;
  return [x / n, y / n, z / n];
}

/** Vertical extent of the rounded crown above its equator, relative
 * to the span used for the current stage of growth. */
export function crownDepthFraction(dna: CambiumDna): number {
  return 0.48 + 0.22 * dna.roofFlattening;
}

/** Crown-local exposure. At the apex the nearest free boundary is above
 * the bud. On a shoulder it is mainly beside it, even on a low bough. */
export class CrownSpace {
  readonly strength: number;
  private readonly claims = new Map<number, number>();
  private readonly width: number;
  private readonly centre: number;
  private readonly depth: number;

  private readonly dna: CambiumDna;
  private readonly origin: Point;

  // Only annual growth needs a 3D history in addition to the surface patches.
  private readonly branches?: Map<number, number>;

  constructor(dna: CambiumDna, origin: Point, growing = false) {
    this.dna = dna;
    this.origin = origin;
    this.strength = leaderMaturity(dna) * (dna.growthMemory ?? 0) *
      (dna.secondaryBranching ?? 0) * (dna.shootGapResponse ?? 0);
    const height = dna.matureHeight;
    const span = Math.min(height, dna.scaffoldCrownLimit || height);
    if (growing && this.strength) this.branches = new Map();
    this.width = span * matureSpread(dna);
    this.depth = span * crownDepthFraction(dna);
    this.centre = height - this.depth;
  }

  // Project onto the crown ellipsoid. Branches below its equator compete
  // by bearing and height along the skirt, without being pulled down.
  /** Distance from the crown axis in units of the DNA envelope.
   * Coordinates are relative to the foot, as in claim(). */
  extent(x: number, y: number, z: number): number {
    return Math.hypot(x / this.width, Math.max(0, y - this.centre) / this.depth, z / this.width);
  }

  private patch(x: number, y: number, z: number): number {
    const h = (y - this.centre) / this.depth;
    const scale = 16 / Math.max(0.45, Math.hypot(x / this.width, Math.max(0, h), z / this.width));
    return Math.round(x * scale / this.width) + 64 * Math.round(z * scale / this.width) +
      4096 * Math.round(h * (h < 0 ? 16 : scale));
  }

  /** Coordinates relative to the foot. Only accepted shoots reserve a patch. */
  claim(x: number, y: number, z: number): void {
    const k = this.patch(x, y, z);
    this.claims.set(k, (this.claims.get(k) ?? 0) + 1);
    if (this.branches) {
      const cell = this.cell(x, y, z);
      this.branches.set(cell, 1 + (this.branches.get(cell) ?? 0));
    }
  }

  private cell(x: number, y: number, z: number): number {
    const s = 8 / this.depth;
    return Math.floor(x * s) + 256 * Math.floor(y * s) + 65536 * Math.floor(z * s);
  }

  /** Choose an opening while there are still several seasons to reach it.
   * Sample installed shoots and the current sky, never future occupancy.
   * Return a change in unit bearing to carry down the lateral. */
  opening(at: Point, span: Direction, seasons: number, field: LateralField): Direction | undefined {
    const size = Math.hypot(...span);
    const branches = this.branches;
    if (!branches || size < 1e-6 || seasons <= 0) return;
    const x = at[0] - this.origin[0], y = at[1] - this.origin[1], z = at[2] - this.origin[2];
    const side = unit(-z, 0, x), outward = unit(x, 0, z);
    const base = unit(...span);
    const strength = this.strength * Math.min(1, seasons / 3, size / (this.depth * 0.27));
    const score = (d: Direction) => {
      let value = dot(d, base);
      for (const t of [0.5, 1]) {
        const u = x + t * size * d[0], v = y + t * size * d[1], w = z + t * size * d[2];
        const cell = this.cell(u, v, w);
        const count = branches.get(cell) ?? 0;
        const sky = field.sampleSky(u + this.origin[0], v + this.origin[1], w + this.origin[2]);
        const reach = Math.hypot(u, w) / this.width;
        const rise = Math.max(0, (v - this.centre) / this.depth);
        const border = Math.hypot(reach, rise);
        value += strength * (2.2 / (2 + count) + (this.dna.lateralLight ?? 0) * sky * 0.36 -
          2 * Math.max(0, border - 1));
      }
      return value;
    };
    let best = base, high = score(base);
    // Keep the planned bearing as the default. Offer less radial paths
    // too, so competing laterals can occupy gaps inside the crown.
    for (const turn of [-0.6, 0, 0.6]) for (const lift of [-0.35, 0.15, 0.65]) {
      const d = unit(base[0] + strength * (-0.22 * outward[0] + turn * side[0]),
        base[1] + strength * lift, base[2] + strength * (-0.22 * outward[2] + turn * side[2]));
      const value = score(d);
      if (value > high + 1e-9) { high = value; best = d; }
    }
    if (best === base) return;
    return [best[0] - base[0], best[1] - base[1], best[2] - base[2]];
  }

  /** Divert an outward heading along the local tangent of the crown.
   * Use the gradient of the same ellipsoid as the occupancy check. */
  alongSurface(at: Point, d: Direction): Direction | undefined {
    const x = at[0] - this.origin[0], y = at[1] - this.origin[1], z = at[2] - this.origin[2];
    if (this.extent(x, y, z) < 0.8) return;
    const normal = unit(x / (this.width * this.width), Math.max(0, y - this.centre) / (this.depth * this.depth),
      z / (this.width * this.width));
    const outward = dot(normal, d);
    if (outward <= 0 || outward >= 1 - 1e-8) return;
    return unit(d[0] - outward * normal[0], d[1] - outward * normal[1], d[2] - outward * normal[2]);
  }

  /** How much unoccupied crown can a growing tip reach in this direction?
   * Check both the next internode and the space beyond it. The first
   * sample prevents an empty distant patch drawing a tip through a crowd. */
  roomAhead(at: Point, d: Direction, length: number): number {
    if (!this.branches) return 0;
    let room = 0;
    for (const t of [1, 2.5]) {
      const x = at[0] - this.origin[0] + d[0] * length * t;
      const y = at[1] - this.origin[1] + d[1] * length * t;
      const z = at[2] - this.origin[2] + d[2] * length * t;
      const count = this.branches.get(this.cell(x, y, z)) ?? 0;
      const edge = this.extent(x, y, z);
      const inside = Math.max(0, Math.min(1, (1.08 - edge) * 6));
      room += inside * (0.35 * this.vacancy(x, y, z) + 0.65 / (1 + count));
    }
    return room * 0.5;
  }

  private vacancy(x: number, y: number, z: number): number {
    return 1 / (1 + (this.claims.get(this.patch(x, y, z)) ?? 0));
  }

  private exposure(x: number, y: number, z: number): Direction {
    const rise = Math.max(0.04 * this.depth, y - this.centre);
    const r = Math.hypot(x / this.width, rise / this.depth, z / this.width);
    const k = Math.max(0, Math.min(1, (1 - r) * 4)) / (Math.hypot(x, rise, z) || 1);
    return [x * k, rise * k, z * k];
  }

  /** Fine buds keep their fork plane unless another tip has already
   * occupied that opening. Never spend another bud on a failed attempt. */
  tip(x: number, y: number, z: number, d: Direction, length: number): Direction {
    const normal = this.exposure(x, y, z);
    const light = this.dna.phototropism;
    const shoulder = this.strength * Math.min(1, Math.hypot(x, z) / (0.67 * this.width));
    const lift = d[1] < 0.4 ? (light - 0.25 * d[1]) * (1 - shoulder) : 0;
    const w = shoulder * light;
    const base = unit(d[0] + w * normal[0], d[1] + w * normal[1] + lift, d[2] + w * normal[2]);
    const free = (v: Direction) => this.vacancy(x + v[0] * length, y + v[1] * length, z + v[2] * length);
    let best = base, score = free(base);
    if (score === 1) return base;
    const side = unit(-z, 0, x);
    for (const sign of [-1, 1]) {
      const turn = sign * 0.52 * shoulder;
      const other = unit(base[0] + turn * side[0], base[1] - Math.abs(turn) * 0.2, base[2] + turn * side[2]);
      const value = free(other) - (1 - dot(other, base));
      if (value > score) { score = value; best = other; }
    }
    return best;
  }

  /** Compare complete internodes, including the space that the next
   * division would need. Only installed wood claims space permanently. */
  choose(at: Point, heading: Direction, length: number, radius: number, parent: number,
    daughters: Direction[], wood: Neighborhood): Direction {
    if (!this.strength || length <= 1e-8) return heading;
    const x = at[0] - this.origin[0], y = at[1] - this.origin[1], z = at[2] - this.origin[2];
    const normal = this.exposure(x, y, z);
    const weight = this.strength * Math.min(1, Math.hypot(x, z) / (0.55 * this.depth));
    // At the shoulder the local horizon is a better route to the
    // boundary than another upward turn. Preserve each fork's bearing
    // and fade the correction toward the apex and the main stem.
    const flank = this.strength * Math.min(1, Math.max(0, Math.hypot(x, z) / this.width * 2 - 0.65)) *
      Math.min(1, Math.max(0, (this.dna.matureHeight - y) / (0.55 * this.depth)));
    const guide = unit(heading[0], heading[1] * (1 - 0.48 * flank), heading[2]);
    const clearance = this.dna.lateralClearance ?? 0;
    const margin = length * 0.48;
    const source = wood.parent(parent);
    const reachLimit = length * (daughters.length ? 2 : 1) + margin + radius;
    // The wood grid returns whole cells. Reject segments beyond the
    // furthest possible daughter before testing alternative bearings.
    const near = clearance ? wood.index.near(at, at, reachLimit).filter(s => {
      if (s.tree === wood.tree && (s.from === source || s.to === source)) return false;
      const bound = reachLimit + Math.max(s.r0, s.r1);
      let distance2 = 0;
      for (let i = 0; i < 3; i++) {
        const gap = Math.max(0, Math.min(s.a[i], s.b[i]) - at[i], at[i] - Math.max(s.a[i], s.b[i]));
        distance2 += gap * gap;
      }
      return distance2 <= bound * bound;
    }) : [];
    const side = unit(-z, 0, x);
    function room(a: Point, b: Point, r: number): number {
      if (!near.length) return 1;
      let gap = margin * margin;
      for (const s of near) {
        gap = Math.min(gap, separation(a, b, r, r, s));
        if (gap < 0) return -2;
      }
      return gap / (margin * margin);
    }
    let best = heading, score = -Infinity;
    const offer = (d: Direction) => {
      const alignment = dot(d, guide);
      if (dot(d, heading) < 0.12) return;
      const end: Direction = [at[0] + d[0] * length, at[1] + d[1] * length, at[2] + d[2] * length];
      const free = room(at, end, radius);
      let next = 1;
      for (const child of daughters) {
        const aim = unit(child[0] + d[0] * 0.45, child[1] + d[1] * 0.45, child[2] + d[2] * 0.45);
        const tip: Direction = [end[0] + aim[0] * length, end[1] + aim[1] * length, end[2] + aim[2] * length];
        next = Math.min(next, room(end, tip, radius * 0.72));
        if (next < 0) break;
      }
      const open = this.vacancy(x + d[0] * length, y + d[1] * length, z + d[2] * length);
      const value = alignment + weight * (0.38 * dot(normal, d) + 0.52 * open) +
        this.strength * clearance * (0.65 * free + 0.32 * next);
      if (value > score) { score = value; best = d; }
    };
    offer(heading);
    const reach = weight * 0.38;
    for (const sign of [0, -1, 1]) {
      const turn = sign * this.strength * 0.86;
      offer(unit(guide[0] + reach * normal[0] + turn * side[0],
        guide[1] + reach * normal[1], guide[2] + reach * normal[2] + turn * side[2]));
    }
    return best;
  }
}

/** Competition for a limited flush of shoots. Use local coordinates and a
 * pair of nested grids so a small gap inside a crowded branch family is
 * worth less than an equally open gap in a sparse part of the crown. */
export class BudCompetition {
  private readonly local = new Map<number, number>();
  private readonly region = new Map<number, number>();
  private readonly scale: number;
  private readonly spread: number;
  private readonly light: number;
  private readonly height: number;
  private readonly depth: number;

  constructor(dna: CambiumDna, height: number, radius: number) {
    // 24 cells across the height, grouped three across per region.
    this.height = height;
    this.scale = 24 / height;
    this.spread = 1 / radius;
    this.light = dna.phototropism;
    this.depth = height * crownDepthFraction(dna);
  }

  private key(x: number, y: number, z: number, scale: number): number {
    return Math.floor(x * scale) + 1024 * (Math.floor(y * scale) + 1024 * Math.floor(z * scale));
  }

  claim(x: number, y: number, z: number): void {
    const cell = this.key(x, y, z, this.scale);
    const zone = this.key(x, y, z, this.scale / 3);
    this.local.set(cell, 1 + (this.local.get(cell) ?? 0));
    this.region.set(zone, 1 + (this.region.get(zone) ?? 0));
  }

  // Use the growing tree's dimensions. On the skirt, aim at the sides
  // of the crown rather than the ground below the lowest limb.
  private edge(x: number, y: number, z: number): number {
    const rise = Math.max(0, 1 + (y - this.height) / this.depth);
    return Math.hypot(x * this.spread, z * this.spread, rise);
  }

  /** Project the current bearing one and two cells forward. Reward
   * progress toward the surface only if there is room for the next fork.
   * Sampling in crown cells keeps the same rule at different tree sizes. */
  openingAhead(x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const length = Math.hypot(dx, dy, dz);
    if (!length) return 0;
    const step = 1 / (this.scale * length);
    const edge = this.edge(x, y, z);
    let score = 0;
    for (const t of [step, 2 * step]) {
      const u = x + t * dx, v = y + t * dy, w = z + t * dz;
      const next = this.edge(u, v, w);
      const near = this.local.get(this.key(u, v, w, this.scale)) ?? 0;
      const wide = this.region.get(this.key(u, v, w, this.scale / 3)) ?? 0;
      const exposure = Math.max(0, 1 - 4 * Math.abs(0.96 - next));
      const progress = Math.max(0, Math.min(1, 0.5 + (next - edge) * 8));
      score += exposure * (0.5 + progress) / Math.sqrt((1 + near) * (1 + wide / 12));
    }
    return score * 0.5;
  }

  // Favour the shoulder just inside the estimated surface. The local
  // and regional occupancy penalties in priority still apply.
  private opportunity(x: number, y: number, z: number): number {
    const edge = this.edge(x, y, z);
    return Math.max(0, 1 - 3 * Math.abs(0.9 - edge));
  }

  /** Compare the next internode and the gap its daughters would inherit.
   * Keep the original bearing as a candidate so a crowded crown cannot
   * force every shoot into the same radial pose. */
  outward(x: number, y: number, z: number, base: Direction, length: number, strength: number): Direction {
    if (!strength || !length) return base;
    const edge = this.edge(x, y, z);
    const weight = strength * Math.min(1, Math.max(0, (edge - 0.38) * 3));
    if (!weight) return base;
    const side = unit(-z, 0, x);
    const normal = unit(x * this.spread, Math.max(0, 1 + (y - this.height) / this.depth), z * this.spread);
    const score = (d: Direction) => {
      let room = 0;
      for (const t of [1, 2.5]) {
        const u = x + t * length * d[0], v = y + t * length * d[1], w = z + t * length * d[2];
        const count = this.local.get(this.key(u, v, w, this.scale)) ?? 0;
        room += 1 / (1 + count);
      }
      const alignment = dot(base, d);
      const progress = dot(normal, d) * Math.max(-1, Math.min(1, (1 - edge) * 8));
      return alignment + weight * (0.85 * room + progress);
    };
    let best = base, high = score(base);
    for (const turn of [-0.8, 0, 0.8]) for (const lift of [-0.45, 0.45]) {
      const d = unit(base[0] + weight * (normal[0] + turn * side[0]),
        base[1] + weight * (normal[1] + lift), base[2] + weight * (normal[2] + turn * side[2]));
      const value = score(d);
      if (value > high) { best = d; high = value; }
    }
    return best;
  }

  priority(x: number, y: number, z: number, establishment = 0, response = 0): number {
    const near = this.local.get(this.key(x, y, z, this.scale)) ?? 0;
    const wide = this.region.get(this.key(x, y, z, this.scale / 3)) ?? 0;
    const height = Math.min(1, Math.max(0, y * this.scale / 24));
    const reach = Math.min(1, Math.hypot(x, z) * this.spread);
    // Sunlit leaders compete with renewal on the lower, proximal
    // sections of limbs. The latter still need space at both scales.
    // Offset both counts so a single new tip cannot monopolize a cell.
    const lift = this.light * height ** 4;
    const renewal = (1 - reach) ** 2 * (1 - height);
    // A lower bough can establish a new site along its exposed length,
    // even far from the trunk where proximal renewal is weak. Both
    // neighbourhoods still compete for it. The advantage fades at the apex.
    const lateral = establishment * (1 - height) * (1 + reach);
    const outer = response ? response * this.opportunity(x, y, z) : 0;
    return (0.1 + 2 * lift + 2 * renewal + lateral + 2 * outer) / Math.sqrt((4 + near) * (24 + wide));
  }
}
