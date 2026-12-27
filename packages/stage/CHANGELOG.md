# Changelog

Changes in `webgpu-stage`, newest first. "Unreleased" is what this repository has and npm's 0.1.0 does not.

## Unreleased

### Changed

- `dispose()` on what `bootWebGpu` returns now destroys the `GPUDevice` too, not only the renderer. Do not use that device for anything else afterwards.
- The device is asked for more: every optional feature the libraries can use that the adapter has, and larger storage buffers, never more than the adapter offers.

### Added

- `bootWebGpu` returns `device`, `hasSubgroups` and `hasAtomicVec2uMinMax`, and takes `alpha`. `buildWebGpuDeviceDescriptor` gives the same device request to a host that starts its own renderer.
- `createTslAtmosphere` takes `clouds`: volumetric clouds with their own light and their shadow on the ground. `createCloudLayer` makes them alone. Left out, there are none.
- `SceneAdopter` and `buildLine2Material`, which make three.js' wide lines and points work in a WebGPU scene.
- `smoothMask` and `softLayer`, two shader helpers.
