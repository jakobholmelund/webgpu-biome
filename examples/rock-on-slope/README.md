# Rock on a slope

One granite erratic from `webgpu-rocks` on a 14° hillside, in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-rocks`).

[src/main.ts](./src/main.ts) shows what the host owns:

- **The placement.** `packRocks([{ x, z, species, scale, yaw, sink, seed }], species, heightAt)`: named fields, packed into the rows `createRocks` reads. Given the ground, it seats the stone on the slope as `scatterRocks` would.
- **The settings.** Scale, turn, how far the stone is sunk, and how wet it is come from the page's address: try `?scale=1.6&yaw=2&sink=0.2&wet=0.8`.
- **The terrain.** The same height function serves on the CPU, to stand the boulder and walk the camera, and in TSL, as `world.ground`, so the stone gets a soil-and-moss collar where it meets the hillside.
- **The ground mesh.** It is lit by the same sun as the rock (`rocks.environment.sun`).
- **The frame loop.** It calls `rocks.update(renderer, camera)` before each render, and `rocks.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-rocks` from Vite's dev-time dependency pre-bundling, so the package's `new URL("./assets/…", import.meta.url)` keeps pointing at its pictures.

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
pnpm consumer:rocks
```

It packs `webgpu-rocks`, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the library is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
