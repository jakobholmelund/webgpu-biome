// Where a set of trees fetches its pictures from is its own (`scans.base`): another set's base, made before it or
// alongside it, never sends its requests elsewhere, and the pictures kept for one place are not handed to a set
// that asked for another. And the painterly look's sheets, drawn then painted, are each disposed once: the
// painted ones that took the drawn ones' place at teardown, the drawn ones only when they were replaced.
//
// The pictures are a stand-in here: fetch, createImageBitmap and OffscreenCanvas are mocked, each picture as
// big as its file's would be, so the trees take them as they would the real ones.
//
//   node --test test/scanSource.test.ts

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, createTrees, type TreeSpecies } from "../src/index.ts";
import { painterlyAtlasPixels, sheetAtlasPixels } from "../src/marks.ts";
import { BARK_SIZE, leafSet, setScanBase } from "../src/scans.ts";

// ---- The stand-in pictures. ----

const requests: string[] = [];
/** Requests wait here while it is set, until it is opened. */
let gate: Promise<void> | null = null;
const painterlySize = painterlyAtlasPixels();
const sheetsSize = sheetAtlasPixels();

/** How big the picture at `url` is: as its file would be. */
function sizeOf(url: string): [number, number] {
  if (url.endsWith("marks/painterly.avif")) return [painterlySize.width, painterlySize.height];
  if (url.endsWith("marks/sheets.avif")) return [sheetsSize.width, sheetsSize.height];
  const m = /(bark|leaves)\/([^/]+)\.(albedo|normal)\.avif$/.exec(url);
  if (!m) throw new Error(`no such picture: ${url}`);
  if (m[1] === "bark") return [BARK_SIZE, BARK_SIZE];
  const set = leafSet(m[2]);
  if (!set) throw new Error(`no leaf set ${m[2]}`);
  return [set.size[0], set.size[1]];
}

const saved = { fetch: globalThis.fetch, createImageBitmap: (globalThis as Record<string, unknown>).createImageBitmap, OffscreenCanvas: (globalThis as Record<string, unknown>).OffscreenCanvas };
before(() => {
  const g = globalThis as Record<string, unknown>;
  g.fetch = async (input: string | URL) => {
    const url = String(input);
    requests.push(url);
    if (gate) await gate;
    return new Response(url);
  };
  g.createImageBitmap = async (blob: Blob, opts?: { resizeWidth?: number; resizeHeight?: number }) => {
    const [w, h] = sizeOf(await blob.text());
    return { width: opts?.resizeWidth ?? w, height: opts?.resizeHeight ?? h, close() {} };
  };
  g.OffscreenCanvas = class {
    getContext() {
      return {
        drawImage() {},
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4);
          // (Something on every texel: a mid green, opaque.)
          for (let i = 0; i < data.length; i += 4) data.set([90, 140, 70, 255], i);
          return { data, width: w, height: h };
        },
      };
    }
  };
});
after(() => {
  const g = globalThis as Record<string, unknown>;
  g.fetch = saved.fetch;
  g.createImageBitmap = saved.createImageBitmap;
  g.OffscreenCanvas = saved.OffscreenCanvas;
  setScanBase(null);
});

/** The paths asked for under `base`, sorted, each once. */
const pathsUnder = (base: string, from: readonly string[] = requests): string[] => [...new Set(from.filter((u) => u.startsWith(base)).map((u) => u.slice(base.length)))].sort();

const oak = ALL_SPECIES.find((s) => s.name === "Oak") as TreeSpecies;
const fir = ALL_SPECIES.find((s) => s.architecture === "conifer" && s.leafKind === "needle" && s.name !== "Oak") as TreeSpecies;
const one = [{ x: 0, y: 0, z: 0, species: 0 }];
/** A realistic oak with its pictures from `base` (small, to be quick). */
const realOak = (base?: string) => createTrees({ trees: one, species: [oak], look: "real", scans: { ...(base !== undefined ? { base } : {}), barkSize: 32, leafCell: 64 } });

// ---- Where the pictures come from. ----

test("an oak's pictures under base A, then under base B: B's requests all go to B, as many as A's", async () => {
  assert.ok(oak, "an oak among the species");
  requests.length = 0;
  const A = "https://a.example.test/assets/";
  const B = "https://b.example.test/assets/";
  const a = realOak(A);
  assert.equal(await a.ready, true, "the oak took the stand-in pictures");
  const b = realOak(B);
  assert.equal(await b.ready, true);
  const underA = pathsUnder(A);
  const underB = pathsUnder(B);
  assert.ok(underA.some((p) => p.startsWith("bark/")) && underA.some((p) => p.startsWith("leaves/")), `A fetched its bark and leaves: ${underA.join(", ")}`);
  assert.deepEqual(underB, underA, "B fetched every picture from B");
  assert.equal(requests.length, requests.filter((u) => u.startsWith(A) || u.startsWith(B)).length, "nothing fetched from anywhere else");
  a.dispose();
  b.dispose();
});

test("two stands made together with bases C and D: neither's base changes where the other's pictures come from", async () => {
  requests.length = 0;
  const C = "https://c.example.test/assets/";
  const D = "https://d.example.test/assets/";
  // (Both made before either has had a picture: each loading while the other was made.)
  let open!: () => void;
  gate = new Promise((done) => (open = done));
  const c = realOak(C);
  const d = realOak(D);
  await new Promise((done) => setTimeout(done, 0));
  open();
  gate = null;
  assert.deepEqual(await Promise.all([c.ready, d.ready]), [true, true]);
  const underC = pathsUnder(C);
  assert.ok(underC.some((p) => p.startsWith("bark/")) && underC.some((p) => p.startsWith("leaves/")), `C fetched its bark and leaves: ${underC.join(", ")}`);
  assert.deepEqual(pathsUnder(D), underC, "D fetched the same pictures, from D");
  assert.equal(requests.length, requests.filter((u) => u.startsWith(C) || u.startsWith(D)).length, "nothing fetched from anywhere else");
  c.dispose();
  d.dispose();
});

test("the painterly look's painted marks under two bases: each fetched from its own", async () => {
  requests.length = 0;
  const E = "https://e.example.test/assets/";
  const F = "https://f.example.test/assets/";
  const e = createTrees({ trees: one, species: [fir], look: "painterly", scans: { base: E } });
  const f = createTrees({ trees: one, species: [fir], look: "painterly", scans: { base: F } });
  assert.deepEqual(await Promise.all([e.ready, f.ready]), [true, true]);
  assert.deepEqual(pathsUnder(E), ["marks/painterly.avif", "marks/sheets.avif"]);
  assert.deepEqual(pathsUnder(F), ["marks/painterly.avif", "marks/sheets.avif"]);
  e.dispose();
  f.dispose();
});

test("with no base, beside the package, or where setScanBase says; a set's own base wins and stays its own", async () => {
  requests.length = 0;
  const here = new URL("../assets/", import.meta.url).href;
  const own = realOak();
  assert.equal(await own.ready, true);
  assert.ok(pathsUnder(here).some((p) => p.startsWith("leaves/")), `fetched from the package's assets: ${requests.join(", ")}`);
  own.dispose();

  requests.length = 0;
  const G = "https://g.example.test/assets";
  const H = "https://h.example.test/assets/";
  setScanBase(G);
  try {
    const g = realOak();
    const h = realOak(H);
    const g2 = realOak();
    assert.deepEqual(await Promise.all([g.ready, h.ready, g2.ready]), [true, true, true]);
    const underG = pathsUnder(`${G}/`);
    assert.ok(underG.some((p) => p.startsWith("leaves/")), `the default base: ${requests.join(", ")}`);
    assert.deepEqual(pathsUnder(H), underG, "a set's own base wins over the default");
    assert.equal(requests.length, requests.filter((u) => u.startsWith(`${G}/`) || u.startsWith(H)).length, "nothing fetched from anywhere else");
    for (const t of [g, h, g2]) t.dispose();
  } finally {
    setScanBase(null);
  }
});

// ---- The painterly sheets' teardown. ----

/** The sheet atlases made (as `atlasTexture` makes them: its sheets' size, anisotropy 4) and how often each was disposed. */
function watchSheets(): { made: THREE.DataTexture[]; disposals: Map<THREE.DataTexture, number>; stop(): void } {
  const made: THREE.DataTexture[] = [];
  const disposals = new Map<THREE.DataTexture, number>();
  const proto = THREE.DataTexture.prototype;
  const inherited = Object.getOwnPropertyDescriptor(THREE.Texture.prototype, "needsUpdate");
  assert.ok(inherited?.set, "Texture has a needsUpdate setter to watch");
  Object.defineProperty(proto, "needsUpdate", {
    configurable: true,
    set(this: THREE.DataTexture, v: boolean) {
      inherited.set!.call(this, v);
      const img = this.image as { width: number; height: number };
      if (v && img?.width === sheetsSize.width && img?.height === sheetsSize.height && this.anisotropy === 4 && !disposals.has(this)) {
        made.push(this);
        disposals.set(this, 0);
        this.addEventListener("dispose", () => disposals.set(this, (disposals.get(this) ?? 0) + 1));
      }
    },
  });
  return { made, disposals, stop: () => delete (proto as unknown as Record<string, unknown>).needsUpdate };
}

test("painterly teardown after the painted sheets came: the painted sheets disposed once, the drawn ones once", async () => {
  assert.ok(fir, "a needled conifer among the species");
  const w = watchSheets();
  try {
    const t = createTrees({ trees: one, species: [fir], look: "painterly", scans: { base: "https://p.example.test/assets/" } });
    assert.equal(w.made.length, 1, "the drawn sheets, till the painted ones come");
    const [drawn] = w.made;
    assert.equal(await t.ready, true);
    assert.equal(w.made.length, 2, "the painted sheets made");
    const painted = w.made[1];
    assert.equal(w.disposals.get(drawn), 1, "the drawn sheets disposed when the painted ones took their place");
    assert.equal(w.disposals.get(painted), 0);
    t.dispose();
    assert.equal(w.disposals.get(painted), 1, "the painted sheets in use disposed at teardown");
    assert.equal(w.disposals.get(drawn), 1, "the drawn sheets not disposed again");
  } finally {
    w.stop();
  }
});

test("painterly teardown before the painted sheets came: none installed after, the drawn sheets disposed once", async () => {
  const w = watchSheets();
  let open!: () => void;
  gate = new Promise((done) => (open = done));
  try {
    const t = createTrees({ trees: one, species: [fir], look: "painterly", scans: { base: "https://q.example.test/assets/" } });
    const [drawn] = w.made;
    t.dispose();
    assert.equal(w.disposals.get(drawn), 1);
    open();
    gate = null;
    assert.equal(await t.ready, false, "nothing came in after teardown");
    assert.equal(w.made.length, 1, "no painted sheets made for torn-down trees");
    assert.equal(w.disposals.get(drawn), 1, "the drawn sheets disposed once");
  } finally {
    open();
    gate = null;
    w.stop();
  }
});
