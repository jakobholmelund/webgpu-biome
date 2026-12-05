#!/usr/bin/env node
// The trees' render pipelines and the size of their shaders, counted as three makes them: each mesh's material
// put together into WGSL (as a WebGPU renderer would, on a stand-in for one), and the meshes whose vertex and
// fragment shaders and sides come out the same counted as one pipeline.
//
//   node --experimental-strip-types tools/shader-sizes.ts [course] [--look=stylized] [--json=<file>] [--dump=<dir>] [--base=<version>]
//
// The course's trees are the hole bench's (lab/holes/out/<course>-*.json, not in git), made as the game makes
// them: one set of the course's holes (`courseTrees`), `variants: { mostShapes: 4 }`, the painted look
// (`--look=real` and the others too).
// `--base=0.5.1` counts lab/holes/base-0.5.1's source instead of this one's.
// `--stand-in`: also the stand-in for the set (`createTreesStandIn`), and whether each of its meshes' shaders is
// the set's own mesh's, letter for letter.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import * as THREE from "three/webgpu";
import { float } from "three/tsl";

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const course = args.find((a) => !a.startsWith("--")) ?? "c01";
const base = flag("base");
const dump = flag("dump");
const jsonOut = flag("json");
/** The look: the game's own, painted (`stylized`), unless `--look=` says another. */
const look = (flag("look") ?? "stylized") as import("../src/index.ts").TreeLook;
const lib = (await import(base ? `../lab/holes/base-${base}/src/index.ts` : "../src/index.ts")) as typeof import("../src/index.ts");

const dir = new URL("../lab/holes/out/", import.meta.url).pathname;
const species = JSON.parse(readFileSync(join(dir, `${course}-species.json`), "utf8"));
/** `--holes=1,3`: only these holes' trees. */
const only = flag("holes")?.split(",").map((h) => `${course}-h${h.padStart(2, "0")}.json`) ?? null;
const holes = readdirSync(dir)
  .filter((f) => f.startsWith(`${course}-h`) && f.endsWith(".json") && (!only || only.includes(f)))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as { list: import("../src/index.ts").TreeInstance[]; swell: number | string | null });
const swell = typeof holes[0].swell === "number" ? holes[0].swell : 0;
const made = lib.courseTrees(holes.map((h) => h.list));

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

// (With air and a sun, as the game gives them: `world`.)
const atmosphere = lib.createAtmosphere();
const options: import("../src/index.ts").TreesOptions = {
  world: { air: atmosphere.air, sun: () => float(0.85) },
  trees: made.trees,
  species,
  look,
  ownRoots: false,
  roots: new Float32Array(0),
  ...(swell > 0 ? { stump: swell } : {}),
  variants: { mostShapes: 4 },
};
const trees = lib.createTrees(options);
const scene = new THREE.Scene();
scene.add(trees.object);
const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
const hash = (code: string) => createHash("sha1").update(code).digest("hex").slice(0, 10);

/** A mesh's shaders, as three puts them together for it. */
const shadersOf = (mesh: THREE.Mesh, scene: THREE.Scene) => {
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
  return b;
};

interface Row {
  mesh: string;
  vertex: number;
  fragment: number;
  pipeline: number;
  /** Its vertex and fragment shaders' and side's hash. */
  code: string;
}
const rows: Row[] = [];
const pipelines = new Map<string, number>();
const modules = new Map<string, number>();
let order = 0;
for (const child of trees.object.children) {
  const mesh = child as THREE.Mesh;
  if (!mesh.isMesh) continue;
  const b = shadersOf(mesh, scene);
  const material = mesh.material as THREE.Material;
  const key = `${b.vertexShader}\n----\n${b.fragmentShader}\n----\n${material.side}`;
  if (!pipelines.has(key)) pipelines.set(key, pipelines.size);
  if (dump) {
    mkdirSync(join(dump, "set"), { recursive: true });
    writeFileSync(join(dump, "set", `${mesh.name}.vertex.wgsl`), b.vertexShader);
    writeFileSync(join(dump, "set", `${mesh.name}.fragment.wgsl`), b.fragmentShader);
  }
  for (const [stage, code] of [
    ["vertex", b.vertexShader],
    ["fragment", b.fragmentShader],
  ] as const) {
    if (modules.has(code)) continue;
    modules.set(code, code.length);
    if (dump) {
      mkdirSync(dump, { recursive: true });
      writeFileSync(join(dump, `${String(order++).padStart(3, "0")}-${stage}_${material.name}.wgsl`), code);
    }
  }
  rows.push({ mesh: mesh.name, vertex: b.vertexShader.length, fragment: b.fragmentShader.length, pipeline: pipelines.get(key)!, code: hash(key) });
}

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
console.log(`${course}: ${made.trees.length} trees, ${base ? `base ${base}` : "this source"}, ${look} look, mostShapes 4`);
console.log("mesh".padEnd(26), "vertex".padStart(10), "fragment".padStart(10), "pipeline".padStart(9));
for (const r of rows) console.log(r.mesh.padEnd(26), kb(r.vertex).padStart(10), kb(r.fragment).padStart(10), String(r.pipeline).padStart(9));
const total = [...modules.values()].reduce((s, n) => s + n, 0);
console.log(`${rows.length} meshes, ${pipelines.size} pipelines, ${modules.size} shader modules, ${kb(total)} of WGSL (${total} bytes)`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ course, base, rows, pipelines: pipelines.size, modules: modules.size, bytes: total }, null, 1));
let failed = false;
if (args.includes("--stand-in")) {
  const stand = await lib.createTreesStandIn(options, { workers: false });
  const standScene = new THREE.Scene();
  standScene.add(stand.object);
  const ofSet = new Map(rows.map((r) => [r.mesh, r.code]));
  let same = 0;
  const meshes = stand.object.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[];
  for (const mesh of meshes) {
    const b = shadersOf(mesh, standScene);
    const code = hash(`${b.vertexShader}\n----\n${b.fragmentShader}\n----\n${(mesh.material as THREE.Material).side}`);
    const want = ofSet.get(mesh.name);
    if (dump) {
      mkdirSync(join(dump, "stand-in"), { recursive: true });
      writeFileSync(join(dump, "stand-in", `${mesh.name}.vertex.wgsl`), b.vertexShader);
      writeFileSync(join(dump, "stand-in", `${mesh.name}.fragment.wgsl`), b.fragmentShader);
    }
    if (want === code) same++;
    else {
      failed = true;
      console.log(`stand-in ${mesh.name}: ${want ? "shaders differ from the set's" : "a mesh the set has not"}`);
    }
  }
  for (const r of rows) if (!meshes.some((m) => m.name === r.mesh)) (failed = true), console.log(`stand-in: no ${r.mesh}`);
  console.log(`stand-in: ${meshes.length} meshes, ${same} drawn with the set's own shaders`);
  stand.dispose();
}
trees.dispose();
atmosphere.dispose();
if (failed) process.exit(1);
