// The scan atlases are shared by every flora set that holds them and disposed with the last one: a page that
// makes and disposes flora sets does not keep their textures on the GPU, and a set disposed while its scans
// are still loading leaves nothing behind.
// fetch, createImageBitmap and OffscreenCanvas are mocked; the texels are a flat stand-in.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import {
  FLORA_ATLAS_CELL,
  FLORA_SCAN_CELL,
  FLORA_SCAN_HALF_CELL,
  FLORA_SPECIES,
  createFlora,
  floraCellsForSpecies,
  packFlora,
} from "../src/index.ts";
import { floraScanAtlasesInUse } from "../src/atlas.ts";

let fetches = 0;
const g = globalThis as Record<string, unknown>;
const saved = { fetch: g.fetch, createImageBitmap: g.createImageBitmap, OffscreenCanvas: g.OffscreenCanvas };
before(() => {
  g.fetch = async () => {
    fetches++;
    return new Response("x");
  };
  g.createImageBitmap = async (_b: Blob, o?: { resizeWidth?: number; resizeHeight?: number }) => ({ width: o?.resizeWidth ?? 4, height: o?.resizeHeight ?? 4, close() {} });
  g.OffscreenCanvas = class {
    getContext() {
      return { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128), width: w, height: h }) };
    }
  };
});
after(() => Object.assign(g, saved));

// Every texture's disposals, counted by the texture itself.
const disposals = new Map<THREE.Texture, number>();
const realDispose = THREE.Texture.prototype.dispose;
THREE.Texture.prototype.dispose = function (this: THREE.Texture) {
  disposals.set(this, (disposals.get(this) ?? 0) + 1);
  return realDispose.call(this);
};
/** The scan DataArrayTextures (not procedural arrays or normal placeholders) disposed so far. */
const scanDisposals = (size = FLORA_SCAN_CELL) =>
  [...disposals.entries()].filter(([t]) => t.name.startsWith("flora-scan-") && (t.image as { width?: number })?.width === size);

const species = [FLORA_SPECIES.ladyFern];
const fernCells = floraCellsForSpecies(species);
// (A fern also has a picture sheet of its own: three files, colour, relief and cover.)
const FERN_SHEET_FILES = 3;
const expectedFetches = fernCells.length * 2 + FERN_SHEET_FILES;
const make = () => createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], species), species, photographed: true });

test("two flora sets share one pair of scan DataArrayTextures, disposed once, with the last", async () => {
  assert.notEqual(FLORA_SCAN_CELL, FLORA_ATLAS_CELL, "full scan layers and procedural layers differ in size");
  const a = make();
  const b = make();
  assert.equal(await a.ready, true);
  assert.equal(await b.ready, true);
  assert.equal(fetches, expectedFetches, `only the ${fernCells.length} needed cell pairs and the fern sheet are fetched once for both`);
  assert.equal(floraScanAtlasesInUse(), 2);
  a.dispose();
  assert.equal(floraScanAtlasesInUse(), 1);
  assert.equal(scanDisposals().length, 0, "the shared arrays stay while another set holds them");
  b.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  const shared = scanDisposals();
  assert.equal(shared.length, 2, "both scan arrays disposed with the last set");
  assert.equal((shared[0][0].image as { depth?: number }).depth, fernCells.length);
  // The ferns' sheets are shared and let go in the same way.
  await new Promise((r) => setTimeout(r));
  const sheets = [...disposals.entries()].filter(([t]) => t.name.startsWith("fern-sheet-"));
  assert.deepEqual(sheets.map(([t]) => t.name).sort(), ["fern-sheet-albedo", "fern-sheet-relief"]);
  // No texture, placeholders included, is disposed twice.
  for (const [t, n] of disposals) assert.equal(n, 1, `${t.constructor.name} ${t.image?.width}x${t.image?.height} disposed ${n} times`);
  b.dispose(); // twice is harmless
  for (const [, n] of disposals) assert.equal(n, 1);
});

test("a set made after all were disposed has its scan arrays made again, without fetching again", async () => {
  disposals.clear();
  const c = make();
  assert.equal(await c.ready, true);
  assert.equal(fetches, expectedFetches, "the cell blobs & texels were kept");
  c.dispose();
  assert.equal(scanDisposals().length, 2, "its own pair, disposed with it");
  assert.equal(floraScanAtlasesInUse(), 0);
});

test("a set disposed before its scans arrive holds nothing afterwards, beside a set that keeps them", async () => {
  disposals.clear();
  const kept = make();
  const d = make();
  d.dispose(); // before its scans can arrive (they come a turn later at the soonest)
  assert.equal(await d.ready, false);
  assert.equal(await kept.ready, true);
  assert.equal(floraScanAtlasesInUse(), 1, "only the set that kept them holds them");
  assert.equal(scanDisposals().length, 0);
  kept.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  assert.equal(scanDisposals().length, 2);
  for (const [, n] of disposals) assert.equal(n, 1);
});

test("scans: \"half\" shares 128x128 DataArrayTextures without extra fetches and disposes cleanly", async () => {
  disposals.clear();
  const h1 = createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], species), species, photographed: true, scans: "half" });
  const h2 = createFlora({ instances: packFlora([{ x: 1, z: 0, species: 0 }], species), species, photographed: true, scans: "half" });
  assert.equal(await h1.ready, true);
  assert.equal(await h2.ready, true);
  assert.equal(fetches, expectedFetches, "cached cell blobs reused without extra network fetches");
  assert.equal(floraScanAtlasesInUse(), 2);
  h1.dispose();
  assert.equal(floraScanAtlasesInUse(), 1);
  assert.equal(scanDisposals(FLORA_SCAN_HALF_CELL).length, 0);
  h2.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  const half = scanDisposals(FLORA_SCAN_HALF_CELL);
  assert.equal(half.length, 2, "both 128x128 half-res arrays disposed on last holder");
  assert.equal((half[0][0].image as { depth?: number }).depth, fernCells.length);
  for (const [, n] of disposals) assert.equal(n, 1);
});

test("quality: \"hero\" and quality: \"high\" share \"full\" 256x256 DataArrayTextures without extra fetches and dispose cleanly", async () => {
  disposals.clear();
  const k1 = createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], species), species, photographed: true, quality: "high" });
  const k2 = createFlora({ instances: packFlora([{ x: 1, z: 0, species: 0 }], species), species, photographed: true, quality: "hero" });
  assert.equal(await k1.ready, true);
  assert.equal(await k2.ready, true);
  assert.equal(fetches, expectedFetches, "cached cell blobs reused without extra network fetches");
  assert.equal(floraScanAtlasesInUse(), 2);
  k1.dispose();
  assert.equal(floraScanAtlasesInUse(), 1);
  assert.equal(scanDisposals(FLORA_SCAN_CELL).length, 0);
  k2.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  assert.equal(scanDisposals(FLORA_SCAN_CELL).length, 2, "both 256x256 full-res arrays disposed on last holder");
  for (const [, n] of disposals) assert.equal(n, 1);
});

test("incremental subsetting only fetches newly added cells and packs exact layer count", async () => {
  disposals.clear();
  // (Without its habit a heather is the simple cushion of this atlas.)
  const combo = [FLORA_SPECIES.ladyFern, { ...FLORA_SPECIES.heather, habit: undefined }];
  const comboCells = floraCellsForSpecies(combo);
  const newCells = comboCells.filter((c) => !fernCells.includes(c));
  const f = createFlora({
    instances: packFlora([{ x: 0, z: 0, species: 0 }, { x: 1, z: 0, species: 1 }], combo),
    species: combo,
  });
  assert.equal(await f.ready, true);
  assert.equal(fetches, expectedFetches + newCells.length * 2, "reuses already cached ladyFern cells and fetches only new heather cells");
  assert.equal(floraScanAtlasesInUse(), 1);
  f.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  const disp = scanDisposals(FLORA_SCAN_CELL);
  assert.equal(disp.length, 2);
  assert.equal((disp[0][0].image as { depth?: number }).depth, comboCells.length);
  for (const [, n] of disposals) assert.equal(n, 1);
});
