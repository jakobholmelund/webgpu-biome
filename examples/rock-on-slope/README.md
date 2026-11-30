# Rock on a slope

One granite erratic from `webgpu-rocks` on a 14° hillside, in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-rocks`), and it checks that the packed library and its 12 scan pictures work outside the workspace.

[src/main.ts](./src/main.ts) shows what the host owns:

- **The placement.** `packRocks([{ x, z, species, scale, yaw, sink, seed }], species, heightAt)`: named fields, packed into the rows `createRocks` reads. Given the ground, it seats the stone on the slope as `scatterRocks` would.
- **The settings.** Scale, turn, how far the stone is sunk, and how wet it is come from the page's address: try `?scale=1.6&yaw=2&sink=0.2&wet=0.8`.
- **The terrain.** The same height function serves on the CPU, to stand the boulder and walk the camera, and in TSL, as `world.ground`, so the stone gets a soil-and-moss collar where it meets the hillside.
- **The ground mesh.** It is lit by the same sun as the rock (`rocks.environment.sun`).
- **The frame loop.** It calls `rocks.update(renderer, camera)` before each render, and `rocks.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-rocks` from Vite's dev-time dependency pre-bundling, so the package's `new URL("./assets/…", import.meta.url)` keeps pointing at its pictures.

## Run it against the packed library

From the workspace root:

```bash
pnpm consumer:rocks
```

This packs `webgpu-rocks` and installs it into a copy of this folder outside the workspace. It type-checks, builds under `/consumer/rocks/`, and checks that the 12 scans are in the build. It then prints the command that serves it.
