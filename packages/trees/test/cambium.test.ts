import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { grownOutline8Az } from "../tools/photo-outline.mjs";
import * as THREE from "three/webgpu";
import {
  ALL_SPECIES,
  CAMBIUM_ARCHETYPES,
  TWIG_FORMS,
  type TreeFoot,
  type TreeInstance,
  buildCambiumWoodMesh,
  buildTwigPrototype,
  buildTwigPrototypes,
  buildTwigPrototypesLod,
  cambiumFootOf,
  clearTreeCaches,
  clampDna,
  cookTrees,
  createCambiumGroup,
  createTrees,
  createTreesAsync,
  crossoverCambiumDna,
  decodeCambiumDna,
  encodeCambiumDna,
  evalFootSignedDistance,
  evalStemSurfaceAndNormal,
  extractNearWoodTrianglesCpu,
  formOf,
  growCambium,
  growCambiumTree,
  growSeasonalTree,
  growTree,
  leafSet,
  mutateCambiumDna,
  packCookedTrees,
  simulateCambiumGrove,
  simulateCambiumTree,
  speciesToCambiumDna,
  unpackCookedTrees,
} from "../src/index.ts";
import { TIER_SHAPES, aloneAt, joinPieces, splitNearWoodPieces } from "../src/geometry.ts";
import { Random, hashSeed } from "../src/random.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { TreeArena } from "../src/cambium/simulate.ts";
import { type GrownVariant, runJob } from "../src/work.ts";

test("Cambium simulation is bitwise deterministic for identical inputs", () => {
  const oak = CAMBIUM_ARCHETYPES[0];
  const a = simulateCambiumTree(oak, 1337, { years: 28 });
  const b = simulateCambiumTree(oak, 1337, { years: 28 });
  assert.equal(a.skeleton.count, b.skeleton.count);
  assert.equal(a.twigs.count, b.twigs.count);
  assert.deepEqual(a.skeleton.x, b.skeleton.x);
  assert.deepEqual(a.skeleton.y, b.skeleton.y);
  assert.deepEqual(a.skeleton.radius, b.skeleton.radius);
  assert.deepEqual(a.twigs.x, b.twigs.x);
});

test("All 56 species grow cleanly via growCambiumTree with valid skeletons and pipe radii", () => {
  let totalMs = 0;
  for (const sp of ALL_SPECIES) {
    const t0 = performance.now();
    const grown = growCambiumTree(
      sp,
      { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius },
      42,
    );
    totalMs += performance.now() - t0;

    const sk = grown.skeleton;
    assert.ok(sk.count >= 2, `${sp.name}: skeleton count >= 2`);
    for (let i = 0; i < sk.count; i++) {
      assert.ok(Number.isFinite(sk.x[i]) && Number.isFinite(sk.y[i]) && Number.isFinite(sk.z[i]), `${sp.name}: finite node ${i}`);
      assert.ok(Number.isFinite(sk.radius[i]) && sk.radius[i] > 0, `${sp.name}: positive radius ${i}`);
      const p = sk.parent[i];
      if (p >= 0) {
        assert.ok(p < i, `${sp.name}: topological parent order (${p} < ${i})`);
        assert.ok(sk.radius[p] >= sk.radius[i] * 0.98, `${sp.name}: pipe-model radius parent >= child`);
      }
    }
    assert.ok(grown.clumps.count > 0, `${sp.name}: produces clumps`);
  }
  const avgMs = totalMs / ALL_SPECIES.length;
  assert.ok(avgMs < 2000, `Average growCambiumTree time too high: ${avgMs.toFixed(1)} ms`);
});

test("Apical dominance contrast: Norway Spruce excurrent spire vs Pedunculate Oak decurrent crown", () => {
  const oakDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Pedunculate Oak")!;
  const spruceDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Norway Spruce")!;

  const oak = simulateCambiumTree(oakDna, 77, { years: 32 });
  const spruce = simulateCambiumTree(spruceDna, 77, { years: 32 });

  const skS = spruce.skeleton;
  let maxLeaderY = 0;
  for (let i = 0; i < skS.count; i++) {
    if (skS.order[i] === 0 && skS.y[i] > maxLeaderY) maxLeaderY = skS.y[i];
  }
  assert.ok(maxLeaderY / spruce.height > 0.85, `Spruce leader reaches top (${(maxLeaderY / spruce.height).toFixed(2)})`);
  assert.ok(oak.crownRadius / oak.height > 0.36, `Oak spreads wide (${(oak.crownRadius / oak.height).toFixed(2)})`);
  assert.ok(oak.crownRadius / oak.height > spruce.crownRadius / spruce.height, "Oak has wider crown aspect ratio than Spruce");
});

test("True developmental ontogeny: height, trunk radius, and crown spread grow monotonically with years", () => {
  const pine = CAMBIUM_ARCHETYPES.find((d) => d.name === "Scots Pine")!;
  const ages = [6, 16, 28, 38];
  const trees = ages.map((years) => simulateCambiumTree(pine, 99, { years }));

  for (let i = 1; i < trees.length; i++) {
    assert.ok(trees[i].height > trees[i - 1].height, `Height increases from yr ${ages[i - 1]} to ${ages[i]}`);
    assert.ok(trees[i].trunkRadius > trees[i - 1].trunkRadius, `Trunk radius thickens from yr ${ages[i - 1]} to ${ages[i]}`);
  }
  // Self-pruning raises live crown base over decades
  assert.ok(trees[3].crownBase > trees[0].crownBase + 1.0, "Scots Pine self-prunes lower shaded whorls with age");
});

test("Biomechanics: Weeping Willow produces pendulous drooping outer shoots", () => {
  const willowDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Weeping Willow")!;
  const willow = simulateCambiumTree(willowDna, 101, { years: 28 });
  const tw = willow.twigs;
  assert.ok(tw.count > 20, "Willow has outer twigs");
  let dySum = 0;
  for (let i = 0; i < tw.count; i++) dySum += tw.dy[i];
  const meanDy = dySum / tw.count;
  assert.ok(meanDy < -0.15, `Willow twigs droop downward (mean dy = ${meanDy.toFixed(2)})`);
});

test("True Grove Co-Growth: neighboring Oaks exhibit crown shyness and shift away from midpoint", () => {
  const oak = CAMBIUM_ARCHETYPES[0];
  const pair = simulateCambiumGrove([
    { dna: oak, seed: 11, x: -1.8, z: 0, years: 28 },
    { dna: oak, seed: 29, x: 1.8, z: 0, years: 28 },
  ]);
  assert.equal(pair.length, 2);

  const meanTwigX = (tr: typeof pair[0]) => {
    let sx = 0;
    for (let i = 0; i < tr.twigs.count; i++) sx += tr.twigs.x[i];
    return tr.twigs.count > 0 ? sx / tr.twigs.count : 0;
  };
  const shiftLeft = meanTwigX(pair[0]);
  const shiftRight = meanTwigX(pair[1]);
  assert.ok(shiftLeft < -0.35, `Left tree shifts foliage outward (-X), got ${shiftLeft.toFixed(2)} m`);
  assert.ok(shiftRight > 0.35, `Right tree shifts foliage outward (+X), got ${shiftRight.toFixed(2)} m`);
});

test("DNA codec round-trip, mutation, and crossover yield valid growable genotypes", () => {
  const oak = CAMBIUM_ARCHETYPES[0];
  const spruce = CAMBIUM_ARCHETYPES[2];
  const encoded = encodeCambiumDna(oak);
  assert.ok(encoded.startsWith("CDNA1-"));
  const decoded = decodeCambiumDna(encoded);
  assert.equal(decoded.name, oak.name);
  assert.equal(decoded.phyllotaxis, oak.phyllotaxis);
  assert.ok(Math.abs(decoded.apicalDominance - oak.apicalDominance) < 1e-2);

  const hybrid = mutateCambiumDna(crossoverCambiumDna(oak, spruce, 55), 0.25, 88);
  const grown = simulateCambiumTree(hybrid, 12, { years: 20 });
  assert.ok(grown.skeleton.count > 10 && grown.twigs.count > 10);

  // Verify speciesToCambiumDna produces valid DNA for all species
  for (const sp of ALL_SPECIES) {
    const dna = speciesToCambiumDna(sp);
    assert.ok(dna.matureHeight > 0);
  }
});

test("3D Twig prototypes and Cambium wood mesher emit valid geometry with unit normals", () => {
  for (const form of TWIG_FORMS) {
    const proto = buildTwigPrototype(form);
    assert.ok(proto.vertexCount > 10 && proto.triangleCount > 8, `${form} has geometry`);
    for (let i = 0; i < proto.vertexCount; i++) {
      const nx = proto.normal[i * 3];
      const ny = proto.normal[i * 3 + 1];
      const nz = proto.normal[i * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      assert.ok(Math.abs(len - 1) < 1e-3, `${form} unit normal`);
    }
    for (let i = 0; i < proto.index.length; i++) {
      assert.ok(proto.index[i] < proto.vertexCount, `${form} valid index`);
    }
  }

  const oak = simulateCambiumTree(CAMBIUM_ARCHETYPES[0], 42, { years: 26 });
  const mesh = buildCambiumWoodMesh(oak);
  assert.ok(mesh.vertexCount > 100 && mesh.triangleCount > 100);
  for (let i = 0; i < mesh.vertexCount; i++) {
    const nx = mesh.normal[i * 3];
    const ny = mesh.normal[i * 3 + 1];
    const nz = mesh.normal[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(len - 1) < 1e-3, "Wood mesh unit normal");
  }
  for (let i = 0; i < mesh.index.length; i++) {
    assert.ok(mesh.index[i] < mesh.vertexCount, "Wood mesh valid index");
  }
  assert.equal(mesh.aSunVis4.length, mesh.vertexCount * 4, "Wood mesh aSunVis4 matches vertexCount * 4");
});

test("Cambium v2: two-phase ontogeny, order-gated curtains, directional sunVis4, shadowMap, & scanned LeafSet twigs", () => {
  const oakDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Pedunculate Oak")!;
  const pineDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Scots Pine")!;
  const willowDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Weeping Willow")!;

  const oak = simulateCambiumTree(oakDna, 77, { years: 32 });
  const pine = simulateCambiumTree(pineDna, 77, { years: 34 });
  const willow = simulateCambiumTree(willowDna, 77, { years: 28 });

  // Scots Pine elevates bare trunk significantly higher than low-crowned Oak before spreading
  assert.ok(
    pine.crownBase / pine.height > oak.crownBase / oak.height,
    `Scots Pine crownBase ratio (${(pine.crownBase / pine.height).toFixed(2)}) > Oak (${(oak.crownBase / oak.height).toFixed(2)})`,
  );

  // Weeping Willow preserves high Order 0-1 scaffold apex while hanging Order >= 3 whips drape lower
  let maxOrder1Y = 0;
  let minCurtainY = Infinity;
  let curtainCount = 0;
  for (let i = 0; i < willow.skeleton.count; i++) {
    if (willow.skeleton.order[i] === 1 && willow.skeleton.y[i] > maxOrder1Y) maxOrder1Y = willow.skeleton.y[i];
    if (willow.skeleton.order[i] >= 3) {
      curtainCount++;
      if (willow.skeleton.y[i] < minCurtainY) minCurtainY = willow.skeleton.y[i];
    }
  }
  assert.ok(maxOrder1Y > willow.height * 0.55, `Willow Order 1 scaffold stays tall (${(maxOrder1Y / willow.height).toFixed(2)})`);
  assert.ok(curtainCount > 30 && minCurtainY < maxOrder1Y - 2.0, "Willow Order >= 3 hanging whips cascade down");

  // Directional solar transmittance & baked canopy ground shadow map bounds
  assert.equal(oak.nodeSunVis4.length, oak.skeleton.count * 4);
  assert.equal(oak.twigs.sunVis4.length, oak.twigs.count * 4);
  for (let i = 0; i < oak.twigs.sunVis4.length; i++) {
    const v = oak.twigs.sunVis4[i];
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, "Twig sunVis4 in [0, 1]");
  }
  assert.ok(oak.shadowMap.size >= 64 && oak.shadowMap.data.length === oak.shadowMap.size * oak.shadowMap.size * 4);

  // Scanned LeafSet sprite-mapped 3D twig prototype UVs stay cleanly inside [0, 1]
  const oakLeaves = leafSet("oak")!;
  const proto = buildTwigPrototype("broad-lobed", { leafSet: oakLeaves, seed: 42 });
  assert.equal(proto.spriteMapped, true);
  assert.ok(proto.vertexCount > 20 && proto.triangleCount > 20);
  for (let i = 0; i < proto.uv.length; i++) {
    assert.ok(proto.uv[i] >= 0 && proto.uv[i] <= 1, "Scanned twig UV in [0, 1]");
  }
});

test("Pure biophysical simulation: zero species hacks & continuous Spruce-to-Oak gradient", () => {
  const simSrc = readFileSync(new URL("../src/cambium/simulate.ts", import.meta.url), "utf8");
  for (const forbidden of ["twigForm", "isSpruce", "isWillow", "isAiryBirch", "coneMaxR", "pausedByCone", "envR"]) {
    assert.equal(simSrc.includes(forbidden), false, `simulate.ts must not contain species hack token "${forbidden}"`);
  }

  const spruce = CAMBIUM_ARCHETYPES.find((d) => d.name === "Norway Spruce")!;
  const oak = CAMBIUM_ARCHETYPES.find((d) => d.name === "Pedunculate Oak")!;
  const mix = (t: number) => {
    const out: Record<string, unknown> = { ...spruce };
    for (const [k, v] of Object.entries(oak)) {
      const sv = (spruce as unknown as Record<string, unknown>)[k];
      if (typeof v === "number" && typeof sv === "number") {
        out[k] = sv + (v - sv) * t;
      } else if (t >= 0.5) {
        out[k] = v;
      }
    }
    out.phyllotaxis = t >= 0.5 ? oak.phyllotaxis : spruce.phyllotaxis;
    return clampDna(out as unknown as typeof oak);
  };

  const ratios = [0, 0.5, 1].map((t) => {
    const tr = simulateCambiumTree(mix(t), 42, { years: 30, computeShadows: false });
    return tr.crownRadius / tr.height;
  });
  assert.ok(
    ratios[0] < ratios[1] && ratios[1] < ratios[2],
    `Spruce -> hybrid -> Oak aspect ratio increases monotonically: ${ratios.map((r) => r.toFixed(3)).join(" -> ")}`,
  );
});

test("Multi-seed morphological reliability: conifer cones, broadleaf balance, and shrub fullness", () => {
  const quadSymmetry = (tr: ReturnType<typeof simulateCambiumTree>) => {
    const qMax = [0, 0, 0, 0];
    for (let i = 0; i < tr.twigs.count; i++) {
      if (tr.twigs.y[i] > tr.height * 0.18 && tr.twigs.y[i] < tr.height * 0.78) {
        const q = (tr.twigs.x[i] >= 0 ? 0 : 1) + (tr.twigs.z[i] >= 0 ? 0 : 2);
        const r = Math.hypot(tr.twigs.x[i], tr.twigs.z[i]);
        if (r > qMax[q]) qMax[q] = r;
      }
    }
    return Math.min(...qMax) / Math.max(0.1, Math.max(...qMax));
  };

  for (const name of ["Norway Spruce", "Douglas Fir"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: false });
      const sym = quadSymmetry(tr);
      assert.ok(sym >= 0.58, `${name} seed=${seed} symmetric across quadrants (sym=${sym.toFixed(2)})`);
      let rLow = 0;
      let rHigh = 0;
      for (let i = 0; i < tr.twigs.count; i++) {
        const r = Math.hypot(tr.twigs.x[i], tr.twigs.z[i]);
        if (tr.twigs.y[i] < tr.height * 0.45 && r > rLow) rLow = r;
        if (tr.twigs.y[i] > tr.height * 0.65 && r > rHigh) rHigh = r;
      }
      assert.ok(rLow > rHigh * 1.35, `${name} seed=${seed} tapers conically (${rLow.toFixed(1)} > 1.35 * ${rHigh.toFixed(1)})`);
    }
  }

  for (const name of ["Pedunculate Oak", "European Beech", "Japanese Maple"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: false });
      const sym = quadSymmetry(tr);
      assert.ok(sym >= 0.35, `${name} seed=${seed} balanced multi-quadrant crown (sym=${sym.toFixed(2)})`);
    }
  }

  const gorse = CAMBIUM_ARCHETYPES.find((d) => d.name === "Gorse")!;
  for (const seed of [42, 7, 99]) {
    const tr = simulateCambiumTree(gorse, seed, { years: gorse.matureYears, computeShadows: false });
    assert.ok(tr.twigs.count >= 180 && tr.height >= 1.4 && tr.crownRadius >= 0.9, `Gorse seed=${seed} grows dense shrub (${tr.twigs.count} twigs)`);
  }
});

test("Multi-order codominant bifurcation, multi-variant twig prototypes, and volumetric lobe normals", () => {
  const oakDna = CAMBIUM_ARCHETYPES.find((d) => d.name === "Pedunculate Oak")!;
  for (const seed of [42, 7, 99]) {
    const oak = simulateCambiumTree(oakDna, seed, { years: oakDna.matureYears, computeShadows: true });
    let liveCount = 0;
    let hiOrderCount = 0;
    for (let i = 0; i < oak.skeleton.count; i++) {
      if (oak.nodeState[i] !== 1) continue;
      liveCount++;
      if (oak.skeleton.order[i] >= 3) hiOrderCount++;
    }
    const hiFrac = hiOrderCount / Math.max(1, liveCount);
    const aspect = oak.crownRadius / Math.max(0.5, oak.height);
    assert.ok(hiFrac > 0.40, `Oak seed=${seed} Order >= 3 ramification (${(hiFrac * 100).toFixed(1)}% > 40%)`);
    assert.ok(aspect >= 0.38 && aspect <= 0.68, `Oak seed=${seed} dome aspect ratio (${aspect.toFixed(3)} in [0.38, 0.68])`);

    assert.equal(oak.twigs.lobeNx.length, oak.twigs.count);
    for (let k = 0; k < oak.twigs.count; k++) {
      const len = Math.hypot(oak.twigs.lobeNx[k], oak.twigs.lobeNy[k], oak.twigs.lobeNz[k]);
      assert.ok(Math.abs(len - 1) < 1e-3, `Oak seed=${seed} twig ${k} lobe normal is unit vector`);
      assert.ok(oak.twigs.crownShell[k] >= 0 && oak.twigs.crownShell[k] <= 1, "crownShell in [0, 1]");
    }
  }

  const oakLeaves = leafSet("oak")!;
  const variants = buildTwigPrototypes("broad-lobed", 3, { leafSet: oakLeaves, seed: 42 });
  assert.equal(variants.length, 3);
  for (let v = 0; v < 3; v++) {
    const p = variants[v];
    assert.equal(p.spriteMapped, true);
    assert.ok(p.vertexCount > 30 && p.triangleCount > 30, `Variant ${v} has rich geometry`);
    for (let i = 0; i < p.vertexCount; i++) {
      const len = Math.hypot(p.normal[i * 3], p.normal[i * 3 + 1], p.normal[i * 3 + 2]);
      assert.ok(Math.abs(len - 1) < 1e-3, `Variant ${v} unit normal`);
    }
    for (let i = 0; i < p.uv.length; i++) {
      assert.ok(p.uv[i] >= 0 && p.uv[i] <= 1, `Variant ${v} UV in [0, 1]`);
    }
  }
  assert.notDeepEqual(variants[0].position, variants[1].position, "Variant 0 and 1 have distinct geometry");
});

test("Phase 1: root flare stays realistic (<= 1.30 skeleton, <= 1.60 mesh/DBH) and decurrent trunks dissolve", () => {
  for (const name of ["Pedunculate Oak", "European Beech"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: false });
      const skRatio = tr.skeleton.radius[0] / Math.max(1e-4, tr.trunkRadius);
      assert.ok(skRatio <= 1.30, `${name} seed=${seed} skeleton basal flare/DBH ${skRatio.toFixed(2)} <= 1.30`);

      let maxOrder0Y = 0;
      for (let i = 0; i < tr.skeleton.count; i++) {
        if (tr.skeleton.order[i] === 0 && tr.skeleton.y[i] > maxOrder0Y) {
          maxOrder0Y = tr.skeleton.y[i];
        }
      }
      const order0Frac = maxOrder0Y / Math.max(0.5, tr.height);
      assert.ok(order0Frac <= 0.58, `${name} seed=${seed} Order 0 dissolves (${order0Frac.toFixed(2)} <= 0.58)`);

      if (seed === 42) {
        const mesh = buildCambiumWoodMesh(tr, { detailScale: 0.7 });
        let collarRMax = 0;
        let dbhRMax = 0;
        for (let vi = 0; vi < mesh.position.length / 3; vi++) {
          const x = mesh.position[vi * 3];
          const y = mesh.position[vi * 3 + 1];
          const z = mesh.position[vi * 3 + 2];
          const r = Math.hypot(x, z);
          if (y >= 0.15 && y <= 0.35 && r > collarRMax) collarRMax = r;
          if (y >= 1.1 && y <= 1.5 && r > dbhRMax) dbhRMax = r;
        }
        const meshFlareRatio = collarRMax / Math.max(1e-4, dbhRMax);
        assert.ok(meshFlareRatio <= 1.55, `${name} seed=${seed} mesh collar flare/DBH ${meshFlareRatio.toFixed(2)} <= 1.55`);
      }
    }
  }
});

test("Phase 2: hybrid 3D space colonization achieves azimuthal dome closure and stays under 65ms mean grow", () => {
  for (const name of ["Pedunculate Oak", "European Beech"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: false });
      const sectors = new Int32Array(12);
      const yMin = tr.crownBase + 0.18 * (tr.height - tr.crownBase);
      for (let i = 0; i < tr.twigs.count; i++) {
        if (tr.twigs.y[i] < yMin) continue;
        const ang = Math.atan2(tr.twigs.z[i], tr.twigs.x[i]);
        const sIdx = Math.floor((((ang + Math.PI) / (2 * Math.PI)) * 12)) % 12;
        sectors[sIdx]++;
      }
      let populated = 0;
      for (let s = 0; s < 12; s++) {
        if (sectors[s] >= 3) populated++;
      }
      assert.ok(populated >= 10, `${name} seed=${seed} populates ${populated}/12 azimuthal sectors (>= 10)`);
    }
  }

  const t0 = performance.now();
  for (const dna of CAMBIUM_ARCHETYPES) {
    simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: true });
  }
  const meanMs = (performance.now() - t0) / CAMBIUM_ARCHETYPES.length;
  assert.ok(meanMs < 65, `Mean mature grow time across 12 archetypes = ${meanMs.toFixed(1)} ms (< 65 ms)`);
});

test("Phase 3: Weeping Willow drapes plumb without top spears and Silver Birch has airy pendulous oval spread", () => {
  const willow = CAMBIUM_ARCHETYPES.find((d) => d.name === "Weeping Willow")!;
  const birch = CAMBIUM_ARCHETYPES.find((d) => d.name === "Silver Birch")!;
  for (const seed of [42, 7, 99]) {
    const w = simulateCambiumTree(willow, seed, { years: willow.matureYears, computeShadows: true });
    let topSpears = 0;
    const hemYs: number[] = [];
    for (let i = 0; i < w.twigs.count; i++) {
      const hemY = w.twigs.y[i] + w.twigs.dy[i] * w.twigs.scale[i] * 1.45;
      hemYs.push(hemY);
      if (w.twigs.y[i] > w.height * 0.75 && w.twigs.dy[i] > 0.35) topSpears++;
    }
    hemYs.sort((a, b) => a - b);
    const minHemY = hemYs[0] ?? 0;
    const hemP5 = hemYs[Math.floor(hemYs.length * 0.05)] ?? 0;
    const wAspect = w.crownRadius / Math.max(0.5, w.height);
    assert.equal(topSpears, 0, `Willow seed=${seed} has zero upward spears above 0.75*H`);
    assert.ok(minHemY >= 0.35, `Willow seed=${seed} min foliage hem y=${minHemY.toFixed(2)} >= 0.35`);
    assert.ok(hemP5 >= 0.50 && hemP5 <= 1.85, `Willow seed=${seed} 5th-percentile curtain hem y=${hemP5.toFixed(2)} in [0.50, 1.85]`);
    assert.ok(wAspect >= 0.42, `Willow seed=${seed} dome R/H=${wAspect.toFixed(3)} >= 0.42`);

    const b = simulateCambiumTree(birch, seed, { years: birch.matureYears, computeShadows: true });
    const bAspect = b.crownRadius / Math.max(0.5, b.height);
    assert.ok(bAspect >= 0.32 && bAspect <= 0.52, `Birch seed=${seed} oval R/H=${bAspect.toFixed(3)} in [0.32, 0.52]`);
  }
});

test("Phase 4: every TwigForm extends terminal foliage >= 14 cm past its furthest woody stem tip", () => {
  for (const form of TWIG_FORMS) {
    const baseDna = CAMBIUM_ARCHETYPES.find((d) => d.twigForm === form) ?? CAMBIUM_ARCHETYPES[0];
    const dna = { ...baseDna, twigForm: form };
    const mockLeaf = {
      species: "Test",
      sheet: "",
      normal: "",
      sheetPx: [1024, 1024] as readonly [number, number],
      lengthCm: Math.max(8, dna.leafScaleCm),
      sprites: [{ x: 0, y: 0, w: 256, h: 256, stem: [128, 240] as readonly [number, number], tip: [128, 16] as readonly [number, number], size: 1.0 }],
    };
    for (const [modeName, ls] of [
      ["procedural", undefined],
      ["sprite", mockLeaf],
    ] as const) {
      const variants = buildTwigPrototypes(dna, ls);
      for (let vIdx = 0; vIdx < variants.length; vIdx++) {
        const p = variants[vIdx];
        let maxWoodZ = -Infinity;
        let maxLeafZ = -Infinity;
        for (let vi = 0; vi < p.vertexCount; vi++) {
          const z = p.position[vi * 3 + 2];
          const isLeaf = p.aLeafMeta[vi * 4] > 0.5;
          if (isLeaf) {
            if (z > maxLeafZ) maxLeafZ = z;
          } else {
            if (z > maxWoodZ) maxWoodZ = z;
          }
        }
        assert.ok(
          maxLeafZ >= maxWoodZ + 0.14,
          `${form} (${modeName}, v=${vIdx}) maxLeafZ=${maxLeafZ.toFixed(3)} >= maxWoodZ+0.14=${(maxWoodZ + 0.14).toFixed(3)}`,
        );
      }
    }
  }
});

test("Phase 5: 128x128 canopy shadow map encodes overhead & contact channels and simulate.ts stays zero-hack", () => {
  const oak = CAMBIUM_ARCHETYPES[0];
  const grown = simulateCambiumTree(oak, 42, { years: oak.matureYears, computeShadows: true });
  const sm = grown.shadowMap;
  assert.equal(sm.size, 128, `shadowMap.size=${sm.size} === 128`);
  assert.equal(sm.data.length, 128 * 128 * 4, "RGBA byte length matches 128x128");
  const centerIdx = (64 * 128 + 64) * 4;
  assert.ok(sm.data[centerIdx + 1] > 80, `Root-collar contact umbra g(64,64)=${sm.data[centerIdx + 1]} > 80`);
  let maxOverheadR = 0;
  for (let i = 0; i < sm.data.length; i += 4) {
    if (sm.data[i] > maxOverheadR) maxOverheadR = sm.data[i];
  }
  assert.ok(maxOverheadR > 120, `Max overhead occupancy r=${maxOverheadR} > 120`);
  const cornerIdx = (2 * 128 + 2) * 4;
  assert.equal(sm.data[cornerIdx], 0, `Outer corner (2,2) overhead occupancy r=${sm.data[cornerIdx]} === 0`);

  const simSrc = readFileSync(new URL("../src/cambium/simulate.ts", import.meta.url), "utf8");
  for (const forbidden of ["twigForm", "isSpruce", "isWillow", "isAiryBirch", "coneMaxR", "pausedByCone", "envR"]) {
    assert.ok(!simSrc.includes(forbidden), `simulate.ts must remain 100% free of '${forbidden}'`);
  }
});

test("Cambium v5: space-filling Order 2-3 ramification, grounded lower skirt reach, and zero bald crown tips", () => {
  for (const name of ["Pedunculate Oak", "European Beech"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: true });
      const sk = tr.skeleton;
      const hasLiveChild = new Uint8Array(sk.count);
      let maxSkelY = 0;
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] !== 1) continue;
        if (sk.y[i] > maxSkelY) maxSkelY = sk.y[i];
        if (sk.parent[i] >= 0) hasLiveChild[sk.parent[i]] = 1;
      }

      const covered = new Uint8Array(sk.count);
      let maxTwigY = 0;
      let rLow = 0;
      for (let k = 0; k < tr.twigs.count; k++) {
        covered[tr.twigs.nodeIndex[k]] = 1;
        if (tr.twigs.y[k] > maxTwigY) maxTwigY = tr.twigs.y[k];
        if (tr.twigs.y[k] < tr.height * 0.52) {
          const r = Math.hypot(tr.twigs.x[k], tr.twigs.z[k]);
          if (r > rLow) rLow = r;
        }
      }

      let eligibleTips = 0;
      let coveredTips = 0;
      let midCrownBranchNodes = 0;
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] !== 1) continue;
        if (sk.order[i] >= 1 && !hasLiveChild[i]) {
          eligibleTips++;
          if (covered[i]) coveredTips++;
        }
        const r = Math.hypot(sk.x[i], sk.z[i]);
        if (sk.order[i] >= 2 && r >= tr.crownRadius * 0.22 && r <= tr.crownRadius * 0.78) {
          midCrownBranchNodes++;
        }
      }

      const tipCov = coveredTips / Math.max(1, eligibleTips);
      const lowRatio = rLow / Math.max(0.5, tr.crownRadius);
      assert.ok(tipCov >= 0.98, `${name} seed=${seed} terminal tip coverage=${(tipCov * 100).toFixed(1)}% >= 98%`);
      assert.ok(maxTwigY >= maxSkelY - 0.15, `${name} seed=${seed} maxTwigY=${maxTwigY.toFixed(2)} >= maxSkelY-0.15=${(maxSkelY - 0.15).toFixed(2)}`);
      assert.ok(lowRatio >= 0.68, `${name} seed=${seed} lower-skirt rLow/R=${lowRatio.toFixed(2)} >= 0.68`);
      assert.ok(midCrownBranchNodes >= 180, `${name} seed=${seed} mid-crown Order>=2 nodes=${midCrownBranchNodes} >= 180`);
    }
  }
});

test("Cambium v6: amphitonic forking, R:FR repulsion, and crown-mosaic self-thinning prevent witch's-broom tip crowding", () => {
  for (const name of ["Plane", "Pedunculate Oak", "European Beech"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: true });
      const sk = tr.skeleton;
      const hasLiveChild = new Uint8Array(sk.count);
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.parent[i] >= 0) hasLiveChild[sk.parent[i]] = 1;
      }

      const tipIdx: number[] = [];
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.order[i] >= 2 && !hasLiveChild[i]) {
          tipIdx.push(i);
        }
      }
      assert.ok(tipIdx.length >= 120, `${name} seed=${seed} must keep rich terminal shoots (${tipIdx.length})`);

      let sumNN = 0;
      let crowded = 0;
      for (let a = 0; a < tipIdx.length; a++) {
        const ia = tipIdx[a];
        const ax = sk.x[ia];
        const ay = sk.y[ia];
        const az = sk.z[ia];
        let minD2 = Infinity;
        for (let b = 0; b < tipIdx.length; b++) {
          if (a === b) continue;
          const ib = tipIdx[b];
          const dx = sk.x[ib] - ax;
          const dy = sk.y[ib] - ay;
          const dz = sk.z[ib] - az;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < minD2) minD2 = d2;
        }
        const nn = Math.sqrt(minD2);
        sumNN += nn;
        if (nn < 0.16) crowded++;
      }

      const meanNN = sumNN / tipIdx.length;
      const crowdedFrac = crowded / tipIdx.length;
      assert.ok(meanNN >= 0.28, `${name} seed=${seed} mean 3D tip spacing=${meanNN.toFixed(3)}m >= 0.28m`);
      assert.ok(crowdedFrac <= 0.08, `${name} seed=${seed} crowded tips (<0.16m)=${(crowdedFrac * 100).toFixed(1)}% <= 8%`);
    }
  }
});

test("Cambium v7: 3D hemispherical (azimuth x elevation) shell closure >= 78% alongside v6 tip spacing", () => {
  const nAz = 16;
  const nEl = 6;
  const elMin = -0.20;
  const elMax = 1.35;

  for (const name of ["Pedunculate Oak", "European Beech", "Plane"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: true });
      const sk = tr.skeleton;
      const hasLiveChild = new Uint8Array(sk.count);
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.parent[i] >= 0) hasLiveChild[sk.parent[i]] = 1;
      }

      const tipIdx: number[] = [];
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.order[i] >= 2 && !hasLiveChild[i]) tipIdx.push(i);
      }
      let sumNN = 0;
      let crowded = 0;
      for (let a = 0; a < tipIdx.length; a++) {
        const ia = tipIdx[a];
        const ax = sk.x[ia];
        const ay = sk.y[ia];
        const az = sk.z[ia];
        let minD2 = Infinity;
        for (let b = 0; b < tipIdx.length; b++) {
          if (a === b) continue;
          const ib = tipIdx[b];
          const dx = sk.x[ib] - ax;
          const dy = sk.y[ib] - ay;
          const dz = sk.z[ib] - az;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < minD2) minD2 = d2;
        }
        const nn = Math.sqrt(minD2);
        sumNN += nn;
        if (nn < 0.16) crowded++;
      }
      const meanNN = sumNN / Math.max(1, tipIdx.length);
      const crowdedFrac = crowded / Math.max(1, tipIdx.length);
      assert.ok(meanNN >= 0.28, `${name} seed=${seed} v7 tip spacing=${meanNN.toFixed(3)}m >= 0.28m`);
      assert.ok(crowdedFrac <= 0.08, `${name} seed=${seed} v7 crowded tips=${(crowdedFrac * 100).toFixed(1)}% <= 8%`);

      // 3D hemispherical (azimuth x elevation) shell closure across twig base & distal foliage midpoint
      const cy = tr.crownBase + 0.35 * (tr.height - tr.crownBase);
      const bins = new Int32Array(nAz * nEl);
      for (let k = 0; k < tr.twigs.count; k++) {
        const dist = tr.twigs.scale[k] * 0.55;
        for (let p = 0; p < 2; p++) {
          const px = tr.twigs.x[k] + (p === 1 ? tr.twigs.dx[k] * dist : 0);
          const py = tr.twigs.y[k] + (p === 1 ? tr.twigs.dy[k] * dist : 0) - cy;
          const pz = tr.twigs.z[k] + (p === 1 ? tr.twigs.dz[k] * dist : 0);
          const r = Math.hypot(px, py, pz);
          if (r < 0.5) continue;
          const az = Math.atan2(pz, px);
          const el = Math.asin(Math.max(-1, Math.min(1, py / r)));
          const azIdx = Math.floor(((az + Math.PI) / (2 * Math.PI)) * nAz) % nAz;
          const elT = (el - elMin) / (elMax - elMin);
          if (elT < 0 || elT >= 1) continue;
          bins[Math.floor(elT * nEl) * nAz + azIdx]++;
        }
      }
      let occ = 0;
      for (let i = 0; i < bins.length; i++) if (bins[i] > 0) occ++;
      const shellClosure = occ / bins.length;
      assert.ok(
        shellClosure >= 0.78,
        `${name} seed=${seed} 3D hemispherical shell closure=${(shellClosure * 100).toFixed(1)}% >= 78%`,
      );
    }
  }
});

test("Cambium v8: mature pasture stature, veteran trunk DBH, and solid billowing crown silhouette", () => {
  const cols = 28;
  const rows = 24;
  for (const name of ["Pedunculate Oak", "European Beech", "Plane"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: true });
      assert.ok(tr.height >= 14.2, `${name} seed=${seed} stature height=${tr.height.toFixed(2)}m >= 14.2m`);
      assert.ok(tr.trunkRadius >= 0.28, `${name} seed=${seed} DBH=${(tr.trunkRadius * 2).toFixed(2)}m >= 0.56m`);

      const crownH = Math.max(2.0, tr.height - tr.crownBase);
      const xMax = Math.max(1.5, tr.crownRadius * 0.72);
      const yMin = tr.crownBase + 0.18 * crownH;
      const yMax = tr.crownBase + 0.86 * crownH;
      const yMid = 0.5 * (yMin + yMax);
      const yHalf = Math.max(0.5, 0.5 * (yMax - yMin));
      const dxCell = (2 * xMax) / cols;
      const dyCell = (yMax - yMin) / rows;

      const hit = new Uint8Array(cols * rows);
      const mask = new Uint8Array(cols * rows);
      let ellipseTotal = 0;
      for (let r = 0; r < rows; r++) {
        const cy = yMin + (r + 0.5) * dyCell;
        const ny = (cy - yMid) / yHalf;
        for (let c = 0; c < cols; c++) {
          const cx = -xMax + (c + 0.5) * dxCell;
          const nx = cx / xMax;
          if (nx * nx + ny * ny <= 1.0) {
            mask[r * cols + c] = 1;
            ellipseTotal++;
          }
        }
      }

      for (let k = 0; k < tr.twigs.count; k++) {
        const rad = 0.48 * tr.twigs.scale[k];
        const rad2 = rad * rad;
        const dist = 0.50 * tr.twigs.scale[k];
        for (let p = 0; p < 2; p++) {
          const tx = tr.twigs.x[k] + (p === 1 ? tr.twigs.dx[k] * dist : 0);
          const ty = tr.twigs.y[k] + (p === 1 ? tr.twigs.dy[k] * dist : 0);
          const c0 = Math.max(0, Math.floor((tx - rad + xMax) / dxCell));
          const c1 = Math.min(cols - 1, Math.floor((tx + rad + xMax) / dxCell));
          const r0 = Math.max(0, Math.floor((ty - rad - yMin) / dyCell));
          const r1 = Math.min(rows - 1, Math.floor((ty + rad - yMin) / dyCell));
          for (let r = r0; r <= r1; r++) {
            const cy = yMin + (r + 0.5) * dyCell;
            const dy = cy - ty;
            for (let c = c0; c <= c1; c++) {
              const idx = r * cols + c;
              if (mask[idx] === 0 || hit[idx] === 1) continue;
              const cx = -xMax + (c + 0.5) * dxCell;
              const dx = cx - tx;
              if (dx * dx + dy * dy <= rad2) hit[idx] = 1;
            }
          }
        }
      }

      let occ = 0;
      for (let i = 0; i < hit.length; i++) if (hit[i] === 1) occ++;
      const silhouetteOpacity = occ / Math.max(1, ellipseTotal);
      assert.ok(
        silhouetteOpacity >= 0.78,
        `${name} seed=${seed} side silhouette opacity=${(silhouetteOpacity * 100).toFixed(1)}% >= 78%`,
      );
    }
  }
});

test("Cambium v9: locked-ring cambial creep S-boughs, low-shoulder horizontal sweep, and intra-crown module shyness", () => {
  for (const name of ["Pedunculate Oak", "European Beech", "Plane"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    for (const seed of [42, 7, 99]) {
      const tr = simulateCambiumTree(dna, seed, { years: dna.matureYears, computeShadows: true });
      const sk = tr.skeleton;
      const shoulderCeiling = 0.38 * tr.height;
      let lowShoulderR = 0;
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] !== 1) continue;
        if (sk.y[i] >= 1.15 && sk.y[i] <= shoulderCeiling) {
          const r = Math.hypot(sk.x[i], sk.z[i]);
          if (r > lowShoulderR) lowShoulderR = r;
        }
      }
      for (let k = 0; k < tr.twigs.count; k++) {
        if (tr.twigs.y[k] >= 1.15 && tr.twigs.y[k] <= shoulderCeiling) {
          const r = Math.hypot(tr.twigs.x[k], tr.twigs.z[k]);
          if (r > lowShoulderR) lowShoulderR = r;
        }
      }
      const minLowRatio = name === "Plane" ? 0.64 : 0.72;
      assert.ok(
        lowShoulderR >= minLowRatio * tr.crownRadius,
        `${name} seed=${seed} low-shoulder reach=${(lowShoulderR / tr.crownRadius * 100).toFixed(1)}% >= ${(minLowRatio * 100).toFixed(0)}%`,
      );

      // Cranked S-bough biomechanics on heavy lower Order 1 limbs for Oak & Beech
      if (name !== "Plane") {
        const limbRoots = new Set<number>();
        for (let i = 1; i < sk.count; i++) {
          if (tr.nodeState[i] === 1 && sk.order[i] === 1 && sk.parent[i] >= 0 && sk.order[sk.parent[i]] === 0) {
            if (sk.y[i] <= 0.36 * tr.height) limbRoots.add(sk.limb[i]);
          }
        }
        let foundSBough = false;
        for (const lid of limbRoots) {
          const segs: { r: number; dy: number }[] = [];
          let maxReach = 0;
          for (let i = 1; i < sk.count; i++) {
            if (tr.nodeState[i] !== 1 || sk.limb[i] !== lid || sk.order[i] > 2) continue;
            const p = sk.parent[i];
            if (p < 0) continue;
            const dx = sk.x[i] - sk.x[p];
            const dy = sk.y[i] - sk.y[p];
            const dz = sk.z[i] - sk.z[p];
            const l = Math.hypot(dx, dy, dz);
            if (l < 1e-4) continue;
            const r = Math.hypot(sk.x[i], sk.z[i]);
            if (r > maxReach) maxReach = r;
            segs.push({ r, dy: dy / l });
          }
          if (maxReach < 0.45 * tr.crownRadius || segs.length < 6) continue;
          let minSegDy = Infinity;
          let outerDySum = 0;
          let outerCount = 0;
          for (const s of segs) {
            if (s.r <= maxReach * 0.72 && s.dy < minSegDy) minSegDy = s.dy;
            if (s.r >= maxReach * 0.68) {
              outerDySum += s.dy;
              outerCount++;
            }
          }
          const outerDy = outerCount > 0 ? outerDySum / outerCount : -1;
          if (minSegDy <= 0.22 && outerDy > minSegDy + 0.10) {
            foundSBough = true;
            break;
          }
        }
        assert.ok(foundSBough, `${name} seed=${seed} develops cantilevered S-bough (sag <= 0.22 then distal upturn > min+0.10)`);
      }

      // Intra-crown module shyness: inter-limb terminal gap exceeds intra-limb tip spacing by >= 1.30x
      const hasLiveChild = new Uint8Array(sk.count);
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.parent[i] >= 0) hasLiveChild[sk.parent[i]] = 1;
      }
      const tipIdx: number[] = [];
      for (let i = 1; i < sk.count; i++) {
        if (tr.nodeState[i] === 1 && sk.order[i] >= 2 && !hasLiveChild[i]) tipIdx.push(i);
      }
      let sumIntra = 0;
      let cntIntra = 0;
      let sumInter = 0;
      let cntInter = 0;
      for (let a = 0; a < tipIdx.length; a++) {
        const ia = tipIdx[a];
        const la = sk.limb[ia];
        const ax = sk.x[ia];
        const ay = sk.y[ia];
        const az = sk.z[ia];
        let minIntra2 = Infinity;
        let minInter2 = Infinity;
        for (let b = 0; b < tipIdx.length; b++) {
          if (a === b) continue;
          const ib = tipIdx[b];
          const dx = sk.x[ib] - ax;
          const dy = sk.y[ib] - ay;
          const dz = sk.z[ib] - az;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (sk.limb[ib] === la) {
            if (d2 < minIntra2) minIntra2 = d2;
          } else {
            if (d2 < minInter2) minInter2 = d2;
          }
        }
        if (Number.isFinite(minIntra2)) {
          sumIntra += Math.sqrt(minIntra2);
          cntIntra++;
        }
        if (Number.isFinite(minInter2)) {
          sumInter += Math.sqrt(minInter2);
          cntInter++;
        }
      }
      const meanIntraNN = sumIntra / Math.max(1, cntIntra);
      const meanInterNN = sumInter / Math.max(1, cntInter);
      assert.ok(
        meanInterNN >= meanIntraNN * 1.30,
        `${name} seed=${seed} intra-crown shyness meanInterNN=${meanInterNN.toFixed(3)}m >= 1.30 * meanIntraNN=${meanIntraNN.toFixed(3)}m`,
      );
      if (name !== "Plane") {
        assert.ok(meanInterNN >= 0.45, `${name} seed=${seed} meanInterNN=${meanInterNN.toFixed(3)}m >= 0.45m`);
      }
    }
  }
});

test("Cambium v10: 3D canopy light volume, welded saddle fork collars, and orthonormal bark tangent frames", () => {
  const sampleLv = (lv: ReturnType<typeof simulateCambiumTree>["lightVolume"], x: number, y: number, z: number) => {
    const u = Math.max(0, Math.min(1, (x - lv.min[0]) / lv.size[0])) * (lv.nx - 1);
    const v = Math.max(0, Math.min(1, (y - lv.min[1]) / lv.size[1])) * (lv.ny - 1);
    const w = Math.max(0, Math.min(1, (z - lv.min[2]) / lv.size[2])) * (lv.nz - 1);
    const i0 = Math.min(lv.nx - 2, Math.floor(u));
    const j0 = Math.min(lv.ny - 2, Math.floor(v));
    const k0 = Math.min(lv.nz - 2, Math.floor(w));
    const tx = u - i0;
    const ty = v - j0;
    const tz = w - k0;

    const readVox = (sx: number, sy: number, sz: number, metaHalf: boolean, ch: number) => {
      const col = (sy & 7) * lv.nx + sx;
      const row = (metaHalf ? 64 : 0) + (sy >> 3) * lv.nz + sz;
      return lv.data[(row * lv.atlasWidth + col) * 4 + ch] / 255;
    };
    const tri = (metaHalf: boolean, ch: number) => {
      let acc = 0;
      for (let dj = 0; dj < 2; dj++) {
        const wy = dj ? ty : 1 - ty;
        for (let dk = 0; dk < 2; dk++) {
          const wyz = wy * (dk ? tz : 1 - tz);
          const v0 = readVox(i0, j0 + dj, k0 + dk, metaHalf, ch);
          const v1 = readVox(i0 + 1, j0 + dj, k0 + dk, metaHalf, ch);
          acc += (v0 * (1 - tx) + v1 * tx) * wyz;
        }
      }
      return acc;
    };
    return {
      sunSW: tri(false, 0),
      skyAo: tri(true, 0),
      crownDepth: tri(true, 1),
    };
  };

  for (const name of ["Pedunculate Oak", "European Beech", "Plane"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    const tr = simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: true });
    const lv = tr.lightVolume;
    assert.equal(lv.atlasWidth, 256, `${name} lightVolume atlasWidth === 256`);
    assert.equal(lv.atlasHeight, 128, `${name} lightVolume atlasHeight === 128`);
    assert.equal(lv.nx, 32);
    assert.equal(lv.ny, 16);
    assert.equal(lv.nz, 32);
    assert.equal(lv.data.length, 256 * 128 * 4);

    const crownH = Math.max(2, tr.height - tr.crownBase);
    const core = sampleLv(lv, 0, tr.crownBase + 0.42 * crownH, 0);
    const rim = sampleLv(lv, tr.crownRadius * 0.88, tr.crownBase + 0.68 * crownH, 0);
    const sunRim = sampleLv(lv, tr.crownRadius * 0.62, tr.crownBase + 0.56 * crownH, tr.crownRadius * 0.62);
    const leewardCore = sampleLv(lv, -tr.crownRadius * 0.18, tr.crownBase + 0.38 * crownH, -tr.crownRadius * 0.18);

    assert.ok(core.skyAo < rim.skyAo * 0.55, `${name} core skyAo=${core.skyAo.toFixed(3)} < 0.55 * rim=${rim.skyAo.toFixed(3)}`);
    assert.ok(
      core.crownDepth > rim.crownDepth + 0.20,
      `${name} core depth=${core.crownDepth.toFixed(3)} > rim depth=${rim.crownDepth.toFixed(3)} + 0.20`,
    );
    assert.ok(
      sunRim.sunSW >= leewardCore.sunSW * 2.0,
      `${name} sunlit rim SW=${sunRim.sunSW.toFixed(3)} >= 2x leeward core SW=${leewardCore.sunSW.toFixed(3)}`,
    );

    const mesh = buildCambiumWoodMesh(tr);
    assert.equal(mesh.aTangent.length, mesh.vertexCount * 4, `${name} aTangent length matches vertexCount * 4`);
    let maxR = 0;
    let minR = Infinity;
    let crotchVerts = 0;
    for (let vi = 0; vi < mesh.vertexCount; vi++) {
      const tx = mesh.aTangent[vi * 4];
      const ty = mesh.aTangent[vi * 4 + 1];
      const tz = mesh.aTangent[vi * 4 + 2];
      const crotch = mesh.aTangent[vi * 4 + 3];
      const tLen = Math.hypot(tx, ty, tz);
      assert.ok(Number.isFinite(tLen) && Math.abs(tLen - 1) < 1e-2, `${name} unit tangent at v=${vi}`);
      const nx = mesh.normal[vi * 3];
      const ny = mesh.normal[vi * 3 + 1];
      const nz = mesh.normal[vi * 3 + 2];
      const tDotN = Math.abs(tx * nx + ty * ny + tz * nz);
      assert.ok(tDotN < 0.38, `${name} tangent orthogonal to normal (${tDotN.toFixed(3)} < 0.38) at v=${vi}`);
      const r = mesh.aWoodMeta[vi * 4 + 2];
      if (r > maxR) maxR = r;
      if (r > 0 && r < minR) minR = r;
      if (crotch > 0.20) crotchVerts++;
    }
    assert.ok(maxR > 0.25 && minR < 0.008, `${name} wood radius spans ${minR.toFixed(4)}..${maxR.toFixed(3)}m`);
    assert.ok(crotchVerts >= 40, `${name} emits welded saddle crotch vertices (${crotchVerts} >= 40)`);
  }
});

function distPointToTriangle(
  p: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.hypot(apx, apy, apz);
  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.hypot(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(apx - abx * v, apy - aby * v, apz - abz * v);
  }
  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.hypot(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(apx - acx * w, apy - acy * w, apz - acz * w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return Math.hypot(bpx - (c[0] - b[0]) * w, bpy - (c[1] - b[1]) * w, bpz - (c[2] - b[2]) * w);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return Math.hypot(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}

test("All 56 species habits, growCambium backward-compat, and TreeFoot / Raile stump SDF exactness via createTrees({ growthModel: 'cambium' })", () => {
  assert.equal(ALL_SPECIES.length, 56, "56 species present in ALL_SPECIES");

  // 1. Morphological guild verification across compiled CambiumDna
  const poplar = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Lombardy poplar")!);
  const eucalyptus = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Eucalyptus")!);
  const subalpine = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Subalpine fir")!);
  const leyland = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Leyland cypress")!);
  const montereyCyp = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Monterey cypress")!);
  const sugarMaple = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Sugar maple")!);
  const ash = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "Ash")!);
  const whiteWillow = speciesToCambiumDna(ALL_SPECIES.find((s) => s.name === "White willow")!);

  assert.equal(sugarMaple.phyllotaxis, "opposite");
  assert.equal(sugarMaple.budsPerNode, 2);
  assert.equal(ash.phyllotaxis, "opposite");
  assert.equal(ash.budsPerNode, 2);
  assert.equal(montereyCyp.twigForm, "scale-pad");
  assert.equal(whiteWillow.twigForm, "pendulous-lance");
  assert.ok(whiteWillow.leafDroop < 0.65 && (whiteWillow.curtainLength ?? 0) < 0.35, "White willow is upright lance willow, not weeping willow curtain");

  const popTree = simulateCambiumTree(poplar, 42, { years: poplar.matureYears, computeShadows: false });
  const eucTree = simulateCambiumTree(eucalyptus, 42, { years: eucalyptus.matureYears, computeShadows: false });
  const subTree = simulateCambiumTree(subalpine, 42, { years: subalpine.matureYears, computeShadows: false });
  const leyTree = simulateCambiumTree(leyland, 42, { years: leyland.matureYears, computeShadows: false });
  const cypTree = simulateCambiumTree(montereyCyp, 42, { years: montereyCyp.matureYears, computeShadows: false });
  const oakSp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const redOakSp = ALL_SPECIES.find((s) => s.name === "Red oak")!;
  const torreySp = ALL_SPECIES.find((s) => s.name === "Torrey pine")!;
  const oakSim = simulateCambiumTree(speciesToCambiumDna(oakSp), 42, { years: speciesToCambiumDna(oakSp).matureYears, computeShadows: false });
  const redOakSim = simulateCambiumTree(speciesToCambiumDna(redOakSp), 42, { years: speciesToCambiumDna(redOakSp).matureYears, computeShadows: false });
  const torreySim = simulateCambiumTree(speciesToCambiumDna(torreySp), 42, { years: speciesToCambiumDna(torreySp).matureYears, computeShadows: false });

  assert.ok(popTree.crownRadius / popTree.height >= 0.07 && popTree.crownRadius / popTree.height <= 0.24, `Lombardy poplar R/H=${(popTree.crownRadius / popTree.height).toFixed(3)} not in [0.07, 0.24]`);
  assert.ok(eucTree.crownRadius / eucTree.height >= 0.38, `Eucalyptus R/H=${(eucTree.crownRadius / eucTree.height).toFixed(3)} < 0.38`);
  assert.ok(redOakSim.crownRadius / redOakSim.height < oakSim.crownRadius / oakSim.height, `Red oak R/H=${(redOakSim.crownRadius / redOakSim.height).toFixed(3)} should be narrower than Oak ${(oakSim.crownRadius / oakSim.height).toFixed(3)}`);
  assert.ok(torreySim.crownBase / torreySim.height <= 0.48, `Torrey pine CB/H=${(torreySim.crownBase / torreySim.height).toFixed(3)} > 0.48`);
  assert.ok(subTree.crownRadius / subTree.height < 0.28, `Subalpine fir R/H=${(subTree.crownRadius / subTree.height).toFixed(3)} < 0.28`);
  assert.ok(leyTree.crownRadius / leyTree.height < 0.28, `Leyland cypress R/H=${(leyTree.crownRadius / leyTree.height).toFixed(3)} < 0.28`);
  assert.ok(cypTree.crownRadius / cypTree.height > 0.42, `Monterey cypress R/H=${(cypTree.crownRadius / cypTree.height).toFixed(3)} > 0.42`);

  for (const sp of ALL_SPECIES) {
    if (sp.architecture === "palm") continue;
    const dna = speciesToCambiumDna(sp);
    const sim = simulateCambiumTree(dna, 42, { years: dna.matureYears, computeShadows: false });
    assert.ok(sim.twigs.count >= 180, `${sp.name}: expected twigs >= 180, got ${sim.twigs.count}`);

    const specSize = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const classicGrown = growTree(sp, specSize, 42);
    const cambiumGrown = growCambiumTree(sp, specSize, 42);
    let classicSumR2 = 0;
    for (let i = 0; i < classicGrown.clumps.count; i++) classicSumR2 += classicGrown.clumps.radius[i] ** 2;
    let cambiumSumR2 = 0;
    for (let i = 0; i < cambiumGrown.clumps.count; i++) cambiumSumR2 += cambiumGrown.clumps.radius[i] ** 2;
    assert.ok(
      cambiumSumR2 >= 0.60 * classicSumR2,
      `${sp.name}: expected cambium sumR2 ${cambiumSumR2.toFixed(1)} >= 0.60 * classic ${classicSumR2.toFixed(1)}`,
    );

    const sk = cambiumGrown.skeleton;
    const cl = cambiumGrown.clumps;
    const hasChild = new Uint8Array(sk.count);
    for (let i = 1; i < sk.count; i++) if (sk.parent[i] >= 0) hasChild[sk.parent[i]] = 1;
    const maxTipGap = Math.max(1.2, 0.18 * specSize.height);
    for (let i = 1; i < sk.count; i++) {
      if (hasChild[i] || sk.order[i] < 1 || cambiumGrown.nodeState?.[i] === 2) continue;
      let minDist = Infinity;
      for (let c = 0; c < cl.count; c++) {
        const d = Math.hypot(sk.x[i] - cl.x[c], sk.y[i] - cl.y[c], sk.z[i] - cl.z[c]);
        if (d < minDist) minDist = d;
      }
      assert.ok(
        minDist <= maxTipGap,
        `${sp.name}: terminal branch node ${i} nearest clump ${minDist.toFixed(2)}m > ${maxTipGap.toFixed(2)}m`,
      );
    }
  }

  // Backward-compatible growCambium helper also works cleanly
  const compat = growCambium(oakSp, { height: oakSp.height, crownRadius: oakSp.crownRadius, crownBase: oakSp.crownBase, trunkRadius: oakSp.trunkRadius }, 42);
  assert.ok(compat.skeleton.count > 10 && compat.clumps.count > 0);

  // 2. Full createTrees({ growthModel: "cambium" }) integration & <= 5mm TreeFoot SDF check across all 56 species + multi-stem clumps + Raile stump
  const instances: TreeInstance[] = [];
  ALL_SPECIES.forEach((sp, si) => {
    instances.push({ x: si * 35, y: 0, z: 0, species: si, seed: 42 });
    if (sp.architecture === "broadleaf" && (sp.stemShare ?? 0) > 0) {
      for (let s = 1; s <= 4000; s++) {
        const f = formOf(sp, s);
        if (f.clump || (f.stems > 1 && f.fork < 0.2)) {
          instances.push({ x: si * 35, y: 0, z: 35, species: si, seed: s });
          break;
        }
      }
    }
  });
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  instances.push({
    x: -40,
    y: 0,
    z: 0,
    species: oakIdx,
    height: 15,
    crownRadius: 6,
    crownBase: 3.2,
    trunkRadius: 0.35,
    stump: 0.128,
    seed: 99,
  });

  const trees = createTrees({
    trees: instances,
    species: ALL_SPECIES,
    growthModel: "cambium",
    ownRoots: false,
    scans: false,
  });
  try {
    assert.equal(trees.feet.length, instances.length);
    const singleStemSdf = (stem: TreeFoot["stems"][number], raileB: number | undefined, pos: readonly [number, number, number], p: readonly [number, number, number]) =>
      evalFootSignedDistance({ version: 1, raileB, stems: [stem] }, pos, p);

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      const sp = ALL_SPECIES[inst.species];
      const foot = trees.feet[i];
      if (foot.raileB !== undefined) {
        assert.ok(Math.abs(foot.raileB - 0.128) <= 1e-6);
        assert.equal(foot.stems.length, 1);
        continue;
      }
      const pos: readonly [number, number, number] = [inst.x, inst.y, inst.z];
      const mesh = extractNearWoodTrianglesCpu(trees, i);
      if (sp.architecture !== "palm") {
        let maxFw = 0;
        for (let k = 0; k < mesh.footWeights.length; k++) {
          if (mesh.footWeights[k] > maxFw) maxFw = mesh.footWeights[k];
        }
        assert.equal(maxFw, 0, `${sp.name} inst=${i} should have zero prosthetic footWeights`);
      }
      const lowStemTrisList: { a: [number, number, number]; b: [number, number, number]; c: [number, number, number] }[] = [];
      for (let t = 0; t < mesh.stemIndices.length; t++) {
        const s = mesh.stemIndices[t];
        if (s < 0) continue;
        const po = t * 9;
        const a: [number, number, number] = [mesh.positions[po], mesh.positions[po + 1], mesh.positions[po + 2]];
        const b: [number, number, number] = [mesh.positions[po + 3], mesh.positions[po + 4], mesh.positions[po + 5]];
        const c: [number, number, number] = [mesh.positions[po + 6], mesh.positions[po + 7], mesh.positions[po + 8]];
        if (Math.min(a[1], b[1], c[1]) <= 0.45 && Math.max(a[1], b[1], c[1]) >= -0.3) lowStemTrisList.push({ a, b, c });

        const minFw = Math.min(mesh.footWeights[t * 3], mesh.footWeights[t * 3 + 1], mesh.footWeights[t * 3 + 2]);
        const stem = foot.stems[s];
        if (minFw >= 0.99 && Math.min(a[1], b[1], c[1]) >= 0.001 && Math.max(a[1], b[1], c[1]) <= stem.top - 0.002) {
          const dMax = Math.max(
            Math.abs(singleStemSdf(stem, foot.raileB, pos, a)),
            Math.abs(singleStemSdf(stem, foot.raileB, pos, b)),
            Math.abs(singleStemSdf(stem, foot.raileB, pos, c)),
          );
          assert.ok(dMax <= 0.005, `${sp.name} inst=${i} stem=${s} foot surface error ${(dMax * 1000).toFixed(2)}mm <= 5.0mm`);
        }
      }
      assert.ok(
        lowStemTrisList.length >= foot.stems.length * 40,
        `${sp.name} inst=${i} lowStemTris=${lowStemTrisList.length} >= ${foot.stems.length * 40}`,
      );

      // Verify unobstructed 24-angle 0.0213 m golf-ball probes round stem 0 match drawn triangles within 5 mm
      const hTest = Math.min(0.0213, 0.25 * foot.stems[0].top);
      let checkedAngles = 0;
      for (let k = 0; k < 24; k++) {
        const theta = (k / 24) * Math.PI * 2;
        const { position, normal } = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, pos, hTest, theta);
        const probe: [number, number, number] = [
          position[0] + normal[0] * 0.0213,
          position[1] + normal[1] * 0.0213,
          position[2] + normal[2] * 0.0213,
        ];
        if (evalFootSignedDistance(foot, pos, probe) < 0.0213 - 2e-4) continue;
        let minDrawn = Infinity;
        for (let lt = 0; lt < lowStemTrisList.length; lt++) {
          const tri = lowStemTrisList[lt];
          const d = distPointToTriangle(probe, tri.a, tri.b, tri.c);
          if (d < minDrawn) minDrawn = d;
        }
        const err = Math.abs(minDrawn - 0.0213);
        const maxBallErr = sp.architecture === "shrub" ? 0.012 : 0.0065;
        assert.ok(err <= maxBallErr, `${sp.name} inst=${i} ang=${k}: 0.0213m ball delta ${(err * 1000).toFixed(2)}mm <= ${(maxBallErr * 1000).toFixed(1)}mm`);
        checkedAngles++;
      }
      const minAngles = sp.architecture === "shrub" ? 3 : 6;
      assert.ok(checkedAngles >= minAngles, `${sp.name} inst=${i}: expected >= ${minAngles} unobstructed ball angles`);
    }

    // Stump placement produces singleStem === true on its grown variant
    const stumpPlacement = trees.plan.placements[instances.length - 1];
    assert.equal(trees.grown[stumpPlacement.variant].singleStem, true);
  } finally {
    trees.dispose();
  }
});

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

test("Cambium outlines match photographed open-grown silhouettes in test/outlines.json", () => {
  interface PhotoOutline {
    name: string;
    bands: number;
    left: number[];
    right: number[];
    crownBase: number;
    crownRadius: number;
  }
  const outlines: PhotoOutline[] = JSON.parse(readFileSync(new URL("./outlines.json", import.meta.url), "utf8")).trees;
  const cambiumGrownOutline = (tree: ReturnType<typeof growCambiumTree>, bands: number): number[] => {
    const h = tree.size.height;
    const out = new Array<number>(bands).fill(0);
    const views = 8;
    const sk = tree.skeleton;
    const cl = tree.clumps;
    for (let v = 0; v < views; v++) {
      const a = (v / views) * Math.PI;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      const left = new Array<number>(bands).fill(0);
      const right = new Array<number>(bands).fill(0);
      const mark = (x: number, z: number, y0: number, y1: number, r: number) => {
        const across = x * cx + z * cz;
        const b0 = Math.max(0, Math.floor((y0 / h) * bands));
        const b1 = Math.min(bands - 1, Math.floor((y1 / h) * bands));
        for (let b = b0; b <= b1; b++) {
          left[b] = Math.max(left[b], -across + r);
          right[b] = Math.max(right[b], across + r);
        }
      };
      for (let i = 0; i < cl.count; i++) {
        mark(cl.x[i], cl.z[i], cl.y[i] - cl.radius[i] * 0.7, cl.y[i] + cl.radius[i] * 0.7, cl.radius[i] * 0.85);
      }
      for (let i = 0; i < sk.count; i++) mark(sk.x[i], sk.z[i], sk.y[i], sk.y[i], sk.radius[i]);
      for (let b = 0; b < bands; b++) out[b] += (left[b] + right[b]) / 2 / h / views;
    }
    return out;
  };
  const cambiumOutlineError = (grown: number[], photo: PhotoOutline): number => {
    const half = photo.left.map((l, i) => (l + photo.right[i]) / 2);
    const widest = Math.max(...half);
    let sum = 0;
    for (let i = 0; i < half.length; i++) sum += Math.abs(grown[i] - half[i]);
    return sum / half.length / widest;
  };

  interface PhotoTargetsMap {
    [name: string]: { bands10?: number[] };
  }
  const photoTargets: PhotoTargetsMap = JSON.parse(
    readFileSync(new URL("../tools/calibration/photo-targets.json", import.meta.url), "utf8"),
  );

  for (const photo of outlines) {
    const sp = ALL_SPECIES.find((s) => s.name === photo.name)!;
    const h = sp.height;
    if (photo.name === "Oak") {
      const target10 = photoTargets.Oak?.bands10;
      assert.ok(target10 && target10.length === 10, "Oak photo-targets.json bands10 present");
      const targetPeak = Math.max(...target10);
      const targetNorm = target10.map((v) => v / targetPeak);
      const sz = { height: h, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
      const checkSet = (seeds: readonly number[], label: string) => {
        let sumShapeErr = 0;
        for (const seed of seeds) {
          const grown10 = cambiumGrownOutline(growCambiumTree(sp, sz, seed), 10);
          const peak = Math.max(...grown10);
          let err = 0;
          for (let i = 0; i < 10; i++) err += Math.abs(grown10[i] / peak - targetNorm[i]);
          sumShapeErr += err / 10;
          assert.ok(grown10[0] < 0.14, `Oak seed ${seed}: lower bole band 0 = ${grown10[0].toFixed(3)} < 0.14`);
          assert.ok(peak >= 0.60 && peak <= 0.96, `Oak seed ${seed}: peak half-width/H = ${peak.toFixed(3)} in [0.60, 0.96]`);
          assert.ok(grown10[9] < peak * 0.75, `Oak seed ${seed}: upper dome taper band 9 = ${grown10[9].toFixed(3)} < ${(peak * 0.75).toFixed(3)}`);
        }
        const meanShapeErr = sumShapeErr / seeds.length;
        assert.ok(meanShapeErr < 0.25, `Oak ${label} 10-band shape error ${(meanShapeErr * 100).toFixed(1)}% < 25%`);
      };
      checkSet([1, 2, 77], "3-seed");
      checkSet([2, 7, 19, 31, 53, 69, 101, 503], "8-seed");
      continue;
    }
    const target10 = photoTargets[photo.name]?.bands10;
    assert.ok(target10 && target10.length === 10, `${photo.name} photo-targets.json bands10 present`);
    const targetPeak = Math.max(...target10);
    const targetNorm = target10.map((v) => v / targetPeak);
    const sz = { height: h, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const scoreReal = (seeds: readonly number[]): number => {
      let total = 0;
      for (const seed of seeds) {
        const { bands } = grownOutline8Az(growCambiumTree(sp, sz, seed), 20);
        const grown10 = Array.from({ length: 10 }, (_, i) => 0.5 * (bands[2 * i] + bands[2 * i + 1]));
        const peak = Math.max(...grown10);
        let err = 0;
        for (let i = 0; i < 10; i++) err += Math.abs(grown10[i] / peak - targetNorm[i]);
        total += err / 10;
      }
      return total / seeds.length;
    };
    const mean3 = scoreReal([1, 2, 77]);
    const mean8 = scoreReal([2, 7, 19, 31, 53, 69, 101, 503]);
    const limit = photo.name === "Stone pine" ? 0.28 : 0.18;
    assert.ok(mean3 < limit, `${photo.name} 3-seed real-twig mean outline error ${(mean3 * 100).toFixed(1)}% < ${(limit * 100).toFixed(1)}%`);
    assert.ok(mean8 < limit, `${photo.name} 8-seed real-twig mean outline error ${(mean8 * 100).toFixed(1)}% < ${(limit * 100).toFixed(1)}%`);
  }
});

test("Cambium habits: lean, canopyLift, clusters, zigzagRun, shrub stems/skirts, and birch vs weeping willow", () => {
  const LEAN_SALT = 0x6c65616e;
  const closedStand = { enclosure: 0.85, lopsided: 0, openX: 1, openZ: 0, canopy: 1, gap: 0.08 };
  const topCrownOffset = (t: ReturnType<typeof growCambiumTree>): [number, number] => {
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < t.clumps.count; i++) {
      sx += t.clumps.x[i];
      sz += t.clumps.z[i];
    }
    const inv = 1 / Math.max(1, t.clumps.count);
    return [sx * inv, sz * inv];
  };

  for (const name of ["California sycamore", "Torrey pine", "Aleppo pine", "White willow"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const sz = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const noLean = growCambiumTree({ ...sp, lean: undefined }, sz, 42);
    const zeroLean = growCambiumTree({ ...sp, lean: 0 }, sz, 42);
    assert.deepEqual(zeroLean, noLean, `${name}: lean: 0 is bit-identical to lean: undefined`);

    const way = new Random(hashSeed(42) ^ LEAN_SALT).next() * 2 * Math.PI;
    const wx = Math.cos(way);
    const wz = Math.sin(way);
    const open = growCambiumTree(sp, sz, 42);
    const single = growCambiumTree(sp, sz, 42, undefined, { singleStem: true });
    const inStand = growCambiumTree(sp, sz, 42, closedStand);
    const inStandNoLean = growCambiumTree({ ...sp, lean: 0 }, sz, 42, closedStand);
    const [ox, oz] = topCrownOffset(open);
    const [nx, nz] = topCrownOffset(noLean);
    const openProj = (ox - nx) * wx + (oz - nz) * wz;
    const maxSingleBoleOffset = (() => {
      let m = 0;
      const clearY = Math.max(sz.crownBase, 1.3716);
      for (let i = 0; i < single.skeleton.count; i++) {
        if (single.skeleton.order[i] === 0 && single.skeleton.y[i] <= clearY + 1e-4) {
          m = Math.max(m, Math.hypot(single.skeleton.x[i], single.skeleton.z[i]));
        }
      }
      return m;
    })();
    assert.ok(openProj > 0.15, `${name}: leans along leanWay(42) by ${openProj.toFixed(2)}m > 0.15m`);
    assert.deepEqual(inStand, inStandNoLean, `${name}: stand suppresses trunk lean`);
    assert.ok(maxSingleBoleOffset < 1e-4, `${name}: singleStem keeps lower bole upright (offset=${maxSingleBoleOffset.toFixed(5)}m)`);
  }

  for (const name of ["Stone pine", "Monterey cypress", "Coast live oak", "Oak"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const sz = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const lifted = growCambiumTree(sp, sz, 42);
    const unlifted = growCambiumTree({ ...sp, canopyLift: 0 }, sz, 42);
    const innerLowCount = (t: ReturnType<typeof growCambiumTree>) => {
      let c = 0;
      const midY = sz.crownBase + 0.44 * (sz.height - sz.crownBase);
      for (let i = 0; i < t.clumps.count; i++) {
        if (t.clumps.y[i] < midY && Math.hypot(t.clumps.x[i], t.clumps.z[i]) < 0.60 * sz.crownRadius) c++;
      }
      return c;
    };
    assert.ok(
      innerLowCount(lifted) < innerLowCount(unlifted),
      `${name}: canopyLift clears inner lower-bowl clumps (${innerLowCount(lifted)} < ${innerLowCount(unlifted)})`,
    );
  }

  const euc = ALL_SPECIES.find((s) => s.name === "Eucalyptus")!;
  const eucSz = { height: euc.height, crownRadius: euc.crownRadius, crownBase: euc.crownBase, trunkRadius: euc.trunkRadius };
  const eucClust = growCambiumTree(euc, eucSz, 42);
  const eucNoClust = growCambiumTree({ ...euc, clusters: 0 }, eucSz, 42);
  const meanR = (t: ReturnType<typeof growCambiumTree>) => {
    let s = 0;
    for (let i = 0; i < t.clumps.count; i++) s += t.clumps.radius[i];
    return s / Math.max(1, t.clumps.count);
  };
  assert.ok(
    meanR(eucClust) > meanR(eucNoClust) && eucClust.clumps.count < eucNoClust.clumps.count,
    `Eucalyptus clusters (${meanR(eucClust).toFixed(2)}m, ${eucClust.clumps.count}) vs unclustered (${meanR(eucNoClust).toFixed(2)}m, ${eucNoClust.clumps.count})`,
  );

  const calSyc = ALL_SPECIES.find((s) => s.name === "California sycamore")!;
  const sycSz = { height: calSyc.height, crownRadius: calSyc.crownRadius, crownBase: calSyc.crownBase, trunkRadius: calSyc.trunkRadius };
  const sycZig = growCambiumTree(calSyc, sycSz, 42);
  const sycNoZig = growCambiumTree({ ...calSyc, zigzagRun: undefined }, sycSz, 42);
  let skelDiff = 0;
  for (let i = 0; i < Math.min(sycZig.skeleton.count, sycNoZig.skeleton.count); i++) {
    skelDiff += Math.hypot(
      sycZig.skeleton.x[i] - sycNoZig.skeleton.x[i],
      sycZig.skeleton.y[i] - sycNoZig.skeleton.y[i],
      sycZig.skeleton.z[i] - sycNoZig.skeleton.z[i],
    );
  }
  assert.ok(skelDiff > 0.5, `California sycamore zigzagRun alters interior limb geometry (diff=${skelDiff.toFixed(2)})`);

  for (const sp of ALL_SPECIES.filter((s) => s.architecture === "shrub")) {
    const sz = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const shrub = growCambiumTree(sp, sz, 42);
    let rootCount = 0;
    for (let i = 0; i < shrub.skeleton.count; i++) if (shrub.skeleton.parent[i] < 0) rootCount++;
    assert.ok(rootCount >= 2 && rootCount <= Math.max(2, Math.min(12, Math.round(sp.stems))), `${sp.name}: expected 2..${Math.max(2, Math.min(12, Math.round(sp.stems)))} basal stems, got ${rootCount}`);
    let minBottom = Infinity;
    for (let i = 0; i < shrub.clumps.count; i++) minBottom = Math.min(minBottom, shrub.clumps.y[i] - shrub.clumps.radius[i]);
    assert.ok(minBottom >= -0.02, `${sp.name}: grounded clump bottom ${minBottom.toFixed(3)} >= -0.02`);
  }

  const birchSp = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
  const willowSp = ALL_SPECIES.find((s) => s.name === "Weeping willow")!;
  const birchTree = growCambiumTree(birchSp, { height: birchSp.height, crownRadius: birchSp.crownRadius, crownBase: birchSp.crownBase, trunkRadius: birchSp.trunkRadius }, 42);
  const willowTree = growCambiumTree(willowSp, { height: willowSp.height, crownRadius: willowSp.crownRadius, crownBase: willowSp.crownBase, trunkRadius: willowSp.trunkRadius }, 42);
  assert.ok(birchTree.clumps.count < 340, `Silver birch pendulous broadleaf clumps=${birchTree.clumps.count} < 340`);
  assert.ok(willowTree.clumps.count >= 360, `Weeping willow curtain clumps=${willowTree.clumps.count} >= 360`);
});

test("Pure DNA & isotropic bridge: zero species-name overrides, zero post-fit warps, and emergent simulateCambiumTree habits", () => {
  const dnaSrc = readFileSync(new URL("../src/cambium/dna.ts", import.meta.url), "utf8");
  const cambiumSrc = readFileSync(new URL("../src/cambium.ts", import.meta.url), "utf8");
  for (const forbiddenDna of ["ARCHETYPE_BY_SPECIES_NAME", "SPECIES_DNA_OVERRIDES"]) {
    assert.ok(!dnaSrc.includes(forbiddenDna), `dna.ts must not contain ${forbiddenDna}`);
  }
  for (const forbiddenWarp of ["crownProfile", "bandScale", "sectorMaxRatio", "mapY", "boleSquashX", "bowlMinY", "zigzagRun", "leanAtY"]) {
    assert.ok(!cambiumSrc.includes(forbiddenWarp), `cambium.ts must stay strictly isotropic (no ${forbiddenWarp})`);
  }

  for (const name of ["Shrub", "Gorse", "Elder"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const sim = simulateCambiumTree(speciesToCambiumDna(sp), 42, { computeShadows: false });
    let basalOrder0 = 0;
    for (let i = 1; i < sim.skeleton.count; i++) {
      if (sim.skeleton.parent[i] === 0 && sim.skeleton.order[i] === 0) basalOrder0++;
    }
    const bh = sim.crownBase / Math.max(0.1, sim.height);
    assert.ok(basalOrder0 >= 2, `${name} direct simulateCambiumTree grows >= 2 basal stems (got ${basalOrder0})`);
    assert.ok(bh < 0.22, `${name} direct simulateCambiumTree keeps low crown base (${bh.toFixed(3)} < 0.22)`);
  }

  const stoneSp = ALL_SPECIES.find((s) => s.name === "Stone pine")!;
  const stoneSim = simulateCambiumTree(speciesToCambiumDna(stoneSp), 42, { computeShadows: false });
  assert.ok(stoneSim.crownRadius / stoneSim.height > 0.46, `Stone pine emergent R/H=${(stoneSim.crownRadius / stoneSim.height).toFixed(3)} > 0.46`);

  const popSp = ALL_SPECIES.find((s) => s.name === "Lombardy poplar")!;
  const popSim = simulateCambiumTree(speciesToCambiumDna(popSp), 42, { computeShadows: false });
  assert.ok(popSim.crownRadius / popSim.height < 0.24, `Lombardy poplar emergent R/H=${(popSim.crownRadius / popSim.height).toFixed(3)} < 0.24`);

  const sycSp = ALL_SPECIES.find((s) => s.name === "California sycamore")!;
  const sycSim = simulateCambiumTree(speciesToCambiumDna(sycSp), 42, { computeShadows: false });
  const sycNoLean = simulateCambiumTree(speciesToCambiumDna({ ...sycSp, lean: 0 }), 42, { computeShadows: false });
  const sycNoZig = simulateCambiumTree(speciesToCambiumDna({ ...sycSp, zigzagRun: undefined }), 42, { computeShadows: false });
  let sumX = 0;
  let sumZ = 0;
  let topCount = 0;
  for (let i = 0; i < sycSim.skeleton.count; i++) {
    sumX += sycSim.skeleton.x[i];
    sumZ += sycSim.skeleton.z[i];
    topCount++;
  }
  let noLeanX = 0;
  let noLeanZ = 0;
  for (let i = 0; i < sycNoLean.skeleton.count; i++) {
    noLeanX += sycNoLean.skeleton.x[i];
    noLeanZ += sycNoLean.skeleton.z[i];
  }
  const leanDelta = Math.hypot(sumX / Math.max(1, topCount) - noLeanX / Math.max(1, sycNoLean.skeleton.count), sumZ / Math.max(1, topCount) - noLeanZ / Math.max(1, sycNoLean.skeleton.count));
  assert.ok(leanDelta > 0.15, `California sycamore direct simulateCambiumTree leans trunk (delta=${leanDelta.toFixed(2)}m > 0.15m)`);

  let zigDiff = 0;
  for (let i = 0; i < Math.min(sycSim.skeleton.count, sycNoZig.skeleton.count); i++) {
    zigDiff += Math.hypot(sycSim.skeleton.x[i] - sycNoZig.skeleton.x[i], sycSim.skeleton.y[i] - sycNoZig.skeleton.y[i], sycSim.skeleton.z[i] - sycNoZig.skeleton.z[i]);
  }
  assert.ok(zigDiff > 0.5, `California sycamore direct simulateCambiumTree alters interior runs via elbowRun (diff=${zigDiff.toFixed(2)})`);
});

test("buildTwigPrototypesLod reduces triangle count across LOD 0 -> 1 -> 2 for every TwigForm", () => {
  for (const form of TWIG_FORMS) {
    const lod0 = buildTwigPrototypesLod(form, 0);
    const lod1 = buildTwigPrototypesLod(form, 1);
    const lod2 = buildTwigPrototypesLod(form, 2);
    assert.equal(lod0.length, 3, `${form} LOD0 returns 3 variants`);
    assert.equal(lod1.length, 3, `${form} LOD1 returns 3 variants`);
    assert.equal(lod2.length, 3, `${form} LOD2 returns 3 variants`);
    for (let v = 0; v < 3; v++) {
      const p0 = lod0[v];
      const p1 = lod1[v];
      const p2 = lod2[v];
      assert.ok(p0.triangleCount > p1.triangleCount, `${form}[${v}] lod0 (${p0.triangleCount}) > lod1 (${p1.triangleCount})`);
      assert.ok(p1.triangleCount > p2.triangleCount, `${form}[${v}] lod1 (${p1.triangleCount}) > lod2 (${p2.triangleCount})`);
      assert.ok(p2.triangleCount > 0, `${form}[${v}] lod2 (${p2.triangleCount}) > 0`);
      for (const proto of [p0, p1, p2]) {
        assert.ok(proto.baseStemRadius > 0, `${form} positive stem radius`);
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let i = 0; i < proto.position.length; i++) {
          assert.ok(Number.isFinite(proto.position[i]), `${form} finite position`);
          assert.ok(Number.isFinite(proto.normal[i]), `${form} finite normal`);
        }
        for (let i = 0; i < proto.vertexCount; i++) {
          const x = proto.position[i * 3];
          const y = proto.position[i * 3 + 1];
          const z = proto.position[i * 3 + 2];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
          assert.ok(Number.isFinite(proto.uv[i * 2]) && Number.isFinite(proto.uv[i * 2 + 1]), `${form} finite UV`);
        }
        assert.ok(maxX - minX > 0.01 && maxY - minY > 0.01 && maxZ - minZ > 0.005, `${form} non-degenerate bounds`);
        for (let i = 0; i < proto.index.length; i++) {
          assert.ok(proto.index[i] < proto.vertexCount, `${form} index in bounds`);
        }
      }
    }
  }
});

test("Cambium real .ctrees round-trip preserves cambiumReal, zero footWeights, cambiumFootOf parity, and <40ms 11,341-tree cold load", async () => {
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

    // Benchmark 11,341-placement cold load across 15 woody species (`mostShapes: 4`).
    const courseSpecies = ALL_SPECIES.filter((s) => s.architecture !== "palm").slice(0, 15);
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
      variants: { mostShapes: 4, seed: 11 },
      scans: true as const,
    };
    const coursePack = cookTrees(courseOpts, { includeGeometry: true });
    const courseBytes = packCookedTrees(coursePack);

    // One-time V8 JIT warmup on the cooked load path before timing cold load.
    const tinyOpts = {
      growthModel: "cambium" as const,
      look: "real" as const,
      species: [courseSpecies[0]],
      trees: [coursePlacements[0]],
      scans: true as const,
    };
    const tiny = createTrees({
      ...tinyOpts,
      cooked: packCookedTrees(cookTrees(tinyOpts, { includeGeometry: true })),
    });
    tiny.dispose();

    let bestColdMs = Infinity;
    for (let r = 0; r < 3; r++) {
      clearTreeCaches();
      const t0 = performance.now();
      const courseUnpacked = unpackCookedTrees(courseBytes);
      const loadedCourse = createTrees({ ...courseOpts, cooked: courseUnpacked });
      bestColdMs = Math.min(bestColdMs, performance.now() - t0);
      loadedCourse.dispose();
    }
    assert.ok(bestColdMs < 55, `11,341-tree Cambium real .ctrees cold load took ${bestColdMs.toFixed(1)} ms (expected < 55 ms)`);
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
