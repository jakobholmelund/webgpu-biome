// How the rocks are drawn, apart from what they are (`RockStyle`, `RockLook`):
// plain data and arithmetic, zero `three` imports.

/** How the rocks are drawn, chosen when `createRocks` runs. */
export type RockLook = "stylized" | "painterly" | "sculpted" | "real";

export const ROCK_LOOKS: readonly RockLook[] = ["stylized", "painterly", "sculpted", "real"];

/** Runtime-mutable shading controls for rocks (read each frame in `update()`). */
export interface RockStyle {
  /** Direct-light cel quantization blend, 0 (smooth) to 1 (hard bands). */
  steps: number;
  /** Number of cel bands across sunlit faces, 1..8. */
  bands: number;
  /** Diffuse light wrap past the terminator, 0..1. */
  wrap: number;
  /** Normal relief, strata banding, and columnar joint contrast, 0..1.5. */
  relief: number;
  /** Scan micro-texture and mineral grain weight, 0 (flat clay) to 1 (full geological grain). */
  grain: number;
  /** Ridge wear highlight and crevice AO contrast, 0..1.5. */
  crease: number;
  /** Style multiplier on scene moss cover, 0..2. */
  moss: number;
  /** Style multiplier on scene lichen cover, 0..2. */
  lichen: number;
  /** Warm ochre shift on sunlit faces, 0..1. */
  warm: number;
  /** Cool slate-blue shift in shadow fill, 0..1. */
  cool: number;
  /** Albedo colour saturation multiplier, 0..2. */
  chroma: number;
  /** Grazing rim highlight intensity, 0..1. */
  rim: number;
  /** Sunlit brightness multiplier, 0.5..2.5. */
  bright: number;
}

/** Stylized cel-banded look. */
export const DEFAULT_ROCK_STYLE: RockStyle = {
  steps: 0.72,
  bands: 3,
  wrap: 0.3,
  relief: 0.35,
  grain: 0.25,
  crease: 0.95,
  moss: 0.75,
  lichen: 0.5,
  warm: 0.15,
  cool: 0.2,
  chroma: 1.05,
  rim: 0.15,
  bright: 1.1,
};

/** Realistic physically shaded scan look (default for `createRocks`). */
export const REAL_ROCK_STYLE: RockStyle = {
  steps: 0,
  bands: 3,
  wrap: 0,
  relief: 1,
  grain: 1,
  crease: 1,
  moss: 1,
  lichen: 1,
  warm: 0,
  cool: 0,
  chroma: 1,
  rim: 0,
  bright: 1,
};

/** Painterly warm/cool massed planes look. */
export const PAINTERLY_ROCK_STYLE: RockStyle = {
  steps: 0,
  bands: 4,
  wrap: 0.42,
  relief: 0.55,
  grain: 0.45,
  crease: 0.85,
  moss: 0.9,
  lichen: 0.7,
  warm: 0.55,
  cool: 0.55,
  chroma: 1.3,
  rim: 0.45,
  bright: 1.35,
};

/** Sculpted smooth-planed low-grain look. */
export const SCULPTED_ROCK_STYLE: RockStyle = {
  steps: 0,
  bands: 4,
  wrap: 0.35,
  relief: 0.2,
  grain: 0.08,
  crease: 0.65,
  moss: 0.65,
  lichen: 0.3,
  warm: 0.4,
  cool: 0.45,
  chroma: 1.2,
  rim: 0.25,
  bright: 1.25,
};

export const ROCK_LOOK_STYLES: Readonly<Record<RockLook, RockStyle>> = {
  stylized: DEFAULT_ROCK_STYLE,
  painterly: PAINTERLY_ROCK_STYLE,
  sculpted: SCULPTED_ROCK_STYLE,
  real: REAL_ROCK_STYLE,
};

export const ROCK_STYLE_RANGES: Readonly<Record<keyof RockStyle, { min: number; max: number; step: number }>> = {
  steps: { min: 0, max: 1, step: 0.01 },
  bands: { min: 1, max: 8, step: 1 },
  wrap: { min: 0, max: 1, step: 0.01 },
  relief: { min: 0, max: 1.5, step: 0.01 },
  grain: { min: 0, max: 1, step: 0.01 },
  crease: { min: 0, max: 1.5, step: 0.01 },
  moss: { min: 0, max: 2, step: 0.01 },
  lichen: { min: 0, max: 2, step: 0.01 },
  warm: { min: 0, max: 1, step: 0.01 },
  cool: { min: 0, max: 1, step: 0.01 },
  chroma: { min: 0, max: 2, step: 0.01 },
  rim: { min: 0, max: 1, step: 0.01 },
  bright: { min: 0.5, max: 2.5, step: 0.01 },
};

/** Return validation errors for any out-of-range or non-finite style field; empty when valid. */
export function checkRockStyle(style: RockStyle): string[] {
  const out: string[] = [];
  for (const [key, r] of Object.entries(ROCK_STYLE_RANGES) as [keyof RockStyle, { min: number; max: number }][]) {
    const v = style[key];
    if (typeof v !== "number" || !Number.isFinite(v)) out.push(`${key} is not a number`);
    else if (v < r.min || v > r.max) out.push(`${key} ${v} is outside ${r.min}..${r.max}`);
  }
  return out;
}
