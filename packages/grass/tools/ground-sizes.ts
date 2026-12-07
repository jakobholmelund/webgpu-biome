// The ground's shaders as WGSL, built against a stubbed WebGPU backend (no GPU): a host's ground material whose
// colour is `groundShade` (what the grass adds to a host's own ground shader), the same with `groundColor`, and an
// empty host material to take away; and the grass's own ground-picture materials (the canopy's picture, the bake's).
// Bytes and lines of each, and how long three took to build it (ms). With a folder, the shaders are written there too.
//
//   node --experimental-strip-types tools/ground-sizes.ts [package root, ..] [starter|golf|mixed] [dump folder]
import * as THREE from "three/webgpu";
import { writeFileSync } from "node:fs";
import { positionWorld, vec2, vec4 } from "three/tsl";
const root = process.argv[2] ?? "..";
const { GRASSES, STARTER_SPECIES, cloneSpecies, createGrass, heightGrid, speciesMap, mixedMap } = await import(new URL(root + "/src/index.ts", import.meta.url).href);
const { GRASS_PICTURES } = await import(new URL(root + "/src/engine.ts", import.meta.url).href);
Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
const renderer = new THREE.WebGPURenderer() as any;
renderer._initialized = true; renderer.hasFeature = () => false; renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
const backend = renderer.backend; backend.renderer = renderer; backend.isWebGPUBackend = true; backend.hasFeature = () => false;
backend.isStandardDerivatives = () => true; backend.getMaxAnisotropy = () => 1; renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };
const kind = process.argv[3] ?? "golf";
const species = kind === "starter" ? STARTER_SPECIES : cloneSpecies([GRASSES.bentGreen, GRASSES.ryeFairway, GRASSES.ryeFirstCut, GRASSES.redFescueRough, GRASSES.sheepsFescue, GRASSES.commonBent]);
const rows = species.length;
const ids = new Uint8Array(N * N).map((_, i) => i % Math.min(rows, 4));
let map = speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows);
if (kind === "mixed") map = mixedMap(map, [{ species: 3, members: [{ species: 4, share: 0.2, patchSize: 1.5 }, { species: 5, share: 0.15, patchSize: 2 }] }]);
const grass = createGrass({ height: heightGrid(terrain), map, species });
const dump = process.argv[4];
const out: Record<string, [number, number, number]> = {};
const build = (name: string, mesh: THREE.Mesh) => {
  const scene = new THREE.Scene(); scene.add(mesh);
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as any;
  b.scene = scene; b.camera = new THREE.PerspectiveCamera(); b.material = mesh.material; b.context.material = mesh.material;
  const t0 = performance.now();
  b.build();
  out[name] = [b.fragmentShader.length, b.fragmentShader.split("\n").length, Math.round(performance.now() - t0)];
  out[name + ".vert"] = [b.vertexShader.length, b.vertexShader.split("\n").length, 0];
  if (dump) { writeFileSync(`${dump}/${name}.frag.wgsl`, b.fragmentShader); writeFileSync(`${dump}/${name}.vert.wgsl`, b.vertexShader); }
};
const host = (which?: "groundShade" | "groundColor") => {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = which ? vec4(grass[which](vec2(positionWorld.x, positionWorld.z)), 1) : vec4(vec2(positionWorld.x, positionWorld.z), 0, 1);
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
};
build("host-empty", host());
build("host-groundShade", host("groundShade"));
build("host-groundColor", host("groundColor"));
for (const [name, mesh] of Object.entries((grass as any)[GRASS_PICTURES]() as Record<string, THREE.Mesh | null>)) if (mesh) build(name, mesh);
console.log(JSON.stringify(out).replace(/\],/g, "],\n"));
grass.dispose();
