# webgpu-clusters

Virtualized Cluster-LOD meshlet DAG renderer for WebGPU:

- `format`: Zero-copy `.cmesh` v1 binary parser (`16`-byte-aligned sections) and bit-exact packing/unpacking for mesh-global 21-bit quantized positions, octahedral normals, float16 UVs, BVH4 leaf references, and 32-bit `visId` values.
- `math`: CPU parity mirrors for reversed-Z WebGPU frustum planes, BVH4/DAG cut evaluation, local-space backface cone culling, singularity-free analytic barycentric partial derivatives, Hi-Z mip downsampling, and `InstanceDesc` packing.
- `shaders`: Raw WGSL compute and render pipelines (`INSTANCE_CULL_WGSL`, `BVH_TRAVERSE_WGSL`, `HW_VISBUFFER_WGSL`, `RESOLVE_VISBUFFER_WGSL`) staying within universal `<= 8` storage buffer bindings and using analytic `textureSampleGrad` without implicit screen-space derivatives.
- `renderer`: `ClusterRenderer` running GPU instance culling, indirect BVH4/DAG cut traversal, single `drawIndirect` hardware VisBuffer (`r32uint` + reversed-Z `depth32float`), analytic barycentric resolve with `@builtin(frag_depth)`, GPU timestamp stats, and debug visualizers (`shaded`, `clusters`, `triangles`, `dagLevel`, `screenError`, plus culling-camera freeze).
- `procedural`: Deterministic pure-TypeScript procedural `.cmesh` generator for asset-free testing and fallback.

## Usage

```ts
import { bootWebGpu } from "webgpu-stage";
import { ClusterRenderer, parseCmesh } from "webgpu-clusters";

const boot = await bootWebGpu(canvas);
const cmesh = parseCmesh(await (await fetch("/cliff.cmesh")).arrayBuffer());

const clusters = new ClusterRenderer(boot.device);
clusters.uploadMesh(cmesh);
clusters.setInstances([{ x: 0, y: 0, z: 0, scale: 1 }]);

// Each frame, passing a Three.js WebGPU reversed-Z camera and target views:
clusters.render(camera, { colorView, colorFormat, depthView, depthFormat, width, height }, {
  tau: 1.0,
  debugMode: "shaded",
});

clusters.dispose();
```

## Offline Baker & Lab

- Bake `.glb`/`.gltf` assets or procedural cliffs into `.cmesh` v1 with `tooling/cluster-baker` (from the workspace root):
  - `pnpm --filter webgpu-clusters run bake:cliff` (bakes `lab/assets/cliff.cmesh` and verifies 100 random perspective/ortho cuts for 0 cracks)
  - `pnpm --filter webgpu-clusters run bake:cliff:500k` (509k-triangle procedural cliff)
- Run the interactive `/lab/` viewer on port `5178`:
  - `pnpm lab:clusters`
- Verify typecheck, unit tests, and headless WebGPU smoke check (`?cycle=2` leak check):
  - `pnpm --filter webgpu-clusters typecheck && pnpm --filter webgpu-clusters test && pnpm smoke:clusters`

## License

MIT (`LICENSE`).
