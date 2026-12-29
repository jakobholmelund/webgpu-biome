// Thin branches and the leaves over them, as the shaders draw them. Two faults are held off here: every species' thin
// branches were one near black on wood up to 22 cm across, dark wires before a beech's or an oak's pale limbs; and in
// the game's look a mass of leaves, drawn as a flat picture at the middle of its ball, let every twig in the ball's
// near half show over it. The painted look keeps both as they were: its pictures were approved with them. A third in
// the realistic look: a shoot's own twigs were half that near black, and a seventh as light in the shade as the branch
// they grow from.
//
//   node --test test/twig-colour.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { FITTED_SHAPES, TIER_SHAPES, type TierShape, woodPieces } from "../src/geometry.ts";
import { type TreeLook, cookTrees, createTrees } from "../src/index.ts";
import { SCAN_LOOKS, TWIG_DIM, checkScanLook, twigOf } from "../src/scans.ts";
import { ALL_SPECIES } from "../src/species.ts";

const luminance = (hex: string) => {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
};

test("a thin branch has its bark's colour, or its species' own", () => {
  for (const [name, look] of Object.entries(SCAN_LOOKS)) {
    const twig = twigOf(look);
    assert.ok(twig.from > 0 && twig.from < twig.to, `${name}: from ${twig.from} to ${twig.to}`);
    assert.equal(twig.color, look.twigColor ?? null, name);
  }
  // Two to six centimetres through is a branch in its bark: no species' twig colour climbs its limbs.
  assert.equal(twigOf(SCAN_LOOKS.Beech).color, null);
  assert.equal(twigOf(SCAN_LOOKS.Beech).to, 0.028);
  // A birch's are dark under its white trunk, and on a little thicker wood.
  const birch = twigOf(SCAN_LOOKS["Silver birch"]);
  assert.equal(birch.to, 0.04);
  assert.ok(luminance(birch.color!) < 0.1 * luminance(ALL_SPECIES.find((s) => s.name === "Silver birch")!.barkColor));
  // A weeping willow's are yellow, on wood no thicker than a finger: in its bark they hung about a walker under it as black wires.
  const willow = twigOf(SCAN_LOOKS["Weeping willow"]);
  assert.equal(willow.to, 0.015);
  assert.ok(luminance(willow.color!) > 2 * luminance(ALL_SPECIES.find((s) => s.name === "Weeping willow")!.barkColor));
});

test("a look's twig colour and thickness are checked", () => {
  assert.deepEqual(checkScanLook({ twigColor: "#4a3832", twigCm: 8 }), []);
  for (const twigCm of [0, -2, 61, Number.NaN, "8"]) assert.ok(checkScanLook({ twigCm } as never).length > 0, String(twigCm));
});

type Shader = { code: string; buffers: ArrayLike<number>[] };
/** The shaders of a look's trees, by the mesh's or its material's name, with the buffers they read: built, not run. */
function shadersOf(look: TreeLook, names = ["Oak", "Silver birch"], only = /^trees-(wood|dabs)-/, more: Record<string, unknown> = {}): Map<string, Shader> {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }) as THREE.WebGPURenderer & Record<string, unknown>;
  renderer._initialized = true;
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
  Object.assign(renderer.backend, { renderer, isWebGPUBackend: true, hasFeature: () => false, isStandardDerivatives: () => true, getMaxAnisotropy: () => 1 });
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
  for (const k of ["clear", "copyTextureToTexture", "compute", "render"]) (renderer as Record<string, unknown>)[k] = () => {};
  const species = names.map((n) => ALL_SPECIES.find((s) => s.name === n)!);
  const trees = createTrees({
    ...more,
    species,
    look,
    scans: false,
    variants: { perSpecies: 1, buckets: 1 },
    trees: species.map((s, i) => ({ x: i * 20, y: 0, z: -30, species: i, height: s.height * 0.4, crownRadius: s.crownRadius * 0.4, crownBase: s.crownBase * 0.4, trunkRadius: s.trunkRadius * 0.4 })),
  } as never);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  scene.add(trees.object);
  trees.update(renderer, camera, 0.5);
  const out = new Map<string, Shader>();
  for (const child of trees.object.children) {
    const mesh = child as THREE.Mesh;
    const name = [mesh.name, (mesh.material as THREE.Material | undefined)?.name ?? ""].find((n) => only.test(n));
    if (!mesh.isMesh || !name) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void; getBindings(): { bindings: { attribute?: { array: ArrayLike<number> } }[] }[] };
    Object.assign(b, { scene, camera, material: mesh.material });
    b.context.material = mesh.material;
    b.build();
    const buffers = b.getBindings().flatMap((group) => group.bindings.flatMap((g) => (g.attribute ? [g.attribute.array] : [])));
    out.set(name, { code: `${b.vertexShader}\n${b.fragmentShader}`, buffers });
  }
  trees.dispose();
  return out;
}

const NEAR_BLACK = /vec3<f32>\( 0\.055, 0\.047, 0\.038 \)/;
const TO_22_CM = /0\.03, 0\.11/;

test("the realistic look draws thin branches in their bark, the drawn ones in one near black", () => {
  for (const [look, own] of [["stylized", false], ["real", true], ["painterly", false], ["sculpted", false]] as const) {
    const wood = [...shadersOf(look)].filter(([name]) => name.startsWith("trees-wood-"));
    assert.ok(wood.length >= 2, `${look}: ${wood.length} tiers of wood`);
    for (const [name, { code }] of wood) {
      assert.equal(TO_22_CM.test(code), !own, `${look} ${name}: the near black up to 22 cm`);
      assert.equal(NEAR_BLACK.test(code), !own, `${look} ${name}: near black`);
      assert.equal(/0\.78/.test(code), own, `${look} ${name}: its own bark, a little darker`);
    }
  }
});

test("in the game's look a mass of leaves is drawn at the near side of its ball, in every tier", () => {
  // (The projection's corner says whether the camera has a vanishing point: only this asks for it.)
  const LEVEL = /cameraProjectionMatrix \* vec4<f32>\( 0\.0, 0\.0, 0\.0, 1\.0 \)/;
  for (const [look, front] of [["stylized", true], ["painterly", false], ["sculpted", false]] as const) {
    const dabs = [...shadersOf(look)].filter(([name]) => name.startsWith("trees-dabs-"));
    assert.ok(dabs.length >= 2, `${look}: ${dabs.length} tiers of leaves`);
    for (const [name, { code }] of dabs) assert.equal(LEVEL.test(code), front, `${look} ${name}`);
  }
});

test("in the realistic look a shoot's twigs have the colour and the light of the branch they grow from", () => {
  const names = ["Beech", "Silver birch", "Spruce"], shoots = shadersOf("real", names, /^trees-cambium-twigs-/, { growthModel: "cambium" });
  assert.deepEqual([...shoots.keys()].sort(), ["trees-cambium-twigs-far", "trees-cambium-twigs-near"]);
  for (const [name, { code, buffers }] of shoots) {
    assert.ok(!NEAR_BLACK.test(code), `${name}: near black`);
    // (What a branch takes of the sky its crown lets in, `branchSky`: nothing else mixes these two.)
    assert.match(code, /mix\( 0\.72, 1\.0, sqrt\(/, `${name}: its branch's light`);
    // The species' rows: 17 of four numbers each, the tenth its thin branches' colour.
    const rows = buffers.find((b) => b.length === names.length * 17 * 4);
    assert.ok(rows, `${name} reads the species' rows`);
    names.forEach((n, i) => {
      const at = (i * 17 + 10) * 4, got = [0, 1, 2].map((k) => rows[at + k]), own = twigOf(SCAN_LOOKS[n]).color;
      const s = ALL_SPECIES.find((x) => x.name === n)!, bark = new THREE.Color(s.barkColor).lerp(new THREE.Color(0.42, 0.4, 0.35), 0.7 * s.barkPale).multiplyScalar(TWIG_DIM);
      const want = own ? new THREE.Color(own) : bark;
      [want.r, want.g, want.b].forEach((v, k) => assert.ok(Math.abs(got[k] - v) < 1e-5, `${n}: ${got} for ${want.r}, ${want.g}, ${want.b}`));
    });
  }
});

test("far off thin wood is as brown and as thin as it is, not as the stouter ribbon it is built on", () => {
  // (A birch's hanging shoots, a few millimetres through, were built 4 cm wide for the middle tier, and took the bark of 4 cm: pale grey ropes.)
  const s = ALL_SPECIES.find((x) => x.name === "Silver birch")!;
  const tree = cookTrees({ species: [s], trees: [{ x: 0, z: 0, species: 0, height: 18 }], look: "real", scans: false, growthModel: "cambium", variants: { perSpecies: 1, buckets: 1 } } as never).variants[0].grown;
  const most = tree.size.height * 0.0012;
  const ribbons = (shape: TierShape) => {
    const { aRadial: { array: r }, aNormal: { array: n } } = woodPieces([tree], shape).attributes, out: { drawn: number; own: number }[] = [];
    for (let i = 0; i < n.length / 3; i++) if (!n[3 * i] && !n[3 * i + 1] && !n[3 * i + 2] && r[4 * i]) out.push({ drawn: r[4 * i + 3], own: r[4 * i + 3] * (1 - r[4 * i + 1]) });
    return out;
  };
  const mid = ribbons(FITTED_SHAPES[1]), stout = mid.filter((x) => x.drawn < most * 1.01);
  assert.ok(stout.length > 0.5 * mid.length, `${stout.length} of ${mid.length} ribbons are built stouter`);
  const thinnest = Math.min(...tree.skeleton.radius.filter((r) => r > 0));
  for (const { drawn, own } of mid) assert.ok(own > 0.9 * thinnest && own <= drawn, `own ${own} of ${drawn}`);
  const mean = stout.reduce((a, x) => a + x.own, 0) / stout.length;
  assert.ok(mean < 0.5 * most, `a hanging shoot's own radius is ${(mean * 1000).toFixed(1)} mm of ${(most * 1000).toFixed(1)}`);
  // Where it is not built stouter it says nothing, near to, and in the painted look, whose thin wood is dark at any width.
  for (const x of [...ribbons(FITTED_SHAPES[0]), ...ribbons(TIER_SHAPES[1])]) assert.equal(x.own, x.drawn);

  const names = ["Silver birch"], cambium = { growthModel: "cambium" };
  const told = (look: TreeLook) => [...shadersOf(look, names, /^trees-wood-\d$/, cambium)].map(([name, { code }]) => [name, /aRadial\.y \*/.test(code)]);
  assert.deepEqual(told("real").filter(([, reads]) => reads).map(([name]) => name), ["trees-wood-1"]);
  assert.deepEqual(told("painterly").filter(([, reads]) => reads), []);
});
