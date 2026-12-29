// A plant with a habit (`herbs.ts`) as plain triangles and pictures, for a file or for another renderer: what the herb
// layer's shader works out for each vertex and each dot (its colour that day, the stems that turn to the eye, the shade
// inside the plant) is worked out here once, and a reader needs to know nothing of it. Ferns are in `plainFern.ts`.

import { HERB_CELLS, type HerbCell } from "./herbCells.ts";
import { HERB_SETUP, HERB_SHADE, HERB_SHADES, type HerbMesh, growHerb } from "./herbs.ts";
import { REDS, evalHerbYear, herbModel, herbTint } from "./herbLayer.ts";
import { FOREST_RED } from "./herbs/forestSpecies.ts";
import { PETAL_AGE, TWO_TONED } from "./herbs/wildSpecies.ts";
import { readHerbSheet } from "./herbScans.ts";
import { BAND_TIP, SPRAY, type V3, add, cross, dot, squared, unit } from "./herbPen.ts";
import { fernSheetOf } from "./fernPictures.ts";
import { APART, type PlainFern, plainFern, plainFernPictures } from "./plainFern.ts";
import { ALL_FLORA_SPECIES, type FloraSpecies, HERB_FLORA_SPECIES } from "./species.ts";

export interface PlainPlantOptions {
  /** Which of its shapes: any whole number (1). The same number gives the same plant. */
  seed?: number;
  /** The day of the year it is of (1 on the 1st of January); left out, one on which it flowers. */
  day?: number;
  /** Times its species' own size (1). */
  size?: number;
  /**
   * Whether a leaf's two sides are triangles of their own (default), so that both are lit as they should be in any
   * reader; or one, for a material that draws both sides.
   */
  bothSides?: boolean;
}

/** A plant at one distance. Metres, y up, its foot at the origin; triangles run counter-clockwise seen from outside. */
export interface PlainPlantLevel {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Linear, 0..1, three a vertex: what the picture is multiplied by there. Each leaf's own tone, and the shade inside the plant. */
  color: Float32Array;
  /** (how far the plant sways there: 0 at its foot, 1 at its top; 0) (the part's own number; how far it flutters: 0 on stems, 1 at the loosest tip), 0..1. As `webgpu-trees` has a tree's. */
  sway: Float32Array;
  flutter: Float32Array;
  index: Uint32Array;
}

/** One cut-out on the plant's picture: where it is cut from (texels of its sheet), where its place begins, as large as it was, and what becomes of it. */
export interface PlainPlantCell {
  cell: HerbCell;
  x: number;
  y: number;
  /** What its colour is multiplied by, linear. */
  tint: V3;
  /** Of two colours: what takes the place of the blue in it, linear (TWO_TONED in herbs/wildSpecies.ts). */
  petal?: V3;
  roughness: number;
}

export interface PlainPlant {
  /** Nearest first: to stand beside, across a clearing, far off. */
  levels: PlainPlantLevel[];
  /** The one picture all of it wears, in texels, and what is on it. */
  width: number;
  height: number;
  cells: PlainPlantCell[];
  /** A fern wears its own sheet whole, and has no cells. */
  fern?: PlainFern;
  day: number;
}

/** The kinds that can be taken away: those with a habit of their own (`HERB_FLORA_SPECIES`, and foxglove), and the ferns. */
export const PLAIN_FLORA_SPECIES: readonly FloraSpecies[] = [...ALL_FLORA_SPECIES.filter((s) => s.habit || fernSheetOf(s)), ...HERB_FLORA_SPECIES];

export interface PlainPicture { width: number; height: number; data: Uint8Array }

/** Texels inside the edge of a cut-out's place that run on in the cut-out's own edge, so that a smaller size of the picture mixes in no other. */
const GUTTER = 6;
/** The thinnest a stem is made (radius, m). */
const THINNEST = [0.0004, 0.0012, 0.0012] as const;
const CELLS = Object.values(HERB_CELLS) as HerbCell[];

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const blend = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const times = (a: V3, b: V3): V3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const lightOf = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** The day on which most of its flowers are out, or else of its fruit, or its leaves. */
export function bestDayOf(species: FloraSpecies): number {
  // (A fern has neither: midsummer, when its fronds are all out and still green.)
  if (fernSheetOf(species)) return 180;
  let best = 180, most = -1, last = 180;
  for (let day = 1; day <= 365; day += 2) {
    const y = evalHerbYear(species, day), good = y.scale * (1 + y.leaf + 4 * (species.accentShare > 0 ? y.bloom : 0) + y.fruit - 3 * y.autumn);
    if (good > most + 1e-6) { most = good; best = last = day; } else if (good > most - 1e-6) last = day;
  }
  // (The middle of its best spell, not that spell's first day.)
  return Math.round((best + last) / 2);
}

/** Of its first few plants the one with the most of what its kind is known by, flowers and fruit: in many kinds not every plant bears them. */
export function bestSeedOf(species: FloraSpecies, among = 6): number {
  if (!species.habit || !(species.accentShare > 0)) return 1;
  let best = 1, most = 0;
  for (let seed = 1; seed <= among; seed++) {
    const { part, index } = growHerb(species.habit, seed)[0], S = HERB_SHADE;
    let borne = 0;
    for (let t = 0; t < index.length; t += 3) { const shade = part[index[t] * 4] % HERB_SHADES; if (shade === S.flower || shade === S.heart || shade === S.fruit) borne++; }
    if (borne > most) { most = borne; best = seed; }
  }
  return best;
}

/** Rough as the part's skin is in the light of a common material. */
function roughnessOf(shade: number, waxy: number): number {
  const s = HERB_SHADE, plain = shade === s.water || shade === s.flesh ? 0.42 : shade === s.wool || shade === s.flower ? 0.92 : shade === s.leaf ? 0.72 : 0.78;
  return plain + (0.4 - plain) * waxy;
}

/** Lays pictures of the given sizes on the smallest sheet whose sides are powers of two. */
export function packCells(sizes: readonly { w: number; h: number }[]): { width: number; height: number; at: { x: number; y: number }[] } {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h || sizes[b].w - sizes[a].w || a - b);
  let best: { width: number; height: number; at: { x: number; y: number }[] } | null = null;
  for (let width = 64; width <= 4096; width *= 2) {
    if (sizes.some((s) => s.w > width)) continue;
    // (On shelves; what is shorter than its shelf goes on the first that still has room.)
    const shelves: { y: number; h: number; x: number }[] = [], at: { x: number; y: number }[] = [];
    let top = 0;
    for (const i of order) {
      const { w, h } = sizes[i];
      let shelf = shelves.find((s) => s.h >= h && s.x + w <= width);
      if (!shelf) { shelf = { y: top, h, x: 0 }; shelves.push(shelf); top += h; }
      at[i] = { x: shelf.x, y: shelf.y };
      shelf.x += w;
    }
    const height = 2 ** Math.ceil(Math.log2(Math.max(64, top)));
    // (No long strip, where there is another way.)
    if (best && Math.max(width / height, height / width) > 8) continue;
    if (!best || Math.max(best.width / best.height, best.height / best.width) > 8 || width * height < best.width * best.height || (width * height === best.width * best.height && Math.abs(Math.log2(width / height)) < Math.abs(Math.log2(best.width / best.height)))) best = { width, height, at };
  }
  if (!best) throw new Error("packCells: a picture wider than 4096");
  return best;
}

/** Which cut-out each vertex wears. */
function cellsWorn(m: HerbMesh): HerbCell[] {
  return m.sheet.map((sheet, i) => {
    const x = m.uv[i * 2] * 512, y = m.uv[i * 2 + 1] * 512, c = CELLS.find((c) => c.sheet === sheet && x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
    if (!c) throw new Error(`plainPlant: no picture at ${x}, ${y} of ${sheet}`);
    return c;
  });
}

/** For each band of a mesh (a stem that turns to the eye), two ways square to it, that turn along with it, and half its width where it is widest. */
function bandFrames(m: HerbMesh, isBand: (i: number) => boolean): Map<number, [V3, V3, number]> {
  const root = new Map<number, number>(), find = (i: number): number => { let r = i; while (root.get(r) !== r) r = root.get(r)!; root.set(i, r); return r; };
  for (let t = 0; t < m.index.length; t += 3) {
    if (!isBand(m.index[t])) continue;
    for (let k = 0; k < 3; k++) if (!root.has(m.index[t + k])) root.set(m.index[t + k], m.index[t + k]);
    for (let k = 1; k < 3; k++) root.set(find(m.index[t + k]), find(m.index[t]));
  }
  const strands = new Map<number, number[]>(), out = new Map<number, [V3, V3, number]>();
  for (const i of root.keys()) { const r = find(i); (strands.get(r) ?? strands.set(r, []).get(r)!).push(i); }
  const wayOf = (i: number): V3 => unit([m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]]);
  for (const all of strands.values()) {
    // (Reckoned from the axis it never comes near to running along, or it would twist where it does.)
    const axes: V3[] = [[1, 0, 0], [0, 0, 1], [0, 1, 0]], worst = axes.map((a) => Math.max(...all.map((i) => Math.abs(dot(wayOf(i), a))))), want = axes[worst.indexOf(Math.min(...worst))], widest = Math.max(...all.map((i) => Math.abs(m.part[i * 4 + 3])));
    for (const i of all) { const way = wayOf(i), a = squared(way, want); out.set(i, [a, cross(way, a), widest]); }
  }
  return out;
}

/** A plant of `species`, at three distances, as it stands on a day of the year. */
export function plainPlant(species: FloraSpecies, { seed = 1, day = bestDayOf(species), size = 1, bothSides = true }: PlainPlantOptions = {}): PlainPlant {
  const { habit } = species;
  if (!habit && fernSheetOf(species)) return plainFern(species, { seed, day, size, bothSides });
  if (!habit) throw new Error(`plainPlant: ${species.id} cannot be taken away; the kinds in PLAIN_FLORA_SPECIES can`);
  const model = herbModel(habit) ?? species, year = evalHerbYear(species, day), S = HERB_SHADE;
  const wide = (species.radius / model.radius) * year.scale * size, tall = (species.height / model.height) * year.scale * size, top = Math.max(0.01, model.height * tall);
  const leafTint = herbTint(species.foliageColor, model.foliageColor), stemTint = herbTint(species.baseColor, model.baseColor), headTint = herbTint(species.accentColor, model.accentColor);
  const bloom = species.accentShare > 0 ? year.bloom : 0, young = smooth(0.3, 0.6, model.height), red = FOREST_RED.has(habit), twoToned = TWO_TONED.has(habit), HEADS: readonly number[] = [S.flower, S.heart, S.fruit, S.seed];

  /** What the cut-out's colour is multiplied by at a vertex, on the leaf's upper side or its lower. */
  const colourAt = (shade: number, own: number, open: number, y: number, mean: V3, dead: number, under: boolean): V3 => {
    const isLeaf = shade === S.leaf, isStem = shade === S.stem || shade === S.skin, isFlower = shade === S.flower;
    const high = Math.min(1.1, Math.max(0, y / Math.max(model.height, 0.05)));
    let tint: V3 = isLeaf || shade === S.water || shade === S.spine || shade === S.wool || shade === S.flesh ? leafTint : isStem ? stemTint : twoToned ? [1, 1, 1] : headTint;
    if (isLeaf) tint = times(tint, blend([1, 1, 1], blend([0.76, 0.82, 0.96], [1.34, 1.26, 0.92], smooth(0.1, 1, high)), young));
    const shift = (own - 0.5) * 0.9;
    if (twoToned && isFlower) tint = times(tint, blend(PETAL_AGE.old as unknown as V3, [1, 1, 1], smooth(0, PETAL_AGE.faded, own)));
    else tint = times(tint, blend([1, 1, 1], shift > 0 ? [1.32, 1.18, 0.86] : [0.72, 0.82, 0.98], Math.min(1, Math.abs(shift) * 1.5 * (isFlower ? 0.25 : 1))));
    // (Yellowing, and a leaf's paler lower side, go by how light the picture is: by its mean, here.)
    let c = times(mean, tint);
    const turned = Math.min(0.92, Math.max(0, year.autumn * 1.5 - own * 0.5)) * (isStem && red ? 0.25 : isLeaf || isStem || shade === S.water ? 1 : 0.5), L = lightOf(c), to = red ? REDS[own > 0.55 ? 0 : 1] : own > 0.55 ? [1.75, 1.05, 0.24] : [1.5, 0.86, 0.34];
    c = blend(c, [to[0] * L, to[1] * L, to[2] * L], turned);
    if (under && isLeaf) { const l = lightOf(c); c = blend(c, [1.05 * l, 1.25 * l, 0.82 * l], 0.4 * (1 - dead) * (red ? 1 - 0.8 * year.autumn : 1)); }
    const deep = Math.max(0.12, open) ** 0.8;
    return [0, 1, 2].map((k) => (c[k] / Math.max(1e-4, mean[k])) * deep) as V3;
  };

  const raw = growHerb(habit, seed).map((m, level) => {
    const worn = cellsWorn(m), setupOf = (i: number) => Math.floor(m.part[i * 4] / HERB_SHADES + 0.01), shadeOf = (i: number) => m.part[i * 4] % HERB_SHADES;
    const frames = bandFrames(m, (i) => setupOf(i) === HERB_SETUP.band), loosest = Math.max(1e-6, ...m.sway.filter((_, i) => i % 2 === 0).map(Math.abs));
    const share: Record<number, number> = { [S.leaf]: year.leaf, [S.flower]: bloom, [S.heart]: bloom, [S.fruit]: year.fruit, [S.seed]: year.autumn };
    const there = (i: number) => (share[shadeOf(i)] ?? 1) * 1.02 > m.part[i * 4 + 1] * 0.98 + 0.02;
    const out = { position: [] as number[], normal: [] as number[], color: [] as number[], sway: [] as number[], flutter: [] as number[], from: [] as number[], under: [] as boolean[], index: [] as number[] };
    const put = (i: number, p: V3, n: V3, under: boolean): number => {
      const shade = shadeOf(i), own = m.part[i * 4 + 1], w = m.part[i * 4 + 3], dead = setupOf(i) === HERB_SETUP.plain && w > 0.99 ? Math.min(1, w < SPRAY ? w - 1 : w - SPRAY) : 0;
      out.position.push(...p); out.normal.push(...n);
      out.color.push(...colourAt(shade, own, m.part[i * 4 + 2], p[1] / tall, worn[i].mean as unknown as V3, dead, under));
      out.sway.push(Math.min(1, Math.max(0, p[1] / top)), 0); out.flutter.push(Math.min(1, Math.max(0, own)), Math.min(1, Math.abs(m.sway[i * 2]) / loosest));
      out.from.push(i); out.under.push(under);
      return out.from.length - 1;
    };
    /** A triangle whose front is the side its normals point to. */
    const face = (tri: readonly number[], p: readonly V3[], n: readonly V3[], under = false) => {
      const over = dot(cross(add(p[1], p[0], -1), add(p[2], p[0], -1)), add(add(n[0], n[1]), n[2])) >= 0, order = over ? [0, 1, 2] : [0, 2, 1];
      return order.map((k) => ({ i: tri[k], p: p[k], n: n[k], under }));
    };
    // (Corners that are the same in all but which triangle they are of are one vertex.)
    const seen = new Map<string, number>();
    const lay = (corners: ReturnType<typeof face>, group: string) => { for (const c of corners) { const key = `${c.i}:${group}`; let v = seen.get(key); if (v === undefined) { v = put(c.i, c.p, c.n, c.under); seen.set(key, v); } out.index.push(v); } };
    for (let t = 0; t < m.index.length; t += 3) {
      const tri = [m.index[t], m.index[t + 1], m.index[t + 2]];
      if (!there(tri[0])) continue;
      const at = tri.map((i): V3 => [m.position[i * 3] * wide, m.position[i * 3 + 1] * tall, m.position[i * 3 + 2] * wide]), nor = tri.map((i): V3 => [m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]]);
      const setup = setupOf(tri[0]);
      if (setup === HERB_SETUP.band) {
        // A stem of three sides, or near by of five if it is no thread: as wide to the eye, on the whole, as the band is.
        const sides = level === 0 && frames.get(tri[0])![2] * wide > 0.0016 ? 5 : 3, fair = sides > 3 ? 1.05 : 1.2;
        for (let side = 0; side < sides; side++) {
          const n = tri.map((i): V3 => { const [a, b] = frames.get(i)!, w = m.part[i * 4 + 3], q = ((side + (Math.abs(w) < BAND_TIP * 1.5 ? 0.5 : w < 0 ? 0 : 1)) * Math.PI * 2) / sides; return unit([0, 1, 2].map((k) => a[k] * Math.cos(q) + b[k] * Math.sin(q)) as V3); });
          lay(face(tri, tri.map((i, k) => { const w = Math.abs(m.part[i * 4 + 3]); return add(at[k], n[k], w < BAND_TIP * 1.5 ? 0 : Math.max(THINNEST[level], w * wide) * fair); }), n), `b${side}`);
        }
      } else if (setup === HERB_SETUP.card) {
        // A picture that turns to the eye: two that cross, each seen from both sides, lit as the round thing they stand for.
        for (let turn = 0; turn < 2; turn++) for (const front of [1, -1]) {
          const flat: V3 = turn ? [front, 0, 0] : [0, 0, front], along: V3 = turn ? [0, 0, 1] : [1, 0, 0];
          const p = tri.map((_, k) => add(add(add(at[k], along, nor[k][0] * wide), [0, 1, 0], nor[k][1] * tall), flat, APART)), n = tri.map((_, k) => unit([flat[0] * 0.55 + along[0] * Math.sign(nor[k][0]) * 0.35, 0.75, flat[2] * 0.55 + along[2] * Math.sign(nor[k][0]) * 0.35]));
          const way = dot(cross(add(p[1], p[0], -1), add(p[2], p[0], -1)), flat) >= 0 ? [0, 1, 2] : [0, 2, 1];
          lay(way.map((k) => ({ i: tri[k], p: p[k], n: n[k], under: false })), `c${turn}${front}`);
        }
      } else {
        // (A round stem has no inside to see.)
        const n = nor.map(unit), w = m.part[tri[0] * 4 + 3], round = w > 0 && w < 0.99, off = bothSides && !round ? APART : 0;
        lay(face(tri, at.map((p, k) => add(p, n[k], off)), n), "u");
        if (off) lay(face(tri, at.map((p, k) => add(p, n[k], -off)), n.map((q): V3 => [-q[0], -q[1], -q[2]]), true), "d");
      }
    }
    return { out, m, worn };
  });

  // Each picture once, as light as the lightest that wears it; the vertices hold how much darker each of the others is.
  const used = [...new Set(raw.flatMap((r) => r.out.from.map((i) => r.worn[i])))], tint = new Map<HerbCell, V3>(used.map((c) => [c, [1e-3, 1e-3, 1e-3]])), rough = new Map<HerbCell, number>(used.map((c) => [c, 1])), petals = new Set<HerbCell>();
  for (const { out, m, worn } of raw) out.from.forEach((i, v) => {
    const c = worn[i], most = tint.get(c)!, w = m.part[i * 4 + 3], waxy = Math.floor(m.part[i * 4] / HERB_SHADES + 0.01) === HERB_SETUP.plain && w < 0 ? Math.min(1, -w) : 0;
    // (By the upper sides alone: a reader that leaves the vertices' colour out then still has the plant's own.)
    if (!out.under[v]) for (let k = 0; k < 3; k++) most[k] = Math.max(most[k], out.color[v * 3 + k]);
    if (twoToned && HEADS.includes(m.part[i * 4] % HERB_SHADES)) petals.add(c);
    rough.set(c, Math.min(rough.get(c)!, roughnessOf(m.part[i * 4] % HERB_SHADES, waxy)));
  });
  const packed = packCells(used), cells = used.map((cell, i): PlainPlantCell => ({ cell, ...packed.at[i], tint: tint.get(cell)!, ...(petals.has(cell) ? { petal: headTint } : {}), roughness: rough.get(cell)! }));
  const placed = new Map(cells.map((c) => [c.cell, c]));
  const levels = raw.map(({ out, m, worn }): PlainPlantLevel => {
    const uv = new Float32Array(out.from.length * 2), color = Float32Array.from(out.color);
    out.from.forEach((i, v) => {
      const c = placed.get(worn[i])!;
      uv[v * 2] = (c.x + GUTTER + (m.uv[i * 2] * 512 - c.cell.x) * (1 - (2 * GUTTER) / c.cell.w)) / packed.width;
      uv[v * 2 + 1] = (c.y + GUTTER + (m.uv[i * 2 + 1] * 512 - c.cell.y) * (1 - (2 * GUTTER) / c.cell.h)) / packed.height;
      for (let k = 0; k < 3; k++) color[v * 3 + k] = Math.min(1, color[v * 3 + k] / c.tint[k]);
    });
    return { position: Float32Array.from(out.position), normal: Float32Array.from(out.normal), uv, color, sway: Float32Array.from(out.sway), flutter: Float32Array.from(out.flutter), index: Uint32Array.from(out.index) };
  });
  return { levels, width: packed.width, height: packed.height, cells, day };
}

/** A sheet's pixels: 512 x 512 of colour and 256 x 256 of bumps, four bytes each. */
export type HerbSheetPixels = { colour: ArrayLike<number>; bumps: ArrayLike<number> };

const linear = Float32Array.from({ length: 256 }, (_, i) => { const s = i / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
const byte = (l: number) => Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));

/**
 * What the plant wears: `color` (sRGB, cut out at an alpha of 0.4), `normal` (y up the picture, as glTF has it) and
 * `surface` (occlusion in red, roughness in green), of one size. `readFrom` gets a sheet's pixels where pictures cannot be fetched (a fern's, `fern_lady` and the like, are 1024 x 1024 of both).
 */
export async function plainPlantPictures(plant: PlainPlant, readFrom?: (sheet: string) => Promise<HerbSheetPixels>): Promise<{ color: PlainPicture; normal: PlainPicture; surface: PlainPicture }> {
  if (plant.fern) return plainFernPictures(plant.fern, readFrom);
  const read = readFrom ?? readHerbSheet;
  const { width, height } = plant, blank = (fill: readonly number[]): PlainPicture => { const data = new Uint8Array(width * height * 4); for (let i = 0; i < data.length; i++) data[i] = fill[i % 4]; return { width, height, data }; };
  const color = blank([90, 100, 60, 0]), normal = blank([128, 128, 255, 255]), surface = blank([255, 204, 0, 255]);
  const sheets = new Map(await Promise.all([...new Set(plant.cells.map((c) => c.cell.sheet))].map(async (s) => [s, await read(s)] as const)));
  for (const { cell, x, y, tint, petal, roughness } of plant.cells) {
    const { colour, bumps } = sheets.get(cell.sheet)!, { w, h } = cell, own = new Float32Array(w * h * 3), alpha = new Uint8Array(w * h), known = new Uint8Array(w * h);
    let solid = 0;
    const mean = [0, 0, 0];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const from = ((cell.y + j) * 512 + cell.x + i) * 4, o = j * w + i;
      alpha[o] = colour[from + 3];
      if (alpha[o] < 40) continue;
      known[o] = 1; solid++;
      const own3 = [linear[colour[from]], linear[colour[from + 1]], linear[colour[from + 2]]], blue = petal ? Math.max(0, own3[2] - Math.max(own3[0], own3[1])) : 0;
      if (petal) { own3[2] -= blue; for (let k = 0; k < 3; k++) own3[k] += blue * petal[k]; }
      for (let k = 0; k < 3; k++) mean[k] += (own[o * 3 + k] = own3[k] * tint[k]);
    }
    // (What is cut away takes its neighbours' colour, or a dark rim would show where a smaller picture mixes the two.)
    for (let pass = 0; pass < 6; pass++) {
      const next: [number, number, number, number][] = [];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const o = j * w + i;
        if (known[o]) continue;
        let n = 0, r = 0, g = 0, b = 0;
        for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const a = i + p, c = j + q; if (a < 0 || c < 0 || a >= w || c >= h) continue; const e = c * w + a; if (known[e]) { n++; r += own[e * 3]; g += own[e * 3 + 1]; b += own[e * 3 + 2]; } }
        if (n) next.push([o, r / n, g / n, b / n]);
      }
      for (const [o, r, g, b] of next) { known[o] = 1; own[o * 3] = r; own[o * 3 + 1] = g; own[o * 3 + 2] = b; }
    }
    for (let o = 0; o < w * h; o++) if (!known[o]) for (let k = 0; k < 3; k++) own[o * 3 + k] = mean[k] / Math.max(1, solid);
    // (Drawn a little smaller than it was, so that its edge can run on round it within its own place.)
    const spot = new Float32Array(7), at = (from: ArrayLike<number>, wide: number, n: number, u: number, v: number, x0: number, y0: number, w1: number, h1: number, to: number, size: number) => {
      const a = Math.min(w1 - 1, Math.max(0, u)), b = Math.min(h1 - 1, Math.max(0, v)), i0 = Math.floor(a), j0 = Math.floor(b), i1 = Math.min(w1 - 1, i0 + 1), j1 = Math.min(h1 - 1, j0 + 1), p = a - i0, q = b - j0;
      for (let k = 0; k < size; k++) spot[to + k] = (from[((y0 + j0) * wide + x0 + i0) * n + k] * (1 - p) + from[((y0 + j0) * wide + x0 + i1) * n + k] * p) * (1 - q) + (from[((y0 + j1) * wide + x0 + i0) * n + k] * (1 - p) + from[((y0 + j1) * wide + x0 + i1) * n + k] * p) * q;
    };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = ((i + 0.5 - GUTTER) * w) / (w - 2 * GUTTER) - 0.5, v = ((j + 0.5 - GUTTER) * h) / (h - 2 * GUTTER) - 0.5, to = ((y + j) * width + x + i) * 4;
      at(own, w, 3, u, v, 0, 0, w, h, 0, 3); at(alpha, w, 1, u, v, 0, 0, w, h, 3, 1);
      at(bumps, 256, 4, u / 2 - 0.25, v / 2 - 0.25, cell.x / 2, cell.y / 2, w / 2, h / 2, 4, 3);
      for (let k = 0; k < 3; k++) color.data[to + k] = byte(spot[k]);
      color.data[to + 3] = Math.round(spot[3]);
      const nx = (spot[4] / 255 - 0.5) * 1.5, ny = (spot[5] / 255 - 0.5) * 1.5, long = Math.hypot(nx, ny, 1);
      normal.data[to] = Math.round((nx / long) * 127.5 + 127.5); normal.data[to + 1] = Math.round((ny / long) * 127.5 + 127.5); normal.data[to + 2] = Math.round((1 / long) * 127.5 + 127.5);
      surface.data[to] = Math.round(255 * (0.55 + 0.45 * (spot[6] / 255))); surface.data[to + 1] = Math.round(roughness * 255);
    }
  }
  return { color, normal, surface };
}
