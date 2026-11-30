// Biotic canopy feedback: sun-invariant daily shelter, hemispherical sky openness,
// leaf/needle litter aprons, and ectomycorrhizal root zones computed from placed trees.
//
// Bridges `webgpu-trees` overstory stands to `webgpu-grass` `WorldLight` hooks
// (`shelter`, `sky`, `tint`, `light`), the unified forest floor, and Phase 1 `webgpu-flora`.

import * as THREE from "three/webgpu";
import { clamp, float, mix, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { TREE_STRIDE, type TreeSpecies } from "webgpu-trees";
import type { SubstrateBounds } from "./substrate.ts";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Float = THREE.Node<"float">;

export interface CanopyFields {
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
  width: number;
  depth: number;
  /** Daily sky-light reduction `0` (open) to `1` (dense closed canopy). */
  shelter: Float32Array;
  /** Hemispherical sky visibility `0..1` at ground level. */
  sky: Float32Array;
  /** Accumulated leaf/needle duff depth `0..1`. */
  litter: Float32Array;
  /** Conifer fraction of litter `0..1` (0 = broadleaf duff, 1 = needle mat). */
  coniferShare: Float32Array;
  /** Ectomycorrhizal root-zone influence `0..1` for forest fungi placement. */
  mycorrhiza: Float32Array;
}

export interface CanopySample {
  shelter: number;
  sky: number;
  litter: number;
  coniferShare: number;
  mycorrhiza: number;
}

export interface MycorrhizaBoost {
  x: number;
  z: number;
  radius: number;
  strength: number;
}

export interface BakeCanopyOptions {
  bounds: SubstrateBounds;
  cell?: number;
  trees: Float32Array;
  species: readonly TreeSpecies[];
  /** Seasonal deciduous leaf retention `0..1` (default `1`). */
  foliageRetention?: number;
  /** Optional inoculated mycorrhizal root-zone patches. */
  mycorrhizaBoosts?: readonly MycorrhizaBoost[];
}

export interface BiomeCanopy {
  readonly fields: CanopyFields;
  readonly canopyTex: THREE.DataTexture;
  sampleCpu(x: number, z: number): CanopySample;
  shelterAt(xz: Vec2): Float;
  skyAt(xz: Vec2): Float;
  litterAt(xz: Vec2): { litter: Float; coniferShare: Float };
  tintAt(xz: Vec2): Vec3;
  lightAt(xz: Vec2): Vec3;
  update(fields: CanopyFields, wetness: number, season?: { autumnTurn?: number; foliageRetention?: number; snow?: number }): void;
  dispose(): void;
}

const ECTOMYCORRHIZAL_HOSTS = new Set([
  "Oak",
  "Red oak",
  "Coast live oak",
  "Holm oak",
  "Beech",
  "Sweet chestnut",
  "Silver birch",
  "Black poplar",
  "Hornbeam",
  "Scots pine",
  "Corsican pine",
  "Monterey pine",
  "Torrey pine",
  "Aleppo pine",
  "Stone pine",
  "Eastern white pine",
  "Spruce",
  "Sitka spruce",
  "White spruce",
  "Subalpine fir",
  "Douglas fir",
  "European larch",
  "Western hemlock",
]);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Monsi-Saeki crown leaf area index from species openness (`trees/src/light.ts`). */
function leafAreaIndex(openness: number): number {
  return 1.5 + 4.8 * (1 - clamp01(openness));
}

/** Bake canopy shelter, sky openness, litter, conifer fraction, and mycorrhizal fields on CPU. */
export function bakeCanopyCpu(opts: BakeCanopyOptions): CanopyFields {
  const { bounds, trees, species } = opts;
  const cell = Math.max(0.5, opts.cell ?? 2);
  const retention = clamp01(opts.foliageRetention ?? 1);
  const nx = Math.max(2, Math.ceil(bounds.width / cell) + 1);
  const nz = Math.max(2, Math.ceil(bounds.depth / cell) + 1);
  const n = nx * nz;

  const shelter = new Float32Array(n);
  const sky = new Float32Array(n).fill(1);
  const litter = new Float32Array(n);
  const coniferShare = new Float32Array(n);
  const mycorrhiza = new Float32Array(n);

  const count = Math.floor(trees.length / TREE_STRIDE);
  if (count === 0) {
    return {
      nx,
      nz,
      x0: bounds.x0,
      z0: bounds.z0,
      cell,
      width: bounds.width,
      depth: bounds.depth,
      shelter,
      sky,
      litter,
      coniferShare,
      mycorrhiza,
    };
  }

  // Accumulate per-tree discs directly into covered grid cells (fast O(count * r^2)).
  const opticalSum = new Float32Array(n);
  const litterSum = new Float32Array(n);
  const coniferLitSum = new Float32Array(n);

  for (let t = 0; t < count; t++) {
    const o = t * TREE_STRIDE;
    const tx = trees[o];
    const tz = trees[o + 2];
    const spIdx = Math.round(trees[o + 3]);
    const sp = species[spIdx];
    if (!sp) continue;

    const rRaw = trees[o + 5];
    const crownRadius = Number.isFinite(rRaw) && rRaw > 0 ? rRaw : sp.crownRadius;
    const isConifer =
      sp.architecture === "conifer" ||
      (sp.leafKind === "pine" && sp.name !== "Gorse") ||
      sp.leafKind === "needle" ||
      sp.name === "Monterey cypress";
    const isDeciduousLarch = sp.name === "European larch";
    const isEvergreen =
      (isConifer && !isDeciduousLarch) ||
      sp.architecture === "palm" ||
      sp.name === "Gorse" ||
      sp.name === "Coast live oak" ||
      sp.name === "Eucalyptus";
    const leafKeep = isEvergreen ? 1 : 0.14 + 0.86 * retention;

    // Optical thickness from species openness via Monsi-Saeki LAI.
    const lai = leafAreaIndex(sp.openness) * leafKeep;
    const shadeStrength = 1 - Math.exp(-0.34 * lai);

    const shadeR = crownRadius * 1.25;
    const litterR = crownRadius * 1.38;
    const collarR = Math.max(0.55, crownRadius * 0.26);
    const mycoHost = ECTOMYCORRHIZAL_HOSTS.has(sp.name);
    const maxR = mycoHost ? Math.max(litterR, crownRadius * 1.85) : litterR;

    const i0 = Math.max(0, Math.floor((tx - maxR - bounds.x0) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((tx + maxR - bounds.x0) / cell));
    const j0 = Math.max(0, Math.floor((tz - maxR - bounds.z0) / cell));
    const j1 = Math.min(nz - 1, Math.ceil((tz + maxR - bounds.z0) / cell));

    for (let j = j0; j <= j1; j++) {
      const z = bounds.z0 + j * cell;
      const dz = z - tz;
      for (let i = i0; i <= i1; i++) {
        const x = bounds.x0 + i * cell;
        const dx = x - tx;
        const rawDist = Math.hypot(dx, dz);
        const k = j * nx + i;

        const ang = Math.atan2(dz, dx);
        const lobeMod =
          1 +
          0.22 * Math.sin(ang * 3 + t * 1.9) +
          0.14 * Math.cos(ang * 5 - t * 2.7) +
          0.1 * Math.sin((x + z) * 0.45);
        const dist = rawDist / Math.max(0.55, lobeMod);

        if (dist < shadeR) {
          const u = dist / shadeR;
          const profile = Math.pow(Math.max(0, 1 - u * u), 0.72);
          opticalSum[k] += shadeStrength * profile;
        }

        if (dist < litterR) {
          const u = dist / litterR;
          let duff = Math.pow(Math.max(0, 1 - u * u), 1.2) * (isConifer ? 0.78 : 0.68);
          if (dist < collarR) {
            const cu = dist / collarR;
            duff += 0.24 * Math.pow(Math.max(0, 1 - cu * cu), 1.5);
          }
          litterSum[k] += duff;
          if (isConifer) coniferLitSum[k] += duff;
        }

        if (mycoHost) {
          const mycoR = crownRadius * 1.85;
          if (dist < mycoR) {
            const u = dist / mycoR;
            // Ring-weighted around root drip line (0.35..0.95 of radius).
            const ring = Math.exp(-Math.pow((u - 0.58) / 0.34, 2));
            mycorrhiza[k] = Math.max(mycorrhiza[k], clamp01(ring * 0.95));
          }
        }
      }
    }
  }

  for (let k = 0; k < n; k++) {
    const sh = clamp01(1 - Math.exp(-opticalSum[k] * 1.15));
    shelter[k] = sh;
    sky[k] = Math.max(0.14, 1 - 0.78 * sh);
    const lit = clamp01(1 - Math.exp(-litterSum[k] * 1.25));
    litter[k] = lit;
    coniferShare[k] = litterSum[k] > 1e-4 ? clamp01(coniferLitSum[k] / litterSum[k]) : 0;
  }

  if (opts.mycorrhizaBoosts && opts.mycorrhizaBoosts.length > 0) {
    for (const boost of opts.mycorrhizaBoosts) {
      const r = Math.max(1, boost.radius);
      const str = clamp01(boost.strength);
      const bi0 = Math.max(0, Math.floor((boost.x - r - bounds.x0) / cell));
      const bi1 = Math.min(nx - 1, Math.ceil((boost.x + r - bounds.x0) / cell));
      const bj0 = Math.max(0, Math.floor((boost.z - r - bounds.z0) / cell));
      const bj1 = Math.min(nz - 1, Math.ceil((boost.z + r - bounds.z0) / cell));
      for (let j = bj0; j <= bj1; j++) {
        const dz = bounds.z0 + j * cell - boost.z;
        for (let i = bi0; i <= bi1; i++) {
          const dx = bounds.x0 + i * cell - boost.x;
          const d = Math.hypot(dx, dz);
          if (d < r) {
            const u = d / r;
            const add = str * Math.pow(Math.max(0, 1 - u * u), 1.2);
            const idx = j * nx + i;
            mycorrhiza[idx] = Math.max(mycorrhiza[idx], clamp01(add));
          }
        }
      }
    }
  }

  return {
    nx,
    nz,
    x0: bounds.x0,
    z0: bounds.z0,
    cell,
    width: bounds.width,
    depth: bounds.depth,
    shelter,
    sky,
    litter,
    coniferShare,
    mycorrhiza,
  };
}

/** Bilinear sample of baked canopy fields at world `(x, z)`. */
export function sampleCanopyCpu(fields: CanopyFields, x: number, z: number): CanopySample {
  const fx = Math.min(fields.nx - 1.001, Math.max(0, (x - fields.x0) / fields.cell));
  const fz = Math.min(fields.nz - 1.001, Math.max(0, (z - fields.z0) / fields.cell));
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const i1 = Math.min(fields.nx - 1, i0 + 1);
  const j1 = Math.min(fields.nz - 1, j0 + 1);
  const tx = fx - i0;
  const tz = fz - j0;

  const bilerp = (arr: Float32Array): number => {
    const a = arr[j0 * fields.nx + i0];
    const b = arr[j0 * fields.nx + i1];
    const c = arr[j1 * fields.nx + i0];
    const d = arr[j1 * fields.nx + i1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };

  return {
    shelter: bilerp(fields.shelter),
    sky: bilerp(fields.sky),
    litter: bilerp(fields.litter),
    coniferShare: bilerp(fields.coniferShare),
    mycorrhiza: bilerp(fields.mycorrhiza),
  };
}

/** Upload `CanopyFields` to a single RGBA8 GPU texture and expose TSL nodes for `grass` & `ground`. */
export function createCanopyMap(initial: CanopyFields): BiomeCanopy {
  let current = initial;
  const { nx, nz } = initial;
  const data = new Uint8Array(nx * nz * 4);
  const canopyTex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
  canopyTex.colorSpace = THREE.NoColorSpace;
  canopyTex.magFilter = canopyTex.minFilter = THREE.LinearFilter;
  canopyTex.wrapS = canopyTex.wrapT = THREE.ClampToEdgeWrapping;
  canopyTex.generateMipmaps = false;

  const uBounds = uniform(vec4(initial.x0, initial.z0, 1 / Math.max(1e-4, initial.width), 1 / Math.max(1e-4, initial.depth)));
  const uWet = uniform(0);
  /** `(autumnTurn, foliageRetention, snow, wetness)` */
  const uSeason = uniform(new THREE.Vector4(0, 1, 0, 0));

  const upload = (
    fields: CanopyFields,
    wetness: number,
    season?: { autumnTurn?: number; foliageRetention?: number; snow?: number },
  ) => {
    current = fields;
    uWet.value = clamp01(wetness);
    uSeason.value.set(
      clamp01(season?.autumnTurn ?? 0),
      clamp01(season?.foliageRetention ?? 1),
      clamp01(season?.snow ?? 0),
      uWet.value,
    );
    uBounds.value.set(fields.x0, fields.z0, 1 / Math.max(1e-4, fields.width), 1 / Math.max(1e-4, fields.depth));
    const count = Math.min(nx * nz, fields.shelter.length);
    for (let k = 0; k < count; k++) {
      data[k * 4] = Math.round(clamp01(fields.shelter[k]) * 255);
      data[k * 4 + 1] = Math.round(clamp01(fields.sky[k]) * 255);
      data[k * 4 + 2] = Math.round(clamp01(fields.litter[k]) * 255);
      data[k * 4 + 3] = Math.round(clamp01(fields.coniferShare[k]) * 255);
    }
    canopyTex.needsUpdate = true;
  };
  upload(initial, 0);

  const sampleTex = (xz: Vec2) => {
    const uv = clamp(vec2(xz.x.sub(uBounds.x).mul(uBounds.z), xz.y.sub(uBounds.y).mul(uBounds.w)), vec2(0.001), vec2(0.999));
    return texture(canopyTex, uv).level(float(0));
  };

  return {
    get fields() {
      return current;
    },
    canopyTex,
    sampleCpu(x: number, z: number) {
      return sampleCanopyCpu(current, x, z);
    },
    shelterAt(xz: Vec2) {
      return sampleTex(xz).r;
    },
    skyAt(xz: Vec2) {
      return sampleTex(xz).g;
    },
    litterAt(xz: Vec2) {
      const s = sampleTex(xz);
      return { litter: s.b, coniferShare: s.a };
    },
    tintAt(xz: Vec2) {
      const s = sampleTex(xz);
      const sh = s.r;
      const conif = s.a;
      const broadSummer = vec3(0.89, 1.04, 0.8);
      const broadAutumn = vec3(1.08, 0.9, 0.68);
      const broadBounce = mix(vec3(1, 1, 1), mix(broadSummer, broadAutumn, uSeason.x), uSeason.y);
      const conifBounce = vec3(0.88, 0.96, 0.89);
      const target = mix(broadBounce, conifBounce, conif);
      const bounce = mix(vec3(1, 1, 1), target, sh.mul(0.5));
      const snowBounce = float(1).add(uSeason.z.mul(0.2));
      const wetDark = float(1).sub(uWet.mul(0.2));
      return bounce.mul(snowBounce).mul(wetDark);
    },
    lightAt(_xz: Vec2) {
      return vec3(float(1).sub(uWet.mul(0.14)));
    },
    update: upload,
    dispose() {
      canopyTex.dispose();
    },
  };
}
