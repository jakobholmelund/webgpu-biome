// Pure CPU Layer 3 ground-coupling baker: 2 m canopy shelter/litter baking and
// continuous grass species + density + vigor maps (zero DOM/Three.js dependencies).

import { LAYER1_NO_WATER_Y, type Layer1Sample } from "./erosionGpu.ts";
import { clamp01, fbm2, lerp, smoothstep as cpuSmoothstep } from "./noise.ts";
import { CURATED_GRASS_INDEX, PROVINCES } from "./provinces.ts";
import { LAYER3_TILE_M, type SolvedLayer3Tile, type WorldEnvSampler } from "./standSolver.ts";

export const LAYER3_CANOPY_CELL_M = 2;
export const LAYER3_CANOPY_RES = LAYER3_TILE_M / LAYER3_CANOPY_CELL_M; // 64
export const LAYER3_GRASS_CELL_M = 1;
export const LAYER3_GRASS_RES = LAYER3_TILE_M / LAYER3_GRASS_CELL_M; // 128

export interface Layer3GroundCouplingTile {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  /** `64x64` RGBA8 (`2 m` cell): R=shelter, G=litter, B=coniferShare, A=mycorrhiza */
  canopyRgba8: Uint8Array;
  /** `128x128` RGBA8 (`1 m` cell): R=speciesIdx(0..15), G=neighbourIdx(0..15), B=density(0..255), A=vigor(0..255) */
  grassRgba8: Uint8Array;
  /** Continuous density array `[0, 1]` (`128x128`). */
  grassDensity: Float32Array;
  /** Continuous vigor/height array `[0, 1]` (`128x128`). */
  grassVigor: Float32Array;
  /** Primary species indices `0..15` (`128x128`). */
  grassSpeciesIds: Uint8Array;
  /** Secondary species indices `0..15` (`128x128`). */
  grassNeighbourIds: Uint8Array;
}

/**
 * Compute continuous canopy shelter/litter and continuous grass `(species, neighbour, density, vigor)`
 * over a Layer 3 `128 m` tile without binary `BARE_GROUND` step walls.
 */
export function bakeLayer3GroundCoupling(
  tile: SolvedLayer3Tile,
  sampler: WorldEnvSampler,
  seed = 1337,
): Layer3GroundCouplingTile {
  const cRes = LAYER3_CANOPY_RES;
  const canopyRgba8 = new Uint8Array(cRes * cRes * 4);
  const shelterGrid = new Float32Array(cRes * cRes);
  const litterGrid = new Float32Array(cRes * cRes);
  const coniferGrid = new Float32Array(cRes * cRes);

  // Bin halo trees onto a 16 m grid for O(N) 2 m canopy evaluation.
  const binM = 16;
  const binsPerSide = Math.ceil((LAYER3_TILE_M + 64) / binM) + 1;
  const binX0 = tile.x0 - 32;
  const binZ0 = tile.z0 - 32;
  const treeBins: number[][] = Array.from({ length: binsPerSide * binsPerSide }, () => []);
  for (let i = 0; i < tile.haloTreesForCanopy.length; i++) {
    const t = tile.haloTreesForCanopy[i];
    const bx = Math.max(0, Math.min(binsPerSide - 1, Math.floor((t.x - binX0) / binM)));
    const bz = Math.max(0, Math.min(binsPerSide - 1, Math.floor((t.z - binZ0) / binM)));
    treeBins[bz * binsPerSide + bx].push(i);
  }

  for (let cz = 0; cz < cRes; cz++) {
    const wz = tile.z0 + (cz + 0.5) * LAYER3_CANOPY_CELL_M;
    for (let cx = 0; cx < cRes; cx++) {
      const wx = tile.x0 + (cx + 0.5) * LAYER3_CANOPY_CELL_M;
      const k = cz * cRes + cx;

      const bx = Math.max(0, Math.min(binsPerSide - 1, Math.floor((wx - binX0) / binM)));
      const bz = Math.max(0, Math.min(binsPerSide - 1, Math.floor((wz - binZ0) / binM)));

      let crownWeight = 0;
      let coniferWeight = 0;
      let broadleafWeight = 0;
      for (let dz = -1; dz <= 1; dz++) {
        const nbz = bz + dz;
        if (nbz < 0 || nbz >= binsPerSide) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nbx = bx + dx;
          if (nbx < 0 || nbx >= binsPerSide) continue;
          const list = treeBins[nbz * binsPerSide + nbx];
          for (let m = 0; m < list.length; m++) {
            const t = tile.haloTreesForCanopy[list[m]];
            const d = Math.hypot(wx - t.x, wz - t.z);
            const r = Math.max(1.2, t.crownRadius * 1.15);
            if (d < r) {
              const q = 1 - d / r;
              const cover = q * q * (0.45 + 0.55 * clamp01(t.height / 24));
              crownWeight += cover;
              if (t.conifer) coniferWeight += cover;
              else broadleafWeight += cover;
            }
          }
        }
      }

      const shelter = clamp01(1 - Math.exp(-crownWeight * 1.35));
      const totalC = coniferWeight + broadleafWeight;
      const coniferShare = totalC > 1e-4 ? coniferWeight / totalC : 0;
      const litter = clamp01(shelter * (0.62 + 0.35 * coniferShare));
      const mycorrhiza = clamp01(shelter * 0.8 + 0.2 * fbm2(wx * 0.04, wz * 0.04, seed + 4099, 2));

      shelterGrid[k] = shelter;
      litterGrid[k] = litter;
      coniferGrid[k] = coniferShare;

      canopyRgba8[k * 4] = Math.round(shelter * 255);
      canopyRgba8[k * 4 + 1] = Math.round(litter * 255);
      canopyRgba8[k * 4 + 2] = Math.round(coniferShare * 255);
      canopyRgba8[k * 4 + 3] = Math.round(mycorrhiza * 255);
    }
  }

  // Bake continuous 1 m grass density, vigor, and primary/secondary species fields.
  const gRes = LAYER3_GRASS_RES;
  const gg = gRes * gRes;
  const grassRgba8 = new Uint8Array(gg * 4);
  const grassDensity = new Float32Array(gg);
  const grassVigor = new Float32Array(gg);
  const grassSpeciesIds = new Uint8Array(gg);
  const grassNeighbourIds = new Uint8Array(gg);

  const spec = PROVINCES[tile.provinceId];
  const primaryIdx = CURATED_GRASS_INDEX[spec.grass.primary];
  const secondaryIdx = CURATED_GRASS_INDEX[spec.grass.secondary];
  const wetIdx = CURATED_GRASS_INDEX[spec.grass.wet];

  const sampleCanopy = (grid: Float32Array, gx: number, gz: number): number => {
    const fx = clamp01(gx / LAYER3_TILE_M) * (cRes - 1);
    const fz = clamp01(gz / LAYER3_TILE_M) * (cRes - 1);
    const ix = Math.min(cRes - 2, Math.floor(fx));
    const iz = Math.min(cRes - 2, Math.floor(fz));
    const tx = fx - ix;
    const tz = fz - iz;
    const a = grid[iz * cRes + ix];
    const b = grid[iz * cRes + ix + 1];
    const c = grid[(iz + 1) * cRes + ix];
    const d = grid[(iz + 1) * cRes + ix + 1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  };

  for (let gz = 0; gz < gRes; gz++) {
    const lz = (gz + 0.5) * LAYER3_GRASS_CELL_M;
    const wz = tile.z0 + lz;
    for (let gx = 0; gx < gRes; gx++) {
      const lx = (gx + 0.5) * LAYER3_GRASS_CELL_M;
      const wx = tile.x0 + lx;
      const k = gz * gRes + gx;

      const l1: Layer1Sample | null = sampler.sampleLayer1(wx, wz);
      const macro = sampler.sampleMacro(wx, wz);
      const shelter = sampleCanopy(shelterGrid, lx, lz);
      const litter = sampleCanopy(litterGrid, lx, lz);
      const conShare = sampleCanopy(coniferGrid, lx, lz);

      if (!l1 || l1.height < -0.1) {
        grassDensity[k] = 0;
        grassVigor[k] = 0;
        grassSpeciesIds[k] = primaryIdx;
        grassNeighbourIds[k] = secondaryIdx;
        grassRgba8[k * 4] = primaryIdx;
        grassRgba8[k * 4 + 1] = secondaryIdx;
        grassRgba8[k * 4 + 2] = 0;
        grassRgba8[k * 4 + 3] = 0;
        continue;
      }

      const aboveWater =
        l1.waterY > LAYER1_NO_WATER_Y + 100 ? cpuSmoothstep(-0.15, 0.55, l1.height - l1.waterY) : 1;
      const cobbleBarSuppress =
        l1.waterY > LAYER1_NO_WATER_Y + 100 && l1.riverDist < 5.5 && l1.height - l1.waterY < 0.38
          ? cpuSmoothstep(2.0, 5.5, l1.riverDist) * 0.35
          : 1;
      const soilFactor = cpuSmoothstep(0.01, 0.18, l1.soilDepth);
      const talusFactor = 1 - cpuSmoothstep(0.28, 0.72, l1.talusDepth);
      const slopeFactor = 1 - cpuSmoothstep(26, 46, l1.slopeDeg);
      const snowFactor = 1 - cpuSmoothstep(0.4, -4.6, macro.tempC);
      const shadeFactor = 1 - 0.36 * shelter;
      const litterSuppression =
        1 - cpuSmoothstep(spec.grass.maxLitterForGrass * 0.42, spec.grass.maxLitterForGrass + 0.32, litter * (0.7 + 0.45 * conShare));
      const moistureBase = clamp01(macro.precipitation * 0.55 + l1.twi * 0.5 + cpuSmoothstep(22, 2, l1.riverDist) * 0.45);
      const aridityFactor = 0.36 + 0.64 * cpuSmoothstep(0.04, 0.34, moistureBase);
      const gladeBoost = shelter < 0.38 && moistureBase > 0.34 ? 1.18 : 1.0;

      const continuousDensity = clamp01(
        aboveWater * cobbleBarSuppress * soilFactor * talusFactor * slopeFactor * snowFactor * shadeFactor * litterSuppression * aridityFactor * gladeBoost,
      );
      const nPatch = 0.5 + 0.5 * fbm2(wx * 0.045, wz * 0.045, seed + 9901, 2);
      const vigor = clamp01((0.3 + 0.7 * continuousDensity) * (0.55 + 0.45 * l1.soilDepth) * (0.78 + 0.32 * nPatch) * (0.75 + 0.25 * (1 - shelter)) * (gladeBoost > 1 ? 1.14 : 1.0));

      const ripMix = cpuSmoothstep(14, 3, l1.riverDist) + l1.twi * 0.35;
      const primary = ripMix > 0.62 ? wetIdx : nPatch > 0.5 ? primaryIdx : secondaryIdx;
      const secondary = ripMix > 0.62 ? primaryIdx : nPatch > 0.5 ? secondaryIdx : primaryIdx;

      grassDensity[k] = continuousDensity;
      grassVigor[k] = vigor;
      grassSpeciesIds[k] = primary;
      grassNeighbourIds[k] = secondary;

      grassRgba8[k * 4] = primary;
      grassRgba8[k * 4 + 1] = secondary;
      grassRgba8[k * 4 + 2] = Math.round(continuousDensity * 255);
      grassRgba8[k * 4 + 3] = Math.round(vigor * 255);
    }
  }

  return {
    tx: tile.tx,
    tz: tile.tz,
    x0: tile.x0,
    z0: tile.z0,
    canopyRgba8,
    grassRgba8,
    grassDensity,
    grassVigor,
    grassSpeciesIds,
    grassNeighbourIds,
  };
}
