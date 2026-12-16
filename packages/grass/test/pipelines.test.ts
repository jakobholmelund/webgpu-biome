// How many pipelines a grass asks of the card, and how large they are. No GPU: the shaders are built to WGSL
// against a stubbed backend. The squares of a form share one compute pass, and the squares drawn alike share
// one shader, so that a phone's first load compiles a handful of pipelines and not three dozen: the squares'
// own numbers are rows of a uniform table, not numbers written into each square's copy of the code (0.2.5).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { DEFAULT_LAYERS, GRASSES, MAX_SPECIES, STARTER_SPECIES, cloneSpecies, createGrass, createStillwater, heightGrid, mixedMap, mowStripes, speciesMap, type LivingFieldsOptions } from "../src/index.ts";
import { GRASS_PASSES, GRASS_PICTURES } from "../src/engine.ts";
import { TURF_SHOTS, studyCamera } from "../lab/turfStudy.ts";
import { canopySlice } from "../src/canopy.ts";
import { enteringStrips, wrappedCopies } from "../src/courseScale.ts";
import { CANOPY_TABLE } from "../src/canopyTable.ts";
import { float, positionWorld, uniformArray, vec2, vec3, vec4 } from "three/tsl";

Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
(globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
const renderer = new THREE.WebGPURenderer() as THREE.WebGPURenderer & Record<string, unknown>;
renderer._initialized = true;
renderer.hasFeature = () => false;
renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
{
  const backend = renderer.backend as unknown as Record<string, unknown>;
  backend.renderer = renderer;
  backend.isWebGPUBackend = true;
  backend.hasFeature = () => false;
  backend.isStandardDerivatives = () => true;
  backend.getMaxAnisotropy = () => 1;
}
renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);

const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };
const GOLF = () => cloneSpecies([GRASSES.bentGreen, GRASSES.ryeFairway, GRASSES.ryeFirstCut, GRASSES.redFescueRough]);
const grassOf = (species: ReturnType<typeof GOLF>, livingFields: boolean | LivingFieldsOptions = false) => {
  const ids = new Uint8Array(N * N).map((_, i) => i % species.length);
  const grass = createGrass({ livingFields, height: heightGrid(terrain), map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length), species });
  grass.setThings([{ x: 0, y: 0.076, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
  return grass;
};

/** A compute pass's WGSL. */
function computeShader(node: THREE.Node): string {
  const b = new THREE.WGSLNodeBuilder(null as unknown as THREE.Object3D, renderer) as unknown as { compute: THREE.Node; computeShader: string; build(): void };
  b.compute = node;
  b.build();
  return b.computeShader;
}

/** Each drawn square's shaders as WGSL (vertex then fragment), by mesh name. */
function drawnShaders(grass: ReturnType<typeof createGrass>): Map<string, string> {
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
  const out = new Map<string, string>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith("grass-")) return;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    out.set(mesh.name, `${b.vertexShader}\n${b.fragmentShader}`);
  });
  return out;
}

// Bytes of WGSL a compute pass may come to (0.2.4: 170-197 KB each, and one for each square; 0.2.5: 36-92 KB;
// 0.2.7: 31-63 KB, the canopy's and the strains' and the colonies' cells loops and not written out).
const COMPUTE_MOST = { track: 10_000, reset: 2_000, sites: 36_000, fine: 70_000, tufts: 70_000 };

test("a grass has five compute passes, one for each form of square and not one for each square, each under its size", () => {
  for (const species of [STARTER_SPECIES, GOLF()]) {
    const grass = grassOf(species);
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    assert.deepEqual(Object.keys(passes).sort(), Object.keys(COMPUTE_MOST).sort());
    for (const [name, node] of Object.entries(passes)) {
      const bytes = computeShader(node).length;
      assert.ok(bytes < COMPUTE_MOST[name as keyof typeof COMPUTE_MOST], `${name}: ${bytes} bytes`);
    }
    grass.dispose();
  }
});

test("the squares drawn alike have the very same shaders: three for the leaves, two for the flowers", () => {
  const grass = grassOf(GOLF());
  const shaders = drawnShaders(grass);
  const same = (names: string[]) => {
    const present = names.filter((n) => shaders.has(`grass-${n}`));
    assert.ok(present.length >= 2, `${names.join(", ")}: ${present.length} drawn`);
    for (const n of present) assert.equal(shaders.get(`grass-${n}`), shaders.get(`grass-${present[0]}`), `${n} draws as ${present[0]} does`);
  };
  // (The nearest squares' leaves are folded; the other fine squares' are flat; far off they are tufts.)
  same(["Near0", "Near1", "Near2"]);
  same(["Peak", "Mid", "NearLie0", "Wide"]);
  same(["Far", "Horizon"]);
  assert.equal(new Set(shaders.values()).size, 5, [...shaders.keys()].join(", "));
  grass.dispose();
});

test("Living Fields splits near draws within the same five compute passes and leaf materials", () => {
  const grass = grassOf(STARTER_SPECIES, true);
  const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
  assert.deepEqual(Object.keys(passes).sort(), Object.keys(COMPUTE_MOST).sort());
  for (const [name, node] of Object.entries(passes)) {
    const shader = computeShader(node);
    assert.ok(shader.length < COMPUTE_MOST[name as keyof typeof COMPUTE_MOST], `${name}: ${shader.length} bytes`);
    if (name === "fine") assert.equal(shader.match(/atomicAdd\(/g)?.length, 1);
  }
  const shaders = drawnShaders(grass);
  assert.equal(new Set(shaders.values()).size, 5);
  const mid = grass.object.getObjectByName("grass-Mid") as THREE.Mesh;
  const near = grass.object.getObjectByName("grass-Near0") as THREE.Mesh;
  const flat = grass.object.getObjectByName("grass-Near0Flat") as THREE.Mesh;
  assert.equal(flat.parent, near);
  assert.equal(flat.material, mid.material);
  assert.equal(flat.geometry.attributes.position.count * 3, near.geometry.attributes.position.count);
  assert.equal(shaders.get(flat.name), shaders.get(mid.name));
  const original = grassOf(STARTER_SPECIES);
  assert.equal(original.object.getObjectByName(flat.name), undefined);
  const before = drawnShaders(original);
  const samples = (code: string) => code.match(/textureSample\w*\(/g)?.length ?? 0;
  for (const mesh of [mid, near]) {
    assert.ok(samples(shaders.get(mesh.name)!) <= samples(before.get(mesh.name)!));
  }
  original.dispose();
  grass.dispose();
});

test("a fine Living Fields specimen keeps coverage on thin leaves and cutout seed heads", () => {
  for (const living of [false, true]) {
    const grass = grassOf(cloneSpecies([GRASSES.fescueInSeed]), { smoothTransitions: living });
    const specimen = grass.createSpecimen({ x: 0, y: 0, z: 0 });
    specimen.set("clump", 0);
    const mesh = specimen.object.getObjectByName("grass-specimen") as THREE.Mesh;
    const { vertex, fragment } = meshShaders(mesh);
    assert.equal((mesh.material as THREE.Material).alphaToCoverage, living);
    assert.equal(vertex.includes("vGrassCoverSpecimen"), living);
    assert.equal(fragment.includes("vGrassCoverSpecimen"), living);
    specimen.dispose();
    grass.dispose();
  }
});

test("the overhead ground keeps the same textures and uses fewer noise samples", () => {
  const shader = (smoothTransitions: boolean) => {
    const grass = grassOf(cloneSpecies([GRASSES.fescueInSeed]), { smoothTransitions });
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(grass.groundColor(vec2(positionWorld.x, positionWorld.z)), 1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    const { fragment } = meshShaders(mesh);
    mesh.geometry.dispose();
    material.dispose();
    grass.dispose();
    return fragment;
  };
  const before = shader(false);
  const after = shader(true);
  const textures = (s: string) => s.match(/:\s*texture_\w+/g)?.length ?? 0;
  const samples = (s: string) => s.match(/textureSample\w*\(/g)?.length ?? 0;
  assert.equal(textures(after), textures(before));
  assert.ok(samples(after) < samples(before));
});

test("the turf shadow pass reuses both targets, sleeps in flight and refreshes on descent", () => {
  const grass = grassOf(GOLF(), true);
  const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.01, 100);
  const widths: number[] = [];
  const targets = new Set<THREE.RenderTarget>();
  let target: THREE.RenderTarget | null = null;
  const device = {
    backend: {},
    getDrawingBufferSize: renderer.getDrawingBufferSize,
    compute() {},
    getRenderTarget: () => target,
    setRenderTarget(t: THREE.RenderTarget | null) { target = t; },
    render(object: THREE.Object3D, light: THREE.OrthographicCamera) {
      if (object !== grass.object) return;
      assert.ok(target);
      targets.add(target);
      widths.push(2 / light.projectionMatrix.elements[0]);
    },
  } as unknown as THREE.WebGPURenderer;
  const draw = (height: number, pitch = -0.23) => {
    camera.position.set(0, height, 0);
    camera.rotation.x = pitch;
    grass.update(device, camera, 0, { x: 0, y: 0, z: 0 });
    assert.equal(target, null);
  };
  draw(0.13);
  draw(0.13);
  assert.equal(widths.length, 1);
  assert.ok(Math.abs(widths[0] - 1.28) < 1e-6);
  draw(0.36);
  assert.ok(widths[1] > widths[0] && widths[1] < 4.8);
  // A quick change in projection refreshes even on a normally skipped frame.
  draw(0.45);
  assert.ok(widths[2] > widths[1] && widths[2] < 4.8);
  draw(15);
  draw(15);
  assert.equal(widths.length, 3);
  draw(0.13, -1.2);
  assert.ok(Math.abs(widths[3] - 4.8) < 1e-6);
  assert.equal(targets.size, 2);
  grass.setSpecies([GRASSES.fescueInSeed]);
  draw(0.13);
  draw(0.13);
  assert.ok(Math.abs(widths[4] - 4.8) < 1e-6);
  grass.look.leafShadows = false;
  draw(0.13);
  draw(0.13);
  assert.equal(widths.length, 5);
  grass.dispose();
});

test("the adaptive draws count each plant once and report their actual triangle counts", async () => {
  const grass = grassOf(STARTER_SPECIES, true);
  const draws = grass.object.getObjectByName("grass-Near0") as THREE.Mesh;
  const readback = {
    getArrayBufferAsync: ({ array }: { array: Uint32Array }) => {
      const args = array.slice();
      for (const [i, name] of ["grass-Near0", "grass-Near0Flat"].entries()) {
        const mesh = grass.object.getObjectByName(name) as THREE.Mesh;
        const draw = mesh.geometry.indirectOffset / 4;
        assert.equal(args[draw], mesh.geometry.index!.count);
        args[draw + 1] = i + 1;
      }
      return args.buffer;
    },
  } as unknown as THREE.WebGPURenderer;
  assert.equal(await grass.countDrawn(readback), 3);
  assert.equal(grass.stats.bladeTriangles, (20 + 2 * 6) * DEFAULT_LAYERS.near[0].blades);
  draws.visible = false;
  assert.equal(await grass.countDrawn(readback), 0);
  assert.equal(grass.stats.bladeTriangles, 0);
  grass.dispose();
});

test("a host can supply maturity for ground, leaves and tufts and omit near layers", () => {
  const ids = new Uint8Array(N * N);
  let calls = 0;
  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 1),
    species: [GRASSES.rough],
    layers: { ...DEFAULT_LAYERS, near: [] },
    livingFields: { seedHeads: false },
    world: { maturity: (xz) => { calls++; return xz.x.add(0.12345); } },
  });
  assert.equal(grass.object.getObjectByName("grass-Near0Flat"), undefined);
  const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
  for (const name of ["fine", "tufts"]) assert.match(computeShader(passes[name]), /0\.12345/);
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)), 1);
  const { fragment } = meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material));
  assert.match(fragment, /0\.12345/);
  assert.equal(fragment.match(/:\s*texture_\w+/g)?.length, 4);
  assert.equal(calls, 3);
  grass.dispose();
});

test("Stillwater alternates history, resizes, restores the caller's target and disposes both passes", () => {
  const temporal = createStillwater();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const host = new THREE.RenderTarget();
  let active = host, width = 640;
  const draws: THREE.RenderTarget[] = [];
  const materials = new Set<THREE.Material>();
  const stub = {
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(width, 360),
    getRenderTarget: () => active,
    setRenderTarget: (rt: THREE.RenderTarget) => { active = rt; },
    render: (obj: THREE.Object3D) => {
      draws.push(active);
      if (obj instanceof THREE.QuadMesh) materials.add(obj.material as THREE.Material);
    },
  };
  const frame = () => temporal.render(stub as unknown as THREE.WebGPURenderer, scene, camera);
  frame();
  frame();
  assert.equal(draws[0].samples, 4);
  assert.ok(draws[0].depthTexture);
  assert.equal(draws[0], draws[3]);
  assert.notEqual(draws[1], draws[4]);
  assert.equal(draws[2], host);
  assert.equal(draws[5], host);
  width = 800;
  temporal.reset();
  frame();
  assert.equal(draws[1], draws[7]);
  assert.equal(draws[4].width, 800);
  assert.equal(materials.size, 2);
  let disposed = 0;
  for (const resource of [draws[0], draws[1], draws[4], ...materials]) {
    resource.addEventListener("dispose", () => disposed++);
  }
  stub.render = () => { throw new Error("draw failed"); };
  assert.throws(frame, /draw failed/);
  assert.equal(active, host);
  temporal.dispose();
  assert.equal(disposed, 5);
  host.dispose();
});

test("Stillwater only compiles with smooth transitions and shares marks between ground and blades", () => {
  for (const smoothTransitions of [false, true]) {
    const grass = grassOf(GOLF(), { stillwater: true, smoothTransitions });
    assert.equal(grass.look.stillwater, smoothTransitions);
    grass.setImprints([{ x: 0, z: 0, dx: 0.23, dz: 0, radius: 0.012, pressure: 0.5, at: 2 }]);
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    for (const pass of ["fine", "tufts"]) {
      const shader = computeShader(passes[pass]);
      assert.equal(shader.includes("grassStillwater"), smoothTransitions);
      assert.equal(shader.includes("grassImprintCount"), smoothTransitions);
    }
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = vec4(grass.groundColor(positionWorld.xz), 1);
    const { fragment } = meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat));
    assert.equal(fragment.includes("grassImprintCount"), smoothTransitions);
    grass.dispose();
  }
});

test("a scrolling turf cache replaces each entering world texel exactly once, including negative wraps", () => {
  const size = 8;
  const start = { x: -4, z: 3 };
  for (let dx = -10; dx <= 10; dx++) for (let dz = -10; dz <= 10; dz++) {
    const next = { x: start.x + dx, z: start.z + dz };
    const actual = new Set<number>();
    for (const rect of enteringStrips(start, next, size)) {
      for (const { x, z } of wrappedCopies(rect, size)) {
        assert.ok(x.to >= 0 && z.to >= 0 && x.to + x.count <= size && z.to + z.count <= size);
        for (let i = 0; i < x.count; i++) for (let j = 0; j < z.count; j++) {
          const wx = rect.x + x.from + i, wz = rect.z + z.from + j;
          assert.equal(((wx % size) + size) % size, x.to + i);
          assert.equal(((wz % size) + size) % size, z.to + j);
          assert.ok(wx < start.x || wx >= start.x + size || wz < start.z || wz >= start.z + size);
          const index = (z.to + j) * size + x.to + i;
          assert.ok(!actual.has(index));
          actual.add(index);
        }
      }
    }
    assert.equal(actual.size, size * size - Math.max(0, size - Math.abs(dx)) * Math.max(0, size - Math.abs(dz)));
  }
  assert.deepEqual(enteringStrips(undefined, start, size), [{ ...start, width: size, height: size }]);
});

test("changing the mower retains the prior grain and changes the cache key", () => {
  const mow = mowStripes({ pattern: "checkerboard", heading: 23 });
  const key = mow.cacheKey!();
  mow.pattern = "concentric";
  assert.notEqual(key, mow.cacheKey!());
  assert.equal(mow.previousPattern, "checkerboard");
  mow.pattern = "concentric";
  assert.equal(mow.previousPattern, "checkerboard");
  mow.heading = 51;
  assert.ok(Math.abs(mow.previousHeading - 23) < 1e-5);
  const moved = mow.cacheKey!();
  mow.x = 12;
  assert.notEqual(moved, mow.cacheKey!());
});

test("Macro Realism is opt-in and stays off the flat, tuft and placement shaders", () => {
  const base = grassOf(GOLF(), true);
  const detail = grassOf(GOLF(), { macroRealism: true });
  const disabled = grassOf(GOLF(), { cutTurf: false, macroRealism: true });
  try {
    assert.equal(base.look.macroRealism, false);
    assert.equal(disabled.look.macroRealism, false);
    assert.equal(detail.look.macroRealism, true);
    const shaders = drawnShaders(detail);
    const baseline = drawnShaders(base);
    assert.equal(new Set(shaders.values()).size, 5);
    assert.match(shaders.get("grass-Near0")!, /grassMacro/);
    for (const name of ["Near0Flat", "Mid", "Horizon", "Far"]) {
      const key = "grass-" + name;
      assert.ok(shaders.get(key) === baseline.get(key) && shaders.has(key), `${key} shader changed with Macro Realism`);
    }
    const passes = (detail as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    for (const pass of Object.values(passes)) assert.doesNotMatch(computeShader(pass), /grassMacro/);
    assert.doesNotMatch(baseline.get("grass-Near0")!, /grassMacro|vGrassProfile/);
  } finally {
    for (const grass of [base, detail, disabled]) grass.dispose();
  }
});

test("green and collar studies project the ball into the measured reference framing on sloped ground", () => {
  const ground = (x: number, z: number) => x * 0.074 - z * 0.014;
  const ball = new THREE.Vector3(1, 0.098, 0);
  const radius = 0.021335;
  for (const key of ["low", "high", "collar"] as const) {
    const target = TURF_SHOTS[key];
    const v = studyCamera(key, ball, radius, ground);
    const camera = new THREE.PerspectiveCamera(v.fov, 1.5, 0.02, 400);
    camera.position.set(v.x, ground(v.x, v.z) + v.eye, v.z);
    camera.rotation.set(v.pitch, v.yaw, 0, "YXZ");
    camera.updateMatrixWorld();
    const point = ball.clone().applyMatrix4(camera.matrixWorldInverse);
    const focal = camera.projectionMatrix.elements[5] * 832;
    const denom = point.z ** 2 - radius ** 2;
    const x = 1248 - focal * point.x * point.z / denom;
    const y = 832 + focal * point.y * point.z / denom;
    const diameter = 2 * radius * focal * Math.sqrt(denom + point.y ** 2) / denom;
    assert.ok(Math.abs(x - target.x) < 1 && Math.abs(y - target.y) < 1 && Math.abs(diameter - target.diameter) < 1);
  }
});

test("Turf detail keeps both fine draws in step without extra textures, placements or tuft work", () => {
  const base = grassOf(GOLF(), { macroRealism: true });
  const turf = grassOf(GOLF(), { macroRealism: true, turfDetail: true });
  const disabled = grassOf(GOLF(), { turfDetail: true });
  try {
    assert.ok(turf.look.turfDetail && !base.look.turfDetail && !disabled.look.turfDetail);
    const before = drawnShaders(base), after = drawnShaders(turf);
    const textures = (wgsl: string) => wgsl.match(/:\s*texture_\w+/g)?.length ?? 0;
    // Mid shares the flat fine-blade shader, only Far and Horizon draw tufts.
    for (const key of ["grass-Near0", "grass-Near0Flat", "grass-Mid"]) {
      assert.match(after.get(key)!, /grassTurfDetail/);
      assert.doesNotMatch(before.get(key)!, /grassTurfDetail/);
      assert.equal(textures(after.get(key)!), textures(before.get(key)!));
    }
    for (const key of ["grass-Horizon", "grass-Far"]) assert.ok(before.get(key) === after.get(key), key);
    const passes = (turf as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    for (const pass of Object.values(passes)) assert.doesNotMatch(computeShader(pass), /grassTurfDetail/);
  } finally {
    for (const grass of [base, turf, disabled]) grass.dispose();
  }
});

test("Mowing Edges shares plant buffers and texture bindings and needs Course Scale", () => {
  const base = grassOf(GOLF(), { courseScale: true });
  const active = grassOf(GOLF(), { courseScale: true, mowingEdges: true });
  const disabled = grassOf(GOLF(), { mowingEdges: true });
  const passes = (grass: typeof base) => (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
  const bindings = (wgsl: string) => wgsl.match(/:\s*texture_\w+|var<storage/g)?.length ?? 0;
  try {
    assert.ok(active.look.mowingEdges && !base.look.mowingEdges && !disabled.look.mowingEdges);
    const before = passes(base), after = passes(active);
    assert.deepEqual(Object.keys(before), Object.keys(after));
    for (const key of ["fine", "tufts"]) {
      const plain = computeShader(before[key]), lit = computeShader(after[key]);
      assert.doesNotMatch(plain, /grassMowingEdges|grassCutTexture/);
      assert.match(lit, /grassMowingEdges/);
      assert.equal(bindings(lit), bindings(plain));
    }
    const draws = drawnShaders(active);
    for (const key of ["grass-Near0", "grass-Near0Flat", "grass-Mid"]) assert.match(draws.get(key)!, /grassCutTexture/);
  } finally {
    for (const grass of [base, active, disabled]) grass.dispose();
  }
});

test("Course Scale compiles independently and with Ground Truth for both ground interfaces", () => {
  for (const groundTruth of [false, true]) {
    const species = GOLF();
    const grass = createGrass({
      height: heightGrid(terrain), species, mow: mowStripes({ pattern: "diamond" }),
      map: speciesMap({ ids: new Uint8Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length),
      livingFields: { courseScale: true, mowingEdges: groundTruth, groundTruth, canopy: true, stillwater: true },
    });
    assert.equal(grass.look.courseScale, true);
    assert.equal(grass.look.groundTruth, groundTruth);
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    for (const name of ["fine", "tufts"]) assert.match(computeShader(passes[name]), /grassCourseScale/);
    for (const method of ["groundColor", "groundShade"] as const) {
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.colorNode = vec4(grass[method](positionWorld.xz), 1);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      const { fragment } = meshShaders(mesh);
      assert.match(fragment, /grassCourseScale/);
      assert.equal(fragment.includes("grassGroundTruth"), groundTruth);
      assert.equal(fragment.includes("grassMowingEdges"), groundTruth);
      assert.ok((fragment.match(/:\s*texture_\w+/g)?.length ?? 0) <= 16);
      mat.dispose();
      mesh.geometry.dispose();
    }
    grass.dispose();
  }
  for (const settings of [true, { courseScale: true, cutTurf: false }, { courseScale: true, smoothTransitions: false }]) {
    const grass = grassOf(GOLF(), settings);
    assert.equal(grass.look.courseScale, false);
    grass.dispose();
  }
});

test("Ground Truth shares groomed passes with both plant passes and adds just one ground texture", () => {
  for (const [groundTruth, smoothTransitions] of [[false, true], [true, false], [true, true]]) {
    const species = GOLF();
    const grass = createGrass({
      height: heightGrid(terrain),
      map: speciesMap({ ids: new Uint8Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length),
      species,
      livingFields: { canopy: true, stillwater: true, groundTruth, smoothTransitions },
      mow: {
        sample: xz => xz,
        groom: (xz, row, elevation) => vec3(xz, elevation.mul(0.43171)),
      },
    });
    const active = groundTruth && smoothTransitions;
    assert.equal(grass.look.groundTruth, active);
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = vec4(grass.groundShade(positionWorld.xz), 1);
    const { fragment } = meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat));
    for (const shader of [fragment, computeShader(passes.fine), computeShader(passes.tufts)]) {
      assert.equal(shader.includes("grassGroundTruth"), active);
      assert.equal(shader.includes("0.43171"), active);
    }
    assert.equal(fragment.match(/:\s*texture_\w+/g)?.length, active ? 6 : 5);
    grass.dispose();
  }
});

test("Canopy interpolates within the table and preserves the mean of each angular row", () => {
  assert.deepEqual(canopySlice(-1), { first: 0, blend: 0 });
  assert.deepEqual(canopySlice(1), { first: 2, blend: 1 });
  for (const y of [0.41, 0.69]) {
    const left = canopySlice(y - 1e-6), right = canopySlice(y + 1e-6);
    assert.equal(left.first + 1, right.first);
    assert.ok(left.blend > 0.999 && right.blend < 0.001);
  }
  assert.equal(CANOPY_TABLE.length, 4 * 5 * 9 * 3);
  for (let i = 0; i < CANOPY_TABLE.length; i += 27) {
    // No transverse component when the sun and eye are in the same vertical plane.
    assert.equal(CANOPY_TABLE[i + 2], 128);
    assert.equal(CANOPY_TABLE[i + 26], 128);
    let bias = 0;
    for (let j = 0; j < 27; j += 3) bias += CANOPY_TABLE[i + j] - 128;
    assert.ok(Math.abs(bias) <= 4);
  }
});

test("cut turf shares wear and mowing with the ground and only Canopy adds a texture", () => {
  for (const [cutTurf, canopy] of [[true, false], [false, true], [true, true]]) {
    const species = GOLF();
    const ids = new Uint8Array(N * N);
    const grass = createGrass({
      height: heightGrid(terrain),
      map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length),
      species,
      livingFields: { cutTurf, canopy },
      world: { wear: xz => xz.x.add(0.12347) },
      mow: { sample: (xz, row) => {
        assert.ok(row);
        return row.equal(1).select(vec2(0.43217, 0), xz);
      } },
    });
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    assert.equal(grass.look.canopy, cutTurf && canopy);
    const followsCut = (wgsl: string) => {
      assert.equal(wgsl.includes("0.12347"), cutTurf);
      assert.match(wgsl, /0\.43217/);
    };
    for (const name of ["fine", "tufts"]) followsCut(computeShader(passes[name]));
    for (const method of ["groundColor", "groundShade"] as const) {
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.colorNode = vec4(grass[method](vec2(positionWorld.x, positionWorld.z)), 1);
      const { fragment } = meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat));
      followsCut(fragment);
      if (method === "groundShade") {
        const bindings = cutTurf && canopy ? 5 : 4;
        assert.equal(fragment.match(/:\s*texture_\w+/g)?.length, bindings);
        assert.equal(fragment.match(/:\s*sampler\b/g)?.length, bindings);
      }
    }
    grass.dispose();
  }
});

test("the squares drawn alike are drawn with one material, so the renderer builds each shader's code once", () => {
  // (three knows a built shader by the nodes it was built from, not by its code: squares with a material each
  // were a build each, of the same code, some 80 ms apiece on a phone at every load.)
  const grass = grassOf(GOLF());
  const materialOf = new Map<string, THREE.Material>();
  grass.object.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.name.startsWith("grass-")) materialOf.set(mesh.name.slice(6), mesh.material as THREE.Material);
  });
  const kinds = [["Near0", "Near1", "Near2"], ["Peak", "Mid", "NearLie0", "Wide"], ["Far", "Horizon"]];
  for (const names of kinds) {
    const present = names.filter((n) => materialOf.has(n));
    assert.ok(present.length >= 2, `${names.join(", ")}: ${present.length} drawn`);
    for (const n of present) assert.equal(materialOf.get(n), materialOf.get(present[0]), `${n} is drawn with ${present[0]}'s material`);
  }
  assert.equal(new Set(kinds.flat().filter((n) => materialOf.has(n)).map((n) => materialOf.get(n))).size, 3);
  grass.dispose();
});

/** A mesh's shaders as WGSL. */
function meshShaders(mesh: THREE.Mesh): { vertex: string; fragment: string } {
  const scene = new THREE.Scene();
  scene.add(mesh);
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.material = mesh.material as THREE.Material;
  b.context.material = mesh.material;
  b.build();
  return { vertex: b.vertexShader, fragment: b.fragmentShader };
}

test("the ground's shading and pictures are under their sizes (0.2.7: loops, and the leaf not written out once for each branch)", () => {
  // (0.2.6, these four species: the shading's share of a host's ground 81 KB, the bake's leaves' vertex shader
  // 64 KB and the far tufts' 71 KB; 0.2.7: 63, 43 and 48.)
  const grass = grassOf(GOLF());
  const plain = (node: THREE.Node) => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = node;
    return meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)).fragment.length;
  };
  const shading = plain(vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)), 1)) - plain(vec4(0.5, 0.5, 0.5, 1));
  assert.ok(shading < 70_000, `groundShade: ${shading} bytes`);
  const pictures = (grass as unknown as Record<symbol, () => { bake: THREE.Mesh }>)[GRASS_PICTURES]();
  const bake = meshShaders(pictures.bake).vertex.length;
  assert.ok(bake < 50_000, `bake's vertex shader: ${bake} bytes`);
  const far = drawnShaders(grass).get("grass-Far")!.length;
  assert.ok(far < 58_000, `far tufts' shaders: ${far} bytes`);
  grass.dispose();
});

test("prepare asks the renderer for the five compute pipelines with nothing run, once, and not after dispose", async () => {
  const asked: THREE.Node[][] = [];
  const fake = { compileComputeAsync: async (nodes: THREE.Node[]) => void asked.push(nodes) } as unknown as THREE.WebGPURenderer;
  const grass = grassOf(GOLF());
  const passes = Object.values((grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]());
  await grass.prepare(fake);
  await grass.prepare(fake);
  assert.equal(asked.length, 1, "made once for a renderer");
  assert.deepEqual(new Set(asked[0]), new Set(passes));
  grass.dispose();
  await grass.prepare({ compileComputeAsync: async () => assert.fail("prepared after dispose") } as unknown as THREE.WebGPURenderer);

  // (Disposed while the renderer was still making them: they are let go of again as it ends.)
  const later = grassOf(GOLF());
  const laterPasses = Object.values((later as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]());
  const disposals = new Map<THREE.Node, number>();
  for (const n of laterPasses) n.addEventListener("dispose", () => disposals.set(n, (disposals.get(n) ?? 0) + 1));
  let finish = () => {};
  const slow = { compileComputeAsync: () => new Promise<void>((done) => (finish = done)) } as unknown as THREE.WebGPURenderer;
  const making = later.prepare(slow);
  later.dispose();
  for (const n of laterPasses) assert.equal(disposals.get(n), 1);
  finish();
  await making;
  for (const n of laterPasses) assert.equal(disposals.get(n), 2, "disposed again once made");
});

test("Living Rough is opt-in and adds no blade batches or extra compute passes", () => {
  const settings = { canopy: true, stillwater: true, groundTruth: true, courseScale: true };
  const base = grassOf(GOLF(), settings);
  const live = grassOf(GOLF(), { ...settings, livingRough: true });
  const passes = (grass: typeof base) => (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
  try {
    assert.equal(base.look.livingRough, false);
    assert.equal(live.look.livingRough, true);
    const plain = passes(base), rough = passes(live);
    assert.deepEqual(Object.keys(rough), Object.keys(plain));
    // The fine and tuft passes both use final coverage. No new texture,
    // sampler or buffer to carry contrast across to the draw.
    const resources = (wgsl: string) => wgsl.match(/:\s*(?:texture_\w+|sampler)|var<storage/g)?.sort();
    for (const key of ["fine", "tufts"]) {
      const off = computeShader(plain[key]), on = computeShader(rough[key]);
      assert.doesNotMatch(off, /grassLivingRough/);
      assert.match(on, /grassLivingRough/);
      assert.match(on, /grassGroundTruth/);
      assert.deepEqual(resources(on), resources(off));
    }
    const before = drawnShaders(base), after = drawnShaders(live);
    for (const key of ["grass-Near0", "grass-Mid", "grass-Far", "grass-Horizon"]) {
      assert.deepEqual(resources(after.get(key)!), resources(before.get(key)!));
    }
    assert.deepEqual([...after.keys()], [...before.keys()]);
    assert.doesNotMatch(before.get("grass-Near0")!, /grassLivingRough/);
    assert.match(after.get("grass-Near0")!, /grassLivingRough/);
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = vec4(live.groundShade(positionWorld.xz), 1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    const { fragment } = meshShaders(mesh);
    assert.match(fragment, /grassRoughMaterial/);
    assert.match(fragment, /grassCourseScale/);
    assert.ok((fragment.match(/:\s*texture_\w+/g)?.length ?? 0) <= 16);
    assert.match(fragment, /grassLivingRough/);
    mat.dispose();
    mesh.geometry.dispose();
  } finally {
    base.dispose();
    live.dispose();
  }
});

test("a track clears once, sleeps until stamped, fades after departure and clears on moving", () => {
  const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 100);
  camera.position.set(0, 0.8, 0);
  camera.rotation.x = -0.3;
  const grass = createGrass({
    height: heightGrid(terrain), species: GOLF(), trackSide: 384,
    map: speciesMap({ ids: new Uint8Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 4),
  });
  grass.look.leafShadows = false;
  grass.look.blooms = false;
  const track = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]().track;
  let stamped = false;
  const device = {
    backend: {}, getDrawingBufferSize: renderer.getDrawingBufferSize,
    compute(nodes: THREE.Node[]) { if (Array.isArray(nodes) && nodes.includes(track)) stamped = true; },
    render() {}, setRenderTarget() {}, getRenderTarget: () => null,
  } as unknown as THREE.WebGPURenderer;
  let time = 0;
  const check = (expected: boolean) => {
    stamped = false;
    grass.update(device, camera, time += 0.016, { x: 0, y: 0, z: 0 });
    assert.equal(stamped, expected);
    assert.equal(grass.stats.trackCells, expected ? 384 ** 2 : 0);
    assert.ok(grass.stats.dispatched > 0);
  };
  check(true);
  const point = { x: 0, z: 0, radius: 0.04, at: 0 };
  grass.setTrail([point]);
  check(false);
  grass.setTrail([point, { ...point, x: 0.1 }]);
  check(true);
  grass.setTrail([]);
  check(true);
  grass.moved();
  check(true);
  check(false);
  grass.setThings([{ x: 0, y: 0, z: 0, radius: 0.11, flat: true }]);
  check(true);
  grass.dispose();
});

test("tile dispatch skips work only when enabled and the frustum test is active", () => {
  const camera = new THREE.PerspectiveCamera(45, 1.5, 0.02, 100);
  camera.position.set(-0.4, 0.4, -0.8);
  camera.rotation.x = -0.22;
  const device = {
    backend: {}, getDrawingBufferSize: renderer.getDrawingBufferSize,
    compute() {}, render() {}, setRenderTarget() {}, getRenderTarget: () => null,
  } as unknown as THREE.WebGPURenderer;
  const results = [false, true].map(viewTiles => {
    const grass = createGrass({
      height: heightGrid(terrain), species: GOLF(), viewTiles,
      map: speciesMap({ ids: new Uint8Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 4),
    });
    grass.look.leafShadows = false;
    const run = (frustumCull: boolean) => {
      grass.distance.frustumCull = frustumCull;
      grass.update(device, camera, 0, { x: 0, y: 0, z: 0 });
      return [grass.stats.computed, grass.stats.dispatched];
    };
    const values = [run(true), run(false), run(true)];
    grass.dispose();
    return values;
  });
  const [whole, tiled] = results;
  assert.deepEqual(whole[0], whole[1]);
  assert.deepEqual(tiled[1], whole[1]);
  assert.deepEqual(tiled[0], tiled[2]);
  assert.equal(tiled[0][0], whole[0][0]);
  assert.ok(tiled[0][1] > 0 && tiled[0][1] < whole[0][1]);
});

test("stochastic ground reuses the course textures and compiles out when absent", () => {
  const render = (courseScale: boolean, stochasticGround?: boolean) => {
    const grass = grassOf(GOLF(), { courseScale, stochasticGround, groundTruth: true, livingRough: true });
    const mat = new THREE.MeshBasicNodeMaterial();
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    try {
      assert.equal(grass.look.stochasticGround, courseScale && !!stochasticGround);
      mat.colorNode = vec4(grass.groundShade(positionWorld.xz), 1);
      return meshShaders(mesh).fragment;
    } finally {
      mesh.geometry.dispose();
      mat.dispose();
      grass.dispose();
    }
  };
  const base = render(true), active = render(true, true);
  assert.doesNotMatch(base, /grassStochasticGround/);
  assert.doesNotMatch(render(false, true), /grassStochasticGround/);
  assert.match(active, /grassStochasticGround/);
  const resources = (wgsl: string) => wgsl.match(/:\s*(?:texture_\w+|sampler)|var<storage/g)?.sort();
  assert.deepEqual(resources(active), resources(base));
  const reads = (wgsl: string) => wgsl.match(/textureSample(?:Level|Grad)\(/g)?.length ?? 0;
  assert.equal(reads(active) - reads(base), 2);
});

test("compute:fine stays within WebGPU uniform (<= 12) and storage (<= 8) limits with all livingFields, mixedMap, and host uniformArray", () => {
  const allFlags: LivingFieldsOptions = {
    adaptiveBlades: true, growth: true, seedHeads: true, smoothTransitions: true,
    cutTurf: true, canopy: true, stillwater: true, groundTruth: true,
    courseScale: true, mowingEdges: true, macroRealism: true, turfDetail: true,
    livingRough: true, stochasticGround: true,
  };
  const sp = GOLF();
  const countBindings = (wgsl: string) => ({
    uniforms: (wgsl.match(/var<uniform>/g) ?? []).length,
    storages: (wgsl.match(/var<storage\b/g) ?? []).length,
  });

  // Standalone (no mixedMap, no host uniformArray): <= 9 uniforms, <= 8 storages
  const standalone = grassOf(sp, allFlags);
  const standaloneWgsl = computeShader((standalone as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]().fine);
  const standaloneCounts = countBindings(standaloneWgsl);
  assert.ok(standaloneCounts.uniforms <= 9, `standalone uniforms: ${standaloneCounts.uniforms}`);
  assert.ok(standaloneCounts.storages <= 8, `standalone storages: ${standaloneCounts.storages}`);
  standalone.dispose();

  // With mixedMap + simulated host uniformArray: <= 11 with mixedMap alone, <= 12 total with host uniformArray
  const hostArr = uniformArray([new THREE.Vector4(1, 2, 3, 4)], "vec4");
  const ids = new Uint8Array(N * N).map((_, i) => i % 3);
  const mixOnlyMap = mixedMap(speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 4), [
    { species: 2, members: [{ species: 3, share: 0.3, patchSize: 1.5 }] },
  ]);
  const withMix = createGrass({
    livingFields: allFlags,
    height: heightGrid(terrain),
    map: mixOnlyMap,
    species: sp,
    mow: mowStripes({ pattern: "diamond" }),
  });
  const mixWgsl = computeShader((withMix as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]().fine);
  const mixCounts = countBindings(mixWgsl);
  assert.ok(mixCounts.uniforms <= 11, `mixedMap uniforms: ${mixCounts.uniforms}`);
  assert.ok(mixCounts.storages <= 8, `mixedMap storages: ${mixCounts.storages}`);
  withMix.dispose();

  const withHostMap = mixedMap(speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 4), [
    { species: 2, members: [{ species: 3, share: 0.3, patchSize: 1.5 }] },
  ]);
  const withHost = createGrass({
    livingFields: allFlags,
    height: heightGrid(terrain),
    map: withHostMap,
    species: sp,
    mow: mowStripes({ pattern: "diamond" }),
    world: {
      wear: (xz) => hostArr.element(0).x.add(xz.x.mul(0)),
      wearColor: (_xz, _wear, soil) => soil,
      sun: () => float(1),
      sky: () => float(1),
      tint: () => vec3(1),
      maturity: () => float(0.5),
      shelter: () => float(0),
      windShelter: () => float(1),
    },
  });
  const hostWgsl = computeShader((withHost as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]().fine);
  const hostCounts = countBindings(hostWgsl);
  assert.ok(hostCounts.uniforms <= 12, `mixedMap+host uniforms: ${hostCounts.uniforms}`);
  assert.ok(hostCounts.storages <= 8, `mixedMap+host storages: ${hostCounts.storages}`);
  withHost.dispose();
});

test("courseGround respects runtime cleanCut, applies cutTexture without neighbour, and includes imprints and wearColor", () => {
  const sp = GOLF();
  const ids = new Uint8Array(N * N).map((_, i) => i % sp.length);
  const mixed = mixedMap(speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, sp.length), [
    { species: 2, members: [{ species: 3, share: 0.25, patchSize: 1.5 }] },
  ]);
  const grass = createGrass({
    height: heightGrid(terrain),
    map: mixed,
    species: sp,
    mow: mowStripes({ pattern: "diamond" }),
    livingFields: { courseScale: true, mowingEdges: true, stillwater: true },
    world: {
      wear: () => float(0.41234),
      wearColor: (_xz, _wear, soil) => soil.mul(vec3(0.731, 0.5, 0.25)),
    },
  });
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = vec4(grass.groundColor(positionWorld.xz), 1);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  const { fragment } = meshShaders(mesh);
  assert.match(fragment, /grassImprintCount/, "imprints sampled in courseGround");
  assert.match(fragment, /0\.731/, "wearColor applied in courseGround far branch");
  assert.match(fragment, /grassCutTexture/, "cutTexture stipple preserved even when mixedMap omits neighbour");
  mat.dispose();
  mesh.geometry.dispose();
  grass.dispose();
});

test("createStillwater guards zero-size canvas, sets MSAA tile store flags, and handles reversedDepthBuffer", () => {
  const temporal = createStillwater();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  let width = 0, height = 0;
  const targets: THREE.RenderTarget[] = [];
  let resolveMat: THREE.Material | null = null;
  const stub = {
    reversedDepthBuffer: true,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(width, height),
    getRenderTarget: () => null,
    setRenderTarget: (rt: THREE.RenderTarget | null) => { if (rt) targets.push(rt); },
    render: (obj: THREE.Object3D) => {
      if (obj instanceof THREE.QuadMesh && !resolveMat) resolveMat = obj.material as THREE.Material;
    },
  };
  // Zero-size canvas must early-return without rendering or resizing to 0.
  temporal.render(stub as unknown as THREE.WebGPURenderer, scene, camera);
  assert.equal(targets.length, 0);
  width = 640; height = 360;
  temporal.render(stub as unknown as THREE.WebGPURenderer, scene, camera);
  assert.equal(targets[0].samples, 4);
  assert.equal(targets[0].storeMultisampledColorBuffer, false);
  assert.equal(targets[0].storeMultisampledDepthBuffer, true);
  assert.ok(resolveMat);
  const b = new THREE.WGSLNodeBuilder(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), resolveMat!), renderer) as unknown as {
    scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; fragmentShader: string; build(): void;
  };
  b.scene = scene;
  b.camera = camera;
  b.material = resolveMat!;
  b.context.material = resolveMat!;
  b.build();
  // Un-reverses rawZ via mix(rawZ, 1 - rawZ, uReversedDepth) for the sky (< 1) gate.
  assert.match(b.fragmentShader, /mix\(\s*\w+\s*,\s*\(?\s*1\.0\s*-\s*\w+/);
  temporal.dispose();
});

test("setSpecies handles > MAX_SPECIES and shrinking lists cleanly without crashing", () => {
  const sp = GOLF();
  const grass = grassOf(sp, { groundTruth: true, courseScale: true });
  assert.throws(() => grass.setSpecies(Array.from({ length: MAX_SPECIES + 1 }, () => sp[0])), /At most 16/);
  // Shrinking and then growing again must not throw or keep stale cached entries.
  grass.setSpecies(sp.slice(0, 1));
  grass.setSpecies(sp);
  grass.setSpecies([]);
  grass.setSpecies(sp.slice(0, 2));
  grass.dispose();
});

test("seedHeads: false with turfDetail: true still marks folded tip rib vertices", () => {
  const sp = GOLF();
  const grass = grassOf(sp, { seedHeads: false, macroRealism: true, turfDetail: true });
  const near = grass.object.getObjectByName("grass-Near0") as THREE.Mesh;
  const aMid = near.geometry.getAttribute("aMid") as THREE.BufferAttribute;
  let hasMinusOne = false;
  for (let i = 0; i < aMid.count; i++) if (aMid.getX(i) === -1) { hasMinusOne = true; break; }
  assert.ok(hasMinusOne, "tip rib vertices marked -1 even when seedHeads is false");
  grass.dispose();
});

test("bakeCanopy restores dirty flag on failure so subsequent bakeCanopy retries", async () => {
  const sp = GOLF();
  const grass = grassOf(sp, { groundTruth: true, courseScale: true });
  let renderCalls = 0;
  let fail = true;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const fakeRenderer = {
      backend: { isWebGPUBackend: true },
      getRenderTarget: () => null,
      setRenderTarget() {},
      copyTextureToTexture() {},
      compute() {},
      getArrayBufferAsync: async () => new Float32Array(16 * 1024 * 4).buffer,
      render() {
        renderCalls++;
        if (fail) throw new Error("transient bake error");
      },
    } as unknown as THREE.WebGPURenderer;
    await grass.bakeCanopy(fakeRenderer);
    const firstCalls = renderCalls;
    assert.ok(firstCalls > 0);
    fail = false;
    await grass.bakeCanopy(fakeRenderer);
    assert.ok(renderCalls > firstCalls, "bakeCanopy retried after transient failure");
  } finally {
    console.warn = warn;
    grass.dispose();
  }
});
