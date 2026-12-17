// Cambium developmental DNA: true biological genotype encoding meristem rules,
// hormone transport (auxin / Borchert-Honda), tropisms, wood biomechanics,
// shade self-pruning, and 3D twig morphology.
//
// Plain TypeScript + Math (no `three` dependency) so Node tests & workers run directly.

import { habitAt } from "../age.ts";
import { type TreeSpecies } from "../species.ts";
import { type Stand, closedness } from "../stand.ts";
import { type TreeSize, crownOutline } from "../tree.ts";
import { scanLookOf } from "../scans.ts";
import { Random, hashSeed } from "../random.ts";

export type CambiumPhyllotaxis = "spiral" | "opposite" | "distichous" | "whorled";

export type TwigForm =
  | "broad-lobed"
  | "broad-ovate"
  | "broad-palmate"
  | "pendulous-lance"
  | "pine-tuft"
  | "conifer-comb"
  | "scale-pad"
  | "shrub-sprig";

export interface CambiumDna {
  name: string;
  latin?: string;
  isMonocotPalm?: boolean;
  matureHeight: number;
  matureYears: number;

  // Locus 1: Meristem & Phyllotaxis
  phyllotaxis: CambiumPhyllotaxis;
  divergenceDeg: number;
  budsPerNode: number;
  interwhorlRate: number;
  internodeLen: number;
  basalShootRate: number;

  // Locus 2: Hormones, Resource Allocation & Hydraulics
  apicalDominance: number;
  auxinDecay: number;
  favorBright: number;
  branchingLoss: number;
  sympodialRate: number;
  reiterationRate: number;
  lateralExtension: number;
  hydraulicResistance: number;

  // Locus 3: Tropisms & Structural Habit
  phototropism: number;
  leaderGravitropism: number;
  lateralPlagiotropism: number;
  branchAngleDeg: number;
  branchAngleSpread: number;
  gnarl: number;

  // Locus 4: Wood Biomechanics & Thickening
  pipeExponent: number;
  tipRadiusMm: number;
  woodStiffness: number;
  orderStiffnessDecay: number;
  reactionWood: number;
  rootFlare: number;

  // Locus 5: Ontogeny, Dimorphic Habit, Senescence & Twig Look
  juvenileApical: number;
  crownBreakFrac: number;
  lowerLimbAngleDeg: number;
  curtainOrder: number;
  curtainLength: number;
  subCrownClumping: number;
  shadeTolerance: number;
  stubRetentionYears: number;
  foliageRetentionYears: number;
  foliageDensity: number;
  twigForm: TwigForm;
  sprayHang: number;
  leafScaleCm: number;
  leafDroop: number;
  leafColor: string;
  barkColor: string;
  barkPale: number;
  throughTint: [number, number, number];
  scanSpecies?: string;

  // Locus 6: Whole-Crown Developmental Patterning
  basalStems: number;
  basitony: number;
  roofFlattening: number;
  undersideLift: number;
  trunkLeanDeg: number;
  elbowRun: number;
  ethyleneSensitivity: number;
  thigmoThickening: number;
  /** Target spacing between primary lateral buds, as a fraction of mature height. Defaults to zero. */
  scaffoldSpacing?: number;
  /** Clear lower stem length as a fraction of mature height; zero preserves legacy growth. */
  clearStemFraction?: number;
  /** Preference for a continuing axis and a subordinate daughter at a fork; zero preserves legacy growth. */
  axisPersistence?: number;
  /** Degree of light-driven lateral bud release into unoccupied crown volume. */
  gapColonization?: number;
  /** Preferred arc length to the first fork of a primary side axis, as a fraction of mature height. Zero retains the usual schedule. */
  scaffoldForkRun?: number;
  /** Target minimum smaller/larger radius at mature bough junctions. Zero disables reinforcement. */
  scaffoldDaughterRatio?: number;
  /** Earlier crownward side buds. On planned scaffolds this sets the density of laterals along open boughs. */
  scaffoldSideBranching?: number;
  /** Retention of low boughs whose daughters carry live foliage into the lower crown. Zero uses ordinary vault pruning. */
  crownSupportRetention?: number;
  /** How strongly early scaffold daughters rise into open space on their side of the crown. */
  scaffoldDaughterRise?: number;
  /** Number of woody forks to reserve across the crown. Zero uses ordinary scaffold growth. */
  scaffoldPlanForks?: number;
  /** Primary boughs in a plan, or competing leader buds at a shared crown break. Zero uses natural counts. */
  scaffoldPlanBoughs?: number;
  /** Fractional bias toward outward extension before the planned boughs turn upward. */
  scaffoldSweep?: number;
  /** Pitch of co-dominant leaders from a shared fork. Zero retains staggered primary boughs. */
  scaffoldLeaderRise?: number;
  /** Reinforcement and bending of major boughs under the crown they carry. */
  scaffoldLoadResponse?: number;
  /** Upper limit in metres on the height used to size a planned crown. Zero follows total height. */
  scaffoldCrownLimit?: number;
  /** Breast-height diameter as a fraction of fitted height. Zero keeps the original size fit. */
  stemDiameterRatio?: number;
  /** Strength of local changes of direction in established wood, from zero to one. */
  woodCrook?: number;
  /** Extra terminal bud branching on non-curtain shoots, from zero to one. */
  fineBranching?: number;
  /** Release of upward shoots from exposed lower boughs, from zero to one. */
  dorsalBranching?: number;
  /** Extra reach of native foliage sprays in unoccupied space. Zero preserves the original shoots. */
  sprayFill?: number;
  /** Budget for buds competing for lit openings within the live crown. Zero disables the flush. */
  crownRecruitment?: number;
  /** Directional response of nearby sprays to a common light opening, from zero to one. */
  shootCohesion?: number;
  /** Turn lateral shoots into open space above and below crowded branches. */
  shootGapResponse?: number;
  /** Shorten sheltered interior shoots while preserving the lit crown edge. */
  innerShootReduction?: number;
  /** Coordinate related shoots around light openings across annual flushes (0..1). */
  boughCoordination?: number;
  /** Accumulate and recover from multi-season shade before shedding laterals (0..1). */
  shadeResponse?: number;
  /** Height (m) at the midpoint of the change from a single axis to planned leaders. Zero disables it. */
  leaderReleaseHeight?: number;
  /** Fraction of structural tips that subdivide into fans of fine wood before leafing (0..1). */
  terminalFan?: number;
  /** Scale terminal internodes and foliage down with the available growing space (0..1). */
  sprayCompactness?: number;
  /** Vertical separation of outer crown layers on a planned scaffold (0..1). */
  crownLayerDepth?: number;
  /** Persistent displacement of the scaffold fork as the axis develops (0..1). */
  stemDrift?: number;
  /** Strength of the size response of the trunk diameter ratio around leader release (0..1). */
  stemMaturation?: number;
  /** How strongly related branches share a crown sector and growing height (0..1). */
  crownLobing?: number;
  /** Keep a distinct layer of spreading lower boughs on older leaders (0..1). */
  lowerBoughRetention?: number;
  /** Minimum height fraction for temporary branches on the young central axis (0..0.65). */
  juvenileCrownBase?: number;
  /** Spread juvenile buds along the axis according to phyllotaxis instead of sharing a ring (0..1). */
  juvenileStagger?: number;
  /** Extra lateral reach gained as the young axis approaches leader release (0..1). */
  juvenileSpread?: number;
  /** Reduce the diameter ratio before leader release (0..1). */
  juvenileSlenderness?: number;
  /** Strength of broad changes in heading on planned branches after leader release (0..1). */
  branchBend?: number;
  /** Distance between bends relative to crown size, from tight to sweeping (0..1). */
  bendScale?: number;
  /** How closely a daughter continues the bending pattern at its fork (0..1). */
  bendInheritance?: number;
  /** Strength of shorter turns superimposed on broad bends (0..1). */
  fineBend?: number;
  /** Stagger major limbs along a continuing axis after leader release (0..1). */
  leaderSuccession?: number;
  /** Bias each recursive fork toward a stronger, longer-lived daughter (0..1). */
  forkAsymmetry?: number;
  /** Replace periodic bends with local turns at junctions and between runs (0..1). */
  junctionResponse?: number;
  /** Additional stem thickening after leader release, relative to height (0..1). */
  lateGirth?: number;
  /** Recruit rising, forked laterals in gaps above the retained boughs (0..1). */
  secondaryBranching?: number;
  /** Narrow distal wood with remaining supported length (0..1). */
  axisTaper?: number;
  /** Fraction of eligible side families that develop from live tips each flush (0..1). */
  liveLaterals?: number;
  /** Steer live laterals around obstacles and competing wood (0..1). */
  lateralClearance?: number;
  /** Weigh available light when choosing a live lateral's heading (0..1). */
  lateralLight?: number;
  /** Grow scaffold rings from live pipe demand and carried load (0..1). */
  supportTaper?: number;
  /** Retain axis direction and grow load-driven rings from trunk through branches (0..1). */
  growthMemory?: number;
}

export const TWIG_FORMS: readonly TwigForm[] = [
  "broad-lobed",
  "broad-ovate",
  "broad-palmate",
  "pendulous-lance",
  "pine-tuft",
  "conifer-comb",
  "scale-pad",
  "shrub-sprig",
];

const PHYLLO_LIST: readonly CambiumPhyllotaxis[] = ["spiral", "opposite", "distichous", "whorled"];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

type ResolvedCambiumDna = CambiumDna & Required<Pick<CambiumDna,
  "scaffoldSpacing" | "clearStemFraction" | "axisPersistence" | "gapColonization" | "scaffoldForkRun" | "scaffoldDaughterRatio" |
  "scaffoldSideBranching" | "crownSupportRetention" | "scaffoldDaughterRise" | "scaffoldPlanForks" | "scaffoldPlanBoughs" | "scaffoldSweep" | "scaffoldLeaderRise" | "scaffoldLoadResponse" | "scaffoldCrownLimit" |
  "stemDiameterRatio" | "woodCrook" | "fineBranching" | "dorsalBranching" | "sprayFill" | "crownRecruitment" | "shootCohesion" | "shootGapResponse" | "innerShootReduction" | "boughCoordination" | "shadeResponse" | "leaderReleaseHeight" | "terminalFan" | "sprayCompactness" | "crownLayerDepth" | "stemDrift" | "stemMaturation" | "crownLobing" | "lowerBoughRetention" | "juvenileCrownBase" | "juvenileStagger" | "juvenileSpread" | "juvenileSlenderness" |
  "branchBend" | "bendScale" | "bendInheritance" | "fineBend" |
  "leaderSuccession" | "forkAsymmetry" | "junctionResponse" | "lateGirth" | "secondaryBranching" | "axisTaper" | "liveLaterals" | "lateralClearance" | "lateralLight" | "supportTaper" | "growthMemory"
>>;

export function clampDna(d: CambiumDna): ResolvedCambiumDna {
  return {
    ...d,
    matureHeight: clamp(d.matureHeight, 0.8, 60),
    matureYears: Math.round(clamp(d.matureYears, 6, 60)),
    divergenceDeg: clamp(d.divergenceDeg, 60, 180),
    budsPerNode: Math.round(clamp(d.budsPerNode, 1, 8)),
    interwhorlRate: clamp(d.interwhorlRate, 0, 1),
    internodeLen: clamp(d.internodeLen, 0.12, 0.72),
    basalShootRate: clamp(d.basalShootRate, 0, 1),
    apicalDominance: clamp(d.apicalDominance, 0.05, 0.99),
    auxinDecay: clamp(d.auxinDecay, 0, 1),
    favorBright: clamp(d.favorBright, 0, 1),
    branchingLoss: clamp(d.branchingLoss, 0, 0.95),
    sympodialRate: clamp(d.sympodialRate, 0, 0.95),
    reiterationRate: clamp(d.reiterationRate, 0, 1),
    lateralExtension: clamp(d.lateralExtension ?? 0.82, 0.15, 1.5),
    hydraulicResistance: clamp(d.hydraulicResistance ?? 1.0, 0.55, 4.0),
    phototropism: clamp(d.phototropism, 0, 1),
    leaderGravitropism: clamp(d.leaderGravitropism, -0.4, 1),
    lateralPlagiotropism: clamp(d.lateralPlagiotropism, 0, 1),
    branchAngleDeg: clamp(d.branchAngleDeg, 16, 112),
    branchAngleSpread: clamp(d.branchAngleSpread, 2, 28),
    gnarl: clamp(d.gnarl, 0, 1),
    pipeExponent: clamp(d.pipeExponent, 1.92, 2.65),
    tipRadiusMm: clamp(d.tipRadiusMm, 2.0, 8.5),
    woodStiffness: clamp(d.woodStiffness, 0.03, 1.0),
    orderStiffnessDecay: clamp(d.orderStiffnessDecay ?? 0.72, 0.15, 1.0),
    reactionWood: clamp(d.reactionWood, 0, 1),
    rootFlare: clamp(d.rootFlare, 0, 1),
    juvenileApical: clamp(d.juvenileApical ?? d.apicalDominance, 0.08, 0.99),
    crownBreakFrac: clamp(d.crownBreakFrac ?? 0.35, 0.08, 0.96),
    lowerLimbAngleDeg: clamp(d.lowerLimbAngleDeg ?? d.branchAngleDeg + 14, 20, 118),
    curtainOrder: Math.round(clamp(d.curtainOrder ?? 9, 1, 9)),
    curtainLength: clamp(d.curtainLength ?? 0, 0, 2.0),
    subCrownClumping: clamp(d.subCrownClumping ?? 0.25, 0, 1),
    shadeTolerance: clamp(d.shadeTolerance, 0.05, 0.95),
    stubRetentionYears: Math.round(clamp(d.stubRetentionYears, 0, 10)),
    foliageRetentionYears: Math.round(clamp(d.foliageRetentionYears, 1, 7)),
    foliageDensity: clamp(d.foliageDensity ?? 1.0, 0.25, 1.8),
    sprayHang: clamp(d.sprayHang, 0, 1),
    leafScaleCm: clamp(d.leafScaleCm, 1.5, 36),
    leafDroop: clamp(d.leafDroop, 0, 1),
    barkPale: clamp(d.barkPale, 0, 1),
    throughTint: [clamp(d.throughTint[0], 0.1, 1.5), clamp(d.throughTint[1], 0.1, 1.5), clamp(d.throughTint[2], 0.1, 1.5)],
    basalStems: Math.round(clamp(d.basalStems ?? 1, 1, 16)),
    basitony: clamp(d.basitony ?? 0, 0, 1),
    roofFlattening: clamp(d.roofFlattening ?? 0.15, 0, 1),
    undersideLift: clamp(d.undersideLift ?? 0.10, 0, 1),
    trunkLeanDeg: clamp(d.trunkLeanDeg ?? 0, 0, 35),
    elbowRun: clamp(d.elbowRun ?? 0, 0, 2.5),
    ethyleneSensitivity: clamp(d.ethyleneSensitivity ?? 0.45, 0, 1),
    thigmoThickening: clamp(d.thigmoThickening ?? 0.42, 0, 1),
    scaffoldSpacing: clamp(d.scaffoldSpacing ?? 0, 0, 0.10),
    clearStemFraction: clamp(d.clearStemFraction ?? 0, 0, 0.70),
    axisPersistence: clamp(d.axisPersistence ?? 0, 0, 1),
    gapColonization: clamp(d.gapColonization ?? 0, 0, 1),
    scaffoldForkRun: clamp(d.scaffoldForkRun ?? 0, 0, 0.24),
    scaffoldDaughterRatio: clamp(d.scaffoldDaughterRatio ?? 0, 0, 0.96),
    scaffoldSideBranching: clamp(d.scaffoldSideBranching ?? 0, 0, 1),
    crownSupportRetention: clamp(d.crownSupportRetention ?? 0, 0, 1),
    scaffoldDaughterRise: clamp(d.scaffoldDaughterRise ?? 0, 0, 1),
    stemDiameterRatio: Number.isFinite(d.stemDiameterRatio) ? clamp(d.stemDiameterRatio!, 0, 0.18) : 0,
    boughCoordination: Number.isFinite(d.boughCoordination) ? clamp(d.boughCoordination!, 0, 1) : 0,
    leaderReleaseHeight: Number.isFinite(d.leaderReleaseHeight) ? clamp(d.leaderReleaseHeight!, 0, 60) : 0,
    terminalFan: Number.isFinite(d.terminalFan) ? clamp(d.terminalFan!, 0, 1) : 0,
    stemDrift: Number.isFinite(d.stemDrift) ? clamp(d.stemDrift!, 0, 1) : 0,
    stemMaturation: Number.isFinite(d.stemMaturation) ? clamp(d.stemMaturation!, 0, 1) : 0,
    crownLobing: Number.isFinite(d.crownLobing) ? clamp(d.crownLobing!, 0, 1) : 0,
    juvenileCrownBase: Number.isFinite(d.juvenileCrownBase) ? clamp(d.juvenileCrownBase!, 0, 0.65) : 0,
    juvenileStagger: Number.isFinite(d.juvenileStagger) ? clamp(d.juvenileStagger!, 0, 1) : 0,
    juvenileSpread: Number.isFinite(d.juvenileSpread) ? clamp(d.juvenileSpread!, 0, 1) : 0,
    branchBend: Number.isFinite(d.branchBend) ? clamp(d.branchBend!, 0, 1) : 0,
    bendScale: Number.isFinite(d.bendScale) ? clamp(d.bendScale!, 0, 1) : 0,
    bendInheritance: Number.isFinite(d.bendInheritance) ? clamp(d.bendInheritance!, 0, 1) : 0,
    leaderSuccession: Number.isFinite(d.leaderSuccession) ? clamp(d.leaderSuccession!, 0, 1) : 0,
    forkAsymmetry: Number.isFinite(d.forkAsymmetry) ? clamp(d.forkAsymmetry!, 0, 1) : 0,
    junctionResponse: Number.isFinite(d.junctionResponse) ? clamp(d.junctionResponse!, 0, 1) : 0,
    lateGirth: Number.isFinite(d.lateGirth) ? clamp(d.lateGirth!, 0, 1) : 0,
    secondaryBranching: Number.isFinite(d.secondaryBranching) ? clamp(d.secondaryBranching!, 0, 1) : 0,
    lateralClearance: Number.isFinite(d.lateralClearance) ? clamp(d.lateralClearance!, 0, 1) : 0,
    growthMemory: Number.isFinite(d.growthMemory) ? clamp(d.growthMemory!, 0, 1) : 0,
    supportTaper: Number.isFinite(d.supportTaper) ? clamp(d.supportTaper!, 0, 1) : 0,
    lateralLight: Number.isFinite(d.lateralLight) ? clamp(d.lateralLight!, 0, 1) : 0,
    liveLaterals: Number.isFinite(d.liveLaterals) ? clamp(d.liveLaterals!, 0, 1) : 0,
    axisTaper: Number.isFinite(d.axisTaper) ? clamp(d.axisTaper!, 0, 1) : 0,
    fineBend: Number.isFinite(d.fineBend) ? clamp(d.fineBend!, 0, 1) : 0,
    juvenileSlenderness: Number.isFinite(d.juvenileSlenderness) ? clamp(d.juvenileSlenderness!, 0, 1) : 0,
    lowerBoughRetention: Number.isFinite(d.lowerBoughRetention) ? clamp(d.lowerBoughRetention!, 0, 1) : 0,
    crownLayerDepth: Number.isFinite(d.crownLayerDepth) ? clamp(d.crownLayerDepth!, 0, 1) : 0,
    sprayCompactness: Number.isFinite(d.sprayCompactness) ? clamp(d.sprayCompactness!, 0, 1) : 0,
    shadeResponse: Number.isFinite(d.shadeResponse) ? clamp(d.shadeResponse!, 0, 1) : 0,
    innerShootReduction: Number.isFinite(d.innerShootReduction) ? clamp(d.innerShootReduction!, 0, 1) : 0,
    shootGapResponse: Number.isFinite(d.shootGapResponse) ? clamp(d.shootGapResponse!, 0, 1) : 0,
    shootCohesion: Number.isFinite(d.shootCohesion) ? clamp(d.shootCohesion!, 0, 1) : 0,
    crownRecruitment: Number.isFinite(d.crownRecruitment) ? clamp(d.crownRecruitment!, 0, 1) : 0,
    sprayFill: Number.isFinite(d.sprayFill) ? clamp(d.sprayFill!, 0, 1) : 0,
    dorsalBranching: Number.isFinite(d.dorsalBranching) ? clamp(d.dorsalBranching!, 0, 1) : 0,
    fineBranching: Number.isFinite(d.fineBranching) ? clamp(d.fineBranching!, 0, 1) : 0,
    woodCrook: Number.isFinite(d.woodCrook) ? clamp(d.woodCrook!, 0, 1) : 0,
    scaffoldCrownLimit: Number.isFinite(d.scaffoldCrownLimit) && d.scaffoldCrownLimit! > 0 ? clamp(d.scaffoldCrownLimit!, 0.8, 60) : 0,
    scaffoldLoadResponse: Number.isFinite(d.scaffoldLoadResponse) ? clamp(d.scaffoldLoadResponse!, 0, 1) : 0,
    scaffoldLeaderRise: Number.isFinite(d.scaffoldLeaderRise) ? clamp(d.scaffoldLeaderRise!, 0, 1) : 0,
    scaffoldSweep: Number.isFinite(d.scaffoldSweep) ? clamp(d.scaffoldSweep!, 0, 1) : 0,
    scaffoldPlanForks: Number.isFinite(d.scaffoldPlanForks) ? Math.round(clamp(d.scaffoldPlanForks!, 0, 84)) : 0,
    scaffoldPlanBoughs: Number.isFinite(d.scaffoldPlanBoughs) && d.scaffoldPlanBoughs! > 0 ? Math.round(clamp(d.scaffoldPlanBoughs!, 2, 10)) : 0,
  };
}

const STEM_DEFAULTS = {
  scaffoldSpacing: 0, clearStemFraction: 0, axisPersistence: 0, gapColonization: 0,
  scaffoldForkRun: 0, scaffoldDaughterRatio: 0, scaffoldSideBranching: 0, crownSupportRetention: 0, scaffoldDaughterRise: 0,
  scaffoldPlanForks: 0, scaffoldPlanBoughs: 0, scaffoldSweep: 0, scaffoldLeaderRise: 0, scaffoldLoadResponse: 0, scaffoldCrownLimit: 0,
  stemDrift: 0, stemMaturation: 0, crownLobing: 0, lowerBoughRetention: 0,
  juvenileCrownBase: 0, juvenileStagger: 0, juvenileSpread: 0, juvenileSlenderness: 0,
  leaderSuccession: 0, forkAsymmetry: 0, junctionResponse: 0, lateGirth: 0, secondaryBranching: 0, axisTaper: 0, liveLaterals: 0, lateralClearance: 0, lateralLight: 0, supportTaper: 0, growthMemory: 0,
  branchBend: 0, bendScale: 0, bendInheritance: 0, fineBend: 0,
  stemDiameterRatio: 0, woodCrook: 0, fineBranching: 0, dorsalBranching: 0, sprayFill: 0, crownRecruitment: 0, shootCohesion: 0, shootGapResponse: 0, innerShootReduction: 0, boughCoordination: 0, leaderReleaseHeight: 0, terminalFan: 0, sprayCompactness: 0, crownLayerDepth: 0, shadeResponse: 0,
};
const ARCHETYPE_BASES: readonly Omit<CambiumDna, keyof typeof STEM_DEFAULTS>[] = [
  {
    name: "Pedunculate Oak",
    latin: "Quercus robur",
    matureHeight: 22.5,
    matureYears: 34,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.42,
    internodeLen: 0.52,
    basalShootRate: 0.08,
    apicalDominance: 0.50,
    auxinDecay: 0.68,
    favorBright: 0.64,
    branchingLoss: 0.16,
    sympodialRate: 0.56,
    reiterationRate: 0.56,
    lateralExtension: 0.78,
    hydraulicResistance: 1.32,
    phototropism: 0.64,
    leaderGravitropism: 0.74,
    lateralPlagiotropism: 0.32,
    branchAngleDeg: 50,
    branchAngleSpread: 16,
    gnarl: 0.66,
    pipeExponent: 2.08,
    tipRadiusMm: 4.9,
    woodStiffness: 0.64,
    orderStiffnessDecay: 0.72,
    reactionWood: 0.62,
    rootFlare: 0.78,
    juvenileApical: 0.82,
    crownBreakFrac: 0.28,
    lowerLimbAngleDeg: 84,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.74,
    shadeTolerance: 0.42,
    stubRetentionYears: 4,
    foliageRetentionYears: 3,
    foliageDensity: 1.38,
    twigForm: "broad-lobed",
    sprayHang: 0.08,
    leafScaleCm: 12.5,
    leafDroop: 0.18,
    leafColor: "#35591f",
    barkColor: "#756c60",
    barkPale: 0.05,
    throughTint: [0.78, 0.96, 0.38],
    scanSpecies: "Oak",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.12,
    undersideLift: 0.14,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.48,
    thigmoThickening: 0.52,
  },
  {
    name: "Scots Pine",
    latin: "Pinus sylvestris",
    matureHeight: 21,
    matureYears: 34,
    phyllotaxis: "whorled",
    divergenceDeg: 137.5,
    budsPerNode: 4,
    interwhorlRate: 0.16,
    internodeLen: 0.48,
    basalShootRate: 0,
    apicalDominance: 0.38,
    auxinDecay: 0.78,
    favorBright: 0.76,
    branchingLoss: 0.20,
    sympodialRate: 0.56,
    reiterationRate: 0.32,
    lateralExtension: 0.88,
    hydraulicResistance: 1.28,
    phototropism: 0.56,
    leaderGravitropism: 0.72,
    lateralPlagiotropism: 0.68,
    branchAngleDeg: 64,
    branchAngleSpread: 15,
    gnarl: 0.68,
    pipeExponent: 2.16,
    tipRadiusMm: 5.2,
    woodStiffness: 0.66,
    orderStiffnessDecay: 0.78,
    reactionWood: 0.34,
    rootFlare: 0.35,
    juvenileApical: 0.90,
    crownBreakFrac: 0.48,
    lowerLimbAngleDeg: 84,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.68,
    shadeTolerance: 0.16,
    stubRetentionYears: 5,
    foliageRetentionYears: 3,
    foliageDensity: 0.96,
    twigForm: "pine-tuft",
    sprayHang: 0.04,
    leafScaleCm: 7.5,
    leafDroop: 0.08,
    leafColor: "#4c743e",
    barkColor: "#825942",
    barkPale: 0.84,
    throughTint: [0.84, 1.04, 0.44],
    scanSpecies: "Scots pine",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.68,
    undersideLift: 0.42,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.72,
    thigmoThickening: 0.74,
  },
  {
    name: "Norway Spruce",
    latin: "Picea abies",
    matureHeight: 24,
    matureYears: 34,
    phyllotaxis: "whorled",
    divergenceDeg: 137.5,
    budsPerNode: 5,
    interwhorlRate: 0.05,
    internodeLen: 0.52,
    basalShootRate: 0,
    apicalDominance: 0.88,
    auxinDecay: 0.22,
    favorBright: 0.56,
    branchingLoss: 0.24,
    sympodialRate: 0.03,
    reiterationRate: 0.04,
    lateralExtension: 0.44,
    hydraulicResistance: 2.38,
    phototropism: 0.32,
    leaderGravitropism: 0.96,
    lateralPlagiotropism: 0.88,
    branchAngleDeg: 86,
    branchAngleSpread: 10,
    gnarl: 0.08,
    pipeExponent: 2.26,
    tipRadiusMm: 3.8,
    woodStiffness: 0.64,
    orderStiffnessDecay: 0.90,
    reactionWood: 0.74,
    rootFlare: 0.44,
    juvenileApical: 0.94,
    crownBreakFrac: 0.92,
    lowerLimbAngleDeg: 102,
    curtainOrder: 2,
    curtainLength: 0.45,
    subCrownClumping: 0.18,
    shadeTolerance: 0.86,
    stubRetentionYears: 4,
    foliageRetentionYears: 6,
    foliageDensity: 1.34,
    twigForm: "conifer-comb",
    sprayHang: 0.72,
    leafScaleCm: 3.4,
    leafDroop: 0.24,
    leafColor: "#385e34",
    barkColor: "#635247",
    barkPale: 0.05,
    throughTint: [0.64, 0.90, 0.38],
    scanSpecies: "Spruce",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.04,
    undersideLift: 0.02,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.52,
    thigmoThickening: 0.58,
  },
  {
    name: "Silver Birch",
    latin: "Betula pendula",
    matureHeight: 19,
    matureYears: 30,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 1,
    interwhorlRate: 0.55,
    internodeLen: 0.45,
    basalShootRate: 0.42,
    apicalDominance: 0.56,
    auxinDecay: 0.48,
    favorBright: 0.64,
    branchingLoss: 0.20,
    sympodialRate: 0.48,
    reiterationRate: 0.28,
    lateralExtension: 0.94,
    hydraulicResistance: 1.18,
    phototropism: 0.58,
    leaderGravitropism: 0.80,
    lateralPlagiotropism: 0.18,
    branchAngleDeg: 42,
    branchAngleSpread: 12,
    gnarl: 0.28,
    pipeExponent: 2.18,
    tipRadiusMm: 2.8,
    woodStiffness: 0.62,
    orderStiffnessDecay: 0.48,
    reactionWood: 0.48,
    rootFlare: 0.28,
    juvenileApical: 0.84,
    crownBreakFrac: 0.38,
    lowerLimbAngleDeg: 56,
    curtainOrder: 4,
    curtainLength: 0.95,
    subCrownClumping: 0.22,
    shadeTolerance: 0.24,
    stubRetentionYears: 1,
    foliageRetentionYears: 3,
    foliageDensity: 1.08,
    twigForm: "broad-ovate",
    sprayHang: 0.62,
    leafScaleCm: 5.5,
    leafDroop: 0.52,
    leafColor: "#6e983a",
    barkColor: "#e2ded5",
    barkPale: 0.88,
    throughTint: [0.95, 1.1, 0.48],
    scanSpecies: "Silver birch",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.08,
    undersideLift: 0.16,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.50,
    thigmoThickening: 0.44,
  },
  {
    name: "Weeping Willow",
    latin: "Salix × sepulcralis",
    matureHeight: 17,
    matureYears: 28,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.48,
    internodeLen: 0.48,
    basalShootRate: 0.14,
    apicalDominance: 0.44,
    auxinDecay: 0.56,
    favorBright: 0.60,
    branchingLoss: 0.16,
    sympodialRate: 0.56,
    reiterationRate: 0.54,
    lateralExtension: 1.06,
    hydraulicResistance: 1.10,
    phototropism: 0.52,
    leaderGravitropism: 0.72,
    lateralPlagiotropism: 0.26,
    branchAngleDeg: 58,
    branchAngleSpread: 14,
    gnarl: 0.38,
    pipeExponent: 2.08,
    tipRadiusMm: 3.4,
    woodStiffness: 0.68,
    orderStiffnessDecay: 0.32,
    reactionWood: 0.48,
    rootFlare: 0.52,
    juvenileApical: 0.72,
    crownBreakFrac: 0.27,
    lowerLimbAngleDeg: 82,
    curtainOrder: 4,
    curtainLength: 1.85,
    subCrownClumping: 0.18,
    shadeTolerance: 0.38,
    stubRetentionYears: 1,
    foliageRetentionYears: 3,
    foliageDensity: 1.56,
    twigForm: "pendulous-lance",
    sprayHang: 0.92,
    leafScaleCm: 12,
    leafDroop: 0.84,
    leafColor: "#cde344",
    barkColor: "#6e6455",
    barkPale: 0.08,
    throughTint: [1.24, 1.32, 0.44],
    scanSpecies: "Weeping willow",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.12,
    undersideLift: 0.06,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.34,
    thigmoThickening: 0.30,
  },
  {
    name: "Stone Pine",
    latin: "Pinus pinea",
    matureHeight: 20,
    matureYears: 34,
    phyllotaxis: "whorled",
    divergenceDeg: 137.5,
    budsPerNode: 4,
    interwhorlRate: 0.30,
    internodeLen: 0.44,
    basalShootRate: 0,
    apicalDominance: 0.30,
    auxinDecay: 0.82,
    favorBright: 0.80,
    branchingLoss: 0.08,
    sympodialRate: 0.68,
    reiterationRate: 0.50,
    lateralExtension: 1.12,
    hydraulicResistance: 1.18,
    phototropism: 0.62,
    leaderGravitropism: 0.64,
    lateralPlagiotropism: 0.52,
    branchAngleDeg: 54,
    branchAngleSpread: 12,
    gnarl: 0.42,
    pipeExponent: 2.22,
    tipRadiusMm: 5.8,
    woodStiffness: 0.66,
    orderStiffnessDecay: 0.80,
    reactionWood: 0.62,
    rootFlare: 0.38,
    juvenileApical: 0.88,
    crownBreakFrac: 0.42,
    lowerLimbAngleDeg: 72,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.54,
    shadeTolerance: 0.34,
    stubRetentionYears: 1,
    foliageRetentionYears: 4,
    foliageDensity: 1.36,
    twigForm: "pine-tuft",
    sprayHang: 0,
    leafScaleCm: 11,
    leafDroop: 0.06,
    leafColor: "#486b3c",
    barkColor: "#855b47",
    barkPale: 0.28,
    throughTint: [0.76, 0.94, 0.42],
    scanSpecies: "Stone pine",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.86,
    undersideLift: 0.68,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.74,
    thigmoThickening: 0.76,
  },
  {
    name: "European Beech",
    latin: "Fagus sylvatica",
    matureHeight: 22.6,
    matureYears: 34,
    phyllotaxis: "distichous",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.48,
    internodeLen: 0.48,
    basalShootRate: 0.05,
    apicalDominance: 0.46,
    auxinDecay: 0.58,
    favorBright: 0.62,
    branchingLoss: 0.18,
    sympodialRate: 0.52,
    reiterationRate: 0.44,
    lateralExtension: 0.86,
    hydraulicResistance: 1.26,
    phototropism: 0.52,
    leaderGravitropism: 0.72,
    lateralPlagiotropism: 0.40,
    branchAngleDeg: 54,
    branchAngleSpread: 12,
    gnarl: 0.30,
    pipeExponent: 2.08,
    tipRadiusMm: 4.3,
    woodStiffness: 0.66,
    orderStiffnessDecay: 0.74,
    reactionWood: 0.58,
    rootFlare: 0.62,
    juvenileApical: 0.84,
    crownBreakFrac: 0.25,
    lowerLimbAngleDeg: 88,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.62,
    shadeTolerance: 0.84,
    stubRetentionYears: 1,
    foliageRetentionYears: 2,
    foliageDensity: 1.32,
    twigForm: "broad-ovate",
    sprayHang: 0.1,
    leafScaleCm: 10.0,
    leafDroop: 0.14,
    leafColor: "#385e21",
    barkColor: "#827f7a",
    barkPale: 0.22,
    throughTint: [0.92, 1.08, 0.4],
    scanSpecies: "Beech",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.14,
    undersideLift: 0.24,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.44,
    thigmoThickening: 0.48,
  },
  {
    name: "Coast Live Oak",
    latin: "Quercus agrifolia",
    matureHeight: 15,
    matureYears: 32,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 1,
    interwhorlRate: 0.35,
    internodeLen: 0.31,
    basalShootRate: 0.26,
    apicalDominance: 0.34,
    auxinDecay: 0.76,
    favorBright: 0.66,
    branchingLoss: 0.22,
    sympodialRate: 0.58,
    reiterationRate: 0.55,
    lateralExtension: 0.98,
    hydraulicResistance: 1.16,
    phototropism: 0.58,
    leaderGravitropism: 0.45,
    lateralPlagiotropism: 0.38,
    branchAngleDeg: 62,
    branchAngleSpread: 18,
    gnarl: 0.78,
    pipeExponent: 2.14,
    tipRadiusMm: 4.2,
    woodStiffness: 0.56,
    orderStiffnessDecay: 0.70,
    reactionWood: 0.46,
    rootFlare: 0.62,
    juvenileApical: 0.52,
    crownBreakFrac: 0.22,
    lowerLimbAngleDeg: 86,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.42,
    shadeTolerance: 0.56,
    stubRetentionYears: 3,
    foliageRetentionYears: 3,
    foliageDensity: 1.16,
    twigForm: "broad-lobed",
    sprayHang: 0.12,
    leafScaleCm: 6.2,
    leafDroop: 0.16,
    leafColor: "#496734",
    barkColor: "#6d655b",
    barkPale: 0.05,
    throughTint: [0.76, 0.92, 0.42],
    scanSpecies: "Coast live oak",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.22,
    undersideLift: 0.42,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.70,
    thigmoThickening: 0.74,
  },
  {
    name: "Plane",
    latin: "Platanus × hispanica",
    matureHeight: 23,
    matureYears: 32,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.4,
    internodeLen: 0.46,
    basalShootRate: 0,
    apicalDominance: 0.50,
    auxinDecay: 0.58,
    favorBright: 0.64,
    branchingLoss: 0.20,
    sympodialRate: 0.46,
    reiterationRate: 0.42,
    lateralExtension: 0.92,
    hydraulicResistance: 1.32,
    phototropism: 0.58,
    leaderGravitropism: 0.7,
    lateralPlagiotropism: 0.44,
    branchAngleDeg: 58,
    branchAngleSpread: 16,
    gnarl: 0.32,
    pipeExponent: 2.22,
    tipRadiusMm: 5.0,
    woodStiffness: 0.66,
    orderStiffnessDecay: 0.76,
    reactionWood: 0.56,
    rootFlare: 0.52,
    juvenileApical: 0.74,
    crownBreakFrac: 0.29,
    lowerLimbAngleDeg: 80,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.46,
    shadeTolerance: 0.48,
    stubRetentionYears: 2,
    foliageRetentionYears: 2,
    foliageDensity: 1.12,
    twigForm: "broad-palmate",
    sprayHang: 0.06,
    leafScaleCm: 16,
    leafDroop: 0.22,
    leafColor: "#476b2a",
    barkColor: "#969183",
    barkPale: 0.65,
    throughTint: [0.9, 1.04, 0.46],
    scanSpecies: "Plane",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.16,
    undersideLift: 0.16,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.46,
    thigmoThickening: 0.50,
  },
  {
    name: "Douglas Fir",
    latin: "Pseudotsuga menziesii",
    matureHeight: 36,
    matureYears: 36,
    phyllotaxis: "whorled",
    divergenceDeg: 137.5,
    budsPerNode: 5,
    interwhorlRate: 0.06,
    internodeLen: 0.58,
    basalShootRate: 0,
    apicalDominance: 0.94,
    auxinDecay: 0.2,
    favorBright: 0.56,
    branchingLoss: 0.32,
    sympodialRate: 0.04,
    reiterationRate: 0.06,
    lateralExtension: 0.44,
    hydraulicResistance: 2.18,
    phototropism: 0.3,
    leaderGravitropism: 0.96,
    lateralPlagiotropism: 0.82,
    branchAngleDeg: 78,
    branchAngleSpread: 12,
    gnarl: 0.12,
    pipeExponent: 2.34,
    tipRadiusMm: 4.0,
    woodStiffness: 0.62,
    orderStiffnessDecay: 0.88,
    reactionWood: 0.66,
    rootFlare: 0.54,
    juvenileApical: 0.96,
    crownBreakFrac: 0.90,
    lowerLimbAngleDeg: 96,
    curtainOrder: 2,
    curtainLength: 0.38,
    subCrownClumping: 0.22,
    shadeTolerance: 0.62,
    stubRetentionYears: 5,
    foliageRetentionYears: 4,
    foliageDensity: 1.32,
    twigForm: "conifer-comb",
    sprayHang: 0.22,
    leafScaleCm: 3.6,
    leafDroop: 0.14,
    leafColor: "#3b633c",
    barkColor: "#644d42",
    barkPale: 0.05,
    throughTint: [0.64, 0.88, 0.42],
    scanSpecies: "Douglas fir",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.04,
    undersideLift: 0.06,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.56,
    thigmoThickening: 0.62,
  },
  {
    name: "Japanese Maple",
    latin: "Acer palmatum",
    matureHeight: 7.5,
    matureYears: 22,
    phyllotaxis: "opposite",
    divergenceDeg: 90,
    budsPerNode: 2,
    interwhorlRate: 0.22,
    internodeLen: 0.28,
    basalShootRate: 0.58,
    apicalDominance: 0.40,
    auxinDecay: 0.66,
    favorBright: 0.64,
    branchingLoss: 0.22,
    sympodialRate: 0.48,
    reiterationRate: 0.22,
    lateralExtension: 0.94,
    hydraulicResistance: 1.24,
    phototropism: 0.6,
    leaderGravitropism: 0.46,
    lateralPlagiotropism: 0.76,
    branchAngleDeg: 54,
    branchAngleSpread: 14,
    gnarl: 0.46,
    pipeExponent: 2.2,
    tipRadiusMm: 2.6,
    woodStiffness: 0.58,
    orderStiffnessDecay: 0.64,
    reactionWood: 0.48,
    rootFlare: 0.42,
    juvenileApical: 0.54,
    crownBreakFrac: 0.24,
    lowerLimbAngleDeg: 74,
    curtainOrder: 4,
    curtainLength: 0.28,
    subCrownClumping: 0.72,
    shadeTolerance: 0.64,
    stubRetentionYears: 1,
    foliageRetentionYears: 2,
    foliageDensity: 0.86,
    twigForm: "broad-palmate",
    sprayHang: 0.12,
    leafScaleCm: 8.5,
    leafDroop: 0.28,
    leafColor: "#6d7d34",
    barkColor: "#6c685e",
    barkPale: 0.15,
    throughTint: [0.98, 0.92, 0.44],
    scanSpecies: "Japanese maple",
    basalStems: 2,
    basitony: 0.36,
    roofFlattening: 0.32,
    undersideLift: 0.22,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.46,
    thigmoThickening: 0.44,
  },
  {
    name: "Gorse",
    latin: "Ulex europaeus",
    matureHeight: 1.9,
    matureYears: 16,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 3,
    interwhorlRate: 0.80,
    internodeLen: 0.18,
    basalShootRate: 0.92,
    apicalDominance: 0.30,
    auxinDecay: 0.65,
    favorBright: 0.65,
    branchingLoss: 0.10,
    sympodialRate: 0.50,
    reiterationRate: 0.3,
    lateralExtension: 0.96,
    hydraulicResistance: 0.84,
    phototropism: 0.64,
    leaderGravitropism: 0.42,
    lateralPlagiotropism: 0.16,
    branchAngleDeg: 48,
    branchAngleSpread: 18,
    gnarl: 0.42,
    pipeExponent: 2.28,
    tipRadiusMm: 2.2,
    woodStiffness: 0.62,
    orderStiffnessDecay: 0.72,
    reactionWood: 0.34,
    rootFlare: 0.12,
    juvenileApical: 0.38,
    crownBreakFrac: 0.08,
    lowerLimbAngleDeg: 78,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.28,
    shadeTolerance: 0.56,
    stubRetentionYears: 2,
    foliageRetentionYears: 3,
    foliageDensity: 1.38,
    twigForm: "shrub-sprig",
    sprayHang: 0.05,
    leafScaleCm: 4.5,
    leafDroop: 0.12,
    leafColor: "#46652c",
    barkColor: "#4d4736",
    barkPale: 0,
    throughTint: [0.85, 0.95, 0.35],
    scanSpecies: "Gorse",
    basalStems: 8,
    basitony: 0.90,
    roofFlattening: 0.16,
    undersideLift: 0,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.66,
    thigmoThickening: 0.68,
  },
  {
    name: "Lombardy Poplar",
    latin: "Populus nigra 'Italica'",
    matureHeight: 22,
    matureYears: 26,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 1,
    interwhorlRate: 0.68,
    internodeLen: 0.34,
    basalShootRate: 0.12,
    apicalDominance: 0.86,
    auxinDecay: 0.24,
    favorBright: 0.55,
    branchingLoss: 0.22,
    sympodialRate: 0.10,
    reiterationRate: 0.22,
    lateralExtension: 0.48,
    hydraulicResistance: 1.85,
    phototropism: 0.35,
    leaderGravitropism: 0.95,
    lateralPlagiotropism: 0.05,
    branchAngleDeg: 30,
    branchAngleSpread: 5,
    gnarl: 0.12,
    pipeExponent: 2.38,
    tipRadiusMm: 2.8,
    woodStiffness: 0.68,
    orderStiffnessDecay: 0.78,
    reactionWood: 0.74,
    rootFlare: 0.38,
    juvenileApical: 0.96,
    crownBreakFrac: 0.90,
    lowerLimbAngleDeg: 38,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.28,
    shadeTolerance: 0.52,
    stubRetentionYears: 1,
    foliageRetentionYears: 4,
    foliageDensity: 1.18,
    twigForm: "broad-ovate",
    sprayHang: 0.05,
    leafScaleCm: 8,
    leafDroop: 0.14,
    leafColor: "#537a34",
    barkColor: "#58534a",
    barkPale: 0.1,
    throughTint: [0.85, 1.04, 0.44],
    scanSpecies: "Lombardy poplar",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.04,
    undersideLift: 0.04,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.32,
    thigmoThickening: 0.34,
  },
  {
    name: "Eucalyptus",
    latin: "Eucalyptus globulus",
    matureHeight: 24,
    matureYears: 28,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 1,
    interwhorlRate: 0.34,
    internodeLen: 0.42,
    basalShootRate: 0.04,
    apicalDominance: 0.55,
    auxinDecay: 0.44,
    favorBright: 0.76,
    branchingLoss: 0.24,
    sympodialRate: 0.30,
    reiterationRate: 0.28,
    lateralExtension: 0.80,
    hydraulicResistance: 1.42,
    phototropism: 0.58,
    leaderGravitropism: 0.76,
    lateralPlagiotropism: 0.22,
    branchAngleDeg: 50,
    branchAngleSpread: 12,
    gnarl: 0.34,
    pipeExponent: 2.34,
    tipRadiusMm: 3.0,
    woodStiffness: 0.56,
    orderStiffnessDecay: 0.64,
    reactionWood: 0.46,
    rootFlare: 0.42,
    juvenileApical: 0.84,
    crownBreakFrac: 0.46,
    lowerLimbAngleDeg: 78,
    curtainOrder: 3,
    curtainLength: 0.52,
    subCrownClumping: 0.78,
    shadeTolerance: 0.32,
    stubRetentionYears: 1,
    foliageRetentionYears: 3,
    foliageDensity: 0.80,
    twigForm: "pendulous-lance",
    sprayHang: 0.62,
    leafScaleCm: 15,
    leafDroop: 0.68,
    leafColor: "#506b4f",
    barkColor: "#8b8679",
    barkPale: 0.7,
    throughTint: [0.82, 0.98, 0.58],
    scanSpecies: "Eucalyptus",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.18,
    undersideLift: 0.26,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.42,
    thigmoThickening: 0.40,
  },
  {
    name: "Monterey Cypress",
    latin: "Hesperocyparis macrocarpa",
    matureHeight: 15,
    matureYears: 28,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.44,
    internodeLen: 0.32,
    basalShootRate: 0.04,
    apicalDominance: 0.36,
    auxinDecay: 0.62,
    favorBright: 0.74,
    branchingLoss: 0.16,
    sympodialRate: 0.44,
    reiterationRate: 0.42,
    lateralExtension: 0.96,
    hydraulicResistance: 1.24,
    phototropism: 0.62,
    leaderGravitropism: 0.54,
    lateralPlagiotropism: 0.88,
    branchAngleDeg: 76,
    branchAngleSpread: 12,
    gnarl: 0.54,
    pipeExponent: 2.28,
    tipRadiusMm: 3.6,
    woodStiffness: 0.64,
    orderStiffnessDecay: 0.78,
    reactionWood: 0.54,
    rootFlare: 0.52,
    juvenileApical: 0.68,
    crownBreakFrac: 0.42,
    lowerLimbAngleDeg: 92,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.82,
    shadeTolerance: 0.44,
    stubRetentionYears: 2,
    foliageRetentionYears: 3,
    foliageDensity: 1.24,
    twigForm: "scale-pad",
    sprayHang: 0.08,
    leafScaleCm: 6,
    leafDroop: 0.12,
    leafColor: "#334d30",
    barkColor: "#635950",
    barkPale: 0.25,
    throughTint: [0.68, 0.88, 0.42],
    scanSpecies: "Monterey cypress",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.88,
    undersideLift: 0.68,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.82,
    thigmoThickening: 0.84,
  },
  {
    name: "Western Red Cedar",
    latin: "Thuja plicata",
    matureHeight: 24,
    matureYears: 28,
    phyllotaxis: "whorled",
    divergenceDeg: 137.5,
    budsPerNode: 5,
    interwhorlRate: 0.58,
    internodeLen: 0.38,
    basalShootRate: 0.0,
    apicalDominance: 0.92,
    auxinDecay: 0.24,
    favorBright: 0.48,
    branchingLoss: 0.24,
    sympodialRate: 0.06,
    reiterationRate: 0.14,
    lateralExtension: 0.42,
    hydraulicResistance: 2.15,
    phototropism: 0.36,
    leaderGravitropism: 0.94,
    lateralPlagiotropism: 0.80,
    branchAngleDeg: 74,
    branchAngleSpread: 8,
    gnarl: 0.16,
    pipeExponent: 2.40,
    tipRadiusMm: 2.8,
    woodStiffness: 0.52,
    orderStiffnessDecay: 0.82,
    reactionWood: 0.56,
    rootFlare: 0.82,
    juvenileApical: 0.95,
    crownBreakFrac: 0.90,
    lowerLimbAngleDeg: 106,
    curtainOrder: 3,
    curtainLength: 0.42,
    subCrownClumping: 0.32,
    shadeTolerance: 0.78,
    stubRetentionYears: 2,
    foliageRetentionYears: 4,
    foliageDensity: 1.18,
    twigForm: "scale-pad",
    sprayHang: 0.54,
    leafScaleCm: 9,
    leafDroop: 0.42,
    leafColor: "#36562e",
    barkColor: "#5e4334",
    barkPale: 0.05,
    throughTint: [0.72, 0.94, 0.38],
    scanSpecies: "Western red cedar",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.04,
    undersideLift: 0.04,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.54,
    thigmoThickening: 0.60,
  },
  {
    name: "California Sycamore",
    latin: "Platanus racemosa",
    matureHeight: 18,
    matureYears: 28,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 1,
    interwhorlRate: 0.34,
    internodeLen: 0.38,
    basalShootRate: 0.12,
    apicalDominance: 0.38,
    auxinDecay: 0.62,
    favorBright: 0.78,
    branchingLoss: 0.26,
    sympodialRate: 0.54,
    reiterationRate: 0.36,
    lateralExtension: 0.92,
    hydraulicResistance: 1.24,
    phototropism: 0.66,
    leaderGravitropism: 0.48,
    lateralPlagiotropism: 0.36,
    branchAngleDeg: 62,
    branchAngleSpread: 16,
    gnarl: 0.68,
    pipeExponent: 2.30,
    tipRadiusMm: 3.8,
    woodStiffness: 0.58,
    orderStiffnessDecay: 0.72,
    reactionWood: 0.48,
    rootFlare: 0.44,
    juvenileApical: 0.64,
    crownBreakFrac: 0.32,
    lowerLimbAngleDeg: 84,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.56,
    shadeTolerance: 0.28,
    stubRetentionYears: 2,
    foliageRetentionYears: 2,
    foliageDensity: 0.78,
    twigForm: "broad-palmate",
    sprayHang: 0.16,
    leafScaleCm: 18,
    leafDroop: 0.24,
    leafColor: "#5d7b3a",
    barkColor: "#9c9586",
    barkPale: 0.65,
    throughTint: [0.92, 1.05, 0.46],
    scanSpecies: "California sycamore",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.14,
    undersideLift: 0.18,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.48,
    thigmoThickening: 0.46,
  },
  {
    name: "Sugar Maple",
    latin: "Acer saccharum",
    matureHeight: 20,
    matureYears: 28,
    phyllotaxis: "opposite",
    divergenceDeg: 90,
    budsPerNode: 2,
    interwhorlRate: 0.38,
    internodeLen: 0.34,
    basalShootRate: 0.02,
    apicalDominance: 0.54,
    auxinDecay: 0.52,
    favorBright: 0.56,
    branchingLoss: 0.20,
    sympodialRate: 0.32,
    reiterationRate: 0.38,
    lateralExtension: 0.84,
    hydraulicResistance: 1.28,
    phototropism: 0.52,
    leaderGravitropism: 0.68,
    lateralPlagiotropism: 0.34,
    branchAngleDeg: 48,
    branchAngleSpread: 10,
    gnarl: 0.22,
    pipeExponent: 2.34,
    tipRadiusMm: 3.4,
    woodStiffness: 0.66,
    orderStiffnessDecay: 0.76,
    reactionWood: 0.50,
    rootFlare: 0.42,
    juvenileApical: 0.78,
    crownBreakFrac: 0.36,
    lowerLimbAngleDeg: 76,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.34,
    shadeTolerance: 0.74,
    stubRetentionYears: 1,
    foliageRetentionYears: 3,
    foliageDensity: 1.16,
    twigForm: "broad-palmate",
    sprayHang: 0.14,
    leafScaleCm: 13,
    leafDroop: 0.20,
    leafColor: "#4d7831",
    barkColor: "#554e46",
    barkPale: 0.08,
    throughTint: [0.88, 1.06, 0.42],
    scanSpecies: "Sugar maple",
    basalStems: 1,
    basitony: 0,
    roofFlattening: 0.12,
    undersideLift: 0.14,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.45,
    thigmoThickening: 0.48,
  },
  {
    name: "Hawthorn",
    latin: "Crataegus monogyna",
    matureHeight: 6,
    matureYears: 26,
    phyllotaxis: "spiral",
    divergenceDeg: 137.5,
    budsPerNode: 2,
    interwhorlRate: 0.58,
    internodeLen: 0.28,
    basalShootRate: 0.42,
    apicalDominance: 0.36,
    auxinDecay: 0.44,
    favorBright: 0.64,
    branchingLoss: 0.06,
    sympodialRate: 0.48,
    reiterationRate: 0.62,
    lateralExtension: 0.88,
    hydraulicResistance: 1.18,
    phototropism: 0.56,
    leaderGravitropism: 0.46,
    lateralPlagiotropism: 0.38,
    branchAngleDeg: 62,
    branchAngleSpread: 16,
    gnarl: 0.78,
    pipeExponent: 2.24,
    tipRadiusMm: 2.5,
    woodStiffness: 0.64,
    orderStiffnessDecay: 0.74,
    reactionWood: 0.44,
    rootFlare: 0.24,
    juvenileApical: 0.54,
    crownBreakFrac: 0.16,
    lowerLimbAngleDeg: 84,
    curtainOrder: 9,
    curtainLength: 0,
    subCrownClumping: 0.40,
    shadeTolerance: 0.78,
    stubRetentionYears: 3,
    foliageRetentionYears: 4,
    foliageDensity: 1.08,
    twigForm: "shrub-sprig",
    sprayHang: 0.10,
    leafScaleCm: 5,
    leafDroop: 0.14,
    leafColor: "#486b2f",
    barkColor: "#544c43",
    barkPale: 0.05,
    throughTint: [0.84, 1.02, 0.40],
    scanSpecies: "Hawthorn",
    basalStems: 1,
    basitony: 0.22,
    roofFlattening: 0.18,
    undersideLift: 0.12,
    trunkLeanDeg: 0,
    elbowRun: 0,
    ethyleneSensitivity: 0.64,
    thigmoThickening: 0.66,
  },
];

export const CAMBIUM_ARCHETYPES: readonly ResolvedCambiumDna[] = ARCHETYPE_BASES.map((dna) => ({ ...dna, ...STEM_DEFAULTS }));

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function twigFormForSpecies(sp: TreeSpecies, spray: string, leafCm?: number): TwigForm {
  if (sp.leafKind === "small" && (sp.architecture === "conifer" || (sp.pads ?? 0) >= 0.7)) return "scale-pad";
  if (sp.architecture === "shrub" || (sp.leafKind === "small" && sp.height <= 8)) return "shrub-sprig";
  if (sp.leafKind === "pine") return "pine-tuft";
  if (sp.leafKind === "needle") return "conifer-comb";
  if (spray === "weeping" || sp.leafKind === "narrow") return "pendulous-lance";
  if (sp.phyllotaxis === "opposite" || spray === "opposite" || (leafCm ?? 10) >= 14) return "broad-palmate";
  if ((sp.lobes ?? 0) >= 0.25 || sp.crooked >= 0.65) return "broad-lobed";
  return "broad-ovate";
}

/**
 * Compile a `TreeSpecies` row continuously into a developmental `CambiumDna` blueprint
 * purely from morphological traits and optional site context (ignoring any stored `sp.dna`).
 */
export function compileCambiumDnaFromTraits(sp: TreeSpecies, targetSize?: TreeSize, stand?: Stand): ResolvedCambiumDna {
  const look = scanLookOf(sp, undefined, true);
  if (sp.architecture === "palm") {
    return {
      ...CAMBIUM_ARCHETYPES[0],
      name: sp.name,
      latin: sp.latin,
      isMonocotPalm: true,
      matureHeight: targetSize?.height ?? sp.height,
      matureYears: 24,
      leafColor: sp.leafColor,
      barkColor: sp.barkColor,
      barkPale: sp.barkPale,
      throughTint: [...sp.throughTint] as [number, number, number],
      scanSpecies: sp.name,
    };
  }

  const effH = targetSize ? Math.max(0.1, targetSize.height) : sp.height;
  const effR = targetSize ? Math.max(0.05, targetSize.crownRadius) : sp.crownRadius;
  const effB = targetSize ? Math.max(0, Math.min(0.95 * effH, targetSize.crownBase)) : sp.crownBase;
  const rOverH = effR / Math.max(0.5, effH);
  const bOverH = clamp(effB / Math.max(0.5, effH), 0, 0.88);
  const outline = crownOutline(sp.shape, sp);
  const enclosure = stand ? clamp(closedness(stand, 0, 0), 0, 1) : 0;

  const isConifer = sp.architecture === "conifer";
  const isCrownPine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const isShrub = sp.architecture === "shrub";
  const isSmallTree = !isShrub && effH <= 12;
  const isColumnar =
    !isConifer &&
    !isShrub &&
    (rOverH < 0.20 ||
      sp.shape === "flame" ||
      (sp.shape === "tendFlame" && rOverH < 0.23) ||
      (sp.limbAngle !== undefined && sp.limbAngle[1] <= 35));

  const weep = sp.weep ?? 0;
  const clusters = clamp(sp.clusters ?? 0, 0, 1);
  const pads = clamp(sp.pads ?? 0, 0, 1);
  const sprayHang = clamp(sp.sprayHang ?? look.hang ?? weep * 0.85, 0, 1);
  const isSpruceLike = isConifer && (sp.leafKind === "needle" || sp.leafKind === "small") && (sprayHang > 0.22 || sp.bend <= -0.18);

  const curtainOrder =
    weep >= 0.65
      ? 3
      : weep >= 0.35
        ? 4
        : isSpruceLike
          ? 2
          : clusters >= 0.5 && sp.leafKind === "narrow"
            ? 3
            : 9;
  const curtainLength =
    weep >= 0.65
      ? clamp(0.85 + 1.15 * weep, 1.25, 1.95)
      : weep >= 0.35
        ? clamp(0.45 + 0.95 * weep, 0.65, 1.05)
        : isSpruceLike
          ? clamp(0.25 + 0.60 * Math.max(sprayHang, Math.abs(sp.bend)), 0.22, 0.85)
          : clusters >= 0.5 && sp.leafKind === "narrow"
            ? 0.48
            : 0;

  const phyllo: CambiumPhyllotaxis =
    isConifer || isCrownPine
      ? "whorled"
      : sp.phyllotaxis === "opposite"
        ? "opposite"
        : sp.phyllotaxis === "distichous"
          ? "distichous"
          : "spiral";

  const divergenceDeg = phyllo === "opposite" ? 90 : phyllo === "distichous" ? 180 : 137.5;
  const budsPerNode = isConifer
    ? Math.round(clamp(sp.whorl || 4, 3, 7))
    : isCrownPine
      ? 4
      : isShrub
        ? 3
        : phyllo === "opposite"
          ? 2
          : sp.leader < 0.30 && sp.branchiness > 0.55
            ? 2
            : 1;
  const interwhorlRate = isConifer
    ? clamp(0.06 + ((sp.whorlsPerMetre || 1.2) - 0.8) * 0.24, 0.05, 0.62)
    : isCrownPine
      ? sp.shootFlushes === "multiple"
        ? 0.34
        : 0.22
      : isShrub
        ? clamp(0.68 + 0.14 * sp.branchiness, 0.66, 0.86)
        : clamp(0.26 + 0.20 * sp.branchiness, 0.24, 0.48);

  const basalStems = isShrub
    ? Math.round(clamp(sp.stems || 5, 2, 12))
    : Math.max(1, Math.round(sp.stems || 1));
  const basitony = isShrub
    ? clamp(0.70 + 0.24 * sp.foliageDepth, 0.72, 0.96)
    : clamp((sp.stemShare ?? 0) * 0.45, 0, 0.35);
  const basalShootRate = isShrub
    ? clamp(0.72 + 0.02 * basalStems, 0.74, 0.96)
    : sp.stems > 1
      ? clamp(0.45 + 0.08 * sp.stems, 0.5, 0.92)
      : clamp(
          Math.max(
            (sp.stemShare ?? 0) * 0.85,
            0.18 * (1 - sp.leader) * clamp((0.22 - bOverH) / 0.22, 0, 1),
          ),
          0,
          0.80,
        );

  const narrowApicalBoost = clamp(0.48 - rOverH, -0.06, 0.30) * 0.34;
  const apicalDominance = isColumnar
    ? clamp(0.86 + 0.12 * sp.leader, 0.86, 0.98)
    : isConifer
      ? clamp(0.68 + 0.28 * sp.leader + (sp.leafKind === "pine" ? -0.06 : 0), 0.70, 0.97)
      : isShrub
        ? clamp(0.24 + 0.20 * Math.max(0, sp.bend), 0.22, 0.44)
        : isCrownPine
          ? clamp(0.32 + 0.47 * sp.leader + 0.16 * enclosure, 0.32, 0.86)
          : clamp(0.43 + 0.38 * sp.leader + narrowApicalBoost + 0.16 * enclosure, 0.34, 0.90);

  const matureHeight = isShrub
    ? effH * 0.85
    : isColumnar
      ? effH * 1.0
      : isConifer
        ? effH * 1.12
        : isCrownPine
          ? effH * clamp(1.10 + 0.14 * Math.max(0, 0.65 - apicalDominance), 1.08, 1.24)
          : effH * clamp(1.10 + 0.22 * (1 - apicalDominance) + 0.34 * weep, 1.08, 1.56);

  const juvenileApical = isColumnar
    ? 0.96
    : isConifer
      ? clamp(0.82 + 0.16 * sp.leader, 0.78, 0.98)
      : isShrub
        ? 0.36
        : clamp(0.76 + 0.18 * sp.leader + 0.10 * bOverH + 0.12 * enclosure, 0.72, 0.96);

  const flatUmbrellaMin = outline.round >= 3.4 && !isShrub && !isConifer ? 0.40 : 0;
  const crownBreakFrac = isShrub
    ? 0.08
    : isColumnar
      ? clamp(Math.max(0.84, bOverH + 0.35), 0.82, 0.95)
      : isConifer
        ? clamp(Math.max(0.74, bOverH + 0.42), 0.74, 0.95)
        : isCrownPine
          ? clamp(Math.max(flatUmbrellaMin, 0.16 + 0.26 * sp.leader + 0.68 * bOverH) + 0.18 * enclosure, 0.18, 0.76)
          : clamp(
              Math.max(
                flatUmbrellaMin,
                (bOverH < 0.20 ? 0.08 + 0.26 * sp.leader + 0.72 * bOverH : 0.11 + 0.28 * sp.leader + 0.68 * bOverH),
              ) +
                0.18 * enclosure,
              0.12,
              0.76,
            );

  const standSpread = 1 - 0.26 * enclosure;
  const lateralExtension = isColumnar
    ? clamp(rOverH * 2.65, 0.28, 0.56) * standSpread
    : isConifer
      ? clamp(0.22 + 1.55 * rOverH, 0.28, 0.84) * standSpread
      : isShrub
        ? clamp(0.46 + 0.46 * rOverH, 0.52, 0.94)
        : isCrownPine
          ? clamp(0.10 + 1.14 * rOverH + 0.95 * Math.max(0, rOverH - 0.66) - 0.20 * sp.leader, 0.34, 1.44) * standSpread
          : clamp(
              0.12 + 1.52 * rOverH + 0.08 * (1 - sp.leader) + 0.22 * weep * clamp(rOverH - 0.24, 0, 0.35),
              0.36,
              1.48,
            ) * standSpread;

  const hydraulicResistance = isColumnar
    ? 1.92
    : isConifer
      ? clamp(1.05 + 0.85 * sp.leader + 2.2 * clamp(0.25 - rOverH, 0, 0.16), 1.05, 2.55)
      : isShrub
        ? clamp(0.84 + 0.22 * (1 - sp.branchiness), 0.78, 1.10)
        : isCrownPine
          ? clamp(1.62 - 0.80 * rOverH + 0.70 * sp.leader, 0.92, 1.85)
          : clamp(1.56 - 1.08 * rOverH + 0.18 * sp.leader, 0.80, 1.65);

  const roofFlattening =
    isShrub || (isConifer && sp.leader >= 0.85)
      ? 0.04
      : clamp(
          smoothstep01((outline.round - 2.05) / 2.1) * 0.78 +
            (sp.shape === "inverseConical" ? 0.35 : 0) +
            0.22 * pads * clamp(1 - sp.leader * 2.2, 0, 1) +
            (isCrownPine ? 0.12 * clamp(1 - sp.leader * 1.4, 0, 1) + 0.10 * smoothstep01((outline.round - 1.8) / 1.8) * clamp(1 - sp.leader * 1.5, 0, 1) : 0),
          0,
          0.95,
        );

  const undersideLift = isShrub ? 0 : clamp(sp.canopyLift ?? 0, 0, 0.95);

  const trunkLeanDeg = !isShrub && enclosure <= 0.05 ? clamp(sp.lean ?? 0, 0, 35) : 0;
  const elbowRun = clamp(sp.zigzagRun ?? 0, 0, 2.5);

  const matureYears = isShrub
    ? clamp(Math.round(14 + effH * 2.2), 15, 24)
    : isSmallTree
      ? clamp(Math.round(24 + Math.log2(Math.max(2, effH)) * 1.4), 24, 30)
      : clamp(Math.round(24 + Math.log2(Math.max(2, effH)) * 2.4), 26, 36);

  const branchAngleDeg = sp.limbAngle
    ? clamp(0.75 * sp.limbAngle[0] + 0.25 * sp.branchAngle, 16, 98)
    : clamp(sp.branchAngle, 16, 96);
  const lowerLimbAngleDeg = sp.limbAngle
    ? clamp(sp.limbAngle[1], 20, 114)
    : clamp(branchAngleDeg + (isConifer ? 18 : 24), 20, 104);

  const curveUp = Math.max(0, sp.limbCurveBack ?? sp.limbCurve ?? 0) / 60;
  const extraGnarl = (elbowRun > 0 ? 0.12 : 0) + Math.max(0, (sp.zigzag ?? 15) - 18) * 0.008;
  const shedBoost = sp.shed !== undefined ? 0.25 * (1 - sp.shed) : 0;
  const foliageRet = isConifer || isCrownPine || isShrub
    ? 4
    : Math.max(1, Math.round((isSmallTree || weep > 0.4 ? 3 : 2.6) - 1.5 * clusters));

  const isWeepingOrNarrow = weep >= 0.35 || sp.leafKind === "narrow";
  const isWindSculpted = sp.leafKind === "pine" || pads >= 0.35 || (sp.crooked >= 0.65 && sp.stiffness >= 0.5 && sp.leader < 0.4);
  const leafStressTrait =
    sp.leafKind === "pine"
      ? 0.24
      : sp.leafKind === "needle"
        ? 0.08
        : sp.leafKind === "small"
          ? 0.14
          : sp.leafKind === "narrow"
            ? -0.14
            : 0;
  const ethyleneSensitivity = clamp(
    0.38 +
      leafStressTrait +
      0.18 * pads +
      0.12 * sp.openness * (1 - sp.leader * 0.5) +
      0.10 * sp.stiffness +
      0.08 * (1 - enclosure) -
      0.18 * weep -
      (isColumnar && sp.leafKind === "broad" ? 0.12 : 0) +
      (sp.shed !== undefined ? 0.08 * sp.shed : 0),
    0.22,
    0.86,
  );
  const thigmoThickening = clamp(
    0.36 +
      (isWindSculpted ? 0.18 : 0) +
      0.16 * pads +
      0.14 * sp.stiffness +
      0.10 * (sp.buttress ?? 0) +
      0.10 * (1 - enclosure) -
      0.18 * weep -
      (isWeepingOrNarrow ? 0.08 : 0) -
      (isColumnar && sp.leafKind === "broad" ? 0.10 : 0),
    0.24,
    0.86,
  );

  return clampDna({
    name: sp.name,
    latin: sp.latin,
    matureHeight,
    matureYears,
    phyllotaxis: phyllo,
    divergenceDeg,
    budsPerNode,
    interwhorlRate,
    internodeLen: isShrub
      ? clamp(0.12 + 0.025 * effH, 0.13, 0.25)
      : isSmallTree
        ? clamp(0.24 + 0.013 * matureHeight, 0.26, 0.44)
        : clamp(0.22 + 0.014 * matureHeight, 0.28, 0.56),
    basalShootRate,
    apicalDominance,
    auxinDecay: isColumnar
      ? 0.22
      : isConifer
        ? clamp(0.85 - 0.65 * sp.leader, 0.15, 0.86)
        : clamp(0.82 - 0.55 * sp.leader, 0.18, 0.90),
    favorBright: clamp(0.45 + 0.38 * sp.openness + 0.10 * clusters, 0.35, 0.88),
    branchingLoss:
      isShrub || isSmallTree
        ? clamp(0.08 + 0.12 * (1 - sp.branchiness), 0.08, 0.22)
        : clamp(0.14 + 0.22 * (1 - sp.branchiness) + 0.08 * clusters, 0.10, 0.55),
    sympodialRate: isConifer
      ? clamp((1 - sp.leader) * 0.35, 0.03, 0.40)
      : clamp(0.24 + 0.40 * (1 - sp.leader) + extraGnarl * 0.35 + (elbowRun > 0 ? 0.16 : 0), 0.10, 0.72),
    reiterationRate: isConifer ? 0.12 : clamp(0.18 + 0.38 * (1 - sp.leader) + 0.16 * pads, 0.10, 0.64),
    lateralExtension,
    hydraulicResistance,
    phototropism: isConifer ? 0.36 : clamp(0.48 + 0.24 * (1 - sp.leader), 0.32, 0.76),
    leaderGravitropism: clamp(0.64 + 0.34 * sp.leader + 0.14 * Math.max(0, sp.bend), 0.48, 0.98),
    lateralPlagiotropism: isColumnar
      ? 0.08
      : isConifer
        ? 0.78
        : clamp(
            0.28 + 0.32 * Math.max(0, rOverH - 0.35) + (isCrownPine ? 0.14 : 0.26) * pads + (isCrownPine ? 0.08 : 0) + (phyllo === "distichous" ? 0.22 : 0),
            0.14,
            0.84,
          ),
    branchAngleDeg,
    branchAngleSpread: clamp(sp.branchAngleSpread, 4, 24),
    gnarl: clamp(sp.crooked * 0.82 + extraGnarl, 0.06, 0.84),
    pipeExponent: clamp(2.36 - 0.34 * (1 - sp.leader), 2.06, 2.45),
    tipRadiusMm: sp.leafKind === "pine" ? 5.2 : isShrub ? 2.4 : clamp(2.8 + 1.8 * (1 - sp.leader), 2.6, 5.2),
    woodStiffness:
      curtainOrder <= 3
        ? clamp(0.42 + 0.34 * sp.stiffness, 0.28, 0.88)
        : clamp((0.24 + 0.54 * sp.stiffness) * (1 - 0.55 * weep), 0.08, 0.88),
    orderStiffnessDecay:
      weep >= 0.4
        ? clamp(0.58 - 0.30 * weep, 0.28, 0.65)
        : isConifer
          ? 0.86
          : clamp(0.60 + 0.22 * sp.stiffness, 0.45, 0.85),
    reactionWood:
      curtainOrder <= 3
        ? clamp(0.36 + 0.30 * sp.stiffness + 0.25 * curveUp, 0.20, 0.82)
        : clamp(0.28 + 0.30 * (0.5 + 0.5 * sp.bend) * (1 - 0.5 * weep) + 0.20 * curveUp, 0.16, 0.78),
    rootFlare: clamp(sp.buttress ?? (isShrub ? 0.1 : 0.38), 0.05, 0.95),
    juvenileApical,
    crownBreakFrac,
    lowerLimbAngleDeg,
    curtainOrder,
    curtainLength,
    subCrownClumping: clamp(
      0.12 +
        0.54 * pads +
        0.50 * clusters +
        0.58 * (sp.lobes ?? 0) -
        0.08 * sp.leader,
      0.06,
      0.92,
    ),
    shadeTolerance: clamp(
      isShrub
        ? clamp(0.68 + 0.22 * (1 - sp.openness) + shedBoost, 0.55, 0.92)
        : isConifer
          ? bOverH <= 0.08
            ? Math.max(0.78, 0.65 * (1 - sp.openness) + 0.22 * sp.foliageDepth + shedBoost)
            : clamp(0.62 * (1 - sp.openness) + 0.20 * sp.foliageDepth + shedBoost - 0.55 * Math.max(0, bOverH - 0.22), 0.14, 0.88)
          : isCrownPine && bOverH <= 0.25
            ? clamp(0.42 + 0.28 * (1 - sp.openness) + shedBoost, 0.36, 0.78)
            : clamp(
                0.62 * (1 - sp.openness) +
                  0.18 * sp.foliageDepth +
                  shedBoost +
                  0.16 * clamp((0.18 - bOverH) / 0.18, 0, 1) -
                  0.72 * Math.max(0, bOverH - 0.26),
                0.14,
                0.90,
              ),
      0.12,
      0.92,
    ),
    stubRetentionYears: Math.round(clamp((sp.boleStubs ?? 0.2) * 5, 0, 7)),
    foliageRetentionYears: foliageRet,
    foliageDensity: clamp(0.84 + 0.78 * (1 - sp.openness) + 0.24 * sp.foliageDepth + 0.16 * pads, 0.60, 1.48),
    twigForm: twigFormForSpecies(sp, look.spray, look.leafCm),
    sprayHang,
    leafScaleCm: isShrub
      ? clamp(look.needleCm ?? look.leafCm ?? 8, 2, 10)
      : clamp(look.needleCm ?? look.leafCm ?? 8, 2, 28),
    leafDroop: clamp(0.15 + 0.65 * weep + 0.35 * (look.hang ?? 0), 0.05, 0.9),
    leafColor: sp.leafColor,
    barkColor: sp.barkColor,
    barkPale: sp.barkPale,
    throughTint: [...sp.throughTint] as [number, number, number],
    scanSpecies: sp.name,
    basalStems,
    basitony,
    roofFlattening,
    undersideLift,
    trunkLeanDeg,
    elbowRun,
    ethyleneSensitivity,
    thigmoThickening,
    ...STEM_DEFAULTS,
  });
}

/**
 * Compile any `TreeSpecies` row into its developmental `CambiumDna` blueprint: uses any
 * calibrated `sp.dna` (`CDNA1-...`) modulated smoothly by ontogeny (`habitAt`) and site context
 * (`targetSize`, `stand`), or falls back directly to continuous trait compilation (`compileCambiumDnaFromTraits`).
 */
export function speciesToCambiumDna(sp: TreeSpecies, targetSize?: TreeSize, stand?: Stand): ResolvedCambiumDna {
  if (sp.architecture === "palm") return compileCambiumDnaFromTraits(sp, targetSize, stand);
  const spEff = targetSize ? habitAt(sp, targetSize) : sp;
  const traitCtx = compileCambiumDnaFromTraits(spEff, targetSize, stand);
  if (!sp.dna) return traitCtx;

  const cal = decodeCambiumDna(sp.dna);
  const traitBase = compileCambiumDnaFromTraits(sp);
  return clampDna({
    ...cal,
    name: sp.name,
    latin: sp.latin,
    scanSpecies: sp.name,
    leafColor: sp.leafColor,
    barkColor: sp.barkColor,
    barkPale: sp.barkPale,
    throughTint: [...sp.throughTint] as [number, number, number],
    basalStems: traitCtx.basalStems,
    trunkLeanDeg: traitCtx.trunkLeanDeg,
    elbowRun: traitCtx.elbowRun,
    undersideLift: traitCtx.undersideLift,
    matureHeight: cal.matureHeight * (traitCtx.matureHeight / Math.max(0.5, traitBase.matureHeight)),
    matureYears: Math.round(cal.matureYears + (traitCtx.matureYears - traitBase.matureYears)),
    internodeLen: cal.internodeLen * (traitCtx.internodeLen / Math.max(0.08, traitBase.internodeLen)),
    lateralExtension: cal.lateralExtension * (traitCtx.lateralExtension / Math.max(0.15, traitBase.lateralExtension)),
    apicalDominance: cal.apicalDominance + (traitCtx.apicalDominance - traitBase.apicalDominance),
    juvenileApical: cal.juvenileApical + (traitCtx.juvenileApical - traitBase.juvenileApical),
    // A measured lower living crown leaves less clear trunk, in the same units
    // (fraction of total height). Zero keeps the original pruning model.
    clearStemFraction: cal.clearStemFraction > 0 && targetSize
      ? Math.max(0, cal.clearStemFraction + targetSize.crownBase / Math.max(0.1, targetSize.height) - sp.crownBase / Math.max(0.1, sp.height))
      : cal.clearStemFraction,
    // The planned release curve already moves the fork through the crown.
    // Applying the juvenile trait offset again pulls it down toward the root.
    crownBreakFrac: cal.leaderReleaseHeight && cal.scaffoldLeaderRise && cal.scaffoldPlanForks
      ? cal.crownBreakFrac : cal.crownBreakFrac + (traitCtx.crownBreakFrac - traitBase.crownBreakFrac),
    hydraulicResistance: cal.hydraulicResistance + (traitCtx.hydraulicResistance - traitBase.hydraulicResistance),
    roofFlattening: cal.roofFlattening + (traitCtx.roofFlattening - traitBase.roofFlattening),
    shadeTolerance: cal.shadeTolerance + (traitCtx.shadeTolerance - traitBase.shadeTolerance),
    subCrownClumping: cal.subCrownClumping + (traitCtx.subCrownClumping - traitBase.subCrownClumping),
    ethyleneSensitivity: cal.ethyleneSensitivity + (traitCtx.ethyleneSensitivity - traitBase.ethyleneSensitivity),
    thigmoThickening: cal.thigmoThickening + (traitCtx.thigmoThickening - traitBase.thigmoThickening),
  });
}

// ---------------------------------------------------------------------------
// Compact `CDNA1-` codec & evolutionary breeding (crossover + mutation)

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): string {
  const pad = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const CORE_NUMERIC_GENES = [
  "matureHeight",
  "matureYears",
  "divergenceDeg",
  "budsPerNode",
  "interwhorlRate",
  "internodeLen",
  "basalShootRate",
  "apicalDominance",
  "auxinDecay",
  "favorBright",
  "branchingLoss",
  "sympodialRate",
  "reiterationRate",
  "phototropism",
  "leaderGravitropism",
  "lateralPlagiotropism",
  "branchAngleDeg",
  "branchAngleSpread",
  "gnarl",
  "pipeExponent",
  "tipRadiusMm",
  "woodStiffness",
  "reactionWood",
  "rootFlare",
  "shadeTolerance",
  "stubRetentionYears",
  "foliageRetentionYears",
  "sprayHang",
  "leafScaleCm",
  "leafDroop",
  "barkPale",
  "juvenileApical",
  "crownBreakFrac",
  "lowerLimbAngleDeg",
  "curtainOrder",
  "curtainLength",
  "subCrownClumping",
  "lateralExtension",
  "hydraulicResistance",
  "orderStiffnessDecay",
  "foliageDensity",
  "basalStems",
  "basitony",
  "roofFlattening",
  "undersideLift",
  "trunkLeanDeg",
  "elbowRun",
  "ethyleneSensitivity",
  "thigmoThickening",
] as const;
const STEM_GENES = ["scaffoldSpacing", "clearStemFraction"] as const;
const STEM_NUMERIC_GENES = [...CORE_NUMERIC_GENES, ...STEM_GENES] as const;
const AXIS_NUMERIC_GENES = [...STEM_NUMERIC_GENES, "axisPersistence"] as const;
const GAP_NUMERIC_GENES = [...AXIS_NUMERIC_GENES, "gapColonization"] as const;
const FORK_GENES = ["scaffoldForkRun", "scaffoldDaughterRatio"] as const;
const FORK_NUMERIC_GENES = [...GAP_NUMERIC_GENES, ...FORK_GENES] as const;
const SIDE_NUMERIC_GENES = [...FORK_NUMERIC_GENES, "scaffoldSideBranching"] as const;
const RETENTION_NUMERIC_GENES = [...SIDE_NUMERIC_GENES, "crownSupportRetention"] as const;
const RISE_NUMERIC_GENES = [...RETENTION_NUMERIC_GENES, "scaffoldDaughterRise"] as const;
const PLAN_GENES = ["scaffoldPlanForks", "scaffoldPlanBoughs"] as const;
const PLAN_NUMERIC_GENES = [...RISE_NUMERIC_GENES, ...PLAN_GENES] as const;
const SWEEP_NUMERIC_GENES = [...PLAN_NUMERIC_GENES, "scaffoldSweep"] as const;
const LEADER_NUMERIC_GENES = [...SWEEP_NUMERIC_GENES, "scaffoldLeaderRise"] as const;
const LOAD_NUMERIC_GENES = [...LEADER_NUMERIC_GENES, "scaffoldLoadResponse"] as const;
const LIMIT_NUMERIC_GENES = [...LOAD_NUMERIC_GENES, "scaffoldCrownLimit"] as const;
const WOOD_NUMERIC_GENES = [...LIMIT_NUMERIC_GENES, "stemDiameterRatio", "woodCrook"] as const;
const FINE_NUMERIC_GENES = [...WOOD_NUMERIC_GENES, "fineBranching"] as const;
const DORSAL_NUMERIC_GENES = [...FINE_NUMERIC_GENES, "dorsalBranching"] as const;
const FILL_NUMERIC_GENES = [...DORSAL_NUMERIC_GENES, "sprayFill"] as const;
const COMPETITION_NUMERIC_GENES = [...FILL_NUMERIC_GENES, "crownRecruitment", "shootCohesion"] as const;
const SPREAD_NUMERIC_GENES = [...COMPETITION_NUMERIC_GENES, "shootGapResponse", "innerShootReduction"] as const;
const BOUGH_NUMERIC_GENES = [...SPREAD_NUMERIC_GENES, "boughCoordination", "shadeResponse"] as const;
const DEVELOPMENT_NUMERIC_GENES = [...BOUGH_NUMERIC_GENES, "leaderReleaseHeight", "terminalFan", "sprayCompactness", "crownLayerDepth"] as const;
const CROWN_NUMERIC_GENES = [...DEVELOPMENT_NUMERIC_GENES, "stemDrift", "stemMaturation", "crownLobing", "lowerBoughRetention"] as const;

const JUVENILE_NUMERIC_GENES = [...CROWN_NUMERIC_GENES, "juvenileCrownBase", "juvenileStagger", "juvenileSpread", "juvenileSlenderness"] as const;

const BEND_GENES = ["branchBend", "bendScale", "bendInheritance", "fineBend"] as const;
const BEND_NUMERIC_GENES = [...JUVENILE_NUMERIC_GENES, ...BEND_GENES] as const;
const SUCCESSION_GENES = ["leaderSuccession", "forkAsymmetry", "junctionResponse", "lateGirth"] as const;
const SUCCESSION_NUMERIC_GENES = [...BEND_NUMERIC_GENES, ...SUCCESSION_GENES] as const;
const LATERAL_GENES = ["secondaryBranching", "axisTaper"] as const;
const LATERAL_NUMERIC_GENES = [...SUCCESSION_NUMERIC_GENES, ...LATERAL_GENES] as const;
const LIVE_NUMERIC_GENES = [...LATERAL_NUMERIC_GENES, "liveLaterals"] as const;
const STEERING_GENES = ["lateralClearance", "lateralLight"] as const;
const STEERING_NUMERIC_GENES = [...LIVE_NUMERIC_GENES, ...STEERING_GENES] as const;
const SUPPORT_NUMERIC_GENES = [...STEERING_NUMERIC_GENES, "supportTaper"] as const;
const NUMERIC_GENES = [...SUPPORT_NUMERIC_GENES, "growthMemory"] as const;

export function encodeCambiumDna(dna: CambiumDna): string {
  const c = clampDna(dna);
  const genes = NUMERIC_GENES.map((k) => Math.round(c[k] * 1000) / 1000);
  if (genes[SUPPORT_NUMERIC_GENES.length] === 0) genes.length = SUPPORT_NUMERIC_GENES.length;
  if (genes.length === SUPPORT_NUMERIC_GENES.length && genes[STEERING_NUMERIC_GENES.length] === 0) genes.length = STEERING_NUMERIC_GENES.length;
  if (genes.slice(LIVE_NUMERIC_GENES.length).every(v => v === 0)) genes.length = LIVE_NUMERIC_GENES.length;
  if (genes.length === LIVE_NUMERIC_GENES.length && genes[LATERAL_NUMERIC_GENES.length] === 0) genes.length = LATERAL_NUMERIC_GENES.length;
  if (genes.slice(SUCCESSION_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = SUCCESSION_NUMERIC_GENES.length;
  if (genes.slice(BEND_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = BEND_NUMERIC_GENES.length;
  if (genes.slice(JUVENILE_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = JUVENILE_NUMERIC_GENES.length;
  if (genes.slice(CROWN_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = CROWN_NUMERIC_GENES.length;
  if (genes.slice(DEVELOPMENT_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = DEVELOPMENT_NUMERIC_GENES.length;
  if (genes.slice(BOUGH_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = BOUGH_NUMERIC_GENES.length;
  if (genes.slice(SPREAD_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = SPREAD_NUMERIC_GENES.length;
  if (genes.slice(COMPETITION_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = COMPETITION_NUMERIC_GENES.length;
  if (genes.slice(FILL_NUMERIC_GENES.length).every((v) => v === 0)) genes.length = FILL_NUMERIC_GENES.length;
  if (genes.length === FILL_NUMERIC_GENES.length && genes[DORSAL_NUMERIC_GENES.length] === 0) genes.length = DORSAL_NUMERIC_GENES.length;
  if (genes.length === DORSAL_NUMERIC_GENES.length && genes[FINE_NUMERIC_GENES.length] === 0) genes.length = FINE_NUMERIC_GENES.length;
  if (genes.length === FINE_NUMERIC_GENES.length && genes[WOOD_NUMERIC_GENES.length] === 0) genes.length = WOOD_NUMERIC_GENES.length;
  if (genes.slice(LIMIT_NUMERIC_GENES.length).every((gene) => gene === 0)) genes.length = LIMIT_NUMERIC_GENES.length;
  if (genes.length === LIMIT_NUMERIC_GENES.length && genes[LOAD_NUMERIC_GENES.length] === 0) genes.length = LOAD_NUMERIC_GENES.length;
  if (genes.length === LOAD_NUMERIC_GENES.length && genes[LEADER_NUMERIC_GENES.length] === 0) genes.length = LEADER_NUMERIC_GENES.length;
  if (genes.length === LEADER_NUMERIC_GENES.length && genes[SWEEP_NUMERIC_GENES.length] === 0) genes.length = SWEEP_NUMERIC_GENES.length;
  if (genes.length === SWEEP_NUMERIC_GENES.length && genes[PLAN_NUMERIC_GENES.length] === 0) genes.length = PLAN_NUMERIC_GENES.length;
  if (genes.slice(RISE_NUMERIC_GENES.length).every((gene) => gene === 0)) genes.length = RISE_NUMERIC_GENES.length;
  if (genes.length === RISE_NUMERIC_GENES.length && genes[RETENTION_NUMERIC_GENES.length] === 0) genes.length = RETENTION_NUMERIC_GENES.length;
  if (genes.length === RETENTION_NUMERIC_GENES.length && genes[SIDE_NUMERIC_GENES.length] === 0) genes.length = SIDE_NUMERIC_GENES.length;
  if (genes.length === SIDE_NUMERIC_GENES.length && genes[FORK_NUMERIC_GENES.length] === 0) genes.length = FORK_NUMERIC_GENES.length;
  if (genes.length === FORK_NUMERIC_GENES.length && genes.slice(GAP_NUMERIC_GENES.length).every((gene) => gene === 0)) genes.length = GAP_NUMERIC_GENES.length;
  if (genes.length === GAP_NUMERIC_GENES.length && genes[AXIS_NUMERIC_GENES.length] === 0) genes.length = AXIS_NUMERIC_GENES.length;
  if (genes.length === AXIS_NUMERIC_GENES.length && genes[STEM_NUMERIC_GENES.length] === 0) {
    const hasStemGenes = genes.slice(CORE_NUMERIC_GENES.length, STEM_NUMERIC_GENES.length).some((gene) => gene !== 0);
    genes.length = hasStemGenes ? STEM_NUMERIC_GENES.length : CORE_NUMERIC_GENES.length;
  }
  const payload: {
    v: number;
    n: string;
    p: number;
    tf: number;
    lc: string;
    bc: string;
    tt: number[];
    ss?: string;
    g: number[];
    mp?: 1;
    la?: string;
  } = {
    v: 1,
    n: c.name,
    p: PHYLLO_LIST.indexOf(c.phyllotaxis),
    tf: TWIG_FORMS.indexOf(c.twigForm),
    lc: c.leafColor,
    bc: c.barkColor,
    tt: c.throughTint.map((v) => Math.round(v * 1000) / 1000),
    ss: c.scanSpecies,
    g: genes,
    ...(c.isMonocotPalm ? { mp: 1 as const } : {}),
    ...(c.latin ? { la: c.latin } : {}),
  };
  return `CDNA1-${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeCambiumDna(code: string): ResolvedCambiumDna {
  const trimmed = code.trim();
  if (!trimmed.startsWith("CDNA1-")) throw new Error("Invalid Cambium DNA prefix (expected CDNA1-)");
  const raw = JSON.parse(fromBase64Url(trimmed.slice(6))) as {
    v: number;
    n?: string;
    p?: number;
    tf?: number;
    lc?: string;
    bc?: string;
    tt?: [number, number, number];
    ss?: string;
    g?: number[];
    mp?: number;
    la?: string;
  };
  if (
    raw.v !== 1 ||
    !Array.isArray(raw.g) ||
    ![31, 37, 41, 47, CORE_NUMERIC_GENES.length, STEM_NUMERIC_GENES.length, AXIS_NUMERIC_GENES.length, GAP_NUMERIC_GENES.length, FORK_NUMERIC_GENES.length, SIDE_NUMERIC_GENES.length, RETENTION_NUMERIC_GENES.length, RISE_NUMERIC_GENES.length, PLAN_NUMERIC_GENES.length, SWEEP_NUMERIC_GENES.length, LEADER_NUMERIC_GENES.length, LOAD_NUMERIC_GENES.length, LIMIT_NUMERIC_GENES.length, WOOD_NUMERIC_GENES.length, FINE_NUMERIC_GENES.length, DORSAL_NUMERIC_GENES.length, FILL_NUMERIC_GENES.length, COMPETITION_NUMERIC_GENES.length, SPREAD_NUMERIC_GENES.length, BOUGH_NUMERIC_GENES.length, DEVELOPMENT_NUMERIC_GENES.length, CROWN_NUMERIC_GENES.length, JUVENILE_NUMERIC_GENES.length, BEND_NUMERIC_GENES.length, SUCCESSION_NUMERIC_GENES.length, LATERAL_NUMERIC_GENES.length, LIVE_NUMERIC_GENES.length, STEERING_NUMERIC_GENES.length, SUPPORT_NUMERIC_GENES.length, NUMERIC_GENES.length].includes(raw.g.length)
  ) {
    throw new Error("Malformed Cambium DNA payload");
  }
  const base: CambiumDna = { ...CAMBIUM_ARCHETYPES[0] };
  delete base.latin;
  delete base.isMonocotPalm;
  base.name = typeof raw.n === "string" && raw.n ? raw.n : "Hybrid";
  base.phyllotaxis = PHYLLO_LIST[clamp(Math.round(raw.p ?? 0), 0, PHYLLO_LIST.length - 1)];
  base.twigForm = TWIG_FORMS[clamp(Math.round(raw.tf ?? 0), 0, TWIG_FORMS.length - 1)];
  if (typeof raw.lc === "string") base.leafColor = raw.lc;
  if (typeof raw.bc === "string") base.barkColor = raw.bc;
  if (typeof raw.ss === "string") base.scanSpecies = raw.ss;
  if (raw.mp === 1) base.isMonocotPalm = true;
  if (typeof raw.la === "string" && raw.la) base.latin = raw.la;
  if (Array.isArray(raw.tt) && raw.tt.length === 3) base.throughTint = [raw.tt[0], raw.tt[1], raw.tt[2]];
  for (let i = 0; i < raw.g.length; i++) {
    const k = NUMERIC_GENES[i];
    (base as unknown as Record<string, number>)[k] = Number(raw.g[i]);
  }
  return clampDna(base);
}

const GENE_SPAN: Record<(typeof NUMERIC_GENES)[number], [number, number]> = {
  matureHeight: [1.5, 45],
  matureYears: [10, 44],
  divergenceDeg: [60, 180],
  budsPerNode: [1, 7],
  interwhorlRate: [0, 1],
  internodeLen: [0.14, 0.56],
  basalShootRate: [0, 1],
  apicalDominance: [0.1, 0.98],
  auxinDecay: [0, 1],
  favorBright: [0.1, 0.95],
  branchingLoss: [0.05, 0.7],
  sympodialRate: [0, 0.75],
  reiterationRate: [0, 0.85],
  phototropism: [0.1, 0.95],
  leaderGravitropism: [0.1, 1],
  lateralPlagiotropism: [0, 0.95],
  branchAngleDeg: [22, 98],
  branchAngleSpread: [3, 24],
  gnarl: [0, 0.95],
  pipeExponent: [1.94, 2.48],
  tipRadiusMm: [2.1, 7.2],
  woodStiffness: [0.04, 0.95],
  reactionWood: [0.05, 0.9],
  rootFlare: [0.05, 0.95],
  shadeTolerance: [0.08, 0.92],
  stubRetentionYears: [0, 8],
  foliageRetentionYears: [1, 5],
  sprayHang: [0, 0.95],
  leafScaleCm: [2, 26],
  leafDroop: [0, 0.95],
  barkPale: [0, 1],
  juvenileApical: [0.1, 0.98],
  crownBreakFrac: [0.08, 0.96],
  lowerLimbAngleDeg: [20, 118],
  curtainOrder: [1, 9],
  curtainLength: [0, 2.0],
  subCrownClumping: [0, 1],
  lateralExtension: [0.15, 1.5],
  hydraulicResistance: [0.55, 4.0],
  orderStiffnessDecay: [0.15, 1.0],
  foliageDensity: [0.25, 1.8],
  basalStems: [1, 16],
  basitony: [0, 1],
  roofFlattening: [0, 1],
  undersideLift: [0, 1],
  trunkLeanDeg: [0, 35],
  elbowRun: [0, 2.5],
  ethyleneSensitivity: [0.15, 0.92],
  thigmoThickening: [0.15, 0.92],
  scaffoldSpacing: [0, 0.10],
  clearStemFraction: [0, 0.70],
  axisPersistence: [0, 1],
  gapColonization: [0, 1],
  scaffoldForkRun: [0, 0.24],
  scaffoldDaughterRatio: [0, 0.96],
  scaffoldSideBranching: [0, 1],
  crownSupportRetention: [0, 1],
  scaffoldDaughterRise: [0, 1],
  scaffoldPlanForks: [1, 84],
  scaffoldPlanBoughs: [2, 10],
  scaffoldSweep: [0, 1],
  scaffoldLeaderRise: [0, 1],
  scaffoldLoadResponse: [0, 1],
  scaffoldCrownLimit: [0.8, 60],
  stemDiameterRatio: [0, 0.18],
  woodCrook: [0, 1],
  fineBranching: [0, 1],
  dorsalBranching: [0, 1],
  sprayFill: [0, 1],
  crownRecruitment: [0, 1],
  shootCohesion: [0, 1],
  shootGapResponse: [0, 1],
  innerShootReduction: [0, 1],
  boughCoordination: [0, 1],
  leaderReleaseHeight: [0, 60],
  terminalFan: [0, 1],
  sprayCompactness: [0, 1],
  crownLayerDepth: [0, 1],
  stemDrift: [0, 1],
  stemMaturation: [0, 1],
  crownLobing: [0, 1],
  lowerBoughRetention: [0, 1],
  juvenileCrownBase: [0, 0.65],
  juvenileStagger: [0, 1],
  juvenileSpread: [0, 1],
  juvenileSlenderness: [0, 1],
  branchBend: [0, 1],
  bendScale: [0, 1],
  bendInheritance: [0, 1],
  fineBend: [0, 1],
  leaderSuccession: [0, 1],
  forkAsymmetry: [0, 1],
  junctionResponse: [0, 1],
  lateGirth: [0, 1],
  secondaryBranching: [0, 1],
  axisTaper: [0, 1],
  liveLaterals: [0, 1],
  lateralClearance: [0, 1],
  lateralLight: [0, 1],
  supportTaper: [0, 1],
  growthMemory: [0, 1],
  shadeResponse: [0, 1],
};

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.35, 0.5, 0.25];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const b1 = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0");
  return `#${b1(r)}${b1(g)}${b1(b)}`;
}

/** Mutate a `CambiumDna` with Gaussian perturbations scaled by `rate` (`0..1`). */
export function mutateCambiumDna(dna: CambiumDna, rate: number, seed: number): CambiumDna {
  const rng = new Random(hashSeed(seed) ^ 0x41a3c91f);
  const out: CambiumDna = { ...dna, throughTint: [...dna.throughTint] as [number, number, number] };
  const r = clamp(rate, 0, 1);
  const mutateGene = (k: (typeof NUMERIC_GENES)[number]) => {
    if (!rng.chance(0.35 + 0.65 * r)) return;
    const [lo, hi] = GENE_SPAN[k];
    const delta = rng.gauss() * (hi - lo) * 0.16 * r;
    (out as unknown as Record<string, number>)[k] = clamp((dna[k] ?? 0) + delta, lo, hi);
  };
  CORE_NUMERIC_GENES.forEach(mutateGene);
  const lc = hexToRgb(dna.leafColor);
  out.leafColor = rgbToHex(
    lc[0] + rng.gauss() * 0.06 * r,
    lc[1] + rng.gauss() * 0.06 * r,
    lc[2] + rng.gauss() * 0.05 * r,
  );
  if (rng.chance(0.08 * r)) {
    out.phyllotaxis = PHYLLO_LIST[rng.int(PHYLLO_LIST.length)];
  }
  STEM_GENES.forEach(mutateGene);
  mutateGene("axisPersistence");
  mutateGene("gapColonization");
  FORK_GENES.forEach(mutateGene);
  mutateGene("scaffoldSideBranching");
  mutateGene("crownSupportRetention");
  mutateGene("scaffoldDaughterRise");
  if ((dna.scaffoldPlanForks ?? 0) > 0) {
    mutateGene("scaffoldPlanForks");
    if (dna.scaffoldPlanBoughs) mutateGene("scaffoldPlanBoughs");
    mutateGene("scaffoldSweep");
    if (dna.scaffoldLeaderRise) mutateGene("scaffoldLeaderRise");
  } else if (dna.scaffoldPlanBoughs) mutateGene("scaffoldPlanBoughs");
  if (dna.scaffoldLoadResponse) mutateGene("scaffoldLoadResponse");
  if (dna.scaffoldPlanForks && dna.scaffoldCrownLimit) mutateGene("scaffoldCrownLimit");
  if (dna.stemDiameterRatio) mutateGene("stemDiameterRatio");
  if (dna.woodCrook) mutateGene("woodCrook");
  if (dna.fineBranching) mutateGene("fineBranching");
  if (dna.dorsalBranching) mutateGene("dorsalBranching");
  if (dna.shootCohesion) mutateGene("shootCohesion");
  if (dna.crownRecruitment) mutateGene("crownRecruitment");
  if (dna.sprayFill) mutateGene("sprayFill");
  out.name = `${dna.name.replace(/\s+#\d+$/, "")} #${Math.abs(seed) % 1000}`;
  if (dna.shootGapResponse) mutateGene("shootGapResponse");
  if (dna.innerShootReduction) mutateGene("innerShootReduction");
  if (dna.boughCoordination) mutateGene("boughCoordination");
  if (dna.leaderReleaseHeight) mutateGene("leaderReleaseHeight");
  if (dna.terminalFan) mutateGene("terminalFan");
  if (dna.sprayCompactness) mutateGene("sprayCompactness");
  if (dna.crownLayerDepth) mutateGene("crownLayerDepth");
  if (dna.shadeResponse) mutateGene("shadeResponse");
  if (dna.stemDrift) mutateGene("stemDrift");
  if (dna.stemMaturation) mutateGene("stemMaturation");
  if (dna.crownLobing) mutateGene("crownLobing");
  if (dna.lowerBoughRetention) mutateGene("lowerBoughRetention");
  if (dna.juvenileCrownBase) mutateGene("juvenileCrownBase");
  if (dna.juvenileStagger) mutateGene("juvenileStagger");
  if (dna.juvenileSpread) mutateGene("juvenileSpread");
  if (dna.juvenileSlenderness) mutateGene("juvenileSlenderness");
  for (const k of BEND_GENES) if (dna[k]) mutateGene(k);
  for (const k of SUCCESSION_GENES) if (dna[k]) mutateGene(k);
  for (const k of LATERAL_GENES) if (dna[k]) mutateGene(k);
  if (dna.liveLaterals) mutateGene("liveLaterals");
  for (const k of STEERING_GENES) if (dna[k]) mutateGene(k);
  if (dna.supportTaper) mutateGene("supportTaper");
  if (dna.growthMemory) mutateGene("growthMemory");
  return clampDna(out);
}

/** Locus-coherent BLX-alpha crossover between two parent `CambiumDna` genomes. */
export function crossoverCambiumDna(a: CambiumDna, b: CambiumDna, seed: number): CambiumDna {
  const rng = new Random(hashSeed(seed) ^ 0x7bc291d3);
  const out: CambiumDna = { ...a, throughTint: [...a.throughTint] as [number, number, number] };
  const alpha = 0.25;
  const mixGene = (k: (typeof NUMERIC_GENES)[number]) => {
    const va = a[k] ?? 0;
    const vb = b[k] ?? 0;
    const lo = Math.min(va, vb);
    const hi = Math.max(va, vb);
    const pad = (hi - lo) * alpha;
    (out as unknown as Record<string, number>)[k] = rng.range(lo - pad, hi + pad);
  };
  CORE_NUMERIC_GENES.forEach(mixGene);
  out.phyllotaxis = rng.chance(0.5) ? a.phyllotaxis : b.phyllotaxis;
  out.twigForm = rng.chance(0.5) ? a.twigForm : b.twigForm;
  const la = hexToRgb(a.leafColor);
  const lb = hexToRgb(b.leafColor);
  const tl = rng.range(0.2, 0.8);
  out.leafColor = rgbToHex(la[0] + (lb[0] - la[0]) * tl, la[1] + (lb[1] - la[1]) * tl, la[2] + (lb[2] - la[2]) * tl);
  const ba = hexToRgb(a.barkColor);
  const bb = hexToRgb(b.barkColor);
  const tb = rng.range(0.2, 0.8);
  out.barkColor = rgbToHex(ba[0] + (bb[0] - ba[0]) * tb, ba[1] + (bb[1] - ba[1]) * tb, ba[2] + (bb[2] - ba[2]) * tb);
  for (let i = 0; i < 3; i++) {
    out.throughTint[i] = a.throughTint[i] + (b.throughTint[i] - a.throughTint[i]) * tl;
  }
  STEM_GENES.forEach(mixGene);
  mixGene("axisPersistence");
  mixGene("gapColonization");
  FORK_GENES.forEach(mixGene);
  mixGene("scaffoldSideBranching");
  mixGene("crownSupportRetention");
  mixGene("scaffoldDaughterRise");
  const scaffoldParent = rng.chance(0.5) ? a : b;
  out.scaffoldPlanForks = scaffoldParent.scaffoldPlanForks;
  out.scaffoldPlanBoughs = scaffoldParent.scaffoldPlanBoughs;
  out.scaffoldSweep = scaffoldParent.scaffoldSweep;
  out.scaffoldLeaderRise = scaffoldParent.scaffoldLeaderRise;
  out.scaffoldLoadResponse = scaffoldParent.scaffoldLoadResponse;
  out.scaffoldCrownLimit = scaffoldParent.scaffoldCrownLimit;
  // Zero selects the host size, so only interpolate between explicit diameter ratios.
  if (a.stemDiameterRatio && b.stemDiameterRatio) mixGene("stemDiameterRatio");
  else out.stemDiameterRatio = scaffoldParent.stemDiameterRatio;
  mixGene("woodCrook");
  mixGene("fineBranching");
  mixGene("dorsalBranching");
  if (a.shootCohesion || b.shootCohesion) mixGene("shootCohesion");
  if (a.crownRecruitment || b.crownRecruitment) mixGene("crownRecruitment");
  if (a.sprayFill || b.sprayFill) mixGene("sprayFill");
  if (a.shootGapResponse || b.shootGapResponse) mixGene("shootGapResponse");
  if (a.innerShootReduction || b.innerShootReduction) mixGene("innerShootReduction");
  if (a.boughCoordination || b.boughCoordination) mixGene("boughCoordination");
  if (a.leaderReleaseHeight || b.leaderReleaseHeight) mixGene("leaderReleaseHeight");
  if (a.terminalFan || b.terminalFan) mixGene("terminalFan");
  if (a.sprayCompactness || b.sprayCompactness) mixGene("sprayCompactness");
  if (a.crownLayerDepth || b.crownLayerDepth) mixGene("crownLayerDepth");
  if (a.shadeResponse || b.shadeResponse) mixGene("shadeResponse");
  if (a.stemDrift || b.stemDrift) mixGene("stemDrift");
  if (a.stemMaturation || b.stemMaturation) mixGene("stemMaturation");
  if (a.crownLobing || b.crownLobing) mixGene("crownLobing");
  if (a.lowerBoughRetention || b.lowerBoughRetention) mixGene("lowerBoughRetention");
  if (a.juvenileCrownBase || b.juvenileCrownBase) mixGene("juvenileCrownBase");
  if (a.juvenileStagger || b.juvenileStagger) mixGene("juvenileStagger");
  if (a.juvenileSpread || b.juvenileSpread) mixGene("juvenileSpread");
  if (a.juvenileSlenderness || b.juvenileSlenderness) mixGene("juvenileSlenderness");
  for (const k of BEND_GENES) if (a[k] || b[k]) mixGene(k);
  for (const k of SUCCESSION_GENES) if (a[k] || b[k]) mixGene(k);
  for (const k of LATERAL_GENES) if (a[k] || b[k]) mixGene(k);
  if (a.liveLaterals || b.liveLaterals) mixGene("liveLaterals");
  for (const k of STEERING_GENES) if (a[k] || b[k]) mixGene(k);
  if (a.supportTaper || b.supportTaper) mixGene("supportTaper");
  if (a.growthMemory || b.growthMemory) mixGene("growthMemory");
  out.name = `${a.name.split(" ")[0]} × ${b.name.split(" ")[0]}`;
  return clampDna(out);
}
