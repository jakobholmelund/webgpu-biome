// Volumetric-look multi-layer cumulus + high cirrus sky dome coupled to `uCloud` & `Atmosphere`.
// Zero `webgpu-grass` dependency; uses only 2 sampled textures (`skyLut` + `noiseTex`).

import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  clamp,
  dot,
  exp,
  float,
  max,
  mix,
  normalize,
  positionGeometry,
  pow,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Atmosphere } from "webgpu-trees";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export interface BiomeSky {
  readonly mesh: THREE.Mesh;
  update(
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    cloudOffsetX: number,
    cloudOffsetZ: number,
    cloudCover: number,
    camPos: THREE.Vector3,
  ): void;
  dispose(): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepNum(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Deterministic analytic cloud density sample (`0..1`) matching the shader cloud coverage curve. */
export function evalCloudCoverageSample(x: number, z: number, cover: number): number {
  const cov = clamp01(cover);
  if (cov <= 0.01) return 0;
  const fbm =
    0.5 +
    0.24 *
      (Math.sin(x * 0.032 + z * 0.017) +
        Math.sin(z * 0.041 - x * 0.013) +
        0.75 * Math.sin((x + z) * 0.021));
  return smoothstepNum(0.66 - cov * 0.45, 0.95 - cov * 0.28, fbm);
}

/** Build the physical sky + multi-layer volumetric cloud dome synchronized with `uCloud`. */
export function createBiomeSky(opts: {
  atmosphere: Atmosphere;
  noiseTex: THREE.DataTexture;
  radius?: number;
}): BiomeSky {
  const { atmosphere, noiseTex, radius = 7400 } = opts;

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** `(cloudOffsetX, cloudOffsetZ, cloudCover, camXZScale)` */
  const uCloud = uniform(new THREE.Vector4(0, 0, 0.22, 0.00055));
  const uCamXZ = uniform(new THREE.Vector2(0, 0));

  const sampleCloudFbm = (p: Vec2): Float => {
    const warp = texture(noiseTex, p.mul(0.000022)).rg.sub(0.5).mul(420);
    const pw = p.add(warp);
    const n1 = texture(noiseTex, pw.mul(0.000048)).r;
    const n2 = texture(noiseTex, pw.mul(0.000125).add(vec2(0.37, 0.71))).g;
    const n3 = texture(noiseTex, pw.mul(0.00029).sub(vec2(0.19, 0.53))).b;
    // Cauliflower billow cell detail erodes soft FBM outlines into crisp cumulus turrets.
    const macro = n1.mul(0.62).add(n2.mul(0.38));
    const billow = float(1).sub(abs(n3.mul(2).sub(1)));
    const fineErode = float(1).sub(abs(texture(noiseTex, pw.mul(0.00062).add(vec2(0.61, 0.23))).a.mul(2).sub(1)));
    return clamp(macro.sub(float(1).sub(billow).mul(0.14)).sub(float(1).sub(fineErode).mul(0.06)), float(0), float(1));
  };

  const evalCloudDensity = (p: Vec2, cov: Float, elev: Float): Float => {
    const fbm = sampleCloudFbm(p);
    const edgeSpan = mix(float(0.24), float(0.14), smoothstep(float(0.05), float(0.45), elev));
    const threshLo = float(0.56).sub(cov.mul(0.42));
    const threshHi = threshLo.add(edgeSpan);
    return smoothstep(threshLo, threshHi, fbm).mul(step(float(0.01), cov));
  };

  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });

  mat.colorNode = Fn(() => {
    const d = normalize(positionGeometry);
    const cosTheta = dot(d, uSun);
    const lowSunLift = smoothstep(float(0.22), float(-0.02), uSun.y);
    let skyCol = atmosphere.skyColor(d) as Vec3;
    const winterZenith = mix(vec3(0.34, 0.42, 0.54), vec3(0.62, 0.67, 0.74), float(1).sub(clamp(d.y, float(0), float(1))));
    skyCol = skyCol.add(winterZenith.mul(lowSunLift).mul(0.45));

    // Subtle warm Mie solar aureole on clear sky surrounding the sun disk.
    const sunHalo = pow(clamp(cosTheta, float(0), float(1)), float(12)).mul(0.15).add(pow(clamp(cosTheta, float(0), float(1)), float(96)).mul(0.35));
    skyCol = skyCol.add(uSunTint.mul(sunHalo).mul(smoothstep(float(-0.04), float(0.12), d.y)));

    const aboveHorizon = smoothstep(float(0.012), float(0.18), d.y);
    const horizonMist = smoothstep(float(0.02), float(0.26), d.y);
    const cov = clamp(uCloud.z, float(0), float(1));

    // Curved earth cumulus slab projection (~1320 m altitude) locked to ground cloud shadow scroll `uCloud.xy`.
    const cDist = float(1320).div(max(d.y.add(0.075), float(0.08)));
    const pCumulus = uCamXZ.add(vec2(d.x, d.z).mul(cDist)).sub(vec2(uCloud.x, uCloud.y).mul(1.35));
    const cDens = evalCloudDensity(pCumulus, cov, d.y);

    // 4-step directional sun self-shadow march through the cumulus layer.
    const sunStepXZ = vec2(uSun.x, uSun.z).mul(float(175).div(max(uSun.y, float(0.2))));
    const d1 = evalCloudDensity(pCumulus.add(sunStepXZ.mul(0.35)), cov, d.y);
    const d2 = evalCloudDensity(pCumulus.add(sunStepXZ.mul(0.85)), cov, d.y);
    const d3 = evalCloudDensity(pCumulus.add(sunStepXZ.mul(1.55)), cov, d.y);
    const d4 = evalCloudDensity(pCumulus.add(sunStepXZ.mul(2.45)), cov, d.y);
    const tau = d1.mul(0.35).add(d2.mul(0.3)).add(d3.mul(0.22)).add(d4.mul(0.13)).add(cDens.mul(0.22));

    // Dual-octave Beer-Powder multiple scattering + anisotropic HG silver/gold linings + darker flat bases.
    const beer = exp(tau.negate().mul(1.85)).mul(0.68).add(exp(tau.negate().mul(0.42)).mul(0.32));
    const powder = float(1).sub(exp(cDens.negate().mul(3.6)).mul(0.62));
    const hgPos = pow(clamp(cosTheta, float(0), float(1)), float(8)).mul(0.65).add(pow(clamp(cosTheta, float(0), float(1)), float(48)).mul(1.25));
    const hgBack = pow(clamp(cosTheta.negate(), float(0), float(1)), float(3)).mul(0.16);
    const directEnergy = beer.mul(powder).add(hgPos.add(hgBack).mul(exp(tau.negate().mul(1.05))));

    const sunTopFactor = smoothstep(float(0.08), float(0.68), beer);
    const directCloud = uSunTint.mul(directEnergy).mul(mix(float(0.55), float(1.18), sunTopFactor));
    const baseSlate = mix(vec3(0.32, 0.38, 0.48), vec3(0.46, 0.5, 0.58), lowSunLift);
    const cloudAmbFloor = max(uShadeTint.mul(0.88), baseSlate.mul(0.82));
    // Thick flat cloud undersides read darker steel-blue while sunlit upper lobes glow warm gold/coral.
    const baseSelfShade = mix(float(0.58), float(1.02), sunTopFactor);
    const ambientCloud = cloudAmbFloor.mul(baseSelfShade).mul(float(0.72).add(cDens.mul(0.18)));
    const cloudLit = ambientCloud.add(directCloud.mul(0.96));

    // High-altitude wind-sheared cirrus layer (~5800 m) catching warm coral/gold twilight highlights.
    const ciDist = float(5800).div(max(d.y.add(0.06), float(0.065)));
    const pCirrus = uCamXZ.mul(0.32).add(vec2(d.x, d.z).mul(ciDist)).sub(vec2(uCloud.x, uCloud.y).mul(0.5));
    const ciShear = vec2(pCirrus.x.add(pCirrus.y.mul(0.35)), pCirrus.y.sub(pCirrus.x.mul(0.18)));
    const ciNoiseA = texture(noiseTex, vec2(ciShear.x.mul(0.000016), ciShear.y.mul(0.000056))).a;
    const ciNoiseB = texture(noiseTex, vec2(ciShear.x.mul(0.000046), ciShear.y.mul(0.00014)).add(vec2(0.41, 0.17))).b;
    const ciMask = smoothstep(float(0.56), float(0.86), ciNoiseA.mul(0.62).add(ciNoiseB.mul(0.38)))
      .mul(smoothstep(float(0.02), float(0.35), cov.add(0.14)))
      .mul(horizonMist)
      .mul(0.42);
    const ciCol = mix(cloudAmbFloor.mul(1.06), uSunTint.mul(1.38), float(0.48).add(clamp(cosTheta, float(0), float(1)).mul(0.52)));
    skyCol = mix(skyCol, ciCol, ciMask.mul(aboveHorizon));

    const alphaCumulus = clamp(cDens.mul(horizonMist).mul(aboveHorizon).mul(0.94), float(0), float(0.95));
    const finalSky = mix(skyCol, mix(skyCol, cloudLit, alphaCumulus), aboveHorizon);
    return vec4(finalSky, 1);
  })();

  const geo = new THREE.SphereGeometry(radius, 48, 28);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "biome-sky";
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;

  return {
    mesh,
    update(sun, sunTint, shadeTint, cloudOffsetX, cloudOffsetZ, cloudCover, camPos) {
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uCloud.value.set(cloudOffsetX, cloudOffsetZ, cloudCover, 0.00055);
      uCamXZ.value.set(camPos.x, camPos.z);
      mesh.position.set(camPos.x, 0, camPos.z);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
