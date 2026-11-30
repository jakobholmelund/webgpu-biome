# Ferns around an outcrop

Boulders on a knoll, and ferns finding the damp, sheltered ground around them, from `webgpu-rocks` and `webgpu-flora` installed as packages.

The rocks library reports what its stones do to the ground; what that means for plants is the host's to decide. [src/main.ts](./src/main.ts) shows each step:

1. **Scatter the outcrop.** `scatterRocks({ ..., sampleAt, rules })` places the stones and returns two grids beside them, `gridCell` metres a cell from the area's corner: `rockCoverGrid` (1 where solid rock covers the ground) and `haloGrid` (0..1, the moisture and shelter the stones give the ground round them).
2. **Tell the plant scatterer about it.** The host's `sampleAt` for `scatterFlora` folds the halo into the moisture, shelter and exposure it reports for a place. Each rule's `suitability` is zero on covered cells.
3. **Let each species respond.** Lady fern and hart's-tongue favour the halo; wood sorrel follows moisture; sedge prefers the open.
4. **Colour the ground.** The halo grid goes to the GPU as a small texture, and the host's ground is damper and mossier where it is high.

Turn each rule off to see which visible effect it owns. The status line counts plants standing on rock and the share of ferns in the halo (measured with the scatter's seeds as written):

| Page | Plants on rock | Ferns in the halo |
| --- | ---: | ---: |
| (default) | 0 | 30% |
| `?cover=0` | 38 | 32% |
| `?halo=0` | 0 | 2% |

Try `?angle=0.8&eye=6` to stand still and look down on the outcrop.

## Run it against the packed libraries

From the workspace root:

```bash
pnpm consumer:ferns-around-an-outcrop
```

This packs both libraries and installs them into a copy of this folder outside the workspace, type-checks, builds under `/consumer/ferns-around-an-outcrop/`, and checks that the build carries both libraries' pictures (12 rock scans and the flora atlas). To use the published packages instead, run `pnpm install` and `pnpm dev` here.
