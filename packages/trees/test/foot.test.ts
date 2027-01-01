// Verifies plain-number trunk/clump foot geometry (`footOf`, `TreeFoot`) and exact GPU wood
// mesh agreement across all 59 species at 3 sizes + multi-stem clumps, stored `foot` invariance,
// `0.0213 m` golf-ball ground contact at 24 angles round each stem, binary round-trips,
// `speciesFootFacts`, `stump` backward compatibility, WGSL compilation, and 40,000-tree speed.
//
//   node --experimental-strip-types --test test/foot.test.ts

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  ALL_SPECIES,
  TREE_FOOT_VERSION,
  type TreeFoot,
  type TreeInstance,
  allSpeciesFootFacts,
  createTrees,
  evalFootSignedDistance,
  evalStemSurfaceAndNormal,
  extractNearWoodTrianglesCpu,
  footOf,
  formOf,
  packFeet,
  packFoot,
  speciesFootFacts,
  unpackFeet,
  unpackFoot,
} from "../src/index.ts";

const BALL_R = 0.0213;
const TOL_M = 0.005;

function distPointToTriangle(
  p: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.hypot(apx, apy, apz);
  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.hypot(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(apx - abx * v, apy - aby * v, apz - abz * v);
  }
  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.hypot(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(apx - acx * w, apy - acy * w, apz - acz * w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return Math.hypot(bpx - (c[0] - b[0]) * w, bpy - (c[1] - b[1]) * w, bpz - (c[2] - b[2]) * w);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return Math.hypot(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w);
}

function singleStemFootSdf(stem: TreeFoot["stems"][number], raileB: number | undefined, treePos: readonly [number, number, number], p: readonly [number, number, number]): number {
  return evalFootSignedDistance({ version: 1, raileB, stems: [stem] }, treePos, p);
}

function findMultiStemSeed(sp: (typeof ALL_SPECIES)[number]): number | null {
  for (let s = 1; s <= 4000; s++) {
    const f = formOf(sp, s);
    if (f.clump || (f.stems > 1 && f.fork < 0.2)) return s;
  }
  return null;
}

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

test("all 59 species x 3 sizes + clumps: drawn wood matches TreeFoot within <= 5 mm everywhere below 1.4 m & 24-angle 0.0213 m ball test", () => {
  const scales = [0.55, 1.0, 1.35] as const;
  const instances: TreeInstance[] = [];
  const labels: string[] = [];

  ALL_SPECIES.forEach((sp, spIdx) => {
    const facts = speciesFootFacts(sp);
    scales.forEach((sc, si) => {
      const idx = instances.length;
      instances.push({
        x: (idx % 20) * 35,
        y: 0,
        z: Math.floor(idx / 20) * 35,
        species: spIdx,
        height: sp.height * sc,
        crownRadius: sp.crownRadius * sc,
        crownBase: sp.crownBase * sc,
        trunkRadius: sp.trunkRadius * sc,
        seed: 100 + spIdx * 31 + si * 7,
        yaw: ((spIdx * 0.7 + si * 1.1) % (Math.PI * 2)),
      });
      labels.push(`${sp.name} (${sc}x)`);
    });

    if (facts.clumpShare > 0) {
      const mSeed = findMultiStemSeed(sp);
      if (mSeed !== null) {
        const idx = instances.length;
        instances.push({
          x: (idx % 20) * 35,
          y: 0,
          z: Math.floor(idx / 20) * 35,
          species: spIdx,
          seed: mSeed,
          yaw: 0.9,
        });
        labels.push(`${sp.name} (clump seed=${mSeed})`);
      }
    }
  });

  const trees = createTrees({
    trees: instances,
    species: ALL_SPECIES,
    variants: { shapes: 2, seeds: 2, lean: 3, mirror: true, stands: false },
    ownRoots: false,
    scans: false,
  });

  let worstVertexErrMm = 0;
  let worstBallErrMm = 0;
  let totalBallChecks = 0;

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const label = labels[i];
    const foot = trees.feet[i];
    const treePos: readonly [number, number, number] = [inst.x, inst.y, inst.z];
    const mesh = extractNearWoodTrianglesCpu(trees, i);
    const triCount = mesh.stemIndices.length;
    assert.ok(triCount > 0, `${label}: no near-wood triangles`);

    const lowStemTris: {
      s: number;
      a: [number, number, number];
      b: [number, number, number];
      c: [number, number, number];
    }[] = [];

    for (let t = 0; t < triCount; t++) {
      const s = mesh.stemIndices[t];
      if (s < 0) continue;
      const po = t * 9;
      const a: [number, number, number] = [mesh.positions[po], mesh.positions[po + 1], mesh.positions[po + 2]];
      const b: [number, number, number] = [mesh.positions[po + 3], mesh.positions[po + 4], mesh.positions[po + 5]];
      const c: [number, number, number] = [mesh.positions[po + 6], mesh.positions[po + 7], mesh.positions[po + 8]];
      const hA = a[1] - inst.y;
      const hB = b[1] - inst.y;
      const hC = c[1] - inst.y;
      const stem = foot.stems[s];

      if (Math.min(hA, hB, hC) <= 0.45 && Math.max(hA, hB, hC) >= -0.3) {
        lowStemTris.push({ s, a, b, c });
      }

      const minFw = Math.min(mesh.footWeights[t * 3], mesh.footWeights[t * 3 + 1], mesh.footWeights[t * 3 + 2]);
      if (minFw >= 0.99 && Math.min(hA, hB, hC) >= 0.001 && Math.max(hA, hB, hC) <= stem.top - 0.002) {
        const cent: [number, number, number] = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
        const dA = Math.abs(singleStemFootSdf(stem, foot.raileB, treePos, a));
        const dB = Math.abs(singleStemFootSdf(stem, foot.raileB, treePos, b));
        const dC = Math.abs(singleStemFootSdf(stem, foot.raileB, treePos, c));
        const dM = Math.abs(singleStemFootSdf(stem, foot.raileB, treePos, cent));
        const maxD = Math.max(dA, dB, dC, dM);
        worstVertexErrMm = Math.max(worstVertexErrMm, maxD * 1000);
        assert.ok(
          maxD <= TOL_M,
          `${label} stem ${s} at h=${((hA + hB + hC) / 3).toFixed(3)}m: surface deviation ${(maxD * 1000).toFixed(2)} mm > 5.0 mm`,
        );

        const sdfUnion = evalFootSignedDistance(foot, treePos, cent);
        if (sdfUnion >= -TOL_M) {
          assert.ok(
            Math.abs(sdfUnion) <= TOL_M,
            `${label} stem ${s}: exterior union SDF deviation ${(Math.abs(sdfUnion) * 1000).toFixed(2)} mm > 5.0 mm`,
          );
        }
      }
    }

    assert.ok(lowStemTris.length >= foot.stems.length * 40, `${label}: too few ground stem triangles (${lowStemTris.length})`);

    // 24-angle 0.0213 m sphere clearance test round each stem at ground level (h = 0.0213 m).
    const hTest = Math.min(BALL_R, 0.25 * foot.stems[0].top);
    let treeBallChecks = 0;
    for (let s = 0; s < foot.stems.length; s++) {
      const stem = foot.stems[s];
      for (let k = 0; k < 24; k++) {
        const theta = (k / 24) * Math.PI * 2;
        const { position, normal } = evalStemSurfaceAndNormal(stem, foot.raileB, treePos, hTest, theta);
        const bc: [number, number, number] = [
          position[0] + normal[0] * BALL_R,
          position[1] + normal[1] * BALL_R,
          position[2] + normal[2] * BALL_R,
        ];
        // Skip interior directions buried inside an overlapping neighboring stem of the same clump/shrub.
        const unionDist = evalFootSignedDistance(foot, treePos, bc);
        if (unionDist < BALL_R - 2e-4) continue;

        let minDrawn = Infinity;
        for (let lt = 0; lt < lowStemTris.length; lt++) {
          const tri = lowStemTris[lt];
          const d = distPointToTriangle(bc, tri.a, tri.b, tri.c);
          if (d < minDrawn) minDrawn = d;
        }
        const err = Math.abs(minDrawn - BALL_R);
        worstBallErrMm = Math.max(worstBallErrMm, err * 1000);
        assert.ok(
          err <= TOL_M,
          `${label} stem ${s} ang=${((theta * 180) / Math.PI).toFixed(0)}deg: 0.0213m ball delta ${(err * 1000).toFixed(2)} mm > 5.0 mm (minDrawn=${minDrawn.toFixed(4)})`,
        );
        treeBallChecks++;
        totalBallChecks++;
      }
    }
    assert.ok(treeBallChecks >= 16, `${label}: too few unobstructed 24-angle ground ball checks (${treeBallChecks})`);
  }

  trees.dispose();
  console.log(
    `foot.test: checked ${instances.length} trees (59 species x 3 sizes + clumps), ${totalBallChecks} 0.0213m ground ball placements; worst surface error ${worstVertexErrMm.toFixed(2)} mm, worst ball delta ${worstBallErrMm.toFixed(2)} mm`,
  );
});

test("stored TreeFoot and custom editor feet (TreeInstance.foot & packed TreesOptions.feet) draw identically regardless of generator seed and compile cleanly in WGSL", () => {
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  const birchIdx = ALL_SPECIES.findIndex((s) => s.name === "Silver birch");
  assert.ok(oakIdx >= 0 && birchIdx >= 0);

  const customOakFoot: TreeFoot = {
    version: 1,
    stems: [
      {
        x: 0.04,
        z: -0.03,
        radius: 0.34,
        leanX: 0.06,
        leanZ: -0.02,
        bendX: -0.015,
        bendZ: 0.01,
        top: 1.4,
        taper: 0.08,
        flare: 0.55,
        flareHeight: 0.52,
        hollow: 0.035,
        ridges: [
          { angle: 0.25, out: 0.38, width: 0.28, height: 1.15 },
          { angle: 1.85, out: 0.26, width: 0.26, height: 0.92 },
          { angle: -2.4, out: 0.32, width: 0.30, height: 1.05 },
          { angle: -0.95, out: 0.22, width: 0.25, height: 0.85 },
        ],
      },
    ],
  };

  const customClumpFoot: TreeFoot = {
    version: 1,
    stems: [
      {
        x: 0.14,
        z: 0.0,
        radius: 0.16,
        leanX: 0.16,
        leanZ: 0.02,
        bendX: -0.02,
        bendZ: 0.0,
        top: 1.35,
        taper: 0.05,
        flare: 0.38,
        flareHeight: 0.42,
        hollow: 0.015,
        ridges: [
          { angle: 0.0, out: 0.14, width: 0.26, height: 0.9 },
          { angle: 1.3, out: 0.10, width: 0.24, height: 0.7 },
        ],
      },
      {
        x: -0.11,
        z: 0.09,
        radius: 0.13,
        leanX: -0.14,
        leanZ: 0.12,
        bendX: 0.018,
        bendZ: -0.015,
        top: 1.35,
        taper: 0.05,
        flare: 0.34,
        flareHeight: 0.38,
        hollow: 0.01,
        ridges: [
          { angle: 2.3, out: 0.12, width: 0.26, height: 0.85 },
          { angle: -2.6, out: 0.09, width: 0.24, height: 0.65 },
        ],
      },
    ],
  };

  const packedCustom = packFeet([customOakFoot, customClumpFoot]);
  const treesA = createTrees({
    trees: [
      { x: 10, y: 2, z: -5, species: oakIdx, height: 17, crownRadius: 7, crownBase: 3.5, trunkRadius: 0.36, seed: 1111, yaw: 0.1, foot: customOakFoot },
      { x: 25, y: 2, z: -5, species: birchIdx, height: 14, crownRadius: 4, crownBase: 2.6, trunkRadius: 0.22, seed: 2222, yaw: 1.2 },
    ],
    feet: [undefined, customClumpFoot],
    species: ALL_SPECIES,
    ownRoots: false,
    scans: false,
  });

  // Same stored feet given completely different seeds & yaws produce identical <= 1.4m surfaces!
  const treesB = createTrees({
    trees: [
      { x: 10, y: 2, z: -5, species: oakIdx, height: 17, crownRadius: 7, crownBase: 3.5, trunkRadius: 0.36, seed: 987654, yaw: 4.9 },
      { x: 25, y: 2, z: -5, species: birchIdx, height: 14, crownRadius: 4, crownBase: 2.6, trunkRadius: 0.22, seed: 444444, yaw: 5.7 },
    ],
    feet: packedCustom,
    species: ALL_SPECIES,
    ownRoots: false,
    scans: false,
  });

  for (const [idx, trees] of [treesA, treesB].entries()) {
    for (let ti = 0; ti < 2; ti++) {
      const mesh = extractNearWoodTrianglesCpu(trees, ti);
      const foot = ti === 0 ? customOakFoot : customClumpFoot;
      const basePos: [number, number, number] = ti === 0 ? [10, 2, -5] : [25, 2, -5];
      let checked = 0;
      for (let t = 0; t < mesh.stemIndices.length; t++) {
        const s = mesh.stemIndices[t];
        if (s < 0) continue;
        const po = t * 9;
        const cent: [number, number, number] = [
          (mesh.positions[po] + mesh.positions[po + 3] + mesh.positions[po + 6]) / 3,
          (mesh.positions[po + 1] + mesh.positions[po + 4] + mesh.positions[po + 7]) / 3,
          (mesh.positions[po + 2] + mesh.positions[po + 5] + mesh.positions[po + 8]) / 3,
        ];
        const h = cent[1] - basePos[1];
        if (h >= 0.01 && h <= foot.stems[s].top - 0.01) {
          const d = Math.abs(singleStemFootSdf(foot.stems[s], undefined, basePos, cent));
          assert.ok(d <= TOL_M, `run=${idx} tree=${ti} stem=${s}: custom foot mismatch ${(d * 1000).toFixed(2)} mm`);
          checked++;
        }
      }
      assert.ok(checked > 80, `run=${idx} tree=${ti}: expected >80 checked foot triangles, got ${checked}`);
    }
  }

  // Verify WGSL compilation for explicit `foot` shader path as well.
  const renderer = makeMockRenderer();
  renderer.compute = (() => {}) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  scene.add(treesA.object);
  treesA.update(renderer, cam, 0.5);
  for (const child of treesA.object.children) {
    if (!(child as THREE.Mesh).isMesh) continue;
    const mesh = child as THREE.Mesh;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    const vAttrs = Object.keys(mesh.geometry.attributes).length;
    assert.ok(vAttrs <= 8, `${mesh.name} exceeds 8 vertex attributes (${vAttrs})`);
    const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
    assert.ok(vStor <= 8, `${mesh.name} exceeds 8 vertex storage buffers (${vStor})`);
  }

  treesA.dispose();
  treesB.dispose();
});

test("packFoot/unpackFoot and packFeet/unpackFeet round-trip cleanly", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const palm = ALL_SPECIES.find((s) => s.name === "Canary date palm")!;
  const gorse = ALL_SPECIES.find((s) => s.name === "Gorse")!;
  const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
  const mSeed = findMultiStemSeed(birch) ?? 1;

  const samples: (TreeFoot | null)[] = [
    footOf(oak, { x: 1, z: 2, seed: 55 }),
    footOf(palm, { x: 3, z: 4, seed: 66 }),
    footOf(gorse, { x: 5, z: 6, seed: 77 }),
    footOf(birch, { x: 7, z: 8, seed: mSeed }),
    footOf(oak, { x: 9, z: 10, seed: 99, stump: 0.128 }),
    null,
  ];

  for (const s of samples) {
    if (!s) continue;
    assert.equal(s.version, TREE_FOOT_VERSION);
    const rt = unpackFoot(packFoot(s));
    assert.equal(rt.version, s.version);
    if (s.raileB === undefined) assert.equal(rt.raileB, undefined);
    else assert.ok(Math.abs((rt.raileB ?? 0) - s.raileB) <= 1e-6);
    assert.equal(rt.stems.length, s.stems.length);
    rt.stems.forEach((st, i) => {
      const orig = s.stems[i];
      for (const k of ["x", "z", "radius", "leanX", "leanZ", "bendX", "bendZ", "top", "taper", "flare", "flareHeight", "hollow"] as const) {
        assert.ok(Math.abs(st[k] - orig[k]) <= 1e-5, `stem ${i} field ${k}: ${st[k]} vs ${orig[k]}`);
      }
      assert.equal(st.ridges.length, orig.ridges.length);
      st.ridges.forEach((r, j) => {
        const ro = orig.ridges[j];
        for (const k of ["angle", "out", "width", "height"] as const) {
          assert.ok(Math.abs(r[k] - ro[k]) <= 1e-5, `stem ${i} ridge ${j} ${k}: ${r[k]} vs ${ro[k]}`);
        }
      });
    });
  }

  const packedAll = packFeet(samples);
  const unpackedAll = unpackFeet(packedAll, samples.length);
  assert.equal(unpackedAll[5], null);
  assert.equal(unpackedAll[3]!.stems.length, samples[3]!.stems.length);
});

test("speciesFootFacts accurately classifies all 59 species and stump backward compatibility holds", () => {
  const facts = allSpeciesFootFacts();
  assert.equal(facts.length, ALL_SPECIES.length);
  const palms = facts.filter((f) => f.isPalm);
  const shrubs = facts.filter((f) => f.isShrub);
  const clumps = facts.filter((f) => !f.isShrub && f.clumpShare > 0);
  const oaks = facts.find((f) => f.name === "Oak")!;
  const birch = facts.find((f) => f.name === "Silver birch")!;
  assert.equal(palms.length, 4);
  for (const p of palms) assert.equal(p.hasButtresses, false);
  assert.equal(shrubs.length, 7);
  for (const s of shrubs) assert.ok(s.stemRange[0] >= 2);
  assert.ok(clumps.length >= 6);
  assert.equal(oaks.hasButtresses, true);
  assert.ok(birch.clumpShare > 0);

  // Backward compatibility: stump option produces single-stem Raile foot.
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  const stumpTrees = createTrees({
    trees: [{ x: 0, y: 0, z: 0, species: oakIdx, height: 15, crownRadius: 5, crownBase: 3.5, trunkRadius: 0.35 }],
    species: ALL_SPECIES,
    stump: 0.128,
    ownRoots: false,
    scans: false,
  });
  assert.ok(Math.abs((stumpTrees.feet[0].raileB ?? 0) - 0.128) <= 1e-6);
  assert.equal(stumpTrees.feet[0].stems.length, 1);
  stumpTrees.dispose();
});

test("benchmark: footOf computes 40,000 trees quickly in pure JS", () => {
  const count = 40_000;
  const spIdx = new Uint16Array(count);
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  const hs = new Float64Array(count);
  const crs = new Float64Array(count);
  const cbs = new Float64Array(count);
  const trs = new Float64Array(count);
  const yaws = new Float64Array(count);
  const seeds = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const si = i % ALL_SPECIES.length;
    const sp = ALL_SPECIES[si];
    const s = 0.65 + ((i * 0.6180339) % 1) * 0.65;
    spIdx[i] = si;
    xs[i] = (i % 200) * 12;
    zs[i] = Math.floor(i / 200) * 12;
    hs[i] = sp.height * s;
    crs[i] = sp.crownRadius * s;
    cbs[i] = sp.crownBase * s;
    trs[i] = sp.trunkRadius * s;
    yaws[i] = (i * 1.37) % (Math.PI * 2);
    seeds[i] = (i * 7919 + 17) >>> 0;
  }

  // Warmup JIT.
  for (let i = 0; i < 1000; i++) {
    footOf(ALL_SPECIES[spIdx[i]], {
      x: xs[i],
      y: 0,
      z: zs[i],
      species: spIdx[i],
      height: hs[i],
      crownRadius: crs[i],
      crownBase: cbs[i],
      trunkRadius: trs[i],
      yaw: yaws[i],
      seed: seeds[i],
    });
  }

  const inst: TreeInstance = { x: 0, y: 0, z: 0, species: 0, height: 10, crownRadius: 4, crownBase: 3, trunkRadius: 0.25, yaw: 0, seed: 1 };
  let totalStems = 0;
  const t0 = performance.now();
  for (let i = 0; i < count; i++) {
    inst.x = xs[i];
    inst.z = zs[i];
    inst.species = spIdx[i];
    inst.height = hs[i];
    inst.crownRadius = crs[i];
    inst.crownBase = cbs[i];
    inst.trunkRadius = trs[i];
    inst.yaw = yaws[i];
    inst.seed = seeds[i];
    totalStems += footOf(ALL_SPECIES[spIdx[i]], inst).stems.length;
  }
  const elapsedMs = performance.now() - t0;
  console.log(`benchmark: footOf for ${count.toLocaleString()} trees (${totalStems.toLocaleString()} stems) took ${elapsedMs.toFixed(1)} ms`);
  assert.ok(elapsedMs < 1500, `footOf 40k took ${elapsedMs.toFixed(1)} ms (>= 1500 ms)`);
});
