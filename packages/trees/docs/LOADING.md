# Loading, memory and baking

How to make trees without holding up the page, what they keep in memory, and how to grow them once and ship the file. Back to the [README](../README.md).

- [Without holding up the page](#without-holding-up-the-page)
- [Building the shaders beforehand](#building-the-shaders-beforehand)
- [A level in several parts](#a-level-in-several-parts)
- [Memory](#memory)
- [Baking a set of shapes](#baking-a-set-of-shapes)
- [Fewer branches in a tree](#fewer-branches-in-a-tree)

## Without holding up the page

`createTreesAsync` makes the same trees as `createTrees`, number for number. The shapes are grown in workers side by side, and what is left for the page is done in steps with pauses between, so a loading bar keeps moving:

```ts
import { type TreesOptions, createTreesAsync } from "webgpu-trees";

export const growBehindBar = (options: TreesOptions, bar: HTMLProgressElement) =>
  createTreesAsync(options, { progress: (done, all) => { bar.value = done / all; } });
```

| Option | Meaning |
| --- | --- |
| `workers` | The most workers to use, or `false` to grow on the page. |
| `cache` | What was grown is kept in the browser (IndexedDB) for the next visit, which then grows nothing. `false` turns it off. `clearStoredTrees()` empties it. |
| `dealt` | Called once, as soon as the workers have all they need. From then on the page may be busy without slowing them. |

If your page has a long task of its own, such as building the scene, start it in `dealt`:

```ts
import { type TreesOptions, createTreesAsync } from "webgpu-trees";

export const growWhileBuilding = (options: TreesOptions, buildTheScene: () => void) =>
  createTreesAsync(options, { dealt: buildTheScene });
```

Where no worker can be had, the page grows the trees itself. That happens with Vite's dev server if the package is not excluded from `optimizeDeps`: the [README](../README.md#install) has the lines to add. If you give a `grow` function of your own, it runs on the page and nothing is kept.

## Building the shaders beforehand

The first frame with trees in it has to build their shaders, which can take a while. A set's shaders are the same however many trees it has. So a few trees made first can have them built while the rest still grow:

```ts
import type * as THREE from "three/webgpu";
import { type TreesOptions, createTreesAsync, createTreesStandIn } from "webgpu-trees";

export async function addTrees(options: TreesOptions, renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const growing = createTreesAsync(options);
  const standIn = await createTreesStandIn(options); // the same options
  scene.add(standIn.object);
  await renderer.compileAsync(scene, camera); // with the render target the trees are drawn into
  const trees = await growing;
  scene.remove(standIn.object);
  scene.add(trees.object);
  return { trees, drewOnce: () => standIn.dispose() }; // call it once the set has drawn a frame
}
```

Keep the stand-in until the real trees have drawn a frame: three.js lets go of a shader that nothing uses. The compute passes are not built this way, but when the set is first updated.

## A level in several parts

If your level has several parts and shows one at a time, make one set with the trees of all of them. `courseTrees` puts them together, and `trees.showTrees` shows a part. Nothing is grown or built again when the part changes.

```ts
import { type TreeInstance, type TreeSpecies, courseTrees, createTrees } from "webgpu-trees";

export function makeLevel(parts: TreeInstance[][], species: TreeSpecies[]) {
  const level = courseTrees(parts); // every tree once; each part's by number
  const trees = createTrees({ trees: level.trees, species });
  const showPart = (n: number) => trees.showTrees(level.holes[n]); // `holes` is the list of parts, in the order given
  return { trees, showPart };
}
```

- A tree that is not shown casts no shade and hides nothing.
- A tree looks the same in every part it is seen from: shapes and stands are worked out from all the level's trees.
- What you give in `world` holds for every part.

## Memory

- **It goes with the number of shapes, not of trees.** `variants: { mostShapes }` sets the most a species may have for each way of standing, `mostVariants` the most trees that are grown for the whole set. Fewer hold less, and stretch the trees further.
- **On the graphics card** most numbers are kept in 16 bits, which saves a fifth to a quarter and looks the same. `vertices: "full"` keeps them in 32.
- **In the page** the trees' numbers are let go of once the graphics card has them. So draw a set with one renderer only: a second would find nothing.
- **`trees.dispose()`** frees all that a set made. `clearTreeCaches()` lets go of the pictures kept from one set to the next, for a page that is done with trees.

## Baking a set of shapes

Growing takes time, and Cambium trees take the most. Grow them once, on your own computer, and ship the file.

```ts
import { ALL_SPECIES, cookTrees, createTrees, openCookedTrees, packCookedTrees, squeezeCookedTrees, unpackCookedTrees } from "webgpu-trees";

const species = [ALL_SPECIES.find((s) => s.name === "Oak")!];
const size = { height: 17, crownRadius: 9, crownBase: 3, trunkRadius: 0.6 };

/** Offline: exactly these shapes, in this order. Save the bytes. */
export async function bake(): Promise<Uint8Array> {
  const shapes = [{ species: 0, ...size, seed: 7 }];
  const pack = cookTrees({ look: "real", growthModel: "cambium", species, trees: [], shapes }, { includeGeometry: true });
  return squeezeCookedTrees(packCookedTrees(pack));
}

/** In the page: the pack's shapes, never grown again. */
export async function plant(file: Uint8Array) {
  const cooked = unpackCookedTrees(await openCookedTrees(file));
  const shape = cooked.variants[0].key;
  return createTrees({ look: "real", growthModel: "cambium", species, cooked, shapes: "pack", trees: [{ x: 0, y: 0, z: 0, species: 0, shape }] });
}
```

In a clone, `packages/trees/tools/cook-trees.mjs` does the same from the command line; its first lines show how.

- **Which shape is which.** `trees.shapeKeys`, and the `card` of each of the pack's `variants`, give a shape's key, species, size, seed and foot.
- **Will the pack be used?** `checkCooked(options)` says so before anything is drawn: `"meshes"` (as it is), `"shapes"` (its trees, with the meshes made again) or `"grows"` (not used), and `why`. A pack baked with other options, or by a version that grows trees differently, is not used. With `shapes: "pack"` it is, whatever version grew it: its old trees are drawn, with their meshes made again at every load, and `checkCooked` does not say that they are old. Bake it again to get the new ones.
- **How large it is.** `squeezeCookedTrees` makes a pack about a quarter to a third of its size. A mature oak with its meshes is 14.5 MB, 5.0 MB gzipped and 3.9 MB squeezed. `openCookedTrees` opens it again. In memory it is as large as ever.

**Sizes that suit a species.** `checkTreeSize(species, size)` tells you, before anything is grown, whether the species is known at that size, and gives the nearest that is. It only tells: the tree is grown as asked, with one exception. Cambium never grows a broadleaf crown more than 1.4 times as deep as it is wide. Such a tree is made wider, so if you measure or hit crowns yourself, take the radius from `leastCrownRadius(species, height, crownBase)`. Conifers and trees that are slim by nature have no such limit.

A tree may still come out a little off the size you asked for. `checkGrownSize(card)` lists where it is far off: 15 % of the crown's radius, or a tenth of the height for its top or the crown's base.

A baked shape can also be written as a `.glb` for other programs: see [EXPORT.md](EXPORT.md).

## Fewer branches in a tree

`pruneCambiumTree` thins a grown tree to about the number of skeleton nodes you give:

```ts
import { type TreeSize, type TreeSpecies, growCambiumTree, pruneCambiumTree } from "webgpu-trees";

export function fullAndThin(species: TreeSpecies, size: TreeSize, seed: number) {
  const full = growCambiumTree(species, size, seed);
  return { full, thin: pruneCambiumTree(full, 900) };
}
```

The number is a wish, not a limit: stems, main limbs and wood that carries leaves are kept first. The leaves stay where they are. The two trees share data, so change neither. Palms and trees from the other growers pass through unchanged.

`targetWoodNodes` in `growCambiumTree`'s options does the same as the tree is grown. It saves no growing time. To use thinned trees in a page, give `cookTrees` a `grow` that returns them, bake with `{ includeGeometry: true }`, and load the pack without `grow`.
