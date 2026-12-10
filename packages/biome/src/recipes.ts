// Curated starter BiomeRecipes extending canonical `BIOME_ECOLOGY_SPECS`
// with `webgpu-grass` species and colony mix descriptors for the WebGPU renderer.

import { GRASSES, type GrassMix, type Species, cloneSpecies } from "webgpu-grass";
import {
  BIOME_ECOLOGY_SPECS,
  type BiomeEcologySpec,
  type BiomeRecipeId,
} from "./recipe-specs.ts";

export { type BiomeCameraStops, type BiomePose, type BiomeRecipeId } from "./recipe-specs.ts";

export interface BiomeRecipe extends BiomeEcologySpec {
  grassSpecies: Species[];
  grassMixes?: GrassMix[];
}

function withBlooms(sp: Species, blooms: Species["blooms"], overrides?: Partial<Species>): Species {
  return { ...sp, ...overrides, blooms };
}

function makeWoodlandMeadow(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.ryeFairway,      // 0: mown ride
    GRASSES.yorkshireFog,    // 1: damp fertile meadow hollow
    GRASSES.hayMeadow,       // 2: sunny open meadow
    GRASSES.commonBent,      // 3: semi-shaded woodland margin
    GRASSES.redFescueRough,  // 4: dry/shaded woodland edge
    GRASSES.wavyHairGrass,   // 5: acid pine clearing
    GRASSES.pendulousSedge,  // 6: damp wooded bank
    GRASSES.crestedDogsTail, // 7: sunny neutral meadow
  ]);

  base[1] = withBlooms(base[1], [
    { flower: "buttercup", perM2: 18, cover: 0.45, site: -0.7, where: "drifts" },
    { flower: "redClover", perM2: 12, cover: 0.35, site: 0, where: "drifts" },
    { flower: "oxeye", perM2: 8, cover: 0.3, site: 0.1, where: "drifts" },
  ]);
  base[2] = withBlooms(base[2], [
    { flower: "oxeye", perM2: 14, cover: 0.38, site: 0.2, where: "drifts" },
    { flower: "knapweed", perM2: 10, cover: 0.32, site: 0.3, where: "drifts" },
    { flower: "birdsfoot", perM2: 16, cover: 0.3, site: 0.4, where: "drifts" },
    { flower: "yarrow", perM2: 12, cover: 0.28, site: 0.2, where: "drifts" },
  ]);
  base[3] = withBlooms(base[3], [
    { flower: "harebell", perM2: 12, cover: 0.32, site: 0.4, where: "drifts" },
    { flower: "speedwell", perM2: 20, cover: 0.36, site: 0, where: "drifts" },
    { flower: "selfheal", perM2: 10, cover: 0.25, site: -0.2, where: "drifts" },
  ]);
  base[4] = withBlooms(base[4], [
    { flower: "harebell", perM2: 10, cover: 0.3, site: 0.3, where: "drifts" },
  ]);
  base[5] = withBlooms(base[5], [], { soil: [0.45, 0.36, 0.25] });

  return {
    ...BIOME_ECOLOGY_SPECS.woodlandMeadow,
    grassSpecies: base,
    grassMixes: [
      {
        species: 2,
        members: [
          { species: 3, share: 0.22, patchSize: 3.2 },
          { species: 4, share: 0.14, patchSize: 2.4 },
        ],
      },
    ],
  };
}

function makeDanishCoastalHeath(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.marram,           // 0: mobile foredune golden marram crests
    GRASSES.sheepsFescue,     // 1: olive-bronze dry acid heath fescue
    GRASSES.purpleMoorGrass,  // 2: russet-bronze acid peat moor-grass
    GRASSES.creepingBent,     // 3: damp slack turf
    GRASSES.saltmarshRush,    // 4: wet dune slack rush
    GRASSES.lymeGrass,        // 5: blue-grey foredune margin
  ]);

  base[0] = withBlooms(base[0], [], {
    color: "#9f9954",
    tipTint: [1.22, 1.12, 0.8],
    dry: 0.5,
    tussock: 0.84,
    density: 0.54,
    soil: [0.8, 0.76, 0.66],
  });
  base[1] = withBlooms(
    base[1],
    [{ flower: "harebell", perM2: 7, cover: 0.24, site: 0.2, where: "drifts" }],
    {
      color: "#606838",
      tipTint: [1.14, 1.03, 0.78],
      dry: 0.46,
      tussock: 0.72,
      density: 0.52,
      soil: [0.16, 0.11, 0.08],
    },
  );
  base[2] = withBlooms(base[2], [{ flower: "harebell", perM2: 6, cover: 0.2, site: 0.2, where: "drifts" }], {
    color: "#6a6b3a",
    tipTint: [1.16, 0.96, 0.78],
    dry: 0.4,
    tussock: 0.78,
    density: 0.62,
    soil: [0.11, 0.075, 0.052],
  });
  base[3] = withBlooms(base[3], [
    { flower: "thrift", perM2: 9, cover: 0.28, site: 0.2, where: "drifts" },
    { flower: "seaAster", perM2: 7, cover: 0.24, site: -0.2, where: "drifts" },
    { flower: "seaPlantain", perM2: 8, cover: 0.22, site: 0, where: "drifts" },
  ]);

  return {
    ...BIOME_ECOLOGY_SPECS.danishCoastalHeath,
    grassSpecies: base,
    grassMixes: [
      {
        species: 0,
        members: [{ species: 5, share: 0.22, patchSize: 3.4 }],
      },
      {
        species: 1,
        members: [{ species: 2, share: 0.3, patchSize: 4.2 }],
      },
    ],
  };
}

function makeMontaneValley(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.softRush,       // 0: wet valley stream marsh
    GRASSES.creepingBent,   // 1: damp valley pasture
    GRASSES.fescueInSeed,   // 2: mid-slope montane meadow
    GRASSES.sheepsFescue,   // 3: high rocky turf
    GRASSES.wavyHairGrass,  // 4: conifer ridge understory
  ]);

  base[0] = withBlooms(base[0], [{ flower: "buttercup", perM2: 4, cover: 0.14, site: -0.6, where: "drifts" }]);
  base[1] = withBlooms(base[1], [{ flower: "clover", perM2: 4, cover: 0.14, site: 0, where: "drifts" }]);
  base[2] = withBlooms(base[2], [{ flower: "harebell", perM2: 6, cover: 0.2, site: 0.4, where: "drifts" }], {
    color: "#7a8648",
    dry: 0.44,
  });
  base[3] = withBlooms(base[3], [], {
    color: "#84854d",
    dry: 0.52,
  });
  base[4] = withBlooms(base[4], [], {
    color: "#6d7842",
    dry: 0.42,
  });

  return {
    ...BIOME_ECOLOGY_SPECS.montaneValley,
    grassSpecies: base,
  };
}

function makeMediterraneanKarst(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.fescueInSeed,  // 0: sun-bleached golden-straw drought garrigue
    GRASSES.sheepsFescue,  // 1: xerophyte limestone scree fescue
    GRASSES.redFescueRough,// 2: warm olive rocky herb-sward
    GRASSES.wavyHairGrass, // 3: dry pine-needle shade floor tufts
  ]);

  base[0] = withBlooms(
    base[0],
    [
      { flower: "yarrow", perM2: 6, cover: 0.2, site: 0.3, where: "drifts" },
      { flower: "birdsfoot", perM2: 7, cover: 0.2, site: 0.4, where: "drifts" },
    ],
    {
      name: "Garrigue straw fescue",
      height: 0.32,
      color: "#a4924e",
      tipTint: [1.24, 1.12, 0.78],
      dry: 0.68,
      tussock: 0.74,
      density: 0.5,
      soil: [0.64, 0.38, 0.24],
    },
  );
  base[1] = withBlooms(
    base[1],
    [{ flower: "harebell", perM2: 5, cover: 0.18, site: 0.2, where: "drifts" }],
    {
      name: "Karst limestone fescue",
      height: 0.16,
      color: "#898a52",
      tipTint: [1.2, 1.1, 0.8],
      dry: 0.62,
      tussock: 0.72,
      density: 0.46,
      soil: [0.74, 0.69, 0.59],
    },
  );
  base[2] = withBlooms(base[2], [], {
    height: 0.22,
    color: "#768246",
    tipTint: [1.14, 1.06, 0.82],
    dry: 0.44,
    tussock: 0.56,
    density: 0.62,
    soil: [0.54, 0.36, 0.24],
  });
  base[3] = withBlooms(base[3], [], {
    height: 0.17,
    color: "#857d4a",
    tipTint: [1.16, 1.06, 0.78],
    dry: 0.6,
    tussock: 0.64,
    density: 0.42,
    soil: [0.46, 0.3, 0.18],
  });

  return {
    ...BIOME_ECOLOGY_SPECS.mediterraneanKarst,
    grassSpecies: base,
    grassMixes: [
      {
        species: 0,
        members: [{ species: 1, share: 0.32, patchSize: 4.2 }],
      },
    ],
  };
}

function makeBorealTaiga(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.wavyHairGrass,
    GRASSES.sheepsFescue,
    GRASSES.softRush,
    GRASSES.creepingBent,
    GRASSES.purpleMoorGrass,
    GRASSES.cottonGrass,
  ]);

  base[1] = withBlooms(base[1], [{ flower: "harebell", perM2: 10, cover: 0.28, site: 0.3, where: "drifts" }], {
    soil: [0.34, 0.28, 0.22],
  });
  base[3] = withBlooms(base[3], [
    { flower: "buttercup", perM2: 12, cover: 0.3, site: -0.4, where: "drifts" },
    { flower: "clover", perM2: 14, cover: 0.32, site: 0, where: "drifts" },
  ]);

  return {
    ...BIOME_ECOLOGY_SPECS.borealTaiga,
    grassSpecies: base,
  };
}

function makePalmLagoon(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.marram,         // 0: creeping stolon dune strand grass on dry coral crests
    GRASSES.redFescueRough, // 1: warm sun-bleached back-shore bunchgrass
    GRASSES.rough,          // 2: mid-berm coastal turf
    GRASSES.creepingBent,   // 3: lush freshwater/brackish seep grass (damp hollows only)
    GRASSES.saltmarshRush,  // 4: wetland lagoon rush
  ]);

  base[0] = withBlooms(base[0], [], {
    name: "Coastal strand grass",
    height: 0.34,
    color: "#a6a268",
    tipTint: [1.2, 1.12, 0.84],
    dry: 0.64,
    tussock: 0.9,
    density: 0.34,
    soil: [0.89, 0.85, 0.74],
  });
  base[1] = withBlooms(base[1], [], {
    name: "Sandspit bunchgrass",
    height: 0.24,
    color: "#919658",
    tipTint: [1.14, 1.08, 0.85],
    dry: 0.52,
    tussock: 0.8,
    density: 0.44,
    soil: [0.86, 0.82, 0.71],
  });
  base[2] = withBlooms(base[2], [], {
    height: 0.24,
    color: "#798b4a",
    tipTint: [1.1, 1.06, 0.88],
    dry: 0.38,
    tussock: 0.62,
    density: 0.56,
    soil: [0.74, 0.68, 0.55],
  });
  base[3] = withBlooms(
    base[3],
    [],
    {
      name: "Tropical seep sward",
      height: 0.27,
      color: "#4b7d39",
      tipTint: [1.06, 1.08, 0.92],
      dry: 0.1,
      tussock: 0.4,
      density: 0.9,
      soil: [0.28, 0.23, 0.16],
    },
  );

  return {
    ...BIOME_ECOLOGY_SPECS.palmLagoon,
    grassSpecies: base,
    grassMixes: [
      {
        species: 0,
        members: [{ species: 1, share: 0.28, patchSize: 4.5 }],
      },
    ],
  };
}

function makeCoastRedwood(): BiomeRecipe {
  const base = cloneSpecies([
    GRASSES.pendulousSedge, // 0: damp ravine sedge
    GRASSES.redFescueRough, // 1: dry ridge fescue
    GRASSES.commonBent,     // 2: open clearing bent
    GRASSES.wavyHairGrass,  // 3: acid duff margin grass
  ]);
  for (let i = 0; i < base.length; i++) {
    base[i] = withBlooms(base[i], [], {
      height: 0.22,
      density: 0.42,
      color: "#385226",
      soil: [0.16, 0.1, 0.06],
    });
  }
  return {
    ...BIOME_ECOLOGY_SPECS.coastRedwood,
    grassSpecies: base,
  };
}

export const BIOME_RECIPES: Record<BiomeRecipeId, BiomeRecipe> = {
  woodlandMeadow: makeWoodlandMeadow(),
  danishCoastalHeath: makeDanishCoastalHeath(),
  montaneValley: makeMontaneValley(),
  mediterraneanKarst: makeMediterraneanKarst(),
  borealTaiga: makeBorealTaiga(),
  palmLagoon: makePalmLagoon(),
  coastRedwood: makeCoastRedwood(),
};
