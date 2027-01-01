# Changelog

Changes in `webgpu-grass`, newest first. The release on npm before 0.2.8 was 0.2.7.

## Unreleased

### Added

- `show.farStreaks` (`true` by default): persistent world-anchored tile-cached far-meadow grass streaks blended cleanly into the far field so distant and elevated meadows stay lush and continuous out to the horizon without rectangular range cutoffs or per-frame rasterization overhead.
- `WORLD_GRASSES`: 22 new botanical grass and sedge species (52 shipped species total, including coastal marram, pampas, alpine matgrass, bamboo grass, purple moor-grass, sweet vernal, feather grass, blue fescue, and wetland sedges).
- Grass depth & seed-head detail: `awn` and `droop` seed-head shapes, lowered standing-distance threshold for mid-field fullness, lower-quarter wild thatch, and pointed wild-verge tips (`tip: "point"`).
- `grass.setThings` and `grass.setTrail` walker contact parting and slowly recovering footstep trails through meadows.

### Changed

- `look.through`: the colour of the light that comes through a leaf, times the leaf's own. As before by default (`[1.25, 1.4, 0.05]`, which leaves almost no blue and turns a green meadow against the sun yellow); a wild meadow looks truer near `[1.08, 1.24, 0.32]`.
- `look.flowersLie` (0 to 1, 0 by default: as before): a far flower lies in its own plane, tilted as it grew, with the gaps between its petals in its colour and its middle in its own, where it used to face the eye as a disc.
- `look.straw`: the colour of the dead leaves in a sward (`Species.dry`), `#b9ac80` by default as before. That is bleached, and in the blue shade of a low sun it looks like frost; `#97835a` is an old leaf in a green meadow.

## 0.2.8

Nothing you call has been taken away. Grass made with the same options keeps its geometry, colours and seed strips.

### Changed

- `mowStripes()` returns a `CourseMower`, which is a `MowStripes` with more on it. A `MowSource` of your own still works: its new methods are optional.
- `GrassTransitions` has a new field, `tuftShare` (1, as before). Code that writes a whole `GrassTransitions` by hand has to add it.
- Placement skips whole tiles that are out of the picture before the compute pass. `viewTiles: false` turns that off.

### Added

- `createGrass({ livingFields })`: optional detail for close pictures and large fields, each part with its own switch. Left out, none of it is built.
- `grass.setImprints`, marks pressed into the turf. It needs `livingFields: { stillwater: true }`.
- `trackSide`, the size of the grid that remembers footprints and trails: 384, 512 or 768 cells (768, as before).
- `WorldLight` takes `wear`, `wearColor`, `groundLight` and `maturity`, all optional.
- Species can say the shape of their seed heads (`seedShape`), drawn with `livingFields`.
