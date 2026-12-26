# Where the rock pictures come from

`webgpu-rocks` ships twelve pictures in `assets/` (`src/assets/` in the workspace): a colour (`.albedo.avif`) and a relief (`.normal.avif`, worked out from the colour's brightness) for five rocks and the moss laid on them.

**Licence.** Every source picture below is **AI-generated**: the project's owner made them for this project with
Nano Banana via Antigravity on 2026-11-29, from text prompts alone (given in full below; no reference images), and dedicates them, and
the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The code is MIT (`LICENSE`).

**How they are made.** The generated pictures are kept as PNGs in the workspace at
`packages/biome/tools/scans/raw/` (each identical, pixel for pixel, to the picture the tool returned).
`packages/biome/tools/scans/build.mjs` keys, tiles, grades and packs them into the `.avif` files shipped here.
The basalt colour is also toned there (since 0.3.1): its source came out far darker and more contrasty than basalt
(mean linear luminance 0.020, the 10th to 90th percentile 21× apart), so the build sets its mean to 0.08 and flattens
its contrast to 3.4× (`ROCK_TONE` in `build.mjs`); the relief is made from the untoned source, as before.

| Shipped files | Made from | Generated as |
|---|---|---|
| `granite.albedo.avif`, `granite.normal.avif` | `raw/granite.png` | `granite` |
| `slate_schist.albedo.avif`, `slate_schist.normal.avif` | `raw/slate_schist.png` | `slate_schist` |
| `sandstone.albedo.avif`, `sandstone.normal.avif` | `raw/sandstone.png` | `sandstone` |
| `limestone.albedo.avif`, `limestone.normal.avif` | `raw/limestone.png` | `limestone` |
| `basalt.albedo.avif`, `basalt.normal.avif` | `raw/basalt.png` | `basalt` |
| `bryophyte_moss.albedo.avif`, `bryophyte_moss.normal.avif` | `raw/bryophyte_moss.png` | `bryophyte_moss` |

## Prompts

- `granite` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of coarse grey-buff crystalline granite rock face, filling the entire square frame edge-to-edge. Speckled pale pink and white feldspar crystals, glassy grey quartz, crisp black biotite mica flecks, and fine micro-pitting. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional shadows, zero ambient occlusion vignette, zero perspective distortion, zero borders, zero text, sharp macro focus uniformly across the entire surface."
- `slate_schist` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of dark blue-grey cleaved metamorphic slate and schist rock surface, filling the entire square frame edge-to-edge. Sharp laminar foliation cleavage plates, subtle angular micro-steps, fine mineral grain and subtle mineral sheen. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp focus edge-to-edge."
- `sandstone` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of warm reddish-ochre stratified sedimentary sandstone rock surface, filling the entire square frame edge-to-edge. Crisp fine horizontal bedding laminae, visible fine quartz sand grain texture, subtle iron-oxide bands and warm terracotta-ochre mineral variations. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp macro detail uniformly across the frame."
- `limestone` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of weathered pale grey-cream karst limestone rock surface, filling the entire square frame edge-to-edge. Crisp micro-fissures, fine solution pitting, delicate hairline white calcite veins, subtle matte chalky mineral texture. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, uniform sharp focus across the entire frame."
- `basalt` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic straight-on PBR albedo surface texture photograph of dark charcoal-black fine-grained vesicular basalt rock surface, filling the entire square frame edge-to-edge. Crisp fine fracture facets, dense aphanitic texture, and tiny scattered mineral vesicles and pores. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero vignette, zero perspective distortion, zero borders, zero text, sharp focus uniformly edge-to-edge."
- `bryophyte_moss` (2026-11-29T06:49:14Z, aspect 1:1): "Seamless-style orthographic top-down macro botanical photograph of dense forest cushion moss (Polytrichum and Hypnum) filling the entire square frame edge-to-edge. Thousands of crisp tiny vibrant and deep green star-shaped moss shoots and fine feathery fronds packed tightly together with zero soil gaps. Perfectly flat, even, shadowless diffuse overcast lighting, zero directional cast shadows, zero depth-of-field blur, zero vignette, zero perspective distortion, zero borders, zero text."

# `webgpu-rocks/scanned`

Sixteen things on nine sheets, in `scanned/assets/` (`src/scanned/assets/` in the workspace). Each thing also names its
source in its `credit`. Three kinds of source, not to be mixed up:

**Photo scans, from [Poly Haven](https://polyhaven.com), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).** Real things, photographed all round. Their triangles were
cut down, their own light evened out of the colour, and their maps laid afresh; the full scans are in
`packages/biome/lab/assets/photogrammetry/`.

| Thing | Scan |
|---|---|
| `boulderRugged` | "Boulder 01" (`boulder_01`) |
| `fallenLog` | "Dead Tree Trunk" (`dead_tree_trunk`) |

**Modelled for this package** by `tools/scanned/bake.py` (Blender): `boulderErratic`, `boulderSplit`, `outcropSlabs`, `stoneAngular`,
`stoneRound`, `stoneSlab`, `stoneTall`, `cobbles`, `pebbles`, `trunkDown`, `snag`, `stump`, `branchForked`, `branchShort`. No scan is in these: the
shape is made by the script, the skin comes from the pictures below. The same pictures, as small tiles, are the moss, lichen, litter and grain
laid over everything.

**The pictures** are **AI-generated (Nano Banana via Antigravity, 2026-12-26)** from text prompts alone, and kept in `packages/rocks/tools/scanned/raw/`. They were made in the
night of 26 December 2026 by an agent working for the project's owner, who has not yet said under which licence they go out; the package's
older pictures are CC0.

- `rocks-moss`: "Texture scan of thick old woodland moss growing on a boulder: mixed feather moss (Hypnum) and dense cushion moss, soft lumpy pads with dark hollows between them, deep olive and mid green with a few yellow-green tips and a few brown dead shoots, a pine needle or two; the frame is 50 centimetres wide, " and T
- `rocks-gneiss`: "Texture scan of the natural weathered skin of an old grey granite-gneiss boulder in a damp woodland: rough grainy surface with small pits, shallow flaked scars, fine hairline cracks, faint brown iron stains and dark algae staining, a natural uneven grey-brown tone; no moss; the frame is 80 centimetres wide, " and T
- `rocks-lichen`: "Texture scan of crustose lichens covering a grey boulder: many overlapping rosettes, 1 to 8 centimetres wide, pale grey-green and off-white (Lecanora, Porpidia, Parmelia saxatilis), with thin dark margins and tiny black dots, some dull mustard ones, bare dark grey rock showing between them on about a third of the area; the frame is 50 centimetres wide, " and T
- `rocks-micro`: "Macro texture scan of a rough weathered grey stone surface, 12 centimetres wide: fine crystal grain, tiny pits and pores, small crumbly ridges, specks of black and pale mineral, " and T
- `rocks-bark`: "Texture scan of the bark of a dead fallen oak branch: grey-brown finely furrowed bark, some flaked away to pale weathered wood, small spots of grey-green lichen; furrows run exactly vertically; the frame is 30 centimetres wide, " and T
- `rocks-cobbles`: "Exactly sixteen different natural river cobbles laid out in a neat 4 by 4 grid, each in its own cell, well apart from each other, seen exactly from above: grey, dark slate, warm brown, buff sandstone, pinkish granite, speckled, one with a white quartz vein, dry matt surfaces, rounded irregular natural shapes of about the same size, sharp fine surface detail, perfectly even overcast light, no shadow, on a pure flat magenta #FF00FF background, nothing else in frame, a clear margin round every stone."
- `rocks-litter`: the same picture as `packages/biome/tools/scans/raw/ground/oak-litter.jpg`.

T is "seen straight on, orthographic flat scan filling the whole frame edge to edge, perfectly even overcast light, no cast shadows, no perspective, no vignette, seamless tileable".

**Tried and left out**: the AI-made 3D models (TRELLIS.2) in the same lab folder. From a metre away their stone is smooth and blurred and their roots run together. Nor are two of the scans there, "Coast Land Rocks 02" (its undersides
are holes) and "Tree Stump 01" (its wood is wax, without grain).

**To bake them again** (each step needs the one before):

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/bake.py -- all    # or some sheets by name
/Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/cover.py
node packages/rocks/tools/scanned/catalogue.mjs
```

## The dry lands (`SCANNED_DESERT`)

Baked by `tools/scanned/desert.py`.

### Things, desert

### Prompts, desert

## The coast and the hills (`SCANNED_COAST`)

Baked by `tools/scanned/coast.py`.

### Things, coast

Twelve things on eight sheets, all **modelled for this package** by the script (Blender); no scan is in them. The shape is arithmetic, the skin
comes from the pictures below and two that were here already.

| Thing | Size (m; high: over the ground) | What it is |
|---|---|---|
| `limestoneBoulder` | 2.3 by 1.9, 1.5 high | Pale grey, three beds, fallen a little askew; rain has cut flutes down from its rims |
| `limestonePavement` | 4.7 by 3.6, 0.3 high | Clints between deep straight grikes, with runnels and pans |
| `limestoneStack` | 3 by 2.5, 2.7 high | Beds like uneven masonry, in three heads; for the foot of a cliff, or a tor |
| `limestoneRubble` | 1 across | 32 pieces, 5 to 25 cm |
| `chalkBlock` | 1.4 by 1.3, 0.9 high | Broken white block with a band of black flints through it |
| `flints` | 0.7 across | 24 loose nodules in a white rind, black glass where they are broken |
| `slateOutcrop` | 3.6 by 2.6, 1.5 high | Sheets on edge, leaning, broken off at all heights |
| `slateStack` | 1.6 by 1.4, 1.1 high | Sheets lying nearly level, their edges gone back in steps |
| `slateChips` | 1 across | 44 flat pieces, 5 to 30 cm, lying over each other |
| `seaBoulder` | 2.1 by 1.8, 1.1 high | Dark, wave-worn, a vein of white quartz through it, a pool on top |
| `seaCobbles` | 1 across | 34 stones of many kinds, 5 to 25 cm |
| `graniteTor` | 3.4 by 3.2, 3.4 high | Pillows of granite on level joints |

What worked: bodies as distance rules, looked for only in a narrow band round their skin (`carved`: millions of triangles in a minute); beds, joints and
cleavage as planes through the whole body; troughs cut the way water runs down the skin (`runnel`); loose pieces dropped and left to come to rest
(`heaped`: Blender's own rigid bodies), each without its underside; the breaks of the flints chosen once they lie, so that they can be seen. For what has narrow
gaps, a double of it with the gaps filled (`shut`, `cored`), from which its levels are cut down, the gaps being dark in the picture; without that the first level lies further from the
stone than the bake looks, and whole faces come out smeared. The few dots the bake's rays still miss are given the skin nearest to them (`filled`). Little tunnels cut through and closed
(`untied`), or the cutting down gets stuck on them. Each level cut from the first, not from the one before it, and the coarsest of loose blocks made anew as lids and walls (`boxes`).

The map matters as much as the shape (`laid_out`): its pieces are made smaller until hardly any skin is drawn out (`told` says how much), for split rock along the rock's own sheets
(`frame`), and a piece that lies over itself is cut there (`patches`). Before that the slate had faces of one flat colour, and black blots where a hidden side lay under a face. The same for
loose lumps (`discs`), or the black of a broken flint shows in triangles on its white rind. Flat blocks (`flared`) are laid down as they lie with their walls round them; a chip two
centimetres thick is all wall, so its walls begin right under its top (`lip`).

What did not: rain worked out over the stone, and flutes made of noise (both look like wax; the troughs are drawn one by one); holes bored through the boulder; one map for a whole
pavement by Blender's own unwrapping (30 percent of the sheet used; `flared` 74), or its walls in rows of their own beside its tops (half the dots on the straight ones); `discs` on flat
chips that lie tilted: it draws streaks; chips under a centimetre thick, or flaked and thinned till hardly anything is left (their skin's relief goes through them); taking off a chip all that
faces down (hollows in its top do so too, and one saw the grass through them: only the underside itself goes); lists handed to OpenVDB that are not row by row in memory (it reads them so all
the same, and the double runs down the stone like wax); barnacles, which need a picture we do not have, and are smaller than a dot of the sheet.

To be known: the grain the engine lays over all stones is granite's, so each thing here but the tor says how much of it shows (`grain` in its row, from `GRAIN` in the script). Lichen is set for a
whole scene, and what suits limestone is too much on chalk: 0.15 there, with moss at 0.4. The shore is at its best wet (`wetness` 0.9).
Closer than about 0.7 m two of the flints show streaks round the rim of their black break: `discs` gives it little room (8 percent of their skin is drawn out). A piece of the map of its own for each break would mend it.

### Prompts, coast

**AI-generated (Nano Banana via Antigravity, 2026-12-26)**, from text alone, kept in `packages/rocks/tools/scanned/raw/`. T is as above. `rocks-cobbles.jpg` (above) is the skin of
`seaCobbles`, and `packages/biome/tools/scans/raw/granite.png` that of `graniteTor`. A picture of beach cobbles and one of barnacles were not made: the tool's daily allowance was used up.

- `rocks-coast-limestone`: "Texture scan of the natural weathered surface of a pale grey limestone outcrop on an open hillside: light silver-grey rough dissolved rock with small sharp solution pits and shallow cups, fine hairline cracks, faint darker grey algae films in the hollows, thin white and pale grey crusts of lichen in patches, a few faint warm buff spots; no moss, no plants; the frame is 100 centimetres wide, " and T
- `rocks-coast-slate-face`: "Texture scan of the natural cleavage face of a slate outcrop long open to the weather: flat dark blue-grey slate with thin flaked steps where sheets have split off, fine parallel grain, patches of rust-orange and ochre iron staining, pale grey-green lichen spots and a faint green algae film; the frame is 120 centimetres wide, " and T
- `rocks-coast-slate-edge`: "Texture scan of the broken edge of a natural slate outcrop: hundreds of thin parallel sheets 1 to 15 millimetres thick seen end on, their layers running exactly horizontally, splintered and uneven, dark blue-grey with rusty brown and grey-green tints and narrow black gaps between some of the sheets; the frame is 60 centimetres wide, " and T
- `rocks-coast-searock`: "Texture scan of the surface of a dark wave-worn boulder on a rocky shore: dense charcoal grey rock with a faint green-brown cast, smoothed by the sea, fine speckled grain, tiny pits, a few hair-thin white quartz veinlets, soft paler scuffs, dry and matt; no seaweed, no barnacles, no water; the frame is 100 centimetres wide, " and T
- `rocks-coast-chalk`: "Texture scan of a natural white chalk rock face: soft matt off-white chalk, broken in small blocks with fine irregular fractures and shallow shell-shaped chips, powdery crumbs, faint cream and pale grey-green staining here and there, a few rusty specks; the frame is 80 centimetres wide, " and T
- `rocks-coast-flint`: "Exactly two flat texture scans side by side, each filling its half of the frame from edge to edge, divided by one straight vertical line down the middle. Left half: the natural outer rind of flint nodules, a matt white to cream chalky crust with grey mottling, small knobs, pits and dark scratches where the black flint shows through. Right half: the freshly broken inside of black flint, glassy, almost black with smoky grey cloudy patches, pale grey spots and gentle curved fracture ripples. Macro, each half shows 8 centimetres, seen straight on, orthographic flat scan, perfectly even overcast light, no cast shadows, no highlights, no vignette, no text, no border."
