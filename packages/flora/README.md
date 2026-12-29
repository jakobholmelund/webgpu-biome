# webgpu-flora

Plants for [three.js](https://threejs.org) on WebGPU: 83 kinds, from moss, ferns and mushrooms to flowers, cacti and bamboo. Each grows, flowers and dies back through the year, bends in the wind, and is drawn coarser as it gets farther away.

![Lupins and daisies in front of a mountain lake](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/lake.jpg)

The lupins in this picture are from this library; walk among them at [biome.graphics](https://biome.graphics). The leaves and petals are drawn with pictures that are made from AI-generated ones.

```bash
pnpm add webgpu-flora three@^0.187.0
```

With Vite, tell the dev server to leave the package beside its files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-flora"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only. There is no WebGL fallback. Where the browser lacks the WebGPU feature `indirect-first-instance`, some plants are not drawn.

## Your first plant

A whole page's script: one lady fern on a slope. [ferns-on-a-bank](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/ferns-on-a-bank) is a small app with a scattered bank of them.

```ts
import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import { FLORA_SPECIES, createFlora, packFlora } from "webgpu-flora";

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true }); // (On a see-through canvas the page shows through the edges of leaves.)
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = "0";
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b9d0e2");
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 600);
camera.position.set(0, 0.8, 2.6);
camera.lookAt(0, 0.45, 0);

// Your terrain's height, twice: for the processor, to place the plant, and in TSL with its normal, to stand and lean on.
const groundAt = (_x: number, z: number) => -0.12 * z;
const species = [FLORA_SPECIES.ladyFern]; // all 83 are in FLORA_SPECIES
const flora = createFlora({
  species,
  instances: packFlora([{ x: 0, z: 0, species: 0, scale: 1.2, yaw: 0.4, seed: 7 }], species, groundAt),
  photographed: true, // the finely drawn ferns, from pictures of leaflets
  world: { height: (xz) => ({ height: xz.y.mul(-0.12), normal: vec3(0, 1, 0.12).normalize() }) },
});
flora.environment.day = 172; // day of the year: midsummer. Try 290, when the fern turns.
flora.environment.wind.set(0.8, 0.6, 3); // where it blows to (x, z), and metres a second
flora.environment.sun.set(0.5, 0.8, 0.3).normalize(); // towards the sun
scene.add(flora.object);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: "#8a8f6a" }));
ground.rotation.x = Math.atan(0.12);
scene.add(ground);

renderer.setAnimationLoop((ms) => {
  flora.update(renderer, camera, ms / 1000); // before each render
  renderer.render(scene, camera);
});
// When you are done with it: flora.dispose()
```

What each placement field does:

| Field | Meaning | Default |
| --- | --- | --- |
| `x`, `z` | Where it stands (m). | Required |
| `species` | An index into the `species` list, or one of its species. | Required |
| `y` | The ground height it stands on (m). | Asked of `groundAt`; else 0 |
| `scale` | Size as a share of the species' typical size. | 1 |
| `height`, `radius` | Size outright (m), instead of `scale`. | Species size × `scale` |
| `yaw` | Turn about the vertical (radians). | From `seed` |
| `seed` | Picks the plant's own shape and variation. | From its place in the list |

`readFlora(instances, i)` reads a row back as named fields. A page that draws a smaller picture and scales it up gives its height too (`flora.update(renderer, camera, seconds, pictureHeight)`), and one that gathers several frames into each picture sets `temporal: true`, so that the dots by which one level of detail hands over to the next even out.

## The 83 kinds

18 of them are in six groups:

- cushions: heather and bell heather
- rosettes, such as lady fern, bracken and wood sedge
- ground fungi, such as fly agaric and chanterelle
- deadwood
- bracket fungi
- epiphytes, such as ivy and beard lichen

and 65 are herbs, water plants, shrubs, cacti and ground covers, each with a growth `habit` of its own. Those of a northern wood and meadow:

| Species | Habit | What is drawn | Size (m) |
| --- | --- | --- | --- |
| `cowParsley` | `umbel` | branching hollow stems, feathery leaves, flat white umbels | 1.05 high, 0.84 across |
| `foxglove` | `spire` | a rosette and a leaning spire, bells down one side, buds at the tip | 1.08 high, 0.56 across |
| `stingingNettle` | `nettle` | upright stems with crossed pairs of toothed leaves, hanging tassels | 0.95 high, 0.4 across |
| `bramble` | `bramble` | long arching canes, leaves of three to five, flowers, green to black berries | 0.62 high, 2 across |
| `yellowFlag` | `iris` | fans of sword leaves, a few yellow flowers | 0.95 high, 0.48 across |
| `reedmace` | `reed` | tall flat blades, brown heads | 1.75 high, 0.6 across |
| `waterLily` | `lily` | floating pads, some with an open flower | 0.06 high, 1.36 across |
| `groundIvy` | `ivyCarpet` | runners with lobed leaves, flat on the ground | 0.1 high, 1 across |
| `dogsMercury` | `mercury` | low leafy stems that close the floor of a wood | 0.25 high, 0.54 across |
| `whiteClover` | `clover` | three leaflets on a stalk, round heads | 0.12 high, 0.58 across |
| `hazelSapling` | `hazel` | a many-stemmed bush | 1.6 high, 1.5 across |
| `dogRose` | `rose` | an arching bush in flower | 1.15 high, 1.9 across |
| `oxeyeDaisy` | `daisy` | single daisies on thin stems | 0.55 high, 0.36 across |
| `redCampion` | `campion` | branching stems, pink flowers | 0.68 high, 0.36 across |
| `meadowsweet` | `meadowsweet` | cream plumes over dark leaves | 1.1 high, 0.52 across |
| `spearThistle` | `thistle` | spiny leaves, purple heads | 1.05 high, 0.6 across |
| `broadDock` | `dock` | broad leaves, rusty seed spikes | 1 high, 0.56 across |

Of woods, heaths and bogs:

| Species | Habit | What is drawn | Size (m) |
| --- | --- | --- | --- |
| `bilberry` | `bilberry` | a thicket of green forked twigs, small oval leaves that redden in autumn, a bell and then a blue-black berry under a bloom | 0.36 high, 1.04 across |
| `crowberry` | `crowberry` | a mat of needled shoots, brown underneath, shining black berries among them | 0.24 high, 1.16 across |
| `bluebell` | `bluebell` | a tuft of narrow straps, nodding stems with their bells down one side, tips rolled back | 0.36 high, 0.48 across |
| `woodAnemone` | `woodAnemone` | thin stems that each bear three cut leaves and one white star with yellow stamens | 0.2 high, 0.38 across |
| `ramsons` | `ramsons` | broad smooth leaves, balls of white six-pointed stars | 0.34 high, 0.56 across |
| `woodSorrel` | `woodSorrel` | a carpet of folded leaves, three hearts to each, white bells veined with lilac | 0.12 high, 0.32 across |
| `cottonGrassTussock` | `cottonGrassTussock` | a tussock of hair-fine blades, white brushes on bare stems in June | 0.44 high, 0.72 across |
| `cistusScrub` | `cistusScrub` | a round bush of felted grey leaves, crumpled pink flowers with golden middles | 0.56 high, 1.28 across |
| `cloudberry` | `cloudberry` | a few wrinkled round leaves, one white flower to a stem, then one amber berry; red in autumn | 0.18 high, 0.4 across |

<!-- more kinds -->
Of dry land (`DRY_SPECIES`):

| Species | Habit | What is drawn | Size (m) |
| --- | --- | --- | --- |
| `saguaro` | `saguaro` | a ribbed column with arms, rows of spines, a crown of white flowers | 6.6 high, 2.2 across |
| `pricklyPear` | `pricklyPear` | pads that grow out of pads, spines, flowers and red fruit on their rims | 0.88 high, 1.48 across |
| `barrelCactus` | `barrelCactus` | a leaning ribbed barrel, hooked spines, a ring of flowers or fruit on top | 0.66 high, 0.52 across |
| `agave` | `agave` | a rosette of thick grey blades with toothed edges and dark points | 0.71 high, 1.82 across |
| `agaveMast` | `agaveMast` | the same plant after its one flowering: a dying rosette under a dry mast | 5.3 high, 1.76 across |
| `yucca` | `yucca` | a trunk or two under a skirt of dead leaves, heads of stiff swords, a tower of white bells | 2.2 high, 2.16 across |
| `aloe` | `aloe` | a rosette of fleshy toothed leaves, flower stalks in orange and red | 0.78 high, 0.96 across |
| `sagebrush` | `sagebrush` | twisted trunks in shredding bark, a grey crown in clumps | 0.86 high, 1.34 across |
| `lavender` | `lavender` | a round cushion of grey needles, a sheaf of spikes in summer | 0.6 high, 0.94 across |
| `brittlebush` | `brittlebush` | a round grey bush, yellow daisies on bare stalks above it | 0.71 high, 1.12 across |
| `tumbleweed` | `tumbleweed` | a ball of dry twigs, broken off at the foot | 0.6 high, 0.78 across |

Of the tropics (`TROPIC_SPECIES`):

| Species | Habit | What is drawn | Size (m) |
| --- | --- | --- | --- |
| `monstera` | `monstera` | thick leaning stems on let-down roots, big slit leaves | 1.55 high, 2.3 across |
| `banana` | `banana` | a stem of wrapped sheaths, paddles the wind has torn, dead leaves hanging, young plants beside it | 4.1 high, 4 across |
| `elephantEar` | `elephantEar` | a sheaf of thick stalks, each with one huge arrow of a leaf | 1.55 high, 2.4 across |
| `treeFern` | `treeFern` | a trunk matted with black roots, a wide crown of fronds, the new ones rolled up | 3.3 high, 4.2 across |
| `birdsNestFern` | `birdsNestFern` | a funnel of whole, wavy, shining fronds | 0.95 high, 1.9 across |
| `heliconia` | `heliconia` | a clump of paddles, hanging spikes of scarlet and yellow bracts | 2.3 high, 2.4 across |
| `bamboo` | `bamboo` | a clump of jointed canes that lean out at the top, hanging sprays of leaves | 6.5 high, 5.2 across |
| `bromeliad` | `bromeliad` | a wide funnel of stiff straps, its heart scarlet in flower | 0.3 high, 0.76 across |
| `calathea` | `calathea` | a tuft of velvety striped leaves | 0.6 high, 1.2 across |
| `birdOfParadise` | `birdOfParadise` | fans of stiff paddles, and among them the beaked flowers | 1.35 high, 1.8 across |

And wild flowers of meadows, mountains, coasts and wet ground (`WILD_SPECIES`):

| Species | Habit | What is drawn | Size (m) |
| --- | --- | --- | --- |
| `poppy` | `poppy` | cut leaves, one flower to a hairy stalk, hanging buds, pepper-pot heads | 0.58 high, 0.4 across |
| `cornflower` | `cornflower` | a thin grey stem that forks, ragged blue flowers on scaly heads | 0.68 high, 0.4 across |
| `lupin` | `lupin` | leaves like open umbrellas, tapering spires in blue | 0.92 high, 0.68 across |
| `lupinPink` | `lupin` | the same in pink | 0.86 high, 0.66 across |
| `lupinWhite` | `lupin` | the same in white | 0.92 high, 0.68 across |
| `fireweed` | `fireweed` | straight red stems, a loose spire; in autumn its pods let go their silk | 1.36 high, 0.6 across |
| `sunflower` | `sunflower` | one rough stem, heart-shaped leaves, a heavy head that nods | 2 high, 0.84 across |
| `daffodil` | `daffodil` | a clump of straps, yellow trumpets that look out level | 0.38 high, 0.32 across |
| `snowdrop` | `snowdrop` | a tuft of narrow leaves, one hanging bell to a stem | 0.16 high, 0.18 across |
| `giantHorsetail` | `giantHorsetail` | thick ivory stems, at every joint a toothed sheath and a level whorl of rods | 1.4 high, 0.72 across |
| `horsetail` | `horsetail` | green jointed stems with a whorl of rods at every joint | 0.5 high, 0.3 across |
| `lotus` | `lotus` | round leaves on stalks above the water, pink flowers, shower-head pods | 1.05 high, 1.5 across |
| `thrift` | `thrift` | a tight cushion of needles, round pink heads on bare stalks | 0.18 high, 0.3 across |
| `marshMarigold` | `marshMarigold` | a low clump of glossy round leaves, golden cups | 0.26 high, 0.44 across |
| `yarrow` | `yarrow` | stiff stems out of feathery leaves, flat white heads | 0.5 high, 0.32 across |
| `goldenrod` | `goldenrod` | tall leafy stems under a pyramid of golden sprays | 1.05 high, 0.5 across |
| `edelweiss` | `edelweiss` | a grey woolly tuft, stars of white felt | 0.14 high, 0.16 across |
| `gentian` | `gentian` | leaves flat on the turf, big deep blue trumpets | 0.08 high, 0.14 across |
<!-- /more kinds -->

## Your own species

A species is plain data, so a preset is a JSON file of one (or a list of up to 96). Start from a shipped one in the lab, change it, and export it:

```bash
pnpm lab:flora    # in a clone of the repository; opens http://localhost:5177/lab/
```

The lab shows one plant, a patch of them, or the same plant on four days of its year (for heather: green, coming out, full bloom, over; for fungi: none, early, the autumn flush, going), under four lights, with the day of the year and the wind to set. A 1 m rule in 10 cm bands and a 1.75 m figure stand beside it, and the species' reference plate sits in the corner. Bracket fungi and epiphytes are shown on a trunk. Every setting has a control. *Export JSON* saves `<id>.flora.json`; *Import file* or *Apply text* takes a preset back. The page address keeps the species and view (`?species=heather&view=seasons&light=noon`).

Read a preset in your own code the way the lab does:

```ts
import { createFlora, packFlora, parseFloraSpecies } from "webgpu-flora";

const read = parseFloraSpecies(JSON.parse(await (await fetch("/pale-heather.flora.json")).text()));
if (read.error !== null) throw new Error(read.error); // e.g. "species 0 (Pale heather): season is not one of evergreen, ..."
const species = read.species;
const flora = createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], species), species });
```

`parseFloraSpecies` takes one species or a list. Every setting must be there and within its range (`FLORA_SPECIES_RULES` lists them), ids must differ, and a setting it does not know is refused rather than dropped, so a misspelt one is caught. `checkFloraSpecies(value)` gives just the reason, or `null`.

The lab's MCP server (`webgpu-flora` in the repository's `.mcp.json`) lets an assistant do the same: `list_flora_species`, `get_flora_species`, `validate_flora_preset` (which also gives the species' growth, bloom and autumn turn month by month), `preview_flora_preset` and `capture_flora_views`. It checks a preset with the same `parseFloraSpecies` before sending it, and the lab's dev server checks it again.

## Growing a variant pool (DNA)

Every plant of a kind is normally one of a few shapes. You can also grow a set of your own from a seed, look at them, and keep the ones you like. Each shape is written as a short code (`FDNA1-...`), so a choice fits in a small JSON file:

```ts
import { FLORA_SPECIES, createFlora, growFloraPoolAsync, packFlora } from "webgpu-flora";

// Grow eight, a few at a time so that the page goes on (`growFloraPool` does it all at once).
const pool = await growFloraPoolAsync(FLORA_SPECIES.ladyFern, {
  count: 8,
  seed: 7,
  spread: 0.24,
  batchSize: 2,
});

// Keep three of them. As a recipe they are plain JSON; `parseFloraPoolRecipe` and `floraPoolFromRecipe` read it back.
const curated = pool.pick([0, 2, 5]);
const recipe = curated.toRecipe();

const species = [FLORA_SPECIES.ladyFern];
const flora = createFlora({
  instances: packFlora([{ x: 0, z: 0, species: 0, seed: 2 }], species),
  species,
  variantPools: { ladyFern: curated }, // or { ladyFern: recipe }
});
```

You can also grow, cross-breed (`breedFloraCohort` with optional `FLORA_LOCUS_NAMES` locks), pick candidates, and export `.flora-pool.json` recipes visually inside Flora Lab under **Variant pool**.

## The rest of it

- **The year.** `flora.environment.day` (1 to 365) sets the season for every plant: each species comes up, flowers, turns and dies back at its own time.
- **The weather.** `flora.environment` holds the sun, the wind, wetness and snow as well. Set them at any time.
- **Your ground.** `world` takes functions in TSL, each of them optional: `height(xz)` gives the terrain's height and normal, `sun`, `sky` and `tint` let your shadows and trees darken the plants, `windShelter` calms the wind, and `air` lays your haze over them.
- **Many of them.** `scatterFlora({ ..., sampleAt, rules })` plants a whole landscape. `sampleAt` is a function of yours that says what a spot is like (how damp, how sheltered, what soil), and `rules` say how well each species likes that. It also returns `turfSuppressGrid`, squares of 1 m where grass should stay away; the library draws no grass and does nothing with it.
- **Who walks through.** `flora.setThings` bends plants round a person or a ball, `flora.setTrail` keeps the path trodden for a while, and `flora.setStir` is one sweep through them.
- **On trees.** Ivy, lichen and bracket fungi are drawn wherever their placement says. The library knows nothing of trees: you say which trunk carries what, and how high.
- **Shadows.** `flora.setShadowPass(true)`, `flora.update(...)`, draw your shadow map, `flora.setShadowPass(false)`.
- **Pictures.** They are fetched when a species in your list needs them, and `flora.ready` settles when they are in. Until then the plants are drawn with plain ones. `scans: false` does not load them.

[How it works, and the rest of the settings](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/flora/docs/DETAILS.md): the packed rows, levels of detail and quality, ferns and herbs, the seven kinds of season, the four looks.

## With the other libraries

[ferns-around-an-outcrop](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/ferns-around-an-outcrop) and [woodland-by-hand](https://github.com/jakobholmelund/webgpu-biome/tree/main/examples/woodland-by-hand) show it beside rocks, trees and grass. All of the repository is described in its [README](https://github.com/jakobholmelund/webgpu-biome#readme).

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are made from AI-generated ones; [ASSETS.md](https://github.com/jakobholmelund/webgpu-biome/blob/main/packages/flora/ASSETS.md) lists each with its source, its prompt and its terms.
