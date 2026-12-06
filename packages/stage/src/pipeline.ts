// WebGPU post-processing pipeline: GTAO, screen-space contact shadow, bloom,
// quarter-res sun shafts, close-focus / soft-foreground blur, and split-tone grading.

import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  clamp,
  dot,
  float,
  fract,
  getScreenPositionFromClip,
  getViewPosition,
  length,
  max,
  min,
  mix,
  pass,
  perspectiveDepthToViewZ,
  rtt,
  sRGBTransferOETF,
  screenCoordinate,
  screenUV,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { REVERSED_DEPTH } from "./boot.ts";
import { type LookGrade } from "./look.ts";
import { pipelinesOf } from "./pipelines.ts";
import { BENCH, benchGate, typedWgslFn, uBenchEager } from "./tsl.ts";

const IS_DEV = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);

export const wgslContactShadowEvalFn = typedWgslFn<"float">(`
  fn wgsl_contact_shadow_eval(center_dist: f32, d123: vec3f, d456: vec3f, strength: f32) -> f32 {
    if (center_dist <= 0.15 || center_dist > 85.0 || strength <= 0.001) {
      return 0.0;
    }
    let bias = 0.022 + center_dist * 0.0024;
    let max_thick = 0.24 + center_dist * 0.032;
    var diffs = array<f32, 6>(d123.x, d123.y, d123.z, d456.x, d456.y, d456.z);
    var hit: f32 = 0.0;
    for (var i: i32 = 0; i < 6; i++) {
      let df = diffs[i];
      if (df > bias && df < max_thick) {
        let w = 1.0 - f32(i) * 0.11;
        let fade_edge = smoothstep(bias, bias * 1.45, df) * (1.0 - smoothstep(max_thick * 0.65, max_thick, df));
        hit = max(hit, w * fade_edge);
      }
    }
    let dist_atten = 1.0 - smoothstep(48.0, 85.0, center_dist);
    return clamp(hit * dist_atten * strength, 0.0, 1.0);
  }
`);

export function finishTsl(hdr: THREE.Node<"vec3">, grade: LookGrade | null = null): THREE.Node<"vec3"> {
  const over = max(hdr.sub(0.92), vec3(0));
  const compressed = min(hdr, vec3(0.92)).add(over.div(over.mul(1.1).add(1)));
  const gc = clamp(sRGBTransferOETF(compressed) as THREE.Node<"vec3">, float(0), float(1)).toVar();
  if (grade) {
    const sh = vec3(...grade.shadow);
    const li = vec3(...grade.light);
    const lum0 = dot(gc, vec3(0.2126, 0.7152, 0.0722));
    gc.addAssign(
      sh.mul(float(1).sub(smoothstep(float(0), float(0.55), lum0))).add(
        li.mul(smoothstep(float(0.4), float(1), lum0)),
      ),
    );
    gc.assign(mix(gc, gc.mul(gc).mul(float(3).sub(gc.mul(2))), float(grade.contrast)));
    const lum1 = dot(gc, vec3(0.2126, 0.7152, 0.0722));
    gc.assign(clamp(mix(vec3(lum1), gc, float(grade.saturation)), float(0), float(1)));
  }
  return gc;
}

function discBlurTsl(
  sample: (uv: THREE.Node<"vec2">) => THREE.Node<"vec3">,
  radius: THREE.Node<"float">,
  aspect: THREE.Node<"float">,
): THREE.Node<"vec3"> {
  return Fn(() => {
    const out = sample(screenUV).toVar();
    If(benchGate(radius.greaterThan(1e-5)), () => {
      let sum: THREE.Node<"vec3"> = out;
      for (let i = 0; i < 8; i++) {
        const a = i * 2.39996323;
        const r = Math.sqrt((i + 0.5) / 8);
        sum = sum.add(sample(screenUV.add(vec2(Math.cos(a) * r, Math.sin(a) * r).mul(radius).div(vec2(aspect, 1)))));
      }
      out.assign(sum.div(9));
    });
    return out;
  })();
}

export function closeFocusTsl(
  sample: (uv: THREE.Node<"vec2">) => THREE.Node<"vec3">,
  focusY: THREE.Node<"float">,
  aspect: THREE.Node<"float">,
): THREE.Node<"vec3"> {
  const off = screenUV.y.sub(focusY);
  const blur = smoothstep(float(0.05), float(0.5), off.negate())
    .mul(1.0)
    .add(smoothstep(float(0.12), float(0.6), off).mul(0.55));
  const radius = blur.mul(0.011);
  return discBlurTsl(sample, radius, aspect);
}

const SOFT_EDGE = 0.55;
const CORNER_SHADE = 0.14;

export function softForegroundTsl(
  sample: (uv: THREE.Node<"vec2">) => THREE.Node<"vec3">,
  viewDist: THREE.Node<"float">,
  softWithin: THREE.Node<"float">,
  aspect: THREE.Node<"float">,
): THREE.Node<"vec3"> {
  const near = float(1).sub(smoothstep(softWithin.mul(0.72), softWithin, viewDist));
  const side = smoothstep(float(0.3), float(0.5), abs(screenUV.x.sub(0.5))).mul(SOFT_EDGE);
  const blur = max(near, side);
  const radius = blur.mul(0.0075);
  return discBlurTsl(sample, radius, aspect);
}

export interface PipelineAtmosphereInputs {
  uCamProj: THREE.Node<"mat4">;
  uCamProjInv: THREE.Node<"mat4">;
  uCamNear: THREE.Node<"float">;
  uCamFar: THREE.Node<"float">;
  uSunView: { value: THREE.Vector3 } & THREE.Node<"vec3">;
  uSky: { value: THREE.Vector4 } & THREE.Node<"vec4">;
  uSunColor: THREE.Node<"vec3"> | THREE.Node<"color">;
  uShadeTint: THREE.Node<"vec3"> | THREE.Node<"color">;
  uContactShadowStrength: THREE.Node<"float">;
}

export interface WebGpuPipeline {
  render(closeFocusY?: number | null, softWithin?: number | null): void;
  uShaftStrength: { value: number };
  setLevel(level: number): void;
  setParts(parts: { bloom: boolean; shafts: boolean; ao: boolean } | null): void;
  dispose(): void;
}

export function createWebGpuPipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  atmo: PipelineAtmosphereInputs,
  getGrade: () => LookGrade | null = () => null,
): WebGpuPipeline {
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode("output");
  const sceneDepth = scenePass.getTextureNode("depth");
  const aoPass = ao(sceneDepth, null as unknown as THREE.Node, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.52;
  aoPass.scale.value = 0.9;
  aoPass.samples.value = 6;
  const bloomPass = bloom(sceneColor, 0.16, 0.35, 0.92);
  const uAspect = uniform(1);
  const uShaftStrength = uniform(0.35);

  const SHAFT_STEPS = 20;
  const sunShafts = () => {
    const sunUv = getScreenPositionFromClip(atmo.uCamProj.mul(vec4(atmo.uSunView.mul(1000.0), 1.0)));
    const ahead = smoothstep(float(0.05), float(0.35), atmo.uSunView.z.negate());
    const out = step(float(1e-4), atmo.uSky.w).mul(ahead);
    const toSun = sunUv.sub(screenUV);
    const span = vec2(uAspect, 1);
    const reach = min(float(1), float(0.55).div(max(length(toSun.mul(span)), float(1e-4))));
    const stride = toSun.mul(reach).div(SHAFT_STEPS);
    const jitter = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
    let sum: THREE.Node<"float"> = float(0);
    for (let i = 0; i < SHAFT_STEPS; i++) {
      const uv = screenUV.add(stride.mul(jitter.add(i)));
      const inside = step(float(0), uv.x).mul(step(uv.x, float(1))).mul(step(float(0), uv.y)).mul(step(uv.y, float(1)));
      const skyDepth = sceneDepth.sample(clamp(uv, vec2(0.001), vec2(0.999))).r;
      const sky = REVERSED_DEPTH ? step(skyDepth, float(0.000001)) : step(float(0.999999), skyDepth);
      const near = float(1).sub(smoothstep(float(0.0), float(0.6), length(uv.sub(sunUv).mul(span))));
      sum = sum.add(sky.mul(inside).mul(near).mul(near).mul(Math.pow(0.94, i)));
    }
    return sum.div(SHAFT_STEPS).mul(out);
  };
  const shaftsTex = rtt(Fn(() => vec4(sunShafts(), 0, 0, 1))(), null, null, {
    resolutionScale: 0.25,
    type: THREE.UnsignedByteType,
  });
  const uShaftsLive = uniform(1);
  const shaftsShow = () => {
    const live = atmo.uSky.value.w >= 1e-4 && -atmo.uSunView.value.z > 0.05 && uShaftStrength.value > 0;
    uShaftsLive.value = live ? 1 : 0;
    shaftsTex.autoUpdate = live || (BENCH && uBenchEager.value > 0.5);
  };

  const uFocusY = uniform(0.6);
  const uSoftWithin = uniform(3.3);
  const uGradeShadow = uniform(new THREE.Vector3());
  const uGradeLight = uniform(new THREE.Vector3());
  const uGradeContrast = uniform(0);
  const uGradeSat = uniform(1);

  const syncGradeUniforms = () => {
    const g = getGrade();
    if (g) {
      uGradeShadow.value.set(...g.shadow);
      uGradeLight.value.set(...g.light);
      uGradeContrast.value = g.contrast;
      uGradeSat.value = g.saturation;
    } else {
      uGradeShadow.value.set(0, 0, 0);
      uGradeLight.value.set(0, 0, 0);
      uGradeContrast.value = 0;
      uGradeSat.value = 1;
    }
  };

  const applyDynamicGrade = (hdr: THREE.Node<"vec3">): THREE.Node<"vec3"> => {
    const over = max(hdr.sub(0.92), vec3(0));
    const compressed = min(hdr, vec3(0.92)).add(over.div(over.mul(1.1).add(1)));
    const gc = clamp(sRGBTransferOETF(compressed) as THREE.Node<"vec3">, float(0), float(1)).toVar();
    const lum0 = dot(gc, vec3(0.2126, 0.7152, 0.0722));
    gc.addAssign(
      uGradeShadow
        .mul(float(1).sub(smoothstep(float(0), float(0.55), lum0)))
        .add(uGradeLight.mul(smoothstep(float(0.4), float(1), lum0))),
    );
    gc.assign(mix(gc, gc.mul(gc).mul(float(3).sub(gc.mul(2))), uGradeContrast));
    const lum1 = dot(gc, vec3(0.2126, 0.7152, 0.0722));
    gc.assign(clamp(mix(vec3(lum1), gc, uGradeSat), float(0), float(1)));
    return gc;
  };

  const output = (withBloom: boolean, withShafts: boolean, withAo: boolean, closeFocus: boolean, softNear: boolean) =>
    Fn(() => {
      const centerDepth = sceneDepth.sample(screenUV).r;
      const viewPos = getViewPosition(screenUV, centerDepth, atmo.uCamProjInv).toConst();
      const viewDist = viewPos.z.negate();
      const stepScale = mix(float(1.0), viewDist.div(22.0), smoothstep(float(14.0), float(45.0), viewDist));
      const sampleRayDiff = (stepM: number) => {
        const rayView = viewPos.add(atmo.uSunView.mul(float(stepM).mul(stepScale)));
        const rayUv = getScreenPositionFromClip(atmo.uCamProj.mul(vec4(rayView, 1.0)));
        const inBounds = rayUv.x
          .greaterThan(0.002)
          .and(rayUv.x.lessThan(0.998))
          .and(rayUv.y.greaterThan(0.002))
          .and(rayUv.y.lessThan(0.998));
        const tapDepth = sceneDepth.sample(clamp(rayUv, vec2(0.002), vec2(0.998))).level(float(0)).r;
        const tapDist = perspectiveDepthToViewZ(tapDepth, atmo.uCamNear, atmo.uCamFar).negate();
        return inBounds.select(rayView.z.negate().sub(tapDist), float(-999.0));
      };

      const contactShadow = float(0).toVar();
      If(
        benchGate(
          viewDist.greaterThan(0.15).and(viewDist.lessThanEqual(85.0)).and(atmo.uContactShadowStrength.greaterThan(0.001)),
        ),
        () => {
          const d123 = vec3(sampleRayDiff(0.06), sampleRayDiff(0.16), sampleRayDiff(0.34));
          const d456 = vec3(sampleRayDiff(0.62), sampleRayDiff(1.05), sampleRayDiff(1.65));
          contactShadow.assign(wgslContactShadowEvalFn(viewDist, d123, d456, atmo.uContactShadowStrength));
        },
      );

      let shade: THREE.Node<"float"> = contactShadow.mul(0.32);
      if (withAo && !closeFocus) {
        const distFade = float(1).sub(smoothstep(float(42), float(88), viewDist));
        const aoOcc = float(1).sub(aoPass.getTextureNode().sample(screenUV).r).mul(distFade);
        shade = max(aoOcc.mul(0.24), shade);
      }

      const sceneNode = closeFocus
        ? closeFocusTsl((uvNode) => sceneColor.sample(uvNode).level(float(0)).rgb, uFocusY, uAspect)
        : softNear
          ? softForegroundTsl((uvNode) => sceneColor.sample(uvNode).level(float(0)).rgb, viewDist, uSoftWithin, uAspect)
          : sceneColor.rgb;
      const shaded = sceneNode.mul(mix(vec3(1), atmo.uShadeTint as THREE.Node<"vec3">, shade));
      const bloomed = withBloom ? shaded.add(bloomPass.rgb) : shaded;
      const lit = withShafts
        ? bloomed.add(
            (atmo.uSunColor as THREE.Node<"vec3">)
              .mul(shaftsTex.sample(screenUV).r)
              .mul(uShaftStrength)
              .mul(uShaftsLive),
          )
        : bloomed;
      const fromMiddle = length(screenUV.sub(0.5).mul(vec2(1, 0.85)));
      const framed = softNear
        ? lit.mul(float(1).sub(smoothstep(float(0.34), float(0.72), fromMiddle).mul(CORNER_SHADE)))
        : lit;
      return vec4(applyDynamicGrade(framed), 1);
    })();

  const built = new Map<number, THREE.RenderPipeline>();
  let pipeline: THREE.RenderPipeline | null = null;
  let level = 0;
  let close = false;
  let soft = false;
  let shown = -1;
  let forced: { bloom: boolean; shafts: boolean; ao: boolean } | null = null;

  const show = () => {
    const parts = forced ?? { bloom: level < 1, shafts: level < 1, ao: level < 2 };
    const mode = close ? 1 : soft ? 2 : 0;
    const key = (parts.bloom ? 1 : 0) | (parts.shafts ? 2 : 0) | (parts.ao ? 4 : 0) | (mode << 3);
    if (key === shown) return;
    shown = key;
    let made = built.get(key);
    if (!made) {
      made = new THREE.RenderPipeline(renderer, output(parts.bloom, parts.shafts, parts.ao, close, !close && soft));
      made.outputColorTransform = false;
      built.set(key, made);
    }
    pipeline = made;
  };
  show();

  const hooks = pipelinesOf(renderer);
  const whole = new Set<THREE.RenderPipeline>();
  let lastWhole: THREE.RenderPipeline | null = null;
  const draw = (p: THREE.RenderPipeline) => {
    if (!hooks || whole.has(p)) {
      p.render();
      lastWhole = p;
      return;
    }
    const quad = (p as unknown as { _quadMesh?: object })._quadMesh;
    const missed = hooks.async(() => p.render(), quad);
    if (missed === 0) {
      whole.add(p);
      lastWhole = p;
    } else if (lastWhole) {
      lastWhole.render();
    }
  };

  return {
    render: (closeFocusY = null, softWithin = null) => {
      uAspect.value = camera.aspect;
      close = closeFocusY !== null;
      if (closeFocusY !== null) uFocusY.value = closeFocusY;
      soft = softWithin !== null;
      if (softWithin !== null) uSoftWithin.value = softWithin;
      syncGradeUniforms();
      show();
      shaftsShow();
      draw(pipeline!);
    },
    uShaftStrength,
    setLevel: (to: number) => {
      level = to;
      show();
    },
    setParts: (parts) => {
      if (!IS_DEV) return;
      forced = parts;
      show();
    },
    dispose: () => {
      aoPass.dispose();
      bloomPass.dispose();
      shaftsTex.dispose();
      scenePass.dispose();
      for (const p of built.values()) p.dispose();
      built.clear();
      whole.clear();
      lastWhole = null;
      pipeline = null;
    },
  };
}
