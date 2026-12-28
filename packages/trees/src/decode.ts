// A picture's texels from its file: fetched and decoded by the browser, read back from a canvas. Plain DOM,
// no three, and nothing a worker lacks (OffscreenCanvas, createImageBitmap), so a worker decodes as the page does.

import { type Pixels } from "./mips.ts";

/** A picture's texels, as they are in the file: RGBA8, no colour conversion, alpha not multiplied in. */
export async function decode(url: string, size?: number): Promise<Pixels> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: "high" as const } : {}) });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { data: new Uint8Array(img.data.buffer), width: img.width, height: img.height };
}

/** What to do about it, where the address in `err` shows that Vite's dev server has bundled the library away from its pictures; else nothing. */
export const movedByVite = (err: unknown): string =>
  /\/\.vite\/deps[^/]*\//.test(String(err)) ? ` Vite's dev server has bundled the library away from its pictures. In vite.config set optimizeDeps: { include: ["three/webgpu", "three/tsl"], exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora", "webgpu-rocks", "webgpu-stage", "webgpu-clusters"] } (the ones you have), then start it again.` : "";

/**
 * A worker's first picture read back (a canvas's `drawImage`) waits, holding the worker, until the page's thread is
 * free (Chrome: what reads it back is set up through the page); later ones do not. So a worker reads back one
 * texel as it starts, while the page is free (growWorker.ts): its pictures then come whatever holds the page.
 */
export async function readBackOnce(): Promise<void> {
  try {
    const bmp = await createImageBitmap(new ImageData(1, 1));
    const ctx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    ctx.drawImage(bmp, 0, 0);
    ctx.getImageData(0, 0, 1, 1);
    bmp.close();
  } catch {
    // (Nothing to set up where there is no canvas: `decode` will say so itself.)
  }
}
