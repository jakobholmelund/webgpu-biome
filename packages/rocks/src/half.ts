// Vertex attributes as 16-bit floats (half the bytes of 32-bit floats) and 16-bit indices where a
// concatenated mesh fits under 65,536 vertices per draw (`baseVertex`). `position` stays 32-bit so
// rock surfaces and CPU colliders agree sub-millimetre.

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

/** Whether a rock mesh vertex attribute is packed as 16-bit floats (`position` stays 32-bit). */
export const heldHalf = (name: string): boolean => name !== "position";

type Float16ArrayCtor = new (from: ArrayLike<number> | number) => ArrayLike<number> & ArrayBufferView;
const Float16 = (globalThis as { Float16Array?: Float16ArrayCtor }).Float16Array;

/**
 * Pack an attribute's floats as 16-bit half-floats for a WebGPU vertex buffer.
 * Attributes of width 3 are padded to width 4 for 4-byte WebGPU vertex alignment.
 */
export function halfAttribute(array: Float32Array, size: number): THREE.BufferAttribute {
  const width = size === 3 ? 4 : size;
  if (Float16) {
    if (width === size) return new THREE.BufferAttribute(new Float16(array) as unknown as THREE.TypedArray, width);
    const n = array.length / size;
    const out = new Float16(n * width) as unknown as Float32Array;
    for (let i = 0, j = 0; i < array.length; i += size, j += width) {
      out[j] = array[i];
      out[j + 1] = array[i + 1];
      out[j + 2] = array[i + 2];
    }
    return new THREE.BufferAttribute(out as unknown as THREE.TypedArray, width);
  }
  const n = array.length / size;
  const bits = new Uint16Array(n * width);
  if (width === size) {
    for (let i = 0; i < array.length; i++) bits[i] = toHalf(array[i]);
  } else {
    for (let i = 0, j = 0; i < array.length; i += size, j += width) {
      bits[j] = toHalf(array[i]);
      bits[j + 1] = toHalf(array[i + 1]);
      bits[j + 2] = toHalf(array[i + 2]);
    }
  }
  return new THREE.Float16BufferAttribute(bits, width);
}

/** Pack indices as `Uint16Array` when all values fit below 65,536, otherwise keep `Uint32Array`. */
export function indexAttribute(index: Uint32Array): THREE.BufferAttribute {
  let most = 0;
  for (let i = 0; i < index.length; i++) if (index[i] > most) most = index[i];
  return new THREE.BufferAttribute(most < 0x10000 ? new Uint16Array(index) : index, 1);
}
