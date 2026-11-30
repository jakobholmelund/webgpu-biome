import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, TREE_STRIDE } from "webgpu-trees";
import { createBiomeStudio } from "../mcp/studio.ts";
import { BARE_GROUND, solveBiomeStrata } from "../src/ecotone.ts";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "../src/flora/index.ts";
import { BIOME_ECOLOGY_SPECS, DEFAULT_SOLVE_SETTINGS, solveRecipeBiome } from "../src/recipe-specs.ts";
import { ALL_ROCK_SPECIES, ROCK_SPECIES, ROCK_STRIDE, evalRockVertexWorld, makeRockGeometry } from "../src/rocks/index.ts";
import { makePresetTerrain } from "../src/substrate.ts";

test("acceptance: 320m woodlandMeadow (seed 1337) scatters diverse flora, epiphytes, and rocks across north and south", () => {
  const spec = BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const { solved } = solveRecipeBiome(spec, { side: 320, day: 172, seed: 1337 });

  const floraCounts = new Map<string, number>();
  let groundNorth = 0;
  let groundSouth = 0;
  for (let i = 0; i < solved.floraCount; i++) {
    const o = i * FLORA_STRIDE;
    const z = solved.flora[o + 2];
    const sp = ALL_FLORA_SPECIES[Math.round(solved.flora[o + 3])];
    assert.ok(sp, `valid flora species at ${i}`);
    floraCounts.set(sp.id, (floraCounts.get(sp.id) ?? 0) + 1);
    if (i < solved.groundFloraCount) {
      if (z < 0) groundNorth++;
      else groundSouth++;
    }
  }

  const rockCounts = new Map<string, number>();
  for (let i = 0; i < solved.rockCount; i++) {
    const sp = ALL_ROCK_SPECIES[Math.round(solved.rocks[i * ROCK_STRIDE + 3])];
    assert.ok(sp, `valid rock species at ${i}`);
    rockCounts.set(sp.id, (rockCounts.get(sp.id) ?? 0) + 1);
  }

  for (const fg of spec.rules.flora ?? []) {
    const c = floraCounts.get(fg.speciesId) ?? 0;
    assert.ok(c > 0, `expected > 0 instances for woodland flora "${fg.speciesId}", got ${c}`);
  }
  for (const eg of spec.rules.epiphytes ?? []) {
    const c = floraCounts.get(eg.speciesId) ?? 0;
    assert.ok(c > 0, `expected > 0 instances for woodland epiphyte "${eg.speciesId}", got ${c}`);
  }
  for (const rg of spec.rules.rocks ?? []) {
    const c = rockCounts.get(rg.speciesId) ?? 0;
    assert.ok(c > 0, `expected > 0 instances for woodland rock "${rg.speciesId}", got ${c}`);
  }

  const bluebellCount = floraCounts.get("bluebell") ?? 0;
  assert.ok(
    bluebellCount < solved.groundFloraCount * 0.35,
    `bluebells must not monopolize ground flora (${bluebellCount}/${solved.groundFloraCount})`,
  );
  assert.ok(solved.epiphyteCount > 50, `expected > 50 epiphytes, got ${solved.epiphyteCount}`);
  assert.ok(groundNorth > 100 && groundSouth > 100, `expected flora across north (${groundNorth}) and south (${groundSouth})`);

  let treeNorth = 0;
  let treeSouth = 0;
  for (let i = 0; i < solved.treeCount; i++) {
    const tz = solved.trees[i * TREE_STRIDE + 2];
    if (tz < 0) treeNorth++;
    else treeSouth++;
  }
  assert.ok(treeNorth > 50 && treeSouth > 20, `expected trees in both halves (${treeNorth} north, ${treeSouth} south)`);
});

test("acceptance: solveBiomeStrata does not mutate input SubstrateGrid and is strictly idempotent", () => {
  const spec = BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const grid = makePresetTerrain(spec.terrain, 320, DEFAULT_SOLVE_SETTINGS.terrainCell);
  const origPh = grid.soilPh.slice();
  const origFert = grid.fertility.slice();

  const a = solveBiomeStrata({
    substrate: grid,
    rules: spec.rules,
    treeSpecies: ALL_SPECIES,
    mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
    canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
    seed: DEFAULT_SOLVE_SETTINGS.seed,
  });

  // Input substrate must remain bit-for-bit untouched.
  for (let k = 0; k < grid.soilPh.length; k++) {
    assert.equal(grid.soilPh[k], origPh[k], `input soilPh[${k}] mutated`);
    assert.equal(grid.fertility[k], origFert[k], `input fertility[${k}] mutated`);
  }

  // Litter soil output must reflect real canopy enrichment vs untouched input.
  let fertDiffs = 0;
  for (let k = 0; k < a.soil.fertility.length; k++) {
    if (a.soil.fertility[k] !== origFert[k]) fertDiffs++;
  }
  assert.ok(fertDiffs > 1000, `expected litter enrichment on soil output, got ${fertDiffs} changed samples`);

  const b = solveBiomeStrata({
    substrate: grid,
    rules: spec.rules,
    treeSpecies: ALL_SPECIES,
    mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
    canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
    seed: DEFAULT_SOLVE_SETTINGS.seed,
  });

  assert.deepEqual(a.soil.soilPh, b.soil.soilPh);
  assert.deepEqual(a.soil.fertility, b.soil.fertility);
  assert.deepEqual(a.trees, b.trees);
  assert.deepEqual(a.rocks, b.rocks);
  assert.deepEqual(a.flora, b.flora);
  assert.deepEqual(a.grassMap.ids, b.grassMap.ids);
});

test("acceptance: Biome Studio MCP inspect_biome matches solveRecipeBiome bare ground and counts exactly", async () => {
  const studio = createBiomeStudio();
  for (const [id, day] of [
    ["woodlandMeadow", 172],
    ["danishCoastalHeath", 224],
  ] as const) {
    const spec = BIOME_ECOLOGY_SPECS[id];
    const direct = solveRecipeBiome(spec, { side: 320, day, seed: 1337 });

    let directBare = 0;
    for (let k = 0; k < direct.solved.grassMap.ids.length; k++) {
      if (direct.solved.grassMap.ids[k] === BARE_GROUND) directBare++;
    }
    const directBareShare = directBare / direct.solved.grassMap.ids.length;

    const res = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 101,
      method: "tools/call",
      params: { name: "inspect_biome", arguments: { recipe: id, side: 320, day, seed: 1337 } },
    });
    const out = (
      res?.result as {
        structuredContent: {
          rockCount: number;
          treeCount: number;
          groundFloraCount: number;
          epiphyteCount: number;
          floraCount: number;
          bareGroundCells: number;
          totalGrassCells: number;
          bareGroundShare: number;
        };
      }
    ).structuredContent;

    assert.equal(out.rockCount, direct.solved.rockCount);
    assert.equal(out.treeCount, direct.solved.treeCount);
    assert.equal(out.groundFloraCount, direct.solved.groundFloraCount);
    assert.equal(out.epiphyteCount, direct.solved.epiphyteCount);
    assert.equal(out.floraCount, direct.solved.floraCount);
    assert.equal(out.bareGroundCells, directBare);
    assert.equal(out.totalGrassCells, direct.solved.grassMap.ids.length);
    assert.equal(out.bareGroundShare, Number(directBareShare.toFixed(4)));
  }
});

test("acceptance: rotated cliff depth hull matches visible transform & distance fade/cull", () => {
  const cliffSp = ROCK_SPECIES.alpineSchistCrag;
  const cliffGeo = makeRockGeometry("cliff");
  const pos = cliffGeo.getAttribute("position");
  const idx = cliffGeo.getIndex()!;
  const inst = {
    x: 0,
    y: 0,
    z: 0,
    height: cliffSp.height,
    radius: cliffSp.radius,
    yaw: Math.PI / 4,
    seed: 9123,
  };

  const countHits = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    transform: (localP: [number, number, number]) => THREE.Vector3 | null,
  ): number => {
    const ray = new THREE.Ray(origin, dir);
    const hitPt = new THREE.Vector3();
    let hits = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t);
      const i1 = idx.getX(t + 1);
      const i2 = idx.getX(t + 2);
      const a = transform([pos.getX(i0), pos.getY(i0), pos.getZ(i0)]);
      const b = transform([pos.getX(i1), pos.getY(i1), pos.getZ(i1)]);
      const c = transform([pos.getX(i2), pos.getY(i2), pos.getZ(i2)]);
      if (!a || !b || !c) continue;
      if (ray.intersectTriangle(a, b, c, false, hitPt) !== null) hits++;
    }
    return hits;
  };

  const unifiedAt = (away: number) => (p: [number, number, number]) => {
    const w = evalRockVertexWorld(p, inst, cliffSp.embed, away, cliffSp.maxRange);
    return w ? new THREE.Vector3(w[0], w[1], w[2]) : null;
  };

  // Legacy broken InstancedMesh depth transform (`rotation.y = +yaw` is opposite of shader rotation) without distance fade.
  const dummy = new THREE.Object3D();
  dummy.position.set(inst.x, inst.y - inst.height * cliffSp.embed, inst.z);
  dummy.rotation.set(0, inst.yaw, 0);
  dummy.scale.set(inst.radius, inst.height, inst.radius);
  dummy.updateMatrix();
  const legacyMat = dummy.matrix;
  const legacyTransform = (p: [number, number, number]) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(legacyMat);

  // Shoot rays from a camera at (0, 1.35, 12) across angles beside the rotated cliff edge
  // so at least one line of sight to an adjacent tree clears the unified cliff (`0` hits)
  // where the legacy opposite-yaw depth transform spuriously occluded it (`> 0` hits).
  let mismatchFound = false;
  for (let tx = -4.5; tx <= 4.5 && !mismatchFound; tx += 0.2) {
    const origin = new THREE.Vector3(0, 1.35, 12);
    const dir = new THREE.Vector3(tx, 1.35, -3).sub(origin).normalize();
    const uniHits = countHits(origin, dir, unifiedAt(0));
    const oldHits = countHits(origin, dir, legacyTransform);
    if (uniHits === 0 && oldHits > 0) {
      mismatchFound = true;
    }
  }
  assert.ok(mismatchFound, "expected rotated cliff edge ray where legacy opposite-yaw depth falsely occludes while unified transform clears");

  // Beyond maxRange (420 m), both visible and depth cull to null (0 hits).
  const centerDir = new THREE.Vector3(0, 0, -1);
  assert.equal(countHits(new THREE.Vector3(0, 1.2, 12), centerDir, unifiedAt(cliffSp.maxRange + 10)), 0);

  // Near far limit (away = 415 m, scale ~= 0.635), the faded crest drops below 2.0 m while un-faded depth reached ~2.78 m.
  const highOrigin = new THREE.Vector3(0, 2.15, 12);
  assert.equal(countHits(highOrigin, centerDir, unifiedAt(cliffSp.maxRange - 5)), 0, "faded cliff clears 2.15 m sightline");
  assert.ok(countHits(highOrigin, centerDir, unifiedAt(0)) > 0, "full-scale cliff blocks 2.15 m sightline up close");

  cliffGeo.dispose();
});
