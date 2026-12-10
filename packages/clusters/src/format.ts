// Binary `.cmesh` v1 format constants, zero-copy parser, and bit-exact packing/unpacking helpers.
// Matches `tooling/cluster-baker/src/format.rs` and `src/shaders.ts` bit for bit.

export const CMESH_MAGIC = 0x48534d43; // "CMSH" little-endian
export const CMESH_VERSION = 1;

export const MAX_CLUSTER_VERTICES = 64;
export const MAX_CLUSTER_TRIANGLES = 124;

export const CMESH_HEADER_BYTES = 64;
export const BVH4_NODE_BYTES = 112;
export const CLUSTER_DESC_BYTES = 80;
export const PACKED_VERTEX_BYTES = 16;
export const VOXEL_MAGIC = 0x4b524256; // "VBRK" little-endian
export const VOXEL_SECTION_HEADER_BYTES = 16;
export const VOXEL_BRICK_BYTES = 64;

export const QUANT_BITS = 21;
export const QUANT_MAX = (1 << QUANT_BITS) - 1; // 2_097_151
export const ROOT_PARENT_ERROR = 1.0e30;
export const BVH_EMPTY_CHILD = 0xffffffff;
export const BVH_LEAF_BIT = 0x80000000;

export const FLAG_HAS_UVS = 1 << 0;
export const FLAG_HAS_AO = 1 << 1;
export const FLAG_HAS_TANGENT_SIGN = 1 << 2;
export const FLAG_HAS_VOXELS = 1 << 3;
export const FLAG_HAS_BONES = 1 << 4;

export const CLUSTER_FLAG_VOXEL = 1 << 0;
export const BONE_UNSKINNED = 0xffff;

export const SGGX_SIGMA_MIN = 0.4;
export const SGGX_SIGMA_MAX = 1.7;
export const SGGX_GLOSS_MIN = 0.04;
export const SGGX_GLOSS_MAX = 0.35;
export const SGGX_FLASH_MAX = 0.45;

export const MAT_ROCK = 0;
export const MAT_BARK = 1;
export const MAT_PINE_NEEDLE = 2;
export const MAT_BROADLEAF = 3;
export const MAT_WEEPING_LEAF = 4;

export interface DecodedPrimFlagsAndBone {
  isVoxel: boolean;
  sigmaVert: number;
  density: number;
  gloss: number;
  boneIdx: number;
}

export interface VoxelBrickData {
  occupancyLo: number;
  occupancyHi: number;
  albedoRgb: [number, number, number];
  undersideFlash: number;
  tintRgb: [number, number, number];
  transmittance: number;
  origin: [number, number, number];
  voxelStep: number;
  octantNormals: [number, number, number][];
  octantAo: number[];
  octantBright: number[];
  octantWarmth: number[];
}

export interface CmeshHeader {
  magic: number;
  version: number;
  flags: number;
  maxBvhDepth: number;
  bvhNodeCount: number;
  clusterCount: number;
  vertexCount: number;
  indexByteCount: number;
  aabbMin: [number, number, number];
  extentScale: number;
  sectionOffsets: [number, number, number, number];
}

/** Zero-copy parsed view into a 16-byte-aligned `.cmesh` v1 binary buffer. */
export interface ParsedCmesh {
  header: CmeshHeader;
  bvhBytes: Uint8Array;
  clusterBytes: Uint8Array;
  vertexBytes: Uint8Array;
  indexBytes: Uint8Array;
  /** Optional 16-byte-aligned 64-byte `VoxelBrick[]` slice (empty when `FLAG_HAS_VOXELS` unset). */
  voxelBytes: Uint8Array;
  voxelBrickCount: number;
  voxelClusterCount: number;
  hasVoxels: boolean;
  hasBones: boolean;
  /** Enclosing bounding sphere of the entire mesh (computed from root BVH4 node). */
  rootSphere: [number, number, number, number];
  /** Total source (level-0) and DAG triangle counts. */
  dagLevelCount: number;
  sourceTriangleCount: number;
  totalDagTriangles: number;
}

export function align4(n: number): number {
  return (n + 3) & ~3;
}

export function align16(n: number): number {
  return (n + 15) & ~15;
}

/** Quantize a local-space 3D position onto the mesh-global 21-bit integer grid `[0..2097151]`. */
export function quantizePos21(
  x: number,
  y: number,
  z: number,
  aabbMin: readonly [number, number, number],
  extentScale: number,
): [number, number, number] {
  const inv = 1 / Math.max(extentScale, 1e-6);
  const q = (v: number, m: number) => {
    const t = Math.min(1, Math.max(0, (v - m) * inv));
    return Math.min(QUANT_MAX, Math.max(0, Math.round(t * QUANT_MAX)));
  };
  return [q(x, aabbMin[0]), q(y, aabbMin[1]), q(z, aabbMin[2])];
}

/** Dequantize a 21-bit integer grid coordinate back to mesh-local float32 space. */
export function dequantizePos21(
  qx: number,
  qy: number,
  qz: number,
  aabbMin: readonly [number, number, number],
  extentScale: number,
): [number, number, number] {
  const step = extentScale / QUANT_MAX;
  return [
    aabbMin[0] + qx * step,
    aabbMin[1] + qy * step,
    aabbMin[2] + qz * step,
  ];
}

/** Pack 21+21+21-bit quantized position + 1-bit tangent sign into `[pos0, pos1]` (`u32 x 2`). */
export function packPos21Bits(
  qx: number,
  qy: number,
  qz: number,
  tangentSignNeg = false,
): [number, number] {
  const x = qx & QUANT_MAX;
  const y = qy & QUANT_MAX;
  const z = qz & QUANT_MAX;
  const pos0 = (x | ((y & 0x7ff) << 21)) >>> 0;
  const signBit = tangentSignNeg ? 0x80000000 : 0;
  const pos1 = (((y >>> 11) & 0x3ff) | (z << 10) | signBit) >>> 0;
  return [pos0, pos1];
}

/** Unpack `[pos0, pos1]` (`u32 x 2`) back into `[qx, qy, qz]` and tangent sign flag. */
export function unpackPos21Bits(
  pos0: number,
  pos1: number,
): { q: [number, number, number]; tangentSignNeg: boolean } {
  const u0 = pos0 >>> 0;
  const u1 = pos1 >>> 0;
  const qx = u0 & QUANT_MAX;
  const qy = (u0 >>> 21) | ((u1 & 0x3ff) << 11);
  const qz = (u1 >>> 10) & QUANT_MAX;
  const tangentSignNeg = (u1 >>> 31) !== 0;
  return { q: [qx, qy, qz], tangentSignNeg };
}

/** Pack unit normal using octahedral mapping into `snorm16 x 2` (`u32`). */
export function packOctNormal(nx: number, ny: number, nz: number): number {
  const len = Math.hypot(nx, ny, nz);
  const x = len > 1e-8 ? nx / len : 0;
  const y = len > 1e-8 ? ny / len : 1;
  const z = len > 1e-8 ? nz / len : 0;
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z);
  let ox = x / l1;
  let oy = y / l1;
  if (z < 0) {
    const sx = ox >= 0 ? 1 : -1;
    const sy = oy >= 0 ? 1 : -1;
    const tx = (1 - Math.abs(oy)) * sx;
    const ty = (1 - Math.abs(ox)) * sy;
    ox = tx;
    oy = ty;
  }
  const ix = Math.round(Math.min(1, Math.max(-1, ox)) * 32767) & 0xffff;
  const iy = Math.round(Math.min(1, Math.max(-1, oy)) * 32767) & 0xffff;
  return (ix | (iy << 16)) >>> 0;
}

/** Unpack `snorm16 x 2` octahedral normal back to a unit 3D vector. */
export function unpackOctNormal(packed: number): [number, number, number] {
  const u = packed >>> 0;
  let ix = u & 0xffff;
  let iy = (u >>> 16) & 0xffff;
  if (ix >= 0x8000) ix -= 0x10000;
  if (iy >= 0x8000) iy -= 0x10000;
  let ox = Math.max(-1, Math.min(1, ix / 32767));
  let oy = Math.max(-1, Math.min(1, iy / 32767));
  const oz = 1 - Math.abs(ox) - Math.abs(oy);
  if (oz < 0) {
    const sx = ox >= 0 ? 1 : -1;
    const sy = oy >= 0 ? 1 : -1;
    const tx = (1 - Math.abs(oy)) * sx;
    const ty = (1 - Math.abs(ox)) * sy;
    ox = tx;
    oy = ty;
  }
  const len = Math.max(1e-8, Math.hypot(ox, oy, oz));
  return [ox / len, oy / len, oz / len];
}

const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);

/** Encode float32 to IEEE-754 float16 bits (`u16`) with proper rounding carry & NaN handling. */
export function float32ToHalfBits(val: number): number {
  _f32[0] = val;
  const x = _u32[0];
  const sign = (x >>> 16) & 0x8000;
  const rawExp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (rawExp === 255) {
    // Preserve NaN (quiet NaN) vs +/-Infinity
    return sign | 0x7c00 | (mant !== 0 ? 0x0200 | (mant >>> 13) : 0);
  }
  const exp = rawExp - 127 + 15;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >>> (1 - exp);
    return sign | ((mant + 0x1000) >>> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  const rounded = (exp << 10) + ((mant + 0x1000) >>> 13);
  return sign | Math.min(0x7c00, rounded);
}

/** Decode IEEE-754 float16 bits (`u16`) to float32. */
export function halfBitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) << 16;
  const exp = (bits >>> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) {
    if (mant === 0) {
      _u32[0] = sign;
      return _f32[0];
    }
    let e = -14;
    let m = mant;
    while ((m & 0x400) === 0) {
      m <<= 1;
      e--;
    }
    m &= 0x3ff;
    _u32[0] = sign | ((e + 127) << 23) | (m << 13);
    return _f32[0];
  }
  if (exp === 31) {
    _u32[0] = sign | 0x7f800000 | (mant << 13);
    return _f32[0];
  }
  _u32[0] = sign | ((exp - 15 + 127) << 23) | (mant << 13);
  return _f32[0];
}

export function packUvF16(u: number, v: number): number {
  return (float32ToHalfBits(u) | (float32ToHalfBits(v) << 16)) >>> 0;
}

export function unpackUvF16(packed: number): [number, number] {
  const x = packed >>> 0;
  return [halfBitsToFloat32(x & 0xffff), halfBitsToFloat32((x >>> 16) & 0xffff)];
}

/** Pack 32-bit visibility buffer ID: `0` = background, else `((visibleClusterSlot + 1) << 7) | triIdx`. */
export function packVisId32(visibleClusterSlot: number, triIdx: number): number {
  return ((((visibleClusterSlot + 1) << 7) | (triIdx & 0x7f)) >>> 0);
}

/** Unpack 32-bit visibility buffer ID. Returns `null` for `0` (sky/background). */
export function unpackVisId32(visId: number): { visibleClusterSlot: number; triIdx: number } | null {
  const u = visId >>> 0;
  if (u === 0) return null;
  return {
    visibleClusterSlot: (u >>> 7) - 1,
    triIdx: u & 0x7f,
  };
}

/** Decode BVH4 leaf `childRef` (`bit 31 == 1`). */
export function decodeBvhLeafRef(childRef: number): { firstCluster: number; clusterCount: number } {
  const u = childRef >>> 0;
  return {
    firstCluster: u & 0x00ffffff,
    clusterCount: (u >>> 24) & 0x7f,
  };
}

/** Encode BVH4 leaf `childRef`. */
export function encodeBvhLeafRef(firstCluster: number, clusterCount: number): number {
  return (BVH_LEAF_BIT | ((clusterCount & 0x7f) << 24) | (firstCluster & 0x00ffffff)) >>> 0;
}

/** Pack `ClusterDesc.primFlagsAndBone` (`bit 0` voxel, `bits 1..8` sigmaVert, `bits 8..12` density, `bits 12..16` gloss, `bits 16..32` boneIdx). */
export function packPrimFlagsAndBone(
  isVoxel: boolean,
  sigmaVert: number,
  density: number,
  gloss: number,
  boneIdx: number = BONE_UNSKINNED,
): number {
  const b0 = isVoxel ? CLUSTER_FLAG_VOXEL : 0;
  const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const qSigma = Math.round(clamp01((sigmaVert - SGGX_SIGMA_MIN) / (SGGX_SIGMA_MAX - SGGX_SIGMA_MIN)) * 127) & 0x7f;
  const qDens = Math.round(clamp01(density) * 15) & 0x0f;
  const qGloss = Math.round(clamp01((gloss - SGGX_GLOSS_MIN) / (SGGX_GLOSS_MAX - SGGX_GLOSS_MIN)) * 15) & 0x0f;
  const b16 = (boneIdx & 0xffff) >>> 0;
  return (b0 | (qSigma << 1) | (qDens << 8) | (qGloss << 12) | (b16 << 16)) >>> 0;
}

/** Unpack `ClusterDesc.primFlagsAndBone` matching Rust `unpack_prim_flags_and_bone` and WGSL bit for bit. */
export function unpackPrimFlagsAndBone(v: number, headerFlags = FLAG_HAS_BONES): DecodedPrimFlagsAndBone {
  const u = v >>> 0;
  const isVoxel = (u & CLUSTER_FLAG_VOXEL) !== 0;
  const sigmaVert = SGGX_SIGMA_MIN + (((u >>> 1) & 0x7f) / 127) * (SGGX_SIGMA_MAX - SGGX_SIGMA_MIN);
  const density = ((u >>> 8) & 0x0f) / 15;
  const gloss = SGGX_GLOSS_MIN + (((u >>> 12) & 0x0f) / 15) * (SGGX_GLOSS_MAX - SGGX_GLOSS_MIN);
  const boneIdx = (headerFlags & FLAG_HAS_BONES) !== 0 ? (u >>> 16) & 0xffff : BONE_UNSKINNED;
  return { isVoxel, sigmaVert, density, gloss, boneIdx };
}

/** Pack unit normal using octahedral mapping into `snorm8 x 2` (`u16`, matches WGSL `unpack4x8snorm`). */
export function packOctNormal8(nx: number, ny: number, nz: number): number {
  const len = Math.hypot(nx, ny, nz);
  const x = len > 1e-8 ? nx / len : 0;
  const y = len > 1e-8 ? ny / len : 1;
  const z = len > 1e-8 ? nz / len : 0;
  const l1 = Math.abs(x) + Math.abs(y) + Math.abs(z);
  let ox = x / l1;
  let oy = y / l1;
  if (z < 0) {
    const sx = ox >= 0 ? 1 : -1;
    const sy = oy >= 0 ? 1 : -1;
    const tx = (1 - Math.abs(oy)) * sx;
    const ty = (1 - Math.abs(ox)) * sy;
    ox = tx;
    oy = ty;
  }
  const ix = Math.round(Math.min(1, Math.max(-1, ox)) * 127) & 0xff;
  const iy = Math.round(Math.min(1, Math.max(-1, oy)) * 127) & 0xff;
  return (ix | (iy << 8)) & 0xffff;
}

/** Unpack `snorm8 x 2` (`u16`) octahedral normal back to a unit 3D vector. */
export function unpackOctNormal8(packed16: number): [number, number, number] {
  let ix = packed16 & 0xff;
  let iy = (packed16 >>> 8) & 0xff;
  if (ix >= 128) ix -= 256;
  if (iy >= 128) iy -= 256;
  let ox = Math.max(-1, Math.min(1, ix / 127));
  let oy = Math.max(-1, Math.min(1, iy / 127));
  const oz = 1 - Math.abs(ox) - Math.abs(oy);
  if (oz < 0) {
    const sx = ox >= 0 ? 1 : -1;
    const sy = oy >= 0 ? 1 : -1;
    const tx = (1 - Math.abs(oy)) * sx;
    const ty = (1 - Math.abs(ox)) * sy;
    ox = tx;
    oy = ty;
  }
  const len = Math.max(1e-8, Math.hypot(ox, oy, oz));
  return [ox / len, oy / len, oz / len];
}

export function packRgba8(r: number, g: number, b: number, a: number): number {
  const c = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255) & 0xff;
  return (c(r) | (c(g) << 8) | (c(b) << 16) | (c(a) << 24)) >>> 0;
}

export function unpackRgba8(packed: number): [number, number, number, number] {
  const u = packed >>> 0;
  return [
    (u & 0xff) / 255,
    ((u >>> 8) & 0xff) / 255,
    ((u >>> 16) & 0xff) / 255,
    ((u >>> 24) & 0xff) / 255,
  ];
}

/** Decode a 64-byte `VoxelBrick` from a `DataView` at `byteOffset`. */
export function unpackVoxelBrick(dv: DataView, byteOffset: number): VoxelBrickData {
  const occupancyLo = dv.getUint32(byteOffset + 0, true);
  const occupancyHi = dv.getUint32(byteOffset + 4, true);
  const alb = unpackRgba8(dv.getUint32(byteOffset + 8, true));
  const tint = unpackRgba8(dv.getUint32(byteOffset + 12, true));
  const origin: [number, number, number] = [
    dv.getFloat32(byteOffset + 16, true),
    dv.getFloat32(byteOffset + 20, true),
    dv.getFloat32(byteOffset + 24, true),
  ];
  const voxelStep = dv.getFloat32(byteOffset + 28, true);

  const octantNormals: [number, number, number][] = [];
  for (let oct = 0; oct < 8; oct++) {
    const word = dv.getUint32(byteOffset + 32 + (oct >> 1) * 4, true);
    const p16 = (oct & 1) === 0 ? (word & 0xffff) : ((word >>> 16) & 0xffff);
    octantNormals.push(unpackOctNormal8(p16));
  }
  const octantAo: number[] = [];
  const octantBright: number[] = [];
  const octantWarmth: number[] = [];
  for (let oct = 0; oct < 8; oct++) {
    const aoW = dv.getUint32(byteOffset + 48 + (oct >> 2) * 4, true);
    octantAo.push(((aoW >>> ((oct & 3) * 8)) & 0xff) / 255);
    const lvW = dv.getUint32(byteOffset + 56 + (oct >> 2) * 4, true);
    const byteVal = (lvW >>> ((oct & 3) * 8)) & 0xff;
    octantBright.push(0.65 + ((byteVal & 0x0f) / 15) * 0.70);
    octantWarmth.push(((byteVal >>> 4) & 0x0f) / 15);
  }
  return {
    occupancyLo,
    occupancyHi,
    albedoRgb: [alb[0], alb[1], alb[2]],
    undersideFlash: alb[3] * SGGX_FLASH_MAX,
    tintRgb: [tint[0], tint[1], tint[2]],
    transmittance: tint[3],
    origin,
    voxelStep,
    octantNormals,
    octantAo,
    octantBright,
    octantWarmth,
  };
}

/** Parse and validate a `.cmesh` v1 binary buffer with zero-copy section slices. */
export function parseCmesh(input: ArrayBuffer | Uint8Array): ParsedCmesh {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < CMESH_HEADER_BYTES) {
    throw new Error(`cmesh buffer too small: ${bytes.byteLength} bytes`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0x00, true);
  if (magic !== CMESH_MAGIC) {
    throw new Error(`invalid cmesh magic: 0x${magic.toString(16)}`);
  }
  const version = dv.getUint32(0x04, true);
  if (version !== CMESH_VERSION) {
    throw new Error(`unsupported cmesh version: ${version}`);
  }

  const flags = dv.getUint32(0x08, true);
  const maxBvhDepth = dv.getUint32(0x0c, true);
  const bvhNodeCount = dv.getUint32(0x10, true);
  const clusterCount = dv.getUint32(0x14, true);
  const vertexCount = dv.getUint32(0x18, true);
  const indexByteCount = dv.getUint32(0x1c, true);
  const aabbMin: [number, number, number] = [
    dv.getFloat32(0x20, true),
    dv.getFloat32(0x24, true),
    dv.getFloat32(0x28, true),
  ];
  const extentScale = dv.getFloat32(0x2c, true);
  const sectionOffsets: [number, number, number, number] = [
    dv.getUint32(0x30, true),
    dv.getUint32(0x34, true),
    dv.getUint32(0x38, true),
    dv.getUint32(0x3c, true),
  ];

  for (let i = 0; i < 4; i++) {
    if ((sectionOffsets[i] & 15) !== 0) {
      throw new Error(`cmesh section ${i} offset ${sectionOffsets[i]} is not 16-byte aligned`);
    }
    if (sectionOffsets[i] < CMESH_HEADER_BYTES) {
      throw new Error(`cmesh section ${i} offset ${sectionOffsets[i]} overlaps ${CMESH_HEADER_BYTES}-byte header`);
    }
  }
  if (maxBvhDepth === 0 || maxBvhDepth > 16) {
    throw new Error(`cmesh maxBvhDepth ${maxBvhDepth} out of range [1..16]`);
  }
  if (bvhNodeCount === 0 || clusterCount === 0) {
    throw new Error(`cmesh has empty hierarchy (bvh=${bvhNodeCount}, clusters=${clusterCount})`);
  }
  if ((indexByteCount & 3) !== 0) {
    throw new Error(`cmesh indexByteCount ${indexByteCount} is not 4-byte aligned`);
  }
  if (
    !Number.isFinite(extentScale) ||
    extentScale <= 0 ||
    !Number.isFinite(aabbMin[0]) ||
    !Number.isFinite(aabbMin[1]) ||
    !Number.isFinite(aabbMin[2])
  ) {
    throw new Error("cmesh header has invalid non-finite bounds");
  }

  const bvhLen = bvhNodeCount * BVH4_NODE_BYTES;
  const clusterLen = clusterCount * CLUSTER_DESC_BYTES;
  const vertexLen = vertexCount * PACKED_VERTEX_BYTES;
  const indexLen = indexByteCount;

  if (
    sectionOffsets[0] + bvhLen > bytes.byteLength ||
    sectionOffsets[1] + clusterLen > bytes.byteLength ||
    sectionOffsets[2] + vertexLen > bytes.byteLength ||
    sectionOffsets[3] + indexLen > bytes.byteLength
  ) {
    throw new Error("cmesh section extends past end of buffer");
  }

  const bvhBytes = new Uint8Array(bytes.buffer, bytes.byteOffset + sectionOffsets[0], bvhLen);
  const clusterBytes = new Uint8Array(bytes.buffer, bytes.byteOffset + sectionOffsets[1], clusterLen);
  const vertexBytes = new Uint8Array(bytes.buffer, bytes.byteOffset + sectionOffsets[2], vertexLen);
  const indexBytes = new Uint8Array(bytes.buffer, bytes.byteOffset + sectionOffsets[3], indexLen);

  // Optional 16-byte-aligned 64-byte VoxelBrick pool when FLAG_HAS_VOXELS is set.
  const hasVoxels = (flags & FLAG_HAS_VOXELS) !== 0;
  const hasBones = (flags & FLAG_HAS_BONES) !== 0;
  let voxelBytes: Uint8Array = new Uint8Array(0);
  let voxelBrickCount = 0;
  if (hasVoxels) {
    const vSecOff = align16(sectionOffsets[3] + indexLen);
    if (vSecOff + VOXEL_SECTION_HEADER_BYTES > bytes.byteLength) {
      throw new Error("cmesh voxel section header extends past end of buffer");
    }
    const vMagic = dv.getUint32(vSecOff + 0, true);
    if (vMagic !== VOXEL_MAGIC) {
      throw new Error(`invalid cmesh voxel section magic: 0x${vMagic.toString(16)}`);
    }
    voxelBrickCount = dv.getUint32(vSecOff + 4, true);
    const brickStride = dv.getUint32(vSecOff + 8, true);
    if (brickStride !== VOXEL_BRICK_BYTES) {
      throw new Error(`unsupported cmesh voxel brick stride ${brickStride} (expected ${VOXEL_BRICK_BYTES})`);
    }
    const vLen = voxelBrickCount * VOXEL_BRICK_BYTES;
    const vDataOff = vSecOff + VOXEL_SECTION_HEADER_BYTES;
    if (vDataOff + vLen > bytes.byteLength) {
      throw new Error("cmesh voxel brick section extends past end of buffer");
    }
    voxelBytes = new Uint8Array(bytes.buffer, bytes.byteOffset + vDataOff, vLen);
  }

  // Validate every BVH4 node slot bounds, plus iterative 3-color DFS from root 0 for acyclicity & depth.
  const bvhDv = new DataView(bvhBytes.buffer, bvhBytes.byteOffset, bvhBytes.byteLength);
  for (let ni = 0; ni < bvhNodeCount; ni++) {
    const nb = ni * BVH4_NODE_BYTES;
    for (let slot = 0; slot < 4; slot++) {
      const ref = bvhDv.getUint32(nb + 96 + slot * 4, true);
      if (ref === BVH_EMPTY_CHILD) continue;
      if ((ref & BVH_LEAF_BIT) !== 0) {
        const { firstCluster, clusterCount: leafCount } = decodeBvhLeafRef(ref);
        if (leafCount === 0 || firstCluster + leafCount > clusterCount) {
          throw new Error(
            `cmesh bvh node ${ni} leaf slice ${firstCluster}..${firstCluster + leafCount} out of range (clusterCount ${clusterCount})`,
          );
        }
      } else if (ref >= bvhNodeCount) {
        throw new Error(`cmesh bvh node ${ni} child index ${ref} out of range (bvhNodeCount ${bvhNodeCount})`);
      }
    }
  }
  const visitState = new Uint8Array(bvhNodeCount); // 0 = unvisited, 1 = on stack, 2 = done
  const nodeHeight = new Uint32Array(bvhNodeCount);
  const stackNodes: number[] = [0];
  const stackSlots: number[] = [0];
  visitState[0] = 1;
  while (stackNodes.length > 0) {
    const top = stackNodes.length - 1;
    const cur = stackNodes[top];
    const slot = stackSlots[top];
    const nb = cur * BVH4_NODE_BYTES;
    if (slot >= 4) {
      let h = 1;
      for (let s = 0; s < 4; s++) {
        const ref = bvhDv.getUint32(nb + 96 + s * 4, true);
        if (ref !== BVH_EMPTY_CHILD && (ref & BVH_LEAF_BIT) === 0) {
          const ch = nodeHeight[ref] + 1;
          if (ch > h) h = ch;
        }
      }
      nodeHeight[cur] = h;
      visitState[cur] = 2;
      stackNodes.pop();
      stackSlots.pop();
      continue;
    }
    stackSlots[top] = slot + 1;
    const ref = bvhDv.getUint32(nb + 96 + slot * 4, true);
    if (ref !== BVH_EMPTY_CHILD && (ref & BVH_LEAF_BIT) === 0) {
      if (visitState[ref] === 1) {
        throw new Error(`cmesh bvh4 hierarchy contains a cycle involving node ${ref}`);
      }
      if (visitState[ref] === 0) {
        visitState[ref] = 1;
        stackNodes.push(ref);
        stackSlots.push(0);
      }
    }
  }
  if (nodeHeight[0] > maxBvhDepth) {
    throw new Error(`cmesh bvh4 depth ${nodeHeight[0]} exceeds header maxBvhDepth ${maxBvhDepth}`);
  }

  // Compute enclosing root sphere from BVH4 node 0's active child spheres.
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let activeChildren = 0;
  const childSpheres: [number, number, number, number][] = [];
  for (let slot = 0; slot < 4; slot++) {
    const ref = bvhDv.getUint32(96 + slot * 4, true);
    if (ref === BVH_EMPTY_CHILD) continue;
    const sx = bvhDv.getFloat32(slot * 16 + 0, true);
    const sy = bvhDv.getFloat32(slot * 16 + 4, true);
    const sz = bvhDv.getFloat32(slot * 16 + 8, true);
    const sr = bvhDv.getFloat32(slot * 16 + 12, true);
    childSpheres.push([sx, sy, sz, sr]);
    cx += sx;
    cy += sy;
    cz += sz;
    activeChildren++;
  }
  let rootSphere: [number, number, number, number];
  if (activeChildren === 1) {
    rootSphere = childSpheres[0];
  } else if (activeChildren > 1) {
    cx /= activeChildren;
    cy /= activeChildren;
    cz /= activeChildren;
    let maxR = 0;
    for (const [sx, sy, sz, sr] of childSpheres) {
      const d = Math.hypot(sx - cx, sy - cy, sz - cz) + sr;
      if (d > maxR) maxR = d;
    }
    rootSphere = [cx, cy, cz, maxR * (1 + 1e-5) + 1e-6];
  } else {
    rootSphere = [
      aabbMin[0] + extentScale * 0.5,
      aabbMin[1] + extentScale * 0.5,
      aabbMin[2] + extentScale * 0.5,
      extentScale * 0.87,
    ];
  }

  // Validate and summarize ClusterDesc[] bounds, error monotonicity, and local triangle / voxel brick refs.
  const cDv = new DataView(clusterBytes.buffer, clusterBytes.byteOffset, clusterBytes.byteLength);
  const vBrickDv = voxelBytes.byteLength > 0
    ? new DataView(voxelBytes.buffer, voxelBytes.byteOffset, voxelBytes.byteLength)
    : null;
  let maxLevel = 0;
  let sourceTriangleCount = 0;
  let totalDagTriangles = 0;
  let voxelClusterCount = 0;
  for (let i = 0; i < clusterCount; i++) {
    const base = i * CLUSTER_DESC_BYTES;
    const selfErr = cDv.getFloat32(base + 48, true);
    const parentErr = cDv.getFloat32(base + 52, true);
    const vertexOffset = cDv.getUint32(base + 56, true);
    const triByteOffset = cDv.getUint32(base + 60, true);
    const countsAndMat = cDv.getUint32(base + 68, true);
    const dagLevel = cDv.getUint32(base + 72, true) & 0xff;
    const primFlagsAndBone = cDv.getUint32(base + 76, true);
    const isVoxel = (primFlagsAndBone & CLUSTER_FLAG_VOXEL) !== 0;

    if (!Number.isFinite(selfErr) || selfErr < 0 || !Number.isFinite(parentErr) || parentErr <= selfErr) {
      throw new Error(`cmesh cluster ${i} has invalid error bounds: self=${selfErr}, parent=${parentErr}`);
    }

    if (isVoxel) {
      if (!hasVoxels || !vBrickDv) {
        throw new Error(`cmesh cluster ${i} sets CLUSTER_FLAG_VOXEL without header FLAG_HAS_VOXELS`);
      }
      if (vertexOffset >= voxelBrickCount) {
        throw new Error(`cmesh voxel cluster ${i} brick index ${vertexOffset} out of range (voxelBrickCount ${voxelBrickCount})`);
      }
      const vb = vertexOffset * VOXEL_BRICK_BYTES;
      const occLo = vBrickDv.getUint32(vb + 0, true);
      const occHi = vBrickDv.getUint32(vb + 4, true);
      const ox = vBrickDv.getFloat32(vb + 16, true);
      const oy = vBrickDv.getFloat32(vb + 20, true);
      const oz = vBrickDv.getFloat32(vb + 24, true);
      const step = vBrickDv.getFloat32(vb + 28, true);
      if (occLo === 0 && occHi === 0) {
        throw new Error(`cmesh voxel cluster ${i} references empty voxel brick ${vertexOffset}`);
      }
      if (
        !Number.isFinite(ox) ||
        !Number.isFinite(oy) ||
        !Number.isFinite(oz) ||
        !Number.isFinite(step) ||
        step <= 0
      ) {
        throw new Error(`cmesh voxel cluster ${i} brick ${vertexOffset} has invalid origin/voxelStep`);
      }
      voxelClusterCount++;
    } else {
      const vertCount = countsAndMat & 0xff;
      const triCount = (countsAndMat >>> 8) & 0xff;

      if (vertCount === 0 || vertCount > MAX_CLUSTER_VERTICES) {
        throw new Error(`cmesh cluster ${i} vertCount ${vertCount} out of range [1..${MAX_CLUSTER_VERTICES}]`);
      }
      if (triCount === 0 || triCount > MAX_CLUSTER_TRIANGLES) {
        throw new Error(`cmesh cluster ${i} triCount ${triCount} out of range [1..${MAX_CLUSTER_TRIANGLES}]`);
      }
      if (vertexOffset + vertCount > vertexCount) {
        throw new Error(`cmesh cluster ${i} vertex range ${vertexOffset}..${vertexOffset + vertCount} exceeds vertexCount ${vertexCount}`);
      }
      const idxEnd = triByteOffset + triCount * 3;
      if (idxEnd > indexByteCount) {
        throw new Error(`cmesh cluster ${i} index range ${triByteOffset}..${idxEnd} exceeds indexByteCount ${indexByteCount}`);
      }
      for (let k = triByteOffset; k < idxEnd; k++) {
        if (indexBytes[k] >= vertCount) {
          throw new Error(`cmesh cluster ${i} local index ${indexBytes[k]} out of range (vertCount ${vertCount})`);
        }
      }
      totalDagTriangles += triCount;
      if (selfErr === 0) sourceTriangleCount += triCount;
    }

    if (dagLevel > maxLevel) maxLevel = dagLevel;
  }

  return {
    header: {
      magic,
      version,
      flags,
      maxBvhDepth,
      bvhNodeCount,
      clusterCount,
      vertexCount,
      indexByteCount,
      aabbMin,
      extentScale,
      sectionOffsets,
    },
    bvhBytes,
    clusterBytes,
    vertexBytes,
    indexBytes,
    voxelBytes,
    voxelBrickCount,
    voxelClusterCount,
    hasVoxels,
    hasBones,
    rootSphere,
    dagLevelCount: maxLevel + 1,
    sourceTriangleCount,
    totalDagTriangles,
  };
}
