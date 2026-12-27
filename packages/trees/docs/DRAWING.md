# How trees are drawn

The looks and their light, how many trees become a few draws, what the realistic look's pictures do, and what is left out. Back to the [README](../README.md).

- [Looks and styles](#looks-and-styles)
- [Many trees from a few](#many-trees-from-a-few)
- [The realistic look's pictures](#the-realistic-looks-pictures)
- [Near wood](#near-wood)
- [Foliage modes](#foliage-modes)
- [Left out, for now](#left-out-for-now)

## Looks and styles

A look is the pieces a crown is laid with, chosen when the trees are made; a
style is a row of numbers (`TreeStyle`) saying how they are lit, read each
frame. Each look starts from its own style (`LOOK_STYLES`: `DEFAULT_STYLE`,
`PAINTERLY_STYLE`, `SCULPTED_STYLE`, `REAL_STYLE`), and every number keeps
to a range (`STYLE_RANGES`, `checkStyle`). The host's sun, its tints and the
wind stay the host's (`trees.environment`); a style turns them, never
replaces them.

| Look | Its crowns | Its light |
| --- | --- | --- |
| `stylized` (painted) | brush marks, a few dabs to a clump | the crown's form and each clump's, in flat bands |
| `painterly` | lumpy clusters of small crisp leaves of the species' kind, hand-painted (`paintedMarks.ts`, *Painted marks*), never longer than `leafSize` metres however big the crown: oval leaves for broadleaves, small diamond leaves for small-leaved trees, hanging lance leaves for willows and eucalyptus, brushes of needles for pines, curved leaflets for palms; a conifer's boughs as sheets of painted sprays (*Boughs*) | a few big lobes, warm yellow-green where lit, cool teal in shade, a rim against the sun |
| `sculpted` | soft lumpy clay discs, and sprigs of two or three leaves on the tops of its lobes | the lobes as clay balls, each dab a small ball on its lobe |
| `real` | leaf cards set in the crown, each a spray of the species' leaves; a conifer's boughs as sheets carrying its sprays | as the sun gives it, with light through the leaves |

**Leaves before their twigs.** A `stylized` dab is a flat picture of a ball
of leaves. Drawn at the ball's middle, it let every twig in the ball's near
half show over its leaves, and the crown of a big gum was crossed by bare
dark wires. So it is drawn at the ball's near side (`DAB_FRONT`), along the
line of sight: in the picture its leaves stand where they stood and are as
big as they were, before their own twigs and still behind a limb that runs
outside them. Its shadow falls from its middle.

**Lobes.** The painterly and sculpted looks light a crown as a painter does,
as a handful of masses before any leaf. Each crown's clumps are gathered
into lobes (`lobes.ts`: k-means, about half the crown's mean radius each,
seeded from the clumps farthest apart), and every dab is lit, pixel by
pixel, as the ball of the lobe the eye's ray through it meets first, so
lobes hide one another as solid masses do and the light runs smoothly over
all of a lobe's dabs. Lit each by its own lobe instead, the dabs of two
overlapping lobes interleave into a patchwork. `lobe` says how far a crown
is lit so (0: as the painted look, each dab one stroke), `bulge` how far
each dab is its own small ball over it.

**Colour.** `warm` turns the sunlit side towards a yellow-green and `cool`
the shade towards a teal blue-green, each keeping its brightness (a green
leaf multiplied by a blue light stays green; turned, it goes teal);
`chroma` makes the colour richer than the species' and `bright` the sunlit
side brighter beside the shade. `rim` lights a lobe's edge against the sun.
Mid and far trees are lit the same way over the same lobes, with the
look's own marks (a cluster of smaller leaves for a gathered dab), so a
tree keeps its colours as it passes from tier to tier.

**Leaf size.** A painterly cluster's leaves are a share of its dab, and a
big crown's dabs are a metre and more across: drawn so, its leaves were the size of a tray. The atlas holds each kind's clusters
at three densities (`PAINTERLY_DENSITIES`, the leaves smaller and more at
each), and each dab takes the coarsest whose leaves stay under `leafSize`
(0.22 m for a broad leaf; a palm's fronds are allowed five times that).
Nor finer than leaves four pixels across: further off, a leaf's size in
metres is not seen, and finer leaves were a shimmer of specks over a birch or a willow 60 m off; and leaves seven pixels across or fewer are
drawn softly, their own tone and number eased towards the mean (to a third
at two pixels), so a far crown is soft painted masses with crisp edges. A
painterly tree passing between tiers hands its dabs and sheets over piece by
piece (`pieceShare`), as the realistic look does: handed over pixel by pixel,
a crown at 60 m was a speckle of sky inside it and lone leaves round it.
A cluster is a lumpy mass of a few round lobes, darker under its leaves,
the leaves pointing out from their lobe, so its outline is ragged leaf
tips all round and no ring of tips pointing out like a star.

**Marks.** Until the painted marks come (and with `scans: false`), drawn by
arithmetic (`marks.ts`), no picture loaded. A painterly leaf is
an outline about its midrib, folded (one half a little darker), lighter
to its tip, its own tone, casting a thin shadow on what it lies over;
green carries a number of each leaf's own, so leaves in the light vary one
by one. A mark's edge is sharpened over one pixel, so leaves stay crisp
close to, where a texel covers more than a pixel, and keep their coverage
far off (see *Far leaves*).

**Painted marks.** The painterly look lays its crowns with clusters and
boughs cut from hand-painted pictures (AI-generated for this project; terms in `assets/SOURCES.md`), cell for cell where the drawn marks are
(`assets/marks/`, made offline by `tools/marks/build.mjs` from the pictures
`tools/marks/recipe.mjs` lists). The shader still colours each leaf from
its species and the light, so a picture gives only its form: its lightness
over its own blurred over a leaf and a half (the painter's light on the
whole clump taken out, the lobes' laid in its place) is the tone, brought
to the same mean in every cell; its coverage is keyed off its magenta; and
each painted leaf, found by flooding from the flat insides of the leaves
up the edges and dark valleys between them, is a number of its own, so
the light varies leaf by painted leaf. Broadleaves come from three clumps
of some thirty leaves and, densest, one of a hundred and twenty; birch,
hawthorn and alder from airy drooping clumps; willow and eucalyptus from
hanging sprays (kept upright, as a pine's brushes are); a pine's (and a
spruce's far dabs) from shoots ending in brushes, laid level side by
side in plates. A finer density is several pictures smaller, set round
as a clump's lobes are; each dab is turned, mirrored and sized by its
own number, so no picture repeats the same way. A painted cluster holds
more and smaller leaves than a drawn one, and the shader is told how much
smaller (`PAINTED_LEAF_SHARE`), so each dab still takes the coarsest
density whose leaves keep under `leafSize`, mid dabs too. A conifer's
sheets are painted boughs turned along their twig, their sprays reaching
out to either side (another bough's, mirrored, on the far side), the
sprays painted behind the others left out so air shows between them, the
underside a shade darker. 1.7 MB of AVIF (4:4:4, no colour matrix: tone,
number and coverage kept apart); some 0.2 s once a page to make their
mips.

**Boughs.** A conifer grown whorl by whorl (spruces, firs, cedars) lays
its boughs, near and mid, as sheets lying along them, in the painterly and
the realistic looks (`sheetPieces`). Dabs facing the eye made a fir a stack
of blocks, and a bough is not a ball of leaves: it is a flat, drooping
spray, lit on its top and dark beneath. Koerye's foliage-mass study tried
three ways and found the same: loose leaves gave spiky balls, dense
clusters looked fragmented and closed blocks cushions, while curved sheets
held their volume from every side and read as tiered boughs. So each bough
is a run of overlapping strips on its own wood, from its first clump to
past its tip, each as wide as the bough's side shoots reach, lifted at its
foot and drooping to its tip, its edges falling away either side of its
middle and a little twisted: seen level a bough hangs its fringe, from under it is a bough's shade, and from above its top. A sheet has two
sides, its top light (needles over a darker body) and its underside dark
(the body over the needles), the same outline cell for cell; which shows
is the pixel's to say, and the side lit as itself over its lobe, so
neighbouring boughs shade as one mass. The sun on a bough's top comes
through to its underside. Twelve triangles a sheet close to, about 4,300
a spruce (its dabs were 1,360, its realistic cards 5,450); mid, the same
boughs in fewer, longer sheets of four, about 480 a spruce. The mid tier
had been dabs, and a tree passing between the two changed from boughs to
blots pixel by pixel, a speckle over the whole hand-over. An old pine
grown as a broadleaf has no whorled boughs, its needles tufts at its
twigs' ends, and sheets made its crown a palm's fronds: it keeps its
clusters.

A painterly sheet seen aslant had its picture squeezed across its sprays
into streaks along its bough, and under a cedar the near ones were big
smeared sheets. So, near, each is turned about its middle line (`aSpine`)
towards the eye until it faces it at least 0.25 (the cosine), and 0.6
within three of its half lengths, never more than 63 degrees: a bough seen level lies as it lies, its tiers so, and one overhead is never a
streak. What is still edge-on (under 0.2, or 0.42 close to) goes spray by
spray, by each painted spray's own number, as its mips thin to their
hearts; and from five of its half lengths in to one and a half, half its
sprays go, so close to it breaks into sprays with air between, the rest by
six tenths of one (a sheet at the eye was a smear). Mid sheets are as they
were: turned or thinned, a far spruce was a row of spikes.

**Light through the leaves.** A thin leaf passes on about as much light as
it sends back. To an eye looking towards the sun through it, the light is
bent a little by how the leaf faces and gathers about the sun
(Barré-Brisebois, GDC 2011: `throughWarp`, `throughPower`), as much as
`through` says. SeedThree's lesson is that the model alone makes every
backlit leaf the same lime green: it knows only where the eye, the sun
and the leaf face, and a crown is not one thickness. So the leaves are as
thin as the crown lets the sun reach them (Monsi and Saeki, the share of
sun at the leaf), thicker deep in the crown, and each leaf its own (the
marks' green is each leaf's number; the realistic sprays carry one too),
as far as `throughVary` says: the crown's edge glows where little lies
between, and its heart stays dark. Close to it is worked out pixel by
pixel, the leaf's facing its lobe's (painterly) or its own (cards); far
off, once a dab.

**Moss.** The wood takes moss where it holds the wet: on what faces up (a
limb's top), low on the trunk, in the grooves between its buttresses
(where the surface swells less than round), more on its side away from
the sun, and never on twigs; `moss` says how much, and a species' bark
how much it takes (none on a palm, less on pale peeling bark). Painted, it
is a flat soft green; on furrowed bark, darker and in patches, in the
furrows first. A few operations a pixel.

**Far leaves.** Drawn with alpha to coverage, a far crown thinned away to a
lace. Each smaller picture (mip) of an atlas, averaged from the one before,
keeps the alpha's mean but not how much of a mark is over its cut: a
thin leaf averaged down is a pixel mostly not there, and two overlapping
leaves of the same soft alpha get the same samples, so a far crown of them
shows the sky through. The atlases' mips are made here (`mips.ts`), each
cell's alpha scaled so as much of it lies at or over the cut as at full
size (Castaño 2010), and the shader sharpens every mark at the cut over a
pixel: a far leaf covers its pixels as a near one does, and overlapping
leaves add up. A painterly bough's mips go further, closing towards its
outline with distance (a needled bough far off is a bough's shape, as a
painter's far masses are, not a lace of needles).

**What costs.** The painterly and sculpted looks' dabs are larger (`dabScale` 1.4 and 1.5), which is most of their cost over the stylized look. A sheet is lit by its own lobe, with no search among the crown's lobes.

## Many trees from a few

- **A few are grown.** Each species' trees are sorted by where they stand
  (in the open, at a wood's edge, inside a wood: see *Where a tree
  stands*), then into shapes, as many as it takes for every tree to be
  fitted from a variant of nearly its own shape (`VariantOptions.stretch`,
  `FIT_STRETCH`): its crown no more than 1.3 times deeper or shallower for
  its width than its variant's, scaled as a whole no more than 1.3 to the
  2.5 (1.9), its trunk beside its crown no more than 1.3 cubed (2.2) (and,
  in a wood, its closeness within a quarter). A tree's size counts: its
  habit changes with it, so a 14 m Torrey pine is not a 4 m one's young
  habit stretched. Two shapes at the fewest (`shapes`), twelve at the most
  for each way of standing (`mostShapes`), a palm's two: a palm takes many
  times a broadleaf's time to grow, and its head is its fronds whatever its
  crown's numbers. Each shape is grown once a seed (up to two by default,
  one more for every eight of its trees, `SEED_TREES`; and in a class of
  many shapes about as many trees grown as its fewest shapes would have
  with all their seeds, one a shape at the least: its shapes vary it), at the shape's
  size (see *How a tree grows*), in the light its trees' neighbours leave
  them. Leaves hang in clumps at the twigs, never in the air. A species
  whose trees differ in form at the foot (`forkShare`, `stemShare`) is grown
  from up to three seeds a shape (one for every three of its trees,
  `FORM_TREES`), each seed chosen so the shape's variants, and the shapes,
  are spread over its forms by their shares (`FORM_SEEDS`): a stand of
  twelve shows its forked trunks and clumps among its single stems, not two
  seeds that both came up one stem. `VariantOptions.seed` grows another set
  of the same shapes (the gallery's `?seed=`, by species).

  `stretch` and `mostShapes` trade the fit against the time it takes to make the set.
- **Every tree is fitted to its own numbers.** Up the tree in two
  stretches (the trunk to its crown's base, the crown to its top), across
  to its crown radius, and the wood thickened to its trunk radius apart
  from where it runs. So a drawn tree fills the space its numbers give,
  which is what something that hits it meets. It is then turned, maybe mirrored,
  leant up to 3 degrees and tinted. An edge tree is turned so its open side
  faces its own open ground (give or take 17 degrees), and leans that way.
- **Four distant modes, selectable per frame (`detail.farMode`)**:
  - `dabs`: the classic 16 gathered dabs and trunk stroke;
  - `impostor`: GPU-baked hemi-octahedral G-buffer impostors (`impostor.ts`: 8×8 views per variant, premultiplied albedo + octahedral normal + depth + sky AO, 3-view simplex blending with depth parallax, dynamically relit across all four looks in a single indirect draw call);
  - `hybrid` (default): 4-tier transition (`near` → `mid` → `far` dabs → `impostor` below `detail.impostorPx`);
  - `splat`: compute-driven `atomicMax` software visibility buffer (`visibility.ts`) resolved with hardware `depthNode` for zero-overdraw sub-pixel distant forests.
- **GPU Hi-Z occlusion culling (`detail.occlusion`)**: `off`, `canopy` (zero-setup compute splat of dense crown cores into a 256×128 conservative `min` pyramid), or `depth` (downsampling an external scene `DepthTexture` handed to `trees.setDepthTexture`).
- **Stochastic vertical bark tiling (`detail.stochasticBark`)**: breaks periodic tile seams along tall trunks in the `real` look (live boolean toggle, `true` by default).
- **Two-tier GPU wind (`detail.windMode`, `TreesOptions.maxBones`)**: `"skeleton"` (default) promotes trees within `34..42 m` to 3D `SO(3)` bone rigs (`maxBones` `64` default, `1..256`) while mid/far and distant near trees use a compact `V × 4` coupled spring pass (`treeAmbientWindStep`); `"sway"` runs the ambient spring only; `"off"` disables wind compute and vertex evaluation.
- **Distance-tiered near feet (`detail.footDetailDist`)**: near trees within `footDetailDist` (`35` m default) draw 128-sided contoured `TreeFoot` bases below `2.55 m` (`trees-foot-close`), while more distant near trees draw sparse 20-sided / 12-sided bases (`trees-foot-far`); `0` forces sparse feet everywhere.
- **Detailed twigs' reach (`detail.twigReach`)**: a wood with many Cambium trees in reach can let their detailed twigs give way to plain ones sooner, `0.05` to `1` (default `1`: at 58 to 84 m). Twigs within 12 m, trees without leaves and the shadow pass keep their own. In `webgpu-biome`'s woodland meadow (950 trees, 1600x900, M3 Max) `0.7` takes a frame of 23.4 ms down to 19.8, and `0.45` one of 11.2 ms at the `low` level to 7.5.
- **Twigs outside the picture (`detail.twigTrim`)**: `"view"` (default) leaves out, one by one, the twigs that stand outside the picture, of trees that reach into it: under a crown that is most of them. `"all"` does so for mirrors and shadows as well, for a host that draws each of those with the very camera it gives `update()`; `"off"` leaves out whole trees alone.
- **Fewer twigs far off (`TreesOptions.sparseTwigs`)**: two more steps for a Cambium tree. From 22 to 36 m (nearer with `twigReach`), and in shadows, half the leaves, each 1.4 times as long and wide, and no wood; and under `detail.farPx` three in ten of the last step's, with the area of them all. Made at load from a tree's own twigs, so an older `.ctrees` has them too.
- **Photographed bark past the near trees (`TreesOptions.midBark`)**: a Cambium tree's plainer wood keeps the photograph's colour, without its relief, and a far tree keeps its trunk and thick limbs in place of one upright stroke. A trunk then looks the same at every step, so `detail.nearPx` can be two to four times as tall, which is where the time is saved.
- **Pictures gathered over several frames (`TreesOptions.temporal`)**: for a host with temporal anti-aliasing or upscaling. The pattern of dots by which one step hands over to the next is another each frame, and comes out as an even mix; without it a pale trunk shows the pattern as speckles.
- **A smaller picture (`trees.update(renderer, camera, time, auxiliary, pictureHeight)`)**: a host that draws fewer dots than the page has, and scales them up, gives the height it draws at, and every step is chosen for that.
- **Physically based atmosphere (`createAtmosphere`) & biome scatterer (`scatterTrees`, `createGpuScatter`)**: Rayleigh + Mie + ozone Sky-View LUT and height-integrated aerial perspective wired into `world.air`, plus deterministic CPU and WebGPU compute biome scattering. Each technique can be switched and tuned live in the lab (`Techniques (SOTA)` panel).
- **Three tiers of pieces.** Each frame a compute pass puts every tree in view on the list of the tier its size in the picture calls for:
  near (all its wood, down to the twigs, and three dabs to a clump of
  leaves, one more over any of its twigs they leave out; a clump finer than
  its kind's, a narrow or young crown's, fewer and bigger, by its area, so a
  crown's near dabs follow the crown and not how finely it is divided:
  `GrownTree.clumpShare`, `dabsOf`), mid (its limbs
  and branches, its clumps gathered into at most 56 broad dabs), far (16
  dabs and a stroke for its trunk). A conifer's boughs, near and mid, are
  sheets (see *Boughs*). Each tier is one mesh holding every variant, drawn
  once per variant by an indirect draw for as many trees as are on its
  list: nothing out of view costs a vertex. A tree passing between tiers is
  drawn by both, each in the pixels the other leaves; the realistic look's
  leaves piece by piece instead, each card, dab or sheet growing in or
  shrinking away by a number of its own as the other tier's do the
  opposite (`pieceShare`): the two tiers' leaves do not lie in the same
  places, and handed over pixel by pixel they were a speckle of sky inside
  the crown and of leaves outside it over the whole hand-over.
- **The wood is drawn as wood**: a tube along a curve through the nodes
  (a cubic through each, running the way the wood runs there), its rings
  at even steps of its turning (9 degrees on limbs, 14 on thinner wood and
  20 on twigs, close to; 18 and 29 mid), as many-sided as it is thick (16
  round the trunk, 5 round wood just past a twig's 2 cm), on through each
  node into its thickest child, which goes straightest on. Close to, a twig
  is a ribbon turned to the eye, two vertices a ring, as wide as a round
  twig and lit as one (see *Near wood*). A limb starts inside its parent and bends out of it,
  flaring where it leaves (its collar); a fork starts back along its
  parent, and the two part as one divides. In the realistic look a Cambium
  tree's limb of 3 cm and more in radius has a foot instead
  (`limbFoot.ts`): its first rings lie on the surface of the wood it leaves,
  whatever its shape there, and rise off it in a hollow sweep; and a trunk
  that ends in its limbs opens into them and closes over between them. (The
  drawn looks paint bark along each limb right to its end, and keep the
  collar, which flares into that wood; only a trunk's end has none, for
  there the limbs start inside it as in the realistic look.) Where a limb leaves, its
  surface is lit and furrowed as its parent's is, easing to its own: two
  tubes meet in a crease, and lit as one they read as one wood. A trunk
  stands on four to six buttresses, gone by breast height, and every end
  is closed, rounded on thick wood. (`test/wood.test.ts`.)
- **The realistic look** draws a near tree's clumps as leaf cards set in
  the crown at angles of their own, each spray growing from a twig (its
  foot on one of the clump's twigs or the last of the wood leading to it),
  facing out and up as leaves turn to the light, turned a little to the
  eye so none is seen edge-on; lit as the sun
  lights them, with light through the leaves to an eye looking towards it.
  The sprays are drawn by arithmetic, eight of them (broad, oak, eucalyptus,
  willow, fir, pine, box, a round-leaved shrub): a species says which kind
  its leaves are (`leafKind`). Mid and far trees are the same sprays turned
  to the eye.
- **Light from the crown's own leaves.** Sunlight reaching a leaf falls off
  as exp(-sum of k dl) over the leaves it crosses (Monsi and Saeki). Each
  grown tree has a small box of cells over it (`light.ts`: 18 x 24 x 18, two
  bytes a cell, some 15 KB a variant, all of them in one 3D texture): how
  thick its leaves and limbs are to the light in each cell, and how much of
  the sky each cell sees past them. The leaves are its clumps, each a ball
  of leaves with leaf area by its cross-section, together the leaf area its
  species' crown carries (a leaf area index of 1.5 to 6.3 over the crown's
  ground, by how open it is); the limbs take the light as cylinders do (not
  the stem, which would shade its own bark). The sky is baked once, swept
  down the box layer by layer along sixteen directions over the sky. Every
  fitted tree reads its variant's box: the vertex shaders carry the point
  back into the variant's frame (the fit undone) and march six steps
  towards the sun, the sun's direction stretched as the crown is, each at a
  place of its own along its step (the piece's own number: no noise from
  frame to frame), from a cell and a half out (the cells blur the leaves a
  metre wide, and a shoot on the sunny side would be in its own blur); the
  sky is one read. So a bough shades the one below, the sun comes through
  the gaps, the outer shoots on the sun's side are lit and the pockets
  inside are not, and the trunk and limbs under a dense crown are in its
  shade. The march follows the sun as it moves; nothing is baked for it.
  A far dab, which stands for a gathered group of clumps, is lit half its
  size out along its facing, as the near leaves it hands over to are. The
  style's `structure` says how far a crown's light is its own leaves' and
  how far its ellipsoid's (a hollow heart, as before; `selfShade` scales
  that one), `density` how thick the leaves are to the light. A dab faces
  as the crown's outside does there, turned towards its own clump's face.
  The ground's shade (`bakeShade`) marches the same boxes, so a crown's
  shadow has its gaps.
- **Wind from the place and the time.** The tree leans with gusts as they
  reach it, a tall one later and slower; each limb swings about its foot on
  its own beat. Nothing is kept from frame to frame.

## The realistic look's pictures

The realistic look wears pictures of bark and leaves. They are made from AI-generated pictures, plus bark and leaf scans from [ambientCG](https://ambientcg.com) and [Poly Haven](https://polyhaven.com). `assets/SOURCES.md` lists every one, where it came from and its terms, and for a generated one the prompt.

A generated bark is pieced into a tile from its own overlap, along the path where its two edges differ least, and its relief is read from its lightness. A generated sheet of leaves is keyed off its magenta, each edge taking the colour of the leaf beside it, so no pink rim is left. `tools/scans/fetch.mjs` downloads the scans, `tools/scans/build.mjs` makes `assets/` from everything, and `tools/scans/recipe.mjs` lists the sources and how each is cut. The files are AVIF, 4:4:4 for the normal maps, which halved colour planes spoil. Below, "photograph" means one of these pictures, scanned or generated.

- **Bark** is a set a species wears (`scans.ts` `SCAN_LOOKS`): a tile of
  1024 texels of bark, its colour (roughness in alpha) and its relief (normal
  and height), with the photograph's long-range light evened out so a repeat
  is not marked. It is wrapped round the wood at its real size (the scan's
  measured size, or one estimated from its pattern against
  `docs/MORPHOLOGY.md`, times the species' `barkScale`): seen from two sides
  square to the wood, each laid up the wood as the bark runs, the two blended
  by which way the surface faces and by their relief, so there is no seam
  round a stem and the furrows run up a limb however it leans. Over a stem's
  root flare and its buttresses it is laid by the length of the surface (not
  up the centre line, which drew it out in long smears where the foot widens)
  and round the stem's radius above the flare, so its furrows run on down
  the flare and spread, and do not cross in chevrons where the two sides
  meet (`geometry.ts` `flareBark`). Its colour is
  the scan's, scaled from the set's mean to the species' bark colour (paler up
  the trunk where the species' is); its relief lights each ridge's sunny side,
  and the sky's light is less deep in its furrows, where moss gathers first.
  A species may give way to a second set up its stem, raggedly, in tongues up
  the furrows: a Scots pine's plates to its copper flakes (which take a colour
  of their own, not its bark's paled), a blue gum's rough stocking to its
  smooth streaks, a birch's black
  foot to its white. The edge runs up and down the furrows in streaks, ragged
  at two sizes, and a foot's own colour lightens up the stem as it gives way,
  so a birch's foot is black and rough at the ground and greys into white
  plates, not a black sock. A birch's white tile has black diamond fissures
  laid into it by the build (`fissures`), where the picture had none. A thin
  branch keeps its own tree's bark, smoother, and a fifth darker at its
  thinnest (`scans.ts` `twigOf`): one near
  black served every species on wood up to 22 cm across, and a beech's or an
  oak's thin branches stood before its pale limbs like wires. A species whose
  thin branches have another colour says so (`twigColor`, `twigCm`): a
  birch's are a dark purple brown under its white, until they are some 8 cm
  through. The drawn looks (stylized, painterly, sculpted) keep the near
  black: before their flat, dark leaves pale branches stand out like white
  sticks. Only the
  near tier's wood wears the photographs; further off the bark is drawn as before, in the colours they
  have close to (a foot's, an upper bark's), so a pine's copper does not go
  grey-brown as it passes from near to mid.
- **Leaves** are a sheet of single leaves a species wears, cut from a scan
  and stood upright, laid on the species' own twigs at their real size
  (`sprays.ts`): a row of cards for each species in the trees: three near
  cards (a twig's end of a few shoots, 0.4 to 0.9 m across), two big cards
  (a branch's end, a clump wide: a near clump's mass and a conifer's sheets)
  and two far cards (the mid tier's and the far dabs': the big cards again, or a
  pine's canopy pictures, `cushionFar`), each one of its two by a number of its own. A card is
  drawn from its foot: its first row is where its twig comes in, and the
  shaders lay its first row at its twig's foot (`CARD_V`). An oak's leaves one to a node with a cluster at the tip, a
  maple's in pairs, a blue gum's few long sickles hanging from the twig's end
  (its cards hang too, standing upright, their leaves edge to the sky, as a
  blue gum's do: a card that faced up had no way down along it, and its
  leaves lay flat; its leaves narrowed to its own, 12 to 30 by 2 to 3 cm, and
  hung alternately along the shoot, as gathered at its end they lay over one
  another into an oak's lobed leaf), a willow's and a birch's along hanging
  whips; a fir's and a cedar's whole sprays from their pictures. A pine's are its shoots
  grown as a pine grows them, a whorl of two or three a year, each putting out
  its own, turning up at their ends, and a tuft of needles only at the end of
  each, the wood behind it bare (`pineShoots`): a long-needled pine's twig two
  or three big brushes, a short-needled one's a dozen small ones, as long as
  its needles (`needleCm`, from `docs/MORPHOLOGY.md`), and its big card a
  branch of them, a candelabrum with sky between. A tuft is drawn needle by
  needle, each bundle set in three dimensions (forward near the tip, standing
  out square and falling back further down) and seen side-on: a starburst,
  darker at its heart, its needles lying together in spokes so a tuft keeps
  its spikes when the card is mipped down a few dozen metres off. Its picture
  as a fan to a shoot made a pine's spray a palmate leaf, and its crown a
  broad leaf's. A pine's cards are turned about their shoots to the eye (a
  brush is alike all round), keep a soft fringe of needle tips while a pixel
  is a few of their texels, and close over their gaps as they are mipped, its
  big card most (`coverageMips`, a fill a cell). A Canary palm's card a
  two-metre stretch of its frond, a fan palm's its whole fan. A crown in pads
  (`pads`) lays its sprays level and facing the sky, in shelves wider than high, so a Monterey cypress is
  flat-topped tiers and not a heap of balls. The near cards are many small ones (as many to a clump as
  cover it, at most 36), spread through the clump about its shoots, over two
  big cards a clump set into it, its mass (three under needles and scales,
  none under a pine's tufts, whose picture a clump wide was a lump close to,
  as many tufts to a clump as the pine is dense). A dense species' big card (`openness` under 0.4)
  has a second branch's leaves behind its own, darker, in their shade: one
  layer of sprays left gaps a dense crown does not have. Close to, a big card
  is turned to the eye at least two thirds of the way (seen near edge on, a
  picture a clump wide was a smear through the crown, its mip chosen by the
  way it is squeezed most), as a mid tree's cards are, and it gives way to the small sprays over it from
  five of its half widths off, gone by two and a half, where its texels would
  be larger than a pixel.
  The card keeps the drawn sprays' channels (a grey tone
  from the scan's lightness, lit a little by its own relief; each leaf's own
  thinness, from the scan's translucency; coverage), so the shaders read
  either alike and the species' colour still tints them.

- **Pines as cushions** (as reference pictures show a stone pine: dense cushions, lit on top
  and dark beneath, on a flat-topped layer). A pine's tuft is a brush along its
  shoot's last years (`ScanLook.brush`, in needle lengths: a stone pine's 2, a Monterey
  pine's 1.8, a Scots pine's 1.6, an Aleppo pine's 1.2), its needles behind the tip's
  starburst standing forward as a bottle brush's, in a dozen or more bundles (a few big
  spokes were a palmate leaf a few dozen metres off). Its big card is a branch seen
  side-on, its shoots rising off it (`pineBranch`): a cushion flat beneath and domed
  above, wider than high, its wood half a near card's; a pine's mid cards stand up on
  their twigs (`cardPieces`' `rises`) so the cushions stay cushions, and a dense pine
  (`openness` under 0.45) has one under its near tufts. Its cards are lit by how high
  each corner is in its clump (`aTangent.w`): dark at the clump's foot, lighter and
  yellower at its top. Its light box holds its leaf area times a clumping index of
  0.55 (Chen and Black 1992): spread evenly through each clump's ball, it shaded the
  cushions' sunlit tops. Its near cards spread above their shoots, not under them.
- **Which way up a card is.** Thought drawn upside down on their twigs (a triangle card
  had shown its point down on a pine), a pine's cards had been written bottom row
  first; its tufts then hung under their shoots, their bare wood stood above them as
  sticks over the crown, and its big cards' cushions hung under their branches. They
  were never upside down: three's WebGPU renderer samples a DataTexture's first row at
  v = 0, as WebGL does (`flipY` is for pictures, not data; checked in the lab with a
  texture of two rows), the shaders lay v = 0 at a card's foot corner, and every
  card is drawn from its foot. A triangle on every card, with every twig turned up,
  stands point up; a willow's hanging whips hang theirs point down. A pine's twigs
  mostly rise, but not all (a fifth lie sideways, a twentieth point down, under the
  crown), which is likely what was seen. Now every card is written the one way, first
  row at the foot (`test/orientation.test.ts`), and no other species needed retuning.
- **Pines' cushions** (`ScanLook.cushion`). A stone pine's canopy is many dense cushions of
  tufts, lit yellow-green on top and near black beneath, with dark creases between
  them, as photographs show it: built of many small needle cards, it read as a scatter
  of leafy blobs. A pine with cushions has them on its big cards, one to a card, as
  game foliage lays its cluster cards: a picture of a cushion (a leaf set of whole
  pictures, when there are any), or one drawn needle by needle (`"drawn"`,
  `drawnCushionCard`): a dome as wide as the card on a flat base curling up a little
  at its ends, puffs on its top and shoulders, packed with the pine's own tufts at
  their size, each lit as high as it is in its puff and in the dome, darker in the
  creases where two puffs meet; an open pine's (an Aleppo pine's) a few loose lumps
  of its own at heights of their own, with air between. Two to a clump near to,
  1.45 of its radius from their middle (one to an open pine's clump), and every mid
  card: each stands upright on its twig, facing out of the crown level
  (`cardPieces`' `upright`), and the shader turns it to the eye about the vertical,
  a cylindrical billboard, so its flat base stays level; looked at steeply (from
  under the crown) it tips over to the eye, a mass overhead and not a card edge on.
  A far dab of such a pine stands upright too. Its tuft cards are fewer (three tenths
  of a pine's) and drawn only close to, whole to 9 m and gone by 15 m: a tuft a few
  pixels across was a broad leaf's blot on the cushions. Its wood thinner than 2 cm
  is not drawn (it crossed over the cushions as sticks); its limbs are.
- **Cushions from photographs.** AI-generated pictures (`assets/SOURCES.md`), keyed off magenta and kept whole (`tools/scans`): a stone pine's single cushions on its big
  cards and strips of its canopy, several cushions side by side over crooked branches, on its
  far cards, its mid cards 2.6 of a clump's radius from their middle so a strip's cushions are
  a cushion's size; a Monterey pine's dense dark clumps; an Aleppo pine's open grey-green
  ones, twigs showing; a Scots pine's blue-green ones; a Monterey cypress's flat-topped pads
  (its whole sprays fewer over them). Each card keeps its picture's own light and shade as
  its tone, and its warmth (red over blue beside its sheet's mean) in the channel the drawn
  cards spend on tone again: the shader warms its sunlit top and cools its underside by it
  (`CUSHION_WARMTH`), and lays only a little of a pine's clump shading over it
  (`CUSHION_PHOTO_SHADE`), lit from the light box half a card up, at its top, and not its
  middle, deep in the clump, which darkened a picture already dark beneath. How many to a
  clump and how big go with how closed the crown is (`closedOf`, openness 0.25 to 0.6,
  squared): four 2 clump radii from their middle on a stone pine, a Monterey pine or a
  cypress, about two of 1.4 on a Scots pine, one of 1.1 on an Aleppo pine. Their sizes vary
  by a third either way and they stand up to half a clump's radius up or down their twigs,
  so the crown seen from beneath is not rings of plates at one height; tipped over to an eye
  below, from 20 degrees up, they are drawn up to 1.6 times bigger, closing into a ceiling,
  and darkened to their undersides. Close overhead they give way to the pine's own tufts from
  further off than other big cards do (`PINE_BENEATH_FAR`, 2.5 times as far): from under a stone pine one sees its brushes on their reddish branches with sky between, not the cushions' dark undersides, stacked plates. The stone pine wears its own bark too, thick reddish
  plates between deep fissures (`stonePine`, a tile 1.2 m square). The drawn cushions
  (`"drawn"`) remain for a pine with no pictures.
- **A photograph's tone at the species' colour.** A species' leaf colour is its crown's as it is seen
  from some way off (`docs/MORPHOLOGY.md`), its own leaves' shade already in it. A card's tone is
  each leaf's lightness over its sheet's mean, 0.6 on average, and the shader had laid it on at 1.12
  (as the drawn marks' are), so a photographed crown was 0.67 of its colour before the crown's own
  shade and the sun were laid over it: the pictures' shade under their leaves counted twice, and the
  crowns came out darker than the photographs beside them in the gallery. A photographed card's tone
  is now brought to its species' colour on average (`PHOTO_TONE`, 1/0.6), every realistic crown about
  half again as bright in linear light; the drawn sprays (`scans: false`) are as they were.
- **Pads in layers** (`ScanLook.padThick`). A Monterey cypress's pad picture is a thin shelf, a fifth
  as high as wide; laid one to a card, an old coastal cypress's thick flat-topped shelves (1–2 m deep,
  the Lone Cypress's) were thin dark discs floating apart. Each pad card now lays its picture in up to
  four layers, each a little narrower, higher and to one side, the higher ones behind, a quarter
  taller than the picture, until the pad is 0.45 as thick as wide: lumpy, lit along each layer's top,
  dark beneath. Its pads are bigger (`cushionSize`, 2.8 clump radii from their middle, its mid cards
  as big), so they join each other and the crown into flat-topped masses, and it has as many whole
  sprays as a crown without pads, a third of them hanging under the pads, so the wood leading into a
  shelf is clothed near it; and five short sprays more a shelf along the wood leading up into it, over
  3.5 m of it (`FixedCards.clothe`). A shelf stands up from its wood, never dropped under it (hung below,
  its own limb ran on bare above it). Seen from well beneath (tipped more than 0.6 of the way over to the
  eye), a cushion card is turned its own way about the eye, and a pad's drawn longer up its picture, about
  as deep as it is wide: their up had been the way out from under the eye, the same for every one
  overhead, so their wide low pictures lay in rings of stretched bands round the eye. Seen level they stay level bands.
- **A Monterey pine in clumps.** Real Monterey pines are dense but lumpy: distinct rounded clumps, sky
  between them, an irregular outline (the Big Sur reference). Its cushion a clump had been 2.1 of the
  clump's radius from its middle, its clumps even through the crown 1.4 radii apart: side-on, under 1% of
  the crown inside its outline showed sky, one heavy mass. Its leaves now gather into bunches at its
  branches' ends, some branches bare (`clusters` 0.7), it is a little more open (0.35) and lumpier (lobes
  0.6), and its cushion is 1.2 radii: some 10% sky inside its outline, the clumps rounded masses apart,
  its bare lower limbs showing under them (`test/realLook.test.ts`).
- **Flowers** (`ScanLook.flowers`, the style's `bloom`). A gorse wears its own sprigs whole (a
  `sprays` kind, as a cypress's), their yellow pea flowers along their upper half. Its cards keep
  how far each texel is a flower (yellow or orange: red and green well over blue, red not under
  green; `flowerOf`) in the channel the drawn cards spend on tone again, each flower's tone against
  the flowers' mean and each spine's against the spines', and the shader colours a flower in the
  look's own flower colour (`#f2c230`), lit as the leaf there is (the light on the leaf over the
  leaf's colour, times the flower's; the air's own light taken off and put back). `bloom` is the
  share of a bush's sprays in flower, each by its own number: 1 in full flower, 0 out of flower (its
  flowers gone and its spines left); 0.3 with no day given, a few flowers, not a bush mostly yellow.
  Given the day of the year (`trees.environment.day`), a species' own year says instead
  (`ScanLook.flowering`, eased between the days it names and round from December to January, written to
  the species' rows only when the day changes): common gorse's (`GORSE_FLOWERING`) mainly in flower from
  January to June, at its height from March to May (0.95 on the 20th of April), a few flowers the rest of
  the year (0.08 to 0.18; Clements et al. 2001, Tarayre et al. 2007). A host south of the equator passes
  the day half a year on. The same day also sets the leaves' season (`evalTreeSpeciesPhenology`): spring
  flush, autumn colour, and deciduous crowns bare from about late October to April. A host that wants the
  season's flowers on full crowns sets `trees.environment.leafDay = null` (the leaves held in summer
  leaf, the shade they bake too); a number there sets the leaves' day apart from the flowers'.
- **Shoots for tufts** (`ScanLook.tuftPicture`). An eastern white pine's needles are long, soft and
  fine, in fives; drawn needle by needle as a Scots pine's they were stiff spiky brushes. Its tufts
  are laid from its own shoot pictures instead, a soft drooping tassel at each shoot's end (the
  picture three needles long, its brush reaching as far past the shoot as a drawn tuft would). A
  Corsican pine's from its own shoots too, a stout twig in a brush of long stiff needles (the picture two
  needles long, `tuftShoot`). A Torrey pine's long stiff grey-green brushes from its own: its picture is
  mostly brush (`tuftShoot` 1.6), so it is cut where its brush begins (`tuftFrom` 0.3, its bare twig left
  to the card's own wood) and laid five to a tuft, fanned 0.55 rad apart about the brush's foot
  (`tuftFan`), each a little longer or shorter, over the pine's own drawn needles, a little longer than
  them: one flat-laid picture was a narrow tassel, a broad leaf's blot from a few dozen metres, and a fan of pictures
  alone a fan palm's leaf from under the crown; the drawn needles give the brush its edge of needle tips.
- **A pine's tufts drawn for each mip** (`pineMip`, `coverageMips`' `drawn`). From a few dozen metres a pine read as a broad leaf: averaged down, each needle a quarter of a texel wide was a quarter of an alpha, under the cut, so
  the mips kept only a tuft's dense heart, and the coverage the mips keep (Castaño) went to filling that heart
  out into a disc, a broad leaf's blot. Now a pine's needled cards (`needledCards`: its near cards, and its big
  and far ones unless they are photographs; not a pine whose tufts are one shoot picture each) have their first
  four mips drawn for themselves: the row drawn again at full size with each needle as wide as that mip's texel
  and kept by chance as often as it is narrower than that, so a tuft covers about what its needles do but in
  spokes a texel wide with sky between, then averaged down (Cook et al. 2007, *Stochastic simplification of
  aggregate detail*: fewer elements, each bigger, the same cover). Their alpha is scaled up to the full-size
  share where it falls short, never down; past the fourth mip they are averaged on as before. A Torrey pine's
  fanned shoot pictures, the few big lobes of a palmate leaf a few dozen metres off, are left out of its mips
  from the second on, its drawn needles half again as many in their place. Each tuft's needles are lit as a
  brush is from above (`TUFT_UP_LIGHT`): those pointing up lighter, those hanging darker, the inner half of each
  needle darker (`TUFT_HEART`), a dark heart and lit tips rather than one flat tone. At the third and fourth
  mips (a near card from 25 m) a tuft's outline at the cut is a fifth to a quarter longer for its area than
  averaged, its cover within a tenth of what it was (Torrey 10.7 to 13.7 at the third, Stone 11.0 to 13.5,
  Monterey 10.1 to 12.8, Aleppo 14.2 to 16.5; `test/pineMips.test.ts`, `test/silhouette.ts`). No more texture
  or shader work on the graphics card: the same atlas and mips, only their pictures differ. The page draws each
  pine's row four times more once its leaves come, some 60 ms a level at 512 texels a card (a quarter of that
  at 256), a mip at a time between frames.
- **A lean** (`TreeSpecies.lean`). A Torrey pine on the bluffs leans (MORPHOLOGY.md 19): grown leaning 16 degrees its own way from its foot, turning upright near its crown's base, so its
  crown stands over its foot and keeps to its box (the grower's `lean`, merged with the
  California sycamore's: one lean, grown into the trunk).
- **Scots and stone pines against their references.** A Scots pine forks at its crown's base into two or three
  heavy orange sub-leaders in seven trees of ten (MORPHOLOGY.md 5), on a straighter, thicker stem, olive where
  lit. Its references' crown is flat-topped, the photographed tree's (`test/outlines.json`, a solitary Dutch
  tree of no stated age) widest just over its crown's base and round-topped, a middle-aged tree's; the outline
  test holds it to that (9.4% off), and Rautiainen et al.'s upper-crown shape (t 1.47, measured 1.35), so its top stays round. A stone pine forks lower (two thirds of its crown
  base) into three thick stems, a trunk 1.4 m through, its crown shallower and its cushions six smaller ones to a
  clump, a smoother umbrella.
- **Where one bark gives way to the next** is laid round the tree's own axis and up its height, eased
  pixel by pixel: laid round each tube and along it, and eased once a vertex, a forked stem's or a
  clump's stems took the pattern up afresh where they part, and a sycamore's or a birch's foot bark
  ended in a line round the top of its root plate.
- **The bark's stand-in.** Until the photographs come, the bark's texture is one texel. three builds a
  texture's sampling into the shader from the texture there when the wood is first drawn, so the stand-in must
  be sampled as the pictures are, or they show as long vertical streaks. The stand-in and the
  sets are made by one function (`barkLayers`, `test/barkTexture.test.ts`), sampled alike.
- **On the graphics card** a bark set's layers (1024 square, mipmapped, two textures) take about 11 MB, and the cards 4 MB a species row (512 texels a card for up to six species, 256 beyond).

## Near wood

Near, wood is most of a tree's vertices, and most of that is twigs under 2 cm. So:

- **A twig is a ribbon.** Wood under 2 cm, near, is a strip of two vertices
  a ring, turned to the eye in the vertex shader (square to the wood and to
  the eye), as wide as the four-sided tube it was on average over the ways
  that was turned (`RIBBON_WIDE`), its normal facing the eye in its middle
  and half way to its sides at its edges, so it is lit as a round twig. Where
  a tube thins into a twig it is closed with its tip and the ribbon starts
  there; a ribbon ends in a point. A twig's rings come every 20 degrees of
  its turning, not 14 (`TierShape.twig`). A mid tree's wood is still tubes,
  but for a Cambium tree's thinner limbs.
- **A Cambium tree's mid wood is lean** (`TierShape.lean`, `leanRings`). It is
  grown with a node every few decimetres, and each had its ring, a pixel or
  two from the next: some 3,000 triangles a tree in a mixed wood, three times
  another grower's. A limb now keeps the fewest of its own rings that hold
  both its sides within 0.0014 of the tree's height of where all of them put
  it (under a pixel on a tree 640 tall), no two further apart than a fifth of
  that height. Limbs under 0.006 of it in radius are ribbons, thicker ones
  tubes of five sides, and of seven from 0.014. Every branch is still drawn:
  one left out shows on a bare tree. That leaves about 1,100 of the 3,000.
  Of a thin branch the last twentieth of the height is left off, as leaves
  hide it; where none would, it is drawn on until it is among them
  (`outToLeaves`).
- **The near wood is in bands by thickness** (`WOOD_BANDS`: 16 mm and up,
  6 to 16, under 6, as grown), each variant's triangles laid out thickest
  first and its vertices in the order they are first used. The cull pass puts
  each near tree on one more list, its *depth*: the bands whose thickest is a
  quarter pixel or more across where the tree comes nearest the eye (its
  middle less its sphere's radius), and the near wood is drawn by one mesh a
  depth, over the same buffers, each drawing its trees' first bands. Wood
  thinner than a quarter pixel was already shrunk to nothing, so a band left
  out was not to be seen: nothing pops.

The price is three near-wood draws a variant where there was one. `test/cost.test.ts` holds a fitted tree's near cards under a bound.

## Foliage modes

Open `/lab/?scene=compare&look=real&foliage=instanced&species=0&seed=9&fresh`. Use **Bare wood**
to inspect the branching. Choose **Flicker** to hold the camera in place while swapping growers.
Move within 19 metres of a branch to see its shoots. The lineup starts wide enough to see
all three trees, so the initial view mostly shows the canopy light and the crown shapes.

For the API, choose `growthModel` independently of `foliage`. Pass the same options to
`cookTrees`, `createTrees` or `createTreesAsync`.

```ts
import { type TreeInstance, type TreeSpecies, createTrees } from "webgpu-trees";

export const withTwigs = (species: TreeSpecies[], trees: TreeInstance[]) =>
  createTrees({ species, trees, look: "real", growthModel: "seasonal", foliage: "instanced" });
```

| Real mode | Foliage source | Close detail |
| --- | --- | --- |
| Grower defaults · Classic | Branch tips and clumps | Photographed sprays, optional modeled shoots |
| Grower defaults · Seasonal | Branch tips and clumps from successive flushes | Modeled shoots and needle bundles by default |
| Grower defaults · Cambium | Native transforms and light volume where available | Instanced twig prototypes and separate GPU selection |
| Shared cards · `shared` | Skeleton, clumps, species scans, common lighting | Same shoot and card recipes for all three growers |
| 3D twigs · `instanced` | Same skeleton and clumps, four directional light samples and diffuse sky | Species-specific woody twigs, leaf blades and needles on the wind rig |

Both shared modes preserve crown shape, tree size, bark and roots. The mesher ignores optional
grafts and leaves the grown tree intact. Palms keep their fronds. The default for the real
comparison is **Shared cards**. In that mode `scans.shootFoliage` controls close shoots and
`bakedPine=1` enables the optional pine pass in the lab. The library outside the comparison
defaults to `foliage: "native"`. Other looks are unchanged.

**3D twigs** reuses the prototype renderer originally developed for Cambium. It derives the
attachments from the selected grower's clumps without running another simulation. The cook
samples up to 384 tips across each variant and sweeps its existing extinction grid from
four sun directions. The renderer interpolates this light as the sun or tree turns. The
16 × 16 × 16 light fields and wind-bound shoots use the existing `.ctrees` storage layout.
Each foliage mode has a separate geometry signature.

A GPU pass selects shoots by distance to each attachment. From 19 to 7 metres, the
photographed sprays give way to the shoots. Below 8 metres individual shoots start using
the detailed mesh. This mode replaces the separate close-shoot and baked pine passes.
The camera-dependent twigs stay out of the shadow maps and impostor bake. Those passes
keep the common canopy, so walking up to a branch cannot swap the tree's ground shadow.

## Left out, for now

- The southern magnolia's white flowers are not drawn: its sprig in flower is generated (two variations),
  but one picture repeated as every card would tile; a few more would let its leaf set carry them
  (`flowers`, as the elder's and rowan's do).

- The photographs: a birch's dark diamonds are not drawn; the leaves' own colour is used only as lightness (the
  species gives the hue); the cards are composed on the page's thread, a row
  of cards a task (a worker would keep a busy page smoother); a set's tile
  repeats along a tall straight stem.

- Pines grown as broadleaves (Scots, Monterey, Torrey, Aleppo, stone) keep
  their clusters and cards: their tufts want sheets of their own, pads
  along the twigs. A species' kind of sheet is chosen when the trees are
  made: changing its leaves in the lab needs it grown again.

- Trees' shadows on each other and on what stands under them (the ground's
  shade is baked; see above): a tree's light is its own leaves' and its
  stand's, not a neighbour's crown's in particular.
- A tree's light box is its clumps' leaves, blurred about a cell wide: a
  conifer's sheets and a realistic crown's cards reach past their clumps
  and are not in it as drawn; the stem is not in it; the sky it sees is
  baked for the tree as grown, not stretched with its fit.

- In a wood: crowns that press into each other's shapes (each is still its
  kind's outline, lifted or lopsided), the light that comes in under an
  edge's crowns to the trees behind it, and the undergrowth, which is the
  host's to plant (the lab's wood has some).
- WebGL: the library is WebGPU only.
- A set's variants are all grown at once, not as they are first needed (`createTreesAsync` grows them in workers). Its first frame builds every shader, on the page, unless a stand-in made them first (`createTreesStandIn`, render pipelines only).
- The library's own surface roots take no account of your scene: see [TREE_FEET.md](TREE_FEET.md).
