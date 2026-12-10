// How undergrowth flora is drawn, apart from what it is (`FloraStyle`, `FloraLook`):
// plain data and arithmetic, zero `three` imports.

/** How the flora is drawn, chosen when `createFlora` runs. */
export type FloraLook = "stylized" | "painterly" | "sculpted" | "real";

export const FLORA_LOOKS: readonly FloraLook[] = ["stylized", "painterly", "sculpted", "real"];

/** Runtime-mutable shading controls for flora (read each frame in `update()`). */
export interface FloraStyle {
  /** Direct-light cel quantization blend, 0 (smooth) to 1 (hard bands). */
  steps: number;
  /** Number of cel bands across sunlit surfaces, 1..8. */
  bands: number;
  /** Diffuse wrap past the light terminator, 0..1. */
  wrap: number;
  /** Subsurface backlight multiplier, 0..2 (`1` = physical default). */
  through: number;
  /** Whole-plant dome/mass lighting blend over leaf normals, 0..1. */
  lobe: number;
  /** Soft rounded puff normal blend for sculpted clusters, 0..1. */
  bulge: number;
  /** Botanical scan normal relief & surface detail contrast, 0..1 (`1` = full scan relief). */
  detail: number;
  /** Warm yellow-green sunlit tint shift, 0..1. */
  warm: number;
  /** Cool blue-teal shade shift, 0..1. */
  cool: number;
  /** Albedo colour saturation multiplier, 0..2. */
  chroma: number;
  /** Backlit grazing rim highlight, 0..1. */
  rim: number;
  /** Sunlit brightness multiplier, 0.5..2.5. */
  bright: number;
}

/** Stylized cel-banded botanical look. */
export const DEFAULT_FLORA_STYLE: FloraStyle = {
  steps: 0.72,
  bands: 3,
  wrap: 0.32,
  through: 0.85,
  lobe: 0.35,
  bulge: 0.25,
  detail: 0.35,
  warm: 0.15,
  cool: 0.2,
  chroma: 1.08,
  rim: 0.15,
  bright: 1.1,
};

/** Realistic physically shaded scan look (default for `createFlora`). */
export const REAL_FLORA_STYLE: FloraStyle = {
  steps: 0,
  bands: 3,
  wrap: 0,
  through: 1,
  lobe: 0,
  bulge: 0,
  detail: 1,
  warm: 0,
  cool: 0,
  chroma: 1,
  rim: 0,
  bright: 1,
};

/** Painterly massed-lobe foliage look with warm light and cool shade. */
export const PAINTERLY_FLORA_STYLE: FloraStyle = {
  steps: 0,
  bands: 4,
  wrap: 0.45,
  through: 1.15,
  lobe: 0.75,
  bulge: 0.15,
  detail: 0.5,
  warm: 0.55,
  cool: 0.55,
  chroma: 1.3,
  rim: 0.55,
  bright: 1.4,
};

/** Sculpted smooth soft-lobed clay look. */
export const SCULPTED_FLORA_STYLE: FloraStyle = {
  steps: 0,
  bands: 4,
  wrap: 0.35,
  through: 0.55,
  lobe: 0.85,
  bulge: 0.45,
  detail: 0.12,
  warm: 0.4,
  cool: 0.45,
  chroma: 1.22,
  rim: 0.25,
  bright: 1.3,
};

export const FLORA_LOOK_STYLES: Readonly<Record<FloraLook, FloraStyle>> = {
  stylized: DEFAULT_FLORA_STYLE,
  painterly: PAINTERLY_FLORA_STYLE,
  sculpted: SCULPTED_FLORA_STYLE,
  real: REAL_FLORA_STYLE,
};

export const FLORA_STYLE_RANGES: Readonly<Record<keyof FloraStyle, { min: number; max: number; step: number }>> = {
  steps: { min: 0, max: 1, step: 0.01 },
  bands: { min: 1, max: 8, step: 1 },
  wrap: { min: 0, max: 1, step: 0.01 },
  through: { min: 0, max: 2, step: 0.01 },
  lobe: { min: 0, max: 1, step: 0.01 },
  bulge: { min: 0, max: 1, step: 0.01 },
  detail: { min: 0, max: 1, step: 0.01 },
  warm: { min: 0, max: 1, step: 0.01 },
  cool: { min: 0, max: 1, step: 0.01 },
  chroma: { min: 0, max: 2, step: 0.01 },
  rim: { min: 0, max: 1, step: 0.01 },
  bright: { min: 0.5, max: 2.5, step: 0.01 },
};

/** Return validation errors for any out-of-range or non-finite style field; empty when valid. */
export function checkFloraStyle(style: FloraStyle): string[] {
  const out: string[] = [];
  for (const [key, r] of Object.entries(FLORA_STYLE_RANGES) as [keyof FloraStyle, { min: number; max: number }][]) {
    const v = style[key];
    if (typeof v !== "number" || !Number.isFinite(v)) out.push(`${key} is not a number`);
    else if (v < r.min || v > r.max) out.push(`${key} ${v} is outside ${r.min}..${r.max}`);
  }
  return out;
}
