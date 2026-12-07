// The shaders' compile times: a grass of the turf grasses with a ball in its rough, its pipelines made the way a
// host makes them (`renderer.compileAsync`, so `createRenderPipelineAsync`), but one at a time on a quiet page, as
// a phone was measured. Every shader module gets an unused variable of its own, so that no cache answers: a
// comment would not do on a Mac, where Tint leaves comments out of the Metal source and Metal keeps its own cache
// of what it compiled from that source, across browser profiles.
//
//   lab/compile.html                (this build's sources)
//   &lib=base                       (another build's: git archive <commit> src | tar -x -C lab/holes-base, as for lab/holes.html)
//   &all=1                          (every pipeline at once, as three asks for them, instead of one at a time)
//   &ground=1                       (and a host's ground under it, coloured with `groundShade` as a game's is)
//
// It logs one line for each render pipeline (its name, its vertex and fragment shaders' bytes, how long it took),
// then "done". Run it headless through tools/grounds.mjs --page compile, or open it in a window.

import * as THREE from "three/webgpu";
import { normalWorld, positionWorld, vec2, vec3, vec4 } from "three/tsl";
import type * as Lib from "../src/index";

const query = new URLSearchParams(location.search);
const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const text = parts.map(String).join(" ");
  logEl.textContent += text + "\n";
  console.log(text);
};

/** A plain copy of a pipeline's descriptor (three empties its own once it has asked for the pipeline); the browser's own GPU objects are kept as they are. */
const copy = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(copy);
  if (v && typeof v === "object" && Object.prototype.toString.call(v) === "[object Object]") return Object.fromEntries(Object.keys(v).map((k) => [k, copy((v as Record<string, unknown>)[k])]));
  return v;
};

async function start() {
  const libName = query.get("lib") ?? "new";
  const basePath = "./holes-base/src/index.ts";
  const lib: typeof Lib = libName === "base" ? await import(/* @vite-ignore */ basePath) : await import("../src/index");
  const { TURF_SPECIES, NO_GRASS, cloneSpecies, createGrass, heightGrid, speciesMap, mowStripes, thingMiddleFor } = lib;
  const together = query.get("all") === "1";

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU here");
  renderer.setSize(640, 360, false);
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;

  // Each module: its own unused variable (so no cache has it), and its size.
  const moduleBytes = new Map<GPUShaderModule, { label: string; bytes: number; counted: boolean }>();
  let counting = false;
  const ownModule = device.createShaderModule.bind(device);
  device.createShaderModule = (d: GPUShaderModuleDescriptor) => {
    const main = d.code.indexOf("fn main(");
    const at = main >= 0 ? d.code.indexOf("{", main) : -1;
    const bytes = d.code.length;
    const code = at > 0 ? `${d.code.slice(0, at + 1)}\n\tvar grassNoCache : f32 = ${Math.random()};${d.code.slice(at + 1)}` : d.code;
    const m = ownModule({ ...d, code });
    moduleBytes.set(m, { label: d.label ?? "", bytes, counted: counting });
    // (`dump=<label>`: that module's code, to the console.)
    if (query.get("dump") && d.label === query.get("dump")) console.log(`dump ${d.code}`);
    return m;
  };
  // Render pipelines: timed, and (unless `all=1`) asked for one after another, each when the last is made.
  const made: { label: string; vertex: number; fragment: number; ms: number }[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  let timing = false;
  const ownAsync = device.createRenderPipelineAsync.bind(device);
  device.createRenderPipelineAsync = (d: GPURenderPipelineDescriptor) => {
    const desc = copy(d) as GPURenderPipelineDescriptor;
    const go = async () => {
      const t = performance.now();
      const p = await ownAsync(desc);
      const ms = performance.now() - t;
      if (timing) made.push({ label: desc.label ?? "", vertex: moduleBytes.get(desc.vertex.module)?.bytes ?? 0, fragment: desc.fragment ? (moduleBytes.get(desc.fragment.module)?.bytes ?? 0) : 0, ms });
      return p;
    };
    if (together) return go();
    const next = queue.then(go);
    queue = next.catch(() => undefined);
    return next;
  };

  // Every pipeline the page asks for, render and compute, sync or not: its kind, its label, its modules' bytes, and
  // (once `census` is on) how long it took to be made. A sync one is made when the card gets to it, so it is not timed.
  const census: { kind: string; label: string; vertex: number; fragment: number; ms: number | null; async: boolean }[] = [];
  const bytesOf = (m: GPUShaderModule | undefined) => (m ? (moduleBytes.get(m)?.bytes ?? 0) : 0);
  const ownRender = device.createRenderPipeline.bind(device);
  device.createRenderPipeline = (d: GPURenderPipelineDescriptor) => {
    if (counting) census.push({ kind: "render", label: d.label ?? "", vertex: bytesOf(d.vertex.module), fragment: bytesOf(d.fragment?.module), ms: null, async: false });
    return ownRender(d);
  };
  const ownCompute = device.createComputePipeline.bind(device);
  device.createComputePipeline = (d: GPUComputePipelineDescriptor) => {
    if (counting) census.push({ kind: "compute", label: d.label ?? "", vertex: bytesOf(d.compute.module), fragment: 0, ms: null, async: false });
    return ownCompute(d);
  };
  const ownComputeAsync = device.createComputePipelineAsync.bind(device);
  device.createComputePipelineAsync = (d: GPUComputePipelineDescriptor) => {
    const desc = copy(d) as GPUComputePipelineDescriptor;
    const go = async () => {
      const t = performance.now();
      const p = await ownComputeAsync(desc);
      if (counting) census.push({ kind: "compute", label: desc.label ?? "", vertex: bytesOf(desc.compute.module), fragment: 0, ms: performance.now() - t, async: true });
      return p;
    };
    if (together) return go();
    const next = queue.then(go);
    queue = next.catch(() => undefined);
    return next;
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#c6d6e2");
  const camera = new THREE.PerspectiveCamera(50, 640 / 360, 0.02, 400);
  // (Three's own pipelines first, uncounted: the background and the output's.)
  await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);
  await device.queue.onSubmittedWorkDone();

  // A hole: a rolling ground, bands of the turf grasses from a green out to deep rough, mown, a ball in the rough.
  const species = cloneSpecies(TURF_SPECIES);
  const rows = species.length;
  const side = 96;
  const n = side / 0.5 + 1;
  const heights = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j * n + i] = 0.8 * Math.sin((i * 0.5 - 48) / 13) * Math.cos((j * 0.5 - 48) / 17);
  const grid = { heights, nx: n, nz: n, x0: -48, z0: -48, cell: 0.5 };
  const m = side / 0.125;
  const ids = new Uint8Array(m * m);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) {
      const x = -48 + (i + 0.5) * 0.125;
      const z = -48 + (j + 0.5) * 0.125;
      const off = Math.abs(x - 10 * Math.sin(z / 20));
      const band = [4, 5, 10, 12, 18, 24].findIndex((out) => off < out);
      ids[j * m + i] = Math.hypot(x + 8, z - 5) < 2 ? NO_GRASS : Math.min(band >= 0 ? band : 6, rows - 1);
    }
  }
  const height = heightGrid(grid);
  const map = speciesMap({ ids, nx: m, nz: m, x0: -48, z0: -48, cell: 0.125 }, rows);
  const grass = createGrass({ height, map, mow: mowStripes({ width: 2.5, heading: 10 }), species });
  grass.look.mown = true;
  // (Not the sun's picture of the leaves: it would draw the near layers before they are timed, and make their shaders then.)
  grass.look.leafShadows = false;
  scene.add(grass.object);
  if (query.get("ground") === "1") {
    // (The host's ground, its colour the grass's shading of it: its shader is timed with the grass's.)
    const geo = new THREE.PlaneGeometry(side, side, 64, 64).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)).mul(vec3(0.16, 0.3, 0.08)).mul(grass.light(normalWorld)), 1);
    const ground = new THREE.Mesh(geo, mat);
    ground.name = "host-ground";
    scene.add(ground);
  }
  const ball = { x: 14.5, z: 1 };
  const y = lib.heightAt(grid, ball.x, ball.z) + thingMiddleFor(species[4].height, 0.021335, 0.6);
  grass.setThings([{ x: ball.x, y, z: ball.z, radius: 0.021335, keepSeen: 0.6 }]);
  camera.position.set(ball.x - 0.9, lib.heightAt(grid, ball.x - 0.9, ball.z + 0.8) + 0.42, ball.z + 0.8);
  camera.lookAt(ball.x, y, ball.z);
  camera.updateMatrixWorld();

  // The grass's own passes first, as it is first updated: caught on their way to the card and made with
  // `compileComputeAsync` (so `createComputePipelineAsync`, as the game's load makes them), timed; then run. Then quiet.
  log(`lib ${libName}, ${together ? "all at once" : "one at a time"}`);
  const passes: unknown[] = [];
  const ownComputeCall = renderer.compute.bind(renderer);
  (renderer as unknown as { compute: (n: unknown) => void }).compute = (n: unknown) => void passes.push(...(Array.isArray(n) ? n : [n]));
  grass.update(renderer, camera, 1000, { x: ball.x, z: ball.z, focus: false });
  (renderer as unknown as { compute: typeof ownComputeCall }).compute = ownComputeCall;
  counting = true;
  const c0 = performance.now();
  await renderer.compileComputeAsync(passes as THREE.ComputeNode[]);
  const computeTotal = performance.now() - c0;
  grass.update(renderer, camera, 1000, { x: ball.x, z: ball.z, focus: false });
  await device.queue.onSubmittedWorkDone();
  await new Promise((r) => setTimeout(r, 1500));

  timing = true;
  const t0 = performance.now();
  await renderer.compileAsync(scene, camera);
  const total = performance.now() - t0;
  timing = false;
  // (Which layer each pipeline is of: three names a pipeline after its material.)
  const names = new Map<string, string>();
  scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (mat && !Array.isArray(mat)) names.set(`renderPipeline_${mat.type}_${mat.id}`, o.name || "?");
  });
  for (const p of made) p.label = names.get(p.label) ?? p.label;
  for (const p of made) log(`${p.label.padEnd(18)} vertex ${String(p.vertex).padStart(9)} B  fragment ${String(p.fragment).padStart(7)} B  ${p.ms.toFixed(0).padStart(6)} ms`);
  log(`${made.length} render pipelines in ${total.toFixed(0)} ms`);
  // (And every shader module over 50 KB that was made, the computes' too, by size.)
  for (const { label, bytes } of [...moduleBytes.values()].filter((x) => x.bytes > 50000).sort((a, b) => b.bytes - a.bytes)) log(`module ${label.padEnd(30)} ${String(bytes).padStart(9)} B`);
  // The census: every pipeline asked for since the grass was made (its computes, then its render pipelines, with
  // the sun's picture of the leaves if `shadows=1`), and the modules they are made of, each counted once.
  for (const p of made) census.push({ kind: "render", label: p.label, vertex: p.vertex, fragment: p.fragment, ms: p.ms, async: true });
  if (query.get("shadows") === "1") {
    grass.look.leafShadows = true;
    grass.update(renderer, camera, 1000, { x: ball.x, z: ball.z, focus: false });
    grass.update(renderer, camera, 1000, { x: ball.x, z: ball.z, focus: false });
    await device.queue.onSubmittedWorkDone();
  }
  counting = false;
  const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
  log("census:");
  for (const p of census) log(`  ${p.kind.padEnd(7)} ${p.label.replace(/^(computePipeline_compute_|renderPipeline_)/, "").padEnd(30)} ${kb(p.vertex).padStart(10)} ${p.fragment ? kb(p.fragment).padStart(9) : "".padStart(9)}  ${p.ms === null ? "  (sync)" : `${p.ms.toFixed(0).padStart(6)} ms`}`);
  const pipeBytes = census.reduce((n, p) => n + p.vertex + p.fragment, 0);
  const modules = [...moduleBytes.values()].filter((m) => m.counted);
  const modBytes = modules.reduce((n, m) => n + m.bytes, 0);
  log(`census: ${census.filter((p) => p.kind === "compute").length} compute + ${census.filter((p) => p.kind === "render").length} render pipelines, ${kb(pipeBytes)} of WGSL counted per pipeline; ${modules.length} modules made, ${kb(modBytes)}`);
  log(`computes made in ${computeTotal.toFixed(0)} ms`);
  (window as unknown as { __compile: unknown }).__compile = { lib: libName, together, made, total, computeTotal, census, modules: modules.length, modBytes };
  // (And a frame, to see it draws.)
  renderer.render(scene, camera);
  await device.queue.onSubmittedWorkDone();
  grass.dispose();
  height.dispose();
  map.dispose();
  log("done");
}

start().catch((err) => {
  log(`failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
});
