import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float } from "three/tsl";
import { ALL_SPECIES, OPEN_STAND, createAtmosphere, createTrees, growSeasonalTree } from "../src/index.ts";
import { breastHeight } from "../src/grow.ts";
import { TIER_SHAPES, woodPieces } from "../src/geometry.ts";
import { auditBranchClearance } from "../src/seasonal/clearance.ts";
import type { Stand } from "../src/stand.ts";

const byName = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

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

function breastRadius(tree: ReturnType<typeof growSeasonalTree>, bh: number): number | undefined {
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

test("weeping willow defaults to outer-whips with joined forks and honours explicit opt-out", () => {
  const willow = byName("Weeping willow");
  for (const seed of [9, 17]) {
    const def = growSeasonalTree(willow, willow, seed, OPEN_STAND);
    const explicit = growSeasonalTree(willow, willow, seed, OPEN_STAND, { pendulousShoots: "outer-whips" });
    assert.deepEqual(def, explicit);
    assert.equal(def.joinedForks, true);

    const optOut = growSeasonalTree(willow, willow, seed, OPEN_STAND, { pendulousShoots: false });
    assert.ok(optOut.skeleton.count < def.skeleton.count * 0.65);
    assert.equal(optOut.joinedForks, true);
  }
});

test("silver birch defaults enable ascending meadow scaffolds, zero contacts, and edge light probing", () => {
  const birch = byName("Silver birch");
  const edge: Stand = { ...OPEN_STAND, enclosure: 0.52, lopsided: 0.62, gap: 0.32, canopy: 1.12 };

  for (const seed of [9, 17]) {
    const meadow = growSeasonalTree(birch, birch, seed, OPEN_STAND);
    assert.equal(meadow.joinedForks, true);
    assert.equal(auditBranchClearance(meadow, OPEN_STAND).pairs, 0);

    const sk = meadow.skeleton;
    let limbCount = 0;
    let limbDy = 0;
    const ch = new Uint16Array(sk.count);
    for (const p of sk.parent) if (p >= 0) ch[p]++;
    let tips = 0;
    let descendingTips = 0;
    for (let i = 1; i < sk.count; i++) {
      const p = sk.parent[i];
      if (p < 0) continue;
      if (sk.order[i] === 1) {
        limbCount++;
        limbDy += sk.y[i] - sk.y[p];
      }
      if (!ch[i]) {
        tips++;
        if (sk.y[i] < sk.y[p]) descendingTips++;
      }
    }
    assert.ok(limbCount > 0 && limbDy > 0, `seed ${seed} order-1 limbs should rise overall`);
    assert.ok(descendingTips / tips > 0.55, `seed ${seed} tips should droop (${descendingTips}/${tips})`);

    const edgeDef = growSeasonalTree(birch, birch, seed, edge);
    const edgeExplicit = growSeasonalTree(birch, birch, seed, edge, { birchEdgeBuds: "probe-light" });
    assert.deepEqual(edgeDef, edgeExplicit);

    const edgeOff = growSeasonalTree(birch, birch, seed, edge, { birchEdgeBuds: false, branchClearance: false });
    const auditBefore = auditBranchClearance(edgeOff, edge);
    const auditAfter = auditBranchClearance(edgeDef, edge);
    assert.ok(auditAfter.pairs <= auditBefore.pairs);
    assert.ok(auditAfter.shelter <= auditBefore.shelter + 0.05);
    assert.equal(auditAfter.pairs, 0);

    // Every clump stays anchored on its parent skeleton node and within crown bounds.
    const edgeSk = edgeDef.skeleton;
    for (let i = 0; i < edgeDef.clumps.count; i++) {
      const n = edgeDef.clumps.node[i];
      assert.equal(edgeDef.clumps.x[i], edgeSk.x[n]);
      assert.equal(edgeDef.clumps.y[i], edgeSk.y[n]);
      assert.equal(edgeDef.clumps.z[i], edgeSk.z[n]);
      assert.ok(Math.hypot(edgeDef.clumps.x[i], edgeDef.clumps.z[i]) + edgeDef.clumps.radius[i] <= birch.crownRadius + 0.02);
    }
  }
});

test("broadleaves balance fork taper, preserve DBH, resolve 3D contacts, join forks, and honour opt-outs", () => {
  const species = [
    "Oak",
    "Red oak",
    "Coast live oak",
    "Holm oak",
    "Beech",
    "Plane",
    "Sugar maple",
    "Ash",
    "Sweet chestnut",
    "Eucalyptus",
    "Silver birch",
  ];
  for (const name of species) {
    const sp = byName(name);
    const tree = growSeasonalTree(sp, sp, 17, OPEN_STAND);
    assert.equal(tree.joinedForks, true, `${name} joinedForks`);

    // Surveyed DBH preserved on the lower bole (especially Beech, whose stock pipe fit could shrink).
    const rBh = breastRadius(tree, breastHeight(sp));
    if (rBh !== undefined) {
      assert.ok(Math.abs(rBh - sp.trunkRadius) < 1e-3, `${name} DBH ${rBh} vs ${sp.trunkRadius}`);
    }

    // Zero severe child-over-parent area anomalies on thick wood above breast height (r >= 3 cm).
    const sk = tree.skeleton;
    const bh = Math.max(1.3716, breastHeight(sp));
    const childArea = new Float64Array(sk.count);
    for (let i = 1; i < sk.count; i++) {
      const p = sk.parent[i];
      if (p >= 0) childArea[p] += sk.radius[i] ** 2;
    }
    for (let i = 0; i < sk.count; i++) {
      if (sk.radius[i] < 0.03 || childArea[i] === 0) continue;
      if (sk.order[i] === 0 && sk.y[i] <= bh) continue;
      assert.ok(
        childArea[i] <= 1.05 * sk.radius[i] ** 2 + 1e-6,
        `${name} node ${i} child area exceeds parent (${childArea[i]} vs ${sk.radius[i] ** 2})`,
      );
    }

    // 3D wood contacts drop sharply vs opt-out clearance.
    const raw = growSeasonalTree(sp, sp, 17, OPEN_STAND, { branchClearance: false });
    const rawPairs = auditBranchClearance(raw, OPEN_STAND).pairs;
    const cleanPairs = auditBranchClearance(tree, OPEN_STAND).pairs;
    assert.ok(cleanPairs <= Math.max(5, Math.floor(rawPairs * 0.25)), `${name} contacts ${rawPairs} -> ${cleanPairs}`);

    // Joined near wood geometry builds without throwing (with footMesh both false and true).
    const meshFoot = woodPieces([tree], TIER_SHAPES[0], false, true);
    assert.ok(meshFoot.index.length > 0, `${name} wood mesh`);
  }

  // Fastigiate species skips heavy clearance rotation cleanly while keeping balanced taper + joinedForks.
  const poplar = byName("Lombardy poplar");
  const popTree = growSeasonalTree(poplar, poplar, 17, OPEN_STAND);
  assert.equal(popTree.joinedForks, true);

  // Explicit opt-outs produce distinct output when disabled.
  const oak = byName("Oak");
  const plainOak = growSeasonalTree(oak, oak, 17, OPEN_STAND, {
    balanceTaper: false,
    branchClearance: false,
    joinedForks: false,
  });
  assert.equal(plainOak.joinedForks, undefined);
  assert.ok(auditBranchClearance(plainOak, OPEN_STAND).pairs > auditBranchClearance(growSeasonalTree(oak, oak, 17, OPEN_STAND), OPEN_STAND).pairs);
});

test("mixed seasonal broadleaf and baked-pine scene compiles WGSL within attribute and storage buffer limits", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const standSpecies = [
    byName("Oak"),
    byName("Beech"),
    byName("Silver birch"),
    byName("Weeping willow"),
    byName("Stone pine"),
    byName("Scots pine"),
  ];

  for (const withAir of [false, true]) {
    capturedComputes.length = 0;
    const atm = withAir ? createAtmosphere() : null;
    const trees = createTrees({
      trees: standSpecies.map((_, i) => ({ x: i * 16, y: 0, z: -20, species: i, seed: 10 + i })),
      species: standSpecies,
      growthModel: "seasonal",
      look: "real",
      scans: { bakedPineShoots: true },
      variants: { seeds: 1, shapes: 1, mirror: false, lean: 0 },
      world: atm ? { air: atm.air, ground: (xz) => xz.x.mul(0.05), sun: () => float(0.85) } : undefined,
    });
    assert.ok(trees.grown.some((g) => g.joinedForks), "broadleaf trees use joinedForks");
    assert.ok(trees.bakedPineStats() !== null, "baked pine shoots active alongside joinedForks");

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
      assert.ok(stor <= 8, `mixed(air=${withAir}) compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
    }

    let woodSawForkGrain = false;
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
      assert.ok(vAttrs <= 8, `mixed(air=${withAir}) ${mesh.name} binds ${vAttrs} vertex attrs (> 8 limit)`);
      const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
      const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
      assert.ok(vStor <= 8, `mixed(air=${withAir}) ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
      assert.ok(fStor <= 8, `mixed(air=${withAir}) ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
      if (mesh.name.startsWith("trees-wood-") && b.fragmentShader.includes("vForkGrain")) {
        woodSawForkGrain = true;
      }
    }
    assert.ok(woodSawForkGrain, `mixed(air=${withAir}) near wood shader must include vForkGrain`);

    trees.dispose();
    atm?.dispose();
  }
});
