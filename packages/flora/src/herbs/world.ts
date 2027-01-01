// Sculptural 3D growers for the 11 upgraded core woodland species (`LEGACY_GROWERS`) and the 51 new world flora
// species (`WORLD_GROWERS`). Built with the same `herbPen` + `wild` primitives across all three LOD tiers (`0, 1, 2`).
// Every grower keeps identical `dice()` call sequences across all three LOD tiers so LOD swaps never jump.

import type { HerbCellName } from "../herbCells.ts";
import {
  type Grower,
  HERB_SHADE,
  type HerbTier,
  type Pen,
  TAU,
  UP,
  type V3,
  add,
  along,
  course,
  fork,
  thinned,
  toward,
  unit,
} from "../herbPen.ts";
import { about, body, part, rings } from "./wild.ts";
import type { LEGACY_HABITS, WORLD_HABITS } from "./worldSpecies.ts";

const { stem: STEM, leaf: LEAF, flower: FLOWER, fruit: FRUIT, seed: SEED } = HERB_SHADE;
const between = (r: number, a: number, b: number) => a + (b - a) * r;

/** Draw a cross-card (2 orthogonal upright cards at tier 0/1, 1 card at tier 2) for upright 3D inflorescences/spires. */
function crossCard(
  pen: Pen,
  base: V3,
  dir: V3,
  long: number,
  wide: number,
  cell: HerbCellName,
  spin: number,
  tier: HerbTier,
  seg = 2,
) {
  const n1 = about(dir, spin, 0);
  const n2 = about(dir, spin + Math.PI / 2, 0);
  pen.leaf(base, dir, n1, { long, wide, cell, seg: tier === 2 ? 1 : seg, cols: 1 });
  if (tier < 2) pen.leaf(base, dir, n2, { long, wide, cell, seg: tier === 1 ? 1 : seg, cols: 1 });
}

/** Draw a slightly cupped or domed flower disc facing `n`, keeping real 3D thickness from the side. */
function bloomDisc(
  pen: Pen,
  at: V3,
  n: V3,
  radius: number,
  depth: number,
  cell: HerbCellName,
  spin: number,
  tier: HerbTier,
) {
  const segs = tier === 0 ? 10 : tier === 1 ? 7 : 5;
  if (tier === 2) {
    rings(pen, at, n, spin, segs, [[0, depth * 0.5, 0, 0], [radius, -depth * 0.4, 0.5, 1]], cell);
  } else {
    rings(
      pen,
      at,
      n,
      spin,
      segs,
      [
        [0, depth * 0.65, 0, 0],
        [radius * 0.45, depth * 0.2, 0.25, 0.48],
        [radius, -depth * 0.45, 0.85, 1],
      ],
      cell,
    );
  }
}

/** Draw a 3D bracket fungus shelf fanning outward from `at` along horizontal `yaw`. */
function bracketShelf(
  pen: Pen,
  at: V3,
  yaw: number,
  reach: number,
  wide: number,
  thick: number,
  topCell: HerbCellName,
  botCell: HerbCellName,
  tier: HerbTier,
) {
  const fwd = toward(yaw, 0);
  const side = toward(yaw + Math.PI / 2, 0);
  const rows = tier === 0 ? 4 : tier === 1 ? 3 : 2;
  const cols = tier === 0 ? 10 : tier === 1 ? 6 : 3;
  const topGrid: number[][] = [];
  const botGrid: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    const u = r / rows;
    const tr: number[] = [];
    const br: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const s = (c / cols) * 2 - 1;
      const fan = Math.sin(Math.acos(Math.min(1, Math.max(-1, s * 0.96))));
      const rad = reach * u * (0.38 + 0.62 * fan);
      const lat = wide * 0.5 * s * (0.28 + 0.72 * Math.sqrt(u));
      const wave = 0.008 * Math.sin(s * 5.2 + u * 3.1) * u;
      const topY = thick * (1 - 0.72 * u * u) + wave;
      const botY = -thick * 0.35 * (1 - u) + wave * 0.4;
      const base = add(add(at, fwd, rad), side, lat);
      const topP = add(base, UP, topY);
      const botP = add(base, UP, botY);
      const topN = unit([fwd[0] * 0.18 * u, 1, fwd[2] * 0.18 * u]);
      const botN: V3 = [0, -1, 0];
      tr.push(pen.point(topP, topN, topCell, 0.02 + 0.96 * u, 0.02 + 0.96 * (c / cols), 0, 0, 0));
      if (tier < 2) br.push(pen.point(botP, botN, botCell, 0.02 + 0.96 * u, 0.02 + 0.96 * (c / cols), 0, 0, 0));
    }
    topGrid.push(tr);
    if (tier < 2) botGrid.push(br);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = topGrid[r][c], b = topGrid[r + 1][c], d = topGrid[r + 1][c + 1], e = topGrid[r][c + 1];
      pen.face(a, b, d, a, d, e);
      if (tier < 2) {
        const ba = botGrid[r][c], bb = botGrid[r + 1][c], bd = botGrid[r + 1][c + 1], be = botGrid[r][c + 1];
        pen.face(ba, bd, bb, ba, be, bd);
      }
    }
  }
}

// =====================================================================================================================
// 1. THE 11 UPGRADED LEGACY CORE SPECIES
// =====================================================================================================================

function mushroomCluster(opts: {
  count: [number, number];
  stemH: [number, number];
  stemR: [number, number];
  capR: [number, number];
  capH: [number, number];
  capCell: HerbCellName;
  gillCell: HerbCellName;
  stemCell: HerbCellName;
  shape: "dome" | "funnel" | "bell" | "bolete";
  spread: number;
}): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    const total = opts.count[0] + Math.floor(dice() * (opts.count[1] - opts.count[0] + 1));
    const capSkin = (t: number, c: number): [number, number] => [0.5 + 0.48 * c, 0.02 + 0.96 * (1 - t)];
    for (let i = 0; i < total; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i > 0 && i % 2 === 1) continue;
      const scale = i === 0 ? between(rnd(), 0.9, 1.08) : between(rnd(), 0.48, 0.88);
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.5;
      const dist = i === 0 ? 0.008 : opts.spread * (0.35 + 0.65 * Math.sqrt(i / total));
      const root: V3 = [Math.cos(yaw) * dist, 0, Math.sin(yaw) * dist];
      const h = between(rnd(), opts.stemH[0], opts.stemH[1]) * scale;
      const r0 = between(rnd(), opts.stemR[0], opts.stemR[1]) * scale;
      const capR = between(rnd(), opts.capR[0], opts.capR[1]) * scale;
      const capH = between(rnd(), opts.capH[0], opts.capH[1]) * scale;
      const tilt = toward(yaw, 1.25 + 0.25 * rnd());
      const path = course(root, tilt, h, 4, 0.12, rnd, 0.04);
      const top = path[path.length - 1];
      const axis = unit(add(along(path, 1).way, UP, 1.4));
      const sides = tier === 0 ? 10 : tier === 1 ? 6 : 4;
      const capSides = tier === 0 ? 14 : tier === 1 ? 9 : 5;
      const toneStem = rnd();
      const toneCap = rnd();
      const toneGill = rnd();
      const spin = rnd() * TAU;

      // Stem
      part(pen, STEM, toneStem, 0);
      const bulb = opts.shape === "bolete" ? 1.55 : opts.shape === "dome" ? 1.25 : 1.05;
      pen.tube(
        tier === 2 ? [path[0], top] : path,
        (t) => r0 * (bulb * (1 - t) * (1 - t) + 1.0 * 2 * t * (1 - t) + (opts.shape === "funnel" ? 1.35 : 0.72) * t * t),
        opts.stemCell,
        sides,
      );

      // Cap upper cuticle
      part(pen, LEAF, toneCap, 0.001);
      if (opts.shape === "funnel") {
        const rimAt = add(top, axis, capH * 0.2);
        const capProf: readonly (readonly [number, number, number, number])[] =
          tier === 2
            ? [[0, -capH * 0.15, 0, 0], [capR, capH * 0.55, 0.4, 1]]
            : [
                [0, -capH * 0.22, 0, 0],
                [capR * 0.42, capH * 0.05, 0.25, 0.45],
                [capR * 0.82, capH * 0.5, 0.55, 0.82],
                [capR * 1.02, capH * 0.36, 0.9, 1],
              ];
        rings(pen, rimAt, axis, spin, capSides, capProf, opts.capCell, (a, q) => (q > 0 ? Math.sin(a * 5 + spin) * capH * 0.11 * q : 0));
        if (tier < 2) {
          part(pen, FRUIT, toneGill, 0.001);
          rings(
            pen,
            add(top, axis, -capH * 0.3),
            [-axis[0], -axis[1], -axis[2]],
            spin,
            capSides,
            [[r0 * 0.8, 0, 0.1, 0], [capR * 0.58, -capH * 0.35, 0.6, 0.55], [capR * 1.0, -capH * 0.65, 1, 1]],
            opts.gillCell,
          );
        }
      } else if (opts.shape === "bell") {
        const base = add(top, axis, -capH * 0.55);
        body(
          pen,
          base,
          axis,
          capH,
          tier === 2
            ? [[0, capR], [0.55, capR * 0.72], [1, 0.001]]
            : [[0, capR * 1.04], [0.22, capR * 0.96], [0.52, capR * 0.78], [0.8, capR * 0.44], [1, 0.001]],
          opts.capCell,
          capSides,
          capSkin,
        );
        if (tier < 2) {
          part(pen, FRUIT, toneGill, 0.001);
          rings(pen, base, [-axis[0], -axis[1], -axis[2]], spin, capSides, [[r0 * 0.7, -capH * 0.2, 0, 0], [capR * 0.98, 0, 0.9, 1]], opts.gillCell);
        }
      } else {
        const base = add(top, axis, -capH * 0.15);
        const prof: readonly (readonly [number, number])[] =
          opts.shape === "bolete"
            ? [[0, capR * 0.94], [0.18, capR], [0.48, capR * 0.9], [0.78, capR * 0.58], [0.95, capR * 0.24], [1, 0.001]]
            : [[0, capR], [0.28, capR * 0.94], [0.58, capR * 0.76], [0.84, capR * 0.42], [1, 0.001]];
        body(pen, base, axis, capH, tier === 2 ? [[0, capR], [0.55, capR * 0.72], [1, 0.001]] : prof, opts.capCell, capSides, capSkin);
        if (tier < 2) {
          part(pen, FRUIT, toneGill, 0.001);
          rings(
            pen,
            base,
            [-axis[0], -axis[1], -axis[2]],
            spin,
            capSides,
            [[r0 * 0.85, -capH * 0.08, 0, 0], [capR * 0.55, -capH * 0.04, 0.5, 0.55], [capR * 0.98, 0.002, 0.9, 1]],
            opts.gillCell,
          );
        }
      }
    }
  };
}

function bracketCluster(topCell: HerbCellName, botCell: HerbCellName, tiers: [number, number], reach: [number, number], thick: [number, number]): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    const total = tiers[0] + Math.floor(dice() * (tiers[1] - tiers[0] + 1));
    for (let i = 0; i < total; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 2 === 1) continue;
      const frac = total > 1 ? i / (total - 1) : 0.5;
      const yaw = turn + (rnd() - 0.5) * 1.15;
      const r = between(rnd(), reach[0], reach[1]) * (0.72 + 0.35 * Math.sin(Math.PI * (0.2 + 0.6 * frac)));
      const w = r * between(rnd(), 1.15, 1.55);
      const th = between(rnd(), thick[0], thick[1]);
      const y = 0.02 + frac * 0.11 + (rnd() - 0.5) * 0.015;
      const ox = (rnd() - 0.5) * 0.04;
      const oz = (rnd() - 0.5) * 0.04;
      part(pen, LEAF, rnd(), 0);
      bracketShelf(pen, [ox, y, oz], yaw, r, w, th, topCell, botCell, tier);
    }
  };
}

const climbingIvyGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const runners = 4;
  for (let r = 0; r < runners; r++) {
    const rnd = fork(dice);
    if (tier === 2 && r >= 2) continue;
    const yaw = turn + (r / runners) * TAU + (rnd() - 0.5) * 0.6;
    const high = between(rnd(), 0.92, 1.38);
    const path = course([Math.cos(yaw) * 0.05, 0, Math.sin(yaw) * 0.05], toward(yaw, 1.34 + 0.14 * rnd()), high, 8, 0.24, rnd, 0.14);
    part(pen, STEM, 0.4, 0);
    pen.tube(tier === 2 ? [path[0], path[path.length - 1]] : thinned(path, 2), (t) => 0.008 * (1 - 0.5 * t), "stemWood", tier === 0 ? 5 : 3);
    const leaves = 24;
    for (let k = 0; k < leaves; k++) {
      const own = fork(rnd);
      if (tier === 2 && k % 3 !== 0) continue;
      if (tier === 1 && k % 2 !== 0) continue;
      const t = 0.06 + 0.9 * (k / (leaves - 1));
      const e = along(path, t);
      const sideYaw = yaw + (k % 2 ? 1.05 : -1.05) + (own() - 0.5) * 0.75;
      const sz = between(own(), 0.115, 0.195) * (1 - 0.24 * t);
      part(pen, LEAF, own(), 0.008);
      pen.leaf(e.at, toward(sideYaw, 0.12 + 0.32 * own()), unit(add(UP, toward(sideYaw, 0), 0.55)), {
        long: sz,
        wide: sz * 0.98,
        cell: k % 2 ? "ivyLeafA" : "ivyLeafB",
        seg: tier === 0 ? 3 : 1,
        cols: tier === 0 ? 2 : 1,
        sag: 0.52,
        fold: 0.18,
      });
    }
  }
};

const beardLichenGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const fwd = toward(turn, 0);
  // Weathered dead branch stub from which the shaggy Usnea beard lichen drapes downward.
  const twig: V3[] = [
    [-fwd[0] * 0.18, 0.44, -fwd[2] * 0.18],
    [0, 0.52, 0],
    [fwd[0] * 0.2, 0.58, fwd[2] * 0.2],
  ];
  part(pen, STEM, 0.45, 0);
  pen.tube(twig, (t) => 0.015 * (1.15 - 0.45 * t), "nurseBark", tier === 0 ? 6 : 4);
  const strands = 9;
  for (let i = 0; i < strands; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 2 === 1) continue;
    if (tier === 1 && i > 6) continue;
    const u = (i + 0.5) / strands;
    const anchor = along(twig, 0.1 + 0.8 * u).at;
    const yaw = turn + Math.PI / 2 + (rnd() - 0.5) * 1.4;
    const len = between(rnd(), 0.28, 0.5) * (0.78 + 0.3 * Math.sin(Math.PI * u));
    const wide = len * between(rnd(), 0.34, 0.48);
    const out = toward(yaw, -1.25 - 0.2 * rnd());
    part(pen, LEAF, rnd(), 0.032);
    pen.leaf(anchor, out, toward(yaw + Math.PI / 2, 0), { long: len, wide, cell: "beardThallus", seg: tier === 0 ? 4 : 2, cols: 1, sag: 0.18, twist: (rnd() - 0.5) * 0.5 });
    if (tier < 2) {
      pen.leaf(anchor, out, toward(yaw, 0), { long: len * 0.92, wide: wide * 0.85, cell: "beardThallus", seg: tier === 0 ? 3 : 1, cols: 1, sag: 0.15, twist: (rnd() - 0.5) * 0.4 });
    }
  }
};

const nurseLogGrower: Grower = (pen, dice, tier) => {
  const yaw = dice() * TAU;
  const fwd = toward(yaw, 0);
  const len = 2.25;
  const fullPts: V3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8 - 0.5;
    fullPts.push([fwd[0] * t * len, 0.14 + 0.03 * Math.sin(t * 4.2), fwd[2] * t * len]);
  }
  const pts = tier === 2 ? [fullPts[0], fullPts[4], fullPts[8]] : tier === 1 ? thinned(fullPts, 2) : fullPts;
  part(pen, STEM, 0.45, 0);
  pen.tube(pts, (t) => 0.175 * (1 - 0.14 * t + 0.05 * Math.sin(t * 9)), "nurseBark", tier === 0 ? 10 : tier === 1 ? 6 : 5);
  part(pen, LEAF, 0.6, 0);
  const mossPts = pts.map((p): V3 => [p[0], p[1] + 0.085, p[2]]);
  pen.tube(mossPts, (t) => 0.12 * (0.85 + 0.25 * Math.sin(t * 7 + 1)), "nurseMoss", tier === 0 ? 8 : 5);
  const side = yaw + Math.PI / 2;
  for (let k = 0; k < 4; k++) {
    const rnd = fork(dice);
    if (tier === 2) continue;
    const e = along(fullPts, 0.22 + k * 0.18);
    const tone = rnd();
    const dyaw = (rnd() - 0.5) * 0.4;
    part(pen, FRUIT, tone, 0);
    bracketShelf(pen, add(add(e.at, toward(side, 0), 0.14), UP, 0.02), side + dyaw, 0.09, 0.13, 0.014, "turkeyTailTop", "agaricGills", tier);
  }
};

const forestSedgeGrower: Grower = (pen, dice, tier) => {
  const blades = ["sedgeBladeA", "sedgeBladeB", "sedgeBladeC", "sedgeBladeD"] as const;
  const turn = dice() * TAU;
  const total = 34;
  for (let i = 0; i < total; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 4 !== 0) continue;
    if (tier === 1 && i % 2 !== 0) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.35;
    const r = 0.08 * Math.sqrt(i / total);
    const long = between(rnd(), 0.36, 0.56);
    const wide = between(rnd(), 0.011, 0.017) * (tier === 2 ? 2.2 : tier === 1 ? 1.35 : 1);
    const rise = between(rnd(), 0.55, 1.32);
    const tone = rnd();
    const sag = between(rnd(), 0.85, 1.55);
    const twist = (rnd() - 0.5) * 0.6;
    part(pen, LEAF, tone, 0.018);
    pen.leaf([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, rise), unit(add(UP, toward(yaw, 0), 0.3)), {
      long,
      wide,
      cell: blades[i % 4],
      seg: tier === 0 ? 5 : tier === 1 ? 3 : 1,
      cols: tier === 0 ? 2 : 1,
      sag: tier === 2 ? 0.35 : sag,
      fold: 0.45,
      twist,
    });
  }
};

export const LEGACY_GROWERS: Record<keyof typeof LEGACY_HABITS, Grower> = {
  flyAgaric: mushroomCluster({ count: [2, 3], stemH: [0.11, 0.16], stemR: [0.012, 0.017], capR: [0.055, 0.075], capH: [0.036, 0.052], capCell: "flyAgaricCap", gillCell: "agaricGills", stemCell: "boletusStipe", shape: "dome", spread: 0.09 }),
  chanterelle: mushroomCluster({ count: [3, 5], stemH: [0.05, 0.08], stemR: [0.008, 0.012], capR: [0.028, 0.044], capH: [0.022, 0.032], capCell: "chanterelleCap", gillCell: "chanterelleGills", stemCell: "chanterelleCap", shape: "funnel", spread: 0.07 }),
  boletus: mushroomCluster({ count: [1, 2], stemH: [0.09, 0.13], stemR: [0.022, 0.032], capR: [0.055, 0.078], capH: [0.042, 0.058], capCell: "boletusCap", gillCell: "boletusPores", stemCell: "boletusStipe", shape: "bolete", spread: 0.09 }),
  inkcap: mushroomCluster({ count: [4, 7], stemH: [0.07, 0.12], stemR: [0.004, 0.006], capR: [0.018, 0.028], capH: [0.034, 0.052], capCell: "inkcapCap", gillCell: "inkcapGills", stemCell: "boletusStipe", shape: "bell", spread: 0.055 }),
  tinderConk: bracketCluster("tinderConkTop", "boletusPores", [2, 3], [0.11, 0.16], [0.045, 0.068]),
  sulphurShelf: bracketCluster("sulphurShelfTop", "chanterelleGills", [4, 6], [0.12, 0.21], [0.018, 0.028]),
  turkeyTail: bracketCluster("turkeyTailTop", "agaricGills", [6, 9], [0.06, 0.11], [0.007, 0.011]),
  climbingIvy: climbingIvyGrower,
  beardLichen: beardLichenGrower,
  nurseLog: nurseLogGrower,
  forestSedge: forestSedgeGrower,
};

// =====================================================================================================================
// 2. REUSABLE PARAMETERIZED FAMILY GROWERS FOR THE 51 NEW WORLD FLORA SPECIES (dice-identical across tiers 0/1/2)
// =====================================================================================================================

interface RosetteSpec {
  height: number;
  stems: number;
  leaves: number;
  leafCell: HerbCellName;
  leafSize: [number, number];
  leafAspect: number;
  stemCell: HerbCellName;
  stemR: number;
  flowerCell: HerbCellName;
  flowerR: number;
  flowerDepth?: number;
  flowerKind?: "disc" | "cross" | "dome";
  altCell?: HerbCellName;
  altShare?: number;
  spread?: number;
  stemLeaves?: boolean;
}

function rosetteBlooms(spec: RosetteSpec): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    for (let i = 0; i < spec.leaves; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 3 !== 0) continue;
      if (tier === 1 && i % 2 === 1 && i > 5) continue;
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.4;
      const r = (spec.spread ?? 0.06) * Math.sqrt((i + 0.3) / spec.leaves);
      const long = between(rnd(), spec.leafSize[0], spec.leafSize[1]);
      const tone = rnd();
      const rise = between(rnd(), 0.25, 0.85);
      part(pen, LEAF, tone, 0.008);
      pen.leaf([Math.cos(yaw) * r, 0.004, Math.sin(yaw) * r], toward(yaw, rise), unit(add(UP, toward(yaw, 0), 0.25)), {
        long,
        wide: long * spec.leafAspect * (tier === 2 ? 1.35 : 1),
        cell: spec.leafCell,
        seg: tier === 0 ? 4 : tier === 1 ? 2 : 1,
        cols: tier === 0 ? 2 : 1,
        sag: 0.85,
        fold: 0.22,
      });
    }
    for (let s = 0; s < spec.stems; s++) {
      const rnd = fork(dice);
      if (tier === 2 && s % 2 === 1) continue;
      const yaw = turn + s * 2.399 + (rnd() - 0.5) * 0.45;
      const r = (spec.spread ?? 0.07) * Math.sqrt((s + 0.2) / spec.stems);
      const h = spec.height * between(rnd(), 0.72, 1.05);
      const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, between(rnd(), 1.15, 1.44)), h, 5, 0.35, rnd, 0.07);
      const top = path[path.length - 1];
      part(pen, STEM, 0.45, 0);
      pen.band(tier === 2 ? [path[0], top] : thinned(path, 2), (t) => spec.stemR * (1 - 0.3 * t) * [1, 1.35, 2][tier], spec.stemCell);
      const slRnd = fork(rnd);
      if (spec.stemLeaves && tier < 2) {
        for (let k = 0; k < 4; k++) {
          const e = along(path, 0.2 + k * 0.19);
          const ly = yaw + k * 2.4 + 0.7;
          const ll = spec.leafSize[0] * (0.95 - 0.16 * k);
          part(pen, LEAF, slRnd(), 0.005);
          pen.leaf(e.at, toward(ly, 0.38), UP, { long: ll, wide: ll * spec.leafAspect * 0.9, cell: spec.leafCell, seg: 2, cols: 1, sag: 0.55 });
        }
      }
      const useAlt = Boolean(spec.altCell && rnd() < (spec.altShare ?? 0.25));
      const fCell = useAlt ? spec.altCell! : spec.flowerCell;
      const n = unit(add(along(path, 1).way, add(UP, toward(yaw, 0), 0.72), 0.95));
      const fR = spec.flowerR * between(rnd(), 0.85, 1.15);
      const fTone = rnd();
      const fSpin = rnd() * TAU;
      part(pen, useAlt ? SEED : FLOWER, fTone, 0.006);
      if (spec.flowerKind === "cross" || useAlt) {
        crossCard(pen, add(top, n, -fR * 0.25), n, fR * 2.1, fR * 1.9, fCell, fSpin, tier, 2);
      } else if (spec.flowerKind === "dome") {
        pen.dome(top, n, fR, fR * 0.42, fCell, fSpin);
      } else {
        bloomDisc(pen, top, n, fR, spec.flowerDepth ?? fR * 0.22, fCell, fSpin, tier);
      }
    }
  };
}

interface SpireSpec {
  height: number;
  stems: number;
  leaves: number;
  leafCell: HerbCellName;
  leafSize: [number, number];
  leafAspect: number;
  stemCell: HerbCellName;
  stemR: number;
  spikeCell: HerbCellName;
  spikeLen: number;
  spikeWide: number;
  grassy?: boolean;
}

function spirePlant(spec: SpireSpec): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    for (let i = 0; i < spec.leaves; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 3 !== 0) continue;
      if (tier === 1 && i % 2 === 1 && i > 6) continue;
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.35;
      const r = 0.08 * Math.sqrt(i / spec.leaves);
      const long = between(rnd(), spec.leafSize[0], spec.leafSize[1]);
      const tone = rnd();
      const rise = spec.grassy ? between(rnd(), 0.6, 1.25) : between(rnd(), 0.35, 0.95);
      part(pen, LEAF, tone, 0.012);
      pen.leaf([Math.cos(yaw) * r, 0.004, Math.sin(yaw) * r], toward(yaw, rise), unit(add(UP, toward(yaw, 0), 0.25)), {
        long,
        wide: long * spec.leafAspect * (tier === 2 ? 1.5 : 1),
        cell: spec.leafCell,
        seg: tier === 0 ? 4 : tier === 1 ? 2 : 1,
        cols: tier === 0 ? 2 : 1,
        sag: spec.grassy ? 1.1 : 0.7,
        fold: 0.28,
      });
    }
    for (let s = 0; s < spec.stems; s++) {
      const rnd = fork(dice);
      if (tier === 2 && s % 2 === 1) continue;
      const yaw = turn + s * 2.399 + (rnd() - 0.5) * 0.4;
      const r = 0.06 * Math.sqrt((s + 0.1) / spec.stems);
      const h = spec.height * between(rnd(), 0.78, 1.04);
      const stemH = Math.max(0.12, h - spec.spikeLen * 0.85);
      const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, between(rnd(), 1.32, 1.52)), stemH, 5, 0.15, rnd, 0.04);
      const top = path[path.length - 1];
      const dir = unit(add(along(path, 1).way, UP, 2.2));
      part(pen, STEM, 0.45, 0);
      if (tier === 0) pen.tube(path, (t) => spec.stemR * (1 - 0.35 * t), spec.stemCell, 5);
      else pen.band([path[0], top], (t) => spec.stemR * (1 - 0.2 * t) * 1.4, spec.stemCell);
      part(pen, FLOWER, rnd(), 0.01);
      crossCard(pen, add(top, dir, -spec.spikeLen * 0.08), dir, spec.spikeLen * between(rnd(), 0.88, 1.12), spec.spikeWide * between(rnd(), 0.9, 1.12), spec.spikeCell, rnd() * TAU, tier, 3);
    }
  };
}

function cushionPlant(spec: {
  height: number;
  radius: number;
  tufts: number;
  leafCell: HerbCellName;
  flowerCell: HerbCellName;
  flowers: number;
  flowerR: number;
}): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    for (let i = 0; i < spec.tufts; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 3 !== 0) continue;
      if (tier === 1 && i % 2 === 1 && i > 10) continue;
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.4;
      const frac = Math.sqrt((i + 0.2) / spec.tufts);
      const rad = spec.radius * frac;
      const h = spec.height * (1 - 0.45 * frac * frac) * between(rnd(), 0.8, 1.15);
      const tone = rnd();
      const rise = between(rnd(), 0.35, 1.1);
      part(pen, LEAF, tone, 0.004);
      pen.leaf([Math.cos(yaw) * rad, 0.002, Math.sin(yaw) * rad], toward(yaw, rise), UP, {
        long: h * 1.45,
        wide: h * 0.85 * (tier === 2 ? 1.5 : 1),
        cell: spec.leafCell,
        seg: tier === 0 ? 2 : 1,
        cols: 1,
        sag: 0.4,
      });
    }
    for (let f = 0; f < spec.flowers; f++) {
      const rnd = fork(dice);
      if (tier === 2 && f % 2 === 1) continue;
      if (tier === 1 && f % 3 === 2) continue;
      const yaw = turn + f * 2.399 + 0.8;
      const frac = Math.sqrt((f + 0.2) / spec.flowers);
      const rad = spec.radius * 0.88 * frac;
      const y = spec.height * (1.05 - 0.45 * frac * frac) + 0.012 * rnd();
      const at: V3 = [Math.cos(yaw) * rad, y, Math.sin(yaw) * rad];
      const n = unit([Math.cos(yaw) * 0.35 * frac, 1, Math.sin(yaw) * 0.35 * frac]);
      part(pen, FLOWER, rnd(), 0.003);
      bloomDisc(pen, at, n, spec.flowerR * between(rnd(), 0.85, 1.18), spec.flowerR * 0.2, spec.flowerCell, rnd() * TAU, tier);
    }
  };
}

function woodyShrub(spec: {
  height: number;
  radius: number;
  twigs: number;
  sprigCell: HerbCellName;
  sprigLen: number;
  sprigWide: number;
  stemCell: HerbCellName;
}): Grower {
  return (pen, dice, tier) => {
    const turn = dice() * TAU;
    for (let i = 0; i < spec.twigs; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 3 !== 0) continue;
      if (tier === 1 && i % 2 === 1 && i > 6) continue;
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.45;
      const frac = Math.sqrt((i + 0.2) / spec.twigs);
      const h = spec.height * (1 - 0.3 * frac) * between(rnd(), 0.78, 1.08);
      const path = course([Math.cos(yaw) * 0.03, 0, Math.sin(yaw) * 0.03], toward(yaw, between(rnd(), 0.65, 1.25)), h * 0.65, 4, 0.25, rnd, 0.08);
      part(pen, STEM, 0.45, 0);
      pen.band(tier === 2 ? [path[0], path[path.length - 1]] : thinned(path, 2), (t) => 0.0055 * (1 - 0.45 * t), spec.stemCell);
      const tip = path[path.length - 1];
      const dir = unit(add(along(path, 1).way, toward(yaw, 0.6), 0.5));
      part(pen, LEAF, rnd(), 0.008);
      crossCard(pen, add(tip, dir, -0.02), dir, spec.sprigLen * between(rnd(), 0.85, 1.15), spec.sprigWide * (tier === 2 ? 1.4 : 1), spec.sprigCell, rnd() * TAU, tier, 2);
    }
  };
}

// =====================================================================================================================
// 3. SPECIALIZED WORLD GROWERS (dice-identical across tiers 0/1/2)
// =====================================================================================================================

const wildStrawberryGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const leaves = 11;
  for (let i = 0; i < leaves; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 3 !== 0) continue;
    if (tier === 1 && i > 6) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.4;
    const r = 0.05 * Math.sqrt(i / leaves);
    const stalk = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, between(rnd(), 0.55, 1.05)), between(rnd(), 0.07, 0.14), 3, -0.25, rnd, 0.03);
    part(pen, STEM, 0.45, 0);
    if (tier < 2) pen.band([stalk[0], stalk[stalk.length - 1]], () => 0.0016, "stemNettle");
    part(pen, LEAF, rnd(), 0.005);
    const sz = between(rnd(), 0.068, 0.098);
    pen.leaf(stalk[stalk.length - 1], unit(add(along(stalk, 1).way, toward(yaw, 0), 0.65)), UP, { long: sz, wide: sz * 1.04, cell: "wStrawberryLeaf", seg: tier === 0 ? 3 : 1, cols: tier === 0 ? 2 : 1, sag: 0.55, fold: 0.22 });
  }
  const extras = 6;
  for (let k = 0; k < extras; k++) {
    const rnd = fork(dice);
    if (tier === 2 && k % 2 === 1) continue;
    const yaw = turn + k * 2.399 + 1.1;
    const path = course([Math.cos(yaw) * 0.03, 0, Math.sin(yaw) * 0.03], toward(yaw, between(rnd(), 0.75, 1.15)), between(rnd(), 0.09, 0.15), 3, -0.5, rnd, 0.03);
    part(pen, STEM, 0.45, 0);
    if (tier < 2) pen.band([path[0], path[path.length - 1]], () => 0.0012, "stemNettle");
    const tip = path[path.length - 1];
    const tone = rnd();
    const spin = rnd() * TAU;
    if (k % 2 === 0) {
      part(pen, FRUIT, tone, 0.004);
      crossCard(pen, add(tip, UP, 0.003), [0, -1, 0], 0.024, 0.02, "wStrawberryBerry", yaw, tier, 1);
    } else {
      part(pen, FLOWER, tone, 0.004);
      bloomDisc(pen, tip, unit(add(UP, toward(yaw, 0), 0.35)), 0.014, 0.003, "wMountainAvens", spin, tier);
    }
  }
};

const trilliumGrower: Grower = (pen, dice, tier) => {
  const stems = 3;
  const turn = dice() * TAU;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice);
    if (tier === 2 && s === 2) continue;
    const yaw = turn + (s / stems) * TAU + (rnd() - 0.5) * 0.4;
    const r = s === 0 ? 0.01 : 0.065;
    const h = between(rnd(), 0.22, 0.31);
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.38 + 0.12 * rnd()), h, 4, 0.1, rnd, 0.04);
    const top = path[path.length - 1];
    part(pen, STEM, 0.45, 0);
    pen.band(tier === 2 ? [path[0], top] : path, () => 0.0028, "stemNettle");
    for (let k = 0; k < 3; k++) {
      const ly = yaw + (k / 3) * TAU;
      part(pen, LEAF, rnd(), 0.005);
      pen.leaf(add(top, UP, -0.022), toward(ly, 0.18), UP, { long: 0.095, wide: 0.072, cell: "ramsonsLeaf", seg: tier === 0 ? 3 : 1, cols: tier === 0 ? 2 : 1, sag: 0.5, fold: 0.2 });
    }
    part(pen, FLOWER, rnd(), 0.004);
    bloomDisc(pen, add(top, UP, 0.012), unit(add(UP, toward(yaw, 0), 0.28)), 0.046, 0.008, "wTrillium", yaw, tier);
  }
};

const archingSprayPlant = (leafCell: HerbCellName, sprayCell: HerbCellName, height: number, leafLong: number, leafWide: number, sprayLong: number, sprayWide: number, stems: number, arch = 0.85): Grower =>
  (pen, dice, tier) => {
    const turn = dice() * TAU;
    const nLeaf = 12;
    for (let i = 0; i < nLeaf; i++) {
      const rnd = fork(dice);
      if (tier === 2 && i % 3 !== 0) continue;
      if (tier === 1 && i > 7) continue;
      const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.4;
      const r = 0.055 * Math.sqrt(i / nLeaf);
      part(pen, LEAF, rnd(), 0.01);
      pen.leaf([Math.cos(yaw) * r, 0.004, Math.sin(yaw) * r], toward(yaw, between(rnd(), 0.65, 1.12)), UP, {
        long: leafLong * between(rnd(), 0.82, 1.18),
        wide: leafWide * (tier === 2 ? 1.4 : 1),
        cell: leafCell,
        seg: tier === 0 ? 4 : tier === 1 ? 2 : 1,
        cols: tier === 0 ? 2 : 1,
        sag: 0.68,
        fold: 0.25,
      });
    }
    for (let s = 0; s < stems; s++) {
      const rnd = fork(dice);
      if (tier === 2 && s % 2 === 1) continue;
      const yaw = turn + s * 2.399 + 0.5;
      const r = 0.045 * Math.sqrt((s + 0.2) / stems);
      const at: V3 = [Math.cos(yaw) * r, 0.012, Math.sin(yaw) * r];
      const dir = toward(yaw, between(rnd(), 0.72, 1.05));
      part(pen, FLOWER, rnd(), 0.012);
      pen.leaf(at, dir, toward(yaw + Math.PI / 2, 0), { long: height * between(rnd(), 0.88, 1.12) + sprayLong * 0.25, wide: sprayWide * between(rnd(), 0.95, 1.2), cell: sprayCell, seg: tier === 0 ? 5 : tier === 1 ? 3 : 1, cols: 1, sag: arch });
    }
  };

const maidenhairGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const fronds = 16;
  for (let i = 0; i < fronds; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 3 !== 0) continue;
    if (tier === 1 && i > 9) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.35;
    const r = 0.04 * Math.sqrt(i / fronds);
    const long = between(rnd(), 0.28, 0.44);
    const tone = rnd();
    const rise = between(rnd(), 0.55, 1.15);
    const twist = (rnd() - 0.5) * 0.4;
    part(pen, LEAF, tone, 0.022);
    pen.leaf([Math.cos(yaw) * r, 0.004, Math.sin(yaw) * r], toward(yaw, rise), unit(add(UP, toward(yaw, 0), 0.3)), {
      long,
      wide: long * 0.72 * (tier === 2 ? 1.4 : 1),
      cell: "wMaidenhair",
      seg: tier === 0 ? 5 : tier === 1 ? 2 : 1,
      cols: tier === 0 ? 2 : 1,
      sag: 1.15,
      fold: 0.14,
      twist,
    });
  }
};

const staghornGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  for (let i = 0; i < 4; i++) {
    if (tier === 2 && i % 2 === 1) continue;
    const yaw = turn + (i / 4) * TAU;
    part(pen, STEM, 0.5, 0.002);
    pen.leaf([Math.cos(yaw) * 0.04, 0.08, Math.sin(yaw) * 0.04], toward(yaw, 0.9), UP, { long: 0.22, wide: 0.2, cell: "wSeaKaleLeaf", seg: tier === 2 ? 1 : 2, cols: 1, fold: 0.35 });
  }
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 2 === 1) continue;
    if (tier === 1 && i > 5) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.35;
    const long = between(rnd(), 0.42, 0.64);
    const tone = rnd();
    const rise = between(rnd(), 0.25, 0.75);
    part(pen, LEAF, tone, 0.015);
    pen.leaf([Math.cos(yaw) * 0.03, 0.16, Math.sin(yaw) * 0.03], toward(yaw, rise), unit(add(UP, toward(yaw, 0), 0.25)), {
      long,
      wide: long * 0.76,
      cell: "wStaghornFrond",
      seg: tier === 0 ? 5 : tier === 1 ? 2 : 1,
      cols: tier === 0 ? 2 : 1,
      sag: 1.45,
      fold: 0.2,
    });
  }
};

const sundewGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const leaves = 14;
  for (let i = 0; i < leaves; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 3 !== 0) continue;
    if (tier === 1 && i > 8) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.3;
    const long = between(rnd(), 0.038, 0.062);
    const tone = rnd();
    const rise = between(rnd(), 0.15, 0.65);
    part(pen, LEAF, tone, 0.002);
    pen.leaf([Math.cos(yaw) * 0.006, 0.003, Math.sin(yaw) * 0.006], toward(yaw, rise), UP, {
      long,
      wide: long * 0.62,
      cell: "wSundewLeaf",
      seg: tier === 0 ? 2 : 1,
      cols: 1,
      sag: 0.25,
    });
  }
  const scape = course([0, 0, 0], toward(turn, 1.35), 0.078, 4, 0.25, dice, 0.02);
  part(pen, STEM, 0.4, 0);
  pen.band([scape[0], scape[scape.length - 1]], () => 0.0011, "stemAnemone");
  for (let b = 0; b < 3; b++) {
    if (tier === 2 && b > 0) continue;
    const e = along(scape, 0.72 + b * 0.14);
    part(pen, FLOWER, 0.5 + b * 0.12, 0.002);
    bloomDisc(pen, e.at, unit(add(UP, toward(turn + b * 1.1, 0), 0.75)), 0.0085, 0.0025, "wMountainAvens", turn + b, tier);
  }
};

const morelGrower: Grower = (pen, dice, tier) => {
  const count = 3;
  const turn = dice() * TAU;
  for (let i = 0; i < count; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i === 2) continue;
    const yaw = turn + i * 2.4;
    const r = i === 0 ? 0.006 : 0.045;
    const h = between(rnd(), 0.09, 0.145) * (i === 0 ? 1 : 0.78);
    part(pen, LEAF, rnd(), 0);
    crossCard(pen, [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.48), h, h * 0.56, "wMorel", yaw, tier, 2);
  }
};

const puffballGrower: Grower = (pen, dice, tier) => {
  const count = 5;
  const turn = dice() * TAU;
  for (let i = 0; i < count; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 2 === 1) continue;
    const yaw = turn + i * 2.399;
    const dist = i === 0 ? 0.005 : 0.032 + 0.045 * Math.sqrt(i / count);
    const h = between(rnd(), 0.045, 0.085) * (i === 0 ? 1.05 : 0.8);
    part(pen, LEAF, rnd(), 0);
    crossCard(pen, [Math.cos(yaw) * dist, 0, Math.sin(yaw) * dist], UP, h, h * 0.86, "wPuffball", yaw, tier, 2);
  }
};

const parasolGrower: Grower = (pen, dice, tier) => {
  const count = 2;
  const turn = dice() * TAU;
  for (let i = 0; i < count; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i === 1) continue;
    const scale = i === 0 ? 1 : 0.68;
    const yaw = turn + i * 2.5;
    const root: V3 = [Math.cos(yaw) * (i ? 0.08 : 0), 0, Math.sin(yaw) * (i ? 0.08 : 0)];
    const h = 0.26 * scale;
    const path = course(root, toward(yaw, 1.48), h, 4, 0.08, rnd, 0.02);
    const top = path[path.length - 1];
    const capTone = rnd();
    const capSpin = rnd() * TAU;
    const gillTone = rnd();
    part(pen, STEM, 0.5, 0);
    pen.tube(tier === 2 ? [root, top] : path, (t) => 0.009 * scale * (1.4 - 0.5 * t), "boletusStipe", tier === 0 ? 8 : 5);
    part(pen, LEAF, capTone, 0.002);
    const capR = 0.115 * scale;
    const sides = tier === 0 ? 16 : tier === 1 ? 10 : 6;
    rings(
      pen,
      top,
      UP,
      capSpin,
      sides,
      tier === 2
        ? [[0, 0.028 * scale, 0, 0], [capR, -0.012 * scale, 0.82, 1]]
        : [
            [0, 0.028 * scale, 0, 0],
            [capR * 0.28, 0.02 * scale, 0.24, 0.28],
            [capR * 0.62, 0.01 * scale, 0.52, 0.62],
            [capR * 0.88, -0.002 * scale, 0.72, 0.88],
            [capR, -0.014 * scale, 0.82, 1],
          ],
      "wParasolCap",
    );
    if (tier < 2) {
      part(pen, FRUIT, gillTone, 0.001);
      rings(pen, add(top, UP, -0.01 * scale), [0, -1, 0], 0, sides, [[0.008 * scale, 0, 0, 0], [capR * 0.96, 0, 0.82, 1]], "agaricGills");
    }
  }
};

const reindeerLichenGrower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const tufts = 10;
  for (let i = 0; i < tufts; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 3 !== 0) continue;
    if (tier === 1 && i > 5) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.4;
    const frac = Math.sqrt(i / tufts);
    const r = 0.12 * frac;
    const h = between(rnd(), 0.065, 0.115) * (1 - 0.3 * frac);
    part(pen, LEAF, rnd(), 0.002);
    crossCard(pen, [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.35), h, h * 1.15, "wReindeerLichen", yaw, tier, 1);
  }
};

const sweetFlagGrower: Grower = (pen, dice, tier) => {
  const blades = ["bladeIrisA", "bladeIrisB", "bladeIrisC"] as const;
  const turn = dice() * TAU;
  const total = 28;
  for (let i = 0; i < total; i++) {
    const rnd = fork(dice);
    if (tier === 2 && i % 3 !== 0) continue;
    if (tier === 1 && i % 2 !== 0) continue;
    const yaw = turn + i * 2.399 + (rnd() - 0.5) * 0.3;
    const r = 0.1 * Math.sqrt(i / total);
    const long = between(rnd(), 0.72, 1.06);
    const tone = rnd();
    const rise = between(rnd(), 1.05, 1.48);
    part(pen, LEAF, tone, 0.02);
    pen.leaf([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, rise), toward(yaw + Math.PI / 2, 0), {
      long,
      wide: 0.024 * (tier === 2 ? 2 : 1),
      cell: blades[i % 3],
      seg: tier === 0 ? 5 : tier === 1 ? 3 : 1,
      cols: 1,
      sag: 0.35,
      wave: tier === 0 ? 0.08 : 0,
    });
  }
};

// =====================================================================================================================
// 4. COMPLETE WORLD_GROWERS TABLE (51 species)
// =====================================================================================================================

export const WORLD_GROWERS: Record<keyof typeof WORLD_HABITS, Grower> = {
  buttercup: rosetteBlooms({ height: 0.44, stems: 9, leaves: 12, leafCell: "anemoneLeaf", leafSize: [0.075, 0.12], leafAspect: 0.9, stemCell: "stemPoppy", stemR: 0.002, flowerCell: "wButtercup", flowerR: 0.027, flowerDepth: 0.007, stemLeaves: true }),
  dandelion: rosetteBlooms({ height: 0.25, stems: 8, leaves: 14, leafCell: "leafDaisyA", leafSize: [0.09, 0.16], leafAspect: 0.34, stemCell: "stemDaffodil", stemR: 0.0024, flowerCell: "wDandelion", flowerR: 0.028, flowerDepth: 0.006, altCell: "wDandelionClock", altShare: 0.32 }),
  purpleLoosestrife: spirePlant({ height: 1.25, stems: 5, leaves: 14, leafCell: "fireweedLeaf", leafSize: [0.08, 0.14], leafAspect: 0.26, stemCell: "stemFireweed", stemR: 0.004, spikeCell: "wPickerelSpike", spikeLen: 0.38, spikeWide: 0.065 }),
  redClover: rosetteBlooms({ height: 0.32, stems: 7, leaves: 14, leafCell: "leafClover", leafSize: [0.06, 0.095], leafAspect: 0.95, stemCell: "stemNettle", stemR: 0.002, flowerCell: "wRedClover", flowerR: 0.025, flowerKind: "cross", stemLeaves: true }),
  wildCarrot: rosetteBlooms({ height: 0.88, stems: 5, leaves: 10, leafCell: "leafUmbel", leafSize: [0.16, 0.26], leafAspect: 0.82, stemCell: "stemUmbel", stemR: 0.0032, flowerCell: "umbelTop", flowerR: 0.072, flowerDepth: 0.014, stemLeaves: true }),
  knapweed: rosetteBlooms({ height: 0.62, stems: 7, leaves: 10, leafCell: "leafDaisyC", leafSize: [0.09, 0.15], leafAspect: 0.34, stemCell: "stemCornflower", stemR: 0.0026, flowerCell: "wRedClover", flowerR: 0.032, flowerKind: "cross", stemLeaves: true }),
  chicory: rosetteBlooms({ height: 0.82, stems: 7, leaves: 10, leafCell: "leafDaisyA", leafSize: [0.12, 0.19], leafAspect: 0.38, stemCell: "stemCornflower", stemR: 0.0028, flowerCell: "wChicory", flowerR: 0.036, flowerDepth: 0.006, stemLeaves: true }),
  eveningPrimrose: rosetteBlooms({ height: 1.0, stems: 4, leaves: 12, leafCell: "fireweedLeaf", leafSize: [0.12, 0.2], leafAspect: 0.3, stemCell: "stemPoppy", stemR: 0.0042, flowerCell: "wHornedPoppy", flowerR: 0.044, flowerDepth: 0.01, stemLeaves: true }),
  blackEyedSusan: rosetteBlooms({ height: 0.68, stems: 8, leaves: 12, leafCell: "leafDaisyB", leafSize: [0.11, 0.17], leafAspect: 0.4, stemCell: "stemPoppy", stemR: 0.0028, flowerCell: "wBlackEyedSusan", flowerR: 0.056, flowerDepth: 0.014, stemLeaves: true }),
  purpleConeflower: rosetteBlooms({ height: 0.84, stems: 6, leaves: 11, leafCell: "leafDaisyB", leafSize: [0.13, 0.2], leafAspect: 0.44, stemCell: "stemSunflower", stemR: 0.0034, flowerCell: "wConeflower", flowerR: 0.068, flowerKind: "cross", stemLeaves: true }),

  wildStrawberry: wildStrawberryGrower,
  lilyOfTheValley: archingSprayPlant("ramsonsLeaf", "wLilyValley", 0.24, 0.19, 0.068, 0.16, 0.075, 4, 0.58),
  primrose: rosetteBlooms({ height: 0.16, stems: 9, leaves: 13, leafCell: "leafFoxglove", leafSize: [0.09, 0.15], leafAspect: 0.48, stemCell: "stemAnemone", stemR: 0.0018, flowerCell: "wPrimrose", flowerR: 0.025, flowerDepth: 0.005 }),
  herbRobert: rosetteBlooms({ height: 0.32, stems: 7, leaves: 12, leafCell: "anemoneLeaf", leafSize: [0.07, 0.11], leafAspect: 0.92, stemCell: "stemCane", stemR: 0.0018, flowerCell: "wIcePlantFlower", flowerR: 0.018, flowerDepth: 0.005, stemLeaves: true }),
  deadNettle: rosetteBlooms({ height: 0.52, stems: 6, leaves: 14, leafCell: "leafNettleA", leafSize: [0.06, 0.095], leafAspect: 0.65, stemCell: "stemNettle", stemR: 0.0028, flowerCell: "wMountainAvens", flowerR: 0.022, stemLeaves: true }),
  trillium: trilliumGrower,
  bleedingHeart: archingSprayPlant("leafUmbel", "wBleedingHeart", 0.42, 0.24, 0.17, 0.24, 0.14, 5, 1.05),
  solomonsSeal: archingSprayPlant("ramsonsLeaf", "wLilyValley", 0.66, 0.16, 0.072, 0.36, 0.14, 5, 1.15),

  seaHolly: rosetteBlooms({ height: 0.44, stems: 6, leaves: 11, leafCell: "wSeaKaleLeaf", leafSize: [0.11, 0.18], leafAspect: 0.72, stemCell: "stemWool", stemR: 0.004, flowerCell: "wSeaHolly", flowerR: 0.056, flowerDepth: 0.012, stemLeaves: true }),
  samphire: rosetteBlooms({ height: 0.38, stems: 7, leaves: 12, leafCell: "wSeaKaleLeaf", leafSize: [0.09, 0.15], leafAspect: 0.58, stemCell: "stemDaffodil", stemR: 0.0032, flowerCell: "umbelTop", flowerR: 0.04, flowerDepth: 0.008 }),
  seaKale: rosetteBlooms({ height: 0.58, stems: 6, leaves: 12, leafCell: "wSeaKaleLeaf", leafSize: [0.22, 0.34], leafAspect: 0.78, stemCell: "stemWool", stemR: 0.0055, flowerCell: "umbelTop", flowerR: 0.072, flowerDepth: 0.018, spread: 0.14 }),
  yellowHornedPoppy: rosetteBlooms({ height: 0.56, stems: 6, leaves: 11, leafCell: "wSeaKaleLeaf", leafSize: [0.14, 0.22], leafAspect: 0.56, stemCell: "stemWool", stemR: 0.0035, flowerCell: "wHornedPoppy", flowerR: 0.038, flowerDepth: 0.01, stemLeaves: true }),
  seaLavender: spirePlant({ height: 0.42, stems: 6, leaves: 10, leafCell: "ramsonsLeaf", leafSize: [0.09, 0.15], leafAspect: 0.45, stemCell: "stemThrift", stemR: 0.0022, spikeCell: "wSeaLavender", spikeLen: 0.22, spikeWide: 0.16 }),
  icePlant: cushionPlant({ height: 0.16, radius: 0.36, tufts: 20, leafCell: "sedgeBladeA", flowerCell: "wIcePlantFlower", flowers: 10, flowerR: 0.044 }),

  alpinePasqueflower: rosetteBlooms({ height: 0.22, stems: 6, leaves: 10, leafCell: "anemoneLeaf", leafSize: [0.06, 0.1], leafAspect: 0.8, stemCell: "stemWool", stemR: 0.0022, flowerCell: "wPasqueflower", flowerR: 0.032, flowerDepth: 0.01 }),
  mountainAvens: cushionPlant({ height: 0.14, radius: 0.24, tufts: 18, leafCell: "bilberryLeafA", flowerCell: "wMountainAvens", flowers: 9, flowerR: 0.022 }),
  purpleSaxifrage: cushionPlant({ height: 0.08, radius: 0.19, tufts: 22, leafCell: "crowberryTip", flowerCell: "wIcePlantFlower", flowers: 14, flowerR: 0.012 }),
  alpineArnica: rosetteBlooms({ height: 0.38, stems: 5, leaves: 8, leafCell: "ramsonsLeaf", leafSize: [0.08, 0.13], leafAspect: 0.42, stemCell: "stemPoppy", stemR: 0.0024, flowerCell: "wBlackEyedSusan", flowerR: 0.036, flowerDepth: 0.008 }),
  arcticPoppy: rosetteBlooms({ height: 0.2, stems: 6, leaves: 10, leafCell: "anemoneLeaf", leafSize: [0.05, 0.09], leafAspect: 0.65, stemCell: "stemWool", stemR: 0.0016, flowerCell: "wHornedPoppy", flowerR: 0.026, flowerDepth: 0.008 }),
  bogMyrtle: woodyShrub({ height: 0.95, radius: 0.55, twigs: 12, sprigCell: "bilberryTwig", sprigLen: 0.34, sprigWide: 0.18, stemCell: "stemWood" }),

  bogAsphodel: spirePlant({ height: 0.28, stems: 5, leaves: 12, leafCell: "sedgeBladeA", leafSize: [0.1, 0.18], leafAspect: 0.16, stemCell: "stemDaffodil", stemR: 0.0022, spikeCell: "wBogAsphodel", spikeLen: 0.13, spikeWide: 0.05, grassy: true }),
  sundew: sundewGrower,
  waterMint: rosetteBlooms({ height: 0.52, stems: 7, leaves: 14, leafCell: "leafNettleA", leafSize: [0.05, 0.085], leafAspect: 0.72, stemCell: "stemCane", stemR: 0.0026, flowerCell: "wWaterMint", flowerR: 0.036, flowerKind: "cross", stemLeaves: true }),
  arrowhead: rosetteBlooms({ height: 0.56, stems: 5, leaves: 10, leafCell: "wArrowheadLeaf", leafSize: [0.19, 0.29], leafAspect: 0.6, stemCell: "stemLotus", stemR: 0.0042, flowerCell: "wArrowheadFlower", flowerR: 0.036, flowerDepth: 0.006, spread: 0.12 }),
  sweetFlag: sweetFlagGrower,
  pickerelweed: spirePlant({ height: 0.78, stems: 6, leaves: 12, leafCell: "wArrowheadLeaf", leafSize: [0.18, 0.28], leafAspect: 0.54, stemCell: "stemLotus", stemR: 0.0045, spikeCell: "wPickerelSpike", spikeLen: 0.22, spikeWide: 0.068 }),

  rosemary: woodyShrub({ height: 0.86, radius: 0.5, twigs: 14, sprigCell: "wRosemarySprig", sprigLen: 0.34, sprigWide: 0.14, stemCell: "stemWood" }),
  thyme: cushionPlant({ height: 0.18, radius: 0.25, tufts: 20, leafCell: "wRosemarySprig", flowerCell: "wSeaLavender", flowers: 10, flowerR: 0.026 }),
  agapanthus: rosetteBlooms({ height: 0.94, stems: 5, leaves: 18, leafCell: "bladeIrisA", leafSize: [0.34, 0.52], leafAspect: 0.12, stemCell: "stemDaffodil", stemR: 0.006, flowerCell: "wAgapanthus", flowerR: 0.095, flowerKind: "cross", spread: 0.11 }),
  redHotPoker: spirePlant({ height: 1.08, stems: 5, leaves: 20, leafCell: "bladeIrisB", leafSize: [0.42, 0.65], leafAspect: 0.09, stemCell: "stemDaffodil", stemR: 0.0065, spikeCell: "wRedHotPoker", spikeLen: 0.28, spikeWide: 0.085, grassy: true }),
  desertMarigold: rosetteBlooms({ height: 0.36, stems: 8, leaves: 14, leafCell: "cistusLeaf", leafSize: [0.06, 0.1], leafAspect: 0.45, stemCell: "stemWool", stemR: 0.0022, flowerCell: "wDandelion", flowerR: 0.028, flowerDepth: 0.005 }),
  acanthus: spirePlant({ height: 1.15, stems: 4, leaves: 12, leafCell: "wAcanthusLeaf", leafSize: [0.32, 0.48], leafAspect: 0.62, stemCell: "stemSunflower", stemR: 0.007, spikeCell: "wPickerelSpike", spikeLen: 0.44, spikeWide: 0.11 }),

  maidenhairFern: maidenhairGrower,
  staghornFern: staghornGrower,
  anthurium: rosetteBlooms({ height: 0.56, stems: 5, leaves: 10, leafCell: "wArrowheadLeaf", leafSize: [0.22, 0.32], leafAspect: 0.66, stemCell: "stemLotus", stemR: 0.0045, flowerCell: "wAnthurium", flowerR: 0.075, flowerKind: "cross", spread: 0.11 }),
  gingerTorch: spirePlant({ height: 1.45, stems: 4, leaves: 10, leafCell: "bladeReedA", leafSize: [0.45, 0.72], leafAspect: 0.22, stemCell: "stemCane", stemR: 0.009, spikeCell: "wTorchGinger", spikeLen: 0.28, spikeWide: 0.2 }),
  gingerLily: spirePlant({ height: 1.35, stems: 5, leaves: 12, leafCell: "bladeReedB", leafSize: [0.4, 0.64], leafAspect: 0.2, stemCell: "stemCane", stemR: 0.008, spikeCell: "wBogAsphodel", spikeLen: 0.36, spikeWide: 0.14 }),

  morel: morelGrower,
  puffball: puffballGrower,
  parasolMushroom: parasolGrower,
  reindeerLichen: reindeerLichenGrower,
};
