# Golf Turf materials

The lab loads these seven 1024 × 1024 sRGB WebP tiles on the first
selection of **Generated** or **Full**. **Procedural** is the default. Press **M**
to switch in place. All seven files together take 3.14 MB. They stay
in the lab and are outside the published grass package.

| Tile | Width on the ground | Use |
| --- | ---: | --- |
| [Green](green.webp) | 35 cm | 3.2 mm creeping bent |
| [Collar](collar.webp) | 40 cm | 8 mm creeping bent |
| [Fairway](fairway.webp) | 50 cm | 11 mm rye |
| [First cut](first-cut.webp) | 60 cm | 32 mm rye |
| [Thatch](thatch.webp) | 35 cm | Edges of worn patches |
| [Worn](worn.webp) | 35 cm | Exposed turf in Worn |
| [Divot](divot.webp) | 35 cm | Fill in Recovering |

[The loader](../materials.ts) estimates height from local contrast
and greenness, then packs it into the alpha channel of each cut for
the existing relief and slope lighting. The ground and individual
plants use colour variation relative to the mean of their own tile.
A 512 × 512 mipmapped array supplies blade colour and exposed material.
The seven layers occupy about 9.3 MiB on the GPU with their mip chains.
The four decoded ground layers use 16 MiB of CPU memory for repeat
switches. The grass renderer already allocates their GPU slots.

## Full material

**Full** adds [surface.bin](surface.bin), a 3.91 MB download on first
use. The lab keeps the decoded 7 MiB array and its 9.3 MiB GPU texture
for subsequent comparisons. Both generated modes share the colour and
height layers. A missing surface pack falls back to **Generated** and
the next selection of **Full** retries it.

Each layer packs tangent-space normal X and Y in red and green, roughness
in blue and ambient occlusion in alpha. These four channels are linear.
The normal maps use positive Y up. The second copy of each ground tile
rotates its normals with its UVs. The surface response blends into the
existing slope lighting by 4 m. On blades it is evaluated once per plant
with a continuous mip level based on distance. The first cut samples a
wider area because a single plant spans multiple texels. Worn patches
blend the thatch and exposed surface with the same mask as their colour.

The companion PNGs were derived from the colour tiles. Their channel
values are estimates. To repack them, run the following from
`packages/grass` with ImageMagick 7 and the extracted Golf Turf archive.

```sh
node tools/pack-turf.mjs /path/to/Golf-Turf
```

The packer box-filters to 512 × 512, rounds to six bits per channel,
then stores the RGBA8 bytes in table order with DEFLATE compression.
The shader reconstructs normal Z from XY.

## Source and prompts

Created with the built-in OpenAI image generator. These are synthetic
materials. The dimensions and species below are art direction.
For repeat wrapping, each source was resized to 1120 × 1120 and the
opposite margins blended with a smooth 96-pixel overlap on each axis
before encoding at WebP quality 84.

Each final prompt combines this common opening with one ending below.

> Square 1024x1024 seamless tileable photorealistic game material scan, a full-frame unbroken orthographic vertical top-down flat lay of exactly one surface. Cross-polarized diffuse albedo under perfectly even overcast light. Exceptionally sharp fine texture, natural botanical color variation, restrained medium contrast, consistent density and scale edge to edge. No cast shadows, glare, perspective, vignetting, objects, ball, borders, labels, text, stripes or landmarks. Surface:

### green

> 35 cm wide sample of immaculate tournament putting green creeping bentgrass cut at 3.2 mm. Thousands of very tiny short fine jade and olive green clipped crowns, closely interlocking velvety fine stipple, only hints of pale buff thatch between the shoots, extremely tight level mat.

### collar

> 40 cm wide golf green collar, fresh 8 mm creeping bentgrass, medium green with lighter lime cut ends, fine small intertwined blades leaning over their neighbours in tiny clusters, lush and precisely mown.

### fairway

> 50 cm wide freshly mown golf fairway perennial ryegrass, cut to 11 mm, densely packed distinct fibrous narrow blades with blunt trimmed tips, healthy spring green with occasional pale fresh grass clippings deep among the blades, subtle combed grain.

### first-cut

> 60 cm wide sample of lush 32 mm perennial ryegrass golf first cut, emerald and olive green. Somewhat broad blades with clipped ends and naturally curved and overlapping leaves in a deep lush canopy, occasional old straw deep underneath.

### thatch

> 35 cm wide flat patch of lawn thatch, a dense tangled mat of fine dried blonde broken grass fibres, beige straw, and flattened faded olive grass with dark gaps. Short tiny fragments in varied directions, very little soil.

### worn

> 35 cm wide worn golf turf with thin irregular sparse tufts of flattened clipped green grass between patches of compacted dry umber soil, small exposed roots, tiny straw specks. Distributed mottling all over.

### divot

> 35 cm wide surface of freshly repaired golf divot fill, a fairly uniform mix of loose coarse buff sand grains and dark crumbled loam with very sparse tiny fresh green grass shoots and a few fine brown roots. Fill entire frame with the material inside the divot, no rim.
