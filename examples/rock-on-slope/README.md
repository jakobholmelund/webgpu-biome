# Rock on a slope

One granite erratic from `webgpu-rocks` on a 14° hillside, in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-rocks`), and it checks that the packed library and its 12 scan pictures work outside the workspace.

[src/main.ts](./src/main.ts) shows what the host owns:

- **The placement.** One row of `ROCK_STRIDE` floats, with each slot named.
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
