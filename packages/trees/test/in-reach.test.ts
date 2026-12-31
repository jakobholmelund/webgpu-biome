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
import { computeVariantCullBounds, leanBendAt, treeCullSphere } from "../src/cullBounds.ts";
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
function listsOf(t: Tree, own: Shape, p: Pass, byDistance = false, sphere?: { x: number; y: number; z: number; radius: number }): number[] {
  const centre = sphere ? new THREE.Vector3(sphere.x, sphere.y, sphere.z) : new THREE.Vector3(t.x, t.y + t.height * 0.5, t.z);
  const radius = sphere ? sphere.radius : Math.max(t.height * 0.55, t.crownRadius) + t.height * 0.06;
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
/** Write an orthographic box into a perspective camera's projection matrix (leaving fov/near/far/pos/rot intact). */
function pickByBox(pick: THREE.PerspectiveCamera, map: THREE.OrthographicCamera, room = 2, sunward = 8): void {
  pick.updateMatrixWorld(true);
  map.updateMatrixWorld(true);
  pick.projectionMatrix
    .makeOrthographic(map.left - room, map.right + room, map.top + room, map.bottom - room, map.near - room - sunward, map.far + room, THREE.WebGPUCoordinateSystem)
    .multiply(map.matrixWorldInverse)
    .multiply(pick.matrixWorld);
  pick.projectionMatrixInverse.copy(pick.projectionMatrix).invert();
}
/** What each mesh asks to be drawn, as the shapes whose draws they are, against the shapes the cull pass will put a tree of on its list. */
function held(trees: Trees, shown: readonly number[], camera: THREE.PerspectiveCamera, light: THREE.Camera | null, said: string): { asked: number; needed: number; byMesh: Map<string, Set<number>> } {
  const V = trees.plan.variants.length, by = light ?? camera, d = trees.detail;
  by.updateMatrixWorld(true);
  const planes = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(by.projectionMatrix, by.matrixWorldInverse), THREE.WebGPUCoordinateSystem).planes;
  const pass: Pass = { planes, eye: camera.getWorldPosition(new THREE.Vector3()), pxPerM: 720 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), shadow: !!light, nearPx: d.nearPx, farPx: d.farPx, band: d.band, range: d.range, mode: light ? "dabs" : d.farMode, impostorPx: Math.min(d.impostorPx, d.farPx * 0.8), foot: d.footDetailDist };
  const want = Array.from({ length: 9 }, () => new Set<number>());
  const vBounds = trees.grown.map((g, v) => {
    const meshes = trees.object.children as THREE.Mesh[];
    const srcOf = (name: string) => {
      const m = meshes.find((c) => c.name === name);
      if (!m?.geometry) return null;
      const attrs = new Map(Object.entries(m.geometry.attributes));
      const idx = m.geometry.index?.array;
      const rng = trees.plan.variants.map(() => ({ firstIndex: 0, indexCount: 0, baseVertex: 0 }));
      const ind = m.geometry.getIndirect()?.array;
      const list = PER_LIST[name];
      if (ind && list !== undefined) {
        for (let k = 0; k < V; k++) {
          const o = (list * V + k) * 5;
          rng[k] = { indexCount: ind[o], firstIndex: ind[o + 2], baseVertex: ind[o + 3] };
        }
      }
      return { pieces: { attributes: {}, index: new Uint32Array(0), ranges: rng }, attributes: attrs, index: idx };
    };
    const dabs = ["trees-dabs-0", "trees-dabs-1"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
    const sheets = ["trees-sheets-0", "trees-sheets-1"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
    const fronds = ["trees-fronds-0", "trees-fronds-1", "trees-fronds-2"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
    const wood = ["trees-wood-0-depth0", "trees-wood-1", "trees-foot-close", "trees-foot-far"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
    return computeVariantCullBounds(g, v, { dabs, sheets, fronds, wood, painterly: trees.style.lobe > 0.5 && trees.style.round < 0.25 });
  });
  for (const i of shown) {
    const p = trees.plan.placements[i];
    const sp = treeCullSphere({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, ...p.size, leanX: p.leanX, leanZ: p.leanZ, mirror: p.mirror, isStump: false }, trees.grown[p.variant].size, vBounds[p.variant], trees.style.dabScale);
    for (const list of listsOf({ shape: p.variant, x: p.x, y: p.y, z: p.z, ...p.size }, trees.grown[p.variant].size, pass, false, sp)) want[list].add(p.variant);
  }
  let asked = 0, needed = 0;
  const byMesh = new Map<string, Set<number>>();
  for (const mesh of trees.object.children as THREE.Mesh[]) {
    const list = PER_LIST[mesh.name], indirect = mesh.geometry?.getIndirect();
    if (list === undefined || !indirect) continue;
    const drawn = new Set(([mesh.geometry.indirectOffset].flat() as number[]).map((at) => (at / 20) % V));
    byMesh.set(mesh.name, drawn);
    // (A shape that has the mesh's part: its record in the buffer counts some corners.)
    const has = [...want[list]].filter((v) => indirect.array[(list * V + v) * 5] > 0);
    for (const v of has) assert.ok(drawn.has(v), `${said}: ${mesh.name} leaves out shape ${v}, which has a tree there`);
    asked += drawn.size;
    needed += has.length;
  }
  return { asked, needed, byMesh };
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

test("a perspective camera whose projectionMatrix was overwritten by an orthographic shadow box picks by that box without touching projectionMatrix", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "Oak")!;
  // Two trees: one inside the ortho shadow box (left/right ±30 m) but outside a narrow 20-deg perspective frustum;
  // one directly in front of the pick camera along the sun ray far behind/outside the ortho box (x=0, z=0 vs box shifted).
  const inBoxOnly = { x: 25, y: 0, z: 0, species: 0, height: 10, crownRadius: 3.5, crownBase: 3, trunkRadius: 0.2 };
  const inPerspOnly = { x: 0, y: 0, z: -260, species: 0, height: 10, crownRadius: 3.5, crownBase: 3, trunkRadius: 0.2 };
  const trees = createTrees({ species: [sp], trees: [inBoxOnly, inPerspOnly], look: "painterly", variants: { perSpecies: 1, buckets: 1 } });
  const renderer = stub();
  let now = 0;

  for (const elevDeg of [8, 30]) {
    const elev = THREE.MathUtils.degToRad(elevDeg);
    const sunDir = new THREE.Vector3(Math.cos(elev), Math.sin(elev), 0.15).normalize();
    const map = new THREE.OrthographicCamera(-20, 20, 20, -20, 1, 140);
    map.position.set(25, 0, 0).addScaledVector(sunDir, 70);
    map.lookAt(25, 0, 0);
    map.updateMatrixWorld(true);

    // Narrow perspective camera aimed at inPerspOnly (0, 0, -260) from far away along sunDir.
    const pick = new THREE.PerspectiveCamera(12, 1, 0.5, 900);
    pick.position.set(0, 0, -260).addScaledVector(sunDir, 220);
    pick.lookAt(0, 0, -260);
    pick.updateProjectionMatrix();
    pick.updateMatrixWorld(true);
    pickByBox(pick, map, 2, 8);
    const projBefore = pick.projectionMatrix.elements.slice();

    // First verify inBoxOnly alone is included, and inPerspOnly alone is excluded.
    trees.showTrees([0]);
    trees.setShadowPass(true, pick.position);
    trees.update(renderer, pick, (now += 0.016), true);
    assert.deepEqual(pick.projectionMatrix.elements, projBefore, `sun ${elevDeg}°: projectionMatrix must not be overwritten`);
    const gotBox = held(trees, [0], pick, pick, `sun ${elevDeg}°, in box only`);
    assert.ok((gotBox.byMesh.get("trees-dabs-1")?.size ?? 0) + (gotBox.byMesh.get("trees-dabs-0")?.size ?? 0) > 0, `sun ${elevDeg}°: tree inside ortho box must be drawn`);

    trees.showTrees([1]);
    trees.setShadowPass(true, pick.position);
    trees.update(renderer, pick, (now += 0.016), true);
    assert.deepEqual(pick.projectionMatrix.elements, projBefore, `sun ${elevDeg}°: projectionMatrix must not be overwritten`);
    const gotPersp = held(trees, [1], pick, pick, `sun ${elevDeg}°, in perspective only`);
    const perspDraws = [...gotPersp.byMesh.values()].reduce((s, set) => s + set.size, 0);
    assert.equal(perspDraws, 0, `sun ${elevDeg}°: tree outside ortho box must be excluded`);
    trees.setShadowPass(false);
  }
  trees.dispose();
});

test("near, middle, far shadow maps and main view in one frame each keep their own indirect offsets, and no two meshes share a BufferGeometry", () => {
  const trees = make(), renderer = stub();
  const everyone = Array.from({ length: trees.count }, (_, i) => i);
  const now = 1.25;
  const geoms = new Set<THREE.BufferGeometry>();
  for (const m of trees.object.children as THREE.Mesh[]) {
    if (!(m.name in PER_LIST)) continue;
    assert.ok(!geoms.has(m.geometry), `${m.name} shares a BufferGeometry with another mesh`);
    geoms.add(m.geometry);
  }
  const sun = new THREE.Vector3(0.75, 0.35, 0.55).normalize();
  const mainCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 2000);
  mainCam.position.set(-400, 3, 60);
  mainCam.lookAt(-380, 4, 0);
  const snapshot = () => new Map((trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).map((m) => [m.name, (m.geometry.indirectOffset as number[]).slice()]));

  const savedNear = trees.show.near, savedFar = trees.show.far;
  const seenOffsets: Map<string, number[]>[] = [];
  for (const [label, half, focusX] of [["near", 35, -400], ["mid", 120, -100], ["far", 450, 350]] as const) {
    const map = new THREE.OrthographicCamera(-half, half, half, -half, 1, 900);
    map.position.set(focusX, 0, 0).addScaledVector(sun, 300);
    map.lookAt(focusX, 0, 0);
    const pick = new THREE.PerspectiveCamera(40, 1, 0.5, 1000);
    pick.position.copy(map.position);
    pick.lookAt(focusX, 0, 0);
    pickByBox(pick, map);
    trees.show.near = trees.show.far = false;
    trees.setShadowPass(true, pick.position);
    trees.update(renderer, pick, now, true);
    seenOffsets.push(snapshot());
    held(trees, everyone, pick, pick, `shadow ${label}`);
    trees.show.near = savedNear;
    trees.show.far = savedFar;
    trees.setShadowPass(false);
  }
  trees.update(renderer, mainCam, now, false);
  seenOffsets.push(snapshot());
  held(trees, everyone, mainCam, null, "main view after 3 shadows");

  // Confirm the three disjoint shadow boxes produced distinct mid-tier offset lists (none reused stale data).
  const midOffsets = seenOffsets.map((m) => (m.get("trees-dabs-1") ?? []).join(","));
  assert.notEqual(midOffsets[0], midOffsets[2], "near and far shadow boxes should pick different shapes");
  assert.notEqual(midOffsets[2], midOffsets[3], "main view should not inherit far shadow offsets");
  trees.dispose();
});

test("two views in one frame with showTrees changed before the second immediately reflect the new list", () => {
  const trees = make(), renderer = stub();
  const everyone = Array.from({ length: trees.count }, (_, i) => i);
  const groupA = everyone.slice(0, 60), groupB = everyone.slice(180, 240);
  const cam1 = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 2000);
  cam1.position.set(-600, 3, 80);
  cam1.lookAt(-600, 4, 0);
  const cam2 = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 2000);
  cam2.position.set(600, 3, 80);
  cam2.lookAt(600, 4, 0);
  const now = 2.5;

  trees.showTrees(groupA);
  trees.update(renderer, cam1, now);
  held(trees, groupA, cam1, null, "first view groupA");
  const drawnA = (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).flatMap((m) => m.geometry.indirectOffset as number[]);
  assert.ok(drawnA.length > 0);

  // Switch showTrees immediately before the second view at the exact same timestamp.
  trees.showTrees(groupB);
  trees.update(renderer, cam2, now);
  held(trees, groupB, cam2, null, "second view groupB");

  // And switch back to groupA on the same camera cam2 -> nothing should be drawn since groupA is far away.
  trees.showTrees(groupA);
  trees.update(renderer, cam2, now);
  const drawnEmpty = (trees.object.children as THREE.Mesh[]).filter((m) => m.name in PER_LIST).flatMap((m) => m.geometry.indirectOffset as number[]);
  assert.equal(drawnEmpty.length, 0, "groupA is out of view of cam2 so zero draws should be requested");
  trees.dispose();
});

test("real-extent culling ball encloses fitted, leaning, sloped, conifer-sheet, tall-wide, and high-dabScale shapes", () => {
  const spList = ["Oak", "Douglas fir", "Silver birch"].map((n) => ALL_SPECIES.find((s) => s.name === n)!);
  const input = [
    // Tall wide crown corner case: h=20, cr=9 -> old ball 12.2 m misses corner at ~13.45 m.
    { x: 0, y: 0, z: 0, species: 0, height: 20, crownRadius: 9, crownBase: 3, trunkRadius: 0.45 },
    // Strongly stretched fitted tree with steep slope.
    { x: 40, y: 0, z: 0, species: 0, height: 14, crownRadius: 6.5, crownBase: 5.5, trunkRadius: 0.3, stand: { slopeX: -0.65, slopeZ: 0 } },
    // Conifer with bough sheets on a slope.
    { x: 80, y: 0, z: 0, species: 1, height: 22, crownRadius: 4.5, crownBase: 2.5, trunkRadius: 0.35, stand: { slopeX: -0.55, slopeZ: 0.1 } },
    // Slender sloped birch.
    { x: 120, y: 0, z: 0, species: 2, height: 16, crownRadius: 4.8, crownBase: 4.0, trunkRadius: 0.2, stand: { slopeX: -0.6, slopeZ: 0 } },
  ];
  const trees = createTrees({ species: spList, trees: input, look: "painterly", variants: { perSpecies: 1, buckets: 1, lean: 20 } });
  const V = trees.plan.variants.length;
  const meshes = trees.object.children as THREE.Mesh[];
  const srcOf = (name: string) => {
    const m = meshes.find((c) => c.name === name);
    if (!m?.geometry) return null;
    const attrs = new Map(Object.entries(m.geometry.attributes));
    const idx = m.geometry.index?.array;
    const rng = Array.from({ length: V }, () => ({ firstIndex: 0, indexCount: 0, baseVertex: 0 }));
    const ind = m.geometry.getIndirect()?.array;
    const list = PER_LIST[name];
    if (ind && list !== undefined) {
      for (let k = 0; k < V; k++) {
        const o = (list * V + k) * 5;
        rng[k] = { indexCount: ind[o], firstIndex: ind[o + 2], baseVertex: ind[o + 3] };
      }
    }
    return { pieces: { attributes: {}, index: new Uint32Array(0), ranges: rng }, attributes: attrs, index: idx };
  };
  const dabs = ["trees-dabs-0", "trees-dabs-1"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
  const sheets = ["trees-sheets-0", "trees-sheets-1"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
  const wood = ["trees-wood-0-depth0", "trees-wood-1", "trees-foot-close", "trees-foot-far"].map(srcOf).filter((x): x is NonNullable<typeof x> => !!x);
  const vBounds = trees.grown.map((g, v) => computeVariantCullBounds(g, v, { dabs, sheets, wood, painterly: true }));

  for (const dabScale of [1.0, 1.4, 2.0]) {
    for (let i = 0; i < trees.plan.placements.length; i++) {
      const p = trees.plan.placements[i], g = trees.grown[p.variant].size, b = vBounds[p.variant];
      const sp = treeCullSphere({ x: p.x, y: p.y, z: p.z, yaw: p.yaw, ...p.size, leanX: p.leanX, leanZ: p.leanZ, mirror: p.mirror, isStump: false }, g, b, dabScale);
      const across = p.size.crownRadius / Math.max(g.crownRadius, 1e-4);
      const trunkUp = p.size.crownBase / Math.max(g.crownBase, 0.01);
      const crownUp = (p.size.height - p.size.crownBase) / Math.max(g.height - g.crownBase, 0.01);
      const fitSize = 0.5 * (across + crownUp);
      const yawC = Math.cos(p.yaw), yawS = Math.sin(p.yaw);
      const toWorld = (px: number, py: number, pz: number): [number, number, number] => {
        const y = py < 0 ? py * Math.max(trunkUp, 0.75) : py < g.crownBase ? py * trunkUp : p.size.crownBase + (py - g.crownBase) * crownUp;
        const ly = leanBendAt(y, p.size.crownBase, p.size.height, false);
        const lx = px * p.mirror * across + p.leanX * ly;
        const lz = pz * across + p.leanZ * ly;
        return [p.x + lx * yawC + lz * yawS, p.y + y, p.z + lz * yawC - lx * yawS];
      };
      // Check every vertex across near/mid dabs, sheets, and wood.
      for (const name of ["trees-dabs-0", "trees-dabs-1", "trees-sheets-0", "trees-sheets-1", "trees-wood-0-depth0", "trees-wood-1"]) {
        const m = meshes.find((c) => c.name === name);
        const pos = m?.geometry?.getAttribute("position");
        const limb = m?.geometry?.getAttribute("aLimb");
        const dab = m?.geometry?.getAttribute("aDab");
        const rad = m?.geometry?.getAttribute("aRadial");
        if (!pos || !limb) continue;
        const isDab = name.includes("dab");
        const isWood = name.includes("wood");
        for (let k = 0; k < pos.count; k++) {
          if (Math.round(limb.getW(k)) !== p.variant) continue;
          let px = pos.getX(k), py = pos.getY(k), pz = pos.getZ(k);
          if (isWood && rad) {
            const r = rad.getW(k);
            px += rad.getX(k) * r;
            py += rad.getY(k) * r;
            pz += rad.getZ(k) * r;
          }
          const [wx, wy, wz] = toWorld(px, py, pz);
          const pad = isDab && dab ? dab.getZ(k) * dabScale * fitSize * 1.13 : 0;
          const dist = Math.hypot(wx - sp.x, wy - sp.y, wz - sp.z) + pad;
          assert.ok(dist <= sp.radius + 1e-3, `dabScale=${dabScale} tree=${i} (${spList[trees.plan.variants[p.variant].species].name}) ${name}: vertex at ${dist.toFixed(3)} m exceeds sphere ${sp.radius.toFixed(3)} m`);
        }
      }
    }
  }

  // Grazing shadow test on the tall wide oak (h=20, cr=9, old ball 12.2 m): place a plane just outside the old ball
  // while still catching the crown's upper corner (~13.45 m from (0, 10, 0)).
  trees.showTrees([0]);
  trees.style.dabScale = 1.0;
  const renderer = stub();
  const p0 = trees.plan.placements[0];
  const oldR = Math.max(p0.size.height * 0.55, p0.size.crownRadius) + p0.size.height * 0.06;
  const newSp = treeCullSphere({ x: p0.x, y: p0.y, z: p0.z, yaw: p0.yaw, ...p0.size, leanX: p0.leanX, leanZ: p0.leanZ, mirror: p0.mirror, isStump: false }, trees.grown[p0.variant].size, vBounds[p0.variant], 1.0);
  assert.ok(newSp.radius > oldR, `new radius ${newSp.radius.toFixed(2)} m should cover beyond old ${oldR.toFixed(2)} m`);
  for (const elevDeg of [8, 22]) {
    const sunDir = new THREE.Vector3(Math.cos(THREE.MathUtils.degToRad(elevDeg)), Math.sin(THREE.MathUtils.degToRad(elevDeg)), 0).normalize();
    // Side-shifted orthographic box whose left edge lies between oldR and newSp.radius from the tree centre.
    const gap = Math.min(oldR + 0.5, 0.5 * (oldR + newSp.radius));
    const half = 40;
    const map = new THREE.OrthographicCamera(-half, half, half, -half, 1, 200);
    map.position.set(p0.x, p0.y + p0.size.height * 0.5, p0.z + half + gap).addScaledVector(sunDir, 80);
    map.lookAt(p0.x, p0.y + p0.size.height * 0.5, p0.z + half + gap);
    const pick = new THREE.PerspectiveCamera(45, 1, 0.5, 400);
    pick.position.copy(map.position);
    pick.lookAt(p0.x, p0.y + p0.size.height * 0.5, p0.z + half + gap);
    pickByBox(pick, map, 0, 0);
    trees.setShadowPass(true, pick.position);
    trees.update(renderer, pick, 0.5 + elevDeg * 0.01, true);
    const got = held(trees, [0], pick, pick, `grazing sun ${elevDeg}°`);
    assert.ok((got.byMesh.get("trees-dabs-1")?.size ?? 0) > 0, `grazing sun ${elevDeg}°: tall wide crown corner must remain included`);
    trees.setShadowPass(false);
  }
  trees.dispose();
});

test("shapesInReach honors impFar and leavesTo for compute far leaves", () => {
  const reach = shapesInReach({
    shapes: 1,
    lists: { near: 0, mid: 1, far: 2, depths: 3, footClose: 9, footFar: 10, midThin: -1, close: -1 },
    bands: [0.05, 0.02],
    keepThin: 1.5,
    keepThinBare: 0.8,
    byDistance: true,
  });
  const basePass = {
    planes: [0, 0, -1, 1000, 0, 0, 1, 1000, 1, 0, 0, 1000, -1, 0, 0, 1000, 0, 1, 0, 1000, 0, -1, 0, 1000],
    camera: { x: 0, y: 2, z: 0 },
    pxPerM: 800,
    nearPx: 255,
    farPx: 80,
    band: 0.25,
    range: 1000,
    farMode: 2,
    impostorPx: 36,
    voxelStart: 100,
    voxelEnd: 200,
    shadow: false,
    shadowImpostors: false,
    leaves: true,
    close: true,
    footDetailDist: 20,
  };
  // At 260 m: beyond default 175 * scale (175 m), within 175 * scale * impFar (525 m) and < leavesTo (500 m).
  reach.setTrees(1, (_i, into) => {
    into.shape = 0;
    into.x = 0;
    into.y = 5;
    into.z = -260;
    into.radius = 6;
    into.size = 10;
    into.wood = 1;
    into.thin = 0.5;
    into.closeWithin = 0;
    return true;
  });
  const FAR = 1 << 2;
  assert.equal(reach.of({ ...basePass, impFar: 1, leavesTo: 1e9 })[0] & FAR, 0, "default impFar=1 drops far mesh past 175 m");
  assert.equal(reach.of({ ...basePass, impFar: 3, leavesTo: 500 })[0] & FAR, FAR, "impFar=3 keeps far mesh at 260 m under leavesTo=500");

  // At 550 m: beyond leavesTo=500 m, dropped even with high impFar.
  reach.setTrees(1, (_i, into) => {
    into.shape = 0;
    into.x = 0;
    into.y = 5;
    into.z = -550;
    into.radius = 6;
    into.size = 10;
    into.wood = 1;
    into.thin = 0.5;
    into.closeWithin = 0;
    return true;
  });
  assert.equal(reach.of({ ...basePass, impFar: 5, leavesTo: 500 })[0] & FAR, 0, "leavesTo=500 drops far mesh at 550 m");
});
