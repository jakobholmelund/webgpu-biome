import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float, vec3 } from "three/tsl";
import { createGrass, speciesMap } from "webgpu-grass";
import { ALL_SPECIES, createAtmosphere, createTrees } from "webgpu-trees";
import {
  BIOME_QUALITY_PRESETS,
  BIOME_RECIPES,
  DEFAULT_VSM_DETAIL,
  SHADOW_MODES,
  VSM_DEPTH_HALF,
  VSM_DYNAMIC_MODES,
  VSM_LOAD_STATIC_TILES_WGSL,
  VSM_PAGE_ACTIVE_RES,
  VSM_PAGE_BORDER,
  VSM_PAGE_RES,
  VSM_PAGE_SIZES_M,
  VSM_PHYS_PAGE_COUNT,
  VSM_REQUEST_WORDS,
  VSM_SCRATCH_PAGES,
  VSM_SCRATCH_RES,
  VSM_STATE_WORDS,
  VSM_VIRTUAL_PAGES,
  VsmPageManagerCpu,
  biomeDetailForPreset,
  coalesceDirtyBatches,
  computeVsmLightBasis,
  configureVsmBatchOrthoCamera,
  createBiomeGround,
  createBiomeShadows,
  createCanopyMap,
  createSubstrate,
  evalCanopyTransmittanceCpu,
  makePresetTerrain,
  makeSharedNoiseTexture,
  packVsmPageEntry,
  posMod,
  resolveBiomeDetail,
  selectVsmClipmap,
  unpackVsmPageEntry,
  bakeCanopyCpu,
} from "../src/index.ts";
import { CBT_RENDER_WGSL } from "../src/cbtTerrain.ts";
import {
  VSM_CANOPY_TRANSMIT_WGSL,
  VSM_CLIP_PAGE_COUNT,
  VSM_MARK_PAGES_TIER_A_WGSL,
  VSM_MARK_PAGES_TIER_B_WGSL,
} from "../src/vsmShadows.ts";
import { RESOLVE_VISBUFFER_WGSL } from "../../clusters/src/shaders.ts";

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
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];
  return renderer;
}

test("computeVsmLightBasis and configureVsmBatchOrthoCamera match WebGPU Ortho projection parity (std & revZ)", () => {
  const sunCases: [number, number, number][] = [
    [0.45, 0.72, 0.53],
    [-0.6, 0.35, -0.71],
    [0.001, 0.99999, 0.001], // near-zenith fallback check
  ];

  for (const sunRaw of sunCases) {
    const focus: [number, number, number] = [17.5, 4.2, -23.8];
    const basis = computeVsmLightBasis(sunRaw, focus);
    const lenU = Math.hypot(...basis.basisU);
    const lenV = Math.hypot(...basis.basisV);
    const lenS = Math.hypot(...basis.sunDir);
    assert.ok(Math.abs(lenU - 1) < 1e-6);
    assert.ok(Math.abs(lenV - 1) < 1e-6);
    assert.ok(Math.abs(lenS - 1) < 1e-6);
    const duv = basis.basisU[0] * basis.basisV[0] + basis.basisU[1] * basis.basisV[1] + basis.basisU[2] * basis.basisV[2];
    const dus = basis.basisU[0] * basis.sunDir[0] + basis.basisU[1] * basis.sunDir[1] + basis.basisU[2] * basis.sunDir[2];
    const dvs = basis.basisV[0] * basis.sunDir[0] + basis.basisV[1] * basis.sunDir[1] + basis.basisV[2] * basis.sunDir[2];
    assert.ok(Math.abs(duv) < 1e-6);
    assert.ok(Math.abs(dus) < 1e-6);
    assert.ok(Math.abs(dvs) < 1e-6);

    for (const reversedDepth of [true, false]) {
      const cam = new THREE.OrthographicCamera(-4, 4, 4, -4, 1, 1 + 2 * VSM_DEPTH_HALF);
      const minVx = -3;
      const minVy = 5;
      const pageSize = VSM_PAGE_SIZES_M[1]; // 1.0 m -> 8x8 m batch
      const centerU = (minVx + 4) * pageSize;
      const centerV = (minVy + 4) * pageSize;
      const batchCenter: [number, number, number] = [
        basis.basisU[0] * centerU + basis.basisV[0] * centerV + basis.sunDir[0] * basis.zAnchor,
        basis.basisU[1] * centerU + basis.basisV[1] * centerV + basis.sunDir[1] * basis.zAnchor,
        basis.basisU[2] * centerU + basis.basisV[2] * centerV + basis.sunDir[2] * basis.zAnchor,
      ];
      const vp = new THREE.Matrix4();
      configureVsmBatchOrthoCamera({
        camera: cam,
        basis,
        batchCenter,
        halfBatchWidth: 4 * pageSize,
        reversedDepth,
        outViewProj: vp,
      });

      // Test arbitrary sample points inside batch + depth offsets
      const testOffsets = [
        [0, 0, 0],
        [-3.1, 2.7, 14.5],
        [2.9, -1.8, -42.0],
        [3.99, 3.99, 95.0],
      ];
      for (const [du, dv, ds] of testOffsets) {
        const px = batchCenter[0] + basis.basisU[0] * du + basis.basisV[0] * dv + basis.sunDir[0] * ds;
        const py = batchCenter[1] + basis.basisU[1] * du + basis.basisV[1] * dv + basis.sunDir[1] * ds;
        const pz = batchCenter[2] + basis.basisU[2] * du + basis.basisV[2] * dv + basis.sunDir[2] * ds;

        const v = new THREE.Vector4(px, py, pz, 1).applyMatrix4(vp);
        const texUProj = v.x * 0.5 + 0.5;
        const texVProj = 0.5 - v.y * 0.5;
        const zProj = v.z;

        const pu = (px * basis.basisU[0] + py * basis.basisU[1] + pz * basis.basisU[2]) / pageSize;
        const pv = (px * basis.basisV[0] + py * basis.basisV[1] + pz * basis.basisV[2]) / pageSize;
        const texUAnalytic = (VSM_PAGE_BORDER + (pu - minVx) * VSM_PAGE_ACTIVE_RES) / VSM_SCRATCH_RES;
        const texVAnalytic = (VSM_PAGE_BORDER + (pv - minVy) * VSM_PAGE_ACTIVE_RES) / VSM_SCRATCH_RES;
        const zStdAnalytic =
          (basis.zAnchor + VSM_DEPTH_HALF - (px * basis.sunDir[0] + py * basis.sunDir[1] + pz * basis.sunDir[2])) /
          (2 * VSM_DEPTH_HALF);
        const zAnalytic = reversedDepth ? 1 - zStdAnalytic : zStdAnalytic;

        assert.ok(Math.abs(texUProj - texUAnalytic) < 1e-5, `texU mismatch: ${texUProj} vs ${texUAnalytic}`);
        assert.ok(Math.abs(texVProj - texVAnalytic) < 1e-5, `texV mismatch: ${texVProj} vs ${texVAnalytic}`);
        assert.ok(Math.abs(zProj - zAnalytic) < 1e-5, `z mismatch (${reversedDepth}): ${zProj} vs ${zAnalytic}`);
      }
    }
  }
});

test("VsmPageManagerCpu preserves interior cache on toroidal scrolling and evicts LRU cleanly", () => {
  const mgr = new VsmPageManagerCpu();
  const sun: [number, number, number] = [0.4, 0.8, 0.44];
  mgr.updateCameraAndSun(sun, [0, 0, 0]);

  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  // Seed a 10x10 interior grid in Clip 0 + 10x10 in Clip 1
  const setPageBit = (clip: number, wu: number, wv: number) => {
    const ou = mgr.originsU[clip];
    const ov = mgr.originsV[clip];
    assert.ok(wu >= ou && wu < ou + VSM_VIRTUAL_PAGES);
    assert.ok(wv >= ov && wv < ov + VSM_VIRTUAL_PAGES);
    const idx = clip * VSM_CLIP_PAGE_COUNT + posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(wu, VSM_VIRTUAL_PAGES);
    mask[idx >>> 5] |= 1 << (idx & 31);
  };

  for (let dv = -5; dv < 5; dv++) {
    for (let du = -5; du < 5; du++) {
      setPageBit(0, du, dv);
      setPageBit(1, du, dv);
    }
  }
  const r0 = mgr.processRequests(mask, 256, false);
  assert.equal(r0.dirtyTilesCount, 200);
  assert.equal(r0.residentCount, 200);

  // Move camera so Clip 0 shifts by (+3, -2) virtual pages (3 * VSM_PAGE_SIZES_M[0] along basisU, -2 * ... along basisV)
  const bu = mgr.basis.basisU;
  const bv = mgr.basis.basisV;
  const shiftU = 3 * VSM_PAGE_SIZES_M[0];
  const shiftV = 2 * VSM_PAGE_SIZES_M[0];
  const movePos: [number, number, number] = [
    bu[0] * shiftU - bv[0] * shiftV,
    bu[1] * shiftU - bv[1] * shiftV,
    bu[2] * shiftU - bv[2] * shiftV,
  ];
  mgr.updateCameraAndSun(sun, movePos);

  // Interior cached pages (-5..4, -5..4) must remain 100% resident with zero dirtied misses!
  const r1 = mgr.processRequests(mask, 256, false);
  assert.equal(r1.dirtyTilesCount, 0);
  assert.equal(r1.cacheHits, 200);
  assert.equal(r1.cacheMisses, 0);

  // Test LRU eviction when flooding > 512 unique pages across frames.
  const maskBig1 = new Uint32Array(VSM_REQUEST_WORDS);
  for (let k = 0; k < 420; k++) {
    const wu = mgr.originsU[2] + (k % 24);
    const wv = mgr.originsV[2] + Math.floor(k / 24);
    const idx = 2 * VSM_CLIP_PAGE_COUNT + posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(wu, VSM_VIRTUAL_PAGES);
    maskBig1[idx >>> 5] |= 1 << (idx & 31);
  }
  const rBig1 = mgr.processRequests(maskBig1, 512, false);
  assert.equal(rBig1.residentCount, VSM_PHYS_PAGE_COUNT);
  assert.ok(rBig1.evictions > 0, `expected evictions when total > ${VSM_PHYS_PAGE_COUNT}`);

  // Touch original 200 pages again plus 100 new pages: original pages reused on frame N must NOT be evicted.
  const maskBig2 = new Uint32Array(VSM_REQUEST_WORDS);
  maskBig2.set(mask);
  for (let k = 0; k < 100; k++) {
    const wu = mgr.originsU[3] + (k % 12);
    const wv = mgr.originsV[3] + Math.floor(k / 12);
    const idx = 3 * VSM_CLIP_PAGE_COUNT + posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(wu, VSM_VIRTUAL_PAGES);
    maskBig2[idx >>> 5] |= 1 << (idx & 31);
  }
  const rBig2 = mgr.processRequests(maskBig2, 128, false);
  assert.ok(rBig2.evictions > 0);
  for (let i = 0; i < mgr.slots.length; i++) {
    const s = mgr.slots[i];
    if (s.allocated) {
      const idx =
        s.clip * VSM_CLIP_PAGE_COUNT +
        posMod(s.worldV, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
        posMod(s.worldU, VSM_VIRTUAL_PAGES);
      const dec = unpackVsmPageEntry(mgr.pageTableU32[idx]);
      assert.equal(dec.resident, true);
      assert.equal(dec.physX, s.physX);
      assert.equal(dec.physY, s.physY);
    }
  }
});

test("Surgical invalidateWorldBox and coalesceDirtyBatches isolate crater updates and 8x8 batches", () => {
  const mgr = new VsmPageManagerCpu();
  const sun: [number, number, number] = [0.45, 0.78, 0.43];
  mgr.updateCameraAndSun(sun, [0, 0, 0]);

  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  for (let c = 0; c < 3; c++) {
    for (let v = -8; v < 8; v++) {
      for (let u = -8; u < 8; u++) {
        const idx = c * VSM_CLIP_PAGE_COUNT + posMod(v, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(u, VSM_VIRTUAL_PAGES);
        mask[idx >>> 5] |= 1 << (idx & 31);
      }
    }
  }
  const initRes = mgr.processRequests(mask, 512, false);
  assert.equal(initRes.dirtyTilesCount, 3 * 256 > 512 ? 512 : 3 * 256);

  // Batch coalescing invariant: every tile must lie inside [minVx..minVx+7] x [minVy..minVy+7].
  for (const b of initRes.batches) {
    assert.ok(b.tiles.length > 0 && b.tiles.length <= 64);
    for (const t of b.tiles) {
      assert.ok(t.localTileX >= 0 && t.localTileX < VSM_SCRATCH_PAGES);
      assert.ok(t.localTileY >= 0 && t.localTileY < VSM_SCRATCH_PAGES);
      assert.equal(t.srcX, t.localTileX * VSM_PAGE_ACTIVE_RES);
      assert.equal(t.srcY, t.localTileY * VSM_PAGE_ACTIVE_RES);
      assert.equal(t.dstX, t.physX * VSM_PAGE_RES);
      assert.equal(t.dstY, t.physY * VSM_PAGE_RES);
    }
  }

  // Stamp a 0.45 m radius crater at (1.2, 0.0, -2.4): only a handful of overlapping pages become dirty.
  const invCount = mgr.invalidateWorldBox(0.7, -0.5, -2.9, 1.7, 0.5, -1.9, 2);
  assert.ok(invCount >= 3 && invCount <= 28, `expected surgical invalidation in [3..28], got ${invCount}`);
  const afterRes = mgr.processRequests(mask, 64, false);
  assert.equal(afterRes.dirtyTilesCount, invCount);
  assert.ok(afterRes.cacheHits > 400);
});

test("Clipmap lookup fallback, pack/unpack, and Canopy Transmittance physics behave accurately", () => {
  const p = packVsmPageEntry({
    physX: 19,
    physY: 11,
    resident: true,
    dirtyRecent: true,
    hasCanopy: true,
    ageHeat: 213,
    meanTransmittance: 147,
  });
  const u = unpackVsmPageEntry(p);
  assert.equal(u.physX, 19);
  assert.equal(u.physY, 11);
  assert.equal(u.resident, true);
  assert.equal(u.dirtyRecent, true);
  assert.equal(u.hasCanopy, true);
  assert.equal(u.ageHeat, 213);
  assert.equal(u.meanTransmittance, 147);

  assert.equal(selectVsmClipmap(0), 0);
  assert.equal(selectVsmClipmap(4.9), 0);
  assert.equal(selectVsmClipmap(11), 1);
  assert.equal(selectVsmClipmap(24), 2);
  assert.equal(selectVsmClipmap(50), 3);
  assert.equal(selectVsmClipmap(120), 4);
  assert.equal(selectVsmClipmap(900), 4);

  // Solid trunk/cliff occluder (coherent non-sky depths) -> opaque umbra T = 0.0
  const solid = evalCanopyTransmittanceCpu({
    depths: [0.501, 0.5012, 0.5008, 0.5011, 0.5009, 0.501, 0.5013, 0.5007],
    reversedDepth: true,
    canopyShelter: 0.85,
  });
  assert.equal(solid.transmittance, 0);
  assert.equal(solid.hasCanopy, false);

  // Open sky (hits === 0) must return 0.0 transmittance so sunlit open sky never bleeds light into adjacent umbra.
  const openSky = evalCanopyTransmittanceCpu({
    depths: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    reversedDepth: true,
    canopyShelter: 0.85,
  });
  assert.equal(openSky.transmittance, 0);
  assert.equal(openSky.hasCanopy, false);

  // Porous canopy with sky gaps & multi-layer branch depths under high canopy shelter -> Beer-Lambert penumbra
  const porous = evalCanopyTransmittanceCpu({
    depths: [0.58, 0.0, 0.52, 0.0, 0.56, 0.44, 0.0, 0.51],
    reversedDepth: true,
    canopyShelter: 0.82,
    canopyConifer: 0.3,
  });
  assert.ok(porous.hasCanopy);
  assert.ok(porous.transmittance > 0.1 && porous.transmittance <= 0.45, `got T=${porous.transmittance}`);

  // Lookup falls back cleanly from missing Clip 0 -> resident Clip 1
  const mgr = new VsmPageManagerCpu();
  mgr.updateCameraAndSun([0.4, 0.8, 0.45], [0, 0, 0]);
  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  const target: [number, number, number] = [2.0, 0.0, 1.5]; // distance ~2.5m -> c0 = 0
  const bu = mgr.basis.basisU;
  const bv = mgr.basis.basisV;
  const u1 = Math.floor((target[0] * bu[0] + target[1] * bu[1] + target[2] * bu[2]) / VSM_PAGE_SIZES_M[1]);
  const v1 = Math.floor((target[0] * bv[0] + target[1] * bv[1] + target[2] * bv[2]) / VSM_PAGE_SIZES_M[1]);
  const idx1 = 1 * VSM_CLIP_PAGE_COUNT + posMod(v1, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(u1, VSM_VIRTUAL_PAGES);
  mask[idx1 >>> 5] |= 1 << (idx1 & 31);
  mgr.processRequests(mask, 32, false);
  const lk = mgr.lookupVsmPage(target, [0, 0, 0]);
  assert.equal(lk.found, true);
  assert.equal(lk.clip, 1);
  assert.ok(
    Math.abs(lk.texelX - (lk.physX * VSM_PAGE_RES + VSM_PAGE_BORDER + lk.localU * VSM_PAGE_ACTIVE_RES)) < 1e-6,
  );
  assert.ok(
    Math.abs(lk.texelY - (lk.physY * VSM_PAGE_RES + VSM_PAGE_BORDER + lk.localV * VSM_PAGE_ACTIVE_RES)) < 1e-6,
  );

  const batches = coalesceDirtyBatches([], mgr.basis);
  assert.equal(batches.length, 0);
});

test("Stage 2 SHADOW_MODES presets and resolution transitions are mutually exclusive", () => {
  assert.deepEqual([...SHADOW_MODES], ["baked", "cascade", "vsm"]);
  assert.equal(VSM_STATE_WORDS, 5 * 128 * 128 + 512 * 1024);
  assert.deepEqual(biomeDetailForPreset("ultra").modes.shadows, "vsm");
  assert.deepEqual(biomeDetailForPreset("balanced").modes.shadows, "vsm");
  assert.deepEqual(biomeDetailForPreset("fast").modes.shadows, "baked");
  assert.equal(biomeDetailForPreset("ultra").vsm.enabled, true);
  assert.equal(biomeDetailForPreset("fast").vsm.enabled, false);

  for (const p of BIOME_QUALITY_PRESETS) {
    const d = biomeDetailForPreset(p);
    assert.ok(d.vsm.maxDirtyPagesPerFrame >= 4);
  }

  const casc = resolveBiomeDetail(biomeDetailForPreset("ultra"), { modes: { shadows: "cascade" } });
  assert.equal(casc.modes.shadows, "cascade");
  assert.equal(casc.vsm.enabled, false);
  assert.equal(casc.post.nearShadows, true);

  const vsmBack = resolveBiomeDetail(casc, { modes: { shadows: "vsm", post: "cinematic" } });
  assert.equal(vsmBack.modes.shadows, "vsm");
  assert.equal(vsmBack.vsm.enabled, true);
  assert.equal(vsmBack.post.nearShadows, true);

  const baked = resolveBiomeDetail(vsmBack, { modes: { shadows: "baked" } });
  assert.equal(baked.modes.shadows, "baked");
  assert.equal(baked.vsm.enabled, false);
  assert.equal(baked.post.nearShadows, false);
  assert.equal(baked.post.contactShadows, false);
  assert.equal(DEFAULT_VSM_DETAIL.canopyTransmittance, true);

  assert.deepEqual([...VSM_DYNAMIC_MODES], ["static", "refresh", "split"]);
  assert.equal(biomeDetailForPreset("ultra").vsm.dynamicMode, "split");
  assert.equal(biomeDetailForPreset("balanced").vsm.dynamicMode, "refresh");
  assert.equal(biomeDetailForPreset("fast").vsm.dynamicMode, "static");
  assert.equal(resolveBiomeDetail(biomeDetailForPreset("ultra"), { vsm: { dynamicMode: "static" } }).vsm.dynamicMode, "static");
});

test("VsmPageManagerCpu dynamic foliage scheduling handles static, refresh, and split modes cleanly", () => {
  const mgr = new VsmPageManagerCpu();
  mgr.updateCameraAndSun([0.45, 0.78, 0.43], [0, 0, 0]);
  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  // Seed Clip 0 (4x4), Clip 1 (4x4), Clip 2 (4x4)
  for (let c = 0; c < 3; c++) {
    for (let v = -2; v < 2; v++) {
      for (let u = -2; u < 2; u++) {
        const idx = c * VSM_CLIP_PAGE_COUNT + posMod(v, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(u, VSM_VIRTUAL_PAGES);
        mask[idx >>> 5] |= 1 << (idx & 31);
      }
    }
  }
  const initRes = mgr.processRequests(mask, 64, false);
  assert.equal(initRes.dirtyTilesCount, 48);

  // Mark Clip 1 slots hasCanopy=true and mark all resident slots staticValid=true
  for (const s of mgr.slots) {
    if (s.allocated) {
      s.staticValid = true;
      if (s.clip === 1) s.hasCanopy = true;
    }
  }

  // Static mode & zero-wind produce 0 dynamic updates
  assert.equal(mgr.collectDynamicWindPages({ dynamicMode: "static", windSpeed: 8, freezePages: false, maxDirtyPagesPerFrame: 32 }).tileCount, 0);
  assert.equal(mgr.collectDynamicWindPages({ dynamicMode: "split", windSpeed: 0, freezePages: false, maxDirtyPagesPerFrame: 32 }).tileCount, 0);
  assert.equal(mgr.collectDynamicWindPages({ dynamicMode: "refresh", windSpeed: 0.1, freezePages: false, maxDirtyPagesPerFrame: 32 }).tileCount, 0);

  // Refresh mode dirties capped oldest Clip 0 / canopy Clip 1 slots cleanly before processRequests
  const refA = mgr.collectDynamicWindPages({ dynamicMode: "refresh", windSpeed: 6, freezePages: false, maxDirtyPagesPerFrame: 32 });
  assert.ok(refA.tileCount >= 6 && refA.tileCount <= 16);
  const afterRef = mgr.processRequests(mask, 32, false);
  assert.equal(afterRef.dirtyTilesCount, refA.tileCount);

  // Split mode keeps Clip 2..4 untouched, refreshes Clip 0 every frame and Clip 1 on even frames
  if ((mgr.frameIndex & 1) !== 0) mgr.processRequests(mask, 32, false); // align to even frame
  const splitEven = mgr.collectDynamicWindPages({ dynamicMode: "split", windSpeed: 6, freezePages: false, maxDirtyPagesPerFrame: 48 });
  assert.equal(splitEven.tileCount, 32); // 16 Clip 0 + 16 Clip 1 (0 from Clip 2)
  assert.ok(splitEven.batches.every((b) => b.clip <= 1));

  mgr.processRequests(mask, 32, false); // odd frame -> only Clip 0
  const splitOdd = mgr.collectDynamicWindPages({ dynamicMode: "split", windSpeed: 6, freezePages: false, maxDirtyPagesPerFrame: 48 });
  assert.equal(splitOdd.tileCount, 16);
  assert.ok(splitOdd.batches.every((b) => b.clip === 0));

  // Surgical invalidation clears staticValid on touched tiles so they re-bake static depth
  const inv = mgr.invalidateWorldBox(-1, -1, -1, 1, 1, 1, 1);
  assert.ok(inv > 0);
  const dirtyStaticCount = mgr.slots.filter((s) => s.allocated && !s.staticValid).length;
  assert.equal(dirtyStaticCount, inv);
});

test("Progressive sun-move invalidation accumulates tiny sun deltas and never wipes resident slots mid-sweep", () => {
  const mgr = new VsmPageManagerCpu();
  let az = 0.7;
  const sunAt = (a: number): [number, number, number] => [Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.7];
  const first = mgr.updateCameraAndSun(sunAt(az), [0, 0, 0]);
  assert.equal(first.fullReset, true);

  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  for (let c = 0; c < 4; c++) {
    for (let v = -4; v < 4; v++) {
      for (let u = -4; u < 4; u++) {
        const idx = c * VSM_CLIP_PAGE_COUNT + posMod(v, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(u, VSM_VIRTUAL_PAGES);
        mask[idx >>> 5] |= 1 << (idx & 31);
      }
    }
  }
  const seeded = mgr.processRequests(mask, 256, false);
  assert.equal(seeded.residentCount, 256);

  // Tiny 0.08 deg increments accumulate without triggering fullReset until cumulative delta > 0.0025
  let sawProgressive = false;
  for (let step = 0; step < 10; step++) {
    az += 0.0014;
    const res = mgr.updateCameraAndSun(sunAt(az), [0, 0, 0]);
    assert.equal(res.fullReset, false, `step ${step} unexpectedly triggered fullReset`);
    if (res.progressiveReset) sawProgressive = true;
    // Resident pages stay resident during progressive sweep (zero black shadow strobe)
    const allocCount = mgr.slots.filter((s) => s.allocated).length;
    assert.equal(allocCount, 256);
  }
  assert.equal(sawProgressive, true, "expected cumulative sun movement to trigger progressiveReset");

  // Budgeted processing prioritizes coarse/near Clip 0 first while leaving overflow dirty for future frames
  const progStep = mgr.processRequests(mask, 24, false);
  assert.equal(progStep.dirtyTilesCount, 24);
  assert.ok(progStep.batches.some((b) => b.clip === 0));
  assert.ok(mgr.slots.some((s) => s.allocated && s.dirty), "expected remaining dirty slots queued for next frames");

  // Large sun jump (> 0.12) still performs clean fullReset
  const jump = mgr.updateCameraAndSun(sunAt(az + 0.45), [0, 0, 0]);
  assert.equal(jump.fullReset, true);
  assert.equal(mgr.slots.filter((s) => s.allocated).length, 0);
});

test("setDynamicCasters filters split pages to light-space tree footprints and caps dynamic batches <= 2", () => {
  const mgr = new VsmPageManagerCpu();
  mgr.updateCameraAndSun([0.45, 0.78, 0.43], [0, 0, 0]);
  const mask = new Uint32Array(VSM_REQUEST_WORDS);
  for (let c = 0; c < 3; c++) {
    for (let v = -8; v < 8; v++) {
      for (let u = -8; u < 8; u++) {
        const idx = c * VSM_CLIP_PAGE_COUNT + posMod(v, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(u, VSM_VIRTUAL_PAGES);
        mask[idx >>> 5] |= 1 << (idx & 31);
      }
    }
  }
  mgr.processRequests(mask, 512, false);
  for (const s of mgr.slots) {
    if (s.allocated) s.staticValid = true;
  }

  // Place 2 trees (`TREE_STRIDE = 10` floats each): one at origin, one 24m out
  const trees = new Float32Array([
    0.5, 0, -0.5, 0, 9.0, 2.5, 2.0, 0.3, 0, 1,
    18.0, 0, 14.0, 0, 11.0, 3.0, 2.5, 0.35, 0.7, 2,
  ]);
  mgr.setDynamicCasters(trees, 10);
  if ((mgr.frameIndex & 1) !== 0) mgr.processRequests(mask, 32, false);
  const splitEven = mgr.collectDynamicWindPages({
    dynamicMode: "split",
    windSpeed: 6,
    freezePages: false,
    maxDirtyPagesPerFrame: 64,
  });
  assert.ok(splitEven.batches.length >= 1 && splitEven.batches.length <= 2, `got ${splitEven.batches.length} batches`);
  assert.ok(splitEven.tileCount > 0 && splitEven.tileCount < 256, `expected tight tree-filtered count, got ${splitEven.tileCount}`);
});

test("All VSM WGSL compute/render shaders and Three.js receivers stay within WebGPU binding, loop, load & size caps", () => {
  const wgslAudits: [string, string][] = [
    ["VSM_MARK_PAGES_TIER_A_WGSL", VSM_MARK_PAGES_TIER_A_WGSL],
    ["VSM_MARK_PAGES_TIER_B_WGSL", VSM_MARK_PAGES_TIER_B_WGSL],
    ["VSM_LOAD_STATIC_TILES_WGSL", VSM_LOAD_STATIC_TILES_WGSL],
    ["VSM_CANOPY_TRANSMIT_WGSL", VSM_CANOPY_TRANSMIT_WGSL],
    ["CBT_RENDER_WGSL", CBT_RENDER_WGSL],
    ["RESOLVE_VISBUFFER_WGSL", RESOLVE_VISBUFFER_WGSL],
  ];
  for (const [name, code] of wgslAudits) {
    const stor = (code.match(/var<storage/g) || []).length;
    const tex = (code.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
    assert.ok(stor <= 8, `${name} storage=${stor} (> 8)`);
    assert.ok(tex <= 16, `${name} textures=${tex} (> 16)`);
  }

  // Verify TSL `biome-ground` fragment length <= 75 KB, 0 loops, <= 10 textureLoad, <= 16 tex, <= 8 stor
  const renderer = makeMockRenderer();
  const atm = createAtmosphere();
  const noiseTex = makeSharedNoiseTexture(32);
  const grid = makePresetTerrain("woodland-meadow", 128, 2);
  const substrate = createSubstrate(grid);
  const canopy = createCanopyMap(bakeCanopyCpu({ bounds: substrate.bounds, cell: 8, trees: new Float32Array(0), species: ALL_SPECIES }));
  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: "woodland-meadow",
    trees: new Float32Array(0),
    treeSpecies: ALL_SPECIES,
    rocks: new Float32Array(0),
    rockSpecies: [],
  });
  const gmNx = Math.ceil(grid.width / 4);
  const gmNz = Math.ceil(grid.depth / 4);
  const gMap = speciesMap({ x0: grid.x0, z0: grid.z0, nx: gmNx, nz: gmNz, cell: 4, ids: new Uint8Array(gmNx * gmNz) }, 1);
  const grass = createGrass({
    height: substrate,
    map: gMap,
    noise: noiseTex,
    species: BIOME_RECIPES.woodlandMeadow.grassSpecies,
    world: {
      sun: (xz) => shadows.groundSunAt(xz),
      sky: (xz) => canopy.skyAt(xz),
      shelter: (xz) => canopy.shelterAt(xz),
      tint: () => canopy.tintAt(vec3(0, 0, 0).xz),
      light: (xz) => canopy.lightAt(xz),
      air: (c, p) => atm.air(c, p),
    },
  });
  const trees = createTrees({
    trees: [{ x: 0, y: 0, z: -20, species: 0 }],
    species: ALL_SPECIES,
    scans: false,
    world: {
      ground: (xz) => substrate.sampleHeightTex(xz),
      sun3d: (at) => shadows.treeSunAt3d(at),
      woodSun: (at, n) => shadows.woodSunAt3d(at, n),
      air: atm.air,
    },
  });
  const ground = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: gMap,
    atmosphere: atm,
    noiseTex,
    sunAt: (xz, yW) => shadows.groundSunAt(xz, yW),
    vsmDebugAt: (posW) => shadows.vsmDebugColorAt(posW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    scans: false,
  });

  const scene = new THREE.Scene();
  scene.add(ground.mesh);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  const b = new THREE.WGSLNodeBuilder(ground.mesh, renderer) as unknown as {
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
  b.material = ground.mesh.material as THREE.Material;
  b.context.material = ground.mesh.material;
  b.build();

  const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
  const fTex = (b.fragmentShader.match(/texture_(?:2d_array|2d|depth_2d_array|depth_2d|3d)/g) || []).length;
  const loops = (b.fragmentShader.match(/\b(loop|for|while)\b/g) || []).length;
  const loadCalls = (b.fragmentShader.match(/textureLoad\(/g) || []).length;
  const sampleCalls = (b.fragmentShader.match(/textureSample\w*\(/g) || []).length;

  assert.ok(fStor <= 8, `biome-ground fStor=${fStor} (> 8)`);
  assert.ok(fTex <= 16, `biome-ground fTex=${fTex} (> 16)`);
  assert.equal(loops, 0, `biome-ground loops=${loops} (!= 0)`);
  assert.ok(loadCalls <= 10, `biome-ground textureLoad=${loadCalls} (> 10)`);
  assert.ok(sampleCalls <= 65, `biome-ground sampleCalls=${sampleCalls} (> 65)`);
  assert.ok(b.fragmentShader.length <= 75_000, `biome-ground len=${b.fragmentShader.length} (> 75000)`);

  ground.dispose();
  trees.dispose();
  grass.dispose();
  gMap.dispose();
  shadows.dispose();
  canopy.dispose();
  substrate.dispose();
  noiseTex.dispose();
  atm.dispose();
});
