// Pass 1 (UE 5.9-inspired Hero Arena): Static Dual-Cascade 4096x4096 GPU World Shadow Map
// + 2048x2048 GPU-resolved ground shadow texture + seamless 0..62 m live VSM twig blend.
//
// Eliminates both the 72 m camera-following tree-shadow bubble and the 72 m -> 2.4 km
// shadowless void:
//   - Inner Cascade (4096x4096, 1180 m x 1180 m, ~0.29 m/texel) covers the full 3.3 km loop.
//   - Outer Cascade (4096x4096, 2520 m x 2520 m, ~0.62 m/texel) covers the full 2.4 km gorge.
//   - All real 3D casters render ONCE at startup (and on sun/mood change):
//       1) 512x512 vertex-displaced gorge terrain
//       2) All ~680 3D photogrammetry & TRELLIS.2 basalt cliffs, spires & arch
//       3) All 11,200 Cambium trees via sun-facing 128 px alpha-cutout impostors
//       4) Foreground webgpu-rocks bank boulders
//   - Runtime cost during steady flight: 0.00 ms/frame.
//   - Near 0..62 m live VSM stays strictly inside engine.ts's 72 m Cambium twig radius,
//     cross-fading seamlessly across 46..60 m into the 4096^2 world cascades.

import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  dot,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  max,
  mix,
  positionLocal,
  select,
  smoothstep,
  step,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { BiomeClusterDetail } from "../detail.ts";
import type { BiomeClusterBridge } from "../cluster-bridge.ts";
import { HERO_GORGE_HALF_M, HERO_GORGE_SIZE_M } from "./heroGorgeTerrain.ts";
import type { EndlessVsmShadows } from "./vsmWorldShadows.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export const HERO_GORGE_SHADOW_RES = 4096;
export const HERO_GORGE_INNER_HALF_M = 590; // 1,180 m (~0.288 m/texel)
export const HERO_GORGE_OUTER_HALF_M = 1260; // 2,520 m (~0.615 m/texel)
export const HERO_GORGE_GROUND_SHADOW_RES = 2048; // ~1.17 m/texel
export const HERO_GORGE_VSM_FADE_START_M = 46;
export const HERO_GORGE_VSM_FADE_END_M = 60;

export interface HeroGorgeWorldShadowCasters {
  trees?: {
    object: THREE.Object3D;
    detail: {
      occlusion: "off" | "canopy" | "depth";
      farMode: "dabs" | "impostor" | "hybrid" | "splat" | "voxels";
      range: number;
    };
    setShadowPass(active: boolean, lodOrigin?: THREE.Vector3 | null, allowImpostors?: boolean): void;
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, timeS: number, auxiliaryPass?: boolean): void;
    count: number;
  } | null;
  rocks?: {
    object: THREE.Object3D;
    detail: { rangeScale: number; minScreenPx: number; frustumCull: boolean };
    update(renderer: THREE.WebGPURenderer, camera: THREE.Camera): void;
  } | null;
  clusterBridge: BiomeClusterBridge;
  clusterDetail: BiomeClusterDetail;
  rockCount: number;
  demRes: number;
  timeS: number;
}

export interface HeroGorgeWorldShadows {
  readonly innerDepthTex: THREE.DepthTexture;
  readonly outerDepthTex: THREE.DepthTexture;
  readonly resolvedGroundShadowTex: THREE.Texture;
  readonly isBaked: boolean;
  readonly lastBakeMs: number;
  readonly bakeCount: number;
  setHeightTexture(tex: THREE.DataTexture): void;
  updateCameraPos(camX: number, camY: number, camZ: number): void;
  bakeIfNeeded(
    renderer: THREE.WebGPURenderer,
    sunDir: THREE.Vector3,
    casters: HeroGorgeWorldShadowCasters,
    force?: boolean,
  ): boolean;
  /** Sample dual-cascade 4096^2 world shadow only (no VSM). Returns 0..1 sunlight visibility. */
  sampleCascade3d(posW: Vec3, nWorld?: Vec3): Float;
  /** Sample unified near live VSM (0..62 m) seamlessly blended into dual-cascade 4096^2 world shadow (0..2.4 km). */
  sampleSun3d(posW: Vec3, nWorld?: Vec3): Float;
  /** Sample fast 2048^2 GPU-resolved ground+canopy shadow texture (R=caster, G=terrain self) blended with near VSM. */
  sampleGroundAt(xz: Vec2, yWorld?: Float): Float;
  getGpuResourceCounts(): { buffers: number; textures: number };
  dispose(): void;
}

function buildShadowTerrainGrid(halfExtent: number, segs: number): THREE.BufferGeometry {
  const row = segs + 1;
  const pos = new Float32Array(row * row * 3);
  const idx = new Uint32Array(segs * segs * 6);
  let p = 0;
  for (let z = 0; z < row; z++) {
    const vz = (z / segs) * 2 - 1;
    for (let x = 0; x < row; x++) {
      const vx = (x / segs) * 2 - 1;
      pos[p++] = vx * halfExtent;
      pos[p++] = 0;
      pos[p++] = vz * halfExtent;
    }
  }
  let q = 0;
  for (let z = 0; z < segs; z++) {
    for (let x = 0; x < segs; x++) {
      const i0 = z * row + x;
      const i1 = i0 + 1;
      const i2 = i0 + row;
      const i3 = i2 + 1;
      idx[q++] = i0;
      idx[q++] = i2;
      idx[q++] = i1;
      idx[q++] = i1;
      idx[q++] = i2;
      idx[q++] = i3;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 120, 0), halfExtent * 1.9);
  return geo;
}

function configureSnappedOrthoCam(
  cam: THREE.OrthographicCamera,
  centerX: number,
  centerY: number,
  centerZ: number,
  sunDir: THREE.Vector3,
  halfSpan: number,
  resolution: number,
  near: number,
  far: number,
  distFromCenter: number,
  reversedDepth: boolean,
): void {
  const s = sunDir.clone().normalize();
  const up = Math.hypot(s.x, s.z) < 0.01 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, s).normalize();
  const realUp = new THREE.Vector3().crossVectors(s, right).normalize();

  const texelM = (halfSpan * 2) / resolution;
  const cVec = new THREE.Vector3(centerX, centerY, centerZ);
  const cu = Math.round(cVec.dot(right) / texelM) * texelM;
  const cv = Math.round(cVec.dot(realUp) / texelM) * texelM;
  const cs = cVec.dot(s);

  const snappedCenter = new THREE.Vector3()
    .addScaledVector(right, cu)
    .addScaledVector(realUp, cv)
    .addScaledVector(s, cs);

  cam.left = -halfSpan;
  cam.right = halfSpan;
  cam.top = halfSpan;
  cam.bottom = -halfSpan;
  cam.near = near;
  cam.far = far;
  cam.zoom = 1;
  cam.position.copy(snappedCenter).addScaledVector(s, distFromCenter);
  cam.up.copy(realUp);
  cam.lookAt(snappedCenter);
  cam.coordinateSystem = THREE.WebGPUCoordinateSystem;
  (cam as unknown as { _reversedDepth: boolean })._reversedDepth = reversedDepth;
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
}

export function createHeroGorgeWorldShadows(opts: {
  heightTex: THREE.DataTexture;
  vsmShadows: EndlessVsmShadows;
}): HeroGorgeWorldShadows {
  const { vsmShadows } = opts;

  const placeholderHeight = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderHeight.minFilter = placeholderHeight.magFilter = THREE.LinearFilter;
  placeholderHeight.generateMipmaps = false;
  placeholderHeight.needsUpdate = true;
  let activeHeightTex: THREE.DataTexture = opts.heightTex ?? placeholderHeight;
  const heightTexNodes: ReturnType<typeof texture>[] = [];

  const innerDepthTex = new THREE.DepthTexture(HERO_GORGE_SHADOW_RES, HERO_GORGE_SHADOW_RES, THREE.FloatType);
  innerDepthTex.generateMipmaps = false;
  innerDepthTex.minFilter = THREE.NearestFilter;
  innerDepthTex.magFilter = THREE.NearestFilter;
  const innerRt = new THREE.RenderTarget(HERO_GORGE_SHADOW_RES, HERO_GORGE_SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: innerDepthTex,
    generateMipmaps: false,
  });

  const outerDepthTex = new THREE.DepthTexture(HERO_GORGE_SHADOW_RES, HERO_GORGE_SHADOW_RES, THREE.FloatType);
  outerDepthTex.generateMipmaps = false;
  outerDepthTex.minFilter = THREE.NearestFilter;
  outerDepthTex.magFilter = THREE.NearestFilter;
  const outerRt = new THREE.RenderTarget(HERO_GORGE_SHADOW_RES, HERO_GORGE_SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: outerDepthTex,
    generateMipmaps: false,
  });

  // 1x1 dummy depth texture bound into `innerDepthNode`/`outerDepthNode` strictly while rendering
  // trees/rocks into `innerRt`/`outerRt` so WebGPU never sees TextureBinding + RenderAttachment hazard.
  const placeholderDepthTex = new THREE.DepthTexture(1, 1, THREE.FloatType);
  placeholderDepthTex.generateMipmaps = false;
  placeholderDepthTex.minFilter = THREE.NearestFilter;
  placeholderDepthTex.magFilter = THREE.NearestFilter;
  const placeholderDepthRt = new THREE.RenderTarget(1, 1, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: placeholderDepthTex,
    generateMipmaps: false,
  });
  let placeholderDepthCleared = false;
  const innerDepthNode = texture(innerDepthTex) as unknown as THREE.TextureNode<"vec4">;
  const outerDepthNode = texture(outerDepthTex) as unknown as THREE.TextureNode<"vec4">;

  const groundShadowRt = new THREE.RenderTarget(HERO_GORGE_GROUND_SHADOW_RES, HERO_GORGE_GROUND_SHADOW_RES, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
  groundShadowRt.texture.colorSpace = THREE.NoColorSpace;
  groundShadowRt.texture.wrapS = THREE.ClampToEdgeWrapping;
  groundShadowRt.texture.wrapT = THREE.ClampToEdgeWrapping;

  // 1x1 white fallback used before first GPU bake (Node unit tests & frame -1).
  const fallbackGroundTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  fallbackGroundTex.colorSpace = THREE.NoColorSpace;
  fallbackGroundTex.minFilter = fallbackGroundTex.magFilter = THREE.LinearFilter;
  fallbackGroundTex.generateMipmaps = false;
  fallbackGroundTex.needsUpdate = true;

  const uInnerVP = uniform(new THREE.Matrix4());
  const uOuterVP = uniform(new THREE.Matrix4());
  type Mat4Uniform = typeof uInnerVP;
  const uSunDir = uniform(new THREE.Vector3(-0.35, 0.44, -0.82).normalize());
  const uCamPos = uniform(new THREE.Vector3(0, 60, 0));
  const uWorldShadowReady = uniform(0);
  const uReversedDepth = uniform(1);

  const innerTexelM = (HERO_GORGE_INNER_HALF_M * 2) / HERO_GORGE_SHADOW_RES; // ~0.288 m
  const outerTexelM = (HERO_GORGE_OUTER_HALF_M * 2) / HERO_GORGE_SHADOW_RES; // ~0.615 m

  const sampleSingleCascadePcf = (
    depthTexNode: THREE.TextureNode<"vec4">,
    vp: Mat4Uniform,
    posW: Vec3,
    nWorld: Vec3,
    texelM: number,
    fast5Tap = false,
  ): { vis: Float; inBox: Float; edgeDist: Float } => {
    const ndl = clamp(dot(nWorld, uSunDir), float(0.22), float(1.0));
    const normalBias = float(texelM * 1.15).div(ndl);
    const biasedPos = posW.add(nWorld.mul(normalBias)).add(uSunDir.mul(float(texelM * 0.45)));
    const clip = vp.mul(vec4(biasedPos, float(1.0))).toConst();
    const uv = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5))).toConst();
    const zRec = clip.z.toConst();
    const edgeDist = max(abs(clip.x), abs(clip.y)).toConst();
    const inBox = step(edgeDist, float(0.996))
      .mul(step(float(0.0005), zRec))
      .mul(step(zRec, float(0.9995)))
      .toConst();

    const rev = uReversedDepth.greaterThan(0.5).toConst();
    // Depth span is 6,000 m (near 11,000 -> far 17,000): 0.000045 ~= 0.27 m, paired with normalBias.
    const depthBias = float(0.000045).add(float(0.00004).mul(float(1.0).sub(clamp(uSunDir.y, float(0.12), float(1.0))))).toConst();

    const maxPx = float(HERO_GORGE_SHADOW_RES - 1);
    const st = uv.mul(float(HERO_GORGE_SHADOW_RES)).sub(0.5).toConst();
    const ic = floor(st).toConst();

    const tapAt = (ox: number, oy: number): Float => {
      const px = clamp(ic.add(vec2(ox, oy)), vec2(0), vec2(maxPx));
      const zTex = textureLoad(depthTexNode, ivec2(px), int(0)).r.toConst();
      return select(rev, step(zTex, zRec.add(depthBias)), step(zRec.sub(depthBias), zTex));
    };

    let pcf: Float;
    if (fast5Tap) {
      pcf = tapAt(0, 0)
        .mul(0.36)
        .add(tapAt(-1, 0).add(tapAt(1, 0)).add(tapAt(0, -1)).add(tapAt(0, 1)).mul(0.16))
        .toConst();
    } else {
      const f = fract(st).toConst();
      const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5).toConst();
      const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x))).toConst();
      const wx2 = f.x.mul(f.x).mul(0.5).toConst();
      const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5).toConst();
      const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y))).toConst();
      const wy2 = f.y.mul(f.y).mul(0.5).toConst();
      const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
      const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
      const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
      pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2)).toConst();
    }
    // Preserve subtle porous canopy floor (never pitch-black solid shadow).
    const vis = mix(float(0.08), float(1.0), pcf);
    return { vis, inBox, edgeDist };
  };

  const sampleCascade3d = (posW: Vec3, nWorld?: Vec3): Float => {
    const n = nWorld ?? vec3(0, 1, 0);
    // Use fast 5-tap PCF on both Inner and Outer cascades (~2x lower fragment bandwidth on Retina).
    const inner = sampleSingleCascadePcf(innerDepthNode, uInnerVP, posW, n, innerTexelM, true);
    const outer = sampleSingleCascadePcf(outerDepthNode, uOuterVP, posW, n, outerTexelM, true);
    const useInner = float(1.0).sub(smoothstep(float(0.86), float(0.97), inner.edgeDist)).mul(inner.inBox);
    const outVis = mix(float(1.0), outer.vis, outer.inBox);
    const raw = mix(outVis, inner.vis, useInner);
    return mix(float(1.0), raw, uWorldShadowReady);
  };

  const sampleSun3d = (posW: Vec3, nWorld?: Vec3): Float => {
    const n = nWorld ?? vec3(0, 1, 0);
    const cascadeVis = sampleCascade3d(posW, n);
    // Live wind-dappled VSM strictly within 0..60 m (inside engine.ts's 72 m Cambium twig cutoff).
    const vsmNdotL = clamp(dot(n, uSunDir), float(0.20), float(1.0));
    const vsmOff = posW.add(n.mul(float(0.10).div(vsmNdotL))).add(uSunDir.mul(float(0.04)));
    const vsmVis = vsmShadows.sampleVsmAt(vsmOff, float(0.0018));
    const camDist = length(posW.sub(uCamPos));
    const vsmFade = float(1.0).sub(smoothstep(float(HERO_GORGE_VSM_FADE_START_M), float(HERO_GORGE_VSM_FADE_END_M), camDist));
    const vsmW = vsmVis.y.mul(vsmFade);
    return mix(cascadeVis, vsmVis.x, vsmW);
  };

  // Dedicated 512x512 vertex-displaced shadow terrain scene (zero fragment cost, 4.7 m fidelity).
  const shadowTerrainGeo = buildShadowTerrainGrid(HERO_GORGE_HALF_M, 512);
  const shadowTerrainMat = new THREE.MeshBasicNodeMaterial({ side: THREE.FrontSide });
  const invSize = 1 / HERO_GORGE_SIZE_M;
  const stPosXZ = clamp(vec2(positionLocal.x, positionLocal.z), vec2(-HERO_GORGE_HALF_M), vec2(HERO_GORGE_HALF_M));
  const stUv = clamp(
    vec2(stPosXZ.x.add(HERO_GORGE_HALF_M).mul(invSize), stPosXZ.y.add(HERO_GORGE_HALF_M).mul(invSize)),
    vec2(0.00025),
    vec2(0.99975),
  );
  const stHeightNode = texture(activeHeightTex, stUv);
  heightTexNodes.push(stHeightNode);
  shadowTerrainMat.positionNode = vec3(stPosXZ.x, stHeightNode.level(float(0)).r, stPosXZ.y);
  shadowTerrainMat.colorNode = vec4(0, 0, 0, 1);
  const shadowTerrainMesh = new THREE.Mesh(shadowTerrainGeo, shadowTerrainMat);
  shadowTerrainMesh.frustumCulled = false;
  const shadowTerrainScene = new THREE.Scene();
  shadowTerrainScene.add(shadowTerrainMesh);

  // Fullscreen GPU resolve pass -> 2048x2048 RGBA8 ground shadow texture (R=worldCaster, G=terrainSelf, B=1, A=1).
  const resolveGeo = new THREE.PlaneGeometry(2, 2);
  const resolveMat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  resolveMat.vertexNode = vec4(positionLocal.x, positionLocal.y, float(0.0), float(1.0));
  const resolveUv = positionLocal.xy.mul(0.5).add(0.5);
  const rWx = mix(float(-HERO_GORGE_HALF_M), float(HERO_GORGE_HALF_M), resolveUv.x);
  const rWz = mix(float(-HERO_GORGE_HALF_M), float(HERO_GORGE_HALF_M), float(1.0).sub(resolveUv.y));
  const rDemUv = clamp(vec2(resolveUv.x, float(1.0).sub(resolveUv.y)), vec2(0.00025), vec2(0.99975));
  const rHNode = texture(activeHeightTex, rDemUv);
  heightTexNodes.push(rHNode);
  const rH = rHNode.level(float(0));
  const rGroundY = rH.r;
  const rNxz = rH.gb;
  const rNy = max(float(0.1), float(1.0).sub(dot(rNxz, rNxz)).max(float(0.04)).sqrt());
  const rNorm = vec3(rNxz.x, rNy, rNxz.y).normalize();
  const rPosW = vec3(rWx, rGroundY.add(0.28), rWz);

  // Real 3D cascade shadow at ground surface (includes terrain + 3D cliffs + arch + all 11,200 tree crowns!)
  const rWorldVis = sampleSingleCascadePcf(innerDepthNode, uInnerVP, rPosW, rNorm, innerTexelM);
  const rOuterVis = sampleSingleCascadePcf(outerDepthNode, uOuterVP, rPosW, rNorm, outerTexelM);
  const rUseInner = float(1.0).sub(smoothstep(float(0.86), float(0.97), rWorldVis.edgeDist)).mul(rWorldVis.inBox);
  const rCasterR = mix(mix(float(1.0), rOuterVis.vis, rOuterVis.inBox), rWorldVis.vis, rUseInner);

  // 12-step GPU heightfield self-shadow march (14..850 m) into G channel for razor-sharp canyon walls.
  const marchSteps = [14, 28, 48, 76, 112, 160, 225, 310, 415, 540, 685, 850];
  let rSelfG: Float = float(1.0);
  for (let i = 0; i < marchSteps.length; i++) {
    const d = marchSteps[i];
    const sp = rPosW.add(uSunDir.mul(d));
    const sUv = clamp(
      vec2(sp.x.add(HERO_GORGE_HALF_M).mul(invSize), sp.z.add(HERO_GORGE_HALF_M).mul(invSize)),
      vec2(0.00025),
      vec2(0.99975),
    );
    const sNode = texture(activeHeightTex, sUv);
    heightTexNodes.push(sNode);
    const sH = sNode.level(float(0)).r;
    const penumbra = 2.6 + d * 0.095;
    rSelfG = rSelfG.mul(float(1.0).sub(smoothstep(float(0.0), float(penumbra), sH.sub(sp.y))));
  }
  resolveMat.colorNode = vec4(rCasterR, rSelfG, float(1.0), float(1.0));
  const resolveScene = new THREE.Scene();
  const resolveMesh = new THREE.Mesh(resolveGeo, resolveMat);
  resolveMesh.frustumCulled = false;
  resolveScene.add(resolveMesh);
  const resolveCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const innerCam = new THREE.OrthographicCamera();
  const outerCam = new THREE.OrthographicCamera();
  const groundTexNodes: ReturnType<typeof texture>[] = [];
  let activeGroundTex: THREE.Texture = fallbackGroundTex;

  const sampleGroundAt = (xz: Vec2, yWorld?: Float): Float => {
    const gUv = clamp(
      vec2(xz.x.add(HERO_GORGE_HALF_M).mul(invSize), xz.y.add(HERO_GORGE_HALF_M).mul(invSize)),
      vec2(0.0005),
      vec2(0.9995),
    );
    const gNode = texture(activeGroundTex, gUv);
    groundTexNodes.push(gNode);
    const gSample = gNode.level(float(0));
    const macroVis = gSample.r.mul(gSample.g);
    if (!yWorld) return macroVis;
    const wp = vec3(xz.x, yWorld, xz.y);
    const vsmVis = vsmShadows.sampleVsmAt(wp.add(vec3(0, 0.08, 0)), float(0.0018));
    const camDist = length(wp.sub(uCamPos));
    const vsmFade = float(1.0).sub(smoothstep(float(HERO_GORGE_VSM_FADE_START_M), float(HERO_GORGE_VSM_FADE_END_M), camDist));
    return mix(macroVis, vsmVis.x, vsmVis.y.mul(vsmFade));
  };

  let lastBakeKey = "";
  let isBaked = false;
  let lastBakeMs = 0;
  let bakeCount = 0;
  let disposed = false;

  const renderCascade = (
    renderer: THREE.WebGPURenderer,
    rt: THREE.RenderTarget,
    cam: THREE.OrthographicCamera,
    vpUniform: Mat4Uniform,
    sunDir: THREE.Vector3,
    centerY: number,
    halfSpan: number,
    casters: HeroGorgeWorldShadowCasters,
  ) => {
    const rev = Boolean((renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer);
    configureSnappedOrthoCam(
      cam,
      0,
      centerY,
      0,
      sunDir,
      halfSpan,
      HERO_GORGE_SHADOW_RES,
      11000,
      17000,
      14000,
      rev,
    );

    const prevRt = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevTrees = casters.trees;
    const prevRocks = casters.rocks;

    let savedTreeOcc: "off" | "canopy" | "depth" = "off";
    let savedTreeFar: "dabs" | "impostor" | "hybrid" | "splat" | "voxels" = "impostor";
    let savedTreeRange = 2600;
    let savedTreeVis = true;
    let savedRockRange = 1;
    let savedRockMinPx = 0;
    let savedRockCull = true;

    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(rt);
      renderer.clear(false, true, false);

      // 1) 512x512 gorge terrain depth
      renderer.render(shadowTerrainScene, cam);
      vpUniform.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

      // 2) All 11,200 Cambium trees as sun-facing 128 px alpha-cutout impostors (1 indirect draw!)
      if (prevTrees && prevTrees.count > 0) {
        savedTreeOcc = prevTrees.detail.occlusion;
        savedTreeFar = prevTrees.detail.farMode;
        savedTreeRange = prevTrees.detail.range;
        savedTreeVis = prevTrees.object.visible;

        prevTrees.object.visible = true;
        prevTrees.detail.occlusion = "off";
        prevTrees.detail.farMode = "impostor";
        prevTrees.detail.range = 22000;
        prevTrees.setShadowPass(true, null, true);
        prevTrees.update(renderer, cam, casters.timeS, true);
        renderer.setRenderTarget(rt);
        renderer.render(prevTrees.object, cam);
      }

      // 3) Foreground webgpu-rocks bank boulders
      if (prevRocks) {
        savedRockRange = prevRocks.detail.rangeScale;
        savedRockMinPx = prevRocks.detail.minScreenPx;
        savedRockCull = prevRocks.detail.frustumCull;
        prevRocks.detail.rangeScale = 4.0;
        prevRocks.detail.minScreenPx = 0.5;
        prevRocks.detail.frustumCull = true;
        prevRocks.update(renderer, cam);
        renderer.setRenderTarget(rt);
        renderer.render(prevRocks.object, cam);
      }
    } finally {
      if (prevTrees && prevTrees.count > 0) {
        prevTrees.setShadowPass(false);
        prevTrees.detail.occlusion = savedTreeOcc;
        prevTrees.detail.farMode = savedTreeFar;
        prevTrees.detail.range = savedTreeRange;
        prevTrees.object.visible = savedTreeVis;
      }
      if (prevRocks) {
        prevRocks.detail.rangeScale = savedRockRange;
        prevRocks.detail.minScreenPx = savedRockMinPx;
        prevRocks.detail.frustumCull = savedRockCull;
      }
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevRt);
    }

    // 4) All ~680 3D photogrammetry & TRELLIS.2 basalt cliffs, spires, amphitheater & rock arch
    if (casters.rockCount > 0 && rt.depthTexture) {
      casters.clusterBridge.renderShadowBatch(
        renderer,
        rt.depthTexture as THREE.DepthTexture,
        cam,
        rev,
        casters.clusterDetail,
        HERO_GORGE_SHADOW_RES,
        "static",
      );
    }
  };

  return {
    innerDepthTex,
    outerDepthTex,
    get resolvedGroundShadowTex() {
      return activeGroundTex;
    },
    get isBaked() {
      return isBaked;
    },
    get lastBakeMs() {
      return lastBakeMs;
    },
    get bakeCount() {
      return bakeCount;
    },
    setHeightTexture(tex) {
      activeHeightTex = tex ?? placeholderHeight;
      for (const n of heightTexNodes) n.value = activeHeightTex;
    },
    updateCameraPos(camX, camY, camZ) {
      uCamPos.value.set(camX, camY, camZ);
    },
    bakeIfNeeded(renderer, sunDir, casters, force = false) {
      if (disposed) return false;
      const sx = sunDir.x.toFixed(3);
      const sy = sunDir.y.toFixed(3);
      const sz = sunDir.z.toFixed(3);
      const treeCount = casters.trees?.count ?? 0;
      const key = `${casters.demRes}|${treeCount}|${casters.rockCount}|${sx},${sy},${sz}`;
      if (!force && isBaked && key === lastBakeKey) return false;

      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      uSunDir.value.copy(sunDir).normalize();
      uReversedDepth.value = (renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer ? 1 : 0;

      // Ensure 1x1 dummy depth texture is initialized once, then unbind real cascade depth textures
      // while writing `innerRt`/`outerRt` so WebGPU never flags TextureBinding | RenderAttachment hazard.
      if (!placeholderDepthCleared) {
        const prevRt0 = renderer.getRenderTarget();
        renderer.setRenderTarget(placeholderDepthRt);
        renderer.clear(false, true, false);
        renderer.setRenderTarget(prevRt0);
        placeholderDepthCleared = true;
      }
      innerDepthNode.value = placeholderDepthTex;
      outerDepthNode.value = placeholderDepthTex;
      try {
        renderCascade(renderer, innerRt, innerCam, uInnerVP, uSunDir.value, 55, HERO_GORGE_INNER_HALF_M, casters);
        renderCascade(renderer, outerRt, outerCam, uOuterVP, uSunDir.value, 85, HERO_GORGE_OUTER_HALF_M, casters);
      } finally {
        innerDepthNode.value = innerDepthTex;
        outerDepthNode.value = outerDepthTex;
      }

      // Resolve crisp 2048x2048 ground shadow texture (R=worldCascade, G=terrainSelf) on GPU in one quad draw.
      const prevRt = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.setRenderTarget(groundShadowRt);
        renderer.clear(true, false, false);
        renderer.render(resolveScene, resolveCam);
      } finally {
        renderer.autoClear = prevAutoClear;
        renderer.setRenderTarget(prevRt);
      }

      if (activeGroundTex !== groundShadowRt.texture) {
        activeGroundTex = groundShadowRt.texture;
        for (const n of groundTexNodes) n.value = activeGroundTex;
      }

      uWorldShadowReady.value = 1;
      isBaked = true;
      lastBakeKey = key;
      bakeCount++;
      lastBakeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      return true;
    },
    sampleCascade3d,
    sampleSun3d,
    sampleGroundAt,
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 0, textures: 6 }; // innerDepth + outerDepth + placeholderDepth + groundShadowRt + fallbackGroundTex + placeholderHeight
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      innerRt.dispose();
      outerRt.dispose();
      placeholderDepthRt.dispose();
      groundShadowRt.dispose();
      shadowTerrainGeo.dispose();
      shadowTerrainMat.dispose();
      resolveGeo.dispose();
      resolveMat.dispose();
      fallbackGroundTex.dispose();
      placeholderHeight.dispose();
    },
  };
}
