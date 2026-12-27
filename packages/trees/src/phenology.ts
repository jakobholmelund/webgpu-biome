// Botanical 365-day phenology (budburst flush, autumn senescence, and winter leaf-drop)
// calibrated per species while preserving exact legacy values when `day === null`.

import { type TreeSpecies } from "./species.ts";

export interface TreeSpeciesPhenology {
  deciduous: boolean;
  /** Fraction of leaves currently held on the crown (`0` = bare winter wood, `1` = full summer canopy). */
  retention: number;
  /** Spring budburst warmth/freshness (`0..1`). */
  flush: number;
  /** Autumn senescence tint strength (`0..1`). */
  autumn: number;
  /** Seasonal linear RGB foliage colour. */
  color: [number, number, number];
}

const EVERGREEN_NAMES = new Set([
  "Spruce",
  "Sitka spruce",
  "White spruce",
  "Subalpine fir",
  "Douglas fir",
  "Western red cedar",
  "Western hemlock",
  "Monterey cypress",
  "Eucalyptus",
  "Coast live oak",
  "Holm oak",
  "Southern magnolia",
  "Pacific madrone",
  "Leyland cypress",
  "Shrub",
  "Scotch broom",
]);

const SPECIES_SHIFT: Record<string, number> = {
  "Silver birch": -6,
  "European larch": -6,
  Rowan: -7,
  "Weeping willow": -5,
  "White willow": -5,
  "Crack willow": 6,
  "Grey willow": 2,
  Hawthorn: -4,
  Aspen: -5,
  "Lombardy poplar": -3,
  "Black poplar": -2,
  Beech: 0,
  Hornbeam: 1,
  "Sugar maple": 0,
  "Norway maple": -1,
  "Sycamore maple": 0,
  "Bigleaf maple": 0,
  "Small-leaved lime": -2,
  Oak: 6,
  "Red oak": 4,
  "Sweet chestnut": 5,
  "American sweetgum": 3,
  Ash: 6,
  Plane: 8,
  "California sycamore": 7,
  "Black alder": 10,
  "Red alder": 9,
  Elder: -4,
  Blackthorn: -5,
  "Sea buckthorn": 4,
};

const AUTUMN_GROUPS: Record<string, string> = {
  Beech: "#b85d1e",
  Hornbeam: "#b85d1e",
  "Sugar maple": "#a8492a",
  "Red oak": "#a2472a",
  Hawthorn: "#9a492e",
  Rowan: "#a64b2c",
  "Sweet chestnut": "#b87422",
  "American sweetgum": "#9c2a33",
  Plane: "#b5802b",
  "California sycamore": "#b5802b",
  "Sycamore maple": "#cfa028",
  "Silver birch": "#d89e22",
  Aspen: "#d89e22",
  "Lombardy poplar": "#d89e22",
  "Black poplar": "#d8a022",
  "European larch": "#d89e22",
  "Norway maple": "#d89e22",
  "Bigleaf maple": "#d8a022",
  "Small-leaved lime": "#d89e22",
  Ash: "#d89e22",
  "Black alder": "#8e7d28",
  "Red alder": "#8e7d28",
  "White willow": "#8e7d28",
  "Weeping willow": "#8e7d28",
  "Crack willow": "#9c8828",
  "Grey willow": "#8f8436",
  Elder: "#8e7d28",
  "Sea buckthorn": "#8e7d28",
  Blackthorn: "#8e7d28",
};

const FALLBACK_AUTUMN_HEX = "#b86f22";

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = Number.parseInt(clean, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}

function hashShift(name: string): number {
  if (name in SPECIES_SHIFT) return SPECIES_SHIFT[name];
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return -6 + (((h >>> 0) % 17));
}

/** Whether a species sheds its foliage in winter (`European larch` + temperate broadleaves). */
export function isDeciduousTree(species: TreeSpecies): boolean {
  if (species.architecture === "palm" || species.leafKind === "pine") return false;
  if (EVERGREEN_NAMES.has(species.name)) return false;
  return true;
}

/**
 * Evaluate continuous 365-day seasonal leaf colour, budburst flush, autumn senescence,
 * and winter leaf retention for a single `TreeSpecies`. Passing `day = null` preserves
 * the species' exact legacy summer colour and `retention = 1`.
 */
export function evalTreeSpeciesPhenology(species: TreeSpecies, day: number | null): TreeSpeciesPhenology {
  const deciduous = isDeciduousTree(species);
  const base = hexToLinearRgb(species.leafColor);
  if (day === null || !Number.isFinite(day)) {
    return { deciduous, retention: 1, flush: 0, autumn: 0, color: base };
  }

  const d = (((day - 1) % 365.25) + 365.25) % 365.25 + 1;
  if (!deciduous) {
    const flush = clamp01(0.08 * smoothstep(105, 130, d) * (1 - smoothstep(150, 180, d)));
    const springTarget: [number, number, number] = [base[0] * 1.12, base[1] * 1.18, base[2] * 0.92];
    return {
      deciduous: false,
      retention: 1,
      flush,
      autumn: 0,
      color: [
        base[0] + (springTarget[0] - base[0]) * flush,
        base[1] + (springTarget[1] - base[1]) * flush,
        base[2] + (springTarget[2] - base[2]) * flush,
      ],
    };
  }

  const shift = hashShift(species.name);
  const leafOut = smoothstep(88 + shift, 128 + shift, d);
  const leafKeep = 1 - smoothstep(276 + shift, 324 + shift, d);
  const retention = clamp01(Math.min(leafOut, leafKeep));
  const flush = clamp01(smoothstep(84 + shift, 112 + shift, d) * (1 - smoothstep(135 + shift, 168 + shift, d)));
  const autumn = clamp01(smoothstep(242 + shift * 0.7, 280 + shift * 0.7, d) * (1 - smoothstep(322 + shift, 345 + shift, d)));

  const springRgb: [number, number, number] = [
    base[0] * 1.18 + 0.03,
    base[1] * 1.25 + 0.04,
    base[2] * 0.78,
  ];
  const fW = flush * 0.55;
  const springMix: [number, number, number] = [
    base[0] + (springRgb[0] - base[0]) * fW,
    base[1] + (springRgb[1] - base[1]) * fW,
    base[2] + (springRgb[2] - base[2]) * fW,
  ];

  const autRgb = hexToLinearRgb(AUTUMN_GROUPS[species.name] ?? FALLBACK_AUTUMN_HEX);
  const color: [number, number, number] = [
    springMix[0] + (autRgb[0] - springMix[0]) * autumn,
    springMix[1] + (autRgb[1] - springMix[1]) * autumn,
    springMix[2] + (autRgb[2] - springMix[2]) * autumn,
  ];

  return { deciduous, retention, flush, autumn, color };
}
