import { keepWood, pruneCambiumTree } from "./cambium/prune.ts";
import { ramify } from "./cambium/ramify.ts";
import { reviewGrowth, rejectRoute } from "./cambium/pathReview.ts";
import { separation, WoodIndex, type Point } from "./cambium/clearance.ts";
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
import { type EnvironmentObstacle } from "./cambium/sky.ts";
import { buildTwigPrototypes } from "./cambium/twigs.ts";
import { agedSpray, type CambiumTree, type GroveMemberSpec, type SimulateTreeOptions, simulateCambiumGrove, simulateCambiumTree } from "./cambium/simulate.ts";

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
}

interface WoodPt {
  parent: number;
  order: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  state: number;
  /** One of the scaffold plan's limbs. */
  planned?: number;
}

interface RawClump {
  node: number;
  x: number;
  y: number;
  z: number;
  r: number;
  baseR: number;
  initArea: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  ny: number;
  nz: number;
  sky: number;
  ethylene: number;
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

function fitCambiumToGrownTree(
  sim: CambiumTree,
  sp: TreeSpecies,
  size: TreeSize,
  _stand: Stand | undefined,
  options: { inspect?: (sk: Skeleton, slots: Int32Array, live?: Map<number, number>) => void; singleStem: boolean; footStems?: number; joinedForks?: boolean; seed?: number; dna?: CambiumDna; clearHeight?: number; slope?: Slope },
): GrownTree {
  const src = sim.skeleton;
  const srcN = src.count;
  let tw = sim.twigs;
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
  const lobeDens = clamp(options.dna?.foliageLobeDensity ?? 0, 0, 1), sprayOf = options.dna?.weeps === undefined ? 1 : agedSpray(size.height);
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

  // 2. Build src children adjacency to extract clean root-collar stems & continuing order-0 axes
  const children: number[][] = Array.from({ length: srcN }, () => []);
  for (let i = 1; i < srcN; i++) {
    const p = src.parent[i];
    if (p >= 0) children[p].push(i);
  }

  const reqStems = options.singleStem
    ? 1
    : options.footStems !== undefined
      ? clamp(Math.round(options.footStems), 1, 16)
      : undefined;

  // Identify raw basal stems attached to root node 0
  const rootKids = [...children[0]];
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

  const wood: WoodPt[] = [];
  const remap = new Int32Array(srcN).fill(-1);

  const promoteStemChain = (startIdx: number): Set<number> => {
    const stemNodes = new Set<number>();
    let cur = startIdx;
    while (cur >= 0) {
      stemNodes.add(cur);
      const kids = children[cur];
      if (kids.length === 0) break;
      const curY = src.y[cur] * iso;
      let next = kids.find((k) => src.order[k] === 0);
      if (next === undefined && curY < stemMinTop) {
        let bestScore = -Infinity;
        for (const k of kids) {
          const dy = src.y[k] - src.y[cur];
          const sc = src.radius[k] * (0.55 + 0.45 * clamp(dy / Math.max(0.05, Math.hypot(src.x[k] - src.x[cur], dy, src.z[k] - src.z[cur])), -0.2, 1));
          if (sc > bestScore) {
            bestScore = sc;
            next = k;
          }
        }
      }
      if (next === undefined) break;
      cur = next;
    }
    return stemNodes;
  };

  if (effStems >= 2 && rootKids.length >= 1) {
    // Emit simulated root-collar stem subtrees cleanly on a root plate so TreeFoot & FOOT_CUTS match geometry.ts
    const K = effStems;
    const stemCount = Math.min(K, rootKids.length);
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
        const footIdx = wood.length;
        // (A stool's stem leans from the ground up; the others stand on a short upright foot.)
        const upright = sim.dna.stoolShoots ? 0 : iso;
        const offX = rPlate * Math.cos(baseAz) - src.x[ch] * upright;
        const offZ = rPlate * Math.sin(baseAz) - src.z[ch] * upright;
        wood.push({
          parent: -1,
          order: 0,
          x: rPlate * Math.cos(baseAz),
          y: 0,
          z: rPlate * Math.sin(baseAz),
          radius: Math.max(src.radius[ch], src.radius[0] / Math.sqrt(K)),
          state: 1,
        });

        const stemSet = promoteStemChain(ch);
        let highestStemIdx = footIdx;
        const stack: Array<{ srcIdx: number; dstParent: number }> = [{ srcIdx: ch, dstParent: footIdx }];
        while (stack.length > 0) {
          const { srcIdx, dstParent } = stack.pop()!;
          const isStemAxis = stemSet.has(srcIdx);
          const ord = isStemAxis ? 0 : Math.max(1, src.order[srcIdx]);
          const dstIdx = wood.length;
          const x = src.x[srcIdx] * iso + offX;
          const y = src.y[srcIdx] * iso;
          const z = src.z[srcIdx] * iso + offZ;
          wood.push({
            parent: dstParent,
            order: ord,
            x,
            y,
            z,
            radius: src.radius[srcIdx],
            state: sim.nodeState?.[srcIdx] ?? 1,
            planned: sim.nodePlanned?.[srcIdx],
          });
          if (remap[srcIdx] < 0) remap[srcIdx] = dstIdx;
          if (isStemAxis && y > wood[highestStemIdx].y) highestStemIdx = dstIdx;
          const kids = children[srcIdx];
          for (let qi = kids.length - 1; qi >= 0; qi--) {
            stack.push({ srcIdx: kids[qi], dstParent: dstIdx });
          }
        }
        if (wood[highestStemIdx].y < stemMinTop) {
          const prev = wood[highestStemIdx];
          const ext = wood.length;
          wood.push({
            parent: highestStemIdx,
            order: 0,
            x: prev.x + (stemMinTop - prev.y) * 0.14 * Math.cos(baseAz),
            y: stemMinTop,
            z: prev.z + (stemMinTop - prev.y) * 0.14 * Math.sin(baseAz),
            radius: Math.max(0.004, prev.radius * 0.72),
            state: 1,
          });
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
        const footIdx = wood.length;
        wood.push({
          parent: -1,
          order: 0,
          x: rPlate * Math.cos(az),
          y: 0,
          z: rPlate * Math.sin(az),
          radius: Math.max(0.006, src.radius[0] / Math.sqrt(K)),
          state: 1,
        });
        wood.push({
          parent: footIdx,
          order: 0,
          x: rPlate * Math.cos(az) + stemMinTop * 0.14 * Math.cos(az),
          y: stemMinTop,
          z: rPlate * Math.sin(az) + stemMinTop * 0.14 * Math.sin(az),
          radius: Math.max(0.004, (src.radius[0] / Math.sqrt(K)) * 0.72),
          state: 1,
        });
      }
    }
  } else {
    // Single-stem (or standard natural trunk) extraction starting at node 0
    const mainStemSet = rootKids.length > 0 ? promoteStemChain(rootKids[0]) : new Set<number>([0]);
    mainStemSet.add(0);

    wood.push({
      parent: -1,
      order: 0,
      x: 0,
      y: 0,
      z: 0,
      radius: src.radius[0],
      state: 1,
    });
    remap[0] = 0;

    let highestStemIdx = 0, collarIdx = -1;
    const queue: number[] = [...rootKids];
    // The fit rescales the height, so a limb the simulation kept clear can
    // land just under the host's collar. Raise that limb onto the collar.
    const low: number[] = [];
    const lift = new Map<number, number>();
    for (let qi = 0; qi < queue.length || low.length; qi++) {
      const raised = qi >= queue.length;
      if (raised && collarIdx < 0) break;
      if (raised) queue.push(low.shift()!);
      const i = queue[qi];
      const spParent = src.parent[i];
      let dstParent = raised ? collarIdx : spParent >= 0 ? remap[spParent] : 0;
      if (dstParent < 0) continue;

      let y = src.y[i] * iso;
      const onMainStem = mainStemSet.has(i);
      const ord = onMainStem ? 0 : Math.max(1, src.order[i]);

      // Honor singleStem collar clearance below max(crownBase, 1.3716)
      if (options.singleStem && ord > 0 && wood[dstParent].order === 0 && wood[dstParent].y < singleClearY - 1e-4) {
        if (src.y[spParent] * iso >= 0.75 * singleClearY) low.push(i);
        continue;
      }
      if (options.singleStem && ord === 0 && collarIdx < 0 && y > singleClearY && wood[dstParent].y < singleClearY) {
        const p = wood[dstParent], t = (singleClearY - p.y) / (y - p.y);
        collarIdx = wood.length;
        wood.push({ parent: dstParent, order: 0, x: 0, y: singleClearY, z: 0, radius: p.radius + t * (src.radius[i] - p.radius), state: 1 });
        dstParent = collarIdx;
      }
      // Ease the lift out along the limb so its form and its tips stay put.
      const rise = raised ? singleClearY - src.y[spParent] * iso : lift.get(spParent);
      if (rise) {
        const step = Math.hypot(src.x[i] - src.x[spParent], src.y[i] - src.y[spParent], src.z[i] - src.z[spParent]) * iso;
        const rest = Math.max(0, rise - step / 6);
        y += rest;
        if (rest) lift.set(i, rest);
      }

      const upright = options.singleStem && ord === 0 && y <= singleClearY;
      const x = upright ? 0 : src.x[i] * iso;
      const z = upright ? 0 : src.z[i] * iso;
      const dstIdx = wood.length;
      wood.push({
        parent: dstParent,
        order: ord,
        x,
        y,
        z,
        radius: src.radius[i],
        state: sim.nodeState?.[i] ?? 1,
        planned: sim.nodePlanned?.[i],
      });
      remap[i] = dstIdx;
      if (ord === 0 && y > wood[highestStemIdx].y) highestStemIdx = dstIdx;

      for (const ch of children[i]) queue.push(ch);
    }

    // Ensure main order-0 trunk reaches at least stemMinTop
    if (wood[highestStemIdx].y < stemMinTop) {
      const prev = wood[highestStemIdx];
      wood.push({
        parent: highestStemIdx,
        order: 0,
        x: options.singleStem ? 0 : prev.x,
        y: stemMinTop,
        z: options.singleStem ? 0 : prev.z,
        radius: Math.max(0.004, prev.radius * 0.72),
        state: 1,
      });
    }
  }

  // 3. Subdivide every `order === 0` segment at `FOOT_CUTS` / flare / breast cuts so geometry.ts & foot.ts agree within < 5 mm
  // (Not beside breast height, nor on a bush beside a node of its own: a piece of next to no length bends into a knuckle.)
  const beside = sim.dna.stoolShoots ? 0.006 * size.height : 1e-5;
  const cuts = [...(hostFoot ? FOOT_CUTS : [0.25 * hf, 0.65 * hf, 1.5 * hf]).filter((cut) => Math.abs(cut - bh) > beside), bh].sort((a, b) => a - b);
  const subWood: WoodPt[] = [];
  const subMap = new Int32Array(wood.length).fill(-1);
  for (let i = 0; i < wood.length; i++) {
    const pt = wood[i];
    let pIdx = pt.parent < 0 ? -1 : subMap[pt.parent];
    if (pIdx >= 0 && pt.order === 0 && subWood[pIdx].order === 0 && pt.y > subWood[pIdx].y + 1e-5) {
      const start = subWood[pIdx];
      for (const cut of cuts) {
        if (cut <= start.y + beside || cut >= pt.y - beside) continue;
        const t = (cut - start.y) / (pt.y - start.y);
        const upright = options.singleStem && cut <= singleClearY;
        subWood.push({
          parent: pIdx,
          order: 0,
          x: upright ? 0 : start.x + t * (pt.x - start.x),
          y: cut,
          z: upright ? 0 : start.z + t * (pt.z - start.z),
          radius: start.radius + t * (pt.radius - start.radius),
          state: pt.state,
        });
        pIdx = subWood.length - 1;
      }
    }
    subMap[i] = subWood.length;
    subWood.push({ ...pt, parent: pIdx });
  }

  // 4. Build the skeleton and normalize its cross-sectional area at breast height.
  const skCount = subWood.length;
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
    const n = subWood[i];
    const p = n.parent;
    nodeState[i] = n.state;
    sk.x[i] = n.x;
    sk.y[i] = n.y;
    sk.z[i] = n.z;
    sk.parent[i] = p;
    sk.order[i] = n.order;
    sk.radius[i] = Math.max(0.0018, n.radius);

    if (p < 0) {
      sk.limb[i] = i;
      sk.along[i] = 0;
    } else {
      sk.along[i] = sk.along[p] + Math.hypot(n.x - subWood[p].x, n.y - subWood[p].y, n.z - subWood[p].z);
      sk.limb[i] = n.order > 0 && subWood[p].order === 0 ? i : sk.limb[p];
      // (A stem is cut at breast height, so only the stretch that ends there counts.)
      if (n.order === 0 && subWood[p].y < bh && n.y >= bh) {
        const t = clamp((bh - subWood[p].y) / Math.max(1e-5, n.y - subWood[p].y), 0, 1);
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
  slenderEnds(sk, (i) => !!subWood[i].planned);
  // Remap indices inside `remap` through `subMap` for clump attachment
  for (let i = 0; i < srcN; i++) {
    if (remap[i] >= 0) remap[i] = subMap[remap[i]];
  }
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
  // Enforce monotonic parent >= child radius invariant
  for (let i = skCount - 1; i >= 1; i--) {
    const p = sk.parent[i];
    if (p >= 0 && sk.radius[p] < sk.radius[i]) sk.radius[p] = sk.radius[i];
  }

  if (options.inspect && sim.scaffoldSlots) {
    const slots = srcOfSub.map((k) => (k >= 0 ? (sim.scaffoldSlots![k] ?? 0) : 0));
    options.inspect(sk, Int32Array.from(slots), sim.liveScaffold);
  }

  // 5. Build foliage `Clumps` aligned isotropically to grown skeleton nodes & twig rays
  const pool: RawClump[] = [];
  const coveredNodes = new Set<number>();
  const graftRows: {
    node: number;
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
    ux: number;
    uy: number;
    uz: number;
    scale: number;
    ethylene: number;
    sunVis: number;
    kind: number;
  }[] = [];

  if (tw.count > 0) {
    const wTw = isCurtainWeep ? 0.65 : isShrub || size.height <= 7.5 ? 0.52 : 0.44;
    const nodeSpots = new Map<number, number[]>();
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
      const twigDir = norm3(tw.dx[k], tw.dy[k], tw.dz[k]);
      const twigUp = norm3(tw.ux[k], tw.uy[k], tw.uz[k]);
      const eth = tw.ethylene ? clamp(tw.ethylene[k], 0, 1) : 0;
      const sunBase = k * 4;
      const sunMean = tw.sunVis4
        ? clamp(0.25 * (tw.sunVis4[sunBase] + tw.sunVis4[sunBase + 1] + tw.sunVis4[sunBase + 2] + tw.sunVis4[sunBase + 3]), 0, 1)
        : clamp(tw.sky[k], 0, 1);

      if (dstNode >= 0 && nodeState[attach] !== 2) {
        const ground = 0.02 + riseAt(options.slope, txIso, tzIso);
        const gY = Math.max(ground, dstNode > 0 ? sk.y[attach] : tyIso);
        const hShare = gY / Math.max(0.5, size.height);
        const reproHash = (((k * 2654435761) ^ seedKey) >>> 0) / 4294967296;
        let gKind = 0;
        if (matureEnough && tw.sky[k] >= 0.45 && eth < 0.65) {
          if (coniferTree && hShare >= 0.42 && reproHash < 0.15) gKind = 1;
          else if (!coniferTree && hShare >= 0.35 && reproHash < 0.10) gKind = 2;
        }
        graftRows.push({
          node: attach,
          x: txIso,
          y: Math.max(ground, tyIso),
          z: tzIso,
          dx: twigDir[0],
          dy: twigDir[1],
          dz: twigDir[2],
          ux: twigUp[0],
          uy: twigUp[1],
          uz: twigUp[2],
          scale: clamp(tw.scale[k], 0.45, 1.45),
          ethylene: eth,
          sunVis: sunMean,
          kind: gKind,
        });
      }

      const shellFine = 1.04 - 0.30 * clamp(tw.sky[k], 0, 1);
      // (A clump is so much leaf, not one spray: smaller sprays, and more of them, make no smaller clumps.)
      let rk = clamp(baseClumpR * shellFine * clamp(tw.scale[k] / sprayOf, 0.76, 1.22), 0.08, maxInitClumpR);
      if (wTier > 0 && dstNode >= 0 && sk.order[attach] >= 1) rk = Math.max(0.08, rk * (1 - 0.10 * wTier));
      const tipAdvance = dstNode >= 0 && !skKids[attach] && !isCurtainWeep ? 0.22 * rk : 0;
      const cx = (dstNode >= 0 ? (1 - wTw) * sk.x[attach] + wTw * txIso : txIso) + twigDir[0] * tipAdvance;
      let cyRaw = (dstNode >= 0 ? (1 - wTw) * sk.y[attach] + wTw * tyIso : tyIso) + twigDir[1] * tipAdvance;
      if (limbShelfY && dstNode >= 0 && sk.order[attach] >= 1) {
        cyRaw = cyRaw + 0.34 * wTier * (limbShelfY[attach] - cyRaw);
      }
      const cz = (dstNode >= 0 ? (1 - wTw) * sk.z[attach] + wTw * tzIso : tzIso) + twigDir[2] * tipAdvance;
      const cy = Math.max(
        isCurtainWeep ? Math.max(0.38, rk * 0.90 + 0.04) : rk * 0.98 + 0.01,
        cyRaw,
      );
      if (!isCurtainWeep && !isShrub && dstNode >= 0) {
        const prevList = nodeSpots.get(attach);
        if (prevList) {
          let dup = false;
          for (let q = 0; q < prevList.length; q += 3) {
            const d2 = (cx - prevList[q]) ** 2 + (cy - prevList[q + 1]) ** 2 + (cz - prevList[q + 2]) ** 2;
            if (d2 < minDup2) {
              dup = true;
              break;
            }
          }
          if (dup) continue;
          prevList.push(cx, cy, cz);
        } else {
          nodeSpots.set(attach, [cx, cy, cz]);
        }
      }
      coveredNodes.add(attach);
      if (vaultFilter && cy < vaultTopY && Math.hypot(cx, cz) < vaultRad && tw.sky[k] < vaultSky) continue;
      pool.push({
        node: attach,
        x: cx,
        y: cy,
        z: cz,
        r: rk,
        baseR: rk,
        initArea: rk * rk,
        tx: twigDir[0],
        ty: twigDir[1],
        tz: twigDir[2],
        nx: tw.lobeNx[k],
        ny: tw.lobeNy[k],
        nz: tw.lobeNz[k],
        sky: tw.sky[k],
        ethylene: eth,
      });
    }
  }

  // Guarantee zero naked terminal branches: every living terminal branch tip carries a clump (dead snag stubs stay bare!)
  const terminalClumps = new Set<RawClump>();
  const midY = 0.5 * (size.crownBase + size.height);
  for (let i = 1; i < skCount; i++) {
    if (skKids[i] || sk.order[i] < 1 || nodeState[i] === 2) continue;
    if (coveredNodes.has(i)) continue;
    const p = sk.parent[i];
    if (p >= 0 && coveredNodes.has(p)) {
      const segLen2 = (sk.x[i] - sk.x[p]) ** 2 + (sk.y[i] - sk.y[p]) ** 2 + (sk.z[i] - sk.z[p]) ** 2;
      if (segLen2 <= 0.35 * 0.35) continue;
    }
    const twigDir = p >= 0 ? norm3(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) : ([0, 1, 0] as [number, number, number]);
    const out = norm3(sk.x[i], sk.y[i] - midY, sk.z[i]);
    const rk = clamp(0.82 * baseClumpR, 0.10, maxInitClumpR);
    const tc: RawClump = {
      node: i,
      x: sk.x[i],
      y: sk.y[i],
      z: sk.z[i],
      r: rk,
      baseR: rk,
      initArea: rk * rk,
      tx: twigDir[0],
      ty: twigDir[1],
      tz: twigDir[2],
      nx: out[0],
      ny: out[1],
      nz: out[2],
      sky: 0.72,
      ethylene: 0,
    };
    pool.push(tc);
    terminalClumps.add(tc);
    coveredNodes.add(i);
  }

  const buildGrafts = (): TreeGrafts | undefined => {
    const gc = graftRows.length;
    if (gc === 0) return undefined;
    const grafts: TreeGrafts = {
      count: gc,
      node: new Int32Array(gc),
      x: new Float32Array(gc),
      y: new Float32Array(gc),
      z: new Float32Array(gc),
      dx: new Float32Array(gc),
      dy: new Float32Array(gc),
      dz: new Float32Array(gc),
      ux: new Float32Array(gc),
      uy: new Float32Array(gc),
      uz: new Float32Array(gc),
      scale: new Float32Array(gc),
      ethylene: new Float32Array(gc),
      sunVis: new Float32Array(gc),
      kind: new Uint8Array(gc),
    };
    for (let i = 0; i < gc; i++) {
      const g = graftRows[i];
      grafts.node[i] = g.node;
      grafts.x[i] = g.x;
      grafts.y[i] = g.y;
      grafts.z[i] = g.z;
      grafts.dx[i] = g.dx;
      grafts.dy[i] = g.dy;
      grafts.dz[i] = g.dz;
      grafts.ux[i] = g.ux;
      grafts.uy[i] = g.uy;
      grafts.uz[i] = g.uz;
      grafts.scale[i] = g.scale;
      grafts.ethylene[i] = g.ethylene;
      grafts.sunVis[i] = g.sunVis;
      grafts.kind[i] = g.kind;
    }
    return grafts;
  };
  const grafts = buildGrafts();

  if (pool.length === 0) {
    return {
      size,
      skeleton: sk,
      nodeState,
      ...(grafts ? { grafts } : {}),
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

  // Select crown-skyline extrema, lifted terminals, and uncovered scaffold terminals as `preferred`
  const preferred = new Set<RawClump>();
  let topSite = pool[0];
  let botSite = pool[0];
  let outSite = pool[0];
  let topVal = -Infinity;
  let botVal = -Infinity;
  let outVal = -Infinity;
  for (const c of pool) {
    const tv = c.y + c.r;
    const bv = c.r - c.y;
    const ov = Math.hypot(c.x, c.z) + c.r;
    if (tv > topVal) {
      topVal = tv;
      topSite = c;
    }
    if (bv > botVal) {
      botVal = bv;
      botSite = c;
    }
    if (ov > outVal) {
      outVal = ov;
      outSite = c;
    }
    if (isWhorledConifer && sk.order[c.node] <= 1 && c.y >= 0.78 * size.height) {
      preferred.add(c);
    }
  }
  preferred.add(topSite);
  preferred.add(botSite);
  preferred.add(outSite);
  for (const tc of terminalClumps) preferred.add(tc);

  if (!isCurtainWeep) {
    const coveredPath = new Uint8Array(skCount);
    const markPath = (node: number) => {
      for (let i = node; i >= 0 && !coveredPath[i]; i = sk.parent[i]) coveredPath[i] = 1;
    };
    for (const c of preferred) markPath(c.node);
    const lastCovered = new Float32Array(skCount);
    const gapAlong = clamp(size.height * 0.065, 0.28, 1.10);
    while (preferred.size < 180) {
      for (let i = 0; i < skCount; i++) {
        const p = sk.parent[i];
        lastCovered[i] = coveredPath[i] || p < 0 ? sk.along[i] : lastCovered[p];
      }
      let best: RawClump | undefined;
      let bestReach = gapAlong;
      for (const c of pool) {
        if (preferred.has(c)) continue;
        const reach = sk.along[c.node] - lastCovered[c.node];
        if (reach > bestReach) {
          bestReach = reach;
          best = c;
        }
      }
      if (!best) break;
      preferred.add(best);
      markPath(best.node);
    }
  }

  // 3D voxel-pocket stratification + shareArea thinning (scaled by species `openness` & `clusters`)
  const openScale = clamp(1.0 - 0.40 * sp.openness, 0.50, 1.06);
  const clusterThin = clusters > 0 ? 1 - 0.25 * clusters : 1;
  const rawBudget = isCurtainWeep
    ? Math.min(720, Math.max(360, pool.length))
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

  const rest = pool.filter((c) => !preferred.has(c)).sort((a, b) => b.sky - a.sky);
  const span = 1.28 * Math.cbrt(Math.max(0.2, size.crownRadius ** 2 * Math.max(0.5, depth)) / Math.max(1, budget));
  const pockets = new Set<string>();
  const pocketReps: RawClump[] = [];
  const pocketRest: RawClump[] = [];
  for (const c of rest) {
    const key = `${Math.floor(c.x / span)},${Math.floor(c.y / span)},${Math.floor(c.z / span)}`;
    if (!pockets.has(key)) {
      pockets.add(key);
      pocketReps.push(c);
    } else {
      pocketRest.push(c);
    }
  }
  const ordered: RawClump[] = [...preferred, ...pocketReps, ...pocketRest];

  const kept: RawClump[] = [];
  const accumArea: number[] = [];
  for (const c of ordered) {
    const isPref = preferred.has(c);
    let nearest = -1;
    let bestRatio2 = !isPref && kept.length >= budget ? 9 : 1;
    if (!isPref) {
      for (let g = 0; g < kept.length; g++) {
        const o = kept[g];
        const d = gap * (c.r + o.r);
        const dist2 = (c.x - o.x) ** 2 + (c.y - o.y) ** 2 + (c.z - o.z) ** 2;
        if (dist2 >= bestRatio2 * d * d) continue;
        nearest = g;
        bestRatio2 = dist2 / (d * d);
      }
    }
    if (nearest >= 0) {
      accumArea[nearest] += c.initArea * (bestRatio2 < 1 ? 0.62 + 0.38 * bestRatio2 : 1 / Math.sqrt(bestRatio2));
    } else if (kept.length < budget || isPref) {
      kept.push({ ...c });
      accumArea.push(c.initArea);
    }
  }

  // Guarantee zero naked terminal branch tips even after budget/gap thinning
  const maxSafeGap = Math.max(1.10, 0.165 * size.height);
  const maxSafeGap2 = maxSafeGap * maxSafeGap;
  for (let i = 1; i < skCount; i++) {
    if (skKids[i] || sk.order[i] < 1 || nodeState[i] === 2) continue;
    let nearestD2 = Infinity;
    for (let g = 0; g < kept.length; g++) {
      const d2 = (sk.x[i] - kept[g].x) ** 2 + (sk.y[i] - kept[g].y) ** 2 + (sk.z[i] - kept[g].z) ** 2;
      if (d2 < nearestD2) nearestD2 = d2;
    }
    if (nearestD2 > maxSafeGap2) {
      const p = sk.parent[i];
      const twigDir = p >= 0 ? norm3(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) : ([0, 1, 0] as [number, number, number]);
      const out = norm3(sk.x[i], sk.y[i] - midY, sk.z[i]);
      const rk = clamp(0.82 * baseClumpR, 0.10, maxInitClumpR);
      kept.push({
        node: i,
        x: sk.x[i],
        y: sk.y[i],
        z: sk.z[i],
        r: rk,
        baseR: rk,
        initArea: rk * rk,
        tx: twigDir[0],
        ty: twigDir[1],
        tz: twigDir[2],
        nx: out[0],
        ny: out[1],
        nz: out[2],
        sky: 0.72,
        ethylene: 0,
      });
      accumArea.push(rk * rk);
    }
  }

  const maxExpand = isCurtainWeep ? 1.48 : isWhorledConifer ? (pads >= 0.6 ? 1.85 : 1.55) : isPine ? 1.52 : isShrub || size.height <= 7.5 ? 2.15 : isSmallTree ? 1.75 : 1.55;
  let rawSumR2 = 0;
  for (let g = 0; g < kept.length; g++) {
    const c = kept[g];
    const mult = accumArea[g] / Math.max(1e-4, c.initArea);
    const shellCap = isShrub || size.height <= 7.5 || isCurtainWeep ? maxExpand : 1.46 - 0.34 * clamp(c.sky, 0, 1);
    const growMult = Math.min(maxExpand, shellCap, 1 + 0.24 * Math.log1p(Math.max(0, mult - 1)));
    c.r = clamp(Math.max(c.baseR, c.baseR * growMult), 0.09, maxClumpR);
    rawSumR2 += c.r * c.r;
  }
  const baseEnvelopeArea = size.crownRadius ** 2 + 0.55 * size.crownRadius * depth;
  const dnaDens = options.dna ? clamp(options.dna.foliageDensity, 0.45, 1.75) : 1.0;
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
  for (let g = 0; g < kept.length; g++) {
    const c = kept[g];
    c.r = clamp(c.r * laiScale, 0.09, maxClumpR * 1.15);
    c.y = Math.max(c.y, isCurtainWeep ? Math.max(0.38, c.r + 0.02) : c.r * 0.96 + 0.01);
  }

  const m = kept.length;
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

  for (let k = 0; k < m; k++) {
    const c = kept[k];
    clumps.x[k] = c.x;
    clumps.y[k] = c.y;
    clumps.z[k] = c.z;
    clumps.radius[k] = c.r;
    clumps.node[k] = c.node;
    clumpEthylene[k] = c.ethylene;
    let gx = c.x / Math.max(0.2, size.crownRadius) + 0.30 * c.tx;
    let gy = 0.48 + clamp((c.y - size.crownBase) / Math.max(0.2, depth), 0, 1) * 0.42;
    let gz = c.z / Math.max(0.2, size.crownRadius) + 0.30 * c.tz;
    let cover = 0;
    for (let j = 0; j < m; j++) {
      if (j === k) continue;
      const o = kept[j];
      const dx = c.x - o.x;
      const dy = c.y - o.y;
      const dz = c.z - o.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const spanN = 1.65 * (c.r + o.r);
      if (d2 >= spanN * spanN || d2 < 1e-10) continue;
      const d = Math.sqrt(d2);
      const w = (1 - d / spanN) ** 2;
      gx += (dx / d) * w;
      gy += (dy / d) * w;
      gz += (dz / d) * w;
      cover += w * (dy <= 0 ? 1 : 0.35);
    }
    const gNorm = norm3(gx, gy, gz);
    const cNorm = norm3(c.nx, c.ny, c.nz);
    const nVec = norm3(0.45 * cNorm[0] + 0.55 * gNorm[0], 0.45 * cNorm[1] + 0.55 * gNorm[1], 0.45 * cNorm[2] + 0.55 * gNorm[2]);
    clumps.nx[k] = nVec[0];
    clumps.ny[k] = nVec[1];
    clumps.nz[k] = nVec[2];
    clumps.depth[k] = clamp(0.55 * (1 - Math.exp(-cover)) + 0.45 * (1 - c.sky), 0, 1);
    clumps.tx[k] = c.tx;
    clumps.ty[k] = c.ty;
    clumps.tz[k] = c.tz;
  }

  const useJoinedForks = options.joinedForks ?? true;

  // 6. Preserve standalone Cambium structural & optical data (3D twigs, 3D light volume, vascular buttresses)
  const dna = options.dna ?? sim.dna;
  const cbSeed = options.seed ?? sim.seed;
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
    const td = norm3(tw.dx[k], tw.dy[k], tw.dz[k]);
    const tu = norm3(tw.ux[k], tw.uy[k], tw.uz[k]);
    const ln = norm3(tw.lobeNx[k], tw.lobeNy[k], tw.lobeNz[k]);
    twigs.dx[k] = td[0];
    twigs.dy[k] = td[1];
    twigs.dz[k] = td[2];
    twigs.upx[k] = tu[0];
    twigs.upy[k] = tu[1];
    twigs.upz[k] = tu[2];
    twigs.lobeNx[k] = ln[0];
    twigs.lobeNy[k] = ln[1];
    twigs.lobeNz[k] = ln[2];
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
    planned: Uint8Array.from(subWood, (w) => (w.planned || w.order <= (sim.scaffold ? 0 : 2) ? 1 : 0)),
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
    const dna = m.naturalSize ? own : crownAsAsked(own, m.seed, target, { years, life, windBias: options.windBias }).dna;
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
function idealTree(species: TreeSpecies, size: TreeSize, seed: number, stand: Stand | undefined, options: CambiumGrowthOptions, dna: CambiumDna, k: number): GrownTree {
  const recipe = idealRecipe(dna);
  if (!recipe) {
    if (dna.weeps === undefined) return matureCambiumTree(species, size, seed, stand, options);
    // (A tree that weeps only with age is not drawn anew: it is the one it grows as, of calmer genes and with an even outline.)
    const tree = matureCambiumTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...idealGenes(dna, k) } }), native = tree.cambium;
    return native?.twigs.count ? evenOutline(tree, k) : tree;
  }
  // (Its crown is drawn with its sprays at their full size, and they keep the one they get there.)
  const genes = idealGenes(dna, k), tree = fullSprays(matureCambiumTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...genes } }), { ...dna, ...genes });
  const native = tree.cambium;
  if (!native?.twigs.count) return tree;
  const { count: old, x, y, z } = tree.skeleton, was = [x.slice(), y.slice(), z.slice()], { twigs, from } = idealizeCrown(tree.skeleton, native.twigs, tree.size.height, tree.size.crownBase, seed, dna.lowFork || dna.limbsBetween ? { ...recipe, widest: tree.size.crownRadius } : recipe, k, slopeOf(stand));
  // (A new node has the state and the light of the wood it grew from.)
  const sun = new Float32Array(4 * (old + from.length));
  sun.set(native.nodeSunVis4.subarray(0, 4 * old));
  from.forEach((j, i) => sun.set(native.nodeSunVis4.subarray(4 * j, 4 * j + 4), 4 * (old + i)));
  const state = tree.nodeState && Uint8Array.from({ length: old + from.length }, (_, i) => tree.nodeState![i < old ? i : from[i - old]]);
  const planned = native.planned && Uint8Array.from({ length: old + from.length }, (_, i) => native.planned![i] ?? 0);
  // (The shoots go with their wood; the clumps the other looks draw are gathered again, from where the sprays are now.)
  const moved = <T extends { node: Int32Array; x: Float32Array; y: Float32Array; z: Float32Array }>(a: T): T => ({
    ...a,
    x: a.x.map((v, i) => v + tree.skeleton.x[a.node[i]] - was[0][a.node[i]]),
    y: a.y.map((v, i) => v + tree.skeleton.y[a.node[i]] - was[1][a.node[i]]),
    z: a.z.map((v, i) => v + tree.skeleton.z[a.node[i]] - was[2][a.node[i]]),
  });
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
  return recipe.pads || recipe.borne ? withoutWires(clean, k, (t) => ramify(t, { ...dna, ...genes }, seed, true), recipe.borne ? BROAD_ROUNDS : undefined) : clean;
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
): { tree: GrownTree; dna: CambiumDna; drawn: boolean } {
  const k = clamp(options.ideal ?? 0, 0, 1);
  const dna = clampDna({ ...speciesToCambiumDna(species, cambiumSpecimenSize(species, size), levelStand(stand), hasHostFoot(options)), ...options.dna });
  if (k > 0) {
    const deep = deepCrown(dna, size), own = { ...dna, ...deep };
    return { tree: idealTree(species, size, seed, stand, { ...options, dna: { ...options.dna, ...deep } }, own, k), dna: { ...own, ...idealGenes(own, k) }, drawn: Boolean(idealRecipe(own)) };
  }
  const tree = matureCambiumTree(species, size, seed, stand, options), even = dna.weeps === undefined ? 0 : YOUNG_EVEN * (1 - Math.min(1, dna.weeps));
  return { tree: even && tree.cambium?.twigs.count ? evenOutline(tree, even) : tree, dna, drawn: false };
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
function crownAsAsked<D extends CambiumDna>(dna: D, seed: number, target: TreeSize, options: SimulateTreeOptions): { dna: D; sim?: CambiumTree } {
  if (!dna.scaffoldPlanForks) return { dna };
  const spray = Math.max(...buildTwigPrototypes(dna.twigForm, 1, {
    leafScaleCm: dna.leafScaleCm, tipRadiusM: dna.tipRadiusMm * 0.001, leafDroop: dna.leafDroop,
  })[0].position.filter((_, i) => i % 3 === 2));
  const whorled = (dna.crownEnvelope ?? 0) >= 0.35;
  const hung = !whorled && dna.lowerLimbAngleDeg > HUNG_LIMBS_FROM_DEG;
  // (Limbs that leave a leader all the way up, on a tree whose habit goes with its age, begin where the leaves are asked for.)
  // (A crown much wider than deep begins a little lower, and so has a top.)
  const allUp = !whorled && !hung && dna.weeps !== undefined;
  if (allUp) target = { ...target, crownBase: target.crownBase - SQUAT_LOWER * target.height * clamp(target.crownRadius / Math.max(0.1, target.height - target.crownBase) - 0.7, 0, 1) };
  const clearMost = allUp ? CLEAR_UP_MOST : 0.6, clearLeast = allUp ? Math.max(0.02, target.crownBase / target.height - Math.max(LIMBS_UNDER_MOST, 0.3 * target.crownRadius / target.height - 0.03) - WIDE_UNDER * (dna.wideCrown ?? 0)) : 0.02;
  const spreadMost = dna.bushShoots && dna.stoolShoots ? BUSH_FIT_MOST : SPREAD_FIT_MOST;
  let nearest = dna, least = Infinity, best: CambiumTree | undefined, spread = allUp ? UP_FIT : 1, clear = allUp ? clearLeast : dna.clearStemFraction ?? 0, before = 0;
  let hang = 0, hungBefore = 0, highBefore = 0, lowBefore = -1;
  // (Leaves stand a little over the wood that carries them: 0.03 of a tree's height.)
  const rimFloor = Math.max(0.04, target.crownBase / target.height - 0.03);
  for (let pass = 0; pass < (hung ? 9 : 6); pass++) {
    const trial = pass || allUp ? { ...dna, spreadFit: spread, ...(whorled && { clearStemFraction: clear }), ...(allUp && { clearStemFraction: clear, crownBreakFrac: clear, boleFloor: clear }), ...(hung && { rimHang: hang, rimFloor }) } : dna;
    const sim = simulateCambiumTree(trial, seed, { ...options, targetSize: target, computeShadows: false, computeLightVolume: true });
    const got = crownOf(sim, target.height, spray);
    const wide = got.reach / target.crownRadius;
    const high = whorled ? (got.base - target.crownBase) / target.height : hung || allUp ? (got.leaves - target.crownBase) / target.height : 0;
    const off = [Math.abs(wide - 1) / 0.04, Math.abs(high) / 0.02];
    // (Added up: a crown base that cannot be met must not hide how far the width is off.)
    if (off[0] + off[1] < least) [least, nearest, best] = [off[0] + off[1], trial, sim];
    // (More stems than are planned for: the crown does not answer.)
    if (Math.max(...off) <= 1 || (got.reach === before && (!(hung || allUp) || got.leaves === lowBefore))) break;
    // (The width met, and the lowest limb as low or as high as it may be: no other plan is nearer.)
    if (allUp && off[0] <= 1 && clamp(clear - high, clearLeast, clearMost) === clear) break;
    before = got.reach;
    lowBefore = got.leaves;
    spread = clamp(spread / wide, SPREAD_FIT_LEAST, spreadMost);
    clear = clamp(clear - high, clearLeast, clearMost);
    if (!hung) continue;
    // How far the lowest leaves moved for the last change of the rim, where there was one; else what a rim's leaves,
    // most of the crown's depth under its top, move by.
    const moved = pass && hang !== hungBefore ? (high - highBefore) / (hang - hungBefore) : NaN;
    const rate = clamp(moved < 0 ? moved : -0.6 * (1 - target.crownBase / target.height), -1.2, -0.15);
    [hungBefore, highBefore] = [hang, high];
    hang = clamp(hang - high / rate, RIM_HANG_LEAST, RIM_HANG_MOST);
    // (As far as the rim may be hung, or stood up, and the width met: no other plan is nearer.)
    if (pass && hang === hungBefore && off[0] <= 1) break;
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
  for (let pass = 0; pass < 5; pass++) {
    const low = last.under > LEAVES_UNDER_MOST;
    if (!low && Math.abs(last.wide - 1) <= WIDE_OFF_MOST) break;
    const { boleFloor } = trial;
    trial = { ...trial, spreadFit: clamp((trial.spreadFit ?? 1) / last.wide, SPREAD_FIT_LEAST, spreadMost) };
    // (A trunk that forks low keeps its fork: its leaves begin higher up its limbs.)
    if (low && dna.lowFork) trial.leafFloor = Math.min(0.75, asked + 0.15, (trial.leafFloor ?? asked) + last.under);
    else if (low && boleFloor === undefined) trial.boleFloor = Math.max(0, asked - 0.03);
    else if (low) {
      trial.boleFloor = Math.min(0.7, asked + 0.15, boleFloor! + last.under);
      trial.clearStemFraction = Math.min(forkMost, Math.max(trial.clearStemFraction ?? 0, dna.crownBreakFrac) + last.under);
    }
    const sim = simulateCambiumTree(trial, seed, { ...options, targetSize: target, computeShadows: false, computeLightVolume: true });
    last = measured(sim);
    if (last.miss < met.miss) [met, nearest, best] = [last, trial, sim];
  }
  return { dna: nearest, sim: best };
}

function matureCambiumTree(
  species: TreeSpecies,
  size: TreeSize,
  seed: number,
  site: Stand | undefined,
  options: CambiumGrowthOptions,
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
  let found: CambiumTree | undefined, answers: Map<number, LimbAnswer> | undefined;
  const grow = (
    forecast?: SimulateTreeOptions["forecast"],
    observe?: SimulateTreeOptions["onGrowthYear"],
    inspect?: (sk: Skeleton, slots: Int32Array, live?: Map<number, number>) => void,
  ) => {
    const grown = forecast || observe || options.obstacles || slope ? undefined : found;
    found = undefined;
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
      computeLightVolume: true,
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
  if (!options.naturalSize) ({ dna, sim: found } = crownAsAsked(dna, seed, target, ways));
  if (slope) {
    // (On a slope a tree has the genes it has on level ground. It is grown there once to see what light each of its limbs
    // has, and then again with its trunk and each limb where that light takes it: slope.ts.)
    const there = { ...ways, targetSize: target, computeShadows: false, computeLightVolume: true };
    const level = found ?? simulateCambiumTree(dna, seed, there);
    if (level.limbs?.size) {
      answers = limbAnswers(level.limbs, simulateCambiumTree(dna, seed, { ...there, slope }).limbs!, dna.phototropism);
      answers.set(STEM, stemAnswer(slope, dna.phototropism, dna.leaderGravitropism));
    }
  }
  const review = dna.pathReview ?? 0;
  if (!review || !dna.scaffoldPlanForks || target.height <= (dna.leaderReleaseHeight ?? 0)) {
    return grow(undefined, options.onGrowthYear);
  }
  const run = (forecast?: SimulateTreeOptions["forecast"]) => {
    let slots = new Int32Array(0), live: Map<number, number> | undefined;
    const tree = grow(forecast, undefined, (_, ids, parents) => {
      slots = ids.slice();
      live = parents;
    });
    return { tree, slots, live };
  };
  const original = run();
  const keep = () => (options.onGrowthYear ? grow(undefined, options.onGrowthYear) : original.tree);
  if (!original.slots.length) return keep();
  const propose = (span: number, phase: number) =>
    forecastGrowth(original.tree.skeleton, original.slots, review, dna.internodeLen, span, phase);
  const base = reviewGrowth(original.tree, original.slots, original.live);
  options.onRoute?.({ attempt: 0, contacts: base.crossings.size, unmapped: base.unresolved });
  if (![...base.involved].some((k) => k > 0) || !base.crossings.size) return keep();
  let chosen: { tree: GrownTree; path: ReturnType<typeof forecastGrowth>; cost: number } | undefined;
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
    if (!chosen || cost < chosen.cost) chosen = { tree: candidate.tree, path, cost };
    if (![...check.involved].some((k) => k > 0)) break;
  }
  if (!chosen) return keep();
  return options.onGrowthYear ? grow(chosen.path, options.onGrowthYear) : chosen.tree;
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
    if (slots[j] < 0) wood.add({ tree: sk, from: p, to: j, a: at(p), b: at(j), r0: start(j), r1: radius[j] });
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
    for (const s of wood.near(a, b, start(j) + margin)) {
      if (related(j, s.to)) continue;
      gap = Math.min(gap, separation(a, b, start(j) + margin, radius[j] + margin, s));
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
