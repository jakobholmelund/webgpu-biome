# Reference pictures (AI-generated)

The pictures in this folder are **AI-generated**, not photographs. The owner
dedicates them to the public domain under CC0 1.0 Universal
(https://creativecommons.org/publicdomain/zero/1.0/). The owner made them on 2026-11-25 (the oak's under and foot pictures and the Scots pine's the same evening) with Nano Banana in the Antigravity
app, and regenerated selected sets on 2026-12-02 with OpenAI ImageGen 2 (`gpt-image-1.5`), to set the realistic look's trees against, species by species, in the
gallery's reference row. They are for the lab and the gallery only: they are
not in the package (`package.json` `files` lists `src`, `assets`, the README
and the licence, and nothing here).

The subalpine fir's tee picture was generated again on 2026-12-23 (`gpt-image-2.5-sunburst`, through the owner's
ElevenLabs account, at his request): the first was too broad at the foot and too much a spruce. The new one is a
straight, dense spire clothed to the ground, written to the forestry descriptions of the species and not checked
against a photograph. It is a different tree from the set's other four pictures (60 m, under, foot and the ages
lineup), which are the first tree's still. Its landmarks in `tools/benchmark/references.mjs` and its row in
`tools/calibration/photo-targets.json` were measured from it: the outline row by row against the sky and the lit
grass, the crown's peak, roundness and porosity with `extractReferenceProfile` on this picture alone.

The owner checked every set against what the real species looks like; the
stone pine's also against real photographs. Where a picture contradicts
`docs/MORPHOLOGY.md`'s sources, the sources win (the notes in the gallery's
row and in the commit messages say where).

Each species has four views of one tree, in the same framing and light, a
clear morning with a low sun from the left, on a golf course:

| View | File | What it is |
| --- | --- | --- |
| tee | `<set>-tee.avif` | from 25 m at standing eye height, the whole tree, landscape |
| 60m | `<set>-60m.avif` | from 60 m at standing eye height, the tree small with the fairway round it, landscape |
| under | `<set>-under.avif` | standing under the crown beside the trunk, looking straight up, portrait |
| foot | `<set>-foot.avif` | the lower 2 m of the trunk and its root flare from 3 m, portrait |

Optional winter leafless sets use `<set>-bare-tee.avif`, `-bare-60m.avif`, and `-bare-under.avif`. Life-stage lineups (sapling, young, mid-age, and mature side-by-side in 16:9) use `<set>-ages-ages.avif` (in leaf) and `<set>-ages-bare-ages.avif` (winter leafless).

`manifest.json` lists each picture, the library species it stands for and its
size. `tools/references/build.mjs <raw folder>` makes them from the owner's
originals (kept outside the repository, in the ignored
`tools/ai-references/raw/`): each resized in linear light to 1024 pixels on
its long side, sharpened a little, written as AVIF (avifenc, quality 58,
4:2:0).

## The prompt

> For each of the tree species below, generate 4 separate images, one at a
> time, of the same mature, open-grown tree of that species standing alone on
> a golf course, photographed realistically on a clear morning with soft low
> sun from the left, natural colours, no people, no text. View 1: from 25
> metres away at standing eye height, the whole tree in frame, landscape.
> View 2: from 60 metres away at standing eye height, the whole tree small in
> frame with the fairway around it, landscape. View 3: standing under the
> crown next to the trunk, looking straight up into the branches and foliage,
> portrait. View 4: the lower 2 metres of the trunk and its root flare from 3
> metres away, portrait.

Each species was given a qualifier, for example "Torrey pine (*Pinus
torreyana*), as it grows on the California coast", "Monterey cypress, an old
coastal tree with flat-topped wind-shaped foliage", "Mexican fan palm, a tall
skinned palm as kept on golf courses", "Canary Island date palm, with its leaf
bases trimmed into a pineapple shape".

## The sets

| Set | Species | Notes |
| --- | --- | --- |
| stone-pine | Stone pine (*Pinus pinea*) | the first set, as WebP; its tee and 60 m pictures were named the other way round, and the build swaps them |
| stone-pine-2 | Stone pine | a second tree; its foot and under pictures are much like the first set's |
| torrey-pine | Torrey pine (*Pinus torreyana*) | as it grows on the California coast |
| monterey-cypress | Monterey cypress (*Hesperocyparis macrocarpa*) | an old coastal tree with flat-topped wind-shaped foliage |
| eucalyptus | Eucalyptus | |
| coast-live-oak | Coast live oak (*Quercus agrifolia*) | its under picture looks up from a few metres off, not straight up |
| california-sycamore | California sycamore (*Platanus racemosa*) | |
| california-sycamore-bare | California sycamore (*Platanus racemosa*) | winter, leafless |
| california-sycamore-ages | California sycamore (*Platanus racemosa*) | sapling to mature lineup |
| california-sycamore-ages-bare | California sycamore (*Platanus racemosa*) | winter, leafless sapling to mature lineup |
| mexican-fan-palm | Mexican fan palm (*Washingtonia robusta*) | a tall skinned palm as kept on golf courses |
| canary-date-palm | Canary date palm (*Phoenix canariensis*) | its leaf bases trimmed into a pineapple shape |
| silver-birch | Silver birch (*Betula pendula*) | |
| silver-birch-bare | Silver birch (*Betula pendula*) | winter, leafless |
| silver-birch-ages | Silver birch (*Betula pendula*) | sapling to mature lineup |
| silver-birch-ages-bare | Silver birch (*Betula pendula*) | winter, leafless sapling to mature lineup |
| beech | Beech (*Fagus sylvatica*) | |
| beech-bare | Beech (*Fagus sylvatica*) | winter, leafless |
| beech-ages | Beech (*Fagus sylvatica*) | sapling to mature lineup |
| beech-ages-bare | Beech (*Fagus sylvatica*) | winter, leafless sapling to mature lineup |
| oak | Oak (*Quercus robur*) | a large open-grown parkland oak |
| oak-bare | Oak (*Quercus robur*) | winter, leafless |
| oak-ages | Oak (*Quercus robur*) | sapling to mature lineup |
| oak-ages-bare | Oak (*Quercus robur*) | winter, leafless sapling to mature lineup |
| scots-pine | Scots pine (*Pinus sylvestris*) | a mature tree with a long orange upper stem and a flat-topped crown |
| ash | Ash (*Fraxinus excelsior*) | |
| ash-bare | Ash (*Fraxinus excelsior*) | winter, leafless |
| ash-ages | Ash (*Fraxinus excelsior*) | sapling to mature lineup |
| ash-ages-bare | Ash (*Fraxinus excelsior*) | winter, leafless sapling to mature lineup |
| sycamore-maple | Sycamore maple (*Acer pseudoplatanus*) | regenerated 2026-12-02 via OpenAI ImageGen 2 |
| sycamore-maple-bare | Sycamore maple (*Acer pseudoplatanus*) | winter, leafless (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| sycamore-maple-ages | Sycamore maple (*Acer pseudoplatanus*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| sycamore-maple-ages-bare | Sycamore maple (*Acer pseudoplatanus*) | winter, leafless sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| white-willow | White willow (*Salix alba*) | |
| white-willow-bare | White willow (*Salix alba*) | winter, leafless |
| white-willow-ages | White willow (*Salix alba*) | sapling to mature lineup |
| white-willow-ages-bare | White willow (*Salix alba*) | winter, leafless sapling to mature lineup |
| larch | European larch (*Larix decidua*) | |
| larch-bare | European larch (*Larix decidua*) | winter, leafless |
| larch-ages | European larch (*Larix decidua*) | sapling to mature lineup |
| larch-ages-bare | European larch (*Larix decidua*) | winter, leafless sapling to mature lineup |
| lime | Small-leaved lime (*Tilia cordata*) | under and foot views only; tee and 60 m rejected as too round |
| lime-bare | Small-leaved lime (*Tilia cordata*) | winter, leafless |
| lime-ages | Small-leaved lime (*Tilia cordata*) | sapling to mature lineup |
| lime-ages-bare | Small-leaved lime (*Tilia cordata*) | winter, leafless sapling to mature lineup |
| red-alder | Red alder (*Alnus rubra*) | 60 m view only so far (generated 2026-11-25 via `agy`) |
| red-alder-bare | Red alder (*Alnus rubra*) | winter, leafless |
| red-alder-ages | Red alder (*Alnus rubra*) | sapling to mature lineup |
| red-alder-ages-bare | Red alder (*Alnus rubra*) | winter, leafless sapling to mature lineup |
| plane | Plane (*Platanus × hispanica*) | |
| plane-bare | Plane (*Platanus × hispanica*) | winter, leafless |
| plane-ages | Plane (*Platanus × hispanica*) | sapling to mature lineup |
| plane-ages-bare | Plane (*Platanus × hispanica*) | winter, leafless sapling to mature lineup |
| red-oak | Red oak (*Quercus rubra*) | |
| red-oak-bare | Red oak (*Quercus rubra*) | winter, leafless |
| red-oak-ages | Red oak (*Quercus rubra*) | sapling to mature lineup |
| red-oak-ages-bare | Red oak (*Quercus rubra*) | winter, leafless sapling to mature lineup |
| sugar-maple | Sugar maple (*Acer saccharum*) | |
| sugar-maple-bare | Sugar maple (*Acer saccharum*) | winter, leafless |
| sugar-maple-ages | Sugar maple (*Acer saccharum*) | sapling to mature lineup |
| sugar-maple-ages-bare | Sugar maple (*Acer saccharum*) | winter, leafless sapling to mature lineup |
| norway-maple | Norway maple (*Acer platanoides*) | |
| norway-maple-bare | Norway maple (*Acer platanoides*) | winter, leafless |
| norway-maple-ages | Norway maple (*Acer platanoides*) | sapling to mature lineup |
| norway-maple-ages-bare | Norway maple (*Acer platanoides*) | winter, leafless sapling to mature lineup |
| hornbeam | Hornbeam (*Carpinus betulus*) | |
| hornbeam-bare | Hornbeam (*Carpinus betulus*) | winter, leafless |
| hornbeam-ages | Hornbeam (*Carpinus betulus*) | sapling to mature lineup |
| hornbeam-ages-bare | Hornbeam (*Carpinus betulus*) | winter, leafless sapling to mature lineup |
| aspen | Aspen (*Populus tremula*) | generated 2026-11-27 via `agy` |
| aspen-bare | Aspen (*Populus tremula*) | winter, leafless (generated 2026-11-27 via `agy`) |
| aspen-ages | Aspen (*Populus tremula*) | sapling to mature lineup (generated 2026-11-27 via `agy`) |
| aspen-ages-bare | Aspen (*Populus tremula*) | winter, leafless sapling to mature lineup (generated 2026-11-27 via `agy`) |
| stone-pine-ages | Stone pine (*Pinus pinea*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| scots-pine-ages | Scots pine (*Pinus sylvestris*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| torrey-pine-ages | Torrey pine (*Pinus torreyana*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| monterey-cypress-ages | Monterey cypress (*Hesperocyparis macrocarpa*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| eucalyptus-ages | Eucalyptus (*Eucalyptus globulus*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| coast-live-oak-ages | Coast live oak (*Quercus agrifolia*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| canary-date-palm-ages | Canary date palm (*Phoenix canariensis*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| mexican-fan-palm-ages | Mexican fan palm (*Washingtonia robusta*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| black-alder | Black alder (*Alnus glutinosa*) | generated 2026-11-28 via `agy` |
| black-alder-bare | Black alder (*Alnus glutinosa*) | winter, leafless (generated 2026-11-28 via `agy`) |
| black-alder-ages | Black alder (*Alnus glutinosa*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| black-alder-ages-bare | Black alder (*Alnus glutinosa*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| weeping-willow | Weeping willow (*Salix × sepulcralis*) | generated 2026-11-28 via `agy` |
| weeping-willow-bare | Weeping willow (*Salix × sepulcralis*) | winter, leafless (generated 2026-11-28 via `agy`) |
| weeping-willow-ages | Weeping willow (*Salix × sepulcralis*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| weeping-willow-ages-bare | Weeping willow (*Salix × sepulcralis*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| lombardy-poplar | Lombardy poplar (*Populus nigra* 'Italica') | generated 2026-11-28 via `agy` |
| lombardy-poplar-bare | Lombardy poplar (*Populus nigra* 'Italica') | winter, leafless (generated 2026-11-28 via `agy`) |
| lombardy-poplar-ages | Lombardy poplar (*Populus nigra* 'Italica') | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| lombardy-poplar-ages-bare | Lombardy poplar (*Populus nigra* 'Italica') | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| hawthorn | Hawthorn (*Crataegus monogyna*) | generated 2026-11-28 via `agy` |
| hawthorn-bare | Hawthorn (*Crataegus monogyna*) | winter, leafless (generated 2026-11-28 via `agy`) |
| hawthorn-ages | Hawthorn (*Crataegus monogyna*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| hawthorn-ages-bare | Hawthorn (*Crataegus monogyna*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| blackthorn | Blackthorn (*Prunus spinosa*) | generated 2026-11-28 via `agy` |
| blackthorn-bare | Blackthorn (*Prunus spinosa*) | winter, leafless (generated 2026-11-28 via `agy`) |
| blackthorn-ages | Blackthorn (*Prunus spinosa*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| blackthorn-ages-bare | Blackthorn (*Prunus spinosa*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| elder | Elder (*Sambucus nigra*) | generated 2026-11-28 via `agy` |
| elder-bare | Elder (*Sambucus nigra*) | winter, leafless (generated 2026-11-28 via `agy`) |
| elder-ages | Elder (*Sambucus nigra*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| elder-ages-bare | Elder (*Sambucus nigra*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| sea-buckthorn-ages | Sea buckthorn (*Hippophae rhamnoides*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| sea-buckthorn-ages-bare | Sea buckthorn (*Hippophae rhamnoides*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| scotch-broom-ages-bare | Scotch broom (*Cytisus scoparius*) | winter, leafless sapling to mature lineup (generated 2026-11-28 via `agy`) |
| sea-buckthorn | Sea buckthorn (*Hippophae rhamnoides*) | generated 2026-11-28 via `agy` |
| sea-buckthorn-bare | Sea buckthorn (*Hippophae rhamnoides*) | winter, leafless (generated 2026-11-28 via `agy`) |
| scotch-broom | Scotch broom (*Cytisus scoparius*) | generated 2026-11-28 via `agy` |
| scotch-broom-bare | Scotch broom (*Cytisus scoparius*) | winter, leafless (generated 2026-11-28 via `agy`) |
| scotch-broom-ages | Scotch broom (*Cytisus scoparius*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| spruce | Spruce (*Picea abies*) | generated 2026-11-28 via `agy` |
| spruce-ages | Spruce (*Picea abies*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| sitka-spruce | Sitka spruce (*Picea sitchensis*) | generated 2026-11-28 via `agy` |
| sitka-spruce-ages | Sitka spruce (*Picea sitchensis*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| white-spruce | White spruce (*Picea glauca*) | generated 2026-11-28 via `agy` |
| white-spruce-ages | White spruce (*Picea glauca*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| douglas-fir | Douglas fir (*Pseudotsuga menziesii*) | generated 2026-11-28 via `agy` |
| douglas-fir-ages | Douglas fir (*Pseudotsuga menziesii*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| western-red-cedar | Western red cedar (*Thuja plicata*) | generated 2026-11-28 via `agy` |
| western-red-cedar-ages | Western red cedar (*Thuja plicata*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| western-hemlock | Western hemlock (*Tsuga heterophylla*) | generated 2026-11-28 via `agy` |
| western-hemlock-ages | Western hemlock (*Tsuga heterophylla*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| corsican-pine | Corsican pine (*Pinus nigra*) | generated 2026-11-28 via `agy` |
| corsican-pine-ages | Corsican pine (*Pinus nigra*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| aleppo-pine | Aleppo pine (*Pinus halepensis*) | generated 2026-11-28 via `agy` |
| aleppo-pine-ages | Aleppo pine (*Pinus halepensis*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| eastern-white-pine | Eastern white pine (*Pinus strobus*) | mature 4 views: tee, 60m, under, foot (generated 2026-11-28 via `agy`) |
| eastern-white-pine-ages | Eastern white pine (*Pinus strobus*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| california-fan-palm | California fan palm (*Washingtonia filifera*) | mature 4 views: tee, 60m, under, foot (generated 2026-11-28 via `agy`) |
| california-fan-palm-ages | California fan palm (*Washingtonia filifera*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| queen-palm | Queen palm (*Syagrus romanzoffiana*) | mature 4 views: tee, 60m, under, foot (generated 2026-11-28 via `agy`) |
| queen-palm-ages | Queen palm (*Syagrus romanzoffiana*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| gorse | Gorse (*Ulex europaeus*) | mature 4 views: tee, 60m, under, foot (generated 2026-11-28 via `agy`) |
| gorse-ages | Gorse (*Ulex europaeus*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| shrub-ages | Shrub (*Evergreen*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| monterey-pine | Monterey pine (*Pinus radiata*) | mature 4 views: tee, 60m, under, foot (generated 2026-11-28 via `agy`) |
| monterey-pine-ages | Monterey pine (*Pinus radiata*) | sapling to mature lineup (generated 2026-11-28 via `agy`) |
| rowan | Rowan (*Sorbus aucuparia*) | regenerated 2026-12-02 via OpenAI ImageGen 2 |
| rowan-bare | Rowan (*Sorbus aucuparia*) | winter, leafless (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| rowan-ages | Rowan (*Sorbus aucuparia*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| rowan-ages-bare | Rowan (*Sorbus aucuparia*) | winter, leafless sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| sweet-chestnut | Sweet chestnut (*Castanea sativa*) | regenerated 2026-12-02 via OpenAI ImageGen 2 |
| sweet-chestnut-bare | Sweet chestnut (*Castanea sativa*) | winter, leafless (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| sweet-chestnut-ages | Sweet chestnut (*Castanea sativa*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| sweet-chestnut-ages-bare | Sweet chestnut (*Castanea sativa*) | winter, leafless sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| black-poplar | Black poplar (*Populus nigra*) | regenerated 2026-12-02 via OpenAI ImageGen 2 |
| black-poplar-bare | Black poplar (*Populus nigra*) | winter, leafless (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| black-poplar-ages | Black poplar (*Populus nigra*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| black-poplar-ages-bare | Black poplar (*Populus nigra*) | winter, leafless sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| crack-willow | Crack willow (*Salix fragilis*) | regenerated 2026-12-02 via OpenAI ImageGen 2 |
| crack-willow-bare | Crack willow (*Salix fragilis*) | winter, leafless (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| crack-willow-ages | Crack willow (*Salix fragilis*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| crack-willow-ages-bare | Crack willow (*Salix fragilis*) | winter, leafless sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| holm-oak | Holm oak (*Quercus ilex*) | evergreen 4 views: tee, 60m, under, foot (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| holm-oak-ages | Holm oak (*Quercus ilex*) | sapling to mature lineup (regenerated 2026-12-02 via OpenAI ImageGen 2) |
| subalpine-fir | Subalpine fir (*Abies lasiocarpa*) | evergreen 4 views: tee, 60m, under, foot (generated 2026-11-29 via `agy`) |
| subalpine-fir-ages | Subalpine fir (*Abies lasiocarpa*) | sapling to mature lineup (generated 2026-11-29 via `agy`) |
| bigleaf-maple | Bigleaf maple (*Acer macrophyllum*) | made 2026-12-25 with Nano Banana 3 in Antigravity |
| bigleaf-maple-bare | Bigleaf maple (*Acer macrophyllum*) | winter, leafless |
| bigleaf-maple-ages | Bigleaf maple (*Acer macrophyllum*) | sapling to mature lineup |
| bigleaf-maple-ages-bare | Bigleaf maple (*Acer macrophyllum*) | winter, leafless sapling to mature lineup |
| pacific-madrone | Pacific madrone (*Arbutus menziesii*) | made 2026-12-25 with Nano Banana 3 in Antigravity |
| pacific-madrone-ages | Pacific madrone (*Arbutus menziesii*) | sapling to mature lineup |
| grey-willow | Grey willow (*Salix cinerea*) | tee only, made 2026-12-27 with Nano Banana 3 via `agy` |
| grey-willow-bare | Grey willow (*Salix cinerea*) | winter, leafless; tee only, made 2026-12-27 with Nano Banana 3 via `agy` |
| leyland-cypress | Leyland cypress (*× Cuprocyparis leylandii*) | tee and foot (its lower three metres), made 2026-12-27 with Nano Banana 3 via `agy` |
