# webgpu-stage

Pure, host-agnostic Three.js WebGPU + TSL stage kernel shared across `webgpu-biome` and `@couchengine/gpu`:

- `boot`: Reversed-Z `THREE.WebGPURenderer` boot with adapter limits and WebGL2-safe canvas fallback.
- `pipelines`: Non-blocking async render/compute pipeline compilation hook.
- `tsl`: Typed WGSL function wrapper, cubic B-spline SDF filtering, mineral grain noise, swappable texture slots.
- `sunshadow`: Near-field orthographic sun shadow pass, texel-snapped shadow camera placement, and scoped visibility guards.
- `atmosphere`: TSL sky dome, aerial perspective, drifting cloud shadows, and 5-tap PCF sun shadow sampling.
- `pipeline`: GTAO, screen-space contact shadows, selective bloom, quarter-res sun shafts, depth-of-field helpers, and display split-tone grading.
- `look`: Deterministic procedural noise, cloud, and ridge textures, colour grading, and paper grain overlay.

## Optional volumetric clouds

`createCloudLayer({device, origin, extent, offset, billows, clearing, compact})` runs on the renderer's existing WebGPU device. Only `device` and `origin` are required. Alternatively supply these options as `clouds` when creating the Stage atmosphere. In that case `atmosphere.clouds` holds the layer and the atmosphere disposes it. Standalone owners call `layer.dispose()` themselves. No GPU resources are allocated for clouds when the option is omitted.

- Use east/up/south metres, with the origin near the centre of the cameras at their typical elevation. Call `layer.setTerrain((x,z) => y)` to supply ground heights for cloud shadows. The default is sea level. The square receiver map spans `extent` metres and fades to full light at its edges.
- Before drawing, call `layer.update(seconds, sun, wind, cover)` once per frame. The normalized sun vector points toward the sun. Wind stores the horizontal direction in XY and speed in metres per second in Z. Cover runs from zero to one. The caller controls updates independently of the atmosphere's frame sync.
- In TSL use `layer.sample(direction)` for opacity, direct light, normalized height and scaled inverse distance. Supply a unit world direction. Use `layer.weatherDirection(direction)` to anchor painted detail to the moving volume. `layer.transmission(worldXZ)` gives the direct-light fraction for both vertex and fragment shading. These functions share a single texture. The host chooses the palette and shadow strength.
- The Tripmosphere Cloud Sanctuary port uses periodic Perlin–Worley volumes, a weather map, thermal plume advection and Beer attenuation against the same density. The first frame fills a directional cache. Later frames refresh one of sixteen interleaved groups plus the 128² receiver map every fourth frame. `compact` reduces the angular cache from 2560×640 to 1536×384. Parallax is approximate and intended for cameras below the layer near the origin.
- Optional `billows` sculpt the moving weather field. Each tuple gives X offset, absolute elevation, Z offset, horizontal radius and vertical radius. The sculpt volume spans 36 km and 1800–4750 m elevation. `clearing` suppresses competing procedural clouds near the centre in fair weather. Both the camera and the sun see the resulting shapes.
