// Developmental flora genotype (`FloraDna`), species projection, Mendelian/continuous
// breeding, and compact checksummed `FDNA1-` codec for growing & curating variant pools.
//
// Pure TypeScript + Math (no `three` dependency) so Node tests & tooling run directly.

import {
  FLORA_ARCHETYPES,
  type FloraArchetype,
  type FloraSpecies,
  SEASON_CODE,
  type SeasonMode,
} from "./species.ts";

export const FLORA_LOCUS_NAMES = ["phyllotaxis", "mechanics", "lamina", "reproductive", "ecophene"] as const;
export type FloraLocusName = (typeof FLORA_LOCUS_NAMES)[number];

export const FLORA_INFLORESCENCES = [
  "none",
  "fertileTip",
  "secundSpire",
  "noddingRaceme",
  "cupPedicel",
  "cottonPlume",
  "ericoidSpike",
] as const;
export type FloraInflorescence = (typeof FLORA_INFLORESCENCES)[number];

export interface FloraPhyllotaxisLocus {
  /** Divergence angle between successive organs along the meristem (deg, golden angle ~ 137.508). */
  divergenceDeg: number;
  /** Number of primary photosynthetic/fruiting organs in the crown or mat (`1..68`). */
  organCount: number;
  /** Balance between continuous golden-angle spiral (`0`) and tiered whorls (`1`). */
  whorlShare: number;
  /** Distinct rhizome crowns, woody root collars, or fruiting base stems (`1..5`). */
  clumpMounds: number;
  /** Fraction of inner organs coiled as young fiddleheads or unrolling buds (`0..1`), or nurse-log moss share. */
  crozierShare: number;
}

export interface FloraMechanicsLocus {
  /** Normalized flexural modulus (`EI` scale, `0.05..1`): higher resists gravity droop. */
  youngsModulus: number;
  /** Distributed lamina load (`0..1`) pulling cantilever organs downward. */
  specificLoad: number;
  /** Emergence pitch above ground plane before gravity bending (`5..88` deg). */
  launchElevationDeg: number;
  /** Base-to-tip structural rigidity & radius taper (`0.1..0.92`). */
  taper: number;
  /** Longitudinal helical blade roll (`0..0.45`). */
  twist: number;
  /** Bare lower petiole / erect stalk fraction before lamina or fork opens (`0..0.65`). */
  stipeShare: number;
  /** Frond / shoot subdivision order (`0` strap/sedge, `1` 1-pinnate, `2` 2-pinnate lacy, `3` forked bracken/shrub). */
  forkOrder: 0 | 1 | 2 | 3;
}

export interface FloraLaminaLocus {
  /** Half-width to reach aspect ratio (`0.03..0.85`). */
  bladeWidthRatio: number;
  /** Cordate basal ear lobes vs cuneate taper (`0..1`). */
  basalEar: number;
  /** Margin undulation / pileus scalloping (`0..1`). */
  marginRuffle: number;
  /** V-keeled transverse blade fold camber (`0..1`). */
  dihedralV: number;
  /** Fungal pileus/shelf expansion stage (`0.18` button -> `0.5` convex -> `0.88` plane/funnel). */
  capInflation: number;
}

export interface FloraReproductiveLocus {
  inflorescence: FloraInflorescence;
  /** Number of flower scapes, cotton culms, or cushion blossom pedicels (`0..11`). */
  scapeCount: number;
  /** Blossoms borne per scape (`0..18`). */
  flowersPerScape: number;
  /** Bottom-to-top opening fraction along spike/raceme (`0..1`). */
  acropetalOpen: number;
  /** Corolla tube-to-diameter aspect (`0.3..2.5`). */
  bellAspect: number;
}

export interface FloraEcopheneLocus {
  /** Phototropic drift sensitivity toward open light (`0..1`). */
  lightSeeking: number;
  /** Exposure shearing / dome compaction (`0..1`). */
  windShear: number;
  /** Developmental age factor (`0.25` juvenile -> `1.0` mature -> `1.35` veteran). */
  maturity: number;
  /** Dynamic wind-spring stiffness (`0..1`). */
  stiffness: number;
  foliageColor: string;
  baseColor: string;
  accentColor: string;
  accentShare: number;
}

export interface FloraDna {
  version: 1;
  id: string;
  name: string;
  latin?: string;
  archetype: FloraArchetype;
  season: SeasonMode;
  generation: number;
  seed: number;
  height: number;
  radius: number;
  maxRange: number;
  phyllotaxis: FloraPhyllotaxisLocus;
  mechanics: FloraMechanicsLocus;
  lamina: FloraLaminaLocus;
  reproductive: FloraReproductiveLocus;
  ecophene: FloraEcopheneLocus;
}

export interface BreedFloraOptions {
  /** Number of progeny in the bred cohort (default `8`). */
  count?: number;
  /** Mutation amplitude `[0, 1]` (default `0.22`). */
  mutationRate?: number;
  /** Deterministic RNG seed (default `1`). */
  seed?: number;
  /** Loci copied verbatim from the first parent (`parents[0]`). */
  locks?: readonly FloraLocusName[];
}

const SEASON_LIST = Object.keys(SEASON_CODE) as readonly SeasonMode[];

const H_MIN = 0.005;
const H_MAX = 30;
const H_LOG_SPAN = Math.log(H_MAX / H_MIN);

const R_MIN = 1;
const R_MAX = 2000;
const R_LOG_SPAN = Math.log(R_MAX / R_MIN);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

function hash01(index: number, seed: number): number {
  let h = (Math.imul(index ^ seed, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function normHex(hex: string, fallback = "#3e4e2a"): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  return m ? `#${m[1].toLowerCase()}` : fallback;
}

function hexToRgbBytes(hex: string): [number, number, number] {
  const c = normHex(hex).slice(1);
  const n = parseInt(c, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbBytesToHex(r: number, g: number, b: number): string {
  const h = (x: number) => clampInt(x, 0, 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function nudgeHex(hex: string, rate: number, index: number, seed: number): string {
  if (rate <= 0) return normHex(hex);
  const [r, g, b] = hexToRgbBytes(hex);
  const amp = 44 * rate;
  const nr = r + (hash01(index, seed) - 0.5) * amp;
  const ng = g + (hash01(index + 1, seed) - 0.5) * amp;
  const nb = b + (hash01(index + 2, seed) - 0.5) * amp;
  return rgbBytesToHex(nr, ng, nb);
}

function mixHex(aHex: string, bHex: string, t: number): string {
  const [ar, ag, ab] = hexToRgbBytes(aHex);
  const [br, bg, bb] = hexToRgbBytes(bHex);
  const k = clamp(t, 0, 1);
  return rgbBytesToHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

function mutateScalar(val: number, lo: number, hi: number, rate: number, index: number, seed: number): number {
  if (rate <= 0) return clamp(val, lo, hi);
  const n = (hash01(index, seed) - 0.5) * 2;
  const delta = n * (hi - lo) * 0.42 * clamp(rate, 0, 1);
  return clamp(val + delta, lo, hi);
}

/** Clamp every numeric and categorical gene in `FloraDna` into valid biomechanical ranges. */
export function clampFloraDna(dna: FloraDna): FloraDna {
  const archetype = FLORA_ARCHETYPES.includes(dna.archetype) ? dna.archetype : "rosette";
  const season = SEASON_LIST.includes(dna.season) ? dna.season : "evergreen";
  const inflorescence = FLORA_INFLORESCENCES.includes(dna.reproductive.inflorescence)
    ? dna.reproductive.inflorescence
    : "none";
  const fork = clampInt(dna.mechanics.forkOrder, 0, 3) as 0 | 1 | 2 | 3;

  return {
    version: 1,
    id: String(dna.id || "flora-cultivar").slice(0, 120),
    name: String(dna.name || "Bred flora").slice(0, 120),
    latin: dna.latin !== undefined ? String(dna.latin).slice(0, 120) : "",
    archetype,
    season,
    generation: clampInt(dna.generation, 0, 255),
    seed: clampInt(dna.seed, 1, 65535) || 1,
    height: clamp(Number.isFinite(dna.height) ? dna.height : 0.5, H_MIN, H_MAX),
    radius: clamp(Number.isFinite(dna.radius) ? dna.radius : 0.4, H_MIN, H_MAX),
    maxRange: clamp(Number.isFinite(dna.maxRange) ? dna.maxRange : 60, R_MIN, R_MAX),
    phyllotaxis: {
      divergenceDeg: clamp(dna.phyllotaxis.divergenceDeg, 60, 180),
      organCount: clampInt(dna.phyllotaxis.organCount, 1, 68),
      whorlShare: clamp(dna.phyllotaxis.whorlShare, 0, 1),
      clumpMounds: clampInt(dna.phyllotaxis.clumpMounds, 1, 5),
      crozierShare: clamp(dna.phyllotaxis.crozierShare, 0, 1),
    },
    mechanics: {
      youngsModulus: clamp(dna.mechanics.youngsModulus, 0.05, 1),
      specificLoad: clamp(dna.mechanics.specificLoad, 0, 1),
      launchElevationDeg: clamp(dna.mechanics.launchElevationDeg, 5, 88),
      taper: clamp(dna.mechanics.taper, 0.1, 0.92),
      twist: clamp(dna.mechanics.twist, 0, 0.45),
      stipeShare: clamp(dna.mechanics.stipeShare, 0, 0.65),
      forkOrder: fork,
    },
    lamina: {
      bladeWidthRatio: clamp(dna.lamina.bladeWidthRatio, 0.03, 0.85),
      basalEar: clamp(dna.lamina.basalEar, 0, 1),
      marginRuffle: clamp(dna.lamina.marginRuffle, 0, 1),
      dihedralV: clamp(dna.lamina.dihedralV, 0, 1),
      capInflation: clamp(dna.lamina.capInflation, 0, 1),
    },
    reproductive: {
      inflorescence,
      scapeCount: clampInt(dna.reproductive.scapeCount, 0, 11),
      flowersPerScape: clampInt(dna.reproductive.flowersPerScape, 0, 18),
      acropetalOpen: clamp(dna.reproductive.acropetalOpen, 0, 1),
      bellAspect: clamp(dna.reproductive.bellAspect, 0.3, 2.5),
    },
    ecophene: {
      lightSeeking: clamp(dna.ecophene.lightSeeking, 0, 1),
      windShear: clamp(dna.ecophene.windShear, 0, 1),
      maturity: clamp(dna.ecophene.maturity, 0.25, 1.35),
      stiffness: clamp(dna.ecophene.stiffness, 0, 1),
      foliageColor: normHex(dna.ecophene.foliageColor, "#4f7a38"),
      baseColor: normHex(dna.ecophene.baseColor, "#2f3d21"),
      accentColor: normHex(dna.ecophene.accentColor, "#c49642"),
      accentShare: clamp(dna.ecophene.accentShare, 0, 1),
    },
  };
}

/** Derive a species' canonical developmental genotype (`FloraDna`) calibrated across all 7 flora archetypes. */
export function speciesToFloraDna(species: FloraSpecies): FloraDna {
  const GOLDEN_DEG = 137.508;
  const a = clamp(species.arch, 0, 1);

  let phyllotaxis: FloraPhyllotaxisLocus = {
    divergenceDeg: GOLDEN_DEG,
    organCount: 14,
    whorlShare: 0.2,
    clumpMounds: 1,
    crozierShare: 0.2,
  };
  let mechanics: FloraMechanicsLocus = {
    youngsModulus: clamp(species.stiffness, 0.08, 1),
    specificLoad: clamp(0.25 + a * 0.55, 0, 1),
    launchElevationDeg: 58,
    taper: 0.55,
    twist: 0.1,
    stipeShare: 0.13,
    forkOrder: 1,
  };
  let lamina: FloraLaminaLocus = {
    bladeWidthRatio: 0.34,
    basalEar: 0.15,
    marginRuffle: 0.15,
    dihedralV: 0.3,
    capInflation: 0.5,
  };
  let reproductive: FloraReproductiveLocus = {
    inflorescence: "none",
    scapeCount: 0,
    flowersPerScape: 0,
    acropetalOpen: 0.85,
    bellAspect: 1.0,
  };
  let ecophene: FloraEcopheneLocus = {
    lightSeeking: 0.35,
    windShear: 0.2,
    maturity: 1.0,
    stiffness: species.stiffness,
    foliageColor: species.foliageColor,
    baseColor: species.baseColor,
    accentColor: species.accentColor,
    accentShare: species.accentShare,
  };

  switch (species.archetype) {
    case "rosette": {
      if (species.pinnate === 2) {
        // Undivided glossy strap (`hartstongueFern`)
        phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(species.parts + 4, 9, 18), whorlShare: 0.22, clumpMounds: 1, crozierShare: 0.24 };
        mechanics = { youngsModulus: 0.46, specificLoad: 0.56, launchElevationDeg: 66, taper: 0.52, twist: 0.16, stipeShare: 0.08, forkOrder: 0 };
        lamina = { bladeWidthRatio: 0.28, basalEar: 0.82, marginRuffle: 0.72, dihedralV: 0.24, capInflation: 0.5 };
      } else if (species.pinnate === 0) {
        // Sedge & cotton-grass tussock
        const cotton = species.accentShare > 0.8;
        phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(species.parts * 3, 24, 42), whorlShare: 0.25, clumpMounds: 2, crozierShare: 0.08 };
        mechanics = { youngsModulus: cotton ? 0.56 : 0.36, specificLoad: cotton ? 0.42 : 0.68, launchElevationDeg: cotton ? 76 : 68, taper: 0.64, twist: 0.08, stipeShare: 0.0, forkOrder: 0 };
        lamina = { bladeWidthRatio: 0.045, basalEar: 0.0, marginRuffle: 0.05, dihedralV: 0.55, capInflation: 0.5 };
        reproductive = { inflorescence: cotton ? "cottonPlume" : "none", scapeCount: cotton ? 7 : 0, flowersPerScape: cotton ? 1 : 0, acropetalOpen: 0.92, bellAspect: 1.0 };
      } else if (species.arch >= 0.62) {
        // Erect forked bracken umbrella
        phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(species.parts + 1, 7, 14), whorlShare: 0.15, clumpMounds: 4, crozierShare: 0.14 };
        mechanics = { youngsModulus: 0.54, specificLoad: 0.52, launchElevationDeg: 26, taper: 0.62, twist: 0.08, stipeShare: 0.46, forkOrder: 3 };
        lamina = { bladeWidthRatio: 0.48, basalEar: 0.22, marginRuffle: 0.14, dihedralV: 0.2, capInflation: 0.5 };
      } else {
        // Pinnate shuttlecock/vase ferns (`ladyFern`, `swordFern`, `royalFern`)
        const sword = species.arch < 0.5;
        const royal = species.arch >= 0.5 && species.accentShare >= 0.7;
        phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(species.parts + 3, 10, 18), whorlShare: 0.35, clumpMounds: 1, crozierShare: sword ? 0.18 : 0.26 };
        mechanics = {
          youngsModulus: sword ? 0.64 : royal ? 0.62 : 0.44,
          specificLoad: sword ? 0.38 : royal ? 0.42 : 0.54,
          launchElevationDeg: sword ? 50 : royal ? 72 : 68,
          taper: sword ? 0.48 : 0.58,
          twist: 0.11,
          stipeShare: 0.13,
          forkOrder: sword || royal ? 1 : 2,
        };
        lamina = { bladeWidthRatio: sword ? 0.36 : 0.39, basalEar: 0.08, marginRuffle: 0.18, dihedralV: 0.28, capInflation: 0.5 };
        reproductive = { inflorescence: royal ? "fertileTip" : "none", scapeCount: 0, flowersPerScape: 0, acropetalOpen: 0.9, bellAspect: 1.0 };
      }
      break;
    }
    case "forb": {
      const foxglove = species.arch >= 0.4 && species.accentShare > 0.92;
      const bluebell = species.arch >= 0.4 && !foxglove;
      phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: bluebell ? 14 : 11, whorlShare: 0.3, clumpMounds: 1, crozierShare: 0.1 };
      mechanics = {
        youngsModulus: foxglove ? 0.72 : bluebell ? 0.46 : 0.52,
        specificLoad: foxglove ? 0.22 : bluebell ? 0.56 : 0.4,
        launchElevationDeg: bluebell ? 74 : foxglove ? 82 : 64,
        taper: 0.56,
        twist: 0.05,
        stipeShare: 0.08,
        forkOrder: foxglove ? 1 : 0,
      };
      lamina = { bladeWidthRatio: bluebell ? 0.09 : 0.25, basalEar: bluebell ? 0 : 0.35, marginRuffle: foxglove ? 0.22 : 0.12, dihedralV: 0.28, capInflation: 0.5 };
      reproductive = {
        inflorescence: foxglove ? "secundSpire" : bluebell ? "noddingRaceme" : "cupPedicel",
        scapeCount: clampInt(species.parts, 1, 6),
        flowersPerScape: foxglove ? 13 : bluebell ? 7 : 2,
        acropetalOpen: foxglove ? 0.78 : 0.88,
        bellAspect: foxglove ? 2.1 : bluebell ? 1.85 : 0.65,
      };
      break;
    }
    case "cushion": {
      const broad = species.pinnate >= 1 || species.arch > 0.36;
      phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: broad ? 44 : 56, whorlShare: 0.3, clumpMounds: 3, crozierShare: 0.1 };
      mechanics = { youngsModulus: 0.74, specificLoad: broad ? 0.28 : 0.24, launchElevationDeg: broad ? 62 : 66, taper: 0.45, twist: 0.06, stipeShare: 0.05, forkOrder: 3 };
      lamina = { bladeWidthRatio: broad ? 0.34 : 0.22, basalEar: 0.05, marginRuffle: 0.15, dihedralV: 0.22, capInflation: 0.5 };
      reproductive = {
        inflorescence: broad && species.accentShare > 0.65 ? "cupPedicel" : species.season === "heather" ? "ericoidSpike" : "none",
        scapeCount: broad && species.accentShare > 0.65 ? 11 : 0,
        flowersPerScape: 1,
        acropetalOpen: 0.9,
        bellAspect: 0.6,
      };
      ecophene.windShear = clamp(0.65 - species.arch, 0.1, 0.9);
      break;
    }
    case "fungi": {
      const cluster = species.arch >= 0.3 && species.arch < 0.46;
      const chant = species.arch >= 0.26 && species.arch <= 0.35;
      phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(cluster ? Math.max(3, species.parts) : species.parts, 1, 6), whorlShare: 0.2, clumpMounds: clampInt(species.parts, 1, 4), crozierShare: 0.15 };
      mechanics = { youngsModulus: 0.88, specificLoad: 0.14, launchElevationDeg: 82, taper: 0.35, twist: 0.02, stipeShare: 0.58, forkOrder: 0 };
      lamina = { bladeWidthRatio: 0.65, basalEar: 0, marginRuffle: chant ? 0.75 : 0.25, dihedralV: 0.1, capInflation: chant ? 0.88 : species.arch >= 0.46 ? 0.42 : 0.62 };
      break;
    }
    case "deadwood": {
      phyllotaxis = { divergenceDeg: GOLDEN_DEG, organCount: clampInt(species.parts, 1, 4), whorlShare: 0.5, clumpMounds: 1, crozierShare: clamp(species.arch, 0.1, 0.95) };
      mechanics = { youngsModulus: 1.0, specificLoad: 0.0, launchElevationDeg: 8, taper: 0.22, twist: 0.05, stipeShare: 0.0, forkOrder: 0 };
      lamina = { bladeWidthRatio: 0.5, basalEar: 0, marginRuffle: 0.35, dihedralV: 0.0, capInflation: 0.5 };
      break;
    }
    case "bracket": {
      phyllotaxis = { divergenceDeg: 110, organCount: clampInt(species.parts + 1, 2, 6), whorlShare: 0.45, clumpMounds: 1, crozierShare: 0 };
      mechanics = { youngsModulus: 0.96, specificLoad: 0.06, launchElevationDeg: 14, taper: 0.3, twist: 0.0, stipeShare: 0.0, forkOrder: 0 };
      lamina = { bladeWidthRatio: 0.72, basalEar: 0, marginRuffle: 0.65, dihedralV: 0.05, capInflation: clamp(species.arch, 0.2, 0.9) };
      break;
    }
    case "epiphyte": {
      const ivy = species.arch < 0.5;
      phyllotaxis = { divergenceDeg: 125, organCount: ivy ? 36 : clampInt(species.parts * 2, 8, 22), whorlShare: 0.2, clumpMounds: ivy ? 4 : 2, crozierShare: 0.1 };
      mechanics = {
        youngsModulus: ivy ? 0.68 : 0.16,
        specificLoad: ivy ? 0.25 : 0.85,
        launchElevationDeg: ivy ? 84 : 18,
        taper: 0.55,
        twist: 0.12,
        stipeShare: ivy ? 0.15 : 0.45,
        forkOrder: ivy ? 1 : 0,
      };
      lamina = { bladeWidthRatio: ivy ? 0.35 : 0.08, basalEar: 0.2, marginRuffle: 0.2, dihedralV: 0.15, capInflation: 0.5 };
      break;
    }
  }

  return clampFloraDna({
    version: 1,
    id: species.id,
    name: species.name,
    latin: species.latin,
    archetype: species.archetype,
    season: species.season,
    generation: 0,
    seed: 1,
    height: species.height,
    radius: species.radius,
    maxRange: species.maxRange,
    phyllotaxis,
    mechanics,
    lamina,
    reproductive,
    ecophene,
  });
}

/**
 * Project a `FloraDna` into a validated `FloraSpecies` preset (`checkFloraSpecies` safe) for rendering
 * shader uniforms (`foliageColor`, `baseColor`, `accentColor`, `parts`, `arch`, `pinnate`, `stiffness`).
 */
export function floraDnaToSpecies(dna: FloraDna, idOverride?: string): FloraSpecies {
  const c = clampFloraDna(dna);
  let pinnate: number = 0;
  let arch: number = 0.45;
  let parts: number = 6;

  if (c.archetype === "rosette") {
    if (c.lamina.bladeWidthRatio < 0.14 || c.reproductive.inflorescence === "cottonPlume") {
      pinnate = 0;
      arch = clamp(c.mechanics.specificLoad * 0.9, 0.25, 0.85);
      parts = clampInt(c.phyllotaxis.organCount / 3, 6, 16);
    } else if (c.mechanics.forkOrder === 0 && c.lamina.basalEar >= 0.45) {
      pinnate = 2;
      arch = clamp(c.mechanics.specificLoad, 0.25, 0.8);
      parts = clampInt(c.phyllotaxis.organCount - 2, 6, 16);
    } else if (c.mechanics.forkOrder >= 3) {
      pinnate = 1;
      arch = 0.68;
      parts = clampInt(c.phyllotaxis.organCount, 5, 16);
    } else {
      pinnate = 1;
      arch = clamp(0.42 + (1 - c.mechanics.youngsModulus) * 0.28, 0.42, 0.6);
      parts = clampInt(c.phyllotaxis.organCount - 1, 6, 18);
    }
  } else if (c.archetype === "cushion") {
    const broad = c.lamina.bladeWidthRatio >= 0.28;
    pinnate = broad ? 1 : 0;
    arch = clamp(0.65 - c.ecophene.windShear, 0.15, 0.65);
    parts = clampInt(Math.round(c.phyllotaxis.organCount / 4), 6, 20);
  } else if (c.archetype === "forb") {
    pinnate = 0;
    if (c.reproductive.inflorescence === "secundSpire") {
      arch = 0.45;
    } else if (c.reproductive.inflorescence === "noddingRaceme") {
      arch = 0.5;
    } else {
      arch = clamp(0.28 + (1 - c.mechanics.youngsModulus) * 0.14, 0.15, 0.39);
    }
    parts = clampInt(c.reproductive.scapeCount || 2, 1, 8);
  } else if (c.archetype === "fungi") {
    pinnate = 0;
    arch = clamp(1 - c.lamina.capInflation * 0.85, 0.18, 0.65);
    parts = clampInt(c.phyllotaxis.organCount, 1, 6);
  } else if (c.archetype === "deadwood") {
    pinnate = 0;
    arch = clamp(c.phyllotaxis.crozierShare, 0.1, 0.95);
    parts = clampInt(c.phyllotaxis.organCount, 1, 6);
  } else if (c.archetype === "bracket") {
    pinnate = 0;
    arch = clamp(c.lamina.capInflation, 0.15, 0.9);
    parts = clampInt(c.phyllotaxis.organCount, 1, 8);
  } else {
    // epiphyte
    pinnate = 0;
    arch = c.mechanics.stipeShare < 0.35 ? 0.2 : 0.9;
    parts = clampInt(c.phyllotaxis.organCount, 4, 24);
  }

  return {
    id: idOverride ?? c.id,
    name: c.name,
    latin: c.latin ?? "",
    archetype: c.archetype,
    season: c.season,
    height: clamp(c.height * (0.72 + c.ecophene.maturity * 0.28), H_MIN, H_MAX),
    radius: clamp(c.radius * (0.75 + c.ecophene.maturity * 0.25), H_MIN, H_MAX),
    foliageColor: c.ecophene.foliageColor,
    baseColor: c.ecophene.baseColor,
    accentColor: c.ecophene.accentColor,
    accentShare: c.archetype === "forb" && c.reproductive.inflorescence === "secundSpire"
      ? Math.max(0.94, c.ecophene.accentShare)
      : c.reproductive.inflorescence === "noddingRaceme"
        ? Math.min(0.91, c.ecophene.accentShare)
        : c.ecophene.accentShare,
    parts,
    arch,
    pinnate,
    stiffness: c.ecophene.stiffness,
    maxRange: c.maxRange,
  };
}

/** Deterministic seeded mutation across unlocked flora loci. */
export function mutateFloraDna(
  dna: FloraDna,
  rate = 0.2,
  seed = 1,
  locks: readonly FloraLocusName[] = [],
): FloraDna {
  const locked = new Set(locks);
  const src = clampFloraDna(dna);
  const r = clamp(rate, 0, 1);

  const phyllotaxis: FloraPhyllotaxisLocus = locked.has("phyllotaxis")
    ? { ...src.phyllotaxis }
    : {
        divergenceDeg: mutateScalar(src.phyllotaxis.divergenceDeg, 80, 175, r * 0.35, 11, seed),
        organCount: clampInt(mutateScalar(src.phyllotaxis.organCount, 1, 68, r * 0.45, 12, seed), 1, 68),
        whorlShare: mutateScalar(src.phyllotaxis.whorlShare, 0, 1, r, 13, seed),
        clumpMounds: clampInt(mutateScalar(src.phyllotaxis.clumpMounds, 1, 5, r * 0.45, 14, seed), 1, 5),
        crozierShare: mutateScalar(src.phyllotaxis.crozierShare, 0, 1, r, 15, seed),
      };

  const mechanics: FloraMechanicsLocus = locked.has("mechanics")
    ? { ...src.mechanics }
    : {
        youngsModulus: mutateScalar(src.mechanics.youngsModulus, 0.08, 0.98, r, 21, seed),
        specificLoad: mutateScalar(src.mechanics.specificLoad, 0, 1, r, 22, seed),
        launchElevationDeg: mutateScalar(src.mechanics.launchElevationDeg, 8, 86, r * 0.7, 23, seed),
        taper: mutateScalar(src.mechanics.taper, 0.12, 0.9, r, 24, seed),
        twist: mutateScalar(src.mechanics.twist, 0, 0.42, r, 25, seed),
        stipeShare: mutateScalar(src.mechanics.stipeShare, 0, 0.62, r * 0.55, 26, seed),
        forkOrder: src.mechanics.forkOrder,
      };

  const lamina: FloraLaminaLocus = locked.has("lamina")
    ? { ...src.lamina }
    : {
        bladeWidthRatio: mutateScalar(src.lamina.bladeWidthRatio, 0.03, 0.85, r * 0.55, 31, seed),
        basalEar: mutateScalar(src.lamina.basalEar, 0, 1, r * 0.65, 32, seed),
        marginRuffle: mutateScalar(src.lamina.marginRuffle, 0, 1, r, 33, seed),
        dihedralV: mutateScalar(src.lamina.dihedralV, 0, 1, r, 34, seed),
        capInflation: mutateScalar(src.lamina.capInflation, 0.12, 0.95, r, 35, seed),
      };

  const reproductive: FloraReproductiveLocus = locked.has("reproductive")
    ? { ...src.reproductive }
    : {
        inflorescence: src.reproductive.inflorescence,
        scapeCount: src.reproductive.inflorescence === "none" ? 0 : clampInt(mutateScalar(src.reproductive.scapeCount, 1, 11, r * 0.45, 41, seed), 1, 11),
        flowersPerScape: src.reproductive.flowersPerScape === 0 ? 0 : clampInt(mutateScalar(src.reproductive.flowersPerScape, 1, 18, r * 0.45, 42, seed), 1, 18),
        acropetalOpen: mutateScalar(src.reproductive.acropetalOpen, 0.35, 1, r * 0.8, 43, seed),
        bellAspect: mutateScalar(src.reproductive.bellAspect, 0.35, 2.4, r * 0.55, 44, seed),
      };

  const ecophene: FloraEcopheneLocus = locked.has("ecophene")
    ? { ...src.ecophene }
    : {
        lightSeeking: mutateScalar(src.ecophene.lightSeeking, 0, 1, r, 51, seed),
        windShear: mutateScalar(src.ecophene.windShear, 0, 1, r, 52, seed),
        maturity: mutateScalar(src.ecophene.maturity, 0.45, 1.32, r * 0.75, 53, seed),
        stiffness: mutateScalar(src.ecophene.stiffness, 0.08, 1, r * 0.5, 54, seed),
        foliageColor: nudgeHex(src.ecophene.foliageColor, r * 0.75, 55, seed),
        baseColor: nudgeHex(src.ecophene.baseColor, r * 0.65, 58, seed),
        accentColor: nudgeHex(src.ecophene.accentColor, r * 0.8, 61, seed),
        accentShare: mutateScalar(src.ecophene.accentShare, 0, 1, r * 0.65, 64, seed),
      };

  return clampFloraDna({
    ...src,
    generation: Math.min(255, src.generation + (r > 0 ? 1 : 0)),
    seed: ((Math.imul(src.seed, 1664525) + Math.imul(seed, 1013904223)) >>> 0) % 65535 || 1,
    height: locked.has("ecophene") ? src.height : mutateScalar(src.height, src.height * 0.72, src.height * 1.28, r * 0.6, 71, seed),
    radius: locked.has("ecophene") ? src.radius : mutateScalar(src.radius, src.radius * 0.72, src.radius * 1.28, r * 0.6, 72, seed),
    phyllotaxis,
    mechanics,
    lamina,
    reproductive,
    ecophene,
  });
}

/** Recombine two parent genotypes (`a` + `b`), preserving locked loci verbatim from parent `a`. */
export function crossoverFloraDna(
  a: FloraDna,
  b: FloraDna,
  seed = 1,
  locks: readonly FloraLocusName[] = [],
): FloraDna {
  const locked = new Set(locks);
  const pa = clampFloraDna(a);
  const pb = clampFloraDna(b);
  const mixN = (va: number, vb: number, index: number) => {
    const t = 0.2 + hash01(index, seed) * 0.6;
    return va + (vb - va) * t;
  };
  const sameArch = pa.archetype === pb.archetype;

  return clampFloraDna({
    version: 1,
    id: `${pa.id}-x`,
    name: `${pa.name} hybrid`,
    latin: pa.latin,
    archetype: pa.archetype,
    season: hash01(1, seed) < 0.75 ? pa.season : pb.season,
    generation: Math.min(255, Math.max(pa.generation, pb.generation) + 1),
    seed: clampInt(1 + hash01(2, seed) * 65534, 1, 65535),
    height: mixN(pa.height, pb.height, 3),
    radius: mixN(pa.radius, pb.radius, 4),
    maxRange: mixN(pa.maxRange, pb.maxRange, 5),
    phyllotaxis: locked.has("phyllotaxis")
      ? { ...pa.phyllotaxis }
      : {
          divergenceDeg: mixN(pa.phyllotaxis.divergenceDeg, pb.phyllotaxis.divergenceDeg, 10),
          organCount: sameArch
            ? clampInt(mixN(pa.phyllotaxis.organCount, pb.phyllotaxis.organCount, 11), 1, 68)
            : pa.phyllotaxis.organCount,
          whorlShare: mixN(pa.phyllotaxis.whorlShare, pb.phyllotaxis.whorlShare, 12),
          clumpMounds: clampInt(mixN(pa.phyllotaxis.clumpMounds, pb.phyllotaxis.clumpMounds, 13), 1, 5),
          crozierShare: mixN(pa.phyllotaxis.crozierShare, pb.phyllotaxis.crozierShare, 14),
        },
    mechanics: locked.has("mechanics")
      ? { ...pa.mechanics }
      : {
          youngsModulus: mixN(pa.mechanics.youngsModulus, pb.mechanics.youngsModulus, 20),
          specificLoad: mixN(pa.mechanics.specificLoad, pb.mechanics.specificLoad, 21),
          launchElevationDeg: mixN(pa.mechanics.launchElevationDeg, pb.mechanics.launchElevationDeg, 22),
          taper: mixN(pa.mechanics.taper, pb.mechanics.taper, 23),
          twist: mixN(pa.mechanics.twist, pb.mechanics.twist, 24),
          stipeShare: sameArch ? mixN(pa.mechanics.stipeShare, pb.mechanics.stipeShare, 25) : pa.mechanics.stipeShare,
          forkOrder: sameArch && hash01(26, seed) >= 0.5 ? pb.mechanics.forkOrder : pa.mechanics.forkOrder,
        },
    lamina: locked.has("lamina")
      ? { ...pa.lamina }
      : {
          bladeWidthRatio: sameArch ? mixN(pa.lamina.bladeWidthRatio, pb.lamina.bladeWidthRatio, 30) : pa.lamina.bladeWidthRatio,
          basalEar: sameArch ? mixN(pa.lamina.basalEar, pb.lamina.basalEar, 31) : pa.lamina.basalEar,
          marginRuffle: mixN(pa.lamina.marginRuffle, pb.lamina.marginRuffle, 32),
          dihedralV: mixN(pa.lamina.dihedralV, pb.lamina.dihedralV, 33),
          capInflation: mixN(pa.lamina.capInflation, pb.lamina.capInflation, 34),
        },
    reproductive: locked.has("reproductive")
      ? { ...pa.reproductive }
      : {
          inflorescence: sameArch && hash01(40, seed) >= 0.65 ? pb.reproductive.inflorescence : pa.reproductive.inflorescence,
          scapeCount: pa.reproductive.inflorescence === "none" ? 0 : clampInt(mixN(pa.reproductive.scapeCount, pb.reproductive.scapeCount || pa.reproductive.scapeCount, 41), 0, 11),
          flowersPerScape: pa.reproductive.flowersPerScape === 0 ? 0 : clampInt(mixN(pa.reproductive.flowersPerScape, pb.reproductive.flowersPerScape || pa.reproductive.flowersPerScape, 42), 0, 18),
          acropetalOpen: mixN(pa.reproductive.acropetalOpen, pb.reproductive.acropetalOpen, 43),
          bellAspect: mixN(pa.reproductive.bellAspect, pb.reproductive.bellAspect, 44),
        },
    ecophene: locked.has("ecophene")
      ? { ...pa.ecophene }
      : {
          lightSeeking: mixN(pa.ecophene.lightSeeking, pb.ecophene.lightSeeking, 50),
          windShear: mixN(pa.ecophene.windShear, pb.ecophene.windShear, 51),
          maturity: mixN(pa.ecophene.maturity, pb.ecophene.maturity, 52),
          stiffness: mixN(pa.ecophene.stiffness, pb.ecophene.stiffness, 53),
          foliageColor: mixHex(pa.ecophene.foliageColor, pb.ecophene.foliageColor, hash01(54, seed)),
          baseColor: mixHex(pa.ecophene.baseColor, pb.ecophene.baseColor, hash01(55, seed)),
          accentColor: mixHex(pa.ecophene.accentColor, pb.ecophene.accentColor, hash01(56, seed)),
          accentShare: mixN(pa.ecophene.accentShare, pb.ecophene.accentShare, 57),
        },
  });
}

/** Breed a deterministic cohort of candidate genotypes from 1..N selected parents. */
export function breedFloraCohort(parents: readonly FloraDna[], options: BreedFloraOptions = {}): FloraDna[] {
  if (parents.length === 0) throw new Error("breedFloraCohort requires at least 1 parent FloraDna");
  const count = clampInt(options.count ?? 8, 1, 32);
  const mutationRate = clamp(options.mutationRate ?? 0.22, 0, 1);
  const baseSeed = Math.trunc(options.seed ?? 1) || 1;
  const locks = options.locks ?? [];
  const out: FloraDna[] = [];

  for (let i = 0; i < count; i++) {
    const stepSeed = baseSeed * 977 + i * 131 + 17;
    if (parents.length === 1) {
      out.push(mutateFloraDna(parents[0], i === 0 ? mutationRate * 0.25 : mutationRate, stepSeed, locks));
    } else {
      const pA = parents[0];
      const pB = parents[(i + 1 + Math.floor(hash01(i, stepSeed) * (parents.length - 1))) % parents.length];
      const crossed = crossoverFloraDna(pA, pB, stepSeed, locks);
      out.push(mutateFloraDna(crossed, i === 0 ? mutationRate * 0.35 : mutationRate, stepSeed + 59, locks));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Compact binary + URL-safe Base64 codec (`FDNA1-...`, 48 bytes / 64 Base64 chars)
// ---------------------------------------------------------------------------

const PAYLOAD_BYTES = 48;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function fnv1a16(bytes: Uint8Array, len: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < len; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ((h >>> 16) ^ h) & 0xffff;
}

function qByte(val: number, lo: number, hi: number): number {
  return clampInt(((clamp(val, lo, hi) - lo) / (hi - lo)) * 255, 0, 255);
}

function dqByte(byte: number, lo: number, hi: number): number {
  return lo + (clamp(byte, 0, 255) / 255) * (hi - lo);
}

/** Encode a `FloraDna` genotype into a portable checksummed `FDNA1-...` cultivar string. */
export function encodeFloraDna(dna: FloraDna): string {
  const g = clampFloraDna(dna);
  const bytes = new Uint8Array(PAYLOAD_BYTES);

  const archIdx = Math.max(0, FLORA_ARCHETYPES.indexOf(g.archetype));
  const seasIdx = Math.max(0, SEASON_LIST.indexOf(g.season));
  const infIdx = Math.max(0, FLORA_INFLORESCENCES.indexOf(g.reproductive.inflorescence));

  const hNorm = Math.round(clamp(Math.log(g.height / H_MIN) / H_LOG_SPAN, 0, 1) * 65535);
  const rNorm = Math.round(clamp(Math.log(g.radius / H_MIN) / H_LOG_SPAN, 0, 1) * 65535);
  const dNorm = Math.round(clamp(Math.log(g.maxRange / R_MIN) / R_LOG_SPAN, 0, 1) * 65535);

  bytes[0] = 1;
  bytes[1] = clampInt(g.generation, 0, 255);
  bytes[2] = (g.seed >> 8) & 255;
  bytes[3] = g.seed & 255;
  bytes[4] = ((g.mechanics.forkOrder & 3) << 4) | (archIdx & 15);
  bytes[5] = ((infIdx & 15) << 4) | (seasIdx & 15);
  bytes[6] = (hNorm >> 8) & 255;
  bytes[7] = hNorm & 255;
  bytes[8] = (rNorm >> 8) & 255;
  bytes[9] = rNorm & 255;
  bytes[10] = (dNorm >> 8) & 255;
  bytes[11] = dNorm & 255;

  const [fr, fg, fb] = hexToRgbBytes(g.ecophene.foliageColor);
  const [br, bg, bb] = hexToRgbBytes(g.ecophene.baseColor);
  const [ar, ag, ab] = hexToRgbBytes(g.ecophene.accentColor);
  bytes[12] = fr;
  bytes[13] = fg;
  bytes[14] = fb;
  bytes[15] = br;
  bytes[16] = bg;
  bytes[17] = bb;
  bytes[18] = ar;
  bytes[19] = ag;
  bytes[20] = ab;

  // Continuous + integer loci (`21..45`)
  bytes[21] = qByte(g.phyllotaxis.divergenceDeg, 60, 180);
  bytes[22] = clampInt(g.phyllotaxis.organCount, 1, 68);
  bytes[23] = qByte(g.phyllotaxis.whorlShare, 0, 1);
  bytes[24] = clampInt(g.phyllotaxis.clumpMounds, 1, 5);
  bytes[25] = qByte(g.phyllotaxis.crozierShare, 0, 1);
  bytes[26] = qByte(g.mechanics.youngsModulus, 0.05, 1);
  bytes[27] = qByte(g.mechanics.specificLoad, 0, 1);
  bytes[28] = qByte(g.mechanics.launchElevationDeg, 5, 88);
  bytes[29] = qByte(g.mechanics.taper, 0.1, 0.92);
  bytes[30] = qByte(g.mechanics.twist, 0, 0.45);
  bytes[31] = qByte(g.mechanics.stipeShare, 0, 0.65);
  bytes[32] = qByte(g.lamina.bladeWidthRatio, 0.03, 0.85);
  bytes[33] = qByte(g.lamina.basalEar, 0, 1);
  bytes[34] = qByte(g.lamina.marginRuffle, 0, 1);
  bytes[35] = qByte(g.lamina.dihedralV, 0, 1);
  bytes[36] = qByte(g.lamina.capInflation, 0, 1);
  bytes[37] = clampInt(g.reproductive.scapeCount, 0, 11);
  bytes[38] = clampInt(g.reproductive.flowersPerScape, 0, 18);
  bytes[39] = qByte(g.reproductive.acropetalOpen, 0, 1);
  bytes[40] = qByte(g.reproductive.bellAspect, 0.3, 2.5);
  bytes[41] = qByte(g.ecophene.lightSeeking, 0, 1);
  bytes[42] = qByte(g.ecophene.windShear, 0, 1);
  bytes[43] = qByte(g.ecophene.maturity, 0.25, 1.35);
  bytes[44] = qByte(g.ecophene.stiffness, 0, 1);
  bytes[45] = qByte(g.ecophene.accentShare, 0, 1);

  const csum = fnv1a16(bytes, PAYLOAD_BYTES - 2);
  bytes[PAYLOAD_BYTES - 2] = (csum >> 8) & 255;
  bytes[PAYLOAD_BYTES - 1] = csum & 255;
  return `FDNA1-${toBase64Url(bytes)}`;
}

/** Decode and checksum-verify a `FDNA1-...` string back into a `FloraDna`. */
export function decodeFloraDna(code: string): FloraDna {
  const clean = String(code ?? "").trim();
  if (!clean.startsWith("FDNA1-")) throw new Error("Flora DNA string must start with FDNA1-");
  const bytes = fromBase64Url(clean.slice(6));
  if (bytes.length !== PAYLOAD_BYTES || bytes[0] !== 1) {
    throw new Error(`Unsupported or corrupted FDNA payload (length ${bytes.length}, expected ${PAYLOAD_BYTES})`);
  }
  const expected = fnv1a16(bytes, PAYLOAD_BYTES - 2);
  const actual = (bytes[PAYLOAD_BYTES - 2] << 8) | bytes[PAYLOAD_BYTES - 1];
  if (expected !== actual) {
    throw new Error("Flora DNA checksum mismatch (corrupted cultivar code)");
  }

  const archIdx = bytes[4] & 15;
  const forkOrder = clampInt((bytes[4] >> 4) & 3, 0, 3) as 0 | 1 | 2 | 3;
  const seasIdx = bytes[5] & 15;
  const infIdx = (bytes[5] >> 4) & 15;
  const archetype = FLORA_ARCHETYPES[archIdx] ?? "rosette";
  const season = SEASON_LIST[seasIdx] ?? "evergreen";
  const inflorescence = FLORA_INFLORESCENCES[infIdx] ?? "none";

  const seed = ((bytes[2] << 8) | bytes[3]) || 1;
  const height = H_MIN * Math.exp((((bytes[6] << 8) | bytes[7]) / 65535) * H_LOG_SPAN);
  const radius = H_MIN * Math.exp((((bytes[8] << 8) | bytes[9]) / 65535) * H_LOG_SPAN);
  const maxRange = R_MIN * Math.exp((((bytes[10] << 8) | bytes[11]) / 65535) * R_LOG_SPAN);

  return clampFloraDna({
    version: 1,
    id: `cultivar-${seed}`,
    name: `Cultivar ${archetype} #${seed}`,
    latin: "",
    archetype,
    season,
    generation: bytes[1],
    seed,
    height,
    radius,
    maxRange,
    phyllotaxis: {
      divergenceDeg: dqByte(bytes[21], 60, 180),
      organCount: bytes[22],
      whorlShare: dqByte(bytes[23], 0, 1),
      clumpMounds: bytes[24],
      crozierShare: dqByte(bytes[25], 0, 1),
    },
    mechanics: {
      youngsModulus: dqByte(bytes[26], 0.05, 1),
      specificLoad: dqByte(bytes[27], 0, 1),
      launchElevationDeg: dqByte(bytes[28], 5, 88),
      taper: dqByte(bytes[29], 0.1, 0.92),
      twist: dqByte(bytes[30], 0, 0.45),
      stipeShare: dqByte(bytes[31], 0, 0.65),
      forkOrder,
    },
    lamina: {
      bladeWidthRatio: dqByte(bytes[32], 0.03, 0.85),
      basalEar: dqByte(bytes[33], 0, 1),
      marginRuffle: dqByte(bytes[34], 0, 1),
      dihedralV: dqByte(bytes[35], 0, 1),
      capInflation: dqByte(bytes[36], 0, 1),
    },
    reproductive: {
      inflorescence,
      scapeCount: bytes[37],
      flowersPerScape: bytes[38],
      acropetalOpen: dqByte(bytes[39], 0, 1),
      bellAspect: dqByte(bytes[40], 0.3, 2.5),
    },
    ecophene: {
      lightSeeking: dqByte(bytes[41], 0, 1),
      windShear: dqByte(bytes[42], 0, 1),
      maturity: dqByte(bytes[43], 0.25, 1.35),
      stiffness: dqByte(bytes[44], 0, 1),
      foliageColor: rgbBytesToHex(bytes[12], bytes[13], bytes[14]),
      baseColor: rgbBytesToHex(bytes[15], bytes[16], bytes[17]),
      accentColor: rgbBytesToHex(bytes[18], bytes[19], bytes[20]),
      accentShare: dqByte(bytes[45], 0, 1),
    },
  });
}
