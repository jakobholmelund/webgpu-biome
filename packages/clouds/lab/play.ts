// Public playground for webgpu-clouds: full-viewport sky, 9 named weathers, solar hour, wind, quality,
// eye altitude (ground / anywhere), visibility, shafts, URL sync, and minimal "Copy code" snippet.

import * as THREE from "three/webgpu";
import { cameraPosition, float, mix, normalize, normalWorld, pass, positionWorld, reflect, smoothstep, uniform, vec3, vec4 } from "three/tsl";
import {
  type QualitySetting,
  type Sky,
  WEATHERS,
  type WeatherName,
  createSky,
  createWeather,
  lightOf,
  skyOf,
} from "../src/index.ts";

const WEATHER_NAMES = Object.keys(WEATHERS) as WeatherName[];
const DEFAULTS = {
  weather: "fair" as WeatherName,
  hour: 17.5,
  windSpeed: 14,
  windDir: 245,
  quality: "auto" as QualitySetting & string,
  eye: 14,
  vis: 0,
  shafts: true,
  yaw: 0,
  pitch: 12,
};

const params = new URLSearchParams(location.search);
const state = {
  weather: (WEATHER_NAMES.includes(params.get("weather") as WeatherName) ? params.get("weather") : DEFAULTS.weather) as WeatherName,
  hour: params.has("hour") ? Math.max(0, Math.min(24, Number(params.get("hour")))) : DEFAULTS.hour,
  windSpeed: params.has("wind") ? Math.max(0, Math.min(30, Number(params.get("wind")))) : DEFAULTS.windSpeed,
  windDir: params.has("dir") ? ((Number(params.get("dir")) % 360) + 360) % 360 : DEFAULTS.windDir,
  quality: (["auto", "low", "medium", "high", "ultra"].includes(params.get("quality") ?? "") ? params.get("quality") : DEFAULTS.quality) as "auto" | "low" | "medium" | "high" | "ultra",
  eye: params.has("eye") ? Number(params.get("eye")) : DEFAULTS.eye,
  vis: params.has("vis") ? Number(params.get("vis")) : DEFAULTS.vis,
  shafts: params.has("shafts") ? params.get("shafts") !== "0" : DEFAULTS.shafts,
  yaw: params.has("yaw") ? Number(params.get("yaw")) : DEFAULTS.yaw,
  pitch: params.has("pitch") ? Number(params.get("pitch")) : DEFAULTS.pitch,
};
if (params.has("still")) document.body.classList.add("still");

function syncUrl() {
  const q = new URLSearchParams();
  if (state.weather !== DEFAULTS.weather) q.set("weather", state.weather);
  if (Math.abs(state.hour - DEFAULTS.hour) > 0.05) q.set("hour", state.hour.toFixed(1));
  if (state.windSpeed !== DEFAULTS.windSpeed) q.set("wind", String(state.windSpeed));
  if (state.windDir !== DEFAULTS.windDir) q.set("dir", String(state.windDir));
  if (state.quality !== DEFAULTS.quality) q.set("quality", state.quality);
  if (state.eye !== DEFAULTS.eye) q.set("eye", String(state.eye));
  if (state.vis !== DEFAULTS.vis) q.set("vis", String(state.vis));
  if (state.shafts !== DEFAULTS.shafts) q.set("shafts", state.shafts ? "1" : "0");
  if (Math.abs(state.yaw) > 0.5) q.set("yaw", String(Math.round(state.yaw)));
  if (Math.abs(state.pitch - DEFAULTS.pitch) > 0.5) q.set("pitch", String(Math.round(state.pitch)));
  const str = q.toString();
  history.replaceState(null, "", str ? `?${str}` : location.pathname);
}

function fmtHour(h: number): string {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.round((h - Math.floor(h)) * 60) % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function buildSnippet(): string {
  const opts: string[] = [];
  if (state.weather !== "fair") opts.push(`  weather: "${state.weather}",`);
  if (Math.abs(state.hour - 12) > 0.05) opts.push(`  hour: ${Number(state.hour.toFixed(1))},`);
  if (state.shafts) opts.push(`  shafts: true,`);
  if (state.quality !== "auto") opts.push(`  quality: "${state.quality}",`);
  if (state.vis > 0) opts.push(`  visibility: ${state.vis},`);
  if (state.windSpeed !== 14 || state.windDir !== 245) {
    opts.push(`  wind: { from: ${state.windDir}, speed: ${state.windSpeed} },`);
  }
  const optBlock = opts.length ? `{\n${opts.join("\n")}\n}` : "";
  return `import * as THREE from "three/webgpu";
import { addSky } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 40000);
camera.position.set(0, ${state.eye}, 0);

const sky = addSky(renderer, scene, camera${optBlock ? `, ${optBlock}` : ""});
await sky.ready;
renderer.setAnimationLoop(() => renderer.render(scene, camera));`;
}

function showFallback(msg: string) {
  const div = document.createElement("div");
  div.className = "fallback";
  div.innerHTML = `<div><h2>WebGPU required</h2><p>${msg}</p></div>`;
  document.body.append(div);
}

const canvas = document.querySelector("canvas")!;
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
try {
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no-webgpu");
} catch {
  showFallback("This browser does not offer WebGPU, and webgpu-clouds has no WebGL fallback. Try a current desktop Chromium browser.");
  throw new Error("webgpu-clouds: WebGPU unavailable");
}
renderer.toneMapping = THREE.AgXToneMapping;

const camera = new THREE.PerspectiveCamera(58, Math.max(1, innerWidth) / Math.max(1, innerHeight), 0.5, 40000);
const weather = createWeather(state.weather);
let scene = new THREE.Scene();
let sky: Sky | null = null;
let whole: { pipeline: THREE.RenderPipeline; first: THREE.PassNode } | null = null;
let currentAnywhere = false;
let currentShafts = state.shafts;
const uSun = uniform(new THREE.Vector3(0, 0.5, -0.8));
let simTime = 60;
let lastNow = performance.now();

async function rebuild() {
  const wantAnywhere = state.eye >= 1000;
  currentAnywhere = wantAnywhere;
  currentShafts = state.shafts;
  sky?.dispose();
  whole?.first.dispose();
  whole?.pipeline.dispose();
  whole = null;
  scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  scene = new THREE.Scene();

  const nextSky = createSky(renderer, {
    weather,
    anywhere: wantAnywhere,
    shafts: state.shafts,
    reflections: true,
    night: true,
    quality: state.quality,
  });
  sky = nextSky;
  scene.add(nextSky.mesh);

  const plain = new THREE.MeshBasicNodeMaterial();
  const away = normalize(positionWorld.sub(cameraPosition));
  const haze = smoothstep(400, 14000, positionWorld.sub(cameraPosition).length());
  const strips = positionWorld.x.mul(0.004).sin().mul(positionWorld.z.mul(0.0031).sin()).mul(0.5).add(0.5);
  const lit = nextSky.transmission(positionWorld).mul(uSun.y.max(0)).mul(2.1).add(0.18);
  plain.colorNode = vec4(mix(mix(vec3(0.075, 0.12, 0.035), vec3(0.14, 0.16, 0.06), strips).mul(lit), nextSky.air(vec3(away.x, float(0.02), away.z)), haze.mul(0.85)), 1);
  const land = new THREE.Mesh(new THREE.CircleGeometry(16000, 64).rotateX(-Math.PI / 2), plain);
  const water = new THREE.MeshBasicNodeMaterial();
  const back = reflect(away, normalWorld);
  water.colorNode = vec4(mix(vec3(0.01, 0.03, 0.04), nextSky.color(normalize(vec3(back.x, back.y.max(0.02), back.z))), float(1).sub(away.y.negate().max(0)).pow(4).mul(0.9).add(0.06)), 1);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(420, 48).scale(1.7, 1, 1).rotateX(-Math.PI / 2), water);
  lake.position.set(0, 0.5, -620);
  scene.add(land, lake);

  if (wantAnywhere) {
    const first = pass(scene, camera, { samples: 1 });
    const pipeline = new THREE.RenderPipeline(renderer);
    pipeline.outputNode = nextSky.over(
      first.getTextureNode("output") as unknown as THREE.Node<"vec4">,
      first.getTextureNode("depth") as unknown as THREE.TextureNode,
      { haze: true },
    );
    whole = { pipeline, first };
  }
  await nextSky.ready;
}

await rebuild();

// UI wiring
const weathersEl = document.getElementById("weathers")!;
const weatherBtns = new Map<WeatherName, HTMLButtonElement>();
for (const name of WEATHER_NAMES) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = name;
  btn.setAttribute("aria-pressed", String(name === state.weather));
  btn.onclick = () => {
    state.weather = name;
    for (const [n, b] of weatherBtns) b.setAttribute("aria-pressed", String(n === name));
    weather.to(name, { over: 8, from: simTime });
    void sky?.prepare(name);
    syncUrl();
  };
  weatherBtns.set(name, btn);
  weathersEl.append(btn);
}

const hourEl = document.getElementById("hour") as HTMLInputElement;
const hourOut = document.getElementById("hourOut")!;
hourEl.value = String(state.hour);
hourOut.textContent = fmtHour(state.hour);
hourEl.oninput = () => { state.hour = Number(hourEl.value); hourOut.textContent = fmtHour(state.hour); syncUrl(); };

const windSpeedEl = document.getElementById("windSpeed") as HTMLInputElement;
const windOut = document.getElementById("windOut")!;
windSpeedEl.value = String(state.windSpeed);
windOut.textContent = `${state.windSpeed} m/s`;
windSpeedEl.oninput = () => { state.windSpeed = Number(windSpeedEl.value); windOut.textContent = `${state.windSpeed} m/s`; syncUrl(); };

const windDirEl = document.getElementById("windDir") as HTMLInputElement;
windDirEl.value = String(state.windDir);
windDirEl.oninput = () => { state.windDir = Number(windDirEl.value); syncUrl(); };

const qualityEl = document.getElementById("quality") as HTMLSelectElement;
qualityEl.value = state.quality;
qualityEl.onchange = () => { state.quality = qualityEl.value as typeof state.quality; if (sky) sky.quality = state.quality; syncUrl(); };

const eyeEl = document.getElementById("eye") as HTMLSelectElement;
eyeEl.value = String(state.eye);
eyeEl.onchange = () => {
  state.eye = Number(eyeEl.value);
  if (state.eye >= 1000 && state.pitch > 4) state.pitch = -8;
  else if (state.eye < 1000 && state.pitch < 0) state.pitch = 12;
  syncUrl();
  if ((state.eye >= 1000) !== currentAnywhere) void rebuild();
};

const visEl = document.getElementById("vis") as HTMLSelectElement;
visEl.value = String(state.vis);
visEl.onchange = () => { state.vis = Number(visEl.value); syncUrl(); };

const shaftsBtn = document.getElementById("shafts") as HTMLButtonElement;
shaftsBtn.setAttribute("aria-pressed", String(state.shafts));
shaftsBtn.onclick = () => {
  state.shafts = !state.shafts;
  shaftsBtn.setAttribute("aria-pressed", String(state.shafts));
  syncUrl();
  if (state.shafts !== currentShafts) void rebuild();
};

const copyBtn = document.getElementById("copy") as HTMLButtonElement;
copyBtn.onclick = async () => {
  const snippet = buildSnippet();
  try {
    await navigator.clipboard.writeText(snippet);
    copyBtn.textContent = "Copied";
  } catch {
    copyBtn.textContent = "Ready";
  }
  setTimeout(() => { copyBtn.textContent = "Copy code"; }, 1400);
};

canvas.onpointermove = (e) => {
  if (!e.buttons) return;
  state.yaw += e.movementX * 0.14;
  state.pitch = THREE.MathUtils.clamp(state.pitch + e.movementY * 0.14, -45, 85);
  syncUrl();
};

const readoutEl = document.getElementById("readout")!;
let lastReadout = 0;

function renderOne(dtSec: number) {
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  if (canvas.width !== Math.round(w * devicePixelRatio) || canvas.height !== Math.round(h * devicePixelRatio)) {
    renderer.setPixelRatio(devicePixelRatio);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  simTime += dtSec;
  camera.position.set(0, state.eye, 0);
  camera.rotation.set(THREE.MathUtils.degToRad(state.pitch), THREE.MathUtils.degToRad(state.yaw), 0, "YXZ");
  camera.updateMatrixWorld();

  const places = skyOf({ day: 172, hour: state.hour, latitude: 51.5 });
  const light = lightOf({ sun: places.sun, moon: places.moon, height: state.eye });
  uSun.value.set(light.toward[0], light.toward[1], light.toward[2]);

  sky?.update(camera, {
    time: simTime,
    sun: places.sun,
    moon: places.moon,
    stars: places.stars,
    wind: { from: state.windDir, speed: state.windSpeed },
    ...(state.vis > 0 ? { visibility: state.vis } : {}),
  });
  if (whole) whole.pipeline.render();
  else renderer.render(scene, camera);

  const now = performance.now();
  if (now - lastReadout > 350 && sky) {
    lastReadout = now;
    const t = sky.timings;
    const total = t ? Object.values(t).reduce((a, b) => a + b, 0) : null;
    readoutEl.innerHTML = `${total !== null ? `<b>${total.toFixed(2)} ms</b>` : "<b>no timer</b>"} · ${sky.quality}`;
  }
}

renderer.setAnimationLoop((now: number) => {
  const dt = Math.max(0, Math.min(0.1, (now - lastNow) / 1000));
  lastNow = now;
  renderOne(dt);
});

Object.assign(globalThis, {
  __play: {
    get sky() { return sky; },
    get snippet() { return buildSnippet(); },
    setWeather(name: WeatherName) { weatherBtns.get(name)?.click(); },
    setHour(h: number) { state.hour = h; hourEl.value = String(h); hourOut.textContent = fmtHour(h); syncUrl(); },
  },
});
