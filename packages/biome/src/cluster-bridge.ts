// Bridge between `webgpu-biome` (`THREE.WebGPURenderer` / TSL `scenePass`) and raw WebGPU `webgpu-clusters`:
//   - Renders `cliff` & `erratic` macro rocks via `ClusterRenderer.renderOffscreen(...)` (linear HDR + reversed-Z depth).
//   - Composites color + `@builtin(frag_depth)` cleanly into Three.js scenes via `THREE.ExternalTexture`.
//   - Folds the cluster Hi-Z pyramid into `depthRt` (`depthTex`) before `trees.setDepthTexture(...)`.
//   - Drives the orthographic sun-shadow DAG cut (`renderShadowCut`) into `BiomeShadows.cascadeRenderDepthTex`.

import * as THREE from "three/webgpu";
import {
  clamp,
  float,
  floor,
  int,
  ivec2,
  positionLocal,
  screenCoordinate,
  select,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import {
  type ClusterBiomeEnvironment,
  type ClusterFrameStats,
  type ClusterInstanceTransform,
  ClusterRenderer,
  type ParsedCmesh,
  acquireDefaultRockCmesh,
  buildProceduralUnitRockCmesh,
} from "webgpu-clusters";
import { type RockScanArrays, type RockSpecies, acquireRockScanArrays } from "webgpu-rocks";
import { type BiomeClusterDetail } from "./detail.ts";
import { type BiomeShadows } from "./shadows.ts";
import { buildClusterRockMaterials } from "./cluster-rocks.ts";

export interface ClusterBridgeRenderEnv {
  biomeEnv: ClusterBiomeEnvironment;
  sunDir: readonly [number, number, number];
  skyLut: THREE.Texture;
  shadowMap: THREE.Texture;
  cascadeDepthTex: THREE.DepthTexture | null;
  vsmPageTableTex?: THREE.Texture | null;
}

export interface BiomeClusterBridgeOptions {
  species: readonly RockSpecies[];
  instances: readonly ClusterInstanceTransform[];
  lodDistance: number;
  scans?: boolean;
}

export interface BiomeClusterBridge {
  readonly mesh: THREE.Mesh;
  readonly ready: Promise<boolean>;
  setEnabled(enabled: boolean): void;
  getEnabled(): boolean;
  setInstances(instances: readonly ClusterInstanceTransform[]): void;
  getInstanceCount(): number;
  getStats(): ClusterFrameStats | null;
  renderShadowCascade(
    renderer: THREE.WebGPURenderer,
    shadows: BiomeShadows,
    detail: BiomeClusterDetail,
  ): void;
  renderShadowBatch(
    renderer: THREE.WebGPURenderer,
    targetDepthTex: THREE.DepthTexture,
    orthoCamera: THREE.OrthographicCamera,
    reversedDepth: boolean,
    detail: BiomeClusterDetail,
    resolution?: number,
  ): void;
  renderMainAndFoldHiZ(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    env: ClusterBridgeRenderEnv,
    detail: BiomeClusterDetail,
    depthTexForTrees: THREE.DepthTexture | null,
  ): void;
  dispose(): void;
}

type BackendAccess = {
  device?: GPUDevice;
  get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
};

const _drawSize = new THREE.Vector2();

function gpuTexOf(renderer: THREE.WebGPURenderer, tex: THREE.Texture | null | undefined, init = false): GPUTexture | null {
  if (!tex) return null;
  if (init) {
    (renderer as unknown as { initTexture?: (t: THREE.Texture) => void }).initTexture?.(tex);
  }
  const backend = renderer.backend as unknown as BackendAccess | undefined;
  return backend?.get?.(tex)?.texture ?? null;
}

/**
 * Create the WebGPU bridge integrating `ClusterRenderer` (`cliff` & `erratic` rocks) into `webgpu-biome`.
 */
export function createBiomeClusterBridge(opts: BiomeClusterBridgeOptions): BiomeClusterBridge {
  let instances = opts.instances.slice();
  const materials = buildClusterRockMaterials(opts.species);
  const useScans = opts.scans !== false;

  // Placeholder 1x1 textures matching ExternalTexture formats (`rgba16float` color, `r32float` reversed-Z depth).
  const placeholderColor = new THREE.DataTexture(new Uint16Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderColor.minFilter = THREE.NearestFilter;
  placeholderColor.magFilter = THREE.NearestFilter;
  placeholderColor.generateMipmaps = false;
  placeholderColor.needsUpdate = true;

  const placeholderDepth = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
  placeholderDepth.minFilter = THREE.NearestFilter;
  placeholderDepth.magFilter = THREE.NearestFilter;
  placeholderDepth.generateMipmaps = false;
  placeholderDepth.needsUpdate = true;

  const colorTexNode = texture(placeholderColor);
  const depthTexNode = texture(placeholderDepth);
  const uClusterSize = uniform(new THREE.Vector2(1, 1));
  const uReversedDepth = uniform(1);

  const compositeGeo = new THREE.BufferGeometry();
  compositeGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  compositeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const compositeMat = new THREE.MeshBasicNodeMaterial();
  compositeMat.side = THREE.DoubleSide;
  compositeMat.depthTest = true;
  compositeMat.depthWrite = true;
  compositeMat.toneMapped = true;
  compositeMat.vertexNode = vec4(positionLocal.xy, 0.0, 1.0);

  const pxNode = ivec2(clamp(floor(screenCoordinate.xy), vec2(0, 0), uClusterSize.sub(1)));
  const colSample = textureLoad(colorTexNode, pxNode, int(0));
  const revDepthSample = textureLoad(depthTexNode, pxNode, int(0)).r;
  compositeMat.colorNode = colSample.rgb;
  compositeMat.maskNode = colSample.a.greaterThanEqual(float(0.5));
  compositeMat.depthNode = select(uReversedDepth.greaterThan(0.5), revDepthSample, float(1.0).sub(revDepthSample));

  const mesh = new THREE.Mesh(compositeGeo, compositeMat);
  mesh.name = "biome-cluster-rocks-composite";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;

  let enabled = true;
  let disposed = false;
  let clusterRenderer: ClusterRenderer | null = null;
  let loadedMesh: ParsedCmesh | null = null;
  let fallbackMesh: ParsedCmesh | null = null;
  let activeMeshUploaded: ParsedCmesh | null = null;
  let instancesDirty = true;

  let scanHandle: { arrays: RockScanArrays; release(): void } | null = null;
  let boundExtColorGpu: GPUTexture | null = null;
  let boundExtDepthGpu: GPUTexture | null = null;
  let extColorTex: THREE.ExternalTexture | null = null;
  let extDepthTex: THREE.ExternalTexture | null = null;

  let lastSkyVersion = -1;
  let lastShadowVersion = -1;
  let lastVsmPtVersion = -1;
  let lastAlbedoVersion = -1;
  let lastNormalVersion = -1;

  const cmeshPromise = acquireDefaultRockCmesh().then((cm) => {
    if (disposed || !cm) return false;
    loadedMesh = cm;
    if (clusterRenderer && activeMeshUploaded !== cm) {
      clusterRenderer.uploadMesh(cm);
      activeMeshUploaded = cm;
    }
    return true;
  });

  const scanPromise = useScans
    ? acquireRockScanArrays().then((handle) => {
        if (disposed) {
          handle?.release();
          return false;
        }
        scanHandle = handle;
        return Boolean(handle);
      })
    : Promise.resolve(true);

  const ready = Promise.all([cmeshPromise, scanPromise]).then(() => !disposed);

  const ensureGpu = (renderer: THREE.WebGPURenderer): ClusterRenderer | null => {
    if (disposed || !enabled || instances.length === 0) return null;
    const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device;
    if (!dev) return null;

    if (!clusterRenderer) {
      clusterRenderer = new ClusterRenderer(dev, {
        maxQueueItems: 262_144,
        maxVisibleClusters: 262_144,
        maxSwClusters: 196_608,
        enableTimestamps: true,
      });
      clusterRenderer.setMaterials(materials);
    }

    const desiredMesh = loadedMesh ?? (fallbackMesh ??= buildProceduralUnitRockCmesh({ seed: 77 }));
    if (activeMeshUploaded !== desiredMesh) {
      clusterRenderer.uploadMesh(desiredMesh);
      activeMeshUploaded = desiredMesh;
    }
    if (instancesDirty) {
      clusterRenderer.setInstances(instances);
      instancesDirty = false;
    }
    return clusterRenderer;
  };

  return {
    mesh,
    ready,

    setEnabled(next: boolean): void {
      enabled = Boolean(next);
      if (!enabled) {
        mesh.visible = false;
        colorTexNode.value = placeholderColor;
        depthTexNode.value = placeholderDepth;
        extColorTex?.dispose();
        extColorTex = null;
        extDepthTex?.dispose();
        extDepthTex = null;
        boundExtColorGpu = null;
        boundExtDepthGpu = null;
        clusterRenderer?.dispose();
        clusterRenderer = null;
        activeMeshUploaded = null;
        instancesDirty = true;
      } else if (instances.length === 0) {
        mesh.visible = false;
      }
    },

    getEnabled(): boolean {
      return enabled;
    },

    setInstances(next: readonly ClusterInstanceTransform[]): void {
      instances = next.slice();
      instancesDirty = true;
      if (instances.length === 0) mesh.visible = false;
    },

    getInstanceCount(): number {
      return instances.length;
    },

    getStats(): ClusterFrameStats | null {
      return enabled && instances.length > 0 && clusterRenderer ? clusterRenderer.getStats() : null;
    },

    renderShadowCascade(renderer, shadows, detail): void {
      if (!enabled || instances.length === 0) return;
      const cr = ensureGpu(renderer);
      if (!cr) return;
      const cascGpu = gpuTexOf(renderer, shadows.cascadeRenderDepthTex, false);
      if (!cascGpu) return;
      cr.renderShadowCut(
        shadows.cascadeCamera,
        {
          depthView: cascGpu.createView(),
          depthFormat: "depth32float",
          width: shadows.cascadeResolution,
          height: shadows.cascadeResolution,
          loadDepth: true,
          reversedDepth: shadows.cascadeReversedDepth,
        },
        {
          errorTexels: detail.shadowErrorTexels,
          enableFrustumCull: true,
        },
      );
    },

    renderShadowBatch(renderer, targetDepthTex, orthoCamera, reversedDepth, detail, resolution = 1024): void {
      if (!enabled || instances.length === 0) return;
      const cr = ensureGpu(renderer);
      if (!cr) return;
      const tgtGpu = gpuTexOf(renderer, targetDepthTex, false);
      if (!tgtGpu) return;
      cr.renderShadowCut(
        orthoCamera,
        {
          depthView: tgtGpu.createView(),
          depthFormat: "depth32float",
          width: resolution,
          height: resolution,
          loadDepth: true,
          reversedDepth,
        },
        {
          errorTexels: detail.shadowErrorTexels,
          enableFrustumCull: true,
        },
      );
    },

    renderMainAndFoldHiZ(renderer, camera, env, detail, depthTexForTrees): void {
      if (!enabled || instances.length === 0) {
        mesh.visible = false;
        return;
      }
      const cr = ensureGpu(renderer);
      if (!cr) {
        mesh.visible = false;
        return;
      }

      renderer.getDrawingBufferSize(_drawSize);
      const drawW = Math.max(1, Math.round(_drawSize.x));
      const drawH = Math.max(1, Math.round(_drawSize.y));

      // Upload/sync Three.js biome textures into GPU when versions advance.
      if (env.skyLut.version !== lastSkyVersion) {
        lastSkyVersion = env.skyLut.version;
        gpuTexOf(renderer, env.skyLut, true);
      } else {
        gpuTexOf(renderer, env.skyLut, false);
      }
      if (env.shadowMap.version !== lastShadowVersion) {
        lastShadowVersion = env.shadowMap.version;
        gpuTexOf(renderer, env.shadowMap, true);
      } else {
        gpuTexOf(renderer, env.shadowMap, false);
      }

      if (env.vsmPageTableTex) {
        if (env.vsmPageTableTex.version !== lastVsmPtVersion) {
          lastVsmPtVersion = env.vsmPageTableTex.version;
          gpuTexOf(renderer, env.vsmPageTableTex, true);
        } else {
          gpuTexOf(renderer, env.vsmPageTableTex, false);
        }
      }

      let albedoGpu: GPUTexture | null = null;
      let normalGpu: GPUTexture | null = null;
      if (scanHandle) {
        const albTex = scanHandle.arrays.albedo;
        const nrmTex = scanHandle.arrays.normal;
        const albInit = albTex.version !== lastAlbedoVersion;
        const nrmInit = nrmTex.version !== lastNormalVersion;
        lastAlbedoVersion = albTex.version;
        lastNormalVersion = nrmTex.version;
        albedoGpu = gpuTexOf(renderer, albTex, albInit);
        normalGpu = gpuTexOf(renderer, nrmTex, nrmInit);
      }

      const skyGpu = gpuTexOf(renderer, env.skyLut, false);
      const shadowGpu = gpuTexOf(renderer, env.shadowMap, false);
      const cascadeGpu = gpuTexOf(renderer, env.cascadeDepthTex, false);
      const vsmPtGpu = gpuTexOf(renderer, env.vsmPageTableTex ?? null, false);

      cr.setBiomeTextures({
        rockAlbedoArray: albedoGpu,
        rockNormalArray: normalGpu,
        skyLut: skyGpu,
        shadowMap: shadowGpu,
        cascadeDepth: cascadeGpu,
        vsmPageTable: vsmPtGpu,
      });

      const scansReady = Boolean(scanHandle && albedoGpu && normalGpu);
      cr.setBiomeEnvironment({
        ...env.biomeEnv,
        useBiomePbr: true,
        useScans: scansReady,
        useSkyLut: Boolean(skyGpu),
        useShadowMap: Boolean(shadowGpu),
        useCascade: Boolean(env.biomeEnv.useCascade && cascadeGpu),
        useVsm: Boolean(env.biomeEnv.useVsm && vsmPtGpu && cascadeGpu),
        scanMeans: scanHandle?.arrays.meanLuminance,
        lodDistance: opts.lodDistance,
      });

      cr.setFreezeCullingCamera(detail.freezeCulling);

      const out = cr.renderOffscreen(camera, drawW, drawH, {
        tau: detail.tau,
        debugMode: detail.debugMode,
        enableHiZ: detail.enableHiZ,
        swThresholdPx: detail.swThresholdPx,
        forceHwOnly: detail.forceHwOnly,
        sunDir: env.sunDir,
        sunIntensity: env.biomeEnv.sunIntensity ?? 1.0,
        buildHiZ: Boolean(depthTexForTrees),
      });

      if (!out) {
        mesh.visible = false;
        return;
      }

      uReversedDepth.value = renderer.reversedDepthBuffer ? 1 : 0;
      uClusterSize.value.set(out.width, out.height);

      if (out.colorTex !== boundExtColorGpu) {
        extColorTex?.dispose();
        const nextExtColor = new THREE.ExternalTexture(out.colorTex);
        nextExtColor.format = THREE.RGBAFormat;
        nextExtColor.type = THREE.HalfFloatType;
        nextExtColor.minFilter = THREE.NearestFilter;
        nextExtColor.magFilter = THREE.NearestFilter;
        nextExtColor.generateMipmaps = false;
        nextExtColor.needsUpdate = true;
        extColorTex = nextExtColor;
        boundExtColorGpu = out.colorTex;
        colorTexNode.value = nextExtColor;
      }

      if (out.depthTex !== boundExtDepthGpu) {
        extDepthTex?.dispose();
        const nextExtDepth = new THREE.ExternalTexture(out.depthTex);
        nextExtDepth.format = THREE.RedFormat;
        nextExtDepth.type = THREE.FloatType;
        nextExtDepth.minFilter = THREE.NearestFilter;
        nextExtDepth.magFilter = THREE.NearestFilter;
        nextExtDepth.generateMipmaps = false;
        nextExtDepth.needsUpdate = true;
        extDepthTex = nextExtDepth;
        boundExtDepthGpu = out.depthTex;
        depthTexNode.value = nextExtDepth;
      }

      mesh.visible = true;

      if (depthTexForTrees) {
        const treeDepthGpu = gpuTexOf(renderer, depthTexForTrees, false);
        if (treeDepthGpu) {
          const dw = (depthTexForTrees.image as { width?: number })?.width ?? 256;
          const dh = (depthTexForTrees.image as { height?: number })?.height ?? 128;
          cr.compositeHiZIntoDepth(treeDepthGpu.createView(), dw, dh, {
            depthFormat: "depth32float",
            reversedDepth: Boolean(renderer.reversedDepthBuffer),
          });
        }
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      mesh.visible = false;
      extColorTex?.dispose();
      extColorTex = null;
      extDepthTex?.dispose();
      extDepthTex = null;
      boundExtColorGpu = null;
      boundExtDepthGpu = null;
      placeholderColor.dispose();
      placeholderDepth.dispose();
      compositeGeo.dispose();
      compositeMat.dispose();
      scanHandle?.release();
      scanHandle = null;
      clusterRenderer?.dispose();
      clusterRenderer = null;
    },
  };
}
