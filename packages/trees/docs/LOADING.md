# Loading, memory and baking

What `createTreesAsync` does while your loading screen is up, what a set of trees keeps in memory, and how to grow trees once, offline, and ship them. Back to the [README](../README.md).

## Making a set

- **Made once, shown a part at a time** (`courseTrees`, `trees.showTrees`): a host whose level has several parts, one on screen at a time, makes one set of all the trees and shows each part by its trees' numbers. Nothing is grown, baked or put together again, so the part changes in the time it takes to write a list of numbers, and its first frame builds no shaders:

  ```ts
  import { type TreeInstance, type TreeSpecies, courseTrees, createTrees } from "webgpu-trees";

  export function makeLevel(parts: TreeInstance[][], species: TreeSpecies[]) {
    const level = courseTrees(parts); // every tree once; each part's by number
    const trees = createTrees({ trees: level.trees, species });
    const showPart = (n: number) => trees.showTrees(level.holes[n]); // `holes` is the list of parts, in the order given
    return { trees, showPart };
  }
  ```

  A tree left out is kept and not drawn: it casts no shade (`bakeShade`),
  hides nothing and takes none of the wind's close trees' bones, and the
  host's roots of it are not drawn either. The variants are planned from the whole level, so a tree looks the same in every part it is seen from. Where each tree stands is worked out among all the level's trees. Whatever the host bakes into what it hands
  over (`world.air`, `world.sun`) is the level's, for every part: a host whose air knows the part's edge passes the edge as uniforms.
  The card's memory goes with the number of variants, not of trees. Fewer variants (`variants: { mostShapes }`) hold less, and stretch more trees further from theirs.
  `clearTreeCaches()` lets go of what is kept from one set of trees to the
  next (the palms' pictures, the marks' mips, the photographs), for a host
  done with trees; `dispose` frees the set's own, as always.
- **Made off the page** (`createTreesAsync`): the same trees as
  `createTrees`, number for number, made without holding the page up. The
  variants are grown in workers side by side, each with its box of light and
  its wood (a variant's wood built alone and laid after the others' is the
  wood built at once: `joinPieces`, test/joined.test.ts), and the palms'
  pictures are laid in bands across them, the far fans' starburst worked out
  in rows beside them, and all handed worker to worker to the one that puts
  their atlas together (the atlas laid whole, test/store.test.ts); what is
  left is put together a
  step at a time, the page given its turn between steps, so a host's
  loading card keeps moving. What was grown is kept between visits
  (IndexedDB, `cache`, on by default), keyed by the version of what it
  makes (`TREES_VERSION`) and
  everything each variant was grown from, so a second visit grows nothing
  and a changed key grows again; `clearStoredTrees()` lets go of it.

  ```ts
  import { type TreesOptions, createTreesAsync } from "webgpu-trees";

  export const growBehindBar = (options: TreesOptions, bar: HTMLProgressElement) =>
    createTreesAsync(options, { progress: (done, all) => { bar.value = done / all; } });
  ```

  `workers` (a number, or `false` to grow on the page between turns), and
  `cache: false`. `workers` is the most at work for that set, the palms'
  pictures included (pass it to a stand-in too); several sets at work
  together share the largest of theirs. Where no worker can be had (no `Worker`, or a bundler that
  left the worker's module behind, as a dev server's pre-bundling may: exclude the package from Vite's `optimizeDeps`), the page grows them
  itself, a variant a turn. The trees start with the palms' pictures, where
  `createTrees` draws its own until they come. A host's own `grow` is grown
  on the page and never kept. `createTrees` lays the palms' pictures in
  workers too, where it can.
  Once dealt their jobs, the workers need nothing of the page until they
  are done: each keeps its own list, and one that runs out takes half of
  another's, worker to worker, so they keep growing while the page is held.
  `dealt` says when that is (told once, as soon as the growing and the
  palms' pictures are with the workers, what was kept looked for first; at
  once if there is nothing for them), for a host that holds the page (builds
  its scene) to start right then and not a turn before:

  ```ts
  import { type TreesOptions, createTreesAsync } from "webgpu-trees";

  export const growWhileBuilding = (options: TreesOptions, buildTheScene: () => void) =>
    createTreesAsync(options, { dealt: buildTheScene });
  ```

- **Vertices in 16 bits** (`vertices`, `"half"` by default): the graphics
  card holds most numbers of the trees' pieces as 16-bit floats, not
  32-bit ones, and their indices as 16-bit numbers (each run of pieces counts
  its vertices from its own first one, and none has more than 65,536). That
  is a fifth to a quarter less of the card's memory. It looks the same as 32-bit vertices. Some numbers stay 32-bit. A
  dab's (`aDab`): its fourth seeds its light in the crown and its sway, and
  at 16 bits lit crowns otherwise to the eye. Every vertex's place
  (`position`): 16 bits of a place up a crown are steps of 8 mm, which
  moved a palm's thin leaflets enough to change five times the pixels. And
  all of a palm's fronds': a frond flaps at a rate made of its own numbers,
  times the clock, and with the clock at a thousand hours 16 bits' rounding
  of that rate put every frond elsewhere in its beat (palms are few). The rounding makes a set take a little longer to make. `vertices: "full"` keeps every number in 32 bits.
- **What the page keeps** once the graphics card has it: nothing of the
  trees' numbers. A mesh's attributes and indices are let go of as its
  first draws give the renderer their buffers (`onAfterRender`; three
  makes a buffer only of what a shader reads, so one not read yet waits for
  its first), each left an empty array of its kind with its count; a
  texture's texels after their upload (`onUpdate`), its sizes kept; the
  pieces they were made from (each variant's, and joined), once the meshes
  are made. The photographs are held only while a set of trees uses them,
  fetched again for the next. `dispose` leaves nothing of a set reachable:
  its materials' nodes are let go of too, as three keeps the last material
  each of its shared material nodes drew. `extractNearWoodTrianglesCpu`
  builds a variant's near wood again when asked (the last four kept). A set
  is drawn by one renderer: a second given the same meshes would find no
  numbers.
- **What a load makes on the page** while the trees are put together: the
  workers' wood is laid straight into the vertex buffers (16-bit where they
  are), each variant's bones bound as it is laid, with no array of it all
  in 32 bits in between; three numbers at a vertex are rounded straight
  into four 16-bit ones; the far trees' two textures are made on the
  graphics card, cleared there, with no page of zeros uploaded; the
  builders lay their numbers in 32 bits where they never read them back;
  and the painted look's brush marks are drawn once a page, when first
  wanted. The workers are let go as soon as their last job is answered
  (each closes once what it was keeping is kept), not 3 s later, so they
  hold nothing while the page puts the trees together; a later set makes
  them again.
- **Fewer, smaller shaders**: a set's render pipelines take their strides,
  depths and lists from uniforms, so the near wood's three depths share one
  pipeline, the foot's close and far trees one, and the middle and far
  tiers' dabs (the painted looks) and fronds one each; and a tree's rows,
  its variant's and its species' are read once in a shader, not wherever
  they are used. `lab/compile.html` counts a set's pipelines and times them one at a time.
- **Pipelines before the trees** (`createTreesStandIn`): a set's render
  shaders are the same whatever its number of trees and variants, so a
  few trees made first, the first of each species the set has, make the
  pipelines the whole set draws with, while the set grows:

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

  The stand-in's shapes are kept between visits as the set's are (`cache`).
  Three lets go of a pipeline nothing draws with, so the stand-in is kept
  until the set has drawn. Its pipelines are the set's render pipelines
  only; the trees' compute passes are made when the set is first updated. Its meshes'
  shaders are the set's letter for letter (test/wgsl.test.ts).

## Baking a set of shapes

A host that keeps its own trees bakes a set of shapes once and names them.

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

- `trees.shapeKeys` and each `pack.variants[i].card` (`ShapeCard`) say what the shapes are: the
  key to name one by, its species, size, seed, how it was grown and its foot (`footOf`).
- `checkTreeSize(species, size)` says at once, before anything is grown, whether a species is
  documented at a size: `fits`, `warnings` (each with its words in `says`) and the `nearest` size it
  does grow to. A Monterey pine 15 m tall with a crown radius of 1.1 m is told that 1.8 m is the
  least it has. It only tells: the tree is grown all the same, as asked, but for one thing. Cambium
  never grows a broadleaf's crown more than 1.4 times as deep as it is wide: thinner, it looks like
  a post. Such a tree is grown and drawn wider (`leastCrownRadius(species, height, crownBase)`), so
  a host that also hits or measures crowns should widen its own numbers the same way. Pines,
  conifers and kinds slim by nature have no such limit.
- Each card of a Cambium shape has the size asked for (`size`) and the size it came out at
  (`grownSize`), and `checkGrownSize(card)` lists where they are too far apart: from 15 % of the
  crown's radius, and from a tenth of the height for its top and its crown's base. A size can fit
  its species and still not be met. `tools/cook-trees.mjs` prints both lists for every shape.
- `checkCooked(options)` says before anything is drawn whether a pack will be used: `"meshes"`,
  `"shapes"` (its trees, meshed again) or `"grows"`, with the reasons in `why`.
- `squeezeCookedTrees` makes a pack about a quarter to a third of its size, and `openCookedTrees`
  gives back the same bytes in some hundredths of a second (it passes a plain pack through). A
  mature oak with its meshes is 14.5 MB, 5.0 gzipped and 3.9 squeezed. In memory it is as large
  as ever. `tools/cook-trees.mjs --squeeze` writes one.

A baked shape can also be written as a `.glb` for other programs: see [EXPORT.md](EXPORT.md).

## Thinning mature Cambium trees

Pass `targetWoodNodes` to `growCambiumTree` or to a member of
`growCambiumGrove`. To make several versions of a single specimen, grow
it once and use `pruneCambiumTree` on the result.

```ts
import { type TreeSize, type TreeSpecies, growCambiumTree, pruneCambiumTree } from "webgpu-trees";

export function fullAndThin(species: TreeSpecies, size: TreeSize, seed: number) {
  const full = growCambiumTree(species, size, seed);
  return { full, thin: pruneCambiumTree(full, 900) };
}
```

The budget counts skeleton nodes. It is a soft limit because stems, primary
limbs, substantial branches and foliage supports take priority. Clumps,
twigs and grafts keep their positions. An attachment can move up its own
branch to a nearby surviving ancestor. Unchanged arrays are shared with the
source. Treat both trees as immutable. Palms and trees without native
Cambium data pass through unchanged.

Growth, competition and path review run in full. To avoid paying that cost
in the browser, pass a grower that returns the thinned tree to `cookTrees`
with `{ includeGeometry: true }` and save the pack with `packCookedTrees`.
At runtime pass the unpacked asset as `cooked` with matching variant and
render settings. Omit the custom grow callback to reuse the baked meshes.
