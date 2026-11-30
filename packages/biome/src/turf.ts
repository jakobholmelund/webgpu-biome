// The one turf classification used for a biome's initial solve, for sandbox edits, and for restoring a
// sandbox snapshot. Given the same inputs it gives the same grid, so restoring an untouched stand
// changes no turf cell (PROJECT_REVIEW.md finding 2; test/sandbox.test.ts).

import { ALL_FLORA_SPECIES, FLORA_STRIDE, type TurfSuppressionGrid, makeTurfSuppressionGrid, stampTurfSuppression } from "webgpu-flora";
import { type CanopyFields, sampleCanopyCpu } from "./canopy.ts";
import { BARE_GROUND, type EcotoneRules, nicheScore } from "./ecotone.ts";
import { type SubstrateGrid, sampleSubstrateCpu } from "./substrate.ts";

/** A `0/1` grid of where solid rock covers the ground, with the substrate's origin. */
export interface RockCoverGrid {
  grid: Uint8Array;
  nx: number;
  nz: number;
  cell: number;
}

/** The turf map's layout: cell centres at `x0 + (i + 0.5) * cell`. */
export interface TurfMapLayout {
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
}

/**
 * The shrub and sapling collar field (2 m cells): `1` at a collared stem, easing to `0` at 2.35 crown
 * radii (plus 0.9 m). Shade-tolerant turf, heather, and ferns nestle into it.
 */
export interface ShrubHaloField {
  stamp(x: number, z: number, crownRadius: number): void;
  sample(x: number, z: number): number;
}

export function createShrubHaloField(bounds: { x0: number; z0: number; width: number; depth: number }): ShrubHaloField {
  const cell = 2;
  const nx = Math.max(4, Math.ceil(bounds.width / cell));
  const nz = Math.max(4, Math.ceil(bounds.depth / cell));
  const grid = new Float32Array(nx * nz);
  return {
    stamp(cx, cz, crownR) {
      const outerR = crownR * 2.35 + 0.9;
      const i0 = Math.max(0, Math.floor((cx - outerR - bounds.x0) / cell));
      const i1 = Math.min(nx - 1, Math.ceil((cx + outerR - bounds.x0) / cell));
      const j0 = Math.max(0, Math.floor((cz - outerR - bounds.z0) / cell));
      const j1 = Math.min(nz - 1, Math.ceil((cz + outerR - bounds.z0) / cell));
      for (let gj = j0; gj <= j1; gj++) {
        const gz = bounds.z0 + (gj + 0.5) * cell;
        for (let gi = i0; gi <= i1; gi++) {
          const gx = bounds.x0 + (gi + 0.5) * cell;
          const d = Math.hypot(gx - cx, gz - cz);
          if (d < outerR) {
            const t = 1 - d / outerR;
            const halo = t * t * (3 - 2 * t);
            const k = gj * nx + gi;
            if (halo > grid[k]) grid[k] = halo;
          }
        }
      }
    },
    sample(x, z) {
      const i = Math.min(nx - 1, Math.max(0, Math.floor((x - bounds.x0) / cell)));
      const j = Math.min(nz - 1, Math.max(0, Math.floor((z - bounds.z0) / cell)));
      return grid[j * nx + i];
    },
  };
}

/**
 * Where ground flora keeps turf off the ground: each row flagged in `suppresses` stamps its disc
 * (`webgpu-flora` `stampTurfSuppression`, the rule its scatterer uses), over the substrate's area.
 */
export function buildTurfSuppression(
  bounds: { x0: number; z0: number; width: number; depth: number },
  flora: Float32Array,
  groundFloraCount: number,
  suppresses: Uint8Array,
): TurfSuppressionGrid {
  const grid = makeTurfSuppressionGrid(bounds.x0, bounds.z0, bounds.width, bounds.depth);
  for (let i = 0; i < groundFloraCount; i++) {
    if (suppresses[i] !== 1) continue;
    const o = i * FLORA_STRIDE;
    stampTurfSuppression(grid, flora[o], flora[o + 2], flora[o + 5]);
  }
  return grid;
}

export interface ClassifyTurfInputs {
  /** Terrain with the current soil (`soilPh`, `fertility`), after root heave: the ground as drawn. */
  substrate: SubstrateGrid;
  rules: EcotoneRules;
  canopy: CanopyFields;
  layout: TurfMapLayout;
  rockCover: RockCoverGrid | null;
  /** Ground flora rows (`FLORA_STRIDE` each); epiphyte rows after them are ignored. */
  flora: Float32Array;
  groundFloraCount: number;
  /** Where flora keeps turf off the ground (`webgpu-flora` `stampTurfSuppression`). */
  suppression: TurfSuppressionGrid | null;
  shrubHalo: ShrubHaloField;
}

const rangeGap = (range: readonly [number, number] | undefined, v: number): number => {
  if (!range) return 0;
  if (v < range[0]) return range[0] - v;
  if (v > range[1]) return v - range[1];
  return 0;
};

/** Classify every turf cell: a turf guild's row, or `BARE_GROUND`. */
export function classifyTurf(inp: ClassifyTurfInputs): Uint8Array {
  const { substrate, rules, canopy, layout, rockCover, flora, groundFloraCount, suppression, shrubHalo } = inp;
  const { nx: mnx, nz: mnz, cell: mapCell } = layout;
  const ids = new Uint8Array(mnx * mnz);
  const intentionalBare = new Uint8Array(mnx * mnz);
  const turfDistances = rules.turf.filter((tg) => tg.row !== rules.mownRow);

  // Stamp compact <= 0.36 m central rhizome collar suppression for large pinnate ferns so grass frames rather than pierces the crown.
  const fernHeartSp = new Set<number>();
  for (const id of ["swordFern", "royalFern", "ladyFern"]) {
    const idx = ALL_FLORA_SPECIES.findIndex((f) => f.id === id);
    if (idx >= 0) fernHeartSp.add(idx);
  }
  const fernHeartGrid = new Uint8Array(mnx * mnz);
  for (let i = 0; i < groundFloraCount; i++) {
    const fo = i * FLORA_STRIDE;
    if (!fernHeartSp.has(Math.round(flora[fo + 3]))) continue;
    const fx = flora[fo];
    const fz = flora[fo + 2];
    const ci = Math.floor((fx - layout.x0) / mapCell);
    const cj = Math.floor((fz - layout.z0) / mapCell);
    for (let dj = -1; dj <= 1; dj++) {
      const jj = cj + dj;
      if (jj < 0 || jj >= mnz) continue;
      const cz = layout.z0 + (jj + 0.5) * mapCell;
      for (let di = -1; di <= 1; di++) {
        const ii = ci + di;
        if (ii < 0 || ii >= mnx) continue;
        const cx = layout.x0 + (ii + 0.5) * mapCell;
        if ((cx - fx) * (cx - fx) + (cz - fz) * (cz - fz) <= 0.36 * 0.36) {
          fernHeartGrid[jj * mnx + ii] = 1;
        }
      }
    }
  }

  const rockCovered = (x: number, z: number): boolean => {
    if (!rockCover) return false;
    const ri = Math.min(rockCover.nx - 1, Math.max(0, Math.floor((x - substrate.x0) / rockCover.cell)));
    const rj = Math.min(rockCover.nz - 1, Math.max(0, Math.floor((z - substrate.z0) / rockCover.cell)));
    return rockCover.grid[rj * rockCover.nx + ri] === 1;
  };

  for (let j = 0; j < mnz; j++) {
    const z = layout.z0 + (j + 0.5) * mapCell;
    for (let i = 0; i < mnx; i++) {
      const x = layout.x0 + (i + 0.5) * mapCell;
      const idx = j * mnx + i;

      const pathState = rules.pathFn ? rules.pathFn(x, z) : null;
      if (pathState === "bare") {
        ids[idx] = BARE_GROUND;
        intentionalBare[idx] = 1;
        continue;
      }
      if (pathState === "mown" && rules.mownRow !== undefined) {
        ids[idx] = rules.mownRow;
        continue;
      }

      if (rockCovered(x, z)) {
        ids[idx] = BARE_GROUND;
        intentionalBare[idx] = 1;
        continue;
      }

      if (fernHeartGrid[idx] === 1) {
        ids[idx] = BARE_GROUND;
        intentionalBare[idx] = 1;
        continue;
      }

      if (suppression) {
        const si = Math.min(suppression.nx - 1, Math.max(0, Math.floor((x - suppression.x0) / suppression.cell)));
        const sj = Math.min(suppression.nz - 1, Math.max(0, Math.floor((z - suppression.z0) / suppression.cell)));
        if (suppression.cells[sj * suppression.nx + si] === 1) {
          ids[idx] = BARE_GROUND;
          intentionalBare[idx] = 1;
          continue;
        }
      }

      const sub = sampleSubstrateCpu(substrate, x, z);
      // Differentiate wave-exposed outer beaches (z < -28) from sheltered inland slack pools & coves
      // so inner ponds keep narrow broken shingle/sedge margins instead of wide uniform dirt collars.
      const isOuterBeach = z < -28 ? 1.0 : 0.34;
      const shoreWx = x + 4.2 * Math.sin(z * 0.14) + 1.8 * Math.cos(x * 0.37 - z * 0.29);
      const shoreWz = z + 4.2 * Math.cos(x * 0.13) + 1.8 * Math.sin(z * 0.41 + x * 0.23);
      const marshPocket =
        0.5 +
        0.3 * Math.sin(shoreWx * 0.19 + shoreWz * 0.17) +
        0.2 * Math.cos(shoreWx * 0.53 - shoreWz * 0.47);
      const swashAbove =
        marshPocket < 0.46 && sub.slopeDeg < 13
          ? -0.02
          : (0.04 + 0.62 * sub.exposure * Math.max(0, 1 - sub.slopeDeg / 22) + 0.18 * (marshPocket - 0.5)) * isOuterBeach;
      if (
        rules.waterLevel !== undefined &&
        (sub.height < rules.waterLevel - 0.04 ||
          (sub.height < rules.waterLevel + swashAbove && sub.moisture < 0.9))
      ) {
        ids[idx] = BARE_GROUND;
        intentionalBare[idx] = 1;
        continue;
      }
      const can = sampleCanopyCpu(canopy, x, z);

      // Couple litter bare-ground suppression to multi-tree canopy closure (`can.shelter > 0.50`) so lone
      // open-grown trees keep meadow turf to their root flares instead of stamping isolated 2-3 m dirt ovals.
      const closureGate = Math.min(1, Math.max(0, (can.shelter - 0.5) / 0.16));
      const cWarpX = x + 3.1 * Math.sin(x * 0.16 - z * 0.19) + 1.15 * Math.cos(z * 0.68);
      const cWarpZ = z + 3.1 * Math.cos(z * 0.15 + x * 0.21) + 1.15 * Math.sin(x * 0.72);
      const fingerNoise =
        0.5 * Math.sin(cWarpX * 0.44 + cWarpZ * 0.39) +
        0.32 * Math.cos(cWarpX * 1.17 - cWarpZ * 1.03) +
        0.18 * Math.sin((cWarpX - cWarpZ) * 2.35);
      const effShelter = can.shelter + fingerNoise * 0.22 * closureGate;
      const effLitter = can.litter * closureGate + (fingerNoise * 0.22 + 0.08 * Math.sin(x * 0.09 + z * 0.05)) * closureGate;

      if (
        sub.slopeDeg > rules.rockSlopeDeg ||
        effShelter > rules.maxCanopyShelterForGrass ||
        effLitter > rules.maxLitterForGrass
      ) {
        ids[idx] = BARE_GROUND;
        continue;
      }

      const light = 1 - can.shelter;
      // Subtle spatial noise breaks straight iso-contour boundaries between turf guilds.
      const warp = 0.06 * Math.sin(x / 13 + z / 17) + 0.04 * Math.cos(x / 6.3 - z / 7.1);
      const effMoist = Math.min(1, Math.max(0, sub.moisture + warp * 0.5));
      const effPh = Math.min(1, Math.max(0, sub.soilPh - warp * 0.3));
      const clumpBreakup = rules.allowDryBareGround
        ? 0.46 +
          0.16 * Math.sin(x * 0.42 + z * 0.37) * Math.cos(x * 0.29 - z * 0.48) +
          0.1 * Math.sin(x * 1.15 - z * 0.95)
        : 0.025;
      let bestScore = clumpBreakup;
      let bestRow = BARE_GROUND;

      const shHalo = shrubHalo.sample(x, z);
      for (const tg of rules.turf) {
        const collarTurfMul =
          shHalo > 0.15 && tg.row !== rules.mownRow && (!tg.niche.light || tg.niche.light[0] <= 0.52)
            ? 1 + shHalo * 0.28
            : 1;
        const sc =
          tg.weight *
          collarTurfMul *
          nicheScore(tg.niche, {
            light,
            moisture: effMoist,
            soilPh: effPh,
            fertility: sub.fertility,
            elevation: sub.height,
            slopeDeg: sub.slopeDeg,
            exposure: sub.exposure,
          });
        if (sc > bestScore) {
          bestScore = sc;
          bestRow = tg.row;
        }
      }

      // Prevent isolated bald dirt puddles in open grass, except where dry sand/karst/peat genuinely excludes turf.
      if (bestRow === BARE_GROUND) {
        if (rules.allowDryBareGround) {
          intentionalBare[idx] = 1;
        } else if (rules.turf.length > 0) {
          const pool = turfDistances.length > 0 ? turfDistances : rules.turf;
          let minErr = Infinity;
          for (const tg of pool) {
            const err =
              rangeGap(tg.niche.light, light) +
              rangeGap(tg.niche.moisture, effMoist) +
              rangeGap(tg.niche.soilPh, effPh) +
              rangeGap(tg.niche.fertility, sub.fertility) +
              rangeGap(tg.niche.elevation, sub.height) * 0.14 -
              tg.weight * 0.04;
            if (err < minErr) {
              minErr = err;
              bestRow = tg.row;
            }
          }
        }
      }

      ids[idx] = bestRow;
    }
  }

  // Morphological speckle cleanup: remove isolated 1-3 cell bare-ground blotches outside intentional bare margins.
  if (rules.turf.length > 0) {
    const cleaned = Uint8Array.from(ids);
    for (let j = 1; j < mnz - 1; j++) {
      for (let i = 1; i < mnx - 1; i++) {
        const idx = j * mnx + i;
        if (ids[idx] !== BARE_GROUND || intentionalBare[idx] === 1) continue;
        let bareNeighbors = 0;
        let bestNeighbor = BARE_GROUND;
        let bestCount = 0;
        const counts = new Map<number, number>();
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (di === 0 && dj === 0) continue;
            const nRow = ids[(j + dj) * mnx + (i + di)];
            if (nRow === BARE_GROUND) {
              bareNeighbors++;
            } else {
              const c = (counts.get(nRow) ?? 0) + 1;
              counts.set(nRow, c);
              if (c > bestCount) {
                bestCount = c;
                bestNeighbor = nRow;
              }
            }
          }
        }
        if (bareNeighbors <= 2 && bestNeighbor !== BARE_GROUND) {
          cleaned[idx] = bestNeighbor;
        }
      }
    }
    ids.set(cleaned);
  }
  return ids;
}
