# How the plants work

For a host that needs more than the [README](../README.md) says.

## Rows

The plants to draw are one `Float32Array` with eight numbers a plant (`FLORA_STRIDE`):

```
x, y, z, species (an index into your list), height, radius, yaw, seed
```

| Function | What it does |
| --- | --- |
| `packFlora` | Writes rows from named fields. |
| `scatterFlora` | Writes them for a whole landscape. |
| `readFlora(instances, i)` | Reads a row back as named fields. |
| `courseFlora` | Joins several places' rows into one array, and gives each place's list of rows. |
| `flora.showFlora(which)` | Draws only those rows; `null` draws them all. |
| `flora.setInstances(instances, species?)` | Replaces all of them. With `capacity` set when the plants were made, and no more than that many, no shader is compiled again. |
| `flora.moved()` | Call it after you have changed rows yourself. |

A water plant stands where its row's `y` says. In a scatter rule `standsAt: () => waterLevel` sets it.

## Species

A species is plain data: its archetype or habit, size, colours, leaf form, stiffness, how far off it is drawn, and its season. `FLORA_SPECIES` has them by name, `ALL_FLORA_SPECIES` the 28 of woods and heaths as a list, and `HERB_FLORA_SPECIES` the 55 others. One `createFlora` takes up to 96 (`MAX_FLORA_SPECIES`).

There are seven kinds of season:

| `season` | What it does |
| --- | --- |
| `evergreen` | Stays as it is. |
| `heather` | Green, then in flower in late summer; the flowers stand on, dry and brown, until the next spring. |
| `deciduous` | Loses its leaves in winter. |
| `vernal` | In flower in spring, then dies back; gone in winter. |
| `autumnFungi` | Comes up in autumn, with a small flush in early summer. |
| `herbaceous` | Dies back to the ground in winter, as lady fern, royal fern and bracken do. |
| `summerHerb` | Up in April, in flower from June to August, gone by December. |

`evalFloraSeason(season, day)` gives a day's growth, bloom and turn on the processor, as the shader works them out from `environment.day`.

## Drawing

Each frame compute passes choose the plants in view and their level of detail, and move the wind. Two indirect draws then draw them: one for leaves, which are cut out of pictures, and one for solid things. `variants` (1 to 3, 2 by default) is how many shapes each form has. Near and far shapes trade places dot by dot, from 0.84 to 1.16 times `detail.lodDistance`. Light passes through a leaf from behind, and its underside is drawn as one.

`flora.detail` can be changed at any time:

| Setting | Meaning | Default |
| --- | --- | --- |
| `rangeScale` | How far off plants are drawn, times each species' own distance (0.15 to 3). | 1 |
| `densityScale` | The share of the plants that is drawn (0.05 to 1). | 1 |
| `minScreenPx` | A plant smaller than this in the picture (pixels) is not drawn. | 0.75 |
| `lodDistance` | Where the near shapes give way to plainer ones (m). | 22 |
| `frustumCull` | Leave out what the camera does not see. | true |

`applyFloraPreset(flora, preset)` sets them together: `FLORA_PRESETS.low`, `.medium`, `.high` and `.hero`. How finely the shapes are made is chosen once, with `quality` (`"high"` by default). `desktop` and `phone` are older names for presets close to `high` and `low`.

`createFloraStandIn(options)` makes an empty set with the same shaders. Draw it once while your page loads, and nothing is compiled when the real plants appear. `vertices: "full"` holds the shapes in 32-bit numbers instead of 16. What the processor made is let go of once the graphics card has it.

### Ferns

Lady fern, bracken, sword fern, royal fern and hart's-tongue are drawn finely with `photographed: true`: pictures of leaflets (AI-generated ones, despite the option's name), on young, grown and dead fronds that rise, arch and hang. Each leaflet is a card of its own as far as 0.4 times `lodDistance`, each frond one strip as far as 1.35 times, and a few wide steps beyond. In autumn a plant turns leaflet by leaflet.

`photographed: true` also gives the foxglove modelled leaves and bells. It works in the `real` look only, and without it both have simpler shapes. A fern from a pool of your own (`variantPools`) is always the simpler kind.

### Herbs

The species with a `habit` have two compute passes and a draw of their own, which a set without them does not have. Each habit is grown in four shapes, and `seed` picks one. There are three levels of detail: modelled leaves and stems near, fewer farther off, and a few turning cards beyond. A plant a metre high changes at about 9 and 30 m with the default `lodDistance`. A stem never gets thinner than a pixel; it fades instead.

A species' three colours recolour its pictures, beside those of the species its habit was made for. The canes of bramble, hazel and rose and the green twigs of bilberry stand through the winter and lose their leaves. Bilberry, bluebell and the seven others of `FOREST_HABITS` keep dates of their own within their `season`: when they come up, flower, fruit and turn.

Herbs take sun, sky, haze, wind, wetness and snow as the other plants do, and bend for people. They have only the `real` look, and no pools.

## Looks

`look` is `"real"` by default. `"stylized"`, `"painterly"` and `"sculpted"` are drawn looks. It sets the starting values of `flora.style`, which can be changed every frame; `checkFloraStyle` says whether a set of values is valid. In the lab the look and the preset are in the page's address (`?look=`, `?preset=`).

## Bending

- `flora.setThings(things)` parts plants round balls and people. `flat: true` is a footprint; `keepSeen` keeps the view from the camera to the thing open.
- `flora.setTrail(points)` presses down where somebody went. It rises again sooner when dry than when wet.
- `flora.setStir(stir)` is one sweep, and `null` ends it.

Deadwood, bracket fungi and what grows on trunks stay stiff. `evalFloraThingResponseCpu` gives the same answer on the processor.

## Scattering

`scatterFlora` asks your `sampleAt` what each spot is like. It answers with a `FloraSiteSample`: how damp it is, how acid the soil, how sheltered, how deep the litter, and so on. Each rule says how well its species likes that. The same input always gives the same plants. A rule with `suppressesTurf` marks its squares in `turfSuppressGrid`; [webgpu-biome](../../biome/README.md) clears the grass there.

## Pictures

[ASSETS.md](../ASSETS.md) says what each was made from. All of them are fetched and decoded once a page, only when a species in the list needs them, and shared by every `createFlora` that has the same ones. When the last is disposed they leave the graphics card; made again after that, they come from memory, not from the network.

| For | Files | Size | To make them again, in a clone |
| --- | --- | --- | --- |
| Herbs | 56 sheets, `herb_*`, colour and relief | colour 512 × 512, relief 256 × 256 | `node packages/biome/tools/scans/herbs.mjs [sheet ...]` |
| Ferns | 15 files, `fern_*`, three a species, about 330 KB a species | 1024 × 1024, with smaller copies beside it for far off | `node packages/biome/tools/scans/ferns.mjs` (writes `src/fernOutline.ts` too) |
| The others | 32 pictures, colour and relief | 256 × 256 | `node packages/biome/tools/scans/build.mjs --only flora` |

`scans: "half"` holds the last kind at half the size.

They are found with `new URL("./assets/…", import.meta.url)`, which a bundler's production build follows. Vite's dev server needs the lines in the [README](../README.md#webgpu-flora).
