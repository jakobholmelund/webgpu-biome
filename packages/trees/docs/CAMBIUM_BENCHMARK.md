# Cambium visual benchmark

Run from packages/trees with the workspace dependencies, Node 22.20 or later and local WebGPU Chrome. The gallery runs headless and muted. No image generation service, account or external upload is involved. The benchmark uses the local catalogue and owner-supplied AI references.

    pnpm cambium:benchmark --out /tmp/cambium-study --seed 61823047 --count 6
    pnpm cambium:benchmark --out /tmp/cambium-study --rescore
    pnpm cambium:benchmark --out /tmp/trial --species "Oak,Stone pine" --dna /tmp/candidate.json

Choose a new output directory for capture. A DNA file is a JSON object mapping catalogue names to CDNA1 strings. Omitted names use the catalogue. Capture and measurement can be separated with --capture-only and --rescore. Rescoring checks raw RGBA hashes and reuses recorded geometry and history. Keep the frames folder for that. To share an offline viewer, keep index.html, images, masks, growth, the JSON files and both CSVs together. Open index.html directly. Each annual drawing is a local script loaded on demand.

## Experimental design

The default six species are oak, stone pine, hawthorn, western hemlock, blackthorn and spruce. Each species uses the same placement sequence for paired experiments. The seed generator sets aside four training and eight selection placements before taking test placements. It excludes collisions on actual growth variants. Capture verifies the variant against the renderer. The first placement gets a separate rebuild whose scores are excluded from the distribution. Change the master seed before evaluating changes prompted by these results. Keep all derivatives and views of any one source tree together when splitting references.

The side camera is level, at half the catalogue height, five heights away. Wood and foliage use the identical side camera. The second horizontal view is perpendicular. The underside and 60 m views use gallery cameras. The bare underside is a separate oblique inspection view. Every camera, draw tier, DNA string and actual variant is in capture.json. Comparisons use the side, bare side and leafy underside. The alternate azimuth supplies a separate outline check. The 60 m shot, foliage-only and bare underside images are diagnostics. AI camera poses are approximate.

Generated masks use a second lossless render against magenta without scenery. The projected ground contact removes below-ground wood. AI masks use colour segmentation and a reviewed lower boundary per image. Updating a reference requires reviewing its mask and landmarks in tools/benchmark/references.mjs. Unknown side references, missing views, large landmark errors, clipped profiles and trees below 96 pixels tall get no corresponding similarity. Underside views use the entire frame. An isolated mask cannot recover occluded branches.

## Independent measurements

Masks are area resampled to 160 pixels of tree height with equal scale on both axes. Each feature contributes its absolute discrepancy divided by its fixed scale. Arrays use mean absolute error. Similarity is 100 times two raised to the negative mean of the scaled discrepancies in one category. The scales are in study.json and tools/benchmark/profile.mjs. A one-unit discrepancy in every term gives 50. These are engineering choices. They have no calibration to perceived realism. Compare a change on paired seeds within a category. Inspect the raw features and per-seed terms before trusting a gain. Never optimize a combined total.

- Outline compares half-width over height, 20 widths, clear base and fullness at the shoulder and tip. The shoulder spans 15–35% of height down from the tip. Clear base ends where row span last reaches a quarter of peak width.
- Branching compares bare widths, row crossings, the 90th percentile of wood runs in the 30–85% depth band and lower reach. A run can contain overlapping branches. The simulator supplies independent, ungraded measurements of substantial forks, branch heights, daughter radius ratios, bend and Strahler order. The fork threshold includes a 1.5 m minimum reach, so small shrubs can legitimately return zero. The conifers here have no reviewed bare targets.
- Foliage compares projected foreground mass across ten bands, 90th percentile uninterrupted run length, local contrast at four pixels and row deviation from a moving average. Long continuous crowns can dominate the run length term. These are proxies for grouping and include wood.
- Open space measures unoccupied crown area, openings at least 5% of height wide and the sky fraction from underneath. A two-sided envelope bridges gaps between branches.
- Lighting compares interior sRGB luma percentiles and P90 minus P10. Luma reflects exposure and pigment as well as illumination. It cannot identify physical transmission.

All results shows observed seed ranges, the nearest eligible reference by outline, mask intersection over union and repeat drift. Threshold stress changes segmentation cutoffs by eight levels in either direction for each source separately. It does not measure the uncertainty of having a single AI example, unknown lens, site, lighting or age. Reserve real individuals with documented scale as an external evaluation set.

## Annual history and reference briefs

The optional onGrowthYear observer copies the live simulation state after each annual step, before final wood shaping, pruning and size fitting. Each record follows one seed through a single uninterrupted simulation. Positions in the drawing are in millimetres. Growth CSV dimensions are metres, with side span measured along the simulation X axis. Section equivalent is the diameter with the combined cross-sectional area of upward segments through 1.3 m. That can include limbs and multiple stems. It is unsuitable as a direct substitute for field DBH. A node added and lost between observations is absent from both sets.

The catalogue derives its number of annual steps from target size and DNA. These are simulation units. The existing four-stage AI lineups have no verified calendar ages and receive no year score. Neither the individual growth trajectory nor the measured plantation example assigns dates to them.

Use Reference brief to request species, age basis, site, total height, crown diameter, stem diameter and camera view. Save the JSON beside the generated image. Record model, revision, prompt, source identity, conditions, dimensions and permissions before adding a candidate. A transparent side image can be checked locally using the bounds at alpha 128. Inspect for halos, missing twigs, shadows, altered junctions and implausible proportions. One isolated picture supports a width-to-height ratio. Absolute dimensions need independent scale evidence. Keep requested age separate from observed age.

The optional stone pine example uses weighted plantation means in [Loewe Muñoz et al., Table 3](https://iforest.sisef.org/pdf/?id=ifor1984-009). The authors measured trees 19 years after planting two-year-old seedlings. This context differs from an open-grown park tree. The example is excluded from all scores. The [USDA Urban Tree Database](https://research.fs.usda.gov/treesearch/52933) is another starting point for matching size to age where the species and site are represented.

### Measuring branch curvature

The structure report includes six 3D turn angles in degrees. The primary and daughter columns each have short, medium and long measurements. For a tree of height H the sample spacings are H/45, 2H/45 and 4H/45. At 18 m these are 0.4, 0.8 and 1.6 m. Each live path follows the thickest child. Other children start daughter paths, while paths starting at the stem count as primaries. Paths begin at diameters of at least H/200 and stop below H/300. Each measurement averages the angles between consecutive chords at the chosen spacing. A missing value means there were no eligible turns.

Compare the three scales together across matched seeds. High short-angle values with low long-angle values can indicate tight zigzags along otherwise smooth limbs. An AI silhouette cannot supply a 3D angle target. Choose an independent structural comparison for fitting and check the rendered branches against the images separately.

Planned trees can opt into the four CDNA1 controls `branchBend`, `bendScale`, `bendInheritance` and `fineBend`. They control broad changes of heading, their spacing, how much of the incoming turn persists at a fork, and shorter changes of heading. The rule acts before annual growth, fades in between one and one and a half times the leader release height and leaves the trunk fixed. Without a release height the full response is available. Both bend strengths default to zero. Older codes retain their original length when re-encoded. A genome with the new tail needs a matching decoder.

### Successive forks and late girth

Four optional CDNA1 values in [0, 1] control the next level of structure. Zero preserves the previous behaviour. Keep the same scaffold settings and seed on both sides of a comparison.

- `leaderSuccession` distributes the leaders along a rising axis when `scaffoldLeaderRise` is enabled. Each split leaves a lateral and a continuing axis. The first division of the clear stem is outside the branch budget. Each later attachment consumes one planned fork. Remaining forks follow the daughters into their own crown sectors.
- `forkAsymmetry` biases the distribution of those forks and the daughters' radii. It also varies the distance to the next split. Check both the radius ratio and the height of subsequent junctions.
- `junctionResponse` shifts bending toward irregular runs and turns at forks. It uses the incoming direction, the competing branch and the existing bend strengths. Compare the bare underside as well as the side silhouette.
- `lateGirth` increases the diameter of the lower stem after leader release, with less growth higher in the branch hierarchy. It requires a positive `leaderReleaseHeight` and `stemDiameterRatio`. Natural size and host-specified feet retain their existing sizing.

A positive release height keeps these changes out of the youngest stages through that height. A fractional shift in a branch angle can change which shoots survive. Compare fork counts on the scaffold and inspect the resulting live wood separately. A projected branch crossing alone cannot establish a fork.

### Secondary branching and taper

The two optional controls after the succession genes are zero by default and range from 0 to 1. They share the bend controls' transition after leader release.

- `secondaryBranching` strengthens side growth on a planned scaffold with `scaffoldSideBranching` enabled. It carries part of the distance since the last lateral across a fork, samples candidate gaps above retained limbs and checks clearance near the middle of the proposed route. Long laterals can split twice. Where bend response is enabled, substantial side branches influence the direction of the supporting axis.
- `axisTaper` reduces the radius near the ends of branches according to the remaining path length to the farthest supported tip. This applies to the planned wood before annual growth and preserves the stem and first collars.

Hold the leader, girth and structural fork settings fixed for comparisons. Measure coverage on each flank away from the stem and count living side axes separately. A larger projected area can also come from thicker wood or a camera change. Check views from underneath for clustered takeoffs and crossings. The clearance estimate samples points and does not guarantee collision-free geometry.

### Regional branching in bare side views

The benchmark stores a diagnostic in `study.json` under `ref.wood.regions` and each row's `views.wood.regions`. Rerun with `--rescore` to analyse existing captures. The diagnostic leaves the overall grade unchanged.

Each band contains 15 cells in row-major order, starting at the upper left. The window covers the top 78% of the tree and extends 80% of tree height to each side of the lower trunk. The automatic anchor uses the widest run around 92.5% down the image of the tree. Check the anchor on leaning or multi-stem specimens. A missing anchor, clipped tree, height under 120 pixels or width above four tree heights yields no map.

Masks are normalized to 600 pixels tall. The three bands include the entire centreline, then the parts whose original mask contains a disk of radius one or three pixels around the line. These are nested estimates of apparent diameter. An overlap can look like thick wood.

- `pixels` counts centreline pixels.
- `boxes` counts occupied boxes at a side length of 5.625 normalized pixels, averaged across 16 grid offsets.
- `slope` estimates local box-count dimension across seven sizes from 3.75 to 30 pixels. It is null below 25 centreline pixels. Use it alongside box count since two thinly populated cells can have very different extents at the same slope.

The simulation never consumes the images or these cells. On a planned scaffold the combination of leader maturity, `growthMemory`, `secondaryBranching`, `shootGapResponse` and `terminalFan` controls how often eligible buds compete for a finishing slot. Competition favours open neighbourhoods at two spatial scales, light-seeking growth high in the crown and renewal near the base of lower limbs. Check both side and underside views at the same node allowance.
