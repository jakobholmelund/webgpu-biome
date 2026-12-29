# The southern magnolia's flowers: what was measured

How much the flowers cost, how large they are far off, and what they were compared with. [DRAWING.md](DRAWING.md#season-weather-and-flowers) says how they behave. The sources of the flower's own measurements are at the top of `src/flowers/description.ts`.

Everything here was measured on 28 December 2026 at commit `74700f5`, on an Apple M3 Max. No slower graphics card has been tried.

## Measuring again

Run these in `packages/trees`.

| Command | What it measures |
| --- | --- |
| `node tools/flowers/cost.mjs` | What the flowers add to a frame |
| `node tools/flowers/steps.mjs` | The slow frame each time more flowers open |
| `node tools/flowers/share.mjs` | The share of the crown that is flower, near and far |
| `python3 tools/flowers/photo-share.py <photo>` | The same share in a photograph |

The options are at the top of each script. Run `share.mjs` after a change to `farFlower`, to the far cards or to the impostor, as some of its numbers are fitted.

## What a frame costs

Extra milliseconds of GPU time (render and compute passes) with the flowers, against the same trees without. Each figure is the median of a run of 500 to 1,200 rounds, at 1920 x 1080 and at twice that each way. The GPU was kept busy.

| View | Own twigs | `shared` | `instanced` |
| --- | --- | --- | --- |
| One flower half a metre off | 0.01 to 0.04 | 0.09 | 0.03 |
| A 7 m tree, 3 m off | 0.05 to 0.06 | 0.03 to 0.06 | 0.01 to 0.04 |
| 18 trees, 22 to 50 m off | 0.07 to 0.15 | 0.02 to 0.09 | 0.06 to 0.07 |
| 240 trees, 40 to 260 m off | 0.08 to 0.16 | 0.10 to 0.11 | 0.13 to 0.15 |

- **Noise.** A second copy without flowers mostly came within 0.05 ms of the first, at worst 0.15 ms.
- **At the screen's own pace**, one frame to a refresh, the GPU runs slower and the flowers added 0.05 to 0.21 ms.
- **Not resolved:** 240 trees with their own twigs at the screen's pace. Three runs gave 0.24, 0.00 and -0.14 ms, and the copy without flowers was up to 0.11 ms off as well. It is probably small.
- **Main thread:** 0.12 ms at most.
- **Out of flower, or with no magnolias in the scene**, no difference from the library before the flowers (`c2c4637`) could be measured.

### When more flowers open

The bloom moves on in steps of a few days. Each step works out the flowers of every grown shape again, in one slow frame. For 39 trees:

| | Slowest frame at a step | The first step, which also builds the shaders |
| --- | --- | --- |
| 5 shapes, own twigs | 40 to 55 ms | 47 to 133 ms |
| 13 shapes, own twigs | 96 to 105 ms | 104 to 106 ms |
| 13 shapes, `shared` | 25 to 35 ms | 29 to 61 ms |

Without flowers the slowest frame was mostly 5 to 15 ms. A scene that keeps its day pays this once.

## How much of the crown is flower

At 40 m a flower has its true size. Further off its size follows the crown, so that this share stays level. Four trees to a size (seeds 3, 5, 8 and 13), each from eight sides:

| | 40 m | 80 m | 150 m | Impostor, against 40 m |
| --- | --- | --- | --- | --- |
| Own twigs, 7 m tall | 0.84 % | 0.80 % | 0.84 % | x1.02 |
| Own twigs, 12 m | 0.68 % | 0.66 % | 0.70 % | x0.90 |
| Own twigs, 20 m | 0.51 % | 0.55 % | 0.56 % | x0.98 |
| `shared`, 7 m | 0.45 % | 0.46 % | 0.47 % | x0.84 |
| `shared`, 12 m | 0.78 % | 0.82 % | 0.74 % | x1.02 |
| `shared`, 20 m | 0.52 % | 0.57 % | 0.50 % | x1.06 |
| `instanced`, 7 m | 0.64 % | 0.66 % | 0.67 % | x1.01 |
| `instanced`, 12 m | 0.95 % | 1.00 % | 0.91 % | x1.06 |
| `instanced`, 20 m | 0.62 % | 0.67 % | 0.60 % | x0.98 |

One tree alone can be 15 % or more off its size's mean, so compare the same seeds.

In H. Zell's photograph of a whole tree, 0.57 % of the crown is flower. That is one tree on one day, not a target.

## Known faults

- Tall trees drawn with cards bear too few flowers, as they have too few shoots that can carry one: 122 of 214 on a 20 m tree.
- Some flowers of tall `instanced` trees seem to float. On a 20 m tree 40 m off, 71 of the 936 counted from eight sides stood over 20 cm from any leaf or wood (`share.mjs --hang`).
- The impostors of 28 m trees drawn with cards show about 0.7 of the flowers they should, and `instanced` trees under 7 m are not fitted.
- The bare stem under a flower shows from close by, and the flowers cast no shadow.

## Photographs

All are on Wikimedia Commons, and none is in the repository.

| Photograph | By | Licence | Used for |
| --- | --- | --- | --- |
| [Magnolia grandiflora 001](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_001.jpg) | H. Zell | CC BY-SA 3.0 | How much of the crown is flower |
| [Magnolia grandiflora - flower 1](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_-_flower_1.jpg) | Ianaré Sévi | CC BY-SA 3.0 | The open flower, the petals' colour |
| ['Goliath' at Goodnestone Park 1](https://commons.wikimedia.org/wiki/File:%27Goliath%27_Magnolia_grandiflora_flower_at_Goodnestone_Park_Kent_England_1.jpg) | Acabashi | CC BY-SA 4.0 | The flower from above, the petals' colour |
| ['Goliath' at Goodnestone Park 3](https://commons.wikimedia.org/wiki/File:%27Goliath%27_Magnolia_grandiflora_flower_at_Goodnestone_Park_Kent_England_3.jpg) | Acabashi | CC BY-SA 4.0 | The cup from the side |
| [Magnolia grandiflora 132794497](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_132794497.jpg) | Alex Abair | CC BY 4.0 | Measured for the receptacle and stalk |
| [Magnolia grandiflora 132792796](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_132792796.jpg) | Alex Abair | CC BY 4.0 | Looked at |
| [Magnolia grandiflora flower 02](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_flower_02_by_Line1.jpg) | Liné1 | CC BY-SA 3.0 | Looked at |
| [Magnolia grandiflora Aix (2)](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_Aix_%282%29.jpg) | Malik2Mars | CC BY-SA 4.0 | Looked at |
| ['Edith Bogue', Morris Arboretum 01](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_%27Edith_Bogue%27%2C_Morris_Arboretum_01.jpg) | Shuvaev | CC BY 4.0 | Looked at |
| [Plate II of *A Selection of Madeira Flowers*, 1845](https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora%2C_estampa_II_de_A_Selection_of_Madeira_Flowers%2C_Augusta_J._Robley%2C_1845.jpg) | Augusta J. Robley | Public domain | Looked at |
