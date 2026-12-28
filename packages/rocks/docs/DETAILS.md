# How the rocks work

For a host that needs more than the [README](../README.md) says. The first five sections are about the rocks made by rule (`webgpu-rocks`), the last about `webgpu-rocks/scanned`.

## Rows

The rocks to draw are one `Float32Array` with eight numbers a rock (`ROCK_STRIDE`):

```
x, y, z, species (an index into your list), height, radius, yaw, seed
```

| Function | What it does |
| --- | --- |
| `packRocks` | Writes rows from named fields. A cliff without a `yaw` faces down the slope. |
| `scatterRocks` | Writes them for a whole landscape. |
| `readRock(instances, i)` | Reads a row back as named fields. |
| `courseRocks` | Joins several places' rows into one array, and gives each place's list of rows. |
| `rocks.showRocks(which)` | Draws only those rows; `null` draws them all. |
| `rocks.setInstances(instances, species?)` | Replaces all of them. With `capacity` set when the rocks were made, and no more than that many, no shader is compiled again. |
| `rocks.moved()` | Call it after you have changed rows yourself. |

## Drawing

Each frame two compute passes choose the rocks in view and their level of detail, and two indirect draws draw them: one for the picture, one for depth. There are two levels of detail, `variants` shapes of each kind (1 to 4, 3 by default), and four forms of cliff: bedded, foliated, columnar and massive.

`rocks.detail` can be changed at any time:

| Setting | Meaning | Default |
| --- | --- | --- |
| `rangeScale` | How far off rocks are drawn, times each species' own distance (0.15 to 3). | 1 |
| `densityScale` | The share of the rocks that is drawn (0.05 to 1). | 1 |
| `minScreenPx` | A rock smaller than this in the picture (pixels) is not drawn. | 0.8 |
| `lodDistance` | From here on (m) the fine relief gives way to plain shading. | 55 |
| `frustumCull` | Leave out what the camera does not see. | true |
| `depthPrepass` | Fill `rocks.depthGroup`. | true |

`applyRockPreset(rocks, ROCK_PRESETS.phone)` sets lighter values (a `lodDistance` of 30 m, for one), `ROCK_PRESETS.desktop` fuller ones (52 m).

`rocks.depthGroup` holds simple hulls of the cliffs and boulders, in the same places, for a host that draws depth first or hides what stands behind them.

`createRocksStandIn(options)` makes an empty set with the same shaders. Draw it once while your page loads, and nothing is compiled when the real rocks appear.

Normals, texture coordinates and indices are held in 16 bits; `vertices: "full"` holds them in 32. What the processor made is let go of once the graphics card has it.

## Looks

`look` is `"real"` by default. `"stylized"`, `"painterly"` and `"sculpted"` are drawn looks. It sets the starting values of `rocks.style`, which can be changed every frame; `checkRockStyle` says whether a set of values is valid. In the lab the look and the preset are in the page's address (`?look=`, `?preset=`).

## Standing on them

`createRockCollider({ instances, species })` works on the processor, from the same shapes that are drawn: `heightAt`, `querySphere` and `raycast`. It knows cliffs, boulders and fallen blocks, not cobbles, unless `includeArchetypes` asks for them. The same input always gives the same answer. `extractRockTrianglesCpu` gives the triangles, for a physics engine of your own.

## Their pictures

Granite, slate, sandstone, limestone, basalt and moss have two pictures each in `assets/`, colour and relief: 12 in all, made from AI-generated ones. [ASSETS.md](../ASSETS.md) lists them.

They are fetched and decoded once a page, and every `createRocks` shares them. When the last one is disposed they leave the graphics card; made again after that, they come from memory, not from the network. `acquireRockScanArrays()` gives them to something else, such as your ground; call its `release()` when done. `rocks.ready` settles when they are in, and until then the rocks are drawn in flat colours. `scans: false` does not load them.

They are found with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. Vite's dev server needs the lines in the [README](../README.md#webgpu-rocks).

To make them again from their sources, in a clone: `node packages/biome/tools/scans/build.mjs --only rocks`.

## `webgpu-rocks/scanned`

One buffer holds every kind, one compute pass leaves out what is not seen and picks a level of detail, and one indirect draw draws them all. A `createScannedRocks` takes up to 24 kinds.

There are four levels. The coarsest that lies within `detail.tolerance` pixels (1) of the full shape is drawn, so a change of level moves the outline by less than a pixel. The levels share their normals, so the shading does not change at all. In the shadow pass `detail.shadowTolerance` (3) makes them coarser.

To bake the models again, in a clone: `packages/rocks/tools/scanned/bake.py`, in Blender.
