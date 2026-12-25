// Runtime `.avif` PBR scan loader & DataArrayTexture builder for `webgpu-biome` forest floor & mossy bark.
// Imports only `three/webgpu` so `boundary.test.mjs` stays clean and GPU memory is ref-counted cleanly across cycles.

import * as THREE from "three/webgpu";

export const BIOME_FLOOR_SCAN_IDS = ["woodland_floor", "oak_moss_bark"] as const;
export type BiomeFloorScanId = (typeof BIOME_FLOOR_SCAN_IDS)[number];
export const WOODLAND_FLOOR_LAYER = 0;
export const OAK_MOSS_BARK_LAYER = 1;
export const BIOME_FLOOR_SCAN_SIZE = 512;

export interface BiomeFloorScanArrays {
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
}

export function freedOnceUploaded<T extends THREE.Texture>(tex: T): T {
  const letGo = () => {
    const img = tex.image as { width: number; height: number; depth?: number } | null;
    if (img) {
      tex.image =
        img.depth !== undefined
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
    tex.onUpdate = () => {};
    letGo();
  };
  tex.addEventListener("dispose", letGo);
  return tex;
}

function assetUrlFor(id: BiomeFloorScanId, kind: "albedo" | "normal"): string {
  switch (`${id}.${kind}`) {
    case "woodland_floor.albedo":
      return new URL("./assets/woodland_floor.albedo.avif", import.meta.url).href;
    case "woodland_floor.normal":
      return new URL("./assets/woodland_floor.normal.avif", import.meta.url).href;
    case "oak_moss_bark.albedo":
      return new URL("./assets/oak_moss_bark.albedo.avif", import.meta.url).href;
    default:
      return new URL("./assets/oak_moss_bark.normal.avif", import.meta.url).href;
  }
}

function configureFloorArray(data: Uint8Array, size: number, layers: number): THREE.DataArrayTexture {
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
 * Synchronous `4x4x2` placeholder arrays (`woodland_floor` + `oak_moss_bark`) with RepeatWrapping
 * and mipmapped filter state so WebGPU samplers compile cleanly on frame 0.
 */
export function makePlaceholderBiomeFloorScans(): BiomeFloorScanArrays {
  const S = 4;
  const L = BIOME_FLOOR_SCAN_IDS.length;
  const layerBytes = S * S * 4;
  const albData = new Uint8Array(layerBytes * L);
  const nrmData = new Uint8Array(layerBytes * L);
  for (let i = 0; i < S * S; i++) {
    // Layer 0: warm woodland humus umber
    const o0 = i * 4;
    albData[o0] = 64;
    albData[o0 + 1] = 46;
    albData[o0 + 2] = 32;
    albData[o0 + 3] = 255;
    nrmData[o0] = 128;
    nrmData[o0 + 1] = 128;
    nrmData[o0 + 2] = 128;
    nrmData[o0 + 3] = 0;
    // Layer 1: fibrous oak/redwood mossy bark
    const o1 = layerBytes + i * 4;
    albData[o1] = 72;
    albData[o1 + 1] = 50;
    albData[o1 + 2] = 36;
    albData[o1 + 3] = 255;
    nrmData[o1] = 128;
    nrmData[o1 + 1] = 128;
    nrmData[o1 + 2] = 128;
    nrmData[o1 + 3] = 0;
  }
  return {
    albedo: freedOnceUploaded(configureFloorArray(albData, S, L)),
    normal: freedOnceUploaded(configureFloorArray(nrmData, S, L)),
  };
}

let pixelsPromise: Promise<{ albedo: Uint8Array; normal: Uint8Array } | null> | null = null;
let shared: { arrays: BiomeFloorScanArrays; users: number } | null = null;
const scratchCanvases = new Map<number, { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D }>();

function getScratchCanvas(size: number): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } {
  let entry = scratchCanvases.get(size);
  if (!entry) {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    entry = { canvas, ctx };
    scratchCanvases.set(size, entry);
  }
  return entry;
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
  const { ctx } = getScratchCanvas(size);
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  bmp.close();
  return new Uint8Array(img.data.buffer);
}

const canDecode = (): boolean =>
  typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";

function loadBiomeFloorPixels(): Promise<{ albedo: Uint8Array; normal: Uint8Array } | null> {
  if (!canDecode()) return Promise.resolve(null);
  if (!pixelsPromise) {
    pixelsPromise = (async () => {
      const S = BIOME_FLOOR_SCAN_SIZE;
      const L = BIOME_FLOOR_SCAN_IDS.length;
      const layerBytes = S * S * 4;
      const albData = new Uint8Array(layerBytes * L);
      const nrmData = new Uint8Array(layerBytes * L);
      const pairs = await Promise.all(
        BIOME_FLOOR_SCAN_IDS.map((id) =>
          Promise.all([decodeLayer(assetUrlFor(id, "albedo"), S), decodeLayer(assetUrlFor(id, "normal"), S)]),
        ),
      );
      pairs.forEach(([a, n], li) => {
        albData.set(a.subarray(0, layerBytes), li * layerBytes);
        nrmData.set(n.subarray(0, layerBytes), li * layerBytes);
      });
      return { albedo: albData, normal: nrmData };
    })().catch((err) => {
      pixelsPromise = null;
      console.warn("webgpu-biome: could not load floor/bark .avif scans:", err);
      return null;
    });
  }
  return pixelsPromise;
}

const arraysOf = (px: { albedo: Uint8Array; normal: Uint8Array }): BiomeFloorScanArrays => ({
  albedo: freedOnceUploaded(configureFloorArray(px.albedo.slice(), BIOME_FLOOR_SCAN_SIZE, BIOME_FLOOR_SCAN_IDS.length)),
  normal: freedOnceUploaded(configureFloorArray(px.normal.slice(), BIOME_FLOOR_SCAN_SIZE, BIOME_FLOOR_SCAN_IDS.length)),
});

/**
 * Acquire the shared ref-counted `512x512x2` biome floor & mossy bark `DataArrayTexture`s.
 * Call `release()` on dispose; when the last holder releases, GPU textures are disposed cleanly.
 */
export async function acquireBiomeFloorScans(): Promise<{ arrays: BiomeFloorScanArrays; release(): void } | null> {
  const px = await loadBiomeFloorPixels();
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

/** How many biome modules currently hold the shared floor/bark scan arrays (0 when none are on GPU). */
export function biomeFloorScansInUse(): number {
  return shared?.users ?? 0;
}

/** Drop decoded floor/bark pixel caches to release CPU memory. */
export function clearBiomeFloorCaches(): void {
  pixelsPromise = null;
}
