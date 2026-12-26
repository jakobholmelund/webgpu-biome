// Runtime `.avif` PBR scan loader & DataArrayTexture builder for `webgpu-rocks` v3.
// Strict zero external dependencies (`three` only).

import * as THREE from "three/webgpu";
import { freedOnceUploaded } from "./release.ts";

export const ROCK_SCAN_IDS = ["granite", "slate_schist", "sandstone", "limestone", "basalt", "bryophyte_moss"] as const;
export type RockScanId = (typeof ROCK_SCAN_IDS)[number];
export const MOSS_SCAN_LAYER = 5;
export const ROCK_SCAN_SIZE = 512;

export interface RockScanArrays {
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /**
   * Each layer's mean linear luminance (`ROCK_SCAN_IDS` order). A scan darker than its species' own colour is
   * lifted to it when drawn: the basalt scan's mean is about 0.02, where basalt species are coloured about 0.05.
   */
  meanLuminance: readonly number[];
}

/** The mean linear luminance of each `size`×`size` RGBA sRGB layer in `albedo` (every 4th texel each way). */
export function scanMeanLuminance(albedo: Uint8Array, size: number, layers: number): number[] {
  const lin = (v: number) => (v / 255) ** 2.2;
  const out: number[] = [];
  for (let l = 0; l < layers; l++) {
    let sum = 0;
    let n = 0;
    const base = l * size * size * 4;
    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        const o = base + (y * size + x) * 4;
        sum += 0.2126 * lin(albedo[o]) + 0.7152 * lin(albedo[o + 1]) + 0.0722 * lin(albedo[o + 2]);
        n++;
      }
    }
    out.push(n ? sum / n : 0);
  }
  return out;
}

/** Where a rock face's picture is (`ROCK_SCAN_IDS`): its colour, or its relief. For a host that draws with it itself. */
export function rockPictureUrl(id: RockScanId, map: "albedo" | "normal"): string {
  return assetUrlFor(id, map);
}

function assetUrlFor(id: RockScanId, kind: "albedo" | "normal"): string {
  switch (`${id}.${kind}`) {
    case "granite.albedo":
      return new URL("./assets/granite.albedo.avif", import.meta.url).href;
    case "granite.normal":
      return new URL("./assets/granite.normal.avif", import.meta.url).href;
    case "slate_schist.albedo":
      return new URL("./assets/slate_schist.albedo.avif", import.meta.url).href;
    case "slate_schist.normal":
      return new URL("./assets/slate_schist.normal.avif", import.meta.url).href;
    case "sandstone.albedo":
      return new URL("./assets/sandstone.albedo.avif", import.meta.url).href;
    case "sandstone.normal":
      return new URL("./assets/sandstone.normal.avif", import.meta.url).href;
    case "limestone.albedo":
      return new URL("./assets/limestone.albedo.avif", import.meta.url).href;
    case "limestone.normal":
      return new URL("./assets/limestone.normal.avif", import.meta.url).href;
    case "basalt.albedo":
      return new URL("./assets/basalt.albedo.avif", import.meta.url).href;
    case "basalt.normal":
      return new URL("./assets/basalt.normal.avif", import.meta.url).href;
    case "bryophyte_moss.albedo":
      return new URL("./assets/bryophyte_moss.albedo.avif", import.meta.url).href;
    default:
      return new URL("./assets/bryophyte_moss.normal.avif", import.meta.url).href;
  }
}

function configureRockArray(data: Uint8Array, size: number, layers: number): THREE.DataArrayTexture {
  const tex = new THREE.DataArrayTexture(data, size, size, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Synchronous `4x4x6` placeholder arrays with full RepeatWrapping + LinearMipmapLinearFilter sampler state
 * so Three.js builds mipmapped wrap samplers on frame 0 before async `.avif` scans complete.
 */
export function makePlaceholderRockArrays(): RockScanArrays {
  const S = 4;
  const L = ROCK_SCAN_IDS.length;
  const albData = new Uint8Array(S * S * 4 * L);
  const nrmData = new Uint8Array(S * S * 4 * L);
  for (let i = 0; i < S * S * L; i++) {
    albData[i * 4] = 128;
    albData[i * 4 + 1] = 128;
    albData[i * 4 + 2] = 128;
    albData[i * 4 + 3] = 205;
    nrmData[i * 4] = 128;
    nrmData[i * 4 + 1] = 128;
    nrmData[i * 4 + 2] = 128;
    nrmData[i * 4 + 3] = 255;
  }
  return {
    albedo: freedOnceUploaded(configureRockArray(albData, S, L)),
    normal: freedOnceUploaded(configureRockArray(nrmData, S, L)),
    meanLuminance: scanMeanLuminance(albData, S, L),
  };
}

/** The scans' decoded texels, kept for the page: textures made again after all were released need no fetch. */
let pixelsPromise: Promise<{ albedo: Uint8Array; normal: Uint8Array } | null> | null = null;
/** The arrays `loadRockScanArrays` hands out: one pair for the page, the caller's to keep. */
let cachedPromise: Promise<RockScanArrays | null> | null = null;
/** The arrays shared by rock sets (`acquireRockScanArrays`), and how many hold them. */
let shared: { arrays: RockScanArrays; users: number } | null = null;

let decodeCanvas: OffscreenCanvas | null = null;
let decodeCtx: OffscreenCanvasRenderingContext2D | null = null;
let decodeSize = 0;

function getDecodeCtx(size: number): OffscreenCanvasRenderingContext2D {
  if (!decodeCanvas || decodeSize !== size) {
    decodeCanvas = new OffscreenCanvas(size, size);
    decodeCtx = decodeCanvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    decodeSize = size;
  }
  return decodeCtx!;
}

async function decodeLayer(url: string, size: number): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
    resizeWidth: size,
    resizeHeight: size,
    resizeQuality: "high",
  });
  const ctx = getDecodeCtx(size);
  (ctx as { clearRect?: (x: number, y: number, w: number, h: number) => void }).clearRect?.(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  bmp.close();
  return new Uint8Array(img.data.buffer);
}

const canDecode = (): boolean => typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";

/** All 6 rock/moss PBR scan layers' texels, `512x512x6` each, fetched and decoded once a page. */
function loadRockScanPixels(): Promise<{ albedo: Uint8Array; normal: Uint8Array } | null> {
  if (!canDecode()) return Promise.resolve(null);
  if (!pixelsPromise) {
    pixelsPromise = (async () => {
      const S = ROCK_SCAN_SIZE;
      const L = ROCK_SCAN_IDS.length;
      const layerBytes = S * S * 4;
      const albData = new Uint8Array(layerBytes * L);
      const nrmData = new Uint8Array(layerBytes * L);
      const pairs = await Promise.all(
        ROCK_SCAN_IDS.map((id) => Promise.all([decodeLayer(assetUrlFor(id, "albedo"), S), decodeLayer(assetUrlFor(id, "normal"), S)])),
      );
      pairs.forEach(([a, n], li) => {
        albData.set(a.subarray(0, layerBytes), li * layerBytes);
        nrmData.set(n.subarray(0, layerBytes), li * layerBytes);
      });
      return { albedo: albData, normal: nrmData };
    })().catch((err) => {
      pixelsPromise = null;
      console.warn("webgpu-rocks: could not load .avif scan arrays:", err);
      return null;
    });
  }
  return pixelsPromise;
}

const arraysOf = (px: { albedo: Uint8Array; normal: Uint8Array }): RockScanArrays => ({
  albedo: freedOnceUploaded(configureRockArray(px.albedo.slice(), ROCK_SCAN_SIZE, ROCK_SCAN_IDS.length)),
  normal: freedOnceUploaded(configureRockArray(px.normal.slice(), ROCK_SCAN_SIZE, ROCK_SCAN_IDS.length)),
  meanLuminance: scanMeanLuminance(px.albedo, ROCK_SCAN_SIZE, ROCK_SCAN_IDS.length),
});

/**
 * Load and pack all 6 rock/moss PBR scan layers into `512x512x6` `DataArrayTexture`s: one pair for the page,
 * the same each call, which the caller keeps (rock sets made by `createRocks` hold their own, below).
 */
export function loadRockScanArrays(): Promise<RockScanArrays | null> {
  if (!canDecode()) return Promise.resolve(null);
  if (!cachedPromise) {
    cachedPromise = loadRockScanPixels().then((px) => {
      if (!px) cachedPromise = null;
      return px ? arraysOf(px) : null;
    });
  }
  return cachedPromise;
}

/**
 * The scan arrays for one rock set (or anything else drawn with them, such as a host's ground), shared with
 * every other holder: `release` when done. The last to release disposes them; one that acquires after that
 * has them made again from the texels kept.
 */
export async function acquireRockScanArrays(): Promise<{ arrays: RockScanArrays; release(): void } | null> {
  const px = await loadRockScanPixels();
  if (!px) return null;
  if (!shared) shared = { arrays: arraysOf(px), users: 0 };
  const entry = shared;
  entry.users++;
  let released = false;
  return {
    arrays: entry.arrays,
    release() {
      if (released) return;
      released = true;
      entry.users--;
      if (entry.users > 0) return;
      entry.arrays.albedo.dispose();
      entry.arrays.normal.dispose();
      if (shared === entry) shared = null;
    },
  };
}

/** How many rock sets hold the shared scan arrays now (0 when none are on the GPU). For tests. */
export function rockScanArraysInUse(): number {
  return shared?.users ?? 0;
}

/** Drop decoded scan pixels kept across rock sets so a host done with rocks frees all CPU memory. */
export function clearRockCaches(): void {
  pixelsPromise = null;
  cachedPromise = null;
}
