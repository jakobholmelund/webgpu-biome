// The grounds a place is laid with. Making them takes a machine some seconds, so they lie made beforehand in one file
// under public/ (tools/cook-grounds.mjs), packed as pictures; where that file is missing, or a recipe has changed since,
// the ground maker makes them while the rest of the place is laid out.

import { type GroundRecipe, type PackedGround, createGroundMaker, packLayer } from "../../src/index.ts";
import { publicFile } from "./pack.ts";

export interface PlaceGrounds {
  /** Where they lie made, under public/. */
  file: string;
  of: readonly { recipe: GroundRecipe; seed: number }[];
}
export const POINTS = 1024;
/** Raise it when the ground maker makes another ground of the same recipe (test/places.test.ts notices): what was made before then no longer counts. */
export const MADE_BY = 1;

/** What a made ground is known by: everything that decides how it comes out. */
export function keyOf({ recipe, seed }: PlaceGrounds["of"][number]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of JSON.stringify([MADE_BY, POINTS, seed, recipe])) { const v = c.codePointAt(0)!; a = Math.imul(a ^ v, 2654435761); b = Math.imul(b ^ v, 1597334677); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** One made ground in the file: its two pictures, as `packLayer` has them. */
export interface CookedGround { key: string; n: number; size: number; albedo: Uint8Array; normal: Uint8Array }
/** The file: how long its first part is, that part (what there is, as JSON), then the pictures one after the other. */
export function bundle(grounds: readonly CookedGround[]): Uint8Array {
  let at = 0;
  const put = (bytes: Uint8Array) => { const here = [at, bytes.length]; at += bytes.length; return here; };
  const head = new TextEncoder().encode(JSON.stringify(grounds.map(({ key, n, size, albedo, normal }) => ({ key, n, size, albedo: put(albedo), normal: put(normal) }))));
  const file = new Uint8Array(4 + head.length + at);
  new DataView(file.buffer).setUint32(0, head.length, true);
  file.set(head, 4);
  let to = 4 + head.length;
  for (const g of grounds) for (const bytes of [g.albedo, g.normal]) { file.set(bytes, to); to += bytes.length; }
  return file;
}
export function unbundle(file: Uint8Array): CookedGround[] {
  const long = new DataView(file.buffer, file.byteOffset).getUint32(0, true), from = 4 + long;
  const part = ([at, length]: [number, number]) => file.subarray(from + at, from + at + length);
  return (JSON.parse(new TextDecoder().decode(file.subarray(4, from))) as { key: string; n: number; size: number; albedo: [number, number]; normal: [number, number] }[]).map((g) => ({ ...g, albedo: part(g.albedo), normal: part(g.normal) }));
}

/** A picture's points, RGBA. */
async function pointsOf(picture: Uint8Array, n: number): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([picture as Uint8Array<ArrayBuffer>], { type: "image/avif" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const ctx = new OffscreenCanvas(n, n).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Uint8Array(ctx.getImageData(0, 0, n, n).data.buffer);
}

/** The place's grounds, ready to be laid (`layGrounds`), and whether they came out of the file. */
export async function groundsOf({ file, of }: PlaceGrounds): Promise<{ grounds: PackedGround[]; cooked: boolean }> {
  const answer = await fetch(publicFile(file)).catch(() => null);
  // (A dev server answers for a missing file with its own page.)
  if (answer?.ok && !answer.headers.get("content-type")?.includes("html")) {
    const there = unbundle(new Uint8Array(await answer.arrayBuffer())), wanted = of.map((g) => there.find((t) => t.key === keyOf(g)));
    if (wanted.every((g) => g !== undefined)) {
      return { cooked: true, grounds: await Promise.all(wanted.map(async ({ n, size, albedo, normal }) => { const [a, b] = await Promise.all([pointsOf(albedo, n), pointsOf(normal, n)]); return { n, size, albedo: a, normal: b }; })) };
    }
    console.info(`${file} is of other recipes: run node --import ./test/dedupe-three.mjs tools/cook-grounds.mjs`);
  }
  const maker = createGroundMaker({ workers: Math.min(of.length, Math.max(1, (navigator.hardwareConcurrency || 4) >> 1), 4) });
  try { return { cooked: false, grounds: await Promise.all(of.map(async ({ recipe, seed }) => packLayer(await maker.make(recipe, { points: POINTS, seed })))) }; } finally { maker.dispose(); }
}
