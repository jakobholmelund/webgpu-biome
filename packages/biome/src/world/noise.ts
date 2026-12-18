// Pure deterministic 2D noise, hashing, and Voronoi primitives for Layer 0-3 world generation.
// Zero DOM/WebGPU dependencies so Web Workers, Node tests, and the main thread produce identical numbers.

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  const t = Math.abs(span) < 1e-9 ? (x >= edge1 ? 1 : 0) : clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic 32-bit integer mixer returning an unsigned 32-bit integer. */
export function hashU32(x: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x9e3779b1) ^ (seed | 0)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic 2D integer cell hash returning unsigned 32-bit integer. */
export function hash2i(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Deterministic 2D integer cell hash in `[0, 1)`. */
export function hash2f(ix: number, iz: number, seed: number): number {
  return hash2i(ix, iz, seed) / 4294967296;
}

/** Deterministic 2D integer cell jitter vector in `[0, 1)^2`. */
export function hash2Vec(ix: number, iz: number, seed: number): [number, number] {
  const h0 = hash2i(ix, iz, seed);
  const h1 = hashU32(h0, seed + 0x27d4eb2f);
  return [h0 / 4294967296, h1 / 4294967296];
}

const GRAD2_COS = new Float64Array(16);
const GRAD2_SIN = new Float64Array(16);
for (let i = 0; i < 16; i++) {
  const a = (i * Math.PI * 2) / 16;
  GRAD2_COS[i] = Math.cos(a);
  GRAD2_SIN[i] = Math.sin(a);
}

/** Smooth C2 quintic 2D gradient noise in `[-1, 1]`. */
export function gradNoise2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const g = (cx: number, cz: number, dx: number, dz: number): number => {
    const idx = hash2i(cx, cz, seed) & 15;
    return GRAD2_COS[idx] * dx + GRAD2_SIN[idx] * dz;
  };

  const n00 = g(ix, iz, fx, fz);
  const n10 = g(ix + 1, iz, fx - 1, fz);
  const n01 = g(ix, iz + 1, fx, fz - 1);
  const n11 = g(ix + 1, iz + 1, fx - 1, fz - 1);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.4142135623730951;
}

/** Multi-octave FBM in `[-1, 1]` (approximately normalized). */
export function fbm2(x: number, z: number, seed: number, octaves = 4, lacunarity = 2.02, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += gradNoise2(x * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Domain-warped FBM in `[-1, 1]`. */
export function warpedFbm2(
  x: number,
  z: number,
  seed: number,
  warpAmp = 0.45,
  warpFreq = 0.85,
  octaves = 4,
): number {
  const wx = fbm2(x * warpFreq + 13.7, z * warpFreq - 9.2, seed + 101, 3);
  const wz = fbm2(x * warpFreq - 7.4, z * warpFreq + 19.3, seed + 211, 3);
  return fbm2(x + wx * warpAmp, z + wz * warpAmp, seed + 307, octaves);
}

/** Ridged multifractal noise in `[0, 1]` for folded mountain belts and escarpments. */
export function ridgedFbm2(x: number, z: number, seed: number, octaves = 5, lacunarity = 2.07, gain = 0.5): number {
  let sum = 0;
  let amp = 0.5;
  let weight = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(gradNoise2(x * freq, z * freq, seed + i * 131));
    const signal = n * n * weight;
    weight = clamp01(signal * 1.85);
    sum += signal * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? clamp01(sum / norm) : 0;
}

export interface VoronoiSample2 {
  f1: number;
  f2: number;
  edgeDist: number;
  cellX: number;
  cellZ: number;
  cellHash: number;
  centerX: number;
  centerZ: number;
}

/** Deterministic 2D jittered Voronoi cellular query in cell units. */
export function voronoi2(x: number, z: number, seed: number, jitter = 0.78): VoronoiSample2 {
  const ix0 = Math.floor(x);
  const iz0 = Math.floor(z);
  const halfPad = 0.5 * (1 - jitter);
  let f1Sq = Infinity;
  let f2Sq = Infinity;
  let bestCx = ix0;
  let bestCz = iz0;
  let bestPx = x;
  let bestPz = z;
  let bestHash = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix0 + dx;
      const cz = iz0 + dz;
      const [jx, jz] = hash2Vec(cx, cz, seed);
      const px = cx + halfPad + jx * jitter;
      const pz = cz + halfPad + jz * jitter;
      const ddx = px - x;
      const ddz = pz - z;
      const dSq = ddx * ddx + ddz * ddz;
      if (dSq < f1Sq) {
        f2Sq = f1Sq;
        f1Sq = dSq;
        bestCx = cx;
        bestCz = cz;
        bestPx = px;
        bestPz = pz;
        bestHash = hash2f(cx, cz, seed + 53);
      } else if (dSq < f2Sq) {
        f2Sq = dSq;
      }
    }
  }

  const f1 = Math.sqrt(f1Sq);
  const f2 = Math.sqrt(f2Sq);
  return {
    f1,
    f2,
    edgeDist: Math.max(0, f2 - f1),
    cellX: bestCx,
    cellZ: bestCz,
    cellHash: bestHash,
    centerX: bestPx,
    centerZ: bestPz,
  };
}
