// Releasing CPU typed arrays once the graphics card holds their buffers and textures,
// and clearing Three.js material node property caches on disposal.

import type * as THREE from "three/webgpu";

type Typed = THREE.TypedArray;

const emptyLike = (a: Typed): Typed => new (a.constructor as new (n: number) => Typed)(0);

/** Whether `attr` has a GPU buffer matching its current CPU version. */
export function attributeOnCard(renderer: THREE.Renderer, attr: THREE.BufferAttribute): boolean {
  const backend = renderer.backend as unknown as { get?(o: object): { buffer?: unknown } };
  if (typeof backend.get !== "function" || !backend.get(attr)?.buffer) return false;
  const kept = (renderer as unknown as { _attributes?: { get(o: object): { version?: number } } })._attributes;
  return !kept || kept.get(attr)?.version === attr.version;
}

/** Replace `attr.array` with an empty typed array of the same kind (keeping `.count` and `.itemSize`). */
export function releaseArray(attr: THREE.BufferAttribute): void {
  if (attr.array.length > 0) attr.array = emptyLike(attr.array);
}

/** Allocate `attr.array` lazily on first access so GPU-only buffers never retain unused zeros. */
export function zerosWhenAsked<T extends THREE.BufferAttribute>(attr: T): T {
  const length = attr.array.length;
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

/** Track GPU-written storage buffers and free their CPU arrays once uploaded to the device. */
export function cardOnly() {
  const waiting = new Set<THREE.BufferAttribute>();
  return {
    add<T extends THREE.BufferAttribute>(attr: T): T {
      waiting.add(zerosWhenAsked(attr));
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

/** Free a mesh's CPU vertex and index arrays once its GPU buffers are created (`onAfterRender`). */
export function freedOnceDrawn(mesh: THREE.Mesh): THREE.Mesh {
  const before = mesh.onAfterRender;
  mesh.onAfterRender = function (this: THREE.Mesh, ...args: Parameters<THREE.Object3D["onAfterRender"]>) {
    before.apply(this, args);
    const backend = (args[0] as unknown as { backend?: { has?(o: object): boolean } }).backend;
    if (!backend?.has) {
      mesh.onAfterRender = before;
      return;
    }
    const g = mesh.geometry;
    let left = 0;
    for (const a of [...Object.values(g.attributes), ...(g.index ? [g.index] : [])]) {
      if ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
      const b = a as THREE.BufferAttribute;
      if (b.array.length === 0) continue;
      if (backend.has(b)) releaseArray(b);
      else left++;
    }
    if (left === 0) mesh.onAfterRender = before;
  };
  return mesh;
}

/** Drop a texture's CPU pixel array once uploaded to the GPU while preserving dimensions (`width`/`height`/`depth`). */
export function freedOnceUploaded<T extends THREE.Texture>(tex: T): T {
  const letGo = () => {
    const img = tex.image as { width: number; height: number; depth?: number } | null;
    if (img) {
      tex.image = img.depth !== undefined
        ? { width: img.width, height: img.height, depth: img.depth, data: null }
        : { width: img.width, height: img.height, data: null };
    }
    if (tex.mipmaps?.length) {
      tex.mipmaps = tex.mipmaps.map((m) => ({
        width: (m as { width: number }).width,
        height: (m as { height: number }).height,
        data: null,
      })) as unknown as typeof tex.mipmaps;
    }
    tex.removeEventListener("dispose", letGo);
  };
  tex.onUpdate = () => {
    tex.onUpdate = null;
    letGo();
  };
  tex.addEventListener("dispose", letGo);
  return tex;
}

/** Null node slots on a disposed material so Three.js node caches cannot retain engine closures. */
export function letGoOfNodes(material: THREE.Material): void {
  const slots = material as unknown as Record<string, unknown>;
  for (const k of Object.keys(slots)) {
    if ((slots[k] as { isNode?: boolean } | null)?.isNode) slots[k] = null;
  }
}
