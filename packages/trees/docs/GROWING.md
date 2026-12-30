# How trees are grown

How a species' row of numbers becomes a tree. Back to the [README](../README.md).

There are three growers, chosen with `growthModel`:

| `growthModel` | What it does |
| --- | --- |
| `"cambium"` | Simulates a tree year by year. The fullest, and the one the realistic look is made for. |
| `"seasonal"` | An older one, in flushes of shoots; you can follow one tree as it ages. |
| `"classic"` (the default) | The oldest and quickest, in one go. |

All three are plain arithmetic, without three.js. The same species, size and seed give the same tree every time.

- [What a species says](#what-a-species-says)
- [The Cambium grower](#the-cambium-grower)
- [The classic grower](#the-classic-grower)
- [The seasonal grower](#the-seasonal-grower)
- [Palms](#palms)
- [Where a tree stands](#where-a-tree-stands)

## What a species says

A species (`TreeSpecies`) is plain data: copy a row of `ALL_SPECIES`, change it, and check it with `checkSpecies`. The comments in [`src/species.ts`](../src/species.ts) describe every field. These are the main ones:

| Fields | What they say |
| --- | --- |
| `height`, `crownRadius`, `crownBase`, `trunkRadius` | The size of a tree you give no size (m) |
| `shape`, `crownPeak`, `crownRound`, `lobes` | The crown's outline: its kind, how far up it is widest, how round it is above that, how lumpy |
| `openness`, `foliageDepth`, `clumpSize` | How much sky shows through, how deep the leaves go, how big a clump of them is |
| `leader`, `scaffolds`, `branchAngle`, `bend`, `crooked` | Whether one stem runs to the top, how many great limbs there are, and how they leave it and bend |
| `leafKind`, `leafColor`, `barkColor` | What the leaves are like, and the colours |
| `stiffness` | How little the wind moves it |

A species may say more. Every one of these can be left out:

| Field | What it says | For example |
| --- | --- | --- |
| `limbAngle` | The angle at which limbs leave the trunk, `[top, base]`, in degrees from upright | a spruce: `[45, 115]`, rising above and drooping below |
| `limbCurve`, `limbCurveBack` | How a limb turns over its inner and its outer half | a spruce's boughs droop and turn up at the tip |
| `zigzag`, `zigzagRun` | How far a twig turns at each node, and how far wood runs straight between elbows (m) | plane, California sycamore |
| `phyllotaxis` | How buds stand round a shoot: `"spiral"`, `"opposite"` or `"distichous"` (in two rows) | maple: opposite; beech: two rows |
| `sprayHang` | How far a conifer's side shoots hang from their bough | a fir: hardly; a cedar: far |
| `canopyLift` | How much of the crown's underside is bare, so that its limbs show | stone pine |
| `fork`, `forkStems`, `forkStemsMost`, `forkSplits`, `forkShare`, `forkSpread` | Where a trunk divides, into how many stems, how often again, and what share of the trees do so | stone pine, coast live oak |
| `stemShare`, `stemRange` | What share of the trees grow as a clump of stems, and of how many | silver birch, black alder |
| `pads` | How far the leaves gather in flat shelves with air under each | Monterey cypress, old Scots pine |
| `clusters` | How far they gather in hanging bunches at the branches' ends | blue gum |
| `lean` | How far the trunk leans at its foot, before it turns upright (degrees) | Torrey pine |
| `weep` | How much of the crown hangs in long whips | weeping willow |
| `buttress` | How far the trunk's foot spreads | western red cedar |
| `boleStubs` | How many dead stubs a long bare trunk keeps | birch, oak, alder |
| `dna` | How the Cambium grower divides this species | every shipped species but the palms |

**If you copy a species and change how it branches, leave out its `dna` when you grow it with Cambium.** Cambium follows the `dna` before the fields above; without one it works everything out from them.

Some things follow without being said. A spruce, fir or cedar has a leader clothed in needles to its very tip. A pine carries its needles in brushes at the ends of its shoots, with bare wood behind them. A tree much smaller than its species' own size is young: its flat top is rounder, its trunk has not forked, and its underside is not yet bare.

**Where the numbers come from.** [MORPHOLOGY.md](MORPHOLOGY.md) gives each species' form, branching, leaves and bark. Every number there is marked as read from a source, estimated, or seen in the field, and the sources are listed at its end. The outlines of the oak, the Scots pine, the spruce, the Aleppo pine and the stone pine are measured from photographs of real trees that stood alone. `test/morphology.test.ts`, `test/outline.test.ts` and `test/structure.test.ts` hold the grown trees to those numbers.

## The Cambium grower

Cambium grows a tree year by year. Buds compete for light, branches that lose are shed, and wood thickens under what it carries. The tree is then fitted to the size you asked for.

| Function | What it grows |
| --- | --- |
| `createTrees({ growthModel: "cambium", ... })` | A whole set |
| `growCambiumTree(species, size, seed)` | One tree, as data |
| `growCambiumGrove` | A group of trees that shade one another |

It takes time: a set for a wood is best grown once and kept as a file ([LOADING.md](LOADING.md#baking-a-set-of-shapes)). `cambium` in `createTrees` takes the grower's own options (`CambiumGrowthOptions`): how many `years`, `obstacles` it must grow round, a steady wind (`windBias`), and `ideal`, below.

### How it divides

The simulation decides where the limbs go, where the leaves are and how thick the trunk is. The wood between limbs and leaves is then laid as a last step (`src/cambium/ramify.ts`), so that it divides as a bare tree in winter does: step by step, each branch giving off smaller ones all along it, thinner at every one.

- **What stays from the simulation:** the stems, the main limbs, the leaves (nine sprays in ten keep theirs within 16 cm), hanging strands, the boughs of spruces, firs and larches, and dead stubs.
- **What is laid:** a branch to the leaves farthest from any wood, then to the next. Each leaves older wood near by, at the species' own angle (38 to 66 degrees), going outward, and sooner from thin wood than from thick.
- **What is put right:** a limb that folds back on itself is drawn straight, and thick wood bends round and not square. A weeping tree keeps its arches.
- **How thick it is:** by the leaves a branch bears.

There is no option for it.

The same seed gives the same tree as long as the grower stays as it is. When a version of the library grows trees differently, files baked before it are not used, and have to be baked again. `checkCooked` tells you: see [LOADING.md](LOADING.md#baking-a-set-of-shapes). The exception is a file used with `shapes: "pack"`: its old trees are still drawn, with their meshes made again at every load. Nothing says that they are old, so bake it again to get the new ones.

[CAMBIUM_BENCHMARK.md](CAMBIUM_BENCHMARK.md) has the photographs and measures it is held to.

### Ideal trees

`ideal` draws a tree toward a perfect one of its kind, for a game or a picture rather than a natural wood: a clean outline, leaves gathered in masses, and calmer limbs. It runs from 0 (off, the default) to 1.

```ts
import { type TreeSize, type TreeSpecies, growCambiumTree } from "webgpu-trees";

export const idealTree = (species: TreeSpecies, size: TreeSize, seed: number) =>
  growCambiumTree(species, size, seed, undefined, { ideal: 1 });
```

- It works on broadleaves with a spreading or rounded crown, on pines, on spruces and other spires, on willows and birches, and on eucalyptus. A column such as a Lombardy poplar, a palm or a shrub grows as it does without it.
- The tree keeps the size you ask for.
- Each value grows a tree of its own from the same seed. If you draw a tree and collide with it, ask for the same value in both.
- Most have more leaves than the natural tree, and so cost more to draw: an oak about 1.7 times as many sprays, a weeping willow about twice, a spruce about a tenth more.
- In the lab: `/lab/gallery.html?growth=cambium&ideal=1`.

## The classic grower

`growTree(species, size, seed)` grows one tree. In order:

1. **The outline.** The crown's shape, turned round the trunk, from `size.crownBase` to `size.height`. Nothing grows out of it. An umbrella pine's crown stays at the top, however low you ask for its base.
2. **The trunk and its great limbs.** The trunk rises bare to the crown. Limbs leave it one by one round it, the lowest widest and the highest steepest. A forked trunk or a clump of stems is decided by the tree's own seed.
3. **Growing from buds, in the light** (Palubicki et al. 2009): eleven rounds in which each bud gets light by what shades it, grows by the light it gets, and is shed if it gets too little. So the crown becomes a shell of lit shoots on bare limbs.
4. **Leaves** hang in clumps near the ends of the lit shoots, bigger where there is more light.
5. **The wood** is smoothed and bowed by its weight. Conifers grow whorl by whorl instead: a leader, with boughs round it.
6. **Twigs that lead to no leaves** are dropped.
7. **The tree is fitted to its size**, by a few percent.
8. **Thickness** follows the pipe model (Shinozaki et al. 1964): a branch is as thick as the twigs it feeds. A long bare trunk tapers as measured trunks do.

`stemsAt(tree, y)` says where the wood crosses a height and how thick it is there: at 1 m, a forked tree's stems, for a collider.

## The seasonal grower

`growSeasonalTree(species, size, seed, stand?)` grows a tree in flushes, one after another. It is an older grower, kept for scenes that use it and for its one gift: it can show the same tree at several ages. `growSeasonalSkeleton` gives the tree before it is fitted to a size, with the flush in which each shoot formed.

```ts
import { ALL_SPECIES, OPEN_STAND, growSeasonalSkeleton } from "webgpu-trees";

const oak = ALL_SPECIES.find(s => s.name === "Oak")!;
const woodland = { ...OPEN_STAND, enclosure: 0.9, canopy: 1.1, gap: 0.25 };
const history = [{ fromFlush: 12, stand: OPEN_STAND }];
export const young = growSeasonalSkeleton(oak, oak, 7, woodland, { flushes: 8, siteHistory: history });
export const older = growSeasonalSkeleton(oak, oak, 7, woodland, { flushes: 20, siteHistory: history });
```

This follows one oak from shade into a clearing. Keep the size the same in both calls. A flush is one growth of shoots, not a year.

`growSeasonalPatch` grows up to 24 trees or shrubs together, so that each shades the others. Positions are in metres. `fitSeasonalSkeleton` makes wood and leaves from one of the results without growing it again.

```ts
import { ALL_SPECIES, fitSeasonalSkeleton, growSeasonalPatch } from "webgpu-trees";

const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
const patch = growSeasonalPatch([
  { id: "west", x: 0, z: 0, species: oak, seed: 7 },
  { id: "east", x: 5, z: 0, species: oak, seed: 19 },
], { flushes: 18 });
export const west = fitSeasonalSkeleton(oak, oak, 7, patch[0].skeleton);
```

In `createTrees`, `growthModel: "seasonal"` selects it and `seasonal` takes its options (`SeasonalGrowthOptions`). `scans: { bakedPineShoots: true }` gives its pines modelled needles near by.

The method is that of [Pałubicki et al. (2009)](https://algorithmicbotany.org/papers/selforg.sig2009.html). What was learnt while making it is in [Seasonal tree growth lessons](../../../docs/SEASONAL_TREE_LESSONS.md).

## Palms

A palm does not branch, so all three growers hand it to one of its own (`growPalm`). One stem grows from one tip, and the crown is its leaves, set round the tip one after another: the unopened spear upright in the middle, young leaves rising, old ones drooping, dead ones hanging against the stem.

The fronds keep near their species' size whatever crown you ask for. A crown wider than deep holds them flatter; a deep narrow one lets them hang.

| Field | What it says |
| --- | --- |
| `palmLeaf` | `"feather"` (date palm, queen palm) or `"fan"` |
| `whorl` | How many green fronds |
| `plumose` | How far a feather palm's leaflets stand in several planes |
| `frondWidth`, `fanDroop` | How wide the leaves are, and how far a fan's tips droop |
| `pruning` | How it is kept (below) |
| `skirt`, `deadColor` | How far down dead leaves hang when nobody cuts them, and their colour |

`pruning` can be said of a species or of one tree (`TreeInstance.pruning`, or `prunings` beside a packed list):

- `"natural"`: every leaf it has, the dead ones hanging in a skirt.
- `"skirt"`: cut back to a short skirt.
- `"skinned"`: the dead and drooping leaves cut, the stem clean. A fan palm's default.
- `"pineapple"`: only the leaves that rise are left, over a trimmed ball of leaf bases. A feather palm's default.

A palm's level of detail goes by the size of its crown and not by its height. Palms cannot be exported as `.glb`.

## Where a tree stands

A tree at a wood's edge keeps long low branches on its open side. Inside the wood it has a crown only high up, on a bare trunk. `createTrees` sees to both.

**Its stand.** For each tree, `standsOf` works out from where its neighbours are and how big their crowns are:

| In `Stand` | Meaning |
| --- | --- |
| `enclosure` | How closed it is all round: 0 in the open, about a half at a straight edge, 0.8 and more inside a wood |
| `lopsided`, `openX`, `openZ` | How much more on one side, and which way is most open |
| `canopy`, `gap` | How tall the neighbours stand, and how far off |
| `slopeX`, `slopeZ` | How far the ground rises for each metre along x and along z. You say this one: it is not worked out |

You can say any of it yourself, tree by tree (`stand`, or `stands` beside a packed list).

**Three kinds are grown from it**: a tree in the open, at an edge and inside a wood. Each is grown in the light its neighbours leave it. An edge tree is then turned so that its leafy side faces the open. Shrubs and palms grow as in the open wherever they stand.

**It is lit as it stands.** Neighbours hide the low sky and the low sun, so the inside of a wood is dim and its edge is bright. A tree alone, or trees 30 m apart in a park, are not changed at all.

**On a slope** (Cambium only). Say how the ground rises under a tree and it grows for that ground:

```js
{ x, y, z, species: 3, stand: { slopeX: -0.4, slopeZ: 0 } } // the ground falls 0.4 m for each metre along x
```

- **The trunk** grows up, not square to the ground, and leans a little down the hill, where the sky is open. How far is up to two genes: how strongly its kind turns to light (`phototropism`) and how strongly it holds itself upright (`leaderGravitropism`). On 30° an oak leans about 7° and a spruce about 4°. Its base stands on the hill on every side, and `footOf` gives that same base.
- **The crown.** The tree is grown twice. The first time shows how much light each limb has on the hill, against the same limb on level ground. The second time each limb reaches and turns by that. A tree alone reaches a little out over the hill, and one in a wood more, as its neighbours up the hill shade it.
- **Shapes.** Ground under 10° counts as level. From there, trees share shapes grown for a gentle slope or, from 25°, for a steep one, and each is turned so that its way down is the hill's. This makes up to three times as many shapes for a species that stands on all three. `variants: { mostVariants }` holds a whole set to a number: [Many trees from a few](DRAWING.md#many-trees-from-a-few).

A tree with no slope given is the same as ever.

No angle is set by hand, so it can be checked against what has been measured. Of some 299,000 leaning trunks in German woods, 77 % of the beeches and 74 % of the oaks leaned down the hill, and 52 % of the spruces ([Lamprecht and others, 2020](https://www.mdpi.com/2072-4292/12/22/3744)). Crowns stand down the hill of their trunks, broadleaves' further than conifers' (Getzin and Wiegand, 2007). Wind and snow, which bend trees on real hillsides too, are not in here.

More kinds take longer to grow. They cost nothing more to draw. `variants: { stands: false }` turns this off.
