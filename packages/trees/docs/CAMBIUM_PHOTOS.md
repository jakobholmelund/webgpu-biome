# Checking Cambium against photographs

A working record for people who change the Cambium grower. To use the library you do not need it.

Five species have measured silhouettes in [the outline dataset](../test/outlines.json). Each entry links to its original photograph and gives the photographer and licence. The [gallery reference list](../lab/REFERENCE.md) also links to photographs of other trees and foliage for visual inspection. The gallery’s four-view [studio sets](../lab/references/SOURCES.md) are generated artwork. They have no weight in Cambium’s photo score.

## Visual comparisons with AI reference images

For branch structure and foliage grouping, compare the same four gallery views to the [AI-generated reference sets](../lab/references/SOURCES.md). Start the gallery daemon with `pnpm --dir packages/trees cambium:loop serve --cell 640`. The following commands produce contact sheets for the complete tree, its branch scaffold and its leafy shoots.

```sh
for parts in all wood foliage; do
  pnpm --dir packages/trees cambium:loop compare --species "Stone pine" --set stone-pine --parts "$parts" --seed 7 --sheet "/tmp/stone-pine-$parts.png"
done
pnpm --dir packages/trees cambium:loop stop
```

Select `stone-pine-2` to compare the second specimen. The gallery uses the manifest's near and 60 m assignments and the regular specimen dimensions for both sets. Isolating a layer preserves the summer camera, lighting and detail settings. The foliage layer includes the short shoots that carry the needles. A partially hidden tree is useful for inspecting construction. Compare the complete tree to the reference to judge its overall shape.

To inspect a trial without changing the species default, add `--dna CDNA1-...` to the single-species comparison. Use the same seed, reference set and camera across trials.

The `compare` command makes no automatic outline score for the AI images. Their backgrounds include other trees and turf. The separate `eval` and `measure` commands below use the credited photographic traces for regression checks.

### Stone pine from underneath

The lower-fork trial gave the tree thicker limbs but still put four or five large arms at one point on the trunk. Simply reducing the number of arms made some crowns one-sided. The staggered-fork revision releases primary lateral buds at successive heights, then divides the tip into two successors. At gallery seeds 7 and 17 the main limbs are easier to follow from below. Seed 89 still has a long dominant bough and a narrower crown at 60 m than the AI reference.

Two optional DNA values govern this behaviour. `scaffoldSpacing` sets the target vertical distance between strong lateral buds during the crown break, as a fraction of mature height. The buds form on actual growth nodes, so the spacing varies with internode length. `clearStemFraction` sets the share of the trunk kept clear under the living crown. A measured crown base adjusts this fraction. Stone pine uses 0.05 and 0.28 respectively. Zero leaves the previous rules in effect. Older CDNA1 strings decode with both values at zero, and the encoder writes the original 49-value format when both are zero. A string that carries either new value needs a decoder that accepts 51 values. Saved bud arrangement and divergence angle also carry through to growth.

The [architecture test](../test/cambium-photo.test.ts) measures five 15 m trees. From the lower-fork trial to the staggered-fork revision, the average maximum number of substantial arms at any one trunk node fell from 4.4 to 3.2. The mean count of needle shoots attached within the inner two-thirds of qualifying boughs, measured along the wood, rose from 70 to 148 per tree. Neither measurement describes the AI artwork. The [DNA tests](../test/cambium-branching.test.ts) exercise the same branching behaviour on a renamed beech and check old DNA strings.

### Branches beyond the trunk

The stone pine preset also uses `axisPersistence` (0.65). When a lateral shoot divides, a continuing daughter can retain its parent's growth order. A running bough can release a vigorous side bud farther along the wood. On fine shoots, light exposure and local bud variation affect how strongly the forward daughter differs from its sibling in angle, length and taper. Zero keeps the previous growth behaviour. A nonzero value is stored as the 52nd numeric gene. The decoder also accepts the older formats.

The visual target is the AI-generated reference, especially its sequence of medium-sized boughs seen from below. [Mutke et al. (2005)](https://doi.org/10.1007/s00468-004-0346-7) studied shoots on 27 grafted stone pines and found that the main stem tip had little initial vigour advantage over major lateral tips. This gives a reason to let multiple axes develop in the crown. The implementation does not reproduce the paper's fitted growth equations.

Across four catalogue simulations (seeds 7, 17, 42 and 89), 720 terminal forks qualified before the change and 932 afterwards. These are two-way forks of order two or higher whose daughters both terminate and have radii of at most 15 mm. The pooled mean ratio of shorter to longer daughter length fell from 0.999 to 0.798. The mean difference between the daughters' angles to their parent rose from 4.4° to 14.1°. These figures test for repeated symmetric forks in the generated tree. They do not measure agreement with the reference. The 60 m views still show flatter foliage groups than the studio dome, and the lowest right-hand pad at gallery seed 89 remains visibly separate.

### Inspecting the bare stone pine

The visual benchmark uses the original AI-generated side and underside views. The [supplemental needle-free study](images/stone-pine-bare-study.webp) is an AI interpretation of the hidden wood. It is useful for reading branch junctions but cannot establish the number or thickness of branches on the depicted tree.

The stone pine DNA sets `gapColonization` to 0.80, `reiterationRate` to 0.68 and `tipRadiusMm` to 7.4. During a growth cycle, the simulator looks for illuminated openings within the reach of living boughs and releases side buds oriented toward them. Several buds can grow at an exposed fork. A daughter that inherits the parent's growth order keeps its lateral insertion angle. Newly activated buds can use their vigour in the same cycle. The resulting shoots participate in normal thickening, foliage attachment and pruning. The growth rule is available to any genotype. A nonzero `gapColonization` is stored as the 53rd numeric gene. A zero value preserves earlier encodings and growth.

The five 15 m catalogue trees at seeds 7, 17, 42, 53 and 89 gave the following mean measurements before and after this calibration.

| Bare wood measurement | Before gap colonization | After gap colonization |
| --- | ---: | ---: |
| Substantial forks above the trunk | 36.6 | 71.6 |
| Forks with a further substantial split on both daughter branches | 5.8 | 19.2 |
| Mean diameter of the three largest qualifying scaffold limbs | 0.501 m | 0.513 m |

For a fork to count, each of at least two daughter branches must have a basal diameter of at least 8.7 cm, a radius at least 29% of its parent's radius, and a path along its wood of at least 1.5 m. These are measurements of the generated skeletons. On 12 additional seeds withheld from tuning, the mean count of forks whose two daughters branch again rose from 5.4 to 18.0. It increased on 12 of the 12 trees. The foliage-outline error on the eight-seed check rose from 12.5% to 13.3%. The mean full-detail wood mesh grew from 64,203 to 121,128 triangles before view-dependent culling. At the middle detail level it grew from 2,191 to 4,468 triangles. Frame time was not measured. Foliage regrows on the new wood. This study made no changes to needle materials or foliage rendering.

To repeat the visual review, serve the tree lab and open `/lab/gallery.html?growth=cambium&species=Stone%20pine&refs=1&parts=wood&views=boughSide,boughUnder&wind=0&seed=7&cell=640`. Repeat with `seed=17` and `seed=89`. These two views keep the full wood detail and the same camera for a given tree size. The original AI references remain visible above the rendered wood. Gallery seeds select placed variants, so they are a separate check from the direct catalogue simulations.

### Lower bough sweep

The next stone pine trial kept bud count, fork probabilities and axis inheritance fixed. Four existing DNA values changed. Lower bough insertion angle went from 82° to 89°, general insertion angle from 54° to 53°, lateral plagiotropism from 0.52 to 0.66, and roof flattening from 0.86 to 0.95. The tree still grows all its wood in the simulator.

The table compares the actual placed variants from the wood-only gallery. Run is the mean horizontal distance from the attachment of the three thickest qualifying side boughs to their first rise of 1.125 m (7.5% of a 15 m tree). Each path follows the wood to its outermost living tip. All nine paths reached that height in both versions.

| Gallery seed | Run before → after | Substantial forks before → after | All living forks before → after |
| --- | ---: | ---: | ---: |
| 7 | 1.52 → 3.86 m | 67 → 66 | 889 → 1,085 |
| 17 | 1.95 → 2.26 m | 67 → 68 | 996 → 979 |
| 89 | 2.07 → 2.87 m | 68 → 65 | 1,048 → 1,018 |

The side view widened most at seed 7. At half the projected tree height, its bare wood went from 0.57 to 1.35 tree heights wide. Seed 17 stayed at 0.38, while seed 89 went from 0.47 to 0.59 and remained heavier on the right. A wider projected span can come from a single long branch. The underside views show how much wood supports that span. The AI references remain a visual guide and supply no fork counts.

Across the 12 separate simulator seeds 211, 223, 227, 229, 233, 239, 241, 251, 257, 263, 269 and 271, mean run increased from 1.62 to 2.24 m. Mean substantial forks went from 66.7 to 71.7. Adjusting direction changes light exposure and bud survival, so keeping the fork genes fixed does not preserve every junction. The three- and eight-seed foliage-outline errors for this DNA were 11.81% and 12.69%.

To measure the current gallery variants directly, run this from `packages/trees`.

```sh
node tools/boughs.mjs "Stone pine" 7 17 89
```

### What the outline can tell us

A side outline alone is ambiguous. As a check, the pre-sweep gallery tree at seed 7 served as a target whose DNA was already known. Among 97 alternative trials, the closest match by projected skeleton width at six heights had a mean width difference of just 0.044 tree heights. Its three largest side boughs ran another 1.04 m before reaching the same rise. The same two recipes differed by 0.315 tree heights in mean projected width at seed 17. This small comparison used projected branch centre lines at 42%, 50%, 60%, 70%, 80% and 90% of projected height. It measures the information lost by this outline score. It does not establish how well a fit using the whole image would do.

Use the original AI views for apparent proportions and visible junctions. Keep any path hidden by foliage unmeasured. The [Cambium fitter](../src/cambium/calibrate.ts) already measures insertion angles, crown break and how radius is apportioned at junctions. A useful additional target is the distance from a scaffold's attachment to its next substantial split, paired with the relative thickness of the two daughters. [Šťáva et al.](https://graphics.uni-konstanz.de/publikationen/Stava2014InverseProceduralModelling/index.html) estimated procedural parameters from 3D trees to generate similar specimens. [Li et al.](https://www.cs.purdue.edu/homes/bbenes/papers/Li21ToG.pdf) describe the ambiguity when fitting trees from a single view.

### DNA controls for the first bough fork

The DNA sandbox exposes two optional controls for primary lateral branches. `scaffoldForkRun` is a preferred path length from the stem attachment to the first fork, as a fraction of mature tree height. Cambium follows the length of the growing axis. Before reaching the preferred run, it favours extension and slows competing bud releases. After that run, the likelihood of a terminal split rises. Light, bud survival and the spacing of internodes still vary the position of the first visible fork.

`scaffoldDaughterRatio` is a target for the radius of the smaller daughter relative to the larger one. At the first established fork on a primary lateral, a final radial increment thickens the smaller daughter and tapers along its continuation. The larger daughter keeps the radius produced by pipe growth. The increment can strengthen established wood without producing new buds or reshaping branch paths. An apparent width ratio in a photograph can differ from the simulated radius ratio because of camera perspective and branch orientation.

The `scaffoldSideBranching` control moves the side buds of the first scheduled primary fork closer to the trunk. The live apex takes the place of one of the original relay buds and can continue along the limb. The remaining relay buds seek an upward, lit opening to the side. Higher values move their attachment farther back along the limb. The rule allocates the same total number of apices and buds at that event. After the side buds are placed, the continuing apex can lift through the lower crown. That response fades as the apex rises. Light, pruning and branch survival still affect the number of visible forks at maturity.

All three settings apply to primary laterals grown by Cambium. Zero restores the previous behaviour of each rule. Existing CDNA1 codes retain their encoding when the new loci are zero.

`scaffoldDaughterRise` gives the relocated daughter a longer rising run toward an illuminated opening on its side of the crown. Cambium moves the launch point slightly toward the trunk, weighs light farther along the shoot's route, and delays its next split while it is still below the shoulders. The initial fork uses its existing budget of apices and relay buds. The daughter-radius target can be set independently. A light-driven branch can still die back, so mature fork counts need to be checked across seeds.

### Planning the woody scaffold

`scaffoldPlanForks` reserves a number of woody forks for a single-stem tree. `scaffoldPlanBoughs` distributes them among primary boughs. Cambium divides the crown into sectors, using the encoded crown profile, first-fork distance and daughter-radius ratio. A seed varies attachment heights, directions, curves and division within those sectors. Zero planned forks uses the existing growth rules.

With a positive `scaffoldLeaderRise`, the trunk divides once into `scaffoldPlanBoughs` co-dominant leaders. Larger values give them a steeper first run. Each leader gets a share of the crown and fork budget. It releases outward arms at successive heights and keeps the inner crown. The pipe exponent divides wood between the arm and continuing leader according to the number of tips they support. The first internode of each daughter is retained when simplifying the skeleton so a short arm keeps its thick base. Zero retains the staggered bough arrangement and previous CDNA1 encoding.

The initial trunk division is excluded from the count, as are all other order-zero junctions. Each arm released along a leader costs one planned fork. For comparisons, check both the established count and `countBoughForks` on the tree as grown (`cambiumTreeAsGrown`): the wood laid after that ([GROWING.md](GROWING.md#how-it-divides)) thins a limb to what it bears, and gives other forks. View the same seed from two sides a quarter turn apart because leaders can overlap in projection.

`scaffoldSweep` controls how far planned limbs extend before turning upward. A value of zero leaves the previous plan and its CDNA1 encoding unchanged. Increasing it lowers the launch angle and moves early junctions farther toward the perimeter, with a smaller effect on inner daughters and later forks. The planner gives outer limbs a broader, lower target, adjusts the horizontal growth rate using `lateralPlagiotropism`, and allows buds along the lower outer crown. The fork budget and the daughter-radius rule stay fixed. Check the finished tree for loss of fine branching or empty gaps above the lower arms.

When a plan is active, `scaffoldSideBranching` controls the density of smaller lateral branches along low, spreading boughs. The planner finishes the main forks first. On runs between them it samples openings on either side and chooses a target clear of the other tips. Longer laterals can split again, with the smaller daughter turning across the opening. Zero leaves the original plan intact.

`measureBoughLaterals` in `tools/boughs.mjs` uses the fitted live skeleton and foliage attachment points. It traces boughs at least 0.29% of height in radius up to 63% of height. A side branch breaks a bare run if it carries foliage up at least 10% of height and reaches at least 60% of height. This also counts larger side branches. The smaller subset starts below the radius threshold. Use `countBoughForks` independently to verify the number of substantial junctions after growth.

The plan adds wood through the annual simulation. Fine shoots respond to light, compete for resources, bend and self-prune. Their reach and radius stay limited so they fill the existing crown structure. Obstacles can block a planned path. The number of established planned forks is reported separately from the count measured by radius and remaining reach on the finished tree.

### Size-dependent crown development

Four optional numeric fields extend CDNA1 after the bough controls. All default to zero. Existing strings retain their previous lengths and a tree with the controls off retains the previous growth rules. The fields work through the genome and require no species name checks.

- `leaderReleaseHeight` is the midpoint in metres for a planned tree with positive `scaffoldLeaderRise`. The planner reads the specimen's configured height. A smooth transition runs from half this height threshold to one and a half times the threshold. The juvenile plan carries tiers of subordinate laterals along one tapering axis. As the tree gets larger the clear stem lengthens, the main split moves down relative to the tip, the upper crown expands and more of the encoded fork budget becomes available. The active budget is the nearest integer to `scaffoldPlanForks * progress²`, where progress is the smoothed transition. The reported planned count remains the full budget. Check the established count separately.
- `crownLayerDepth` (0–1) gives lower arms more horizontal travel with a lower outer tip target. Each arm passes its layer to its descendants. Inner sectors keep their height. The support point limits how low an outer tip can aim.
- `terminalFan` (0–1) specifies the probability of subdividing each planned tip into a fan of tapered shoots. The extra wood uses the annual growth queue and the obstacle checks. Fans and juvenile laterals do not count as major forks. Higher values can increase both node count and foliage cost substantially.
- `sprayCompactness` (0–1) reduces the length and spacing of terminal internodes and the scale of native foliage sprays. The effect is strongest on short trees. This field also works without a scaffold.
- `sprayTaper` (0–1) makes the sprays on a whorled leader's boughs follow the age of their wood: short and nearly level toward a bough's end, full and hanging by `sprayHang` behind it. Zero keeps every spray on a bough alike. See `CAMBIUM_BENCHMARK.md`, "Sprays along a conifer's bough".
- `whorlClose` (0–1) draws a whorled leader's whorls closer for a narrow crown: at 1, no farther apart than a third of the crown's planned half-width, and never closer than `internodeLen`. Zero keeps the usual 12 or 13 whorls. It adds boughs, wood and sprays in proportion. See `CAMBIUM_BENCHMARK.md`, "Needles in a tiered conifer's own shade, and a narrow spire's whorls".
- `stoolShoots` (0–240) makes a shrub of two or more stems (`basitony` above 0.65, a plan active) a stool: that many shoots are laid evenly over a dome first, each goes to the stem that points nearest to it, and a stem's shoots are parted in two wherever it forks. `lowerLimbAngleDeg` says how far out its lowest stems lean, `boughIrregularity` how deep the shade between its rounded heads goes, `woodCrook` and `boughArch` how its wood bends. With `boughSwoop` its stems set out low and turn up on their way, a `crownDomeTaper` over 0.82 draws the crown in to a dome that is widest low down, and a `rootFlare` over 0.12 spreads the foot the stems stand on. Zero keeps the older plan of stems with side boughs. Grey willow, elder, gorse and Scotch broom use it.

A fastigiate leader (`appressedHabit` 0.35 or more) with three or more buds to a node is planned as a dense column: boughs one by one up the whole stem on a spiral, nearly level at the foot and steep at the top, each feathered with side boughs that fork in two or three, and shoots at every node. The Leyland cypress uses it. With one shoot to a side bough and some 125 boughs on a tree of 20 m, its sprays let more than half of the stem show from the side (51 to 66 % by height, seeds 1 and 7) as a red line from foot to top; forked, with some 160 boughs, 18 to 32 %. It has 6,800 sprays for the 3,100 it had.

The planner uses specimen height at the start of a simulation. A sweep across heights samples related forms from the same genome. It does not track individual branches from one size to the next. Requested years in generated reference images remain labels until calibrated against observed trees.

For bare comparisons, turning leaves off disables masking of wood normally concealed by foliage cards and the extra distance limit on near Cambium wood. Projected size still determines the detail tier. Check the gallery tier counts before comparing twig density.

### Clear stem and crown size on taller trees

`scaffoldCrownLimit` is the maximum height in metres that the planner uses as a scale for the crown. A zero value retains proportional growth and the previous CDNA1 encoding. With a positive limit, a shorter specimen is unchanged. Once the effective DNA height exceeds the limit, additional height extends the clear trunk. The height of the first fork within the crown and the spacing of small laterals use the limited scale. The crown's width is the one the tree is asked for (`TreeSize.crownRadius`): the plan is grown, measured and fitted to it, whatever the genes would give. The upper trunk tapers, and `gnarl` allows a seeded bend below the crown. Earlier splits give the daughters more room to grow within a compact crown.

Set the limit to the calibrated DNA’s `matureHeight` to retain the reference specimen. This can differ slightly from the catalogue height because `speciesToCambiumDna` applies size and site context. For example, the trial 15 m specimen has a 15.371 m DNA height. The limit controls the wood plan. Shoots, foliage and fitting can still change the final spread. The limit has no effect without a planned scaffold.

Check several heights with a fixed camera and seed. Record the height of the first substantial junction where the stem divides and the bare width divided by total height. Compare both against the same DNA with the limit disabled. A measured fork count can fall below the planned count if the crown leaves too little space for long daughters.

### A shared fork and irregular mature limbs

A broad crown can divide into several leaders without reserving a fork budget. Use zero `scaffoldPlanForks` and zero `scaffoldSpacing`. When a spreading tree's main stem ends at its crown break, a positive `scaffoldPlanBoughs` chooses how many leader buds compete at that junction. Zero keeps the earlier random count. Survival and the amount of wood each bud receives depend on growth. Count the live, substantial successors on the grown tree. Lower lateral limbs can start well below this fork.

- `stemDiameterRatio` sets the breast-height diameter divided by height of a tree grown to its natural size. For example, 0.099 gives a 1.782 m diameter at 18 m. A tree that is given a size takes that size's trunk (`TreeSize.trunkRadius`) and this gene has no effect on it. One map then sizes all of the wood between the twigs and the trunk, for either kind of tree.
- `woodCrook` ranges from zero to one. It works with `gnarl` on established stems and branches before the last light calculation. Bends act across the line between a parent and the strongest daughter. Short segments, fine wood and already sharp elbows limit the change. The planned scaffold and scenes with obstacles skip this step.

Check the mean width of bare wood across several directions as well as its width above a thickness threshold. Thickening can change the latter by itself. Compare direction changes at regular distances along the inner and outer parts of each major limb separately.

### Rising branches from low boughs

Use `dorsalBranching` to vary how many dormant buds on low, spreading limbs develop into rising branches. Zero preserves earlier growth and CDNA1 codes. The lab calls this control **rising laterals**. The value sets an upper bound of 26 buds at full strength. The number that can grow depends on the existing wood and available space. Planned scaffolds and hanging curtains retain their own branching rules.

This pass happens during extraction after the main limbs have settled, before the optional fine forks. The shoots sample existing light and free space. Each selected shoot divides into unequal daughters, with thickness shared according to `pipeExponent`. Branch angle, divergence, internode length, phototropism and gnarl affect their paths. These late additions have no feedback into annual shading or mechanical load.

Compare bare trees at identical seeds and camera positions. Measure medium wood in the middle crown that traces back to a low limb, along with the width of the thick low limbs themselves. Also inspect the outer tips and the leafy silhouette. Increasing the number of forks can make the middle dense while isolated lower limbs still remain.

### Fine branching on bare trees

Use `fineBranching` from zero to one to vary how often a live bud on thin wood produces another shoot. Zero preserves existing growth and CDNA1 codes. Curtain shoots keep their own growth rule. The extra passes run after the main limbs have grown. A terminal bud can divide into unequal daughters, and a thin axis with one child can add a lateral. Light, free space and the tree's height limit the shoots. The radius of a new fork depends on the number of tips it carries and `pipeExponent`.

Inspect a matched pair from below and a close view of the outer crown. Count live tips and forks separately from foliage sprays. Budget for up to three additional generations and 9,000 extra wood nodes at full strength. Check the leafy outline separately because the new terminals also compete for foliage.

### Secondary arms and crown load

`scaffoldLoadResponse` ranges from zero to one. Zero leaves the earlier growth and CDNA1 encoding unchanged. With a planned scaffold, each arm supports a group of terminal tips. The horizontal distance from its attachment to the centre of those tips approximates its leverage. Arms carrying a distant part of the crown gain more wood near the base and bend along their length. `thigmoThickening` governs the gain, `woodStiffness` resists sag and `gnarl` varies the sideways bends. The planner leaves the junctions and tips in place, then grows smaller laterals on the changed paths.

Without a plan, the same gene uses each primary limb’s horizontal distance to the centre of mass it carried in the last growing season. Thick, long-reaching limbs gain the most wood. The bend tapers out along the existing paths, with `reactionWood` lifting the inner bend and `gnarl` controlling the sideways turn. The trunk stays fixed. All daughters inherit the distance travelled from their shared attachment. The simulator applies this before the final light calculation, so shading, tip survival and the number of forks crossing a thickness threshold can change. When the scene contains obstacles, only the radial growth applies.

Compare candidate DNA on the same gallery seeds before editing the catalogue. From `packages/trees`, with a candidate CDNA1 string in `TRIAL_DNA`, run

```sh
node tools/boughs.mjs "Beech" 7 17 29
node tools/boughs.mjs "Beech" --dna "$TRIAL_DNA" 7 17 29
```

`armRadiusM` is the mean radius at the start of an order-two arm attached to a primary axis. The measurement follows thick live segments to their next division or last qualifying point. `arcRatio` averages path length divided by straight-line distance over those arms. Straight runs have a ratio of one. The radius filter uses the same absolute and parent-relative cutoffs as `countBoughForks`. The fork count additionally checks how far both daughters reach.

Use the species' own proportions and fork budget. Short crowns can establish all planned forks and still have too little reach to pass the mature-wood measurement. A seed that produces multiple basal stems uses ordinary growth, so its result has no planned fork count.

### Retaining boughs that feed the lower crown

`crownSupportRetention` controls the final crown-base pruning pass on standalone trees whose DNA forms an underside vault. It counts lit terminal foliage sites above a lower-crown threshold. When a bough supports enough of those sites across a substantial fork and rises far enough into the crown, the pass keeps the connecting wood. Shaded side shoots outside those paths remain subject to pruning. Higher values accept support farther down the crown and in lower light. This control acts after growth and keeps the existing daughter-thickness setting. Zero preserves earlier pruning and CDNA1 encodings.

## Measuring a crown

The photo supplies a crown radius and crown-base height relative to the tree’s height. The benchmark grows a tree with those proportions and checks the **shape between those dimensions**. It divides the tree into 24 horizontal bands from foot to tip and measures the widest extent on each side of the trunk. In each band it compares the average of those two extents to the photographed half-width. The reported error is the mean absolute difference divided by the widest photographed half-width. Lower is better.

The CPU check projects the branches and foliage clumps from eight directions and repeats the measurement on eight fixed seeds. To reproduce the geometry figures from the repository root, run the following command.

```sh
pnpm --dir packages/trees cambium:loop measure
```

The WebGPU check measures the visible leaves and branches at 60 metres. For the measurement alone, it draws a second frame with the ground and sky hidden. This excludes ground shadows and gaps outside the crown. An empty, clipped, or too-small specimen receives no score. The normal gallery image remains available for inspection.

Run the headless, muted gallery server in one terminal. The commands in the other terminal evaluate the five photographed species and save the measurements. A cell width of 320 and seed 7 reproduce the comparison at 60 m below. Stop this server when finished.

```sh
pnpm --dir packages/trees cambium:loop serve --cell 320
```

```sh
pnpm --dir packages/trees cambium:loop eval --seed 7 --json /tmp/cambium-photo.json
pnpm --dir packages/trees cambium:loop stop
```

Use `--species "Spruce"` to inspect one species. Optional `--with-classic` and `--with-studio` add visual comparisons. Bare trees and species without a corresponding trace remain unscored. The WebGPU tuner compares the mean error at seeds 7, 13 and 29 before accepting a candidate. A single photograph of an open-grown specimen gives limited evidence about its species. Check the render for gaps, foliage grouping and colour as well as the outline. Confirm a proposed change on additional seeds before editing a preset.

## December 2026 comparison

These are render errors at 60 m with leaf and bark scans enabled. The before column is commit `b3a578c`. Each percentage uses the widest half-width of that particular traced tree as its denominator.

| Species | Before | After |
| --- | ---: | ---: |
| Oak | 18.13% | 13.98% |
| Aleppo pine | 13.80% | 13.64% |
| Scots pine | 10.87% | 10.20% |
| Spruce | 9.64% | 9.64% |
| Stone pine | 18.84% | 18.17% |

Oak and Scots pine changed growth parameters. On the eight-seed CPU check their errors fell from 15.01% to 14.62% and 14.24% to 12.75%, respectively. Stone and Aleppo pine kept their growth parameters and gained foliage coverage at distance. Spruce kept both its growth parameters and its existing needle sprays. Its first candidate scored better in the CPU geometry check, but the silhouette error at 60 m rose from 9.64% to 12.19%. Additional rendered seeds also favoured keeping the existing spruce.

## Batch DNA calibration and review

Run these from the repository root. Use a fresh directory per search. The default pilot covers Oak, Stone pine, Beech, Spruce and Weeping willow. Use a new run seed when judging a revision informed by an earlier report.

```sh
# Fit and render the pilot.
pnpm --dir packages/trees cambium:calibrate --out /tmp/cambium-pilot-01 --seed 889231 --population 8 --generations 2 --workers 4 --render

# Fit the full non-palm catalogue without starting a browser.
pnpm --dir packages/trees cambium:calibrate --all --out /tmp/cambium-library-01 --seed 889232

# Pick rows from summary.csv and render only those trials with muted headless WebGPU Chrome.
# Omit --species to render every result. This rebuilds the gallery in the same folder.
pnpm --dir packages/trees cambium:calibrate --out /tmp/cambium-library-01 --render-only --species "Silver birch,Hawthorn" --views 3

# Start another batch with selected DNA from the review.
pnpm --dir packages/trees cambium:calibrate --species "Oak,Beech" --baseline /tmp/cambium-decisions.json --out /tmp/next-batch --seed 889233 --render
```

The first pilot command starts from catalogue DNA. To reproduce a run with prior trial trees, also pass its `--baseline /path/to/starting-dna.json`. This accepts a JSON object mapping exact species names to CDNA1 codes, or the gallery decision export. Missing names use catalogue DNA. The tool never writes species defaults. `trials.json` contains all displayed alternatives, including rejected ones. Use the decision export for the next search.

Open the output's `index.html` with its adjacent `images/` directory. Review a few seeds, including bare side and underside. Select an image to enlarge it and use the arrow keys to compare. Click the selected decision again to clear it. Export decisions before moving the report or changing browsers. The three rendered seeds by default are the **first** three held-out seeds, including weak results. Life stages are shown once per version. The reference column uses the first available matching AI set in the manifest. A leafy fallback is labelled when bare references are missing. An absent reference stays blank.

### What is measured

- [Target ranges](../tools/calibration/targets.mjs) use catalogue dimensions and eight groups of crown shapes. The five pilot species have working ranges informed by the [morphology notes](MORPHOLOGY.md) and visual review. All other groups are provisional. These values are estimates. They only guide the search, with no species switches in the growth rules.
- [Measurements](../tools/calibration/metrics.mjs) use the gallery's planned variant before placement rotation, reflection and lean. The silhouette averages eight azimuths in 24 height bands. The shoulder ratio compares bands 17–20 (zero-based) to peak half-width. Gap fraction estimates empty space between the outer clumps in each occupied row of four projections. Angles are degrees from vertical for primary growth and between segments for bends. Mid-crown wood counts normalised length of medium branches above low, spreading limbs. The stem diameter uses the combined cross section of stems at the lesser of 1.3 m and 12% of height.
- [Search](../tools/calibration/search.mjs) mutates structure, then branching, then foliage. The worker pool processes species independently. Each generation keeps up to four eligible parents. Four seeds drive fitting, eight separate seeds rank finalists against the starting DNA and twelve untouched seeds check the selected alternative. Duplicate planned variant seeds are excluded within each species. If no alternative survives, the baseline appears twice. Each life stage also gets a separate numeric diagnostic using seeds 1–4. The rendered lineup uses gallery variants.
- For each seed, average the normalised distances outside target ranges (each capped at 2), a complexity term of 0.12 times the sum of relative node and clump counts, and, when available, four times the [photographic outline error](../tools/photo-outline.mjs). The photo comparison here uses the ordinary gallery tree size, so it can differ from the dedicated fitted photograph benchmark. Aggregate loss is 80% mean and 20% worst. Compare within one species and run. CPU timing is diagnostic only.
- Passing requires winning selection, reducing held-out loss, winning more than half the paired seeds and meeting the guards. These protect selected traits, limit mean node and clump increases separately to 15%, limit mean outline regression to 0.015 and preserve the big fork count on **each** seed for planned scaffolds. A pass still needs visual review, especially with provisional targets.
- The AI profile match uses the existing [image feature comparison](../src/referenceCalibration.ts) on available leafy views. It can respond to lighting, background, bark and framing. It is shown separately and never influences breeding, selection or the photo trace metric.

`results.json` records the seeds, target ranges, evolution history, shortlist, measurements, guards and both DNA codes. `review.json` adds camera settings, rendered filenames and profile deltas. For repeatability, retain the source revision, inputs and report together. A rerender uses the current checkout's renderer.

### Foliage coverage and continuity

Run a separate sweep to change native Cambium foliage with the branch structure held fixed.

```sh
pnpm --dir packages/trees cambium:calibrate --fill-only --species "Western hemlock,Hawthorn,Oak,Stone pine" --out /tmp/fill-study --seed 635891 --render
```

The optional `sprayFill` locus has a range of 0 to 1. Existing CDNA1 strings decode to zero and re-encode at their previous length. Nonzero values use one appended numeric field, so the updated decoder is required. [Spray growth](../src/cambium/sprayFill.ts) estimates crowding near each native shoot using its neighbours in 3D. More open shoots can extend farther. Height and clearance limit that extension. The fixed-branch sweep changes the scale of the entire leafy shoot, including its leaves. It keeps the number of instances, attachment points, directions, wood and simplified clumps unchanged. It has no effect on the separate shared card recipe. Larger projected shoots can increase overdraw.

The sweep evaluates the starting value plus 0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75 and 1. Fitting and selection reuse one unfilled skeleton per seed. Held-out candidates grow independently from encoded DNA. The report counts evaluated DNA and seed pairs. A tie or selection loss retains the baseline. The normal multi-stage search also varies this locus. It keeps distinct measured parents and reserves low-cost candidates for selection.

[Coverage](../lab/foliage.ts) uses the lesser of the widest rows above and below each row, including that row. This envelope follows the taper at the crown ends while counting clear space between layers. Cover is occupied area divided by envelope area. The weakest band is the lowest cover in a sliding window covering one tenth of crown depth. Windows narrower on average than 30% of peak width are excluded to avoid treating a narrow tip as an interior hole.

- During fitting, [shoot projections](../tools/calibration/coverage.mjs) approximate each retained spray with a disk in four directions. Sampling uses the native 60 m stride and scale. Group targets are working estimates for this proxy. The projected area and squared scales are relative to tree height squared.
- The complexity term adds 0.10 times the fractional increase in summed squared shoot scales, if positive. Guards limit mean shoot count growth to 15% and the squared scale ratio to 2.65. They reject a loss of more than 7% of projected area, 0.025 cover or 0.05 in the weakest band. These limits apply relative to the input of each run. Check accumulated costs before carrying a trial forward. This is a geometric estimate of pixel work. It does not time the GPU.
- In the gallery, **Shoots** and **Shoots at 60 m** isolate the native sprays. The reported cover and weakest band come from additional solid-background WebGPU masks with wood and stage hidden. Clipped and empty masks are discarded. The image measurements and the AI profile are independent of the CPU score. The clump-based photographic outline cannot detect a pure spray change.
- The numbers under each picture are specific to the selected seed. The expanded rendered foliage table lists all rendered pairs. Use a side view and 60 m together because the number of displayed shoots varies with distance. Compare baseline and trial on the same seed. AI images supply a visual reference only.

### Light competition and shoot groups

Use this sweep when a gap is too wide for the existing sprays to reach. It varies two DNA controls independently and preserves all starting values for the other genes, including `sprayFill`.

```sh
pnpm --dir packages/trees cambium:calibrate --competition --species "Hawthorn,Western hemlock,Oak,Stone pine" --baseline /tmp/fill-study/trials.json --out /tmp/competition --seed 840731 --workers 2 --views 6 --render
```

The [last growth flush](../src/cambium/recruit.ts) works on the live axes after the main simulation. Both controls range from zero to one. They default to zero on older CDNA1 codes. When either is active the encoder appends both fields. Those codes require the new decoder. Palms keep their own grower and the long curtain pass keeps its own shoots.

- `crownRecruitment` sets a budget of up to 12% of the compacted node count, capped at 512 added nodes. Buds bid on openings inside the existing crown. The score uses the shared sky, local tip density, exposure, stress and the size of the supporting axis. Winners add tapering wood and staggered daughters. Nearby buds then have less room. New branches sample light at their own positions without changing the established scaffold. The last flush reads the annual light field. It does not rerun past years of competition.
- Where new wood grew, crowded secondary sprays give way to better exposed sprays. The target is at most 12% extra shoots relative to the established raw sprays, subject to primary tip priority and the existing density cap. Distance sampling draws representatives from across the height of the tree. This also changes which sprays survive at 60 m. Count, total squared scale and visible coverage measure different costs and effects.
- `shootCohesion` steers neighbouring sprays toward a shared lit opening. The light direction, droop and local density influence the result. Attachments and skeleton remain fixed when this is the only gene changed. A change of direction can affect subsequent clearance and spray fill.

The sweep evaluates the starting DNA and the combinations of 0, 0.5 and 1 on four fitting seeds. Up to four distinct eligible candidates advance to eight selection seeds alongside the baseline. The gallery can show a losing alternative for inspection. Check the verdict before reusing `trials.json`. Twelve separate seeds measure the final pair. Rendered foliage and AI profile scores stay outside the search. When a side mask clips, the camera widens once for both versions of every rendered seed of that species. A remaining invalid mask excludes its pair from that view's mean.

### Checking the terminal branches

A change to the mesh can alter the silhouette while leaving the growth simulation and the projected disk score unchanged. Hold DNA, placement, light and camera fixed, then compare the native WebGPU foliage masks and the reference views. Check an individual shoot with the foliage hidden as well. Extra leaf area can conceal a missing branch.

The [shoot planner](../src/cambium/shoot.ts) uses the existing `shrub-sprig` and `conifer-comb` forms, seed, variant and droop. The detailed shoot has a segmented leader and four staggered arms, each with one side fork. The middle mesh keeps the tip and four arm endpoints. The far mesh uses four aggregate sprays and omits the wood. The growth scaffold and placement budget are independent of these local forks. This path also serves instanced prototypes. The shared card renderer has its own recipe.

| Scanned prototype | Detailed triangles | Middle triangles | Far triangles |
| --- | ---: | ---: | ---: |
| Shrub sprig | 272 | 32 | 8 |
| Conifer comb | 196 | 32 | 8 |
| Pine tuft | 170 | 22 | 8 |

Scanned `pine-tuft` shoots have a two-segment leader, two staggered pairs of side branches and one raised shoot. Their 22 brushes share these supports. At middle distance the nine brushes attach to the leader and include the side shoots in the image. At long range four brushes carry the silhouette. The tier sizes limit the reach of each brush because the projected needle coverage differs from the area of the rectangular mesh.

For a whole-shoot scan (`tuftPicture`), [the tuft atlas](../src/cambium/tuftAtlas.ts) combines seven smaller copies at upload time inside each original sprite rectangle, rotating the normal detail with the shoots. This uses the existing texture resolution and shader. A form using the same sheet without this treatment gets its own layer. The untextured pine, card and baked needle paths keep their existing designs.

To check a change, use a fixed seed and size for each pair and include a close view, the side, an oblique view from below and a longer view. Compare the actual twig transforms and skeleton as well as fork counts. Inspect the young stages for excess density and the oldest trees for bare lower branches.

[Mesh generation](../src/cambium/twigs.ts) locates the scan's base pixel in the folded surface and translates the blade to its bud. When compensating for lost area at distance, scale around that bud. The [attachment tests](../test/cambium-shoots.test.mjs) recover the point independently from the indexed UV triangles. Run them with `node --test test/cambium-shoots.test.mjs` from the trees package. They check unanimated geometry. Triangle counts alone do not measure fragment overdraw or frame time.

When changing prototype geometry, update both the native Cambium and instanced recipe numbers in `scansSigOf`. A pack with a previous recipe can still supply compatible grown variants, but the renderer must rebuild its mesh bank.

### Crown layers and transmitted skylight

Two optional genes control the [terminal shoot pass](../src/cambium/spread.ts). Both default to zero and range up to one. Enabling either appends two numbers to the CDNA1 payload. The new decoder accepts the previous layout. The ordinary foliage search can vary these controls. The fixed spray and competition sweeps leave them unchanged.

- `innerShootReduction` shortens shaded shoots near the trunk. Light exposure, distance from the axis and relative height protect the sunlit edge and the top.
- `shootGapResponse` steers lateral shoots into openings above and below a crowded branch. Each shoot removes its own contribution from a 3D occupancy grid, compares its current pitch with up to six alternatives, then reserves its new position. Main leaders, shoot attachments and woody topology stay fixed. Long curtains skip this pass. The later `sprayFill` pass can extend individual sprays when neighbouring foliage moves.

Both detailed and reduced twig meshes use [diffuse skylight through the leaf](../src/cambium/shootLight.ts). Lighting uses the visible face even when a mirrored scan reverses winding. The native renderer samples the existing light volume at the blade rather than the shared attachment. Diffuse transmission responds to sky visibility, surface orientation, translucency, snow and the through-light style. No new texture or light volume is needed.

A calibration run with `--render` records extra columns in `rendered.csv`. For each full silhouette, banding compares the number of occupied pixels per row averaged over short and long windows. The radii are 1.3% and 8% of crown depth, rounded to at least one pixel. The outer 9% at each end is ignored. Summed absolute deviation divided by summed broad averages describes abrupt changes with height. Natural whorls also register, so compare the same species on paired cameras. Clipped or missing side silhouettes exclude both halves of that pair.

The underside pass measures foliage separately from the main wood and background. Its median is display luma out of 255. The dark fraction counts pixels below 32. Views looking up can fill all four corners, so the measurement excludes the magenta stage by colour. The two rows per species repeat the same matched underside means. These diagnostics are independent of the search loss and the AI profile score.

### Annual branch families and shade history

Two opt-in genes change development during every simulated year, before new buds extend. Both range from zero to one. Existing CDNA1 codes decode with both at zero and keep their original length on re-encoding. Turning on either appends both values and requires the updated decoder. The species catalogue stays unchanged.

- `boughCoordination` groups the living foliage of primary, secondary and tertiary laterals. Each family samples the shared sky grid around its foliage centre. Its course combines the nearby opening, its parent's course and its own previous direction. Daughter groups spread away from their shared centre. Finer branches inherit their nearest family's signal. Steering skips hanging curtains and trees with explicit obstacles.
- `shadeResponse` tracks accumulated light deficit on second-order and finer branches. The model compares a branch's mean and best exposure with the upper tenth of the tree's foliage, with a minimum light requirement even in deep shade. Shade tolerance changes both the requirement and the time to shed. A brighter season reduces the deficit. Sustained deficits reduce a lateral's share of growth at the fork and can eventually remove a subtree. The existing low stem, planned scaffold and old bare wood protections and clearing rules still apply.

The [annual model](../src/cambium/boughs.ts) uses the simulator's existing foliage and bud estimates. Deficit is a proxy for prolonged shade, with no measured carbon budget. Annual growth can change the later sequence of buds and forks even with the same seed. This matters when interpreting a visual comparison. Check the individual seeds as well as the means.

Run a separate sweep from the workspace root with a fresh output directory.

```sh
pnpm --dir packages/trees cambium:calibrate --boughs --species "Hawthorn,Western hemlock,Blackthorn,Spruce,Oak,Stone pine" --seed 46187202 --out /tmp/cambium-annual --workers 2
```

The sweep tests the starting DNA and the nine pairs from 0, 0.5 and 1, keeping all other genes fixed. Supply `--baseline <path>` to start from a prior mapping of names to codes. Use `--all` in place of `--species` to cover all non-palms. Add `--render` for a gallery. The ordinary multi-stage search can also change both controls. The test set has twelve placements per species after fitting and selection. Inspect `checks_passed` in `summary.csv` and compare rendered trees with references before using a candidate. Geometry scores alone can reward unwanted gaps or loss of middle branches. No mode writes candidates into the catalogue.

### Comparing planned crowns at different sizes

Four optional CDNA1 values range from zero to one. Leaving all four at zero preserves the previous encoding. These controls work across species. They do not change the planned fork budget.

- `stemDrift` moves the first crotch off the root axis. Rising leaders inherit part of the displacement, then turn toward their own sectors. A specified clear stem keeps its alignment.
- `stemMaturation` lets diameter catch up with height as the leaders develop. It needs both `stemDiameterRatio` and `leaderReleaseHeight`, and like them acts on trees grown to their natural size: a size that is given takes precedence.
- `crownLobing` gives the daughters of each leader arm a shared elevation and narrower angular spread. It also varies the path through successive forks.
- `lowerBoughRetention` keeps the lowest leader arms spreading in their own layer. With `scaffoldCrownLimit` set, the effect increases as height approaches that limit.

For a comparison, hold seed, size, lens, lighting and foliage settings fixed. Render the previous DNA with both renderers before scoring a new DNA. Compare each height separately. A better mean can conceal an undersized middle crown. Reserve a second side and an oblique underside for visual checks. Sizes are inputs and AI prompt ages are descriptive.

Bare inspection uses near wood. A clothed tree at the same camera can use middle wood. For planned crowns the middle mesh retains paths to within 5% of tree height along the skeleton from each tip, even if the parent limb falls below the trunk-relative radius cutoff. Fine supports use camera-facing ribbons with a minimum width at this tier. Count their triangles separately. To check connectivity, walk each shoot attachment toward the root until a retained segment is found, then measure the distance between the two nodes. This measures CPU geometry. Inspect the rendered image as well because subpixel fading can hide a retained segment.
