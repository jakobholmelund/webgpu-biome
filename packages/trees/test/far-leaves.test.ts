import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float, vec3 } from "three/tsl";
import {
  ALL_SPECIES,
  DEFAULT_DETAIL,
  DEFAULT_FAR_LEAVES,
  FAR_LEAVES_MODES,
  FAR_MODES,
  LEAF_STRIDE_FLOATS,
  MAX_LEAVES_PER_PROTO,
  buildLeafTable,
  buildTwigPermutation,
  buildTwigPrototypesLod,
  checkDetail,
  checkFarLeavesDetail,
  computeVariantMeanTwigSizeSq,
  createAtmosphere,
  createTrees,
  createTreesAsync,
  downsampleRgbaArray,
  growTree,
  resolveFarLeavesDetail,
  speciesToCambiumDna,
} from "../src/index.ts";
import { packClumpFarTwigsAll, packClumpFarTwigsVariant } from "../src/canopy.ts";
import { SIGMA_MAX, bakeLight, setQuantizedLight } from "../src/light.ts";
import { buildTreeBoneRig } from "../src/skeletonRig.ts";
import { packTwigAssets } from "../src/twigAssets.ts";

function makeMockRenderer(reversedDepthBuffer = true) {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer }) as THREE.WebGPURenderer & Record<string, unknown>;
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

test("FAR_MODES, DEFAULT_DETAIL, resolveFarLeavesDetail, and checkFarLeavesDetail validate cleanly", () => {
  assert.ok(FAR_MODES.includes("leaves"));
  assert.equal(DEFAULT_DETAIL.farMode, "hybrid", "default farMode stays hybrid");
  assert.deepEqual(checkDetail(DEFAULT_DETAIL), []);
  assert.deepEqual(checkDetail({ ...DEFAULT_DETAIL, farMode: "leaves" }), []);

  const def = resolveFarLeavesDetail();
  assert.deepEqual(def, DEFAULT_FAR_LEAVES);
  const patched = resolveFarLeavesDetail({ band: [20, 40], mode: "32bit", leafPx: 0.5 });
  assert.deepEqual(patched.band, [20, 40]);
  assert.equal(patched.mode, "32bit");
  assert.equal(patched.leafPx, 0.5);
  assert.equal(patched.leafMost, DEFAULT_FAR_LEAVES.leafMost);

  for (const mode of FAR_LEAVES_MODES) {
    assert.deepEqual(checkFarLeavesDetail({ mode }), []);
  }
  assert.ok(checkFarLeavesDetail({ band: [50, 40] }).length > 0, "band from >= to rejected");
  assert.ok(checkFarLeavesDetail({ band: [-5, 40] }).length > 0, "negative band rejected");
  assert.ok(checkFarLeavesDetail({ held: 0 }).length > 0);
  assert.ok(checkFarLeavesDetail({ to: -10 }).length > 0);
  assert.ok(checkFarLeavesDetail({ impostorPx: -1 }).length > 0);
  assert.ok(checkFarLeavesDetail({ leafPx: 0 }).length > 0);
  assert.ok(checkFarLeavesDetail({ leafMost: 0.5 }).length > 0);
  assert.ok(checkFarLeavesDetail({ mean: 0 }).length > 0);
  assert.ok(checkFarLeavesDetail({ mean: 5 }).length > 0);
  assert.ok(checkFarLeavesDetail({ mean: 1.5 }).length > 0);
  assert.ok(checkFarLeavesDetail({ mode: "bogus" as never }).length > 0);
  assert.ok(checkDetail({ ...DEFAULT_DETAIL, farMode: "leaves", farLeaves: { leafPx: -1 } }).length > 0);
});

test("downsampleRgbaArray, buildTwigPermutation, and computeVariantMeanTwigSizeSq handle edge cases", () => {
  // 4x4 x 2 layers: layer 0 solid (100, 200, 50, 255), layer 1 checkerboard (0 vs 200)
  const S = 4;
  const L = 2;
  const src = new Uint8Array(S * S * 4 * L);
  for (let i = 0; i < S * S; i++) {
    src.set([100, 200, 50, 255], i * 4);
    const v = ((i + Math.floor(i / S)) & 1) ? 200 : 0;
    src.set([v, v, v, 255], (S * S + i) * 4);
  }
  const mip1 = downsampleRgbaArray(src, S, L, 1);
  assert.equal(mip1.S, 2);
  assert.equal(mip1.L, 2);
  assert.equal(mip1.data[0], 100);
  assert.equal(mip1.data[1], 200);
  assert.equal(mip1.data[2], 50);
  assert.equal(mip1.data[2 * 2 * 4], 100, "checkerboard averages to 100");
  const mip0 = downsampleRgbaArray(src, S, L, 0);
  assert.equal(mip0.S, S);

  // Permutation must be a bijection within each variant slice.
  const varTwigs = new Float32Array([0, 7, 0, 0, 7, 0, 0, 1, 7, 5, 1, 2]);
  const perm = buildTwigPermutation(varTwigs, 12, 3);
  assert.deepEqual([...perm.subarray(0, 7)].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...perm.subarray(7, 12)].sort((a, b) => a - b), [7, 8, 9, 10, 11]);

  // Mean squared twig scale.
  const twigs = new Float32Array(12 * 20);
  for (let i = 0; i < 7; i++) twigs[i * 20 + 3] = 2.0;
  for (let i = 7; i < 12; i++) twigs[i * 20 + 3] = 0.5;
  const ms = computeVariantMeanTwigSizeSq(varTwigs, twigs, 3);
  assert.ok(Math.abs(ms[0] - 4.0) < 1e-6);
  assert.equal(ms[1], 0);
  assert.ok(Math.abs(ms[2] - 0.25) < 1e-6);
});

test("buildLeafTable extracts leaves deterministically, skips palms, and auto-calibrates growth", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
  const palm = ALL_SPECIES.find((s) => s.architecture === "palm")!;
  const species = [oak, spruce, palm];
  const usedSpecies = [0, 1, 2];

  const protos0 = buildTwigPrototypesLod(speciesToCambiumDna(oak).twigForm, 0, 3, { seed: 713 });
  const protos1 = buildTwigPrototypesLod(speciesToCambiumDna(spruce).twigForm, 0, 3, { seed: 744 });
  const max0 = Math.max(...protos0.map((p) => p.index.length));
  const max1 = Math.max(...protos1.map((p) => p.index.length));
  const totalVerts = (max0 + max1) * 3;
  const twigVerts = new Float32Array(totalVerts * 12);
  const pack = (list: typeof protos0, slot: number, base: number) => {
    for (let pv = 0; pv < 3; pv++) {
      const p = list[pv];
      const fallback = p.index[p.index.length - 1];
      for (let k = 0; k < slot; k++) {
        const vi = k < p.index.length ? p.index[k] : fallback;
        const vo = (base + pv * slot + k) * 12;
        twigVerts[vo] = p.position[vi * 3];
        twigVerts[vo + 1] = p.position[vi * 3 + 1];
        twigVerts[vo + 2] = p.position[vi * 3 + 2];
        twigVerts[vo + 3] = p.uv[vi * 2];
        twigVerts[vo + 4] = p.normal[vi * 3];
        twigVerts[vo + 5] = p.normal[vi * 3 + 1];
        twigVerts[vo + 6] = p.normal[vi * 3 + 2];
        twigVerts[vo + 7] = p.uv[vi * 2 + 1];
        twigVerts[vo + 8] = p.aLeafMeta[vi * 4];
        twigVerts[vo + 9] = p.aLeafMeta[vi * 4 + 1];
        twigVerts[vo + 10] = p.aLeafMeta[vi * 4 + 2];
        twigVerts[vo + 11] = p.aLeafMeta[vi * 4 + 3];
      }
    }
  };
  pack(protos0, max0, 0);
  pack(protos1, max1, max0 * 3);

  // Synthetic 64x64 leaf sheet (layer 0 dense disc ~55% fill, layer 1 sparse comb ~30% fill)
  const S = 64;
  const L = 2;
  const alb = new Uint8Array(S * S * 4 * L);
  const nrm = new Uint8Array(S * S * 4 * L);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const o0 = (y * S + x) * 4;
      const in0 = dx * dx + dy * dy < 0.18;
      alb.set([70, 120, 40, in0 ? 255 : 0], o0);
      nrm.set([128, 128, 180, 255], o0);

      const o1 = (S * S + y * S + x) * 4;
      const in1 = Math.abs(dx) < 0.36 && (y % 4) < 2;
      alb.set([45, 85, 35, in1 ? 255 : 0], o1);
      nrm.set([128, 128, 140, 255], o1);
    }
  }

  const input = {
    species,
    usedSpecies,
    twigVerts,
    speciesBucket: [0, 1, 0],
    leafLayerOfSpecies: [0, 1, 0],
    firstCorner: (si: number) => (si === 0 ? 0 : max0 * 3),
    cornersOf: (b: number) => (b === 0 ? max0 : max1),
    albedoData: alb,
    normalData: nrm,
    texSize: S,
    layers: L,
  };

  const t1 = buildLeafTable(input);
  const t2 = buildLeafTable(input);
  assert.deepEqual(t1.data, t2.data, "deterministic table output");
  assert.ok(t1.count > 0, "extracted leaves");
  assert.equal(t1.stride, LEAF_STRIDE_FLOATS);
  assert.ok(t1.info[0][1] > 0, "oak has leaves");
  assert.ok(t1.info[3][1] > 0, "spruce has leaves");
  assert.equal(t1.info[6][1], 0, "palm has zero leaves");
  assert.ok(t1.calibration[0][0] >= 1.15 && t1.calibration[0][0] <= 1.68, "oak peakGrow in valid range");
  assert.ok(t1.calibration[1][0] > t1.calibration[0][0], "sparse comb calibrates higher peakGrow than dense disc");
  assert.ok(t1.calibration[0][1] < t1.calibration[0][0], "farGrow tapers below peakGrow");
  assert.ok(t1.calibration[0][3] <= t1.calibration[0][0], "nearGrow <= peakGrow");
  assert.ok(t1.calibration[1][1] < t1.calibration[1][0], "conifer farGrow tapers below peakGrow");

  const neutral = buildLeafTable({ ...input, neutralColor: true });
  assert.equal(neutral.data[20], 1, "neutralColor stores white RGB");
  assert.equal(neutral.data[21], 1);
  assert.equal(neutral.data[22], 1);

  // Sub-grid splitting (`most` small) that would produce >255 leaves per prototype must
  // cap at MAX_LEAVES_PER_PROTO (255) while keeping positive finite area and valid offsets.
  const split = buildLeafTable({ ...input, most: 0.04 });
  assert.equal(split.info[0][1], MAX_LEAVES_PER_PROTO, "oak prototype capped at 255 leaves");
  assert.ok(Number.isFinite(split.info[0][3]) && split.info[0][3] > t1.info[0][3] * 0.5, "capped prototype retains positive finite leaf area");
  assert.ok(split.count <= 255 * 6, "total leaves bounded by per-prototype cap");
});

test("farMode: 'leaves' allocates zero buffers when off and compiles <= 8 storage buffers for Cambium real and painterly looks", async () => {
  for (const reversed of [true, false]) {
    for (const cfg of [
      { label: "cambium-real-air", look: "real" as const, growthModel: "cambium" as const, withAir: true },
      { label: "cambium-real-fog", look: "real" as const, growthModel: "cambium" as const, withAir: false },
      { label: "painterly-air", look: "painterly" as const, growthModel: "classic" as const, withAir: true },
      { label: "stylized-fog", look: "stylized" as const, growthModel: "classic" as const, withAir: false },
    ]) {
      const renderer = makeMockRenderer(reversed);
      const capturedComputes: THREE.Node[] = [];
      renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
        for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
      }) as unknown as THREE.WebGPURenderer["compute"];
      renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

      const atm = cfg.withAir ? createAtmosphere() : null;
      const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
      const spruce = ALL_SPECIES.find((s) => s.name === "Spruce")!;
      const palm = ALL_SPECIES.find((s) => s.architecture === "palm")!;
      const t = createTrees({
        trees: [
          { x: 0, y: 0, z: -20, species: 0 },
          { x: 18, y: 0, z: -90, species: 1 },
          { x: -16, y: 0, z: -110, species: 2 },
        ],
        species: [oak, spruce, palm],
        look: cfg.look,
        growthModel: cfg.growthModel,
        scans: false,
        world: atm ? { air: atm.air, sun: () => float(0.85), sun3d: () => float(0.85) } : undefined,
      });

      const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
      cam.position.set(0, 6, 10);
      cam.lookAt(0, 6, -80);
      cam.updateMatrixWorld();
      const scene = new THREE.Scene();
      if (!cfg.withAir) scene.fog = new THREE.Fog(0xb9cfe0, 100, 700);
      scene.add(t.object);

      // Default mode ("hybrid"): zero far-leaves overlay mesh allocated.
      t.update(renderer, cam, 1.0);
      assert.equal(await t.farLeavesStats(), null, `${cfg.label}: null stats when farMode !== leaves`);
      assert.equal(
        t.object.children.some((c) => c.name.startsWith("trees-far-leaves-")),
        false,
        `${cfg.label}: no far-leaves mesh allocated when off`,
      );

      // Enable farMode = "leaves".
      capturedComputes.length = 0;
      t.detail.farMode = "leaves";
      t.detail.farLeaves = { band: [30, 60], mode: "auto", leafPx: 0.25, mean: 1, fastPlace: true };
      t.update(renderer, cam, 1.1);

      const overlay = t.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh | undefined;
      assert.ok(overlay, `${cfg.label}(rev=${reversed}): far-leaves overlay mesh created`);
      assert.equal(overlay.visible, true, `${cfg.label}: overlay visible on main pass`);

      // Non-Cambium hides far dabs (`trees-dabs-2`) while keeping palm fronds (`trees-fronds-2`) visible.
      if (cfg.growthModel !== "cambium") {
        const dabs2 = t.object.children.find((c) => c.name === "trees-dabs-2");
        const fronds2 = t.object.children.find((c) => c.name === "trees-fronds-2");
        if (dabs2) assert.equal(dabs2.visible, false, `${cfg.label}: far dabs hidden when leaves active`);
        if (fronds2) assert.equal(fronds2.visible, true, `${cfg.label}: palm fronds stay visible`);
      }

      // Every compute shader (including `farLeaves` `place`) must obey WebGPU's 8-storage-buffer limit.
      for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
        const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
          compute: THREE.Node;
          computeShader: string;
          build(): void;
        };
        b.compute = comp;
        b.build();
        const stor = (b.computeShader.match(/var<storage/g) || []).length;
        assert.ok(stor <= 8, `${cfg.label}(rev=${reversed}) compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
      }

      // Overlay render shader must compile cleanly within storage buffer limits.
      const ob = new THREE.WGSLNodeBuilder(overlay, renderer) as unknown as {
        scene: THREE.Scene;
        camera: THREE.Camera;
        material: THREE.Material;
        context: Record<string, unknown>;
        vertexShader: string;
        fragmentShader: string;
        build(): void;
      };
      ob.scene = scene;
      ob.camera = cam;
      ob.material = overlay.material as THREE.Material;
      ob.context.material = overlay.material;
      ob.build();
      assert.ok((ob.vertexShader.match(/var<storage/g) || []).length <= 8);
      assert.ok((ob.fragmentShader.match(/var<storage/g) || []).length <= 8);

      // Shadow pass and auxiliary pass (mirror) must hide the overlay mesh.
      t.setShadowPass(true, cam.position);
      assert.equal(overlay.visible, false, `${cfg.label}: setShadowPass(true) hides overlay`);
      t.update(renderer, cam, 1.1, true);
      assert.equal(overlay.visible, false, `${cfg.label}: shadow update keeps overlay hidden`);
      t.setShadowPass(false);
      t.update(renderer, cam, 1.15, true);
      assert.equal(overlay.visible, false, `${cfg.label}: auxiliary/mirror update keeps overlay hidden`);

      // Main pass restores visibility; switching back to hybrid hides it.
      t.update(renderer, cam, 1.2, false);
      assert.equal(overlay.visible, true, `${cfg.label}: main pass restores overlay`);
      t.detail.farMode = "hybrid";
      t.update(renderer, cam, 1.25, false);
      assert.equal(overlay.visible, false, `${cfg.label}: switching off leaves hides overlay`);

      // Leafless winter day and show.leaves = false keep overlay safely hidden.
      t.detail.farMode = "leaves";
      t.show.leaves = false;
      t.update(renderer, cam, 1.3, false);
      assert.equal(overlay.visible, false, `${cfg.label}: show.leaves=false hides overlay`);
      t.show.leaves = true;

      // setTrees([]) hides the overlay immediately without waiting for update().
      t.update(renderer, cam, 1.35, false);
      assert.equal(overlay.visible, true, `${cfg.label}: visible before setTrees([])`);
      t.setTrees([]);
      assert.equal(overlay.visible, false, `${cfg.label}: setTrees([]) hides overlay immediately`);

      t.dispose();
      atm?.dispose();
    }
  }
});

test("farMode: 'leaves' resizes immediately after hidden -> resized -> visible and bounds non-Cambium memory", async () => {
  let curW = 1280;
  let curH = 720;
  const renderer = makeMockRenderer(true);
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(curW, curH);
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const shrub = ALL_SPECIES.find((s) => s.name === "Shrub")!;
  const t = createTrees({
    trees: [
      { x: 0, y: 0, z: -80, species: 0 },
      { x: 10, y: 0, z: -90, species: 1 },
    ],
    capacity: 35000,
    species: [oak, shrub],
    look: "painterly",
    growthModel: "classic",
    scans: false,
  });

  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 20000);
  cam.position.set(0, 6, 10);
  cam.lookAt(0, 4, -85);
  cam.updateMatrixWorld();

  t.detail.farMode = "leaves";
  t.detail.twigReach = 0.5;
  t.detail.farLeaves = { band: [5, 30], to: 450, impostorPx: 0, mode: "32bit" };
  t.update(renderer, cam, 1.0);

  const s1 = await t.farLeavesStats();
  assert.ok(s1, "stats available");
  assert.equal(s1.width, 1280);
  assert.equal(s1.height, 720);
  assert.equal(s1.totalTiles, Math.ceil(1280 / 32) * Math.ceil(720 / 32));
  assert.equal(s1.activeTiles, 0);
  assert.ok(s1.maxTwigs <= 350_000, `non-Cambium maxTwigs (${s1.maxTwigs}) bounded <= 350k even for 35k capacity`);

  // Simulate onBeforeRender observing the initial 1280x720 size, then hiding, resizing, and showing again.
  const overlay = t.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh;
  const fakeRenderer = { getRenderTarget: () => null, getDrawingBufferSize: (v: THREE.Vector2) => v.set(curW, curH) };
  overlay.onBeforeRender(fakeRenderer as never, null as never, cam, null as never, null as never, null as never);

  // Hide while resizing to 800x600.
  t.detail.farMode = "hybrid";
  t.update(renderer, cam, 1.1);
  curW = 800;
  curH = 600;

  // Re-enable: frame 0 MUST immediately resize to 800x600 (not stale 1280x720!).
  t.detail.farMode = "leaves";
  t.update(renderer, cam, 1.2);
  const s2 = await t.farLeavesStats();
  assert.ok(s2);
  assert.equal(s2.width, 800, "immediately resized width on frame 0 after hidden->resized->visible");
  assert.equal(s2.height, 600, "immediately resized height on frame 0 after hidden->resized->visible");
  assert.equal(s2.totalTiles, Math.ceil(800 / 32) * Math.ceil(600 / 32));

  // Odd/prime and >4K viewport dimensions clamp cleanly and keep tile-grid bounds valid (`<= 8160` 32×32 tiles).
  curW = 1001;
  curH = 777;
  t.detail.farLeaves = { ...t.detail.farLeaves, mean: 2 };
  t.update(renderer, cam, 1.3);
  const sOdd = await t.farLeavesStats();
  assert.ok(sOdd);
  assert.equal(sOdd.width, 1001);
  assert.equal(sOdd.height, 777);
  assert.equal(sOdd.totalTiles, Math.ceil(1001 / 32) * Math.ceil(777 / 32));

  curW = 4096;
  curH = 2304;
  t.update(renderer, cam, 1.4);
  const s4k = await t.farLeavesStats();
  assert.ok(s4k);
  assert.ok(s4k.width <= 3840 && s4k.height <= 2160, "clamps >4K to <= 3840x2160");
  assert.ok(s4k.totalTiles <= 65_535, "active 32×32 tile light workgroups fit 1D WebGPU limit");

  t.dispose();
});

test("farMode: 'leaves' optional grade hook compiles with zero overhead when unused and swaps cleanly", () => {
  const compileFrag = (mesh: THREE.Mesh, renderer: THREE.WebGPURenderer, scene: THREE.Scene, cam: THREE.Camera) => {
    const ob = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      fragmentShader: string;
      build(): void;
    };
    ob.scene = scene;
    ob.camera = cam;
    ob.material = mesh.material as THREE.Material;
    ob.context.material = mesh.material;
    ob.build();
    assert.ok((ob.vertexShader.match(/var<storage/g) || []).length <= 8);
    assert.ok((ob.fragmentShader.match(/var<storage/g) || []).length <= 8);
    return ob.fragmentShader;
  };

  for (const withAir of [true, false]) {
    const renderer = makeMockRenderer(true);
    renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
    renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
    const atm = withAir ? createAtmosphere() : null;
    const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    cam.position.set(0, 6, 10);
    cam.lookAt(0, 6, -80);
    cam.updateMatrixWorld();
    const scene = new THREE.Scene();

    const t = createTrees({
      trees: [{ x: 0, y: 0, z: -80, species: 0 }],
      species: [oak],
      look: "painterly",
      growthModel: "classic",
      scans: false,
      world: atm ? { air: atm.air } : undefined,
    });
    scene.add(t.object);
    t.detail.farMode = "leaves";
    t.update(renderer, cam, 1.0);
    const overlay = t.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh;
    const baseMat = overlay.material;
    const baseFrag = compileFrag(overlay, renderer, scene, cam);

    // Calling setFarLeavesGrade(null) when already null must be a no-op (no material rebuild).
    assert.ok(!baseFrag.includes("1.15") && !baseFrag.includes("0.72"), `withAir=${withAir}: ungraded shader has no grade ops`);
    t.setFarLeavesGrade(null);
    assert.equal(overlay.material, baseMat, "no-op null grade does not rebuild material");

    // Installing a post-shade colour grade swaps the overlay material cleanly and changes fragment shader.
    t.setFarLeavesGrade((col, at) => col.mul(vec3(1.15, 1.05, 0.72)).add(at.mul(0)));
    assert.notEqual(overlay.material, baseMat, "setFarLeavesGrade replaces overlay material");
    const gradedFrag = compileFrag(overlay, renderer, scene, cam);
    assert.ok(gradedFrag.includes("1.15") || gradedFrag.includes("0.72"), `withAir=${withAir}: graded WGSL applies host hook`);

    // Clearing the grade restores the zero-overhead ungraded resolve shader.
    t.setFarLeavesGrade(null);
    const restoredFrag = compileFrag(overlay, renderer, scene, cam);
    assert.ok(!restoredFrag.includes("0.72"), `withAir=${withAir}: cleared grade removes host hook`);

    t.dispose();
    // Calling setFarLeavesGrade after dispose is a safe no-op.
    t.setFarLeavesGrade((col) => col);
    t.setFarLeavesGrade(null);
    atm?.dispose();
  }

  // Also test world.gradeFarLeaves passed at creation time (applied lazily on first activation).
  const renderer = makeMockRenderer(true);
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  cam.position.set(0, 6, 10);
  cam.lookAt(0, 6, -80);
  cam.updateMatrixWorld();
  const scene = new THREE.Scene();
  const t2 = createTrees({
    trees: [{ x: 0, y: 0, z: -80, species: 0 }],
    species: [oak],
    look: "painterly",
    growthModel: "classic",
    scans: false,
    world: { gradeFarLeaves: (col) => col.mul(vec3(1.23, 1.0, 0.61)) },
  });
  scene.add(t2.object);
  // Zero overlay allocated before farMode = "leaves".
  t2.update(renderer, cam, 1.0);
  assert.equal(t2.object.children.some((c) => c.name.startsWith("trees-far-leaves-")), false);
  t2.detail.farMode = "leaves";
  t2.update(renderer, cam, 1.1);
  const ov2 = t2.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh;
  const frag2 = compileFrag(ov2, renderer, scene, cam);
  assert.ok(frag2.includes("1.23") && frag2.includes("0.61"), "world.gradeFarLeaves wired lazily on activation");
  t2.dispose();
});

test("Cambium woodMaterial (t > 0) far-trunk continuity compiles within storage limits without altering near wood", () => {
  for (const midBark of [true, false]) {
    const renderer = makeMockRenderer(true);
    renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
    renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
    const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    cam.position.set(0, 6, 200);
    cam.lookAt(0, 6, 0);
    cam.updateMatrixWorld();
    const scene = new THREE.Scene();

    const t = createTrees({
      trees: [{ x: 0, y: 0, z: 0, species: 0 }],
      species: [birch],
      look: "real",
      growthModel: "cambium",
      midBark,
      scans: false,
    });
    scene.add(t.object);
    const woodMeshes: THREE.Mesh[] = [];
    t.object.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.name.startsWith("trees-wood-") || o.name.startsWith("trees-strokes-"))) {
        woodMeshes.push(o);
      }
    });
    assert.ok(woodMeshes.length > 0, "has wood/stroke meshes");
    for (const mesh of woodMeshes) {
      const ob = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
        scene: THREE.Scene;
        camera: THREE.Camera;
        material: THREE.Material;
        context: Record<string, unknown>;
        vertexShader: string;
        fragmentShader: string;
        build(): void;
      };
      ob.scene = scene;
      ob.camera = cam;
      ob.material = mesh.material as THREE.Material;
      ob.context.material = mesh.material;
      ob.build();
      assert.ok((ob.vertexShader.match(/var<storage/g) || []).length <= 8, `${mesh.name} vertex storage <= 8`);
      assert.ok((ob.fragmentShader.match(/var<storage/g) || []).length <= 8, `${mesh.name} fragment storage <= 8`);
      if (mesh.name === "trees-strokes-2") {
        assert.ok(ob.vertexShader.includes("2.8"), "Cambium far strokes include far-trunk continuity floor");
      }
    }
    t.dispose();
  }

  // Non-Cambium painterly courses must NOT apply Cambium far-trunk stroke widening (`trees-strokes-2`).
  {
    const renderer = makeMockRenderer(true);
    renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
    renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
    const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
    const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
    cam.position.set(0, 6, 200);
    cam.lookAt(0, 6, 0);
    cam.updateMatrixWorld();
    const scene = new THREE.Scene();
    const t = createTrees({
      trees: [{ x: 0, y: 0, z: 0, species: 0 }],
      species: [oak],
      look: "painterly",
      growthModel: "classic",
      scans: false,
    });
    scene.add(t.object);
    const strokes2 = t.object.children.find((o) => o.name === "trees-strokes-2") as THREE.Mesh | undefined;
    assert.ok(strokes2, "non-Cambium has trees-strokes-2");
    const ob = new THREE.WGSLNodeBuilder(strokes2, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      fragmentShader: string;
      build(): void;
    };
    ob.scene = scene;
    ob.camera = cam;
    ob.material = strokes2.material as THREE.Material;
    ob.context.material = strokes2.material;
    ob.build();
    assert.ok(!ob.vertexShader.includes("2.8"), "non-Cambium trees-strokes-2 does not widen trunk strokes");
    t.dispose();
  }
});

test("farMode: 'leaves' handles empty forests cleanly", async () => {
  const renderer = makeMockRenderer(true);
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  const t = createTrees({
    trees: [],
    species: [ALL_SPECIES[0]],
    look: "real",
    growthModel: "cambium",
    scans: false,
  });
  t.detail.farMode = "leaves";
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  t.update(renderer, cam, 1.0);
  assert.equal(await t.farLeavesStats(), null);
  t.dispose();
});

test("packClumpFarTwigsVariant matches packTwigAssets on quantized and fallback volumes", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const grown = growTree(oak, { height: 14, crownRadius: 5, crownBase: 4, trunkRadius: 0.28 }, 42);
  const rig = buildTreeBoneRig(grown, { maxBones: 24 });
  const vol = bakeLight(grown, { lai: 4.5 });
  const ref = packTwigAssets([grown], [{ species: 0, size: grown.size, seed: 42 }], [rig], { volumes: [vol], buckets: [0] });

  // Direct LightVolume path (unquantized floats).
  const direct = packClumpFarTwigsVariant(grown, rig, vol, 0);
  assert.equal(direct.length, ref.twigs.length);
  let maxDiffDirect = 0;
  for (let i = 0; i < direct.length; i++) maxDiffDirect = Math.max(maxDiffDirect, Math.abs(direct[i] - ref.twigs[i]));
  assert.ok(maxDiffDirect < 0.002, `direct pack diff ${maxDiffDirect} >= 0.002`);

  // Quantized sigmaQ/skyQ path (matches cooked pack path with zeroed vol.sky).
  const sigmaQ = Uint8Array.from(vol.sigma, (s) => Math.round(Math.sqrt(Math.min(1, Math.max(0, s / SIGMA_MAX))) * 255));
  const skyQ = Uint8Array.from(vol.sky, (k) => Math.round(Math.min(1, Math.max(0, k)) * 255));
  const qVol = { ...vol, sky: new Float32Array(0) };
  setQuantizedLight(qVol, sigmaQ, skyQ);
  const packed = packClumpFarTwigsAll([grown], [{ species: 0 }], [rig], [qVol], [0]);
  assert.equal(packed.twigs.length, ref.twigs.length);
  let maxDiffQ = 0;
  for (let i = 0; i < packed.twigs.length; i++) maxDiffQ = Math.max(maxDiffQ, Math.abs(packed.twigs[i] - ref.twigs[i]));
  assert.ok(maxDiffQ < 0.015, `quantized pack diff ${maxDiffQ} >= 0.015`);

  // Fallback when vol.sky was zeroed without quantized bytes.
  const bareVol = { ...vol, sky: new Float32Array(0) };
  const fallback = packClumpFarTwigsVariant(grown, rig, bareVol, 0);
  assert.equal(fallback.length, ref.twigs.length);
  let maxDiffFb = 0;
  for (let i = 0; i < fallback.length; i++) maxDiffFb = Math.max(maxDiffFb, Math.abs(fallback[i] - ref.twigs[i]));
  assert.ok(maxDiffFb < 0.002, `zero-sky fallback diff ${maxDiffFb} >= 0.002`);
});

test("farMode: 'leaves' reuses overlay mesh/material across resizes, ignores tiny inset targets, and works with createTreesAsync", async () => {
  let curW = 1920;
  let curH = 1080;
  const renderer = makeMockRenderer(true);
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(curW, curH);
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const t = await createTreesAsync(
    {
      trees: [{ x: 0, y: 0, z: -90, species: 0 }],
      species: [oak],
      look: "painterly",
      growthModel: "classic",
      farMode: "leaves",
      scans: false,
    },
    { workers: false, cache: false },
  );
  assert.equal(t.detail.farMode, "leaves", "options.farMode initializes detail.farMode");

  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 20000);
  cam.position.set(0, 6, 10);
  cam.lookAt(0, 4, -90);
  cam.updateMatrixWorld();

  t.update(renderer, cam, 1.0);
  const overlay1 = t.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh;
  assert.ok(overlay1, "overlay created");
  const mat1 = overlay1.material;

  // Resize viewport: mesh and material MUST be reused in place (no render pipeline recompile).
  curW = 1280;
  curH = 720;
  t.update(renderer, cam, 1.1);
  const overlay2 = t.object.children.find((c) => c.name.startsWith("trees-far-leaves-")) as THREE.Mesh;
  assert.equal(overlay2, overlay1, "same overlay mesh reused across resize");
  assert.equal(overlay2.material, mat1, "same resolve material reused across resize");
  const sResized = await t.farLeavesStats();
  assert.equal(sResized?.width, 1280);
  assert.equal(sResized?.height, 720);

  // Simulate onBeforeRender on a tiny auxiliary inset RT (112x69): MUST be ignored.
  const insetRenderer = { getRenderTarget: () => ({ width: 112, height: 69 }), getDrawingBufferSize: (v: THREE.Vector2) => v.set(curW, curH) };
  overlay1.onBeforeRender(insetRenderer as never, null as never, cam, null as never, null as never, null as never);
  t.update(renderer, cam, 1.2);
  const sAfterInset = await t.farLeavesStats();
  assert.equal(sAfterInset?.width, 1280, "tiny inset RT ignored");
  assert.equal(sAfterInset?.height, 720, "tiny inset RT ignored");

  // Simulate onBeforeRender on a TAA scaled main RT (~67%): MUST be adopted.
  const taaRenderer = { getRenderTarget: () => ({ width: 858, height: 482 }), getDrawingBufferSize: (v: THREE.Vector2) => v.set(curW, curH) };
  overlay1.onBeforeRender(taaRenderer as never, null as never, cam, null as never, null as never, null as never);
  t.update(renderer, cam, 1.3);
  const sTaa = await t.farLeavesStats();
  assert.equal(sTaa?.width, 858, "TAA scaled RT adopted");
  assert.equal(sTaa?.height, 482, "TAA scaled RT adopted");

  t.dispose();
});

test("farMode: 'leaves' keeps dabs visible during initial async compile and switches mean/mode seamlessly in single-pass batch", async () => {
  type Deferred = { label: string; entry: string; resolve: (p: unknown) => void };
  const pending: Deferred[] = [];
  const dispatches: string[] = [];
  let submits = 0;
  const backendMap = new WeakMap<object, Record<string, unknown>>();
  const getRec = (k: object) => {
    let r = backendMap.get(k);
    if (!r) { r = {}; backendMap.set(k, r); }
    return r;
  };
  const fakeDev = {
    features: new Set(["atomic-vec2u-min-max"]),
    limits: { maxStorageBufferBindingSize: 134_217_728 },
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    createShaderModule: (d: { label?: string; code: string }) => {
      // Single-entry modules (`far-leaves-prep`, `far-leaves-tile-compact`) must stay <= 8 storage buffers;
      // multi-entry modules (`far-leaves-64`/`32`) are validated per-bind-group below.
      if (d.label === "far-leaves-prep" || d.label === "far-leaves-tile-compact") {
        const storageCount = (d.code.match(/var<storage\b/g) ?? []).length;
        assert.ok(storageCount <= 8, `${d.label} uses ${storageCount} storage buffers (> 8)`);
      }
      return { label: d.label ?? "mod", code: d.code };
    },
    createComputePipelineAsync: (d: { compute: { module: { label: string }; entryPoint: string } }) =>
      new Promise((resolve) => {
        pending.push({
          label: d.compute.module.label,
          entry: d.compute.entryPoint,
          resolve: () => resolve({ label: `${d.compute.module.label}:${d.compute.entryPoint}`, getBindGroupLayout: () => ({}) }),
        });
      }),
    createBuffer: (d: { label?: string; size: number }) => ({ label: d.label ?? "buf", size: d.size, destroy: () => {} }),
    createBindGroup: (d: { layout: unknown; entries: unknown[] }) => {
      // Binding 0 is the uniform buffer; remaining entries are storage buffers (WebGPU limit <= 8).
      assert.ok(d.entries.length - 1 <= 8, `bind group uses ${d.entries.length - 1} storage buffers (> 8)`);
      return { layout: d.layout, entries: d.entries };
    },
    createCommandEncoder: () => ({
      beginComputePass: () => ({
        setPipeline: (p: { label?: string }) => dispatches.push(p?.label ?? "p"),
        setBindGroup: () => {},
        dispatchWorkgroups: () => {},
        dispatchWorkgroupsIndirect: () => {},
        end: () => {},
      }),
      copyBufferToBuffer: () => {},
      finish: () => ({}),
    }),
    queue: {
      writeBuffer: () => {},
      submit: () => { submits++; },
    },
  };

  const renderer = makeMockRenderer(true);
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  (renderer as unknown as { backend: unknown }).backend = {
    device: fakeDev,
    get: getRec,
    createStorageAttribute: (a: object) => { getRec(a).buffer = fakeDev.createBuffer({ label: "stor", size: 64 }); },
    createIndirectStorageAttribute: (a: object) => { getRec(a).buffer = fakeDev.createBuffer({ label: "ind", size: 64 }); },
    destroyAttribute: (a: object) => { backendMap.delete(a); },
  };
  (renderer as unknown as { getArrayBufferAsync: () => Promise<ArrayBuffer> }).getArrayBufferAsync = async () => new Uint32Array(12).buffer;
  renderer.compute = ((nodes: unknown) => {
    const list = Array.isArray(nodes) ? nodes : [nodes];
    const rec = getRec(nodes as object);
    rec.passEncoderGPU = {
      setPipeline: (p: { label?: string }) => dispatches.push(p?.label ?? "p"),
      setBindGroup: () => {},
      dispatchWorkgroups: () => {},
      dispatchWorkgroupsIndirect: () => {},
    };
    for (const n of list) {
      const cn = n as { getUpdateBeforeType?: (f: { compute: unknown }) => string; getUpdateAfterType?: (f: { compute: unknown }) => string; updateBefore?: () => void; updateAfter?: () => void };
      if (cn.getUpdateBeforeType?.({ compute: cn }) !== THREE.NodeUpdateType.NONE) cn.updateBefore?.();
      if (cn.getUpdateAfterType?.({ compute: cn }) !== THREE.NodeUpdateType.NONE) cn.updateAfter?.();
    }
    delete rec.passEncoderGPU;
  }) as unknown as THREE.WebGPURenderer["compute"];

  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const t = createTrees({
    trees: [{ x: 0, y: 0, z: -90, species: 0 }],
    species: [oak],
    look: "painterly",
    growthModel: "classic",
    farMode: "leaves",
    scans: false,
  });
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 20000);
  cam.position.set(0, 6, 10);
  cam.lookAt(0, 4, -90);
  cam.updateMatrixWorld();

  // Frame 1: pipelines still compiling -> dabs MUST remain visible and screen stays 1x1.
  t.update(renderer, cam, 1.0);
  const dabs = t.object.children.find((c) => c.name === "trees-dabs-2");
  assert.equal(dabs?.visible, true, "dabs stay visible while initial pipelines compile");
  assert.equal((await t.farLeavesStats())?.width, 1, "stays 1x1 during initial async compile");

  // Resolve initial pipelines (prep, tile-compact, 64bit mean=1).
  while (pending.length) pending.shift()!.resolve(null);
  await Promise.resolve();
  await Promise.resolve();

  // Frame 2: single-pass batch executes all far-leaves passes with ZERO extra queue.submit calls.
  dispatches.length = 0;
  submits = 0;
  t.update(renderer, cam, 1.1);
  assert.equal(dabs?.visible, false, "dabs hide once far-leaves pipelines are ready");
  assert.equal(submits, 0, "zero extra queue.submit() calls when batched into host compute pass");
  assert.ok(dispatches.includes("far-leaves-prep:main"), "treePrep ran in-batch");
  assert.ok(dispatches.includes("far-leaves-64:main"), "64bit raster ran in-batch");
  assert.ok(dispatches.includes("far-leaves-64:light"), "64bit light ran in-batch");
  assert.equal((await t.farLeavesStats())?.width, 1280);

  // Switch mean 1 -> 2 while mean=2 compiles: MUST keep rendering live (not freeze stale frame).
  t.detail.farLeaves.mean = 2;
  dispatches.length = 0;
  t.update(renderer, cam, 1.2);
  assert.equal(dabs?.visible, false, "dabs stay hidden during seamless mean switch");
  assert.ok(dispatches.includes("far-leaves-64:main"), "still renders live with mean=1 while mean=2 compiles");

  // Switch mode 64bit -> 32bit while 32bit compiles: MUST keep rendering 64bit seamlessly (no vanishing trees).
  t.detail.farLeaves.mode = "32bit";
  dispatches.length = 0;
  t.update(renderer, cam, 1.3);
  assert.equal(dabs?.visible, false, "dabs stay hidden while 64bit continues rendering seamlessly");
  assert.ok(dispatches.includes("far-leaves-64:main"), "continues rendering 64bit while 32bit compiles");
  assert.equal((await t.farLeavesStats())?.mode, "64bit");

  // Resolve 32bit pipelines -> swaps cleanly to 32bit on next frame.
  while (pending.length) pending.shift()!.resolve(null);
  await Promise.resolve();
  await Promise.resolve();
  dispatches.length = 0;
  t.update(renderer, cam, 1.4);
  assert.ok(dispatches.includes("far-leaves-32:mainDepth"), "swapped cleanly to 32bit depth pass");
  assert.ok(dispatches.includes("far-leaves-32:mainWho"), "swapped cleanly to 32bit who pass");
  assert.equal((await t.farLeavesStats())?.mode, "32bit");

  t.dispose();
});
