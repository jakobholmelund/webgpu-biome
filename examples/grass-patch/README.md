# Grass patch

A 24 m patch of `webgpu-grass` on a small hill in a plain three.js WebGPU scene: fairway in the middle, rough around it, and a bare path through. The app imports only installed packages (`three` and `webgpu-grass`). It is the first check that the packed library works outside this workspace.

[src/main.ts](./src/main.ts) shows what the host owns:

- **Terrain.** A height grid that `heightGrid` turns into a source the shaders sample. The app uses the same grid on the CPU, with `heightAt`, to lay its ground mesh and walk the camera.
- **What grows where.** A grid of species rows for `speciesMap`. `NO_GRASS` leaves the ground bare.
- **The ground mesh.** It is coloured with `grass.groundColor(xz)` and lit with `grass.light(normal)`, so the ground meets the leaves without a seam.
- **The frame loop.** It calls `grass.update(renderer, camera, time, lookAt)` before each render, and `grass.dispose()` at teardown.

## Run it against the packed library

From the workspace root:

```bash
pnpm consumer:grass
```

This packs `webgpu-grass` and copies this folder to a temporary directory outside the workspace. It installs the tarball there, then type-checks and builds under `/consumer/grass/`. Finally, it checks that the installed package has no workspace paths and that the app and the library share one copy of `three`. It prints the command that serves the build.

The `webgpu-grass` version in [package.json](./package.json) is what an app would write once the package is published. Inside the workspace it is not installed, and the check replaces it with the tarball.
