# Flora

Undergrowth for three.js on WebGPU, written in TSL. It draws 83 species. 27 are in seven archetypes:

- cushions, such as heather and bilberry
- rosettes, such as lady fern and bracken
- forbs, such as bluebell and ramsons
- ground fungi, such as fly agaric and chanterelle
- deadwood
- bracket fungi
- epiphytes, such as ivy and beard lichen

and 56 are tall herbs, water plants, shrubs, cacti and ground covers, each with a growth `habit` of its own. Those of a northern wood and meadow:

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
| `giantHorsetail` | `horsetail` | jointed stems with a whorl of rods at every joint | 1.4 high, 0.72 across |
| `horsetail` | `horsetail` | the same, a third as high | 0.5 high, 0.3 across |
| `lotus` | `lotus` | round leaves on stalks above the water, pink flowers, shower-head pods | 1.05 high, 1.5 across |
| `thrift` | `thrift` | a tight cushion of needles, round pink heads on bare stalks | 0.18 high, 0.3 across |
| `marshMarigold` | `marshMarigold` | a low clump of glossy round leaves, golden cups | 0.26 high, 0.44 across |
| `yarrow` | `yarrow` | stiff stems out of feathery leaves, flat white heads | 0.5 high, 0.32 across |
| `goldenrod` | `goldenrod` | tall leafy stems under a pyramid of golden sprays | 1.05 high, 0.5 across |
| `edelweiss` | `edelweiss` | a grey woolly tuft, stars of white felt | 0.14 high, 0.16 across |
| `gentian` | `gentian` | leaves flat on the turf, big deep blue trumpets | 0.08 high, 0.14 across |
<!-- /more kinds -->

Each species follows its own season through the year. A compute pass culls plants and sizes them for distance on the graphics card, and a deterministic scatterer places colonies on a host's terrain.

It was developed inside [webgpu-biome](../biome), which still uses it for its forest floors and Flora Studio. It imports only `three`. Its own lab is `pnpm lab:flora` (see [Your own species](#your-own-species)).

## Your first plant

One lady fern on your terrain, in a scene you already have. [examples/ferns-on-a-bank](../../examples/ferns-on-a-bank) is this, runnable, with a scattered bank around it.

```ts
import { FLORA_SPECIES, createFlora, packFlora } from "webgpu-flora";

// (Make the renderer with `alpha: false`: on a see-through canvas, three's default, the page shows through the leaves' edges.)
// Your terrain's height, on the CPU (to place the plant) and in TSL (with its normal, to stand and lean on).
const groundAt = (x: number, z: number) => -0.12 * z;
const species = [FLORA_SPECIES.ladyFern]; // FLORA_SPECIES has all 83; ALL_FLORA_SPECIES lists the 28 of the biomes, HERB_FLORA_SPECIES the 55 others

const instances = packFlora([{ x: 0, z: 0, species: species[0], scale: 1.2, yaw: 0.4, seed: 7 }], species, groundAt);
const flora = createFlora({
  instances,
  species,
  photographed: true, // ferns cut from photographed leaflets
  world: { height: (xz) => ({ height: xz.y.mul(-0.12), normal: vec3(0, 1, 0.12).normalize() }) },
});
flora.environment.day = 290; // day of the year: mid October, the fern turning
flora.environment.wind.set(0.8, 0.6, 6); // heading (x, z) and speed in m/s
scene.add(flora.object);

// Each frame, before rendering:
flora.update(renderer, camera, timeSeconds);
// When done:
flora.dispose();
```

A host that draws a smaller picture and scales it up gives its height too (`flora.update(renderer, camera, timeSeconds, pictureHeight)`), and one that gathers several frames into each picture sets `temporal: true`, so that the dots by which one level of detail hands over to the next even out.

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

`readFlora(instances, i)` reads a row back as named fields.

## Your own species

A species is plain data, so a preset is a JSON file of one (or a list of up to 96). Start from a shipped one in the lab, change it, and export it:

```bash
pnpm lab:flora    # in the workspace, then open http://localhost:5177/lab/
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

The lab's MCP server (`webgpu-flora` in the workspace's `.mcp.json`) lets an assistant do the same: `list_flora_species`, `get_flora_species`, `validate_flora_preset` (which also gives the species' growth, bloom and autumn turn month by month), `preview_flora_preset` and `capture_flora_views`. It checks a preset with the same `parseFloraSpecies` before sending it, and the lab's dev server checks it again.

## Growing a variant pool (DNA)

Just like tree variants, flora can be grown as a curated candidate pool from developmental morphology DNA (`FloraDna`, serialized as checksummed `FDNA1-...` strings) using an Euler–Bernoulli cantilever solver (`solveCantileverAxis`), logarithmic circinate vernation (`evalCircinateCrozierCurve`), sympodial shrub mounds, and acropetal flowering, then picked down to the variants your scene wants:

```ts
import {
  FLORA_SPECIES,
  breedFloraCohort,
  createFlora,
  evalCircinateCrozierCurve,
  floraPoolFromRecipe,
  growFloraPool,
  growFloraPoolAsync,
  packFlora,
  parseFloraPoolRecipe,
} from "webgpu-flora";

// Grow 8 biomechanically varied candidates across ecophenes (open, dappled, shaded, windswept, juvenile, veteran).
// Use `growFloraPoolAsync` for non-blocking batched growth with `onProgress` and `AbortSignal`.
const pool = await growFloraPoolAsync(FLORA_SPECIES.ladyFern, {
  count: 8,
  seed: 7,
  spread: 0.24,
  batchSize: 2,
});

// Curate your favourite variants (and optionally export a compact JSON recipe with FDNA1 codes).
const curated = pool.pick([0, 2, 5]);
const recipe = curated.toRecipe(); // -> validatable via parseFloraPoolRecipe + floraPoolFromRecipe

// Render your curated pool in two draw calls alongside default species:
const species = [FLORA_SPECIES.ladyFern];
const flora = createFlora({
  instances: packFlora([{ x: 0, z: 0, species: 0, seed: 2 }], species),
  species,
  variantPools: { ladyFern: curated }, // or { ladyFern: recipe }
});
```

You can also grow, cross-breed (`breedFloraCohort` with optional `FLORA_LOCUS_NAMES` locks), pick candidates, and export `.flora-pool.json` recipes visually inside Flora Lab under **Variant pool**.

## The contract

- **Placements** are packed rows of `FLORA_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `packFlora` writes them from named fields; `scatterFlora` writes them for large scenes; `courseFlora` builds a hole index table for multi-hole courses alongside `flora.showFlora(which)`, `flora.setInstances(instances, species?)`, and `flora.moved()`.
- **Unified pipelines, LOD & two-sided optics.** `createFlora` runs 3 compute passes (`flora-reset`, `flora-cull`, `flora-wind`) and 2 unified indirect multi-draw render meshes (`flora-cutout`, `flora-solid`) spanning 26 specialized botanical/mycological forms (`0..17` cutout, `18..25` solid) and seeded variants (`variants?: number`). Tier 0 and Tier 1 transition via screen-space stochastic alpha dithering across `[0.84, 1.16] * lodDistance`, while cutout laminae apply `frontFacing` normal orientation with adaxial/abaxial reflectance differentiation (abaxial-only fern sori), true two-sided backlit chlorophyll transmission, pubescent trichome grazing sheen, and rain/dew micro-glints. Half precision (`vertices?: "half" | "full"`) is the default, CPU geometry/pixel arrays release on GPU upload, and `createFloraStandIn(options)` precompiles matching render shaders ahead of population.
- **Ferns** (lady fern, bracken, sword fern, royal fern, hart's-tongue) are built frond by frond (`src/ferns.ts`) from a plan of young, grown and dead fronds that rise, arch and hang, and are drawn in three tiers: every leaflet its own card fitted to its outline (to 0.4 × `lodDistance`), one cupped strip a frond (to 1.35 ×), and a few wide steps beyond. Their pictures are a `1024×1024` sheet a species with its smaller copies made beforehand, so that far fronds keep their cover. Light passes through the blades, and autumn takes a plant leaflet by leaflet. A fern grown from a DNA pool (`variantPools`) is still the grower's older, two-tier plant.
- **Looks, runtime styles & presets.** `look?: "stylized" | "painterly" | "sculpted" | "real"` (default `"real"`) seeds mutable `flora.style` (`checkFloraStyle`), supporting cel-banding, lobe/bulge massing, warm/cool shifts, and subsurface through-light scaling. `FLORA_PRESETS` (`desktop`, `phone`) and `applyFloraPreset(flora, preset)` configure `detail`. `photographed: true` draws ferns cut from photographed leaflets and a foxglove of modelled leaves and bells, in the `real` look only; without it they keep the simple shapes of 0.4. The lab exposes `#look-seg` (`?look=`) and `#preset-seg` (`?preset=`).
- **Things, trails & stir.** `flora.setThings`, `flora.setTrail`, and `flora.setStir` part flexible ground flora (`cushion`, `rosette`, `forb`, `fungi`) around balls, flatten footprints (`flat: true`), clear camera-to-ball sight corridors (`keepSeen`), depress recent tracks (recovering faster when dry than wet), and leave `deadwood`, `bracket`, and `epiphyte` strictly rigid (`evalFloraThingResponseCpu` is the CPU twin).
- **Species** are plain data (`FLORA_SPECIES`, `ALL_FLORA_SPECIES`, `HERB_FLORA_SPECIES`). Each has an archetype, size, colours, leaf form, stiffness, how far away it is drawn, and a season mode. There are seven season modes: `evergreen`, `heather`, `deciduous`, `vernal`, `autumnFungi`, `herbaceous` (dies back to the crown in winter, as lady fern, royal fern and bracken do), and `summerHerb` (up in April, in flower from June to August, gone by December). A scene may have up to 64 species (`MAX_FLORA_SPECIES`). `evalFloraSeason(mode, day)` is the CPU twin of what the shader does with `environment.day`.
- **Herbs** (species with a `habit`) are drawn by two compute passes and one indirect multi-draw mesh of their own (`flora-herbs`), which a set without them does not have. Each habit is grown four ways (`seed` picks one) and at three distances: modelled leaves and stems near, fewer farther, a few turning cards far off; they trade places over a stretch of pixels, at about 9 and 30 m for a plant a metre high at the default `lodDistance`. Stems never get thinner than a pixel; they fade instead. A species' three colours recolour the photographs, relative to the shipped species of its habit. A bramble's, hazel's or rose's canes stand through the winter and lose their leaves. Water plants stand where their row's `y` says: `standsAt: () => waterLevel` in a scatter rule sets it. Herbs take sun, sky, haze, wind, wetness and snow from the same hooks as the rest; they bend for `setThings`, `setTrail` and `setStir` as well. They have no `look` but the real one yet, and are not in the variant pools; the foxglove is one of them only with `photographed: true`.
- **World** hooks are TSL functions of a place, and each one is optional. `height(xz)` returns the terrain's height and normal, which plants stand on and lean with. `sun`, `sky`, and `tint` let a host's shade and canopy reach the plants. `air` applies the host's haze.
- **Environment** (`flora.environment`) holds the sun direction and tints, wind, day of the year, wetness, and snow.
- **Scatter.** `scatterFlora({ ..., sampleAt, rules })` asks the host what each spot is like and how well each species likes it. A spot is a `FloraSiteSample`: moisture, soil pH, shelter, litter, and so on. The result is packed `instances`, plus a 1 m `turfSuppressGrid` that marks where rules with `suppressesTurf` grow. The library draws no grass and does nothing with that grid. A host decides what it means. [webgpu-biome](../biome) clears turf there.
- **Epiphytes and brackets** are drawn wherever their rows say. The library doesn't know about trees. The host decides which trunks carry ivy or a tinder conk, and where on them, and writes those rows.

## Assets

The herbs have 47 sheets of their own, `herb_<sheet>`, `512×512` with an albedo and normal `.avif` each; a set loads those its habits need, into one texture for colour and one for relief. `node packages/biome/tools/scans/herbs.mjs [sheet ...]` rebuilds them.

The 64 botanical and mycological scan pictures in `assets/` (32 cells, each `256×256` with an albedo and normal `.avif`; `ASSETS.md` says where each came from) ship with the package. Only the cells needed by the active `species` list are fetched and decoded (once per cell per page) into shared `DataArrayTexture`s (`256×256×K` on `"full"`, `128×128×K` on `"half"`). Sets sharing the same resolution and cell subset share those GPU textures, the last instance to be disposed disposes them, and an instance made after that rebuilds them from the cached pixels with no second fetch. Until they arrive, plants draw with procedural `128×128×K` array layers. `flora.ready` settles when the photographs are in, and `scans: false` skips loading them.

The scan layers are located with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. In Vite's dev server, exclude the package from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-flora"] }`) so the module stays beside its assets.

The ferns' sheets are fifteen more files (`fern_*.avif`, three a species, about 330 KB a species), fetched only for the fern species in the list; `node packages/biome/tools/scans/ferns.mjs` rebuilds them, and `src/fernOutline.ts` with them.

To rebuild the scan pictures from their raw inputs, run `node packages/biome/tools/scans/build.mjs --only flora`, which writes them here.

## Install

From npm, alongside the host's own `three` (a peer, r187):

```bash
pnpm add webgpu-flora three@^0.187.0
```

`packFlora` and `readFlora` are new in 0.2.0; `parseFloraSpecies`, `checkFloraSpecies` and `FLORA_SPECIES_RULES` in 0.3.0; the `herbaceous` season mode in 0.4.0 (a preset written for 0.4.0 that uses it is refused by 0.3.0). `pinnate` is a leaf form code, 0 to 2 (2 is an undivided strap frond, as on hart's-tongue); it was described as 0 or 1 before. The smallest working host is [examples/ferns-on-a-bank](../../examples/ferns-on-a-bank), and `pnpm consumer:flora` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source. With other libraries: [examples/ferns-around-an-outcrop](../../examples/ferns-around-an-outcrop) and [examples/woodland-by-hand](../../examples/woodland-by-hand), and the reading order in the [workspace README](../../README.md#reading-order).

## Known gaps

Found comparing species with their reference plates in the lab (December 2026), and fixed in 0.4.0:

- **Heather bloomed as lavender.** In full bloom the whole cushion turned an even purple. Now the flowers sit in spikes along the upper part of the outer shoots, and the rest of the shoot stays green.
- **Ferns stayed up in winter, and jumped at the new year.** Lady fern, royal fern and bracken now use the `herbaceous` mode: they unfurl from late April, turn from September, collapse in October and November, and lie brown at an eighth of their height until spring. `deciduous` plants (bilberry, foxglove, cloudberry) keep their winter size, and their autumn colour, until they leaf out, instead of jumping from 60% to 38% of their size, and from brown to green, on January 1. A test checks every mode runs through the new year without a jump.
- Chanterelle and fly agaric follow their season well: none in April, a few in June, a flush in September.

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated. Those named `herb_*` are not dedicated yet (`ASSETS.md`); the others are CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
