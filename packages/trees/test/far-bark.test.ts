// The wood past the near tier beside the near wood it stands in for (engine.ts `barkAfar`, `nearLight`, `barkStroke`).
// Close to, a trunk is its bark's photograph with a share of its species' colour over it, lit dot by dot; the plain wood
// past it had the species' colour alone and a light of its own, and a white birch turned a plain grey-brown as it was
// handed over, a spruce a third as light and an Aleppo pine twice. Held here: that every species' plain colour is its
// near one, up the whole of its trunk; that the plain wood is lit with the near wood's terms; what that costs; and that
// no other look's wood was touched.
//
//   node --test test/far-bark.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import manifest from "../assets/scans.json" with { type: "json" };
import { BARK_FAR, BARK_FAR_SHARE, barkFar, barkFarRow, barkFarShare } from "../src/barkFar.ts";
import { createTrees } from "../src/index.ts";
import { type BarkSet, SCAN_LOOKS, type ScanLook, barkSet, upperColorCode } from "../src/scans.ts";
import { ALL_SPECIES, type TreeSpecies } from "../src/species.ts";
import { STROKE_LENGTHS, strokeHeights, trunkStray, trunkStrokeLight } from "../src/strokeLight.ts";

type RGB = [number, number, number];
const luminance = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const linear = (hex: string): RGB => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const lerp = (a: readonly number[], b: readonly number[], t: number): RGB => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as RGB;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unpack = (code: number): RGB => { const c = Math.max(code - 1, 0); return [Math.floor(c / 65536), Math.floor(c / 256) % 256, c % 256].map((v) => (v / 255) ** 2.2) as RGB; };

const leafy = ALL_SPECIES.filter((s) => s.architecture !== "palm" && SCAN_LOOKS[s.name] && barkSet(SCAN_LOOKS[s.name].bark));
/** The bands a species' two barks meet in, as engine.ts packs them: none, above its top. */
const bandOf = (look: ScanLook) => (look.upper && barkSet(look.upper.set) ? [look.upper.from, look.upper.to] : [9, 10]);
const paledAt = (s: TreeSpecies, up: number) => lerp(linear(s.barkColor), [0.42, 0.4, 0.35], 0.7 * s.barkPale * smooth(0.05, 0.5, up));

/** The near wood's colour at a share of the tree's height, as `shadeScannedWood` lays it, averaged over the tongues its two barks meet in. */
function near(s: TreeSpecies, up: number): RGB {
  const look = SCAN_LOOKS[s.name], [from, to] = bandOf(look), upper = smooth(from, to, up), paled = paledAt(s, up);
  const lowerSet = barkSet(look.bark)!, upperSet = look.upper && barkSet(look.upper.set) ? barkSet(look.upper.set)! : lowerSet;
  const code = upperColorCode(look), foot = look.barkFoot ? linear(look.barkFoot) : null;
  const sum: RGB = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const turn = (i / 40) * Math.PI * 2, y = j * 0.137;
    const streaks = Math.sin(turn * 17 + Math.sin(y * 2.4 + turn * 4) * 2.1) * 0.22 + Math.sin(turn * 37 - y * 1.7) * 0.11;
    const tongue = Math.sin(y * 4.1 + turn * 5) * 0.18 + Math.sin(y * 11.3 - turn * 9) * 0.13 + streaks + 0.5;
    const set = upper >= tongue ? upperSet : lowerSet, soft = smooth(tongue - 0.2, tongue + 0.2, upper), k = 0.26 + 0.06 * soft;
    const target = lerp(foot ? lerp(foot, lerp(foot, paled, 0.45), upper) : paled, code > 0 ? unpack(code) : paled, soft);
    const photo = barkFar(set);
    for (let c = 0; c < 3; c++) sum[c] += photo[c] * (1 - k) + ((photo[c] * target[c]) / Math.max(set.meanLinear[c], 0.02)) * k;
    n++;
  }
  return sum.map((v) => v / n) as RGB;
}

/** The plain wood's, as the shader works it out of the species' packed rows (`barkAfar`). */
function plain(s: TreeSpecies, up: number): RGB {
  const look = SCAN_LOOKS[s.name], [from, to] = bandOf(look), upper = smooth(from, to, up), share = smooth(0, 1, upper), paled = paledAt(s, up);
  const [low, high, light] = barkFarRow(look.bark, look.upper && barkSet(look.upper.set) ? look.upper.set : look.bark);
  const left = [Math.floor(light / 4096), light % 4096].map((v) => ((v % 64) / 63) * BARK_FAR_SHARE[1] + BARK_FAR_SHARE[0]);
  const code = upperColorCode(look), foot = look.barkFoot ? linear(look.barkFoot) : null;
  const own = lerp(foot ? lerp(foot, lerp(foot, paled, 0.45), upper) : paled, code > 0 ? unpack(code) : paled, share);
  const dim = left[0] + (left[1] - left[0]) * share;
  return lerp(lerp(unpack(low), unpack(high), share), own.map((v) => v * dim), 0.26 + 0.06 * share);
}

test("every bark in the pictures' list has its colour some way off, and no other", () => {
  const sets = (manifest as unknown as { bark: { sets: BarkSet[] } }).bark.sets;
  assert.deepEqual(Object.keys(BARK_FAR).sort(), sets.map((s) => s.id).sort());
  for (const set of sets) {
    const far = barkFar(set);
    // (The card's average of a picture is darker than its mean light, or as light where it has no cracks: never lighter.)
    assert.ok(barkFarShare(set) > 0.6 && barkFarShare(set) < 1.03, `${set.id}: ${barkFarShare(set).toFixed(2)} of its mean light`);
    assert.ok(far[3] > 0.4 && far[3] < 1, `${set.id}: its lit parts at ${far[3]}`);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(far[c] / luminance(far) / (set.meanLinear[c] / luminance(set.meanLinear)) - 1) < 0.25, `${set.id}: its hue`);
  }
});

test("a species' plain wood has the colour its near wood comes to, all the way up its trunk", () => {
  assert.ok(leafy.length > 45, `${leafy.length} species`);
  for (const s of leafy) for (const up of [0.02, 0.04, 0.06, 0.12, 0.2, 0.3, 0.45, 0.6, 0.85]) {
    const a = near(s, up), b = plain(s, up), ratio = luminance(b) / luminance(a);
    // (All but a birch's black foot, where a dot in fifty of the near wood is white already, within a fourteenth.)
    assert.ok(ratio > (s.name === "Silver birch" && up < 0.1 ? 0.85 : 0.93) && ratio < 1.07, `${s.name} at ${up}: ${ratio.toFixed(2)} of its near wood's brightness`);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(b[c] / a[c] / ratio - 1) < 0.07, `${s.name} at ${up}: its hue turns, ${b.map((v) => v.toFixed(3))} for ${a.map((v) => v.toFixed(3))}`);
  }
});

type Shader = { vertex: string; fragment: string };
/** The wood's shaders of a set of trees, built and not run. */
function woodOf(names: string[], more: Record<string, unknown>): Map<string, Shader> {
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
    species, variants: { perSpecies: 1, buckets: 1 },
    trees: species.map((s, i) => ({ x: i * 20, y: 0, z: -30, species: i, seed: 3, height: s.height * 0.4, crownRadius: s.crownRadius * 0.4, crownBase: s.crownBase * 0.4, trunkRadius: s.trunkRadius * 0.4 })),
    ...more,
  } as never);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000), out = new Map<string, Shader>();
  scene.add(trees.object);
  trees.update(renderer, camera, 0.5);
  for (const mesh of trees.object.children as THREE.Mesh[]) {
    if (!mesh.isMesh || !/^trees-(wood|strokes)-\d/.test(mesh.name) || out.has(mesh.name)) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
    Object.assign(b, { scene, camera, material: mesh.material });
    b.context.material = mesh.material;
    b.build();
    out.set(mesh.name, { vertex: b.vertexShader, fragment: b.fragmentShader });
  }
  trees.dispose();
  return out;
}
/** A shader reads the bark's packed colour (`unpacked`), only the wood that is matched to the near one does. */
const PACKED = /\/ 4096\.0/;
/** ... and takes the near wood's sun, from a fifth past the side; the plain wood of old took it from 0.24. */
const NEAR_SUN = /smoothstep\( \( - 0\.2 \),/, OLD_SUN = /smoothstep\( \( - 0\.24 \),/;
const pictures = (code: string) => code.match(/textureSample\w*\(/g)?.length ?? 0;
const rows = (code: string) => code.match(/\.value\[/g)?.length ?? 0;
const real = { look: "real", growthModel: "cambium" };

test("Cambium's plain wood in the realistic look is matched to the near wood, and no other look's, grower's or palm's is", () => {
  const plainWood = woodOf(["Silver birch", "Oak"], real);
  const nearWood = [...plainWood].filter(([name]) => name.startsWith("trees-wood-0"));
  assert.ok(nearWood.length > 0);
  for (const [name, { vertex, fragment }] of nearWood) assert.ok(!PACKED.test(vertex + fragment), `${name}: the near wood is as it was`);
  for (const name of ["trees-wood-1", "trees-strokes-2"]) assert.match(plainWood.get(name)!.vertex, PACKED, name);
  assert.match(plainWood.get("trees-wood-1")!.vertex, NEAR_SUN);
  assert.ok(!OLD_SUN.test(plainWood.get("trees-wood-1")!.vertex));
  for (const [names, more] of [
    [["Silver birch", "Oak"], { look: "real", growthModel: "classic" }],
    [["Silver birch", "Oak"], { look: "painterly", growthModel: "cambium" }],
    [["Silver birch", "Oak"], { look: "stylized", growthModel: "cambium" }],
    [["Silver birch", "Oak"], { ...real, scans: false }],
    [["Silver birch", "Oak"], { ...real, foliage: "shared" }],
    [["Canary date palm", "Queen palm"], real],
  ] as const) for (const [name, { vertex, fragment }] of woodOf([...names], more)) assert.ok(!PACKED.test(vertex + fragment), `${names[0]}, ${JSON.stringify(more)}: ${name}`);
});

test("the plain wood reads no picture for its bark, and its two barks and its light as one row more", () => {
  const set = woodOf(["Silver birch", "Oak"], real), { vertex, fragment } = set.get("trees-wood-1")!;
  assert.equal(pictures(fragment), 0);
  assert.equal(rows(fragment), 0);
  // (The six: three steps through its own box of light for the sun, one for the sky, and its crown's two.)
  assert.ok(pictures(vertex) <= 6, `${pictures(vertex)} pictures a corner`);
  assert.equal(vertex.match(/\+ 15u/g)?.length, 1, "its row of far colours, read once");
  assert.ok(rows(vertex) <= 53, `${rows(vertex)} rows a corner`);
  // A far trunk's stroke is told its species' numbers with its four corners, and reads no row for them.
  const stroke = set.get("trees-strokes-2")!;
  for (const told of ["aTrunkSun", "aTrunkSky", "aTrunkFoot", "aTrunkFar"]) assert.match(stroke.vertex, new RegExp(`@location\\( \\d+ \\) ${told} :`));
  assert.ok(pictures(stroke.vertex) <= 4 && rows(stroke.vertex) <= 44, `${pictures(stroke.vertex)} pictures and ${rows(stroke.vertex)} rows a corner`);
  assert.equal(pictures(stroke.fragment) + rows(stroke.fragment), 0);
  // Trees with palms among them are weighed between two lights, not written out twice.
  assert.ok(pictures(woodOf(["Silver birch", "Canary date palm"], real).get("trees-wood-1")!.vertex) <= 6);
  // With the photograph's grain it takes the same row, in place of its layers' two.
  const mid = woodOf(["Silver birch", "Oak"], { ...real, midBark: true }).get("trees-wood-1")!;
  assert.match(mid.vertex, PACKED);
  assert.equal(pictures(mid.fragment), 4);
});

test("the grain laid over the plain wood keeps its mean: as much lighter as darker about the colour some way off", () => {
  const { fragment } = woodOf(["Silver birch", "Oak"], { ...real, midBark: true }).get("trees-wood-1")!;
  // (A stretch to 1.55 about 1, where a power of 1.55 and a share of 0.88 took an alder's trunk to six tenths.)
  assert.match(fragment, /mix\( 1\.0, 1\.55,/);
  assert.ok(!/0\.88\b/.test(fragment), "no darkening of its own");
  assert.ok(!/0\.88\b/.test(woodOf(["Silver birch", "Oak"], real).get("trees-wood-1")!.fragment));
});

test("a far trunk's stroke is given the light its tree's box has along it, in lengths that meet where the light turns", () => {
  // A box as light as can be below and dark from its middle up, two trees' in one texture: the second is read.
  const width = 32, height = 16, depth = 16, volSun = new Uint8Array(width * height * depth * 4).fill(255), volMeta = new Uint8Array(volSun.length);
  for (let z = 0; z < depth; z++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = ((z * height + y) * width + x) * 4, dark = x >= 16 ? (y < 8 ? 0 : 1) : 1;
    volSun.fill(Math.round(255 * (1 - dark)), o, o + 4);
    volMeta[o] = Math.round(255 * (1 - dark)), volMeta[o + 1] = 255;
  }
  const real = { volSun, volMeta, volDims: [width, height, depth], volPerColumn: 1, volBox: new Float32Array([-2, 0, -2, 1, 4, 8, 4, 0, -2, 0, -2, 1, 4, 8, 4, 0]) } as never;
  const at = (y: number) => trunkStrokeLight(real, 1, y, 0.1);
  // (One straight line from the ground to the top left the open trunk a third too dark at its crown's base.)
  const [low, under, over] = [at(0.6), at(3.2), at(5)];
  assert.equal(low.length, 5, "four sun directions and the sky");
  for (let k = 0; k < 5; k++) {
    assert.ok(Math.abs(under[k] - low[k]) < 0.02, `${k}: as light under the crown, ${under[k]}, as at its foot, ${low[k]}`);
    assert.ok(over[k] < low[k] - 0.1 && over[k] >= 0, `${k}: ${over[k]} in its crown`);
  }
  assert.ok(trunkStrokeLight(real, 0, 0.6, 0.1)[0] < 0.2 && low[0] > 0.8);
  for (const [base, top] of [[5, 9], [0.4, 3], [6, 4]]) {
    const heights = strokeHeights(base, top);
    assert.equal(heights.length, STROKE_LENGTHS + 1);
    assert.equal(heights[0], 0);
    assert.equal(heights.at(-1), top);
    for (let k = 1; k < heights.length; k++) assert.ok(heights[k] >= heights[k - 1] && heights[k] <= top, `${heights}`);
  }
});

test("a far trunk's stroke hangs on its own tree's bones, its numbers held in 16 bits or 32", () => {
  // (Its numbers were read as three reads a 16-bit attribute's bits: where there is no Float16Array, as in Node 22, every trunk but the first stood still in the wind.)
  const species = ["Oak", "Spruce", "Silver birch"].map((n) => ALL_SPECIES.find((s) => s.name === n)!);
  const [half, full] = (["half", "full"] as const).map((vertices) => {
    woodOf(["Oak"], real);
    const trees = createTrees({ species, look: "real", growthModel: "cambium", vertices, trees: species.map((_, i) => ({ x: i * 60, y: 0, z: 0, species: i, height: 12, seed: i + 3 })) } as never);
    const bone = (trees.object.children as THREE.Mesh[]).find((m) => m.name.startsWith("trees-strokes"))!.geometry.getAttribute("aBone");
    const all = Array.from({ length: bone.count }, (_, i) => [bone.getX(i), bone.getY(i)]);
    trees.dispose();
    return all;
  });
  assert.ok(half.length >= 3 * (STROKE_LENGTHS + 1) * 2);
  half.forEach(([bone, along], i) => {
    assert.ok(bone >= 0, `corner ${i} has no bone`);
    assert.equal(bone, full[i][0], `corner ${i}`);
    assert.ok(Math.abs(along - full[i][1]) < 0.01, `corner ${i}: ${along} along it, ${full[i][1]} in 32 bits`);
  });
});

test("a tree's two barks meet in the near wood's tongues in the mid tier too, and one bark has none", () => {
  const TONGUE = /sin\( \(? ?\(? ?\w+[^;]*4\.1/, two = woodOf(["Silver birch"], real), one = woodOf(["Oak"], real);
  const { fragment } = two.get("trees-wood-1")!;
  assert.match(fragment, TONGUE);
  assert.equal(pictures(fragment) + rows(fragment), 0, "worked out, not read");
  assert.ok(!TONGUE.test(one.get("trees-wood-1")!.fragment.replace(/if \([\s\S]*/, "")), "an oak has one bark");
});

test("a far tree's card finds its bare trunk where it strays to, and leaves a thorn bush's stems to its leaves", () => {
  const stem = (lean: number, radius: number) => ({ count: 4, x: Float32Array.of(0, lean, 2 * lean, 9), y: Float32Array.of(0, 1, 2, 2), z: new Float32Array(4), radius: Float32Array.of(radius, radius, radius, 0.05), parent: Int32Array.of(-1, 0, 1, 1), order: Uint8Array.of(0, 0, 0, 1), limb: new Int32Array(4), along: new Float32Array(4) });
  assert.equal(trunkStray(stem(0.05, 0.2), 3), 0.1, "an upright trunk");
  // (Its limb out at nine metres is no part of it, nor what is above its crown's base.)
  assert.ok(Math.abs(trunkStray(stem(0.5, 0.2), 3) - 0.4) < 1e-6 && Math.abs(trunkStray(stem(0.5, 0.2), 1) - 0.3) < 1e-6);
  assert.equal(trunkStray(stem(0.5, 0.03), 3), 0.1);
});

test("a thin limb drawn as a ribbon wears the photograph from the side it faces, not drawn out into rings", () => {
  // Both sides of a ribbon point straight across it: laid by that, the photograph was the one taken from the side the
  // ribbon stands edge-on to, with no width on it, and a eucalyptus' limbs were hooped like a barrel.
  const { vertex } = woodOf(["Silver birch", "Oak"], { ...real, midBark: true }).get("trees-wood-1")!;
  const said = (name: string) => vertex.match(new RegExp(`(?:let )?\\b${name} = (.*);`))?.[1] ?? "";
  const round = said(vertex.match(/varyings\.vWoodRound = (\w+);/)?.[1] ?? "none").match(/^vec4<f32>\( dot\( (\w+), \w+ \), dot\( (\w+), /);
  assert.ok(round, "the bark's place round its limb");
  assert.equal(round[1], round[2]);
  assert.match(said(round[1]), /^normalize\( mix\(/, "turned from the way out to the way it faces");
});
