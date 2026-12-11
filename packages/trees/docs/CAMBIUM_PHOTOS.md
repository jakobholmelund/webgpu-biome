# Checking Cambium against photographs

Five species have measured silhouettes in [the outline dataset](../test/outlines.json). Each entry links to its original photograph and gives the photographer and licence. The [gallery reference list](../lab/REFERENCE.md) also links to photographs of other trees and foliage for visual inspection. The gallery’s four-view [studio sets](../lab/references/SOURCES.md) are generated artwork. They have no weight in Cambium’s photo score.

## Measuring a crown

The photo supplies a crown radius and crown-base height relative to the tree’s height. The benchmark grows a tree with those proportions and checks the **shape between those dimensions**. It divides the tree into 24 horizontal bands from foot to tip and measures the widest extent on each side of the trunk. In each band it compares the average of those two extents to the photographed half-width. The reported error is the mean absolute difference divided by the widest photographed half-width. Lower is better.

The CPU check projects the branches and foliage clumps from eight directions and repeats the measurement on eight fixed seeds. To reproduce the geometry figures from the repository root, run the following command.

```sh
pnpm --dir packages/trees cambium:loop measure
```

The WebGPU check measures the visible leaves and branches at 60 metres. For the measurement alone, it draws a second frame with the ground and sky hidden. This excludes ground shadows and gaps outside the crown. An empty, clipped, or too-small specimen receives no score. The normal gallery image remains available for inspection.

Run the headless, muted gallery server in one terminal. The commands in the other terminal evaluate the five photographed species and save the measurements. A cell width of 320 and seed 7 reproduce the fairway comparison below. Stop this server when finished.

```sh
pnpm --dir packages/trees cambium:loop serve --cell 320
```

```sh
pnpm --dir packages/trees cambium:loop eval --seed 7 --json /tmp/cambium-photo.json
pnpm --dir packages/trees cambium:loop stop
```

Use `--species "Spruce"` to inspect one species. Optional `--with-classic` and `--with-studio` add visual comparisons. Bare trees and species without a corresponding trace remain unscored. The WebGPU tuner compares the mean error at seeds 7, 13 and 29 before accepting a candidate. A single photograph of an open-grown specimen gives limited evidence about its species. Check the render for gaps, foliage grouping and colour as well as the outline. Confirm a proposed change on additional seeds before editing a preset.

## December 2026 comparison

These are fairway render errors with leaf and bark scans enabled. The before column is commit `b3a578c`. Each percentage uses the widest half-width of that particular traced tree as its denominator.

| Species | Before | After |
| --- | ---: | ---: |
| Oak | 18.13% | 13.98% |
| Aleppo pine | 13.80% | 13.64% |
| Scots pine | 10.87% | 10.20% |
| Spruce | 9.64% | 9.64% |
| Stone pine | 18.84% | 18.17% |

Oak and Scots pine changed growth parameters. On the eight-seed CPU check their errors fell from 15.01% to 14.62% and 14.24% to 12.75%, respectively. Stone and Aleppo pine kept their growth parameters and gained foliage coverage at distance. Spruce kept both its growth parameters and its existing needle sprays. Its first candidate scored better in the CPU geometry check, but the fairway silhouette error rose from 9.64% to 12.19%. Additional rendered seeds also favoured keeping the existing spruce.
