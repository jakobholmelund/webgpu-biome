// Volumetric clouds, 24-hour sun/moon/stars, cloud-shaded sunlight, sky reflections, and crepuscular shafts
// in a plain three.js WebGPU scene, built only from installed packages (`three` and `webgpu-clouds`).

import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type WeatherName, addSky, createWeather, skyOf } from "webgpu-clouds";

const canvas = document.querySelector<HTMLCanvasElement>("canvas")!;
const status = document.querySelector<HTMLElement>("#status")!;
const weatherSelect = document.querySelector<HTMLSelectElement>("#weather")!;
const hourInput = document.querySelector<HTMLInputElement>("#hour")!;
const hourOut = document.querySelector<HTMLOutputElement>("#hourOut")!;
const shaftsInput = document.querySelector<HTMLInputElement>("#shafts")!;

const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.2, 20000);
camera.position.set(0, 6, 36);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 8, -40);
controls.maxPolarAngle = Math.PI * 0.49;
controls.update();

// Rolling terrain and a reflective water basin to catch cloud shadows (`sky.sunLight`) and sky reflections (`scene.environmentNode`).
const groundGeo = new THREE.PlaneGeometry(800, 800, 128, 128).rotateX(-Math.PI / 2);
const pos = groundGeo.attributes.position;
for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i), z = pos.getZ(i);
  const hill = 6 * Math.sin(x * 0.014) * Math.cos(z * 0.012) + 2.5 * Math.sin(x * 0.037 + z * 0.029);
  const basin = Math.exp(-((x * x + (z + 18) * (z + 18)) / 900));
  pos.setY(i, hill * (1 - 0.85 * basin) - 1.2 * basin);
}
groundGeo.computeVertexNormals();
const ground = new THREE.Mesh(
  groundGeo,
  new THREE.MeshStandardMaterial({ color: "#4e5e3c", roughness: 0.92, metalness: 0 }),
);
const pool = new THREE.Mesh(
  new THREE.CircleGeometry(32, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: "#1c2832", roughness: 0.06, metalness: 0.85 }),
);
pool.position.set(0, -0.35, -18);
const sphere = new THREE.Mesh(
  new THREE.SphereGeometry(2.2, 48, 32),
  new THREE.MeshStandardMaterial({ color: "#e6ecee", roughness: 0.08, metalness: 0.92 }),
);
sphere.position.set(0, 2.2, -10);
scene.add(ground, pool, sphere);

// Three-line sky: clouds, cloud-shaded sun/moon DirectionalLight, and sliced 360-degree sky reflections.
const weather = createWeather(weatherSelect.value as WeatherName);
const sky = await addSky(renderer, scene, camera, {
  weather,
  hour: Number(hourInput.value),
  day: 172,
  place: { latitude: 51.5, longitude: 0 },
  night: true,
  shafts: shaftsInput.checked,
  reflections: true,
  onProgress: (p) => { status.textContent = `Building sky… ${Math.round(p * 100)}%`; },
}).ready;

const formatHour = (h: number) => {
  const whole = Math.floor(((h % 24) + 24) % 24);
  const mins = Math.floor(((((h % 24) + 24) % 24) - whole) * 60);
  return `${String(whole).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
};

let currentHour = Number(hourInput.value);
let currentShafts = shaftsInput.checked;
let manual = false;

weatherSelect.addEventListener("change", () => {
  weather.to(weatherSelect.value as WeatherName, { over: 4 });
});
hourInput.addEventListener("input", () => {
  currentHour = Number(hourInput.value);
  hourOut.textContent = formatHour(currentHour);
  manual = true;
});
shaftsInput.addEventListener("change", () => {
  currentShafts = shaftsInput.checked;
  manual = true;
});
hourOut.textContent = formatHour(currentHour);
status.textContent = "Drag to look around. Change weather, hour, or light shafts above.";

const resize = () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false);
};
addEventListener("resize", resize);

let lastMs = performance.now();
let simTime = 60;
renderer.setAnimationLoop((ms) => {
  const dt = Math.min(0.1, Math.max(0, (ms - lastMs) / 1000));
  lastMs = ms;
  simTime += dt;
  controls.update();
  // By default `addSky` updates itself automatically in `scene.onBeforeRender`.
  // Once the user moves the hour or shafts control, drive `sky.update` explicitly.
  if (manual) {
    const places = skyOf({ day: 172, hour: currentHour, latitude: 51.5 });
    sky.update(camera, {
      time: simTime,
      sun: places.sun,
      moon: places.moon,
      stars: places.stars,
      shafts: currentShafts,
    });
  }
  renderer.render(scene, camera);
});

addEventListener("pagehide", () => {
  renderer.setAnimationLoop(null);
  removeEventListener("resize", resize);
  controls.dispose();
  sky.dispose();
  groundGeo.dispose();
  (ground.material as THREE.Material).dispose();
  pool.geometry.dispose();
  (pool.material as THREE.Material).dispose();
  sphere.geometry.dispose();
  (sphere.material as THREE.Material).dispose();
  renderer.dispose();
});
