// Arboretum DNA & Evolutionary Tree Breeding (`trees/src/genetics.ts`).
// Five linked diploid loci over morphological, Crown allometric, tropism, foliage/bark,
// and phenology/vigour traits with mechanical pipe-model safety guards and a compact `DNA1-` codec.

import {
  ALL_SPECIES,
  type Architecture,
  type CrownShape,
  LEAF_KIND_ROWS,
  type LeafKind,
  type TreeSpecies,
  checkSpecies,
} from "./species.ts";
import { BARK_SETS, LEAF_SETS, SPRAY_KINDS, type ScanLook, type SprayKind, scanLookOf } from "./scans.ts";

export const LOCUS_NAMES = ["architecture", "crown", "tropism", "foliageBark", "phenologyVigour"] as const;
export type LocusName = (typeof LOCUS_NAMES)[number];

/** Diploid normalized `[0, 1]` gene pair (maternal, paternal). */
export type AllelePair = readonly [number, number];

export interface ArchitectureLocus {
  architecture: Architecture;
  phyllotaxis: "spiral" | "opposite" | "distichous";
  palmLeaf: "feather" | "fan";
  stems: AllelePair;
  leader: AllelePair;
  branchAngle: AllelePair;
  branchAngleSpread: AllelePair;
  scaffolds: AllelePair;
  fork: AllelePair;
  forkShare: AllelePair;
  forkSpread: AllelePair;
  forkStems: AllelePair;
  whorl: AllelePair;
  whorlsPerMetre: AllelePair;
  branchiness: AllelePair;
}

export interface CrownLocus {
  shape: CrownShape;
  height: AllelePair;
  crownRadiusRatio: AllelePair;
  crownBaseRatio: AllelePair;
  crownPeak: AllelePair;
  crownRound: AllelePair;
  lobes: AllelePair;
  foliageDepth: AllelePair;
  openness: AllelePair;
  pads: AllelePair;
  clusters: AllelePair;
  canopyLift: AllelePair;
}

export interface TropismLocus {
  bend: AllelePair;
  weep: AllelePair;
  limbCurve: AllelePair;
  limbCurveBack: AllelePair;
  crooked: AllelePair;
  zigzag: AllelePair;
  lean: AllelePair;
  buttress: AllelePair;
  stiffness: AllelePair;
  trunkSlenderness: AllelePair;
}

export interface FoliageBarkLocus {
  leafKind: LeafKind;
  barkId: string;
  leavesId: string;
  spray: SprayKind;
  clumpSize: AllelePair;
  clumpSpread: AllelePair;
  leafHue: AllelePair;
  leafSat: AllelePair;
  leafLight: AllelePair;
  barkR: AllelePair;
  barkG: AllelePair;
  barkB: AllelePair;
  barkPale: AllelePair;
  leafVariation: AllelePair;
  treeVariation: AllelePair;
}

export interface PhenologyVigourLocus {
  throughR: AllelePair;
  throughG: AllelePair;
  throughB: AllelePair;
  sprayHang: AllelePair;
  shed: AllelePair;
  vigour: AllelePair;
  shootFlushes?: TreeSpecies["shootFlushes"];
}

export interface TreeGenome {
  version: 1;
  generation: number;
  seed: number;
  architecture: ArchitectureLocus;
  crown: CrownLocus;
  tropism: TropismLocus;
  foliageBark: FoliageBarkLocus;
  phenologyVigour: PhenologyVigourLocus;
}

const ARCH_LIST: readonly Architecture[] = ["broadleaf", "conifer", "shrub", "palm"];
const SHAPE_LIST: readonly CrownShape[] = [
  "conical",
  "spherical",
  "hemispherical",
  "cylindrical",
  "taperedCylindrical",
  "flame",
  "inverseConical",
  "tendFlame",
];
const PHYLLO_LIST = ["spiral", "opposite", "distichous"] as const;
const PALM_LEAF_LIST = ["feather", "fan"] as const;

const H_MIN = 0.8;
const H_MAX = 55;
const H_LOG_SPAN = Math.log(H_MAX / H_MIN);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function hash01(index: number, seed: number): number {
  let h = Math.imul(index ^ seed, 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function express(pair: AllelePair): number {
  return clamp01(0.5 * (pair[0] + pair[1]));
}

function pairOf(v: number, spread = 0, seed = 1): AllelePair {
  const c = clamp01(v);
  if (spread <= 0) return [c, c];
  const d = (hash01(seed, 313) - 0.5) * spread;
  return [clamp01(c - d), clamp01(c + d)];
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.3, 0.45, 0.25];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => clamp(Math.round(clamp01(v) * 255), 0, 255).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = 0.5 * (mx + mn);
  if (mx === mn) return [0.28, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = 0;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, clamp01(s), clamp01(l)];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 1) + 1) % 1;
  const sn = clamp01(s);
  const ln = clamp01(l);
  if (sn === 0) return [ln, ln, ln];
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue2rgb(hn + 1 / 3), hue2rgb(hn), hue2rgb(hn - 1 / 3)];
}

function pipeMinTrunkRadius(height: number, crownRadius: number): number {
  return Math.max(0.025, 0.014 * Math.pow(Math.max(1, height), 1.12) * (0.7 + (0.6 * crownRadius) / Math.max(1, height)));
}

/** Encode any valid `TreeSpecies` (e.g. from `ALL_SPECIES`) into a linked 5-locus diploid `TreeGenome`. */
export function speciesToGenome(sp: TreeSpecies, seed = 101): TreeGenome {
  const look = scanLookOf(sp);
  const [lr, lg, lb] = hexToRgb(sp.leafColor);
  const [lh, ls, ll] = rgbToHsl(lr, lg, lb);
  const [br, bg, bb] = hexToRgb(sp.barkColor);
  const pipeMin = pipeMinTrunkRadius(sp.height, sp.crownRadius);
  const slenderness = clamp((sp.trunkRadius / pipeMin - 0.85) / 1.4, 0, 1);

  return {
    version: 1,
    generation: 1,
    seed,
    architecture: {
      architecture: sp.architecture,
      phyllotaxis: sp.phyllotaxis ?? "spiral",
      palmLeaf: sp.palmLeaf ?? "feather",
      stems: pairOf(clamp((sp.stems - 1) / 11, 0, 1), 0.04, seed + 1),
      leader: pairOf(sp.leader, 0.04, seed + 2),
      branchAngle: pairOf(clamp((sp.branchAngle - 15) / 95, 0, 1), 0.04, seed + 3),
      branchAngleSpread: pairOf(clamp(sp.branchAngleSpread / 40, 0, 1), 0.04, seed + 4),
      scaffolds: pairOf(clamp((sp.scaffolds ?? 6) / 12, 0, 1), 0.04, seed + 5),
      fork: pairOf(sp.fork ?? 0, 0.04, seed + 6),
      forkShare: pairOf(sp.forkShare ?? 0, 0.04, seed + 7),
      forkSpread: pairOf(sp.forkSpread ?? 0.3, 0.04, seed + 8),
      forkStems: pairOf(clamp(((sp.forkStems ?? 2) - 1) / 3, 0, 1), 0.04, seed + 9),
      whorl: pairOf(clamp(sp.whorl / 24, 0, 1), 0.04, seed + 10),
      whorlsPerMetre: pairOf(clamp(sp.whorlsPerMetre / 3.5, 0, 1), 0.04, seed + 11),
      branchiness: pairOf(sp.branchiness, 0.04, seed + 12),
    },
    crown: {
      shape: sp.shape,
      height: pairOf(clamp(Math.log(Math.max(H_MIN, sp.height) / H_MIN) / H_LOG_SPAN, 0, 1), 0.02, seed + 21),
      crownRadiusRatio: pairOf(clamp((sp.crownRadius / Math.max(0.4, sp.height) - 0.06) / 0.84, 0, 1), 0.02, seed + 22),
      crownBaseRatio: pairOf(clamp(sp.crownBase / Math.max(0.4, sp.height) / 0.85, 0, 1), 0.02, seed + 23),
      crownPeak: pairOf(clamp((sp.crownPeak ?? 0.42) / 0.92, 0, 1), 0.04, seed + 24),
      crownRound: pairOf(clamp(((sp.crownRound ?? 2) - 0.85) / 5.15, 0, 1), 0.04, seed + 25),
      lobes: pairOf(sp.lobes ?? 0.25, 0.04, seed + 26),
      foliageDepth: pairOf(sp.foliageDepth, 0.04, seed + 27),
      openness: pairOf(sp.openness, 0.04, seed + 28),
      pads: pairOf(sp.pads ?? 0, 0.04, seed + 29),
      clusters: pairOf(sp.clusters ?? 0, 0.04, seed + 30),
      canopyLift: pairOf(sp.canopyLift ?? 0, 0.04, seed + 31),
    },
    tropism: {
      bend: pairOf(clamp((sp.bend + 1) * 0.5, 0, 1), 0.04, seed + 41),
      weep: pairOf(sp.weep ?? 0, 0.04, seed + 42),
      limbCurve: pairOf(clamp(((sp.limbCurve ?? 0) + 90) / 180, 0, 1), 0.04, seed + 43),
      limbCurveBack: pairOf(clamp(((sp.limbCurveBack ?? 0) + 90) / 180, 0, 1), 0.04, seed + 44),
      crooked: pairOf(sp.crooked, 0.04, seed + 45),
      zigzag: pairOf(clamp((sp.zigzag ?? 8) / 45, 0, 1), 0.04, seed + 46),
      lean: pairOf(clamp((sp.lean ?? 0) / 28, 0, 1), 0.04, seed + 47),
      buttress: pairOf(sp.buttress ?? 0.25, 0.04, seed + 48),
      stiffness: pairOf(sp.stiffness, 0.04, seed + 49),
      trunkSlenderness: pairOf(slenderness, 0.04, seed + 50),
    },
    foliageBark: {
      leafKind: sp.leafKind,
      barkId: look.bark,
      leavesId: look.leaves,
      spray: look.spray,
      clumpSize: pairOf(clamp((sp.clumpSize - 0.35) / 2.25, 0, 1), 0.04, seed + 61),
      clumpSpread: pairOf(sp.clumpSpread, 0.04, seed + 62),
      leafHue: pairOf(lh, 0.02, seed + 63),
      leafSat: pairOf(ls, 0.04, seed + 64),
      leafLight: pairOf(ll, 0.04, seed + 65),
      barkR: pairOf(br, 0.04, seed + 66),
      barkG: pairOf(bg, 0.04, seed + 67),
      barkB: pairOf(bb, 0.04, seed + 68),
      barkPale: pairOf(sp.barkPale, 0.04, seed + 69),
      leafVariation: pairOf(sp.leafVariation, 0.04, seed + 70),
      treeVariation: pairOf(sp.treeVariation, 0.04, seed + 71),
    },
    phenologyVigour: {
      throughR: pairOf(clamp(sp.throughTint[0] / 1.4, 0, 1), 0.04, seed + 81),
      throughG: pairOf(clamp(sp.throughTint[1] / 1.4, 0, 1), 0.04, seed + 82),
      throughB: pairOf(clamp(sp.throughTint[2] / 1.4, 0, 1), 0.04, seed + 83),
      sprayHang: pairOf(sp.sprayHang ?? 0, 0.04, seed + 84),
      shed: pairOf(sp.shed ?? 0, 0.04, seed + 85),
      vigour: pairOf(0.5, 0.04, seed + 86),
      shootFlushes: sp.shootFlushes ?? "single",
    },
  };
}

/**
 * Develop a `TreeGenome` into a validated `TreeSpecies` guarded by pipe-model trunk safety,
 * architecture invariants, and clump density caps (`checkSpecies(out).length === 0`).
 */
export function genomeToSpecies(genome: TreeGenome, name = `Cultivar #${genome.seed % 1000}`): TreeSpecies {
  const arch = genome.architecture.architecture;
  const rawHeight = H_MIN * Math.exp(express(genome.crown.height) * H_LOG_SPAN);
  const vigourScale = 0.88 + 0.24 * express(genome.phenologyVigour.vigour);
  let height = clamp(rawHeight * vigourScale, 0.85, 55);
  if (arch === "shrub") height = clamp(height, 0.8, 4.5);

  const crRatio = clamp(0.06 + express(genome.crown.crownRadiusRatio) * 0.84, 0.09, 0.88);
  let crownRadius = clamp(height * crRatio, 0.45, Math.max(0.8, height * 0.85));
  if (arch === "palm") crownRadius = clamp(crownRadius, 1.4, Math.min(7.5, height * 0.65));

  const cbRatio = clamp(express(genome.crown.crownBaseRatio) * 0.85, 0.03, 0.78);
  let crownBase = clamp(height * cbRatio, 0.05, height * 0.75);
  if (arch === "shrub") crownBase = clamp(crownBase, 0.04, Math.min(0.6, height * 0.28));
  if (arch === "palm") crownBase = clamp(crownBase, height * 0.5, height * 0.84);
  if (crownBase >= height - 0.35) crownBase = Math.max(0.05, height - 0.4);

  const pipeMin = pipeMinTrunkRadius(height, crownRadius);
  const slenderness = 0.85 + express(genome.tropism.trunkSlenderness) * 1.4;
  let trunkRadius = clamp(pipeMin * slenderness, 0.025, Math.min(2.2, crownRadius * 0.42));
  if (arch === "shrub") trunkRadius = clamp(trunkRadius, 0.025, 0.14);

  const stems = arch === "shrub" ? clamp(Math.round(3 + express(genome.architecture.stems) * 7), 3, 10) : 1;
  const leafKind: LeafKind =
    arch === "palm"
      ? "frond"
      : arch === "conifer"
        ? genome.foliageBark.leafKind === "pine" || genome.foliageBark.leafKind === "needle"
          ? genome.foliageBark.leafKind
          : "needle"
        : genome.foliageBark.leafKind === "frond"
          ? "broad"
          : genome.foliageBark.leafKind;

  const whorl =
    arch === "conifer"
      ? clamp(Math.round(3 + express(genome.architecture.whorl) * 9), 3, 12)
      : arch === "palm"
        ? clamp(Math.round(8 + express(genome.architecture.whorl) * 18), 8, 28)
        : 0;
  const whorlsPerMetre = arch === "conifer" ? clamp(0.8 + express(genome.architecture.whorlsPerMetre) * 2.5, 0.8, 3.5) : 0;

  const [lr, lg, lb] = hslToRgb(
    express(genome.foliageBark.leafHue),
    express(genome.foliageBark.leafSat),
    clamp(express(genome.foliageBark.leafLight), 0.12, 0.72),
  );
  const barkHex = rgbToHex(express(genome.foliageBark.barkR), express(genome.foliageBark.barkG), express(genome.foliageBark.barkB));

  // Clump density safety floor so large bred hybrids stay fast in `growTree` & GPU draws.
  const rawClump = 0.35 + express(genome.foliageBark.clumpSize) * 2.25;
  const safetyClumpFloor = Math.max(0.45, Math.min(crownRadius, height - crownBase) * 0.17, height * 0.055);
  const clumpSize = clamp(Math.max(rawClump, safetyClumpFloor), 0.42, 3.2);

  const forkVal = express(genome.architecture.fork);
  const forkShareVal = arch === "broadleaf" ? clamp(express(genome.architecture.forkShare), 0, 0.92) : 0;
  const forkStemsVal = clamp(Math.round(1 + express(genome.architecture.forkStems) * 3), 1, 4);

  const sp: TreeSpecies = {
    name: name.trim() || "Cultivar",
    latin: `Hybridus cult. G${genome.generation}`,
    architecture: arch,
    height: Number(height.toFixed(2)),
    crownRadius: Number(crownRadius.toFixed(2)),
    crownBase: Number(crownBase.toFixed(2)),
    trunkRadius: Number(trunkRadius.toFixed(3)),
    shape: genome.crown.shape,
    crownPeak: Number(clamp(express(genome.crown.crownPeak) * 0.92, 0.05, 0.92).toFixed(2)),
    crownRound: Number(clamp(0.85 + express(genome.crown.crownRound) * 5.15, 0.85, 6.0).toFixed(2)),
    lobes: Number(express(genome.crown.lobes).toFixed(2)),
    foliageDepth: Number(clamp(express(genome.crown.foliageDepth), 0.12, 0.95).toFixed(2)),
    openness: Number(clamp(express(genome.crown.openness), 0.08, 0.82).toFixed(2)),
    stems,
    phyllotaxis: genome.architecture.phyllotaxis,
    branchAngle: Number(clamp(15 + express(genome.architecture.branchAngle) * 95, 18, 110).toFixed(1)),
    branchAngleSpread: Number(clamp(express(genome.architecture.branchAngleSpread) * 40, 2, 38).toFixed(1)),
    bend: Number(clamp(express(genome.tropism.bend) * 2 - 1, -0.95, 0.95).toFixed(2)),
    crooked: Number(express(genome.tropism.crooked).toFixed(2)),
    leader: Number((arch === "conifer" ? clamp(0.7 + express(genome.architecture.leader) * 0.3, 0.65, 1) : express(genome.architecture.leader)).toFixed(2)),
    whorl,
    whorlsPerMetre: Number(whorlsPerMetre.toFixed(2)),
    branchiness: Number(clamp(express(genome.architecture.branchiness), 0.32, 0.85).toFixed(2)),
    scaffolds: clamp(Math.round(express(genome.architecture.scaffolds) * 10) + 2, 2, 11),
    limbCurve: Number(clamp(express(genome.tropism.limbCurve) * 180 - 90, -85, 85).toFixed(1)),
    limbCurveBack: Number(clamp(express(genome.tropism.limbCurveBack) * 180 - 90, -85, 85).toFixed(1)),
    zigzag: Number(clamp(express(genome.tropism.zigzag) * 45, 0, 42).toFixed(1)),
    lean: Number(clamp(express(genome.tropism.lean) * 26, 0, 26).toFixed(1)),
    buttress: Number(express(genome.tropism.buttress).toFixed(2)),
    pads: Number(express(genome.crown.pads).toFixed(2)),
    clusters: Number(express(genome.crown.clusters).toFixed(2)),
    canopyLift: Number(express(genome.crown.canopyLift).toFixed(2)),
    weep: Number(express(genome.tropism.weep).toFixed(2)),
    sprayHang: Number(express(genome.phenologyVigour.sprayHang).toFixed(2)),
    shed: Number(express(genome.phenologyVigour.shed).toFixed(2)),
    ...(genome.phenologyVigour.shootFlushes === "multiple" && { shootFlushes: "multiple" }),
    leafKind,
    clumpSize: Number(clumpSize.toFixed(2)),
    clumpSpread: Number(clamp(express(genome.foliageBark.clumpSpread), 0.14, 0.65).toFixed(2)),
    leafColor: rgbToHex(lr, lg, lb),
    leafVariation: Number(clamp(express(genome.foliageBark.leafVariation), 0.08, 0.45).toFixed(2)),
    treeVariation: Number(clamp(express(genome.foliageBark.treeVariation), 0.08, 0.45).toFixed(2)),
    throughTint: [
      Number(clamp(express(genome.phenologyVigour.throughR) * 1.4, 0.4, 1.3).toFixed(2)),
      Number(clamp(express(genome.phenologyVigour.throughG) * 1.4, 0.5, 1.35).toFixed(2)),
      Number(clamp(express(genome.phenologyVigour.throughB) * 1.4, 0.25, 1.1).toFixed(2)),
    ],
    barkColor: barkHex,
    barkPale: Number(express(genome.foliageBark.barkPale).toFixed(2)),
    stiffness: Number(clamp(express(genome.tropism.stiffness), 0.25, 0.96).toFixed(2)),
    ...(arch === "broadleaf" && forkShareVal > 0.08
      ? {
          fork: Number(clamp(forkVal, 0.2, 0.92).toFixed(2)),
          forkShare: Number(forkShareVal.toFixed(2)),
          forkSpread: Number(clamp(express(genome.architecture.forkSpread), 0.12, 0.65).toFixed(2)),
          forkStems: forkStemsVal,
          forkStemsMost: Math.min(4, Math.max(forkStemsVal, Math.min(4, forkStemsVal + 1))),
        }
      : {}),
    ...(arch === "palm" ? { palmLeaf: genome.architecture.palmLeaf } : {}),
  };

  const errs = checkSpecies(sp);
  if (errs.length > 0) {
    throw new Error(`genomeToSpecies produced invalid TreeSpecies: ${errs.join("; ")}`);
  }
  return sp;
}

/** Derive a compatible `Partial<ScanLook>` so bred cultivars wear matching real bark/leaf scans. */
export function genomeToScanLook(genome: TreeGenome): Partial<ScanLook> {
  const sp = genomeToSpecies(genome, "tmp");
  const fallback = scanLookOf(sp);
  const barkValid = BARK_SETS.some((b) => b.id === genome.foliageBark.barkId) ? genome.foliageBark.barkId : fallback.bark;
  const leavesValid = LEAF_SETS.some((l) => l.id === genome.foliageBark.leavesId) ? genome.foliageBark.leavesId : fallback.leaves;
  const sprayValid =
    sp.architecture === "palm"
      ? sp.palmLeaf === "fan"
        ? "fan"
        : "pinnate"
      : sp.architecture === "conifer"
        ? genome.foliageBark.spray === "tufts" || genome.foliageBark.spray === "sprays"
          ? genome.foliageBark.spray
          : fallback.spray
        : genome.foliageBark.spray;
  return {
    bark: barkValid,
    leaves: leavesValid,
    spray: sprayValid,
    ...(express(genome.tropism.weep) > 0.45 ? { hang: Number(express(genome.tropism.weep).toFixed(2)) } : {}),
  };
}

function cloneLocus<T extends object>(locus: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(locus)) {
    out[k] = Array.isArray(v) ? ([v[0], v[1]] as AllelePair) : v;
  }
  return out as T;
}

export function cloneGenome(genome: TreeGenome): TreeGenome {
  return {
    version: genome.version,
    generation: genome.generation,
    seed: genome.seed,
    architecture: cloneLocus(genome.architecture),
    crown: cloneLocus(genome.crown),
    tropism: cloneLocus(genome.tropism),
    foliageBark: cloneLocus(genome.foliageBark),
    phenologyVigour: cloneLocus(genome.phenologyVigour),
  };
}

function blendAllelePair(a: AllelePair, b: AllelePair, alpha: number, idx: number, seed: number): AllelePair {
  const pickFrom = (pA: number, pB: number, s: number) => {
    const lo = Math.min(pA, pB);
    const hi = Math.max(pA, pB);
    const span = hi - lo;
    const u = hash01(idx * 17 + s, seed);
    return clamp01(lo - alpha * span + u * (span * (1 + 2 * alpha)));
  };
  return [pickFrom(a[0], b[Math.round(hash01(idx, seed + 5))], 11), pickFrom(b[0], a[Math.round(hash01(idx, seed + 7))], 29)];
}

/** Linked-locus BLX-alpha diploid crossover across all 5 loci, honoring `lockedLoci` from `parentA`. */
export function crossoverGenomes(
  parentA: TreeGenome,
  parentB: TreeGenome,
  opts?: { seed?: number; alpha?: number; lockedLoci?: readonly LocusName[] },
): TreeGenome {
  const seed = opts?.seed ?? ((parentA.seed * 73856093) ^ (parentB.seed * 19349663) ^ 42) >>> 0;
  const alpha = opts?.alpha ?? 0.22;
  const locks = new Set(opts?.lockedLoci ?? []);
  const generation = Math.max(parentA.generation, parentB.generation) + 1;

  const blendObj = <T extends object>(objA: T, objB: T, baseIdx: number, locus: LocusName): T => {
    if (locks.has(locus)) return cloneLocus(objA);
    const out: Record<string, unknown> = {};
    const keys = [...new Set([...Object.keys(objA), ...Object.keys(objB)])];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const va = (objA as Record<string, unknown>)[key];
      const vb = (objB as Record<string, unknown>)[key];
      if (Array.isArray(va) && Array.isArray(vb)) {
        out[key] = blendAllelePair(va as unknown as AllelePair, vb as unknown as AllelePair, alpha, baseIdx + k, seed);
      } else {
        out[key] = hash01(baseIdx + k, seed + 13) < 0.5 ? va : vb;
      }
    }
    return out as T;
  };

  return {
    version: 1,
    generation,
    seed: Math.max(1, seed & 0xfffffff),
    architecture: blendObj(parentA.architecture, parentB.architecture, 10, "architecture"),
    crown: blendObj(parentA.crown, parentB.crown, 40, "crown"),
    tropism: blendObj(parentA.tropism, parentB.tropism, 70, "tropism"),
    foliageBark: blendObj(parentA.foliageBark, parentB.foliageBark, 100, "foliageBark"),
    phenologyVigour: blendObj(parentA.phenologyVigour, parentB.phenologyVigour, 130, "phenologyVigour"),
  };
}

/** Gaussian/triangular allelic mutation over unlocked loci. */
export function mutateGenome(
  genome: TreeGenome,
  opts?: { rate?: number; strength?: number; seed?: number; lockedLoci?: readonly LocusName[] },
): TreeGenome {
  const rate = clamp01(opts?.rate ?? 0.22);
  const strength = clamp(opts?.strength ?? 0.14, 0, 0.5);
  const seed = opts?.seed ?? (genome.seed * 48271 + 97) >>> 0;
  const locks = new Set(opts?.lockedLoci ?? []);

  const mutPair = (p: AllelePair, idx: number): AllelePair => {
    const step = (s: number, val: number) => {
      if (hash01(idx * 23 + s, seed + 3) > rate) return val;
      // Sums of uniforms give an approximate bell curve centred at 0.
      const noise = (hash01(idx * 31 + s, seed + 19) + hash01(idx * 37 + s, seed + 41) - 1) * strength;
      return clamp01(val + noise);
    };
    return [step(1, p[0]), step(2, p[1])];
  };

  const mutObj = <T extends object>(obj: T, baseIdx: number, locus: LocusName): T => {
    if (locks.has(locus)) return cloneLocus(obj);
    const out: Record<string, unknown> = {};
    const keys = Object.keys(obj);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const v = (obj as Record<string, unknown>)[key];
      if (Array.isArray(v)) out[key] = mutPair(v as unknown as AllelePair, baseIdx + k);
      else out[key] = v;
    }
    return out as T;
  };

  return {
    version: 1,
    generation: genome.generation,
    seed: Math.max(1, seed & 0xfffffff),
    architecture: mutObj(genome.architecture, 200, "architecture"),
    crown: mutObj(genome.crown, 240, "crown"),
    tropism: mutObj(genome.tropism, 280, "tropism"),
    foliageBark: mutObj(genome.foliageBark, 320, "foliageBark"),
    phenologyVigour: mutObj(genome.phenologyVigour, 360, "phenologyVigour"),
  };
}

export interface BreedCohortOptions {
  count?: number;
  mutationRate?: number;
  mutationStrength?: number;
  lockedLoci?: readonly LocusName[];
  keepElites?: number;
  seed?: number;
}

export interface BredCohort {
  genomes: TreeGenome[];
  species: TreeSpecies[];
  scanLooks: Record<string, Partial<ScanLook>>;
  dnaCodes: string[];
  generation: number;
}

/** Breed an entire nursery cohort (`12` default cultivars) from 1..N selected parent genomes. */
export function breedCohort(parentsInput: readonly (TreeGenome | TreeSpecies)[], opts: BreedCohortOptions = {}): BredCohort {
  const parents: TreeGenome[] =
    parentsInput.length > 0
      ? parentsInput.map((p, i) => ("architecture" in p && typeof p.architecture === "object" ? cloneGenome(p) : speciesToGenome(p, 100 + i)))
      : [speciesToGenome(ALL_SPECIES[0], 101), speciesToGenome(ALL_SPECIES[1], 102)];

  const count = clamp(Math.round(opts.count ?? 12), 1, 24);
  const keepElites = clamp(Math.round(opts.keepElites ?? 1), 0, Math.min(parents.length, count));
  const seed = opts.seed ?? (parents.reduce((acc, p, idx) => acc ^ (p.seed + idx * 919), 0x1357) >>> 0);
  const nextGen = Math.max(...parents.map((p) => p.generation)) + 1;

  const genomes: TreeGenome[] = [];
  for (let i = 0; i < keepElites; i++) {
    const elite = cloneGenome(parents[i]);
    elite.generation = nextGen;
    genomes.push(elite);
  }

  for (let i = keepElites; i < count; i++) {
    const aIdx = i % parents.length;
    const bIdx = parents.length > 1 ? (aIdx + 1 + Math.floor(hash01(i * 19, seed) * (parents.length - 1))) % parents.length : 0;
    const cross = crossoverGenomes(parents[aIdx], parents[bIdx], {
      seed: seed + i * 1009 + 7,
      lockedLoci: opts.lockedLoci,
    });
    const mut = mutateGenome(cross, {
      rate: opts.mutationRate ?? 0.24,
      strength: opts.mutationStrength ?? 0.14,
      seed: seed + i * 2017 + 13,
      lockedLoci: opts.lockedLoci,
    });
    mut.generation = nextGen;
    mut.seed = Math.max(1, (seed + i * 313 + 29) & 0xffffff);
    genomes.push(mut);
  }

  const species: TreeSpecies[] = [];
  const scanLooks: Record<string, Partial<ScanLook>> = {};
  const dnaCodes: string[] = [];
  for (let i = 0; i < genomes.length; i++) {
    const name = `Cultivar #${i + 1}`;
    species.push(genomeToSpecies(genomes[i], name));
    scanLooks[name] = genomeToScanLook(genomes[i]);
    dnaCodes.push(encodeDna(genomes[i]));
  }

  return { genomes, species, scanLooks, dnaCodes, generation: nextGen };
}

// ---- Compact URL-safe `DNA1-...` Codec with 16-bit FNV-1a Checksum ----

const B64_URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64_INV = (() => {
  const m = new Map<string, number>();
  for (let i = 0; i < B64_URL.length; i++) m.set(B64_URL[i], i);
  return m;
})();

function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_URL[(triple >> 18) & 63];
    out += B64_URL[(triple >> 12) & 63];
    if (i + 1 < bytes.length) out += B64_URL[(triple >> 6) & 63];
    if (i + 2 < bytes.length) out += B64_URL[triple & 63];
  }
  return out;
}

function fromBase64Url(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 4) {
    const v0 = B64_INV.get(str[i]);
    const v1 = B64_INV.get(str[i + 1]);
    if (v0 === undefined || v1 === undefined) throw new Error("Invalid DNA base64url character");
    const c2 = str[i + 2];
    const c3 = str[i + 3];
    const v2 = c2 !== undefined ? B64_INV.get(c2) : 0;
    const v3 = c3 !== undefined ? B64_INV.get(c3) : 0;
    if ((c2 !== undefined && v2 === undefined) || (c3 !== undefined && v3 === undefined)) {
      throw new Error("Invalid DNA base64url character");
    }
    if (c2 === undefined && (v1 & 0x0f) !== 0) {
      throw new Error("Invalid DNA non-canonical padding bits");
    }
    if (c2 !== undefined && c3 === undefined && ((v2 ?? 0) & 0x03) !== 0) {
      throw new Error("Invalid DNA non-canonical padding bits");
    }
    const triple = (v0 << 18) | (v1 << 12) | ((v2 ?? 0) << 6) | (v3 ?? 0);
    out.push((triple >> 16) & 255);
    if (c2 !== undefined) out.push((triple >> 8) & 255);
    if (c3 !== undefined) out.push(triple & 255);
  }
  return Uint8Array.from(out);
}

function fnv1a16(bytes: Uint8Array, len: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < len; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ((h >>> 16) ^ (h & 0xffff)) & 0xffff;
}

function orderedAllelePairs(g: TreeGenome): AllelePair[] {
  return [
    g.architecture.stems,
    g.architecture.leader,
    g.architecture.branchAngle,
    g.architecture.branchAngleSpread,
    g.architecture.scaffolds,
    g.architecture.fork,
    g.architecture.forkShare,
    g.architecture.forkSpread,
    g.architecture.forkStems,
    g.architecture.whorl,
    g.architecture.whorlsPerMetre,
    g.architecture.branchiness,
    g.crown.height,
    g.crown.crownRadiusRatio,
    g.crown.crownBaseRatio,
    g.crown.crownPeak,
    g.crown.crownRound,
    g.crown.lobes,
    g.crown.foliageDepth,
    g.crown.openness,
    g.crown.pads,
    g.crown.clusters,
    g.crown.canopyLift,
    g.tropism.bend,
    g.tropism.weep,
    g.tropism.limbCurve,
    g.tropism.limbCurveBack,
    g.tropism.crooked,
    g.tropism.zigzag,
    g.tropism.lean,
    g.tropism.buttress,
    g.tropism.stiffness,
    g.tropism.trunkSlenderness,
    g.foliageBark.clumpSize,
    g.foliageBark.clumpSpread,
    g.foliageBark.leafHue,
    g.foliageBark.leafSat,
    g.foliageBark.leafLight,
    g.foliageBark.barkR,
    g.foliageBark.barkG,
    g.foliageBark.barkB,
    g.foliageBark.barkPale,
    g.foliageBark.leafVariation,
    g.foliageBark.treeVariation,
    g.phenologyVigour.throughR,
    g.phenologyVigour.throughG,
    g.phenologyVigour.throughB,
    g.phenologyVigour.sprayHang,
    g.phenologyVigour.shed,
    g.phenologyVigour.vigour,
  ];
}

const ALLELE_COUNT = 50;
const HEADER_BYTES = 11;
const PAYLOAD_BYTES = HEADER_BYTES + ALLELE_COUNT * 2 + 2;

/** Encode a `TreeGenome` into a shareable `DNA1-...` string with FNV-1a checksum. */
export function encodeDna(g: TreeGenome): string {
  const bytes = new Uint8Array(PAYLOAD_BYTES);
  const barkIdx = Math.max(0, BARK_SETS.findIndex((b) => b.id === g.foliageBark.barkId));
  const leavesIdx = Math.max(0, LEAF_SETS.findIndex((l) => l.id === g.foliageBark.leavesId));
  const sprayIdx = Math.max(0, SPRAY_KINDS.indexOf(g.foliageBark.spray));

  bytes[0] = 1;
  bytes[1] = clamp(g.generation, 0, 255);
  bytes[2] = (g.seed >> 8) & 255;
  bytes[3] = g.seed & 255;
  bytes[4] = Math.max(0, ARCH_LIST.indexOf(g.architecture.architecture));
  bytes[5] = Math.max(0, SHAPE_LIST.indexOf(g.crown.shape));
  bytes[6] = Math.max(0, LEAF_KIND_ROWS.indexOf(g.foliageBark.leafKind));
  bytes[7] = (Math.max(0, PHYLLO_LIST.indexOf(g.architecture.phyllotaxis)) << 2) | Math.max(0, PALM_LEAF_LIST.indexOf(g.architecture.palmLeaf));
  // The lower nibble encodes phyllotaxis and palm shape. Older DNA1 codes have bit 4 clear.
  if (g.phenologyVigour.shootFlushes === "multiple") bytes[7] |= 0x10;
  bytes[8] = barkIdx & 255;
  bytes[9] = leavesIdx & 255;
  bytes[10] = sprayIdx & 255;

  const pairs = orderedAllelePairs(g);
  for (let i = 0; i < pairs.length; i++) {
    bytes[HEADER_BYTES + i * 2] = Math.round(clamp01(pairs[i][0]) * 255);
    bytes[HEADER_BYTES + i * 2 + 1] = Math.round(clamp01(pairs[i][1]) * 255);
  }

  const csum = fnv1a16(bytes, PAYLOAD_BYTES - 2);
  bytes[PAYLOAD_BYTES - 2] = (csum >> 8) & 255;
  bytes[PAYLOAD_BYTES - 1] = csum & 255;
  return `DNA1-${toBase64Url(bytes)}`;
}

/** Decode and verify a `DNA1-...` string back into a `TreeGenome`. */
export function decodeDna(code: string): TreeGenome {
  const clean = code.trim();
  if (!clean.startsWith("DNA1-")) throw new Error("DNA string must start with DNA1-");
  const bytes = fromBase64Url(clean.slice(5));
  if (bytes.length !== PAYLOAD_BYTES || bytes[0] !== 1) {
    throw new Error(`Unsupported or corrupted DNA payload (length ${bytes.length}, expected ${PAYLOAD_BYTES})`);
  }
  const expected = fnv1a16(bytes, PAYLOAD_BYTES - 2);
  const actual = (bytes[PAYLOAD_BYTES - 2] << 8) | bytes[PAYLOAD_BYTES - 1];
  if (expected !== actual) {
    throw new Error("DNA checksum mismatch (corrupted cultivar code)");
  }

  const pairAt = (idx: number): AllelePair => [
    bytes[HEADER_BYTES + idx * 2] / 255,
    bytes[HEADER_BYTES + idx * 2 + 1] / 255,
  ];
  const arch = ARCH_LIST[bytes[4]] ?? "broadleaf";
  const shape = SHAPE_LIST[bytes[5]] ?? "hemispherical";
  const leafKind = LEAF_KIND_ROWS[bytes[6]] ?? "broad";
  const phyllo = PHYLLO_LIST[(bytes[7] >> 2) & 3] ?? "spiral";
  const palmLeaf = PALM_LEAF_LIST[bytes[7] & 3] ?? "feather";
  const barkId = BARK_SETS[bytes[8]]?.id ?? BARK_SETS[0].id;
  const leavesId = LEAF_SETS[bytes[9]]?.id ?? LEAF_SETS[0].id;
  const spray = SPRAY_KINDS[bytes[10]] ?? "alternate";

  return {
    version: 1,
    generation: bytes[1],
    seed: ((bytes[2] << 8) | bytes[3]) || 1,
    architecture: {
      architecture: arch,
      phyllotaxis: phyllo,
      palmLeaf,
      stems: pairAt(0),
      leader: pairAt(1),
      branchAngle: pairAt(2),
      branchAngleSpread: pairAt(3),
      scaffolds: pairAt(4),
      fork: pairAt(5),
      forkShare: pairAt(6),
      forkSpread: pairAt(7),
      forkStems: pairAt(8),
      whorl: pairAt(9),
      whorlsPerMetre: pairAt(10),
      branchiness: pairAt(11),
    },
    crown: {
      shape,
      height: pairAt(12),
      crownRadiusRatio: pairAt(13),
      crownBaseRatio: pairAt(14),
      crownPeak: pairAt(15),
      crownRound: pairAt(16),
      lobes: pairAt(17),
      foliageDepth: pairAt(18),
      openness: pairAt(19),
      pads: pairAt(20),
      clusters: pairAt(21),
      canopyLift: pairAt(22),
    },
    tropism: {
      bend: pairAt(23),
      weep: pairAt(24),
      limbCurve: pairAt(25),
      limbCurveBack: pairAt(26),
      crooked: pairAt(27),
      zigzag: pairAt(28),
      lean: pairAt(29),
      buttress: pairAt(30),
      stiffness: pairAt(31),
      trunkSlenderness: pairAt(32),
    },
    foliageBark: {
      leafKind,
      barkId,
      leavesId,
      spray,
      clumpSize: pairAt(33),
      clumpSpread: pairAt(34),
      leafHue: pairAt(35),
      leafSat: pairAt(36),
      leafLight: pairAt(37),
      barkR: pairAt(38),
      barkG: pairAt(39),
      barkB: pairAt(40),
      barkPale: pairAt(41),
      leafVariation: pairAt(42),
      treeVariation: pairAt(43),
    },
    phenologyVigour: {
      throughR: pairAt(44),
      throughG: pairAt(45),
      throughB: pairAt(46),
      sprayHang: pairAt(47),
      shed: pairAt(48),
      vigour: pairAt(49),
      shootFlushes: (bytes[7] & 0x10) ? "multiple" : "single",
    },
  };
}
