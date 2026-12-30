# How trees are drawn

The four looks and their light, the levels of detail, how many trees share a few grown shapes, and what is left out. Back to the [README](../README.md).

- [Looks and styles](#looks-and-styles)
- [Season, weather and flowers](#season-weather-and-flowers)
- [Many trees from a few](#many-trees-from-a-few)
- [Levels of detail](#levels-of-detail)
- [Light and shade](#light-and-shade)
- [Wind](#wind)
- [The realistic look's pictures](#the-realistic-looks-pictures)
- [Near wood](#near-wood)
- [Foliage modes](#foliage-modes)
- [What is left out](#what-is-left-out)

## Looks and styles

`look` is chosen when the trees are made, because each look builds its crowns from different pieces:

| `look` | Its crowns | Its light |
| --- | --- | --- |
| `"real"` | leaf cards set in the crown, or whole twigs on a Cambium tree near by; a conifer's boughs as sheets of its own sprays | as the sun gives it, with light through the leaves |
| `"stylized"` (the default) | brush marks, a few dabs to a clump of leaves | in flat bands, as paint |
| `"painterly"` | lumpy clusters of small painted leaves of the species' kind | a few big soft masses, warm where lit, cool in shade, a bright rim against the sun |
| `"sculpted"` | soft clay lobes with a few sprigs of leaves on them | the lobes as balls of clay |

For a realistic scene, take `look: "real"` with `growthModel: "cambium"`.

A style (`TreeStyle`) is a row of numbers for how the pieces are lit. `trees.style` starts as the look's own (`LOOK_STYLES`), and you can change it every frame. `STYLE_RANGES` gives each number's range, and `checkStyle` says what is wrong with a set of them. Those that matter most in the realistic look:

| In `trees.style` | What it does |
| --- | --- |
| `through`, `throughPower`, `throughWarp`, `throughVary` | How much sun comes through a leaf towards an eye that looks at the sun, how tightly it gathers there, and how much it differs from leaf to leaf |
| `structure` | How far a crown's light is worked out from its own leaves (1) and not from its outline alone (0) |
| `density` | How thick the leaves are to the light |
| `selfShade` | How far a crown shades itself, where `structure` is under 1 |
| `bark`, `moss`, `lichen` | How furrowed the bark is, and what grows on it |
| `faceEye` | How far near leaf cards turn to the eye |
| `bloom` | How far in flower the trees are, when you give no day of the year |

The drawn looks use the others: `steps` and `bands` (flat bands of light), `lobe` and `bulge` (how far a crown is lit as a few masses), `warm`, `cool`, `chroma`, `bright` and `rim` (colour), `dabScale` (size of the marks), `leafSize` (the longest a painted leaf may be, in metres) and `sprigs`. The painterly and sculpted looks have larger marks, which makes them dearer to draw than the stylized one.

**Moss** sits where wood stays wet: on what faces up, low on the trunk, between its buttresses and on the side away from the sun. Twigs and palms have none.

## Season, weather and flowers

`trees.environment` holds what changes from outside: `sun`, `sunTint`, `shadeTint`, `wind`, `day`, `leafDay`, `wetness` and `snow`. Set them at any time.

- **`day`**, the day of the year, sets the spring flush, the autumn colour and the bare crowns of winter, as in the northern hemisphere. `null` keeps full summer leaf. South of the equator, give the day half a year on.
- **`leafDay`** sets the leaves apart from the flowers. `null` keeps the leaves in summer while the flowers follow `day`.
- **Flowers.** A species whose leaf pictures show flowers, such as gorse, follows its own year (`flowering` in `ScanLook`) when you give a `day`. Common gorse is at its height from March to May. Without a `day`, the style's `bloom` is the share of its sprays in flower: 0.3 by default.
- **Southern magnolia flowers** are modelled one by one at the ends of Cambium's shoots, in the realistic look. They open from 10 April to 8 September, all of them out from 15 May to 21 June; without a `day`, `bloom` says how many. In full flower a tree bears 0.3 to a square metre of its crown (`shootFlowers` in `ScanLook`), fewer on tall trees drawn with cards, which have too few shoots that can bear one. Far off they are sized with the crown, so about the same share of it is flower as at 40 m. What they cost and how they were measured is in [MAGNOLIA_FLOWERS.md](MAGNOLIA_FLOWERS.md).

## Many trees from a few

Growing a thousand trees one by one would take too long, so trees of a kind share grown shapes.

- **Shapes.** Each species' trees are sorted by where they stand (in the open, at a wood's edge, inside it: [Where a tree stands](GROWING.md#where-a-tree-stands)) and by their proportions. As many shapes are grown as it takes to fit every tree well: a crown is made at most 1.3 times deeper or shallower for its width than it was grown (`variants.stretch`).
- **How many.** At least two shapes and at most twelve (`variants.shapes`, `variants.mostShapes`) for each way of standing; a palm has two at most. Each is grown from one or more seeds (`variants.seeds`, up to 2 by default). `variants.seed` grows another set of the same shapes.
- **How many in all.** `variants.mostVariants` is the most trees a whole set grows, of all its species together. Without it there is no such limit. Trees on hills and in woods of many species can ask for hundreds, most of them for a few trees each. The ones that are missed least are given up. Their trees go to the nearest of the others: in size, in the light they stand in, and on a hill in slope. Firs then share their level shapes on a hill sooner than wide crowns do. A tree on level ground never gets a shape grown for a hill. Near each other, trees take different shapes where another fits nearly as well. Bake a pack with the same number as the page asks for, or its trees are grown again. For 3,000 to 11,000 trees on hills, 110 trees grown instead of 184 to 215 made a pack 40 to 47 % smaller, with sizes fitted as closely. What gets worse is the slope: 4 to 18 % of the trees on hills then stand on ground more than 10° steeper or gentler than their shape was grown for.
- **Fitting.** Each tree is then stretched to the numbers you gave it (height, crown base, crown radius, trunk radius), turned, perhaps mirrored, leant by up to 3 degrees and tinted. So what is drawn fills the space your numbers say, which is what a collider needs. A tree at a wood's edge turns its leafy side to the open.

More shapes fit closer and look more varied. They also take longer to make and more memory. They cost a frame little: a shape with no tree in view is not drawn. A species whose trees differ at the foot, such as a birch with one stem or several, gets extra seeds so that a stand shows both.

## Levels of detail

Each frame a compute pass sorts the trees in view by their height in the picture. Trees out of view cost no vertices. All of this is in `trees.detail` and can change at any time:

| `trees.detail` | Meaning | Default |
| --- | --- | --- |
| `nearPx` | A tree taller than this in the picture (pixels) is drawn in full: all its wood, down to the twigs, and all its leaves. | 260 |
| `farPx` | One shorter than this gets a few marks and a trunk. Between the two it has its limbs and gathered leaves. | 70 |
| `impostorPx` | One shorter than this is a picture of itself. | 32 |
| `band` | How wide the hand-over is, as a share either side of each size. | 0.2 |
| `range` | No tree is drawn beyond this (m). | 3000 |
| `farMode` | How the farthest trees are drawn: `"hybrid"` (marks, then pictures), `"dabs"` (marks only), `"impostor"` (pictures only) or `"splat"` (points, by a compute pass). | `"hybrid"` |
| `occlusion` | Trees hidden by others are left out: `"canopy"` finds out by itself, `"depth"` uses a depth picture you give to `trees.setDepthTexture`, `"off"` draws them. | `"canopy"` |
| `twigReach` | How far a Cambium tree's full twigs reach, 0.05 to 1. At 1 they give way to plain ones between 58 and 84 m. Twigs within 12 m always stay. | 1 |
| `twigTrim` | Twigs outside the picture are left out, one by one. `"all"` does it for mirrors and shadows as well: only for a host that draws each of those with the very camera it gives `update()`. `"off"` leaves out whole trees alone. | `"view"` |
| `footDetailDist` | Within this distance (m) a trunk's foot is drawn with 128 sides. | 35 |
| `stochasticBark` | Breaks up the repeat of the bark picture on tall trunks. | `true` |
| `windMode` | See [Wind](#wind). | `"skeleton"` |

Four options are chosen when the trees are made. The first two help a wood of Cambium trees:

| Option | Meaning |
| --- | --- |
| `sparseTwigs` | Two more steps for the twigs. From 22 to 36 m on, and in shadows, half the leaves, each 1.4 times as long and wide, and no wood. Under `farPx`, three in ten of the last step's leaves, with the area of them all. |
| `midBark` | The bark's picture stays on trunks past the near trees, as colour without relief, and a far tree keeps its thick limbs. A trunk then looks alike at every step, so `nearPx` can be raised two to four times, and fewer trees are drawn in full. |
| `temporal` | For a page that gathers several frames into each picture (temporal anti-aliasing or upscaling): the dots by which one step hands over to the next change each frame and come out even. |
| `impostors` | How finely the far pictures are made (`grid`, `cell`). |

A page that draws a smaller picture and scales it up gives its height too: `trees.update(renderer, camera, seconds, false, pictureHeight)`.

`trees.countDrawn(renderer)` says how many trees each step drew. It reads back from the graphics card, so do not call it every frame.

## Light and shade

three.js lights and shadow maps do nothing to the trees. A leaf is lit with `sunTint` where the sun reaches it and `shadeTint` where only the sky does.

- **Inside a crown.** Each grown shape has a small box of cells (18 × 24 × 18) that says how thick its leaves and limbs are to the light, and how much sky each cell sees. The shaders walk through it towards the sun, so one bough shades the next, the sun comes through the gaps, and the light follows the sun without anything being worked out again. The falling off with leaves is Monsi and Saeki's.
- **Through a leaf** the light follows Barré-Brisebois (GDC 2011): brightest where the crown is thin and the eye looks towards the sun.
- **On the ground** `trees.bakeShade(area)` works out the crowns' shade from the same boxes, gaps and all, and `trees.sunAt(xz)` reads it in your own shaders. Do it again when the sun has moved.
- **From your scene.** `world.sun` dims the light where your hills or clouds shade a tree, `world.air` lays haze over it. `createAtmosphere` makes a sky and a haze to match, if you have none.

## Wind

`trees.environment.wind` holds the heading (x, z) and the speed (m/s). Gusts cross the ground, and a tall tree answers later and slower. With `windMode: "skeleton"`, trees within about 42 m (up to 256 of them) move limb by limb (up to 64 moving parts a shape; the option `maxBones` of `createTrees` changes that) and those farther off sway as a whole. `"sway"` gives all of them the second, `"off"` holds them still. `trees.setForces` adds blasts at a place.

## The realistic look's pictures

The pictures of bark and leaves are made from AI-generated ones, and some from scans by [ambientCG](https://ambientcg.com) and [Poly Haven](https://polyhaven.com). [assets/SOURCES.md](../assets/SOURCES.md) lists every one with where it came from and its terms, and for a generated one the prompt.

- **They are fetched once a page**, only those the species in the set need. `trees.ready` settles when they are in. Until then the trees wear bark and leaves drawn by arithmetic, and with `scans: false` they keep them.
- **Bark** is wrapped round the wood at its real size, along the way the wood grows. A species may have two: a Scots pine's grey plates give way to copper flakes up the stem, a birch's black foot to white.
- **Leaves** are single leaves cut from a sheet and laid on the species' own twigs at their real size: one at a node or in pairs, hanging or upright, needles in tufts. Their smaller copies are made in the page so that a crown keeps its cover far off.
- **Colour** comes from the species, not from the picture: the picture gives light and dark, and the species' `leafColor` and `barkColor` the hue.
- **Other pictures.** `scans.looks` gives a species, by name, other bark or leaves (`ScanLook`), for instance to a species of your own. `scans.base` fetches all of them from a folder of yours.
- **Memory** on the graphics card: about 11 MB a bark, and 4 MB a species for its leaves (`scans.barkSize`, `scans.leafCell`).

In a clone, `packages/trees/tools/scans/fetch.mjs` downloads the scans, `build.mjs` makes `assets/` from all the pictures, and `recipe.mjs` lists the sources and how each is cut.

The painterly look has pictures of its own, painted clusters and boughs (`assets/marks/`, AI-generated, 1.7 MB). They give the form; the species and the light still give the colour.

## Near wood

Most of a tree's vertices are wood, and most of that is twigs. So:

- Wood of more than 2 cm is a tube that follows the way it grew, with as many sides as it is thick. A limb grows out of the surface of its parent, and a trunk stands on buttresses.
- Wood under 2 cm is a ribbon of two edges, turned to the eye and lit as if it were round.
- A tree's near wood is laid in three bands of thickness, 16 mm and up, 6 to 16, and under 6. Each near tree draws only the bands that are at least a quarter of a pixel wide in the picture.
- Farther off a tree keeps every branch, on fewer rings. A branch left out would show on a bare tree.

`trees.feet` gives each trunk's foot as numbers, for collision: [TREE_FEET.md](TREE_FEET.md).

## Foliage modes

`foliage` says what a realistic crown is made of near by. The default is right for most pages; the others were made to compare the three growers.

| `foliage` | What is drawn |
| --- | --- |
| `"native"` (the default) | Each grower's own: whole twigs on a Cambium tree, leaf cards on a classic one, modelled shoots on a seasonal one |
| `"shared"` | The same leaf cards on all three |
| `"instanced"` | The same cards, and from 19 m to 7 m they give way to modelled twigs with leaves or needles |

```ts
import { type TreeInstance, type TreeSpecies, createTrees } from "webgpu-trees";

export const withTwigs = (species: TreeSpecies[], trees: TreeInstance[]) =>
  createTrees({ species, trees, look: "real", growthModel: "seasonal", foliage: "instanced" });
```

Trees baked for one mode are not used for another, so give `cookTrees` the same options as `createTrees`. Palms keep their fronds in every mode. In the lab, `/lab/?scene=compare&look=real&foliage=instanced&species=0&seed=9` puts the three growers side by side.

## What is left out

- **WebGL.** The library is WebGPU only.
- **Shadows from tree to tree.** A tree is shaded by its own leaves and, on the whole, by the stand it is in, not by one particular neighbour.
- **Undergrowth and roots.** What grows under a wood is yours to plant. The library's own surface roots take no account of your ground: see [TREE_FEET.md](TREE_FEET.md).
- **Trees pressed together.** Crowns that touch do not take each other's shape.
- **The southern magnolia's flowers** cast no shadow, and the older growers' magnolias have none.
- **Changing a species while it stands.** `trees.setSpecies` takes new colours, light and stiffness. What shapes a tree needs `createTrees` again.
- **The first frame builds every shader.** `createTreesStandIn` builds them beforehand: see [LOADING.md](LOADING.md).
