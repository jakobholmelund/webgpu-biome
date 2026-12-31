// On-demand `256x256` (`"full"`) / `128x128` (`"half"`) `DataArrayTexture` scan loader and `128x128`
// procedural array fallback for `webgpu-flora` v4. Costs 2 fragment texture array slots and imports only `three/webgpu`.

import { clearFernFiles } from "./fernPictures.ts";
import * as THREE from "three/webgpu";
import { clearHerbCaches } from "./herbScans.ts";
import { buildFloraCoverageMips } from "./mips.ts";
import { freedOnceUploaded } from "./release.ts";
import type { FloraSpecies } from "./species.ts";

export const FLORA_ATLAS_COLS = 8;
export const FLORA_ATLAS_ROWS = 4;
export const FLORA_ATLAS_CELL = 128;
export const FLORA_ATLAS_WIDTH = FLORA_ATLAS_COLS * FLORA_ATLAS_CELL;
export const FLORA_ATLAS_HEIGHT = FLORA_ATLAS_ROWS * FLORA_ATLAS_CELL;
export const FLORA_SCAN_CELL = 256;
export const FLORA_SCAN_WIDTH = FLORA_ATLAS_COLS * FLORA_SCAN_CELL;
export const FLORA_SCAN_HEIGHT = FLORA_ATLAS_ROWS * FLORA_SCAN_CELL;
export const FLORA_SCAN_HALF_CELL = 128;
export const FLORA_SCAN_HALF_WIDTH = FLORA_ATLAS_COLS * FLORA_SCAN_HALF_CELL;
export const FLORA_SCAN_HALF_HEIGHT = FLORA_ATLAS_ROWS * FLORA_SCAN_HALF_CELL;

export type FloraScanResolution = "full" | "half";

export const FLORA_SCAN_CELL_IDS = [
  "heather_sprig",
  "fern_frond",
  "sword_fern_frond",
  "royal_fern_frond",
  "bracken_pinna",
  "hartstongue_strap",
  "sedge_blade",
  "cottongrass_plume",
  "cistus_foliage",
  "bilberry_foliage",
  "foxglove_leaf",
  "bluebell_ramsons_leaf",
  "anemone_cloudberry_leaf",
  "wood_sorrel_leaf",
  "climbing_ivy_leaf",
  "beard_lichen_thallus",
  "cistus_blossom",
  "foxglove_bell",
  "bluebell_corolla",
  "anemone_star_flower",
  "ramsons_sorrel_flower",
  "cloudberry_flower_fruit",
  "fern_crozier_stipe",
  "herbaceous_stalk",
  "fly_agaric_cap",
  "boletus_chanterelle_cap",
  "inkcap_cuticle",
  "agaric_inkcap_gills",
  "chanterelle_boletus_hymenium",
  "turkey_tail_top",
  "sulphur_tinder_top",
  "bark_moss_polypore",
] as const;

export type FloraScanCellId = (typeof FLORA_SCAN_CELL_IDS)[number];
export const FLORA_SCAN_CELL_COUNT = FLORA_SCAN_CELL_IDS.length;
const ALL_FLORA_SCAN_CELLS: readonly number[] = Array.from({ length: FLORA_SCAN_CELL_COUNT }, (_, i) => i);

export const FLORA_ATLAS_CELLS = {
  // Row 0 (`0..7`): Ferns, Sedges & Plumes
  heatherSprig: 0,
  ladyFernFrond: 1,
  swordFernFrond: 2,
  royalFernFrond: 3,
  brackenPinna: 4,
  hartstongueStrap: 5,
  sedgeBlade: 6,
  cottonGrassPlume: 7,
  // Row 1 (`8..15`): Forb, Shrub & Epiphyte Foliage
  cistusFoliage: 8,
  bilberryFoliage: 9,
  foxgloveLeaf: 10,
  bluebellRamsonsLeaf: 11,
  anemoneCloudberryLeaf: 12,
  woodSorrelLeaf: 13,
  climbingIvyLeaf: 14,
  beardLichenThallus: 15,
  // Row 2 (`16..23`): Blossoms, Corollas, Berries & Stems
  cistusBlossom: 16,
  foxgloveBell: 17,
  bluebellCorolla: 18,
  anemoneStarFlower: 19,
  ramsonsSorrelFlower: 20,
  cloudberryFlowerFruit: 21,
  fernCrozierStipe: 22,
  herbaceousStalk: 23,
  // Row 3 (`24..31`): Mycology & Forest Wood
  flyAgaricCap: 24,
  boletusChanterelleCap: 25,
  inkcapCuticle: 26,
  agaricInkcapGills: 27,
  chanterelleBoletusHymenium: 28,
  turkeyTailTop: 29,
  sulphurTinderTop: 30,
  barkMossLichen: 31,
  // Backwards-compatible aliases
  pinnateFrond: 1,
  noddingBells: 18,
  starBlossom: 19,
  basalLeaf: 11,
  fungiCapGill: 24,
  barkMossPolypore: 31,
} as const;

export type FloraAtlasCell = (typeof FLORA_ATLAS_CELLS)[keyof typeof FLORA_ATLAS_CELLS];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x >= e0 ? 1 : 0;
  if (e0 > e1) return 1 - smoothstep(e1, e0, x);
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function fbm(u: number, v: number, seed: number): number {
  return 0.56 * vnoise(u, v, 6, seed) + 0.3 * vnoise(u, v, 14, seed + 19) + 0.14 * vnoise(u, v, 30, seed + 43);
}

/** Sorted unique canonical scan cell indices (`0..31`) needed by `species` at runtime. */
export function floraCellsForSpecies(species: readonly FloraSpecies[]): number[] {
  if (species.length === 0) return [0];
  const set = new Set<number>();
  for (const sp of species) {
    switch (sp.archetype) {
      case "cushion":
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        if (sp.pinnate > 0.5) {
          if (sp.accentShare > 0.68) {
            set.add(FLORA_ATLAS_CELLS.cistusFoliage);
            set.add(FLORA_ATLAS_CELLS.cistusBlossom);
          } else {
            set.add(FLORA_ATLAS_CELLS.bilberryFoliage);
            set.add(FLORA_ATLAS_CELLS.cloudberryFlowerFruit);
          }
        } else if (sp.accentShare < 0.4) {
          set.add(FLORA_ATLAS_CELLS.bilberryFoliage);
          set.add(FLORA_ATLAS_CELLS.cloudberryFlowerFruit);
        } else {
          set.add(FLORA_ATLAS_CELLS.heatherSprig);
          set.add(FLORA_ATLAS_CELLS.cistusBlossom);
        }
        break;
      case "rosette":
        set.add(FLORA_ATLAS_CELLS.fernCrozierStipe);
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        if (sp.pinnate > 1.5) {
          set.add(FLORA_ATLAS_CELLS.hartstongueStrap);
        } else if (sp.pinnate <= 0.5) {
          set.add(FLORA_ATLAS_CELLS.sedgeBlade);
          if (sp.accentShare >= 0.8) {
            set.add(FLORA_ATLAS_CELLS.cottonGrassPlume);
            set.add(FLORA_ATLAS_CELLS.herbaceousStalk);
          }
        } else {
          set.add(FLORA_ATLAS_CELLS.ladyFernFrond);
          if (sp.arch >= 0.62) set.add(FLORA_ATLAS_CELLS.brackenPinna);
          if (sp.arch < 0.5) set.add(FLORA_ATLAS_CELLS.swordFernFrond);
          if (sp.arch >= 0.5 && sp.arch < 0.62 && sp.accentShare >= 0.7) set.add(FLORA_ATLAS_CELLS.royalFernFrond);
        }
        break;
      case "forb":
        set.add(FLORA_ATLAS_CELLS.herbaceousStalk);
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        if (sp.accentShare > 0.92) set.add(FLORA_ATLAS_CELLS.foxgloveLeaf);
        else if (sp.arch >= 0.295 && sp.arch < 0.312) set.add(FLORA_ATLAS_CELLS.woodSorrelLeaf);
        else if (sp.arch >= 0.312 && sp.arch < 0.4) set.add(FLORA_ATLAS_CELLS.anemoneCloudberryLeaf);
        else set.add(FLORA_ATLAS_CELLS.bluebellRamsonsLeaf);

        if (sp.arch < 0.312) {
          set.add(FLORA_ATLAS_CELLS.ramsonsSorrelFlower);
        } else if (sp.arch < 0.4) {
          set.add(FLORA_ATLAS_CELLS.anemoneStarFlower);
          if (sp.arch < 0.335 || sp.season === "deciduous") set.add(FLORA_ATLAS_CELLS.cloudberryFlowerFruit);
        } else if (sp.accentShare > 0.92) {
          set.add(FLORA_ATLAS_CELLS.foxgloveBell);
        } else {
          set.add(FLORA_ATLAS_CELLS.bluebellCorolla);
        }
        break;
      case "epiphyte":
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        set.add(sp.arch < 0.5 ? FLORA_ATLAS_CELLS.climbingIvyLeaf : FLORA_ATLAS_CELLS.beardLichenThallus);
        break;
      case "fungi":
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        if (sp.arch < 0.26) {
          set.add(FLORA_ATLAS_CELLS.inkcapCuticle);
          set.add(FLORA_ATLAS_CELLS.agaricInkcapGills);
        } else if (sp.arch <= 0.35 || sp.arch >= 0.45) {
          set.add(FLORA_ATLAS_CELLS.boletusChanterelleCap);
          set.add(FLORA_ATLAS_CELLS.chanterelleBoletusHymenium);
        } else {
          set.add(FLORA_ATLAS_CELLS.flyAgaricCap);
          set.add(FLORA_ATLAS_CELLS.agaricInkcapGills);
        }
        break;
      case "deadwood":
        set.add(FLORA_ATLAS_CELLS.woodSorrelLeaf);
        set.add(FLORA_ATLAS_CELLS.barkMossPolypore);
        break;
      case "bracket":
        set.add(FLORA_ATLAS_CELLS.chanterelleBoletusHymenium);
        set.add(sp.arch <= 0.38 ? FLORA_ATLAS_CELLS.turkeyTailTop : FLORA_ATLAS_CELLS.sulphurTinderTop);
        break;
    }
  }
  return [...set].sort((a, b) => a - b);
}

/** Distorted elliptical distance metric for botanical leaves & petals. */
function ellipseMask(dx: number, dy: number, rx: number, ry: number): number {
  const d = Math.hypot(dx / Math.max(1e-4, rx), dy / Math.max(1e-4, ry));
  return smoothstep(1.04, 0.86, d);
}

type CellEval = (u: number, v: number) => [number, number, number, number];

function buildProceduralEvaluators(): CellEval[] {
  const evals: CellEval[] = new Array(FLORA_SCAN_CELL_COUNT);

  evals[FLORA_ATLAS_CELLS.heatherSprig] = (u, v) => {
    const cx = u - 0.5;
    const sway = 0.03 * Math.sin(v * 5.2);
    const dx = cx - sway;
    const mainStemW = 0.022 * (1 - 0.45 * v);
    let stem = smoothstep(mainStemW * 1.4, mainStemW * 0.5, Math.abs(dx)) * smoothstep(0.0, 0.05, v) * smoothstep(0.99, 0.9, v);
    let leafMask = 0;
    let leafTone = 0.45;
    let budMask = 0;
    let ridge = 0.3;
    const branches = [
      { bx: 0, by: 0.06, dir: 0, len: 0.9, tilt: 0 },
      { bx: 0, by: 0.2, dir: -1, len: 0.42, tilt: 0.42 },
      { bx: 0, by: 0.24, dir: 1, len: 0.44, tilt: 0.42 },
      { bx: 0, by: 0.4, dir: -1, len: 0.38, tilt: 0.36 },
      { bx: 0, by: 0.45, dir: 1, len: 0.36, tilt: 0.36 },
      { bx: 0, by: 0.62, dir: -1, len: 0.25, tilt: 0.3 },
      { bx: 0, by: 0.66, dir: 1, len: 0.23, tilt: 0.3 },
    ];
    for (let bi = 0; bi < branches.length; bi++) {
      const br = branches[bi];
      const bt = clamp01((v - br.by) / Math.max(0.08, br.len));
      if (v < br.by - 0.02 || bt > 1.02) continue;
      const bCenter = br.dir * br.tilt * Math.pow(bt, 0.78) * 0.68 + sway * (1 - Math.abs(br.dir) * 0.5);
      const bdx = cx - bCenter;
      const bw = 0.015 * (1 - 0.5 * bt);
      stem = Math.max(stem, smoothstep(bw * 1.4, bw * 0.5, Math.abs(bdx)) * smoothstep(0, 0.08, bt) * smoothstep(1.04, 0.94, bt));
      const tier = Math.floor(bt * 13);
      for (const sgn of [-1, 1]) {
        const lt = (tier + 0.5) / 13;
        const py = br.by + lt * br.len;
        const px = br.dir * br.tilt * Math.pow(lt, 0.78) * 0.68 + sway * (1 - Math.abs(br.dir) * 0.5) + sgn * 0.032;
        const m = ellipseMask((cx - px) * 1.0 - sgn * (v - py) * 0.4, (v - py) * 1.25, 0.032, 0.024);
        if (m > leafMask) {
          leafMask = m;
          leafTone = 0.55 + 0.35 * lt + 0.1 * Math.sin(tier * 1.7 + bi);
          ridge = 0.5 + 0.4 * (1 - Math.abs(cx - px) / 0.04);
        }
        if (lt > 0.36 && (tier + bi) % 2 === 0) {
          const b = ellipseMask(cx - (px + sgn * 0.026), v - (py + 0.014), 0.032, 0.028);
          if (b > budMask) budMask = b;
        }
      }
    }
    return [leafTone, budMask, ridge, Math.max(stem, Math.max(leafMask, budMask))];
  };

  const makePinnate = (pinnaCount: number, toothFreq: number, toothAmp: number): CellEval => (u, v) => {
    const cx = u - 0.5;
    const rachisW = 0.024 * (1 - 0.72 * v);
    const rachis = smoothstep(rachisW * 1.5, rachisW * 0.45, Math.abs(cx));
    const pinnaZone = smoothstep(0.06, 0.12, v) * smoothstep(1.0, 0.95, v);
    const pPhase = (v - 0.08) * pinnaCount;
    const pIdx = Math.floor(pPhase);
    const pFrac = pPhase - pIdx;
    let pinnaAlpha = 0;
    let veinShade = 0.6;
    let midRidge = 0.4;
    if (pIdx >= 0 && pIdx < pinnaCount && pinnaZone > 0) {
      const vt = (pIdx + 0.5) / pinnaCount;
      const envW = 0.46 * Math.sin(Math.pow(vt, 0.68) * Math.PI * 0.94 + 0.14) * (1 - 0.18 * vt);
      for (const sgn of [-1, 1]) {
        const offY = sgn > 0 ? 0.01 : -0.01;
        const ax = cx * sgn;
        const spanU = (ax - 0.01) / Math.max(0.05, envW);
        if (spanU > -0.05 && spanU < 1.05) {
          const midY = 0.5 + offY + spanU * 0.12;
          const halfH = 0.39 * (1 - 0.58 * spanU * spanU);
          const teeth = 1 + toothAmp * Math.sin(spanU * Math.PI * toothFreq);
          const distY = Math.abs(pFrac - midY) / Math.max(0.04, halfH * teeth);
          const edge = smoothstep(1.05, 0.74, Math.hypot(Math.max(0, spanU - 0.85) * 3.5, distY));
          if (edge > pinnaAlpha) {
            pinnaAlpha = edge;
            veinShade = 0.65 * (1 - 0.25 * Math.pow(Math.sin(spanU * Math.PI * 9), 2)) + 0.25 * (1 - distY) + 0.1 * vt;
            midRidge = smoothstep(0.55, 0.0, distY);
          }
        }
      }
    }
    return [veinShade, pinnaZone * smoothstep(0.25, 0.0, Math.abs(cx)), midRidge, Math.max(rachis, pinnaAlpha * pinnaZone)];
  };

  const makeDualPinna = (pinnaCount: number, toothFreq: number, toothAmp: number, hasAuricle = false): CellEval => (u, v) => {
    if (u >= 0.36) {
      // Right-hand 3 horizontal single-pinna bands matching `sword_fern_frond` / `fern_frond` `.avif` layout.
      const row = v < 0.335 ? 0 : v < 0.665 ? 1 : 2;
      const vBase = row === 0 ? 0.031 : row === 1 ? 0.359 : 0.688;
      const vSpan = 0.281;
      const lv = clamp01((v - vBase) / vSpan);
      const lu = clamp01((u - 0.398) / 0.578);
      const halfW = 0.43 * (1 - 0.72 * Math.pow(lu, 1.35)) * smoothstep(0.0, 0.04, lu);
      const aur = hasAuricle ? Math.exp(-Math.pow((lu - 0.14) / 0.08, 2)) * 0.22 * (lv < 0.5 ? 1 : 0.35) : 0;
      const teeth = 1 + toothAmp * Math.sin(lu * Math.PI * toothFreq);
      const distY = Math.abs(lv - 0.52) / Math.max(0.04, (halfW + aur) * teeth);
      const alpha = smoothstep(1.04, 0.78, Math.hypot(Math.max(0, lu - 0.88) * 3.5, distY)) * smoothstep(0.01, 0.04, lu);
      const midRidge = smoothstep(0.32, 0.0, distY);
      const veins = 0.66 * (1 - 0.22 * Math.pow(Math.sin(lu * Math.PI * 10), 2)) + 0.24 * (1 - Math.min(1, distY));
      return [veins, 0.25 * midRidge, midRidge, alpha];
    }
    const cx = (u - 0.016) / 0.32 - 0.5;
    const rachis = smoothstep(0.032, 0.014, Math.abs(cx)) * smoothstep(0.0, 0.05, v) * smoothstep(0.99, 0.92, v);
    const pinnaZone = smoothstep(0.06, 0.12, v) * smoothstep(1.0, 0.95, v);
    const pPhase = (v - 0.08) * pinnaCount;
    const pIdx = Math.floor(pPhase);
    const pFrac = pPhase - pIdx;
    let pinnaAlpha = 0;
    let veinShade = 0.6;
    let midRidge = 0.4;
    if (pIdx >= 0 && pIdx < pinnaCount && pinnaZone > 0) {
      const vt = (pIdx + 0.5) / pinnaCount;
      const envW = 0.46 * Math.sin(Math.pow(vt, 0.68) * Math.PI * 0.94 + 0.14) * (1 - 0.18 * vt);
      for (const sgn of [-1, 1]) {
        const offY = sgn > 0 ? 0.01 : -0.01;
        const ax = cx * sgn;
        const spanU = (ax - 0.01) / Math.max(0.05, envW);
        if (spanU > -0.05 && spanU < 1.05) {
          const midY = 0.5 + offY + spanU * 0.12;
          const halfH = 0.39 * (1 - 0.58 * spanU * spanU);
          const teeth = 1 + toothAmp * Math.sin(spanU * Math.PI * toothFreq);
          const distY = Math.abs(pFrac - midY) / Math.max(0.04, halfH * teeth);
          const edge = smoothstep(1.05, 0.74, Math.hypot(Math.max(0, spanU - 0.85) * 3.5, distY));
          if (edge > pinnaAlpha) {
            pinnaAlpha = edge;
            veinShade = 0.65 * (1 - 0.25 * Math.pow(Math.sin(spanU * Math.PI * 9), 2)) + 0.25 * (1 - distY) + 0.1 * vt;
            midRidge = smoothstep(0.55, 0.0, distY);
          }
        }
      }
    }
    return [veinShade, pinnaZone * smoothstep(0.25, 0.0, Math.abs(cx)), midRidge, Math.max(rachis, pinnaAlpha * pinnaZone)];
  };

  evals[FLORA_ATLAS_CELLS.ladyFernFrond] = makeDualPinna(17, 10, 0.16, false);
  evals[FLORA_ATLAS_CELLS.swordFernFrond] = makeDualPinna(22, 16, 0.07, true);
  evals[FLORA_ATLAS_CELLS.royalFernFrond] = makePinnate(10, 6, 0.12);
  evals[FLORA_ATLAS_CELLS.brackenPinna] = makePinnate(13, 8, 0.14);

  evals[FLORA_ATLAS_CELLS.hartstongueStrap] = (u, v) => {
    const cx = u - 0.5;
    const hw = 0.34 * smoothstep(0.0, 0.15, v) * (1 - 0.7 * Math.pow(Math.max(0, v - 0.3) / 0.7, 1.7)) * (1 + 0.05 * Math.sin(v * 34));
    const mask = smoothstep(hw * 1.05, hw * 0.85, Math.abs(cx)) * smoothstep(0.01, 0.06, v) * smoothstep(0.99, 0.94, v);
    const mid = smoothstep(0.06, 0.012, Math.abs(cx));
    const lat = 0.82 + 0.16 * Math.sin(v * 48 - Math.abs(cx) * 24);
    return [lat, mid, 0.5 + 0.4 * mid, mask];
  };

  evals[FLORA_ATLAS_CELLS.sedgeBlade] = (u, v) => {
    const cx = u - 0.5;
    const w = 0.26 * Math.sin(clamp01(v * 0.88 + 0.1) * Math.PI * 0.88) * (1 - 0.28 * v * v);
    const blade = smoothstep(w * 1.06, w * 0.78, Math.abs(cx)) * smoothstep(0.0, 0.03, v);
    const ribs = 0.5 + 0.5 * Math.cos((cx / Math.max(0.04, w)) * Math.PI * 10);
    const keel = smoothstep(0.22, 0.0, Math.abs(cx) / Math.max(0.04, w));
    return [0.52 + 0.3 * v + 0.18 * ribs, 0, keel, blade];
  };

  evals[FLORA_ATLAS_CELLS.cottonGrassPlume] = (u, v) => {
    const cx = u - 0.5;
    const d = Math.hypot(cx * 1.05, (v - 0.5) * 1.05);
    const rays = 0.5 + 0.5 * Math.sin(Math.atan2(v - 0.5, cx) * 24 + d * 18);
    const plume = smoothstep(0.86, 0.28, d) * (0.62 + 0.38 * rays);
    return [0.92, plume, 0.85, plume];
  };

  const makeBroadLeaf = (cell: number, lobes: number, notched = false): CellEval => (u, v) => {
    const cx = u - 0.5;
    const t = clamp01((v - 0.08) / 0.86);
    let hw = 0.4 * Math.sin(Math.pow(t, 0.65) * Math.PI * 0.92 + 0.12);
    if (lobes > 1) hw *= 0.82 + 0.18 * Math.cos(t * Math.PI * lobes);
    if (notched) hw *= 1 - 0.38 * smoothstep(0.14, 0, Math.abs(cx)) * smoothstep(0.75, 0.95, v);
    const mask = smoothstep(hw * 1.05, hw * 0.85, Math.abs(cx)) * smoothstep(0.03, 0.09, v) * smoothstep(0.99, 0.92, v);
    const stem = smoothstep(0.025, 0.01, Math.abs(cx)) * smoothstep(0.0, 0.03, v) * smoothstep(0.18, 0.08, v);
    const tone = 0.58 + 0.22 * v + 0.16 * fbm(u * 2, v * 2, cell * 31 + 17);
    const mid = smoothstep(0.06, 0.012, Math.abs(cx));
    return [tone, mid * 0.4, 0.45 + 0.45 * mid, Math.max(mask, stem)];
  };

  evals[FLORA_ATLAS_CELLS.cistusFoliage] = makeBroadLeaf(FLORA_ATLAS_CELLS.cistusFoliage, 1);
  evals[FLORA_ATLAS_CELLS.bilberryFoliage] = makeBroadLeaf(FLORA_ATLAS_CELLS.bilberryFoliage, 1);
  evals[FLORA_ATLAS_CELLS.foxgloveLeaf] = makeBroadLeaf(FLORA_ATLAS_CELLS.foxgloveLeaf, 1);
  evals[FLORA_ATLAS_CELLS.bluebellRamsonsLeaf] = makeBroadLeaf(FLORA_ATLAS_CELLS.bluebellRamsonsLeaf, 1);
  evals[FLORA_ATLAS_CELLS.anemoneCloudberryLeaf] = makeBroadLeaf(FLORA_ATLAS_CELLS.anemoneCloudberryLeaf, 5);
  evals[FLORA_ATLAS_CELLS.woodSorrelLeaf] = (u, v) => {
    const lu = u >= 0.5 ? clamp01((u - 0.523) / 0.453) : clamp01(u / 0.48);
    const lv = u >= 0.5 ? clamp01((v - 0.094) / 0.812) : v;
    const cx = lu - 0.5;
    const t = clamp01((lv - 0.06) / 0.90);
    let hw = 0.44 * Math.sin(Math.pow(t, 0.65) * Math.PI * 0.92 + 0.1);
    hw *= 1 - 0.38 * smoothstep(0.14, 0, Math.abs(cx)) * smoothstep(0.74, 0.95, lv);
    const mask = smoothstep(hw * 1.05, hw * 0.85, Math.abs(cx)) * smoothstep(0.02, 0.08, lv) * smoothstep(0.99, 0.92, lv);
    const mid = smoothstep(0.06, 0.012, Math.abs(cx));
    const tone = 0.58 + 0.22 * lv + 0.16 * fbm(lu * 2, lv * 2, FLORA_ATLAS_CELLS.woodSorrelLeaf * 31 + 17);
    return [tone, mid * 0.4, 0.45 + 0.45 * mid, mask];
  };
  evals[FLORA_ATLAS_CELLS.climbingIvyLeaf] = makeBroadLeaf(FLORA_ATLAS_CELLS.climbingIvyLeaf, 3);

  evals[FLORA_ATLAS_CELLS.beardLichenThallus] = (u, v) => {
    const wobble = 0.05 * Math.sin(v * 11 + Math.floor(u * 16) * 1.9);
    const strandFreq = Math.abs(Math.sin((u + wobble) * Math.PI * 15));
    const fibril = 0.68 + 0.32 * Math.sin(v * 64 + u * 31);
    const taper = smoothstep(0.02, 0.22, v) * (1 - 0.35 * smoothstep(0.25, 0.98, 1 - v));
    const strandAlpha = smoothstep(0.56, 0.82, strandFreq * fibril * (0.75 + 0.35 * taper));
    return [0.76, 0.5, 0.65, strandAlpha];
  };

  const makePetal = (widthPow: number, veined: boolean): CellEval => (u, v) => {
    const cx = Math.abs(u - 0.5) * 1.95;
    const hw = Math.sin(Math.pow(clamp01(v), widthPow) * 2.88 + 0.16);
    const mask = smoothstep(hw * 1.04, hw * 0.88, cx) * smoothstep(0.01, 0.06, v) * smoothstep(0.99, 0.93, v);
    const veins = veined ? 0.78 + 0.22 * Math.cos((u - 0.5) * 32) : 0.9;
    const spot = smoothstep(0.25, 0.05, v);
    return [veins, spot, 0.75, mask];
  };

  evals[FLORA_ATLAS_CELLS.cistusBlossom] = makePetal(0.62, true);
  evals[FLORA_ATLAS_CELLS.foxgloveBell] = (u, v) => {
    const sp = Math.hypot(((u * 14) % 1) - 0.5, ((v * 10) % 1) - 0.5);
    const dotMask = smoothstep(0.26, 0.12, sp) * smoothstep(0.32, 0.65, v);
    const lip = 0.72 + 0.28 * v;
    return [lip, 1 - dotMask, dotMask, 1];
  };
  evals[FLORA_ATLAS_CELLS.bluebellCorolla] = (u) => {
    const rib = 0.78 + 0.22 * Math.cos(u * Math.PI * 12);
    return [rib * 0.65, rib * 0.65, rib, 1];
  };
  evals[FLORA_ATLAS_CELLS.anemoneStarFlower] = makePetal(0.58, false);
  evals[FLORA_ATLAS_CELLS.ramsonsSorrelFlower] = makePetal(0.60, true);
  evals[FLORA_ATLAS_CELLS.cloudberryFlowerFruit] = (_u, v) => [0.9, 0.6 + 0.3 * v, 0.7, 1];
  evals[FLORA_ATLAS_CELLS.fernCrozierStipe] = (u, v) => {
    const rib = 0.78 + 0.2 * Math.cos(u * Math.PI * 10);
    const scale = smoothstep(0.65, 0.85, vnoise(u, v, 14, 17));
    return [0.45 * rib, 0.52 * rib, 0.35 + 0.3 * scale, 1];
  };
  evals[FLORA_ATLAS_CELLS.herbaceousStalk] = (u) => {
    const rib = 0.8 + 0.2 * Math.cos(u * Math.PI * 12);
    return [0.48 * rib, 0.58 * rib, 0.4 * rib, 1];
  };

  for (const c of [FLORA_ATLAS_CELLS.flyAgaricCap, FLORA_ATLAS_CELLS.boletusChanterelleCap, FLORA_ATLAS_CELLS.inkcapCuticle]) {
    evals[c] = (u, v) => {
      const wartNoise = vnoise(u, v, 11, 203) * 0.65 + vnoise(u, v, 23, 211) * 0.35;
      const wart = smoothstep(0.62, 0.72, wartNoise);
      const tex = 0.7 + 0.3 * vnoise(u * 0.6, v * 4.0, 14, c * 17 + 91);
      return [tex, wart, tex, 1];
    };
  }
  for (const c of [FLORA_ATLAS_CELLS.agaricInkcapGills, FLORA_ATLAS_CELLS.chanterelleBoletusHymenium]) {
    evals[c] = (u, v) => {
      const ang = v * Math.PI * 2;
      const g1 = Math.pow(0.5 + 0.5 * Math.cos(ang * 36), 1.6);
      const g2 = Math.pow(0.5 + 0.5 * Math.cos(ang * 72), 2.0) * smoothstep(0.32, 0.58, u);
      const gills = clamp01(Math.max(g1, g2 * 0.85) * (0.45 + 0.55 * smoothstep(0.05, 0.25, u)));
      return [gills, gills, gills, 1];
    };
  }
  for (const c of [FLORA_ATLAS_CELLS.turkeyTailTop, FLORA_ATLAS_CELLS.sulphurTinderTop]) {
    evals[c] = (u, v) => {
      const zones = clamp01(0.5 + 0.5 * Math.sin(u * 28 + vnoise(u, v, 8, 509) * 3.5));
      return [zones, zones * 0.85, zones, 1];
    };
  }
  evals[FLORA_ATLAS_CELLS.barkMossLichen] = (u, v) => {
    const barkCrack = fbm(u * 2.5, v * 0.9, 307);
    const bark = clamp01(0.35 + 0.65 * smoothstep(0.28, 0.68, barkCrack));
    const moss = clamp01(0.42 + 0.58 * vnoise(u, v, 18, 419));
    const zones = clamp01(0.5 + 0.5 * Math.sin(u * 28 + vnoise(u, v, 8, 509) * 3.5));
    return [bark, moss, zones, 1];
  };
  return evals;
}

let proceduralEvals: CellEval[] | null = null;
const getProceduralEvals = () => (proceduralEvals ??= buildProceduralEvaluators());

function paintCellToArray(dst: Uint8Array, baseByteOff: number, rowStridePx: number, evalPx: CellEval, cell = FLORA_ATLAS_CELL): void {
  for (let py = 0; py < cell; py++) {
    const v = (py + 0.5) / cell;
    for (let px = 0; px < cell; px++) {
      const u = (px + 0.5) / cell;
      const [r, g, b, a] = evalPx(u, v);
      const o = baseByteOff + (py * rowStridePx + px) * 4;
      dst[o] = Math.round(clamp01(r) * 255);
      dst[o + 1] = Math.round(clamp01(g) * 255);
      dst[o + 2] = Math.round(clamp01(b) * 255);
      dst[o + 3] = Math.round(clamp01(a) * 255);
    }
  }
}

/**
 * Generate a `128x128xK` `DataArrayTexture` holding only the procedural layers requested by `cells`.
 */
export function makeFloraAtlasArray(cells: readonly number[] = ALL_FLORA_SCAN_CELLS): THREE.DataArrayTexture {
  const S = FLORA_ATLAS_CELL;
  const list = cells.length > 0 ? cells : [0];
  const layerBytes = S * S * 4;
  const data = new Uint8Array(layerBytes * list.length);
  const evals = getProceduralEvals();
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const fn = evals[c] ?? evals[0];
    paintCellToArray(data, i * layerBytes, S, fn, S);
  }
  const tex = new THREE.DataArrayTexture(data, S, S, list.length);
  tex.name = "flora-procedural-albedo";
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
}

/** Neutral normal/translucency/accent `4x4xK` placeholder `DataArrayTexture` matching the scan normal array sampler layout. */
export function makePlaceholderFloraNormalArray(layers = 1): THREE.DataArrayTexture {
  const S = 4;
  const L = Math.max(1, layers);
  const data = new Uint8Array(S * S * 4 * L);
  for (let i = 0; i < S * S * L; i++) {
    data[i * 4] = 128;
    data[i * 4 + 1] = 128;
    data[i * 4 + 2] = 150;
    data[i * 4 + 3] = 0;
  }
  const tex = new THREE.DataArrayTexture(data, S, S, L);
  tex.name = "flora-placeholder-normal";
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
}

/** Legacy `1024x512` procedural 2D atlas texture preserved for external callers. */
export function makeFloraAtlasTexture(): THREE.DataTexture {
  const data = new Uint8Array(FLORA_ATLAS_WIDTH * FLORA_ATLAS_HEIGHT * 4);
  const evals = getProceduralEvals();
  for (let c = 0; c < FLORA_SCAN_CELL_COUNT; c++) {
    const col = c % FLORA_ATLAS_COLS;
    const row = Math.floor(c / FLORA_ATLAS_COLS);
    paintCellToArray(data, (row * FLORA_ATLAS_CELL * FLORA_ATLAS_WIDTH + col * FLORA_ATLAS_CELL) * 4, FLORA_ATLAS_WIDTH, evals[c], FLORA_ATLAS_CELL);
  }
  const levels = buildFloraCoverageMips(
    { data, width: FLORA_ATLAS_WIDTH, height: FLORA_ATLAS_HEIGHT },
    FLORA_ATLAS_CELL,
    0.5,
    [
      0.1, 0.05, 0.05, 0.05, 0.05, 0.04, 0.04, 0.1,
      0.06, 0.08, 0.05, 0.04, 0.06, 0.05, 0.05, 0.1,
      0.04, 0, 0, 0.04, 0.04, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
  );
  const tex = new THREE.DataTexture(levels[0].data, FLORA_ATLAS_WIDTH, FLORA_ATLAS_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = levels as unknown as typeof tex.mipmaps;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
}

/** Legacy 2D normal placeholder preserved for external callers. */
export function makePlaceholderFloraNormalTexture(): THREE.DataTexture {
  const W = 16;
  const H = 8;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 128;
    data[i * 4 + 1] = 128;
    data[i * 4 + 2] = 150;
    data[i * 4 + 3] = 0;
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
}

function floraScanAssetUrl(cellIndex: number, kind: "albedo" | "normal"): string {
  const id = FLORA_SCAN_CELL_IDS[cellIndex] ?? FLORA_SCAN_CELL_IDS[0];
  switch (`${id}.${kind}`) {
    case "heather_sprig.albedo": return new URL("./assets/heather_sprig.albedo.avif", import.meta.url).href;
    case "heather_sprig.normal": return new URL("./assets/heather_sprig.normal.avif", import.meta.url).href;
    case "fern_frond.albedo": return new URL("./assets/fern_frond.albedo.avif", import.meta.url).href;
    case "fern_frond.normal": return new URL("./assets/fern_frond.normal.avif", import.meta.url).href;
    case "sword_fern_frond.albedo": return new URL("./assets/sword_fern_frond.albedo.avif", import.meta.url).href;
    case "sword_fern_frond.normal": return new URL("./assets/sword_fern_frond.normal.avif", import.meta.url).href;
    case "royal_fern_frond.albedo": return new URL("./assets/royal_fern_frond.albedo.avif", import.meta.url).href;
    case "royal_fern_frond.normal": return new URL("./assets/royal_fern_frond.normal.avif", import.meta.url).href;
    case "bracken_pinna.albedo": return new URL("./assets/bracken_pinna.albedo.avif", import.meta.url).href;
    case "bracken_pinna.normal": return new URL("./assets/bracken_pinna.normal.avif", import.meta.url).href;
    case "hartstongue_strap.albedo": return new URL("./assets/hartstongue_strap.albedo.avif", import.meta.url).href;
    case "hartstongue_strap.normal": return new URL("./assets/hartstongue_strap.normal.avif", import.meta.url).href;
    case "sedge_blade.albedo": return new URL("./assets/sedge_blade.albedo.avif", import.meta.url).href;
    case "sedge_blade.normal": return new URL("./assets/sedge_blade.normal.avif", import.meta.url).href;
    case "cottongrass_plume.albedo": return new URL("./assets/cottongrass_plume.albedo.avif", import.meta.url).href;
    case "cottongrass_plume.normal": return new URL("./assets/cottongrass_plume.normal.avif", import.meta.url).href;
    case "cistus_foliage.albedo": return new URL("./assets/cistus_foliage.albedo.avif", import.meta.url).href;
    case "cistus_foliage.normal": return new URL("./assets/cistus_foliage.normal.avif", import.meta.url).href;
    case "bilberry_foliage.albedo": return new URL("./assets/bilberry_foliage.albedo.avif", import.meta.url).href;
    case "bilberry_foliage.normal": return new URL("./assets/bilberry_foliage.normal.avif", import.meta.url).href;
    case "foxglove_leaf.albedo": return new URL("./assets/foxglove_leaf.albedo.avif", import.meta.url).href;
    case "foxglove_leaf.normal": return new URL("./assets/foxglove_leaf.normal.avif", import.meta.url).href;
    case "bluebell_ramsons_leaf.albedo": return new URL("./assets/bluebell_ramsons_leaf.albedo.avif", import.meta.url).href;
    case "bluebell_ramsons_leaf.normal": return new URL("./assets/bluebell_ramsons_leaf.normal.avif", import.meta.url).href;
    case "anemone_cloudberry_leaf.albedo": return new URL("./assets/anemone_cloudberry_leaf.albedo.avif", import.meta.url).href;
    case "anemone_cloudberry_leaf.normal": return new URL("./assets/anemone_cloudberry_leaf.normal.avif", import.meta.url).href;
    case "wood_sorrel_leaf.albedo": return new URL("./assets/wood_sorrel_leaf.albedo.avif", import.meta.url).href;
    case "wood_sorrel_leaf.normal": return new URL("./assets/wood_sorrel_leaf.normal.avif", import.meta.url).href;
    case "climbing_ivy_leaf.albedo": return new URL("./assets/climbing_ivy_leaf.albedo.avif", import.meta.url).href;
    case "climbing_ivy_leaf.normal": return new URL("./assets/climbing_ivy_leaf.normal.avif", import.meta.url).href;
    case "beard_lichen_thallus.albedo": return new URL("./assets/beard_lichen_thallus.albedo.avif", import.meta.url).href;
    case "beard_lichen_thallus.normal": return new URL("./assets/beard_lichen_thallus.normal.avif", import.meta.url).href;
    case "cistus_blossom.albedo": return new URL("./assets/cistus_blossom.albedo.avif", import.meta.url).href;
    case "cistus_blossom.normal": return new URL("./assets/cistus_blossom.normal.avif", import.meta.url).href;
    case "foxglove_bell.albedo": return new URL("./assets/foxglove_bell.albedo.avif", import.meta.url).href;
    case "foxglove_bell.normal": return new URL("./assets/foxglove_bell.normal.avif", import.meta.url).href;
    case "bluebell_corolla.albedo": return new URL("./assets/bluebell_corolla.albedo.avif", import.meta.url).href;
    case "bluebell_corolla.normal": return new URL("./assets/bluebell_corolla.normal.avif", import.meta.url).href;
    case "anemone_star_flower.albedo": return new URL("./assets/anemone_star_flower.albedo.avif", import.meta.url).href;
    case "anemone_star_flower.normal": return new URL("./assets/anemone_star_flower.normal.avif", import.meta.url).href;
    case "ramsons_sorrel_flower.albedo": return new URL("./assets/ramsons_sorrel_flower.albedo.avif", import.meta.url).href;
    case "ramsons_sorrel_flower.normal": return new URL("./assets/ramsons_sorrel_flower.normal.avif", import.meta.url).href;
    case "cloudberry_flower_fruit.albedo": return new URL("./assets/cloudberry_flower_fruit.albedo.avif", import.meta.url).href;
    case "cloudberry_flower_fruit.normal": return new URL("./assets/cloudberry_flower_fruit.normal.avif", import.meta.url).href;
    case "fern_crozier_stipe.albedo": return new URL("./assets/fern_crozier_stipe.albedo.avif", import.meta.url).href;
    case "fern_crozier_stipe.normal": return new URL("./assets/fern_crozier_stipe.normal.avif", import.meta.url).href;
    case "herbaceous_stalk.albedo": return new URL("./assets/herbaceous_stalk.albedo.avif", import.meta.url).href;
    case "herbaceous_stalk.normal": return new URL("./assets/herbaceous_stalk.normal.avif", import.meta.url).href;
    case "fly_agaric_cap.albedo": return new URL("./assets/fly_agaric_cap.albedo.avif", import.meta.url).href;
    case "fly_agaric_cap.normal": return new URL("./assets/fly_agaric_cap.normal.avif", import.meta.url).href;
    case "boletus_chanterelle_cap.albedo": return new URL("./assets/boletus_chanterelle_cap.albedo.avif", import.meta.url).href;
    case "boletus_chanterelle_cap.normal": return new URL("./assets/boletus_chanterelle_cap.normal.avif", import.meta.url).href;
    case "inkcap_cuticle.albedo": return new URL("./assets/inkcap_cuticle.albedo.avif", import.meta.url).href;
    case "inkcap_cuticle.normal": return new URL("./assets/inkcap_cuticle.normal.avif", import.meta.url).href;
    case "agaric_inkcap_gills.albedo": return new URL("./assets/agaric_inkcap_gills.albedo.avif", import.meta.url).href;
    case "agaric_inkcap_gills.normal": return new URL("./assets/agaric_inkcap_gills.normal.avif", import.meta.url).href;
    case "chanterelle_boletus_hymenium.albedo": return new URL("./assets/chanterelle_boletus_hymenium.albedo.avif", import.meta.url).href;
    case "chanterelle_boletus_hymenium.normal": return new URL("./assets/chanterelle_boletus_hymenium.normal.avif", import.meta.url).href;
    case "turkey_tail_top.albedo": return new URL("./assets/turkey_tail_top.albedo.avif", import.meta.url).href;
    case "turkey_tail_top.normal": return new URL("./assets/turkey_tail_top.normal.avif", import.meta.url).href;
    case "sulphur_tinder_top.albedo": return new URL("./assets/sulphur_tinder_top.albedo.avif", import.meta.url).href;
    case "sulphur_tinder_top.normal": return new URL("./assets/sulphur_tinder_top.normal.avif", import.meta.url).href;
    case "bark_moss_polypore.albedo": return new URL("./assets/bark_moss_polypore.albedo.avif", import.meta.url).href;
    default: return new URL("./assets/bark_moss_polypore.normal.avif", import.meta.url).href;
  }
}

export interface FloraScanAtlases {
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  cells: readonly number[];
}

type CellPixels = { albedo: Uint8Array; normal: Uint8Array };
const blobsByCell = new Map<number, Promise<{ albedo: Blob; normal: Blob }>>();
const pixelsByCell: Record<FloraScanResolution, Map<number, Promise<CellPixels>>> = { full: new Map(), half: new Map() };
const cachedByKey = new Map<string, Promise<FloraScanAtlases | null>>();
const sharedByKey = new Map<string, { atlases: FloraScanAtlases; users: number }>();

const canDecode = (): boolean => typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";

function normalizeCells(cells?: readonly number[]): number[] {
  if (!cells || cells.length === 0) return [...ALL_FLORA_SCAN_CELLS];
  const uniq = [...new Set(cells.filter((c) => Number.isInteger(c) && c >= 0 && c < FLORA_SCAN_CELL_COUNT))].sort((a, b) => a - b);
  return uniq.length > 0 ? uniq : [0];
}

function loadCellBlobs(cell: number): Promise<{ albedo: Blob; normal: Blob }> {
  let p = blobsByCell.get(cell);
  if (!p) {
    p = (async () => {
      const albUrl = floraScanAssetUrl(cell, "albedo");
      const nrmUrl = floraScanAssetUrl(cell, "normal");
      const [albRes, nrmRes] = await Promise.all([fetch(albUrl), fetch(nrmUrl)]);
      if (!albRes.ok) throw new Error(`${albUrl}: ${albRes.status}`);
      if (!nrmRes.ok) throw new Error(`${nrmUrl}: ${nrmRes.status}`);
      const [albedo, normal] = await Promise.all([albRes.blob(), nrmRes.blob()]);
      return { albedo, normal };
    })().catch((err) => {
      if (blobsByCell.get(cell) === p) blobsByCell.delete(cell);
      throw err;
    });
    blobsByCell.set(cell, p);
  }
  return p;
}

let decodeCanvas: OffscreenCanvas | null = null;
let decodeCtx: OffscreenCanvasRenderingContext2D | null = null;
let decodeSize = 0;

function getDecodeCtx(size: number): OffscreenCanvasRenderingContext2D {
  if (!decodeCanvas || decodeSize !== size) {
    decodeCanvas = new OffscreenCanvas(size, size);
    decodeCtx = decodeCanvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    decodeSize = size;
  }
  return decodeCtx!;
}

async function decodeCellBlob(blob: Blob, size: number): Promise<Uint8Array> {
  const bmp = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
    resizeWidth: size,
    resizeHeight: size,
    resizeQuality: "high",
  });
  const ctx = getDecodeCtx(size);
  (ctx as { clearRect?: (x: number, y: number, w: number, h: number) => void }).clearRect?.(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  bmp.close();
  return new Uint8Array(img.data.buffer);
}

function loadCellPixels(resolution: FloraScanResolution, cell: number): Promise<CellPixels> {
  const map = pixelsByCell[resolution];
  let p = map.get(cell);
  if (!p) {
    const size = resolution === "half" ? FLORA_SCAN_HALF_CELL : FLORA_SCAN_CELL;
    p = (async () => {
      const blobs = await loadCellBlobs(cell);
      const [albedo, normal] = await Promise.all([decodeCellBlob(blobs.albedo, size), decodeCellBlob(blobs.normal, size)]);
      return { albedo, normal };
    })().catch((err) => {
      if (map.get(cell) === p) map.delete(cell);
      throw err;
    });
    map.set(cell, p);
  }
  return p;
}

async function loadCellsPixels(
  resolution: FloraScanResolution,
  cells: readonly number[],
): Promise<{ size: number; cells: number[]; albedo: Uint8Array; normal: Uint8Array } | null> {
  if (!canDecode()) return null;
  const list = normalizeCells(cells);
  const size = resolution === "half" ? FLORA_SCAN_HALF_CELL : FLORA_SCAN_CELL;
  try {
    const pairs = await Promise.all(list.map((c) => loadCellPixels(resolution, c)));
    const layerBytes = size * size * 4;
    const albedo = new Uint8Array(layerBytes * list.length);
    const normal = new Uint8Array(layerBytes * list.length);
    for (let i = 0; i < pairs.length; i++) {
      albedo.set(pairs[i].albedo.subarray(0, layerBytes), i * layerBytes);
      normal.set(pairs[i].normal.subarray(0, layerBytes), i * layerBytes);
    }
    return { size, cells: list, albedo, normal };
  } catch (err) {
    console.warn("webgpu-flora: could not load .avif scan layers:", err);
    return null;
  }
}

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));

/**
 * Fill transparent texels (`alpha < 16`) with nearby/mean opaque RGB so hardware mipmaps
 * of `DataArrayTexture` never average thin blades or sprigs against black background.
 */
function bleedTransparentRgb(data: Uint8Array, size: number, layers: number): Uint8Array {
  const layerPx = size * size;
  const out = data.slice();
  const toSrgb = (v: number) => Math.min(255, Math.max(0, Math.round(Math.pow(v, 1 / 2.2) * 255)));
  for (let l = 0; l < layers; l++) {
    const base = l * layerPx * 4;
    let sr = 0, sg = 0, sb = 0, sw = 0;
    for (let i = 0; i < layerPx; i++) {
      const o = base + i * 4;
      const a = out[o + 3];
      if (a >= 16) {
        sr += SRGB_TO_LIN[out[o]] * a;
        sg += SRGB_TO_LIN[out[o + 1]] * a;
        sb += SRGB_TO_LIN[out[o + 2]] * a;
        sw += a;
      }
    }
    if (sw <= 0) continue;
    const mr = toSrgb(sr / sw), mg = toSrgb(sg / sw), mb = toSrgb(sb / sw);
    // Two-pass 4-neighbour linear-light RGB dilation from opaque edge texels into immediate transparent fringe.
    const valid = new Uint8Array(layerPx);
    for (let i = 0; i < layerPx; i++) if (out[base + i * 4 + 3] >= 16) valid[i] = 1;
    for (let pass = 0; pass < 2; pass++) {
      const next = valid.slice();
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          if (valid[i]) continue;
          let r = 0, g = 0, b = 0, n = 0;
          if (x > 0 && valid[i - 1]) { const o = base + (i - 1) * 4; r += SRGB_TO_LIN[out[o]]; g += SRGB_TO_LIN[out[o + 1]]; b += SRGB_TO_LIN[out[o + 2]]; n++; }
          if (x + 1 < size && valid[i + 1]) { const o = base + (i + 1) * 4; r += SRGB_TO_LIN[out[o]]; g += SRGB_TO_LIN[out[o + 1]]; b += SRGB_TO_LIN[out[o + 2]]; n++; }
          if (y > 0 && valid[i - size]) { const o = base + (i - size) * 4; r += SRGB_TO_LIN[out[o]]; g += SRGB_TO_LIN[out[o + 1]]; b += SRGB_TO_LIN[out[o + 2]]; n++; }
          if (y + 1 < size && valid[i + size]) { const o = base + (i + size) * 4; r += SRGB_TO_LIN[out[o]]; g += SRGB_TO_LIN[out[o + 1]]; b += SRGB_TO_LIN[out[o + 2]]; n++; }
          if (n > 0) {
            const o = base + i * 4;
            out[o] = toSrgb(r / n);
            out[o + 1] = toSrgb(g / n);
            out[o + 2] = toSrgb(b / n);
            next[i] = 1;
          }
        }
      }
      valid.set(next);
    }
    for (let i = 0; i < layerPx; i++) {
      if (!valid[i]) {
        const o = base + i * 4;
        out[o] = mr;
        out[o + 1] = mg;
        out[o + 2] = mb;
      }
    }
  }
  return out;
}

function buildScanArrayPair(
  px: { size: number; cells: number[]; albedo: Uint8Array; normal: Uint8Array },
  resolution: FloraScanResolution,
): FloraScanAtlases {
  const aniso = resolution === "full" ? 8 : 4;
  const albedo = new THREE.DataArrayTexture(bleedTransparentRgb(px.albedo, px.size, px.cells.length), px.size, px.size, px.cells.length);
  albedo.name = "flora-scan-albedo";
  albedo.format = THREE.RGBAFormat;
  albedo.type = THREE.UnsignedByteType;
  albedo.colorSpace = THREE.NoColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.ClampToEdgeWrapping;
  albedo.magFilter = THREE.LinearFilter;
  albedo.minFilter = THREE.LinearMipmapLinearFilter;
  albedo.generateMipmaps = true;
  albedo.anisotropy = aniso;
  albedo.needsUpdate = true;
  freedOnceUploaded(albedo);

  const normal = new THREE.DataArrayTexture(px.normal.slice(), px.size, px.size, px.cells.length);
  normal.name = "flora-scan-normal";
  normal.format = THREE.RGBAFormat;
  normal.type = THREE.UnsignedByteType;
  normal.colorSpace = THREE.NoColorSpace;
  normal.wrapS = normal.wrapT = THREE.ClampToEdgeWrapping;
  normal.magFilter = THREE.LinearFilter;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  normal.anisotropy = aniso;
  normal.needsUpdate = true;
  freedOnceUploaded(normal);

  return { albedo, normal, cells: px.cells };
}

/**
 * Load only the requested `.avif` botanical flora albedo & normal/mask cells (`256x256` `"full"`, or `128x128` `"half"`)
 * into paired `DataArrayTexture`s. Cached per `(resolution, cells)` for the page; gracefully returns `null` when
 * browser image decoding APIs are unavailable.
 */
export function loadFloraScanAtlases(resolution: FloraScanResolution = "full", cells?: readonly number[]): Promise<FloraScanAtlases | null> {
  if (!canDecode()) return Promise.resolve(null);
  const normCells = normalizeCells(cells);
  const key = `${resolution}:${normCells.join(",")}`;
  let p = cachedByKey.get(key);
  if (!p) {
    p = loadCellsPixels(resolution, normCells).then((px) => {
      if (!px) {
        cachedByKey.delete(key);
        return null;
      }
      return buildScanArrayPair(px, resolution);
    });
    cachedByKey.set(key, p);
  }
  return p;
}

/**
 * Acquire shared scan `DataArrayTexture`s for one flora set (`resolution` + `cells`). Sets sharing the same
 * resolution and cell subset share GPU arrays; the last holder disposes them, and a later set rebuilds them
 * from the cached per-cell pixels without re-fetching.
 */
export async function acquireFloraScanAtlases(
  resolution: FloraScanResolution = "full",
  cells?: readonly number[],
): Promise<{ atlases: FloraScanAtlases; release(): void } | null> {
  const normCells = normalizeCells(cells);
  const px = await loadCellsPixels(resolution, normCells);
  if (!px) return null;
  const key = `${resolution}:${normCells.join(",")}`;
  let entry = sharedByKey.get(key);
  if (!entry) {
    entry = { atlases: buildScanArrayPair(px, resolution), users: 0 };
    sharedByKey.set(key, entry);
  }
  entry.users++;
  let released = false;
  return {
    atlases: entry.atlases,
    release() {
      if (released) return;
      released = true;
      entry.users--;
      if (entry.users > 0) return;
      entry.atlases.albedo.dispose();
      entry.atlases.normal.dispose();
      if (sharedByKey.get(key) === entry) sharedByKey.delete(key);
    },
  };
}

/** How many flora sets hold shared scan texture arrays now (0 when none are on the GPU). For tests. */
export function floraScanAtlasesInUse(): number {
  let total = 0;
  for (const e of sharedByKey.values()) total += e.users;
  return total;
}

/** Drop fetched blobs and decoded scan pixels across flora sets so a host done with flora frees CPU memory. */
export function clearFloraCaches(): void {
  clearFernFiles();
  blobsByCell.clear();
  pixelsByCell.full.clear();
  pixelsByCell.half.clear();
  cachedByKey.clear();
  clearHerbCaches();
}
