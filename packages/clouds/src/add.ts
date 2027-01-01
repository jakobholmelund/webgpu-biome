// A sky in three lines: clouds, shaded sun/moon light from `lightOf`, and sky reflections via `scene.environmentNode`.
// Updates itself once per rendered frame via `scene.onBeforeRender`; calling `update()` manually switches that off for good.

import * as THREE from "three/webgpu";
import { CLEAR_DAY, type SkyAir } from "./air/air.ts";
import { sunDirection } from "./air/sun.ts";
import { type SkyHour, type SkyMoment, skyOf } from "./hour.ts";
import { type SkyLight, lightOf } from "./light.ts";
import { wayOf } from "./says.ts";
import {
  type NightOptions,
  type QualitySetting,
  type Sky,
  type SkyFrame,
  type SunInput,
  createSky,
} from "./sky/sky.ts";
import type { CloudWeather, Weather } from "./weather/weather.ts";
import type { WeatherName } from "./weather/named.ts";

export interface AddSkyOptions {
  /** Initial weather: a name, a `CloudWeather`, or a `Weather` controller. Default `"fair"`. */
  weather?: Weather | WeatherName | CloudWeather;
  /** Time of day: solar hour (0..24), UTC `Date`, `SkyHour`, or `SkyMoment`. */
  hour?: number | Date | SkyHour | SkyMoment;
  /** Day of the year (1..366) when `hour` is a number. Default `172`. */
  day?: number;
  /** Observer location in degrees when `hour` is a number or `Date`. */
  place?: { readonly latitude: number; readonly longitude: number };
  /** Direct sun direction override when `hour` is omitted. Default `sunDirection(35, 140)`. */
  sun?: SunInput;
  /** Cloud coverage override (0.05..0.95). */
  coverage?: number;
  /** Wind override: `from` in degrees from +x towards +z, `speed` in m/s. */
  wind?: { readonly from?: number; readonly speed?: number };
  /** Meteorological visibility in metres. */
  visibility?: number;
  /** Base atmosphere profile. Default `CLEAR_DAY`. */
  air?: SkyAir;
  /** Linear ground albedo RGB (0..1) for underside bounce. */
  land?: readonly [number, number, number];
  /** Crepuscular light shafts through cloud gaps. Default `false`. */
  shafts?: boolean;
  /** Sliced 360-degree environment map for `scene.environmentNode`. Default `true`. */
  reflections?: boolean;
  /** Dusk, twilight, moon, stars, and eye adaptation. Auto-enabled when resolved sun elevation < 12 degrees. */
  night?: boolean | NightOptions;
  /** Quality preset, `"auto"`, or `{ height, steps }`. Default `"auto"`. */
  quality?: QualitySetting;
  /** Target GPU budget in ms for `"auto"` quality. Default `4`. */
  budget?: number;
  /** Simulation playback speed multiplier. Default `1`. */
  speed?: number;
  /** Explicit raymarch step count override. */
  steps?: number;
  /** Cloud form. Default `"domes"`. */
  form?: "domes" | "towers";
  /** Progress callback (0..1) during async startup. */
  onProgress?: (part: number) => void;
}

export interface AddedSky extends Omit<Sky, "ready"> {
  /** Resolves with this sky once async pipelines and startup bakes complete. */
  readonly ready: Promise<AddedSky>;
  /** The scene's cloud-shaded key light (sun by day, moon below -5 degrees). No HemisphereLight is added. */
  readonly sunLight: THREE.DirectionalLight;
  /** Latest computed lighting state from `lightOf`. */
  readonly light: SkyLight;
}

function resolvePlaces(options: AddSkyOptions): {
  sun: [number, number, number];
  moon?: { toward: [number, number, number]; distance?: number };
  stars?: readonly number[];
} {
  const { hour, place, day = 172 } = options;
  if (hour !== undefined) {
    if (typeof hour === "number") {
      const p = skyOf({ day, hour, latitude: place?.latitude ?? 45 });
      return { sun: p.sun, moon: p.moon, stars: p.stars };
    }
    if (hour instanceof Date) {
      const p = skyOf({ date: hour, latitude: place?.latitude ?? 51.5, longitude: place?.longitude ?? 0 });
      return { sun: p.sun, moon: p.moon, stars: p.stars };
    }
    const p = skyOf(hour);
    return { sun: p.sun, moon: p.moon, stars: p.stars };
  }
  const s = options.sun;
  if (s === undefined) return { sun: sunDirection(35, 140) };
  if (typeof s === "object" && s !== null && !Array.isArray(s) && "elevation" in s && "azimuth" in s) {
    return { sun: sunDirection(s.elevation, s.azimuth) };
  }
  return { sun: wayOf(s, "sun") };
}

function syncLight(light: THREE.DirectionalLight, state: SkyLight): void {
  light.position.set(state.toward[0] * 100, state.toward[1] * 100, state.toward[2] * 100);
  light.color.setRGB(state.colour[0], state.colour[1], state.colour[2]);
  light.intensity = 3 * state.strength * state.eye;
}

type NodeFrameHost = { _nodes?: { nodeFrame?: { frameId?: number } } };

/**
 * Adds a volumetric sky, a cloud-shaded DirectionalLight driven by `lightOf`, and `scene.environmentNode` in one call.
 * Keeps itself current via `scene.onBeforeRender` (ignoring shadow/mirror cameras and `compileAsync` double calls).
 * Calling `sky.update(...)` manually switches automatic updates off for good.
 */
export function addSky(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  options: AddSkyOptions = {},
): AddedSky {
  if (renderer.toneMapping === THREE.NoToneMapping) {
    console.warn("webgpu-clouds: renderer.toneMapping is NoToneMapping; the sky is in linear HDR light and will clip without tone mapping (e.g. THREE.AgXToneMapping).");
  }

  const initialPlaces = resolvePlaces(options);
  const initialElevDeg = (Math.asin(Math.max(-1, Math.min(1, initialPlaces.sun[1]))) * 180) / Math.PI;
  const reflections = options.reflections ?? true;
  const nightOpt = options.night !== undefined ? options.night : initialElevDeg < 12;
  const eyeEnabled = typeof nightOpt === "object" && nightOpt !== null && nightOpt.eye === false ? false : true;
  const air = options.air ?? CLEAR_DAY;

  const sky = createSky(renderer, {
    form: options.form,
    steps: options.steps,
    weather: options.weather ?? "fair",
    shafts: options.shafts,
    reflections,
    night: nightOpt,
    quality: options.quality ?? "auto",
    budget: options.budget,
    onProgress: options.onProgress,
  });

  const sunLight = sky.shade(new THREE.DirectionalLight("white", 3));
  let lightState: SkyLight = lightOf({
    sun: initialPlaces.sun,
    moon: initialPlaces.moon,
    air,
    height: Math.max(0, camera.position.y),
    eye: eyeEnabled,
  });
  syncLight(sunLight, lightState);

  let hostScene: THREE.Scene | null = scene;
  let hostCamera: THREE.PerspectiveCamera | null = camera;
  let hostRenderer: THREE.WebGPURenderer | null = renderer;
  let prevEnv: THREE.Scene["environmentNode"] = scene.environmentNode;
  let prevOnBeforeRender: THREE.Scene["onBeforeRender"] | null = scene.onBeforeRender;
  const ownEnv = sky.environment;

  scene.add(sky.mesh, sunLight);
  if (reflections) scene.environmentNode = ownEnv;

  let disposed = false;
  let autoActive = true;
  let readySettled = false;
  let simTime = 60;
  let lastWallMs = Number.NaN;
  let lastFrameId = -1;
  const speed = options.speed ?? 1;

  const updateLightFromFrame = (cam: THREE.PerspectiveCamera, frame: SkyFrame) => {
    const fSun = frame.sun !== undefined
      ? (typeof frame.sun === "object" && frame.sun !== null && !Array.isArray(frame.sun) && "elevation" in frame.sun && "azimuth" in frame.sun
        ? sunDirection(frame.sun.elevation, frame.sun.azimuth)
        : wayOf(frame.sun, "sun"))
      : initialPlaces.sun;
    const fMoon = frame.moon
      ? {
          toward: typeof frame.moon.toward === "object" && frame.moon.toward !== null && !Array.isArray(frame.moon.toward) && "elevation" in frame.moon.toward && "azimuth" in frame.moon.toward
            ? sunDirection(frame.moon.toward.elevation, frame.moon.toward.azimuth)
            : wayOf(frame.moon.toward, "moon.toward"),
          distance: frame.moon.distance,
        }
      : initialPlaces.moon;
    const fNight = frame.night ?? nightOpt;
    const fEye = typeof fNight === "object" && fNight !== null && fNight.eye === false ? false : true;
    const height = Math.max(0, frame.eye ? frame.eye[1] : cam.position.y);
    lightState = lightOf({ sun: fSun, moon: fMoon, air: frame.air ?? air, height, eye: fEye });
    syncLight(sunLight, lightState);
  };

  const beforeRenderHook: THREE.Scene["onBeforeRender"] = function (
    this: THREE.Scene,
    r,
    s,
    c,
    geometry,
    material,
    group,
  ) {
    if (prevOnBeforeRender) {
      prevOnBeforeRender.call(this, r, s, c, geometry, material, group);
    }
    if (disposed || !autoActive || !readySettled) return;
    if (r !== (hostRenderer as unknown) || c !== (hostCamera as unknown)) return;
    const frameId = (hostRenderer as unknown as NodeFrameHost | null)?._nodes?.nodeFrame?.frameId;
    if (typeof frameId === "number") {
      if (frameId === lastFrameId) return;
      lastFrameId = frameId;
    }
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const dt = Number.isFinite(lastWallMs) ? Math.max(0, Math.min(0.1, (nowMs - lastWallMs) / 1000)) : 0;
    lastWallMs = nowMs;
    simTime += dt * speed;
    const frame: SkyFrame = {
      time: simTime,
      sun: initialPlaces.sun,
      moon: initialPlaces.moon,
      stars: initialPlaces.stars,
      air: options.air,
      land: options.land,
      coverage: options.coverage,
      wind: options.wind,
      visibility: options.visibility,
    };
    updateLightFromFrame(hostCamera!, frame);
    sky.update(hostCamera!, frame);
  };
  scene.onBeforeRender = beforeRenderHook;

  const readyPromise: Promise<AddedSky> = sky.ready.then((s) => {
    readySettled = true;
    void s;
    return added;
  });

  const added: AddedSky = {
    mesh: sky.mesh,
    ready: readyPromise,
    get failed() { return sky.failed; },
    get weather() { return sky.weather; },
    get quality() { return sky.quality; },
    set quality(next: QualitySetting) { sky.quality = next; },
    get timings() { return sky.timings; },
    shadowMap: sky.shadowMap,
    get skyView() { return sky.skyView; },
    get transmittance() { return sky.transmittance; },
    get environment() { return sky.environment; },
    ambient: (normal) => sky.ambient(normal),
    transmission: (position) => sky.transmission(position),
    rain: (position) => sky.rain(position),
    shade: (light) => sky.shade(light),
    color: (direction, roughness) => sky.color(direction, roughness),
    air: (direction) => sky.air(direction),
    picture: () => sky.picture(),
    prepare: (w) => sky.prepare(w),
    over: (color, depth, opts) => sky.over(color, depth, opts),
    sunLight,
    get light() { return lightState; },
    update(first: THREE.WebGPURenderer | THREE.PerspectiveCamera, second: THREE.PerspectiveCamera | SkyFrame, third?: SkyFrame) {
      autoActive = false;
      const twoArg = third === undefined;
      const cam = (twoArg ? first : second) as THREE.PerspectiveCamera;
      const frame = (twoArg ? second : third!) as SkyFrame;
      if (!disposed) updateLightFromFrame(cam, frame);
      if (twoArg) sky.update(cam, frame);
      else sky.update(first as THREE.WebGPURenderer, cam, frame);
    },
    gpuCounts: () => sky.gpuCounts(),
    dispose() {
      if (disposed) return;
      disposed = true;
      autoActive = false;
      if (hostScene) {
        hostScene.remove(sky.mesh, sunLight);
        if (hostScene.onBeforeRender === beforeRenderHook) {
          hostScene.onBeforeRender = prevOnBeforeRender ?? (() => {});
        }
        if (reflections && hostScene.environmentNode === ownEnv) {
          hostScene.environmentNode = prevEnv;
        }
      }
      sunLight.dispose();
      sky.dispose();
      hostScene = null;
      hostCamera = null;
      hostRenderer = null;
      prevEnv = null;
      prevOnBeforeRender = null;
    },
  };

  return added;
}
