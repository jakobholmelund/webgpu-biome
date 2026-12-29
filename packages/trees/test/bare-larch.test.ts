// A larch without its needles. A clothed conifer's twigs have their wood in their sprays' pictures from a few metres off
// (cambium/clothe.ts), so when a larch dropped its needles all its fine twigs went with them, and only its limbs stood.
//
//   node --test test/bare-larch.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import * as sparse from "../src/cambium/sparse.ts";
import { type TwigPrototype, buildTwigPrototypesLod } from "../src/cambium/twigs.ts";
import { ALL_SPECIES, createTrees, speciesToCambiumDna } from "../src/index.ts";
import { SCAN_LOOKS, leafSet } from "../src/scans.ts";

const ROW = 12;
const speciesOf = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** A species' three twigs of one form as the engine lays them, their triangles spread out, each in a slot of the largest. */
function bankOf(name: string, lod: 0 | 1): sparse.ShootBank {
  const sp = speciesOf(name), dna = speciesToCambiumDna(sp), look = SCAN_LOOKS[name];
  const options = { seed: 713, leafSet: leafSet(look.leaves)!, leafDroop: dna.leafDroop, tipRadiusM: dna.tipRadiusMm / 1000, leafScaleCm: look.leafCm, needleSpray: look.needleSpray };
  const near = buildTwigPrototypesLod(dna.twigForm, 0, 3, options), tier: TwigPrototype[] = lod ? buildTwigPrototypesLod(dna.twigForm, 1, 3, options, near) : near;
  const slot = Math.max(...tier.map((t) => t.index.length)), verts = new Float32Array(3 * slot * ROW);
  tier.forEach((t, v) => {
    for (let k = 0; k < slot; k++) {
      const c = t.index[Math.min(k, t.index.length - 1)];
      verts.set([...t.position.subarray(c * 3, c * 3 + 3), t.uv[c * 2], ...t.normal.subarray(c * 3, c * 3 + 3), t.uv[c * 2 + 1], ...t.aLeafMeta.subarray(c * 4, c * 4 + 4)], (v * slot + k) * ROW);
    }
  });
  return { verts, from: () => 0, formOf: [0], slots: [slot], shapes: 3, needled: () => (!look.needleSpray ? false : look.needleSpray.rosetteCm ? "larch" : "clothed") };
}

/** The triangles of wood among `count` corners from the first, each as its numbers; those with no size are left out. */
function woodOf(verts: Float32Array, first: number, count: number): string[] {
  const out: string[] = [];
  for (let k = first; k + 2 < first + count; k += 3) {
    const at = [0, 1, 2].map((i) => [...verts.subarray((k + i) * ROW, (k + i + 1) * ROW)]);
    const alike = (a: number[], b: number[]) => a.every((x, i) => x === b[i]);
    if (at[0][8] < 0.5 && !alike(at[0], at[1]) && !alike(at[1], at[2]) && !alike(at[0], at[2])) out.push(at.flat().join());
  }
  return out;
}

test("a larch's bare twig is all the wood its near one has, in a plain one's slot", () => {
  assert.equal(typeof sparse.bareShoots, "function", "there are bare twigs");
  const near = bankOf("European larch", 0), plain = bankOf("European larch", 1), bare = sparse.bareShoots(near, plain)!;
  // (No larger than a plain one, so that a slot for it asks for no more triangles of the trees that keep their needles.)
  assert.equal(bare.verts.length, plain.verts.length);
  for (let v = 0; v < 3; v++) {
    const wood = woodOf(near.verts, v * near.slots[0], near.slots[0]), kept = woodOf(bare.verts, v * plain.slots[0], plain.slots[0]);
    assert.equal(woodOf(plain.verts, v * plain.slots[0], plain.slots[0]).length, 0, "a plain one has no wood of its own");
    assert.ok(wood.length >= 20, `${wood.length} triangles of wood near to`);
    assert.deepEqual(kept, wood, `twig ${v}`);
  }
  // Nothing in it is a leaf, or it would vanish with them.
  for (let k = 0; k < bare.verts.length; k += ROW) assert.ok(bare.verts[k + 8] < 0.5);
});

test("a species whose plain twigs have wood of their own keeps them", () => {
  for (const name of ["Oak", "Silver birch", "Beech"]) assert.equal(sparse.bareShoots(bankOf(name, 0), bankOf(name, 1)), null, name);
});

type Twig = { name: string; lod: number; corners: number; material: THREE.Material; bank: Float32Array };
/** The twig meshes of some species with stand-in photographs, in the order they are drawn, and the corners they read. */
async function twigsDrawn(names: string[], check: (twigs: Twig[], computes: string[]) => void): Promise<void> {
  const g = globalThis as Record<string, unknown>, saved = ["navigator", "document", "fetch", "createImageBitmap", "OffscreenCanvas"].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
  const set = (k: string, value: unknown) => Object.defineProperty(g, k, { value, configurable: true, writable: true });
  set("navigator", { gpu: {} });
  set("document", { createElementNS: () => ({ style: {}, getContext: () => ({}) }) });
  set("fetch", async () => ({ ok: true, blob: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) }));
  set("createImageBitmap", async () => ({ width: 64, height: 64, close() {} }));
  set("OffscreenCanvas", class {
    getContext() {
      return { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h }) };
    }
  });
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }), passes = new Set<THREE.Node>();
  Object.assign(renderer, {
    _initialized: true, hasFeature: () => false, render: () => {}, clear: () => {}, copyTextureToTexture: () => {}, _bindings: { getSharedBindGroup: (b: unknown) => b },
    compute: (all: THREE.Node | THREE.Node[]) => { for (const p of [all].flat() as THREE.Node[]) passes.add(p); },
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
  });
  Object.assign(renderer.backend, { renderer, isWebGPUBackend: true, hasFeature: () => false, isStandardDerivatives: () => true, getMaxAnisotropy: () => 1 });
  try {
    const species = names.map(speciesOf);
    const trees = createTrees({
      species, look: "real", growthModel: "cambium", sparseTwigs: true, variants: { perSpecies: 1, buckets: 1 }, scans: { barkSize: 32, leafCell: 64 },
      trees: species.map((s, i) => ({ x: i * 12, y: 0, z: -20, species: i, height: s.height * 0.4, crownRadius: s.crownRadius * 0.4, crownBase: s.crownBase * 0.4, trunkRadius: s.trunkRadius * 0.4 })),
    } as never);
    assert.equal(await trees.ready, true, "the stand-in pictures were taken");
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
    scene.add(trees.object);
    trees.update(renderer, camera, 0.5);
    const twigs: Twig[] = [];
    for (const child of trees.object.children as THREE.Mesh[]) {
      const lod = /-twig-b\d+-l(\d)$/.exec(child.name)?.[1];
      if (!lod) continue;
      const b = new THREE.WGSLNodeBuilder(child, renderer) as unknown as { context: Record<string, unknown>; build(): void; getBindings(): { bindings: { attribute?: { array: Float32Array; itemSize: number } }[] }[] };
      Object.assign(b, { scene, camera, material: child.material });
      b.context.material = child.material;
      b.build();
      // (The bank is the buffer whose rows of three tell leaf and wood apart, and nothing else: 1 and 0 in the ninth place.)
      const bank = b.getBindings().flatMap((group) => group.bindings.flatMap((x) => (x.attribute ? [x.attribute.array] : [])))
        .find((a) => a instanceof Float32Array && a.length > 3000 && a.length % ROW === 0 && a.every((x, i) => i % ROW !== 8 || x === 0 || x === 1) && a.some((x, i) => i % ROW === 8 && x === 1));
      assert.ok(bank, `${child.name} reads the twigs' corners`);
      twigs.push({ name: child.name, lod: +lod, corners: child.geometry.attributes.position.count, material: child.material as THREE.Material, bank });
    }
    const computes = [...passes].map((compute) => {
      const b = new THREE.WGSLNodeBuilder(null as never, renderer) as unknown as { compute: THREE.Node; computeShader: string; build(): void };
      b.compute = compute;
      b.build();
      return b.computeShader;
    });
    check(twigs, computes);
    trees.dispose();
  } finally {
    for (const [k, d] of saved) if (d) Object.defineProperty(g, k, d); else delete g[k];
  }
}

test("a wood with a larch in it has its bare twigs to draw, in slots no larger, and few enough buffers", async () => {
  await twigsDrawn(["European larch"], (twigs, computes) => {
    const plain = twigs.find((t) => t.lod === 1)!, near = twigs.find((t) => t.lod === 0)!;
    assert.equal(plain.corners, 192);
    // The near ones' wood stands in the bank twice: in their own twigs, and in the bare ones at its end.
    const wood = woodOf(plain.bank, 0, plain.bank.length / ROW), first = plain.bank.length / ROW - 3 * plain.corners;
    const bare = woodOf(plain.bank, first, 3 * plain.corners);
    assert.ok(bare.length >= 60, `${bare.length} triangles of wood in its bare twigs`);
    assert.equal(wood.length, 2 * bare.length);
    assert.ok(near.corners > plain.corners);
    for (const [i, code] of computes.entries()) assert.ok((code.match(/var<storage/g) ?? []).length <= 8, `compute ${i}`);
  });
});

test("twigs that are all leaves are drawn as such, and the nearest first", async () => {
  await twigsDrawn(["Spruce", "European larch"], (twigs) => {
    for (const bucket of new Set(twigs.map((t) => t.name.replace(/-l\d$/, "")))) {
      const of = twigs.filter((t) => t.name.startsWith(`${bucket}-`)), at = (lod: number) => of.find((t) => t.lod === lod)!;
      assert.deepEqual(of.map((t) => t.lod), [0, 1, 3, 2, 4]);
      assert.equal(at(3).material, at(2).material);
      assert.notEqual(at(3).material, at(1).material, "the sparse ones have a program without wood");
      // (The plain ones may be bare.)
      assert.ok(at(1).material.alphaToCoverage && !at(3).material.alphaToCoverage);
    }
  });
  // A wood of broadleaves has the programs it had.
  await twigsDrawn(["Oak", "Silver birch"], (twigs) => assert.equal(new Set(twigs.filter((t) => t.lod >= 1 && t.lod <= 3).map((t) => t.material)).size, 1));
});
