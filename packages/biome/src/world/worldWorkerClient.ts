// Main-thread ES-module Web Worker client for non-blocking Endless World background streaming.
// Falls back cleanly (`isAvailable() === false`) in Node tests without DOM `Worker`.

import { type Layer1TileData } from "./erosionGpu.ts";
import { type Layer3GroundCouplingTile } from "./groundCouplingBake.ts";
import { type MacroWorldConfig } from "./macro.ts";
import { tileKey } from "./scheduler.ts";
import { type Layer2StandTile, type SolvedLayer3Tile } from "./standSolver.ts";
import type { WorkerInboundMsg, WorkerOutboundMsg } from "./worldWorker.ts";

export interface WorldWorkerClient {
  isAvailable(): boolean;
  pushLayer1Tile(tile: Layer1TileData, forceUpdate?: boolean): void;
  requestBiomeSurface(tx: number, tz: number): void;
  consumeBiomeSurfaces(maxItems?: number): Array<{ tx: number; tz: number; rgba8: Uint8Array }>;
  requestLayer2(tx: number, tz: number): void;
  consumeLayer2(maxItems?: number): Layer2StandTile[];
  requestLayer3AndGc(tx: number, tz: number): void;
  consumeLayer3AndGc(maxItems?: number): Array<{ l3: SolvedLayer3Tile; gc: Layer3GroundCouplingTile }>;
  invalidateForLayer1(l1Tx: number, l1Tz: number): void;
  dispose(): void;
}

export function createWorldWorkerClient(config: MacroWorldConfig): WorldWorkerClient {
  let worker: Worker | null = null;
  if (typeof Worker !== "undefined") {
    try {
      worker = new Worker(new URL("./worldWorker.ts", import.meta.url), { type: "module" });
    } catch {
      worker = null;
    }
  }

  let disposed = false;
  const pushedL1Keys = new Set<string>();
  const pendingSurfKeys = new Set<string>();
  const pendingL2Keys = new Set<string>();
  const pendingL3Keys = new Set<string>();

  const doneSurf: Array<{ tx: number; tz: number; rgba8: Uint8Array }> = [];
  const doneL2: Layer2StandTile[] = [];
  const doneL3: Array<{ l3: SolvedLayer3Tile; gc: Layer3GroundCouplingTile }> = [];

  if (worker) {
    const initMsg: WorkerInboundMsg = { type: "init", config };
    worker.postMessage(initMsg);
    worker.onmessage = (ev: MessageEvent<WorkerOutboundMsg>) => {
      if (disposed || !ev.data) return;
      const m = ev.data;
      if (m.type === "biomeSurfaceResult") {
        const k = tileKey(m.tx, m.tz);
        pendingSurfKeys.delete(k);
        if (doneSurf.length < 32) doneSurf.push({ tx: m.tx, tz: m.tz, rgba8: m.rgba8 });
      } else if (m.type === "layer2Result") {
        const k = tileKey(m.tx, m.tz);
        pendingL2Keys.delete(k);
        if (doneL2.length < 32) {
          doneL2.push({
            tx: m.tx,
            tz: m.tz,
            x0: m.x0,
            z0: m.z0,
            sizeM: m.sizeM,
            res: m.res,
            cellM: m.cellM,
            farCanopyData: m.farCanopyData,
            groundHeights: m.groundHeights,
            standIds: m.standIds,
            standMap: new Map(m.standEntries),
          });
        }
      } else if (m.type === "layer3AndGcResult") {
        const k = tileKey(m.l3.tx, m.l3.tz);
        pendingL3Keys.delete(k);
        if (doneL3.length < 32) doneL3.push({ l3: m.l3, gc: m.gc });
      }
    };
  }

  return {
    isAvailable: () => !disposed && worker !== null,
    pushLayer1Tile(tile, forceUpdate = false) {
      if (disposed || !worker) return;
      const k = tileKey(tile.tx, tile.tz);
      if (!forceUpdate && pushedL1Keys.has(k)) return;
      pushedL1Keys.add(k);
      if (pushedL1Keys.size > 160) pushedL1Keys.clear();

      const h = tile.height.slice();
      const s = tile.soilDepth.slice();
      const t = tile.talusDepth.slice();
      const w = tile.waterY.slice();
      const f = tile.flowAccum.slice();
      const r = tile.riverDist.slice();
      const i = tile.insolation.slice();
      const we = tile.windExposure.slice();
      const tw = tile.twi.slice();

      const msg: WorkerInboundMsg = {
        type: "cacheLayer1",
        snapshot: {
          tx: tile.tx,
          tz: tile.tz,
          height: h,
          soilDepth: s,
          talusDepth: t,
          waterY: w,
          flowAccum: f,
          riverDist: r,
          insolation: i,
          windExposure: we,
          twi: tw,
        },
      };
      worker.postMessage(msg, [h.buffer, s.buffer, t.buffer, w.buffer, f.buffer, r.buffer, i.buffer, we.buffer, tw.buffer]);
    },
    requestBiomeSurface(tx, tz) {
      if (disposed || !worker) return;
      const k = tileKey(tx, tz);
      if (pendingSurfKeys.has(k) || pendingSurfKeys.size > 12) return;
      pendingSurfKeys.add(k);
      const msg: WorkerInboundMsg = { type: "bakeBiomeSurface", tx, tz };
      worker.postMessage(msg);
    },
    consumeBiomeSurfaces(maxItems = 2) {
      if (doneSurf.length === 0) return [];
      return doneSurf.splice(0, maxItems);
    },
    requestLayer2(tx, tz) {
      if (disposed || !worker) return;
      const k = tileKey(tx, tz);
      if (pendingL2Keys.has(k) || pendingL2Keys.size > 8) return;
      pendingL2Keys.add(k);
      const msg: WorkerInboundMsg = { type: "solveLayer2", tx, tz };
      worker.postMessage(msg);
    },
    consumeLayer2(maxItems = 1) {
      if (doneL2.length === 0) return [];
      return doneL2.splice(0, maxItems);
    },
    requestLayer3AndGc(tx, tz) {
      if (disposed || !worker) return;
      const k = tileKey(tx, tz);
      if (pendingL3Keys.has(k) || pendingL3Keys.size >= 16) return;
      pendingL3Keys.add(k);
      const msg: WorkerInboundMsg = { type: "solveLayer3AndGc", tx, tz };
      worker.postMessage(msg);
    },
    consumeLayer3AndGc(maxItems = 2) {
      if (doneL3.length === 0) return [];
      return doneL3.splice(0, maxItems);
    },
    invalidateForLayer1(l1Tx, l1Tz) {
      const l3X0 = l1Tx * 8;
      const l3Z0 = l1Tz * 8;
      for (let i = doneL3.length - 1; i >= 0; i--) {
        const t = doneL3[i].l3;
        if (t.tx >= l3X0 && t.tx < l3X0 + 8 && t.tz >= l3Z0 && t.tz < l3Z0 + 8) {
          doneL3.splice(i, 1);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (worker) {
        worker.onmessage = null;
        worker.terminate();
        worker = null;
      }
      pushedL1Keys.clear();
      pendingSurfKeys.clear();
      pendingL2Keys.clear();
      pendingL3Keys.clear();
      doneSurf.length = 0;
      doneL2.length = 0;
      doneL3.length = 0;
    },
  };
}
