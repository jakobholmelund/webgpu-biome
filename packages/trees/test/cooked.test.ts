// Cooked binary `.ctrees` (CTR1) packs: zero-copy round-trip, visual/structural parity across
// all species groups (broadleaves, open pines, conifers, weeping, shrubs, palms), cosmetic palette
// resilience, hybrid dual-mode fallback, and < 40 ms cold game load SLA.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  type TreeInstance,
  type TreesOptions,
  clearTreeCaches,
  cloneSpecies,
  cookTrees,
  createTrees,
  createTreesAsync,
  extractNearWoodTrianglesCpu,
  isCookedTrees,
  packCookedTrees,
  unpackCookedTrees,
} from "../src/index.ts";

function pickSpecies(names: readonly string[]) {
  return names.map((name) => {
    const found = ALL_SPECIES.find((s) => s.name === name);
    assert.ok(found, `missing species ${name}`);
    return cloneSpecies(found);
  });
}

function buildForest(names: readonly string[], count: number, mostShapes = 2): { species: ReturnType<typeof pickSpecies>; trees: TreeInstance[] } {
  const species = pickSpecies(names);
  const trees: TreeInstance[] = [];
  for (let i = 0; i < count; i++) {
    const si = i % species.length;
    const sp = species[si];
    const scale = 0.85 + 0.3 * ((i % 4) / 3);
    trees.push({
      x: (i % 8) * 18,
      y: 0,
      z: Math.floor(i / 8) * 18,
      species: si,
      height: sp.height * scale,
      crownRadius: sp.crownRadius * scale,
      crownBase: sp.crownBase * scale,
      trunkRadius: Number.isNaN(sp.trunkRadius) ? Number.NaN : sp.trunkRadius * scale,
      seed: i * 19 + 5,
    });
  }
  return { species, trees };
}

test("CTR1 header detection, zero-copy aligned views, and unaligned slice round-trip", () => {
  const { species, trees } = buildForest(["Oak", "Stone pine"], 4, 1);
  const opts: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 1 },
    growthModel: "cambium",
    look: "stylized",
  };
  const pack = cookTrees(opts);
  const bytes = packCookedTrees(pack);

  assert.equal(isCookedTrees(bytes), true);
  assert.equal(isCookedTrees(bytes.buffer), true);
  assert.equal(isCookedTrees(new Uint8Array([0, 1, 2, 3])), false);
  assert.equal(isCookedTrees(new Uint8Array(10)), false);

  // Aligned unpack uses zero-copy views straight into `bytes.buffer`.
  const aligned = unpackCookedTrees(bytes);
  assert.ok(aligned.geometry);
  assert.equal(aligned.variants.length, pack.variants.length);
  assert.equal(aligned.geometry.dabSets[0].attributes.position.array.buffer, bytes.buffer);

  // Unaligned slice (byteOffset % 4 === 3) unpacks cleanly via fallback copy.
  const padded = new Uint8Array(bytes.byteLength + 3);
  padded.set(bytes, 3);
  const unaligned = unpackCookedTrees(padded.subarray(3));
  assert.ok(unaligned.geometry);
  assert.equal(unaligned.variants.length, pack.variants.length);
  assert.deepEqual(unaligned.geometry.dabSets[0].ranges, aligned.geometry.dabSets[0].ranges);
  assert.deepEqual(unaligned.variants[0].volume.min, aligned.variants[0].volume.min);
  assert.deepEqual(unaligned.variants[0].volume.size, aligned.variants[0].volume.size);
  assert.ok(unaligned.variants[0].volume.sigma.length > 0);
  assert.ok(unaligned.variants[0].volume.sky.length > 0);
});

test("Cambium cooked parity across broadleaves, pines, conifers, weeping, shrubs, and palms", async () => {
  const names = ["Oak", "Stone pine", "Douglas fir", "Weeping willow", "Gorse", "Canary date palm"];
  const { species, trees } = buildForest(names, 6, 1);
  const opts: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 1 },
    growthModel: "cambium",
    look: "stylized",
  };

  const live = createTrees(opts);
  const bytes = packCookedTrees(cookTrees(opts));
  const unpacked = unpackCookedTrees(bytes);
  const cooked = createTrees({ ...opts, cooked: unpacked });

  try {
    assert.equal(cooked.plan.placements.length, live.plan.placements.length);
    assert.equal(cooked.grown.length, live.grown.length);
    assert.equal(cooked.feet.length, live.feet.length);
    assert.deepEqual(cooked.pieces, live.pieces);

    for (let i = 0; i < trees.length; i++) {
      assert.equal(cooked.grown[i].skeleton.count, live.grown[i].skeleton.count);
      assert.equal(cooked.grown[i].clumps.count, live.grown[i].clumps.count);
      const liveTri = extractNearWoodTrianglesCpu(live, i);
      const cookedTri = extractNearWoodTrianglesCpu(cooked, i);
      assert.equal(cookedTri.positions.length, liveTri.positions.length);
    }

    cooked.bakeShade({ x0: -40, z0: -40, width: 160, depth: 80, cell: 2 });
    const shadeImg = cooked.shadeTexture.image as { data: Uint8Array; width: number; height: number };
    assert.ok(shadeImg.data.length > 0);
    assert.ok(shadeImg.data.some((v) => v < 255), "canopy bakeShade should cast shadow");
  } finally {
    live.dispose();
    cooked.dispose();
  }

  // Real look + async fast path (`progress` and `dealt` fire, no workers needed).
  const realOpts: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 1 },
    growthModel: "cambium",
    look: "real",
    scans: false,
  };
  const realLive = createTrees(realOpts);
  const realUnpacked = unpackCookedTrees(packCookedTrees(cookTrees(realOpts)));
  let progressDone = 0;
  let progressAll = 0;
  let dealtFired = false;
  const realAsync = await createTreesAsync(
    { ...realOpts, cooked: realUnpacked },
    {
      progress: (d, a) => {
        progressDone = d;
        progressAll = a;
      },
      dealt: () => {
        dealtFired = true;
      },
    },
  );
  try {
    assert.equal(dealtFired, true);
    assert.equal(progressDone, realAsync.grown.length);
    assert.equal(progressAll, realAsync.grown.length);
    assert.deepEqual(realAsync.pieces, realLive.pieces);
  } finally {
    realLive.dispose();
    realAsync.dispose();
  }
});

test("Cosmetic palette grading still hits Instant Fast Path and hybrid fallback grows only added variants", () => {
  const { species, trees } = buildForest(["Oak", "Beech"], 2, 1);
  const baseOpts: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 1 },
    growthModel: "cambium",
    look: "stylized",
  };
  const unpacked = unpackCookedTrees(packCookedTrees(cookTrees(baseOpts)));

  // Re-grade cosmetic leaf & bark colors (like Couch Golf Club courseSpecies) — instant fast path must still hit.
  const recoloredSpecies = species.map((s) => ({
    ...cloneSpecies(s),
    leafColor: "#356629",
    leafColors: ["#356629", "#467a34"],
    barkColor: "#544030",
    treeVariation: 0.15,
  }));
  const instantRecolored = createTrees({ ...baseOpts, species: recoloredSpecies, cooked: unpacked });
  try {
    assert.equal(instantRecolored.grown[0], unpacked.variants[0].grown);
    assert.equal(instantRecolored.grown[1], unpacked.variants[1].grown);
  } finally {
    instantRecolored.dispose();
  }

  // Hybrid dual-mode: append an un-cooked species; matched variants reuse cooked GrownTree objects.
  const extendedSpecies = [...recoloredSpecies, ...pickSpecies(["Silver birch"])];
  const extendedTrees = [
    ...trees,
    { x: 40, y: 0, z: 0, species: 2, height: extendedSpecies[2].height, crownRadius: extendedSpecies[2].crownRadius, crownBase: extendedSpecies[2].crownBase, trunkRadius: extendedSpecies[2].trunkRadius, seed: 99 },
  ];
  const hybrid = createTrees({
    ...baseOpts,
    species: extendedSpecies,
    trees: extendedTrees,
    cooked: unpacked,
  });
  try {
    assert.equal(hybrid.grown.length, 3);
    const oakIdx = hybrid.plan.variants.findIndex((v) => v.species === 0);
    const beechIdx = hybrid.plan.variants.findIndex((v) => v.species === 1);
    const birchIdx = hybrid.plan.variants.findIndex((v) => v.species === 2);
    assert.equal(hybrid.grown[oakIdx], unpacked.variants[0].grown);
    assert.equal(hybrid.grown[beechIdx], unpacked.variants[1].grown);
    assert.ok(hybrid.grown[birchIdx].skeleton.count > 0);
  } finally {
    hybrid.dispose();
  }

  // Compact mode (`includeGeometry: false`) preserves grafts and reuses grown/volume without full geometry pre-bake.
  const compactPack = unpackCookedTrees(packCookedTrees(cookTrees(baseOpts, { includeGeometry: false })));
  assert.equal(compactPack.geometry, undefined);
  assert.ok(compactPack.variants[0].grown.grafts && compactPack.variants[0].grown.grafts.count > 0);
  const fromCompact = createTrees({ ...baseOpts, cooked: compactPack });
  try {
    assert.equal(fromCompact.grown[0], compactPack.variants[0].grown);
    assert.equal(fromCompact.grown[1], compactPack.variants[1].grown);
  } finally {
    fromCompact.dispose();
  }
});

test("a compact pack keeps Cambium's twigs and their light, so its real trees are not grown again", () => {
  const { species, trees } = buildForest(["Silver birch"], 1, 1);
  const opts: TreesOptions = { species, trees, growthModel: "cambium", look: "real", scans: false };
  const pack = cookTrees(opts, { includeGeometry: false });
  const read = unpackCookedTrees(packCookedTrees(pack));
  const was = pack.variants[0].grown.cambium!;
  const is = read.variants[0].grown.cambium!;
  assert.ok(was.twigs.count > 0);
  assert.deepEqual(is.twigs, was.twigs);
  assert.deepEqual(is.lightVolume, was.lightVolume);
  assert.deepEqual(is.nodeSunVis4, was.nodeSunVis4);
  const loaded = createTrees({ ...opts, cooked: read });
  try {
    assert.equal(loaded.grown[0], read.variants[0].grown);
  } finally {
    loaded.dispose();
  }
});

test("64-tree 8-species Cambium forest meets < 40 ms cold load SLA", async () => {
  const names = ["Oak", "Beech", "Silver birch", "Stone pine", "Scots pine", "Douglas fir", "Weeping willow", "Gorse"];
  const { species, trees } = buildForest(names, 64, 2);
  const optsSty: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 2 },
    growthModel: "cambium",
    look: "stylized",
  };
  const bytesSty = packCookedTrees(cookTrees(optsSty));

  // Clear caches and measure true cold unpack + createTrees from raw CTR1 bytes (stylized look).
  clearTreeCaches();
  // Warm JS engine on one tiny call so V8 compilation is not billed to first-call forest timing, then clear caches again.
  const tinyOpts: TreesOptions = { species: [species[0]], trees: [{ x: 0, y: 0, z: 0, species: 0 }], growthModel: "cambium", look: "stylized" };
  const tinyBytes = packCookedTrees(cookTrees(tinyOpts));
  createTrees({ ...tinyOpts, cooked: unpackCookedTrees(tinyBytes) }).dispose();
  clearTreeCaches();

  const t0 = performance.now();
  const unpackedSty = unpackCookedTrees(bytesSty);
  const loadedSty = createTrees({ ...optsSty, cooked: unpackedSty });
  const coldStyMs = performance.now() - t0;
  loadedSty.dispose();

  assert.ok(coldStyMs < 40, `Expected cold stylized CTR1 load < 40 ms, got ${coldStyMs.toFixed(2)} ms`);

  // Also verify cold real-look placeholder load with scans offline stub (no network fetches).
  const optsReal: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 2 },
    growthModel: "cambium",
    look: "real",
    scans: { shootFoliage: true, leafCell: 64, barkSize: 32 },
  };
  const bytesReal = packCookedTrees(cookTrees(optsReal));
  clearTreeCaches();

  const savedWarn = console.warn;
  const savedFetch = globalThis.fetch;
  console.warn = () => {};
  globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
  try {
    const tr0 = performance.now();
    const unpackedReal = unpackCookedTrees(bytesReal);
    const loadedReal = createTrees({ ...optsReal, cooked: unpackedReal });
    const coldRealMs = performance.now() - tr0;
    await loadedReal.ready;
    loadedReal.dispose();
    assert.ok(coldRealMs < 40, `Expected cold real CTR1 load < 40 ms, got ${coldRealMs.toFixed(2)} ms`);
  } finally {
    globalThis.fetch = savedFetch;
    console.warn = savedWarn;
  }
});

test("11,000-tree multi-species forest with palms and feet meets < 40 ms cold load SLA", async () => {
  const names = ["Oak", "Beech", "Silver birch", "Stone pine", "Scots pine", "Douglas fir", "Weeping willow", "Canary date palm"];
  const { species, trees: baseTrees } = buildForest(names, 11000, 4);
  const sampleFoot = {
    version: 1 as const,
    stems: [
      {
        x: 0,
        z: 0,
        radius: 0.25,
        leanX: 0,
        leanZ: 0,
        bendX: 0,
        bendZ: 0,
        top: 1.2,
        taper: 0.15,
        flare: 0.3,
        flareHeight: 0.45,
        hollow: 0.02,
        ridges: [{ angle: 0.5, out: 0.08, width: 0.4, height: 0.9 }],
      },
    ],
  };
  const trees = baseTrees.map((t, i) =>
    i % 17 === 0 ? { ...t, foot: sampleFoot } : i % 11 === 0 ? { ...t, stump: 0.14 } : t,
  );
  const opts: TreesOptions = {
    species,
    trees,
    variants: { mostShapes: 4 },
    growthModel: "cambium",
    look: "stylized",
  };
  const bytes = packCookedTrees(cookTrees(opts));

  // Warm V8 JIT on one tiny call so one-time compilation is not billed to forest load timing, then clear caches.
  const tinyOpts: TreesOptions = { species: [species[0]], trees: [{ x: 0, y: 0, z: 0, species: 0 }], growthModel: "cambium", look: "stylized" };
  createTrees({ ...tinyOpts, cooked: unpackCookedTrees(packCookedTrees(cookTrees(tinyOpts))) }).dispose();
  clearTreeCaches();

  const savedWarn = console.warn;
  const savedFetch = globalThis.fetch;
  console.warn = () => {};
  globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
  let loaded: ReturnType<typeof createTrees> | null = null;
  try {
    const t0 = performance.now();
    const unpacked = unpackCookedTrees(bytes);
    loaded = createTrees({ ...opts, cooked: unpacked });
    const coldMs = performance.now() - t0;

    assert.ok(coldMs < 40, `Expected cold 11k-tree CTR1 load < 40 ms, got ${coldMs.toFixed(2)} ms`);
    loaded.bakeShade({ x0: -20, z0: -20, width: 200, depth: 200, cell: 2 });
    const shadeImg = loaded.shadeTexture.image as { data: Uint8Array };
    assert.ok(shadeImg.data.some((v) => v < 255), "bakeShade from pre-packed treeData should cast shadows");
    const palmIdx = loaded.plan.variants.findIndex((v) => species[v.species].name === "Canary date palm");
    assert.ok(palmIdx >= 0);
    assert.ok((loaded.grown[palmIdx].palm?.fronds.length ?? 0) > 0, "lazy palm.fronds should decode cleanly on demand");
    assert.equal(loaded.feet.length, 11000, "lazy .feet getter should resolve cleanly on demand");
    await loaded.ready;
  } finally {
    loaded?.dispose();
    globalThis.fetch = savedFetch;
    console.warn = savedWarn;
  }
});
