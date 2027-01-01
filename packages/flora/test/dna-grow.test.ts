// Developmental `FloraDna` codec, Mendelian/continuous breeding, Euler cantilever
// biomechanics, variant-pool curation, and `createFlora({ variantPools })` WGSL tests.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float, vec3 } from "three/tsl";
import {
  ALL_FLORA_SPECIES,
  FLORA_ECOPHENES,
  FLORA_LOCUS_NAMES,
  FLORA_SPECIES,
  breedFloraCohort,
  checkFloraSpecies,
  createFlora,
  createFloraStandIn,
  crossoverFloraDna,
  decodeFloraDna,
  encodeFloraDna,
  evalCircinateCrozierCurve,
  floraDnaToSpecies,
  floraPoolFromRecipe,
  growFloraPool,
  growFloraPoolAsync,
  mutateFloraDna,
  packFlora,
  parseFloraPoolRecipe,
  pickFloraVariants,
  solveCantileverAxis,
  speciesToFloraDna,
} from "../src/index.ts";
import { FLORA_PASSES } from "../src/engine.ts";

function makeMockRenderer() {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer() as THREE.WebGPURenderer & Record<string, unknown>;
  renderer._initialized = true;
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
  const backend = renderer.backend as unknown as Record<string, unknown>;
  backend.renderer = renderer;
  backend.isWebGPUBackend = true;
  backend.hasFeature = () => false;
  backend.isStandardDerivatives = () => true;
  backend.getMaxAnisotropy = () => 1;
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
  return renderer;
}

function computeWgsl(node: THREE.Node, renderer: THREE.WebGPURenderer): string {
  const b = new THREE.WGSLNodeBuilder(null as unknown as THREE.Object3D, renderer) as unknown as {
    compute: THREE.Node;
    computeShader: string;
    build(): void;
  };
  b.compute = node;
  b.build();
  return b.computeShader;
}

function meshWgsl(group: THREE.Group, renderer: THREE.WebGPURenderer): Map<string, { vert: string; frag: string; vStor: number; fStor: number }> {
  const scene = new THREE.Scene();
  scene.add(group);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  const out = new Map<string, { vert: string; frag: string; vStor: number; fStor: number }>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      fragmentShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    out.set(mesh.name, {
      vert: b.vertexShader,
      frag: b.fragmentShader,
      vStor: (b.vertexShader.match(/var<storage/g) || []).length,
      fStor: (b.fragmentShader.match(/var<storage/g) || []).length,
    });
  }
  return out;
}

test("FloraDna encodes and decodes FDNA1- strings with checksum verification across all 28 species", () => {
  for (const sp of ALL_FLORA_SPECIES) {
    const dna = speciesToFloraDna(sp);
    const code = encodeFloraDna(dna);
    assert.ok(code.startsWith("FDNA1-"), `${sp.id} FDNA1 prefix`);
    const decoded = decodeFloraDna(code);
    assert.equal(decoded.archetype, dna.archetype, `${sp.id} archetype`);
    assert.equal(decoded.season, dna.season, `${sp.id} season`);
    assert.equal(decoded.reproductive.inflorescence, dna.reproductive.inflorescence, `${sp.id} inflorescence`);
    assert.equal(decoded.mechanics.forkOrder, dna.mechanics.forkOrder, `${sp.id} forkOrder`);
    assert.equal(decoded.phyllotaxis.organCount, dna.phyllotaxis.organCount, `${sp.id} organCount`);
    assert.equal(decoded.phyllotaxis.clumpMounds, dna.phyllotaxis.clumpMounds, `${sp.id} clumpMounds`);
    assert.equal(decoded.reproductive.scapeCount, dna.reproductive.scapeCount, `${sp.id} scapeCount`);
    assert.equal(decoded.reproductive.flowersPerScape, dna.reproductive.flowersPerScape, `${sp.id} flowersPerScape`);
    assert.ok(Math.abs(decoded.height - dna.height) / dna.height < 0.005, `${sp.id} height precision`);
    assert.ok(Math.abs(decoded.radius - dna.radius) / dna.radius < 0.005, `${sp.id} radius precision`);

    const proj = floraDnaToSpecies(decoded, `${sp.id}-proj`);
    assert.equal(checkFloraSpecies(proj), null, `${sp.id} projected species validates`);
  }

  const sampleCode = encodeFloraDna(speciesToFloraDna(FLORA_SPECIES.ladyFern));
  const mid = sampleCode.length - 4;
  const tampered = sampleCode.slice(0, mid) + (sampleCode[mid] === "A" ? "B" : "A") + sampleCode.slice(mid + 1);
  assert.throws(() => decodeFloraDna(tampered), /checksum mismatch/);
  assert.throws(() => decodeFloraDna("DNA1-bad"), /FDNA1-/);
});

test("mutateFloraDna, crossoverFloraDna, and breedFloraCohort respect locus locks and produce valid presets", () => {
  const fern = speciesToFloraDna(FLORA_SPECIES.ladyFern);
  const royal = speciesToFloraDna(FLORA_SPECIES.royalFern);
  const lockedLoci = ["mechanics", "reproductive"] as const;

  const mut = mutateFloraDna(fern, 0.35, 19, lockedLoci);
  assert.deepEqual(mut.mechanics, fern.mechanics, "locked mechanics unchanged under mutation");
  assert.deepEqual(mut.reproductive, fern.reproductive, "locked reproductive unchanged under mutation");
  assert.equal(mut.generation, fern.generation + 1);

  const cross = crossoverFloraDna(fern, royal, 23, ["lamina"]);
  assert.deepEqual(cross.lamina, fern.lamina, "locked lamina preserved from maternal parent");

  const cohort = breedFloraCohort([fern, royal], { count: 6, mutationRate: 0.25, seed: 42, locks: ["phyllotaxis"] });
  assert.equal(cohort.length, 6);
  for (let i = 0; i < cohort.length; i++) {
    assert.deepEqual(cohort[i].phyllotaxis, fern.phyllotaxis, `cohort ${i} keeps locked phyllotaxis`);
    const sp = floraDnaToSpecies(cohort[i], `fern-f1-${i}`);
    assert.equal(checkFloraSpecies(sp), null, `cohort ${i} projects to valid FloraSpecies`);
  }
  assert.equal(FLORA_LOCUS_NAMES.length, 5);
});

test("solveCantileverAxis obeys Euler-Bernoulli droop, flexural stiffness, and phototropic lean", () => {
  const stiff = solveCantileverAxis({
    length: 1.0,
    segs: 12,
    launchElevationDeg: 65,
    azimuthRad: 0,
    youngsModulus: 0.85,
    specificLoad: 0.35,
  });
  const heavy = solveCantileverAxis({
    length: 1.0,
    segs: 12,
    launchElevationDeg: 65,
    azimuthRad: 0,
    youngsModulus: 0.85,
    specificLoad: 0.85,
  });
  const flexible = solveCantileverAxis({
    length: 1.0,
    segs: 12,
    launchElevationDeg: 65,
    azimuthRad: 0,
    youngsModulus: 0.22,
    specificLoad: 0.35,
  });
  const tipY = (res: ReturnType<typeof solveCantileverAxis>) => res.points[res.points.length - 2];
  assert.ok(tipY(heavy) < tipY(stiff), "higher specificLoad bends tip further down");
  assert.ok(tipY(flexible) < tipY(stiff), "lower youngsModulus bends tip further down");

  const noLight = solveCantileverAxis({
    length: 1.0,
    segs: 12,
    launchElevationDeg: 55,
    azimuthRad: Math.PI * 0.5,
    youngsModulus: 0.5,
    specificLoad: 0.4,
    lightDir: [1, 0],
    lightSeeking: 0,
  });
  const towardLight = solveCantileverAxis({
    length: 1.0,
    segs: 12,
    launchElevationDeg: 55,
    azimuthRad: Math.PI * 0.5,
    youngsModulus: 0.5,
    specificLoad: 0.4,
    lightDir: [1, 0],
    lightSeeking: 0.9,
  });
  assert.ok(
    towardLight.points[towardLight.points.length - 3] > noLight.points[noLight.points.length - 3] + 0.02,
    "positive lightSeeking pulls organ tip toward lightDir",
  );
});

test("growFloraPool builds valid distinct variants across all 7 archetypes and round-trips curated recipes", () => {
  const sampleSpecies = [
    FLORA_SPECIES.ladyFern,
    FLORA_SPECIES.bracken,
    FLORA_SPECIES.hartstongueFern,
    FLORA_SPECIES.cottonGrassTussock,
    FLORA_SPECIES.foxglove,
    FLORA_SPECIES.bluebell,
    FLORA_SPECIES.heather,
    FLORA_SPECIES.cistusScrub,
    FLORA_SPECIES.flyAgaric,
    FLORA_SPECIES.turkeyTail,
    FLORA_SPECIES.nurseLog,
    FLORA_SPECIES.climbingIvy,
  ];

  for (const sp of sampleSpecies) {
    const pool = growFloraPool(sp, { count: 4, seed: 13, spread: 0.24 });
    assert.equal(pool.variants.length, 4);
    for (let vi = 0; vi < pool.variants.length; vi++) {
      const v = pool.variants[vi];
      assert.equal(v.ecophene, FLORA_ECOPHENES[vi % FLORA_ECOPHENES.length]);
      assert.ok(v.metrics.triangleCount > 0 && v.metrics.lodTriangleCount > 0);
      assert.ok(v.metrics.lodTriangleCount < v.metrics.triangleCount * 0.45, `${sp.id}[${vi}] tier1 < 0.45 * tier0`);

      for (const geo of [v.tier0, v.tier1]) {
        const pos = geo.getAttribute("position");
        const norm = geo.getAttribute("normal");
        const piv = geo.getAttribute("aFloraPivot");
        const skin = geo.getAttribute("aFloraSkin");
        const idx = geo.getIndex()!;
        assert.ok(pos.count < 65536, `${sp.id} uint16 range`);
        for (let i = 0; i < pos.count; i++) {
          assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
          const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
          assert.ok(Math.abs(nLen - 1) < 1e-4, `${sp.id} unit normal`);
          assert.ok(Number.isFinite(piv.getX(i)) && Number.isFinite(piv.getY(i)) && Number.isFinite(piv.getZ(i)));
          assert.ok(skin.getY(i) >= 0 && skin.getY(i) <= 1 && skin.getZ(i) >= 0 && skin.getZ(i) <= 1);
        }
        for (let i = 0; i < idx.count; i++) {
          const idv = idx.getX(i);
          assert.ok(idv >= 0 && idv < pos.count, `${sp.id} index bounds`);
        }
      }
    }

    // Slot 0 vs slot 2 differ structurally.
    const p0 = pool.variants[0].tier0.getAttribute("position").array as Float32Array;
    const p2 = pool.variants[2].tier0.getAttribute("position").array as Float32Array;
    let diff = 0;
    for (let k = 0; k < Math.min(p0.length, p2.length); k++) diff += Math.abs(p0[k] - p2[k]);
    assert.ok(diff > 0.25 || p0.length !== p2.length, `${sp.id} pool variants differ`);

    const picked = pickFloraVariants(pool, [0, 3]);
    assert.equal(picked.variants.length, 2);
    const json = JSON.parse(JSON.stringify(picked.toRecipe()));
    const parsed = parseFloraPoolRecipe(json);
    assert.equal(parsed.error, null);
    const rehydrated = floraPoolFromRecipe(parsed.recipe!);
    assert.equal(rehydrated.variants.length, 2);
    assert.equal(rehydrated.variants[0].code, picked.variants[0].code);
    assert.equal(rehydrated.variants[1].metrics.triangleCount, picked.variants[1].metrics.triangleCount);

    rehydrated.dispose();
    picked.dispose();
    pool.dispose();
  }
});

test("pickFloraVariants clones geometries by default so picked.dispose() never invalidates pool", () => {
  const pool = growFloraPool(FLORA_SPECIES.ladyFern, { count: 4, seed: 11 });
  let pool0Disposed = 0;
  pool.variants[0].tier0.addEventListener("dispose", () => { pool0Disposed++; });
  pool.variants[0].tier1.addEventListener("dispose", () => { pool0Disposed++; });

  const picked = pickFloraVariants(pool, [0, 2]);
  assert.notEqual(picked.variants[0].tier0, pool.variants[0].tier0);
  picked.dispose();
  assert.equal(pool0Disposed, 0, "disposing default picked set must not dispose pool geometries");

  let unpickedDisposed = 0;
  pool.variants[1].tier0.addEventListener("dispose", () => { unpickedDisposed++; });
  pool.variants[3].tier0.addEventListener("dispose", () => { unpickedDisposed++; });
  const transferred = pickFloraVariants(pool, [0, 2], { disposeUnpicked: true });
  assert.equal(unpickedDisposed, 2, "disposeUnpicked disposes unpicked pool geometries");
  assert.equal(pool0Disposed, 0, "picked geometries remain alive after disposeUnpicked");
  transferred.dispose();
});

test("createFlora supports curated variantPools (FloraVariantSet & FloraPoolRecipe) with identical stand-in WGSL", async () => {
  const renderer = makeMockRenderer();
  const fernPool = growFloraPool(FLORA_SPECIES.ladyFern, { count: 6, seed: 7 });
  const curatedFern = fernPool.pick([0, 2, 4]);
  const foxRecipe = growFloraPool(FLORA_SPECIES.foxglove, { count: 4, seed: 9 }).pick([1, 3]).toRecipe();

  const species = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.foxglove, { ...FLORA_SPECIES.flyAgaric, habit: undefined }];
  const instances = packFlora(
    [
      { x: 0, z: 0, species: 0, seed: 0 },
      { x: 1, z: 0, species: 0, seed: 2 },
      { x: 2, z: 0, species: 1, seed: 1 },
      { x: 3, z: 0, species: 2, seed: 0 },
    ],
    species,
  );

  const flora = createFlora({
    instances,
    species,
    variantPools: {
      ladyFern: curatedFern,
      foxglove: foxRecipe,
    },
    scans: false,
    world: { height: () => ({ height: float(0), normal: vec3(0, 1, 0) }) },
  });

  const passes = (flora as unknown as Record<symbol, () => Record<string, THREE.Node>>)[FLORA_PASSES]();
  const cullWgsl = computeWgsl(passes.cull, renderer);
  assert.ok(cullWgsl.length > 100);
  const rendered = meshWgsl(flora.object, renderer);
  assert.deepEqual([...rendered.keys()].sort(), ["flora-cutout", "flora-solid"]);
  for (const r of rendered.values()) assert.ok(r.vStor + r.fStor <= 8);

  const standIn = await createFloraStandIn({
    instances,
    species,
    variantPools: { ladyFern: curatedFern },
    scans: false,
    world: { height: () => ({ height: float(0), normal: vec3(0, 1, 0) }) },
  });
  const standRendered = meshWgsl(standIn.object, renderer);
  for (const name of ["flora-cutout", "flora-solid"]) {
    assert.equal(rendered.get(name)!.vert, standRendered.get(name)!.vert, `${name} vertex WGSL parity`);
    assert.equal(rendered.get(name)!.frag, standRendered.get(name)!.frag, `${name} fragment WGSL parity`);
  }

  flora.setInstances(instances, species);
  standIn.dispose();
  flora.dispose();
  curatedFern.dispose();
  fernPool.dispose();
});

test("growFloraPool emits botanical part kinds and valid metrics across all specialized forms", () => {
  const cases = [
    { species: FLORA_SPECIES.swordFern, expectedParts: [0, 7] },
    { species: FLORA_SPECIES.royalFern, expectedParts: [5, 6] },
    { species: FLORA_SPECIES.cottonGrassTussock, expectedParts: [1, 2, 3] },
    { species: FLORA_SPECIES.ramsons, expectedParts: [0, 1, 2] },
    { species: FLORA_SPECIES.cloudberry, expectedParts: [0, 1, 4] },
    { species: FLORA_SPECIES.bilberry, expectedParts: [0, 1, 3] },
    { species: FLORA_SPECIES.flyAgaric, expectedParts: [0, 1, 2, 3, 4] },
    { species: FLORA_SPECIES.boletus, expectedParts: [0, 1, 2] },
    { species: FLORA_SPECIES.inkcap, expectedParts: [0, 1, 2] },
    { species: FLORA_SPECIES.sulphurShelf, expectedParts: [0, 1] },
    { species: FLORA_SPECIES.tinderConk, expectedParts: [0, 1] },
  ];

  for (const { species, expectedParts } of cases) {
    const pool = growFloraPool(species, { count: 3, seed: 29, spread: 0.2 });
    assert.equal(pool.variants.length, 3);
    for (const variant of pool.variants) {
      assert.ok(variant.metrics.triangleCount > 0 && variant.metrics.lodTriangleCount > 0);
      assert.ok(variant.metrics.lodTriangleCount < variant.metrics.triangleCount * 0.45);
      const partAttr = variant.tier0.getAttribute("aFloraPart");
      assert.ok(partAttr, `${species.id} missing aFloraPart attribute`);
      const seenParts = new Set<number>();
      for (let i = 0; i < partAttr.count; i++) {
        seenParts.add(Math.round(partAttr.getX(i)));
      }
      for (const expected of expectedParts) {
        assert.ok(seenParts.has(expected), `${species.id} missing aFloraPart=${expected}, got ${[...seenParts]}`);
      }
    }
    pool.dispose();
  }
});

test("evalCircinateCrozierCurve uncoils smoothly from coiled fiddlehead to extended frond", () => {
  const coiled = evalCircinateCrozierCurve({
    length: 0.72,
    segs: 12,
    unfurl: 0,
    azimuthRad: 0.4,
    launchElevationDeg: 58,
  });
  const expanded = evalCircinateCrozierCurve({
    length: 0.72,
    segs: 12,
    unfurl: 1,
    azimuthRad: 0.4,
    launchElevationDeg: 58,
  });
  assert.equal(coiled.points.length, 13 * 3);
  assert.equal(expanded.tangents.length, 13 * 3);
  for (let i = 0; i <= 12; i++) {
    const tx = expanded.tangents[i * 3];
    const ty = expanded.tangents[i * 3 + 1];
    const tz = expanded.tangents[i * 3 + 2];
    assert.ok(Math.abs(Math.hypot(tx, ty, tz) - 1) < 1e-4, `tangent ${i} unit length`);
  }
  const coiledTipR = Math.hypot(coiled.points[12 * 3], coiled.points[12 * 3 + 2]);
  const expandedTipR = Math.hypot(expanded.points[12 * 3], expanded.points[12 * 3 + 2]);
  assert.ok(expandedTipR > coiledTipR + 0.12, "unfurl extends radial tip outward from coiled fiddlehead");
});

test("growFloraPoolAsync matches growFloraPool bit-for-bit, emits progress, and aborts cleanly", async () => {
  const syncPool = growFloraPool(FLORA_SPECIES.ladyFern, { count: 5, seed: 41, spread: 0.2 });
  const steps: number[] = [];
  const asyncPool = await growFloraPoolAsync(FLORA_SPECIES.ladyFern, {
    count: 5,
    seed: 41,
    spread: 0.2,
    batchSize: 2,
    onProgress: (done, total) => {
      assert.equal(total, 5);
      steps.push(done);
    },
  });
  assert.deepEqual(steps, [1, 2, 3, 4, 5]);
  for (let i = 0; i < 5; i++) {
    assert.equal(asyncPool.variants[i].code, syncPool.variants[i].code);
    assert.equal(asyncPool.variants[i].metrics.triangleCount, syncPool.variants[i].metrics.triangleCount);
    const pSync = syncPool.variants[i].tier0.getAttribute("position").array as Float32Array;
    const pAsync = asyncPool.variants[i].tier0.getAttribute("position").array as Float32Array;
    assert.deepEqual(pAsync, pSync);
  }
  syncPool.dispose();
  asyncPool.dispose();

  const ac = new AbortController();
  let abortedDone = 0;
  await assert.rejects(
    () =>
      growFloraPoolAsync(FLORA_SPECIES.foxglove, {
        count: 6,
        batchSize: 1,
        signal: ac.signal,
        onProgress: (done) => {
          abortedDone = done;
          if (done >= 2) ac.abort();
        },
      }),
    (err: unknown) => err instanceof Error && err.name === "AbortError",
  );
  assert.equal(abortedDone, 2);
});
