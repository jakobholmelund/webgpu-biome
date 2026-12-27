// The pictures of the plants in packages/flora/src/herbs.ts, for ../herbs.mjs.
//
// A piece: [name, raw picture, which part of it counted from the left ("all": everything in it), [x, y, w, h] on the sheet
// (y from the top, sides powers of two), options]. `strip`: a stem, each row stretched to the full width, opaque.
// `tint`: the picture came out darker or greyer than the plant in the open. `fill`: a skin to wrap round a body, no clear parts. `white`: a white flower, a last blush of the backdrop is taken out. `plain`: a blue flower made white, for the species to colour, and how bright its blue is then beside what was white already. `fine`: a green leaf cut so finely that its blue backdrop has run into it (a jpg keeps colour at half its size): only light and dark come from the picture, the colour from here. `leafy`: a stem among leaves no redder than this many times its green. `cut`: [x0, y0, x1, y1] of the part to use, 0 to 1.
export const SHEETS = {
  stems: [
    ["stemUmbel", "herb_stems", 0, [0, 0, 64, 512], { strip: true }],
    ["stemNettle", "herb_stems", 1, [64, 0, 64, 512], { strip: true, tint: [1.25, 1.6, 1.2] }],
    ["stemCane", "herb_stems", 2, [128, 0, 64, 512], { strip: true }],
    ["stemWood", "herb_stems", 3, [192, 0, 64, 512], { strip: true }],
    ["leafIvyA", "climbing_ivy_leaf", 0, [256, 0, 128, 256], { tint: [1.15, 1.15, 1.1] }],
    ["leafIvyB", "climbing_ivy_leaf", 1, [384, 0, 128, 256], { tint: [1.15, 1.15, 1.1] }],
    ["leafRamsons", "bluebell_ramsons_leaf", 2, [256, 256, 128, 256], {}],
    ["leafSorrel", "wood_sorrel_leaf", 0, [384, 256, 128, 128], {}],
    ["leafAnemone", "anemone_cloudberry_leaf", 0, [384, 384, 128, 128], {}],
  ],
  umbel: [
    ["umbelTop", "herb_umbel_top", "all", [0, 0, 256, 256], { white: true, tint: [0.84, 0.85, 0.8] }],
    ["umbellet", "herb_umbellet", "all", [256, 0, 256, 256], { white: true, tint: [0.84, 0.85, 0.8] }],
    ["umbelSide", "herb_umbel_side", "all", [0, 256, 256, 256], { white: true, tint: [0.84, 0.85, 0.8], cut: [0, 0, 1, 0.5] }],
    ["leafUmbel", "herb_parsley_leaf", "all", [256, 256, 256, 256], {}],
  ],
  iris: [
    ["bladeIrisA", "herb_iris_blades", 0, [0, 0, 64, 512], {}],
    ["bladeIrisB", "herb_iris_blades", 1, [64, 0, 64, 512], {}],
    ["bladeIrisC", "herb_iris_blades", 2, [128, 0, 64, 512], {}],
    ["bladeIrisD", "herb_iris_blades", 3, [192, 0, 64, 512], {}],
    ["irisFall", "herb_iris_fall", "all", [256, 0, 256, 256], {}],
    ["irisFlower", "herb_iris_flower", "all", [256, 256, 256, 256], {}],
  ],
  reed: [
    ["bladeReedA", "herb_reed_blades", 0, [0, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedB", "herb_reed_blades", 1, [64, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedC", "herb_reed_blades", 2, [128, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["bladeReedD", "herb_reed_blades", 3, [192, 0, 64, 512], { tint: [0.82, 1.08, 0.66] }],
    ["reedHead", "herb_reed_head", "all", [256, 0, 128, 512], { strip: true }],
    ["reedSide", "herb_reed_head", "all", [384, 0, 64, 512], {}],
  ],
  nettle: [
    ["leafNettleA", "herb_nettle_leaf", 0, [0, 0, 256, 256], { tint: [1.6, 1.5, 1.05] }],
    ["leafNettleB", "herb_nettle_leaf", 1, [256, 0, 256, 256], { tint: [1.6, 1.5, 1.05] }],
    ["nettleTassel", "herb_nettle_tassel", "all", [0, 256, 256, 256], { tint: [0.4, 0.56, 0.4], cut: [0.27, 0.1, 0.73, 1] }],
    ["nettleSide", "herb_nettle_side", "all", [256, 256, 128, 256], { tint: [0.54, 0.74, 0.5] }],
  ],
  foxglove: [
    ["leafFoxglove", "foxglove_leaf", "all", [0, 0, 128, 256], {}],
    ["foxgloveMouth", "herb_foxglove_mouth", "all", [0, 256, 128, 128], {}],
    ["foxgloveSpire", "herb_foxglove_spire", "all", [128, 0, 128, 512], {}],
    ["foxgloveBell", "herb_foxglove_bell", "all", [256, 0, 256, 512], { cut: [0.05, 0.22, 0.6, 0.84], fill: true }],
  ],
  bramble: [
    ["leafletBrambleA", "herb_bramble_leaflet", 0, [0, 0, 128, 256], { tint: [1.45, 1.4, 1.1] }],
    ["leafletBrambleB", "herb_bramble_leaflet", 1, [128, 0, 128, 256], { tint: [1.45, 1.4, 1.1] }],
    ["leafletBrambleC", "herb_bramble_leaflet", 2, [256, 0, 128, 256], { tint: [1.35, 1.3, 1.1] }],
    ["brambleSpray", "herb_bramble_spray", "all", [384, 0, 128, 256], { tint: [1.35, 1.4, 1.2], leafy: 1.0 }],
    ["brambleFlower", "herb_bramble_flower", "all", [0, 256, 256, 256], {}],
    ["brambleBerries", "herb_bramble_berries", "all", [256, 256, 256, 256], {}],
  ],
  lily: [
    ["lilyPad", "herb_lily_pad", "all", [0, 0, 512, 512], {}],
  ],
  lilyFlower: [
    ["lilyFlower", "herb_lily_flower", "all", [0, 0, 256, 256], {}],
    ["lilyPetal", "herb_lily_petal", "all", [256, 0, 128, 256], {}],
    ["lilyHeart", "herb_lily_flower", "all", [384, 0, 128, 128], { cut: [0.35, 0.35, 0.65, 0.65] }],
  ],
  floor: [
    ["leafClover", "herb_clover_leaf", "all", [0, 0, 256, 256], { cut: [0, 0, 1, 0.84] }],
    ["cloverFlower", "herb_clover_flower", "all", [256, 0, 128, 256], {}],
    ["leafMercuryA", "herb_mercury_leaf", 0, [0, 256, 128, 256], { tint: [1.7, 1.65, 1.3] }],
    ["leafMercuryB", "herb_mercury_leaf", 1, [128, 256, 128, 256], { tint: [1.8, 1.75, 1.3] }],
  ],
  shrub: [
    ["leafHazelA", "herb_hazel_leaf", 0, [0, 0, 128, 256], { tint: [1.3, 1.3, 1.2] }],
    ["leafHazelB", "herb_hazel_leaf", 1, [128, 0, 128, 256], { tint: [1.0, 1.05, 0.8] }],
    ["hazelSpray", "herb_hazel_spray", "all", [256, 0, 256, 256], { tint: [1.15, 1.15, 1.15] }],
    ["leafRose", "herb_rose_leaf", "all", [0, 256, 128, 256], { tint: [0.86, 1.02, 0.95] }],
    ["roseSpray", "herb_rose_spray", "all", [128, 256, 128, 256], { tint: [0.92, 1.1, 1.0], leafy: 0.95 }],
    ["roseFlower", "herb_rose_flower", "all", [256, 256, 256, 256], {}],
  ],
  meadow: [
    ["daisyFlower", "herb_daisy_flower", "all", [0, 0, 256, 256], {}],
    ["campionFlower", "herb_campion_flower", "all", [256, 0, 128, 128], {}],
    ["leafDaisyA", "herb_daisy_leaves", 0, [384, 0, 64, 256], { tint: [1.25, 1.35, 1.2] }],
    ["leafDaisyB", "herb_daisy_leaves", 1, [448, 0, 64, 256], { tint: [1.35, 1.45, 1.2] }],
    ["meadowsweet", "herb_meadowsweet", "all", [0, 256, 256, 256], { white: true }],
    ["thistleHead", "herb_thistle_head", "all", [256, 128, 128, 128], {}],
    ["leafThistle", "herb_thistle_leaf", "all", [256, 256, 256, 256], { tint: [1.1, 1.2, 1.0] }],
  ],
  dock: [
    ["dockSpike", "herb_dock_spike", "all", [0, 0, 128, 512], { tint: [0.86, 1.18, 0.98] }],
    ["leafDock", "herb_dock_leaf", "all", [128, 0, 256, 512], { tint: [0.68, 0.8, 0.66] }],
  ],
};
