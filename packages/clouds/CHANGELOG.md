# Changelog

Changes in `webgpu-clouds`, newest first.

## Unreleased

The first version, 0.1.0. What it holds was in two other libraries before:

- `createVolumetricSky`: the sky of `webgpu-biome`, until now `createEndlessVolumetricSky` there. New are `transmission(position)` and `color(direction)` for materials, and `CLEAR_DAY` to start from.
- `createCloudLayer`: the clouds of `webgpu-stage`, which still offers them under the same name. New is `form: "domes"`: fair-weather clouds with a flat base and a round top. Without it the picture is the same as before.
