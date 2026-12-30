# webgpu-clouds

Volumetric clouds for [three.js](https://threejs.org) on WebGPU, and the sky they stand in. They drift and change shape, the sun lights them from where it stands, and they throw their shadow on your land.

![Fair-weather clouds with flat bases and round tops over a plain, mirrored in a lake](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/sky.jpg)

There are two kinds:

| | `createVolumetricSky` | `createCloudLayer` |
| --- | --- | --- |
| For | a sky one looks at | a game that has other things to draw |
| Gives | the whole sky: air, sun, clouds and thin cloud high up, in physical light | the clouds alone, as numbers for a shader of yours: how much cloud, how much sun on it, how high, how far |
| Colours | worked out from the air and the sun | yours: realistic, painted, whatever the game is |
| Seen from | below the clouds, anywhere: the sky goes with the camera. With `anywhere: true` also from among and above them | below the clouds, near one place |
| Cost a frame | 1.8 ms | 0.7 ms |

(The whole frame of the lab page at 1920 × 1080 with `form: "domes"`, on an Apple M-series laptop.)

Both draw two forms: `"domes"`, fair-weather clouds with a flat base and a round top, large and small, and `"towers"`, tall banks cut out of noise, which change quicker and cost about half as much again.

## Install

```bash
pnpm add webgpu-clouds three@^0.187.0
```

With Vite, let the dev server load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-clouds"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only, with three.js r187. There is no WebGL fallback.

## A whole sky

A whole page's script:

```js
import * as THREE from "three/webgpu";
import { computeSunDirection, createVolumetricSky } from "webgpu-clouds";

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 40000);
camera.position.set(0, 12, 0);
camera.lookAt(0, 26, -60);

const sky = createVolumetricSky();
scene.add(sky.mesh);

// The sun, which comes through the clouds: their shadows pass over all that it lights.
const sun = computeSunDirection(35, 140); // degrees up, then round from +z towards +x
const light = sky.shade(new THREE.DirectionalLight("white", 3));
light.position.set(...sun);
scene.add(light, new THREE.HemisphereLight("#bcd3ea", "#4c5f2a", 0.7));

const land = new THREE.MeshStandardMaterial({ color: "#7f9a55", roughness: 1 });
scene.add(new THREE.Mesh(new THREE.CircleGeometry(20000, 64).rotateX(-Math.PI / 2), land));

renderer.setAnimationLoop((ms) => {
  sky.update(renderer, camera, { time: ms / 1000, sun, coverage: 0.4 });
  renderer.render(scene, camera);
});
```

- **The picture.** `sky.mesh` fills the screen behind everything else, in linear light, for a scene with a sun of strength 3 or so and tone mapping of its own.
- **Each frame**: `update(renderer, camera, frame)`, before you draw. Only `time` is required. `coverage` is how cloudy it is, `density` how thick the clouds are, and `air` what the air is like: start from `CLEAR_DAY`, and go from one air to another with `mixSkyAir(a, b, t)`.
- **Their shadow.** `sky.shade(light)` once, before the first frame, and that `DirectionalLight` comes through the clouds to everything it lights, whatever its material; it keeps the shadows of its own. A sky made anew needs a new light. For a shader of yours `sky.transmission(position)` is the same as a number: how much of the sun comes to a place, 0 to 1. The shadow lies on the land as the clouds go, finer near the eye (dots of 16 m), and ends softly some 20 km off.
- **For water and fog**: `sky.color(direction)` is the sky's colour that way. It knows the clouds only where the eye sees them just now, and gives open sky elsewhere.
- **The domes' light.** With `form: "domes"` sun, sky and land each light the clouds. `land` is the colour of the ground round about: give it snow or red sand and it shows on their undersides. `cloudLight` is how much of the sun they get: 1 is the share the blue behind them is drawn with, less of it gives them more form, more makes them glare.
- **Behind hills and woods.** Give `depth` in `frame`, what your scene's `pass()` keeps (`scenePass.getTexture("depth")`), and clouds that nobody can see are drawn only now and then. That spares a third of their work in a thin wood and two thirds in a thick one, less while the camera turns between thin trees. What one sees the sky through, a window say, must leave no depth (`depthWrite: false`). With `anywhere` it does nothing.
- **Speed.** `steps` (28 to 128, default 64, with `anywhere` 96) is how finely a ray is followed. `pictureHeight` in `frame` draws the sky with fewer dots than the canvas: clouds are soft, and few will see it. (With `anywhere` the clouds are as large as the pass they are put over: make that smaller with its `setResolutionScale()`.)
- **For a moving camera.** A quarter of the picture is drawn anew each frame, and what is gathered goes with the clouds as the camera turns and travels and the wind blows. When the camera leaps more than 400 m or the clouds become others (`seed`, a jump in `coverage` or `density`), the old picture is dropped at once. The new one looks settled after about five frames and has all its detail after some thirty.
- **From where.** As it is here it draws clouds over the horizon only: seen from among the clouds or from above them there are none. For that see below.
- **Wind.** `windAngleDeg` is where the wind comes from, up there: degrees from +x towards +z. When it turns, the clouds go on from where they are and lean after it slowly, so the sky then depends on how it got there; under a steady wind a time is always the same sky. The wind of the first frame gives the high ice its grain. (The light kind below is told where it blows to.)

## Among the clouds, and over them

For a flight, a mountain or a camera on a drone: `anywhere: true`. The clouds then stand in the scene, before, round and behind what you have drawn, and look right from the ground, from inside and from above. (With the domes only.)

```js
import * as THREE from "three/webgpu";
import { mix, normalWorld, pass, positionWorld, uniform, vec3 } from "three/tsl";
import { computeSunDirection, createVolumetricSky } from "webgpu-clouds";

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

const sky = createVolumetricSky({ anywhere: true });
scene.add(sky.mesh); // what is behind the clouds: the air, the sun and the land under them

// A peak that stands in the clouds.
const sun = computeSunDirection(25, 140), towards = uniform(new THREE.Vector3(...sun));
const rock = new THREE.MeshBasicNodeMaterial();
const lit = sky.transmission(positionWorld).mul(normalWorld.dot(towards).max(0)).mul(2.4).add(vec3(0.3, 0.38, 0.5));
rock.colorNode = mix(vec3(0.17, 0.16, 0.15), vec3(0.8, 0.83, 0.88), positionWorld.y.smoothstep(2200, 2900)).mul(lit);
const peak = new THREE.Mesh(new THREE.ConeGeometry(4200, 4000, 7), rock);
peak.position.set(1500, 2000, -9000);
scene.add(peak);

const frame = pass(scene, camera);
const pipeline = new THREE.RenderPipeline(renderer);
pipeline.outputNode = sky.over(frame.getTextureNode("output"), frame.getTextureNode("depth"));

renderer.setAnimationLoop((ms) => {
  camera.position.z = -ms * 0.08;
  sky.update(renderer, camera, { time: ms / 1000, sun, coverage: 0.7 });
  pipeline.render();
});
```

- **Heights** are metres over the sea: the clouds' bases lie at 1800 m, their highest tops at 4500 m and the thin ice at 9200 m. `eye` in `frame` moves the whole sky under your scene, if its ground lies elsewhere. Clouds are drawn up to 120 km from the eye, thinning out from 60 km, so the highest one should look from is some 12 km.
- **Under the horizon** `sky.mesh` has a plain at sea level in the colour `land`, with the clouds' shadow on it. It comes in between 300 and 1500 m of height: nearer the ground, draw land of your own.
- **`over(color, depth, { camera })`** goes first in your chain of effects, before bloom and tone mapping. It finds the camera of a `pass()` by itself; it has to be a perspective one. Depth may be the usual, reversed or logarithmic, with one or four samples a dot. What glass or water you have drawn without depth, the clouds behind it are drawn over.
- **Several cameras**, as for a split screen: call `over` once for each. Each gathers a picture of its own and costs as much as the first. `dispose()` of one that you no longer show. `update` is still called once a frame, with the main camera: the air's colour is made for its height and the clouds' shadow for some 20 km round it, so the others should be near it, above all in height. In a headset the scene stays as it is, without clouds.
- **Far things** need a haze of their own, or they look nearer than the clouds beside them. `sky.air(direction)` is its colour: `mix(lit, sky.air(direction), float(1).sub(distance.mul(-0.00002).exp()))`. (`sky.color(direction)` has the clouds in it, for what mirrors them.)
- **Cost.** 1.4 to 3.2 ms of the graphics card a frame for each camera, at 1920 × 1080 on an Apple M3 Max: most inside a cloud or right under one. Just at the base of a closed deck, in a band some 60 m high, it goes up to 5 ms. From the ground that is a quarter to a third more than the usual sky.

`pnpm lab:clouds` has a range of mountains to fly through at <http://localhost:5179/lab/flight.html>.

## A light one, for a game

`createCloudLayer` draws no picture. It keeps the clouds of every direction round one place, a sixteenth of them new each frame, and you ask it in a shader:

```js
import * as THREE from "three/webgpu";
import { color, mix, positionLocal, normalize, vec3 } from "three/tsl";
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

const clouds = createCloudLayer({ device: renderer.backend.device, origin: [0, 2, 0], form: "domes" });
const sun = new THREE.Vector3(0.6, 0.5, 0.4).normalize(); // towards the sun
const wind = new THREE.Vector3(1, 0, 8); // where it blows to (x, z), then metres a second

const way = normalize(positionLocal);
const cloud = clouds.sample(way);
const blue = mix(color("#c3d6e4"), color("#3f78b8"), way.y.max(0).pow(0.6));
const lit = mix(color("#8595ab"), vec3(1.25, 1.2, 1.1), cloud.g);
const dome = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
dome.colorNode = mix(blue, lit, cloud.r);
scene.add(new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), dome));

renderer.setAnimationLoop((ms) => {
  clouds.update(ms / 1000, sun, wind, 0.35); // the last: how cloudy it is, 0 to 1
  renderer.render(scene, camera);
});
```

- **Place.** Metres, with x east, y up and z south. Put `origin` near the middle of where your cameras are, at their usual height.
- **`sample(direction)`**, for a unit direction: how solid the cloud is (`r`), how much sun reaches it (`g`), how high in the layer it is (`b`) and one over its distance, scaled (`a`).
- **Their shadow**: `transmission(worldXZ)` is the share of sunlight that reaches a place on the ground, over a square of `extent` metres (default 3072) that fades to full light at its edge. `setTerrain((x, z) => y)` gives it your ground's height; without that it takes sea level.
- **Clouds where you want them**: each of `billows` is `[x offset, height, z offset, radius across, radius up]`, at a height of 1800 to 4750 m and up to 18 km away. `clearing` keeps other clouds away from the middle in fair weather. `weatherDirection(direction)` holds painted detail fast to the moving cloud.
- **`form`** is `"towers"` where you do not say. `compact` keeps a smaller picture of the sky (1536 × 384 instead of 2560 × 640).

[webgpu-stage](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/stage) offers the same function, and an atmosphere that takes it in.

## Weathers, storms, rain and lightning

With `form: "domes"` (the default), a sky can carry a weather that names low clouds, thin sheets over them, thunderclouds, rain and lightning, and moves smoothly from one to another:

```js
import { createVolumetricSky, createWeather, thunderAfter } from "webgpu-clouds";

const weather = createWeather("fair");
const sky = createVolumetricSky();
scene.add(sky.mesh);

// Go over into a thunderstorm across five minutes of the sky's time.
weather.to("storm", { over: 300 });

renderer.setAnimationLoop((ms) => {
  sky.update(renderer, camera, {
    time: ms / 1000,
    sun,
    weather,
    flashes: 1,
    onFlash: (flash) => {
      // Schedule your own thunder sound using speed of sound (343 m/s).
      const delayS = thunderAfter(flash, camera.position.toArray());
      void delayS;
    },
  });
  renderer.render(scene, camera);
});
```

- **Named weathers (`WEATHERS`).** `clear`, `fair`, `broken`, `overcast`, `rain`, `flocks`, `veiled`, `towers` and `storm`. Hours of the day (dawn, dusk, night) are never weathers: keep them in `air` and `sun`, and each weather has its morning and its night. `SKIES` groups the preset air/weather pairings by name.
- **Changes (`createWeather`).** `weather.to(next, { over, from, around })` goes from whatever sky is there at that moment, even half-way through another change, without a leap or kink. `over` defaults to 300 s (`0` is a cut). Asking for a partial object merges over `like` (or over the current weather), e.g. `{ like: "rain", coverage: 0.9 }`. The log is pure: `weather.at(time)` gives the same numbers in any order, forwards or back.
- **Cloud kinds and sheets.** Set `kind` from `CLOUDS` (`heaps`, `tall`, `rolls`, `deck`, `sheet`, `rain`), `middle` for altocumulus/altostratus sheets and `ice` for high cirrus fibres or a veiled halo, or pass `storms` directly (up to 4 thunderclouds, each with `{ x, z, size, grown, shape }`).
- **Rain curtains.** Heavy rain and storm shafts are drawn as a last pass after temporal history so they never smear. In the usual sky they sit behind the scene's geometry; with `anywhere: true` they are occluded per sample by scene depth. Ask how hard it rains (0 to 1) in a material with `sky.rain(position)`, or on the CPU with `weather.rainAt(x, z, time, y)` or `rainAt(x, z, state, y)`.
- **Lightning.** Drawn as a last pass after temporal history: textured glow inside the storm cell, plus a forked cloud-to-ground bolt on about a quarter of flashes. `flashes` scales brightness and rate from `0` (off) to `1` (default). `onFlash` fires when a deterministic flash starts during normal playback (silent on pause, rewind, or jumps over 1 s) and never drops events when the visual limiter suppresses a flash; `thunderAfter(flash, ear)` returns seconds until thunder arrives. The library makes no sound.
- **Flashing safety.** By default, the library's own flashes stay at least 1 s apart and never exceed 3 in any real second, use a single smooth envelope without multi-stroke flicker, and stay localized to the storm cell (rather than flashing the full screen). This does not constitute a whole-page WCAG conformance claim: scenes that add their own full-screen lights or bloom should bound them separately.

### Time per sky

Measured at 1920 × 1080 on an Apple M3 Max (milliseconds per frame, lower quartile of 32 interleaved rounds in `ab.mjs`):

| Sky | Clouds | Gathering | Total |
| --- | ---: | ---: | ---: |
| Fair, from the side | 0.71 ms | 0.23 ms | 0.94 ms |
| Fair, low sun | 0.95 ms | 0.22 ms | 1.17 ms |
| Fair, last light | 0.74 ms | 0.21 ms | 0.95 ms |
| Fair, looking up | 1.37 ms | 0.28 ms | 1.65 ms |
| Fair, among (`anywhere`) | 1.18 ms | 0.66 ms | 1.84 ms |
| Fair, above (`anywhere`) | 1.19 ms | 0.56 ms | 1.75 ms |
| Flocks (altocumulus) | 0.86 ms | 0.26 ms | 1.12 ms |
| Towers (cumulus congestus) | 1.46 ms | 0.23 ms | 1.69 ms |
| Deck (closed stratocumulus) | 1.46 ms | 0.23 ms | 1.69 ms |
| Rolls (broken stratocumulus) | 1.63 ms | 0.24 ms | 1.87 ms |
| Sheet (stratus) | 1.68 ms | 0.24 ms | 1.92 ms |
| Rain (nimbostratus + curtains) | 2.07 ms | 0.41 ms | 2.48 ms |
| Storm (cumulonimbus + anvil + rain) | 2.00 ms | 0.28 ms | 2.28 ms |
| Under a storm | 1.58 ms | 0.53 ms | 2.11 ms |
| Storm from above (`anywhere`) | 1.43 ms | 0.59 ms | 2.02 ms |

## How cloudy

`coverage` and `cover` are settings, not shares of the sky. With `"domes"`, 0.2 gives a few small clouds, 0.5 covers a fifth of the sky, 0.7 half of it, and from 0.8 on it is closed.

## More

- `dispose()` on either gives back all it holds on the graphics card.
- The shaders' own text is in `webgpu-clouds/shaders`, for one who builds a renderer of their own. The names stay as long as the version's second number does. What the shaders say may change in any version.
- [CONTRIBUTING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/CONTRIBUTING.md) says how to set the repository up. Then `pnpm lab:clouds` opens the lab at <http://localhost:5179/lab/>, with both kinds and both forms side by side in one panel.

## Licence

MIT (`LICENSE`).
