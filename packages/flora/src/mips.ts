// Coverage-preserving mipmap generator (Castaño 2010) for `webgpu-flora` v3 atlases.
// Keeps thin heather needle-scales, fern pinnae, and flower racemes crisp and lush at mid/far distances.
// Pure arithmetic (`0` external imports).

export const FLORA_ALPHA_CUT = 0.5;

export interface FloraPixels {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Share of each square cell of `cell` texels whose alpha meets or exceeds `cut`. */
export function floraCoverage(alpha: ArrayLike<number>, width: number, height: number, cell: number, cut = FLORA_ALPHA_CUT): number[] {
  const cols = Math.max(1, Math.floor(width / cell));
  const rows = Math.max(1, Math.floor(height / cell));
  const out: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let over = 0;
      for (let j = 0; j < cell; j++) {
        const rowOff = (r * cell + j) * width + c * cell;
        for (let i = 0; i < cell; i++) {
          if (alpha[rowOff + i] >= cut) over++;
        }
      }
      out.push(over / (cell * cell));
    }
  }
  return out;
}

function closedCoverage(baseAlpha: Float32Array, width: number, height: number, cell: number, cut: number): number[] {
  const step = Math.max(1, Math.floor(cell / 128));
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const small = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let sum = 0;
      for (let y = 0; y < step; y++) {
        for (let x = 0; x < step; x++) sum += baseAlpha[(j * step + y) * width + i * step + x];
      }
      small[j * w + i] = sum / (step * step);
    }
  }
  const c = cell / step;
  const r = Math.max(2, Math.round(c / 16));
  const pass = (src: Float32Array, most: boolean, alongX: boolean): Float32Array => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = most ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const ix = alongX ? Math.min(w - 1, Math.max(0, x + d)) : x;
          const iy = alongX ? y : Math.min(h - 1, Math.max(0, y + d));
          const a = src[iy * w + ix];
          v = most ? Math.max(v, a) : Math.min(v, a);
        }
        out[y * w + x] = v;
      }
    }
    return out;
  };
  const closed = pass(pass(pass(pass(small, true, true), true, false), false, true), false, false);
  return floraCoverage(closed, w, h, c, cut);
}

/**
 * Generate a complete mipmap chain for a cell-packed RGBA8 botanical atlas:
 * level 0 is full resolution, and each subsequent mip down to `cell >= 2` scales each cell's alpha
 * histogram so the fraction `>= cut` matches (or gently fills toward closed gaps when `fill > 0`).
 */
export function buildFloraCoverageMips(
  px: FloraPixels,
  cell: number,
  cut = FLORA_ALPHA_CUT,
  fill: number | readonly number[] = 0,
): FloraPixels[] {
  const levels: FloraPixels[] = [px];
  const baseAlpha = new Float32Array(px.width * px.height);
  for (let i = 0; i < baseAlpha.length; i++) baseAlpha[i] = px.data[i * 4 + 3] / 255;

  const kept = floraCoverage(baseAlpha, px.width, px.height, cell, cut);
  const fillOf = (k: number) => (typeof fill === "number" ? fill : (fill[k] ?? 0));
  const hasFill = kept.some((_, k) => fillOf(k) > 0);
  const closed = hasFill ? closedCoverage(baseAlpha, px.width, px.height, cell, cut) : kept;

  let level = 0;
  let alpha = baseAlpha;
  let rgb = px.data;
  let w = px.width;
  let h = px.height;
  let cellSize = cell;

  const srgbToLin = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));
  while (w > 1 || h > 1) {
    level++;
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const data = new Uint8Array(nw * nh * 4);
    const nextAlpha = new Float32Array(nw * nh);

    for (let j = 0; j < nh; j++) {
      const j0 = Math.min(h - 1, j * 2);
      const j1 = Math.min(h - 1, j * 2 + 1);
      for (let i = 0; i < nw; i++) {
        const i0 = Math.min(w - 1, i * 2);
        const i1 = Math.min(w - 1, i * 2 + 1);
        const o = (j * nw + i) * 4;
        const q0 = j0 * w + i0;
        const q1 = j0 * w + i1;
        const q2 = j1 * w + i0;
        const q3 = j1 * w + i1;
        // Alpha-weighted linear-light RGB averaging prevents transparent black background from darkening thin blades/sprigs at coarse mips.
        const a0 = alpha[q0], a1 = alpha[q1], a2 = alpha[q2], a3 = alpha[q3];
        const aSum = a0 + a1 + a2 + a3;
        const w0 = aSum > 1e-4 ? a0 : 0.25;
        const w1 = aSum > 1e-4 ? a1 : 0.25;
        const w2 = aSum > 1e-4 ? a2 : 0.25;
        const w3 = aSum > 1e-4 ? a3 : 0.25;
        const invW = 1 / (w0 + w1 + w2 + w3);
        for (let ch = 0; ch < 3; ch++) {
          const lin =
            (srgbToLin[rgb[q0 * 4 + ch]] * w0 +
              srgbToLin[rgb[q1 * 4 + ch]] * w1 +
              srgbToLin[rgb[q2 * 4 + ch]] * w2 +
              srgbToLin[rgb[q3 * 4 + ch]] * w3) *
            invW;
          data[o + ch] = Math.min(255, Math.max(0, Math.round(Math.pow(lin, 1 / 2.2) * 255)));
        }
        nextAlpha[j * nw + i] = aSum * 0.25;
      }
    }

    cellSize /= 2;
    const align = cellSize >= 2 && Number.isInteger(cellSize) && nw % cellSize === 0 && nh % cellSize === 0;
    if (align) {
      const cols = nw / cellSize;
      const rows = nh / cellSize;
      const scaleOf = new Float32Array(rows * cols).fill(1);
      const bins = 1024;
      const hist = new Uint32Array(bins);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const k = r * cols + c;
          const kBase = kept[k] ?? 0;
          const kClosed = closed[k] ?? kBase;
          const fAmt = Math.min(1, fillOf(k) * level);
          const target = kBase + (Math.max(kBase, kClosed) - kBase) * fAmt;
          if (target <= 0 || target >= 0.999) continue;
          hist.fill(0);
          for (let j = 0; j < cellSize; j++) {
            const rowOff = (r * cellSize + j) * nw + c * cellSize;
            for (let i = 0; i < cellSize; i++) {
              hist[Math.min(bins - 1, Math.floor(nextAlpha[rowOff + i] * bins))]++;
            }
          }
          const needCount = Math.max(1, Math.round(target * cellSize * cellSize));
          let seen = 0;
          let b = bins - 1;
          for (; b > 0; b--) {
            seen += hist[b];
            if (seen >= needCount) break;
          }
          const at = Math.max(b / bins, 1 / 255);
          scaleOf[k] = Math.min(8, Math.max(0.25, cut / at));
        }
      }
      for (let j = 0; j < nh; j++) {
        const rowCell = Math.floor(j / cellSize) * cols;
        for (let i = 0; i < nw; i++) {
          const a = nextAlpha[j * nw + i] * scaleOf[rowCell + Math.floor(i / cellSize)];
          data[(j * nw + i) * 4 + 3] = Math.round(Math.min(1, a) * 255);
        }
      }
    } else {
      const prev = levels[levels.length - 1];
      for (let j = 0; j < nh; j++) {
        const j0 = Math.min(h - 1, j * 2);
        const j1 = Math.min(h - 1, j * 2 + 1);
        for (let i = 0; i < nw; i++) {
          const i0 = Math.min(w - 1, i * 2);
          const i1 = Math.min(w - 1, i * 2 + 1);
          const pa = prev.data;
          data[(j * nw + i) * 4 + 3] = Math.round(
            (pa[(j0 * w + i0) * 4 + 3] + pa[(j0 * w + i1) * 4 + 3] + pa[(j1 * w + i0) * 4 + 3] + pa[(j1 * w + i1) * 4 + 3]) / 4,
          );
        }
      }
    }

    levels.push({ data, width: nw, height: nh });
    alpha = nextAlpha;
    rgb = data;
    w = nw;
    h = nh;
  }

  return levels;
}
