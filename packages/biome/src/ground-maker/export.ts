// A ground to take away: its maps as PNG files, for any program there is, or a slab of it with its true relief as a .glb.

import { writeGlb, writePng } from "webgpu-trees";
import type { GroundScan } from "./finish.ts";

export interface GroundFile { name: string; bytes: Uint8Array }

/** Occlusion, roughness, metalness (none) in one picture's red, green and blue, as glTF has them. */
function packed(scan: GroundScan): Uint8Array {
  const out = new Uint8Array(scan.n * scan.n * 3);
  for (let i = 0; i < scan.open.length; i++) { out[i * 3] = scan.open[i]; out[i * 3 + 1] = scan.roughness[i]; }
  return out;
}

/**
 * Its maps: colour (sRGB, no light in it), normal (y up the picture, as OpenGL, Blender, Unity and Godot have it; Unreal
 * flips its green), height (16 bits: `height.png`'s white is `scan.depth` metres over its black), roughness, occlusion.
 */
export async function groundMaps(scan: GroundScan, name = "ground"): Promise<GroundFile[]> {
  const { n } = scan, height = new Uint16Array(n * n), grey = (data: Uint8Array | Uint16Array) => writePng({ width: n, height: n, channels: 1, data });
  for (let i = 0; i < height.length; i++) height[i] = Math.round(scan.height[i] * 65535);
  const all: [string, Promise<Uint8Array>][] = [
    ["color", writePng({ width: n, height: n, channels: 3, data: scan.color })], ["normal", writePng({ width: n, height: n, channels: 3, data: scan.normal })],
    ["height", grey(height)], ["roughness", grey(scan.roughness)], ["occlusion", grey(scan.open)],
  ];
  return Promise.all(all.map(async ([what, bytes]) => ({ name: `${name}_${what}.png`, bytes: await bytes })));
}

export interface GroundGlbOptions {
  /** How many squares its relief is a side (128, so 32,768 triangles): 0 for a flat sheet. */
  relief?: number;
  name?: string;
}
/** A slab of it, `scan.size` metres a side, its middle at the origin, y up: each edge meets the one across from it. */
export async function groundGlb(scan: GroundScan, { relief = 128, name = "Ground" }: GroundGlbOptions = {}): Promise<Uint8Array> {
  const { n, size, depth } = scan, cells = Math.max(1, Math.min(n, Math.round(relief) || 1)), side = cells + 1, position = new Float32Array(side * side * 3), normal = new Float32Array(side * side * 3), uv = new Float32Array(side * side * 2), index = new Uint32Array(cells * cells * 6);
  // (Each corner as high as the points round it, wrapped.)
  const reach = Math.max(1, Math.round(n / cells / 2));
  const highAt = (u: number, v: number): number => {
    if (!relief) return 0;
    const cx = Math.round(u * n), cy = Math.round(v * n);
    let sum = 0;
    for (let j = -reach; j < reach; j++) for (let i = -reach; i < reach; i++) sum += scan.height[((((cy + j) % n) + n) % n) * n + ((((cx + i) % n) + n) % n)];
    return (sum / (4 * reach * reach)) * depth;
  };
  let middle = 0;
  for (let y = 0, o = 0; y < side; y++) for (let x = 0; x < side; x++, o++) {
    const u = x / cells, v = y / cells, h = highAt(u, v);
    position.set([(u - 0.5) * size, h, (v - 0.5) * size], o * 3); normal[o * 3 + 1] = 1; uv.set([u, v], o * 2); middle += h;
  }
  // (Level with the ground it lies in: half of it stands over, half under. Its faces look straight up, for the normal map holds how it leans.)
  for (let o = 0; o < side * side; o++) position[o * 3 + 1] -= middle / (side * side);
  for (let y = 0, o = 0; y < cells; y++) for (let x = 0; x < cells; x++, o += 6) { const a = y * side + x, b = a + 1, c = a + side, d = c + 1; index.set([a, c, b, b, c, d], o); }
  const [color, bump, orm] = await Promise.all([scan.color, scan.normal, packed(scan)].map((data) => writePng({ width: n, height: n, channels: 3, data })));
  return writeGlb({
    name, generator: "webgpu-biome", extras: { metres: size, depth },
    pictures: [{ name: `${name}_color`, mimeType: "image/png", bytes: color }, { name: `${name}_normal`, mimeType: "image/png", bytes: bump }, { name: `${name}_occlusion_roughness`, mimeType: "image/png", bytes: orm }],
    materials: [{ name, baseColor: 0, normal: 1, occlusionRoughness: 2, repeat: true }],
    levels: [{ name, primitives: [{ material: 0, position, normal, uv, index }] }],
  });
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
/** Files in a .zip, laid in as they are: pictures are packed already. */
export function zipOf(files: readonly GroundFile[]): Uint8Array {
  const heads: Uint8Array[] = [], parts: Uint8Array[] = [], text = new TextEncoder();
  let at = 0;
  for (const f of files) {
    const name = text.encode(f.name);
    let crc = 0xffffffff;
    for (const b of f.bytes) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const head = (central: boolean): Uint8Array => {
      const h = new Uint8Array((central ? 46 : 30) + name.length), v = new DataView(h.buffer), o = central ? 2 : 0;
      v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
      if (central) v.setUint16(4, 20, true);
      v.setUint16(4 + o, 20, true); v.setUint16(6 + o, 0x0800, true);
      // (Every file of the first of January 1980: the same ground gives the same file.)
      v.setUint16(12 + o, 0x21, true); v.setUint32(14 + o, crc, true); v.setUint32(18 + o, f.bytes.length, true); v.setUint32(22 + o, f.bytes.length, true); v.setUint16(26 + o, name.length, true);
      if (central) v.setUint32(42, at, true);
      h.set(name, central ? 46 : 30);
      return h;
    };
    heads.push(head(true));
    const local = head(false);
    parts.push(local, f.bytes); at += local.length + f.bytes.length;
  }
  const size = heads.reduce((s, h) => s + h.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const p of [...parts, ...heads, end]) { out.set(p, o); o += p.length; }
  return out;
}
