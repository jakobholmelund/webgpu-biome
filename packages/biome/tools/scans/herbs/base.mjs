// The pictures of the plants in packages/flora/src/herbs.ts, for ../herbs.mjs.
//
// A piece: [name, raw picture, which part of it counted from the left ("all": everything in it), [x, y, w, h] on the sheet
// (y from the top, sides powers of two), options]. `strip`: a stem, each row stretched to the full width, opaque.
// `tint`: the picture came out darker or greyer than the plant in the open. `fill`: a skin to wrap round a body, no clear parts. `white`: a white flower, a last blush of the backdrop is taken out. `plain`: a blue flower made white, for the species to colour, and how bright its blue is then beside what was white already. `fine`: a green leaf cut so finely that its blue backdrop has run into it (a jpg keeps colour at half its size): only light and dark come from the picture, the colour from here. `leafy`: a stem among leaves no redder than this many times its green. `cut`: [x0, y0, x1, y1] of the part to use, 0 to 1. `box`: the same in dots of the raw picture (at 1024 x 1024), whatever its parts. `alone`: only what hangs together with this dot of it. `oval`: only what lies in an oval so many times as large as the piece. `turn`: a leaf that leans in the picture: `box` is the box round it once it is turned upright about its middle, by so many degrees (minus: it leans to the left). `without`: rectangles left out, in dots as `box`.
/** (White and pale things on blue: half blue is half clear, see SOLID in ../herbs.mjs. Else their rims come out dark.) */
export const SOLID = { herb_plume_parts: 0.68, herb_daisy_parts: 0.68, herb_rose_parts: 0.68 };
export const SHEETS = {
  stems: [
    ["stemUmbel", "herb_stems", 0, [0, 0, 64, 512], { strip: true }],
    ["stemNettle", "herb_stems", 1, [64, 0, 64, 512], { strip: true, tint: [1.25, 1.6, 1.2] }],
    ["stemCane", "herb_stems", 2, [128, 0, 64, 512], { strip: true }],
    ["stemWood", "herb_stems", 3, [192, 0, 64, 512], { strip: true }],
    ["leafIvyA", "climbing_ivy_leaf", 0, [256, 0, 128, 256], { without: [[262, 578, 292, 690]], tint: [0.88, 0.92, 0.98] }],
    // (Its stalk, in the corner beside the stalk of the first: the leaves are drawn from where their own blade begins, so nothing reads that corner.)
    ["stemIvy", "climbing_ivy_leaf", "all", [260, 196, 24, 56], { strip: true, box: [272, 700, 285, 838], tint: [0.72, 0.84, 0.76] }],
    ["leafIvyB", "climbing_ivy_leaf", 1, [384, 0, 128, 256], { without: [[728, 596, 762, 690]], tint: [0.88, 0.92, 0.98] }],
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
    ["bladeIrisD", "herb_iris_blades", 3, [192, 0, 64, 512], { tint: [0.8, 0.88, 0.95] }],
    // (The brown-violet veins at a fall's throat are what the flower is known by: a little deeper than the raw picture has them.)
    ["irisFall", "herb_iris_fall", "all", [256, 0, 256, 256], { veins: [0.5, 0.56, 0.34, 0.26, [0.34, 0.16, 0.22]] }],
    ["irisFlower", "herb_iris_flower", "all", [256, 256, 128, 128], {}],
    // (One of the three arms that arch over the falls, with its fringed crest, from above; one of the three small petals that stand up.)
    ["irisArm", "herb_iris_flower", "all", [384, 256, 128, 128], { axis: [522, 372, 462, 156, 124], within: [[525, 385], [518, 320], [505, 270], [510, 202], [495, 178], [472, 152], [456, 195], [460, 222], [441, 166], [409, 194], [424, 250], [435, 270], [460, 320], [505, 370]] }],
    ["irisUpright", "herb_iris_flower", "all", [384, 384, 64, 128], { axis: [541, 412, 562, 108, 104], within: [[532, 420], [530, 340], [508, 225], [525, 160], [549, 111], [571, 111], [595, 155], [608, 195], [605, 235], [580, 295], [560, 350], [552, 420]] }],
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
    // (The bell from the side, from its neck to its lip; and one lobe of the green cup it hangs from, read along itself.)
    ["foxgloveBell", "herb_foxglove_bell", "all", [256, 0, 128, 256], { box: [398, 271, 688, 761], fill: true }],
    ["stemFoxglove", "herb_foxglove_spire", "all", [448, 0, 32, 128], { strip: true, box: [552, 856, 573, 960] }],
    ["foxgloveSepal", "herb_foxglove_bell", "all", [384, 0, 64, 128], { axis: [442, 198, 432, 366, 60], within: [[440, 198], [447, 200], [454, 212], [456, 235], [454, 270], [448, 310], [445, 337], [439, 355], [434, 367], [430, 350], [406, 320], [406, 215], [425, 200]] }],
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
    // (The clover's leaf without its stalk, its middle in the middle; one leaflet of it; one floret of its head, and one that hangs and is over.)
    ["leafClover", "herb_clover_leaf", "all", [0, 0, 256, 256], { box: [144, 142, 874, 872], within: [[509, 477], [477, 483], [411, 435], [358, 358], [339, 286], [353, 203], [411, 143], [477, 129], [509, 134], [543, 129], [608, 143], [658, 203], [675, 286], [656, 358], [608, 435], [543, 483], [620, 447], [716, 417], [811, 459], [882, 560], [861, 668], [763, 730], [644, 704], [560, 620], [520, 539], [501, 539], [459, 668], [405, 721], [286, 751], [179, 692], [141, 572], [191, 477], [274, 435], [382, 444], [477, 501]] }],
    ["cloverLeaflet", "herb_clover_leaf", "all", [384, 0, 128, 128], { box: [338, 128, 676, 502], within: [[509, 502], [477, 483], [411, 435], [358, 358], [339, 286], [353, 203], [411, 143], [477, 129], [509, 134], [543, 129], [608, 143], [658, 203], [675, 286], [656, 358], [608, 435], [539, 483]] }],
    ["cloverFloret", "herb_clover_flower", "all", [384, 128, 64, 128], { box: [456, 354, 546, 482], within: [[500, 357], [520, 364], [539, 388], [542, 417], [529, 446], [519, 472], [502, 479], [483, 472], [475, 446], [460, 417], [462, 388], [481, 365]] }],
    ["cloverFloretOld", "herb_clover_flower", "all", [448, 128, 64, 128], { axis: [483, 602, 481, 708, 68], within: [[465, 600], [501, 600], [516, 650], [510, 685], [481, 708], [455, 687], [449, 650]] }],
    ["cloverFlower", "herb_clover_flower", "all", [256, 0, 128, 256], {}],
    ["leafMercuryA", "herb_mercury_leaf", 0, [0, 256, 128, 256], { tint: [1.7, 1.65, 1.3] }],
    ["leafMercuryB", "herb_mercury_leaf", 1, [128, 256, 128, 256], { tint: [1.8, 1.75, 1.3] }],
  ],
  shrub: [
    ["leafHazelA", "herb_hazel_leaf", 0, [0, 0, 128, 256], { tint: [1.3, 1.3, 1.2] }],
    ["leafHazelB", "herb_hazel_leaf", 1, [128, 0, 128, 256], { tint: [1.0, 1.05, 0.8] }],
    ["hazelSpray", "herb_hazel_spray", "all", [256, 0, 256, 256], { tint: [1.15, 1.15, 1.15] }],
  ],
  // (The dog rose in its parts: single leaflets, read along their own midribs, single petals, the ring of stamens, a bud, a hip.)
  rose: [
    ["roseLeafletA", "herb_rose_leaf", "all", [0, 0, 128, 256], { tint: [0.66, 0.84, 0.86], box: [411, 43, 605, 356], within: [[505, 40], [570, 100], [610, 200], [606, 260], [570, 320], [515, 358], [505, 358], [440, 320], [409, 260], [408, 180], [440, 110]] }],
    ["roseLeafletB", "herb_rose_leaf", "all", [128, 0, 128, 256], { tint: [0.66, 0.84, 0.86], axis: [517, 470, 786, 324, 186], within: [[515, 466], [560, 340], [660, 292], [800, 300], [800, 340], [700, 500], [560, 512], [516, 474]] }],
    ["roseLeafletC", "herb_rose_leaf", "all", [256, 0, 128, 256], { tint: [0.66, 0.84, 0.86], axis: [519, 618, 795, 580, 172], within: [[518, 612], [560, 500], [660, 500], [800, 560], [800, 600], [680, 700], [560, 690], [518, 624]] }],
    ["roseBud", "herb_rose_parts", "all", [384, 0, 128, 256], { box: [426, 82, 594, 354] }],
    ["rosePetal", "herb_rose_parts", "all", [0, 256, 128, 128], { box: [76, 148, 337, 418], tint: [0.97, 0.84, 0.9] }],
    ["roseHeart", "herb_rose_parts", "all", [128, 256, 128, 128], { box: [682, 154, 946, 424] }],
    ["roseHip", "herb_rose_parts", "all", [256, 256, 64, 128], { box: [121, 552, 260, 774] }],
    ["roseCane", "herb_rose_parts", "all", [320, 256, 64, 256], { strip: true, box: [811, 744, 846, 935], tint: [0.8, 0.98, 0.95] }],
    ["roseStalk", "herb_rose_parts", "all", [128, 384, 32, 128], { strip: true, box: [496, 380, 527, 472], tint: [0.72, 0.86, 0.75] }],
    ["leafRose", "herb_rose_leaf", "all", [384, 256, 128, 256], { tint: [0.66, 0.84, 0.86] }],
    ["roseFlower", "herb_rose_flower", "all", [0, 384, 128, 128], { tint: [0.97, 0.86, 0.92] }],
    // (A whole leafy shoot, for the bush far off only.)
    ["roseSpray", "herb_rose_spray", "all", [160, 384, 128, 128], { tint: [0.66, 0.86, 0.86], leafy: 0.95 }],
  ],
  // (The oxeye daisy: rays one by one, its middle from above, the cup of scales from behind, a bud and an old head from the side.)
  daisy: [
    ["daisyRayA", "herb_daisy_parts", "all", [0, 0, 64, 256], { box: [120, 100, 221, 464], tint: [1.13, 1.07, 1.05] }],
    ["daisyRayB", "herb_daisy_parts", "all", [64, 0, 64, 256], { box: [457, 108, 556, 459], tint: [1.13, 1.07, 1.05] }],
    ["leafDaisyA", "herb_daisy_leaves", 0, [128, 0, 64, 256], { tint: [1.25, 1.35, 1.2] }],
    ["leafDaisyB", "herb_daisy_leaves", 1, [192, 0, 64, 256], { tint: [1.35, 1.45, 1.2] }],
    ["leafDaisyC", "herb_daisy_leaves", 2, [256, 0, 64, 256], { tint: [1.4, 1.5, 1.2] }],
    ["leafDaisyD", "herb_daisy_leaves", 3, [320, 0, 64, 256], { tint: [1.45, 1.55, 1.2] }],
    ["daisyDisc", "herb_daisy_parts", "all", [384, 0, 128, 128], { box: [735, 164, 969, 403] }],
    ["daisyBud", "herb_daisy_parts", "all", [384, 128, 128, 128], { box: [97, 602, 241, 768] }],
    ["daisyFlower", "herb_daisy_flower", "all", [0, 256, 256, 256], {}],
    ["daisyOld", "herb_daisy_parts", "all", [256, 256, 128, 128], { box: [750, 602, 953, 802] }],
    ["daisyRayOld", "herb_daisy_parts", "all", [288, 384, 32, 128], { axis: [850, 706, 871, 801, 34], within: [[839, 717], [845, 707], [859, 707], [864, 727], [867, 757], [875, 787], [874, 800], [865, 795], [851, 770], [841, 740]] }],
    ["daisyCup", "herb_daisy_parts", "all", [384, 256, 128, 128], { box: [439, 690, 585, 834], tint: [1.35, 1.35, 1.25] }],
    ["stemDaisy", "herb_daisy_parts", "all", [256, 384, 32, 128], { strip: true, box: [153, 782, 185, 904], tint: [1.25, 1.3, 1.2] }],
  ],
  meadow: [
    ["sweetSide", "herb_plume_parts", "all", [0, 0, 256, 256], { box: [47, 136, 334, 420], tint: [1, 0.94, 0.78] }],
    ["campionFlower", "herb_campion_flower", "all", [256, 0, 128, 128], {}],
    ["leafSweet", "herb_plume_parts", "all", [384, 0, 128, 256], { box: [700, 106, 978, 520], grey: 0.2, tint: [1.7, 1.38, 0.72] }],
    ["sweetTop", "herb_plume_parts", "all", [0, 256, 256, 256], { box: [361, 164, 664, 476], tint: [1, 0.94, 0.78] }],
    ["thistleHead", "herb_thistle_head", "all", [256, 128, 128, 128], {}],
    ["leafThistle", "herb_thistle_leaf", "all", [256, 256, 256, 256], { tint: [1.1, 1.2, 1.0] }],
  ],
  dock: [
    ["dockSpike", "herb_dock_spike", "all", [0, 0, 128, 512], { tint: [0.86, 1.18, 0.98] }],
    ["leafDock", "herb_dock_leaf", "all", [128, 0, 256, 512], { tint: [0.68, 0.8, 0.66] }],
  ],
};
