// Loader & GPU texture-array manager for the 16-asset Pacific Gorge Photogrammetry
// + TRELLIS.2-4B BVH4 Nanite kit (`8` CC0 Poly Haven scans at layers 0..7 + `8`
// bespoke TRELLIS.2-4B landmarks at layers 8..15).
//
// Invariants:
//   - Returns `null` cleanly in headless Node tests or when `scans === false`.
//   - Module-scope CPU cache prevents HTTP re-fetching & re-decoding across `?cycle=2`.
//   - Per-instance WebGPU `texture_2d_array` pair (`albedoArray`, `normalArray`, 16 layers
//     each -> strictly 2 sampled textures total) is created fresh and destroyed cleanly
//     on `dispose()` so `afterDisposeCounts` reports `{ buffers: 0, textures: 0 }`.

import {
  type ClusterRockMaterial,
  type ParsedCmesh,
  parseCmesh,
} from "webgpu-clusters";

export interface PhotogrammetryBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly rootSphere: readonly [number, number, number, number];
}

export interface PhotogrammetryAssetMeta {
  readonly id: string;
  readonly layer: number;
  readonly source?: string;
  readonly sourceLabel?: string;
  readonly cmesh: string;
  readonly cmeshBytes: number;
  readonly diff: string;
  readonly nor: string;
  readonly arm: string;
  readonly sourceTriangles: number;
  readonly totalDagTriangles: number;
  readonly dagLevels: number;
  readonly clusterCount: number;
  readonly vertexCount: number;
  readonly hasUvs: boolean;
  readonly bounds: PhotogrammetryBounds;
}

export interface HeroGorgePhotogrammetryKit {
  readonly assets: readonly PhotogrammetryAssetMeta[];
  readonly meshes: readonly ParsedCmesh[];
  readonly materials: readonly ClusterRockMaterial[];
  readonly albedoArray: GPUTexture;
  readonly normalArray: GPUTexture;
  readonly texSize: number;
  readonly mipLevels: number;
  getGpuResourceCounts(): { buffers: number; textures: number };
  dispose(): void;
}

const TEX_SIZE = 1024;
const MIP_LEVELS = 11; // 1024 -> 1

interface CachedLayerMips {
  readonly albMips: Uint8Array<ArrayBuffer>[];
  readonly nrmMips: Uint8Array<ArrayBuffer>[];
}

interface CachedPhotogrammetryCpuData {
  readonly assets: readonly PhotogrammetryAssetMeta[];
  readonly meshes: readonly ParsedCmesh[];
  readonly layers: readonly CachedLayerMips[];
}

const cpuCache = new Map<string, Promise<CachedPhotogrammetryCpuData | null>>();

function defaultBaseUrl(): string {
  // (Not shipped, so a bundler is told not to look for it: without these files `null` comes back.)
  return new URL(/* @vite-ignore */ "../../lab/assets/photogrammetry", import.meta.url).href.replace(/\/$/, "");
}

async function loadImagePixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed loading ${url}: HTTP ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bmp.close();
    throw new Error("OffscreenCanvas 2d context unavailable");
  }
  ctx.drawImage(bmp, 0, 0, size, size);
  bmp.close();
  return ctx.getImageData(0, 0, size, size).data;
}

function downsampleMip(src: Uint8Array<ArrayBuffer>, w: number, isNormal: boolean): Uint8Array<ArrayBuffer> {
  const nw = Math.max(1, w >> 1);
  const out = new Uint8Array(new ArrayBuffer(nw * nw * 4));
  for (let y = 0; y < nw; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(w - 1, x * 2 + dx);
          const sy = Math.min(w - 1, y * 2 + dy);
          const o = (sy * w + sx) * 4;
          r += src[o];
          g += src[o + 1];
          b += src[o + 2];
          a += src[o + 3];
        }
      }
      const dst = (y * nw + x) * 4;
      if (isNormal) {
        let nx = (r * 0.25) / 127.5 - 1;
        let ny = (g * 0.25) / 127.5 - 1;
        const len = Math.hypot(nx, ny);
        if (len > 1.0) {
          nx /= len;
          ny /= len;
        }
        out[dst] = Math.round((nx * 0.5 + 0.5) * 255);
        out[dst + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[dst + 2] = Math.round(b * 0.25);
      } else {
        out[dst] = Math.round(r * 0.25);
        out[dst + 1] = Math.round(g * 0.25);
        out[dst + 2] = Math.round(b * 0.25);
      }
      out[dst + 3] = Math.round(a * 0.25);
    }
  }
  return out;
}

async function fetchAndDecodeCpuData(baseUrl: string): Promise<CachedPhotogrammetryCpuData | null> {
  try {
    const [manifestRes, aiManifestRes] = await Promise.all([
      fetch(`${baseUrl}/manifest.json`),
      fetch(`${baseUrl}/ai-manifest.json`),
    ]);
    if (!manifestRes.ok || !aiManifestRes.ok) return null;
    const manifest = (await manifestRes.json()) as { assets: PhotogrammetryAssetMeta[] };
    const aiManifest = (await aiManifestRes.json()) as { assets: PhotogrammetryAssetMeta[] };
    const assets = [...manifest.assets, ...aiManifest.assets].slice(0, 16);
    if (assets.length === 0) return null;

    const [meshes, layers] = await Promise.all([
      Promise.all(
        assets.map(async (a) => {
          const res = await fetch(`${baseUrl}/${a.cmesh}`);
          if (!res.ok) throw new Error(`Failed loading ${a.cmesh}: HTTP ${res.status}`);
          return parseCmesh(await res.arrayBuffer());
        }),
      ),
      Promise.all(
        assets.map(async (asset): Promise<CachedLayerMips> => {
          const [diff, nor, arm] = await Promise.all([
            loadImagePixels(`${baseUrl}/${asset.diff}`, TEX_SIZE),
            loadImagePixels(`${baseUrl}/${asset.nor}`, TEX_SIZE),
            loadImagePixels(`${baseUrl}/${asset.arm}`, TEX_SIZE),
          ]);
          let albLevel: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(TEX_SIZE * TEX_SIZE * 4));
          let nrmLevel: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(TEX_SIZE * TEX_SIZE * 4));
          for (let p = 0; p < TEX_SIZE * TEX_SIZE; p++) {
            const o = p * 4;
            albLevel[o] = diff[o];
            albLevel[o + 1] = diff[o + 1];
            albLevel[o + 2] = diff[o + 2];
            albLevel[o + 3] = arm[o + 1]; // linear roughness (ARM.g)

            nrmLevel[o] = nor[o];
            nrmLevel[o + 1] = nor[o + 1];
            nrmLevel[o + 2] = arm[o]; // linear AO (ARM.r)
            nrmLevel[o + 3] = 255;
          }
          const albMips: Uint8Array<ArrayBuffer>[] = [];
          const nrmMips: Uint8Array<ArrayBuffer>[] = [];
          let w = TEX_SIZE;
          for (let mip = 0; mip < MIP_LEVELS; mip++) {
            albMips.push(albLevel);
            nrmMips.push(nrmLevel);
            if (w === 1) break;
            albLevel = downsampleMip(albLevel, w, false);
            nrmLevel = downsampleMip(nrmLevel, w, true);
            w = Math.max(1, w >> 1);
          }
          return { albMips, nrmMips };
        }),
      ),
    ]);

    return { assets, meshes, layers };
  } catch (err) {
    console.warn("[heroGorgePhotogrammetry] fallback to procedural rocks:", err);
    return null;
  }
}

export function buildPhotogrammetryRockMaterials(
  assets: readonly PhotogrammetryAssetMeta[],
): ClusterRockMaterial[] {
  return assets.map((a, idx) => {
    const isAi = a.source === "trellis2";
    const isWood =
      a.id === "dead_tree_trunk" ||
      a.id === "tree_stump_01" ||
      a.id.includes("nurse_log") ||
      a.id.includes("cedar_root_snag");
    // Darken & cool warm-tan Poly Haven rock scans so every cliff/shore stone matches dark Pacific basalt.
    const isLightCliff =
      a.id === "coastal_cliff_01" ||
      a.id === "coastal_cliff_02" ||
      a.id === "rock_face_01" ||
      a.id === "rock_face_02";
    const isShoreRock = a.id === "coast_land_rocks_02" || a.id === "boulder_01";
    const baseColor: [number, number, number] = isWood
      ? [0.88, 0.84, 0.78]
      : isLightCliff
        ? [0.42, 0.44, 0.46]
        : isShoreRock
          ? [0.66, 0.68, 0.66]
          : [0.84, 0.85, 0.84];
    return {
      baseColor,
      veinColor: [0.5, 0.5, 0.5],
      lichenColor: [0.5, 0.5, 0.5],
      roughness: isWood ? 0.94 : isAi ? 0.86 : 0.90,
      // On UV-mapped assets (`texScale < 0`), shaders.ts reuses:
      //   `strataFreq` = triplanar micro-detail UV scale
      //   `strataTilt` = triplanar micro-detail array layer (2=rock_face_01, 6=dead_tree_trunk)
      //   `lichenAffinity` = triplanar micro-detail blend strength
      strataFreq: isAi ? (isWood ? 0.92 : 0.58) : 1.0,
      strataTilt: isAi ? (isWood ? 6 : 2) : 0.0,
      mossAffinity: isAi ? (isWood ? 0.36 : 0.42) : isWood ? 0.44 : 0.38,
      lichenAffinity: isAi ? (isWood ? 0.86 : 0.88) : 0.0,
      scanLayer: idx,
      texScale: -1.0,
    };
  });
}

/**
 * Load the 16-asset Photogrammetry + TRELLIS.2-4B kit onto `device`.
 * Returns `null` in Node or when `baseUrl` assets are unavailable.
 */
export async function loadHeroGorgePhotogrammetryKit(
  device: GPUDevice,
  opts: { baseUrl?: string } = {},
): Promise<HeroGorgePhotogrammetryKit | null> {
  if (typeof window === "undefined") return null;
  const baseUrl = (opts.baseUrl ?? defaultBaseUrl()).replace(/\/$/, "");
  let promise = cpuCache.get(baseUrl);
  if (!promise) {
    promise = fetchAndDecodeCpuData(baseUrl);
    cpuCache.set(baseUrl, promise);
  }
  const data = await promise;
  if (!data) {
    cpuCache.delete(baseUrl);
    return null;
  }

  const layerCount = data.assets.length;
  const albedoArray = device.createTexture({
    label: "hero-gorge-photo-albedo-rough-array",
    size: [TEX_SIZE, TEX_SIZE, layerCount],
    mipLevelCount: MIP_LEVELS,
    format: "rgba8unorm",
    usage: 0x04 /* TEXTURE_BINDING */ | 0x02 /* COPY_DST */,
  });
  const normalArray = device.createTexture({
    label: "hero-gorge-photo-normal-ao-array",
    size: [TEX_SIZE, TEX_SIZE, layerCount],
    mipLevelCount: MIP_LEVELS,
    format: "rgba8unorm",
    usage: 0x04 /* TEXTURE_BINDING */ | 0x02 /* COPY_DST */,
  });

  for (let layer = 0; layer < layerCount; layer++) {
    const lMips = data.layers[layer];
    let w = TEX_SIZE;
    for (let mip = 0; mip < lMips.albMips.length; mip++) {
      device.queue.writeTexture(
        { texture: albedoArray, mipLevel: mip, origin: [0, 0, layer] },
        lMips.albMips[mip],
        { bytesPerRow: w * 4, rowsPerImage: w },
        [w, w, 1],
      );
      device.queue.writeTexture(
        { texture: normalArray, mipLevel: mip, origin: [0, 0, layer] },
        lMips.nrmMips[mip],
        { bytesPerRow: w * 4, rowsPerImage: w },
        [w, w, 1],
      );
      w = Math.max(1, w >> 1);
    }
  }

  const materials = buildPhotogrammetryRockMaterials(data.assets);
  let disposed = false;

  return {
    assets: data.assets,
    meshes: data.meshes,
    materials,
    albedoArray,
    normalArray,
    texSize: TEX_SIZE,
    mipLevels: MIP_LEVELS,
    getGpuResourceCounts() {
      return { buffers: 0, textures: disposed ? 0 : 2 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      albedoArray.destroy();
      normalArray.destroy();
    },
  };
}
