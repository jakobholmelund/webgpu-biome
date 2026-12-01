# One tree

One oak from `webgpu-trees`, in the realistic look with photographed bark and leaves, standing in a meadow in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-trees`), and it checks that the packed library and its photographs work outside the workspace.

[src/main.ts](./src/main.ts) shows what the host owns:

- **The tree on the ground.** Where it stands, plus the four numbers a survey measures: height, crown radius, crown base, and trunk radius. Any you leave out come from the species.
- **The renderer.** It uses `reversedDepthBuffer: true`, so neighbouring leaves don't flicker in depth.
- **Light, wind, and season.** These are set on `trees.environment`. The ground is lit by the same sun as the tree.
- **The frame loop.** It calls `trees.update(renderer, camera, time)` before each render, and `trees.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-trees` from Vite's dev-time dependency pre-bundling, so the package's `new URL("../assets/…", import.meta.url)` keeps pointing at its photographs.

## Run it against the packed library

From the workspace root:

```bash
pnpm consumer:trees
```

This packs `webgpu-trees` and installs it into a copy of this folder outside the workspace. It type-checks, builds under `/consumer/trees/`, and checks that all 204 photographs are in the build. A bundler copies all of them even though the page fetches only the oak's 4. It then prints the command that serves it.
