// Makes the grounds of the lab's places (lab/places) once and for all, so that a page which walks in them opens without
// making any: public/grove/<place>.grounds, read by lab/places/grounds.ts.
//
//   node --import ./test/dedupe-three.mjs tools/cook-grounds.mjs [place ...]     (in packages/biome)
//
// Half a minute a place. It needs `magick`, `avifdec` and `avifenc`, as the other pictures do.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { POINTS, bundle, keyOf } from "../lab/places/grounds.ts";
import { PLACES } from "../lab/places/index.ts";
import { WOOD_SETS } from "../lab/places/made/woods.ts";
import { groundsFor } from "../lab/places/made/woodsLand.ts";
import { packLayer } from "../src/ground-maker/finish.ts";
import { makeGround } from "../src/ground-maker/make.ts";
import { Img, encode } from "./scans/build.mjs";
import { picturesFor } from "./scans/ground-pictures.mjs";

const wanted = process.argv.slice(2), work = mkdtempSync(join(tmpdir(), "cook-grounds-"));
// (The woods a made place may stand in have grounds of their own, by the woods' names.)
const ALL = { ...PLACES, ...Object.fromEntries(WOOD_SETS.map((s) => [s.name, { load: async () => ({ grounds: groundsFor(s) }) }])) };
for (const id of wanted) if (!(id in ALL)) throw new Error(`no place "${id}": ${Object.keys(ALL).join(", ")}`);
try {
  for (const [id, { load }] of Object.entries(ALL)) {
    if (wanted.length && !wanted.includes(id)) continue;
    const { grounds } = await load();
    if (!grounds) continue;
    const cooked = grounds.of.map((g) => {
      const t0 = performance.now(), packed = packLayer(makeGround(g.recipe, picturesFor(g.recipe), { points: POINTS, seed: g.seed }));
      const keep = (name, opts) => { encode(new Img(packed.n, packed.n, 4, Float32Array.from(packed[name], (v) => v / 255)), work, name, opts); return new Uint8Array(readFileSync(join(work, `${name}.avif`))); };
      const one = { key: keyOf(g), n: packed.n, size: packed.size, albedo: keep("albedo", { quality: 66, alphaQuality: 80, yuv: "444" }), normal: keep("normal", { quality: 66, alphaQuality: 76, yuv: "444" }) };
      console.log(`${id}: ${g.recipe.name}, ${((performance.now() - t0) / 1000).toFixed(1)} s, ${((one.albedo.length + one.normal.length) / 1024).toFixed(0)} KB`);
      return one;
    });
    const file = resolve(import.meta.dirname, "../public", grounds.file), bytes = bundle(cooked);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    console.log(`${id}: ${(bytes.length / 1e6).toFixed(2)} MB -> ${file}`);
  }
} finally { rmSync(work, { recursive: true, force: true }); }
