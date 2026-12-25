// The grove's sky: the volumetric clouds and the scattered light of the flight over the endless world
// (src/world/volumetricSky.ts), given as a colour for any direction, so that the pond has them too.

import * as THREE from "three/webgpu";
import { abs, agxToneMapping, clamp, dot, exp, float, max, mix, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { ATMOS_CONSTANTS, SKY_HDR_GAIN, computeBeerShadowBasis, createEndlessVolumetricSky, sampleSkyViewLutTsl } from "../../src/index.ts";
import { SUN } from "./layout.ts";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Read at every update. */
export interface GroveDay {
  /** How much of the sky the clouds take, 0..1. */
  cover: number;
  /** Which day's clouds. */
  seed: number;
  /** How bright the sky stands beside the ground's light. */
  exposure: number;
  /** Seconds the clouds have drifted before the walk begins. */
  later: number;
}

export function createGroveSky(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, day: GroveDay, wind: THREE.Vector3) {
  const sky = createEndlessVolumetricSky({ qualitySteps: 64 });
  const update = (seconds: number) => sky.update(renderer, camera, {
    // (It stays where it is while a walker goes about: a hundred metres are nothing to a cloud.)
    timeS: seconds + day.later, camWorldX: 0, camWorldY: 2, camWorldZ: 0, sunDir: SUN, presetId: "daylight-summer", formationId: "fair-cumulus",
    coverage: day.cover, valleyMist: 0, windAngleDeg: THREE.MathUtils.radToDeg(Math.atan2(-wind.y, -wind.x)), seed: day.seed,
  });
  update(0);

  // The picture of the sky is drawn for the walker's eye: any other direction in it is found there too.
  const seen = texture(sky.getReflectionState().hdrTex), open = texture(sky.skyViewTex);
  const ahead = uniform(new THREE.Vector3()), right = uniform(new THREE.Vector3()), up = uniform(new THREE.Vector3()), lens = uniform(new THREE.Vector2(1, 1));
  const exposure = uniform(day.exposure), fade = uniform(0);
  const follow = () => {
    const s = sky.getReflectionState();
    seen.value = s.hdrTex;
    ahead.value.set(...s.forward);
    right.value.set(...s.right);
    up.value.set(...s.up);
    lens.value.set(s.tanHalfFov * s.aspect, s.tanHalfFov);
    exposure.value = day.exposure;
  };
  follow();

  const shadow = texture(sky.beerShadowTex), basis = computeBeerShadowBasis(SUN);
  return {
    /** The sky's colour in a direction, ready for the scene: its clouds where the walker's eye sees them, open sky past that. */
    color(d: Vec3): Vec3 {
      const far = dot(d, ahead), at = vec2(dot(d, right), dot(d, up)).div(max(far, 0.05)).div(lens);
      const uv = vec2(at.x.mul(0.5).add(0.5), float(0.5).sub(at.y.mul(0.5)));
      const inside = smoothstep(0.05, 0.12, far).mul(float(1).sub(smoothstep(1, 1.04, abs(at.x)))).mul(float(1).sub(smoothstep(float(1).sub(fade), float(1.04).sub(fade.mul(0.04)), abs(at.y))));
      const col = mix(sampleSkyViewLutTsl(open, vec3(d.x, max(d.y, 0.004), d.z)), seen.sample(clamp(uv, 0, 1)).level(float(0)).rgb.mul(SKY_HDR_GAIN), inside);
      return agxToneMapping(col, exposure) as unknown as Vec3;
    },
    /** How much of the sun comes through the clouds to a place. */
    transmission(xz: Vec2): THREE.Node<"float"> {
      const at = vec3(xz.x, -ATMOS_CONSTANTS.CLOUD_MID_M, xz.y);
      const uv = vec2(dot(at, vec3(...basis.right)).div(2 * basis.halfExtent).add(0.5), dot(at, vec3(...basis.up)).div(2 * basis.halfExtentV).add(0.5));
      return mix(float(0.1), float(1), exp(shadow.sample(uv).level(float(0)).z.mul(-0.6)));
    },
    /** For the pond's mirror, which looks over the picture's top as the eye turns down: let the clouds go out softly there. */
    mirrored(on: boolean) { fade.value = on ? 0.45 : 0; },
    update(seconds: number) { update(seconds); follow(); },
    dispose() { sky.dispose(); },
  };
}
export type GroveSky = ReturnType<typeof createGroveSky>;
