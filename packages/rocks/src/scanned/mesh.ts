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
  faceTheLost(place, normal, index, levels);
  return { place, map, normal, index, levels };
}

/**
 * The way corners face that have none in the file, from the triangles they are of. (Far off, a small stone may be worn down
 * to one triangle seen from both sides: the two sides' ways cancelled out where the file was made, and 0 long is no way.)
 */
function faceTheLost(place: Int16Array, normal: Int8Array, index: Uint16Array, levels: ScannedMesh["levels"]): void {
  const lost = (v: number) => normal[v * 4] === 0 && normal[v * 4 + 1] === 0 && normal[v * 4 + 2] === 0;
  const found = new Map<number, [number, number, number]>();
  for (let v = 0; v < normal.length / 4; v++) if (lost(v)) found.set(v, [0, 0, 0]);
  if (found.size === 0) return;
  // (Whether the triangles run counter-clockwise seen from outside, by what most of the other corners say.)
  let outward = 0;
  for (const l of levels) for (let t = l.firstCorner; t < l.firstCorner + l.corners; t += 3) {
    const tri = [index[t] + l.firstVertex, index[t + 1] + l.firstVertex, index[t + 2] + l.firstVertex], [a, b, c] = tri;
    const e = [0, 1, 2].map((k) => place[b * 4 + k] - place[a * 4 + k]), f = [0, 1, 2].map((k) => place[c * 4 + k] - place[a * 4 + k]);
    const way = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    for (const v of tri) {
      const sum = found.get(v);
      if (sum) for (let k = 0; k < 3; k++) sum[k] += way[k];
      else outward += Math.sign(way[0] * normal[v * 4] + way[1] * normal[v * 4 + 1] + way[2] * normal[v * 4 + 2]);
    }
  }
  for (const [v, sum] of found) {
    const long = Math.hypot(...sum), by = (outward < 0 ? -127 : 127) / (long || 1);
    if (long > 0) for (let k = 0; k < 3; k++) normal[v * 4 + k] = Math.round(sum[k] * by);
    else normal[v * 4 + 1] = 127;
  }
}

export async function loadScannedMesh(asset: ScannedAsset): Promise<ScannedMesh> {
  const res = await fetch(asset.mesh);
  if (!res.ok) throw new Error(`${asset.mesh}: ${res.status}`);
  return readScannedMesh(await inflate(new Uint8Array(await res.arrayBuffer())), asset);
}
