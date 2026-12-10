# Rocks

Rocks for three.js on WebGPU, written in TSL: 14 lithologies across four archetypes. Erratic boulders, cliff slabs, talus, and cobble beds, with photographed granite, slate, sandstone, limestone, basalt, and moss. A compute pass culls and sizes them on the graphics card. A deterministic scatterer places them on a host's terrain and reports where they cover the ground and where they shelter it.

It was developed inside [webgpu-biome](../biome), which still uses it for its forest floors, cliffs, and Rock Studio. It imports only `three`. Its own lab is `pnpm lab:rocks` (see [Your own species](#your-own-species)).

## Your first rock

One granite erratic on a slope, in a scene you already have. [examples/rock-on-slope](../../examples/rock-on-slope) is this, runnable.

```ts
import { ROCK_SPECIES, createRocks, packRocks } from "webgpu-rocks";

// Your terrain's height, on the CPU (to place the stone) and in TSL (for the collar where it meets the ground).
const groundAt = (x: number, z: number) => 0.25 * x;
const species = [ROCK_SPECIES.graniteErratic];

const instances = packRocks(
  [{ x: 0, z: 0, species: species[0], scale: 1.2, yaw: 0.6, sink: 0.05, seed: 17 }],
  species,
  groundAt, // seats the stone on the slope: its uphill side buried, its downhill side not floating
);
const rocks = createRocks({ instances, species, world: { ground: (xz) => xz.x.mul(0.25) } });
rocks.environment.wetness = 0.4; // 0 dry .. 1 streaming
scene.add(rocks.object);

// Each frame, before rendering:
rocks.update(renderer, camera);
// When done:
rocks.dispose();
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

## Your own species

A species is plain data, so a preset is a JSON file of one (or a list of up to 16). Start from a shipped one in the lab, change it, and export it:

```bash
pnpm lab:rocks    # in the workspace, then open http://localhost:5176/lab/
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

The lab's MCP server (`webgpu-rocks` in the workspace's `.mcp.json`) lets an assistant do the same: `list_rock_species`, `get_rock_species`, `validate_rock_preset`, `preview_rock_preset` (shown in the open lab) and `capture_rock_views` (pictures of the asked views, with the reference plate if asked). It checks a preset with the same `parseRockSpecies` before sending it, and the lab's dev server checks it again.

## The contract

- **Placements** are packed rows of `ROCK_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `packRocks` writes them from named fields (aligning cliffs downslope when `yaw` is omitted on a slope); `scatterRocks` writes them for large scenes; `courseRocks` builds a hole index table for multi-hole courses alongside `rocks.showRocks(which)`, `rocks.setInstances(instances, species?)`, and `rocks.moved()`.
- **Unified pipelines & memory.** `createRocks` runs 2 compute passes (`rocks-reset`, `rocks-cull`) and 2 unified indirect multi-draw render meshes (`rocks-mesh`, `rocks-depth`) across 2 LOD tiers, 4 lithology cliff shapes (`bedded`, `foliated`, `columnar`, `massive`), and seeded variants (`variants?: number`). Vertex attributes (`normal`, `uv`, `aRockPart`, 16-bit indices) use half precision by default (`vertices?: "half" | "full"`), and CPU staging arrays/pixels are released on GPU upload. Call `createRocksStandIn(options)` to precompile identical render shaders ahead of scene population.
- **Looks, runtime styles & presets.** `look?: "stylized" | "painterly" | "sculpted" | "real"` (default `"real"`) selects initial shading constants in `rocks.style`, which can be mutated each frame and checked with `checkRockStyle`. `ROCK_PRESETS` (`desktop`, `phone`) and `applyRockPreset(rocks, preset)` tune `detail` (`rangeScale`, `densityScale`, `minScreenPx`, `lodDistance`). The lab exposes `#look-seg` (`?look=`) and `#preset-seg` (`?preset=`).
- **CPU collision.** `extractRockTrianglesCpu` and `createRockCollider` provide deterministic `heightAt`, `querySphere`, and `raycast` queries over placed outcrops, cliffs, and talus matching the GPU vertex placement.
- **World** hooks are TSL functions of a place, and each one is optional. `ground(xz)` is the terrain height, which gives each stone a soil-and-moss collar where it meets the ground. `sun`, `sky`, and `tint` let a host's shade and canopy darken the rock. `air` applies the host's haze.
- **Environment** (`rocks.environment`) holds the sun direction and tints, moss, lichen, wetness, snow, and water level.
- **Scatter.** `scatterRocks({ ... })` places outcrops, cliff contours, talus feet, or streambeds on a site sampler you provide. It returns the packed `instances` and two 1 m grids: `rockCoverGrid`, where rock covers the ground, and `haloGrid`, the moisture and shelter around boulders and cliffs. The rendering library does nothing with either grid. A host decides what they mean: [webgpu-biome](../biome) keeps grass off covered cells and favours ferns in the halo.
- **Depth.** `rocks.depthGroup` holds matching hulls of the cliffs and erratics for a host's depth or occlusion prepass.

## Assets

The 12 scan pictures in `assets/` (6 layers, each with albedo and normal) ship with the package; `ASSETS.md` says where each came from. They are fetched and decoded once per page, into two `DataArrayTexture`s that every `createRocks` instance shares. The last instance to be disposed disposes them, and an instance made after that has them made again from the decoded pixels, with no second fetch. Anything else drawn with them, such as a host's ground, holds them the same way through `acquireRockScanArrays()` and its `release()`. Until they arrive, rocks draw with flat placeholders. `rocks.ready` settles when the scans are in, and `scans: false` skips loading them.

The scans are located with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. In Vite's dev server, exclude the package from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-rocks"] }`) so the module stays beside its assets.

To rebuild the scans from their raw inputs, run `node packages/biome/tools/scans/build.mjs --only rocks`, which writes them here.

## Install

From npm, alongside the host's own `three` (a peer, r187):

```bash
pnpm add webgpu-rocks three@^0.187.0
```

`packRocks`, `readRock` and `acquireRockScanArrays` are new in 0.2.0; `parseRockSpecies`, `checkRockSpecies` and `ROCK_SPECIES_RULES` in 0.3.0. The smallest working host is [examples/rock-on-slope](../../examples/rock-on-slope), and `pnpm consumer:rocks` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source. With other libraries: [examples/ferns-around-an-outcrop](../../examples/ferns-around-an-outcrop) and [examples/woodland-by-hand](../../examples/woodland-by-hand), and the reading order in the [workspace README](../../README.md#reading-order).

## Known gaps

Found comparing species with their reference plates in the lab (December 2026), and fixed in 0.3.0:

- **Moss** now covers a share of the stone set by the species' `mossAffinity` times `environment.moss` (0 to 2): a low affinity leaves moss in the deepest pockets and shaded ledges only, a high one covers most of the top. It used to cover nearly every upward face of every species, more or less strongly.
- **The ground collar** is at most a fifth of the stone's height (up to 0.38 m), and soil-coloured unless moss is about. A low cobble bed used to be all collar, and moss-green.
- **Crags** are steep-sided blocks with a level, broken crest, bedding benches and vertical clefts, where they were rounded domes. Basalt crags (lithology layer 4) show columnar joints about half a metre across, up their faces and across their tops.

Fixed in 0.3.1: basalt drew near black. Its scan was generated charcoal-black (mean linear luminance 0.020, where basalt reflects about 0.08) and very contrasty; the build now tones it (`ASSETS.md`), the columnar basalt crag's colour is a realistic dark grey (`#5b5a56`), and a scan darker on average than its species' colour is lifted to it when drawn (each layer's mean is measured from the decoded pixels: `RockScanArrays.meanLuminance`).

Resolved: the crag generator now differentiates all 4 lithology cliff shapes (`bedded`, `foliated`, `columnar`, `massive`) with hillside-anchored rear flanks, slope-aligned downslope `packRocks` yaw, 3 seeded variants per form, and 2-tier LOD meshes.

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated and CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
