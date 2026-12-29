// More twigs than there is room for: who loses them. A wood of 520 birches seen from 60 m outside asks three and a half
// times what one form's list holds. All its trees were thinned alike, so those in front, which hide the rest, kept one shoot of leaves
// in four, twice as big, while their hanging wood, which has no such list, stayed whole: half bare. The shader that shares
// the room out is run here, as it is written, by numbers.
//
//   node --test test/twig-room.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { createTrees } from "../src/index.ts";
import { ALL_SPECIES } from "../src/species.ts";

/** The compute shaders of a wood, built, not run. */
function computesOf(): string[] {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }) as THREE.WebGPURenderer & Record<string, unknown>;
  renderer._initialized = true;
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
  Object.assign(renderer.backend, { renderer, isWebGPUBackend: true, hasFeature: () => false, isStandardDerivatives: () => true, getMaxAnisotropy: () => 1 });
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
  for (const k of ["clear", "copyTextureToTexture", "render"]) (renderer as Record<string, unknown>)[k] = () => {};
  const passes = new Set<THREE.Node>();
  renderer.compute = ((p: THREE.Node | THREE.Node[]) => { for (const q of [p].flat()) passes.add(q); }) as never;
  const s = ALL_SPECIES.find((x) => x.name === "Silver birch")!;
  const trees = createTrees({
    species: [s], look: "real", scans: false, growthModel: "cambium", sparseTwigs: true, variants: { perSpecies: 1, buckets: 1 },
    trees: Array.from({ length: 400 }, (_, i) => ({ x: (i % 20) * 6, y: 0, z: -30 - 6 * Math.floor(i / 20), species: 0, height: 9, crownRadius: 2.5, crownBase: 1.5, trunkRadius: 0.1 })),
  } as never);
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  new THREE.Scene().add(trees.object);
  trees.update(renderer, camera, 0.5);
  const out = [...passes].map((compute) => {
    const b = new THREE.WGSLNodeBuilder(null as never, renderer) as unknown as { compute: THREE.Node; computeShader: string; build(): void };
    b.compute = compute;
    b.build();
    return b.computeShader;
  });
  trees.dispose();
  return out;
}

/** A shader of plain numbers and `if`s as a function of the buffer it reads: what it writes, by buffer. */
function runs(code: string): (state: Uint32Array) => Record<string, Record<number, number[]>> {
  const reads = code.match(/atomicLoad\( &(\w+)\.value/)![1], size = code.match(/if \( instanceIndex >= object\.\w+ \) \{ return; \}/)!;
  const body = code.slice(code.indexOf(size[0]) + size[0].length, code.lastIndexOf("}"))
    .replace(/atomicLoad\( &\w+\.value/g, "atomicLoad( state").replace(/(\w+)\.value\[ ([^;]*?) \] = /g, (_, b, at) => `(out.${b} ??= {})[ ${at} ] = `)
    .replace(/\b(\d+(?:\.\d+)?)u\b/g, "$1");
  const vars = [...code.matchAll(/var<private> (nodeVar\d+)/g)].map((m) => m[1]);
  const run = new Function("state", "out", "atomicLoad", "f32", "u32", "max", "min", "vec4f", `let ${vars.join(", ")};\n${body.replace(/vec4<f32>/g, "vec4f")}`);
  assert.ok(reads);
  return (state) => {
    const out = {};
    run(state, out, (v: number) => v, Number, Math.trunc, Math.max, Math.min, (...v: number[]) => v);
    return out;
  };
}

// (As engine.ts has them: `ROOM_FROM`, `ROOM_BINS`, `ROOM_PARTS`, and how much of a full list is for a tree so far off, `roomShare`.)
const FROM = 12, BINS = 6, PARTS = 16, LODS = 5, LIST = 130_000;
const share = (far: number) => (FROM / far) ** 2;

test("a list too short for the twigs in view is shared by how far off the trees stand, and one that is long enough is not touched", () => {
  const shaders = computesOf();
  const prep = shaders.filter((s) => (s.match(/atomicLoad/g) ?? []).length > LODS * BINS && /vec4<f32>\( nodeVar/.test(s));
  assert.equal(prep.length, 1, "a pass that knows how far off the trees stand that ask");
  // (The buffers a compute stage may read are eight: this is told in one of those there were.)
  for (const s of shaders) assert.ok((s.match(/var<storage/g) ?? []).length <= 8);
  assert.ok(shaders.some((s) => /144\.0 \/ \( nodeConst\d+ \* nodeConst\d+ \)/.test(s) && /\* 89\.3 \)/.test(s)), "each twig is kept by its tree's distance");
  const run = runs(prep[0]);

  /** The share of its twigs a tree keeps, by how far off it stands: trees that ask so many each of the last form. */
  const kept = (trees: { far: number; twigs: number }[], lod = 2): number[] => {
    const state = new Uint32Array(2 + 4 * LODS * BINS * 2);
    for (const { far, twigs } of trees) {
      const bin = Math.max(0, Math.min(BINS - 1, Math.floor(Math.log2(far / FROM)))), row = 2 + (lod * BINS + bin) * 2;
      state[row] += twigs;
      state[row + 1] += Math.ceil(twigs * share(far / 2 ** bin) * PARTS);
    }
    const cells = Object.values(run(state)).map((b) => Object.entries(b).filter(([, v]) => Array.isArray(v))).find((c) => c.length > 0)!;
    const told = cells.sort((a, b) => Number(a[0]) - Number(b[0])).flatMap(([, v]) => v as unknown as number[]);
    return trees.map(({ far }) => Math.min(1, told[2 + lod] * share(far)));
  };
  const wood = (from: number, to: number, n: number, twigs: number) => Array.from({ length: n }, (_, i) => ({ far: from + ((to - from) * i) / n, twigs }));
  const drawn = (trees: { far: number; twigs: number }[], k: number[]) => trees.reduce((a, t, i) => a + t.twigs * k[i], 0);

  const few = wood(40, 200, 120, 1000);
  assert.deepEqual(kept(few), few.map(() => 1), "all fit: all stay");

  // The birches from outside: 460,000 asked.
  const out = wood(60, 190, 460, 1000), k = kept(out);
  assert.ok(k[0] > 3 * (LIST / 460_000), `the front keeps its leaves: ${k[0]}, where all alike would keep 0.28`);
  assert.ok(k.every((x, i) => i === 0 || x <= k[i - 1]), "the farther the fewer");
  assert.ok(k.at(-1)! > 0.02, "and none loses all");
  // (The kept grow by one over the root of their share: to one size in the picture, past the trees that keep all.)
  const grown = out.map((t, i) => 1 / Math.sqrt(k[i]) / t.far).filter((_, i) => k[i] < 1);
  assert.ok(Math.max(...grown) < 1.001 * Math.min(...grown), "one size in the picture");
  assert.ok(drawn(out, k) <= LIST && drawn(out, k) > 0.75 * LIST, `${drawn(out, k)} of ${LIST}`);

  // From inside it, near and far together, and a wood all at one distance: never more than the list holds, and most of it used.
  for (const trees of [wood(12, 70, 240, 1500), wood(100, 101, 300, 1000), [...wood(12, 20, 30, 4000), ...wood(90, 380, 500, 900)]]) {
    const kk = kept(trees), n = drawn(trees, kk);
    assert.ok(n <= LIST && n > 0.7 * LIST, `${n} of ${LIST}`);
    assert.ok(kk.every((x, i) => i === 0 || trees[i].far < trees[i - 1].far || x <= kk[i - 1] + 1e-9));
  }

  // As the eye moves, no jump: ten centimetres change what a tree keeps by a hair.
  for (let step = 0, was = kept(out); step < 200; step++) {
    const at = out.map((t) => ({ ...t, far: t.far - 0.1 * (step + 1) })), now = kept(at);
    now.forEach((x, i) => assert.ok(Math.abs(x - was[i]) < 0.03, `step ${step}, ${at[i].far.toFixed(1)} m: ${was[i]} to ${x}`));
    was = now;
  }
});
