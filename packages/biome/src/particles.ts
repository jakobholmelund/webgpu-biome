// Lightweight GPU ambient life particle pass (`2048` camera-wrapped billboard motes, snow, needles, butterflies, and mist).
// Zero extra textures and zero storage buffers (`<= 16` textures & `<= 8` storage buffers).

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  step,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { type BiomeRecipeId } from "./recipe-specs.ts";

type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface BiomeParticles {
  readonly object: THREE.Mesh;
  update(
    camera: THREE.Camera,
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    wind: readonly [number, number, number],
    timeS: number,
    snow: number,
    density: number,
  ): void;
  dispose(): void;
}

const PARTICLE_COUNT = 420;

function hash01(i: number, seed: number): number {
  let h = Math.imul(i ^ seed, 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Build an instanced 46m × 16m × 46m camera-wrapped ambient particle volume (`0` textures). */
export function createBiomeParticles(opts: { recipeId: BiomeRecipeId }): BiomeParticles {
  const { recipeId } = opts;

  const baseGeo = new THREE.PlaneGeometry(1, 1, 2, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseGeo.index;
  instGeo.setAttribute("position", baseGeo.getAttribute("position"));
  instGeo.setAttribute("uv", baseGeo.getAttribute("uv"));

  const seedData = new Float32Array(PARTICLE_COUNT * 4);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    seedData[i * 4] = hash01(i, 101);
    seedData[i * 4 + 1] = hash01(i, 307);
    seedData[i * 4 + 2] = hash01(i, 613);
    seedData[i * 4 + 3] = hash01(i, 911);
  }
  const seedAttr = new THREE.InstancedBufferAttribute(seedData, 4);
  instGeo.setAttribute("aSeed", seedAttr);
  instGeo.instanceCount = PARTICLE_COUNT;

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** `(windX, windZ, speedMs, timeS)` */
  const uWindTime = uniform(new THREE.Vector4(0.8, 0.6, 3.2, 0));
  /** `(snow, density, isCoastal, isForest)` */
  const uStyle = uniform(
    new THREE.Vector4(
      0,
      0.22,
      recipeId === "danishCoastalHeath" || recipeId === "palmLagoon" ? 1 : 0,
      recipeId === "woodlandMeadow" || recipeId === "coastRedwood" ? 1 : 0,
    ),
  );
  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

  const aSeed = attribute("aSeed", "vec4") as unknown as Vec4;
  const s0 = aSeed.x;
  const s1 = aSeed.y;
  const s2 = aSeed.z;
  const s3 = aSeed.w;
  const timeS = uWindTime.w;
  const snowAmt = clamp(uStyle.x, float(0), float(1));
  const densityAmt = clamp(uStyle.y, float(0), float(1));

  // Torus-wrapped particle centers inside 48 m × 16 m × 48 m around `cameraPosition`.
  const boxXZ = float(48);
  const boxY = float(16);
  const driftRateXZ = float(0.18).add(snowAmt.mul(0.55)).add(uStyle.z.mul(0.25)).mul(max(uWindTime.z, float(0.8)));
  const fallRate = mix(float(0.08), float(2.15), snowAmt);
  const swirl = vec3(
    sin(timeS.mul(float(0.9).add(s2.mul(1.2))).add(s0.mul(6.283))).mul(0.55),
    sin(timeS.mul(float(1.1).add(s3.mul(1.4))).add(s1.mul(6.283))).mul(0.35),
    cos(timeS.mul(float(0.85).add(s1.mul(1.3))).add(s2.mul(6.283))).mul(0.55),
  );

  const relX = fract(s0.sub(cameraPosition.x.div(boxXZ)).add(uWindTime.x.mul(driftRateXZ).mul(timeS).div(boxXZ))).sub(0.5).mul(boxXZ);
  const relY = fract(s1.sub(cameraPosition.y.div(boxY)).sub(fallRate.mul(timeS).div(boxY))).sub(0.5).mul(boxY);
  const relZ = fract(s2.sub(cameraPosition.z.div(boxXZ)).add(uWindTime.y.mul(driftRateXZ).mul(timeS).div(boxXZ))).sub(0.5).mul(boxXZ);
  const centerWorld = cameraPosition.add(vec3(relX, relY, relZ)).add(swirl);

  // Sparse natural sunlit motes/pollen (only amplified when backlit) + rare warm butterflies (~1.5%).
  const isButterfly = uStyle.w.mul(step(float(0.985), s3)).mul(step(snowAmt, float(0.05)));
  const pSize = mix(float(0.013).add(s3.mul(0.011)), float(0.038).add(s3.mul(0.016)), isButterfly);
  const sizeSnow = mix(pSize, float(0.028).add(s2.mul(0.022)), snowAmt);

  // Wing flap modulation (`V`-fold along `positionGeometry.x`) for butterfly instances.
  const wingFlap = sin(timeS.mul(15).add(s0.mul(12))).mul(0.65).mul(isButterfly);
  const localP = positionGeometry;
  const bRight = uCamRight.mul(localP.x.mul(sizeSnow));
  const bUp = uCamUp.mul(localP.y.add(abs(localP.x).mul(wingFlap)).mul(sizeSnow));
  const worldPos = centerWorld.add(bRight).add(bUp);

  mat.positionNode = worldPos;
  const viewRay = normalize(worldPos.sub(cameraPosition));
  const forwardScat = pow(clamp(dot(viewRay, uSun), float(0), float(1)), float(3));
  const vUv = varying(attribute("uv", "vec2"), "vPartUv");
  const vMeta = varying(vec4(s3, isButterfly, forwardScat, length(worldPos.sub(cameraPosition))), "vPartMeta");

  mat.colorNode = Fn(() => {
    const activeShare = mix(densityAmt.mul(0.22), densityAmt.mul(0.95), smoothstep(float(0.12), float(0.65), snowAmt));
    const enabled = step(vMeta.x, activeShare);
    Discard(enabled.lessThan(0.5));
    const r = length(vUv.sub(0.5)).mul(2);
    Discard(r.greaterThan(1));

    const radial = smoothstep(float(1), float(0.18), r);
    const dist = vMeta.w;
    const distFade = smoothstep(float(0.8), float(2.2), dist).mul(smoothstep(float(22), float(14), dist));

    const moteCol = mix(uSunTint.mul(vec3(0.66, 0.62, 0.5)), vec3(0.78, 0.72, 0.38), vMeta.y);
    const snowCol = vec3(0.86, 0.9, 0.96).mul(mix(uShadeTint, uSunTint, float(0.5)));
    const col = mix(moteCol, snowCol, snowAmt);

    const moteAlpha = mix(float(0.09).add(vMeta.z.mul(0.24)), float(0.45), vMeta.y);
    const alpha = radial.mul(distFade).mul(mix(moteAlpha, float(0.62), snowAmt));
    return vec4(col as Vec3, clamp(alpha, float(0), float(0.85)));
  })() as unknown as Vec4;

  const mesh = new THREE.Mesh(instGeo, mat);
  mesh.name = "biome-particles";
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  const camR = new THREE.Vector3(1, 0, 0);
  const camU = new THREE.Vector3(0, 1, 0);
  const camF = new THREE.Vector3(0, 0, -1);

  return {
    object: mesh,
    update(camera, sun, sunTint, shadeTint, wind, timeS, snow, density) {
      camera.matrixWorld.extractBasis(camR, camU, camF);
      uCamRight.value.copy(camR).normalize();
      uCamUp.value.copy(camU).normalize();
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uWindTime.value.set(wind[0], wind[2], Math.hypot(wind[0], wind[2]), timeS);
      uStyle.value.x = Math.min(1, Math.max(0, snow));
      uStyle.value.y = Math.min(1, Math.max(0, density));
      mesh.visible = density > 0.02;
    },
    dispose() {
      baseGeo.dispose();
      instGeo.dispose();
      seedAttr.dispose();
      mat.dispose();
    },
  };
}
