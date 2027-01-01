# Biome Graphics

Realistic nature for [three.js](https://threejs.org) on WebGPU: trees, grass, plants, rocks and the ground they stand on, as libraries for your own page or game.

[![A pond in a small wood in the morning: willows, a meadow in flower, clouds mirrored in the water](docs/pictures/pond.jpg)](https://biome.graphics)

**See it first: [biome.graphics](https://biome.graphics)** has four places to walk in, a **Make your own place** builder with live weather, light shafts, and a 24-hour sky, a live [/clouds](https://biome.graphics/clouds) showcase, a studio that hands out trees, plants and rocks as files, and a ground maker. Everything in the picture above is drawn live in the browser.

- **59 kinds of tree**, grown to the height and width you give them, with bark, leaves, seasons, wind and tile-active far foliage (`farMode: "leaves"`).
- **134 plants**, from moss, fungi and ferns to meadow wildflowers, alpine cushions, cacti and rainforest bamboo, each through its own year. **52 kinds of grass** with persistent far-meadow streaks and walker trails.
- **Rocks, cliffs and dead wood**: 14 kinds of rock made by rule, and **58** finely modelled stones, modular cliff walls, hero rock formations and dead wood.
- **Volumetric clouds and 24-hour sky** (`webgpu-clouds`): nine named weathers, smooth transitions, dusk, moon, starfield, crepuscular light shafts and sky reflections.
- **46 grounds** (woodland floors, paths, sand, snow and more), built leaf by leaf and stone by stone, and a maker for your own.
- **Files too**: most of it can leave as `.glb` for Blender, Unity, Unreal or Godot.

You need a computer, a browser with WebGPU, and three.js r187 (with TypeScript, `@types/three` as well).

## Your first tree

```bash
pnpm add webgpu-trees three@^0.187.0
```

**With Vite, put this in `vite.config.js`.** Without it the dev server does not find the pictures that the libraries carry with them, and trees stand there without bark. It serves for all of the packages, so you need it once:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora", "webgpu-rocks", "webgpu-stage", "webgpu-clouds", "webgpu-clusters"],
  },
});
```

This is a whole page's script. An oak is grown for you, which takes a moment, and then it moves in the wind.

```ts
import * as THREE from "three/webgpu";
import { color, mix, positionWorld } from "three/tsl";
import { ALL_SPECIES, createTreesAsync } from "webgpu-trees";

const renderer = new THREE.WebGPURenderer({
  antialias: true,
  alpha: false, // or the page shows through thin twigs
  reversedDepthBuffer: true, // or leaves close together flicker
});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b9d0e2");
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 600);
camera.position.set(0, 1.7, 30);
camera.lookAt(0, 7.5, 0);

// One oak, 17 m high. What you leave out, such as the width of its crown, comes from its species.
const trees = await createTreesAsync({
  species: ALL_SPECIES.filter((s) => s.name === "Oak"),
  trees: [{ x: 0, y: 0, z: 0, species: 0, height: 17 }],
  look: "real",
  growthModel: "cambium",
});
trees.environment.day = 172; // day of the year: midsummer
trees.environment.wind.set(1, 0, 3); // where it blows to (x, z), and metres a second
trees.environment.sun.set(0.7, 0.6, 0.5).normalize(); // towards the sun
scene.add(trees.object);

// The ground is yours. The tree tells it how much sun comes through the crown.
trees.bakeShade({ x0: -40, z0: -40, width: 80, depth: 80, cell: 0.25 });
const meadow = new THREE.MeshBasicNodeMaterial();
meadow.colorNode = mix(color("#3c4a26"), color("#80904c"), trees.sunAt(positionWorld.xz));
scene.add(new THREE.Mesh(new THREE.CircleGeometry(300, 64).rotateX(-Math.PI / 2), meadow));

renderer.setAnimationLoop((ms) => {
  trees.update(renderer, camera, ms / 1000); // before each render
  renderer.render(scene, camera);
});
```

![An oak in summer on a plain meadow](docs/pictures/first-tree.jpg)

`ALL_SPECIES` is the list of all 59. To stand many trees on your own terrain, set their shade on your ground and care for the frame time, read on in [webgpu-trees](packages/trees).

## Your first grove

Trees with ferns and foxgloves under them, a mossy boulder, a fallen trunk and a floor of beech leaves.

```bash
pnpm add webgpu-biome webgpu-trees webgpu-flora webgpu-rocks three@^0.187.0
```

```ts
import * as THREE from "three/webgpu";
import { mix, positionWorld, texture, vec3 } from "three/tsl";
import { GROUND_RECIPES, createGroundMaker, groundTextures } from "webgpu-biome";
import { FLORA_SPECIES, createFlora, packFlora } from "webgpu-flora";
import { SCANNED, createScannedRocks, dice, packScannedRocks, scannedGroup } from "webgpu-rocks/scanned";
import { ALL_SPECIES, createTreesAsync } from "webgpu-trees";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true }); // as for the tree
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.4;
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#c4d3d8");
scene.fog = new THREE.Fog("#c4d3d8", 20, 90);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 600);
camera.position.set(0, 1.7, 15);
camera.lookAt(0, 2.6, 0);
const day = 160; // of the year: early June
const sun = new THREE.Vector3(-0.5, 0.8, -0.1).normalize(); // towards the sun
const roll = dice(7); // the same numbers each time, from 0 to 1

// 1. About fifty trees, in rows shaken out of line, with a way left open down the middle. They share a few grown shapes.
const stand = Array.from({ length: 60 }, (_, i) => ({
  x: ((i % 10) - 4.5) * 9 + (roll() - 0.5) * 6,
  y: 0,
  z: 8 - Math.floor(i / 10) * 9 + (roll() - 0.5) * 6,
  species: roll() < 0.6 ? 0 : 1,
  height: 15 + roll() * 6,
  trunkRadius: 0.2 + roll() * 0.12,
})).filter((t) => Math.abs(t.x) > 3.5);
const trees = await createTreesAsync({
  species: ["Beech", "Silver birch"].map((name) => ALL_SPECIES.find((s) => s.name === name)!),
  trees: stand,
  look: "real",
  growthModel: "cambium",
});
trees.environment.day = day;
trees.environment.sun.copy(sun);
trees.bakeShade({ x0: -50, z0: -50, width: 100, depth: 100, cell: 0.25 });

// 2. Ferns, foxgloves and dog's mercury between them, in the trees' shade.
const plants = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.foxglove, FLORA_SPECIES.dogsMercury];
const flora = createFlora({
  species: plants,
  instances: packFlora(Array.from({ length: 900 }, () => {
    const x = (roll() - 0.5) * 40, z = 14 - roll() * 45, kind = roll();
    return { x: x + Math.sign(x) * 1.6, z, species: kind < 0.3 ? 0 : kind < 0.36 ? 1 : 2 };
  }), plants),
  photographed: true, // the finely drawn ferns and foxgloves
  world: { sun: (xz) => trees.sunAt(xz) },
});
flora.environment.day = day;
flora.environment.sun.copy(sun);

// 3. A mossy boulder with smaller stones at its foot, and a fallen trunk.
const kinds = [SCANNED.boulderErratic, SCANNED.stoneRound, SCANNED.cobbles, SCANNED.trunkDown];
const rocks = createScannedRocks({
  assets: kinds,
  instances: packScannedRocks([
    ...scannedGroup({ x: 3.4, z: 6, main: SCANNED.boulderErratic, beside: [SCANNED.stoneRound], crumbs: [SCANNED.cobbles], roll }),
    { x: -4, z: 4, asset: SCANNED.trunkDown, yaw: 0.5 },
  ], kinds),
  world: { sun: (xz) => trees.sunAt(xz) },
});
rocks.environment.sun.copy(sun);

// 4. The floor: a square of beech leaves, laid side by side, with the trees' shade on it.
const maker = createGroundMaker();
const floor = groundTextures(await maker.make(GROUND_RECIPES.beechFloor, { seed: 7 }));
maker.dispose();
const material = new THREE.MeshBasicNodeMaterial();
const shade = mix(vec3(0.26, 0.36, 0.44), vec3(0.74, 0.84, 0.84), trees.sunAt(positionWorld.xz));
material.colorNode = texture(floor.color, positionWorld.xz.div(floor.size)).rgb.mul(shade);
const ground = new THREE.Mesh(new THREE.CircleGeometry(200, 64).rotateX(-Math.PI / 2), material);

scene.add(trees.object, flora.object, rocks.object, ground);
await Promise.all([trees.ready, flora.ready, rocks.ready]);

renderer.setAnimationLoop((ms) => {
  trees.update(renderer, camera, ms / 1000); // each before the render
  flora.update(renderer, camera, ms / 1000);
  rocks.update(renderer, camera);
  renderer.render(scene, camera);
});
```

![Beeches and birches over ferns and foxgloves, with a mossy boulder on a floor of leaves](docs/pictures/first-grove.jpg)

Each library takes your sun, your terrain and your shade, so they look as if they belong together, and any of them works alone.

## A whole landscape

`createBiome` of [webgpu-biome](packages/biome) works out a landscape from a recipe in one call: soil and water, which trees grow where, what grows in their shade, and the sky over it.

**This is simpler than the places on [biome.graphics](https://biome.graphics).** Those four were not made by a recipe. They are put together by hand from the same libraries, as in the grove above, only with much more in them. Each has a file of its own to read, for example [the lake](packages/biome/lab/places/lake.ts); what they share is beside it.

```ts
import * as THREE from "three/webgpu";
import { createBiome } from "webgpu-biome";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.6;
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

// The next step takes long, half a minute or more, and the page stands still while it runs: say so first.
const note = document.createElement("p");
note.textContent = "Growing a meadow…";
document.body.prepend(note);
await new Promise((done) => setTimeout(done, 50));

const biome = createBiome({
  recipe: "woodlandMeadow",
  side: 240, // metres: a smaller one is ready sooner
  climate: { hour: 9.5, day: 172, windSpeed: 4.5 },
});
await biome.ready;
note.remove();

const scene = new THREE.Scene();
scene.add(biome.object);

// Stand at one of the recipe's own views: where (x, z), how high the eye is, and which way it looks.
const [x, z, eye, yaw, pitch] = biome.recipe.views?.edge ?? biome.recipe.vista;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 12000); // the sky is far away
camera.position.set(x, biome.substrate.sampleCpu(x, z).height + eye, z);
camera.rotation.set(pitch, yaw, 0, "YXZ");

renderer.setAnimationLoop((ms) => {
  biome.update(renderer, camera, ms / 1000); // before each render
  renderer.render(scene, camera);
});
```

![An oak meadow with daisies, made from the recipe woodlandMeadow](docs/pictures/recipe.jpg)

There are seven recipes, and you can write your own.

## The packages

| Package | What it gives you |
| --- | --- |
| [webgpu-biome](packages/biome) | Whole landscapes from a recipe, the ground maker, mountains, and export of plants and rocks as `.glb` |
| [webgpu-trees](packages/trees) | Trees, palms and shrubs, and their export as `.glb` |
| [webgpu-grass](packages/grass) | Lawns, meadows and tall grass |
| [webgpu-flora](packages/flora) | Ferns, flowers, mushrooms, shrubs, cacti, water plants |
| [webgpu-rocks](packages/rocks) | Boulders, cliffs, cobbles, stones and dead wood |
| [webgpu-clouds](packages/clouds) | Volumetric clouds and the sky they stand in: one kind to look at, and a light one for games |
| [webgpu-stage](packages/stage) | What the others share, and useful alone: starting WebGPU, sky, clouds, sun shadows, the finished picture |
| [webgpu-clusters](packages/clusters) | Draws meshes of very many triangles by showing only as many as the picture needs |

`webgpu-biome` brings the other seven with it. Add one yourself when you import from it.

## Works in

- **Computers** with a browser that has WebGPU. It was tested in Chrome only, not in Firefox or Safari.
- Where the browser lacks the WebGPU feature `indirect-first-instance`, some plants and rocks are not drawn.
- **No WebGL**: there is no fallback. Ask `if (!navigator.gpu)` first and show something else.
- **Not made for phones.**
- It is written in TypeScript with three.js' shading language (TSL). It needs `WebGPURenderer` from `three/webgpu`, not `WebGLRenderer`.

## How fast it is

One frame of each place on the site, in milliseconds. This is the slowest of six views, at three of the settings the page offers:

| Place | High, on a fine screen | High, on an ordinary screen | Medium | Low |
| --- | --- | --- | --- | --- |
| The grove | 13.7 | 10.6 | 7.5 | 5.5 |
| The jungle | 13.2 | 11.0 | 7.7 | 6.1 |
| The lake | 8.4 | 6.3 | 4.9 | 4.5 |
| The desert | 5.4 | 4.0 | 3.3 | 3.0 |

A fine screen is one with two dots or more to each of the page's pixels, as a MacBook has. High draws more on it; Medium and Low draw the same on both.

Measured on 28 December 2026 on an Apple M3 Max, in Chrome, at 1600 × 900, one frame at a time until the graphics card was done. No other computer has been measured, so try it on the ones you care about. A landscape from a recipe is slower: see [its levels of detail](packages/biome#levels-of-detail).

## Examples

**To start a game or a place of your own, take [the grove starter](examples/grove)**: the grove of [biome.graphics](https://biome.graphics/grove) as a folder that runs in two commands, with its trees grown beforehand. Its README says where to change the trees, the light and the plants, and how to put your own models in.

The others are small apps, each with its own `package.json`, to read or to copy:

1. One library at a time: [one tree](examples/one-tree), [a patch of grass](examples/grass-patch), [ferns on a bank](examples/ferns-on-a-bank), [a rock on a slope](examples/rock-on-slope), [clouds and sky](examples/clouds-and-sky).
2. Two together: [grass under trees](examples/grass-under-trees), [ferns around an outcrop](examples/ferns-around-an-outcrop).
3. [A small woodland by hand](examples/woodland-by-hand): trees, grass, plants and rocks on one terrain, in the order a page has to set them up.
4. [The same woodland from a recipe](examples/woodland-by-recipe), with a table of what the recipe does for you.

## Take it to another program

In [the studio](https://biome.graphics/studio) you pick a tree, a plant or a rock, change it, and take it as a `.glb` with levels of detail. From code it is `exportTreeGlb` in `webgpu-trees`, and `plantGlb`, `rockGlb` and `groundGlb` in [webgpu-biome](packages/biome#taking-things-away). 55 of the 59 trees (all but the palms), all 134 plants, and all 58 scanned rocks, cliffs and dead wood can be exported; the studio has 53 of the trees on its shelf. The files stand still: [how to add wind in your engine](packages/trees/docs/EXPORT.md).

## Work on the libraries themselves

To use the libraries you do not need this repository, only npm. To read or change them, clone it. It is large, and `--depth 1` leaves its history out:

```bash
git clone --depth 1 https://github.com/jakobholmelund/webgpu-biome.git
```

[CONTRIBUTING.md](CONTRIBUTING.md) says how to set it up, run the labs and check a change.

## Licence

The code is [MIT](LICENSE). The pictures the packages carry are listed one by one, with where they come from and their terms, in [webgpu-trees](packages/trees/assets/SOURCES.md), [webgpu-flora](packages/flora/ASSETS.md), [webgpu-rocks](packages/rocks/ASSETS.md) and [webgpu-biome](packages/biome/ASSETS.md). Most of them are made from AI-generated pictures; some of the bark and leaves, and two of the rocks, are photo scans.

Two packages carry files without such a list. [webgpu-grass](packages/grass) has one, `src/rough.bin`, a ground texture for an option that is off by default, made from two overhead pictures of the project owner's own; it is MIT like the code. [webgpu-clusters](packages/clusters) has 14 meshes, all made by scripts in this repository.
