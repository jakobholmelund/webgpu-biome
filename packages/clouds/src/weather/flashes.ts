// Pure lightning scheduling, single-envelope shaping, rate limiting, and CPU rain sampling.
// Zero three.js imports so games, servers, and unit tests all get the same deterministic answers.

import { type StormPlace, faceOf } from "../forms/solids.ts";

/** One lightning flash inside a thundercloud or down to the ground. */
export interface FlashEvent {
  /** Seconds of the sky's time when the flash begins. */
  readonly time: number;
  /** World position in metres: x, altitude above sea level, z. */
  readonly at: readonly [number, number, number];
  /** Relative brightness, 0.5 to 1.0. */
  readonly strength: number;
  /** True for a cloud-to-ground bolt; false for an in-cloud flash. */
  readonly ground: boolean;
  /** Index in the frame's `storms` list. */
  readonly storm: number;
  /** Deterministic shape seed for a cloud-to-ground bolt. */
  readonly seed: number;
}

/** Width of one scheduling slot, seconds. With starts restricted to [0, 0.55] s inside each slot, any two flashes are >= 1.05 s apart. */
export const FLASH_SLOT_S = 1.6;
/** Duration of one flash's smooth glow envelope, seconds. */
export const FLASH_DURATION_S = 0.38;
/**
 * The three rain shafts under a storm (x along wind, z across wind, radius, weight),
 * shared by the GPU curtains (sky/rain.ts), TSL `sky.rain`, and CPU `rainAt`.
 */
export const STORM_SHAFTS = [
  [300, -300, 2500, 1.0],
  [-1700, 2300, 1300, 0.65],
  [2600, -2300, 1500, 0.55],
] as const;

const SLOT_WINDOW_S = 0.55;
const SPEED_OF_SOUND = 343;

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function hash01(seed: number, slot: number, salt: number): number {
  let h = (Math.imul(seed | 0, 374761393) ^ Math.imul(slot | 0, 668265263) ^ Math.imul(salt | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Seconds after a flash that thunder reaches `ear` (metres: x, y, z). */
export function thunderAfter(flash: Pick<FlashEvent, "at">, ear: readonly [number, number, number]): number {
  return Math.hypot(flash.at[0] - ear[0], flash.at[1] - ear[1], flash.at[2] - ear[2]) / SPEED_OF_SOUND;
}

/**
 * Single unimodal brightness envelope for a flash at `age` seconds after its start.
 * Rises smoothly over 22 ms and decays monotonically over 380 ms with no secondary flicker dips.
 */
export function flashEnvelope(age: number): number {
  if (age < 0 || age >= FLASH_DURATION_S) return 0;
  const rise = smoothstep(0, 0.022, age);
  const decay = Math.exp(-Math.max(age - 0.022, 0) * 8.5);
  const end = 1 - (age / FLASH_DURATION_S) ** 4;
  return rise * decay * end;
}

/**
 * Deterministic lightning flashes whose start time lies in `[start, end)`.
 * Additive across adjacent intervals: `flashesBetween(a, c)` equals `[...flashesBetween(a, b), ...flashesBetween(b, c)]`.
 */
export function flashesBetween(
  start: number,
  end: number,
  storms: readonly StormPlace[],
  options: { seed?: number; base?: number; flashes?: number } = {},
): FlashEvent[] {
  const level = clamp01(options.flashes ?? 1);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || storms.length === 0 || level <= 0) return [];
  const seed = Math.round(options.seed ?? 255);
  const base = options.base ?? 1000;
  const weights = storms.map((s) => smoothstep(0.55, 0.9, s.grown ?? 1) * Math.min(Math.max(s.size ?? 1, 0), 1.5));
  const totalAct = weights.reduce((sum, w) => sum + w, 0);
  if (totalAct <= 0) return [];
  const prob = Math.min(0.14 * Math.min(totalAct, 2.5) * level, 0.45);
  const firstSlot = Math.floor(start / FLASH_SLOT_S);
  const lastSlot = Math.floor(end / FLASH_SLOT_S);
  const events: FlashEvent[] = [];

  for (let k = firstSlot; k <= lastSlot; k++) {
    const t = k * FLASH_SLOT_S + hash01(seed, k, 0) * SLOT_WINDOW_S;
    if (t < start || t >= end) continue;
    if (hash01(seed, k, 1) >= prob) continue;
    let pick = hash01(seed, k, 2) * totalAct;
    let idx = weights.length - 1;
    for (let i = 0; i < weights.length; i++) {
      if (pick < weights[i]) { idx = i; break; }
      pick -= weights[i];
    }
    const s = storms[idx];
    const grown = s.grown ?? 1;
    const size = s.size ?? 1;
    const g = smoothstep(0, 0.65, grown);
    const young = Math.max(smoothstep(0, 0.25, grown), 0.02);
    const tall = (0.4 + 0.6 * g) * young;
    const wide = size * (0.52 + 0.48 * g) * young;
    const ground = hash01(seed, k, 3) < 0.25;
    const ox = (hash01(seed, k, 4) - 0.5) * 3200 * wide;
    const oz = (hash01(seed, k, 5) - 0.5) * 3200 * wide;
    const strength = 0.5 + 0.5 * hash01(seed, k, 6);
    const boltSeed = 1 + Math.floor(hash01(seed, k, 7) * 999);
    events.push({
      time: t,
      at: [s.x + ox, base + (ground ? 2200 : 4200) * tall, s.z + oz],
      strength,
      ground,
      storm: idx,
      seed: boltSeed,
    });
  }
  return events;
}

/** The strongest flash currently glowing at `time`, or null if none is active. */
export function activeFlashAt(
  time: number,
  storms: readonly StormPlace[],
  options: { seed?: number; base?: number; flashes?: number } = {},
): (FlashEvent & { age: number; envelope: number; slot: number }) | null {
  const candidates = flashesBetween(time - FLASH_DURATION_S, time + 1e-6, storms, options);
  let best: (FlashEvent & { age: number; envelope: number; slot: number }) | null = null;
  let bestLight = 0;
  for (const e of candidates) {
    const age = time - e.time;
    const envelope = flashEnvelope(age);
    const light = envelope * e.strength;
    if (light > bestLight) {
      bestLight = light;
      best = { ...e, age, envelope, slot: Math.floor(e.time / FLASH_SLOT_S) };
    }
  }
  return best;
}

/** Real-time visual flash limiter: guarantees at least `minGapSec` between flashes (default 1.0 s) and never more than 3 in any 1 s window. */
export class FlashLimiter {
  private readonly minGapSec: number;
  private readonly maxPerSecond: number;
  private readonly now: () => number;
  private activeId: string | number | null = null;
  private lastStart = -Infinity;
  private recent: number[] = [];

  constructor(options: { minGapSec?: number; maxPerSecond?: number; now?: () => number } = {}) {
    this.minGapSec = Math.max(options.minGapSec ?? 1.0, 0);
    this.maxPerSecond = Math.min(Math.max(Math.floor(options.maxPerSecond ?? 3), 0), 3);
    this.now = options.now ?? (() => performance.now() / 1000);
  }

  /** Whether a flash identified by `flashId` may be drawn at real clock time `realSec`. */
  allow(flashId: string | number, realSec = this.now()): boolean {
    if (this.maxPerSecond === 0) return false;
    if (flashId === this.activeId) return true;
    this.recent = this.recent.filter((t) => realSec - t < 1.0);
    if (this.activeId !== null && realSec - this.lastStart < this.minGapSec) return false;
    if (this.recent.length >= this.maxPerSecond) return false;
    this.activeId = flashId;
    this.lastStart = realSec;
    this.recent.push(realSec);
    return true;
  }

  reset() {
    this.activeId = null;
    this.lastStart = -Infinity;
    this.recent.length = 0;
  }
}

/** Pure closed-form rain intensity (0..1) at world `(x, y, z)` matching the GPU rain curtains and `sky.rain`. */
export function rainAt(
  x: number,
  z: number,
  state: { base: number; falls: number; storms: readonly StormPlace[]; wind: readonly [number, number] },
  y = 0,
): number {
  const vertical = smoothstep(state.base + 100, state.base - 200, y);
  if (vertical <= 0) return 0;
  const steady = clamp01(state.falls);
  const fallen = Math.min(Math.max(state.base - y, 0), 2000);
  const [ax, az] = state.wind;
  const slant = 0.38 * fallen + 0.00022 * fallen * fallen;
  let stormSum = 0;

  for (const s of state.storms) {
    const grown = s.grown ?? 1;
    const spread = smoothstep(0.4, 1.0, grown);
    if (spread <= 0) continue;
    const g = smoothstep(0, 0.65, grown);
    const young = Math.max(smoothstep(0, 0.25, grown), 0.02);
    const wideScale = (s.size ?? 1) * (0.52 + 0.48 * g) * young;
    const shape = s.shape ?? Math.round(s.x / 500) * 31 + Math.round(s.z / 500) * 57;
    const mirror = faceOf(shape)[1] < 0 ? -1 : 1;
    const spreadFactor = smoothstep(0, 0.6, spread);
    for (const [sx, sz, radius, weight] of STORM_SHAFTS) {
      const cx = s.x + (ax * sx - az * sz * mirror) * wideScale - ax * slant;
      const cz = s.z + (az * sx + ax * sz * mirror) * wideScale - az * slant;
      const wide = radius * wideScale * (1 + 0.0002 * fallen);
      const dx = x - cx;
      const dz = z - cz;
      stormSum += weight * spreadFactor * Math.exp(-(dx * dx + dz * dz) / (wide * wide));
    }
  }
  const combined = 1 - (1 - steady * 0.85) * Math.exp(-stormSum * 1.4);
  return clamp01(combined * vertical);
}
