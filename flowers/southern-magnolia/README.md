# Southern magnolia flower

The flower of *Magnolia grandiflora* as data and plain arithmetic. It belongs to no package yet and imports nothing outside this folder, so it can be moved as it is.

| File | What it holds |
| --- | --- |
| `description.ts` | The flower in millimetres, each number tagged with its source or marked as shaped by eye |
| `build.ts` | `buildFlower(description, { openness, seed, detail })`: positions, normals, indices, and which part each vertex belongs to |
| `calendar.ts` | When it flowers, as `[day of the year, share in flower]`, and `shareInFlower(calendar, day)` |
| `magnolia-flower.test.ts` | Tests |

```bash
node --test flowers/southern-magnolia/magnolia-flower.test.ts
```

`pnpm test` does not run these: the folder is not a workspace package.

## The mesh

Millimetres, y up, the foot of the tepals at the origin. `openness` runs from 0, the cup of the first day, to 1, the saucer of the second.

| | `full` | `reduced` |
| --- | --- | --- |
| Triangles | 950 | 120 |
| Vertices | 788 | 123 |
| Across, cup / saucer (seed 1) | 123 / 196 mm | 123 / 201 mm |

The reduced form's silhouette, from above and from two sides, differs from the full form's by at most 10 % of its area (8.1 % at worst over four opennesses and three seeds). It has no stalk, and one four-sided piece, marked as the cone, stands for both stamens and cone.

Tepals are single sheets, so draw both sides. Their thickness is not modelled; no source for it was found.

## What the numbers rest on

The sources, and how each was read, are at the top of `description.ts` and `calendar.ts`. The weak points:

- Tepal length and width (Flora of China) and the cone's size (India Biodiversity Portal) were read in search results, not on the pages themselves.
- Flora of China's tepals, up to 100 mm, cannot make the 300 mm flower that Trees and Shrubs Online allows. This one opens to about 200 mm.
- The slopes and spooning of the tepals, the length of the styles and stalk, and the colours are shaped by eye.
- The calendar's sources give months. The days, and a tenth for "sparsely" in summer, are a reading of them.

## Photographs it was compared with

None is in the repository. All are on Wikimedia Commons.

| Photograph | By | Licence |
| --- | --- | --- |
| Magnolia grandiflora - flower 1.jpg | Ianaré Sévi | CC BY-SA 3.0 |
| 'Goliath' Magnolia grandiflora flower at Goodnestone Park Kent England 1.jpg | Acabashi | CC BY-SA 4.0 |
| 'Goliath' Magnolia grandiflora flower at Goodnestone Park Kent England 3.jpg | Acabashi | CC BY-SA 4.0 |
| Magnolia grandiflora 132794497.jpg (measured for the receptacle and stalk) | Alex Abair | CC BY 4.0 |
