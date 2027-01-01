# Trees

Trees for three.js on WebGPU, written in TSL. 59 species, from a gorse bush to a Douglas fir, are grown from botanical data: every shape has a trunk, limbs, twigs and leaves of its own, and trees of a kind share a few shapes. A compute pass picks the trees in view and draws near ones as wood and leaves, far ones as pictures of themselves. Wind, season, rain and snow are inputs you set.

![A beech and a Scots pine on a meadow, drawn by the code below](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/packages/trees/docs/images/readme-trees.webp)

It imports only `three`. The picture is what the first sample below draws.

## Install

```bash
pnpm add webgpu-trees three@^0.187.0
pnpm add -D @types/three@^0.187.0   # for TypeScript
```

`three` is a peer dependency, r187.

With Vite, tell the dev server to leave the package beside its files (without this the trees have no bark), and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-trees"],
  },
});
```

A production build needs nothing: it follows the `new URL("../assets/...", import.meta.url)` by which the bark and leaf pictures are found.

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only. There is no WebGL fallback.

## Your first trees

A Scots pine and a beech in a meadow. This is a whole page's script. [examples/one-tree](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/one-tree) is a project you can run.

```ts
import * as THREE from "three/webgpu";
import { color, mix, positionWorld, positionWorldDirection, uniform } from "three/tsl";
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
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 1000);

const named = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const trees = await createTreesAsync({
  species: [named("Scots pine"), named("Beech")], // a tree says which by its place in this list
  trees: [
    { x: 0, y: 0, z: 0, species: 0, height: 18, seed: 3 },
    { x: -13, y: 0, z: -9, species: 1, height: 16, crownRadius: 8 },
  ],
  look: "real",
  growthModel: "cambium",
});
const { sun, sunTint, shadeTint, wind } = trees.environment;
sun.set(0.45, 0.6, 0.65).normalize(); // points at the sun
sunTint.set(1.3, 1.18, 0.95); // the light where the sun reaches
shadeTint.set(0.5, 0.6, 0.76); // and where only the sky does
wind.set(1, 0, 3); // heading (x, z), then metres a second
trees.environment.day = 172; // midsummer
scene.add(trees.object);

// The ground is yours. `sunAt` is the shade that `bakeShade` works out under the crowns.
trees.bakeShade({ x0: -50, z0: -50, width: 100, depth: 100, cell: 0.25 });
const light = mix(uniform(shadeTint), uniform(sunTint), trees.sunAt(positionWorld.xz));
const meadow = new THREE.MeshBasicNodeMaterial();
meadow.colorNode = light.mul(color("#66743a"));
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), meadow));

await trees.ready; // the bark and leaf pictures are in
renderer.setAnimationLoop((ms) => {
  const angle = 1.2 + Math.sin(ms / 20000) * 0.5;
  camera.position.set(Math.cos(angle) * 40 - 6, 4, Math.sin(angle) * 40 - 4);
  camera.lookAt(-6, 8.5, -4);
  camera.updateMatrixWorld();
  trees.update(renderer, camera, ms / 1000);
  renderer.render(scene, camera);
});
```

- **Choose the look.** The sample asks for `look: "real"` and `growthModel: "cambium"`. Left out, you get the older `"stylized"` look and `"classic"` grower.
- **Keep both renderer settings.** `reversedDepthBuffer` keeps neighbouring leaves from flickering in the distance, and `alpha: false` keeps the canvas opaque.
- **Light is yours to set.** three.js lights and shadow maps do nothing to the trees. They take their light from `trees.environment`, and the shade under them comes from `bakeShade` and `sunAt`. Bake again when the sun moves.
- **Clean up** with `trees.dispose()`.

### What a tree on the ground says

| Field | Meaning | Left out |
| --- | --- | --- |
| `x`, `y`, `z` | Its foot (m). `y` is your ground's height there. | Required |
| `species` | Its place in your `species` list. | Required |
| `height`, `crownRadius`, `crownBase`, `trunkRadius` | Its size (m). | The species' own |
| `yaw` | Turn about the vertical (radians). | From its place |
| `seed` | Picks its own shape. | From its place |
| `stand` | How crowded it grew up. | Worked out from its neighbours |

For many trees, `scatterTrees` lays them out from a seed, a spacing and your terrain. Its result goes in as `trees`.

## Species

`ALL_SPECIES` holds every row below. Find one by its name, as the sample does. Sizes are in metres: the height and crown radius a tree gets when you give none, and the height range of grown trees.

| Name | Latin name | Kind | Height | Crown radius | Grown trees |
| --- | --- | --- | --- | --- | --- |
| Oak | *Quercus robur* | broadleaf | 18 | 13.4 | 18 to 40 |
| Plane | *Platanus × hispanica* | broadleaf | 18.5 | 12 | 25 to 50 |
| Eucalyptus | *Eucalyptus globulus* | broadleaf | 24 | 7.4 | 30 to 70 |
| Spruce | *Picea abies* | conifer | 20 | 5.8 | 30 to 60 |
| Scots pine | *Pinus sylvestris* | pine | 18.5 | 9.2 | 23 to 40 |
| Shrub | (generic) | shrub | 2.4 | 1.6 | 0.5 to 3 |
| Beech | *Fagus sylvatica* | broadleaf | 18 | 12 | 30 to 50 |
| Silver birch | *Betula pendula* | broadleaf | 18 | 6 | 15 to 30 |
| Black alder | *Alnus glutinosa* | broadleaf | 15 | 6.5 | 15 to 35 |
| Lombardy poplar | *Populus nigra 'Italica'* | broadleaf | 22 | 2.5 | 15 to 35 |
| Weeping willow | *Salix × sepulcralis* | broadleaf | 11 | 7.5 | 15 to 23 |
| Hawthorn | *Crataegus monogyna* | broadleaf | 6 | 3.8 | 5 to 15 |
| Gorse | *Ulex europaeus* | shrub | 1.6 | 1 | 1.5 to 4 |
| Sitka spruce | *Picea sitchensis* | conifer | 28 | 4.5 | 25 to 80 |
| Corsican pine | *Pinus nigra* | pine | 18 | 4.5 | 25 to 50 |
| Douglas fir | *Pseudotsuga menziesii* | conifer | 30 | 5 | 35 to 100 |
| Western red cedar | *Thuja plicata* | conifer | 20 | 4.5 | 20 to 70 |
| Monterey cypress | *Hesperocyparis macrocarpa* | conifer | 12 | 12 | 12 to 48 |
| Monterey pine | *Pinus radiata* | pine | 20 | 11.8 | 15 to 64 |
| Torrey pine | *Pinus torreyana* | pine | 12 | 8 | 5 to 23 |
| Aleppo pine | *Pinus halepensis* | pine | 15 | 8.8 | 15 to 25 |
| Stone pine | *Pinus pinea* | pine | 15 | 11.5 | 12 to 35 |
| Canary date palm | *Phoenix canariensis* | palm | 12 | 6 | 12 to 20 |
| Mexican fan palm | *Washingtonia robusta* | palm | 18 | 3 | 16 to 30 |
| Coast live oak | *Quercus agrifolia* | broadleaf | 12 | 11 | 6 to 30 |
| California sycamore | *Platanus racemosa* | broadleaf | 15 | 11.4 | 12 to 40 |
| Sugar maple | *Acer saccharum* | broadleaf | 20 | 7.4 | 27 to 40 |
| Red oak | *Quercus rubra* | broadleaf | 20 | 8.8 | 20 to 49 |
| Eastern white pine | *Pinus strobus* | pine | 22 | 5.5 | 20 to 46 |
| California fan palm | *Washingtonia filifera* | palm | 12 | 3.2 | 12 to 24 |
| Queen palm | *Syagrus romanzoffiana* | palm | 10 | 3.2 | 10 to 20 |
| White spruce | *Picea glauca* | conifer | 16 | 2.8 | 15 to 50 |
| Ash | *Fraxinus excelsior* | broadleaf | 20 | 9 | 20 to 45 |
| Sycamore maple | *Acer pseudoplatanus* | broadleaf | 20 | 12.2 | 25 to 40 |
| White willow | *Salix alba* | broadleaf | 18 | 7.5 | 18 to 32 |
| European larch | *Larix decidua* | conifer | 26 | 7.4 | 25 to 50 |
| Small-leaved lime | *Tilia cordata* | broadleaf | 22 | 7 | 20 to 40 |
| Western hemlock | *Tsuga heterophylla* | conifer | 28 | 4.8 | 30 to 80 |
| Red alder | *Alnus rubra* | broadleaf | 20 | 5.8 | 20 to 40 |
| Norway maple | *Acer platanoides* | broadleaf | 18 | 8.2 | 20 to 38 |
| Hornbeam | *Carpinus betulus* | broadleaf | 16 | 7.4 | 15 to 34 |
| Aspen | *Populus tremula* | broadleaf | 18 | 4.9 | 15 to 40 |
| Sea buckthorn | *Hippophae rhamnoides* | shrub | 3.2 | 2 | 2 to 9 |
| Elder | *Sambucus nigra* | shrub | 4.5 | 2.6 | 3 to 10 |
| Scotch broom | *Cytisus scoparius* | shrub | 1.8 | 1 | 1 to 4 |
| Blackthorn | *Prunus spinosa* | shrub | 3.2 | 2 | 2 to 7 |
| Rowan | *Sorbus aucuparia* | broadleaf | 10.5 | 4.5 | 8 to 18 |
| Sweet chestnut | *Castanea sativa* | broadleaf | 21 | 13 | 16 to 35 |
| Black poplar | *Populus nigra* | broadleaf | 23 | 13.4 | 18 to 35 |
| Crack willow | *Salix fragilis* | broadleaf | 15 | 9 | 10 to 25 |
| Holm oak | *Quercus ilex* | broadleaf | 15.5 | 10 | 12 to 27 |
| Subalpine fir | *Abies lasiocarpa* | conifer | 19 | 2.3 | 14 to 35 |
| Southern magnolia | *Magnolia grandiflora* | broadleaf | 18 | 6 | 12 to 30 |
| American sweetgum | *Liquidambar styraciflua* | broadleaf | 20 | 6.5 | 18 to 40 |
| Leyland cypress | *× Cuprocyparis leylandii* | conifer | 20 | 3.2 | 15 to 40 |
| Canary Island pine | *Pinus canariensis* | pine | 28 | 4.6 | 15 to 40 |
| Bigleaf maple | *Acer macrophyllum* | broadleaf | 18 | 11.1 | 15 to 36 |
| Pacific madrone | *Arbutus menziesii* | broadleaf | 14 | 8.9 | 10 to 38 |
| Grey willow | *Salix cinerea* | shrub | 3.6 | 2.7 | 2 to 10 |

A species is plain data, so you can copy a row and change it. [GROWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/GROWING.md#what-a-species-says) explains the fields, and [MORPHOLOGY.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/MORPHOLOGY.md) gives the botanical sources behind them.

## Main options

Given to `createTrees` or `createTreesAsync`. The second grows the trees in a worker, so the page stays responsive.

| Option | What it does | Default |
| --- | --- | --- |
| `look` | `"real"`, `"stylized"`, `"painterly"` or `"sculpted"`. | `"stylized"` |
| `growthModel` | `"cambium"` simulates growth year by year. `"seasonal"` and `"classic"` are the older growers. | `"classic"` |
| `variants` | How many shapes are grown per species. Trees of a kind share them. | See [DRAWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/DRAWING.md) |
| `world` | Your scene's hooks in TSL: `sun`, `ground`, `air`, `windShelter` and more. | Open, flat ground |
| `scans` | `false` loads no pictures. `{ base: "/where/" }` loads them from your own folder. | The package's `assets/` |
| `cooked`, `shapes` | Shapes grown beforehand, so nothing grows in the page. | None |
| `capacity` | Room for more trees than you start with, for `setTrees`. | The trees given |

`trees.environment` can change every frame:

| Field | Meaning |
| --- | --- |
| `sun`, `sunTint`, `shadeTint` | Where the sun is, and the light in sun and in shade |
| `wind` | Heading (x, z) and speed in metres a second |
| `day` | Day of the year, for leaf colour and bare winter crowns; `null` (the default) for full summer leaf |
| `wetness`, `snow` | 0 to 1 |

`trees.detail` sets how far each way of drawing reaches. Set `trees.detail.farMode = "leaves"` (with optional `trees.detail.farLeaves` tuning and `world.gradeFarLeaves` / `trees.setFarLeavesGrade(...)` post-shade colour grading, and `trees.farLeavesStats()` telemetry) for crisp tile-active compute far-leaf foliage instead of impostor cards. `trees.setForces` adds gusts and blasts at a place.

## What it costs

- **Download.** `assets/` is 36 MB on disk. A page fetches only the pictures its species wear, but a bundler copies the whole folder into your build.
- **Growing.** Cambium trees take time to grow. For a page that must start fast, grow them once with `cookTrees` and ship the file. A mature oak with its meshes is 14.5 MB, 3.9 MB with the package's own `squeezeCookedTrees`. See [LOADING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/LOADING.md#baking-a-set-of-shapes).
- **Drawing.** Many detailed trees near the camera are the expensive case. `trees.detail.twigReach`, from 0.05 to 1, says how far their full twigs reach: set it lower in a dense wood. The trees have not been timed alone. Frame times of whole scenes with them are in [webgpu-biome's README](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome#levels-of-detail), from the one computer that has been measured, an Apple M3 Max.

Measure your own scene on the machines you care about.

## With the other packages

- **Grass**: give [webgpu-grass](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/grass) the trees' shade with `world: { sun: (xz) => trees.sunAt(xz) }`. Its README has [a complete page with both](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/grass/README.md#with-trees).
- **Rocks and undergrowth**: [webgpu-rocks](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/rocks) and [webgpu-flora](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/flora) are used the same way. [examples/woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) puts all four together.
- **A whole landscape**: [webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) places trees, grass, rocks and flora for you from a recipe.
- **Other engines**: `exportTreeGlb` writes a tree with its levels of detail as `.glb` files. It takes 55 of the 59 species: the four palms cannot be exported yet. See [EXPORT.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/EXPORT.md).

## More

| Document | What is in it |
| --- | --- |
| [LOADING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/LOADING.md) | Growing in a worker, stand-ins, cooked trees, changing the trees |
| [GROWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/GROWING.md) | What a species says, the three growers, palms, stands |
| [DRAWING.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/DRAWING.md) | Looks, seasons, wind, levels of detail, foliage modes, what is left out |
| [TREE_FEET.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/TREE_FEET.md) | Trunk feet and roots as numbers, for collision |
| [EXPORT.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/EXPORT.md) | `.glb` export for Blender, Godot, Unity, Unreal and three.js |
| [LAB.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/docs/LAB.md) | The lab: `pnpm lab:trees` in the workspace, then http://localhost:5173/lab/ |

The workspace's `.mcp.json` also lists an MCP server, `webgpu-trees`, that lets an assistant work with the open lab.

## Licence

The code is MIT ([LICENSE](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/LICENSE)). The bark and leaves are made from AI-generated pictures, plus bark and leaf scans from ambientCG and Poly Haven. Each is listed with its source and terms in [assets/SOURCES.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/trees/assets/SOURCES.md).
