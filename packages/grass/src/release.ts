// Letting go of the processor's copies of what the graphics card already holds.
//
// three keeps a buffer's or a texture's array for as long as the object lives, though on WebGPU it reads it
// only to put it on the card (and again if told the array has changed). Arrays the grass never reads nor
// changes again after that are let go of here once the card has them: an empty array of the same kind is put
// in the array's place, so that what three reads of it besides its contents (the kind of number, for a
// vertex buffer's layout) is as it was. Nothing is put on the card again from them: a lost device is a
// reload for the host.

import type * as THREE from "three/webgpu";
import { StorageBufferAttribute } from "three/webgpu";

type Typed = THREE.TypedArray;

/** An empty array of the same kind as `a`. */
const emptyLike = (a: Typed): Typed => new (a.constructor as new (n: number) => Typed)(0);

/** Whether `attr` is on the card as it is now: its buffer made there, from the array as it is. */
export function attributeOnCard(renderer: THREE.Renderer, attr: THREE.BufferAttribute): boolean {
  // (The backend's own record of the attribute has its buffer once it is made; three's record has the
  // version it put there. A renderer without WebGPU keeps them otherwise: there nothing is let go of.)
  const backend = renderer.backend as unknown as { get?(o: object): { buffer?: unknown } };
  if (typeof backend.get !== "function" || !backend.get(attr).buffer) return false;
  const kept = (renderer as unknown as { _attributes?: { get(o: object): { version?: number } } })._attributes;
  return !!kept && kept.get(attr).version === attr.version;
}

/** Let go of `attr`'s array (see above). */
export function releaseArray(attr: THREE.BufferAttribute): void {
  if (attr.array.length > 0) attr.array = emptyLike(attr.array);
}

/** Whether `attr`'s array has been let go of. */
export function released(attr: THREE.BufferAttribute): boolean {
  return attr.array.length === 0;
}

/**
 * Make `attr`'s array (zeros, as it was made) only when it is first asked for: when three makes its buffer on
 * the card, or a pipeline that reads it. A layer never shown never has one. `length` is how many numbers it
 * has, for an attribute made with none yet (`cardOnly().make`); left out, it is the array's own.
 */
export function zerosWhenAsked<T extends THREE.BufferAttribute>(attr: T, length = attr.array.length): T {
  const Kind = attr.array.constructor as new (n: number) => Typed;
  let array: Typed | null = null;
  Object.defineProperty(attr, "array", {
    configurable: true,
    enumerable: true,
    get: () => (array ??= new Kind(length)),
    set: (v: Typed) => {
      array = v;
    },
  });
  return attr;
}

/**
 * Buffers only the graphics card writes (the compute passes' output), made as zeros: each has its array
 * only from when three first asks for it (`zerosWhenAsked`), and lets go of it once it is on the card
 * (`sweep`, each frame).
 */
export function cardOnly() {
  const waiting = new Set<THREE.BufferAttribute>();
  return {
    /**
     * A storage buffer of `count` items, `itemSize` floats each. It is made from an empty array and told its
     * count by hand: given a count, three's constructor makes the whole array of zeros there and then, which
     * would be dropped unread for the one made when asked (18 MB for the track grid, 10 MB for each of a
     * fine form's four, at every load).
     */
    make(count: number, itemSize: number): THREE.StorageBufferAttribute {
      const attr = new StorageBufferAttribute(new Float32Array(0), itemSize);
      // (three works the count out from the array, once, in the constructor; its types call it read-only.)
      (attr as { count: number }).count = count;
      waiting.add(zerosWhenAsked(attr, count * itemSize));
      return attr;
    },
    sweep(renderer: THREE.Renderer) {
      for (const attr of waiting) {
        if (!attributeOnCard(renderer, attr)) continue;
        releaseArray(attr);
        waiting.delete(attr);
      }
    },
    clear() {
      waiting.clear();
    },
  };
}

/**
 * Let go of a data texture's pixels each time they have been put on the card (three's `onUpdate`). `then` is
 * told, for a holder of the array to drop its own reference.
 */
export function releaseOnUpload(tex: THREE.Texture, then?: () => void): void {
  tex.onUpdate = () => {
    const image = tex.image as { data?: Typed | null };
    if (image?.data && image.data.length > 0) image.data = emptyLike(image.data);
    then?.();
  };
}
