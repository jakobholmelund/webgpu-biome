// Pass 2: Real-Time Paged 16K x 16K Virtual Shadow Clipmaps & Animated Dappled Canopy Transmittance
// for Endless Biome World (`BiomeVsmRenderer` + `VSM_CANOPY_TRANSMIT_WGSL` + TSL receiver lookup).

import {
  Fn,
  clamp,
  cos,
  dot,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  log2,
  max,
  min,
  mix,
  select,
  sin,
  step,
  storage,
  texture,
  textureLoad,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type BiomeVsmDetail } from "../detail.ts";
import { type BiomePostShadowView } from "../post.ts";
import {
  BiomeVsmRenderer,
  DEFAULT_VSM_DETAIL,
  VSM_CLIPMAP_COUNT,
  VSM_CLIP_PAGE_COUNT,
  VSM_FLAG_RESIDENT,
  VSM_HALF_EXTENTS,
  VSM_PAGE_ACTIVE_RES,
  VSM_PAGE_BORDER,
  VSM_PAGE_RES,
  VSM_PAGE_SIZES_M,
  VSM_PAGE_TABLE_WORDS,
  VSM_PHYS_TEX_H,
  VSM_PHYS_TEX_W,
  VSM_STATE_WORDS,
  VSM_VIRTUAL_PAGES,
  configureVsmBatchOrthoCamera,
  type VsmFrameStats,
} from "../vsmShadows.ts";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Float = THREE.Node<"float">;

export interface EndlessVsmShadowPassInput {
  readonly renderer: THREE.WebGPURenderer;
  readonly worldObject: THREE.Group;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunDir: readonly [number, number, number];
  readonly windDirX: number;
  readonly windDirZ: number;
  readonly windSpeed: number;
  readonly timeS: number;
  readonly originWorldX: number;
  readonly originWorldZ: number;
  readonly canopyTex: THREE.DataTexture;
  readonly canopyBoundsLocal: { x0: number; z0: number; width: number; depth: number };
  readonly sampleCanopyShelterLocal: (lx: number, lz: number) => number;
  readonly sampleGroundYLocal: (lx: number, lz: number) => number;
  readonly hiddenObjects: ReadonlyArray<THREE.Object3D | null | undefined>;
  readonly trees: {
    readonly object: THREE.Object3D;
    readonly detail: { occlusion: unknown; farMode: unknown; nearPx: number; farPx: number; impostorPx: number; range: number };
    setShadowPass(active: boolean, focus?: THREE.Vector3): void;
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, timeS?: number, forceShadow?: boolean): void;
  };
  readonly rocks: {
    readonly object: THREE.Object3D;
    readonly detail: { rangeScale: number; minScreenPx: number; frustumCull: boolean };
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera): void;
  };
  readonly flora: {
    readonly object: THREE.Object3D;
    readonly detail: { rangeScale: number; minScreenPx: number; frustumCull: boolean };
    setShadowPass(active: boolean): void;
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, timeS?: number): void;
  };
  readonly renderExtraShadowBatch?: (
    scratchDepthTex: THREE.DepthTexture,
    orthoCamera: THREE.OrthographicCamera,
    reversedDepth: boolean,
    clip: number,
  ) => void;
}

export interface EndlessVsmMarkInput {
  readonly renderer: THREE.WebGPURenderer;
  readonly worldObject: THREE.Group;
  readonly depthScene?: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunDir: readonly [number, number, number];
  readonly hiddenObjects: ReadonlyArray<THREE.Object3D | null | undefined>;
  readonly trees: EndlessVsmShadowPassInput["trees"];
  readonly flora: EndlessVsmShadowPassInput["flora"];
}

export interface EndlessVsmShadows {
  readonly postShadowView: BiomePostShadowView;
  readonly vsmPhysicalDepthTex: THREE.DepthTexture;
  readonly vsmPageTableTex: THREE.DataTexture;
  readonly vsmStateAttr: THREE.StorageBufferAttribute;
  sampleVsmAt(posW: Vec3, extraBias?: Float): THREE.Node<"vec2">;
  sunAtRock(xz: Vec2, yWorld?: Float): Float;
  sunAt3d(at: Vec3, normal: Vec3): Float;
  setDynamicCasters(trees: Float32Array, stride: number): void;
  invalidateAll(): void;
  renderShadowPass(input: EndlessVsmShadowPassInput): void;
  markVisiblePages(input: EndlessVsmMarkInput): void;
  getMarkDepthTexture(): THREE.DepthTexture | null;
  getStats(): VsmFrameStats | null;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

class VisibilityGuard {
  private readonly saved: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
  hideAll(list: ReadonlyArray<THREE.Object3D | null | undefined>): void {
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o) continue;
      this.saved.push({ obj: o, vis: o.visible });
      o.visible = false;
    }
  }
  restore(): void {
    for (let i = this.saved.length - 1; i >= 0; i--) {
      this.saved[i].obj.visible = this.saved[i].vis;
    }
    this.saved.length = 0;
  }
}

export interface EndlessVsmShadowsOptions {
  readonly depthHalfM?: number;
  readonly zHysteresisM?: number;
  readonly maxDistM?: number;
  readonly maxDirtyPagesPerFrame?: number;
  readonly shadowTreeRangeM?: number;
}

export function createEndlessVsmShadows(options: EndlessVsmShadowsOptions = {}): EndlessVsmShadows {
  const depthHalfM = options.depthHalfM ?? 640;
  const zHysteresisM = options.zHysteresisM ?? 440;
  const maxDistM = options.maxDistM ?? 150;
  const maxDirtyPagesPerFrame = options.maxDirtyPagesPerFrame ?? 2;
  const shadowTreeRangeM = options.shadowTreeRangeM ?? 175;
  const vsmPhysicalDepthTex = new THREE.DepthTexture(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H);
  vsmPhysicalDepthTex.type = THREE.FloatType;
  vsmPhysicalDepthTex.generateMipmaps = false;

  const vsmPhysicalRt = new THREE.RenderTarget(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: vsmPhysicalDepthTex,
  });

  const vsmStateData = new Uint32Array(VSM_STATE_WORDS);
  const vsmStateAttr = new THREE.StorageBufferAttribute(vsmStateData, 1);
  const vsmStateNode = storage(vsmStateAttr, "uint", VSM_STATE_WORDS).toReadOnly();

  const vsmPageTableBytes = new Uint8Array(VSM_PAGE_TABLE_WORDS * 4);
  for (let k = 0; k < VSM_PAGE_TABLE_WORDS; k++) vsmPageTableBytes[k * 4] = 255;
  const vsmPageTableTex = new THREE.DataTexture(
    vsmPageTableBytes,
    VSM_VIRTUAL_PAGES,
    VSM_VIRTUAL_PAGES * VSM_CLIPMAP_COUNT,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  vsmPageTableTex.colorSpace = THREE.NoColorSpace;
  vsmPageTableTex.magFilter = THREE.NearestFilter;
  vsmPageTableTex.minFilter = THREE.NearestFilter;
  vsmPageTableTex.generateMipmaps = false;
  vsmPageTableTex.needsUpdate = true;

  const fallbackShadowTex = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  fallbackShadowTex.minFilter = THREE.LinearFilter;
  fallbackShadowTex.magFilter = THREE.LinearFilter;
  fallbackShadowTex.generateMipmaps = false;
  fallbackShadowTex.needsUpdate = true;

  const vsmDepthNode = texture(vsmPhysicalDepthTex);

  const uVsmMode = uniform(0);
  const uVsmRev = uniform(1);
  const uVsmCanopy = uniform(1);
  const uVsmBasisU = uniform(new THREE.Vector3(1, 0, 0));
  const uVsmBasisV = uniform(new THREE.Vector3(0, 0, 1));
  const uVsmCamPos = uniform(new THREE.Vector3(0, 0, 0));
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uVsmDepth = uniform(new THREE.Vector4(depthHalfM, 1 / (2 * depthHalfM), 0, 0));
  const uVsmOrigins = VSM_HALF_EXTENTS.map((_, i) =>
    uniform(new THREE.Vector4(-64, -64, VSM_PAGE_SIZES_M[i], 1 / VSM_PAGE_SIZES_M[i])),
  );
  const uWindTime = uniform(new THREE.Vector4(1, 0, 0, 1.5));
  const uOriginWorld = uniform(new THREE.Vector2(0, 0));

  const vsmDetail: BiomeVsmDetail = {
    ...DEFAULT_VSM_DETAIL,
    enabled: true,
    dynamicMode: "static",
    maxDirtyPagesPerFrame,
    canopyTransmittance: true,
  };

  const selectVsmOrigin = Fn(([clipF]: [Float]) =>
    select(
      clipF.lessThan(0.5),
      uVsmOrigins[0],
      select(
        clipF.lessThan(1.5),
        uVsmOrigins[1],
        select(clipF.lessThan(2.5), uVsmOrigins[2], select(clipF.lessThan(3.5), uVsmOrigins[3], uVsmOrigins[4])),
      ),
    ),
  );

  const evalVsmLookupFn = Fn(([posW, clipOffset]: [Vec3, Float]) => {
    const distV = length(posW.sub(uVsmCamPos)).toConst();
    const baseC = clamp(floor(log2(max(distV.mul(0.2), float(1.0)))), float(0), float(4)).toConst();
    const c = min(baseC.add(clipOffset), float(4.0)).toConst();
    const org = selectVsmOrigin(c).toConst();
    const pu = dot(posW, uVsmBasisU).mul(org.w).toConst();
    const pv = dot(posW, uVsmBasisV).mul(org.w).toConst();
    const wu = floor(pu).toConst();
    const wv = floor(pv).toConst();
    const inWin = wu
      .greaterThanEqual(org.x)
      .and(wu.lessThan(org.x.add(float(VSM_VIRTUAL_PAGES))))
      .and(wv.greaterThanEqual(org.y))
      .and(wv.lessThan(org.y.add(float(VSM_VIRTUAL_PAGES))))
      .toConst();
    const wrapU = uint(int(wu)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const wrapV = uint(int(wv)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)).toConst();
    const idx = uint(c).mul(uint(VSM_CLIP_PAGE_COUNT)).add(wrapV.mul(uint(VSM_VIRTUAL_PAGES))).add(wrapU).toConst();
    const word = vsmStateNode.element(select(inWin, idx, uint(0))).toConst();
    const resident = select(inWin.and(word.bitAnd(uint(VSM_FLAG_RESIDENT)).notEqual(uint(0))), float(1.0), float(0.0));
    const physSlot = word.shiftRight(uint(5)).bitAnd(uint(15)).mul(uint(32)).add(word.bitAnd(uint(31)));
    return vec4(float(physSlot), resident, pu.sub(wu), pv.sub(wv));
  });

  const sampleVsmAt = (posW: Vec3, extraBias: Float = float(0.0020)): THREE.Node<"vec2"> => {
    const useVsm = uVsmMode.greaterThan(0.5).toConst();
    const rev = uVsmRev.greaterThan(0.5).toConst();

    const l0 = evalVsmLookupFn(posW, float(0.0)).toConst();
    const l1 = evalVsmLookupFn(posW, float(1.0)).toConst();
    const use0 = l0.y.greaterThan(0.5).toConst();
    const hasWin = use0.or(l1.y.greaterThan(0.5)).toConst();
    const winSlotF = select(use0, l0.x, l1.x).toConst();
    const lu = clamp(select(use0, l0.z, l1.z), float(0.0), float(1.0)).toConst();
    const lv = clamp(select(use0, l0.w, l1.w), float(0.0), float(1.0)).toConst();
    const physSlotU = uint(winSlotF).toConst();
    const physX = physSlotU.bitAnd(uint(31)).toConst();
    const physY = physSlotU.shiftRight(uint(5)).toConst();
    const minPx = vec2(float(physX.mul(uint(VSM_PAGE_RES))), float(physY.mul(uint(VSM_PAGE_RES)))).toConst();
    const maxPx = minPx.add(float(VSM_PAGE_RES - 1)).toConst();
    const st = minPx.add(float(VSM_PAGE_BORDER)).add(vec2(lu, lv).mul(float(VSM_PAGE_ACTIVE_RES))).toConst();
    const zStd = uVsmDepth.x.sub(dot(posW, uSunDir)).mul(uVsmDepth.y).toConst();
    const zRec = select(rev, float(1.0).sub(zStd), zStd).toConst();
    const distV = length(posW.sub(uVsmCamPos)).toConst();
    const c0 = clamp(floor(log2(max(distV.mul(0.2), float(1.0)))), float(0), float(4)).toConst();
    const winC = select(use0, c0, min(c0.add(1.0), float(4.0))).toConst();
    const pageSizeV = select(
      winC.lessThan(0.5),
      float(1),
      select(winC.lessThan(1.5), float(2), select(winC.lessThan(2.5), float(4), select(winC.lessThan(3.5), float(8), float(16)))),
    ).toConst();
    const bias = extraBias
      .mul(0.26)
      .add(float(0.00018).mul(pageSizeV).mul(float(2.0).sub(clamp(uSunDir.y, float(0.15), float(1.0)))))
      .toConst();
    const inRange = select(useVsm.and(hasWin), float(1.0), float(0.0))
      .mul(step(float(0.002), zRec))
      .mul(step(zRec, float(0.998)))
      .toConst();

    // 9-tap quadratic B-spline PCF within physical tile gutters
    const ic = floor(st).toConst();
    const f = fract(st).toConst();
    const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5).toConst();
    const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x))).toConst();
    const wx2 = f.x.mul(f.x).mul(0.5).toConst();
    const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5).toConst();
    const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y))).toConst();
    const wy2 = f.y.mul(f.y).mul(0.5).toConst();

    const tapAt = (ox: number, oy: number): Float => {
      const clampedPx = clamp(ic.add(vec2(ox, oy)), minPx, maxPx);
      const zTex = textureLoad(vsmDepthNode, ivec2(clampedPx), int(0)).r.toConst();
      return select(rev, step(zTex, zRec.add(bias)), step(zRec.sub(bias), zTex));
    };

    const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
    const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
    const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
    const pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2)).toConst();

    // Animated world-locked wind shimmer for Beer-Lambert dappled canopy transmittance
    const wXZ = vec2(posW.x.add(uOriginWorld.x), posW.z.add(uOriginWorld.y)).toConst();
    const windSpd = clamp(uWindTime.w, float(0.2), float(4.5)).toConst();
    const shimScale = float(0.036).div(max(pageSizeV, float(1.0))).mul(clamp(windSpd.mul(0.45), float(0.2), float(1.25))).toConst();
    const luShim = clamp(
      lu.add(sin(uWindTime.z.mul(0.55).mul(windSpd).add(wXZ.x.mul(0.25))).mul(shimScale)),
      float(0.0),
      float(0.999),
    );
    const lvShim = clamp(
      lv.add(cos(uWindTime.z.mul(0.48).mul(windSpd).add(wXZ.y.mul(0.25))).mul(shimScale)),
      float(0.0),
      float(0.999),
    );

    const tx = uint(clamp(floor(luShim.mul(64.0)), float(0), float(63))).toConst();
    const ty = uint(clamp(floor(lvShim.mul(64.0)), float(0), float(63))).toConst();
    const tWordIdx = select(
      useVsm.and(uVsmCanopy.greaterThan(0.5)).and(hasWin),
      uint(VSM_PAGE_TABLE_WORDS).add(physSlotU.mul(uint(1024))).add(ty.mul(uint(16))).add(tx.shiftRight(uint(2))),
      uint(0),
    );
    const tWord = vsmStateNode.element(tWordIdx);
    const byteShift = tx.bitAnd(uint(3)).mul(uint(8));
    const canTrans = select(
      useVsm.and(uVsmCanopy.greaterThan(0.5)).and(hasWin),
      float(tWord.shiftRight(byteShift).bitAnd(uint(255))).div(255.0),
      float(0.0),
    );
    const vis = pcf.add(float(1.0).sub(pcf).mul(canTrans));

    return vec2(vis, inRange);
  };

  let vsmRenderer: BiomeVsmRenderer | null = null;
  let pendingCasters: Float32Array | null = null;
  let pendingStride = 10;
  let postShadowEnabled = false;
  let postShadowReversed = true;
  let postShadowBounds = { x0: -320, z0: -320, width: 640, depth: 640 };
  const dummyCascadeVP = new THREE.Matrix4();
  const _batchVP = new THREE.Matrix4();
  const _camPos = new THREE.Vector3();
  const _sunVec = new THREE.Vector3();
  let forceMarkFrames = 6;
  let burstFrames = 0;
  let frameTick = 0;
  let disposed = false;

  const postShadowView: BiomePostShadowView = {
    get vsmEnabled() {
      return postShadowEnabled;
    },
    vsmPhysicalDepthTex,
    vsmPageTableTex,
    vsmBasisU: uVsmBasisU.value,
    vsmBasisV: uVsmBasisV.value,
    vsmDepthInfo: uVsmDepth.value,
    vsmOrigins: uVsmOrigins.map((u) => u.value),
    cascadeSampleDepthTex: vsmPhysicalDepthTex,
    shadowTex: fallbackShadowTex,
    cascadeViewProj: dummyCascadeVP,
    cascadeResolution: VSM_PHYS_TEX_W,
    get bounds() {
      return postShadowBounds;
    },
    get cascadeReversedDepth() {
      return postShadowReversed;
    },
    get cascadeEnabled() {
      return postShadowEnabled;
    },
  };

  const ensureRenderer = (renderer: THREE.WebGPURenderer): BiomeVsmRenderer | null => {
    if (disposed) return null;
    if (!vsmRenderer) {
      const backend = renderer.backend as unknown as { device?: GPUDevice } | undefined;
      if (!backend?.device) return null;
      vsmRenderer = new BiomeVsmRenderer(backend.device, {
        depthHalfM,
        zAnchorHysteresisM: zHysteresisM,
      });
      if (pendingCasters) {
        vsmRenderer.setDynamicCasters(pendingCasters, pendingStride);
      }
    }
    return vsmRenderer;
  };

  return {
    postShadowView,
    vsmPhysicalDepthTex,
    vsmPageTableTex,
    vsmStateAttr,
    sampleVsmAt,
    sunAtRock(xz, yWorld) {
      if (!yWorld) return float(1.0);
      const s = sampleVsmAt(vec3(xz.x, yWorld.add(0.10), xz.y), float(0.0016));
      return mix(float(1.0), s.x, s.y);
    },
    sunAt3d(at, normal) {
      const ndotl = clamp(dot(normal, uSunDir), float(0.25), float(1.0));
      const s = sampleVsmAt(at.add(normal.mul(float(0.06).div(ndotl))).add(uSunDir.mul(0.03)), float(0.0014));
      return mix(float(1.0), s.x, s.y);
    },
    setDynamicCasters(trees, stride) {
      pendingCasters = trees;
      pendingStride = stride;
      vsmRenderer?.setDynamicCasters(trees, stride);
    },
    invalidateAll() {
      forceMarkFrames = 4;
      burstFrames = 12;
      vsmRenderer?.invalidateAll();
    },
    renderShadowPass(input) {
      if (disposed) return;
      const {
        renderer,
        worldObject,
        camera,
        sunDir,
        windDirX,
        windDirZ,
        windSpeed,
        timeS,
        originWorldX,
        originWorldZ,
        canopyTex,
        canopyBoundsLocal,
        sampleCanopyShelterLocal,
        sampleGroundYLocal,
        hiddenObjects,
        trees,
        rocks,
        flora,
        renderExtraShadowBatch,
      } = input;

      uWindTime.value.set(windDirX, windDirZ, timeS, windSpeed);
      uOriginWorld.value.set(originWorldX, originWorldZ);
      postShadowBounds = canopyBoundsLocal;

      if (sunDir[1] <= 0.04) {
        uVsmMode.value = 0;
        postShadowEnabled = false;
        return;
      }

      const vsm = ensureRenderer(renderer);
      if (!vsm) {
        uVsmMode.value = 0;
        postShadowEnabled = false;
        return;
      }

      const tSh0 = performance.now();
      const reversedDepth = Boolean(renderer.reversedDepthBuffer);
      postShadowReversed = reversedDepth;
      uVsmRev.value = reversedDepth ? 1 : 0;

      const backend = renderer.backend as unknown as {
        get?: (obj: unknown) => { texture?: GPUTexture; buffer?: GPUBuffer } | undefined;
      } | undefined;

      vsm.syncDynamicMode("static");
      if (vsm.needPhysInit) {
        const prevRt = renderer.getRenderTarget();
        renderer.setRenderTarget(vsmPhysicalRt);
        renderer.clear();
        renderer.setRenderTarget(vsm.vsmScratchDepthRt);
        renderer.clear();
        renderer.setRenderTarget(prevRt);
        vsm.markPhysInitialized();
        vsm.markScratchInitialized();
      }

      (renderer as unknown as { initTexture?: (t: THREE.Texture) => void }).initTexture?.(canopyTex);
      (renderer as unknown as { initTexture?: (t: THREE.Texture) => void }).initTexture?.(vsmPhysicalDepthTex);

      _sunVec.set(sunDir[0], sunDir[1], sunDir[2]).normalize();
      camera.updateMatrixWorld(false);
      camera.getWorldPosition(_camPos);

      const effDetail = burstFrames > 0 ? { ...vsmDetail, maxDirtyPagesPerFrame: Math.max(maxDirtyPagesPerFrame, 24) } : vsmDetail;
      if (burstFrames > 0) burstFrames--;
      const prep = vsm.beginFrame(camera, _sunVec, sampleGroundYLocal, effDetail, windSpeed, maxDistM);

      if (prep.batches.length > 0) {
        const visGuard = new VisibilityGuard();
        const prevOcc = trees.detail.occlusion;
        const prevFarMode = trees.detail.farMode;
        const prevNearPx = trees.detail.nearPx;
        const prevFarPx = trees.detail.farPx;
        const prevImpPx = trees.detail.impostorPx;
        const prevTreeRange = trees.detail.range;
        const prevRockRange = rocks.detail.rangeScale;
        const prevRockMinPx = rocks.detail.minScreenPx;
        const prevRockFrustumCull = rocks.detail.frustumCull;
        const prevFloraRange = flora.detail.rangeScale;
        const prevFloraMinPx = flora.detail.minScreenPx;
        const prevFloraFrustumCull = flora.detail.frustumCull;
        const prevFloraVis = flora.object.visible;
        const prevRt = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;

        try {
          visGuard.hideAll(hiddenObjects);
          trees.detail.occlusion = "off";
          trees.detail.farMode = "dabs";
          trees.detail.nearPx = 520;
          trees.detail.farPx = 180;
          trees.detail.impostorPx = 36;
          trees.detail.range = shadowTreeRangeM;
          rocks.detail.rangeScale = 1.6;
          rocks.detail.minScreenPx = 1.5;
          rocks.detail.frustumCull = true;
          trees.setShadowPass(true, _camPos);
          flora.object.visible = false;

          const basis = vsm.manager.basis;
          const bu = basis.basisU;
          const bv = basis.basisV;
          let uMin = Infinity;
          let uMax = -Infinity;
          let vMin = Infinity;
          let vMax = -Infinity;
          for (let bIdx = 0; bIdx < prep.batches.length; bIdx++) {
            const b = prep.batches[bIdx];
            const halfW = 4 * b.pageSize + 32;
            const cu = b.batchCenter[0] * bu[0] + b.batchCenter[1] * bu[1] + b.batchCenter[2] * bu[2];
            const cv = b.batchCenter[0] * bv[0] + b.batchCenter[1] * bv[1] + b.batchCenter[2] * bv[2];
            if (cu - halfW < uMin) uMin = cu - halfW;
            if (cu + halfW > uMax) uMax = cu + halfW;
            if (cv - halfW < vMin) vMin = cv - halfW;
            if (cv + halfW > vMax) vMax = cv + halfW;
          }
          const uc = 0.5 * (uMin + uMax);
          const vc = 0.5 * (vMin + vMax);
          const unionHalf = Math.max(64, 0.5 * Math.max(uMax - uMin, vMax - vMin));
          const ux = bu[0] * uc + bv[0] * vc + basis.sunDir[0] * basis.zAnchor;
          const uy = bu[1] * uc + bv[1] * vc + basis.sunDir[1] * basis.zAnchor;
          const uz = bu[2] * uc + bv[2] * vc + basis.sunDir[2] * basis.zAnchor;
          const fovDeg = Math.min(166, Math.max(88, (2 * Math.atan(unionHalf / 110) * 180) / Math.PI));
          const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
          const camDist = Math.max(160, unionHalf / tanHalf + 64);

          const cullCam = vsm.vsmCullCamera;
          cullCam.fov = fovDeg;
          cullCam.aspect = 1;
          cullCam.near = 1;
          cullCam.far = camDist + unionHalf + 400;
          cullCam.position.set(ux + _sunVec.x * camDist, uy + _sunVec.y * camDist, uz + _sunVec.z * camDist);
          cullCam.up.set(0, 1, 0);
          if (Math.hypot(_sunVec.x, _sunVec.z) < 0.01) cullCam.up.set(0, 0, -1);
          cullCam.lookAt(ux, uy, uz);
          cullCam.updateMatrixWorld(true);
          cullCam.updateProjectionMatrix();

          rocks.update(renderer, cullCam);
          trees.update(renderer, cullCam, timeS, true);

          const physGpu = backend?.get?.(vsmPhysicalDepthTex)?.texture ?? null;
          const scratchGpu = backend?.get?.(vsm.vsmScratchDepthTex)?.texture ?? null;
          const canopyGpu = backend?.get?.(canopyTex)?.texture ?? null;
          const anchorGroundY = sampleGroundYLocal(_camPos.x, _camPos.z);

          for (let bIdx = 0; bIdx < prep.batches.length; bIdx++) {
            const batch = prep.batches[bIdx];
            configureVsmBatchOrthoCamera({
              camera: vsm.vsmOrthoCamera,
              basis: vsm.manager.basis,
              batchCenter: batch.batchCenter,
              halfBatchWidth: 4 * batch.pageSize,
              reversedDepth,
              depthHalfM,
              outViewProj: _batchVP,
            });
            renderer.autoClear = true;
            renderer.setRenderTarget(vsm.vsmScratchDepthRt);
            renderer.clear();
            renderer.render(worldObject, vsm.vsmOrthoCamera);
            renderer.setRenderTarget(prevRt);
            if (renderExtraShadowBatch) {
              renderExtraShadowBatch(vsm.vsmScratchDepthTex, vsm.vsmOrthoCamera, reversedDepth, batch.clip);
            }

            if (physGpu && scratchGpu && canopyGpu) {
              vsm.commitBatchTiles({
                scratchGpuTex: scratchGpu,
                physGpuTex: physGpu,
                canopyGpuTex: canopyGpu,
                batch,
                reversedDepth,
                canopyBounds: canopyBoundsLocal,
                anchorGroundY,
                canopyTransmittance: true,
                sampleCanopyShelter: sampleCanopyShelterLocal,
              });
            } else {
              for (let tIdx = 0; tIdx < batch.tiles.length; tIdx++) {
                const sl = vsm.manager.slots[batch.tiles[tIdx].slotIndex];
                if (sl) sl.dirty = true;
              }
            }
          }
        } finally {
          renderer.autoClear = prevAutoClear;
          renderer.setRenderTarget(prevRt);
          trees.setShadowPass(false);
          flora.object.visible = prevFloraVis;
          trees.detail.occlusion = prevOcc;
          trees.detail.farMode = prevFarMode;
          trees.detail.nearPx = prevNearPx;
          trees.detail.farPx = prevFarPx;
          trees.detail.impostorPx = prevImpPx;
          trees.detail.range = prevTreeRange;
          rocks.detail.rangeScale = prevRockRange;
          rocks.detail.minScreenPx = prevRockMinPx;
          rocks.detail.frustumCull = prevRockFrustumCull;
          flora.detail.rangeScale = prevFloraRange;
          flora.detail.minScreenPx = prevFloraMinPx;
          flora.detail.frustumCull = prevFloraFrustumCull;
          visGuard.restore();
        }
      }

      const tShadowMs = performance.now() - tSh0;
      const threeStateGpuBuf = backend?.get?.(vsmStateAttr)?.buffer ?? null;
      vsm.syncBuffersToThree(
        threeStateGpuBuf,
        vsmStateData,
        vsmStateAttr,
        vsmPageTableTex,
        tShadowMs,
        "shaded",
      );

      const basis = vsm.manager.basis;
      uVsmMode.value = 1;
      postShadowEnabled = true;
      uVsmCamPos.value.copy(_camPos);
      uSunDir.value.set(basis.sunDir[0], basis.sunDir[1], basis.sunDir[2]).normalize();
      uVsmBasisU.value.set(basis.basisU[0], basis.basisU[1], basis.basisU[2]);
      uVsmBasisV.value.set(basis.basisV[0], basis.basisV[1], basis.basisV[2]);
      uVsmDepth.value.set(basis.zAnchor + depthHalfM, 1 / (2 * depthHalfM), 1, 0);
      for (let c = 0; c < uVsmOrigins.length; c++) {
        uVsmOrigins[c].value.set(
          vsm.manager.originsU[c],
          vsm.manager.originsV[c],
          VSM_PAGE_SIZES_M[c],
          1 / VSM_PAGE_SIZES_M[c],
        );
      }
    },
    markVisiblePages(input) {
      if (disposed || !vsmRenderer || input.sunDir[1] <= 0.04) return;
      frameTick++;
      if (forceMarkFrames > 0) forceMarkFrames--;

      const { renderer, worldObject, depthScene, camera, hiddenObjects } = input;
      const backend = renderer.backend as unknown as {
        get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
      } | undefined;
      const reversedDepth = Boolean(renderer.reversedDepthBuffer);

      if (vsmRenderer.needMarkDepthInit) {
        const prevRt = renderer.getRenderTarget();
        renderer.setRenderTarget(vsmRenderer.vsmMarkDepthRt);
        renderer.clear();
        renderer.setRenderTarget(prevRt);
        vsmRenderer.markMarkDepthInitialized();
      }

      camera.updateMatrixWorld(false);
      camera.getWorldPosition(_camPos);

      const prevRt = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      if (depthScene) {
        try {
          renderer.autoClear = true;
          renderer.setRenderTarget(vsmRenderer.vsmMarkDepthRt);
          renderer.clear();
          renderer.render(depthScene, camera);
        } finally {
          renderer.setRenderTarget(prevRt);
          renderer.autoClear = prevAutoClear;
        }
      } else {
        const visGuard = new VisibilityGuard();
        try {
          visGuard.hideAll(hiddenObjects);
          renderer.autoClear = true;
          renderer.setRenderTarget(vsmRenderer.vsmMarkDepthRt);
          renderer.clear();
          renderer.render(worldObject, camera);
        } finally {
          renderer.setRenderTarget(prevRt);
          renderer.autoClear = prevAutoClear;
          visGuard.restore();
        }
      }

      const vsmMarkGpu = backend?.get?.(vsmRenderer.vsmMarkDepthTex)?.texture ?? null;
      vsmRenderer.dispatchMarkPages(vsmMarkGpu, camera, reversedDepth, false, maxDistM);
    },
    getMarkDepthTexture() {
      return !disposed && vsmRenderer ? vsmRenderer.vsmMarkDepthTex : null;
    },
    getStats() {
      return vsmRenderer ? vsmRenderer.getStats(postShadowEnabled) : null;
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      const rc = vsmRenderer ? vsmRenderer.getGpuResourceCounts() : { buffers: 0, textures: 0, querySets: 0 };
      return {
        buffers: 1 + rc.buffers,
        textures: 3 + rc.textures,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      vsmRenderer?.dispose();
      vsmRenderer = null;
      vsmPhysicalRt.dispose();
      vsmPhysicalDepthTex.dispose();
      vsmStateAttr.dispose?.();
      vsmPageTableTex.dispose();
      fallbackShadowTex.dispose();
    },
  };
}
