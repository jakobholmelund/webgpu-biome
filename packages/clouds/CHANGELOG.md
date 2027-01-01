# Changelog

Changes in `webgpu-clouds`, newest first.

## Unreleased

### Steps 7–9: dusk, night, stars, shafts, haze, reflections, and public packaging

- **Three-line API & errors:** `addSky(renderer, scene, camera, options)` adds `sky.mesh`, a cloud-shaded `DirectionalLight` driven by `lightOf`, and `scene.environmentNode` (with no `HemisphereLight`), auto-updating via `scene.onBeforeRender` (ignoring shadow/mirror cameras and `compileAsync` duplicate calls). Wired `CloudsError` / `says` across `sky.ts`, `over.ts`, `layer.ts`, and `weather.ts` (including `noScene` after 120 updates and `shadeLate`). Added `createCloudLayer` object-call overload (`wind: { from, speed }`, `coverage`, `renderer`, `form: "banks"`).
- **Async startup & calm resize:** `createSky(renderer, options)` compiles pipelines asynchronously behind `sky.ready` with progress callbacks, and `carry()` preserves gathered history across resizes and quality rung switches.
- **Dusk, night, moon, and stars:** Sun down to −18°, Earth's curved shadow in the atmosphere LUTs and cloud lighting (with a second low-sun volume reaching ground level), automatic eye adaptation (`eyeFor`), smooth sun→moon key-light handoff below −5°, moon disc/phase/maria/terminator, and a lazy-loaded 2,897-star catalog (`ESA/Gaia/DPAC` + Wikidata CC0).
- **Crepuscular shafts, haze, and reflections:** Opt-in `shafts: true` pass (`<= 0.35 ms` at 1080p) shaded into both ground sky and `anywhere` depth-aware haze (`over(..., { haze })`), `visibility` parameter in air, and a sliced 1024×512 equirectangular environment map (`reflections: true`) exposing `sky.environment` and `sky.ambient(normal)`.
- **Adaptive quality:** `quality: "auto"` starting at `high` (4 ms budget) using TBDR-safe timestamp ring with idle-clock normalization and no-timestamp fallback, plus `sky.timings`.
- **Packaging & playground:** Added `/* @__PURE__ */` markers on top-level shader builders, build-time WGSL comment stripping (`tools/strip-wgsl.mjs`), `tools/pack-check.mjs`, runnable example (`examples/three-lines.html`), public playground (`lab/play.html`), and `yardstick.mjs --publish`.

The first version, 0.1.0. What it holds was in two other libraries before:

- `createVolumetricSky`: the sky of `webgpu-biome`, until now `createEndlessVolumetricSky` there. New are `shade(light)`, which lets a `DirectionalLight` come through the clouds to all that it lights, `transmission(position)` and `color(direction)` for materials of your own, and `CLEAR_DAY` to start from.
- `createCloudLayer`: the clouds of `webgpu-stage`, which still offers them under the same name. New is `form: "domes"`: fair-weather clouds with a flat base and a round top. Without it the picture is the same as before.

In the sky the domes are lit by the sun, by the sky over them and by the land under them, and each light soaks into a cloud by how much of it lies in the way. That is fitted to an exact picture of the same clouds, which `tools/yardstick.mjs` draws. `land` is the land's colour, `cloudLight` how much of the sun they get.

With `anywhere: true` the sky's clouds stand in the scene and can be seen from among them and from above: `over(color, depth)` puts them before, round and behind what a `pass()` has drawn, once for each camera. `air(direction)` is the sky without them, for a haze.

Under a low sun the domes shade one another, however far apart: the way to the sun is kept in a map of its own. Their shadow on the land has dots of 16 m near the eye and lies still on it: it goes with the clouds, and neither a new frame nor the camera's travel makes it crawl. With `depth` in `frame`, clouds behind hills and woods are drawn only now and then.

Near domes have lumps and shreds down to about 8 m, and a crisp, frayed rim. Each dot of the sky's picture is made of rays of its own, none of them spread over its neighbours, and what it keeps from earlier frames follows the camera's travel and the wind. Moving fast the picture still softens a little.

- Cloud kinds (`CLOUDS`: `heaps`, `tall`, `rolls`, `deck`, `sheet`, `rain`), thin middle sheets (`middle`: altocumulus flocks, rows, cobbles, even altostratus) and high ice veils (`ice`) with a 22-degree halo.
- Placed towers and thunderclouds (`storms`, up to 4) baked from spheres into volumes with a sheared fibrous anvil, overshooting top, feeder towers, per-storm variation, and storm shadows beyond the local shadow map.
- Shader variants per sky (`fair`, `low`, `grey`, `tall`, `mixed`, `all`) compiled ahead in the background so fair weather pays nothing for unused features.
- Named weathers (`WEATHERS`: `clear`, `fair`, `broken`, `overcast`, `rain`, `flocks`, `veiled`, `towers`, `storm`), `SKIES` pairings, and pure smooth transitions with `createWeather` / `weather.to(next, { over })`.
- Rain curtains and lightning flashes applied as a last pass after temporal history (with depth occlusion for `anywhere: true`), `sky.rain(position)` TSL query, pure CPU `rainAt` / `weather.rainAt`, deterministic `flashesBetween` / `thunderAfter`, `flashes` (0 to 1), `onFlash`, and a real-time flash limiter (at least 1 s between flashes by default, never more than 3 in a real second, single smooth envelope without multi-stroke flicker).
