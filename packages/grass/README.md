# Grass

Grass for three.js on WebGPU, written in TSL: fields of real leaves, from a
3.5 mm putting green to a knee-deep meadow, by species, with a lab to set
them in. It began as the grass of Couch Golf Club, a browser golf game, and
was pulled out so any three.js project can use it.

It is early. It is not on npm yet: take `src/` as it is, or run the lab.
WebGPU only (three.js r187, `three/webgpu`).

```
src/   the package: imports three and nothing else
lab/   the lab: a plot of ground and a panel to edit the grass on it
test/  the tests
```

`pnpm test` holds the two walls: the package imports only three, and the lab
reaches the package only through `src/index.ts`, so the lab can do only what
your project could. It also checks the placement's twin in plain numbers
against the plants' ranks and hashes (`test/placement.test.mjs`).

## The lab

From the workspace root:

```bash
pnpm install
pnpm lab:grass
```

The lab opens at <http://localhost:5174/lab/>. Drag to look, W A S D to walk, the wheel for eye
height. `?plot=3` fills the plot with one species (its row), `?eye=0.15`
sets the eye height, `?fresh` ignores what the lab kept from last time.

A first visit opens on the *Gallery* (G). Choose a scene to set
the species, plot, camera, light, wind, mowing and style. The scene that is on is
named at the foot of the picture, with the ones either side a press away
(`[` and `]`); `?scene=striped-fairway` opens on one. They are data
(`lab/scenes.ts`), and their pictures in the gallery were taken from this
lab (`lab/thumbs`). *Dawn*, *Morning*, *Noon* and *Evening* on the bar set
the sun, and the sky and the light's colour follow its height.

The bar along the top chooses what is looked at and from how high. The rail
on the left chooses a species; the inspector on the right changes it
(*Species*) or what holds for all of them (*Scene*: view, style, light and
wind, field). *Preset* shows all of it as JSON, and loads JSON back. H puts
the panels away.

*Blade*, *Plant*, *Tuft* and *Clump* on the bar put the chosen species on a
bench in place of the plot: one blade, one plant, one tuft as the far field
draws it, or one clump (`?show=blade`). It is drawn by the field's own leaf
shader (`grass.createSpecimen`), so it is what the field draws, seen close.

*Leaf picture* puts a picture on a species' leaves: its light and dark over
the leaf's own colour, or its colour as the leaf's, and optionally its
transparency as the leaf's outline. The lab draws nine of its own, by arithmetic and from no photograph or
bought texture, so they can live here: five leaf surfaces (fresh, flecked,
olive, spent, a stalk) and four simpler ones
(`lab/leafart.ts`) and takes more from files (several at once). A picture from a file is not
kept in a preset: only its name is.

## Golf Turf

In the gallery, the first four scenes look at the same approach from
different cuts. Open one directly with `?scene=golf-green`,
`?scene=golf-collar`, `?scene=golf-fairway` or `?scene=golf-first-cut`.
The green and fairway have independent mower passes. The collar follows
the edge of the green.

Keep the ball in place and change the camera on the bar. The distances
are measured along the ground plane. For example,
`?scene=golf-green&camera=putt&condition=dew` starts low over a wet green.

| Camera | Link value | Distance | Eye height |
| --- | --- | ---: | ---: |
| 10 cm | `macro` | 10 cm | 5.5 cm |
| Putt | `putt` | 46 cm | 13 cm |
| Address | `address` | 72 cm | 1.5 m |
| 12 m | `approach` | 12 m | 3.8 m |
| 50 m | `flight` | 50 m | 15 m |

The condition selector changes the cut, the water on the leaves or the
wear beside the lie. Link values are `fresh`, `dew`, `grown`, `wear`,
`repair` and `autumn`. These are fixed visual examples. The lab models
a pitch mark or divot as missing and compressed grass over exposed soil.
The terrain and the ball's physics stay unchanged.

Switch materials below the scene description or press **M** to cycle
forward and **Shift+M** to go back, even in picture-only mode.
*Procedural* is the default. *Generated* adds colour and height.
*Full* also uses normals, roughness and ambient occlusion. Try
`?scene=golf-fairway&camera=macro&condition=dew&materials=full`.
The switch keeps the same plants, ball, camera, wear and lighting.
The [seven material tiles](./lab/golf-turf/README.md) load on demand.
An imported ground picture takes precedence until *Restore ground* or
a scene change.

Check **Canopy** beside the materials or press **C** to compare the
same shot with directional canopy light and subpixel blade filtering.
It starts off and works with all three material modes. Try
`?scene=golf-green&camera=putt&materials=full&canopy=on`, then
switch to Address and move across the mowing lines. *Share view*
includes both settings. See the [Canopy measurements](./LIVING_FIELDS.md#canopy).

Check **Stillwater** or press **T** for the independent temporal and
density comparison. Try
`?scene=golf-fairway&camera=putt&condition=dew&materials=full&canopy=on&stillwater=on`.
Use *Roll ball* to watch a ball slow to rest at the current lie. The
grass springs back, leaving a narrow line of wiped dew. *Footprints*
press the turf under two soles. *Divot* exposes soil and bends the
rim. *Clear marks* restores the patch. The lab animates a demonstration
stroke. It doesn't simulate play or change the terrain. Changing the
scene or condition clears marks. Shared views save the toggle settings
and omit transient marks.

Check **Ground Truth** or press **V** to compare the same shot with
the virtual canopy, mowing, microclimate and lighting together. Try
`?scene=golf-green&camera=approach&materials=full&canopy=on&stillwater=on&truth=on`
for the crosscut and cleanup laps, then switch to Putt and Morning dew
for contact shade and dew on the cut tips. The switch starts off and
works with every material mode.

Check **Course Scale** or press **B**. The adjacent menu offers
Stripes, Diamond, Checkerboard and Concentric. Try
`?scene=golf-green&camera=approach&materials=full&canopy=on&stillwater=on&truth=on&course=on&pattern=diamond`.
The switch leaves Ground Truth, Stillwater and Canopy as they were.
The pattern and its previous grain are included in shared views.

Press **X** in a golf scene to switch **Mowing Edges** on and off. Try
`?scene=golf-green&camera=mowing-line&sun=98,19&materials=full&canopy=on&stillwater=on&truth=on&edges=on&macro=on`.
Open **Compare mowing edges** for two aligned cameras, three sun angles
and five independent switches. The first activation also enables Course
Scale. X then keeps Course Scale active for a matched comparison.
Turning Course Scale off disables Mowing Edges too. Share view records
the camera, sun, feature and component switches.

Check **Macro Realism** or press **R** in a golf scene. Try
`?scene=golf-first-cut&camera=macro&sun=178,12&materials=full&canopy=on&stillwater=on&truth=on&course=on&macro=on`.
Open **Blade controls & reference photos** to isolate each effect or
frame the ball on the green or first cut. Each preset changes the scene,
camera and light, stops the wind and turns on Macro Realism. The other
rendering switches stay independent. *Share view* includes all five
blade controls. For example, append `&motionFilter=off` to compare
the unfiltered detail while moving.

**Compare references** shows the local shots available for the selected
cut. Put the 2496 × 1664 generated references in `lab/reference/` as
`green-low.jpg`, `green-high.jpg` and `collar.jpg`. The collar uses the
same framing as the high green shot. During comparison the ball moves
to the middle of the collar, then returns to its previous lie. The local
folder is ignored by Git and excluded from the grass package. Vite
includes these images in a local lab build when present.

Try `?scene=golf-green&study=low&materials=full&canopy=on&stillwater=on&truth=on&course=on&macro=on`
or change `study=low` to `study=high`. For the 8 mm collar, use
`?scene=golf-collar&study=collar&materials=full&canopy=on&stillwater=on&truth=on&course=on&macro=on`.
Use **D** to switch between
the original Macro Realism and Turf detail, **2× at ball** to magnify
both views, and **Esc** to return. The comparison fixes camera,
lighting and wind. It keeps the other material and rendering options
from the lab. The 1620 × 1080 buffer lets the same blades resolve
even in a small pane.

Open the **Ball view** menu to inspect a cut line or look across the
approach at a low angle. Try `camera=green-collar`, `collar-fairway`,
`fairway-first-cut`, `first-cut-rough` or `graze&sun=178,12` on a golf
scene. The ball stays in place. Choose **Ball view** to return.
A shared view records both the ball camera and the inspection.

*Measure* times all five ball views plus the active inspection and
reports the triangles submitted for the grass. Add `&turf=off` to compare with the earlier ball and turf
while keeping the other Living Fields features. See the
[timings and flyover checks](./LIVING_FIELDS.md#cut-turf).

## Living Rough

Open `?scene=golf-rough&rough=on&edges=on&course=on&materials=full`.
The ball sits in 60 mm rye and bluegrass. The macro camera rises to
13.5 cm and the putt camera to 36 cm to see over the canopy. Select
**Fairway / rough** for the direct cut or **First cut / rough** for
the stepped edge. Switch **Living Rough** off to compare from the
same camera. Try **Dew** for wet leaves.

Enable `livingFields: { livingRough: true }` in a host and call
`await grass.loadRoughMaterial()` during ground setup. Keep the
procedural ground if the optional download fails. Toggle
`grass.look.livingRough` during play. The blades use the existing
field passes and respond to `grass.look.wet`. The material uses one
additional texture array. The lower leaves blend into the normal
ground between 2.2 and 8 m. Short cuts and uncut stands retain
their existing profiles.

Living Rough varies the fade across fixed patches of grass. The fine
blades, tufts and ground use the same patch pattern. As more space
opens between shoots, their exposed roots take on some of the
colour of the upper leaves. The dedicated ball layers keep their
original fade and shading.

In the middle distance, the surviving shoots lose contrast as
coverage falls. Tufts take over sooner on sparse rough. The ground
keeps a filtered grain through the course cache transition. Both
layers use the existing noise texture. The extra overlap can draw
more of the allocated plants, especially at low camera angles.
See the [distance checks](./LIVING_FIELDS.md#rough-at-distance).

The optional asset is a deflated pair of 512 × 512 RGBA8 layers.
To rebuild from two square overhead images, run
`node tools/pack-rough.mjs overhead-A.jpg overhead-B.jpg` with
ImageMagick installed. The fit assumes 50 cm patches. Colour
contrast estimates relief, normals, roughness and occlusion.

## Living Fields

The lab runs Living Fields by default. Compare the same view with
`?living=off`. Try `?scene=links-in-seed` in the field or
`?scene=links-in-seed&show=clump&overhead` to look straight down
at one clump. A project opts in when it makes the grass.

```ts
const grass = createGrass({ height, map, species, livingFields: true });
grass.look.growth = 0.8;
```

Each part can be switched off independently at construction. For example,
`livingFields: { seedHeads: false }` keeps adaptive blades and growth.
Omitting `livingFields` keeps the previous rendering.

- **Adaptive blades** (`adaptiveBlades`) use a folded leaf where the rib
  can show. As a plant's projected leaf width falls through 6 to 3 pixels,
  its leaves switch from 20 triangles each to 6. Each root has a stable
  threshold in that range. The placement pass fills the same buffer from
  opposite ends for the two draws. Each near layer gets one extra indirect
  draw using the existing flat material. The plant budget stays the same.
- **Growth patterns** (`growth`) tie colour, straw, height and lean to
  patches fixed in world space. The leaves, tufts and ground share their
  colour changes. A slower noise field shifts the 6.1 m growth patches
  so their outlines vary across a stand in an aerial view. The course
  cache and live shading also displace their 36 m colour patches using
  the existing 208 m field. Both changes reuse existing samples.
  Supply a TSL function `world.maturity(xz)` to place lush
  (0) and dry (1) patches yourself. In the lab, *Scene → Field → growth
  patterns* sets `grass.look.growth` from zero to full strength. Growth
  fades out below 6.4 cm and is absent at 2 cm and under. Mown stands
  keep their cut height. Capped stands also keep their lean.
- **Seed heads** (`seedHeads`) use `Species.seedShape`, under *Leaf* in
  the lab. Choose `panicle` for open branches, `spike` for a narrow ear,
  `plume` for soft sprays or `cotton` for pale tufts. Existing species
  without a shape read as `plain`. Keep `seedHead` and `seedShare` above
  zero on a pointed leaf. Only the tallest flowering shoots open in the
  field, as the head spans 10 to 22 pixels. The last segment spreads
  into a cutout that bends with the stalk. Four generated 64 × 256
  layers add 256 KiB to the leaf texture array. The 16 slots for host
  pictures remain available. Painted leaves keep their own outline.
- **Smooth transitions** (`smoothTransitions`) fade width and sample coverage
  as each plant nears its own distance cutoff. Tall grass keeps its height
  during the fade. The 84 m horizon layer leaves the width of closer tufts
  alone. Tall stands of threadlike leaves keep some fine blades among
  the tufts, with their extra width limited in screen pixels. The ground
  uses the baked leaf texture through that transition. When ground
  marching is off, that texture stays in place under tall, uncut grass.
  Looking down increases coverage on fine, uncut leaves. On the
  specimen bench the widest part of a fine leaf spans at least 1.6 pixels
  before twist and taper. This leaves species dimensions and ground bakes
  unchanged.
- **Cut turf** (`cutTurf`) applies to short cut or square blades, at full
  strength up to 32 mm and fading out by 54 mm. Shoots keep the height
  of the cut at borders. Adjacent roller passes compress them where the
  lay reverses. Ground and blades share the colour variation and wet
  sheen (`grass.look.wet`). Short blades switch from folded to flat
  between 9 and 6 pixels with adaptive blades on. Subpixel coverage
  fades through width to avoid a dark band over the baked surface.
  Dense cut grass can be culled right up to the camera. The test
  includes the full reach of each plant and space for its shadow.
  With leaf shadows enabled, fields containing short turf focus the
  existing 2048 × 2048 shadow map on a 1.28 m span at ball height.
  Raising the camera from 16 to 50 cm or tilting it toward the ground
  smoothly restores the 4.8 m span. A low sun also widens the map to
  cover longer shadows. The sun pass pauses when the last nearby
  layer fades out and refreshes on descent.
- **Canopy** requires an explicit `livingFields: { canopy: true }`.
  A grass built that way starts with `grass.look.canopy` set to
  `true`. Change it at runtime without rebuilding the grass. Ground
  and blades share a measured response to the sun, viewer and mowing
  direction. As blades narrow on screen, the ground takes over more
  of their colour and coverage. This adds one sampled texture to the
  ground and placement shaders. Disabling `smoothTransitions` leaves
  only the lighting. Disabling `cutTurf` omits Canopy entirely.

After `await grass.countDrawn(renderer)`, `grass.stats.bladeTriangles`
reports the camera's submitted leaf and tuft triangles. This readback
is for profiling and can stay out of the frame loop. See the
[benchmark and motion checks](./LIVING_FIELDS.md) for the measurements.

## Macro Realism

Use `livingFields: { macroRealism: true }` with `cutTurf` enabled.
This compiles extra detail into the folded near blades. The option
starts on when compiled and the lab starts with its switch off.
Set `grass.look.macroRealism` to toggle it at runtime. Reset any
temporal history after changing it or one of these four booleans.

- `bladeProfile` varies the taper and curvature of the existing fold,
  bevels cut ends and adjusts the spacing of veins. Width controls
  how much a blade curls.
- `transmission` estimates how far sunlight travels through a leaf
  from its width, rib and angle. Backlit edges pass more light.
- `microShadows` uses the existing leaf shadow sample and the blade's
  position in the canopy to darken gaps. Requires `look.leafShadows`.
- `motionFilter` softens veins, highlights and contrast as the camera
  crosses more of a blade per frame. It works independently of
  Stillwater and Course Scale and stores no previous image.

The effect applies to solid cut and square tips. It fades in over four
pixels of projected width above each plant's folded-blade threshold
and fades out from 45 cm to 1.1 m. The shader reuses the same vertices,
shadow map and passes. The runtime switch leaves the extra shader
instructions compiled. Omit the construction option to exclude them.
See [reference photos and measurements](./LIVING_FIELDS.md#macro-realism).

### Turf detail

Compile with `livingFields: { macroRealism: true, turfDetail: true }`.
In the lab, enabling Macro Realism includes this switch by default.
Use `grass.look.turfDetail` at runtime or `&turfDetail=off` in lab
links. The original Macro Realism path remains available on its own.

For close cuts the stable leaf length rank drives how far a shoot
leans over its neighbours. A few of the oldest blades narrow and
show as straw underneath the live leaves. The mower plane, population
and collision solver stay the same. Both flat and folded fine blades
share the arc, pigment and filtered highlights. Folded strips with
marked ribs spread their last pair of vertices into an uneven cut.
The extra shape fades in from 2.2 to 7 pixels across a leaf and out
from 42 cm to 1.05 m. The ground darkens in the gaps while real
blades cover it. Tuft and placement shaders are unchanged.
See [the putting green study](./LIVING_FIELDS.md#putting-green-study).

## Mowing Edges

Use `livingFields: { courseScale: true, mowingEdges: true }` with
the default cut turf and smooth transitions. The feature starts on
when compiled. Set `grass.look.mowingEdges` to switch it at runtime.
For comparisons, reset temporal history after toggling. Omit the
compile option for the original shaders.

| Switch on `grass.look` | Effect |
| --- | --- |
| `edgeShadows` | Projects the height difference toward the shorter stand as the sun moves. |
| `edgeHighlights` | Lights exposed tips most strongly when the sun faces the taller edge. |
| `edgeOverhang` | Varies the lean of taller shoots within reach of the cut. |
| `cutTexture` | Varies the clipped tips, underlying grain and glints with cut height. |
| `edgeFilter` | Integrates narrow strips over the pixel footprint and filters fine detail during motion. |

Use a map that supplies `neighbour` and a metric `edge`, such as
`speciesMap`. Two mown rows with unequal heights produce the
directional line. Keep `look.edgeWobble` at zero and `look.mown`
enabled for the sharp line in the distant cache with a mower source.
Mixed maps resolve their own vegetation and omit the line. The lighting
uses local height and sun direction. Terrain shadows and individual
blade shadow maps remain independent. See the [lab measurements](./LIVING_FIELDS.md#mowing-edges).

## Course Scale

Compile the scrolling turf cache and distance filters with
`livingFields: { courseScale: true }`. Leave `smoothTransitions` and
`cutTurf` enabled. Ground Truth, Stillwater and Canopy are independent.
The grass starts with `grass.look.courseScale` enabled when compiled.
For a runtime comparison change that boolean and reset any temporal
history. Omit the option entirely to avoid the extra shader paths
and texture bindings.

To break up repeating turf, add `stochasticGround: true` alongside
`courseScale: true`. The fine textures share a small offset anchored
to the ground, including where the close surface fades into the
course cache. Mower lanes, species edges and roots keep their original
coordinates. A broader tint fades in from 8 to 28 m. Both samples reuse
the existing noise texture. Toggle `grass.look.stochasticGround` to
skip the lookups at runtime, or omit the option at creation to leave
the extra code out of both ground shaders.

```ts
const mow = mowStripes({ width: 1.55, heading: 32, pattern: "diamond" });
const grass = createGrass({
  height, map, species, mow,
  livingFields: { canopy: true, groundTruth: true, courseScale: true },
});
grass.look.mown = true;
mow.pattern = "checkerboard"; // retains the former pass as a weaker grain
```

- **Clipmaps.** Four 704² fields cover squares 32, 144, 360 and
  864 metres across. Each holds premultiplied turf colour and
  coverage, plus lay, pressure and cut strength. Terrain, drainage
  and stand shade are reused across frames. The view, wet sheen,
  clouds and ball shadows remain live. The detailed ground blends
  into these fields between 6 and 11 m. Beyond the outer guard
  band the normal shader takes over again. Both `groundColor` and
  `groundShade` support the cache.
- **Updates.** The first enabled frame fills all levels. Scrolling
  refreshes only entering strips. Changes to the species, sun,
  mowing or cached look parameters can require a full fill. Call
  `grass.mapChanged()` after editing a map or terrain, or `moved()`
  when switching fields. A custom `MowSource.cacheKey()` can track
  changes in its own parameters. `grass.stats.courseTexels` counts
  refreshed field locations in the last update. `courseDraws` counts
  the associated draws. Both should be zero while stationary.
- **Mowing.** `mowStripes` remembers the previous pattern and heading.
  Set `previousPattern` and `previousHeading` to restore a specific
  cut history. A host can transform coordinates before calling
  `mow.course(xz, row, elevation, end)`, passing the distance to the
  headland for turn marks. See the [lab mower](./lab/turf.ts) for
  an oval green, its cleanup pass and a curved fairway.
- **Cut lines.** The supplied maps retain the runner-up species.
  Custom maps can return `neighbour` beside `species` and `edge`.
  With Course Scale enabled, adjacent stands with `cut` or `square` tips retain their
  own mowing heights right to the line, including mown rough. A blade's
  root determines which height applies. Individual leaves can lean
  across the cut. Wear, pressure and ordinary blade variation still
  affect their final height. The canopy's `edgeRamp` skips these pairs.
  For crisp curves set `grass.look.edgeWobble = 0`, as in the golf scenes.
  This removes the mower scallops and root jitter. Course Scale filters
  pigment and material lighting separately over about 6–16 mm per side
  at zero wobble and 20–58 mm at 3 cm. The ground filter also accounts for
  the pixel footprint. With a mower, `look.mown` enabled and an unmixed
  map, Course Scale at zero wobble reads the cut colour per pixel
  while caching lighting. This costs an extra map lookup at distance.
  Species with `edgeBlend` still spread across the boundary.
  For curved cuts, supply `GrassMap.surfaceAt(x, z)` alongside the
  centre IDs. The builder samples boundary cells on a 4 × 4 grid
  before smoothing. This also works with `moveTo`. Painting with
  `set(ids)` uses only the replacement IDs.
  Return distances in metres and the same two species on either
  side of the cut. Unmown fringes retain their slope and bare
  ground keeps its boundary.
- **Filtering.** Coverage mipmaps store occupied fractions at four
  heights from the overhead blade bake. Grazing views sample along
  the long axis of each pixel's footprint. The projected speed of
  the turf controls how much blade and ground contrast is filtered.
  The filter eases out when the camera stops. World-cell ranks stay
  fixed. Low sun lights the distant tips along the local mowing grain. Prewarm the bake with
  `await grass.bakeCanopy(renderer)`. This does not fill the
  view-dependent clipmap extents until the first enabled update.

See the [Course Scale measurements](./LIVING_FIELDS.md#mowing-heights-at-cut-lines)
for costs and limitations.

## Ground Truth

Opt in with `livingFields: { groundTruth: true }`. Leave
`smoothTransitions` enabled. Canopy and Stillwater are independent.
Change `grass.look.groundTruth` to switch at runtime. Reset temporal
history after a switch if the host accumulates frames.

- **Virtual canopy.** On WebGPU the first enabled update schedules
  an overhead render of actual shoots per species. For a loading
  screen, call `await grass.bakeCanopy(renderer)` after setting the
  species. Each layer fades in over 12 updates. This adds one
  256 × 256 RGBA8 array with mips (about 5.3 MiB for 16 layers).
  It stores height, spread and two slopes independently of ground
  materials. Filtered samples approximate parallax and directional
  occlusion as small blades thin out. The dedicated lie layer and
  near silhouettes keep their geometry.
- **Mowing.** Set `grass.look.mown = true` and use `mowStripes()`
  for terrain-following passes, overlapping edges and wheel pressure.
  A custom `MowSource.groom(xz, row, elevation)` can supply the
  lay vector in xy and pressure from 0 to 1 in z. Sources without it
  keep their usual lay. The lab shows how to follow a collar and
  crosscut a green in [turf.ts](./lab/turf.ts).
- **Microclimate.** Slope exposure, crowns and hollows influence
  colour, regrowth, wind response and dew. The patchy damage and
  thatch are procedural. Set `look.wet` and `look.drought` to control
  conditions. The drainage component uses the field map's bounds.
- **Lighting.** Cut blades gain backlit tips, green bounce near the
  roots, contact shade and narrower wet highlights. Nearby objects
  registered with `setThings` darken both shoots and ground.

See [paired timings and motion checks](./LIVING_FIELDS.md#ground-truth).

## Stillwater

Use one `createStillwater()` per full-window, standard WebGPU perspective
view with a finite far plane. Render the opaque scene through it after
updating the grass. Canopy is optional.

```ts
import { createGrass, createStillwater } from "webgpu-grass";

const grass = createGrass({ height, map, species, livingFields: { stillwater: true } });
scene.add(grass.object);
const history = createStillwater();

function frame(seconds: number) {
  grass.update(renderer, camera, seconds);
  history.render(renderer, scene, camera);
}
```

Pass an optional fourth argument `{ x, y, z, radius }` in world metres
to protect a moving object from history blending. Also pass objects
to `grass.setThings` for blade contact and density around them.
The resolve uses the camera matrices, depth, and an image-space
estimate of residual blade motion. It affects the whole view and
needs a 4× MSAA scene target and two half-float history targets.
Use `history.reset()` on cuts, teleports or abrupt light changes and
`history.dispose()` when finished. Resizing resets it automatically.
For a live comparison, set `grass.look.stillwater = false`, use
`renderer.render(scene, camera)` and reset history before re-enabling.

The density budget needs smooth transitions. It preserves the
dedicated lie layers and keeps more plants on ridges and close to
objects. With cut turf enabled the same option supports short
pressure strokes, detailed enough for a trail narrower than the
trample grid. `grass.setImprints(strokes)` replaces the current list.
Each stroke starts at `x,z` and extends by `dx,dz`, with a rounded
end of `radius` metres. `at` and optional `duration` use the same
seconds as `grass.update`. Pressure and damage are fractions in 0–1.
While an object moves, extend its stroke up to its current position.

```ts
grass.setImprints([
  { x, z, dx: 0.24, dz: 0, radius: 0.009, pressure: 0.29, at: seconds, duration: 1.4 },
]);
```

The latest 12 strokes persist in world space. Compression recovers
over 1.1–3.5 seconds depending on wetness. Wiped dew fades over four
minutes. A stroke with `damage` keeps its exposed soil until replaced,
cleared with `grass.setImprints([])` or reset with `grass.moved()`.
See [the timings and motion checks](./LIVING_FIELDS.md#stillwater).

## The contract

```ts
const grass = createGrass({
  height: heightGrid({ heights, nx, nz, x0, z0, cell }),
  map: speciesMap({ ids, nx, nz, x0, z0, cell }),
  species: STARTER_SPECIES,
});
scene.add(grass.object);
// each frame, before rendering:
grass.update(renderer, camera, timeSeconds, lookAt);
```

- **Height** and **map** are sources: objects the shaders sample at any
  place. `heightGrid` and `speciesMap` make them from plain grids. A host
  with its own terrain writes its own (`HeightSource`, `MapSource`). Pointed
  at other ground, they take the grass with them (`grass.moved()`: see
  "Moving to the next hole").
- **Species** are rows of plain data (`species.ts`): height, leaf width, how
  the tip ends, splay, stiffness, clumping, colour and so on. The shaders
  name no species; they read the row. Nor need a row be a grass: `stem`
  makes its leaves round, stiff stems and `tussock` stands it in tussocks
  with open ground between, which together are a rush (`MORE_PLANTS.rush`,
  soft rush, for a marsh; the lab's "Soft rush" scene), and `flower` puts a
  rush's brown tuft of flowers on the side of some of its stems. Up to
  sixteen species (`MAX_SPECIES`). What a species costs is mostly its
  ground picture, 4 MB here and a third more on the graphics card, and the
  grass keeps as many as it is given species; `speciesMap` keeps a channel
  to each row its map may hold (`rows`), four to a layer of one array texture.
- **Style** (`grass.style`) is how it is drawn, apart from what it is.
- **Distance** (`options.distance` / `grass.distance`) lets a host switch each distance technique on or off (`frustumCull`, `horizonCull`, `grazingLod`, `horizonLod`, `hexGround`, `windSheen`—all on by default; `distance: false` turns all off):
  - `frustumCull` uses Gribb-Hartmann clip-space sphere culling in compute with extra room for nearby shadow casters.
  - `horizonCull`: 6-step heightfield ray occlusion culling behind hills and dunes.
  - `grazingLod`: denser silhouettes along ridges and faster ground fade when looking steeply down.
  - `horizonLod`: procedural 16-triangle horizon blade ring out to 84 m with constant-density handoff and sub-pixel tuft feathering.
  - `hexGround`: variance-preserving 3-tap simplex hex-tiling on distant ground (7–84 m) with zero extra texture bindings.
  - `windSheen`: analytical wind-tilted canopy reflectance and sheen waves on distant tall grass.
- **Transitions** (`options.transitions` / `grass.transitions`) exposes runtime shader uniforms for every distance border, sub-pixel fade, fine-to-tuft handoff (`tuftStart`, `tuftFull`, `tuftMinDist`, `unseenTufts`, `tuftWidthScale`, `tuftMinWidth`, `tuftShadeMatch`, and `tuftShare`: how many of the tufts are drawn, `0.15` to `1`, those left broader for the ones left out), radial falloff (`reachScale`, `falloffPower`), ground relief/shade curve (`groundShadeLift`, `groundDetailTo`, `groundGrainTo`), the ground's marched relief (`groundMarch`, `groundShadow`, `groundGraze`: see "A ground with relief"), horizon crossfade (`horizonStart`, `horizonEnd`), and stand border ramp (`edgeRamp`, `edgeBlendScale`).
- **Presets** (`GRASS_PRESETS`, `applyPreset(grass, preset)`) set some of `grass.look` and `grass.transitions` for a kind of machine, the rest left as it is:
  - `desktop`: every plant, leaf shadows, and the ground's pile marched with its own shadows.
  - `phone`: half the plants (broader), no leaf shadows, the fine leaves to 0.8 of their reach, and the ground's pile marched, so the ground between the plants stands as leaves where they are left out. On an M3 Max, rough seen crouched, it draws in about a third of the desktop's time; standing, where the leaves cost less to begin with, about nine tenths. It is as bright as the desktop within a few percent standing, crouched or looking down (crouched in a sparse tall stand, fescue in seed, a tenth darker), and as still when the eye moves. Where fewer plants are drawn (`look.amount` under 1) a fine leaf's foot is coloured as the whole stand's leaves are seen where they hide each other (a few leaves hide little, and their dark feet showing were a darker field), and the near ground's pile, marched, is lit as leaves' tips where the sight line meets it high up.
- **Light and wind** (`grass.environment`) are the host's to set.
- **The ground** is the host's mesh. `grass.groundColor(xz)` and
  `grass.light(normal)` give it the colour and light the grass takes, so the
  two are one colour and nothing shows where the leaves thin out.

## Heights of cut

`TURF_SPECIES` are a golf course's surfaces at heights in real use:

| Surface | Here | In use |
| --- | --- | --- |
| Green | 3.2 mm | 2.3 to 3.2 mm at US championships, 3.5 to 4.5 mm at Opens, 4 to 7 mm UK summer play |
| Collar | 8 mm | 6 to 9 mm at championships, 10 to 12 mm everyday; about 1.2 m wide |
| Fairway | 11 mm | 8 to 12 mm at championships, 9 to 13 mm US, 14 to 19 mm UK |
| First cut | 32 mm | 25 to 35 mm, one mower's pass (about 2 m) to 4 m wide |
| Rough | 64 mm | about 64 mm for member play, 76 to 89 mm at a US Open, 100 mm UK |
| Deep rough | 125 mm | 100 to 150 mm |
| Fescue in seed | 30 cm | 15 to 30 cm standing, unmown or cut once a year |
| Hay meadow | 60 cm | 50 cm to 1 m before the cut |

From STRI and European Tour guidance, the USGA's fairway article, and
championship set-up sheets (GCSAA, Oakmont, the Open venues). Each mown band
is a separate mower at a fixed height, so its edges are steps
(`edgeBlend` 0); rough into native grass is not kept, and is not sharp.

## Other courses' grasses

`GRASSES` holds every species here by a name, and a host makes its own list
from it, as a course has the grasses it has: `TURF_SPECIES` (a cool, wet
parkland's: bent greens, rye fairways), `MORE_TURF` (a bermuda fairway, a
bluegrass lawn), `MORE_PLANTS` (soft rush) and `MORE_GRASSES`:

| Name | What | Height |
| --- | --- | --- |
| `poaGreen` | A green gone over to annual meadow-grass: lighter, broader-leaved, seeding at a green's height, the bent left in it in darker patches | 3.2 mm |
| `kikuyuFairway`, `kikuyuRough` | Kikuyu, a warm coast's: a dense springy mat of broad stiff folded leaves | 13 mm, 50 mm |
| `fescueGreen`, `fescueFairway` | A links': fine fescue, needle-leaved, the densest turf, grey-green and browning on the crowns where it is not watered | 4.5 mm, 10 mm |
| `marram` | The dunes behind a links: rolled grey-green leaves in tussocks, many dead | 80 cm |

The lab's *A links*, *Marram on the dunes* and *Kikuyu on a warm coast*
show them. Their habit was set by eye, as the others' was. Kikuyu has its
own flowers, its stamens: white threads out of the mat after a mowing.
Marram carries its pale seed spikes on a few of its stems (`seedShare`,
the share of a species' stems in seed, which then stand a fifth over the
leaves) and stands in tussocks further apart than the field's clumps
(`clumpScale`, a multiple of `look.clumpSize`), with open ground between.

## Native grass, as mixes

Ground nobody mows but once a year is never one grass. `NATIVE_GRASSES`
holds the grasses such ground is made of, each as it stands in high
summer, gone to seed, with leaves and stems from the floras (Kew's
GrassBase, the Flora of New Zealand, Flora of Victoria, Flora of North
America):

| Name | What | Leaf |
| --- | --- | --- |
| `sheepsFescue` | Dry, thin, sandy and acid ground: bristle leaves in dense grey tufts with ground between | 0.3–0.6 mm |
| `commonBent` | Flat green leaves and a loose panicle of purplish-brown spikelets, a reddish haze in seed | 1–2.5 mm |
| `yorkshireFog` | A damp, rich meadow's: soft, hairy, pale grey-green leaves, pinkish panicles | 3–10 mm |
| `sweetVernal` | The first meadow grass to flower: a gold, spike-like panicle | 2–6.5 mm |
| `wavyHairGrass` | Acid heath: thread leaves in tufts, silvery-purple panicles on wavy branches | 0.3–0.6 mm |
| `creepingBent` | Left unmown on a wet or grazed coastal meadow, with red fescue: runners, flat leaves, a purplish panicle | 0.5–5 mm |
| `saltmarshRush` | A rush of coastal meadows the sea reaches in winter: wiry dark stems in loose tufts | stems |

A stand of several is a mix: one grass is the stand's body (its lead)
and the others grow in it in patches of their own sizes.
`mixedMap(source, mixes)` wraps a host's map: where the map says a mix's
lead, each member takes its share of the place in colonies about its
`patchSize` across, and the lead keeps the rest.

```ts
const map = mixedMap(fieldMap({ ... }), [
  // Row 8 is red fescue in seed; 9 sheep's fescue, 10 common bent: a links' rough.
  { species: 8, members: [{ species: 9, share: 0.3, patchSize: 1.5 }, { species: 10, share: 0.15, patchSize: 2 }] },
]);
```

The ground between a stand's stems is not the same everywhere: sand under
a links' thin fescue, peat on a heath, mud in a wet meadow.
`Species.soil` is what the ground's colour is multiplied by under that
species (the host's ground, under `groundShade`), so a mix's thin patches
can show their own soil.

A member may be `NO_GRASS` instead of a row: bare ground in patches,
where the host's own ground shows (sandy scrapes on a links, thin ground
on a heath).

The members are rows of their own in the species list, so a mix's flowers
are its members' (`Species.blooms`), up to four to each. A patch is part
of its stand: the place's distance to another stand stays the map's, so
tufts, flowers and a stand's straying edge are as they were, and two
grasses of a mix run into each other at a patch's edge as far as each
lets its edge stray (`edgeBlend`). A member costs nine looks at a hash for
every place the grass asks about.

A member's `chance` (that a square of its has a colony) may be given
instead of worked out from its share: a host whose physics plays the same
patches (bare ground a ball lies on) gives the physics' own number, so the
two have the very same colonies.

The colonies are worked out by plain arithmetic in `src/mixshare.ts`,
which the shaders' half follows step for step: `mixAt(mix, chances, x, z)`
says which grass grows at a place, and `test/mix.test.mjs` holds each
member to its share within two points. `mixChances` throws on a mix that
cannot be had: members taking more than the whole stand, or one wanting
more of what the members before it leave than its colonies can cover
(`mostCover`, about three fifths).

The habit and the colours were set by eye from the floras' words. A
grass's seed heads stand a fifth over its leaves, whatever the floras say
(wavy hair-grass's stems stand far over its leaves); how big the patches
of each grass are in a real stand was not found, and the sizes in the
example are guesses from how each spreads.

## Where the numbers come from

A species' leaf breadth and, for the grass nobody mows, its height are set
against these floras, which can be read and reused freely:

| Source | What | Terms |
| --- | --- | --- |
| [Flora of Australia](https://profiles.ala.org.au/opus/foa) | The turf grasses as they grow wild there: creeping bent, perennial rye, Kentucky bluegrass, annual meadow-grass, red fescue, bermuda; JSON for each | CC BY, © Commonwealth of Australia |
| A. S. Hitchcock, *Manual of the Grasses of the United States*, 2nd ed. (USDA, 1950), [Internet Archive](https://archive.org/details/manualofgrasseso200hitc_0) | Creeping bent, annual meadow-grass, American and European beachgrass | Public domain (a US government work) |
| *Flora Iberica* XVII and XIX(II), through [Plazi](https://tb.plazi.org) | Marram, kikuyu, soft rush | Plazi publishes its treatments as CC0 |
| Wessapak et al., Cenchrus in Thailand, *PhytoKeys* 234 (2023) | Kikuyu | CC BY |

Each species' note in `species.ts` gives the figures it was set against.
A mown grass is drawn at the narrow end of its range, as a mown leaf is.
The floras give no petal counts or flower sizes in a form that can be
reused, so the flowers' are from the floras' prose (Stace; Clapham, Tutin
and Moore). How a leaf leans, droops and twists is not measured anywhere
here: it was set by eye.

## Where its light and wind come from

- **Light lost in the stand.** Roots are as dark as exp(-K L) makes them
  (Monsi and Saeki), with the leaf area index from measured mown turf (Lee
  et al. 2011) and K from the sun's height (Campbell and Norman 1998).
  `look.depth` sets how far that is followed over a species' own
  `rootShade`; it is half by default, by eye.
- **A leaf's shine** is white, Fresnel-weighted and narrower along the leaf
  than across (roughness 0.18 and 0.46, from wheat leaves: Comar et al.).
  **Light through it** follows Barre-Brisebois and Bouchard (GDC 2011).
- **Wind.** A two-scale gust field scrolled downwind, as Sucker Punch
  describe for Ghost of Tsushima (GDC 2021); over it every leaf swings in a small figure of eight, which
  Guerrilla found is most of what reads as wind (Sanders, GDC 2018).
- **Patches.** A species can have part of its ground in patches of another
  colour and height (`patch`, `patchSize`, `patchTint`, `patchTall`):
  annual meadow-grass in a bent green, green left in a parched lawn. They
  are a tint and a height, not other plants: no clover leaf is drawn.
  `patchKind` says which of three things they are. Colonies: discs grown
  out from where a plant landed, many small and few large, alike within
  and each a little unlike the next, gathered in drifts, with seedlings
  about them (annual meadow-grass on greens was measured at 10 cm to 2.5 m
  across, 50 cm on average: Poole and Johnston, WSU). Runners: the same for
  a plant that spreads by its runners and hardly by seed, so no seedlings
  (creeping bent in a meadow-grass green, white clover). Blotches: odd
  shapes with hazy edges, as drought makes. A colony's edge is ragged at a
  few runners' breadth, and no colony is cut off by the grid it is placed
  on.
  Where patches get in follows the lie of the ground (`patchSite`, below)
  and `patchEdge`: towards the stand's edge and into the trees' shade, as
  annual meadow-grass comes into a bent green from the collar and takes the
  shaded ground first (USGA), or away from them, as the bent left in a
  meadow-grass green holds out in the open middle.
- **Strains.** A green is not one plant: a bent sown from seed bred of a
  few parents, or a green grown over by many strains of annual
  meadow-grass, comes to be a quilt of touching patches each a shade unlike
  the next (USGA: "a patchwork quilt"), most coming out of winter and going
  into it and hardly at all in summer. `mosaic` says how unlike (a share of
  the colour: two or three per cent, set by eye; five read as camouflage)
  and `mosaicSize` how broad; `look.strains` how much the season shows it.
  Where two strains meet the line is soft.
- **A dry spell.** `look.drought` browns the mown grass that is prone to
  it (`scorch`): small spots a hand to a foot across, gathered on the
  crowns, and a ring a mower's width in from the stand's edge, where the
  clean-up pass turns, as greens go first (USGA; K-State on localized dry
  spot). Straw, never bare. How dry a course is, is the host's to say.
- **The lie of the ground.** Where the map gives its `bounds`, each place
  is known as a crown (above the ground 2.5 m round it) or a hollow
  (below the ground 9 m round it). The grass is lusher in the hollows and
  paler on the crowns (`look.site`), and a species' patches take to one or
  the other (`patchSite`): meadow-grass to the wet, drought to the crowns.
  It is the ground's shape only: not shade, not which way a slope faces,
  not where the sprinklers reach.
- **Wild turf from a way off.** From about 8 m out, a species that is not
  mown (its tip not cut or square, and not laid by the roller while the
  field is mown) gets tussock clumps, drifts of dry thatch and hummock
  relief, so a far meadow does not read as lawn. `look.wild` (0..1,
  default 1) sets how strongly; a host whose ground already carries its
  own drift of colour turns it down or off (0), since the two patterns stack.
- **Mowing stripes** are off unless `look.mown` is set: then leaves are
  laid one way and back in passes (`mowStripes`). Nothing is painted: a
  stand of leaves that all face one way sends back light by how much of
  each face the sun strikes and the eye sees (single scattering in an
  oriented canopy, after Ross 1981), with a leaf's under face darker than
  its upper. So the stripes are strong from the air, faint from a stance
  on the fairway, and change with the sun and as the eye goes round.

- **Colour.** A species' colour is a leaf's, worked out with the PROSPECT-D
  leaf model (Feret et al. 2017): what a leaf holding so much chlorophyll
  sends back of sun and sky, as linear sRGB, every species at one
  brightness. A grass leaf sends back about half as much red as green and
  a quarter as much blue, which is a good deal more red than a green
  picked by eye, and what the photographs show too. Through a leaf comes
  as much green, nearly as much red and almost no blue, and the light
  through the leaves is tinted so. The chlorophyll per square centimetre
  is an estimate for each grass (38 to 60 ug): no source gives it species
  against species. A leaf's wax, which greys fescue and bluegrass, is not
  in the model: it is added as a little more light sent back, most of it
  blue, by estimate.

## Flowers

A species can have up to four flowers in it (`blooms`). Each names a
flower (`"daisy"`, `"buttercup"`, `"dandelion"`, `"clover"`,
`"speedwell"`, `"selfheal"`, `"kikuyu"`, `"oxeye"`, `"redClover"`,
`"catsear"`, `"knapweed"`, `"yarrow"`, `"harebell"`, `"birdsfoot"`,
`"plantain"`, the coast's `"thrift"`, `"seaAster"` and `"seaPlantain"`,
or one of the host's own, given as `flowers` when the grass
is made) and says how many to the square metre in the heart of one of its
colonies (`perM2`), the share of the stand's ground its colonies take
(`cover`), and where on the ground they take (`site`: creeping buttercup in
the wet hollows, cat's-ear on the dry banks, by the lie of the ground as a
species' patches go). A flower with `where: "patches"` grows only in the
species' patches, as white clover flowers where the clover is. Up to
sixteen kinds of flower are drawn at once.

Flowers grow as the plants of open grassland do, not evenly. Each flower
comes in colonies, a plant's runners or its own seed about where it took:
thickest at a centre and thinning out from it, some small and a few large
(`Flower.colony`, the radius most of one's flowers stand in, broad for a
creeper such as yarrow or white clover, small for one that only seeds near
itself). Ecologists draw clumped plants the same way (a Thomas cluster
process); no one has fitted one to these flowers, so the sizes are set from
how far each creeps in a year and how far seed falls (see `FLOWERS`). The colonies stand only where the ground suits that flower: a
slow noise of its own over some thirty metres, so one bank has it and the
next has none; the lie of the ground (`site`); and out of the trees' shade,
where a host says how much of the day's light a place goes without
(`world.shelter`; `Flower.light`, the least light it flowers in). A few
strays grow between colonies, and a flower's heads come up a few together,
from one plant. So most of a stand's
ground has none of a given flower and some has it thick. A flower stands
at its own height; in grass as tall as it is or taller it reaches up by up
to two fifths again, and no more, so a short flower in long grass is down
among the leaves.

A grass's seed heads (`seedShare`, the share of its stems in seed) come in
patches too: some ground a few metres across thick with heads and the next
with hardly one, and a slower swell over tens of metres; `seedShare` is
the share over the stand as a whole.

A `Flower` is plain data, as a species is: its form, how many petals, how
long and broad, how far they rise from flat (or, below nothing, hang), the
centre's breadth and how tall it is, how tall it stands, two colours. The
forms: a disc, petals about a centre (a daisy; with lift, a clover's ball;
with a tall centre, a knapweed's brush over its dark knob; hanging, a
grass's stamens); a spike, florets up a core (selfheal, plantain); an
umbel, florets over a low domed top (yarrow; a few large ones, a trefoil's
pea flowers); a bell, a cup that hangs from its stalk (harebell). Each is
as near as so few surfaces come: a pea flower is a cupped petal, a stalk has
no branches or leaves, and heather, a shrub, is not a flower in grass.

Within a few strides of the eye a flower is its petals, its centre and its
stalk; from there to about nineteen metres it is a dot of its colour, and
beyond that nothing. It nods in the wind and is lit and shaded as the
grass about it is, but not tinted as the grass is to match its ground: a
host that puts its ground's colours in `world.tint` gives the light alone
as `world.light`, which flowers take. `look.blooms = false` draws none.
Where each place has a flower, and which, is worked out once a frame in a
compute pass, which passes over the places that cannot have one or could
not be seen (no flowers in the species, too near or too far for the
square, behind the eye) before the colonies are looked for, and the
flowers are drawn without the empty places: `stats.flowersDrawn` says how
many, when `grass.countDrawn` is asked. In `TURF_SPECIES` the mown surfaces, the rough among them,
have none: a course keeps them clear. The deep rough has cat's-ear,
bird's-foot trefoil, ox-eye daisies and creeping buttercup; the fescue
cat's-ear, ox-eye daisies, harebells and yarrow; the meadow buttercups, red
clover, ox-eye daisies and knapweed. A lawn (`MORE_TURF.bluegrass`) has
daisies, clover and speedwell. Which grow where is from the floras; how
many was set by eye.

Not done: a ball or a foot does not flatten or hide a flower, flowers cast
no shadow, nothing flowers by the season (a host that has a date can
change `blooms`), and a daisy's thirty-odd rays are drawn as sixteen.

The way a head is built, each petal a small curved surface with nearer
and further drawings of it, follows
[Inkwell's WebGPU flower field](https://github.com/siliconjungle/inkwell-webgpu-flowers)
(MIT). None of its code or art is used.

## Things in the grass

`grass.setThings([{ x, y, z, radius, clear, keepSeen }])` tells the grass
what lies in it: up to four spheres (a ball, a stone). It takes one as turf
takes a resting ball: the leaves under it are pressed down and out, a leaf
that would cross it leans against it instead, touching it (it gives up as much
of its lean towards it as it must, and is pressed outward only if it still
crosses it), so the leaves in front stand at full height before its lower part
and there is no ring of air round it. No leaf goes through it, and the leaves
against it are held still in the wind. `clear` is a nest pressed round it. With
`keepSeen` the leaves crossing into the 3D sight wedge between the eye and
the thing are trimmed to that share of its height from the top down (`true`
is a half), while taller leaves along the corridor's sides part gently outward
over a staggered shoulder; leaves already under the sight line stay untouched,
and no plant is cut below the sphere's own underside (`y - radius`). Give
`keepSeen` a share, 0 to 1, and that much of the thing shows from its top
down (`0` leaves it hidden when grass stands over its top). The thing
itself is the host's to draw, and it casts no shadow on the grass yet.

A thing with `flat: true` is not a sphere but a place something stands
on, a foot: the grass there is pressed to a third of its height.

`grass.setTrail(points)` is where something has gone through the grass: the
grass is laid over along the track as the thing passes and is back up in
about a second, since dry grass keeps no track. Wet grass (`look.wet`, 0 to
1) is slower up and its leaves along the track are a little darker for some
minutes: a faint line, on the leaves only. A dew track as a green shows it
(dark through pale) is not drawn yet.

The grass remembers what went through it: a grid of 4 cm cells over the 30 m
about the eye, wrapping round as the eye moves (after bevy-grass's trample
buffer). Each frame one pass fades every cell at the grass's own pace and
stamps in the trail and anything standing on the grass (`flat`), so a track
and a footprint stay after the points and the foot are gone: crushed and
laid over until the grass is back up, wiped of its wet for some minutes. A
plant reads four cells, however many things went through; the pass costs
about 0.15 ms a frame. A track further than 15 m or so from the eye is let
go. `grass.setStir({ x, z, dx, dz })` is a
stir of the air at a place, a club swung through: the grass within a
stride is pushed out and along.

A ball's lie in rough is how much of it stands above the grass: the grass
holds it up. `standTop(species)` gives where the stand's cover sits above
the ground (`Species.height`), and `thingMiddleFor(grassTall, radius, showing)`
gives the height of its middle above the ground for a share `showing` of it
to stand above grass that tall. Set `heightCap: true` on a `Species` when
`Species.height` should act as a strict ceiling (with variation falling below
the top so no leaf ends above it) rather than a nominal middle. No two plants
are the same height, so at any one place it is that give or take a few
millimetres. The lab's "A ball in the grass" panel sets it.

## In a host

From npm, alongside the host's own `three` (a peer, r187):

```bash
pnpm add webgpu-grass three@^0.187.0
```

The package holds compiled JavaScript and type declarations (`lib/`), and
its exports name `three/webgpu` and `three/tsl` only, so any bundler takes
it. Add `@types/three` for its types. Inside the workspace, the package
still resolves to its TypeScript source. The smallest working host is
[examples/grass-patch](../../examples/grass-patch), and `pnpm consumer:grass`
checks it against the packed tarball. With other libraries: [examples/grass-under-trees](../../examples/grass-under-trees) and [examples/woodland-by-hand](../../examples/woodland-by-hand), and the reading order in the [workspace README](../../README.md#reading-order).

What stands over the grass and is not grass is the host's to tell it, as
`createGrass({ ..., world })`: functions of a place, any of them left
out.

- `world.sun(xz)`: how much of the sun reaches the place, 0 to 1. A
  cloud's shadow, a tree's. The sky still lights it.
- `world.sky(xz)`: how much of the sky it sees, 0 to 1. Under a crown, in
  a hollow.
- `world.tint(xz)`: what the grass's colour is multiplied by. Wet grass.
- `world.wear(xz)` returns the fraction of short cut turf lost at that
  point, from 0 (intact) to 1 (bare). Living Fields uses it to shorten
  blades and expose `look.bare` on `groundColor`. On a custom surface
  `groundShade` fades out the grass shading there and the host supplies
  the soil colour. See `lab/turf.ts` for an example.
- `world.wearColor(xz, wear, soil, dx, dy)` optionally replaces that
  exposed soil on `groundColor`. Return linear RGB before shadows and
  lighting. Use the supplied world-space screen derivatives for any
  texture sampling inside the wear branch. See `lab/materials.ts`.
- `world.groundLight(row, uv, dx, dy, axis, toEye, slope)` can change
  the lighting multiplier of a nearby ground picture. Each tile copy
  gets its own UV after parallax, texture gradients and U axis in world
  XZ. Use explicit gradients for reads. `toEye` is the unnormalised
  direction toward the camera. Return `slope` for the standard lighting.
- `world.light(xz)`: what a flower's colour is multiplied by: the light's
  part of `tint` (shade, the wet), without what makes a leaf the colour of
  its ground. Not given, flowers take `tint`.
- `world.shelter(xz)`: how much of the day's light the place goes without,
  0 open to 1 under a closed crown, for what grows there: a flower flowers
  less the less light it has (by 0.72 for each tenth lost, as meadow herbs
  at a forest's edge do) and not at all below its least (`Flower.light`).
  It should not move with the sun or the leaves' sway.
- `world.air(colour, at)`: the air between a leaf and the eye, for a host
  with haze of its own: the colour that reaches the eye.

The shaders call them in compute passes, vertex shaders and fragment shaders, so
a texture in one is looked up at a set level. The lab's "clouds' shadows"
is one: twenty lines in `lab/main.ts`.

A host that draws its own ground under the grass, in its own colours,
multiplies that colour by `grass.groundShade(xz)`: what the stand does to
the ground under it (dark between the leaves near the eye, the stand's
mean where the leaves are too far off to draw, its picture from above,
its patches, the grass's own shade). It takes the host's colour to be the
stand's as a whole, so give each species that colour over
`standTone(species)` for its leaves. The lab's `?hostground` draws its
ground this way.

### What `groundShade` binds

A shader stage has sixteen sampled textures (and sixteen samplers) on any
machine, and `groundShade` takes some of the host's ground shader's. It
binds four textures and four samplers, however many species there are and
whichever distance techniques are on (`test/wgsl.test.ts` holds it to that):

- the species map: `speciesMap` keeps all its rows in one array texture, so
  16 species are one binding as 3 are. (A `fieldMap` binds the host's own
  field textures, one each; `mixedMap` adds none.)
- the grass's tiling noise: none of its own if the host gives the noise its
  ground already looks up, as `createGrass({ noise })`, which makes it three.
- the canopy's picture (the stand's height about the place, for its shade).
- the ground's pictures: one array texture, a layer to a species.

The distance techniques add none. `hexGround`, the hex-tiling of the far
ground, reads the ground's pictures again, which is the same binding, and
`windSheen` reads only the noise. They are switched by a uniform, so the
shader and its bindings are the same with them on or off; what turning them
off saves is their work, not a binding. A host switches them when it makes
the grass, `createGrass({ distance: { hexGround: false, windSheen: false } })`
(or `distance: false` for every distance technique), or later on
`grass.distance` (`grass.distance.hexGround = false`). The host's `world`
functions are not called in `groundShade` (the light on its ground is the
host's), but a `mow` source of its own is, with whatever it looks up
(`mowStripes` looks up none). `groundColor`, the grass's own ground, binds
two more: the leaves' shadow picture and the near canopy's.

The leaves are thickest about the eye and thin out from it. A picture of
something on the ground some way off (a ball at a golfer's feet, seen from
four metres behind) wants them about the thing instead:
`grass.update(renderer, camera, time, { x, y, z, focus: true })`.

A course that already keeps a field for each of its surfaces has its map
already. `fieldMap({ fields, species, x0, z0, width, depth, edgePerLead })`
takes those textures, a channel to a surface, and says which species each
channel is: a place belongs to the surface whose field is highest there.
`speciesMap`, for a plain grid of species numbers, is the same thing with
the fields made for you.

### Moving to the next hole

A grass made anew builds every material and compute pass again, and the
renderer compiles their shaders again: 38 node graphs and 50 shader modules
in the lab, 5.9 s until each of three views has been drawn once (10.8 s with
the processor slowed four times, as a phone's is). A host that goes from one
scene to the next (a game's next hole) keeps the grass and moves it there
instead: nothing is built and nothing compiled, and the same three views are
drawn in 1.5 s (2.3 s slowed four times), most of that the frames
themselves. Measured with `lab/holes.html` (below).

First point the sources the grass was made with at the new ground, then
call `grass.moved()`:

```ts
height.set(nextGrid);            // heightGrid: the new hole's heights
map.moveTo(nextMap);             // speciesMap: its map (or fieldMap's set, with its fields)
grass.moved({ species });        // the new list, if it changed (as setSpecies)
```

- `heightGrid(grid, room?)` returns a source with `set(grid)`: the new
  grid's posts go into the same buffer, so it may have no more than the
  first grid's, or `room` if given.
- `speciesMap(map, rows)` returns a source with `moveTo(map)`: more or fewer
  cells and anywhere, but cells as wide as the first map's.
- `fieldMap(fields)` returns a source with `set(fields)`: as many textures,
  each of the same kind as the one it replaces, with the same species to
  the same channels; where they lie and `edgePerLead` may change.
- `mixedMap` says where its source is now (`bounds`), and `mowStripes` is
  set as it always was (`heading`, `width`, `x`, `z`).

A host's own source moves the same way: what changes from hole to hole is
in its uniforms, its buffers and the `value` of its texture nodes (a
texture node's copies, made by `.level()`, `.depth()` and the like, follow
it). A JavaScript number written into a node, where a uniform would do, is
part of the shader's code: changed, it is another shader, compiled again.
That goes for the host's `world` functions and its ground's material too.
A host's map whose `bounds` move says so with a getter, not a copy.

`moved()` makes the grass as one made there: it forgets what went through
it and what lies in it (as `setTrail([])`, `setThings([])`, `setStir(null)`,
`setForces([])`), starts the wind's running totals again, and draws its
picture of how tall it stands again, over the map's `bounds` as they are
now. It keeps its settings (`look`, `style`, `environment`, `show`,
`distance`, `transitions`), its leaf pictures and its ground layers: a
row's layer is of the species in it, and needs baking again only if that
species changed (see below). A host's ground material that reads
`groundShade` or `groundColor` is kept too, and compiles nothing either.

What cannot move, being in the grass's shaders: whether the map has
`bounds` (`moved` throws if that changes), its `edgeReach`, whether it is a
`mixedMap` and of which mixes, the `mow` and `world` the grass was made
with, `layers` and `noise`. A new list of species changes nothing compiled
unless it changes whether any species wears a cut-out leaf picture
(`textureCutout`): then the far tufts' materials are built again.

`lab/holes.html` is the bench: hole A, then hole B, either with a new grass
for B (`?mode=fresh`) or the same grass moved (`?mode=moved`), three views of
each, with the renderer's node builds, shader modules and pipelines counted
while B is set up and drawn. Run it headless with
`node tools/grounds.mjs <dev server> "mode=moved" --page holes --shots <dir>`
(`--cpu 4` slows the processor), and compare two runs' pictures with
`node tools/pngdiff.mjs <dir> <dir>`. A moved grass's pictures of B are the
new grass's but for a few dozen pixels in 518,400 (the order leaves are
drawn in, which two runs of either mode differ by as much); `&tweak=1`, one
species a shade lighter, changes 2% to 80% of them.

### What the graphics card compiles

A grass asks for eleven pipelines: five compute passes (the track, the
draws' emptying, the flowers' places, the fine squares' leaves and the far
squares' tufts) and six render pipelines (the folded leaves of the nearest
squares, the flat leaves of the others, the tufts, the near flowers, the far
flowers, and the leaves' shadow), some 620 KB of WGSL. The squares of a form
share one compute pass, dispatched over the squares drawn that frame, and
the squares drawn alike share one shader: a square's own numbers (its cells,
spacing, range, where its stretch of the buffers starts) are rows of a
uniform table, and the leaves come from storage buffers, not numbers written
into each square's copy of the code. Before 0.2.5 a grass asked for 33, some
2.7 MB (36, 3.4 MB, on a phone), most of them the same code with another
number in it. `test/pipelines.test.ts` pins this; `lab/compile.html`
(`node tools/grounds.mjs <dev server> "shadows=1" --page compile`) counts the
pipelines with their sizes and times their compiling one at a time, and
`node --experimental-strip-types tools/compute-sizes.ts` gives the compute
passes' WGSL without a GPU.

Since 0.2.6 the squares drawn alike are also drawn with one material: three
builds a shader's code from a material's nodes, and knows what it has built
by those nodes, not by the code they come to. While each square had a
material of its own, the seven squares of fine leaves were seven builds of
two shaders, some 80 ms each on a phone's processor at every load; now each
shader is built once. Which square a mesh draws is a uniform three sets for
each mesh as it draws it.

Since 0.2.7 the shaders are shorter, and the picture the same (but for a
level or two of colour on one pixel in ten thousand of the ground under the
leaves, from the ground pictures' leaves). What a shader did over a few cells
or steps (the strains' nine cells, the colonies' three sizes, the five steps
towards the sun through the canopy, the sky's four sides, the canopy's two
rings of heights) is a loop in it, not written out once for each; and the
values a branch needs are worked out before it, not again inside each branch.
For a golf hole's six grasses: the shading's share of a host's ground
(`groundShade`) is 63 KB of WGSL where it was 81, the tufts' and the fine
leaves' compute passes 59 and 63 KB where they were 90 and 92, the flowers'
places 31 where 38, the canopy's picture 11 where 24, the ground pictures'
leaves 43 where 64 and the far tufts' 48 where 71. On a phone a shader takes
some 12 ms a kilobyte to compile, so this should be a second or more of
loading.

A host can also have the compute passes made while it loads, not at the first
frame: `grass.prepare(renderer)` asks the renderer for all five
(`compileComputeAsync`), and runs none. Called again, or never, nothing
changes but when they are made; after `dispose` it does nothing.

```ts
await Promise.all([renderer.compileAsync(scene, camera), grass.prepare(renderer), ...rows.map((row) => grass.bakeGround(renderer, row))]);
```

On the graphics card the grass keeps what it draws with and no more, also
since 0.2.6. The sun's picture for the leaves' shadows is depth alone: the
colour picture three makes beside one unless told not to was 16 MB to each of
its two targets, and nothing read it. Both are there only while shadows are
drawn: with `look.leafShadows` off, or no sun, the lookup reads a picture of
one pixel and the targets' own are let go (before, a grass that never drew a
shadow still held one target, 32 MB). And what the ground pictures are made
with keeps its shader and lets go of the pictures it draws into, 20 MB, once
those asked for are made; three makes them again for the next.

The buffers only the card writes (each plant's lean, shape, colour and place,
and the track grid) are made on the page with no array of their own. Before
0.2.6 each was made with its whole array of zeros, which was dropped unread
at once for the zeros three is handed when it puts the buffer on the card:
66 MB made for nothing at every load of two forms and the grid.

### Carrying the ground over

A host that makes a new grass for each scene (a game's next hole, say,
where it does not move the one it has) need not bake the same ground layers
again. Until a species' `bakeGround` lands,
its ground is flat: the first frames show smooth ground and thin-looking
grass, which then jumps to the relief. In the lab, a view drawn without its
layers has 40% of its pixels off by more than 8 from the same view with
them.

`await grass.readGroundLayer(row)` gives a copy of a species' layer,
`GROUND_LAYER_SIZE` (1,024) texels square, sRGB in red, green and blue and
in alpha how high the pile stands, or `null` while the row has none: read
back from the graphics card, which has it, for the host to keep. (Since
0.2.4 the grass keeps no copy of its own once the card has a layer, 4 MB a
species. `grass.groundLayer(row)` gives one at once only while it has it,
which is with `createGrass({ keepGroundLayers: true })`: then `bakeGround`
reads its layer back in the background, as every grass did before. Since
0.2.5 the texture starts empty on the graphics card, nothing sent to it:
before, every layer was sent grey first, and three sends a layered texture
a layer at a time, handing each the whole array, so eight species' 32 MB
went as 256.)
`grass.setGroundLayer(row, pixels)` puts one in, at once: it is drawn from
the next frame on, with nothing read back from the graphics card in
between. So a host reads the layers it baked and hands them to the next
grass before its first frame:

```ts
// Before the old grass goes: what it baked, by species.
const kept = new Map(await Promise.all(species.map(async (sp, row) => [sp.name, await grass.readGroundLayer(row)] as const)));
grass.dispose();

// The new one, before its first frame.
const next = createGrass({ ...options, species });
species.forEach((sp, row) => {
  const layer = kept.get(sp.name);
  if (layer) next.setGroundLayer(row, layer);
  else void next.bakeGround(renderer, row);
});
```

A layer is what the bake made when it was made. It is the very layer a new
bake would make (byte for byte, measured in the lab) only while what the
bake reads is the same:

- the species in that row, every trait, and the row itself, which seeds
  where its leaves lie (so carry a layer to the same row, or bake that row
  again);
- the leaf picture it wears (`setLeafTextures`);
- the light it was baked in: `environment.sunTint`, `shadeTint` and `sun`;
- `look.brightest`, `look.depth` and `style`.

Nothing else changes it. `look.strains`, `look.drought`, `look.mown`,
`look.wet` and the rest of `look` are drawn over the layer, not baked into
it, and neither the wind nor the time is read. A host that changes the
light between scenes (a sun lower in the evening) and carries the layers
over keeps the light they were baked in: close, but not the same as a new
bake. In the lab, halving `sunTint` darkens a layer by a fifth, and a sun
nearly on the horizon by 2%.

## What it does not do yet

- **Light.** Leaves are unlit materials, coloured in the compute pass by a
  sun tint and a shade tint. three's own lights and shadows do nothing to
  them, and they cast no shadow.
- **Borders from the host's own shapes.** `speciesMap` smooths a grid of
  species numbers into a field for each species and puts the border where
  two are equal, so a painted grid gives clean lines that cut its corners.
  It rounds away anything narrower than three or four cells, and a corner
  is as round as the smoothing. A host with exact outlines (a course's
  distance fields) still wants a source of its own.
- **Height across a border.** Each stand is full height up to its line; the
  game raises rough out of semi-rough over a stride.
- **Things in the grass.** A ball, feet and a trail press it, and the grass
  remembers them (see "Things in the grass"). The host supplies shadows.
  The lab uses `world.sun` and `world.sky` for the ball's shadow and
  contact darkening on both the ground and the blades (`lab/ball.ts`).
  Only the fine leaves are kept out of a thing and pressed by it
  (`amongThings`, `outOfThings` and `pressedAt` run only for them); the
  tufts beyond them stand through it. A host whose tufts start near the eye
  (the game's begin 1.5 m out) can see leaves through a ball. This is from
  reading the code; it has not yet been matched to a picture.
- **Mowing beyond straight passes.** `mowStripes` is passes side by side,
  there and back. A species says how far the mower lays it over
  (`Species.lay`); laid grass leans that way, and it and the ground under it
  are lighter seen along the lay and darker against it, so the stripes
  change places as the eye goes round them. For a cleanup pass around
  an edge or a different heading on each cut, a host can use the
  species row passed to `MowSource.sample(xz, row)`. The lab's
  `courseMower` shows how to combine straight and curved passes.
- **A ground with relief.** Each species has a picture of what lies on its
  ground, seen from straight above, which shows between the leaves and
  fades to the species' plain colour with distance. `grass.bakeGround`
  makes it from the species' own leaves (the lab does, again whenever a
  species changes). Every picture asked for in the same task is made
  together, on the graphics card, with one shader for all the species: a
  course's fifteen in 0.08 s on a warm page and 0.13 s on a new one (M3
  Max, `lab/grounds.html`), none of it a long task on the page's thread.
  `grass.setGroundPicture` takes a photograph instead,
  and `grass.readGroundLayer` and `setGroundLayer` carry a baked one to
  another grass ("Carrying the ground over").
  Only its light and dark are used. A baked picture carries how high each
  of its leaves stands, and from that is seen with parallax and lit by its
  slope to the sun (`look.relief`); a photograph brings no heights, so
  what is lighter in it is taken to stand higher. By default the line of
  sight is taken to meet the pile where it meets the height at the flat
  place, one lookup: right while the shift is a few of the picture's
  pixels, a green's, but from the rough up it is many leaves wide and the
  ground shimmers as the eye moves a fraction of a pixel.
  `transitions.groundMarch` follows the sight line down through the pile
  instead (parallax occlusion mapping: steps a picture's level apart,
  fewer further off, the meeting narrowed between the last two), and the
  pile stands as leaves and holds still (`lab/relief.html`).
  `groundShadow` adds what the pile hides from the sun. Off by default;
  the presets turn it on. It has no shadows of its
  own, it repeats every `groundTile`, and at 1,024 pixels to the tile it
  is a blur from a few centimetres off.
- **A leaf's cross-section.** A leaf bends in an arc and keeps its length.
  The leaves nearest the eye (the three near squares, and a specimen) are
  folded along the rib in their geometry, each half facing its own way
  (`look.fold`); further off a leaf is a flat strip, where it is too
  small in the picture for the fold to show.
- **How far leaves are drawn.** A leaf is drawn while it is most of a pixel
  wide in the picture and not once it is a third of one
  (`look.leafPixels`). The squares' reach follows that in one step only:
  a wider square of leaves (`layers.wide`, to 18 m) is drawn as far as
  the broadest species' leaf is still half a pixel wide beyond the
  others' 9 m, and not at all on a small picture or for a fine-leaved
  grass. It is chosen by the broadest species in the table, not by what
  grows in view, and beyond 18 m the leaves end whatever the display.
  `grass.countDrawn` says how many plants a frame drew.
- **The far tufts.** Beyond its leaves a tufted stand is drawn as tufts
  (`layers.far`, to 48 m), and an unmown one from 4 cm tall also where
  its own leaves are too thin to be seen nearer. A tuft is eight broad
  blades standing for a bunch of leaves: three of its species' leaves
  broad, and never narrower than 5.5 mm, so a fine fescue's tufts stand
  for its many leaves by breadth, not by number. That is coarser than the
  stand it stands for; fewer are kept further off and from higher up, each
  broadened for those left out (to three times); and over the last part of
  their range they take the ground's flat colour as the ground takes the
  stand's. From high overhead a stand of them shows as small stars.
- **Rushes, brush.** Left in the game.
- **Thin leaves on a see-through canvas.** A leaf thinner than a pixel is
  drawn a pixel wide and that much see-through (alpha to coverage, where
  the picture has several samples to a pixel), so far grass thins and does
  not fatten. That writes alpha below one into the picture: on a canvas
  that keeps its alpha the page behind shows through as pale flecks,
  worst in a band where a square of leaves thins out. The host's renderer
  must be opaque (`alpha: false`), as the lab's is. With four samples the
  thinning is coarse, and soft on a small picture.
- **Leaf pictures at a distance.** They have no smaller copies: their detail
  fades out by nine metres, and a cut-out's outline flickers far off. There
  are no normal maps, and the pictures share sixteen layers of 64 by 256.
- **A map that changes.** The grass keeps a picture of how tall it stands
  over the map's ground, for its shadows and the lie of the ground. It is
  drawn again when the species change, and when the host says the map has
  (`grass.mapChanged()`); otherwise only every 600 frames. Its texels are
  about a metre over a golf hole's ground, so a second picture 64 m across
  (12 cm to a texel) follows the eye, for the leaves' and flowers' shadows
  within it; a host's ground keeps to the whole one (its shader has no
  texture to spare).
- **Shadows from anything but grass.** The grass keeps a picture of how
  tall it stands over the map's ground (if the map says what ground it
  covers), and leaves and ground look a little way towards the sun in it:
  taller grass shades shorter grass and bare ground on the side away from
  the sun, and takes some of the sky from what stands beside it. It knows
  nothing of the terrain's own slopes, of trees or of a golfer: there is no
  way yet for a host to hand in its own shadows, and three's lights and
  shadow maps still do nothing here. The shadow is five steps long (1.2 m),
  so the tallest grass at the lowest sun is cut short.
- **A specimen's wind.** It sways on a plain sine, not the field's gusts.
- **Cost on anything but one machine.** *Measure* in the lab times the
  graphics card's own passes over five fixed views. On an Apple M-series
  laptop at 2,048 by 1,536, a frame of grass and ground is 7 to 13 ms:
  under 1 ms of compute, about 2 ms of ground, the rest leaves. Two runs
  differ by up to a fifth. Only plants that grow and are in view are drawn
  (the compute pass compacts them and counts them into the draw's own
  arguments), which took a fifth to a third off the heavier views; what
  is left is mostly the drawing of leaves that are seen. No phone and no
  other card has been measured.
- **The near squares' leaves.** Close to the ground three finer squares of
  leaves switch on (2, 5 and 10 mm apart, a mown sward's own density) and
  off again as the eye rises. A species' density above 1 (more leaves to
  a plant) shows only in them.
- **Any eye.** The squares of fine leaves were tuned for an eye a metre and
  a half up. Lower, the host must aim them at the foreground (`lookAt`), as
  the lab does; inside grass taller than the eye it is a thicket of broad
  leaves.
- **The game.** Couch Golf Club draws its grass with this on its WebGPU
  renderer, pinned to a commit. Its standard renderer, and phones, still
  draw the game's own.

`STARTER_SPECIES` are the game's surfaces turned into rows, and a hay
meadow. `TURF_SPECIES`, which the lab starts from, are a golf course's eight surfaces
(creeping bent, perennial rye as fairway and as rough, red fescue, fescue
in seed, a hay meadow, bermuda, Kentucky bluegrass): their mowing heights
and leaf widths are the species' own, their colour is a leaf's by the leaf
model above, and their habit was set by eye beside photographs of the real
grass. The habit is a likeness, not a measurement: no leaf was measured
from a photograph. The photographs are
not here (their licences are not this one's): put your own in
`lab/reference/` with a `list.ts` (see `lab/reference.ts`; the folder is
ignored by git) and *Photo* on the bar shows each beside its species.

## Licence

MIT (`LICENSE`).
