// What a frame asks the graphics card to draw goes by the trees in reach, not by how many shapes the set has: a shape
// with no tree on a list in a pass has no draw there. Held against the cull pass's own rules, written out here once more
// as the shader has them (engine.ts `cull`): no tree it would draw may be without its draw, in any pass, also the moment
// the camera jumps, the trees shown change or the trees themselves do.
//
//   node --test test/in-reach.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { type Trees, type TreesOptions, createTrees } from "../src/engine.ts";
import { type ReachPass, shapeDraws, shapesInReach } from "../src/inReach.ts";
import { ALL_SPECIES } from "../src/index.ts";

const [NEAR, MID, FAR, DEPTHS, FOOT_CLOSE, FOOT_FAR, MID_THIN] = [0, 1, 2, 3, 6, 7, 8];
const BANDS = [0.016, 0.006], THINNEST = 0.0018;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
function draws(seed: number) {
  let s = seed;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
}

interface Tree { shape: number; x: number; y: number; z: number; height: number; crownBase: number; crownRadius: number; trunkRadius: number }
interface Shape { height: number; crownRadius: number; trunkRadius: number }
interface Pass { planes: THREE.Plane[]; eye: THREE.Vector3; pxPerM: number; shadow: boolean; nearPx: number; farPx: number; band: number; range: number; mode: string; impostorPx: number; foot: number }

/** The lists the cull pass puts a tree on. (Whether nearer trees hide it is left out: it is then on none.) */
function listsOf(t: Tree, own: Shape, p: Pass, byDistance = false): number[] {
  const centre = new THREE.Vector3(t.x, t.y + t.height * 0.5, t.z), radius = Math.max(t.height * 0.55, t.crownRadius) + t.height * 0.06;
  if (p.planes.some((plane) => plane.distanceToPoint(centre) < -radius)) return [];
  const dist = centre.distanceTo(p.eye);
  if (dist >= p.range) return [];
  const px = (Math.max(Math.min(t.height, t.crownRadius * 3.6), t.crownRadius * 2.4) * p.pxPerM) / Math.max(dist, 0.1);
  const share = (edge: number) => clamp((px - edge * (1 - p.band)) / (edge * p.band * 2));
  const f = share(p.farPx), scale = Math.min(2.5, Math.max(0.5, 36 / Math.max(p.impostorPx, 8)));
  const own1 = p.mode === "dabs" ? 1 : p.mode === "hybrid" ? share(p.impostorPx) : f;
  const last = !byDistance || p.mode === "dabs" || p.shadow ? 1 : Math.max(smooth(175 * scale, 135 * scale, dist), smooth(Math.max(p.impostorPx * 1.25, 72), Math.max(p.impostorPx * 1.85, 108), px));
  const nearScale = Math.min(2.2, Math.max(0.5, 255 / Math.max(p.nearPx, 60)));
  const first = !byDistance || p.shadow ? 1 : smooth(42 * nearScale, 30 * nearScale, dist);
  const mesh = Math.min(own1, last), far = Math.min(f, mesh), near = Math.min(share(p.nearPx), far, first), on: number[] = [];
  const wide = (t.trunkRadius / own.trunkRadius) * 2 * p.pxPerM / Math.max(dist - radius, 0.1);
  if (near > 0) on.push(NEAR, DEPTHS + BANDS.filter((b) => wide * b >= 0.25).length, dist <= p.foot ? FOOT_CLOSE : FOOT_FAR);
  if (near < 1 && far > 0) {
    on.push(MID);
    if (p.shadow || wide * THINNEST * Math.max(Math.min(own.height, own.crownRadius * 3.6), own.crownRadius * 2.4) > 0.25) on.push(MID_THIN);
  }
  if (far < mesh) on.push(FAR);
  return on;
}

test("every list the cull pass may put a tree on is told, whatever the camera, the light's box and the tiers, and few others", () => {
  const rand = draws(3), SHAPES = 60;
  let asked = 0, needed = 0;
  for (let round = 0; round < 60; round++) {
    const byDistance = round % 3 === 2;
    const shapes = Array.from({ length: SHAPES }, (): Shape => ({ height: 3 + 20 * rand(), crownRadius: 1 + 5 * rand(), trunkRadius: 0.03 + 0.4 * rand() }));
    const trees = Array.from({ length: 400 }, (): Tree => {
      const shape = Math.floor(rand() * SHAPES), by = 0.7 + 0.6 * rand(), own = shapes[shape];
      return { shape, x: (rand() - 0.5) * 800, y: rand() * 20, z: (rand() - 0.5) * 800, height: own.height * by, crownBase: own.height * by * 0.2, crownRadius: own.crownRadius * by, trunkRadius: own.trunkRadius * by };
    });
    const reach = shapesInReach({ shapes: SHAPES, lists: { near: NEAR, mid: MID, far: FAR, depths: DEPTHS, footClose: FOOT_CLOSE, footFar: FOOT_FAR, midThin: MID_THIN, close: -1 }, bands: BANDS, keepThin: 0.25, keepThinBare: 0.05, byDistance });
    reach.setTrees(trees.length, (i, into) => {
      const t = trees[i], own = shapes[t.shape], wood = (t.trunkRadius / own.trunkRadius) * 2;
      Object.assign(into, { shape: t.shape, x: t.x, y: t.y + t.height * 0.5, z: t.z, radius: Math.max(t.height * 0.55, t.crownRadius) + t.height * 0.06, size: Math.max(Math.min(t.height, t.crownRadius * 3.6), t.crownRadius * 2.4), wood, thin: wood * THINNEST * Math.max(Math.min(own.height, own.crownRadius * 3.6), own.crownRadius * 2.4), closeWithin: 0 });
      return true;
    });
    for (let k = 0; k < 6; k++) {
      const shadow = k % 3 === 2, eye = new THREE.Vector3((rand() - 0.5) * 700, 2 + 30 * rand(), (rand() - 0.5) * 700);
      const camera = shadow ? new THREE.OrthographicCamera(-60, 60, 60, -60, 0.1, 900) : new THREE.PerspectiveCamera(20 + 50 * rand(), 0.5 + 1.5 * rand(), 0.1, 3000);
      camera.position.copy(eye);
      camera.lookAt((rand() - 0.5) * 300, shadow ? -200 : 5, (rand() - 0.5) * 300);
      camera.updateMatrixWorld(true);
      const planes = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), THREE.WebGPUCoordinateSystem).planes;
      const mode = ["dabs", "hybrid", "impostor"][round % 2 ? 0 : k % 3];
      const pass: Pass = { planes, eye, pxPerM: 300 + 1500 * rand(), shadow, nearPx: 250, farPx: 80 + 60 * rand(), band: 0.05 + 0.3 * rand(), range: 200 + 800 * rand(), mode, impostorPx: 40, foot: 40 * rand() };
      const got = reach.of({
        planes: Float32Array.from(planes.flatMap((p) => [p.normal.x, p.normal.y, p.normal.z, p.constant])), camera: eye, pxPerM: pass.pxPerM, nearPx: pass.nearPx, farPx: pass.farPx, band: pass.band, range: pass.range,
        farMode: ["dabs", "impostor", "hybrid"].indexOf(mode), impostorPx: pass.impostorPx, voxelStart: 58, voxelEnd: 80, shadow, shadowImpostors: false, leaves: true, close: !shadow, footDetailDist: pass.foot,
      } satisfies ReachPass);
      const want = new Uint32Array(SHAPES);
      for (const t of trees) for (const list of listsOf(t, shapes[t.shape], pass, byDistance)) want[t.shape] |= 1 << list;
      for (let v = 0; v < SHAPES; v++) assert.equal(want[v] & ~got[v], 0, `shape ${v} has a tree on a list it is not told of (${mode}${shadow ? ", a shadow" : ""})`);
      const bits = (a: Uint32Array) => a.reduce((sum, x) => sum + x.toString(2).replaceAll("0", "").length, 0);
      needed += bits(want);
      asked += bits(got);
    }
  }
  assert.ok(needed > 10_000, `${needed}`);
  assert.ok(asked <= needed * 1.05, `${asked} asked for, ${needed} needed`);
});

test("a mesh's draws keep their order, a pass's list is made again only when it changes, and the shadows have their own", () => {
  const g = { indirectOffset: 0 as number | number[] }, d = shapeDraws(g, 1, [0, 2, 3, 5], [0, 40, 60, 100]);
  d.keep([2, 2, 0, 2, 0, 3], false);
  const main = g.indirectOffset as number[];
  assert.deepEqual(main, [0, 60, 100]);
  d.keep([0, 0, 2, 0, 0, 0], true);
  assert.deepEqual(g.indirectOffset, [40]);
  d.keep([2, 2, 0, 2, 0, 3], false);
  assert.equal(g.indirectOffset, main);
  assert.deepEqual(main, [0, 60, 100]);
  d.keep([1, 1, 1, 1, 1, 1], false);
  assert.deepEqual(g.indirectOffset, []);
});

Object.assign(globalThis, { document: { createElementNS: () => ({ style: {}, getContext: () => ({}) }) } });
/** A renderer that draws nothing. */
function stub(): THREE.WebGPURenderer {
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true });
  Object.assign(renderer, { _initialized: true, hasFeature: () => false, clear: () => {}, copyTextureToTexture: () => {}, compute: () => {}, render: () => {}, getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720) });
  Object.assign(renderer.backend, { renderer, isWebGPUBackend: true, hasFeature: () => false });
  return renderer;
}
/** The list each mesh draws, which is its row in its buffer of draws too. */
const PER_LIST: Record<string, number> = {
  "trees-dabs-0": NEAR, "trees-dabs-1": MID, "trees-dabs-2": FAR, "trees-sheets-0": NEAR, "trees-sheets-1": MID, "trees-sheets-2": FAR, "trees-stroke-1": MID, "trees-stroke-2": FAR,
  "trees-wood-0-depth0": DEPTHS, "trees-wood-0-depth1": DEPTHS + 1, "trees-wood-0-depth2": DEPTHS + 2, "trees-wood-1": MID, "trees-wood-1-thin": MID_THIN, "trees-wood-2": FAR, "trees-foot-close": FOOT_CLOSE, "trees-foot-far": FOOT_FAR,
};
/** What each mesh asks to be drawn, as the shapes whose draws they are, against the shapes the cull pass will put a tree of on its list. */
function held(trees: Trees, shown: readonly number[], camera: THREE.PerspectiveCamera, light: THREE.OrthographicCamera | null, said: string): { asked: number; needed: number } {
  const V = trees.plan.variants.length, by = light ?? camera, d = trees.detail;
  by.updateMatrixWorld(true);
  const planes = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(by.projectionMatrix, by.matrixWorldInverse), THREE.WebGPUCoordinateSystem).planes;
  const pass: Pass = { planes, eye: camera.getWorldPosition(new THREE.Vector3()), pxPerM: 720 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), shadow: !!light, nearPx: d.nearPx, farPx: d.farPx, band: d.band, range: d.range, mode: light ? "dabs" : d.farMode, impostorPx: Math.min(d.impostorPx, d.farPx * 0.8), foot: d.footDetailDist };
  const want = Array.from({ length: 9 }, () => new Set<number>());
  for (const i of shown) {
    const p = trees.plan.placements[i];
    for (const list of listsOf({ shape: p.variant, x: p.x, y: p.y, z: p.z, ...p.size }, trees.grown[p.variant].size, pass)) want[list].add(p.variant);
  }
  let asked = 0, needed = 0;
  for (const mesh of trees.object.children as THREE.Mesh[]) {
    const list = PER_LIST[mesh.name], indirect = mesh.geometry?.getIndirect();
    if (list === undefined || !indirect) continue;
    const drawn = new Set(([mesh.geometry.indirectOffset].flat() as number[]).map((at) => (at / 20) % V));
    // (A shape that has the mesh's part: its record in the buffer counts some corners.)
    const has = [...want[list]].filter((v) => indirect.array[(list * V + v) * 5] > 0);
    for (const v of has) assert.ok(drawn.has(v), `${said}: ${mesh.name} leaves out shape ${v}, which has a tree there`);
    asked += drawn.size;
    needed += has.length;
  }
  return { asked, needed };
}
const NAMES = ["Oak", "Spruce", "Silver birch", "Shrub"].map((n) => ALL_SPECIES.find((s) => s.name === n)!);
/** A wood of many shapes along a line 1.5 km long, its trees far apart. */
const wood = (seed: number, count = 240) => {
  const rand = draws(seed);
  return Array.from({ length: count }, (_, i) => {
    const species = i % NAMES.length, sp = NAMES[species], by = 0.35 + 0.9 * rand(), wide = 0.7 + 0.6 * rand();
    return { x: (i / count - 0.5) * 1500, y: 0, z: (rand() - 0.5) * 120, species, height: sp.height * by, crownRadius: sp.crownRadius * by * wide, crownBase: sp.crownBase * by, trunkRadius: sp.trunkRadius * by };
  });
};
const make = (over: Partial<TreesOptions> = {}) => createTrees({ species: NAMES, trees: wood(1), look: "painterly", variants: { perSpecies: 3, buckets: 4 }, ...over } as TreesOptions);

test("a set of many shapes asks for the draws of those in reach, in every pass, also as the camera jumps, only some trees are shown and all are shown again", () => {
  const trees = make(), renderer = stub(), camera = new THREE.PerspectiveCamera(45, 1280 / 720, 0.1, 2000), light = new THREE.OrthographicCamera(-40, 40, 40, -40, 0.1, 400);
  const everyone = Array.from({ length: trees.count }, (_, i) => i), rand = draws(9);
  const V = trees.plan.variants.length, all = (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).length * V;
  assert.ok(V >= 30, `${V} shapes`);
  let now = 0, asked = 0, needed = 0, passes = 0;
  const look = (shown: readonly number[], said: string) => {
    trees.update(renderer, camera, (now += 0.016));
    const main = held(trees, shown, camera, null, said);
    // (Then the sun's: from over the place looked at, its trees as large as they are to the eye.)
    light.position.set(camera.position.x + 20, 150, camera.position.z);
    light.lookAt(camera.position.x, 0, camera.position.z - 1);
    trees.setShadowPass(true);
    trees.update(renderer, light as never, now, true);
    const shade = held(trees, shown, camera, light, `${said}, its shadow`);
    trees.setShadowPass(false);
    for (const { asked: a, needed: n } of [main, shade]) { asked += a; needed += n; passes++; }
  };
  for (let k = 0; k < 24; k++) {
    // (Each time somewhere else on the line: nothing of the last picture is left.)
    camera.position.set((rand() - 0.5) * 1600, 1.7 + 8 * rand(), (rand() - 0.5) * 150);
    camera.lookAt((rand() - 0.5) * 1600, 4, (rand() - 0.5) * 100);
    look(everyone, `jump ${k}`);
  }
  assert.ok(needed > 500, `${needed} needed`);
  assert.ok(asked <= needed * 1.06 + passes, `${asked} draws asked for in ${passes} passes, ${needed} have a tree; every shape's would be ${all * passes}`);

  camera.position.set(0, 2, 60);
  camera.lookAt(0, 3, 0);
  for (const from of [0, 80, 160]) {
    const some = everyone.slice(from, from + 80);
    camera.position.x = (from / 240 - 0.5) * 1500 + 250;
    camera.lookAt(camera.position.x, 3, 0);
    trees.showTrees(some);
    look(some, `trees ${from} on shown`);
  }
  trees.showTrees([]);
  assert.equal((trees.update(renderer, camera, (now += 0.016)), (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).flatMap((m) => m.geometry.indirectOffset).length), 0, "with no tree shown nothing is asked for");
  trees.showTrees(null);
  look(everyone, "all shown again");
  trees.dispose();
});

test("trees put elsewhere (setTrees) have their draws in the very next pass", () => {
  const trees = make({ capacity: 300 }), renderer = stub(), camera = new THREE.PerspectiveCamera(45, 1280 / 720, 0.1, 2000);
  camera.position.set(0, 2, 200);
  camera.lookAt(0, 3, 0);
  let now = 0;
  const asked = () => (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).reduce((sum, m) => sum + (m.geometry.indirectOffset as number[]).length, 0);
  // (All behind the camera, then all before it, near and far.)
  trees.setTrees(wood(2).map((t) => ({ ...t, x: t.x * 0.1, z: 700 + t.z })));
  trees.update(renderer, camera, (now += 0.016));
  assert.equal(asked(), 0);
  trees.setTrees(wood(3, 290).map((t) => ({ ...t, x: t.x * 0.1, z: t.z })));
  trees.update(renderer, camera, (now += 0.016));
  assert.ok(asked() > 0);
  trees.dispose();
});

test("trees kept in one of three's render bundles, recorded once, keep every draw", () => {
  const trees = make(), renderer = stub(), camera = new THREE.PerspectiveCamera(45, 1280 / 720, 0.1, 2000), bundle = new THREE.BundleGroup();
  const count = () => (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).reduce((sum, m) => sum + (m.geometry.indirectOffset as number[]).length, 0);
  const every = count();
  camera.position.set(0, 2, 3000);
  trees.update(renderer, camera, 0.1);
  assert.ok(count() < every);
  bundle.add(trees.object);
  trees.update(renderer, camera, 0.2);
  assert.equal(count(), every);
  trees.dispose();
});
