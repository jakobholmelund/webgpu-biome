# Rocks

Rocks for three.js on WebGPU, written in TSL: 14 lithologies across four archetypes. Erratic boulders, cliff slabs, talus, and cobble beds, with photographed granite, slate, sandstone, limestone, basalt, and moss. A compute pass culls and sizes them on the graphics card. A deterministic scatterer places them on a host's terrain and reports where they cover the ground and where they shelter it.

It was developed inside [webgpu-biome](../biome), which still uses it for its forest floors, cliffs, and Rock Studio. It imports only `three`.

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

## The contract

- **Placements** are packed rows of `ROCK_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `packRocks` writes them from named fields; `scatterRocks` writes them for large scenes. `speciesIndex` points into the `species` list you pass. The base sinks `species.embed` of its height below `y`.
- **Species** are plain data (`ROCK_SPECIES`, `ALL_ROCK_SPECIES`): size, embed, colours, which scan layer, and how far away each one is drawn.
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

`packRocks`, `readRock` and `acquireRockScanArrays` are new in 0.2.0. The smallest working host is [examples/rock-on-slope](../../examples/rock-on-slope), and `pnpm consumer:rocks` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source. With other libraries: [examples/ferns-around-an-outcrop](../../examples/ferns-around-an-outcrop) and [examples/woodland-by-hand](../../examples/woodland-by-hand), and the reading order in the [workspace README](../../README.md#reading-order).

## Known gaps

- There is no standalone rocks lab yet. Rock Studio is a view of biome's lab (`pnpm lab:rocks`).

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated and CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
