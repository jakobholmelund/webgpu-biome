# webgpu-stage

What a [three.js](https://threejs.org) scene on WebGPU needs round its things: starting the renderer, a sky with volumetric clouds, sun shadows, and the finished picture (occlusion, bloom, sun shafts, colour). [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) stands on it, and it works alone.

![White and grey clouds in a blue sky](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/clouds.jpg)

## Install

```bash
pnpm add webgpu-stage three@^0.187.0
```

With Vite, tell the dev server to leave the package beside its files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-stage", "webgpu-clouds"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only, with three.js r187. There is no WebGL fallback.

## A sky with clouds

A whole page's script. It is the picture above.

```ts
import * as THREE from "three/webgpu";
import { color, mix, normalize, positionLocal, vec4 } from "three/tsl";
import { bootWebGpu, createCloudLayer, createSkyDomeMesh } from "webgpu-stage";

const canvas = document.createElement("canvas");
canvas.style.display = "block";
document.body.style.margin = "0";
document.body.append(canvas);
const { renderer, device } = await bootWebGpu(canvas, { alpha: false }); // throws where there is no WebGPU

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 4000);
camera.position.set(0, 1.7, 0);
camera.lookAt(0, 9, -20);

const clouds = createCloudLayer({ device, origin: [0, 1.7, 0] });
const sun = new THREE.Vector3(0.6, 0.45, -0.4).normalize(); // towards the sun
const wind = new THREE.Vector3(1, 0, 8); // where it blows to (x, z), then metres a second

// In every direction: the blue of the sky, and over it as much cloud as there is, light where the sun reaches it.
const way = normalize(positionLocal);
const cloud = clouds.sample(way); // r: how much, g: how much sun, b: how high in the layer
const blue = mix(color("#c3d6e4"), color("#3f78b8"), way.y.max(0).pow(0.6));
const lit = mix(color("#7f8fa3"), color("#fffaf0"), cloud.g);
scene.add(createSkyDomeMesh(vec4(mix(blue, lit, cloud.r), 1), { radius: 3000, widthSegments: 48, heightSegments: 24 }));

renderer.setAnimationLoop((ms) => {
  clouds.update(ms / 1000, sun, wind, 0.25); // the last: how much of the sky is covered, 0 to 1
  renderer.render(scene, camera);
});
```

`bootWebGpu` asks the graphics card for what the libraries use (without the WebGPU feature `indirect-first-instance`, some plants and rocks of the other libraries are not drawn), sets three.js' reversed depth, and builds shaders in the background instead of stopping the page. `dispose()` in its result takes the renderer and the device down.

## What is in it

| Part | What it gives |
| --- | --- |
| Start | `bootWebGpu`, `buildWebGpuDeviceDescriptor` for a device of your own, `pipelinesOf(renderer)` to wait for shaders |
| Sky and air | `createTslAtmosphere` (sky, haze over distance, drifting cloud shadows), `createSkyDomeMesh` |
| Clouds | `createCloudLayer`, described below |
| Sun shadow | `SunShadowPass`: one shadow map near the camera, that does not shimmer as it moves |
| Finished picture | `createWebGpuPipeline`: ambient occlusion, contact shadows, bloom, sun shafts, depth of field, colour |
| Textures | made by rule: noise, clouds, ridges, paper grain |

All of it is listed in [src/index.ts](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/stage/src/index.ts).

## The volumetric clouds

`createCloudLayer({ device, origin, extent, offset, billows, clearing, compact, form })` is the light kind of [webgpu-clouds](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/clouds), which comes with this package. It works on the renderer's own WebGPU device. Only `device` and `origin` are required. You can also give these options as `clouds` to `createTslAtmosphere`: then `atmosphere.clouds` holds the layer, and the atmosphere disposes of it. Otherwise call `clouds.dispose()` yourself.

- **Place.** Metres, with x east, y up and z south. Put `origin` near the middle of where your cameras are, at their usual height. The clouds are meant to be seen from below, not far from there.
- **Each frame**, before you draw: `clouds.update(seconds, sun, wind, cover)`. `sun` is a unit vector towards the sun. `wind` holds its direction in x and y (east and south) and its speed in metres a second in z. `cover` goes from 0 to 1.
- **In a shader (TSL)**: `clouds.sample(direction)`, for a unit direction, gives how solid the cloud is (`r`), how much sun reaches it (`g`), how high in the layer it is (`b`) and one over its distance, scaled (`a`). The colours are yours.
- **Their shadow**: `clouds.transmission(worldXZ)` is the share of sunlight that reaches a place on the ground, over a square of `extent` metres that fades to full light at its edge. `clouds.setTerrain((x, z) => y)` gives it your ground's height; without that it takes sea level.
- **Clouds where you want them**: each of `billows` is `[x offset, height, z offset, radius across, radius up]`, at a height of 1800 to 4750 m and up to 18 km away. `clearing` keeps other clouds away from the middle in fair weather. `clouds.weatherDirection(direction)` holds painted detail fast to the moving cloud.
- **`form`**: `"towers"` (default), tall banks that change quickly, or `"domes"`, fair-weather clouds with a flat base and a round top, which cost less.
- **Cost.** The first frame works out every direction; after that each frame renews a sixteenth of them, and the shadow every fourth frame. `compact` keeps a smaller picture of the sky (1536 × 384 instead of 2560 × 640).

## Licence

MIT (`LICENSE`).
