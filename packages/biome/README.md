# Biome

Unified ecosystems for `three.js` on WebGPU, written in TSL: shared terrain hydrology and soil chemistry, 365-day solar ephemeris and physical sky, canopy shelter and leaf-litter feedback, [`webgpu-trees`](../trees), [`webgpu-grass`](../grass), and a unified forest floor — with a lab to walk through them.

It is at Phase 5 of [docs/MASTERPLAN.md](./docs/MASTERPLAN.md). WebGPU only (`three` r187, `three/webgpu`).

## Install

```bash
pnpm add webgpu-biome three@^0.187.0
```

The four libraries come in as its dependencies (`webgpu-trees` ^0.1.0, `webgpu-grass` ^0.1.1, `webgpu-rocks` ^0.3.0, `webgpu-flora` ^0.4.0). The smallest working host is [examples/woodland-by-recipe](../../examples/woodland-by-recipe), and `pnpm consumer:biome` checks it against the packed packages. In Vite's dev server, exclude biome and the libraries from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-rocks", "webgpu-flora"] }`) so each library's modules stay beside their pictures.

**What biome exports.** Its own API: `createBiome`, the recipes (`BIOME_RECIPES`, `BIOME_ECOLOGY_SPECS`, `solveRecipeBiome`), the sandbox (`createBiomeSandbox`, snapshots), substrate, canopy, climate, ecotone, ground, sky, water and the rest of `src/index.ts`. Of the libraries, only the types its own options and results name (`Trees`, `TreeLook`, `Rocks`, `Flora`, `Grass`, `GrassSpecies`, ...), so a host that installs biome alone can name them. The libraries' functions and species lists are theirs: a host that writes its own recipe from `ALL_SPECIES`, `GRASSES` or `FLORA_SPECIES`, or draws one library on its own, installs that library too. (Before 0.1.0, inside the workspace, biome re-exported most of the rocks, flora and trees APIs; it no longer does.)

The plan for four independently installable landscape libraries covers the workspace migration, standalone flora and rocks, and biome's runnable integration examples. [Library masterplan](./docs/LIBRARY_MASTERPLAN.md)

```text
src/       the biome orchestrator: imports three, webgpu-trees, webgpu-grass, webgpu-rocks, webgpu-flora, and itself
mcp/       unified Biome Studio MCP server (`node mcp/server.mjs`) + `/__mcp/` live browser bridge (6 tools incl. compose_biome)
lab/       the lab: six starter biomes, camera walks, time/season/snow/look/flora/rock/water controls
docs/      MASTERPLAN.md — unified architecture and phased roadmap
test/      boundary, substrate hydrology, canopy light/litter, rocks, flora, MCP & WGSL shader tests
```

## Quickstart

```bash
pnpm install
pnpm dev
```

Open `/` in a WebGPU-capable browser for the front page: four places to walk in (`/grove.html`), the studio that hands out trees, plants and rocks as files (`/studio.html`) and the ground maker (`/ground.html`). `/lab/` is the lab itself. Drag to look, `W A S D` / arrows to walk over the terrain, scroll wheel to adjust eye height (`0.18 m` forest floor up to `80 m` vista), and `H` to hide panels.

## From the libraries to a recipe

`createBiome()` composes the four libraries ([trees](../trees), [grass](../grass), [rocks](../rocks), [flora](../flora)) from a recipe. To see what it does for you, read the examples in this order:

1. One library at a time: [one-tree](../../examples/one-tree), [grass-patch](../../examples/grass-patch), [ferns-on-a-bank](../../examples/ferns-on-a-bank), [rock-on-slope](../../examples/rock-on-slope).
2. Two at a time: [grass-under-trees](../../examples/grass-under-trees) (the trees' baked shade as the grass's sunlight) and [ferns-around-an-outcrop](../../examples/ferns-around-an-outcrop) (the rocks' cover and halo grids in a plant scatter).
3. All four by hand: [woodland-by-hand](../../examples/woodland-by-hand), one terrain, one sun, one frame loop, in the order a host has to follow.
4. Then the same woodland as a recipe: [woodland-by-recipe](../../examples/woodland-by-recipe), with a table from each recipe field to the manual step it replaces, an edit, and a snapshot restore. Biome also solves what the manual woodland leaves to its author: soil and moisture, a daily shelter field (how much of a day's light a place gets, which decides where shade plants grow, as distinct from the direct shade the trees bake for lighting), succession, and edits with snapshot and restore.

## The contract

```ts
import { createBiome } from "webgpu-biome";

const biome = createBiome({
  recipe: "woodlandMeadow",
  look: "real",
  climate: { hour: 9.5, day: 172, windSpeed: 4.5 },
});
scene.add(biome.object);
await biome.ready;

// each frame, before renderer.render(scene, camera):
biome.update(renderer, camera, timeSeconds);
```

- **Substrate (`src/substrate.ts`)** computes normals, slope, aspect, multi-scale concavity, and Topographic Wetness Index (`moisture`), soil pH, fertility, and wind exposure. It implements `webgpu-grass`'s `HeightSource` using a single read-only `StorageBufferAttribute` (`vec4`), one `RGBA8` `edaphicTex`, and a 16-bit `HalfFloatType` `heightTex` (`sampleHeightTex`).
- **Canopy (`src/canopy.ts`)** bakes sun-invariant daily `shelter`, hemispherical `sky`, `litter` + `coniferShare`, tight root-collar humus/moss aprons, and ectomycorrhizal root zones (`mycorrhiza`) from the placed trees, feeding `webgpu-grass`'s `WorldLight` (`shelter`, `sky`, `tint`, `light`) and the forest floor.
- **Climate & Phenology (`src/climate.ts`)** drives solar direction, `createAtmosphere()` Sky-View LUT & aerial perspective, sun/shade daylight tints, drifting `cloudSunAt` shadows, `effectiveSnow`, and 365-day seasonal curves (`foliageRetention`, `heatherBloom`, `fungiSeason`, `winterSnow`, `strains`) synced into `webgpu-trees` per-species budburst/autumn/leaf-drop & impostors across all strata at once.
- **Photographed ground (`src/ground-scans.ts`)**: `loadGroundScans()` gives seven kinds of ground (oak litter, needles, moss, path, thatch, shore, soil) as one material piece: give `lay({ xz, share, noise, soft })` how much of each lies at a place, and the three that lie highest meet along their own leaves and stones, not in a fade.
- **Loose litter (`src/ground-litter.ts`)**: `createGroundLitter({ ground, lies, sun, air })` strews leaves, twigs and cones round the walker, as geometry, without a list of where they are; call `litter.update(renderer, camera, seconds)` each frame, where the graphics card picks the pieces in view (`litter.detail.reach`, `0.1` to `1`, brings their edge nearer); `year.fresh` colours this autumn's and `year.falling` lets them come down through the air.
- **The grove (`grove.html`)** is where all five libraries stand together in one small wood to walk in, at any hour and from April to November: ten kinds of tree (920), about 31,000 plants of 22 kinds, 1,500 stones and pieces of dead wood, and a pond that mirrors them: `pnpm dev`, then `/grove.html` (bake its trees once with `node tools/cook-grove.mjs`). Click a tree there to take it home as a `.glb`. `?date=` and `?time=` set the day of the year and the hour, `?view=1` to `6` where you stand. It has four levels of its own (`lab/grove/levels.ts`: `?quality=low`, `medium`, `high` or `ultra`, or the menu at the top right): the same place at each, drawn more or less finely. Left to itself it times its first pictures, takes the level the machine can hold, and holds an even 60 or 30 a second there (`lab/grove/pace.ts`).
- **Three more places to walk in (`lab/places/`)**, on the same page (the menu at the top left, or `?place=`): a dry river bed among red rock and saguaros (`desert`), a mountain lake with lupins down to its shore (`lake`), and a pool in the rain forest with a waterfall (`jungle`; bake its trees once with `node tools/cook-grove.mjs --place jungle`). Each is one file that says how its land lies, which grounds, stones, plants, grass and trees it has and where each likes to be, and `makePlace()` puts it up: a good start for a place of your own. Bake their grounds once with `node --import ./test/dedupe-three.mjs tools/cook-grounds.mjs` (half a minute a place, kept beside the trees in `public/grove/`) and they open in a few seconds; without that, or once a recipe has changed, each makes its own as it opens. The lake's mountains are raised by `raiseRange` (see Raising mountains), the desert's buttes are built slab by slab (`mesas.ts`), and the falling water and the lianas are worked out on the graphics card (`fall.ts`, `vines.ts`).
- **Ecotone Solver (`src/ecotone.ts` & `src/recipes.ts`)** solves overstory trees, shrub mantles, undergrowth, tree-hosted epiphytes (`climbingIvy`, `tinderConk`, `sulphurShelf`, `beardLichen`), meadow/rough grass mixes, and bare rock/litter/sand thresholds (`NO_GRASS`) from declarative `NicheEnvelope` rules.
- **Undergrowth & Epiphytes ([`webgpu-flora`](../flora))** implements 28 plain-data `FLORA_SPECIES` across 7 parametric archetypes (`cushion`, `rosette`, `forb`, `fungi`, `deadwood`, `bracket`, `epiphyte`) with GPU compute frustum/season compaction and imports only `three`. Biome chooses the tree hosts for ivy and bracket fungi and decides which flora suppresses turf.
- **Geology ([`webgpu-rocks`](../rocks))** implements 8 plain-data `ROCK_SPECIES` across 4 procedural archetypes (`erratic`, `cliff`, `talus`, `cobble`) with Voronoi/jointed fracturing, world-space mineral strata, directional moss & lichen, ground-contact collars, `BARE_GROUND` & tree exclusion footprints, fern micro-habitat halos, and `depthScene` Hi-Z occlusion.
- **Water (`src/water.ts`)** builds a pruned submerged-basin mesh with Beer-Lambert depth absorption, animated wind ripples, Schlick Fresnel sky reflections, solar glints, winter lake ice, and shoreline darkening in `ground.ts`.
- **Forest Floor (`src/ground.ts`)** blends mineral sand, peat, loam, triplanar steep mountain rock strata & scree aprons, deciduous duff, pine needle mat, bryophyte moss, wet shorelines, and `grass.groundColor(xz)` without seams while staying well inside WebGPU's 16-sampled-textures-per-stage limit.

## Making grounds

Ground textures are usually photographed. These are grown: a bed of soil, sand or paving, and on it, one by one, the things that fall there (the trees' own leaves, needles, twigs, cones, moss, stones, shells), each tipping until it rests on what lies under it. So a ground has a true height at every point, no light in its colour, and edges that meet because it was laid on a ring to begin with.

```ts
import { GROUND_RECIPES, createGroundMaker, floorUnder, groundTextures } from "webgpu-biome";

const maker = createGroundMaker();                                     // works in a Web Worker
const wood = await maker.make(GROUND_RECIPES.mixedWood, { seed: 7 });  // 1024 points a side
const mine = await maker.make(floorUnder(["Beech", "Scots pine"], { fresh: 0.8 }));
const yard = await maker.fromPhoto(file, { size: 1.5 });               // your own picture, taken from straight above

const material = new THREE.MeshStandardNodeMaterial(groundTextures(wood, { repeat: 8 }).maps);
```

- **46 ready grounds** (`GROUND_RECIPES`): the floors of woods, paths and paving, fields, bog and reeds, beaches and river beds, dry land, snow and frost. A recipe is plain data: change a number, add a `fall`, keep it as JSON. The same recipe and seed give the same ground, and asking for more of something leaves what lies there where it lies.
- **A floor for every tree** (`floorUnder`): what each of `webgpu-trees`' species lets fall, on the soil it likes, for one tree or several that stand together.
- **Weather** in the recipe: `wet`, `water` (standing in the hollows), `snow`, `frost`.
- **To draw it:** `groundTextures(scan).maps` for any three.js material; `seeGround()` for a floor looked at from near by, where the eye follows its true relief and the sun throws shadows within it; `layGrounds([a, b, c])` for a landscape, where grounds meet along their own leaves and stones. It takes packed grounds too: keep the two pictures `packLayer(scan)` gives as files of your own, and your page need not make them again.
- **To take it elsewhere:** `groundMaps(scan)` gives colour, normal, height (16 bits), roughness and occlusion as PNG files, `groundGlb(scan)` a slab with its relief, `zipOf(files)` one file of them all.
- **Without a page:** `makeGround(recipe, pictures, options)` is plain arithmetic and runs in Node too, given the pictures as pixels.

`pnpm dev`, then `/ground.html`, is all of it with sliders.

## Raising mountains

Noise makes hills that nobody has ever walked down. `raiseRange` lifts the land where you say, lets every drop of rain find its way to the edge, lets the rivers cut and the walls come down where they grow too steep: so its valleys join as valleys do, and its ridges run between them.

```ts
import { raiseRange } from "webgpu-biome";

const range = raiseRange({
  seed: 41, x: 0, z: 0, side: 2600, top: 400,                  // a square 2.6 km a side; the highest summit, in metres
  land: () => 0,                                               // the land there was before, which its rivers run out into
  rise: (x, z) => Math.max(0, 1 - Math.hypot(x / 1100, z / 700)), // how fast it lifts at each place, from 0 to about 1
});
range.at(120, -340);  // how high it is there; range.heights is the whole grid, 513 points a side
range.flow;           // how much land drains through each point: where the gullies, the snow and the trees should go
```

It is plain arithmetic, a second or two of it, and gives the same range for the same options in a page, in a Web Worker and in Node. `lab/places/lake.ts` raises one round its lake, and `lab/places/mountains.ts` draws it, with ledges, fallen rock, snow and woods.

## Taking things away

Every tree, plant, scanned rock and ground can leave as a `.glb`, for Blender, Godot, Unity, Unreal or your own page: `pnpm dev`, then `/studio.html`. What stands on its table is the file itself, read back and lit by what is written in it, so what you see is what the other program gets. Pick a thing, change it (a tree's height, crown and lowest branches; a plant's day of the year; how much moss is on a rock), look at its levels, its pictures and its triangles, blow some wind through it, and take one level as a `.glb` or all of them as a `.zip`.

```ts
import { FLORA_SPECIES } from "webgpu-flora";
import { SCANNED } from "webgpu-rocks/scanned";
import { plantGlb, rockGlb } from "webgpu-biome/take";

const parsley = await plantGlb(FLORA_SPECIES.cowParsley, { seed: 3, day: 150 });
const boulder = await rockGlb(SCANNED.boulderErratic, { moss: 1.2, texture: 2048 });
boulder.levels;        // [{ name: "boulderErratic_LOD0", triangles: 12000, vertices }, ...]
boulder.file(0);       // a Uint8Array: the thing at its best
boulder.together();    // all of its levels in one file, by MSFT_lod
```

- **Trees**: `exportTreeGlb` of `webgpu-trees`, four levels. [Its notes](../trees/docs/EXPORT.md) say what is in a file, how to set up a wind from it, and what each program does with it; plants keep to the same rules.
- **Plants**: `plantGlb`, three levels, one material, cut out at 0.4 of its alpha. 61 of the 83 species can be taken (`PLAIN_FLORA_SPECIES`): those with a habit of their own, foxglove, and the five ferns. The 22 others (heather, bluebell, the mushrooms, moss and ivy), which the library draws in another way, cannot, and `plantGlb` says so.
- **Rocks and dead wood**: `rockGlb`, four levels. The grain, the moss and the lichen the library adds while it draws are baked into the rock's own pictures, and the file names who scanned it.
- **Grounds**: `groundGlb` of `webgpu-biome`, or its pictures alone: see above.

The studio's trees stand ready grown once `node tools/cook-grove.mjs --place studio` has run (some minutes); without that, or with another shape or seed, each is grown while you wait, which takes half a minute or more. `node tools/cook-cards.mjs` takes the pictures on its shelves anew.

## The site

The pages beside this file are a site of their own: the front page, the four places, the studio, the ground maker, and a page each for the trees, the plants and the rocks. `pnpm build:site` builds them alone into `dist-site/` (`pnpm build` takes the lab along), with nothing over 25 MiB in it, names that a visitor's browser may keep for good, a page for wrong addresses, and what Cloudflare reads of it (`_headers`; `cloudflare.config.ts` says the rest). A visitor fetches 1 MB for the front page, and for a place its trees without their meshes, which the page builds itself in a second or two.

What it shows is made here, and once more when what it is made of has changed: the trees and grounds (`tools/cook-grove.mjs`, `tools/cook-grounds.mjs`), the little pictures on the shelves (`tools/cook-cards.mjs`), the large ones, the still that stands while a place opens and the ones a shared link has (`tools/cook-front.mjs`). `test/site.test.ts` holds the pages' numbers, names and links to what is there.

## Levels of detail

`detail` (and `biome.setDetail()`, at any time) takes the name of a level or changes to one: `createBiome({ detail: "medium" })`, `createBiome({ detail: { preset: "low", grass: { amount: 0.7 } } })`. The place is the same at each; what changes is how far twigs, grass and plants are drawn in full, and what the light and the finished picture get.

| Level | Meant for | A frame of the woodland meadow (M3 Max, 1600x900) |
| --- | --- | --- |
| `ultra` | a desktop card with power to spare: ambient occlusion, sun shafts, mirrored water | 30 to 32 ms |
| `high` (the default) | a strong laptop or desktop | 28 ms |
| `medium` | a light laptop | 16 ms |
| `low` | a weak laptop: baked shade, no terrain subdivision | 11 ms |

The grove (`grove.html`) has the same four names and holds 60 frames a second at `high` on that machine: it draws half to two thirds of the window's dots and rebuilds the rest out of the frames before (`lab/grove/rebuild.ts`). `createBiome` draws every dot; that step is not in the library yet.

`balanced` and `fast`, the names `high` and `low` had while there were three, are still taken. `biomeDetailForPreset(name)` gives a level's numbers, `BIOME_QUALITY_PRESETS` the names.

## Global Biomes (`BIOME_RECIPES`)

1. **`woodlandMeadow`** — Oak, beech, silver birch, Scots pine, black alder pond hollows, hawthorn/blackthorn/elder edge mantle, rich hay & buttercup meadows grading into shady fine fescue and mossy leaf-litter floors, plus a mown grass ride.
2. **`danishCoastalHeath`** — Wind-exposed coastal dunes and slacks with Scots/Corsican pine, sea buckthorn, gorse, Scotch broom, marram crests, sheep's fescue, coastal meadow blooms (*thrift*, *sea aster*, *sea plantain*), saltmarsh rush, and dune-slack pools.
3. **`montaneValley`** — Alder & white willow stream bottom with clear alpine water, mixed Douglas fir / Sitka spruce / European larch / birch slopes, schist crags, talus scree, and subalpine fescue turf.
4. **`mediterraneanKarst`** — Umbrella stone pines, Aleppo pines, Monterey cypress, Coast live oak, limestone karst cliffs, scree, and a turquoise coastal cove.
5. **`borealTaiga`** — Spruce, White spruce, Scots pine, European larch, silver birch & aspen over shield-granite erratics, bilberry-heather groundcover, and a boreal tarn.
6. **`palmLagoon`** — Canary date palm, queen palm, fan palms, coastal Torrey/Monterey pines, and fern-edged sandspits framing a turquoise lagoon.

## Verification

```bash
pnpm test
pnpm typecheck
pnpm build
```

## Licence

MIT (`LICENSE`).
