// What a worker hands back and what a page keeps between visits (work.ts, store.ts): keyed by this library's
// version, and made as the page would have made it.
//
//   node --test test/store.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type Pixels } from "../src/mips.ts";
import { PALM_ATLAS, PALM_PICTURES, emptyPalmAtlas, layPicture, layPictureRows, layStarburst, starburstRows } from "../src/palmAtlas.ts";
import { PALM_CELL } from "../src/palm.ts";
import { leafSet } from "../src/scans.ts";
import { TREES_VERSION, keyText, storedName } from "../src/store.ts";
import { type LaidPicture, type PalmPiece, MadeOnce, buffersOf, laidPalmMipsOf, palmAtlasOf, palmBands, runJob, starRowsOf } from "../src/work.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { growTree } from "../src/grow.ts";
import { bakeLight } from "../src/light.ts";

test("the store's keys carry the version of what is made: a release's, no newer than package.json's", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  const parts = (v: string) => v.split(/[.-]/).slice(0, 3).map(Number);
  const [a, b] = [parts(TREES_VERSION), parts(pkg.version)];
  assert.ok(a.every(Number.isFinite), TREES_VERSION);
  const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  assert.ok(cmp < 0 || (cmp === 0 && (TREES_VERSION === pkg.version || TREES_VERSION.includes("-"))), `${TREES_VERSION} newer than ${pkg.version}`);
  assert.ok(storedName("grow", "x").startsWith(`${TREES_VERSION}|grow|`));
});

test("a key's text tells apart what JSON writes alike", () => {
  assert.notEqual(keyText({ a: NaN }), keyText({ a: Infinity }));
  assert.notEqual(keyText({ a: NaN }), keyText({ a: null }));
  assert.notEqual(keyText({ a: new Float32Array([1]) }), keyText({ a: [1] }));
  assert.equal(storedName("grow", keyText({ a: 1, b: [2, 3] })), storedName("grow", keyText({ a: 1, b: [2, 3] })));
  assert.notEqual(storedName("grow", "a"), storedName("grow", "b"));
});

test("a variant grown as a job is the variant grown and baked on the page", async () => {
  const sp = ALL_SPECIES.find((s) => s.architecture === "broadleaf")!;
  const size = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
  const made = (await runJob({ kind: "grow", args: { species: sp, size, seed: 7, opts: {} }, lai: 4, keep: false })) as { grown: unknown; volume: unknown };
  const grown = growTree(sp, size, 7, undefined, {});
  assert.deepEqual(made.grown, grown);
  assert.deepEqual(made.volume, bakeLight(grown, { lai: 4 }));
  // (Its buffers are handed back whole, each once.)
  const buffers = buffersOf(made);
  assert.equal(new Set(buffers).size, buffers.length);
  assert.ok(buffers.length > 10);
});

/** A picture's texels made up, as big as its sheet, every texel different. */
function madeUp(w: number, h: number, seed: number): Pixels {
  const data = new Uint8Array(w * h * 4);
  let x = seed;
  for (let i = 0; i < data.length; i++) data[i] = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 24;
  return { data, width: w, height: h };
}

test("the palms' pictures laid in bands and put together are the pictures laid whole", async () => {
  for (const kind of ["real", "painted"] as const) {
    const albedo = new Map<string, Pixels>();
    const pictures: LaidPicture[] = PALM_PICTURES[kind].map((p, i) => {
      const set = leafSet(p.set)!;
      if (!albedo.has(set.id)) albedo.set(set.id, madeUp(set.size[0], set.size[1], i + 1));
      return { set, url: set.id, ...(p.fan !== undefined ? { fan: p.fan } : {}), ...(p.mirror ? { mirror: true } : {}) };
    });
    const whole = emptyPalmAtlas();
    const means = pictures.map((p, cell) => layPicture(whole, cell, { set: p.set, albedo: albedo.get(p.set.id)! }, p.fan, p.mirror));
    means.push(layStarburst(whole, PALM_CELL.fanFar, PALM_CELL.fan));
    const bands = palmBands(pictures);
    assert.ok(bands.length > PALM_ATLAS.cells.length, "more bands than cells");
    // (Laid as a worker lays them: each band alone.)
    const laid = bands.map((b) => {
      return { cell: b.cell, j0: b.j0, data: layPictureRows(b.cell, { set: b.picture.set, albedo: albedo.get(b.picture.set.id)! }, b.picture.fan, !!b.picture.mirror, b.j0, b.j1) };
    });
    const together = palmAtlasOf(pictures, laid);
    assert.deepEqual(together.means, means, `${kind}: the cells' mean colours`);
    assert.ok(Buffer.from(together.levels[0].data).equals(Buffer.from(whole.data)), `${kind}: the atlas`);
    // (With the far fans' starburst worked out in rows beside the bands, all handed over in any order, as the
    // workers hand them to the one putting the atlas together: the atlas laid whole, every level of it.)
    const stars = starRowsOf();
    assert.ok(stars.length > 1, "the starburst in more rows than one");
    const pieces: PalmPiece[] = [...laid, ...stars.map((r) => ({ j0: r.j0, alpha: starburstRows(PALM_CELL.fanFar, r.j0, r.j1) }))];
    let x = 7;
    for (let i = pieces.length - 1; i > 0; i--) {
      const k = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) % (i + 1);
      [pieces[i], pieces[k]] = [pieces[k], pieces[i]];
    }
    const gathered = palmAtlasOf(pictures, pieces);
    const onPage = await laidPalmMipsOf(pictures, async (p) => albedo.get(p.set.id)!);
    assert.deepEqual(gathered.means, onPage.means, `${kind}: the cells' mean colours, gathered`);
    assert.equal(gathered.levels.length, onPage.levels.length);
    for (const [l, level] of gathered.levels.entries()) assert.ok(Buffer.from(level.data).equals(Buffer.from(onPage.levels[l].data)), `${kind}: level ${l}, gathered`);
  }
});

test("a worker's modules hold no three: a phone's six workers each load only arithmetic", () => {
  const seen = new Set<string>();
  const outside = new Set<string>();
  const walk = (url: URL) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const text = readFileSync(url, "utf8");
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+["']([^"']+)["']/g)) {
      // (A type's import is gone once compiled: `import { type A }` alone, too.)
      if (/^\s*(?:import|export)\s*\{\s*(?:type\s+\w+\s*,?\s*)+\}/.test(m[0].trim())) continue;
      if (m[1].startsWith(".")) walk(new URL(m[1], url));
      else outside.add(m[1]);
    }
  };
  walk(new URL("../src/growWorker.ts", import.meta.url));
  assert.ok(seen.size > 5, "the worker has its modules");
  assert.deepEqual([...outside], []);
});

test("what is made once a page is kept if any who asks for it wants it kept, whoever asked first", async () => {
  // (As the palms' pictures are, `laidPalmMips`: the job that lays them asks `keepNow` as it is asked for.)
  const once = (keep: boolean) => {
    let finish!: (v: string) => void;
    let askNow!: () => boolean;
    const askedWith: boolean[] = [];
    const keptLater: string[] = [];
    const made = new MadeOnce<string>(
      keep,
      (keepNow) => {
        askNow = () => {
          const k = keepNow();
          askedWith.push(k);
          return k;
        };
        return new Promise<string>((r) => (finish = r));
      },
      (v) => keptLater.push(v),
    );
    return { made, finish: (v: string) => finish(v), ask: () => askNow(), askedWith, keptLater };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  // Wanted kept before the job that keeps it is asked for: that job keeps it, nothing is kept later.
  const a = once(false);
  a.made.want(true);
  a.ask();
  a.finish("a");
  await a.made.promise;
  await settle();
  assert.deepEqual(a.askedWith, [true]);
  assert.deepEqual(a.keptLater, []);

  // Wanted kept after the job was asked for without: kept once it is made, once.
  const b = once(false);
  b.ask();
  b.made.want(true);
  b.made.want(true);
  b.finish("b");
  await b.made.promise;
  await settle();
  assert.deepEqual(b.askedWith, [false]);
  assert.deepEqual(b.keptLater, ["b"]);

  // Wanted kept after it was made: kept then, once.
  const c = once(false);
  c.ask();
  c.finish("c");
  await c.made.promise;
  await settle();
  assert.deepEqual(c.keptLater, []);
  c.made.want(false);
  c.made.want(true);
  c.made.want(true);
  await settle();
  assert.deepEqual(c.keptLater, ["c"]);

  // Asked first to keep it: the job keeps it; nobody's wish to the contrary undoes that.
  const d = once(true);
  d.made.want(false);
  d.ask();
  d.finish("d");
  await d.made.promise;
  await settle();
  assert.deepEqual(d.askedWith, [true]);
  assert.deepEqual(d.keptLater, []);
});
