# Ferns on a bank

A lady fern at the foot of a woodland bank, with heather, bluebells, and chanterelles scattered around it, in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-flora`), and it checks that the packed library and its botanical atlas work outside the workspace.

[src/main.ts](./src/main.ts) shows what the host owns:

- **Placement by hand.** `packFlora([{ x, z, species, scale, yaw, seed }], species, heightAt)`: named fields for the fern, packed into the rows `createFlora` reads, standing on the host's ground.
- **The settings.** The fern's size, the day of the year, and the wind speed come from the page's address: try `?size=1.5&day=290&wind=7`, or `?only=1` for the fern alone.
- **Scatter.** A `sampleAt(x, z)` that says what each spot is like: the bank is wetter and more sheltered at its foot, drier and more open at the top. Each species gets a `suitability` rule over those samples. `scatterFlora` is deterministic for a given seed, so the same bank grows the same way every time.
- **The terrain.** The same height function serves on the CPU, for placement and the camera, and in TSL, as `world.height` with its normal.
- **The ground mesh.** It is lit by the same sun as the plants (`flora.environment.sun`).
- **The frame loop.** It calls `flora.update(renderer, camera, time)` before each render, and `flora.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-flora` from Vite's dev-time dependency pre-bundling, so the package's `new URL("./assets/…", import.meta.url)` keeps pointing at its atlas.

## Run it against the packed library

From the workspace root:

```bash
pnpm consumer:flora
```

This packs `webgpu-flora` and installs it into a copy of this folder outside the workspace. It type-checks, builds under `/consumer/flora/`, and checks that the atlas is in the build. It then prints the command that serves it.
