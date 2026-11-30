// Compute-driven software visibility buffer (atomicMax u32 depth + packed
// HDR RGB) for zero-overdraw sub-pixel distant forests.
//
// Plain arithmetic, no three: the tests read it as it is.

/** Bits allocated to reversed-Z depth in the packed u32 pixel (MSB). */
export const VIS_DEPTH_BITS = 14;
export const VIS_DEPTH_MAX = (1 << VIS_DEPTH_BITS) - 1; // 16383
/** Bits allocated per colour channel in packed-colour legacy helper (6 bits each -> 18 bits total). */
export const VIS_CHAN_BITS = 6;
export const VIS_CHAN_MAX = (1 << VIS_CHAN_BITS) - 1; // 63
/** Bits allocated to the compact splat index in the true deferred visibility buffer (LSB). */
export const VIS_ID_BITS = 18;
export const VIS_ID_MAX = (1 << VIS_ID_BITS) - 1; // 262143
/** Screen-space resolve tile size, compute patch size, and micro-tree binning threshold (px). */
export const VIS_TILE_SIZE = 16;
export const VIS_PATCH_SIZE = 8;
export const VIS_MICRO_MAX = 6;

/**
 * Encode positive view-space depth `zc` into logarithmic reversed-Z `[0, 1]`
 * across `[zMin, zMax]` (`1` = near `zMin`, `0` = far `zMax`) so 14-bit `atomicMax`
 * preserves sub-metre depth resolution at hundreds of metres without collapsing.
 */
export function encodeVisLogDepth(zc: number, zMin: number, zMax: number): number {
  const lo = Math.max(1e-3, zMin);
  const hi = Math.max(lo * 1.01, zMax);
  const t = Math.log2(Math.max(zc, lo) / lo) / Math.log2(hi / lo);
  return Math.min(1, Math.max(0, 1 - t));
}

/** Inverse of `encodeVisLogDepth`: recover view-space depth `zc` from `[0, 1]`. */
export function decodeVisLogDepth(depth01: number, zMin: number, zMax: number): number {
  const lo = Math.max(1e-3, zMin);
  const hi = Math.max(lo * 1.01, zMax);
  const t = Math.min(1, Math.max(0, 1 - depth01));
  return lo * Math.pow(2, t * Math.log2(hi / lo));
}

/**
 * Pack reversed-Z `depth01` (1 = near, 0 = far) and linear HDR RGB into a single
 * unsigned 32-bit integer so `atomicMax` always keeps the nearest visible fragment.
 * `depth01` is clamped to at least 1/VIS_DEPTH_MAX so 0 unambiguously means empty sky.
 */
export function packVisSample(depth01: number, r: number, g: number, b: number): number {
  const d = Math.min(VIS_DEPTH_MAX, Math.max(1, Math.round(Math.min(1, Math.max(0, depth01)) * VIS_DEPTH_MAX)));
  const enc = (c: number) => {
    const x = Math.max(0, c);
    return Math.min(VIS_CHAN_MAX, Math.max(0, Math.round(Math.sqrt(x / (1 + x)) * VIS_CHAN_MAX)));
  };
  const r6 = enc(r);
  const g6 = enc(g);
  const b6 = enc(b);
  return (((d << 18) | (r6 << 12) | (g6 << 6) | b6) >>> 0);
}

export interface VisSample {
  hit: boolean;
  depth01: number;
  r: number;
  g: number;
  b: number;
}

/** Unpack a 32-bit visibility sample back into reversed-Z `depth01` and linear RGB. */
export function unpackVisSample(packed: number): VisSample {
  const u = packed >>> 0;
  const d = (u >>> 18) & VIS_DEPTH_MAX;
  if (d === 0) return { hit: false, depth01: 0, r: 0, g: 0, b: 0 };
  const dec = (q: number) => {
    const t = q / VIS_CHAN_MAX;
    const t2 = t * t;
    return t2 / Math.max(1 - t2, 1 / 512);
  };
  return {
    hit: true,
    depth01: d / VIS_DEPTH_MAX,
    r: dec((u >>> 12) & VIS_CHAN_MAX),
    g: dec((u >>> 6) & VIS_CHAN_MAX),
    b: dec(u & VIS_CHAN_MAX),
  };
}

export interface VisSplatSprite {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth01: number;
  r: number;
  g: number;
  b: number;
  alphaTest?: (u: number, v: number) => boolean;
}

/**
 * Reference CPU software visibility rasterizer using unsigned `Math.max` per pixel,
 * matching the WebGPU `atomicMax` compute kernel.
 */
export function splatTreesVisibilityCpu(buf: Uint32Array, width: number, height: number, sprites: readonly VisSplatSprite[]): void {
  for (const s of sprites) {
    const ix0 = Math.max(0, Math.floor(s.x0));
    const ix1 = Math.min(width - 1, Math.floor(s.x1));
    const iy0 = Math.max(0, Math.floor(s.y0));
    const iy1 = Math.min(height - 1, Math.floor(s.y1));
    const spanX = Math.max(1e-4, s.x1 - s.x0);
    const spanY = Math.max(1e-4, s.y1 - s.y0);
    const packed = packVisSample(s.depth01, s.r, s.g, s.b);
    for (let y = iy0; y <= iy1; y++) {
      const v = (y + 0.5 - s.y0) / spanY;
      for (let x = ix0; x <= ix1; x++) {
        const u = (x + 0.5 - s.x0) / spanX;
        if (s.alphaTest && !s.alphaTest(u, v)) continue;
        const idx = y * width + x;
        if (packed > buf[idx]) buf[idx] = packed;
      }
    }
  }
}

export interface VisIdSample {
  hit: boolean;
  depth01: number;
  splatIdx: number;
}

/**
 * Pack 14-bit reversed-Z `depth01` (1 = near, 0 = far) and 18-bit `splatIdx` into
 * a single `u32` so `atomicMax` always keeps the nearest visible fragment (`0` = sky).
 */
export function packVisId(depth01: number, splatIdx: number): number {
  const d = Math.min(VIS_DEPTH_MAX, Math.max(1, Math.round(Math.min(1, Math.max(0, depth01)) * VIS_DEPTH_MAX)));
  return (((d << VIS_ID_BITS) | (splatIdx & VIS_ID_MAX)) >>> 0);
}

/** Unpack a 32-bit deferred visibility sample back into reversed-Z `depth01` and `splatIdx`. */
export function unpackVisId(packed: number): VisIdSample {
  const u = packed >>> 0;
  const d = (u >>> VIS_ID_BITS) & VIS_DEPTH_MAX;
  if (d === 0) return { hit: false, depth01: 0, splatIdx: 0 };
  return {
    hit: true,
    depth01: d / VIS_DEPTH_MAX,
    splatIdx: u & VIS_ID_MAX,
  };
}

/**
 * Precompute quantized logarithmic depth terms for a 3D hemispherical crown dome:
 * `d14Center` at `zc`, plus linearized front-hemisphere delta `d14Dome` for `0.45 * rWorld`.
 */
export function visDomeLinearTerms(
  zc: number,
  rWorld: number,
  zMin: number,
  zMax: number,
): { d14Center: number; d14Dome: number } {
  const lo = Math.max(1e-3, zMin);
  const hi = Math.max(lo * 1.01, zMax);
  const logSpan = Math.log2(hi / lo);
  const zClamped = Math.max(zc, lo);
  const d01Center = Math.min(1, Math.max(0, 1 - Math.log2(zClamped / lo) / logSpan));
  return {
    d14Center: d01Center * VIS_DEPTH_MAX,
    d14Dome: (VIS_DEPTH_MAX * 0.45 * rWorld) / (zClamped * Math.LN2 * logSpan),
  };
}

/** Evaluate 14-bit quantized dome depth at normalized billboard offset `(lx, ly)` in `[-1, 1]^2`. */
export function evalVisDomeD14(d14Center: number, d14Dome: number, lx: number, ly: number): number {
  const dome = Math.max(0, 1 - 0.65 * (lx * lx + ly * ly));
  return Math.min(VIS_DEPTH_MAX, Math.max(1, Math.round(d14Center + d14Dome * dome)));
}

export interface VisIdSprite {
  cxPx: number;
  cyPx: number;
  halfPxX: number;
  halfPxY: number;
  d14Center: number;
  d14Dome: number;
  alphaTest?: (lx: number, ly: number) => boolean;
}

export interface TiledVisState {
  width: number;
  height: number;
  tilesX: number;
  tilesY: number;
  vis: Uint32Array;
  tileFlags: Uint8Array;
  activeTiles: number[];
}

/** Create a reusable CPU state mirroring the GPU dirty-tile clear + `16x16` active-tile list. */
export function createTiledVisBufferCpu(width: number, height: number): TiledVisState {
  const tilesX = Math.ceil(width / VIS_TILE_SIZE);
  const tilesY = Math.ceil(height / VIS_TILE_SIZE);
  return {
    width,
    height,
    tilesX,
    tilesY,
    vis: new Uint32Array(width * height),
    tileFlags: new Uint8Array(tilesX * tilesY),
    activeTiles: [],
  };
}

/**
 * Reference CPU simulator of the tiled deferred visibility buffer pipeline:
 * 1) Dirty-clears only previously active `16x16` tiles;
 * 2) Bins sprites into micro (`<= 6x6`) vs aligned `8x8` macro patches;
 * 3) Rasterizes macro patches before micro sprites with early depth check and `prev === 0` tile marking.
 */
export function splatTiledVisBufferCpu(
  state: TiledVisState,
  sprites: readonly VisIdSprite[],
): { vis: Uint32Array; activeTiles: readonly number[] } {
  const { width, height, tilesX, vis, tileFlags } = state;

  // 1. Dirty-tile clear from previous frame.
  for (const tileIdx of state.activeTiles) {
    const ty = Math.floor(tileIdx / tilesX);
    const tx = tileIdx - ty * tilesX;
    const xEnd = Math.min(width, (tx + 1) * VIS_TILE_SIZE);
    const yEnd = Math.min(height, (ty + 1) * VIS_TILE_SIZE);
    for (let y = ty * VIS_TILE_SIZE; y < yEnd; y++) {
      vis.fill(0, y * width + tx * VIS_TILE_SIZE, y * width + xEnd);
    }
    tileFlags[tileIdx] = 0;
  }
  state.activeTiles = [];

  // 2. Bin into micro sprites and 8x8 macro patches.
  const micro: { idx: number; sx0: number; sx1: number; sy0: number; sy1: number }[] = [];
  const patches: { idx: number; gx: number; gy: number }[] = [];
  for (let i = 0; i < Math.min(sprites.length, VIS_ID_MAX + 1); i++) {
    const s = sprites[i];
    const sx0 = Math.max(0, Math.floor(s.cxPx - s.halfPxX));
    const sx1 = Math.min(width - 1, Math.floor(s.cxPx + s.halfPxX));
    const sy0 = Math.max(0, Math.floor(s.cyPx - s.halfPxY));
    const sy1 = Math.min(height - 1, Math.floor(s.cyPx + s.halfPxY));
    const spanW = sx1 - sx0 + 1;
    const spanH = sy1 - sy0 + 1;
    if (spanW <= 0 || spanH <= 0) continue;
    if (spanW <= VIS_MICRO_MAX && spanH <= VIS_MICRO_MAX) {
      micro.push({ idx: i, sx0, sx1, sy0, sy1 });
    } else {
      const gx0 = sx0 >> 3;
      const gx1 = sx1 >> 3;
      const gy0 = sy0 >> 3;
      const gy1 = sy1 >> 3;
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) patches.push({ idx: i, gx, gy });
      }
    }
  }

  const invHalfX = (s: VisIdSprite) => 1 / Math.max(0.5, s.halfPxX);
  const invHalfY = (s: VisIdSprite) => 1 / Math.max(0.5, s.halfPxY);

  const splatPixel = (idx: number, x: number, y: number) => {
    const s = sprites[idx];
    const lx = (x + 0.5 - s.cxPx) * invHalfX(s);
    const ly = (s.cyPx - (y + 0.5)) * invHalfY(s);
    if (Math.abs(lx) > 1 || Math.abs(ly) > 1) return;
    const d14 = evalVisDomeD14(s.d14Center, s.d14Dome, lx, ly);
    const packed = ((d14 << VIS_ID_BITS) | (idx & VIS_ID_MAX)) >>> 0;
    const pixIdx = y * width + x;
    if (vis[pixIdx] >= packed) return;
    if (s.alphaTest && !s.alphaTest(lx, ly)) return;
    const prev = vis[pixIdx];
    if (packed > prev) vis[pixIdx] = packed;
    if (prev === 0) {
      const tileIdx = (y >> 4) * tilesX + (x >> 4);
      if (tileFlags[tileIdx] === 0) {
        tileFlags[tileIdx] = 1;
        state.activeTiles.push(tileIdx);
      }
    }
  };

  // 3a. Macro patches first.
  for (const p of patches) {
    const xEnd = Math.min(width, (p.gx + 1) * VIS_PATCH_SIZE);
    const yEnd = Math.min(height, (p.gy + 1) * VIS_PATCH_SIZE);
    for (let y = p.gy * VIS_PATCH_SIZE; y < yEnd; y++) {
      for (let x = p.gx * VIS_PATCH_SIZE; x < xEnd; x++) splatPixel(p.idx, x, y);
    }
  }

  // 3b. Micro sprites second.
  for (const m of micro) {
    for (let y = m.sy0; y <= m.sy1; y++) {
      for (let x = m.sx0; x <= m.sx1; x++) splatPixel(m.idx, x, y);
    }
  }

  return { vis, activeTiles: state.activeTiles };
}
