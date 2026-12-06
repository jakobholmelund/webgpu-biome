// HDR WebGPU post-processing pipeline: half-res GTAO, screen-space contact shadows,
// radial crepuscular god-rays, eye-adaptation auto-exposure, selective HDR bloom,
// and AgX / Neutral / ACES Filmic tone mapping.

import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import {
  Fn,
  If,
  Loop,
  clamp,
  float,
  fwidth,
  getScreenPositionFromClip,
  getViewPosition,
  int,
  interleavedGradientNoise,
  isBackgroundDepth,
  max,
  mix,
  pass,
  projectionDepth,
  screenCoordinate,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { benchGate, pipelinesOf } from "webgpu-stage";
import { type BiomePostDetail, type ToneMapMode, biomeDetailForPreset, resolvePostDetail } from "./detail.ts";

export interface BiomePostUpdateParams {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  sunElevDeg: number;
  shelterAtCam: number;
  snow: number;
  dt: number;
}

export interface BiomePostPipeline {
  readonly settings: BiomePostDetail;
  setSettings(patch: Partial<BiomePostDetail>): void;
  update(params: BiomePostUpdateParams): void;
  render(): void;
  dispose(): void;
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

  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode("output");
  const sceneDepth = scenePass.getTextureNode("depth");

  const aoPass = ao(sceneDepth, null as unknown as THREE.Node, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.55;
  aoPass.samples.value = 6;
  aoPass.scale.value = 0.95;
  const aoTex = aoPass.getTextureNode();

  const compositeNode = Fn(() => {
    const uvNode = uv();
    const base = sceneColor.sample(uvNode).toVar();
    const rawDepth = sceneDepth.sample(uvNode).r;
    const centerLinearDepth = projectionDepth(rawDepth, uNear, uFar).toConst();
    const isSky = isBackgroundDepth(centerLinearDepth).toConst();
    const depthJumpM = fwidth(centerLinearDepth).mul(uFar).toConst();
    const solidSurface = isSky.select(float(0.0), float(1.0).sub(smoothstep(0.04, 0.22, depthJumpM))).toConst();

    // 1. Half-resolution GTAO darkened softly on geometry (skip sky dome and dampen on cutout silhouette edges).
    const aoRaw = max(aoTex.sample(uvNode).r, float(0.48));
    const aoFactor = isSky.select(
      float(1.0),
      mix(float(1.0), aoRaw, clamp(uAoStrength, 0.0, 1.0).mul(mix(float(0.35), float(1.0), solidSurface))),
    ).toConst();

    // 2. 5-tap clip-interpolated contact shadows along the sun direction near continuous ground/roots/boulders.
    const contactShadow = float(1.0).toVar();
    If(
      benchGate(
        isSky
          .not()
          .and(uContactStrength.greaterThan(0.01))
          .and(solidSurface.greaterThan(0.05))
          .and(centerLinearDepth.lessThan(0.25)),
      ),
      () => {
        const viewPos = getViewPosition(uvNode, centerLinearDepth, uProjInv).toConst();
        const distMeters = viewPos.z.negate().toConst();
        If(distMeters.greaterThan(0.25).and(distMeters.lessThan(15.0)), () => {
          const jitter = interleavedGradientNoise(screenCoordinate);
          const marchDist = mix(0.14, 0.28, smoothstep(1.5, 14.0, distMeters));
          const endView = viewPos.add(uSunView.normalize().mul(marchDist)).toConst();
          const endClip = uProj.mul(vec4(endView, 1.0)).toConst();
          If(endClip.w.greaterThan(0.01), () => {
            const endUv = getScreenPositionFromClip(endClip).toConst();
            const endLinDepth = projectionDepth(endClip.z.div(endClip.w), uNear, uFar).toConst();
            const duv = endUv.sub(uvNode).mul(1.0 / 5.0).toConst();
            const dLin = endLinDepth.sub(centerLinearDepth).mul(1.0 / 5.0).toConst();
            const occ = float(0.0).toVar();
            const startFrac = jitter.add(0.45).toConst();
            const sUv = uvNode.add(duv.mul(startFrac)).toVar();
            const rayLinDepth = centerLinearDepth.add(dLin.mul(startFrac)).toVar();

            Loop({ start: int(0), end: int(5), type: "int", condition: "<" }, () => {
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
                    // Smaller linear depth = closer to camera = potential occluder between ray and camera.
                    const dzMeters = rayLinDepth.sub(sd).mul(uFar);
                    If(dzMeters.greaterThan(0.02).and(dzMeters.lessThan(0.32)), () => {
                      occ.assign(max(occ, smoothstep(0.32, 0.08, dzMeters)));
                    });
                  });
                },
              );
            });

            const distFade = float(1.0).sub(smoothstep(10.0, 15.0, distMeters));
            contactShadow.assign(float(1.0).sub(occ.mul(0.24).mul(uContactStrength).mul(distFade).mul(solidSurface)));
          });
        });
      },
    );

    const shadedRgb = base.rgb.mul(mix(vec3(0.76, 0.8, 0.85), vec3(1.0), aoFactor)).mul(
      mix(float(1.0), contactShadow, float(0.85)),
    );

    // 3. 16-tap radial crepuscular god-rays through tree crowns when facing low/mid sun.
    const godRayRgb = vec3(0.0).toVar();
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
        godRayRgb.assign(uSunTint.mul(shaft.mul(0.46)));
      });
    });

    const exposed = shadedRgb.mul(uExposure).add(godRayRgb.mul(mix(float(1.0), uExposure, 0.35)));
    return vec4(exposed, base.a);
  })();

  const bloomSource = sceneColor.mul(uExposure);
  const bloomPass = bloom(bloomSource, uBloomStrength, 0.42, 1.08);
  bloomPass.setResolutionScale(0.5);

  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = compositeNode.add(bloomPass);
  const asyncHooks = pipelinesOf(renderer);
  let pipelineReady = false;

  let currentExposure = 1.0;

  function applySettings(): void {
    const targetTm = toneMappingConstant(settings.toneMapping);
    if (renderer.toneMapping !== targetTm) {
      renderer.toneMapping = targetTm;
      pipeline.needsUpdate = true;
      pipelineReady = false;
    }
    renderer.toneMappingExposure = 1.0;
    uAoStrength.value = settings.ao ? settings.aoStrength : 0.0;
    uContactStrength.value = settings.contactShadows ? 1.0 : 0.0;
    uGodRayStrength.value = settings.godRays;
    uBloomStrength.value = settings.bloom;
    if (!settings.autoExposure) {
      currentExposure = 1.0;
      uExposure.value = 1.0;
    }
  }

  applySettings();

  return {
    settings,

    setSettings(patch: Partial<BiomePostDetail>): void {
      Object.assign(settings, resolvePostDetail({ ...settings, ...patch }));
      applySettings();
    },

    update({ sun, sunTint, sunElevDeg, shelterAtCam, snow, dt }: BiomePostUpdateParams): void {
      camera.updateWorldMatrix(true, false);
      uProj.value.copy(camera.projectionMatrix);
      uProjInv.value.copy(camera.projectionMatrixInverse);
      uNear.value = camera.near;
      uFar.value = camera.far;

      camera.getWorldDirection(_camFwd);
      const lookSun = dotSun(_camFwd, sun);
      const sunAbove = smooth01(-4, 6, sunElevDeg);
      uSunForward.value = smooth01(0.28, 0.92, lookSun) * sunAbove;

      _sunView.copy(sun).transformDirection(camera.matrixWorldInverse).normalize();
      uSunView.value.copy(_sunView);
      uSunTint.value.copy(sunTint);

      if (settings.autoExposure) {
        const dayLift = 0.9 + 0.1 * smooth01(-2, 18, sunElevDeg);
        const lowSunLift = 1.0 + (1.0 - smooth01(4, 22, sunElevDeg)) * 0.14;
        const canopyLift = 1.0 + clamp01(shelterAtCam) * 0.36;
        const snowClamp = 1.0 - clamp01(snow) * 0.16;
        const targetExp = Math.max(
          0.78,
          Math.min(1.48, dayLift * lowSunLift * canopyLift * snowClamp),
        );
        const alpha = 1 - Math.exp(-Math.max(0.01, dt) * 1.8);
        currentExposure += (targetExp - currentExposure) * alpha;
        uExposure.value = currentExposure;
      } else {
        uExposure.value = 1.0;
      }
    },

    render(): void {
      if (!settings.enabled) {
        renderer.render(scene, camera);
        return;
      }
      const targetTm = toneMappingConstant(settings.toneMapping);
      if (renderer.toneMapping !== targetTm) {
        renderer.toneMapping = targetTm;
        pipeline.needsUpdate = true;
        pipelineReady = false;
      }
      if (!asyncHooks || pipelineReady) {
        pipeline.render();
        return;
      }
      const quad = (pipeline as unknown as { _quadMesh?: object })._quadMesh;
      const missed = asyncHooks.async(() => pipeline.render(), quad);
      if (missed === 0) pipelineReady = true;
    },

    dispose(): void {
      aoPass.dispose();
      bloomPass.dispose();
      scenePass.dispose();
      pipeline.dispose();
    },
  };
}

function dotSun(a: THREE.Vector3, b: THREE.Vector3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
