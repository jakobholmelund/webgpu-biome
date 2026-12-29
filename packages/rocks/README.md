# webgpu-rocks

Rocks for [three.js](https://threejs.org) on WebGPU, in two ways:

- **`webgpu-rocks/scanned`**: 41 finely modelled stones, outcrops, logs and stumps, to look at from a metre away.
- **`webgpu-rocks`**: 14 kinds of rock made by rule (boulders, cliffs, fallen blocks, beds of cobbles), plainer, to scatter over a landscape.

![A mossy boulder on a slope, with a smaller stone and cobbles beside it](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/first-rock.jpg)

Despite the name `scanned`, only two of the 41 are photo scans of real things: `boulderRugged` and `fallenLog`. The other 39, all three in this picture among them, were modelled for this package by a script, with surfaces made from AI-generated pictures.

```bash
pnpm add webgpu-rocks three@^0.187.0
```

With Vite, tell the dev server to leave the package beside its files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-rocks"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only. There is no WebGL fallback. Where the browser lacks the WebGPU feature `indirect-first-instance`, some rocks are not drawn.

## Your first rock

A whole page's script, and the picture above is what it draws: a boulder, a stone and some cobbles on a slope.

```ts
import * as THREE from "three/webgpu";
import { mix, mx_fractal_noise_float, positionWorld, smoothstep, vec3 } from "three/tsl";
import { SCANNED, createScannedRocks, packScannedRocks } from "webgpu-rocks/scanned";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#c4d3d8");
scene.fog = new THREE.Fog("#c4d3d8", 8, 45);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 600);
camera.position.set(-1.2, 1.3, 4.6);
camera.lookAt(0.25, 0.6, 0);

// Your ground's height, twice: in JavaScript, to stand the stones on it, and in TSL, to bank earth up at their feet.
const slope = 0.15;
const heightAt = (x: number, _z: number) => slope * x;
const earth = vec3(0.075, 0.065, 0.035);

const assets = [SCANNED.boulderErratic, SCANNED.stoneAngular, SCANNED.cobbles];
const instances = packScannedRocks([
  { x: 0, z: 0, asset: SCANNED.boulderErratic, yaw: 0.6, moss: 1.1 },
  { x: 1.5, z: 0.5, asset: SCANNED.stoneAngular, yaw: 2 },
  { x: -0.7, z: 1.5, asset: SCANNED.cobbles, yaw: 1 },
], assets, heightAt); // each laid along the slope and let down into it
const rocks = createScannedRocks({ assets, instances, world: { ground: (xz) => xz.x.mul(slope), soil: () => earth } });
rocks.environment.sun.set(-0.5, 0.7, 0.5).normalize(); // towards the sun
rocks.environment.litter = 0.2; // few fallen leaves in the open
scene.add(rocks.object);

// A plain meadow, with bare earth close to the boulder.
const xz = positionWorld.xz;
const grain = mx_fractal_noise_float(xz.mul(40), 3).mul(0.3).add(1);
const material = new THREE.MeshBasicNodeMaterial();
material.colorNode = mix(earth, vec3(0.17, 0.18, 0.075), smoothstep(0.9, 2, xz.length().add(mx_fractal_noise_float(xz.mul(3), 3).mul(0.4)))).mul(grain);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), material);
ground.rotation.z = Math.atan(slope);
scene.add(ground);

await rocks.ready; // the shapes and pictures are in
renderer.setAnimationLoop(() => {
  rocks.update(renderer, camera); // before each render
  renderer.render(scene, camera);
});
// When you are done with it: rocks.dispose()
```

The names of all 41, and what else can be set, are [below](#the-41-to-look-at-closely).

## Rocks made by rule

These have no model to load: each stone is worked out from its kind and its seed. They are plainer close to, and suit a hillside seen from a few metres and on. A whole page's script again, with one granite boulder; [rock-on-slope](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/rock-on-slope) is a small app of its own with the same.

```ts
import * as THREE from "three/webgpu";
import { ROCK_SPECIES, createRocks, packRocks } from "webgpu-rocks";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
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

### Your own species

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

### Many of them

- **A landscape.** `scatterRocks({ ... })` places outcrops, cliffs, the fallen blocks at their feet, or stream beds, from a function of yours that says what each spot is like. It also returns two grids of 1 m squares: `rockCoverGrid`, where rock covers the ground, and `haloGrid`, the damp and shelter round it. The library does nothing with them; [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) keeps grass off the first and puts ferns in the second.
- **Your ground.** `world` takes functions in TSL, each of them optional: `ground(xz)` is the terrain's height, `sun`, `sky` and `tint` let your shadows and trees darken the rock, and `air` lays your haze over it.
- **The weather.** `rocks.environment` holds the sun, moss, lichen, wetness, snow and the water level. Set them at any time.
- **Something to stand on.** `createRockCollider` answers how high the rock is at a place, whether a ball touches it, and where a ray meets it.

[How it works, and the rest of the settings](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/rocks/docs/DETAILS.md): the packed rows, moving and replacing rocks, levels of detail, the four looks, depth passes.

## The 41 to look at closely

`webgpu-rocks/scanned` is a part of its own, so a page that does not import it ships none of its pictures.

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

- **Moss, lichen, leaves, wet.** Moss grows in the hollows, on what faces up and near the ground. `rocks.environment` sets how much there is of each, for all of them; a placement's `moss` sets it for one stone. Below `waterLevel` the stone is wet, with a dark band along the edge.
- **The foot.** Leaves and earth bank up where a thing goes into the ground. `world.soil(xz, leaves)` gives your ground's own colour for that, and `bed` in a placement says how high. `world.floor(xz)` is for a ground you can read back in the shader: give its colour and how high its bits stand, and the stone goes straight into it, with no bank.
- **Shadows.** `rocks.setShadowPass(true)`, `rocks.update(...)`, draw your shadow map, `rocks.setShadowPass(false)`.
- **Around them.** `scannedCover(instances, assets, area)` says which ground they take (no grass there) and where it is sheltered (ferns, darker earth). `strewScanned` and `scannedGroup` lay them out from a seed.
- **Memory.** A thing's pictures take 11 MB on the graphics card, and some things share theirs; `pictureSize: 512` takes a quarter of that. Only the `assets` you pass are fetched.

Either kind of rock in a page that draws a smaller picture and scales it up: give that picture's height too, `rocks.update(renderer, camera, pictureHeight)`.

Each thing's `credit` says where it came from: the two photo scans from [Poly Haven](https://polyhaven.com) (CC0), the models made here by a script. [ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/rocks/ASSETS.md) has the list.

![A wall of basalt columns under a blue sky](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/rocks.jpg)

This wall is built of `basaltColumns`; walk up to it in the desert at [biome.graphics](https://biome.graphics).

## With the other libraries

[ferns-around-an-outcrop](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/ferns-around-an-outcrop) and [woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) show it beside plants, trees and grass. All of the repository is described in its [README](https://github.com/jakobholmelund/webgpu-biome#readme).

## Licence

The code is MIT (`LICENSE`). The pictures and the two photo scans are listed in [ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/rocks/ASSETS.md), each with its source and its terms.
