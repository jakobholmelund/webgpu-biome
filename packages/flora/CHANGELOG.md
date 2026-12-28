# Changelog

Changes in `webgpu-flora`, newest first. The release on npm before 0.5.0 was 0.4.0.

## Unreleased

### Fixed

- The first picture comes seconds sooner where the browser has not drawn the plants before: which leaf picture a point takes was worked out anew at every use, and is now worked out once. The program for the leaves is a tenth of its size.
- Black specks at the seams of petals (wood anemone, ramsons, rock rose) are gone.

## 0.5.0

### Changed, and may need work in your code

- The plants' pictures are an array of layers instead of one sheet. `loadFloraScanAtlases()` gives `THREE.DataArrayTexture`s, not `DataTexture`s, and says which cells it holds in `cells`.
- `FLORA_SCAN_CELL` is 256 (it was 512) and `FLORA_ATLAS_CELL` 128 (it was 256). The atlas is 8 by 4 cells (it was 4 by 2), and the numbers in `FLORA_ATLAS_CELLS` changed: use its names, not numbers of your own.

If you only call `createFlora` and `scatterFlora`, these do not concern you.

### Changed

- Each kind of plant has two shapes instead of one. `variants` sets how many, 1 to 3.
- A scene may have 96 species (it was 32).
- One warning in the console when the graphics device lacks `indirect-first-instance`, without which some plants are not drawn.

### Added

- 55 species, 83 in all: herbs and wild flowers, water plants, shrubs, cacti and other plants of dry land, and plants of the tropics. They are in `FLORA_SPECIES` by name and in the list `HERB_FLORA_SPECIES`. `ALL_FLORA_SPECIES` still holds the first 28.
- `createFlora({ photographed: true })`: fern fronds built from pictures of single leaflets, and a foxglove of modelled leaves and bells. Left out, ferns and foxgloves keep their simple shapes. The pictures are AI-generated; `ASSETS.md` has the list.
- `look`: `"real"` (the default, as before), `"sculpted"`, `"painterly"` and `"stylized"`, with `flora.style` to adjust it.
- `quality`, `vertices` and `scans: "half"`, for less memory and fewer triangles.
- `flora.setInstances` with `capacity`, to replace the plants of a running scene, and `flora.setThings`, `setTrail`, `setStir` and `setForces`, for what pushes them aside.
- `plainPlant`: a plant as plain triangles and pictures, to export.
