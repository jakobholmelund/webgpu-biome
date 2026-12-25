// The trees' vertices as the graphics card holds them: each number a 16-bit float (half the bytes of a 32-bit one,
// near enough to it that a tree drawn from them looks as it did), and the indices 16-bit where a run's fit. A run
// of pieces is drawn from its first vertex (`Range.baseVertex`), so its indices count from there, and stay small.

import * as THREE from "three/webgpu";

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** The 16-bit float nearest a number (ties to even, as `Float16Array` rounds), as its bits. */
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  const m = x & 0x7fffff;
  const e32 = (x >>> 23) & 0xff;
  if (e32 === 0xff) return sign | 0x7c00 | (m ? 0x200 : 0);
  const e = e32 - 112;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    // (Below the least normal half: a subnormal one, in steps of 2^-24, or zero.)
    if (e < -10) return sign;
    const full = m | 0x800000;
    const shift = 14 - e;
    let h = full >>> shift;
    const rest = full & ((1 << shift) - 1);
    const tie = 1 << (shift - 1);
    if (rest > tie || (rest === tie && h & 1)) h++;
    return sign | h;
  }
  let h = (e << 10) | (m >>> 13);
  const rest = m & 0x1fff;
  // (A carry out of the mantissa steps the exponent, up to infinity: as it should.)
  if (rest > 0x1000 || (rest === 0x1000 && h & 1)) h++;
  return sign | h;
}

/** The number a 16-bit float's bits stand for. */
export function fromHalf(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const e = (h >>> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return sign * m * 2 ** -24;
  if (e === 0x1f) return m ? NaN : sign * Infinity;
  return sign * (1 + m / 1024) * 2 ** (e - 15);
}

/**
 * Whether an attribute is held 16-bit. A dab's (`aDab`) is not: its fourth number is the dab's own (`own`), which
 * seeds its light in the crown (`crownAt`) and its sway, and 16 bits of it lit a crown's leaves otherwise to the
 * eye (c01 hole 1, from beside a tree: 15% of the picture's pixels changed, its crown's lit patches moved). Nor is
 * a vertex's place (`position`): 16 bits of a place up a crown 16 m tall are steps of 8 mm, and a palm's thin
 * leaflets moved by half of that changed five times the pixels the rest of the 16-bit numbers did (c01 hole 1, a
 * palm's crown from under it: 23,151 pixels against 5,122), for 4% of the memory saved. Nor is anything of a
 * palm's fronds (`fronds`): a frond flaps at a rate made of its own and its length (`aFrond`, `aAxis`), times the
 * clock, and a host's clock of a thousand hours (3.6e6 s, as the game's bench holds it) turned 16 bits' rounding
 * of that rate into another place in the beat altogether (c01 hole 1, under a palm: 26,622 pixels changed);
 * with those two 32-bit, the rest of a frond's numbers still moved its leaflets (4,281 pixels, 2,229 with none
 * 16-bit). Palms are few on a course, and their fronds a small share of its vertices.
 */
export const heldHalf = (name: string, fronds = false) => !fronds && name !== "aDab" && name !== "position";

type Float16ArrayCtor = {
  new (from: ArrayLike<number> | number): ArrayLike<number> & ArrayBufferView;
  new (buffer: ArrayBufferLike, byteOffset?: number, length?: number): ArrayLike<number> & ArrayBufferView;
};
const Float16 = (globalThis as { Float16Array?: Float16ArrayCtor }).Float16Array;

/**
 * Pre-encode an attribute's numbers into padded 16-bit half-float bit patterns (`Uint16Array`).
 * Three-component attributes are padded to four words per vertex (`width = 4`, fourth word `0`) so GPU
 * uploads match `halfAttribute` byte-for-byte.
 */
export function encodeHalfBits(array: Float32Array, size: number): Uint16Array {
  const width = size === 3 ? 4 : size;
  const count = array.length / size;
  if (Float16) {
    if (width === size) {
      const f16 = new Float16(array);
      return new Uint16Array(f16.buffer, f16.byteOffset, f16.length);
    }
    const out = new Float16(count * width) as unknown as Float32Array;
    for (let i = 0, j = 0; i < array.length; i += 3, j += 4) {
      out[j] = array[i];
      out[j + 1] = array[i + 1];
      out[j + 2] = array[i + 2];
    }
    return new Uint16Array(out.buffer, out.byteOffset, out.length);
  }
  const bits = new Uint16Array(count * width);
  for (let i = 0, j = 0; i < array.length; i += size, j += width) {
    for (let c = 0; c < size; c++) bits[j + c] = toHalf(array[i + c]);
  }
  return bits;
}

const EMPTY_U16 = new Uint16Array(0);

/** Zero-copy Three.js 16-bit float `BufferAttribute` directly viewing pre-encoded half-float bits. */
export function halfAttributeFromBits(bits: Uint16Array, size: number): THREE.BufferAttribute {
  const width = size === 3 ? 4 : size;
  if (Float16) {
    return new THREE.BufferAttribute(new Float16(bits.buffer, bits.byteOffset, bits.length) as unknown as THREE.TypedArray, width);
  }
  // Avoid `new THREE.Float16BufferAttribute(bits, width)` copying `bits` via `new Uint16Array(array)`.
  const attr = new THREE.Float16BufferAttribute(EMPTY_U16, width);
  attr.array = bits;
  (attr as { count: number }).count = bits.length / width;
  return attr;
}

/**
 * An attribute's numbers as 16-bit floats, for a vertex buffer. Three at a vertex are laid as four (the fourth
 * nought): the graphics card reads vertices whole 4-byte words at a time, and a shader asking for three of the
 * four is given them.
 */
export function halfAttribute(array: Float32Array, size: number): THREE.BufferAttribute {
  // (Where the browser has 16-bit float arrays, its own rounding, much the faster; else the same by hand.)
  if (size !== 3 && Float16) return new THREE.BufferAttribute(new Float16(array) as unknown as THREE.TypedArray, size);
  return halfAttributeJoined([array], size);
}

/**
 * `halfAttribute` of several arrays laid one after another (variants' pieces, `joinPieces`), as of the one array they
 * would make, without making it: each number rounded straight into its place.
 */
export function halfAttributeJoined(arrays: readonly Float32Array[], size: number): THREE.BufferAttribute {
  let count = 0;
  for (const a of arrays) count += a.length / size;
  const out = halfLaid(count, size);
  for (const a of arrays) out.put(a);
  return out.attribute();
}

/**
 * A 16-bit attribute of `count` vertices laid a run at a time (`put`, each run's numbers `size` at a vertex), each
 * number rounded as `halfAttribute` rounds it; then the attribute (`attribute`).
 */
export function halfLaid(count: number, size: number): { put(a: ArrayLike<number>): void; attribute(): THREE.BufferAttribute } {
  const width = size === 3 ? 4 : size;
  let j = 0;
  if (Float16) {
    // (Each number rounded as the browser's own array rounds one it is given: as it rounds a whole array it is made of.)
    const out = new Float16(count * width) as unknown as Float32Array;
    return {
      put(a) {
        if (width === size) {
          out.set(a, j);
          j += a.length;
          return;
        }
        // (Three laid as four, the fourth left nought: no widened copy of 32-bit numbers in between.)
        for (let i = 0; i < a.length; i += 3, j += 4) {
          out[j] = a[i];
          out[j + 1] = a[i + 1];
          out[j + 2] = a[i + 2];
        }
      },
      attribute: () => new THREE.BufferAttribute(out as unknown as THREE.TypedArray, width),
    };
  }
  const bits = new Uint16Array(count * width);
  return {
    put(a) {
      for (let i = 0; i < a.length; i += size, j += width) for (let c = 0; c < size; c++) bits[j + c] = toHalf(a[i + c]);
    },
    attribute: () => new THREE.Float16BufferAttribute(bits, width),
  };
}

/** Indices, 16-bit if every one fits (each counts from its run's first vertex), else as they are. */
export function indexAttribute(index: Uint32Array | Uint16Array): THREE.BufferAttribute {
  if (index instanceof Uint16Array) return new THREE.BufferAttribute(index, 1);
  // (Read only as far as the first that does not fit: a grove's lists are millions long, and most of them have one early.)
  let i = 0;
  while (i < index.length && index[i] < 0x10000) i++;
  return new THREE.BufferAttribute(i === index.length ? new Uint16Array(index) : index, 1);
}

/** `indexAttribute` of several runs of indices laid one after another (`joinPieces`), without laying them in 32 bits first where they fit in 16. */
export function indexAttributeJoined(indices: readonly (Uint32Array | Uint16Array)[]): THREE.BufferAttribute {
  let most = 0;
  let total = 0;
  for (const index of indices) {
    total += index.length;
    for (let i = 0; i < index.length; i++) if (index[i] > most) most = index[i];
  }
  const out = most < 0x10000 ? new Uint16Array(total) : new Uint32Array(total);
  let at = 0;
  for (const index of indices) {
    out.set(index, at);
    at += index.length;
  }
  return new THREE.BufferAttribute(out, 1);
}
