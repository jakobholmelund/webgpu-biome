# webgpu-stage

Pure, host-agnostic Three.js WebGPU + TSL stage kernel shared across `webgpu-biome` and `@couchengine/gpu`:

- `boot`: Reversed-Z `THREE.WebGPURenderer` boot with adapter limits and WebGL2-safe canvas fallback.
- `pipelines`: Non-blocking async render/compute pipeline compilation hook.
- `tsl`: Typed WGSL function wrapper, cubic B-spline SDF filtering, mineral grain noise, swappable texture slots.
- `sunshadow`: Near-field orthographic sun shadow pass, texel-snapped shadow camera placement, and scoped visibility guards.
- `atmosphere`: TSL sky dome, aerial perspective, drifting cloud shadows, and 5-tap PCF sun shadow sampling.
- `pipeline`: GTAO, screen-space contact shadows, selective bloom, quarter-res sun shafts, depth-of-field helpers, and display split-tone grading.
- `look`: Deterministic procedural noise, cloud, and ridge textures, colour grading, and paper grain overlay.
