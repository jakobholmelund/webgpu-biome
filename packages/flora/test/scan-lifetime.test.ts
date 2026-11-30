// The scan atlases are shared by every flora set that holds them and disposed with the last one: a page that
// makes and disposes flora sets does not keep their textures on the GPU, and a set disposed while its scans
// are still loading leaves nothing behind (PROJECT_REVIEW.md: shared scan textures never disposed).
// fetch, createImageBitmap and OffscreenCanvas are mocked; the texels are a flat stand-in.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as THREE from "three/webgpu";
import { FLORA_ATLAS_WIDTH, FLORA_SCAN_WIDTH, FLORA_SPECIES, createFlora, packFlora } from "../src/index.ts";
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
/** The scan atlases (not the drawn atlas or the small normal placeholder) disposed so far, and how often each. */
const scanDisposals = () => [...disposals.entries()].filter(([t]) => t.image?.width === FLORA_SCAN_WIDTH);

const species = [FLORA_SPECIES.ladyFern];
const make = () => createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], species), species });

test("two flora sets share one pair of scan atlases, disposed once, with the last", async () => {
  assert.notEqual(FLORA_SCAN_WIDTH, FLORA_ATLAS_WIDTH, "the scans and the drawn atlas can be told apart by size");
  const a = make();
  const b = make();
  assert.equal(await a.ready, true);
  assert.equal(await b.ready, true);
  assert.equal(fetches, 2, "the two atlas pictures are fetched once for both");
  assert.equal(floraScanAtlasesInUse(), 2);
  a.dispose();
  assert.equal(floraScanAtlasesInUse(), 1);
  assert.equal(scanDisposals().length, 0, "the shared atlases stay while another set holds them");
  b.dispose();
  assert.equal(floraScanAtlasesInUse(), 0);
  const shared = scanDisposals();
  assert.equal(shared.length, 2, "both atlases disposed with the last set");
  // No texture, placeholders included, is disposed twice.
  for (const [t, n] of disposals) assert.equal(n, 1, `${t.constructor.name} ${t.image?.width}x${t.image?.height} disposed ${n} times`);
  b.dispose(); // twice is harmless
  for (const [, n] of disposals) assert.equal(n, 1);
});

test("a set made after all were disposed has its atlases made again, without fetching again", async () => {
  disposals.clear();
  const c = make();
  assert.equal(await c.ready, true);
  assert.equal(fetches, 2, "the texels were kept");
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
