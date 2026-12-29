# webgpu-biome

Whole landscapes for [three.js](https://threejs.org) on WebGPU. One call lays out soil and water, decides which trees grow where and what lives in their shade, and draws it all under a sky with weather and seasons. It also makes ground textures, raises mountains, and exports plants and rocks as `.glb`.

[![Four pictures: a red desert, a waterfall in a rain forest, a mountain lake behind lupins, a floor of beech leaves](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/places.jpg)](https://biome.graphics)

**Walk through it at [biome.graphics](https://biome.graphics).** Trees, grass, plants and rocks come from libraries of their own, which you can also use without this one: [webgpu-trees](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/trees), [webgpu-grass](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/grass), [webgpu-flora](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/flora), [webgpu-rocks](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/rocks).

## Install

```bash
pnpm add webgpu-biome three@^0.187.0
```

The four libraries above come with it, and so do `webgpu-stage`, `webgpu-clouds` and `webgpu-clusters`. Add one yourself when you import from it.

**With Vite, put this in `vite.config.js`.** It leaves the libraries out of the dev server's pre-bundling, so that each finds the pictures and workers beside it, and names three.js, so that it is loaded once only. Without it, trees lose their bark and the ground maker stops with an error:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora", "webgpu-rocks", "webgpu-stage", "webgpu-clouds", "webgpu-clusters"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only, not in Firefox or Safari. There is no WebGL fallback, and it is not made for phones. Where the browser lacks the WebGPU feature `indirect-first-instance`, some plants and rocks are not drawn.

## Your first landscape

This is a whole page's script. It gives a simpler scene than the places in the pictures above: those are put together by hand from the same libraries, each in a file of its own, for example [the lake](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/biome/lab/places/lake.ts).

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

![An oak meadow with daisies, made from the recipe woodlandMeadow](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/recipe.jpg)

Afterwards, `biome.setClimate({ day: 290, hour: 17 })` changes the season and the hour, `biome.setDetail("medium")` how finely it is drawn (see [Levels of detail](#levels-of-detail)), and `biome.dispose()` takes it down. `biome.sandbox` plants and fells trees, and keeps and restores a stand. The parts are there too: `biome.trees`, `biome.grass`, `biome.flora`, `biome.rocks`, `biome.water`, `biome.sky`.

[The grove starter](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/grove) is the place to begin a game: the grove of [biome.graphics](https://biome.graphics/grove) as a folder that runs, laid out by hand from the libraries, with room for your own models.

[woodland-by-recipe](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-recipe) is a small app with this, an edit and a restore. [woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) makes a like wood from the four libraries without `createBiome`: read it when you want your own terrain and your own order of things.

## The recipes

`recipe` takes one of these names, or a recipe of your own (`BIOME_RECIPES` holds them all, to copy and change):

| Name | What grows there |
| --- | --- |
| `woodlandMeadow` | Oak, beech, birch and pine round flowering meadows, a pond with alders, a mown ride |
| `danishCoastalHeath` | Dunes with marram, gorse and sea buckthorn, wind-bent pines, wet hollows |
| `montaneValley` | A stream with alders and willows, fir, spruce and larch above it, crags and scree |
| `mediterraneanKarst` | Stone pines, cypress and evergreen oak over limestone cliffs and a cove |
| `borealTaiga` | Spruce, pine, larch and birch over granite and bilberry, a dark lake |
| `palmLagoon` | Palms and coastal pines round a turquoise lagoon |
| `coastRedwood` | Tall red cedars, firs and hemlocks along a footpath, mossy terraces, sword ferns |

What `createBiome` works out from a recipe:

- **The ground** (`biome.substrate`): slope, how water gathers, how sour and how rich the soil is, how much wind a place gets.
- **Light and litter** (`biome.canopy`): how much of a day's light reaches each place under the trees, and what lies there of their leaves.
- **Who grows where**: trees, shrubs, undergrowth, ivy and bracket fungi on the trunks, grasses, rocks.
- **The year and the hour** (`climate`): where the sun stands, the colour of the air, leaves that open, turn and fall, snow, ice on the water.

## Making grounds

![A floor of beech leaves](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/ground.jpg)

These ground textures are put together piece by piece: a bed of soil, sand or paving, and on it, one by one, the things that fall there (leaves, needles, twigs, cones, moss, stones, shells), each tipping until it rests on what lies under it. So a ground has a true height at every point, no light in its colour, and edges that meet. The pieces are cut from the packages' own pictures, most of them AI-generated ([ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/biome/ASSETS.md)).

```ts
import * as THREE from "three/webgpu";
import { GROUND_RECIPES, createGroundMaker, floorUnder, groundTextures } from "webgpu-biome";

const maker = createGroundMaker(); // works in a Web Worker, so your page goes on
const wood = await maker.make(GROUND_RECIPES.mixedWood, { seed: 7 }); // 1024 points a side
const material = new THREE.MeshStandardNodeMaterial(groundTextures(wood, { repeat: 8 }).maps);

// What lies under a beech and a pine that stand together, with most of this year's leaves down:
const mine = await maker.make(floorUnder(["Beech", "Scots pine"], { fresh: 0.8 }));

// Your own picture of a ground, taken from straight above, 1.5 m wide:
const picture = await (await fetch("/yard.jpg")).blob();
const yard = await maker.fromPhoto(picture, { size: 1.5 });
```

- **46 ready grounds** (`GROUND_RECIPES`): the floors of woods, paths and paving, fields, bog and reeds, beaches and river beds, dry land, snow and frost. A recipe is plain data: change a number, add a `fall`, keep it as JSON. The same recipe and seed give the same ground.
- **A floor for every tree** (`floorUnder`): what each species of `webgpu-trees` lets fall, on the soil it likes, for one tree or several that stand together.
- **Weather** in the recipe: `wet`, `water` (standing in the hollows), `snow`, `frost`.
- **To draw it:** `groundTextures(scan).maps` for any three.js material; `seeGround()` for a floor looked at from near by, with its true relief and shadows within it; `layGrounds([a, b, c])` for a landscape, where grounds meet along their own leaves and stones. `packLayer(scan)` gives two pictures to keep as files, so that your page need not make a ground again.
- **To take it elsewhere:** `groundMaps(scan)` gives colour, normal, height (16 bits), roughness and occlusion as PNG files, `groundGlb(scan)` a slab with its relief, `zipOf(files)` one file of them all.
- **Without a page:** `makeGround(recipe, pictures, options)` is plain arithmetic and runs in Node too, given the pictures as pixels.

[The ground maker](https://biome.graphics/ground) is all of it with sliders.

## Raising mountains

`raiseRange` lifts the land where you say, lets the rain find its way to the edge, lets the rivers cut, and lets the walls come down where they grow too steep. So its valleys join as valleys do, and its ridges run between them.

```ts
import { raiseRange } from "webgpu-biome";

const range = raiseRange({
  seed: 41, x: 0, z: 0, side: 2600, top: 400, // a square of 2.6 km, and its highest summit, in metres
  land: () => 0, // the land there was before, which its rivers run out into
  rise: (x, z) => Math.max(0, 1 - Math.hypot(x / 1100, z / 700)), // how fast it lifts at each place, from 0 to about 1
});
range.at(120, -340); // how high it is there; range.heights is the whole grid, range.n points a side
range.flow; // how much land drains through each point: where the gullies, the snow and the trees should go
```

It takes a second or two and gives the same range for the same options, in a page, in a Web Worker and in Node.

## Taking things away

Most trees and plants, the 41 detailed rocks and logs, and every ground can leave as a `.glb` for Blender, Godot, Unity, Unreal or your own page. [The studio](https://biome.graphics/studio) does it with buttons. In code:

```ts
import { FLORA_SPECIES } from "webgpu-flora";
import { SCANNED } from "webgpu-rocks/scanned";
import { plantGlb, rockGlb } from "webgpu-biome/take";

const parsley = await plantGlb(FLORA_SPECIES.cowParsley, { seed: 3, day: 150 });
const boulder = await rockGlb(SCANNED.boulderErratic, { moss: 1.2, texture: 2048 });

console.log(boulder.levels); // what each level is called, and its triangles and vertices
const best: Uint8Array = boulder.file(0); // the thing at its best
const all: Uint8Array = parsley.together(); // all of its levels in one file, by MSFT_lod
```

This runs in a browser.

- **Trees**: `exportTreeGlb` of `webgpu-trees`, four levels, for 55 of its 59 kinds: all but the four palms. The studio has 53 of them on its shelf. [Its notes](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/EXPORT.md) say what is in a file and how to make a wind from it; plants keep to the same rules.
- **Plants**: `plantGlb`, three levels, for 70 of the 83 kinds (`PLAIN_FLORA_SPECIES` in `webgpu-flora`). The other 13, such as heather, the mushrooms, moss and ivy, are drawn in another way, and `plantGlb` says so.
- **Rocks and dead wood**: `rockGlb`, four levels. The grain, moss and lichen that the library adds as it draws are baked into the rock's pictures, and the file says where the rock came from.
- **Grounds**: `groundGlb`, or its pictures alone: see above.

## Levels of detail

`detail` takes the name of a level or changes to one: `createBiome({ detail: "medium" })`, `createBiome({ detail: { preset: "low", grass: { amount: 0.7 } } })`. `biome.setDetail()` takes the same at any time. The place is the same at each level; what changes is how far twigs, grass and plants are drawn in full, and what the light and the finished picture get.

| Level | What it draws | One frame of `woodlandMeadow` |
| --- | --- | --- |
| `ultra` | the most, with ambient occlusion, contact shadows, sun shafts and mirrored water | 30 to 32 ms |
| `high` (the default) | all the grass and plants, without those effects | 28 ms |
| `medium` | fewer grass plants and plainer ground, and less far off | 16 ms |
| `low` | about half the grass, baked shadows only, and ground without extra relief | 11 ms |

Measured in December 2026 on an Apple M3 Max, in Chrome, at 1600 × 900. No other computer has been measured, so `medium` and `low` are lighter, but nobody has tried how a weaker graphics card does with them. `biomeDetailForPreset(name)` gives a level's numbers and `BIOME_QUALITY_PRESETS` the names.

The four places on the site have settings of their own. They draw fewer pixels and fill in the rest from the frames before, which `createBiome` does not do. One frame of each, in milliseconds, the slowest of six views on the same computer at the same size:

| Place | High, on a fine screen | High, on an ordinary screen | Medium | Low |
| --- | --- | --- | --- | --- |
| The grove | 13.7 | 10.6 | 7.5 | 5.5 |
| The jungle | 13.2 | 11.0 | 7.7 | 6.1 |
| The lake | 8.4 | 6.3 | 4.9 | 4.5 |
| The desert | 5.4 | 4.0 | 3.3 | 3.0 |

A fine screen is one with two dots or more to each of the page's pixels, as a MacBook has. High draws more on it; Medium and Low draw the same on both.

## More pieces

- `loadGroundScans()` gives seven ready grounds (oak litter, needles, moss, path, thatch, shore, soil) as one material: `lay({ xz, share, noise, soft })` says how much of each lies at a place, and they meet along their leaves and stones instead of fading. They are made from AI-generated pictures.
- `createGroundLitter({ ground, lies, sun, air })` strews leaves, twigs and cones round the walker as geometry. Call `litter.update(renderer, camera, seconds)` each frame.
- Everything else is listed in [src/index.ts](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/biome/src/index.ts). Of the libraries, biome exports only the types that its own options and results name; their functions and lists of species are imported from them.

## The lab and the site, from a clone

[CONTRIBUTING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/CONTRIBUTING.md) says how to set the repository up. Then `pnpm lab:biome` opens the lab at <http://localhost:5175/lab/>: all seven recipes, with controls for the hour, the season, the weather and every part. Drag to look, `W A S D` or the arrows to walk, the wheel to raise or lower the eye, `H` to hide the panels.

The site is served by the same command, at <http://localhost:5175/>. **Its places need trees that are grown beforehand and are not in the repository.** Grow them once, in `packages/biome`:

```bash
node tools/cook-grove.mjs                    # the grove
node tools/cook-grove.mjs --place jungle
node tools/cook-grove.mjs --place lake
node tools/cook-grove.mjs --place studio     # the studio's trees, some minutes
node --import ./test/dedupe-three.mjs tools/cook-grounds.mjs   # grounds for desert, lake and jungle, half a minute each
```

The last needs `magick`, `avifdec` and `avifenc` on the path. Without the grounds, a place makes them as it opens, which is slow; without its studio trees, the studio grows each while you wait. The desert has no trees to grow.

Each place is one file in `lab/places/` that says how its land lies, and which grounds, stones, plants, grass and trees it has: a good start for a place of your own.

`pnpm build:site` builds the site alone into `dist-site/`. It stops with an error when the trees of the grove, the jungle or the lake have not been made yet; `BIOME_SITE_WITHOUT_PLACES=1 pnpm build:site` builds without those places.

## Licence

The code is MIT (`LICENSE`). The pictures it carries are listed in [ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/biome/ASSETS.md) with where they come from and their terms.
