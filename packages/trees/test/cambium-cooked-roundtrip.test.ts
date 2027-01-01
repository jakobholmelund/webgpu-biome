import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three/webgpu";
import {
  ALL_SPECIES,
  CAMBIUM_ARCHETYPES,
  type TreeInstance,
  cambiumFootOf,
  clearTreeCaches,
  cookTrees,
  createCambiumGroup,
  createTrees,
  createTreesAsync,
  decodeCambiumDna,
  encodeCambiumDna,
  extractNearWoodTrianglesCpu,
  growCambiumTree,
  growSeasonalTree,
  packCookedTrees,
  simulateCambiumGrove,
  simulateCambiumTree,
  speciesToCambiumDna,
  unpackCookedTrees,
} from "../src/index.ts";
import { TIER_SHAPES, aloneAt, joinPieces, splitNearWoodPieces } from "../src/geometry.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { TreeArena } from "../src/cambium/simulate.ts";
import { type GrownVariant, runJob } from "../src/work.ts";

test("Worker runJob, joinPieces, and createTreesAsync support both cambium and seasonal growthModels", async () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const pine = ALL_SPECIES.find((s) => s.name === "Scots pine")!;
  const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
  const subset = [oak, pine, spruce];
  const oakSize = { height: oak.height, crownRadius: oak.crownRadius, crownBase: oak.crownBase, trunkRadius: oak.trunkRadius };

  // 1. runJob handles cambium and seasonal growthModel deterministically with full worker wood
  const cambiumJob = (await runJob({
    kind: "grow",
    args: { species: oak, size: oakSize, seed: 42, opts: {}, growthModel: "cambium" },
    lai: 4,
    wood: { v: 0, ownRoots: true },
    keep: false,
  })) as GrownVariant;
  assert.deepEqual(cambiumJob.grown, growCambiumTree(oak, oakSize, 42, undefined, {}));
  assert.ok(cambiumJob.wood && cambiumJob.wood.upper.index.length > 0 && cambiumJob.wood.footClose.index.length > 0);

  const seasonalJob = (await runJob({
    kind: "grow",
    args: { species: pine, size: { height: pine.height, crownRadius: pine.crownRadius, crownBase: pine.crownBase, trunkRadius: pine.trunkRadius }, seed: 42, opts: {}, growthModel: "seasonal" },
    lai: 3,
    wood: { v: 0, ownRoots: true },
    keep: false,
  })) as GrownVariant;
  assert.deepEqual(
    seasonalJob.grown,
    growSeasonalTree(pine, { height: pine.height, crownRadius: pine.crownRadius, crownBase: pine.crownBase, trunkRadius: pine.trunkRadius }, 42, undefined, {
      pineBuds: "competing",
      pineFoliage: "boughs",
    }),
  );
  assert.ok(seasonalJob.wood && seasonalJob.wood.upper.index.length > 0);

  // 2. joinPieces over per-variant worker builds matches single-pass splitNearWoodPieces for joinedForks trees
  const grownPair = [
    growCambiumTree(oak, oakSize, 42),
    growSeasonalTree(oak, oakSize, 7),
  ];
  const whole = splitNearWoodPieces(grownPair, TIER_SHAPES[0], true);
  const apart = grownPair.map((g, v) => splitNearWoodPieces(aloneAt(g, v), TIER_SHAPES[0], true));
  for (const part of ["upper", "footClose", "footFar"] as const) {
    const joined = joinPieces(apart.map((a) => a[part]));
    assert.deepEqual(joined.index, whole[part].index, `${part} index`);
    assert.deepEqual(joined.ranges, whole[part].ranges, `${part} ranges`);
    assert.deepEqual(joined.vertexNodes, whole[part].vertexNodes, `${part} vertexNodes`);
    for (const k of Object.keys(joined.attributes)) {
      assert.deepEqual(joined.attributes[k], whole[part].attributes[k], `${part} ${k}`);
    }
  }

  // 3. createTreesAsync matches synchronous createTrees for cambium and seasonal without touching Three in workers
  for (const model of ["cambium", "seasonal"] as const) {
    const placements: TreeInstance[] = [
      { x: 0, y: 0, z: 0, species: 0, seed: 42 },
      { x: 25, y: 0, z: 0, species: 1, seed: 42 },
      { x: 50, y: 0, z: 0, species: 2, seed: 42 },
    ];
    const syncTrees = createTrees({ trees: placements, species: subset, growthModel: model, ownRoots: false, scans: false });
    const asyncTrees = await createTreesAsync(
      { trees: placements, species: subset, growthModel: model, ownRoots: false, scans: false },
      { workers: false, cache: false },
    );
    try {
      assert.equal(asyncTrees.grown.length, syncTrees.grown.length);
      for (let v = 0; v < syncTrees.grown.length; v++) {
        assert.deepEqual(asyncTrees.grown[v], syncTrees.grown[v], `${model} variant ${v}`);
      }
      for (let i = 0; i < placements.length; i++) {
        const sMesh = extractNearWoodTrianglesCpu(syncTrees, i);
        const aMesh = extractNearWoodTrianglesCpu(asyncTrees, i);
        assert.deepEqual(aMesh.positions, sMesh.positions, `${model} near wood tree ${i}`);
        assert.deepEqual(aMesh.footWeights, sMesh.footWeights, `${model} footWeights tree ${i}`);
      }
    } finally {
      syncTrees.dispose();
      asyncTrees.dispose();
    }
  }
  clearTreeCaches();
});

test("Cambium real .ctrees round-trip preserves cambiumReal, zero footWeights, cambiumFootOf parity, and an 11,341-tree load", async () => {
  const heroNames = ["Oak", "Scots pine", "Weeping willow", "Silver birch"];
  const heroSpecies = heroNames.map((n) => ALL_SPECIES.find((s) => s.name === n)!);
  const smallTrees: TreeInstance[] = [];
  for (let i = 0; i < 12; i++) {
    const sIdx = i % heroSpecies.length;
    const sp = heroSpecies[sIdx];
    const scale = 0.85 + (i % 3) * 0.15;
    smallTrees.push({
      x: (i % 4) * 18,
      y: 0,
      z: Math.floor(i / 4) * 18,
      species: sIdx,
      seed: 200 + i,
      height: sp.height * scale,
      crownRadius: sp.crownRadius * scale,
      crownBase: sp.crownBase * scale,
      trunkRadius: sp.trunkRadius * scale,
    });
  }
  const smallOpts = {
    growthModel: "cambium" as const,
    look: "real" as const,
    species: heroSpecies,
    trees: smallTrees,
    variants: { mostShapes: 2, seed: 7 },
    scans: true as const,
  };
  const pack = cookTrees(smallOpts, { includeGeometry: true });
  const bytes = packCookedTrees(pack);
  const unpacked = unpackCookedTrees(bytes);

  assert.equal(unpacked.growthModel, "cambium");
  assert.ok(unpacked.geometry?.cambiumReal, "unpacked geometry includes cambiumReal");
  const cr = unpacked.geometry.cambiumReal!;
  const nv = unpacked.variants.length;
  assert.ok(cr.totalTwigs > 0, `totalTwigs=${cr.totalTwigs} > 0`);
  assert.ok(cr.volSun.length > 0, `volSun.length=${cr.volSun.length} > 0`);
  assert.ok(cr.volMeta.length > 0, `volMeta.length=${cr.volMeta.length} > 0`);
  assert.equal(cr.volBox.length, Math.max(1, nv) * 8);
  assert.equal(cr.varTwigs.length, Math.max(1, nv) * 4);

  for (let v = 0; v < nv; v++) {
    const pStub = { size: pack.variants[v].grown.size, yaw: 0.4, mirror: 1, leanX: 0, leanZ: 0 };
    const preFoot = cambiumFootOf(pack.variants[v].grown, pStub);
    const postFoot = cambiumFootOf(unpacked.variants[v].grown, pStub);
    assert.equal(postFoot.stems.length, preFoot.stems.length, `variant ${v} stem count matches`);
    for (let s = 0; s < preFoot.stems.length; s++) {
      assert.ok(Math.abs(postFoot.stems[s].radius - preFoot.stems[s].radius) <= 1e-4, `variant ${v} stem ${s} radius matches`);
      assert.ok(Math.abs(postFoot.stems[s].flare - preFoot.stems[s].flare) <= 1e-4, `variant ${v} stem ${s} flare matches`);
    }
  }

  const savedFetch = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
  try {
    const loaded = createTrees({ ...smallOpts, cooked: unpacked });
    try {
      for (let i = 0; i < smallTrees.length; i++) {
        const mesh = extractNearWoodTrianglesCpu(loaded, i);
        let maxFw = 0;
        for (let k = 0; k < mesh.footWeights.length; k++) {
          if (mesh.footWeights[k] > maxFw) maxFw = mesh.footWeights[k];
        }
        assert.equal(maxFw, 0, `cooked Cambium tree ${i} has zero prosthetic footWeights`);
      }
    } finally {
      loaded.dispose();
    }

    // Benchmark 11,341-placement cold load across 4 diverse woody species (`mostShapes: 2`).
    const courseSpecies = ["Oak", "Spruce", "Scots pine", "Silver birch"].map(
      (n) => ALL_SPECIES.find((s) => s.name === n)!,
    );
    const coursePlacements: TreeInstance[] = new Array(11341);
    for (let i = 0; i < 11341; i++) {
      const sIdx = i % courseSpecies.length;
      const sp = courseSpecies[sIdx];
      const u = ((i * 2654435761) >>> 0) / 4294967296;
      const scale = 0.78 + u * 0.44;
      coursePlacements[i] = {
        x: (i % 120) * 14 - 840,
        y: 0,
        z: Math.floor(i / 120) * 14 - 660,
        species: sIdx,
        height: sp.height * scale,
        crownRadius: sp.crownRadius * scale,
        crownBase: sp.crownBase * scale,
        trunkRadius: sp.trunkRadius * scale,
      };
    }
    const courseOpts = {
      growthModel: "cambium" as const,
      look: "real" as const,
      species: courseSpecies,
      trees: coursePlacements,
      variants: { mostShapes: 2, seed: 11 },
      scans: true as const,
    };
    const coursePack = cookTrees(courseOpts, { includeGeometry: true });
    const courseBytes = packCookedTrees(coursePack);

    clearTreeCaches();
    const loadedCourse = createTrees({ ...courseOpts, cooked: unpackCookedTrees(courseBytes) });
    assert.equal(loadedCourse.count, coursePlacements.length);
    loadedCourse.dispose();
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test("Compact .ctrees Cambium fallback regrows native twigs for look='real' instead of rendering bare skeletons", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const compactOpts = {
    growthModel: "cambium" as const,
    look: "stylized" as const,
    species: [oak],
    trees: [{ x: 0, y: 0, z: 0, species: 0, seed: 31 }],
    variants: { mostShapes: 1 },
  };
  const compactPack = unpackCookedTrees(packCookedTrees(cookTrees(compactOpts, { includeGeometry: false })));
  assert.equal(compactPack.variants[0].grown.cambium?.twigs.count, 0, "compact pack strips cambium twigs");

  const loaded = createTrees({
    ...compactOpts,
    look: "real",
    scans: false,
    cooked: compactPack,
  });
  try {
    assert.notEqual(loaded.grown[0], compactPack.variants[0].grown, "must reject twigless Cambium entry in look='real'");
    assert.ok((loaded.grown[0].cambium?.twigs.count ?? 0) > 0, "regrown Cambium variant has native twigs");
    const twigMeshes = loaded.object.children.filter((c) => c.name.startsWith("cambium-twig") || c.name.startsWith("trees-cambium-twig"));
    assert.ok(twigMeshes.length > 0, "Cambium twig meshes are present");
  } finally {
    loaded.dispose();
  }
});

test("simulateCambiumGrove enforces maxNodes cap cleanly on dense scaffold species", () => {
  const oakDna = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Oak")!);
  const denseDna = {
    ...oakDna,
    matureHeight: 45,
    matureYears: 38,
    scaffoldPlanForks: 84,
    scaffoldPlanBoughs: 10,
    scaffoldSideBranching: 1,
    fineBranching: 1,
  };
  // Verify TreeArena.addNode refuses writes past maxNodes.
  const tinyArena = new TreeArena(denseDna, 11, [0, 0, 0], 10, 8);
  while (tinyArena.count < tinyArena.maxNodes) {
    const idx = tinyArena.addNode(0, tinyArena.count * 0.2, 0, Math.max(0, tinyArena.count - 1), 0, true, 1, [0, 1, 0], 0.2, 0.01);
    assert.ok(idx >= 0);
  }
  assert.equal(tinyArena.addNode(0, 2, 0, 0, 0, true, 1, [0, 1, 0], 0.2, 0.01), -1);
  assert.equal(tinyArena.count, 8);

  // Verify planScaffold side-branching honors maxNodes budget.
  const cappedNodes = planScaffold(denseDna, 101, 0, 0, 0, 4600);
  assert.ok(cappedNodes.length <= 4600 + 8, `planScaffold capped near maxNodes (got ${cappedNodes.length})`);

  const grove = simulateCambiumGrove(
    [
      { dna: denseDna, seed: 101, x: 0, z: 0 },
      { dna: denseDna, seed: 202, x: 10, z: 0 },
    ],
    { computeShadows: false },
  );
  assert.equal(grove.length, 2);
  for (const [idx, tree] of grove.entries()) {
    assert.ok(tree.skeleton.count > 10, `grove[${idx}] grew skeleton (count=${tree.skeleton.count})`);
    for (let i = 0; i < tree.skeleton.count; i++) {
      assert.ok(Number.isFinite(tree.skeleton.x[i]) && Number.isFinite(tree.skeleton.y[i]) && Number.isFinite(tree.skeleton.z[i]));
      assert.ok(tree.skeleton.radius[i] > 0 && Number.isFinite(tree.skeleton.radius[i]));
      const p = tree.skeleton.parent[i];
      if (p >= 0) assert.ok(p < i, `grove[${idx}] node ${i} parent ${p} < ${i}`);
    }
  }
});

test("Palm encodeCambiumDna -> decodeCambiumDna round-trip preserves isMonocotPalm and latin", () => {
  const palm = ALL_SPECIES.find((s) => s.name === "Canary date palm")!;
  const dna = speciesToCambiumDna(palm);
  assert.equal(dna.isMonocotPalm, true);
  assert.equal(dna.latin, palm.latin);

  const encoded = encodeCambiumDna(dna);
  const decoded = decodeCambiumDna(encoded);
  assert.equal(decoded.isMonocotPalm, true);
  assert.equal(decoded.latin, palm.latin);

  // Broadleaves without isMonocotPalm keep it undefined.
  const oakDna = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Oak")!);
  const decodedOak = decodeCambiumDna(encodeCambiumDna(oakDna));
  assert.equal(decodedOak.isMonocotPalm, undefined);
  assert.equal(decodedOak.latin, ALL_SPECIES.find((s) => s.name === "Oak")!.latin);
});

test("cambium/render.ts createCambiumGroup dispose() releases all StorageBufferAttributes and InstancedMeshes", () => {
  const oakDna = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Oak")!);
  const tree = simulateCambiumTree(oakDna, 77, { years: 16, computeShadows: false });

  const disposedAttrs = new Set<THREE.StorageBufferAttribute>();
  const disposedInstanced = new Set<THREE.InstancedMesh>();
  const origAttrDispose = THREE.StorageBufferAttribute.prototype.dispose;
  const origInstDispose = THREE.InstancedMesh.prototype.dispose;
  THREE.StorageBufferAttribute.prototype.dispose = function (this: THREE.StorageBufferAttribute) {
    disposedAttrs.add(this);
    return origAttrDispose.call(this);
  };
  THREE.InstancedMesh.prototype.dispose = function (this: THREE.InstancedMesh) {
    disposedInstanced.add(this);
    return origInstDispose.call(this);
  };

  try {
    const handle = createCambiumGroup(tree, { useScannedBark: false, useScannedLeaves: false, groundShadow: false });
    const instMeshes = handle.group.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh);
    assert.ok(instMeshes.length > 0, "createCambiumGroup creates InstancedMesh twig buckets");
    handle.dispose();
    for (const m of instMeshes) {
      assert.ok(disposedInstanced.has(m), `InstancedMesh ${m.name} disposed`);
    }
    assert.ok(disposedAttrs.size >= instMeshes.length * 6, `disposed ${disposedAttrs.size} StorageBufferAttributes (expected >= ${instMeshes.length * 6})`);
  } finally {
    THREE.StorageBufferAttribute.prototype.dispose = origAttrDispose;
    THREE.InstancedMesh.prototype.dispose = origInstDispose;
  }
});

test("encodeCambiumDna/decodeCambiumDna round-trips across all species, every tier boundary, and legacy lengths", () => {
  const decodeRawPayload = (code: string) => {
    const b64 = code.slice(6).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length - 6 + 3) % 4);
    return JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as { g: number[] };
  };
  const encodeRawPayload = (payload: Record<string, unknown>) => {
    const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `CDNA1-${b64}`;
  };

  for (const sp of ALL_SPECIES) {
    const dna = speciesToCambiumDna(sp);
    const encoded1 = encodeCambiumDna(dna);
    const decoded = decodeCambiumDna(encoded1);
    const encoded2 = encodeCambiumDna(decoded);
    assert.equal(encoded2, encoded1, `${sp.name}: encode(decode(encode(dna))) is bit-identical`);
    assert.equal(decoded.isMonocotPalm, sp.architecture === "palm" ? true : undefined, `${sp.name}: palm flag`);

    if (sp.dna) {
      const spDecoded = decodeCambiumDna(sp.dna);
      assert.equal(encodeCambiumDna(spDecoded), sp.dna, `${sp.name}: stored sp.dna round-trips canonically`);
    }
  }

  // Every tier-end boundary length across all 102 genes and legacy decoder lengths round-trip cleanly.
  const tierEnds = [
    49, 51, 52, 53, 55, 56, 57, 58, 60, 61, 62, 63, 64, 66, 67, 68, 69, 71, 73, 75,
    79, 83, 87, 91, 95, 97, 98, 100, 101, 102,
  ];
  const legacyLengths = [31, 37, 41, 47];
  const baseCode = encodeCambiumDna(CAMBIUM_ARCHETYPES[0]);
  const basePayload = JSON.parse(
    Buffer.from(baseCode.slice(6).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((baseCode.length - 6 + 3) % 4), "base64").toString("utf8"),
  ) as Record<string, unknown> & { g: number[] };
  assert.equal(basePayload.g.length, 49);

  const nonZeroExtensionValues = new Array(102 - 49).fill(0.25);
  // Set integer / bounded genes to valid non-zero values inside their clampDna bounds.
  nonZeroExtensionValues[49 - 49] = 0.05; // scaffoldSpacing [0, 0.10]
  nonZeroExtensionValues[50 - 49] = 0.35; // clearStemFraction [0, 0.70]
  nonZeroExtensionValues[53 - 49] = 0.12; // scaffoldForkRun [0, 0.24]
  nonZeroExtensionValues[54 - 49] = 0.72; // scaffoldDaughterRatio [0, 0.96]
  nonZeroExtensionValues[58 - 49] = 24;   // scaffoldPlanForks [0, 84]
  nonZeroExtensionValues[59 - 49] = 5;    // scaffoldPlanBoughs [2, 10]
  nonZeroExtensionValues[63 - 49] = 12.5; // scaffoldCrownLimit [0.8, 60]
  nonZeroExtensionValues[64 - 49] = 0.08; // stemDiameterRatio [0, 0.18]
  nonZeroExtensionValues[75 - 49] = 14.5; // leaderReleaseHeight [0, 60]
  const fullGenes = [...basePayload.g, ...nonZeroExtensionValues];

  for (const len of legacyLengths) {
    const legacyCode = encodeRawPayload({ ...basePayload, g: fullGenes.slice(0, len) });
    const decoded = decodeCambiumDna(legacyCode);
    assert.equal(decodeRawPayload(encodeCambiumDna(decoded)).g.length, 49, `legacy length ${len} normalizes to core tier 49`);
  }

  for (const len of tierEnds) {
    const tierGenes = fullGenes.map((v, i) => (i < len ? v : 0));
    const tierCode = encodeRawPayload({ ...basePayload, g: tierGenes.slice(0, len) });
    const decoded = decodeCambiumDna(tierCode);
    const reencoded = encodeCambiumDna(decoded);
    assert.equal(decodeRawPayload(reencoded).g.length, len, `tier boundary ${len} preserves length`);
    assert.equal(reencoded, tierCode, `tier boundary ${len} round-trips bit-identically`);
  }

  // Edge cases across early and late extension genes.
  const base = CAMBIUM_ARCHETYPES[0];
  const crookOnly = encodeCambiumDna({ ...base, woodCrook: 0.45, stemDiameterRatio: 0 });
  assert.equal(decodeRawPayload(crookOnly).g.length, 66);
  assert.equal(decodeCambiumDna(crookOnly).stemDiameterRatio, 0);
  assert.equal(decodeCambiumDna(crookOnly).woodCrook, 0.45);

  const crownLimitOnly = encodeCambiumDna({ ...base, scaffoldCrownLimit: 14 });
  assert.equal(decodeRawPayload(crownLimitOnly).g.length, 64);
  assert.equal(decodeCambiumDna(crownLimitOnly).scaffoldCrownLimit, 14);

  const stemNonZero = encodeCambiumDna({ ...base, scaffoldSpacing: 0.04, clearStemFraction: 0 });
  assert.equal(decodeRawPayload(stemNonZero).g.length, 51);
  const stemZero = encodeCambiumDna({ ...base, scaffoldSpacing: 0, clearStemFraction: 0 });
  assert.equal(decodeRawPayload(stemZero).g.length, 49);

  const lateMemory = encodeCambiumDna({ ...base, growthMemory: 0.55 });
  assert.equal(decodeRawPayload(lateMemory).g.length, 102);
  assert.equal(decodeCambiumDna(lateMemory).growthMemory, 0.55);
  const supportOnly = encodeCambiumDna({ ...base, supportTaper: 0.4, growthMemory: 0 });
  assert.equal(decodeRawPayload(supportOnly).g.length, 101);
  assert.equal(decodeCambiumDna(supportOnly).supportTaper, 0.4);
});
