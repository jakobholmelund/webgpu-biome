// HDR WebGPU post-processing pipeline: half-res GTAO, surface-normal-aware contact shadows,
// half-res cascade Beer-Lambert volumetric sunbeams, eye-adaptation auto-exposure, selective HDR bloom,
// and AgX / Neutral / ACES Filmic tone mapping.

import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import {
  Fn,
  If,
  Loop,
  abs,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  fwidth,
  getScreenPositionFromClip,
  getViewPosition,
  int,
  interleavedGradientNoise,
  isBackgroundDepth,
  ivec2,
  length,
  log2,
  max,
  min,
  mix,
  normalize,
  pass,
  pow,
  projectionDepth,
  round,
  rtt,
  screenCoordinate,
  screenSize,
  select,
  smoothstep,
  step,
  texture,
  textureLoad,
  uint,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { benchGate, pipelinesOf } from "webgpu-stage";
import { type BiomePostDetail, type ToneMapMode, biomeDetailForPreset, resolvePostDetail } from "./detail.ts";
import { VSM_HALF_EXTENTS, VSM_PAGE_ACTIVE_RES, VSM_PAGE_BORDER, VSM_PAGE_RES, VSM_PAGE_SIZES_M, VSM_VIRTUAL_PAGES } from "./vsmShadows.ts";

export interface BiomePostShadowView {
  readonly vsmEnabled: boolean;
  readonly vsmPhysicalDepthTex: THREE.Texture;
  readonly vsmPageTableTex: THREE.Texture;
  readonly vsmBasisU: THREE.Vector3;
  readonly vsmBasisV: THREE.Vector3;
  readonly vsmDepthInfo: THREE.Vector4;
  readonly vsmOrigins: readonly THREE.Vector4[];
  readonly cascadeSampleDepthTex: THREE.Texture;
  readonly shadowTex: THREE.Texture;
  readonly cascadeViewProj: THREE.Matrix4;
  readonly cascadeResolution: number;
  readonly bounds: { readonly x0: number; readonly z0: number; readonly width: number; readonly depth: number };
  readonly cascadeReversedDepth: boolean;
  readonly cascadeEnabled: boolean;
}

export interface BiomePostUpdateParams {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  sunElevDeg: number;
  shelterAtCam: number;
  snow: number;
  dt: number;
  shadows?: BiomePostShadowView | null;
  reversedDepth?: boolean;
  haze?: number;
}

export interface BiomePostPipeline {
  readonly settings: BiomePostDetail;
  setSettings(patch: Partial<BiomePostDetail>): void;
  setShadows(shadows: BiomePostShadowView | null): void;
  applyCameraJitter(): void;
  clearCameraJitter(): void;
  resetTaaHistory(): void;
  update(params: BiomePostUpdateParams): void;
  render(): void;
  dispose(): void;
}

/** Van der Corput / Halton(2, 3) low-discrepancy sub-pixel jitter centered in `[-0.5, +0.5]`. */
export function halton23(index: number): [number, number] {
  const radical = (i: number, base: number): number => {
    let f = 1;
    let r = 0;
    let n = i;
    while (n > 0) {
      f /= base;
      r += f * (n % base);
      n = Math.floor(n / base);
    }
    return r;
  };
  const phase = (((Math.floor(index) % 8) + 8) % 8) + 1;
  return [radical(phase, 2) - 0.5, radical(phase, 3) - 0.5];
}

const _camFwd = new THREE.Vector3();
const _sunView = new THREE.Vector3();

function toneMappingConstant(mode: ToneMapMode): THREE.ToneMapping {
  if (mode === "agx") return THREE.AgXToneMapping;
  if (mode === "aces") return THREE.ACESFilmicToneMapping;
  if (mode === "none") return THREE.NoToneMapping;
  return THREE.NeutralToneMapping;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Create the WebGPU HDR post-processing pipeline for Ecosystem views.
 * Stays cleanly bypassable (`enabled: false`) for headless tests or performance checks.
 */
export function createBiomePostPipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  initial?: Partial<BiomePostDetail>,
): BiomePostPipeline {
  const settings: BiomePostDetail = resolvePostDetail(biomeDetailForPreset("balanced").post, initial);

  const uExposure = uniform(1.0);
  const uAoStrength = uniform(settings.ao ? settings.aoStrength : 0.0);
  const uContactStrength = uniform(settings.contactShadows ? 1.0 : 0.0);
  const uGodRayStrength = uniform(settings.godRays);
  const uBloomStrength = uniform(settings.bloom);
  const uSunView = uniform(new THREE.Vector3(0, 0.5, -1));
  const uSunTint = uniform(new THREE.Vector3(1.0, 0.92, 0.78));
  const uSunForward = uniform(0.0);
  const uProj = uniform(camera.projectionMatrix.clone());
  const uProjInv = uniform(camera.projectionMatrixInverse.clone());
  const uNear = uniform(camera.near);
  const uFar = uniform(camera.far);
  const uCamMatrixWorld = uniform(new THREE.Matrix4());
  const uCamWorld = uniform(new THREE.Vector3());
  const uSunWorld = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uCascadeVP = uniform(new THREE.Matrix4());
  const uCascadeRes = uniform(1536);
  const uVolCascadeEnabled = uniform(0);
  const uReversedDepth = uniform(0);
  const uShadowArea = uniform(new THREE.Vector4(-160, -160, 1 / 320, 1 / 320));
  const uSunAbove = uniform(1);
  const uShelter = uniform(0);
  const uHaze = uniform(0);
  const uVsmEnabled = uniform(0);
  const uVsmBasisU = uniform(new THREE.Vector3(1, 0, 0));
  const uVsmBasisV = uniform(new THREE.Vector3(0, 0, 1));
  const uVsmDepth = uniform(new THREE.Vector4(160, 1 / 320, 0, 0));
  const uVsmOrigins = VSM_HALF_EXTENTS.map((_, i) =>
    uniform(new THREE.Vector4(-64, -64, VSM_PAGE_SIZES_M[i], 1 / VSM_PAGE_SIZES_M[i])),
  );

  const placeholderDepth = new THREE.DepthTexture(1, 1);
  placeholderDepth.type = THREE.FloatType;
  placeholderDepth.generateMipmaps = false;
  const placeholderShadow = new THREE.DataTexture(new Uint8Array([255, 255, 0, 0]), 1, 1, THREE.RGBAFormat);
  placeholderShadow.minFilter = placeholderShadow.magFilter = THREE.LinearFilter;
  placeholderShadow.needsUpdate = true;
  const placeholderPageTable = new THREE.DataTexture(new Uint8Array([255, 255, 0, 0]), 1, 1, THREE.RGBAFormat);
  placeholderPageTable.minFilter = placeholderPageTable.magFilter = THREE.NearestFilter;
  placeholderPageTable.generateMipmaps = false;
  placeholderPageTable.needsUpdate = true;
  const cascadeDepthNode = texture(placeholderDepth);
  const shadowMapNode = texture(placeholderShadow);
  const vsmPageTableNode = texture(placeholderPageTable);

  const needsPostPipeline = (): boolean =>
    settings.enabled && (settings.ao || settings.contactShadows || settings.godRays > 0.01 || settings.bloom > 0.001 || Boolean(settings.taa));

  const uCurrUnjitteredInvVP = uniform(new THREE.Matrix4());
  const uPrevUnjitteredVP = uniform(new THREE.Matrix4());
  const uTaaReset = uniform(1.0);
  const uTaaTexel = uniform(new THREE.Vector2(1 / 1280, 1 / 720));

  const placeholderTaa = new THREE.DataTexture(new Uint16Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderTaa.minFilter = placeholderTaa.magFilter = THREE.LinearFilter;
  placeholderTaa.generateMipmaps = false;
  placeholderTaa.needsUpdate = true;
  const taaHistoryNode = texture(placeholderTaa);

  const _savedProj = new THREE.Matrix4();
  const _currUnjitteredVP = new THREE.Matrix4();
  const _currUnjitteredInvVP = new THREE.Matrix4();
  const _prevUnjitteredVP = new THREE.Matrix4();
  const _drawSize = new THREE.Vector2(1280, 720);
  let _jitterActive = false;
  let _taaFrame = 0;
  let _taaNeedsReset = true;
  let _hasPrevVP = false;

  type PassNode = ReturnType<typeof pass>;
  type AoNode = ReturnType<typeof ao>;
  type RttNode = ReturnType<typeof rtt>;
  type BloomNode = ReturnType<typeof bloom>;

  let scenePass: PassNode | null = null;
  let aoPass: AoNode | null = null;
  let volRtt: RttNode | null = null;
  let compRtt: RttNode | null = null;
  let taaRtt: RttNode | null = null;
  let taaHistoryRt: THREE.RenderTarget | null = null;
  let bloomPass: BloomNode | null = null;
  let pipeline: THREE.RenderPipeline | null = null;
  let lastGraphKey = "";
  const asyncHooks = pipelinesOf(renderer);
  let pipelineReady = false;

  const ensurePipeline = (): THREE.RenderPipeline => {
    const useAo = Boolean(settings.ao);
    const useVol = settings.godRays > 0.01;
    const useBloom = settings.bloom > 0.001;
    const useContact = Boolean(settings.contactShadows);
    const useTaa = Boolean(settings.taa);
    const graphKey = `${useAo ? 1 : 0}|${useVol ? 1 : 0}|${useBloom ? 1 : 0}|${useContact ? 1 : 0}|${useTaa ? 1 : 0}`;

    if (pipeline && graphKey === lastGraphKey) return pipeline;

    if (!scenePass) {
      scenePass = pass(scene, camera);
    }
    const sceneColor = scenePass.getTextureNode("output");
    const sceneDepth = scenePass.getTextureNode("depth");

    if (useAo && !aoPass) {
      aoPass = ao(sceneDepth, null as unknown as THREE.Node, camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 0.40;
      aoPass.samples.value = 6;
      aoPass.scale.value = 0.92;
    }

    if (useVol && !volRtt) {
      const volumetricNode = Fn(() => {
        const uvNode = uv();
        const rawDepth = sceneDepth.sample(uvNode).r;
        const centerLinDepth = projectionDepth(rawDepth, uNear, uFar).toConst();
        const result = vec4(0.0, 0.0, 0.0, 1.0).toVar();

        If(uVolCascadeEnabled.greaterThan(0.5).and(uGodRayStrength.greaterThan(0.01)).and(uSunAbove.greaterThan(0.01)), () => {
          const isSky = isBackgroundDepth(centerLinDepth).toConst();
          const rev = uReversedDepth.greaterThan(0.5);
          const skyClipZ = select(rev, float(0.001), float(0.999));
          const sampleDepthLin = isSky.select(projectionDepth(skyClipZ, uNear, uFar), centerLinDepth);
          const viewPosRaw = getViewPosition(uvNode, sampleDepthLin, uProjInv).toConst();
          const rawViewDist = length(viewPosRaw).toConst();
          const distMeters = isSky.select(float(46.0), min(rawViewDist, float(46.0))).toConst();
          const viewRayEnd = viewPosRaw.div(max(rawViewDist, float(0.001))).mul(distMeters).toConst();

          const jitter = interleavedGradientNoise(screenCoordinate);
          const maxRay = min(distMeters, float(46.0)).toConst();
          const ds = maxRay.div(24.0).toConst();
          const camDirWorld = normalize(uCamMatrixWorld.mul(vec4(viewRayEnd, 0.0)).xyz);
          const cosTheta = dot(camDirWorld, uSunWorld);
          const gVal = 0.72;
          const gHg = float(gVal);
          const hgDenom = pow(max(float(0.06), float(1 + gVal * gVal).sub(gHg.mul(2.0).mul(cosTheta))), float(1.5));
          const phaseAniso = min(float(0.05).add(float(0.95).mul(float(1 - gVal * gVal).div(hgDenom)).mul(0.30)), float(1.15)).toConst();

          const transmittance = float(1.0).toVar();
          const inScatter = vec3(0.0, 0.0, 0.0).toVar();
          const ambientAir = vec3(0.0045, 0.0118, 0.0175).toConst();
          const mistDensity = float(0.0022).add(uShelter.mul(0.0085)).add(uHaze.mul(0.0045)).toConst();
          const shaftScale = float(0.0052).add(uShelter.mul(0.0115)).add(uHaze.mul(0.0055)).toConst();
          const godStr = clamp(uGodRayStrength, float(0.0), float(1.2)).toConst();

          Loop({ start: int(0), end: int(24), type: "int", condition: "<" }, ({ i }) => {
            const tTap = float(i).add(jitter).div(24.0);
            const fracDist = tTap.mul(maxRay.div(max(distMeters, float(0.001))));
            const tapViewPos = viewRayEnd.mul(fracDist);
            const tapWorld = uCamMatrixWorld.mul(vec4(tapViewPos, 1.0)).xyz;
            const uvS = clamp(
              vec2(tapWorld.x.sub(uShadowArea.x).mul(uShadowArea.z), tapWorld.z.sub(uShadowArea.y).mul(uShadowArea.w)),
              vec2(0.001),
              vec2(0.999),
            );
            const farTex = shadowMapNode.sample(uvS).level(float(0));
            const farSun = farTex.r.mul(farTex.g).mul(0.65);

            const inSun = float(0.0).toVar();
            If(uVsmEnabled.greaterThan(0.5), () => {
              // VSM shadow lookup for rays across clipmaps 0..4
              const cVsm = clamp(floor(log2(max(distMeters.mul(fracDist).mul(0.2), float(1.0)))), float(0), float(4)).toConst();
              const orgV = select(
                cVsm.lessThan(0.5),
                uVsmOrigins[0],
                select(
                  cVsm.lessThan(1.5),
                  uVsmOrigins[1],
                  select(cVsm.lessThan(2.5), uVsmOrigins[2], select(cVsm.lessThan(3.5), uVsmOrigins[3], uVsmOrigins[4])),
                ),
              ).toConst();
              const puV = dot(tapWorld, uVsmBasisU).mul(orgV.w).toConst();
              const pvV = dot(tapWorld, uVsmBasisV).mul(orgV.w).toConst();
              const wuV = floor(puV).toConst();
              const wvV = floor(pvV).toConst();
              const inVsmWin = wuV
                .greaterThanEqual(orgV.x)
                .and(wuV.lessThan(orgV.x.add(float(VSM_VIRTUAL_PAGES))))
                .and(wvV.greaterThanEqual(orgV.y))
                .and(wvV.lessThan(orgV.y.add(float(VSM_VIRTUAL_PAGES))))
                .toConst();
              const wrapUV = int(uint(int(wuV)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)));
              const wrapVV = int(uint(int(wvV)).bitAnd(uint(VSM_VIRTUAL_PAGES - 1)));
              const ptCoord = select(inVsmWin, ivec2(wrapUV, int(cVsm).mul(VSM_VIRTUAL_PAGES).add(wrapVV)), ivec2(0, 0));
              const ptV = textureLoad(vsmPageTableNode, ptCoord, int(0)).toConst();
              const physXV = round(ptV.r.mul(255.0));
              const physYV = round(ptV.g.mul(255.0));
              const resVsm = inVsmWin.and(physXV.lessThan(31.5)).toConst();
              const stVsm = vec2(physXV.mul(VSM_PAGE_RES), physYV.mul(VSM_PAGE_RES))
                .add(float(VSM_PAGE_BORDER))
                .add(vec2(clamp(puV.sub(wuV), float(0.0), float(1.0)), clamp(pvV.sub(wvV), float(0.0), float(1.0))).mul(VSM_PAGE_ACTIVE_RES));
              const pxV = clamp(floor(stVsm), vec2(0), vec2(4095, 2047));
              const zTexV = textureLoad(cascadeDepthNode, ivec2(pxV), int(0)).r;
              const zStdV = uVsmDepth.x.sub(dot(tapWorld, uSunWorld)).mul(uVsmDepth.y);
              const zRecV = select(rev, float(1).sub(zStdV), zStdV);
              const shadowSunV = select(rev, step(zTexV, zRecV.add(0.0012)), step(zRecV.sub(0.0012), zTexV));
              inSun.assign(select(resVsm, shadowSunV, farSun));
            }).Else(() => {
              // Cascade shadow lookup
              const clip = uCascadeVP.mul(vec4(tapWorld, 1.0));
              const uvC = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
              const inBoxC = smoothstep(float(0.02), float(0.16), uvC.x)
                .mul(smoothstep(float(0.98), float(0.84), uvC.x))
                .mul(smoothstep(float(0.02), float(0.16), uvC.y))
                .mul(smoothstep(float(0.98), float(0.84), uvC.y))
                .mul(smoothstep(float(0.005), float(0.06), clip.z))
                .mul(smoothstep(float(0.995), float(0.92), clip.z));
              const pxC = clamp(floor(uvC.mul(uCascadeRes)), vec2(0), vec2(uCascadeRes.sub(1)));
              const zTexC = textureLoad(cascadeDepthNode, ivec2(pxC), int(0)).r;
              const shadowSunC = select(rev, step(zTexC, clip.z.add(0.0028)), step(clip.z.sub(0.0028), zTexC));
              inSun.assign(mix(farSun, shadowSunC, inBoxC));
            });
            const heightAtt = exp(max(float(0), tapWorld.y.sub(uCamWorld.y).add(4.0)).negate().mul(0.048));

            const sigmaT = mistDensity.mul(heightAtt).mul(godStr);
            const stepTrans = exp(sigmaT.mul(ds).negate());
            inScatter.addAssign(ambientAir.mul(float(1.0).sub(stepTrans)).mul(transmittance));
            inScatter.addAssign(uSunTint.mul(inSun).mul(phaseAniso).mul(uGodRayStrength).mul(uSunAbove).mul(shaftScale).mul(ds).mul(transmittance));
            transmittance.mulAssign(stepTrans);
          });

          result.assign(vec4(inScatter, transmittance));
        });

        return result;
      });
      volRtt = rtt(volumetricNode(), null, null, { resolutionScale: 0.5, type: THREE.HalfFloatType });
    }

    const aoTex = useAo && aoPass ? aoPass.getTextureNode() : null;
    const compositeNode = Fn(() => {
      const uvNode = uv();
      const base = sceneColor.sample(uvNode).toVar();
      const rawDepth = sceneDepth.sample(uvNode).r;
      const centerLinDepth = projectionDepth(rawDepth, uNear, uFar).toConst();
      const isSky = isBackgroundDepth(centerLinDepth).toConst();
      const depthJumpM = fwidth(centerLinDepth).mul(uFar).toConst();
      const solidSurface = isSky.select(float(0.0), float(1.0).sub(smoothstep(0.04, 0.22, depthJumpM))).toConst();

      const aoFactor =
        useAo && aoTex
          ? isSky
              .select(
                float(1.0),
                mix(float(1.0), max(aoTex.sample(uvNode).r, float(0.34)), clamp(uAoStrength, 0.0, 1.0).mul(mix(float(0.35), float(1.0), solidSurface))),
              )
              .toConst()
          : float(1.0).toConst();

      const rev = uReversedDepth.greaterThan(0.5);
      const skyClipZ = select(rev, float(0.001), float(0.999));
      const sampleDepthLin = isSky.select(projectionDepth(skyClipZ, uNear, uFar), centerLinDepth);
      const viewPosRaw = getViewPosition(uvNode, sampleDepthLin, uProjInv).toConst();
      const rawViewDist = length(viewPosRaw).toConst();

      const contactShadow = float(1.0).toVar();
      if (useContact) {
        const dPdx = dFdx(viewPosRaw);
        const dPdy = dFdy(viewPosRaw);
        const rawCross = cross(dPdx, dPdy);
        const unitN = rawCross.div(max(length(rawCross), float(1e-6)));
        const surfNView = select(dot(unitN, viewPosRaw).greaterThan(0.0), unitN.negate(), unitN).toConst();
        const jitter = interleavedGradientNoise(screenCoordinate);
        If(
          benchGate(
            isSky
              .not()
              .and(uContactStrength.greaterThan(0.01))
              .and(solidSurface.greaterThan(0.05))
              .and(rawViewDist.greaterThan(0.25))
              .and(rawViewDist.lessThan(16.0)),
          ),
          () => {
            const sunFacing = smoothstep(float(0.26), float(0.56), dot(surfNView, uSunView));
            const marchDist = mix(float(0.14), float(0.34), smoothstep(float(0.8), float(13.0), rawViewDist)).toConst();
            const startView = viewPosRaw.add(surfNView.mul(0.038)).toConst();
            const endView = startView.add(uSunView.normalize().mul(marchDist)).toConst();
            const startClip = uProj.mul(vec4(startView, 1.0)).toConst();
            const endClip = uProj.mul(vec4(endView, 1.0)).toConst();
            If(startClip.w.greaterThan(0.01).and(endClip.w.greaterThan(0.01)), () => {
              const startUv = getScreenPositionFromClip(startClip).toConst();
              const startLin = projectionDepth(startClip.z.div(startClip.w), uNear, uFar).toConst();
              const endUv = getScreenPositionFromClip(endClip).toConst();
              const endLin = projectionDepth(endClip.z.div(endClip.w), uNear, uFar).toConst();
              const duv = endUv.sub(startUv).mul(1.0 / 12.0).toConst();
              const dLin = endLin.sub(startLin).mul(1.0 / 12.0).toConst();
              const occ = float(0.0).toVar();
              const startFrac = jitter.add(0.45).toConst();
              const sUv = startUv.add(duv.mul(startFrac)).toVar();
              const rayLinDepth = startLin.add(dLin.mul(startFrac)).toVar();

              Loop({ start: int(0), end: int(12), type: "int", condition: "<" }, () => {
                sUv.addAssign(duv);
                rayLinDepth.addAssign(dLin);
                If(
                  sUv.x
                    .greaterThan(0.002)
                    .and(sUv.x.lessThan(0.998))
                    .and(sUv.y.greaterThan(0.002))
                    .and(sUv.y.lessThan(0.998)),
                  () => {
                    const sd = projectionDepth(sceneDepth.sample(sUv).r, uNear, uFar).toConst();
                    If(isBackgroundDepth(sd).not(), () => {
                      const dzMeters = rayLinDepth.sub(sd).mul(uFar);
                      If(dzMeters.greaterThan(float(0.068).add(rawViewDist.mul(0.008))).and(dzMeters.lessThan(0.26)), () => {
                        const borderFade = smoothstep(
                          float(0.004),
                          float(0.065),
                          min(min(sUv.x, float(1).sub(sUv.x)), min(sUv.y, float(1).sub(sUv.y))),
                        );
                        occ.assign(max(occ, smoothstep(float(0.26), float(0.075), dzMeters).mul(borderFade)));
                      });
                    });
                  },
                );
              });

              const distFade = float(1.0).sub(smoothstep(float(10.5), float(16.0), rawViewDist));
              contactShadow.assign(float(1.0).sub(occ.mul(0.48).mul(uContactStrength).mul(sunFacing).mul(distFade).mul(solidSurface)));
            });
          },
        );
      }

      const litShaded = base.rgb
        .mul(mix(vec3(0.50, 0.57, 0.66), vec3(1.0), aoFactor))
        .mul(contactShadow)
        .toConst();

      const volRgb = litShaded.toVar();
      if (useVol && volRtt) {
        const activeVol = volRtt;
        If(uVolCascadeEnabled.greaterThan(0.5).and(uGodRayStrength.greaterThan(0.01)).and(uSunAbove.greaterThan(0.01)), () => {
          const texelHalf = vec2(2.0).div(screenSize);
          const volSum = vec4(0.0, 0.0, 0.0, 0.0).toVar();
          const wSum = float(0.0).toVar();
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const tapUv = clamp(uvNode.add(vec2(ox, oy).mul(texelHalf)), vec2(0.001), vec2(0.999));
              const wSpatial = (ox === 0 ? 2 : 1) * (oy === 0 ? 2 : 1);
              const tapLin = projectionDepth(sceneDepth.sample(tapUv).r, uNear, uFar);
              const wDepth = exp(abs(tapLin.sub(centerLinDepth)).mul(uFar).mul(-1.2)).add(1e-3);
              const w = wDepth.mul(wSpatial);
              volSum.addAssign(activeVol.sample(tapUv).mul(w));
              wSum.addAssign(w);
            }
          }
          const vol = volSum.div(max(wSum, float(1e-4)));
          volRgb.assign(litShaded.mul(vol.a).add(vol.rgb));
        }).Else(() => {
          If(uGodRayStrength.greaterThan(0.01).and(uSunForward.greaterThan(0.02)), () => {
            const sunClip = uProj.mul(vec4(uSunView.mul(500.0), 1.0)).toConst();
            If(sunClip.w.greaterThan(0.1), () => {
              const sunUv = getScreenPositionFromClip(sunClip).toConst();
              const toSun = sunUv.sub(uvNode).toConst();
              const jitterR = interleavedGradientNoise(screenCoordinate.add(vec2(17.0, 31.0)));
              const delta = toSun.mul(0.68 / 8.0).toConst();
              const sampleUv = uvNode.add(delta.mul(jitterR)).toVar();
              const rayAccum = float(0.0).toVar();
              const weight = float(1.0).toVar();

              Loop({ start: int(0), end: int(8), type: "int", condition: "<" }, () => {
                sampleUv.addAssign(delta);
                const clampedUv = clamp(sampleUv, vec2(0.001), vec2(0.999));
                const tapDepth = projectionDepth(sceneDepth.sample(clampedUv).r, uNear, uFar);
                const skyMask = isBackgroundDepth(tapDepth).select(float(1.0), float(0.0));
                const inScreen = sampleUv.x
                  .greaterThan(0.0)
                  .and(sampleUv.x.lessThan(1.0))
                  .and(sampleUv.y.greaterThan(0.0))
                  .and(sampleUv.y.lessThan(1.0))
                  .select(float(1.0), float(0.0));
                rayAccum.addAssign(skyMask.mul(inScreen).mul(weight));
                weight.mulAssign(0.84);
              });

              const angularFalloff = smoothstep(0.82, 0.04, toSun.length());
              const shaft = rayAccum.div(8.0).mul(angularFalloff).mul(uGodRayStrength).mul(uSunForward);
              volRgb.addAssign(uSunTint.mul(shaft.mul(0.46)));
            });
          });
        });
      }

      const rawFinal = volRgb.mul(uExposure).toConst();
      const finLum = dot(rawFinal, vec3(0.2126, 0.7152, 0.0722));
      const toeCurve = mix(float(0.84), float(1.08), smoothstep(float(0.0), float(0.30), finLum));
      const splitTint = mix(vec3(0.95, 0.99, 1.05), vec3(1.05, 1.01, 0.95), smoothstep(float(0.08), float(0.65), finLum));
      return vec4(rawFinal.mul(toeCurve).mul(splitTint), base.a);
    })();

    if (!pipeline) pipeline = new THREE.RenderPipeline(renderer);

    let outputBase: THREE.Node<"vec4"> = compositeNode;
    if (useTaa) {
      compRtt?.dispose();
      taaRtt?.dispose();
      compRtt = rtt(compositeNode, null, null, { resolutionScale: 1.0, type: THREE.HalfFloatType });
      const compTex = compRtt;

      const rgbToYCoCg = (c: THREE.Node<"vec3">) =>
        vec3(
          c.r.mul(0.25).add(c.g.mul(0.5)).add(c.b.mul(0.25)),
          c.r.mul(0.5).sub(c.b.mul(0.5)),
          c.r.mul(-0.25).add(c.g.mul(0.5)).sub(c.b.mul(0.25)),
        );
      const yCoCgToRgb = (y: THREE.Node<"vec3">) =>
        max(
          vec3(0),
          vec3(
            y.x.add(y.y).sub(y.z),
            y.x.add(y.z),
            y.x.sub(y.y).sub(y.z),
          ),
        );

      const taaResolveNode = Fn(() => {
        const uvNode = uv();
        const curr = compTex.sample(uvNode).toConst();
        const dx = vec2(uTaaTexel.x, float(0));
        const dy = vec2(float(0), uTaaTexel.y);
        const cL = compTex.sample(clamp(uvNode.sub(dx), vec2(0.001), vec2(0.999))).rgb;
        const cR = compTex.sample(clamp(uvNode.add(dx), vec2(0.001), vec2(0.999))).rgb;
        const cD = compTex.sample(clamp(uvNode.sub(dy), vec2(0.001), vec2(0.999))).rgb;
        const cU = compTex.sample(clamp(uvNode.add(dy), vec2(0.001), vec2(0.999))).rgb;

        // Reproject world pixel via unjittered camera matrices.
        const rawDepth = sceneDepth.sample(uvNode).r;
        const ndcX = uvNode.x.mul(2.0).sub(1.0);
        const ndcY = float(1.0).sub(uvNode.y.mul(2.0));
        const wPos = uCurrUnjitteredInvVP.mul(vec4(ndcX, ndcY, rawDepth, float(1.0)));
        const wP = wPos.xyz.div(max(abs(wPos.w), float(1e-5))).mul(select(wPos.w.greaterThanEqual(0), float(1), float(-1)));
        const prevClip = uPrevUnjitteredVP.mul(vec4(wP, float(1.0)));
        const pInvW = float(1.0).div(max(abs(prevClip.w), float(1e-5)));
        const prevUv = vec2(prevClip.x.mul(pInvW).mul(0.5).add(0.5), float(0.5).sub(prevClip.y.mul(pInvW).mul(0.5)));
        const valid = prevUv.x.greaterThan(0.002)
          .and(prevUv.x.lessThan(0.998))
          .and(prevUv.y.greaterThan(0.002))
          .and(prevUv.y.lessThan(0.998))
          .and(prevClip.w.greaterThan(0.0))
          .and(uTaaReset.lessThan(0.5));

        // 5-tap YCoCg mean/stddev neighborhood variance box clipping.
        const yC = rgbToYCoCg(curr.rgb);
        const yL = rgbToYCoCg(cL);
        const yR = rgbToYCoCg(cR);
        const yD = rgbToYCoCg(cD);
        const yU = rgbToYCoCg(cU);
        const m1 = yC.add(yL).add(yR).add(yD).add(yU).div(5.0);
        const m2 = yC.mul(yC).add(yL.mul(yL)).add(yR.mul(yR)).add(yD.mul(yD)).add(yU.mul(yU)).div(5.0);
        const sd = pow(max(vec3(0), m2.sub(m1.mul(m1))), vec3(0.5));
        const yMin = m1.sub(sd.mul(1.18));
        const yMax = m1.add(sd.mul(1.18));

        const histRaw = taaHistoryNode.sample(clamp(prevUv, vec2(0.001), vec2(0.999))).rgb;
        const histClamped = yCoCgToRgb(clamp(rgbToYCoCg(histRaw), yMin, yMax));

        // Karis luma anti-flicker blend + gentle unsharp tap for razor-crisp pine needles & twigs.
        const sharp = max(vec3(0), curr.rgb.mul(1.12).sub(cL.add(cR).add(cD).add(cU).mul(0.03)));
        const lumaC = dot(sharp, vec3(0.2126, 0.7152, 0.0722));
        const lumaH = dot(histClamped, vec3(0.2126, 0.7152, 0.0722));
        const wC = float(0.18).div(float(1.0).add(lumaC));
        const wH = float(0.82).div(float(1.0).add(lumaH));
        const blended = sharp.mul(wC).add(histClamped.mul(wH)).div(max(wC.add(wH), float(1e-4)));
        return vec4(select(valid, blended, sharp), curr.a);
      })();

      taaRtt = rtt(taaResolveNode, null, null, { resolutionScale: 1.0, type: THREE.HalfFloatType });
      outputBase = taaRtt as unknown as THREE.Node<"vec4">;
    } else {
      compRtt?.dispose();
      compRtt = null;
      taaRtt?.dispose();
      taaRtt = null;
    }

    if (useBloom) {
      bloomPass?.dispose();
      bloomPass = bloom(outputBase, uBloomStrength, 0.42, 1.15);
      bloomPass.setResolutionScale(0.5);
      pipeline.outputNode = outputBase.add(bloomPass);
    } else {
      bloomPass?.dispose();
      bloomPass = null;
      pipeline.outputNode = outputBase;
    }
    pipeline.needsUpdate = true;
    pipelineReady = false;
    lastGraphKey = graphKey;
    return pipeline;
  };

  let currentExposure = 1.0;
  let boundShadows: BiomePostShadowView | null = null;

  function applyShadows(shadows: BiomePostShadowView | null): void {
    boundShadows = shadows;
    if (shadows) {
      cascadeDepthNode.value = shadows.vsmEnabled ? shadows.vsmPhysicalDepthTex : shadows.cascadeSampleDepthTex;
      shadowMapNode.value = shadows.shadowTex;
      vsmPageTableNode.value = shadows.vsmEnabled ? shadows.vsmPageTableTex : placeholderPageTable;
      uCascadeVP.value.copy(shadows.cascadeViewProj);
      uCascadeRes.value = shadows.cascadeResolution;
      uShadowArea.value.set(
        shadows.bounds.x0,
        shadows.bounds.z0,
        1 / Math.max(1e-3, shadows.bounds.width),
        1 / Math.max(1e-3, shadows.bounds.depth),
      );
      uReversedDepth.value = shadows.cascadeReversedDepth ? 1 : 0;
      uVolCascadeEnabled.value = shadows.cascadeEnabled && settings.nearShadows ? 1 : 0;
      uVsmEnabled.value = shadows.vsmEnabled ? 1 : 0;
      uVsmBasisU.value.copy(shadows.vsmBasisU);
      uVsmBasisV.value.copy(shadows.vsmBasisV);
      uVsmDepth.value.copy(shadows.vsmDepthInfo);
      for (let c = 0; c < uVsmOrigins.length && c < shadows.vsmOrigins.length; c++) {
        uVsmOrigins[c].value.copy(shadows.vsmOrigins[c]);
      }
    } else {
      cascadeDepthNode.value = placeholderDepth;
      shadowMapNode.value = placeholderShadow;
      vsmPageTableNode.value = placeholderPageTable;
      uVolCascadeEnabled.value = 0;
      uVsmEnabled.value = 0;
    }
  }

  function applySettings(): void {
    const targetTm = settings.enabled ? toneMappingConstant(settings.toneMapping) : THREE.NoToneMapping;
    if (renderer.toneMapping !== targetTm) {
      renderer.toneMapping = targetTm;
      if (pipeline) {
        pipeline.needsUpdate = true;
        pipelineReady = false;
      }
    }
    uAoStrength.value = settings.ao ? settings.aoStrength : 0.0;
    uContactStrength.value = settings.contactShadows ? 1.0 : 0.0;
    uGodRayStrength.value = settings.godRays;
    uBloomStrength.value = settings.bloom;
    uVolCascadeEnabled.value = boundShadows && boundShadows.cascadeEnabled && settings.nearShadows ? 1 : 0;
    if (!settings.enabled || !settings.autoExposure) {
      currentExposure = 1.0;
      uExposure.value = 1.0;
    }
    renderer.toneMappingExposure = needsPostPipeline() ? 1.0 : currentExposure;
  }

  applySettings();

  function syncCameraToRendererProjection(): void {
    const rAny = renderer as unknown as { coordinateSystem?: number; reversedDepthBuffer?: boolean };
    const camAny = camera as unknown as { coordinateSystem?: number; reversedDepth?: boolean; _reversedDepth?: boolean };
    let rebuild = false;
    if (rAny.reversedDepthBuffer === true && camAny.reversedDepth !== true) {
      camAny._reversedDepth = true;
      rebuild = true;
    }
    if (rAny.coordinateSystem !== undefined && camAny.coordinateSystem !== rAny.coordinateSystem) {
      camAny.coordinateSystem = rAny.coordinateSystem;
      rebuild = true;
    }
    if (rebuild) {
      camera.updateProjectionMatrix();
    }
  }

  return {
    settings,

    setSettings(patch: Partial<BiomePostDetail>): void {
      Object.assign(settings, resolvePostDetail({ ...settings, ...patch }));
      applySettings();
    },

    setShadows(shadows: BiomePostShadowView | null): void {
      applyShadows(shadows);
    },

    applyCameraJitter(): void {
      if (!settings.enabled || !settings.taa) return;
      syncCameraToRendererProjection();
      camera.updateWorldMatrix(true, false);
      _savedProj.copy(camera.projectionMatrix);
      renderer.getDrawingBufferSize(_drawSize);
      const dw = Math.max(1, Math.round(_drawSize.x));
      const dh = Math.max(1, Math.round(_drawSize.y));
      uTaaTexel.value.set(1 / dw, 1 / dh);
      const [jx, jy] = halton23(_taaFrame);
      camera.projectionMatrix.elements[8] += (jx * 2) / dw;
      camera.projectionMatrix.elements[9] += (jy * 2) / dh;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      _jitterActive = true;
    },

    clearCameraJitter(): void {
      if (!_jitterActive) return;
      camera.projectionMatrix.copy(_savedProj);
      camera.projectionMatrixInverse.copy(_savedProj).invert();
      _jitterActive = false;
    },

    resetTaaHistory(): void {
      _taaNeedsReset = true;
      _hasPrevVP = false;
      uTaaReset.value = 1.0;
    },

    update({ sun, sunTint, sunElevDeg, shelterAtCam, snow, dt, shadows, reversedDepth, haze }: BiomePostUpdateParams): void {
      camera.updateWorldMatrix(true, false);
      if (settings.enabled && settings.taa) {
        const unjitteredProj = _jitterActive ? _savedProj : camera.projectionMatrix;
        _currUnjitteredVP.multiplyMatrices(unjitteredProj, camera.matrixWorldInverse);
        _currUnjitteredInvVP.copy(_currUnjitteredVP).invert();
        uCurrUnjitteredInvVP.value.copy(_currUnjitteredInvVP);
      }
      uCamMatrixWorld.value.copy(camera.matrixWorld);
      camera.getWorldPosition(uCamWorld.value);
      uProj.value.copy(camera.projectionMatrix);
      uProjInv.value.copy(camera.projectionMatrixInverse);
      uNear.value = camera.near;
      uFar.value = camera.far;

      camera.getWorldDirection(_camFwd);
      const lookSun = dotSun(_camFwd, sun);
      const sunAbove = smooth01(-4, 6, sunElevDeg);
      uSunForward.value = smooth01(0.28, 0.92, lookSun) * sunAbove;
      uSunAbove.value = smooth01(-2, 8, sunElevDeg);
      uShelter.value = clamp01(shelterAtCam);
      if (haze !== undefined) uHaze.value = clamp01(haze);

      uSunWorld.value.copy(sun).normalize();
      _sunView.copy(sun).transformDirection(camera.matrixWorldInverse).normalize();
      uSunView.value.copy(_sunView);
      uSunTint.value.copy(sunTint);

      if (shadows !== undefined) applyShadows(shadows);
      if (reversedDepth !== undefined) uReversedDepth.value = reversedDepth ? 1 : 0;

      if (settings.enabled && settings.autoExposure) {
        const dayLift = 0.9 + 0.1 * smooth01(-2, 18, sunElevDeg);
        const lowSunLift = 1.0 + (1.0 - smooth01(4, 22, sunElevDeg)) * 0.14;
        const canopyLift = 1.0 + clamp01(shelterAtCam) * 0.44;
        const snowClamp = 1.0 - clamp01(snow) * 0.16;
        const targetExp = Math.max(
          0.78,
          Math.min(1.48, dayLift * lowSunLift * canopyLift * snowClamp),
        );
        const alpha = 1 - Math.exp(-Math.max(0.01, dt) * 1.8);
        currentExposure += (targetExp - currentExposure) * alpha;
        uExposure.value = currentExposure;
      } else {
        currentExposure = 1.0;
        uExposure.value = 1.0;
      }
      renderer.toneMappingExposure = needsPostPipeline() ? 1.0 : currentExposure;
    },

    render(): void {
      if (!settings.enabled) {
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.render(scene, camera);
        return;
      }
      const targetTm = toneMappingConstant(settings.toneMapping);
      if (!needsPostPipeline()) {
        renderer.toneMapping = targetTm;
        renderer.toneMappingExposure = currentExposure;
        renderer.render(scene, camera);
        return;
      }
      if (renderer.toneMapping !== targetTm) {
        renderer.toneMapping = targetTm;
        if (pipeline) {
          pipeline.needsUpdate = true;
          pipelineReady = false;
        }
      }
      renderer.toneMappingExposure = 1.0;
      const activePipeline = ensurePipeline();

      // Ensure external HalfFloat TAA history target matches drawing buffer size (zero TSL cycle!).
      if (settings.taa && taaRtt) {
        renderer.getDrawingBufferSize(_drawSize);
        const tw = Math.max(1, Math.round(_drawSize.x));
        const th = Math.max(1, Math.round(_drawSize.y));
        if (!taaHistoryRt || taaHistoryRt.width !== tw || taaHistoryRt.height !== th) {
          taaHistoryRt?.dispose();
          taaHistoryRt = new THREE.RenderTarget(tw, th, {
            type: THREE.HalfFloatType,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: false,
            generateMipmaps: false,
          });
          taaHistoryNode.value = taaHistoryRt.texture;
          _taaNeedsReset = true;
          _hasPrevVP = false;
        }
        uTaaReset.value = _taaNeedsReset || !_hasPrevVP ? 1.0 : 0.0;
      }

      if (!asyncHooks || pipelineReady) {
        activePipeline.render();
      } else {
        const quad = (activePipeline as unknown as { _quadMesh?: object })._quadMesh;
        const missed = asyncHooks.async(() => activePipeline.render(), quad);
        if (missed === 0) pipelineReady = true;
      }

      if (settings.taa && taaRtt && taaHistoryRt) {
        const rtSrc = (taaRtt as unknown as { renderTarget?: THREE.RenderTarget }).renderTarget;
        if (rtSrc?.texture) {
          renderer.copyTextureToTexture(rtSrc.texture, taaHistoryRt.texture);
        }
        _prevUnjitteredVP.copy(_currUnjitteredVP);
        uPrevUnjitteredVP.value.copy(_prevUnjitteredVP);
        _hasPrevVP = true;
        _taaNeedsReset = false;
        _taaFrame = (_taaFrame + 1) & 7;
      }
    },

    dispose(): void {
      if (_jitterActive) {
        camera.projectionMatrix.copy(_savedProj);
        camera.projectionMatrixInverse.copy(_savedProj).invert();
        _jitterActive = false;
      }
      volRtt?.dispose();
      volRtt = null;
      compRtt?.dispose();
      compRtt = null;
      taaRtt?.dispose();
      taaRtt = null;
      taaHistoryRt?.dispose();
      taaHistoryRt = null;
      placeholderTaa.dispose();
      placeholderDepth.dispose();
      placeholderShadow.dispose();
      placeholderPageTable.dispose();
      aoPass?.dispose();
      aoPass = null;
      bloomPass?.dispose();
      bloomPass = null;
      scenePass?.dispose();
      scenePass = null;
      pipeline?.dispose();
      pipeline = null;
      lastGraphKey = "";
    },
  };
}

function dotSun(a: THREE.Vector3, b: THREE.Vector3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
