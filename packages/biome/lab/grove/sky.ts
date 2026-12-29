// The grove's sky: the volumetric clouds and the scattered light of the flight over the endless world
// (src/world/volumetricSky.ts), given as a colour for any direction, so that the pond has them too.

import * as THREE from "three/webgpu";
import { abs, clamp, dot, exp, float, max, mix, normalize, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { ATMOS_CONSTANTS, SKY_HDR_GAIN, computeBeerShadowBasis, createEndlessVolumetricSky, sampleSkyViewLutTsl } from "../../src/index.ts";
import type { lightAtHour } from "./hours.ts";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Meadow, wood and bare rock from far above, all together. */
export const GREEN_LAND = [0.09, 0.1, 0.07] as const;

/** Read at every update. */
export interface GroveDay {
  /** How much of the sky the clouds take, 0..1. */
  cover: number;
  /** Which day's clouds. */
  seed: number;
  /** The colour of the land far about (linear): the clouds' undersides have some of it. */
  land: readonly [number, number, number];
  /** The hour, by the clock (hours.ts). */
  clock: number;
  /** The day of the year. */
  date: number;
  /** Seconds the clouds have drifted before the walk begins. */
  later: number;
}

type HourLight = ReturnType<typeof lightAtHour>;

export function createGroveSky(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, day: GroveDay, wind: THREE.Vector3, first: HourLight) {
  const sky = createEndlessVolumetricSky({ qualitySteps: 64, clouds: "domes" });
  let pictureHeight: number | undefined, steps = 64;
  const update = (seconds: number, light: HourLight) => sky.update(renderer, camera, {
    // (It stays where it is while a walker goes about: a hundred metres are nothing to a cloud.)
    timeS: seconds + day.later, camWorldX: 0, camWorldY: 2, camWorldZ: 0, sunDir: light.skySun, preset: light.preset, formationId: "fair-cumulus",
    pictureHeight, steps, coverage: day.cover, valleyMist: 0, sunOnClouds: THREE.MathUtils.smoothstep(light.degrees, -4.5, 0.5), windAngleDeg: THREE.MathUtils.radToDeg(Math.atan2(-wind.y, -wind.x)), seed: day.seed, land: day.land,
  });
  update(0, first);

  // The picture of the sky is drawn for the walker's eye: any other direction in it is found there too.
  const seen = texture(sky.getReflectionState().hdrTex), open = texture(sky.skyViewTex);
  const ahead = uniform(new THREE.Vector3()), right = uniform(new THREE.Vector3()), up = uniform(new THREE.Vector3()), lens = uniform(new THREE.Vector2(1, 1));
  const exposure = uniform(first.sky), toward = uniform(new THREE.Vector3()), disc = uniform(new THREE.Vector3()), hue = uniform(first.hue), fade = uniform(0);
  const shadow = texture(sky.beerShadowTex), across = uniform(new THREE.Vector4()), along = uniform(new THREE.Vector4());
  const follow = (light: HourLight) => {
    const s = sky.getReflectionState();
    seen.value = s.hdrTex;
    ahead.value.set(...s.forward);
    right.value.set(...s.right);
    up.value.set(...s.up);
    lens.value.set(s.tanHalfFov * s.aspect, s.tanHalfFov);
    exposure.value = light.sky;
    hue.value = light.hue;
    toward.value.set(...light.toward);
    disc.value.set(...light.sun).multiplyScalar(9);
    const basis = computeBeerShadowBasis(light.skySun);
    across.value.set(...basis.right, 0.5 / basis.halfExtent);
    along.value.set(...basis.up, 0.5 / basis.halfExtentV);
  };
  follow(first);

  /** How much of the sun comes through the clouds to a place. */
  const transmission = (xz: Vec2): THREE.Node<"float"> => {
    const at = vec3(xz.x, -ATMOS_CONSTANTS.CLOUD_MID_M, xz.y);
    const uv = vec2(dot(at, across.xyz).mul(across.w).add(0.5), dot(at, along.xyz).mul(along.w).add(0.5));
    // (A cloud that takes the sun gives back some of it, white and from all over: its shade on a meadow is no dusk.)
    return mix(float(0.2), float(1), exp(shadow.sample(uv).level(float(0)).z.mul(-0.6)));
  };
  return {
    /** The sky's colour in a direction, ready for the scene: its clouds where the walker's eye sees them, open sky past that. */
    color(d: Vec3): Vec3 {
      const far = dot(d, ahead), at = vec2(dot(d, right), dot(d, up)).div(max(far, 0.05)).div(lens);
      const uv = vec2(at.x.mul(0.5).add(0.5), float(0.5).sub(at.y.mul(0.5)));
      const inside = smoothstep(0.05, 0.12, far).mul(float(1).sub(smoothstep(1, 1.04, abs(at.x)))).mul(float(1).sub(smoothstep(float(1).sub(fade), float(1.04).sub(fade.mul(0.04)), abs(at.y))));
      const col = mix(sampleSkyViewLutTsl(open, vec3(d.x, max(d.y, 0.004), d.z)), seen.sample(clamp(uv, 0, 1)).level(float(0)).rgb.mul(SKY_HDR_GAIN), inside);
      // (The sun itself, brighter than the picture holds: what glows between leaves.)
      const face = smoothstep(0.99992, 0.99997, dot(d, toward)).mul(smoothstep(0.5, 0.95, transmission(vec2(0, 0))));
      // (Only its brightness: the film curve comes once, over the whole picture, in finish.ts. A second one here made every blue a milk.)
      const seenAs = col.mul(exposure) as unknown as Vec3;
      // A low sun's sky: gold about the sun, rose across from it, and blue overhead.
      const side = dot(normalize(vec2(d.x, d.z).add(1e-4)), normalize(vec2(toward.x, toward.z))).mul(0.5).add(0.5);
      const rim = mix(vec3(1.2, 0.86, 1.22), vec3(1.66, 0.87, 0.36), smoothstep(0.4, 1, side)), top = vec3(0.42, 0.93, 1.95);
      const wash = mix(rim, top, smoothstep(0.02, 0.6, d.y.add(float(1).sub(side).mul(0.12))));
      const steered = mix(seenAs, wash.mul(dot(seenAs, vec3(0.25, 0.6, 0.15))), hue);
      return steered.add(disc.mul(face)) as unknown as Vec3;
    },
    transmission,
    /** For the pond's mirror, which looks over the picture's top as the eye turns down: let the clouds go out softly there. */
    mirrored(on: boolean) { fade.value = on ? 0.45 : 0; },
    /** How high its picture is to be (dots), and in how many steps a ray goes through the clouds. */
    use(high: number, stepsAlong: number) { pictureHeight = high; steps = stepsAlong; },
    update(seconds: number, light: HourLight) { update(seconds, light); follow(light); },
    dispose() { sky.dispose(); },
  };
}
export type GroveSky = ReturnType<typeof createGroveSky>;
