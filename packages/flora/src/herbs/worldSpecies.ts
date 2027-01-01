// Upgraded core woodland fungi/epiphytes/sedge habits (`LEGACY_HABITS`) and 51 new world flora species
// (`WORLD_HABITS`, `WORLD_SPECIES`) spanning meadows, woodlands, coasts, alpine ridges, bogs, wetlands,
// Mediterranean scrub, savannas, tropical rainforests, and woodland fungi.
// How each grows is in world.ts; their studio scan sheets live in worldCells.ts.

import type { FloraSpecies } from "../species.ts";

/** Upgraded habits for the 11 remaining core species in `ALL_FLORA_SPECIES` (kept out of `HERB_FLORA_SPECIES` like `FOREST_HABITS`). */
export const LEGACY_HABITS = {
  flyAgaric: "Crimson spotted mushroom cap over ivory gills (fly agaric)",
  chanterelle: "Golden funnel-shaped woodland mushroom (chanterelle)",
  boletus: "Stout chestnut-capped penny bun mushroom (boletus)",
  inkcap: "Clustered pleated ash-grey bell mushrooms (inkcap)",
  tinderConk: "Woody grey hoof bracket fungus (tinder conk)",
  sulphurShelf: "Tiered saffron-and-lemon bracket shelves (chicken of the woods)",
  turkeyTail: "Banded velvety fan brackets (turkey tail)",
  climbingIvy: "Trailing lobed dark-green ivy shoots (Atlantic ivy)",
  beardLichen: "Draping pale grey-green lichen strands (beard lichen)",
  nurseLog: "Mossy decaying woodland log with tiny brackets (nurse log)",
  forestSedge: "Arching fountain tussock of keeled sedge blades (wood sedge)",
} as const satisfies Record<string, string>;

/** Habits of the 51 new world flora species. */
export const WORLD_HABITS = {
  // Meadow & wayside (10)
  buttercup: "Glossy golden cups on branched stems (meadow buttercup)",
  dandelion: "Yellow ray heads and white seed clocks over jagged leaves (dandelion)",
  purpleLoosestrife: "Tall magenta-purple wetland spikes (purple loosestrife)",
  redClover: "Crimson globular flower heads over trefoil leaves (red clover)",
  wildCarrot: "Lacy white umbels over feathery foliage (Queen Anne's lace)",
  knapweed: "Tufted purple thistle-like heads on wiry stems (black knapweed)",
  chicory: "Stiff upright stalks studded with sky-blue rays (wild chicory)",
  eveningPrimrose: "Leafy spikes of lemon-yellow saucer blooms (evening primrose)",
  blackEyedSusan: "Golden-orange ray heads with dark chocolate cones (black-eyed Susan)",
  purpleConeflower: "Drooping rose-purple rays around copper domes (purple coneflower)",
  // Woodland understory (8)
  wildStrawberry: "Toothed trefoil leaves with white blooms and scarlet berries (wild strawberry)",
  lilyOfTheValley: "Broad sheathing leaves and nodding white bell racemes (lily of the valley)",
  primrose: "Crinkled rosette with pale sulphur-yellow flowers (primrose)",
  herbRobert: "Reddish cut leaves with bright magenta cranesbills (herb Robert)",
  deadNettle: "Opposite serrated leaves with hooded cream flower whorls (white dead-nettle)",
  trillium: "Three-leaf whorl topped by a pure white three-petal star (white trillium)",
  bleedingHeart: "Feathery foliage with arching sprays of pink lockets (Pacific bleeding heart)",
  solomonsSeal: "Arching single stems hung with pale green-tipped bells (Solomon's seal)",
  // Coastal, cliff & dune (6)
  seaHolly: "Spiny metallic steel-blue bracts and globe heads (sea holly)",
  samphire: "Fleshy glaucous succulent branches with yellow-green umbels (rock samphire)",
  seaKale: "Wavy waxy blue-grey leaves under frothy white blooms (sea kale)",
  yellowHornedPoppy: "Silvery rosette with lemon-gold cups and curved pods (yellow horned poppy)",
  seaLavender: "Leathery basal leaves under airy violet-lilac sprays (sea lavender)",
  icePlant: "Trailing fleshy fingers studded with vibrant magenta rays (coastal ice plant)",
  // Alpine, arctic & moorland (6)
  alpinePasqueflower: "Silky silver-haired nodding violet cups (alpine pasqueflower)",
  mountainAvens: "Low scalloped mat with eight-petalled cream flowers (mountain avens)",
  purpleSaxifrage: "Tight mossy alpine cushion of magenta jewels (purple saxifrage)",
  alpineArnica: "Paired hairy leaves topped by warm orange-gold daisies (mountain arnica)",
  arcticPoppy: "Low tufted rosette with nodding lemon-yellow cups (arctic poppy)",
  bogMyrtle: "Aromatic moorland shrub with grey-green leaves and catkins (bog myrtle)",
  // Bog, wetland & aquatic marginal (6)
  bogAsphodel: "Small sword fans with golden starry spires (bog asphodel)",
  sundew: "Tiny crimson rosette of glistening sticky paddles (round-leaved sundew)",
  waterMint: "Square stems with paired leaves and lilac pom-poms (water mint)",
  arrowhead: "Crisp arrow-shaped emergent leaves and white three-petal blooms (arrowhead)",
  sweetFlag: "Tall wavy yellow-green sword fans with finger spadix (sweet flag)",
  pickerelweed: "Glossy heart-lance leaves and bright violet spikes (pickerelweed)",
  // Arid, Mediterranean & savanna (6)
  rosemary: "Woody aromatic needle twigs studded with pale blue flowers (wild rosemary)",
  thyme: "Creeping woody mat of tiny leaves and pink-lilac florets (wild thyme)",
  agapanthus: "Arching strap leaves under spherical sky-blue umbels (African lily)",
  redHotPoker: "Grassy clump topped by flaming scarlet-to-yellow torches (red-hot poker)",
  desertMarigold: "Woolly silver mound with bright canary-yellow discs (desert marigold)",
  acanthus: "Glossy deeply lobed leaves with tall hooded spikes (bear's breeches)",
  // Tropical, subtropical & ferns (5)
  maidenhairFern: "Hair-thin jet-black arching stems with delicate fan leaflets (maidenhair fern)",
  staghornFern: "Shield fronds and drooping forked antler fronds (staghorn fern)",
  anthurium: "Glossy heart leaves and lacquered scarlet spathe (flamingo flower)",
  gingerTorch: "Leafy tropical stalks with glowing waxy crimson torches (torch ginger)",
  gingerLily: "Lush cane stems with fragrant yellow-and-red spires (Kahili ginger)",
  // Woodland fungi & lichens (4)
  morel: "Honeycomb-pitted golden-tan conical mushroom (yellow morel)",
  puffball: "Clustered pear-shaped warted cream fungi (common puffball)",
  parasolMushroom: "Tall slender stem under a wide scaly umbrella cap (parasol mushroom)",
  reindeerLichen: "Coral-like silver-grey branching lichen cushion (reindeer moss)",
} as const satisfies Record<string, string>;

export const WORLD_WOODY: readonly (keyof typeof LEGACY_HABITS | keyof typeof WORLD_HABITS)[] = [
  "tinderConk",
  "turkeyTail",
  "climbingIvy",
  "beardLichen",
  "nurseLog",
  "forestSedge",
  "seaHolly",
  "samphire",
  "icePlant",
  "mountainAvens",
  "purpleSaxifrage",
  "bogMyrtle",
  "rosemary",
  "thyme",
  "staghornFern",
  "anthurium",
  "reindeerLichen",
];

export const WORLD_SPECIES = {
  // ---- Meadow & wayside ----
  buttercup: {
    id: "buttercup", name: "Meadow buttercup", latin: "Ranunculus acris", archetype: "forb", season: "summerHerb",
    height: 0.48, radius: 0.2, foliageColor: "#487430", baseColor: "#4a6c2d", accentColor: "#f2c618", accentShare: 0.9,
    parts: 6, arch: 0.3, pinnate: 0, stiffness: 0.32, maxRange: 70, habit: "buttercup",
  },
  dandelion: {
    id: "dandelion", name: "Dandelion", latin: "Taraxacum officinale", archetype: "forb", season: "summerHerb",
    height: 0.26, radius: 0.18, foliageColor: "#4a7830", baseColor: "#4e7030", accentColor: "#f5c816", accentShare: 0.92,
    parts: 6, arch: 0.28, pinnate: 0, stiffness: 0.35, maxRange: 60, habit: "dandelion",
  },
  purpleLoosestrife: {
    id: "purpleLoosestrife", name: "Purple loosestrife", latin: "Lythrum salicaria", archetype: "forb", season: "summerHerb",
    height: 1.25, radius: 0.32, foliageColor: "#4a6e34", baseColor: "#5e4a3a", accentColor: "#b6349a", accentShare: 0.92,
    parts: 4, arch: 0.2, pinnate: 0, stiffness: 0.48, maxRange: 105, habit: "purpleLoosestrife",
  },
  redClover: {
    id: "redClover", name: "Red clover", latin: "Trifolium pratense", archetype: "forb", season: "summerHerb",
    height: 0.32, radius: 0.18, foliageColor: "#487236", baseColor: "#4a6632", accentColor: "#c24472", accentShare: 0.88,
    parts: 6, arch: 0.3, pinnate: 0, stiffness: 0.35, maxRange: 60, habit: "redClover",
  },
  wildCarrot: {
    id: "wildCarrot", name: "Queen Anne's lace", latin: "Daucus carota", archetype: "forb", season: "summerHerb",
    height: 0.88, radius: 0.34, foliageColor: "#537636", baseColor: "#58723a", accentColor: "#f6f5ee", accentShare: 0.9,
    parts: 4, arch: 0.28, pinnate: 1, stiffness: 0.45, maxRange: 95, habit: "wildCarrot",
  },
  knapweed: {
    id: "knapweed", name: "Black knapweed", latin: "Centaurea nigra", archetype: "forb", season: "summerHerb",
    height: 0.65, radius: 0.24, foliageColor: "#546e3c", baseColor: "#4a5a34", accentColor: "#a23e96", accentShare: 0.88,
    parts: 5, arch: 0.25, pinnate: 0, stiffness: 0.5, maxRange: 80, habit: "knapweed",
  },
  chicory: {
    id: "chicory", name: "Wild chicory", latin: "Cichorium intybus", archetype: "forb", season: "summerHerb",
    height: 0.92, radius: 0.26, foliageColor: "#52703a", baseColor: "#5c6c42", accentColor: "#6e98ea", accentShare: 0.86,
    parts: 4, arch: 0.2, pinnate: 0, stiffness: 0.55, maxRange: 90, habit: "chicory",
  },
  eveningPrimrose: {
    id: "eveningPrimrose", name: "Evening primrose", latin: "Oenothera biennis", archetype: "forb", season: "summerHerb",
    height: 1.05, radius: 0.28, foliageColor: "#567638", baseColor: "#686e42", accentColor: "#f2df3c", accentShare: 0.9,
    parts: 3, arch: 0.22, pinnate: 0, stiffness: 0.52, maxRange: 95, habit: "eveningPrimrose",
  },
  blackEyedSusan: {
    id: "blackEyedSusan", name: "Black-eyed Susan", latin: "Rudbeckia hirta", archetype: "forb", season: "summerHerb",
    height: 0.72, radius: 0.26, foliageColor: "#4c6c34", baseColor: "#4a6230", accentColor: "#f0a410", accentShare: 0.92,
    parts: 5, arch: 0.26, pinnate: 0, stiffness: 0.46, maxRange: 85, habit: "blackEyedSusan",
  },
  purpleConeflower: {
    id: "purpleConeflower", name: "Purple coneflower", latin: "Echinacea purpurea", archetype: "forb", season: "summerHerb",
    height: 0.88, radius: 0.28, foliageColor: "#496c34", baseColor: "#4e5e32", accentColor: "#ce68a2", accentShare: 0.92,
    parts: 5, arch: 0.24, pinnate: 0, stiffness: 0.52, maxRange: 90, habit: "purpleConeflower",
  },

  // ---- Woodland understory ----
  wildStrawberry: {
    id: "wildStrawberry", name: "Wild strawberry", latin: "Fragaria vesca", archetype: "forb", season: "deciduous",
    height: 0.16, radius: 0.18, foliageColor: "#4a7a32", baseColor: "#4c6230", accentColor: "#dc2420", accentShare: 0.85,
    parts: 8, arch: 0.42, pinnate: 0, stiffness: 0.42, maxRange: 45, habit: "wildStrawberry",
  },
  lilyOfTheValley: {
    id: "lilyOfTheValley", name: "Lily of the valley", latin: "Convallaria majalis", archetype: "forb", season: "vernal",
    height: 0.24, radius: 0.18, foliageColor: "#3e6e2e", baseColor: "#325626", accentColor: "#f5f5ee", accentShare: 0.9,
    parts: 5, arch: 0.35, pinnate: 0, stiffness: 0.44, maxRange: 50, habit: "lilyOfTheValley",
  },
  primrose: {
    id: "primrose", name: "Primrose", latin: "Primula vulgaris", archetype: "forb", season: "vernal",
    height: 0.16, radius: 0.16, foliageColor: "#4e7c34", baseColor: "#3e6028", accentColor: "#f0e472", accentShare: 0.92,
    parts: 7, arch: 0.36, pinnate: 0, stiffness: 0.45, maxRange: 48, habit: "primrose",
  },
  herbRobert: {
    id: "herbRobert", name: "Herb Robert", latin: "Geranium robertianum", archetype: "forb", season: "summerHerb",
    height: 0.32, radius: 0.22, foliageColor: "#547234", baseColor: "#8a3832", accentColor: "#dc5aa2", accentShare: 0.85,
    parts: 6, arch: 0.4, pinnate: 1, stiffness: 0.32, maxRange: 52, habit: "herbRobert",
  },
  deadNettle: {
    id: "deadNettle", name: "White dead-nettle", latin: "Lamium album", archetype: "forb", season: "summerHerb",
    height: 0.52, radius: 0.22, foliageColor: "#446c2e", baseColor: "#3f5e2c", accentColor: "#f4f2e8", accentShare: 0.86,
    parts: 5, arch: 0.25, pinnate: 0, stiffness: 0.42, maxRange: 68, habit: "deadNettle",
  },
  trillium: {
    id: "trillium", name: "White trillium", latin: "Trillium grandiflorum", archetype: "forb", season: "vernal",
    height: 0.32, radius: 0.18, foliageColor: "#3d6a2c", baseColor: "#325224", accentColor: "#f7f7f2", accentShare: 0.94,
    parts: 3, arch: 0.28, pinnate: 0, stiffness: 0.5, maxRange: 54, habit: "trillium",
  },
  bleedingHeart: {
    id: "bleedingHeart", name: "Pacific bleeding heart", latin: "Dicentra formosa", archetype: "forb", season: "vernal",
    height: 0.42, radius: 0.26, foliageColor: "#4f7a58", baseColor: "#48684e", accentColor: "#de6c9c", accentShare: 0.9,
    parts: 5, arch: 0.45, pinnate: 1, stiffness: 0.36, maxRange: 62, habit: "bleedingHeart",
  },
  solomonsSeal: {
    id: "solomonsSeal", name: "Solomon's seal", latin: "Polygonatum multiflorum", archetype: "forb", season: "deciduous",
    height: 0.68, radius: 0.34, foliageColor: "#427034", baseColor: "#4e6234", accentColor: "#edf2e2", accentShare: 0.82,
    parts: 3, arch: 0.62, pinnate: 0, stiffness: 0.44, maxRange: 75, habit: "solomonsSeal",
  },

  // ---- Coastal, cliff & dune ----
  seaHolly: {
    id: "seaHolly", name: "Sea holly", latin: "Eryngium maritimum", archetype: "forb", season: "evergreen",
    height: 0.46, radius: 0.26, foliageColor: "#6d8f9c", baseColor: "#627c84", accentColor: "#6a8ec4", accentShare: 0.88,
    parts: 5, arch: 0.28, pinnate: 0, stiffness: 0.72, maxRange: 68, habit: "seaHolly",
  },
  samphire: {
    id: "samphire", name: "Rock samphire", latin: "Crithmum maritimum", archetype: "forb", season: "evergreen",
    height: 0.38, radius: 0.28, foliageColor: "#638a6c", baseColor: "#58725a", accentColor: "#c8d060", accentShare: 0.76,
    parts: 6, arch: 0.4, pinnate: 0, stiffness: 0.65, maxRange: 60, habit: "samphire",
  },
  seaKale: {
    id: "seaKale", name: "Sea kale", latin: "Crambe maritima", archetype: "forb", season: "summerHerb",
    height: 0.58, radius: 0.42, foliageColor: "#6a8d8e", baseColor: "#5a7678", accentColor: "#f4f5ee", accentShare: 0.85,
    parts: 5, arch: 0.36, pinnate: 0, stiffness: 0.64, maxRange: 80, habit: "seaKale",
  },
  yellowHornedPoppy: {
    id: "yellowHornedPoppy", name: "Yellow horned poppy", latin: "Glaucium flavum", archetype: "forb", season: "summerHerb",
    height: 0.56, radius: 0.32, foliageColor: "#6e8e82", baseColor: "#627c72", accentColor: "#f4d224", accentShare: 0.92,
    parts: 5, arch: 0.34, pinnate: 0, stiffness: 0.48, maxRange: 76, habit: "yellowHornedPoppy",
  },
  seaLavender: {
    id: "seaLavender", name: "Sea lavender", latin: "Limonium vulgare", archetype: "forb", season: "summerHerb",
    height: 0.42, radius: 0.24, foliageColor: "#486a42", baseColor: "#4a5a3a", accentColor: "#9c72c8", accentShare: 0.9,
    parts: 6, arch: 0.26, pinnate: 0, stiffness: 0.52, maxRange: 68, habit: "seaLavender",
  },
  icePlant: {
    id: "icePlant", name: "Coastal ice plant", latin: "Carpobrotus edulis", archetype: "rosette", season: "evergreen",
    height: 0.16, radius: 0.38, foliageColor: "#5c8848", baseColor: "#786248", accentColor: "#dc4ca0", accentShare: 0.88,
    parts: 8, arch: 0.55, pinnate: 0, stiffness: 0.78, maxRange: 58, habit: "icePlant",
  },

  // ---- Alpine, arctic & moorland ----
  alpinePasqueflower: {
    id: "alpinePasqueflower", name: "Alpine pasqueflower", latin: "Pulsatilla vernalis", archetype: "forb", season: "vernal",
    height: 0.22, radius: 0.15, foliageColor: "#5c7656", baseColor: "#6e7268", accentColor: "#764ca2", accentShare: 0.92,
    parts: 5, arch: 0.32, pinnate: 1, stiffness: 0.42, maxRange: 48, habit: "alpinePasqueflower",
  },
  mountainAvens: {
    id: "mountainAvens", name: "Mountain avens", latin: "Dryas octopetala", archetype: "cushion", season: "evergreen",
    height: 0.14, radius: 0.26, foliageColor: "#3e6232", baseColor: "#5a4636", accentColor: "#f6f3e4", accentShare: 0.88,
    parts: 8, arch: 0.48, pinnate: 0, stiffness: 0.76, maxRange: 48, habit: "mountainAvens",
  },
  purpleSaxifrage: {
    id: "purpleSaxifrage", name: "Purple saxifrage", latin: "Saxifraga oppositifolia", archetype: "cushion", season: "evergreen",
    height: 0.08, radius: 0.2, foliageColor: "#425e34", baseColor: "#4c4638", accentColor: "#c8469e", accentShare: 0.9,
    parts: 10, arch: 0.5, pinnate: 0, stiffness: 0.86, maxRange: 38, habit: "purpleSaxifrage",
  },
  alpineArnica: {
    id: "alpineArnica", name: "Mountain arnica", latin: "Arnica montana", archetype: "forb", season: "summerHerb",
    height: 0.38, radius: 0.18, foliageColor: "#527636", baseColor: "#4e6430", accentColor: "#f2a614", accentShare: 0.92,
    parts: 4, arch: 0.24, pinnate: 0, stiffness: 0.46, maxRange: 64, habit: "alpineArnica",
  },
  arcticPoppy: {
    id: "arcticPoppy", name: "Arctic poppy", latin: "Papaver radicatum", archetype: "forb", season: "summerHerb",
    height: 0.2, radius: 0.14, foliageColor: "#5e7a56", baseColor: "#58684c", accentColor: "#f6e034", accentShare: 0.94,
    parts: 5, arch: 0.32, pinnate: 0, stiffness: 0.34, maxRange: 48, habit: "arcticPoppy",
  },
  bogMyrtle: {
    id: "bogMyrtle", name: "Bog myrtle", latin: "Myrica gale", archetype: "cushion", season: "deciduous",
    height: 0.95, radius: 0.58, foliageColor: "#58744c", baseColor: "#5c4230", accentColor: "#a8723a", accentShare: 0.42,
    parts: 7, arch: 0.32, pinnate: 0, stiffness: 0.72, maxRange: 95, habit: "bogMyrtle",
  },

  // ---- Bog, wetland & aquatic marginal ----
  bogAsphodel: {
    id: "bogAsphodel", name: "Bog asphodel", latin: "Narthecium ossifragum", archetype: "forb", season: "summerHerb",
    height: 0.28, radius: 0.14, foliageColor: "#5c7e38", baseColor: "#546e30", accentColor: "#f2be18", accentShare: 0.92,
    parts: 6, arch: 0.24, pinnate: 0, stiffness: 0.48, maxRange: 54, habit: "bogAsphodel",
  },
  sundew: {
    id: "sundew", name: "Round-leaved sundew", latin: "Drosera rotundifolia", archetype: "rosette", season: "summerHerb",
    height: 0.11, radius: 0.08, foliageColor: "#9c3028", baseColor: "#782824", accentColor: "#f2f0ec", accentShare: 0.45,
    parts: 9, arch: 0.45, pinnate: 0, stiffness: 0.65, maxRange: 26, habit: "sundew",
  },
  waterMint: {
    id: "waterMint", name: "Water mint", latin: "Mentha aquatica", archetype: "forb", season: "summerHerb",
    height: 0.52, radius: 0.24, foliageColor: "#426c3a", baseColor: "#5c3e4c", accentColor: "#ba92d6", accentShare: 0.88,
    parts: 6, arch: 0.28, pinnate: 0, stiffness: 0.44, maxRange: 68, habit: "waterMint",
  },
  arrowhead: {
    id: "arrowhead", name: "Arrowhead", latin: "Sagittaria sagittifolia", archetype: "forb", season: "summerHerb",
    height: 0.64, radius: 0.3, foliageColor: "#467a30", baseColor: "#3c6828", accentColor: "#f4f2ee", accentShare: 0.86,
    parts: 5, arch: 0.22, pinnate: 0, stiffness: 0.52, maxRange: 76, habit: "arrowhead",
  },
  sweetFlag: {
    id: "sweetFlag", name: "Sweet flag", latin: "Acorus calamus", archetype: "rosette", season: "summerHerb",
    height: 1.05, radius: 0.36, foliageColor: "#628e34", baseColor: "#4e6e2a", accentColor: "#b8aa48", accentShare: 0.32,
    parts: 12, arch: 0.34, pinnate: 0, stiffness: 0.46, maxRange: 95, habit: "sweetFlag",
  },
  pickerelweed: {
    id: "pickerelweed", name: "Pickerelweed", latin: "Pontederia cordata", archetype: "forb", season: "summerHerb",
    height: 0.78, radius: 0.32, foliageColor: "#3f7432", baseColor: "#36622a", accentColor: "#6862d8", accentShare: 0.92,
    parts: 6, arch: 0.24, pinnate: 0, stiffness: 0.48, maxRange: 86, habit: "pickerelweed",
  },

  // ---- Arid, Mediterranean & savanna ----
  rosemary: {
    id: "rosemary", name: "Wild rosemary", latin: "Salvia rosmarinus", archetype: "cushion", season: "evergreen",
    height: 0.86, radius: 0.52, foliageColor: "#4c6c46", baseColor: "#5e4e3c", accentColor: "#8ea8e0", accentShare: 0.72,
    parts: 8, arch: 0.28, pinnate: 0, stiffness: 0.76, maxRange: 90, habit: "rosemary",
  },
  thyme: {
    id: "thyme", name: "Wild thyme", latin: "Thymus vulgaris", archetype: "cushion", season: "evergreen",
    height: 0.18, radius: 0.26, foliageColor: "#526c48", baseColor: "#5a4a3a", accentColor: "#c87ec2", accentShare: 0.84,
    parts: 9, arch: 0.48, pinnate: 0, stiffness: 0.72, maxRange: 48, habit: "thyme",
  },
  agapanthus: {
    id: "agapanthus", name: "African lily", latin: "Agapanthus praecox", archetype: "forb", season: "evergreen",
    height: 0.94, radius: 0.36, foliageColor: "#3e6e34", baseColor: "#365e2c", accentColor: "#6e92e4", accentShare: 0.94,
    parts: 6, arch: 0.42, pinnate: 0, stiffness: 0.52, maxRange: 98, habit: "agapanthus",
  },
  redHotPoker: {
    id: "redHotPoker", name: "Red-hot poker", latin: "Kniphofia uvaria", archetype: "forb", season: "evergreen",
    height: 1.08, radius: 0.36, foliageColor: "#4a7436", baseColor: "#466230", accentColor: "#e64a1c", accentShare: 0.94,
    parts: 6, arch: 0.45, pinnate: 0, stiffness: 0.56, maxRange: 105, habit: "redHotPoker",
  },
  desertMarigold: {
    id: "desertMarigold", name: "Desert marigold", latin: "Baileya multiradiata", archetype: "forb", season: "evergreen",
    height: 0.36, radius: 0.24, foliageColor: "#7e9284", baseColor: "#707e72", accentColor: "#f6d01c", accentShare: 0.92,
    parts: 7, arch: 0.3, pinnate: 0, stiffness: 0.48, maxRange: 64, habit: "desertMarigold",
  },
  acanthus: {
    id: "acanthus", name: "Bear's breeches", latin: "Acanthus mollis", archetype: "forb", season: "summerHerb",
    height: 1.15, radius: 0.48, foliageColor: "#325e28", baseColor: "#3a5628", accentColor: "#9c68a8", accentShare: 0.88,
    parts: 5, arch: 0.38, pinnate: 0, stiffness: 0.58, maxRange: 105, habit: "acanthus",
  },

  // ---- Tropical, subtropical & ferns ----
  maidenhairFern: {
    id: "maidenhairFern", name: "Maidenhair fern", latin: "Adiantum capillus-veneris", archetype: "rosette", season: "evergreen",
    height: 0.38, radius: 0.34, foliageColor: "#589238", baseColor: "#221c18", accentColor: "#6ca844", accentShare: 0.0,
    parts: 10, arch: 0.62, pinnate: 1, stiffness: 0.28, maxRange: 56, habit: "maidenhairFern",
  },
  staghornFern: {
    id: "staghornFern", name: "Staghorn fern", latin: "Platycerium bifurcatum", archetype: "epiphyte", season: "evergreen",
    height: 0.54, radius: 0.48, foliageColor: "#6b8c5c", baseColor: "#78684e", accentColor: "#7e9c6e", accentShare: 0.0,
    parts: 6, arch: 0.72, pinnate: 0, stiffness: 0.58, maxRange: 68, habit: "staghornFern",
  },
  anthurium: {
    id: "anthurium", name: "Flamingo flower", latin: "Anthurium andraeanum", archetype: "forb", season: "evergreen",
    height: 0.56, radius: 0.32, foliageColor: "#2e6226", baseColor: "#345628", accentColor: "#d62020", accentShare: 0.92,
    parts: 6, arch: 0.34, pinnate: 0, stiffness: 0.56, maxRange: 72, habit: "anthurium",
  },
  gingerTorch: {
    id: "gingerTorch", name: "Torch ginger", latin: "Etlingera elatior", archetype: "forb", season: "evergreen",
    height: 1.45, radius: 0.46, foliageColor: "#386e2c", baseColor: "#4a6432", accentColor: "#de425e", accentShare: 0.94,
    parts: 5, arch: 0.3, pinnate: 0, stiffness: 0.6, maxRange: 115, habit: "gingerTorch",
  },
  gingerLily: {
    id: "gingerLily", name: "Kahili ginger", latin: "Hedychium gardnerianum", archetype: "forb", season: "evergreen",
    height: 1.35, radius: 0.44, foliageColor: "#3c7430", baseColor: "#446830", accentColor: "#f2d642", accentShare: 0.9,
    parts: 5, arch: 0.32, pinnate: 0, stiffness: 0.54, maxRange: 110, habit: "gingerLily",
  },

  // ---- Woodland fungi & lichens ----
  morel: {
    id: "morel", name: "Yellow morel", latin: "Morchella esculenta", archetype: "fungi", season: "vernal",
    height: 0.14, radius: 0.07, foliageColor: "#a88248", baseColor: "#dfd2b4", accentColor: "#c49c5e", accentShare: 0.0,
    parts: 2, arch: 0.15, pinnate: 0, stiffness: 0.97, maxRange: 26, habit: "morel",
  },
  puffball: {
    id: "puffball", name: "Common puffball", latin: "Lycoperdon perlatum", archetype: "fungi", season: "autumnFungi",
    height: 0.09, radius: 0.11, foliageColor: "#ddd4c2", baseColor: "#c4b69e", accentColor: "#e8e2d4", accentShare: 0.0,
    parts: 4, arch: 0.2, pinnate: 0, stiffness: 0.98, maxRange: 24, habit: "puffball",
  },
  parasolMushroom: {
    id: "parasolMushroom", name: "Parasol mushroom", latin: "Macrolepiota procera", archetype: "fungi", season: "autumnFungi",
    height: 0.28, radius: 0.16, foliageColor: "#c6b08e", baseColor: "#8c6e4c", accentColor: "#6e4e34", accentShare: 0.0,
    parts: 2, arch: 0.2, pinnate: 0, stiffness: 0.94, maxRange: 38, habit: "parasolMushroom",
  },
  reindeerLichen: {
    id: "reindeerLichen", name: "Reindeer lichen", latin: "Cladonia rangiferina", archetype: "epiphyte", season: "evergreen",
    height: 0.11, radius: 0.2, foliageColor: "#b4baa8", baseColor: "#787c6e", accentColor: "#cdd2c2", accentShare: 0.0,
    parts: 7, arch: 0.4, pinnate: 0, stiffness: 0.9, maxRange: 36, habit: "reindeerLichen",
  },
} as const satisfies Record<string, FloraSpecies>;

const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Smooth spring-flowering calendar for vernal world flora (avoids step discontinuities across the year). */
export function worldYear(habit: string, season: string, day: number): { scale: number; leaf: number; bloom: number; fruit: number; autumn: number } | undefined {
  if (season !== "vernal" || !(habit in WORLD_HABITS)) return undefined;
  const d = (((day - 1) % 365) + 365) % 365 + 1;
  const scale = Math.min(ease(48, 88, d), 1 - ease(175, 225, d));
  const bloom = ease(82, 108, d) * (1 - ease(148, 178, d));
  const autumn = ease(155, 198, d);
  return { scale, leaf: 1, bloom, fruit: 0, autumn };
}
