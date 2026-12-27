# Ferns on a bank

A lady fern at the foot of a woodland bank, with heather, bluebells, and chanterelles scattered around it, in a plain three.js WebGPU scene. The app imports only installed packages (`three` and `webgpu-flora`).

[src/main.ts](./src/main.ts) shows what the host owns:

- **Placement by hand.** `packFlora([{ x, z, species, scale, yaw, seed }], species, heightAt)`: named fields for the fern, packed into the rows `createFlora` reads, standing on the host's ground.
- **The settings.** The fern's size, the day of the year, and the wind speed come from the page's address: try `?size=1.5&day=290&wind=7`, or `?only=1` for the fern alone.
- **Scatter.** A `sampleAt(x, z)` that says what each spot is like: the bank is wetter and more sheltered at its foot, drier and more open at the top. Each species gets a `suitability` rule over those samples. `scatterFlora` is deterministic for a given seed, so the same bank grows the same way every time.
- **How ferns are drawn.** `photographed: true` builds their fronds from pictures of single leaflets. Without it they are drawn in simpler shapes, for less work.
- **The terrain.** The same height function serves on the CPU, for placement and the camera, and in TSL, as `world.height` with its normal.
- **The ground mesh.** It is lit by the same sun as the plants (`flora.environment.sun`).
- **The frame loop.** It calls `flora.update(renderer, camera, time)` before each render, and `flora.dispose()` at teardown.

[vite.config.ts](./vite.config.ts) excludes `webgpu-flora` from Vite's dev-time dependency pre-bundling, so the package's `new URL("./assets/…", import.meta.url)` keeps pointing at its pictures.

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
pnpm consumer:flora
```

It packs `webgpu-flora`, installs the packs in a copy of this folder outside the workspace, type-checks and builds it, and checks that every picture of the library is in the build. With `--keep` after the command it keeps the copy and prints how to serve it.
