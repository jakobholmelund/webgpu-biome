// Runtime `.avif` PBR scan loader & DataArrayTexture builder for `webgpu-rocks` v3.
// Strict zero external dependencies (`three` only).

import * as THREE from "three/webgpu";

export const ROCK_SCAN_IDS = ["granite", "slate_schist", "sandstone", "limestone", "basalt", "bryophyte_moss"] as const;
export type RockScanId = (typeof ROCK_SCAN_IDS)[number];
export const MOSS_SCAN_LAYER = 5;
export const ROCK_SCAN_SIZE = 512;

export interface RockScanArrays {
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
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
    albedo: configureRockArray(albData, S, L),
    normal: configureRockArray(nrmData, S, L),
  };
}

let cachedPromise: Promise<RockScanArrays | null> | null = null;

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
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  bmp.close();
  return new Uint8Array(img.data.buffer);
}

/** Load and pack all 6 rock/moss PBR scan layers into `512x512x6` `DataArrayTexture`s. */
export function loadRockScanArrays(): Promise<RockScanArrays | null> {
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    return Promise.resolve(null);
  }
  if (!cachedPromise) {
    cachedPromise = (async () => {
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
      return {
        albedo: configureRockArray(albData, S, L),
        normal: configureRockArray(nrmData, S, L),
      };
    })().catch((err) => {
      cachedPromise = null;
      console.warn("webgpu-rocks: could not load .avif scan arrays:", err);
      return null;
    });
  }
  return cachedPromise;
}
