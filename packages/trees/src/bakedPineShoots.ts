// Baked three-dimensional pine needle shoots (`closeShoots.ts`) with per-mip widened
// rasterization, volumetric crown lighting (`light.ts`), hierarchical frustum culling,
// and skeletal GPU wind animation (`skeletonRig.ts` + `wind.ts`).
//
// Builds pure-CPU mipmapped atlases once per distinct `(cell, fascicles, needleLen, leafColor, twigColor)`
// signature so Node tests, headless tools, and multi-species WebGPU forests share the same geometry/mips
// with zero DOM dependencies.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  fwidth,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  storage,
  texture,
  uint,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { NEEDLE_ARC, SHOOT_WOOD, closeShoot } from "./closeShoots.ts";
import { Builder } from "./geometry.ts";
import { type Fit, type LightVolume, dirToFit, fitToWorld, sigmaAt, skyAt } from "./light.ts";
import { ALPHA_CUT, type Pixels, coverage } from "./mips.ts";
import { type ScanLook, fascicleSize } from "./scans.ts";
import {
  type SkeletonWindState,
  type TreeBoneRig,
  createSkeletonWindState,
  evalBoneSkinnedDispCpu,
  stepTreeSkeletonCpu,
} from "./skeletonRig.ts";
import { type TreeSpecies } from "./species.ts";
import { needleOf } from "./sprays.ts";
import { type GrownTree } from "./tree.ts";
import { type Placement, type Variant, hash01 } from "./variants.ts";
import { evalGustEnvelopeCpu, evalWorldGustPhaseCpu, rotateVec3DispGpu } from "./wind.ts";

export const DEFAULT_BAKED_BLEND_START = 5;
export const DEFAULT_BAKED_BLEND_WIDTH = 4;
export const DEFAULT_BAKED_CELL = 512;
export const DEFAULT_MAX_NEAR_SHOOTS = 260;

const MIP_WIDEN = [0, 0.65, 1.05, 1.62, 1.48] as const;
const CARD_CUT = 0.43;
const SHOOT_KEYS = [51, 173, 309] as const;
const UP = new THREE.Vector3(0, 1, 0);
const TEMP_RGB = { r: 0, g: 0, b: 0 };

export interface BakedPineShootsOptions {
  /** Maximum near 3D needle-mesh shoot instances across visible trees (screen-size prioritized). Defaults to 260. */
  maxNearShoots?: number;
  /** Camera-distance × tan(halfFov) where baked shoots begin handing off to distant foliage cards. Defaults to 5. */
  blendStart?: number;
  /** Hand-off band width past `blendStart`. Defaults to 4. */
  blendWidth?: number;
  /** Atlas cell resolution per projection plane (4 cells in a 2×2 grid). Defaults to 512. */
  cell?: number;
}

export interface BakedPineShootsStats {
  trees: number;
  activeTrees: number;
  activeClumps: number;
  shoots: number;
  near: number;
  cards: number;
  triangles: number;
  drawCalls: number;
}

export interface BakedPineShootsSystem {
  object: THREE.Group;
  update(
    camera: THREE.PerspectiveCamera,
    bufferHeight: number,
    env: {
      timeS: number;
      dtStep: number;
      wind: THREE.Vector3;
      windPhase: number;
      sun: THREE.Vector3;
    },
  ): void;
  stats(): BakedPineShootsStats;
  dispose(): void;
}

/** True for non-shrub pine species rendered with tufted needle brushes (`Stone pine`, `Aleppo pine`, `Scots pine`, `Monterey pine`, `Torrey pine`, `Canary Island pine`, `Corsican pine`, `Eastern white pine`). */
export function isBakedPineSpecies(sp: TreeSpecies, look: ScanLook): boolean {
  return sp.architecture !== "shrub" && sp.leafKind === "pine" && look.spray === "tufts";
}

interface BakedTri {
  p: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  vcol: [THREE.Color, THREE.Color, THREE.Color];
  /** sRGB 0..1 triple for atlas rasterization (DataTexture uses SRGBColorSpace). */
  srgb: [number, number, number];
  n: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  wood: boolean;
  tip: number;
}

interface BakedPlane {
  col: number;
  row: number;
  x: THREE.Vector3;
  y: THREE.Vector3;
  normal: THREE.Vector3;
  depth: number;
  l: number;
  r: number;
  b: number;
  h: number;
  list: BakedTri[];
}

interface BakedKitData {
  detailedPos: Float32Array;
  detailedCol: Float32Array;
  detailedNorm: Float32Array;
  midPos: Float32Array;
  midUv: Float32Array;
  midNorm: Float32Array;
  mipLevels: Pixels[];
  cell: number;
  diameter: number;
  center: [number, number, number];
  height: number;
}

interface KitPalette {
  baseR: number;
  baseG: number;
  baseB: number;
  freshR: number;
  freshG: number;
  freshB: number;
  barkCol: THREE.Color;
  budCol: THREE.Color;
}

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function makePalette(sp: TreeSpecies, look: ScanLook): KitPalette {
  const leaf = new THREE.Color(sp.leafColor);
  leaf.getRGB(TEMP_RGB, THREE.SRGBColorSpace);
  const baseR = Math.max(0.14, TEMP_RGB.r * 0.90);
  const baseG = Math.max(0.18, TEMP_RGB.g * 0.92);
  const baseB = Math.max(0.10, TEMP_RGB.b * 0.90);
  const freshR = baseR * 0.36 + 0.018;
  const freshG = baseG * 0.35 + 0.018;
  const freshB = baseB * 0.34 + 0.012;

  const barkHex = look.twigColor ?? look.upper?.color ?? sp.barkColor;
  const twigTint = new THREE.Color(barkHex);
  const warmWood = new THREE.Color().setRGB(0.43, 0.30, 0.18, THREE.SRGBColorSpace);
  const barkCol = warmWood.clone().lerp(twigTint, 0.32);
  const budCol = new THREE.Color().setRGB(0.58, 0.45, 0.30, THREE.SRGBColorSpace).lerp(twigTint, 0.15);

  return { baseR, baseG, baseB, freshR, freshG, freshB, barkCol, budCol };
}

function needleColor(pal: KitPalette, fresh: number, along: number, jitter: number): THREE.Color {
  const gain = (0.60 + 0.62 * along) * (1 + jitter);
  return new THREE.Color().setRGB(
    Math.min(1, (pal.baseR + pal.freshR * fresh) * gain),
    Math.min(1, (pal.baseG + pal.freshG * fresh) * gain),
    Math.min(1, (pal.baseB + pal.freshB * fresh) * gain * (1.02 - 0.06 * along)),
    THREE.SRGBColorSpace,
  );
}

function shootTriangles(key: number, needleLen: number, fascicles: 2 | 3 | 5, pal: KitPalette): BakedTri[] {
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aTangent: 4, aLimb: 4 });
  b.begin();
  b.setNode(0);
  closeShoot(
    b,
    { length: needleLen, needles: true, needlesPerFascicle: fascicles, paired: true, hang: 0, replaceBough: true },
    [0, 0, 0],
    [0, 1, 0],
    [0, 1, 0],
    0,
    [0, 0, 0],
    0,
    key,
  );
  b.end();
  const built = b.done();
  const posArr = built.attributes.position.array;
  const dabArr = built.attributes.aDab.array;
  const offArr = built.attributes.aOffset.array;
  const tanArr = built.attributes.aTangent.array;
  const indices = built.index;

  const tris: BakedTri[] = [];
  const tmpA = { r: 0, g: 0, b: 0 };
  const tmpB = { r: 0, g: 0, b: 0 };
  const tmpC = { r: 0, g: 0, b: 0 };
  function add(
    a: THREE.Vector3,
    bVec: THREE.Vector3,
    c: THREE.Vector3,
    vcol: [THREE.Color, THREE.Color, THREE.Color],
    n: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
    wood: boolean,
    tip: number,
  ): void {
    vcol[0].getRGB(tmpA, THREE.SRGBColorSpace);
    vcol[1].getRGB(tmpB, THREE.SRGBColorSpace);
    vcol[2].getRGB(tmpC, THREE.SRGBColorSpace);
    const srgb: [number, number, number] = [
      (tmpA.r + tmpB.r + tmpC.r) / 3,
      (tmpA.g + tmpB.g + tmpC.g) / 3,
      (tmpA.b + tmpB.b + tmpC.b) / 3,
    ];
    tris.push({ p: [a, bVec, c], vcol, srgb, n, wood, tip });
  }

  const safeNorm = (vi: number, fallback: THREE.Vector3) => {
    const o = vi * 4;
    const n = new THREE.Vector3(offArr[o], offArr[o + 1], offArr[o + 2]);
    return n.lengthSq() > 1e-6 ? n.normalize() : fallback.clone();
  };
  const posOf = (vi: number) => {
    const o = vi * 3;
    return new THREE.Vector3(posArr[o], posArr[o + 1], posArr[o + 2]);
  };

  for (let i = 0; i < indices.length; i += 3) {
    const vi0 = indices[i];
    const vi1 = indices[i + 1];
    const vi2 = indices[i + 2];
    const a = posOf(vi0);
    const bVec = posOf(vi1);
    const c = posOf(vi2);
    const faceN = new THREE.Vector3().crossVectors(
      new THREE.Vector3().subVectors(bVec, a),
      new THREE.Vector3().subVectors(c, a),
    );
    if (faceN.lengthSq() > 1e-10) faceN.normalize();
    else faceN.set(0, 1, 0);

    const fresh = tanArr[vi0 * 4 + 3];
    const kind = offArr[vi0 * 4 + 3];
    const isWood = kind === SHOOT_WOOD;
    const jitter = (hash01(key + i, 41) - 0.5) * 0.18;

    if (kind !== NEEDLE_ARC) {
      const normals: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
        safeNorm(vi0, faceN),
        safeNorm(vi1, faceN),
        safeNorm(vi2, faceN),
      ];
      if (isWood) {
        const vcol: [THREE.Color, THREE.Color, THREE.Color] = [
          dabArr[vi0 * 4] > 1.0 ? pal.budCol : pal.barkCol,
          dabArr[vi1 * 4] > 1.0 ? pal.budCol : pal.barkCol,
          dabArr[vi2 * 4] > 1.0 ? pal.budCol : pal.barkCol,
        ];
        add(a, bVec, c, vcol, normals, true, 0);
      } else {
        const al0 = clampNum(dabArr[vi0 * 4 + 1], 0, 1);
        const al1 = clampNum(dabArr[vi1 * 4 + 1], 0, 1);
        const al2 = clampNum(dabArr[vi2 * 4 + 1], 0, 1);
        const vcol: [THREE.Color, THREE.Color, THREE.Color] = [
          needleColor(pal, fresh, al0, jitter),
          needleColor(pal, fresh, al1, jitter),
          needleColor(pal, fresh, al2, jitter),
        ];
        const tip = (al0 + al1 + al2) / 3;
        add(a, bVec, c, vcol, normals, false, tip);
      }
      continue;
    }

    const lo = dabArr[vi0 * 4];
    const bow = dabArr[vi0 * 4 + 2];
    const hi = dabArr[vi1 * 4];
    const edge = bVec.clone().sub(a).multiplyScalar(1 / (hi - lo));
    const tangent = c.clone().sub(a);
    const origin = a.clone().addScaledVector(edge, -lo);
    const arcNorm = safeNorm(vi0, faceN);
    let prev: [THREE.Vector3, THREE.Vector3] | null = null;
    let prevT = 0;
    for (const t of [0, 0.30, 0.70, 1.0]) {
      const centre = origin.clone().addScaledVector(tangent, t).addScaledVector(edge, 4 * bow * t * (1 - t));
      const width = Math.min(1, 0.14 + 5 * t, 4 * (1 - t) + 0.04);
      const pair: [THREE.Vector3, THREE.Vector3] = [
        centre.clone().addScaledVector(edge, -width),
        centre.clone().addScaledVector(edge, width),
      ];
      if (prev) {
        const cPrev = needleColor(pal, fresh, prevT, jitter);
        const cCur = needleColor(pal, fresh, t, jitter);
        const tip = 0.5 * (prevT + t);
        add(prev[0], prev[1], pair[0], [cPrev, cPrev, cCur], [arcNorm, arcNorm, arcNorm], false, tip);
        add(prev[1], pair[1], pair[0], [cPrev, cCur, cCur], [arcNorm, arcNorm, arcNorm], false, tip);
      }
      prev = pair;
      prevT = t;
    }
    i += 3;
  }
  return tris;
}

// Squared distance from point (px, py) to line segment (ax, ay) -> (bx, by).
function segDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 <= 1e-12) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = clampNum(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  return (px - qx) * (px - qx) + (py - qy) * (py - qy);
}

// Pure-TS CPU triangle rasterizer in premultiplied sRGB, supporting tapered needle widening per mip level
// without Canvas/DOM dependencies.
function rasterizeAtlas(planes: readonly BakedPlane[], drawCell: number, widenTexels: number): Uint8Array {
  const size = 2 * drawCell;
  const premul = new Float32Array(size * size * 4);
  for (const plane of planes) {
    const { col, row, x, y, l, r, b, h, list } = plane;
    const minPx = col * drawCell;
    const maxPx = minPx + drawCell - 1;
    const minPy = row * drawCell;
    const maxPy = minPy + drawCell - 1;
    const invSpanX = drawCell / Math.max(1e-9, r - l);
    const invSpanY = drawCell / Math.max(1e-9, h - b);

    for (const tri of list) {
      let x0 = minPx + (tri.p[0].dot(x) - l) * invSpanX;
      let y0 = minPy + (h - tri.p[0].dot(y)) * invSpanY;
      let x1 = minPx + (tri.p[1].dot(x) - l) * invSpanX;
      let y1 = minPy + (h - tri.p[1].dot(y)) * invSpanY;
      let x2 = minPx + (tri.p[2].dot(x) - l) * invSpanX;
      let y2 = minPy + (h - tri.p[2].dot(y)) * invSpanY;

      const area2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(area2) < 1e-8 && widenTexels <= 0) continue;
      if (area2 < 0) {
        const tx = x1;
        const ty = y1;
        x1 = x2;
        y1 = y2;
        x2 = tx;
        y2 = ty;
      }

      const hw = 0.5 * widenTexels * (tri.wood ? 0.30 : Math.max(0.36, 1.0 - 0.55 * tri.tip));
      const pad = Math.ceil(hw + 1.0);
      const i0 = Math.max(minPx, Math.floor(Math.min(x0, x1, x2)) - pad);
      const i1 = Math.min(maxPx, Math.floor(Math.max(x0, x1, x2)) + pad);
      const j0 = Math.max(minPy, Math.floor(Math.min(y0, y1, y2)) - pad);
      const j1 = Math.min(maxPy, Math.floor(Math.max(y0, y1, y2)) + pad);
      if (i0 > i1 || j0 > j1) continue;

      const len01 = Math.hypot(x1 - x0, y1 - y0);
      const len12 = Math.hypot(x2 - x1, y2 - y1);
      const len20 = Math.hypot(x0 - x2, y0 - y2);
      if (len01 < 1e-6 || len12 < 1e-6 || len20 < 1e-6) {
        // Sliver / degenerate triangle widened only if non-zero span exists.
        if (hw <= 0) continue;
      }
      const nx0 = len01 > 1e-6 ? (y1 - y0) / len01 : 0;
      const ny0 = len01 > 1e-6 ? -(x1 - x0) / len01 : 0;
      const nx1 = len12 > 1e-6 ? (y2 - y1) / len12 : 0;
      const ny1 = len12 > 1e-6 ? -(x2 - x1) / len12 : 0;
      const nx2 = len20 > 1e-6 ? (y0 - y2) / len20 : 0;
      const ny2 = len20 > 1e-6 ? -(x0 - x2) / len20 : 0;

      const [sr, sg, sb] = tri.srgb;
      const reach = 0.5 + hw;

      for (let j = j0; j <= j1; j++) {
        const py = j + 0.5;
        const rowOff = j * size;
        for (let i = i0; i <= i1; i++) {
          const px = i + 0.5;
          let sd: number;
          if (len01 > 1e-6 && len12 > 1e-6 && len20 > 1e-6) {
            const e0 = (px - x0) * nx0 + (py - y0) * ny0;
            const e1 = (px - x1) * nx1 + (py - y1) * ny1;
            const e2 = (px - x2) * nx2 + (py - y2) * ny2;
            const maxE = e0 > e1 ? (e0 > e2 ? e0 : e2) : e1 > e2 ? e1 : e2;
            if (maxE > reach) continue;
            sd =
              maxE <= 0
                ? maxE
                : Math.sqrt(
                    Math.min(
                      segDistSq(px, py, x0, y0, x1, y1),
                      segDistSq(px, py, x1, y1, x2, y2),
                      segDistSq(px, py, x2, y2, x0, y0),
                    ),
                  );
          } else {
            const d2 = Math.min(
              segDistSq(px, py, x0, y0, x1, y1),
              segDistSq(px, py, x1, y1, x2, y2),
              segDistSq(px, py, x2, y2, x0, y0),
            );
            if (d2 > reach * reach) continue;
            sd = Math.sqrt(d2);
          }

          const cov = Math.min(1, Math.max(0, reach - sd));
          if (cov <= 1e-4) continue;
          const o = (rowOff + i) * 4;
          const inv = 1 - cov;
          premul[o] = sr * cov + premul[o] * inv;
          premul[o + 1] = sg * cov + premul[o + 1] * inv;
          premul[o + 2] = sb * cov + premul[o + 2] * inv;
          premul[o + 3] = cov + premul[o + 3] * inv;
        }
      }
    }
  }

  const out = new Uint8Array(size * size * 4);
  for (let idx = 0; idx < size * size; idx++) {
    const o = idx * 4;
    const a = premul[o + 3];
    if (a > 1e-5) {
      const invA = 255 / a;
      out[o] = clampNum(Math.round(premul[o] * invA), 0, 255);
      out[o + 1] = clampNum(Math.round(premul[o + 1] * invA), 0, 255);
      out[o + 2] = clampNum(Math.round(premul[o + 2] * invA), 0, 255);
      out[o + 3] = clampNum(Math.round(a * 255), 0, 255);
    }
  }
  return out;
}

// Propagate needle RGB outward inside each cell so bilinear filtering and
// mip downsampling never pull black from transparent background texels.
function bleedAtlasCells(rgba: Uint8Array, size: number, cell: number): void {
  const visited = new Uint8Array(cell * cell);
  const queue = new Int32Array(cell * cell * 2);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const x0 = col * cell;
      const y0 = row * cell;
      visited.fill(0);
      let qLen = 0;
      for (let py = 0; py < cell; py++) {
        for (let px = 0; px < cell; px++) {
          const idx = (y0 + py) * size + (x0 + px);
          if (rgba[idx * 4 + 3] >= 24) {
            visited[py * cell + px] = 1;
            queue[qLen++] = px;
            queue[qLen++] = py;
          }
        }
      }
      let head = 0;
      while (head < qLen) {
        const px = queue[head++];
        const py = queue[head++];
        const src = ((y0 + py) * size + (x0 + px)) * 4;
        for (let d = 0; d < 4; d++) {
          const nx = px + (d === 0 ? 1 : d === 1 ? -1 : 0);
          const ny = py + (d === 2 ? 1 : d === 3 ? -1 : 0);
          if (nx < 0 || ny < 0 || nx >= cell || ny >= cell) continue;
          const local = ny * cell + nx;
          if (visited[local]) continue;
          visited[local] = 1;
          const dst = ((y0 + ny) * size + (x0 + nx)) * 4;
          if (rgba[dst + 3] === 0) {
            rgba[dst] = rgba[src];
            rgba[dst + 1] = rgba[src + 1];
            rgba[dst + 2] = rgba[src + 2];
          }
          queue[qLen++] = nx;
          queue[qLen++] = ny;
        }
      }
    }
  }
}

function downsampleBox(rgba: Uint8Array, w: number, h: number): Pixels {
  const nw = Math.max(1, w >> 1);
  const nh = Math.max(1, h >> 1);
  const data = new Uint8Array(nw * nh * 4);
  for (let j = 0; j < nh; j++) {
    const j0 = Math.min(h - 1, j * 2);
    const j1 = Math.min(h - 1, j * 2 + 1);
    for (let i = 0; i < nw; i++) {
      const i0 = Math.min(w - 1, i * 2);
      const i1 = Math.min(w - 1, i * 2 + 1);
      const q0 = (j0 * w + i0) * 4;
      const q1 = (j0 * w + i1) * 4;
      const q2 = (j1 * w + i0) * 4;
      const q3 = (j1 * w + i1) * 4;
      const a0 = rgba[q0 + 3];
      const a1 = rgba[q1 + 3];
      const a2 = rgba[q2 + 3];
      const a3 = rgba[q3 + 3];
      const aSum = a0 + a1 + a2 + a3;
      const o = (j * nw + i) * 4;
      if (aSum > 0) {
        for (let ch = 0; ch < 3; ch++) {
          data[o + ch] = Math.round(
            (rgba[q0 + ch] * a0 + rgba[q1 + ch] * a1 + rgba[q2 + ch] * a2 + rgba[q3 + ch] * a3) / aSum,
          );
        }
      } else {
        for (let ch = 0; ch < 3; ch++) {
          data[o + ch] = Math.round((rgba[q0 + ch] + rgba[q1 + ch] + rgba[q2 + ch] + rgba[q3 + ch]) / 4);
        }
      }
      data[o + 3] = Math.round(aSum / 4);
    }
  }
  return { data, width: nw, height: nh };
}

function applyCoverageFloor(mip: Pixels, curCell: number, targetCoverage: readonly number[]): void {
  const { data, width: nw, height: nh } = mip;
  const cols = nw / curCell;
  const rows = nh / curCell;
  const bins = 256;
  const hist = new Uint32Array(bins);
  const alpha = new Float32Array(nw * nh);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;
  const curCov = coverage(alpha, nw, nh, curCell, ALPHA_CUT);
  const scaleOf = new Float32Array(targetCoverage.length).fill(1);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const target = targetCoverage[k] ?? 0;
      if (target <= 0 || curCov[k] >= target) continue;
      hist.fill(0);
      for (let j = 0; j < curCell; j++) {
        for (let i = 0; i < curCell; i++) {
          const a = alpha[(r * curCell + j) * nw + c * curCell + i];
          hist[Math.min(bins - 1, Math.floor(a * bins))]++;
        }
      }
      const count = Math.max(1, Math.round(target * curCell * curCell));
      let seen = 0;
      let b = bins - 1;
      for (; b > 0; b--) {
        seen += hist[b];
        if (seen >= count) break;
      }
      const at = Math.max(b / bins, 1 / 255);
      scaleOf[k] = Math.min(2.2, Math.max(1, ALPHA_CUT / at));
    }
  }
  for (let j = 0; j < nh; j++) {
    const rowCell = Math.floor(j / curCell) * cols;
    for (let i = 0; i < nw; i++) {
      const idx = j * nw + i;
      const a = alpha[idx] * scaleOf[rowCell + Math.floor(i / curCell)];
      data[idx * 4 + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
}

function bakeKitData(
  key: number,
  cell: number,
  needleLen: number,
  fascicles: 2 | 3 | 5,
  pal: KitPalette,
): BakedKitData {
  const tris = shootTriangles(key, needleLen, fascicles, pal);
  const positions: number[] = [];
  const colors: number[] = [];
  const nearNormals: number[] = [];
  const cards: number[] = [];
  const cardNormals: number[] = [];
  const uvs: number[] = [];
  const size = 2 * cell;

  const shootCenter = new THREE.Vector3();
  let vertCount = 0;
  let maxY = 0.05;
  for (const t of tris) {
    for (const p of t.p) {
      shootCenter.add(p);
      vertCount++;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (vertCount > 0) shootCenter.divideScalar(vertCount);

  const planes = [
    [1, 1, 1],
    [-1, 1, -1],
    [1, -1, -1],
    [-1, -1, 1],
  ].map((n) => {
    const normal = new THREE.Vector3(n[0], n[1], n[2]).normalize();
    const x = new THREE.Vector3().crossVectors(UP, normal).normalize();
    return { normal, x, y: new THREE.Vector3().crossVectors(normal, x), list: [] as BakedTri[] };
  });

  for (const t of tris) {
    for (let i = 0; i < 3; i++) {
      const p = t.p[i];
      const c = t.vcol[i];
      positions.push(p.x, p.y, p.z);
      colors.push(c.r, c.g, c.b);
      const s = p.clone().sub(shootCenter);
      if (s.lengthSq() > 1e-8) s.normalize();
      else s.copy(UP);
      const vn = t.n[i].clone().lerp(s, 0.50).normalize();
      nearNormals.push(vn.x, vn.y, vn.z);
    }
    const normal = new THREE.Vector3()
      .crossVectors(
        new THREE.Vector3().subVectors(t.p[1], t.p[0]),
        new THREE.Vector3().subVectors(t.p[2], t.p[0]),
      )
      .normalize();
    let best = planes[0];
    for (const plane of planes) {
      if (Math.abs(normal.dot(plane.normal)) > Math.abs(normal.dot(best.normal))) best = plane;
    }
    best.list.push(t);
  }

  const bakedPlanes: BakedPlane[] = [];
  for (const [idx, plane] of planes.entries()) {
    const { x, y, normal, list } = plane;
    if (list.length === 0) continue;
    let l = Infinity;
    let r = -Infinity;
    let b = Infinity;
    let h = -Infinity;
    let depth = 0;
    for (const t of list) {
      for (const p of t.p) {
        l = Math.min(l, p.dot(x));
        r = Math.max(r, p.dot(x));
        b = Math.min(b, p.dot(y));
        h = Math.max(h, p.dot(y));
        depth += p.dot(normal);
      }
    }
    depth /= list.length * 3;
    const pad = Math.max(0.008, 0.045 * Math.max(r - l, h - b));
    l -= pad;
    r += pad;
    b -= pad;
    h += pad;
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const centroidDepth = (t: BakedTri) => (t.p[0].dot(normal) + t.p[1].dot(normal) + t.p[2].dot(normal)) / 3;
    list.sort((a, b) => centroidDepth(a) - centroidDepth(b));
    bakedPlanes.push({ col, row, x, y, normal, depth, l, r, b, h, list });
  }

  const data0 = rasterizeAtlas(bakedPlanes, cell, MIP_WIDEN[0]);
  const margin = Math.max(3, Math.round(12 * (cell / 512)));
  for (const plane of bakedPlanes) {
    const { col, row, x, y, normal, depth, l, r, b, h } = plane;
    const strips = 4;
    const bounds: [number, number][] = [];
    for (let j = 0; j <= strips; j++) {
      let left = cell;
      let right = 0;
      const pyStart = Math.max(0, Math.floor(((j - 1) * cell) / strips));
      const pyEnd = Math.min(cell, Math.ceil(((j + 1) * cell) / strips));
      for (let py = pyStart; py < pyEnd; py++) {
        for (let px = 0; px < cell; px++) {
          const idx = ((row * cell + py) * size + (col * cell + px)) * 4 + 3;
          if (data0[idx] > 2) {
            if (px < left) left = px;
            if (px > right) right = px;
          }
        }
      }
      if (left > right) bounds.push([0, 1]);
      else bounds.push([Math.max(0, left - margin) / cell, Math.min(cell, right + margin + 1) / cell]);
    }
    for (let j = 0; j < strips; j++) {
      for (const [k, m] of [
        [j, 0],
        [j, 1],
        [j + 1, 0],
        [j + 1, 0],
        [j, 1],
        [j + 1, 1],
      ] as const) {
        const u = bounds[k][m];
        const w = k / strips;
        const p = new THREE.Vector3()
          .addScaledVector(x, l + u * (r - l))
          .addScaledVector(y, h - w * (h - b))
          .addScaledVector(normal, depth);
        const s = p.clone().sub(shootCenter);
        if (s.lengthSq() > 1e-8) s.normalize();
        else s.copy(UP);
        const outward = normal.dot(s) >= 0 ? normal : normal.clone().negate();
        const cn = outward.clone().lerp(s, 0.80).normalize();
        cards.push(p.x, p.y, p.z);
        cardNormals.push(cn.x, cn.y, cn.z);
        uvs.push((col + u) / 2, 1 - (row + w) / 2);
      }
    }
  }

  bleedAtlasCells(data0, size, cell);
  const mipLevels: Pixels[] = [{ data: data0, width: size, height: size }];
  let level4Cov: number[] = [];
  for (let l = 1; l < MIP_WIDEN.length; l++) {
    const mipCell = cell >> l;
    const supersampled = rasterizeAtlas(bakedPlanes, mipCell * 2, 2 * MIP_WIDEN[l]);
    const mip = downsampleBox(supersampled, mipCell * 4, mipCell * 4);
    bleedAtlasCells(mip.data, mip.width, mipCell);
    mipLevels.push(mip);
    if (l === MIP_WIDEN.length - 1) {
      const a4 = new Float32Array(mip.width * mip.height);
      for (let i = 0; i < a4.length; i++) a4[i] = mip.data[i * 4 + 3] / 255;
      level4Cov = coverage(a4, mip.width, mip.height, mipCell, ALPHA_CUT);
    }
  }
  while (mipLevels[mipLevels.length - 1].width > 1 || mipLevels[mipLevels.length - 1].height > 1) {
    const l = mipLevels.length;
    const prev = mipLevels[l - 1];
    const mip = downsampleBox(prev.data, prev.width, prev.height);
    const mipCell = cell >> l;
    if (mipCell >= 2 && Number.isInteger(mipCell) && mip.width % mipCell === 0 && mip.height % mipCell === 0) {
      applyCoverageFloor(mip, mipCell, level4Cov);
      bleedAtlasCells(mip.data, mip.width, mipCell);
    }
    mipLevels.push(mip);
  }

  const detailedPos = new Float32Array(positions);
  const tempGeom = new THREE.BufferGeometry();
  tempGeom.setAttribute("position", new THREE.BufferAttribute(detailedPos, 3));
  tempGeom.computeBoundingSphere();
  const sphere = tempGeom.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 0.35);

  return {
    detailedPos,
    detailedCol: new Float32Array(colors),
    detailedNorm: new Float32Array(nearNormals),
    midPos: new Float32Array(cards),
    midUv: new Float32Array(uvs),
    midNorm: new Float32Array(cardNormals),
    mipLevels,
    cell,
    diameter: sphere.radius * 2,
    center: [sphere.center.x, sphere.center.y, sphere.center.z],
    height: Math.max(0.15, maxY),
  };
}

// Module-level CPU-only cache (mirrors `atlasMips` in `engine.ts`). Each `createBakedPineShoots`
// allocates and disposes its own GPU `BufferGeometry` & `DataTexture` instances from these CPU buffers.
const kitDataCache = new Map<string, BakedKitData[]>();

function acquireSpeciesKits(sp: TreeSpecies, look: ScanLook, cell: number): BakedKitData[] {
  const fascicles = fascicleSize(look.needlesPerFascicle);
  const needleLen = Math.max(0.06, Math.min(0.22, needleOf(look)));
  const twigHex = (look.twigColor ?? look.upper?.color ?? sp.barkColor).toLowerCase();
  const key = `${cell}|${fascicles}|${Math.round(needleLen * 1000)}|${sp.leafColor.toLowerCase()}|${twigHex}`;
  let kits = kitDataCache.get(key);
  if (!kits) {
    const pal = makePalette(sp, look);
    kits = SHOOT_KEYS.map((k) => bakeKitData(k, cell, needleLen, fascicles, pal));
    kitDataCache.set(key, kits);
  }
  return kits;
}

interface ShootItem {
  speciesSlot: number;
  kit: number;
  matrix: THREE.Matrix4;
  centre: THREE.Vector3;
  localPt: [number, number, number];
  diameter: number;
  cut: number;
  threshold: number;
  light: [number, number, number, number];
  phase: number;
  tintLum: number;
}

interface StemItem {
  matrix: THREE.Matrix4;
  centre: THREE.Vector3;
  localPt: [number, number, number];
  cut: number;
  light: [number, number, number, number];
  phase: number;
  tintLum: number;
}

interface ClumpRecord {
  clumpIdx: number;
  boneIdx: number;
  boneT: number;
  localRoot: THREE.Vector3;
  worldRoot: THREE.Vector3;
  cullSphere: THREE.Sphere;
  sunGen: number;
  stems: StemItem[];
  shoots: ShootItem[];
}

interface TreeRecord {
  index: number;
  speciesIdx: number;
  variantIdx: number;
  x: number;
  y: number;
  z: number;
  yawC: number;
  yawS: number;
  mirror: number;
  across: number;
  crownUp: number;
  stiffness: number;
  seed01: number;
  fit: Fit;
  rig: TreeBoneRig;
  packedRig: Float32Array;
  lightVol: LightVolume;
  windState: SkeletonWindState;
  treeSphere: THREE.Sphere;
  clumps: ClumpRecord[];
  gustVal: number;
  tintR: number;
  tintG: number;
  tintB: number;
}

export interface CreateBakedPineShootsParams {
  species: readonly TreeSpecies[];
  looks: readonly ScanLook[];
  bakedMask: readonly boolean[];
  placements: readonly Placement[];
  grown: readonly GrownTree[];
  variants: readonly Variant[];
  volumes: readonly LightVolume[];
  boneRigs: readonly TreeBoneRig[];
  packedRigs: readonly Float32Array[];
  uSun: THREE.Node<"vec3">;
  uSunTint: THREE.Node<"vec3">;
  uShadeTint: THREE.Node<"vec3">;
  uTime: THREE.Node<"float">;
  uWind: THREE.Node<"vec3">;
  uWeather: THREE.Node<"vec4">;
  air?: (colour: THREE.Node<"vec3">, at: THREE.Node<"vec3">) => THREE.Node<"vec3">;
  sceneFog: boolean;
  options?: BakedPineShootsOptions;
}

function buildKitTexture(kit: BakedKitData): THREE.DataTexture {
  const first = kit.mipLevels[0];
  const map = new THREE.DataTexture(first.data, first.width, first.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.mipmaps = kit.mipLevels as unknown as typeof map.mipmaps;
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = false;
  map.anisotropy = 4;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;
  return map;
}

function buildDetailedGeometry(kit: BakedKitData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(kit.detailedPos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(kit.detailedCol, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(kit.detailedNorm, 3));
  g.computeBoundingSphere();
  return g;
}

function buildMidGeometry(kit: BakedKitData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(kit.midPos, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(kit.midUv, 2));
  g.setAttribute("normal", new THREE.BufferAttribute(kit.midNorm, 3));
  g.computeBoundingSphere();
  return g;
}

/**
 * Create the multi-species baked 3D pine shoot renderer for `engine.ts` (`trees.object`).
 * Supports any subset of the 7 pine tree species alongside oak/broadleaf/spruce/palm neighbors.
 */
export function createBakedPineShoots(params: CreateBakedPineShootsParams): BakedPineShootsSystem {
  const {
    species,
    looks,
    bakedMask,
    placements,
    grown,
    variants,
    volumes,
    boneRigs,
    packedRigs,
    uSun,
    uSunTint,
    uShadeTint,
    uTime,
    uWind,
    uWeather,
    air,
    sceneFog,
    options = {},
  } = params;

  const cell = options.cell ?? DEFAULT_BAKED_CELL;
  const blendStart = options.blendStart ?? DEFAULT_BAKED_BLEND_START;
  const blendWidth = options.blendWidth ?? DEFAULT_BAKED_BLEND_WIDTH;
  const maxNearShoots = Math.max(1, Math.round(options.maxNearShoots ?? DEFAULT_MAX_NEAR_SHOOTS));

  const object = new THREE.Group();
  object.name = "trees-baked-pines";

  const activeSpeciesList: number[] = [];
  const speciesSlotOf = new Map<number, number>();
  for (const p of placements) {
    const spIdx = variants[p.variant].species;
    if (!bakedMask[spIdx] || speciesSlotOf.has(spIdx)) continue;
    speciesSlotOf.set(spIdx, activeSpeciesList.length);
    activeSpeciesList.push(spIdx);
  }

  const speciesData = activeSpeciesList.map((spIdx) => {
    const sp = species[spIdx];
    const look = looks[spIdx];
    const kits = acquireSpeciesKits(sp, look, cell);
    const needleLen = Math.max(0.06, Math.min(0.22, needleOf(look)));
    // Density and scale calibrated relative to Stone pine (0.12 m needles, 0.25 openness).
    const openFactor = clampNum(1.22 - 0.95 * sp.openness, 0.38, 1.0);
    const lenDensity = clampNum(Math.pow(0.12 / needleLen, 0.85), 0.45, 1.50);
    const scaleAdj = clampNum(Math.pow(0.12 / needleLen, 0.25), 0.72, 1.15);
    const threshMul = clampNum(needleLen / 0.12, 0.85, 1.85);
    const pal = makePalette(sp, look);
    return {
      spIdx,
      sp,
      look,
      pal,
      kits,
      openFactor,
      lenDensity,
      scaleAdj,
      threshMul,
      stemCount: 0,
      shootsPerKit: [0, 0, 0] as [number, number, number],
    };
  });

  const temp = new THREE.Object3D();
  const q = new THREE.Quaternion();
  const treesData: TreeRecord[] = [];
  let totalClumps = 0;
  let totalShoots = 0;

  for (const [tIdx, p] of placements.entries()) {
    const spIdx = variants[p.variant].species;
    const speciesSlot = speciesSlotOf.get(spIdx);
    if (speciesSlot === undefined) continue;
    const spInfo = speciesData[speciesSlot];
    const sp = spInfo.sp;
    const tree = grown[p.variant];
    const variant = variants[p.variant];
    const rig = boneRigs[p.variant];
    const packedRig = packedRigs[p.variant];
    const lightVol = volumes[p.variant];
    const c = tree.clumps;

    const fit: Fit = {
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      leanX: p.leanX,
      leanZ: p.leanZ,
      mirror: p.mirror,
      size: p.size,
      grown: tree.size,
    };

    const across = p.size.crownRadius / Math.max(0.01, tree.size.crownRadius);
    const crownUp = (p.size.height - p.size.crownBase) / Math.max(0.01, tree.size.height - tree.size.crownBase);
    const fitSize = Math.sqrt(Math.max(0.01, across * crownUp));
    const yawC = Math.cos(p.yaw);
    const yawS = Math.sin(p.yaw);
    const tintR = Number.isFinite(p.tint[0]) ? p.tint[0] : 1;
    const tintG = Number.isFinite(p.tint[1]) ? p.tint[1] : 1;
    const tintB = Number.isFinite(p.tint[2]) ? p.tint[2] : 1;
    const tintLum = clampNum(0.2126 * tintR + 0.7152 * tintG + 0.0722 * tintB, 0.45, 1.55);

    const clumps: ClumpRecord[] = [];
    const treeBox = new THREE.Box3();

    for (let i = 0; i < c.count; i++) {
      const localRoot = new THREE.Vector3(c.x[i], c.y[i], c.z[i]);
      const worldRootArr = fitToWorld(fit, [localRoot.x, localRoot.y, localRoot.z]);
      const worldRoot = new THREE.Vector3(worldRootArr[0], worldRootArr[1], worldRootArr[2]);
      const radius = c.radius[i] * fitSize;
      const cullSphere = new THREE.Sphere(worldRoot, radius + 1.15);
      treeBox.expandByPoint(worldRoot.clone().addScalar(radius + 1.5));
      treeBox.expandByPoint(worldRoot.clone().addScalar(-(radius + 1.5)));

      // World-space twig axis approximated via normalized step from fitToWorld.
      const tipArr = fitToWorld(fit, [localRoot.x + c.tx[i] * 0.25, localRoot.y + c.ty[i] * 0.25, localRoot.z + c.tz[i] * 0.25]);
      const axis = new THREE.Vector3(tipArr[0] - worldRoot.x, tipArr[1] - worldRoot.y, tipArr[2] - worldRoot.z);
      if (axis.lengthSq() > 1e-8) axis.normalize();
      else axis.set(0, 1, 0);

      const localAxis = new THREE.Vector3(c.tx[i], c.ty[i], c.tz[i]).normalize();
      const localSide = new THREE.Vector3()
        .crossVectors(localAxis, Math.abs(localAxis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP)
        .normalize();
      const localUp = new THREE.Vector3().crossVectors(localAxis, localSide);

      const rand = (n: number) => hash01(i + 313 + variant.seed * 7, n + 79);
      const clumpStems: StemItem[] = [];
      const clumpShoots: ShootItem[] = [];
      const arms = clampNum(Math.round((2.6 + 2.2 * radius) * Math.sqrt(spInfo.openFactor)), 1, 6);

      for (let j = 0; j < arms; j++) {
        const angle = (j / arms + rand(2)) * Math.PI * 2;
        const localDir = localAxis
          .clone()
          .multiplyScalar(0.5)
          .addScaledVector(localSide, Math.cos(angle))
          .addScaledVector(localUp, Math.sin(angle))
          .normalize();
        const spanLocal = c.radius[i] * (0.58 + 0.52 * rand(10 + j));
        const localEnd = localRoot.clone().addScaledVector(localDir, spanLocal);
        const worldEndArr = fitToWorld(fit, [localEnd.x, localEnd.y, localEnd.z]);
        const worldEnd = new THREE.Vector3(worldEndArr[0], worldEndArr[1], worldEndArr[2]);
        const worldDir = worldEnd.clone().sub(worldRoot);
        const worldSpan = Math.max(0.05, worldDir.length());
        worldDir.divideScalar(worldSpan);

        const localMid = localRoot.clone().lerp(localEnd, 0.46);
        const worldMid = worldRoot.clone().lerp(worldEnd, 0.46);
        temp.position.copy(worldMid);
        temp.quaternion.setFromUnitVectors(UP, worldDir);
        const rStick = 0.0024 + radius * 0.0025;
        temp.scale.set(rStick, worldSpan * 0.92, rStick);
        temp.updateMatrix();

        const stemSky = Math.pow(Math.max(0.16, skyAt(lightVol, localMid.x, localMid.y, localMid.z)), 1.15);
        const stemVert = clampNum(((localMid.y - localRoot.y) / Math.max(c.radius[i], 0.22) + 0.85) / 1.7, 0, 1);
        const stemClump = 0.65 * stemVert + 0.35 * (1 - c.depth[i]);
        clumpStems.push({
          matrix: temp.matrix.clone(),
          centre: worldMid,
          localPt: [localMid.x, localMid.y, localMid.z],
          cut: blendStart + blendWidth * rand(251 + j),
          light: [1, stemSky, stemClump, rand(260 + j) - 0.5],
          phase: (rand(261 + j) + tIdx * 0.17) * Math.PI * 2,
          tintLum,
        });
        spInfo.stemCount++;

        const shootCount = clampNum(
          Math.round((2.2 + worldSpan * 5.0) * spInfo.lenDensity * spInfo.openFactor),
          1,
          8,
        );
        for (let k = 0; k < shootCount; k++) {
          const id = j * 71 + k * 7;
          const t = (k + 0.45 + 0.5 * rand(id + 100)) / shootCount;
          const localPt = localRoot.clone().lerp(localEnd, t);
          const worldPt = worldRoot.clone().lerp(worldEnd, t);

          const facing = worldDir
            .clone()
            .multiplyScalar(0.78)
            .addScaledVector(
              new THREE.Vector3(rand(id + 101) - 0.5, rand(id + 111) - 0.5, rand(id + 102) - 0.5),
              1.65,
            )
            .addScaledVector(UP, 0.32 + 0.35 * t);
          if (facing.lengthSq() > 1e-8) facing.normalize();
          else facing.copy(UP);

          temp.position.copy(worldPt);
          temp.quaternion.setFromUnitVectors(UP, facing);
          temp.quaternion.multiply(q.setFromAxisAngle(UP, rand(id + 103) * Math.PI * 2));
          const scale = (0.84 + 0.39 * rand(id + 104)) * spInfo.scaleAdj * clampNum(fitSize, 0.55, 1.65);
          temp.scale.setScalar(scale);
          temp.updateMatrix();

          const kitIdx = Math.floor(rand(id + 105) * spInfo.kits.length) % spInfo.kits.length;
          const kit = spInfo.kits[kitIdx];
          const worldCentre = new THREE.Vector3(kit.center[0], kit.center[1], kit.center[2]).applyMatrix4(temp.matrix);
          const skyVis = Math.pow(Math.max(0.16, skyAt(lightVol, localPt.x, localPt.y, localPt.z)), 1.15);
          const vertClump = clampNum(((localPt.y - localRoot.y) / Math.max(c.radius[i], 0.22) + 0.85) / 1.7, 0, 1);
          const inClump = 0.65 * vertClump + 0.35 * (1 - c.depth[i]);
          const jitter = rand(id + 106) - 0.5;

          clumpShoots.push({
            speciesSlot,
            kit: kitIdx,
            matrix: temp.matrix.clone(),
            centre: worldCentre,
            localPt: [localPt.x, localPt.y, localPt.z],
            diameter: scale * kit.diameter,
            cut: blendStart + blendWidth * rand(id + 108),
            threshold: (108 + 30 * rand(id + 107)) * spInfo.threshMul,
            light: [1, skyVis, inClump, jitter],
            phase: (rand(id + 109) + tIdx * 0.23) * Math.PI * 2,
            tintLum,
          });
          spInfo.shootsPerKit[kitIdx]++;
          totalShoots++;
        }
      }

      clumps.push({
        clumpIdx: i,
        boneIdx: rig.clumpBone[i] ?? 0,
        boneT: rig.clumpT[i] ?? 0,
        localRoot,
        worldRoot,
        cullSphere,
        sunGen: -1,
        stems: clumpStems,
        shoots: clumpShoots,
      });
      totalClumps++;
    }

    const treeSphere = new THREE.Sphere();
    if (!treeBox.isEmpty()) treeBox.getBoundingSphere(treeSphere);
    else treeSphere.set(new THREE.Vector3(p.x, p.y + p.size.height * 0.6, p.z), Math.max(4, p.size.crownRadius * 1.3));

    treesData.push({
      index: tIdx,
      speciesIdx: spIdx,
      variantIdx: p.variant,
      x: p.x,
      y: p.y,
      z: p.z,
      yawC,
      yawS,
      mirror: p.mirror,
      across,
      crownUp,
      stiffness: sp.stiffness,
      seed01: hash01(tIdx + 17, 11),
      fit,
      rig,
      packedRig,
      lightVol,
      windState: createSkeletonWindState(rig.count),
      treeSphere,
      clumps,
      gustVal: 1,
      tintR,
      tintG,
      tintB,
    });
  }

  const MAX_ACTIVE_CLUMPS = Math.max(1, Math.min(2400, totalClumps));
  const clumpPoseData = new Float32Array(MAX_ACTIVE_CLUMPS * 4 * 4);
  const clumpPoseAttr = new THREE.StorageBufferAttribute(clumpPoseData, 4);
  const clumpPoseR = storage(clumpPoseAttr, "vec4", MAX_ACTIVE_CLUMPS * 4).toReadOnly();

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.DataTexture[] = [];
  const meshes: THREE.InstancedMesh[] = [];

  function makeBatch(g: THREE.BufferGeometry, m: THREE.Material, cap: number, name: string): THREE.InstancedMesh {
    const count = Math.max(1, cap);
    g.setAttribute("aShootLight", new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
    g.setAttribute("aShootWind", new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
    const mesh = new THREE.InstancedMesh(g, m, count);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    object.add(mesh);
    geometries.push(g);
    meshes.push(mesh);
    return mesh;
  }

  function applyShootWind(mat: THREE.MeshBasicNodeMaterial, isStick: boolean, kitHeight: number) {
    const aShootWind = attribute<"vec4">("aShootWind", "vec4");
    const slot = uint(aShootWind.x);
    const phase = aShootWind.y;
    const baseIdx = slot.mul(uint(4));
    const row0 = clumpPoseR.element(baseIdx);
    const row1 = clumpPoseR.element(baseIdx.add(uint(1)));
    const row2 = clumpPoseR.element(baseIdx.add(uint(2)));
    const row3 = clumpPoseR.element(baseIdx.add(uint(3)));
    const pBranch = positionLocal.add(row0.xyz).add(rotateVec3DispGpu(positionLocal.sub(row2.xyz), row1.xyz));
    const tipW = isStick
      ? clamp(positionGeometry.y.add(0.5), 0, 1)
      : clamp(positionGeometry.y.div(Math.max(0.15, kitHeight)), 0, 1);
    const windFactor = clamp(max(uWind.z, float(0)).div(8.0), float(0), float(1.6));
    const wDir = normalize(vec3(uWind.x, float(0), uWind.y).add(vec3(1e-4, 0, 0)));
    const perp = vec3(wDir.z.negate(), float(0), wDir.x);
    const gust = clamp(row0.w, float(0.2), float(1.5));
    const bend = wDir.mul(tipW.mul(tipW).mul(0.042).mul(windFactor).mul(windFactor).mul(gust));
    const flutterWave = sin(uTime.mul(5.2).add(phase)).mul(0.65).add(sin(uTime.mul(8.9).add(phase.mul(1.9))).mul(0.35));
    const liftWave = cos(uTime.mul(4.3).add(phase.mul(1.3))).mul(0.45);
    const flutter = perp
      .mul(flutterWave)
      .add(vec3(0, liftWave, 0))
      .mul(tipW.mul(isStick ? 0.0056 : 0.016).mul(windFactor).mul(gust));
    mat.positionNode = pBranch.add(bend).add(flutter);
    return {
      vOmega: varying(row1.xyz, "vBakedOmega"),
      vTint: varying(aShootWind.z, "vBakedTint"),
      vTreeTint: varying(row3.xyz, "vBakedTreeTint"),
    };
  }

  const litFoliage = (
    albedo: THREE.Node<"vec3">,
    vLight: THREE.Node<"vec4">,
    vOmega: THREE.Node<"vec3">,
    vTreeTint: THREE.Node<"vec3">,
    throughTint: THREE.Node<"vec3">,
    isNear: boolean,
  ) => {
    const baseN = normalize(normalWorldGeometry);
    const n = normalize(baseN.add(rotateVec3DispGpu(baseN, vOmega)));
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const sunIn = vLight.x;
    const skyVis = vLight.y;
    const inClump = vLight.z;
    const jitter = vLight.w;
    const ndl = smoothstep(float(-0.22), float(0.78), dot(n, uSun));
    const lit = clamp(ndl.mul(sunIn).mul(mix(float(0.42), float(1.18), inClump)).add(jitter.mul(0.08)), 0, 1);
    const sky = skyVis
      .mul(mix(float(0.54), float(1.12), clamp(n.y.mul(0.5).add(0.5), 0, 1)))
      .mul(mix(float(0.60), float(1.10), inClump));
    const clumpTint = mix(vec3(0.76, 0.82, 0.83), vec3(1.08, 1.04, 0.94), inClump.mul(inClump));
    const wetDark = mix(float(1), float(0.86), uWeather.x);
    const baseWet = albedo.mul(clumpTint).mul(vTreeTint).mul(wetDark);
    const foliageSnow = clamp(smoothstep(float(0.22), float(0.78), n.y).mul(uWeather.y).mul(0.82), 0, 0.88);
    const snowFree = float(1).sub(foliageSnow.mul(0.85));
    const base = mix(baseWet, vec3(0.86, 0.9, 0.96), foliageSnow);
    let col = base.mul(mix(uShadeTint.mul(sky), uSunTint.mul(1.12), lit));
    const back = pow(max(dot(toEye.negate(), uSun), float(0)), float(3.0))
      .mul(sunIn)
      .mul(mix(float(0.35), float(1.0), inClump));
    const behind = max(dot(n, uSun).negate(), float(0)).mul(sunIn).mul(0.42);
    const underDiffuse = smoothstep(float(-0.1), float(0.6), dot(n, uSun).negate()).mul(skyVis).mul(0.18);
    col = col.add(base.mul(throughTint).mul(uSunTint).mul(back.mul(0.55).add(behind).add(underDiffuse)).mul(snowFree));
    const halfV = normalize(uSun.add(toEye));
    const glint = pow(max(dot(n, halfV), float(0)), float(isNear ? 10.0 : 12.0))
      .mul(sunIn)
      .mul(inClump)
      .mul(mix(float(isNear ? 0.14 : 0.08), float(isNear ? 0.24 : 0.15), uWeather.x))
      .mul(snowFree);
    col = col.add(uSunTint.mul(vec3(0.95, 1.0, 0.70)).mul(glint));
    return air ? air(col, positionWorld) : col;
  };

  const speciesBatches = speciesData.map((spInfo) => {
    const sp = spInfo.sp;
    const throughTint = vec3(sp.throughTint[0], sp.throughTint[1], sp.throughTint[2]);
    const stickMat = new THREE.MeshBasicNodeMaterial({ fog: sceneFog });
    materials.push(stickMat);
    const { vOmega: vStickOmega, vTint: vStickTint } = applyShootWind(stickMat, true, 1);
    const woodCol = spInfo.pal.barkCol;
    stickMat.colorNode = Fn(() => {
      const vLight = varying(attribute<"vec4">("aShootLight", "vec4"), "vBakedStickLight");
      const baseN = normalize(normalWorldGeometry);
      const n = normalize(baseN.add(rotateVec3DispGpu(baseN, vStickOmega)));
      const sunIn = vLight.x;
      const skyVis = vLight.y;
      const ndl = smoothstep(float(-0.2), float(0.8), dot(n, uSun)).mul(sunIn);
      const barkSnow = clamp(smoothstep(float(0.30), float(0.82), n.y).mul(uWeather.y).mul(0.78), 0, 0.85);
      const barkBase = mix(
        vec3(woodCol.r, woodCol.g, woodCol.b).mul(vStickTint).mul(mix(float(1), float(0.78), uWeather.x)),
        vec3(0.86, 0.9, 0.96),
        barkSnow,
      );
      const col = barkBase.mul(uShadeTint.mul(skyVis.mul(0.85)).add(uSunTint.mul(ndl.mul(0.95))));
      return air ? air(col, positionWorld) : col;
    })();
    const stickGeom = new THREE.CylinderGeometry(0.46, 1, 1, 5);
    const maxStems = Math.max(1, Math.min(8000, spInfo.stemCount));
    const sticks = makeBatch(stickGeom, stickMat, maxStems, `trees-baked-pine-sticks-${spInfo.spIdx}`);

    const kits = spInfo.kits.map((kit, kitIdx) => {
      const map = buildKitTexture(kit);
      textures.push(map);
      const nearMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
      materials.push(nearMat);
      const { vOmega: vNearOmega, vTreeTint: vNearTreeTint } = applyShootWind(nearMat, false, kit.height);
      nearMat.colorNode = Fn(() => {
        const vCol = varying(attribute<"vec3">("color", "vec3"), "vBakedCol");
        const vLight = varying(attribute<"vec4">("aShootLight", "vec4"), "vBakedLight");
        return vec4(litFoliage(vCol, vLight, vNearOmega, vNearTreeTint, throughTint, true), 1);
      })();
      const maxNear = Math.max(1, Math.min(maxNearShoots, spInfo.shootsPerKit[kitIdx]));
      const near = makeBatch(
        buildDetailedGeometry(kit),
        nearMat,
        maxNear,
        `trees-baked-pine-near-${spInfo.spIdx}-${kitIdx}`,
      );

      const cardMat = new THREE.MeshBasicNodeMaterial({
        side: THREE.DoubleSide,
        alphaToCoverage: true,
        fog: sceneFog,
      });
      materials.push(cardMat);
      const { vOmega: vCardOmega, vTreeTint: vCardTreeTint } = applyShootWind(cardMat, false, kit.height);
      cardMat.colorNode = Fn(() => {
        const coord = uv();
        const tex = texture(map, coord);
        const vLight = varying(attribute<"vec4">("aShootLight", "vec4"), "vBakedCardLight");
        const perPixel = max(fwidth(coord.x), fwidth(coord.y)).mul(2 * kit.cell);
        const crisp = clamp(
          tex.a.sub(CARD_CUT).div(clamp(fwidth(tex.a).mul(0.50), float(0.05), float(0.38))).add(0.5),
          0,
          1,
        );
        const softRim = clamp(tex.a.sub(CARD_CUT).mul(2.4).add(0.5), 0, 1);
        const soft = float(0.30).mul(float(1).sub(smoothstep(float(1.5), float(4.0), perPixel)));
        const cover = mix(crisp, softRim, soft);
        Discard(cover.lessThan(0.10));
        return vec4(litFoliage(tex.rgb, vLight, vCardOmega, vCardTreeTint, throughTint, false), cover);
      })();
      const maxCards = Math.max(1, Math.min(18000, spInfo.shootsPerKit[kitIdx]));
      const cards = makeBatch(
        buildMidGeometry(kit),
        cardMat,
        maxCards,
        `trees-baked-pine-cards-${spInfo.spIdx}-${kitIdx}`,
      );
      return { near, cards };
    });

    return { sticks, kits };
  });

  const pv = new THREE.Matrix4();
  const prevPv = new THREE.Matrix4().makeScale(0, 0, 0);
  const frustum = new THREE.Frustum();
  const lastSun = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  let prevFocal = 0;
  let sunGen = 0;
  let windWasActive = false;

  const activeClumps: { treeObj: TreeRecord; clump: ClumpRecord; slot: number }[] = [];
  const activeTrees: TreeRecord[] = [];
  const nearCandidates: { shoot: ShootItem; slot: number; projPx: number }[] = [];

  function emitMesh(mesh: THREE.InstancedMesh, item: StemItem | ShootItem, slot: number): void {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    const idx = mesh.count++;
    mesh.setMatrixAt(idx, item.matrix);
    (mesh.geometry.attributes.aShootLight as THREE.InstancedBufferAttribute).setXYZW(
      idx,
      item.light[0],
      item.light[1],
      item.light[2],
      item.light[3],
    );
    (mesh.geometry.attributes.aShootWind as THREE.InstancedBufferAttribute).setXYZW(
      idx,
      slot,
      item.phase,
      item.tintLum,
      0,
    );
  }

  function refreshClumpSun(treeObj: TreeRecord, cl: ClumpRecord, sx: number, sy: number, sz: number): void {
    const { dir, perMetre } = dirToFit(treeObj.fit, [sx, sy, sz]);
    const vol = treeObj.lightVol;
    const ds = 0.65 * perMetre;
    const dx = dir[0] * ds;
    const dy = dir[1] * ds;
    const dz = dir[2] * ds;
    const raySun = (pt: [number, number, number]) => {
      let tau = 0;
      for (let s = 0; s < 8; s++) {
        const w = s + 0.35;
        tau += sigmaAt(vol, pt[0] + dx * w, pt[1] + dy * w, pt[2] + dz * w) * 0.65;
      }
      return Math.exp(-tau * 1.10);
    };
    for (const stem of cl.stems) stem.light[0] = raySun(stem.localPt);
    for (const sh of cl.shoots) sh.light[0] = raySun(sh.localPt);
    cl.sunGen = sunGen;
  }

  function update(
    camera: THREE.PerspectiveCamera,
    bufferHeight: number,
    env: {
      timeS: number;
      dtStep: number;
      wind: THREE.Vector3;
      windPhase: number;
      sun: THREE.Vector3;
    },
  ): void {
    const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.max(1e-4, camera.zoom);
    const focal = (0.5 * bufferHeight) / Math.max(1e-4, halfFov);
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    const sunDir = env.sun.clone().normalize();
    const sunMoved =
      !Number.isFinite(lastSun.x) ||
      Math.abs(sunDir.x - lastSun.x) + Math.abs(sunDir.y - lastSun.y) + Math.abs(sunDir.z - lastSun.z) > 1e-3;
    if (sunMoved) {
      lastSun.copy(sunDir);
      sunGen++;
    }

    const camDirty = !pv.equals(prevPv) || prevFocal !== focal || sunMoved;
    if (camDirty) {
      prevPv.copy(pv);
      prevFocal = focal;
      frustum.setFromProjectionMatrix(pv, THREE.WebGPUCoordinateSystem);

      activeClumps.length = 0;
      activeTrees.length = 0;
      nearCandidates.length = 0;
      for (const sb of speciesBatches) {
        sb.sticks.count = 0;
        for (const k of sb.kits) k.near.count = k.cards.count = 0;
      }

      const eye = camera.position;
      const maxSpan = blendStart + blendWidth;
      for (const t of treesData) {
        const treeDist = Math.max(0, t.treeSphere.center.distanceTo(eye) - t.treeSphere.radius);
        if (treeDist * halfFov >= maxSpan || !frustum.intersectsSphere(t.treeSphere)) continue;
        let treeSeen = false;
        for (const cl of t.clumps) {
          const clDist = Math.max(0, cl.worldRoot.distanceTo(eye) - cl.cullSphere.radius);
          if (clDist * halfFov >= maxSpan || !frustum.intersectsSphere(cl.cullSphere)) continue;
          if (activeClumps.length >= MAX_ACTIVE_CLUMPS) break;
          if (!treeSeen) {
            activeTrees.push(t);
            treeSeen = true;
          }
          if (cl.sunGen !== sunGen) refreshClumpSun(t, cl, sunDir.x, sunDir.y, sunDir.z);

          const slot = activeClumps.length;
          activeClumps.push({ treeObj: t, clump: cl, slot });
          const row2 = slot * 16 + 8;
          clumpPoseData[row2] = cl.worldRoot.x;
          clumpPoseData[row2 + 1] = cl.worldRoot.y;
          clumpPoseData[row2 + 2] = cl.worldRoot.z;
          clumpPoseData[row2 + 3] = 0;
          clumpPoseData[row2 + 4] = t.tintR;
          clumpPoseData[row2 + 5] = t.tintG;
          clumpPoseData[row2 + 6] = t.tintB;
          clumpPoseData[row2 + 7] = 1;

          const sb = speciesBatches[speciesSlotOf.get(t.speciesIdx)!];
          for (const stem of cl.stems) {
            if (stem.centre.distanceTo(eye) * halfFov < stem.cut) {
              emitMesh(sb.sticks, stem, slot);
            }
          }
          for (const s of cl.shoots) {
            const distance = Math.max(0.01, s.centre.distanceTo(eye));
            if (distance * halfFov >= s.cut) continue;
            const projPx = (s.diameter * focal) / distance;
            if (projPx > s.threshold) nearCandidates.push({ shoot: s, slot, projPx });
            else emitMesh(sb.kits[s.kit].cards, s, slot);
          }
        }
      }

      if (nearCandidates.length > maxNearShoots) {
        nearCandidates.sort((a, b) => b.projPx - a.projPx);
      }
      let nearUsed = 0;
      for (const cand of nearCandidates) {
        const b = speciesBatches[cand.shoot.speciesSlot].kits[cand.shoot.kit];
        if (nearUsed < maxNearShoots && b.near.count < b.near.instanceMatrix.count) {
          emitMesh(b.near, cand.shoot, cand.slot);
          nearUsed++;
        } else {
          emitMesh(b.cards, cand.shoot, cand.slot);
        }
      }

      for (const sb of speciesBatches) {
        const list = [sb.sticks, ...sb.kits.flatMap((k) => [k.near, k.cards])];
        for (const mesh of list) {
          mesh.visible = mesh.count > 0;
          if (mesh.count > 0) {
            mesh.instanceMatrix.needsUpdate = true;
            mesh.geometry.attributes.aShootLight.needsUpdate = true;
            mesh.geometry.attributes.aShootWind.needsUpdate = true;
          }
        }
      }
      clumpPoseAttr.needsUpdate = true;
    }

    const wind = env.wind;
    const windSpd = Math.max(0, wind.z);
    const wLen = Math.hypot(wind.x, wind.y) || 1;
    const wx = wind.x / wLen;
    const wz = wind.y / wLen;

    if (windSpd > 0 || windWasActive || (camDirty && windSpd > 0)) {
      for (const t of activeTrees) {
        const ws = t.windState;
        if (windSpd === 0) {
          ws.thetaX.fill(0);
          ws.thetaZ.fill(0);
          ws.velX.fill(0);
          ws.velZ.fill(0);
          ws.cumThetaX.fill(0);
          ws.cumThetaZ.fill(0);
          ws.cumOmegaX.fill(0);
          ws.cumOmegaY.fill(0);
          ws.cumOmegaZ.fill(0);
          ws.tailDispX.fill(0);
          ws.tailDispY.fill(0);
          ws.tailDispZ.fill(0);
          ws.headDispX.fill(0);
          ws.headDispY.fill(0);
          ws.headDispZ.fill(0);
          t.gustVal = 1;
        } else {
          const varWX = wx * t.yawC - wz * t.yawS;
          const varWZ = wz * t.yawC + wx * t.yawS;
          const gustTheta = evalWorldGustPhaseCpu(t.x, t.z, wx, wz, env.windPhase);
          t.gustVal = clampNum(0.55 + evalGustEnvelopeCpu(gustTheta, t.seed01) * 0.45, 0.2, 1.5);
          stepTreeSkeletonCpu(ws, t.packedRig, {
            windDirX: varWX,
            windDirZ: varWZ,
            windSpeed: windSpd,
            gustTheta,
            retention: 1,
            stiffness: t.stiffness,
            dt: env.dtStep,
          });
        }
      }
      for (const { treeObj, clump, slot } of activeClumps) {
        const base = slot * 16;
        if (windSpd === 0) {
          for (let k = 0; k < 8; k++) clumpPoseData[base + k] = 0;
          clumpPoseData[base + 3] = 1;
          continue;
        }
        const ws = treeObj.windState;
        const rig = treeObj.rig;
        const bIdx = clump.boneIdx;
        const bT = clump.boneT;
        const lr = clump.localRoot;
        const [dx, dy, dz] = evalBoneSkinnedDispCpu(ws, rig, lr.x, lr.y, lr.z, bIdx, bT);
        const p = rig.parent[bIdx] ?? -1;
        const pOx = p >= 0 ? ws.cumOmegaX[p] : 0;
        const pOy = p >= 0 ? ws.cumOmegaY[p] : 0;
        const pOz = p >= 0 ? ws.cumOmegaZ[p] : 0;
        const ox = pOx + (ws.cumOmegaX[bIdx] - pOx) * bT;
        const oy = pOy + (ws.cumOmegaY[bIdx] - pOy) * bT;
        const oz = pOz + (ws.cumOmegaZ[bIdx] - pOz) * bT;

        const { yawC, yawS, mirror, across, crownUp } = treeObj;
        const lx = dx * mirror * across;
        const lz = dz * across;
        clumpPoseData[base] = lx * yawC + lz * yawS;
        clumpPoseData[base + 1] = dy * crownUp;
        clumpPoseData[base + 2] = lz * yawC - lx * yawS;
        clumpPoseData[base + 3] = treeObj.gustVal;

        const oxm = ox;
        const oym = oy * mirror;
        const ozm = oz * mirror;
        clumpPoseData[base + 4] = oxm * yawC + ozm * yawS;
        clumpPoseData[base + 5] = oym;
        clumpPoseData[base + 6] = ozm * yawC - oxm * yawS;
        clumpPoseData[base + 7] = 0;
      }
      clumpPoseAttr.needsUpdate = true;
      windWasActive = windSpd > 0;
    }
  }

  function stats(): BakedPineShootsStats {
    if (!object.visible) {
      return {
        trees: treesData.length,
        activeTrees: 0,
        activeClumps: 0,
        shoots: totalShoots,
        near: 0,
        cards: 0,
        triangles: 0,
        drawCalls: 0,
      };
    }
    let drawCalls = 0;
    let nearCount = 0;
    let cardsVerts = 0;
    let triangles = 0;
    for (const sb of speciesBatches) {
      if (sb.sticks.count > 0) drawCalls++;
      for (const k of sb.kits) {
        if (k.near.count > 0) {
          drawCalls++;
          nearCount += k.near.count;
        }
        if (k.cards.count > 0) {
          drawCalls++;
          cardsVerts += k.cards.count * 4;
        }
      }
    }
    for (const m of meshes) {
      triangles += (m.count * (m.geometry.index?.count ?? m.geometry.attributes.position.count)) / 3;
    }
    return {
      trees: treesData.length,
      activeTrees: activeTrees.length,
      activeClumps: activeClumps.length,
      shoots: totalShoots,
      near: nearCount,
      cards: cardsVerts,
      triangles,
      drawCalls,
    };
  }

  function dispose(): void {
    clumpPoseAttr.dispose();
    for (const m of meshes) m.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  }

  return { object, update, stats, dispose };
}
