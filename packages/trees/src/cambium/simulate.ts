// Cambium multi-year biological & biomechanical tree growth simulator.
//
// Grows trees flush-by-flush (year 1..N) from developmental DNA inside a shared
// 3D hemispherical SkyGrid: apical dominance + auxin decay, Borchert-Honda vigor
// allocation, phototropism + plagiotropism + gnarl, Shinozaki pipe thickening,
// incremental gravity sagging + reaction wood righting, epicormic reiteration,
// and shade self-pruning (`Drop`).
//
// Pure TypeScript + Math (no `three` dependency) so Node tests & workers run directly.

import { type CambiumDna, fullyWeeps, speciesToCambiumDna } from "./dna.ts";
import { BudCompetition, CrownSpace, crownDepthFraction } from "./crownSpace.ts";
import { GrowthPath } from "./direction.ts";
import { growSupportRings, SupportLoads, WOOD_DENSITY } from "./support.ts";
import { AnnualShoots } from "./annualShoots.ts";
import { BoughGrowth } from "./boughs.ts";
import { reduceInnerShoots, spreadShoots } from "./spread.ts";
import { MAX_RECRUITS, competeForLight, recruitCrown, shootTargets } from "./recruit.ts";
import { hitsObstacle, type Point, WoodIndex, sharedCollar } from "./clearance.ts";
import { advanceLateral, liveFamilies } from "./laterals.ts";
import { type ScaffoldNode, hasSpireTop, leavesFrom, planScaffold } from "./scaffold.ts";
import { CAMBIUM_SUN_CARDINALS, type CambiumLightVolume, type EnvironmentObstacle, SkyGrid, type SkyLightingSnapshot } from "./sky.ts";
import { growPalm } from "../palm.ts";
import { Random, hashSeed } from "../random.ts";
import { type TreeSpecies } from "../species.ts";
import { type Slope, type Stand } from "../stand.ts";
import { type LimbAnswer, type LimbLight } from "./slope.ts";
import { type CambiumScaffoldStats, type CambiumShynessStats, type GrownTree, type Skeleton, type TreeSize } from "../tree.ts";

const DEG = Math.PI / 180;
// budRelay entries 0 and 1 are ordinary and released buds, respectively.
const AXIAL_SUCCESSOR = 2;
const PERSISTENT_LATERAL = 3;
const GAP_LATERAL = 4;
const SCAFFOLD_LATERAL = 5;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

type V3 = [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * The light read on the grown wood is never taken as less than this. Under the tiered whorls of a single leader it is
 * at this floor along most of every bough, and the lowest light a side shoot could keep its leaves in was above the
 * floor: so the conifers that bear the most shade, which hold needles for years deep in their own crown, lost them on
 * all but the outer shoots, as a pine does. From the first shade tolerance up, the light a tiered leader's side shoots
 * need to keep their needles falls toward the floor, and from the second it is the floor: how long those needles are
 * held is then a matter of the shoot's age alone.
 */
const SKY_READING_FLOOR = 0.1, SHADE_BEARER_FROM = 0.5, SHADE_BEARER_FULL = 0.55;

/**
 * The top of a tiered leader (`hasSpireTop`). The fine twigs that finish a bough's end are as long on a bough of one
 * year as on one of thirty: on the youngest whorls they were longer than the boughs that bore them and stood over the
 * leader, so that the tree ended in a cup. A twig at a bough's own end is no longer than this share of the bough's
 * reach, which leaves every bough of more than about 0.6 m as it was. And the leader's own sprays stand, whatever
 * `sprayHang` the species' side shoots have: before, a spruce's hung from its tip.
 */
const YOUNG_TWIG_OF_BOUGH = 0.6;

/**
 * A bough's sprays at full `sprayTaper`. Past `TIP_SPRAYS_FROM` of the way along it they shorten, to `TIP_SPRAY_SIZE`
 * of their size at its end, where they keep `TIP_SPRAY_RISE` of their own rise and are lifted by `TIP_SPRAY_PITCH`.
 * Up to `OLD_SPRAYS_TO` of the way along it they hang by `OLD_SPRAY_HANG` times `sprayHang`, and less from there to
 * its end. Chosen blind (docs/CAMBIUM_BENCHMARK.md).
 */
const TIP_SPRAYS_FROM = 0.65, TIP_SPRAY_SIZE = 0.3, TIP_SPRAY_RISE = 0.4, TIP_SPRAY_PITCH = 0.05, OLD_SPRAYS_TO = 0.3, OLD_SPRAY_HANG = 1.2;

function clearsLowerBole(dna: CambiumDna, isExcurrentWhorled: boolean): boolean {
  return (dna.clearStemFraction ?? 0) > 0 ||
    (!isExcurrentWhorled && dna.basitony < 0.45 && dna.crownBreakFrac >= 0.42 && dna.shadeTolerance <= 0.42);
}

function len2(x: number, z: number): number {
  return Math.sqrt(x * x + z * z);
}

function len3(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

function norm(x: number, y: number, z: number): V3 {
  const l = len3(x, y, z);
  return l > 1e-9 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function normInto(x: number, y: number, z: number, out: [number, number, number]): void {
  const l = len3(x, y, z);
  if (l > 1e-9) {
    const inv = 1 / l;
    out[0] = x * inv;
    out[1] = y * inv;
    out[2] = z * inv;
  } else {
    out[0] = 0;
    out[1] = 1;
    out[2] = 0;
  }
}

function coneDirInto(ax: number, ay: number, az: number, angleRad: number, azimuthRad: number, out: [number, number, number]): void {
  const bx = Math.abs(ay) < 0.9 ? 0 : 1;
  const by = Math.abs(ay) < 0.9 ? 1 : 0;
  let px = -az * by;
  let py = az * bx;
  let pz = ax * by - ay * bx;
  const pl = len3(px, py, pz);
  if (pl > 1e-9) {
    const inv = 1 / pl;
    px *= inv;
    py *= inv;
    pz *= inv;
  } else {
    px = 0;
    py = 1;
    pz = 0;
  }
  const qx = ay * pz - az * py;
  const qy = az * px - ax * pz;
  const qz = ax * py - ay * px;
  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);
  const c = Math.cos(azimuthRad);
  const s = Math.sin(azimuthRad);
  normInto(
    ax * ca + (px * c + qx * s) * sa,
    ay * ca + (py * c + qy * s) * sa,
    az * ca + (pz * c + qz * s) * sa,
    out,
  );
}

function perpendicular(ax: number, ay: number, az: number): V3 {
  const bx = Math.abs(ay) < 0.9 ? 0 : 1;
  const by = Math.abs(ay) < 0.9 ? 1 : 0;
  const bz = 0;
  return norm(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
}

/** Preserve the funded run and fork. Only a blocked bud searches a
 * pair of shallow cones around the proposed bearing. */
export function annualPath(
  from: Point,
  heading: Point,
  length: number,
  phase: number,
  strength: number,
  fits: (x: number, y: number, z: number) => boolean,
): Point | undefined {
  const fx = from[0], fy = from[1], fz = from[2];
  const hx = heading[0], hy = heading[1], hz = heading[2];
  const dx0 = fx + length * hx, dy0 = fy + length * hy, dz0 = fz + length * hz;
  if (fits(dx0, dy0, dz0)) return [dx0, dy0, dz0];
  if (!strength) return undefined;
  const bx = Math.abs(hy) < 0.9 ? 0 : 1;
  const by = Math.abs(hy) < 0.9 ? 1 : 0;
  const pxRaw = -hz * by, pyRaw = hz * bx, pzRaw = hx * by - hy * bx;
  const pl = len3(pxRaw, pyRaw, pzRaw);
  const px = pl > 1e-9 ? pxRaw / pl : 0;
  const py = pl > 1e-9 ? pyRaw / pl : 1;
  const pz = pl > 1e-9 ? pzRaw / pl : 0;
  const qx = hy * pz - hz * py;
  const qy = hz * px - hx * pz;
  const qz = hx * py - hy * px;
  for (let ring = 1; ring <= 2; ring++) {
    const ang = strength * ring * Math.PI / 24;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (let k = 0; k < 8; k++) {
      const az = phase + k * Math.PI / 4;
      const c = Math.cos(az), s = Math.sin(az);
      const vx = hx * ca + (px * c + qx * s) * sa;
      const vy = hy * ca + (py * c + qy * s) * sa;
      const vz = hz * ca + (pz * c + qz * s) * sa;
      const vl = len3(vx, vy, vz);
      const nx = vl > 1e-9 ? vx / vl : 0;
      const ny = vl > 1e-9 ? vy / vl : 1;
      const nz = vl > 1e-9 ? vz / vl : 0;
      const tx = fx + length * nx, ty = fy + length * ny, tz = fz + length * nz;
      if (fits(tx, ty, tz)) return [tx, ty, tz];
    }
  }
  return undefined;
}

function coneDir(ax: number, ay: number, az: number, angleRad: number, azimuthRad: number): V3 {
  const [px, py, pz] = perpendicular(ax, ay, az);
  const qx = ay * pz - az * py;
  const qy = az * px - ax * pz;
  const qz = ax * py - ay * px;
  const ca = Math.cos(angleRad);
  const sa = Math.sin(angleRad);
  const c = Math.cos(azimuthRad);
  const s = Math.sin(azimuthRad);
  return norm(
    ax * ca + (px * c + qx * s) * sa,
    ay * ca + (py * c + qy * s) * sa,
    az * ca + (pz * c + qz * s) * sa,
  );
}

export interface CambiumTwigs {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  dx: Float32Array;
  dy: Float32Array;
  dz: Float32Array;
  ux: Float32Array;
  uy: Float32Array;
  uz: Float32Array;
  scale: Float32Array;
  baseRadius: Float32Array;
  sky: Float32Array;
  limbX: Float32Array;
  limbY: Float32Array;
  limbZ: Float32Array;
  seedVar: Float32Array;
  nodeIndex: Int32Array;
  /** Four canonical solar transmittances (`SW, NW, NE, SE`) packed `count * 4`. */
  sunVis4: Float32Array;
  /** World-space sub-crown lobe outward bent normals & outer-shell factor (`0..1`). */
  lobeNx: Float32Array;
  lobeNy: Float32Array;
  lobeNz: Float32Array;
  crownShell: Float32Array;
  /** Endogenous ethylene hormone concentration (`0..1`) at the parent node. */
  ethylene: Float32Array;
}

export interface CambiumShadowMap {
  data: Uint8Array;
  size: number;
  radiusM: number;
}

export interface CambiumTree {
  dna: CambiumDna;
  seed: number;
  years: number;
  origin: readonly [number, number, number];
  height: number;
  crownBase: number;
  crownRadius: number;
  trunkRadius: number;
  skeleton: Skeleton;
  scaffold?: CambiumScaffoldStats;
  scaffoldSlots?: Int32Array;
  /** Signed growth-slot ancestry before collinear sections are compacted. */
  liveScaffold?: Map<number, number>;
  shyness?: CambiumShynessStats;
  /** Node state matching `skeleton` indices: `1` = living wood, `2` = dead stub. */
  nodeState: Uint8Array;
  /** `1` on the scaffold plan's limbs (its stems, boughs and fork arms, not its side shoots), matching `skeleton` indices. */
  nodePlanned: Uint8Array;
  /** Four canonical solar transmittances per skeleton node (`skeleton.count * 4`). */
  nodeSunVis4: Float32Array;
  /** Endogenous ethylene hormone concentration (`0..1`) per skeleton node. */
  nodeEthylene: Float32Array;
  twigs: CambiumTwigs;
  shadowMap: CambiumShadowMap;
  lightVolume: CambiumLightVolume;
  growMs: number;
  /** The light each planned limb's leaves ended with, by limb (slope.ts); empty for a tree grown without a plan, none for a grove's. */
  limbs?: ReadonlyMap<number, LimbLight>;
}

export type GrowthAdvice = ReadonlyMap<number, { parent: number; heading: Point }>;

export interface SimulateTreeOptions {
  /** Local headings from an optional full-season rehearsal. */
  forecast?: GrowthAdvice;
  /** Optional diagnostic snapshots of one simulation after each annual flush,
   * before terminal pruning, finishing and size fitting. Arrays are copies.
   * Node indices persist across years. Do not re-enter the shared simulator. */
  onGrowthYear?: (frame: {
    year: number;
    years: number;
    x: Float64Array;
    y: Float64Array;
    z: Float64Array;
    radius: Float64Array;
    parent: Int32Array;
    alive: Uint8Array;
    birthYear: Uint16Array;
    /** Scaffold slot to persistent arena index, or -1 if not established. */
    installed?: Int32Array;
  }) => void;
  years?: number;
  /** The years a tree of its size is grown for, where `years` shows it at fewer. Its plan is laid out over these; its genes' own where not given. */
  life?: number;
  origin?: readonly [number, number, number];
  stand?: Stand;
  /** How the ground rises under the tree (`slopeOf`); level where there is none. */
  slope?: Slope;
  /** How its planned limbs answer the light they were found to have on that ground (slope.ts `limbAnswers`). */
  answers?: ReadonlyMap<number, LimbAnswer>;
  targetSize?: TreeSize;
  obstacles?: readonly EnvironmentObstacle[];
  windBias?: readonly [number, number];
  computeShadows?: boolean;
  /** Bake the 3D `32x16x32` canopy light volume & directional `sunVis4` without building the `128x128` ground shadow map. */
  computeLightVolume?: boolean;
  /** Return immediately after computing `limbs` (skips full skeleton/twig extraction; used for slope light probes). */
  limbsOnly?: boolean;
  /** Defer sub-crown lobe normals & cross-limb cleft shading (caller only measures crown dimensions or calls `finalizeTwigLobes` on the winner). */
  deferLobes?: boolean;
  /** Defer `bakeCanopyLightVolume`, `nodeSunVis4`, and `twigs.sunVis4` until `finalizeCambiumLight` is called on the winning tree. */
  deferLight?: boolean;
  /** Keep one upright lower bole below `max(crownBase, 1.3716)` compatible with a host Raile stump collider. */
  singleStem?: boolean;
  /** Override exact root-collar stem count (`1..16`, ignored when `singleStem` is true). */
  footStems?: number;
}

export interface GroveMemberSpec {
  dna: CambiumDna;
  seed: number;
  x: number;
  z: number;
  y?: number;
  years?: number;
  /** As `SimulateTreeOptions.life`. */
  life?: number;
  /** The crown base asked for, as a share of the tree's height (where a weeping crown's curtain ends). */
  hem?: number;
}

export interface SimulateGroveOptions {
  obstacles?: readonly EnvironmentObstacle[];
  windBias?: readonly [number, number];
  cellSize?: number;
}

// ---------------------------------------------------------------------------
// Internal per-tree mutable arena during annual flushes

export class TreeArena {
  dna: CambiumDna;
  seed: number;
  rng: Random;
  origin: readonly [number, number, number];
  totalYears: number;
  readonly maxNodes: number;
  private reqFootStems: number | undefined;
  private singleStemClearY = 0;
  private standEnclosed = false;
  slope?: Slope;
  private answers?: ReadonlyMap<number, LimbAnswer>;
  private life?: number;
  private activeLeanRad = 0;
  private scaffoldForkDistance = 0;
  private scaffoldSideBranching = 0;
  private scaffoldDaughterRise = 0;
  private scaffoldDaughterAnchor?: Int32Array;
  private plannedScaffold?: { nodes: ScaffoldNode[]; installed: Int32Array; next: number; path?: GrowthPath; families?: ReturnType<typeof liveFamilies> };
  forecast?: GrowthAdvice;
  private flushWood?: WoodIndex;
  readonly yearWood = new WoodIndex(1, true);
  private readonly elJitTmp = new Float64Array(3);
  private readonly scratchRng = new Random(0);
  private readonly joinedSwap = (to: number, at: number): boolean => this.joined(at, to);
  shyStats?: CambiumShynessStats;
  private plannedRadius?: Float32Array;
  /** `1` on the plan's limbs: its stems, boughs and the arms of its forks, not the side shoots it lays on them. */
  private plannedLimb?: Uint8Array;
  // The planner reserves clearance and stiffness at nominal size. Actual wood
  // grows within that envelope without changing bud placement or wind response.
  supportRadius?: Float64Array;
  annualShoots?: AnnualShoots;
  private supportLoads?: SupportLoads;
  private plannedFineRun?: Float32Array;
  private scaffoldForkUsed: Uint8Array;
  // Nonnegative arc length marks the first run of a primary lateral. Descendants
  // of its first terminal fork follow the ordinary branching schedule.
  private scaffoldRun: Float32Array;
  private structuralReach: Float32Array;
  private leanCos = 1;
  private leanSin = 0;

  count = 0;
  minLiveBud = 0;
  private liveNodeLen = 0;
  private liveNodes: Int32Array;
  private activeNodeLen = 0;
  private activeNodes: Int32Array;
  private hasStubs = false;
  px: Float64Array;
  py: Float64Array;
  pz: Float64Array;
  dx: Float64Array;
  dy: Float64Array;
  dz: Float64Array;
  twX: Float64Array;
  twY: Float64Array;
  twZ: Float64Array;

  parent: Int32Array;
  firstChild: Int32Array;
  nextSibling: Int32Array;
  order: Uint8Array;
  isCont: Uint8Array;
  birthYear: Uint16Array;
  alive: Uint8Array; // 0 dead/pruned, 1 live, 2 dead stub
  deadYears: Uint8Array;
  tBud: Uint8Array;
  rank: Uint16Array;
  az: Float64Array;

  segLen: Float64Array;
  distFromApex: Float64Array;
  hydPath: Float64Array;
  radius: Float64Array;
  prevRadius: Float64Array;
  pipeArea: Float64Array;
  heartArea: Float64Array;
  limbId: Int32Array;

  sky: Float64Array;
  skyDx: Float64Array;
  skyDy: Float64Array;
  skyDz: Float64Array;

  gatheredLight: Float64Array;
  liveCount: Int32Array;
  apicalSignal: Float64Array;
  mass: Float64Array;
  prevMass: Float64Array;
  cmX: Float64Array;
  cmZ: Float64Array;
  vigorIn: Float64Array;
  tVigor: Float64Array;
  ethylene: Float64Array;
  mechEthylene: Float64Array;
  private lastEthyleneYear = 0;
  private boughs?: BoughGrowth;
  private boughsBuf?: BoughGrowth;
  private plannedRadiusBuf?: Float32Array;
  private plannedLimbBuf?: Uint8Array;
  private plannedFineRunBuf?: Float32Array;
  private supportRadiusBuf?: Float64Array;
  private supportLoadsBuf?: SupportLoads;
  /** Reusable dense 3D grid / open-addressed hash table for `boughGrid` in `extractCambiumTree`. */
  exBoughCap = 4096;
  exBoughEpoch = 1;
  exBoughUsed = new Int32Array(4096);
  exBoughKeys = new Int32Array(4096);
  exBoughHead = new Int32Array(4096);
  exBoughHashLimb = new Int32Array(4096);
  exBoughNext = new Int32Array(1024);
  exBoughDense = new Int32Array(16384);
  exBoughCursor = new Int32Array(16384);
  exBoughSingle = new Int32Array(16384);
  exBoughData = new Float64Array(4096 * 4);
  readonly exBoughOut = new Float64Array(2);

  // Flat typed bud pool + per-node intrusive linked list
  budCount = 0;
  private liveBudCount = 0;
  private liveBudList: Int32Array;
  private budCap: number;
  firstBud: Int32Array;
  nextBud: Int32Array;
  budNode: Int32Array;
  budAz: Float64Array;
  budAngle: Float64Array;
  budEpi: Uint8Array;
  budRelay: Uint8Array;
  budAlive: Uint8Array;
  budVigor: Float64Array;
  budLocD: Float64Array;
  budLocP: Float64Array;
  budLocQ: Float64Array;

  // Per-node rotation deltas and scratch buffers for Phase G gravity bend & vigor apportionment
  private qx: Float64Array;
  private qy: Float64Array;
  private qz: Float64Array;
  private qw: Float64Array;
  private bendX: Float64Array;
  private bendY: Float64Array;
  private bendZ: Float64Array;
  private pruneStack: Int32Array;
  private pruneTipIdx: Int32Array;
  private pruneTipSc: Float64Array;
  private prunePerm: Int32Array;
  private tgtKind = new Uint8Array(64);
  private tgtIdx = new Int32Array(64);
  private tgtW = new Float64Array(64);
  private colTmp = new Float64Array(4);
  private elTmpS = new Float64Array(4);
  private elColTmp = new Float64Array(4);
  private elRepTmp = new Float64Array(4);
  private newNodesBuf = new Int32Array(8);
  private candBa = new Float64Array(10);
  private candAlign = new Float64Array(10);
  private dirTmp: [number, number, number] = [0, 1, 0];
  private budDirTmp: [number, number, number] = [0, 1, 0];
  private pruneBuckets = new Int32Array(128);
  private pruneHashKey = new Int32Array(32768);
  private pruneHashEpoch = new Int32Array(32768);
  private pruneHashNode = new Int32Array(32768);
  private pruneHashScore = new Float64Array(32768);
  private pruneEpoch = 1;
  private modHashOcc = new Uint32Array(1024);
  private modHashEpoch = new Int32Array(32768);
  private modHashKey = new Int32Array(32768);
  private modHashLimb = new Int32Array(32768);
  private modHashX = new Float64Array(32768);
  private modHashY = new Float64Array(32768);
  private modHashZ = new Float64Array(32768);
  private modEpoch = 1;
  private flushModActive = false;
  private flushModCell = 0.8;
  private flushModInvCell = 1 / 0.8;
  private lutBud = new Float64Array(257);
  private lutBudRel = new Float64Array(257);
  private lutQual = new Float64Array(257);
  private lutSize = new Float64Array(513);
  private lutPruneLc = new Float64Array(257);
  private cachedFavorBright = -1;
  private cachedSizeExp = -1;
  private cachedPruneExp = 0;

  constructor(
    dna: CambiumDna,
    seed: number,
    origin: readonly [number, number, number],
    totalYears: number,
    maxNodes = 9600,
    singleStemClearY = 0,
    reqFootStems?: number,
    standEnclosed = false,
    slope?: Slope,
    answers?: ReadonlyMap<number, LimbAnswer>,
    life?: number,
  ) {
    this.dna = dna;
    this.scaffoldForkDistance = (dna.scaffoldForkRun ?? 0) * dna.matureHeight;
    this.scaffoldDaughterRise = dna.scaffoldDaughterRise ?? 0;
    this.scaffoldSideBranching = (dna.scaffoldSideBranching ?? 0) || 0.40 * this.scaffoldDaughterRise;
    if (this.scaffoldDaughterRise > 0) this.scaffoldDaughterAnchor = new Int32Array(maxNodes);
    this.seed = seed;
    this.rng = new Random(hashSeed(seed) ^ 0x51a7c309);
    this.origin = origin;
    this.totalYears = totalYears;
    this.maxNodes = maxNodes;
    this.singleStemClearY = singleStemClearY;
    this.reqFootStems = reqFootStems;
    this.standEnclosed = standEnclosed;
    this.slope = slope;
    this.answers = answers;
    this.life = life;
    this.liveNodes = new Int32Array(maxNodes);
    this.activeNodes = new Int32Array(maxNodes);

    this.px = new Float64Array(maxNodes);
    this.py = new Float64Array(maxNodes);
    this.pz = new Float64Array(maxNodes);
    this.dx = new Float64Array(maxNodes);
    this.dy = new Float64Array(maxNodes);
    this.dz = new Float64Array(maxNodes);
    this.twX = new Float64Array(maxNodes);
    this.twY = new Float64Array(maxNodes);
    this.twZ = new Float64Array(maxNodes);

    this.parent = new Int32Array(maxNodes).fill(-1);
    this.firstChild = new Int32Array(maxNodes).fill(-1);
    this.nextSibling = new Int32Array(maxNodes).fill(-1);
    this.order = new Uint8Array(maxNodes);
    this.isCont = new Uint8Array(maxNodes);
    this.birthYear = new Uint16Array(maxNodes);
    this.alive = new Uint8Array(maxNodes);
    this.deadYears = new Uint8Array(maxNodes);
    this.tBud = new Uint8Array(maxNodes);
    this.rank = new Uint16Array(maxNodes);
    this.az = new Float64Array(maxNodes);

    this.segLen = new Float64Array(maxNodes);
    this.distFromApex = new Float64Array(maxNodes);
    this.hydPath = new Float64Array(maxNodes);
    this.radius = new Float64Array(maxNodes);
    this.prevRadius = new Float64Array(maxNodes);
    this.pipeArea = new Float64Array(maxNodes);
    this.heartArea = new Float64Array(maxNodes);
    this.limbId = new Int32Array(maxNodes);
    this.scaffoldRun = new Float32Array(maxNodes);
    this.scaffoldForkUsed = new Uint8Array(maxNodes);
    this.structuralReach = new Float32Array(maxNodes);

    this.sky = new Float64Array(maxNodes).fill(1);
    this.skyDx = new Float64Array(maxNodes);
    this.skyDy = new Float64Array(maxNodes).fill(1);
    this.skyDz = new Float64Array(maxNodes);

    this.gatheredLight = new Float64Array(maxNodes);
    this.liveCount = new Int32Array(maxNodes);
    this.apicalSignal = new Float64Array(maxNodes);
    this.mass = new Float64Array(maxNodes);
    this.prevMass = new Float64Array(maxNodes);
    this.cmX = new Float64Array(maxNodes);
    this.cmZ = new Float64Array(maxNodes);
    this.vigorIn = new Float64Array(maxNodes);
    this.tVigor = new Float64Array(maxNodes);
    this.ethylene = new Float64Array(maxNodes);
    this.mechEthylene = new Float64Array(maxNodes);

    this.budCap = maxNodes * 2;
    this.liveBudList = new Int32Array(this.budCap);
    this.firstBud = new Int32Array(maxNodes).fill(-1);
    this.nextBud = new Int32Array(this.budCap).fill(-1);
    this.budNode = new Int32Array(this.budCap);
    this.budAz = new Float64Array(this.budCap);
    this.budAngle = new Float64Array(this.budCap);
    this.budEpi = new Uint8Array(this.budCap);
    this.budRelay = new Uint8Array(this.budCap);
    this.budAlive = new Uint8Array(this.budCap);
    this.budVigor = new Float64Array(this.budCap);
    this.budLocD = new Float64Array(this.budCap);
    this.budLocP = new Float64Array(this.budCap);
    this.budLocQ = new Float64Array(this.budCap);

    this.qx = new Float64Array(maxNodes);
    this.qy = new Float64Array(maxNodes);
    this.qz = new Float64Array(maxNodes);
    this.qw = new Float64Array(maxNodes);
    this.qw.fill(1);
    this.bendX = new Float64Array(maxNodes);
    this.bendY = new Float64Array(maxNodes);
    this.bendZ = new Float64Array(maxNodes);
    this.pruneStack = new Int32Array(maxNodes);
    this.pruneTipIdx = new Int32Array(maxNodes);
    this.pruneTipSc = new Float64Array(maxNodes);
    this.prunePerm = new Int32Array(maxNodes);
    for (let k = 0; k <= 256; k++) {
      const x = Math.max(0.01, k * (1.66 / 256));
      this.lutBudRel[k] = Math.exp(0.76 * Math.log(x));
    }

    this.initSeedling();
  }

  /** Reset typed arrays across `[0..prevCount)` so single-tree grows reuse allocated memory bit-identically. */
  reset(
    dna: CambiumDna,
    seed: number,
    origin: readonly [number, number, number],
    totalYears: number,
    singleStemClearY = 0,
    reqFootStems?: number,
    standEnclosed = false,
    slope?: Slope,
    answers?: ReadonlyMap<number, LimbAnswer>,
    life?: number,
  ): void {
    const prevCount = this.count;
    if (prevCount > 0) {
      this.heartArea.fill(0, 0, prevCount);
      this.prevRadius.fill(0, 0, prevCount);
      this.prevMass.fill(0, 0, prevCount);
      this.qx.fill(0, 0, prevCount);
      this.qy.fill(0, 0, prevCount);
      this.qz.fill(0, 0, prevCount);
      this.qw.fill(1, 0, prevCount);
      this.ethylene.fill(0, 0, prevCount);
      this.mechEthylene.fill(0, 0, prevCount);
      this.boughs?.clearRange(prevCount);
      this.plannedRadius?.fill(0, 0, prevCount);
      this.plannedLimb?.fill(0, 0, prevCount);
      this.plannedFineRun?.fill(0, 0, prevCount);
      this.supportRadius?.fill(0, 0, prevCount);
      if (this.supportLoads) {
        this.supportLoads.mass.fill(0, 0, prevCount);
        this.supportLoads.mx.fill(0, 0, prevCount);
        this.supportLoads.mz.fill(0, 0, prevCount);
      }
    }
    this.lastEthyleneYear = 0;
    this.flushModActive = false;
    this.singleStemClearY = singleStemClearY;
    this.reqFootStems = reqFootStems;
    this.standEnclosed = standEnclosed;
    this.slope = slope;
    this.answers = answers;
    this.life = life;
    this.dna = dna;
    this.scaffoldForkDistance = (dna.scaffoldForkRun ?? 0) * dna.matureHeight;
    this.scaffoldDaughterRise = dna.scaffoldDaughterRise ?? 0;
    this.scaffoldSideBranching = (dna.scaffoldSideBranching ?? 0) || 0.40 * this.scaffoldDaughterRise;
    if (this.scaffoldDaughterRise > 0) this.scaffoldDaughterAnchor ??= new Int32Array(this.maxNodes);
    this.seed = seed;
    this.rng = new Random(hashSeed(seed) ^ 0x51a7c309);
    this.origin = origin;
    this.totalYears = totalYears;
    this.count = 0;
    this.budCount = 0;
    this.liveBudCount = 0;
    this.liveNodeLen = 0;
    this.activeNodeLen = 0;
    this.hasStubs = false;
    this.minLiveBud = 0;
    this.initSeedling();
  }

  private initSeedling(): void {
    // The arena is pooled, but a new seedling never inherits a previous tree's history.
    if (this.dna.boughCoordination || this.dna.shadeResponse) {
      if (this.boughsBuf) {
        this.boughsBuf.reconfigure(this.maxNodes, this.dna);
        this.boughs = this.boughsBuf;
      } else {
        this.boughs = this.boughsBuf = BoughGrowth.create(this.maxNodes, this.dna);
      }
    } else {
      this.boughs = undefined;
    }
    const { dna, origin, rng } = this;
    this.plannedScaffold = undefined;
    this.plannedRadius = undefined;
    this.plannedLimb = undefined;
    this.plannedFineRun = undefined;
    this.forecast = undefined;
    this.flushWood = undefined;
    this.shyStats = (dna.boughShyness ?? 0) > 0 ? { shootChecks: 0, shootSteered: 0, sprayChecks: 0, sprayTrimmed: 0 } : undefined;
    this.supportRadius = undefined;
    this.annualShoots = undefined;
    this.supportLoads = undefined;
    const tipR = dna.tipRadiusMm / 1000;
    const root = this.addNode(origin[0], origin[1], origin[2], -1, 0, false, 0, [0, 1, 0], 0, tipR);
    if (root < 0) return;
    this.tBud[root] = 0;

    // Basal multi-stem sprouting for basitonic shrubs or clumped trees
    const multiStem =
      this.singleStemClearY > 0
        ? 1
        : this.reqFootStems !== undefined
          ? clamp(Math.round(this.reqFootStems), 1, 16)
          : dna.basalStems >= 2
            ? dna.basalStems
            : dna.basalShootRate >= 0.65
              ? Math.round(3 + rng.range(0, 3))
              : dna.basalShootRate > 0.05 && rng.chance(dna.basalShootRate)
                ? rng.chance(0.55) ? 2 : 3
                : 1;

    const activeLeanDeg =
      dna.trunkLeanDeg > 0 && this.singleStemClearY <= 0 && !this.standEnclosed && multiStem === 1
        ? dna.trunkLeanDeg
        : 0;
    this.activeLeanRad = activeLeanDeg * DEG;
    if (activeLeanDeg > 0) {
      const LEAN_SALT = 0x6c65616e;
      const way = new Random(hashSeed(this.seed) ^ LEAN_SALT).next() * 2 * Math.PI;
      this.leanCos = Math.cos(way);
      this.leanSin = Math.sin(way);
    } else {
      this.leanCos = 1;
      this.leanSin = 0;
    }

    const shrubPlan = multiStem >= 2 && multiStem <= 16 && (dna.scaffoldPlanForks ?? 0) >= 1 && dna.basitony > 0.65;
    const allowMultiPlan =
      (multiStem >= 2 && multiStem <= 4 && dna.basitony < 0.45) ||
      shrubPlan;
    const wantsPlan = (dna.scaffoldPlanForks ?? 0) >= 1 || (dna.crownEnvelope ?? 0) > 0 || (dna.appressedHabit ?? 0) > 0;
    if ((multiStem === 1 || allowMultiPlan) && wantsPlan && Number.isFinite(dna.scaffoldPlanForks ?? 0)) {
      const lean = Math.sin(this.activeLeanRad);
      const planStems = shrubPlan ? clamp(dna.basalStems >= 2 ? Math.round(dna.basalStems) : multiStem, 2, dna.stoolShoots ? 16 : 6) : multiStem;
      const nodes = planScaffold(dna, this.seed, this.singleStemClearY, lean * this.leanCos, lean * this.leanSin, this.maxNodes, planStems, this.totalYears, this.answers, this.life && Math.max(this.life, this.totalYears));
      if (nodes.length < this.maxNodes) {
        const installed = new Int32Array(nodes.length).fill(-1);
        installed[0] = root;
        this.plannedRadius = this.plannedRadiusBuf ??= new Float32Array(this.maxNodes);
        this.plannedLimb = this.plannedLimbBuf ??= new Uint8Array(this.maxNodes);
        this.plannedFineRun = this.plannedFineRunBuf ??= new Float32Array(this.maxNodes);
        this.plannedScaffold = { nodes, installed, next: 1, families: liveFamilies(nodes, dna, this.seed),
          path: nodes[0].guide ? new GrowthPath(nodes, dna, this.seed, this.origin) : undefined };
        if (dna.supportTaper && (dna.growthMemory || dna.matureHeight > (dna.leaderReleaseHeight ?? 0))) {
          this.supportRadius = this.supportRadiusBuf ??= new Float64Array(this.maxNodes);
          if (dna.growthMemory) this.supportLoads = this.supportLoadsBuf ??= new SupportLoads(this.maxNodes);
          const slots = finishingSlots(dna);
          if (slots && dna.growthMemory && dna.shootGapResponse) {
            const strength = lateralSupport(dna, new CrownSpace(dna, this.origin).strength);
            if (strength) this.annualShoots = new AnnualShoots(dna, strength, slots);
          }
        }
        this.plannedFineRun[root] = 0;
        this.radius[root] = this.plannedRadius[root] = nodes[0].radius;
        return;
      }
    }

    const firstStep = clamp(dna.internodeLen * 0.85, dna.basitony >= 0.45 ? 0.09 : 0.14, 0.42);
    if (multiStem === 1) {
      let d: V3;
      if (this.singleStemClearY > 0) {
        d = [0, 1, 0];
      } else if (this.activeLeanRad > 0) {
        const j = rng.range(-0.04, 0.04) * dna.gnarl;
        const sinL = Math.sin(this.activeLeanRad);
        d = norm(sinL * this.leanCos + j, Math.cos(this.activeLeanRad), sinL * this.leanSin + j);
      } else {
        const lean = rng.range(0, 0.08 * dna.gnarl);
        const a = rng.range(0, Math.PI * 2);
        d = norm(lean * Math.cos(a), 1, lean * Math.sin(a));
      }
      const n1 = this.addNode(
        origin[0] + d[0] * firstStep,
        origin[1] + d[1] * firstStep,
        origin[2] + d[2] * firstStep,
        root,
        0,
        true,
        1,
        d,
        firstStep,
        tipR,
      );
      if (n1 >= 0) {
        this.tBud[n1] = 1;
        this.az[n1] = rng.range(0, Math.PI * 2);
      }
    } else {
      const baseTurn = rng.range(0, Math.PI * 2);
      for (let s = 0; s < multiStem; s++) {
        const a = baseTurn + (s * Math.PI * 2) / multiStem + rng.range(-0.25, 0.25);
        const tierT =
          s % 2 === 1
            ? 0.50 + 0.50 * (s / Math.max(1, multiStem - 1))
            : 0.45 * (s / Math.max(1, multiStem - 1));
        const tilt =
          dna.basitony >= 0.45
            ? (16 + 52 * tierT + rng.range(-5, 5)) * DEG
            : dna.basalShootRate >= 0.65
              ? rng.range(16, 36) * DEG
              : rng.range(8, 22) * DEG;
        const d = norm(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a));
        const st = this.addNode(
          origin[0] + d[0] * firstStep,
          origin[1] + d[1] * firstStep,
          origin[2] + d[2] * firstStep,
          root,
          0,
          true,
          1,
          d,
          firstStep,
          tipR,
        );
        if (st < 0) break;
        this.tBud[st] = 1;
        this.az[st] = a;
      }
    }
  }

  scaffoldIndices(): Int32Array | undefined {
    return this.plannedScaffold?.installed.slice();
  }

  mappedSlots(remap: Int32Array, count: number): Int32Array | undefined {
    const plan = this.plannedScaffold;
    if (!(this.dna.pathReview ?? 0) || !plan) return undefined;
    const slots = new Int32Array(count);
    for (let i = 1; i < plan.nodes.length; i++) {
      const k = plan.installed[i];
      if (k >= 0 && remap[k] >= 0) slots[remap[k]] = plan.nodes[i].sideShoot ? i : -i;
    }
    return slots;
  }

  liveScaffold(): Map<number, number> | undefined {
    const plan = this.plannedScaffold;
    if (!(this.dna.pathReview ?? 0) || !plan) return undefined;
    const parents = new Map<number, number>();
    const slot = (i: number) => (plan.nodes[i].sideShoot ? i : -i);
    for (let i = 1; i < plan.next; i++) {
      const n = plan.installed[i], p = plan.nodes[i].parent;
      if (n >= 0 && this.alive[n] === 1 && p >= 0 && this.parent[n] === plan.installed[p]) {
        parents.set(slot(i), p ? slot(p) : 0);
      }
    }
    return parents;
  }

  needsWood(year: number): boolean {
    if (year > this.totalYears) return false;
    if ((this.dna.pathReview ?? 0) > 0 && year >= 2 && this.count > 1) return true;
    const plan = this.plannedScaffold;
    if (!plan) return false;
    for (let i = plan.next; i < plan.nodes.length && plan.nodes[i].year <= year; i++) {
      if (plan.path?.competes(i)) return true;
      if (this.dna.lateralClearance && plan.families?.has(i)) return true;
    }
    return false;
  }

  indexWood(index: WoodIndex, from = 1): void {
    const review = this.dna.pathReview ?? 0;
    const usePlanR = review > 0 && Boolean(this.plannedScaffold && this.plannedRadius);
    index.indexTree(
      this.parent, this.alive, this.order, this.radius, this.plannedRadius,
      this.px, this.py, this.pz, from, this.count, usePlanR, this,
    );
  }

  /** How far the ground at (x, z) lies over the ground at the tree's foot: 0 on level ground. */
  rise(x: number, z: number): number {
    return this.slope ? this.slope[0] * (x - this.origin[0]) + this.slope[1] * (z - this.origin[2]) : 0;
  }

  /** The light the leaves of each arm of the plan have now: at the living ends of all that grows on it, and on from it. */
  limbLight(): Map<number, LimbLight> {
    const out = new Map<number, LimbLight>(), plan = this.plannedScaffold;
    if (!plan) return out;
    const limb = new Int32Array(this.count).fill(-1), named = new Int32Array(plan.nodes.length).fill(-1);
    for (let i = 1; i < plan.nodes.length; i++) {
      const n = plan.nodes[i];
      named[i] = n.limb ?? named[n.parent];
      if (plan.installed[i] >= 0) limb[plan.installed[i]] = named[i];
      if (named[i] >= 0 && !out.has(named[i])) out.set(named[i], { ...(named[n.parent] >= 0 ? { from: named[n.parent] } : {}), leaves: 0, sky: 0, x: 0, y: 0, z: 0 });
    }
    for (let i = 1; i < this.count; i++) {
      if (limb[i] < 0 && this.parent[i] >= 0) limb[i] = limb[this.parent[i]];
      if (limb[i] < 0 || this.alive[i] !== 1 || this.firstChild[i] >= 0) continue;
      const sum = out.get(limb[i])!;
      sum.leaves++;
      sum.sky += this.sky[i];
      sum.x += this.skyDx[i];
      sum.y += this.skyDy[i];
      sum.z += this.skyDz[i];
    }
    // (Each arm's into the one it grows on, the last first: its number is the higher.)
    for (const k of [...out.keys()].sort((a, b) => b - a)) {
      const arm = out.get(k)!, on = arm.from === undefined ? undefined : out.get(arm.from);
      if (on) for (const v of ["leaves", "sky", "x", "y", "z"] as const) on[v] += arm[v];
    }
    return out;
  }

  private joined(at: number, to: number): boolean {
    return sharedCollar(this.parent, this.px, this.py, this.pz, i => Math.max(this.radius[i], this.plannedRadius?.[i] ?? 0), at, to);
  }

  advanceScaffold(year: number, grid: SkyGrid, index?: WoodIndex): void {
    const plan = this.plannedScaffold;
    if (!plan) return;
    const wood = index ? { index, tree: this, parent: (slot: number) => plan.installed[slot], parentOf: (i: number) => this.parent[i], joined: (at: number, to: number) => this.joined(at, to) } : undefined;
    while (plan.next < plan.nodes.length && plan.nodes[plan.next].year <= year) {
      const i = plan.next++;
      const family = plan.families?.get(i);
      if (family) {
        const base = plan.path?.states[family.root];
        if (base && family.tips.length === 1 && family.tips[0].parent === family.root) {
          family.tips[0].heading = base.direction;
        }
        const decision = advanceLateral(family, plan.nodes, i, this.dna, year, grid, slot => {
          const p = plan.installed[slot];
          return p >= 0 && this.alive[p] === 1 ? [this.px[p], this.py[p], this.pz[p]] : undefined;
        }, wood);
        if (!decision.node) continue;
        plan.nodes[i] = decision.node;
      }
      const node = plan.nodes[i];
      const parent = plan.installed[node.parent];
      if (parent < 0) continue;
      const from = plan.nodes[node.parent].point;
      let dx = node.point[0] - from[0], dy = node.point[1] - from[1], dz = node.point[2] - from[2];
      if (plan.path && node.order && !family) {
        const step = plan.path.extend(i, [this.px[parent], this.py[parent], this.pz[parent]], grid, year, wood);
        if (!step) continue;
        [dx, dy, dz] = step;
      }
      const turn = this.forecast?.get(i);
      if (turn && node.sideShoot && turn.parent === node.parent) {
        const [u, v, w] = turn.heading;
        const fLen = len3(dx, dy, dz);
        const start: Point = [this.px[parent], this.py[parent], this.pz[parent]];
        const end: Point = [start[0] + u * fLen, start[1] + v * fLen, start[2] + w * fLen];
        if (!grid.obstacleShapes.some(o => o.kind === "block" && hitsObstacle(start, end, node.radius, o))) {
          dx = u * fLen; dy = v * fLen; dz = w * fLen;
          const state = plan.path?.states[i];
          if (state) state.direction = [u, v, w];
          if (family) for (const tip of family.tips) if (tip.parent === i) tip.heading = [u, v, w];
        }
      }
      let x = this.px[parent] + dx, y = this.py[parent] + dy, z = this.pz[parent] + dz;
      if (grid.hasObstacles) {
        let ob = grid.obstacleForce(x, y, z);
        const stepLen = len3(dx, dy, dz);
        if (!ob.blocked && (ob.fx !== 0 || ob.fy !== 0 || ob.fz !== 0) && stepLen > 1e-6) {
          const [ux, uy, uz] = norm(dx + ob.fx * stepLen, dy + ob.fy * stepLen, dz + ob.fz * stepLen);
          const minDy = node.order === 0 ? 0.35 : -1;
          const [sx, sy, sz] = uy < minDy ? norm(ux, minDy, uz) : [ux, uy, uz];
          dx = sx * stepLen; dy = sy * stepLen; dz = sz * stepLen;
          x = this.px[parent] + dx; y = this.py[parent] + dy; z = this.pz[parent] + dz;
          ob = grid.obstacleForce(x, y, z);
        }
        if (ob.blocked && node.order === 0 && stepLen > 1e-6) {
          let ax = 0, az = 0;
          for (const o of grid.obstacleShapes) {
            if (o.kind !== "block") continue;
            ax += x - o.center[0];
            az += z - o.center[2];
          }
          const hLen = Math.hypot(ax, az);
          const [hx, hz] = hLen > 1e-5 ? [ax / hLen, az / hLen] : [-1, 0];
          const [sx, sy, sz] = norm(dx + hx * stepLen * 1.4, Math.max(dy, 0.45 * stepLen), dz + hz * stepLen * 1.4);
          dx = sx * stepLen; dy = sy * stepLen; dz = sz * stepLen;
          x = this.px[parent] + dx; y = this.py[parent] + dy; z = this.pz[parent] + dz;
          ob = grid.obstacleForce(x, y, z);
        }
        if (ob.blocked) continue;
      }
      if (this.slope && node.order > 0) {
        // (A limb that meets the hill goes on along it.)
        const least = this.origin[1] + clamp(0.045 * this.dna.matureHeight, 0.08, 0.8) + this.rise(x, z);
        if (y < least && this.py[parent] < least + 0.5 * len3(dx, dy, dz)) {
          y = least;
          dy = y - this.py[parent];
        }
      }
      const len = len3(dx, dy, dz);
      const index = this.addNode(x, y, z, parent, node.order, node.continuation, year, norm(dx, dy, dz), len, node.radius);
      if (index < 0) break;
      plan.installed[i] = index;
      if (plan.path?.competes(i)) {
        plan.path.space.claim(x - this.origin[0], y - this.origin[1], z - this.origin[2], plan.path.bough[i]);
      }
      if (wood) this.indexWood(wood.index, index);
      this.plannedRadius![index] = node.radius;
      this.plannedLimb![index] = node.sideShoot ? 0 : 1;
      this.plannedFineRun![index] = 0;
      for (let b = 0; b < node.buds; b++) {
        this.addBud(index, this.az[index] + b * GOLDEN_ANGLE, this.dna.branchAngleDeg * DEG);
      }
    }
  }

  /** Whether this node is one of the scaffold plan's limbs, rather than a side shoot of the plan's or a bud's own growth. */
  isPlannedLimb(i: number): boolean {
    return !!this.plannedScaffold && this.plannedLimb![i] === 1;
  }

  isPlannedCollar(i: number): boolean {
    return !!this.plannedScaffold && this.plannedRadius![i] > 0 &&
      ((this.dna.scaffoldLeaderRise ?? 0) > 0 || (this.dna.scaffoldLoadResponse ?? 0) > 0 ||
        (this.dna.crownEnvelope ?? 0) > 0 || (this.dna.limbSubdivision ?? 0) > 0 || (this.dna.appressedHabit ?? 0) > 0);
  }

  scaffoldStats(): CambiumScaffoldStats | undefined {
    const plan = this.plannedScaffold;
    if (!plan) return undefined;
    // Count the original woody daughters that actually established. A smaller
    // lateral cannot replace a blocked daughter or turn a single axis into a major fork.
    const daughters = new Uint8Array(plan.next);
    let establishedForks = 0;
    for (let k = 1; k < plan.next; k++) {
      const i = plan.installed[k];
      const { parent, sideShoot }: ScaffoldNode = plan.nodes[k];
      if (sideShoot || i < 0 || this.alive[i] !== 1 || plan.nodes[parent].order === 0) continue;
      const p = plan.installed[parent];
      if (p >= 0 && this.alive[p] === 1 && ++daughters[parent] === 2) establishedForks++;
    }
    return { plannedForks: Math.round(clamp(this.dna.scaffoldPlanForks ?? 0, 0, 84)), establishedForks };
  }

  private growBudPool(): void {
    const newCap = this.budCap * 2;
    const growI = (a: Int32Array, fill = 0) => {
      const n = new Int32Array(newCap);
      if (fill !== 0) n.fill(fill);
      n.set(a);
      return n;
    };
    const growU = (a: Uint8Array) => {
      const n = new Uint8Array(newCap);
      n.set(a);
      return n;
    };
    const growF = (a: Float64Array) => {
      const n = new Float64Array(newCap);
      n.set(a);
      return n;
    };
    this.nextBud = growI(this.nextBud, -1);
    this.liveBudList = growI(this.liveBudList);
    this.budNode = growI(this.budNode);
    this.budAz = growF(this.budAz);
    this.budAngle = growF(this.budAngle);
    this.budEpi = growU(this.budEpi);
    this.budRelay = growU(this.budRelay);
    this.budAlive = growU(this.budAlive);
    this.budVigor = growF(this.budVigor);
    this.budLocD = growF(this.budLocD);
    this.budLocP = growF(this.budLocP);
    this.budLocQ = growF(this.budLocQ);
    this.budCap = newCap;
  }

  addNode(
    x: number,
    y: number,
    z: number,
    parent: number,
    order: number,
    isCont: boolean,
    year: number,
    d: V3,
    len: number,
    r: number,
  ): number {
    if (this.count >= this.maxNodes) return -1;
    const i = this.count++;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.dx[i] = d[0];
    this.dy[i] = d[1];
    this.dz[i] = d[2];
    this.parent[i] = parent;
    this.firstChild[i] = -1;
    this.nextSibling[i] = -1;
    this.firstBud[i] = -1;
    this.order[i] = order;
    this.isCont[i] = isCont ? 1 : 0;
    this.birthYear[i] = year;
    this.alive[i] = 1;
    this.liveNodes[this.liveNodeLen++] = i;
    this.activeNodes[this.activeNodeLen++] = i;
    this.deadYears[i] = 0;
    this.tBud[i] = 0;
    this.rank[i] = parent >= 0 && isCont ? this.rank[parent] + 1 : 0;
    this.twX[i] = 0;
    this.twY[i] = 0;
    this.twZ[i] = 0;
    this.heartArea[i] = 0;
    this.prevMass[i] = 0;
    this.qx[i] = 0;
    this.qy[i] = 0;
    this.qz[i] = 0;
    this.qw[i] = 1;
    this.mass[i] = 0;
    this.cmX[i] = x;
    this.cmZ[i] = z;
    this.gatheredLight[i] = 0;
    this.liveCount[i] = 0;
    this.apicalSignal[i] = 0;
    this.distFromApex[i] = 0;
    this.pipeArea[i] = 0;
    this.sky[i] = 1;
    this.skyDx[i] = 0;
    this.skyDy[i] = 1;
    this.skyDz[i] = 0;
    const parentMechEth = parent >= 0 ? this.mechEthylene[parent] * 0.72 : 0;
    this.ethylene[i] = parentMechEth;
    this.mechEthylene[i] = parentMechEth;
    this.segLen[i] = len;
    if (this.plannedScaffold) {
      this.plannedRadius![i] = 0;
      this.plannedLimb![i] = 0;
      this.plannedFineRun![i] = this.plannedRadius![parent] > 0 ? len : this.plannedFineRun![parent] + len;
    }
    if (this.scaffoldDaughterRise > 0) this.scaffoldDaughterAnchor![i] = 0;
    if (this.scaffoldForkDistance > 0 || this.scaffoldSideBranching > 0) {
      const inherited = parent < 0 ? -1 : this.order[parent] === 0 ? 0 : this.scaffoldRun[parent];
      this.scaffoldRun[i] = order === 1 && inherited >= 0 ? inherited + len : -1;
    }
    const trunkCond = 0.62 + 0.38 * this.dna.apicalDominance;
    const latRes = this.dna.hydraulicResistance * (1 + 0.08 * Math.max(0, order - 1));
    const juncLoss = !isCont && order >= 1 ? Math.min(0.20, this.dna.matureHeight * 0.012) * this.dna.hydraulicResistance : 0;
    // Excurrent high-apical conifers taper conically via uniform lateral resistance; decurrent domes climb vertically via vaulting boughs
    const vertShare = this.dna.apicalDominance < 0.72 && d[1] > 0 ? d[1] * d[1] : 0;
    const effResRate = (1 - vertShare) * latRes + vertShare * trunkCond;
    const treeHeightAllom = clamp((this.dna.matureHeight - 3.0) / 5.0, 0, 1);
    const lowCollarFactor =
      parent >= 0 && this.order[parent] === 0 && order === 1 && this.dna.apicalDominance < 0.70 && treeHeightAllom > 0.02
        ? 1 + 0.50 * treeHeightAllom * clamp(1 - (y - this.origin[1]) / Math.max(1.0, this.dna.matureHeight * this.dna.crownBreakFrac), 0, 1)
        : 1;
    this.hydPath[i] =
      parent < 0
        ? 0
        : this.hydPath[parent] +
          (order === 0
            ? len * trunkCond
            : (len * effResRate + (1 - vertShare) * juncLoss) * lowCollarFactor);
    this.radius[i] = r;
    this.prevRadius[i] = r;
    this.limbId[i] = parent < 0 || order === 0 ? i : this.order[parent] === 0 ? i : this.limbId[parent];
    if (this.scaffoldSideBranching > 0 && this.limbId[i] === i) this.scaffoldForkUsed[i] = 0;
    if (parent >= 0) {
      this.nextSibling[i] = this.firstChild[parent];
      this.firstChild[parent] = i;
      const div = this.dna.divergenceDeg * DEG;
      this.az[i] = isCont ? (this.az[parent] + div) % (Math.PI * 2) : (this.az[parent] + GOLDEN_ANGLE) % (Math.PI * 2);
    } else {
      this.az[i] = 0;
    }
    return i;
  }

  addBud(node: number, azimuth: number, angleRad: number, isEpicormic = false, isRelay = false): number {
    if (this.budCount >= this.budCap) this.growBudPool();
    const idx = this.budCount++;
    this.budNode[idx] = node;
    this.budAz[idx] = azimuth;
    this.budAngle[idx] = angleRad;
    const ca = Math.cos(angleRad);
    const sa = Math.sin(angleRad);
    this.budLocD[idx] = ca;
    this.budLocP[idx] = sa * Math.cos(azimuth);
    this.budLocQ[idx] = sa * Math.sin(azimuth);
    this.budEpi[idx] = isEpicormic ? 1 : 0;
    this.budRelay[idx] = isRelay ? 1 : 0;
    this.budAlive[idx] = 1;
    this.budVigor[idx] = 0;
    this.nextBud[idx] = this.firstBud[node];
    this.firstBud[node] = idx;
    this.liveBudList[this.liveBudCount++] = idx;
    return idx;
  }

  private compactNodes(): void {
    const { alive, liveNodes, activeNodes } = this;
    let lw = 0;
    let aw = 0;
    let stubs = false;
    const n = this.activeNodeLen;
    for (let k = 0; k < n; k++) {
      const idx = activeNodes[k];
      const st = alive[idx];
      if (st === 1) {
        liveNodes[lw++] = idx;
        activeNodes[aw++] = idx;
      } else if (st === 2) {
        activeNodes[aw++] = idx;
        stubs = true;
      }
    }
    this.liveNodeLen = lw;
    this.activeNodeLen = aw;
    this.hasStubs = stubs;
  }

  private markDeadSubtree(rootIdx: number, keepStub: boolean): void {
    const { dna, pruneStack, alive, deadYears, segLen, tBud, firstBud, nextBud, budAlive, firstChild, nextSibling } = this;
    let sp = 0;
    pruneStack[sp++] = rootIdx;
    let first = true;
    while (sp > 0) {
      const u = pruneStack[--sp];
      if (alive[u] === 0) continue;
      if (first && keepStub && dna.stubRetentionYears > 0 && segLen[u] <= 0.85) {
        alive[u] = 2;
        deadYears[u] = 1;
        this.hasStubs = true;
      } else {
        alive[u] = 0;
      }
      tBud[u] = 0;
      for (let bi = firstBud[u]; bi !== -1; bi = nextBud[bi]) {
        budAlive[bi] = 0;
      }
      first = false;
      for (let c = firstChild[u]; c !== -1; c = nextSibling[c]) {
        pruneStack[sp++] = c;
      }
    }
  }

  splatFoliage(grid: SkyGrid, year: number): void {
    const { dna, liveNodeLen, liveNodes, birthYear, firstChild, tBud, order, px, py, pz, radius, segLen } = this;
    // Scale leaf optical cross-section with shoot scale & voxel resolution so compact shrubs (`small grid.cell`) don't self-extinguish at 100x optical density
    const shootScale = clamp(dna.internodeLen / 0.40, 0.35, 1.15);
    const cellScale = clamp(Math.pow(grid.cell / 0.92, 1.25), 0.24, 1.12);
    const baseLeafArea =
      clamp(0.65 + 0.055 * dna.leafScaleCm, 0.70, 1.85) *
      clamp(0.78 + 0.22 * dna.foliageDensity, 0.82, 1.15) *
      shootScale *
      cellScale;
    const keepYears = dna.foliageRetentionYears;
    for (let li = 1; li < liveNodeLen; li++) {
      const i = liveNodes[li];
      const age = year - birthYear[i];
      const isTip = firstChild[i] === -1 || tBud[i] === 1;
      if (isTip || (order[i] >= 1 && age <= keepYears)) {
        const w = isTip ? 1.0 : (order[i] === 1 ? 0.32 : 0.55) * (1 - age / (keepYears + 1));
        grid.splatLeaf(px[i], py[i], pz[i], baseLeafArea * w);
      } else if (radius[i] > 0.015) {
        grid.splatWood(px[i], py[i], pz[i], radius[i], segLen[i]);
      }
    }
  }

  senseLightAndSignals(
    grid: SkyGrid,
    year: number,
    windBias?: readonly [number, number],
  ): { maxTopY: number; totalLive: number } {
    this.flushWindBias = windBias;
    const {
      liveNodeLen,
      liveNodes,
      dna,
      alive,
      px,
      py,
      pz,
      sky,
      skyDx,
      skyDy,
      skyDz,
      gatheredLight,
      liveCount,
      apicalSignal,
      distFromApex,
      mass,
      cmX,
      cmZ,
      birthYear,
      tBud,
      firstBud,
      nextBud,
      budAlive,
      order,
      radius,
      segLen,
      firstChild,
      nextSibling,
      isCont,
    } = this;
    const originY = this.origin[1];
    let maxTopY = originY;
    const totalLive = liveNodeLen;

    const tmpS = this.elTmpS;
    for (let li = 0; li < liveNodeLen; li++) {
      const i = liveNodes[li];
      if (py[i] > maxTopY) maxTopY = py[i];
      if (firstBud[i] !== -1) {
        let prevB = -1;
        let bi = firstBud[i];
        while (bi !== -1) {
          const nxt = nextBud[bi];
          if (budAlive[bi] !== 1) {
            if (prevB === -1) firstBud[i] = nxt;
            else nextBud[prevB] = nxt;
          } else {
            prevB = bi;
          }
          bi = nxt;
        }
      }
      if (firstBud[i] !== -1 || tBud[i] === 1) {
        grid.sampleInto(px[i], py[i], pz[i], tmpS);
        sky[i] = tmpS[0];
        skyDx[i] = tmpS[1];
        skyDy[i] = tmpS[2];
        skyDz[i] = tmpS[3];
      } else {
        sky[i] = grid.sampleSky(px[i], py[i], pz[i]);
      }
    }

    const keepYears = dna.foliageRetentionYears;
    const brachyYears = Math.round(
      clamp(1.2 + 0.48 * dna.foliageRetentionYears + 0.90 * dna.reiterationRate + 0.55 * dna.shadeTolerance, 2, 4),
    );
    const brachySkyMin = clamp(0.38 - 0.16 * dna.shadeTolerance, 0.20, 0.36);
    const annual = year > this.lastEthyleneYear ? this.boughs : undefined;
    const auxDecayFactor = dna.auxinDecay * 0.14;
    for (let li = liveNodeLen - 1; li >= 0; li--) {
      const i = liveNodes[li];
      const age = year - birthYear[i];
      const hasTerm = tBud[i] === 1;
      const hasLiveBud = firstBud[i] !== -1;
      const skyVal = sky[i];
      const isBrachy = !hasTerm && !hasLiveBud && (order[i] === 2 || order[i] === 3) && age <= brachyYears && skyVal >= brachySkyMin;
      const isFoliated = hasTerm || hasLiveBud || (order[i] >= 1 && age <= keepYears) || isBrachy;
      annual?.start(i, px[i], py[i], pz[i], skyVal, isFoliated ? (hasTerm ? 1 : 0.6) : 0);
      let q = 0;
      if (isFoliated) {
        const sky75 = Math.sqrt(skyVal * Math.sqrt(skyVal));
        q = (0.4 * skyVal + 0.6 * sky75) * (hasTerm ? 1.15 : isBrachy && age > keepYears ? 0.48 : 0.72);
      }
      let lc = 1;
      let ap = hasTerm ? 1.0 : 0.0;
      let dApex = hasTerm ? 0 : 99;

      const r = radius[i];
      const foliageMass = isFoliated ? 0.14 : 0;
      const segMass = Math.PI * r * r * segLen[i] * WOOD_DENSITY + foliageMass;
      // Keep the reserved mass for steering and wind. Ring deposition
      // must only feel the weight of wood that has actually grown.
      if (this.supportLoads) {
        const section = this.supportRadius![i] || dna.tipRadiusMm / 1000;
        this.supportLoads.mass[i] = Math.PI * section * section * segLen[i] * WOOD_DENSITY + foliageMass;
      }
      let mSum = segMass;
      let mxSum = segMass * px[i];
      let mzSum = segMass * pz[i];

      for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        annual?.include(i, c);
        q += gatheredLight[c];
        lc += liveCount[c];
        mSum += mass[c];
        mxSum += mass[c] * cmX[c];
        mzSum += mass[c] * cmZ[c];
        if (isCont[c]) {
          const ax = segLen[c] * auxDecayFactor;
          const decay = 1 / (1 + ax + 0.5 * ax * ax);
          ap = Math.max(ap, apicalSignal[c] * decay);
          dApex = Math.min(dApex, distFromApex[c] + segLen[c]);
        }
      }

      gatheredLight[i] = q;
      liveCount[i] = lc;
      apicalSignal[i] = ap;
      distFromApex[i] = dApex;
      mass[i] = mSum;
      cmX[i] = mSum > 1e-9 ? mxSum / mSum : px[i];
      cmZ[i] = mSum > 1e-9 ? mzSum / mSum : pz[i];
    }

    if (year > this.lastEthyleneYear) {
      const wMag = windBias ? clamp(len2(windBias[0], windBias[1]), 0, 2) : 0;
      const wDirX = wMag > 1e-4 ? windBias![0] / wMag : 0;
      const wDirZ = wMag > 1e-4 ? windBias![1] / wMag : 0;
      const origX = this.origin[0];
      const origZ = this.origin[2];
      const matH = Math.max(1, dna.matureHeight);
      const shadeTol = Math.max(0.15, dna.shadeTolerance);
      const shadeScale = 0.28 - 0.10 * dna.shadeTolerance;
      const invCrownSpan = 1 / Math.max(1, matH * 0.28);
      const ethSens = dna.ethyleneSensitivity;
      const senSens = 0.42 + 0.58 * ethSens;
      const ethArr = this.ethylene;
      const mechArr = this.mechEthylene;
      const dyArr = this.dy;
      const hydArr = this.hydPath;

      for (let li = 0; li < liveNodeLen; li++) {
        const i = liveNodes[li];
        const ordI = order[i];
        const skyI = sky[i];
        const hFrac = clamp((py[i] - originY) / matH, 0, 1.2);
        const lever = len2(cmX[i] - px[i], cmZ[i] - pz[i]);
        const horizSin = Math.sqrt(Math.max(0, 1 - dyArr[i] * dyArr[i]));
        const rMm = Math.max(2, radius[i] * 1000);
        const cantileverStrain =
          ordI === 0
            ? lever * 0.04
            : clamp((lever * horizSin * 0.05) / Math.max(0.25, rMm * 0.025 + 0.35), 0, 0.16);

        let windTerm = 0;
        if (wMag > 1e-4) {
          const windwardDot = clamp(-((px[i] - origX) * wDirX + (pz[i] - origZ) * wDirZ) * invCrownSpan, -1, 1);
          const windwardFactor = 1 + 0.30 * windwardDot;
          const trunkMoment = ordI === 0 ? 0.28 * wMag * (1 - 0.45 * hFrac) : 0;
          windTerm = wMag * (0.35 + 0.65 * skyI) * (0.50 + 0.50 * hFrac) * windwardFactor * 0.72 + trunkMoment;
        }
        const mechSyn = ethSens * (windTerm + cantileverStrain);
        mechArr[i] = clamp(0.45 * mechArr[i] + mechSyn, 0, 1);

        const shadeDeficit = skyI < dna.shadeTolerance ? ((dna.shadeTolerance - skyI) / shadeTol) * shadeScale : 0;
        const lowSky = ordI >= 1 && skyI < 0.26 ? 0.18 * ((0.26 - skyI) / 0.26) : 0;
        const hydMetric = (hydArr[i] * dna.hydraulicResistance) / matH;
        const hydSenescence = clamp((hydMetric - 1.75) * 0.08, 0, 0.28) * (ordI === 0 ? 0.20 : 1.0);
        const senSyn = senSens * (shadeDeficit + lowSky + hydSenescence);

        ethArr[i] = clamp(0.45 * ethArr[i] + mechSyn + senSyn, 0, 1);
      }
      annual?.develop(this, liveNodes, liveNodeLen, grid);
      this.lastEthyleneYear = year;
    }

    return { maxTopY, totalLive };
  }

  selfPrune(year: number, maxTopY: number): void {
    const { dna, pruneStack, alive, order, parent, firstChild, nextSibling } = this;
    const tipArea = Math.pow(dna.tipRadiusMm / 1000, dna.pipeExponent);

    // Advance age of existing deadwood stubs and drop expired ones
    if (this.hasStubs && dna.stubRetentionYears > 0) {
      const aLen = this.activeNodeLen;
      const aNodes = this.activeNodes;
      const wTier = dna.whorlTiering ?? 0;
      const maxDeadAge = wTier > 0 ? dna.stubRetentionYears + Math.round(dna.matureYears * wTier * 0.70) : dna.stubRetentionYears;
      for (let k = 1; k < aLen; k++) {
        const i = aNodes[k];
        if (alive[i] === 2) {
          this.deadYears[i]++;
          if (this.deadYears[i] > maxDeadAge) {
            alive[i] = 0;
          }
        }
      }
    }

    if (year < 3) {
      if (this.hasStubs) this.compactNodes();
      return;
    }

    const topLocal = Math.max(1.5, maxTopY - this.origin[1]);
    const isExcurrentWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65;
    const highBoleClear = clearsLowerBole(dna, isExcurrentWhorled);
    const inferredClearFrac =
      dna.basitony >= 0.45
        ? 0.01
        : isExcurrentWhorled
          ? dna.shadeTolerance >= 0.74
            ? 0.02
            : 0.44 * Math.pow(1 - dna.shadeTolerance, 1.25)
          : highBoleClear
            ? clamp(dna.crownBreakFrac * 0.94, 0.28, 0.68)
            : dna.apicalDominance < 0.60
              ? 0.10
              : 0.42 * (1 - dna.shadeTolerance);
    const clearFrac = dna.clearStemFraction || inferredClearFrac;
    const maxLowLight =
      isExcurrentWhorled
        ? 1.8 + 1.8 * dna.shadeTolerance + (dna.subCrownClumping > 0.4 ? 3.2 : 0)
        : 1.2 + 1.2 * dna.shadeTolerance + (highBoleClear ? 2.6 : 0);

    // Gentle light-starvation threshold calibrated for interior bare wood segments
    const dropRatio = (dna.basitony >= 0.45 ? 0.018 : 0.03) + 0.14 * Math.pow(1 - dna.shadeTolerance, 1.35);
    const pruneExp = isExcurrentWhorled ? -0.78 : -0.68;
    const { lutPruneLc } = this;
    if (this.cachedPruneExp !== pruneExp) {
      this.cachedPruneExp = pruneExp;
      for (let k = 1; k <= 256; k++) {
        lutPruneLc[k] = Math.exp(pruneExp * Math.log(k));
      }
    }

    // Precompute heights of highest living Order-1 limbs off Order-0 trunk via trunk-only walk (~30 nodes vs full tree)
    let topOrder1Y = -1e9;
    let secondOrder1Y = -1e9;
    let tsp = 0;
    pruneStack[tsp++] = 0;
    while (tsp > 0) {
      const t = pruneStack[--tsp];
      for (let c = firstChild[t]; c !== -1; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        if (order[c] === 0) {
          pruneStack[tsp++] = c;
        } else if (order[c] === 1) {
          const hy = this.py[c];
          if (hy > topOrder1Y) {
            secondOrder1Y = topOrder1Y;
            topOrder1Y = hy;
          } else if (hy > secondOrder1Y) {
            secondOrder1Y = hy;
          }
        }
      }
    }

    const lLen = this.liveNodeLen;
    const lNodes = this.liveNodes;
    const origY = this.origin[1];
    const minProtY = dna.basitony >= 0.45 ? 0.02 : Math.min(1.45, dna.matureHeight * 0.075);
    const isNotWhorled = !isExcurrentWhorled;
    const isWhorled = isExcurrentWhorled;
    let killedAny = false;
    for (let li = 1; li < lLen; li++) {
      const c = lNodes[li];
      if (alive[c] !== 1 || order[c] === 0 || (this.plannedScaffold && this.plannedRadius![c] > 0)) continue;
      const age = year - this.birthYear[c];
      if (age < 2) continue;

      const ordC = order[c];
      const skyC = this.sky[c];
      const radC = this.radius[c];
      const glC = this.gatheredLight[c];
      const relH = (this.py[c] - origY) / topLocal;
      if (
        isNotWhorled &&
        ordC === 1 &&
        !(highBoleClear && relH < clearFrac) &&
        (radC >= 0.015 || glC >= 0.90) &&
        skyC >= 0.20 &&
        this.py[c] - origY >= minProtY
      ) {
        continue;
      }

      const lc = Math.max(1, this.liveCount[c]);
      const avgLight = glC / lc;
      const meanLight =
        lc <= 1
          ? glC
          : lc <= 256
            ? glC * lutPruneLc[lc]
            : glC * Math.exp(pruneExp * Math.log(lc));
      const lowCompPoint = 0.48 - 0.34 * dna.shadeTolerance + (highBoleClear ? 0.22 : 0);
      const lowerCrownSenescence =
        dna.basitony < 0.45 &&
        ordC === 1 &&
        age >= (highBoleClear ? 4 : 6) &&
        topLocal >= 6.0 &&
        relH < clearFrac &&
        this.py[c] + 0.6 < secondOrder1Y &&
        (isWhorled || skyC < (highBoleClear ? 0.64 : 0.30)) &&
        (avgLight < lowCompPoint || glC < maxLowLight);
      const keepBridge =
        isNotWhorled &&
        ordC >= 2 &&
        ordC <= 3 &&
        (skyC >= 0.20 || (ordC === 2 && radC >= 0.010 && !highBoleClear)) &&
        avgLight >= dropRatio * 0.32;
      const underLit = !keepBridge && (meanLight < dropRatio || lowerCrownSenescence);
      const interiorBare =
        dna.basitony < 0.45 &&
        ordC >= 3 &&
        age > dna.foliageRetentionYears + 4 &&
        skyC < 0.16 &&
        glC < 0.14;

      // Keep the clear bole, planned wood and old leafless wood rules separate
      // from slow losses on still-productive laterals.
      const shed = ordC >= 2 && this.boughs ? this.boughs.shed(c, underLit) : underLit;
      if (shed || interiorBare) {
        const p = parent[c];
        if (p >= 0) {
          this.heartArea[p] += Math.max(tipArea, this.pipeArea[c]) * 0.45;
        }
        const wTier = dna.whorlTiering ?? 0;
        const minStubR = wTier > 0 ? mix(0.011, 0.0022, wTier) : 0.011;
        const keepStub = ordC === 1 && radC >= minStubR && dna.stubRetentionYears > 0;
        this.markDeadSubtree(c, keepStub);
        killedAny = true;
      }
    }

    if (killedAny || this.hasStubs) {
      this.compactNodes();
    }

    // Expire old dormant non-epicormic buds (shaded or aged out on old wood) and compact liveBudList
    let writeIdx = 0;
    const lbl = this.liveBudList;
    const lbc = this.liveBudCount;
    for (let k = 0; k < lbc; k++) {
      const bi = lbl[k];
      if (this.budAlive[bi] !== 1) continue;
      const nd = this.budNode[bi];
      if (alive[nd] !== 1) {
        this.budAlive[bi] = 0;
        continue;
      }
      const budAge = year - this.birthYear[nd];
      if (this.budEpi[bi] === 0 && (budAge > 6 || (budAge > 4 && this.sky[nd] < 0.30))) {
        this.budAlive[bi] = 0;
        continue;
      }
      lbl[writeIdx++] = bi;
    }
    this.liveBudCount = writeIdx;
  }

  /**
   * Exact Euclidean 27-neighbor spatial territory self-thinning on outer Order >= 2 terminal shoots.
   * Eliminates witch's-broom pom-pom tip bundles while preserving top-lit dominant leaders.
   */
  pruneCrowdedTips(year: number, minAge = 0): void {
    const { dna, liveNodeLen, liveNodes, alive, order, px, py, pz, radius, birthYear, limbId } = this;
    const isExcurrentWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65;
    if (liveNodeLen < 24 || isExcurrentWhorled || (dna.matureHeight < 4.5 && !((dna.scaffoldPlanForks ?? 0) >= 1 && dna.basitony > 0.65))) return;
    const minIntraDist = clamp(0.33 - 0.04 * dna.shadeTolerance, 0.29, 0.33) * clamp(dna.internodeLen / 0.35, 0.42, 1.02);
    const crossMult = dna.subCrownClumping > 0.28 && dna.curtainLength < 0.8 ? 1 + 0.52 * dna.subCrownClumping : 1.0;
    const minInterDist = minIntraDist * crossMult;
    const minIntraD2 = minIntraDist * minIntraDist;
    const minInterD2 = minInterDist * minInterDist;
    const invCell = 1 / Math.max(0.24, minInterDist);
    const hKey = this.pruneHashKey;
    const hEp = this.pruneHashEpoch;
    const hNode = this.pruneHashNode;
    const hScore = this.pruneHashScore;
    const ox = this.origin[0];
    const oy = this.origin[1];
    const oz = this.origin[2];

    const tipIdx = this.pruneTipIdx;
    const tipSc = this.pruneTipSc;
    const permAll = this.prunePerm;
    const buckets = this.pruneBuckets;
    let totalPruned = 0;
    for (let pass = 0; pass < 5; pass++) {
      let tipLen = 0;
      let maxSc = 0.01;
      for (let li = 1; li < liveNodeLen; li++) {
        const c = liveNodes[li];
        if (alive[c] !== 1 || order[c] < 2 || (this.plannedScaffold && this.plannedRadius![c] > 0)) continue;
        if (minAge > 0 && year - birthYear[c] < minAge) continue;
        if (order[c] === 2 && radius[c] >= 0.016) continue;
        if (dna.curtainLength > 1.0 && order[c] >= dna.curtainOrder) continue;
        let hasChild = false;
        for (let sc = this.firstChild[c]; sc !== -1; sc = this.nextSibling[sc]) {
          if (alive[sc] === 1) {
            hasChild = true;
            break;
          }
        }
        if (hasChild) continue;
        const sc = this.gatheredLight[c] + this.sky[c] * 1.45 + (py[c] - oy) * 0.20 + radius[c] * 24 + (this.tBud[c] === 1 ? 0.15 : 0);
        if (sc > maxSc) maxSc = sc;
        tipIdx[tipLen] = c;
        tipSc[tipLen] = sc;
        tipLen++;
      }
      if (tipLen <= 24) break;

      // O(N) descending bucket sort + local insertion sort per bucket (exact score ordering)
      buckets.fill(0);
      const bScale = 127 / maxSc;
      for (let i = 0; i < tipLen; i++) {
        const b = Math.min(127, Math.max(0, 127 - ((tipSc[i] * bScale) | 0)));
        buckets[b]++;
      }
      let acc = 0;
      for (let b = 0; b < 128; b++) {
        const cnt = buckets[b];
        buckets[b] = acc;
        acc += cnt;
      }
      const bStarts = new Int32Array(128);
      bStarts.set(buckets);
      for (let i = 0; i < tipLen; i++) {
        const b = Math.min(127, Math.max(0, 127 - ((tipSc[i] * bScale) | 0)));
        permAll[buckets[b]++] = i;
      }
      for (let b = 0; b < 128; b++) {
        const lo = bStarts[b];
        const hi = buckets[b];
        for (let i = lo + 1; i < hi; i++) {
          const key = permAll[i];
          const kSc = tipSc[key];
          let j = i - 1;
          while (j >= lo && tipSc[permAll[j]] < kSc) {
            permAll[j + 1] = permAll[j];
            j--;
          }
          permAll[j + 1] = key;
        }
      }

      let ep = ++this.pruneEpoch;
      if (ep >= 1_000_000_000) {
        this.pruneHashEpoch.fill(0);
        this.pruneEpoch = 1;
        ep = 1;
      }

      let pruned = 0;
      for (let p = 0; p < tipLen; p++) {
        const i = permAll[p];
        const c = tipIdx[i];
        const x = px[c];
        const y = py[c];
        const z = pz[c];
        const cx = Math.max(1, Math.min(1022, Math.floor((x - ox) * invCell) + 512));
        const cy = Math.max(1, Math.min(1022, Math.floor((y - oy) * invCell) + 512));
        const cz = Math.max(1, Math.min(1022, Math.floor((z - oz) * invCell) + 512));

        let crowded = false;
        for (let dy = -1; dy <= 1 && !crowded; dy++) {
          for (let dz = -1; dz <= 1 && !crowded; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const k = ((cy + dy) << 20) | ((cz + dz) << 10) | (cx + dx);
              let slot = (Math.imul(k, 2654435761) >>> 0) & 32767;
              for (let probe = 0; probe < 32; probe++) {
                if (hEp[slot] !== ep) break;
                if (hKey[slot] === k) {
                  const w = hNode[slot];
                  const ddx = px[w] - x;
                  const ddy = py[w] - y;
                  const ddz = pz[w] - z;
                  const limD2 = limbId[w] === limbId[c] ? minIntraD2 : minInterD2;
                  if (ddx * ddx + ddy * ddy + ddz * ddz < limD2) {
                    crowded = true;
                    break;
                  }
                }
                slot = (slot + 1) & 32767;
              }
              if (crowded) break;
            }
          }
        }

        if (crowded) {
          alive[c] = 0;
          this.tBud[c] = 0;
          for (let bi = this.firstBud[c]; bi !== -1; bi = this.nextBud[bi]) {
            this.budAlive[bi] = 0;
          }
          pruned++;
        } else {
          const k = (cy << 20) | (cz << 10) | cx;
          let slot = (Math.imul(k, 2654435761) >>> 0) & 32767;
          for (let probe = 0; probe < 32; probe++) {
            if (hEp[slot] !== ep) {
              hEp[slot] = ep;
              hKey[slot] = k;
              hNode[slot] = c;
              hScore[slot] = tipSc[i];
              break;
            }
            slot = (slot + 1) & 32767;
          }
        }
      }
      totalPruned += pruned;
      if (pruned === 0) break;
    }
    if (totalPruned > 0) this.compactNodes();
  }

  /**
   * Post-growth senescence of shaded interior shoots inside the vaulted lower crown,
   * driven by `undersideLift` and final 3D `SkyGrid` shading.
   */
  pruneSubCanopyVault(): void {
    const { dna, count, alive, order, px, py, pz, sky, firstChild, nextSibling, origin } = this;
    if (dna.undersideLift <= 0.145 || dna.basitony >= 0.45 || count < 12) return;
    const origX = origin[0];
    const origY = origin[1];
    const origZ = origin[2];
    let topLocal = 0.5;
    let rawCrownBase = 1e9;
    let maxR = 0.25;
    for (let i = 1; i < count; i++) {
      if (alive[i] !== 1) continue;
      const hy = py[i] - origY;
      if (hy > topLocal) topLocal = hy;
      if (order[i] >= 1 && hy < rawCrownBase) rawCrownBase = hy;
      const rh = len2(px[i] - origX, pz[i] - origZ);
      if (rh > maxR) maxR = rh;
    }
    if (rawCrownBase >= topLocal) return;
    const subMaxY = new Float32Array(count);
    const subMaxR = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      if (alive[i] !== 1) continue;
      subMaxY[i] = py[i] - origY;
      subMaxR[i] = len2(px[i] - origX, pz[i] - origZ);
    }
    for (let i = count - 1; i >= 1; i--) {
      if (alive[i] !== 1) continue;
      const p = this.parent[i];
      if (p >= 0 && alive[p] === 1) {
        if (subMaxY[i] > subMaxY[p]) subMaxY[p] = subMaxY[i];
        if (subMaxR[i] > subMaxR[p]) subMaxR[p] = subMaxR[i];
      }
    }
    const ulRamp = smoothstep01((dna.undersideLift - 0.145) / 0.32);
    const vaultCeil = rawCrownBase + (0.28 + 0.34 * ulRamp) * (topLocal - rawCrownBase);
    const vaultRad = (0.36 + 0.44 * ulRamp) * maxR;
    const maxSky = 0.44 + 0.48 * ulRamp;
    const retention = dna.crownSupportRetention ?? 0;
    const scaffoldRadii = this.plannedScaffold ? this.plannedRadius : undefined;
    const minRise = 0.065 * topLocal;
    const support = retention > 0
      ? this.measureVaultSupport(vaultCeil - (0.07 + 0.17 * retention) * (topLocal - rawCrownBase),
        0.30 - 0.16 * retention, Math.max(0.018, 0.0018 * topLocal))
      : undefined;
    const minimumTips = Math.ceil(8 - 4 * retention);
    const protectedPath = support && new Uint8Array(count);
    const lostChild = support && new Uint8Array(count);
    let killed = false;
    for (let i = 1; i < count; i++) {
      if (alive[i] !== 1 || order[i] < 1 || (scaffoldRadii && scaffoldRadii[i] > 0)) continue;
      const parent = this.parent[i];
      if (protectedPath && support.tips[i] > 0 && protectedPath[parent]) {
        protectedPath[i] = 1;
        continue;
      }
      const hy = py[i] - origY;
      const rh = len2(px[i] - origX, pz[i] - origZ);
      if (hy < vaultCeil && rh < vaultRad && subMaxY[i] < vaultCeil && subMaxR[i] < vaultRad * 1.10 && sky[i] < maxSky) {
        if (protectedPath && support.fork[i] && support.tips[i] >= minimumTips && support.top[i] - hy >= minRise) {
          protectedPath[i] = 1;
          continue;
        }
        this.markDeadSubtree(i, false);
        if (lostChild) lostChild[parent] = 1;
        killed = true;
      }
    }
    if (lostChild) {
      if (killed) {
        // Parents precede their children, so a new stub can propagate toward the trunk in one pass.
        for (let i = count - 1; i >= 1; i--) {
          if (!lostChild[i] || alive[i] !== 1 || order[i] < 1 || protectedPath?.[i] || (scaffoldRadii && scaffoldRadii[i] > 0)) continue;
          if (py[i] - origY >= vaultCeil || len2(px[i] - origX, pz[i] - origZ) >= vaultRad || sky[i] >= maxSky) continue;
          let c = firstChild[i];
          while (c !== -1 && alive[c] !== 1) c = nextSibling[c];
          if (c !== -1) continue;
          this.markDeadSubtree(i, false);
          lostChild[this.parent[i]] = 1;
        }
        this.compactNodes();
      }
      return;
    }
    // Trim any newly naked interior `order >= 1` short branch stubs inside the shaded vault while keeping reaching scaffolds intact
    if (killed) {
      let trimmed = true;
      while (trimmed) {
        trimmed = false;
        for (let i = 1; i < count; i++) {
          if (alive[i] !== 1 || order[i] < 1 || (scaffoldRadii && scaffoldRadii[i] > 0)) continue;
          let hasLiveKid = false;
          for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
            if (alive[c] === 1) {
              hasLiveKid = true;
              break;
            }
          }
          if (!hasLiveKid) {
            const hy = py[i] - origY;
            const rh = len2(px[i] - origX, pz[i] - origZ);
            if (hy < vaultCeil && rh < vaultRad) {
              alive[i] = 0;
              this.tBud[i] = 0;
              trimmed = true;
            }
          }
        }
      }
      this.compactNodes();
    }
  }

  private measureVaultSupport(minHeight: number, minSky: number, minRadius: number): {
    tips: Uint32Array; fork: Uint8Array; top: Float64Array;
  } {
    const { count, alive, radius, py, sky, origin, firstChild, nextSibling, tBud, firstBud, totalYears, birthYear, dna } = this;
    const tips = new Uint32Array(count);
    const fork = new Uint8Array(count);
    const top = new Float64Array(count);
    for (let i = count - 1; i >= 1; i--) {
      if (alive[i] !== 1) continue;
      let arms = 0;
      let terminal = true;
      for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        terminal = false;
        tips[i] += tips[c];
        top[i] = Math.max(top[i], top[c]);
        if (fork[c]) fork[i] = 1;
        if (tips[c] >= 2 && radius[c] >= minRadius) arms++;
      }
      if (arms >= 2) fork[i] = 1;
      const hy = py[i] - origin[1];
      const foliated = tBud[i] === 1 || firstBud[i] !== -1 || totalYears - birthYear[i] <= dna.foliageRetentionYears;
      if (terminal && foliated && hy >= minHeight && sky[i] >= minSky) {
        tips[i] = 1;
        top[i] = hy;
      }
    }
    return { tips, fork, top };
  }

  private flushYear = 1;
  private flushHeightSat = 1;
  private flushTopLocal = 1;
  private flushMaxHydPath = 10;
  private flushBaseStep = 0.4;
  private flushSpreadBias = 0.5;
  private flushIntraLeafArea = 0.1;
  private flushBoleMin = 1.0;
  private flushGrid!: SkyGrid;
  private flushWindBias?: readonly [number, number];
  private flushNeighbors?: readonly (readonly [number, number])[];

  private elongateShoot(
    from: number,
    initDx: number,
    initDy: number,
    initDz: number,
    isOnAxis: boolean,
    order: number,
    vig: number,
    initAzimuth: number,
    startsScaffoldDaughter = false,
  ): void {
    const plan = this.plannedScaffold;
    const maxNodes = this.maxNodes - (plan ? plan.nodes.length - plan.next : 0);
    if (this.count >= maxNodes - 12) return;
    const {
      dna,
      rng,
      origin,
      px,
      py,
      pz,
      hydPath,
      rank,
      sky,
      skyDx,
      skyDy,
      skyDz,
      twX,
      twY,
      twZ,
      newNodesBuf: newNodes,
      elTmpS,
      elColTmp,
      elRepTmp,
      colTmp,
      candBa,
      candAlign,
    } = this;
    const grid = this.flushGrid;
    const year = this.flushYear;
    const heightSaturation = this.flushHeightSat;
    const topLocal = this.flushTopLocal;
    const maxHydPath = this.flushMaxHydPath;
    const baseStep = this.flushBaseStep;
    const spreadBias = this.flushSpreadBias;
    const intraLeafArea = this.flushIntraLeafArea;
    const boleMin = this.flushBoleMin;
    const windBias = this.flushWindBias;
    const neighbors = this.flushNeighbors;

    const origX = origin[0];
    const origY = origin[1];
    const origZ = origin[2];
    const tipR = dna.tipRadiusMm / 1000;
    const isWhorledPhyllo = dna.phyllotaxis === "whorled";
    const isExcurrentWhorled = isWhorledPhyllo && dna.apicalDominance >= 0.65;
    const curTopH = py[from] - origY;
    const tracksFirstFork = this.scaffoldForkDistance > 0 || this.scaffoldSideBranching > 0;
    const seeksFirstFork = tracksFirstFork && order === 1 && (this.order[from] === 0 || this.scaffoldRun[from] >= 0);
    const seekingScaffoldFork = this.scaffoldForkDistance > 0 && seeksFirstFork;
    const daughterRise = this.scaffoldDaughterRise;
    const daughterAnchors = daughterRise > 0 ? this.scaffoldDaughterAnchor : undefined;
    const daughterAnchor = daughterAnchors ? (startsScaffoldDaughter ? from : isOnAxis ? daughterAnchors[from] - 1 : -1) : -1;
    const shoulderHeight = 0.61 * Math.max(topLocal, 0.88 * dna.matureHeight);
    const daughterRiseRun = 0.22 * dna.matureHeight;
    const raisedScaffoldTip = this.scaffoldSideBranching > 0 && order === 1 && isOnAxis &&
      this.scaffoldForkUsed[this.limbId[from]] === 1;
    const radialHoriz = len2(px[from] - origX, pz[from] - origZ);
    const radHydCoeff = !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.72 ? 0.34 : 0.30;
    const effHyd = hydPath[from] + radHydCoeff * radialHoriz * dna.hydraulicResistance;
    const hydFrac = order === 0 ? 0 : effHyd / maxHydPath;
    if (order >= 1 && hydFrac >= 1.04) {
      this.tBud[from] = 1;
      return;
    }
    const hydFactor = order === 0 ? 1 : clamp((1.04 - hydFrac) / 0.38, 0.08, 1);
    const overMature = order === 0 && curTopH >= dna.matureHeight * 0.88;
    const heightCeilingStop = dna.basitony >= 0.45 && curTopH >= dna.matureHeight * 0.96 && initDy > 0.25;
    const windMag = windBias ? len2(windBias[0], windBias[1]) : 0;
    const windEth = windMag > 1e-4 ? this.mechEthylene[from] : 0;
    const windSuppressDouble = windEth * dna.thigmoThickening > 0.10;
    const kSteps =
      order === 0
        ? overMature || windSuppressDouble
          ? 1
          : heightSaturation > 0.44 && curTopH > 1.8 && curTopH < dna.matureHeight * 0.72 && sky[from] > 0.45
            ? 2
            : 1
        : heightCeilingStop
          ? 1
          : ((order <= 3 && (isOnAxis || initDy > 0.42) && initDy > 0.30) ||
              (!isExcurrentWhorled && order <= 2 && initDy > 0.14)) &&
              rank[from] < (isExcurrentWhorled ? 8 : 14) &&
              sky[from] > 0.42 &&
              heightSaturation > 0.34 &&
              hydFactor > 0.50 &&
              !windSuppressDouble
            ? 2
            : clamp(Math.round(vig * 0.95), 1, 2);
    const rankDecay =
      order === 1
        ? Math.exp(-0.012 * rank[from])
        : order === 2
          ? Math.exp(-0.022 * rank[from])
          : Math.exp(-0.042 * rank[from]);
    const extScale = order === 0 ? 1.0 : dna.lateralExtension * hydFactor;
    const leadOrder0Len =
      0.92 +
      0.026 * smoothstep01((dna.shadeTolerance - 0.65) / 0.18) * (1 - smoothstep01((dna.apicalDominance - 0.65) / 0.18));
    const orderLenScale =
      order === 0
        ? (overMature ? 0.24 : leadOrder0Len)
        : 0.96 * extScale * (order === 1 ? 1 : order === 2 ? 0.84 : order === 3 ? 0.7056 : 0.592704) * rankDecay;
    const apicalRelease =
      order <= 1
        ? 1 + 0.44 * (1 - dna.apicalDominance * 0.82) * clamp(1.1 - curTopH / Math.max(1, dna.matureHeight), 0.15, 1.1)
        : 1;
    const tallVault =
      !isExcurrentWhorled && dna.curtainLength < 0.8 && order >= 1 && dna.matureHeight >= 15 && initDy > 0.14
        ? 1 + (0.36 + 0.18 * dna.gnarl) * smoothstep01((initDy - 0.14) / 0.42) * clamp((0.90 - curTopH / dna.matureHeight) / 0.45, 0.28, 1.0)
        : 1;
    const umbrellaRibVault =
      dna.roofFlattening >= 0.70 && dna.apicalDominance <= 0.42 && dna.trunkLeanDeg < 4 && order >= 1 && order <= 2
        ? 1 +
          (order === 1 ? 0.30 : 0.18) *
            clamp((dna.roofFlattening - 0.55) / 0.35, 0.3, 1.0) *
            clamp(dna.lateralExtension / 0.95, 0.7, 1.35)
        : 1;
    const weepingArchVault =
      dna.curtainLength >= 1.25 && dna.curtainOrder >= 2 && order >= 1 && order < dna.curtainOrder
        ? 1 +
          0.26 *
            clamp(dna.lateralExtension / 0.85, 0.5, 1.35) *
            clamp(1.0 - order * 0.22, 0.35, 0.85)
        : 1;
    const isWidePastureBroad =
      !isWhorledPhyllo && dna.curtainLength < 0.8 && dna.apicalDominance <= 0.50 && dna.lateralExtension >= 0.96 && dna.basitony < 0.40;
    const pastureBoughReach =
      isWidePastureBroad && order === 1 && curTopH < dna.matureHeight * 0.72 && Math.abs(initDy) < 0.62 ? 1.10 : 1;
    const ceilingDamp = curTopH >= dna.matureHeight * 0.92 ? clamp(1 - (curTopH / dna.matureHeight - 0.92) / 0.18, 0.38, 1) : 1;
    const thigmoStunt = 1 / (1 + 0.65 * dna.thigmoThickening * windEth);
    const stepLen =
      baseStep *
      orderLenScale *
      apicalRelease *
      tallVault *
      umbrellaRibVault *
      weepingArchVault *
      pastureBoughReach *
      ceilingDamp *
      thigmoStunt *
      clamp(0.72 + 0.18 * vig, 0.58, 1.24) *
      clamp(0.6 + 0.45 * heightSaturation, 0.58, 1.12);

    let at = from;
    const d = this.dirTmp;
    d[0] = initDx;
    d[1] = initDy;
    d[2] = initDz;
    let wx = isOnAxis ? twX[from] : 0;
    let wy = isOnAxis ? twY[from] : 0;
    let wz = isOnAxis ? twZ[from] : 0;
    let newLen = 0;
    let hydPause = false;
    const decurrentStrength = clamp((0.62 - dna.apicalDominance) / 0.28, 0, 1);
    // During a distributed crown break, release vigorous lateral buds successively
    // as the leader grows through the crown base, then let two successors take over.
    const breakStart = Math.max(this.singleStemClearY, dna.matureHeight * Math.max(0.22, dna.crownBreakFrac * 0.92));
    const lateralCount = Math.max(1, dna.budsPerNode - 1);
    const spacing = order === 0 && decurrentStrength > 0.25
      ? Math.min((dna.scaffoldSpacing ?? 0) * dna.matureHeight, Math.max(0, 0.9 * dna.matureHeight - breakStart) / lateralCount)
      : 0;
    const breakEnd = breakStart + spacing * lateralCount;
    const minGroundFloor = origY + (dna.basitony >= 0.45 ? 0.04 : 0.08);
    const hasElbowRun = dna.elbowRun > 0.1 && order >= 1;
    const elbowTargetSteps = hasElbowRun ? clamp(Math.round(dna.elbowRun / Math.max(0.15, stepLen)), 2, 4) : 0;
    const hydReach = clamp(0.14 + 0.46 * (dna.lateralExtension / Math.max(0.55, dna.hydraulicResistance)), 0.10, 0.98);

    const fineTravelLimit = 0.070 * dna.matureHeight * Math.min(1, dna.spreadFit ?? 1);
    for (let m = 0; m < kSteps && this.count < maxNodes - 4; m++) {
      if (plan && this.plannedFineRun![at] + stepLen > fineTravelLimit) break;
      if (order >= 1) {
        const curRadial = len2(px[at] - origX, pz[at] - origZ);
        const curFrac = (hydPath[at] + radHydCoeff * curRadial * dna.hydraulicResistance) / maxHydPath;
        if (curFrac > 1.06) {
          hydPause = true;
          break;
        }
      }
      const x = px[at];
      const y = py[at];
      const z = pz[at];
      const clearBole = this.singleStemClearY > 0 && order === 0 && y - origY < this.singleStemClearY;
      if (!clearBole && order === 0 && decurrentStrength > 0.25 && newLen >= 1 && y - origY >= (spacing > 0 ? breakEnd : dna.matureHeight * Math.max(0.22, dna.crownBreakFrac * 0.93))) {
        break;
      }
      if (clearBole) {
        d[0] = 0;
        d[1] = 1;
        d[2] = 0;
        const child = this.addNode(x, y + stepLen, z, at, order, m > 0 || isOnAxis, year, d, stepLen, tipR);
        if (child < 0) break;
        twX[child] = 0;
        twY[child] = 0;
        twZ[child] = 0;
        newNodes[newLen++] = child;
        at = child;
        continue;
      }
      let sSky: number;
      let sDx: number;
      let sDy: number;
      let sDz: number;
      if (m === 0 && at === from) {
        sSky = sky[from];
        sDx = skyDx[from];
        sDy = skyDy[from];
        sDz = skyDz[from];
      } else {
        grid.sampleInto(x, y, z, elTmpS);
        sSky = elTmpS[0];
        sDx = elTmpS[1];
        sDy = elTmpS[2];
        sDz = elTmpS[3];
      }
      let obFx = 0;
      let obFy = 0;
      let obFz = 0;
      if (grid.hasObstacles) {
        const ob = grid.obstacleForce(x + d[0] * stepLen, y + d[1] * stepLen, z + d[2] * stepLen);
        if (ob.blocked || y + d[1] * stepLen < minGroundFloor + this.rise(x + d[0] * stepLen, z + d[2] * stepLen)) {
          break;
        }
        obFx = ob.fx;
        obFy = ob.fy;
        obFz = ob.fz;
      } else if (y + d[1] * stepLen < minGroundFloor + this.rise(x + d[0] * stepLen, z + d[2] * stepLen)) {
        break;
      }
      if (this.slope && order >= 1) {
        // (A shoot near the hill turns out along it before it meets it, by its own light: here, the hill's own plane.)
        const near = clamp(1 - (y + d[1] * stepLen - origY - this.rise(x + d[0] * stepLen, z + d[2] * stepLen)) / clamp(0.08 * dna.matureHeight, 0.4, 1.6), 0, 1);
        const push = 1.6 * near / Math.hypot(1, this.slope[0], this.slope[1]);
        obFx -= push * this.slope[0];
        obFy += push;
        obFz -= push * this.slope[1];
      }

      // Correlated organic gnarl (damped along straight runs between elbows when elbowRun > 0)
      const jit = this.elJitTmp;
      rng.onSphereInto(jit);
      const gnarlAmp = (order === 0 ? 0.16 : 0.28) * dna.gnarl * (hasElbowRun ? 0.15 : 1);
      wx = 0.62 * wx + gnarlAmp * jit[0];
      wy = 0.62 * wy + gnarlAmp * jit[1] * 0.7;
      wz = 0.62 * wz + gnarlAmp * jit[2];

      // Tropisms: horizontal sky seeking into light gaps + ascending phototropic lift toward zenith sky
      const horizPhoto = order === 0 ? 1.85 : 1.55 * (0.45 + 0.55 * hydFactor);
      let tx = sDx * dna.phototropism * horizPhoto;
      let tz = sDz * dna.phototropism * horizPhoto;
      let ty = Math.max(0, sDy - (order === 0 ? 0.58 : 0.72)) * dna.phototropism * (order === 0 ? 0.68 : 0.18);

      const hFrac = clamp((y - origY) / Math.max(0.6, dna.matureHeight), 0, 1);
      if (order === 0) {
        const postBreak = dna.apicalDominance < 0.72 ? smoothstep01((hFrac - dna.crownBreakFrac * 0.9) / 0.25) : 0;
        const roofLeadDamp = dna.roofFlattening > 0.25 ? 1 - 0.55 * smoothstep01((hFrac - 0.70) / 0.25) * dna.roofFlattening : 1;
        const windLeanDamp = windMag > 1e-4 ? 1 / (1 + 0.45 * dna.thigmoThickening * windEth) : 1;
        const orthoLift = dna.leaderGravitropism * (0.62 * (1 - 0.45 * postBreak)) * roofLeadDamp * windLeanDamp;
        ty += orthoLift;
        if (this.activeLeanRad > 0) {
          const leanFade = clamp(1 - hFrac / Math.max(0.28, dna.crownBreakFrac * 1.15), 0, 1);
          const leanPull = Math.sin(this.activeLeanRad) * (0.42 + 0.92 * leanFade);
          tx += this.leanCos * leanPull;
          tz += this.leanSin * leanPull;
        }
        if (postBreak > 0.05) {
          const dxo = x - origX;
          const dzo = z - origZ;
          const rOut = len2(dxo, dzo);
          if (rOut > 0.18) {
            const spreadVault = 0.16 * postBreak * (1 - dna.apicalDominance) * sSky;
            tx += (dxo / rOut) * spreadVault;
            tz += (dzo / rOut) * spreadVault;
          }
        }
      } else {
        const isCurtainShoot = dna.curtainLength > 0.15 && order >= dna.curtainOrder && rank[from] >= 1;
        const crownRelH = clamp((hFrac - dna.crownBreakFrac * 0.75) / Math.max(0.24, 0.82 - dna.crownBreakFrac * 0.75), 0, 1);
        const upperDomeMask = smoothstep01((crownRelH - 0.16) / 0.34);
        const lowerSkirtMask = dna.apicalDominance < 0.56 && !isExcurrentWhorled && dna.curtainLength < 0.8 ? 1 - smoothstep01((hFrac - 0.10) / 0.26) : 0;
        const proximalLowDamp = 1 - 0.80 * lowerSkirtMask * (1 - smoothstep01((rank[from] - 4.5) / 3.5));
        const arch = dna.boughArch ?? 0;
        const swoop = dna.boughSwoop ?? 0;
        const archRelax = arch > 0.20 && order >= 2 ? 1 - clamp((arch - 0.20) * 1.15, 0, 0.90) : 1;
        // Continuous height-stratified crown mechanics: sweeping lower pasture S-boughs + rounded upper dome
        const tipUpturn = dna.lateralPlagiotropism * 0.32 * smoothstep01((rank[from] - 1.8) / 5.5) * archRelax;
        const ascendingDome = (1 - dna.lateralPlagiotropism) * (0.28 + 0.72 * upperDomeMask) * (order === 1 ? 0.52 : 0.36) * proximalLowDamp * archRelax;
        const skirtSweep = -0.10 * lowerSkirtMask * (1 - 0.5 * dna.apicalDominance) + 0.16 * lowerSkirtMask * smoothstep01((rank[from] - 4) / 4);
        const apexSwoopDamp = swoop > 0 ? 1 - smoothstep01((hFrac - 0.74) / 0.14) : 1;
        const swoopBias =
          swoop > 0 && order >= 1 && dna.curtainLength < 0.8
            ? order === 1
              ? -0.24 * swoop * (1 - 0.62 * hFrac) * (1 - smoothstep01((rank[from] - 2.4) / 2.6)) +
                0.30 * swoop * smoothstep01((rank[from] - 2.6) / 3.2) * apexSwoopDamp
              : 0.12 * swoop * smoothstep01((rank[from] - 1.5) / 3.0) * apexSwoopDamp
            : 0;
        const horizontalTarget =
          -0.28 * dna.sprayHang * dna.lateralPlagiotropism * (1 - 0.55 * hFrac) +
          tipUpturn +
          ascendingDome +
          skirtSweep +
          swoopBias +
          0.18 * (0.3 + 0.7 * upperDomeMask) * (1 - 0.65 * dna.lateralPlagiotropism) * archRelax;
        const archDrop = arch > 0.15 && order >= 2 ? -arch * (0.32 + 0.56 * arch) * clamp(hFrac * 1.15, 0.30, 1.05) : 0;
        const curtainDrop = (isCurtainShoot ? -0.44 * Math.min(1.6, dna.curtainLength) : 0) + archDrop;
        const clumpingBoost = dna.subCrownClumping > 0.45 && hFrac >= dna.crownBreakFrac ? 1 + 0.35 * dna.subCrownClumping : 1;
        if ((isCurtainShoot && order >= 3) || (arch > 0.50 && order >= 3)) {
          ty += curtainDrop;
        } else {
          const dorsalLiftRelax =
            order === 2 && dna.reiterationRate > 0.25 && dna.apicalDominance < 0.72 && d[1] > 0.40 && sSky > 0.36
              ? 1 - 0.52 * smoothstep01((d[1] - 0.40) / 0.34)
              : 1;
          const plagioPull = clamp(Math.max(dna.lateralPlagiotropism * clumpingBoost * dorsalLiftRelax, lowerSkirtMask * 0.55, swoop > 0 && order >= 1 ? 0.58 * swoop : 0), 0, 1);
          const targetDy = horizontalTarget + curtainDrop * (arch > 0.15 ? 0.75 : 0.52) - 0.04 * spreadBias;
          ty += (targetDy - d[1]) * Math.max(plagioPull, arch > 0.25 && order >= 2 ? 0.45 * arch : 0) * 0.52;
          const vaultBoost =
            dna.matureHeight >= 4.0 && hFrac >= dna.crownBreakFrac
              ? (order === 1 ? (d[1] > 0.18 ? 0.54 : 0.46) : 0.22) *
                (0.28 + 0.72 * upperDomeMask) *
                proximalLowDamp *
                clamp((dna.curtainLength < 0.8 ? 0.92 : 0.88) - hFrac, 0.05, 0.75) *
                (1 - dna.apicalDominance * 0.50) * archRelax
              : 0;
          ty += (1 - dna.lateralPlagiotropism) * archRelax * (vaultBoost + dna.leaderGravitropism * (0.35 + 0.65 * upperDomeMask) * (order === 1 ? 0.24 : 0.11));
          if (dna.undersideLift > 0.25 && dna.crownBreakFrac < 0.35 && !isExcurrentWhorled && order === 1 && rank[from] <= 4 && hFrac < 0.45) {
            ty += 0.16 * dna.undersideLift * clamp(0.65 - d[1], 0, 1);
          }
          const roofStart = 0.88 - 0.20 * dna.roofFlattening;
          const roofT = dna.roofFlattening > 0.20 ? smoothstep01((hFrac - roofStart) / 0.18) * dna.roofFlattening : 0;
          if (roofT > 0.02) {
            ty -= roofT * (0.36 + 0.42 * Math.max(0, d[1]));
            const rOutR = len2(x - origX, z - origZ);
            if (rOutR > 0.20) {
              const outPush = 0.20 * roofT * sSky;
              tx += ((x - origX) / rOutR) * outPush;
              tz += ((z - origZ) / rOutR) * outPush;
            }
          }
          const browseMinY = dna.basitony >= 0.45 ? 0 : dna.basalShootRate < 0.2 && !isExcurrentWhorled && dna.curtainLength < 0.8 ? Math.min(1.45, dna.matureHeight * 0.09) : 0.25;
          const overGround = y - origY - this.rise(x, z);
          if (browseMinY > 0 && overGround < browseMinY + 0.6 && d[1] < 0.05) {
            ty += 0.28 * clamp((browseMinY + 0.6 - overGround) / 0.6, 0, 1);
          }
          const dxo = x - origX;
          const dzo = z - origZ;
          const rOut = len2(dxo, dzo);
          const rimRefH =
            !isExcurrentWhorled && dna.curtainLength < 0.8
              ? Math.max(topLocal, dna.matureHeight * (0.56 + 0.16 * (1 - hFrac)))
              : Math.max(2.4, topLocal);
          const outSpreadFrac = rOut / Math.max(1.2, rimRefH);
          if (!isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.68 && outSpreadFrac > hydReach) {
            const rimOver = clamp((outSpreadFrac - hydReach) / 0.15, 0, 1);
            ty += (order === 1 ? 0.44 : 0.32) * rimOver * clamp(1 - d[1], 0.14, 1.0);
          }
          if (order === 1 && (spreadBias > 0.22 || (dna.subCrownClumping > 0.5 && hFrac >= dna.crownBreakFrac))) {
            if (rOut > 0.22) {
              const spreadRamp = neighbors && neighbors.length > 0 ? 1.0 : 0.72 + 0.28 * smoothstep01((hFrac - 0.24) / 0.28);
              const spreadDamp =
                !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.68
                  ? clamp(1 - (outSpreadFrac - hydReach) / 0.14, 0.03, 1.0)
                  : 1.0;
              const radial = 0.11 * spreadRamp * spreadDamp * Math.max(spreadBias, dna.subCrownClumping * 0.65) * sSky * hydFactor;
              tx += (dxo / rOut) * radial;
              tz += (dzo / rOut) * radial;
            }
          }
        }
        if (raisedScaffoldTip && !isCurtainShoot) {
          // Once its first side arm is in place, a low continuing apex responds
          // to the canopy above it. The response fades as the apex rises.
          const refHeight = Math.max(topLocal, dna.matureHeight * 0.80);
          const belowCrown = smoothstep01((0.60 * refHeight - (y - origY)) / (0.24 * refHeight));
          const turn = (0.28 + 0.60 * this.scaffoldSideBranching) * belowCrown * (1 - 0.65 * daughterRise);
          ty += turn * clamp(0.60 - d[1], 0, 0.65);
        }
        if (daughterAnchor >= 0 && !isCurtainShoot) {
          const rise = py[at] - py[daughterAnchor];
          const fade = smoothstep01((shoulderHeight - (y - origY)) / (0.19 * dna.matureHeight));
          const departure = 1 - smoothstep01((rise - 0.60 * daughterRiseRun) / (0.65 * daughterRiseRun));
          const steer = 1.8 * daughterRise * fade * departure;
          ty += steer * (0.68 - d[1]);
          const r = len2(x - origX, z - origZ);
          if (r > 0.05) {
            const rx = (x - origX) / r;
            const rz = (z - origZ) / r;
            const outward = clamp(0.40 - d[0] * rx - d[2] * rz, -0.25, 0.65);
            tx += steer * outward * rx;
            tz += steer * outward * rz;
          }
        }
        if (!isCurtainShoot && dna.apicalDominance < 0.72 && !isExcurrentWhorled && order >= 1 && order <= 3 && rank[from] <= 22) {
          if (m === 0 || stepLen >= grid.cell * 0.65) {
            const colReach = clamp(Math.max(stepLen * 4.5, dna.matureHeight * 0.19), 0.7, 4.1);
            grid.sampleColonizationInto(x, y, z, colReach, elColTmp);
          }
          if (elColTmp[3] > 0.16) {
            const ordGain = order === 1 ? 0.10 : order === 2 ? 0.32 : 0.25;
            const colGain = ordGain * elColTmp[3] * (0.45 + 0.55 * dna.phototropism);
            const rCur = len2(x - origX, z - origZ);
            const radOut = elColTmp[0] * (x - origX) + elColTmp[2] * (z - origZ) > 0;
            const radCap =
              dna.curtainLength < 0.8 && dna.apicalDominance < 0.68 && rCur > Math.max(1.2, topLocal * hydReach) && radOut
                ? 0.08
                : order === 1 && rCur > dna.matureHeight * Math.min(0.60, hydReach * 0.72) && radOut
                  ? 0.12
                  : 1.0;
            tx += elColTmp[0] * colGain * radCap;
            ty += Math.max(-0.04, elColTmp[1]) * 0.88 * colGain;
            tz += elColTmp[2] * colGain * radCap;
          }
        } else if (!isCurtainShoot && dna.apicalDominance < 0.72 && order === 2 && rank[from] <= 8) {
          grid.sampleColonizationInto(x, y, z, stepLen * 3.0, elColTmp);
          if (elColTmp[3] > 0.18) {
            const colGain = 0.20 * elColTmp[3] * (0.45 + 0.55 * dna.phototropism);
            tx += elColTmp[0] * colGain;
            ty += Math.max(0, elColTmp[1]) * 0.72 * colGain;
            tz += elColTmp[2] * colGain;
          }
        }
        if (this.boughs?.coordination && order >= 2 && !isCurtainShoot && !grid.hasObstacles) {
          const pull = this.boughs.steer(from, x, y, z);
          tx += pull[0];
          ty += pull[1];
          tz += pull[2];
        }

        // Lateral R:FR shade-avoidance & neighbor repulsion (-nabla sigma): fans decurrent Order >= 2 domes across gaps without widening narrow upright crowns
        if (!isCurtainShoot && order >= 2 && sSky < 0.80) {
          const decRep = clamp((0.61 - dna.apicalDominance) / 0.09, 0, 1);
          if (decRep > 0.02) {
            grid.sampleRepulsionInto(x, y, z, elRepTmp);
            const repW = elRepTmp[3];
            if (repW > 0.05) {
              const repGain = repW * 0.22 * (0.55 + 0.45 * (1 - dna.shadeTolerance)) * decRep;
              tx += elRepTmp[0] * repGain;
              ty += Math.max(0, elRepTmp[1]) * repGain;
              tz += elRepTmp[2] * repGain;
            }
          }
        }
      }

      // Intra-crown module shyness: shoots of different Order-1 limb lineages maintain lateral canyon boundaries
      const shy = dna.boughShyness ?? 0;
      if (this.flushModActive && order >= 2) {
        const myLimb = this.limbId[from];
        const mInv = this.flushModInvCell;
        const modCell = this.flushModCell;
        const effClump = shy > 0 ? Math.max(dna.subCrownClumping, 0.45 + 0.55 * shy) : dna.subCrownClumping;
        const shyR = 0.52 + 0.38 * effClump;
        const shyR2 = shyR * shyR;
        const relX = x - origX, relY = y - origY, relZ = z - origZ;
        const rawX = Math.floor(relX * mInv) + 512;
        const rawY = Math.floor(relY * mInv) + 512;
        const rawZ = Math.floor(relZ * mInv) + 512;
        const mcx = rawX < 1 ? 1 : rawX > 1022 ? 1022 : rawX;
        const mcy = rawY < 1 ? 1 : rawY > 1022 ? 1022 : rawY;
        const mcz = rawZ < 1 ? 1 : rawZ > 1022 ? 1022 : rawZ;
        const shyLim = shyR + 1e-9;
        const dy0 = rawY > 1 && rawY < 1022 && relY - (mcy - 512) * modCell >= shyLim ? 0 : -1;
        const dy1 = rawY > 1 && rawY < 1022 && (mcy - 511) * modCell - relY >= shyLim ? 0 : 1;
        const dz0 = rawZ > 1 && rawZ < 1022 && relZ - (mcz - 512) * modCell >= shyLim ? 0 : -1;
        const dz1 = rawZ > 1 && rawZ < 1022 && (mcz - 511) * modCell - relZ >= shyLim ? 0 : 1;
        const dx0 = rawX > 1 && rawX < 1022 && relX - (mcx - 512) * modCell >= shyLim ? 0 : -1;
        const dx1 = rawX > 1 && rawX < 1022 && (mcx - 511) * modCell - relX >= shyLim ? 0 : 1;
        const mEp = this.modEpoch;
        const mhOcc = this.modHashOcc;
        const mhEp = this.modHashEpoch;
        const mhKey = this.modHashKey;
        const mhLimb = this.modHashLimb;
        const mhX = this.modHashX;
        const mhY = this.modHashY;
        const mhZ = this.modHashZ;
        let mrX = 0;
        let mrY = 0;
        let mrZ = 0;
        for (let ddy = dy0; ddy <= dy1; ddy++) {
          const yKey = (mcy + ddy) << 20;
          for (let ddz = dz0; ddz <= dz1; ddz++) {
            const yzKey = yKey | ((mcz + ddz) << 10);
            for (let ddx = dx0; ddx <= dx1; ddx++) {
              const mk = yzKey | (mcx + ddx);
              let slot = (Math.imul(mk, 2654435761) >>> 0) & 32767;
              if ((mhOcc[slot >>> 5] & (1 << (slot & 31))) === 0) continue;
              for (let probe = 0; probe < 12; probe++) {
                if (mhEp[slot] !== mEp) break;
                if (mhKey[slot] === mk && mhLimb[slot] !== myLimb) {
                  const ax = x - mhX[slot];
                  const ay = y - mhY[slot];
                  const azv = z - mhZ[slot];
                  const dist2 = ax * ax + ay * ay + azv * azv;
                  if (dist2 > 1e-6 && dist2 < shyR2) {
                    const dist = Math.sqrt(dist2);
                    const wShy = (1 - dist / shyR) / dist;
                    mrX += ax * wShy;
                    if (!isExcurrentWhorled) mrY += ay * wShy;
                    mrZ += azv * wShy;
                  }
                }
                slot = (slot + 1) & 32767;
              }
            }
          }
        }
        const mLen = len3(mrX, mrY, mrZ);
        if (this.shyStats && shy > 0) this.shyStats.shootChecks++;
        if (mLen > 1e-5) {
          const shyGain = (0.34 * dna.subCrownClumping + 0.52 * shy) / mLen;
          tx += mrX * shyGain;
          if (!isExcurrentWhorled) ty += Math.max(-0.04, mrY * shyGain);
          tz += mrZ * shyGain;
          if (this.shyStats && shy > 0) this.shyStats.shootSteered++;
        }
        if (shy > 0 && !isExcurrentWhorled && hFrac > dna.crownBreakFrac) {
          const rx = x - origX, rz = z - origZ;
          const rH = len2(rx, rz);
          const minCoreR = Math.max(1.2, 0.28 * topLocal);
          if (rH > minCoreR) {
            const inward = -(rx * d[0] + rz * d[2]) / rH;
            if (inward > 0.15) {
              const push = shy * 0.85 * (inward - 0.15);
              tx += (rx / rH) * push;
              tz += (rz / rH) * push;
              if (this.shyStats) this.shyStats.shootSteered++;
            }
          }
        }
      }

      if (windBias && windMag > 1e-4) {
        const expMask = (0.30 + 0.70 * sSky) * (0.45 + 0.55 * hFrac);
        const flagGain = 0.16 + 0.36 * windEth * expMask;
        tx += windBias[0] * flagGain;
        tz += windBias[1] * flagGain;
      }
      tx += obFx * 0.35;
      ty += obFy * 0.35;
      tz += obFz * 0.35;

      normInto(d[0] + wx + tx, d[1] + wy + ty, d[2] + wz + tz, d);
      let nx = x + d[0] * stepLen;
      let ny = y + d[1] * stepLen;
      let nz = z + d[2] * stepLen;
      const review = dna.pathReview ?? 0;
      if (order >= 1) {
        if (review > 0 && this.flushWood && order >= 2) {
          const woodIdx = this.flushWood;
          const rCheck = tipR * (1 + 0.5 * review);
          const rBaseCheck = 1.25 * rCheck;
          if (!woodIdx.fitsClear(x, y, z, nx, ny, nz, rBaseCheck, rCheck, 0, 0, 0, 0, this.joinedSwap, at)) {
            const alt = annualPath([x, y, z], d, stepLen, initAzimuth, review, (tx, ty, tz) =>
              woodIdx.fitsClear(x, y, z, tx, ty, tz, rBaseCheck, rCheck, 0, 0, 0, 0, this.joinedSwap, at),
            );
            if (!alt) break;
            [nx, ny, nz] = alt;
            d[0] = (nx - x) / stepLen;
            d[1] = (ny - y) / stepLen;
            d[2] = (nz - z) / stepLen;
          }
        }
        if (this.flushModActive && order >= 2) {
          const myLimb = this.limbId[from];
          const mInv = this.flushModInvCell;
          const modCell = this.flushModCell;
          const abrDist = (0.30 + 0.24 * Math.max(dna.subCrownClumping, shy * 0.85)) * clamp(dna.internodeLen / 0.46, 0.55, 1.05);
          const abrD2 = abrDist * abrDist;
          const relX = nx - origX, relY = ny - origY, relZ = nz - origZ;
          const rawX = Math.floor(relX * mInv) + 512;
          const rawY = Math.floor(relY * mInv) + 512;
          const rawZ = Math.floor(relZ * mInv) + 512;
          const mcx = rawX < 1 ? 1 : rawX > 1022 ? 1022 : rawX;
          const mcy = rawY < 1 ? 1 : rawY > 1022 ? 1022 : rawY;
          const mcz = rawZ < 1 ? 1 : rawZ > 1022 ? 1022 : rawZ;
          const abrLim = abrDist + 1e-9;
          const dy0 = rawY > 1 && rawY < 1022 && relY - (mcy - 512) * modCell >= abrLim ? 0 : -1;
          const dy1 = rawY > 1 && rawY < 1022 && (mcy - 511) * modCell - relY >= abrLim ? 0 : 1;
          const dz0 = rawZ > 1 && rawZ < 1022 && relZ - (mcz - 512) * modCell >= abrLim ? 0 : -1;
          const dz1 = rawZ > 1 && rawZ < 1022 && (mcz - 511) * modCell - relZ >= abrLim ? 0 : 1;
          const dx0 = rawX > 1 && rawX < 1022 && relX - (mcx - 512) * modCell >= abrLim ? 0 : -1;
          const dx1 = rawX > 1 && rawX < 1022 && (mcx - 511) * modCell - relX >= abrLim ? 0 : 1;
          const mEp = this.modEpoch;
          const mhOcc = this.modHashOcc;
          const mhEp = this.modHashEpoch;
          const mhKey = this.modHashKey;
          const mhLimb = this.modHashLimb;
          const mhX = this.modHashX;
          const mhY = this.modHashY;
          const mhZ = this.modHashZ;
          let abraded = false;
          for (let ddy = dy0; ddy <= dy1 && !abraded; ddy++) {
            const yKey = (mcy + ddy) << 20;
            for (let ddz = dz0; ddz <= dz1 && !abraded; ddz++) {
              const yzKey = yKey | ((mcz + ddz) << 10);
              for (let ddx = dx0; ddx <= dx1; ddx++) {
                const mk = yzKey | (mcx + ddx);
                let slot = (Math.imul(mk, 2654435761) >>> 0) & 32767;
                if ((mhOcc[slot >>> 5] & (1 << (slot & 31))) === 0) continue;
                for (let probe = 0; probe < 12; probe++) {
                  if (mhEp[slot] !== mEp) break;
                  if (mhKey[slot] === mk && mhLimb[slot] !== myLimb) {
                    const ax = nx - mhX[slot];
                    const ay = ny - mhY[slot];
                    const azv = nz - mhZ[slot];
                    if (ax * ax + ay * ay + azv * azv < abrD2) {
                      abraded = true;
                      break;
                    }
                  }
                  slot = (slot + 1) & 32767;
                }
                if (abraded) break;
              }
            }
          }
          if (abraded && (!isExcurrentWhorled || shy === 0)) break;
        }
        if (neighbors && neighbors.length > 0) {
          const dSelf2 = (nx - origX) ** 2 + (nz - origZ) ** 2;
          let dMinNb2 = Infinity;
          for (let ni = 0; ni < neighbors.length; ni++) {
            const d2 = (nx - neighbors[ni][0]) ** 2 + (nz - neighbors[ni][1]) ** 2;
            if (d2 < dMinNb2) dMinNb2 = d2;
          }
          if (dMinNb2 < dSelf2 * 0.92) {
            break;
          }
        }
        const sNextSky = grid.sampleSky(nx, ny, nz);
        const minAirSky = clamp(0.28 - 0.18 * dna.shadeTolerance, 0.08, 0.26);
        if (sNextSky < minAirSky && sNextSky < sSky - 0.04) {
          break;
        }
      }

      const child = this.addNode(nx, ny, nz, at, order, m > 0 || isOnAxis, year, d, stepLen, tipR);
      if (child < 0) break;
      if (review > 0 && this.flushWood && order >= 2) {
        this.flushWood.addRaw(x, y, z, nx, ny, nz, 1.25 * tipR, tipR, at, child, this);
      }
      if (daughterAnchor >= 0) daughterAnchors![child] = daughterAnchor + 1;
      if (order >= 2 && m === kSteps - 1 && dna.apicalDominance < 0.61 && ny - origY < Math.max(1.5, topLocal * 0.86)) {
        grid.splatLeaf(nx, ny, nz, intraLeafArea);
      }
      twX[child] = wx;
      twY[child] = wy;
      twZ[child] = wz;
      if (!isOnAxis && m === 0) this.az[child] = initAzimuth;
      newNodes[newLen++] = child;
      at = child;
    }

    if (newLen === 0) {
      this.tBud[from] = hydPause ? 1 : 0;
      return;
    }

    const tip = newNodes[newLen - 1];
    const tipH = py[tip] - origY;
    // Count continuous steps on this axis before allowing another crown-break fork (~2.2m vault per limb segment)
    let contRun = 0;
    let walk = tip;
    while (walk >= 0 && this.order[walk] === order && this.isCont[walk] === 1 && contRun < 10) {
      contRun++;
      walk = this.parent[walk];
    }
    let sympProb = 0;
    if (order === 0 && decurrentStrength > 0.05) {
      const breakThreshold = spacing > 0 ? breakEnd : dna.matureHeight * Math.max(0.22, dna.crownBreakFrac * 0.92);
      if (tipH >= this.singleStemClearY && tipH >= breakThreshold && (contRun >= 1 || decurrentStrength > 0.25)) {
        const breakOver = clamp((tipH - breakThreshold) / Math.max(0.5, dna.matureHeight * 0.06), 0, 1);
        sympProb =
          decurrentStrength > 0.25
            ? clamp(0.86 + 0.14 * breakOver, 0.86, 1.0)
            : clamp(dna.sympodialRate * (0.50 + 0.35 * breakOver) + (0.52 + 0.46 * breakOver) * decurrentStrength, 0.28, 0.99);
      } else if (spacing === 0 && tipH >= this.singleStemClearY && tipH >= dna.matureHeight * 0.72 && contRun >= 2) {
        sympProb = clamp(dna.sympodialRate * 0.65 + 0.48, 0.60, 0.94);
      }
    } else if (hasElbowRun && order >= 1) {
      sympProb = contRun >= elbowTargetSteps ? 0.92 : 0.05;
    } else if (order >= 1 && dna.sympodialRate >= 0.08) {
      const minCont = order === 1 && !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.72 ? 3 : 2;
      sympProb =
        contRun >= minCont
          ? clamp(
              dna.sympodialRate * (0.68 + 0.58 * (1 - dna.apicalDominance)) * smoothstep01((contRun - (minCont - 0.85)) / 2.0),
              0,
              0.92,
            )
          : 0;
    }

    if (seekingScaffoldFork) {
      const run = this.scaffoldRun[tip] / this.scaffoldForkDistance;
      const ready = smoothstep01((run - 0.56) / 0.37);
      const due = smoothstep01((run - 0.90) / 0.40);
      // Keep light-limited growth and the normal bud sequence. Shift the
      // first fork toward the encoded run over the next few flushes.
      sympProb *= 0.22 + 0.78 * ready;
      sympProb += (1 - sympProb) * 0.86 * due;
    }
    if (daughterAnchor >= 0) {
      // Give the existing daughter an axial run before its next subdivision.
      // Above the shoulder band its ordinary fork schedule takes over again.
      const belowShoulder = smoothstep01((shoulderHeight - tipH) / (0.15 * dna.matureHeight));
      const beforeRise = 1 - smoothstep01((py[tip] - py[daughterAnchor]) / daughterRiseRun);
      sympProb *= 1 - 0.82 * daughterRise * belowShoulder * beforeRise;
    }
    const aborted = rng.chance(sympProb);
    const scaffold = this.limbId[tip];
    const shiftFirstFork = aborted && seeksFirstFork && this.scaffoldSideBranching > 0 && this.scaffoldForkUsed[scaffold] === 0;
    this.tBud[tip] = !aborted || shiftFirstFork ? 1 : 0;
    const firstRun = shiftFirstFork ? this.scaffoldRun[tip] : 0;
    if (seeksFirstFork && aborted) this.scaffoldRun[tip] = -1;
    if (shiftFirstFork) this.scaffoldForkUsed[scaffold] = 1;

    // Spawn new axillary buds along the newly grown metamers
    const highClearBole = clearsLowerBole(dna, isExcurrentWhorled);
    for (let m = 0; m < newLen; m++) {
      const nd = newNodes[m];
      if (this.singleStemClearY > 0 && order === 0 && py[nd] - origY < this.singleStemClearY) continue;
      if (highClearBole && order === 0 && !(aborted && m === newLen - 1)) {
        const trunkLocalY = py[nd] - origY;
        if (trunkLocalY < boleMin * 0.72 || (year >= 6 && trunkLocalY < dna.matureHeight * (dna.clearStemFraction || dna.crownBreakFrac) * 0.55)) {
          continue;
        }
      }
      const isLast = m === newLen - 1;
      const nodeAz = this.az[nd];
      const nodeHFrac = clamp((py[nd] - origY) / Math.max(1, dna.matureHeight), 0, 1);
      const hT = clamp(nodeHFrac / Math.max(0.25, dna.crownBreakFrac * 1.1), 0, 1);
      const progAngleDeg =
        order === 0
          ? dna.lowerLimbAngleDeg + (dna.branchAngleDeg - dna.lowerLimbAngleDeg) * hT
          : dna.branchAngleDeg;
      const spread = rng.gauss() * 0.65 * dna.branchAngleSpread;
      const insAngle = clamp((progAngleDeg + spread) * DEG, 15 * DEG, 116 * DEG);

      if (spacing > 0 && py[nd] - origY >= breakStart) {
        const tier = Math.floor((py[nd] - origY - breakStart) / spacing);
        const previousTier = Math.floor((py[this.parent[nd]] - origY - breakStart) / spacing);
        // A long internode can cross two target heights. Keep both buds on the
        // nearest new node and separate them by the encoded divergence angle.
        const firstTier = Math.max(0, previousTier + 1);
        for (let t = firstTier; t <= Math.min(tier, lateralCount - 1); t++) {
          const angle = dna.lowerLimbAngleDeg + (dna.branchAngleDeg - dna.lowerLimbAngleDeg) * (t + 1) / (lateralCount + 1);
          this.addBud(nd, nodeAz + (t - firstTier) * dna.divergenceDeg * DEG, clamp(angle + spread, 15, 100) * DEG, false, true);
        }
        if (!(aborted && isLast)) continue;
      }

      if (aborted && isLast) {
        if (order === 0) {
          // A distributed crown break has already released side buds. Only its two terminal successors remain.
          grid.sampleInto(px[nd], py[nd], pz[nd], colTmp);
          const sTipDx = colTmp[1];
          const sTipDz = colTmp[3];
          const hasNb = Boolean(neighbors && neighbors.length > 0);
          const isTrueDecurrent = decurrentStrength > 0.25 && tipH >= dna.matureHeight * Math.max(0.22, dna.crownBreakFrac * 0.9);
          const isUmbrellaBreak = isTrueDecurrent && dna.roofFlattening >= 0.70 && dna.apicalDominance <= 0.42 && dna.trunkLeanDeg < 4;
          // For a shared crown break, specify the number of competing leader
          // buds directly. Light and vigor still decide which ones establish.
          const forks = spacing > 0 ? 2 : isTrueDecurrent
            ? (dna.scaffoldPlanBoughs ? clamp(Math.round(dna.scaffoldPlanBoughs), 2, candBa.length) : rng.chance(0.55) ? 5 : 4)
            : rng.chance(0.65) ? 4 : 3;
          const testAng = clamp(dna.branchAngleDeg * 0.55, 22, 42) * DEG;
          for (let b = 0; b < forks; b++) {
            const ba = nodeAz + (b * Math.PI * 2) / forks + (isUmbrellaBreak ? rng.range(-0.15, 0.15) : rng.range(-0.22, 0.22));
            coneDirInto(d[0], d[1], d[2], testAng, ba, this.budDirTmp);
            candBa[b] = ba;
            candAlign[b] = this.budDirTmp[0] * sTipDx + this.budDirTmp[2] * sTipDz;
          }
          const hasLightBias = len2(sTipDx, sTipDz) > 0.10;
          let bestIdx = 0;
          if (hasLightBias) {
            for (let b = 1; b < forks; b++) if (candAlign[b] > candAlign[bestIdx]) bestIdx = b;
          }
          for (let b = 0; b < forks; b++) {
            const isCentralLeader = b === 0 && dna.apicalDominance >= 0.54 && !hasNb && !isTrueDecurrent;
            const isVault = hasNb ? b === bestIdx || (hasLightBias && candAlign[b] > 0.15) : isTrueDecurrent ? true : b < 3;
            const fAng = isCentralLeader
              ? clamp(dna.branchAngleDeg * 0.28, 12, 22)
              : isUmbrellaBreak
                ? clamp(dna.branchAngleDeg * (0.64 + 0.08 * b) + rng.range(-3.5, 3.5), 34, 64)
                : isTrueDecurrent
                  ? clamp(dna.branchAngleDeg * (0.48 + 0.10 * b) + rng.range(-4, 4), 22, 62)
                : b === 0
                  ? clamp(dna.branchAngleDeg * 0.44, 18, 30)
                  : b === 1
                    ? clamp(dna.branchAngleDeg * 0.66, 30, 44)
                    : b === 2
                      ? clamp(dna.branchAngleDeg * 0.80, 38, 54)
                      : clamp(dna.branchAngleDeg * 0.98, 48, 66);
            this.addBud(nd, candBa[b], fAng * DEG, false, isVault);
          }
        } else {
          // Amphitonic sympodial bifurcation on Order >= 2 shoots; keep Order 1 bough splits 3D for balanced crown dome height
          const gapGrowth = dna.gapColonization ?? 0;
          // Several buds can flush together on an established bough in light.
          const groupFlush = gapGrowth > 0 && order <= 3 && sky[from] > 0.35 && rank[nd] > 1 &&
            (hashSeed(nd * 733 ^ this.seed) >>> 0) / 0x100000000 < gapGrowth;
          const forkCount = groupFlush ? clamp(dna.budsPerNode, 2, 3) : vig > 1.9 && order === 1 && dna.subCrownClumping > 0.45 && rng.chance(0.42) ? 3 : 2;
          const elbowBoost = hasElbowRun ? 12 * clamp(dna.elbowRun, 0, 1) : 0;
          const baseForkAng =
            order >= 2
              ? clamp((26 + elbowBoost + 18 * dna.gnarl + 0.25 * dna.branchAngleDeg) * DEG, 24 * DEG, 58 * DEG)
              : clamp((20 + elbowBoost + 16 * dna.gnarl + 0.20 * dna.branchAngleDeg) * DEG, 18 * DEG, 50 * DEG);
          const useAmphitonic = order >= 2 && dna.apicalDominance < 0.58;
          const isDomeOrder1 = order === 1 && !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.72;
          for (let f = 0; f < forkCount; f++) {
            const flankAz = f === 0 ? -0.30 : f === 1 ? Math.PI + 0.30 : -Math.PI * 0.48;
            const coneAz = isDomeOrder1 && f === 0 ? -Math.PI * 0.46 : nodeAz + (f * Math.PI * 2) / forkCount;
            const fAz = (useAmphitonic ? flankAz : coneAz) + rng.range(-0.26, 0.26);
            const fAng = baseForkAng * (isDomeOrder1 && f === 0 ? rng.range(0.68, 0.94) : rng.range(0.84, 1.16));
            if (shiftFirstFork) {
              // The live apex takes the first relay's place. Move only the
              // remaining buds back along the wood, keeping the tip budget.
              if (f > 0) this.releaseScaffoldLateral(nd, firstRun, f, fAz, fAng);
              continue;
            }
            // At unequal forks one bud follows the parent axis. It inherits
            // that axis's growth order and competes for the next flush.
            const persistence = dna.axisPersistence ?? 0;
            const axial = f === 0 && persistence > 0 &&
              (hashSeed(nd ^ this.seed) >>> 0) / 0x100000000 < persistence;
            const departure = axial ? fAng * (1 - 0.70 * persistence) : fAng;
            const bud = this.addBud(nd, fAz, departure, false, true);
            if (axial) this.budRelay[bud] = AXIAL_SUCCESSOR;
          }
        }
        continue;
      }

      // A running bough can retain a lateral axis between terminal forks.
      // Use bud release and light to decide which side shoots gain enough
      // vigour to become branches. Their growth still competes with the tip.
      if (isLast && order >= 1 && order <= 2 && rank[nd] >= 2 && (dna.axisPersistence ?? 0) > 0) {
        const scaffoldRelease = seekingScaffoldFork
          ? 0.32 + 0.68 * smoothstep01(this.scaffoldRun[nd] / this.scaffoldForkDistance)
          : 1;
        const release = (dna.axisPersistence ?? 0) * dna.reiterationRate * sky[from] / order * scaffoldRelease;
        if ((hashSeed(nd * 97 ^ this.seed) >>> 0) / 0x100000000 < release) {
          const bud = this.addBud(nd, nodeAz, insAngle, false, true);
          this.budRelay[bud] = PERSISTENT_LATERAL;
          continue;
        }
      }

      if (isWhorledPhyllo && order === 0) {
        if (isLast) {
          const per = Math.max(2, dna.budsPerNode);
          const startA = nodeAz + rng.range(-0.3, 0.3);
          for (let b = 0; b < per; b++) {
            const ba = startA + (b * Math.PI * 2) / per + rng.range(-0.22, 0.22);
            this.addBud(nd, ba, insAngle);
          }
        } else {
          const wTier = dna.whorlTiering ?? 0;
          const effInterwhorl = wTier > 0 ? dna.interwhorlRate * (1 - 0.88 * wTier) : dna.interwhorlRate;
          if (rng.chance(effInterwhorl)) {
            this.addBud(nd, nodeAz + rng.range(-0.4, 0.4), insAngle * 0.95);
          }
        }
      } else if (dna.phyllotaxis === "opposite") {
        const baseA = nodeAz + (m % 2 === 0 ? 0 : Math.PI * 0.5);
        this.addBud(nd, baseA, insAngle);
        if (isLast) this.addBud(nd, baseA + Math.PI, insAngle);
      } else if (dna.phyllotaxis === "distichous" && order >= 2) {
        const side = ((rank[nd] + m) & 1) === 0 ? -0.30 : Math.PI + 0.30;
        this.addBud(nd, side + rng.range(-0.24, 0.24), insAngle * 0.90);
      } else if (dna.phyllotaxis === "distichous" && order === 1) {
        const side = ((rank[nd] + m) & 1) === 0 ? -0.22 : Math.PI + 0.22;
        this.addBud(nd, side + rng.range(-0.22, 0.22), insAngle * 0.88);
        if (isLast && dna.curtainLength < 0.8 && py[nd] - origY >= boleMin) {
          this.addBud(nd, (side < 1 ? Math.PI + 0.22 : -0.22) + rng.range(-0.22, 0.22), insAngle * 0.90);
        }
      } else {
        if (isLast || m % 2 === 0) {
          const budAz =
            order >= 2 && dna.apicalDominance < 0.58
              ? (((rank[nd] + m) & 1) === 0 ? -0.30 : Math.PI + 0.30) + rng.range(-0.42, 0.42)
              : nodeAz + m * GOLDEN_ANGLE;
          this.addBud(nd, budAz, insAngle);
          if (order === 0 && dna.budsPerNode >= 2 && isLast && py[nd] - origY >= boleMin) {
            this.addBud(nd, nodeAz + m * GOLDEN_ANGLE + 2.35, insAngle * 1.05);
          } else if (order === 1 && !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.65 && isLast && py[nd] - origY >= boleMin) {
            const altAz = budAz > Math.PI * 0.5 && budAz < Math.PI * 1.5 ? -0.24 : Math.PI + 0.24;
            this.addBud(nd, altAz + rng.range(-0.28, 0.28), insAngle * 0.94);
          }
        }
      }
    }
  }

  /** Move a first-fork bud to the nearest earlier node along its primary bough. */
  private releaseScaffoldLateral(tip: number, run: number, ordinal: number, azimuth: number, angle: number): void {
    const { parent, order, scaffoldRun, limbId, px, py, pz, dx, dy, dz, origin } = this;
    const grid = this.flushGrid;
    const shift = this.scaffoldSideBranching;
    const rise = this.scaffoldDaughterRise;
    const target = run * (1 - shift * (ordinal === 1 ? 0.63 : 0.36) - 0.10 * rise);
    const root = limbId[tip];
    let anchor = tip;
    for (let i = parent[tip]; i >= 0 && order[i] === 1 && limbId[i] === root && scaffoldRun[i] >= 0; i = parent[i]) {
      const previous = anchor === tip ? run : scaffoldRun[anchor];
      if (Math.abs(scaffoldRun[i] - target) > Math.abs(previous - target)) break;
      anchor = i;
    }

    const armAngle = clamp(angle + (7 + 10 * shift + 13 * rise) * DEG, 30 * DEG, (60 + 8 * rise) * DEG);
    const radius = len2(px[anchor] - origin[0], pz[anchor] - origin[2]);
    const reach = clamp(this.dna.matureHeight * 0.09, 0.42, 2.4);
    let best = -Infinity, selected = azimuth;
    for (let i = 0; i < 8; i++) {
      const az = azimuth + i * Math.PI / 4;
      const heading = this.budDirTmp;
      coneDirInto(dx[anchor], dy[anchor], dz[anchor], armAngle, az, heading);
      const [x, y, z] = heading;
      const radial = radius > 0.001 ? (x * (px[anchor] - origin[0]) + z * (pz[anchor] - origin[2])) / radius : 0;
      const light = grid.sampleSky(px[anchor] + reach * x, py[anchor] + reach * y, pz[anchor] + reach * z);
      // Favor lit upper and side space. Avoid a downward hook, an inward
      // crossing and a shoot that simply points along the old bare bough.
      let score = light + 0.96 * Math.min(y, 0.64) - 1.1 * Math.max(0, -radial) -
        0.48 * Math.max(0, radial - 0.68) - 0.32 * Math.max(0, y - 0.86);
      if (rise > 0) {
        const shoulder = grid.sampleSky(px[anchor] + 2.6 * reach * x, py[anchor] + 2.6 * reach * y, pz[anchor] + 2.6 * reach * z);
        // Preserve outward sweep, favor an opening ahead, and avoid a shoot
        // standing straight above the fork or crossing back into the trunk.
        score += rise * (0.7 * shoulder - Math.abs(y - 0.68) - 0.80 * Math.abs(radial - 0.45));
      }
      if (score > best) {
        best = score;
        selected = az;
      }
    }
    const bud = this.addBud(anchor, selected, armAngle, false, true);
    this.budRelay[bud] = SCAFFOLD_LATERAL;
  }

  // A vacant illuminated sample can release an axillary bud on the nearest
  // suitably oriented living lateral. Renew samples from the growing crown
  // each year, so all released shoots compete in the usual light budget.
  private releaseCrownGapBuds(year: number, top: number, grid: SkyGrid, strength: number): void {
    const { dna, origin, liveNodes, liveNodeLen, alive, px, py, pz, dx, dy, dz, order, radius, sky,
      firstChild, nextSibling, firstBud, nextBud, budAlive, budRelay } = this;
    const height = top - origin[1];
    if (year < 7 || height < dna.matureHeight * 0.45) return;
    let radial = 0;
    const candidates: number[] = [];
    const wood: number[] = [];
    for (let n = 0; n < liveNodeLen; n++) {
      const i = liveNodes[n];
      if (alive[i] !== 1 || order[i] === 0 || py[i] < origin[1] + height * 0.34) continue;
      radial = Math.max(radial, Math.hypot(px[i] - origin[0], pz[i] - origin[2]));
      wood.push(i);
      if (order[i] > 3 || sky[i] < 0.18 || radius[i] < Math.max(0.007, height * 0.00085) || firstChild[i] < 0) continue;
      const run = this.scaffoldRun[i];
      if (this.scaffoldForkDistance > 0 && order[i] === 1 && run >= 0 && run < 0.6 * this.scaffoldForkDistance) continue;
      let existing = false;
      for (let b = firstBud[i]; b !== -1; b = nextBud[b]) if (budAlive[b] === 1 && budRelay[b] === GAP_LATERAL) existing = true;
      if (!existing) candidates.push(i);
    }
    if (candidates.length < 4 || radial < 0.6) return;

    const limit = Math.round(strength * Math.min(16, 6 + Math.sqrt(candidates.length)));
    if (limit === 0) return;
    const pitch = Math.max(grid.cell * 1.1, height * 0.088);
    const reach = 2.2 * pitch;
    const empty = 0.47 * pitch;
    const envelope = radial * 0.87;
    const spots: Array<{ x: number; y: number; z: number; i: number; weight: number }> = [];
    const phase = year % 2 === 0 ? 0.22 : -0.22;
    for (let h = origin[1] + height * 0.44; h < origin[1] + height * 0.96; h += pitch) {
      for (let x = -Math.floor(envelope / pitch); x <= Math.floor(envelope / pitch); x++) {
        for (let z = -Math.floor(envelope / pitch); z <= Math.floor(envelope / pitch); z++) {
          const ax = (x + phase) * pitch;
          const az = (z - phase) * pitch;
          if (ax * ax + az * az > envelope * envelope) continue;
          const sx = origin[0] + ax, sz = origin[2] + az;
          const light = grid.sampleSky(sx, h, sz);
          if (light < 0.48 || grid.sampleSigma(sx, h, sz) > 0.20) continue;
          let nearestWood = reach * reach;
          for (const i of wood) {
            const x = sx - px[i], y = h - py[i], z = sz - pz[i];
            nearestWood = Math.min(nearestWood, x * x + y * y + z * z);
            if (nearestWood < empty * empty) break;
          }
          if (nearestWood < empty * empty) continue;

          let parent = -1, best = reach * reach;
          for (const i of candidates) {
            const x = sx - px[i], y = h - py[i], z = sz - pz[i];
            const d2 = x * x + y * y + z * z;
            if (d2 >= best || y < -0.10 * pitch) continue;
            const align = (x * dx[i] + y * dy[i] + z * dz[i]) / Math.sqrt(d2);
            if (align < -0.16 || align > 0.93) continue;
            let overlapping = false;
            for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
              if (alive[c] === 1 && (x * dx[c] + y * dy[c] + z * dz[c]) / Math.sqrt(d2) > 0.80) overlapping = true;
            }
            if (overlapping) continue;
            parent = i;
            best = d2;
          }
          if (parent >= 0) spots.push({ x: sx, y: h, z: sz, i: parent, weight: light * Math.sqrt(nearestWood / best) });
        }
      }
    }
    spots.sort((a, b) => b.weight - a.weight);
    const selected: typeof spots = [];
    for (const spot of spots) {
      const { i } = spot;
      if (selected.some((old) =>
        Math.hypot(px[old.i] - px[i], py[old.i] - py[i], pz[old.i] - pz[i]) < pitch * 0.66 ||
        Math.hypot(old.x - spot.x, old.y - spot.y, old.z - spot.z) < pitch * 0.95)) continue;
      const vx = spot.x - px[i], vy = spot.y - py[i], vz = spot.z - pz[i];
      const basis = Math.abs(dy[i]) < 0.9;
      let bx = basis ? -dz[i] : 0, by = basis ? 0 : dz[i], bz = basis ? dx[i] : -dy[i];
      const nb = Math.hypot(bx, by, bz) || 1;
      bx /= nb; by /= nb; bz /= nb;
      const qx = dy[i] * bz - dz[i] * by, qy = dz[i] * bx - dx[i] * bz, qz = dx[i] * by - dy[i] * bx;
      const azimuth = Math.atan2(vx * qx + vy * qy + vz * qz, vx * bx + vy * by + vz * bz);
      const angle = Math.acos(clamp((vx * dx[i] + vy * dy[i] + vz * dz[i]) / Math.hypot(vx, vy, vz), -1, 1));
      const bud = this.addBud(i, azimuth, angle);
      this.budRelay[bud] = GAP_LATERAL;
      selected.push(spot);
      if (selected.length >= limit) break;
    }
  }

  allocateAndGrow(
    year: number,
    maxTopY: number,
    grid: SkyGrid,
    windBias?: readonly [number, number],
    neighbors?: readonly (readonly [number, number])[],
    wood?: WoodIndex,
  ): void {
    this.flushWood = wood;
    const { dna, count, rng, tgtKind, tgtIdx, tgtW, liveNodeLen: liveLenBefore, liveNodes } = this;
    if (count >= this.maxNodes - 240) return;

    const isWhorled = dna.phyllotaxis === "whorled";
    const isExcurrentWhorled = isWhorled && dna.apicalDominance >= 0.65;
    const boleMin =
      dna.basitony >= 0.45
        ? 0.08
        : isExcurrentWhorled
          ? dna.shadeTolerance >= 0.74
            ? 0.14
            : 0.35
          : dna.basalShootRate > 0.25
            ? 0.35
            : dna.apicalDominance < 0.58 && dna.curtainLength < 0.8
              ? Math.min(1.75, dna.matureHeight * 0.095)
              : Math.min(2.1, dna.matureHeight * 0.12);

    const topLocal = maxTopY - this.origin[1];
    const hRatio = topLocal / Math.max(1, dna.matureHeight);
    const heightSatExp = !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.58 ? 0.48 : 0.92;
    const heightSaturation = clamp(1.12 * Math.exp(-heightSatExp * hRatio * hRatio), 0.14, 1.12);
    const ageProgress = clamp(year / Math.max(1, dna.matureYears), 0.05, 1.35);
    const intraLeafArea =
      clamp(0.65 + 0.055 * dna.leafScaleCm, 0.70, 1.85) *
      clamp(0.78 + 0.22 * dna.foliageDensity, 0.82, 1.15) *
      clamp(dna.internodeLen / 0.40, 0.35, 1.15) *
      clamp(Math.pow(grid.cell / 0.92, 1.25), 0.24, 1.12) *
      0.16;

    // Target metamer budget per flush scales gracefully from sapling/shrub to tall mature canopy without saturating arena prematurely
    const rawBudget = (6 + 195 * Math.pow(ageProgress, 1.06)) * (0.38 + 0.62 * heightSaturation) * clamp(dna.matureHeight / 20, 0.55, 1.45);
    const gapColonization = dna.gapColonization ?? 0;
    // Additional photosynthate is proportional to measured light capture by the
    // live crown. Activation declines in shaded or young sparse crowns.
    const crownIntake = gapColonization > 0
      ? clamp(this.gatheredLight[0] / Math.max(10, Math.pow(topLocal, 1.48) * 1.35), 0, 1)
      : 0;
    const extraSupply = 0.85 * gapColonization * crownIntake * smoothstep01((ageProgress - 0.20) / 0.45);
    const budget = clamp(rawBudget * (1 + extraSupply), 6, 265 + 35 * smoothstep01(gapColonization / 0.25));

    this.flushYear = year;
    this.flushHeightSat = heightSaturation;
    this.flushTopLocal = topLocal;
    const spreadRatio = dna.lateralExtension / Math.max(0.55, dna.hydraulicResistance);
    const decurHydBoost =
      !isExcurrentWhorled && dna.curtainLength < 0.8 && dna.apicalDominance < 0.58
        ? clamp(1.32 + 0.45 * Math.max(0, spreadRatio - 0.65), 1.32, 1.72)
        : 1.16;
    this.flushMaxHydPath = Math.max(2.6, dna.matureHeight * decurHydBoost);
    this.flushBaseStep = dna.internodeLen * (0.76 + 0.36 * clamp(dna.matureHeight / 20, 0.35, 1.45));
    this.flushSpreadBias = 1 - dna.apicalDominance;
    this.flushIntraLeafArea = intraLeafArea;
    this.flushBoleMin = boleMin;
    this.flushGrid = grid;
    this.flushWindBias = windBias;
    this.flushNeighbors = neighbors;

    // Populate lineage-aware module shyness hash for outer Order >= 1 shoots
    const shy = dna.boughShyness ?? 0;
    this.flushModActive =
      ((year >= 7 && dna.subCrownClumping > 0.28 && !isExcurrentWhorled) || (shy > 0 && year >= 4)) &&
      dna.curtainLength < 0.8 &&
      liveLenBefore >= (shy > 0 ? 24 : 40);
    if (this.flushModActive) {
      let mEp = ++this.modEpoch;
      if (mEp >= 1_000_000_000) {
        this.modHashEpoch.fill(0);
        this.modEpoch = 1;
        mEp = 1;
      }
      const modCell = clamp(0.55 + 0.35 * dna.subCrownClumping, 0.62, 0.88);
      const mInv = 1 / modCell;
      this.flushModCell = modCell;
      this.flushModInvCell = mInv;
      const mhOcc = this.modHashOcc;
      mhOcc.fill(0);
      const mhEp = this.modHashEpoch;
      const mhKey = this.modHashKey;
      const mhLimb = this.modHashLimb;
      const mhX = this.modHashX;
      const mhY = this.modHashY;
      const mhZ = this.modHashZ;
      const ox = this.origin[0];
      const oy = this.origin[1];
      const oz = this.origin[2];
      const mPx = this.px;
      const mPy = this.py;
      const mPz = this.pz;
      const mOrd = this.order;
      const mFc = this.firstChild;
      const mTb = this.tBud;
      const mBy = this.birthYear;
      const mLimb = this.limbId;
      for (let li = 1; li < liveLenBefore; li++) {
        const idx = liveNodes[li];
        if (mOrd[idx] < 1) continue;
        if (mFc[idx] !== -1 && mTb[idx] !== 1 && year - mBy[idx] > 2) continue;
        const sx = mPx[idx];
        const sy = mPy[idx];
        const sz = mPz[idx];
        if ((sx - ox) * (sx - ox) + (sz - oz) * (sz - oz) <= 1.21) continue;
        const mcx = Math.max(1, Math.min(1022, Math.floor((sx - ox) * mInv) + 512));
        const mcy = Math.max(1, Math.min(1022, Math.floor((sy - oy) * mInv) + 512));
        const mcz = Math.max(1, Math.min(1022, Math.floor((sz - oz) * mInv) + 512));
        const mk = (mcy << 20) | (mcz << 10) | mcx;
        const limb = mLimb[idx];
        const slot0 = (Math.imul(mk, 2654435761) >>> 0) & 32767;
        let slot = slot0;
        let distinct = 0;
        let skip = false;
        let freeSlot = -1;
        for (let probe = 0; probe < 12; probe++) {
          if (mhEp[slot] !== mEp) {
            freeSlot = slot;
            break;
          }
          if (mhKey[slot] === mk) {
            if (mhLimb[slot] === limb) {
              const ddx = mhX[slot] - sx;
              const ddy = mhY[slot] - sy;
              const ddz = mhZ[slot] - sz;
              if (ddx * ddx + ddy * ddy + ddz * ddz < 0.1225) {
                skip = true;
                break;
              }
            } else {
              distinct++;
              if (distinct >= 2) {
                skip = true;
                break;
              }
            }
          }
          slot = (slot + 1) & 32767;
        }
        if (!skip && freeSlot >= 0) {
          mhOcc[slot0 >>> 5] |= 1 << (slot0 & 31);
          mhEp[freeSlot] = mEp;
          mhKey[freeSlot] = mk;
          mhLimb[freeSlot] = limb;
          mhX[freeSlot] = sx;
          mhY[freeSlot] = sy;
          mhZ[freeSlot] = sz;
        }
      }
    }

    // Total photosynthetic supply at root(s)
    const rootLight = Math.max(0.1, this.gatheredLight[0]);
    const scaleFactor = budget / rootLight;

    this.vigorIn.fill(0, 0, count);
    this.tVigor.fill(0, 0, count);
    if (gapColonization > 0 && !this.plannedScaffold) this.releaseCrownGapBuds(year, maxTopY, grid, gapColonization);
    const lbcBefore = this.liveBudCount;
    const lbl = this.liveBudList;
    for (let k = 0; k < lbcBefore; k++) {
      this.budVigor[lbl[k]] = 0;
    }

    let basalStems = 0;
    for (let c = this.firstChild[0]; c !== -1; c = this.nextSibling[c]) {
      if (this.alive[c] === 1 && this.order[c] === 0) basalStems++;
    }
    basalStems = Math.max(1, basalStems);
    this.vigorIn[0] = Math.max(year <= 3 ? 3.2 * basalStems : 1.2 * basalStems, rootLight * scaleFactor);
    const hasNeighbors = Boolean(neighbors && neighbors.length > 0);
    const azGain = hasNeighbors ? 2.4 : 0.95;
    const colTmp = this.colTmp;

    const sizeExp = (0.40 + 0.18 * dna.favorBright) * (1 - 0.32 * dna.apicalDominance);
    const qualExp = 0.55 + 1.15 * dna.favorBright;
    const invMatureH = 1 / Math.max(1, dna.matureHeight);
    const { lutQual, lutBud, lutBudRel, lutSize } = this;
    if (this.cachedFavorBright !== dna.favorBright) {
      this.cachedFavorBright = dna.favorBright;
      const budExp = qualExp * 0.86;
      for (let k = 0; k <= 256; k++) {
        const x = Math.max(0.01, k * (1.66 / 256));
        const lx = Math.log(x);
        lutQual[k] = Math.exp(qualExp * lx);
        lutBud[k] = Math.exp(budExp * lx);
      }
    }
    if (this.cachedSizeExp !== sizeExp) {
      this.cachedSizeExp = sizeExp;
      for (let k = 0; k <= 512; k++) {
        const x = Math.max(0.02, k * (16 / 512));
        lutSize[k] = Math.exp(sizeExp * Math.log(x));
      }
    }
    const lutSizeScale = 512 / 16;
    const lutScale = 256 / 1.66;
    const {
      alive,
      order: ordArr,
      sky,
      skyDx,
      skyDz,
      px,
      py,
      pz,
      dx,
      dy,
      dz,
      tBud,
      firstChild,
      nextSibling,
      firstBud,
      nextBud,
      budAlive,
      budLocD,
      budLocP,
      budLocQ,
      budRelay,
      vigorIn,
      tVigor,
      budVigor,
      gatheredLight,
      liveCount,
      isCont,
      rank,
      apicalSignal,
    } = this;

    // Acropetal Borchert-Honda + Auxin apportionment
    const { radius: radArr, birthYear: byArr, origin } = this;
    const origY = origin[1];
    const crownColonizeReach = clamp(dna.matureHeight * 0.19, 1.6, 4.1);
    const isBroadCrown = dna.apicalDominance < 0.72 && !isExcurrentWhorled;
    const isWhorledPhyllo = isExcurrentWhorled;
    for (let li = 0; li < liveLenBefore; li++) {
      const i = liveNodes[li];
      const v = vigorIn[i];
      if (v <= (ordArr[i] === 0 && sky[i] > 0.35 ? 0.008 : 0.05)) continue;
      const fc = firstChild[i];
      const fb = firstBud[i];
      const tb = tBud[i];
      if (fc === -1 && tb !== 1 && fb === -1) continue;
      if (fc !== -1 && nextSibling[fc] === -1 && tb !== 1 && fb === -1 && alive[fc] === 1) {
        vigorIn[fc] = v;
        continue;
      }
      if (fc === -1 && tb !== 1 && fb !== -1 && nextBud[fb] === -1 && budAlive[fb] === 1) {
        budVigor[fb] = v;
        continue;
      }

      const ordI = ordArr[i];
      const nodeHRatio = (py[i] - origY) * invMatureH;
      let localApical = 0.5;
      let latBase = 0.5;
      if (ordI === 0 || fb !== -1) {
        const phaseT = smoothstep01((nodeHRatio - dna.crownBreakFrac * 0.85) / Math.max(0.12, dna.crownBreakFrac * 0.48));
        const phaseApical = dna.juvenileApical + (dna.apicalDominance - dna.juvenileApical) * phaseT;
        const heightFade = Math.exp(-0.95 * Math.max(0, nodeHRatio - dna.crownBreakFrac) * dna.auxinDecay);
        localApical = clamp(phaseApical * apicalSignal[i] * heightFade, 0.22, 0.98);
        if (ordI === 0) {
          latBase =
            isWhorledPhyllo
              ? 0.62 - 0.24 * localApical
              : dna.apicalDominance < 0.62
                ? 0.58 + 0.50 * (1 - localApical)
                : 1 - 0.52 * localApical;
        }
      }
      const rankTaper = isWhorledPhyllo ? 0 : 0.14 * smoothstep01((rank[i] - 1) / 4);
      const axisPersist =
        ordI === 0
          ? localApical
          : clamp(0.22 + 0.52 * dna.apicalDominance - 0.08 * (ordI - 1) - 0.024 * rank[i] - rankTaper, 0.14, 0.76);

      let totalW = 0;
      let tgtLen = 0;
      let mainK = -1;

      for (let c = fc; c !== -1; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        const rawLight = Math.max(0.02, gatheredLight[c]);
        const isMain = isCont[c] === 1;
        const floorMult = 5.5 * heightSaturation * Math.max(0.25, sky[c]);
        const lShare =
          ordArr[c] === 0 && isMain && py[c] - origY < dna.matureHeight * 0.92
            ? Math.max(rawLight, floorMult)
            : rawLight;
        const meanQ = clamp(rawLight / Math.max(1, liveCount[c]), 0.08, 1.25);
        const apBias =
          ordI === 0
            ? isMain
              ? 0.55 + 0.76 * localApical
              : (isWhorledPhyllo ? (dna.apicalDominance >= 0.75 ? 0.86 - 0.22 * localApical : 0.70 - 0.26 * localApical) : latBase) * (1 - 0.34 * dna.branchingLoss)
            : isMain
              ? 0.62 + 0.56 * axisPersist
              : (1.08 - 0.36 * axisPersist) * (1 - 0.36 * dna.branchingLoss);
        const qf = meanQ * lutScale;
        const qi = qf <= 0 ? 0 : qf >= 255 ? 255 : qf | 0;
        const meanPow = lutQual[qi] + (lutQual[qi + 1] - lutQual[qi]) * (qf - qi);
        let sizePow: number;
        if (lShare < 16) {
          const sf = lShare * lutSizeScale;
          const si = sf <= 0 ? 0 : sf >= 511 ? 511 : sf | 0;
          sizePow = lutSize[si] + (lutSize[si + 1] - lutSize[si]) * (sf - si);
        } else {
          sizePow = Math.exp(sizeExp * Math.log(lShare));
        }
        const dorsalBoost =
          !isMain &&
          ordI === 1 &&
          ordArr[c] === 2 &&
          dna.reiterationRate > 0.25 &&
          dna.apicalDominance < 0.72 &&
          dy[c] > 0.20 &&
          sky[c] > 0.32
            ? 1 + 0.85 * dna.reiterationRate
            : 1;
        // Modulate the split once at the lateral collar. Continuation
        // internodes must not repeatedly compound the family's gain.
        const share = !isMain && this.boughs ? this.boughs.share[c] : 1;
        const w = apBias * dorsalBoost * sizePow * meanPow * share;
        if (w > 0 && tgtLen < tgtKind.length) {
          if (ordI === 0 && ordArr[c] === 0 && isMain) mainK = tgtLen;
          tgtKind[tgtLen] = 0;
          tgtIdx[tgtLen] = c;
          tgtW[tgtLen] = w;
          tgtLen++;
          totalW += w;
        }
      }

      const hasTerminal = tb === 1;
      if (hasTerminal) {
        const lShare = Math.max(0.04, sky[i]);
        const termPersist = ordI === 0 ? localApical : axisPersist;
        const apBias = (0.65 + 0.85 * termPersist) * (ordI === 0 ? 1.15 : 1.0);
        const tf = lShare * lutScale;
        const ti = tf <= 0 ? 0 : tf >= 255 ? 255 : tf | 0;
        const w = apBias * (lutQual[ti] + (lutQual[ti + 1] - lutQual[ti]) * (tf - ti));
        if (tgtLen < tgtKind.length) {
          tgtKind[tgtLen] = 1;
          tgtIdx[tgtLen] = i;
          tgtW[tgtLen] = w;
          tgtLen++;
          totalW += w;
        }
      }

      const sympodialReleased = !hasTerminal && fc === -1;
      const hAboveGround = py[i] - origY;
      const isYoungTrunk = ordI === 0 && year - byArr[i] <= 3 && hAboveGround >= boleMin;
      const isScaffoldZone =
        ordI === 0 &&
        !isWhorledPhyllo &&
        hAboveGround >= boleMin &&
        hAboveGround < dna.matureHeight * Math.max(0.32, dna.crownBreakFrac * 1.15);
      const belowBole = ordI === 0 && hAboveGround < boleMin;
      const sNodeX = skyDx[i];
      const sNodeZ = skyDz[i];
      const firstLiveBud = fb;

      if (firstLiveBud !== -1) {
        const hasColNode =
          ordI >= 1 &&
          ordI <= 3 &&
          rank[i] >= 1 &&
          rank[i] <= (isBroadCrown ? 22 : 8) &&
          dna.apicalDominance < 0.72 &&
          (fc === -1 || v >= 0.14);
        let colDx = 0;
        let colDy = 1;
        let colDz = 0;
        let colPull = 0;
        if (hasColNode) {
          grid.sampleColonizationInto(
            px[i],
            py[i],
            pz[i],
            isBroadCrown ? crownColonizeReach : clamp(dna.internodeLen * 3.4, 1.2, 2.2),
            colTmp,
          );
          colDx = colTmp[0];
          colDy = colTmp[1];
          colDz = colTmp[2];
          colPull = colTmp[3];
        }
        const pDx = dx[i];
        const pDy = dy[i];
        const pDz = dz[i];
        const bx0 = Math.abs(pDy) < 0.9 ? 0 : 1;
        const by0 = Math.abs(pDy) < 0.9 ? 1 : 0;
        let prx = -pDz * by0;
        let pry = pDz * bx0;
        let prz = pDx * by0 - pDy * bx0;
        const prL = len3(prx, pry, prz) || 1;
        const invPrL = 1 / prL;
        prx *= invPrL;
        pry *= invPrL;
        prz *= invPrL;
        const qrx = pDy * prz - pDz * pry;
        const qry = pDz * prx - pDx * prz;
        const qrz = pDx * pry - pDy * prx;

        for (let bi = firstLiveBud; bi !== -1; bi = nextBud[bi]) {
          if (budAlive[bi] !== 1) continue;
          const bD = budLocD[bi];
          const bP = budLocP[bi];
          const bQ = budLocQ[bi];
          const bDirX = pDx * bD + prx * bP + qrx * bQ;
          const bDirY = pDy * bD + pry * bP + qry * bQ;
          const bDirZ = pDz * bD + prz * bP + qrz * bQ;
          const azAlign = bDirX * sNodeX + bDirZ * sNodeZ;
          let lShare = clamp(sky[i] * (1 + azGain * azAlign), 0.04, 1.45);
          let gapAlign = 0;
          if (colPull > 0.16) {
            gapAlign = Math.max(0, bDirX * colDx + bDirY * colDy * 0.65 + bDirZ * colDz);
            lShare = clamp(lShare + 0.44 * colPull * gapAlign, 0.04, 1.70);
          }
          let apBias: number;
          if (sympodialReleased) {
            apBias = (budRelay[bi] === AXIAL_SUCCESSOR ? 1.85 * (1 + 0.65 * (dna.axisPersistence ?? 0)) : budRelay[bi] === 1 ? 1.85 : 1.55) * (1 - 0.22 * dna.branchingLoss);
          } else {
            const suppression =
              ordI === 0 && !isWhorledPhyllo && this.distFromApex[i] < 1.6
                ? 1 - 0.60 * localApical
                : ordI === 0 && isWhorledPhyllo
                  ? 0.96 - 0.42 * localApical
                  : 1 - 0.40 * localApical;
            apBias = Math.max(0.20, suppression) * (1 - 0.32 * dna.branchingLoss);
          }
          if (budRelay[bi] === PERSISTENT_LATERAL) apBias *= 1 + (dna.axisPersistence ?? 0);
          if (budRelay[bi] === GAP_LATERAL) apBias *= 2 + 3 * gapColonization;
          if (isYoungTrunk) apBias *= 2.4;
          if (isScaffoldZone && sky[i] > 0.52) apBias *= 1.95;
          if (colPull > 0.16) apBias *= 1 + (colPull > 0.24 && gapAlign > 0.35 ? 1.10 : 0.62) * colPull * gapAlign;
          if (
            ordI >= 1 &&
            ordI <= (!isWhorledPhyllo ? 3 : 2) &&
            rank[i] >= 1 &&
            rank[i] <= (!isWhorledPhyllo ? 22 : 14) &&
            (sky[i] > 0.18 || colPull > 0.18)
          ) {
            apBias *= ordI <= 2 ? (dna.apicalDominance < 0.68 ? 1.88 : 1.52) : 1.42;
          }
          if (belowBole) apBias *= 0.28;
          // Proximal axils can still retain small shoots. The leading apex
          // keeps precedence over them while extending the scaffold.
          if (this.scaffoldForkDistance > 0 && ordI === 1 && this.scaffoldRun[i] >= 0) {
            apBias *= 0.55 + 0.45 * smoothstep01(this.scaffoldRun[i] / this.scaffoldForkDistance);
          }
          if (budRelay[bi] === SCAFFOLD_LATERAL) apBias = Math.max(apBias, 1.65 + 1.1 * this.scaffoldSideBranching);
          const bf = lShare * lutScale;
          const bIdx = bf <= 0 ? 0 : bf >= 255 ? 255 : bf | 0;
          const bt = bf - bIdx;
          const lutB = sympodialReleased ? lutBudRel : lutBud;
          const budQ = lutB[bIdx] + (lutB[bIdx + 1] - lutB[bIdx]) * bt;
          const w = apBias * budQ;
          if (w > 0 && tgtLen < tgtKind.length) {
            tgtKind[tgtLen] = 2;
            tgtIdx[tgtLen] = bi;
            tgtW[tgtLen] = w;
            tgtLen++;
            totalW += w;
          }
        }
      }

      if (ordI === 0 && mainK >= 0 && nodeHRatio < dna.crownBreakFrac) {
        const latW = totalW - tgtW[mainK];
        if (latW > 0) {
          const minMainFrac = dna.curtainLength < 0.8 && dna.apicalDominance < 0.60 && hAboveGround >= boleMin ? 0.68 + 0.22 * localApical : 0.72 + 0.21 * localApical;
          const minMainW = (latW * minMainFrac) / Math.max(0.05, 1 - minMainFrac);
          if (tgtW[mainK] < minMainW) {
            totalW += minMainW - tgtW[mainK];
            tgtW[mainK] = minMainW;
          }
        }
      }

      if (totalW <= 1e-9) continue;
      const invTotalW = v / totalW;
      for (let k = 0; k < tgtLen; k++) {
        const share = tgtW[k] * invTotalW;
        const kind = tgtKind[k];
        const idx = tgtIdx[k];
        if (kind === 0) vigorIn[idx] = share;
        else if (kind === 1) tVigor[idx] = share;
        else budVigor[idx] = share;
      }
    }

    // Directed epitonic / dorsal + azimuthal gap-filling adaptive reiteration on sunlit Order 1-2 limbs
    if (
      year >= 5 &&
      dna.reiterationRate > 0.20 &&
      dna.apicalDominance < 0.72 &&
      !isWhorledPhyllo &&
      dna.curtainLength < 0.8
    ) {
      const isWidePastureBroad =
        !isWhorledPhyllo && dna.curtainLength < 0.8 && dna.apicalDominance <= 0.50 && dna.lateralExtension >= 0.96 && dna.basitony < 0.40;
      const dorsalProb = dna.reiterationRate * (isWidePastureBroad ? 0.44 : 0.38);
      const legacyEpiProb = dna.reiterationRate * 0.075;
      const sigHeight = Math.max(1.2, grid.cell * 1.25);
      const maxDorsalAbsDy = isWidePastureBroad ? 0.65 : 0.60;
      const maxDorsalSigAbove = isWidePastureBroad ? 0.76 : 0.70;
      for (let li = 1; li < liveLenBefore; li++) {
        const i = liveNodes[li];
        const ord = ordArr[i];
        if (ord !== 1 && ord !== 2) continue;
        if (radArr[i] < 0.010 || year - byArr[i] < 2 || sky[i] <= 0.22) continue;
        const absDy = Math.abs(dy[i]);
        if (absDy >= 0.80) continue;

        if (absDy < maxDorsalAbsDy && py[i] - origY >= boleMin) {
          let hasLiveEpiBud = false;
          for (let b0 = firstBud[i]; b0 !== -1; b0 = nextBud[b0]) {
            if (budAlive[b0] === 1 && this.budEpi[b0] === 1) {
              hasLiveEpiBud = true;
              break;
            }
          }
          if (hasLiveEpiBud) continue;

          const sigAbove = grid.sampleSigma(px[i], py[i] + sigHeight, pz[i]);
          if (sigAbove > maxDorsalSigAbove) continue;

          grid.sampleColonizationInto(px[i], py[i], pz[i], crownColonizeReach, colTmp);
          const colPull = colTmp[3];
          if (colPull <= 0.13) continue;

          let hasColChild = false;
          for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
            if (alive[c] === 1 && isCont[c] === 0) {
              if (dx[c] * colTmp[0] + dy[c] * colTmp[1] + dz[c] * colTmp[2] > 0.55) {
                hasColChild = true;
                break;
              }
            }
          }
          if (hasColChild) continue;

          const openSkyBonus = (1 - clamp(sigAbove / maxDorsalSigAbove, 0, 1)) * (0.65 + 0.75 * colPull);
          if (rng.chance(clamp(dorsalProb * (0.95 + 1.25 * openSkyBonus), 0, 0.66))) {
            const pDx = dx[i];
            const pDy = dy[i];
            const pDz = dz[i];
            const bx0 = Math.abs(pDy) < 0.9 ? 0 : 1;
            const by0 = Math.abs(pDy) < 0.9 ? 1 : 0;
            let prx = -pDz * by0;
            let pry = pDz * bx0;
            let prz = pDx * by0 - pDy * bx0;
            const prL = len3(prx, pry, prz) || 1;
            prx /= prL;
            pry /= prL;
            prz /= prL;
            const qrx = pDy * prz - pDz * pry;
            const qry = pDz * prx - pDx * prz;
            const qrz = pDx * pry - pDy * prx;

            const projP = colTmp[0] * prx + colTmp[1] * pry + colTmp[2] * prz;
            const projQ = colTmp[0] * qrx + colTmp[1] * qry + colTmp[2] * qrz;
            const targetQ = Math.min(-0.08, projQ * 0.78 - 0.18);
            const dorsalAz = Math.atan2(targetQ, projP * 0.95) + rng.range(-0.18, 0.18);
            const dorsalAng = rng.range(36, 66) * DEG;
            const bi = this.addBud(i, dorsalAz, dorsalAng, true, true);
            this.budVigor[bi] = 1.40 + 0.65 * colPull;
          }
        } else if (radArr[i] >= 0.022 && year - byArr[i] >= 3) {
          let liveLat = 0;
          for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
            if (alive[c] === 1 && isCont[c] === 0) {
              liveLat = 1;
              break;
            }
          }
          if (liveLat === 0 && rng.chance(legacyEpiProb)) {
            const bi = this.addBud(i, -Math.PI * 0.5 + rng.range(-0.55, 0.55), rng.range(32, 54) * DEG, true);
            this.budVigor[bi] = 1.20;
          }
        }
      }
    }

    // Basitonic basal collar renewal shoots for multi-stem shrubs when single-stem mode is off
    if (dna.basitony >= 0.50 && this.singleStemClearY <= 0 && year >= 2 && year <= 5) {
      const collarProb = clamp(0.18 * dna.basitony, 0.08, 0.25);
      for (let li = 0; li < liveLenBefore; li++) {
        const i = liveNodes[li];
        if (ordArr[i] === 0 && py[i] - origY < 0.22 && sky[i] > 0.30 && rng.chance(collarProb)) {
          const az = rng.range(0, Math.PI * 2);
          const ang = rng.range(28, 48) * DEG;
          const bi = this.addBud(i, az, ang, true);
          this.budVigor[bi] = 1.15;
        }
      }
    }

    // Elongate active terminal & lateral buds
    const beforeBudCount = this.budCount;
    // Light-responsive shoots can use this year's allocation immediately.
    // Snapshot before elongating: buds made by these shoots must wait a flush.
    const releasedBudCount = gapColonization > 0 ? this.liveBudCount : lbcBefore;
    const treeScaleGate = clamp(dna.matureHeight / 8, 0.28, 1.0) / Math.sqrt(basalStems);
    const excurrentDamp = 1 + 2.4 * smoothstep01((dna.apicalDominance - 0.62) / 0.28);
    const termDirTmp = this.budDirTmp;
    for (let li = 0; li < liveLenBefore; li++) {
      const i = liveNodes[li];
      if (tBud[i] !== 1) continue;
      const v = tVigor[i];
      const minTVig =
        ordArr[i] === 0
          ? 0
          : (0.042 + 0.020 * Math.min(4, ordArr[i] - 1)) * treeScaleGate * (ordArr[i] >= 2 ? excurrentDamp : 1);
      if (v < minTVig) continue;
      tBud[i] = 0;
      this.elongateShoot(i, dx[i], dy[i], dz[i], true, ordArr[i], Math.max(1, v), this.az[i]);
    }

    for (let k = 0; k < releasedBudCount; k++) {
      const bi = this.liveBudList[k];
      if (this.budAlive[bi] !== 1) continue;
      const nd = this.budNode[bi];
      const v = this.budVigor[bi];
      const isForkNode = tBud[nd] === 0 && firstChild[nd] === -1;
      const isRelayBud = this.budRelay[bi] !== 0;
      // Nothing sprouts from the side of a stem that is to stay clear, from a fresh bud or from old bark.
      if (dna.boleFloor && ordArr[nd] === 0 && firstChild[nd] !== -1 && py[nd] - origY < dna.boleFloor * dna.matureHeight) {
        this.budAlive[bi] = 0;
        continue;
      }
      // Nor from a limb that is to be bare up to where the leaves begin.
      if (dna.leafFloor && ordArr[nd] > 0 && firstChild[nd] !== -1 && py[nd] - origY < leavesFrom(dna, this.seed, px[nd] - this.origin[0], pz[nd] - this.origin[2]) * dna.matureHeight) {
        this.budAlive[bi] = 0;
        continue;
      }
      const inScaffold =
        ordArr[nd] === 0 &&
        !isWhorledPhyllo &&
        py[nd] - origY >= boleMin &&
        py[nd] - origY < dna.matureHeight * Math.max(0.32, dna.crownBreakFrac * 1.15) &&
        sky[nd] > 0.52;
      const minVig =
        (isRelayBud || (isForkNode && ordArr[nd] === 0)) && !hasNeighbors
          ? 0.015
          : isRelayBud
            ? 0.12 * treeScaleGate
            : isForkNode
              ? 0.13 * treeScaleGate
              : inScaffold
                ? 0.14 * treeScaleGate
                : ordArr[nd] === 0
                  ? isWhorledPhyllo && py[nd] - origY > boleMin
                    ? 0.025
                    : 0.18 * treeScaleGate
                  : (0.10 + 0.02 * Math.min(3, Math.max(0, ordArr[nd] - 1))) * treeScaleGate * (ordArr[nd] >= 2 ? excurrentDamp : 1);
      const effMinVig =
        ordArr[nd] >= 1 && ordArr[nd] <= (isWhorledPhyllo ? 2 : 3) && rank[nd] >= 1 && rank[nd] <= (isWhorledPhyllo ? 10 : 22) && dna.apicalDominance < 0.68
          ? minVig * 0.66
          : minVig;
      if (v < effMinVig) continue;
      const wTier = dna.whorlTiering ?? 0;
      if (wTier > 0 && isWhorledPhyllo && ordArr[nd] === 0 && !isRelayBud) {
        const minTierGap = (0.30 + 0.62 * wTier) * dna.internodeLen * clamp(dna.matureHeight / 18, 0.6, 1.45);
        let tooClose = false;
        for (let ap = this.parent[nd]; ap >= 0 && ordArr[ap] === 0 && py[nd] - py[ap] < minTierGap; ap = this.parent[ap]) {
          for (let ch = firstChild[ap]; ch !== -1; ch = nextSibling[ch]) {
            if (alive[ch] === 1 && ordArr[ch] === 1) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) break;
        }
        if (tooClose) continue;
      }
      this.budAlive[bi] = 0;
      const epi = this.budEpi[bi] === 1;
      const breakCap =
        dna.apicalDominance >= 0.54
          ? dna.matureHeight * 0.72
          : dna.matureHeight * Math.max(0.24, dna.crownBreakFrac) * 1.05;
      let forkSibs = 0;
      let isFirstRelay = true;
      if (isRelayBud) {
        for (let b2 = firstBud[nd]; b2 !== -1; b2 = this.nextBud[b2]) {
          if (b2 < beforeBudCount && this.budRelay[b2] !== 0) {
            forkSibs++;
            if (b2 < bi) isFirstRelay = false;
          }
        }
      }
      const preserveOrder = this.budRelay[bi] === AXIAL_SUCCESSOR || (this.budRelay[bi] !== PERSISTENT_LATERAL && this.budRelay[bi] !== GAP_LATERAL && this.budRelay[bi] !== SCAFFOLD_LATERAL &&
        !epi &&
        isRelayBud &&
        dna.apicalDominance < 0.72 &&
        (ordArr[nd] === 0
          ? !((dna.scaffoldSpacing ?? 0) > 0 && this.firstChild[nd] >= 0) && !(forkSibs >= 2) && py[nd] - origY < breakCap && sky[nd] >= 0.20
          : ordArr[nd] === 1 && !isWhorledPhyllo && dna.curtainLength < 0.8
            ? isFirstRelay && rank[nd] < 10 && py[nd] - origY < dna.matureHeight * 0.78 && dy[nd] > 0.12
            : !(forkSibs >= 2) && rank[nd] < 24));
      const az = this.budAz[bi];
      const ang = this.budAngle[bi];
      // A daughter can continue its parent's developmental order, while its
      // lateral insertion still resets its internode rank and departure angle.
      const reiterated = gapColonization > 0 && !epi && ordArr[nd] >= 1 && ordArr[nd] <= 3 &&
        this.budRelay[bi] === 1 && forkSibs >= 2 && !isFirstRelay &&
        (hashSeed(bi * 67 ^ this.seed) >>> 0) / 0x100000000 < gapColonization;
      const newOrder = this.plannedScaffold ? Math.min(6, Math.max(4, ordArr[nd] + 1)) :
        epi ? Math.min(3, ordArr[nd] + 1) : preserveOrder || reiterated ? ordArr[nd] : Math.min(6, ordArr[nd] + 1);
      coneDirInto(dx[nd], dy[nd], dz[nd], ang, az, termDirTmp);
      if (termDirTmp[1] < -0.55 && dna.woodStiffness > 0.2) {
        coneDirInto(dx[nd], dy[nd], dz[nd], ang, az + Math.PI, termDirTmp);
      }
      const elongationVigor = this.budRelay[bi] === GAP_LATERAL
        ? v * (1 + 2.1 * gapColonization * sky[nd])
        : this.budRelay[bi] === SCAFFOLD_LATERAL
          ? Math.max(0.85, v)
          : preserveOrder || reiterated || epi ? Math.max(0.95, v) : v;
      this.elongateShoot(nd, termDirTmp[0], termDirTmp[1], termDirTmp[2], preserveOrder, newOrder, elongationVigor, az, this.budRelay[bi] === SCAFFOLD_LATERAL);
    }
  }

  thicken(year: number): void {
    const {
      dna,
      liveNodeLen,
      liveNodes,
      alive,
      pipeArea,
      heartArea,
      firstChild,
      nextSibling,
      segLen,
      birthYear,
      order,
      liveCount,
      radius,
      prevRadius,
      parent,
    } = this;
    for (let li = 0; li < liveNodeLen; li++) {
      const idx = liveNodes[li];
      prevRadius[idx] = radius[idx];
    }
    const p = dna.pipeExponent;
    const invP = 1 / p;
    const tipArea = Math.pow(dna.tipRadiusMm / 1000, p);
    const keepYears = dna.foliageRetentionYears;
    const tipClusterPipes = dna.phyllotaxis === "whorled" ? 6.5 : 7.2;
    const tipAreaBase = tipArea * tipClusterPipes;
    const tipLeafR = Math.pow(Math.max(tipArea, tipAreaBase), invP);
    const invInternodeDisused = 0.012 / Math.max(0.1, dna.internodeLen);
    const heartBase = tipArea * 0.22 * clamp(dna.matureHeight / 19, 0.45, 1.35);
    const tipArea25 = tipArea * 2.5;
    const annualRingBase = 0.0014 * clamp(dna.matureHeight / 20, 0.45, 1.25);

    for (let li = liveNodeLen - 1; li >= 0; li--) {
      const i = liveNodes[li];
      let area = heartArea[i];
      let liveKids = 0;
      for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
        if (alive[c] !== 1) continue;
        liveKids++;
        area += pipeArea[c] * (1 + segLen[c] * invInternodeDisused);
      }
      const age = year - birthYear[i];
      const ordI = order[i];
      if (ordI <= 2 && age >= 3) {
        const ringScale = ordI === 0 ? 1.0 : ordI === 1 ? 0.52 : 0.22;
        heartArea[i] += heartBase * ringScale;
      }
      if (liveKids === 0) {
        area += tipAreaBase;
      } else if (ordI >= 1 && age <= keepYears) {
        area += tipArea25;
      }
      const mechEth = this.mechEthylene[i];
      const thigmoBoost = 1 + 0.50 * dna.thigmoThickening * mechEth;
      pipeArea[i] = area;
      const localArea = area * thigmoBoost;
      const pipeR =
        liveKids === 0 && area === tipAreaBase
          ? tipLeafR
          : Math.exp(invP * Math.log(Math.max(tipArea, localArea)));
      const annualRing =
        ordI === 0 && age >= 2 && liveCount[i] > 2
          ? (annualRingBase * thigmoBoost) / (1 + 0.03 * age)
          : 0;
      const curR = radius[i];
      const rRing = curR + annualRing;
      let newR = pipeR > rRing ? pipeR : rRing;
      if (this.plannedScaffold) {
        const structuralRadius = this.plannedRadius![i];
        newR = structuralRadius > 0 ? Math.min(newR, 1.06 * structuralRadius) : Math.min(newR, 0.0020 * dna.matureHeight);
        radius[i] = Math.min(radius[i], newR);
      }
      if (newR > curR) radius[i] = newR;
      const par = parent[i];
      if (par >= 0 && newR > radius[par]) radius[par] = newR;
    }
    if (this.supportRadius) {
      growSupportRings(this, liveNodes, liveNodeLen, this.plannedRadius!, this.supportRadius, year, this.supportLoads);
    }
  }

  /**
   * Apply final radial growth to the first established junction on each primary
   * bough. The outer wood supports that load locally, in addition to the sapwood
   * sized by descendant demand. This runs after bud growth and self-pruning.
   */
  finishScaffoldWood(year: number): void {
    const { dna, alive, liveNodes, liveNodeLen, parent, firstChild, nextSibling, order, radius,
      birthYear, segLen, structuralReach } = this;
    const daughterRatio = dna.scaffoldDaughterRatio ?? 0;
    if (daughterRatio <= 0 || this.plannedScaffold) return;
    for (let n = 0; n < liveNodeLen; n++) structuralReach[liveNodes[n]] = 0;
    for (let n = liveNodeLen - 1; n >= 0; n--) {
      const i = liveNodes[n], p = parent[i];
      if (p >= 0) structuralReach[p] = Math.max(structuralReach[p], structuralReach[i] + segLen[i]);
    }
    const minReach = Math.max(0.35, 0.085 * dna.matureHeight);
    const minParentRadius = 0.004 * dna.matureHeight;
    for (let n = 0; n < liveNodeLen; n++) {
      const root = liveNodes[n], stem = parent[root];
      if (order[root] !== 1 || stem < 0 || order[stem] !== 0) continue;
      if (radius[root] < minParentRadius || structuralReach[root] < minReach) continue;
      for (let i = root; i >= 0;) {
        let major = -1, minor = -1;
        for (let c = firstChild[i]; c !== -1; c = nextSibling[c]) {
          if (alive[c] !== 1 || birthYear[c] > year - 2 || segLen[c] + structuralReach[c] < minReach) continue;
          if (major === -1 || radius[c] > radius[major]) {
            minor = major;
            major = c;
          } else if (minor === -1 || radius[c] > radius[minor]) {
            minor = c;
          }
        }
        if (minor >= 0 && radius[i] >= minParentRadius && radius[minor] >= 0.29 * radius[i]) {
          const target = daughterRatio * radius[major], current = radius[minor];
          if (target > current) {
            const ringArea = target * target - current * current;
            const taperLength = Math.max(0.18, 5 * target);
            let length = 0;
            for (let k = minor; k >= 0 && length < taperLength;) {
              radius[k] = Math.sqrt(radius[k] ** 2 + ringArea * (1 - smoothstep01(length / taperLength)));
              let next = -1, substantialChildren = 0;
              for (let c = firstChild[k]; c !== -1; c = nextSibling[c]) {
                if (alive[c] !== 1) continue;
                if (next < 0 || radius[c] > radius[next]) next = c;
                if (radius[c] >= 0.30 * radius[k]) substantialChildren++;
              }
              if (substantialChildren >= 2 || next < 0) break;
              length += segLen[next];
              k = next;
            }
          }
          break;
        }
        i = major;
      }
    }
  }

  /**
   * Settle mature, naturally grown boughs under the last season's load before
   * the final light bake. Planned arms already do this in supportArms().
   * Each primary and its daughters share one bending plane and distance
   * coordinate, so a fork never restarts the bend or detaches a side shoot.
   */
  settleBoughs(hasObstacles: boolean): void {
    const { dna, parent, order, radius, px, py, pz, segLen, alive, firstChild, nextSibling,
      structuralReach: distance, pruneStack: stack } = this;
    const response = clamp(dna.scaffoldLoadResponse ?? 0, 0, 1);
    if (response <= 0 || this.plannedScaffold) return;
    const h = dna.matureHeight;
    for (let n = 0; n < this.liveNodeLen; n++) {
      const root = this.liveNodes[n], stem = parent[root];
      if (stem < 0 || order[stem] !== 0 || order[root] !== 1 || !this.mass[root]) continue;
      const x = this.cmX[root] - px[stem], z = this.cmZ[root] - pz[stem];
      const lever = len2(x, z);
      const load = response * smoothstep01(lever / (0.22 * h)) * smoothstep01(radius[root] / (0.008 * h));
      if (load <= 0) continue;
      const rng = this.scratchRng.reseed(hashSeed(this.seed ^ root) ^ 0x42bdf259);
      const run = Math.min(rng.range(0.30, 0.41) * h, 1.65 * lever);
      // Keep obstacle-constrained centre lines fixed while adding radial wood.
      const flex = hasObstacles ? 0 : load * run;
      const turn = flex * dna.gnarl * rng.range(0.066, 0.104) * (rng.chance(0.5) ? 1 : -1);
      const sag = flex * (1 - dna.woodStiffness) * rng.range(0.055, 0.12);
      const lift = flex * dna.reactionWood * rng.range(0.08, 0.16);
      let size = 0;
      stack[size++] = root;
      distance[stem] = 0;
      while (size) {
        const i = stack[--size], p = parent[i];
        distance[i] = distance[p] + segLen[i];
        const t = distance[i] / run;
        if (t >= 1) continue;
        const envelope = Math.sin(Math.PI * t);
        // Reaction wood raises the inner bend while the outer run sags.
        const side = turn * Math.sin(2 * Math.PI * t) * envelope;
        px[i] -= side * z / lever;
        pz[i] += side * x / lever;
        const rise = lift * Math.sin(2 * Math.PI * t) * (1 - t);
        py[i] = Math.max(this.origin[1] + 0.02 + this.rise(px[i], pz[i]), py[i] + rise - sag * envelope);
        if (alive[i] === 1) {
          const gain = load * dna.thigmoThickening * 0.72 * (1 - smoothstep01(t));
          const cap = radius[p] * (i === root ? 0.85 : 1);
          radius[i] = Math.max(radius[i], Math.min(cap, radius[i] * (1 + gain)));
        }
        for (let c = firstChild[i]; c >= 0; c = nextSibling[c]) {
          if (alive[c]) stack[size++] = c;
        }
      }
    }
  }

  /**
   * Develop crooks at established junctions, including the continuing stem.
   * Use the strongest outgoing axis as the chord. A bend is transverse to it
   * and limited by both adjoining lengths. Compute all changes on the same
   * tree so a deflection cannot accumulate down a chain of short internodes.
   */
  developCrooks(hasObstacles: boolean): void {
    const { dna, parent, firstChild, nextSibling, radius, alive, order, px, py, pz,
      bendX, bendY, bendZ, liveNodes, liveNodeLen } = this;
    const strength = clamp(dna.woodCrook ?? 0, 0, 1) * dna.gnarl;
    if (strength <= 0 || hasObstacles || this.plannedScaffold) return;
    const rng = new Random(hashSeed(this.seed) ^ 0x3e785a91);
    const h = dna.matureHeight;
    for (let n = 0; n < liveNodeLen; n++) {
      const i = liveNodes[n], p = parent[i];
      bendX[i] = px[i];
      bendY[i] = py[i];
      bendZ[i] = pz[i];
      if (p < 0 || radius[i] < 0.0015 * h || py[i] - this.origin[1] <= this.singleStemClearY) continue;
      let next = -1;
      for (let c = firstChild[i]; c >= 0; c = nextSibling[c]) {
        if (alive[c] === 1 && (next < 0 || radius[c] > radius[next])) next = c;
      }
      if (next < 0) continue;
      const ax = px[i] - px[p], ay = py[i] - py[p], az = pz[i] - pz[p];
      const bx = px[next] - px[i], by = py[next] - py[i], bz = pz[next] - pz[i];
      const a = len3(ax, ay, az), b = len3(bx, by, bz);
      if (Math.min(a, b) < 1e-5) continue;
      const alignment = (ax * bx + ay * by + az * bz) / (a * b);
      const maturity = smoothstep01((radius[i] / h - 0.0015) / 0.0025);
      const amount = strength * maturity * smoothstep01((alignment - 0.26) / 0.62);
      const axis = norm(ax + bx, ay + by, az + bz);
      const v = this.elJitTmp;
      rng.onSphereInto(v);
      const normal = norm(axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]);
      const turn = amount * Math.min(a, b) * rng.range(0.21, 0.4);
      bendX[i] += turn * normal[0];
      bendZ[i] += turn * normal[2];
      if (order[i] > 0) bendY[i] = Math.max(this.origin[1] + 0.02 + this.rise(bendX[i], bendZ[i]), py[i] + turn * normal[1]);
    }
    for (let n = 0; n < liveNodeLen; n++) {
      const i = liveNodes[n], p = parent[i];
      px[i] = bendX[i];
      py[i] = bendY[i];
      pz[i] = bendZ[i];
      if (p >= 0) this.segLen[i] = len3(px[i] - px[p], py[i] - py[p], pz[i] - pz[p]);
    }
  }

  applyGravityBend(): void {
    const {
      dna,
      count,
      activeNodeLen,
      activeNodes,
      bendX,
      bendY,
      bendZ,
      px,
      py,
      pz,
      dx: dXArr,
      dy: dYArr,
      dz: dZArr,
      alive,
      parent,
      order,
      mass,
      prevMass,
      cmX,
      cmZ,
      radius,
      prevRadius,
      rank,
      sky,
      qx: qxArr,
      qy: qyArr,
      qz: qzArr,
      qw: qwArr,
    } = this;
    qxArr.fill(0, 0, count);
    qyArr.fill(0, 0, count);
    qzArr.fill(0, 0, count);
    qwArr.fill(1, 0, count);

    const od = dna.orderStiffnessDecay;
    const od1 = 1 - 0.14 * (1 - od);
    const od2 = od;
    const od3 = od * od;
    const od4 = od3 * od;
    const od5 = od4 * od;
    const gravCoeff = 0.048;
    const isExcurrentWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65;
    const nonWeepingBroad = dna.curtainLength < 0.8 && dna.sprayHang < 0.45 && !isExcurrentWhorled;
    const pastureFloorEnable = dna.curtainLength < 0.8 && dna.basalShootRate < 0.25 && dna.basitony < 0.45 && dna.matureHeight >= 10;
    const browseFloor = clamp(dna.matureHeight * 0.075, 1.15, 1.70);
    const origY = this.origin[1];

    for (let ai = 1; ai < activeNodeLen; ai++) {
      const i = activeNodes[ai];
      const p = parent[i];
      if (p < 0) continue;

      let qx = qxArr[p];
      let qy = qyArr[p];
      let qz = qzArr[p];
      let qw = qwArr[p];

      const sx = px[i] - px[p];
      const sy = py[i] - py[p];
      const sz = pz[i] - pz[p];
      const len = len3(sx, sy, sz);

      if (alive[i] === 1 && len > 1e-6) {
        const invL = 1 / len;
        const vx0 = sx * invL;
        const vy0 = sy * invL;
        const vz0 = sz * invL;
        let ex: number;
        let ey: number;
        let ez: number;
        if (qx === 0 && qy === 0 && qz === 0) {
          ex = vx0;
          ey = vy0;
          ez = vz0;
        } else {
          const rtx0 = 2 * (qy * vz0 - qz * vy0);
          const rty0 = 2 * (qz * vx0 - qx * vz0);
          const rtz0 = 2 * (qx * vy0 - qy * vx0);
          ex = vx0 + qw * rtx0 + (qy * rtz0 - qz * rty0);
          ey = vy0 + qw * rty0 + (qz * rtx0 - qx * rtz0);
          ez = vz0 + qw * rtz0 + (qx * rty0 - qy * rtx0);
        }
        const ord = order[i];
        const rCur = radius[i];
        const rPrev = prevRadius[i];
        const rRatio = clamp(rPrev / Math.max(1e-5, rCur), 0, 1);
        const rRatio2 = rRatio * rRatio;
        const coreLock = rRatio2 * rRatio2;
        const newRingShare = 1 - coreLock;

        const orderDecay = ord === 0 ? 1.0 : ord === 1 ? od1 : ord === 2 ? od2 : ord === 3 ? od3 : ord === 4 ? od4 : od5;
        const curtainPull = dna.curtainLength > 0.15 && ord >= dna.curtainOrder ? clamp(dna.curtainLength, 0, 1.8) : 0;
        const cantileverSine = clamp(Math.sqrt(Math.max(0, 1 - ey * ey)), 0.16, 1.0);
        const creep =
          ord === 0
            ? 0
            : (0.014 + 0.028 * (1 - orderDecay) + 0.016 * newRingShare + 0.022 * curtainPull) * cantileverSine;
        const dMass = Math.max(0, mass[i] - prevMass[i]) * cantileverSine + creep * mass[i];
        const lever = len2(cmX[i] - px[p], cmZ[i] - pz[p]);
        const rMm = rCur * 1000;
        const effStiff = dna.woodStiffness * orderDecay;
        const r75 = rMm * (ord === 1 ? 1 / 8.2 : 1 / 7.5);
        const r75sq = r75 * r75;
        const stiffness =
          Math.max(0.015, effStiff) * (ord === 1 ? r75sq * r75 * Math.sqrt(r75) + 0.25 : r75sq * r75sq + 0.25);

        const orderSagScale = ord === 0 ? 0.14 : 1.0 + 0.35 * (1 - orderDecay) + 0.28 * curtainPull;
        const maxSag = 0.20 + 0.14 * (1 - orderDecay) + 0.10 * Math.min(1, curtainPull);
        let sagAngle = clamp((gravCoeff * orderSagScale * dMass * Math.max(0.12 * cantileverSine, lever) * len) / stiffness, 0, maxSag);
        if (ord >= 1 && pastureFloorEnable) {
          const relY = py[p] - origY - this.rise(px[p], pz[p]);
          const floorDamp = smoothstep01((relY - browseFloor * 0.68) / (browseFloor * 0.62));
          const dipDamp = ey < -0.22 ? clamp(1 - (-0.22 - ey) / 0.35, 0.20, 1.0) : 1.0;
          sagAngle *= (0.12 + 0.88 * floorDamp) * dipDamp;
        }

        const rightScale = orderDecay;
        const r16 = rMm * 0.0625;
        const rightAngle =
          ord >= 1 || ey < 0.94
            ? (dna.reactionWood * rightScale * 0.046 * (1 - clamp(ey, -0.5, 1))) / (1 + r16 * r16 * r16)
            : 0;

        // Locked inner-ring creep bends basal boughs into horizontal arches while distal young tension wood cranks tips up into S-boughs
        let netDown: number;
        if (ord === 0 && ey < 0.94) {
          netDown = sagAngle - rightAngle;
        } else if (ord >= 1 && nonWeepingBroad) {
          const isDistalTip = ord <= 2 && rank[i] >= 3 && rMm < 22 && sky[i] > 0.26 && ey < 0.34;
          if (isDistalTip) {
            const r15 = rMm * (1 / 15);
            const autoDenom = 1 + r15 * r15 * Math.sqrt(r15);
            const autotropicRight =
              (dna.reactionWood *
                orderDecay *
                (0.058 + 0.045 * newRingShare) *
                clamp(0.36 - ey, 0, 0.85) *
                smoothstep01((rank[i] - 2.5) / 3.5)) /
              autoDenom;
            netDown = clamp(sagAngle - Math.max(Math.min(sagAngle * 0.58, rightAngle), autotropicRight), -0.065, maxSag);
          } else {
            const counterRight = ey < -0.10 && ord === 1 ? rightAngle * 0.45 : Math.min(sagAngle * 0.58, rightAngle);
            netDown = sagAngle - counterRight;
          }
        } else {
          const swoop = dna.boughSwoop ?? 0;
          if (swoop > 0 && ord >= 1 && dna.curtainLength < 0.8) {
            const isDistalTip = ord <= 2 && rank[i] >= 4 && rMm < 22 && sky[i] > 0.22 && ey < 0.28 && py[i] - origY < dna.matureHeight * 0.80;
            if (isDistalTip) {
              const autoUpturn = 0.055 * swoop * clamp(0.28 - ey, 0, 0.8);
              netDown = clamp(sagAngle - Math.max(rightAngle, autoUpturn), -0.052 * swoop, maxSag);
            } else {
              const proxRelief = ord === 1 ? clamp(0.94 - 0.42 * swoop, 0.48, 0.94) : 0.82;
              const counterRight = ey < -0.10 && ord === 1 ? rightAngle * 0.45 : Math.min(sagAngle * proxRelief, rightAngle);
              netDown = sagAngle - counterRight;
            }
          } else {
            const counterRight = ey < -0.10 && ord === 1 ? rightAngle * 0.45 : Math.min(sagAngle * (ord === 1 ? 0.94 : 0.82), rightAngle);
            netDown = sagAngle - counterRight;
          }
        }
        // Wood that has come to point down bends no further: its weight hangs along it. Without this a long side limb
        // of a broadleaf goes on turning a little every year, until it hangs to the ground.
        if (nonWeepingBroad && ord >= 1 && netDown > 0) netDown *= clamp(1 - (-0.15 - ey) / 0.40, 0, 1);
        if (this.plannedScaffold && this.plannedRadius![i] > 0) netDown *= 0.12;
        if (Math.abs(netDown) > 1e-5) {
          const ax = ez;
          const azv = -ex;
          const al = len2(ax, azv);
          if (al > 1e-5) {
            let ang = netDown;
            if (netDown > 0 && ey < -0.85) {
              const toLimit = Math.acos(clamp(-ey, -1, 1));
              if (toLimit < netDown) ang = toLimit;
            } else if (netDown < 0 && ey > 0.85) {
              const toLimit = Math.acos(clamp(ey, -1, 1));
              if (toLimit < -netDown) ang = -toLimit;
            }
            let sn: number;
            let bw: number;
            if (ang > -0.35 && ang < 0.35) {
              const h = ang * 0.5;
              const h2 = h * h;
              sn = (h * (1 - h2 * (1 / 6 - h2 * (1 / 120)))) / al;
              bw = 1 - h2 * (0.5 - h2 * (1 / 24));
            } else {
              sn = Math.sin(ang * 0.5) / al;
              bw = Math.cos(ang * 0.5);
            }
            const bx = ax * sn;
            const bz = azv * sn;
            const nqx = bw * qx + bx * qw - bz * qy;
            const nqy = bw * qy - bx * qz + bz * qx;
            const nqz = bw * qz + bx * qy + bz * qw;
            const nqw = bw * qw - bx * qx - bz * qz;
            qx = nqx;
            qy = nqy;
            qz = nqz;
            qw = nqw;
          }
        }
      }

      qxArr[i] = qx;
      qyArr[i] = qy;
      qzArr[i] = qz;
      qwArr[i] = qw;
      prevMass[i] = mass[i];
    }

    // Apply accumulated rotations acropetally from parent positions
    bendX[0] = px[0];
    bendY[0] = py[0];
    bendZ[0] = pz[0];
    const minGroundY = this.origin[1] + 0.02;

    for (let ai = 1; ai < activeNodeLen; ai++) {
      const i = activeNodes[ai];
      const p = parent[i];
      const qx = qxArr[i];
      const qy = qyArr[i];
      const qz = qzArr[i];
      const qw = qwArr[i];
      const sx = px[i] - px[p];
      const sy = py[i] - py[p];
      const sz = pz[i] - pz[p];
      if (qx === 0 && qy === 0 && qz === 0) {
        bendX[i] = bendX[p] + sx;
        bendZ[i] = bendZ[p] + sz;
        const by = bendY[p] + sy, ground = minGroundY + this.rise(bendX[i], bendZ[i]);
        bendY[i] = by > ground ? by : ground;
        continue;
      }
      const tx = 2 * (qy * sz - qz * sy);
      const ty = 2 * (qz * sx - qx * sz);
      const tz = 2 * (qx * sy - qy * sx);
      bendX[i] = bendX[p] + sx + qw * tx + (qy * tz - qz * ty);
      bendZ[i] = bendZ[p] + sz + qw * tz + (qx * ty - qy * tx);
      const by = bendY[p] + sy + qw * ty + (qz * tx - qx * tz), ground = minGroundY + this.rise(bendX[i], bendZ[i]);
      bendY[i] = by > ground ? by : ground;

      if (order[i] <= 2 || this.tBud[i] === 1 || this.firstBud[i] !== -1) {
        const ddx = dXArr[i];
        const ddy = dYArr[i];
        const ddz = dZArr[i];
        const dtx = 2 * (qy * ddz - qz * ddy);
        const dty = 2 * (qz * ddx - qx * ddz);
        const dtz = 2 * (qx * ddy - qy * ddx);
        const dxr = ddx + qw * dtx + (qy * dtz - qz * dty);
        const dyr = ddy + qw * dty + (qz * dtx - qx * dtz);
        const dzr = ddz + qw * dtz + (qx * dty - qy * dtx);
        const dl = len3(dxr, dyr, dzr) || 1;
        const invDl = 1 / dl;
        dXArr[i] = dxr * invDl;
        dYArr[i] = dyr * invDl;
        dZArr[i] = dzr * invDl;
      }
    }
    px.set(bendX.subarray(0, count));
    py.set(bendY.subarray(0, count));
    pz.set(bendZ.subarray(0, count));
  }
}

// ---------------------------------------------------------------------------
// Extraction, simplification, twig placement & GrownTree bridge

// Module-level reusable scratch buffers for `extractCambiumTree` (eliminates GC thrash across 46+ species)
let scratchCap = 0;
let wX = new Float32Array(0);
let wY = new Float32Array(0);
let wZ = new Float32Array(0);
let wR = new Float32Array(0);
let wP = new Int32Array(0);
let wO = new Uint8Array(0);
let wL = new Int32Array(0);
let wA = new Float32Array(0);
let wState = new Uint8Array(0);
let wKids = new Int32Array(0);
let wSky = new Float32Array(0);
let wEth = new Float32Array(0);
let wAz = new Float32Array(0);
let wYoung = new Uint8Array(0);
let wAge = new Uint16Array(0);
const T_HASH = 8192;
const tipBucket = new Int32Array(T_HASH);
const brachyBucket = new Int32Array(T_HASH);
const CELL_HASH = 16384;
const postBucket = new Int32Array(CELL_HASH);
let postNext = new Int32Array(0);
let postInited = new Uint8Array(0);
let tipNext = new Int32Array(0);
let brachyNext = new Int32Array(0);
let exKeptFlags = new Uint8Array(0);
let exLiveChildCount = new Int32Array(0);
let exActiveChildCount = new Int32Array(0);
let exOnlyChild = new Int32Array(0);
let exRemap = new Int32Array(0);
let exLimbReach = new Float32Array(0);
let exHasLat = new Uint8Array(0);
let exLobeId = new Int32Array(0);
let exSumX = new Float64Array(0);
let exSumY = new Float64Array(0);
let exSumZ = new Float64Array(0);
let exSumC = new Int32Array(0);
let exExtension = new Float64Array(0);
let exAddedTips = new Int32Array(0);
const exDir0: [number, number, number] = [0, 1, 0];
const exDir1: [number, number, number] = [0, 1, 0];
const exDir2: [number, number, number] = [0, 1, 0];

function ensureExtractScratch(cap: number): void {
  if (cap <= scratchCap) return;
  scratchCap = cap;
  wX = new Float32Array(cap);
  wY = new Float32Array(cap);
  wZ = new Float32Array(cap);
  wR = new Float32Array(cap);
  wP = new Int32Array(cap);
  wO = new Uint8Array(cap);
  wL = new Int32Array(cap);
  wA = new Float32Array(cap);
  wState = new Uint8Array(cap);
  wKids = new Int32Array(cap);
  wSky = new Float32Array(cap);
  wEth = new Float32Array(cap);
  wAz = new Float32Array(cap);
  wYoung = new Uint8Array(cap);
  wAge = new Uint16Array(cap);
  tipNext = new Int32Array(cap);
  brachyNext = new Int32Array(cap);
  postNext = new Int32Array(cap);
  postInited = new Uint8Array(cap);
  exKeptFlags = new Uint8Array(cap);
  exLiveChildCount = new Int32Array(cap);
  exActiveChildCount = new Int32Array(cap);
  exOnlyChild = new Int32Array(cap);
  exRemap = new Int32Array(cap);
  exLimbReach = new Float32Array(cap);
  exHasLat = new Uint8Array(cap);
  exLobeId = new Int32Array(cap);
  exSumX = new Float64Array(cap);
  exSumY = new Float64Array(cap);
  exSumZ = new Float64Array(cap);
  exSumC = new Int32Array(cap);
  exExtension = new Float64Array(cap);
  exAddedTips = new Int32Array(cap);
}

let rwCap = 0;
let rwSkIdx = new Int32Array(0);
let rwPrio = new Uint8Array(0);
let rwX = new Float32Array(0);
let rwY = new Float32Array(0);
let rwZ = new Float32Array(0);
let rwDx = new Float32Array(0);
let rwDy = new Float32Array(0);
let rwDz = new Float32Array(0);
let rwSky = new Float32Array(0);
let rwScale = new Float32Array(0);
let rwR = new Float32Array(0);
let rwVar = new Float32Array(0);

function ensureTwigScratch(need: number): void {
  if (need <= rwCap) return;
  const cap = Math.max(need, rwCap === 0 ? 8192 : rwCap * 2);
  const growF = (a: Float32Array) => {
    const n = new Float32Array(cap);
    if (rwCap > 0) n.set(a);
    return n;
  };
  const ni = new Int32Array(cap);
  if (rwCap > 0) ni.set(rwSkIdx);
  rwSkIdx = ni;
  const np = new Uint8Array(cap);
  if (rwCap > 0) np.set(rwPrio);
  rwPrio = np;
  rwX = growF(rwX);
  rwY = growF(rwY);
  rwZ = growF(rwZ);
  rwDx = growF(rwDx);
  rwDy = growF(rwDy);
  rwDz = growF(rwDz);
  rwSky = growF(rwSky);
  rwScale = growF(rwScale);
  rwR = growF(rwR);
  rwVar = growF(rwVar);
  rwCap = cap;
}

/** Release buds on the upper face of established limbs after they have settled
 * under load. Reserve the opening above each bud before growing the next one.
 * The existing horizontal continuation keeps its position and its diameter. */
function growDorsalBranches(
  arena: TreeArena, grid: SkyGrid, oldN: number, height: number, extent: number, limit: number,
  add: (p: number, x: number, y: number, z: number, radius: number, order: number, sky: number, az: number, young: number, taper: number) => number,
): void {
  const { dna, origin } = arena;
  const rng = new Random(hashSeed(arena.seed) ^ 0x163bd075);
  const candidates: { i: number; d: V3; run: number; score: number }[] = [];
  const wood: number[] = [];
  const reach = height * 0.105;
  const skyAt = (x: number, y: number, z: number) => grid.sampleSky(x + origin[0], y + origin[1], z + origin[2]);
  for (let i = 1; i < oldN; i++) {
    if (wState[i] === 1 && wR[i] > 0.001 * height) wood.push(i);
  }
  for (const i of wood) {
    const p = wP[i], r = len2(wX[i], wZ[i]);
    if (p < 0 || !wO[i] || wKids[i] !== 1 || wR[i] < 0.0026 * height ||
      wY[i] > 0.38 * height || r < 0.20 * height || r > 0.95 * extent) continue;
    const axis = norm(wX[i] - wX[p], wY[i] - wY[p], wZ[i] - wZ[p]);
    if (Math.abs(axis[1]) > 0.73) continue;
    // Probe diagonally up and to either side. Weight an open path as well
    // as the light at its end, so a bud under an existing leader loses.
    const az = Math.atan2(wZ[i], wX[i]);
    let best = 0;
    let heading: V3 | undefined;
    for (let k = 0; k < 5; k++) {
      const angle = az + (k - 2) * 0.8 + rng.range(-0.2, 0.2);
      const d = norm(Math.cos(angle), rng.range(0.9, 1.65), Math.sin(angle));
      if (axis[0] * d[0] + axis[1] * d[1] + axis[2] * d[2] > 0.89) continue;
      let score = 0;
      for (const distance of [reach, 2 * reach, 3 * reach]) {
        const x = wX[i] + distance * d[0], y = wY[i] + distance * d[1], z = wZ[i] + distance * d[2];
        let space = reach * reach;
        for (const j of wood) {
          const dx = wX[j] - x, dy = wY[j] - y, dz = wZ[j] - z;
          space = Math.min(space, dx * dx + dy * dy + dz * dz);
          if (space < 0.02 * reach * reach) break;
        }
        if (space < 0.02 * reach * reach || len2(x, z) > extent) { score = 0; break; }
        score += Math.sqrt(space) / reach + skyAt(x, y, z);
      }
      if (score > best) { best = score; heading = d; }
    }
    if (!heading) continue;
    const run = Math.min(0.61 * height, (rng.range(0.63, 0.76) * height - wY[i]) / heading[1]);
    candidates.push({ i, d: heading, run, score: best * clamp(wR[i] / (height * 0.006), 0.65, 1) * (0.75 + r / extent) });
  }

  // Grow connected, tapering runs. Fork planes turn with phyllotaxis,
  // and the larger daughter follows more of the incoming direction.
  const step = clamp(dna.internodeLen, height * 0.023, height * 0.05);
  const grow = (base: number, heading: V3, run: number, radius: number, depth: number, az: number): void => {
    let p = base, d = heading;
    const segment = depth === 0 ? run : run * (depth === 3 ? rng.range(0.19, 0.30) : rng.range(0.31, 0.48));
    const count = Math.max(2, Math.ceil(segment / step));
    const length = segment / count;
    for (let k = 0; k < count; k++) {
      const bend = dna.gnarl * rng.range(0.14, 0.46);
      d = coneDir(...d, bend, az + Math.floor(k / 2) * dna.divergenceDeg * DEG + rng.range(-0.45, 0.45));
      d = norm(d[0], Math.max(depth >= 2 ? 0.53 : -0.05, d[1] + dna.phototropism * 0.36), d[2]);
      // Turn back toward overhead light as the shoot reaches the crown edge.
      const radial = len2(wX[p], wZ[p]);
      const turn = smoothstep01((radial / extent - 0.69) / 0.30) * dna.phototropism;
      if (turn > 0) d = norm(d[0] - turn * wX[p] / radial, d[1], d[2] - turn * wZ[p] / radial);
      const x = wX[p] + d[0] * length, y = wY[p] + d[1] * length, z = wZ[p] + d[2] * length;
      if (y >= height || len2(x, z) > extent || (grid.hasObstacles &&
        grid.obstacleForce(x + origin[0], y + origin[1], z + origin[2]).blocked)) return;
      const taper = depth ? 0.07 : 0.94;
      const rad = radius * (1 - taper * (k + 1) / count);
      const child = add(p, x, y, z, rad, wO[base] + 1, skyAt(x, y, z), az, depth < 2 ? 1 : 0, 0.995);
      if (child < 0) return;
      p = child;
    }
    if (!depth) return;
    const remaining = run - segment;
    const plane = az + dna.divergenceDeg * DEG + rng.range(-0.6, 0.6);
    const spread = dna.branchAngleDeg * DEG * rng.range(0.72, 1.12);
    const ratio = rng.range(0.71, 0.96);
    const primary = wR[p] / (1 + ratio ** dna.pipeExponent) ** (1 / dna.pipeExponent);
    grow(p, coneDir(...d, spread * 0.35, plane), remaining, primary, depth - 1, plane);
    grow(p, coneDir(...d, spread * 0.7, plane + Math.PI), remaining * Math.sqrt(ratio), primary * ratio, depth - 1, plane + Math.PI);
  };

  const selected: { i: number; d: V3 }[] = [];
  for (const { i, d, run } of candidates.sort((a, b) => b.score - a.score)) {
    if (selected.length >= limit) break;
    if (selected.some(({ i: j, d: other }) => {
      const dx = wX[i] - wX[j], dy = wY[i] - wY[j], dz = wZ[i] - wZ[j];
      const t = 2 * reach;
      return len3(dx, dy, dz) < 0.72 * reach ||
        len3(dx + t * (d[0] - other[0]), dy + t * (d[1] - other[1]), dz + t * (d[2] - other[2])) < 0.86 * reach;
    })) continue;
    selected.push({ i, d });
    grow(i, d, run, Math.min(wR[i] * 0.86, 0.009 * height), 3, wAz[i]);
  }
}

function finishingSlots(dna: CambiumDna): number {
  if (dna.curtainOrder >= 3 && dna.curtainLength > 0.35) return 0;
  return Math.round(9000 * clamp(dna.fineBranching || 0, 0, 1));
}

/** The size of the sprays on the limbs of a tree whose habit goes with its age (`weepHeight`), by its height (m): the smaller the tree, the shorter its twigs. */
export const agedSpray = (height: number): number => 0.55 * mix(0.7, 1, clamp((height - 4) / 9, 0, 1));
/** The size of those on what hangs from them, how much more steeply than their wood those rise that do not nod, and how far each turns from that (as a share of its length): side by side they were the bristles of a brush. */
const PENDANT_SPRAY = 0.55, YOUNG_RISE = 0.4, SPRAY_STRAYS = 0.55, SPRAY_ROLLS = 1.1, YOUNG_NODS = -0.35;
/** How long the shoots are that hang from a tree's limbs, for each metre of its height (times the root of `weeps`: the first are few, and no stubs), over how much of its length one bends (m), the most it turns (radians) and is long (m) in one piece, the most nodes they have, and the most metres over the square of its height. */
const PENDANT_NODES = 9000, PENDANT_METRES = 3.75, PENDANT = 0.17, PENDANT_BEND = 0.65, PENDANT_TURN = 0.3, PENDANT_PIECE = 0.5;
/** The share of an old weeping tree's shoots that end at the crown's foot, and how far over it that reaches, of its height. */
const FOOT_SHARE = 0.06, FOOT_WITHIN = 0.05;
/** As near the ground as an old weeping tree's lowest shoots come, of its height. */
const LOW_END = 0.075;

/** A spray stands alone that has, so far round it (of the tree's height), under this share of the company the middle one has, or fewer than so many with it. */
const LONE_WITHIN = 0.08, LONE = 0.13, LONE_LEAST = 6;

/**
 * Those of `sel` that do not stand alone, clear of the crown: one shoot out there, or a few, is a wire or a hoop against the
 * sky, and a tree does without it.
 */
function inCompany(at: { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number> }, sel: Int32Array, within: number): Int32Array {
  // (Laid out cell by cell, and each pair looked at once: this is done for every plan that is tried.)
  const n = sel.length, cell = (v: number): number => Math.floor(v / within) + 512, cells = new Map<number, number>(), of = new Int32Array(n), next: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = (cell(at.x[sel[i]]) * 1024 + cell(at.y[sel[i]])) * 1024 + cell(at.z[sel[i]]);
    let id = cells.get(c);
    if (id === undefined) { cells.set(c, (id = next.length)); next.push(0); }
    of[i] = id;
    next[id]++;
  }
  const from = new Int32Array(next.length + 1), put = new Int32Array(n), x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n), near = new Int32Array(n);
  for (let c = 0; c < next.length; c++) from[c + 1] = from[c] + next[c];
  const fill = from.slice();
  for (let i = 0; i < n; i++) {
    const q = (put[i] = fill[of[i]]++), k = sel[i];
    x[q] = at.x[k];
    y[q] = at.y[k];
    z[q] = at.z[k];
  }
  const most = within * within;
  for (const [c, a] of cells) for (let step = 0; step <= 13; step++) {
    // (Itself, and the thirteen of those round it that come after it.)
    const b = step ? cells.get(c + (Math.floor((step + 13) / 9) - 1) * 1048576 + (Math.floor((step + 13) / 3) % 3 - 1) * 1024 + (step + 13) % 3 - 1) : a;
    if (b === undefined) continue;
    for (let i = from[a]; i < from[a + 1]; i++) for (let j = a === b ? i + 1 : from[b]; j < from[b + 1]; j++) {
      const dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
      if (dx * dx + dy * dy + dz * dz < most) { near[i]++; near[j]++; }
    }
  }
  // (Each is in its own company.)
  const least = Math.max(LONE_LEAST, LONE * (near.slice().sort()[n >> 1] + 1));
  return sel.filter((_, i) => near[put[i]] + 1 >= least);
}

/**
 * The long thin shoots that hang from the ends of the limbs of a tree that weeps with age (`weepHeight`): more of them,
 * and longer, the further it has come to that (`weeps`). Each goes on from a twig the way that grows, bends over and
 * falls. They hang limb by limb, thick under one and thin under the next, so that each limb has a curtain of its own and
 * the sky is seen between two. They end by `hem`, those of each limb at a height of their own: cut off at one level they
 * made a skirt. On a hill (`rise`) they end over it as well. Gives a flag for each node on one.
 */
function hangShoots(dna: CambiumDna, seed: number, hem: number, count: number, top: number, limbReach: ArrayLike<number>,
  append: (p: number, x: number, y: number, z: number, r: number, order: number, sky: number, az: number, young: number) => number,
  room: () => boolean, rise: (x: number, z: number) => number): Uint8Array {
  // (Those of an old tree are the longest, spring closer together, and end at the most heights.)
  const weeps = Math.min(1, dna.weeps!), hair = fullyWeeps(dna), rng = new Random(hashSeed(seed) ^ 0x4e1d7a93), flag = new Uint8Array(wX.length);
  const long = PENDANT * (1 + 0.35 * hair) * Math.sqrt(dna.weeps!) * top, share = new Map<number, number>(), ends = new Map<number, number>(), taken = new Set<number>();
  const apart = 0.6 - 0.12 * hair, key = (x: number, y: number, z: number): number => (Math.floor(x / apart) + 512) * 1048576 + (Math.floor(y / apart) + 512) * 1024 + Math.floor(z / apart) + 512;
  const hung: { j: number; length: number; bend: number }[] = [];
  let metres = 0;
  for (let j = 1; j < count; j++) {
    if (wState[j] !== 1 || wO[j] < 1 || wR[j] > 0.02 || wP[j] < 0) continue;
    const limb = wL[j], out = len3(wX[j] - wX[limb], wY[j] - wY[limb], wZ[j] - wZ[limb]) / Math.max(0.3, limbReach[limb]);
    if (!share.has(limb)) {
      const bears = mix(0.12, 1, rng.next() ** 1.2), low = wY[limb] < hem + 0.09 * top ? hair : 0, end = hem + 0.35 * (1 - hair) + mix(top, Math.min(top, 1.18 * (top - hem)), hair) * rng.range(0.07 * hair, 0.1 + 0.16 * hair);
      // (What hangs from the lowest limbs comes down past where they leave the stem: kept above it, they were bare sticks under a weeping crown. Those of a long one, which rises farther, less.)
      share.set(limb, mix(bears, 0.3, low));
      ends.set(limb, low ? Math.min(end, mix(end, Math.max(LOW_END * top, hem - 0.05 * top, wY[limb] + (0.09 * clamp(limbReach[limb] / top / 0.15 - 1, 0, 1) - rng.range(-0.05, 0.06)) * top), low)) : end);
    }
    if (out < 0.5 || !rng.chance(0.85 * weeps * share.get(limb)! * (wKids[j] ? 0.5 : 1))) continue;
    const at = key(wX[j], wY[j], wZ[j]);
    if (taken.has(at)) continue;
    taken.add(at);
    const high = (wY[j] - ends.get(limb)!) * rng.range(0.45, 1);
    const length = Math.min(high + PENDANT_BEND, long * rng.range(0.4, 1.25) * mix(0.7, 1.1, share.get(limb)!)), bend = PENDANT_BEND * rng.range(0.7, 1.5);
    if (high < 0.3) continue;
    hung.push({ j, length, bend });
    metres += length;
  }
  if (hair) {
    // (Only some of them come down as far as the crown's foot: the others end higher up, or they would be the hem of a skirt.)
    const foot = hem + FOOT_WITHIN * top, low = hung.filter((h) => wY[h.j] - h.length + 0.4 * h.bend < foot), most = (FOOT_SHARE * hung.length) / Math.max(1, low.length);
    for (const h of low) if (!rng.chance(most)) h.length = Math.max(0.5, wY[h.j] + 0.4 * h.bend - foot - rng.range(0, 0.1) * top);
  }
  // (More than a tree has leaves for are fewer all over it: the last were left out, and with them one side of its crown. A smaller one has fewer: with as many metres as one of 20 m, one of 16 m was a haystack.)
  const some = Math.min(1, (PENDANT_METRES * Math.max(mix(20, 13, hair), top) ** 2) / Math.max(1, metres));
  for (const { j, length, bend } of hung) {
    if (!rng.chance(some)) continue;
    const p = wP[j], l = len3(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p]) || 1;
    // (It leaves its twig as that goes, but not down, and turns down in one arc, the faster the nearer. At the very top of an old tree it goes over at once: it stood out of the crown as a hook.)
    let az = Math.atan2(wZ[j] - wZ[p], wX[j] - wX[p]) + rng.range(-0.4, 0.4), at0 = j;
    const from = Math.asin(clamp((wY[j] - wY[p]) / l, 0, 0.9)) * (1 - 0.75 * hair * clamp((wY[j] / top - 0.86) / 0.08, 0, 1)), to = -rng.range(1.38, 1.54), order = Math.min(6, wO[j] + 1), kept = wAz[j], sway = rng.range(-0.25, 0.25);
    const pitch = (s: number): number => to + (from - to) * Math.exp(-((s / bend) ** 1.4));
    for (let s = 0; s < length - 0.05 && room(); ) {
      let step = Math.min(s < bend ? PENDANT_PIECE / 3 : PENDANT_PIECE, length - s);
      while (step > 0.08 && pitch(s) - pitch(s + step) > PENDANT_TURN) step *= 0.8;
      const down = pitch(s + 0.5 * step), flat = step * Math.cos(down), y = wY[at0] + step * Math.sin(down);
      const x = wX[at0] + flat * Math.cos(az), z = wZ[at0] + flat * Math.sin(az), hill = rise(x, z);
      if (y < ends.get(wL[j])! || (hill && y < hill + LOW_END * top)) break;
      at0 = append(at0, x, y, z, wR[at0] * Math.pow(0.8, step / 0.32), order, Math.max(0.4, wSky[j]), kept, 1);
      if (at0 < 0) break;
      flag[at0] = 1;
      s += step;
      az += sway * step;
    }
  }
  return flag;
}

function lateralSupport(dna: CambiumDna, strength: number): number {
  return strength * (dna.terminalFan ?? 0) * (dna.supportTaper ?? 0) * (dna.scaffoldSideBranching ?? 0);
}

function measureCrossLimbProxAt(
  x: number,
  y: number,
  z: number,
  myLimb: number,
  skX: Float32Array,
  skY: Float32Array,
  skZ: Float32Array,
  skL: Int32Array,
  dna: CambiumDna,
  useTipHash: boolean,
): number {
  if (!useTipHash || dna.subCrownClumping <= 0.28 || dna.curtainLength >= 0.8) return 0;
  const invTerrCell = 1 / 0.85;
  const cx = Math.floor(x * invTerrCell);
  const cy = Math.floor(y * invTerrCell);
  const cz = Math.floor(z * invTerrCell);
  let minD2 = 0.7225;
  for (let dy = -1; dy <= 1; dy++) {
    const ky = (cy + dy) * 19349663;
    for (let dz = -1; dz <= 1; dz++) {
      const kyz = ky ^ ((cz + dz) * 83492791);
      for (let dx = -1; dx <= 1; dx++) {
        const h = ((((cx + dx) * 73856093) ^ kyz) >>> 0) & (T_HASH - 1);
        let cur = tipBucket[h];
        while (cur !== -1) {
          if (skL[cur] !== myLimb) {
            const vx = skX[cur] - x;
            const vy = skY[cur] - y;
            const vz = skZ[cur] - z;
            const d2 = vx * vx + vy * vy + vz * vz;
            if (d2 < minD2) minD2 = d2;
          }
          cur = tipNext[cur];
        }
      }
    }
  }
  if (minD2 >= 0.7225) return 0;
  return clamp(1 - Math.sqrt(minD2) / 0.85, 0, 1);
}

/** Phase 1 of `extractCambiumTree`: compact live/stub nodes & simplify near-collinear interior nodes into `w*` scratch buffers. */
function compactArenaToWork(arena: TreeArena, years: number) {
  const { count, dna } = arena;
  const origin = arena.origin;

  // 1. Compact live/stub nodes & simplify near-collinear interior nodes (< 4.8 deg bend)
  const curtain = dna.curtainOrder >= 3 && dna.curtainLength > 0.35;
  const branching = curtain ? 0 : clamp(dna.fineBranching || 0, 0, 1);
  const extraBudget = finishingSlots(dna);
  const scaffold = arena.scaffoldStats();
  const dorsal = curtain || scaffold ? 0 : Math.round(26 * clamp(dna.dorsalBranching || 0, 0, 1));
  const filigree = clamp(dna.twigFiligree ?? 0, 0, 1);
  const air = clamp(dna.curtainAiriness ?? 0, 0, 1);
  const filigreeBudget = filigree > 0 ? Math.round(5200 * filigree) : 0;
  // The longest path spans at most 27 steps plus rounding at each of four runs.
  // Reserve room for all eight terminal paths, even before shared runs are counted.
  const recruit = !curtain && (dna.crownRecruitment ?? 0) > 0;
  const reserve = extraBudget + dorsal * 8 * 32 + (recruit ? MAX_RECRUITS : 0) + filigreeBudget + (dna.weeps ? PENDANT_NODES : 0);
  ensureExtractScratch(Math.max(count + 4000, 9200) + reserve);
  const keptFlags = exKeptFlags;
  const liveChildCount = exLiveChildCount;
  keptFlags.fill(0, 0, count);
  liveChildCount.fill(0, 0, count);
  const wTierEx = dna.whorlTiering ?? 0;
  let lowestLiveWhorlY = Infinity;
  if (wTierEx > 0) {
    for (let i = 1; i < count; i++) {
      if (arena.alive[i] === 1 && arena.order[i] === 1) {
        lowestLiveWhorlY = Math.min(lowestLiveWhorlY, arena.py[i] - origin[1]);
      }
    }
  }
  const minStubExY = 0.06 * dna.matureHeight;
  for (let i = 1; i < count; i++) {
    if (arena.alive[i] === 0) continue;
    if (wTierEx > 0 && arena.alive[i] === 2) {
      const hy = arena.py[i] - origin[1];
      if (hy >= lowestLiveWhorlY - 0.35 || hy < minStubExY) continue;
    }
    keptFlags[i] = 1;
    const p = arena.parent[i];
    if (p >= 0) liveChildCount[p]++;
  }
  keptFlags[0] = 1;

  // Iterative simplification preserving all forks, tips, and root flare zone
  const flareCutY = origin[1] + 1.8;
  const minCos = Math.cos(4.8 * DEG);
  const targetLimit = 3600;
  let angleCos = minCos;
  const activeChildCount = exActiveChildCount;
  const onlyChild = exOnlyChild;
  for (let pass = 0; pass < 2; pass++) {
    let curLive = 0;
    for (let i = 0; i < count; i++) if (keptFlags[i]) curLive++;
    if (curLive <= targetLimit && pass > 0) break;

    activeChildCount.fill(0, 0, count);
    onlyChild.fill(-1, 0, count);
    for (let i = 1; i < count; i++) {
      if (!keptFlags[i]) continue;
      let p = arena.parent[i];
      while (p >= 0 && !keptFlags[p]) p = arena.parent[p];
      if (p >= 0) {
        activeChildCount[p]++;
        onlyChild[p] = i;
      }
    }

    let dropped = 0;
    for (let i = 1; i < count; i++) {
      if (!keptFlags[i] || arena.alive[i] !== 1) continue;
      if (arena.py[i] < flareCutY && arena.order[i] === 0) continue;
      if (activeChildCount[i] !== 1) continue;
      // Collapsing the first internode can connect a thick fork directly
      // to its tapered tip, losing the daughter's supporting wood.
      if (liveChildCount[arena.parent[i]] > 1 && arena.isPlannedCollar(i)) continue;
      const c = onlyChild[i];
      if (c < 0 || !arena.isCont[c]) continue;
      let p = arena.parent[i];
      while (p >= 0 && !keptFlags[p]) p = arena.parent[p];
      if (p < 0) continue;

      const ax = arena.px[i] - arena.px[p];
      const ay = arena.py[i] - arena.py[p];
      const az = arena.pz[i] - arena.pz[p];
      const bx = arena.px[c] - arena.px[i];
      const by = arena.py[c] - arena.py[i];
      const bz = arena.pz[c] - arena.pz[i];
      const la = len3(ax, ay, az);
      const lb = len3(bx, by, bz);
      if (la < 1e-6 || lb < 1e-6) continue;
      const cosA = (ax * bx + ay * by + az * bz) / (la * lb);
      if (cosA >= angleCos && la + lb < 2.2) {
        keptFlags[i] = 0;
        dropped++;
      }
    }
    if (dropped === 0) break;
    angleCos = Math.cos((4.8 + (pass + 1) * 3.5) * DEG);
  }

  // Remap kept nodes into preallocated buffers allowing post-sim filigree/curtains
  const remap = exRemap;
  remap.fill(-1, 0, count);
  let oldN = 0;
  for (let i = 0; i < count; i++) if (keptFlags[i]) remap[i] = oldN++;

  const maxCap = Math.max(oldN + 4000, 9200);
  const capacity = maxCap + reserve;
  wKids.fill(0, 0, capacity);
  wYoung.fill(0, 0, capacity);

  const keepYears = dna.foliageRetentionYears;
  for (let i = 0; i < count; i++) {
    const j = remap[i];
    if (j < 0) continue;
    let p = arena.parent[i];
    while (p >= 0 && remap[p] < 0) p = arena.parent[p];
    const pj = p < 0 ? -1 : remap[p];

    wX[j] = arena.px[i] - origin[0];
    wY[j] = arena.py[i] - origin[1];
    wZ[j] = arena.pz[i] - origin[2];
    wR[j] = arena.radius[i];
    wP[j] = pj;
    wO[j] = arena.order[i];
    wState[j] = arena.alive[i];
    if (wState[j] === 2 && pj >= 0) {
      const sdx = wX[j] - wX[pj];
      const sdy = wY[j] - wY[pj];
      const sdz = wZ[j] - wZ[pj];
      const sl = len3(sdx, sdy, sdz);
      const stubCap = 0.16 + 0.18 * ((hashSeed(i * 73 + arena.seed) & 0xffff) / 65536);
      if (sl > stubCap) {
        const s = stubCap / sl;
        wX[j] = wX[pj] + sdx * s;
        wY[j] = wY[pj] + sdy * s;
        wZ[j] = wZ[pj] + sdz * s;
      }
    }
    wSky[j] = clamp(arena.sky[i], SKY_READING_FLOOR, 1);
    wEth[j] = clamp(arena.ethylene[i], 0, 1);
    wAz[j] = arena.az[i];
    const age = years - arena.birthYear[i];
    wAge[j] = age < 0 ? 0 : age;
    wYoung[j] =
      arena.alive[i] === 1 &&
      (age <= Math.max(1, keepYears - 1) || (wO[j] >= 2 && age <= keepYears && wSky[j] >= 0.28))
        ? 1
        : 0;

    if (pj < 0) {
      wL[j] = j;
      wA[j] = 0;
    } else {
      wKids[pj]++;
      wL[j] = wO[j] === 0 ? j : wO[pj] === 0 ? j : wL[pj];
      wA[j] = wA[pj] + len3(wX[j] - wX[pj], wY[j] - wY[pj], wZ[j] - wZ[pj]);
    }
  }

  return { oldN, maxCap, capacity, extraBudget, curtain, branching, scaffold, dorsal, filigree, air, filigreeBudget, recruit };
}

/** Phase 2 of `extractCambiumTree`: post-sim curtains, fine branching, extra flushes, crown recruitment, and twig filigree. */
function extractPostWood(
  arena: TreeArena,
  grid: SkyGrid,
  years: number,
  oldN: number,
  maxCap: number,
  capacity: number,
  extraBudget: number,
  curtain: boolean,
  branching: number,
  scaffold: CambiumScaffoldStats | undefined,
  dorsal: number,
  filigree: number,
  air: number,
  filigreeBudget: number,
  recruit: boolean,
  hem: number | undefined,
) {
  const { count, dna, origin } = arena;
  const keepYears = dna.foliageRetentionYears;
  const remap = exRemap;
  let n = oldN;
  const rng = new Random(hashSeed(arena.seed) ^ 0x91e52a17);
  const fineRadiusLimit = scaffold ? 0.00175 * dna.matureHeight : Infinity;
  const fineReserveRef = Number.isFinite(fineRadiusLimit) ? fineRadiusLimit : 0.00175 * dna.matureHeight;
  const minTipR = Math.max(0.0018, (dna.tipRadiusMm / 1000) * 0.42);
  const appendChild = (
    p: number,
    nx: number,
    ny: number,
    nz: number,
    rad: number,
    order: number,
    sky: number,
    az: number,
    young: number,
    radiusRatio = 0.78,
  ): number => {
    if (n >= capacity) return -1;
    const idx = n++;
    wX[idx] = nx;
    wY[idx] = ny;
    wZ[idx] = nz;
    wR[idx] = Math.min(fineRadiusLimit, wR[p] * radiusRatio, Math.max(minTipR, rad));
    wP[idx] = p;
    wO[idx] = Math.min(6, order);
    wL[idx] = wL[p];
    wA[idx] = wA[p] + len3(nx - wX[p], ny - wY[p], nz - wZ[p]);
    wState[idx] = 1;
    wKids[idx] = 0;
    wKids[p]++;
    wSky[idx] = sky;
    wEth[idx] = wEth[p];
    wAz[idx] = az;
    wYoung[idx] = young;
    wAge[idx] = 0;
    return idx;
  };

  // Procedural botanical micro-ramification & hanging curtains (`Orders 3-5`) preserving parent < child
  // The same shoot has less room on a young axis. Bound its reach
  // smoothly relative to stature, retaining the original scale at zero.
  const compact = dna.sprayCompactness ?? 0;
  const shootScale = 1 - compact * (1 - dna.matureHeight / (dna.matureHeight + 9));
  const lenScale = clamp(dna.internodeLen / 0.34, 0.55, 1.4);
  const limbMaxReach = exLimbReach;
  limbMaxReach.fill(0, 0, oldN);
  for (let j = 1; j < oldN; j++) {
    if (wState[j] !== 1 || wO[j] === 0) continue;
    const ln = wL[j];
    const d = len3(wX[j] - wX[ln], wY[j] - wY[ln], wZ[j] - wZ[ln]);
    if (d > limbMaxReach[ln]) limbMaxReach[ln] = d;
  }

  let maxOldY = 1.0;
  let maxOldR = 0.5;
  for (let j = 1; j < oldN; j++) {
    if (wState[j] === 1) {
      if (wY[j] > maxOldY) maxOldY = wY[j];
      const rj = len2(wX[j], wZ[j]);
      if (rj > maxOldR) maxOldR = rj;
    }
  }

  const isDecurrentFiligree = !(dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65);
  const review = dna.pathReview ?? 0;
  const shy = dna.boughShyness ?? 0;
  const swoopEx = dna.boughSwoop ?? 0;
  const activePostFilter = isDecurrentFiligree || shy > 0 || swoopEx > 0;
  const minFloor = dna.basitony >= 0.45 ? 0.04 : 0.25;
  /** The ground at a place in the tree's own frame, over the ground at its foot. */
  const rise = (x: number, z: number) => arena.rise(x + origin[0], z + origin[2]);
  const effLenScale = Math.max(0.76, lenScale) * shootScale;
  const postMinDist = 0.31 * shootScale * clamp(dna.matureHeight / 7.5, 0.45, 1.0);
  const crossPostMult = shy > 0
    ? Math.max(1 + 0.95 * shy, isDecurrentFiligree && dna.subCrownClumping > 0.28 ? 1 + 0.50 * dna.subCrownClumping : 1.0)
    : (isDecurrentFiligree && dna.subCrownClumping > 0.28 ? 1 + 0.50 * dna.subCrownClumping : 1.0);
  const invPostCell = 1 / Math.max(0.34, 0.34 * crossPostMult);
  const hashCell = (ix: number, iy: number, iz: number): number =>
    (((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) >>> 0) & (CELL_HASH - 1);
  const registerPostNode = (idx: number) => {
    if (postInited[idx]) return;
    postInited[idx] = 1;
    const ix = Math.floor(wX[idx] * invPostCell);
    const iy = Math.floor(wY[idx] * invPostCell);
    const iz = Math.floor(wZ[idx] * invPostCell);
    const h = hashCell(ix, iy, iz);
    postNext[idx] = postBucket[h];
    postBucket[h] = idx;
  };
  const hasNearbyTip = (nx: number, ny: number, nz: number, minDist: number, ignoreIdx = -1, myLimb = -1): boolean => {
    const intraR2 = minDist * minDist;
    const interD = minDist * crossPostMult;
    const interR2 = interD * interD;
    const cx = Math.floor(nx * invPostCell);
    const cy = Math.floor(ny * invPostCell);
    const cz = Math.floor(nz * invPostCell);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          let cur = postBucket[hashCell(cx + dx, cy + dy, cz + dz)];
          while (cur !== -1) {
            if (cur !== ignoreIdx) {
              const vx = wX[cur] - nx;
              const vy = wY[cur] - ny;
              const vz = wZ[cur] - nz;
              const r2 = myLimb >= 0 && wL[cur] !== myLimb ? interR2 : intraR2;
              if (vx * vx + vy * vy + vz * vz < r2) return true;
            }
            cur = postNext[cur];
          }
        }
      }
    }
    return false;
  };
  const collar5 = (aNode: number, bNode: number) => {
    for (let u = aNode, i = 0; u >= 0 && i <= 5; u = wP[u], i++) {
      for (let v = bNode, l = 0; v >= 0 && l <= 5; v = wP[v], l++) if (u === v) return true;
    }
    return false;
  };
  const buildWoodIndex = (upto: number, floorRadius = 0, swellBase = 0, reuse?: WoodIndex) => {
    const idx = reuse ?? new WoodIndex(grid.cell);
    if (reuse) idx.clear(grid.cell);
    const radii = wR.slice(0, upto);
    if (arena.supportRadius) {
      for (let i = 0; i < count; i++) {
        const j = remap[i];
        if (j >= 0 && j < upto) radii[j] = Math.max(radii[j], arena.supportRadius[i]);
      }
    }
    for (let i = 1; i < upto; i++) {
      const p = wP[i];
      if (p < 0) continue;
      const swell = swellBase && wO[i] <= 1 ? 1 + 0.5 * swellBase : 1;
      const r = Math.max(floorRadius, radii[i] * swell);
      const r0 = Math.min(Math.max(floorRadius, radii[p] * swell), 1.25 * r);
      idx.addRaw(wX[p], wY[p], wZ[p], wX[i], wY[i], wZ[i], r0, r, p, i, arena);
    }
    return idx;
  };

  if (curtain) {
    // Pendulous curtain shootlets driven continuously by `curtainLength`, `curtainOrder`, and `curtainAiriness`
    const archChance = clamp(0.42 + 0.32 * dna.curtainLength, 0.42, 0.90);
    const airRng = air > 0 ? new Random(hashSeed(arena.seed) ^ 0x5c3e18a9) : undefined;
    const subDiv = dna.limbSubdivision ?? 0;
    // (The crown base that is asked for is a share of the height: the tree is brought to its asked height only after
    // this, so the hem is taken from the height the wood has now.)
    const hemY = hem !== undefined ? hem * maxOldY : undefined;
    // (A closed curtain keeps its proportions on a tree taller or smaller than the one it was shaped on, about 11 m.
    // On a taller one the joints of its whips lengthen with the tree, so that the pieces a tree has still reach the
    // hem; on a smaller one the heights that are fixed in metres shrink with it. An airy veil's twigs, a birch's,
    // are as long on a tall tree as on a short one.)
    const closedCurtain = hemY !== undefined && dna.curtainLength > 1.2 && air < 0.6;
    const tall = closedCurtain ? clamp(maxOldY / 12, 1, 2.5) : 1;
    const small = closedCurtain ? clamp(maxOldY / 10, 0.3, 1) : 1;
    // (The wood is served in the order of its light: a tree has only so many pieces, and where they run out it is
    // the shoots in the deepest shade, behind the curtain, that go without, not whichever limbs come last.)
    const served: number[] = [];
    for (let j = 1; j < oldN; j++) if (wState[j] === 1) served.push(j);
    served.sort((a, b) => wSky[b] - wSky[a] || a - b);
    for (let q = 0; q < served.length && n < maxCap - 24; q++) {
      const j = served[q];
      const longCurtain = dna.curtainLength > 1.2;
      const minOrder = subDiv > 0.30
        ? Math.max(2, dna.curtainOrder - 1)
        : longCurtain ? Math.max(air > 0.25 ? 2 : 1, dna.curtainOrder - 2) : Math.max(2, dna.curtainOrder - 1);
      const minYStart = air > 0 ? mix(longCurtain ? 2.2 * small : 1.35, maxOldY * 0.34, air) : longCurtain ? 2.2 * small : 1.35;
      const isOuterDistal = subDiv > 0.30 && wO[j] >= 2 && (wKids[j] === 0 || wR[j] <= 0.018) && len2(wX[j], wZ[j]) >= maxOldR * 0.20;
      if ((wO[j] < minOrder && !isOuterDistal) || wSky[j] < 0.14 || wY[j] < minYStart) continue;
      // (Thick wood carries no whips of its own, but for a long-curtained tree's limb in the light, up to a
      // fist thick: left bare where it has no side branch, it runs out of the curtain as a rod.)
      const litLimb = longCurtain && wR[j] <= 0.07 && wSky[j] > 0.5;
      if (subDiv > 0.30 && wO[j] <= 2 && wR[j] > 0.022 && wKids[j] > 0 && !litLimb) continue;
      if (!longCurtain && (len2(wX[j], wZ[j]) < 0.45 || wY[j] > maxOldY * 0.82)) continue;
      if (wKids[j] !== 0 && !(wO[j] >= (longCurtain ? (air > 0.25 ? 2 : 1) : 2) && wSky[j] > (longCurtain ? 0.15 : 0.24) && rng.chance(archChance))) continue;
      const p = wP[j];
      const baseDir: V3 = p >= 0 ? norm(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p]) : [0, -0.4, 0];
      const isOuterRim = len2(wX[j], wZ[j]) >= maxOldR * 0.42;
      const rawWhipCount = longCurtain ? (wSky[j] > 0.30 ? 3 + rng.int(2) : 2) : wSky[j] > 0.48 ? 2 : 1;
      const whipCount = air > 0.35 ? (isOuterRim && wSky[j] > 0.34 && rawWhipCount >= 2 ? 2 : 1) : rawWhipCount;
      for (let wc = 0; wc < whipCount && n < maxCap - 12; wc++) {
        let cur = j;
        const spreadA = wAz[j] + wc * 1.65 + (j & 3) * 0.45;
        const latSpread = air > 0 ? mix(longCurtain ? 0.28 : 0.14, 0.36, air) : longCurtain ? 0.28 : 0.14;
        let wx = baseDir[0] * (air > 0 ? mix(0.44, 0.72, air) : 0.44) + latSpread * Math.cos(spreadA);
        let wy = air > 0
          ? mix(Math.min(-0.46, baseDir[1] - 0.56), clamp(baseDir[1] * 0.65 + 0.18, -0.10, 0.46), air)
          : Math.min(-0.46, baseDir[1] - 0.56);
        let wz = baseDir[2] * (air > 0 ? mix(0.44, 0.72, air) : 0.44) + latSpread * Math.sin(spreadA);
        const baseSegs = longCurtain
          ? isOuterRim
            ? Math.round(clamp(5.0 + dna.curtainLength * 3.2 + Math.max(0, maxOldY - 9.5) * 0.85, 9, 16))
            : Math.round(clamp(2.5 + dna.curtainLength * 1.6, 5, 7))
          : Math.round(clamp(1 + dna.curtainLength * 0.6, 1, 2));
        const segs = air > 0
          ? Math.round(clamp(mix(baseSegs, 4 + 4.5 * clamp(wY[j] / maxOldY, 0.25, 1), air), 3, 11))
          : baseSegs;
        const baseStep = longCurtain
          ? (0.62 + 0.16 * rng.next()) * clamp(dna.curtainLength * 0.54, 0.70, 1.05)
          : (0.16 + 0.06 * rng.next()) * clamp(dna.curtainLength * 0.45, 0.35, 0.72);
        const step = tall * (air > 0
          ? mix(baseStep, (0.28 + 0.14 * airRng!.next()) * clamp(dna.curtainLength * 0.46, 0.52, 0.86), air)
          : baseStep);
        // (How low a whip hangs. A weeping crown's base, as a survey measures it, is the hem of its curtain, and the
        // leaves hang about a metre below the end of the whip that carries them: with a crown base asked for, long
        // whips stop that far above it, a little unevenly. With none, at a browse line over the ground as before.)
        const low = longCurtain ? 0.24 * rng.next() : 0;
        const airy = air > 0 ? 0.35 * airRng!.next() : 0;
        const skirtFloor = longCurtain && hemY !== undefined
          ? hemY + 1.0 + (low + airy) * small
          : (longCurtain ? 2.10 + low : 0.75) + (air > 0 ? air * Math.max(0, maxOldY * 0.24 - 1.6) + airy : 0);
        // (A shoot in the light first grows up and out of its branch and bends over as it lengthens, so the top of a
        // weeping crown is the arches of its shoots and not its limbs; one in the shade under them hangs from the start.
        // No two rise alike.)
        const lit = longCurtain ? smoothstep01((wSky[j] - 0.30) / 0.35) * rng.range(0.4, 1) : 0;
        for (let s = 0; s < segs && n < maxCap; s++) {
          const jitter = rng.onSphere();
          const hCarry = air > 0 ? mix(0.35, s < 2 ? 0.84 : 0.58, air) : 0.35;
          const gPull = air > 0 ? mix(-0.94, -0.24 - 0.24 * Math.min(3, s), air) : -0.94;
          const jW = air > 0 ? mix(0.08, 0.18, air) : 0.08;
          const nd = norm(wx * hCarry + jitter[0] * jW, s < 2 && lit > 0 ? mix(wy + gPull, s === 0 ? 0.80 : 0.20, lit) : wy + gPull, wz * hCarry + jitter[2] * jW);
          wx = nd[0];
          wy = nd[1];
          wz = nd[2];
          const nx = wX[cur] + wx * step;
          const ny = wY[cur] + wy * step;
          const nz = wZ[cur] + wz * step;
          if (ny < skirtFloor + rise(nx, nz)) break;
          const wOrder = Math.max(dna.curtainOrder, wO[j] + 1);
          cur = appendChild(
            cur,
            nx,
            ny,
            nz,
            wR[cur] * 0.76,
            wOrder,
            Math.max(0.32, wSky[j] * (1 - 0.04 * s)),
            wAz[j] + wc * GOLDEN_ANGLE,
            1,
          );
          if (cur < 0) break;
          // Branched secondary cascading wisps for airy weeping silhouettes
          if (air > 0.20 && isOuterRim && s >= 1 && s <= segs - 2 && n < maxCap - 6 && airRng!.chance(0.45 * air)) {
            const subAz = spreadA + (s & 1 ? 1.35 : -1.35) + airRng!.range(-0.35, 0.35);
            let sx = wx * 0.55 + 0.42 * Math.cos(subAz);
            let sy = Math.min(-0.12, wy - 0.18);
            let sz = wz * 0.55 + 0.42 * Math.sin(subAz);
            let subCur = cur;
            const subSegs = 2 + (s === 1 ? 1 : 0);
            for (let bs = 0; bs < subSegs && n < maxCap; bs++) {
              const snd = norm(sx * 0.60, sy - 0.42 - 0.18 * bs, sz * 0.60);
              sx = snd[0]; sy = snd[1]; sz = snd[2];
              const subStep = step * 0.74;
              const sNy = wY[subCur] + sy * subStep;
              if (sNy < skirtFloor + rise(wX[subCur] + sx * subStep, wZ[subCur] + sz * subStep)) break;
              subCur = appendChild(
                subCur,
                wX[subCur] + sx * subStep,
                sNy,
                wZ[subCur] + sz * subStep,
                wR[subCur] * 0.64,
                Math.min(6, wOrder + 1),
                Math.max(0.34, wSky[subCur] * 0.96),
                subAz,
                1,
              );
              if (subCur < 0) break;
            }
          }
        }
      }
    }
  } else if (dna.curtainOrder <= 2 && dna.curtainLength > 0.25) {
    // Plagiotropic secondary bough combs scaled proportionally to each bough's radial reach
    for (let j = 1; j < oldN && n < maxCap - 24; j++) {
      if (wState[j] !== 1 || (wO[j] !== 1 && wO[j] !== 2)) continue;
      const reach = limbMaxReach[wL[j]];
      const combProb = oldN > 3200 ? 0.36 : 0.55;
      if (reach < 0.75 || wSky[j] < 0.16 || !rng.chance(combProb)) continue;
      const p = wP[j];
      if (p < 0) continue;
      const dir = norm(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p]);
      const reachFactor = clamp(reach / 1.5, 0.35, 1.0);
      for (const sideSign of [-1, 1]) {
        if (n >= maxCap - 8) break;
        const sideDir = coneDir(dir[0], dir[1] - 0.22, dir[2], 58 * DEG, wAz[j] + sideSign * 1.45);
        let cur = j;
        const step = 0.20 * clamp(dna.curtainLength * 0.85, 0.45, 0.95) * reachFactor;
        for (let s = 0; s < 2 && n < maxCap; s++) {
          const nd = norm(sideDir[0] * (1 - 0.25 * s), sideDir[1] - 0.25 - 0.25 * s, sideDir[2] * (1 - 0.25 * s));
          const ny = wY[cur] + nd[1] * step;
          if (ny < 0.3 + rise(wX[cur] + nd[0] * step, wZ[cur] + nd[2] * step)) break;
          cur = appendChild(
            cur,
            wX[cur] + nd[0] * step,
            ny,
            wZ[cur] + nd[2] * step,
            wR[cur] * 0.68,
            Math.min(6, wO[j] + 1),
            wSky[j] * 0.92,
            wAz[j] + sideSign * 1.5,
            1,
          );
          if (cur < 0) break;
        }
      }
    }
  } else {
    // Terminal delicate twig network on outer tips (amphitonic horizontal dichotomy + exact Euclidean spatial hash exclusion)
    const fineBudgetEnd = Math.min(maxCap - 16, oldN + 3200);
    const twigAngle = clamp(dna.branchAngleDeg * 0.86, 32, 58) * DEG;
    const spireTop = hasSpireTop(dna);
    let addedTipLen = 0;

    postBucket.fill(-1);
    postNext.fill(-1, 0, capacity);
    postInited.fill(0, 0, capacity);

    if (activePostFilter) {
      for (let j = 1; j < oldN; j++) {
        if (wState[j] === 1 && wO[j] >= 1) {
          registerPostNode(j);
        }
      }
    }

    const persistence = dna.axisPersistence ?? 0;
    // Exposed tips sustain a stronger forward shoot. Use the same local
    // dominance for its angle, length and taper to keep those traits coupled.
    const tipPersistence = (j: number) => {
      if (persistence === 0) return 0;
      const budVariation = (hashSeed(j ^ arena.seed) >>> 0) / 0x100000000;
      return persistence * (0.30 + 0.40 * wSky[j] + 0.30 * budVariation);
    };
    const filigreeWood = review > 0 ? buildWoodIndex(oldN, 0, 0, arena.yearWood) : undefined;
    const collar5Swap = (to: number, j: number): boolean => collar5(j, to);
    const rev16 = 0.16 * review;
    const filPad = review * fineReserveRef * 2.5;
    const filRoomBase = rev16 * fineReserveRef;
    const clearFiligree = (j: number, tx: number, ty: number, tz: number, r0: number, r1: number): boolean =>
      !filigreeWood || filigreeWood.fitsClear(wX[j], wY[j], wZ[j], tx, ty, tz, r0, r1, filPad, rev16, rev16, filRoomBase, collar5Swap, j);
    for (let j = 1; j < oldN && n < fineBudgetEnd; j++) {
      if (wState[j] !== 1 || wKids[j] !== 0 || wO[j] === 0) continue;
      const p = wP[j];
      if (p >= 0) normInto(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p], exDir0);
      else { exDir0[0] = 0; exDir0[1] = 1; exDir0[2] = 0; }
      const fCount = 2;
      const tipBias = tipPersistence(j);
      const twigStep = (0.26 + 0.12 * rng.next()) * effLenScale * (dna.isMonocotPalm ? 0.5 : 1);
      for (let f = 0; f < fCount && n < fineBudgetEnd; f++) {
        const az = isDecurrentFiligree
          ? (f === 0 ? -0.28 : Math.PI + 0.28) + rng.range(-0.24, 0.24)
          : wAz[j] + (f * Math.PI * 2) / fCount + rng.range(-0.35, 0.35);
        const splayAng = isDecurrentFiligree ? twigAngle * rng.range(0.95, 1.24) : twigAngle * rng.range(0.72, 1.18);
        const angle = splayAng * (f === 0 ? 1 - 0.72 * tipBias : 1);
        const length = Math.min(twigStep * (f === 0 ? 1 + 0.25 * tipBias : 1 - 0.35 * tipBias),
          spireTop && wO[j] === 1 ? YOUNG_TWIG_OF_BOUGH * limbMaxReach[wL[j]] : Infinity);
        coneDirInto(exDir0[0], exDir0[1], exDir0[2], angle, az + tipBias * wAz[j], exDir1);
        let nx = wX[j] + exDir1[0] * length;
        let ny = wY[j] + exDir1[1] * length;
        let nz = wZ[j] + exDir1[2] * length;
        const rChild = wR[j] * (0.64 + (f === 0 ? 0.14 : -0.18) * tipBias);
        const rBase = Math.min(wR[j], 1.25 * rChild);
        const ok0 =
          ny >= minFloor + rise(nx, nz) &&
          !(activePostFilter && hasNearbyTip(nx, ny, nz, postMinDist, j, wL[j])) &&
          clearFiligree(j, nx, ny, nz, rBase, rChild);
        if (!ok0) {
          if (!filigreeWood) continue;
          const alt = annualPath([wX[j], wY[j], wZ[j]], exDir1, length, az, review, (ax, ay, azp) =>
            ay >= minFloor + rise(ax, azp) &&
            !(activePostFilter && hasNearbyTip(ax, ay, azp, postMinDist, j, wL[j])) &&
            clearFiligree(j, ax, ay, azp, rBase, rChild),
          );
          if (!alt) continue;
          [nx, ny, nz] = alt;
        }
        const c = appendChild(
          j,
          nx,
          ny,
          nz,
          rChild,
          Math.min(6, wO[j] + 1),
          wSky[j],
          az,
          1,
        );
        if (c >= 0) {
          if (activePostFilter) registerPostNode(c);
          filigreeWood?.addRaw(wX[j], wY[j], wZ[j], nx, ny, nz, rBase, rChild, j, c, arena);
          if (isDecurrentFiligree && wO[c] <= 4 && wSky[c] > 0.58 && addedTipLen < exAddedTips.length) {
            exAddedTips[addedTipLen++] = c;
          }
        }
      }
    }

    // Sparse lateral spur branchlets into unoccupied sky pockets along Order 1-2 scaffold internodes
    if (dna.curtainLength < 0.8 && dna.reiterationRate > 0.28 && isDecurrentFiligree) {
      const spurChance = clamp((dna.reiterationRate - 0.20) * 0.92, 0.12, 0.36);
      for (let j = 1; j < oldN && n < fineBudgetEnd - 12; j++) {
        if (wState[j] !== 1 || wKids[j] !== 1 || wO[j] < 1 || wO[j] > 2) continue;
        if (wSky[j] < 0.24 || wY[j] < maxOldY * 0.22 || !rng.chance(spurChance)) continue;
        const p = wP[j];
        if (p >= 0) normInto(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p], exDir0);
        else { exDir0[0] = 0; exDir0[1] = 1; exDir0[2] = 0; }
        const az = ((j & 1) === 0 ? 0 : Math.PI) + rng.range(-0.30, 0.30);
        coneDirInto(exDir0[0], exDir0[1], exDir0[2], (50 + rng.range(-8, 12)) * DEG, az, exDir1);
        normInto(exDir1[0], Math.max(0.08, exDir1[1] * 0.85 + 0.14), exDir1[2], exDir2);
        const spurLen = (0.40 + 0.22 * rng.next()) * effLenScale;
        let sx = wX[j] + exDir2[0] * spurLen;
        let sy = wY[j] + exDir2[1] * spurLen;
        let sz = wZ[j] + exDir2[2] * spurLen;
        const rSpur = wR[j] * 0.34;
        const rSpurBase = Math.min(wR[j], 1.25 * rSpur);
        const okSpur = !hasNearbyTip(sx, sy, sz, postMinDist, j, wL[j]) && clearFiligree(j, sx, sy, sz, rSpurBase, rSpur);
        if (!okSpur) {
          if (!filigreeWood) continue;
          const alt = annualPath([wX[j], wY[j], wZ[j]], exDir2, spurLen, az, review, (ax, ay, azp) =>
            !hasNearbyTip(ax, ay, azp, postMinDist, j, wL[j]) && clearFiligree(j, ax, ay, azp, rSpurBase, rSpur),
          );
          if (!alt) continue;
          [sx, sy, sz] = alt;
        }
        const c1 = appendChild(
          j,
          sx,
          sy,
          sz,
          rSpur,
          Math.min(5, wO[j] + 1),
          Math.max(0.42, wSky[j]),
          az,
          1,
        );
        if (c1 >= 0) {
          registerPostNode(c1);
          filigreeWood?.addRaw(wX[j], wY[j], wZ[j], sx, sy, sz, rSpurBase, rSpur, j, c1, arena);
        }
      }
    }

    // Second filigree fork pass only where wide 0.29m air pockets remain
    for (let ti = 0; ti < addedTipLen; ti++) {
      if (n >= maxCap - 8) break;
      const tipIdx = exAddedTips[ti];
      const p = wP[tipIdx];
      if (p >= 0) normInto(wX[tipIdx] - wX[p], wY[tipIdx] - wY[p], wZ[tipIdx] - wZ[p], exDir0);
      else { exDir0[0] = 0; exDir0[1] = 1; exDir0[2] = 0; }
      const tipBias = tipPersistence(tipIdx);
      const subStep = (0.26 + 0.10 * rng.next()) * effLenScale;
      for (let f = 0; f < 2 && n < maxCap; f++) {
        const az = (f === 0 ? -0.28 : Math.PI + 0.28) + rng.range(-0.24, 0.24);
        const angle = twigAngle * 1.05 * (f === 0 ? 1 - 0.72 * tipBias : 1);
        // Subsequent segments shorten with respect to the shoot they actually grew from.
        const parentLen = wA[tipIdx] - wA[p];
        const length = subStep * (1 - tipBias) + parentLen * (f === 0 ? 0.86 : 0.55) * tipBias;
        coneDirInto(exDir0[0], exDir0[1], exDir0[2], angle, az + tipBias * wAz[tipIdx], exDir1);
        let nx = wX[tipIdx] + exDir1[0] * length;
        let ny = wY[tipIdx] + exDir1[1] * length;
        let nz = wZ[tipIdx] + exDir1[2] * length;
        const rChild = minTipR + tipBias * (f === 0 ? Math.max(0, wR[tipIdx] * 0.76 - minTipR) : 0);
        const rBase = Math.min(wR[tipIdx], 1.25 * rChild);
        const ok2 =
          ny >= minFloor + rise(nx, nz) &&
          !(isDecurrentFiligree && hasNearbyTip(nx, ny, nz, postMinDist, tipIdx, wL[tipIdx])) &&
          clearFiligree(tipIdx, nx, ny, nz, rBase, rChild);
        if (!ok2) {
          if (!filigreeWood) continue;
          const alt = annualPath([wX[tipIdx], wY[tipIdx], wZ[tipIdx]], exDir1, length, az, review, (ax, ay, azp) =>
            ay >= minFloor + rise(ax, azp) &&
            !(isDecurrentFiligree && hasNearbyTip(ax, ay, azp, postMinDist, tipIdx, wL[tipIdx])) &&
            clearFiligree(tipIdx, ax, ay, azp, rBase, rChild),
          );
          if (!alt) continue;
          [nx, ny, nz] = alt;
        }
        const c2 = appendChild(
          tipIdx,
          nx,
          ny,
          nz,
          rChild,
          Math.min(6, wO[tipIdx] + 1),
          wSky[tipIdx],
          az,
          1,
        );
        if (c2 >= 0) {
          if (activePostFilter) registerPostNode(c2);
          filigreeWood?.addRaw(wX[tipIdx], wY[tipIdx], wZ[tipIdx], nx, ny, nz, rBase, rChild, tipIdx, c2, arena);
        }
      }
    }

    if (dorsal > 0) growDorsalBranches(arena, grid, oldN, maxOldY, maxOldR, dorsal, appendChild);

    // Order saturates on mature axes. Let a lit terminal bud fork again
    // regardless of its absolute order, with progressively shorter shoots.
    if (extraBudget > 0) {
      const buds = new Random(hashSeed(arena.seed) ^ 0x32c569d1);
      const space = scaffold && dna.growthMemory && dna.shootGapResponse ? new CrownSpace(dna, origin) : undefined;
      const start = n;
      const end = n + extraBudget;
      // Crowns competing for space can invest in successive divisions.
      // Reserve later flushes before the first wave exhausts the budget.
      const response = (space?.strength ?? 0) * (dna.terminalFan ?? 0);
      // Sample rivals independently of the stream that sets fork shape.
      const rivals = response > 0 ? new Random(hashSeed(arena.seed) ^ 0x21a41eb5) : undefined;
      const competition = rivals ? new BudCompetition(dna, maxOldY, maxOldR) : undefined;
      // Relative vigour carried through each fork. This scratch buffer is
      // reused for lobe centres only after the last flush. Every competing
      // bud gets an initial value or inherits one when it is installed.
      const supply = exSumX;
      // One reserve per attachment site, shared by its first shoots.
      // After the last flush this becomes the fractional pipe demand.
      const reserve = exSumY;
      // On a continuing axis, a dormant bud can support a new branch
      // family. Read its actual annual rings through the compaction map.
      // Keep forks and the thickest scaffold wood clear of new junctions.
      const familySupport = exSumZ;
      const ringIndex = exSumC;
      const renewal = lateralSupport(dna, space?.strength ?? 0);
      familySupport.fill(0, 0, start);
      let strongest = 0;
      if (renewal && arena.supportRadius) {
        const limit = fineRadiusLimit * (1 + 2 * renewal);
        for (let i = 1; i < count; i++) {
          const j = remap[i], r = arena.supportRadius[i];
          if (j < 0 || wKids[j] !== 1 || !wO[j] || wAge[j] < 2 || r > limit) continue;
          familySupport[j] = renewal * clamp((r - 4 * minTipR) / fineRadiusLimit, 0, 1);
          strongest = Math.max(strongest, familySupport[j]);
          ringIndex[j] = i;
        }
      }
      // Shorten the fine flushes to pay for the longer first runs.
      // On small crowns the ordinary bud limit already admits most sites.
      const budLimit = 10 * minTipR;
      const cost = 0.4 * strongest * Math.min(1, fineRadiusLimit / (2 * budLimit));
      const establishment = response * (dna.lowerBoughRetention ?? 0) * (1 - dna.apicalDominance);
      const gapResponse = arena.annualShoots ? response : 0;
      const openingAhead = (i: number) => {
        const p = wP[i];
        return competition!.openingAhead(wX[i], wY[i], wZ[i], wX[i] - wX[p], wY[i] - wY[p], wZ[i] - wZ[p]);
      };
      const priority = (i: number, generation: number) => {
        const allowance = generation === 0 ? establishment : generation === 1 ? reserve[wP[i]] : 0;
        const open = competition?.priority(wX[i], wY[i], wZ[i], allowance, gapResponse, wL[i]) ?? 0;
        // An axillary bud needs one slot where a terminal fork can use two.
        // Give it a share of that saving in the initial draw.
        const efficiency = wKids[i] ? 1 + 0.5 * allowance : 1;
        // Openings already affect eligibility and local competition.
        // Keep this extra preference small so interior supports can win.
        const opening = gapResponse ? 0.25 * gapResponse * openingAhead(i) : 0;
        return open * (1 + opening) * (1 + response * supply[i] + response * wSky[i]) * efficiency * (1 + 2 * familySupport[i]);
      };
      const retention = 1 - dna.branchingLoss;
      const leaderShare = 0.5 + 0.25 * dna.apicalDominance;
      const reserveShare = response * (2 - response);
      const support = response * (dna.supportTaper ?? 0);
      const tipRadius = 1.35 * minTipR;
      const budRadius = tipRadius + support * (dna.tipRadiusMm / 1000 - tipRadius);
      // A clear tip can still send the middle of a long shoot through
      // another limb. Reserve the occupied wood, allowing shared collars
      // within two internodes of the bud. Index new wood as soon as it wins.
      // A thin tip can support eight descendants after three flushes.
      // Reserve their expected pipe demand, including two lever terms,
      // before the final taper pass enlarges the supporting sections.
      const typical = 0.25 * effLenScale;
      const forkLoad = 1 + 8 * (1 + support * typical / dna.internodeLen) ** 2;
      const forkRoom = gapResponse ? Math.min(fineRadiusLimit, budRadius * forkLoad ** (1 / dna.pipeExponent)) : 0;
      const wood = review > 0 || strongest || arena.annualShoots?.families.size
        ? buildWoodIndex(start, forkRoom, gapResponse ? support : 0, arena.yearWood)
        : undefined;
      const position = (i: number): Point => [wX[i], wY[i], wZ[i]];
      const loadedRadius = (load: number, share: number, inherited: number) => {
        const radius = budRadius * load ** (1 / dna.pipeExponent);
        const collar = share * (2 - share) * Math.max(0, 1 - 1 / load);
        return Math.min(fineRadiusLimit, radius + collar * Math.max(0, inherited - radius));
      };
      const crossesWood = (index: WoodIndex, i: number, bx: number, by: number, bz: number, r: number, endRadius = budRadius, reserve = 0) => {
        const ax = wX[i], ay = wY[i], az = wZ[i], p = wP[i], g = wP[p];
        const pad = reserve ? reserve * fineReserveRef * 3 : 0;
        const nHits = index.queryIds(ax, ay, az, bx, by, bz, (r > endRadius ? r : endRadius) + pad, 0);
        const hits = index.hits, wTo = index.to, wFrom = index.from, wMaxR = index.maxR;
        for (let h = 0; h < nHits; h++) {
          const id = hits[h], to = wTo[id], from = wFrom[id];
          if (reserve ? collar5(i, to) : (to === i || to === p || to === g ||
              from === i || from === p || from === g)) continue;
          const room = reserve ? Math.min(pad, reserve * (0.16 * wMaxR[id] + 0.16 * fineReserveRef)) : 0;
          if (index.sepTo(id, ax, ay, az, bx, by, bz, r + room, endRadius + room) < 0) return true;
        }
        return false;
      };
      let ceiling = maxOldY;
      for (let j = 1; j < n; j++) {
        if (wState[j] !== 1) continue;
        registerPostNode(j);
        competition?.claim(wX[j], wY[j], wZ[j], wL[j]);
        if (space?.strength && !wKids[j]) space.claim(wX[j], wY[j], wZ[j], wL[j]);
        ceiling = Math.max(ceiling, wY[j]);
      }
      // Return failed sites to the normal draw. A successful early shoot
      // occupies exactly one of the existing finishing slots. Recheck its
      // whole run against the final wood after bending and compaction.
      let earlyLength = 0;
      if (wood && arena.annualShoots) {
        let placed = new Int32Array(AnnualShoots.initialSlots);
        const available = (j: number) => j >= 0 && wState[j] === 1 && wO[j] > 0 && wKids[j] === 1;
        for (const [anchor, family] of arena.annualShoots.families) {
          const root: number = arena.annualShoots.attachment(arena, remap, anchor, family[0].length, available);
          // The thickness and bud-age limits govern initiation. Once a
          // family has grown, a wider collar must not erase its history.
          if (!available(root)) continue;
          if (family.length > placed.length) placed = new Int32Array(family.length);
          placed.fill(-1);
          for (let k = 0; k < family.length && n < end; k++) {
            const shoot = family[k], j = shoot.parent < 0 ? root : placed[shoot.parent];
            if (j < 0) continue;
            const [dx, dy, dz] = shoot.offset;
            let x = wX[root] + dx, y = wY[root] + dy, z = wZ[root] + dz;
            const r = Math.min(wR[j], shoot.radius);
            const room = Math.max(forkRoom, r);
            const baseRadius = Math.min(Math.max(forkRoom, wR[j]), 1.25 * room);
            const fitsEarly = (ax: number, ay: number, azp: number) =>
              ay >= minFloor + rise(ax, azp) && ay <= ceiling &&
              !hasNearbyTip(ax, ay, azp, 0.35 * shoot.length, j, wL[j]) &&
              !crossesWood(wood, j, ax, ay, azp, baseRadius, room, review) &&
              !(grid.hasObstacles && grid.obstacleShapes.some(o => o.kind === "block" && hitsObstacle(
                [wX[j] + origin[0], wY[j] + origin[1], wZ[j] + origin[2]],
                [ax + origin[0], ay + origin[1], azp + origin[2]], r, o,
              )));
            if (!fitsEarly(x, y, z)) {
              const alt = review > 0 ? annualPath(position(j), shoot.heading, shoot.length, shoot.az, review, fitsEarly) : undefined;
              if (!alt) continue;
              [x, y, z] = alt;
            }
            const age = years - shoot.born;
            const young = age <= Math.max(1, keepYears - 1) || (age <= keepYears && shoot.light >= 0.28);
            const child = appendChild(j, x, y, z, shoot.radius, wO[j] + 1, shoot.light, shoot.az, young ? 1 : 0);
            if (child < 0) break;
            placed[k] = child;
            // Annual tips use their own rings. Clear the reused axillary
            // support buffer before any of them enter the terminal draw.
            familySupport[child] = 0;
            wAge[child] = age;
            // This section has already carried annual loads. Keep its
            // rings inside the same envelope as other seasonal wood.
            wR[child] = r;
            wood.addRaw(wX[j], wY[j], wZ[j], x, y, z, baseRadius, room, j, child, arena);
            earlyLength += shoot.length;
            registerPostNode(child);
            competition?.claim(x, y, z, wL[child]);
            space?.claim(x, y, z, wL[child]);
          }
        }
      }
      const lateStart = n;
      // Debit extra reach above an ordinary fine shoot from the remaining
      // shoots as well as deducting every occupied slot.
      const excess = Math.max(0, earlyLength - (n - start) * typical);
      const scale = 1 - Math.min(0.35, excess / (typical * Math.max(1, end - n)));
      // Freeze each bidder's share at the start of a flush. An opening
      // adds reach even on low branches. Rechecking it after other buds
      // claim space would give late winners a smaller share than the
      // one used to normalize the draw. Priority and steering stay live.
      const crownDepth = ceiling * crownDepthFraction(dna);
      const lightGain = 4 * dna.phototropism * gapResponse;
      let first = 1;
      for (let generation = 0; generation < 3 && n < end; generation++) {
        const last = n;
        let pending = 0, lightSum = 0, weightSum = 0;
        for (let j = first; j < last; j++) {
          if (wState[j] !== 1 || !wO[j] || wKids[j] > 1 || wP[j] < 0) continue;
          // Only unbranched annual tips facing a clear outer opening
          // can enter the first flush. They compete for the same slots
          // and pay the same light, clearance and branching costs.
          if (!generation && j >= start && (wKids[j] || !gapResponse || openingAhead(j) < 0.55)) continue;
          // Strong daughters can be thicker than a resting tip. Let
          // them compete up to the same limit as axillary shoots.
          const limit = wKids[j] ? budLimit : (4 + response * 6) * minTipR;
          if (wR[j] > limit && !familySupport[j]) continue;
          const light = clamp(0.45 + 0.75 * wSky[j], 0, 1);
          // New daughters inherit the parent's light estimate. Give buds
          // that have already won space a chance to divide again in shade.
          if (!generation) {
            supply[j] = Math.min(1, wR[j] / (4 * minTipR)) * light;
            // Half the retained priority comes from the established axis.
            // The other half depends on its local supply. No extra slots.
            reserve[j] = establishment * retention * (0.5 + 0.5 * supply[j]);
          }
          const vigour = generation ? light + response * (1 - light) * (0.8 + 0.2 * supply[j]) : light;
          if (buds.next() < branching * vigour * (wKids[j] ? 0.65 : 1)) {
            if (lightGain) {
              const rise = Math.max(0, 1 - (ceiling - wY[j]) / crownDepth);
              exExtension[j] = 1 + lightGain * rise ** 3 + gapResponse * openingAhead(j);
              weightSum += exExtension[j];
            }
            exAddedTips[pending++] = j;
            lightSum += light;
          }
        }
        first = last;
        // Draw without replacement so a finite budget covers the whole crown.
        const step = Math.min(0.39 * effLenScale, ceiling * 0.1) * (0.76 + 0.04 * response) ** generation;
        // A lit flush with weak apical dominance can support more
        // daughters. Reserve in proportion to predicted demand over the
        // remaining generations, recalculating after rejected shoots.
        const meanWeight = weightSum ? weightSum / pending : 1;
        const light = pending ? lightSum / pending : 0;
        const ratio = 1 + Math.min(0.6, 1.55 * retention * (1 - dna.apicalDominance) * light);
        const future = generation === 0 ? ratio + ratio * ratio : generation === 1 ? ratio : 0;
        const stop = end - Math.floor((end - n) * reserveShare * future / (1 + future));
        while (pending && n < stop) {
          let slot = Math.floor(buds.next() * pending);
          // Leave the other buds eligible. Only an installed daughter
          // consumes space, so the priority changes during each flush.
          if (rivals && pending > 1 && rivals.chance(response)) {
            let best = priority(exAddedTips[slot], generation);
            for (let k = 1; k < 5; k++) {
              const other = rivals.int(pending);
              const score = priority(exAddedTips[other], generation);
              if (score > best) { best = score; slot = other; }
            }
          }
          const j = exAddedTips[slot], p = wP[j];
          exAddedTips[slot] = exAddedTips[--pending];
          normInto(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p], exDir0);
          const plane = wAz[j] + dna.divergenceDeg * DEG + buds.range(-0.75, 0.75);
          // A continuing axis has space for one lateral. At its tip
          // a longer continuation and a shorter daughter share the fork.
          const lateral = wKids[j] === 1;
          // Stronger parents spend more of their share on extension.
          const reach = 1 + response * ((2 - generation) * 0.09 + 0.3 * (supply[j] - 0.25));
          const stretch = 1 + familySupport[j] * (1.15 - 0.45 * generation) - cost;
          const exposure = lightGain ? exExtension[j] / meanWeight : 1;
          // Shortened shoots need proportionally less empty space at the
          // tip. The full wood clearance test still applies to every path.
          const tipSpacing = step * 0.43 * Math.min(1, exposure);
          const run = step * scale * stretch * reach * exposure * buds.range(0.78, 1.25) * (lateral ? 1.55 : 1);
          for (let side = lateral ? 1 : 0; side < 2 && n < stop; side++) {
            const az = plane + (side ? Math.PI + buds.range(-0.6, 0.6) : 0);
            const spread = side ? buds.range(0.75, 1.2) : buds.range(0.22, 0.55);
            const angle = twigAngle * spread * (1 + response * (side ? 0.13 : 0.22));
            coneDirInto(exDir0[0], exDir0[1], exDir0[2], angle, az, exDir1);
            const length = side ? run * buds.range(0.56, 0.89) : run;
            if (space?.strength) {
              [exDir1[0], exDir1[1], exDir1[2]] = space.tip(wX[j], wY[j], wZ[j], exDir1, length, wL[j]);
            } else if (exDir1[1] < 0.4) {
              normInto(exDir1[0], exDir1[1] * 0.75 + dna.phototropism, exDir1[2], exDir1);
            }
            if (competition && gapResponse) {
              // Both siblings can see the same opening. Keep the original
              // fork bearing if another tip already won the preferred site.
              const aim = competition.outward(wX[j], wY[j], wZ[j], exDir1, length, gapResponse, wL[j]);
              const tx = wX[j] + length * aim[0], ty = wY[j] + length * aim[1], tz = wZ[j] + length * aim[2];
              if (ty >= minFloor + rise(tx, tz) && ty <= ceiling && !hasNearbyTip(tx, ty, tz, tipSpacing, j, wL[j])) {
                [exDir1[0], exDir1[1], exDir1[2]] = aim;
              }
            }
            let nx = wX[j] + length * exDir1[0];
            let ny = wY[j] + length * exDir1[1];
            let nz = wZ[j] + length * exDir1[2];
            const section = !generation && familySupport[j] ? arena.supportRadius![ringIndex[j]] : wR[j];
            const inherited = section * (side ? 0.55 : 0.76);
            const share = familySupport[j] * (generation ? retention : 1);
            // Forecast a complete binary fork through the remaining flushes.
            // The final pass uses actual tip demand and the same collar law.
            let clearance = budRadius;
            if (wood) {
              let load = 1;
              for (let depth = 2; depth > generation; depth--) {
                const lever = (depth === generation + 1 ? length : step) / dna.internodeLen;
                load *= 2 * (1 + support * lever);
              }
              clearance = loadedRadius(load, share, Math.min(inherited, wR[j] * 0.78, fineRadiusLimit));
            }
            const fitsLate = (ax: number, ay: number, azp: number) =>
              ay >= minFloor + rise(ax, azp) && ay <= ceiling &&
              !hasNearbyTip(ax, ay, azp, tipSpacing, j, wL[j]) &&
              !(grid.hasObstacles && grid.obstacleForce(ax + origin[0], ay + origin[1], azp + origin[2]).blocked) &&
              !(wood && crossesWood(wood, j, ax, ay, azp, 1.25 * clearance, clearance, review));
            if (!fitsLate(nx, ny, nz)) {
              const alt = review > 0 && wood ? annualPath(position(j), exDir1, length, az, review, fitsLate) : undefined;
              if (!alt) continue;
              [nx, ny, nz] = alt;
            }
            const child = appendChild(j, nx, ny, nz, inherited, wO[j] + 1, wSky[j], az, 1);
            if (child >= 0) {
              // A lateral carries its collar's support to its first split.
              // Each subsequent division loses part of that advantage.
              familySupport[child] = share;
              wood?.addRaw(wX[j], wY[j], wZ[j], wX[child], wY[child], wZ[child], 1.25 * clearance, clearance, j, child, arena);
              supply[child] = supply[j] * retention * (side ? 1 - leaderShare : leaderShare);
              // A blocked daughter must not spend her sibling's chance.
              // Retire the shared priority only after a complete fork.
              if (generation === 1 && wKids[j] === 2) reserve[p] = 0;
              registerPostNode(child);
              competition?.claim(nx, ny, nz, wL[child]);
              if (space?.strength) space.claim(nx, ny, nz, wL[child]);
            }
          }
        }
        if (n === last) break;
      }

      // Size the new forks by the tips they support. Carry only the
      // taper constraint back into the established branch network.
      // Keep fractional lever contributions through both divisions.
      // Preserve integer accumulation for the legacy, inactive model.
      const demand = strongest ? reserve : exSumC;
      demand.fill(0, 0, n);
      for (let j = n - 1; j >= lateStart; j--) {
        // A longer supporting shoot carries its daughters farther from
        // the collar. Keep unbranched tips at their bud radius.
        const lever = (wA[j] - wA[wP[j]]) / dna.internodeLen;
        const load = demand[j] > 0 ? demand[j] * (1 + support * lever) : 1;
        demand[wP[j]] += load;
        // Only a shoot with descendants can retain part of the section
        // inherited at emergence. A bare tip has load one and no collar.
        wR[j] = loadedRadius(load, familySupport[j], wR[j]);
      }
      // A seasonal tip may now carry a terminal fork. Propagate its
      // loaded radius through its existing ancestors as well.
      for (let j = lateStart - 1; j >= 1; j--) {
        if (demand[j]) {
          const radius = budRadius * (demand[j] + 1) ** (1 / dna.pipeExponent);
          wR[j] = Math.max(wR[j], Math.min(fineRadiusLimit, radius));
        }
        const p = wP[j];
        if (p >= 0 && wR[p] < wR[j]) wR[p] = wR[j];
      }
    }
  }

  const flushStart = n;
  if (recruit) {
    recruitCrown(dna, arena.seed, origin, grid, {
      x:wX, y:wY, z:wZ, radius:wR, order:wO, state:wState, kids:wKids, stress:wEth, azimuth:wAz,
    }, n, maxOldY, maxOldR, appendChild);
    for (let j = flushStart; j < n; j++) {
      const p = wP[j];
      wL[j] = wO[p] ? wL[p] : j;
      const limb = wL[j];
      if (limb === j) limbMaxReach[j] = 0;
      const reach = len3(wX[j] - wX[limb], wY[j] - wY[limb], wZ[j] - wZ[limb]);
      limbMaxReach[limb] = Math.max(limbMaxReach[limb], reach);
    }
  }
  let filigreeMicro: Uint8Array | undefined;
  if (filigree > 0 && n < capacity - 16) {
    // Progressive 3-generation delicate outer winter twig filigree (`r <= 13 mm` ribbons)
    const filRng = new Random(hashSeed(arena.seed) ^ 0x6f19b3c5);
    filigreeMicro = new Uint8Array(capacity);
    const filEnd = Math.min(capacity - 16, n + filigreeBudget);
    const filWood = review > 0 ? buildWoodIndex(n, 0, 0, arena.yearWood) : undefined;
    const collar5Micro = (to: number, node: number): boolean => collar5(node, to);
    const microPad = review * fineReserveRef * 2.0, microShare = 0.14 * review, microBase = 0.12 * review * fineReserveRef;
    postBucket.fill(-1);
    postNext.fill(-1, 0, capacity);
    postInited.fill(0, 0, capacity);
    for (let j = 1; j < n; j++) {
      if (wState[j] === 1 && wO[j] >= 1) registerPostNode(j);
    }
    const maxFilDist = Math.max(0.12, 0.18 * shootScale * clamp(dna.matureHeight / 14, 0.55, 1.05));
    const maxStubR = 0.036 * (0.55 + 0.45 * clamp(dna.matureHeight / 18, 0.3, 1.4));
    const arch = dna.boughArch ?? 0;
    const irreg = dna.boughIrregularity ?? 0;
    const subDivFil = dna.limbSubdivision ?? 0;
    const coniferPlumeFil = !isDecurrentFiligree && subDivFil > 0.25;
    const opp = dna.phyllotaxis === "opposite";
    const filAngle = coniferPlumeFil
      ? clamp(dna.branchAngleDeg * 0.72, 36, 58) * DEG
      : clamp(dna.branchAngleDeg * 0.82, 28, 56) * DEG;
    const microFloor = Math.max(minFloor, 0.14 * maxOldY);
    const passLen = coniferPlumeFil ? [0.28, 0.20, 0.14] : [0.36, 0.27, 0.19];
    let passFrom = 1;
    let passTo = n;
    for (let gen = 0; gen < 3 && n < filEnd; gen++) {
      const genStart = n;
      const forkProb = clamp(filigree * (gen === 0 ? 0.96 : gen === 1 ? 0.88 : (subDivFil > 0.40 ? 0.48 : 0.74)), 0, 1);
      const sepDist = maxFilDist * (gen === 0 ? 1.0 : gen === 1 ? 0.82 : 0.68) * (coniferPlumeFil ? 0.78 : 1);
      const rCap = coniferPlumeFil
        ? (gen === 0 ? 0.010 : gen === 1 ? 0.0072 : 0.0052)
        : (gen === 0 ? 0.014 : gen === 1 ? 0.010 : 0.0072);
      for (let j = passFrom; j < passTo && n < filEnd; j++) {
        const isTerminal = wKids[j] === 0;
        const isSubLat = gen === 0 && wKids[j] === 1 && wO[j] >= (coniferPlumeFil ? 2 : 1) && wO[j] <= 3 && wSky[j] > 0.34;
        if (wState[j] !== 1 || (!isTerminal && !isSubLat) || wO[j] < (coniferPlumeFil ? 2 : 1)) continue;
        if (wSky[j] < (gen === 0 ? 0.18 : 0.24)) continue;
        if (gen === 0 && curtain && wO[j] >= dna.curtainOrder && wY[j] < maxOldY * (0.48 + 0.14 * air)) continue;
        if ((swoopEx > 0 || coniferPlumeFil) && wY[j] > maxOldY * 0.88) continue;
        if (gen === 0 && ((wR[j] > maxStubR && wY[j] < maxOldY * 0.35) || (subDivFil > 0.25 && wR[j] > 0.026))) continue;
        if (!filRng.chance(isSubLat ? forkProb * 0.44 : forkProb)) continue;
        const p = wP[j];
        if (p >= 0) normInto(wX[j] - wX[p], wY[j] - wY[p], wZ[j] - wZ[p], exDir0);
        else { exDir0[0] = 0; exDir0[1] = 1; exDir0[2] = 0; }
        const baseStep = passLen[gen] * effLenScale * (dna.isMonocotPalm ? 0.5 : 1);
        const plane = coniferPlumeFil
          ? Math.atan2(exDir0[2], exDir0[0])
          : wAz[j] + (opp ? 0 : dna.divergenceDeg * DEG) + filRng.range(-0.65, 0.65);
        const branchCount = isSubLat && !opp ? 1 : 2;
        for (let f = 0; f < branchCount && n < filEnd; f++) {
          let az: number;
          let splay: number;
          if (coniferPlumeFil) {
            const sideSign = isSubLat ? ((j & 1) === 0 ? 1 : -1) : (f === 0 ? 1 : -1);
            const hl = len2(exDir0[0], exDir0[2]);
            const hx = hl > 1e-4 ? -exDir0[2] / hl : 1;
            const hz = hl > 1e-4 ? exDir0[0] / hl : 0;
            const splayAng = (0.76 + filRng.range(-0.14, 0.14)) * sideSign;
            const cs = Math.cos(splayAng);
            const ss = Math.sin(splayAng);
            const flatY = clamp(exDir0[1] * 0.38 + 0.04, -0.10, 0.16);
            normInto(exDir0[0] * cs + hx * ss, flatY, exDir0[2] * cs + hz * ss, exDir1);
            az = Math.atan2(exDir1[2], exDir1[0]);
            splay = filAngle;
          } else {
            az = isSubLat
              ? plane + (j & 1 ? 1.35 : -1.35) + filRng.range(-0.35, 0.35)
              : opp ? plane + (f ? Math.PI : 0) + filRng.range(-0.22, 0.22) : plane + (f ? Math.PI + filRng.range(-0.45, 0.45) : 0);
            splay = isSubLat
              ? filAngle * filRng.range(0.85, 1.25)
              : opp
                ? filAngle * filRng.range(0.62, 1.05)
                : filAngle * (f === 0 ? filRng.range(0.24, 0.54) : filRng.range(0.76, 1.18));
            coneDirInto(exDir0[0], exDir0[1], exDir0[2], splay * (1 + irreg * filRng.range(-0.25, 0.28)), az, exDir1);
            if (swoopEx > 0) {
              const targetFlatY = clamp(exDir0[1] * 0.35 + 0.04 * swoopEx, -0.14, 0.18);
              normInto(exDir1[0], mix(exDir1[1], targetFlatY, 0.75 * swoopEx), exDir1[2], exDir1);
            } else if (arch > 0.15) {
              const droopPull = -0.16 * arch * (gen + 1) * clamp(wY[j] / Math.max(1, maxOldY), 0.25, 1.0);
              normInto(exDir1[0], exDir1[1] + droopPull, exDir1[2], exDir1);
            }
          }
          const len = baseStep * (isSubLat ? 0.96 : f === 0 ? 1.08 : 0.78) * filRng.range(0.78, 1.24) * (1 + irreg * filRng.range(-0.25, 0.25));
          let nx = wX[j] + exDir1[0] * len;
          let ny = wY[j] + exDir1[1] * len;
          let nz = wZ[j] + exDir1[2] * len;
          const rRatio = isSubLat ? 0.46 : f === 0 ? 0.70 : 0.54;
          const rChild = Math.min(rCap, Math.max(minTipR * 1.45, wR[j] * rRatio));
          const rBase = Math.min(wR[j], 1.25 * rChild);
          const okFil =
            !(ny < microFloor + rise(nx, nz) || ny > maxOldY * 1.01 || (activePostFilter && hasNearbyTip(nx, ny, nz, sepDist, j, wL[j]))) &&
            (!filWood || filWood.fitsClear(wX[j], wY[j], wZ[j], nx, ny, nz, rBase, rChild, microPad, microShare, microShare, microBase, collar5Micro, j));
          if (!okFil) {
            if (!filWood) continue;
            const alt = annualPath([wX[j], wY[j], wZ[j]], exDir1, len, az, review, (ax, ay, azp) =>
              !(ay < microFloor + rise(ax, azp) || ay > maxOldY * 1.01 || (activePostFilter && hasNearbyTip(ax, ay, azp, sepDist, j, wL[j]))) &&
              filWood.fitsClear(wX[j], wY[j], wZ[j], ax, ay, azp, rBase, rChild, microPad, microShare, microShare, microBase, collar5Micro, j),
            );
            if (!alt) continue;
            [nx, ny, nz] = alt;
          }
          const c = appendChild(j, nx, ny, nz, rChild, Math.min(6, wO[j] + 1), Math.max(0.24, wSky[j] * 0.96), az, gen === 0 ? 1 : 0, rRatio);
          if (c < 0) break;
          filigreeMicro[c] = gen === 0 ? 1 : 2;
          registerPostNode(c);
          filWood?.addRaw(wX[j], wY[j], wZ[j], nx, ny, nz, rBase, rChild, j, c, arena);
        }
      }
      if (n === genStart) break;
      passFrom = genStart;
      passTo = n;
    }
  }
  const pendant = dna.weeps ? hangShoots(dna, arena.seed, hem === undefined ? 0 : hem * maxOldY, n, maxOldY, limbMaxReach, appendChild, () => n < capacity - 4, rise) : undefined;
  return { n, flushStart, shootScale, shy, filigreeMicro, rng, pendant, maxOldY };
}

/** Phase 3 of `extractCambiumTree`: collect foliage-bearing raw twig placements into `rw*` scratch buffers. */
function collectRawTwigs(
  arena: TreeArena,
  dna: CambiumDna,
  origin: readonly [number, number, number],
  n: number,
  air: number,
  shy: number,
  filigreeMicro: Uint8Array | undefined,
  rng: Random,
  skX: Float32Array,
  skY: Float32Array,
  skZ: Float32Array,
  skR: Float32Array,
  skP: Int32Array,
  skO: Uint8Array,
  skL: Int32Array,
  nodeState: Uint8Array,
  nodeEthylene: Float32Array,
  skKids: Int32Array,
  pendant: Uint8Array | undefined,
) {
  const limbMaxReach = exLimbReach;
  // Collect foliage-bearing twig placements in flat typed scratch buffers
  ensureTwigScratch(Math.max(8192, n * 2));
  let rwLen = 0;
  const pushRawTwig = (
    skIdx: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    sky: number,
    scale: number,
    r: number,
    varSeed: number,
    prio = 1,
  ) => {
    if (rwLen >= rwCap) ensureTwigScratch(rwLen + 1024);
    rwSkIdx[rwLen] = skIdx;
    rwPrio[rwLen] = prio;
    rwX[rwLen] = x;
    rwY[rwLen] = y;
    rwZ[rwLen] = z;
    rwDx[rwLen] = dx;
    rwDy[rwLen] = dy;
    rwDz[rwLen] = dz;
    rwSky[rwLen] = sky;
    rwScale[rwLen] = scale;
    rwR[rwLen] = r;
    rwVar[rwLen] = varSeed;
    rwLen++;
  };

  // Continuous shade/density foliage placement scaled proportionally to each limb's radial reach
  let maxSkY = 1.0;
  let rawCrownBase = 1e9;
  let rawMaxR = 0.25;
  for (let j = 1; j < n; j++) {
    if (nodeState[j] !== 1) continue;
    if (nodeEthylene[j] > 0.88) continue;
    if (skY[j] > maxSkY) maxSkY = skY[j];
    if (skO[j] >= 1 && skY[j] < rawCrownBase) rawCrownBase = skY[j];
    const rH = len2(skX[j], skZ[j]);
    if (rH > rawMaxR) rawMaxR = rH;
  }
  if (rawCrownBase > maxSkY) rawCrownBase = maxSkY * 0.35;
  const hasLateralChild = exHasLat;
  hasLateralChild.fill(0, 0, n);
  for (let j = 1; j < n; j++) {
    const p = skP[j];
    if (p >= 0 && nodeState[j] === 1 && skO[j] > skO[p]) hasLateralChild[p] = 1;
  }

  const lobeDens = clamp(dna.foliageLobeDensity ?? 0, 0, 1);
  const statureSpray = clamp(0.86 + 0.22 * (dna.matureHeight / 20), 0.86, 1.16);
  const rawSprayScaleBias = clamp((0.66 + 0.38 * dna.foliageDensity) * statureSpray, 0.76, 1.24);
  const sprayScaleBias = lobeDens > 0
    ? mix(rawSprayScaleBias, clamp(0.84 + 0.28 * dna.foliageDensity, 0.84, 1.24), lobeDens)
    : rawSprayScaleBias;
  const minKeepOrder = dna.apicalDominance >= 0.72 && dna.foliageRetentionYears >= 4 ? 1 : 2;
  const isExcurrentWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65;
  const heldInShade = isExcurrentWhorled && (dna.whorlTiering ?? 0) > 0 ? smoothstep01((dna.shadeTolerance - SHADE_BEARER_FROM) / (SHADE_BEARER_FULL - SHADE_BEARER_FROM)) : 0;
  const minSkyCut = mix(lobeDens > 0
    ? clamp(0.44 - 0.32 * dna.shadeTolerance - 0.08 * lobeDens, 0.12, 0.40)
    : clamp(0.44 - 0.32 * dna.shadeTolerance, 0.14, 0.40), SKY_READING_FLOOR, heldInShade);
  const allowSubSprays = dna.foliageDensity >= 0.72 || lobeDens > 0.25;
  const isPlagioShelf = dna.phyllotaxis === "whorled" && dna.lateralPlagiotropism > 0.65;
  const brachyYears = Math.round(
    lobeDens > 0
      ? clamp(1.4 + 0.50 * dna.foliageRetentionYears + 1.0 * dna.reiterationRate + 0.55 * dna.shadeTolerance + 0.8 * lobeDens, 2, 5)
      : clamp(1.4 + 0.50 * dna.foliageRetentionYears + 1.0 * dna.reiterationRate + 0.55 * dna.shadeTolerance, 2, 4),
  );
  const brachySkyMin = lobeDens > 0
    ? clamp(0.32 - 0.16 * dna.shadeTolerance - 0.10 * lobeDens, 0.12, 0.30)
    : clamp(0.32 - 0.16 * dna.shadeTolerance, 0.16, 0.30);
  const brachySpacing = lobeDens > 0
    ? clamp(0.40 - 0.08 * dna.shadeTolerance - 0.08 * dna.reiterationRate - 0.14 * lobeDens, 0.14, 0.38)
    : clamp(0.40 - 0.08 * dna.shadeTolerance - 0.08 * dna.reiterationRate, 0.26, 0.38);
  const enableBrachy = (dna.apicalDominance < 0.72 && !isExcurrentWhorled && dna.curtainLength < 0.8) ||
    (lobeDens > 0.25 && dna.curtainLength < 0.8);

  // Spatial tip-territory hash for moderate spray-breadth expansion on uncrowded outer shoots & spaced brachyblasts
  const useTipHash = dna.apicalDominance < 0.72 && !isExcurrentWhorled;
  const invTerrCell = 1 / 0.85;
  const invBrachyCell = 1 / Math.max(0.32, brachySpacing);
  const hashCoord = (ix: number, iy: number, iz: number) =>
    (((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) >>> 0) & (T_HASH - 1);

  if (useTipHash) {
    tipBucket.fill(-1);
    tipNext.fill(-1, 0, n);
    for (let j = 1; j < n; j++) {
      if (nodeState[j] === 1 && skKids[j] === 0 && skO[j] >= 1) {
        const h = hashCoord(Math.floor(skX[j] * invTerrCell), Math.floor(skY[j] * invTerrCell), Math.floor(skZ[j] * invTerrCell));
        tipNext[j] = tipBucket[h];
        tipBucket[h] = j;
      }
    }
    if (enableBrachy) {
      brachyBucket.fill(-1);
      brachyNext.fill(-1, 0, n);
    }
  }

  const boughCell = Math.max(0.30, Math.min(0.85, 0.042 * maxSkY));
  const invBoughCell = 1 / boughCell;
  const hasBoughGrid = shy > 0;
  let boughMask = 0, boughEp = 0;
  let boughUsed = arena.exBoughUsed, boughKeys = arena.exBoughKeys, boughHead = arena.exBoughHead, boughHashLimb = arena.exBoughHashLimb, boughNext = arena.exBoughNext;
  let useDenseBough = false;
  let bMinX = 0, bMaxX = -1, bMinY = 0, bMaxY = -1, bMinZ = 0, bMaxZ = -1;
  let bNx = 0, bNxz = 0;
  let boughOff = arena.exBoughDense;
  let boughSingle = arena.exBoughSingle;
  let boughData = arena.exBoughData;
  let boughNearHashBuilt = false;
  const buildBoughHash = () => {
    boughNearHashBuilt = true;
    let needCap = 4096;
    while (needCap < n * 4) needCap <<= 1;
    if (arena.exBoughCap < needCap) {
      arena.exBoughCap = needCap;
      arena.exBoughUsed = boughUsed = new Int32Array(needCap);
      arena.exBoughKeys = boughKeys = new Int32Array(needCap);
      arena.exBoughHead = boughHead = new Int32Array(needCap);
      arena.exBoughHashLimb = boughHashLimb = new Int32Array(needCap);
      arena.exBoughEpoch = 1;
    }
    boughMask = arena.exBoughCap - 1;
    boughEp = ++arena.exBoughEpoch;
    if (boughEp >= 0x7ffffff0) {
      boughUsed.fill(0);
      arena.exBoughEpoch = boughEp = 1;
    }
    // Insert in reverse `j` order so walking each bucket visits nodes in exact ascending `j` order.
    for (let j = n - 1; j >= 1; j--) {
      if (nodeState[j] !== 1 || skO[j] < 1) continue;
      const ix = Math.floor(skX[j] * invBoughCell), iy = Math.floor(skY[j] * invBoughCell), iz = Math.floor(skZ[j] * invBoughCell);
      // Only cells within [-2..2] on at least two axes can ever collide near a [-1..1] query within boughRad <= 1.15*cell.
      if (useDenseBough && !((ix >= -2 && ix <= 2 && iz >= -2 && iz <= 2) || (iy >= -2 && iy <= 2 && (ix >= -2 && ix <= 2 || iz >= -2 && iz <= 2)))) continue;
      const k = Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791);
      const lm = skL[j];
      let slot = k & boughMask;
      while (boughUsed[slot] === boughEp && boughKeys[slot] !== k) slot = (slot + 1) & boughMask;
      if (boughUsed[slot] !== boughEp) {
        boughUsed[slot] = boughEp;
        boughKeys[slot] = k;
        boughHashLimb[slot] = lm;
        boughNext[j] = -1;
        boughHead[slot] = j;
      } else {
        if (boughHashLimb[slot] !== lm) boughHashLimb[slot] = -1;
        boughNext[j] = boughHead[slot];
        boughHead[slot] = j;
      }
    }
  };
  if (hasBoughGrid) {
    if (boughNext.length < n * 2) {
      arena.exBoughNext = boughNext = new Int32Array(Math.max(n * 2, boughNext.length << 1));
    }
    let loX = 0x7fffffff, hiX = -0x7fffffff, loY = 0x7fffffff, hiY = -0x7fffffff, loZ = 0x7fffffff, hiZ = -0x7fffffff;
    let bCount = 0;
    for (let j = 1; j < n; j++) {
      if (nodeState[j] !== 1 || skO[j] < 1) continue;
      bCount++;
      const ix = Math.floor(skX[j] * invBoughCell), iy = Math.floor(skY[j] * invBoughCell), iz = Math.floor(skZ[j] * invBoughCell);
      if (ix < loX) loX = ix; if (ix > hiX) hiX = ix;
      if (iy < loY) loY = iy; if (iy > hiY) hiY = iy;
      if (iz < loZ) loZ = iz; if (iz > hiZ) hiZ = iz;
    }
    if (loX <= hiX) {
      bMinX = loX; bMaxX = hiX; bMinY = loY; bMaxY = hiY; bMinZ = loZ; bMaxZ = hiZ;
      const nx = hiX - loX + 1, ny = hiY - loY + 1, nz = hiZ - loZ + 1;
      const totalCells = nx * ny * nz;
      if (totalCells <= 65536) {
        useDenseBough = true;
        bNx = nx; bNxz = nx * nz;
        const offNeed = totalCells + 1;
        if (boughOff.length < offNeed) {
          let cap = boughOff.length;
          while (cap < offNeed) cap <<= 1;
          arena.exBoughDense = boughOff = new Int32Array(cap);
          arena.exBoughCursor = new Int32Array(cap);
          arena.exBoughSingle = boughSingle = new Int32Array(cap);
        } else {
          if (arena.exBoughCursor.length < offNeed) arena.exBoughCursor = new Int32Array(boughOff.length);
          if (boughSingle.length < offNeed) arena.exBoughSingle = boughSingle = new Int32Array(boughOff.length);
        }
        const boughCursor = arena.exBoughCursor;
        if (boughData.length < bCount * 4) {
          let cap = boughData.length;
          while (cap < bCount * 4) cap <<= 1;
          arena.exBoughData = boughData = new Float64Array(cap);
        }
        boughOff.fill(0, 0, offNeed);
        boughSingle.fill(-2, 0, totalCells);
        // Pass 1: count nodes per cell, track single-limb occupancy, and record cell index in `boughNext[n + j]`.
        for (let j = 1; j < n; j++) {
          if (nodeState[j] !== 1 || skO[j] < 1) continue;
          const ci = (Math.floor(skY[j] * invBoughCell) - loY) * bNxz +
            (Math.floor(skZ[j] * invBoughCell) - loZ) * nx +
            (Math.floor(skX[j] * invBoughCell) - loX);
          boughNext[n + j] = ci;
          boughOff[ci + 1] += 4;
          const lm = skL[j], prev = boughSingle[ci];
          if (prev === -2) boughSingle[ci] = lm;
          else if (prev !== lm) boughSingle[ci] = -1;
        }
        // Pass 2: prefix sums -> contiguous CSR offsets (stride 4 in `boughData`).
        let acc = 0;
        for (let ci = 0; ci < totalCells; ci++) {
          boughCursor[ci] = acc;
          acc += boughOff[ci + 1];
          boughOff[ci + 1] = acc;
        }
        // Pass 3: pack [x, y, z, limb] in exact ascending `j` order per cell.
        for (let j = 1; j < n; j++) {
          if (nodeState[j] !== 1 || skO[j] < 1) continue;
          const ci = boughNext[n + j];
          const p = boughCursor[ci];
          boughCursor[ci] = p + 4;
          boughData[p] = skX[j];
          boughData[p + 1] = skY[j];
          boughData[p + 2] = skZ[j];
          boughData[p + 3] = skL[j];
        }
      } else {
        buildBoughHash();
      }
    }
  }
  const boughOut = arena.exBoughOut;
  const boughRad = boughCell * (0.65 + 0.50 * shy);
  const boughRad2 = boughRad * boughRad;
  const boughRadSlack = boughRad + 1e-9;
  const boughProxInfo = (px: number, py: number, pz: number, dx: number, dy: number, dz: number, lenScale: number, myLimb: number): number => {
    if (!hasBoughGrid || bMinX > bMaxX) { boughOut[0] = 0; boughOut[1] = 0; return 0; }
    let bestD2 = boughRad2, sumAx = 0, sumAz = 0;
    for (let fi = 0; fi < 2; fi++) {
      const frac = fi === 0 ? 0.15 : 0.55;
      const qx = px + frac * lenScale * dx, qy = py + frac * lenScale * dy, qz = pz + frac * lenScale * dz;
      const cx = Math.floor(qx * invBoughCell), cy = Math.floor(qy * invBoughCell), cz = Math.floor(qz * invBoughCell);
      // Original 32-bit XOR boughKey only collides close cells when >=2 coords are ±1 (distance to ±2 is >=2*cell > boughRad).
      const nearAxis = (cx >= -1 && cx <= 1 && cz >= -1 && cz <= 1) || (cy >= -1 && cy <= 1 && (cx >= -1 && cx <= 1 || cz >= -1 && cz <= 1));
      if (useDenseBough && !nearAxis) {
        let y0 = cy - (qy - cy * boughCell >= boughRadSlack ? 0 : 1);
        let y1 = cy + ((cy + 1) * boughCell - qy >= boughRadSlack ? 0 : 1);
        if (y0 < bMinY) y0 = bMinY; if (y1 > bMaxY) y1 = bMaxY;
        if (y0 > y1) continue;
        let z0 = cz - (qz - cz * boughCell >= boughRadSlack ? 0 : 1);
        let z1 = cz + ((cz + 1) * boughCell - qz >= boughRadSlack ? 0 : 1);
        if (z0 < bMinZ) z0 = bMinZ; if (z1 > bMaxZ) z1 = bMaxZ;
        if (z0 > z1) continue;
        let x0 = cx - (qx - cx * boughCell >= boughRadSlack ? 0 : 1);
        let x1 = cx + ((cx + 1) * boughCell - qx >= boughRadSlack ? 0 : 1);
        if (x0 < bMinX) x0 = bMinX; if (x1 > bMaxX) x1 = bMaxX;
        if (x0 > x1) continue;
        for (let iy = y0; iy <= y1; iy++) {
          const yOff = (iy - bMinY) * bNxz - bMinX;
          for (let iz = z0; iz <= z1; iz++) {
            const rowOff = yOff + (iz - bMinZ) * bNx;
            for (let ix = x0; ix <= x1; ix++) {
              const ci = rowOff + ix;
              const sl = boughSingle[ci];
              if (sl === -2 || sl === myLimb) continue;
              for (let p = boughOff[ci], pEnd = boughOff[ci + 1]; p < pEnd; p += 4) {
                if (boughData[p + 3] === myLimb) continue;
                const vx = qx - boughData[p], vy = qy - boughData[p + 1], vz = qz - boughData[p + 2];
                const d2 = vx * vx + vy * vy + vz * vz;
                if (d2 < boughRad2) {
                  if (d2 < bestD2) bestD2 = d2;
                  const inv = 1 / (0.1 + d2);
                  sumAx += vx * inv;
                  sumAz += vz * inv;
                }
              }
            }
          }
        }
      } else {
        if (!boughNearHashBuilt) buildBoughHash();
        for (let ddy = -1; ddy <= 1; ddy++) {
          const ky = Math.imul(cy + ddy, 19349663);
          for (let ddz = -1; ddz <= 1; ddz++) {
            const kyz = ky ^ Math.imul(cz + ddz, 83492791);
            for (let ddx = -1; ddx <= 1; ddx++) {
              const k = Math.imul(cx + ddx, 73856093) ^ kyz;
              let slot = k & boughMask;
              while (boughUsed[slot] === boughEp) {
                if (boughKeys[slot] === k) {
                  if (boughHashLimb[slot] !== myLimb) {
                    for (let cur = boughHead[slot]; cur !== -1; cur = boughNext[cur]) {
                      if (skL[cur] === myLimb) continue;
                      const vx = qx - skX[cur], vy = qy - skY[cur], vz = qz - skZ[cur];
                      const d2 = vx * vx + vy * vy + vz * vz;
                      if (d2 < boughRad2) {
                        if (d2 < bestD2) bestD2 = d2;
                        const inv = 1 / (0.1 + d2);
                        sumAx += vx * inv;
                        sumAz += vz * inv;
                      }
                    }
                  }
                  break;
                }
                slot = (slot + 1) & boughMask;
              }
            }
          }
        }
      }
    }
    if (bestD2 >= boughRad2) { boughOut[0] = 0; boughOut[1] = 0; return 0; }
    boughOut[0] = sumAx; boughOut[1] = sumAz;
    return clamp(1 - Math.sqrt(bestD2) / boughRad, 0, 1);
  };
  /** Exact boolean check `boughProxInfo(...) > cut` with early exit and no away-vector accumulation. */
  const boughProxExceeds = (px: number, py: number, pz: number, dx: number, dy: number, dz: number, lenScale: number, myLimb: number, cut: number): boolean => {
    if (!hasBoughGrid || bMinX > bMaxX || cut >= 1) return false;
    const cutR = (1 - cut) * boughRad;
    const cutD2Hi = cutR > 0 ? cutR * cutR * (1 + 1e-12) : boughRad2;
    const cutRSlack = (cutR > 0 && cutR < boughRad ? cutR : boughRad) + 1e-9;
    for (let fi = 0; fi < 2; fi++) {
      const frac = fi === 0 ? 0.15 : 0.55;
      const qx = px + frac * lenScale * dx, qy = py + frac * lenScale * dy, qz = pz + frac * lenScale * dz;
      const cx = Math.floor(qx * invBoughCell), cy = Math.floor(qy * invBoughCell), cz = Math.floor(qz * invBoughCell);
      const nearAxis = (cx >= -1 && cx <= 1 && cz >= -1 && cz <= 1) || (cy >= -1 && cy <= 1 && (cx >= -1 && cx <= 1 || cz >= -1 && cz <= 1));
      if (useDenseBough && !nearAxis) {
        let y0 = cy - (qy - cy * boughCell >= cutRSlack ? 0 : 1);
        let y1 = cy + ((cy + 1) * boughCell - qy >= cutRSlack ? 0 : 1);
        if (y0 < bMinY) y0 = bMinY; if (y1 > bMaxY) y1 = bMaxY;
        if (y0 > y1) continue;
        let z0 = cz - (qz - cz * boughCell >= cutRSlack ? 0 : 1);
        let z1 = cz + ((cz + 1) * boughCell - qz >= cutRSlack ? 0 : 1);
        if (z0 < bMinZ) z0 = bMinZ; if (z1 > bMaxZ) z1 = bMaxZ;
        if (z0 > z1) continue;
        let x0 = cx - (qx - cx * boughCell >= cutRSlack ? 0 : 1);
        let x1 = cx + ((cx + 1) * boughCell - qx >= cutRSlack ? 0 : 1);
        if (x0 < bMinX) x0 = bMinX; if (x1 > bMaxX) x1 = bMaxX;
        if (x0 > x1) continue;
        for (let iy = y0; iy <= y1; iy++) {
          const yOff = (iy - bMinY) * bNxz - bMinX;
          for (let iz = z0; iz <= z1; iz++) {
            const rowOff = yOff + (iz - bMinZ) * bNx;
            for (let ix = x0; ix <= x1; ix++) {
              const ci = rowOff + ix;
              const sl = boughSingle[ci];
              if (sl === -2 || sl === myLimb) continue;
              for (let p = boughOff[ci], pEnd = boughOff[ci + 1]; p < pEnd; p += 4) {
                if (boughData[p + 3] === myLimb) continue;
                const vx = qx - boughData[p], vy = qy - boughData[p + 1], vz = qz - boughData[p + 2];
                const d2 = vx * vx + vy * vy + vz * vz;
                if (d2 < boughRad2 && d2 <= cutD2Hi && clamp(1 - Math.sqrt(d2) / boughRad, 0, 1) > cut) return true;
              }
            }
          }
        }
      } else {
        if (!boughNearHashBuilt) buildBoughHash();
        for (let ddy = -1; ddy <= 1; ddy++) {
          const ky = Math.imul(cy + ddy, 19349663);
          for (let ddz = -1; ddz <= 1; ddz++) {
            const kyz = ky ^ Math.imul(cz + ddz, 83492791);
            for (let ddx = -1; ddx <= 1; ddx++) {
              const k = Math.imul(cx + ddx, 73856093) ^ kyz;
              let slot = k & boughMask;
              while (boughUsed[slot] === boughEp) {
                if (boughKeys[slot] === k) {
                  if (boughHashLimb[slot] !== myLimb) {
                    for (let cur = boughHead[slot]; cur !== -1; cur = boughNext[cur]) {
                      if (skL[cur] === myLimb) continue;
                      const vx = qx - skX[cur], vy = qy - skY[cur], vz = qz - skZ[cur];
                      const d2 = vx * vx + vy * vy + vz * vz;
                      if (d2 < boughRad2 && d2 <= cutD2Hi && clamp(1 - Math.sqrt(d2) / boughRad, 0, 1) > cut) return true;
                    }
                  }
                  break;
                }
                slot = (slot + 1) & boughMask;
              }
            }
          }
        }
      }
    }
    return false;
  };

  const countNearbyTips = (j: number): number => {
    if (!useTipHash) return 3;
    const x = skX[j];
    const y = skY[j];
    const z = skZ[j];
    const cx = Math.floor(x * invTerrCell);
    const cy = Math.floor(y * invTerrCell);
    const cz = Math.floor(z * invTerrCell);
    let cnt = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          let cur = tipBucket[hashCoord(cx + dx, cy + dy, cz + dz)];
          while (cur !== -1) {
            if (cur !== j) {
              const vx = skX[cur] - x;
              const vy = skY[cur] - y;
              const vz = skZ[cur] - z;
              if (vx * vx + vy * vy + vz * vz < 0.5625) cnt++;
              if (cnt >= 4) return 4;
            }
            cur = tipNext[cur];
          }
        }
      }
    }
    return cnt;
  };

  const measureCrossLimbProx = (x: number, y: number, z: number, myLimb: number): number =>
    measureCrossLimbProxAt(x, y, z, myLimb, skX, skY, skZ, skL, dna, useTipHash);

  const hasNearbyBrachy = (x: number, y: number, z: number, minD: number): boolean => {
    if (!useTipHash || !enableBrachy) return false;
    const r2 = minD * minD;
    const cx = Math.floor(x * invBrachyCell);
    const cy = Math.floor(y * invBrachyCell);
    const cz = Math.floor(z * invBrachyCell);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          let cur = brachyBucket[hashCoord(cx + dx, cy + dy, cz + dz)];
          while (cur !== -1) {
            const vx = skX[cur] - x;
            const vy = skY[cur] - y;
            const vz = skZ[cur] - z;
            if (vx * vx + vy * vy + vz * vz < r2) return true;
            cur = brachyNext[cur];
          }
        }
      }
    }
    return false;
  };

  for (let j = 1; j < n; j++) {
    if (nodeState[j] !== 1) continue;
    if (nodeEthylene[j] > 0.88) continue;
    const isTip = skKids[j] === 0;
    const p = skP[j];
    if (p >= 0) normInto(skX[j] - skX[p], skY[j] - skY[p], skZ[j] - skZ[p], exDir0);
    else { exDir0[0] = 0; exDir0[1] = 1; exDir0[2] = 0; }
    const sky = wSky[j];
    const hFrac = clamp(skY[j] / Math.max(1, maxSkY), 0, 1);

    // Never attach bulky lateral sprays onto main stem internodes; clothe upper conifer spire tips densely
    if (skO[j] === 0) {
      if (isTip && sky > 0.35) {
        const leaderScale = clamp(0.24 + 0.12 * sky, 0.24, 0.36) * sprayScaleBias;
        pushRawTwig(j, skX[j], skY[j], skZ[j], exDir0[0], exDir0[1], exDir0[2], sky, leaderScale, skR[j], rng.next(), 2);
      } else if (!isTip && dna.apicalDominance >= 0.72 && (hFrac > 0.86 || skY[j] > maxSkY - 1.65) && !hasLateralChild[j]) {
        const topDist = Math.max(0, maxSkY - skY[j]);
        const spireScale = clamp((0.18 + 0.09 * Math.min(1.6, topDist)) * sprayScaleBias, 0.18, 0.32);
        const sCount = topDist < 0.75 ? 3 : 4;
        const tiltDeg = clamp(34 + topDist * 18, 34, 66);
        for (let si = 0; si < sCount; si++) {
          const azS = wAz[j] + (si * Math.PI * 2) / sCount + rng.range(-0.20, 0.20);
          coneDirInto(exDir0[0], exDir0[1], exDir0[2], tiltDeg * DEG, azS, exDir1);
          pushRawTwig(j, skX[j], skY[j], skZ[j], exDir1[0], exDir1[1], exDir1[2], sky, spireScale, skR[j] * 0.45, rng.next(), 2);
        }
      }
      continue;
    }

    // Shoot-proportional sizing: tiny short upper whorls keep compact tapered shoots; decurrent domes stay lush up top
    const refReach = Math.max(0.45, Math.min(1.65, dna.matureHeight * 0.22) * Math.min(1, dna.spreadFit ?? 1));
    const limbReach = limbMaxReach[skL[j]];
    const reachScale = clamp(limbReach / refReach, 0.18, 1.04);
    const upperAllowance = dna.apicalDominance < 0.72 ? smoothstep01((hFrac - 0.68) / 0.25) * 0.48 : 0;
    const effReachScale = clamp(Math.max(reachScale, upperAllowance), dna.apicalDominance < 0.72 ? (lobeDens > 0 ? 0.42 : 0.30) : (lobeDens > 0 ? 0.34 : 0.18), 1.04);

    const isCurtainSeg = (dna.curtainLength > 0.35 && skO[j] >= dna.curtainOrder) || pendant?.[j] === 1;
    if (dna.curtainLength > 1.2 && skY[j] < (air > 0 ? mix(1.65, maxSkY * 0.22, air) : 1.65) + arena.rise(skX[j] + origin[0], skZ[j] + origin[2])) continue;
    const onPendant = pendant?.[j] === 1;
    if (air > 0 && isCurtainSeg && !onPendant && !isTip && sky < 0.68) {
      if (((hashSeed(j * 37 + arena.seed) >>> 0) / 0x100000000) < 0.44 * air * (1 - 0.35 * sky)) continue;
    }
    const microTier = filigreeMicro ? filigreeMicro[j] : 0;
    if (microTier > 0 && !isTip && !(lobeDens > 0.35 && microTier === 1 && skO[j] <= 4)) continue;
    const isYoungLateral = skO[j] >= minKeepOrder && (wYoung[j] === 1 || isCurtainSeg || (lobeDens > 0.25 && skO[j] >= 2)) && (effReachScale > (lobeDens > 0 ? 0.20 : 0.34) || isCurtainSeg);
    const isBrachySpur =
      !isYoungLateral && enableBrachy && !isTip && skO[j] >= 1 && skO[j] <= 4 && (skO[j] >= 2 || !hasLateralChild[j]) && wAge[j] >= 1 && wAge[j] <= brachyYears && sky >= brachySkyMin && effReachScale > (lobeDens > 0 ? 0.18 : 0.26);
    if (!isTip && !isYoungLateral && !isBrachySpur) continue;
    // (Limbs that are bare up to where the leaves begin have no spurs on their old wood just over it either.)
    if (dna.leafFloor && skY[j] < (leavesFrom(dna, arena.seed, skX[j], skZ[j]) + (isTip ? 0 : 0.05)) * maxSkY) continue;
    let effMinSky = isBrachySpur ? brachySkyMin : minSkyCut;
    if (dna.undersideLift >= 0.55 && (dna.clearStemFraction ?? 0) >= 0.16 && dna.basitony < 0.35 && skY[j] < 0.72 * (dna.clearStemFraction ?? 0) * maxSkY) {
      continue;
    }
    if (dna.undersideLift > 0.145 && dna.basitony < 0.45) {
      const ulRamp = smoothstep01((dna.undersideLift - 0.12) / 0.36);
      if (skY[j] < rawCrownBase + (0.26 + 0.26 * ulRamp) * (maxSkY - rawCrownBase)) {
        const rHoriz = len2(skX[j], skZ[j]);
        if (rHoriz < (0.30 + 0.40 * ulRamp) * rawMaxR) {
          effMinSky = Math.max(effMinSky, 0.36 + 0.42 * ulRamp);
        }
      }
    }
    if (!isTip && !isCurtainSeg && sky < effMinSky) continue;

    if (isTip) {
      const nearTips = useTipHash ? countNearbyTips(j) : 3;
      const crossProx = measureCrossLimbProx(skX[j], skY[j], skZ[j], skL[j]);
      const crowdOpen = clamp(1 - nearTips / 4, 0, 1);
      const territoryBoost =
        dna.apicalDominance < 0.72 && !isExcurrentWhorled && sky > 0.28
          ? 1 + (0.12 + 0.13 * crowdOpen) * clamp((sky - 0.24) / 0.54, 0, 1)
          : 1.0;
      const cleftTrim = 1 - 0.20 * crossProx * dna.subCrownClumping;
      const tipShyProx = boughProxInfo(skX[j], skY[j], skZ[j], exDir0[0], exDir0[1], exDir0[2], 0.45 * effReachScale, skL[j]);
      const tipShyAx = boughOut[0], tipShyAz = boughOut[1];
      const shyScale = shy > 0 ? 1 - 0.32 * shy * tipShyProx : 1;
      const airScale = air > 0 && isCurtainSeg ? 1 - 0.24 * air : 1;
      const filScale = microTier === 1 ? 0.86 : microTier >= 2 ? 0.74 : 1;
      const maxTipScale = lobeDens > 0 ? mix(1.74, 1.52, lobeDens) : 1.74;
      const minTipScale = lobeDens > 0 ? mix(0.22, 0.45, lobeDens) : 0.22;
      const mainScale = clamp(
        (0.92 + 0.36 * sky) * (0.9 + 0.2 * rng.next()) * sprayScaleBias * effReachScale * territoryBoost * cleftTrim * shyScale * airScale * filScale,
        minTipScale,
        maxTipScale,
      );
      let tipDx = exDir0[0], tipDy = exDir0[1], tipDz = exDir0[2];
      if (shy > 0 && tipShyProx > 0.20) {
        const aLen = len2(tipShyAx, tipShyAz);
        if (aLen > 1e-6) {
          const push = 0.28 * shy * tipShyProx / aLen;
          normInto(tipDx + tipShyAx * push, tipDy, tipDz + tipShyAz * push, exDir2);
          tipDx = exDir2[0]; tipDy = exDir2[1]; tipDz = exDir2[2];
        }
      }
      const arch = dna.boughArch ?? 0;
      if (arch > 0.35 && dna.curtainLength > 0.35 && skO[j] >= 2) {
        const w = clamp((arch - 0.35) * 1.4, 0, 0.88);
        const targetDy = -0.60 - 0.30 * arch;
        normInto(tipDx * (1 - 0.25 * w), tipDy + (targetDy - tipDy) * w, tipDz * (1 - 0.25 * w), exDir2);
        tipDx = exDir2[0]; tipDy = exDir2[1]; tipDz = exDir2[2];
      }
      pushRawTwig(j, skX[j], skY[j], skZ[j], tipDx, tipDy, tipDz, sky, mainScale, skR[j], rng.next(), 2);
      const inLongCurtain = dna.curtainLength > 1.05 && skO[j] >= dna.curtainOrder;
      if (allowSubSprays && !inLongCurtain && effReachScale > (lobeDens > 0 ? 0.22 : 0.34) && (!microTier || sky > 0.36)) {
        const subCount = microTier
          ? (lobeDens > 0.45 && sky > 0.34 ? 2 : 1)
          : (sky > 0.34 && !(crossProx > 0.55 && dna.subCrownClumping > 0.45) ? (lobeDens > 0.45 && sky > 0.34 ? 3 : 2) : 1);
        const trimCut = Math.max(0.20, 0.58 - 0.38 * shy);
        for (let sIdx = 0; sIdx < subCount; sIdx++) {
          const calcSubDir = (tuck: number) => {
            if (isPlagioShelf || dna.apicalDominance < 0.72) {
              const hl = len2(exDir0[0], exDir0[2]);
              const hx = hl > 1e-4 ? -exDir0[2] / hl : 1;
              const hz = hl > 1e-4 ? exDir0[0] / hl : 0;
              const sideSign = sIdx === 0 ? 1 : sIdx === 1 ? -1 : (j & 1 ? 1 : -1);
              const splay = ((isPlagioShelf ? 0.68 : 0.78) + rng.range(-0.10, 0.12)) * sideSign * tuck * (sIdx === 2 ? 0.48 : 1);
              const cs = Math.cos(splay);
              const ss = Math.sin(splay);
              const dySub = isPlagioShelf ? exDir0[1] * 0.65 - 0.08 * dna.sprayHang : exDir0[1] * 0.78 + rng.range(-0.08, 0.14) + (sIdx === 2 ? 0.22 : 0);
              normInto(exDir0[0] * cs + hx * ss, dySub, exDir0[2] * cs + hz * ss, exDir1);
            } else {
              const azOff = wAz[j] + (sIdx === 0 ? 2.1 : sIdx === 1 ? -2.1 : 0.4) * tuck + rng.range(-0.35, 0.35) * tuck;
              coneDirInto(exDir0[0], exDir0[1], exDir0[2], (40 + rng.range(-8, 16)) * tuck * DEG, azOff, exDir1);
            }
          };
          calcSubDir(1);
          const back = p >= 0 ? 0.14 + 0.18 * rng.next() : 0;
          const sx = p >= 0 ? skX[j] + (skX[p] - skX[j]) * back : skX[j];
          const sy = p >= 0 ? skY[j] + (skY[p] - skY[j]) * back : skY[j];
          const sz = p >= 0 ? skZ[j] + (skZ[p] - skZ[j]) * back : skZ[j];
          const subScale = clamp(mainScale * rng.range(0.74, 0.94), lobeDens > 0 ? mix(0.20, 0.40, lobeDens) : 0.20, lobeDens > 0 ? mix(1.56, 1.40, lobeDens) : 1.56);
          if (shy > 0 && arena.shyStats) {
            arena.shyStats.sprayChecks++;
            if (boughProxExceeds(sx, sy, sz, exDir1[0], exDir1[1], exDir1[2], subScale * 0.6, skL[j], trimCut)) {
              calcSubDir(0.42);
              if (boughProxExceeds(sx, sy, sz, exDir1[0], exDir1[1], exDir1[2], subScale * 0.6, skL[j], trimCut)) {
                arena.shyStats.sprayTrimmed++;
                continue;
              }
            }
          }
          pushRawTwig(j, sx, sy, sz, exDir1[0], exDir1[1], exDir1[2], sky, subScale, skR[j] * 0.85, rng.next(), 0);
        }
      } else if (inLongCurtain && air < 0.35 && dna.foliageDensity >= 1.0 && sky > 0.32) {
        const offAng = wAz[j] + rng.range(-1.2, 1.2);
        pushRawTwig(
          j,
          skX[j] + Math.cos(offAng) * 0.24,
          skY[j] + 0.14,
          skZ[j] + Math.sin(offAng) * 0.24,
          exDir0[0],
          exDir0[1],
          exDir0[2],
          sky,
          clamp(mainScale * rng.range(0.84, 1.02), 0.22, 1.38),
          skR[j] * 0.85,
          rng.next(),
          0,
        );
      }
    } else if (isYoungLateral) {
      if (isPlagioShelf && !isCurtainSeg) {
        const hl = len2(exDir0[0], exDir0[2]);
        const hx = hl > 1e-4 ? -exDir0[2] / hl : 1;
        const hz = hl > 1e-4 ? exDir0[0] / hl : 0;
        const sideSign = (j & 1) === 0 ? 1 : -1;
        const splay = (0.76 + rng.range(-0.12, 0.14)) * sideSign;
        const cs = Math.cos(splay);
        const ss = Math.sin(splay);
        normInto(exDir0[0] * cs + hx * ss, exDir0[1] * 0.65 - 0.10 * dna.sprayHang, exDir0[2] * cs + hz * ss, exDir1);
      } else {
        const spreadDeg = isCurtainSeg ? (dna.curtainLength > 1.2 ? 8 + rng.range(-4, 6) : 20 + rng.range(-6, 8)) : 44 + rng.range(-10, 16);
        coneDirInto(exDir0[0], exDir0[1], exDir0[2], spreadDeg * DEG, wAz[j], exDir1);
      }
      const nearTips = useTipHash ? countNearbyTips(j) : 3;
      const crossProx = measureCrossLimbProx(skX[j], skY[j], skZ[j], skL[j]);
      const territoryBoost =
        dna.apicalDominance < 0.72 && !isExcurrentWhorled && sky > 0.28
          ? 1 + (0.10 + 0.10 * clamp(1 - nearTips / 4, 0, 1))
          : 1.0;
      const cleftTrim = 1 - 0.16 * crossProx * dna.subCrownClumping;
      const airLatScale = air > 0 && isCurtainSeg ? 1 - 0.30 * air : 1;
      const maxLatScale = lobeDens > 0 ? mix(1.52, 1.38, lobeDens) : 1.52;
      const scale = clamp((0.84 + 0.34 * sky) * (0.86 + 0.22 * rng.next()) * sprayScaleBias * effReachScale * territoryBoost * cleftTrim * airLatScale, lobeDens > 0 ? mix(0.20, 0.40, lobeDens) : 0.20, maxLatScale);
      if (shy > 0 && arena.shyStats && !onPendant) {
        arena.shyStats.sprayChecks++;
        const latCut = Math.max(0.22, 0.62 - 0.38 * shy);
        const latProx = boughProxInfo(skX[j], skY[j], skZ[j], exDir1[0], exDir1[1], exDir1[2], scale * 0.6, skL[j]);
        if (latProx > latCut) {
          const aLen = len2(boughOut[0], boughOut[1]);
          if (aLen > 1e-6) {
            normInto(exDir1[0] + (boughOut[0] / aLen) * 0.5, exDir1[1], exDir1[2] + (boughOut[1] / aLen) * 0.5, exDir1);
          }
          if (boughProxExceeds(skX[j], skY[j], skZ[j], exDir1[0], exDir1[1], exDir1[2], scale * 0.6, skL[j], latCut)) {
            arena.shyStats.sprayTrimmed++;
            continue;
          }
        }
      }
      pushRawTwig(j, skX[j], skY[j], skZ[j], exDir1[0], exDir1[1], exDir1[2], sky, scale, skR[j], rng.next(), 1);
    } else {
      // Spaced sunlit 2-4-year brachyblast short-shoot sprays along older Order 1-4 wood
      if (hasNearbyBrachy(skX[j], skY[j], skZ[j], brachySpacing)) continue;
      if (useTipHash && enableBrachy) {
        const h = hashCoord(Math.floor(skX[j] * invBrachyCell), Math.floor(skY[j] * invBrachyCell), Math.floor(skZ[j] * invBrachyCell));
        brachyNext[j] = brachyBucket[h];
        brachyBucket[h] = j;
      }
      const nearTips = useTipHash ? countNearbyTips(j) : 3;
      const crowdOpen = clamp(1 - nearTips / 4, 0, 1);
      const ageFade = clamp(1.06 - 0.09 * wAge[j], 0.72, 1.0);
      const territoryBoost = 1 + (0.08 + 0.12 * crowdOpen) * clamp((sky - 0.24) / 0.54, 0, 1);
      const spurCount = sky > 0.36 && nearTips <= 2 ? 2 : 1;
      for (let sp = 0; sp < spurCount; sp++) {
        const sideSign = spurCount === 2 ? (sp === 0 ? 0 : 1) : (j & 1);
        const flankAz = (sideSign === 0 ? -0.34 : Math.PI + 0.34) + rng.range(-0.22, 0.22);
        coneDirInto(exDir0[0], exDir0[1], exDir0[2], (46 + rng.range(-8, 12)) * DEG, flankAz, exDir1);
        const scale = clamp((0.82 + 0.30 * sky) * ageFade * sprayScaleBias * effReachScale * territoryBoost, lobeDens > 0 ? mix(0.22, 0.40, lobeDens) : 0.22, lobeDens > 0 ? mix(1.52, 1.38, lobeDens) : 1.52);
        pushRawTwig(j, skX[j], skY[j], skZ[j], exDir1[0], exDir1[1], exDir1[2], sky, scale, skR[j] * 0.80, rng.next(), 1);
      }
    }
  }
  return { rwLen, lobeDens, isExcurrentWhorled, useTipHash, maxSkY };
}

/** Phase 4 of `extractCambiumTree`: select final twigs, orient sprays, measure crown extents, and compute lobe bent normals. */
function buildFinalTwigs(
  dna: CambiumDna,
  origin: readonly [number, number, number],
  grid: SkyGrid,
  n: number,
  flushStart: number,
  rwLen: number,
  curtain: boolean,
  air: number,
  shootScale: number,
  lobeDens: number,
  isExcurrentWhorled: boolean,
  useTipHash: boolean,
  deferLobes: boolean,
  skX: Float32Array,
  skY: Float32Array,
  skZ: Float32Array,
  skR: Float32Array,
  skP: Int32Array,
  skO: Uint8Array,
  skL: Int32Array,
  nodeEthylene: Float32Array,
  nodeSunVis4: Float32Array,
  pendant: Uint8Array | undefined,
  maxOldY: number,
  maxSkY: number,
  rise: (x: number, z: number) => number,
) {
  const limbMaxReach = exLimbReach;
  // Cap extreme twig counts cleanly by continuous `foliageDensity` while guaranteeing every terminal tip stays clothed
  const baseMaxTwigs = Math.round(clamp(1850 + 3100 * dna.foliageDensity, 2100, 6400));
  const lobeMaxTwigs = lobeDens > 0 ? Math.round(mix(baseMaxTwigs, clamp(3800 + 3800 * dna.foliageDensity, 4000, 9600), lobeDens)) : baseMaxTwigs;
  const rawMaxTwigs = lobeMaxTwigs;
  const maxTwigs = curtain && air > 0 ? Math.round(rawMaxTwigs * (1 - 0.24 * air)) : rawMaxTwigs;
  let selIdx: Int32Array | null = null;
  const cohesion = curtain ? 0 : clamp(dna.shootCohesion || 0, 0, 1);
  const sprays = {
    x: rwX, y: rwY, z: rwZ, dx: rwDx, dy: rwDy, dz: rwDz, scale: rwScale, sky: rwSky, priority: rwPrio,
  };
  if (n > flushStart && rwLen) {
    let established = rwLen;
    while (established && rwSkIdx[established - 1] >= flushStart) established--;
    // (What hangs from the limbs has its own light: it takes none of the room there is for the others.)
    let own = rwLen;
    while (own && pendant?.[rwSkIdx[own - 1]]) own--;
    selIdx = competeForLight(sprays, own, established, maxTwigs);
    // (Where there is room for fewer of those than hang, they are fewer all over the tree: the last were cut off, and a whole limb was bare.)
    if (own < rwLen) {
      const room = Math.min(maxTwigs - selIdx.length, rwLen - own), each = (rwLen - own) / Math.max(1, room);
      selIdx = Int32Array.from({ length: selIdx.length + room }, (_, i) => (i < selIdx!.length ? selIdx![i] : own + Math.floor((i - selIdx!.length) * each)));
    }
  } else if (rwLen > maxTwigs) {
    const hasCurtain = dna.curtainLength > 0.35;
    const scores = new Float64Array(rwLen);
    const idxs = new Int32Array(rwLen);
    const buckets = new Int32Array(128);
    for (let k = 0; k < rwLen; k++) {
      const si = rwSkIdx[k];
      const isCurt = hasCurtain && skO[si] >= dna.curtainOrder ? 8 : 0;
      const prio = rwPrio[k] * 6;
      const strat = (((k * 2654435761) >>> 0) / 4294967296) * 0.45;
      const sc = prio + isCurt + rwSky[k] * 0.55 + strat;
      scores[k] = sc;
      const b = Math.min(127, Math.max(0, 127 - ((sc * 6) | 0)));
      buckets[b]++;
    }
    let acc = 0;
    for (let b = 0; b < 128; b++) {
      const c = buckets[b];
      buckets[b] = acc;
      acc += c;
    }
    for (let k = 0; k < rwLen; k++) {
      const b = Math.min(127, Math.max(0, 127 - ((scores[k] * 6) | 0)));
      idxs[buckets[b]++] = k;
    }
    selIdx = idxs;
  }

  if (rwLen && dna.weeps !== undefined) {
    const all = selIdx ?? Int32Array.from({ length: rwLen }, (_, i) => i);
    selIdx = inCompany(sprays, all.subarray(0, Math.min(maxTwigs, all.length)), LONE_WITHIN * maxSkY);
  }
  const tc = selIdx ? Math.min(maxTwigs, selIdx.length) : rwLen;
  const targets = cohesion && tc ? shootTargets(dna, origin, grid, sprays, rwSkIdx, skO, tc, selIdx) : null;
  const twigs: CambiumTwigs = {
    count: tc,
    x: new Float32Array(tc),
    y: new Float32Array(tc),
    z: new Float32Array(tc),
    dx: new Float32Array(tc),
    dy: new Float32Array(tc),
    dz: new Float32Array(tc),
    ux: new Float32Array(tc),
    uy: new Float32Array(tc),
    uz: new Float32Array(tc),
    scale: new Float32Array(tc),
    baseRadius: new Float32Array(tc),
    sky: new Float32Array(tc),
    limbX: new Float32Array(tc),
    limbY: new Float32Array(tc),
    limbZ: new Float32Array(tc),
    seedVar: new Float32Array(tc),
    nodeIndex: new Int32Array(tc),
    sunVis4: nodeSunVis4.length >= n * 4 ? new Float32Array(tc * 4) : new Float32Array(0),
    lobeNx: new Float32Array(tc),
    lobeNy: new Float32Array(tc),
    lobeNz: new Float32Array(tc),
    crownShell: new Float32Array(tc),
    ethylene: new Float32Array(tc),
  };

  // A stool's shoots go on the way their wood grows; a tree's boughs hold theirs nearly level.
  const stool = (dna.stoolShoots ?? 0) > 0 && dna.basitony > 0.65;
  // A bough's sprays by the age of the wood that bears them (`sprayTaper`), read from how far along its limb each
  // is borne, from the stem to the limb's farthest wood.
  const sprayTaper = isExcurrentWhorled ? clamp(dna.sprayTaper ?? 0, 0, 1) : 0;
  const alongLimb = (i: number): number => {
    const limb = skL[i], reach = limbMaxReach[limb];
    return reach > 0 ? len3(skX[i] - skX[limb], skY[i] - skY[limb], skZ[i] - skZ[limb]) / reach : 0;
  };
  // (Under a crown much wider than deep the limbs lie flatter, and what is on them rises less: it made the top flat.)
  const youngRise = YOUNG_RISE * clamp((90 - dna.lowerLimbAngleDeg) / 40, 0.3, 1), stray = (v: number, by: number): number => (v * 997 * by) % 1;
  for (let k = 0; k < tc; k++) {
    const src = selIdx ? selIdx[k] : k;
    const twSkIdx = rwSkIdx[src];
    const twX = rwX[src];
    const twY = rwY[src];
    const twZ = rwZ[src];
    const twDx = rwDx[src];
    const twDy = rwDy[src];
    const twDz = rwDz[src];
    const twSky = rwSky[src];
    const twScale = rwScale[src];
    const twR = rwR[src];
    const twVar = rwVar[src];

    twigs.x[k] = twX;
    twigs.y[k] = twY;
    twigs.z[k] = twZ;
    const onPendant = pendant?.[twSkIdx] === 1;
    const isCurtainTwig = !onPendant && dna.curtainLength > 0.3 && (skO[twSkIdx] >= dna.curtainOrder || (skO[twSkIdx] === 0 && dna.sprayHang >= 0.65));
    // (A leader that ends in a spire stands, however its side shoots' sprays hang: see YOUNG_TWIG_OF_BOUGH.)
    const isLeaderTip = skO[twSkIdx] === 0 && dna.apicalDominance >= 0.65 && (dna.sprayHang < 0.55 || hasSpireTop(dna));
    const hang = isLeaderTip ? 0 : isCurtainTwig ? dna.sprayHang : dna.sprayHang * 0.62;
    const droopWeight = isCurtainTwig ? 0.35 + 0.55 * dna.leafDroop : 0.25;
    const pitch = isLeaderTip
      ? 0.35
      : isCurtainTwig || hang > 0.45
        ? -0.72 * Math.max(0.30, hang) * droopWeight
        : isExcurrentWhorled
          ? 0.12
          : 0.08 * (1 - dna.leafDroop);
    let outDx = twDx;
    let outDz = twDz;
    // (Of a tree that comes to weep the outer sprays nod first, one by one; the others still go on the way their wood grows.)
    const aged = dna.weeps !== undefined && !onPendant, nods = aged && twVar < Math.min(1, dna.weeps!) * (0.4 + 0.8 * alongLimb(twSkIdx));
    if (!isCurtainTwig && !onPendant && (!aged || nods) && !isLeaderTip && !isExcurrentWhorled && !stool) {
      const rRad = len2(twX, twZ);
      if (rRad > 0.25) {
        outDx = twDx * 0.65 + (twX / rRad) * 0.35;
        outDz = twDz * 0.65 + (twZ / rRad) * 0.35;
      }
    }
    if (aged && !isLeaderTip) {
      outDx += SPRAY_STRAYS * (stray(twVar, 3) - 0.5);
      outDz += SPRAY_STRAYS * (stray(twVar, 5) - 0.5);
    }
    const plumb =
      isCurtainTwig && !isLeaderTip
        ? smoothstep01((dna.sprayHang - 0.55) / 0.38) * smoothstep01((dna.curtainLength - 0.5) / 0.9) * smoothstep01((dna.leafDroop - 0.35) / 0.45)
        : 0;
    const hangPlumbMax = dna.sprayHang >= 0.80 && dna.leafDroop >= 0.78 ? 0.94 : 0.84;
    const hangPlumb =
      (dna.foliageLobeDensity ?? 0) > 0 && dna.leafDroop >= 0.40 && dna.sprayHang >= 0.40 && !isLeaderTip
        ? clamp((dna.foliageLobeDensity ?? 0) * smoothstep01((dna.sprayHang - 0.35) / 0.50) * (0.42 + 0.48 * dna.leafDroop), 0, hangPlumbMax)
        : 0;
    const effPlumb = Math.max(plumb, hangPlumb);
    const dyAdj = isLeaderTip
      // (The end of a leader that nods bears its sprays on along itself.)
      ? dna.leaderNod && twDy < 0.75 ? twDy : Math.max(0.75, twDy + pitch)
      : isCurtainTwig || hang > 0.45
        ? hang > 0.50
          ? Math.min(-0.12, twDy * 0.45 + pitch)
          : twDy + pitch
        : stool || onPendant
          ? twDy
        : aged
          ? nods ? twDy * 0.3 - 0.45 : twDy + youngRise * mix(YOUNG_NODS, 1, stray(twVar, 13)) + 0.5 * SPRAY_STRAYS * (stray(twVar, 7) - 0.5)
        : dna.apicalDominance < 0.68 && !isExcurrentWhorled
          ? twDy * 0.26 + 0.06 * (1 - dna.leafDroop)
          : sprayTaper > 0
            // The young shoots at a bough's end lie nearly level; the older sprays behind them hang.
            ? twDy * mix(1, TIP_SPRAY_RISE, sprayTaper) + mix(pitch, TIP_SPRAY_PITCH, sprayTaper)
              - OLD_SPRAY_HANG * sprayTaper * dna.sprayHang * (1 - smoothstep01((alongLimb(twSkIdx) - OLD_SPRAYS_TO) / (1 - OLD_SPRAYS_TO)))
            : twDy + pitch;
    const rawLen = len3(outDx, dyAdj, outDz);
    const raw0 = rawLen > 1e-9 ? outDx / rawLen : 0;
    const raw1 = rawLen > 1e-9 ? dyAdj / rawLen : 1;
    const raw2 = rawLen > 1e-9 ? outDz / rawLen : 0;
    let dxv = raw0;
    let dyv = raw1;
    let dzv = raw2;
    if (effPlumb > 0.01) {
      const pLat = dna.sprayHang >= 0.80 && dna.leafDroop >= 0.78 ? 0.10 : 0.18;
      const p0 = outDx * pLat;
      const p1 = -0.98;
      const p2 = outDz * pLat;
      const pLen = len3(p0, p1, p2);
      const pn0 = pLen > 1e-9 ? p0 / pLen : 0;
      const pn1 = pLen > 1e-9 ? p1 / pLen : 1;
      const pn2 = pLen > 1e-9 ? p2 / pLen : 0;
      const mx = raw0 * (1 - effPlumb) + pn0 * effPlumb;
      const my = raw1 * (1 - effPlumb) + pn1 * effPlumb;
      const mz = raw2 * (1 - effPlumb) + pn2 * effPlumb;
      const mLen = len3(mx, my, mz);
      if (mLen > 1e-9) {
        dxv = mx / mLen;
        dyv = my / mLen;
        dzv = mz / mLen;
      } else {
        dxv = 0;
        dyv = 1;
        dzv = 0;
      }
    }
    if (targets && skO[twSkIdx] && !isCurtainTwig) {
      const ax = dxv + cohesion * targets[3*k];
      const ay = dyv + cohesion * targets[3*k+1];
      const az = dzv + cohesion * targets[3*k+2];
      const len = len3(ax, ay, az);
      if (len > 1e-5) { dxv = ax / len; dyv = ay / len; dzv = az / len; }
    }
    if (stool) {
      // (Its lowest shoots lie along the ground, and do not dig into it.)
      const down = Math.max(-0.9, (0.03 - twY) / (0.75 * twScale)), flat = len2(dxv, dzv), out = len2(twX, twZ);
      if (dyv < down) {
        const run = Math.sqrt(1 - Math.min(0.81, down * down)), [ax, az, l] = flat > 0.05 ? [dxv, dzv, flat] : out > 1e-3 ? [twX, twZ, out] : [1, 0, 1];
        dyv = clamp(down, -0.9, 0.9);
        dxv = ax / l * run;
        dzv = az / l * run;
      }
    }
    twigs.dx[k] = dxv;
    twigs.dy[k] = dyv;
    twigs.dz[k] = dzv;

    const sxRaw = dzv;
    const szRaw = -dxv;
    const sLen = len2(sxRaw, szRaw);
    const side0 = sLen > 1e-9 ? sxRaw / sLen : 0;
    const side1 = sLen > 1e-9 ? 0 : 1;
    const side2 = sLen > 1e-9 ? szRaw / sLen : 0;
    const uxRaw = dyv * side2 - dzv * side1;
    const uyRaw = dzv * side0 - dxv * side2;
    const uzRaw = dxv * side1 - dyv * side0;
    const uLen = len3(uxRaw, uyRaw, uzRaw);
    twigs.ux[k] = uLen > 1e-9 ? uxRaw / uLen : 0;
    twigs.uy[k] = uLen > 1e-9 ? uyRaw / uLen : 1;
    twigs.uz[k] = uLen > 1e-9 ? uzRaw / uLen : 0;
    if (dna.weeps !== undefined) {
      // (A birch's twigs lie every way round their shoot. All of them level, each was seen on edge from the side: a comb.)
      const roll = SPRAY_ROLLS * (2 * stray(twVar, 11) - 1), c = Math.cos(roll), s = Math.sin(roll);
      twigs.ux[k] = c * twigs.ux[k] + s * side0;
      twigs.uy[k] = c * twigs.uy[k] + s * side1;
      twigs.uz[k] = c * twigs.uz[k] + s * side2;
    }

    let finalScale = twScale;
    // (A leaf is as large on a young tree, and its twigs are short: a long spray on one is a branch of its own. What hangs from an old one is thin as well.)
    if (dna.weeps !== undefined) finalScale *= onPendant ? PENDANT_SPRAY : agedSpray(maxOldY);
    if ((dna.curtainLength > 1.0 || dna.weeps) && dyv < -0.55) {
      const maxHangScale = Math.max(0.22, (twY - rise(twX, twZ) - 0.62) / Math.max(0.35, -dyv * 1.52));
      if (finalScale > maxHangScale) finalScale = maxHangScale;
    }
    const twEth = nodeEthylene[twSkIdx];
    finalScale *= 1 - 0.48 * twEth;
    // A bough ends in a year's short shoots: its sprays shorten over its outer third.
    if (sprayTaper > 0 && skO[twSkIdx] > 0) {
      finalScale *= mix(1, TIP_SPRAY_SIZE, sprayTaper * smoothstep01((alongLimb(twSkIdx) - TIP_SPRAYS_FROM) / (1 - TIP_SPRAYS_FROM)));
    }
    twigs.scale[k] = finalScale * shootScale;
    twigs.baseRadius[k] = twR;
    twigs.sky[k] = twSky;
    twigs.ethylene[k] = twEth;
    const lNode = skL[twSkIdx];
    twigs.limbX[k] = skX[lNode];
    twigs.limbY[k] = skY[lNode];
    twigs.limbZ[k] = skZ[lNode];
    twigs.seedVar[k] = twVar;
    twigs.nodeIndex[k] = twSkIdx;

    if (nodeSunVis4.length >= n * 4) {
      const n4 = twSkIdx * 4;
      const t4 = k * 4;
      twigs.sunVis4[t4] = nodeSunVis4[n4];
      twigs.sunVis4[t4 + 1] = nodeSunVis4[n4 + 1];
      twigs.sunVis4[t4 + 2] = nodeSunVis4[n4 + 2];
      twigs.sunVis4[t4 + 3] = nodeSunVis4[n4 + 3];
    }
  }

  // Measure emergent height, crownRadius, crownBase, trunkRadius
  let height = 0.2;
  let crownRadius = 0.2;
  let crownBase = Infinity;
  for (let i = 0; i < n; i++) {
    if (skY[i] > height) height = skY[i];
    const r = Math.hypot(skX[i], skZ[i]);
    if (r > crownRadius) crownRadius = r;
  }
  for (let k = 0; k < tc; k++) {
    if (twigs.y[k] < crownBase) crownBase = twigs.y[k];
    if (twigs.y[k] + 0.25 > height) height = twigs.y[k] + 0.25;
    const r = len2(twigs.x[k], twigs.z[k]) + 0.25;
    if (r > crownRadius) crownRadius = r;
  }
  if (!Number.isFinite(crownBase) || crownBase >= height) crownBase = height * 0.2;

  if (!curtain && dna.innerShootReduction) {
    reduceInnerShoots(twigs, skO, crownBase, height, crownRadius, dna.innerShootReduction);
  }
  if (!curtain && dna.shootGapResponse) {
    spreadShoots(twigs, skO, crownBase, height, crownRadius, dna.shootGapResponse, dna.sprayHang);
  }

  // Compute sub-crown lobe bent normals & outer-shell weighting for volumetric multi-scatter shading & module clefts
  if (tc > 0 && !deferLobes) {
    const lobeId = exLobeId;
    const lobeOrder2MinR = lobeDens > 0 ? mix(0.016, 0.007, lobeDens) : 0.016;
    const lobeOrder3MinR = lobeDens > 0 ? 0.005 : 99;
    const minLobeCount = lobeDens > 0 ? 6 : 10;
    lobeId[0] = 0;
    for (let j = 1; j < n; j++) {
      const p = skP[j];
      if (skO[j] <= 1) {
        lobeId[j] = skL[j];
      } else if (skO[j] === 2) {
        lobeId[j] = p >= 0 && skO[p] === 2 ? lobeId[p] : p >= 0 && skO[p] === 1 && skR[j] >= lobeOrder2MinR ? j : skL[j];
      } else if (lobeDens > 0 && skO[j] === 3) {
        lobeId[j] = p >= 0 && skO[p] === 3 ? lobeId[p] : p >= 0 && skO[p] === 2 && skR[j] >= lobeOrder3MinR ? j : lobeId[p];
      } else {
        lobeId[j] = p >= 0 ? lobeId[p] : skL[j];
      }
    }
    const sumX = exSumX;
    const sumY = exSumY;
    const sumZ = exSumZ;
    const sumC = exSumC;
    sumC.fill(0, 0, n);
    for (let k = 0; k < tc; k++) {
      sumC[lobeId[twigs.nodeIndex[k]]]++;
    }
    sumX.fill(0, 0, n);
    sumY.fill(0, 0, n);
    sumZ.fill(0, 0, n);
    for (let k = 0; k < tc; k++) {
      const skIdx = twigs.nodeIndex[k];
      let lid = lobeId[skIdx];
      if (sumC[lid] < minLobeCount) {
        lid = skL[skIdx];
        lobeId[skIdx] = lid;
      }
      sumX[lid] += twigs.x[k];
      sumY[lid] += twigs.y[k];
      sumZ[lid] += twigs.z[k];
    }
    sumC.fill(0, 0, n);
    for (let k = 0; k < tc; k++) {
      sumC[lobeId[twigs.nodeIndex[k]]]++;
    }
    const crownMidY = 0.5 * (crownBase + height);
    const rawClumpW = clamp(0.50 + 0.45 * dna.subCrownClumping, 0.42, 0.88);
    const clumpW = lobeDens > 0 ? mix(rawClumpW, clamp(0.68 + 0.22 * lobeDens, 0.65, 0.90), lobeDens) : rawClumpW;
    for (let k = 0; k < tc; k++) {
      const skIdx = twigs.nodeIndex[k];
      const lid = lobeId[skIdx];
      const cnt = Math.max(1, sumC[lid]);
      const cx = sumX[lid] / cnt;
      const cy = sumY[lid] / cnt;
      const cz = sumZ[lid] / cnt;
      const sx0 = twigs.x[k] - cx;
      const sy0 = (twigs.y[k] - cy) * 1.05 + 0.16;
      const sz0 = twigs.z[k] - cz;
      const sL0 = len3(sx0, sy0, sz0);
      const sub0 = sL0 > 1e-9 ? sx0 / sL0 : 0;
      const sub1 = sL0 > 1e-9 ? sy0 / sL0 : 1;
      const sub2 = sL0 > 1e-9 ? sz0 / sL0 : 0;

      const mx0 = twigs.x[k];
      const my0 = (twigs.y[k] - crownMidY) * 0.92 + 0.26;
      const mz0 = twigs.z[k];
      const mL0 = len3(mx0, my0, mz0);
      const mac0 = mL0 > 1e-9 ? mx0 / mL0 : 0;
      const mac1 = mL0 > 1e-9 ? my0 / mL0 : 1;
      const mac2 = mL0 > 1e-9 ? mz0 / mL0 : 0;

      const lx = sub0 * clumpW + mac0 * (1 - clumpW);
      const ly = sub1 * clumpW + mac1 * (1 - clumpW);
      const lz = sub2 * clumpW + mac2 * (1 - clumpW);
      const lLen = len3(lx, ly, lz);
      twigs.lobeNx[k] = lLen > 1e-9 ? lx / lLen : 0;
      twigs.lobeNy[k] = lLen > 1e-9 ? ly / lLen : 1;
      twigs.lobeNz[k] = lLen > 1e-9 ? lz / lLen : 0;
      const cleftProx = measureCrossLimbProxAt(twigs.x[k], twigs.y[k], twigs.z[k], skL[skIdx], skX, skY, skZ, skL, dna, useTipHash);
      const skyAtten = twigs.sky[k] * (1 - 0.34 * cleftProx * dna.subCrownClumping);
      twigs.sky[k] = skyAtten;
      twigs.crownShell[k] = clamp((0.35 + 0.65 * skyAtten) * (1 - 0.42 * cleftProx * dna.subCrownClumping), 0, 1);
    }
  }

  const bh = Math.min(1.3, 0.1 * height);
  let trunkRadius = skR[0];
  for (let i = 1; i < n; i++) {
    if (skO[i] === 0 && skY[i] >= bh) {
      trunkRadius = skR[i];
      break;
    }
  }
  return { twigs, height, crownBase, crownRadius, trunkRadius };
}

const deferredLightMeta = new WeakMap<CambiumTree, { oldN: number; flushStart: number }>();
const EMPTY_LIGHT_VOLUME: CambiumLightVolume = {
  data: new Uint8Array(0),
  atlasWidth: 0,
  atlasHeight: 0,
  nx: 0,
  ny: 0,
  nz: 0,
  min: [0, 0, 0],
  size: [0, 0, 0],
};

function extractCambiumTree(
  arena: TreeArena,
  grid: SkyGrid,
  years: number,
  growMs: number,
  computeShadows = true,
  computeLightVolume = computeShadows,
  /** The crown base that is asked for, as a share of the tree's height: where a weeping crown's curtain ends. */
  hem?: number,
  deferLobes = false,
  deferLight = false,
): CambiumTree {
  const { count, dna, origin } = arena;
  const { oldN, maxCap, capacity, extraBudget, curtain, branching, scaffold, dorsal, filigree, air, filigreeBudget, recruit } =
    compactArenaToWork(arena, years);
  const { n, flushStart, shootScale, shy, filigreeMicro, rng, pendant, maxOldY } = extractPostWood(
    arena, grid, years, oldN, maxCap, capacity, extraBudget, curtain, branching, scaffold, dorsal, filigree, air, filigreeBudget, recruit, hem,
  );
  const remap = exRemap;
  const skX = wX.slice(0, n);
  const skY = wY.slice(0, n);
  const skZ = wZ.slice(0, n);
  const skR = wR.slice(0, n);
  // Fine bud eligibility and occupancy above use the same reserved sizes as
  // the growth simulation. Publish the rings only after those decisions.
  // Preserve any extra support added by the terminal fork pass. The usual
  // parent sweep below also carries the largest new twig through its union.
  if (arena.supportRadius) {
    for (let i = 0; i < count; i++) {
      const j = remap[i], r = arena.supportRadius[i];
      if (j >= 0 && r > 0 && skR[j] === Math.fround(arena.radius[i])) skR[j] = r;
    }
  }
  const skP = wP.slice(0, n);
  const skO = wO.slice(0, n);
  const skL = wL.slice(0, n);
  const skA = wA.slice(0, n);
  const nodeState = wState.slice(0, n);
  const nodePlanned = new Uint8Array(n);
  for (let i = 0; i < count; i++) if (remap[i] >= 0 && arena.isPlannedLimb(i)) nodePlanned[remap[i]] = 1;
  const nodeEthylene = wEth.slice(0, n);
  const skKids = wKids.slice(0, n);

  // Apply modest basal root-collar swell once on primary trunk near ground (mesh.ts adds buttress flutes separately)
  if (n > 0) {
    const baseR = skR[0];
    const flareH = clamp(0.16 + 0.48 * baseR, 0.16, 0.44);
    const rootWindBoost = 0.28 * dna.thigmoThickening * arena.mechEthylene[0];
    for (let j = 0; j < n; j++) {
      if (skO[j] !== 0) continue;
      const h = Math.max(0, skY[j]);
      if (h > 2.5 * flareH) continue;
      skR[j] *= 1 + (0.06 + 0.18 * dna.rootFlare + rootWindBoost) * Math.exp(-h / flareH);
    }
    for (let j = n - 1; j >= 1; j--) {
      const p = skP[j];
      if (p >= 0 && skR[p] < skR[j]) skR[p] = skR[j];
    }
  }

  const lightVolume = deferLight
    ? EMPTY_LIGHT_VOLUME
    : grid.bakeCanopyLightVolume(origin[0], origin[1], origin[2], computeShadows || computeLightVolume);

  // Evaluate 4-direction solar transmittance on primary nodes (`0..oldN-1`) and inherit onto micro-twigs
  const nodeSunVis4 = deferLight ? new Float32Array(0) : new Float32Array(n * 4);
  if (!deferLight) {
    if (computeShadows || computeLightVolume) {
      for (let j = 0; j < n; j++) {
        const o4 = j * 4;
        if (j >= flushStart || (j < oldN && (skO[j] <= 1 || skKids[j] === 0 || (j & 7) === 0 || skP[j] < 0))) {
          if (computeShadows) {
            grid.sampleSun4Into(origin[0] + skX[j], origin[1] + skY[j], origin[2] + skZ[j], nodeSunVis4, o4);
          } else {
            grid.sampleSunSweep4Into(origin[0] + skX[j], origin[1] + skY[j], origin[2] + skZ[j], nodeSunVis4, o4);
          }
        } else {
          const p4 = Math.max(0, skP[j]) * 4;
          nodeSunVis4[o4] = nodeSunVis4[p4];
          nodeSunVis4[o4 + 1] = nodeSunVis4[p4 + 1];
          nodeSunVis4[o4 + 2] = nodeSunVis4[p4 + 2];
          nodeSunVis4[o4 + 3] = nodeSunVis4[p4 + 3];
        }
      }
    } else {
      for (let j = 0; j < n; j++) {
        const s = wSky[j];
        const o4 = j * 4;
        nodeSunVis4[o4] = s;
        nodeSunVis4[o4 + 1] = s;
        nodeSunVis4[o4 + 2] = s;
        nodeSunVis4[o4 + 3] = s;
      }
    }
  }

  const { rwLen, lobeDens, isExcurrentWhorled, useTipHash, maxSkY } = collectRawTwigs(
    arena, dna, origin, n, air, shy, filigreeMicro, rng, skX, skY, skZ, skR, skP, skO, skL, nodeState, nodeEthylene, skKids, pendant,
  );
  const { twigs, height, crownBase, crownRadius, trunkRadius } = buildFinalTwigs(
    dna, origin, grid, n, flushStart, rwLen, curtain, air, shootScale, lobeDens, isExcurrentWhorled, useTipHash, deferLobes,
    skX, skY, skZ, skR, skP, skO, skL, nodeEthylene, nodeSunVis4, pendant, maxOldY, maxSkY, (x, z) => arena.rise(x + origin[0], z + origin[2]),
  );

  const shadowRadiusM = Math.max(8, Math.ceil(crownRadius * 2.45));
  const shadowSize = computeShadows ? 128 : 16;
  const shadowMap: CambiumShadowMap = {
    size: shadowSize,
    radiusM: shadowRadiusM,
    data: computeShadows
      ? grid.bakeCanopyShadowMap(shadowRadiusM, shadowSize, CAMBIUM_SUN_CARDINALS[0], origin[0], origin[2])
      : new Uint8Array(shadowSize * shadowSize * 4),
  };

  const shySummary = arena.shyStats
    ? {
        shootChecks: arena.shyStats.shootChecks + (arena["plannedScaffold"]?.path?.space.stats.shootChecks ?? 0),
        shootSteered: arena.shyStats.shootSteered + (arena["plannedScaffold"]?.path?.space.stats.shootSteered ?? 0),
        sprayChecks: arena.shyStats.sprayChecks,
        sprayTrimmed: arena.shyStats.sprayTrimmed,
      }
    : undefined;

  const result: CambiumTree = {
    dna,
    ...(scaffold ? { scaffold, scaffoldSlots: arena.mappedSlots(remap, oldN), liveScaffold: arena.liveScaffold() } : {}),
    ...(shySummary ? { shyness: shySummary } : {}),
    seed: arena.seed,
    years,
    origin,
    height,
    crownBase,
    crownRadius,
    trunkRadius,
    skeleton: {
      count: n,
      x: skX,
      y: skY,
      z: skZ,
      radius: skR,
      parent: skP,
      order: skO,
      limb: skL,
      along: skA,
    },
    nodeState,
    nodePlanned,
    nodeSunVis4,
    nodeEthylene,
    twigs,
    shadowMap,
    lightVolume,
    growMs,
  };
  if (deferLight) deferredLightMeta.set(result, { oldN, flushStart });
  return result;
}

/** Conservative check matching `TreeArena.initSeedling`: returns `false` only when `plannedScaffold` is guaranteed absent (so `limbLight()` is empty). */
export function mayPlanScaffold(dna: CambiumDna, singleStemClearY = 0, reqFootStems?: number): boolean {
  const wantsPlan = (dna.scaffoldPlanForks ?? 0) >= 1 || (dna.crownEnvelope ?? 0) > 0 || (dna.appressedHabit ?? 0) > 0;
  if (!wantsPlan || !Number.isFinite(dna.scaffoldPlanForks ?? 0)) return false;
  if (singleStemClearY > 0) return true;
  if (reqFootStems !== undefined) {
    const m = clamp(Math.round(reqFootStems), 1, 16);
    const shrubPlan = m >= 2 && m <= 16 && (dna.scaffoldPlanForks ?? 0) >= 1 && dna.basitony > 0.65;
    return m === 1 || (m >= 2 && m <= 4 && dna.basitony < 0.45) || shrubPlan;
  }
  if (dna.basalStems >= 2) {
    const m = dna.basalStems;
    const shrubPlan = m >= 2 && m <= 16 && (dna.scaffoldPlanForks ?? 0) >= 1 && dna.basitony > 0.65;
    return (m >= 2 && m <= 4 && dna.basitony < 0.45) || shrubPlan;
  }
  return true;
}

/** Capture the scalar `SkyGrid` snapshot of the most recent `simulateCambiumTree` call for deferred light finalization. */
export function captureSingleGridSnapshot(): SkyLightingSnapshot {
  const g = lastSingleGrid ?? sharedSingleGrid;
  if (!g) throw new Error("captureSingleGridSnapshot called before simulateCambiumTree");
  return g.captureLightingSnapshot();
}

/**
 * Complete `lightVolume`, `nodeSunVis4`, and `twigs.sunVis4` skipped by `deferLight: true`.
 * Bit-identical to running them inline inside `extractCambiumTree(..., computeShadows = false, computeLightVolume = true)`.
 */
export function finalizeCambiumLight(sim: CambiumTree, snap: SkyLightingSnapshot): void {
  const meta = deferredLightMeta.get(sim);
  if (!meta) return;
  deferredLightMeta.delete(sim);
  const grid = sharedSingleInUse
    ? new SkyGrid([0, 0, 0], [2, 2, 2], 0.5, 1600)
    : (sharedSingleGrid ?? (sharedSingleGrid = new SkyGrid([0, 0, 0], [2, 2, 2], 0.5, 1600)));
  grid.restoreLightingSnapshot(snap);
  const origin = sim.origin;
  sim.lightVolume = grid.bakeCanopyLightVolume(origin[0], origin[1], origin[2], true);

  const sk = sim.skeleton, n = sk.count;
  const skX = sk.x, skY = sk.y, skZ = sk.z, skP = sk.parent, skO = sk.order;
  ensureExtractScratch(Math.max(n, 1024));
  const skKids = exActiveChildCount;
  skKids.fill(0, 0, n);
  for (let j = 1; j < n; j++) {
    const p = skP[j];
    if (p >= 0) skKids[p]++;
  }
  const { oldN, flushStart } = meta;
  const nodeSunVis4 = new Float32Array(n * 4);
  for (let j = 0; j < n; j++) {
    const o4 = j * 4;
    if (j >= flushStart || (j < oldN && (skO[j] <= 1 || skKids[j] === 0 || (j & 7) === 0 || skP[j] < 0))) {
      grid.sampleSunSweep4Into(origin[0] + skX[j], origin[1] + skY[j], origin[2] + skZ[j], nodeSunVis4, o4);
    } else {
      const p4 = Math.max(0, skP[j]) * 4;
      nodeSunVis4[o4] = nodeSunVis4[p4];
      nodeSunVis4[o4 + 1] = nodeSunVis4[p4 + 1];
      nodeSunVis4[o4 + 2] = nodeSunVis4[p4 + 2];
      nodeSunVis4[o4 + 3] = nodeSunVis4[p4 + 3];
    }
  }
  sim.nodeSunVis4 = nodeSunVis4;

  const tw = sim.twigs, tc = tw.count;
  const twSun = new Float32Array(tc * 4);
  const twNode = tw.nodeIndex;
  for (let k = 0; k < tc; k++) {
    const n4 = twNode[k] * 4, t4 = k * 4;
    twSun[t4] = nodeSunVis4[n4];
    twSun[t4 + 1] = nodeSunVis4[n4 + 1];
    twSun[t4 + 2] = nodeSunVis4[n4 + 2];
    twSun[t4 + 3] = nodeSunVis4[n4 + 3];
  }
  tw.sunVis4 = twSun;
}

let sharedSingleArena: TreeArena | null = null;
let sharedSingleGrid: SkyGrid | null = null;
let sharedSingleInUse = false;
let lastSingleGrid: SkyGrid | null = null;

/**
 * Run the full multi-year developmental simulation for a single tree.
 */
export function simulateCambiumTree(dna: CambiumDna, seed: number, options?: SimulateTreeOptions): CambiumTree {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const years = Math.max(1, Math.round(options?.years ?? dna.matureYears));
  const origin: readonly [number, number, number] = options?.origin ?? [0, 0, 0];
  const estHeight = Math.max(3.0, dna.matureHeight * 1.22);
  const estRad = Math.max(2.2, dna.matureHeight * (0.45 + 0.30 * (1 - dna.apicalDominance)));
  const { slope } = options ?? {};
  // (Down the hill a crown hangs lower than the tree's foot.)
  const under = slope ? Math.hypot(slope[0], slope[1]) * Math.min(estRad, 1.3 * (options?.targetSize?.crownRadius ?? estRad)) : 0;
  const gridMin: [number, number, number] = [origin[0] - estRad, origin[1] - under, origin[2] - estRad];
  const gridMax: [number, number, number] = [origin[0] + estRad, origin[1] + estHeight + 1.5, origin[2] + estRad];
  const targetCell = clamp(estHeight / 14.2, 0.14, 1.06);
  const voxels = Math.round(1600 * (1 + under / (estHeight + 1.5)));
  const ownsShared = !sharedSingleInUse;
  if (ownsShared) sharedSingleInUse = true;
  try {
    let grid: SkyGrid;
    if (ownsShared) {
      if (sharedSingleGrid) {
        sharedSingleGrid.reset(gridMin, gridMax, targetCell, voxels);
        grid = sharedSingleGrid;
      } else {
        grid = new SkyGrid(gridMin, gridMax, targetCell, voxels);
        sharedSingleGrid = grid;
      }
    } else {
      grid = new SkyGrid(gridMin, gridMax, targetCell, voxels);
    }
    if (options?.obstacles) grid.setObstacles(options.obstacles);

    const clearY = options?.singleStem ? Math.max(1.3716, options?.targetSize?.crownBase ?? 0) : 0;
    const reqFoot = !options?.singleStem ? options?.footStems : undefined;
    const standEnclosed = Boolean(options?.stand && options.stand.canopy >= 0.45);
    let arena: TreeArena;
    if (ownsShared) {
      if (sharedSingleArena) {
        sharedSingleArena.reset(dna, seed, origin, years, clearY, reqFoot, standEnclosed, slope, options?.answers, options?.life);
        arena = sharedSingleArena;
      } else {
        arena = new TreeArena(dna, seed, origin, years, 9600, clearY, reqFoot, standEnclosed, slope, options?.answers, options?.life);
        sharedSingleArena = arena;
      }
    } else {
      arena = new TreeArena(dna, seed, origin, years, 9600, clearY, reqFoot, standEnclosed, slope, options?.answers, options?.life);
    }
    arena.forecast = options?.forecast;
    const standSize: TreeSize | undefined = options?.targetSize ?? (options?.stand
      ? { height: dna.matureHeight, crownRadius: dna.matureHeight * 0.4, crownBase: dna.matureHeight * 0.22, trunkRadius: 0.35 }
      : undefined);

    for (let year = 1; year <= years; year++) {
      let wood: WoodIndex | undefined;
      if (arena.needsWood(year)) {
        wood = arena.yearWood;
        wood.clear(grid.cell);
        arena.indexWood(wood);
      }
      arena.advanceScaffold(year, grid, wood);
      grid.clear();
      arena.splatFoliage(grid, year);
      grid.bake(options?.stand, standSize, slope);
      const { maxTopY } = arena.senseLightAndSignals(grid, year, options?.windBias);
      arena.selfPrune(year, maxTopY);
      arena.allocateAndGrow(year, maxTopY, grid, options?.windBias, undefined, wood);
      arena.thicken(year);
      arena.applyGravityBend();
      arena.annualShoots?.grow(arena, arena.supportRadius!, year, grid, coneDir);
      if (options?.onGrowthYear) {
        const n = arena.count;
        options.onGrowthYear({
          year, years,
          x: arena.px.slice(0, n), y: arena.py.slice(0, n), z: arena.pz.slice(0, n),
          radius: (arena.supportRadius ?? arena.radius).slice(0, n), parent: arena.parent.slice(0, n),
          alive: arena.alive.slice(0, n), birthYear: arena.birthYear.slice(0, n),
          installed: arena.scaffoldIndices(),
        });
      }
    }

    // Final light bake & terminal tip spacing + interior sub-canopy vault dieback before extracting webgpu-trees geometry
    arena.pruneCrowdedTips(years, 0);
    arena.settleBoughs(grid.hasObstacles);
    arena.developCrooks(grid.hasObstacles);
    grid.clear();
    arena.splatFoliage(grid, years);
    grid.bake(options?.stand, standSize, slope);
    arena.senseLightAndSignals(grid, years, options?.windBias);
    arena.pruneSubCanopyVault();
    arena.finishScaffoldWood(years);

    lastSingleGrid = grid;
    const limbs = arena.limbLight();
    const growMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    if (options?.limbsOnly) {
      return { limbs } as unknown as CambiumTree;
    }
    const out = extractCambiumTree(
      arena,
      grid,
      years,
      growMs,
      options?.computeShadows !== false,
      options?.computeLightVolume ?? options?.computeShadows !== false,
      options?.targetSize ? options.targetSize.crownBase / Math.max(0.1, options.targetSize.height) : undefined,
      options?.deferLobes === true,
      options?.deferLight === true,
    );
    out.limbs = limbs;
    return out;
  } finally {
    if (ownsShared) sharedSingleInUse = false;
  }
}

/**
 * Complete the sub-crown lobe bent normals & cross-limb cleft shading skipped by `deferLobes: true`.
 * Bit-identical to running the lobe pass inline inside `extractCambiumTree`.
 */
export function finalizeTwigLobes(sim: CambiumTree): void {
  const twigs = sim.twigs, tc = twigs.count;
  if (tc <= 0) return;
  const sk = sim.skeleton, n = sk.count, dna = sim.dna;
  const skX = sk.x, skY = sk.y, skZ = sk.z, skR = sk.radius, skP = sk.parent, skO = sk.order, skL = sk.limb;
  const nodeState = sim.nodeState;
  ensureExtractScratch(Math.max(n, 1024));
  const lobeDens = clamp(dna.foliageLobeDensity ?? 0, 0, 1);
  const isExcurrentWhorled = dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65;
  const useTipHash = dna.apicalDominance < 0.72 && !isExcurrentWhorled;
  const needCleft = useTipHash && dna.subCrownClumping > 0.28 && dna.curtainLength < 0.8;
  const invTerrCell = 1 / 0.85;
  if (needCleft) {
    const skKids = exActiveChildCount;
    skKids.fill(0, 0, n);
    for (let j = 1; j < n; j++) {
      const p = skP[j];
      if (p >= 0) skKids[p]++;
    }
    tipBucket.fill(-1);
    tipNext.fill(-1, 0, n);
    for (let j = 1; j < n; j++) {
      if (nodeState[j] === 1 && skKids[j] === 0 && skO[j] >= 1) {
        const ix = Math.floor(skX[j] * invTerrCell), iy = Math.floor(skY[j] * invTerrCell), iz = Math.floor(skZ[j] * invTerrCell);
        const h = (((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) >>> 0) & (T_HASH - 1);
        tipNext[j] = tipBucket[h];
        tipBucket[h] = j;
      }
    }
  }
  const lobeId = exLobeId;
  const lobeOrder2MinR = lobeDens > 0 ? mix(0.016, 0.007, lobeDens) : 0.016;
  const lobeOrder3MinR = lobeDens > 0 ? 0.005 : 99;
  const minLobeCount = lobeDens > 0 ? 6 : 10;
  lobeId[0] = 0;
  for (let j = 1; j < n; j++) {
    const p = skP[j];
    if (skO[j] <= 1) {
      lobeId[j] = skL[j];
    } else if (skO[j] === 2) {
      lobeId[j] = p >= 0 && skO[p] === 2 ? lobeId[p] : p >= 0 && skO[p] === 1 && skR[j] >= lobeOrder2MinR ? j : skL[j];
    } else if (lobeDens > 0 && skO[j] === 3) {
      lobeId[j] = p >= 0 && skO[p] === 3 ? lobeId[p] : p >= 0 && skO[p] === 2 && skR[j] >= lobeOrder3MinR ? j : lobeId[p];
    } else {
      lobeId[j] = p >= 0 ? lobeId[p] : skL[j];
    }
  }
  const sumX = exSumX, sumY = exSumY, sumZ = exSumZ, sumC = exSumC;
  sumC.fill(0, 0, n);
  for (let k = 0; k < tc; k++) sumC[lobeId[twigs.nodeIndex[k]]]++;
  sumX.fill(0, 0, n);
  sumY.fill(0, 0, n);
  sumZ.fill(0, 0, n);
  for (let k = 0; k < tc; k++) {
    const skIdx = twigs.nodeIndex[k];
    let lid = lobeId[skIdx];
    if (sumC[lid] < minLobeCount) {
      lid = skL[skIdx];
      lobeId[skIdx] = lid;
    }
    sumX[lid] += twigs.x[k];
    sumY[lid] += twigs.y[k];
    sumZ[lid] += twigs.z[k];
  }
  sumC.fill(0, 0, n);
  for (let k = 0; k < tc; k++) sumC[lobeId[twigs.nodeIndex[k]]]++;
  const crownMidY = 0.5 * (sim.crownBase + sim.height);
  const rawClumpW = clamp(0.50 + 0.45 * dna.subCrownClumping, 0.42, 0.88);
  const clumpW = lobeDens > 0 ? mix(rawClumpW, clamp(0.68 + 0.22 * lobeDens, 0.65, 0.90), lobeDens) : rawClumpW;
  for (let k = 0; k < tc; k++) {
    const skIdx = twigs.nodeIndex[k];
    const lid = lobeId[skIdx];
    const cnt = Math.max(1, sumC[lid]);
    const cx = sumX[lid] / cnt;
    const cy = sumY[lid] / cnt;
    const cz = sumZ[lid] / cnt;
    const sx0 = twigs.x[k] - cx;
    const sy0 = (twigs.y[k] - cy) * 1.05 + 0.16;
    const sz0 = twigs.z[k] - cz;
    const sL0 = len3(sx0, sy0, sz0);
    const sub0 = sL0 > 1e-9 ? sx0 / sL0 : 0;
    const sub1 = sL0 > 1e-9 ? sy0 / sL0 : 1;
    const sub2 = sL0 > 1e-9 ? sz0 / sL0 : 0;

    const mx0 = twigs.x[k];
    const my0 = (twigs.y[k] - crownMidY) * 0.92 + 0.26;
    const mz0 = twigs.z[k];
    const mL0 = len3(mx0, my0, mz0);
    const mac0 = mL0 > 1e-9 ? mx0 / mL0 : 0;
    const mac1 = mL0 > 1e-9 ? my0 / mL0 : 1;
    const mac2 = mL0 > 1e-9 ? mz0 / mL0 : 0;

    const lx = sub0 * clumpW + mac0 * (1 - clumpW);
    const ly = sub1 * clumpW + mac1 * (1 - clumpW);
    const lz = sub2 * clumpW + mac2 * (1 - clumpW);
    const lLen = len3(lx, ly, lz);
    twigs.lobeNx[k] = lLen > 1e-9 ? lx / lLen : 0;
    twigs.lobeNy[k] = lLen > 1e-9 ? ly / lLen : 1;
    twigs.lobeNz[k] = lLen > 1e-9 ? lz / lLen : 0;
    let cleftProx = 0;
    if (needCleft) {
      const tx = twigs.x[k], ty = twigs.y[k], tz = twigs.z[k], myLimb = skL[skIdx];
      const cx0 = Math.floor(tx * invTerrCell), cy0 = Math.floor(ty * invTerrCell), cz0 = Math.floor(tz * invTerrCell);
      let minD2 = 0.7225;
      for (let dy = -1; dy <= 1; dy++) {
        const ky = (cy0 + dy) * 19349663;
        for (let dz = -1; dz <= 1; dz++) {
          const kyz = ky ^ ((cz0 + dz) * 83492791);
          for (let dx = -1; dx <= 1; dx++) {
            const h = ((((cx0 + dx) * 73856093) ^ kyz) >>> 0) & (T_HASH - 1);
            let cur = tipBucket[h];
            while (cur !== -1) {
              if (skL[cur] !== myLimb) {
                const vx = skX[cur] - tx, vy = skY[cur] - ty, vz = skZ[cur] - tz;
                const d2 = vx * vx + vy * vy + vz * vz;
                if (d2 < minD2) minD2 = d2;
              }
              cur = tipNext[cur];
            }
          }
        }
      }
      if (minD2 < 0.7225) cleftProx = clamp(1 - Math.sqrt(minD2) / 0.85, 0, 1);
    }
    const skyAtten = twigs.sky[k] * (1 - 0.34 * cleftProx * dna.subCrownClumping);
    twigs.sky[k] = skyAtten;
    twigs.crownShell[k] = clamp((0.35 + 0.65 * skyAtten) * (1 - 0.42 * cleftProx * dna.subCrownClumping), 0, 1);
  }
}

/**
 * Grow multiple trees simultaneously in a shared 3D hemispherical `SkyGrid`.
 * Neighbors cast shade onto one another every year, producing emergent crown shyness,
 * edge phototropism, and mutual self-pruning.
 */
export function simulateCambiumGrove(
  specs: readonly GroveMemberSpec[],
  options?: SimulateGroveOptions,
): CambiumTree[] {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (specs.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxH = 4;
  let maxYears = 1;

  for (const sp of specs) {
    const y0 = sp.y ?? 0;
    const h = sp.dna.matureHeight * 1.1;
    const r = Math.max(3, h * 0.65);
    minX = Math.min(minX, sp.x - r);
    maxX = Math.max(maxX, sp.x + r);
    minY = Math.min(minY, y0);
    maxY = Math.max(maxY, y0 + h + 1.5);
    minZ = Math.min(minZ, sp.z - r);
    maxZ = Math.max(maxZ, sp.z + r);
    maxH = Math.max(maxH, h);
    maxYears = Math.max(maxYears, Math.round(sp.years ?? sp.dna.matureYears));
  }

  const grid = new SkyGrid(
    [minX, minY, minZ],
    [maxX, maxY, maxZ],
    options?.cellSize ?? clamp(maxH / 13, 0.55, 1.35),
    4800,
  );
  if (options?.obstacles) grid.setObstacles(options.obstacles);

  const arenas = specs.map((sp) => {
    const yrs = Math.max(1, Math.round(sp.years ?? sp.dna.matureYears));
    return new TreeArena(sp.dna, sp.seed, [sp.x, sp.y ?? 0, sp.z], yrs, 9600, 0, undefined, false, undefined, undefined, sp.life);
  });

  // Keep the previous light bake fixed. Reserve wood in stable tree and
  // scaffold-slot order even if callers reverse the grove input.
  const competing = arenas.some(a => (a.dna.liveLaterals && (a.dna.lateralClearance || a.dna.lateralLight)) ||
    (a.dna.scaffoldPlanForks && a.dna.growthMemory && a.dna.secondaryBranching && a.dna.shootGapResponse));
  const order = competing ? [...arenas].sort((a, b) => a.seed - b.seed ||
    a.origin[0] - b.origin[0] || a.origin[2] - b.origin[2] || a.origin[1] - b.origin[1]) : arenas;
  const neighborLists = order.map((a) =>
    order.filter((b) => b !== a).map((b) => [b.origin[0], b.origin[2]] as const),
  );

  const groveWood = competing ? new WoodIndex(grid.cell, true) : undefined;
  for (let year = 1; year <= maxYears; year++) {
    grid.clear();
    let wood: WoodIndex | undefined;
    if (groveWood && order.some(a => a.needsWood(year))) {
      wood = groveWood;
      wood.clear(grid.cell);
      for (const a of order) a.indexWood(wood);
    }
    for (const a of order) {
      if (year > a.totalYears) continue;
      a.advanceScaffold(year, grid, wood);
      a.splatFoliage(grid, year);
    }
    grid.bake();
    for (let ai = 0; ai < order.length; ai++) {
      const a = order[ai];
      if (year > a.totalYears) continue;
      const { maxTopY } = a.senseLightAndSignals(grid, year, options?.windBias);
      a.selfPrune(year, maxTopY);
      a.allocateAndGrow(year, maxTopY, grid, options?.windBias, neighborLists[ai]);
      a.thicken(year);
      a.applyGravityBend();
      a.annualShoots?.grow(a, a.supportRadius!, year, grid, coneDir);
    }
  }

  grid.clear();
  for (const a of order) {
    a.pruneCrowdedTips(a.totalYears, 0);
    a.settleBoughs(grid.hasObstacles);
    a.developCrooks(grid.hasObstacles);
    a.splatFoliage(grid, a.totalYears);
  }
  grid.bake();
  for (const a of order) {
    a.senseLightAndSignals(grid, a.totalYears, options?.windBias);
    a.finishScaffoldWood(a.totalYears);
  }

  const totalMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  const perMs = totalMs / arenas.length;
  return arenas.map((a, i) => extractCambiumTree(a, grid, a.totalYears, perMs, undefined, undefined, specs[i].hem));
}

// ---------------------------------------------------------------------------
// Drop-in `GrownTree` bridge for `webgpu-trees` (`createTrees({ grow: growCambium })`)

/**
 * Convert a `CambiumTree` into a `GrownTree` contract (`tree.ts`) with isotropic scaling
 * to match `targetSize.height` (never topiary-shearing emergent branches) and shoot-clustered `Clumps`.
 */
export function cambiumToGrownTree(tree: CambiumTree, species: TreeSpecies, targetSize?: TreeSize): GrownTree {
  const sk = tree.skeleton;
  const n = sk.count;
  const tw = tree.twigs;

  const size: TreeSize = targetSize ?? {
    height: tree.height,
    crownRadius: tree.crownRadius,
    crownBase: tree.crownBase,
    trunkRadius: tree.trunkRadius,
  };

  // Uniform isotropic scale preserves true branch angles & emergent crown shape
  const iso = targetSize ? size.height / Math.max(0.2, tree.height) : 1.0;
  const rScale = targetSize ? clamp(size.trunkRadius / Math.max(0.004, tree.trunkRadius), 0.35, 2.8) : 1.0;

  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const z = new Float32Array(n);
  const radius = new Float32Array(n);
  const along = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    x[i] = sk.x[i] * iso;
    y[i] = sk.y[i] * iso;
    z[i] = sk.z[i] * iso;
    along[i] = sk.along[i] * iso;
    // Blend trunk scale smoothly down to natural tip scale
    const orderBlend = sk.order[i] === 0 ? rScale : Math.pow(rScale, 0.72) * Math.pow(iso, 0.28);
    radius[i] = Math.max(0.002, sk.radius[i] * orderBlend);
  }

  // Enforce monotonic parent >= child radius invariant for clean mesh stitching
  for (let i = n - 1; i >= 1; i--) {
    const p = sk.parent[i];
    if (p >= 0 && radius[p] < radius[i]) {
      radius[p] = radius[i];
    }
  }

  const skeleton: Skeleton = {
    count: n,
    x,
    y,
    z,
    radius,
    parent: new Int32Array(sk.parent),
    order: new Uint8Array(sk.order),
    limb: new Int32Array(sk.limb),
    along,
  };

  // Cluster twigs into up to 220 spatial clumps so `engine.ts` cardPieces/dabPieces/sheetPieces & bakeLight stay crisp
  const maxClumps = 220;
  const tipList: number[] = [];
  const skKids = new Uint8Array(n);
  for (let i = 1; i < n; i++) if (sk.parent[i] >= 0) skKids[sk.parent[i]] = 1;
  for (let i = 1; i < n; i++) if (!skKids[i] && tree.nodeState[i] === 1) tipList.push(i);

  interface RawClump {
    x: number;
    y: number;
    z: number;
    r: number;
    node: number;
    tx: number;
    ty: number;
    tz: number;
    sky: number;
  }
  const pool: RawClump[] = [];
  const baseClumpR = clamp(0.45 * species.clumpSize * Math.sqrt(size.height / Math.max(0.5, species.height)), 0.16, Math.max(0.28, size.crownRadius * 0.24));

  if (tw.count > 0) {
    for (let k = 0; k < tw.count; k++) {
      const wx = tw.x[k] * iso;
      const wy = tw.y[k] * iso;
      const wz = tw.z[k] * iso;
      pool.push({
        x: wx,
        y: wy,
        z: wz,
        r: baseClumpR * (0.75 + 0.45 * tw.sky[k]) * clamp(tw.scale[k], 0.75, 1.25),
        node: tw.nodeIndex[k],
        tx: tw.dx[k],
        ty: tw.dy[k],
        tz: tw.dz[k],
        sky: tw.sky[k],
      });
    }
  } else {
    for (const nd of tipList) {
      const p = sk.parent[nd];
      const d = p >= 0 ? norm(x[nd] - x[p], y[nd] - y[p], z[nd] - z[p]) : [0, 1, 0];
      pool.push({ x: x[nd], y: y[nd], z: z[nd], r: baseClumpR, node: nd, tx: d[0], ty: d[1], tz: d[2], sky: 0.8 });
    }
  }

  // Greedy Poisson-like thinning of clumps from brightest/outermost inward
  pool.sort((a, b) => b.sky - a.sky);
  if (pool.length > 720) pool.length = 720;
  let maxClumpR = 0;
  for (let i = 0; i < pool.length; i++) if (pool[i].r > maxClumpR) maxClumpR = pool[i].r;
  let gapFactor = 0.55;
  let kept: RawClump[] = [];
  for (let tries = 0; tries < 5; tries++) {
    kept = [];
    const cell = Math.max(0.05, 2 * gapFactor * maxClumpR);
    const invCell = 1 / cell;
    const cells = new Map<number, number[]>();
    const cellKey = (cx0: number, cy0: number, cz0: number) =>
      (Math.imul(cx0, 73856093) ^ Math.imul(cy0, 19349663) ^ Math.imul(cz0, 83492791)) | 0;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      const gx = Math.floor(c.x * invCell);
      const gy = Math.floor(c.y * invCell);
      const gz = Math.floor(c.z * invCell);
      let ok = true;
      for (let dx0 = -1; dx0 <= 1 && ok; dx0++) {
        for (let dy0 = -1; dy0 <= 1 && ok; dy0++) {
          for (let dz0 = -1; dz0 <= 1 && ok; dz0++) {
            const list = cells.get(cellKey(gx + dx0, gy + dy0, gz + dz0));
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const o = kept[list[k]];
              const minGap = gapFactor * (c.r + o.r);
              if ((c.x - o.x) ** 2 + (c.y - o.y) ** 2 + (c.z - o.z) ** 2 < minGap * minGap) {
                ok = false;
                break;
              }
            }
          }
        }
      }
      if (ok) {
        const idx = kept.length;
        kept.push(c);
        const key = cellKey(gx, gy, gz);
        const list = cells.get(key);
        if (list) list.push(idx);
        else cells.set(key, [idx]);
      }
    }
    if (kept.length <= maxClumps) break;
    gapFactor *= 1.22;
  }
  if (kept.length > maxClumps) kept = kept.slice(0, maxClumps);

  const m = kept.length;
  const cx = new Float32Array(m);
  const cy = new Float32Array(m);
  const cz = new Float32Array(m);
  const cr = new Float32Array(m);
  const nx = new Float32Array(m);
  const ny = new Float32Array(m);
  const nz = new Float32Array(m);
  const cNode = new Int32Array(m);
  const depth = new Float32Array(m);
  const tx = new Float32Array(m);
  const ty = new Float32Array(m);
  const tz = new Float32Array(m);

  const midY = 0.5 * (size.crownBase + size.height);
  for (let k = 0; k < m; k++) {
    const c = kept[k];
    cx[k] = c.x;
    cy[k] = c.y;
    cz[k] = c.z;
    cr[k] = c.r;
    cNode[k] = c.node;
    const out = norm(c.x, (c.y - midY) * 1.15, c.z);
    nx[k] = out[0];
    ny[k] = out[1];
    nz[k] = out[2];
    depth[k] = clamp(1 - c.sky, 0, 1);
    tx[k] = c.tx;
    ty[k] = c.ty;
    tz[k] = c.tz;
  }

  return {
    size,
    skeleton,
    clumps: { count: m, x: cx, y: cy, z: cz, radius: cr, nx, ny, nz, node: cNode, depth, tx, ty, tz },
    ...(species.buttress ? { buttress: species.buttress } : {}),
    ...(species.sprayHang || species.pads || species.clusters
      ? { habit: { sprayHang: species.sprayHang, pads: species.pads, clusters: species.clusters } }
      : {}),
  };
}

/**
 * Drop-in replacement for `growTree` in `webgpu-trees` (`createTrees({ ..., grow: growCambium })`).
 */
export function growCambium(species: TreeSpecies, size: TreeSize, seed: number, stand?: Stand): GrownTree {
  if (species.architecture === "palm") {
    return growPalm(species, size, seed);
  }
  const dna = speciesToCambiumDna(species, size, stand);
  const frac = clamp(size.height / Math.max(0.5, species.height), 0.12, 1.3);
  const years = Math.round(clamp(5 + (dna.matureYears - 5) * Math.pow(frac, 0.72), 5, 45));
  const sim = simulateCambiumTree(dna, seed, { years, stand, targetSize: size, computeShadows: false });
  return cambiumToGrownTree(sim, species, size);
}
