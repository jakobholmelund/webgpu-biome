# Changelog

Changes in `webgpu-flora`, newest first. The release on npm before 0.5.0 was 0.4.0.

## Unreleased

### Changed

- Nine plants of woods, heaths and bogs are built anew, from pictures of their own leaves and flowers: `bilberry`, `crowberry`, `bluebell`, `woodAnemone`, `ramsons`, `woodSorrel`, `cottonGrassTussock`, `cistusScrub` and `cloudberry`. Bilberry and crowberry now close into a carpet where they stand thick. Names, traits and the spacing in `scatterFlora` are as they were, so nothing else in a scene moves.
- `heather` and `bellHeather` are built anew as well: woody stems with short leafy shoots and, in August, spikes of small mauve flowers on the one, whorls of hanging purple bells on the other. When they are over, the dry brown flowers stand until spring, so a heath is russet in October. They are lit like the other herbs now; before, they were dark and bluish whatever their colours said. They need about 270 KB of pictures of their own. Both have only the `real` look. A heather with `habit: undefined` is still the simple cushion, with its `sculpted`, `painterly` and `stylized` looks.
- Each keeps a year of its own: bluebells, anemones and ramsons come up in March and are gone by August, bilberry reddens in September, drops its leaves and stands as green twigs through the winter, cotton grass is white in June.
- They have only the `real` look, as the other herbs do: under `sculpted`, `painterly` and `stylized` they used to be redrawn and now are not.
- They are drawn with the other herbs now, with their three shapes (about 2,100 to 7,500 triangles close by, 60 to 118 far off), and take their sheets with them: about 520 KB for all nine.
- A species of your own with the traits of one of them and no `habit` gets that `habit`. `makeArchetypeGeometry` no longer has their simple shapes: `cushion` has form 0, `rosette` 0 to 5, `forb` form 0.
- The oxeye daisy is built ray by ray: 20 to 27 white rays of uneven length, some hanging, some gone, round a domed yellow disc. Of seven heads five are open, each of its own age, one is a bud and one is over.
- The dog rose has leaves of five or seven folded leaflets on arching canes with hooked thorns, flowers of five single petals, pointed buds in June and July, and hips from September that stay on the bare canes. The bush is 1.2 m high and 2.4 m across; before it was drawn half as large again as its traits say.
- Meadowsweet carries its flowers as a loose froth of small sprays on forking stalks, over feathered leaves.
- The lupins (`lupin`, `lupinPink`, `lupinWhite`) have single pea flowers, each with its keel, two wings and a standard, in rings with air between them low down, half open further up and closer toward a green tip in bud. A step away each ring is a picture put together out of the same flowers. The standard is paler than the wings, the lowest flowers redden and give way to green pods, and no two spires are of one length, age or bend. Leaves of nine to eleven leaflets stand in tiers up to right under the flowers. White marks, green calyxes and stems in their pictures now keep their own colour: only the petals take the species' `accentColor`, which is a deeper blue violet and a deeper rose for it (`#4f3a9c`, `#bf6390`).
- Fireweed has open flowers of four petals on red stalks, the lowest of them going over, long bent pods of a dull red held out below, each hanging bud on its own stalk above, and narrower, longer leaves without the light and dark stripes across them. At a middle distance it has the same flowers and pods, each a flat picture, and far off its spire is no longer a stretched one.
- Foxglove bells narrow to a round neck inside a green cup of five lobes, with a longer row of buds above them. The bells and the stem are rounder.
- Yarrow's flat heads are single small flowers side by side on many fine stalks, over leaves cut as fine as feathers.
- White clover is a closed carpet of single leaflets, some still folded, with round heads of florets, the lowest of them brown and hanging.
- The ground ivy lies flat: runners that root in the ground, every leaf on a stalk of its own that comes from its runner.
- The yellow flag stands in fans of five or six blades that clasp one another, on branched stems with buds and green sheaths. Its falls arch over and show their dark veins.
- `horsetail` is the green field horsetail, joint by joint, with one even whorl of rods at each. `giantHorsetail` no longer borrows its shape: it has a habit of its own, thick ivory stems with toothed sheaths.
- The daffodil's trumpet is one frilled piece in front of six petals, on a bent neck out of a papery sheath. The snowdrop has three outer petals and three short ones with their green mark.
- The barrel cactus and the prickly pear have their spines where the cushions in their pictures are: painted spines under the modelled ones are gone. The pads are thicker and rounder at the rim, and sit on narrow necks.
- Stems bend round instead of in corners, best seen at the snowdrop's crook and the daffodil's neck, and end closed. The spines of cacti run out in a point, and the barrel cactus's hooks are round.
- Leaves and stems that begin at the ground begin a little under it, and are shaded at the foot, so no plant stands on top of the soil.
- In a `.glb`, thick stems of the finest shape have five sides instead of three, and thin ones may be 0.8 mm across (it was 2.4 mm at the least). The finest shapes have more triangles for it.
- These plants have more triangles than before. Close by: dog rose up to 11,500 (it was 4,600), white clover 5,200 (320), ground ivy 4,700 (870), meadowsweet 4,500 (940), great horsetail 4,300 (1,600), a yellow flag in flower 4,200 (850), oxeye daisy 3,200 (1,100), yarrow 2,700 (660), daffodil 2,200 (1,700), snowdrop and horsetail 2,100 (1,600). At a middle distance: dog rose 1,530 (630), ground ivy 840 (390), great horsetail 800 (300), yellow flag 730 (150), white clover 660 (170), meadowsweet 610 (140), oxeye daisy 430 (200), yarrow 230 (160). Lupins have 3,800 to 6,100 close by (2,600 to 3,400) and fireweed 6,300 (4,200); at a middle distance 220 to 310 (230) and 740 (390). The other plants have up to a quarter more close by, for their rounder stems.

### Fixed

- The dark dotted line round pale petals is gone. Its two causes: black under the clear parts of the pictures, and edge smoothing whose cover was kept as the picture's alpha and then divided out of the colour again.
- A flat picture of a whole twig fades where it is seen from its edge, instead of standing there as a line.
- Light through white petals is no longer blue.
- Stems and rods finer than a dot of the shadow cast a faint one. Close by they had none, a brush of a hundred of them included.
- No flower of a daffodil, snowdrop, oxeye daisy, yarrow or cotton grass stands inside its neighbour.

### Added

- `MAX_FLORA_SPECIES` raised from 96 to 256 (uniform buffers remain well within WebGPU's 64 KB ceiling).
- Upgraded all 11 remaining legacy core woodland and fungi species (`flyAgaric`, `chanterelle`, `boletus`, `inkcap`, `tinderConk`, `sulphurShelf`, `turkeyTail`, `climbingIvy`, `beardLichen`, `nurseLog`, `forestSedge`) onto sculptural 3D `habit` growers (`LEGACY_HABITS`), so 100% of shipped species export cleanly via `plainPlant`.
- Added 51 new world flora species (`WORLD_SPECIES`, `WORLD_HABITS`, 134 total species across meadow, woodland, coastal, alpine, wetland, bog, arid, tropical, and fungi biomes) backed by 8 new CC0 studio botanical scan AVIF sheet pairs (`ASSETS.md`) with full 3-tier LOD dice parity and smooth phenology (`worldYear`).
- `FloraScatterRule.even`: how evenly a kind stands at a spot, 0 to 1. Left out, it keeps to its colonies as before; at 1 it stands as in a sown field.
- All 134 shipped plants now export as `.glb` files via `plainPlant`.
- `FOREST_HABITS`, the names of their habits, and the habit `giantHorsetail`.

## 0.5.1

### Fixed

- The first picture comes seconds sooner where the browser has not drawn the plants before: which leaf picture a point takes was worked out anew at every use, and is now worked out once. The program for the leaves is a tenth of its size.
- Black specks at the seams of petals (wood anemone, ramsons, rock rose) are gone.

## 0.5.0

### Changed, and may need work in your code

- The plants' pictures are an array of layers instead of one sheet. `loadFloraScanAtlases()` gives `THREE.DataArrayTexture`s, not `DataTexture`s, and says which cells it holds in `cells`.
- `FLORA_SCAN_CELL` is 256 (it was 512) and `FLORA_ATLAS_CELL` 128 (it was 256). The atlas is 8 by 4 cells (it was 4 by 2), and the numbers in `FLORA_ATLAS_CELLS` changed: use its names, not numbers of your own.

If you only call `createFlora` and `scatterFlora`, these do not concern you.

### Changed

- Each kind of plant has two shapes instead of one. `variants` sets how many, 1 to 3.
- A scene may have 96 species (it was 32).
- One warning in the console when the graphics device lacks `indirect-first-instance`, without which some plants are not drawn.

### Added

- 55 species, 83 in all: herbs and wild flowers, water plants, shrubs, cacti and other plants of dry land, and plants of the tropics. They are in `FLORA_SPECIES` by name and in the list `HERB_FLORA_SPECIES`. `ALL_FLORA_SPECIES` still holds the first 28.
- `createFlora({ photographed: true })`: fern fronds built from pictures of single leaflets, and a foxglove of modelled leaves and bells. Left out, ferns and foxgloves keep their simple shapes. The pictures are AI-generated; `ASSETS.md` has the list.
- `look`: `"real"` (the default, as before), `"sculpted"`, `"painterly"` and `"stylized"`, with `flora.style` to adjust it.
- `quality`, `vertices` and `scans: "half"`, for less memory and fewer triangles.
- `flora.setInstances` with `capacity`, to replace the plants of a running scene, and `flora.setThings`, `setTrail`, `setStir` and `setForces`, for what pushes them aside.
- `plainPlant`: a plant as plain triangles and pictures, to export.
