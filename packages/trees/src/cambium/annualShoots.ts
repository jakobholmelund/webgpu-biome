import { hashSeed, Random } from "../random.ts";
import { hitsObstacle, type Point } from "./clearance.ts";
import { CrownSpace, crownDepthFraction } from "./crownSpace.ts";
import type { CambiumDna } from "./dna.ts";
import type { SkyGrid } from "./sky.ts";
import { carriedLength } from "./support.ts";

type Direction = [number, number, number];
type Cone = (x: number, y: number, z: number, angle: number, azimuth: number) => Direction;

interface Axis {
  count: number;
  seed: number;
  origin: Point;
  px: Float64Array;
  py: Float64Array;
  pz: Float64Array;
  parent: Int32Array;
  firstChild: Int32Array;
  nextSibling: Int32Array;
  birthYear: Uint16Array;
  alive: Uint8Array;
  order: Uint8Array;
  az: Float64Array;
  sky: Float64Array;
}

interface Shoot {
  parent: number;
  born: number;
  depth: number;
  offset: Direction;
  heading: Direction;
  length: number;
  /** Length of the family's own wood from its anchor to the end of this shoot. */
  travel: number;
  vigour: number;
  az: number;
  light: number;
  radius: number;
  load: number;
  /** Role at birth. Either sibling can become a growing axis. */
  dominant: boolean;
  /** Both siblings were funded in separate openings last season. */
  shared?: boolean;
  /** A sibling group that found no viable path can bid once more. */
  retry?: boolean;
  /** On the founding shoot only, slots left when its first two forks close. */
  unusedFoundingSlots?: number;
}

/** Small lateral families spend part of the three-flush allowance during
 * the growing seasons. Keep their indices separate from the reserved main
 * axes so a failed bud cannot change a later scaffold slot or random draw. */
export class AnnualShoots {
  static readonly initialSlots = 7;
  private static readonly followUpSlots = 2;
  private readonly peripheralLimit: number;
  private readonly peripheral = new Set<number>();
  private readonly recoveryPairs: number;
  private readonly extensionSlots: number;
  readonly families = new Map<number, Shoot[]>();
  private readonly limit: number;
  private readonly dna: CambiumDna;
  private readonly strength: number;
  private spaceBuf?: CrownSpace;
  private gapsBuf?: CrownSpace;
  private boughRootCache = new Int32Array(256);
  private readonly scratchRng = new Random(0);

  constructor(dna: CambiumDna, strength: number, slots: number) {
    this.dna = dna;
    this.strength = strength;
    // Transfer whole founding families to continuing shoots. Start from
    // equal allowances and leave the peripheral and recovery pools intact.
    const allowance = Math.floor(slots * 0.38 * strength);
    const families = allowance / AnnualShoots.initialSlots;
    const retained = AnnualShoots.initialSlots * Math.floor(families * 0.2 * strength * (1 - dna.branchingLoss));
    this.extensionSlots = allowance + retained;
    this.limit = Math.floor((allowance - retained) / AnnualShoots.initialSlots);
    // Fund thinner supports only from the unassigned share. Reserve the
    // founding fork and a further pair of shoots per successful family.
    const free = slots - 2 * allowance;
    this.peripheralLimit = Math.floor(free * strength / (AnnualShoots.initialSlots + AnnualShoots.followUpSlots));
    // Recovery competes for the unassigned remainder of the same budget.
    const reserved = this.peripheralLimit * (AnnualShoots.initialSlots + AnnualShoots.followUpSlots);
    this.recoveryPairs = Math.floor((free - reserved) / AnnualShoots.followUpSlots);
  }

  /** Straight internodes can disappear during simplification. Carry a
   * displaced family to the nearest free end of that same run, at most
   * one founding shoot away. Never displace another living family. */
  attachment(tree: Axis, remap: Int32Array, anchor: number, reach: number, available: (j: number) => boolean): number {
    const { px, py, pz, parent, firstChild, nextSibling, alive } = tree;
    if (alive[anchor] !== 1) return -1;
    if (remap[anchor] >= 0) return remap[anchor];

    let up = parent[anchor], down = anchor;
    while (up >= 0 && remap[up] < 0) up = parent[up];
    while (down >= 0 && remap[down] < 0) {
      down = firstChild[down];
      while (down >= 0 && alive[down] !== 1) down = nextSibling[down];
    }
    let best = -1;
    for (const i of [up, down]) {
      if (i < 0 || this.families.has(i) || !available(remap[i])) continue;
      const distance = Math.hypot(px[i] - px[anchor], py[i] - py[anchor], pz[i] - pz[anchor]);
      if (distance <= reach) {
        best = remap[i];
        reach = distance;
      }
    }
    return best;
  }

  grow(tree: Axis, rings: Float64Array, year: number, grid: SkyGrid, cone: Cone): void {
    if (!this.limit || year < 2) return;
    const { dna, families } = this;
    const { px, py, pz, origin, parent, firstChild, nextSibling, alive, order } = tree;
    const height = dna.matureHeight, tip = dna.tipRadiusMm / 1000;
    let space = this.spaceBuf, gaps = this.gapsBuf;
    if (!space) {
      space = this.spaceBuf = new CrownSpace(dna, origin);
      gaps = this.gapsBuf = new CrownSpace(dna, origin, true);
    } else {
      space.clear();
      gaps!.clear();
    }
    // Release part of the extension allowance each season. Surviving
    // extensions consume it first. Unused slots return to finishing.
    let remaining = Math.floor(this.extensionSlots * Math.min(1, year / dna.matureYears));
    const fullSupport = height * 0.0015;
    let matureFamilies = 0;

    // Lower sites mature first. Save some starts for the upper crown
    // until there are too few seasons left to complete a founding fork.
    // Count living families again each year as the scaffold moves.
    const shoulder = height * (1 - 0.5 * crownDepthFraction(dna));
    const upper = (i: number) => py[i] - origin[1] >= shoulder;
    let lowerThin = 0, lowerFull = 0;
    for (const i of families.keys()) {
      if (upper(i)) continue;
      if (this.peripheral.has(i)) lowerThin++;
      else lowerFull++;
    }
    const holdback = this.strength * Math.min(1, Math.max(0, dna.matureYears - year - 1) / 3);
    const lowerThinLimit = this.peripheralLimit - Math.floor(this.peripheralLimit * holdback * 0.62);
    const lowerFullLimit = this.limit - Math.floor(this.limit * holdback * 0.32);
    const recruits: { anchor: number; score: number }[] = [];
    if (this.boughRootCache.length < tree.count) {
      let cap = this.boughRootCache.length;
      while (cap < tree.count) cap <<= 1;
      this.boughRootCache = new Int32Array(cap);
    }
    const boughRootCache = this.boughRootCache;
    boughRootCache.fill(-2, 0, tree.count);
    const boughRoot = (node: number): number => {
      const cached = boughRootCache[node];
      if (cached !== -2) return cached;
      let cur = node;
      while (cur >= 0 && parent[cur] >= 0 && order[parent[cur]] > 0) {
        const p = parent[cur];
        if (boughRootCache[p] !== -2) { cur = boughRootCache[p]; break; }
        cur = p;
      }
      boughRootCache[node] = cur;
      return cur;
    };
    const ox = origin[0], oy = origin[1], oz = origin[2];
    for (let i = 1; i < tree.count; i++) {
      if (!order[i] || alive[i] !== 1) continue;
      const bough = boughRoot(i);
      const rx = px[i] - ox, ry = py[i] - oy, rz = pz[i] - oz;
      if (firstChild[i] < 0) gaps!.claimPair(rx, ry, rz, bough, space);
      else gaps!.claim(rx, ry, rz, bough);
      if (families.has(i) || year <= tree.birthYear[i]) continue;
      const r = rings[i];
      if (r > height * 0.005 || firstChild[i] < 0 || nextSibling[firstChild[i]] >= 0) continue;
      const light = Math.min(1, 0.45 + 0.75 * tree.sky[i]);
      if (r < fullSupport) {
        // A lit axis near the surface can start while still slender.
        // Require wood for both daughters and rank the sites together
        // so the oldest, lowest indices cannot exhaust this year's draw.
        if (this.peripheral.size >= this.peripheralLimit || r < 2 * tip || light <= 0.6) continue;
        const reach = gaps!.extent(rx, ry, rz);
        // Young upper shoots can establish inside the rim if they
        // already passed the same light and wood requirements.
        if (reach < (upper(i) ? 0.68 : 0.9)) continue;
        const noise = this.scratchRng.reseed(hashSeed(tree.seed ^ i) ^ hashSeed(year)).range(0.8, 1.2);
        recruits.push({ anchor: i, score: light * noise * Math.min(1, reach) * Math.sqrt(r) });
        continue;
      }
      if (families.size - this.peripheral.size >= this.limit) continue;
      const low = !upper(i);
      if (low && lowerFull >= lowerFullLimit) continue;
      const chance = Math.sqrt(this.strength) * light * Math.min(1, r / (height * 0.0025));
      if (this.scratchRng.reseed(hashSeed(tree.seed ^ i) ^ hashSeed(year)).chance(chance)) {
        families.set(i, []);
        if (low) lowerFull++;
      }
    }
    recruits.sort((a, b) => b.score - a.score);
    for (const { anchor } of recruits) {
      if (this.peripheral.size >= this.peripheralLimit) break;
      if (!upper(anchor)) {
        if (lowerThin >= lowerThinLimit) continue;
        lowerThin++;
      }
      families.set(anchor, []);
      this.peripheral.add(anchor);
    }
    // Apical dominance favours the continuation. Weight its share of
    // demand at the parent by the same vigour that funds extension.
    const imbalance = Math.sqrt(this.strength) * (dna.forkAsymmetry ?? 0) * (0.10 + 0.47 * dna.apicalDominance);
    // Beyond the first fork, tip loads add along the continuation. Apply
    // leverage only inside the original family, so it cannot
    // compound exponentially with the number of extension seasons.
    const contribution = (s: Shoot) => {
      const flow = s.load || 0.5 + s.light;
      if (s.depth > 3) return flow * s.vigour;
      const lever = 1 + dna.thigmoThickening * s.length / dna.internodeLen;
      // Diminishing returns from distant tips prevent an extended
      // daughter from taking the entire collar from its sibling.
      const demand = s.depth === 3 && s.load ? 1 + Math.log1p(s.load) : flow;
      return demand * (s.vigour * lever);
    };
    for (const [i, shoots] of families) {
      if (alive[i] !== 1 || firstChild[i] < 0 || nextSibling[firstChild[i]] >= 0) {
        this.peripheral.delete(i);
        families.delete(i);
        continue;
      }
      const base: Direction = [px[i] - origin[0], py[i] - origin[1], pz[i] - origin[2]];
      const p = parent[i], len = Math.hypot(px[i] - px[p], py[i] - py[p], pz[i] - pz[p]) || 1;
      const axis: Direction = [(px[i] - px[p]) / len, (py[i] - py[p]) / len, (pz[i] - pz[p]) / len];
      const rng = this.scratchRng.reseed(hashSeed(tree.seed ^ i ^ 0x72a8d9) ^ hashSeed(year));
      // Founding shoots advance one level per season.
      const last = shoots.length;
      const peripheral = this.peripheral.has(i);
      const supply = peripheral ? Math.min(1, rings[i] / fullSupport) : 1;
      const bough = boughRoot(i);
      for (const s of shoots) if (s.depth <= 3) space.claim(base[0] + s.offset[0], base[1] + s.offset[1], base[2] + s.offset[2], bough);
      for (let j = last ? 0 : -1; j < last; j++) {
        const stem = shoots[j];
        if (stem && (stem.born !== year - 1 || stem.depth >= 3)) continue;
        const depth = stem ? stem.depth + 1 : 1;
        const offset = stem?.offset ?? [0, 0, 0];
        const from: Direction = [px[i] + offset[0], py[i] + offset[1], pz[i] + offset[2]];
        const plane = (stem?.az ?? tree.az[i]) + dna.divergenceDeg * Math.PI / 180 + rng.range(-0.75, 0.75);
        const run = supply * dna.internodeLen * dna.lateralExtension * (depth === 1 ? 1.55 : depth === 2 ? 1.48 : 0.67);
        for (let side = stem ? 0 : 1; side < 2; side++) {
          const az = plane + (side ? Math.PI + rng.range(-0.6, 0.6) : 0);
          const angle = dna.branchAngleDeg * Math.PI / 180 * (side ? rng.range(0.7, 1.15) : rng.range(0.2, 0.52));
          const vigour = stem ? 1 + (side ? -imbalance : imbalance) : 1;
          const length = run * rng.range(0.8, 1.15) * Math.sqrt(vigour) * (side && stem ? 1 - dna.branchingLoss : 1);
          if (!(length > 0)) continue;
          const d = cone(...(stem?.heading ?? axis), angle, az);
          const heading = space.tip(from[0] - origin[0], from[1] - origin[1], from[2] - origin[2], d, length, bough);
          const end: Direction = [from[0] + length * heading[0], from[1] + length * heading[1], from[2] + length * heading[2]];
          if (grid.hasObstacles && grid.obstacleShapes.some(o => o.kind === "block" && hitsObstacle(from, end, tip, o))) continue;
          const light = grid.sampleSky(...end);
          if (light < 0.12 * (1 - dna.shadeTolerance)) continue;
          const delta: Direction = [end[0] - px[i], end[1] - py[i], end[2] - pz[i]];
          space.claim(base[0] + delta[0], base[1] + delta[1], base[2] + delta[2], bough);
          shoots.push({ parent: j, born: year, offset: delta, heading, length, travel: (stem?.travel ?? 0) + length, vigour, az, light, depth,
            radius: tip, load: 0, dominant: depth === 3 && !side });
        }
      }
      if (!shoots.length) {
        this.peripheral.delete(i);
        families.delete(i);
        continue;
      }

      // The first three generations reserve 1 + 2 + 4 shoots. Once that
      // window closes, a failed daughter can never spend its reservation.
      // Record the shortfall before any extensions join the family.
      const founder = shoots[0];
      const age = year - founder.born;
      if (age === 2) founder.unusedFoundingSlots = AnnualShoots.initialSlots - shoots.length;
      if (age >= 3) {
        if (peripheral) matureFamilies++;
        // Recompute capacity each season. Surviving shoots below are
        // charged against it, so a released slot cannot accumulate.
        remaining += founder.unusedFoundingSlots ?? 0;
      }

      for (const s of shoots) {
        if (s.depth > 3) remaining--;
        gaps!.claim(base[0] + s.offset[0], base[1] + s.offset[1], base[2] + s.offset[2], bough);
      }
    }

    // Each established family releases one pair for extension and up to
    // one for recovery. All surviving extensions were debited above.
    const recovery = Math.min(this.recoveryPairs, matureFamilies);
    remaining += (matureFamilies + recovery) * AnnualShoots.followUpSlots;
    // A large family can spend a season's entire release before a
    // younger one gets a turn. Let each family put its best opening
    // forward first. Recheck the actual paths against intervening claims.
    if (remaining > 0) {
      type Opening = { i: number; shoots: Shoot[]; j: number; priority: number; round: number };
      const bids: Opening[] = [];
      for (const [i, shoots] of families) {
        const latest = shoots[shoots.length - 1].born;
        if (latest >= year || latest < year - 2) continue;
        const local: Opening[] = [];
        const score = (s: Shoot) => {
          const at: Direction = [px[i] + s.offset[0], py[i] + s.offset[1], pz[i] + s.offset[2]];
          const room = gaps!.roomAhead(at, s.heading, dna.internodeLen * dna.lateralExtension);
          // Fraction of the path grown beyond the three founding levels.
          const established = 1 - 3 / s.depth;
          // Give both successful sides of a fork their next turn before
          // spending the same slots on marginal new openings.
          const continuity = shoots[s.parent].shared ? 1 : 0;
          return room + (dna.lateralLight ?? 0) * s.light + this.strength * (established + continuity);
        };
        // Only the last sibling needs a marker. It represents the pair.
        for (let j = shoots.length - 1; j >= 0 && shoots[j].born >= year - 2; j--) {
          const retry = shoots[j].born === year - 2;
          if (shoots[j].depth < 3 || (retry && !shoots[j].retry)) continue;
          const paired = j > 0 && shoots[j - 1].parent === shoots[j].parent;
          const priority = Math.max(score(shoots[j]), paired ? score(shoots[j - 1]) : 0);
          local.push({ i, shoots, j, priority, round: 0 });
          if (paired) j--;
        }
        local.sort((a, b) => shoots[b.j].born - shoots[a.j].born || b.priority - a.priority);
        // If both sides grew last year, let their children compete in
        // the same round. Each still has to win its own light and space.
        const shared = new Map<number, Opening>();
        let round = 0;
        for (const bid of local) {
          const stem = shoots[shoots[bid.j].parent];
          const other = stem.shared && shared.get(stem.parent);
          if (other) {
            bid.priority = other.priority;
            bid.round = other.round;
          } else {
            bid.round = round++;
            // Only a founding retry pays the extra round. An established
            // family has already won space in a previous season.
            if (shoots[bid.j].born === year - 2 && shoots[bid.j].depth <= 3) bid.round++;
            if (stem.shared) shared.set(stem.parent, bid);
          }
          bids.push(bid);
        }
      }
      bids.sort((a, b) => a.round - b.round || b.priority - a.priority || a.i - b.i);
      for (const { i, shoots, j } of bids) {
        if (remaining <= 0) {
          // An extension that lost its turn can bid once next season.
          // Mark only the last sibling, just like a blocked pair.
          if (shoots[j].born === year - 1 && shoots[j].depth > 3) shoots[j].retry = true;
          continue;
        }
        const available = remaining;
        remaining = this.extend(tree, i, shoots, j, year, grid, gaps!, cone, imbalance, remaining);
        // Defer the whole bid only when neither sibling grew. The
        // birth-year window expires even if the second bid also fails.
        if (remaining === available && shoots[j].born === year - 1) shoots[j].retry = true;
      }
    }

    for (const [i, shoots] of families) {
      // Accumulate live tip demand and leverage back to the collar.
      // A daughter starts at bud size. It can only add a ring once its
      // own descendants carry load, within its share of the living parent.
      for (const s of shoots) s.load = 0;
      for (let j = shoots.length - 1; j > 0; j--) {
        const s = shoots[j], a = s.offset;
        s.light = grid.sampleSky(px[i] + a[0], py[i] + a[1], pz[i] + a[2]);
        shoots[s.parent].load += contribution(s);
      }
      for (const s of shoots) {
        if (!s.load) continue;
        const stem = shoots[s.parent];
        const share = stem ? (contribution(s) / stem.load) ** (1 / dna.pipeExponent) : 1 - dna.apicalDominance * 0.65;
        // Load above a single tip accelerates ring deposition with
        // diminishing returns. The parent still bounds each section.
        const reserve = 0.75 * this.strength * (dna.supportTaper ?? 0) * (1 - 1 / Math.max(1, s.load));
        const demand = Math.min(height * 0.002 * (1 + 0.5 * reserve), (stem?.radius ?? rings[i]) * share);
        // Young, short runs reach their pipe demand faster than the
        // long axes that support them. No annual growth on a naked tip.
        const gain = tip + 3 * (demand + tip * s.load ** (1 / dna.pipeExponent)) / dna.matureYears;
        s.radius = Math.max(s.radius, Math.min(demand, s.radius + gain * (1 + reserve)));
      }
    }
  }

  /** Compare siblings against the same unclaimed space. Either can win
   * the next internode, or share the parent's supply in separate gaps. */
  private extend(
    tree: Axis, i: number, shoots: Shoot[], j: number, year: number, grid: SkyGrid,
    gaps: CrownSpace, cone: Cone, imbalance: number, remaining: number,
  ): number {
    const { dna } = this;
    const { px, py, pz, origin, parent: axParent, order } = tree;
    let bough = i;
    while (bough >= 0 && axParent[bough] >= 0 && order[axParent[bough]] > 0) bough = axParent[bough];
    const height = dna.matureHeight, tip = dna.tipRadiusMm / 1000;
    const minLight = 0.12 * (1 - dna.shadeTolerance);
    const blocks = grid.hasObstacles ? grid.obstacleShapes.filter(o => o.kind === "block") : undefined;
    const propose = (j: number) => {
      const stem = shoots[j];
      const parent = shoots[stem.parent];
      const supply = Math.min(1, parent.radius / (height * 0.0012));
      const rng = new Random(hashSeed(tree.seed ^ i ^ 0xa83dab) ^ hashSeed(year * 131 + j));
      const from: Direction = [px[i] + stem.offset[0], py[i] + stem.offset[1], pz[i] + stem.offset[2]];
      const az = stem.az + dna.divergenceDeg * Math.PI / 180 + rng.range(-0.6, 0.6);
      const angle = dna.branchAngleDeg * Math.PI / 180;
      const lift = stem.dominant ? 1.65 : 0.72;
      const length = dna.internodeLen * dna.lateralExtension * (1.5 + supply) * rng.range(0.85, 1.18);
      if (!(length > 0)) return;
      // A family that has outgrown its founding shoot rests, and its slots go to others.
      if (stem.travel + length > carriedLength(shoots[0].radius)) return;
      // Draw once per bud. Testing another bearing must never buy a
      // second chance at a lower resource threshold or a different fork.
      const directions: Direction[] = [];
      for (let k = 0; k < 6; k++) {
        directions.push(cone(...stem.heading, angle * rng.range(0.18, 1.12), az + k * 2.4));
      }
      const required = 0.04 + dna.branchingLoss * rng.next() * 0.6;
      const choose = (run: number, surface: boolean) => {
        let best = -Infinity, path;
        for (const direction of directions) {
          const d = surface ? gaps.alongSurface(from, direction) : direction;
          if (!d) continue;
          const align = d[0] * stem.heading[0] + d[1] * stem.heading[1] + d[2] * stem.heading[2];
          if (surface && align < 0.1) continue;
          const x = from[0] + run * d[0], y = from[1] + run * d[1], z = from[2] + run * d[2];
          if (y < py[i] && d[1] < -0.1) continue;
          const light = grid.sampleSky(x, y, z);
          if (light < minLight) continue;
          if (blocks?.some(o => hitsObstacle(from, [x, y, z], tip, o))) continue;
          const open = gaps.roomAhead(from, d, run, bough);
          if (open * Math.sqrt(supply) < required) continue;
          const value = align + this.strength * (2.1 * open + (dna.lateralLight ?? 0) * light + lift * dna.phototropism * d[1]);
          if (value > best) {
            best = value;
            path = { winner: d, length: run, exposure: open, sky: light };
          }
        }
        return path;
      };
      let path = choose(length, false) ?? choose(length, true);
      if (!path) {
        for (const scale of [0.75, 0.5, 1 / 3]) {
          path = choose(length * scale, false) ?? choose(length * scale, true);
          if (path) break;
        }
      }
      if (!path) return;
      const { exposure, sky } = path;
      // Steering rewards alignment and upward lift. Compare the resulting
      // sites on equal terms so a leader cannot collect that bonus twice.
      const resources = 1.55 * exposure + (dna.lateralLight ?? 0) * sky;
      const priority = resources + 0.18 * dna.apicalDominance * (stem.dominant ? 1 : 0) + 0.1 * stem.vigour;
      return { j, stem, from, az, angle, ...path, priority, rng };
    };

    type Bid = NonNullable<ReturnType<typeof propose>>;
    const grow = (bid: Bid, share: number, reserve = 0) => {
      const { j, stem, winner, from, az, angle, rng } = bid;
      const length = bid.length * Math.sqrt(share);
      const fork = remaining > reserve + 1 &&
        rng.chance((1 - (stem.dominant ? 0.5 : 0.15) * dna.apicalDominance) * (1 - dna.branchingLoss));
      for (let side = 0; side < (fork ? 2 : 1) && remaining > 0; side++) {
        const heading = side ? cone(...winner, angle * rng.range(0.75, 1.15), az + Math.PI) : winner;
        const run = length * (side ? rng.range(0.42, 0.75) : 1);
        const end: Direction = [from[0] + run * heading[0], from[1] + run * heading[1], from[2] + run * heading[2]];
        if (side && blocks?.some(o => hitsObstacle(from, end, tip, o))) continue;
        const light = grid.sampleSky(...end);
        if (light < minLight) {
          if (!side) break;
          continue;
        }
        const offset: Direction = [end[0] - px[i], end[1] - py[i], end[2] - pz[i]];
        gaps.claim(end[0] - origin[0], end[1] - origin[1], end[2] - origin[2], bough);
        shoots.push({ parent: j, depth: stem.depth + 1, born: year, dominant: !side, offset, heading,
          length: run, travel: stem.travel + run, vigour: side ? 1 - imbalance : 1, az, light, radius: tip, load: 0 });
        remaining--;
      }
    };

    // Sharing needs light and space at both the proposed site and the
    // shorter run the parent's divided supply can actually support.
    const share = 0.5 + 0.25 * dna.apicalDominance;
    const lightFloor = 1.65 * minLight;
    const openFloor = 0.25 + dna.branchingLoss * 0.25;
    const viable = (bid: Bid, run: number) => {
      const [x, y, z] = bid.from, [dx, dy, dz] = bid.winner;
      return grid.sampleSky(x + run * dx, y + run * dy, z + run * dz) >= lightFloor &&
        gaps.roomAhead(bid.from, bid.winner, run) >= openFloor;
    };
    const canShare = (first: Bid, second: Bid) => {
      if (remaining < 2 || Math.min(first.sky, second.sky) < lightFloor) return false;
      const support = Math.min(1, shoots[first.stem.parent].radius / (height * 0.00125));
      if (Math.min(first.exposure, second.exposure) * Math.sqrt(support) < openFloor) return false;

      // Divergent headings can still cross. Require increasing separation
      // from the start and at least one mean internode between endpoints.
      const u = first.winner, v = second.winner;
      const apart = 1 - (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]);
      if (apart < 0.14 + 0.1 * dna.apicalDominance) return false;
      const r = first.length * Math.sqrt(share), s = second.length * Math.sqrt(1 - share);
      const x = first.from[0] - second.from[0], y = first.from[1] - second.from[1], z = first.from[2] - second.from[2];
      const dx = r * u[0] - s * v[0], dy = r * u[1] - s * v[1], dz = r * u[2] - s * v[2];
      if (x * dx + y * dy + z * dz < 0 || Math.hypot(x + dx, y + dy, z + dz) < 0.5 * (r + s)) return false;
      return viable(first, r) && viable(second, s);
    };

    const a = propose(j);
    const b = j > 0 && shoots[j - 1].parent === shoots[j].parent ? propose(j - 1) : undefined;
    if (!a || !b) {
      const only = a ?? b;
      if (only) grow(only, 1);
      return remaining;
    }
    const [first, second] = a.priority > b.priority ? [a, b] : [b, a];
    if (canShare(first, second)) {
      // Hold one slot for the second tip even if the first can fork.
      first.stem.shared = second.stem.shared = true;
      grow(first, share, 1);
      grow(second, 1 - share);
    } else {
      grow(first, 1);
    }
    return remaining;
  }
}
