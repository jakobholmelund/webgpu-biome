# Changelog

Changes in `webgpu-rocks`, newest first. "Unreleased" is what this repository has and npm's 0.3.1 does not.

## Unreleased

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
