# The lab and the gallery

Two pages for looking at the trees while you change them. They are in the repository, not in the npm package. Back to the [README](../README.md).

## The lab

From the root of the repository:

```bash
pnpm install --frozen-lockfile
pnpm lab:trees
```

It opens at <http://localhost:5173/lab/>.

- **The bar at the top** chooses the scene, the look, the hour and the wind. *One* is a single tree, *Specimen* one of each species, *Grove* 400 trees, *Wood edge* a wood of about 1,400 seen across open ground, *Compare* the three growers side by side.
- ***Envelope*** draws each tree's asked size over it, so you can see that the tree fills it. ***Bare wood*** hides the leaves.
- ***Preset*** gives all the settings as JSON, to copy or to load. ***Measure*** times the graphics card over fixed views.
- **The panel** changes a species (its colours at once, its form by growing it again), the style, the level of detail and the rest.
- **Keys:** H puts the panels away, `[` and `]` step through the scenes, 0 or R brings the camera back.
- **The address** can set most of it: `?scene=`, `?look=`, `?species=`, `?hour=`, `?wind=`, `?day=`, `?eye=`. `?fresh` ignores what the lab remembered.

## The gallery

`/lab/gallery.html` shows every species from the same views, in the same light, so that two versions of the library can be compared. The same version draws the same pictures every time.

- **The views:** the whole tree from the side, one tree from 60 m, a group of five from 150 m, looking up from under the crown, and the trunk close by.
- **Beside each species** are its botanical name, where it grows, and links to photographs of real trees, with small copies that the browser loads from Wikimedia Commons ([REFERENCE.md](../lab/REFERENCE.md)).
- ***Reference row*** sets each species under pictures of it and draws ours from the same views. Those pictures are AI-generated, not photographs: see [their list](../lab/references/SOURCES.md).
- ***Save set*** saves everything on the page as one picture, named after the commit, the look, the hour and the wind.
- ***Compare*** takes two such pictures and shows them side by side, in turn, or as their difference.

The address sets what is shown:

| In the address | What it sets |
| --- | --- |
| `look=`, or `look=all&one=` | One look for every species, or every look of one species |
| `species=`, `region=`, `kind=`, `views=` | Which species and which views |
| `growth=`, `ideal=`, `seed=` | How they are grown. `seed=7` for all, or `seed=Oak:9,Silver birch:7` |
| `slope=`, `grown=level` | The ground falls this many degrees to the right, and the tree is grown for it. With `grown=level` it is grown for level ground, to compare |
| `hour=`, `wind=`, `day=` | The light, the wind and the day of the year |
| `cell=`, `screen=` | The width of a picture in pixels, and the height of the screen it stands for |
| `refs=1` | The reference row |
| `photos=<address>` | Photographs of your own, `<address><name>.jpg`, from a folder you serve |

For scripts, `await __gallery.render({ look, views, species, refs })` gives every picture as a PNG data URL, and `await __gallery.sheet({ ... })` the whole sheet. If the dev server was started with `GALLERY_OUT=<folder>`, `await __gallery.save({ ... })` writes the sheet to that folder.
