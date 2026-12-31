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
  /** Reusable multi-child scratch owned by this `SupportLoads` instance (reentrant across groves/workers). */
  cIds = new Int32Array(16);
  cLoads = new Float64Array(16);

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
  const { dna, order, radius, pipeArea, mass, px, pz, cmX, cmZ, parent, firstChild, nextSibling, alive } = tree;
  const history = dna.growthMemory ?? 0;
  // Before leader release, only the seasonal model sizes the scaffold.
  const juvenile = dna.matureHeight <= (dna.leaderReleaseHeight ?? 0);
  const strength = (dna.supportTaper ?? 0) * (juvenile ? history : 1);
  const tip = dna.tipRadiusMm / 1000;
  const maturity = Math.min(1, year / dna.matureYears);
  const memory = strength * history;
  const matureH = dna.matureHeight;
  const h01 = 0.1 * matureH;
  const invPipeExp = 1 / dna.pipeExponent;
  const woodDenH = WOOD_DENSITY * matureH;
  const thigmo = dna.thigmoThickening;
  const matureYears = dna.matureYears;
  const hasLoads = loads !== undefined;
  const lMass = loads?.mass, lMx = loads?.mx, lMz = loads?.mz;
  loads?.collect(tree, live, count);

  // Reuse per-instance scratch from `loads` when present (zero per-year allocs; 100% reentrant).
  let cIds = loads ? loads.cIds : new Int32Array(16);
  let cLoads = loads ? loads.cLoads : new Float64Array(16);
  let cCap = cIds.length;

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
    const ordP = order[p];
    if (!ordP && !stemMemory) {
      rings[p] = radius[p];
    } else if (!ordP) {
      const rp = radius[p];
      const curRing = rings[p];
      // `grown = rp - stemMemory * max(0, rp - limit) <= rp`; if `rp <= curRing`, rings[p] cannot increase.
      if (rp > curRing) {
        const baseLimit = (tip > curRing ? tip : curRing) + 0.5 * tip;
        if (rp <= baseLimit) {
          rings[p] = rp;
        } else {
          const par = parent[p];
          const piv = par < 0 ? p : par;
          let carried: number;
          if (hasLoads) {
            const m = lMass![p];
            const rx = lMx![p] + m * (px[p] - px[piv]);
            const rz = lMz![p] + m * (pz[p] - pz[piv]);
            const actual = h01 * m + (rx === 0 && rz === 0 ? 0 : Math.hypot(rx, rz));
            if (history === 1) {
              carried = actual;
            } else {
              const ax = cmX[p] - px[piv], az = cmZ[p] - pz[piv];
              const nominal = mass[p] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
              carried = nominal + history * (actual - nominal);
            }
          } else {
            const ax = cmX[p] - px[piv], az = cmZ[p] - pz[piv];
            carried = mass[p] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
          }
          const pipe = Math.pow(pipeArea[p], invPipeExp);
          const bending = Math.cbrt(carried / woodDenH);
          const inc = 0.5 * tip + (pipe + thigmo * bending) / matureYears;
          const limit = (tip > curRing ? tip : curRing) + inc;
          const grown = rp - stemMemory * (rp > limit ? rp - limit : 0);
          if (grown > curRing) rings[p] = grown;
        }
      }
    }

    const c0 = firstChild[p];
    if (c0 < 0) continue;

    // Fast path: single child (majority of nodes) — skip entirely if not a live planned order>0 child,
    // or if `strength >= 0 && radius[c0] <= rings[c0]` (since target <= radius[c0], rings[c0] cannot grow).
    const c1 = nextSibling[c0];
    if (c1 < 0) {
      if (!planned[c0] || !order[c0] || alive[c0] !== 1) continue;
      const rc = radius[c0];
      const curRingC0 = rings[c0];
      if (strength >= 0 && rc <= curRingC0) continue;
      const budget = ordP ? rings[p] : radius[p] * maturity * (1 - stemMemory) + rings[p] * stemMemory;
      const ppArea = pipeArea[p];
      const flow = ppArea > 0 ? pipeArea[c0] / ppArea : 0;
      const pxp = px[p], pzp = pz[p];
      const carriedPos = hasLoads && history > 0
        ? (history === 1
          ? (lMass![c0] > 0 || lMx![c0] !== 0 || lMz![c0] !== 0)
          : (mass[c0] > 0 || lMass![c0] > 0 || lMx![c0] !== 0 || lMz![c0] !== 0))
        : mass[c0] > 0;
      const moment = carriedPos ? 1 : flow;
      const flowPow = flow === 1 ? 1 : Math.pow(flow, invPipeExp);
      const share = 0.6 * flowPow + 0.4 * (moment === 1 ? 1 : Math.sqrt(moment));
      const demand = budget * share > tip ? budget * share : tip;
      let target = rc + strength * ((rc < demand ? rc : demand) - rc);
      if (memory && target > curRingC0 && target > (tip > curRingC0 ? tip : curRingC0) + 0.5 * tip) {
        let carried: number;
        if (hasLoads) {
          const m = lMass![c0];
          const rx = lMx![c0] + m * (px[c0] - pxp);
          const rz = lMz![c0] + m * (pz[c0] - pzp);
          const actual = h01 * m + (rx === 0 && rz === 0 ? 0 : Math.hypot(rx, rz));
          if (history === 1) {
            carried = actual;
          } else {
            const ax = cmX[c0] - pxp, az = cmZ[c0] - pzp;
            const nominal = mass[c0] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
            carried = nominal + history * (actual - nominal);
          }
        } else {
          const ax = cmX[c0] - pxp, az = cmZ[c0] - pzp;
          carried = mass[c0] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
        }
        const pipe = Math.pow(pipeArea[c0], invPipeExp);
        const bending = Math.cbrt(carried / woodDenH);
        const inc = 0.5 * tip + (order[c0] < 2 ? 1 : 2) * (pipe + thigmo * bending) / matureYears;
        const limit = (tip > curRingC0 ? tip : curRingC0) + inc;
        if (target > limit) target -= memory * (target - limit);
      }
      if (target > curRingC0) rings[c0] = target;
      continue;
    }

    // Multi-child node: first check if any child can actually increase its ring before computing moments.
    let anyPlanned = false;
    for (let c = c0; c >= 0; c = nextSibling[c]) {
      if (planned[c] && order[c] && alive[c] === 1 && (strength < 0 || radius[c] > rings[c])) { anyPlanned = true; break; }
    }
    if (!anyPlanned) continue;
    if (strength === 0 && memory === 0) {
      for (let c = c0; c >= 0; c = nextSibling[c]) {
        if (planned[c] && order[c] && alive[c] === 1 && radius[c] > rings[c]) rings[c] = radius[c];
      }
      continue;
    }

    const pxp = px[p], pzp = pz[p];
    let total = 0, nPlan = 0;
    for (let c = c0; c >= 0; c = nextSibling[c]) {
      if (alive[c] !== 1) continue;
      let lc: number;
      if (hasLoads) {
        const m = lMass![c];
        const rx = lMx![c] + m * (px[c] - pxp);
        const rz = lMz![c] + m * (pz[c] - pzp);
        const actual = h01 * m + (rx === 0 && rz === 0 ? 0 : Math.hypot(rx, rz));
        if (history === 1) {
          lc = actual;
        } else {
          const ax = cmX[c] - pxp, az = cmZ[c] - pzp;
          const nominal = mass[c] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
          lc = nominal + history * (actual - nominal);
        }
      } else {
        const ax = cmX[c] - pxp, az = cmZ[c] - pzp;
        lc = mass[c] * (h01 + (ax === 0 && az === 0 ? 0 : Math.hypot(ax, az)));
      }
      total += lc;
      if (planned[c] && order[c]) {
        if (nPlan >= cCap) {
          cCap <<= 1;
          const ni = new Int32Array(cCap); ni.set(cIds); cIds = ni;
          const nl = new Float64Array(cCap); nl.set(cLoads); cLoads = nl;
          if (loads) { loads.cIds = cIds; loads.cLoads = cLoads; }
        }
        cIds[nPlan] = c;
        cLoads[nPlan] = lc;
        nPlan++;
      }
    }
    // Primary leaders inherit the living stem at their own junction.
    const budget = ordP ? rings[p] : radius[p] * maturity * (1 - stemMemory) + rings[p] * stemMemory;
    const ppArea = pipeArea[p];
    for (let ci = 0; ci < nPlan; ci++) {
      const c = cIds[ci];
      const curRingC = rings[c];
      const rc = radius[c];
      if (strength >= 0 && rc <= curRingC) continue;
      const flow = ppArea > 0 ? pipeArea[c] / ppArea : 0;
      const carried = cLoads[ci];
      const moment = total > 0 ? carried / total : flow;
      // Blend the pipe law with the area share needed to bear the load.
      const share = 0.6 * Math.pow(flow, invPipeExp) + 0.4 * Math.sqrt(moment);
      const demand = budget * share > tip ? budget * share : tip;
      let target = rc + strength * ((rc < demand ? rc : demand) - rc);
      if (memory && target > curRingC && target > (tip > curRingC ? tip : curRingC) + 0.5 * tip) {
        const pipe = Math.pow(pipeArea[c], invPipeExp);
        const bending = Math.cbrt(carried / woodDenH);
        const inc = 0.5 * tip + (order[c] < 2 ? 1 : 2) * (pipe + thigmo * bending) / matureYears;
        const limit = (tip > curRingC ? tip : curRingC) + inc;
        if (target > limit) target -= memory * (target - limit);
      }
      // Pruning lowers future demand. It cannot remove existing rings.
      if (target > curRingC) rings[c] = target;
    }
  }
  // Fine wood retains its own pipe calculation. Carry its minimum section
  // back into the supporting axis, including after a pruning event.
  for (let k = count - 1; k >= 0; k--) {
    const i = live[k], p = parent[i];
    if (p >= 0 && planned[p] && (order[p] || stemMemory) && rings[i] > rings[p]) rings[p] = rings[i];
  }
}
