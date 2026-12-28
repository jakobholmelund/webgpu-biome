# Trees for Blender, Godot, Unity, Unreal and other engines

A tree grown by Cambium can leave this library as a `.glb`, the file most 3D programs and game engines open. It has the
wood as a mesh with its bark, the crown as cards with the tree's own leaves on them, four levels of detail, and the numbers
a wind shader needs. A file holds one tree at rest, in metres, y up, its foot at the origin. Back to the
[README](../README.md).

Moss, rain, the wind and the change of the seasons are drawn by the library as it runs, and do not come along. A file holds
one day of the year.

**55 of the 59 species can be exported.** The four palms cannot, because their crowns are made in another way;
`exportTreeGlb` says so. Nor can trees of the two older growers, or a pack baked without its sprays.

`webgpu-biome` exports plants, rocks and grounds in the same way: see
[its README](../../biome/README.md#taking-things-away). [The studio](https://biome.graphics/studio) has them on one page.

## From the command line

In a clone, from `packages/trees`:

```sh
node tools/cook-trees.mjs ...                                  # bakes a pack: LOADING.md, "Baking a set of shapes"
node tools/export-glb.mjs forest.ctrees                        # what is in it
node tools/export-glb.mjs forest.ctrees --shape 0 --out oak.glb
node tools/export-glb.mjs forest.ctrees --all --out trees/     # every shape
```

Each level is a file of its own: `oak.glb` is the tree at its best, then `oak_LOD1.glb`, `oak_LOD2.glb` and
`oak_LOD3.glb`. The tool is in the repository, not in the npm package, and needs `ffmpeg` on the path to read the
pictures of bark and leaves.

| Option | What it does |
| --- | --- |
| `--shape N`, `--all` | which of the pack's shapes |
| `--out` | a file, or a folder |
| `--name` | the tree's name in the file, and the file's in a folder |
| `--triangles 60000,15000,4000` | how many each level may have; the billboard comes after them |
| `--leaves mesh` | every leaf its own two triangles, one level of up to 2 million: for a film |
| `--texture 1024` | how wide the leaves' picture is (2048) |
| `--day 295` | its leaves on that day of the year: their colour, and those that have fallen |
| `--leaf "#4d6b33"` | another colour for its leaves |
| `--together` | one file with every level, by `MSFT_lod` |

`--together` is for readers that know the extension (Babylon.js, UnityGLTF). Blender does not, and shows every level at
once, one inside the other: that is why it is not the default.

## From code

```ts
import { ALL_SPECIES, exportTreeGlb, growCambiumTree } from "webgpu-trees";

const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
const grown = growCambiumTree(oak, oak, 7);                    // or a pack's `variants[0].grown`
const tree = await exportTreeGlb(grown, oak, { name: "Oak" });
export const levels = tree.levels;                             // [{ name: "Oak_LOD0", triangles, vertices }, ...]
export const best = tree.file(0);                              // a Uint8Array: the tree at its best
export const all = tree.together();                            // all of its levels
```

It runs in a page as it stands. In Node, which has no pictures, give it `pictures` and `encode`:
`tools/export-glb.mjs` has both. `levels` takes a list of your own (`TreeGlbLevel`), `look` other bark or leaves than the
species' (`ScanLook`), and `bothSides: false` halves a crown's triangles, for a material that draws both sides of a card
and does not turn its light round on the back.

## What is in a file

| Level (`GAME_LEVELS`) | Triangles, at most | Its crown |
| --- | --- | --- |
| `LOD0` | 80,000 | three crossed cards to a spray, wood down to twigs 1.2 cm thick |
| `LOD1` | 20,000 | two cards to a spray, wood from 4 cm |
| `LOD2` | 5,000 | two cards to a bough of several sprays, wood from 10 cm |
| `LOD3` | 8 | the whole tree on two crossed cards |

Where a level's triangles cannot follow wood that thin, the thinnest goes first and the trunk keeps its shape.

- **Materials**: `Bark`, on some species `BarkUpper` (a birch's white over its dark foot) and `BarkMeet`, a thin skin in
  which the one gives way to the other; `Leaves` (`Boughs` at `LOD2`, `Billboard` at `LOD3`). Leaves and `BarkMeet` are
  cut out at half their alpha (`MASK`, 0.5); nothing is blended. The empty ground between leaves has an alpha too, a little
  under the cut: a program draws a small picture for what is far off, and with nothing there thin leaves fall out of it and a
  crown goes bare with distance. So cut these pictures, do not blend them. With MSAA, centre a soft edge on the cut:
  `saturate((a - 0.5) / fwidth(a) + 0.5)` (`three.js`' own `alphaToCoverage` lays it on the leaf's side alone, and thins them).
- **Light through the leaves**: `Leaves`, `Boughs` and `Billboard` say how much of the light that falls on one side comes out
  of the other, and that it comes out yellower, in the words of a glTF extension that is still a draft,
  `KHR_materials_diffuse_transmission`. It is named under `extensionsUsed` only, so a reader that does not know it leaves it
  out and shows the rest. (`three.js` r187 keeps it unread in `material.userData.gltfExtensions`.)
- **Pictures**: colour, normal, and for bark occlusion and roughness together. The bark's repeat.
  Each file holds all it needs, so `LOD1` brings the same pictures as `LOD0` again: in an engine give it the first's
  materials, and `LOD2` its bark, or they are kept in memory twice.
- **Vertex colour** (`COLOR_0`): the crown's own shade, the twigs' colour, and in `BarkMeet`'s alpha how much of the
  upper bark there is. It multiplies the picture, as glTF has it.
- **Normals** of a crown point the way its boughs do and a little up, not the way each card faces. Keep them: worked out
  anew, the crown breaks up into cards.

### The wind

Two spare sets of picture coordinates hold four numbers a vertex, each from 0 to 1:

| Where | What | From 0 to 1 |
| --- | --- | --- |
| `TEXCOORD_1` x | sway of the whole tree | 0 at its foot, 1 at its top |
| `TEXCOORD_1` y | sway of its branch | 0 at the trunk, 1 at the end of the longest |
| `TEXCOORD_2` x | its limb's own number | any: keeps limbs out of step |
| `TEXCOORD_2` y | flutter of the leaf | 0 on wood and at a spray's stalk, 1 at its tip |

Some importers turn the second of each pair over (1 − y), as they do for pictures. Blender does; Godot and three.js do
not. The trunk tells: its branch sway is 0.

## three.js

Tested with `GLTFLoader` and `WebGLRenderer` (r187). The loader needs nothing set. A wind for any of the materials:

```js
const wind = { time: { value: 0 }, gust: { value: 1 } };       // gust: metres the top leans
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  o.castShadow = o.receiveShadow = true;
  o.material.onBeforeCompile = (s) => {
    s.uniforms.time = wind.time;
    s.uniforms.gust = wind.gust;
    s.vertexShader = s.vertexShader
      .replace("void main() {", "attribute vec2 uv1, uv2;\nuniform float time, gust;\nvoid main() {")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float own = uv2.x * 6.2832;
        transformed.x += gust * uv1.x * uv1.x * (0.5 + 0.12 * sin(time * 0.9));
        transformed.y += gust * uv1.y * 0.25 * sin(time * 1.7 + own);
        transformed += gust * uv2.y * 0.03 * sin(time * 7.0 + own * 5.0 + position.zxy * 3.0);`);
  };
});
```

Shadows are drawn with a material of their own: give the mesh a `customDepthMaterial` with the same lines if its shadow is
to move too. In three.js on WebGPU, this library itself draws the tree better and cheaper than the file does.

## Blender

Tested in 4.3: File → Import → glTF 2.0, one level at a time. Materials, cut-outs, vertex colours and normals come in as
they should, and it renders in EEVEE and in Cycles as it is (the two sides of a leaf lie 2 mm apart, or in Cycles each
would shade the other and the crown come out black). For light through the leaves, mix a Translucent BSDF into `Leaves`.
The wind's numbers are the UV maps `UVMap.001` and `UVMap.002`, with their second number turned over (1 − y). For a still or
a film use `--leaves mesh`.

## Godot

Tested in 4.6, as far as it goes without a window: every level imports without an error or a warning, with its pictures,
cut-outs (alpha scissor 0.5), vertex colour as albedo, tangents and both sets of wind numbers. **Nobody has looked at how it
looks there.** Drop the files in the project. `TEXCOORD_1` is `UV2`, and `TEXCOORD_2` is `CUSTOM0.xy`. Godot also
makes levels of its own from each mesh, which thins a crown: turn off *Generate LODs* in the import settings of `LOD1` to
`LOD3`, and change between the four with each node's *Visibility Range*. In a shader of your own add
`BACKLIGHT` for light through the leaves.

## Unity

**Not tested.** Unity reads `.glb` with its glTFast package (`com.unity.cloud.gltfast`). Put the four levels under one
object with an `LOD Group`. The wind's numbers should be the mesh's second and third UV sets (`UV1` and `UV2` in
Shader Graph); look at the trunk to see whether the second number has been turned over.

## Unreal Engine

**Not tested.** Unreal imports `.glb` by itself (Interchange) and works in centimetres, z up, which the importer sees to.
Import `LOD0` as a static mesh and the others as its LODs 1 to 3. Set the leaves' material to *Two Sided Foliage* for
light through them (and export with `bothSides: false` for it). For Nanite take `--leaves mesh`. The wind's numbers should
be UV channels 1 and 2.
