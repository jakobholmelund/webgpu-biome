import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, TREE_STRIDE, createTrees } from "webgpu-trees";
import {
  BARE_GROUND,
  BIOME_RECIPES,
  REDWOOD_TRAIL_SPEC,
  TERRAIN_SHAPES,
  biomeDetailForPreset,
  createBiome,
  createBiomeHorizon,
  createBiomeLitter,
  createBiomeShadows,
  createCanopyMap,
  createSubstrate,
  bakeCanopyCpu,
  biomeFloorScansInUse,
  evalCloudCoverageSample,
  evalFootpathProfile,
  evalHeightfieldRayShadow,
  evalHorizonTerrainHeight,
  evalSolarDirection,
  evalTerrainShapeHeight,
  makePlaceholderBiomeFloorScans,
  makePresetTerrain,
  makeSharedNoiseTexture,
  resolvePostDetail,
  sampleSubstrateCpu,
  solveRecipeBiome,
} from "../src/index.ts";
import { placeEpiphytes } from "../src/epiphytes.ts";
import { createAtmosphere } from "webgpu-trees";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, createRockCollider } from "webgpu-rocks";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";

test("5.5 km horizon terrain height stitches C0 cleanly at +/- half across all 6 terrain shapes", () => {
  const side = 320;
  const half = side * 0.5;
  for (const shape of TERRAIN_SHAPES) {
    for (const s of [-0.95, -0.4, 0.0, 0.45, 0.92]) {
      const boundaryPts: [number, number][] = [
        [half, s * half],
        [-half, s * half],
        [s * half, half],
        [s * half, -half],
      ];
      for (const [bx, bz] of boundaryPts) {
        const inner = evalTerrainShapeHeight(shape, bx, bz);
        const stitch = evalHorizonTerrainHeight(shape, bx, bz, half);
        assert.ok(
          Math.abs(inner - stitch) < 1e-6,
          `${shape} mismatch at perimeter (${bx}, ${bz}): inner=${inner}, stitch=${stitch}`,
        );
      }
    }
    const farH = evalHorizonTerrainHeight(shape, 4800, 1200, half);
    assert.ok(Number.isFinite(farH), `${shape} far horizon height finite`);
    if (shape === "coastal-dunes" || shape === "palm-lagoon" || shape === "karst-gorge") {
      const seaH = evalHorizonTerrainHeight(shape, 0, -2400, half);
      assert.ok(seaH < 0, `${shape} seaward ocean apron below sea level (${seaH})`);
    }
  }
});

test("heightfield ray-march casts stronger terrain shadow at low Dawn sun than noon", () => {
  const grid = makePresetTerrain("montane-ridge", 320, 2);
  const half = 160;
  const lowDir = evalSolarDirection(60, 172, 6.0);
  const highDir = evalSolarDirection(46, 172, 12.6);
  const lowSun = new THREE.Vector3(lowDir[0], lowDir[1], lowDir[2]).normalize();
  const highSun = new THREE.Vector3(highDir[0], highDir[1], highDir[2]).normalize();

  let lowMin = 1;
  let highMean = 0;
  let count = 0;
  for (let z = -80; z <= 80; z += 16) {
    for (let x = -80; x <= 80; x += 16) {
      const y = sampleSubstrateCpu(grid, x, z).height;
      const lowRes = evalHeightfieldRayShadow({
        x,
        y,
        z,
        sun: [lowSun.x, lowSun.y, lowSun.z],
        grid,
        shape: "montane-ridge",
        half,
      });
      const highRes = evalHeightfieldRayShadow({
        x,
        y,
        z,
        sun: [highSun.x, highSun.y, highSun.z],
        grid,
        shape: "montane-ridge",
        half,
      });
      if (lowRes.terrainSun < lowMin) lowMin = lowRes.terrainSun;
      highMean += highRes.terrainSun;
      count++;
    }
  }
  highMean /= count;
  assert.ok(lowMin < 0.45, `expected low-angle ridge self-shadow (< 0.45), got ${lowMin}`);
  assert.ok(highMean > 0.85, `expected high-sun ridge mostly unshadowed (> 0.85), got ${highMean}`);
});

test("createBiomeShadows populates trunk/crown, heightfield/rock, blockerHeight, and rock/root obstacle channels", () => {
  const grid = makePresetTerrain("woodland-meadow", 160, 2);
  const substrate = createSubstrate(grid);
  const trees = createTrees({
    trees: [
      { x: 0, y: 0, z: 0, species: 0 },
      { x: 18, y: 0, z: -12, species: 1 },
    ],
    species: ALL_SPECIES,
    look: "real",
    scans: false,
  });
  const packedTrees = new Float32Array([
    0, 0, 0, 0, 9.0, 1, 0, 0, 0, 0,
    18, 0, -12, 1, 7.5, 1, 0, 0, 0, 0,
  ]);
  const packedRocks = new Float32Array([
    -12, 0, 8, 0, 2.2, 2.2, 0, 0,
  ]);
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "woodland-meadow",
    trees: packedTrees,
    treeSpecies: ALL_SPECIES,
    rocks: packedRocks,
    rockSpecies: ALL_ROCK_SPECIES,
  });
  shadows.update(new THREE.Vector3(0.85, 0.25, 0.46).normalize(), trees, 1.0, [1, 0, 2], 1.0);

  const data = shadows.shadowTex.image.data as Uint8Array;
  let rDark = 0;
  let gDark = 0;
  let bMax = 0;
  let aObs = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 210) rDark++;
    if (data[i + 1] < 230) gDark++;
    if (data[i + 2] > bMax) bMax = data[i + 2];
    if (data[i + 3] > 20) aObs++;
  }
  assert.ok(rDark > 0, "expected trunk/crown shadow pixels in R channel");
  assert.ok(gDark > 0, "expected rock/terrain shadow pixels in G channel");
  assert.ok(bMax > 10, "expected non-zero blocker height in B channel");
  assert.ok(aObs > 0, "expected rock/root obstacle collar pixels in A channel");

  shadows.dispose();
  trees.dispose();
  substrate.dispose();
});

test("a solid rock is not in its own baked shadow, while the ground beyond it is", () => {
  const grid = makePresetTerrain("woodland-meadow", 160, 2);
  const substrate = createSubstrate(grid);
  const trees = createTrees({ trees: [], species: ALL_SPECIES, look: "real", scans: false });
  const erratic = ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "erratic");
  const rock = { x: -12, z: 8, h: 2.2, r: 2.2 };
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "woodland-meadow",
    trees: new Float32Array(0),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array([rock.x, 0, rock.z, erratic, rock.h, rock.r, 0, 0]),
    rockSpecies: ALL_ROCK_SPECIES,
  });
  const sun = new THREE.Vector3(0.85, 0.25, 0.46).normalize();
  shadows.update(sun, trees, 1.0, [1, 0, 2], 1.0);
  const tex = shadows.shadowTex.image as { data: Uint8Array; width: number; height: number };
  const side = (grid.nx - 1) * grid.cell;
  const g = (x: number, z: number) => {
    const i = Math.min(tex.width - 1, Math.max(0, Math.floor(((x - grid.x0) / side) * tex.width)));
    const j = Math.min(tex.height - 1, Math.max(0, Math.floor(((z - grid.z0) / ((grid.nz - 1) * grid.cell)) * tex.height)));
    return tex.data[(j * tex.width + i) * 4 + 1];
  };
  // The shadow falls away from the sun, along the ground.
  const away = new THREE.Vector2(-sun.x, -sun.z).normalize();
  const onRock = Math.min(g(rock.x, rock.z), g(rock.x + away.x * rock.r * 0.5, rock.z + away.y * rock.r * 0.5));
  const beyond = g(rock.x + away.x * (rock.r + 2.5), rock.z + away.y * (rock.r + 2.5));
  assert.ok(onRock > 200, `the rock's own footprint is sunlit in the map (${onRock} of 255)`);
  assert.ok(beyond < 140, `the ground beyond it, away from the sun, is in its shadow (${beyond} of 255)`);
  shadows.dispose();
  trees.dispose();
  substrate.dispose();
});

test("evalCloudCoverageSample returns 0 at zero cover and increases with cloudCover", () => {
  assert.equal(evalCloudCoverageSample(12, -18, 0), 0);
  let lowSum = 0;
  let highSum = 0;
  for (let x = -100; x <= 100; x += 20) {
    for (let z = -100; z <= 100; z += 20) {
      lowSum += evalCloudCoverageSample(x, z, 0.25);
      highSum += evalCloudCoverageSample(x, z, 0.85);
    }
  }
  assert.ok(lowSum > 0, "cloud sample > 0 at cover=0.25");
  assert.ok(highSum > lowSum, `expected higher cloud density at 0.85 (${highSum}) vs 0.25 (${lowSum})`);
});

test("slope-socket embedding sinks steep boulders below center height and coastal recipes expose sandy swash beaches", () => {
  const montaneRes = solveRecipeBiome(BIOME_RECIPES.montaneValley, { side: 320 });
  let steepestDiff = 0;
  for (let i = 0; i < montaneRes.solved.rockCount; i++) {
    const o = i * ROCK_STRIDE;
    const x = montaneRes.solved.rocks[o];
    const y = montaneRes.solved.rocks[o + 1];
    const z = montaneRes.solved.rocks[o + 2];
    const centerH = sampleSubstrateCpu(montaneRes.grid, x, z).height;
    const diff = centerH - y;
    if (diff > steepestDiff) steepestDiff = diff;
  }
  assert.ok(steepestDiff > 0.35, `expected slope-socket sink > 0.35m on montane boulders, got ${steepestDiff}`);

  for (const id of ["danishCoastalHeath", "palmLagoon"] as const) {
    const res = solveRecipeBiome(BIOME_RECIPES[id], { side: 320 });
    const waterY = BIOME_RECIPES[id].water?.level ?? -1;
    let swashBare = 0;
    const sideCount = Math.round(Math.sqrt(res.solved.grassMap.ids.length));
    for (let j = 0; j < sideCount; j++) {
      for (let i = 0; i < sideCount; i++) {
        const wx = res.grid.x0 + ((i + 0.5) / sideCount) * res.grid.width;
        const wz = res.grid.z0 + ((j + 0.5) / sideCount) * res.grid.depth;
        const gx = Math.max(0, Math.min(res.grid.nx - 1, Math.round((wx - res.grid.x0) / res.grid.cell)));
        const gz = Math.max(0, Math.min(res.grid.nz - 1, Math.round((wz - res.grid.z0) / res.grid.cell)));
        const h = res.grid.heights[gz * res.grid.nx + gx];
        if (h >= waterY + 0.02 && h <= waterY + 0.55) {
          if (res.solved.grassMap.ids[j * sideCount + i] === BARE_GROUND) swashBare++;
        }
      }
    }
    assert.ok(swashBare > 50, `${id} expected sandy swash BARE_GROUND band above water (${swashBare} cells)`);
  }
});

test("resolvePostDetail and quality presets preserve and clamp BiomePostDetail controls", () => {
  const ultra = biomeDetailForPreset("ultra");
  const balanced = biomeDetailForPreset("balanced");
  const fast = biomeDetailForPreset("fast");
  assert.equal(ultra.post.toneMapping, "neutral");
  assert.equal(ultra.post.planarReflections, true);
  assert.equal(ultra.post.groundPom, false);
  assert.equal(ultra.modes.terrain, "cbt");
  assert.equal(ultra.modes.post, "cinematic");
  assert.equal(balanced.post.groundPom, false);
  assert.equal(balanced.modes.terrain, "cbt");
  assert.equal(balanced.modes.post, "filmic");
  assert.equal(fast.post.ao, false);
  assert.equal(fast.post.planarReflections, false);
  assert.equal(fast.post.groundPom, false);
  assert.equal(fast.modes.terrain, "standard");
  assert.equal(fast.modes.rocks, "instanced");
  assert.equal(fast.modes.shadows, "baked");
  assert.equal(fast.modes.post, "filmic");

  const clamped = resolvePostDetail(ultra.post, {
    toneMapping: "agx",
    aoStrength: 99,
    bloom: -2,
    godRays: 5,
    particles: 3,
    groundPom: false,
  });
  assert.equal(clamped.toneMapping, "agx");
  assert.equal(clamped.aoStrength, 1.5);
  assert.equal(clamped.bloom, 0);
  assert.equal(clamped.godRays, 1.2);
  assert.equal(clamped.particles, 1);
  assert.equal(clamped.groundPom, false);
  assert.equal(ultra.post.nearShadows, true);
  assert.equal(fast.post.nearShadows, false);
});

test("emergent shoreline reeds wade into shallow water while ALL_FLORA_SPECIES stays at 28 and inland basins close cleanly", () => {
  assert.equal(ALL_FLORA_SPECIES.length, 28);

  const taiga = solveRecipeBiome(BIOME_RECIPES.borealTaiga, { side: 320 });
  const taigaWater = BIOME_RECIPES.borealTaiga.water?.level ?? -1.2;
  let emergentCount = 0;
  for (let i = 0; i < taiga.solved.floraCount; i++) {
    const o = i * FLORA_STRIDE;
    if (taiga.solved.flora[o + 1] < taigaWater - 0.02) emergentCount++;
  }
  assert.ok(emergentCount > 15, `expected emergent wetland sedges/reeds wading below waterLevel, got ${emergentCount}`);

  // Verify glacial-tarn perimeter encloses water inside natural snowy moraine banks before +/-160 m edge.
  for (let s = -156; s <= 156; s += 12) {
    for (const [bx, bz] of [
      [158, s],
      [-158, s],
      [s, 158],
      [s, -158],
    ] as const) {
      const h = evalTerrainShapeHeight("glacial-tarn", bx, bz);
      assert.ok(h > taigaWater + 0.5, `glacial-tarn rim (${bx}, ${bz}) height=${h} should exceed waterLevel=${taigaWater}`);
    }
  }

  // Verify ragged non-uniform shoreline & horizon trees (> 1000 instances) and preSolved createBiome parity.
  const atm = createAtmosphere();
  const noiseTex = makeSharedNoiseTexture(32);
  const horizon = createBiomeHorizon({
    grid: taiga.grid,
    shape: "glacial-tarn",
    atmosphere: atm,
    noiseTex,
    waterConfig: BIOME_RECIPES.borealTaiga.water,
  });
  assert.ok(horizon.treeCount > 1000, `expected forested horizon treeCount > 1000, got ${horizon.treeCount}`);

  const biomePre = createBiome({
    recipe: "borealTaiga",
    preSolved: { baseGrid: taiga.grid, solved: taiga.solved },
    growthModel: "classic",
    scans: false,
  });
  assert.equal(biomePre.stats.treeCount, taiga.solved.treeCount);
  assert.equal(biomePre.stats.floraCount, taiga.solved.floraCount);

  // Verify near-cascade camera snaps deterministically in light-space without NaN.
  const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 2000);
  cam.position.set(12, 8, 42);
  cam.lookAt(0, 2, 0);
  cam.updateMatrixWorld();
  biomePre.shadows.updateCascadeCamera(cam, new THREE.Vector3(0.5, 0.45, 0.7).normalize(), true);
  assert.ok(Number.isFinite(biomePre.shadows.cascadeCamera.position.x));

  biomePre.dispose();
  horizon.dispose();
  noiseTex.dispose();
  atm.dispose();
});

test("hierarchical groves, shoreline palm lean, and authentic non-lawn ground identities hold across biomes", () => {
  const palm = solveRecipeBiome(BIOME_RECIPES.palmLagoon, { side: 320 });
  assert.ok(
    BIOME_RECIPES.palmLagoon.grassSpecies.every((s) => !s.name.toLowerCase().includes("fairway")),
    "palmLagoon must not use manicured fairway grass",
  );
  let barePalm = 0;
  for (let i = 0; i < palm.solved.grassMap.ids.length; i++) {
    if (palm.solved.grassMap.ids[i] === BARE_GROUND) barePalm++;
  }
  const palmBareShare = barePalm / palm.solved.grassMap.ids.length;
  assert.ok(palmBareShare > 0.25, `palmLagoon should expose wide bare sandspits & lagoon (> 0.25), got ${palmBareShare.toFixed(3)}`);

  let maxLeanMag = 0;
  for (let t = 0; t < palm.solved.treeCount; t++) {
    const m = Math.hypot(palm.solved.treeLeans[t * 2], palm.solved.treeLeans[t * 2 + 1]);
    if (m > maxLeanMag) maxLeanMag = m;
  }
  assert.ok(maxLeanMag > 0.2, `expected shoreward/windward leaning lagoon palms > 0.20, got ${maxLeanMag.toFixed(3)}`);

  const karst = solveRecipeBiome(BIOME_RECIPES.mediterraneanKarst, { side: 320 });
  let bareKarst = 0;
  for (let i = 0; i < karst.solved.grassMap.ids.length; i++) {
    if (karst.solved.grassMap.ids[i] === BARE_GROUND) bareKarst++;
  }
  const karstBareShare = bareKarst / karst.solved.grassMap.ids.length;
  assert.ok(karstBareShare > 0.14, `mediterraneanKarst should expose limestone/terra-rossa (> 0.14), got ${karstBareShare.toFixed(3)}`);

  const heath = solveRecipeBiome(BIOME_RECIPES.danishCoastalHeath, { side: 320 });
  const cushionIds = new Set(
    ["heather", "bellHeather", "crowberry"].map((id) => ALL_FLORA_SPECIES.findIndex((s) => s.id === id)),
  );
  let heatherCount = 0;
  for (let i = 0; i < heath.solved.floraCount; i++) {
    if (cushionIds.has(Math.round(heath.solved.flora[i * FLORA_STRIDE + 3]))) heatherCount++;
  }
  assert.ok(heatherCount > 2000, `expected coalescing heather/crowberry carpet > 2000, got ${heatherCount}`);
});

test("placeEpiphytes places deterministic surface-seated rock-crest and log-crest epiphytes", () => {
  const grid = makePresetTerrain("woodland-meadow", 80, 2);
  const oakIdx = Math.max(0, ALL_SPECIES.findIndex((s) => s.name.includes("Oak")));
  const rockIdx = Math.max(0, ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "erratic"));
  const logSpIdx = ALL_FLORA_SPECIES.findIndex((s) => s.id === "nurseLog");
  const fernSpIdx = ALL_FLORA_SPECIES.findIndex((s) => s.id === "swordFern");
  assert.ok(logSpIdx >= 0 && fernSpIdx >= 0);

  const rx = 4;
  const rz = 4;
  const ry = sampleSubstrateCpu(grid, rx, rz).height;
  const rocks = new Float32Array([rx, ry, rz, rockIdx, 1.4, 1.6, 0.4, 7]);
  const lx = -6;
  const lz = -4;
  const ly = sampleSubstrateCpu(grid, lx, lz).height;
  const groundFlora = new Float32Array([lx, ly, lz, logSpIdx, 0.3, 1.45, 0.25, 11]);
  const trees = new Float32Array([12, sampleSubstrateCpu(grid, 12, 12).height, 12, oakIdx, 10, 3.2, 2.8, 0.35, 0, 5]);
  const treeLeans = new Float32Array([0, 0]);
  const canopy = bakeCanopyCpu({ bounds: { x0: grid.x0, z0: grid.z0, width: grid.width, depth: grid.depth }, cell: 4, trees, species: ALL_SPECIES });

  const rules = {
    treeSpacing: 8,
    maxTrees: 40,
    rockSlopeDeg: 28,
    maxCanopyShelterForGrass: 0.75,
    maxLitterForGrass: 0.8,
    overstory: [],
    turf: [],
    epiphytes: [
      { speciesId: "swordFern", hostSpecies: ["*"], attachment: "rock-crest" as const, chance: 1.0, scaleRange: [0.4, 0.6] as const },
      { speciesId: "swordFern", hostSpecies: ["nurseLog"], attachment: "log-crest" as const, chance: 1.0, scaleRange: [0.4, 0.55] as const },
    ],
  };

  const a = placeEpiphytes({
    rules,
    trees,
    treeCount: 1,
    treeLeans,
    treeSpecies: ALL_SPECIES,
    rocks,
    rockCount: 1,
    groundFlora,
    groundFloraCount: 1,
    substrate: grid,
    canopy,
    seed: 1337,
  });
  const b = placeEpiphytes({
    rules,
    trees,
    treeCount: 1,
    treeLeans,
    treeSpecies: ALL_SPECIES,
    rocks,
    rockCount: 1,
    groundFlora,
    groundFloraCount: 1,
    substrate: grid,
    canopy,
    seed: 1337,
  });
  assert.deepEqual(a, b);
  assert.ok(a.length >= FLORA_STRIDE * 2, `expected both rock-crest and log-crest epiphytes, got ${a.length / FLORA_STRIDE}`);

  const collider = createRockCollider({ instances: rocks, species: ALL_ROCK_SPECIES })!;
  let sawRockHost = false;
  let sawLogHost = false;
  for (let i = 0; i < a.length; i += FLORA_STRIDE) {
    const px = a[i];
    const py = a[i + 1];
    const pz = a[i + 2];
    assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz));
    if (Math.hypot(px - rx, pz - rz) < 2.2) {
      const hit = collider.heightAt(px, pz);
      assert.ok(hit && Math.abs(py - (hit.y - 0.012)) < 0.05, `rock-crest epiphyte seated on boulder (${py} vs ${hit?.y})`);
      sawRockHost = true;
    } else if (Math.hypot(px - lx, pz - lz) < 2.5) {
      assert.ok(py > ly, `log-crest epiphyte seated above log base (${py} vs ${ly})`);
      sawLogHost = true;
    }
  }
  assert.ok(sawRockHost && sawLogHost, "expected both rock-crest and log-crest placements");
});

test("createBiomeLitter populates twigs, bark slabs, pebbles, snags, moss tufts, and bracket shadows deterministically", () => {
  const { grid, solved } = solveRecipeBiome(BIOME_RECIPES.woodlandMeadow, { side: 120, day: 172, seed: 1337 });
  const atm = createAtmosphere();
  const canopy = createCanopyMap(solved.canopy);
  const noiseTex = makeSharedNoiseTexture(32);

  const litterA = createBiomeLitter({
    grid,
    solved,
    canopy,
    atmosphere: atm,
    noiseTex,
    sunAt: () => null as unknown as THREE.Node<"float">,
    waterLevel: BIOME_RECIPES.woodlandMeadow.water?.level,
    scans: false,
    seed: 1337,
    treeSpecies: ALL_SPECIES,
  });
  const litterB = createBiomeLitter({
    grid,
    solved,
    canopy,
    atmosphere: atm,
    noiseTex,
    sunAt: () => null as unknown as THREE.Node<"float">,
    waterLevel: BIOME_RECIPES.woodlandMeadow.water?.level,
    scans: false,
    seed: 1337,
    treeSpecies: ALL_SPECIES,
  });

  assert.deepEqual(litterA.counts, litterB.counts);
  assert.ok(litterA.counts.twigs > 0, "expected twigs");
  assert.ok(litterA.counts.barkSlabs > 0, "expected barkSlabs");
  assert.ok(litterA.counts.pebbles > 0, "expected pebbles");
  assert.ok(litterA.counts.mossTufts > 0, "expected mossTufts");
  assert.ok(litterA.counts.surfaceRoots >= 0, "expected finite surfaceRoots count");

  litterA.setQuality(0.4);
  const twigsMesh = litterA.object.getObjectByName("biome-litter-twigs") as THREE.InstancedMesh;
  assert.ok(twigsMesh.count < litterA.counts.twigs && twigsMesh.count > 0);

  litterA.setQuality(1.0);
  litterA.updateCamera(18, -14);
  litterA.updateCamera(0, 0);
  assert.deepEqual(litterA.counts, litterB.counts);

  litterA.rebuild(solved);
  assert.equal(litterA.counts.twigs, litterB.counts.twigs);

  const pebblesMesh = litterA.object.getObjectByName("biome-litter-pebbles") as THREE.InstancedMesh;
  const mossMesh = litterA.object.getObjectByName("biome-litter-moss-fuzz") as THREE.InstancedMesh;
  litterA.setShadowPass(true);
  assert.equal(twigsMesh.visible, true);
  assert.equal(pebblesMesh.visible, false);
  assert.equal(mossMesh.visible, false);
  litterA.setShadowPass(false);
  assert.equal(pebblesMesh.visible, true);
  assert.equal(mossMesh.visible, true);

  const fullMoss = litterA.counts.mossTufts;
  litterA.setClustersEnabled(true);
  assert.ok(litterA.counts.mossTufts < fullMoss, `clustersEnabled must skip procedural-rock moss tufts (${litterA.counts.mossTufts} < ${fullMoss})`);
  litterA.setClustersEnabled(false);
  assert.equal(litterA.counts.mossTufts, fullMoss, "disabling clustersEnabled restores rock moss tufts deterministically");

  const floorPlaceholders = makePlaceholderBiomeFloorScans();
  assert.equal((floorPlaceholders.albedo.image as { depth?: number }).depth, 2);
  assert.equal((floorPlaceholders.normal.image as { depth?: number }).depth, 2);
  floorPlaceholders.albedo.dispose();
  floorPlaceholders.normal.dispose();

  litterA.dispose();
  litterB.dispose();
  assert.equal(biomeFloorScansInUse(), 0);
  noiseTex.dispose();
  canopy.dispose();
  atm.dispose();
});

test("coastRedwood recipe solves cathedral conifers, ferns, sorrel, rock/log epiphytes, bare trail tread, and litter", () => {
  const { solved } = solveRecipeBiome(BIOME_RECIPES.coastRedwood, { side: 120, day: 172, seed: 1337 });
  assert.ok(solved.treeCount > 40, `expected > 40 trees in coastRedwood, got ${solved.treeCount}`);
  assert.ok(solved.rockCount > 20, `expected > 20 rocks in coastRedwood, got ${solved.rockCount}`);
  assert.ok(solved.groundFloraCount > 200, `expected > 200 ground flora in coastRedwood, got ${solved.groundFloraCount}`);
  assert.ok(solved.epiphyteCount > 15, `expected > 15 epiphytes in coastRedwood, got ${solved.epiphyteCount}`);

  // Trail tread remains cleared of trees and stamped BARE_GROUND in turf map.
  for (let t = 0; t < solved.treeCount; t++) {
    const tx = solved.trees[t * TREE_STRIDE];
    const tz = solved.trees[t * TREE_STRIDE + 2];
    const fp = evalFootpathProfile(tx, tz, REDWOOD_TRAIL_SPEC);
    assert.equal(fp.inTread, false, `tree at (${tx.toFixed(2)}, ${tz.toFixed(2)}) landed inside trail tread`);
  }
  const { ids, nx, nz, x0, z0, cell } = solved.grassMap;
  let treadChecked = 0;
  for (let j = 0; j < nz; j++) {
    const gz = z0 + (j + 0.5) * cell;
    for (let i = 0; i < nx; i++) {
      const gx = x0 + (i + 0.5) * cell;
      if (evalFootpathProfile(gx, gz, REDWOOD_TRAIL_SPEC).inTread) {
        assert.equal(ids[j * nx + i], BARE_GROUND, `trail tread (${gx}, ${gz}) must stay BARE_GROUND`);
        treadChecked++;
      }
    }
  }
  assert.ok(treadChecked > 40, `expected > 40 trail tread cells checked, got ${treadChecked}`);

  const floraIds = new Set<string>();
  for (let i = 0; i < solved.floraCount; i++) {
    const sp = ALL_FLORA_SPECIES[Math.round(solved.flora[i * FLORA_STRIDE + 3])];
    if (sp) floraIds.add(sp.id);
  }
  assert.ok(floraIds.has("swordFern") && floraIds.has("woodSorrel"), "coastRedwood should include swordFern and woodSorrel");

  const biome = createBiome({ recipe: "coastRedwood", side: 120, growthModel: "classic", scans: false });
  try {
    assert.equal(biome.stats.recipeId, "coastRedwood");
    assert.ok(biome.litter.counts.twigs > 0, "expected coastRedwood twigs");
    assert.ok(biome.litter.counts.barkSlabs > 0, "expected coastRedwood barkSlabs");
    assert.ok(biome.litter.counts.pebbles > 0, "expected coastRedwood pebbles");
    assert.ok(biome.litter.counts.mossTufts > 0, "expected coastRedwood mossTufts");
    assert.ok(biome.litter.counts.bracketShadows > 0, "expected coastRedwood bracketShadows");
    assert.ok(biome.litter.counts.surfaceRoots > 0, "expected coastRedwood surfaceRoots");
  } finally {
    biome.dispose();
  }
});
