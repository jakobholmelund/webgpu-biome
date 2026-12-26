// A binary glTF 2.0 file (`.glb`) from plain arrays: just what a tree needs, and nothing a reader may not know.
// No three, no DOM: it runs in a page, a worker and Node.

/** A picture as it goes in the file. */
export interface GlbPicture {
  name: string;
  mimeType: "image/png" | "image/jpeg";
  bytes: Uint8Array;
}

export interface GlbMaterial {
  name: string;
  /** Pictures, by their number in `GlbScene.pictures`. */
  baseColor?: number;
  normal?: number;
  /** Occlusion in red, roughness in green, metalness in blue. */
  occlusionRoughness?: number;
  roughness?: number;
  /** Cut out where the picture's alpha is under this; left out, opaque. */
  alphaCutoff?: number;
  doubleSided?: boolean;
  /**
   * How much of the light it keeps goes through it to its other side, 0..1, and what its colour is multiplied by on the
   * way: a leaf against the sun. Written as `KHR_materials_diffuse_transmission`, which a reader that does not know it
   * leaves out.
   */
  through?: { share: number; tint: readonly [number, number, number] };
  /** The pictures run on past their edges (bark), or end there (an atlas). */
  repeat?: boolean;
}

/** One material's triangles. Positions in metres, y up, the tree's foot at the origin. */
export interface GlbPrimitive {
  material: number;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Toward the picture's right, and which hand its up is on, four a vertex; left out, the reader works them out. */
  tangent?: Float32Array;
  /** Linear colour the picture is multiplied by, 0..1, three a vertex. */
  color?: Float32Array;
  /** What the picture's alpha is multiplied by, 0..1, one a vertex (with `color`). */
  alpha?: Float32Array;
  /** Two numbers a vertex, 0..1 (`TEXCOORD_1`, `TEXCOORD_2`): a tree's wind. */
  uv1?: Float32Array;
  uv2?: Float32Array;
  index: Uint32Array;
}

export interface GlbNode {
  name: string;
  primitives: GlbPrimitive[];
}

export interface GlbScene {
  name: string;
  pictures: GlbPicture[];
  materials: GlbMaterial[];
  /**
   * The tree at each level of detail, nearest first. The scene holds the first; the others hang on it by `MSFT_lod`, so a
   * reader that does not know the extension shows the tree once, at its best, and not every level inside the others.
   */
  levels: GlbNode[];
  /** The share of the screen's height each level is drawn from (`MSFT_screencoverage`), as many as there are levels. */
  coverage?: number[];
  extras?: Record<string, unknown>;
  generator?: string;
}

const FLOAT = 5126, UNSIGNED_BYTE = 5121, UNSIGNED_SHORT = 5123, UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;
const THROUGH = "KHR_materials_diffuse_transmission";
const LINEAR = 9729, LINEAR_MIPMAP_LINEAR = 9987, REPEAT = 10497, CLAMP = 33071;

type Json = Record<string, unknown>;

/** A `.glb` holding `scene`. */
export function writeGlb(scene: GlbScene): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const bufferViews: Json[] = [], accessors: Json[] = [];
  const view = (bytes: Uint8Array, target?: number): number => {
    const pad = (4 - (length % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      length += pad;
    }
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    chunks.push(bytes);
    length += bytes.byteLength;
    return bufferViews.length - 1;
  };
  const bytesOf = (a: ArrayBufferView): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const accessor = (a: ArrayBufferView, componentType: number, type: string, count: number, target: number, more: Json = {}): number => {
    accessors.push({ bufferView: view(bytesOf(a), target), componentType, count, type, ...more });
    return accessors.length - 1;
  };
  const shares = (a: Float32Array): number => {
    const u = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) u[i] = Math.round(Math.min(1, Math.max(0, a[i])) * 65535);
    return accessor(u, UNSIGNED_SHORT, "VEC2", a.length / 2, ARRAY_BUFFER, { normalized: true });
  };

  const meshes = scene.levels.map((level) => ({
    name: level.name,
    primitives: level.primitives.map((p) => {
      const count = p.position.length / 3;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.position.length; i++) {
        const k = i % 3;
        if (p.position[i] < min[k]) min[k] = p.position[i];
        if (p.position[i] > max[k]) max[k] = p.position[i];
      }
      const attributes: Json = {
        POSITION: accessor(p.position, FLOAT, "VEC3", count, ARRAY_BUFFER, { min, max }),
        NORMAL: accessor(p.normal, FLOAT, "VEC3", count, ARRAY_BUFFER),
        TEXCOORD_0: accessor(p.uv, FLOAT, "VEC2", count, ARRAY_BUFFER),
      };
      if (p.tangent) attributes.TANGENT = accessor(p.tangent, FLOAT, "VEC4", count, ARRAY_BUFFER);
      if (p.uv1) attributes.TEXCOORD_1 = shares(p.uv1);
      if (p.uv2) attributes.TEXCOORD_2 = shares(p.uv2);
      if (p.color) {
        const c = new Uint8Array(count * 4).fill(255);
        for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) c[i * 4 + k] = Math.round(Math.min(1, Math.max(0, p.color[i * 3 + k])) * 255);
        if (p.alpha) for (let i = 0; i < count; i++) c[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, p.alpha[i])) * 255);
        attributes.COLOR_0 = accessor(c, UNSIGNED_BYTE, "VEC4", count, ARRAY_BUFFER, { normalized: true });
      }
      // (65535 itself is a strip's restart, which no index may be.)
      const index = count < 65535 ? Uint16Array.from(p.index) : p.index;
      return {
        attributes,
        indices: accessor(index, index instanceof Uint16Array ? UNSIGNED_SHORT : UNSIGNED_INT, "SCALAR", index.length, ELEMENT_ARRAY_BUFFER),
        material: p.material,
      };
    }),
  }));

  const images = scene.pictures.map((p) => ({ name: p.name, mimeType: p.mimeType, bufferView: view(p.bytes) }));
  // (Two ways to read a picture: running on, and held at its edges.)
  const samplers = [REPEAT, CLAMP].map((wrap) => ({ magFilter: LINEAR, minFilter: LINEAR_MIPMAP_LINEAR, wrapS: wrap, wrapT: wrap }));
  const textures: Json[] = [];
  const textureOf = (picture: number, repeat: boolean): number => {
    const sampler = repeat ? 0 : 1;
    const at = textures.findIndex((t) => t.source === picture && t.sampler === sampler);
    if (at >= 0) return at;
    textures.push({ source: picture, sampler });
    return textures.length - 1;
  };
  const materials = scene.materials.map((m) => {
    const tex = (picture: number) => ({ index: textureOf(picture, m.repeat ?? false) });
    const orm = m.occlusionRoughness;
    return {
      name: m.name,
      pbrMetallicRoughness: {
        ...(m.baseColor !== undefined ? { baseColorTexture: tex(m.baseColor) } : {}),
        metallicFactor: 0,
        roughnessFactor: m.roughness ?? 1,
        ...(orm !== undefined ? { metallicRoughnessTexture: tex(orm) } : {}),
      },
      ...(m.normal !== undefined ? { normalTexture: tex(m.normal) } : {}),
      ...(orm !== undefined ? { occlusionTexture: tex(orm) } : {}),
      ...(m.alphaCutoff !== undefined ? { alphaMode: "MASK", alphaCutoff: m.alphaCutoff } : {}),
      ...(m.doubleSided ? { doubleSided: true } : {}),
      ...(m.through && m.baseColor !== undefined ? { extensions: { [THROUGH]: { diffuseTransmissionFactor: m.through.share, diffuseTransmissionColorFactor: [...m.through.tint], diffuseTransmissionColorTexture: tex(m.baseColor) } } } : {}),
    };
  });

  const nodes: Json[] = scene.levels.map((level, i) => ({ name: level.name, mesh: i }));
  const more = scene.levels.length > 1;
  if (more) {
    nodes[0].extensions = { MSFT_lod: { ids: scene.levels.slice(1).map((_, i) => i + 1) } };
    if (scene.coverage) nodes[0].extras = { MSFT_screencoverage: scene.coverage };
  }
  const extensionsUsed = [...(more ? ["MSFT_lod"] : []), ...(materials.some((m) => "extensions" in m) ? [THROUGH] : [])];
  const json: Json = {
    asset: { version: "2.0", generator: scene.generator ?? "webgpu-trees", ...(scene.extras ? { extras: scene.extras } : {}) },
    ...(extensionsUsed.length ? { extensionsUsed } : {}),
    scene: 0,
    scenes: [{ name: scene.name, nodes: [0] }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: length + ((4 - (length % 4)) % 4) }],
    ...(materials.length ? { materials } : {}),
    ...(images.length ? { images, samplers, textures } : {}),
  };

  const text = new TextEncoder().encode(JSON.stringify(json));
  const textLength = text.length + ((4 - (text.length % 4)) % 4);
  const binLength = length + ((4 - (length % 4)) % 4);
  const out = new Uint8Array(12 + 8 + textLength + 8 + binLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, textLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  // (The text is padded with spaces, the numbers with zeros.)
  out.fill(0x20, 20, 20 + textLength);
  out.set(text, 20);
  dv.setUint32(20 + textLength, binLength, true);
  dv.setUint32(24 + textLength, 0x004e4942, true);
  let at = 28 + textLength;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** What is in a `.glb`: its JSON and its numbers. */
export function readGlb(bytes: Uint8Array): { json: Record<string, any>; bin: Uint8Array } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("readGlb: not a .glb");
  const n = dv.getUint32(12, true);
  return { json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + n))), bin: bytes.subarray(28 + n) };
}
