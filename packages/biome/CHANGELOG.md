# Changelog

Changes in `webgpu-biome`, newest first. "Unreleased" is what this repository has and npm's 0.1.2 does not.

## Unreleased

A scene made with the same options looks different and costs a different amount to draw. Look at yours before you update.

### Changed

- Trees are grown by `webgpu-trees`' new grower. `growthModel: "classic"` gives the old one.
- The detail presets are `ultra`, `high`, `medium` and `low`. The old names are still taken: `balanced` now means `high`, and `fast` means `low`.
- The default is `high`. Unlike the old `balanced` it draws no ambient occlusion, contact shadows, bloom, god rays or mirrored reflections on water; `detail: "ultra"` does.
- The terrain and the sun's shadow are drawn in a new way at `ultra`, `high` and `medium`. `createBiome({ detail: { modes: { terrain: "standard", shadows: "cascade" } } })` gives the old way.
- `BiomeDetail` has new fields: `modes`, `clusters`, `cbt`, `vsm` and `post.groundPom`. Code that writes a whole `BiomeDetail` by hand has to add them; a partial one in `createBiome({ detail })` does not.
- `webgpu-clusters` is a new dependency. It is installed with the package.
- A picture of the ground that fails to arrive is asked for once more before the scene gives up.

### Added

- The recipe `coastRedwood`.
- `createGroundMaker`: ground textures grown from a recipe, or made from a photograph, in a worker.
- `webgpu-biome/take`: plants and rocks as `.glb` files. An entry of its own, so that a build without it does not ship every rock.
- `biome.groundBaked`, a promise for when the ground's pictures are drawn.
- `raiseRange`: a mountain range worn by its rivers.
