import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float } from "three/tsl";
import { ALL_SPECIES, OPEN_STAND, buildTreeBoneRig, createAtmosphere, createTrees, growSeasonalTree } from "../src/index.ts";
import { LINE_STRIDE, SHEET_ACROSS, SHEET_ALONG, TIER_SHAPES, sheetPieces, woodLines, woodPieces } from "../src/geometry.ts";
import { breastHeight } from "../src/grow.ts";
import { auditBranchClearance } from "../src/seasonal/clearance.ts";
import { isWhorledConifer } from "../src/seasonal/types.ts";
import type { Stand } from "../src/stand.ts";
import type { GrownTree } from "../src/tree.ts";

const CONIFERS = ALL_SPECIES.filter(isWhorledConifer);
const byName = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const sheetKindOf = (leafKind: string) => (leafKind === "needle" ? 0 : 1);

function makeMockRenderer() {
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
  renderer.clear = () => {};
  renderer.copyTextureToTexture = () => {};
  return renderer;
}

function offWood(tree: GrownTree, p: number[]): number {
  const W = woodLines(tree, TIER_SHAPES[0]);
  let best = Infinity;
  for (const l of W.line) {
    if (!l) continue;
    for (let o = 0; o + LINE_STRIDE < l.length; o += LINE_STRIDE) {
      const d = [l[o + LINE_STRIDE] - l[o], l[o + LINE_STRIDE + 1] - l[o + 1], l[o + LINE_STRIDE + 2] - l[o + 2]];
      const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const f = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - l[o]) * d[0] + (p[1] - l[o + 1]) * d[1] + (p[2] - l[o + 2]) * d[2]) / l2)) : 0;
      const r = l[o + 6] + (l[o + LINE_STRIDE + 6] - l[o + 6]) * f;
      best = Math.min(best, Math.hypot(p[0] - l[o] - d[0] * f, p[1] - l[o + 1] - d[1] * f, p[2] - l[o + 2] - d[2] * f) - r);
    }
  }
  return best;
}

function breastRadius(tree: GrownTree, bh: number): number | undefined {
  const s = tree.skeleton;
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p >= 0 && s.order[i] === 0 && s.y[p] <= bh && s.y[i] >= bh) {
      const t = (bh - s.y[p]) / Math.max(1e-6, s.y[i] - s.y[p]);
      return s.radius[p] + t * (s.radius[i] - s.radius[p]);
    }
  }
  return undefined;
}

test("all 9 whorled needle and scale conifers satisfy sheetPieces foot, orientation, droop, and mid-tier invariants", () => {
  assert.equal(CONIFERS.length, 9);
  const per = (SHEET_ALONG - 1) * (SHEET_ACROSS - 1) * 2;
  const verts = SHEET_ALONG * SHEET_ACROSS;

  for (const sp of CONIFERS) {
    const tree = growSeasonalTree(sp, sp, 17, OPEN_STAND);
    const kind = sheetKindOf(sp.leafKind);
    const near = sheetPieces([tree], [kind], false);
    const mid = sheetPieces([tree], [kind], true);
    assert.equal(near.index.length % (per * 3), 0, `${sp.name}: whole sheets`);
    const sheets = near.index.length / (per * 3);

    const has = new Uint8Array(tree.skeleton.count);
    for (let i = 0; i < tree.skeleton.count; i++) if (tree.skeleton.parent[i] >= 0) has[tree.skeleton.parent[i]] = 1;
    let ends = 0;
    for (let i = 0; i < tree.skeleton.count; i++) if (!has[i]) ends++;

    assert.ok(sheets >= 1 && sheets <= tree.clumps.count * 2 + 0.6 * ends, `${sp.name}: ${sheets} sheets`);
    assert.ok(mid.index.length <= near.index.length / 2, `${sp.name}: mid ${mid.index.length} vs near ${near.index.length}`);

    const pos = near.attributes.position.array;
    const off = near.attributes.aOffset.array;
    let footFar = 0;
    let up = 0;
    let droops = 0;
    for (let s = 0; s < sheets; s++) {
      const v0 = s * verts;
      const f = v0 + (SHEET_ACROSS - 1) / 2;
      const foot = [pos[f * 3], pos[f * 3 + 1], pos[f * 3 + 2]];
      if (offWood(tree, foot) > 0.05) footFar++;
      const t = v0 + (SHEET_ALONG - 1) * SHEET_ACROSS + (SHEET_ACROSS - 1) / 2;
      const r1 = f + SHEET_ACROSS;
      if (pos[t * 3 + 1] < foot[1] + (pos[r1 * 3 + 1] - foot[1]) * (SHEET_ALONG - 1)) droops++;
      for (let k = v0; k < v0 + verts; k++) up += off[k * 4 + 1];
    }
    assert.equal(footFar, 0, `${sp.name}: sheet feet off wood`);
    assert.ok(up / (sheets * verts) > 0.5, `${sp.name}: sheet tops face up`);
    assert.equal(droops, sheets, `${sp.name}: every sheet droops`);
  }
});

test("whorled conifers clothe their apical spires, taper cleanly, preserve DBH, and resolve 3D wood contacts", () => {
  for (const sp of CONIFERS) {
    const tree = growSeasonalTree(sp, sp, 17, OPEN_STAND);
    assert.equal(tree.joinedForks, undefined, `${sp.name} keeps separate whorl collars`);
    const sk = tree.skeleton;
    const c = tree.clumps;

    let spire = 0;
    let top = 0;
    let reach90 = 0;
    for (let i = 0; i < c.count; i++) {
      const n = c.node[i];
      assert.equal(c.x[i], sk.x[n], sp.name);
      assert.equal(c.y[i], sk.y[n], sp.name);
      assert.equal(c.z[i], sk.z[n], sp.name);
      assert.ok(c.y[i] + c.radius[i] <= sp.height + 1e-4, sp.name);
      assert.ok(Math.hypot(c.x[i], c.z[i]) + c.radius[i] <= sp.crownRadius + 1e-4, sp.name);
      if (sk.order[n] === 0) spire++;
      top = Math.max(top, c.y[i] + c.radius[i]);
      if ((c.y[i] - sp.crownBase) / (sp.height - sp.crownBase) >= 0.9) {
        reach90 = Math.max(reach90, Math.hypot(c.x[i], c.z[i]) + c.radius[i]);
      }
    }
    assert.ok(spire >= 5, `${sp.name} spire clumps=${spire}`);
    assert.ok(top > 0.94 * sp.height, `${sp.name} top=${top}`);
    assert.ok(reach90 / sp.crownRadius < 0.65, `${sp.name} w90=${(reach90 / sp.crownRadius).toFixed(2)}`);

    // Surveyed DBH preserved on trunk, zero severe area anomalies above BH, and 0 3D wood contacts.
    const rBh = breastRadius(tree, breastHeight(sp));
    if (rBh !== undefined) {
      assert.ok(Math.abs(rBh - sp.trunkRadius) < 1e-3, `${sp.name} DBH ${rBh} vs ${sp.trunkRadius}`);
    }
    const bh = Math.max(1.3716, breastHeight(sp));
    const childArea = new Float64Array(sk.count);
    for (let i = 1; i < sk.count; i++) {
      assert.ok(sk.parent[i] >= 0 && sk.parent[i] < i, sp.name);
      childArea[sk.parent[i]] += sk.radius[i] ** 2;
    }
    for (let i = 0; i < sk.count; i++) {
      if (sk.radius[i] < 0.03 || childArea[i] === 0) continue;
      if (sk.order[i] === 0 && sk.y[i] <= bh) continue;
      assert.ok(childArea[i] <= 1.05 * sk.radius[i] ** 2 + 1e-6, `${sp.name} taper anomaly at node ${i}`);
    }

    assert.equal(auditBranchClearance(tree, OPEN_STAND).pairs, 0, `${sp.name} contacts`);
    const wood = woodPieces([tree], TIER_SHAPES[0], false, true);
    assert.ok(wood.index.length > 0, sp.name);
    const rig = buildTreeBoneRig(tree);
    assert.ok(rig.count > 0 && rig.clumpBone.every((b) => b >= 0 && b < rig.count), sp.name);
  }
});

test("whorled conifers exhibit species J-curve boughs, stand response, and clean opt-out", () => {
  // J-curve upturned outer tips on species with positive limbCurveBack
  for (const name of ["Spruce", "Douglas fir", "Western red cedar", "European larch"]) {
    const sp = byName(name);
    const tree = growSeasonalTree(sp, sp, 17, OPEN_STAND);
    const sk = tree.skeleton;
    const byLimb = new Map<number, number[]>();
    for (let i = 1; i < sk.count; i++) {
      if (sk.order[i] === 1) {
        const l = sk.limb[i];
        if (!byLimb.has(l)) byLimb.set(l, []);
        byLimb.get(l)!.push(i);
      }
    }
    let rise = 0;
    let count = 0;
    for (const [l, nodes] of byLimb) {
      if (sk.y[l] > sp.crownBase + 0.45 * (sp.height - sp.crownBase) || nodes.length < 3) continue;
      const minY = Math.min(...nodes.map((i) => sk.y[i]));
      const tipY = sk.y[nodes[nodes.length - 1]];
      rise += tipY - minY;
      count++;
    }
    assert.ok(count > 0 && rise / count > 0.15, `${name} lower bough tip rise ${(rise / Math.max(1, count)).toFixed(2)} m`);
  }

  // Stand edge & enclosure response + opt-out check on Douglas fir
  const fir = byName("Douglas fir");
  const edge: Stand = { enclosure: 0.55, lopsided: 0.55, openX: 1, openZ: 0, canopy: 1.1, gap: 0.25 };
  const closed: Stand = { enclosure: 0.92, lopsided: 0, openX: 1, openZ: 0, canopy: 1.15, gap: 0.2 };
  const openTree = growSeasonalTree(fir, fir, 17, OPEN_STAND);
  const edgeTree = growSeasonalTree(fir, fir, 17, edge);
  const closedTree = growSeasonalTree(fir, fir, 17, closed);

  const meanX = (t: GrownTree) => {
    let sx = 0;
    let sw = 0;
    for (let i = 0; i < t.clumps.count; i++) {
      const w = t.clumps.radius[i] ** 2;
      sx += t.clumps.x[i] * w;
      sw += w;
    }
    return sx / Math.max(1e-6, sw);
  };
  const minClumpY = (t: GrownTree) => Math.min(...t.clumps.y);

  assert.ok(meanX(edgeTree) > 0.75, `edge Douglas fir X shift ${meanX(edgeTree).toFixed(2)} m`);
  assert.ok(minClumpY(closedTree) > minClumpY(openTree) + 3.0, `closed stand lifted crown`);

  const plainFir = growSeasonalTree(fir, fir, 17, OPEN_STAND, {
    whorledConifers: false,
    balanceTaper: false,
    branchClearance: false,
  });
  assert.ok(auditBranchClearance(plainFir, OPEN_STAND).pairs > 0);
  assert.ok(plainFir.clumps.count < openTree.clumps.count);
});

test("all-archetypes forest (conifers + broadleaves + baked pines) compiles WGSL within attribute and storage buffer limits", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const forestSpecies = [
    byName("Spruce"),
    byName("Douglas fir"),
    byName("Western red cedar"),
    byName("Oak"),
    byName("Silver birch"),
    byName("Weeping willow"),
    byName("Stone pine"),
    byName("Scots pine"),
  ];

  for (const withAir of [false, true]) {
    capturedComputes.length = 0;
    const atm = withAir ? createAtmosphere() : null;
    const trees = createTrees({
      trees: forestSpecies.map((_, i) => ({ x: i * 16, y: 0, z: -24, species: i, seed: 12 + i })),
      species: forestSpecies,
      growthModel: "seasonal",
      look: "real",
      scans: { bakedPineShoots: true },
      variants: { seeds: 1, shapes: 1, mirror: false, lean: 0 },
      world: atm ? { air: atm.air, ground: (xz) => xz.x.mul(0.05), sun: () => float(0.85) } : undefined,
    });

    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    const scene = new THREE.Scene();
    if (!withAir) scene.fog = new THREE.Fog(0xcad8e4, 80, 500);
    scene.add(trees.object);
    trees.update(renderer, cam, 1.0);

    for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
      const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
        compute: THREE.Node;
        computeShader: string;
        build(): void;
      };
      b.compute = comp;
      b.build();
      const stor = (b.computeShader.match(/var<storage/g) || []).length;
      assert.ok(stor <= 8, `all-archetypes(air=${withAir}) compute[${idx}] binds ${stor} storage buffers (> 8)`);
    }

    for (const child of trees.object.children) {
      if (!(child as THREE.Mesh).isMesh) continue;
      const mesh = child as THREE.Mesh;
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
      b.camera = cam;
      b.material = mesh.material as THREE.Material;
      b.context.material = mesh.material;
      b.build();
      const vAttrs = Object.keys(mesh.geometry.attributes).length;
      assert.ok(vAttrs <= 8, `all-archetypes(air=${withAir}) ${mesh.name} binds ${vAttrs} vertex attrs (> 8)`);
      const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
      const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
      assert.ok(vStor <= 8, `all-archetypes(air=${withAir}) ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
      assert.ok(fStor <= 8, `all-archetypes(air=${withAir}) ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
    }

    trees.dispose();
    atm?.dispose();
  }
});
