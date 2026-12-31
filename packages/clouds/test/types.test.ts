// Compile-time type checks for public API literals and required fields.
import type * as THREE from "three/webgpu";
import {
  type AddedSky,
  type QualityName,
  type WeatherName,
  addSky,
  createCloudLayer,
  createSky,
  createWeather,
  lightOf,
  skyOf,
} from "../src/index.ts";

export function checkTypes(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const w: WeatherName = "storm";
  const q: QualityName = "high";
  const weather = createWeather(w);

  // @ts-expect-error invalid weather name literal
  createWeather("sunny");
  // @ts-expect-error invalid quality name literal
  createSky(renderer, { quality: "extreme" });

  const sky = createSky(renderer, { weather, quality: q, shafts: true, night: true, reflections: true });
  sky.update(camera, { time: 10, coverage: 0.4, wind: { from: 220, speed: 8 } });
  // @ts-expect-error time is required on SkyFrame
  sky.update(camera, { coverage: 0.4 });

  const added: AddedSky = addSky(renderer, scene, camera, { weather: "fair", hour: 17.5, place: { latitude: 51.5, longitude: 0 } });
  void added.sunLight.intensity;
  void added.light.eye;

  const places = skyOf({ date: new Date("2026-06-21T12:00:00Z"), latitude: 51.5, longitude: 0 });
  void lightOf({ sun: places.sun, moon: places.moon });

  const layer = createCloudLayer({ renderer, origin: [0, 2, 0], form: "banks" });
  layer.update({ time: 1, sun: { elevation: 30, azimuth: 120 }, wind: { from: 245, speed: 12 }, coverage: 0.4 });
}
