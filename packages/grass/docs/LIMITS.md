# Limits

What the grass does not do, how far each part goes, and [the timings](#timings) we have. Back to the [README](../README.md).

- **Light.** Leaves are unlit materials, coloured in the compute pass by a
  sun tint and a shade tint. three's own lights and shadows do nothing to
  them, and they cast no shadow.
- **Borders from the host's own shapes.** `speciesMap` smooths a grid of
  species numbers into a field for each species and puts the border where
  two are equal, so a painted grid gives clean lines that cut its corners.
  It rounds away anything narrower than three or four cells, and a corner
  is as round as the smoothing. A host with exact outlines (distance fields) still wants a source of its own.
- **Height across a border.** Each stand is full height up to its line. `transitions.edgeRamp` sets a ramp there.
- **Things in the grass.** An object, feet and a trail press it, and the grass
  remembers them ([HOST.md](HOST.md#things-in-the-grass)). The host supplies shadows.
  The lab uses `world.sun` and `world.sky` for the ball's shadow and
  contact darkening on both the ground and the blades (`lab/ball.ts`).
  Only the fine leaves are kept out of a thing and pressed by it
  (`amongThings`, `outOfThings` and `pressedAt` run only for them); the
  tufts beyond them stand through it. A host whose tufts start near the eye
  can see leaves through an object.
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
  together, on the graphics card, with one shader for all the species: fifteen in 0.08 s on a warm page and 0.13 s on a new one (M3 Max, `lab/grounds.html`).
  `grass.setGroundPicture` takes a photograph instead,
  and `grass.readGroundLayer` and `setGroundLayer` carry a baked one to
  another grass ([HOST.md](HOST.md#carrying-the-ground-over)).
  Only its light and dark are used. A baked picture carries how high each
  of its leaves stands, and from that is seen with parallax and lit by its
  slope to the sun (`look.relief`); a photograph brings no heights, so
  what is lighter in it is taken to stand higher. By default the line of
  sight is taken to meet the pile where it meets the height at the flat
  place, one lookup: right while the shift is a few of the picture's pixels, as on close-mown turf, but from 6 cm up it is many leaves wide and the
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
  (`grass.mapChanged()`); otherwise only every 600 frames. Its texels are coarse over a large ground, so a second picture 64 m across
  (12 cm to a texel) follows the eye, for the leaves' and flowers' shadows
  within it; a host's ground keeps to the whole one (its shader has no
  texture to spare).
- **Shadows from anything but grass.** The grass keeps a picture of how
  tall it stands over the map's ground (if the map says what ground it
  covers), and leaves and ground look a little way towards the sun in it:
  taller grass shades shorter grass and bare ground on the side away from
  the sun, and takes some of the sky from what stands beside it. It knows nothing of the terrain's own slopes or of trees: a host hands those in through `world.sun` and `world.sky`. three's lights and shadow maps do nothing here. The shadow is five steps long (1.2 m),
  so the tallest grass at the lowest sun is cut short.
- **A specimen's wind.** It sways on a plain sine, not the field's gusts.
- **Cost on anything but Apple laptops.** The [timings](#timings) below are all there is. No other
  graphics card and no phone has been measured.
- **The near squares' leaves.** Close to the ground three finer squares of
  leaves switch on (2, 5 and 10 mm apart, a mown sward's own density) and
  off again as the eye rises. A species' density above 1 (more leaves to
  a plant) shows only in them.
- **Any eye.** The squares of fine leaves were tuned for an eye a metre and
  a half up. Lower, the host must aim them at the foreground (`lookAt`), as
  the lab does; inside grass taller than the eye it is a thicket of broad
  leaves.

## Timings

One frame of grass and its ground, nothing else in the picture. All were taken on Apple laptops, so read them as what costs more than what, not as what your page will take. The eye matters most: close to tall grass costs far more than standing over it.

**The plain drawing**, on an Apple M-series laptop at 2,048 × 1,536: 7 to 13 ms over five fixed views. Under 1 ms of that is compute and about 2 ms is ground; the rest is leaves. Two runs differ by up to a fifth. These are the graphics card's own times, from *Measure* in the lab.

**With `livingFields: true`**, on an Apple M3 Max in Chrome without a window, at 1,280 × 720, on flat ground with one species, in still air. Each figure is the median of ten batches of 40 frames, timed until the graphics card was done. `desktop` and `phone` are the two presets; both ran on that same computer.

| Grass, and where the eye is | `desktop`, plain | `desktop`, Living Fields | `phone`, plain | `phone`, Living Fields |
| --- | ---: | ---: | ---: | ---: |
| `rough`, 45 cm up | 9.97 ms | 5.51 ms | 4.01 ms | 3.02 ms |
| `fescueInSeed`, 45 cm up | 10.25 ms | 5.90 ms | 4.10 ms | 2.95 ms |
| `hayMeadow`, 45 cm up | 10.24 ms | 9.50 ms | 3.62 ms | 3.43 ms |
| `rough`, 1.7 m up | 3.22 ms | 2.78 ms | 2.45 ms | 2.31 ms |
| `fescueInSeed`, 1.7 m up | 2.40 ms | 2.69 ms | 2.15 ms | 2.21 ms |
| `hayMeadow`, 1.7 m up | 3.26 ms | 3.25 ms | 2.24 ms | 2.09 ms |

**With `courseScale`**, on the same computer at 1,920 × 1,080, over a large mown ground. The camera flies 16 m up, 100 frames, and the figure is the median of five flights: 5.49 ms a frame without it, 1.43 ms with it.
