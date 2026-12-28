// A baked tree as a `.glb`: the file every 3D program and game engine opens. One shape at rest, at its own size, its foot
// at the origin: its wood with the bark pictures, its crown as cards with its own leaves on them, at several levels
// of detail, and the numbers a game's own wind needs. What the engine draws of it live (light through the leaves, moss,
// rain, the seasons, its wind) stays the engine's.

import { speciesToCambiumDna } from "../cambium/dna.ts";
import { drawStars, starSet } from "../cambium/needleStars.ts";
import { clusterTufts } from "../cambium/tuftAtlas.ts";
import { buildTwigPrototypes, buildTwigPrototypesLod } from "../cambium/twigs.ts";
import { type Pixels } from "../mips.ts";
import { evalTreeSpeciesPhenology } from "../phenology.ts";
import { type BarkSet, type ScanLook, TWIG_DIM, barkSet, bloomShare, leafSet, loadBark, loadLeaves, scanLookOf, twigOf } from "../scans.ts";
import { type TreeSpecies } from "../species.ts";
import { REAL_STYLE } from "../styles.ts";
import { type GrownTree } from "../tree.ts";
import { hash01, linearRgb } from "../variants.ts";
import { type Drawing, type View, boundsIn, drawCell } from "./draw.ts";
import { APART, type LeafStyle, asBoughs, boughPlaces, leafAtlas, leafCards, leafMesh, sprayPlaces } from "./foliage.ts";
import { type GlbMaterial, type GlbNode, type GlbPicture, type GlbPrimitive, writeGlb } from "./glb.ts";
import { alphaAt, bleed, byteOf, encodePng, holdCover, linearOf, readAt, shrink } from "./picture.ts";
import { treeWind } from "./wind.ts";
import { type WoodStyle, meetPicture, woodMesh, woodPoints } from "./wood.ts";

/** One level of detail. */
export interface TreeGlbLevel {
  /** At most about this many triangles, wood and leaves together. */
  triangles: number;
  /**
   * Its crown: `cards` (default), crossed cards with the tree's own sprays drawn on them; `mesh`, every leaf its own two
   * triangles, for a film or an engine that takes them (Unreal's Nanite); `billboard`, the whole tree as two crossed
   * pictures, for the far distance.
   */
  leaves?: "cards" | "mesh" | "billboard";
  /** How many cards a spray is made of, 1 to 3 (3: seen from above, from the side and end on). */
  cards?: 1 | 2 | 3;
  /** The share of its triangles its wood may take (0.35). */
  wood?: number;
  /** The thinnest wood it keeps (radius, m). */
  thinnest?: number;
  /** The share of the screen's height the tree fills when this level gives way to the next (`MSFT_screencoverage`). */
  coverage?: number;
}

/** A game's: a tree to stand beside, one across a clearing, one down the valley, and one on the skyline. */
export const GAME_LEVELS: readonly TreeGlbLevel[] = [
  { triangles: 80_000, cards: 3, thinnest: 0.006, coverage: 0.5 },
  { triangles: 20_000, cards: 2, thinnest: 0.02, coverage: 0.2 },
  { triangles: 5_000, cards: 2, thinnest: 0.05, wood: 0.25, coverage: 0.06 },
  { triangles: 8, leaves: "billboard", coverage: 0.005 },
];
/** A film's: every leaf. */
export const FILM_LEVELS: readonly TreeGlbLevel[] = [{ triangles: 2_000_000, leaves: "mesh", thinnest: 0, wood: 0.2 }];

/** Two pictures of one thing, as `loadBark` and `loadLeaves` give them. */
export interface ScanPictures {
  albedo: Pixels;
  normal: Pixels;
}

export interface TreeGlbOptions {
  /** The tree's name in the file (its species). */
  name?: string;
  levels?: readonly TreeGlbLevel[];
  /** How wide its leaves' picture is (texels, square; 2048), and its bark's (1024, which is what the scans have). */
  leafTexture?: number;
  barkTexture?: number;
  /**
   * Whether a card's two sides are its own triangles (default), so both are lit as the crown is there in any reader; or
   * one, for a material that draws both sides and leaves the light alone on the back (`doubleSided` is set).
   */
  bothSides?: boolean;
  /** The day of the year its leaves are of (1 on the 1st of January); left out, summer. */
  day?: number;
  /** Its bark and leaves, where not its species' own (`SCAN_LOOKS`). */
  look?: Partial<ScanLook>;
  /** Where the pictures come from; left out, `loadBark` and `loadLeaves`, which need a browser. */
  pictures?: { bark(id: string): Promise<ScanPictures>; leaves(id: string): Promise<ScanPictures> };
  /** How its pictures are written; left out, JPEG where the browser can and PNG where not (`cutout`: always PNG, for its alpha). */
  encode?: (picture: Pixels, kind: "color" | "data" | "cutout") => Promise<{ mimeType: GlbPicture["mimeType"]; bytes: Uint8Array }>;
}

export interface TreeGlb {
  levels: { name: string; triangles: number; vertices: number }[];
  /** The file of one level: what every program reads. The first is the tree at its best. */
  file(level?: number): Uint8Array;
  /**
   * One file with every level, the first in its scene and the others hung on it by `MSFT_lod` (Babylon.js and UnityGLTF
   * change between them by themselves). Not for a program that does not know the extension: Blender shows them all at once.
   */
  together(): Uint8Array;
}

async function encodeInBrowser(p: Pixels, kind: "color" | "data" | "cutout"): Promise<{ mimeType: GlbPicture["mimeType"]; bytes: Uint8Array }> {
  if (kind !== "cutout" && typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(p.width, p.height);
    const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | null;
    if (ctx) {
      const opaque = new Uint8ClampedArray(p.data);
      for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
      ctx.putImageData(new ImageData(opaque, p.width, p.height), 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      if (blob.type === "image/jpeg") return { mimeType: "image/jpeg", bytes: new Uint8Array(await blob.arrayBuffer()) };
    }
  }
  return { mimeType: "image/png", bytes: await encodePng(p, kind === "cutout") };
}

type Rgb = [number, number, number];
const each = (f: (k: number) => number): Rgb => [f(0), f(1), f(2)];

/** A bark's three pictures: its colour, toned a little towards the species'; its relief; its hollows' shade and its roughness. */
function barkPictures(scan: ScanPictures, size: number, tone: Rgb): { color: Pixels; normal: Pixels; surface: Pixels } {
  const from = Math.min(size, scan.albedo.width);
  const a = shrink(scan.albedo, from, from), n = shrink(scan.normal, from, from);
  const blank = (): Pixels => ({ data: new Uint8Array(from * from * 4).fill(255), width: from, height: from });
  const color = blank(), normal = blank(), surface = blank();
  const toned = tone.map((t) => Uint8Array.from({ length: 256 }, (_, i) => byteOf(linearOf(i) * t)));
  for (let o = 0; o < a.data.length; o += 4) {
    for (let k = 0; k < 3; k++) color.data[o + k] = toned[k][a.data[o + k]];
    const x = (n.data[o] / 255) * 2 - 1, y = (n.data[o + 1] / 255) * 2 - 1;
    normal.data[o] = n.data[o], normal.data[o + 1] = n.data[o + 1];
    normal.data[o + 2] = Math.round(127.5 + 127.5 * Math.sqrt(Math.max(0.02, 1 - x * x - y * y)));
    surface.data[o] = Math.round(255 * Math.min(1, 0.46 + (0.62 * n.data[o + 2]) / 255));
    surface.data[o + 1] = a.data[o + 3];
    surface.data[o + 2] = 0;
  }
  return { color, normal, surface };
}

/**
 * A crown shades itself, and a picture of one does not: how much darker its leaves are drawn there. It is set for a sun
 * that casts shadows, where the picture then comes out about as light as the level before it (0.9 to 1.2 times); in a
 * scene without shadows it is a fifth to nearly a half darker.
 */
const BILLBOARD_SHADE = 0.66;

/** The whole tree from its front and its side, in one picture, and the two crossed cards that carry it. */
function billboard(from: readonly GlbPrimitive[], pictures: ReadonlyMap<number, Pixels>, leaves: number, size: number, material: number, bothSides: boolean): { color: Pixels; normal: Pixels; primitive: GlbPrimitive } {
  const views: View[] = [
    { right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] },
    { right: [0, 0, -1], up: [0, 1, 0], out: [1, 0, 0] },
  ];
  const color: Pixels = { data: new Uint8Array(size * size * 4), width: size, height: size };
  const normal: Pixels = { data: new Uint8Array(size * size * 4), width: size, height: size };
  for (let i = 0; i < size * size; i++) normal.data.set([128, 128, 255, 255], i * 4);
  const texel = new Float64Array(4);
  const drawings = from.map((p): Drawing => {
    const { position, normal: N, uv, color: C, index } = p;
    // (Read small: a leaf is less than a dot from where this is seen.)
    const cut = p.material === leaves, seen = pictures.get(p.material)!;
    const picture = shrink(seen, cut ? 512 : 128, cut ? 512 : 128), standing = cut ? shrink(holdCover(seen, 0.5), 512, 512) : picture;
    let u = 0, v = 0;
    const place = (t: number, b: number, c: number) => {
      const i = index[t * 3] * 2, j = index[t * 3 + 1] * 2, k = index[t * 3 + 2] * 2, a = 1 - b - c;
      u = uv[i] * a + uv[j] * b + uv[k] * c, v = uv[i + 1] * a + uv[j + 1] * b + uv[k + 1] * c;
      if (!cut) u -= Math.floor(u), v -= Math.floor(v);
    };
    return {
      position,
      index,
      ...(cut ? { open: (t: number, b: number, c: number) => (place(t, b, c), alphaAt(standing, u, v) >= 127.5) } : {}),
      shade(t, b, c, rgb, n) {
        const i = index[t * 3] * 3, j = index[t * 3 + 1] * 3, k = index[t * 3 + 2] * 3, a = 1 - b - c;
        place(t, b, c);
        readAt(picture, u, v, texel, cut);
        for (let q = 0; q < 3; q++) {
          rgb[q] = linearOf(Math.round(texel[q])) * (C ? C[i + q] * a + C[j + q] * b + C[k + q] * c : 1) * (cut ? BILLBOARD_SHADE : 1);
          n[q] = N[i + q] * a + N[j + q] * b + N[k + q] * c;
        }
      },
    };
  });
  const all = Float32Array.from(from.flatMap((p) => [...boxPoints(p.position)]));
  const boxes = views.map((v) => {
    const b = boundsIn(v, all);
    return [b[0], 0, b[2], b[3]] as [number, number, number, number];
  });
  const gap = 4;
  const scale = Math.min((size - 3 * gap) / boxes.reduce((s, b) => s + b[2] - b[0], 0), (size - 2 * gap) / Math.max(...boxes.map((b) => b[3])));
  const out: GlbPrimitive = { material, position: new Float32Array(0), normal: new Float32Array(0), uv: new Float32Array(0), color: new Float32Array(0), uv1: new Float32Array(0), uv2: new Float32Array(0), index: new Uint32Array(0) };
  const position: number[] = [], facing: number[] = [], uv: number[] = [], uv1: number[] = [], index: number[] = [];
  let x = gap;
  views.forEach((view, v) => {
    const box = boxes[v], w = Math.floor((box[2] - box[0]) * scale), h = Math.floor((box[3] - box[1]) * scale);
    drawCell(view, box, drawings, color, normal, x, gap, w, h, 2);
    for (const side of bothSides ? [1, -1] : [1]) {
      const at = position.length / 3;
      for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const right = box[0] + (box[2] - box[0]) * a, up = box[3] * b;
        position.push(...each((k) => view.right[k] * right + view.up[k] * up + (bothSides ? view.out[k] * side * APART : 0)));
        facing.push(...each((k) => view.out[k] * side));
        uv.push((x + w * a) / size, (gap + h * (1 - b)) / size);
        uv1.push(b, 0);
      }
      index.push(...(side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((i) => i + at));
    }
    x += w + gap;
  });
  for (let i = 3; i < color.data.length; i += 4) color.data[i] = Math.min(255, Math.round(color.data[i] * 1.3));
  bleed(color);
  const n = position.length / 3;
  Object.assign(out, { position: Float32Array.from(position), normal: Float32Array.from(facing), uv: Float32Array.from(uv), color: new Float32Array(n * 3).fill(1), uv1: Float32Array.from(uv1), uv2: new Float32Array(n * 2), index: Uint32Array.from(index) });
  return { color, normal, primitive: out };
}

/** The corners of the box `position` fills. */
function boxPoints(position: Float32Array): number[] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) lo[i % 3] = Math.min(lo[i % 3], position[i]), hi[i % 3] = Math.max(hi[i % 3], position[i]);
  return position.length ? [...lo, ...hi] : [];
}

/**
 * A tree grown by Cambium (`pack.variants[i].grown`, or `growCambiumTree`'s) as a `.glb`, with `species` its row
 * (`ALL_SPECIES`, or a host's own). A palm, or a tree of the older growers, has no sprays to draw it from, and is refused.
 */
export async function exportTreeGlb(grown: GrownTree, species: TreeSpecies, options: TreeGlbOptions = {}): Promise<TreeGlb> {
  const cambium = grown.cambium, tw = cambium?.twigs;
  if (grown.palm) throw new Error(`exportTreeGlb: ${species.name} is a palm, which cannot be exported yet`);
  if (!cambium || !tw || tw.count === 0) throw new Error(`exportTreeGlb: this ${species.name} was not grown by Cambium, or its sprays were left out when it was baked (bake it with the real look)`);
  const name = options.name ?? species.name;
  const levels = options.levels ?? GAME_LEVELS;
  if (levels.length === 0) throw new Error("exportTreeGlb: no levels");
  const bothSides = options.bothSides ?? true;
  let look: ScanLook = { ...scanLookOf(species, undefined, true), ...options.look };
  // (A Scots pine's flakes start as high and are as brown as the engine draws them: engine.ts `foliageLook`.)
  if (look.upper?.set === "pineFlakes" && !options.look?.upper) look = { ...look, upper: { ...look.upper, from: 0.27, to: 0.74, color: "#b48265" } };
  const pictures = options.pictures ?? { bark: (id: string) => loadBark(id), leaves: (id: string) => loadLeaves(id) };
  const encode = options.encode ?? encodeInBrowser;

  // ---- Its bark. ----
  const lower = barkSet(look.bark), high = look.upper ? barkSet(look.upper.set) : undefined;
  if (!lower) throw new Error(`exportTreeGlb: no bark "${look.bark}"`);
  const barkColor = linearRgb(species.barkColor);
  // (The picture's own colour, with a share of the species' laid over it: engine.ts `retoned`.)
  const toneOf = (set: BarkSet, to: Rgb, share: number): Rgb => each((k) => 1 + share * (to[k] / Math.max(0.02, set.meanLinear[k]) - 1));
  const lowerTone = toneOf(lower, look.barkFoot ? linearRgb(look.barkFoot) : barkColor, 0.26);
  const upperTone = high ? toneOf(high, look.upper?.color ? linearRgb(look.upper.color) : each((k) => barkColor[k] + ([0.42, 0.4, 0.35][k] - barkColor[k]) * (species.barkPale ?? 0) * 0.7), 0.32) : lowerTone;
  const barkMean = each((k) => lower.meanLinear[k] * lowerTone[k]);
  const crownMean = high ? each((k) => high.meanLinear[k] * upperTone[k]) : barkMean;
  // (A thin branch has its species' own colour, else its bark's a little darker, as in a scene: engine.ts `twigBarkColor`.)
  const slender = twigOf(look);
  const twigOn = (mean: Rgb): Rgb => (slender.color ? linearRgb(slender.color) : each((k) => mean[k] * TWIG_DIM));
  const over = (color: Rgb, mean: Rgb): Rgb => each((k) => color[k] / Math.max(0.01, mean[k]));
  const wood: WoodStyle = {
    look,
    bark: lower,
    ...(high ? { upper: high } : {}),
    twig: { from: slender.from, to: slender.to, lower: over(twigOn(barkMean), barkMean), upper: over(twigOn(crownMean), crownMean) },
    dead: over([0.45, 0.43, 0.39], barkMean),
  };

  // ---- Its leaves. ----
  const dna = speciesToCambiumDna(species);
  const set = leafSet(look.leaves);
  if (!set) throw new Error(`exportTreeGlb: no leaves "${look.leaves}"`);
  const pine = cambium.twigForm === "pine-tuft";
  const sheet = pine && look.needleStars ? starSet(set, look.needleCm ?? 20) : set;
  const build = { leafScaleCm: look.leafCm || cambium.leafScaleCm, tipRadiusM: cambium.tipRadiusM, leafDroop: cambium.leafDroop, seed: 713, leafSet: sheet, lobeDensity: dna.foliageLobeDensity ?? 0, pairedTwigs: dna.phyllotaxis === "opposite" };
  const near = buildTwigPrototypes(cambium.twigForm, 3, build);
  const season = evalTreeSpeciesPhenology(species, options.day ?? null);
  const [leafScan, lowerScan, upperScan] = await Promise.all([pictures.leaves(set.id), pictures.bark(lower.id), high ? pictures.bark(high.id) : null]);
  let leafPictures: ScanPictures = leafScan;
  if (pine && look.tuftPicture) {
    // (A pine's shoots gathered into brushes on a sheet of their own: engine.ts `resampleLeafSheet256`.)
    const S = 512;
    const square = (p: Pixels, cutout: boolean): Pixels => {
      const q: Pixels = { data: new Uint8Array(S * S * 4), width: S, height: S }, t = new Float64Array(4);
      for (let i = 0; i < S * S; i++) {
        readAt(p, ((i % S) + 0.5) / S, (Math.floor(i / S) + 0.5) / S, t, cutout);
        for (let k = 0; k < 4; k++) q.data[i * 4 + k] = Math.round(t[k]);
      }
      return q;
    };
    leafPictures = { albedo: square(leafScan.albedo, true), normal: square(leafScan.normal, false) };
    if (sheet.stars) drawStars(sheet, S, leafPictures.albedo.data as Uint8Array, leafPictures.normal.data as Uint8Array);
    else clusterTufts(sheet, S, leafPictures.albedo.data as Uint8Array, leafPictures.normal.data as Uint8Array);
  }
  const whole = look.spray === "sprays" || look.spray === "tufts";
  const toned = Math.max(whole ? 0.46 : 1, season.autumn);
  const mean = set.meanLinear;
  const gain = each((k) => 1.14 + ((season.color[k] * 1.12) / Math.max(0.04, mean[k]) - 1.14) * toned);
  // (A leaf shows the light that comes through it too, warmer than what it throws back, and a plain material has only the
  // second: a dark one is lifted for it.)
  const through = pine ? 0.3 : 0.4 * Math.max(0, 1 - (gain[1] * mean[1]) / 0.35);
  const leaf: LeafStyle = {
    ...leafPictures,
    gain: [gain[0] * (1 + through), gain[1] * (1 + 1.1 * through), gain[2] * (1 + (pine ? 0 : 0.4) * through)],
    wood: twigOn(crownMean),
    ...(look.flowers ? { flowers: bloomShare(look, options.day ?? null, REAL_STYLE.bloom) } : {}),
  };
  // (Those that hold their leaves on the day: engine.ts `keepSeason`.)
  const sprays = Array.from({ length: tw.count }, (_, i) => i).filter((i) => hash01(i, 97) * 0.88 + 0.06 > 1 - season.retention);

  // ---- The levels. ----
  // (A bush's sprigs have leaves all round them, and are large beside the bush.)
  const roll = cambium.twigForm === "shrub-sprig" ? 0.8 : 0;
  const points = woodPoints(grown), wind = treeWind(grown);
  const files: GlbPicture[] = [], materials: GlbMaterial[] = [];
  const picture = async (label: string, p: Pixels, kind: "color" | "data" | "cutout"): Promise<number> => {
    files.push({ name: label, ...(await encode(p, kind)) });
    return files.length - 1;
  };
  // (What a billboard is drawn from.)
  const drawn = new Map<number, Pixels>();
  const bark = async (label: string, scan: ScanPictures, tone: Rgb): Promise<number> => {
    const p = barkPictures(scan, options.barkTexture ?? 1024, tone);
    drawn.set(materials.length, p.color);
    materials.push({ name: label, baseColor: await picture(`${label}_color`, p.color, "color"), normal: await picture(`${label}_normal`, p.normal, "data"), occlusionRoughness: await picture(`${label}_surface`, p.surface, "data"), repeat: true });
    return materials.length - 1;
  };
  const barkAt = await bark("Bark", lowerScan, lowerTone);
  const upperAt = high && upperScan ? await bark("BarkUpper", upperScan, upperTone) : barkAt;
  let meetAt: number | undefined;
  if (upperAt !== barkAt && levels.some((l) => (l.cards ?? 2) === 3 || l.leaves === "mesh")) {
    const upper = materials[upperAt], p = drawn.get(upperAt)!, w = Math.min(512, p.width);
    meetAt = materials.length;
    materials.push({ ...upper, name: "BarkMeet", baseColor: await picture("BarkMeet_color", meetPicture(shrink(p, w, w)), "cutout"), alphaCutoff: 0.5 });
  }
  const carded = levels.some((l) => l.leaves !== "mesh");
  const texture = options.leafTexture ?? 2048;
  const atlas = carded ? leafAtlas(near, leaf, texture) : null;
  /** What a leaf lets through: warmer than it is from above, and a needle next to nothing. */
  const letsThrough: GlbMaterial["through"] = { share: species.architecture === "conifer" ? 0.12 : 0.32, tint: [1, 1, 0.5] };
  let cardsAt = -1;
  if (atlas && sprays.length > 0) {
    drawn.set(materials.length, atlas.color);
    materials.push({ name: "Leaves", baseColor: await picture("Leaves_color", holdCover(atlas.color, 0.5), "cutout"), normal: await picture("Leaves_normal", atlas.normal, "data"), roughness: 0.78, alphaCutoff: 0.5, doubleSided: !bothSides, through: letsThrough });
    cardsAt = materials.length - 1;
  }
  let meshAt = -1;
  if (levels.some((l) => l.leaves === "mesh") && sprays.length > 0) {
    const p = tonedSheet(leaf);
    materials.push({ name: "Leaf", baseColor: await picture("Leaf_color", holdCover(p, 0.4), "cutout"), roughness: 0.55, alphaCutoff: 0.4, doubleSided: true, through: letsThrough });
    meshAt = materials.length - 1;
  }

  const trunkOf = (level: TreeGlbLevel): GlbPrimitive[] =>
    woodMesh(points, grown, wood, wind, Math.round(Math.max(8, level.triangles) * (level.wood ?? 0.35)), level.thinnest ?? 0.01, { bark: barkAt, upper: upperAt, ...(meetAt !== undefined && (level.cards === 3 || level.leaves === "mesh") ? { meet: meetAt } : {}) });
  const trianglesOf = (list: readonly GlbPrimitive[]) => list.reduce((s, p) => s + p.index.length / 3, 0);
  const crown = async (level: TreeGlbLevel, left: number): Promise<GlbPrimitive> => {
    const views = level.cards ?? 2, count = Math.max(1, Math.floor(left / (views * (bothSides ? 4 : 2))));
    if (!asBoughs(sprays.length, count)) return leafCards(sprayPlaces(tw, sprays, count, near.length, roll), atlas!, wind, views, cardsAt, bothSides);
    // (Too few cards to give each spray one: the sprays are drawn several together, on a picture of this level's own.)
    const { places, models } = boughPlaces(tw, sprays, near, count);
    const own = leafAtlas(models, leaf, Math.max(256, texture >> 1));
    materials.push({ ...materials[cardsAt], name: "Boughs", baseColor: await picture("Boughs_color", holdCover(own.color, 0.5), "cutout"), normal: await picture("Boughs_normal", own.normal, "data") });
    return leafCards(places, own, wind, views, materials.length - 1, bothSides);
  };
  const nodes: GlbNode[] = [];
  for (const [i, level] of levels.entries()) {
    const label = levels.length > 1 ? `${name}_LOD${i}` : name;
    if (level.leaves === "billboard") {
      // (Drawn from the whole crown, a card there one surface: a picture has it from either side.)
      const seen = trunkOf({ triangles: 60_000, thinnest: 0.015, wood: 0.15 });
      if (sprays.length > 0) seen.push(leafCards(sprayPlaces(tw, sprays, 12_000, near.length, roll), atlas!, wind, 2, cardsAt, false));
      const b = billboard(seen, drawn, cardsAt, Math.min(1024, texture), materials.length, bothSides);
      materials.push({ name: "Billboard", baseColor: await picture("Billboard_color", holdCover(b.color, 0.5), "cutout"), normal: await picture("Billboard_normal", b.normal, "data"), roughness: 0.8, alphaCutoff: 0.5, doubleSided: !bothSides, through: letsThrough });
      nodes.push({ name: label, primitives: [b.primitive] });
      continue;
    }
    const primitives = trunkOf(level), left = Math.max(8, level.triangles) - trianglesOf(primitives);
    if (sprays.length === 0) nodes.push({ name: label, primitives });
    else if (level.leaves === "mesh") {
      const flat = buildTwigPrototypesLod(cambium.twigForm, 1, 3, build, near);
      nodes.push({ name: label, primitives: [...primitives, ...leafMesh(tw, sprays, near, flat, wind, left, { leaves: meshAt, wood: barkAt }, wood.twig.lower)] });
    } else nodes.push({ name: label, primitives: [...primitives, await crown(level, left)] });
  }

  const extras = {
    species: species.name,
    ...(species.latin ? { latin: species.latin } : {}),
    height: grown.size.height,
    crownRadius: grown.size.crownRadius,
    wind: "TEXCOORD_1: sway of the whole tree, sway of its branch; TEXCOORD_2: its limb's own number, flutter of the leaf (all 0..1)",
  };
  const scene = (list: GlbNode[]) => {
    // (Only what these levels use.)
    const mats = [...new Set(list.flatMap((l) => l.primitives.map((p) => p.material)))].sort((a, b) => a - b);
    const pics = [...new Set(mats.flatMap((m) => [materials[m].baseColor, materials[m].normal, materials[m].occlusionRoughness]))].filter((p): p is number => p !== undefined);
    const moved = (p: number | undefined) => (p === undefined ? undefined : pics.indexOf(p));
    return writeGlb({
      name,
      pictures: pics.map((p) => files[p]),
      materials: mats.map((m) => ({ ...materials[m], baseColor: moved(materials[m].baseColor), normal: moved(materials[m].normal), occlusionRoughness: moved(materials[m].occlusionRoughness) })),
      levels: list.map((l) => ({ name: l.name, primitives: l.primitives.map((p) => ({ ...p, material: mats.indexOf(p.material) })) })),
      ...(list.length > 1 && levels.every((l) => l.coverage !== undefined) ? { coverage: levels.map((l) => l.coverage!) } : {}),
      extras,
      generator: "webgpu-trees",
    });
  };
  return {
    levels: nodes.map((n) => ({ name: n.name, triangles: n.primitives.reduce((s, p) => s + p.index.length / 3, 0), vertices: n.primitives.reduce((s, p) => s + p.position.length / 3, 0) })),
    file: (i = 0) => scene([nodes[i]]),
    together: () => scene(nodes),
  };
}

/** A leaf sheet in the species' own colour. */
function tonedSheet(style: LeafStyle): Pixels {
  const p: Pixels = { data: Uint8Array.from(style.albedo.data), width: style.albedo.width, height: style.albedo.height };
  const by = style.gain.map((g) => Uint8Array.from({ length: 256 }, (_, i) => byteOf(linearOf(i) * g)));
  for (let o = 0; o < p.data.length; o += 4) for (let k = 0; k < 3; k++) p.data[o + k] = by[k][p.data[o + k]];
  bleed(p);
  return p;
}
