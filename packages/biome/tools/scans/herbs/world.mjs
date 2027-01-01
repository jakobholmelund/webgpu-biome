// Pictures of the upgraded woodland fungi/lichens/ivy/sedge and the world flora catalog
// (packages/flora/src/herbs/world.ts), for ../herbs.mjs.
//
// Run: node packages/biome/tools/scans/herbs.mjs world

export const SOLID = {
  herb_world_meadow: 0.34,
  herb_world_woodland: 0.34,
  herb_world_coastal: 0.34,
  herb_world_wetland: 0.34,
  herb_world_arid_tropic: 0.34,
  herb_world_fungi: 0.36,
  herb_world_more: 0.34,
};

export const SKIN = [
  "fly_agaric_cap",
  "boletus_chanterelle_cap",
  "inkcap_cuticle",
  "agaric_inkcap_gills",
  "chanterelle_boletus_hymenium",
  "turkey_tail_top",
  "sulphur_tinder_top",
  "bark_moss_polypore",
  "bryophyte_moss",
];

// Clean 3x2 and 2x2 cell bounding boxes in 1024x1024 coordinates.
const G3 = (col, row) => [
  [8, 340],
  [342, 682],
  [684, 1016],
][col].concat([[8, 504], [506, 1016]][row]);
const B3 = (col, row) => {
  const [x0, x1, y0, y1] = G3(col, row);
  return [x0, y0, x1, y1];
};
const B2 = (col, row) => {
  const [x0, x1] = [[8, 504], [506, 1016]][col];
  const [y0, y1] = [[8, 504], [506, 1016]][row];
  return [x0, y0, x1, y1];
};

export const SHEETS = {
  // ---- Legacy 11 upgrades: mushrooms, brackets, nurse log, climbing ivy, beard lichen, forest sedge ----
  worldLegacyFungi: [
    ["flyAgaricCap", "fly_agaric_cap", 0, [0, 0, 128, 128], { fill: true }],
    ["boletusCap", "boletus_chanterelle_cap", 0, [128, 0, 128, 128], { box: [0, 0, 1024, 510], fill: true }],
    ["chanterelleCap", "boletus_chanterelle_cap", 0, [256, 0, 128, 128], { box: [0, 514, 1024, 1024], fill: true }],
    ["inkcapCap", "inkcap_cuticle", 0, [384, 0, 128, 128], { fill: true }],
    ["agaricGills", "agaric_inkcap_gills", 0, [0, 128, 128, 128], { box: [0, 0, 1024, 510], fill: true }],
    ["inkcapGills", "agaric_inkcap_gills", 0, [128, 128, 128, 128], { box: [0, 514, 1024, 1024], fill: true }],
    ["chanterelleGills", "chanterelle_boletus_hymenium", 0, [256, 128, 128, 128], { box: [0, 0, 1024, 510], fill: true }],
    ["boletusPores", "chanterelle_boletus_hymenium", 0, [384, 128, 128, 128], { box: [0, 514, 510, 1024], fill: true }],
    ["boletusStipe", "chanterelle_boletus_hymenium", 0, [0, 256, 128, 128], { box: [514, 514, 1024, 1024], fill: true }],
    ["turkeyTailTop", "turkey_tail_top", 0, [128, 256, 128, 128], { fill: true }],
    ["sulphurShelfTop", "sulphur_tinder_top", 0, [256, 256, 128, 128], { box: [0, 0, 1024, 510], fill: true }],
    ["tinderConkTop", "sulphur_tinder_top", 0, [384, 256, 128, 128], { box: [0, 514, 1024, 1024], fill: true }],
    ["nurseBark", "bark_moss_polypore", 0, [0, 384, 256, 128], { fill: true }],
    ["nurseMoss", "bryophyte_moss", 0, [256, 384, 256, 128], { fill: true }],
  ],
  worldLegacyFoliage: [
    ["ivyLeafA", "climbing_ivy_leaf", 0, [0, 0, 256, 256], {}],
    ["ivyLeafB", "climbing_ivy_leaf", 1, [256, 0, 256, 256], {}],
    ["beardThallus", "beard_lichen_thallus", "all", [0, 256, 256, 256], { thin: true }],
    ["sedgeBladeA", "sedge_blade", 0, [256, 256, 64, 256], {}],
    ["sedgeBladeB", "sedge_blade", 1, [320, 256, 64, 256], {}],
    ["sedgeBladeC", "sedge_blade", 2, [384, 256, 64, 256], {}],
    ["sedgeBladeD", "sedge_blade", 3, [448, 256, 64, 256], {}],
  ],

  // ---- New World Flora sheets ----
  worldMeadow: [
    ["wButtercup", "herb_world_meadow", "all", [0, 0, 170, 170], { box: B3(0, 0) }],
    ["wDandelion", "herb_world_meadow", "all", [170, 0, 170, 170], { box: B3(1, 0) }],
    ["wDandelionClock", "herb_world_meadow", "all", [340, 0, 172, 170], { box: B3(2, 0), grey: 0.25, thin: true }],
    ["wRedClover", "herb_world_meadow", "all", [0, 170, 170, 170], { box: B3(0, 1), grey: 0.22 }],
    ["wChicory", "herb_world_meadow", "all", [170, 170, 170, 170], { box: B3(1, 1), grey: 0.12 }],
    ["wConeflower", "herb_world_meadow", "all", [340, 170, 172, 170], { box: B3(2, 1), grey: 0.24 }],
    ["wBlackEyedSusan", "herb_world_more", "all", [0, 340, 170, 172], { box: B2(1, 0) }],
    ["wIcePlantFlower", "herb_world_more", "all", [170, 340, 170, 172], { box: B2(1, 1), grey: 0.26 }],
    ["wRosemarySprig", "herb_world_more", "all", [340, 340, 172, 172], { box: B2(0, 1), grey: 0.12, thin: true }],
  ],
  worldWoodland: [
    ["wStrawberryLeaf", "herb_world_woodland", "all", [0, 0, 170, 170], { box: B3(0, 0) }],
    ["wStrawberryBerry", "herb_world_woodland", "all", [170, 0, 170, 170], { box: B3(1, 0), grey: 0.22 }],
    ["wLilyValley", "herb_world_woodland", "all", [340, 0, 172, 256], { box: B3(2, 0), grey: 0.14 }],
    ["wPrimrose", "herb_world_woodland", "all", [0, 170, 170, 170], { box: B3(0, 1) }],
    ["wTrillium", "herb_world_woodland", "all", [170, 170, 170, 170], { box: B3(1, 1), white: true }],
    ["wBleedingHeart", "herb_world_woodland", "all", [340, 256, 172, 256], { box: B3(2, 1), grey: 0.24 }],
    ["wStaghornFrond", "herb_world_more", "all", [0, 340, 340, 172], { box: B2(0, 0), grey: 0.1 }],
  ],
  worldCoastal: [
    ["wSeaHolly", "herb_world_coastal", "all", [0, 0, 256, 256], { box: B3(0, 0), grey: 0.1 }],
    ["wHornedPoppy", "herb_world_coastal", "all", [256, 0, 128, 128], { box: B3(1, 0) }],
    ["wMountainAvens", "herb_world_coastal", "all", [384, 0, 128, 128], { box: B3(2, 1), white: true }],
    ["wSeaKaleLeaf", "herb_world_coastal", "all", [256, 128, 256, 256], { box: B3(2, 0), grey: 0.08 }],
    ["wSeaLavender", "herb_world_coastal", "all", [0, 256, 128, 256], { box: B3(0, 1), grey: 0.22, thin: true }],
    ["wPasqueflower", "herb_world_coastal", "all", [128, 256, 128, 128], { box: B3(1, 1), grey: 0.24 }],
  ],
  worldWetland: [
    ["wArrowheadLeaf", "herb_world_wetland", "all", [0, 0, 170, 256], { box: B3(0, 0) }],
    ["wArrowheadFlower", "herb_world_wetland", "all", [170, 0, 170, 170], { box: B3(1, 0), grey: 0.2 }],
    ["wSundewLeaf", "herb_world_wetland", "all", [340, 0, 172, 170], { box: B3(2, 0), grey: 0.24, thin: true }],
    ["wPickerelSpike", "herb_world_wetland", "all", [0, 256, 170, 256], { box: B3(0, 1), grey: 0.18 }],
    ["wWaterMint", "herb_world_wetland", "all", [170, 256, 170, 256], { box: B3(1, 1), grey: 0.2 }],
    ["wBogAsphodel", "herb_world_wetland", "all", [340, 256, 172, 256], { box: B3(2, 1) }],
  ],
  worldTropic: [
    ["wRedHotPoker", "herb_world_arid_tropic", "all", [0, 0, 128, 256], { box: B3(0, 0), grey: 0.22 }],
    ["wAgapanthus", "herb_world_arid_tropic", "all", [128, 0, 192, 192], { box: B3(1, 0), grey: 0.16 }],
    ["wAcanthusLeaf", "herb_world_arid_tropic", "all", [320, 0, 192, 256], { box: B3(2, 0) }],
    ["wMaidenhair", "herb_world_arid_tropic", "all", [0, 256, 170, 256], { box: B3(0, 1), thin: true }],
    ["wAnthurium", "herb_world_arid_tropic", "all", [170, 256, 170, 256], { box: B3(1, 1), grey: 0.22 }],
    ["wTorchGinger", "herb_world_arid_tropic", "all", [340, 256, 172, 256], { box: B3(2, 1), grey: 0.24 }],
  ],
  worldFungi: [
    ["wMorel", "herb_world_fungi", "all", [0, 0, 256, 256], { box: B2(0, 0) }],
    ["wPuffball", "herb_world_fungi", "all", [256, 0, 256, 256], { box: B2(1, 0) }],
    ["wParasolCap", "herb_world_fungi", "all", [0, 256, 256, 256], { box: B2(0, 1) }],
    ["wReindeerLichen", "herb_world_fungi", "all", [256, 256, 256, 256], { box: B2(1, 1), grey: 0.1, thin: true }],
  ],
};
