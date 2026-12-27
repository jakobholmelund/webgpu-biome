# webgpu-rocks

Rocks for [three.js](https://threejs.org) on WebGPU, in two ways:

- **`webgpu-rocks`**: 14 kinds of rock made by rule (boulders, cliffs, fallen blocks, beds of cobbles), to scatter over a landscape.
- **`webgpu-rocks/scanned`**: 41 finely modelled stones, outcrops, logs and stumps, to look at from a metre away. Two of them, `boulderRugged` and `fallenLog`, are photo scans of real things. The other 39 were modelled for this package, with surfaces made from AI-generated pictures.

![A wall of basalt columns under a blue sky](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/rocks.jpg)

This wall is of the second kind; see it at [biome.graphics](https://biome.graphics).

```bash
pnpm add webgpu-rocks three@^0.187.0
```

With Vite, tell the dev server to leave the package beside its files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: { include: ["three/webgpu", "three/tsl"], exclude: ["webgpu-rocks"] },
});
```

**Works in** browsers with WebGPU, on a computer. We test in Chrome. There is no WebGL fallback.

## Your first rock

A whole page's script: one granite boulder on a slope. [rock-on-slope](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/rock-on-slope) is a small app of its own with the same.

```ts
import * as THREE from "three/webgpu";
import { ROCK_SPECIES, createRocks, packRocks } from "webgpu-rocks";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b9d0e2");
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 600);
camera.position.set(-1.5, 1.3, 5);
camera.lookAt(0, 0.4, 0);

// Your terrain's height, twice: for the processor, to place the stone, and in TSL, to bank soil and moss up at its foot.
const groundAt = (x: number, _z: number) => 0.25 * x;
const species = [ROCK_SPECIES.graniteErratic];
const rocks = createRocks({
  species,
  // `sink`: let in 5 cm deeper. `groundAt` seats it on the slope: no side of it floats.
  instances: packRocks([{ x: 0, z: 0, species: 0, scale: 1.2, yaw: 0.6, sink: 0.05, seed: 17 }], species, groundAt),
  world: { ground: (xz) => xz.x.mul(0.25) },
});
rocks.environment.sun.set(-0.6, 0.7, 0.4).normalize(); // towards the sun
rocks.environment.wetness = 0.2; // 0 dry, 1 streaming
scene.add(rocks.object);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: "#6f8045" }));
ground.rotation.z = Math.atan(0.25);
scene.add(ground);

renderer.setAnimationLoop(() => {
  rocks.update(renderer, camera); // before each render
  renderer.render(scene, camera);
});
// When you are done with it: rocks.dispose()
```

A page that draws a smaller picture and scales it up gives its height too: `rocks.update(renderer, camera, pictureHeight)`, for the scanned rocks as well.

What each placement field does:

| Field | Meaning | Default |
| --- | --- | --- |
| `x`, `z` | Where it stands (m). | Required |
| `species` | An index into the `species` list, or one of its species. | Required |
| `y` | The ground height it stands on (m). | Asked of `groundAt`, seated on a slope as `scatterRocks` does; else 0 |
| `scale` | Size as a share of the species' typical size. | 1 |
| `height`, `radius` | Size outright (m), instead of `scale`. | Species size × `scale` |
| `yaw` | Turn about the vertical (radians). | From `seed` |
| `seed` | Picks the stone's own fracture, aspect and markings. | From its place in the list |
| `sink` | Sunk this much further (m), beyond the species' own `embed`. | 0 |

`readRock(instances, i)` reads a row back as named fields.

## Your own species

A species is plain data, so a preset is a JSON file of one (or a list of up to 16). Start from a shipped one in the lab, change it, and export it:

```bash
pnpm lab:rocks    # in a clone of the repository; opens http://localhost:5176/lab/
```

The lab shows the species near, distant, and through a telephoto lens (the same distance, zoomed in), under a low sun, a high sun, backlit, or overcast, on flat ground or a 20° slope. A 1.75 m figure and a 2 m ranging pole in 0.5 m bands stand beside it, and the species' reference plate sits in the corner. Every setting has a control. *Export JSON* saves `<id>.rock.json`; *Import file* or *Apply text* takes a preset back. The page address keeps the species and view (`?species=basaltColumnCrag&view=telephoto&light=backlit&ground=slope`).

Read a preset in your own code the way the lab does:

```ts
import { createRocks, packRocks, parseRockSpecies } from "webgpu-rocks";

const read = parseRockSpecies(JSON.parse(await (await fetch("/red-basalt.rock.json")).text()));
if (read.error !== null) throw new Error(read.error); // e.g. "species 0 (Red basalt): embed is 3, outside 0 to 0.9"
const species = read.species;
const rocks = createRocks({ instances: packRocks([{ x: 0, z: 0, species: 0 }], species), species });
```

`parseRockSpecies` takes one species or a list. Every setting must be there and within its range (`ROCK_SPECIES_RULES` lists them), ids must differ, and a setting it does not know is refused rather than dropped, so a misspelt one is caught. `checkRockSpecies(value)` gives just the reason, or `null`.

The lab's MCP server (`webgpu-rocks` in the repository's `.mcp.json`) lets an assistant do the same: `list_rock_species`, `get_rock_species`, `validate_rock_preset`, `preview_rock_preset` (shown in the open lab) and `capture_rock_views` (pictures of the asked views, with the reference plate if asked). It checks a preset with the same `parseRockSpecies` before sending it, and the lab's dev server checks it again.

## The contract

- **Placements** are packed rows of `ROCK_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `packRocks` writes them from named fields (aligning cliffs downslope when `yaw` is omitted on a slope); `scatterRocks` writes them for large scenes; `courseRocks` packs several places into one buffer and gives each place's list of rows, for `rocks.showRocks(which)` to show one of them. `rocks.setInstances(instances, species?)` replaces them all, and `rocks.moved()` says that you changed rows yourself.
- **Unified pipelines & memory.** `createRocks` runs 2 compute passes (`rocks-reset`, `rocks-cull`) and 2 unified indirect multi-draw render meshes (`rocks-mesh`, `rocks-depth`) across 2 LOD tiers, 4 lithology cliff shapes (`bedded`, `foliated`, `columnar`, `massive`), and seeded variants (`variants?: number`). Vertex attributes (`normal`, `uv`, `aRockPart`, 16-bit indices) use half precision by default (`vertices?: "half" | "full"`), and CPU staging arrays/pixels are released on GPU upload. Call `createRocksStandIn(options)` to precompile identical render shaders ahead of scene population.
- **Looks, runtime styles & presets.** `look?: "stylized" | "painterly" | "sculpted" | "real"` (default `"real"`) selects initial shading constants in `rocks.style`, which can be mutated each frame and checked with `checkRockStyle`. `ROCK_PRESETS` (`desktop`, `phone`) and `applyRockPreset(rocks, preset)` tune `detail` (`rangeScale`, `densityScale`, `minScreenPx`, `lodDistance`). The lab exposes `#look-seg` (`?look=`) and `#preset-seg` (`?preset=`).
- **CPU collision.** `extractRockTrianglesCpu` and `createRockCollider` provide deterministic `heightAt`, `querySphere`, and `raycast` queries over placed outcrops, cliffs, and talus matching the GPU vertex placement.
- **World** hooks are TSL functions of a place, and each one is optional. `ground(xz)` is the terrain height, which gives each stone a soil-and-moss collar where it meets the ground. `sun`, `sky`, and `tint` let a host's shade and canopy darken the rock. `air` applies the host's haze.
- **Environment** (`rocks.environment`) holds the sun direction and tints, moss, lichen, wetness, snow, and water level.
- **Scatter.** `scatterRocks({ ... })` places outcrops, cliff contours, talus feet, or streambeds on a site sampler you provide. It returns the packed `instances` and two 1 m grids: `rockCoverGrid`, where rock covers the ground, and `haloGrid`, the moisture and shelter around boulders and cliffs. The rendering library does nothing with either grid. A host decides what they mean: [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) keeps grass off covered cells and favours ferns in the halo.
- **Depth.** `rocks.depthGroup` holds matching hulls of the cliffs and erratics for a host's depth or occlusion prepass.

## Pictures

Granite, slate, sandstone, limestone, basalt and moss each have two pictures in `assets/`, colour and relief, 12 in all. They are made from AI-generated ones; `ASSETS.md` lists them. They are fetched and decoded once per page, into two `DataArrayTexture`s that every `createRocks` instance shares. The last instance to be disposed disposes them, and an instance made after that has them made again from the decoded pixels, with no second fetch. Anything else drawn with them, such as a host's ground, holds them the same way through `acquireRockScanArrays()` and its `release()`. Until they arrive, rocks draw with flat placeholders. `rocks.ready` settles when the pictures are in, and `scans: false` skips loading them.

The pictures are found with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. Vite's dev server needs the lines [above](#webgpu-rocks).

To rebuild them from their sources, run `node packages/biome/tools/scans/build.mjs --only rocks`, which writes them here.

## Rocks and dead wood to look at closely

`webgpu-rocks/scanned` has 41 things in three sets. (Despite the name, only `boulderRugged` and `fallenLog` are photo scans.) It is a subpath of its own, so a page that does not import it ships none of its pictures.

| Set | What is in it |
| --- | --- |
| `SCANNED` (16) | The woods. Stones: `boulderErratic`, `boulderRugged`, `boulderSplit`, `outcropSlabs`, `stoneAngular`, `stoneRound`, `stoneSlab`, `stoneTall`, `cobbles`, `pebbles`. Dead wood: `trunkDown`, `fallenLog`, `snag`, `stump`, `branchForked`, `branchShort` |
| `SCANNED_DESERT` (13) | Red sandstone: `sandstoneHoodoo` (a balanced rock, 3.7 m), `sandstoneLedge`, `sandstoneBoulder`, `sandstoneBlock`, `sandstoneStone`, `sandstoneSlabs`, `sandstoneRubble`. What volcanoes leave: `basaltColumns` (3.2 m), `basaltColumnFallen`, `lavaBlock`, `lavaRope`, `lavaCinders`, `obsidianChunk` |
| `SCANNED_COAST` (12) | Limestone and chalk: `limestoneStack` (2.7 m), `limestoneBoulder`, `limestonePavement`, `limestoneRubble`, `chalkBlock`. Granite and slate: `graniteTor` (3.4 m), `slateOutcrop`, `slateStack`, `slateChips`. The shore: `seaBoulder`, `seaCobbles`, `flints` |

Take from all three at will, up to 24 kinds in one `createScannedRocks`. Moss belongs in the woods and on limestone; sandstone wants none and hardly any lichen (0 to 0.1), basalt a little lichen (0.15 to 0.4), and the shore looks best wet (`wetness: 0.9`).

```ts
import { vec3 } from "three/tsl";
import { SCANNED, createScannedCollider, createScannedRocks, dice, packScannedRocks, scannedGroup } from "webgpu-rocks/scanned";

const heightAt = (x: number, _z: number) => 0.1 * x; // your terrain
const assets = [SCANNED.boulderErratic, SCANNED.boulderRugged, SCANNED.cobbles, SCANNED.fallenLog];
const instances = packScannedRocks([
  ...scannedGroup({ x: 0, z: 0, main: SCANNED.boulderErratic, beside: [SCANNED.boulderRugged], crumbs: [SCANNED.cobbles], roll: dice(7) }),
  { x: 4, z: 2, asset: SCANNED.fallenLog, moss: 1.2 },
], assets, heightAt); // each laid along the slope and let down into it

const rocks = createScannedRocks({
  assets,
  instances,
  world: {
    ground: (xz) => xz.x.mul(0.1), // the same terrain in TSL
    soil: () => vec3(0.06, 0.05, 0.03), // your ground's colour, for what banks up at the foot
  },
});
Object.assign(rocks.environment, { moss: 1, lichen: 0.6 });
// Then as above: scene.add(rocks.object), and rocks.update(renderer, camera) before each render.

// Someone 30 cm wide who walks to (0.5, 0.2) is led round the boulder, and over the pebbles:
const [x, z] = createScannedCollider(instances, assets).push(0.5, 0.2, 0.3, heightAt(0.5, 0.2));
console.log(x, z);
```

- **Drawing.** One buffer holds every kind, one compute pass culls and picks one of four levels by how far each lies from the full shape in dots of the picture (`detail.tolerance`, default 1), and one indirect call draws them all. Normals are kept in the thing's own axes and shared by all levels, so a change of level changes the outline by under a dot and the shading not at all.
- **Moss, lichen, leaves, wet.** Moss grows by the baked hollows, what faces up, how near the ground is, slow noise, and where the model itself wore some; it has its own relief and stands off the stone. `environment` scales each; a placement's `moss` scales it for one stone. At `waterLevel` a ragged dark band shines.
- **The foot.** Where a thing goes into the ground, leaves and soil bank up on it. `world.soil(xz, leaves)` gives your ground's own colour for that, and `bed` in a placement says how high.
- **Shadows.** `rocks.setShadowPass(true)`, `update`, render your shadow map, `setShadowPass(false)`: depth only, and coarser by `detail.shadowTolerance`.
- **Around them.** `scannedCover(instances, assets, area)` gives the ground they take (no grass) and a halo of shelter (ferns, darker soil). `strewScanned` and `scannedGroup` lay them out from a seed.
- **Memory.** Each sheet is two 1024 px layers, 11 MB on the card with its mips; `pictureSize: 512` takes a quarter. Only the `assets` you pass are fetched.

Each thing's `credit` says where it came from: photo scans from [Poly Haven](https://polyhaven.com) (CC0), or models made here by a script, with skins from AI-generated pictures. `ASSETS.md` has the list. To bake them again: `tools/scanned/bake.py` (Blender, offline).

## With the other libraries

[ferns-around-an-outcrop](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/ferns-around-an-outcrop) and [woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) show it beside plants, trees and grass. All of the repository is described in its [README](https://github.com/jakobholmelund/webgpu-biome#readme).

## Licence

The code is MIT (`LICENSE`). The pictures and the two photo scans are listed in [ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/rocks/ASSETS.md), each with its source and its terms.
