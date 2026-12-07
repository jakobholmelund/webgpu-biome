// Reference-photo & WebGPU render measurement + automated species calibration.
// Pure arithmetic on RGBA8 `Pixels` + species/scan schemas (zero DOM, zero `node:*`, zero `three`)
// so the Node CLI, unit tests, browser lab, and Botanical Studio MCP server all share one scorer.

import { type Pixels } from "./mips.ts";
import { type ScanLook, checkScanLook } from "./scans.ts";
import { type TreeSpecies, checkSpecies } from "./species.ts";
import { crownProfile } from "./tree.ts";

/** Four standard 4-view gallery reference captures (`lab/views.ts` `REF_VIEWS`). */
export interface ReferenceViewPixels {
  tee?: Pixels;
  fairway60?: Pixels;
  under?: Pixels;
  foot?: Pixels;
}

/** Quantitative structural, porosity, and chromatic profile extracted from a 4-view set. */
export interface ReferenceProfile {
  /** Primary macro view used for crown proportions (`fairway60` preferred, `tee` fallback). */
  macroView: "fairway60" | "tee";
  /** Crown maximum half-width / tree height (`crownRadius / height`). */
  rOverH: number;
  /** Crown lowest foliage height / tree height (`crownBase / height`). */
  baseOverH: number;
  /** Height within crown where crown is widest (`0` base .. `1` top). */
  crownPeak: number;
  /** Lamé superellipse exponent fitted to upper crown silhouette (`0.8..5.0`). */
  crownRound: number;
  /** Fraction of sky pixels visible inside the row-wise outer crown span (`0..1`). */
  skyPorosity: number;
  /** Mean interior sky-gap chord width divided by max crown width (`0..1`). */
  meanGapSpanNorm: number;
  /** Trunk radius / tree height measured on the lower bole (`0.005..0.15`). */
  trunkGirthOverH: number;
  /** Absolute trunk lean angle from vertical in degrees (`0..35`). */
  trunkLeanDeg: number;
  /** Estimated lowest major fork height / tree height when visible in `tee`/`under`, else `null`. */
  lowForkOverH: number | null;
  /** Share of upper/outer tree silhouette pixels that are dark bare wood outside the leaf hull (`0..1`). */
  perimeterWireShare: number;
  /** P85 sunlit leaf luminance divided by P15 shaded leaf luminance inside the crown (`>= 1`). */
  canopyContrastRatio: number;
  /** Ground cast-shadow contrast ratio (sunlit turf lum / shadowed turf lum, `>= 1`). */
  groundShadowContrast: number;
  /** Representative sunlit foliage colour (`#rrggbb` sRGB). */
  foliageSunHex: string;
  /** Representative shaded interior foliage colour (`#rrggbb` sRGB). */
  foliageShadeHex: string;
  /** Representative lower bark colour (`#rrggbb` sRGB). */
  lowerBarkHex: string;
  /** Representative upper limb/trunk bark colour (`#rrggbb` sRGB). */
  upperBarkHex: string;
  /** Diagnostic summary of which views contributed. */
  viewsUsed: string[];
}

export interface ProfileComparison {
  /** Overall similarity score in `[0, 1]` (higher = closer match). */
  score: number;
  deltas: {
    rOverH: number;
    baseOverH: number;
    skyPorosity: number;
    trunkGirthOverH: number;
    trunkLeanDeg: number;
    perimeterWireShare: number;
    canopyContrastRatio: number;
    groundShadowContrast: number;
    foliageHueDelta: number;
    lowerBarkLumaDelta: number;
  };
  issues: string[];
}

export interface CalibrationBounds {
  heightRange?: [number, number];
  crownRatio?: [number, number];
  baseRatio?: [number, number];
  allowForkShare?: boolean;
  allowZigzagRun?: boolean;
  maxWeep?: number;
  needleRangeCm?: [number, number];
}

export interface CalibrationSuggestion {
  speciesPatch: Partial<TreeSpecies>;
  scanLookPatch: Partial<ScanLook>;
  notes: string[];
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => clamp(v, 0, 1);

function rgbToHex(r: number, g: number, b: number): string {
  const byte = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [90, 110, 60];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lumOf(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function hsvOf(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const mx = Math.max(rn, gn, bn);
  const mn = Math.min(rn, gn, bn);
  const d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (mx === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h, s: mx > 1e-6 ? d / mx : 0, v: mx };
}

function medianNum(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((p, q) => p - q);
  return a[a.length >> 1];
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[idx];
}

/** Downsample an RGBA image cleanly to target width <= maxW for fast deterministic analysis. */
export function resizePixels(px: Pixels, maxW = 240): Pixels {
  if (px.width <= maxW) return px;
  const scale = maxW / px.width;
  const w = Math.max(32, Math.round(px.width * scale));
  const h = Math.max(32, Math.round(px.height * scale));
  const data = new Uint8Array(w * h * 4);
  const sx = px.width / w;
  const sy = px.height / h;
  for (let y = 0; y < h; y++) {
    const srcY = Math.min(px.height - 1, Math.floor((y + 0.5) * sy));
    for (let x = 0; x < w; x++) {
      const srcX = Math.min(px.width - 1, Math.floor((x + 0.5) * sx));
      const si = (srcY * px.width + srcX) * 4;
      const di = (y * w + x) * 4;
      data[di] = px.data[si];
      data[di + 1] = px.data[si + 1];
      data[di + 2] = px.data[si + 2];
      data[di + 3] = px.data[si + 3];
    }
  }
  return { data, width: w, height: h };
}

interface MacroMetrics {
  rOverH: number;
  baseOverH: number;
  crownPeak: number;
  crownRound: number;
  skyPorosity: number;
  meanGapSpanNorm: number;
  trunkGirthOverH: number;
  trunkLeanDeg: number;
  lowForkOverH: number | null;
  perimeterWireShare: number;
  canopyContrastRatio: number;
  groundShadowContrast: number;
  foliageSunHex: string;
  foliageShadeHex: string;
  barkMidHex: string;
}

/**
 * Segment and measure a macro landscape view (`60m` or `tee`):
 * isolates the central subject tree above/across any horizon treeline and computes crown shape,
 * internal sky porosity, bare outer twigs ("perimeter wire"), trunk girth/lean, and leaf/ground contrast.
 */
export function measureMacroView(raw: Pixels): MacroMetrics {
  const px = resizePixels(raw, 256);
  const { width: W, height: H, data } = px;

  // 1. Estimate row-wise background sky RGB from outer left/right sky strips (top 42% of frame).
  const skyR = new Float32Array(H);
  const skyG = new Float32Array(H);
  const skyB = new Float32Array(H);
  const edgeCols = Math.max(4, Math.floor(W * 0.08));
  const rowSkySamples: { y: number; r: number; g: number; b: number }[] = [];
  for (let y = 0; y < Math.floor(H * 0.78); y++) {
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (let x = 0; x < edgeCols; x++) {
      for (const cx of [x, W - 1 - x]) {
        const i = (y * W + cx) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Bright bluish or overcast-pale sky pixel, not dark foliage/ground.
        if (lumOf(r, g, b) > 0.34 && b >= g * 0.88 && b >= r * 0.82) {
          rs.push(r);
          gs.push(g);
          bs.push(b);
        }
      }
    }
    if (rs.length >= edgeCols) {
      rowSkySamples.push({ y, r: medianNum(rs), g: medianNum(gs), b: medianNum(bs) });
    }
  }
  const lastSky = rowSkySamples.length > 0 ? rowSkySamples[rowSkySamples.length - 1] : { y: Math.floor(H * 0.65), r: 195, g: 215, b: 230 };
  const firstSky = rowSkySamples.length > 0 ? rowSkySamples[0] : { y: 0, r: 105, g: 155, b: 215 };
  for (let y = 0; y < H; y++) {
    const hit = rowSkySamples.find((s) => s.y === y);
    if (hit) {
      skyR[y] = hit.r;
      skyG[y] = hit.g;
      skyB[y] = hit.b;
    } else {
      const f = clamp01(y / Math.max(1, lastSky.y));
      skyR[y] = firstSky.r + (lastSky.r - firstSky.r) * f;
      skyG[y] = firstSky.g + (lastSky.g - firstSky.g) * f;
      skyB[y] = firstSky.b + (lastSky.b - firstSky.b) * f;
    }
  }

  // 2. Locate horizon row from outer borders & turf baseline color from bottom rows.
  let horizonY = Math.round(H * 0.64);
  for (let y = Math.floor(H * 0.32); y < Math.floor(H * 0.85); y++) {
    let darkOrGreen = 0;
    let total = 0;
    for (let x = 0; x < edgeCols; x++) {
      for (const cx of [x, W - 1 - x]) {
        const i = (y * W + cx) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const l = lumOf(r, g, b);
        const isGroundOrFoliage = (g > b * 1.03 && g >= r * 0.84) || (r > b * 1.12 && l < 0.55) || l < 0.30;
        if (isGroundOrFoliage) darkOrGreen++;
        total++;
      }
    }
    if (darkOrGreen >= total * 0.65) {
      horizonY = y;
      break;
    }
  }

  const turfRs: number[] = [];
  const turfGs: number[] = [];
  const turfBs: number[] = [];
  const turfLums: number[] = [];
  for (let y = Math.min(H - 1, Math.max(horizonY + 4, Math.floor(H * 0.78))); y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Sample outer strips primarily to avoid the central trunk/shadow.
      if (x > W * 0.22 && x < W * 0.78 && y < H * 0.92) continue;
      const i = (y * W + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (g > b * 1.04) {
        turfRs.push(r);
        turfGs.push(g);
        turfBs.push(b);
        turfLums.push(lumOf(r, g, b));
      }
    }
  }
  const turfR = turfRs.length ? medianNum(turfRs) : 95;
  const turfG = turfGs.length ? medianNum(turfGs) : 135;
  const turfB = turfBs.length ? medianNum(turfBs) : 65;
  const turfLum = lumOf(turfR, turfG, turfB);

  // Ground cast-shadow contrast across the turf belt around the tree base.
  const beltLums: number[] = [];
  for (let y = Math.min(H - 1, horizonY + 2); y < Math.floor(H * 0.94); y++) {
    for (let x = Math.floor(W * 0.12); x < Math.floor(W * 0.88); x++) {
      const i = (y * W + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (g >= r * 0.86 && g > b * 1.02) beltLums.push(lumOf(r, g, b));
    }
  }
  beltLums.sort((a, b) => a - b);
  const shadowFloor = Math.max(0.04, quantile(beltLums, 0.08));
  const sunlitTurf = Math.max(shadowFloor, quantile(beltLums, 0.85));
  const groundShadowContrast = clamp(sunlitTurf / shadowFloor, 1, 8);

  // 3. Classify pixels: 0 = sky, 1 = foliage, 2 = wood, 3 = turf/ground.
  const cls = new Uint8Array(W * H);
  const skyMask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const sr = skyR[y];
    const sg = skyG[y];
    const sb = skyB[y];
    const sLum = lumOf(sr, sg, sb);
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const i = idx * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = lumOf(r, g, b);
      const skyDist = Math.hypot(r - sr, g - sg, b - sb);
      const bluishOrBrightSky = (skyDist < 42 && l > 0.34) || (y < horizonY && b >= g * 0.92 && b >= r * 0.88 && l > sLum * 0.72);
      if (bluishOrBrightSky && !(g > r + 14 && g > b + 12)) {
        cls[idx] = 0;
        skyMask[idx] = 1;
        continue;
      }
      if (y >= horizonY) {
        const turfDist = Math.hypot(r - turfR, g - turfG, b - turfB);
        const gOverR = g / Math.max(1, r);
        const turfGOverR = turfG / Math.max(1, turfR);
        const sameTurfHue = Math.abs(gOverR - turfGOverR) < 0.18 && g > b * 1.12;
        const looksSunlitTurf = turfDist < 32 || (sameTurfHue && l >= turfLum * 0.72);
        const looksShadedTurf = sameTurfHue && Math.abs(x - W * 0.5) > W * 0.035 && l >= turfLum * 0.25 && turfDist < 95;
        if (looksSunlitTurf || looksShadedTurf) {
          cls[idx] = 3;
          continue;
        }
      }
      const isSunFoliage = g > r * 0.88 && g > b * 1.04 && l < 0.76;
      const isShadeFoliage = g > r * 1.05 && g >= b * 0.80 && l > 0.025 && l < 0.58;
      const isConiferDark = g >= r * 1.02 && g >= b * 0.88 && l >= 0.02 && l < 0.24;
      cls[idx] = isSunFoliage || isShadeFoliage || isConiferDark ? 1 : 2;
    }
  }

  // 4. Isolate the primary centered subject component above horizon to reject background horizon trees at image sides.
  const subject = new Uint8Array(W * H);
  const visited = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  const xMinCore = Math.floor(W * 0.28);
  const xMaxCore = Math.ceil(W * 0.72);
  const ySeedMax = Math.max(4, horizonY - 2);
  for (let y = 0; y < ySeedMax; y++) {
    for (let x = xMinCore; x < xMaxCore; x++) {
      const start = y * W + x;
      if (visited[start] || (cls[start] !== 1 && cls[start] !== 2)) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      const comp: number[] = [];
      let touchSideAtHorizon = false;
      let minY = H;
      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        const cy = Math.floor(cur / W);
        const cx = cur - cy * W;
        if (cy < minY) minY = cy;
        if ((cx <= 1 || cx >= W - 2) && cy >= horizonY - Math.round(H * 0.08)) touchSideAtHorizon = true;
        // 8-connected within gap 2 so sparse pine tufts / lacy crowns connect as one tree.
        for (let dy = -2; dy <= 2; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= Math.min(H, horizonY + Math.round(H * 0.22))) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= W) continue;
            const ni = ny * W + nx;
            if (visited[ni] || (cls[ni] !== 1 && cls[ni] !== 2)) continue;
            // Don't flood along low horizon grass/treeline out to the side margins.
            if (ny >= horizonY - Math.round(H * 0.11) && Math.abs(nx - W * 0.5) > W * 0.34) continue;
            visited[ni] = 1;
            queue[tail++] = ni;
          }
        }
      }
      // Keep main subject tree components (exclude tiny horizon edge bushes).
      if (comp.length >= 24 && (!touchSideAtHorizon || minY < horizonY * 0.65)) {
        for (const p of comp) subject[p] = 1;
      }
    }
  }

  // Fallback if everything fell on or below horizon: scan center column column-band.
  let subjCount = 0;
  for (let i = 0; i < subject.length; i++) subjCount += subject[i];
  if (subjCount < 30) {
    for (let y = 0; y < Math.floor(H * 0.9); y++) {
      for (let x = Math.floor(W * 0.15); x < Math.ceil(W * 0.85); x++) {
        const idx = y * W + x;
        if (cls[idx] === 1 || cls[idx] === 2) subject[idx] = 1;
      }
    }
  }

  // Find tree top and foot along the trunk column below crown.
  let topY = H - 1;
  let maxRowY = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (subject[y * W + x]) {
        if (y < topY) topY = y;
        if (y > maxRowY) maxRowY = y;
      }
    }
  }

  // Trace lower trunk column down below horizonY to get accurate footY, trunk lean, and trunk girth.
  const rowTrunkCx: number[] = [];
  const rowTrunkHalfW: number[] = [];
  const rowTrunkY: number[] = [];
  let footY = Math.max(topY + 10, Math.min(H - 2, Math.max(horizonY + 2, maxRowY)));
  const xCenterMin = Math.floor(W * 0.34);
  const xCenterMax = Math.ceil(W * 0.66);
  const scanStartY = Math.max(topY + 4, horizonY - Math.round(H * 0.08));
  const scanEndY = Math.min(H - 2, Math.floor(H * 0.92));
  for (let y = scanStartY; y <= scanEndY; y++) {
    let bestRunLen = 0;
    let bestRunMid = W * 0.5;
    let runStart = -1;
    for (let x = xCenterMin; x <= xCenterMax; x++) {
      const idx = y * W + x;
      const i = idx * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = lumOf(r, g, b);
      const chromaDiff = Math.max(Math.abs(r - g), Math.abs(g - b));
      const darkBarkBelow = y >= horizonY ? g <= r * 1.05 || (l < 0.16 && g <= r * 1.12) : l < 0.45 && chromaDiff < 26;
      const isBarkLike =
        !skyMask[idx] &&
        cls[idx] !== 3 &&
        l < 0.72 &&
        (cls[idx] === 2 || subject[idx] || (darkBarkBelow && (l < 0.45 && chromaDiff < 26 || (l < 0.25 && g <= r * 1.15))));
      if (isBarkLike) {
        if (runStart < 0) runStart = x;
      } else if (runStart >= 0) {
        const len = x - runStart;
        if (len >= bestRunLen && len < W * 0.14) {
          bestRunLen = len;
          bestRunMid = (runStart + x - 1) * 0.5;
        }
        runStart = -1;
      }
    }
    if (bestRunLen >= 1 && bestRunLen < W * 0.14) {
      rowTrunkY.push(y);
      rowTrunkCx.push(bestRunMid);
      rowTrunkHalfW.push(bestRunLen * 0.5);
      footY = Math.max(footY, y);
    }
  }
  if (topY < horizonY) {
    footY = Math.min(footY, Math.min(Math.floor(H * 0.9), horizonY + Math.round(H * 0.16)));
  }

  const treePxH = Math.max(16, footY - topY);

  // Measure crown row widths (foliage/crown rows, ignoring solitary thin central trunk below crown).
  const rowLeft = new Int32Array(H).fill(W);
  const rowRight = new Int32Array(H).fill(-1);
  const rowSpanW = new Float32Array(H);
  const rowFoliageCount = new Int32Array(H);
  const upperBandEnd = Math.max(topY + 4, horizonY - Math.round(H * 0.14));
  let upperHalfW = 0;
  for (let y = topY; y < upperBandEnd; y++) {
    let l = W;
    let r = -1;
    let fol = 0;
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!subject[idx]) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (cls[idx] === 1) fol++;
    }
    if (r >= l && fol >= 2) upperHalfW = Math.max(upperHalfW, (r - l + 1) * 0.5);
  }
  let widestRow = topY;
  let maxHalfW = 0;
  for (let y = topY; y <= footY; y++) {
    let l = W;
    let r = -1;
    let fol = 0;
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!subject[idx]) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (cls[idx] === 1) fol++;
    }
    rowLeft[y] = l;
    rowRight[y] = r;
    rowFoliageCount[y] = fol;
    if (r >= l && fol >= 2) {
      const hw = (r - l + 1) * 0.5;
      const treelineBleed = y >= upperBandEnd && (l <= 4 || r >= W - 5) && upperHalfW > 4 && hw > upperHalfW * 1.22;
      if (treelineBleed) {
        rowLeft[y] = Math.max(0, Math.round(W * 0.5 - upperHalfW * 1.08));
        rowRight[y] = Math.min(W - 1, Math.round(W * 0.5 + upperHalfW * 1.08));
        rowSpanW[y] = Math.min(hw, upperHalfW * 1.08);
      } else {
        rowSpanW[y] = hw;
        const prevSpan = rowSpanW[Math.max(topY, y - 5)];
        const nearHorizonJump = y >= horizonY - Math.round(H * 0.1) && prevSpan > 1 && hw > 1.35 * prevSpan;
        if (!nearHorizonJump && hw > maxHalfW) {
          maxHalfW = hw;
          widestRow = y;
        }
      }
    }
  }

  // Crown base row: lowest row with significant foliage (> 14% of maxHalfW * 2 or >= 3 foliage pixels).
  let crownBottomY = widestRow;
  const minFolPx = Math.max(3, Math.round(maxHalfW * 0.2));
  for (let y = footY - 1; y >= topY; y--) {
    if (rowFoliageCount[y] >= minFolPx || rowSpanW[y] > maxHalfW * 0.35) {
      crownBottomY = y;
      break;
    }
  }
  if (crownBottomY <= topY + 4) crownBottomY = Math.min(footY - 2, topY + Math.round(treePxH * 0.75));

  const rOverH = clamp(maxHalfW / treePxH, 0.06, 1.3);
  const baseOverH = clamp((footY - crownBottomY) / treePxH, 0.0, 0.75);
  const crownDepthPx = Math.max(6, crownBottomY - topY);
  const crownPeak = clamp((crownBottomY - widestRow) / crownDepthPx, 0.08, 0.88);

  // Fit Superellipse `crownRound` to upper half of crown width profile vs height `u`.
  let bestRound = 2.0;
  let bestErr = Infinity;
  for (const cand of [1.1, 1.4, 1.8, 2.2, 2.8, 3.6, 4.6]) {
    let err = 0;
    let n = 0;
    for (const u of [0.35, 0.5, 0.65, 0.8]) {
      const py = Math.round(widestRow - u * (widestRow - topY));
      if (py >= topY && py <= widestRow && maxHalfW > 1) {
        const obs = clamp01(rowSpanW[py] / maxHalfW);
        const pred = crownProfile("hemispherical", crownPeak + u * (1 - crownPeak), { crownPeak, crownRound: cand });
        err += Math.abs(obs - pred);
        n++;
      }
    }
    if (n > 0 && err / n < bestErr) {
      bestErr = err / n;
      bestRound = cand;
    }
  }

  // Sky porosity & gap chord size inside crown envelope [topY .. crownBottomY].
  let spanPixels = 0;
  let skyGapPixels = 0;
  let gapRuns = 0;
  let gapLenSum = 0;
  const folLums: number[] = [];
  const sunRgbs: [number, number, number][] = [];
  const shadeRgbs: [number, number, number][] = [];
  let woodPerimeter = 0;
  let crownFgTotal = 0;

  for (let y = topY; y <= crownBottomY; y++) {
    const l = rowLeft[y];
    const r = rowRight[y];
    if (r <= l + 3) continue;
    const widthHere = r - l + 1;
    let inGap = false;
    let gapLen = 0;
    let leafL = r;
    let leafR = l;
    for (let x = l; x <= r; x++) {
      if (subject[y * W + x] && cls[y * W + x] === 1) {
        if (x < leafL) leafL = x;
        if (x > leafR) leafR = x;
      }
    }
    for (let x = l; x <= r; x++) {
      const idx = y * W + x;
      spanPixels++;
      if (skyMask[idx]) {
        skyGapPixels++;
        if (!inGap) {
          inGap = true;
          gapLen = 1;
        } else {
          gapLen++;
        }
      } else {
        if (inGap && gapLen >= 1) {
          gapRuns++;
          gapLenSum += gapLen;
        }
        inGap = false;
        if (subject[idx]) {
          crownFgTotal++;
          const di = idx * 4;
          const cr = data[di];
          const cg = data[di + 1];
          const cb = data[di + 2];
          if (cls[idx] === 1) {
            const lm = lumOf(cr, cg, cb);
            folLums.push(lm);
            if (lm > 0.24) sunRgbs.push([cr, cg, cb]);
            else shadeRgbs.push([cr, cg, cb]);
          } else {
            // Wood pixel protruding past leaf hull in upper crown or at lateral rim ("wire loops").
            const relY = (y - topY) / crownDepthPx;
            const pastLeaves = x < leafL || x > leafR;
            let thinFilament = false;
            let runLen = 99;
            if (!pastLeaves) {
              let lx = x;
              while (lx >= l && !skyMask[y * W + lx] && cls[y * W + lx] !== 1) lx--;
              let rx = x;
              while (rx <= r && !skyMask[y * W + rx] && cls[y * W + rx] !== 1) rx++;
              runLen = rx - lx - 1;
              const skyBounded = (lx >= l && skyMask[y * W + lx]) || (rx <= r && skyMask[y * W + rx]);
              if (skyBounded && runLen >= 1 && runLen <= 3) thinFilament = true;
            }
            const warmOrNeutralBark = cr >= cg * 0.96;
            if (warmOrNeutralBark && relY < 0.78 && (pastLeaves || (thinFilament && runLen <= 3))) woodPerimeter++;
          }
        }
      }
    }
    if (inGap && gapLen >= 1 && gapLen < widthHere * 0.6) {
      gapRuns++;
      gapLenSum += gapLen;
    }
  }

  const skyPorosity = spanPixels > 0 ? clamp01(skyGapPixels / spanPixels) : 0.2;
  const meanGapSpanNorm = gapRuns > 0 && maxHalfW > 1 ? clamp01(gapLenSum / gapRuns / (2 * maxHalfW)) : 0;
  const perimeterWireShare = crownFgTotal > 0 ? clamp01(woodPerimeter / crownFgTotal) : 0;

  folLums.sort((a, b) => a - b);
  const p15 = Math.max(0.03, quantile(folLums, 0.15));
  const p85 = Math.max(p15, quantile(folLums, 0.85));
  const canopyContrastRatio = clamp(p85 / p15, 1, 9);

  const pickHex = (arr: [number, number, number][], fb: [number, number, number]) =>
    arr.length > 0 ? rgbToHex(medianNum(arr.map((c) => c[0])), medianNum(arr.map((c) => c[1])), medianNum(arr.map((c) => c[2]))) : rgbToHex(...fb);

  const foliageSunHex = pickHex(sunRgbs, [95, 130, 58]);
  const foliageShadeHex = pickHex(shadeRgbs, [36, 52, 24]);

  // Trunk girth & lean from trunk trace between 0.06*H above foot and crownBottomY.
  const bhSampleWidths: number[] = [];
  let trunkLeanDeg = 0;
  if (rowTrunkY.length >= 3) {
    const valid = rowTrunkY.filter((y) => footY - y >= 0.04 * treePxH && footY - y <= 0.3 * treePxH);
    for (let i = 0; i < rowTrunkY.length; i++) {
      if (footY - rowTrunkY[i] >= 0.04 * treePxH && footY - rowTrunkY[i] <= 0.25 * treePxH) {
        bhSampleWidths.push(rowTrunkHalfW[i]);
      }
    }
    if (valid.length >= 2) {
      const iLo = rowTrunkY.length - 1;
      const iHi = Math.max(0, iLo - Math.min(rowTrunkY.length - 1, Math.round(rowTrunkY.length * 0.6)));
      const dy = Math.max(1, rowTrunkY[iLo] - rowTrunkY[iHi]);
      const dx = rowTrunkCx[iHi] - rowTrunkCx[iLo];
      trunkLeanDeg = clamp((Math.atan2(Math.abs(dx), dy) * 180) / Math.PI, 0, 35);
    }
  }
  const trunkGirthOverH = clamp((bhSampleWidths.length > 0 ? medianNum(bhSampleWidths) : 2.5) / treePxH, 0.008, 0.12);

  // Estimate low fork height where silhouette stops being a single clean central bole (if below crown).
  let lowForkOverH: number | null = null;
  if (rowTrunkHalfW.length >= 4) {
    const baseHalf = medianNum(rowTrunkHalfW.slice(-3));
    for (let i = rowTrunkY.length - 1; i >= 0; i--) {
      if (rowTrunkHalfW[i] > baseHalf * 1.8 && rowTrunkY[i] >= crownBottomY - 2) {
        lowForkOverH = clamp((footY - rowTrunkY[i]) / treePxH, 0.03, 0.6);
        break;
      }
    }
  }

  return {
    rOverH,
    baseOverH,
    crownPeak,
    crownRound: bestRound,
    skyPorosity,
    meanGapSpanNorm,
    trunkGirthOverH,
    trunkLeanDeg,
    lowForkOverH,
    perimeterWireShare,
    canopyContrastRatio,
    groundShadowContrast,
    foliageSunHex,
    foliageShadeHex,
    barkMidHex: "#746b60",
  };
}

/** Measure lower bark color (`foot` view) and upper bark/sky porosity (`under` view). */
function measureCloseViews(under?: Pixels, foot?: Pixels): {
  lowerBarkHex: string;
  upperBarkHex: string;
  underSkyPorosity: number | null;
} {
  let lowerBarkHex = "#6c6258";
  if (foot) {
    const p = resizePixels(foot, 160);
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const y0 = Math.floor(p.height * 0.15);
    const y1 = Math.floor(p.height * 0.72);
    const x0 = Math.floor(p.width * 0.34);
    const x1 = Math.ceil(p.width * 0.66);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * p.width + x) * 4;
        const r = p.data[i];
        const g = p.data[i + 1];
        const b = p.data[i + 2];
        const lm = lumOf(r, g, b);
        const h = hsvOf(r, g, b);
        if (lm > 0.05 && lm < 0.85 && !(g > r * 1.15 && h.s > 0.25)) {
          rs.push(r);
          gs.push(g);
          bs.push(b);
        }
      }
    }
    if (rs.length > 20) lowerBarkHex = rgbToHex(medianNum(rs), medianNum(gs), medianNum(bs));
  }

  let upperBarkHex = lowerBarkHex;
  let underSkyPorosity: number | null = null;
  if (under) {
    const p = resizePixels(under, 160);
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    let sky = 0;
    const total = p.width * p.height;
    for (let y = 0; y < p.height; y++) {
      for (let x = 0; x < p.width; x++) {
        const i = (y * p.width + x) * 4;
        const r = p.data[i];
        const g = p.data[i + 1];
        const b = p.data[i + 2];
        const lm = lumOf(r, g, b);
        if (lm > 0.44 && b >= g * 0.9 && b >= r * 0.86) {
          sky++;
        } else if (y > p.height * 0.35 && x > p.width * 0.25 && x < p.width * 0.75 && !(g > r * 1.08 && g > b * 1.12)) {
          rs.push(r);
          gs.push(g);
          bs.push(b);
        }
      }
    }
    underSkyPorosity = clamp01(sky / Math.max(1, total));
    if (rs.length > 20) upperBarkHex = rgbToHex(medianNum(rs), medianNum(gs), medianNum(bs));
  }

  return { lowerBarkHex, upperBarkHex, underSkyPorosity };
}

/** Combine `fairway60`, `tee`, `under`, and `foot` views into a single unified `ReferenceProfile`. */
export function extractReferenceProfile(views: ReferenceViewPixels): ReferenceProfile {
  const macroKey: "fairway60" | "tee" = views.fairway60 ? "fairway60" : "tee";
  const primary = views[macroKey];
  if (!primary) throw new Error("extractReferenceProfile requires at least `fairway60` or `tee` pixels");
  const m60 = views.fairway60 ? measureMacroView(views.fairway60) : null;
  const mTee = views.tee ? measureMacroView(views.tee) : null;
  const macro = m60 ?? mTee!;
  const detail = mTee ?? macro;
  const close = measureCloseViews(views.under, views.foot);

  const viewsUsed: string[] = [];
  if (views.tee) viewsUsed.push("tee");
  if (views.fairway60) viewsUsed.push("fairway60");
  if (views.under) viewsUsed.push("under");
  if (views.foot) viewsUsed.push("foot");

  // Blend sky porosity between macro 60m and closer tee view (tee reveals interior gaps better).
  const skyPorosity = clamp01(m60 && mTee ? m60.skyPorosity * 0.55 + mTee.skyPorosity * 0.45 : macro.skyPorosity);
  return {
    macroView: macroKey,
    rOverH: macro.rOverH,
    baseOverH: macro.baseOverH,
    crownPeak: macro.crownPeak,
    crownRound: macro.crownRound,
    skyPorosity,
    meanGapSpanNorm: detail.meanGapSpanNorm,
    trunkGirthOverH: detail.trunkGirthOverH,
    trunkLeanDeg: detail.trunkLeanDeg,
    lowForkOverH: detail.lowForkOverH ?? macro.lowForkOverH,
    perimeterWireShare: detail.perimeterWireShare,
    canopyContrastRatio: detail.canopyContrastRatio,
    groundShadowContrast: detail.groundShadowContrast,
    foliageSunHex: detail.foliageSunHex,
    foliageShadeHex: detail.foliageShadeHex,
    lowerBarkHex: close.lowerBarkHex,
    upperBarkHex: close.upperBarkHex,
    viewsUsed,
  };
}

/** Compare a rendered 4-view `ReferenceProfile` against the ground-truth `reference` profile. */
export function compareProfiles(reference: ReferenceProfile, rendered: ReferenceProfile): ProfileComparison {
  const dR = rendered.rOverH - reference.rOverH;
  const dBase = rendered.baseOverH - reference.baseOverH;
  const dPoro = rendered.skyPorosity - reference.skyPorosity;
  const dGirth = rendered.trunkGirthOverH - reference.trunkGirthOverH;
  const dLean = rendered.trunkLeanDeg - reference.trunkLeanDeg;
  const dWire = rendered.perimeterWireShare - reference.perimeterWireShare;
  const dContrast = rendered.canopyContrastRatio - reference.canopyContrastRatio;
  const dGround = rendered.groundShadowContrast - reference.groundShadowContrast;

  const [rs, gs, bs] = hexToRgb(reference.foliageSunHex);
  const [rr, gr, br] = hexToRgb(rendered.foliageSunHex);
  const hRef = hsvOf(rs, gs, bs);
  const hRen = hsvOf(rr, gr, br);
  const rawHueDiff = Math.abs(hRef.h - hRen.h);
  const foliageHueDelta = Math.min(rawHueDiff, 1 - rawHueDiff);

  const [br0, bg0, bb0] = hexToRgb(reference.lowerBarkHex);
  const [br1, bg1, bb1] = hexToRgb(rendered.lowerBarkHex);
  const lowerBarkLumaDelta = lumOf(br1, bg1, bb1) - lumOf(br0, bg0, bb0);

  const issues: string[] = [];
  if (Math.abs(dR) > 0.08) issues.push(dR < 0 ? `crown too narrow (${rendered.rOverH.toFixed(2)} vs ${reference.rOverH.toFixed(2)} r/H)` : `crown too wide (${rendered.rOverH.toFixed(2)} vs ${reference.rOverH.toFixed(2)} r/H)`);
  if (Math.abs(dBase) > 0.08) issues.push(dBase > 0 ? `crown base too high (${rendered.baseOverH.toFixed(2)} vs ${reference.baseOverH.toFixed(2)})` : `crown base too low (${rendered.baseOverH.toFixed(2)} vs ${reference.baseOverH.toFixed(2)})`);
  if (Math.abs(dPoro) > 0.1) issues.push(dPoro < 0 ? `crown too solid/blotchy (porosity ${rendered.skyPorosity.toFixed(2)} vs ${reference.skyPorosity.toFixed(2)})` : `crown too sparse/threadbare (porosity ${rendered.skyPorosity.toFixed(2)} vs ${reference.skyPorosity.toFixed(2)})`);
  if (rendered.perimeterWireShare > reference.perimeterWireShare + 0.025) issues.push(`bare outer branch loops (${(rendered.perimeterWireShare * 100).toFixed(1)}% vs ${(reference.perimeterWireShare * 100).toFixed(1)}%)`);
  if (dGirth < -0.008) issues.push(`trunk too thin (${rendered.trunkGirthOverH.toFixed(3)} vs ${reference.trunkGirthOverH.toFixed(3)} r/H)`);
  if (rendered.canopyContrastRatio < reference.canopyContrastRatio * 0.72) issues.push(`flat canopy shading (contrast ${rendered.canopyContrastRatio.toFixed(2)} vs ${reference.canopyContrastRatio.toFixed(2)})`);
  if (rendered.groundShadowContrast < reference.groundShadowContrast * 0.72) issues.push(`faint ground shadow (${rendered.groundShadowContrast.toFixed(2)}x vs ${reference.groundShadowContrast.toFixed(2)}x)`);

  const penalty =
    Math.min(0.4, Math.abs(dR) * 1.4) +
    Math.min(0.25, Math.abs(dBase) * 1.1) +
    Math.min(0.2, Math.abs(dPoro) * 0.75) +
    Math.min(0.15, Math.abs(dGirth) * 5.0) +
    Math.min(0.15, Math.max(0, dWire) * 3.0) +
    Math.min(0.12, Math.max(0, reference.canopyContrastRatio - rendered.canopyContrastRatio) * 0.04) +
    Math.min(0.1, Math.abs(lowerBarkLumaDelta) * 0.35);

  return {
    score: clamp01(1 - penalty * 0.8),
    deltas: {
      rOverH: dR,
      baseOverH: dBase,
      skyPorosity: dPoro,
      trunkGirthOverH: dGirth,
      trunkLeanDeg: dLean,
      perimeterWireShare: dWire,
      canopyContrastRatio: dContrast,
      groundShadowContrast: dGround,
      foliageHueDelta,
      lowerBarkLumaDelta,
    },
    issues,
  };
}

/**
 * Propose constrained parameter patches for `TreeSpecies` and `ScanLook` given a `ReferenceProfile`,
 * keeping every suggested edit valid under `checkSpecies`, `checkScanLook`, and botanical `bounds`.
 */
export function suggestCalibrationPatch(
  sp: TreeSpecies,
  look: ScanLook,
  ref: ReferenceProfile,
  rendered?: ReferenceProfile,
  bounds?: CalibrationBounds,
): CalibrationSuggestion {
  const notes: string[] = [];
  const speciesPatch: Partial<TreeSpecies> = {};
  const scanLookPatch: Partial<ScanLook> = {};

  const H = bounds?.heightRange ? clamp(sp.height, bounds.heightRange[0], bounds.heightRange[1]) : sp.height;
  const targetR = clamp(ref.rOverH, bounds?.crownRatio?.[0] ?? 0.06, bounds?.crownRatio?.[1] ?? 1.2) * H;
  const curROverH = rendered ? rendered.rOverH : sp.crownRadius / Math.max(0.1, sp.height);
  const adjustedR = rendered ? clamp(sp.crownRadius * clamp(ref.rOverH / Math.max(0.06, curROverH), 0.72, 1.42), 0.1 * H, 1.15 * H) : targetR;
  if (Math.abs(adjustedR - sp.crownRadius) / Math.max(0.1, sp.crownRadius) > 0.06) {
    speciesPatch.crownRadius = Number(adjustedR.toFixed(2));
    notes.push(`Adjust crownRadius ${sp.crownRadius} -> ${speciesPatch.crownRadius} (ref r/H ${ref.rOverH.toFixed(2)})`);
  }

  const targetBase = clamp(ref.baseOverH * H, 0.04 * H, 0.72 * H);
  if (Math.abs(targetBase - sp.crownBase) / Math.max(0.5, H) > 0.04) {
    speciesPatch.crownBase = Number(targetBase.toFixed(2));
    notes.push(`Adjust crownBase ${sp.crownBase} -> ${speciesPatch.crownBase} (ref base/H ${ref.baseOverH.toFixed(2)})`);
  }

  const targetTrunk = clamp(ref.trunkGirthOverH * H * 0.9, 0.012 * H, 0.095 * H);
  if (targetTrunk > sp.trunkRadius * 1.12 || targetTrunk < sp.trunkRadius * 0.72) {
    speciesPatch.trunkRadius = Number(targetTrunk.toFixed(2));
    notes.push(`Adjust trunkRadius ${sp.trunkRadius} -> ${speciesPatch.trunkRadius}`);
  }

  if (sp.architecture === "broadleaf") {
    if (Math.abs(ref.crownPeak - (sp.crownPeak ?? 0.3)) > 0.14) {
      speciesPatch.crownPeak = Number(clamp(ref.crownPeak, 0.1, 0.75).toFixed(2));
    }
    if (Math.abs(ref.crownRound - (sp.crownRound ?? 2)) > 0.8) {
      speciesPatch.crownRound = Number(clamp(ref.crownRound, 1.1, 4.8).toFixed(1));
    }
    // Fine canopy openness adjustment from porosity mismatch.
    const wantOpen = clamp(0.12 + ref.skyPorosity * 1.25, 0.1, 0.8);
    if (Math.abs(wantOpen - sp.openness) > 0.08) {
      speciesPatch.openness = Number(wantOpen.toFixed(2));
      notes.push(`Adjust openness ${sp.openness} -> ${speciesPatch.openness} (ref porosity ${ref.skyPorosity.toFixed(2)})`);
    }
    if (ref.trunkLeanDeg >= 8 && (sp.lean ?? 0) < 6) {
      speciesPatch.lean = Number(clamp(ref.trunkLeanDeg, 6, 18).toFixed(0));
      notes.push(`Set basal lean ${speciesPatch.lean} deg`);
    }
    if ((bounds?.allowForkShare ?? true) && ref.lowForkOverH !== null && ref.lowForkOverH < 0.25 && (sp.forkShare ?? 0) < 0.65) {
      speciesPatch.forkShare = 0.75;
      speciesPatch.fork = Number(clamp(ref.lowForkOverH / Math.max(0.15, ref.baseOverH), 0.45, 0.85).toFixed(2));
    }
    if (sp.weep !== undefined && bounds?.maxWeep !== undefined && sp.weep > bounds.maxWeep) {
      speciesPatch.weep = bounds.maxWeep;
    }
  }

  // Blend bark tint gently when lower bark lightness drifts strongly.
  const [br0, bg0, bb0] = hexToRgb(ref.lowerBarkHex);
  const [bs0, bs1, bs2] = hexToRgb(sp.barkColor);
  if (Math.abs(lumOf(br0, bg0, bb0) - lumOf(bs0, bs1, bs2)) > 0.18) {
    const mixHex = rgbToHex(bs0 * 0.45 + br0 * 0.55, bs1 * 0.45 + bg0 * 0.55, bs2 * 0.45 + bb0 * 0.55);
    speciesPatch.barkColor = mixHex;
    notes.push(`Adjust barkColor ${sp.barkColor} -> ${mixHex}`);
  }

  // Respect leafCm & needleCm validation limits.
  if (bounds?.needleRangeCm && look.needleCm !== undefined) {
    const clampedN = clamp(look.needleCm, bounds.needleRangeCm[0], bounds.needleRangeCm[1]);
    if (clampedN !== look.needleCm) scanLookPatch.needleCm = clampedN;
  }

  // Filter patches through schema validators before returning.
  const candidateSpecies: TreeSpecies = { ...sp, ...speciesPatch };
  if (checkSpecies(candidateSpecies).length > 0) {
    for (const k of Object.keys(speciesPatch) as (keyof TreeSpecies)[]) {
      const testOne = { ...sp, [k]: speciesPatch[k] };
      if (checkSpecies(testOne).length > 0) delete speciesPatch[k];
    }
  }
  const candidateLook: ScanLook = { ...look, ...scanLookPatch };
  if (checkScanLook(candidateLook).length > 0) {
    for (const k of Object.keys(scanLookPatch) as (keyof ScanLook)[]) {
      if (checkScanLook({ ...look, [k]: scanLookPatch[k] }).length > 0) delete scanLookPatch[k];
    }
  }

  return { speciesPatch, scanLookPatch, notes };
}

/**
 * Pure structural conversion from a 4-view `ReferenceProfile` into Cambium QSM target fields
 * (avoids circular imports with `cambium/calibrate.ts`).
 */
export function profileToCambiumTargets(profile: ReferenceProfile, targetHeightM = 18): {
  height: number;
  crownRadius: number;
  crownBase: number;
  trunkRadius: number;
  rOverH: number;
  baseOverH: number;
  trunkGirthOverH: number;
  trunkLeanDeg: number;
  skyPorosity: number;
  crownBreakFrac?: number;
} {
  const height = Math.max(0.8, targetHeightM);
  const rOverH = clamp(profile.rOverH, 0.05, 1.4);
  const baseOverH = clamp(profile.baseOverH, 0, 0.85);
  const trunkGirthOverH = clamp(profile.trunkGirthOverH, 0.004, 0.16);
  return {
    height,
    crownRadius: rOverH * height,
    crownBase: baseOverH * height,
    trunkRadius: trunkGirthOverH * height,
    rOverH,
    baseOverH,
    trunkGirthOverH,
    trunkLeanDeg: clamp(profile.trunkLeanDeg, 0, 35),
    skyPorosity: clamp01(profile.skyPorosity),
    ...(profile.lowForkOverH !== null && Number.isFinite(profile.lowForkOverH)
      ? { crownBreakFrac: clamp(profile.lowForkOverH, 0.05, 0.96) }
      : {}),
  };
}
