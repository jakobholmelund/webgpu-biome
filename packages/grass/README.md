# Grass

Grass for three.js on WebGPU, written in TSL. Every leaf near the camera is geometry, placed by a compute pass on your terrain from a map of what grows where. It runs from close-mown lawn to flowering meadow and dune grass 80 cm tall, and it bends in the wind and under what lies in it.

![A mown path through a flowering meadow, drawn by the code below](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/packages/grass/docs/images/readme-grass.webp)

It imports only `three`. The picture is what the first sample below draws.

## Install

```bash
pnpm add webgpu-grass three@^0.187.0
pnpm add -D @types/three@^0.187.0   # for TypeScript
```

`three` is a peer dependency, r187.

With Vite, tell the dev server to leave the package beside its files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-grass"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only. There is no WebGL fallback.

## Your first grass

A mown path through a hay meadow on rolling ground. This is a whole page's script. [examples/grass-patch](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/grass-patch) is a project you can run.

```ts
import * as THREE from "three/webgpu";
import { color, mix, normalWorld, positionWorld, positionWorldDirection } from "three/tsl";
import { GRASSES, createGrass, heightAt, heightGrid, speciesMap } from "webgpu-grass";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.backgroundNode = mix(color("#d3e2ee"), color("#5b93cf"), positionWorldDirection.y.max(0).pow(0.6));
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 500);

// Your ground: 80 m square, a height every half metre, and a species number at the same places.
const side = 161, cell = 0.5, x0 = -40, z0 = -40;
const heights = new Float32Array(side * side);
const ids = new Uint8Array(side * side);
const species = [GRASSES.hayMeadow, GRASSES.kikuyuRough];
for (let j = 0; j < side; j++) {
  for (let i = 0; i < side; i++) {
    const x = x0 + i * cell, z = z0 + j * cell;
    heights[j * side + i] = 1.2 * Math.sin(x * 0.07) * Math.cos(z * 0.09);
    ids[j * side + i] = Math.abs(x - 3 * Math.sin(z * 0.12)) < 1.4 ? 1 : 0; // a mown path through a meadow
  }
}
const terrain = { heights, nx: side, nz: side, x0, z0, cell };

const grass = createGrass({
  height: heightGrid(terrain),
  map: speciesMap({ ids, nx: side, nz: side, x0, z0, cell }),
  species,
  livingFields: true,
});
const { sun, sunTint, shadeTint, wind } = grass.environment;
sun.set(-0.5, 0.55, 0.5).normalize(); // points at the sun
sunTint.set(1.3, 1.18, 0.95); // the light where the sun reaches
shadeTint.set(0.5, 0.6, 0.76); // and where only the sky does
wind.set(1, 0, 4); // heading (x, z), then metres a second
scene.add(grass.object);

// The ground mesh is yours too. It takes the grass's colour and light, so the two meet without a seam.
const plane = new THREE.PlaneGeometry(80, 80, side - 1, side - 1).rotateX(-Math.PI / 2);
const at = plane.attributes.position;
for (let k = 0; k < at.count; k++) at.setY(k, heightAt(terrain, at.getX(k), at.getZ(k)));
plane.computeVertexNormals();
const soil = new THREE.MeshBasicNodeMaterial();
soil.colorNode = grass.groundColor(positionWorld.xz).mul(grass.light(normalWorld));
scene.add(new THREE.Mesh(plane, soil));

await Promise.all([grass.prepare(renderer), ...species.map((_, row) => grass.bakeGround(renderer, row))]);

renderer.setAnimationLoop((ms) => {
  const z = 14 * Math.cos(ms / 20000);
  const x = 3 * Math.sin(z * 0.12);
  camera.position.set(x, heightAt(terrain, x, z) + 1.5, z);
  camera.lookAt(3 * Math.sin((z - 8) * 0.12), heightAt(terrain, x, z - 8) + 0.6, z - 8);
  camera.updateMatrixWorld();
  grass.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
```

- **You own the ground.** The grass draws leaves. The mesh under them is yours, and `groundColor` and `light` make it match.
- **`livingFields: true` is the fuller drawing**: folded leaves close to, growth in patches, and seed heads. Left out, you get a plainer drawing.
- **Light is yours to set.** three.js lights and shadow maps do nothing to the grass. It takes its light from `grass.environment`.
- **When you change the map**, call `grass.mapChanged()`. When you are done, call `grass.dispose()`.

`grass.update` takes a point to look at as its fourth argument. Give it when the camera is low or looks down from high up, so the fine leaves land where you look.

## Species

`GRASSES` holds these rows by name. Pass up to 16 as `species`. The map's numbers are places in that list, and `NO_GRASS` means bare ground.

| Row | Grass | Height | Leaf width (mm) | Flowers |
| --- | --- | --- | --- | --- |
| `bentGreen` | Creeping bent, green | 3.2 mm | 0.9 | none |
| `bentCollar` | Creeping bent, collar | 8 mm | 1.1 | none |
| `ryeFairway` | Perennial rye, fairway | 11 mm | 1.8 | none |
| `ryeFirstCut` | Perennial rye, first cut | 32 mm | 2 | none |
| `rough` | Rye and bluegrass, rough | 64 mm | 2.4 | none |
| `redFescueRough` | Red fescue, deep rough | 12.5 cm | 0.6 | catsear, birdsfoot, oxeye, buttercup |
| `fescueInSeed` | Fescue in seed | 30 cm | 0.6 | catsear, oxeye, harebell, yarrow |
| `hayMeadow` | Hay meadow | 60 cm | 5 | buttercup, redClover, oxeye, knapweed |
| `bermudaFairway` | Bermuda, fairway | 11 mm | 1.3 | none |
| `bluegrassLawn` | Kentucky bluegrass, lawn | 60 mm | 2.4 | daisy, clover, speedwell |
| `poaGreen` | Annual meadow-grass, green | 3.2 mm | 1.3 | none |
| `kikuyuFairway` | Kikuyu, fairway | 13 mm | 3.3 | kikuyu |
| `kikuyuRough` | Kikuyu, rough | 50 mm | 3.8 | kikuyu, dandelion |
| `fescueGreen` | Fine fescue, green | 4.5 mm | 0.6 | none |
| `fescueFairway` | Fine fescue, fairway | 10 mm | 0.6 | none |
| `marram` | Marram | 80 cm | 3 | marram, harebell, birdsfoot |
| `sheepsFescue` | Sheep's fescue | 18 cm | 0.45 | none |
| `commonBent` | Common bent | 20 cm | 1.8 | none |
| `yorkshireFog` | Yorkshire fog | 35 cm | 5 | none |
| `sweetVernal` | Sweet vernal grass | 25 cm | 3.5 | none |
| `wavyHairGrass` | Wavy hair-grass | 18 cm | 0.45 | none |
| `creepingBent` | Creeping bent | 20 cm | 2.5 | none |
| `saltmarshRush` | Saltmarsh rush | 40 cm | 1.4 | none |
| `tuftedHairGrass` | Tufted hair-grass | 62 cm | 4.2 | none |
| `purpleMoorGrass` | Purple moor-grass | 48 cm | 3.8 | none |
| `cottonGrass` | Cotton-grass | 36 cm | 2.2 | none |
| `pendulousSedge` | Pendulous sedge | 68 cm | 7.5 | none |
| `crestedDogsTail` | Crested dog's-tail | 28 cm | 2.4 | none |
| `lymeGrass` | Lyme-grass | 74 cm | 6.2 | none |
| `softRush` | Soft rush | 75 cm | 3.4 | none |

"Green", "fairway", "collar" and "rough" are turf keepers' names for heights of cut, from 3 mm up. A species is plain data, so you can copy a row and change it:

```ts
import { GRASSES, cloneSpecies } from "webgpu-grass";

const [paleMeadow] = cloneSpecies([GRASSES.hayMeadow]);
paleMeadow.name = "Pale meadow";
paleMeadow.height = 0.4; // metres
export const species = [paleMeadow, GRASSES.kikuyuRough];
```

`mixedMap` grows several species in one stand. [SPECIES.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/SPECIES.md) covers mixes, flowers and the sources of the numbers.

## Main options

Given to `createGrass`:

| Option | What it does |
| --- | --- |
| `height` | Your terrain's height, from `heightGrid`. Required. |
| `map` | Which species grows where, from `speciesMap`, or `fieldMap` for exact outlines. Required. |
| `species` | The rows, up to 16. Required. |
| `livingFields` | `true`, or an object that switches on single parts. See [DRAWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/DRAWING.md). |
| `world` | Your scene's hooks in TSL: `sun`, `sky`, `tint`, `wear`, `air`, `windShelter` and more. |
| `mow` | Mowing stripes, from `mowStripes`. Shown when `grass.look.mown` is on. |
| `transitions`, `distance` | How far each way of drawing reaches. |

The grass fetches nothing by itself. One option can use a file that comes with the package (1.3 MB): with `livingFields: { livingRough: true }`, mown grass of 4 to 10 cm gets a finer ground between its blades once you call `await grass.loadRoughMaterial()`. Without that option the call does nothing. [DRAWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/DRAWING.md#living-rough) says more.

What you can change while it runs:

| Setting | What it does |
| --- | --- |
| `grass.environment` | `sun`, `sunTint`, `shadeTint`, and `wind` as heading (x, z) and metres a second |
| `grass.look.amount` | How much of the grass is drawn, 0.05 to 1. Those left are broader, so the field keeps its cover. |
| `grass.look.leafShadows` | Whether near leaves shade each other |
| `grass.look.blooms` | Whether flowers are drawn |
| `grass.look.wet`, `grass.look.drought` | Dew or rain, and dry ground, 0 to 1 |
| `grass.setThings`, `grass.setTrail` | Up to four round things lying in the grass, and the track something leaves |

Leaves thin into tufts that reach 48 m, and sparser blades carry on to 84 m. Beyond that the ground's own colour carries the field, so give your ground mesh `groundColor`.

## What it costs

On an Apple M-series laptop at 2,048 x 1,536, a frame of grass and ground took 7 to 13 ms over five fixed views: under 1 ms of compute, about 2 ms of ground, the rest leaves. This was measured without `livingFields`. No other graphics card has been measured. [LIMITS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/LIMITS.md#timings) has a few more timings, `livingFields` among them, and how they were taken.

The view matters most: an eye close to tall grass costs far more than one standing over it. For a weaker graphics card, start from the lighter preset. It draws half the plants and no leaf shadows:

```ts
import { GRASS_PRESETS, type Grass, applyPreset } from "webgpu-grass";

export const drawLess = (grass: Grass) => applyPreset(grass, GRASS_PRESETS.phone);
```

It is named `phone`, but it has not been measured on one.

## With trees

![Beeches and Scots pines over a mown path in a meadow, drawn by the code below](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/packages/grass/docs/images/readme-trees-and-grass.webp)

[webgpu-trees](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/trees) and the grass share one terrain, one sun and one wind. The trees' shade falls on the grass through `world.sun`. With Vite, add it to the list in `vite.config.js`: `exclude: ["webgpu-grass", "webgpu-trees"]`.

```ts
import * as THREE from "three/webgpu";
import { color, mix, normalWorld, positionWorld, positionWorldDirection, uniform } from "three/tsl";
import { GRASSES, createGrass, heightAt, heightGrid, speciesMap } from "webgpu-grass";
import { ALL_SPECIES, createTreesAsync } from "webgpu-trees";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.backgroundNode = mix(color("#d3e2ee"), color("#5b93cf"), positionWorldDirection.y.max(0).pow(0.6));
scene.fog = new THREE.Fog("#d3e2ee", 50, 220);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 1000);

// One terrain, 120 m square, a post every half metre: a soft roll with a mown path through a meadow.
const side = 241, cell = 0.5, x0 = -60, z0 = -60;
const heights = new Float32Array(side * side);
const ids = new Uint8Array(side * side);
const pathX = (z: number) => 4 * Math.sin(z * 0.08);
for (let j = 0; j < side; j++) {
  for (let i = 0; i < side; i++) {
    const x = x0 + i * cell, z = z0 + j * cell;
    heights[j * side + i] = Math.sin(x * 0.06) * Math.cos(z * 0.07);
    ids[j * side + i] = Math.abs(x - pathX(z)) < 1.3 ? 1 : 0;
  }
}
const terrain = { heights, nx: side, nz: side, x0, z0, cell };
const groundAt = (x: number, z: number) => heightAt(terrain, x, z);

const named = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const trees = await createTreesAsync({
  species: [named("Beech"), named("Scots pine")],
  trees: [
    { x: -11, z: -6, species: 0, height: 17 },
    { x: 13, z: -14, species: 0, height: 19 },
    { x: 7, z: 1, species: 1, height: 14 },
    { x: -5, z: -24, species: 1, height: 15 },
    { x: 9, z: -34, species: 1, height: 16 },
  ].map((t) => ({ ...t, y: groundAt(t.x, t.z) })),
  look: "real",
  growthModel: "cambium",
});

const grass = createGrass({
  height: heightGrid(terrain),
  map: speciesMap({ ids, nx: side, nz: side, x0, z0, cell }),
  species: [GRASSES.hayMeadow, GRASSES.kikuyuRough],
  livingFields: true,
  world: { sun: (xz) => trees.sunAt(xz) }, // the trees' shade falls on the grass
});
scene.add(trees.object, grass.object);

// One sun, one light and one wind for both.
for (const { sun, sunTint, shadeTint, wind } of [trees.environment, grass.environment]) {
  sun.set(-0.5, 0.55, 0.5).normalize();
  sunTint.set(1.3, 1.18, 0.95);
  shadeTint.set(0.5, 0.6, 0.76);
  wind.set(1, 0, 3);
}
trees.environment.day = 172; // midsummer
trees.bakeShade({ x0, z0, width: 120, depth: 120, cell: 0.25 }); // again whenever the sun moves

// Your ground: the grass's own colour, in the same shade.
const plane = new THREE.PlaneGeometry(120, 120, side - 1, side - 1).rotateX(-Math.PI / 2);
const posts = plane.attributes.position;
for (let k = 0; k < posts.count; k++) posts.setY(k, groundAt(posts.getX(k), posts.getZ(k)));
plane.computeVertexNormals();
const soil = new THREE.MeshBasicNodeMaterial();
const xz = positionWorld.xz;
soil.colorNode = grass.groundColor(xz).mul(mix(uniform(grass.environment.shadeTint), grass.light(normalWorld), trees.sunAt(xz)));
scene.add(new THREE.Mesh(plane, soil));

await Promise.all([trees.ready, grass.prepare(renderer), grass.bakeGround(renderer, 0), grass.bakeGround(renderer, 1)]);
renderer.setAnimationLoop((ms) => {
  const z = 26 - 14 * (0.5 - 0.5 * Math.cos(ms / 15000));
  camera.position.set(pathX(z), groundAt(pathX(z), z) + 1.7, z);
  camera.lookAt(1, 4, -10);
  camera.updateMatrixWorld();
  trees.update(renderer, camera, ms / 1000);
  grass.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
```

- **Rocks and undergrowth**: [webgpu-rocks](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/rocks) and [webgpu-flora](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/flora) are used the same way. [examples/woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) puts all four together.
- **A whole landscape**: [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) places grass, trees, rocks and flora for you from a recipe.

## More

| Document | What is in it |
| --- | --- |
| [DRAWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/DRAWING.md) | Living Fields and the other drawing options, distance, light and wind |
| [SPECIES.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/SPECIES.md) | Heights of cut, more grasses, mixes, flowers, sources |
| [HOST.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/HOST.md) | Shade, haze and ground from your scene, things in the grass, moving to other ground |
| [LIMITS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/LIMITS.md) | What it does not do, and timings |
| [LAB.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/docs/LAB.md) | The lab: `pnpm lab:grass` in the workspace, then http://localhost:5174/lab/ |

The workspace's `.mcp.json` also lists an MCP server, `webgpu-grass`, that lets an assistant work with the open lab.

## Licence

The code is MIT ([LICENSE](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/LICENSE)). The grass is drawn from numbers and carries no pictures but one: `src/rough.bin`, the ground texture that `loadRoughMaterial()` fetches. It is made from two overhead pictures of the project owner's own, and is MIT like the code.
