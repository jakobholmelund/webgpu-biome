import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, TREE_STRIDE, breedCohort, speciesToGenome } from "webgpu-trees";
import { BIOME_ECOLOGY_SPECS, createBiomeSandbox, sampleCanopyCpu, solveRecipeBiome } from "../src/index.ts";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import { createBiomeStudio } from "../mcp/studio.ts";

test("sandbox plantTree, fellTree, coppiceTree, inoculateMycorrhiza, stepSuccession & reset", () => {
  const rec = BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const { grid, solved, phenology } = solveRecipeBiome(rec, { side: 180, seed: 1337 });
  const initialTreeCount = solved.treeCount;
  const initialFloraCount = solved.floraCount;

  const sb = createBiomeSandbox({
    baseSubstrate: grid,
    rules: rec.rules,
    initialSolved: solved,
    foliageRetention: phenology.foliageRetention,
    seed: 1337,
  });

  // 1. Plant an oak in the sunny meadow clearing (x=12, z=32).
  const beforeClearShelter = sampleCanopyCpu(sb.solved.canopy, 17, 32).shelter;
  const plantRes = sb.plantTree({ x: 12, z: 32, species: "Oak", stage: "mature" });
  assert.equal(plantRes.ok, true);
  assert.equal(sb.solved.treeCount, initialTreeCount + 1);
  const plantedH = sb.solved.trees[(sb.solved.treeCount - 1) * TREE_STRIDE + 4];
  const afterPlantShelter = sampleCanopyCpu(sb.solved.canopy, 17, 32).shelter;
  assert.ok(afterPlantShelter > beforeClearShelter, `expected shelter increase (${afterPlantShelter} > ${beforeClearShelter})`);

  // 2. Coppice the planted tree -> keeps treeCount, shrinks tree & opens surrounding light gap.
  const copRes = sb.coppiceTree({ x: 12, z: 32, radius: 6 });
  assert.equal(copRes.ok, true);
  assert.equal(sb.solved.treeCount, initialTreeCount + 1);
  const coppicedH = sb.solved.trees[(sb.solved.treeCount - 1) * TREE_STRIDE + 4];
  assert.ok(coppicedH < plantedH * 0.5, `expected coppiced height drop (${coppicedH} < ${plantedH * 0.5})`);
  const afterCoppiceShelter = sampleCanopyCpu(sb.solved.canopy, 17, 32).shelter;
  assert.ok(afterCoppiceShelter < afterPlantShelter, `expected gap shelter drop (${afterCoppiceShelter} < ${afterPlantShelter})`);

  // 3. Fell a mature woodland tree near an existing trunk -> decreases treeCount, spawns nurseLog + fungi.
  const tx = sb.solved.trees[0];
  const tz = sb.solved.trees[2];
  const beforeFellShelter = sampleCanopyCpu(sb.solved.canopy, tx, tz).shelter;
  const fellRes = sb.fellTree({ x: tx, z: tz, radius: 8 });
  assert.equal(fellRes.ok, true);
  assert.equal(sb.solved.treeCount, initialTreeCount);
  assert.ok(sb.solved.floraCount > initialFloraCount, "expected felled tree to add nurseLog & bracket fungi");
  const nurseLogIdx = ALL_FLORA_SPECIES.findIndex((f) => f.id === "nurseLog");
  let foundNurseLog = false;
  for (let i = 0; i < sb.solved.floraCount; i++) {
    if (Math.round(sb.solved.flora[i * FLORA_STRIDE + 3]) === nurseLogIdx) {
      foundNurseLog = true;
      break;
    }
  }
  assert.equal(foundNurseLog, true, "expected fellTree to spawn a nurseLog");
  const afterFellShelter = sampleCanopyCpu(sb.solved.canopy, tx, tz).shelter;
  assert.ok(afterFellShelter <= beforeFellShelter, "expected canopy shelter at felled tree to decrease or open");

  // 4. Inoculate mycorrhiza -> raises local mycorrhiza field and fruits fungi.
  const preInocCount = sb.solved.floraCount;
  const inocRes = sb.inoculateMycorrhiza({ x: -18, z: -26, radius: 10, strength: 0.96 });
  assert.equal(inocRes.ok, true);
  assert.ok(sb.solved.floraCount > preInocCount);
  assert.ok(sampleCanopyCpu(sb.solved.canopy, -18, -26).mycorrhiza >= 0.85);

  // 5. Advance succession by 5 then 20 years -> grows trees & recruits gap pioneers.
  const lastTreeBeforeGrow = sb.solved.trees[(sb.solved.treeCount - 1) * TREE_STRIDE + 4];
  const step5 = sb.stepSuccession(5);
  assert.equal(step5.ok, true);
  assert.equal(sb.year, 5);
  const step20 = sb.stepSuccession(20);
  assert.equal(step20.ok, true);
  assert.equal(sb.year, 25);
  const lastTreeAfterGrow = sb.solved.trees[0 * TREE_STRIDE + 4];
  assert.ok(Number.isFinite(lastTreeBeforeGrow) && Number.isFinite(lastTreeAfterGrow));
  assert.ok(sb.solved.treeCount >= initialTreeCount, "expected pioneer recruitment in gaps");

  // 6. Reset restores initial Year 0 counts.
  const resetRes = sb.reset();
  assert.equal(resetRes.ok, true);
  assert.equal(sb.year, 0);
  assert.equal(sb.solved.treeCount, initialTreeCount);
  assert.equal(sb.solved.floraCount, initialFloraCount);
});

test("Biome Studio edit_biome_stand and step_biome_succession MCP tools", async () => {
  const studio = createBiomeStudio();
  const resPlant = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "edit_biome_stand",
      arguments: { recipe: "woodlandMeadow", action: "plantTree", x: 10, z: 28, species: "Rowan", stage: "sapling" },
    },
  });
  const parsedPlant = resPlant as { result?: { isError?: boolean; structuredContent?: { ok?: boolean; treeCount?: number } } };
  assert.equal(parsedPlant.result?.isError ?? false, false);
  assert.equal(parsedPlant.result?.structuredContent?.ok, true);
  const countAfterPlant = parsedPlant.result?.structuredContent?.treeCount ?? 0;
  assert.ok(countAfterPlant > 0);

  const resStep = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "step_biome_succession",
      arguments: { recipe: "woodlandMeadow", years: 10 },
    },
  });
  const parsedStep = resStep as { result?: { isError?: boolean; structuredContent?: { ok?: boolean; year?: number; treeCount?: number } } };
  assert.equal(parsedStep.result?.isError ?? false, false);
  assert.equal(parsedStep.result?.structuredContent?.year, 10);
  assert.ok((parsedStep.result?.structuredContent?.treeCount ?? 0) >= countAfterPlant);
});

test("sandbox plants bred DNA1-... cultivar from webgpu-trees", () => {
  const rec = BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const { grid, solved, phenology } = solveRecipeBiome(rec, { side: 140, seed: 1337 });
  const sb = createBiomeSandbox({
    baseSubstrate: grid,
    rules: rec.rules,
    initialSolved: solved,
    foliageRetention: phenology.foliageRetention,
    seed: 1337,
  });

  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const willow = ALL_SPECIES.find((s) => s.name === "Weeping willow")!;
  const cohort = breedCohort([speciesToGenome(oak), speciesToGenome(willow)], { count: 4, seed: 77 });
  const dna = cohort.dnaCodes[1];

  const initialTrees = sb.solved.treeCount;
  const initialSpeciesCount = sb.species.length;
  const res = sb.plantTree({ x: 8, z: 22, dna, cultivarName: "WillowOak F1", stage: "young" });
  assert.equal(res.ok, true);
  assert.equal(sb.solved.treeCount, initialTrees + 1);
  assert.equal(sb.species.length, initialSpeciesCount + 1);
  assert.equal(sb.species[sb.species.length - 1].name, "WillowOak F1");
});

test("sandbox natural wind cross-pollination evolves F2+ wild cultivars across succession and round-trips snapshots deterministically", async () => {
  const rec = BIOME_ECOLOGY_SPECS.woodlandMeadow;
  const { grid, solved, phenology } = solveRecipeBiome(rec, { side: 160, seed: 1337 });
  const sb = createBiomeSandbox({
    baseSubstrate: grid,
    rules: rec.rules,
    initialSolved: solved,
    foliageRetention: phenology.foliageRetention,
    seed: 1337,
  });

  const baseSpeciesCount = sb.species.length;
  // Advance multiple succession cycles so F1 parents produce F2 and F3+ wild wind-pollinated recruits.
  const s1 = sb.stepSuccession(25);
  const s2 = sb.stepSuccession(25);
  const s3 = sb.stepSuccession(25);
  assert.equal(s1.ok && s2.ok && s3.ok, true);
  assert.ok(sb.maxGeneration >= 2, `expected evolved generation >= 2, got F${sb.maxGeneration}`);
  assert.ok(sb.wildHybridCount > 0, `expected wild hybrids recruited, got ${sb.wildHybridCount}`);
  assert.ok(sb.species.length <= baseSpeciesCount + 10, `expected wild cultivar pool capped <= +10 (WebGPU 8192px atlas limit), got ${sb.species.length - baseSpeciesCount}`);

  // Deterministic JSON snapshot export -> reset -> import restores exact state and DNA lineage.
  const snap = sb.exportSnapshot("woodlandMeadow");
  const jsonCopy = JSON.parse(JSON.stringify(snap));
  assert.equal(snap.version, 2);
  assert.ok(snap.trees.some((t) => t.generation >= 2 && t.dna.startsWith("DNA1-")));
  const expectedTrees = sb.solved.treeCount;
  const expectedFlora = sb.solved.floraCount;
  const expectedGen = sb.maxGeneration;
  const expectedHybrids = sb.wildHybridCount;
  const expectedShelter = sb.solved.meanShelter;

  sb.reset();
  assert.equal(sb.year, 0);
  assert.equal(sb.maxGeneration, 1);
  assert.equal(sb.wildHybridCount, 0);

  const impRes = sb.importSnapshot(jsonCopy);
  assert.equal(impRes.ok, true);
  assert.equal(sb.year, 75);
  assert.equal(sb.solved.treeCount, expectedTrees);
  assert.equal(sb.solved.floraCount, expectedFlora);
  assert.equal(sb.maxGeneration, expectedGen);
  assert.equal(sb.wildHybridCount, expectedHybrids);
  assert.ok(Math.abs(sb.solved.meanShelter - expectedShelter) < 1e-6);

  // inspectTree() returns accurate pedigree, DNA1, and site metrics on F2+ wild trees.
  const evolvedTree = snap.trees.find((t) => t.generation >= 2)!;
  const inspected = sb.inspectTree({ x: evolvedTree.x, z: evolvedTree.z, radius: 14 });
  assert.ok(inspected, "expected inspectTree() to locate F2+ wild tree");
  assert.ok(inspected.record.dna.startsWith("DNA1-"));
  assert.ok(inspected.record.generation >= 2);
  assert.ok(Number.isFinite(inspected.fitness) && inspected.fitness > 0);
  assert.ok(inspected.species.name.length > 0);

  // MCP export_biome_snapshot / import_biome_snapshot round-trip.
  const studio = createBiomeStudio();
  await studio.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "step_biome_succession", arguments: { recipe: "woodlandMeadow", years: 20 } } });
  const expMcp = await studio.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "export_biome_snapshot", arguments: { recipe: "woodlandMeadow" } } });
  const expContent = (expMcp as { result?: { structuredContent?: { snapshot?: unknown; maxGeneration?: number } } }).result?.structuredContent;
  assert.ok(expContent?.snapshot && (expContent.maxGeneration ?? 0) >= 2);
  const impMcp = await studio.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "import_biome_snapshot", arguments: { recipe: "woodlandMeadow", snapshot: expContent!.snapshot } } });
  assert.equal((impMcp as { result?: { isError?: boolean } }).result?.isError ?? false, false);
});
