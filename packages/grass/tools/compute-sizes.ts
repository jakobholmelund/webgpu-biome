// Each of a grass's compute passes as WGSL, built against a stubbed WebGPU backend (no GPU): its bytes, its lines,
// and how long three took to build it (ms). With a folder, the shaders are written there too. (The twin of
// shader-sizes.ts, for the passes: `GRASS_PASSES`, which a grass before 0.2.5 does not have.)
//
//   node --experimental-strip-types tools/compute-sizes.ts [package root, ..] [starter|golf] [dump folder]
import * as THREE from "three/webgpu";
import { writeFileSync } from "node:fs";
const root = process.argv[2] ?? "..";
const { GRASSES, STARTER_SPECIES, cloneSpecies, createGrass, heightGrid, speciesMap } = await import(new URL(root + "/src/index.ts", import.meta.url).href);
const { GRASS_PASSES } = await import(new URL(root + "/src/engine.ts", import.meta.url).href);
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
const dump = process.argv[4];
const out: Record<string, [number, number, number]> = {};
for (const [name, node] of Object.entries(grass[GRASS_PASSES]() as Record<string, any>)) {
  const b = new THREE.WGSLNodeBuilder(null, renderer) as any;
  b.compute = node;
  const t0 = performance.now();
  b.build();
  const code = b.computeShader as string;
  out[name] = [code.length, code.split("\n").length, Math.round(performance.now() - t0)];
  if (dump) writeFileSync(`${dump}/${name}.comp.wgsl`, code);
}
console.log(JSON.stringify(out).replace(/\],/g, "],\n"));
grass.dispose();
