# The lab

A plot of ground and a panel to edit the grass on it. It is in the repository, not in the npm package.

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
(`[` and `]`); `?scene=<name>` opens on one. They are data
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
transparency as the leaf's outline. The lab draws nine of its own, by arithmetic: five leaf surfaces (fresh, flecked,
olive, spent, a stalk) and four simpler ones
(`lab/leafart.ts`) and takes more from files (several at once). A picture from a file is not
kept in a preset: only its name is.

Several of the gallery's scenes are close-mown sports turf at different cuts. They have fixed cameras, wear and dew, and a switch for each option in [DRAWING.md](DRAWING.md), so one drawing can be set beside another from the same place. *Measure* times the views and reports the triangles submitted for the grass.

To compare a species with a photograph of your own, put it in `lab/reference/` with a `list.ts` (see `lab/reference.ts`; the folder is ignored by git), and *Photo* on the bar shows each beside its species.

The ground picture that Living Rough uses can be rebuilt from two square overhead images with `node tools/pack-rough.mjs overhead-A.jpg overhead-B.jpg` (ImageMagick needed).
