// Shared WebGPU TSL atmosphere, sky dome, aerial perspective, cloud shadows, and 5-tap PCF sun shadow sampling.

import { createCloudLayer, type CloudLayerOptions } from "webgpu-clouds";
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  atan,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  fwidth,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { REVERSED_DEPTH } from "./boot.ts";
import {
  type Look,
  colour,
  makeCloudTexture,
  makeRidgeTexture,
  noiseTexture,
  relightCloudTexture,
} from "./look.ts";
import { snapOrthoShadowCamera } from "./sunshadow.ts";
import { benchGate, hash21Tsl, type SwappableTexture, typedWgslFn } from "./tsl.ts";

export const wgslTreeShadowUvFn = typedWgslFn<"vec2">(`
  fn wgsl_tree_shadow_uv(p: vec2f, sun: vec3f, wind: vec3f, time: f32) -> vec2f {
    let sun_h = sun.xz / max(sun.y, 0.18);
    let crown_p = p + sun_h * 7.2;
    let phase = crown_p.x * 0.21 + crown_p.y * 0.17;
    let windy = clamp(wind.z / 8.0, 0.0, 2.0);
    let gust = 0.5 + 0.5 * sin(time * (0.6 + wind.z * 0.12) + phase - dot(crown_p, wind.xy) * 0.08);
    let idle = vec2f(sin(time * 0.9 + phase), cos(time * 0.7 + phase * 1.3)) * 0.03 * (1.0 - min(windy, 1.0) * 0.5);
    let sway = (idle + wind.xy * windy * (0.05 + gust * 0.07)) * 4.4;
    let flutter = vec2f(
      sin(time * 3.4 + crown_p.x * 1.3 + crown_p.y * 0.9),
      cos(time * 2.9 - crown_p.x * 0.8 + crown_p.y * 1.4)
    ) * (0.04 + 0.05 * min(windy, 1.4));
    return p - sway - flutter;
  }
`);

export const wgslSunShadowEvalFn = typedWgslFn<"vec2">(`
  fn wgsl_sun_shadow_eval(ref_z: f32, taps0123: vec4f, tap4: f32, weight: f32) -> vec2f {
    if (weight <= 0.001) {
      return vec2f(1.0, 0.0);
    }
    let bias: f32 = 0.0008;
    let soft: f32 = 0.0014;
    let s0 = 1.0 - smoothstep(bias, bias + soft, ref_z - taps0123.x);
    let s1 = 1.0 - smoothstep(bias, bias + soft, ref_z - taps0123.y);
    let s2 = 1.0 - smoothstep(bias, bias + soft, ref_z - taps0123.z);
    let s3 = 1.0 - smoothstep(bias, bias + soft, ref_z - taps0123.w);
    let s4 = 1.0 - smoothstep(bias, bias + soft, ref_z - tap4);
    let lit = (s0 + s1 + s2 + s3 + s4) * 0.2;
    return vec2f(lit, weight);
  }
`);

export const wgslCanopyDappleFn = typedWgslFn<"float">(`
  fn wgsl_canopy_dapple(p: vec2f, open_raw: f32, wind: vec3f, time: f32) -> f32 {
    return open_raw;
  }
`);

export interface AtmosphereInit {
  look: Look;
  roughSeed?: number;
  fogRange?: [number, number];
  air?: [number, number, number, number];
  shadowSize?: number;
  shadowHalfM?: number;
  camNear?: number;
  camFar?: number;
  clouds?: CloudLayerOptions;
  cloudTex?: THREE.DataTexture;
  ridgeTex?: THREE.DataTexture;
}

export interface AtmosphereFrameSync {
  tSec: number;
  camPos: THREE.Vector3;
  groundY: number;
  camFwdX: number;
  camFwdZ: number;
  camera?: THREE.PerspectiveCamera;
  focusPos?: THREE.Vector3;
  contactShadowStrength?: number;
  wind?: THREE.Vector3;
}

export interface SkyDomeMeshOptions {
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
  name?: string;
  renderOrder?: number;
  frustumCulled?: boolean;
}

export function createSkyDomeMesh(
  colorNode: THREE.Node<"vec4">,
  options: SkyDomeMeshOptions = {},
): THREE.Mesh {
  const geo = new THREE.SphereGeometry(
    options.radius ?? 1800,
    options.widthSegments ?? 24,
    options.heightSegments ?? 12,
  );
  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  mat.colorNode = colorNode;
  const mesh = new THREE.Mesh(geo, mat);
  if (options.name) mesh.name = options.name;
  if (options.frustumCulled !== undefined) mesh.frustumCulled = options.frustumCulled;
  mesh.renderOrder = options.renderOrder ?? 1;
  return mesh;
}

export type TslAtmosphere = ReturnType<typeof createTslAtmosphere>;

export function createTslAtmosphere(init: AtmosphereInit) {
  const { look } = init;
  const clouds = init.clouds ? createCloudLayer(init.clouds) : null;
  const sunVec = new THREE.Vector3(...look.sun).normalize();

  const uTime = uniform(0);
  const uWind = uniform(new THREE.Vector3(0.8, 0.6, 1.8));
  const uSun = uniform(sunVec);
  const uSunTint = uniform(new THREE.Vector3(...look.sunTint));
  const uShadeTint = uniform(new THREE.Vector3(...look.shadeTint));
  const uTreeShadeTint = uniform(new THREE.Vector3(...look.treeShadeTint));
  const uLipTint = uniform(new THREE.Vector3(...look.lipTint));
  const uWarmTint = uniform(new THREE.Vector3(...look.warmTint));
  const uHaze = uniform(colour(look.haze));
  const uHazeSun = uniform(colour(look.hazeSun));
  const uTop = uniform(colour(look.skyTop));
  const uGround = uniform(new THREE.Vector3(look.ground.macro, look.ground.grain, look.ground.sheen));
  const uStripes = uniform(new THREE.Vector2(...look.ground.stripes));
  const uAir = uniform(new THREE.Vector4(...(init.air ?? [0.0014, 1 / 60, 0, 40])));
  const uFog = uniform(new THREE.Vector2(...(init.fogRange ?? [220, 1200])));
  const uRoughSeed = uniform(init.roughSeed ?? 1);
  const uCamHorizFwd = uniform(new THREE.Vector2(0, 1));
  const uCamAbove = uniform(0);
  const uBall = uniform(new THREE.Vector3());
  const uSunView = uniform(new THREE.Vector3(0.4, 0.3, -0.8));
  const uCamProj = uniform(new THREE.Matrix4());
  const uCamProjInv = uniform(new THREE.Matrix4());
  const uCamNear = uniform(init.camNear ?? 0.1);
  const uCamFar = uniform(init.camFar ?? 2000);
  const uContactShadowStrength = uniform(1);
  const uRainMm = uniform(0);
  const uWaterSplash0 = uniform(new THREE.Vector4(0, 0, -999, 0));
  const uWaterSplash1 = uniform(new THREE.Vector4(0, 0, -999, 0));
  const sunViewScratch = new THREE.Vector3();

  const SUN_SHADOW_SIZE = init.shadowSize ?? 2048;
  // Move the following sun shadow map by whole pairs of texels: GPUs rasterize in 2x2 quads
  // and alpha-cutout foliage derivatives depend on quad alignment, so odd single-texel steps
  // flicker leaf shadow edges as the camera moves.
  const SUN_SHADOW_SNAP = Math.max(1, SUN_SHADOW_SIZE / 2);
  const SUN_SHADOW_HALF = init.shadowHalfM ?? 24;
  const sunShadowDepthTex = new THREE.DepthTexture(SUN_SHADOW_SIZE, SUN_SHADOW_SIZE);
  sunShadowDepthTex.name = "SunShadowDepthTexture";
  const sunShadowRT = new THREE.RenderTarget(SUN_SHADOW_SIZE, SUN_SHADOW_SIZE, {
    count: 0,
    depthBuffer: true,
    depthTexture: sunShadowDepthTex,
  });
  const sunShadowCam = new THREE.OrthographicCamera(
    -SUN_SHADOW_HALF,
    SUN_SHADOW_HALF,
    SUN_SHADOW_HALF,
    -SUN_SHADOW_HALF,
    2,
    172,
  );
  sunShadowCam.coordinateSystem = THREE.WebGPUCoordinateSystem;
  (sunShadowCam as unknown as { _reversedDepth: boolean })._reversedDepth = REVERSED_DEPTH;
  sunShadowCam.updateProjectionMatrix();

  const uSunViewProj = uniform(new THREE.Matrix4());
  const uSunFocus = uniform(new THREE.Vector4(0, 0, 0, 0));
  const shadowFocusIn = new THREE.Vector3();
  const shadowFocusOut = new THREE.Vector3();

  const noiseTex = noiseTexture();
  const ownsCloudTex = !init.cloudTex;
  const ownsRidgeTex = !init.ridgeTex;
  const uCloudTex = init.cloudTex ?? makeCloudTexture(sunVec.x, sunVec.z);
  const uRidgeTex = init.ridgeTex ?? makeRidgeTexture(look);

  const uSky = uniform(new THREE.Vector4(look.sky.cloud, look.sky.cloudSoft, look.sky.hills * 1.5, look.sky.disc));
  const uCloudLit = uniform(colour(look.sky.cloudLit));
  const uCloudShade = uniform(colour(look.sky.cloudShade));
  const uHillFar = uniform(colour(look.sky.hillFar));
  const uHillNear = uniform(colour(look.sky.hillNear));
  const uSunColor = uniform(colour(look.sky.sunColor));
  const uGlow = uniform(look.sky.glow);

  const uColors = look.palette.map((hex) => {
    const c = colour(hex);
    return uniform(new THREE.Vector3(c.r, c.g, c.b));
  });

  const applyLook = (next: Look) => {
    const s = new THREE.Vector3(...next.sun).normalize();
    uSun.value.copy(s);
    uSunTint.value.set(...next.sunTint);
    uShadeTint.value.set(...next.shadeTint);
    uTreeShadeTint.value.set(...next.treeShadeTint);
    uLipTint.value.set(...next.lipTint);
    uWarmTint.value.set(...next.warmTint);
    uHaze.value.copy(colour(next.haze));
    uHazeSun.value.copy(colour(next.hazeSun));
    uTop.value.copy(colour(next.skyTop));
    uGround.value.set(next.ground.macro, next.ground.grain, next.ground.sheen);
    uStripes.value.set(...next.ground.stripes);
    uSky.value.set(next.sky.cloud, next.sky.cloudSoft, next.sky.hills * 1.5, next.sky.disc);
    uCloudLit.value.copy(colour(next.sky.cloudLit));
    uCloudShade.value.copy(colour(next.sky.cloudShade));
    uHillFar.value.copy(colour(next.sky.hillFar));
    uHillNear.value.copy(colour(next.sky.hillNear));
    uSunColor.value.copy(colour(next.sky.sunColor));
    uGlow.value = next.sky.glow;
    if (ownsCloudTex) relightCloudTexture(uCloudTex, s.x, s.z);
    for (let i = 0; i < Math.min(uColors.length, next.palette.length); i++) {
      const c = colour(next.palette[i]);
      uColors[i].value.set(c.r, c.g, c.b);
    }
  };

  const hazeColorTsl = Fn(([d]: [THREE.Node<"vec3">]) => {
    const sunHoriz = normalize(vec2(uSun.x, uSun.z));
    const toward = max(dot(vec2(d.x, d.z), sunHoriz), float(0));
    return mix(uHaze, uHazeSun, toward.mul(toward).mul(toward));
  });

  const airTransmitTsl = Fn(([world]: [THREE.Node<"vec3">]) => {
    const d = world.sub(cameraPosition);
    const dist = length(d);
    const k = uAir.y;
    const dy = d.y.mul(k);
    const small = abs(dy).lessThanEqual(1e-3);
    const ratio = small.select(float(1).sub(dy.mul(0.5)), float(1).sub(exp(dy.negate())).div(dy));
    const dens = exp(cameraPosition.y.sub(uAir.z).negate().mul(k)).mul(ratio);
    return exp(uAir.x.negate().mul(max(dist.sub(uAir.w), float(0))).mul(dens));
  });

  const cloudShadowFragTsl = Fn(([xz]: [THREE.Node<"vec2">]) => {
    const sunHoriz = vec2(uSun.x, uSun.z);
    const proj = xz.sub(sunHoriz.div(max(uSun.y, float(0.22))).mul(85.0));
    const drift = vec2(uWind.x, uWind.y).mul(max(uWind.z, float(2.4)).mul(0.55).mul(uTime)).add(vec2(0.8, 0.35).mul(uTime));
    const q = proj.add(drift);
    const c0 = texture(noiseTex, q.div(420.0)).r;
    const c1 = texture(noiseTex, q.div(165.0).add(vec2(0.37, 0.61))).g;
    const c = c0.mul(0.68).add(c1.mul(0.32));
    return float(0.38).add(float(0.62).mul(smoothstep(float(0.34), float(0.64), c)));
  });

  const cloudShadowVertTsl = Fn(([xz]: [THREE.Node<"vec2">]) => {
    const sunHoriz = vec2(uSun.x, uSun.z);
    const proj = xz.sub(sunHoriz.div(max(uSun.y, float(0.22))).mul(85.0));
    const drift = vec2(uWind.x, uWind.y).mul(max(uWind.z, float(2.4)).mul(0.55).mul(uTime)).add(vec2(0.8, 0.35).mul(uTime));
    const q = proj.add(drift);
    const c0 = texture(noiseTex, q.div(420.0)).level(float(0)).r;
    const c1 = texture(noiseTex, q.div(165.0).add(vec2(0.37, 0.61))).level(float(0)).g;
    const c = c0.mul(0.68).add(c1.mul(0.32));
    return float(0.38).add(float(0.62).mul(smoothstep(float(0.34), float(0.64), c)));
  });

  const sunlightTsl = Fn(([n]: [THREE.Node<"vec3">]) => {
    const steep = normalize(vec3(n.x.mul(2.6), n.y, n.z.mul(2.6)));
    return clamp(float(0.62).add(dot(steep, uSun).sub(uSun.y).mul(1.25)), float(0), float(1));
  });

  const makeSkyColorTsl = (explicitLod: boolean) =>
    Fn(([d, aa]: [THREE.Node<"vec3">, THREE.Node<"float">]) => {
      const hz = hazeColorTsl(d);
      const col = mix(hz, uTop, pow(smoothstep(float(0), float(0.5), d.y), float(0.75))).toVar();
      const sd = max(dot(d, uSun), float(0));
      col.addAssign(uSunColor.mul(pow(sd, float(5)).mul(0.16).add(pow(sd, float(48)).mul(0.3))).mul(uGlow));

      const up = max(d.y, float(0));
      const cUv = vec2(d.x, d.z).div(up.add(0.16)).mul(1.5).add(vec2(uTime.mul(0.0035), uTime.mul(0.0012))).div(12.0);
      const cloudSample = explicitLod ? texture(uCloudTex, cUv).level(float(1.0)) : texture(uCloudTex, cUv).bias(float(-0.7));
      const edge = float(0.5).add(float(0.5).sub(uSky.x).mul(0.55));
      const cover = smoothstep(edge, edge.add(mix(float(0.012), float(0.17), uSky.y)), cloudSample.r);
      const cLight = clamp(float(0.55).add(cloudSample.r.sub(cloudSample.g).mul(5.0)), float(0), float(1));
      const cloudCol = mix(uCloudShade, uCloudLit, cLight);
      const low = smoothstep(float(0), float(0.07), d.y);
      const cloudMix = cover.mul(low).mul(step(float(1e-4), uSky.x));
      col.assign(mix(col, mix(hz, cloudCol, float(0.35).add(float(0.65).mul(smoothstep(float(0), float(0.3), d.y)))), cloudMix));

      const ridgeU = atan(d.z, d.x).mul(0.15915494).add(0.5);
      const ridge = explicitLod ? texture(uRidgeTex, vec2(ridgeU, 0.5)).level(float(0)) : texture(uRidgeTex, vec2(ridgeU, 0.5));
      const farTop = ridge.r.mul(uSky.z);
      const nearTop = ridge.g.mul(uSky.z);
      col.assign(mix(col, mix(hz, uHillFar, float(0.6)), smoothstep(farTop.add(aa), farTop.sub(aa), d.y)));
      col.assign(mix(col, mix(hz, uHillNear, float(0.75)), smoothstep(nearTop.add(aa), nearTop.sub(aa), d.y)));
      return mix(hz, col, smoothstep(float(-0.012), float(0.03), d.y));
    });

  const skyColourTsl = makeSkyColorTsl(false);
  const skyColourExplicitTsl = makeSkyColorTsl(true);

  const syncFrame = (f: AtmosphereFrameSync) => {
    uTime.value = f.tSec;
    if (f.wind) uWind.value.copy(f.wind);
    uCamAbove.value = f.camPos.y - f.groundY;
    const hLen = Math.hypot(f.camFwdX, f.camFwdZ) || 1;
    uCamHorizFwd.value.set(f.camFwdX / hLen, f.camFwdZ / hLen);
    if (f.focusPos) uBall.value.copy(f.focusPos);
    if (f.camera) {
      uCamProj.value.copy(f.camera.projectionMatrix);
      uCamProjInv.value.copy(f.camera.projectionMatrixInverse);
      uCamNear.value = f.camera.near;
      uCamFar.value = f.camera.far;
      sunViewScratch.copy(uSun.value).transformDirection(f.camera.matrixWorldInverse).normalize();
      uSunView.value.copy(sunViewScratch);
    }
    uContactShadowStrength.value = f.contactShadowStrength ?? 1;
  };

  const updateSunShadowCamera = (focusX: number, focusY: number, focusZ: number) => {
    shadowFocusIn.set(focusX, focusY, focusZ);
    snapOrthoShadowCamera({
      camera: sunShadowCam,
      sunDir: uSun.value,
      focus: shadowFocusIn,
      halfExtent: SUN_SHADOW_HALF,
      resolution: SUN_SHADOW_SNAP,
      distance: 85,
      reversedDepth: REVERSED_DEPTH,
      outViewProj: uSunViewProj.value,
      outSnappedFocus: shadowFocusOut,
    });
    uSunFocus.value.set(shadowFocusOut.x, shadowFocusOut.y, shadowFocusOut.z, 1);
  };

  const treeOpenTsl = (
    pXZ: THREE.Node<"vec2">,
    worldPos: THREE.Node<"vec3">,
    shadeTex: THREE.Texture | SwappableTexture,
    uRegion: THREE.Node<"vec4">,
    fast = false,
  ): THREE.Node<"float"> => {
    const pWarped = wgslTreeShadowUvFn(pXZ, uSun, uWind, uTime);
    const uvWarped = clamp(
      pWarped.sub(vec2(uRegion.x, uRegion.y)).mul(vec2(uRegion.z, uRegion.w)),
      float(0.001),
      float(0.999),
    );
    const rawOpen = ("at" in shadeTex ? shadeTex.at(uvWarped) : texture(shadeTex, uvWarped)).level(float(0)).r;
    const bakedOpen = wgslCanopyDappleFn(pXZ, rawOpen, uWind, uTime);

    const clip = uSunViewProj.mul(vec4(worldPos, 1.0));
    const uv = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
    const edge = max(abs(clip.x), abs(clip.y));
    const inRange = clip.z.greaterThan(0.001).and(clip.z.lessThan(0.999)).and(edge.lessThan(0.98));
    const weight = uSunFocus.w.mul(inRange.select(float(1).sub(smoothstep(float(0.75), float(0.96), edge)), float(0)));

    const fromSun = (d: THREE.Node<"float">): THREE.Node<"float"> => (REVERSED_DEPTH ? float(1).sub(d) : d);
    const sh = Fn(() => {
      const res = vec2(1, 0).toVar();
      If(benchGate(weight.greaterThan(0.001)), () => {
        if (fast) {
          const d0 = fromSun(texture(sunShadowDepthTex, clamp(uv, vec2(0.001), vec2(0.999))).level(float(0)).r);
          res.assign(wgslSunShadowEvalFn(fromSun(clip.z), vec4(d0, d0, d0, d0), d0, weight));
        } else {
          const ang = hash21Tsl(pXZ.mul(13.7)).mul(6.2831853);
          const sampleTap = (idx: number) => {
            const rr = Math.sqrt((idx + 0.5) / 5) * (1.75 / SUN_SHADOW_SIZE);
            const a = ang.add(idx * 2.39996323);
            const tapUv = clamp(uv.add(vec2(cos(a), sin(a)).mul(rr)), vec2(0.001), vec2(0.999));
            return fromSun(texture(sunShadowDepthTex, tapUv).level(float(0)).r);
          };
          res.assign(
            wgslSunShadowEvalFn(
              fromSun(clip.z),
              vec4(sampleTap(0), sampleTap(1), sampleTap(2), sampleTap(3)),
              sampleTap(4),
              weight,
            ),
          );
        }
      });
      return res;
    })();

    const casterShadow = float(1.0).sub(sh.x).mul(sh.y);
    return clamp(bakedOpen.sub(casterShadow.mul(0.88)), float(-0.48), float(1.0));
  };

  return {
    clouds,
    noiseTex,
    uCloudTex,
    uRidgeTex,
    uTime,
    uWind,
    uSun,
    uSunTint,
    uShadeTint,
    uTreeShadeTint,
    uLipTint,
    uWarmTint,
    uHaze,
    uHazeSun,
    uTop,
    uGround,
    uStripes,
    uAir,
    uFog,
    uRoughSeed,
    uSky,
    uCloudLit,
    uCloudShade,
    uHillFar,
    uHillNear,
    uSunColor,
    uGlow,
    uColors,
    uCamHorizFwd,
    uCamAbove,
    uBall,
    uSunView,
    uCamProj,
    uCamProjInv,
    uCamNear,
    uCamFar,
    uContactShadowStrength,
    uRainMm,
    uWaterSplash0,
    uWaterSplash1,
    sunShadowRT,
    sunShadowCam,
    sunShadowDepthTex,
    uSunViewProj,
    uSunFocus,
    hazeColorTsl,
    airTransmitTsl,
    cloudShadowFragTsl,
    cloudShadowVertTsl,
    sunlightTsl,
    skyColourTsl,
    skyColourExplicitTsl,
    updateSunShadowCamera,
    treeOpenTsl,
    applyLook,
    syncFrame,
    dispose: () => {
      clouds?.dispose();
      if (ownsCloudTex) uCloudTex.dispose();
      if (ownsRidgeTex) uRidgeTex.dispose();
      sunShadowRT.dispose();
      sunShadowDepthTex.dispose();
    },
  };
}

export function buildTslSky(atmo: {
  skyColourTsl: (d: THREE.Node<"vec3">, aa: THREE.Node<"float">) => THREE.Node<"vec3">;
  uSun: THREE.Node<"vec3">;
  uSky: THREE.Node<"vec4">;
  uSunColor: THREE.Node<"vec3"> | THREE.Node<"color">;
}): THREE.Mesh {
  const skyDirV = normalize(positionLocal).toVarying("vSkyDir");
  const colorNode = Fn(() => {
    const d = normalize(skyDirV);
    const col = atmo.skyColourTsl(d, fwidth(d.y).mul(1.2)).toVar();
    const sd = max(dot(d, atmo.uSun), float(0));
    const r = atmo.uSky.w.mul(0.055);
    const t = r.mul(r).mul(0.5);
    const discMask = smoothstep(t.mul(1.12), t.mul(0.9), float(1).sub(sd))
      .mul(step(float(1e-4), atmo.uSky.w))
      .mul(smoothstep(float(-0.012), float(0.03), d.y));
    col.assign(mix(col, atmo.uSunColor as THREE.Node<"vec3">, discMask));
    return vec4(col, 1);
  })();
  return createSkyDomeMesh(colorNode, {
    radius: 1800,
    widthSegments: 24,
    heightSegments: 12,
    renderOrder: 1,
  });
}

function makeWhiteShadeFallback(): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared swappable baked tree-shade map so actors keep their compiled shader materials across
 * region/hole switches when the incoming shade texture matches format and filters.
 */
export class TreeShade {
  private readonly fallback = makeWhiteShadeFallback();
  readonly map = texture(this.fallback);
  readonly region = uniform(new THREE.Vector4(0, 0, 1, 1));
  ready = false;

  setRegion(tex: THREE.Texture, r: { x0: number; z0: number; width: number; depth: number }): void {
    this.map.value = tex;
    this.region.value.set(r.x0, r.z0, 1 / r.width, 1 / r.depth);
    this.ready = true;
  }

  setHole(tex: THREE.Texture, r: { x0: number; z0: number; width: number; depth: number }): void {
    this.setRegion(tex, r);
  }

  open(
    atmo: { uSun: THREE.Node<"vec3">; uWind: THREE.Node<"vec3">; uTime: THREE.Node<"float"> },
    wp: THREE.Node<"vec2">,
  ): THREE.Node<"float"> {
    const pWarped = wgslTreeShadowUvFn(wp, atmo.uSun, atmo.uWind, atmo.uTime);
    const uvSh = clamp(
      pWarped.sub(vec2(this.region.x, this.region.y)).mul(vec2(this.region.z, this.region.w)),
      float(0.001),
      float(0.999),
    );
    const rawOpen = this.map.sample(uvSh).level(float(0)).r;
    return wgslCanopyDappleFn(wp, rawOpen, atmo.uWind, atmo.uTime);
  }

  dispose(): void {
    this.fallback.dispose();
  }
}
