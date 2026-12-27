// A fern as plain triangles and pictures (`plain.ts`): its leaflets as `ferns.ts` lays them, each with the tone, the
// season and the shade that `fernShade.ts` works out in the shader.

import * as THREE from "three/webgpu";
import { FERN_FORMS, FERN_STALK_KIND, makeFernGeometry } from "./ferns.ts";
import { fernSheetOf, readFernSheet } from "./fernPictures.ts";
import { FERN_SHEETS, FERN_SHEET_SIZE, type FernSheetId } from "./fernSheet.ts";
import { evalHerbYear } from "./herbLayer.ts";
import type { V3 } from "./herbPen.ts";
import type { PlainPicture, PlainPlant, PlainPlantLevel } from "./plain.ts";
import type { FloraSpecies } from "./species.ts";

/** What a fern wears: its sheet's own picture, what that is multiplied by, and where on it a patch lies for the stalks (texels). */
export interface PlainFern { sheet: FernSheetId; tint: V3; patch: { x: number; y: number; size: number }; roughness: number }

/** Rough in the light of a common material: hart's tongue and sword fern shine a little. */
const ROUGH: Readonly<Record<FernSheetId, number>> = { lady: 0.6, bracken: 0.58, sword: 0.46, royal: 0.55, hart: 0.42 };
/** Its lower side, against the upper. */
const UNDER: V3 = [0.95, 1.02, 0.9];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x)), lightOf = (c: V3) => Math.max(0.02, 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t, blend = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const chance = (a: number, b: number) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

/** Texels in the margin of every sheet's first cell, which no leaflet reaches: the stalks' patch lies there. */
const PATCH = { x: 0, y: 0, size: 6 };
/** How far each side of a leaf lies from the middle of it (m): with both in one place each shades the other wherever light is followed ray by ray (Blender's Cycles). */
export const APART = 0.0002;

export function plainFern(species: FloraSpecies, { seed, day, size, bothSides }: { seed: number; day: number; size: number; bothSides: boolean }): PlainPlant {
  const sheet = fernSheetOf(species)!, form = Number(Object.keys(FERN_FORMS).find((f) => FERN_FORMS[Number(f)].sheet === sheet)), year = evalHerbYear(species, day);
  const wide = species.radius * year.scale * size, tall = species.height * year.scale * size, aside = FERN_SHEETS[sheet].dead;
  const c = new THREE.Color(species.foliageColor), leaf: V3 = [c.r, c.g, c.b], light = lightOf(leaf), luck = chance(seed, 3.7), cool = blend([0.86, 0.97, 1.12], [1.14, 1.03, 0.8], luck);
  // The species' own colour leans on the picture's, as it does in the shader.
  const hue = ([[0.8, 0.6, 1.6], [1.15, 0.8, 1.25], [0.3, 0.5, 1.7]] as const).map(([own, lo, hi], k) => Math.min(hi, Math.max(lo, leaf[k] / light / own))) as V3, lean = mix(1, Math.min(1.4, Math.max(0.7, light / 0.15)), 0.35);
  const green = hue.map((h) => mix(1, h, 0.3) * lean) as V3;

  const raw = ([0, 1, 2] as const).map((tier) => {
    const g = makeFernGeometry(form, seed - 1, tier, "high"), P = g.getAttribute("position").array, N = g.getAttribute("normal").array, UV = g.getAttribute("uv").array, part = g.getAttribute("aFloraPart").array, skin = g.getAttribute("aFloraSkin").array, ao = g.getAttribute("aFloraAo").array, from = g.getIndex()!.array;
    const n = P.length / 3, top = Math.max(0.01, tall), out = { position: [] as number[], normal: [] as number[], uv: [] as number[], color: [] as number[], sway: [] as number[], flutter: [] as number[], blade: [] as boolean[], under: [] as boolean[], index: [] as number[] };
    const put = (i: number, under: boolean): number => {
      const stalk = part[i * 2] > FERN_STALK_KIND - 0.5, off = bothSides && !(stalk && tier === 0) ? (under ? -APART : APART) : 0, tag = part[i * 2 + 1] + 0.001, age = Math.floor(tag / 10), ones = tag - age * 10, frond = Math.floor(ones), chanced = clamp01((ones - frond) / 0.9), own = chance(frond + 2.3, luck * 61.7), s = skin[i * 4 + 1];
      // Autumn comes to one frond before another: green, gold, then the withered picture.
      const turn = year.autumn * 1.5 - chanced * 0.22 - own * 0.3, gold = smooth(0.08, 0.7, turn), withered = age > 1.5 || turn > 0.72, high = P[i * 3 + 1];
      const open = Math.min(1, ao[i * 4]), normal = [N[i * 3] / wide, N[i * 3 + 1] / tall, N[i * 3 + 2] / wide], long = Math.hypot(...normal) || 1;
      let colour: V3;
      if (stalk) colour = blend(blend([0.14, 0.08, 0.038], [mix(0.19, leaf[0] * 1.6, 0.35), mix(0.215, leaf[1] * 1.6, 0.35), mix(0.075, leaf[2] * 1.6, 0.35)], smooth(0.05, 0.24, UV[i * 2 + 1])), [0.19, 0.11, 0.048], age > 1.5 ? 1 : gold * 0.85);
      else if (withered) { const k = 0.72 + own * 0.4 + chanced * 0.2; colour = [k, k, k]; }
      else {
        const fresh: V3 = age > 0.5 ? [1.3, 1.2, 0.86] : [1, 1, 1], turned = blend([1, 1, 1], [1.75, 1.12, 0.45], gold), k = (1.02 + own * 0.4) * (0.93 + chanced * 0.14) * mix(0.88, 1.08, clamp01(high));
        colour = [0, 1, 2].map((q) => green[q] * cool[q] * fresh[q] * turned[q] * k * (under ? UNDER[q] : 1)) as V3;
      }
      out.position.push(P[i * 3] * wide + (normal[0] / long) * off, P[i * 3 + 1] * tall + (normal[1] / long) * off, P[i * 3 + 2] * wide + (normal[2] / long) * off);
      out.normal.push(...normal.map((x) => (x / long) * (under ? -1 : 1)));
      out.color.push(...colour.map((x) => x * open));
      out.uv.push(...(stalk ? [(PATCH.x + PATCH.size / 2) / FERN_SHEET_SIZE, (PATCH.y + PATCH.size / 2) / FERN_SHEET_SIZE] : [UV[i * 2] + (withered ? aside[0] : 0), UV[i * 2 + 1] + (withered ? aside[1] : 0)]));
      out.sway.push(clamp01((P[i * 3 + 1] * tall) / top), 0); out.flutter.push(chance(skin[i * 4], 1.9), stalk ? 0 : clamp01(skin[i * 4 + 2] * (0.4 + 0.6 * s)));
      out.blade.push(!stalk); out.under.push(under);
      return out.blade.length - 1;
    };
    const over = Array.from({ length: n }, () => -1), below = Array.from({ length: n }, () => -1), at = (list: number[], i: number, under: boolean) => (list[i] < 0 ? (list[i] = put(i, under)) : list[i]);
    for (let t = 0; t < from.length; t += 3) {
      const [a, b, d] = [from[t], from[t + 1], from[t + 2]], stalk = part[a * 2] > FERN_STALK_KIND - 0.5;
      out.index.push(at(over, a, false), at(over, b, false), at(over, d, false));
      // (A stalk has no inside to see, but a far-off one is a flat band.)
      if (bothSides && !(stalk && tier === 0)) out.index.push(at(below, a, true), at(below, d, true), at(below, b, true));
    }
    g.dispose();
    return out;
  });

  // The picture as light as the lightest leaflet wears it; the vertices hold how much darker each of the others is.
  const tint: V3 = [1e-3, 1e-3, 1e-3];
  for (const o of raw) o.blade.forEach((blade, v) => { if (blade && !o.under[v]) for (let k = 0; k < 3; k++) tint[k] = Math.max(tint[k], o.color[v * 3 + k]); });
  const levels = raw.map((o): PlainPlantLevel => ({
    position: Float32Array.from(o.position), normal: Float32Array.from(o.normal), uv: Float32Array.from(o.uv), color: Float32Array.from(o.color, (x, i) => Math.min(1, o.blade[Math.floor(i / 3)] ? x / tint[i % 3] : x)),
    sway: Float32Array.from(o.sway), flutter: Float32Array.from(o.flutter), index: Uint32Array.from(o.index),
  }));
  return { levels, width: FERN_SHEET_SIZE, height: FERN_SHEET_SIZE, cells: [], day, fern: { sheet, tint, patch: PATCH, roughness: ROUGH[sheet] } };
}

const linear = Float32Array.from({ length: 256 }, (_, i) => { const s = i / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
const byte = (l: number) => Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));

/** What a fern wears, as `plainPlantPictures` has it. */
export async function plainFernPictures(fern: PlainFern, read: (sheet: string) => Promise<{ colour: ArrayLike<number>; bumps: ArrayLike<number> }> = (id) => readFernSheet(id.replace("fern_", "") as FernSheetId)): Promise<{ color: PlainPicture; normal: PlainPicture; surface: PlainPicture }> {
  const S = FERN_SHEET_SIZE, { colour, bumps } = await read(`fern_${fern.sheet}`), [color, normal, surface] = [0, 1, 2].map((): PlainPicture => ({ width: S, height: S, data: new Uint8Array(S * S * 4) }));
  const [deadX, deadY] = FERN_SHEETS[fern.sheet].dead, { patch } = fern;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, stalk = x >= patch.x && y >= patch.y && x < patch.x + patch.size && y < patch.y + patch.size, dead = (deadX > 0 && x >= deadX * S) || (deadY > 0 && y >= deadY * S);
    for (let k = 0; k < 3; k++) color.data[i + k] = stalk ? 255 : byte(linear[colour[i + k]] * fern.tint[k]);
    color.data[i + 3] = stalk ? 255 : colour[i + 3];
    // (As steep as the shader has it; a file's green runs up the picture, a sheet's down.)
    const nx = stalk ? 0 : (bumps[i] / 127.5 - 1) * 0.65, ny = stalk ? 0 : (1 - bumps[i + 1] / 127.5) * 0.65, long = Math.hypot(nx, ny, 1);
    normal.data.set([(nx / long) * 127.5 + 127.5, (ny / long) * 127.5 + 127.5, 127.5 / long + 127.5, 255].map(Math.round), i);
    surface.data.set([255, Math.round(255 * (stalk ? 0.62 : dead ? 0.82 : fern.roughness)), 0, 255], i);
  }
  return { color, normal, surface };
}
