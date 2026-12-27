# Grass patch

A 24 m patch of `webgpu-grass` on a small hill in a plain three.js WebGPU scene: short grass in the middle, long grass around it, and a bare path through. The app imports only installed packages (`three` and `webgpu-grass`).

[src/main.ts](./src/main.ts) shows what the host owns:

- **Terrain.** A height grid that `heightGrid` turns into a source the shaders sample. The app uses the same grid on the CPU, with `heightAt`, to lay its ground mesh and walk the camera.
- **What grows where.** A grid of species rows for `speciesMap`. `NO_GRASS` leaves the ground bare.
- **The ground mesh.** It is coloured with `grass.groundColor(xz)` and lit with `grass.light(normal)`, so the ground meets the leaves without a seam.
- **The frame loop.** It calls `grass.update(renderer, camera, time, lookAt)` before each render, and `grass.dispose()` at teardown.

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
pnpm consumer:grass
```

It packs `webgpu-grass`, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that the app and the library share one copy of `three`. With `--keep` after the command it keeps the copy and prints how to serve it.
