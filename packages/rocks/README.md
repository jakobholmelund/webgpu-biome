# Rocks

Rocks for three.js on WebGPU, written in TSL: 14 lithologies across four archetypes. Erratic boulders, cliff slabs, talus, and cobble beds, with photographed granite, slate, sandstone, limestone, basalt, and moss. A compute pass culls and sizes them on the graphics card. A deterministic scatterer places them on a host's terrain and reports where they cover the ground and where they shelter it.

It was developed inside [webgpu-biome](../biome), which still uses it for its forest floors, cliffs, and Rock Studio. It imports only `three`.

## The contract

```ts
import { ROCK_SPECIES, ROCK_STRIDE, createRocks } from "webgpu-rocks";

const species = [ROCK_SPECIES.graniteErratic];
const instances = new Float32Array(ROCK_STRIDE);
//            x  y            z  species height                    radius                     yaw  seed
instances.set([0, groundAt(0, 0), 0, 0, species[0].height, species[0].radius, 0.6, 17]);

const rocks = createRocks({ instances, species, world: { ground: (xz) => groundHeightNode(xz) } });
scene.add(rocks.object);
// each frame, before rendering:
rocks.update(renderer, camera);
// when done:
rocks.dispose();
```

- **Placements** are packed rows of `ROCK_STRIDE` (8) floats: `[x, y, z, speciesIndex, height, radius, yaw, seed]`. `speciesIndex` points into the `species` list you pass. The base sinks `species.embed` of its height below `y`.
- **Species** are plain data (`ROCK_SPECIES`, `ALL_ROCK_SPECIES`): size, embed, colours, which scan layer, and how far away each one is drawn.
- **World** hooks are TSL functions of a place, and each one is optional. `ground(xz)` is the terrain height, which gives each stone a soil-and-moss collar where it meets the ground. `sun`, `sky`, and `tint` let a host's shade and canopy darken the rock. `air` applies the host's haze.
- **Environment** (`rocks.environment`) holds the sun direction and tints, moss, lichen, wetness, snow, and water level.
- **Scatter.** `scatterRocks({ ... })` places outcrops, cliff contours, talus feet, or streambeds on a site sampler you provide. It returns the packed `instances` and two 1 m grids: `rockCoverGrid`, where rock covers the ground, and `haloGrid`, the moisture and shelter around boulders and cliffs. The rendering library does nothing with either grid. A host decides what they mean: [webgpu-biome](../biome) keeps grass off covered cells and favours ferns in the halo.
- **Depth.** `rocks.depthGroup` holds matching hulls of the cliffs and erratics for a host's depth or occlusion prepass.

## Assets

The 12 scan pictures in `src/assets/` (6 layers, each with albedo and normal) ship with the package. They load once per page into two shared `DataArrayTexture`s, and every `createRocks` instance, as well as biome's ground, samples the same pair. Until they arrive, rocks draw with flat placeholders. `rocks.ready` settles when the scans are in, and `scans: false` skips loading them.

The scans are located with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. In Vite's dev server, exclude the package from dependency pre-bundling (`optimizeDeps: { exclude: ["webgpu-rocks"] }`) so the module stays beside its assets.

To rebuild the scans from their raw inputs, run `node packages/biome/tools/scans/build.mjs --only rocks`, which writes them here.

## Install

It is not on a registry yet. Pack it from the workspace and install the tarball, alongside the host's own `three` (a peer, r187):

```bash
pnpm --filter webgpu-rocks pack --pack-destination <dir>
pnpm add <dir>/webgpu-rocks-0.0.0.tgz three@^0.187.0
```

The smallest working host is [examples/rock-on-slope](../../examples/rock-on-slope), and `pnpm consumer:rocks` checks it against the packed tarball. Inside the workspace, the package resolves to its TypeScript source.

## Known gaps

- The renderer culls and sizes by the camera's local `position` and raw field of view, so a camera inside a moved parent, or with zoom, is culled around the wrong place ([project review](../biome/docs/PROJECT_REVIEW.md)).
- The shared scan textures last for the whole page. Disposing every instance leaves them loaded.
- There is no standalone rocks lab yet. Rock Studio is a view of biome's lab (`pnpm lab:rocks`).

## Licence

The code is MIT (`LICENSE`). The pictures in `assets/` are AI-generated and CC0 1.0 Universal (public domain), dedicated by their owner; `ASSETS.md` lists each one, what it was made from, and the prompt it was generated with.
