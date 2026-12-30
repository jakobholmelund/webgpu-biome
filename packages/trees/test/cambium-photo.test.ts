import assert from "node:assert/strict";
import test from "node:test";
import { measureBoughSweep } from "../tools/boughs.mjs";
import { DEFAULT_VARIANT_OPTIONS, packTrees, planVariants } from "../src/variants.ts";
import { measureGalleryOutline } from "../lab/outline.ts";
import { ALL_SPECIES, buildTwigPrototypesLod, cookTrees, growCambiumTree, leafSet, speciesToCambiumDna } from "../src/index.ts";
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
  assert.equal(scansSigOf(false, "real", "classic"), "real:none:wood-5");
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
  const leafTriangles = ({ index, aLeafMeta }: ReturnType<typeof buildTwigPrototypesLod>[number]) => index.filter((v, i) => i % 3 === 0 && aLeafMeta[v * 4] > 0.5).length;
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
        // (Every leaf at middle distance, each two triangles for eight: fewer leaves of the same area are larger ones.)
        if (lod === 1) assert.equal(leafTriangles(twig) * 4, leafTriangles(near[i]), name);
        assert.ok(coverage > (lod === 1 ? 0.95 : 0.9) && coverage < (lod === 1 ? 1.01 : 1.1), `${name} LOD ${lod}: ${coverage}`);
      });
    }
  }
});

test("mature stone pines keep a clear stem below thick, needle-bearing scaffold limbs", () => {
  const sp = ALL_SPECIES.find(s => s.name === "Stone pine")!;
  const seeds = [7, 17, 89, 42, 53];
  let substantialForks = 0, recursiveForks = 0;
  let firstFork = 0, sideDiameter = 0, interiorShoots = 0, maxForkArms = 0;
  for (const seed of seeds) {
    const tree = growCambiumTree(sp, sp, seed);
    const s = tree.skeleton, twigs = tree.cambium!.twigs;
    const children = Array.from({ length: s.count }, (): number[] => []);
    const distance = new Float64Array(s.count);
    const reach = Float64Array.from(s.x, (x, i) => Math.hypot(x, s.z[i]));
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0) continue;
      children[p].push(i);
      distance[i] = distance[p] + Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    }
    const longest = distance.slice();
    for (let i = s.count - 1; i > 0; i--) {
      const p = s.parent[i];
      if (p < 0) continue;
      longest[p] = Math.max(longest[p], longest[i]);
      reach[p] = Math.max(reach[p], reach[i]);
    }

    // Test the middle tier independently of the first trunk fork and terminal twigs.
    // Require two substantial daughter bases and enough path length to exclude short stubs.
    const hasFork = new Uint8Array(s.count);
    let twiceBranched = 0;
    for (let i = s.count - 1; i > 0; i--) {
      const arms = children[i].filter(k => s.radius[k] >= Math.max(0.0029 * sp.height, 0.29 * s.radius[i]) &&
        longest[k] - distance[i] >= Math.max(1.5, 0.08 * sp.height));
      if (s.order[i] > 0 && arms.length >= 2) {
        substantialForks++;
        if (arms.filter(k => hasFork[k]).length >= 2) twiceBranched++;
        hasFork[i] = 1;
      }
      if (hasFork[i] && s.parent[i] >= 0) hasFork[s.parent[i]] = 1;
    }
    assert.ok(twiceBranched >= 8, `seed ${seed} has ${twiceBranched} forks with further forks on both daughters`);
    recursiveForks += twiceBranched;
    // Follow the thickest continuation. Ignore stubs when identifying the first load-bearing fork.
    let stem = 0, forkY = Infinity, mostArms = 0;
    const diameters: number[] = [];
    const inner = new Uint8Array(s.count);
    while (children[stem].length) {
      const major = children[stem].filter(k => s.radius[k] >= 0.08 && s.radius[k] >= 0.32 * s.radius[stem]);
      mostArms = Math.max(mostArms, major.length);
      const [next, ...sides] = children[stem].sort((a, b) => s.radius[b] - s.radius[a]);
      for (const b of sides) {
        if (s.radius[b] <= 0.32 * s.radius[stem] || reach[b] <= 0.15 * sp.height) continue;
        forkY = Math.min(forkY, s.y[stem]);
        diameters.push(2 * s.radius[b]);
        // Mark attachments in the inner two-thirds of this bough by distance along the wood.
        const limit = distance[stem] + (longest[b] - distance[stem]) * 2 / 3;
        const stack = [b];
        while (stack.length) {
          const k = stack.pop()!;
          if (distance[k] > limit) continue;
          inner[k] = 1;
          stack.push(...children[k]);
        }
      }
      stem = next;
    }
    assert.ok(diameters.length >= 3);
    firstFork += forkY / sp.height;
    maxForkArms += mostArms;
    sideDiameter += diameters.sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0) / 3;
    for (const node of twigs.nodeIndex) interiorShoots += inner[node];
  }
  assert.ok(substantialForks / seeds.length >= 60 && substantialForks / seeds.length <= 130,
    `mean substantial forks ${substantialForks / seeds.length}`);
  assert.ok(recursiveForks / seeds.length >= 15, `mean recursively branched forks ${recursiveForks / seeds.length}`);
  assert.ok(maxForkArms / seeds.length <= 7.5, `mean maximum major arms at one trunk node ${maxForkArms / seeds.length}`);
  const h = firstFork / seeds.length;
  assert.ok(h > 0.18 && h < 0.40, `mean first fork at ${h} of tree height`);
  assert.ok(sideDiameter / seeds.length > 0.41, `mean major limb diameter ${sideDiameter / seeds.length} m`);
  assert.ok(interiorShoots / seeds.length > 90, `mean interior needle shoots ${interiorShoots / seeds.length}`);
});

test("stone pine gallery boughs spread before gaining height and still rise at their outer ends", () => {
  const id = ALL_SPECIES.findIndex(sp => sp.name === "Stone pine");
  let run = 0, pitch = 0;
  for (const seed of [7, 17, 89]) {
    const plan = planVariants(packTrees([{ x: 0, y: 0, z: 0, species: id }]), ALL_SPECIES, { ...DEFAULT_VARIANT_OPTIONS, seed });
    const variant = plan.variants[plan.placements[0].variant];
    const boughs = measureBoughSweep(growCambiumTree(ALL_SPECIES[id], variant.size, variant.seed));
    assert.equal(boughs.length, 3);
    for (const bough of boughs) {
      assert.ok(bough.reached, `seed ${seed} has a scaffold that never reaches the measurement height`);
      run += bough.run;
      pitch += bough.outer;
    }
  }
  assert.ok(run / 9 > 0.75, `mean outward run before a 1.125 m rise is ${run / 9} m`);
  assert.ok(pitch / 9 > 15, `mean outer bough pitch is ${pitch / 9} degrees`);
});
