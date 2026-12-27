# How trees are grown

How a species' row of numbers becomes a tree. There are three growers, chosen with `growthModel`: `classic` (the default), `seasonal` and `cambium`, the fullest and the one the realistic look is made for. Back to the [README](../README.md).

- [What a species says](#what-a-species-says)
- [The classic grower](#the-classic-grower)
- [The Cambium grower](#the-cambium-grower)
- [The seasonal grower](#the-seasonal-grower)
- [Palms](#palms)
- [Where a tree stands](#where-a-tree-stands)

## What a species says

A tree is known first by its outline, and then, nearer, by how it is put
together: whether one stem runs to its top, at what angle its limbs leave
it, how they bend along their length, how its twigs run, where on them its
leaves are. Two trees of the same outline, one with a spruce's drooping
boughs that turn up at their tips and one with an oak's crooked limbs run
out level, are not mistaken for each other a hundred metres off. So each
species' row says these things too, and the grower grows them.

[MORPHOLOGY.md](MORPHOLOGY.md) is where the numbers come from:
for each species its form, branching, foliage, bark and the few traits it is
known by, every number tagged as read from a source (`[S:...]`, the sources
and their licences listed at its end), estimated (`[est.]`) or seen in the
field (`[obs.]`), and a table of what a grower needs. It is our own
synthesis, with citations; TALLO's measured crowns (Jucker et al. 2022,
CC BY 4.0) give each species' crown radius for its height in a forest.

What a row may say, over its `branchAngle` and `bend` (all left out, a row
grows as it did):

- **`limbAngle`** `[top, base]`: the angle its first-order limbs (a
  broadleaf's great limbs, a conifer's boughs) leave the trunk at, at the top
  of its crown and at its base, in degrees from upright. A Norway spruce's
  top boughs rise and its low ones droop (`[45, 115]`); a white pine's stand
  out at right angles below and rise above; a willow's main branches rise at
  40 to 45 degrees (Trees and Shrubs Online).
- **`limbCurve`** and **`limbCurveBack`**: how a limb turns along its length,
  Weber and Penn's curve and curve-back: over its inner half, and over its
  outer. A spruce's J-curved bough droops and turns up at its tip (-30, +50);
  a Torrey pine's runs out level, dips and turns up into its candelabra (-10, +30); a
  willow's rises and arches over (+5, -35); a Monterey cypress's rises,
  elbows and runs level (-50).
- **`zigzag`**: how far a fine branch turns at each node where its tip died and
  a side bud took the lead (sympodial growth: a plane's, a sycamore's
  twigs, 25 degrees), or none (a maple's, whose terminal bud goes on). Grown
  into the wood after it is smoothed, which would iron a zigzag flat.
- **`zigzagRun`**: how far a crooked tree's wood runs straight between elbows
  (m): a California sycamore's limbs and branches turn, wander and seek the
  light all at once at each elbow, rather than a little at every internode,
  which drawn as a curve through its nodes was a wavy line hanging in the
  gaps between its pads (`test/crooked.test.ts`: it turns back a fiftieth as
  often a metre, its limbs as crooked).
- **`phyllotaxis`**: how its side buds are set round a shoot, by the golden
  angle (most trees), opposite and crossed (a maple's: one of each pair
  grown), or in two ranks in the shoot's plane (a beech's flat fans).
- **`sprayHang`**: how far a conifer's side shoots hang from their bough, from
  a fir's flat spray to a Norway spruce's comb or a cedar's hanging sprays;
  drawn as sheets, its boughs' edges fall in curtains as far again, more low
  down, so a Norway spruce is a closed dark cone and not tiers of lace.
- **`canopyLift`**: how much of the crown's underside is cleared of leaves,
  a bowl from its rim up into its middle, so its limbs show beneath it: a
  stone pine's umbrella on its bare vase of limbs, a headland cypress's. Only an
  open-grown crown: fitted narrower than 0.8 of its depth it is lifted less,
  and not at all as a column (radius under 0.35 of its depth).
- **`fork`**, **`forkStems`**, **`forkSplits`**: where a broadleaf's stem divides
  below its crown (a share of the crown's base), into how many stems (2 to 4),
  and how many times each divides again in V-forks before its arms are limbs: a
  stone pine's sinuous stem forked into a few thick crooked stems. Without
  `forkSplits`, each stem is a trunk of its own with its share of the crown
  (below).
- **`forkShare`**, **`forkSpread`**, **`forkStemsMost`**: the share of its
  trees whose trunk forks, how far one tree's fork strays from `fork` (either
  way, a share of the crown's base: from near the ground to under the crown),
  and the most stems a fork has (`forkStems` the least). Each tree decides
  from its own seed (`formOf`): a parkland oak's forked trunk, a coast live
  oak's or a Monterey cypress's two or three leaning trunks from near the
  ground.
- **`stemShare`**, **`stemRange`**: the share of its trees that grow as a
  clump of a few stems from one root plate, and how many ([least, most], 2
  to 4): a silver birch's or a black alder's stool, a eucalyptus's regrowth.
- **`pads`**: how far its leaves gather into flat-topped pads, each branch
  off a great limb keeping only the leaves near its top, with air and bare
  wood under each: a Monterey cypress on a headland, an old Scots pine's
  plates, a Torrey pine's tufts on bare limbs. A small or narrow crown, lit
  through, is in pads 0.9 at most.
- **`lean`**: how far a tree's trunk leans (degrees), grown so: from its foot,
  holding most of its lean up its bole and turning upright near its crown's
  base (or its fork), its crown grown upright from there, near over its foot,
  each tree its own way (from its seed on a stream of its own, so a lean bends
  the tree it is and grows no other): a Torrey pine's on the bluffs, a
  California sycamore's. A tall bole under a narrow crown leans less (no further
  aside than 0.3 of its crown's radius; a column, under 0.35 of its depth wide,
  not at all), and none in a stand.
- **`clusters`**: how far its leaves gather into a few bunches hanging at its
  branches' ends, with sky between them: each branch off a great limb keeps
  its leaves only on its last shoots, the bunch bigger and hanging a little
  under them, and a share of its branches bear none, their wood shed back to
  the limb (a blue gum's pendulous clumps of sickle leaves). A small or narrow
  crown, grown in a wood, has none: it is many sprays all through.
- **`buttress`**: how far its foot spreads into buttresses and flutes, more
  of them and higher (a western red cedar's, a Sitka spruce's).

Two things follow from the row without a setting. A conifer that keeps its
leader and wears needles or scales (a spruce, a fir, a cedar) has a spire:
its leader clothed in needles all round over its last few metres, finer to
its tip, its last whorls' boughs short, so its top is a dense point and no
bare stick; drawn as sheets, round the leader, splayed out and up as a fir's
top shoots are (one crossed pair, mid). And a pine (`leafKind: "pine"`)
carries its needles as a pine does, in brushes at its shoots' ends, the
wood behind them bare, because a pine keeps its needles only on its last
few years' growth: its sprays are brushes on forked shoots (real), plates
of upright tufts held level (painterly), never a fir's flat combs, which
made a pine read as a fir.

What draws the eye as wrong first is wood with no leaves where a tree would
have them: a twig poking out of a conifer's needles. A conifer drawn in
sheets keeps a twig only where its needles lie close over it, and any twig
whose end its boughs' sheets still miss is given a sheet of its own along
it (`test/morphology.test.ts` holds every twig end under its sheets, near and
mid).

`test/morphology.test.ts` holds the species to the reference's numbers that
a grown tree can be measured for: the sourced ones within what measuring a
grown tree allows (a spruce's leader to its top and straight; a willow's
and a stone pine's limb angles; a white pine's boughs square to its stem
below and rising above; a coast live oak's limbs leaving a trunk of 1.2 to
2.4 m and running out level; upper spruce boughs rising and lower ones
drooping; a plane's twigs zigzagging more than a maple's; every row's crown
wider for its height than TALLO's forest median, and grown at that median a
crown of many sprays in its box), and the estimated ones as soft walls,
with a margin, saying so (each species' limb angles, J-curves, whorls, open
crown ratios, the cypress's pads, the gorse's mound to the ground, the stone
pine's bare limbs under its umbrella).

### Outlines, old pines and weeping trees

The oak's, the Scots pine's, the spruce's, the Aleppo pine's and the stone
pine's proportions (crown reach and base for height) and outlines are
measured from photographs of open-grown trees (`test/outlines.json`; each
grows within 12% of its photograph's outline, `test/outline.test.ts`). An
old pine has given up its leader: the Scots, Torrey, Aleppo, Monterey and
stone pines are grown as broadleaves, with needles. A stone pine's stem, sinuous
or leaning a little as it is crooked, forks a third of the way up (`fork`, a share
of its crown's base, each tree a little higher or lower: `forkSpread`) into two or
three thick crooked stems (`forkStems` to `forkStemsMost`, each tree its own; the stem's wood
shared among them by the pipe model, each half or more its thickness), each of which
divides twice more in V-forks (`forkSplits`), rising and then leaning out further at
each, their last arms the limbs that reach out under the umbrella: the dark fan of
limbs under its canopy. A V-fork's two arms share what the crown gives them by the
light each gathers, neither favoured. Its crown is some three times as wide as deep
and flat on top (`test/pines.test.ts`); its outline test still reads the Roquebrune
photograph, whose low left is another tree behind it. Grown narrow in a wood (a crown
less than a third as wide as deep) its limbs leave its stem one by one, as any tree's.

A crown's outline is its `shape`'s, made round (`CROWN_OUTLINES`): widest
some way up, upright there, curving in above and below. `crownPeak` (0..1)
says how far up the crown it is widest and `crownRound` how round it is
above that (the exponent of a superellipse: 1 a cone, 2 an ellipse, 3 or
more a flat top; Rautiainen et al. 2008 measured 1.35 for Scots pine and
1.42 for Norway spruce), over the shape's own; `lobes` (0..1) makes it
lumpy, bulging out in a few directions and falling back between. A
broadleaf's `scaffolds` are its great limbs (4, and one more for every
third of `leader`, if left out), and `shed` (0..1) how readily it drops its
shaded branches (from `openness` and `branchiness` if left out).

A palm (`architecture: "palm"`) is grown as a palm (`palm.ts`; see *Palms*).
A broadleaf or a shrub that
weeps (`weep`, 0..1) hangs whips from that share of its outer twigs and of
the tops of its upper limbs' arches: a short arch out, then straight down to
as low as the crown's base, leaved all along and over its arch (the willow's
curtain, the birch's tresses). Past the crown's outline a whip goes no
further out and turns down the sooner; drawn back in to it, a whip arching
out of the crown's narrow top turned back on itself, a loop of wire over the
crown. A crown that weeps half or more (a willow's) has its top clothed: once
it is thinned and fitted, every piece of wood in its upper half that no
clump's core lies over gets a whip's spray over it, the highest first, so no bare limb stands over its dome of leaves (`test/weep.test.ts`); the realistic look's sprays there spring from as high
as their clump is hung (`FixedCards.lift`), not from the wood under it.

A species may lean (`lean`: the trunk leans from its foot and turns upright near its
crown's base, so the crown stands over its foot; the Torrey pine's, the California sycamore's), and a
host leans a tree at most 3 degrees besides.

## The classic grower

`growTree(species, size, seed)` grows one tree, the same every time for the
same arguments, in plain arithmetic (no three).

0. **Its crown, kept to its top where it is an umbrella pine's.** A stone
   pine's crown (an umbrella's: a flat top, `crownRound` over 3, on limbs
   that divide in V-forks, `forkSplits`) is never deeper than one and a half
   of its radius, or three tenths of its height if that is more, up to 1.8
   of its radius, its stem clean under it (`umbrellaCap`): drawn up in a wood or a planting, its
   crown is "small and confined to the top", and a survey's crown base under
   it is its neighbours' or a few low shoots. Fitted 20 m tall on a crown
   from 3 m, its crown down the whole column was a tower of stacked
   cushions. It keeps the size it was asked for, as a crown its stand has
   lifted does, so the fit leaves its crown at its top.

   **Its habit at its size** (`age.ts`). A species' row is its specimen, a
   tree old enough to show all it comes to, and most trees a survey hands
   over are smaller or narrower. So a broadleaf's row is taken as its own
   size grows it: how young it is, by its height or its crown's reach beside
   its specimen's, whichever is more (none at 0.8 of it, all at 0.3), fades
   what comes with age: a flat or umbrella top rounds, its pads and its
   blue gum's hanging bunches are fewer, it keeps its leader, its trunk is
   not yet forked (a stone pine's V-forks) nor its underside lifted bare; and
   how much narrower its crown is for its depth than its specimen's rounds a
   flat top too, to a dome at half as wide (docs/MORPHOLOGY.md, *Young, old
   and narrow trees*). A tree at its specimen's size grows exactly as its row
   says; palms, whorled conifers and shrubs do at any size, and a weeping
   tree weeps young.
1. **The crown's outline**: the shape's profile (above), turned round the
   trunk, `size.crownRadius` round, from `size.crownBase` to
   `size.height`. Nothing grows out of it.
2. **The trunk and its great limbs** (a broadleaf or a shrub). The trunk
   rises bare to the crown's base. Its scaffolds leave it one to each slot
   up the top part of it (a longer part the more it keeps its leader),
   round it by the golden angle, the lowest leaving widest and the highest
   steepest (as Weber and Penn set a tree's first branches): each turns up
   or down by `bend`, arches over by its weight, wanders by `crooked`, and
   reaches out to the outline. The trunk goes on up the crown as its leader,
   all the way if `leader` is 1. A shrub's stems, leaning out from feet
   spread within a third of the crown, are its scaffolds.

   A tree whose trunk forks, or that grows as a clump, is decided by its own
   seed (`formOf`: its species' `forkShare` and `stemShare`; in a closed wood
   fewer, and those that fork do so higher, its stem drawn up). Its trunk
   rises from one root plate to where its stems part (a clump's a little
   over its root flare; a fork's where its form says, never under its root
   plate nor within a fork's first piece of breast height). There they stand
   side by side, each stepping out to its own side so its outer bark runs on
   from the trunk's, and lean apart, eased in over a few trunk radii (a trunk
   bent harder than its thickness folds over on itself), then turn up: an
   excurrent tree's stems nearly upright, a decurrent one's leaning out to
   some 38 degrees. Each is a tree's stem of its own: its leader rises to the
   middle of its share of the crown, its great limbs (`scaffolds`, shared out)
   leave it round its own side, and its wood keeps to its share (the part of
   the crown nearer its share's middle than another's, by a little): one
   crown, the stems' parts touching, not crowns heaped into a blob. The light
   at a fork is shared by what each stem gathers, neither favoured. Their
   radii: each stem a bole of its own, its area at the fork its share of the
   trunk's (Leonardo, Δ 2), swelling a little into the trunk where it leaves
   it; under breast height the stems' areas there together are the size's
   `trunkRadius` (a clump's basal area), over it the trunk is measured there
   as one stem is. The fit to the size keeps the fork where it grew.
   `stemsAt(tree, y)` gives where its wood crosses a height and how thick:
   at 1 m, a forked tree's stems for a host's colliders.
3. **Growing from buds, in the light** (Palubicki et al. 2009, made light),
   eleven cycles of: every bud's light, from how much wood above shades its
   voxel (each node shades a pyramid under it); that light gathered down to
   the foot and handed back up as what to grow with, at each fork more to
   the main axis than to the lateral (Borchert and Honda's model, its
   leaning from `leader`), a scaffold as much as its trunk; each bud growing
   as many internodes as it is given, turned towards the least shadow it
   sees and up or down by `bend` (a shoot keeps some of its last
   internode's turn into the next, so it bends over several and does not
   zigzag), with a lateral bud at every internode by the golden angle at
   `branchAngle`; and every branch that gathers too
   little light for its wood shed (`shed`). So the crown is a shell of lit
   shoots on bare, branching limbs, its inside shed as it shades.
4. **Leaves** hang in clumps on the lit shoots near their twigs' ends (the
   deeper the species keeps its leaves, `foliageDepth`, the further back),
   bigger the more light they have, and never more than a fifth of the
   crown's radius round (a crown grown narrow in a wood is many sprays, not
   a few balls on a stick; a column, narrower than 0.35 of its depth, a sixth).
   A crown narrower for its height than its specimen's has its clumps smaller
   by as much (to 0.6 of what its height gives them, at the least): as many of
   its sprays across it as its specimen has, not its specimen's few big ones
   crowded in (a stone pine of 12 m on a crown half its specimen's width was a
   tower of four or five big cushions stacked); but a crown of bunches
   (`clusters`, a blue gum's) keeps its bunches' size, fewer across a narrower
   crown, and keeps them in a narrow crown three quarters as much, with sky
   between them (`CLUMP_BUNCHED`, `CLUSTER_NARROW`): a blue gum 26 m tall on a
   crown 3 to 5 m round is drawn up, not young, an open crown of a few heavy
   ascending limbs hung with bunches; of small sprays all through, it was a mop
   on a pole. A broadleaf's clumps are no more than 0.15 of its crown's depth
   (`CLUMP_OF_DEPTH`; a flat-topped kind's cushions and pads excepted): a blue
   gum's crown 2.6 m deep and 10 m across was one sheet of clumps, a lid. A column's leaves are in pads
   at most 0.4 (`pads`): its sky comes from round it as much as from above,
   and a Scots pine drawn up in a wood kept in its old plates was a pagoda of
   balls up its stem.
5. **The wood made good**: where an axis's tip died and the shoot below it
   took the lead, that shoot turned part way back to where the axis ran (a
   twig of such corners is a zigzag); then smoothed (twice, forks held),
   bowed by its weight (thin wood more, `bend` down more), and its straight
   runs joined into single pieces. A tree that weeps then hangs its whips.
6. **Conifers** grow whorl by whorl instead: a leader to the top and
   `whorl` boughs to each of `whorlsPerMetre` (closer in a narrow crown,
   for its interwhorl branches), each as long as the outline
   lets it be (some missing, some broken short), with side shoots along
   their leafy parts; then smoothed and bowed. **Palms** grow a head of
   fronds on one stem.
7. **Dead twigs dropped**: once crowding clumps are thinned, every twig
   that neither bears a clump, nor lies inside one, nor leads to one is
   shed back to the wood that does. So no twig ends bare, and every clump
   has wood leading to it (`test/borne.test.ts`). Wood that strays out of
   the tree's space is shed too: past its reach, or hanging down below its
   crown's base. A forked trunk's or a clump's stems are trunks all the way
   up their leaders, and a limb that leaves a stem low and rises into the
   crown is kept: shed as strays, a Monterey cypress forked low was a bare
   stump. A crown under 1.5 m round, or under four of its trunk's radii, is
   one stem's (`FORK_ROOM_R`): a blue gum's two stems under a crown 1 m
   round leaned out of it. A V-forked stem's arms reach no further out than
   its crown's inside leaves room for, and rise no higher than into its
   crown, however steep its narrow crown holds them (a stone pine with a
   short crown on a tall stem had grown its limbs above its crown, and no
   leaves). A leaning kind (`lean`, a sycamore's) leans at least half as far
   under a narrow crown, and its forked stems bow as crooked as it is.
8. **Fitted to its size**: across so its leaves reach the crown radius, up
   so they reach its height and come down to its crown's base, and drawn in
   to the outline where that moved them out of it. The growing aims at all
   of it, so this is a few percent: up to a tenth across, and more up only
   for a tall narrow crown that did not grow to its top.
9. **The wood's thickness** from the pipe model (Shinozaki et al. 1964): a
   branch's cross-section to the 2.4 carries all the twigs beyond it, the
   branches it has shed and the pipes its own length has outlived, so at a
   fork d^Δ = Σ dᵢ^Δ with Δ near 2.1 (measured trees: 1.8 to 2.3, Eloy
   2011). A bole under a crown that starts above breast height has a taper
   of its own instead: its radius goes as the length of stem above it to
   the 0.6 (between a cone and a paraboloid, as measured boles are), with
   its roots flaring at its foot, at its measured radius at breast height;
   the crown's wood is scaled to meet it where the crown starts. (The pipe
   model alone, reckoned in a small crown's short internodes, swelled a
   long clean bole to many times its top's thickness: a thread under the
   crown.) A species that keeps them (`boleStubs`: birch, oak, alder) has
   dead stubs along a long bole, more just under the crown.

`test/structure.test.ts` holds the wood to what measured trees are: every
species' forks to Leonardo's rule, a broadleaf's great limbs straight
enough (path over chord) and few, and the Scots pine's and the spruce's
upper crowns to Rautiainen's exponents.

## The Cambium grower

Cambium simulates a tree year by year: buds compete for light, branches that lose are shed, and wood thickens under what it carries. `growCambiumTree(species, size, seed)` grows one, `growCambiumGrove` a group that shade one another, and `createTrees({ growthModel: "cambium" })` grows a whole set.

### How it divides

The simulation decides where a tree's limbs go, where its leaves are and how thick its trunk is. The
wood between the main limbs and the leaves is then laid anew (`src/cambium/ramify.ts`), so that it
divides as a bare tree does in winter: step by step, each branch giving off smaller ones all along
it that lean the way it grows, and getting thinner at every one.

- **What stays.** The stems, the plan's main limbs, the leaves (nine sprays in ten keep theirs within
  16 cm of where they grew), the strands of a tree that hangs, the boughs and the side shoots on them of
  spruces, firs, larches and the like, and dead stubs.
- **What is laid.** A branch to the spray farthest from any wood, then to the next: the first come out
  long and the later spring from them. Each leaves the wood there is where it costs it least: close by,
  at the species' own angle (38 to 66 degrees) from the way its limb grows, from wood that has grown
  outward to there and not back in, past the trunk or round it, not where others leave already, not
  straight down to leaves that do not hang, and sooner from thin wood than from thick. A few leaves left
  at the end of a long bare branch are then laid again from nearer wood, where there is any.
- **What is put right on a limb.** A fold back on itself is drawn straight. An arm that leaves its limb
  backward leaves it nearer the stem instead, and a limb ends where it swings back on itself: the rest
  of it is a branch of its own, or goes, and other wood comes to its leaves. Thick wood bends round,
  not square. A tree that weeps keeps its arches.
- **How thick it is.** By the sprays a branch bears, as the tree's own stem thickens with them. One that
  reaches far and bears little is slender but no wire, and none ends in a blunt stub.
- **The tree as it grew**, before this step, is `cambiumTreeAsGrown` in `src/cambium.ts`: for tests and
  tools, not for drawing. `finishCambiumTree`
  takes it the rest of the way. A host that fits a tree to a survey moves its limbs between the two, so that the
  branches are laid where the limbs and leaves end up.
- It has no option: it is part of `growCambiumTree` and `growCambiumGrove`, for a natural tree and an
  ideal one, and a seed gives the same tree every time.
- **Trees baked before it have to be baked again.** It raised `CAMBIUM_GROWTH_RECIPE` to 7. The recipe
  is part of the key of every tree that is cooked or kept, so a tree of recipe 6 is not drawn where one
  of recipe 7 is asked for. A host that takes its collisions from the baked wood changes the library,
  the baked trees and the collisions in one step.

What it is held to, with the photographs and the measures, is in
[CAMBIUM_BENCHMARK.md](CAMBIUM_BENCHMARK.md).

### Ideal trees

`ideal` draws a tree toward a perfect one of its kind, for a game or a picture rather than a
natural stand: a clean outline, leaves gathered into masses that are each lit as one form, and
calmer limbs on the crooked species. It runs from 0 (off, the default) to 1.

```ts
import { type TreeSize, type TreeSpecies, growCambiumTree } from "webgpu-trees";

export const idealTree = (species: TreeSpecies, size: TreeSize, seed: number) =>
  growCambiumTree(species, size, seed, undefined, { ideal: 1 });
```

- It works on broadleaves with a spreading or rounded crown, on pines (flat pads with sky
  between them, or one roof on a low wide one), on spruces and other spires (a clean cone in
  tiers), on weeping willows and birches (a fountain), on white and crack willows (billows with
  nodding shoots) and on gums (round clouds of hanging leaves with sky between them). A column
  such as a Lombardy poplar, a palm or a shrub grows as it does without it.
- The tree keeps the size asked for. A stouter trunk or a longer clear stem than the species'
  own is asked for in `size`.
- It is not a slider on one tree: each value grows its own tree from the same seed. A host that
  draws a tree and collides with it asks for the same value in both.
- Most have more sprays than the natural tree: an oak about 1.7 times as many, a weeping willow
  about twice, a spruce about a tenth more.
- Every look draws it. The looks that draw clumps of leaves and not sprays (the painterly, the
  sculpted, the stylized) have them gathered again from the finished crown: as many as the
  natural tree's, in round masses on a broadleaf, half as many again on a spire, which has
  boughs the natural tree had not.
- The gallery shows it: `/lab/gallery.html?growth=cambium&ideal=1&look=painterly`.

## The seasonal grower

The oak, pine and willow studies document which growth rules improved the trees from overhead and walking height, where the rules failed, and how to repeat the comparisons. [Seasonal tree growth lessons](../../../docs/SEASONAL_TREE_LESSONS.md).

Select `growthModel: "seasonal"` in `createTrees` or `createBiome` to grow woody variants in successive flushes (the default is `"classic"`). Pass `seasonal?: SeasonalGrowthOptions` to tune flush count (`flushes`), crown-pine bud/foliage mode (`pineBuds`, `pineFoliage`), whorled conifers (`whorledConifers`), sculpted elliptical fork shoulders (`joinedForks`), 3D limb clearance (`branchClearance`), and fork-preserving taper (`balanceTaper`). Set `scans: { bakedPineShoots: true }` to enable 3D baked pine needle shoots for close-range crown pines (with full environment/snow/wetness/`sunTint`/`shadeTint`/per-tree tint parity and per-frame telemetry via `trees.bakedPineStats()`; enabled by default in seasonal `/lab/` and biome lab unless overridden via `?bakedPine=0|1`). In the tree lab, choose **World → Growth model → Seasonal**. The gallery, tree lab and biome lab also accept `?growth=seasonal`. Use the same species, seed, stand and camera to compare against `?growth=classic`. Omitting the option selects classic. A custom `createTrees({ grow })` callback takes precedence over the built-in selection.

`growSeasonalTree(species, size, seed, stand?)` returns render-ready wood and foliage fitted to the requested specimen dimensions. The seasonal grower reuses the existing palm fronds and pruning treatments. For branching species, `growSeasonalSkeleton` exposes the individual before that fit, including when each shoot formed, its parent, its axis, its radius, and how much foliage it retains. Node indices identify the same growth units when replaying the same inputs for successive flushes.

```ts
import { ALL_SPECIES, OPEN_STAND, growSeasonalSkeleton } from "webgpu-trees";

const oak = ALL_SPECIES.find(s => s.name === "Oak")!;
const woodland = { ...OPEN_STAND, enclosure: 0.9, canopy: 1.1, gap: 0.25 };
const history = [{ fromFlush: 12, stand: OPEN_STAND }];
export const young = growSeasonalSkeleton(oak, oak, 7, woodland, { flushes: 8, siteHistory: history });
export const older = growSeasonalSkeleton(oak, oak, 7, woodland, { flushes: 20, siteHistory: history });
```

This example follows one oak from shade into a clearing. Keep the target size fixed across calls so the two outputs share the same physical growth parameters. A flush is a shoot-growth interval. Calendar time and sandbox succession remain under the biome's control. Multiple trees can still share a render variant, its wind rig and its levels of detail.

For a group of up to 24 woody trees or shrubs, `growSeasonalPatch` advances neighbours together. Each flush uses the foliage that all participants held at the end of the previous one. Positions are in world metres and the returned skeletons are local to their roots. Supply distinct IDs and the same seeds and positions to replay the patch. Use `fitSeasonalSkeleton` to build wood and foliage from one of those skeletons without growing it again. The seasonal biome renderer uses the existing stand and shared-variant system at landscape scale.

```ts
import { ALL_SPECIES, fitSeasonalSkeleton, growSeasonalPatch } from "webgpu-trees";

const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
const patch = growSeasonalPatch([
  { id: "west", x: 0, z: 0, species: oak, seed: 7 },
  { id: "east", x: 5, z: 0, species: oak, seed: 19 },
], { flushes: 18 });
export const west = fitSeasonalSkeleton(oak, oak, 7, patch[0].skeleton);
```

The single-tree and patch solvers use bud competition and growth allocation described by [Pałubicki et al. (2009)](https://algorithmicbotany.org/papers/selforg.sig2009.html). The seasonal near-wood mesh gives large forks an elliptical shoulder aligned with both daughter branches. This is a local approximation within the existing wood renderer. A full volumetric strand representation is described by [Li et al. (2024)](https://www.cs.purdue.edu/homes/bbenes/papers/Li24ToG.pdf).

## Palms

A palm is a monocot: it does not branch. Its one stem grows from one tip, as
thick at its top as near its foot (a fan palm's tapers a little and swells at
its foot, `buttress`), and its crown is its leaves: `whorl` green fronds set
round that tip one after another by the golden angle (137.5 degrees), each
standing as its age has it. The pale unopened spear stands upright in the
middle, the young leaves rise, the mature ones arch out, the old droop, and the
dead hang against the stem. So a palm is not grown as the other trees are
(`palm.ts`, beside the grower): each frond is laid out as data the drawing reads
directly (its rachis, the frame of its leaf along it, its length, width, age
and colour), and the crown is fitted to the tree's envelope (its height, its crown's radius and base) by how long its fronds are and how
far they droop together: a crown wider than deep holds its leaves flatter, a
deep narrow one lets them hang. Its leaves are kept near its kind's size (within
a fifth of its specimen's, a young palm's a little smaller), whatever head a
survey hands over: a Mexican fan palm's head measured 1.4 m round had fans a
third of their size, a feather duster, and one 4.7 m round leaves half as long
again. A head too narrow for them holds them up, and a skinned fan palm's that
narrow (under 0.6 of its specimen's reach) is cut hard, its hanging leaves gone, as an over-pruned palm is.

- **Leaves** (`palmLeaf`): a feather palm's frond is a ribbon along its
  rachis, folded up in a V (`fold`, a Canary palm's stiff leaflets), a queen
  palm's (`plumose`) a second, drooping rank under it, its leaflets in
  several planes; a fan palm's is a pleated fan at the end of a long stalk,
  folded up along its costa, its segments split past the middle and drooping
  at their tips (`fanDroop`). Their pictures are whole leaves, one atlas for
  all palms (`palmAtlas.ts`): AI-generated pictures for the realistic look,
  painted ones for the others, drawn ones until they come; each picture's
  light and shade over the frond's own colour (its species' green, paler when
  young, going to `deadColor`).
- **Pruning** (`pruning`, by species, or by tree: `TreeInstance.pruning`, or
  `prunings` beside a packed list): `natural`, every leaf it has, the dead
  hanging under the green (a fan palm's skirt as far down its stem as `skirt`
  says); `skirt`, cut back to a short skirt; `skinned`, the dead and drooping
  leaves cut and its stem cleaned, a collar of boots (old leaf bases) left
  under a fan palm's crown, its leaves' feet down its top 2 m round it (a head
  too shallow for its leaves to hang, less deep than 1.4 of its radius, may
  lose its lowest green ones instead of having them all shortened); `pineapple`, cut back to the leaves above the level,
  its leaf bases trimmed into a ball under the crown. Left out: a Canary palm pineapple cut, the others skinned. Trees kept otherwise
  than their species are their own variants.
- **Drawn**: near, every frond in twelve pieces and every fan in nineteen
  rays; mid, five and nine; far, two and five, a star of fronds round the
  stem. A fan's blade is turned on its own about its line, so across the crown
  and from below many stand edge-on, its stalk a spoke from the stem. Further
  off (mid, far, and a near fan under about 40 pixels across) a fan is drawn as
  a starburst of a few broad segments in its photograph's colours: its
  photograph mipped down to a few pixels was a disc, and a crown of discs a
  lettuce. A near fan goes over to its starburst whole, between 40 and 22
  pixels, each fan at a size of its own: gone over pixel by pixel, half of a
  fan's pixels its photograph and half its thin starburst, a California fan palm's crown from a few dozen metres was a speckled lace. A skirt, near, is shingles of dead leaves round the stem, each row
  half over the one below; mid and far, one continuous thatch from under the
  crown to its ragged foot. It is carrot-shaped: its shoulder, tucked under
  the hanging green leaves, flares about as wide as they reach, then it tapers
  steadily to a narrow foot. Its top metre or two is freshly dead, tan to
  ochre; below, weathered pale silvery grey-beige. A skirt cut back short is
  all fresh, a brown tuft under the green. A fan palm's leaves are glossy. The stem wears its bark (a Canary palm's lattice, a fan
  palm's rings), its boots and a pineapple's trimmed bases; where the look
  paints bark flat, their pattern is still drawn faintly. Its leaves' area is
  its fronds' own, which its box of light takes (`GrownTree.leafArea`).
- **Tiers**: a palm's tier goes by its crown (twice the larger of its width
  and depth), not its height: a 22 m fan palm's stem is a line, and by its
  height it drew its near crown from 200 m off.
- **Wind**: the stem bends further than a tree's trunk and its crown follows a
  moment late, the bend running up it; the crown tilts as the stem's top does.
  Each frond streams downwind in the gusts, flaps and twists on its own beat
  as its age lets it (a dead one swings freely, a spear hardly moves), and its
  leaflets shimmer.

- **The lab** keeps every palm one way (*Palms as kept*, *Natural*, *Skirt*,
  *Skinned*, *Pineapple*; `?prune=`), to judge them by eye.

## Where a tree stands

A wood is not a row of trees each grown alone. Its edge trees keep long low
branches and dense leaves on the side facing the open ground and reach
out to the light there, while their side in the wood dies back; inside, a
tree keeps a crown only high up, on a tall clean bole, and little sky
reaches in. All of it is the light: a tree's sky comes from round it as
much as from above, and its neighbours' crowns hide the low sky on their
side.

**Each tree's stand** (`standsOf`, `stand.ts`) is worked out from where the
trees stand and how big their crowns are, through a grid of cells hashed by
place . Round each tree, in
sixteen sectors: how much of each its neighbours' crowns fill, as walls of
leaves standing past its own crown. A neighbour counts by the angle its
crown spans, by how far it reaches over this tree's crown base (a shrub
under an oak hides nothing of the oak's sky), by how near it stands (one a
tree's height off past the crowns hides little), and one crown hides only
seven tenths of what is behind it, so a way is closed as far as the wood is
crowns deep. The sixteen are kept as the first two terms of their Fourier
series: how closed it is all round (`enclosure`: 0 in the open, about a half
at a straight edge, 0.8 and more inside a wood), how much more on one side
(`lopsided`) and which way it is most open; and how tall the walls stand
and how far off. A host may set any of it, tree by tree.

**Three kinds of tree are grown from it.** Where even its most open side is
mostly closed, a tree is grown as one inside a wood; where one side is closed
and another open, as one at an edge; else as one in the open, as it always
was (`standingOf`). Each kind is grown for its trees' stand on the whole,
its open side along +x, and every tree of it is turned so that side faces
its own open ground. Shrubs and palms are grown as in the open wherever
they stand; a tree alone, or a park's trees 30 m apart, are grown and lit
exactly as before.

**Grown in the light its neighbours leave it** (`grow.ts`). Of the sky that
would reach a place in the crown were the tree alone, the share its stand
leaves it (`standShare`): its sky comes through its own crown either way
(exp(-k L) over the leafy shell a ray crosses, as the shaders light a
crown), and the walls hide what comes in below their tops. So a place on
an edge tree's wood side, which had most of its sky from that side, keeps
only what comes over or through the rest of the crown, and a place on its
open side loses only what reached it through the crown already. Taken for
the best lit of the crown, so a sapling in an even shade under a canopy is
grown as one in the open. Where it is under half, the crown does not grow at
all: its lower branches there died young and were shed (a tree always
keeps the top 45% of its height, as foresters find of a dominant tree in a
closed stand); and the rest of the crown is shaded by it beside the best
lit at the same height, so its buds turn to the open side. An edge tree's
great limbs swing out to the open side and those that would end in the
dark are never grown; its leader leans out a little; a conifer's boughs on
its dark side are shorter, or dead and gone; a weeping tree's whips hang no
lower than its crown lives. A crown a wood has lifted is a whole crown of
its kind over what is left of the tree, its outline drawn from where it
starts to the top and as wide as its own outline or that, never past the crown's ellipsoid: so a tree inside a wood keeps a full
crown, high up, as wide as its neighbours let it be. Its bole keeps dead
stubs up to the first living limb, a conifer's too.

**Lit as it stands** (`engine.ts`, a fifth row of numbers a tree): the
walls hide the sky below their tops as seen from each piece of the tree,
the way it faces as far as it faces sideways and all round as far as it
faces up, never below a fifth of it (light comes down through the canopy's
gaps and off the leaves round about); and the sun as far as its ray runs
through the walls before it is over their top. So a wood's floor and its
trunks are dim, its inside dark from outside, and its edge bright where the
sun is on it. A tree whose stand is little (under 0.3 closed on its most
closed side) is lit as it always was.

**Cost.** More variants are grown (an edge and an inside kind of most species), so a set takes longer to make. Drawing costs no more: one more row of numbers a tree, and a lifted crown has fewer leaves.

`test/stand.test.ts` holds it: a tree alone and the specimens are in the
open; a wood's front row stands at its edge, open to the open ground, and
its inside is interior; an open stand grows the same tree as none; at an
edge a tree keeps its leaves low on the open side and loses the wood
side's, inside it is lifted and keeps its top, and wherever it stands it
keeps to its box and to its outline or its ellipsoid; an edge tree faces
and leans its own way.
