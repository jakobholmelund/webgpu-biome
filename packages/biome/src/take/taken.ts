// What every kind of thing is taken away as: a `.glb` a level of detail, or one file with all of them (as `webgpu-trees`
// has its trees).

import { type GlbNode, type GlbPicture, type GlbScene, writeGlb, writePng } from "webgpu-trees";

export interface Taken {
  levels: { name: string; triangles: number; vertices: number }[];
  /** The file of one level: what every program reads. The first is the thing at its best. */
  file(level?: number): Uint8Array;
  /** One file with every level, the first in its scene and the others hung on it by `MSFT_lod`. Not for a program that does not know the extension: Blender shows them all at once. */
  together(): Uint8Array;
}

/** Four bytes a point, rows from the top. */
export interface Picture { width: number; height: number; data: Uint8Array }

/** JPEG where the browser can, PNG where not; `cutout` always PNG, for its alpha. */
export async function encodePicture(name: string, p: Picture, kind: "color" | "data" | "cutout"): Promise<GlbPicture> {
  if (kind !== "cutout" && typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(p.width, p.height), ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | null;
    if (ctx) {
      const opaque = new Uint8ClampedArray(p.data);
      for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
      ctx.putImageData(new ImageData(opaque, p.width, p.height), 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      if (blob.type === "image/jpeg") return { name, mimeType: "image/jpeg", bytes: new Uint8Array(await blob.arrayBuffer()) };
    }
  }
  if (kind === "cutout") return { name, mimeType: "image/png", bytes: await writePng({ width: p.width, height: p.height, channels: 4, data: p.data }) };
  const rgb = new Uint8Array(p.width * p.height * 3);
  for (let i = 0; i < p.width * p.height; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = p.data[i * 4 + k];
  return { name, mimeType: "image/png", bytes: await writePng({ width: p.width, height: p.height, channels: 3, data: rgb }) };
}

/** `scene`, to be written a level at a time. `coverage`: the share of the screen's height the thing fills when each level gives way to the next. */
export function takenOf(scene: Omit<GlbScene, "levels" | "coverage" | "generator">, levels: GlbNode[], coverage: number[]): Taken {
  const whole = { ...scene, generator: "webgpu-biome" };
  return {
    levels: levels.map((l) => ({ name: l.name, triangles: l.primitives.reduce((s, p) => s + p.index.length / 3, 0), vertices: l.primitives.reduce((s, p) => s + p.position.length / 3, 0) })),
    file(level = 0) {
      if (!levels[level]) throw new Error(`there is no level ${level}: ${levels.length} in all`);
      return writeGlb({ ...whole, name: levels[level].name, levels: [levels[level]] });
    },
    together: () => writeGlb({ ...whole, levels, coverage }),
  };
}
