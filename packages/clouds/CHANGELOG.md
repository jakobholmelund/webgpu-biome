# Changelog

Changes in `webgpu-clouds`, newest first.

## Unreleased

The first version, 0.1.0. What it holds was in two other libraries before:

- `createVolumetricSky`: the sky of `webgpu-biome`, until now `createEndlessVolumetricSky` there. New are `transmission(position)` and `color(direction)` for materials, and `CLEAR_DAY` to start from.
- `createCloudLayer`: the clouds of `webgpu-stage`, which still offers them under the same name. New is `form: "domes"`: fair-weather clouds with a flat base and a round top. Without it the picture is the same as before.

In the sky the domes are lit by the sun, by the sky over them and by the land under them, and each light soaks into a cloud by how much of it lies in the way. That is fitted to an exact picture of the same clouds, which `tools/yardstick.mjs` draws. `land` is the land's colour, `cloudLight` how much of the sun they get.

With `anywhere: true` the sky's clouds stand in the scene and can be seen from among them and from above: `over(color, depth)` puts them before, round and behind what a `pass()` has drawn, once for each camera. `air(direction)` is the sky without them, for a haze.

Near domes have lumps and shreds down to about 8 m, and a crisp, frayed rim. Each dot of the sky's picture is made of rays of its own, none of them spread over its neighbours, and what it keeps from earlier frames follows the camera's travel and the wind. Moving fast the picture still softens a little.
