import { keepWood, pruneCambiumTree } from "./cambium/prune.ts";
import { ramify } from "./cambium/ramify.ts";
import { reviewGrowth, rejectRoute } from "./cambium/pathReview.ts";
import { WoodIndex, type Point } from "./cambium/clearance.ts";
import { slenderEnds } from "./cambium/slender.ts";
import { taperStem } from "./cambium/stemTaper.ts";
import { capSprays, fillSprays } from "./cambium/sprayFill.ts";
import { habitAt, leastCrownRadius } from "./age.ts";
import { FOOT_CUTS, breastHeight, flareHeight, formOf } from "./grow.ts";
import { growPalm } from "./palm.ts";
import { hashSeed } from "./random.ts";
import { hash01 } from "./variants.ts";
import { type TreeSpecies } from "./species.ts";
import { type Slope, type Stand, levelStand, slopeOf } from "./stand.ts";
import { type LimbAnswer, limbAnswers, riseAt, STEM, stemAnswer } from "./cambium/slope.ts";
import { type CambiumNativeData, type Clumps, type GrownTree, type Skeleton, type TreeGrafts, type TreeSize } from "./tree.ts";
import { type CambiumDna, clampDna, fullyWeeps, hasBroadShoots, speciesToCambiumDna } from "./cambium/dna.ts";
import { clumpsOfSprays, drawnTogether, fromNearest, inItsShade } from "./cambium/clumps.ts";
import { clumpsOverCrown } from "./cambium/crownClumps.ts";
import { lobeCount } from "./lobes.ts";
import { BROAD_ROUNDS, deepCrown, drawIn, idealGenes, idealRecipe, idealizeCrown, onlySprays, withoutLoneLimbs, withoutWires } from "./cambium/ideal.ts";
import { spraysThatShow } from "./cambium/overlap.ts";
import { leafyTips } from "./cambium/tip.ts";
import { withoutLoneTufts } from "./cambium/loneTufts.ts";
import { RIM_HANG_LEAST, RIM_HANG_MOST } from "./cambium/scaffold.ts";
import { type EnvironmentObstacle, type SkyLightingSnapshot } from "./cambium/sky.ts";
import { buildTwigPrototypes } from "./cambium/twigs.ts";
import { agedSpray, type CambiumTree, type GroveMemberSpec, type SimulateTreeOptions, captureSingleGridSnapshot, finalizeCambiumLight, finalizeTwigLobes, mayPlanScaffold, simulateCambiumGrove, simulateCambiumTree } from "./cambium/simulate.ts";

/** Converged crown-sizing genes returned by `cambiumTreeAsGrown` and accepted by `CambiumGrowthOptions.crownHint` to warm-start sibling trials of the same shape. */
export interface CrownHint {
  spreadFit?: number;
  clearStemFraction?: number;
  rimHang?: number;
  rimFloor?: number;
  boleFloor?: number;
}

export interface CambiumGrowthOptions {
  /** Soft output budget after maturation and path review. Does not change the DNA or simulated years. */
  targetWoodNodes?: number;
  onRoute?: (event: { attempt: number; contacts: number; unmapped: number; rejected?: string }) => void;
  /** Observe one tree before final fitting. Ignored for palms. */
  onGrowthYear?: SimulateTreeOptions["onGrowthYear"];
  /** Optional annual flush count override. Omit to scale automatically from target size. */
  years?: number;
  /** Keep one upright lower bole below `max(crownBase, 1.3716)` compatible with a host Raile stump collider. */
  singleStem?: boolean;
  /** Number of root-collar stems (`parent = -1`) expected by `footOf` / `TreeFoot`. */
  footStems?: number;
  /** Share the near bark mesh across mature junctions (`joinedForks`). Defaults to `true` on broadleaves & crown pines. */
  joinedForks?: boolean;
  /** Optional `CambiumDna` parameter overrides merged over `speciesToCambiumDna(species)`. */
  dna?: Partial<CambiumDna>;
  /** Keep emergent metric dimensions from simulation instead of fitting to survey target height. */
  naturalSize?: boolean;
  /** Tree-local spatial obstacles (`"block" | "deflect" | "attract"`) sensed inside `SkyGrid`. */
  obstacles?: readonly EnvironmentObstacle[];
  /** Chronic directional wind bias `[wx, wz]` (`m/s`-scaled) driving ethylene flagging & thigmomorphogenesis. */
  windBias?: readonly [number, number];
  /**
   * How far the tree is drawn to an ideal of its kind, 0 (as it grows, the default) to 1: a clean outline, its leaves
   * gathered into masses that are each lit as one form, calmer limbs. For broadleaves with a spreading crown, pines,
   * spruces and other spires, and trees with hanging strands; a column, a palm or a shrub grows as it does without it.
   * It holds the size asked for, and most have more sprays (an oak about 1.7 times as many, a weeping willow about twice). Each value grows a tree of its own from the same seed, so
   * a host that draws one and collides with another must ask for the same value in both. A grove's trees ignore it.
   */
  ideal?: number;
  /** Optional warm-start sizing genes from a sibling trial (`k = 0`) of the same `(species, size, stand)` shape so `crownAsAsked` converges in ~1 pass. */
  crownHint?: CrownHint;
  /** Screening mode for multi-seed slope search: skip canopy light volume, `nodeSunVis4`, and lobe normals while preserving exact skeleton & clump geometry. */
  screenOnly?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  return l > 1e-8 ? [x / l, y / l, z / l] : [0, 1, 0];
}

function cambiumSpecimenSize(species: TreeSpecies, size: TreeSize): TreeSize {
  const height = Math.max(0.1, Number.isFinite(size.height) ? size.height : species.height);
  const crownBase = Math.min(0.95 * height, Math.max(0, Number.isFinite(size.crownBase) ? size.crownBase : species.crownBase));
  return {
    height,
    crownRadius: Math.max(0.05, leastCrownRadius(species, height, crownBase), Number.isFinite(size.crownRadius) ? size.crownRadius : species.crownRadius),
    crownBase,
    trunkRadius: Math.max(0.001, Number.isFinite(size.trunkRadius) ? size.trunkRadius : species.trunkRadius),
  };
}

/**
 * Thin a limb along its length. The pipes behind a section only change where it forks, so a limb that has shed its side
 * shoots came out as a rod: one thickness for metres, then a twig. Each such run now goes evenly from the thickness it
 * starts with to what its far end has to carry, and stays as thick as any branch that leaves it.
 */
function taperRuns(sk: Skeleton, pipe: number): void {
  const { count, radius, parent, order, along } = sk;
  const next = new Int32Array(count).fill(-1), carried = new Float64Array(count);
  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p < 0) continue;
    carried[p] += radius[i] ** pipe;
    if (next[p] < 0 || radius[i] > radius[next[p]]) next[p] = i;
  }
  const grown = Float32Array.from(radius);
  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (order[i] === 0 || p < 0 || (order[p] > 0 && next[p] === i && grown[i] >= 0.97 * grown[p])) continue;
    let end = i;
    while (next[end] >= 0 && grown[next[end]] >= 0.97 * grown[end]) end = next[end];
    if (end === i || next[end] < 0) continue;
    const from = grown[i], to = Math.min(from, carried[end] ** (1 / pipe));
    const length = along[next[end]] - along[i];
    for (let j = next[i]; ; j = next[j]) {
      radius[j] = Math.min(grown[j], from + (to - from) * ((along[j] - along[i]) / Math.max(1e-6, length)));
      if (j === end) break;
    }
  }
  for (let i = count - 1; i >= 1; i--) {
    const p = parent[i];
    if (p >= 0 && order[i] > 0) radius[p] = Math.max(radius[p], Math.min(grown[p], radius[i]));
  }
}

/** The one scale, for x, y and z alike, that brings a simulated tree to a height. */
function scaleTo(sim: CambiumTree, height: number): number {
  const src = sim.skeleton, tw = sim.twigs;
  let rawTopY = Math.max(0.2, sim.height);
  for (let i = 0; i < src.count; i++) {
    if (src.y[i] > rawTopY) rawTopY = src.y[i];
  }
  const isPlannedShrub = (sim.dna.scaffoldPlanForks ?? 0) >= 1 && sim.dna.basitony > 0.65;
  const stool = isPlannedShrub && (sim.dna.stoolShoots ?? 0) > 0;
  if (isPlannedShrub && tw.count > 0) {
    const sprigReach = 0.72 * (1 + 0.20 * clamp(sim.dna.sprayFill ?? 0, 0, 1));
    for (let k = 0; k < tw.count; k++) {
      const nd = norm3(tw.dx[k], tw.dy[k], tw.dz[k]);
      const tipTop = tw.y[k] + (stool ? Math.max(0, nd[1]) : 0.36 + 0.64 * Math.max(0, nd[1])) * sprigReach * tw.scale[k];
      if (tipTop > rawTopY) rawTopY = tipTop;
    }
  }
  return ((isPlannedShrub && !stool ? 0.965 : 0.992) * height) / rawTopY;
}

/** The radius of the one trunk with as much wood as all of a tree's stems together, at breast height: what `TreeSize.trunkRadius` means. */
function stemsRadius(sim: CambiumTree, at: number): number {
  const { count, parent, order, y, radius } = sim.skeleton;
  let area = 0;
  for (let i = 1; i < count; i++) {
    const p = parent[i];
    if (p < 0 || order[i] !== 0 || y[p] >= at || y[i] < at) continue;
    area += (radius[p] + ((at - y[p]) / Math.max(1e-5, y[i] - y[p])) * (radius[i] - radius[p])) ** 2;
  }
  return Math.max(sim.trunkRadius, Math.sqrt(area));
}

/** The size a tree grew to when none was asked for. Its trunk is its DNA's share of its height, where the DNA names one: slimmer in youth, up to leader release. */
function naturalSizeOf(sim: CambiumTree): TreeSize {
  const { dna } = sim;
  const height = Math.max(0.3, sim.height);
  const release = dna.leaderReleaseHeight ?? 0;
  const maturity = release > 0 ? clamp(height / (2.5 * release), 0, 1.35) : 1;
  const youth = release > 0 ? clamp(1 - height / release, 0, 1) : 0;
  const share = (dna.stemDiameterRatio ?? 0) * (1 + (dna.stemMaturation ?? 0) * 0.62 * (maturity - 1)) * (1 - (dna.juvenileSlenderness ?? 0) * youth * (2 - youth) * 0.75);
  const size = {
    height,
    crownRadius: Math.max(0.15, sim.crownRadius),
    crownBase: Math.min(height * 0.9, Math.max(0, sim.crownBase)),
    trunkRadius: 0,
  };
  size.trunkRadius = Math.max(0.005, share > 0 ? 0.5 * share * height : stemsRadius(sim, breastHeight(size)));
  return size;
}

interface FitCambiumOptions {
  inspect?: (sk: Skeleton, slots: Int32Array, live?: Map<number, number>) => void;
  singleStem: boolean;
  footStems?: number;
  joinedForks?: boolean;
  seed?: number;
  dna?: CambiumDna;
  clearHeight?: number;
  slope?: Slope;
}

interface FittedCambiumSkeleton {
  sim: CambiumTree;
  sp: TreeSpecies;
  size: TreeSize;
  options: FitCambiumOptions;
  src: Skeleton;
  srcN: number;
  sk: Skeleton;
  skCount: number;
  skKids: Uint8Array;
  remap: Int32Array;
  srcOfSub: Int32Array;
  nodeState: Uint8Array;
  sPlanned: Uint8Array;
  sOrder: Uint8Array;
  iso: number;
  depth: number;
  wTier: number;
  isCurtainWeep: boolean;
  isPendulous: boolean;
  isPine: boolean;
  isWhorledConifer: boolean;
  isShrub: boolean;
  isSmallTree: boolean;
  clusters: number;
  pads: number;
  lobeDens: number;
  baseClumpR: number;
  maxInitClumpR: number;
  maxClumpR: number;
  useJoinedForks: boolean;
  dna: CambiumDna;
  cbSeed: number;
  rootFlare: number;
  flareH: number;
  buttSigma: number;
  buttLobes: { angle: number; amp: number }[];
  reviewTree: GrownTree;
  slots: Int32Array;
  live?: Map<number, number>;
}

/** Phase 1 of `fitCambiumToGrownTree`: fit skeleton, trunk girth & buttress geometry (all `reviewGrowth` reads). */
function fitCambiumSkeleton(
  sim: CambiumTree,
  sp: TreeSpecies,
  size: TreeSize,
  _stand: Stand | undefined,
  options: FitCambiumOptions,
  reviewSize: TreeSize = size,
): FittedCambiumSkeleton {
  const src = sim.skeleton;
  const srcN = src.count;
  const weep = sp.weep ?? 0;

  // 1. Measure raw canopy top & pure uniform isotropic scale (zero post-fit spatial warping)
  const bh = breastHeight(size);
  const hf = flareHeight(size, sp.buttress);
  const hostFoot = options.singleStem || options.footStems !== undefined;
  const depth = Math.max(0.05, size.height - size.crownBase);
  const isCurtainWeep = weep >= 0.65;
  const isPendulous = weep >= 0.35 && !isCurtainWeep;

  const isPine = sp.leafKind === "pine";
  const isWhorledConifer = sp.architecture === "conifer" && !isPine;
  const isShrub = sp.architecture === "shrub";
  const isSmallTree = !isShrub && !isWhorledConifer && !isPine && size.height <= 11.0;
  const clusters = clamp(sp.clusters ?? 0, 0, 1);
  const pads = clamp(sp.pads ?? 0, 0, 1);
  const clScale = clusters > 0 ? 1 + 0.32 * clusters : 1;
  const lobeDens = clamp(options.dna?.foliageLobeDensity ?? 0, 0, 1);
  const baseClumpR = clamp(
    (isCurtainWeep ? 0.36 : isPendulous ? 0.34 : isShrub ? 0.56 : size.height <= 7.5 ? 0.68 : isSmallTree ? 0.52 : 0.42) *
      sp.clumpSize *
      clScale *
      (1 - 0.16 * lobeDens) *
      Math.sqrt(size.height / Math.max(0.5, sp.height)),
    0.08,
    Math.max(0.16, Math.min(0.18 * size.crownRadius, 0.16 * Math.max(0.5, depth))),
  );
  const maxInitClumpR = clamp(
    1.42 * baseClumpR,
    0.12,
    Math.max(0.16, Math.min(1.24 * clScale, 0.19 * size.crownRadius, 0.18 * Math.max(0.5, depth))),
  );
  const maxClumpR = clamp(
    (isCurtainWeep ? 1.38 : isShrub || size.height <= 7.5 ? 2.25 : isSmallTree ? 1.85 : isWhorledConifer ? (pads >= 0.6 ? 2.02 : 1.70) : isPine ? 1.72 : 1.62) * baseClumpR,
    0.15,
    Math.max(
      0.18,
      Math.min(
        (isShrub || size.height <= 7.5 ? 1.85 : 1.55) * clScale,
        (isWhorledConifer || isShrub || size.height <= 7.5 ? 0.28 : 0.23) * size.crownRadius,
        (isShrub || size.height <= 7.5 ? 0.24 : 0.22) * Math.max(0.5, depth),
      ),
    ),
  );

  const iso = scaleTo(sim, size.height);

  // 2. Build src children adjacency (flat intrusive lists) to extract clean root-collar stems & continuing order-0 axes
  const firstChild = new Int32Array(srcN).fill(-1);
  const nextSibling = new Int32Array(srcN).fill(-1);
  for (let i = srcN - 1; i >= 1; i--) {
    const p = src.parent[i];
    if (p >= 0) {
      nextSibling[i] = firstChild[p];
      firstChild[p] = i;
    }
  }

  const reqStems = options.singleStem
    ? 1
    : options.footStems !== undefined
      ? clamp(Math.round(options.footStems), 1, 16)
      : undefined;

  // Identify raw basal stems attached to root node 0
  const rootKids: number[] = [];
  for (let ch = firstChild[0]; ch >= 0; ch = nextSibling[ch]) rootKids.push(ch);
  const shrubPlanned = (sim.dna.scaffoldPlanForks ?? 0) >= 1 && sim.dna.basitony > 0.65 && rootKids.length >= 2;
  const effStems = shrubPlanned ? rootKids.length : (reqStems ?? (rootKids.length >= 2 ? rootKids.length : 1));
  const singleClearY = options.singleStem ? Math.max(options.clearHeight ?? size.crownBase, 1.3716) : 0;
  // How far from its middle a shrub's outermost stem leaves the ground: a stool's foot is as wide as it is old, and
  // wider on a kind whose low shoots take root (a `rootFlare` over 0.12).
  const plate = sim.dna.stoolShoots
    ? Math.max(0.03, Math.min(4.42, size.crownRadius) * (0.095 + 0.95 * Math.max(0, sim.dna.rootFlare - 0.12)))
    : Math.min(0.11, Math.max(0.025, size.crownRadius * 0.055));
  // (A tree's stem is carried on through breast height, where its foot is measured. A shrub's stems fork below it.)
  const stemMinTop = shrubPlanned ? 0 : Math.min(size.height * 0.85, Math.max(hostFoot && sp.architecture !== "shrub" ? 1.48 : 0.48, singleClearY));

  let wCap = srcN + 64, wCount = 0;
  let wParent = new Int32Array(wCap), wOrder = new Uint8Array(wCap), wState = new Uint8Array(wCap), wPlanned = new Uint8Array(wCap);
  let wX = new Float64Array(wCap), wY = new Float64Array(wCap), wZ = new Float64Array(wCap), wRadius = new Float64Array(wCap);
  const pushWood = (parent: number, order: number, x: number, y: number, z: number, radius: number, state: number, planned: number): number => {
    if (wCount >= wCap) {
      const next = wCap * 2;
      const gp = new Int32Array(next); gp.set(wParent); wParent = gp;
      const go = new Uint8Array(next); go.set(wOrder); wOrder = go;
      const gs = new Uint8Array(next); gs.set(wState); wState = gs;
      const gpl = new Uint8Array(next); gpl.set(wPlanned); wPlanned = gpl;
      const gx = new Float64Array(next); gx.set(wX); wX = gx;
      const gy = new Float64Array(next); gy.set(wY); wY = gy;
      const gz = new Float64Array(next); gz.set(wZ); wZ = gz;
      const gr = new Float64Array(next); gr.set(wRadius); wRadius = gr;
      wCap = next;
    }
    const idx = wCount++;
    wParent[idx] = parent; wOrder[idx] = order; wState[idx] = state; wPlanned[idx] = planned;
    wX[idx] = x; wY[idx] = y; wZ[idx] = z; wRadius[idx] = radius;
    return idx;
  };
  const remap = new Int32Array(srcN).fill(-1);
  const stemMark = new Int32Array(srcN);
  let stemStamp = 0;

  const promoteStemChain = (startIdx: number): number => {
    const stamp = ++stemStamp;
    let cur = startIdx;
    while (cur >= 0) {
      stemMark[cur] = stamp;
      let next = -1;
      for (let k = firstChild[cur]; k >= 0; k = nextSibling[k]) {
        if (src.order[k] === 0) { next = k; break; }
      }
      if (next < 0 && firstChild[cur] >= 0 && src.y[cur] * iso < stemMinTop) {
        let bestScore = -Infinity;
        for (let k = firstChild[cur]; k >= 0; k = nextSibling[k]) {
          const dy = src.y[k] - src.y[cur];
          const sc = src.radius[k] * (0.55 + 0.45 * clamp(dy / Math.max(0.05, Math.hypot(src.x[k] - src.x[cur], dy, src.z[k] - src.z[cur])), -0.2, 1));
          if (sc > bestScore) {
            bestScore = sc;
            next = k;
          }
        }
      }
      if (next < 0) break;
      cur = next;
    }
    return stamp;
  };

  const simNodeState = sim.nodeState, simNodePlanned = sim.nodePlanned;

  if (effStems >= 2 && rootKids.length >= 1) {
    // Emit simulated root-collar stem subtrees cleanly on a root plate so TreeFoot & FOOT_CUTS match geometry.ts
    const K = effStems;
    const stemCount = Math.min(K, rootKids.length);
    const stkSrc = new Int32Array(srcN + 16), stkPar = new Int32Array(srcN + 16);
    for (let s = 0; s < K; s++) {
      if (s < stemCount) {
        const ch = rootKids[s];
        const baseAz = Math.atan2(src.z[ch], src.x[ch]);
        const rPlate =
          shrubPlanned
            ? plate * Math.sqrt((s + 0.5) / K)
            : sp.architecture === "shrub"
              ? Math.min(0.26, Math.max(0.05, size.crownRadius * 0.18)) * Math.sqrt((s + 0.5) / K)
              : size.trunkRadius * 0.28;
        // (A stool's stem leans from the ground up; the others stand on a short upright foot.)
        const upright = sim.dna.stoolShoots ? 0 : iso;
        const offX = rPlate * Math.cos(baseAz) - src.x[ch] * upright;
        const offZ = rPlate * Math.sin(baseAz) - src.z[ch] * upright;
        const footIdx = pushWood(
          -1, 0, rPlate * Math.cos(baseAz), 0, rPlate * Math.sin(baseAz),
          Math.max(src.radius[ch], src.radius[0] / Math.sqrt(K)), 1, 0,
        );

        const stamp = promoteStemChain(ch);
        let highestStemIdx = footIdx;
        let spTop = 0;
        stkSrc[spTop] = ch; stkPar[spTop++] = footIdx;
        while (spTop > 0) {
          const srcIdx = stkSrc[--spTop], dstParent = stkPar[spTop];
          const isStemAxis = stemMark[srcIdx] === stamp;
          const ord = isStemAxis ? 0 : Math.max(1, src.order[srcIdx]);
          const x = src.x[srcIdx] * iso + offX;
          const y = src.y[srcIdx] * iso;
          const z = src.z[srcIdx] * iso + offZ;
          const dstIdx = pushWood(
            dstParent, ord, x, y, z, src.radius[srcIdx],
            simNodeState ? simNodeState[srcIdx] : 1,
            simNodePlanned && simNodePlanned[srcIdx] ? 1 : 0,
          );
          if (remap[srcIdx] < 0) remap[srcIdx] = dstIdx;
          if (isStemAxis && y > wY[highestStemIdx]) highestStemIdx = dstIdx;
          const mark = spTop;
          for (let k = firstChild[srcIdx]; k >= 0; k = nextSibling[k]) {
            stkSrc[spTop] = k; stkPar[spTop++] = dstIdx;
          }
          // Reverse pushed children so DFS pops them in ascending index order
          for (let lo = mark, hi = spTop - 1; lo < hi; lo++, hi--) {
            const ts = stkSrc[lo]; stkSrc[lo] = stkSrc[hi]; stkSrc[hi] = ts;
            const tp = stkPar[lo]; stkPar[lo] = stkPar[hi]; stkPar[hi] = tp;
          }
        }
        if (wY[highestStemIdx] < stemMinTop) {
          const ext = pushWood(
            highestStemIdx, 0,
            wX[highestStemIdx] + (stemMinTop - wY[highestStemIdx]) * 0.14 * Math.cos(baseAz),
            stemMinTop,
            wZ[highestStemIdx] + (stemMinTop - wY[highestStemIdx]) * 0.14 * Math.sin(baseAz),
            Math.max(0.004, wRadius[highestStemIdx] * 0.72), 1, 0,
          );
          remap[ch] = remap[ch] >= 0 ? remap[ch] : ext;
        }
      } else {
        // Minimal root-collar stub if fewer than `footStems` stems survived
        const az = (s * 2.399963229728653) % (Math.PI * 2);
        const rPlate =
          shrubPlanned
            ? plate * Math.sqrt((s + 0.5) / K)
            : sp.architecture === "shrub"
              ? Math.min(0.26, Math.max(0.05, size.crownRadius * 0.18)) * Math.sqrt((s + 0.5) / K)
              : size.trunkRadius * 0.28;
        const footIdx = pushWood(
          -1, 0, rPlate * Math.cos(az), 0, rPlate * Math.sin(az),
          Math.max(0.006, src.radius[0] / Math.sqrt(K)), 1, 0,
        );
        pushWood(
          footIdx, 0,
          rPlate * Math.cos(az) + stemMinTop * 0.14 * Math.cos(az),
          stemMinTop,
          rPlate * Math.sin(az) + stemMinTop * 0.14 * Math.sin(az),
          Math.max(0.004, (src.radius[0] / Math.sqrt(K)) * 0.72), 1, 0,
        );
      }
    }
  } else {
    // Single-stem (or standard natural trunk) extraction starting at node 0
    const stamp = rootKids.length > 0 ? promoteStemChain(rootKids[0]) : ++stemStamp;
    stemMark[0] = stamp;

    pushWood(-1, 0, 0, 0, 0, src.radius[0], 1, 0);
    remap[0] = 0;

    let highestStemIdx = 0, collarIdx = -1;
    const queue = new Int32Array(srcN + 16);
    let qLen = 0;
    for (let k = 0; k < rootKids.length; k++) queue[qLen++] = rootKids[k];
    // The fit rescales the height, so a limb the simulation kept clear can
    // land just under the host's collar. Raise that limb onto the collar.
    const low = new Int32Array(srcN + 16);
    let lowHead = 0, lowTail = 0;
    const lift = new Float64Array(srcN);
    for (let qi = 0; qi < qLen || lowHead < lowTail; qi++) {
      const raised = qi >= qLen;
      if (raised && collarIdx < 0) break;
      if (raised) queue[qLen++] = low[lowHead++];
      const i = queue[qi];
      const spParent = src.parent[i];
      let dstParent = raised ? collarIdx : spParent >= 0 ? remap[spParent] : 0;
      if (dstParent < 0) continue;

      let y = src.y[i] * iso;
      const onMainStem = stemMark[i] === stamp;
      const ord = onMainStem ? 0 : Math.max(1, src.order[i]);

      // Honor singleStem collar clearance below max(crownBase, 1.3716)
      if (options.singleStem && ord > 0 && wOrder[dstParent] === 0 && wY[dstParent] < singleClearY - 1e-4) {
        if (src.y[spParent] * iso >= 0.75 * singleClearY) low[lowTail++] = i;
        continue;
      }
      if (options.singleStem && ord === 0 && collarIdx < 0 && y > singleClearY && wY[dstParent] < singleClearY) {
        const t = (singleClearY - wY[dstParent]) / (y - wY[dstParent]);
        collarIdx = pushWood(dstParent, 0, 0, singleClearY, 0, wRadius[dstParent] + t * (src.radius[i] - wRadius[dstParent]), 1, 0);
        dstParent = collarIdx;
      }
      // Ease the lift out along the limb so its form and its tips stay put.
      const rise = raised ? singleClearY - src.y[spParent] * iso : (spParent >= 0 ? lift[spParent] : 0);
      if (rise) {
        const step = Math.hypot(src.x[i] - src.x[spParent], src.y[i] - src.y[spParent], src.z[i] - src.z[spParent]) * iso;
        const rest = Math.max(0, rise - step / 6);
        y += rest;
        if (rest) lift[i] = rest;
      }

      const upright = options.singleStem && ord === 0 && y <= singleClearY;
      const x = upright ? 0 : src.x[i] * iso;
      const z = upright ? 0 : src.z[i] * iso;
      const dstIdx = pushWood(
        dstParent, ord, x, y, z, src.radius[i],
        simNodeState ? simNodeState[i] : 1,
        simNodePlanned && simNodePlanned[i] ? 1 : 0,
      );
      remap[i] = dstIdx;
      if (ord === 0 && y > wY[highestStemIdx]) highestStemIdx = dstIdx;

      for (let ch = firstChild[i]; ch >= 0; ch = nextSibling[ch]) queue[qLen++] = ch;
    }

    // Ensure main order-0 trunk reaches at least stemMinTop
    if (wY[highestStemIdx] < stemMinTop) {
      pushWood(
        highestStemIdx, 0,
        options.singleStem ? 0 : wX[highestStemIdx],
        stemMinTop,
        options.singleStem ? 0 : wZ[highestStemIdx],
        Math.max(0.004, wRadius[highestStemIdx] * 0.72), 1, 0,
      );
    }
  }

  // 3. Subdivide every `order === 0` segment at `FOOT_CUTS` / flare / breast cuts so geometry.ts & foot.ts agree within < 5 mm
  // (Not beside breast height, nor on a bush beside a node of its own: a piece of next to no length bends into a knuckle.)
  const beside = sim.dna.stoolShoots ? 0.006 * size.height : 1e-5;
  const cuts = [...(hostFoot ? FOOT_CUTS : [0.25 * hf, 0.65 * hf, 1.5 * hf]).filter((cut) => Math.abs(cut - bh) > beside), bh].sort((a, b) => a - b);
  let sCap = wCount + 64, sCount = 0;
  let sParent = new Int32Array(sCap), sOrder = new Uint8Array(sCap), sState = new Uint8Array(sCap), sPlanned = new Uint8Array(sCap);
  let sX = new Float64Array(sCap), sY = new Float64Array(sCap), sZ = new Float64Array(sCap), sRadius = new Float64Array(sCap);
  const pushSub = (parent: number, order: number, x: number, y: number, z: number, radius: number, state: number, planned: number): number => {
    if (sCount >= sCap) {
      const next = sCap * 2;
      const gp = new Int32Array(next); gp.set(sParent); sParent = gp;
      const go = new Uint8Array(next); go.set(sOrder); sOrder = go;
      const gs = new Uint8Array(next); gs.set(sState); sState = gs;
      const gpl = new Uint8Array(next); gpl.set(sPlanned); sPlanned = gpl;
      const gx = new Float64Array(next); gx.set(sX); sX = gx;
      const gy = new Float64Array(next); gy.set(sY); sY = gy;
      const gz = new Float64Array(next); gz.set(sZ); sZ = gz;
      const gr = new Float64Array(next); gr.set(sRadius); sRadius = gr;
      sCap = next;
    }
    const idx = sCount++;
    sParent[idx] = parent; sOrder[idx] = order; sState[idx] = state; sPlanned[idx] = planned;
    sX[idx] = x; sY[idx] = y; sZ[idx] = z; sRadius[idx] = radius;
    return idx;
  };
  const subMap = new Int32Array(wCount).fill(-1);
  for (let i = 0; i < wCount; i++) {
    const wp = wParent[i], wo = wOrder[i], wx = wX[i], wy = wY[i], wz = wZ[i], wr = wRadius[i], ws = wState[i];
    let pIdx = wp < 0 ? -1 : subMap[wp];
    if (pIdx >= 0 && wo === 0 && sOrder[pIdx] === 0 && wy > sY[pIdx] + 1e-5) {
      const sx0 = sX[pIdx], sy0 = sY[pIdx], sz0 = sZ[pIdx], sr0 = sRadius[pIdx];
      for (let ci = 0; ci < cuts.length; ci++) {
        const cut = cuts[ci];
        if (cut <= sy0 + beside || cut >= wy - beside) continue;
        const t = (cut - sy0) / (wy - sy0);
        const upright = options.singleStem && cut <= singleClearY;
        pIdx = pushSub(
          pIdx, 0,
          upright ? 0 : sx0 + t * (wx - sx0),
          cut,
          upright ? 0 : sz0 + t * (wz - sz0),
          sr0 + t * (wr - sr0),
          ws, 0,
        );
      }
    }
    subMap[i] = pushSub(pIdx, wo, wx, wy, wz, wr, ws, wPlanned[i]);
  }

  // 4. Build the skeleton and normalize its cross-sectional area at breast height.
  const skCount = sCount;
  const srcOfSub = new Int32Array(skCount).fill(-1);
  for (let i = 0; i < srcN; i++) {
    if (remap[i] >= 0) srcOfSub[subMap[remap[i]]] = i;
  }
  const nodeState = new Uint8Array(skCount);
  const sk: Skeleton = {
    count: skCount,
    x: new Float32Array(skCount),
    y: new Float32Array(skCount),
    z: new Float32Array(skCount),
    radius: new Float32Array(skCount),
    parent: new Int32Array(skCount),
    order: new Uint8Array(skCount),
    limb: new Int32Array(skCount),
    along: new Float32Array(skCount),
  };

  // One map sizes all of the wood, whoever asks for the tree: a twig keeps the size it grew, the stems together get the
  // area asked for at breast height (`TreeSize.trunkRadius`), and between the two radii follow r -> tip * (r / tip)^gamma.
  // Every fork keeps the order it grew with, and the area carried through it: a power only changes the pipe exponent.
  const wTier = sim.dna.whorlTiering ?? 0;
  const atBreast: number[] = [];
  for (let i = 0; i < skCount; i++) {
    const p = sParent[i], ord = sOrder[i], nx = sX[i], ny = sY[i], nz = sZ[i];
    nodeState[i] = sState[i];
    sk.x[i] = nx;
    sk.y[i] = ny;
    sk.z[i] = nz;
    sk.parent[i] = p;
    sk.order[i] = ord;
    sk.radius[i] = Math.max(0.0018, sRadius[i]);

    if (p < 0) {
      sk.limb[i] = i;
      sk.along[i] = 0;
    } else {
      sk.along[i] = sk.along[p] + Math.hypot(nx - sX[p], ny - sY[p], nz - sZ[p]);
      sk.limb[i] = ord > 0 && sOrder[p] === 0 ? i : sk.limb[p];
      // (A stem is cut at breast height, so only the stretch that ends there counts.)
      if (ord === 0 && sY[p] < bh && ny >= bh) {
        const t = clamp((bh - sY[p]) / Math.max(1e-5, ny - sY[p]), 0, 1);
        atBreast.push(sk.radius[p] + t * (sk.radius[i] - sk.radius[p]));
      }
    }
  }
  if (!atBreast.length) {
    let thickest = 0;
    for (let i = 0; i < skCount; i++) if (sk.order[i] === 0) thickest = Math.max(thickest, sk.radius[i]);
    atBreast.push(Math.max(1e-3, thickest));
  }
  const skKids = new Uint8Array(skCount);
  for (let i = 1; i < skCount; i++) if (sk.parent[i] >= 0) skKids[sk.parent[i]] = 1;

  // (A seedling's stem can be asked for as thin as a grown tree's twig: its own twigs are thinner still.)
  const tipR = Math.min(sim.dna.tipRadiusMm * 0.001, (0.5 * size.trunkRadius) / Math.sqrt(atBreast.length), 0.7 * Math.min(...atBreast));
  const sized = (r: number, gamma: number): number => (r > tipR ? tipR * Math.pow(r / tipR, gamma) : r);
  let lo = 0, hi = 6;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    let area = 0;
    for (const r of atBreast) area += sized(r, mid) ** 2;
    if (area < size.trunkRadius ** 2) lo = mid;
    else hi = mid;
  }
  const gamma = 0.5 * (lo + hi);
  // Under breast height the stem swells to its roots. (A host's own foot is drawn there instead: foot.ts.)
  const bTaper = sim.dna.boleTaper ?? 0;
  const swell = (y: number): number => {
    const u = clamp(1 - y / bh, 0, 1);
    const roots = hostFoot ? 0 : (0.24 + 0.22 * bTaper) * sim.dna.rootFlare * Math.pow(u, bTaper > 0 ? 2.4 : 3);
    return (1 + roots) * (1 + 0.26 * bTaper * Math.pow(u, 1.6));
  };
  const maxTerminalR = isPine ? 0.0052 : 0.0042;
  for (let i = 0; i < skCount; i++) {
    let r = sized(sk.radius[i], gamma);
    if (sk.order[i] === 0) r *= swell(sk.y[i]);
    else if (!skKids[i] && sk.order[i] >= 2) r = Math.min(r, maxTerminalR);
    sk.radius[i] = Math.max(0.0015, r);
  }
  // (The map above turned the exponent that holds at a fork into this one.)
  taperRuns(sk, sim.dna.pipeExponent / Math.max(0.2, gamma));
  slenderEnds(sk, (i) => sPlanned[i] !== 0);
  // Remap indices inside `remap` through `subMap` for clump attachment
  for (let i = 0; i < srcN; i++) {
    if (remap[i] >= 0) remap[i] = subMap[remap[i]];
  }
  // Enforce monotonic parent >= child radius invariant
  for (let i = skCount - 1; i >= 1; i--) {
    const p = sk.parent[i];
    if (p >= 0 && sk.radius[p] < sk.radius[i]) sk.radius[p] = sk.radius[i];
  }

  let slots = new Int32Array(0);
  if (sim.scaffoldSlots) {
    slots = new Int32Array(skCount);
    const scSlots = sim.scaffoldSlots;
    for (let i = 0; i < skCount; i++) {
      const k = srcOfSub[i];
      if (k >= 0) slots[i] = scSlots[k] ?? 0;
    }
    if (options.inspect) options.inspect(sk, slots, sim.liveScaffold);
  }

  const useJoinedForks = options.joinedForks ?? true;
  const dna = options.dna ?? sim.dna;
  const cbSeed = options.seed ?? sim.seed;
  const rBole = Math.max(0.02, size.trunkRadius);
  const rootFlare = dna.rootFlare;
  const flareH = clamp(0.16 + 0.65 * rBole, 0.18, 0.50);
  const lowPrimaries: { ang: number; y: number; r: number }[] = [];
  for (let i = 1; i < skCount; i++) {
    const p = sk.parent[i];
    if (p >= 0 && sk.order[p] === 0 && sk.order[i] === 1 && nodeState[i] === 1) {
      lowPrimaries.push({ ang: Math.atan2(sk.z[i], sk.x[i]), y: sk.y[i], r: sk.radius[i] });
    }
  }
  lowPrimaries.sort((a, b) => a.y - b.y || b.r - a.r);
  const buttCount = 4 + Math.floor(hash01(cbSeed, 19) * 3) + Math.round(2 * rootFlare);
  const buttLobes: { angle: number; amp: number }[] = [];
  const usedAngles: number[] = [];
  for (const lp of lowPrimaries) {
    if (buttLobes.length >= Math.min(4, buttCount)) break;
    const tooClose = usedAngles.some((ua) => Math.abs(Math.atan2(Math.sin(lp.ang - ua), Math.cos(lp.ang - ua))) < 0.55);
    if (!tooClose) {
      usedAngles.push(lp.ang);
      buttLobes.push({
        angle: lp.ang + (hash01(cbSeed + buttLobes.length, 23) - 0.5) * 0.22,
        amp: 0.65 + 0.35 * hash01(cbSeed + buttLobes.length, 47),
      });
    }
  }
  for (let b = buttLobes.length; b < buttCount; b++) {
    let bestAng = ((b + (hash01(cbSeed + b, 31) - 0.5) * 0.5) * Math.PI * 2) / buttCount;
    let bestSep = -1;
    for (let cand = 0; cand < 8; cand++) {
      const a = ((cand + hash01(cbSeed + b * 7 + cand, 37) * 0.7) * Math.PI * 2) / 8;
      const minSep =
        usedAngles.length === 0
          ? 2
          : Math.min(...usedAngles.map((ua) => Math.abs(Math.atan2(Math.sin(a - ua), Math.cos(a - ua)))));
      if (minSep > bestSep) {
        bestSep = minSep;
        bestAng = a;
      }
    }
    usedAngles.push(bestAng);
    buttLobes.push({
      angle: bestAng,
      amp: 0.42 + 0.52 * hash01(cbSeed + b, 47),
    });
  }
  const buttSigma = Math.max(0.22, ((Math.PI * 2) / buttCount) * 0.22);

  // Lightweight skeleton-only tree sufficient for `reviewGrowth` / `splitNearWoodPieces(..., onlyNodes)`.
  const reviewTree = {
    size: reviewSize,
    skeleton: sk,
    nodeState,
    clumps: {
      count: 0,
      x: new Float32Array(0), y: new Float32Array(0), z: new Float32Array(0), radius: new Float32Array(0),
      nx: new Float32Array(0), ny: new Float32Array(0), nz: new Float32Array(0),
      node: new Int32Array(0), depth: new Float32Array(0),
      tx: new Float32Array(0), ty: new Float32Array(0), tz: new Float32Array(0),
    },
    forkSections: "areaWeighted" as const,
    ...(useJoinedForks ? { joinedForks: true } : {}),
    ...(sp.buttress ? { buttress: sp.buttress } : {}),
    ...(options.singleStem ? { singleStem: true } : {}),
    cambium: {
      ...(sim.scaffold ? { scaffold: sim.scaffold } : {}),
      rootFlare,
      flareH,
      buttSigma,
      buttLobes,
      ...(options.slope ? { slope: options.slope } : {}),
    } as CambiumNativeData,
  };

  return {
    sim, sp, size, options, src, srcN, sk, skCount, skKids, remap, srcOfSub, nodeState, sPlanned, sOrder,
    iso, depth, wTier, isCurtainWeep, isPendulous, isPine, isWhorledConifer, isShrub, isSmallTree,
    clusters, pads, lobeDens, baseClumpR, maxInitClumpR, maxClumpR,
    useJoinedForks, dna, cbSeed, rootFlare, flareH, buttSigma, buttLobes, reviewTree, slots, live: sim.liveScaffold,
  };
}

/** Phase 2 of `fitCambiumToGrownTree`: build fitted clumps, grafts, twigs, and light volume (run only on winning tree). */
function finishFitCambiumTree(state: FittedCambiumSkeleton): GrownTree {
  const {
    sim, sp, size, options, src, srcN, sk, skCount, skKids, remap, srcOfSub, nodeState, sPlanned, sOrder,
    iso, depth, wTier, isCurtainWeep, isPendulous, isPine, isWhorledConifer, isShrub, isSmallTree,
    clusters, pads, lobeDens, baseClumpR, maxInitClumpR, maxClumpR,
    useJoinedForks, dna, cbSeed, rootFlare, flareH, buttSigma, buttLobes,
  } = state;
  let tw = sim.twigs;
  // Foliage goes with a limb that the host's collar had no room for.
  if (options.singleStem) {
    const held = Array.from(tw.nodeIndex.subarray(0, tw.count).keys()).filter(k => remap[tw.nodeIndex[k]] >= 0);
    if (held.length < tw.count) {
      const pick = (v: unknown, name: string) => {
        if (!ArrayBuffer.isView(v)) return v;
        const from = v as Float32Array, n = name === "sunVis4" ? 4 : 1;
        const to = new (v.constructor as Float32ArrayConstructor)(held.length * n);
        for (let k = 0; k < held.length; k++) for (let c = 0; c < n; c++) to[k * n + c] = from[held[k] * n + c];
        return to;
      };
      tw = { ...(Object.fromEntries(Object.entries(tw).map(([name, v]) => [name, pick(v, name)])) as unknown as CambiumTree["twigs"]), count: held.length };
    }
  }

  // 5. Build foliage `Clumps` aligned isotropically to grown skeleton nodes & twig rays (flat SOA, zero object churn)
  const built = buildFittedClumps(
    sim, sp, size, options, src, srcN, tw, sk, skCount, skKids, remap, nodeState,
    iso, depth, wTier, isCurtainWeep, isPendulous, isPine, isWhorledConifer, isShrub, isSmallTree,
    clusters, pads, lobeDens, baseClumpR, maxInitClumpR, maxClumpR,
  );
  if (!built.clumps) {
    return {
      size,
      skeleton: sk,
      nodeState,
      ...(built.grafts ? { grafts: built.grafts } : {}),
      clumps: {
        count: 0,
        x: new Float32Array(0),
        y: new Float32Array(0),
        z: new Float32Array(0),
        radius: new Float32Array(0),
        nx: new Float32Array(0),
        ny: new Float32Array(0),
        nz: new Float32Array(0),
        node: new Int32Array(0),
        depth: new Float32Array(0),
        tx: new Float32Array(0),
        ty: new Float32Array(0),
        tz: new Float32Array(0),
      },
      forkSections: "areaWeighted",
      ...(sp.buttress ? { buttress: sp.buttress } : {}),
      ...(options.singleStem ? { singleStem: true } : {}),
    };
  }
  const { clumps, clumpEthylene, grafts } = built;

  // 6. Preserve standalone Cambium structural & optical data (3D twigs, 3D light volume, vascular buttresses)
  const nodeSunVis4 = new Float32Array(skCount * 4);
  const hasSimSv = Boolean(sim.nodeSunVis4 && sim.nodeSunVis4.length >= srcN * 4);
  for (let i = 0; i < skCount; i++) {
    const o4 = i * 4;
    const sIdx = srcOfSub[i];
    if (hasSimSv && sIdx >= 0) {
      const s4 = sIdx * 4;
      nodeSunVis4[o4] = sim.nodeSunVis4[s4];
      nodeSunVis4[o4 + 1] = sim.nodeSunVis4[s4 + 1];
      nodeSunVis4[o4 + 2] = sim.nodeSunVis4[s4 + 2];
      nodeSunVis4[o4 + 3] = sim.nodeSunVis4[s4 + 3];
    } else if (sk.parent[i] >= 0) {
      const p4 = sk.parent[i] * 4;
      nodeSunVis4[o4] = nodeSunVis4[p4];
      nodeSunVis4[o4 + 1] = nodeSunVis4[p4 + 1];
      nodeSunVis4[o4 + 2] = nodeSunVis4[p4 + 2];
      nodeSunVis4[o4 + 3] = nodeSunVis4[p4 + 3];
    } else {
      nodeSunVis4[o4] = nodeSunVis4[o4 + 1] = nodeSunVis4[o4 + 2] = nodeSunVis4[o4 + 3] = 1;
    }
  }

  const tc = tw.count;
  const twigs: CambiumNativeData["twigs"] = {
    count: tc,
    nodeIndex: new Int32Array(tc),
    boneT: new Float32Array(tc),
    x: new Float32Array(tc),
    y: new Float32Array(tc),
    z: new Float32Array(tc),
    dx: new Float32Array(tc),
    dy: new Float32Array(tc),
    dz: new Float32Array(tc),
    upx: new Float32Array(tc),
    upy: new Float32Array(tc),
    upz: new Float32Array(tc),
    lobeNx: new Float32Array(tc),
    lobeNy: new Float32Array(tc),
    lobeNz: new Float32Array(tc),
    scale: new Float32Array(tc),
    sky: new Float32Array(tc),
    crownShell: new Float32Array(tc),
    variant: new Uint8Array(tc),
    sunVis4: new Float32Array(tc * 4),
  };
  for (let k = 0; k < tc; k++) {
    const twNode = tw.nodeIndex[k];
    const dstNode = twNode >= 0 && twNode < srcN ? remap[twNode] : -1;
    const attach = dstNode >= 0 ? dstNode : 0;
    const offX = dstNode >= 0 ? sk.x[attach] - src.x[twNode] * iso : 0;
    const offZ = dstNode >= 0 ? sk.z[attach] - src.z[twNode] * iso : 0;
    const px = tw.x[k] * iso + offX;
    const offY = options.singleStem && dstNode >= 0 ? sk.y[attach] - src.y[twNode] * iso : 0;
    const pz = tw.z[k] * iso + offZ;
    const py = Math.max(0.02 + riseAt(options.slope, px, pz), tw.y[k] * iso + offY);
    twigs.nodeIndex[k] = attach;
    const pNode = sk.parent[attach];
    if (pNode >= 0) {
      const sx = sk.x[attach] - sk.x[pNode];
      const sy = sk.y[attach] - sk.y[pNode];
      const sz = sk.z[attach] - sk.z[pNode];
      const sl2 = sx * sx + sy * sy + sz * sz;
      twigs.boneT[k] =
        sl2 > 1e-8
          ? clamp(((px - sk.x[pNode]) * sx + (py - sk.y[pNode]) * sy + (pz - sk.z[pNode]) * sz) / sl2, 0, 1)
          : 1;
    } else {
      twigs.boneT[k] = 1;
    }
    twigs.x[k] = px;
    twigs.y[k] = py;
    twigs.z[k] = pz;
    const tdL = Math.hypot(tw.dx[k], tw.dy[k], tw.dz[k]);
    twigs.dx[k] = tdL > 1e-8 ? tw.dx[k] / tdL : 0;
    twigs.dy[k] = tdL > 1e-8 ? tw.dy[k] / tdL : 1;
    twigs.dz[k] = tdL > 1e-8 ? tw.dz[k] / tdL : 0;
    const tuL = Math.hypot(tw.ux[k], tw.uy[k], tw.uz[k]);
    twigs.upx[k] = tuL > 1e-8 ? tw.ux[k] / tuL : 0;
    twigs.upy[k] = tuL > 1e-8 ? tw.uy[k] / tuL : 1;
    twigs.upz[k] = tuL > 1e-8 ? tw.uz[k] / tuL : 0;
    const lnL = Math.hypot(tw.lobeNx[k], tw.lobeNy[k], tw.lobeNz[k]);
    twigs.lobeNx[k] = lnL > 1e-8 ? tw.lobeNx[k] / lnL : 0;
    twigs.lobeNy[k] = lnL > 1e-8 ? tw.lobeNy[k] / lnL : 1;
    twigs.lobeNz[k] = lnL > 1e-8 ? tw.lobeNz[k] / lnL : 0;
    twigs.scale[k] = sprayScaleAt(sim.dna, tw.scale[k], iso);
    twigs.sky[k] = tw.sky[k];
    twigs.crownShell[k] = tw.crownShell ? tw.crownShell[k] : 0.7;
    twigs.variant[k] = Math.min(2, Math.floor((tw.seedVar[k] ?? 0) * 3)) & 3;
    const k4 = k * 4;
    if (tw.sunVis4 && k4 + 3 < tw.sunVis4.length) {
      twigs.sunVis4[k4] = tw.sunVis4[k4];
      twigs.sunVis4[k4 + 1] = tw.sunVis4[k4 + 1];
      twigs.sunVis4[k4 + 2] = tw.sunVis4[k4 + 2];
      twigs.sunVis4[k4 + 3] = tw.sunVis4[k4 + 3];
    } else {
      twigs.sunVis4[k4] = twigs.sunVis4[k4 + 1] = twigs.sunVis4[k4 + 2] = twigs.sunVis4[k4 + 3] = tw.sky[k];
    }
  }

  const plannedOut = new Uint8Array(skCount);
  const maxOrd = sim.scaffold ? 0 : 2;
  for (let i = 0; i < skCount; i++) plannedOut[i] = sPlanned[i] || sOrder[i] <= maxOrd ? 1 : 0;
  const lv = sim.lightVolume;
  const cambium: CambiumNativeData = {
    ...(sim.scaffold ? { scaffold: sim.scaffold } : {}),
    ...(sim.shyness ? { shyness: sim.shyness } : {}),
    seed: cbSeed,
    rootFlare,
    tipRadiusM: dna.tipRadiusMm * 0.001,
    twigForm: dna.twigForm,
    leafScaleCm: dna.leafScaleCm,
    leafDroop: dna.leafDroop,
    flareH,
    buttSigma,
    buttLobes,
    ...(options.slope ? { slope: options.slope } : {}),
    nodeSunVis4,
    planned: plannedOut,
    twigs,
    lightVolume: {
      nx: lv.nx,
      ny: lv.ny,
      nz: lv.nz,
      min: [lv.min[0] * iso, lv.min[1] * iso, lv.min[2] * iso],
      size: [Math.max(0.2, lv.size[0] * iso), Math.max(0.2, lv.size[1] * iso), Math.max(0.2, lv.size[2] * iso)],
      atlasWidth: lv.atlasWidth,
      atlasHeight: lv.atlasHeight,
      data: new Uint8Array(lv.data),
    },
  };

  return {
    size,
    skeleton: sk,
    clumps,
    nodeState,
    clumpEthylene,
    ...(grafts ? { grafts } : {}),
    forkSections: "areaWeighted",
    ...(useJoinedForks ? { joinedForks: true } : {}),
    ...(sp.buttress ? { buttress: sp.buttress } : {}),
    ...(sp.pads || sp.clusters || sp.sprayHang
      ? { habit: { pads: sp.pads, clusters: sp.clusters, sprayHang: sp.sprayHang } }
      : {}),
    ...(options.singleStem ? { singleStem: true } : {}),
    cambium,
  };
}

function fitCambiumToGrownTree(
  sim: CambiumTree,
  sp: TreeSpecies,
  size: TreeSize,
  stand: Stand | undefined,
  options: FitCambiumOptions,
): GrownTree {
  return finishFitCambiumTree(fitCambiumSkeleton(sim, sp, size, stand, options));
}

/** Build foliage `Clumps` and `TreeGrafts` from the fitted skeleton & twigs (split out of `fitCambiumToGrownTree` for V8 TurboFan optimization). */
function buildFittedClumps(
  sim: CambiumTree,
  sp: TreeSpecies,
  size: TreeSize,
  options: { singleStem: boolean; seed?: number; dna?: CambiumDna; slope?: Slope },
  src: Skeleton,
  srcN: number,
  tw: CambiumTree["twigs"],
  sk: Skeleton,
  skCount: number,
  skKids: Uint8Array,
  remap: Int32Array,
  nodeState: Uint8Array,
  iso: number,
  depth: number,
  wTier: number,
  isCurtainWeep: boolean,
  isPendulous: boolean,
  isPine: boolean,
  isWhorledConifer: boolean,
  isShrub: boolean,
  isSmallTree: boolean,
  clusters: number,
  pads: number,
  lobeDens: number,
  baseClumpR: number,
  maxInitClumpR: number,
  maxClumpR: number,
): { clumps?: Clumps; clumpEthylene?: Float32Array; grafts?: TreeGrafts } {
  const maxPool = tw.count + skCount;
  const pNode = new Int32Array(maxPool);
  const pX = new Float64Array(maxPool), pY = new Float64Array(maxPool), pZ = new Float64Array(maxPool);
  const pR = new Float64Array(maxPool), pBaseR = new Float64Array(maxPool), pInitArea = new Float64Array(maxPool);
  const pTx = new Float64Array(maxPool), pTy = new Float64Array(maxPool), pTz = new Float64Array(maxPool);
  const pNx = new Float64Array(maxPool), pNy = new Float64Array(maxPool), pNz = new Float64Array(maxPool);
  const pSky = new Float64Array(maxPool), pEth = new Float64Array(maxPool);
  let poolCount = 0;

  const coveredNodes = new Uint8Array(skCount);
  const twMax = tw.count;
  const gNode = new Int32Array(twMax);
  const gX = new Float32Array(twMax), gY = new Float32Array(twMax), gZ = new Float32Array(twMax);
  const gDx = new Float32Array(twMax), gDy = new Float32Array(twMax), gDz = new Float32Array(twMax);
  const gUx = new Float32Array(twMax), gUy = new Float32Array(twMax), gUz = new Float32Array(twMax);
  const gScale = new Float32Array(twMax), gEth = new Float32Array(twMax), gSunVis = new Float32Array(twMax);
  const gKindArr = new Uint8Array(twMax);
  let gc = 0;

  if (tw.count > 0) {
    const wTw = isCurtainWeep ? 0.65 : isShrub || size.height <= 7.5 ? 0.52 : 0.44;
    const checkDup = !isCurtainWeep && !isShrub;
    const spotHead = checkDup ? new Int32Array(skCount).fill(-1) : undefined;
    const spotNext = checkDup ? new Int32Array(twMax) : undefined;
    const spX = checkDup ? new Float64Array(twMax) : undefined;
    const spY = checkDup ? new Float64Array(twMax) : undefined;
    const spZ = checkDup ? new Float64Array(twMax) : undefined;
    let spCount = 0;
    const minDup2 = (0.10 * baseClumpR) ** 2;
    const seedKey = hashSeed(options.seed ?? 1);
    const coniferTree = isPine || isWhorledConifer;
    const matureEnough = sim.years >= 10 || size.height >= 4.0;
    const ul = options.dna?.undersideLift ?? 0;
    const vaultFilter = Boolean(sim.scaffold && ul > 0.145 && (options.dna?.basitony ?? 0) < 0.45);
    const ulRamp = vaultFilter ? clamp((ul - 0.12) / 0.36, 0, 1) : 0;
    const vaultTopY = size.crownBase + (0.36 + 0.18 * ulRamp) * depth;
    const vaultRad = (0.48 + 0.18 * ulRamp) * size.crownRadius;
    const vaultSky = 0.56 + 0.34 * ulRamp;
    const limbShelfY = wTier > 0 ? new Float32Array(skCount) : undefined;
    if (limbShelfY) {
      for (let i = 0; i < skCount; i++) {
        const lm = sk.limb[i];
        limbShelfY[i] = sk.order[i] >= 1 && lm >= 0 ? 0.55 * sk.y[i] + 0.45 * sk.y[lm] : sk.y[i];
      }
    }
    const hasEth = Boolean(tw.ethylene), hasSunVis4 = Boolean(tw.sunVis4);
    for (let k = 0; k < tw.count; k++) {
      const twNode = tw.nodeIndex[k];
      const dstNode = twNode >= 0 && twNode < srcN ? remap[twNode] : -1;
      const attach = dstNode >= 0 ? dstNode : 0;
      const offX = dstNode >= 0 ? sk.x[attach] - src.x[twNode] * iso : 0;
      const offZ = dstNode >= 0 ? sk.z[attach] - src.z[twNode] * iso : 0;
      const txIso = tw.x[k] * iso + offX;
      const offY = options.singleStem && dstNode >= 0 ? sk.y[attach] - src.y[twNode] * iso : 0;
      const tyIso = tw.y[k] * iso + offY;
      const tzIso = tw.z[k] * iso + offZ;
      const dLen = Math.hypot(tw.dx[k], tw.dy[k], tw.dz[k]);
      const td0 = dLen > 1e-8 ? tw.dx[k] / dLen : 0;
      const td1 = dLen > 1e-8 ? tw.dy[k] / dLen : 1;
      const td2 = dLen > 1e-8 ? tw.dz[k] / dLen : 0;
      const uLen = Math.hypot(tw.ux[k], tw.uy[k], tw.uz[k]);
      const tu0 = uLen > 1e-8 ? tw.ux[k] / uLen : 0;
      const tu1 = uLen > 1e-8 ? tw.uy[k] / uLen : 1;
      const tu2 = uLen > 1e-8 ? tw.uz[k] / uLen : 0;
      const eth = hasEth ? clamp(tw.ethylene![k], 0, 1) : 0;
      const sunBase = k * 4;
      const sunMean = hasSunVis4
        ? clamp(0.25 * (tw.sunVis4[sunBase] + tw.sunVis4[sunBase + 1] + tw.sunVis4[sunBase + 2] + tw.sunVis4[sunBase + 3]), 0, 1)
        : clamp(tw.sky[k], 0, 1);

      if (dstNode >= 0 && nodeState[attach] !== 2) {
        const ground = 0.02 + riseAt(options.slope, txIso, tzIso);
        const gYVal = Math.max(ground, dstNode > 0 ? sk.y[attach] : tyIso);
        const hShare = gYVal / Math.max(0.5, size.height);
        const reproHash = (((k * 2654435761) ^ seedKey) >>> 0) / 4294967296;
        let gKind = 0;
        if (matureEnough && tw.sky[k] >= 0.45 && eth < 0.65) {
          if (coniferTree && hShare >= 0.42 && reproHash < 0.15) gKind = 1;
          else if (!coniferTree && hShare >= 0.35 && reproHash < 0.10) gKind = 2;
        }
        gNode[gc] = attach;
        gX[gc] = txIso;
        gY[gc] = Math.max(ground, tyIso);
        gZ[gc] = tzIso;
        gDx[gc] = td0; gDy[gc] = td1; gDz[gc] = td2;
        gUx[gc] = tu0; gUy[gc] = tu1; gUz[gc] = tu2;
        gScale[gc] = clamp(tw.scale[k], 0.45, 1.45);
        gEth[gc] = eth;
        gSunVis[gc] = sunMean;
        gKindArr[gc] = gKind;
        gc++;
      }

      const shellFine = 1.04 - 0.30 * clamp(tw.sky[k], 0, 1);
      // (A clump is so much leaf, not one spray: smaller sprays, and more of them, make no smaller clumps.)
      const sprayOf = options.dna?.weeps === undefined ? 1 : agedSpray(size.height);
      let rk = clamp(baseClumpR * shellFine * clamp(tw.scale[k] / sprayOf, 0.76, 1.22), 0.08, maxInitClumpR);
      if (wTier > 0 && dstNode >= 0 && sk.order[attach] >= 1) rk = Math.max(0.08, rk * (1 - 0.10 * wTier));
      const tipAdvance = dstNode >= 0 && !skKids[attach] && !isCurtainWeep ? 0.22 * rk : 0;
      const cx = (dstNode >= 0 ? (1 - wTw) * sk.x[attach] + wTw * txIso : txIso) + td0 * tipAdvance;
      let cyRaw = (dstNode >= 0 ? (1 - wTw) * sk.y[attach] + wTw * tyIso : tyIso) + td1 * tipAdvance;
      if (limbShelfY && dstNode >= 0 && sk.order[attach] >= 1) {
        cyRaw = cyRaw + 0.34 * wTier * (limbShelfY[attach] - cyRaw);
      }
      const cz = (dstNode >= 0 ? (1 - wTw) * sk.z[attach] + wTw * tzIso : tzIso) + td2 * tipAdvance;
      const cy = Math.max(
        isCurtainWeep ? Math.max(0.38, rk * 0.90 + 0.04) : rk * 0.98 + 0.01,
        cyRaw,
      );
      if (checkDup && dstNode >= 0) {
        let dup = false;
        for (let q = spotHead![attach]; q >= 0; q = spotNext![q]) {
          const dx = cx - spX![q], dy = cy - spY![q], dz = cz - spZ![q];
          if (dx * dx + dy * dy + dz * dz < minDup2) {
            dup = true;
            break;
          }
        }
        if (dup) continue;
        const si = spCount++;
        spX![si] = cx; spY![si] = cy; spZ![si] = cz;
        spotNext![si] = spotHead![attach];
        spotHead![attach] = si;
      }
      coveredNodes[attach] = 1;
      if (vaultFilter && cy < vaultTopY && Math.hypot(cx, cz) < vaultRad && tw.sky[k] < vaultSky) continue;
      const pi = poolCount++;
      pNode[pi] = attach;
      pX[pi] = cx; pY[pi] = cy; pZ[pi] = cz;
      pR[pi] = rk; pBaseR[pi] = rk; pInitArea[pi] = rk * rk;
      pTx[pi] = td0; pTy[pi] = td1; pTz[pi] = td2;
      pNx[pi] = tw.lobeNx[k]; pNy[pi] = tw.lobeNy[k]; pNz[pi] = tw.lobeNz[k];
      pSky[pi] = tw.sky[k]; pEth[pi] = eth;
    }
  }

  // Guarantee zero naked terminal branch tips: every living terminal branch tip carries a clump (dead snag stubs stay bare!)
  const termStart = poolCount;
  const midY = 0.5 * (size.crownBase + size.height);
  for (let i = 1; i < skCount; i++) {
    if (skKids[i] || sk.order[i] < 1 || nodeState[i] === 2) continue;
    if (coveredNodes[i]) continue;
    const p = sk.parent[i];
    if (p >= 0 && coveredNodes[p]) {
      const dx = sk.x[i] - sk.x[p], dy = sk.y[i] - sk.y[p], dz = sk.z[i] - sk.z[p];
      if (dx * dx + dy * dy + dz * dz <= 0.35 * 0.35) continue;
    }
    let td0 = 0, td1 = 1, td2 = 0;
    if (p >= 0) {
      const dx = sk.x[i] - sk.x[p], dy = sk.y[i] - sk.y[p], dz = sk.z[i] - sk.z[p], l = Math.hypot(dx, dy, dz);
      if (l > 1e-8) { td0 = dx / l; td1 = dy / l; td2 = dz / l; }
    }
    const ox = sk.x[i], oy = sk.y[i] - midY, oz = sk.z[i], ol = Math.hypot(ox, oy, oz);
    const on0 = ol > 1e-8 ? ox / ol : 0, on1 = ol > 1e-8 ? oy / ol : 1, on2 = ol > 1e-8 ? oz / ol : 0;
    const rk = clamp(0.82 * baseClumpR, 0.10, maxInitClumpR);
    const pi = poolCount++;
    pNode[pi] = i;
    pX[pi] = sk.x[i]; pY[pi] = sk.y[i]; pZ[pi] = sk.z[i];
    pR[pi] = rk; pBaseR[pi] = rk; pInitArea[pi] = rk * rk;
    pTx[pi] = td0; pTy[pi] = td1; pTz[pi] = td2;
    pNx[pi] = on0; pNy[pi] = on1; pNz[pi] = on2;
    pSky[pi] = 0.72; pEth[pi] = 0;
    coveredNodes[i] = 1;
  }

  const grafts: TreeGrafts | undefined = gc === 0
    ? undefined
    : {
        count: gc,
        node: gc === twMax ? gNode : gNode.slice(0, gc),
        x: gc === twMax ? gX : gX.slice(0, gc),
        y: gc === twMax ? gY : gY.slice(0, gc),
        z: gc === twMax ? gZ : gZ.slice(0, gc),
        dx: gc === twMax ? gDx : gDx.slice(0, gc),
        dy: gc === twMax ? gDy : gDy.slice(0, gc),
        dz: gc === twMax ? gDz : gDz.slice(0, gc),
        ux: gc === twMax ? gUx : gUx.slice(0, gc),
        uy: gc === twMax ? gUy : gUy.slice(0, gc),
        uz: gc === twMax ? gUz : gUz.slice(0, gc),
        scale: gc === twMax ? gScale : gScale.slice(0, gc),
        ethylene: gc === twMax ? gEth : gEth.slice(0, gc),
        sunVis: gc === twMax ? gSunVis : gSunVis.slice(0, gc),
        kind: gc === twMax ? gKindArr : gKindArr.slice(0, gc),
      };

  if (poolCount === 0) return { grafts };

  const { clumps, clumpEthylene } = thinFittedClumps(
    sp, size, options.dna, sk, skCount, skKids, nodeState,
    poolCount, termStart, midY, depth,
    isCurtainWeep, isPendulous, isPine, isWhorledConifer, isShrub, isSmallTree,
    clusters, pads, lobeDens, baseClumpR, maxInitClumpR, maxClumpR,
    pNode, pX, pY, pZ, pR, pBaseR, pInitArea, pTx, pTy, pTz, pNx, pNy, pNz, pSky, pEth,
  );
  return { clumps, clumpEthylene, grafts };
}

function thinFittedClumps(
  sp: TreeSpecies,
  size: TreeSize,
  optDna: CambiumDna | undefined,
  sk: Skeleton,
  skCount: number,
  skKids: Uint8Array,
  nodeState: Uint8Array,
  poolCount: number,
  termStart: number,
  midY: number,
  depth: number,
  isCurtainWeep: boolean,
  isPendulous: boolean,
  isPine: boolean,
  isWhorledConifer: boolean,
  isShrub: boolean,
  isSmallTree: boolean,
  clusters: number,
  pads: number,
  lobeDens: number,
  baseClumpR: number,
  maxInitClumpR: number,
  maxClumpR: number,
  pNode: Int32Array,
  pX: Float64Array, pY: Float64Array, pZ: Float64Array,
  pR: Float64Array, pBaseR: Float64Array, pInitArea: Float64Array,
  pTx: Float64Array, pTy: Float64Array, pTz: Float64Array,
  pNx: Float64Array, pNy: Float64Array, pNz: Float64Array,
  pSky: Float64Array, pEth: Float64Array,
): { clumps: Clumps; clumpEthylene: Float32Array } {
  // Select crown-skyline extrema, lifted terminals, and uncovered scaffold terminals as `preferred`
  const isPref = new Uint8Array(poolCount);
  const prefList: number[] = [];
  const addPref = (idx: number): void => {
    if (!isPref[idx]) { isPref[idx] = 1; prefList.push(idx); }
  };
  let topSite = 0, botSite = 0, outSite = 0;
  let topVal = -Infinity, botVal = -Infinity, outVal = -Infinity;
  const highConiferY = 0.78 * size.height;
  for (let i = 0; i < poolCount; i++) {
    const cy = pY[i], cr = pR[i];
    const tv = cy + cr, bv = cr - cy, ov = Math.hypot(pX[i], pZ[i]) + cr;
    if (tv > topVal) { topVal = tv; topSite = i; }
    if (bv > botVal) { botVal = bv; botSite = i; }
    if (ov > outVal) { outVal = ov; outSite = i; }
    if (isWhorledConifer && sk.order[pNode[i]] <= 1 && cy >= highConiferY) addPref(i);
  }
  addPref(topSite);
  addPref(botSite);
  addPref(outSite);
  for (let i = termStart; i < poolCount; i++) addPref(i);

  if (!isCurtainWeep) {
    const coveredPath = new Uint8Array(skCount);
    const skFirstChild = new Int32Array(skCount).fill(-1);
    const skNextSibling = new Int32Array(skCount).fill(-1);
    for (let i = skCount - 1; i >= 1; i--) {
      const p = sk.parent[i];
      if (p >= 0) {
        skNextSibling[i] = skFirstChild[p];
        skFirstChild[p] = i;
      }
    }
    const markPath = (node: number): void => {
      for (let i = node; i >= 0 && !coveredPath[i]; i = sk.parent[i]) coveredPath[i] = 1;
    };
    for (let pi = 0; pi < prefList.length; pi++) markPath(pNode[prefList[pi]]);
    const lastCovered = new Float32Array(skCount);
    for (let i = 0; i < skCount; i++) {
      const p = sk.parent[i];
      lastCovered[i] = coveredPath[i] || p < 0 ? sk.along[i] : lastCovered[p];
    }
    const gapAlong = clamp(size.height * 0.065, 0.28, 1.10);
    // Compact active pool indices whose reach still exceeds gapAlong (reach only decreases monotonically).
    const active = new Int32Array(poolCount);
    let actLen = 0;
    for (let i = 0; i < poolCount; i++) {
      if (isPref[i]) continue;
      const nd = pNode[i];
      if (sk.along[nd] - lastCovered[nd] > gapAlong) active[actLen++] = i;
    }
    const propStack = new Int32Array(skCount);
    const newPath = new Int32Array(skCount);
    while (prefList.length < 180 && actLen > 0) {
      let best = -1;
      let bestReach = gapAlong;
      let w = 0;
      for (let ai = 0; ai < actLen; ai++) {
        const i = active[ai];
        if (isPref[i]) continue;
        const nd = pNode[i];
        const reach = sk.along[nd] - lastCovered[nd];
        if (reach > gapAlong) {
          active[w++] = i;
          if (reach > bestReach) {
            bestReach = reach;
            best = i;
          }
        }
      }
      actLen = w;
      if (best < 0) break;
      addPref(best);
      // Mark newly covered path nodes and propagate lastCovered only into their uncovered subtrees.
      let np = 0;
      for (let v = pNode[best]; v >= 0 && !coveredPath[v]; v = sk.parent[v]) {
        coveredPath[v] = 1;
        lastCovered[v] = sk.along[v];
        newPath[np++] = v;
      }
      let sp = 0;
      for (let k = 0; k < np; k++) {
        const v = newPath[k], lv = lastCovered[v];
        for (let ch = skFirstChild[v]; ch >= 0; ch = skNextSibling[ch]) {
          if (!coveredPath[ch]) {
            lastCovered[ch] = lv;
            propStack[sp++] = ch;
          }
        }
      }
      while (sp > 0) {
        const u = propStack[--sp], lu = lastCovered[u];
        for (let ch = skFirstChild[u]; ch >= 0; ch = skNextSibling[ch]) {
          if (!coveredPath[ch]) {
            lastCovered[ch] = lu;
            propStack[sp++] = ch;
          }
        }
      }
    }
  }

  // 3D voxel-pocket stratification + shareArea thinning (scaled by species `openness` & `clusters`)
  const openScale = clamp(1.0 - 0.40 * sp.openness, 0.50, 1.06);
  const clusterThin = clusters > 0 ? 1 - 0.25 * clusters : 1;
  const rawBudget = isCurtainWeep
    ? Math.min(720, Math.max(360, poolCount))
    : isShrub || size.height <= 7.5
      ? Math.round(clamp(250 * openScale, 120, 285))
      : isPine
        ? Math.round((sp.shootFlushes === "multiple" ? 390 : pads >= 0.6 ? 340 : 290) * openScale * clusterThin)
        : isWhorledConifer
          ? Math.round((pads >= 0.6 ? 310 : 270) * openScale)
          : Math.round((isPendulous ? 305 : sp.openness < 0.25 && !isWhorledConifer && !isPine ? 295 : 255) * openScale * clusterThin);
  const budget = lobeDens > 0 ? Math.round(rawBudget * (1 + 0.34 * lobeDens)) : rawBudget;
  const gap = isCurtainWeep
    ? 0.22
    : isWhorledConifer
      ? (pads >= 0.6 ? 0.11 : 0.16) + 0.10 * sp.openness
      : isShrub || size.height <= 7.5
        ? 0.08 + 0.06 * sp.openness
        : isPine
          ? (pads >= 0.6 ? 0.20 : 0.28) + 0.14 * sp.openness + 0.12 * clusters
          : isSmallTree
            ? 0.22 + 0.14 * sp.openness + 0.12 * clusters
            : (isPendulous ? 0.25 : 0.34) + 0.16 * sp.openness + 0.16 * clusters;

  const restLen = poolCount - prefList.length;
  const rest = new Int32Array(restLen);
  for (let i = 0, r = 0; i < poolCount; i++) if (!isPref[i]) rest[r++] = i;
  rest.sort((a, b) => pSky[b] - pSky[a]);
  const span = 1.28 * Math.cbrt(Math.max(0.2, size.crownRadius ** 2 * Math.max(0.5, depth)) / Math.max(1, budget));
  const pockets = new Set<number>();
  const ordered = new Int32Array(poolCount);
  let ordLen = 0;
  for (let i = 0; i < prefList.length; i++) ordered[ordLen++] = prefList[i];
  const pocketRest = new Int32Array(restLen);
  let prLen = 0;
  for (let ri = 0; ri < restLen; ri++) {
    const ci = rest[ri];
    const key = ((Math.floor(pX[ci] / span) + 65536) * 131072 + Math.floor(pY[ci] / span) + 65536) * 131072 + Math.floor(pZ[ci] / span) + 65536;
    if (!pockets.has(key)) {
      pockets.add(key);
      ordered[ordLen++] = ci;
    } else {
      pocketRest[prLen++] = ci;
    }
  }
  for (let i = 0; i < prLen; i++) ordered[ordLen++] = pocketRest[i];

  const maxKept = Math.max(budget, prefList.length) + skCount;
  const kNode = new Int32Array(maxKept);
  const kX = new Float64Array(maxKept), kY = new Float64Array(maxKept), kZ = new Float64Array(maxKept);
  const kR = new Float64Array(maxKept), kBaseR = new Float64Array(maxKept), kInitArea = new Float64Array(maxKept);
  const kTx = new Float64Array(maxKept), kTy = new Float64Array(maxKept), kTz = new Float64Array(maxKept);
  const kNx = new Float64Array(maxKept), kNy = new Float64Array(maxKept), kNz = new Float64Array(maxKept);
  const kSky = new Float64Array(maxKept), kEth = new Float64Array(maxKept);
  const accumArea = new Float64Array(maxKept);
  let keptLen = 0, maxKR = 0;

  // Direct-chained 3D spatial hash for O(1) neighbor lookup in clump thinning (preserves exact ascending `g` tie-breaking).
  const H_MASK = 4095;
  const hHead = new Int32Array(4096).fill(-1);
  const hNext = new Int32Array(maxKept);
  const gStamp = new Int32Array(maxKept);
  const candBuf = new Int32Array(maxKept);
  let stamp = 0;
  const hCell = Math.max(0.05, 2 * gap * maxInitClumpR * (1 + 1e-9));
  const invH = 1 / hCell;

  for (let oi = 0; oi < ordLen; oi++) {
    const ci = ordered[oi];
    const pref = isPref[ci] === 1;
    const cx = pX[ci], cy = pY[ci], cz = pZ[ci], cr = pR[ci];
    let nearest = -1;
    const overBudget = !pref && keptLen >= budget;
    let bestRatio2 = overBudget ? 9 : 1;
    if (!pref && keptLen > 0) {
      const maxD = gap * (cr + maxKR);
      const maxDD = maxD * maxD * (1 + 1e-12);
      let maxLimit = bestRatio2 * maxDD;
      if (keptLen <= 32) {
        for (let g = 0; g < keptLen; g++) {
          const dx = cx - kX[g];
          const dx2 = dx * dx;
          if (dx2 >= maxLimit) continue;
          const dy = cy - kY[g];
          const dxy2 = dx2 + dy * dy;
          if (dxy2 >= maxLimit) continue;
          const dz = cz - kZ[g];
          const dist2 = dxy2 + dz * dz;
          if (dist2 >= maxLimit) continue;
          const d = gap * (cr + kR[g]);
          if (dist2 >= bestRatio2 * d * d) continue;
          nearest = g;
          bestRatio2 = dist2 / (d * d);
          maxLimit = bestRatio2 * maxDD;
        }
      } else {
        // Every clump with ratio2 < 1 lies within `hCell`, hence in the 27-cell neighborhood.
        const gx = Math.floor(cx * invH), gy = Math.floor(cy * invH), gz = Math.floor(cz * invH);
        const st = ++stamp;
        let cLen = 0;
        for (let ox = -1; ox <= 1; ox++) {
          const hx = Math.imul(gx + ox, 73856093);
          for (let oy = -1; oy <= 1; oy++) {
            const hxy = hx ^ Math.imul(gy + oy, 19349663);
            for (let oz = -1; oz <= 1; oz++) {
              const bucket = (hxy ^ Math.imul(gz + oz, 83492791)) & H_MASK;
              for (let g = hHead[bucket]; g >= 0; g = hNext[g]) {
                if (gStamp[g] === st) continue;
                gStamp[g] = st;
                const dx = cx - kX[g];
                const dx2 = dx * dx;
                if (dx2 >= maxLimit) continue;
                const dy = cy - kY[g];
                const dxy2 = dx2 + dy * dy;
                if (dxy2 >= maxLimit) continue;
                const dz = cz - kZ[g];
                if (dxy2 + dz * dz >= maxLimit) continue;
                candBuf[cLen++] = g;
              }
            }
          }
        }
        for (let a = 1; a < cLen; a++) {
          const v = candBuf[a];
          let b = a - 1;
          while (b >= 0 && candBuf[b] > v) { candBuf[b + 1] = candBuf[b]; b--; }
          candBuf[b + 1] = v;
        }
        for (let a = 0; a < cLen; a++) {
          const g = candBuf[a];
          const dx = cx - kX[g], dy = cy - kY[g], dz = cz - kZ[g];
          const dist2 = dx * dx + dy * dy + dz * dz;
          const d = gap * (cr + kR[g]);
          if (dist2 >= bestRatio2 * d * d) continue;
          nearest = g;
          bestRatio2 = dist2 / (d * d);
          maxLimit = bestRatio2 * maxDD;
        }
        // Only when over-budget and no clump lies within `ratio2 < 1` can a clump outside ±1 cell beat `bestRatio2`.
        if (overBudget && !(nearest >= 0 && bestRatio2 < 1)) {
          nearest = -1;
          bestRatio2 = 9;
          maxLimit = 9 * maxDD;
          for (let g = 0; g < keptLen; g++) {
            const dx = cx - kX[g];
            const dx2 = dx * dx;
            if (dx2 >= maxLimit) continue;
            const dy = cy - kY[g];
            const dxy2 = dx2 + dy * dy;
            if (dxy2 >= maxLimit) continue;
            const dz = cz - kZ[g];
            const dist2 = dxy2 + dz * dz;
            if (dist2 >= maxLimit) continue;
            const d = gap * (cr + kR[g]);
            if (dist2 >= bestRatio2 * d * d) continue;
            nearest = g;
            bestRatio2 = dist2 / (d * d);
            maxLimit = bestRatio2 * maxDD;
          }
        }
      }
    }
    if (nearest >= 0) {
      accumArea[nearest] += pInitArea[ci] * (bestRatio2 < 1 ? 0.62 + 0.38 * bestRatio2 : 1 / Math.sqrt(bestRatio2));
    } else if (keptLen < budget || pref) {
      const g = keptLen++;
      kNode[g] = pNode[ci];
      kX[g] = cx; kY[g] = cy; kZ[g] = cz;
      kR[g] = cr; kBaseR[g] = pBaseR[ci]; kInitArea[g] = pInitArea[ci];
      if (cr > maxKR) maxKR = cr;
      kTx[g] = pTx[ci]; kTy[g] = pTy[ci]; kTz[g] = pTz[ci];
      kNx[g] = pNx[ci]; kNy[g] = pNy[ci]; kNz[g] = pNz[ci];
      kSky[g] = pSky[ci]; kEth[g] = pEth[ci];
      accumArea[g] = pInitArea[ci];
      const bucket = (Math.imul(Math.floor(cx * invH), 73856093) ^ Math.imul(Math.floor(cy * invH), 19349663) ^ Math.imul(Math.floor(cz * invH), 83492791)) & H_MASK;
      hNext[g] = hHead[bucket];
      hHead[bucket] = g;
    }
  }

  // Guarantee zero naked terminal branch tips even after budget/gap thinning
  const maxSafeGap = Math.max(1.10, 0.165 * size.height);
  const maxSafeGap2 = maxSafeGap * maxSafeGap;
  for (let i = 1; i < skCount; i++) {
    if (skKids[i] || sk.order[i] < 1 || nodeState[i] === 2) continue;
    const xi = sk.x[i], yi = sk.y[i], zi = sk.z[i];
    let covered = false;
    for (let g = 0; g < keptLen; g++) {
      const dx = xi - kX[g];
      const dx2 = dx * dx;
      if (dx2 > maxSafeGap2) continue;
      const dy = yi - kY[g];
      const dxy2 = dx2 + dy * dy;
      if (dxy2 > maxSafeGap2) continue;
      const dz = zi - kZ[g];
      if (dxy2 + dz * dz <= maxSafeGap2) { covered = true; break; }
    }
    if (!covered) {
      const p = sk.parent[i];
      let td0 = 0, td1 = 1, td2 = 0;
      if (p >= 0) {
        const dx = xi - sk.x[p], dy = yi - sk.y[p], dz = zi - sk.z[p], l = Math.hypot(dx, dy, dz);
        if (l > 1e-8) { td0 = dx / l; td1 = dy / l; td2 = dz / l; }
      }
      const oy = yi - midY, ol = Math.hypot(xi, oy, zi);
      const on0 = ol > 1e-8 ? xi / ol : 0, on1 = ol > 1e-8 ? oy / ol : 1, on2 = ol > 1e-8 ? zi / ol : 0;
      const rk = clamp(0.82 * baseClumpR, 0.10, maxInitClumpR);
      const g = keptLen++;
      kNode[g] = i;
      kX[g] = xi; kY[g] = yi; kZ[g] = zi;
      kR[g] = rk; kBaseR[g] = rk; kInitArea[g] = rk * rk;
      kTx[g] = td0; kTy[g] = td1; kTz[g] = td2;
      kNx[g] = on0; kNy[g] = on1; kNz[g] = on2;
      kSky[g] = 0.72; kEth[g] = 0;
      accumArea[g] = rk * rk;
    }
  }

  const maxExpand = isCurtainWeep ? 1.48 : isWhorledConifer ? (pads >= 0.6 ? 1.85 : 1.55) : isPine ? 1.52 : isShrub || size.height <= 7.5 ? 2.15 : isSmallTree ? 1.75 : 1.55;
  let rawSumR2 = 0;
  const flatCap = isShrub || size.height <= 7.5 || isCurtainWeep;
  for (let g = 0; g < keptLen; g++) {
    const mult = accumArea[g] / Math.max(1e-4, kInitArea[g]);
    const shellCap = flatCap ? maxExpand : 1.46 - 0.34 * clamp(kSky[g], 0, 1);
    const growMult = Math.min(maxExpand, shellCap, 1 + 0.24 * Math.log1p(Math.max(0, mult - 1)));
    const nr = clamp(Math.max(kBaseR[g], kBaseR[g] * growMult), 0.09, maxClumpR);
    kR[g] = nr;
    rawSumR2 += nr * nr;
  }
  const baseEnvelopeArea = size.crownRadius ** 2 + 0.55 * size.crownRadius * depth;
  const dnaDens = optDna ? clamp(optDna.foliageDensity, 0.45, 1.75) : 1.0;
  const openFactor = isCurtainWeep
    ? clamp(1.22 + 0.35 * (1 - sp.openness), 1.05, 1.55)
    : clamp(0.62 + 0.50 * (1 - sp.openness) + 0.16 * clusters, 0.52, 1.42);
  const targetCrownArea = baseEnvelopeArea * openFactor * (0.76 + 0.24 * dnaDens);
  const maxSumR2 = (isCurtainWeep ? 1.55 : 1.36) * targetCrownArea;
  const minSumR2 = (isCurtainWeep ? 1.05 : 0.88) * targetCrownArea;
  const laiScale =
    rawSumR2 > 1e-4
      ? rawSumR2 > maxSumR2
        ? clamp(Math.sqrt(maxSumR2 / rawSumR2), 0.54, 1.0)
        : rawSumR2 < minSumR2
          ? clamp(Math.sqrt(minSumR2 / rawSumR2), 1.0, 1.32)
          : 1.0
      : 1.0;
  for (let g = 0; g < keptLen; g++) {
    const r = clamp(kR[g] * laiScale, 0.09, maxClumpR * 1.15);
    kR[g] = r;
    kY[g] = Math.max(kY[g], isCurtainWeep ? Math.max(0.38, r + 0.02) : r * 0.96 + 0.01);
  }

  const m = keptLen;
  const clumpEthylene = new Float32Array(m);
  const clumps: Clumps = {
    count: m,
    x: new Float32Array(m),
    y: new Float32Array(m),
    z: new Float32Array(m),
    radius: new Float32Array(m),
    nx: new Float32Array(m),
    ny: new Float32Array(m),
    nz: new Float32Array(m),
    node: new Int32Array(m),
    depth: new Float32Array(m),
    tx: new Float32Array(m),
    ty: new Float32Array(m),
    tz: new Float32Array(m),
  };

  const crDenom = Math.max(0.2, size.crownRadius), dDenom = Math.max(0.2, depth);
  let maxFinalR = 0;
  for (let k = 0; k < m; k++) if (kR[k] > maxFinalR) maxFinalR = kR[k];
  const useNormalHash = m > 48 && maxFinalR > 0;
  const nCell = Math.max(0.05, 3.3 * maxFinalR * (1 + 1e-9));
  const invN = 1 / nCell;
  if (useNormalHash) {
    hHead.fill(-1);
    for (let k = 0; k < m; k++) {
      const bucket = (Math.imul(Math.floor(kX[k] * invN), 73856093) ^ Math.imul(Math.floor(kY[k] * invN), 19349663) ^ Math.imul(Math.floor(kZ[k] * invN), 83492791)) & H_MASK;
      hNext[k] = hHead[bucket];
      hHead[bucket] = k;
    }
  }
  for (let k = 0; k < m; k++) {
    const cx = kX[k], cy = kY[k], cz = kZ[k], cr = kR[k];
    clumps.x[k] = cx;
    clumps.y[k] = cy;
    clumps.z[k] = cz;
    clumps.radius[k] = cr;
    clumps.node[k] = kNode[k];
    clumpEthylene[k] = kEth[k];
    let gx = cx / crDenom + 0.30 * kTx[k];
    let gy = 0.48 + clamp((cy - size.crownBase) / dDenom, 0, 1) * 0.42;
    let gz = cz / crDenom + 0.30 * kTz[k];
    let cover = 0;
    if (useNormalHash) {
      const nx0 = Math.floor(cx * invN), ny0 = Math.floor(cy * invN), nz0 = Math.floor(cz * invN);
      const st = ++stamp;
      let cLen = 0;
      for (let ox = -1; ox <= 1; ox++) {
        const hx = Math.imul(nx0 + ox, 73856093);
        for (let oy = -1; oy <= 1; oy++) {
          const hxy = hx ^ Math.imul(ny0 + oy, 19349663);
          for (let oz = -1; oz <= 1; oz++) {
            const bucket = (hxy ^ Math.imul(nz0 + oz, 83492791)) & H_MASK;
            for (let j = hHead[bucket]; j >= 0; j = hNext[j]) {
              if (j === k || gStamp[j] === st) continue;
              gStamp[j] = st;
              const spanN = 1.65 * (cr + kR[j]);
              const dx = cx - kX[j];
              if (dx >= spanN || dx <= -spanN) continue;
              const dy = cy - kY[j];
              if (dy >= spanN || dy <= -spanN) continue;
              const dz = cz - kZ[j];
              if (dz >= spanN || dz <= -spanN) continue;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 >= spanN * spanN || d2 < 1e-10) continue;
              candBuf[cLen++] = j;
            }
          }
        }
      }
      // Sort neighbor indices ascending to preserve exact floating-point summation order.
      for (let a = 1; a < cLen; a++) {
        const v = candBuf[a];
        let b = a - 1;
        while (b >= 0 && candBuf[b] > v) { candBuf[b + 1] = candBuf[b]; b--; }
        candBuf[b + 1] = v;
      }
      for (let a = 0; a < cLen; a++) {
        const j = candBuf[a];
        const spanN = 1.65 * (cr + kR[j]);
        const dx = cx - kX[j], dy = cy - kY[j], dz = cz - kZ[j];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const w = (1 - d / spanN) ** 2;
        gx += (dx / d) * w;
        gy += (dy / d) * w;
        gz += (dz / d) * w;
        cover += w * (dy <= 0 ? 1 : 0.35);
      }
    } else {
      for (let j = 0; j < m; j++) {
        if (j === k) continue;
        const spanN = 1.65 * (cr + kR[j]);
        const dx = cx - kX[j];
        if (dx >= spanN || dx <= -spanN) continue;
        const dy = cy - kY[j];
        if (dy >= spanN || dy <= -spanN) continue;
        const dz = cz - kZ[j];
        if (dz >= spanN || dz <= -spanN) continue;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= spanN * spanN || d2 < 1e-10) continue;
        const d = Math.sqrt(d2);
        const w = (1 - d / spanN) ** 2;
        gx += (dx / d) * w;
        gy += (dy / d) * w;
        gz += (dz / d) * w;
        cover += w * (dy <= 0 ? 1 : 0.35);
      }
    }
    const gl = Math.hypot(gx, gy, gz);
    const gn0 = gl > 1e-8 ? gx / gl : 0, gn1 = gl > 1e-8 ? gy / gl : 1, gn2 = gl > 1e-8 ? gz / gl : 0;
    const cl = Math.hypot(kNx[k], kNy[k], kNz[k]);
    const cn0 = cl > 1e-8 ? kNx[k] / cl : 0, cn1 = cl > 1e-8 ? kNy[k] / cl : 1, cn2 = cl > 1e-8 ? kNz[k] / cl : 0;
    const bx = 0.45 * cn0 + 0.55 * gn0, by = 0.45 * cn1 + 0.55 * gn1, bz = 0.45 * cn2 + 0.55 * gn2;
    const bl = Math.hypot(bx, by, bz);
    clumps.nx[k] = bl > 1e-8 ? bx / bl : 0;
    clumps.ny[k] = bl > 1e-8 ? by / bl : 1;
    clumps.nz[k] = bl > 1e-8 ? bz / bl : 0;
    clumps.depth[k] = clamp(0.55 * (1 - Math.exp(-cover)) + 0.45 * (1 - kSky[k]), 0, 1);
    clumps.tx[k] = kTx[k];
    clumps.ty[k] = kTy[k];
    clumps.tz[k] = kTz[k];
  }
  return { clumps, clumpEthylene };
}

/** Member specification for co-grown Cambium groves sharing one 3D SkyGrid. */
export interface CambiumGroveMember {
  /** Soft output budget after maturation and path review. Does not change the DNA or simulated years. */
  targetWoodNodes?: number;
  species: TreeSpecies;
  size?: TreeSize;
  seed: number;
  x: number;
  z: number;
  y?: number;
  years?: number;
  dna?: Partial<CambiumDna>;
  singleStem?: boolean;
  footStems?: number;
  joinedForks?: boolean;
  naturalSize?: boolean;
}

export interface CambiumGroveOptions {
  obstacles?: readonly EnvironmentObstacle[];
  windBias?: readonly [number, number];
  cellSize?: number;
}

/**
 * Co-grow multiple trees simultaneously in one shared 3D hemispherical `SkyGrid`.
 * Produces emergent crown shyness canyons, edge phototropism, and mutual self-pruning,
 * returning one `GrownTree` per member ready for `createTrees` (`grow` / variant packing).
 */
export function growCambiumGrove(
  members: readonly CambiumGroveMember[],
  options: CambiumGroveOptions = {},
): GrownTree[] {
  if (members.length === 0) return [];
  const prep = members.map((m) => {
    const rawSize: TreeSize = m.size ?? {
      height: m.species.height,
      crownRadius: m.species.crownRadius,
      crownBase: m.species.crownBase,
      trunkRadius: m.species.trunkRadius,
    };
    const target = cambiumSpecimenSize(m.species, rawSize);
    const sp = habitAt(m.species, target);
    const compiled = speciesToCambiumDna(m.species, target, undefined, hasHostFoot(m));
    const own = m.dna ? clampDna({ ...compiled, ...m.dna }) : compiled;
    const frac = clamp(target.height / Math.max(0.5, m.species.height), 0.12, 1.3);
    const life = Math.round(clamp(5 + (own.matureYears - 5) * Math.pow(frac, 0.72), 5, 42)), years = m.years ?? life;
    // (Its size is the one it would have alone. What its neighbours take from it is the grove's doing.)
    const dna = m.naturalSize ? own : crownAsAsked(own, m.seed, target, { years, life, windBias: options.windBias, computeLightVolume: false }).dna;
    return { m, target, sp, dna, years, life };
  });

  const groveSpecs: GroveMemberSpec[] = prep.map(({ m, dna, years, life, target }) => ({
    dna,
    seed: m.seed,
    x: m.x,
    z: m.z,
    y: m.y ?? 0,
    years,
    life,
    // (As for a tree alone: the crown's width was fitted on a tree with its curtain at this hem.)
    hem: m.naturalSize ? undefined : target.crownBase / Math.max(0.1, target.height),
  }));

  const sims = simulateCambiumGrove(groveSpecs, {
    obstacles: options.obstacles,
    windBias: options.windBias,
    cellSize: options.cellSize,
  });

  return prep.map(({ m, target, sp }, idx) => {
    if (m.species.architecture === "palm") {
      return growPalm(m.species, target, m.seed, undefined, false, m.singleStem, m.footStems !== undefined);
    }
    const sim = sims[idx];
    const fitTarget = m.naturalSize ? naturalSizeOf(sim) : target;
    const fitted = fitCambiumToGrownTree(sim, sp, fitTarget, undefined, {
      singleStem: Boolean(m.singleStem) && sp.architecture !== "shrub",
      footStems: m.footStems,
      joinedForks: m.joinedForks,
      seed: m.seed,
      dna: prep[idx].dna,
      clearHeight: target.crownBase,
    });
    const tree = finishCambiumTree({ tree: m.naturalSize ? { ...fitted, size: target } : fitted, dna: prep[idx].dna, drawn: false }, m.seed);
    return m.targetWoodNodes === undefined ? tree : pruneCambiumTree(tree, m.targetWoodNodes);
  });
}

/**
 * Pure helper converting world rock/boulder/cliff colliders into tree-local `EnvironmentObstacle`s
 * for `Cambium` growth (`obstacles` option).
 */
export function rockCollidersToObstacles(
  rocks: readonly { x: number; y: number; z: number; radius: number; height?: number }[],
  treeOrigin: readonly [number, number, number] = [0, 0, 0],
  kind: "deflect" | "block" = "deflect",
): EnvironmentObstacle[] {
  const ox = treeOrigin[0];
  const oy = treeOrigin[1];
  const oz = treeOrigin[2];
  return rocks.map((r) => {
    const rad = Math.max(0.2, r.radius);
    if (r.height !== undefined && r.height > rad * 1.4) {
      const hy = Math.max(0.2, r.height * 0.5);
      return {
        kind,
        shape: "box",
        center: [r.x - ox, r.y - oy + hy, r.z - oz],
        halfSize: [rad, hy, rad],
        strength: 1,
      };
    }
    return {
      kind,
      shape: "sphere",
      center: [r.x - ox, r.y - oy + rad * 0.65, r.z - oz],
      halfSize: [rad, rad, rad],
      strength: 1,
    };
  });
}

/**
 * A tree with its sprays at their full size: each fills the room about it, and a broadleaf's largest are held to its
 * others'. (A birch's or a willow's hanging strands, and a conifer's sprays, keep the size they grew to.) It comes last,
 * on the tree's own wood, which is laid by the sprays as they grew: so what they fill changes no branch.
 */
function fullSprays(tree: GrownTree, dna: CambiumDna): GrownTree {
  const native = tree.cambium;
  if (!native?.twigs.count) return tree;
  const twigs = { ...native.twigs, scale: native.twigs.scale.slice() };
  const botanical = clamp(Math.max(dna.foliageLobeDensity ?? 0, dna.limbSubdivision ?? 0, dna.crownEnvelope ?? 0, dna.appressedHabit ?? 0), 0, 1);
  if (dna.sprayFill) fillSprays(twigs, tree.skeleton, tree.size.height, dna.sprayFill, botanical);
  if (hasBroadShoots(dna)) capSprays(twigs);
  return { ...tree, cambium: { ...native, twigs } };
}

/** How far over the hill a spray that would end in it is turned to end (m), and at how much of its length it ends. */
const OVER_HILL = 0.03, SPRAY_ENDS = 0.9;

/**
 * A tree on a hill with no spray's end in the ground: one that goes into it is turned up off it, as little as will do. (A
 * bush's lowest shoots lie along the ground, and get their full length, and the crown its width, after they are laid.)
 */
function overHill(tree: GrownTree): GrownTree {
  const native = tree.cambium, slope = native?.slope;
  if (!native || !slope) return tree;
  const t = native.twigs, normal = [-slope[0], 1, -slope[1]], steep = Math.hypot(...normal), up = normal.map((v) => v / steep);
  const twigs = { ...t, dx: t.dx.slice(), dy: t.dy.slice(), dz: t.dz.slice(), upx: t.upx.slice(), upy: t.upy.slice(), upz: t.upz.slice() };
  let turned = 0;
  for (let i = 0; i < t.count; i++) {
    const long = SPRAY_ENDS * t.scale[i], d = [t.dx[i], t.dy[i], t.dz[i]], over = (t.y[i] - riseAt(slope, t.x[i], t.z[i])) / steep, off = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
    if (over + long * off >= 0) continue;
    // (Along the hill the way it went; straight into it, down the hill.)
    let along = d.map((v, c) => v - off * up[c]), flat = Math.hypot(...along);
    if (flat < 1e-3) [along, flat] = [[-slope[0], -(slope[0] ** 2 + slope[1] ** 2), -slope[1]], Math.hypot(slope[0], slope[0] ** 2 + slope[1] ** 2, slope[1])];
    const rises = clamp((OVER_HILL - over) / long, -1, 0.9), goes = Math.sqrt(1 - rises * rises), way = along.map((v, c) => (v / flat) * goes + up[c] * rises);
    [twigs.dx[i], twigs.dy[i], twigs.dz[i]] = way;
    // (Its upper side stays up, square to its way.)
    const top = [t.upx[i], t.upy[i], t.upz[i]], leans = top[0] * way[0] + top[1] * way[1] + top[2] * way[2], square = top.map((v, c) => v - leans * way[c]), size = Math.hypot(...square);
    if (size > 1e-3) [twigs.upx[i], twigs.upy[i], twigs.upz[i]] = square.map((v) => v / size);
    turned++;
  }
  return turned ? { ...tree, cambium: { ...native, twigs } } : tree;
}

/** A tree with the limbs that stand out past its outline drawn in, `k` of the way (`drawIn`), and all that is on them. */
function evenOutline(tree: GrownTree, k: number): GrownTree {
  const native = tree.cambium!, by = drawIn(tree.skeleton, native.twigs, k), sk = tree.skeleton, tw = native.twigs;
  const beside = <T extends { node: Int32Array; x: Float32Array; z: Float32Array }>(a: T): T => ({ ...a, x: a.x.map((v, i) => v + by.x[a.node[i]]), z: a.z.map((v, i) => v + by.z[a.node[i]]) });
  return {
    ...tree,
    skeleton: { ...sk, x: sk.x.map((v, i) => v + by.x[i]), z: sk.z.map((v, i) => v + by.z[i]) },
    clumps: beside(tree.clumps),
    ...(tree.grafts ? { grafts: beside(tree.grafts) } : {}),
    cambium: { ...native, twigs: { ...tw, x: tw.x.map((v, i) => v + by.x[tw.nodeIndex[i]]), z: tw.z.map((v, i) => v + by.z[tw.nodeIndex[i]]) } },
  };
}

/** How much leaf the clumps of such a tree have beside those it grew with, when it is young and when old: slim, it is closed with less; an old one's crown is wider than they were made for. */
const LEAFY_YOUNG = 0.85, LEAFY_OLD = 1.2;

/**
 * A tree with its clumps gathered from the sprays it has now, where they stand (`clumpsOverCrown`): for one that is not drawn
 * to an ideal, but whose crown is laid, thinned and drawn in after its clumps were made. Those it grew with ended short of its
 * top and its outer shoots, and in the drawn looks these stood bare in July.
 */
function onItsSprays(tree: GrownTree, weeps: number): GrownTree {
  const clumps = inItsShade(drawnTogether(clumpsOverCrown(tree.cambium!.twigs, tree.skeleton, tree.clumps, LEAFY_YOUNG + (LEAFY_OLD - LEAFY_YOUNG) * Math.min(1, 2 * weeps))));
  return { ...tree, clumps, habit: { ...tree.habit, strands: 1 }, ...(tree.clumpEthylene ? { clumpEthylene: fromNearest(clumps, tree.clumps, tree.clumpEthylene) } : {}) };
}

/** How far a natural young tree's outline is evened (`evenOutline`), of a species that weeps with age: a single limb out of a slim young crown is a mistake to the eye. */
const YOUNG_EVEN = 0.7;
/** The least of what a spray of such a tree covers that it must cover alone to stay (`spraysThatShow`): when it is young, with few sprays, and when old. */
const SHOWS_YOUNG = 0.03, SHOWS_OLD = 0.06;

/** A tree grown from its ideal genes, its crown then drawn to its ideal (cambium/ideal.ts). */
function idealTree(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  stand: Stand | undefined,
  options: CambiumGrowthOptions,
  dna: CambiumDna,
  k: number,
  hintOut?: { crownHint?: CrownHint },
): GrownTree {
  const recipe = idealRecipe(dna);
  if (!recipe) {
    if (dna.weeps === undefined) return matureCambiumTree(species, size, seed, stand, options, hintOut);
    // (A tree that weeps only with age is not drawn anew: it is the one it grows as, of calmer genes and with an even outline.)
    const tree = matureCambiumTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...idealGenes(dna, k) } }, hintOut), native = tree.cambium;
    return native?.twigs.count ? evenOutline(tree, k) : tree;
  }
  // (Its crown is drawn with its sprays at their full size, and they keep the one they get there.)
  const genes = idealGenes(dna, k), tree = fullSprays(matureCambiumTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...genes } }, hintOut), { ...dna, ...genes });
  const native = tree.cambium;
  if (!native?.twigs.count) return tree;
  const { count: old, x, y, z } = tree.skeleton, was = [x.slice(), y.slice(), z.slice()], { twigs, from } = idealizeCrown(tree.skeleton, native.twigs, tree.size.height, tree.size.crownBase, seed, dna.lowFork || dna.limbsBetween ? { ...recipe, widest: tree.size.crownRadius } : recipe, k, slopeOf(stand));
  // (A new node has the state and the light of the wood it grew from.)
  const totalN = old + from.length;
  const sun = new Float32Array(4 * totalN);
  sun.set(native.nodeSunVis4.subarray(0, 4 * old));
  const srcSun = native.nodeSunVis4;
  for (let i = 0; i < from.length; i++) {
    const s4 = 4 * from[i], d4 = 4 * (old + i);
    sun[d4] = srcSun[s4]; sun[d4 + 1] = srcSun[s4 + 1]; sun[d4 + 2] = srcSun[s4 + 2]; sun[d4 + 3] = srcSun[s4 + 3];
  }
  let state: Uint8Array | undefined;
  if (tree.nodeState) {
    state = new Uint8Array(totalN);
    state.set(tree.nodeState.subarray(0, old));
    for (let i = 0; i < from.length; i++) state[old + i] = tree.nodeState[from[i]];
  }
  let planned: Uint8Array | undefined;
  if (native.planned) {
    planned = new Uint8Array(totalN);
    planned.set(native.planned.subarray(0, Math.min(old, native.planned.length)));
  }
  // (The shoots go with their wood; the clumps the other looks draw are gathered again, from where the sprays are now.)
  const skX = tree.skeleton.x, skY = tree.skeleton.y, skZ = tree.skeleton.z;
  const wasX = was[0], wasY = was[1], wasZ = was[2];
  const moved = <T extends { node: Int32Array; x: Float32Array; y: Float32Array; z: Float32Array }>(a: T): T => {
    const len = a.x.length;
    const ax = a.x, ay = a.y, az = a.z, an = a.node;
    const nx = new Float32Array(len), ny = new Float32Array(len), nz = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const nd = an[i];
      nx[i] = ax[i] + skX[nd] - wasX[nd];
      ny[i] = ay[i] + skY[nd] - wasY[nd];
      nz[i] = az[i] + skZ[nd] - wasZ[nd];
    }
    return { ...a, x: nx, y: ny, z: nz };
  };
  const carried = moved(tree.clumps), clumps = clumpsOfSprays(twigs, tree.skeleton, carried, {
    fill: recipe.spire ? 1 + 0.5 * k : 1,
    cone: recipe.spire,
    billows: recipe.spire || recipe.pads || recipe.hung || k < 0.5 ? 0 : lobeCount(tree, 0.52, 5, 20),
  });
  const drawn = { ...tree, clumps, ...(tree.clumpEthylene ? { clumpEthylene: fromNearest(clumps, carried, tree.clumpEthylene) } : {}), ...(tree.grafts ? { grafts: moved(tree.grafts) } : {}), ...(state ? { nodeState: state } : {}), cambium: { ...native, twigs, nodeSunVis4: sun, ...(planned ? { planned } : {}) } };
  // Limbs the crown left without a leaf go: bare ends under a clean outline. (Short of the whole way they keep some.)
  const sk = drawn.skeleton, keep = new Uint8Array(sk.count);
  for (const j of twigs.nodeIndex) keep[j] = 1;
  for (let i = sk.count - 1; i >= 0; i--) if (sk.parent[i] >= 0 && (keep[i] ||= sk.order[i] ? 0 : 1)) keep[sk.parent[i]] = 1;
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] < 0) keep[i] = 1;
  const clean = keepWood(drawn, keep);
  // (On the wood it is finished with, `finishCambiumTree`: laid by another rule, up to one spray in forty stayed on a wire.)
  // (Which of a pine's sprays hang on wires is judged before it gets limbs of its own for the lowest: those are thin at first, and would pass for wires.)
  return !options.screenOnly && (recipe.pads || recipe.borne) ? withoutWires(clean, k, (t) => ramify(t, { ...dna, ...genes }, seed, true), recipe.borne ? BROAD_ROUNDS : undefined) : clean;
}

/** Whether a host draws the tree's foot and counts on its stems. */
const hasHostFoot = (options: Pick<CambiumGrowthOptions, "singleStem" | "footStems">): boolean => Boolean(options.singleStem) || options.footStems !== undefined;

/**
 * A tree as its growth and the fit to its size leave it, and the genes it grew by: its limbs and its leaves are where
 * they stay, and the wood between them is still to be laid (cambium/ramify.ts). `drawn`: its crown was drawn to its ideal,
 * and its sprays have their full size. For what follows, and the tests that hold it.
 */
export function cambiumTreeAsGrown(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  stand?: Stand,
  options: CambiumGrowthOptions = {},
): { tree: GrownTree; dna: CambiumDna; drawn: boolean; crownHint?: CrownHint } {
  const k = clamp(options.ideal ?? 0, 0, 1);
  const dna = clampDna({ ...speciesToCambiumDna(species, cambiumSpecimenSize(species, size), levelStand(stand), hasHostFoot(options)), ...options.dna });
  const hintOut: { crownHint?: CrownHint } = {};
  if (k > 0) {
    const deep = deepCrown(dna, size), own = { ...dna, ...deep };
    return {
      tree: idealTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...deep } }, own, k, hintOut),
      dna: { ...own, ...idealGenes(own, k) },
      drawn: Boolean(idealRecipe(own)),
      ...(hintOut.crownHint ? { crownHint: hintOut.crownHint } : {}),
    };
  }
  const tree = matureCambiumTree(species, size, seed, stand, options, hintOut), even = dna.weeps === undefined ? 0 : YOUNG_EVEN * (1 - Math.min(1, dna.weeps));
  return { tree: even && tree.cambium?.twigs.count ? evenOutline(tree, even) : tree, dna, drawn: false, ...(hintOut.crownHint ? { crownHint: hintOut.crownHint } : {}) };
}

/**
 * A tree from `cambiumTreeAsGrown` finished: its wood laid between its limbs and its leaves, its sprays at their full
 * size, and its stem thinned as a measured one's. What moves limbs or leaves (a fit to a survey) comes before this, so that
 * the wood is laid where they end up.
 */
export function finishCambiumTree({ tree, dna, drawn }: ReturnType<typeof cambiumTreeAsGrown>, seed: number): GrownTree {
  // (An airy crown of many small sprays has no use for those that no one sees, nor for the wood under them.)
  if (dna.weeps !== undefined && tree.cambium?.twigs.count) tree = onlySprays(tree, spraysThatShow(tree.cambium.twigs, SHOWS_YOUNG + (SHOWS_OLD - SHOWS_YOUNG) * Math.min(1, dna.weeps)));
  if (dna.weeps !== undefined) tree = leafyTips(tree, seed);
  // (A natural tree of a species that has an ideal keeps the limbs that arch over as it grew them.)
  const lay = (t: GrownTree): GrownTree => ramify(t, dna, seed, drawn || !idealRecipe(dna)), first = lay(tree);
  const laid = first.cambium && dna.weeps !== undefined ? withoutLoneLimbs(tree, first, lay, Boolean(dna.wideCrown) && !fullyWeeps(dna)) : first;
  const full = drawn ? laid : fullSprays(laid, dna), whole = overHill(dna.weeps !== undefined && full.cambium ? withoutLoneTufts(full) : full);
  const tapered = taperStem(whole, dna);
  return dna.weeps !== undefined && tapered.cambium ? onItsSprays(tapered, dna.weeps) : tapered;
}

/** Grow one tree using Cambium's multi-year developmental & biomechanical simulation. */
export function growCambiumTree(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  stand?: Stand,
  options: CambiumGrowthOptions = {},
): GrownTree {
  const tree = finishCambiumTree(cambiumTreeAsGrown(species, size, seed, stand, options), seed);
  return options.targetWoodNodes === undefined ? tree : pruneCambiumTree(tree, options.targetWoodNodes);
}

/**
 * How far a crown's leaves reach, the mean of 16 bearings, and how high its lowest leaves hang: the height a fiftieth
 * of its sprays end under, or a fiftieth of the sprays of its outer third (beyond two thirds of that reach) where that
 * is lower. Under its body a crown is dark, and what leaves it has lowest it mostly has at its rim: counted among all
 * its sprays those are too few to be its fiftieth. `ends` is where each spray ends, three numbers a spray.
 */
export function leafReachAndBase(ends: ArrayLike<number>): { reach: number; base: number } {
  const count = ends.length / 3;
  const far = new Float64Array(16);
  for (let k = 0; k < count; k++) {
    const u = ends[3 * k], w = ends[3 * k + 2];
    const b = Math.floor((Math.atan2(w, u) / (2 * Math.PI) + 1) * 16) % 16;
    far[b] = Math.max(far[b], Math.hypot(u, w));
  }
  const reach = Math.max(0.05, far.reduce((p, q) => p + q, 0) / 16);
  const all = new Float64Array(count), outer = new Float64Array(count);
  let rim = 0;
  for (let k = 0; k < count; k++) {
    all[k] = ends[3 * k + 1];
    if (Math.hypot(ends[3 * k], ends[3 * k + 2]) > 2 / 3 * reach) outer[rim++] = all[k];
  }
  const fiftieth = (heights: Float64Array) => heights.length ? heights.sort()[Math.floor(0.02 * heights.length)] : Infinity;
  const base = Math.min(fiftieth(all), fiftieth(outer.subarray(0, rim)));
  return { reach, base: Number.isFinite(base) ? base : 0 };
}

/** The size of a spray simulated at `scale`, on the tree fitted to its height by `iso`. */
function sprayScaleAt(dna: CambiumDna, scale: number, iso: number): number {
  const botPreClamp = clamp(
    Math.max(dna.foliageLobeDensity ?? 0, dna.limbSubdivision ?? 0, dna.crownEnvelope ?? 0, dna.appressedHabit ?? 0),
    0,
    1,
  );
  const minTwIso = botPreClamp > 0 ? iso + (Math.max(iso, 0.88) - iso) * botPreClamp : iso;
  const twIso = botPreClamp > 0 ? clamp(iso, minTwIso, 1.20 + 0.25 * (1 - botPreClamp)) : iso;
  const rawTwScale = scale * twIso;
  return botPreClamp > 0 ? clamp(rawTwScale, 0.32 * botPreClamp, 1.28 + 0.16 * (1 - botPreClamp)) : rawTwScale;
}

/**
 * The crown a simulated tree has at the height it is fitted to: how far its leaves reach, its lowest sprays, and how
 * high its lowest leaves hang (`leafReachAndBase`). With `grown`, its sprays have the size they have on the fitted
 * tree, where the first round of `crownAsAsked` takes them as they were simulated: a tenth of a narrow crown's width.
 */
function crownOf(sim: CambiumTree, height: number, spray: number, grown = false): { reach: number; base: number; leaves: number } {
  const { count, x, y, z, dx, dy, dz, scale } = sim.twigs;
  const iso = scaleTo(sim, height);
  const ends = new Float64Array(3 * count);
  for (let k = 0; k < count; k++) {
    const reach = spray * (grown ? sprayScaleAt(sim.dna, scale[k], iso) : scale[k]);
    ends[3 * k] = x[k] * iso + dx[k] * reach;
    ends[3 * k + 1] = y[k] * iso + dy[k] * reach;
    ends[3 * k + 2] = z[k] * iso + dz[k] * reach;
  }
  const crown = leafReachAndBase(ends);
  const low = Float32Array.from(y.subarray(0, count)).sort()[Math.floor(0.01 * count)] ?? 0;
  return { reach: crown.reach, base: low * iso, leaves: crown.base };
}

/**
 * The least `lowerLimbAngleDeg`, measured from upright, of a species whose limbs are hung lower or stood higher to put
 * its lowest leaves where they are asked for. Its lower limbs leave the stem below the level, and a rim that hangs is
 * their habit: a California sycamore, a Torrey pine, a Monterey cypress. Bent down on a tree whose limbs rise (an oak,
 * a hornbeam, a plane, a Monterey pine), they looked broken, and judges who did not know which tree was which took
 * the tree left as it was in 28 of 44 choices.
 */
const HUNG_LIMBS_FROM_DEG = 97;

/**
 * The least of its genes' width a crown is planned at. The sprays and the last years' shoots stand outside the plan, so
 * a crown an eighth as wide as it is tall needs a plan far narrower than itself: held at a fifth, a beech asked for
 * 2.3 m came out at 3.2, and birches, oaks and alders drawn up in a wood were all a fifth too wide.
 */
const SPREAD_FIT_LEAST = 0.06;

/**
 * The most of its genes' width a crown is planned at, and a tree that is a bush (`bushShoots`). A stool is drawn in by up
 * to a third for the leaves past its shoots (`planStool`), and the genes' width is a tree's: at 3 a thorn bush three
 * times as wide as it is tall came out a quarter too narrow.
 */
const SPREAD_FIT_MOST = 3, BUSH_FIT_MOST = 5;

/**
 * How far under the crown base asked for a crown's lowest leaves may hang before its stem is cleared for it, and how
 * much higher than its genes say it may then fork, in shares of the tree's height.
 */
const LEAVES_UNDER_MOST = 0.08, CLEAR_RAISED_MOST = 0.2;

/** The most of a tree's height its stem is planned clear where its limbs leave a leader all the way up (`leaderLimbs`). */
const CLEAR_UP_MOST = 0.75;
/** The share of its genes' width such a crown is first planned at: what its limbs grow past the plan is most often the rest. */
const UP_FIT = 0.72;
/** The farthest under its lowest leaves, as a share of the height, such a tree's lowest limb leaves the stem: a cup of bare limbs stood under a young birch's crown, the lowest from the ground. */
const LIMBS_UNDER_MOST = 0.07;

/** How much farther under them, on a tree whose crown is wider than deep (`wideCrown`): its limbs rise bare to it, and need the way. */
const WIDE_UNDER = 0.06;

/** How much lower than asked for the leaves of such a crown may begin where it is asked for much wider than deep, as a share of the tree's height. */
const SQUAT_LOWER = 0.07;

/** How far off the radius asked for, as a share of it, a crown may come out before it is planned again. */
const WIDE_OFF_MOST = 0.06;

/**
 * The DNA whose own crown has the radius asked for and, where its plan can answer, the lowest leaves asked for. Both
 * are sizes the tree was given, like its height, and how far a plan's crown ends up reaching, and how low it hangs,
 * depend on all that grows on it: so it is grown, measured and planned again, and the nearest is kept. A leader's
 * whorls begin lower or higher up its stem; limbs that leave below the level hang lower, or stand higher, toward the
 * rim (`rimHang`); any other crown keeps its base where its limbs put it. It grows alone here, clear of obstacles: what
 * a neighbour or a wall takes from it is not to be made up on its other side.
 *
 * A second round takes the crowns the first leaves more than `WIDE_OFF_MOST` off, or, where limbs rise, with leaves
 * more than `LEAVES_UNDER_MOST` under the base asked for: their stems first bear no limb down there and, where that is
 * not enough, fork higher. Their limbs are left at the angles they have. Every other tree is left as it came out.
 *
 * With the DNA, the tree it grew (`sim`), as whole as the one that is asked for next: growing is most of the work.
 */
const SPRAY_REACH_CACHE_MAX = 256;
const sprayReachCache = new Map<string, number>();

function sprayReachOf(dna: CambiumDna): number {
  const key = `${dna.twigForm}|${dna.leafScaleCm}|${dna.tipRadiusMm}|${dna.leafDroop}`;
  let spray = sprayReachCache.get(key);
  if (spray === undefined) {
    const pos = buildTwigPrototypes(dna.twigForm, 1, {
      leafScaleCm: dna.leafScaleCm, tipRadiusM: dna.tipRadiusMm * 0.001, leafDroop: dna.leafDroop,
    })[0].position;
    let m = -Infinity;
    for (let i = 2; i < pos.length; i += 3) if (pos[i] > m) m = pos[i];
    spray = m;
    if (sprayReachCache.size >= SPRAY_REACH_CACHE_MAX) {
      const oldest = sprayReachCache.keys().next().value;
      if (oldest !== undefined) sprayReachCache.delete(oldest);
    }
    sprayReachCache.set(key, spray);
  }
  return spray;
}

function crownAsAsked<D extends CambiumDna>(
  dna: D,
  seed: number,
  target: TreeSize,
  options: SimulateTreeOptions,
  deferFinalize = false,
  hint?: CrownHint,
): { dna: D; sim?: CambiumTree; lightSnap?: SkyLightingSnapshot; crownHint?: CrownHint } {
  if (!dna.scaffoldPlanForks) return { dna };
  const spray = sprayReachOf(dna);
  const whorled = (dna.crownEnvelope ?? 0) >= 0.35;
  const hung = !whorled && dna.lowerLimbAngleDeg > HUNG_LIMBS_FROM_DEG;
  // (Limbs that leave a leader all the way up, on a tree whose habit goes with its age, begin where the leaves are asked for.)
  // (A crown much wider than deep begins a little lower, and so has a top.)
  const allUp = !whorled && !hung && dna.weeps !== undefined;
  if (allUp) target = { ...target, crownBase: target.crownBase - SQUAT_LOWER * target.height * clamp(target.crownRadius / Math.max(0.1, target.height - target.crownBase) - 0.7, 0, 1) };
  const clearMost = allUp ? CLEAR_UP_MOST : 0.6, clearLeast = allUp ? Math.max(0.02, target.crownBase / target.height - Math.max(LIMBS_UNDER_MOST, 0.3 * target.crownRadius / target.height - 0.03) - WIDE_UNDER * (dna.wideCrown ?? 0)) : 0.02;
  const spreadMost = dna.bushShoots && dna.stoolShoots ? BUSH_FIT_MOST : SPREAD_FIT_MOST;
  const wantLightVol = options.computeLightVolume ?? true;
  let nearest = dna, least = Infinity, best: CambiumTree | undefined, bestSnap: SkyLightingSnapshot | undefined;
  let spread = hint?.spreadFit ?? (allUp ? UP_FIT : 1), clear = hint?.clearStemFraction ?? (allUp ? clearLeast : dna.clearStemFraction ?? 0), before = 0;
  let hang = hint?.rimHang ?? 0, hungBefore = 0, highBefore = 0, lowBefore = -1;
  // (Leaves stand a little over the wood that carries them: 0.03 of a tree's height.)
  const rimFloor = hint?.rimFloor ?? Math.max(0.04, target.crownBase / target.height - 0.03);
  const hintBole = hint?.boleFloor;
  const hintClear = hint?.clearStemFraction;
  const hintRim = hint?.rimHang !== undefined;
  const maxPass1 = hint ? 3 : hung ? 9 : 6;
  const wideTol = hint ? 0.05 : 0.04;
  const highTol = hint ? 0.025 : 0.02;
  for (let pass = 0; pass < maxPass1; pass++) {
    const trial = (pass || allUp || hint)
      ? {
          ...dna,
          ...(pass || allUp || hint?.spreadFit !== undefined ? { spreadFit: spread } : {}),
          ...(((pass && whorled) || hintClear !== undefined) && { clearStemFraction: clear }),
          ...(allUp && { clearStemFraction: clear, crownBreakFrac: clear, boleFloor: clear }),
          ...(hung && (pass || hintRim) && { rimHang: hang, rimFloor }),
          ...(hintBole !== undefined && { boleFloor: hintBole }),
        }
      : dna;
    const sim = simulateCambiumTree(trial, seed, { ...options, targetSize: target, computeShadows: false, computeLightVolume: false, deferLobes: true, deferLight: true });
    const got = crownOf(sim, target.height, spray);
    const wide = got.reach / target.crownRadius;
    const high = whorled ? (got.base - target.crownBase) / target.height : hung || allUp ? (got.leaves - target.crownBase) / target.height : 0;
    const off = [Math.abs(wide - 1) / wideTol, Math.abs(high) / highTol];
    // (Added up: a crown base that cannot be met must not hide how far the width is off.)
    if (off[0] + off[1] < least) {
      [least, nearest, best] = [off[0] + off[1], trial, sim];
      if (wantLightVol) bestSnap = captureSingleGridSnapshot();
    }
    // (More stems than are planned for: the crown does not answer.)
    if (Math.max(...off) <= 1 || (got.reach === before && (!(hung || allUp) || got.leaves === lowBefore))) break;
    // (The width met, and the lowest limb as low or as high as it may be: no other plan is nearer.)
    if (allUp && off[0] <= 1 && clamp(clear - high, clearLeast, clearMost) === clear) break;
    before = got.reach;
    lowBefore = got.leaves;
    spread = clamp(spread / wide, SPREAD_FIT_LEAST, spreadMost);
    if (whorled || allUp) clear = clamp(clear - high, clearLeast, clearMost);
    if (!hung) continue;
    // How far the lowest leaves moved for the last change of the rim, where there was one; else what a rim's leaves,
    // most of the crown's depth under its top, move by.
    const moved = pass && hang !== hungBefore ? (high - highBefore) / (hang - hungBefore) : NaN;
    const rate = clamp(moved < 0 ? moved : -0.6 * (1 - target.crownBase / target.height), -1.2, -0.15);
    [hungBefore, highBefore] = [hang, high];
    hang = clamp(hang - high / rate, RIM_HANG_LEAST, RIM_HANG_MOST);
    // (As far as the rim may be hung, or stood up, and the width met: no other plan is nearer.)
    if ((pass || hintRim) && hang === hungBefore && off[0] <= 1) break;
  }
  if (!best) return { dna: nearest };
  const measured = (sim: CambiumTree) => {
    const got = crownOf(sim, target.height, spray, true);
    const under = whorled || hung ? 0 : (target.crownBase - got.leaves) / target.height;
    return { wide: got.reach / target.crownRadius, under, miss: Math.abs(got.reach / target.crownRadius - 1) / 0.04 + Math.max(0, under) / 0.02 };
  };
  let met = measured(best), last = met, trial = nearest;
  const asked = target.crownBase / target.height;
  const forkMost = Math.min(0.64, Math.max(dna.clearStemFraction ?? 0, dna.crownBreakFrac) + CLEAR_RAISED_MOST);
  const maxPass2 = hint ? 2 : 5;
  const wideOffMost = hint ? 0.07 : WIDE_OFF_MOST;
  for (let pass = 0; pass < maxPass2; pass++) {
    const low = last.under > LEAVES_UNDER_MOST;
    if (!low && Math.abs(last.wide - 1) <= wideOffMost) break;
    const { boleFloor } = trial;
    trial = { ...trial, spreadFit: clamp((trial.spreadFit ?? 1) / last.wide, SPREAD_FIT_LEAST, spreadMost) };
    // (A trunk that forks low keeps its fork: its leaves begin higher up its limbs.)
    if (low && dna.lowFork) trial.leafFloor = Math.min(0.75, asked + 0.15, (trial.leafFloor ?? asked) + last.under);
    else if (low && boleFloor === undefined) trial.boleFloor = Math.max(0, asked - 0.03);
    else if (low) {
      trial.boleFloor = Math.min(0.7, asked + 0.15, boleFloor! + last.under);
      trial.clearStemFraction = Math.min(forkMost, Math.max(trial.clearStemFraction ?? 0, dna.crownBreakFrac) + last.under);
    }
    const sim = simulateCambiumTree(trial, seed, { ...options, targetSize: target, computeShadows: false, computeLightVolume: false, deferLobes: true, deferLight: true });
    last = measured(sim);
    if (last.miss < met.miss) {
      [met, nearest, best] = [last, trial, sim];
      if (wantLightVol) bestSnap = captureSingleGridSnapshot();
    }
  }
  if (!deferFinalize && best && wantLightVol) {
    if (bestSnap) finalizeCambiumLight(best, bestSnap);
    finalizeTwigLobes(best);
  }
  const rawHint: CrownHint = {
    ...(nearest.spreadFit !== undefined ? { spreadFit: nearest.spreadFit } : {}),
    ...(nearest.clearStemFraction !== undefined ? { clearStemFraction: nearest.clearStemFraction } : {}),
    ...(nearest.rimHang !== undefined ? { rimHang: nearest.rimHang } : {}),
    ...(nearest.rimFloor !== undefined ? { rimFloor: nearest.rimFloor } : {}),
    ...(nearest.boleFloor !== undefined ? { boleFloor: nearest.boleFloor } : {}),
  };
  const crownHint = Object.keys(rawHint).length > 0 ? rawHint : undefined;
  return { dna: nearest, sim: best, lightSnap: bestSnap, crownHint };
}

function matureCambiumTree(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  site: Stand | undefined,
  options: CambiumGrowthOptions,
  hintOut?: { crownHint?: CrownHint },
): GrownTree {
  const slope = slopeOf(site), stand = levelStand(site);
  const target = cambiumSpecimenSize(species, size);
  if (species.architecture === "palm") {
    return growPalm(species, target, seed, undefined, false, options.singleStem, options.footStems !== undefined);
  }
  const sp = habitAt(species, target);
  const compiled = speciesToCambiumDna(species, target, stand, hasHostFoot(options));
  let dna = options.dna ? clampDna({ ...compiled, ...options.dna }) : compiled;
  const singleStem = Boolean(options.singleStem) && sp.architecture !== "shrub";
  const form = formOf(sp, seed, stand);
  const dnaStems =
    options.dna?.basalStems !== undefined && Number.isFinite(options.dna.basalStems)
      ? Math.max(1, Math.min(16, Math.round(options.dna.basalStems)))
      : undefined;
  const reqStems = singleStem
    ? 1
    : options.footStems !== undefined
      ? Math.max(1, Math.min(16, Math.round(options.footStems)))
      : dnaStems !== undefined
        ? dnaStems
        : sp.architecture === "shrub"
          ? Math.max(2, Math.min(12, Math.round(sp.stems ?? 5)))
          : dna.stoolShoots && dna.basalStems >= 2
            ? dna.basalStems
            : form.clump && form.stems >= 2
              ? Math.max(2, Math.min(4, form.stems))
              : undefined;
  const frac = clamp(target.height / Math.max(0.5, species.height), 0.12, 1.3);
  // (Asked for at fewer years than its size has, it is shown part of the way: its plan is still that of its whole life.)
  const life = Math.round(clamp(5 + (dna.matureYears - 5) * Math.pow(frac, 0.72), 5, 42)), years = options.years ?? life;
  // (The tree its size was found with, to be taken the first time it is asked for as it stands.)
  let found: CambiumTree | undefined, foundSnap: SkyLightingSnapshot | undefined, answers: Map<number, LimbAnswer> | undefined;
  const grow = (
    forecast?: SimulateTreeOptions["forecast"],
    observe?: SimulateTreeOptions["onGrowthYear"],
    inspect?: (sk: Skeleton, slots: Int32Array, live?: Map<number, number>) => void,
  ) => {
    const grown = forecast || observe || options.obstacles || slope ? undefined : found;
    const grownSnap = grown ? foundSnap : undefined;
    found = undefined;
    foundSnap = undefined;
    if (grown && !options.screenOnly) {
      if (grownSnap) finalizeCambiumLight(grown, grownSnap);
      finalizeTwigLobes(grown);
    }
    const sim = grown ?? simulateCambiumTree(dna, seed, {
      years,
      life,
      forecast,
      onGrowthYear: observe,
      stand,
      slope,
      answers,
      targetSize: target,
      obstacles: options.obstacles,
      windBias: options.windBias,
      computeShadows: false,
      computeLightVolume: !options.screenOnly,
      ...(options.screenOnly ? { deferLobes: true } : {}),
      singleStem,
      footStems: reqStems,
    });
    const fitTarget = options.naturalSize ? naturalSizeOf(sim) : target;
    const fitted = fitCambiumToGrownTree(sim, sp, fitTarget, stand, {
      singleStem,
      footStems: reqStems,
      inspect,
      joinedForks: options.joinedForks,
      seed,
      dna,
      clearHeight: target.crownBase,
      slope,
    });
    return options.naturalSize ? { ...fitted, size: target } : fitted;
  };
  const ways = { years, life, stand, windBias: options.windBias, singleStem, footStems: reqStems };
  const review = dna.pathReview ?? 0;
  const hasReview = Boolean(review && dna.scaffoldPlanForks && target.height > (dna.leaderReleaseHeight ?? 0));
  const reuseFound = !(slope || options.obstacles || (options.onGrowthYear && !hasReview));
  if (!options.naturalSize) {
    const res = crownAsAsked(dna, seed, target, { ...ways, computeLightVolume: reuseFound && !options.screenOnly }, true, options.crownHint);
    dna = res.dna;
    found = reuseFound || slope ? res.sim : undefined;
    foundSnap = reuseFound && !options.screenOnly ? res.lightSnap : undefined;
    if (hintOut && res.crownHint) hintOut.crownHint = res.crownHint;
  }
  if (slope) {
    // (On a slope a tree has the genes it has on level ground. It is grown there once to see what light each of its limbs
    // has, and then again with its trunk and each limb where that light takes it: slope.ts.)
    const clearY = singleStem ? Math.max(1.3716, target.crownBase) : 0;
    if (found || mayPlanScaffold(dna, clearY, !singleStem ? reqStems : undefined)) {
      const there = { ...ways, targetSize: target, computeShadows: false, computeLightVolume: false, limbsOnly: true };
      const level = found ?? simulateCambiumTree(dna, seed, there);
      found = undefined;
      foundSnap = undefined;
      if (level.limbs?.size) {
        answers = limbAnswers(level.limbs, simulateCambiumTree(dna, seed, { ...there, slope }).limbs!, dna.phototropism);
        answers.set(STEM, stemAnswer(slope, dna.phototropism, dna.leaderGravitropism));
      }
    } else {
      found = undefined;
      foundSnap = undefined;
    }
  }
  if (!hasReview) {
    return grow(undefined, options.onGrowthYear);
  }
  // During pathReview, defer lightVolume/sunVis4, lobe normals, and clump/twig fitting until the winning route is chosen.
  const run = (forecast?: SimulateTreeOptions["forecast"]) => {
    const grown = forecast || options.obstacles || slope ? undefined : found;
    let snap = grown ? foundSnap : undefined;
    found = undefined;
    foundSnap = undefined;
    const sim = grown ?? simulateCambiumTree(dna, seed, {
      years,
      life,
      forecast,
      stand,
      slope,
      answers,
      targetSize: target,
      obstacles: options.obstacles,
      windBias: options.windBias,
      computeShadows: false,
      computeLightVolume: false,
      deferLight: !options.screenOnly,
      deferLobes: true,
      singleStem,
      footStems: reqStems,
    });
    if (!grown && !options.screenOnly) snap = captureSingleGridSnapshot();
    const fitTarget = options.naturalSize ? naturalSizeOf(sim) : target;
    const state = fitCambiumSkeleton(sim, sp, fitTarget, stand, {
      singleStem,
      footStems: reqStems,
      joinedForks: options.joinedForks,
      seed,
      dna,
      clearHeight: target.crownBase,
      slope,
    }, options.naturalSize ? target : fitTarget);
    return { sim, snap, state, tree: state.reviewTree, slots: state.slots, live: state.live };
  };
  const finalizeRun = (cand: ReturnType<typeof run>): GrownTree => {
    if (!options.screenOnly) {
      if (cand.snap) finalizeCambiumLight(cand.sim, cand.snap);
      finalizeTwigLobes(cand.sim);
    }
    const fitted = finishFitCambiumTree(cand.state);
    return options.naturalSize ? { ...fitted, size: target } : fitted;
  };
  const original = run();
  const keep = () => (options.onGrowthYear ? grow(undefined, options.onGrowthYear) : finalizeRun(original));
  if (!original.slots.length) return keep();
  const propose = (span: number, phase: number) =>
    forecastGrowth(original.tree.skeleton, original.slots, review, dna.internodeLen, span, phase);
  const base = reviewGrowth(original.tree, original.slots, original.live);
  options.onRoute?.({ attempt: 0, contacts: base.crossings.size, unmapped: base.unresolved });
  if (![...base.involved].some((k) => k > 0) || !base.crossings.size) return keep();
  let chosen: { cand: ReturnType<typeof run>; path: ReturnType<typeof forecastGrowth>; cost: number } | undefined;
  const seen = new Set<string>();
  for (const [span, phase] of [[4, 0], [1, 0], [3, 0.5], [2, -0.5], [4, 1.5], [1, -1.5]]) {
    const path = propose(span, phase);
    const key = JSON.stringify([...path]);
    if (!path.size || seen.has(key)) continue;
    seen.add(key);
    const candidate = run(path);
    const check = reviewGrowth(candidate.tree, candidate.slots, candidate.live);
    const rejected = rejectRoute(base, check, path.keys());
    options.onRoute?.({ attempt: seen.size, contacts: check.crossings.size, unmapped: check.unresolved, rejected });
    if (rejected) continue;
    const cost = check.crossings.size + check.unresolved;
    if (!chosen || cost < chosen.cost) chosen = { cand: candidate, path, cost };
    if (![...check.involved].some((k) => k > 0)) break;
  }
  if (!chosen) return keep();
  return options.onGrowthYear ? grow(chosen.path, options.onGrowthYear) : finalizeRun(chosen.cand);
}

/** Inspect tapered volumes in the fitted rehearsal. Express the response
 * as a heading at a growth slot, never a displacement of finished wood.
 * A shoot must clear the rival through its next fork as well as at the tip. */
export function forecastGrowth(sk: Skeleton, slots: Int32Array, strength: number, pitch: number, span = 4, phase = 0) {
  const advice = new Map<number, { parent: number; heading: Point }>();
  if (!(strength > 0)) return advice;
  const { parent, radius, count, x, y, z } = sk;
  const at = (j: number): Point => [x[j], y[j], z[j]];
  const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const move = (a: Point, b: Point, k: number): Point => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
  const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const scale = (a: Point, k: number): Point => [k * a[0], k * a[1], k * a[2]];
  const start = (j: number) => Math.min(radius[parent[j]], 1.25 * radius[j]);
  const wood = new WoodIndex(pitch);
  const children = new Map<number, number[]>();
  for (let j = 1; j < count; j++) {
    const p = parent[j];
    if (p < 0) continue;
    if (slots[j] < 0) wood.addRaw(x[p], y[p], z[p], x[j], y[j], z[j], start(j), radius[j], p, j, sk);
    if (slots[j] > 0) {
      if (!children.has(p)) children.set(p, []);
      children.get(p)!.push(j);
    }
  }
  const related = (j: number, k: number) => {
    for (let i = parent[j]; i >= 0; i = parent[i]) if (i === k) return true;
    for (let a = j, u = 0; a >= 0 && u <= 5; a = parent[a], u++) {
      for (let b = k, v = 0; b >= 0 && v <= 5; b = parent[b], v++) if (a === b) return true;
    }
    return false;
  };
  const clearance = (j: number, a: Point, b: Point, margin: number) => {
    let gap = Infinity;
    const r0 = start(j) + margin, r1 = radius[j] + margin;
    const nHits = wood.queryIds(a[0], a[1], a[2], b[0], b[1], b[2], r0);
    const hits = wood.hits, wTo = wood.to;
    for (let h = 0; h < nHits; h++) {
      const id = hits[h];
      if (related(j, wTo[id])) continue;
      const s = wood.sepToBelow(id, a[0], a[1], a[2], b[0], b[1], b[2], r0, r1, gap);
      if (s < gap) gap = s;
    }
    return gap;
  };
  const shifted = new Map<number, Point>();
  for (let j = 1; j < count; j++) {
    const p = parent[j];
    if (advice.has(slots[j]) || slots[j] <= 0 || p < 0 || !slots[p]) continue;
    const offset = shifted.get(p);
    const a = offset ? move(at(p), offset, 1) : at(p), b = offset ? move(at(j), offset, 1) : at(j);
    if (offset) shifted.set(j, offset);
    const threatened = clearance(j, a, b, 0) < 0;
    if (!threatened && (span === 1 || !(children.get(j) ?? []).some((c) => clearance(c, b, move(b, sub(at(c), at(j)), 1), 0) < 0))) continue;
    const len = Math.hypot(...sub(b, a));
    if (len < 1e-6) continue;
    const d = scale(sub(b, a), 1 / len);
    const axis = cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    const u = scale(axis, 1 / Math.hypot(...axis)), v = cross(d, u);
    const pad = Math.min(0.08 * len, 0.4 * radius[j]) * strength;
    const run = [j];
    for (let t = 0; t < span - 1; t++) {
      const next = children.get(run[run.length - 1]);
      if (!next || next.length !== 1) break;
      run.push(next[0]);
    }
    const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let best: Point[] | undefined;
    for (let ring = 1; ring <= 8 && !best; ring++) {
      const t = (ring + Math.abs(phase) * 0.6) * strength * 0.105, cos = Math.cos(t), sin = Math.sin(t);
      let score = -Infinity;
      for (let i = 0; i < 24; i++) {
        const phi = (i + phase) * Math.PI / 12;
        const radial = move(scale(u, Math.cos(phi)), v, Math.sin(phi));
        const ax = cross(d, radial);
        const rotate = (s: Point) => move(move(scale(s, cos), cross(ax, s), sin), ax, (1 - cos) * dot(s, ax));
        let from = a, free = Infinity;
        const tips: Point[] = [];
        for (const k of run) {
          const tip = move(from, rotate(sub(at(k), at(parent[k]))), 1);
          free = Math.min(free, clearance(k, from, tip, pad));
          if (free < 0) break;
          tips.push(tip);
          from = tip;
        }
        if (free < 0) continue;
        const last = run[run.length - 1];
        for (const c of children.get(last) ?? []) {
          free = Math.min(free, clearance(c, from, move(from, sub(at(c), at(last)), 1), pad));
        }
        if (free >= 0 && free > score) { score = free; best = tips; }
      }
    }
    if (best) for (let i = 0; i < run.length; i++) {
      const k = run[i], step = sub(best[i], i ? best[i - 1] : a);
      const length = Math.hypot(...step);
      if (length < 1e-6) break;
      advice.set(slots[k], { parent: Math.abs(slots[parent[k]]), heading: scale(step, 1 / length) });
      shifted.set(k, sub(best[i], at(k)));
    }
  }
  return advice;
}
