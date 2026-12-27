// The pictures of the plants of the tropics (packages/flora/src/herbs/tropic.ts), for ../herbs.mjs.
// How a piece is written: see base.mjs. Sheets here have names that start with "tropic".
// (`leafy` is for leaves with narrow gaps: the magenta behind them leaves crimson at the tears, where a dry edge is brown.)
export const SHEETS = {
  tropicStems: [
    ["trunkBanana", "herb_tropic_stems", 0, [0, 0, 128, 512], { strip: true, cut: [0, 0.3, 1, 1] }],
    ["trunkFern", "herb_tropic_stems", 1, [128, 0, 128, 512], { strip: true, tint: [2.6, 2.6, 2.6] }],
    ["caneBamboo", "herb_tropic_stems", 2, [256, 0, 64, 512], { strip: true }],
    ["stemMonstera", "herb_tropic_stems", 3, [320, 0, 64, 512], { strip: true, tint: [0.55, 0.62, 0.55] }],
    ["stalkTaro", "herb_tropic_stems", 4, [384, 0, 64, 512], { strip: true }],
    ["rootAir", "herb_tropic_stems", 5, [448, 0, 64, 512], { strip: true }],
  ],
  tropicMonstera: [
    ["leafMonsteraA", "herb_tropic_monstera", 0, [0, 0, 256, 512], { tint: [1.08, 1, 0.8] }],
    ["leafMonsteraB", "herb_tropic_monstera", 1, [256, 0, 256, 512], { tint: [1.08, 1, 0.8] }],
  ],
  tropicMonsteraOld: [
    ["leafMonsteraYoung", "herb_tropic_monstera_two", 0, [0, 0, 256, 256], {}],
    ["leafMonsteraTorn", "herb_tropic_monstera_two", 1, [256, 0, 256, 256], { leafy: 2 }],
    ["leafMonsteraOld", "herb_tropic_monstera_two", 2, [0, 256, 256, 256], {}],
  ],
  // (What is dry or lies at the foot of the tall ones: a yellow and two dead strips of banana leaf, the sheaths, a shoot and a cut cane of the bamboo.)
  tropicDry: [
    ["stripBananaOld", "herb_tropic_banana_strips", 5, [0, 0, 64, 256], {}],
    ["stripBananaDeadA", "herb_tropic_banana_strips", 6, [64, 0, 64, 256], {}],
    ["stripBananaDeadB", "herb_tropic_banana_strips", 7, [128, 0, 64, 256], {}],
    ["canesBamboo", "herb_tropic_bamboo_canes", "all", [192, 0, 64, 256], {}],
    ["boughBamboo", "herb_tropic_bamboo_bough", "all", [256, 0, 256, 256], { cut: [-0.045, -0.045, 1.045, 1.045], leafy: 1.9 }],
    ["shootBamboo", "herb_tropic_bamboo_foot", 0, [0, 256, 128, 256], { strip: true, cut: [0, 0.17, 1, 0.99] }],
    ["sheathBambooA", "herb_tropic_bamboo_foot", 1, [128, 256, 128, 256], {}],
    ["sheathBambooB", "herb_tropic_bamboo_foot", 2, [256, 256, 128, 256], {}],
    ["stumpBamboo", "herb_tropic_bamboo_foot", 3, [384, 256, 128, 256], { strip: true, cut: [0, 0.02, 1, 0.98] }],
  ],
  tropicBananaLeaf: [
    ["leafBanana", "herb_tropic_banana_leaf", 0, [0, 0, 256, 512], { cut: [0, 0, 1, 0.92], leafy: 1.7 }],
    ["leafBananaDead", "herb_tropic_banana_leaf", 1, [256, 0, 256, 512], {}],
  ],
  tropicTreeFern: [
    ["frondFern", "herb_tropic_fern_fronds", 0, [0, 0, 256, 512], { tint: [0.58, 0.64, 0.66] }],
    ["pinnaFern", "herb_tropic_fern_fronds", 2, [256, 0, 128, 512], { tint: [0.58, 0.64, 0.66] }],
    ["frondFernDead", "herb_tropic_fern_fronds", 1, [384, 0, 128, 512], { tint: [0.6, 1.02, 0.8] }],
  ],
  tropicNestFern: [
    ["frondNestA", "herb_tropic_nest_fern", 0, [0, 0, 128, 512], {}],
    ["frondNestB", "herb_tropic_nest_fern", 1, [128, 0, 128, 512], {}],
    ["frondNestC", "herb_tropic_nest_fern", 2, [256, 0, 128, 512], {}],
    ["frondNestDead", "herb_tropic_nest_fern", 3, [384, 0, 128, 512], {}],
  ],
  // (The leaves alone: their stalks are drawn as stems.)
  tropicPaddle: [
    ["leafHeliconiaA", "herb_tropic_paddles", 0, [0, 0, 128, 512], { cut: [0, 0, 1, 0.875] }],
    ["leafHeliconiaB", "herb_tropic_paddles", 1, [128, 0, 128, 512], { cut: [0, 0, 1, 0.885] }],
    ["leafStrelitzia", "herb_tropic_paddles", 2, [256, 0, 128, 512], { cut: [0, 0, 1, 0.835], tint: [1.12, 1, 1.25] }],
    ["leafPaddleDead", "herb_tropic_paddles", 3, [384, 0, 128, 512], {}],
  ],
  // (The yellow one is the old leaf's own picture, tinted.)
  tropicTaro: [
    ["leafTaroA", "herb_tropic_elephant_ear", 0, [0, 0, 256, 512], {}],
    ["leafTaroB", "herb_tropic_elephant_ear", 1, [256, 0, 256, 256], {}],
    ["leafTaroOld", "herb_tropic_elephant_ear", 1, [256, 256, 256, 256], { tint: [2.9, 1.45, 0.5] }],
  ],
  tropicFlowers: [
    ["spikeHeliconia", "herb_tropic_heliconia_flower", 0, [0, 0, 256, 512], {}],
    ["bractHeliconiaA", "herb_tropic_heliconia_flower", 1, [256, 0, 128, 256], {}],
    ["bractHeliconiaB", "herb_tropic_heliconia_flower", 2, [384, 0, 128, 256], {}],
    ["sepalStrelitziaA", "herb_tropic_strelitzia", 0, [256, 256, 64, 256], {}],
    ["sepalStrelitziaB", "herb_tropic_strelitzia", 1, [320, 256, 64, 256], {}],
    ["petalStrelitzia", "herb_tropic_strelitzia", 2, [384, 256, 64, 256], {}],
    ["beakStrelitzia", "herb_tropic_strelitzia", 3, [448, 256, 64, 256], {}],
  ],
  tropicBamboo: [
    ["sprayBambooA", "herb_tropic_bamboo", 0, [0, 0, 256, 256], { cut: [0, 0, 1, 0.88], leafy: 1.9 }],
    ["sprayBambooB", "herb_tropic_bamboo", 1, [256, 0, 256, 256], { cut: [0, 0, 1, 0.88], leafy: 1.9 }],
    ["sprayBambooC", "herb_tropic_bamboo", 2, [0, 256, 256, 256], { cut: [0, 0, 1, 0.88], leafy: 1.9 }],
    ["sprayBambooD", "herb_tropic_bamboo", 3, [256, 256, 256, 256], { cut: [0, 0, 1, 0.88], leafy: 1.9 }],
  ],
  tropicBromeliad: [
    ["strapGreenA", "herb_tropic_bromeliad", 0, [0, 0, 96, 512], { tint: [1.35, 1.2, 0.9] }],
    ["strapGreenB", "herb_tropic_bromeliad", 1, [96, 0, 96, 512], { tint: [1.35, 1.2, 0.9] }],
    ["strapGreenC", "herb_tropic_bromeliad", 2, [192, 0, 96, 512], { tint: [1.35, 1.2, 0.9] }],
    ["strapHalf", "herb_tropic_bromeliad", 3, [288, 0, 96, 512], { tint: [0.8, 1.2, 0.95] }],
    ["strapRedA", "herb_tropic_bromeliad", 4, [384, 0, 128, 256], { tint: [0.46, 0.62, 0.95] }],
    ["strapRedB", "herb_tropic_bromeliad", 5, [384, 256, 128, 256], { tint: [0.62, 0.9, 0.85] }],
  ],
  tropicCalathea: [
    ["leafCalatheaA", "herb_tropic_calathea", 0, [0, 0, 128, 512], { cut: [0, 0, 1, 0.925] }],
    ["leafCalatheaB", "herb_tropic_calathea", 1, [128, 0, 128, 512], { cut: [0, 0, 1, 0.928] }],
    ["leafCalatheaYoung", "herb_tropic_calathea", 2, [256, 0, 128, 512], { cut: [0, 0, 1, 0.89], tint: [0.62, 0.72, 0.6] }],
    ["leafCalatheaOld", "herb_tropic_calathea", 3, [384, 0, 128, 512], { cut: [0, 0, 1, 0.915] }],
  ],
};
