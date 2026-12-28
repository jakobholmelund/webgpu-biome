# Changelog

Changes in `webgpu-trees`, newest first. "Unreleased" is what this repository has and npm's 0.5.4 does not.

## Unreleased

### Changed, and may need work in your code

- `TreeDetail` has two new fields, `twigReach` and `twigTrim`. Code that writes a whole `TreeDetail` by hand no longer type-checks until it has them; spread `DEFAULT_DETAIL` first and it does.
- `webgpu-biome` 0.1.2 was built for 0.5.4. Update the two together.
- `BONE_RIG_VEC4_STRIDE` is 4 (it was 3), for code that reads the bone buffers itself.

### Changed

- Eucalyptus is a different tree: a narrower crown (radius 7.4 m, it was 12), more open, on a paler stem. Plane has darker leaves, elder more stems, and oak new leaf pictures in the realistic look.
- Trees a browser had stored are grown again once.
- When Vite's dev server has moved the library away from its pictures, the warning in the console says which setting puts it right.

### Added

- `createTrees({ growthModel: "cambium" })`: a new grower, made for the realistic look (`look: "real"`). It gives fuller crowns on boughs that carry them. The default is still `"classic"`, so existing scenes keep their grower.
- Grey willow, bigleaf maple, Pacific madrone and Canary Island pine.
- `cookTrees`, `packCookedTrees` and `createTrees({ cooked })`: grow trees once, keep them in a file, and load them without growing.
- `trees.setTrees` with `capacity`, to move or replace the trees of a running scene.
- `exportTreeGlb`: a tree as a `.glb` file for other programs.
- `checkTreeSize`, which says when a size is not believable for its species, and `checkGrownSize`, which says where a grown tree is not the size it was asked for.
