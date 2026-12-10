// Parting, flat foot crush, camera-to-ball keepSeen sight corridor, trail recovery,
// and air stir helpers (`Flora.setThings`, `Flora.setTrail`, `Flora.setStir`) with exact CPU twins.

import { type FloraArchetype } from "./species.ts";

export const MAX_FLORA_THINGS = 4;
export const MAX_FLORA_TRAIL = 24;
export const FLORA_TRAIL_GAP_M = 1.8;
export const FLORA_TRAIL_UP_DRY_S = 1.2;
export const FLORA_TRAIL_UP_WET_S = 3.5;
export const FLORA_STIR_REACH_M = 1.2;

/** Something lying or standing in the undergrowth (a ball, stone, or foot). */
export interface FloraThing {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Optional pressed nest clear radius around `(x, z)` (`0`: none). */
  clear?: number;
  /** Keep visible from the camera (`true` = show upper half; `number` in `0..1` = visible height share). */
  keepSeen?: boolean | number;
  /** Flat footprint (`radius` wide on the ground): crushes height without using `y`, `clear`, or `keepSeen`. */
  flat?: boolean;
}

/** A sample along a recent track through the flora (`at` in seconds matching `flora.update(..., timeS)`). */
export interface FloraTrailPoint {
  x: number;
  z: number;
  radius: number;
  at: number;
}

/** Transient directional wake / swing through the flora. */
export interface FloraStir {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

export interface FloraThingSampleInput {
  plantX: number;
  plantY: number;
  plantZ: number;
  plantRadius: number;
  plantHeight: number;
  archetype: FloraArchetype;
  things: readonly FloraThing[];
  trail?: readonly FloraTrailPoint[];
  stir?: FloraStir | null;
  timeS?: number;
  wetness?: number;
  camX?: number;
  camY?: number;
  camZ?: number;
}

export interface FloraThingResponse {
  /** World-space bend offset in X (radians, +X pushes shoots eastward). */
  bendX: number;
  /** World-space bend offset in Z (radians, +Z pushes shoots southward). */
  bendZ: number;
  /** Height compression from flat footprints, keepSeen sightlines, and trails (`0.2..1`). */
  yScale: number;
  /** Nest clear depression multiplier (`0.25..1`). */
  clearScale: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Whether a flora archetype yields and bends around moving objects (`deadwood`, `bracket`, `epiphyte` stay rigid). */
export function isFloraFlexibleForThings(archetype: FloraArchetype): boolean {
  return archetype === "cushion" || archetype === "rosette" || archetype === "forb" || archetype === "fungi";
}

/**
 * Deterministic CPU twin of the GPU `things`, `trail`, and `stir` vertex response.
 * Mirrors the exact parting, `flat` crush, `keepSeen` camera-to-ball corridor, trail recovery,
 * and `stir` wake rules evaluated in shader.
 */
export function evalFloraThingResponseCpu(input: FloraThingSampleInput): FloraThingResponse {
  if (!isFloraFlexibleForThings(input.archetype)) {
    return { bendX: 0, bendZ: 0, yScale: 1, clearScale: 1 };
  }

  let bendX = 0;
  let bendZ = 0;
  let yScale = 1;
  let clearScale = 1;
  const maxBend = input.archetype === "fungi" ? 0.55 : 1.15;
  const bendGain = input.archetype === "fungi" ? 0.45 : 0.95;

  const thingLimit = Math.min(input.things.length, MAX_FLORA_THINGS);
  for (let i = 0; i < thingLimit; i++) {
    const t = input.things[i];
    const dx = input.plantX - t.x;
    const dz = input.plantZ - t.z;
    const d = Math.hypot(dx, dz);

    if (t.flat) {
      const footReach = Math.max(0.05, t.radius + input.plantRadius * 0.65);
      if (d < footReach) {
        const crush = 1 - smoothstep(t.radius * 0.45, footReach, d);
        yScale = Math.min(yScale, 1 - crush * 0.68);
        if (d > 1e-4) {
          bendX += (dx / d) * crush * 0.48 * bendGain;
          bendZ += (dz / d) * crush * 0.48 * bendGain;
        }
      }
      continue;
    }

    const vertReach = input.plantHeight + t.radius * 1.15;
    if (t.y >= input.plantY - t.radius && t.y <= input.plantY + vertReach) {
      const reach = Math.max(0.05, t.radius + input.plantRadius * 0.85);
      if (d < reach) {
        const push = (1 - smoothstep(t.radius * 0.25, reach, d)) * bendGain;
        if (d > 1e-4) {
          bendX += (dx / d) * push;
          bendZ += (dz / d) * push;
        } else {
          bendX += push;
        }
        // Gentle cap under the ball so leaves do not pierce up through its lower hemisphere.
        if (d < t.radius * 0.95) {
          yScale = Math.min(yScale, 0.55 + 0.45 * (d / Math.max(1e-4, t.radius * 0.95)));
        }
      }
    }

    const clearR = t.clear ?? 0;
    if (clearR > 0 && d < clearR) {
      const clearF = smoothstep(clearR * 0.35, clearR, d);
      clearScale = Math.min(clearScale, 0.25 + clearF * 0.75);
    }

    const keepShare = t.keepSeen === true ? 0.5 : typeof t.keepSeen === "number" ? clamp(t.keepSeen, 0, 1) : -1;
    if (keepShare >= 0 && input.camX !== undefined && input.camY !== undefined && input.camZ !== undefined) {
      const abX = t.x - input.camX;
      const abY = t.y - input.camY;
      const abZ = t.z - input.camZ;
      const ab2XZ = abX * abX + abZ * abZ;
      if (ab2XZ > 1e-5) {
        const apX = input.plantX - input.camX;
        const apZ = input.plantZ - input.camZ;
        const proj = (apX * abX + apZ * abZ) / ab2XZ;
        if (proj > 0.05 && proj < 1.02) {
          const cx = input.camX + abX * proj;
          const cz = input.camZ + abZ * proj;
          const perp = Math.hypot(input.plantX - cx, input.plantZ - cz);
          const corridor = Math.max(0.2, t.radius * 2.1 + input.plantRadius * 0.35);
          if (perp < corridor) {
            const rayY = input.camY + abY * proj - t.radius * (1 - keepShare * 2);
            const clearTop = rayY - input.plantY;
            if (input.plantHeight > Math.max(0.03, clearTop) && input.plantHeight > 1e-4) {
              const trim = clamp(Math.max(0.18, clearTop) / input.plantHeight, 0.18, 1);
              const edgeFade = 1 - smoothstep(corridor * 0.45, corridor, perp);
              yScale = Math.min(yScale, 1 - (1 - trim) * edgeFade);
            }
          }
        }
      }
    }
  }

  const trail = input.trail;
  if (trail && trail.length >= 2) {
    const now = input.timeS ?? 0;
    const wet = clamp(input.wetness ?? 0, 0, 1);
    const upLife = FLORA_TRAIL_UP_DRY_S + (FLORA_TRAIL_UP_WET_S - FLORA_TRAIL_UP_DRY_S) * wet;
    const limit = Math.min(trail.length, MAX_FLORA_TRAIL);
    for (let i = 1; i < limit; i++) {
      const a = trail[i - 1];
      const b = trail[i];
      const sx = b.x - a.x;
      const sz = b.z - a.z;
      const segLen2 = sx * sx + sz * sz;
      if (segLen2 > FLORA_TRAIL_GAP_M * FLORA_TRAIL_GAP_M || segLen2 < 1e-8) continue;
      const tSeg = clamp(((input.plantX - a.x) * sx + (input.plantZ - a.z) * sz) / segLen2, 0, 1);
      const px = a.x + sx * tSeg;
      const pz = a.z + sz * tSeg;
      const ptR = a.radius + (b.radius - a.radius) * tSeg;
      const ptAt = a.at + (b.at - a.at) * tSeg;
      const age = now - ptAt;
      if (age < 0 || age >= upLife) continue;
      const reach = Math.max(0.05, ptR + input.plantRadius * 0.55);
      const dx = input.plantX - px;
      const dz = input.plantZ - pz;
      const d = Math.hypot(dx, dz);
      if (d < reach) {
        const rec = Math.pow(1 - age / upLife, 2);
        const w = (1 - smoothstep(ptR * 0.35, reach, d)) * rec;
        yScale = Math.min(yScale, 1 - w * 0.58);
        if (d > 1e-4) {
          bendX += (dx / d) * w * 0.55 * bendGain;
          bendZ += (dz / d) * w * 0.55 * bendGain;
        }
      }
    }
  }

  const stir = input.stir;
  if (stir && Math.hypot(stir.dx, stir.dz) > 1e-4) {
    const dx = input.plantX - stir.x;
    const dz = input.plantZ - stir.z;
    const d = Math.hypot(dx, dz);
    if (d < FLORA_STIR_REACH_M) {
      const w = (1 - smoothstep(0.1, FLORA_STIR_REACH_M, d)) * bendGain;
      bendX += stir.dx * w;
      bendZ += stir.dz * w;
      if (d > 1e-4) {
        bendX += (dx / d) * w * 0.25;
        bendZ += (dz / d) * w * 0.25;
      }
    }
  }

  const bendMag = Math.hypot(bendX, bendZ);
  if (bendMag > maxBend) {
    const s = maxBend / bendMag;
    bendX *= s;
    bendZ *= s;
  }

  return { bendX, bendZ, yScale: clamp(yScale, 0.18, 1), clearScale: clamp(clearScale, 0.2, 1) };
}
