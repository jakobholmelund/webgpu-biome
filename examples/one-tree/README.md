# One tree

One oak from `webgpu-trees`, in the realistic look, standing in a meadow in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-trees`).

[src/main.ts](./src/main.ts) shows what the host owns:

- **The tree on the ground.** Where it stands, plus the four numbers a survey measures: height, crown radius, crown base, and trunk radius. Any you leave out come from the species.
- **How it is grown and drawn.** `look: "real"` draws bark and leaves from pictures, and `growthModel: "cambium"` is the grower made for that look. Without the two, the library draws its simpler, stylised trees.
- **The renderer.** It uses `reversedDepthBuffer: true`, so neighbouring leaves don't flicker in depth.
- **Light, wind, and season.** These are set on `trees.environment`. The ground is lit by the same sun as the tree.
- **The frame loop.** It calls `trees.update(renderer, camera, time)` before each render, and `trees.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-trees` from Vite's dev-time dependency pre-bundling, so the package's `new URL("../assets/…", import.meta.url)` keeps pointing at its pictures.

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
pnpm consumer:trees
```

It packs `webgpu-trees`, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the library is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
