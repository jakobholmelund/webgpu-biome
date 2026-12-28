// The pictures a ground's things are cut from, fetched and cut out: once each, and the last used are kept. Nothing here
// knows of three.js or of the libraries the pictures lie in, so a worker holds no more than the maker itself: the page
// tells it where they are (addresses.ts).

import { cutSheet, tileOf, type GroundCut, type GroundPicture, type GroundTile } from "./cuts.ts";
import type { GroundPictures } from "./make.ts";

/** Where a recipe's pictures are: addresses a page can fetch, by the names the recipe uses. */
export interface GroundPictureUrls {
  /** A sheet of single leaves, its outlines in its alpha, and its normal map if it has one. */
  leaves?: Readonly<Record<string, { color: string; relief?: string }>>;
  /** Sheets of cones, shells, moss: outlines in the alpha. */
  bits?: Readonly<Record<string, string>>;
  /** A rock's face, square, that wraps. */
  rocks?: Readonly<Record<string, string>>;
}

/** What is said where the address shows that Vite's dev server has cut the library off from its files. */
const MOVED = `. Vite's dev server has bundled the library away from its pictures. In vite.config set optimizeDeps: { include: ["three/webgpu", "three/tsl"], exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora", "webgpu-rocks", "webgpu-stage", "webgpu-clusters"] }`;
/** A picture's points as they are in its file: no conversion, its colour not multiplied by its alpha. */
export async function pictureOf(from: string | Blob, size?: number): Promise<GroundPicture> {
  let blob = from;
  if (typeof blob === "string") {
    const answer = await fetch(blob);
    // (A bundler that has moved a library away from its pictures leaves no address, or one where nothing lies: a dev server
    // may answer that with its front page.)
    if (!answer.ok || answer.headers.get("content-type")?.startsWith("text/html")) throw new Error(`ground: a picture did not come: ${from}: ${answer.status}${/\/undefined$|\/deps[^/]*\//.test(blob) ? MOVED : ""}`);
    blob = await answer.blob();
  }
  const map = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: "high" as const } : {}) });
  const ctx = new OffscreenCanvas(map.width, map.height).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(map, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, map.width, map.height);
  map.close();
  return { data, width, height };
}

/** About how many bytes of cut pictures are kept for the next ground. */
const KEEP = 192e6;
type Held = readonly GroundCut[] | GroundTile;
const held = new Map<string, { made: Promise<Held>; bytes: number }>();
function keep<T extends Held>(key: string, make: () => Promise<T>): Promise<T> {
  const had = held.get(key);
  if (had) { held.delete(key); held.set(key, had); return had.made as Promise<T>; }
  const one = { made: make() as Promise<Held>, bytes: 0 };
  held.set(key, one);
  one.made.then((v) => {
    one.bytes = "n" in v ? v.rgb.byteLength + v.lean.byteLength : (v as readonly GroundCut[]).reduce((sum, c) => sum + c.levels.reduce((s, l) => s + l.rgba.byteLength + l.lean.byteLength, 0), 0);
    // (The longest unused go first. A ground being made holds on to its own.)
    let all = 0;
    for (const h of held.values()) all += h.bytes;
    for (const [k, h] of held) { if (all <= KEEP) break; if (h !== one && h.bytes) { held.delete(k); all -= h.bytes; } }
  }, () => { held.delete(key); });
  return one.made as Promise<T>;
}

/** Fetches a recipe's pictures and cuts its things out of them. */
export async function fetchPictures({ leaves = {}, bits = {}, rocks = {} }: GroundPictureUrls): Promise<GroundPictures> {
  const all = async <A, B>(from: Readonly<Record<string, A>>, one: (id: string, a: A) => Promise<B>) => Object.fromEntries(await Promise.all(Object.entries(from).map(async ([id, a]) => [id, await one(id, a)] as const)));
  const [l, b, r] = await Promise.all([
    all(leaves, (_, { color, relief }) => keep(color, async () => { const [c, n] = await Promise.all([pictureOf(color), relief ? pictureOf(relief) : undefined]); return cutSheet(c, { relief: n }); })),
    all(bits, (id, url) => keep(url, async () => cutSheet(await pictureOf(url), { across: id === "twigs" }))),
    all(rocks, (_, url) => keep(url, async () => tileOf(await pictureOf(url, 512)))),
  ]);
  return { leaves: l, bits: b, rocks: r };
}
