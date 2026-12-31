// What stands behind the clouds of `anywhere: true`: the air alone, the sun's face, and under the horizon the land with the clouds' shadow on it.

import * as THREE from "three/webgpu";
import {
  abs, cameraPosition, cameraProjectionMatrixInverse, cameraWorldMatrix, clamp, cross, dot, exp, float, length, max, min, mix, normalize, positionLocal, screenUV, select, smoothstep, sqrt, uniform, varying, vec2, vec3, vec4, vertexStage,
} from "three/tsl";
import type { SkyAir } from "../air/air.ts";
import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { transmittanceLutUv } from "../air/luts.ts";
import { SKY_HDR_GAIN } from "./measure.ts";

type Vec3 = THREE.Node<"vec3">;
type Num = THREE.Node<"float">;
const R = ATMOS_CONSTANTS.R_EARTH_M;

export interface BackgroundNeeds {
  geometry: THREE.BufferGeometry;
  /** The air's light by direction for the eye's height, and for the ground: with the sky's gain in it. `rows`: of the table's rows only those from the first to the second. */
  air(d: Vec3, rows?: readonly [Num, Num]): Vec3;
  groundAir(d: Vec3): Vec3;
  transmittance: THREE.TextureNode;
  weather: THREE.TextureNode;
  /** The sun that comes through the clouds, as the map has it; and how far beyond the map's edge a place is, 0 to 1. */
  shade(place: Vec3): Num;
  beyond(place: Vec3): Num;
  /** What the finished sky has everywhere (LEAST_BLUE). */
  least: Vec3;
  /** What the storms leave of the sun there. */
  storms(xz: THREE.Node<"vec2">): Num;
  /** Optional quarter-res shaftB texture (rhoB.rgb) for open-sky shafts in `anywhere` mode. */
  shaftB?: THREE.TextureNode;
}

export function createBackground(needs: BackgroundNeeds) {
  const shift = uniform(new THREE.Vector3()), sun = uniform(new THREE.Vector3(0, 1, 0)), glare = uniform(new THREE.Vector3()), sunAt = uniform(new THREE.Vector2()), softness = uniform(0.0005);
  const land = uniform(new THREE.Vector3()), lit = uniform(new THREE.Vector3()), landAt = uniform(new THREE.Vector2()), lift = uniform(1), onMap = uniform(new THREE.Vector2()), boil = uniform(0), level = uniform(0.6), toCloud = uniform(new THREE.Vector2()), row = uniform(53), lid = uniform(0), shut = uniform(0.46), lower = uniform(1);
  const hazeKm = uniform(0), shaftsOn = uniform(0), underFadeW = uniform(0);
  const eyeGain = uniform(1), sunOver = uniform(new THREE.Vector3(1, 1, 1)), sunUpGate = uniform(1);
  const moonDir = uniform(new THREE.Vector3(0, -1, 0)), moonAt = uniform(new THREE.Vector2()), moonInfo = uniform(new THREE.Vector4(0, 0, 1, 0)); // x: rMoon, y: seen, z: eSun, w: 0
  const moonOver = uniform(new THREE.Vector3(0, 0, 0));
  const gate = (a: number, b: number, v: Num) => smoothstep(float(a), float(b), v) as unknown as Num;
  const eye = cameraPosition.add(shift), high = max(eye.y, 0) as unknown as Num, aloft = gate(300, 1500, high.mul(lower) as unknown as Num);

  /** The sun's face, and the glow close round it. */
  const sunLight = (d: Vec3): Vec3 => {
    const dip = sqrt(high.mul(2 / R)).mul(aloft), off = length(d.sub(sun));
    const face = float(1).sub(smoothstep(float(0.00515).sub(softness), float(0.00515).add(softness), off)), glow = clamp(dot(d, sun), 1e-4, 1).pow(480).mul(0.18);
    return glare.mul(sunOver).mul(eyeGain).mul(sunUpGate).mul(needs.transmittance.sample(sunAt).level(float(0)).rgb).mul(face.mul(3.8).add(glow.mul(0.6))).mul(gate(-0.012, 0.015, d.y.add(dip) as unknown as Num)).mul(SKY_HDR_GAIN) as unknown as Vec3;
  };
  /** Procedural lunar disc + aureole for `anywhere` mode (matches `moonFace` in march.ts). */
  const moonLight = (d: Vec3): Vec3 => {
    const rMoon = moonInfo.x, mSeen = moonInfo.y, eSun = moonInfo.z;
    const dip = sqrt(high.mul(2 / R)).mul(aloft);
    const vis = mSeen.mul(gate(-0.012, 0.015, d.y.add(dip) as unknown as Num));
    const tMoon = needs.transmittance.sample(moonAt).level(float(0)).rgb.mul(vis);
    const cosA = clamp(dot(d, moonDir), 0, 1);
    const glow = moonOver.mul(eSun).mul(eyeGain).mul(tMoon).mul(cosA.pow(320).mul(1.4).add(cosA.pow(40).mul(0.04)));
    const refUp = select(abs(moonDir.y).greaterThan(0.96), vec3(1, 0, 0), vec3(0, 1, 0));
    const mRight = normalize(cross(refUp, moonDir));
    const mUp = cross(moonDir, mRight);
    const delta = d.sub(moonDir);
    const safeR = max(rMoon, 1e-4);
    const offX = dot(delta, mRight).div(safeR), offY = dot(delta, mUp).div(safeR);
    const r2 = offX.mul(offX).add(offY.mul(offY));
    const aa = max(softness.div(safeR), 0.002);
    const edge = select(rMoon.greaterThan(0), float(1).sub(smoothstep(float(1).sub(aa), float(1).add(aa), sqrt(r2))), float(0));
    const nz = sqrt(max(float(1).sub(r2), 0));
    const nWorld = normalize(moonDir.negate().mul(nz).add(mRight.mul(offX)).add(mUp.mul(offY)));
    const lit = smoothstep(float(-0.02), float(0.15), dot(nWorld, sun));
    // Ten lunar maria spots matching march.ts
    const spot = (cx: number, cy: number, invV: number, amp: number) => {
      const dx = offX.sub(cx), dy = offY.sub(cy);
      return exp(dx.mul(dx).add(dy.mul(dy)).mul(-invV)).mul(amp);
    };
    const dark = spot(-0.28, 0.18, 1 / 0.095, 0.34).add(spot(-0.42, -0.08, 1 / 0.080, 0.30)).add(spot(0.14, 0.22, 1 / 0.055, 0.28))
      .add(spot(0.36, 0.06, 1 / 0.050, 0.32)).add(spot(0.22, -0.14, 1 / 0.048, 0.26)).add(spot(0.56, -0.10, 1 / 0.025, 0.22))
      .add(spot(-0.10, -0.26, 1 / 0.040, 0.25)).add(spot(-0.18, 0.46, 1 / 0.032, 0.20)).add(spot(0.02, 0.02, 1 / 0.030, 0.18))
      .add(spot(-0.52, -0.30, 1 / 0.035, 0.22));
    const albedo = clamp(float(1).sub(dark.mul(0.85)), 0.42, 1.0);
    const face = albedo.mul(lit).add(0.0001).mul(eSun.mul(0.039)).mul(vec3(1.03, 1.0, 0.94)).mul(sunOver).mul(tMoon);
    const shown = face.mul(eyeGain).div(float(1).add(eyeGain.mul(eSun).mul(0.039 / 2.2)));
    return glow.add(shown.mul(edge)).mul(SKY_HDR_GAIN) as unknown as Vec3;
  };
  /** The air between, as HAZE_WGSL has it, down to the ground, plus any extra visibility haze. */
  const clear = (far: Num) => {
    const km = max(high.mul(0.001), 0.05), dense = float(8).mul(float(1).sub(exp(km.div(-8)))).div(km);
    const hzMean = select(abs(km).lessThan(0.02), exp(km.div(-2.4)), float(1.2).mul(float(1).sub(exp(km.div(-1.2)))).div(km));
    const hzTau = hazeKm.mul(hzMean).mul(far.mul(0.001));
    return exp(vec3(0.42, 0.93, 2.19).mul(far.mul(-0.00002).mul(dense)).sub(hzTau));
  };
  /** How much of the sun the far clouds leave the land: from their weather alone, for the shadow's map ends some 20 km from the eye. */
  const farShade = (xz: THREE.Node<"vec2">) => {
    const at = xz.add(onMap).add(toCloud).mul(0.000038), a = needs.weather.sample(at).level(float(0)), b = needs.weather.sample(at.mul(1.44).add(vec2(float(0.37).add(boil.mul(0.016)), float(0.11).sub(boil.mul(0.012))))).level(float(0));
    const other = needs.weather.sample(vec2(at.x.mul(0.7961).sub(at.y.mul(0.6052)), at.x.mul(0.6052).add(at.y.mul(0.7961))).div(4.3)).level(float(0)).b;
    const much = aloft.mul(smoothstep(30000, 80000, length(xz.sub(eye.xz)))), inside = a.r.mul(0.7).add(b.b.mul(0.3)).sub(level).add(much.mul(other.sub(0.545).mul(0.9).sub(0.018)));
    return mix(float(1), float(0.12), smoothstep(0.02, 0.09, inside));
  };
  const landLight = (d: Vec3): Vec3 => {
    // (The sky over it, all of it: overhead, and round about. The same for every dot.)
    const round = [0, 1, 2, 3].map((i) => needs.groundAir(normalize(vec3(Math.cos(i * 1.5708 + 0.785), 0.7, Math.sin(i * 1.5708 + 0.785))) as unknown as Vec3).mul(0.175));
    const sky = vertexStage(round.reduce((sum, v) => sum.add(v) as never, needs.groundAir(vec3(0, 1, 0) as unknown as Vec3).mul(0.3) as never) as never) as unknown as Vec3;
    const y = d.y.negate(), disc = max(y.mul(y).sub(float(1).sub(y.mul(y)).mul(high).mul(2 / R)), 0), far = high.mul(2).div(max(y.add(sqrt(disc)), 1e-5)) as unknown as Num;
    const place = vec3(eye.x.add(d.x.mul(far)), 0, eye.z.add(d.z.mul(far))) as unknown as Vec3;
    // (The clouds themselves end there too.)
    const out = mix(farShade(place.xz).mul(needs.storms(place.xz as unknown as THREE.Node<"vec2">)), float(1), smoothstep(60000, 120000, far)), shade = mix(needs.shade(place), out, needs.beyond(place));
    const direct = lit.mul(needs.transmittance.sample(landAt).level(float(0)).rgb).mul(SKY_HDR_GAIN), open = sky.mul(lift);
    // (Under a closed sky the light comes through the clouds, grey and from everywhere: what their undersides are lit with, in domes.ts.)
    const closed = direct.add(open).mul(float(1).sub(shut)).div(vec3(1).sub(land.mul(shut)));
    return land.mul(mix(direct.mul(shade).add(open), closed, lid)).mul(clear(far)).add(needs.air(d, [float(0), row])) as unknown as Vec3;
  };

  const corner = cameraProjectionMatrixInverse.mul(vec4(positionLocal.xy, 0.5, 1)), ahead = corner.xyz.div(corner.z.negate());
  const d = normalize(varying(cameraWorldMatrix.mul(vec4(ahead, 0)).xyz)) as unknown as Vec3;
  const underFade = mix(float(1), mix(float(0.04), float(1), exp(min(d.y, float(0)).mul(55))), underFadeW);
  const flat = needs.air(vec3(d.x, max(d.y, 0.004), d.z) as unknown as Vec3).mul(underFade) as unknown as Vec3, dip = sqrt(high.mul(2 / R));
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false });
  material.vertexNode = vec4(positionLocal.xy, 0, 1);
  const below = d.y.lessThan(dip.negate()), upRaw = mix(flat, needs.air(d, [row.add(1), float(107)]), aloft);
  const rhoB = needs.shaftB ? mix(vec3(1), needs.shaftB.sample(screenUV).level(float(0)).rgb, shaftsOn) : vec3(1);
  const up = upRaw.mul(rhoB);
  material.colorNode = select(below, mix(flat.mul(rhoB), landLight(d), aloft), up).add(select(below, vec3(0), sunLight(d).add(moonLight(d)))).add(needs.least);
  const mesh = new THREE.Mesh(needs.geometry, material);
  mesh.name = "volumetric-sky";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh, sunLight,
    /** Once a frame. `eyeHigh`: metres over the sea. `dot`: how wide one is, as an angle. */
    update(o: { shift: readonly number[]; eyeHigh: number; dot: number; sun: readonly number[]; air: SkyAir; land: readonly number[]; sunLeft: number; faceLeft: number; level: number; lid: number; shut: number; base: number; boil: number; onMap: readonly [number, number]; haze?: number; shafts?: number; eye?: number; sunOver?: readonly number[]; moonDir?: readonly number[]; moonSize?: number; moonOver?: readonly number[]; nightOn?: boolean; duskW?: number; moonShare?: number }) {
      const { air } = o, step = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b), y = o.sun[1];
      // (sunSpectrum in march.ts.)
      const warm = THREE.MathUtils.clamp((air.horizonTint[0] - air.horizonTint[2]) * 0.65, 0, 1), low = air.isNight ? 0 : (1 - step(0.16, 0.46, y)) * warm, mean = Math.max(0.35, (air.sunColor[0] + air.sunColor[1] + air.sunColor[2]) / 3);
      const hue = (night: number[]) => (air.isNight ? night : [1, 0.995, 0.985].map((v, i) => v + (1 + (air.sunColor[i] / mean - 1) * 0.62 - v) * low));
      shift.value.fromArray(o.shift); sun.value.fromArray(o.sun);
      eyeGain.value = o.eye ?? 1;
      sunOver.value.fromArray(o.sunOver ?? [1, 1, 1]);
      sunUpGate.value = o.nightOn ? step(-0.025, -0.004, y) : 1;
      const mSize = o.moonSize ?? 0;
      const mDir = o.moonDir ?? [0, -1, 0];
      moonDir.value.fromArray(mDir);
      moonOver.value.fromArray(o.moonOver ?? [0, 0, 0]);
      const rKm = ATMOS_CONSTANTS.R_EARTH_KM + Math.max(0.05, o.eyeHigh / 1000);
      const sHoriz = ATMOS_CONSTANTS.R_EARTH_KM / rKm;
      const hEdge = -Math.sqrt(Math.max(0, 1 - sHoriz * sHoriz));
      const mSeen = mSize > 0 ? step(-sHoriz * 0.004675, sHoriz * 0.004675, mDir[1] - hEdge) : 0;
      moonAt.value.set(...transmittanceLutUv(rKm, Math.max(mDir[1], hEdge)));
      moonInfo.value.set(mSize > 0 ? 0.00452 * mSize : 0, mSeen, air.sunIlluminance, 0);
      glare.value.fromArray(hue([0.72, 0.84, 1])).multiplyScalar(air.sunIlluminance * o.faceLeft);
      sunAt.value.set(...transmittanceLutUv(ATMOS_CONSTANTS.R_EARTH_KM + Math.max(0.12, o.eyeHigh / 1000), Math.max(y, -0.01 - Math.sqrt((2 * o.eyeHigh) / R))));
      softness.value = Math.max(0.00036, o.dot * 0.6);
      land.value.fromArray(o.land);
      lit.value.fromArray(hue([0.68, 0.82, 1])).multiplyScalar((air.sunIlluminance * o.sunLeft * (air.isNight ? 0.18 : 0.54) * Math.max(y, 0)) / Math.PI);
      landAt.value.set(...transmittanceLutUv(ATMOS_CONSTANTS.R_EARTH_KM + 0.05, Math.max(y, 0.01)));
      lift.value = air.ambientLift / 1.16;
      lid.value = o.lid; shut.value = o.shut; lower.value = 1800 / o.base;
      // (The horizon lies between two rows of the air's table, and the light leaps there: neither side takes any of the other's.)
      row.value = Math.floor(107 * (0.5 - 0.5 * Math.sqrt(Math.sqrt((2 * o.eyeHigh) / R) / (Math.PI / 2))));
      onMap.value.set(...o.onMap); boil.value = o.boil; level.value = o.level;
      toCloud.value.set(o.sun[0], o.sun[2]).multiplyScalar(2400 / Math.max(y, 0.115));
      hazeKm.value = o.haze ?? 0;
      shaftsOn.value = o.shafts ?? 0;
      underFadeW.value = Math.max(o.duskW ?? 0, o.moonShare ?? 0);
    },
    dispose() { material.dispose(); },
  };
}
