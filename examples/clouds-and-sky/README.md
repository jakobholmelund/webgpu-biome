# Clouds and sky

A live volumetric sky from `webgpu-clouds` in a plain three.js WebGPU scene: nine named weathers with smooth transitions, a 24-hour clock through dusk, moon, and stars, crepuscular light shafts, cloud-shaded sunlight, and sky reflections via `scene.environmentNode`. The app imports only installed packages (`three` and `webgpu-clouds`).

[src/main.ts](./src/main.ts) shows the setup:

- **Three-line sky.** `addSky(renderer, scene, camera, ...)` adds the volumetric sky dome, a cloud-shaded `DirectionalLight`, and `scene.environmentNode`, updating automatically in `scene.onBeforeRender`.
- **Weather transitions.** `createWeather("broken")` and `weather.to(next, { over: 4 })` blend smoothly across all nine named weathers (`clear`, `fair`, `broken`, `overcast`, `rain`, `flocks`, `veiled`, `towers`, `storm`).
- **24-hour sky.** `skyOf({ day, hour, latitude })` drives sun, moon, and starfield positions through golden hour, civil/nautical twilight, and moonlit night with automatic eye adaptation.
- **Light shafts.** Toggle crepuscular rays per frame with `shafts: true | false`.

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
pnpm consumer:clouds
```

It packs `webgpu-clouds`, installs the pack in a copy of this folder outside the workspace, type-checks and builds it, and checks that the app and the library share one copy of `three`. With `--keep` after the command it keeps the copy and prints how to serve it.
