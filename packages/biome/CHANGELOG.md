# Changelog

Changes in `webgpu-biome`, newest first. The release on npm before 0.2.0 was 0.1.2.

## Unreleased

### Changed

- The volumetric sky is a library of its own now, `webgpu-clouds`, which this package depends on and installs. `createEndlessVolumetricSky` and all that belongs to it are still exported here. The `towers` differ a little from 0.2.0: they lean before the wind to a limit (after an hour they were all slices), and their light and their shadow come from the same cloud as the picture. For both kinds a wind that turns carries the clouds on from where they are, and the sun's disc is drawn sharp. An app's Vite settings need no change.
- The ready grounds `spruceFloor` and `pineFloor`, and what `floorUnder` makes for conifers, are about half as strong in colour: dry needles are a greyish, dark reddish brown, with more moss under spruces. `rustyNeedles(recipe)` puts the orange of 0.2.0 back.
- Stones that a ground recipe draws with a picture of rock have its grain along their own length. Until now the grain of every stone in a ground ran one way, which showed in banded rock. The same recipe and seed come out a little otherwise where they have such stones; `grain: "ground"` on a `stones` fall gives them as they were.

### Added

- `webgpu-clouds` integration in Made Places and the public site: nine named weathers (`clear` through `storm`), per-frame crepuscular light shafts, full 24-hour dusk/moon/starfield lighting, a live `Customize` drawer (`Deal another`, `Copy link`, `Take home (.json)`), a front-page "Make your own place" launcher, and the `/clouds` showcase page.
- Tile-active far foliage (`farMode: "leaves"` on `ultra`/`high`, with `"hybrid"` fallback for shadow and water reflection passes) and persistent tile-cached `farStreaks` wired into the grove and places, plus walker contact parting and recovering footstep trails through grass and flora.
- Upgraded jungle vines (`vines.ts`): double-sided curved botanical leaf sprays with sunlit backlit translucency, feathered hanging moss / beard-lichen curtains, and leafy cliff climbers draping the north waterfall wall.
- Studio shelves expanded to all 134 plants (including a dedicated `Fungi and lichens` shelf) and all 58 scanned rocks, modular cliff walls, hero rock formations, and deadwood.
- Made Places opt-in steering additions (keeping all 24 approved daytime seeds bit-identical): standalone standing monoliths, richer valley mist (`mist` up to `2`), and opt-in `cliff`, `arch`, `pinnacle`, `cave`, `log`, and `roots` stone kinds.
- `rustyNeedles`.
- `GroundScans.colorOf`: one look at a layer's colour and height, for what stands in the ground and has some of it on.
- `createGroundLitter`: `kinds` picks what is strewn, `pebbles` is a new kind, and `rock` gives its colours. Left out, it strews what it did.
- `createEndlessVolumetricSky({ clouds: "domes" })`: fair-weather clouds with a flat, dark base and a lumpy top, many small ones toward the horizon, and fibres of ice high up. They take fewer texture reads a step than the old ones and no fluid pass, and 5 MB more for the weather map, which is made once at the start. The default is still `"towers"`.
- The volumetric sky is sharper and steadier, of both kinds: what it keeps from earlier frames now follows the camera's travel and the wind, and is dropped at a cut. Near `domes` have fine lumps and frayed rims.
- `transmission(position)` of the volumetric sky: how much of the sun comes through the clouds to a place, for a material. The `domes`' shadow is finer and does not crawl; what `beerShadowTex` holds of them has another layout than of the towers, so ask `transmission`.
- `depth` in that sky's `update`: the depth of your scene, so that `domes` behind hills and woods are drawn only now and then.
- What `update` of that sky takes besides, all three read by the domes alone: `sunOnClouds` (0 to 1, default 1), how much of the sun still reaches the clouds, for the hour after it has set; `land`, the colour of the land under them, which lights them from below; and `cloudLight` (default 1), how much of the sun they get beside what the blue is drawn with.

## 0.2.0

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
