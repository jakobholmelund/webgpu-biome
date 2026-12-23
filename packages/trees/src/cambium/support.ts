import type { CambiumDna } from "./dna.ts";

/** The longest shoot (m) that wood of this radius (m) holds up: length goes with diameter to the power 2/3 (elastic
 * similarity). Green wood would buckle at about twice this. A side branch is planned no longer, and a family of shoots
 * grows no longer: without a limit both went for whatever air was open, and ended as bare rods or hung to the ground. */
export function carriedLength(radius: number): number {
  return 40 * (2 * radius) ** (2 / 3);
}

export const WOOD_DENSITY = 620;

/** Last season's wood plus the foliage present at this year's light pass. */
export class SupportLoads {
  mass: Float64Array;
  mx: Float64Array;
  mz: Float64Array;

  constructor(size: number) {
    this.mass = new Float64Array(size);
    this.mx = new Float64Array(size);
    this.mz = new Float64Array(size);
  }

  /** The light pass seeds mass with one value per segment each year.
   * Replace those with subtree totals and moments about the local pivot.
   * Pruned shoots no longer contribute, even if they saw light this year. */
  collect(tree: SupportTree, live: Int32Array, count: number): void {
    const { firstChild, nextSibling, alive, px, pz } = tree;
    const { mass, mx, mz } = this;
    for (let k = count - 1; k >= 0; k--) {
      const i = live[k];
      let x = 0, z = 0;
      for (let c = firstChild[i]; c >= 0; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        x += mx[c] + mass[c] * (px[c] - px[i]);
        z += mz[c] + mass[c] * (pz[c] - pz[i]);
        mass[i] += mass[c];
      }
      mx[i] = x;
      mz[i] = z;
    }
  }
}

interface SupportTree {
  dna: CambiumDna;
  parent: Int32Array;
  firstChild: Int32Array;
  nextSibling: Int32Array;
  alive: Uint8Array;
  order: Uint8Array;
  radius: Float64Array;
  pipeArea: Float64Array;
  mass: Float64Array;
  px: Float64Array;
  pz: Float64Array;
  cmX: Float64Array;
  cmZ: Float64Array;
}

/**
 * Grow a section inside the scaffold's reserved envelope. Use the current
 * flush's living pipes and the last light pass's mass and centre of gravity.
 * They include fine growth. Newly extended shoots start carrying weight at
 * the next light pass. Indices are persistent and parents precede children.
 */
export function growSupportRings(
  tree: SupportTree, live: Int32Array, count: number, planned: Float32Array,
  rings: Float64Array, year: number, loads?: SupportLoads,
): void {
  if (!count) return;
  const { dna, order, radius, pipeArea, mass, px, pz, cmX, cmZ } = tree;
  const history = dna.growthMemory ?? 0;
  // Before leader release, only the seasonal model sizes the scaffold.
  const juvenile = dna.matureHeight <= (dna.leaderReleaseHeight ?? 0);
  const strength = (dna.supportTaper ?? 0) * (juvenile ? history : 1);
  const { firstChild, nextSibling, alive } = tree;
  const tip = dna.tipRadiusMm / 1000;
  const maturity = Math.min(1, year / dna.matureYears);
  const memory = strength * history;
  loads?.collect(tree, live, count);
  // A balanced or upright axis still carries compression. Evaluate both
  // daughters about the same pivot before adding their moments as magnitudes.
  function load(i: number, p: number): number {
    let actual = 0;
    if (loads) {
      const m = loads.mass[i];
      actual = 0.1 * dna.matureHeight * m +
        Math.hypot(loads.mx[i] + m * (px[i] - px[p]), loads.mz[i] + m * (pz[i] - pz[p]));
      if (history === 1) return actual;
    }
    const arm = Math.hypot(cmX[i] - px[p], cmZ[i] - pz[p]);
    const nominal = mass[i] * (0.1 * dna.matureHeight + arm);
    return loads ? nominal + history * (actual - nominal) : nominal;
  }
  // Convert the bending moment to a length via the section modulus
  // of round wood. Stems and primary leaders have a full maturation
  // period to lay down rings. Later branches have roughly half as long.
  function increment(i: number, carried: number): number {
    const pipe = Math.pow(pipeArea[i], 1 / dna.pipeExponent);
    const bending = Math.cbrt(carried / (WOOD_DENSITY * dna.matureHeight));
    return 0.5 * tip + (order[i] < 2 ? 1 : 2) * (pipe + dna.thigmoThickening * bending) / dna.matureYears;
  }

  // The trunk has no parent allowance. Its own live crown determines
  // deposition, with the reserved radius as a ceiling. Ease the blend
  // so near-full memory doesn't give seedlings a slice of an adult bole.
  const stemMemory = memory * memory * (3 - 2 * memory);
  for (let k = 0; k < count; k++) {
    const p = live[k];
    if (!planned[p]) {
      rings[p] = radius[p];
      continue;
    }
    if (!order[p] && !stemMemory) rings[p] = radius[p];
    else if (!order[p]) {
      const par = tree.parent[p];
      const limit = Math.max(tip, rings[p]) + increment(p, load(p, par < 0 ? p : par));
      const grown = radius[p] - stemMemory * Math.max(0, radius[p] - limit);
      rings[p] = Math.max(rings[p], grown);
    }
    let total = 0;
    for (let c = firstChild[p]; c >= 0; c = nextSibling[c]) {
      if (alive[c] === 1) total += load(c, p);
    }
    // Primary leaders inherit the living stem at their own junction.
    const budget = order[p] ? rings[p] : radius[p] * maturity * (1 - stemMemory) + rings[p] * stemMemory;
    for (let c = firstChild[p]; c >= 0; c = nextSibling[c]) {
      if (!planned[c] || !order[c] || alive[c] !== 1) continue;
      const flow = pipeArea[p] > 0 ? pipeArea[c] / pipeArea[p] : 0;
      const carried = load(c, p);
      const moment = total > 0 ? carried / total : flow;
      // Blend the pipe law with the area share needed to bear the load.
      const share = 0.6 * Math.pow(flow, 1 / dna.pipeExponent) + 0.4 * Math.sqrt(moment);
      const demand = Math.max(tip, budget * share);
      let target = radius[c] + strength * (Math.min(radius[c], demand) - radius[c]);
      if (memory && target > rings[c]) {
        const limit = Math.max(tip, rings[c]) + increment(c, carried);
        target -= memory * Math.max(0, target - limit);
      }
      // Pruning lowers future demand. It cannot remove existing rings.
      rings[c] = Math.max(rings[c], target);
    }
  }
  // Fine wood retains its own pipe calculation. Carry its minimum section
  // back into the supporting axis, including after a pruning event.
  for (let k = count - 1; k >= 0; k--) {
    const i = live[k], p = tree.parent[i];
    if (p >= 0 && planned[p] && (order[p] || stemMemory) && rings[i] > rings[p]) rings[p] = rings[i];
  }
}
