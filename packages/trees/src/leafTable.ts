// Shared per-species leaf table for compute-driven far-tree visibility rendering (`farMode: "leaves"`).
//
// Extracts every leaf card of the near LOD-0 twig prototypes once per species (3 variants per species)
// and computes covariance-fitted flat pieces, mip-matched colour & translucency, and automatic
// coverage-inflation calibration so distant compute leaves match near twigs seamlessly with zero
// per-tree leaf storage and no external calibration files.
//
// Plain TypeScript and arithmetic, no three: unit tests read it directly.

import { buildLeafArrayMips } from "./mips.ts";

/** Alpha cutout threshold matching near Cambium twigs in `engine.ts`. */
export const LEAF_ALPHA_CUT = 0.22;

/** Number of float32 values packed per leaf entry (9 vec4f = 36 floats = 144 bytes). */
export const LEAF_STRIDE_FLOATS = 36;

/** Maximum leaves stored per species prototype (8-bit `many` / `j` index in visibility buffer). */
export const MAX_LEAVES_PER_PROTO = 255;

/** Maximum total leaves across all prototypes in one leaf table (18-bit `firstLeaf` offset). */
export const MAX_TOTAL_LEAVES = 262143;

/** Visibility-buffer rasterization path selector for `farMode: "leaves"`. */
export type FarLeavesMode = "auto" | "64bit" | "32bit";
export const FAR_LEAVES_MODES: readonly FarLeavesMode[] = ["auto", "64bit", "32bit"];

/** Configurable tuning controls for `farMode: "leaves"` on `TreeDetail.farLeaves`. */
export interface FarLeavesDetail {
  /** Distance band (m) over which Cambium near twigs hand over twig-by-twig to compute leaves (`[from, to]`). */
  band: [number, number];
  /** Distance (m) at which kept near twigs stop thinning/enlarging during handover. */
  held: number;
  /** Maximum distance (m) for compute leaves before handing off to far impostors. */
  to: number;
  /** Projected tree height (px) below which trees hand off from compute leaves to impostors (`0` disables). */
  impostorPx: number;
  /** Target projected leaf footprint (px²) before thinning begins. */
  leafPx: number;
  /** Screen scale (px/m) below which `leafPx` scales up toward `leafPx * leafMost` for distant stands. */
  leafFrom: number;
  /** Maximum multiplier on `leafPx` for distant horizon stands. */
  leafMost: number;
  /** Minimum kept leaves per active twig before thinning whole twigs. */
  least: number;
  /** Visibility buffer rasterization path (`"auto"` picks 64-bit when `atomic-vec2u-min-max` is supported). */
  mode: FarLeavesMode;
  /** Number of leaf shading taps averaged per winning pixel (`1` = fast single-tap deferred resolve; `1..4`). */
  mean: number;
  /** Skip the second crown-volume light sample in `place` when tree leaf share `u0 < 0.5`. */
  fastPlace: boolean;
}

export const DEFAULT_FAR_LEAVES: Readonly<FarLeavesDetail> = {
  band: [42, 68],
  held: 48,
  to: 420,
  impostorPx: 12,
  leafPx: 0.25,
  leafFrom: 5,
  leafMost: 4,
  least: 3,
  mode: "auto",
  mean: 1,
  fastPlace: true,
};

/** Merge a partial `FarLeavesDetail` override with `DEFAULT_FAR_LEAVES`. */
export function resolveFarLeavesDetail(partial?: Partial<FarLeavesDetail>): FarLeavesDetail {
  if (!partial) return { ...DEFAULT_FAR_LEAVES, band: [DEFAULT_FAR_LEAVES.band[0], DEFAULT_FAR_LEAVES.band[1]] };
  const b = partial.band;
  return {
    band: b && b.length === 2 ? [b[0], b[1]] : [DEFAULT_FAR_LEAVES.band[0], DEFAULT_FAR_LEAVES.band[1]],
    held: partial.held ?? DEFAULT_FAR_LEAVES.held,
    to: partial.to ?? DEFAULT_FAR_LEAVES.to,
    impostorPx: partial.impostorPx ?? DEFAULT_FAR_LEAVES.impostorPx,
    leafPx: partial.leafPx ?? DEFAULT_FAR_LEAVES.leafPx,
    leafFrom: partial.leafFrom ?? DEFAULT_FAR_LEAVES.leafFrom,
    leafMost: partial.leafMost ?? DEFAULT_FAR_LEAVES.leafMost,
    least: partial.least ?? DEFAULT_FAR_LEAVES.least,
    mode: partial.mode ?? DEFAULT_FAR_LEAVES.mode,
    mean: partial.mean ?? DEFAULT_FAR_LEAVES.mean,
    fastPlace: partial.fastPlace ?? DEFAULT_FAR_LEAVES.fastPlace,
  };
}

/** Validate a partial or full `FarLeavesDetail`; returns error strings (empty if valid). */
export function checkFarLeavesDetail(partial?: Partial<FarLeavesDetail>): string[] {
  if (partial === undefined) return [];
  if (typeof partial !== "object" || partial === null || Array.isArray(partial)) return ["farLeaves must be an object"];
  const out: string[] = [];
  if (partial.band !== undefined) {
    if (!Array.isArray(partial.band) || partial.band.length !== 2 || !Number.isFinite(partial.band[0]) || !Number.isFinite(partial.band[1])) {
      out.push("farLeaves.band must be [from, to] finite numbers");
    } else if (partial.band[0] < 0 || partial.band[1] <= partial.band[0]) {
      out.push("farLeaves.band must satisfy 0 <= from < to");
    }
  }
  if (partial.held !== undefined && (!Number.isFinite(partial.held) || partial.held <= 0)) out.push("farLeaves.held must be > 0");
  if (partial.to !== undefined && (!Number.isFinite(partial.to) || partial.to <= 0)) out.push("farLeaves.to must be > 0");
  if (partial.impostorPx !== undefined && (!Number.isFinite(partial.impostorPx) || partial.impostorPx < 0)) out.push("farLeaves.impostorPx must be >= 0");
  if (partial.leafPx !== undefined && (!Number.isFinite(partial.leafPx) || partial.leafPx <= 0)) out.push("farLeaves.leafPx must be > 0");
  if (partial.leafFrom !== undefined && (!Number.isFinite(partial.leafFrom) || partial.leafFrom <= 0)) out.push("farLeaves.leafFrom must be > 0");
  if (partial.leafMost !== undefined && (!Number.isFinite(partial.leafMost) || partial.leafMost < 1)) out.push("farLeaves.leafMost must be >= 1");
  if (partial.least !== undefined && (!Number.isFinite(partial.least) || partial.least < 1)) out.push("farLeaves.least must be >= 1");
  if (partial.mode !== undefined && !FAR_LEAVES_MODES.includes(partial.mode)) out.push(`farLeaves.mode must be one of ${FAR_LEAVES_MODES.join(", ")}`);
  if (partial.mean !== undefined && (!Number.isInteger(partial.mean) || partial.mean < 1 || partial.mean > 4)) out.push("farLeaves.mean must be an integer 1..4");
  if (partial.fastPlace !== undefined && typeof partial.fastPlace !== "boolean") out.push("farLeaves.fastPlace must be true or false");
  return out;
}

export interface LeafTableInput {
  species: readonly { name: string; architecture: string }[];
  usedSpecies: readonly number[];
  twigVerts: Float32Array;
  speciesBucket: readonly number[];
  leafLayerOfSpecies: ArrayLike<number>;
  firstCorner: (speciesIndex: number, lod: 0) => number;
  cornersOf: (bucket: number, lod: 0) => number;
  albedoData: Uint8Array;
  normalData: Uint8Array;
  texSize: number;
  layers: number;
  /** Mip level used to match hardware mip darkening and alpha expansion (default 4, clamped to texture depth). */
  level?: number;
  /** Maximum card dimension (m) before splitting into a sub-grid (default 1e9). */
  most?: number;
  /** When true, store neutral white [1,1,1] leaf colours (for painterly/stylized looks shaded purely by species tint). */
  neutralColor?: boolean;
}

export interface LeafTableEntryStats {
  species: string;
  pv: number;
  leaves: number;
  cards: number;
  area: number;
  fill: number;
  fillMip: number;
  bent: number;
  nearGrow: number;
  baseGrow: number;
  farGrow: number;
  z: number;
}

export interface LeafTable {
  /** Packed GPU leaf array (`count * LEAF_STRIDE_FLOATS` floats = 9 vec4f per leaf). */
  data: Float32Array;
  /** Total number of leaves across all active species prototypes. */
  count: number;
  /** Float stride per leaf (`LEAF_STRIDE_FLOATS = 36`). */
  stride: number;
  /** Per `(species * 3 + pv)` tuple: `[firstLeaf, leafCount, meanZ, totalArea]`. */
  info: [number, number, number, number][];
  /** Per-species automatic calibration `[peakGrow, farGrow, lightGain, nearGrow]`. */
  calibration: [number, number, number, number][];
  /** Source texture side length. */
  texSize: number;
  /** Per-layer linear RGB mip-darkening ratio (`mip level / mip 0`). */
  tone: [number, number, number][];
  /** Per-layer normal.z translucency mip ratio (`mip level / mip 0`). */
  thinner: number[];
  /** Diagnostic summary per active `(species, pv)`. */
  stats: LeafTableEntryStats[];
}

/** Deterministic Mulberry32 PRNG for spatially uniform leaf thinning order. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-filter downsample an RGBA8 2D texture array by `steps` mip levels, matching WebGPU hardware
 * mipmap generation on `NoColorSpace` RGBA8 textures (averaging stored channel bytes).
 */
export function downsampleRgbaArray(
  src: Uint8Array,
  side: number,
  layers: number,
  steps: number,
): { data: Uint8Array; S: number; L: number } {
  let cur = src;
  let S = side;
  const maxSteps = Math.max(0, Math.min(steps, Math.floor(Math.log2(Math.max(1, side)))));
  for (let st = 0; st < maxSteps && S > 1; st++) {
    const nS = S >> 1;
    const next = new Uint8Array(nS * nS * 4 * layers);
    for (let l = 0; l < layers; l++) {
      const sLayer = l * S * S * 4;
      const dLayer = l * nS * nS * 4;
      for (let y = 0; y < nS; y++) {
        const y0 = y * 2;
        const y1 = Math.min(S - 1, y0 + 1);
        for (let x = 0; x < nS; x++) {
          const x0 = x * 2;
          const x1 = Math.min(S - 1, x0 + 1);
          const i00 = sLayer + (y0 * S + x0) * 4;
          const i10 = sLayer + (y0 * S + x1) * 4;
          const i01 = sLayer + (y1 * S + x0) * 4;
          const i11 = sLayer + (y1 * S + x1) * 4;
          const dst = dLayer + (y * nS + x) * 4;
          for (let c = 0; c < 4; c++) {
            next[dst + c] = (cur[i00 + c] + cur[i10 + c] + cur[i01 + c] + cur[i11 + c] + 2) >> 2;
          }
        }
      }
    }
    cur = next;
    S = nS;
  }
  return { data: cur, S, L: layers };
}

/** Group connected leaf triangles of a prototype vertex range `[from, to)` into individual leaf cards. */
function cardsOf(P: Float32Array, from: number, to: number): number[][][] {
  const n = to - from;
  if (n < 3) return [];
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const at = new Map<string, number>();
  const isLeaf = (k: number) => P[(from + k) * 12 + 8] > 0.5;
  for (let k = 0; k < n; k++) {
    if (!isLeaf(k)) continue;
    const o = (from + k) * 12;
    const key = `${P[o].toFixed(5)},${P[o + 1].toFixed(5)},${P[o + 2].toFixed(5)},${P[o + 3].toFixed(5)},${P[o + 7].toFixed(5)},${P[o + 10].toFixed(5)}`;
    const was = at.get(key);
    if (was === undefined) at.set(key, k);
    else up[find(k)] = find(was);
  }
  const triArea = (t: number): number => {
    const p0 = (from + t) * 12;
    const p1 = (from + t + 1) * 12;
    const p2 = (from + t + 2) * 12;
    const ux = P[p1] - P[p0], uy = P[p1 + 1] - P[p0 + 1], uz = P[p1 + 2] - P[p0 + 2];
    const vx = P[p2] - P[p0], vy = P[p2 + 1] - P[p0 + 1], vz = P[p2 + 2] - P[p0 + 2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
  };
  const tris: number[] = [];
  for (let t = 0; t + 2 < n; t += 3) {
    if (isLeaf(t) && triArea(t) > 1e-9) {
      up[find(t + 1)] = find(t);
      up[find(t + 2)] = find(t);
      tris.push(t);
    }
  }
  const groups = new Map<number, number[]>();
  for (const t of tris) {
    const r = find(t);
    let list = groups.get(r);
    if (!list) {
      list = [];
      groups.set(r, list);
    }
    list.push(t);
  }
  const cards: number[][][] = [];
  for (const ts of groups.values()) {
    cards.push(ts.map((t) => [from + t, from + t + 1, from + t + 2]));
  }
  return cards;
}

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));

function cross3(p: readonly number[], q: readonly number[]): [number, number, number] {
  return [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
}

/**
 * Build the shared per-species leaf table and automatic per-species growth/light calibration directly
 * from CPU twig prototype vertices and leaf sheet RGBA8 arrays (no GPU readback required).
 */
export function buildLeafTable(input: LeafTableInput): LeafTable {
  const {
    species,
    usedSpecies,
    twigVerts: P,
    speciesBucket,
    leafLayerOfSpecies,
    firstCorner,
    cornersOf,
    albedoData,
    normalData,
    texSize: S,
    layers: L,
    most = 1e9,
    neutralColor = false,
  } = input;

  // Choose mip level for hardware mip-darkening & alpha-expansion matching:
  // level 4 on 256x256 scanned sheets (-> 16x16), clamped to keep at least 8x8 on 32x32 placeholders.
  const reqLevel = input.level ?? 4;
  const maxUsefulLevel = Math.max(0, Math.floor(Math.log2(Math.max(1, S))) - 3);
  const mipLevel = Math.max(0, Math.min(reqLevel, maxUsefulLevel));
  // For alpha coverage expansion, sample mip level 3 (32x32 on 256x256) where leaf cards are ~1-2 px across.
  const covLevel = Math.max(0, Math.min(3, maxUsefulLevel));

  const leafMips = mipLevel > 0 || covLevel > 0 ? buildLeafArrayMips(albedoData, normalData, S, L, LEAF_ALPHA_CUT) : null;
  const lowAlb = mipLevel > 0 && leafMips ? { data: leafMips.albedo[mipLevel].data, S: leafMips.albedo[mipLevel].width, L } : null;
  const lowNrm = mipLevel > 0 && leafMips ? { data: leafMips.normal[mipLevel].data, S: leafMips.normal[mipLevel].width, L } : null;
  const covAlb = covLevel === mipLevel ? lowAlb : covLevel > 0 && leafMips ? { data: leafMips.albedo[covLevel].data, S: leafMips.albedo[covLevel].width, L } : null;

  const meanLinearColor = (data: Uint8Array, side: number, layer: number): [number, number, number] => {
    const c: [number, number, number] = [0, 0, 0];
    const q = side * side;
    let wSum = 0;
    for (let i = 0; i < q; i++) {
      const o = (layer * q + i) * 4;
      const a = data[o + 3] / 255;
      if (a < LEAF_ALPHA_CUT) continue;
      // Weight by alpha so dark transparent-border fringe pixels dilated past alpha>=0.22 at mip 3/4
      // (especially on fine hanging fronds) do not artificially over-darken leaf interiors.
      wSum += a;
      c[0] += SRGB_TO_LIN[data[o]] * a;
      c[1] += SRGB_TO_LIN[data[o + 1]] * a;
      c[2] += SRGB_TO_LIN[data[o + 2]] * a;
    }
    const d = Math.max(1e-4, wSum);
    return [c[0] / d, c[1] / d, c[2] / d];
  };

  const meanThin = (aData: Uint8Array, nData: Uint8Array, side: number, layer: number): number => {
    const q = side * side;
    let s = 0;
    let m = 0;
    for (let i = 0; i < q; i++) {
      const o = (layer * q + i) * 4;
      if (aData[o + 3] / 255 < LEAF_ALPHA_CUT) continue;
      m++;
      s += nData[o + 2] / 255;
    }
    return s / Math.max(1, m);
  };

  const tone: [number, number, number][] = Array.from({ length: L }, (_, l) => {
    if (!lowAlb || neutralColor) return [1, 1, 1];
    const a4 = meanLinearColor(lowAlb.data, lowAlb.S, l);
    const a3 = covAlb ? meanLinearColor(covAlb.data, covAlb.S, l) : a4;
    const b = meanLinearColor(albedoData, S, l);
    const r = (0.65 * a3[0] + 0.35 * a4[0]) / Math.max(b[0], 1e-4);
    const g = (0.65 * a3[1] + 0.35 * a4[1]) / Math.max(b[1], 1e-4);
    const bl = (0.65 * a3[2] + 0.35 * a4[2]) / Math.max(b[2], 1e-4);
    return [r, g, bl];
  });

  const thinner: number[] = Array.from({ length: L }, (_, l) => {
    if (!lowAlb || !lowNrm) return 1;
    return meanThin(lowAlb.data, lowNrm.data, lowAlb.S, l) / Math.max(1e-4, meanThin(albedoData, normalData, S, l));
  });

  // Measure layer-wide hardware mip alpha-expansion ratio (`mip >= 0.22` coverage / `mip0 >= 0.22` coverage).
  // Measuring across the whole layer avoids small-card UV grid quantization and captures real bilinear
  // alpha-cutoff dilation into transparent borders at far mip levels.
  const layerFill = (data: Uint8Array, side: number, layer: number): number => {
    const q = side * side;
    let hit = 0;
    for (let i = 0; i < q; i++) {
      if (data[(layer * q + i) * 4 + 3] / 255 >= LEAF_ALPHA_CUT) hit++;
    }
    return hit / Math.max(1, q);
  };
  const layerMipExpand: number[] = Array.from({ length: L }, (_, l) => {
    if (!lowAlb || neutralColor) return 1;
    const f0 = layerFill(albedoData, S, l);
    const fM = layerFill(lowAlb.data, lowAlb.S, l);
    return Math.min(1.65, Math.max(1.0, Math.sqrt(fM / Math.max(f0, 0.04))));
  });

  const usedSet = new Set(usedSpecies);
  interface LeafRow {
    c: [number, number, number];
    a: [number, number, number];
    b: [number, number, number];
    uv: [number, number, number, number];
    n: [number, number, number];
    flutter: number;
    trans: number;
    id: number;
    col: [number, number, number];
    thin: number;
    area: number;
    fill: number;
    fillMip: number;
    bent: number;
    ownC: [number, number, number];
    ownA: [number, number, number];
    ownB: [number, number, number];
    layer: number;
  }

  const rows: LeafRow[] = [];
  const info: [number, number, number, number][] = [];
  const calibration: [number, number, number, number][] = [];
  const stats: LeafTableEntryStats[] = [];

  for (let si = 0; si < species.length; si++) {
    const sp = species[si];
    let spNearGrowSum = 0;
    let spPeakGrowSum = 0;
    let spFarGrowSum = 0;
    let spPvCount = 0;

    for (let pv = 0; pv < 3; pv++) {
      const none = sp.architecture === "palm" || !usedSet.has(si);
      if (none) {
        info.push([0, 0, 0.3, 0]);
        continue;
      }
      const b = speciesBucket[si];
      const many = cornersOf(b, 0);
      const from = firstCorner(si, 0) + pv * many;
      const cards = cardsOf(P, from, Math.min(Math.floor(P.length / 12), from + many));
      const layer = Math.min(L - 1, Math.max(0, leafLayerOfSpecies[si] ?? 0));
      const first = rows.length;
      const made: LeafRow[] = [];

      for (const card of cards) {
        const verts = [...new Set(card.flat())];
        if (verts.length < 3) continue;
        let mu = 0, mv = 0;
        const mp = [0, 0, 0];
        for (const i of verts) {
          const o = i * 12;
          mu += P[o + 3];
          mv += P[o + 7];
          mp[0] += P[o];
          mp[1] += P[o + 1];
          mp[2] += P[o + 2];
        }
        mu /= verts.length;
        mv /= verts.length;
        mp[0] /= verts.length;
        mp[1] /= verts.length;
        mp[2] /= verts.length;

        let uu = 0, uv = 0, vv = 0;
        const pu = [0, 0, 0];
        const pvv = [0, 0, 0];
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (const i of verts) {
          const o = i * 12;
          const uRaw = P[o + 3];
          const vRaw = P[o + 7];
          if (uRaw < u0) u0 = uRaw;
          if (uRaw > u1) u1 = uRaw;
          if (vRaw < v0) v0 = vRaw;
          if (vRaw > v1) v1 = vRaw;
          const du = uRaw - mu;
          const dv = vRaw - mv;
          uu += du * du;
          uv += du * dv;
          vv += dv * dv;
          for (let k = 0; k < 3; k++) {
            const dp = P[o + k] - mp[k];
            pu[k] += du * dp;
            pvv[k] += dv * dp;
          }
        }
        const det = uu * vv - uv * uv || 1e-12;
        const U: [number, number, number] = [
          (pu[0] * vv - pvv[0] * uv) / det,
          (pu[1] * vv - pvv[1] * uv) / det,
          (pu[2] * vv - pvv[2] * uv) / det,
        ];
        const V: [number, number, number] = [
          (pvv[0] * uu - pu[0] * uv) / det,
          (pvv[1] * uu - pu[1] * uv) / det,
          (pvv[2] * uu - pu[2] * uv) / det,
        ];

        let realArea = 0;
        const N = [0, 0, 0];
        let tr = 0;
        let fl = 0;
        for (const t of card) {
          const o0 = t[0] * 12, o1 = t[1] * 12, o2 = t[2] * 12;
          const ex = P[o1] - P[o0], ey = P[o1 + 1] - P[o0 + 1], ez = P[o1 + 2] - P[o0 + 2];
          const qx = P[o2] - P[o0], qy = P[o2 + 1] - P[o0 + 1], qz = P[o2 + 2] - P[o0 + 2];
          const area2 = Math.hypot(ey * qz - ez * qy, ez * qx - ex * qz, ex * qy - ey * qx);
          realArea += area2 * 0.5;
          for (const o of [o0, o1, o2]) {
            N[0] += (P[o + 4] / 3) * area2;
            N[1] += (P[o + 5] / 3) * area2;
            N[2] += (P[o + 6] / 3) * area2;
            tr += P[o + 9] / (3 * card.length);
            fl += P[o + 11] / (3 * card.length);
          }
        }

        const normU = Math.hypot(U[0], U[1], U[2]);
        const normV = Math.hypot(V[0], V[1], V[2]);
        const lenU = normU * (u1 - u0);
        const lenV = normV * (v1 - v0);
        const gu = Math.max(1, Math.ceil(lenU / most));
        const gv = Math.max(1, Math.ceil(lenV / most));
        const uvCrossMag = Math.hypot(...cross3(U, V));
        const hU: [number, number, number] = [U[0] / (normU || 1), U[1] / (normU || 1), U[2] / (normU || 1)];
        const hV: [number, number, number] = [V[0] / (normV || 1), V[1] / (normV || 1), V[2] / (normV || 1)];
        const hCrossMag = Math.hypot(...cross3(hU, hV));
        const ln = Math.hypot(N[0], N[1], N[2]) || 1;
        const unitN: [number, number, number] = [N[0] / ln, N[1] / ln, N[2] / ln];
        const cardId = P[card[0][0] * 12 + 10];
        const cardBent = realArea / Math.max(1e-9, uvCrossMag * (u1 - u0) * (v1 - v0));

        for (let a = 0; a < gu; a++) {
          for (let e = 0; e < gv; e++) {
            const U0 = u0 + ((u1 - u0) * a) / gu;
            const U1 = u0 + ((u1 - u0) * (a + 1)) / gu;
            const V0 = v0 + ((v1 - v0) * e) / gv;
            const V1 = v0 + ((v1 - v0) * (e + 1)) / gv;
            const x0 = Math.max(0, Math.floor(U0 * S));
            const x1 = Math.min(S, Math.max(x0 + 1, Math.ceil(U1 * S)));
            const y0 = Math.max(0, Math.floor(V0 * S));
            const y1 = Math.min(S, Math.max(y0 + 1, Math.ceil(V1 * S)));

            let n = 0, all = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, thin = 0;
            const col: [number, number, number] = [0, 0, 0];
            const lu = normU / S;
            const lv = normV / S;
            for (let y = y0; y < y1; y++) {
              for (let x = x0; x < x1; x++) {
                all++;
                const o = (layer * S * S + Math.min(S - 1, y) * S + Math.min(S - 1, x)) * 4;
                if (albedoData[o + 3] / 255 < LEAF_ALPHA_CUT) continue;
                n++;
                const X1 = (x + 0.5) * lu;
                const Y1 = (y + 0.5) * lv;
                sx += X1;
                sy += Y1;
                sxx += X1 * X1;
                sxy += X1 * Y1;
                syy += Y1 * Y1;
                col[0] += SRGB_TO_LIN[albedoData[o]];
                col[1] += SRGB_TO_LIN[albedoData[o + 1]];
                col[2] += SRGB_TO_LIN[albedoData[o + 2]];
                thin += normalData[o + 2] / 255;
              }
            }
            if (n < 2) continue;

            // Measure alpha fill of the exact same card UV box in the hardware mip (`covAlb`).
            let fillMip = n / Math.max(1, all);
            if (covAlb) {
              const mS = covAlb.S;
              const mx0 = Math.max(0, Math.floor(U0 * mS));
              const mx1 = Math.min(mS, Math.max(mx0 + 1, Math.ceil(U1 * mS)));
              const my0 = Math.max(0, Math.floor(V0 * mS));
              const my1 = Math.min(mS, Math.max(my0 + 1, Math.ceil(V1 * mS)));
              let mn = 0, mall = 0;
              for (let my = my0; my < my1; my++) {
                for (let mx = mx0; mx < mx1; mx++) {
                  mall++;
                  const mo = (layer * mS * mS + Math.min(mS - 1, my) * mS + Math.min(mS - 1, mx)) * 4;
                  if (covAlb.data[mo + 3] / 255 >= LEAF_ALPHA_CUT) mn++;
                }
              }
              if (mall > 0) fillMip = mn / mall;
            }

            sx /= n;
            sy /= n;
            sxx = sxx / n - sx * sx + (lu * lu) / 12;
            syy = syy / n - sy * sy + (lv * lv) / 12;
            sxy = sxy / n - sx * sy;

            const cu = (U0 + U1) * 0.5;
            const cv = (V0 + V1) * 0.5;
            const atPos = (u: number, v: number): [number, number, number] => [
              mp[0] + U[0] * (u - mu) + V[0] * (v - mv),
              mp[1] + U[1] * (u - mu) + V[1] * (v - mv),
              mp[2] + U[2] * (u - mu) + V[2] * (v - mv),
            ];
            const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
            const mVal = (sxx + syy) * 0.5;
            const rVal = Math.hypot((sxx - syy) * 0.5, sxy);
            const l1 = Math.sqrt(3 * Math.max(mVal + rVal, 1e-12));
            const l2 = Math.sqrt(3 * Math.max(mVal - rVal, 1e-12));
            const flatArea = uvCrossMag * (n / (S * S));
            const k0 = Math.sqrt(flatArea / Math.max(1e-12, 4 * l1 * l2 * hCrossMag));
            const cTh = Math.cos(th);
            const sTh = Math.sin(th);
            const ownA: [number, number, number] = [
              (hU[0] * cTh + hV[0] * sTh) * l1 * k0,
              (hU[1] * cTh + hV[1] * sTh) * l1 * k0,
              (hU[2] * cTh + hV[2] * sTh) * l1 * k0,
            ];
            const ownB: [number, number, number] = [
              (hV[0] * cTh - hU[0] * sTh) * l2 * k0,
              (hV[1] * cTh - hU[1] * sTh) * l2 * k0,
              (hV[2] * cTh - hU[2] * sTh) * l2 * k0,
            ];
            const tCol = tone[layer];
            const leafCol: [number, number, number] = neutralColor
              ? [1, 1, 1]
              : [(col[0] / n) * tCol[0], (col[1] / n) * tCol[1], (col[2] / n) * tCol[2]];
            made.push({
              c: atPos(cu, cv),
              a: [(U[0] * (U1 - U0)) * 0.5, (U[1] * (U1 - U0)) * 0.5, (U[2] * (U1 - U0)) * 0.5],
              b: [(V[0] * (V1 - V0)) * 0.5, (V[1] * (V1 - V0)) * 0.5, (V[2] * (V1 - V0)) * 0.5],
              uv: [cu, cv, (U1 - U0) * 0.5, (V1 - V0) * 0.5],
              n: unitN,
              flutter: fl,
              trans: tr,
              id: cardId,
              col: leafCol,
              thin: (thin / n) * thinner[layer],
              area: flatArea,
              fill: n / Math.max(1, all),
              fillMip,
              bent: cardBent,
              ownC: atPos(sx / (normU || 1), sy / (normV || 1)),
              ownA,
              ownB,
              layer,
            });
          }
        }
      }

      // Deterministic Fisher-Yates shuffle so prefix thinning `0..n` is spatially uniform.
      const rnd = mulberry32(si * 97 + pv * 13 + 5);
      for (let i = made.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = made[i];
        made[i] = made[j];
        made[j] = tmp;
      }

      // Enforce 8-bit leaf-per-prototype cap (`<= 255`) with exact area-preserving scaling, and
      // respect the 18-bit total table offset limit (`<= 262,143`) so `rec[3]` never overflows.
      const roomLeft = Math.max(0, MAX_TOTAL_LEAVES - rows.length);
      const capLeaves = Math.min(MAX_LEAVES_PER_PROTO, roomLeft);
      if (made.length > capLeaves) {
        if (capLeaves <= 0) {
          made.length = 0;
        } else {
          let origArea = 0;
          for (const l of made) origArea += l.area;
          made.length = capLeaves;
          let keptArea = 0;
          for (const l of made) keptArea += l.area;
          const areaScale = keptArea > 0 ? Math.sqrt(origArea / keptArea) : 1;
          for (const l of made) {
            for (let k = 0; k < 3; k++) {
              l.a[k] *= areaScale;
              l.b[k] *= areaScale;
              l.ownA[k] *= areaScale;
              l.ownB[k] *= areaScale;
            }
            l.area *= areaScale * areaScale;
          }
        }
      }

      let totalArea = 0;
      let zSum = 0;
      let fillSum = 0;
      let fillMipSum = 0;
      let bentSum = 0;
      for (const l of made) {
        totalArea += l.area;
        zSum += l.area * l.c[2];
        fillSum += l.area * l.fill;
        fillMipSum += l.area * l.fillMip;
        bentSum += l.area * l.bent;
        rows.push(l);
      }

      const meanZ = totalArea > 0 ? zSum / totalArea : 0.3;
      const meanFill = totalArea > 0 ? fillSum / totalArea : 0.5;
      const meanFillMip = totalArea > 0 ? fillMipSum / totalArea : 0.7;
      const meanBent = totalArea > 0 ? bentSum / totalArea : 1.0;

      // Automatic per-species 3-point growth calibration from leaf sheet geometry & hardware mip expansion:
      // 1) Near (`leafAreaPx >= ~2.8 px²`, mip 0/1): minimal mip dilation (`nearGrow`, ~1.12..1.34).
      // 2) Mid-range peak (`leafAreaPx ~ 0.20 px²`, mip 3/4): hardware box-filter + alpha >= 0.22 cutoff
      //    dilates leaf perimeters into transparent borders (`mipExpand`, `empty = 0.62 - meanFill`),
      //    lifting conifers/birch to ~1.52..1.66 and dense broadleaves to ~1.25..1.40 (`peakGrow`).
      // 3) Ultra-far thinned horizon (`leafAreaPx <= ~0.015 px²`): kept leaves scale by `1/sqrt(shareU0)`
      //    and self-overlap less, so net growth tapers smoothly back down (`farGrow ~ 0.88..1.22`) to
      //    preserve crisp conical tips and avoid pixel overdraw / atomic contention.
      const cardMipExpand = Math.min(1.5, Math.max(1.0, Math.sqrt(meanFillMip / Math.max(meanFill, 0.14))));
      const mipExpand = Math.sqrt((layerMipExpand[layer] ?? 1.0) * cardMipExpand);
      const foldExpand = Math.sqrt(Math.min(1.22, Math.max(1.0, meanBent)));
      const empty = Math.max(0, 0.62 - meanFill);
      const nearGrow = neutralColor
        ? Math.min(1.30, Math.max(1.10, 1.18 * foldExpand))
        : Math.min(1.38, Math.max(1.06, 1.06 * foldExpand * (1.0 + 0.55 * empty)));
      const peakGrow = neutralColor
        ? Math.min(1.36, Math.max(1.16, nearGrow * 1.05))
        : Math.min(1.68, Math.max(1.16, 1.02 * mipExpand * foldExpand * (1.0 + 0.82 * empty)));
      const farGrow = neutralColor
        ? Math.min(1.26, Math.max(0.98, peakGrow * 0.90))
        : Math.min(1.42, Math.max(0.98, peakGrow * 0.85));

      info.push([first, made.length, meanZ, totalArea]);
      if (made.length > 0) {
        spNearGrowSum += nearGrow;
        spPeakGrowSum += peakGrow;
        spFarGrowSum += farGrow;
        spPvCount++;
      }
      stats.push({
        species: sp.name,
        pv,
        leaves: made.length,
        cards: cards.length,
        area: totalArea,
        fill: meanFill,
        fillMip: meanFillMip,
        bent: meanBent,
        nearGrow,
        baseGrow: peakGrow,
        farGrow,
        z: meanZ,
      });
    }

    if (spPvCount > 0) {
      calibration.push([spPeakGrowSum / spPvCount, spFarGrowSum / spPvCount, 1.0, spNearGrowSum / spPvCount]);
    } else {
      calibration.push([1.28, 1.0, 1.0, 1.15]);
    }
  }

  // Pack 9 vec4f (36 floats) per leaf:
  // [c.xyz, flutter], [a.xyz, trans], [b.xyz, id], [uv.xyzw], [n.xyz, layer],
  // [col.rgb, thin], [ownC.xyz, area], [ownA.xyz, 0], [ownB.xyz, 0].
  const data = new Float32Array(Math.max(1, rows.length) * LEAF_STRIDE_FLOATS);
  for (let i = 0; i < rows.length; i++) {
    const l = rows[i];
    const o = i * LEAF_STRIDE_FLOATS;
    data[o] = l.c[0]; data[o + 1] = l.c[1]; data[o + 2] = l.c[2]; data[o + 3] = l.flutter;
    data[o + 4] = l.a[0]; data[o + 5] = l.a[1]; data[o + 6] = l.a[2]; data[o + 7] = l.trans;
    data[o + 8] = l.b[0]; data[o + 9] = l.b[1]; data[o + 10] = l.b[2]; data[o + 11] = l.id;
    data[o + 12] = l.uv[0]; data[o + 13] = l.uv[1]; data[o + 14] = l.uv[2]; data[o + 15] = l.uv[3];
    data[o + 16] = l.n[0]; data[o + 17] = l.n[1]; data[o + 18] = l.n[2]; data[o + 19] = l.layer;
    data[o + 20] = l.col[0]; data[o + 21] = l.col[1]; data[o + 22] = l.col[2]; data[o + 23] = l.thin;
    data[o + 24] = l.ownC[0]; data[o + 25] = l.ownC[1]; data[o + 26] = l.ownC[2]; data[o + 27] = l.area;
    data[o + 28] = l.ownA[0]; data[o + 29] = l.ownA[1]; data[o + 30] = l.ownA[2]; data[o + 31] = 0;
    data[o + 32] = l.ownB[0]; data[o + 33] = l.ownB[1]; data[o + 34] = l.ownB[2]; data[o + 35] = 0;
  }

  return { data, count: rows.length, stride: LEAF_STRIDE_FLOATS, info, calibration, texSize: S, tone, thinner, stats };
}

/** Precompute mean squared twig scale per variant (`O(totalVariantTwigs)` once, zero per-frame CPU cost). */
export function computeVariantMeanTwigSizeSq(
  varTwigs: ArrayLike<number>,
  twigs: ArrayLike<number>,
  variantCount: number,
): Float32Array {
  const out = new Float32Array(Math.max(1, variantCount));
  for (let v = 0; v < variantCount; v++) {
    const f = Math.round(varTwigs[v * 4] ?? 0);
    const n = Math.round(varTwigs[v * 4 + 1] ?? 0);
    if (n <= 0) continue;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const s = twigs[(f + i) * 20 + 3] ?? 0;
      sum += s * s;
    }
    out[v] = sum / n;
  }
  return out;
}

/** Build a deterministic per-variant twig permutation array so prefix thinning drops twigs uniformly. */
export function buildTwigPermutation(varTwigs: ArrayLike<number>, totalTwigs: number, variantCount: number): Uint32Array {
  const perm = new Uint32Array(Math.max(1, totalTwigs));
  for (let v = 0; v < variantCount; v++) {
    const f = Math.round(varTwigs[v * 4] ?? 0);
    const n = Math.round(varTwigs[v * 4 + 1] ?? 0);
    let q = (7 + v * 131) >>> 0;
    for (let i = 0; i < n; i++) perm[f + i] = f + i;
    for (let i = n - 1; i > 0; i--) {
      q = (Math.imul(q, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((q / 4294967296) * (i + 1));
      const t = perm[f + i];
      perm[f + i] = perm[f + j];
      perm[f + j] = t;
    }
  }
  return perm;
}
