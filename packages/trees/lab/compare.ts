// Pure layout and anatomy-ledger helpers for comparing the three growth algorithms
// (Classic, Seasonal, Cambium) in the tree lab. No DOM globals so Node tests can import directly.

import {
  type CambiumDna,
  type CambiumGrowthOptions,
  type EnvironmentObstacle,
  LIFE_STAGE_KEYS,
  OPEN_STAND,
  type SeasonalGrowthOptions,
  TREE_GROWTH_MODELS,
  clampDna,
  type GrownTree,
  type Stand,
  type TreeGrowthModel,
  type TreeSize,
  type TreeSpecies,
  lifeStageSizes,
  rockCollidersToObstacles,
} from "../src/index.ts";

export type CompareLayout = "trio" | "stack" | "seeds" | "ages" | "stands";

export const COMPARE_LAYOUTS: readonly [label: string, key: CompareLayout][] = [
  ["Side by side", "trio"],
  ["Flicker", "stack"],
  ["3 seeds", "seeds"],
  ["Life stages", "ages"],
  ["Stands", "stands"],
];

export interface CompareModelMeta {
  model: TreeGrowthModel;
  label: string;
  short: string;
  subtitle: string;
  color: string;
  hex: number;
}

export const COMPARE_MODEL_META: Readonly<Record<TreeGrowthModel, CompareModelMeta>> = {
  classic: {
    model: "classic",
    label: "Classic",
    short: "Cls",
    subtitle: "Parametric envelope",
    color: "#7a542e",
    hex: 0x7a542e,
  },
  seasonal: {
    model: "seasonal",
    label: "Seasonal",
    short: "Sea",
    subtitle: "Shoot cohorts",
    color: "#2c6863",
    hex: 0x2c6863,
  },
  cambium: {
    model: "cambium",
    label: "Cambium",
    short: "Cam",
    subtitle: "Endogenous DNA + light",
    color: "#2b6e44",
    hex: 0x2b6e44,
  },
};

export interface CompareSlot {
  x: number;
  z: number;
  seed: number;
  yaw?: number;
  size?: TreeSize;
  stand?: Stand;
  slotLabel: string;
}

export interface ComparePlan {
  layout: CompareLayout;
  slotsPerModel: number;
  perModel: Record<TreeGrowthModel, { slots: CompareSlot[]; anchor: { x: number; z: number } }>;
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    spanX: number;
    spanZ: number;
    maxHeight: number;
    stepX: number;
  };
}

export interface ModelAnatomyStats {
  model: TreeGrowthModel;
  ms: number;
  height: number;
  crownRadius: number;
  crownBase: number;
  skeletonNodes: number;
  maxOrder: number;
  foliageCount: number;
  foliageKind: "clumps" | "fronds";
  nearWood: number;
  nearLeaves: number;
  closeTriangles: number;
}

const STAND_PRESETS: Record<"open" | "edge" | "interior", Stand> = {
  open: { ...OPEN_STAND },
  edge: { enclosure: 0.52, lopsided: 0.62, openX: 1, openZ: 0, canopy: 1.0, gap: 0.35 },
  interior: { enclosure: 0.85, lopsided: 0.05, openX: 1, openZ: 0, canopy: 1.05, gap: 0.2 },
};

const MODEL_COLUMN: Readonly<Record<TreeGrowthModel, number>> = {
  classic: -1,
  seasonal: 0,
  cambium: 1,
};

function slotSeed(baseSeed: number, k: number): number {
  return (1001 + Math.imul(Math.round(baseSeed) | 0, 7919) + Math.imul(k, 104729)) >>> 0;
}

/**
 * Plan deterministic world-space coordinates, sizes, stands, and matching seeds for
 * Classic (left), Seasonal (center), and Cambium (right).
 */
export function planCompareLayout(
  sp: TreeSpecies,
  opts: {
    layout: CompareLayout;
    seed: number;
    gapScale?: number;
    standMode?: "auto" | "open" | "edge" | "interior";
  },
): ComparePlan {
  const { layout, seed } = opts;
  const gap = Math.min(2.2, Math.max(0.6, opts.gapScale ?? 1));
  const standMode = opts.standMode ?? "auto";
  const explicitStand = standMode === "auto" ? undefined : { ...STAND_PRESETS[standMode] };
  const explicitYaw = standMode === "edge" || standMode === "interior" ? undefined : 0;

  let stepX = 0;
  let slotsPerModel = 1;
  const perModel = {} as Record<TreeGrowthModel, { slots: CompareSlot[]; anchor: { x: number; z: number } }>;

  if (layout === "trio" || layout === "stack") {
    stepX = layout === "trio" ? Math.max(5.5, (sp.crownRadius * 2.6 + 2.4) * gap) : 0;
    const s0 = slotSeed(seed, 0);
    for (const model of TREE_GROWTH_MODELS) {
      const col = layout === "trio" ? MODEL_COLUMN[model] : 0;
      const x = col * stepX;
      perModel[model] = {
        slots: [
          {
            x,
            z: 0,
            seed: s0,
            yaw: explicitYaw,
            ...(explicitStand ? { stand: { ...explicitStand } } : {}),
            slotLabel: COMPARE_MODEL_META[model].label,
          },
        ],
        anchor: { x, z: 0 },
      };
    }
  } else if (layout === "seeds") {
    slotsPerModel = 3;
    stepX = Math.max(6.8, (sp.crownRadius * 2.9 + 2.8) * gap);
    const stepZ = Math.max(5.5, (sp.crownRadius * 2.35 + 2.0) * gap);
    for (const model of TREE_GROWTH_MODELS) {
      const col = MODEL_COLUMN[model];
      const slots: CompareSlot[] = [];
      for (let k = 0; k < 3; k++) {
        slots.push({
          x: col * stepX + (k - 1) * (stepX * 0.13),
          z: (1 - k) * stepZ,
          seed: slotSeed(seed, k),
          yaw: explicitYaw,
          ...(explicitStand ? { stand: { ...explicitStand } } : {}),
          slotLabel: `Seed #${k + 1}`,
        });
      }
      perModel[model] = { slots, anchor: { x: slots[0].x, z: slots[0].z } };
    }
  } else if (layout === "ages") {
    const stages = lifeStageSizes(sp);
    slotsPerModel = stages.length;
    stepX = Math.max(6.8, (sp.crownRadius * 2.95 + 2.8) * gap);
    const stepZ = Math.max(4.5, (sp.crownRadius * 1.9 + 1.8) * gap);
    const zOffsets = [1.35, 0.5, -0.4, -1.45];
    const xEchelon = [-0.17, -0.06, 0.06, 0.17];
    for (const model of TREE_GROWTH_MODELS) {
      const col = MODEL_COLUMN[model];
      const slots: CompareSlot[] = [];
      for (let k = 0; k < stages.length; k++) {
        slots.push({
          x: col * stepX + xEchelon[k] * stepX,
          z: zOffsets[k] * stepZ,
          size: { ...stages[k].size },
          seed: slotSeed(seed, k),
          yaw: 0,
          slotLabel: LIFE_STAGE_KEYS[k] ?? stages[k].key,
        });
      }
      perModel[model] = { slots, anchor: { x: col * stepX, z: zOffsets[0] * stepZ } };
    }
  } else {
    slotsPerModel = 3;
    stepX = Math.max(6.8, (sp.crownRadius * 2.85 + 2.8) * gap);
    const stepZ = Math.max(5.5, (sp.crownRadius * 2.3 + 2.0) * gap);
    const standEntries: readonly [string, "open" | "edge" | "interior"][] = [
      ["Open ground", "open"],
      ["Wood edge", "edge"],
      ["Deep wood", "interior"],
    ];
    const s0 = slotSeed(seed, 0);
    for (const model of TREE_GROWTH_MODELS) {
      const col = MODEL_COLUMN[model];
      const slots: CompareSlot[] = standEntries.map(([slotLabel, key], k) => ({
        x: col * stepX + (k - 1) * (stepX * 0.13),
        z: (1 - k) * stepZ,
        seed: s0,
        yaw: k === 0 ? 0 : undefined,
        stand: { ...STAND_PRESETS[key] },
        slotLabel,
      }));
      perModel[model] = { slots, anchor: { x: slots[0].x, z: slots[0].z } };
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxHeight = sp.height;
  for (const model of TREE_GROWTH_MODELS) {
    for (const slot of perModel[model].slots) {
      const r = slot.size?.crownRadius ?? sp.crownRadius;
      const h = slot.size?.height ?? sp.height;
      minX = Math.min(minX, slot.x - r);
      maxX = Math.max(maxX, slot.x + r);
      minZ = Math.min(minZ, slot.z - r);
      maxZ = Math.max(maxZ, slot.z + r);
      maxHeight = Math.max(maxHeight, h);
    }
  }

  return {
    layout,
    slotsPerModel,
    perModel,
    bounds: {
      minX,
      maxX,
      minZ,
      maxZ,
      spanX: Math.max(0.5, maxX - minX),
      spanZ: Math.max(0.5, maxZ - minZ),
      maxHeight,
      stepX,
    },
  };
}

/** Measure emergent canopy geometry and piece counts from one algorithm's grown output. */
export function summarizeModelStats(
  model: TreeGrowthModel,
  grown: readonly GrownTree[],
  pieces: ReadonlyArray<{ dabs: number; wood: number; sheets: number; fronds: number; closeTriangles?: number }>,
  ms: number,
  layout: CompareLayout,
): ModelAnatomyStats {
  const primary = layout === "ages" ? grown[grown.length - 1] : grown[0];
  if (!primary) {
    return {
      model,
      ms,
      height: 0,
      crownRadius: 0,
      crownBase: 0,
      skeletonNodes: 0,
      maxOrder: 0,
      foliageCount: 0,
      foliageKind: "clumps",
      nearWood: pieces[0]?.wood ?? 0,
      nearLeaves: (pieces[0]?.dabs ?? 0) + (pieces[0]?.sheets ?? 0) + (pieces[0]?.fronds ?? 0),
      closeTriangles: pieces[0]?.closeTriangles ?? 0,
    };
  }

  let maxY = 0;
  let maxR = 0;
  let minLeafY = Infinity;
  const { clumps, skeleton } = primary;

  for (let i = 0; i < clumps.count; i++) {
    const r = clumps.radius[i];
    const cy = clumps.y[i];
    maxY = Math.max(maxY, cy + r);
    minLeafY = Math.min(minLeafY, cy - r);
    maxR = Math.max(maxR, Math.hypot(clumps.x[i], clumps.z[i]) + r);
  }

  let maxOrder = 0;
  for (let i = 0; i < skeleton.count; i++) {
    maxY = Math.max(maxY, skeleton.y[i]);
    maxR = Math.max(maxR, Math.hypot(skeleton.x[i], skeleton.z[i]) + skeleton.radius[i]);
    if (skeleton.order[i] > maxOrder) maxOrder = skeleton.order[i];
  }

  if (maxY <= 0) maxY = primary.size.height;
  if (maxR <= 0) maxR = primary.size.crownRadius;
  const crownBase = Number.isFinite(minLeafY) ? Math.max(0, minLeafY) : Math.max(0, primary.size.crownBase);

  const near = pieces[0];
  return {
    model,
    ms,
    height: maxY,
    crownRadius: maxR,
    crownBase,
    skeletonNodes: skeleton.count,
    maxOrder,
    foliageCount: primary.palm ? primary.palm.fronds.length : clumps.count,
    foliageKind: primary.palm ? "fronds" : "clumps",
    nearWood: near?.wood ?? 0,
    nearLeaves: (near?.dabs ?? 0) + (near?.sheets ?? 0) + (near?.fronds ?? 0),
    closeTriangles: near?.closeTriangles ?? 0,
  };
}

/** Compact tabular formatting for piece/node counters (`950`, `2.4k`, `112k`). */
export function formatCompactCount(n: number): string {
  const v = Math.round(n);
  if (v < 1000) return String(v);
  if (v < 99950) return `${(v / 1000).toFixed(1)}k`;
  return `${Math.round(v / 1000)}k`;
}

export type SiteHistoryPreset = "none" | "interior-to-open" | "interior-to-edge" | "open-to-interior";

export interface SeasonalLabConfig {
  flushes: number;
  siteHistoryPreset: SiteHistoryPreset;
  releaseFlush: number;
  pineBuds: "auto" | "competing" | "light-only";
  pineFoliage: "auto" | "boughs" | "nested";
  pendulousShoots: "auto" | "outer-whips" | "sunlit" | "layered" | "reiterated" | "overlapping" | "arch" | "off";
  birchEdgeBuds: "auto" | "probe-light" | "off";
  whorledConifers: boolean;
  balanceTaper: boolean;
  branchClearance: boolean;
  joinedForks: boolean;
}

export const DEFAULT_SEASONAL_LAB_CONFIG: SeasonalLabConfig = {
  flushes: 0,
  siteHistoryPreset: "none",
  releaseFlush: 10,
  pineBuds: "auto",
  pineFoliage: "auto",
  pendulousShoots: "auto",
  birchEdgeBuds: "auto",
  whorledConifers: true,
  balanceTaper: true,
  branchClearance: true,
  joinedForks: true,
};

const LAB_INTERIOR_STAND: Stand = { enclosure: 0.85, lopsided: 0.05, openX: 1, openZ: 0, canopy: 1.05, gap: 0.2 };
const LAB_EDGE_STAND: Stand = { enclosure: 0.52, lopsided: 0.62, openX: 1, openZ: 0, canopy: 1.0, gap: 0.35 };

/** Compile interactive lab controls into `SeasonalGrowthOptions` (or `undefined` when pristine). */
export function buildSeasonalGrowthOptions(
  cfg: SeasonalLabConfig,
  opts: { sharedAgeStep: number; naturalSize: boolean },
): SeasonalGrowthOptions | undefined {
  const effFlushes =
    opts.sharedAgeStep > 0
      ? Math.max(1, Math.min(40, Math.round(opts.sharedAgeStep)))
      : cfg.flushes > 0
        ? Math.max(1, Math.min(40, Math.round(cfg.flushes)))
        : undefined;
  const rel = Math.max(2, Math.min(36, Math.round(cfg.releaseFlush)));

  let siteHistory: SeasonalGrowthOptions["siteHistory"];
  if (cfg.siteHistoryPreset === "interior-to-open") {
    siteHistory = [
      { fromFlush: 1, stand: { ...LAB_INTERIOR_STAND } },
      { fromFlush: rel, stand: { ...OPEN_STAND } },
    ];
  } else if (cfg.siteHistoryPreset === "interior-to-edge") {
    siteHistory = [
      { fromFlush: 1, stand: { ...LAB_INTERIOR_STAND } },
      { fromFlush: rel, stand: { ...LAB_EDGE_STAND } },
    ];
  } else if (cfg.siteHistoryPreset === "open-to-interior") {
    siteHistory = [
      { fromFlush: 1, stand: { ...OPEN_STAND } },
      { fromFlush: rel, stand: { ...LAB_INTERIOR_STAND } },
    ];
  }

  let pendulousShoots: SeasonalGrowthOptions["pendulousShoots"];
  if (cfg.pendulousShoots === "arch") pendulousShoots = true;
  else if (cfg.pendulousShoots === "off") pendulousShoots = false;
  else if (cfg.pendulousShoots !== "auto") pendulousShoots = cfg.pendulousShoots;

  let birchEdgeBuds: SeasonalGrowthOptions["birchEdgeBuds"];
  if (cfg.birchEdgeBuds === "off") birchEdgeBuds = false;
  else if (cfg.birchEdgeBuds === "probe-light") birchEdgeBuds = "probe-light";

  const out: SeasonalGrowthOptions = {
    ...(effFlushes !== undefined ? { flushes: effFlushes } : {}),
    ...(siteHistory ? { siteHistory } : {}),
    ...(cfg.pineBuds !== "auto" ? { pineBuds: cfg.pineBuds } : {}),
    ...(cfg.pineFoliage !== "auto" ? { pineFoliage: cfg.pineFoliage } : {}),
    ...(pendulousShoots !== undefined ? { pendulousShoots } : {}),
    ...(birchEdgeBuds !== undefined ? { birchEdgeBuds } : {}),
    ...(!cfg.whorledConifers ? { whorledConifers: false } : {}),
    ...(!cfg.balanceTaper ? { balanceTaper: false } : {}),
    ...(!cfg.branchClearance ? { branchClearance: false } : {}),
    ...(!cfg.joinedForks ? { joinedForks: false } : {}),
    ...(opts.naturalSize ? { naturalSize: true } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Compile interactive lab controls into `CambiumGrowthOptions` (or `undefined` when pristine). */
export function buildCambiumGrowthOptions(
  dna: CambiumDna | null,
  opts: {
    customDna: boolean;
    years: number;
    sharedAgeStep: number;
    naturalSize: boolean;
    joinedForks: boolean;
    windBias?: readonly [number, number];
    obstacles?: readonly EnvironmentObstacle[];
  },
): CambiumGrowthOptions | undefined {
  const effYears =
    opts.sharedAgeStep > 0
      ? Math.max(1, Math.min(42, Math.round(opts.sharedAgeStep)))
      : opts.years > 0
        ? Math.max(1, Math.min(42, Math.round(opts.years)))
        : undefined;

  const hasWind =
    opts.windBias !== undefined && Math.hypot(opts.windBias[0], opts.windBias[1]) > 1e-4;
  const hasObs = opts.obstacles !== undefined && opts.obstacles.length > 0;

  const out: CambiumGrowthOptions = {
    ...(opts.customDna && dna !== null ? { dna: clampDna(dna) } : {}),
    ...(effYears !== undefined ? { years: effYears } : {}),
    ...(opts.naturalSize ? { naturalSize: true } : {}),
    ...(!opts.joinedForks ? { joinedForks: false } : {}),
    ...(hasWind ? { windBias: [opts.windBias![0], opts.windBias![1]] as const } : {}),
    ...(hasObs ? { obstacles: opts.obstacles } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

export type LabObstaclePreset = "none" | "boulder" | "cliff" | "wall" | "arch";

export const LAB_OBSTACLE_PRESETS: readonly (readonly [LabObstaclePreset, string])[] = [
  ["none", "Obstacle: None"],
  ["boulder", "Obstacle: Boulder (+X)"],
  ["cliff", "Obstacle: Cliff wall (-Z)"],
  ["wall", "Obstacle: Low stone wall (+X)"],
  ["arch", "Obstacle: Overhead overhang"],
];

export interface LabObstacleGeometryBox {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  sphere?: boolean;
  radius?: number;
}

/** Build matching `EnvironmentObstacle[]` and simple stone visualization boxes scaled to the active species. */
export function buildLabObstacles(
  preset: LabObstaclePreset,
  sp: Pick<TreeSpecies, "height" | "crownRadius">,
): { obstacles: EnvironmentObstacle[]; boxes: LabObstacleGeometryBox[] } {
  if (preset === "none") return { obstacles: [], boxes: [] };
  const h = Math.max(3, sp.height);
  const r = Math.max(1.5, sp.crownRadius);
  if (preset === "boulder") {
    const rad = Math.max(1.2, r * 0.58);
    const x = Math.max(1.6, r * 0.62);
    const rocks = [{ x, y: 0, z: 0, radius: rad }];
    return {
      obstacles: rockCollidersToObstacles(rocks, [0, 0, 0], "block"),
      boxes: [{ x, y: rad * 0.65, z: 0, sx: rad * 2, sy: rad * 1.4, sz: rad * 2, sphere: true, radius: rad }],
    };
  }
  if (preset === "cliff") {
    const cz = -Math.max(1.4, r * 0.52);
    const halfX = Math.max(4, r * 1.35);
    const halfY = h * 0.62;
    const halfZ = 1.2;
    return {
      obstacles: [{ kind: "block", shape: "box", center: [0, halfY, cz], halfSize: [halfX, halfY, halfZ], strength: 1 }],
      boxes: [{ x: 0, y: halfY, z: cz, sx: halfX * 2, sy: halfY * 2, sz: halfZ * 2 }],
    };
  }
  if (preset === "wall") {
    const cx = Math.max(1.2, r * 0.45);
    const halfX = 0.7;
    const halfY = Math.max(1.8, h * 0.28);
    const halfZ = Math.max(3.5, r * 1.15);
    return {
      obstacles: [{ kind: "block", shape: "box", center: [cx, halfY, 0], halfSize: [halfX, halfY, halfZ], strength: 1 }],
      boxes: [{ x: cx, y: halfY, z: 0, sx: halfX * 2, sy: halfY * 2, sz: halfZ * 2 }],
    };
  }
  const cy = h * 0.72;
  const halfX = Math.max(2.0, r * 0.85);
  const halfY = Math.max(0.7, h * 0.10);
  const halfZ = Math.max(2.0, r * 0.85);
  return {
    obstacles: [{ kind: "deflect", shape: "box", center: [halfX * 0.35, cy, 0], halfSize: [halfX, halfY, halfZ], strength: 1 }],
    boxes: [{ x: halfX * 0.35, y: cy, z: 0, sx: halfX * 2, sy: halfY * 2, sz: halfZ * 2 }],
  };
}
