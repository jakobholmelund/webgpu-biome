# Changelog

Changes in `webgpu-trees`, newest first. The release on npm before 0.6.0 was 0.5.4.

## Unreleased

### Changed

- Trees that Cambium grows have other wood, and in many species other crowns. Trees a browser had stored are grown again once. Bake your packs again: one from an older version is not used, and its trees are grown in the page. Only with `shapes: "pack"` does an old pack go on drawing its old trees, with their meshes made again at every load.
- Seven species have another size or habit of their own, in every grower, the classic and the seasonal ones too: Eucalyptus, `Shrub`, hawthorn, sea buckthorn, blackthorn, bigleaf maple and Pacific madrone. Where you give no size, a bigleaf maple's crown is 11.1 m in radius (it was 9) and a madrone's 8.9 m (6.4).
- `Shrub` has 12 stems (it had 5).
- The wood of bushes and young trees costs far less, and looks as it did. Close to, a stem under 9 cm in radius has the sides and rings its thickness asks for: a bush's feet were 15,000 to 43,000 triangles and most are now 2,500 to 6,300, in every look and grower (the classic `Shrub`, whose stems are thicker, 18,000). Trunks thicker than that are drawn as before. Further off, twigs under 2 cm in radius are flat ribbons on a small Cambium tree too, as they are close to, and wood too thin to show is no longer sent to the graphics card where a tree stands small in the picture. Packs and trees a browser has stored have their wood built again; no tree grows differently. There is one more mesh, `trees-wood-1-thin`, for code that goes by the names.
- Branches leave the wood that bears them the way real ones do. A branch no longer turns back on its way, curls round, or thins at once to a third where it leaves; a shrub's stems no longer end as stumps; a thick limb no longer arches over and hangs like a walking stick, unless its species weeps.
- Species that branched wrongly are put right: coast live oak and holm oak (few heavy limbs that lose their leaders), hawthorn, sea buckthorn and `Shrub` (several stems from the ground), aspen, black alder and sweetgum (one leader up to the top with light limbs), eucalyptus, western red cedar and western hemlock (limbs that leave singly, a nodding top), and the perfected eastern white, Corsican and Canary Island pines.
- Pacific madrone and bigleaf maple fork low into heavy limbs that carry their leaves in clumps, with air between them. Their own size is wider and on a thicker trunk. Perfected (`ideal`) and asked for with a crown about as deep as wide or deeper, theirs is closed and rounded: drawn with air between its clumps, it came apart into a skirt and a top with bare limbs between them. A madrone also has about a tenth more leaf clumps, and larger ones, in the looks that draw clumps and in the other growers.
- A stem thins on its way up as measured ones do, for Scots pine, Norway spruce and silver birch. At 1.3 m it is as thick as asked for.
- A tree much smaller than its species grows to a tree of its age: years follow from its height.
- A silver birch keeps the habit of its age. Young, it is a narrow spire on light limbs; from about 14 m it grows into a grand tree round an upright leader, with strong low limbs and shoots that hang. Its limbs weigh what measured ones do. Young ones have no low bough that stands out by itself, no lone tuft at the end of a long bare twig, and no leaves set like the teeth of a comb; old ones have a rounded top. Its leader is leafy to its end, each tree's in its own way. In the looks that draw leaf clumps they are laid where its leaves are, up to its top: they close its crown with the stem behind them, every bough ends among them, and no thin twig hangs outside them. Only the sprays that show are kept, with the wood under them. A tall birch still has more pieces of wood than in 0.6.1.
- A hawthorn asked for with leaves from the ground is a bush on several stems. It was a small tree on a bare trunk.
- Perfected conifers differ from one another: each species keeps its own way of bearing its limbs.
- Shoots of spruces, firs, Douglas fir, hemlock and larch are drawn needle by needle (realistic look, `foliage: "native"`). From a few metres off they read as smooth broad leaves before. Norway spruce's are a conifer's dark green. A pack of these species that is still used (`shapes: "pack"`) builds its shoots anew as it loads. A shoot has fewer triangles close to than before, and small shoots turn plainer sooner.
- A larch without its needles keeps its fine twigs from a few metres off to where they are too thin to see, in its shadow too, and loses its needles twig by twig (realistic look, `foliage: "native"`).
- Past the near distance a Cambium tree's trunk and limbs keep the colour and the light they have close to (realistic look), with and without `midBark`. A white birch turned grey one step away, a spruce a third as light.
- Past the near distance thin wood is as thin, and has the colour, that it has close to (realistic look, `growthModel: "cambium"`). It was drawn on ribbons up to 4 cm wide in the bark of wood that thick: a tall birch's hanging shoots were pale grey ropes, now dark brown threads; a weeping willow's are yellow.
- Where a wood asks for more twigs of one kind than are drawn at once, the trees in front keep theirs and those far behind give most of what is missing. All were thinned alike, so a birch wood seen from outside showed its wood through few, big leaves.
- Past the near distance no tuft of leaves stands well off its crown by itself: thin wood that is left out there is drawn where no leaves hide that it is missing (realistic look, `growthModel: "cambium"`). A conifer's stem is drawn right to its top there, so its top shoots no longer float over it.
- What a wood costs the graphics card, against 0.6.1 (realistic look, `growthModel: "cambium"`). A mixed wood costs 2 to 3 % more on average, and up to 4 % more at low detail. A wood of nothing but conifers, seen from inside, costs about 3 % more at full detail (up to 5 %) and about 9 % more at low detail (8 to 11 %). Seen from outside, it costs about 3 % more at full detail and 2 % less at low detail. A wood of birches costs 3 to 4 % less, and one of young birches 12 to 15 % less.
- How many shapes a set has no longer decides how many draws a frame asks for. Only shapes that may have a tree in view, at a distance where that part of it is drawn, are asked for, in the shadows' passes too; before, every shape was, in each of its parts, and most had nothing to draw. The picture is the same.
- Conifers whose boughs are drawn as sheets (the painterly and realistic looks) are put together faster, with the same sheets.

### Added

- `detail.farMode = "leaves"` (`FAR_MODES`, `FAR_LEAVES_MODES`, `DEFAULT_FAR_LEAVES`, `FarLeavesDetail`, `FarLeavesMode`): tile-active compute far-leaf rendering for distant and elevated tree crowns, with smooth twig-by-twig handover and optional post-shade colour grading (`world.gradeFarLeaves`, `trees.setFarLeavesGrade`, `FarLeavesGradeFn`) plus `trees.farLeavesStats()`.
- `variants: { mostVariants }` holds a set to a number of grown trees, all its species together. The shapes that are missed least are given up, and trees near each other take different ones where they can. It is meant for trees on slopes, which ask for up to three times as many shapes. Without it a set is planned as before.
- Genes `limbScatter`, `leaderNod`, `limbFan`, `lowFork`, `stemTaper`, `limbsBetween`, `leaderLimbs`, `bushShoots`, `weepHeight`, `limbWood` and `leaderLoss`. All are 0 where a code does not have them, and an older code reads as it did.

### Fixed

- Each tree's culling sphere now encloses its actual fitted, leaning, and sloped geometry (including foliage sheets, surface wood, fronds, twigs, and scaled dabs) across `cull`, wind-slot allocation, and `inReach` alike. Tall wide crowns and sloped trees no longer clip corners out of grazing shadows or camera views.
- Growing a small perfected weeping willow with a low crown on a slope no longer throws.
- On a slope no spray of a Cambium tree ends in the ground: a bush's lowest ones lie along the hill.
- A perfected broadleaf of one or two metres keeps to about its height. Wood was grown over its top and under the ground to close windows in its crown.

## 0.6.1

### Fixed

- Far trees no longer stay without leaves and without shade where a host has its programs made beside its frames (`makePipelinesAsync` of `webgpu-stage`) and the pictures arrive before those programs do. Their pictures were taken once, empty, and never again; now they are taken again until all of them could be drawn. A program that fails for good is not waited for: only what it draws is missing.

## 0.6.0

### Changed, and may need work in your code

- `TreeDetail` has two new fields, `twigReach` and `twigTrim`. Code that writes a whole `TreeDetail` by hand no longer type-checks until it has them; spread `DEFAULT_DETAIL` first and it does.
- `webgpu-biome` 0.1.2 was built for 0.5.4. Update the two together.
- `BONE_RIG_VEC4_STRIDE` is 4 (it was 3), for code that reads the bone buffers itself.

### Changed

- Eucalyptus is a different tree: a narrower crown (radius 7.4 m, it was 12), more open, on a paler stem. Plane has darker leaves, elder more stems, and oak new leaf pictures in the realistic look.
- Trees a browser had stored are grown again once.
- When Vite's dev server has moved the library away from its pictures, the warning in the console says which setting puts it right.

### Added

- `createTrees({ growthModel: "cambium" })`: a new grower, made for the realistic look (`look: "real"`). It gives fuller crowns on boughs that carry them. The default is still `"classic"`, so existing scenes keep their grower.
- Grey willow, bigleaf maple, Pacific madrone and Canary Island pine.
- `cookTrees`, `packCookedTrees` and `createTrees({ cooked })`: grow trees once, keep them in a file, and load them without growing.
- `trees.setTrees` with `capacity`, to move or replace the trees of a running scene.
- `exportTreeGlb`: a tree as a `.glb` file for other programs.
- `checkTreeSize`, which says when a size is not believable for its species, and `checkGrownSize`, which says where a grown tree is not the size it was asked for.
