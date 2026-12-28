// The flower of the southern magnolia (Magnolia grandiflora), as data. Lengths are millimetres, angles degrees.
//
// Sources, by the tags used below ("How it was read" says how far each can be trusted):
//
// [TSO] Trees and Shrubs Online, "Magnolia grandiflora" (J. Sutton, 2022), its measurements from Meyer (1997), the
//       Flora of North America treatment. How it was read: on the page.
// [FOC] Flora of China, "Magnolia grandiflora" (efloras.org, flora 2, taxon 200008470). How it was read: as quoted
//       in a search result; the page itself refuses automated reading.
// [IBP] India Biodiversity Portal, species 230346. How it was read: in a search result's summary.
// [AA]  Measured by us off Alex Abair's photograph of an opened flower, Wikimedia Commons, "Magnolia grandiflora
//       132794497.jpg", CC BY 4.0. The picture has no scale, so its stamens were taken as 22 mm (the middle of
//       [TSO]'s range) and the rest scaled from them.
// [eye] No source found: shaped by eye against photographs. Not a measurement.
//
// The photographs, all on Wikimedia Commons, none in the repository: "Magnolia grandiflora - flower 1.jpg" (Ianaré
// Sévi, CC BY-SA 3.0); "'Goliath' Magnolia grandiflora flower at Goodnestone Park Kent England 1.jpg" and "3.jpg"
// (Acabashi, CC BY-SA 4.0); and [AA]'s. Flora of China's tepals, up to 100 mm, cannot make the 300 mm flower that
// [TSO] allows: this one opens to about 200 mm.

export type Triple = readonly [outer: number, middle: number, inner: number];

export interface FlowerDescription {
  latin: string;
  /** How many tepals, and how many stand in each whorl. */
  tepals: number;
  tepalsPerWhorl: number;
  /** Each whorl's tepals, outermost whorl first. */
  tepalLength: Triple;
  tepalWidth: Triple;
  /** Where along its length a tepal is widest, 0 its foot, 1 its tip: past the middle is obovate. */
  tepalWidestAt: number;
  /** Width at the tepal's foot, as a share of its greatest. */
  tepalClaw: number;
  /** How deep a tepal is spooned across: the rise of its edges over its midrib, as a share of its half-width. */
  tepalSpoon: { cup: number; saucer: number };
  /** Each whorl's slope above flat where it leaves the flower and at its tips: on the first day, and the second. */
  slope: { cup: { foot: Triple; tip: Triple }; saucer: { foot: Triple; tip: Triple } };
  /** The axis the stamens stand on. */
  receptacle: { width: number; height: number };
  stamen: { length: number };
  /** The central cone: the carpels packed together. */
  cone: { width: number; height: number };
  /** The curled tip of each carpel. */
  style: { length: number };
  /** The stub of shoot under the flower. */
  stalk: { width: number; length: number };
}

export const SOUTHERN_MAGNOLIA_FLOWER: FlowerDescription = {
  latin: "Magnolia grandiflora",
  // 9-15 [TSO], 9-12 [FOC]. Three whorls of three: the low end of both, and what Sévi's photograph (above) shows.
  tepals: 9,
  tepalsPerWhorl: 3,
  // 60-100 x 50-70, obovate [FOC]. The outer whorl takes the top of both ranges, which opens the flower to about
  // 200 mm, inside [TSO]'s 150-300 (-450). (The two sources do not meet at the large end: a 300 mm flower needs
  // tepals longer than [FOC] gives.) The inner whorls' share of that is [eye].
  tepalLength: [100, 95, 82],
  tepalWidth: [70, 65, 54],
  tepalWidestAt: 0.64, // "obovate" [FOC] says past the middle; how far is [eye]
  tepalClaw: 0.24, // [eye]
  tepalSpoon: { cup: 0.34, saucer: 0.22 }, // [eye]
  // A cup on the first day, a saucer on the second [TSO]; the angles are [eye].
  slope: {
    cup: { foot: [26, 38, 54], tip: [80, 88, 96] },
    saucer: { foot: [18, 22, 38], tip: [4, 32, 74] },
  },
  receptacle: { width: 11, height: 12 }, // [AA]
  stamen: { length: 22 }, // 16-29 [TSO]
  cone: { width: 10, height: 20 }, // "about 2 x 1 cm" [IBP]
  style: { length: 5 }, // [eye]
  stalk: { width: 10.5, length: 12 }, // width [AA]; length [eye], a stub to join to a shoot
};

/** Ranges the sources give, which the description is tested against. */
export const SOUTHERN_MAGNOLIA_RANGES = {
  tepals: [9, 15], // [TSO]
  tepalLength: [60, 100], // [FOC]
  tepalWidth: [50, 70], // [FOC]
  openDiameter: [150, 300], // [TSO], leaving out its exceptional 450
  stamenLength: [16, 29], // [TSO]
} as const;

/**
 * Colours, sRGB. Tepals "creamy white", stamen filaments "purple" [TSO]; the shades
 * themselves are [eye], from the photographs. (Its stalk is the colour of its shoot's own twigs.)
 */
export const SOUTHERN_MAGNOLIA_COLOURS = {
  tepal: "#f5f1e4",
  stamen: "#efe6bd",
  filamentFoot: "#a8206f",
  cone: "#c9b26a",
} as const;
