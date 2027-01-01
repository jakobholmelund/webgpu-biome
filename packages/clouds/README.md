# webgpu-clouds

Volumetric clouds, atmosphere, dusk, night, stars, crepuscular shafts, haze, and reflections for [three.js](https://threejs.org) on WebGPU.

![Fair-weather clouds with flat bases and round tops over a plain, mirrored in a lake](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/sky.jpg)

## Start in three lines

```js
import * as THREE from "three/webgpu";
import { addSky } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 40000);
camera.position.set(0, 12, 0);
camera.lookAt(0, 26, -120);

const land = new THREE.Mesh(
  new THREE.CircleGeometry(16000, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: "#6a8048", roughness: 1 }),
);
scene.add(land);

const sky = addSky(renderer, scene, camera, { weather: "fair", hour: 17.5 });
await sky.ready;
renderer.setAnimationLoop(() => renderer.render(scene, camera));
```

`addSky` adds the sky mesh, a cloud-shaded `DirectionalLight` driven by `lightOf` (sun by day, moon below −5°), and `scene.environmentNode`. No `HemisphereLight` is added, so sky light is never counted twice. Calling `sky.update()` manually switches automatic `onBeforeRender` updates off for good.

## Install

```bash
pnpm add webgpu-clouds three@^0.187.0
```

With Vite, exclude `webgpu-clouds` from dependency pre-bundling in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-clouds"],
  },
});
```

## Limits (read first)

- **WebGPU only.** There is no WebGL fallback. `sky.ready` rejects with a `CloudsError` (`code: "no-webgpu"` or `"compatibility"`) when WebGPU is unavailable; catch it to show a static fallback picture.
- **No VR / stereo rendering.** In a WebXR session, `sky.over()` leaves the scene untouched.
- **Perspective cameras only.** Orthographic cameras throw a `CloudsError` (`code: "camera"`).
- **Tested on desktop Chrome** with three.js r187 (Apple M3 Max).

## Which of the two?

| | `addSky` / `createSky` | `createCloudLayer` |
| --- | --- | --- |
| For | A full sky to look at, light, and reflect | A game that wants lightweight cloud data in its own shader |
| Output | Physical sky, clouds, shafts, haze, dusk/night, moon, stars, environment map | Cloud density, sunlight transmittance, height, and inverse distance |
| Seen from | Ground (`anywhere: false`) or from among and above (`anywhere: true`) | Below the clouds near one `origin` |
| Cost | Measured per quality rung below | Lightweight directional cache (1/16 updated per frame) |

## Recipes

Each script below is a complete runnable page verified by `node packages/clouds/tools/readme.mjs`.

### Full control: `createSky` with sun, shadow, and weather

```js
import * as THREE from "three/webgpu";
import { createSky, createWeather, lightOf, skyOf } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 40000);
camera.position.set(0, 14, 0);
camera.lookAt(0, 28, -120);

const weather = createWeather("fair");
const sky = createSky(renderer, {
  weather,
  shafts: true,
  reflections: true,
  night: true,
  quality: "auto",
});
scene.add(sky.mesh);
scene.environmentNode = sky.environment;

const sunLight = sky.shade(new THREE.DirectionalLight("white", 3));
scene.add(sunLight);
scene.add(new THREE.Mesh(
  new THREE.CircleGeometry(16000, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: "#7f9a55", roughness: 1 }),
));

await sky.ready;
weather.to("broken", { over: 60, from: 60 });

renderer.setAnimationLoop((ms) => {
  const time = 60 + ms / 1000;
  const p = skyOf({ day: 172, hour: 18.5, latitude: 51.5 });
  const l = lightOf({ sun: p.sun, moon: p.moon, height: camera.position.y });
  sunLight.position.set(l.toward[0] * 100, l.toward[1] * 100, l.toward[2] * 100);
  sunLight.color.setRGB(...l.colour);
  sunLight.intensity = 3 * l.strength * l.eye;
  sky.update(camera, { time, sun: p.sun, moon: p.moon, stars: p.stars, wind: { from: 245, speed: 12 } });
  renderer.render(scene, camera);
});
```

### Flying among and above clouds (`anywhere: true`)

```js
import * as THREE from "three/webgpu";
import { mix, normalWorld, pass, positionWorld, uniform, vec3 } from "three/tsl";
import { createSky, sunDirection } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer();
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1, 100000);
camera.position.set(0, 4600, 0);
camera.lookAt(0, 3400, -8000);

const sky = createSky(renderer, { anywhere: true, shafts: true, quality: "high" });
scene.add(sky.mesh);

const sun = sunDirection(18, 145);
const towards = uniform(new THREE.Vector3(...sun));
const rock = new THREE.MeshBasicNodeMaterial();
const lit = sky.transmission(positionWorld).mul(normalWorld.dot(towards).max(0)).mul(2.4).add(vec3(0.3, 0.38, 0.5));
rock.colorNode = mix(vec3(0.17, 0.16, 0.15), vec3(0.8, 0.83, 0.88), positionWorld.y.smoothstep(2200, 2900)).mul(lit);
const peak = new THREE.Mesh(new THREE.ConeGeometry(4200, 4000, 7), rock);
peak.position.set(1500, 2000, -9000);
scene.add(peak);

const frame = pass(scene, camera);
const pipeline = new THREE.RenderPipeline(renderer);
pipeline.outputNode = sky.over(frame.getTextureNode("output"), frame.getTextureNode("depth"), { haze: true });
await sky.ready;

renderer.setAnimationLoop((ms) => {
  camera.position.z = -ms * 0.08;
  sky.update(camera, { time: 60 + ms / 1000, sun, coverage: 0.65, visibility: 25000 });
  pipeline.render();
});
```

### Lightweight cloud layer for games (`createCloudLayer`)

```js
import * as THREE from "three/webgpu";
import { color, mix, normalize, positionLocal, vec3 } from "three/tsl";
import { createCloudLayer } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 4000);
camera.position.set(0, 2, 0);
camera.lookAt(0, 9, -20);

const clouds = createCloudLayer({ renderer, origin: [0, 2, 0], form: "domes" });
const way = normalize(positionLocal);
const cloud = clouds.sample(way);
const blue = mix(color("#c3d6e4"), color("#3f78b8"), way.y.max(0).pow(0.6));
const lit = mix(color("#8595ab"), vec3(1.25, 1.2, 1.1), cloud.g);
const dome = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
dome.colorNode = mix(blue, lit, cloud.r);
scene.add(new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), dome));

renderer.setAnimationLoop((ms) => {
  clouds.update({
    time: ms / 1000,
    sun: { elevation: 35, azimuth: 140 },
    wind: { from: 245, speed: 8 },
    coverage: 0.35,
  });
  renderer.render(scene, camera);
});
```

The legacy positional call `clouds.update(time, sun, wind, cover)` and `form: "towers"` (aliased to `"banks"`) remain supported.

## Quality rungs and bundle sizes

Measured by the build (`node packages/clouds/tools/pack-check.mjs`) and by the yardstick (`node packages/clouds/tools/yardstick.mjs --publish`).

### Quality table (1920 × 1080)

<!-- QUALITY_TABLE -->
Measured 2026-12-31 on commit `a1b3fa7` (Apple Metal 3, HeadlessChrome 159, 1920 × 1080, median of 32 timestamped frames, overlap-corrected):

| Quality | Picture height | Steps (ground / anywhere) | `side` ms | `side` error vs exact | `under` ms | `under` error vs exact |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `low` | 0.50 | 40 / 56 | 0.61 ms | 8.60 | 0.85 ms | 13.28 |
| `medium` | 0.75 | 52 / 76 | 0.83 ms | 8.00 | 1.25 ms | 10.30 |
| `high` | 1.00 | 64 / 96 | 1.32 ms | 1.26 | 2.27 ms | 4.70 |
| `ultra` | 1.00 | 96 / 128 | 1.43 ms | 1.26 | 2.25 ms | 4.70 |

Note: `low` and `medium` error figures above are measured straight from the reduced-height sky buffer; `ultra` (96 steps) measures equal to `high` (64 steps) against the 512-path reference on these views.
<!-- /QUALITY_TABLE -->

### Bundle sizes (minified + gzip)

<!-- BUNDLE_TABLE -->
Measured 2026-12-31 by `node packages/clouds/tools/pack-check.mjs` (Vite production build from packed tarball):

| Entry | Library raw | Library gzip | Lazy `starlist` gzip | Total with `three` gzip |
| --- | ---: | ---: | ---: | ---: |
| `add-sky` | 428.8 kB | 127.4 kB | 14.3 kB | 353.8 kB |
| `full-sky` | 424.7 kB | 125.9 kB | 14.3 kB | 352.3 kB |
| `layer-only` | 117.5 kB | 38.0 kB | none | 249.0 kB |

`layer-only` excludes the full sky and star catalog completely; `starlist` is emitted as a separate lazy chunk loaded only when night stars are enabled.
<!-- /BUNDLE_TABLE -->

## Weathers, dusk, night, and stars

- **Named weathers (`WEATHERS`):** `clear`, `fair`, `broken`, `overcast`, `rain`, `flocks`, `veiled`, `towers`, `storm`. Hours of the day are never weathers — compute sun, moon, and star rotation with `skyOf({ date, latitude, longitude })` or `skyOf({ day, hour, latitude })`.
- **Smooth transitions:** `createWeather("fair")` then `weather.to("storm", { over: 60 })`. Pure and seekable in either direction.
- **Lightning & rain:** Rain curtains and lightning flashes are composited after temporal history so they never smear. `flashes` scales brightness/rate (`0..1`), `onFlash` delivers deterministic events, and `thunderAfter(flash, ear)` returns delay in seconds (343 m/s).
- **Crepuscular shafts:** Off by default in the library (`shafts: false`) so the daytime look stays unchanged; enable with `shafts: true`.
- **Dusk & night:** Enable with `night: true` (auto-enabled in `addSky` when the resolved sun starts below 12°). Supports sun down to −18°, Earth's curved shadow, eye adaptation (`eye: false` if your app runs its own exposure), moon key-light handoff below −5°, and moon phases/maria/terminator.
- **Stars (lazy-loaded):** The 2,897-star catalog is emitted as a separate chunk loaded only when `night` with stars is enabled. Positions are derived from:
  - **ESA Gaia DR3** (magnitudes 3–5.5) — attribution: `ESA/Gaia/DPAC`.
  - **Wikidata** (CC0) for the ~200+ brightest stars.
- **Reflections:** Enable with `reflections: true` (default in `addSky`) to maintain a sliced 1024×512 equirectangular map powering `sky.environment` and `sky.ambient(normal)`.

## Errors that help

Invalid calls throw `CloudsError` (with a machine-readable `code` and a message formatted as `webgpu-clouds: <what is wrong>. <what to do>.`). Recoverable conditions warn once per sky. Typo matching suggests the closest weather or quality name.

## Tools, playground, and tests

- `pnpm lab:clouds` — developer lab (`http://localhost:5179/lab/`) and public playground (`http://localhost:5179/lab/play.html`)
- `node packages/clouds/tools/pack-check.mjs` — packs tarball, builds 3 Vite apps, verifies tree-shaking & lazy starlist, renders all 9 weathers + dusk/night
- `node packages/clouds/tools/readme.mjs` — executes every ```js page script in this README
- `node packages/clouds/tools/yardstick.mjs --prove` — verifies the reference path tracer (`lab/reference.ts`)
- `node packages/clouds/tools/yardstick.mjs --publish <dir>` — generates WebP comparisons and `numbers.json` for the public page

## Exports

- **Main (`webgpu-clouds`):** `addSky`, `createSky`, `createCloudLayer`, `createWeather`, `WEATHERS`, `CLOUDS`, `SKIES`, `thunderAfter`, `flashesBetween`, `rainAt`, `sunDirection`, `skyOf`, `lightOf`, `AIRS`, `airAt`, `mixAir`, `CloudsError`, `says`, plus legacy aliases (`createVolumetricSky`, `computeSunDirection`, `CLEAR_DAY`, `mixSkyAir`) and TypeScript types.
- **Shaders (`webgpu-clouds/shaders`):** raw WGSL strings and helpers for custom renderers.

## Licence

MIT (`LICENSE`). Star catalog data: `ESA/Gaia/DPAC` and Wikidata (CC0).
