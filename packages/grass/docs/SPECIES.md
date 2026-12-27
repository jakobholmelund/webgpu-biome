# Species, mixes and flowers

What a row of grass data says, the rows that ship, how to mix them into a meadow, and where the numbers come from. Back to the [README](../README.md).

- **Species** are rows of plain data (`species.ts`): height, leaf width, how
  the tip ends, splay, stiffness, clumping, colour and so on. The shaders
  name no species; they read the row. Nor need a row be a grass: `stem`
  makes its leaves round, stiff stems and `tussock` stands it in tussocks
  with open ground between, which together are a rush (`MORE_PLANTS.rush`,
  soft rush, for a marsh; the lab's "Soft rush" scene), and `flower` puts a
  rush's brown tuft of flowers on the side of some of its stems. Up to
  sixteen species (`MAX_SPECIES`). What a species costs is mostly its
  ground picture, 4 MB here and a third more on the graphics card, and the
  grass keeps as many as it is given species; `speciesMap` keeps a channel
  to each row its map may hold (`rows`), four to a layer of one array texture.

## Heights of cut

`TURF_SPECIES` are eight rows at heights in real use, from 3.2 mm turf to a hay meadow. The close-mown ones carry the names turf keepers give them:

| Row | Height | Rolled or mown as |
| --- | --- | --- |
| Green | 3.2 mm | fine turf, 2.3 to 7 mm |
| Collar | 8 mm | its edge, 6 to 12 mm |
| Fairway | 11 mm | sports turf, 8 to 19 mm |
| First cut | 32 mm | a garden lawn, 25 to 35 mm |
| Rough | 64 mm | long mown grass, 64 to 100 mm |
| Deep rough | 125 mm | 100 to 150 mm |
| Fescue in seed | 30 cm | unmown, or cut once a year |
| Hay meadow | 60 cm | 50 cm to 1 m before the cut |

The ranges are from published guidance for turf keepers (STRI, USGA, GCSAA). Each mown band is a separate mower at a fixed height, so its edges are steps
(`edgeBlend` 0); rough into native grass is not kept, and is not sharp.

## More grasses

`GRASSES` holds every species here by a name, and a host makes its own list from it. It gathers `TURF_SPECIES` (above), `MORE_TURF` (bermuda, a bluegrass lawn), `MORE_PLANTS` (soft rush), `NATIVE_GRASSES` (below) and `MORE_GRASSES`:

| Name | What | Height |
| --- | --- | --- |
| `poaGreen` | Fine turf gone over to annual meadow-grass: lighter, broader-leaved, seeding at 3 mm, the bent left in it in darker patches | 3.2 mm |
| `kikuyuFairway`, `kikuyuRough` | Kikuyu, a warm coast's: a dense springy mat of broad stiff folded leaves | 13 mm, 50 mm |
| `fescueGreen`, `fescueFairway` | Dry coastal turf: fine fescue, needle-leaved, the densest turf, grey-green and browning on the crowns where it is not watered | 4.5 mm, 10 mm |
| `marram` | Coastal dunes: rolled grey-green leaves in tussocks, many dead | 80 cm |

Their habit was set by eye, as the others' was. Kikuyu has its
own flowers, its stamens: white threads out of the mat after a mowing.
Marram carries its pale seed spikes on a few of its stems (`seedShare`,
the share of a species' stems in seed, which then stand a fifth over the
leaves) and stands in tussocks further apart than the field's clumps
(`clumpScale`, a multiple of `look.clumpSize`), with open ground between.

## Native grass, as mixes

Ground nobody mows but once a year is never one grass. `NATIVE_GRASSES`
holds the grasses such ground is made of, each as it stands in high
summer, gone to seed, with leaves and stems from the floras (Kew's
GrassBase, the Flora of New Zealand, Flora of Victoria, Flora of North
America):

| Name | What | Leaf |
| --- | --- | --- |
| `sheepsFescue` | Dry, thin, sandy and acid ground: bristle leaves in dense grey tufts with ground between | 0.3–0.6 mm |
| `commonBent` | Flat green leaves and a loose panicle of purplish-brown spikelets, a reddish haze in seed | 1–2.5 mm |
| `yorkshireFog` | A damp, rich meadow's: soft, hairy, pale grey-green leaves, pinkish panicles | 3–10 mm |
| `sweetVernal` | The first meadow grass to flower: a gold, spike-like panicle | 2–6.5 mm |
| `wavyHairGrass` | Acid heath: thread leaves in tufts, silvery-purple panicles on wavy branches | 0.3–0.6 mm |
| `creepingBent` | Left unmown on a wet or grazed coastal meadow, with red fescue: runners, flat leaves, a purplish panicle | 0.5–5 mm |
| `saltmarshRush` | A rush of coastal meadows the sea reaches in winter: wiry dark stems in loose tufts | stems |

A stand of several is a mix: one grass is the stand's body (its lead)
and the others grow in it in patches of their own sizes.
`mixedMap(source, mixes)` wraps a host's map: where the map says a mix's
lead, each member takes its share of the place in colonies about its
`patchSize` across, and the lead keeps the rest.

```ts
import { GRASSES, type MapSource, mixedMap } from "webgpu-grass";

// Red fescue is the stand's body; sheep's fescue and common bent grow in it.
export const species = [GRASSES.fescueInSeed, GRASSES.sheepsFescue, GRASSES.commonBent];
export const withMix = (map: MapSource) => mixedMap(map, [
  { species: 0, members: [{ species: 1, share: 0.3, patchSize: 1.5 }, { species: 2, share: 0.15, patchSize: 2 }] },
]);
```

The ground between a stand's stems is not the same everywhere: sand under thin coastal fescue, peat on a heath, mud in a wet meadow.
`Species.soil` is what the ground's colour is multiplied by under that
species (the host's ground, under `groundShade`), so a mix's thin patches
can show their own soil.

A member may be `NO_GRASS` instead of a row: bare ground in patches,
where the host's own ground shows (sandy scrapes, thin ground on a heath).

The members are rows of their own in the species list, so a mix's flowers
are its members' (`Species.blooms`), up to four to each. A patch is part
of its stand: the place's distance to another stand stays the map's, so
tufts, flowers and a stand's straying edge are as they were, and two
grasses of a mix run into each other at a patch's edge as far as each
lets its edge stray (`edgeBlend`). A member costs nine looks at a hash for
every place the grass asks about.

A member's `chance` (that a square of its has a colony) may be given
instead of worked out from its share: a host whose physics uses the same patches (bare ground) gives the physics' own number, so the
two have the very same colonies.

The colonies are worked out by plain arithmetic in `src/mixshare.ts`,
which the shaders' half follows step for step: `mixAt(mix, chances, x, z)`
says which grass grows at a place, and `test/mix.test.mjs` holds each
member to its share within two points. `mixChances` throws on a mix that
cannot be had: members taking more than the whole stand, or one wanting
more of what the members before it leave than its colonies can cover
(`mostCover`, about three fifths).

The habit and the colours were set by eye from the floras' words. A
grass's seed heads stand a fifth over its leaves, whatever the floras say
(wavy hair-grass's stems stand far over its leaves); how big the patches
of each grass are in a real stand was not found, and the sizes in the
example are guesses from how each spreads.

## Flowers

A species can have up to four flowers in it (`blooms`). Each names a
flower (`"daisy"`, `"buttercup"`, `"dandelion"`, `"clover"`,
`"speedwell"`, `"selfheal"`, `"kikuyu"`, `"oxeye"`, `"redClover"`,
`"catsear"`, `"knapweed"`, `"yarrow"`, `"harebell"`, `"birdsfoot"`,
`"plantain"`, the coast's `"thrift"`, `"seaAster"` and `"seaPlantain"`,
or one of the host's own, given as `flowers` when the grass
is made) and says how many to the square metre in the heart of one of its
colonies (`perM2`), the share of the stand's ground its colonies take
(`cover`), and where on the ground they take (`site`: creeping buttercup in
the wet hollows, cat's-ear on the dry banks, by the lie of the ground as a
species' patches go). A flower with `where: "patches"` grows only in the
species' patches, as white clover flowers where the clover is. Up to
sixteen kinds of flower are drawn at once.

Flowers grow as the plants of open grassland do, not evenly. Each flower
comes in colonies, a plant's runners or its own seed about where it took:
thickest at a centre and thinning out from it, some small and a few large
(`Flower.colony`, the radius most of one's flowers stand in, broad for a
creeper such as yarrow or white clover, small for one that only seeds near
itself). Ecologists draw clumped plants the same way (a Thomas cluster
process); no one has fitted one to these flowers, so the sizes are set from
how far each creeps in a year and how far seed falls (see `FLOWERS`). The colonies stand only where the ground suits that flower: a
slow noise of its own over some thirty metres, so one bank has it and the
next has none; the lie of the ground (`site`); and out of the trees' shade,
where a host says how much of the day's light a place goes without
(`world.shelter`; `Flower.light`, the least light it flowers in). A few
strays grow between colonies, and a flower's heads come up a few together,
from one plant. So most of a stand's
ground has none of a given flower and some has it thick. A flower stands
at its own height; in grass as tall as it is or taller it reaches up by up
to two fifths again, and no more, so a short flower in long grass is down
among the leaves.

A grass's seed heads (`seedShare`, the share of its stems in seed) come in
patches too: some ground a few metres across thick with heads and the next
with hardly one, and a slower swell over tens of metres; `seedShare` is
the share over the stand as a whole.

A `Flower` is plain data, as a species is: its form, how many petals, how
long and broad, how far they rise from flat (or, below nothing, hang), the
centre's breadth and how tall it is, how tall it stands, two colours. The
forms: a disc, petals about a centre (a daisy; with lift, a clover's ball;
with a tall centre, a knapweed's brush over its dark knob; hanging, a
grass's stamens); a spike, florets up a core (selfheal, plantain); an
umbel, florets over a low domed top (yarrow; a few large ones, a trefoil's
pea flowers); a bell, a cup that hangs from its stalk (harebell). Each is
as near as so few surfaces come: a pea flower is a cupped petal, a stalk has
no branches or leaves, and heather, a shrub, is not a flower in grass.

Within a few strides of the eye a flower is its petals, its centre and its
stalk; from there to about nineteen metres it is a dot of its colour, and
beyond that nothing. It nods in the wind and is lit and shaded as the
grass about it is, but not tinted as the grass is to match its ground: a
host that puts its ground's colours in `world.tint` gives the light alone
as `world.light`, which flowers take. `look.blooms = false` draws none.
Where each place has a flower, and which, is worked out once a frame in a
compute pass, which passes over the places that cannot have one or could
not be seen (no flowers in the species, too near or too far for the
square, behind the eye) before the colonies are looked for, and the
flowers are drawn without the empty places: `stats.flowersDrawn` says how
many, when `grass.countDrawn` is asked. In `TURF_SPECIES` the mown rows have none. The deep rough has cat's-ear,
bird's-foot trefoil, ox-eye daisies and creeping buttercup; the fescue
cat's-ear, ox-eye daisies, harebells and yarrow; the meadow buttercups, red
clover, ox-eye daisies and knapweed. A lawn (`MORE_TURF.bluegrass`) has
daisies, clover and speedwell. Which grow where is from the floras; how
many was set by eye.

Not done: an object or a foot does not flatten or hide a flower, flowers cast
no shadow, nothing flowers by the season (a host that has a date can
change `blooms`), and a daisy's thirty-odd rays are drawn as sixteen.

The way a head is built, each petal a small curved surface with nearer
and further drawings of it, follows
[Inkwell's WebGPU flower field](https://github.com/siliconjungle/inkwell-webgpu-flowers)
(MIT). None of its code or art is used.

## Where the numbers come from

A species' leaf breadth and, for the grass nobody mows, its height are set
against these floras, which can be read and reused freely:

| Source | What | Terms |
| --- | --- | --- |
| [Flora of Australia](https://profiles.ala.org.au/opus/foa) | The turf grasses as they grow wild there: creeping bent, perennial rye, Kentucky bluegrass, annual meadow-grass, red fescue, bermuda; JSON for each | CC BY, © Commonwealth of Australia |
| A. S. Hitchcock, *Manual of the Grasses of the United States*, 2nd ed. (USDA, 1950), [Internet Archive](https://archive.org/details/manualofgrasseso200hitc_0) | Creeping bent, annual meadow-grass, American and European beachgrass | Public domain (a US government work) |
| *Flora Iberica* XVII and XIX(II), through [Plazi](https://tb.plazi.org) | Marram, kikuyu, soft rush | Plazi publishes its treatments as CC0 |
| Wessapak et al., Cenchrus in Thailand, *PhytoKeys* 234 (2023) | Kikuyu | CC BY |

Each species' note in `species.ts` gives the figures it was set against.
A mown grass is drawn at the narrow end of its range, as a mown leaf is.
The floras give no petal counts or flower sizes in a form that can be
reused, so the flowers' are from the floras' prose (Stace; Clapham, Tutin
and Moore). How a leaf leans, droops and twists is not measured anywhere
here: it was set by eye.

The habit of the shipped rows was set by eye beside photographs of the real grass. It is a likeness, not a measurement: no leaf was measured from a photograph.
