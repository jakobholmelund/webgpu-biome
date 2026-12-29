// The pictures of the plants of woods, heaths and bogs (packages/flora/src/herbs/forest.ts), for ../herbs.mjs. How a piece is written down: see base.mjs.
/** (The rose's stamens, see base.mjs.) */
export const SOLID = { herb_rose_parts: 0.68 };
export const SKIN = ["cloudberry_flower_fruit", "bluebell_corolla"];
export const SHEETS = {
  // Two whole twigs. A bilberry's is some 17 cm long, a crowberry's 12.
  forestTwigs: [
    ["bilberryTwig", "bilberry_foliage", 0, [0, 0, 256, 512], { tint: [0.34, 0.38, 0.8] }],
    ["crowberryTwig", "bilberry_foliage", 1, [256, 0, 256, 512], { tint: [0.52, 0.55, 0.5] }],
  ],
  forestBerries: [
    ["bilberryLeafA", "bilberry_foliage", 0, [0, 0, 128, 256], { box: [378, 282, 457, 419], alone: [415, 350], oval: 1.02, tint: [0.36, 0.38, 0.95] }],
    ["bilberryLeafB", "bilberry_foliage", 0, [128, 0, 128, 256], { box: [294, 355, 376, 481], alone: [335, 420], oval: 1.02, tint: [0.4, 0.385, 0.88] }],
    ["crowberryTip", "bilberry_foliage", 1, [384, 0, 128, 256], { box: [704, 72, 838, 309], tint: [0.6, 0.63, 0.52] }],
    ["bilberryFruit", "cloudberry_flower_fruit", 0, [0, 256, 128, 128], { box: [40, 530, 480, 990], fill: true, tint: [0.5, 0.52, 0.6] }],
    ["crowberryFruit", "cloudberry_flower_fruit", 0, [128, 256, 128, 128], { box: [560, 760, 980, 1000], fill: true }],
    ["stemBilberry", "bilberry_foliage", 0, [256, 256, 64, 128], { box: [250, 588, 284, 662], strip: true, tint: [0.8, 0.55, 3] }],
    ["stemCrowberry", "bilberry_foliage", 1, [320, 256, 64, 128], { box: [752, 850, 800, 940], strip: true, tint: [0.62, 0.5, 0.55] }],
    // (A bilberry's bell is waxy, greenish and flushed with rose: this is a white petal's skin, dyed.)
    ["bilberryBell", "anemone_star_flower", 0, [384, 256, 64, 64], { cut: [0.3, 0.3, 0.7, 0.75], fill: true, tint: [0.5, 0.36, 0.24] }],
  ],
  // Ling. Its flowers are paler in the picture than on a heath in August; the spikes stand on, dried, through the winter.
  forestHeather: [
    ["heatherSpikeA", "heather_sprig", "all", [0, 0, 64, 256], { box: [192, 152, 280, 512], alone: [229, 300], without: [[262, 440, 290, 520], [180, 440, 200, 520]], tint: [0.72, 0.6, 0.94] }],
    ["heatherSpikeB", "heather_sprig", "all", [64, 0, 64, 256], { box: [478, 70, 566, 384], tint: [0.72, 0.6, 0.94] }],
    ["heatherDry", "herb_forest_heath", "all", [128, 0, 64, 256], { box: [806, 562, 904, 946], tint: [0.56, 0.62, 0.64] }],
    ["heatherTip", "herb_forest_heath", "all", [192, 0, 64, 128], { box: [132, 545, 212, 700], alone: [171, 620], tint: [0.9, 0.94, 1] }],
    ["stemHeather", "heather_sprig", "all", [192, 128, 64, 128], { box: [512, 896, 524, 942], strip: true, tint: [1.5, 1.4, 1.3] }],
    ["heatherCrown", "heather_sprig", "all", [256, 0, 128, 256], { box: [394, 70, 634, 480], tint: [0.72, 0.6, 0.94] }],
    ["heatherCrownDry", "heather_sprig", "all", [384, 0, 128, 256], { box: [394, 70, 634, 480], tint: [0.56, 0.45, 0.25] }],
    ["heatherShootA", "heather_sprig", "all", [0, 256, 128, 256], { box: [146, 630, 340, 952], without: [[140, 600, 172, 690]], tint: [1.05, 1, 1.1] }],
    ["heatherShootB", "heather_sprig", "all", [128, 256, 128, 256], { box: [446, 632, 616, 952], tint: [1.05, 1, 1.1] }],
    ["heatherShootC", "heather_sprig", "all", [256, 256, 128, 256], { box: [718, 630, 876, 950], without: [[850, 640, 890, 690]], tint: [1.05, 1, 1.1] }],
    ["heatherShootD", "herb_forest_heath", "all", [384, 256, 128, 256], { box: [58, 542, 292, 986], tint: [0.8, 0.86, 1] }],
  ],
  // Bell heather, and its bells gone russet.
  forestErica: [
    ["ericaSpray", "herb_forest_heath", "all", [0, 0, 256, 512], { box: [86, 40, 250, 336], tint: [0.84, 0.86, 0.92] }],
    ["ericaDry", "herb_forest_heath", "all", [256, 0, 128, 256], { box: [86, 40, 250, 336], tint: [0.66, 1.5, 0.34] }],
    ["ericaShoot", "herb_forest_heath", "all", [384, 0, 64, 256], { box: [804, 44, 918, 484], tint: [0.9, 0.92, 1] }],
    ["stemErica", "herb_forest_heath", "all", [448, 0, 64, 128], { box: [164, 440, 174, 478], strip: true, tint: [0.8, 0.8, 0.8] }],
    ["ericaBell", "herb_forest_heath", "all", [256, 256, 128, 128], { box: [436, 168, 590, 410], fill: true, tint: [0.84, 0.86, 0.92] }],
    ["ericaSprig", "herb_forest_heath", "all", [384, 256, 128, 128], { box: [112, 322, 222, 456], tint: [0.9, 0.92, 1] }],
  ],
  forestBluebell: [
    ["bluebellSpray", "herb_forest_bluebell", "all", [0, 0, 256, 512], { box: [92, 76, 504, 944], tint: [0.62, 0.64, 0.96] }],
    ["bluebellA", "herb_forest_bluebell", "all", [256, 0, 128, 256], { box: [550, 80, 734, 356], tint: [0.62, 0.64, 0.96] }],
    ["bluebellB", "herb_forest_bluebell", "all", [384, 0, 128, 256], { box: [776, 80, 944, 354], tint: [0.62, 0.64, 0.96] }],
    ["bluebellMouth", "herb_forest_bluebell", "all", [256, 256, 128, 128], { box: [538, 430, 738, 656], tint: [0.62, 0.64, 0.96] }],
    ["bluebellTepal", "herb_forest_bluebell", "all", [384, 256, 64, 256], { box: [600, 706, 677, 942], tint: [0.62, 0.64, 0.96] }],
    ["bluebellBud", "herb_forest_bluebell", "all", [448, 256, 64, 128], { box: [828, 455, 896, 654], alone: [862, 550], tint: [0.62, 0.64, 0.96] }],
    ["bluebellBract", "herb_forest_bluebell", "all", [448, 384, 64, 128], { box: [804, 746, 858, 942], tint: [0.62, 0.64, 0.96] }],
    ["bluebellHeart", "herb_forest_bluebell", "all", [320, 384, 64, 64], { box: [598, 500, 678, 588], fill: true, tint: [0.62, 0.64, 0.96] }],
    ["bluebellPair", "herb_forest_bluebell", "all", [320, 448, 128, 64], { box: [156, 168, 360, 380], tint: [0.62, 0.64, 0.96] }],
    ["stemBluebell", "herb_forest_bluebell", "all", [256, 384, 64, 128], { box: [108, 700, 168, 930], strip: true, tint: [0.46, 0.6, 1.1] }],
  ],
  forestLeaves: [
    ["bluebellLeafA", "bluebell_ramsons_leaf", 0, [0, 0, 64, 512]],
    ["bluebellLeafB", "bluebell_ramsons_leaf", 1, [64, 0, 64, 512]],
    ["ramsonsLeaf", "bluebell_ramsons_leaf", 2, [128, 0, 128, 256], { cut: [0, 0, 1, 0.72], tint: [1.3, 1.42, 1.05] }],
    ["ramsonsStalk", "bluebell_ramsons_leaf", 2, [128, 448, 64, 64], { box: [748, 730, 778, 940], strip: true, tint: [0.86, 0.95, 0.8] }],
    ["anemoneLeaf", "anemone_cloudberry_leaf", 0, [256, 0, 256, 256], { cut: [0, 0, 1, 0.85], without: [[252, 584, 282, 720]], tint: [0.74, 0.82, 0.9] }],
    ["cloudberryLeaf", "anemone_cloudberry_leaf", 1, [256, 256, 256, 256], { cut: [0, 0, 1, 0.76], without: [[750, 560, 784, 790]], tint: [0.86, 0.88, 1] }],
    ["sorrelLeaflet", "wood_sorrel_leaf", 0, [128, 256, 128, 128], { box: [280, 160, 724, 512], without: [[280, 428, 390, 512], [280, 468, 445, 512], [612, 428, 724, 512], [556, 468, 724, 512]], tint: [0.8, 0.62, 1.4] }],
    ["stemAnemone", "herb_stems", 2, [192, 384, 64, 128], { strip: true, tint: [0.66, 1.3, 0.85] }],
    ["sorrelTrefoil", "wood_sorrel_leaf", 0, [128, 384, 64, 64], { box: [130, 160, 870, 850], tint: [0.8, 0.62, 1.4] }],
  ],
  forestFlowers: [
    ["ramsonsUmbel", "herb_forest_white", "all", [0, 0, 256, 256], { box: [60, 200, 358, 474], white: true }],
    ["ramsonsStar", "herb_forest_white", "all", [256, 0, 128, 128], { box: [390, 198, 634, 474], white: true }],
    ["sorrelFlower", "herb_forest_white", "all", [384, 0, 128, 128], { box: [682, 203, 952, 465], white: true }],
    ["anemoneFlower", "forest_blossoms", "all", [256, 256, 128, 128], { box: [62, 212, 276, 452], alone: [170, 336], white: true, tint: [0.76, 0.7, 0.9] }],
    ["anemonePetal", "anemone_star_flower", 0, [384, 256, 64, 128], { tint: [0.75, 0.75, 0.98] }],
    ["ramsonsPetal", "ramsons_sorrel_flower", 0, [448, 256, 64, 128], { tint: [0.74, 0.74, 0.78] }],
    ["sorrelPetal", "ramsons_sorrel_flower", 1, [0, 384, 128, 128], { tint: [0.74, 0.74, 0.8] }],
    ["anemoneHeart", "forest_blossoms", "all", [448, 384, 64, 64], { box: [128, 294, 212, 378], white: true }],
    ["anemoneStamens", "herb_rose_parts", "all", [128, 384, 128, 128], { box: [682, 154, 946, 424], tint: [1, 1.16, 0.9] }],
    ["ramsonsHeart", "herb_forest_white", "all", [448, 448, 64, 64], { box: [484, 308, 540, 366] }],
    ["sorrelHeart", "herb_forest_white", "all", [384, 384, 64, 64], { box: [780, 300, 856, 376] }],
  ],
  forestCistus: [
    // (The shoots and the flower of the new picture are a crisp-leaved kind's. The leaves near the eye are the grey kind's own, flat and oval.)
    ["cistusShootA", "cistus_foliage", 0, [0, 0, 128, 256], { box: [312, 54, 698, 960], grey: 0, tint: [0.65, 0.69, 0.66] }],
    ["cistusShootB", "herb_forest_cistus", "all", [0, 256, 256, 256], { box: [344, 542, 618, 926], grey: 0, tint: [1.33, 1.15, 1.72] }],
    ["cistusLeaf", "cistus_foliage", 0, [128, 0, 128, 256], { box: [368, 199, 470, 395], turn: -48.6, alone: [418, 297], oval: 1.03, without: [[495, 322, 524, 353]], grey: 0, tint: [0.59, 0.6, 0.56] }],
    ["cistusFlower", "herb_forest_cistus", "all", [256, 0, 256, 256], { box: [82, 84, 452, 444], grey: 0.1 }],
    ["cistusBoss", "herb_forest_cistus", "all", [256, 256, 128, 128], { box: [518, 176, 724, 380], grey: 0 }],
    ["cistusBud", "herb_forest_cistus", "all", [384, 256, 64, 128], { box: [804, 162, 916, 330], grey: 0 }],
    ["cistusPetal", "cistus_blossom", 0, [256, 384, 128, 128], { grey: 0, tint: [0.76, 0.56, 0.74] }],
    ["stemCistus", "herb_forest_cistus", "all", [384, 384, 64, 128], { box: [878, 600, 930, 900], strip: true }],
    ["stemCistusYoung", "herb_forest_cistus", "all", [448, 384, 64, 128], { box: [196, 886, 208, 932], strip: true }],
  ],
  forestBog: [
    ["cottonTuft", "sedge_rush", 0, [0, 0, 256, 256], { box: [96, 300, 936, 936], grey: 0, thin: true }],
    ["cottonPlume", "cottongrass_plume", 0, [256, 0, 256, 256], { cut: [0, 0, 1, 0.88], grey: 0, thin: true, tint: [0.84, 0.88, 0.86] }],
    ["cottonBlade", "sedge_blade", 1, [0, 256, 64, 128], { box: [372, 200, 432, 760], strip: true }],
    ["cottonStraw", "sedge_blade", 1, [64, 256, 64, 128], { box: [172, 856, 202, 950], strip: true, tint: [0.42, 0.58, 0.74] }],
    ["cloudberryDrupelet", "cloudberry_flower_fruit", 0, [128, 256, 128, 128], { box: [395, 55, 630, 305], fill: true, tint: [0.74, 0.78, 0.45] }],
    ["cloudberrySepal", "herb_forest_white", "all", [256, 256, 64, 128], { box: [747, 730, 812, 788], without: [[740, 700, 773, 748]] }],
    ["cloudberryFruit", "herb_forest_white", "all", [320, 256, 128, 128], { box: [690, 580, 942, 832], tint: [0.92, 0.98, 0.4] }],
    ["cloudberryFlower", "herb_forest_white", "all", [0, 384, 128, 128], { box: [374, 566, 650, 832], white: true }],
  ],
};
