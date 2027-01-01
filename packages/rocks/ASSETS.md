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

**The pictures** are **AI-generated (Nano Banana via Antigravity, 2026-12-26)** from text prompts alone, and kept in `packages/rocks/tools/scanned/raw/`. The project's
owner dedicates them, and the pictures built from them, to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).

- `rocks-moss`: "Texture scan of thick old woodland moss growing on a boulder: mixed feather moss (Hypnum) and dense cushion moss, soft lumpy pads with dark hollows between them, deep olive and mid green with a few yellow-green tips and a few brown dead shoots, a pine needle or two; the frame is 50 centimetres wide, " and T
- `rocks-gneiss`: "Texture scan of the natural weathered skin of an old grey granite-gneiss boulder in a damp woodland: rough grainy surface with small pits, shallow flaked scars, fine hairline cracks, faint brown iron stains and dark algae staining, a natural uneven grey-brown tone; no moss; the frame is 80 centimetres wide, " and T
- `rocks-lichen`: "Texture scan of crustose lichens covering a grey boulder: many overlapping rosettes, 1 to 8 centimetres wide, pale grey-green and off-white (Lecanora, Porpidia, Parmelia saxatilis), with thin dark margins and tiny black dots, some dull mustard ones, bare dark grey rock showing between them on about a third of the area; the frame is 50 centimetres wide, " and T
- `rocks-micro`: "Macro texture scan of a rough weathered grey stone surface, 12 centimetres wide: fine crystal grain, tiny pits and pores, small crumbly ridges, specks of black and pale mineral, " and T
- `rocks-bark`: "Texture scan of the bark of a dead fallen oak branch: grey-brown finely furrowed bark, some flaked away to pale weathered wood, small spots of grey-green lichen; furrows run exactly vertically; the frame is 30 centimetres wide, " and T
- `rocks-cobbles`: "Exactly sixteen different natural river cobbles laid out in a neat 4 by 4 grid, each in its own cell, well apart from each other, seen exactly from above: grey, dark slate, warm brown, buff sandstone, pinkish granite, speckled, one with a white quartz vein, dry matt surfaces, rounded irregular natural shapes of about the same size, sharp fine surface detail, perfectly even overcast light, no shadow, on a pure flat magenta #FF00FF background, nothing else in frame, a clear margin round every stone."
- `rocks-litter`: the same picture as `packages/biome/tools/scans/raw/ground/oak-litter.jpg`.

T is "seen straight on, orthographic flat scan filling the whole frame edge to edge, perfectly even overcast light, no cast shadows, no perspective, no vignette, seamless tileable".

**Tried and left out**: two of the scans in the same lab folder, "Coast Land Rocks 02" (its undersides
are holes) and "Tree Stump 01" (its wood is wax, without grain).

**To bake them again** (each step needs the one before):

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/bake.py -- all    # or some sheets by name
/Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/cover.py
node packages/rocks/tools/scanned/catalogue.mjs
```

## The dry lands (`SCANNED_DESERT`)

Baked by `tools/scanned/desert.py`. 13 things on 7 sheets.

### Things, desert

**Modelled for this package**, all of them; no scan is in any. Red sandstone: `sandstoneBoulder` (3 m, wind-rounded, black with desert varnish from its top),
`sandstoneLedge` (5.4 m of stacked beds, to be set into a slope), `sandstoneHoodoo` (3.7 m), `sandstoneBlock` (1.7 m, freshly broken),
`sandstoneStone` (1 m, long fallen), `sandstoneSlabs`, `sandstoneRubble`. What volcanoes leave: `basaltColumns` (3.2 m), `basaltColumnFallen`,
`lavaBlock` (a'a clinker), `lavaRope` (pahoehoe), `lavaCinders`, `obsidianChunk`.

How: a stone here is not a body pushed about but a **solid**: a function of place that says how far a place lies outside it. So a bed is a plane
through the whole of it, a soft bed is worn back under the hard one over it, a column is a prism of a cracked floor's cells, a bubble is a hole.
OpenVDB (which Blender brings along) finds the surface at about a centimetre; each triangle is then cut in four and the last millimetres of relief
are laid on along the normals, out of the pictures and the beds' own plates. The colour is worked out dot by dot from where a dot lies: which bed,
how near a joint, an edge or a hollow, how open to the sky. Loose stones are dropped by Blender's rigid bodies and lie as they came to rest.

What worked, and what did not:

- Beds, joints and columns from planes and cells look right at once and from every side. Bedding painted on, or pushed out along normals, looks like clay.
- `cage`: the levels of detail are made from a skin drawn straight over all cracks narrower than about 2 cm (on the grid itself: the least of each
  place's neighbours, then the most of that). Without it a crack's own walls and tunnels eat the triangles, and the third level cannot go under
  2,300 of them. So no crack is deeper than about 4 cm, or the bake does not see its floor. (Swelling and shrinking the skin with OpenVDB's
  `createLevelSetFromPolygons` was tried first: it fills open hollows a hand high.)
- `cut_open` and `laid_out` in place of kit's `unwrap`: pieces that will not lie flat are cut again, and packed by trying every place. Two thirds of a sheet
  is used, where Blender's own packing uses about half; and two things can share a sheet as halves.
- Loose stones get no such skin, and every stone a map piece of its own (`whose`): bridged, or mapped as one, two stones that touch show a black rag between them.
- A map piece that lies over itself is written twice by the bake, and shows as black shards. `twice` finds them, `cut_open` cuts them.
- Blender's thinning drags the rims of the map's pieces about: on a coarser level a triangle comes to reach over a rim, into the next piece, and shows as a
  dark shard. `remapped` lays the coarser levels' maps again from the finest one's, every triangle on one piece only. It needs no new bake.
- Where a side looks half-way between two of the world's six directions, its map is cut down its middle, and the seam shows. Columns and drums are cut by
  axes of their own (`own`), so the seams lie on their edges.
- What stands less than about 2 cm out of the ground is left out of a heap (`standing`): the ground's colour climbs that far up everything, and what is lower
  is only a pale ghost of a stone.
- Wind pits come in crowds, with walls left between them. One by itself is an eye, and two are nostrils.
- What is thinner than the grid breaks up into rows of teeth: under a lip, between two scars, along a slab. `trimmed` lets nothing thinner than two cells
  (four on the big sandstones) stand out from the rest; sides, edges and corners stay as they are. A plate's beds do not show within 2 cm of its faces:
  a soft one there is a void, with a leaf under it that hangs on pegs.
- A crack ends by getting shallow, not thin. Where it is thinner than the grid it breaks into a row of dashes.
- What is knocked out of a bed's lip belongs to that bed alone, or it leaves a ring in the top of the one below.
- A stone with level beds of contrasting colours looks like a cake. Tip it, make the beds uneven, and keep their colours close.
- Bubble holes stay under a third of a cinder's width: with bigger ones they look like skulls. The levels of detail are made from the same cinders
  without their holes (a third shape in `heaped`): joined up in tunnels they let no level get under 2,600 triangles, and as mere dents a cinder looks like
  a clod. The bake then has to look further in than out, or it paints the holes over: `reach` as a pair, 4 mm out (the next stone is close) and 25 mm in.
- The grain that the engine lays on close by is a grey woodland stone's: on sandstone it looked like stucco. `grain` turns it down, thing by thing.
- Scars as round spots of noise look like pressed coins. A skin comes off with one steep side, runs out toward the other, and stops at a parting.
- Lichen: leave it out (`environment.lichen` 0 to 0.1) on red rock; at 0.3 it looks teal there.

### Prompts, desert

**AI-generated (Nano Banana via Antigravity, 2026-12-26)**, from text prompts alone, kept in `packages/rocks/tools/scanned/raw/`; CC0 1.0 like the woodland's
pictures above. T is "seen straight on, orthographic flat scan filling the whole frame edge to edge, perfectly even overcast light, no cast shadows, no perspective, no vignette, seamless tileable."

- `rocks-desert-bedded`: "Texture scan of a weathered upright face of red desert sandstone, as in the canyons of Utah: many fine bedding laminae running dead level from the left edge to the right edge, some standing out a few millimetres and some worn back, orange to brick red with a few thin pale cream ones, sandy grain, scattered small pits, two or three shallow flaked patches; no plants, no big cracks; the frame is 100 centimetres wide, " and T
- `rocks-desert-bedtop`: "Texture scan of the weathered top of a slab of red desert sandstone, the flat bedding surface itself seen from above: salmon to orange-red sandy skin, softly mottled, thin flakes come off here and there leaving low curved edges a few millimetres high and fresher orange patches, small round weathering pits, a few dark brown varnish spots; no stripes, no bands, no plants, no loose stones; the frame is 100 centimetres wide, " and T
- `rocks-desert-fresh`: "Texture scan of a freshly broken upright face of fine-grained red sandstone: even sugary sand grain, clean salmon and orange-red, with faint dead level bands slightly paler or darker, 3 to 40 millimetres apart, a few shallow shell-like ripples and tiny chips, no weathering, no stains, no pits, no plants; the frame is 60 centimetres wide, " and T
- `rocks-desert-varnish`: "Texture scan of an upright cliff face of red sandstone streaked with desert varnish: blue-black and dark brown streaks of many widths running straight down the frame from top to bottom, with bare orange-red sandstone showing between them on about half of the area; no plants, no cracks; the frame is 200 centimetres wide, " and T (only its darkness is used, as the streaks' shape)
- `rocks-desert-basalt`: "Texture scan of the weathered side of an old basalt column: fine-grained dark grey basalt with a thin paler grey weathering skin, fine pitting, hairline cracks, small flat chips broken out along level lines, faint rusty orange-brown stains; no moss, no lichen, no plants; the frame is 60 centimetres wide, " and T
- `rocks-desert-clinker`: "Texture scan of the surface of a block of aa lava clinker: very rough, torn and spiny dark grey-black scoria, crowded with round and stretched bubble holes from 1 to 25 millimetres wide, crumbly, with patches oxidised rust-red and purple-brown; no plants, no lichen; the frame is 50 centimetres wide, " and T
- `rocks-desert-ropeskin`: "Texture scan of the glassy skin of young pahoehoe lava: silvery charcoal-black, drawn out in fine parallel threads and shallow wrinkles that run level across the frame, pinprick bubbles, some flakes of the skin fallen away showing dull red-brown bubbly rock beneath; no plants; the frame is 40 centimetres wide, " and T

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

**AI-generated (Nano Banana via Antigravity, 2026-12-26)**, from text alone, kept in `packages/rocks/tools/scanned/raw/`; CC0 1.0 like the pictures above. T is as above. `rocks-cobbles.jpg` (above) is the skin of
`seaCobbles`, and `packages/biome/tools/scans/raw/granite.png` that of `graniteTor`. A picture of beach cobbles and one of barnacles were not made: the tool's daily allowance was used up.

- `rocks-coast-limestone`: "Texture scan of the natural weathered surface of a pale grey limestone outcrop on an open hillside: light silver-grey rough dissolved rock with small sharp solution pits and shallow cups, fine hairline cracks, faint darker grey algae films in the hollows, thin white and pale grey crusts of lichen in patches, a few faint warm buff spots; no moss, no plants; the frame is 100 centimetres wide, " and T
- `rocks-coast-slate-face`: "Texture scan of the natural cleavage face of a slate outcrop long open to the weather: flat dark blue-grey slate with thin flaked steps where sheets have split off, fine parallel grain, patches of rust-orange and ochre iron staining, pale grey-green lichen spots and a faint green algae film; the frame is 120 centimetres wide, " and T
- `rocks-coast-slate-edge`: "Texture scan of the broken edge of a natural slate outcrop: hundreds of thin parallel sheets 1 to 15 millimetres thick seen end on, their layers running exactly horizontally, splintered and uneven, dark blue-grey with rusty brown and grey-green tints and narrow black gaps between some of the sheets; the frame is 60 centimetres wide, " and T
- `rocks-coast-searock`: "Texture scan of the surface of a dark wave-worn boulder on a rocky shore: dense charcoal grey rock with a faint green-brown cast, smoothed by the sea, fine speckled grain, tiny pits, a few hair-thin white quartz veinlets, soft paler scuffs, dry and matt; no seaweed, no barnacles, no water; the frame is 100 centimetres wide, " and T
- `rocks-coast-chalk`: "Texture scan of a natural white chalk rock face: soft matt off-white chalk, broken in small blocks with fine irregular fractures and shallow shell-shaped chips, powdery crumbs, faint cream and pale grey-green staining here and there, a few rusty specks; the frame is 80 centimetres wide, " and T
- `rocks-coast-flint`: "Exactly two flat texture scans side by side, each filling its half of the frame from edge to edge, divided by one straight vertical line down the middle. Left half: the natural outer rind of flint nodules, a matt white to cream chalky crust with grey mottling, small knobs, pits and dark scratches where the black flint shows through. Right half: the freshly broken inside of black flint, glassy, almost black with smoky grey cloudy patches, pale grey spots and gentle curved fracture ripples. Macro, each half shows 8 centimetres, seen straight on, orthographic flat scan, perfectly even overcast light, no cast shadows, no highlights, no vignette, no text, no border."

## Cliffs, hero rock formations and dead wood (`SCANNED_CLIFFS`)

Baked by `tools/scanned/cliffs.py`.

### Things, cliffs and formations

Seventeen things on eleven sheets (`cliffGranite`, `cliffLimestone`, `cliffSandstone`, `heroArch`, `heroStack`, `heroCave`, `heroPinnacle`, `heroBoulders`, `woodRootPlate`, `woodHollow`, `woodDrift`), all **modelled for this package** by the script (Blender + OpenVDB signed-distance fields); no external scan is in them. Surfaces reuse the existing CC0 1.0 raw textures listed above (`granite.png`, `rocks-coast-limestone.jpg`, `rocks-desert-bedded.jpg`, `rocks-desert-varnish.jpg`, `rocks-coast-searock.jpg`, `rocks-gneiss.jpg`, `rocks-bark.jpg`, `rocks-micro.jpg`). Every cliff face carries a deep embedded back and buried foot so it seats cleanly into steep terrain without gaps; close-up micro-grain is applied in world metres by `createScannedRocks`.

| Thing | Size (m; high: over the ground) | What it is |
|---|---|---|
| `graniteCliffWall` | 9.4 by 5.3, 6.1 high | Modular fractured granite cliff face with stepped ledges, vertical joints, and deep buried back |
| `graniteCliffCorner` | 7.5 by 7.6, 6.1 high | L-shaped granite headland corner buttress matching `graniteCliffWall` |
| `limestoneCliffWall` | 9.3 by 5.3, 6.1 high | Horizontally stratified limestone cliff wall with recessed shale partings and karst cracks |
| `limestoneCliffCorner` | 7.5 by 7.6, 6.1 high | Stepped karst limestone corner bastion |
| `sandstoneCliffWall` | 9.4 by 5.3, 6.1 high | Cross-bedded red sandstone cliff wall with wind-scoured soft strata and desert varnish streaks |
| `sandstoneCliffCorner` | 7.5 by 7.6, 6.1 high | Cross-bedded red sandstone corner bastion |
| `rockArch` | 9.1 by 3.6, 5.1 high | Natural weathered sandstone arch with grounded piers and sculpted soffit |
| `seaStack` | 4.3 by 3.9, 8.2 high | Wave-undercut coastal sea stack with dark intertidal waist and lichen crown |
| `caveMouth` | 7.7 by 5.4, 4.7 high | Overhanging granite rock shelter and shadowed cave entrance |
| `rockPinnacle` | 4.0 by 3.7, 7.2 high | Frost-shattered alpine granite spire with stepped shoulders |
| `riverBoulder` | 2.8 by 2.2, 1.0 high | Water-smoothed dark river gneiss boulder with current flutes |
| `moraineHeap` | 4.3 by 4.1, 1.6 high | Glacial moraine mound of tightly interlocked angular granite boulders and scree |
| `mossyBoulderGroup` | 4.2 by 3.6, 1.7 high | Woodland cluster of four nested granite boulders with mossy crevices |
| `rootPlate` | 3.4 by 2.8, 2.6 high | Upturned windthrow root plate with radial gnarled roots, snapped trunk stub, and clinging earth |
| `hollowLog` | 4.3 by 1.3, 0.9 high | Fallen decaying woodland trunk with open rotted heartwood cavity and split side |
| `driftwood` | 3.9 by 1.2, 0.5 high | Sun-bleached silver-grey weathered coastal/river driftwood trunk |
| `exposedRoots` | 3.0 by 3.2, 0.8 high | Spreading surface tree root cluster for draping over banks and boulders |
