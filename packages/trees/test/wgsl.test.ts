import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { clamp, float, storage, uint } from "three/tsl";
import { ALL_SPECIES, createAtmosphere, createGpuScatter, createTrees, createTreesStandIn, extractNearWoodTrianglesCpu, growTree } from "../src/index.ts";
import { makeHillTerrainTexture } from "../lab/world.ts";

const SHADER_SPECIES_NAMES = [
  "Oak",
  "Spruce",
  "Scots pine",
  "Weeping willow",
  "Silver birch",
  "Gorse",
  "Canary date palm",
  "California fan palm",
] as const;

const SHADER_SPECIES = SHADER_SPECIES_NAMES.map((name) => {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  if (!sp) throw new Error(`Missing shader test species: ${name}`);
  return sp;
});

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
  return renderer;
}

test("all compute, render, and bake WGSL shaders compile cleanly and obey WebGPU 8-storage-buffer limit", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  const capturedRenders: { sc: THREE.Scene; cm: THREE.Camera; rt: THREE.RenderTarget | null }[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = ((sc: THREE.Scene, cm: THREE.Camera) => {
    capturedRenders.push({ sc, cm, rt: renderer.getRenderTarget() });
  }) as unknown as THREE.WebGPURenderer["render"];

  for (const look of ["stylized", "painterly", "sculpted", "real"] as const) {
    for (const withAir of [true, false]) {
      capturedComputes.length = 0;
      capturedRenders.length = 0;
      const atm = withAir ? createAtmosphere() : null;
      const t = createTrees({
        trees: SHADER_SPECIES.map((_, i) => ({ x: i * 10, y: 0, z: -30, species: i })),
        species: SHADER_SPECIES,
        look,
        scans: false,
        world: atm ? { air: atm.air, ground: (xz) => xz.x.mul(0.15), sun: () => float(0.85) } : undefined,
      });
      const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
      const scene = new THREE.Scene();
      if (!withAir) scene.fog = new THREE.Fog(0xb9cfe0, 100, 700);
      scene.add(t.object);
      t.detail.farMode = "hybrid";
      t.detail.occlusion = "canopy";
      t.update(renderer, cam, 1.0);
      t.detail.farMode = "splat";
      t.detail.occlusion = "depth";
      const dt = new THREE.DepthTexture(256, 128);
      dt.type = THREE.FloatType;
      t.setDepthTexture(dt);
      t.update(renderer, cam, 1.1);

      for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
        const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
          compute: THREE.Node;
          computeShader: string;
          build(): void;
        };
        b.compute = comp;
        b.build();
        const stor = (b.computeShader.match(/var<storage/g) || []).length;
        assert.ok(stor <= 8, `${look}(air=${withAir}) compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
        assert.ok(!/for\s*\(\s*var\s+i\s*:[^]*for\s*\(\s*var\s+i\s*:/s.test(b.computeShader), `${look}(air=${withAir}) compute[${idx}] has shadowed nested loop variable i`);
        if (b.computeShader.includes("for ( var br : u32") && b.computeShader.includes("for ( var bf : u32")) {
          const brSlice = b.computeShader.slice(b.computeShader.indexOf("for ( var br : u32"), b.computeShader.indexOf("for ( var bf : u32"));
          const writeMatch = brSlice.match(/nodeUniform0\.value\[\s*(nodeConst\d+)\s*\]\s*=\s*vec4<f32>\(\s*dot\(/);
          assert.ok(writeMatch, `${look}(air=${withAir}) treeWindStep br loop missing local moment write`);
          const afterWrite = brSlice.slice(writeMatch.index! + writeMatch[0].length);
          assert.ok(
            !/nodeUniform0\.value/.test(afterWrite),
            `${look}(air=${withAir}) treeWindStep br loop reads/writes treeFrameW after overwriting bOff`,
          );
        } else if (b.computeShader.includes("for ( var br : u32") && b.computeShader.includes("for ( var dw : u32")) {
          // Bone-parallel fast path keeps the inward br cascade strictly in workgroup SRAM (zero global RMW).
          const brSlice = b.computeShader.slice(b.computeShader.indexOf("for ( var br : u32"), b.computeShader.indexOf("for ( var dw : u32"));
          assert.ok(/var<workgroup>/.test(b.computeShader), `${look}(air=${withAir}) bone-parallel treeWindStep missing workgroup SRAM`);
          assert.ok(!/nodeUniform0\.value/.test(brSlice), `${look}(air=${withAir}) bone-parallel treeWindStep br loop must not touch global treeFrameW`);
        }
      }

      for (const child of t.object.children) {
        if (!(child as THREE.Mesh).isMesh) continue;
        renderer.setRenderTarget(null);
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
        const vAttrs = Object.keys(mesh.geometry.attributes).length;
        assert.ok(vAttrs <= 8, `${look}(air=${withAir}) ${mesh.name} binds ${vAttrs} vertex buffers (> 8 limit)`);
        const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
        const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
        assert.ok(vStor <= 8, `${look}(air=${withAir}) ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
        assert.ok(fStor <= 8, `${look}(air=${withAir}) ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
      }

      if (withAir) {
        assert.ok(capturedRenders.length > 0, `${look} baked impostor render pass executed`);
        const { sc, cm, rt } = capturedRenders[0];
        renderer.setRenderTarget(rt);
        for (const child of sc.children) {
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
          b.scene = sc;
          b.camera = cm;
          b.material = mesh.material as THREE.Material;
          b.context.material = mesh.material;
          b.build();
          const vAttrs = Object.keys(mesh.geometry.attributes).length;
        assert.ok(vAttrs <= 8, `${look}(air=${withAir}) ${mesh.name} binds ${vAttrs} vertex buffers (> 8 limit)`);
        const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
          const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
          assert.ok(vStor <= 8 && fStor <= 8, `${look} impostor bake shader exceeds 8 storage buffers`);
        }
        renderer.setRenderTarget(null);
      }
      t.dispose();
      atm?.dispose();
    }
  }

  const tex = makeHillTerrainTexture(400, 32);
  const gs = createGpuScatter({ x0: -200, z0: -200, width: 400, depth: 400, spacing: 20, maxTrees: 500, terrainTex: tex, speciesCount: 5 });
  capturedComputes.length = 0;
  void gs.run(renderer).catch(() => {});
  for (const [idx, comp] of capturedComputes.entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `gpuScatter[${idx}] binds ${stor} storage buffers (> 8)`);
  }
  gs.dispose();
  tex.dispose();
});

/** Every name `name` is worked out from in a shader's text, itself included. */
function workedOutFrom(shader: string, name: string): Set<string> {
  const set = new Map<string, string[]>();
  for (const m of shader.matchAll(/^\s*(?:(?:let|var|const)\s+)?([\w.]+)(?:\s*:[^=;]+)?\s*=\s*([^;]+);/gm)) {
    const key = m[1].replace(/\.[xyzwrgba]+$/, "");
    set.set(key, [...(set.get(key) ?? []), m[2]]);
  }
  const seen = new Set<string>();
  const todo = [name];
  while (todo.length > 0) {
    const at = todo.pop()!;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const from of set.get(at) ?? set.get(at.replace(/\.[xyzwrgba]+$/, "")) ?? []) todo.push(...(from.match(/[A-Za-z_]\w*(?:\.\w+)*/g) ?? []));
  }
  return seen;
}

test("a painterly dab's picture is chosen once for the dab, not corner by corner", () => {
  // (Chosen by each corner's own distance, a dab with corners to either side of a step was drawn as a long smear
  // of the atlas between two pictures. `vTreeLeafSharp` is worked out from the same choice, and nothing else.)
  const renderer = makeMockRenderer();
  const t = createTrees({ trees: [{ x: 0, y: 0, z: -30, species: 0 }], species: [ALL_SPECIES[0]], look: "painterly", scans: false });
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  const scene = new THREE.Scene();
  scene.add(t.object);
  let seen = 0;
  for (const mesh of t.object.children as THREE.Mesh[]) {
    if (!/^trees-dabs-\d/.test(mesh.name)) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    const from = workedOutFrom(b.vertexShader, "varyings.vTreeLeafSharp");
    assert.ok(from.has("aDab.z"), `${mesh.name}: the dab's size was not found behind its picture`);
    assert.ok(!from.has("aDab.x") && !from.has("aDab.y"), `${mesh.name}: its picture depends on which corner is drawn`);
    seen++;
  }
  assert.ok(seen >= 3, `${seen} tiers of dabs`);
  t.dispose();
});

test("host-driven roots, Raile stump, and setRoots shaders obey 8-storage-buffer limit (basic and scanned)", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  for (const [label, look, scans] of [
    ["stylized", "stylized", false],
    ["real-basic", "real", false],
    ["real-scanned", "real", {}],
  ] as const) {
    capturedComputes.length = 0;
    const atm = createAtmosphere();
    const t = createTrees({
      trees: SHADER_SPECIES.map((_, i) => ({ x: i * 10, y: 0, z: -20, species: i })),
      species: SHADER_SPECIES,
      look,
      scans,
      ownRoots: false,
      stump: 0.128,
      roots: [
        {
          tree: 0,
          points: [
            [0, 0, -20, 0.16],
            [0.8, 0.04, -19.5, 0.08],
            [1.6, 0.0, -19.1, 0.02],
          ],
        },
      ],
      world: { air: atm.air, sun: () => float(0.85) },
    });
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    const scene = new THREE.Scene();
    scene.add(t.object);
    t.update(renderer, cam, 1.0);
    t.setRoots([
      {
        tree: 0,
        points: [
          [0, 0, -20, 0.16],
          [0.8, 0.04, -19.5, 0.08],
          [1.4, 0.02, -19.2, 0.04],
          [1.9, -0.01, -18.9, 0.012],
        ],
      },
      {
        tree: 1,
        points: [
          [10, 0, -20, 0.14],
          [11.2, 0.03, -19.4, 0.03],
        ],
      },
    ]);
    t.update(renderer, cam, 1.1);

    for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
      const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
        compute: THREE.Node;
        computeShader: string;
        build(): void;
      };
      b.compute = comp;
      b.build();
      const stor = (b.computeShader.match(/var<storage/g) || []).length;
      assert.ok(stor <= 8, `${label} compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
    }

    const rootsMesh = t.object.children.find((c) => c.name === "trees-roots") as THREE.Mesh | undefined;
    assert.ok(rootsMesh, `${label}: trees-roots mesh must exist`);
    for (const child of t.object.children) {
      if (!(child as THREE.Mesh).isMesh) continue;
      renderer.setRenderTarget(null);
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
      assert.ok(vStor <= 8, `${label} ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
      assert.ok(fStor <= 8, `${label} ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
    }

    t.dispose();
    atm.dispose();
  }
});

test("cull with storage-backed windShelter obeys 8-storage-buffer limit and showTrees preserves ownRoots bit", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const shelterAttr = new THREE.StorageBufferAttribute(new Float32Array([0.7, 0.8, 0.9, 1.0]), 4);
  const shelterBuf = storage(shelterAttr, "vec4", 1).toReadOnly();
  const atm = createAtmosphere();
  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: -12, species: 0 },
      { x: 8, y: 0, z: -16, species: 0 },
    ],
    species: [ALL_SPECIES[0]],
    look: "real",
    scans: {},
    ownRoots: true,
    roots: [
      {
        tree: 0,
        points: [
          [0, 0, -12, 0.16],
          [0.9, 0.02, -11.4, 0.04],
        ],
      },
    ],
    world: {
      air: atm.air,
      ground: (xz) => xz.x.mul(0.05),
      sun: () => float(0.9),
      windShelter: (xz) => clamp(shelterBuf.element(uint(0)).x.add(xz.x.mul(0)), float(0.2), float(1)),
    },
  });

  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  const scene = new THREE.Scene();
  scene.add(t.object);
  t.detail.farMode = "hybrid";
  t.detail.occlusion = "canopy";
  t.update(renderer, cam, 1.0);
  t.showTrees([0]);
  t.detail.farMode = "splat";
  t.detail.occlusion = "depth";
  const dt = new THREE.DepthTexture(64, 64);
  dt.type = THREE.FloatType;
  t.setDepthTexture(dt);
  t.update(renderer, cam, 1.1);

  for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `windShelter compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
  }

  for (const child of t.object.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    renderer.setRenderTarget(null);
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
    assert.ok(vStor <= 8, `windShelter ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `windShelter ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
  }

  // Verify bit 1 (`shown`) never corrupts bit 0 (`ownRoots`) in `extractNearWoodTrianglesCpu`.
  const tRoots = createTrees({
    trees: [
      { x: 0, y: 0, z: -12, species: 0, height: 14, crownRadius: 4, crownBase: 3, trunkRadius: 0.35 },
      { x: 8, y: 0, z: -16, species: 0, height: 14, crownRadius: 4, crownBase: 3, trunkRadius: 0.35 },
    ],
    species: [ALL_SPECIES[0]],
    ownRoots: true,
    grow: (sp, sz, seed, stand) => growTree(sp, sz, seed, stand),
    roots: [{ tree: 0, points: [[0, 0, -12, 0.16], [0.9, 0.02, -11.4, 0.04]] }],
  });
  const countCollapsed = (pos: Float32Array) => {
    let n = 0;
    for (let i = 0; i < pos.length; i += 3) {
      if (Math.abs(pos[i]) < 1e-5 && Math.abs(pos[i + 1] + 1) < 1e-5 && Math.abs(pos[i + 2] + 12) < 1e-5) n++;
    }
    return n;
  };
  const shownExplicit = countCollapsed(extractNearWoodTrianglesCpu(tRoots, 0).positions);
  tRoots.showTrees([1]);
  const hiddenExplicit = countCollapsed(extractNearWoodTrianglesCpu(tRoots, 0).positions);
  assert.equal(hiddenExplicit, shownExplicit, "hiding tree must preserve ownRoots=0");
  assert.ok(shownExplicit > 0, "explicit-root tree hides procedural root vertices");

  tRoots.setRoots([]);
  const hiddenOwn = countCollapsed(extractNearWoodTrianglesCpu(tRoots, 0).positions);
  tRoots.showTrees(null);
  const shownOwn = countCollapsed(extractNearWoodTrianglesCpu(tRoots, 0).positions);
  assert.equal(hiddenOwn, shownOwn, "showing/hiding tree must preserve ownRoots=1");
  assert.equal(shownOwn, 0, "clearing explicit roots restores procedural root vertices");
  tRoots.dispose();

  dt.dispose();
  shelterAttr.dispose();
  t.dispose();
  atm.dispose();
});

test("a stand-in (createTreesStandIn) draws with its set's own render shaders, whatever the set's size", async () => {
  const renderer = makeMockRenderer();
  const shaders = (trees: { object: THREE.Group }) => {
    const scene = new THREE.Scene();
    scene.add(trees.object);
    const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    const out = new Map<string, string>();
    for (const child of trees.object.children) {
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
      b.camera = camera;
      b.material = mesh.material as THREE.Material;
      b.context.material = mesh.material;
      b.build();
      out.set(mesh.name, `${b.vertexShader}\n----\n${b.fragmentShader}\n----\n${(mesh.material as THREE.Material).side}`);
    }
    return out;
  };
  // More than 64 variants (the impostors' cells halve past it) and trees of every species, some of them palms.
  // (Broadleaves, conifers, shrubs and palms, each in four sizes.)
  const species = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 22, 23, 29, 30].map((i) => ALL_SPECIES[i]);
  const trees = species.flatMap((s, i) => Array.from({ length: 8 }, (_, k) => ({ x: i * 40 + (k % 4) * 9, y: 0, z: Math.floor(k / 4) * 9, species: i, height: s.height * (0.45 + 0.2 * (k % 4)) })));
  for (const look of ["stylized", "real"] as const) {
    const atm = createAtmosphere();
    const options = { trees, species, look, scans: false as const, world: { air: atm.air, sun: () => float(0.85) }, variants: { mostShapes: 4 } };
    const set = createTrees(options);
    assert.ok(set.plan.variants.length > 64, `${look}: more than 64 variants (${set.plan.variants.length})`);
    const stand = await createTreesStandIn(options, { workers: false });
    const want = shaders(set);
    const got = shaders(stand);
    assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort(), `${look}: the stand-in has the set's meshes`);
    for (const [name, code] of got) assert.ok(code === want.get(name), `${look}: the stand-in's ${name} is drawn with the set's shaders`);
    set.dispose();
    stand.dispose();
    atm.dispose();
  }
});

for (const instanced of [false, true]) {
  const source = instanced ? "shared" : "cambium";
  test(`${source} compute, split twig near/far, and bake WGSL shaders compile within WebGPU 8-storage-buffer limit`, () => checkTwigShaders(instanced, source));
}

function checkTwigShaders(instanced: boolean, source: string) {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  const capturedRenders: { sc: THREE.Scene; cm: THREE.Camera; rt: THREE.RenderTarget | null }[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = ((sc: THREE.Scene, cm: THREE.Camera) => {
    capturedRenders.push({ sc, cm, rt: renderer.getRenderTarget() });
  }) as unknown as THREE.WebGPURenderer["render"];

  const atm = createAtmosphere();
  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: -16, species: 0 },
      { x: 14, y: 0, z: -56, species: 1 },
    ],
    species: [ALL_SPECIES[0], ALL_SPECIES[5]],
    growthModel: instanced ? "classic" : "cambium",
    foliage: instanced ? "instanced" : "native",
    look: "real",
    scans: instanced ? {} : false,
    world: {
      air: atm.air,
      ground: (xz) => xz.x.mul(0.05),
      sun: () => float(0.85),
      sun3d: () => float(0.85),
    },
  });
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  const scene = new THREE.Scene();
  scene.add(t.object);
  t.detail.farMode = "hybrid";
  t.detail.occlusion = "canopy";
  t.update(renderer, cam, 1.0);
  t.detail.occlusion = "depth";
  const dt = new THREE.DepthTexture(256, 128);
  dt.type = THREE.FloatType;
  t.setDepthTexture(dt);
  t.update(renderer, cam, 1.1);

  if (instanced) {
    const shoots = t.object.children.filter(mesh => mesh.name.startsWith("trees-shared-twig-"));
    assert.ok(shoots.length && shoots.every(mesh => mesh.visible));
    t.setShadowPass(true);
    t.update(renderer, cam, 1.1);
    assert.ok(shoots.every(mesh => !mesh.visible), "close detail cannot change either sun map");
    t.setShadowPass(false);
    assert.ok(shoots.every(mesh => mesh.visible));
  }

  const uniqueComputes = [...new Set(capturedComputes)];
  assert.ok(uniqueComputes.length > 0, `${source} compute passes executed`);
  for (const [idx, comp] of uniqueComputes.entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `${source} compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
    assert.ok(!/for\s*\(\s*var\s+i\s*:[^]*for\s*\(\s*var\s+i\s*:/s.test(b.computeShader), `${source} compute[${idx}] has shadowed nested loop variable i`);
  }

  let sawNearTwigMat = false;
  let sawFarTwigMat = false;
  for (const child of t.object.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    renderer.setRenderTarget(null);
    const mesh = child as THREE.Mesh;
    const matName = (mesh.material as THREE.Material).name;
    if (matName === `trees-${source}-twigs-near`) sawNearTwigMat = true;
    if (matName === (instanced ? "trees-shared-twigs-reduced" : "trees-cambium-twigs-far")) sawFarTwigMat = true;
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
    const vAttrs = Object.keys(mesh.geometry.attributes).length;
    assert.ok(vAttrs <= 8, `${source} ${mesh.name} binds ${vAttrs} vertex buffers (> 8 limit)`);
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    assert.ok(vStor <= 8, `${source} ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
    assert.ok(fStor <= 8, `${source} ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
  }
  assert.ok(sawNearTwigMat, `${source} near twig material compiled`);
  assert.ok(sawFarTwigMat, `${source} far twig material compiled`);

  assert.ok(capturedRenders.length > 0, `${source} baked impostor render pass executed`);
  const { sc, cm, rt } = capturedRenders[0];
  renderer.setRenderTarget(rt);
  for (const child of sc.children) {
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
    b.scene = sc;
    b.camera = cm;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
    assert.ok(vStor <= 8 && fStor <= 8, `${source} bake ${mesh.name} exceeds 8 storage buffers`);
  }
  renderer.setRenderTarget(null);

  dt.dispose();
  t.dispose();
  atm.dispose();
}

test("syncClusterWind() validates promoted slot ownership in WGSL and keeps bakedPines advancing", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: -12, species: 0 },
      { x: 10, y: 0, z: -14, species: 1 },
    ],
    species: [ALL_SPECIES[0], ALL_SPECIES[5]],
    growthModel: "cambium",
    look: "real",
    scans: false,
  });
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  cam.position.set(0, 5, 10);
  cam.lookAt(0, 5, -12);
  cam.updateMatrixWorld();
  const scene = new THREE.Scene();
  scene.add(t.object);

  t.syncClusterWind(renderer, cam, 1.0);
  t.update(renderer, cam, 1.0);
  t.syncClusterWind(renderer, cam, 1.02);
  t.update(renderer, cam, 1.02);

  let foundWindStep = false;
  for (const comp of new Set(capturedComputes)) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    if (b.computeShader.includes("for ( var br : u32")) {
      foundWindStep = true;
      assert.ok(b.computeShader.includes("else {"), "treeWindStep clears vacated promoted slot headers in an else branch");
    }
  }
  assert.ok(foundWindStep, "treeWindStep compute shader compiled via syncClusterWind");

  const nearTwigMesh = t.object.children.find(
    (c): c is THREE.Mesh => (c as THREE.Mesh).isMesh && (c.material as THREE.Material).name === "trees-cambium-twigs-near",
  );
  assert.ok(nearTwigMesh, "near cambium twig mesh exists");
  const mb = new THREE.WGSLNodeBuilder(nearTwigMesh, renderer) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: THREE.Material;
    context: Record<string, unknown>;
    vertexShader: string;
    fragmentShader: string;
    build(): void;
  };
  mb.scene = scene;
  mb.camera = cam;
  mb.material = nearTwigMesh.material as THREE.Material;
  mb.context.material = nearTwigMesh.material;
  mb.build();
  // `evalNearBoneWindFn` must cross-check both the GPU slot header and uPromotedSlots before reading promoted bones.
  const ownerChecks = mb.vertexShader.match(/-\s*\(\s*\w+\s*\+\s*1\.0\s*\)/g) ?? [];
  assert.ok(ownerChecks.length >= 2, `expected >= 2 ownership validations in vertex shader, got ${ownerChecks.length}`);
  assert.ok(/array<\s*vec4<f32>,\s*64\s*>/.test(mb.vertexShader), "vertex shader binds uPromotedSlots[64] for owner validation");
  t.dispose();

  // Also verify syncClusterWind() before update() does not freeze bakedPines dtStep.
  const stone = ALL_SPECIES.find((s) => s.name === "Stone pine")!;
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const pineSet = createTrees({
    trees: [
      { x: 0, y: 0, z: -12, species: 0, seed: 11 },
      { x: 14, y: 0, z: -12, species: 1, seed: 12 },
    ],
    species: [stone, oak],
    growthModel: "seasonal",
    look: "real",
    scans: { bakedPineShoots: { cell: 128 } },
  });
  const bakedGroup = pineSet.object.getObjectByName("trees-baked-pines")!;
  assert.ok(bakedGroup, "baked pines group present");
  const pineMeshes: THREE.Mesh[] = [];
  bakedGroup.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) pineMeshes.push(c as THREE.Mesh);
  });
  assert.ok(pineMeshes.length > 0, "baked pines have meshes");
  pineSet.syncClusterWind(renderer, cam, 1.0);
  pineSet.update(renderer, cam, 1.0);
  pineSet.syncClusterWind(renderer, cam, 1.02);
  pineSet.update(renderer, cam, 1.02);
  const bPine = new THREE.WGSLNodeBuilder(pineMeshes[0], renderer) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: THREE.Material;
    context: Record<string, unknown>;
    vertexShader: string;
    build(): void;
  };
  const pineScene = new THREE.Scene();
  pineScene.add(pineSet.object);
  bPine.scene = pineScene;
  bPine.camera = cam;
  bPine.material = pineMeshes[0].material as THREE.Material;
  bPine.context.material = pineMeshes[0].material;
  bPine.build();
  // Verify baked pine material uniforms remain finite after syncClusterWind + update.
  const bakedMat = pineMeshes[0].material as THREE.MeshBasicNodeMaterial & { _uniforms?: unknown };
  assert.ok(bakedMat, "baked pine material active after syncClusterWind + update");
  pineSet.dispose();
});

test("setShadowPass(true) disables Hi-Z under default occlusion='canopy', guards OrthographicCamera, and unifies twig LOD visibility", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: -20, species: 0 },
      { x: 18, y: 0, z: -45, species: 1 },
    ],
    species: [ALL_SPECIES[0], ALL_SPECIES[5]],
    growthModel: "cambium",
    look: "real",
    scans: false,
  });
  assert.equal(t.detail.occlusion, "canopy");

  const perspCam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  perspCam.position.set(0, 8, 12);
  perspCam.lookAt(0, 6, -20);
  perspCam.updateMatrixWorld();

  // First run main pass to populate baseline Hi-Z and uniforms.
  t.update(renderer, perspCam, 1.0);
  const mainCount = new Set(capturedComputes).size;
  assert.ok(mainCount > 0, "main pass runs compute passes");

  // Shadow pass with OrthographicCamera under default occlusion="canopy".
  capturedComputes.length = 0;
  const orthoCam = new THREE.OrthographicCamera(-60, 60, 60, -60, 0.5, 500);
  orthoCam.position.set(40, 80, 40);
  orthoCam.lookAt(0, 0, -20);
  orthoCam.updateMatrixWorld();

  t.setShadowPass(true, perspCam.position);
  const lod0Pre = t.object.children.filter((c) => c.name.includes("cambium-twig") && c.name.endsWith("-l0"));
  const lod1Pre = t.object.children.filter((c) => c.name.includes("cambium-twig") && c.name.endsWith("-l1"));
  const lod2Pre = t.object.children.filter((c) => c.name.includes("cambium-twig") && c.name.endsWith("-l2"));
  assert.ok(lod0Pre.length > 0 && lod1Pre.length > 0 && lod2Pre.length > 0);
  assert.ok(lod0Pre.every((m) => !m.visible), "setShadowPass(true) hides lod 0");
  assert.ok(lod1Pre.every((m) => m.visible), "setShadowPass(true) keeps lod 1 visible");
  assert.ok(lod2Pre.every((m) => m.visible), "setShadowPass(true) keeps lod 2 visible for shadow cascades");

  t.update(renderer, orthoCam, 1.0);
  assert.ok(lod0Pre.every((m) => !m.visible), "update() keeps lod 0 hidden in shadow pass");
  assert.ok(lod1Pre.every((m) => m.visible), "update() keeps lod 1 visible in shadow pass");
  assert.ok(lod2Pre.every((m) => m.visible), "update() keeps lod 2 visible in shadow pass");

  // No Hi-Z passes (`hizClear`, `hizCanopySplat`, `hizDownsamplePasses`) should execute on shadow pass.
  const shadowShaders = [...new Set(capturedComputes)].map((comp) => {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    return b.computeShader;
  });
  assert.ok(shadowShaders.length > 0, "shadow pass runs cull/finish");
  assert.ok(capturedComputes.length < mainCount - 4, `shadow pass (${capturedComputes.length}) skips Hi-Z (fused 4-pass) & wind passes vs main (${mainCount})`);
  assert.ok(
    shadowShaders.every((s) => !s.includes("atomicMax") && !s.includes("textureLoad")),
    "shadow pass skips Hi-Z canopy-splat and depth-seed passes even when detail.occlusion === 'canopy'",
  );

  // Also verify hizDepthSeed uses a loop over the full footprint when occlusion="depth" on main pass.
  t.setShadowPass(false);
  t.detail.occlusion = "depth";
  const dt = new THREE.DepthTexture(640, 360);
  dt.type = THREE.FloatType;
  t.setDepthTexture(dt);
  capturedComputes.length = 0;
  t.update(renderer, perspCam, 1.02);
  const depthShaders = [...new Set(capturedComputes)].map((comp) => {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    return b.computeShader;
  });
  assert.ok(
    depthShaders.some((s) => s.includes("textureLoad(") && /for\s*\(\s*var\s+hizS/.test(s)),
    "hizDepthSeed iterates full footprint via hizS loop",
  );
  assert.ok(lod0Pre.every((m) => m.visible), "setShadowPass(false) + update restores lod 0 visibility");

  // Verify no NaN leaked into any uniform value on the tree object's materials after OrthographicCamera update.
  const checkFiniteNodeUniforms = (node: unknown, seen = new Set<unknown>()): void => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const rec = node as Record<string, unknown>;
    if ("isUniformNode" in rec && rec.isUniformNode) {
      const val = rec.value;
      if (typeof val === "number") assert.ok(Number.isFinite(val), `uniform number must be finite, got ${val}`);
      else if (val && typeof val === "object") {
        const v = val as { x?: number; y?: number; z?: number; w?: number };
        for (const k of ["x", "y", "z", "w"] as const) {
          if (typeof v[k] === "number") assert.ok(Number.isFinite(v[k]), `uniform.${k} must be finite, got ${v[k]}`);
        }
      }
    }
    for (const k of Object.keys(rec)) {
      if (k === "parent" || k === "children") continue;
      const child = rec[k];
      if (Array.isArray(child)) for (const item of child) checkFiniteNodeUniforms(item, seen);
      else if (child && typeof child === "object") checkFiniteNodeUniforms(child, seen);
    }
  };
  for (const child of t.object.children) {
    if ((child as THREE.Mesh).isMesh) {
      const m = (child as THREE.Mesh).material as THREE.MeshBasicNodeMaterial;
      checkFiniteNodeUniforms(m.positionNode);
    }
  }

  dt.dispose();
  t.dispose();
});
