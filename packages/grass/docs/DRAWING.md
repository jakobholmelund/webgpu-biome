# How the grass is drawn

What each drawing option does, how to switch it, and what it needs. The measurements behind them are in [LIVING_FIELDS.md](../LIVING_FIELDS.md). Back to the [README](../README.md).

- [Living Fields](#living-fields)
- [Distance, transitions and presets](#distance-transitions-and-presets)
- [Living Rough](#living-rough)
- [Macro Realism](#macro-realism)
- [Mowing Edges](#mowing-edges)
- [Course Scale](#course-scale)
- [Ground Truth](#ground-truth)
- [Stillwater](#stillwater)
- [Where its light and wind come from](#where-its-light-and-wind-come-from)

## Living Fields

Living Fields is the fuller drawing: leaves that fold close to, growth in patches, seed heads, and cut turf that keeps its height. A project opts in when it makes the grass; the lab has it on, and `?living=off` shows the same view without it.

```ts
import { type GrassOptions, createGrass } from "webgpu-grass";

export function fullerGrass(options: GrassOptions) {
  const grass = createGrass({ ...options, livingFields: true });
  grass.look.growth = 0.8;
  return grass;
}
```

Each part can be switched off independently at construction. For example,
`livingFields: { seedHeads: false }` keeps adaptive blades and growth.
Omitting `livingFields` gives the plain drawing.

- **Adaptive blades** (`adaptiveBlades`) use a folded leaf where the rib
  can show. As a plant's projected leaf width falls through 6 to 3 pixels,
  its leaves switch from 20 triangles each to 6. Each root has a stable
  threshold in that range. The placement pass fills the same buffer from
  opposite ends for the two draws. Each near layer gets one extra indirect
  draw using the existing flat material. The plant budget stays the same.
- **Growth patterns** (`growth`) tie colour, straw, height and lean to
  patches fixed in world space. The leaves, tufts and ground share their
  colour changes. A slower noise field shifts the 6.1 m growth patches
  so their outlines vary across a stand in an aerial view. The Course Scale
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
  With leaf shadows enabled, fields containing short turf focus the existing 2048 × 2048 shadow map on a 1.28 m span when the camera is within 16 cm of the ground. Raising it to 50 cm or tilting it toward the ground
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
[benchmark and motion checks](../LIVING_FIELDS.md) for the measurements.

## Distance, transitions and presets

- **Distance** (`options.distance` / `grass.distance`) lets a host switch each distance technique on or off (`frustumCull`, `horizonCull`, `grazingLod`, `horizonLod`, `hexGround`, `windSheen`—all on by default; `distance: false` turns all off):
  - `frustumCull` uses Gribb-Hartmann clip-space sphere culling in compute with extra room for nearby shadow casters.
  - `horizonCull`: 6-step heightfield ray occlusion culling behind hills and dunes.
  - `grazingLod`: denser silhouettes along ridges and faster ground fade when looking steeply down.
  - `horizonLod`: procedural 16-triangle horizon blade ring out to 84 m with constant-density handoff and sub-pixel tuft feathering.
  - `hexGround`: variance-preserving 3-tap simplex hex-tiling on distant ground (7–84 m) with zero extra texture bindings.
  - `windSheen`: analytical wind-tilted canopy reflectance and sheen waves on distant tall grass.
- **Transitions** (`options.transitions` / `grass.transitions`) exposes runtime shader uniforms for every distance border, sub-pixel fade, fine-to-tuft handoff (`tuftStart`, `tuftFull`, `tuftMinDist`, `unseenTufts`, `tuftWidthScale`, `tuftMinWidth`, `tuftShadeMatch`, and `tuftShare`: how many of the tufts are drawn, `0.15` to `1`, those left broader for the ones left out), radial falloff (`reachScale`, `falloffPower`), ground relief/shade curve (`groundShadeLift`, `groundDetailTo`, `groundGrainTo`), the ground's marched relief (`groundMarch`, `groundShadow`, `groundGraze`: see [Limits](LIMITS.md), "A ground with relief"), horizon crossfade (`horizonStart`, `horizonEnd`), and stand border ramp (`edgeRamp`, `edgeBlendScale`).
- **Presets** (`GRASS_PRESETS`, `applyPreset(grass, preset)`) set some of `grass.look` and `grass.transitions` for a kind of machine, the rest left as it is:
  - `desktop`: every plant, leaf shadows, and the ground's pile marched with its own shadows.
  - `phone`: half the plants (broader), no leaf shadows, the fine leaves to 0.8 of their reach, and the ground's pile marched, so the ground between the plants stands as leaves where they are left out. It is the light setting, for a weak graphics card; no phone has been measured.

## Living Rough

A fuller mown rough of 4 to 10 cm, with a ground picture of its own.

Enable `livingFields: { livingRough: true }` in a host and call
`await grass.loadRoughMaterial()` during ground setup. Keep the
procedural ground if the optional download fails. Toggle
`grass.look.livingRough` at runtime. The blades use the existing
field passes and respond to `grass.look.wet`. The material uses one
additional texture array. The lower leaves blend into the normal
ground between 2.2 and 8 m. Short cuts and uncut stands retain
their existing profiles.

Living Rough varies the fade across fixed patches of grass. The fine
blades, tufts and ground use the same patch pattern. As more space
opens between shoots, their exposed roots take on some of the
colour of the upper leaves. The layers close about a resting object keep their original fade and shading.

In the middle distance, the surviving shoots lose contrast as
coverage falls. Tufts take over sooner on sparse rough. The ground
keeps a filtered grain through the far-ground cache's transition. Both
layers use the existing noise texture. The extra overlap can draw
more of the allocated plants, especially at low camera angles.
See the [distance checks](../LIVING_FIELDS.md#rough-at-distance).

The optional asset is a deflated pair of 512 × 512 RGBA8 layers.
To rebuild from two square overhead images, run
`node tools/pack-rough.mjs overhead-A.jpg overhead-B.jpg` with
ImageMagick installed. The fit assumes 50 cm patches. Colour
contrast estimates relief, normals, roughness and occlusion.

## Macro Realism

Use `livingFields: { macroRealism: true }` with `cutTurf` enabled.
This compiles extra detail into the folded near blades. The option starts on when compiled.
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
See [reference photos and measurements](../LIVING_FIELDS.md#macro-realism).

### Turf detail

Compile with `livingFields: { macroRealism: true, turfDetail: true }`.
Use `grass.look.turfDetail` at runtime. Macro Realism also works without it.

For close cuts the stable leaf length rank drives how far a shoot
leans over its neighbours. A few of the oldest blades narrow and
show as straw underneath the live leaves. The mower plane, population
and collision solver stay the same. Both flat and folded fine blades
share the arc, pigment and filtered highlights. Folded strips with
marked ribs spread their last pair of vertices into an uneven cut.
The extra shape fades in from 2.2 to 7 pixels across a leaf and out
from 42 cm to 1.05 m. The ground darkens in the gaps while real
blades cover it. Tuft and placement shaders are unchanged.

## Mowing Edges

Use `livingFields: { courseScale: true, mowingEdges: true }` with
the default cut turf and smooth transitions. The feature starts on
when compiled. Set `grass.look.mowingEdges` to switch it at runtime.
For comparisons, reset temporal history after toggling. Omit the option to leave its shaders out.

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
blade shadow maps remain independent. See the [lab measurements](../LIVING_FIELDS.md#mowing-edges).

## Course Scale

Course Scale keeps far mown ground sharp. Compile the scrolling turf cache and distance filters with
`livingFields: { courseScale: true }`. Leave `smoothTransitions` and
`cutTurf` enabled. Ground Truth, Stillwater and Canopy are independent.
The grass starts with `grass.look.courseScale` enabled when compiled.
For a runtime comparison change that boolean and reset any temporal
history. Omit the option entirely to avoid the extra shader paths
and texture bindings.

To break up repeating turf, add `stochasticGround: true` alongside
`courseScale: true`. The fine textures share a small offset anchored
to the ground, including where the close surface fades into the cache. Mower lanes, species edges and roots keep their original
coordinates. A broader tint fades in from 8 to 28 m. Both samples reuse
the existing noise texture. Toggle `grass.look.stochasticGround` to
skip the lookups at runtime, or omit the option at creation to leave
the extra code out of both ground shaders.

```ts
import { type GrassOptions, createGrass, mowStripes } from "webgpu-grass";

export function stripedLawn(options: GrassOptions) {
  const mow = mowStripes({ width: 1.55, heading: 32, pattern: "diamond" });
  const grass = createGrass({ ...options, mow, livingFields: { canopy: true, groundTruth: true, courseScale: true } });
  grass.look.mown = true;
  mow.pattern = "checkerboard"; // retains the former pass as a weaker grain
  return grass;
}
```

- **Clipmaps.** Four 704² fields cover squares 32, 144, 360 and
  864 metres across. Each holds premultiplied turf colour and
  coverage, plus lay, pressure and cut strength. Terrain, drainage
  and stand shade are reused across frames. The view, wet sheen,
  clouds and objects' shadows remain live. The detailed ground blends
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
  headland for turn marks. See the [lab mower](../lab/turf.ts) for an oval lawn, its cleanup pass and a curved strip.
- **Cut lines.** The supplied maps retain the runner-up species.
  Custom maps can return `neighbour` beside `species` and `edge`.
  With Course Scale enabled, adjacent stands with `cut` or `square` tips retain their
  own mowing heights right to the line, including mown rough. A blade's
  root determines which height applies. Individual leaves can lean
  across the cut. Wear, pressure and ordinary blade variation still
  affect their final height. The canopy's `edgeRamp` skips these pairs.
  For crisp curves set `grass.look.edgeWobble = 0`.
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

See the [Course Scale measurements](../LIVING_FIELDS.md#mowing-heights-at-cut-lines)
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
  occlusion as small blades thin out. The layer close about a resting object and near silhouettes keep their geometry.
- **Mowing.** Set `grass.look.mown = true` and use `mowStripes()`
  for terrain-following passes, overlapping edges and wheel pressure.
  A custom `MowSource.groom(xz, row, elevation)` can supply the
  lay vector in xy and pressure from 0 to 1 in z. Sources without it
  keep their usual lay. The lab shows how to follow an edge and mow across it in [turf.ts](../lab/turf.ts).
- **Microclimate.** Slope exposure, crowns and hollows influence
  colour, regrowth, wind response and dew. The patchy damage and
  thatch are procedural. Set `look.wet` and `look.drought` to control
  conditions. The drainage component uses the field map's bounds.
- **Lighting.** Cut blades gain backlit tips, green bounce near the
  roots, contact shade and narrower wet highlights. Nearby objects
  registered with `setThings` darken both shoots and ground.

See [paired timings and motion checks](../LIVING_FIELDS.md#ground-truth).

## Stillwater

Use one `createStillwater()` per full-window, standard WebGPU perspective
view with a finite far plane. Render the opaque scene through it after
updating the grass. Canopy is optional.

```ts
import type * as THREE from "three/webgpu";
import { type GrassOptions, createGrass, createStillwater } from "webgpu-grass";

export function steadyGrass(options: GrassOptions, renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const grass = createGrass({ ...options, livingFields: { stillwater: true } });
  scene.add(grass.object);
  const history = createStillwater();
  return function frame(seconds: number) {
    grass.update(renderer, camera, seconds);
    history.render(renderer, scene, camera);
  };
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

The density budget needs smooth transitions. It preserves the layers close about a resting object and keeps more plants on ridges and close to
objects. With cut turf enabled the same option supports short
pressure strokes, detailed enough for a trail narrower than the
trample grid. `grass.setImprints(strokes)` replaces the current list.
Each stroke starts at `x,z` and extends by `dx,dz`, with a rounded
end of `radius` metres. `at` and optional `duration` use the same
seconds as `grass.update`. Pressure and damage are fractions in 0–1.
While an object moves, extend its stroke up to its current position.

```ts
import type { Grass } from "webgpu-grass";

export const pressLine = (grass: Grass, x: number, z: number, seconds: number) =>
  grass.setImprints([{ x, z, dx: 0.24, dz: 0, radius: 0.009, pressure: 0.29, at: seconds, duration: 1.4 }]);
```

The latest 12 strokes persist in world space. Compression recovers
over 1.1–3.5 seconds depending on wetness. Wiped dew fades over four
minutes. A stroke with `damage` keeps its exposed soil until replaced,
cleared with `grass.setImprints([])` or reset with `grass.moved()`.
See [the timings and motion checks](../LIVING_FIELDS.md#stillwater).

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
  annual meadow-grass in a bent lawn, green left in a parched lawn. They
  are a tint and a height, not other plants: no clover leaf is drawn.
  `patchKind` says which of three things they are. Colonies: discs grown
  out from where a plant landed, many small and few large, alike within
  and each a little unlike the next, gathered in drifts, with seedlings
  about them (annual meadow-grass in close-mown turf was measured at 10 cm to 2.5 m
  across, 50 cm on average: Poole and Johnston, WSU). Runners: the same for
  a plant that spreads by its runners and hardly by seed, so no seedlings
  (creeping bent in meadow-grass, white clover). Blotches: odd
  shapes with hazy edges, as drought makes. A colony's edge is ragged at a
  few runners' breadth, and no colony is cut off by the grid it is placed
  on.
  Where patches get in follows the lie of the ground (`patchSite`, below)
  and `patchEdge`: towards the stand's edge and into the trees' shade, as annual meadow-grass comes into a bent lawn from its edge and takes the
  shaded ground first (USGA), or away from them, as the bent left in a meadow-grass lawn holds out in the open middle.
- **Strains.** A fine lawn is not one plant: a bent sown from seed bred of a few parents, or a lawn grown over by many strains of annual
  meadow-grass, comes to be a quilt of touching patches each a shade unlike
  the next (USGA: "a patchwork quilt"), most coming out of winter and going
  into it and hardly at all in summer. `mosaic` says how unlike (a share of
  the colour: two or three per cent, set by eye; five read as camouflage)
  and `mosaicSize` how broad; `look.strains` how much the season shows it.
  Where two strains meet the line is soft.
- **A dry spell.** `look.drought` browns the mown grass that is prone to
  it (`scorch`): small spots a hand to a foot across, gathered on the
  crowns, and a ring a mower's width in from the stand's edge, where the
  clean-up pass turns, which goes first (USGA; K-State on localized dry
  spot). Straw, never bare. How dry the ground is, is the host's to say.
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
  its upper. So the stripes are strong from the air, faint from standing height, and change with the sun and as the eye goes round.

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
