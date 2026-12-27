// The ferns' picture sheets on the card (`assets/fern_<sheet>.*.avif`, laid out in `fernSheet.ts`): one sheet for each
// fern species in the set, stacked in one texture, with the smaller copies the build script made (each keeps the
// ground its leaflets cover, so ferns neither thin out nor shimmer with distance). Sets with the same ferns share them.

import * as THREE from "three/webgpu";
import type { FloraScanResolution } from "./atlas.ts";
import { FERN_OUTLINES } from "./fernOutline.ts";
import { FERN_CELL_PAD, FERN_SHEETS, FERN_SHEET_IDS, FERN_SHEET_SIZE, type FernSheetId } from "./fernSheet.ts";
import { freedOnceUploaded } from "./release.ts";
import type { FloraSpecies } from "./species.ts";

export interface FernTextures {
  /** Colour (sRGB) and cover. */
  albedo: THREE.DataTexture;
  /** Relief across the blade (xy), and in z how much light it lets through. */
  relief: THREE.DataTexture;
}

/** The smallest copy kept: below it a row of leaflets would run into the next one. */
const LAST = 16;

/** Which sheet a species' blades are cut from, or null when it is no fern. */
export function fernSheetOf(sp: FloraSpecies): FernSheetId | null {
  if (sp.archetype !== "rosette" || sp.pinnate === 0) return null;
  // (A species with a habit of its own is drawn by that, whatever its archetype.)
  if ((sp as { habit?: unknown }).habit !== undefined) return null;
  if (sp.pinnate === 2) return "hart";
  if (sp.arch >= 0.62) return "bracken";
  if (sp.arch < 0.5) return "sword";
  return sp.accentShare >= 0.7 ? "royal" : "lady";
}

/** The sheets a set needs, in the order they are stacked. */
export function fernSheetsFor(species: readonly FloraSpecies[]): FernSheetId[] {
  const need = new Set(species.map(fernSheetOf));
  return FERN_SHEET_IDS.filter((id) => need.has(id));
}

// (Each address is written out, so that a bundler sees the file and ships it.)
function urls(id: FernSheetId): [string, string, string] {
  switch (id) {
    case "lady": return [new URL("./assets/fern_lady.albedo.avif", import.meta.url).href, new URL("./assets/fern_lady.normal.avif", import.meta.url).href, new URL("./assets/fern_lady.alpha.avif", import.meta.url).href];
    case "bracken": return [new URL("./assets/fern_bracken.albedo.avif", import.meta.url).href, new URL("./assets/fern_bracken.normal.avif", import.meta.url).href, new URL("./assets/fern_bracken.alpha.avif", import.meta.url).href];
    case "sword": return [new URL("./assets/fern_sword.albedo.avif", import.meta.url).href, new URL("./assets/fern_sword.normal.avif", import.meta.url).href, new URL("./assets/fern_sword.alpha.avif", import.meta.url).href];
    case "royal": return [new URL("./assets/fern_royal.albedo.avif", import.meta.url).href, new URL("./assets/fern_royal.normal.avif", import.meta.url).href, new URL("./assets/fern_royal.alpha.avif", import.meta.url).href];
    case "hart": return [new URL("./assets/fern_hart.albedo.avif", import.meta.url).href, new URL("./assets/fern_hart.normal.avif", import.meta.url).href, new URL("./assets/fern_hart.alpha.avif", import.meta.url).href];
  }
}

function dress(tex: THREE.DataTexture, name: string, srgb: boolean): THREE.DataTexture {
  tex.name = name;
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return freedOnceUploaded(tex);
}

/** Plain leaf shapes drawn from the outlines, for the moment before the pictures are in (and for `scans: false`). */
export function makeFernStandInTextures(sheets: readonly FernSheetId[]): FernTextures {
  const N = 256, ids = sheets.length ? sheets : [], h = Math.max(1, ids.length) * (ids.length ? N : 1), w = ids.length ? N : 1;
  const col = new Uint8Array(w * h * 4), rel = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { col.set([72, 98, 40, 0], i * 4); rel.set([128, 128, 160, 255], i * 4); }
  ids.forEach((id, k) => {
    const sheet = FERN_SHEETS[id];
    for (const [name, c] of Object.entries(sheet.cells)) for (const dead of [false, true]) {
      const o = FERN_OUTLINES[id]?.[name];
      if (!o) continue;
      const x0 = (c.x + (dead ? sheet.dead[0] : 0) + FERN_CELL_PAD) * N, mid = (c.y + (dead ? sheet.dead[1] : 0) + c.h / 2) * N, run = o.run * N, whole = name.length > 1 && name !== "fertile";
      for (let x = 0; x < run; x++) {
        const u = x / run, q = u * (o.up.length - 1), i = Math.min(o.up.length - 2, Math.floor(q)), at = (a: readonly number[]) => (a[i] + (a[i + 1] - a[i]) * (q - i)) * run;
        const teeth = id === "hart" || (id === "sword" && !whole) ? 1 : 0.62 + 0.38 * Math.sin(u * (whole ? 150 : 110));
        for (let y = Math.ceil(-at(o.down) * teeth); y <= at(o.up) * teeth; y++) {
          const px = Math.floor(x0 + x), py = Math.floor(mid + y);
          if (px < 0 || py < 0 || px >= N || py >= N) continue;
          const j = ((k * N + py) * w + px) * 4, rib = Math.abs(y) < 1;
          col.set(dead ? [128, 84, 44, 255] : rib ? [126, 134, 78, 255] : [82, 108, 46, 255], j);
        }
      }
    }
  });
  const albedo = dress(new THREE.DataTexture(col, w, h), "fern-standin-albedo", true), relief = dress(new THREE.DataTexture(rel, w, h), "fern-standin-relief", false);
  albedo.generateMipmaps = relief.generateMipmaps = w > 1;
  if (w === 1) albedo.minFilter = relief.minFilter = THREE.LinearFilter;
  return { albedo, relief };
}

const canDecode = (): boolean => typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";
const files = new Map<FernSheetId, Promise<Blob[]>>();
function sheetFiles(id: FernSheetId): Promise<Blob[]> {
  let p = files.get(id);
  if (!p) {
    p = Promise.all(urls(id).map(async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${u}: ${r.status}`);
      return r.blob();
    }));
    p.catch(() => files.delete(id));
    files.set(id, p);
  }
  return p;
}

/** One sheet's own pixels at its full size, colour with cover in alpha, and relief, for `plainFern.ts`. */
export async function readFernSheet(id: FernSheetId): Promise<{ colour: Uint8Array; bumps: Uint8Array }> {
  const { albedo, relief } = await build("full", [id]), top = (t: THREE.DataTexture) => (t.mipmaps![0] as unknown as { data: Uint8Array }).data, got = { colour: top(albedo), bumps: top(relief) };
  albedo.dispose(); relief.dispose();
  return got;
}

async function build(res: FloraScanResolution, sheets: readonly FernSheetId[]): Promise<FernTextures> {
  const top = res === "half" ? FERN_SHEET_SIZE / 2 : FERN_SHEET_SIZE, W = FERN_SHEET_SIZE * 1.5, n = sheets.length;
  const levels: { size: number; albedo: Uint8Array; relief: Uint8Array }[] = [];
  for (let size = top; size >= LAST; size >>= 1) levels.push({ size, albedo: new Uint8Array(size * size * 4 * n), relief: new Uint8Array(size * size * 4 * n) });
  const canvas = new OffscreenCanvas(W, FERN_SHEET_SIZE), ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  for (let k = 0; k < n; k++) {
    // (Cover has a file of its own: a canvas forgets the colour of what it holds as clear.)
    const blobs = await sheetFiles(sheets[k]);
    for (let part = 0; part < 3; part++) {
      const bmp = await createImageBitmap(blobs[part], { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const px = ctx.getImageData(0, 0, W, FERN_SHEET_SIZE).data;
      for (const lv of levels) {
        const { size } = lv, ox = size === FERN_SHEET_SIZE ? 0 : FERN_SHEET_SIZE;
        let oy = 0; for (let s = FERN_SHEET_SIZE / 2; s > size; s >>= 1) oy += s;
        const to = part === 1 ? lv.relief : lv.albedo, base = k * size * size * 4;
        for (let y = 0; y < size; y++) for (let x = 0, i = ((oy + y) * W + ox) * 4, o = base + y * size * 4; x < size; x++, i += 4, o += 4) {
          if (part === 2) to[o + 3] = px[i];
          else { to[o] = px[i]; to[o + 1] = px[i + 1]; to[o + 2] = px[i + 2]; }
        }
      }
    }
  }
  const make = (kind: "albedo" | "relief"): THREE.DataTexture => {
    const t = new THREE.DataTexture(levels[0][kind], levels[0].size, levels[0].size * n);
    t.mipmaps = levels.map((l) => ({ data: l[kind], width: l.size, height: l.size * n }));
    return dress(t, `fern-sheet-${kind}`, kind === "albedo");
  };
  return { albedo: make("albedo"), relief: make("relief") };
}

const shared = new Map<string, { made: Promise<FernTextures>; users: number }>();

/** The sheets of `sheets`, shared between all sets that ask for the same ones; null where pictures cannot be read. */
export async function acquireFernTextures(res: FloraScanResolution, sheets: readonly FernSheetId[]): Promise<{ textures: FernTextures; release(): void } | null> {
  if (!sheets.length || !canDecode()) return null;
  const key = `${res}:${sheets.join()}`;
  let e = shared.get(key);
  if (!e) shared.set(key, (e = { made: build(res, sheets), users: 0 }));
  const entry = e;
  entry.users++;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    if (--entry.users > 0) return;
    if (shared.get(key) === entry) shared.delete(key);
    entry.made.then((t) => { t.albedo.dispose(); t.relief.dispose(); }, () => {});
  };
  try {
    return { textures: await entry.made, release };
  } catch (err) {
    release();
    console.warn("webgpu-flora: could not load the ferns' pictures:", err);
    return null;
  }
}

/** Let go of the fetched picture files. */
export function clearFernFiles(): void { files.clear(); }
