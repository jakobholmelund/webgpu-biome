# Changelog

Changes in `webgpu-grass`, newest first. "Unreleased" is what this repository has and npm's 0.2.7 does not.

## Unreleased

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
