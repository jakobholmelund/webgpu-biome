# webgpu-clusters

Draws meshes of very many triangles in the browser, by showing only as many of them as the picture needs. A mesh is cut beforehand into small clusters of triangles at many levels of fineness. Each frame the graphics card picks, cluster by cluster, the coarsest that still looks right from where you stand, and leaves out what is hidden or out of view.

![Four hundred rocks in rows, each of tens of thousands of triangles](https://raw.githubusercontent.com/jakobholmelund/webgpu-biome/main/docs/pictures/clusters.jpg)

[webgpu-biome](https://github.com/jakobholmelund/webgpu-biome/tree/main/packages/biome) uses it for large rocks. It draws with WebGPU itself, not through three.js' renderer: it takes a three.js camera and gives you a picture and its depth.

## Install

```bash
pnpm add webgpu-clusters webgpu-stage three@^0.187.0
```

With Vite, tell the dev server to leave the packages beside their files, and to load three.js once only, in `vite.config.js`:

```js
import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-clusters", "webgpu-stage", "webgpu-clouds"],
  },
});
```

**Works in** browsers with WebGPU, on a computer. It was tested in Chrome only. There is no WebGL fallback.

## Your first meshes

A whole page's script: the four hundred rocks above.

```ts
import * as THREE from "three/webgpu";
import { ClusterRenderer, acquireRockArchetypeCmeshes, buildProceduralUnitRockCmesh } from "webgpu-clusters";
import { buildWebGpuDeviceDescriptor } from "webgpu-stage";

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("This browser has no WebGPU.");
const device = await adapter.requestDevice(buildWebGpuDeviceDescriptor(adapter));

const canvas = document.createElement("canvas");
canvas.width = innerWidth;
canvas.height = innerHeight;
canvas.style.display = "block";
document.body.style.margin = "0";
document.body.append(canvas);
const context = canvas.getContext("webgpu") as GPUCanvasContext;
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format });

// The package's own rocks, or one made on the spot. Your own come from a `.cmesh` file: `parseCmesh(bytes)`.
const rocks = (await acquireRockArchetypeCmeshes()) ?? [buildProceduralUnitRockCmesh()];
const clusters = new ClusterRenderer(device);
clusters.uploadMeshes(rocks);
clusters.setInstances(
  Array.from({ length: 400 }, (_, i) => ({
    x: ((i % 20) - 9.5) * 4,
    y: 0,
    z: -Math.floor(i / 20) * 4,
    yaw: i * 2.4,
    scale: 1 + (i % 5) * 0.25,
    meshId: i % rocks.length,
  })),
);

const camera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.1, 500);
camera.position.set(0, 7, 14);
camera.lookAt(0, 0, -12);
camera.updateMatrixWorld();

const frame = () => {
  const target = { colorView: context.getCurrentTexture().createView(), colorFormat: format, width: canvas.width, height: canvas.height, loadColor: false };
  clusters.render(camera, target, { tau: 1 }); // tau: how far from the full mesh a picture may be, in pixels
  requestAnimationFrame(frame);
};
frame();
```

- `uploadMesh(mesh)` takes one mesh, `uploadMeshes(meshes)` several; `meshId` of an instance says which.
- The camera is an ordinary three.js one. For a scene that three.js draws too, give `render` your picture's `colorView` and `depthView` (reversed depth) and leave `loadColor` out, and both hide each other rightly.
- `debugMode` shows what it does: `"shaded"`, `"clusters"`, `"triangles"`, `"dagLevel"` (how coarse), `"screenError"` and more (`CLUSTER_DEBUG_MODES`).
- `clusters.dispose()` frees what it holds on the graphics card.

## Your own meshes

The cutting is done beforehand, by a program in the repository written in Rust, which turns a `.glb` or `.gltf` into a `.cmesh`. From a [clone](https://github.com/jakobholmelund/webgpu-biome/blob/main/CONTRIBUTING.md), with Rust installed:

```bash
cargo run --release --manifest-path tooling/cluster-baker/Cargo.toml -- bake --input cliff.glb --output cliff.cmesh
```

In the page, `parseCmesh(await (await fetch("/cliff.cmesh")).arrayBuffer())` reads it, ready for `uploadMesh`. For a try without a file, `buildProceduralUnitRockCmesh()` makes a rock on the spot.

## The lab

`pnpm lab:clusters` in the repository opens a viewer at <http://localhost:5178/lab/>, with the debug views and a camera that can be frozen to see what is left out behind it. The parts of the package are `src/format.ts` (the file), `src/math.ts` (the same choices on the processor, for the tests), `src/shaders.ts` and `src/renderer.ts`.

## Licence

The code is MIT (`LICENSE`). The 14 `.cmesh` files the package brings (rocks, trunks and crowns) have no list of sources of their own. All of them were made by scripts in this repository: `tooling/cluster-baker` and `tooling/bake-voxel-crowns.mjs`.
