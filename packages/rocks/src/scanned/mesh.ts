// Reads the packed levels that tools/scanned/kit.py (`pack_mesh`) writes: columns of differences, deflated.

import type { ScannedAsset } from "./types.ts";

export interface ScannedMesh {
  /** Place and ambient light, 4 numbers of 16 bits a corner, -1..1 of `asset.size`. */
  place: Int16Array;
  /** Place on the sheet, 2 numbers of 16 bits, 0..1. */
  map: Uint16Array;
  /** The way it faces, 4 numbers of 8 bits (the last is 0). */
  normal: Int8Array;
  /** Per level, corners counted from the level's own first vertex. */
  index: Uint16Array;
  levels: { firstVertex: number; firstCorner: number; corners: number }[];
}

export async function inflate(packed: Uint8Array): Promise<Uint8Array> {
  const through = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(through).arrayBuffer());
}

/** Unpack the bytes of a thing's `.mesh` file, inflated. */
export function readScannedMesh(raw: Uint8Array, asset: Pick<ScannedAsset, "name" | "levels">): ScannedMesh {
  let vertices = 0, corners = 0;
  for (const l of asset.levels) { vertices += l.vertices; corners += l.corners; }
  if (raw.length !== vertices * 15 + corners * 2) throw new Error(`webgpu-rocks: ${asset.name}'s mesh is ${raw.length} bytes, not ${vertices * 15 + corners * 2}`);
  const place = new Int16Array(vertices * 4), map = new Uint16Array(vertices * 2), normal = new Int8Array(vertices * 4), index = new Uint16Array(corners);
  const levels: ScannedMesh["levels"] = [];
  let at = 0, v0 = 0, c0 = 0;
  const wide = (out: Int16Array | Uint16Array, first: number, stride: number, n: number) => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const z = raw[at + i] | (raw[at + n + i] << 8);
      sum = (sum + ((z >>> 1) ^ -(z & 1))) & 0xffff;
      out[first + i * stride] = sum;
    }
    at += 2 * n;
  };
  for (const l of asset.levels) {
    for (let k = 0; k < 4; k++) wide(place, v0 * 4 + k, 4, l.vertices);
    for (let k = 0; k < 2; k++) wide(map, v0 * 2 + k, 2, l.vertices);
    wide(index, c0, 1, l.corners);
    for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let i = 0; i < l.vertices; i++) { sum = (sum + raw[at + i]) & 0xff; normal[(v0 + i) * 4 + k] = sum; }
      at += l.vertices;
    }
    levels.push({ firstVertex: v0, firstCorner: c0, corners: l.corners });
    v0 += l.vertices;
    c0 += l.corners;
  }
  return { place, map, normal, index, levels };
}

export async function loadScannedMesh(asset: ScannedAsset): Promise<ScannedMesh> {
  const res = await fetch(asset.mesh);
  if (!res.ok) throw new Error(`${asset.mesh}: ${res.status}`);
  return readScannedMesh(await inflate(new Uint8Array(await res.arrayBuffer())), asset);
}
