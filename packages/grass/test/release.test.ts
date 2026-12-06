// Letting go of the processor's copies of what the graphics card holds (release.ts, 0.2.4): a buffer only the
// card writes has its zeros only once three asks for them, and lets go of them once the card has the buffer; a
// data texture lets go of its pixels once they are put on the card. No GPU: the renderer's records are stubbed.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { attributeOnCard, cardOnly, releaseOnUpload, zerosWhenAsked } from "../src/release.ts";

/** A renderer's records as three keeps them: the backend's (with the buffer once made) and the attributes' versions. */
const fakeRenderer = () => {
  const backend = new Map<object, { buffer?: unknown }>();
  const versions = new Map<object, { version?: number }>();
  const get = <T>(m: Map<object, T>, o: object) => {
    if (!m.has(o)) m.set(o, {} as T);
    return m.get(o)!;
  };
  const renderer = { backend: { get: (o: object) => get(backend, o) }, _attributes: { get: (o: object) => get(versions, o) } } as unknown as THREE.Renderer;
  /** What three does when it puts `attr` on the card: reads its array, makes the buffer, notes the version. */
  const upload = (attr: THREE.BufferAttribute) => {
    get(backend, attr).buffer = { size: attr.array.byteLength };
    get(versions, attr).version = attr.version;
  };
  return { renderer, upload };
};

test("a buffer only the card writes makes its zeros when three first asks for them", () => {
  const attr = zerosWhenAsked(new THREE.StorageInstancedBufferAttribute(1000, 4));
  assert.equal(attr.count, 1000);
  const array = attr.array as Float32Array;
  assert.ok(array instanceof Float32Array);
  assert.equal(array.length, 4000);
  assert.ok(array.every((v) => v === 0));
  assert.equal(attr.array, array, "the same array each time it is asked for");
});

test("a buffer is let go of only once the card has it as it is, and keeps its kind and count", () => {
  const { renderer, upload } = fakeRenderer();
  const toCard = cardOnly();
  const attr = toCard.make(256, 4);
  toCard.sweep(renderer);
  assert.equal(attributeOnCard(renderer, attr), false);
  upload(attr);
  assert.equal(attributeOnCard(renderer, attr), true);
  // (Changed since it went: not let go of until it has gone again.)
  attr.needsUpdate = true;
  assert.equal(attributeOnCard(renderer, attr), false);
  toCard.sweep(renderer);
  assert.equal(attr.array.length, 1024);
  upload(attr);
  toCard.sweep(renderer);
  assert.equal(attr.array.length, 0);
  assert.ok(attr.array instanceof Float32Array, "an empty array of the same kind: three reads its kind for a vertex buffer's layout");
  assert.equal(attr.count, 256);
});

test("a buffer never put on the card never has its array made", () => {
  const { renderer } = fakeRenderer();
  const toCard = cardOnly();
  const attr = toCard.make(1 << 20, 4);
  // (A layer never shown: its buffer is never asked for, and the sweep does not ask for it either.)
  for (let i = 0; i < 3; i++) toCard.sweep(renderer);
  const own = Object.getOwnPropertyDescriptor(attr, "array")!;
  assert.equal(typeof own.get, "function");
  assert.equal(attributeOnCard(renderer, attr), false);
});

test("a buffer only the card writes is made with no array at all, and is told its count", () => {
  // (Given a count, three's constructor makes the whole array at once: 18 MB of zeros for the track grid,
  // dropped unread for the ones made when asked. Every Float32Array made by length is counted here.)
  const Real = globalThis.Float32Array;
  const made: number[] = [];
  globalThis.Float32Array = new Proxy(Real, {
    construct(target, args) {
      if (typeof args[0] === "number") made.push(args[0]);
      return Reflect.construct(target, args);
    },
  });
  try {
    const { renderer, upload } = fakeRenderer();
    const toCard = cardOnly();
    const attr = toCard.make(1 << 20, 4);
    assert.ok(attr.isStorageBufferAttribute);
    assert.equal(attr.count, 1 << 20);
    assert.equal(attr.itemSize, 4);
    toCard.sweep(renderer);
    assert.deepEqual(made, [0], "nothing but the empty array it is made from");
    // (three asks for it when it makes the buffer: the zeros, once, of the whole length.)
    upload(attr);
    assert.equal((renderer.backend as unknown as { get(o: object): { buffer: { size: number } } }).get(attr).buffer.size, 16 << 20);
    toCard.sweep(renderer);
    assert.equal(attr.array.length, 0);
    assert.equal(attr.count, 1 << 20);
  } finally {
    globalThis.Float32Array = Real;
  }
});

test("a data texture lets go of its pixels once they are put on the card, and its size stays", () => {
  const pixels = new Uint8Array(64 * 32 * 4 * 3).fill(7);
  const tex = new THREE.DataArrayTexture(pixels, 64, 32, 3);
  let told = 0;
  releaseOnUpload(tex, () => told++);
  assert.equal((tex.image as { data: Uint8Array }).data, pixels);
  // (three calls `onUpdate` after it has put a texture's pixels on the card.)
  tex.onUpdate!(tex);
  const image = tex.image as { data: Uint8Array; width: number; height: number; depth: number };
  assert.equal(image.data.length, 0);
  assert.ok(image.data instanceof Uint8Array);
  assert.deepEqual([image.width, image.height, image.depth], [64, 32, 3]);
  assert.equal(told, 1);
});
