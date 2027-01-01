// A made place's sky: webgpu-clouds' full volumetric sky with named weathers, crepuscular light shafts,
// and physical dusk, moonlit night, and stars — keeping daytime default parity with the 24 approved places.

import * as THREE from "three/webgpu";
import { abs, clamp, dot, float, max, mix, normalize, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import {
  CLEAR_DAY,
  SKY_HDR_GAIN,
  type Weather,
  type WeatherNow,
  createVolumetricSky,
  createWeather,
  mixSkyAir,
  sampleSkyViewLutTsl,
  skyOf,
} from "webgpu-clouds";
import { type Where, lightAtHour, sunAtHour } from "../../grove/hours.ts";
import type { GroveDay } from "../../grove/sky.ts";
import type { HourLight, PlaceSky } from "../index.ts";
import type { PlaceWeather } from "./edits.ts";

type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Rgb = [number, number, number];

export interface MadeDay extends GroveDay {
  weather?: PlaceWeather;
  shafts?: boolean;
}

export interface WeatherLightInput {
  coverage?: number;
  kind?: { gloom?: number; falls?: number };
}

const RAD = Math.PI / 180;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRgb = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): Rgb => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];

/** Rotates a world direction around +Y by `turnDeg` degrees, matching `sunAtHour` in grove/hours.ts. */
export function rotateYDir(dir: readonly [number, number, number], turnDeg: number): [number, number, number] {
  const a = turnDeg * RAD, c = Math.cos(a), s = Math.sin(a);
  return [dir[0] * c - dir[2] * s, dir[1], dir[2] * c + dir[0] * s];
}

/** Rotates a 3x3 column-major star matrix around +Y by `turnDeg` degrees. */
export function rotateYMat3(m: readonly number[], turnDeg: number): number[] {
  const a = turnDeg * RAD, c = Math.cos(a), s = Math.sin(a);
  const out = new Array<number>(9);
  for (let col = 0; col < 3; col++) {
    const i = col * 3;
    const x = m[i], y = m[i + 1], z = m[i + 2];
    out[i] = x * c - z * s;
    out[i + 1] = y;
    out[i + 2] = z * c + x * s;
  }
  return out;
}

/** Sun, moon, and rotated star vault for a made place at `(clock, date, where)`. */
export function skyAtPlace(clock: number, date: number, where: Where) {
  // hours.ts uses summer-time clock (solar noon at 13:00 -> solar hour = clock - 1).
  const solarHour = ((clock - 1) % 24 + 24) % 24;
  // Date-driven lunar cycle: waxing crescent (~age 5) on default June 17 so stars shine crisply and phases cycle with date.
  const age = (((date - 163) % 29.53) + 29.53) % 29.53;
  const p = skyOf({ day: date, hour: solarHour, latitude: where.latitude, age });
  return {
    sun: sunAtHour(clock, date, where),
    moon: { ...p.moon, toward: rotateYDir(p.moon.toward, where.turn) },
    stars: rotateYMat3(p.stars, where.turn),
  };
}

/**
 * Scene lighting for a made place across the full 24-hour cycle and active weather.
 * By day (`degrees >= 6`) with no named weather or lightning flash, returns `lightAtHour` unchanged.
 */
export function madeLightAt(
  clock: number,
  date: number,
  where: Where,
  opts?: { weather?: WeatherLightInput | null; flashGlow?: number },
): HourLight {
  const base = lightAtHour(clock, date, where);
  const weather = opts?.weather ?? null;
  const flashGlow = Math.max(0, opts?.flashGlow ?? 0);
  const thickMist = Boolean(where.still && (where.mist ?? 0) > 1);
  if (base.degrees >= 6 && !weather && flashGlow <= 0 && !thickMist) return base;

  let sun: Rgb = [base.sun[0], base.sun[1], base.sun[2]];
  let shade: Rgb = [base.shade[0], base.shade[1], base.shade[2]];
  let toward: [number, number, number] = [base.toward[0], base.toward[1], base.toward[2]];
  let gain = base.gain;
  let dusk = base.dusk;
  let beams = base.beams;
  let mist = base.mist;

  if (base.degrees < 6) {
    const places = skyAtPlace(clock, date, where);
    const moonUp = smooth(0.02, 0.25, places.moon.toward[1]);
    const moonHand = smooth(-5, -7, base.degrees) * moonUp;
    const moonMul = moonHand * (0.5 + 0.5 * places.moon.lit);
    const nightDim = smooth(-2, -13, base.degrees);

    // Below -5 deg direct sunlight is already 0, so handing the key direction to the moon has no jump.
    if (base.degrees < -5 && places.moon.toward[1] > 0.02) {
      toward = places.moon.toward;
      sun = [0.11 * moonMul, 0.145 * moonMul, 0.21 * moonMul];
    }
    const nightShade: Rgb = [0.028 + 0.02 * moonMul, 0.039 + 0.026 * moonMul, 0.068 + 0.04 * moonMul];
    shade = lerpRgb(shade, nightShade, nightDim);
    gain = lerp(gain, 1.12, smooth(-2, -10, base.degrees));
    dusk = Math.min(dusk, lerp(dusk, 0.65, nightDim));
  }

  if (weather) {
    const cov = weather.coverage ?? 0.45;
    const kindGloom = weather.kind?.gloom ?? 0;
    const rain = weather.kind?.falls ?? 0;
    const gloom = clamp01(Math.max(kindGloom, ((cov - 0.68) / 0.29) * 0.65) + rain * 0.35);
    if (gloom > 0) {
      const sunKeep = 1 - 0.78 * gloom;
      sun = [sun[0] * sunKeep, sun[1] * sunKeep, sun[2] * sunKeep];
      const luma = 0.25 * shade[0] + 0.62 * shade[1] + 0.13 * shade[2];
      const rainDim = 1 - 0.22 * rain;
      const cool: Rgb = [luma * 0.92 * rainDim, luma * 0.97 * rainDim, luma * 1.08 * rainDim];
      shade = lerpRgb(shade, cool, gloom * 0.45);
      beams *= 1 - 0.7 * gloom;
    }
    if (rain > 0) mist = Math.min(1.6, mist + rain * 0.55);
  }

  if (thickMist) {
    const extraMist = Math.min(2, where.mist!) - 1;
    mist = Math.min(3.2, Math.max(mist * (1 + extraMist * 1.1), extraMist * 1.6 + 0.55));
  }

  if (flashGlow > 0) {
    shade = [shade[0] + 0.28 * flashGlow, shade[1] + 0.34 * flashGlow, shade[2] + 0.48 * flashGlow];
  }

  return { ...base, sun, shade, toward, gain, dusk, beams, mist };
}

export function createMadeSky(
  renderer: THREE.WebGPURenderer,
  camera: THREE.PerspectiveCamera,
  day: MadeDay,
  wind: THREE.Vector3,
  first: HourLight,
  getWhere: () => Where,
): PlaceSky {
  const sky = createVolumetricSky({ form: "domes", steps: 64, night: true, shafts: true });
  let weatherCtrl: Weather | null = day.weather ? createWeather(day.weather) : null;
  let pictureHeight: number | undefined, steps = 64, lastTime = 0, flashAt = -10;
  let hostScene: THREE.Scene | null = null;

  const updateSky = (seconds: number, light: HourLight, depth?: THREE.Texture) => {
    lastTime = seconds;
    const t = seconds + day.later;
    const where = getWhere();
    const nightMode = light.degrees < 10;
    const places = nightMode ? skyAtPlace(day.clock, day.date, where) : null;
    const nightBlend = smooth(6, 0, light.degrees);
    const air = nightBlend > 0 ? mixSkyAir(CLEAR_DAY, light.preset, 1 - nightBlend) : light.preset;
    const trueSun = places ? places.sun : light.skySun;

    sky.update(renderer, camera, {
      time: t,
      eye: [0, 2, 0],
      sun: trueSun,
      air,
      weather: weatherCtrl ?? undefined,
      coverage: weatherCtrl ? undefined : day.cover,
      windAngleDeg: THREE.MathUtils.radToDeg(Math.atan2(-wind.y, -wind.x)),
      seed: day.seed,
      land: day.land,
      sunOnClouds: nightMode ? undefined : THREE.MathUtils.smoothstep(light.degrees, -4.5, 0.5),
      shafts: Boolean(day.shafts),
      night: nightMode ? { moon: true, stars: { size: 0.85, gain: 3.5 }, eye: true } : false,
      moon: places ? places.moon : undefined,
      stars: places ? places.stars : undefined,
      onFlash: () => { flashAt = seconds; },
      pictureHeight,
      steps,
      depth,
    });
  };
  updateSky(0, first);

  const seen = texture(sky.picture().hdrTex), open = texture(sky.skyView);
  const ahead = uniform(new THREE.Vector3()), right = uniform(new THREE.Vector3()), up = uniform(new THREE.Vector3()), lens = uniform(new THREE.Vector2(1, 1));
  const exposure = uniform(first.sky), toward = uniform(new THREE.Vector3()), disc = uniform(new THREE.Vector3()), hue = uniform(first.hue), fade = uniform(0);

  const follow = (light: HourLight) => {
    const s = sky.picture();
    seen.value = s.hdrTex;
    ahead.value.set(...s.forward);
    right.value.set(...s.right);
    up.value.set(...s.up);
    lens.value.set(s.tanHalfFov * s.aspect, s.tanHalfFov);
    const nightBlend = smooth(6, -2, light.degrees);
    exposure.value = lerp(light.sky, 1.08, nightBlend);
    hue.value = light.hue * smooth(-1, 6, light.degrees);
    const trueSun = sunAtHour(day.clock, day.date, getWhere());
    toward.value.set(...trueSun);
    if (light.degrees < 10 || weatherCtrl !== null) disc.value.set(0, 0, 0);
    else disc.value.set(...light.sun).multiplyScalar(9);
  };
  follow(first);

  const transmission = (xz: Vec2): THREE.Node<"float"> => mix(float(0.2), float(1), sky.transmission(vec3(xz.x, 0, xz.y) as unknown as Vec3));

  return {
    color(d: Vec3): Vec3 {
      const far = dot(d, ahead), at = vec2(dot(d, right), dot(d, up)).div(max(far, 0.05)).div(lens);
      const uv = vec2(at.x.mul(0.5).add(0.5), float(0.5).sub(at.y.mul(0.5)));
      const inside = smoothstep(0.05, 0.12, far).mul(float(1).sub(smoothstep(1, 1.04, abs(at.x)))).mul(float(1).sub(smoothstep(float(1).sub(fade), float(1.04).sub(fade.mul(0.04)), abs(at.y))));
      const col = mix(sampleSkyViewLutTsl(open, vec3(d.x, max(d.y, 0.004), d.z)), seen.sample(clamp(uv, 0, 1)).level(float(0)).rgb.mul(SKY_HDR_GAIN), inside);
      const face = smoothstep(0.99992, 0.99997, dot(d, toward)).mul(smoothstep(0.5, 0.95, transmission(vec2(0, 0))));
      const seenAs = col.mul(exposure) as unknown as Vec3;
      const side = dot(normalize(vec2(d.x, d.z).add(1e-4)), normalize(vec2(toward.x, toward.z))).mul(0.5).add(0.5);
      const rim = mix(vec3(1.2, 0.86, 1.22), vec3(1.66, 0.87, 0.36), smoothstep(0.4, 1, side)), top = vec3(0.42, 0.93, 1.95);
      const wash = mix(rim, top, smoothstep(0.02, 0.6, d.y.add(float(1).sub(side).mul(0.12))));
      const steered = mix(seenAs, wash.mul(dot(seenAs, vec3(0.25, 0.6, 0.15))), hue);
      return steered.add(disc.mul(face)) as unknown as Vec3;
    },
    transmission,
    attach(scene: THREE.Scene) {
      hostScene = scene;
      (sky.mesh.material as THREE.Material).visible = false;
      scene.add(sky.mesh);
    },
    detach(scene: THREE.Scene) {
      scene.remove(sky.mesh);
      if (hostScene === scene) hostScene = null;
    },
    mirrored(on: boolean) {
      fade.value = on ? 0.45 : 0;
      sky.mesh.visible = !on;
    },
    use(high: number, stepsAlong: number) {
      pictureHeight = high;
      steps = stepsAlong;
    },
    setWeather(name: PlaceWeather | undefined, overSeconds = 12) {
      day.weather = name;
      if (!name) {
        weatherCtrl = null;
      } else if (weatherCtrl) {
        weatherCtrl.to(name, { over: overSeconds, from: lastTime + day.later });
      } else {
        weatherCtrl = createWeather(name);
      }
    },
    setShafts(on: boolean) {
      day.shafts = on;
    },
    lightFor(clock: number, date: number, where: Where, seconds = lastTime): HourLight {
      const weatherNow: WeatherNow | null = weatherCtrl ? weatherCtrl.at(seconds + day.later) : null;
      const dtFlash = seconds - flashAt;
      const flashGlow = dtFlash >= 0 && dtFlash < 0.16 ? (1 - dtFlash / 0.16) ** 2 : 0;
      return madeLightAt(clock, date, where, { weather: weatherNow, flashGlow });
    },
    update(seconds: number, light: HourLight, depth?: THREE.Texture) {
      updateSky(seconds, light, depth);
      follow(light);
    },
    dispose() {
      if (hostScene) {
        hostScene.remove(sky.mesh);
        hostScene = null;
      }
      sky.dispose();
    },
  };
}
