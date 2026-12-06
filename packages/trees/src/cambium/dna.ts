// Cambium developmental DNA: true biological genotype encoding meristem rules,
// hormone transport (auxin / Borchert-Honda), tropisms, wood biomechanics,
// shade self-pruning, and 3D twig morphology.
//
// Plain TypeScript + Math (no `three` dependency) so Node tests & workers run directly.

import { type TreeSpecies } from "../species.ts";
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

export function clampDna(d: CambiumDna): CambiumDna {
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
  };
}

export const CAMBIUM_ARCHETYPES: readonly CambiumDna[] = [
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
  },
];

const ARCHETYPE_BY_SPECIES_NAME: Record<string, string> = {
  Oak: "Pedunculate Oak",
  "Red oak": "Pedunculate Oak",
  "Coast live oak": "Coast Live Oak",
  "Holm oak": "Coast Live Oak",
  "Scots pine": "Scots Pine",
  "Stone pine": "Stone Pine",
  Spruce: "Norway Spruce",
  "Sitka spruce": "Norway Spruce",
  "White spruce": "Norway Spruce",
  "Douglas fir": "Douglas Fir",
  "Silver birch": "Silver Birch",
  "Weeping willow": "Weeping Willow",
  Beech: "European Beech",
  Plane: "Plane",
  Gorse: "Gorse",
  "Lombardy poplar": "Lombardy Poplar",
  Eucalyptus: "Eucalyptus",
  "Monterey cypress": "Monterey Cypress",
  "Western red cedar": "Western Red Cedar",
  "California sycamore": "California Sycamore",
  "Sugar maple": "Sugar Maple",
  "Sycamore maple": "Sugar Maple",
  "Norway maple": "Sugar Maple",
  Hawthorn: "Hawthorn",
};

const SPECIES_DNA_OVERRIDES: Record<string, Partial<CambiumDna>> = {
  "Eastern white pine": {
    phyllotaxis: "whorled",
    budsPerNode: 5,
    interwhorlRate: 0.14,
    apicalDominance: 0.82,
    auxinDecay: 0.28,
    crownBreakFrac: 0.88,
    branchAngleDeg: 78,
    lowerLimbAngleDeg: 94,
    lateralPlagiotropism: 0.82,
    shadeTolerance: 0.62,
    branchingLoss: 0.14,
    foliageRetentionYears: 4,
    foliageDensity: 1.02,
    subCrownClumping: 0.62,
    twigForm: "pine-tuft",
  },
  "Corsican pine": {
    phyllotaxis: "whorled",
    budsPerNode: 4,
    interwhorlRate: 0.15,
    apicalDominance: 0.54,
    auxinDecay: 0.64,
    crownBreakFrac: 0.46,
    branchAngleDeg: 66,
    lowerLimbAngleDeg: 86,
    shadeTolerance: 0.34,
    foliageDensity: 1.04,
    subCrownClumping: 0.68,
    lateralExtension: 0.84,
    twigForm: "pine-tuft",
  },
  "Aleppo pine": {
    phyllotaxis: "whorled",
    budsPerNode: 4,
    interwhorlRate: 0.30,
    apicalDominance: 0.42,
    auxinDecay: 0.70,
    sympodialRate: 0.48,
    reiterationRate: 0.50,
    crownBreakFrac: 0.36,
    lateralExtension: 1.02,
    leaderGravitropism: 0.62,
    gnarl: 0.60,
    branchAngleDeg: 58,
    shadeTolerance: 0.30,
    foliageDensity: 0.96,
    subCrownClumping: 0.54,
    twigForm: "pine-tuft",
  },
  "Torrey pine": {
    phyllotaxis: "whorled",
    budsPerNode: 3,
    interwhorlRate: 0.22,
    apicalDominance: 0.36,
    crownBreakFrac: 0.36,
    lateralExtension: 0.92,
    gnarl: 0.74,
    foliageDensity: 0.94,
    subCrownClumping: 0.72,
    twigForm: "pine-tuft",
  },
  "Monterey pine": {
    phyllotaxis: "whorled",
    budsPerNode: 4,
    interwhorlRate: 0.22,
    apicalDominance: 0.44,
    crownBreakFrac: 0.38,
    lateralExtension: 0.92,
    gnarl: 0.62,
    foliageDensity: 1.06,
    subCrownClumping: 0.68,
    twigForm: "pine-tuft",
  },
  "Subalpine fir": {
    phyllotaxis: "whorled",
    budsPerNode: 5,
    interwhorlRate: 0.12,
    apicalDominance: 0.94,
    auxinDecay: 0.16,
    lateralExtension: 0.32,
    branchAngleDeg: 82,
    lowerLimbAngleDeg: 102,
    shadeTolerance: 0.88,
    crownBreakFrac: 0.94,
    curtainOrder: 2,
    curtainLength: 0.35,
    foliageDensity: 1.38,
    sprayHang: 0.56,
    twigForm: "conifer-comb",
  },
  "Leyland cypress": {
    apicalDominance: 0.92,
    lateralExtension: 0.34,
    branchAngleDeg: 52,
    lowerLimbAngleDeg: 72,
    shadeTolerance: 0.86,
    foliageDensity: 1.42,
    twigForm: "scale-pad",
  },
  "Western hemlock": {
    apicalDominance: 0.88,
    lateralExtension: 0.48,
    branchAngleDeg: 78,
    lowerLimbAngleDeg: 98,
    curtainOrder: 2,
    curtainLength: 0.55,
    sprayHang: 0.76,
    leafDroop: 0.42,
    shadeTolerance: 0.86,
    foliageDensity: 1.24,
    twigForm: "conifer-comb",
  },
  "European larch": {
    phyllotaxis: "whorled",
    budsPerNode: 4,
    apicalDominance: 0.72,
    lateralExtension: 0.68,
    branchAngleDeg: 76,
    lowerLimbAngleDeg: 96,
    curtainOrder: 2,
    curtainLength: 0.68,
    sprayHang: 0.64,
    shadeTolerance: 0.56,
    branchingLoss: 0.16,
    foliageDensity: 1.02,
    crownBreakFrac: 0.84,
    twigForm: "conifer-comb",
  },
  "Sugar maple": {
    apicalDominance: 0.44,
    lateralExtension: 0.94,
    sympodialRate: 0.44,
    reiterationRate: 0.46,
    crownBreakFrac: 0.28,
    shadeTolerance: 0.68,
  },
  "Sycamore maple": {
    apicalDominance: 0.44,
    lateralExtension: 0.96,
    sympodialRate: 0.44,
    reiterationRate: 0.46,
    crownBreakFrac: 0.28,
    shadeTolerance: 0.66,
  },
  "Norway maple": {
    apicalDominance: 0.44,
    lateralExtension: 0.94,
    sympodialRate: 0.44,
    reiterationRate: 0.46,
    crownBreakFrac: 0.28,
    shadeTolerance: 0.68,
  },
  Aspen: {
    budsPerNode: 2,
    interwhorlRate: 0.56,
    apicalDominance: 0.68,
    lateralExtension: 0.62,
    crownBreakFrac: 0.36,
    branchingLoss: 0.14,
    reiterationRate: 0.40,
    favorBright: 0.72,
    shadeTolerance: 0.42,
    foliageDensity: 0.96,
    barkPale: 0.82,
  },
  Rowan: {
    matureYears: 30,
    budsPerNode: 2,
    internodeLen: 0.40,
    interwhorlRate: 0.52,
    apicalDominance: 0.46,
    lateralExtension: 0.86,
    crownBreakFrac: 0.28,
    reiterationRate: 0.52,
    branchingLoss: 0.12,
    shadeTolerance: 0.58,
    foliageRetentionYears: 3,
    foliageDensity: 1.22,
  },
  Hornbeam: {
    apicalDominance: 0.48,
    lateralExtension: 0.90,
    crownBreakFrac: 0.26,
    shadeTolerance: 0.72,
    foliageDensity: 1.18,
  },
  Ash: {
    apicalDominance: 0.52,
    lateralExtension: 0.88,
    crownBreakFrac: 0.30,
    shadeTolerance: 0.46,
  },
  "Black alder": {
    apicalDominance: 0.62,
    lateralExtension: 0.78,
    crownBreakFrac: 0.34,
    shadeTolerance: 0.54,
  },
  "Red alder": {
    apicalDominance: 0.64,
    lateralExtension: 0.76,
    crownBreakFrac: 0.36,
    shadeTolerance: 0.48,
  },
  "Southern magnolia": {
    apicalDominance: 0.58,
    lateralExtension: 0.84,
    crownBreakFrac: 0.26,
    shadeTolerance: 0.74,
    foliageDensity: 1.30,
  },
  "American sweetgum": {
    apicalDominance: 0.66,
    lateralExtension: 0.78,
    crownBreakFrac: 0.30,
    shadeTolerance: 0.56,
  },
  "Sea buckthorn": {
    budsPerNode: 3,
    interwhorlRate: 0.72,
    basalShootRate: 0.90,
    branchingLoss: 0.10,
    crownBreakFrac: 0.10,
    shadeTolerance: 0.62,
    foliageDensity: 1.28,
  },
  Elder: {
    budsPerNode: 4,
    interwhorlRate: 0.78,
    basalShootRate: 0.90,
    apicalDominance: 0.26,
    reiterationRate: 0.65,
    branchingLoss: 0.09,
    crownBreakFrac: 0.10,
    shadeTolerance: 0.72,
    foliageDensity: 1.32,
  },
  "Scotch broom": {
    budsPerNode: 3,
    interwhorlRate: 0.80,
    basalShootRate: 0.94,
    branchingLoss: 0.08,
    crownBreakFrac: 0.08,
    shadeTolerance: 0.62,
    foliageDensity: 1.36,
  },
  Blackthorn: {
    budsPerNode: 3,
    interwhorlRate: 0.76,
    basalShootRate: 0.92,
    branchingLoss: 0.09,
    crownBreakFrac: 0.10,
    shadeTolerance: 0.68,
    foliageDensity: 1.34,
  },
  Shrub: {
    budsPerNode: 3,
    interwhorlRate: 0.76,
    basalShootRate: 0.90,
    branchingLoss: 0.09,
    crownBreakFrac: 0.10,
    shadeTolerance: 0.68,
    foliageDensity: 1.32,
  },
};

function twigFormForSpecies(sp: TreeSpecies, spray: string): TwigForm {
  if (sp.leafKind === "small" && (sp.architecture === "conifer" || (sp.pads ?? 0) >= 0.7)) return "scale-pad";
  if (sp.architecture === "shrub" || (sp.leafKind === "small" && sp.height <= 8)) return "shrub-sprig";
  if (sp.leafKind === "pine") return "pine-tuft";
  if (sp.leafKind === "needle") return "conifer-comb";
  if (spray === "weeping" || sp.leafKind === "narrow") return "pendulous-lance";
  const lower = sp.name.toLowerCase();
  if (
    spray === "opposite" ||
    lower.includes("maple") ||
    lower.includes("plane") ||
    lower.includes("sycamore") ||
    lower.includes("sweetgum")
  ) {
    return "broad-palmate";
  }
  if (lower.includes("oak")) return "broad-lobed";
  return "broad-ovate";
}

/**
 * Compile any `TreeSpecies` row into a developmental `CambiumDna` blueprint.
 * Uses tuned biological archetypes for major guilds and morphological scaling for all 55+ species.
 */
export function speciesToCambiumDna(sp: TreeSpecies): CambiumDna {
  const look = scanLookOf(sp);
  if (sp.architecture === "palm") {
    return {
      ...CAMBIUM_ARCHETYPES[0],
      name: sp.name,
      latin: sp.latin,
      isMonocotPalm: true,
      matureHeight: sp.height,
      matureYears: 24,
      leafColor: sp.leafColor,
      barkColor: sp.barkColor,
      barkPale: sp.barkPale,
      throughTint: [...sp.throughTint] as [number, number, number],
      scanSpecies: sp.name,
    };
  }

  const aspect = sp.crownRadius / Math.max(0.5, sp.height);
  const mappedName = ARCHETYPE_BY_SPECIES_NAME[sp.name];
  const baseArch = mappedName ? CAMBIUM_ARCHETYPES.find((a) => a.name === mappedName) : undefined;
  if (baseArch) {
    const isPine = sp.leafKind === "pine";
    const isSpruceLike = sp.architecture === "conifer" && sp.leafKind === "needle";
    const isCongener = sp.name !== baseArch.scanSpecies;
    const estArchRH = clamp(
      0.18 + 0.68 * (1 - baseArch.apicalDominance) * (baseArch.lateralExtension / 0.85),
      0.14,
      0.78,
    );
    const archAspect = isCongener
      ? clamp(Math.pow(aspect / estArchRH, 1.35), 0.42, 1.30)
      : 1.0;
    const apicalDominance = isCongener
      ? clamp(0.50 * baseArch.apicalDominance + 0.50 * (0.28 + 0.68 * sp.leader), 0.18, 0.96)
      : baseArch.apicalDominance;
    const crownBreakFrac = isCongener
      ? clamp(Math.max(baseArch.crownBreakFrac, sp.crownBase / Math.max(1, sp.height)), 0.08, 0.94)
      : baseArch.crownBreakFrac;
    const shadeTolerance = isCongener
      ? clamp(
          isSpruceLike
            ? Math.max(0.55, 1 - sp.openness)
            : isPine
              ? Math.min(0.45, 1 - sp.openness)
              : 0.55 * baseArch.shadeTolerance + 0.45 * (1 - sp.openness),
          0.1,
          0.92,
        )
      : baseArch.shadeTolerance;
    const override = SPECIES_DNA_OVERRIDES[sp.name];
    return clampDna({
      ...baseArch,
      name: sp.name,
      latin: sp.latin,
      matureHeight: sp.height,
      leafColor: sp.leafColor,
      barkColor: sp.barkColor,
      barkPale: sp.barkPale,
      throughTint: [...sp.throughTint] as [number, number, number],
      leafScaleCm: clamp(look.needleCm ?? look.leafCm ?? baseArch.leafScaleCm, 2, 30),
      sprayHang: clamp(sp.sprayHang ?? look.hang ?? baseArch.sprayHang, 0, 1),
      gnarl: clamp(0.65 * baseArch.gnarl + 0.35 * sp.crooked, 0.04, 0.95),
      apicalDominance,
      crownBreakFrac,
      shadeTolerance,
      basalShootRate: clamp(Math.max(baseArch.basalShootRate, sp.stemShare ?? 0), 0, 1),
      lateralExtension: clamp(baseArch.lateralExtension * archAspect, 0.18, 1.4),
      branchAngleDeg: sp.limbAngle ? clamp(0.6 * baseArch.branchAngleDeg + 0.4 * sp.limbAngle[0], 16, 108) : baseArch.branchAngleDeg,
      lowerLimbAngleDeg: sp.limbAngle ? clamp(0.6 * baseArch.lowerLimbAngleDeg + 0.4 * sp.limbAngle[1], 20, 118) : baseArch.lowerLimbAngleDeg,
      twigForm: twigFormForSpecies(sp, look.spray),
      scanSpecies: sp.name,
      ...override,
    });
  }

  const isWhorledConifer = sp.architecture === "conifer";
  const isBroadleafPine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const isShrub = sp.architecture === "shrub";
  const isColumnar =
    !isShrub &&
    (aspect < 0.20 ||
      sp.shape === "flame" ||
      (sp.shape === "tendFlame" && aspect < 0.25) ||
      (sp.limbAngle !== undefined && sp.limbAngle[1] <= 35));

  const phyllo: CambiumPhyllotaxis = isWhorledConifer
    ? "whorled"
    : isBroadleafPine
      ? "spiral"
      : sp.phyllotaxis === "opposite"
        ? "opposite"
        : sp.phyllotaxis === "distichous"
          ? "distichous"
          : "spiral";

  const weep = sp.weep ?? 0;
  const sprayHang = clamp(sp.sprayHang ?? look.hang ?? weep * 0.85, 0, 1);
  const isSpruceLike = isWhorledConifer && (sp.leafKind === "needle" || sp.leafKind === "small") && sprayHang > 0.25;
  const curtainOrder = weep >= 0.42 ? 3 : isSpruceLike ? 2 : 9;
  const curtainLength =
    weep >= 0.42 ? clamp(0.48 + 1.05 * weep, 0.3, 1.8) : isSpruceLike ? clamp(0.25 + 0.65 * sprayHang, 0.2, 0.9) : 0;
  const isSmallTree = !isShrub && sp.height <= 12;
  const matureYears = isShrub
    ? sp.height >= 3.0
      ? 22
      : 18
    : isSmallTree
      ? clamp(Math.round(24 + Math.log2(Math.max(2, sp.height))), 24, 28)
      : clamp(Math.round(22 + Math.log2(Math.max(2, sp.height)) * 2.4), 22, 32);

  const apical = isColumnar
    ? clamp(0.86 + 0.12 * sp.leader, 0.86, 0.98)
    : isWhorledConifer
      ? clamp(0.74 + 0.23 * sp.leader, 0.58, 0.98)
      : isBroadleafPine
        ? clamp(0.30 + 0.42 * sp.leader, 0.28, 0.68)
        : isShrub
          ? 0.34
          : clamp(0.32 + 0.54 * sp.leader, 0.24, 0.94);

  const latExtBase = isColumnar
    ? clamp(aspect * 1.95, 0.18, 0.46)
    : isWhorledConifer
      ? clamp(0.26 + 0.52 * (1 - sp.leader) + 0.55 * aspect, 0.22, 0.88)
      : isBroadleafPine
        ? clamp(0.72 + 0.28 * (1 - sp.leader), 0.65, 0.98)
        : clamp(0.68 + 0.28 * (1 - sp.leader), 0.56, 1.02);

  const branchAngleDeg = sp.limbAngle
    ? clamp(0.55 * sp.limbAngle[0] + 0.45 * sp.branchAngle, 16, 102)
    : clamp(sp.branchAngle, 16, 96);
  const lowerLimbAngleDeg = sp.limbAngle
    ? clamp(sp.limbAngle[1], 20, 116)
    : clamp(branchAngleDeg + (isWhorledConifer ? 18 : 24), 20, 114);

  const curveUp = Math.max(0, sp.limbCurveBack ?? sp.limbCurve ?? 0) / 60;
  const crownBaseFrac = sp.crownBase / Math.max(1, sp.height);
  const crownBreakFrac = isShrub
    ? 0.14
    : isColumnar
      ? clamp(Math.max(0.82, crownBaseFrac), 0.78, 0.94)
      : isWhorledConifer && sp.leafKind === "pine"
        ? clamp(Math.max(crownBaseFrac < 0.24 ? 0.56 : 0.38, crownBaseFrac), 0.30, 0.90)
        : isWhorledConifer
          ? clamp(Math.max(sp.leader >= 0.85 ? 0.86 : 0.62, crownBaseFrac), 0.48, 0.94)
          : isBroadleafPine
            ? clamp(Math.max(crownBaseFrac, 0.24 + 0.26 * (sp.canopyLift ?? 0)), 0.22, 0.50)
            : clamp(0.22 + 0.24 * sp.leader + 0.30 * (sp.canopyLift ?? 0), 0.18, 0.64);

  const basalShootRate =
    isShrub || sp.stems > 1
      ? clamp(0.45 + 0.08 * sp.stems, 0.5, 0.92)
      : clamp((sp.stemShare ?? 0) * 0.85, 0, 0.8);

  const extraGnarl = (sp.zigzagRun ? 0.14 : 0) + Math.max(0, (sp.zigzag ?? 15) - 18) * 0.01;
  const shedBoost = sp.shed !== undefined ? 0.25 * (1 - sp.shed) : 0;

  return clampDna({
    name: sp.name,
    latin: sp.latin,
    matureHeight: sp.height,
    matureYears,
    phyllotaxis: phyllo,
    divergenceDeg: phyllo === "opposite" ? 90 : phyllo === "distichous" ? 180 : 137.5,
    budsPerNode: isWhorledConifer ? Math.round(clamp(sp.whorl || 4, 3, 7)) : isShrub ? 3 : phyllo === "opposite" ? 2 : 1,
    interwhorlRate: isWhorledConifer ? (sp.leafKind === "pine" ? 0.18 : 0.56) : 0.42,
    internodeLen: isShrub
      ? clamp(0.18 + 0.026 * sp.height, 0.18, 0.32)
      : isSmallTree
        ? clamp(0.25 + 0.008 * sp.height, 0.25, 0.36)
        : clamp(0.14 + 0.011 * sp.height, 0.15, 0.52),
    basalShootRate,
    apicalDominance: apical,
    auxinDecay: isColumnar
      ? 0.24
      : isWhorledConifer
        ? clamp(0.85 - 0.65 * sp.leader, 0.15, 0.86)
        : clamp(0.75 - 0.45 * sp.leader, 0.2, 0.88),
    favorBright: clamp(0.45 + 0.38 * sp.openness, 0.35, 0.85),
    branchingLoss:
      isShrub || isSmallTree
        ? clamp(0.08 + 0.12 * (1 - sp.branchiness), 0.08, 0.20)
        : clamp(0.18 + 0.22 * (1 - sp.branchiness), 0.1, 0.55),
    sympodialRate: isWhorledConifer
      ? clamp((1 - sp.leader) * 0.40, 0.03, 0.45)
      : clamp(0.22 + 0.36 * (1 - sp.leader) + extraGnarl * 0.4, 0.10, 0.64),
    reiterationRate: isWhorledConifer ? 0.12 : clamp(0.18 + 0.38 * (1 - sp.leader), 0.1, 0.62),
    lateralExtension: latExtBase,
    hydraulicResistance: isColumnar
      ? 2.05
      : isWhorledConifer
        ? clamp(1.30 + 1.35 * sp.leader, 1.15, 2.6)
        : clamp(1.14 + 0.38 * sp.leader, 1.10, 1.75),
    phototropism: isWhorledConifer ? 0.38 : clamp(0.44 + 0.28 * (1 - sp.leader), 0.3, 0.78),
    leaderGravitropism: clamp(0.42 + 0.54 * sp.leader + 0.18 * Math.max(0, sp.bend), 0.2, 0.98),
    lateralPlagiotropism: isColumnar
      ? 0.08
      : isWhorledConifer
        ? 0.78
        : clamp(0.18 + 0.55 * (sp.pads ?? 0) + (phyllo === "distichous" ? 0.25 : 0), 0.08, 0.86),
    branchAngleDeg,
    branchAngleSpread: clamp(sp.branchAngleSpread, 4, 24),
    gnarl: clamp(sp.crooked + extraGnarl, 0.06, 0.88),
    pipeExponent: clamp(2.38 - 0.22 * (1 - sp.leader), 2.12, 2.45),
    tipRadiusMm: sp.leafKind === "pine" ? 5.2 : isShrub ? 2.4 : clamp(2.8 + 1.8 * (1 - sp.leader), 2.6, 5.2),
    woodStiffness:
      curtainOrder <= 3
        ? clamp(0.42 + 0.34 * sp.stiffness, 0.28, 0.88)
        : clamp((0.24 + 0.54 * sp.stiffness) * (1 - 0.55 * weep), 0.08, 0.88),
    orderStiffnessDecay:
      weep >= 0.4
        ? clamp(0.58 - 0.30 * weep, 0.28, 0.65)
        : isWhorledConifer
          ? 0.86
          : clamp(0.60 + 0.22 * sp.stiffness, 0.45, 0.85),
    reactionWood:
      curtainOrder <= 3
        ? clamp(0.36 + 0.3 * sp.stiffness + 0.25 * curveUp, 0.2, 0.82)
        : clamp(0.28 + 0.35 * (0.5 + 0.5 * sp.bend) * (1 - 0.5 * weep) + 0.25 * curveUp, 0.12, 0.82),
    rootFlare: clamp(sp.buttress ?? (isShrub ? 0.1 : 0.38), 0.05, 0.95),
    juvenileApical: isShrub
      ? 0.38
      : isWhorledConifer
        ? clamp(0.82 + 0.16 * sp.leader, 0.72, 0.98)
        : clamp(0.55 + 0.35 * sp.leader, 0.42, 0.96),
    crownBreakFrac,
    lowerLimbAngleDeg,
    curtainOrder,
    curtainLength,
    subCrownClumping: clamp(
      0.65 * (sp.pads ?? 0) +
        0.60 * (sp.clusters ?? 0) +
        0.25 * (sp.lobes ?? 0) +
        (sp.leafKind === "pine" ? 0.42 : isWhorledConifer ? 0.22 : 0.30),
      0.1,
      0.88,
    ),
    shadeTolerance: clamp(
      isShrub
        ? 0.62 + 0.26 * (1 - sp.openness) + shedBoost
        : isBroadleafPine
          ? Math.max(0.44, 0.36 + 0.34 * (1 - sp.openness) + shedBoost)
          : isWhorledConifer && crownBaseFrac < 0.24
            ? Math.max(0.56, 0.65 * (1 - sp.openness) + 0.2 * sp.foliageDepth + shedBoost)
            : 0.65 * (1 - sp.openness) + 0.2 * sp.foliageDepth + shedBoost,
      0.12,
      0.90,
    ),
    stubRetentionYears: Math.round(clamp((sp.boleStubs ?? 0.2) * 5, 0, 7)),
    foliageRetentionYears:
      isBroadleafPine || isWhorledConifer || isShrub ? 4 : isSmallTree || weep > 0.4 ? 3 : 2,
    foliageDensity: clamp(0.58 + 0.72 * (1 - sp.openness) + 0.12 * sp.foliageDepth, 0.55, 1.40),
    twigForm: twigFormForSpecies(sp, look.spray),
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
    ...SPECIES_DNA_OVERRIDES[sp.name],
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

const NUMERIC_GENES = [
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
] as const;

export function encodeCambiumDna(dna: CambiumDna): string {
  const c = clampDna(dna);
  const payload = {
    v: 1,
    n: c.name,
    p: PHYLLO_LIST.indexOf(c.phyllotaxis),
    tf: TWIG_FORMS.indexOf(c.twigForm),
    lc: c.leafColor,
    bc: c.barkColor,
    tt: c.throughTint.map((v) => Math.round(v * 1000) / 1000),
    ss: c.scanSpecies,
    g: NUMERIC_GENES.map((k) => Math.round(c[k] * 1000) / 1000),
  };
  return `CDNA1-${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeCambiumDna(code: string): CambiumDna {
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
  };
  if (
    raw.v !== 1 ||
    !Array.isArray(raw.g) ||
    (raw.g.length !== 31 && raw.g.length !== 37 && raw.g.length !== NUMERIC_GENES.length)
  ) {
    throw new Error("Malformed Cambium DNA payload");
  }
  const base: CambiumDna = { ...CAMBIUM_ARCHETYPES[0] };
  base.name = typeof raw.n === "string" && raw.n ? raw.n : "Hybrid";
  base.phyllotaxis = PHYLLO_LIST[clamp(Math.round(raw.p ?? 0), 0, PHYLLO_LIST.length - 1)];
  base.twigForm = TWIG_FORMS[clamp(Math.round(raw.tf ?? 0), 0, TWIG_FORMS.length - 1)];
  if (typeof raw.lc === "string") base.leafColor = raw.lc;
  if (typeof raw.bc === "string") base.barkColor = raw.bc;
  if (typeof raw.ss === "string") base.scanSpecies = raw.ss;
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
  for (const k of NUMERIC_GENES) {
    if (!rng.chance(0.35 + 0.65 * r)) continue;
    const [lo, hi] = GENE_SPAN[k];
    const delta = rng.gauss() * (hi - lo) * 0.16 * r;
    (out as unknown as Record<string, number>)[k] = clamp(dna[k] + delta, lo, hi);
  }
  const lc = hexToRgb(dna.leafColor);
  out.leafColor = rgbToHex(
    lc[0] + rng.gauss() * 0.06 * r,
    lc[1] + rng.gauss() * 0.06 * r,
    lc[2] + rng.gauss() * 0.05 * r,
  );
  if (rng.chance(0.08 * r)) {
    out.phyllotaxis = PHYLLO_LIST[rng.int(PHYLLO_LIST.length)];
  }
  out.name = `${dna.name.replace(/\s+#\d+$/, "")} #${Math.abs(seed) % 1000}`;
  return clampDna(out);
}

/** Locus-coherent BLX-alpha crossover between two parent `CambiumDna` genomes. */
export function crossoverCambiumDna(a: CambiumDna, b: CambiumDna, seed: number): CambiumDna {
  const rng = new Random(hashSeed(seed) ^ 0x7bc291d3);
  const out: CambiumDna = { ...a, throughTint: [...a.throughTint] as [number, number, number] };
  const alpha = 0.25;
  for (const k of NUMERIC_GENES) {
    const va = a[k];
    const vb = b[k];
    const lo = Math.min(va, vb);
    const hi = Math.max(va, vb);
    const pad = (hi - lo) * alpha;
    (out as unknown as Record<string, number>)[k] = rng.range(lo - pad, hi + pad);
  }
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
  out.name = `${a.name.split(" ")[0]} × ${b.name.split(" ")[0]}`;
  return clampDna(out);
}
