// The trees' pipelines, timed: a course's set of trees made as the game makes it (`createTreesAsync`, `most`, by
// default 4, of the hole bench's course: lab/holes/out, not in git), its pipelines made the way a host makes them
// (`renderer.compileAsync`, so `createRenderPipelineAsync`), one at a time on a quiet page, as a phone was
// measured. Every shader module gets an unused variable of its own, so that no cache answers: a comment would not
// do on a Mac, where Tint leaves comments out of the Metal source and Metal keeps its own cache of what it
// compiled from that source, across browser profiles.
//
//   lab/compile.html                 this build's trees, the painted look (the game's)
//   &look=real                       another look
//   &lib=base&base=0.5.1             another build's (lab/holes/base-<version>, as for lab/holes.html)
//   &all=1                           every pipeline at once, as three asks for them, instead of one at a time
//   &course=c01&most=4
//   &stand=1                         the set's stand-in first (`createTreesStandIn`), its pipelines timed, and
//                                    then the set's own (those the stand-in has not made)
//
// It logs one line for each render pipeline (its material, its vertex and fragment shaders' bytes, how long it
// took), then "done". Run it through tools/holes.mjs --page=compile, or open it in a window in view.

import * as THREE from "three/webgpu";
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
  const basePath = `./holes/base-${query.get("base") ?? "0.5.1"}/src/index.ts`;
  const lib: typeof Lib = libName === "base" ? await import(/* @vite-ignore */ basePath) : await import("../src/index");
  const together = query.get("all") === "1";
  const course = query.get("course") ?? "c01";
  const look = (query.get("look") ?? "stylized") as Lib.TreeLook;
  const most = Number(query.get("most") ?? 4);

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU here");
  renderer.setSize(960, 540, false);
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;

  // Each module: its own unused variable (so no cache has it), and its size.
  const moduleBytes = new Map<GPUShaderModule, { label: string; bytes: number }>();
  const ownModule = device.createShaderModule.bind(device);
  device.createShaderModule = (d: GPUShaderModuleDescriptor) => {
    const main = d.code.indexOf("fn main(");
    const at = main >= 0 ? d.code.indexOf("{", main) : -1;
    const bytes = d.code.length;
    const code = at > 0 ? `${d.code.slice(0, at + 1)}\n\tvar treesNoCache : f32 = ${Math.random()};${d.code.slice(at + 1)}` : d.code;
    const m = ownModule({ ...d, code });
    moduleBytes.set(m, { label: d.label ?? "", bytes });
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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#9fb7c9");
  const camera = new THREE.PerspectiveCamera(50, 960 / 540, 0.1, 20000);
  // (Three's own pipelines first, uncounted: the background and the output's.)
  await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);
  await device.queue.onSubmittedWorkDone();

  // The course's set, every hole's trees once (`courseTrees`), as the game hands them over.
  const species = (await (await fetch(`./holes/out/${course}-species.json`)).json()) as Lib.TreeSpecies[];
  const holes: { list: Lib.TreeInstance[]; swell: number | string | null }[] = [];
  for (let h = 1; h <= 18; h++) {
    const res = await fetch(`./holes/out/${course}-h${String(h).padStart(2, "0")}.json`);
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) holes.push(await res.json());
  }
  const swell = typeof holes[0].swell === "number" ? holes[0].swell : 0;
  const made0 = lib.courseTrees(holes.map((h) => h.list));
  const atmosphere = lib.createAtmosphere();
  const options: Lib.TreesOptions = { trees: made0.trees, species, look, ownRoots: false, roots: new Float32Array(0), ...(swell > 0 ? { stump: swell } : {}), variants: { mostShapes: most }, world: { air: atmosphere.air } };
  /** The set's pipelines made, and timed, the way a host makes them. */
  const timed = async (what: string) => {
    made.length = 0;
    timing = true;
    const t0 = performance.now();
    await renderer.compileAsync(scene, camera);
    const total = performance.now() - t0;
    timing = false;
    // (Which material each pipeline is of: three names a pipeline after its material.)
    const names = new Map<string, string>();
    scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat)) names.set(`renderPipeline_${mat.name || mat.type}_${mat.id}`, mat.name || o.name || "?");
    });
    for (const p of made) p.label = names.get(p.label) ?? p.label;
    for (const p of made) log(`${p.label.padEnd(22)} vertex ${String(p.vertex).padStart(9)} B  fragment ${String(p.fragment).padStart(7)} B  ${p.ms.toFixed(0).padStart(6)} ms`);
    log(`${what}: ${made.length} render pipelines in ${total.toFixed(0)} ms`);
    return { made: made.map((p) => ({ ...p })), total };
  };
  // (The first hole's trees, seen from over its middle.)
  const first = holes[0].list;
  const cx = first.reduce((s, t) => s + t.x, 0) / first.length;
  const cz = first.reduce((s, t) => s + t.z, 0) / first.length;
  camera.position.set(cx, 60, cz + 120);
  camera.lookAt(cx, 0, cz);
  camera.updateMatrixWorld();

  const stand = query.get("stand") === "1";
  let standIn: { made: unknown[]; total: number; grownMs: number } | null = null;
  let standTrees: Lib.Trees | null = null;
  if (stand) {
    const t = performance.now();
    standTrees = await lib.createTreesStandIn(options, { cache: false });
    const grownMs = performance.now() - t;
    await standTrees.ready;
    scene.add(standTrees.object);
    standTrees.update(renderer, camera, 1);
    await device.queue.onSubmittedWorkDone();
    await new Promise((r) => setTimeout(r, 1500));
    log(`stand-in grown in ${grownMs.toFixed(0)} ms`);
    standIn = { ...(await timed("stand-in")), grownMs };
  }
  const trees = await lib.createTreesAsync(options, { cache: false });
  await trees.ready;
  scene.add(trees.object);
  // (The stand-in is let go of only once the set is drawn: three keeps a pipeline while something draws with it.)
  if (standTrees) scene.remove(standTrees.object);

  // (The trees' own passes first, which it makes as it is first updated, and then quiet: nothing else on the card.)
  trees.update(renderer, camera, 1);
  await device.queue.onSubmittedWorkDone();
  await new Promise((r) => setTimeout(r, 1500));

  log(`${course}, ${trees.object.children.length} meshes, look ${look}, lib ${libName}${libName === "base" ? ` ${query.get("base") ?? "0.5.1"}` : ""}, ${together ? "all at once" : "one at a time"}`);
  const set = await timed(stand ? "the set, after its stand-in" : "the set");
  (window as unknown as { __compile: unknown }).__compile = { lib: libName, together, ...set, standIn };
  // (And a frame, to see it draws.)
  trees.update(renderer, camera, 1.1);
  renderer.render(scene, camera);
  await device.queue.onSubmittedWorkDone();
  standTrees?.dispose();
  trees.dispose();
  atmosphere.dispose();
  log("done");
}

start().catch((err) => {
  log(`failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
});
