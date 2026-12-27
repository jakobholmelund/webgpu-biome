# A small woodland by hand

Trees, grass, rocks and flora composed by hand on one terrain, under one sun, seen by one camera in one frame loop, from the four libraries installed as packages. It is meant to be read, and copied into a game.

[src/main.ts](./src/main.ts) builds the scene in the order a host has to follow, because each step uses what the one before it worked out:

1. **Trees.** Where they stand, and (on the CPU, from their positions and crown radii) where their crowns cover the ground. `trees.bakeShade` then works out the shade on the GPU side.
2. **Rocks.** An outcrop on the knoll from `scatterRocks`, kept off the trees' roots. Its `rockCoverGrid` and `haloGrid` say where rock covers the ground and where it shelters it.
3. **Flora.** `scatterFlora` with a site sampler that knows the canopy and the rocks' halo. Bluebells and anemones grow under the crowns, lady ferns in the rocks' shelter, bracken and foxgloves along the wood's edge, and nothing on bare rock. Bracken keeps turf off the ground under it (`suppressesTurf`, read back from `turfSuppressGrid`). One fern is placed by hand with `packFlora`.
4. **Grass.** What grows where, from all of the above. None under the crowns, on rock, or under bracken: there the ground shows leaf litter (`grass.look.bare`). A mown ride crosses the meadow. Grass, rocks and flora all take the trees' shade as their sunlight (`world.sun: (xz) => trees.sunAt(xz)`).
5. **The host's ground.** The grass's colour, lit as the grass is, under the same shade.

Each frame calls every library's `update` against the same camera, then renders once. Teardown calls each library's `dispose`.

## What to read next

The same kind of scene as a single high-level call is [webgpu-biome](../../packages/biome)'s `createBiome()`: a recipe solves where everything grows (soil, canopy, succession) and wires the same hand-offs. This example is the manual version, for a host that places its own trees and wants to own each rule.

## Settings

`?hour=10` (the sun's hour, 6 to 18), `?angle=2&eye=14` (stand still, up high).

## Run it

Copy this folder anywhere, and in it:

```bash
pnpm install
pnpm dev
```

Then open the address it prints in a browser with WebGPU.

## For work on the libraries

The versions in [package.json](./package.json) are this repository's, and npm has them once they are released. To try the example with the libraries as they are here, run this in the repository's root:

```bash
pnpm consumer:woodland-by-hand
```

It packs all four libraries, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the libraries is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
