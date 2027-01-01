# Changelog

Changes in `webgpu-stage`, newest first. The release on npm before 0.2.0 was 0.1.0.

## Unreleased

### Changed

- The volumetric clouds are a library of their own now, `webgpu-clouds`, which this package depends on and installs. `createCloudLayer` and its types are still exported here, and draw the same picture. An app's Vite settings need no change.
- `SceneAdopter` leaves a node material's blending as it is. Before, it took one with blending of its own for a multiplied shadow and made it transparent.

### Fixed

- Near sun shadow camera snaps by texel pairs to prevent shadow-edge shimmer during smooth camera travel.

### Added

- `createCloudLayer` takes `form: "domes"`: fair-weather clouds with a flat base and a round top. `createTslAtmosphere({ clouds })` takes it too.

## 0.2.0

### Changed

- `dispose()` on what `bootWebGpu` returns now destroys the `GPUDevice` too, not only the renderer. Do not use that device for anything else afterwards.
- The device is asked for more: every optional feature the libraries can use that the adapter has, and larger storage buffers, never more than the adapter offers.

### Added

- `bootWebGpu` returns `device`, `hasSubgroups` and `hasAtomicVec2uMinMax`, and takes `alpha`. `buildWebGpuDeviceDescriptor` gives the same device request to a host that starts its own renderer.
- `createTslAtmosphere` takes `clouds`: volumetric clouds with their own light and their shadow on the ground. `createCloudLayer` makes them alone. Left out, there are none.
- `SceneAdopter` and `buildLine2Material`, which make three.js' wide lines and points work in a WebGPU scene.
- `smoothMask` and `softLayer`, two shader helpers.
