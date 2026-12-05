// Each grass layer's WGSL, built against a stubbed WebGPU backend (no GPU): its vertex and fragment shaders' bytes,
// and how long three took to build them (ms). With a folder, the shaders are written there too.
//
//   node --experimental-strip-types tools/shader-sizes.ts [package root, ..] [starter|golf] [dump folder]
import * as THREE from "three/webgpu";
import { writeFileSync } from "node:fs";
const root = process.argv[2] ?? "..";
const { GRASSES, STARTER_SPECIES, cloneSpecies, createGrass, heightGrid, speciesMap } = await import(new URL(root + "/src/index.ts", import.meta.url).href);
Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
(globalThis as any).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
const renderer = new THREE.WebGPURenderer() as any;
renderer._initialized = true; renderer.hasFeature = () => false; renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
const backend = renderer.backend; backend.renderer = renderer; backend.isWebGPUBackend = true; backend.hasFeature = () => false;
backend.isStandardDerivatives = () => true; backend.getMaxAnisotropy = () => 1; renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };
const species = process.argv[3] === "golf" ? cloneSpecies([GRASSES.bentGreen, GRASSES.ryeFairway, GRASSES.ryeFirstCut, GRASSES.redFescueRough]) : STARTER_SPECIES;
const rows = species.length;
const ids = new Uint8Array(N * N).map((_, i) => i % rows);
const grass = createGrass({ height: heightGrid(terrain), map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows), species });
grass.setThings([{ x: 0, y: 0.076, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
const scene = new THREE.Scene(); scene.add(grass.object);
const cam = new THREE.PerspectiveCamera();
const out: Record<string, [number, number]> = {};
const dump = process.argv[4];
grass.object.traverse((obj: any) => {
  if (!obj.isMesh || !obj.name.startsWith("grass-")) return;
  const b = new THREE.WGSLNodeBuilder(obj, renderer) as any;
  b.scene = scene; b.camera = cam; b.material = obj.material; b.context.material = obj.material;
  const t0 = performance.now();
  b.build();
  out[obj.name] = [b.vertexShader.length, b.fragmentShader.length, Math.round(performance.now() - t0)] as any;
  if (dump) { writeFileSync(`${dump}/${obj.name}.vert.wgsl`, b.vertexShader); writeFileSync(`${dump}/${obj.name}.frag.wgsl`, b.fragmentShader); }
});
console.log(JSON.stringify(out, null, 0).replace(/\],/g, "],\n"));
grass.dispose();
