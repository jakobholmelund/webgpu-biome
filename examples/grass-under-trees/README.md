# Grass under trees

Oaks and beeches standing in a meadow, with the shade of their crowns falling on the grass and on the ground, from `webgpu-trees` and `webgpu-grass` installed as packages.

The two libraries meet at one function. [src/main.ts](./src/main.ts) shows each step:

1. **The trees bake their shade.** `trees.bakeShade({ x0, z0, width, depth, cell })` works out, on the CPU, how much of the sun reaches each cell of an area past the crowns. `trees.sunAt(xz)` reads it back in a shader: 1 in the open, less under a crown.
2. **The grass takes it as its sunlight.** `createGrass({ ..., world: { sun: (xz) => trees.sunAt(xz) } })`. Grass asks `world.sun` for every leaf it lights, in its compute pass and its fragment shader.
3. **The host's ground takes it too.** The grass library leaves the world's light to the host's own ground: `grass.light(normal)` is the slope's light only. The example multiplies the ground's colour by `mix(shadeTint, grass.light(normal), trees.sunAt(xz))`, so ground and grass darken together under the crowns.
4. **One sun for both.** Each frame the host copies the same direction into `trees.environment.sun` and `grass.environment.sun`, and bakes the shade again when the sun has moved more than a degree.

This is direct shade: where the sun is blocked now. It is not the daily *shelter* field that [webgpu-biome](../../packages/biome) works out for habitat (how much of a day's light a place gets, which decides where shade-loving plants grow). A game wants the first for lighting; a host that also places plants by shade wants the second too.

## Settings

From the page's address: `?hour=9` (a fixed hour, 6 to 18), `?shade=0` (the grass and ground ignore the trees, to compare), `?speed=4` (the day passes faster), `?angle=1.2&eye=16` (stand still, at that bearing and height, to see the shade from above).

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
pnpm consumer:grass-under-trees
```

It packs both libraries, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the libraries is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
