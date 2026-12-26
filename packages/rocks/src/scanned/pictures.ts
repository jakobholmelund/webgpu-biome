// The sheets and the tiles laid over them, fetched, decoded and stacked into three texture arrays.

import * as THREE from "three/webgpu";
import { freedOnceUploaded } from "../release.ts";
import { COVER } from "./catalogue.ts";
import type { ScannedSheet } from "./types.ts";

/** Dots a side of the shipped pictures. */
export const SCANNED_PICTURE_SIZE = 1024;

export interface ScannedPictures {
  /** A layer a sheet: colour (sRGB) and how open to the sky (a). */
  colour: THREE.DataArrayTexture;
  /** A layer a sheet: normal in the thing's own axes, and the moss the scan wore (a). */
  normal: THREE.DataArrayTexture;
  /** Moss, lichen, litter and grain: see `COVER`. */
  cover: THREE.DataArrayTexture;
}

const stack = (size: number, layers: number, name: string, repeat: boolean): THREE.DataArrayTexture => {
  const t = new THREE.DataArrayTexture(new Uint8Array(size * size * 4 * layers), size, size, layers);
  t.name = name;
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  return t;
};

let canvas: OffscreenCanvas | null = null;
/** A picture's dots, four bytes each, opaque: colour a canvas keeps as it was only where nothing is see-through. */
export async function readScannedPicture(url: string, size: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none", resizeWidth: size, resizeHeight: size, resizeQuality: "high" });
  // (Drawn and read in one go, so one canvas does for all of them.)
  if (!canvas || canvas.width !== size) canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, size, size).data;
}

/** Whether pictures can be decoded here at all (not in Node). */
export const canDecode = (): boolean => typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";

export async function loadScannedPictures(sheets: readonly ScannedSheet[], size: number, coverSize: number): Promise<ScannedPictures> {
  const colour = stack(size, sheets.length, "scanned-colour", false), normal = stack(size, sheets.length, "scanned-normal", false);
  const cover = stack(coverSize, COVER.layers.length, "scanned-cover", true);
  const lay = (t: THREE.DataArrayTexture, layer: number, rgb: Uint8ClampedArray, a: Uint8ClampedArray, from: number) => {
    const out = t.image.data as Uint8Array, at = layer * rgb.length;
    out.set(rgb, at);
    for (let i = 0; i < rgb.length; i += 4) out[at + i + 3] = a[i + from];
  };
  await Promise.all([
    ...sheets.map(async (s, i) => {
      const [c, n, m] = await Promise.all([readScannedPicture(s.colour, size), readScannedPicture(s.normal, size), readScannedPicture(s.more, size)]);
      lay(colour, i, c, m, 0);
      lay(normal, i, n, m, 1);
    }),
    ...COVER.layers.map(async ([rgb, a], i) => lay(cover, i, ...(await Promise.all([readScannedPicture(rgb, coverSize), readScannedPicture(a, coverSize)])), 0)),
  ]);
  for (const t of [colour, normal, cover]) { t.needsUpdate = true; freedOnceUploaded(t); }
  return { colour, normal, cover };
}
