// The photographs the tall herbs are drawn with (`herbs.ts`), on one texture. Each kind's pictures lie on sheets of
// 512 x 512 (tools/scans/herbs.mjs cuts them); only the sheets a scene's kinds need are fetched, and laid side by side.
// Its smaller sizes are made here, picture by picture, so that a lacy umbel covers as much from afar as it does close by.

import * as THREE from "three/webgpu";
import type { FloraScanResolution } from "./atlas.ts";
import { HERB_CELLS, type HerbCell } from "./herbCells.ts";
import { freedOnceUploaded } from "./release.ts";

const SHEET = 512;
/** How many sizes the texture has, from the full one down (a sheet is 8 texels across in the last). */
const LEVELS = 7;

/** Where each sheet lies on the texture: `u = (column + sheetU) / columns`. */
export interface HerbAtlasPlan { sheets: readonly string[]; columns: number; rows: number }

export function planHerbAtlas(sheets: readonly string[]): HerbAtlasPlan {
  const n = Math.max(1, sheets.length), columns = Math.ceil(Math.sqrt(n));
  return { sheets, columns, rows: Math.ceil(n / columns) };
}

export interface HerbAtlas { albedo: THREE.DataTexture; normal: THREE.DataTexture; release(): void }

/** (One line a file: a bundler follows only addresses it can read here.) */
function urls(sheet: string): [string, string] {
  switch (sheet) {
    case "stems": return [new URL("./assets/herb_stems.albedo.avif", import.meta.url).href, new URL("./assets/herb_stems.normal.avif", import.meta.url).href];
    case "umbel": return [new URL("./assets/herb_umbel.albedo.avif", import.meta.url).href, new URL("./assets/herb_umbel.normal.avif", import.meta.url).href];
    case "iris": return [new URL("./assets/herb_iris.albedo.avif", import.meta.url).href, new URL("./assets/herb_iris.normal.avif", import.meta.url).href];
    case "reed": return [new URL("./assets/herb_reed.albedo.avif", import.meta.url).href, new URL("./assets/herb_reed.normal.avif", import.meta.url).href];
    case "nettle": return [new URL("./assets/herb_nettle.albedo.avif", import.meta.url).href, new URL("./assets/herb_nettle.normal.avif", import.meta.url).href];
    case "foxglove": return [new URL("./assets/herb_foxglove.albedo.avif", import.meta.url).href, new URL("./assets/herb_foxglove.normal.avif", import.meta.url).href];
    case "bramble": return [new URL("./assets/herb_bramble.albedo.avif", import.meta.url).href, new URL("./assets/herb_bramble.normal.avif", import.meta.url).href];
    case "lily": return [new URL("./assets/herb_lily.albedo.avif", import.meta.url).href, new URL("./assets/herb_lily.normal.avif", import.meta.url).href];
    case "lilyFlower": return [new URL("./assets/herb_lilyFlower.albedo.avif", import.meta.url).href, new URL("./assets/herb_lilyFlower.normal.avif", import.meta.url).href];
    case "floor": return [new URL("./assets/herb_floor.albedo.avif", import.meta.url).href, new URL("./assets/herb_floor.normal.avif", import.meta.url).href];
    case "shrub": return [new URL("./assets/herb_shrub.albedo.avif", import.meta.url).href, new URL("./assets/herb_shrub.normal.avif", import.meta.url).href];
    case "meadow": return [new URL("./assets/herb_meadow.albedo.avif", import.meta.url).href, new URL("./assets/herb_meadow.normal.avif", import.meta.url).href];
    case "dock": return [new URL("./assets/herb_dock.albedo.avif", import.meta.url).href, new URL("./assets/herb_dock.normal.avif", import.meta.url).href];
    default: throw new Error(`no herb sheet "${sheet}"`);
  }
}

const cellsOf = (sheet: string): HerbCell[] => (Object.values(HERB_CELLS) as HerbCell[]).filter((c) => c.sheet === sheet);

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const s = i / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
const TO_BYTE = Uint8Array.from({ length: 4097 }, (_, i) => { const l = i / 4096; return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)); });

/**
 * The smaller sizes of a sheet of `side` texels. Colour is averaged as light, by how much of it is there; and each
 * picture's alpha is raised until as great a share of it counts as solid (half or more) as in the full size.
 */
export function herbSheetLevels(full: Uint8Array, side: number, cells: readonly HerbCell[], levels: number): Uint8Array[] {
  const out = [full], n0 = side * side;
  let rgb = new Float32Array(n0 * 3), alpha = new Float32Array(n0);
  for (let i = 0; i < n0; i++) { for (let c = 0; c < 3; c++) rgb[i * 3 + c] = TO_LINEAR[full[i * 4 + c]]; alpha[i] = full[i * 4 + 3] / 255; }
  const k0 = side / SHEET;
  const solid = cells.map((c) => { let n = 0; for (let j = 0; j < c.h * k0; j++) for (let i = 0; i < c.w * k0; i++) if (alpha[(c.y * k0 + j) * side + c.x * k0 + i] >= 0.5) n++; return n / (c.w * c.h * k0 * k0); });
  for (let level = 1, s = side / 2; level < levels && s >= 1; level++, s /= 2) {
    const was = s * 2, next = new Float32Array(s * s * 3), a2 = new Float32Array(s * s), bytes = new Uint8Array(s * s * 4);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      let sum = 0, r = 0, g = 0, b = 0;
      for (const q of [(j * 2) * was + i * 2, (j * 2) * was + i * 2 + 1, (j * 2 + 1) * was + i * 2, (j * 2 + 1) * was + i * 2 + 1]) { const w = alpha[q] + 0.002; sum += w; r += rgb[q * 3] * w; g += rgb[q * 3 + 1] * w; b += rgb[q * 3 + 2] * w; }
      const o = j * s + i;
      next[o * 3] = r / sum; next[o * 3 + 1] = g / sum; next[o * 3 + 2] = b / sum;
      a2[o] = Math.max(0, sum / 4 - 0.002);
      for (let c = 0; c < 3; c++) bytes[o * 4 + c] = TO_BYTE[Math.min(4096, Math.round(next[o * 3 + c] * 4096))];
      bytes[o * 4 + 3] = Math.round(Math.min(1, a2[o]) * 255);
    }
    cells.forEach((c, at) => {
      const k = s / SHEET, x = c.x * k, y = c.y * k, w = c.w * k, h = c.h * k, all: number[] = [];
      if (w < 2 || h < 2 || solid[at] > 0.995) return;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) all.push(a2[(y + j) * s + x + i]);
      const edge = all.slice().sort((p, q) => q - p)[Math.min(all.length - 1, Math.max(0, Math.round(solid[at] * all.length) - 1))], lift = Math.min(4, Math.max(1, 0.5 / Math.max(edge, 0.02)));
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = (y + j) * s + x + i; bytes[o * 4 + 3] = Math.round(Math.min(1, a2[o] * lift) * 255); }
    });
    out.push(bytes);
    rgb = next; alpha = a2;
  }
  return out;
}

const dress = (tex: THREE.DataTexture, name: string, space: string) => {
  tex.name = name;
  tex.colorSpace = space as typeof tex.colorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
};

/** Plain stand-ins until the photographs are in: each picture a blade or a disc in its own mean colour. */
export function placeholderHerbAtlas(plan: HerbAtlasPlan): HerbAtlas {
  const s = 64, w = plan.columns * s, h = plan.rows * s, data = new Uint8Array(w * h * 4), bumps = new Uint8Array(16);
  plan.sheets.forEach((sheet, at) => {
    for (const c of cellsOf(sheet)) for (let j = 0; j < c.h / 8; j++) for (let i = 0; i < c.w / 8; i++) {
      const o = (((Math.floor(at / plan.columns) * s) + c.y / 8 + j) * w + (at % plan.columns) * s + c.x / 8 + i) * 4;
      const u = ((i + 0.5) / (c.w / 8)) * 2 - 1, v = ((j + 0.5) / (c.h / 8)) * 2 - 1;
      for (let q = 0; q < 3; q++) data[o + q] = TO_BYTE[Math.round(Math.min(1, c.mean[q]) * 4096)];
      data[o + 3] = c.w * 2 < c.h || u * u + v * v < 0.8 ? 255 : 0;
    }
  });
  for (let i = 0; i < 4; i++) bumps.set([128, 128, 128, 255], i * 4);
  const albedo = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType), normal = new THREE.DataTexture(bumps, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
  albedo.generateMipmaps = true;
  dress(albedo, "flora-herb-plain", THREE.SRGBColorSpace);
  dress(normal, "flora-herb-flat", THREE.NoColorSpace);
  return { albedo, normal, release() { albedo.dispose(); normal.dispose(); } };
}

const pixels = new Map<string, Promise<{ levels: Uint8Array[]; bumps: Uint8Array }>>();
const shared = new Map<string, { albedo: THREE.DataTexture; normal: THREE.DataTexture; users: number }>();

async function decode(url: string, side: number): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none", resizeWidth: side, resizeHeight: side, resizeQuality: "high" });
  const ctx = new OffscreenCanvas(side, side).getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0, side, side);
  bmp.close();
  return new Uint8Array(ctx.getImageData(0, 0, side, side).data.buffer);
}

function sheetPixels(sheet: string, side: number): Promise<{ levels: Uint8Array[]; bumps: Uint8Array }> {
  const key = `${sheet}:${side}`;
  let p = pixels.get(key);
  if (!p) {
    const [colour, bumps] = urls(sheet);
    p = Promise.all([decode(colour, side), decode(bumps, side / 2)]).then(([a, b]) => ({ levels: herbSheetLevels(a, side, cellsOf(sheet), LEVELS), bumps: b }));
    p.catch(() => pixels.delete(key));
    pixels.set(key, p);
  }
  return p;
}

/** The photographs of `plan`, shared by every flora set that asks for the same ones; the last to let go frees them. Null where pictures cannot be read. */
export async function acquireHerbAtlas(plan: HerbAtlasPlan, resolution: FloraScanResolution): Promise<HerbAtlas | null> {
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") return null;
  const side = resolution === "half" ? SHEET / 2 : SHEET, key = `${side}:${plan.sheets.join(",")}`;
  let sheets: { levels: Uint8Array[]; bumps: Uint8Array }[];
  try {
    sheets = await Promise.all(plan.sheets.map((s) => sheetPixels(s, side)));
  } catch (err) {
    console.warn("webgpu-flora: could not load the herbs' photographs:", err);
    return null;
  }
  let entry = shared.get(key);
  if (!entry) {
    const lay = (one: (i: number) => Uint8Array, s: number) => {
      const w = plan.columns * s, data = new Uint8Array(w * plan.rows * s * 4);
      for (let i = 0; i < sheets.length; i++) { const src = one(i), x = (i % plan.columns) * s, y = Math.floor(i / plan.columns) * s; for (let j = 0; j < s; j++) data.set(src.subarray(j * s * 4, (j + 1) * s * 4), ((y + j) * w + x) * 4); }
      return { data, width: w, height: plan.rows * s };
    };
    const sizes = sheets[0].levels.map((_, l) => lay((i) => sheets[i].levels[l], side >> l)), bumps = lay((i) => sheets[i].bumps, side / 2);
    const albedo = new THREE.DataTexture(sizes[0].data, sizes[0].width, sizes[0].height, THREE.RGBAFormat, THREE.UnsignedByteType), normal = new THREE.DataTexture(bumps.data, bumps.width, bumps.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    albedo.mipmaps = sizes as unknown as typeof albedo.mipmaps;
    albedo.generateMipmaps = false;
    normal.generateMipmaps = true;
    entry = { albedo: dress(albedo, "flora-herb-photographs", THREE.SRGBColorSpace), normal: dress(normal, "flora-herb-bumps", THREE.NoColorSpace), users: 0 };
    shared.set(key, entry);
  }
  const held = entry;
  held.users++;
  let let_go = false;
  return {
    albedo: held.albedo, normal: held.normal,
    release() {
      if (let_go) return;
      let_go = true;
      if (--held.users > 0) return;
      held.albedo.dispose(); held.normal.dispose();
      if (shared.get(key) === held) shared.delete(key);
    },
  };
}

/** Forget the decoded pictures (what is on the card stays). */
export function clearHerbCaches(): void { pixels.clear(); }
/** How many flora sets hold the photographs now. For tests. */
export function herbAtlasesInUse(): number { let n = 0; for (const e of shared.values()) n += e.users; return n; }
