# Changelog

Changes in `webgpu-rocks`, newest first. The release on npm before 0.4.0 was 0.3.1.

## Unreleased

### Changed

- A stone under `environment.waterLevel` no longer glints: what shines there is the water's surface, over it. `environment.shineUnderWater = 1` gives the old look.

### Added

- `webgpu-rocks/scanned`: `SCANNED_CLIFFS` (`CLIFFS_SHEETS`, `ScannedCliffsName`) — 17 new sculpted cliff walls, hero rock formations, and deadwood assets across 11 AVIF texture triples (58 scanned assets total): 6 modular granite/limestone/sandstone cliff walls & corners (`6–9 m`), 7 hero formations (`rockArch`, `seaStack`, `caveMouth`, `rockPinnacle`, `riverBoulder`, `moraineHeap`, `mossyBoulderGroup`), and 4 deadwood assets (`rootPlate`, `hollowLog`, `driftwood`, `exposedRoots`), all shaded with world-metre biplanar micro-grain for close-up inspection.
- `webgpu-rocks/scanned`: `world.floor(xz)` gives the ground as it is drawn, colour and height. With it a stone goes into that ground at a ragged line one to three centimetres up, with damp over it, and has no collar of litter. Without it the collar is as before, in the colour of `world.soil`.
- `webgpu-rocks/scanned`: `world.grown(xz)`, with `world.floor`, gives how high the grass stands round a stone. Up to there the stone is darker and a little earthy, as it is among blades. Left out, nothing changes.

## 0.4.0

Nothing you call has been taken away, but rocks look different.

### Changed

- Four species show a coarser or finer grain, because their `texScale` changed: granite erratic 0.42 to 1.05, mossy woodland boulder 0.44 to 1.1, coastal granite outcrop 0.38 to 0.9, riverbed cobbles 0.85 to 1.5. Set `texScale` on a copy of the species to have the old value.
- Each kind of rock has three shapes instead of one, so a scatter with the same seed stands in the same places with other stones. `variants: 1` draws one.
- `webgpu-rocks` warns once in the console when the graphics device lacks `indirect-first-instance`, without which some stones are not drawn.
- The package is larger, because of the pictures and meshes of `webgpu-rocks/scanned`. A build that does not import that entry does not ship them.

### Added

- `webgpu-rocks/scanned`: 41 stones and pieces of dead wood for pictures taken from close by, in three sets (`SCANNED`, `SCANNED_COAST`, `SCANNED_DESERT`). Two are photo scans; the others were modelled. `ASSETS.md` says how each was made and on what terms.
- `look`: `"real"` (the default, as before), `"sculpted"`, `"painterly"` and `"stylized"`, with `rocks.style` to adjust it.
- `rocks.setInstances` with `capacity`, to move or replace the stones of a running scene.
- `createRockCollider`, for rays and spheres against the stones.
- `ROCK_PRESETS` and `applyRockPreset`.
