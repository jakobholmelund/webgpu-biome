# webgpu-clouds

Volumetric clouds for [three.js](https://threejs.org) on WebGPU, and the sky they stand in. They drift and change shape, the sun lights them from where it stands, and they throw their shadow on your land.

![Fair-weather clouds with flat bases and round tops over a plain, mirrored in a lake](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/sky.jpg)

There are two kinds:

| | `createVolumetricSky` | `createCloudLayer` |
| --- | --- | --- |
| For | a sky one looks at | a game that has other things to draw |
| Gives | the whole sky: air, sun, clouds and thin cloud high up, in physical light | the clouds alone, as numbers for a shader of yours: how much cloud, how much sun on it, how high, how far |
| Colours | worked out from the air and the sun | yours: realistic, painted, whatever the game is |
| Seen from | below the clouds, anywhere: the sky goes with the camera | below the clouds, near one place |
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
import { color, normalWorld, positionWorld, uniform } from "three/tsl";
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

// Land that the clouds' shadows pass over.
const sun = computeSunDirection(35, 140); // degrees up, then round from +z towards +x
const land = new THREE.MeshBasicNodeMaterial();
const direct = sky.transmission(positionWorld).mul(normalWorld.dot(uniform(new THREE.Vector3(...sun))).max(0));
land.colorNode = color("#4c5f2a").mul(direct.mul(2.4).add(0.5));
scene.add(new THREE.Mesh(new THREE.CircleGeometry(20000, 64).rotateX(-Math.PI / 2), land));

renderer.setAnimationLoop((ms) => {
  sky.update(renderer, camera, { time: ms / 1000, sun, coverage: 0.4 });
  renderer.render(scene, camera);
});
```

- **The picture.** `sky.mesh` fills the screen behind everything else, in linear light, for a scene with a sun of strength 3 or so and tone mapping of its own.
- **Each frame**: `update(renderer, camera, frame)`, before you draw. Only `time` is required. `coverage` is how cloudy it is, `density` how thick the clouds are, and `air` what the air is like: start from `CLEAR_DAY`, and go from one air to another with `mixSkyAir(a, b, t)`.
- **On your things**: `sky.transmission(position)` is how much sun comes through the clouds to a place, up to 22 km from the camera. `sky.color(direction)` is the sky's colour that way, for water and fog. It knows the clouds only where the eye sees them just now, and gives open sky elsewhere.
- **The domes' light.** With `form: "domes"` sun, sky and land each light the clouds. `land` is the colour of the ground round about: give it snow or red sand and it shows on their undersides. `cloudLight` is how much of the sun they get: 1 is the share the blue behind them is drawn with, less of it gives them more form, more makes them glare.
- **Speed.** `steps` (28 to 128, default 64) is how finely a ray is followed. `pictureHeight` in `frame` draws the sky with fewer dots than the canvas: clouds are soft, and few will see it.
- **For a moving camera.** A quarter of the picture is drawn anew each frame, and what is gathered goes with the clouds as the camera turns and travels and the wind blows. When the camera leaps more than 400 m or the clouds become others (`seed`, a jump in `coverage` or `density`), the old picture is dropped at once. The new one looks settled after about five frames and has all its detail after some thirty.
- **What it cannot do.** It draws clouds over the horizon only. Seen from among the clouds or from above them there are none, so it is no sky for a flight up there.
- **Wind.** `windAngleDeg` is where the wind comes from, up there: degrees from +x towards +z. When it turns, the clouds go on from where they are and lean after it slowly, so the sky then depends on how it got there; under a steady wind a time is always the same sky. The wind of the first frame gives the high ice its grain. (The light kind below is told where it blows to.)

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

## How cloudy

`coverage` and `cover` are settings, not shares of the sky. With `"domes"`, 0.2 gives a few small clouds, 0.5 covers a fifth of the sky, 0.7 half of it, and from 0.8 on it is closed.

## More

- `dispose()` on either gives back all it holds on the graphics card.
- The shaders' own text is in `webgpu-clouds/shaders`, for one who builds a renderer of their own. The names stay as long as the version's second number does. What the shaders say may change in any version.
- [CONTRIBUTING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/CONTRIBUTING.md) says how to set the repository up. Then `pnpm lab:clouds` opens the lab at <http://localhost:5179/lab/>, with both kinds and both forms side by side in one panel.

## Licence

MIT (`LICENSE`).
