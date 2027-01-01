// The smaller pictures (mips) of an atlas of marks, made so a far crown keeps
// as much of its leaves as a near one.
//
// Each mip averaged from the one before (a box filter) keeps the mean of the
// alpha, but not how much of a cell lies over the alpha's cut: a thin leaf
// four texels wide averaged down to one texel of a third is a pixel the shader
// takes as mostly not there, and alpha to coverage draws two overlapping
// layers of a third in the same samples (the same alpha, the same mask), so a
// crown of them shows the sky through. Far off a crown thinned to a lace.
//
// Castaño (2010): scale each mip's alpha so the share of a cell at or over
// the cut is what it is in the full-size picture. The shader then sharpens the
// alpha about that cut (engine.ts), so a far leaf covers its pixels as a near
// one does, and overlapping leaves add up as near ones do.
//
// Plain arithmetic, no three: the tests read the mips as they are.

/** The alpha a mark's outline is taken at. */
export const ALPHA_CUT = 0.5;

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));

function linToSrgbByte(v: number): number {
  return Math.min(255, Math.max(0, Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 255)));
}

/** One mip level of a square RGBA8 2D texture array (`layers` slices packed contiguously). */
export interface ArrayMipLevel {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Some cells' mips drawn for themselves (`coverageMips`). */
export interface DrawnMips {
  /** Mip 1, 2, ...: each the whole atlas at that mip's size; past the last, the cells are averaged on from it. */
  levels: readonly Pixels[];
  /** Which cells, row by row, are taken from them. */
  cells: readonly boolean[];
}

/** One picture: RGBA8, rows of `width` texels. */
export interface Pixels {
  data: Uint8Array;
  width: number;
  height: number;
}

/** How much of each `cell`-square of a picture's alpha is at or over `cut`: a share for each cell, row by row. */
export function coverage(alpha: ArrayLike<number>, width: number, height: number, cell: number, cut: number): number[] {
  const cols = Math.max(1, Math.floor(width / cell));
  const rows = Math.max(1, Math.floor(height / cell));
  const out: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let over = 0;
      for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) if (alpha[(r * cell + j) * width + c * cell + i] >= cut) over++;
      out.push(over / (cell * cell));
    }
  }
  return out;
}

/**
 * An atlas's whole mip chain, its full-size picture first: each level half the one before (rounded down,
 * at least a texel, as the graphics card sizes them), averaged from the one before; then, while its cells
 * (`cell` texels square at full size) are at least two texels, each cell's alpha scaled so as much of it is
 * at or over `cut` as at full size. Below that, a cell is a texel and the averaging alone carries on.
 *
 * `fill` (0..1 a level) lets a far mark close up as a painter's far masses do: each level's share goes that
 * much further from the full-size share towards the share of its outline with the gaps between its leaves
 * closed (a needled bough far off is a bough's shape, not a lace of needles). One for every cell, or a cell's
 * own, row by row (a pine's tufts close up, a broad leaf's spray does not).
 *
 * `drawn` gives some cells' mips as pictures of their own (a pine's tufts drawn for each mip, sprays.ts
 * `pineMip`): `levels[l - 1]` is the whole atlas's mip `l` (only its `cells` are read), taken as it is where
 * it has at least as much at or over the cut as the full-size cell, and its alpha scaled up to that where not.
 */
export function coverageMips(px: Pixels, cell: number, cut = ALPHA_CUT, fill: number | readonly number[] = 0, drawn?: DrawnMips): Pixels[] {
  const levels: Pixels[] = [px];
  const base = alphaOf(px);
  const kept = coverage(base, px.width, px.height, cell, cut);
  const fillOf = (q: number) => (typeof fill === "number" ? fill : (fill[q] ?? 0));
  const fills = kept.some((_, q) => fillOf(q) > 0);
  // (Filling in: each level's share goes that much of the way to its cell's outline closed over its gaps.)
  // (Worked out on the picture shrunk to cells of 128 texels or fewer, which is plenty for a share.)
  const closed = fills ? closedCoverage(base, px.width, px.height, cell, cut) : kept;
  let level = 0;
  let want = kept;
  // (The averaged linear RGB and alpha, unscaled, from which each next level is averaged.)
  let alpha = base;
  let w = px.width;
  let h = px.height;
  let linRgb = new Float32Array(w * h * 3);
  for (let n = 0; n < w * h; n++) {
    linRgb[n * 3] = SRGB_TO_LIN[px.data[n * 4]];
    linRgb[n * 3 + 1] = SRGB_TO_LIN[px.data[n * 4 + 1]];
    linRgb[n * 3 + 2] = SRGB_TO_LIN[px.data[n * 4 + 2]];
  }
  let size = cell;
  while (w > 1 || h > 1) {
    level++;
    if (fills) want = kept.map((k, q) => k + (Math.max(k, closed[q]) - k) * Math.min(1, fillOf(q) * level));
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const data = new Uint8Array(nw * nh * 4);
    const nextLin = new Float32Array(nw * nh * 3);
    const nextAlpha = new Float32Array(nw * nh);
    for (let j = 0; j < nh; j++) {
      const j0 = Math.min(h - 1, j * 2);
      const j1 = Math.min(h - 1, j * 2 + 1);
      for (let i = 0; i < nw; i++) {
        const i0 = Math.min(w - 1, i * 2);
        const i1 = Math.min(w - 1, i * 2 + 1);
        const dst = j * nw + i;
        const o = dst * 4;
        const q0 = j0 * w + i0;
        const q1 = j0 * w + i1;
        const q2 = j1 * w + i0;
        const q3 = j1 * w + i1;
        const a0 = alpha[q0];
        const a1 = alpha[q1];
        const a2 = alpha[q2];
        const a3 = alpha[q3];
        const aSum = a0 + a1 + a2 + a3;
        if (aSum > 1e-5) {
          for (let ch = 0; ch < 3; ch++) {
            const v = (linRgb[q0 * 3 + ch] * a0 + linRgb[q1 * 3 + ch] * a1 + linRgb[q2 * 3 + ch] * a2 + linRgb[q3 * 3 + ch] * a3) / aSum;
            nextLin[dst * 3 + ch] = v;
            data[o + ch] = linToSrgbByte(v);
          }
        } else {
          for (let ch = 0; ch < 3; ch++) {
            const v = (linRgb[q0 * 3 + ch] + linRgb[q1 * 3 + ch] + linRgb[q2 * 3 + ch] + linRgb[q3 * 3 + ch]) * 0.25;
            nextLin[dst * 3 + ch] = v;
            data[o + ch] = linToSrgbByte(v);
          }
        }
        nextAlpha[dst] = aSum * 0.25;
      }
    }
    size = size / 2;
    // (A cell whose mip is drawn for itself: that picture, its colour and alpha, in place of the averaged one.)
    const own = drawn?.levels[level - 1];
    const ownCells = own && own.width === nw && own.height === nh && size >= 1 && Number.isInteger(size) ? drawn!.cells : null;
    if (own && ownCells) {
      const cols = nw / size;
      for (let j = 0; j < nh; j++) {
        const rowCell = Math.floor(j / size) * cols;
        for (let i = 0; i < nw; i++) {
          if (!ownCells[rowCell + Math.floor(i / size)]) continue;
          const o = j * nw + i;
          for (let ch = 0; ch < 4; ch++) data[o * 4 + ch] = own.data[o * 4 + ch];
          nextLin[o * 3] = SRGB_TO_LIN[own.data[o * 4]];
          nextLin[o * 3 + 1] = SRGB_TO_LIN[own.data[o * 4 + 1]];
          nextLin[o * 3 + 2] = SRGB_TO_LIN[own.data[o * 4 + 2]];
          nextAlpha[o] = own.data[o * 4 + 3] / 255;
        }
      }
    }
    // (Each cell's scale: the alpha its share `want` of texels is at or over, brought to the cut.)
    const scaleOf = new Float32Array(Math.max(1, want.length)).fill(1);
    const cellsAlign = size >= 2 && Number.isInteger(size) && nw % size === 0 && nh % size === 0;
    if (cellsAlign) {
      const cols = nw / size;
      const rows = nh / size;
      const bins = 1024;
      const hist = new Uint32Array(bins);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const k = r * cols + c;
          const target = (ownCells?.[k] ? kept[k] : want[k]) ?? 0;
          if (target <= 0) continue;
          hist.fill(0);
          for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) hist[Math.min(bins - 1, Math.floor(nextAlpha[(r * size + j) * nw + c * size + i] * bins))]++;
          // (The alpha at the top `target` share of the cell's texels.)
          const count = Math.max(1, Math.round(target * size * size));
          let seen = 0;
          let b = bins - 1;
          for (; b > 0; b--) {
            seen += hist[b];
            if (seen >= count) break;
          }
          const at = Math.max(b / bins, 1 / 255);
          scaleOf[k] = Math.min(8, Math.max(0.25, cut / at));
          // (A drawn cell is scaled up to its share, never down: its spokes are what keep its outline.)
          if (ownCells?.[k]) scaleOf[k] = Math.max(1, scaleOf[k]);
        }
      }
      for (let j = 0; j < nh; j++) {
        const rowCell = Math.floor(j / size) * (nw / size);
        for (let i = 0; i < nw; i++) {
          const a = nextAlpha[j * nw + i] * scaleOf[rowCell + Math.floor(i / size)];
          data[(j * nw + i) * 4 + 3] = Math.round(Math.min(1, a) * 255);
        }
      }
    } else {
      // (A cell under two texels: the level below's scaled alpha, averaged, carries the coverage on.)
      const prev = levels[levels.length - 1];
      for (let j = 0; j < nh; j++) {
        const j0 = Math.min(h - 1, j * 2);
        const j1 = Math.min(h - 1, j * 2 + 1);
        for (let i = 0; i < nw; i++) {
          const i0 = Math.min(w - 1, i * 2);
          const i1 = Math.min(w - 1, i * 2 + 1);
          const pa = prev.data;
          data[(j * nw + i) * 4 + 3] = Math.round((pa[(j0 * w + i0) * 4 + 3] + pa[(j0 * w + i1) * 4 + 3] + pa[(j1 * w + i0) * 4 + 3] + pa[(j1 * w + i1) * 4 + 3]) / 4);
        }
      }
    }
    levels.push({ data, width: nw, height: nh });
    alpha = nextAlpha;
    linRgb = nextLin;
    w = nw;
    h = nh;
  }
  return levels;
}

/**
 * Build full linear-light alpha-coverage-preserving mip chains for paired square RGBA8 leaf texture arrays
 * (albedo + normal/blossom). Level 0 references `albedo`/`normal` directly with zero copy.
 */
export function buildLeafArrayMips(
  albedo: Uint8Array,
  normal: Uint8Array,
  size: number,
  layers: number,
  cut = 0.22,
): { albedo: ArrayMipLevel[]; normal: ArrayMipLevel[] } {
  const S0 = Math.max(1, Math.floor(size));
  const L = Math.max(1, Math.floor(layers));
  const albLevels: ArrayMipLevel[] = [{ width: S0, height: S0, data: albedo }];
  const nrmLevels: ArrayMipLevel[] = [{ width: S0, height: S0, data: normal }];
  if (S0 <= 1) return { albedo: albLevels, normal: nrmLevels };

  const total0 = S0 * S0 * L;
  const kept = new Float32Array(L);
  let linRgb = new Float32Array(total0 * 3);
  let linNrm = new Float32Array(total0 * 4);
  let alpha = new Float32Array(total0);

  const q0 = S0 * S0;
  for (let l = 0; l < L; l++) {
    let over = 0;
    const base = l * q0;
    for (let i = 0; i < q0; i++) {
      const idx = base + i;
      const o = idx * 4;
      const a = albedo[o + 3] / 255;
      alpha[idx] = a;
      if (a >= cut) over++;
      linRgb[idx * 3] = SRGB_TO_LIN[albedo[o]];
      linRgb[idx * 3 + 1] = SRGB_TO_LIN[albedo[o + 1]];
      linRgb[idx * 3 + 2] = SRGB_TO_LIN[albedo[o + 2]];
      linNrm[idx * 4] = normal[o] / 255;
      linNrm[idx * 4 + 1] = normal[o + 1] / 255;
      linNrm[idx * 4 + 2] = normal[o + 2] / 255;
      linNrm[idx * 4 + 3] = normal[o + 3] / 255;
    }
    kept[l] = over / q0;
  }

  const bins = 1024;
  const hist = new Uint32Array(bins);
  let S = S0;
  while (S > 1) {
    const nS = Math.max(1, S >> 1);
    const nq = nS * nS;
    const nTotal = nq * L;
    const albOut = new Uint8Array(nTotal * 4);
    const nrmOut = new Uint8Array(nTotal * 4);
    const nextLin = new Float32Array(nTotal * 3);
    const nextNrm = new Float32Array(nTotal * 4);
    const nextAlpha = new Float32Array(nTotal);

    const qPrev = S * S;

    for (let l = 0; l < L; l++) {
      const sBase = l * qPrev;
      const dBase = l * nq;
      for (let j = 0; j < nS; j++) {
        const j0 = Math.min(S - 1, j * 2);
        const j1 = Math.min(S - 1, j * 2 + 1);
        for (let i = 0; i < nS; i++) {
          const i0 = Math.min(S - 1, i * 2);
          const i1 = Math.min(S - 1, i * 2 + 1);
          const dst = dBase + j * nS + i;
          const o = dst * 4;
          const p0 = sBase + j0 * S + i0;
          const p1 = sBase + j0 * S + i1;
          const p2 = sBase + j1 * S + i0;
          const p3 = sBase + j1 * S + i1;
          const a0 = alpha[p0];
          const a1 = alpha[p1];
          const a2 = alpha[p2];
          const a3 = alpha[p3];
          const aSum = a0 + a1 + a2 + a3;
          nextAlpha[dst] = aSum * 0.25;

          if (aSum > 1e-5) {
            const inv = 1 / aSum;
            for (let ch = 0; ch < 3; ch++) {
              const v = (linRgb[p0 * 3 + ch] * a0 + linRgb[p1 * 3 + ch] * a1 + linRgb[p2 * 3 + ch] * a2 + linRgb[p3 * 3 + ch] * a3) * inv;
              nextLin[dst * 3 + ch] = v;
              albOut[o + ch] = linToSrgbByte(v);
            }
            for (let ch = 0; ch < 4; ch++) {
              const v = (linNrm[p0 * 4 + ch] * a0 + linNrm[p1 * 4 + ch] * a1 + linNrm[p2 * 4 + ch] * a2 + linNrm[p3 * 4 + ch] * a3) * inv;
              nextNrm[dst * 4 + ch] = v;
              nrmOut[o + ch] = Math.min(255, Math.max(0, Math.round(v * 255)));
            }
          } else {
            for (let ch = 0; ch < 3; ch++) {
              const v = (linRgb[p0 * 3 + ch] + linRgb[p1 * 3 + ch] + linRgb[p2 * 3 + ch] + linRgb[p3 * 3 + ch]) * 0.25;
              nextLin[dst * 3 + ch] = v;
              albOut[o + ch] = linToSrgbByte(v);
            }
            for (let ch = 0; ch < 4; ch++) {
              const v = (linNrm[p0 * 4 + ch] + linNrm[p1 * 4 + ch] + linNrm[p2 * 4 + ch] + linNrm[p3 * 4 + ch]) * 0.25;
              nextNrm[dst * 4 + ch] = v;
              nrmOut[o + ch] = Math.min(255, Math.max(0, Math.round(v * 255)));
            }
          }
        }
      }

      if (nS >= 4) {
        const target = kept[l];
        let gamma = 1;
        if (target > 0) {
          hist.fill(0);
          for (let i = 0; i < nq; i++) {
            hist[Math.min(bins - 1, Math.floor(nextAlpha[dBase + i] * bins))]++;
          }
          const count = Math.max(1, Math.round(target * nq));
          let seen = 0;
          let b = bins - 1;
          for (; b > 0; b--) {
            seen += hist[b];
            if (seen >= count) break;
          }
          const at = Math.min(0.96, Math.max((b + 0.5) / bins, 1 / 255));
          // Target the lowest 8-bit alpha byte at or above `cut` so flat-alpha stripes never drop 1 LSB below cutoff.
          const cutSafe = Math.ceil(cut * 255) / 255;
          // Endpoint-preserving power curve (0 -> 0, 1 -> 1, at -> cutSafe) keeps opaque leaf interiors intact.
          // Below 16x16 (`8x8`, `4x4`), never shrink alpha below unscaled `nextAlpha` so sub-texel cards stay solid.
          const rawGamma = Math.log(cutSafe) / Math.log(at);
          if (nS >= 16) {
            gamma = Math.min(2.2, Math.max(0.35, rawGamma));
          } else if (at < cutSafe) {
            gamma = Math.min(1.0, Math.max(0.35, rawGamma));
          }
        }
        for (let i = 0; i < nq; i++) {
          const dst = dBase + i;
          const a = Math.min(1, Math.max(0, nextAlpha[dst]));
          albOut[dst * 4 + 3] = Math.min(255, Math.max(0, Math.round((gamma === 1 ? a : Math.pow(a, gamma)) * 255)));
        }
      } else {
        // 2x2 and 1x1 mips: preserve exact unscaled mean alpha so far trees never collapse under trilinear filtering.
        for (let i = 0; i < nq; i++) {
          const dst = dBase + i;
          albOut[dst * 4 + 3] = Math.min(255, Math.max(0, Math.round(Math.min(1, Math.max(0, nextAlpha[dst])) * 255)));
        }
      }
    }

    albLevels.push({ width: nS, height: nS, data: albOut });
    nrmLevels.push({ width: nS, height: nS, data: nrmOut });
    linRgb = nextLin;
    linNrm = nextNrm;
    alpha = nextAlpha;
    S = nS;
  }

  return { albedo: albLevels, normal: nrmLevels };
}

/**
 * A picture's alpha closed over gaps up to about `r` texels (the most of it within `r`, then the least of
 * that within `r`): a mark's outline with the sky between its leaves filled. Square neighbourhoods, each way
 * in turn.
 */
export function closedAlpha(alpha: Float32Array, width: number, height: number, r: number): Float32Array {
  const pass = (src: Float32Array, most: boolean, alongX: boolean): Float32Array => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        let v = most ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const x = alongX ? Math.min(width - 1, Math.max(0, i + d)) : i;
          const y = alongX ? j : Math.min(height - 1, Math.max(0, j + d));
          const a = src[y * width + x];
          v = most ? Math.max(v, a) : Math.min(v, a);
        }
        out[j * width + i] = v;
      }
    }
    return out;
  };
  return pass(pass(pass(pass(alpha, true, true), true, false), false, true), false, false);
}

/** Each cell's share at or over `cut` once its alpha is closed over gaps of about a sixteenth of the cell. */
function closedCoverage(alpha: Float32Array, width: number, height: number, cell: number, cut: number): number[] {
  const f = Math.max(1, Math.floor(cell / 128));
  const w = Math.floor(width / f);
  const h = Math.floor(height / f);
  const small = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let sum = 0;
      for (let y = 0; y < f; y++) for (let x = 0; x < f; x++) sum += alpha[(j * f + y) * width + i * f + x];
      small[j * w + i] = sum / (f * f);
    }
  }
  const c = cell / f;
  return coverage(closedAlpha(small, w, h, Math.max(2, Math.round(c / 16))), w, h, c, cut);
}

/** A picture's alpha, 0..1. */
export function alphaOf(px: Pixels): Float32Array {
  const out = new Float32Array(px.width * px.height);
  for (let n = 0; n < out.length; n++) out[n] = px.data[n * 4 + 3] / 255;
  return out;
}
