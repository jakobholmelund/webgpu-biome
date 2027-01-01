// Non-blocking GPU timestamp query ring (4 slots, read back every 4th frame) and per-variant baseline g0 tracking
// for adaptive `quality: "auto"` and `sky.timings`. Never blocks the render thread; gracefully no-ops when
// `timestamp-query` is unavailable on the adapter.

import { GPU_BUF } from "../gpu.ts";
import { slowness } from "../quality.ts";

const RING = 6;
const MAX_PASSES = 16;
const QUERY_COUNT = MAX_PASSES * 2;
const BYTES = QUERY_COUNT * 8;

interface Slot {
  set: GPUQuerySet;
  resolve: GPUBuffer;
  read: GPUBuffer;
  inFlight: boolean;
  passes: string[];
  variantKey: string;
  pixels: number;
  sub: boolean;
}

export interface ClockSample {
  readonly passes: Record<string, number>;
  readonly totalMs: number;
  readonly slow: number;
  readonly timeSec: number;
}

const GPU_MAP_READ = 0x0001;
const GPU_QUERY_RESOLVE = 0x0200;

export class PassClock {
  private readonly slots: Slot[] = [];
  private readonly g0ByVariant = new Map<string, number>();
  private activeSlot: Slot | null = null;
  private cursor = 0;
  private frameCounter = 0;
  private disposed = false;
  private latest: Record<string, number> | null = null;
  private pendingSamples: ClockSample[] = [];
  private subPasses: Record<string, number> = {};
  private subTotalMs = 0;
  private wantView = false;
  private viewVariant = "";

  readonly supported: boolean;

  constructor(device: GPUDevice) {
    const hasFeature = Boolean((device as { features?: { has?(name: string): boolean } }).features?.has?.("timestamp-query"));
    const canCreate = typeof (device as { createQuerySet?: unknown }).createQuerySet === "function";
    this.supported = hasFeature && canCreate;
    if (!this.supported) return;
    for (let i = 0; i < RING; i++) {
      const set = device.createQuerySet({ type: "timestamp", count: QUERY_COUNT });
      const resolve = device.createBuffer({ label: `clouds, clock resolve ${i}`, size: BYTES, usage: GPU_QUERY_RESOLVE | GPU_BUF.COPY_SRC });
      const read = device.createBuffer({ label: `clouds, clock read ${i}`, size: BYTES, usage: GPU_BUF.COPY_DST | GPU_MAP_READ });
      this.slots.push({ set, resolve, read, inFlight: false, passes: [], variantKey: "", pixels: 1, sub: false });
    }
  }

  /** Latest measured per-pass durations in ms, or null until first readback completes (or unsupported). */
  timings(): Record<string, number> | null {
    return this.latest ? { ...this.latest } : null;
  }

  /** Drains any completed asynchronous GPU timing samples since last call. */
  drain(): ClockSample[] {
    if (!this.pendingSamples.length) return [];
    const out = this.pendingSamples;
    this.pendingSamples = [];
    return out;
  }

  /** Begins measuring a frame (every 4th frame when a ring slot is free). `sub` records sky-side passes for `anywhere` before `beginView`. */
  beginFrame(variantKey: string, pixels: number, sub = false): boolean {
    this.activeSlot = null;
    if (!this.supported || this.disposed) return false;
    if ((this.frameCounter++ & 3) !== 0) return false;
    if (sub) {
      this.wantView = true;
      this.viewVariant = variantKey;
    }
    return this.openSlot(variantKey, pixels, sub);
  }

  /** Begins measuring the primary `anywhere` view encoder (`clouds`, `shafts`, `gathering`) paired with the most recent `sub` frame. */
  beginView(pixels: number): boolean {
    this.activeSlot = null;
    if (!this.supported || this.disposed || !this.wantView) return false;
    this.wantView = false;
    return this.openSlot(this.viewVariant || "anywhere", pixels, false);
  }

  private openSlot(variantKey: string, pixels: number, sub: boolean): boolean {
    for (let i = 0; i < RING; i++) {
      const idx = (this.cursor + i) % RING;
      const slot = this.slots[idx];
      if (!slot.inFlight) {
        this.cursor = (idx + 1) % RING;
        slot.passes.length = 0;
        slot.variantKey = variantKey;
        slot.pixels = Math.max(pixels, 1);
        slot.sub = sub;
        this.activeSlot = slot;
        return true;
      }
    }
    return false;
  }

  /** Returns timestampWrites descriptor for a pass during an active measured frame. */
  mark(passName: string): { querySet: GPUQuerySet; beginningOfPassWriteIndex: number; endOfPassWriteIndex: number } | undefined {
    const s = this.activeSlot;
    if (!s || s.passes.length >= MAX_PASSES) return undefined;
    const idx = s.passes.length;
    s.passes.push(passName);
    return { querySet: s.set, beginningOfPassWriteIndex: idx * 2, endOfPassWriteIndex: idx * 2 + 1 };
  }

  /** Resolves recorded timestamps into the slot's readback buffer (call before `queue.submit`). */
  endFrame(enc: GPUCommandEncoder): Slot | null {
    const s = this.activeSlot;
    this.activeSlot = null;
    if (!s || s.passes.length === 0) return null;
    enc.resolveQuerySet(s.set, 0, s.passes.length * 2, s.resolve, 0);
    enc.copyBufferToBuffer(s.resolve, 0, s.read, 0, s.passes.length * 16);
    s.inFlight = true;
    return s;
  }

  /** Starts non-blocking readback after `queue.submit` finishes queuing the frame. */
  scheduleRead(slot: Slot | null, wallTimeSec: number): void {
    if (!slot || this.disposed) return;
    slot.read.mapAsync(1 /* GPUMapMode.READ */).then(
      () => {
        if (this.disposed) {
          try { slot.read.unmap(); } catch {}
          slot.inFlight = false;
          return;
        }
        try {
          const data = new BigInt64Array(slot.read.getMappedRange(0, slot.passes.length * 16).slice(0));
          slot.read.unmap();
          const byPass: Record<string, number> = {};
          const spans: [bigint, bigint][] = [];
          // Sequential watermark matches ab.ts: on TBDR GPUs (Apple Silicon Metal), consecutive render passes
          // stamp vertex-start nearly together while fragment-end runs in dependency order, so raw `end - start`
          // would charge earlier passes into `shafts` and `gathering` (corrupting both `sky.timings` and `slowness`).
          let done = 0n;
          let hasDone = false;
          for (let i = 0; i < slot.passes.length; i++) {
            const start = data[i * 2];
            const end = data[i * 2 + 1];
            const name = slot.passes[i];
            if (end > start) {
              const effStart = hasDone && start < done ? done : start;
              const ms = end > effStart ? Math.min(200, Number(end - effStart) / 1e6) : 0;
              byPass[name] = (byPass[name] ?? 0) + ms;
              if (!hasDone || end > done) { done = end; hasDone = true; }
              spans.push([start, end]);
            } else {
              byPass[name] = byPass[name] ?? 0;
            }
          }
          // Exact interval union for totalMs: avoids double-counting parallel GPU passes and ignores idle gaps between passes.
          spans.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
          let totalMs = 0;
          let curStart = 0n, curEnd = 0n;
          for (const [s, e] of spans) {
            if (curEnd === 0n) { curStart = s; curEnd = e; }
            else if (s <= curEnd) { if (e > curEnd) curEnd = e; }
            else { totalMs += Math.min(200, Number(curEnd - curStart) / 1e6); curStart = s; curEnd = e; }
          }
          if (curEnd > curStart) totalMs += Math.min(200, Number(curEnd - curStart) / 1e6);
          if (slot.sub) {
            this.subPasses = byPass;
            this.subTotalMs = totalMs;
            if (!this.latest) this.latest = { ...byPass };
          } else {
            const merged: Record<string, number> = { ...this.subPasses };
            for (const [k, v] of Object.entries(byPass)) merged[k] = (merged[k] ?? 0) + v;
            const fullTotal = totalMs + this.subTotalMs;
            this.subPasses = {};
            this.subTotalMs = 0;
            this.latest = merged;
            const gatherMs = merged.gathering ?? 0;
            let slow = 1;
            if (gatherMs > 0) {
              const perPix = gatherMs / slot.pixels;
              const prevG0 = this.g0ByVariant.get(slot.variantKey);
              // Track minimum gathering ms/pixel per shader variant (with gentle upward drift so transient spikes never lock g0 too low)
              const g0 = prevG0 === undefined ? perPix : perPix < prevG0 ? perPix : prevG0 * 0.995 + perPix * 0.005;
              this.g0ByVariant.set(slot.variantKey, g0);
              slow = slowness(perPix, g0);
            }
            this.pendingSamples.push({ passes: merged, totalMs: fullTotal, slow, timeSec: wallTimeSec });
          }
        } finally {
          slot.inFlight = false;
        }
      },
      () => { slot.inFlight = false; },
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeSlot = null;
    for (const s of this.slots) {
      try { s.set.destroy(); } catch {}
      try { s.resolve.destroy(); } catch {}
      try { s.read.destroy(); } catch {}
    }
    this.slots.length = 0;
    this.pendingSamples.length = 0;
    this.latest = null;
  }
}
