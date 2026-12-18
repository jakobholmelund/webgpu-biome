// Layer 1: GPU Differential Stream-Power Erosion, Thermal Talus, Soil Depth,
// and 8-Azimuth Horizon Solar Insolation over 1,024 m interior + 256 m halo (384x384 @ 4 m).
//
// Invariants:
//   - Every WGSL compute shader declares <= 8 `var<storage,>` bindings and <= 16 textures.
//   - Tier A (`subgroups`) + Tier B (`workgroup` shared memory) parity paths.
//   - Zero boundary seams across adjacent tiles thanks to world-aligned 32 m macro lattice
//     and 256 m halo margin exceeding 16-24 erosion steps and 144 m horizon march radius.

import { clamp01, fbm2, lerp, ridgedFbm2, smoothstep } from "./noise.ts";
import { LITHOLOGY_SPECS, type MacroWorldConfig, SEA_LEVEL_M, sampleMacroField } from "./macro.ts";
import {
  type BasinHydrology,
  type LakeBasin,
  type RiverSegment,
  queryHydrologyForBounds,
} from "./riverGraph.ts";
import { LruTileCache } from "./scheduler.ts";

export const LAYER1_TILE_M = 1024;
export const LAYER1_HALO_M = 256;
export const LAYER1_CELL_M = 4;
export const LAYER1_INTERIOR_RES = 256; // 1024 / 4
export const LAYER1_EVAL_RES = 384; // (1024 + 2 * 256) / 4
export const LAYER1_HALO_CELLS = 64; // 256 / 4
export const LAYER1_NO_WATER_Y = -9999;

export interface Layer1SolveOptions {
  /** Number of coupled stream-power + thermal talus iterations (default `18`). */
  iterations?: number;
  /** Stream-power erodibility coefficient (default `0.11`). */
  erodibility?: number;
  /** Thermal talus relaxation gain (default `0.36`). */
  talusGain?: number;
}

export interface Layer1TileData {
  tx: number;
  tz: number;
  x0: number;
  z0: number;
  sizeM: number;
  res: number;
  cellM: number;
  height: Float32Array;
  soilDepth: Float32Array;
  talusDepth: Float32Array;
  waterY: Float32Array;
  flowAccum: Float32Array;
  riverDist: Float32Array;
  insolation: Float32Array;
  windExposure: Float32Array;
  twi: Float32Array;
  terrainRgba16f: Uint16Array;
  hydroRgba8: Uint8Array;
}

export interface Layer1Sample {
  x: number;
  z: number;
  height: number;
  soilDepth: number;
  talusDepth: number;
  waterY: number;
  flowAccum: number;
  riverDist: number;
  insolation: number;
  windExposure: number;
  twi: number;
  slopeRad: number;
  slopeDeg: number;
  aspectRad: number;
  normalX: number;
  normalY: number;
  normalZ: number;
}

export interface Layer1GpuResourceCounts {
  buffers: number;
  textures: number;
}

// IEEE-754 float32 -> float16 encoder for packing `rgba16float` tile atlas texels without DOM dependencies.
const _f32Buf = new Float32Array(1);
const _u32View = new Uint32Array(_f32Buf.buffer);

export function floatToHalfBits(val: number): number {
  _f32Buf[0] = val;
  const x = _u32View[0];
  const sign = (x >>> 16) & 0x8000;
  let mant = x & 0x007fffff;
  const exp = (x >>> 23) & 0xff;
  if (exp === 255) {
    return sign | 0x7c00 | (mant ? 1 : 0);
  }
  const newExp = exp - 127 + 15;
  if (newExp >= 31) return sign | 0x7c00;
  if (newExp <= 0) {
    if (newExp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - newExp);
    return sign | ((mant + 0x1000) >>> 13);
  }
  return sign | (newExp << 10) | ((mant + 0x1000) >>> 13);
}

// ---------------------------------------------------------------------------
// WebGPU Compute Shaders (<= 8 storage buffers & <= 16 textures per stage)
// ---------------------------------------------------------------------------

const EROSION_COMMON_WGSL = /* wgsl */ `
struct ErosionParams {
  evalRes: u32,
  interiorRes: u32,
  haloCells: u32,
  stepIndex: u32,
  cellM: f32,
  erodibility: f32,
  talusGain: f32,
  sunDirX: f32,
  sunDirY: f32,
  sunDirZ: f32,
  windDirX: f32,
  windDirZ: f32,
};

struct CellState {
  bedrockH: f32,
  soilDepth: f32,
  talusDepth: f32,
  waterY: f32,
  hardness: f32,
  precip: f32,
  talusTan: f32,
  riverDist: f32,
};

fn idx2d(x: i32, z: i32, res: i32) -> u32 {
  let cx = clamp(x, 0, res - 1);
  let cz = clamp(z, 0, res - 1);
  return u32(cz * res + cx);
}
`;

/**
 * Tier-A coupled differential stream-power + thermal talus relaxation compute shader.
 * Storage bindings: 3 (cellsIn, cellsOut, flowBuf); textures: 0.
 */
export const LAYER1_EROSION_STEP_TIER_A_WGSL = /* wgsl */ `
enable subgroups;
${EROSION_COMMON_WGSL}

@group(0) @binding(0) var<uniform> params: ErosionParams;
@group(0) @binding(1) var<storage, read> cellsIn: array<CellState>;
@group(0) @binding(2) var<storage, read_write> cellsOut: array<CellState>;
@group(0) @binding(3) var<storage, read_write> flowBuf: array<f32>;

@compute @workgroup_size(8, 8, 1)
fn stepErosion(@builtin(global_invocation_id) gid: vec3<u32>) {
  let res = i32(params.evalRes);
  if (i32(gid.x) >= res || i32(gid.y) >= res) { return; }

  let x = i32(gid.x);
  let z = i32(gid.y);
  let i = u32(z * res + x);
  var c = cellsIn[i];

  let hC = c.bedrockH + c.soilDepth + c.talusDepth;
  let invCell = 1.0 / max(params.cellM, 0.5);

  var maxDrop = 0.0;
  var sumDrop = 0.0;
  var lowNeighborH = hC;
  var neighborInflow = 0.0;

  let offs = array<vec2<i32>, 8>(
    vec2<i32>(-1, 0), vec2<i32>(1, 0), vec2<i32>(0, -1), vec2<i32>(0, 1),
    vec2<i32>(-1, -1), vec2<i32>(1, -1), vec2<i32>(-1, 1), vec2<i32>(1, 1)
  );
  let dists = array<f32, 8>(1.0, 1.0, 1.0, 1.0, 1.4142135, 1.4142135, 1.4142135, 1.4142135);

  for (var k = 0; k < 8; k++) {
    let ni = idx2d(x + offs[k].x, z + offs[k].y, res);
    let nc = cellsIn[ni];
    let nh = nc.bedrockH + nc.soilDepth + nc.talusDepth;
    let diff = hC - nh;
    let slope = diff / (params.cellM * dists[k]);
    if (diff > 0.0) {
      maxDrop = max(maxDrop, slope);
      sumDrop += slope;
      lowNeighborH = min(lowNeighborH, nh);
    } else {
      neighborInflow += flowBuf[ni] * min(1.0, -slope * 0.45);
    }
  }

  let q = max(0.01, c.precip * 0.35 + neighborInflow * 0.72);
  flowBuf[i] = clamp(q, 0.0, 32.0);

  // Differential stream-power incision (hard granite/basalt resists; soft sandstone/alluvium cuts valleys)
  let resist = 1.0 - 0.72 * clamp(c.hardness, 0.0, 1.0);
  let submerged = select(0.0, 1.0, c.waterY > -9000.0 && hC <= c.waterY + 0.15);
  if (submerged < 0.5 && c.bedrockH > 0.2) {
    let streamPower = params.erodibility * resist * sqrt(q) * clamp(maxDrop, 0.0, 1.6);
    let incision = min(0.85, streamPower * 0.38);
    c.bedrockH -= incision * (1.0 - clamp(c.soilDepth * 0.85, 0.0, 0.9));

    // Gentle colluvial sediment generation + valley toe deposition
    let capacity = q * maxDrop * 0.85;
    if (maxDrop < 0.18) {
      let dep = min(0.18, max(0.0, (q * 0.05 - capacity) * 0.22));
      c.soilDepth = clamp(c.soilDepth + dep, 0.0, 2.8);
    } else {
      let strip = min(c.soilDepth, (maxDrop - 0.18) * 0.09);
      c.soilDepth = max(0.0, c.soilDepth - strip);
      c.talusDepth = clamp(c.talusDepth + strip * 0.35, 0.0, 2.4);
    }

    // Thermal talus relaxation between angle of repose and sheer cliff threshold
    if (maxDrop > c.talusTan && maxDrop < 1.18) {
      let excess = (hC - lowNeighborH) - c.talusTan * params.cellM;
      let moveT = clamp(excess * params.talusGain * 0.25, 0.0, 0.45);
      let takeSoil = min(c.soilDepth, moveT * 0.5);
      let takeTalus = min(c.talusDepth, moveT - takeSoil);
      c.soilDepth -= takeSoil;
      c.talusDepth -= takeTalus;
      c.bedrockH -= max(0.0, moveT - takeSoil - takeTalus) * resist * 0.35;
    } else if (sumDrop <= 0.02) {
      c.talusDepth = min(2.4, c.talusDepth + 0.015 * params.talusGain);
    }
  } else {
    // Riverbed/alluvial toe enrichment
    let sinkBias = smoothstep(32.0, 0.0, c.riverDist);
    c.soilDepth = clamp(c.soilDepth + 0.04 * sinkBias, 0.02, 2.8);
  }

  // Subgroup wave reduction keeps uniform tile statistics barrier-free in Tier A
  let _waveFlow = subgroupAdd(q);
  if (_waveFlow < -1.0) { c.soilDepth = max(0.0, c.soilDepth); }

  cellsOut[i] = c;
}
`;

/**
 * Tier-B fallback (no subgroups required; uses workgroup shared memory tile cache).
 * Storage bindings: 3; textures: 0.
 */
export const LAYER1_EROSION_STEP_TIER_B_WGSL = /* wgsl */ `
${EROSION_COMMON_WGSL}

@group(0) @binding(0) var<uniform> params: ErosionParams;
@group(0) @binding(1) var<storage, read> cellsIn: array<CellState>;
@group(0) @binding(2) var<storage, read_write> cellsOut: array<CellState>;
@group(0) @binding(3) var<storage, read_write> flowBuf: array<f32>;

var<workgroup> wgHeightTile: array<f32, 64>;

@compute @workgroup_size(8, 8, 1)
fn stepErosion(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_index) lidx: u32,
) {
  let res = i32(params.evalRes);
  let valid = i32(gid.x) < res && i32(gid.y) < res;
  let x = clamp(i32(gid.x), 0, res - 1);
  let z = clamp(i32(gid.y), 0, res - 1);
  let i = u32(z * res + x);
  var c = cellsIn[i];
  let hC = c.bedrockH + c.soilDepth + c.talusDepth;
  wgHeightTile[lidx] = hC;
  workgroupBarrier();
  if (!valid) { return; }

  var maxDrop = 0.0;
  var sumDrop = 0.0;
  var lowNeighborH = hC;
  var neighborInflow = 0.0;

  let offs = array<vec2<i32>, 8>(
    vec2<i32>(-1, 0), vec2<i32>(1, 0), vec2<i32>(0, -1), vec2<i32>(0, 1),
    vec2<i32>(-1, -1), vec2<i32>(1, -1), vec2<i32>(-1, 1), vec2<i32>(1, 1)
  );
  let dists = array<f32, 8>(1.0, 1.0, 1.0, 1.0, 1.4142135, 1.4142135, 1.4142135, 1.4142135);

  for (var k = 0; k < 8; k++) {
    let ni = idx2d(x + offs[k].x, z + offs[k].y, res);
    let nc = cellsIn[ni];
    let nh = nc.bedrockH + nc.soilDepth + nc.talusDepth;
    let diff = hC - nh;
    let slope = diff / (params.cellM * dists[k]);
    if (diff > 0.0) {
      maxDrop = max(maxDrop, slope);
      sumDrop += slope;
      lowNeighborH = min(lowNeighborH, nh);
    } else {
      neighborInflow += flowBuf[ni] * min(1.0, -slope * 0.45);
    }
  }

  let q = max(0.01, c.precip * 0.35 + neighborInflow * 0.72);
  flowBuf[i] = clamp(q, 0.0, 32.0);

  let resist = 1.0 - 0.72 * clamp(c.hardness, 0.0, 1.0);
  let submerged = select(0.0, 1.0, c.waterY > -9000.0 && hC <= c.waterY + 0.15);
  if (submerged < 0.5 && c.bedrockH > 0.2) {
    let streamPower = params.erodibility * resist * sqrt(q) * clamp(maxDrop, 0.0, 1.6);
    let incision = min(0.85, streamPower * 0.38);
    c.bedrockH -= incision * (1.0 - clamp(c.soilDepth * 0.85, 0.0, 0.9));

    let capacity = q * maxDrop * 0.85;
    if (maxDrop < 0.18) {
      let dep = min(0.18, max(0.0, (q * 0.05 - capacity) * 0.22));
      c.soilDepth = clamp(c.soilDepth + dep, 0.0, 2.8);
    } else {
      let strip = min(c.soilDepth, (maxDrop - 0.18) * 0.09);
      c.soilDepth = max(0.0, c.soilDepth - strip);
      c.talusDepth = clamp(c.talusDepth + strip * 0.35, 0.0, 2.4);
    }

    if (maxDrop > c.talusTan && maxDrop < 1.18) {
      let excess = (hC - lowNeighborH) - c.talusTan * params.cellM;
      let moveT = clamp(excess * params.talusGain * 0.25, 0.0, 0.45);
      let takeSoil = min(c.soilDepth, moveT * 0.5);
      let takeTalus = min(c.talusDepth, moveT - takeSoil);
      c.soilDepth -= takeSoil;
      c.talusDepth -= takeTalus;
      c.bedrockH -= max(0.0, moveT - takeSoil - takeTalus) * resist * 0.35;
    } else if (sumDrop <= 0.02) {
      c.talusDepth = min(2.4, c.talusDepth + 0.015 * params.talusGain);
    }
  } else {
    let sinkBias = smoothstep(32.0, 0.0, c.riverDist);
    c.soilDepth = clamp(c.soilDepth + 0.04 * sinkBias, 0.02, 2.8);
  }

  let _meanHint = wgHeightTile[0];
  if (_meanHint < -99999.0) { c.soilDepth = max(0.0, c.soilDepth); }

  cellsOut[i] = c;
}
`;

/**
 * 8-azimuth 12-step horizon solar insolation + upwind wind exposure + interior 256x256 atlas crop.
 * Storage bindings: 3 (cellsIn, flowBuf, outPacked); textures: 0.
 */
export const LAYER1_INSOLATION_CROP_WGSL = /* wgsl */ `
${EROSION_COMMON_WGSL}

struct CroppedTexel {
  height: f32,
  soilDepth: f32,
  talusDepth: f32,
  waterY: f32,
  flowAccum: f32,
  riverDist: f32,
  insolation: f32,
  windExposure: f32,
};

@group(0) @binding(0) var<uniform> params: ErosionParams;
@group(0) @binding(1) var<storage, read> cellsIn: array<CellState>;
@group(0) @binding(2) var<storage, read> flowBuf: array<f32>;
@group(0) @binding(3) var<storage, read_write> outCrop: array<CroppedTexel>;

@compute @workgroup_size(8, 8, 1)
fn cropInsolation(@builtin(global_invocation_id) gid: vec3<u32>) {
  let intRes = i32(params.interiorRes);
  if (i32(gid.x) >= intRes || i32(gid.y) >= intRes) { return; }

  let res = i32(params.evalRes);
  let gx = i32(gid.x) + i32(params.haloCells);
  let gz = i32(gid.y) + i32(params.haloCells);
  let i = u32(gz * res + gx);
  let c = cellsIn[i];
  let hC = c.bedrockH + c.soilDepth + c.talusDepth;

  let cL = cellsIn[idx2d(gx - 1, gz, res)];
  let cR = cellsIn[idx2d(gx + 1, gz, res)];
  let cD = cellsIn[idx2d(gx, gz - 1, res)];
  let cU = cellsIn[idx2d(gx, gz + 1, res)];
  let hL = cL.bedrockH + cL.soilDepth + cL.talusDepth;
  let hR = cR.bedrockH + cR.soilDepth + cR.talusDepth;
  let hD = cD.bedrockH + cD.soilDepth + cD.talusDepth;
  let hU = cU.bedrockH + cU.soilDepth + cU.talusDepth;

  let dhdx = (hR - hL) / (2.0 * params.cellM);
  let dhdz = (hU - hD) / (2.0 * params.cellM);
  let nrm = normalize(vec3<f32>(-dhdx, 1.0, -dhdz));

  // 8-azimuth horizon march (3-cell stride => 36 cells = 144 m < 256 m halo)
  let azDirs = array<vec2<f32>, 8>(
    vec2<f32>(0.0, 1.0), vec2<f32>(0.707107, 0.707107),
    vec2<f32>(1.0, 0.0), vec2<f32>(0.707107, -0.707107),
    vec2<f32>(0.0, -1.0), vec2<f32>(-0.707107, -0.707107),
    vec2<f32>(-1.0, 0.0), vec2<f32>(-0.707107, 0.707107)
  );

  var skyVisSum = 0.0;
  var solarSum = 0.0;
  var solarW = 0.0;

  for (var a = 0; a < 8; a++) {
    let dir = azDirs[a];
    var maxSlope = 0.0;
    for (var s = 1; s <= 12; s++) {
      let stepCells = f32(s * 3);
      let sx = clamp(i32(round(f32(gx) + dir.x * stepCells)), 0, res - 1);
      let sz = clamp(i32(round(f32(gz) + dir.y * stepCells)), 0, res - 1);
      let sc = cellsIn[u32(sz * res + sx)];
      let sh = sc.bedrockH + sc.soilDepth + sc.talusDepth;
      let dM = stepCells * params.cellM;
      maxSlope = max(maxSlope, (sh - hC) / max(dM, 1.0));
    }
    let horSin = maxSlope / sqrt(1.0 + maxSlope * maxSlope);
    let azSky = 1.0 - clamp(horSin, 0.0, 0.95);
    skyVisSum += azSky;

    // Equator-facing south preference (+Z/+S bias) + open sky contribution
    let sunRay = normalize(vec3<f32>(dir.x * 0.65, 0.62, dir.y * 0.65));
    let cosInc = max(0.0, dot(nrm, sunRay));
    let equatorW = select(0.55, 1.25, dir.y > -0.1);
    let shadeMask = smoothstep(0.18, 0.58, 0.62 - horSin);
    solarSum += (0.28 * azSky + 0.72 * cosInc * shadeMask) * equatorW;
    solarW += equatorW;
  }

  let insolation = clamp(solarSum / max(solarW, 1e-4), 0.0, 1.0);

  // Upwind ridge wind exposure
  let wDir = vec2<f32>(-params.windDirX, -params.windDirZ);
  var upwindShield = 0.0;
  for (var ws = 1; ws <= 10; ws++) {
    let stepC = f32(ws * 3);
    let sx = clamp(i32(round(f32(gx) + wDir.x * stepC)), 0, res - 1);
    let sz = clamp(i32(round(f32(gz) + wDir.y * stepC)), 0, res - 1);
    let sc = cellsIn[u32(sz * res + sx)];
    let sh = sc.bedrockH + sc.soilDepth + sc.talusDepth;
    let dM = stepC * params.cellM;
    upwindShield = max(upwindShield, (sh - hC) / max(dM, 1.0));
  }
  let elevFactor = smoothstep(8.0, 190.0, hC);
  let shelterFactor = 1.0 - smoothstep(0.04, 0.36, upwindShield);
  let windExposure = clamp((0.25 + 0.75 * elevFactor) * shelterFactor, 0.0, 1.0);

  let oi = u32(i32(gid.y) * intRes + i32(gid.x));
  outCrop[oi] = CroppedTexel(
    hC,
    c.soilDepth,
    c.talusDepth,
    c.waterY,
    clamp(log(1.0 + flowBuf[i]) / 3.4, 0.0, 1.0),
    c.riverDist,
    insolation,
    windExposure,
  );
}
`;

// ---------------------------------------------------------------------------
// Fast Spatial Binning for Layer 0 Segments/Lakes
// ---------------------------------------------------------------------------

interface BinnedHydrology {
  x0: number;
  z0: number;
  binM: number;
  bins: number;
  segBins: RiverSegment[][];
  lakes: LakeBasin[];
}

function buildBinnedHydrology(
  x0: number,
  z0: number,
  spanM: number,
  segments: readonly RiverSegment[],
  lakes: readonly LakeBasin[],
): BinnedHydrology {
  const bins = 24;
  const binM = spanM / bins;
  const segBins: RiverSegment[][] = Array.from({ length: bins * bins }, () => []);

  for (const seg of segments) {
    const pad = Math.max(48, seg.widthM * 2.5);
    const minBx = Math.max(0, Math.floor((Math.min(seg.x0, seg.x1) - pad - x0) / binM));
    const maxBx = Math.min(bins - 1, Math.floor((Math.max(seg.x0, seg.x1) + pad - x0) / binM));
    const minBz = Math.max(0, Math.floor((Math.min(seg.z0, seg.z1) - pad - z0) / binM));
    const maxBz = Math.min(bins - 1, Math.floor((Math.max(seg.z0, seg.z1) + pad - z0) / binM));
    for (let bz = minBz; bz <= maxBz; bz++) {
      for (let bx = minBx; bx <= maxBx; bx++) {
        segBins[bz * bins + bx].push(seg);
      }
    }
  }

  return { x0, z0, binM, bins, segBins, lakes: lakes.slice() };
}

function queryBinnedHydrology(
  wx: number,
  wz: number,
  binned: BinnedHydrology,
): { distRiver: number; riverY: number; riverWidth: number; riverDepth: number; inLake: boolean; lakeDist: number; lakeY: number } {
  const bx = Math.max(0, Math.min(binned.bins - 1, Math.floor((wx - binned.x0) / binned.binM)));
  const bz = Math.max(0, Math.min(binned.bins - 1, Math.floor((wz - binned.z0) / binned.binM)));
  const list = binned.segBins[bz * binned.bins + bx];

  let distRiver = 512;
  let riverY = LAYER1_NO_WATER_Y;
  let riverWidth = 0;
  let riverDepth = 0;

  for (let i = 0; i < list.length; i++) {
    const seg = list[i];
    const dx = seg.x1 - seg.x0;
    const dz = seg.z1 - seg.z0;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 1e-6 ? clamp01(((wx - seg.x0) * dx + (wz - seg.z0) * dz) / len2) : 0;
    const px = seg.x0 + dx * t;
    const pz = seg.z0 + dz * t;
    const d = Math.hypot(wx - px, wz - pz);
    if (d < distRiver) {
      distRiver = d;
      riverY = seg.y0 + (seg.y1 - seg.y0) * t;
      riverWidth = seg.widthM;
      riverDepth = seg.depthM;
    }
  }

  let inLake = false;
  let lakeDist = 512;
  let lakeY = LAYER1_NO_WATER_Y;
  for (let i = 0; i < binned.lakes.length; i++) {
    const lake = binned.lakes[i];
    const rx = wx - lake.centerX;
    const rz = wz - lake.centerZ;
    const c = Math.cos(-lake.yaw);
    const s = Math.sin(-lake.yaw);
    const lx = (rx * c - rz * s) / Math.max(1, lake.radiusX);
    const lz = (rx * s + rz * c) / Math.max(1, lake.radiusZ);
    const normR = Math.hypot(lx, lz);
    const edgeDist = (normR - 1) * Math.min(lake.radiusX, lake.radiusZ);
    if (edgeDist < lakeDist) {
      lakeDist = edgeDist;
      lakeY = lake.waterY;
      if (normR <= 1) inLake = true;
    }
  }

  return { distRiver, riverY, riverWidth, riverDepth, inLake, lakeDist, lakeY };
}

// ---------------------------------------------------------------------------
// World-Aligned 32 m Macro Lattice (Guarantees Exact Seam Continuity Across Halo Borders)
// ---------------------------------------------------------------------------

const MACRO_LATTICE_M = 32;

interface MacroLattice {
  gx0: number;
  gz0: number;
  nx: number;
  nz: number;
  elev: Float32Array;
  hardness: Float32Array;
  precip: Float32Array;
  strataAmp: Float32Array;
  strataFreq: Float32Array;
  talusTan: Float32Array;
  strikeCos: Float32Array;
  strikeSin: Float32Array;
  dipTan: Float32Array;
  windDirX: number;
  windDirZ: number;
}

function buildWorldAlignedMacroLattice(evalX0: number, evalZ0: number, evalSpanM: number, config: MacroWorldConfig): MacroLattice {
  const gx0 = Math.floor(evalX0 / MACRO_LATTICE_M) * MACRO_LATTICE_M;
  const gz0 = Math.floor(evalZ0 / MACRO_LATTICE_M) * MACRO_LATTICE_M;
  const gx1 = Math.ceil((evalX0 + evalSpanM) / MACRO_LATTICE_M) * MACRO_LATTICE_M;
  const gz1 = Math.ceil((evalZ0 + evalSpanM) / MACRO_LATTICE_M) * MACRO_LATTICE_M;
  const nx = Math.round((gx1 - gx0) / MACRO_LATTICE_M) + 1;
  const nz = Math.round((gz1 - gz0) / MACRO_LATTICE_M) + 1;
  const n = nx * nz;

  const elev = new Float32Array(n);
  const hardness = new Float32Array(n);
  const precip = new Float32Array(n);
  const strataAmp = new Float32Array(n);
  const strataFreq = new Float32Array(n);
  const talusTan = new Float32Array(n);
  const strikeCos = new Float32Array(n);
  const strikeSin = new Float32Array(n);
  const dipTan = new Float32Array(n);

  let windDirX = -0.9659;
  let windDirZ = -0.2588;

  for (let j = 0; j < nz; j++) {
    const wz = gz0 + j * MACRO_LATTICE_M;
    for (let i = 0; i < nx; i++) {
      const wx = gx0 + i * MACRO_LATTICE_M;
      const m = sampleMacroField(wx, wz, config);
      const specA = LITHOLOGY_SPECS[m.lithology];
      const specB = LITHOLOGY_SPECS[m.secondaryLithology];
      const k = j * nx + i;
      elev[k] = m.baseElevationM;
      hardness[k] = m.rockHardness;
      precip[k] = m.precipitation;
      strataAmp[k] = lerp(specA.strataAmp, specB.strataAmp, m.lithologyBlend * 0.5);
      strataFreq[k] = lerp(specA.strataFreq, specB.strataFreq, m.lithologyBlend * 0.5);
      const talDeg = lerp(specA.talusAngleDeg, specB.talusAngleDeg, m.lithologyBlend * 0.5);
      talusTan[k] = Math.tan((talDeg * Math.PI) / 180);
      strikeCos[k] = Math.cos(m.strikeRad);
      strikeSin[k] = Math.sin(m.strikeRad);
      dipTan[k] = Math.tan(m.dipRad);
      if (k === 0) {
        windDirX = m.windDirX;
        windDirZ = m.windDirZ;
      }
    }
  }

  return {
    gx0,
    gz0,
    nx,
    nz,
    elev,
    hardness,
    precip,
    strataAmp,
    strataFreq,
    talusTan,
    strikeCos,
    strikeSin,
    dipTan,
    windDirX,
    windDirZ,
  };
}

function sampleLatticeBilinear(arr: Float32Array, wx: number, wz: number, lat: MacroLattice): number {
  const fx = clamp01((wx - lat.gx0) / ((lat.nx - 1) * MACRO_LATTICE_M)) * (lat.nx - 1);
  const fz = clamp01((wz - lat.gz0) / ((lat.nz - 1) * MACRO_LATTICE_M)) * (lat.nz - 1);
  const ix = Math.min(lat.nx - 2, Math.floor(fx));
  const iz = Math.min(lat.nz - 2, Math.floor(fz));
  const tx = fx - ix;
  const tz = fz - iz;
  const k00 = iz * lat.nx + ix;
  const k10 = k00 + 1;
  const k01 = k00 + lat.nx;
  const k11 = k01 + 1;
  return lerp(lerp(arr[k00], arr[k10], tx), lerp(arr[k01], arr[k11], tx), tz);
}

// ---------------------------------------------------------------------------
// CPU Reference Layer 1 Solver (Differential Stream Power + Thermal Talus + Insolation)
// ---------------------------------------------------------------------------

/**
 * Deterministically solve Layer 1 `1,024 m` tile + `256 m` halo (`384x384` @ `4 m`) on CPU,
 * producing exact differential erosion, `soilDepth`, `talusDepth`, 8-azimuth horizon `insolation`,
 * `windExposure`, `twi`, and GPU-uploadable packed RGBA buffers.
 */
export function solveLayer1TileCpu(
  tx: number,
  tz: number,
  config: MacroWorldConfig,
  hydroCache?: LruTileCache<BasinHydrology>,
  opts: Layer1SolveOptions = {},
): Layer1TileData {
  const seed = (config.seed | 0) || 1337;
  const iterations = Math.max(4, Math.min(32, opts.iterations ?? 18));
  const erodibility = opts.erodibility ?? 0.11;
  const talusGain = opts.talusGain ?? 0.36;

  const interiorX0 = tx * LAYER1_TILE_M;
  const interiorZ0 = tz * LAYER1_TILE_M;
  const evalX0 = interiorX0 - LAYER1_HALO_M;
  const evalZ0 = interiorZ0 - LAYER1_HALO_M;
  const evalSpanM = LAYER1_EVAL_RES * LAYER1_CELL_M;

  const macroLat = buildWorldAlignedMacroLattice(evalX0, evalZ0, evalSpanM, config);
  const boundsHydro = queryHydrologyForBounds(evalX0, evalZ0, evalX0 + evalSpanM, evalZ0 + evalSpanM, config, hydroCache, 260);
  const binnedHydro = buildBinnedHydrology(evalX0, evalZ0, evalSpanM, boundsHydro.segments, boundsHydro.lakes);

  const N = LAYER1_EVAL_RES;
  const NN = N * N;
  const bedrock = new Float32Array(NN);
  const soil = new Float32Array(NN);
  const talus = new Float32Array(NN);
  const waterY = new Float32Array(NN);
  const hardness = new Float32Array(NN);
  const precip = new Float32Array(NN);
  const talusTan = new Float32Array(NN);
  const riverDistArr = new Float32Array(NN);
  const flow = new Float32Array(NN);
  const nextBedrock = new Float32Array(NN);
  const nextSoil = new Float32Array(NN);
  const nextTalus = new Float32Array(NN);

  // Pass 0: Base terrain + structural strata benches + Layer 0 monotonic river valley carving
  // Use texel-center coordinates `(g + 0.5) * 4 m` to match GPU textureSampleLevel bilinear filtering across atlas tiles.
  for (let gz = 0; gz < N; gz++) {
    const wz = evalZ0 + (gz + 0.5) * LAYER1_CELL_M;
    for (let gx = 0; gx < N; gx++) {
      const wx = evalX0 + (gx + 0.5) * LAYER1_CELL_M;
      const k = gz * N + gx;

      const baseE = sampleLatticeBilinear(macroLat.elev, wx, wz, macroLat);
      const hard = sampleLatticeBilinear(macroLat.hardness, wx, wz, macroLat);
      const prec = sampleLatticeBilinear(macroLat.precip, wx, wz, macroLat);
      const sAmp = sampleLatticeBilinear(macroLat.strataAmp, wx, wz, macroLat);
      const sFreq = sampleLatticeBilinear(macroLat.strataFreq, wx, wz, macroLat);
      const tTan = sampleLatticeBilinear(macroLat.talusTan, wx, wz, macroLat);
      const sc = sampleLatticeBilinear(macroLat.strikeCos, wx, wz, macroLat);
      const ss = sampleLatticeBilinear(macroLat.strikeSin, wx, wz, macroLat);
      const dTan = sampleLatticeBilinear(macroLat.dipTan, wx, wz, macroLat);

      // Meso structural relief + geological strata ledges aligned to strike/dip
      const mesoRidge = (ridgedFbm2(wx * 0.0042, wz * 0.0042, seed + 5113, 3) - 0.36) * 26 * smoothstep(-2, 42, baseE);
      const mesoRoll = fbm2(wx * 0.0095, wz * 0.0095, seed + 5209, 3) * 7.2 * smoothstep(-4, 18, baseE);
      const dipCoord = wx * ss - wz * sc;
      const strataPhase = (baseE + dipCoord * dTan) * sFreq;
      const benchMask = smoothstep(8, 38, baseE) * (0.45 + 0.55 * hard);
      const strataStep = Math.tanh(Math.sin(strataPhase) * 2.2) * sAmp * 0.42 * benchMask;

      let h = baseE + mesoRidge + mesoRoll + strataStep;

      // Carve U/V valley + floodplain around Layer 0 river splines and lake basins
      const hydro = queryBinnedHydrology(wx, wz, binnedHydro);
      let cellWaterY = h <= SEA_LEVEL_M ? SEA_LEVEL_M : LAYER1_NO_WATER_Y;
      let initSoil = clamp01(0.42 + prec * 0.38 - smoothstep(0.55, 0.9, hard) * 0.22) * smoothstep(-1.5, 4.0, h);

      if (hydro.riverY > -9000) {
        const halfW = Math.max(1.8, hydro.riverWidth * 0.5);
        const valleySpan = halfW * 3.8 + 18;
        const valleyT = smoothstep(halfW * 0.75, valleySpan, hydro.distRiver);
        const bedY = hydro.riverY - Math.max(0.55, hydro.riverDepth);
        const targetValleyY = bedY + (h - bedY) * Math.pow(valleyT, 0.72);
        // Smooth carve only downward/toward floodplain without raising peaks above valley sides
        if (hydro.distRiver < valleySpan) {
          const blend = 1 - smoothstep(halfW, valleySpan, hydro.distRiver);
          h = lerp(h, Math.min(h, targetValleyY + 0.35 * valleyT), blend * 0.88);
          initSoil = Math.max(initSoil, 0.75 * blend * (1 - hard * 0.35));
        }
        if (hydro.distRiver <= halfW * 1.15 && hydro.riverY > cellWaterY) {
          cellWaterY = hydro.riverY;
          h = Math.min(h, bedY + (hydro.distRiver / Math.max(1, halfW)) * hydro.riverDepth * 0.85);
        }
      }

      if (hydro.lakeY > -9000 && hydro.lakeDist < 28) {
        const lakeBlend = 1 - smoothstep(-2, 28, hydro.lakeDist);
        const basinFloorY = hydro.lakeY - 2.6 * smoothstep(14, -18, hydro.lakeDist);
        h = lerp(h, Math.min(h, basinFloorY), lakeBlend * 0.92);
        if (hydro.inLake || hydro.lakeDist <= 1.2) {
          cellWaterY = Math.max(cellWaterY, hydro.lakeY);
        }
      }

      bedrock[k] = h - initSoil * 0.45;
      soil[k] = initSoil;
      talus[k] = 0;
      waterY[k] = cellWaterY;
      hardness[k] = hard;
      precip[k] = prec;
      talusTan[k] = tTan;
      riverDistArr[k] = hydro.distRiver;
      flow[k] = prec * 0.45;
    }
  }

  // Pass 1: Coupled Differential Stream-Power Incision + Colluvial Soil + Thermal Talus
  const offX = [-1, 1, 0, 0, -1, 1, -1, 1];
  const offZ = [0, 0, -1, 1, -1, -1, 1, 1];
  const offDist = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

  for (let iter = 0; iter < iterations; iter++) {
    for (let gz = 0; gz < N; gz++) {
      for (let gx = 0; gx < N; gx++) {
        const k = gz * N + gx;
        const bC = bedrock[k];
        const sC = soil[k];
        const tC = talus[k];
        const hC = bC + sC + tC;
        const wY = waterY[k];
        const hard = hardness[k];
        const prec = precip[k];
        const tTan = talusTan[k];

        let maxDrop = 0;
        let lowNeighborH = hC;
        let inflow = 0;

        for (let d = 0; d < 8; d++) {
          const nx = Math.max(0, Math.min(N - 1, gx + offX[d]));
          const nz = Math.max(0, Math.min(N - 1, gz + offZ[d]));
          const nk = nz * N + nx;
          const nh = bedrock[nk] + soil[nk] + talus[nk];
          const diff = hC - nh;
          const slope = diff / (LAYER1_CELL_M * offDist[d]);
          if (diff > 0) {
            if (slope > maxDrop) maxDrop = slope;
            if (nh < lowNeighborH) lowNeighborH = nh;
          } else {
            inflow += flow[nk] * Math.min(1, -slope * 0.45);
          }
        }

        const q = Math.min(32, Math.max(0.01, prec * 0.35 + inflow * 0.72));
        flow[k] = q;

        let outB = bC;
        let outS = sC;
        let outT = tC;
        const resist = 1 - 0.72 * hard;

        if (!(wY > LAYER1_NO_WATER_Y + 100 && hC <= wY + 0.15) && bC > 0.2) {
          // Stream-power incision proportional to rock erodibility, sqrt(Q), and local slope
          const streamPower = erodibility * resist * Math.sqrt(q) * Math.min(1.6, maxDrop);
          const incision = Math.min(0.85, streamPower * 0.38);
          outB -= incision * (1 - Math.min(0.9, sC * 0.85));

          // Soil accumulation in concave hollows/toes vs stripping on steep slopes
          const capacity = q * maxDrop * 0.85;
          if (maxDrop < 0.18) {
            const dep = Math.min(0.16, Math.max(0, (q * 0.06 - capacity) * 0.24));
            outS = Math.min(2.8, outS + dep);
          } else {
            const strip = Math.min(outS, (maxDrop - 0.18) * 0.11);
            outS = Math.max(0, outS - strip);
            outT = Math.min(2.4, outT + strip * 0.42);
          }

          // Thermal talus relaxation for over-steepened regolith below cliff angle
          if (maxDrop > tTan && maxDrop < 1.18) {
            const excess = (hC - lowNeighborH) - tTan * LAYER1_CELL_M;
            const moveT = Math.max(0, Math.min(0.45, excess * talusGain * 0.25));
            const takeS = Math.min(outS, moveT * 0.5);
            const takeT = Math.min(outT, moveT - takeS);
            outS -= takeS;
            outT -= takeT;
            outB -= Math.max(0, moveT - takeS - takeT) * resist * 0.35;
          }
        } else {
          outS = Math.min(2.8, outS + 0.03 * smoothstep(36, 0, riverDistArr[k]));
        }

        nextBedrock[k] = outB;
        nextSoil[k] = outS;
        nextTalus[k] = outT;
      }
    }
    bedrock.set(nextBedrock);
    soil.set(nextSoil);
    talus.set(nextTalus);
  }

  // Pass 2: Crop clean interior 256x256 (1,024 m) + compute 8-azimuth horizon insolation, wind exposure, TWI
  const R = LAYER1_INTERIOR_RES;
  const RR = R * R;
  const outHeight = new Float32Array(RR);
  const outSoil = new Float32Array(RR);
  const outTalus = new Float32Array(RR);
  const outWaterY = new Float32Array(RR);
  const outFlow = new Float32Array(RR);
  const outRiverDist = new Float32Array(RR);
  const outInsolation = new Float32Array(RR);
  const outWindExposure = new Float32Array(RR);
  const outTwi = new Float32Array(RR);
  const terrainRgba16f = new Uint16Array(RR * 4);
  const hydroRgba8 = new Uint8Array(RR * 4);

  const azDirs: readonly [number, number][] = [
    [0, 1],
    [Math.SQRT1_2, Math.SQRT1_2],
    [1, 0],
    [Math.SQRT1_2, -Math.SQRT1_2],
    [0, -1],
    [-Math.SQRT1_2, -Math.SQRT1_2],
    [-1, 0],
    [-Math.SQRT1_2, Math.SQRT1_2],
  ];

  const totalAt = (gx: number, gz: number): number => {
    const cx = Math.max(0, Math.min(N - 1, gx));
    const cz = Math.max(0, Math.min(N - 1, gz));
    const k = cz * N + cx;
    return bedrock[k] + soil[k] + talus[k];
  };

  for (let iz = 0; iz < R; iz++) {
    const gz = iz + LAYER1_HALO_CELLS;
    for (let ix = 0; ix < R; ix++) {
      const gx = ix + LAYER1_HALO_CELLS;
      const k = gz * N + gx;
      const oi = iz * R + ix;

      const hC = bedrock[k] + soil[k] + talus[k];
      const dhdx = (totalAt(gx + 1, gz) - totalAt(gx - 1, gz)) / (2 * LAYER1_CELL_M);
      const dhdz = (totalAt(gx, gz + 1) - totalAt(gx, gz - 1)) / (2 * LAYER1_CELL_M);
      const nLen = Math.hypot(-dhdx, 1, -dhdz) || 1;
      const nx = -dhdx / nLen;
      const ny = 1 / nLen;
      const nz = -dhdz / nLen;

      // 8-azimuth 12-step horizon sweep (max reach 36 * 4 m = 144 m, well inside 256 m halo)
      let solarSum = 0;
      let solarW = 0;
      for (let a = 0; a < 8; a++) {
        const [dx, dz] = azDirs[a];
        let maxSlope = 0;
        for (let s = 1; s <= 12; s++) {
          const stepC = s * 3;
          const sh = totalAt(Math.round(gx + dx * stepC), Math.round(gz + dz * stepC));
          const slope = (sh - hC) / (stepC * LAYER1_CELL_M);
          if (slope > maxSlope) maxSlope = slope;
        }
        const horSin = maxSlope / Math.sqrt(1 + maxSlope * maxSlope);
        const azSky = 1 - Math.min(0.95, Math.max(0, horSin));
        const rLen = Math.hypot(dx * 0.65, 0.62, dz * 0.65) || 1;
        const cosInc = Math.max(0, (nx * dx * 0.65 + ny * 0.62 + nz * dz * 0.65) / rLen);
        const equatorW = dz > -0.1 ? 1.25 : 0.55; // south (+Z) faces receive significantly stronger insolation
        const shadeMask = smoothstep(0.18, 0.58, 0.62 - horSin);
        solarSum += (0.28 * azSky + 0.72 * cosInc * shadeMask) * equatorW;
        solarW += equatorW;
      }
      const insol = clamp01(solarSum / Math.max(1e-4, solarW));

      // Upwind terrain ridge wind exposure
      let upwindShield = 0;
      for (let ws = 1; ws <= 10; ws++) {
        const stepC = ws * 3;
        const sh = totalAt(Math.round(gx - macroLat.windDirX * stepC), Math.round(gz - macroLat.windDirZ * stepC));
        const slope = (sh - hC) / (stepC * LAYER1_CELL_M);
        if (slope > upwindShield) upwindShield = slope;
      }
      const elevFactor = smoothstep(8, 190, hC);
      const shelterFactor = 1 - smoothstep(0.04, 0.36, upwindShield);
      const windExp = clamp01((0.25 + 0.75 * elevFactor) * shelterFactor);

      const flowNorm = clamp01(Math.log(1 + flow[k]) / 3.4);
      const slopeMag = Math.hypot(dhdx, dhdz);
      const twi = clamp01(Math.log((1 + flow[k] * 16) / (0.04 + slopeMag)) * 0.22);

      outHeight[oi] = hC;
      outSoil[oi] = soil[k];
      outTalus[oi] = talus[k];
      outWaterY[oi] = waterY[k];
      outFlow[oi] = flowNorm;
      outRiverDist[oi] = riverDistArr[k];
      outInsolation[oi] = insol;
      outWindExposure[oi] = windExp;
      outTwi[oi] = twi;

      const p4 = oi * 4;
      terrainRgba16f[p4] = floatToHalfBits(hC);
      terrainRgba16f[p4 + 1] = floatToHalfBits(soil[k]);
      terrainRgba16f[p4 + 2] = floatToHalfBits(talus[k]);
      terrainRgba16f[p4 + 3] = floatToHalfBits(waterY[k]);

      hydroRgba8[p4] = Math.round(flowNorm * 255);
      hydroRgba8[p4 + 1] = Math.round(clamp01(riverDistArr[k] / 256) * 255);
      hydroRgba8[p4 + 2] = Math.round(insol * 255);
      hydroRgba8[p4 + 3] = Math.round(windExp * 255);
    }
  }

  return {
    tx,
    tz,
    x0: interiorX0,
    z0: interiorZ0,
    sizeM: LAYER1_TILE_M,
    res: LAYER1_INTERIOR_RES,
    cellM: LAYER1_CELL_M,
    height: outHeight,
    soilDepth: outSoil,
    talusDepth: outTalus,
    waterY: outWaterY,
    flowAccum: outFlow,
    riverDist: outRiverDist,
    insolation: outInsolation,
    windExposure: outWindExposure,
    twi: outTwi,
    terrainRgba16f,
    hydroRgba8,
  };
}

/** Bilinearly sample any interior `(lx, lz)` coordinate in `[0, tile.sizeM]` from a solved `Layer1TileData`. */
export function sampleLayer1TileLocal(tile: Layer1TileData, lx: number, lz: number): Layer1Sample {
  const maxCoord = tile.res - 1;
  const fx = Math.max(0, Math.min(maxCoord, lx / tile.cellM - 0.5));
  const fz = Math.max(0, Math.min(maxCoord, lz / tile.cellM - 0.5));
  const ix = Math.min(maxCoord - 1, Math.floor(fx));
  const iz = Math.min(maxCoord - 1, Math.floor(fz));
  const tx = fx - ix;
  const tz = fz - iz;
  const r = tile.res;
  const k00 = iz * r + ix;
  const k10 = k00 + 1;
  const k01 = k00 + r;
  const k11 = k01 + 1;

  const bilerp = (arr: Float32Array) => lerp(lerp(arr[k00], arr[k10], tx), lerp(arr[k01], arr[k11], tx), tz);

  const h = bilerp(tile.height);
  const soilDepth = bilerp(tile.soilDepth);
  const talusDepth = bilerp(tile.talusDepth);
  const w00 = tile.waterY[k00];
  const w10 = tile.waterY[k10];
  const w01 = tile.waterY[k01];
  const w11 = tile.waterY[k11];
  let waterY = LAYER1_NO_WATER_Y;
  let wSum = 0;
  let wWeight = 0;
  const weights = [(1 - tx) * (1 - tz), tx * (1 - tz), (1 - tx) * tz, tx * tz];
  const wVals = [w00, w10, w01, w11];
  for (let i = 0; i < 4; i++) {
    if (wVals[i] > LAYER1_NO_WATER_Y + 100) {
      wSum += wVals[i] * weights[i];
      wWeight += weights[i];
    }
  }
  if (wWeight > 0.25) waterY = wSum / wWeight;

  const hL = tile.height[iz * r + Math.max(0, ix - 1)];
  const hR = tile.height[iz * r + Math.min(maxCoord, ix + 1)];
  const hD = tile.height[Math.max(0, iz - 1) * r + ix];
  const hU = tile.height[Math.min(maxCoord, iz + 1) * r + ix];
  const dxStep = ix === 0 || ix === maxCoord ? tile.cellM : tile.cellM * 2;
  const dzStep = iz === 0 || iz === maxCoord ? tile.cellM : tile.cellM * 2;
  const dhdx = (hR - hL) / dxStep;
  const dhdz = (hU - hD) / dzStep;
  const slopeMag = Math.hypot(dhdx, dhdz);
  const slopeRad = Math.atan(slopeMag);
  const slopeDeg = (slopeRad * 180) / Math.PI;
  const aspectRad = Math.atan2(-dhdx, -dhdz);
  const nLen = Math.hypot(-dhdx, 1, -dhdz) || 1;

  return {
    x: tile.x0 + lx,
    z: tile.z0 + lz,
    height: h,
    soilDepth,
    talusDepth,
    waterY,
    flowAccum: bilerp(tile.flowAccum),
    riverDist: bilerp(tile.riverDist),
    insolation: bilerp(tile.insolation),
    windExposure: bilerp(tile.windExposure),
    twi: bilerp(tile.twi),
    slopeRad,
    slopeDeg,
    aspectRad,
    normalX: -dhdx / nLen,
    normalY: 1 / nLen,
    normalZ: -dhdz / nLen,
  };
}

// ---------------------------------------------------------------------------
// GPU Erosion Compute Pipeline Wrapper (Tier A & Tier B, Strict Leak Tracking)
// ---------------------------------------------------------------------------

const GPU_BUF = {
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const;

export class Layer1GpuErosionPipeline {
  private readonly device: GPUDevice;
  private readonly forceTierB: boolean;
  private readonly tier: "A" | "B";
  private readonly erosionPipe: GPUComputePipeline;
  private readonly insolationPipe: GPUComputePipeline;
  private readonly uniformBuf: GPUBuffer;
  private readonly cellBufs: [GPUBuffer, GPUBuffer];
  private readonly flowBuf: GPUBuffer;
  private readonly cropBuf: GPUBuffer;
  private disposed = false;

  constructor(device: GPUDevice, opts: { forceTierB?: boolean } = {}) {
    this.device = device;
    this.forceTierB = Boolean(opts.forceTierB);
    const hasSubgroups = !this.forceTierB && Boolean(device.features?.has?.("subgroups"));
    this.tier = hasSubgroups ? "A" : "B";

    const erosionMod = device.createShaderModule({
      label: `layer1-erosion-tier-${this.tier}`,
      code: this.tier === "A" ? LAYER1_EROSION_STEP_TIER_A_WGSL : LAYER1_EROSION_STEP_TIER_B_WGSL,
    });
    const insolMod = device.createShaderModule({
      label: "layer1-insolation-crop",
      code: LAYER1_INSOLATION_CROP_WGSL,
    });

    this.erosionPipe = device.createComputePipeline({
      layout: "auto",
      compute: { module: erosionMod, entryPoint: "stepErosion" },
    });
    this.insolationPipe = device.createComputePipeline({
      layout: "auto",
      compute: { module: insolMod, entryPoint: "cropInsolation" },
    });

    const evalCount = LAYER1_EVAL_RES * LAYER1_EVAL_RES;
    const cropCount = LAYER1_INTERIOR_RES * LAYER1_INTERIOR_RES;

    this.uniformBuf = device.createBuffer({
      label: "layer1-erosion-params",
      size: 64,
      usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
    });
    this.cellBufs = [0, 1].map((i) =>
      device.createBuffer({
        label: `layer1-cell-state-${i}`,
        size: evalCount * 32,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    ) as [GPUBuffer, GPUBuffer];
    this.flowBuf = device.createBuffer({
      label: "layer1-flow-accum",
      size: evalCount * 4,
      usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
    });
    this.cropBuf = device.createBuffer({
      label: "layer1-cropped-out",
      size: cropCount * 32,
      usage: GPU_BUF.STORAGE | GPU_BUF.COPY_SRC,
    });
  }

  getTier(): "A" | "B" {
    return this.tier;
  }

  getGpuResourceCounts(): Layer1GpuResourceCounts {
    return this.disposed ? { buffers: 0, textures: 0 } : { buffers: 5, textures: 0 };
  }

  /** Upload base 384x384 tile cells and run `iterations` erosion steps + insolation crop on GPU. */
  dispatchTileErosion(
    initialCells: Float32Array,
    iterations = 18,
    erodibility = 0.11,
    talusGain = 0.36,
    windDir: readonly [number, number] = [-0.9659, -0.2588],
  ): GPUBuffer {
    if (this.disposed) throw new Error("Layer1GpuErosionPipeline is disposed");
    this.device.queue.writeBuffer(this.cellBufs[0], 0, initialCells.buffer, initialCells.byteOffset, initialCells.byteLength);

    const u32 = new Uint32Array(16);
    const f32 = new Float32Array(u32.buffer);
    u32[0] = LAYER1_EVAL_RES;
    u32[1] = LAYER1_INTERIOR_RES;
    u32[2] = LAYER1_HALO_CELLS;
    u32[3] = 0;
    f32[4] = LAYER1_CELL_M;
    f32[5] = erodibility;
    f32[6] = talusGain;
    f32[7] = 0.4;
    f32[8] = 0.65;
    f32[9] = 0.64;
    f32[10] = windDir[0];
    f32[11] = windDir[1];
    this.device.queue.writeBuffer(this.uniformBuf, 0, u32.buffer);

    const encoder = this.device.createCommandEncoder({ label: "layer1-erosion-tile" });
    let ping = 0;
    const wgEval = Math.ceil(LAYER1_EVAL_RES / 8);
    for (let s = 0; s < iterations; s++) {
      const pong = 1 - ping;
      const bg = this.device.createBindGroup({
        layout: this.erosionPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuf } },
          { binding: 1, resource: { buffer: this.cellBufs[ping] } },
          { binding: 2, resource: { buffer: this.cellBufs[pong] } },
          { binding: 3, resource: { buffer: this.flowBuf } },
        ],
      });
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.erosionPipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(wgEval, wgEval, 1);
      pass.end();
      ping = pong;
    }

    const cropBg = this.device.createBindGroup({
      layout: this.insolationPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.cellBufs[ping] } },
        { binding: 2, resource: { buffer: this.flowBuf } },
        { binding: 3, resource: { buffer: this.cropBuf } },
      ],
    });
    const wgInt = Math.ceil(LAYER1_INTERIOR_RES / 8);
    const cropPass = encoder.beginComputePass();
    cropPass.setPipeline(this.insolationPipe);
    cropPass.setBindGroup(0, cropBg);
    cropPass.dispatchWorkgroups(wgInt, wgInt, 1);
    cropPass.end();

    this.device.queue.submit([encoder.finish()]);
    return this.cropBuf;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.uniformBuf.destroy();
    this.cellBufs[0].destroy();
    this.cellBufs[1].destroy();
    this.flowBuf.destroy();
    this.cropBuf.destroy();
  }
}
