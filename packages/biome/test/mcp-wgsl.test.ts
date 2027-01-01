import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float, vec3 } from "three/tsl";
import { createGrass, speciesMap } from "webgpu-grass";
import { ALL_SPECIES, createAtmosphere, createTrees } from "webgpu-trees";
import { createBiomeStudio } from "../mcp/studio.ts";
import { bakeCanopyCpu, createCanopyMap } from "../src/canopy.ts";
import { ALL_FLORA_SPECIES, FLORA_ARCHETYPES, FLORA_SPECIES, FLORA_STRIDE, createFlora, makeArtistConkGeometry } from "webgpu-flora";
import { createBiomeGround, makeSharedNoiseTexture } from "../src/ground.ts";
import { createBiomeHorizon } from "../src/horizon.ts";
import { createBiomeLitter } from "../src/litter.ts";
import { createBiomeParticles } from "../src/particles.ts";
import { BIOME_RECIPES } from "../src/recipes.ts";
import { ALL_ROCK_SPECIES, ROCK_ARCHETYPES, ROCK_STRIDE, createRocks } from "webgpu-rocks";
import { createBiomeShadows } from "../src/shadows.ts";
import { createBiomeSky } from "../src/sky.ts";
import { createSubstrate, makePresetTerrain } from "../src/substrate.ts";
import { createBiomeWater } from "../src/water.ts";

function makeMockRenderer() {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }) as THREE.WebGPURenderer & Record<string, unknown>;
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
  renderer.clear = () => {};
  renderer.copyTextureToTexture = () => {};
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  return renderer;
}

test("Biome Studio MCP server handles initialize, tools/list, guide, inspect, design, and mocked lab bridge calls", async () => {
  const pushedBodies: string[] = [];
  const fakePng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/__mcp/status")) {
      return new Response(JSON.stringify({ ok: true, project: "webgpu-biome", seq: 1 }), { status: 200 });
    }
    if (url.endsWith("/__mcp/push")) {
      pushedBodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ ok: true, seq: 2 }), { status: 200 });
    }
    if (url.endsWith("/__mcp/capture")) {
      return new Response(
        JSON.stringify({
          ok: true,
          shots: [
            { view: "vista", width: 800, height: 450, data: fakePng },
            { view: "under", width: 800, height: 450, data: fakePng },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const server = createBiomeStudio({ labUrls: ["http://localhost:5199"], fetchImpl: mockFetch });

  const initRes = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.ok(initRes && "result" in initRes && initRes.result);

  const listRes = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const toolNames = ((listRes?.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
  assert.deepEqual(toolNames, [
    "get_biome_guide",
    "inspect_biome",
    "design_tree_for_biome",
    "update_biome_lab",
    "compose_biome",
    "capture_biome_views",
    "edit_biome_stand",
    "step_biome_succession",
    "export_biome_snapshot",
    "import_biome_snapshot",
  ]);

  const guideRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "get_biome_guide", arguments: {} },
  });
  const guidePayload = (guideRes?.result as { structuredContent: { recipes: unknown[]; floraArchetypes: string[]; floraSpecies: unknown[]; rockArchetypes: string[]; rockSpecies: unknown[] } }).structuredContent;
  assert.equal(guidePayload.recipes.length, 7);
  assert.equal(guidePayload.floraSpecies.length, ALL_FLORA_SPECIES.length);
  assert.equal(guidePayload.floraArchetypes.length, 7);
  assert.equal(guidePayload.rockSpecies.length, ALL_ROCK_SPECIES.length);
  assert.equal(guidePayload.rockArchetypes.length, 4);

  for (const recipe of ["woodlandMeadow", "danishCoastalHeath", "montaneValley", "mediterraneanKarst", "borealTaiga", "palmLagoon", "coastRedwood"]) {
    const inspectRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "inspect_biome", arguments: { recipe, side: 120, day: 172 } },
    });
    const stats = (inspectRes?.result as { structuredContent: { rockCount: number; treeCount: number; floraCount: number } }).structuredContent;
    assert.ok(stats.rockCount > 0, `${recipe} rockCount=${stats.rockCount}`);
    assert.ok(stats.treeCount > 10, `${recipe} treeCount=${stats.treeCount}`);
    assert.ok(stats.floraCount > 20, `${recipe} floraCount=${stats.floraCount}`);
  }

  const composeRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 50,
    method: "tools/call",
    params: {
      name: "compose_biome",
      arguments: {
        baseRecipe: "mediterraneanKarst",
        title: "Aegean Stone Pine Cove",
        terrain: "karst-gorge",
        side: 120,
        waterLevel: -1.0,
        pushToLab: true,
      },
    },
  });
  const composeStats = (composeRes?.result as { isError?: boolean; structuredContent: { rockCount: number; treeCount: number; pushedUrl?: string } }).structuredContent;
  assert.ok(!(composeRes?.result as { isError?: boolean }).isError);
  assert.ok(composeStats.rockCount > 0 && composeStats.treeCount > 10);
  assert.equal(composeStats.pushedUrl, "http://localhost:5199");

  const designRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "design_tree_for_biome", arguments: { baseSpecies: "Oak", overrides: { height: 22 } } },
  });
  const designResult = designRes?.result as { isError?: boolean; structuredContent: { clumps: number; stages: unknown[] } };
  assert.ok(!designResult.isError);
  assert.ok(designResult.structuredContent.clumps > 10);
  assert.equal(designResult.structuredContent.stages.length, 4);

  const pushRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "update_biome_lab", arguments: { recipe: "woodlandMeadow", cloudCover: 0.45, lichen: 0.5, occlusion: "depth" } },
  });
  assert.ok(!(pushRes?.result as { isError?: boolean }).isError);
  assert.equal(pushedBodies.length, 2);

  const capRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "capture_biome_views", arguments: { views: ["vista", "under"] } },
  });
  const capContent = (capRes?.result as { content: { type: string; data?: string }[] }).content;
  const imgBlocks = capContent.filter((c) => c.type === "image");
  assert.equal(imgBlocks.length, 2);
  assert.equal(imgBlocks[0].data, fakePng);
});

// Drawn both ways: a foxglove in its simple shape goes with the other plants, a photographed one is drawn by the herb
// layer, which has two passes and a mesh of its own. The other plants with a habit (bilberry, bluebell) are always the
// herb layer's, so the simple way is tried without them.
for (const photographed of [false, true]) test(`all 7 createFlora archetype compute & render WGSL shaders compile and obey WebGPU resource limits (photographed: ${photographed})`, () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];

  const grid = makePresetTerrain("woodland-meadow", 120, 4);
  const substrate = createSubstrate(grid);
  const canopy = createCanopyMap(
    bakeCanopyCpu({
      bounds: substrate.bounds,
      trees: new Float32Array(0),
      species: [],
      cell: 4,
    }),
  );
  const atm = createAtmosphere();

  // Build one instance per species (covering all 7 archetypes: cushion, rosette, forb, fungi, deadwood, bracket, epiphyte).
  // (Core forest/heather/legacy species now carry 3D habits; filtering out auto-inferred forest habits and stripping `habit` exercises the legacy simple-shape archetype path.)
  const LEGACY_SIMPLE = new Set(["heather", "flyAgaric", "chanterelle", "boletus", "inkcap", "tinderConk", "sulphurShelf", "turkeyTail", "climbingIvy", "beardLichen", "nurseLog", "forestSedge"]);
  const species = photographed
    ? ALL_FLORA_SPECIES
    : ALL_FLORA_SPECIES.map((s) => (s.habit && LEGACY_SIMPLE.has(s.habit) ? { ...s, habit: undefined } : s)).filter((s) => !s.habit || s.habit === "spire");
  assert.equal(new Set(species.map((s) => s.archetype)).size, 7);
  const instances = new Float32Array(species.length * FLORA_STRIDE);
  for (let i = 0; i < species.length; i++) {
    const o = i * FLORA_STRIDE;
    instances[o] = -18 + i * 2;
    instances[o + 1] = 1.5;
    instances[o + 2] = -12 + (i % 5) * 4;
    instances[o + 3] = i;
    instances[o + 4] = 1.0;
    instances[o + 5] = (i * 0.7) % (Math.PI * 2);
    instances[o + 6] = 0.25 + (i % 7) * 0.1;
    instances[o + 7] = 0.35 + (i % 4) * 0.15;
  }

  const flora = createFlora({
    instances,
    species,
    photographed,
    world: {
      height: (xz) => substrate.sample(xz),
      sun: () => float(0.82),
      sky: (xz) => canopy.skyAt(xz),
      tint: () => vec3(0.42, 0.38, 0.26),
      air: atm.air,
    },
  });

  const scene = new THREE.Scene();
  scene.add(flora.object);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  flora.update(renderer, cam, 1.25);

  assert.equal(capturedComputes.length, photographed ? 5 : 3, "expected unified flora-reset, flora-cull, and flora-wind compute passes, and the herb layer's two when photographed");
  for (const [idx, comp] of capturedComputes.entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `flora compute[${idx}] binds ${stor} storage buffers (> 8)`);
  }

  assert.equal(flora.object.children.length, photographed ? 3 : 2, "expected unified flora-cutout and flora-solid meshes, and the herbs' when photographed");
  for (const child of flora.object.children) {
    const mesh = child as THREE.Mesh;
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
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    const fTex = (b.fragmentShader.match(/texture_2d/g) || []).length;
    assert.ok(vStor <= 8, `${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
    assert.ok(fTex <= 16, `${mesh.name} fragment samples ${fTex} textures (> 16)`);
  }

  // Also confirm webgpu-trees compiles with substrate.sampleHeightTex (`HalfFloatType` `world.ground`) + depth Hi-Z.
  const trees = createTrees({
    trees: [{ x: 0, y: 0, z: -20, species: 0 }],
    species: ALL_SPECIES,
    look: "real",
    scans: false,
    world: {
      ground: (xz) => substrate.sampleHeightTex(xz),
      sun: () => float(0.82),
      air: atm.air,
    },
  });
  scene.add(trees.object);
  const dt = new THREE.DepthTexture(256, 128);
  dt.type = THREE.FloatType;
  trees.detail.occlusion = "depth";
  trees.setDepthTexture(dt);
  trees.update(renderer, cam, 1.25);
  for (const child of trees.object.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    const mesh = child as THREE.Mesh;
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
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    assert.ok(vStor <= 8, `trees(${mesh.name}) vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `trees(${mesh.name}) fragment binds ${fStor} storage buffers (> 8)`);
  }

  trees.dispose();
  dt.dispose();
  flora.dispose();
  canopy.dispose();
  substrate.dispose();
  atm.dispose();
});

test("all 4 createRocks archetype compute & render WGSL shaders compile and obey WebGPU resource limits", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];

  const grid = makePresetTerrain("montane-ridge", 120, 4);
  const substrate = createSubstrate(grid);
  const canopy = createCanopyMap(
    bakeCanopyCpu({
      bounds: substrate.bounds,
      trees: new Float32Array(0),
      species: [],
      cell: 4,
    }),
  );
  const atm = createAtmosphere();

  // One instance per rock lithology covering erratic, cliff, talus, and cobble.
  const instances = new Float32Array(ALL_ROCK_SPECIES.length * ROCK_STRIDE);
  for (let i = 0; i < ALL_ROCK_SPECIES.length; i++) {
    const sp = ALL_ROCK_SPECIES[i];
    const o = i * ROCK_STRIDE;
    instances[o] = -14 + i * 4;
    instances[o + 1] = 2.0;
    instances[o + 2] = -16 + (i % 3) * 6;
    instances[o + 3] = i;
    instances[o + 4] = sp.height;
    instances[o + 5] = sp.radius;
    instances[o + 6] = (i * 0.8) % (Math.PI * 2);
    instances[o + 7] = 100 + i * 17;
  }

  const rocks = createRocks({
    instances,
    species: ALL_ROCK_SPECIES,
    world: {
      ground: (xz) => substrate.sampleHeightTex(xz),
      sun: () => float(0.85),
      sky: (xz) => canopy.skyAt(xz),
      tint: () => vec3(0.45, 0.44, 0.42),
      air: atm.air,
    },
  });

  const scene = new THREE.Scene();
  scene.add(rocks.object);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  rocks.update(renderer, cam);

  assert.equal(capturedComputes.length, 2, "expected unified rocks-reset and rocks-cull compute passes");
  for (const [idx, comp] of capturedComputes.entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `rocks compute[${idx}] binds ${stor} storage buffers (> 8)`);
  }

  assert.equal(rocks.object.children.length, 1, "expected unified rocks-mesh");
  for (const child of rocks.object.children) {
    const mesh = child as THREE.Mesh;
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
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    const fTex = (b.fragmentShader.match(/texture_2d/g) || []).length;
    assert.ok(vStor <= 8, `${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
    assert.ok(fTex <= 16, `${mesh.name} fragment samples ${fTex} textures (> 16)`);
  }

  // Verify rocks.depthGroup shares GPU-compacted indirect geometry and matching rotation/fade WGSL shaders.
  assert.equal(rocks.depthGroup.children.length, 1, "expected unified depth mesh rocks-depth");
  const depthScene = new THREE.Scene();
  depthScene.add(rocks.depthGroup);
  for (const child of rocks.depthGroup.children) {
    const dMesh = child as THREE.Mesh;
    const visMesh = rocks.object.children.find((c) => c.name === "rocks-mesh") as THREE.Mesh | undefined;
    assert.ok(visMesh, `missing visible mesh for ${dMesh.name}`);
    assert.equal(dMesh.geometry.getAttribute("position"), visMesh.geometry.getAttribute("position"), `${dMesh.name} must share vertex buffers`);
    assert.equal(dMesh.geometry.indirect, visMesh.geometry.indirect, `${dMesh.name} must share indirect drawArgs`);
    assert.ok(Boolean((dMesh.geometry as THREE.InstancedBufferGeometry).indirect), `${dMesh.name} uses indirect draw`);

    const b = new THREE.WGSLNodeBuilder(dMesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      build(): void;
    };
    b.scene = depthScene;
    b.camera = cam;
    b.material = dMesh.material as THREE.Material;
    b.context.material = dMesh.material;
    b.build();
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    assert.ok(vStor <= 8, `${dMesh.name} depth vertex binds ${vStor} storage buffers (> 8)`);
  }

  rocks.dispose();
  canopy.dispose();
  substrate.dispose();
  atm.dispose();
});

test("createBiomeWater WGSL shaders compile cleanly and obey WebGPU limits", () => {
  const renderer = makeMockRenderer();
  const grid = makePresetTerrain("palm-lagoon", 120, 4);
  const substrate = createSubstrate(grid);
  const canopy = createCanopyMap(
    bakeCanopyCpu({
      bounds: substrate.bounds,
      trees: new Float32Array(0),
      species: [],
      cell: 4,
    }),
  );
  const atm = createAtmosphere();
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "palm-lagoon",
    waterLevel: -0.85,
    trees: new Float32Array([0, 0, -10, 0, 5, 1, 0, 0, 0, 0]),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array([4, 0, -6, 0, 1.5, 0, 0, 0]),
    rockSpecies: ALL_ROCK_SPECIES,
  });
  const water = createBiomeWater({
    grid,
    substrate,
    canopy,
    atmosphere: atm,
    config: {
      level: -0.85,
      shallowColor: [0.05, 0.34, 0.3],
      deepColor: [0.01, 0.1, 0.16],
      clarity: 2.8,
      ripple: 0.4,
    },
    inlandBasin: false,
    sunAt: (xz) => shadows.groundSunAt(xz),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
  });
  const dummyRefl = new THREE.DataTexture(new Uint8Array([120, 160, 210, 255]), 1, 1, THREE.RGBAFormat);
  dummyRefl.needsUpdate = true;
  water.setReflection(dummyRefl, new THREE.Matrix4(), true);

  const scene = new THREE.Scene();
  scene.add(water.mesh);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  water.update(new THREE.Vector3(0.4, 0.7, 0.4).normalize(), new THREE.Vector3(1.1, 1.0, 0.9), new THREE.Vector3(0.6, 0.7, 0.9), [0.8, 0.6, 4.2], 1.5, 0.25);

  const b = new THREE.WGSLNodeBuilder(water.mesh, renderer) as unknown as {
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
  b.material = water.mesh.material as THREE.Material;
  b.context.material = water.mesh.material;
  b.build();
  const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
  const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
  const fTex = (b.fragmentShader.match(/texture_2d/g) || []).length;
  assert.ok(vStor <= 8, `water vertex binds ${vStor} storage buffers (> 8)`);
  assert.ok(fStor <= 8, `water fragment binds ${fStor} storage buffers (> 8)`);
  assert.ok(fTex <= 16, `water fragment samples ${fTex} textures (> 16)`);

  dummyRefl.dispose();
  water.dispose();
  shadows.dispose();
  canopy.dispose();
  substrate.dispose();
  atm.dispose();
});

test("AAA sky, 5.5 km horizon, ambient particles, and sun3d trees compile WGSL cleanly within WebGPU limits", () => {
  const renderer = makeMockRenderer();
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  const grid = makePresetTerrain("palm-lagoon", 120, 4);
  const substrate = createSubstrate(grid);
  const atm = createAtmosphere();
  const noiseTex = makeSharedNoiseTexture(64);
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "palm-lagoon",
    waterLevel: -0.85,
    trees: new Float32Array([0, 0, -12, 0, 5.5, 1, 0, 0, 0, 0]),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array([4, 0, -8, 0, 1.8, 0, 0, 0]),
    rockSpecies: ALL_ROCK_SPECIES,
  });
  const sky = createBiomeSky({ atmosphere: atm, noiseTex, radius: 7400 });
  const horizon = createBiomeHorizon({
    grid,
    shape: "palm-lagoon",
    atmosphere: atm,
    noiseTex,
    waterConfig: {
      level: -0.85,
      shallowColor: [0.05, 0.34, 0.3],
      deepColor: [0.01, 0.1, 0.16],
      clarity: 2.8,
      ripple: 0.4,
    },
  });
  const particles = createBiomeParticles({ recipeId: "woodlandMeadow" });
  const trees = createTrees({
    trees: [{ x: 0, y: 0, z: -18, species: 0 }],
    species: ALL_SPECIES,
    look: "real",
    scans: {},
    world: {
      ground: (xz) => substrate.sampleHeightTex(xz),
      sun: () => float(0.85),
      sun3d: (at) => shadows.treeSunAt3d(at),
      woodSun: (at, normal) => shadows.woodSunAt3d(at, normal),
      air: atm.air,
    },
  });

  const scene = new THREE.Scene();
  scene.add(sky.mesh);
  scene.add(horizon.object);
  scene.add(particles.object);
  scene.add(trees.object);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 12000);
  const sun = new THREE.Vector3(0.5, 0.45, 0.7).normalize();
  const sunTint = new THREE.Vector3(1.1, 0.95, 0.8);
  const shadeTint = new THREE.Vector3(0.45, 0.55, 0.7);

  shadows.update(sun, trees, 1.0, [1, 0, 3], 1.0);
  sky.update(sun, sunTint, shadeTint, 4, 2, 0.45, cam.position);
  horizon.update(sun, sunTint, shadeTint, 0.0, 0.25);
  particles.update(cam, sun, sunTint, shadeTint, [1, 0, 3], 1.0, 0.1, 1.0);
  trees.update(renderer, cam, 1.0);

  const checkMesh = (mesh: THREE.Mesh, label: string) => {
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
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    const vTex = (b.vertexShader.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
    const fTex = (b.fragmentShader.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
    assert.ok(vStor <= 8, `${label} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `${label} fragment binds ${fStor} storage buffers (> 8)`);
    assert.ok(vTex <= 16, `${label} vertex samples ${vTex} textures (> 16)`);
    assert.ok(fTex <= 16, `${label} fragment samples ${fTex} textures (> 16)`);
  };

  checkMesh(sky.mesh, "biome-sky");
  assert.ok(horizon.treeCount > 500, `expected forested horizon trees > 500, got ${horizon.treeCount}`);
  let foundHTrees = false;
  for (const child of horizon.object.children) {
    if ((child as THREE.Mesh).isMesh) {
      checkMesh(child as THREE.Mesh, child.name);
      if (child.name === "biome-horizon-trees") foundHTrees = true;
    }
  }
  assert.ok(foundHTrees, "horizon exposes biome-horizon-trees mesh");
  checkMesh(particles.object, "biome-particles");
  for (const child of trees.object.children) {
    if ((child as THREE.Mesh).isMesh) checkMesh(child as THREE.Mesh, child.name);
  }

  // Verify biome-ground with real-time 2048x2048 near shadow cascade + webgpu-grass groundColor + rock/moss scan arrays stays <= 16 textures.
  const canopy = createCanopyMap(bakeCanopyCpu({ bounds: substrate.bounds, cell: 8, trees: new Float32Array(0), species: ALL_SPECIES }));
  const gmNx = Math.ceil(grid.width / 4);
  const gmNz = Math.ceil(grid.depth / 4);
  const gMap = speciesMap({ x0: grid.x0, z0: grid.z0, nx: gmNx, nz: gmNz, cell: 4, ids: new Uint8Array(gmNx * gmNz) }, 1);
  const edaphicTint = (xz: THREE.Node<"vec2">) => {
    const ed = substrate.sampleEdaphic(xz);
    return canopy.tintAt(xz).mul(vec3(ed.moisture.add(0.4), float(1), ed.exposure.add(0.4)));
  };
  const grass = createGrass({
    height: substrate,
    map: gMap,
    noise: noiseTex,
    species: BIOME_RECIPES.woodlandMeadow.grassSpecies,
    world: {
      sun: (xz) => shadows.groundSunAt(xz),
      sky: (xz) => canopy.skyAt(xz),
      shelter: (xz) => canopy.shelterAt(xz),
      tint: edaphicTint,
      light: (xz) => canopy.lightAt(xz),
      air: (c, p) => atm.air(c, p),
    },
  });
  scene.add(grass.object);
  const ground = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: gMap,
    atmosphere: atm,
    noiseTex,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: "palmLagoon",
    windHeading: 195,
    waterLevel: -0.85,
    bedrockLayer: 0,
    scans: false,
  });
  scene.add(ground.mesh);
  checkMesh(ground.mesh, "biome-ground-cascade");
  checkMesh(ground.nearMesh, "biome-ground-near");

  const redwoodGround = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: gMap,
    atmosphere: atm,
    noiseTex,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: "coastRedwood",
    windHeading: 260,
    bedrockLayer: 4,
    scans: false,
  });
  scene.add(redwoodGround.mesh);
  checkMesh(redwoodGround.mesh, "biome-ground-redwood-pom");
  checkMesh(redwoodGround.nearMesh, "biome-ground-redwood-near");
  redwoodGround.dispose();

  const conkGeo0 = makeArtistConkGeometry({ variant: 0, tier: 0, quality: "high" });
  const conkGeo1 = makeArtistConkGeometry({ variant: 0, tier: 1, quality: "high" });
  const conkSp = FLORA_SPECIES.turkeyTail;
  const conkIdx = ALL_FLORA_SPECIES.indexOf(conkSp);
  const conkInst = new Float32Array([0.4, 1.4, -12, conkIdx, conkSp.height, conkSp.radius, 0.5, 11]);
  const conkPool = {
    species: conkSp,
    variants: [
      {
        index: 0,
        code: "FDNA1-CONK-0",
        dna: null as never,
        ecophene: "shaded" as const,
        seed: 700,
        tier0: conkGeo0,
        tier1: conkGeo1,
        metrics: { vertexCount: 0, triangleCount: 0, lodTriangleCount: 0, maxHeight: 0.16, maxRadius: 0.32 },
      },
    ],
    toRecipe: () => ({ version: 1 as const, species: conkSp, picked: [] }),
    dispose: () => {
      conkGeo0.dispose();
      conkGeo1.dispose();
    },
  };
  const conkFlora = createFlora({
    instances: conkInst,
    species: ALL_FLORA_SPECIES,
    variantPools: { turkeyTail: conkPool },
    scans: false,
    world: {
      height: (xz) => substrate.sample(xz),
      sun: () => float(0.85),
      sun3d: (at, normal) => shadows.floraSunAt3d(at, normal),
      sky: (xz) => canopy.skyAt(xz),
      tint: () => vec3(0.45, 0.42, 0.3),
      air: atm.air,
    },
  });
  scene.add(conkFlora.object);
  for (const child of conkFlora.object.children) {
    if ((child as THREE.Mesh).isMesh) checkMesh(child as THREE.Mesh, `flora-conk(${child.name})`);
  }
  conkFlora.dispose();
  conkPool.dispose();

  const bracketSpIdx = Math.max(0, ALL_FLORA_SPECIES.findIndex((s) => s.archetype === "bracket"));
  const oakSpIdx = Math.max(0, ALL_SPECIES.findIndex((s) => !/palm/i.test(s.name)));
  const rockSpIdx = Math.max(0, ALL_ROCK_SPECIES.findIndex((s) => s.archetype === "erratic"));
  const litterSolved = {
    rocks: new Float32Array([4, 0, -8, rockSpIdx, 1.8, 1.4, 0.2, 1]),
    rockCount: 1,
    trees: new Float32Array([0, 0, -12, oakSpIdx, 12, 3.5, 3.2, 0.45, 0, 1]),
    treeCount: 1,
    treeLeans: new Float32Array([0, 0]),
    treeTints: new Float32Array([1, 1, 1]),
    canopy: canopy.fields,
    meanShelter: 0.5,
    soil: { soilPh: grid.soilPh, fertility: grid.fertility },
    flora: new Float32Array([0.4, 1.2, -12, bracketSpIdx, 0.25, 0.3, 0.8, 7]),
    groundFloraCount: 0,
    epiphyteCount: 1,
    floraCount: 1,
    grassMap: { x0: grid.x0, z0: grid.z0, nx: gmNx, nz: gmNz, cell: 4, ids: new Uint8Array(gmNx * gmNz) },
  };
  const litter = createBiomeLitter({
    grid,
    solved: litterSolved,
    canopy,
    atmosphere: atm,
    noiseTex,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    bedrockLayer: 0,
    mossAmount: 0.65,
    scans: false,
    treeSpecies: ALL_SPECIES,
  });
  scene.add(litter.object);
  for (const child of litter.object.children) {
    if ((child as THREE.Mesh).isMesh) checkMesh(child as THREE.Mesh, child.name);
  }
  litter.dispose();

  for (const child of grass.object.children) {
    if ((child as THREE.Mesh).isMesh) checkMesh(child as THREE.Mesh, `grass(${child.name})`);
  }

  ground.dispose();
  grass.dispose();
  gMap.dispose();
  canopy.dispose();

  // Verify farMode: "splat" compute passes (10 passes) & trees-splats WGSL compile and stay within WebGPU limits.
  const splatComputes: THREE.Node[] = [];
  const splatRenderer = makeMockRenderer();
  splatRenderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 800);
  splatRenderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) {
      if (!splatComputes.includes(p)) splatComputes.push(p);
    }
  }) as unknown as THREE.WebGPURenderer["compute"];

  const splatTrees = createTrees({
    trees: [{ x: 0, y: 0, z: -120, species: 0 }],
    species: ALL_SPECIES,
    look: "real",
    scans: false,
    world: {
      ground: (xz) => substrate.sampleHeightTex(xz),
      sun3d: (at) => shadows.treeSunAt3d(at),
      woodSun: (at, n) => shadows.woodSunAt3d(at, n),
      air: atm.air,
    },
  });
  scene.add(splatTrees.object);
  const splatDt = new THREE.DepthTexture(256, 128);
  splatDt.type = THREE.FloatType;
  splatTrees.detail.farMode = "splat";
  splatTrees.detail.occlusion = "depth";
  splatTrees.setDepthTexture(splatDt);
  splatTrees.update(splatRenderer, cam, 1.25);

  assert.equal(splatComputes.length, 12, `expected 12 splat compute passes (including treeAmbientWindStep + treeWindStep), got ${splatComputes.length}`);
  for (const [idx, comp] of splatComputes.entries()) {
    const b = new THREE.WGSLNodeBuilder(null, splatRenderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    const fTex = (b.computeShader.match(/texture_2d|texture_3d|texture_depth/g) || []).length;
    assert.ok(stor <= 8, `splat compute[${idx}] binds ${stor} storage buffers (> 8)`);
    assert.ok(fTex <= 16, `splat compute[${idx}] binds ${fTex} textures (> 16)`);
  }
  const splatMesh = splatTrees.object.getObjectByName("trees-splats") as THREE.Mesh;
  assert.ok(splatMesh && splatMesh.visible, "trees-splats mesh should exist and be visible in splat mode");
  checkMesh(splatMesh, "trees-splats");

  splatTrees.dispose();
  splatDt.dispose();
  trees.dispose();
  particles.dispose();
  horizon.dispose();
  sky.dispose();
  shadows.dispose();
  noiseTex.dispose();
  substrate.dispose();
  atm.dispose();
});
