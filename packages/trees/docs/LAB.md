# The lab and the gallery

Two pages for looking at the trees while changing them. They are in the repository, not in the npm package. Back to the [README](../README.md).

## The lab

From the workspace root:

```bash
pnpm install
pnpm lab:trees
```

The lab opens at <http://localhost:5173/lab/>. Drag to turn,
right-drag to move, the wheel to come nearer. The bar chooses what stands on
the ground (*One tree*, *Specimen*: one of each, *Grove*: 400, *Wood edge*:
a wood of some 1,400 trees, their undergrowth among them, seen across open
ground, and 30,000 over 2.4 km), the look (*Painted*, *Painterly*, *Sculpted*, *Real*,
each with its own style), the eye, the hour and the wind; *Envelope* draws each
tree's measured size over it (its crown's box, outline and ellipsoid, its
trunk), which is how one sees a drawn tree fills the numbers it was given.
The rail chooses a species; the inspector changes it (colours and light at
once, its form by growing it again) or the scene (style, detail, which
tiers show, how many variants). *Preset* is all of it as JSON; *Measure*
times the graphics card over fixed views. H puts the panels away, `[` and
`]` step the scenes. `?scene=`, `?look=`, `?species=`, `?hour=`, `?wind=`, `?day=`, `?eye=`
and `?fresh` (ignore what the lab kept) set it from the address.

## The gallery

`/lab/gallery.html` (*Gallery* on the lab's bar) is where the trees are
judged by eye, and where one commit's trees are set beside another's. Every
species, in one look (or every look of one species), from the same five
views: side-on from 1.6 m, two and a half crown widths off (or further if the tree would not fit), one tree from 60 m, a group of five from 150 m, under the crown looking up (at the
edge of a crown that comes down to the ground), and the trunk close, from
its foot to a little above its first fork. Same sun, wind and moment for
every cell, the package's own species and seeds: the same commit draws the
same pixels (`?seed=7`, or by species `?seed=Oak:9,Silver birch:7`, draws
another set: a forked trunk or a clump where the species has them). Beside
each species are its botanical name, its regions and the
links in `lab/REFERENCE.md` (with small copies the browser loads from
Wikimedia Commons; none is kept here).

One renderer off the page draws each cell into a small picture in turn. A
cell is a piece of a 1080-line, 50 degree screen: the piece the trees fill,
shrunk to fit the cell, never enlarged beyond the screen's own pixels; the
trees choose their tier as they would on that screen, and each cell's
caption says which tier drew them, from how far, at what field of view.

*Save set* downloads one contact sheet, named by the commit (and `-dirty`
when tracked files differ from it), the look, the hour and the wind:
`trees-<commit>-painterly-h9-w4.png`. *Compare* takes two sheets and shows
them side by side, flickering, or as their difference (with how many pixels
differ). `?look=` (or `all` with `?one=`), `?species=`, `?region=`, `?kind=`,
`?views=`, `?hour=`, `?wind=`, `?day=`, `?cell=` (width in pixels), `?screen=` (lines)
and `?photos=<address>` (a photograph of your own per species,
`<address><name>.jpg`, from a folder you serve yourself) set it from the
address.

*Reference row* (`?refs=1`) sets each species under reference pictures of it (`lab/references/`: AI-generated, not photographs, listed in its `SOURCES.md`) and draws ours from the views they were taken from. Only species with pictures are shown. `test/referenceRow.test.ts` holds the manifest to its files and the library's species.

For scripts: `await __gallery.render({ look, views, species, refs })` gives every
cell as a PNG data URL with the tiers drawn; `await __gallery.sheet({...})`
the contact sheet; and with the dev server started as
`GALLERY_OUT=<folder> pnpm dev`, `await __gallery.save({...})` writes the
sheet into that folder and returns where.
