// Quality tiers & device presets (`FLORA_QUALITY_TIERS`, `FLORA_PRESETS`, `applyFloraPreset`) for `webgpu-flora`.

import { type FloraScanResolution } from "./atlas.ts";
import { type FloraDetail, resolveFloraDetail } from "./detail.ts";

export const FLORA_QUALITY_TIERS = ["low", "medium", "high", "hero"] as const;
export type FloraQualityTier = (typeof FLORA_QUALITY_TIERS)[number];

export interface FloraPreset {
  quality?: FloraQualityTier;
  scans?: FloraScanResolution;
  detail: Partial<FloraDetail>;
}

/**
 * - `low`: 70% draw range, 55% plant density, earlier `12 m` LOD switch, lightweight geometry, `"half"` (`2048x1024`) scans.
 * - `medium`: 88% draw range, 82% density, `17 m` LOD switch, balanced geometry, `"half"` (`2048x1024`) scans.
 * - `high`: full draw range & density, `22 m` LOD switch, detailed geometry, `"full"` (`4096x2048`) scans.
 * - `hero`: 150% range, maximum density, `42 m` LOD switch, hero articulated geometry + 64-ray baked AO, `"full"` (`4096x2048`) scans.
 * - `desktop` / `phone`: backwards-compatible aliases for `high` / `low` detail presets.
 */
export const FLORA_PRESETS: {
  readonly low: Readonly<FloraPreset>;
  readonly medium: Readonly<FloraPreset>;
  readonly high: Readonly<FloraPreset>;
  readonly hero: Readonly<FloraPreset>;
  readonly desktop: Readonly<FloraPreset>;
  readonly phone: Readonly<FloraPreset>;
} = {
  low: {
    quality: "low",
    scans: "half",
    detail: { rangeScale: 0.7, densityScale: 0.55, frustumCull: true, minScreenPx: 3.5, lodDistance: 12 },
  },
  medium: {
    quality: "medium",
    scans: "half",
    detail: { rangeScale: 0.88, densityScale: 0.82, frustumCull: true, minScreenPx: 1.5, lodDistance: 17 },
  },
  high: {
    quality: "high",
    scans: "full",
    detail: { rangeScale: 1, densityScale: 1, frustumCull: true, minScreenPx: 0.75, lodDistance: 22 },
  },
  hero: {
    quality: "hero",
    scans: "full",
    detail: { rangeScale: 1.5, densityScale: 1, frustumCull: true, minScreenPx: 0.25, lodDistance: 42 },
  },
  desktop: {
    quality: "high",
    scans: "full",
    detail: { rangeScale: 1, densityScale: 1, frustumCull: true, minScreenPx: 2, lodDistance: 20 },
  },
  phone: {
    quality: "low",
    scans: "half",
    detail: { rangeScale: 0.7, densityScale: 0.55, frustumCull: true, minScreenPx: 3.5, lodDistance: 12 },
  },
};

/** Resolve which `.avif` atlas resolution to decode for a given `quality` tier and optional `scans` override. */
export function resolveFloraQualityScan(
  quality: FloraQualityTier,
  scans?: boolean | FloraScanResolution,
): false | FloraScanResolution {
  if (scans === false) return false;
  if (scans === "full" || scans === "half") return scans;
  if (scans === true) return "full";
  return FLORA_PRESETS[quality].scans ?? "full";
}

/** Apply `preset` to a flora instance's `detail`, clamping via `resolveFloraDetail`. */
export function applyFloraPreset(flora: { detail: FloraDetail }, preset: FloraPreset): void {
  Object.assign(flora.detail, resolveFloraDetail({ ...flora.detail, ...preset.detail }));
}
