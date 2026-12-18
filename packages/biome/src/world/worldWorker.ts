// Dedicated ES-module Web Worker for Endless World off-main-thread streaming:
// computes Layer 0 mineral surfaces (`64x64`), Layer 2 stands (`512 m`), and
// Layer 3 tree/rock/flora stands + ground coupling (`128 m`) with transferable ArrayBuffers.
// Strictly zero DOM or `three/webgpu` imports.

import { computeBiomeSurfaceRgba8 } from "./biomeSurfaceBake.ts";
import {
  type Layer1Sample,
  type Layer1TileData,
  LAYER1_CELL_M,
  LAYER1_INTERIOR_RES,
  LAYER1_NO_WATER_Y,
  solveLayer1TileCpu,
} from "./erosionGpu.ts";
import { type Layer3GroundCouplingTile, bakeLayer3GroundCoupling } from "./groundCouplingBake.ts";
import { type MacroWorldConfig, sampleMacroField } from "./macro.ts";
import { lerp } from "./noise.ts";
import { type BasinHydrology } from "./riverGraph.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";
import {
  type SolvedLayer3Tile,
  type StandDescriptor,
  type WorldEnvSampler,
  solveLayer2Stands,
  solveLayer3Tile,
} from "./standSolver.ts";

export interface WorkerLayer1Snapshot {
  tx: number;
  tz: number;
  height: Float32Array;
  soilDepth: Float32Array;
  talusDepth: Float32Array;
  waterY: Float32Array;
  flowAccum: Float32Array;
  riverDist: Float32Array;
  insolation: Float32Array;
  windExposure: Float32Array;
  twi: Float32Array;
}

export type WorkerInboundMsg =
  | { type: "init"; config: MacroWorldConfig }
  | { type: "cacheLayer1"; snapshot: WorkerLayer1Snapshot }
  | { type: "bakeBiomeSurface"; tx: number; tz: number }
  | { type: "solveLayer2"; tx: number; tz: number }
  | { type: "solveLayer3AndGc"; tx: number; tz: number };

export type WorkerOutboundMsg =
  | { type: "biomeSurfaceResult"; tx: number; tz: number; rgba8: Uint8Array }
  | {
      type: "layer2Result";
      tx: number;
      tz: number;
      x0: number;
      z0: number;
      sizeM: number;
      res: number;
      cellM: number;
      farCanopyData: Uint8Array;
      groundHeights: Float32Array;
      standIds: Int32Array;
      standEntries: Array<[number, StandDescriptor]>;
    }
  | {
      type: "layer3AndGcResult";
      l3: SolvedLayer3Tile;
      gc: Layer3GroundCouplingTile;
    };

let activeConfig: MacroWorldConfig = { seed: 202612, ecoregionScaleM: 5400, maxReliefM: 240 };
const l1Cache = new LruTileCache<WorkerLayer1Snapshot | Layer1TileData>(96);
const hydroCache = new LruTileCache<BasinHydrology>(220);

function sampleWorkerLayer1(x: number, z: number): Layer1Sample | null {
  const gx = x / LAYER1_CELL_M - 0.5;
  const gz = z / LAYER1_CELL_M - 0.5;
  const ix0 = Math.floor(gx);
  const iz0 = Math.floor(gz);
  const fx = gx - ix0;
  const fz = gz - iz0;

  const resolveTexel = (ix: number, iz: number): { tile: WorkerLayer1Snapshot | Layer1TileData; k: number } | null => {
    const tx = Math.floor(ix / LAYER1_INTERIOR_RES);
    const tz = Math.floor(iz / LAYER1_INTERIOR_RES);
    const k = tileKey(tx, tz);
    const tile = l1Cache.getOrCreate(k, () => solveLayer1TileCpu(tx, tz, activeConfig, hydroCache));
    const lx = ix - tx * LAYER1_INTERIOR_RES;
    const lz = iz - tz * LAYER1_INTERIOR_RES;
    return { tile, k: lz * LAYER1_INTERIOR_RES + lx };
  };

  const c00 = resolveTexel(ix0, iz0);
  const c10 = resolveTexel(ix0 + 1, iz0);
  const c01 = resolveTexel(ix0, iz0 + 1);
  const c11 = resolveTexel(ix0 + 1, iz0 + 1);
  if (!c00 || !c10 || !c01 || !c11) return null;

  const bilerp = (getter: (t: WorkerLayer1Snapshot | Layer1TileData) => Float32Array) =>
    lerp(
      lerp(getter(c00.tile)[c00.k], getter(c10.tile)[c10.k], fx),
      lerp(getter(c01.tile)[c01.k], getter(c11.tile)[c11.k], fx),
      fz,
    );

  const wVals = [
    c00.tile.waterY[c00.k],
    c10.tile.waterY[c10.k],
    c01.tile.waterY[c01.k],
    c11.tile.waterY[c11.k],
  ];
  const wWeights = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz];
  let waterY = LAYER1_NO_WATER_Y;
  let wSum = 0;
  let wMass = 0;
  for (let i = 0; i < 4; i++) {
    if (wVals[i] > LAYER1_NO_WATER_Y + 100) {
      wSum += wVals[i] * wWeights[i];
      wMass += wWeights[i];
    }
  }
  if (wMass > 0.25) waterY = wSum / wMass;

  const hL = resolveTexel(ix0 - 1, iz0) ?? c00;
  const hR = resolveTexel(ix0 + 1, iz0) ?? c10;
  const hD = resolveTexel(ix0, iz0 - 1) ?? c00;
  const hU = resolveTexel(ix0, iz0 + 1) ?? c01;
  const dhdx = (hR.tile.height[hR.k] - hL.tile.height[hL.k]) / (2 * LAYER1_CELL_M);
  const dhdz = (hU.tile.height[hU.k] - hD.tile.height[hD.k]) / (2 * LAYER1_CELL_M);
  const slopeMag = Math.hypot(dhdx, dhdz);
  const slopeRad = Math.atan(slopeMag);
  const slopeDeg = (slopeRad * 180) / Math.PI;
  const aspectRad = Math.atan2(-dhdx, -dhdz);
  const nLen = Math.hypot(-dhdx, 1, -dhdz) || 1;

  return {
    x,
    z,
    height: bilerp((t) => t.height),
    soilDepth: bilerp((t) => t.soilDepth),
    talusDepth: bilerp((t) => t.talusDepth),
    waterY,
    flowAccum: bilerp((t) => t.flowAccum),
    riverDist: bilerp((t) => t.riverDist),
    insolation: bilerp((t) => t.insolation),
    windExposure: bilerp((t) => t.windExposure),
    twi: bilerp((t) => t.twi),
    slopeRad,
    slopeDeg,
    aspectRad,
    normalX: -dhdx / nLen,
    normalY: 1 / nLen,
    normalZ: -dhdz / nLen,
  };
}

const workerSampler: WorldEnvSampler = {
  sampleLayer1: (x, z) => sampleWorkerLayer1(x, z),
  sampleMacro: (x, z) => sampleMacroField(x, z, activeConfig),
};

if (typeof self !== "undefined") {
  const scope = self as unknown as {
    onmessage: ((ev: MessageEvent<WorkerInboundMsg>) => void) | null;
    postMessage: (msg: WorkerOutboundMsg, transfer?: Transferable[]) => void;
  };

  scope.onmessage = (ev: MessageEvent<WorkerInboundMsg>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === "init") {
    activeConfig = msg.config;
    l1Cache.clear();
    hydroCache.clear();
    return;
  }

  if (msg.type === "cacheLayer1") {
    const s = msg.snapshot;
    l1Cache.set(tileKey(s.tx, s.tz), s);
    return;
  }

  if (msg.type === "bakeBiomeSurface") {
    const rgba8 = computeBiomeSurfaceRgba8(msg.tx, msg.tz, activeConfig);
    scope.postMessage(
      { type: "biomeSurfaceResult", tx: msg.tx, tz: msg.tz, rgba8 },
      [rgba8.buffer],
    );
    return;
  }

  if (msg.type === "solveLayer2") {
    const l2 = solveLayer2Stands(msg.tx, msg.tz, workerSampler, activeConfig);
    const standEntries = Array.from(l2.standMap.entries());
    scope.postMessage(
      {
        type: "layer2Result",
        tx: l2.tx,
        tz: l2.tz,
        x0: l2.x0,
        z0: l2.z0,
        sizeM: l2.sizeM,
        res: l2.res,
        cellM: l2.cellM,
        farCanopyData: l2.farCanopyData,
        groundHeights: l2.groundHeights,
        standIds: l2.standIds,
        standEntries,
      },
      [l2.farCanopyData.buffer, l2.groundHeights.buffer, l2.standIds.buffer],
    );
    return;
  }

  if (msg.type === "solveLayer3AndGc") {
    const l3 = solveLayer3Tile(msg.tx, msg.tz, workerSampler, activeConfig);
    const gc = bakeLayer3GroundCoupling(l3, workerSampler, activeConfig.seed ?? 1337);
    scope.postMessage(
      { type: "layer3AndGcResult", l3, gc },
      [
        l3.trees.buffer,
        l3.treeLeans.buffer,
        l3.treeTints.buffer,
        l3.rocks.buffer,
        l3.flora.buffer,
        gc.canopyRgba8.buffer,
        gc.grassRgba8.buffer,
        gc.grassDensity.buffer,
        gc.grassVigor.buffer,
        gc.grassSpeciesIds.buffer,
        gc.grassNeighbourIds.buffer,
      ],
    );
  }
  };
}
