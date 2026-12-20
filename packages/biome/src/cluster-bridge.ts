// Bridge between `webgpu-biome` (`THREE.WebGPURenderer` / TSL `scenePass`) and raw WebGPU `webgpu-clusters`:
//   - Renders `cliff` & `erratic` macro rocks via `ClusterRenderer.renderOffscreen(...)` (linear HDR + reversed-Z depth).
//   - Composites color + `@builtin(frag_depth)` cleanly into Three.js scenes via `THREE.ExternalTexture`.
//   - Folds the cluster Hi-Z pyramid into `depthRt` (`depthTex`) before `trees.setDepthTexture(...)`.
//   - Drives the orthographic sun-shadow DAG cut (`renderShadowCut`) into `BiomeShadows.cascadeRenderDepthTex`.

import * as THREE from "three/webgpu";
import {
  attribute,
  clamp,
  dot,
  float,
  floor,
  int,
  ivec2,
  max,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  screenCoordinate,
  select,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  type ClusterBiomeEnvironment,
  type ClusterFrameStats,
  type ClusterGpuResourceCounts,
  type ClusterInstanceTransform,
  ClusterRenderer,
  type ClusterRockMaterial,
  type ClusterShadowFilter,
  type ClusterTreeMaterial,
  type ParsedCmesh,
  acquireRockArchetypeCmeshes,
  acquireTreeArchetypeCmeshes,
  buildProceduralRockArchetypeCmeshes,
  buildProceduralTreeArchetypeCmeshes,
  extractCoarsestCmeshGeometry,
  getRockArchetypeAssetBytes,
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
  treeInstances?: readonly ClusterInstanceTransform[];
  treeMaterials?: readonly ClusterTreeMaterial[];
  /** Optional custom per-variant `.cmesh` prototypes (trunks + SGGX voxel crowns); skips default 10-mesh load. */
  customTreeMeshes?: readonly ParsedCmesh[];
  voxelTreesEnabled?: boolean;
  lodDistance: number;
  scans?: boolean;
}

export interface ClusterBridgeAssetMetrics {
  rockBytes: number;
  treeBytes: number;
  treeLoadMs: number;
  meshUploadMs: number;
  rockInstanceCount: number;
  treeInstanceCount: number;
}

export interface CustomClusterRockAssets {
  readonly meshes: readonly ParsedCmesh[];
  readonly materials: readonly ClusterRockMaterial[];
  /** Externally owned `texture_2d_array` (not destroyed by `clusterBridge.dispose()`). */
  readonly albedoArray: GPUTexture;
  /** Externally owned `texture_2d_array` (not destroyed by `clusterBridge.dispose()`). */
  readonly normalArray: GPUTexture;
}

export interface BiomeClusterBridge {
  readonly mesh: THREE.Mesh;
  readonly reflectionGroup: THREE.Group;
  readonly ready: Promise<boolean>;
  setEnabled(enabled: boolean): void;
  setVoxelTreesEnabled(enabled: boolean): void;
  getEnabled(): boolean;
  getVoxelTreesEnabled(): boolean;
  setInstances(instances: readonly ClusterInstanceTransform[]): void;
  setTreeInstances(instances: readonly ClusterInstanceTransform[]): void;
  setTreeMaterials(materials: readonly ClusterTreeMaterial[]): void;
  setCustomRockAssets(assets: CustomClusterRockAssets | null): void;
  setCustomTreeMeshes(meshes: readonly ParsedCmesh[] | null): void;
  setBoneTransformsBuffer(buffer: GPUBuffer | null, boneCount: number): void;
  setVoxelHandoff(
    start: number,
    end: number,
    active: boolean,
    opts?: { distanceDriven?: boolean; farStart?: number; farEnd?: number },
  ): void;
  setReflectionClip(
    enabledForPass: boolean,
    clipY: number,
    sunDir?: THREE.Vector3,
    sunTint?: THREE.Vector3,
    shadeTint?: THREE.Vector3,
  ): void;
  getInstanceCount(): number;
  getStats(): ClusterFrameStats | null;
  getAssetMetrics(): ClusterBridgeAssetMetrics;
  getGpuResourceCounts(): ClusterGpuResourceCounts;
  /** Returns `true` once after lazy tree `.cmesh` assets finish loading so VSM/cascade shadows can refresh. */
  consumeTreeAssetsDirty(): boolean;
  renderShadowCascade(
    renderer: THREE.WebGPURenderer,
    shadows: BiomeShadows,
    detail: BiomeClusterDetail,
    shadowFilter?: ClusterShadowFilter,
  ): void;
  renderShadowBatch(
    renderer: THREE.WebGPURenderer,
    targetDepthTex: THREE.DepthTexture,
    orthoCamera: THREE.OrthographicCamera,
    reversedDepth: boolean,
    detail: BiomeClusterDetail,
    resolution?: number,
    shadowFilter?: ClusterShadowFilter,
  ): void;
  renderMainAndFoldHiZ(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    env: ClusterBridgeRenderEnv,
    detail: BiomeClusterDetail,
    depthTexForTrees: THREE.DepthTexture | null,
    occluderDepthTex?: THREE.DepthTexture | null,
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
  const extSrc = (tex as unknown as { sourceTexture?: GPUTexture }).sourceTexture;
  if (extSrc) return extSrc;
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
  let rockInstances = opts.instances.slice();
  let treeInstances = opts.treeInstances ? opts.treeInstances.slice() : [];
  let treeMaterials: ClusterTreeMaterial[] = opts.treeMaterials ? opts.treeMaterials.slice() : [];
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

  // Coarsest-LOD planar water reflection proxies for all 4 rock archetypes.
  const reflectionGroup = new THREE.Group();
  reflectionGroup.name = "biome-cluster-rocks-reflection";
  reflectionGroup.visible = false;
  const uReflClipY = uniform(-1e6);
  const uReflSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4));
  const uReflSunTint = uniform(new THREE.Vector3(1.1, 1.0, 0.9));
  const uReflShadeTint = uniform(new THREE.Vector3(0.32, 0.36, 0.42));
  const reflMat = new THREE.MeshBasicNodeMaterial();
  reflMat.side = THREE.FrontSide;
  reflMat.depthTest = true;
  reflMat.depthWrite = true;
  reflMat.toneMapped = true;
  reflMat.maskNode = positionWorld.y.greaterThanEqual(uReflClipY);
  {
    const aCol = attribute("aReflColor", "vec3");
    const nDotL = clamp(dot(normalWorld, uReflSunDir).mul(0.7).add(0.3), float(0.0), float(1.0));
    const skyFill = mix(float(0.45), float(0.95), clamp(normalWorld.y.mul(0.5).add(0.5), float(0.0), float(1.0)));
    const lit = aCol.mul(uReflShadeTint.mul(skyFill).add(uReflSunTint.mul(nDotL.mul(0.85))));
    reflMat.colorNode = vec4(max(lit, vec3(0.0)), float(1.0));
  }

  let rocksEnabled = true;
  let voxelTreesEnabled = Boolean(opts.voxelTreesEnabled);
  let disposed = false;
  let clusterRenderer: ClusterRenderer | null = null;
  let loadedRockMeshes: readonly ParsedCmesh[] | null = null;
  let fallbackRockMeshes: readonly ParsedCmesh[] | null = null;
  let customRockAssets: CustomClusterRockAssets | null = null;
  let rockMaterialsDirty = false;
  let loadedTreeMeshes: readonly ParsedCmesh[] | null = opts.customTreeMeshes ? opts.customTreeMeshes.slice() : null;
  let customTreeMeshesActive = Boolean(opts.customTreeMeshes && opts.customTreeMeshes.length > 0);
  let fallbackTreeMeshes: readonly ParsedCmesh[] | null = null;
  let treeAssetBytes = 0;
  let treeAssetLoadMs = 0;
  let meshUploadMs = 0;
  let treeAssetLoadStarted = customTreeMeshesActive;
  let treeAssetLoadSettled = customTreeMeshesActive;
  let treeAssetsShadowDirty = false;
  let treeMaterialsDirty = treeMaterials.length > 0;
  let pendingBoneBuf: GPUBuffer | null = null;
  let pendingBoneCount = 0;
  let voxelHandoff: {
    start: number;
    end: number;
    active: boolean;
    distanceDriven?: boolean;
    farStart?: number;
    farEnd?: number;
  } = { start: 111, end: 133, active: false };
  let activeMeshSig = "";
  let instancesDirty = true;
  let reflectionDirty = true;
  let reflectionGeos: THREE.BufferGeometry[] = [];
  const _reflPos = new THREE.Vector3();
  const _reflQuat = new THREE.Quaternion();
  const _reflScale = new THREE.Vector3();
  const _reflMat4 = new THREE.Matrix4();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const clearReflectionProxies = () => {
    while (reflectionGroup.children.length > 0) {
      const child = reflectionGroup.children[0];
      reflectionGroup.remove(child);
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
    }
    for (let i = 0; i < reflectionGeos.length; i++) {
      reflectionGeos[i].dispose();
    }
    reflectionGeos = [];
  };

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

  const ensureTreeAssetsLoading = (): Promise<boolean> => {
    if (treeAssetLoadStarted) return treeCmeshPromise;
    treeAssetLoadStarted = true;
    treeCmeshPromise = acquireTreeArchetypeCmeshes().then((res) => {
      treeAssetLoadSettled = true;
      if (disposed || !res || res.meshes.length === 0) {
        activeMeshSig = "";
        instancesDirty = true;
        treeAssetsShadowDirty = true;
        return false;
      }
      loadedTreeMeshes = res.meshes;
      treeAssetBytes = res.totalBytes;
      treeAssetLoadMs = res.loadMs;
      activeMeshSig = "";
      instancesDirty = true;
      treeAssetsShadowDirty = true;
      return true;
    });
    return treeCmeshPromise;
  };
  let treeCmeshPromise: Promise<boolean> = Promise.resolve(false);
  if (voxelTreesEnabled) {
    ensureTreeAssetsLoading();
  }

  const cmeshPromise = acquireRockArchetypeCmeshes().then((cms) => {
    if (disposed || !cms || cms.length === 0) return false;
    loadedRockMeshes = cms;
    reflectionDirty = true;
    activeMeshSig = "";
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

  const ready = Promise.all([cmeshPromise, scanPromise, treeCmeshPromise]).then(() => !disposed);

  const treesReadyForGpu = (): boolean =>
    voxelTreesEnabled && (loadedTreeMeshes !== null || treeAssetLoadSettled);

  const activeInstanceCount = (): number =>
    (rocksEnabled ? rockInstances.length : 0) + (voxelTreesEnabled ? treeInstances.length : 0);

  const gpuActiveInstanceCount = (): number =>
    (rocksEnabled ? rockInstances.length : 0) + (treesReadyForGpu() ? treeInstances.length : 0);

  const releaseClusterGpu = () => {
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
    activeMeshSig = "";
    instancesDirty = true;
    treeMaterialsDirty = treeMaterials.length > 0;
  };

  const ensureGpu = (renderer: THREE.WebGPURenderer): ClusterRenderer | null => {
    if (disposed || (!rocksEnabled && !voxelTreesEnabled) || gpuActiveInstanceCount() === 0) return null;
    const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device;
    if (!dev) return null;

    if (!clusterRenderer) {
      clusterRenderer = new ClusterRenderer(dev, {
        maxQueueItems: 262_144,
        maxVisibleClusters: 262_144,
        maxSwClusters: 196_608,
        maxVoxelClusters: 262_144,
        enableTimestamps: true,
      });
      clusterRenderer.setMaterials(materials);
      treeMaterialsDirty = true;
      if (pendingBoneBuf) {
        clusterRenderer.setBoneTransformsBuffer(pendingBoneBuf, pendingBoneCount);
      }
    }

    const rockSet = customRockAssets
      ? customRockAssets.meshes
      : (loadedRockMeshes ?? (fallbackRockMeshes ??= buildProceduralRockArchetypeCmeshes()));
    const includeTrees = treesReadyForGpu();
    const treeSet = includeTrees
      ? (loadedTreeMeshes ?? (fallbackTreeMeshes ??= buildProceduralTreeArchetypeCmeshes()))
      : null;
    const desiredSig = `${customRockAssets ? `P${customRockAssets.meshes.length}` : loadedRockMeshes ? "R" : "r"}:${treeSet ? `${customTreeMeshesActive ? "C" : loadedTreeMeshes ? "T" : "t"}${treeSet.length}` : "0"}`;
    if (activeMeshSig !== desiredSig) {
      const tUp0 = performance.now();
      const merged = treeSet ? [...rockSet, ...treeSet] : [...rockSet];
      clusterRenderer.uploadMeshes(merged);
      meshUploadMs = performance.now() - tUp0;
      activeMeshSig = desiredSig;
      instancesDirty = true;
      rockMaterialsDirty = true;
      treeMaterialsDirty = true;
    }

    if (rockMaterialsDirty) {
      clusterRenderer.setMaterials(customRockAssets ? customRockAssets.materials : materials);
      rockMaterialsDirty = false;
    }

    if (treeMaterialsDirty) {
      clusterRenderer.setTreeMaterials(includeTrees ? treeMaterials : []);
      treeMaterialsDirty = false;
    }

    if (instancesDirty) {
      const combined: ClusterInstanceTransform[] = [];
      if (rocksEnabled) {
        for (let i = 0; i < rockInstances.length; i++) combined.push(rockInstances[i]);
      }
      if (includeTrees) {
        for (let i = 0; i < treeInstances.length; i++) combined.push(treeInstances[i]);
      }
      clusterRenderer.setInstances(combined);
      instancesDirty = false;
    }
    return clusterRenderer;
  };

  return {
    mesh,
    reflectionGroup,
    get ready() {
      return voxelTreesEnabled ? Promise.all([ready, ensureTreeAssetsLoading()]).then(() => !disposed) : ready;
    },

    setEnabled(next: boolean): void {
      const nextBool = Boolean(next);
      if (nextBool === rocksEnabled) return;
      rocksEnabled = nextBool;
      instancesDirty = true;
      if (!rocksEnabled) {
        reflectionGroup.visible = false;
        clearReflectionProxies();
        reflectionDirty = true;
      }
      if (!rocksEnabled && !voxelTreesEnabled) {
        releaseClusterGpu();
      } else if (activeInstanceCount() === 0) {
        mesh.visible = false;
      }
    },

    setVoxelTreesEnabled(next: boolean): void {
      const nextBool = Boolean(next);
      if (nextBool === voxelTreesEnabled) return;
      voxelTreesEnabled = nextBool;
      instancesDirty = true;
      treeMaterialsDirty = true;
      if (voxelTreesEnabled) {
        ensureTreeAssetsLoading();
      } else {
        voxelHandoff.active = false;
      }
      if (!rocksEnabled && !voxelTreesEnabled) {
        releaseClusterGpu();
      } else if (activeInstanceCount() === 0) {
        mesh.visible = false;
      }
    },

    getEnabled(): boolean {
      return rocksEnabled;
    },

    getVoxelTreesEnabled(): boolean {
      return voxelTreesEnabled;
    },

    setInstances(next: readonly ClusterInstanceTransform[]): void {
      rockInstances = next.slice();
      instancesDirty = true;
      reflectionDirty = true;
      if (activeInstanceCount() === 0) {
        mesh.visible = false;
      }
      if (rockInstances.length === 0) {
        reflectionGroup.visible = false;
      }
    },

    setTreeInstances(next: readonly ClusterInstanceTransform[]): void {
      treeInstances = next.slice();
      instancesDirty = true;
      if (activeInstanceCount() === 0) {
        mesh.visible = false;
      }
    },

    setTreeMaterials(next: readonly ClusterTreeMaterial[]): void {
      treeMaterials = next.slice();
      treeMaterialsDirty = true;
    },

    setCustomRockAssets(assets: CustomClusterRockAssets | null): void {
      customRockAssets = assets;
      activeMeshSig = "";
      rockMaterialsDirty = true;
      instancesDirty = true;
      reflectionDirty = true;
      treeAssetsShadowDirty = true;
    },

    setCustomTreeMeshes(meshes): void {
      if (meshes && meshes.length > 0) {
        loadedTreeMeshes = meshes.slice();
        customTreeMeshesActive = true;
        treeAssetLoadStarted = true;
        treeAssetLoadSettled = true;
      } else {
        loadedTreeMeshes = null;
        customTreeMeshesActive = false;
        treeAssetLoadSettled = false;
        treeAssetLoadStarted = false;
      }
      activeMeshSig = "";
      instancesDirty = true;
      treeMaterialsDirty = true;
      treeAssetsShadowDirty = true;
    },

    setBoneTransformsBuffer(buffer: GPUBuffer | null, boneCount: number): void {
      pendingBoneBuf = buffer;
      pendingBoneCount = buffer ? Math.max(0, Math.floor(boneCount)) : 0;
      if (clusterRenderer) {
        clusterRenderer.setBoneTransformsBuffer(pendingBoneBuf, pendingBoneCount);
      }
    },

    setVoxelHandoff(start: number, end: number, active: boolean, handoffOpts): void {
      voxelHandoff.start = start;
      voxelHandoff.end = end;
      voxelHandoff.active = active;
      voxelHandoff.distanceDriven = handoffOpts?.distanceDriven;
      voxelHandoff.farStart = handoffOpts?.farStart;
      voxelHandoff.farEnd = handoffOpts?.farEnd;
    },

    setReflectionClip(enabledForPass, clipY, sunDir, sunTint, shadeTint): void {
      if (!enabledForPass || disposed || !rocksEnabled || rockInstances.length === 0) {
        reflectionGroup.visible = false;
        return;
      }
      uReflClipY.value = clipY;
      if (sunDir) uReflSunDir.value.copy(sunDir).normalize();
      if (sunTint) uReflSunTint.value.copy(sunTint);
      if (shadeTint) uReflShadeTint.value.copy(shadeTint);

      if (reflectionDirty) {
        clearReflectionProxies();
        const meshes = customRockAssets
          ? customRockAssets.meshes
          : (loadedRockMeshes ?? (fallbackRockMeshes ??= buildProceduralRockArchetypeCmeshes()));
        const activeMats = customRockAssets ? customRockAssets.materials : materials;
        const buckets: ClusterInstanceTransform[][] = Array.from({ length: meshes.length }, () => []);
        for (let i = 0; i < rockInstances.length; i++) {
          const inst = rockInstances[i];
          const mid = inst.meshId !== undefined && inst.meshId >= 0 && inst.meshId < buckets.length ? inst.meshId : 0;
          buckets[mid].push(inst);
        }
        for (let mid = 0; mid < buckets.length; mid++) {
          const list = buckets[mid];
          if (list.length === 0) continue;
          const raw = extractCoarsestCmeshGeometry(meshes[mid]);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(raw.positions, 3));
          geo.setAttribute("normal", new THREE.BufferAttribute(raw.normals, 3));
          geo.setIndex(new THREE.BufferAttribute(raw.indices, 1));
          const colArr = new Float32Array(list.length * 3);
          const im = new THREE.InstancedMesh(geo, reflMat, list.length);
          im.frustumCulled = false;
          for (let k = 0; k < list.length; k++) {
            const inst = list[k];
            if (inst.matrix && inst.matrix.length === 16) {
              _reflMat4.fromArray(inst.matrix);
            } else {
              const sx = Array.isArray(inst.scale) ? inst.scale[0] : (typeof inst.scale === "number" ? inst.scale : 1);
              const sy = Array.isArray(inst.scale) ? inst.scale[1] : (typeof inst.scale === "number" ? inst.scale : 1);
              const sz = Array.isArray(inst.scale) ? inst.scale[2] : (typeof inst.scale === "number" ? inst.scale : 1);
              _reflPos.set(inst.x, inst.y, inst.z);
              _reflQuat.setFromAxisAngle(_yAxis, inst.yaw ?? 0);
              _reflScale.set(sx, sy, sz);
              _reflMat4.compose(_reflPos, _reflQuat, _reflScale);
            }
            im.setMatrixAt(k, _reflMat4);

            const matWord = inst.materialId ?? 0;
            const spIdx = matWord & 0xff;
            const seed01 = ((matWord >>> 8) & 0xff) / 255;
            const mat = activeMats[spIdx] ?? activeMats[0];
            const shadeVar = 0.86 + 0.28 * seed01;
            const tintScale = customRockAssets ? 0.24 : 1.0;
            colArr[k * 3 + 0] = (mat ? mat.baseColor[0] : 0.22) * shadeVar * tintScale;
            colArr[k * 3 + 1] = (mat ? mat.baseColor[1] : 0.22) * shadeVar * tintScale;
            colArr[k * 3 + 2] = (mat ? mat.baseColor[2] : 0.22) * shadeVar * tintScale;
          }
          geo.setAttribute("aReflColor", new THREE.InstancedBufferAttribute(colArr, 3));
          im.instanceMatrix.needsUpdate = true;
          geo.computeBoundingSphere();
          reflectionGroup.add(im);
          reflectionGeos.push(geo);
        }
        reflectionDirty = false;
      }
      reflectionGroup.visible = reflectionGroup.children.length > 0;
    },

    getInstanceCount(): number {
      return rocksEnabled || voxelTreesEnabled ? activeInstanceCount() : rockInstances.length;
    },

    getStats(): ClusterFrameStats | null {
      return (rocksEnabled || voxelTreesEnabled) && activeInstanceCount() > 0 && clusterRenderer
        ? clusterRenderer.getStats()
        : null;
    },

    getAssetMetrics(): ClusterBridgeAssetMetrics {
      return {
        rockBytes: getRockArchetypeAssetBytes(),
        treeBytes: treeAssetBytes,
        treeLoadMs: treeAssetLoadMs,
        meshUploadMs,
        rockInstanceCount: rocksEnabled ? rockInstances.length : 0,
        treeInstanceCount: voxelTreesEnabled ? treeInstances.length : 0,
      };
    },

    getGpuResourceCounts(): ClusterGpuResourceCounts {
      return clusterRenderer ? clusterRenderer.getGpuResourceCounts() : { buffers: 0, textures: 0, querySets: 0 };
    },

    consumeTreeAssetsDirty(): boolean {
      if (!treeAssetsShadowDirty) return false;
      treeAssetsShadowDirty = false;
      return true;
    },

    renderShadowCascade(renderer, shadows, detail, shadowFilter = "all"): void {
      if (shadowFilter === "static" && (!rocksEnabled || rockInstances.length === 0)) return;
      if (shadowFilter === "dynamic" && (!treesReadyForGpu() || treeInstances.length === 0)) return;
      if ((!rocksEnabled && !voxelTreesEnabled) || gpuActiveInstanceCount() === 0) return;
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
          shadowFilter,
          voxelHandoffActive: voxelTreesEnabled && voxelHandoff.active,
        },
      );
    },

    renderShadowBatch(renderer, targetDepthTex, orthoCamera, reversedDepth, detail, resolution = 1024, shadowFilter = "all"): void {
      if (shadowFilter === "static" && (!rocksEnabled || rockInstances.length === 0)) return;
      if (shadowFilter === "dynamic" && (!treesReadyForGpu() || treeInstances.length === 0)) return;
      if ((!rocksEnabled && !voxelTreesEnabled) || gpuActiveInstanceCount() === 0) return;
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
          shadowFilter,
          voxelHandoffActive: voxelTreesEnabled && voxelHandoff.active,
        },
      );
    },

    renderMainAndFoldHiZ(renderer, camera, env, detail, depthTexForTrees, occluderDepthTex): void {
      if ((!rocksEnabled && !voxelTreesEnabled) || gpuActiveInstanceCount() === 0) {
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
      if ((env.skyLut as unknown as { isExternalTexture?: boolean }).isExternalTexture) {
        // ExternalTexture directly wraps a GPUTexture; skip Three texture init/upload
      } else if (env.skyLut.version !== lastSkyVersion) {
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

      let albedoGpu: GPUTexture | null = customRockAssets?.albedoArray ?? null;
      let normalGpu: GPUTexture | null = customRockAssets?.normalArray ?? null;
      if (!customRockAssets && scanHandle) {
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

      const scansReady = Boolean((customRockAssets || scanHandle) && albedoGpu && normalGpu);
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

      // Conservatives-only fold of current-frame opaque occluder depth prepass into Hi-Z mip 0 so distant rocks
      // and voxel trees behind ridges or near Cambium trunks/foliage are occluded in Pass 1 & Pass 2.
      const occSource = occluderDepthTex ?? depthTexForTrees;
      const extDepthGpu = occSource ? gpuTexOf(renderer, occSource, false) : null;
      if (extDepthGpu) {
        const dw = (occSource!.image as { width?: number })?.width ?? extDepthGpu.width ?? 256;
        const dh = (occSource!.image as { height?: number })?.height ?? extDepthGpu.height ?? 128;
        cr.setExternalOccluderDepth(extDepthGpu, dw, dh, Boolean(renderer.reversedDepthBuffer));
      } else {
        cr.setExternalOccluderDepth(null);
      }

      const out = cr.renderOffscreen(camera, drawW, drawH, {
        tau: detail.tau,
        debugMode: detail.debugMode,
        enableHiZ: detail.enableHiZ,
        swThresholdPx: detail.swThresholdPx,
        forceHwOnly: detail.forceHwOnly,
        sunDir: env.sunDir,
        sunIntensity: env.biomeEnv.sunIntensity ?? 1.0,
        buildHiZ: Boolean(depthTexForTrees || occluderDepthTex),
        voxelHandoff: voxelTreesEnabled ? voxelHandoff : undefined,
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
      reflectionGroup.visible = false;
      clearReflectionProxies();
      reflMat.dispose();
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
      customRockAssets = null;
      clusterRenderer?.dispose();
      clusterRenderer = null;
    },
  };
}
