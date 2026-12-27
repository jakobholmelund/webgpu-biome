# Using the grass in a scene of your own

How your shade, haze and ground reach the grass, what lies in it, how to move it to other ground, and what it asks of the graphics card. Back to the [README](../README.md).

## What the scene tells the grass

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

## What `groundShade` binds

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
something on the ground some way off (an object at someone's feet, seen from four metres behind) wants them about the thing instead:
`grass.update(renderer, camera, time, { x, y, z, focus: true })`.

A host that already keeps a field texture for each of its surfaces has its map already. `fieldMap({ fields, species, x0, z0, width, depth, edgePerLead })`
takes those textures, a channel to a surface, and says which species each
channel is: a place belongs to the surface whose field is highest there.
`speciesMap`, for a plain grid of species numbers, is the same thing with
the fields made for you.

## Moving to other ground

A grass made anew builds every material and compute pass again, and the
renderer compiles their shaders again. A host that goes from one place to the next keeps the grass and moves it there instead: nothing is built and nothing compiled.

First point the sources the grass was made with at the new ground, then
call `grass.moved()`:

```ts
import type { Grass, HeightGrid, HeightGridSource, GrassMap, SpeciesMapSource, Species } from "webgpu-grass";

export function moveGrass(grass: Grass, height: HeightGridSource, map: SpeciesMapSource, next: { heights: HeightGrid; map: GrassMap; species: Species[] }) {
  height.set(next.heights); // what `heightGrid` returned: the new heights
  map.moveTo(next.map); // what `speciesMap` returned: its map (a `fieldMap` has `set`, with its fields)
  grass.moved({ species: next.species }); // the new list, if it changed (as setSpecies)
}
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

A host's own source moves the same way: what changes from place to place is in its uniforms, its buffers and the `value` of its texture nodes (a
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

`lab/holes.html` is the bench: place A, then place B, either with a new grass (`?mode=fresh`) or the same grass moved (`?mode=moved`), with the renderer's node builds, shader modules and pipelines counted.

## What the graphics card compiles

A grass asks for eleven pipelines: five compute passes (the track, the
draws' emptying, the flowers' places, the fine squares' leaves and the far
squares' tufts) and six render pipelines (the folded leaves of the nearest
squares, the flat leaves of the others, the tufts, the near flowers, the far
flowers, and the leaves' shadow), some 620 KB of WGSL. The squares of a form
share one compute pass, dispatched over the squares drawn that frame, and
the squares drawn alike share one shader: a square's own numbers (its cells,
spacing, range, where its stretch of the buffers starts) are rows of a
uniform table, and the leaves come from storage buffers, not numbers written
into each square's copy of the code. `test/pipelines.test.ts` pins this; `lab/compile.html`
(`node tools/grounds.mjs <dev server> "shadows=1" --page compile`) counts the
pipelines with their sizes and times their compiling one at a time, and
`node --experimental-strip-types tools/compute-sizes.ts` gives the compute
passes' WGSL without a GPU.

The squares drawn alike are also drawn with one material, so each shader is built once: three knows what it has built by a material's nodes, not by the code they come to. Which square a mesh draws is a uniform three sets for each mesh as it draws it.

What a shader does over a few cells or steps (the strains' nine cells, the colonies' three sizes, the five steps towards the sun) is a loop in it, not written out once for each, and the values a branch needs are worked out before it. Shorter code compiles sooner.

A host can also have the compute passes made while it loads, not at the first
frame: `grass.prepare(renderer)` asks the renderer for all five
(`compileComputeAsync`), and runs none. Called again, or never, nothing
changes but when they are made; after `dispose` it does nothing.

```ts
import type * as THREE from "three/webgpu";
import type { Grass, Species } from "webgpu-grass";

export const makeReady = (grass: Grass, species: Species[], renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) =>
  Promise.all([renderer.compileAsync(scene, camera), grass.prepare(renderer), ...species.map((_, row) => grass.bakeGround(renderer, row))]);
```

On the graphics card the grass keeps what it draws with and no more. The sun's picture for the leaves' shadows is depth alone: its two targets are there only while shadows are
drawn: with `look.leafShadows` off, or no sun, the lookup reads a picture of
one pixel and the targets' own are let go. And what the ground pictures are made
with keeps its shader and lets go of the pictures it draws into, 20 MB, once
those asked for are made; three makes them again for the next.

The buffers only the card writes (each plant's lean, shape, colour and place,
and the track grid) are made on the page with no array of their own.

## Carrying the ground over

A host that makes a new grass for each scene (where it does not move the one it has) need not bake the same ground layers
again. Until a species' `bakeGround` lands,
its ground is flat: the first frames show smooth ground and thin-looking
grass, which then jumps to the relief. In the lab, a view drawn without its
layers has 40% of its pixels off by more than 8 from the same view with
them.

`await grass.readGroundLayer(row)` gives a copy of a species' layer,
`GROUND_LAYER_SIZE` (1,024) texels square, sRGB in red, green and blue and
in alpha how high the pile stands, or `null` while the row has none: read
back from the graphics card, which has it, for the host to keep. (The grass keeps no copy of its own once the card has a layer, 4 MB a species. `grass.groundLayer(row)` gives one at once only while it has it,
which is with `createGrass({ keepGroundLayers: true })`: then `bakeGround`
reads its layer back in the background.)
`grass.setGroundLayer(row, pixels)` puts one in, at once: it is drawn from
the next frame on, with nothing read back from the graphics card in
between. So a host reads the layers it baked and hands them to the next
grass before its first frame:

```ts
import type * as THREE from "three/webgpu";
import { type Grass, type GrassOptions, createGrass } from "webgpu-grass";

/** `species` is the list the old grass has, and the new one will have. */
export async function replaceGrass(grass: Grass, options: GrassOptions, renderer: THREE.WebGPURenderer) {
  // Before the old grass goes: what it baked, by species.
  const kept = new Map(await Promise.all(options.species.map(async (sp, row) => [sp.name, await grass.readGroundLayer(row)] as const)));
  grass.dispose();

  // The new one, before its first frame.
  const next = createGrass(options);
  options.species.forEach((sp, row) => {
    const layer = kept.get(sp.name);
    if (layer) next.setGroundLayer(row, layer);
    else void next.bakeGround(renderer, row);
  });
  return next;
}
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

## Things in the grass

`grass.setThings([{ x, y, z, radius, clear, keepSeen }])` tells the grass
what lies in it: up to four spheres (a ball, a stone). It takes one as real turf does: the leaves under it are pressed down and out, a leaf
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
minutes: a faint line, on the leaves only.

The grass remembers what went through it: a grid of 4 cm cells over the 30 m
about the eye, wrapping round as the eye moves (after bevy-grass's trample
buffer). Each frame one pass fades every cell at the grass's own pace and
stamps in the trail and anything standing on the grass (`flat`), so a track
and a footprint stay after the points and the foot are gone: crushed and
laid over until the grass is back up, wiped of its wet for some minutes. A
plant reads four cells, however many things went through. A track further than 15 m or so from the eye is let
go. `grass.setStir({ x, z, dx, dz })` is a
stir of the air at a place: the grass within a
stride is pushed out and along.

Tall grass holds a small object up. `standTop(species)` gives where the stand's cover sits above
the ground (`Species.height`), and `thingMiddleFor(grassTall, radius, showing)`
gives the height of its middle above the ground for a share `showing` of it
to stand above grass that tall. Set `heightCap: true` on a `Species` when
`Species.height` should act as a strict ceiling (with variation falling below
the top so no leaf ends above it) rather than a nominal middle. No two plants
are the same height, so at any one place it is that give or take a few
millimetres. The lab's "A ball in the grass" panel sets it.
