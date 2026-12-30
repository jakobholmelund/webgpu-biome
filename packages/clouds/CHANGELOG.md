# Changelog

Changes in `webgpu-clouds`, newest first.

## Unreleased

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
