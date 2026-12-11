import assert from "node:assert/strict";
import test from "node:test";
import { measureGalleryOutline } from "../lab/outline.ts";
import { ALL_SPECIES, buildTwigPrototypesLod, cookTrees, leafSet, speciesToCambiumDna } from "../src/index.ts";
import { scanLookOf } from "../src/scans.ts";
import { scansSigOf } from "../src/cooked.ts";

test("a clean gallery mask measures left and right extremes in each band separately", () => {
  const width = 101, height = 60;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([255, 0, 255, 255], i);
  const image = { width, height, data };
  assert.equal(measureGalleryOutline(image), null);
  const strip = (y: number, left: number, right: number) => {
    for (let x = left; x <= right; x++) data.set([30, 80, 40, 255], 4 * (y * width + x));
  };
  for (let y = 5; y <= 53; y++) strip(y, 48, 52);
  strip(21, 32, 51);
  strip(22, 49, 60);
  const bands = measureGalleryOutline(image)!;
  assert.equal(bands.length, 24);
  assert.equal(bands[0], 2 / 48);
  assert.equal(bands[15], 14 / 48);
  strip(21, 0, 4);
  assert.equal(measureGalleryOutline(image), null);
});

test("unnamed cultivars use scan sets suited to their foliage and honour explicit overrides", () => {
  for (const name of ["Mexican fan palm", "Western red cedar", "Monterey cypress", "Eucalyptus", "Weeping willow"]) {
    const stock = ALL_SPECIES.find(sp => sp.name === name)!;
    const cultivar = { ...stock, name: "Nursery selection" };
    assert.deepEqual(scanLookOf(cultivar, undefined, true), scanLookOf(stock), name);
    assert.equal(scanLookOf(cultivar, { [cultivar.name]: { leaves: "oak" } }, true).leaves, "oak");
  }
});

test("a cooked custom twig form draws from the same prototype bucket as its grown tips", () => {
  const sp = ALL_SPECIES.find(sp => sp.name === "Oak")!;
  const pack = cookTrees({ species: [sp], trees: [{ x: 0, z: 0, species: 0 }], growthModel: "cambium", look: "real", scans: false, cambium: { dna: { twigForm: "pine-tuft" } } }, { includeGeometry: true });
  const bank = pack.geometry!.cambiumReal!;
  assert.ok(bank.totalTwigs > 0);
  assert.equal(bank.varTwigs[2], 3);
  assert.deepEqual([...bank.bucketHasSpecies!], [0, 0, 0, 1]);
  assert.ok(bank.bucketMaxVerts![3].every(n => n > 0));
  assert.notEqual(scansSigOf(false, "real", "cambium"), "real:none");
  assert.equal(scansSigOf(false, "real", "classic"), "real:none");
});

test("reduced oak and eucalyptus shoots keep most of the leaf area of detailed shoots", () => {
  const area = ({ position: p, index, aLeafMeta }: ReturnType<typeof buildTwigPrototypesLod>[number]) => {
    let sum = 0;
    for (let i = 0; i < index.length; i += 3) {
      if (aLeafMeta[index[i] * 4] < 0.5) continue;
      const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
      const [u, v] = [b, c].map(start => [0, 1, 2].map(j => p[start + j] - p[a + j]));
      sum += 0.5 * Math.hypot(u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]);
    }
    return sum;
  };
  for (const name of ["Oak", "Eucalyptus"]) {
    const sp = ALL_SPECIES.find(sp => sp.name === name)!;
    const dna = speciesToCambiumDna(sp);
    const look = scanLookOf(sp);
    const options = { leafSet: leafSet(look.leaves), leafScaleCm: look.leafCm, leafDroop: dna.leafDroop };
    const near = buildTwigPrototypesLod(dna.twigForm, 0, 3, options);
    for (const lod of [1, 2] as const) {
      const reduced = buildTwigPrototypesLod(dna.twigForm, lod, 3, options, near);
      reduced.forEach((twig, i) => {
        const coverage = area(twig) / area(near[i]);
        assert.ok(coverage > (lod === 1 ? 0.89 : 0.79) && coverage < 1.01, `${name} LOD ${lod}: ${coverage}`);
      });
    }
  }
});
