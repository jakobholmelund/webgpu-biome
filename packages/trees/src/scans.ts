// The realistic look's pictures: bark and leaves (assets/, made by tools/scans from CC0 scans, or
// from generated pictures where no scan exists; assets/SOURCES.md says which), which species wears which,
// and loading them.
//
// A species' bark is a set (a tile of bark, its colour and its relief) laid round its wood at its real size,
// or two, one giving way to the other up the stem (a Scots pine's grey plates to its copper flakes, a blue
// gum's rough stocking to its smooth streaks, a birch's black foot to its white). Its leaves are a sheet of single leaves, each laid on the species' own twigs at
// its own size (sprays.ts). Which a species wears is looked up by its name here (a host may give its own:
// `TreesOptions.scans.looks`), and failing that by its kind of leaf.
//
// The pictures are fetched once a page, whichever trees ask first, and kept: the trees are drawn as they
// were (arithmetic bark, drawn sprays) until they come.

import manifest from "../assets/scans.json" with { type: "json" };
import { decode } from "./decode.ts";
import { type Pixels } from "./mips.ts";
import { SOUTHERN_MAGNOLIA_CALENDAR } from "./flowers/calendar.ts";
import { SOUTHERN_MAGNOLIA_COLOURS } from "./flowers/description.ts";
import type { ShootFlowers } from "./flowers/pack.ts";

export { decode };
import { type TreeSpecies } from "./species.ts";

/** What assets/scans.json says of one bark set. */
export interface BarkSet {
  id: string;
  layer: number;
  /** How much bark one tile covers: across the stem, along it (cm). */
  tileCm: [number, number];
  /** Its mean colour, linear. */
  meanLinear: [number, number, number];
  origin?: "scan" | "generated";
}

/** One leaf on a sheet: its box (texels from the sheet's top left), its stalk's end and tip, its length over its set's longest. */
export interface LeafSprite {
  x: number;
  y: number;
  w: number;
  h: number;
  base: [number, number];
  tip: [number, number];
  size: number;
}

/** What assets/scans.json says of one leaf sheet. */
export interface LeafSet {
  id: string;
  size: [number, number];
  /** How long its longest leaf is, stalk to tip, on the tree it came from (cm). */
  lengthCm: number;
  tone: boolean;
  meanLinear: [number, number, number];
  sprites: LeafSprite[];
  origin?: "scan" | "generated";
  /** Whole brushes drawn needle by needle, two from the side and two end-on (cambium/needleStars.ts). */
  stars?: boolean;
}

const M = manifest as unknown as { bark: { size: number; sets: BarkSet[] }; leaves: { sets: LeafSet[] } };
export const BARK_SETS: readonly BarkSet[] = M.bark.sets;
export const LEAF_SETS: readonly LeafSet[] = M.leaves.sets;
export const BARK_SIZE = M.bark.size;
export const barkSet = (id: string): BarkSet | undefined => BARK_SETS.find((b) => b.id === id);
export const leafSet = (id: string): LeafSet | undefined => LEAF_SETS.find((l) => l.id === id);

/** How a species' twigs carry its leaves, as sprays.ts lays them. */
export type SprayKind =
  /** Broad or small leaves, one at a node, to either side in turn, a cluster at the shoot's tip. */
  | "alternate"
  /** Leaves in pairs at each node (a maple's). */
  | "opposite"
  /** A few long leaves hanging from the twig's end (a eucalyptus's adult leaves, sickle-curved). */
  | "hanging"
  /** A long hanging shoot with narrow leaves all along it (a weeping willow's, a birch's drooping twigs). */
  | "weeping"
  /** Whole scanned sprays (a fir's, a cedar's): the picture is already a twig with its needles or scales. */
  | "sprays"
  /** Whole scanned shoots ending in a brush of needles (a pine's). */
  | "tufts"
  /** A palm's feather-shaped leaf: leaflets along a rachis. */
  | "pinnate"
  /** A palm's fan: segments from the petiole's end. */
  | "fan"
  /** The sheet's picture is the whole leaf (a palm's frond): one to a card. */
  | "whole";

export const SPRAY_KINDS: readonly SprayKind[] = ["alternate", "opposite", "hanging", "weeping", "sprays", "tufts", "pinnate", "fan", "whole"];

/** A needled conifer's shoots at their true size (cm, radians), as Cambium's twigs have them drawn (cambium/needleSprays.ts). */
export interface NeedleSpray {
  /** Its needles' length, and how far they lean out from the way their shoot grows: together a shoot's width. */
  needleCm: number;
  lean: number;
  /** Its side shoots: how long the longest, and how far they turn from the shoot that bears them. (A larch's long shoot has none.) */
  sideCm: number;
  angle: number;
  /** The size of its crown's twigs beside their prototype's (0.75, or less where they are many and small). */
  twig?: number;
  /** How many needles stand up from a shoot's back, beside those to one side of it. */
  crowded?: number;
  /** A larch's: its needles in rosettes, this far apart along the twig. (Further than most grow, so that two are told apart.) */
  rosetteCm?: number;
  /**
   * How wide a spray is laid on a clothed twig, beside its photograph (1): some two of its shoots, so that where they are no
   * more to be told apart, from 6 m on, it is a slim pointed brush. As wide as the photographs it was a broad leaf.
   */
  narrow?: number;
  /**
   * Its needles' colour in daylight (sRGB), where its photographs were taken in another light: they are turned towards it,
   * each as light as it was photographed (cambium/needleSprays.ts, `inDaylight`). (Norway spruce's have a third of the blue
   * of the other spruces' for their green, and an orange twig: its crown was the olive of a hawthorn's.)
   */
  hue?: string;
  /**
   * How evenly its sprays are lit, 0 to 1: at 1, more by the light of the crown round them and less by their own place in it.
   * (In Norway spruce's, the deepest and darkest of these crowns, one that stood up alone shone like a leaf.)
   */
  even?: number;
}

/** The realistic look's pictures for a species. */
export interface ScanLook {
  /** Its bark: the set (assets/scans.json) and how much bigger or smaller its pattern is than the scan's (1). */
  bark: string;
  barkScale?: number;
  /**
   * How much coarser its furrows are on a trunk of 60 cm radius than on one of 12 (1): ridged bark splits further
   * apart as the trunk thickens, where a scan has one size. Its limbs keep the scan's.
   */
  barkGrow?: number;
  /** Its colour at its foot, where not the species' bark colour (a birch's black foot). */
  barkFoot?: string;
  /**
   * sRGB colour of its thin branches and leaf-bearing shoots, where it is not its bark's, a little darker (a birch's
   * are purple brown under its white trunk), and how thick a branch is that has lost it (cm across; else 5.6).
   */
  twigColor?: string;
  twigCm?: number;
  /**
   * The bark it takes on up the stem: from `from` to `to` (shares of the tree's height) the one gives way to
   * the other, raggedly, in tongues up and down the furrows; and its colour (sRGB), where not the species' bark
   * colour paled up the trunk (a Scots pine's copper flakes over its grey-brown plates).
   */
  upper?: { set: string; from: number; to: number; scale?: number; color?: string };
  /** Its leaves: the sheet, and how long one is on this species, stalk to tip (cm). */
  leaves: string;
  leafCm: number;
  spray: SprayKind;
  /** How narrow its leaves are beside the scan's (1: as scanned; under 1 narrower). */
  leafWidth?: number;
  /** How far its leaves curve to one side, a share of their length (a eucalyptus's sickle). */
  leafBend?: number;
  /** How far its near sprays hang down, 0..1 (a eucalyptus's, a willow's, a birch's). */
  hang?: number;
  /** How many leaves a near spray carries, about (else as its kind does). */
  perSpray?: number;
  /** How far a shoot's leaves are gathered towards its end, 0..1: a madrone's stand in a whorl round it, the wood behind them bare. */
  gather?: number;
  /** A pine's needles, how long (cm): its tufts are as big (else a share of `leafCm`, `sprays.ts` `needleOf`). */
  needleCm?: number;
  /** Needles sharing a single sheath at a node on a close pine shoot. Defaults to two. */
  needlesPerFascicle?: 2 | 3 | 5;
  /**
   * How long a pine's brush of needles is along its shoot's end, in its needles' lengths (else `TUFT_STRETCH`,
   * a starburst at the tip): a pine keeps its needles two to four years, so a dense one's shoots are clothed
   * along their last years' growth, bottle brushes standing side by side (a stone pine's, a Monterey pine's).
   */
  brush?: number;
  /**
   * A pine's cushions (a leaf set of whole pictures, assets/scans.json): its foliage as it is seen from a little
   * way off, each picture one dense cushion or clump seen from the side, its flat base down, its own light and
   * shade (its sunlit top yellow-green, its underside near black). Laid one to a big card (sprays.ts
   * `drawCushionCard`), which stands upright and turns to the eye about the vertical, so its flat base stays
   * flat: the canopy's cushions as game foliage lays its cluster cards. Its near cards stay its own drawn tufts.
   * "drawn": no picture, its cushions drawn needle by needle (sprays.ts `drawnCushionCard`).
   */
  cushion?: string;
  /**
   * Pictures of a pine's canopy for its far cards (a mid tree's, a far dab's), where they differ from its
   * cushions: a strip of cushions side by side (a stone pine's wide flat crown), laid one to a card.
   */
  cushionFar?: string;
  /** A cutout of a branching shoot group. Its coarse cards follow the twig direction. */
  branchSpray?: string;
  /**
   * How thick its cushions are for their width, where they are pads thinner in their pictures (a Monterey cypress's
   * shelves, 1–2 m deep on old coastal trees): each picture laid in layers on its card until it is so thick
   * (sprays.ts `drawCushionCard`).
   */
  padThick?: number;
  /**
   * A pine whose leaf pictures are its whole shoots (a twig ending in its brush, an eastern white pine's soft fine
   * needles): its tufts laid from them, one to a shoot's end, and not drawn needle by needle (sprays.ts `needleTuft`).
   */
  tuftPicture?: boolean;
  /**
   * How long a shoot picture laid at a tuft is, in the pine's needles' lengths (`tuftPicture`; else `sprays.ts`
   * `TUFT_SHOOT`, 3: a white pine's 30 cm shoot of 8–12 cm needles). A Torrey pine's picture is mostly its brush, its
   * needles some two thirds of it.
   */
  tuftShoot?: number;
  /**
   * Where along a shoot picture its brush begins, a share of the way from its stalk's end (`tuftPicture`): the picture
   * laid from there on, its bare twig left to the card's own wood. And how many of it to lay at a tuft, fanned about the
   * brush's foot (`tuftFan`; else one): a long-needled pine's brush stands out all round its shoot's end.
   */
  tuftFrom?: number;
  tuftFan?: number;
  /**
   * Cambium's twigs carry its shoots' ends as whole brushes, its needles drawn at their own length all round each
   * (cambium/needleStars.ts), and not its shoot pictures gathered small on a card.
   */
  needleStars?: boolean;
  /** Cambium's twigs carry its shoots drawn needle by needle at the species' own size, and not its shoot pictures, each a hand of a few big fingers. */
  needleSpray?: NeedleSpray;
  /**
   * How many cushion cards to a clump near to, and how big (half width over the clump's radius), where not as closed
   * as its crown is (engine.ts `closedOf`: four of two radii on a closed crown, one of 1.1 on an open one).
   */
  cushionCards?: number;
  cushionSize?: number;
  /**
   * The colour of its flowers (sRGB), where its leaf pictures show them (a gorse sprig's yellow pea flowers): the
   * cards keep where they are (sprays.ts `Layer.flower`), and the shader colours them so, as far as the style's
   * `bloom` says (0 out of flower: the flowers gone, its spines left).
   */
  flowers?: string;
  /**
   * When it flowers: the share of its sprays in flower through the year, as [day of the year, share] from January on,
   * eased between them and round from December to January (`bloomShare`). Without it, or with no day given, the
   * style's `bloom`.
   */
  flowering?: readonly (readonly [number, number])[];
  /**
   * Flowers modelled one by one at the ends of its shoots (flowers/), on Cambium trees. As many are out as its
   * `flowering` says of the day.
   */
  shootFlowers?: ShootFlowers;
}

/**
 * Common gorse's year (Ulex europaeus): in flower mainly from January to June, at its height in spring (March to
 * May), and with a few flowers on it most of the year besides ("when gorse is out of blossom, kissing's out of
 * fashion"), fewest in late summer and autumn (Clements, Peterson and Prasad 2001, The biology of Canadian weeds:
 * Ulex europaeus; Tarayre et al. 2007, flowering phenology of Ulex europaeus).
 */
export const GORSE_FLOWERING: readonly (readonly [number, number])[] = [
  [1, 0.3], // 1 January: out, here and there
  [32, 0.5], // 1 February
  [74, 0.85], // 15 March
  [110, 0.95], // 20 April: at its height
  [140, 0.8], // 20 May
  [171, 0.45], // 20 June
  [201, 0.15], // 20 July: going over
  [244, 0.08], // 1 September: a few flowers
  [305, 0.1], // 1 November
  [335, 0.18], // 1 December: coming out again
];

/** Scotch broom's flush of yellow pea flowers across the late-spring peak (May–June). */
export const BROOM_FLOWERING: readonly (readonly [number, number])[] = [
  [1, 0.02],
  [90, 0.06],
  [122, 0.52],
  [145, 0.95], // late May peak
  [170, 0.75], // mid June
  [198, 0.12],
  [245, 0.02],
  [335, 0.02],
];

/** Elder's early-summer creamy corymb flush (`26–34%` peak in late May–June so leaves stay richly dominant). */
export const ELDER_FLOWERING: readonly (readonly [number, number])[] = [
  [1, 0],
  [130, 0.02],
  [148, 0.26],
  [166, 0.34],
  [185, 0.14],
  [205, 0.02],
  [335, 0],
];

/** Sea buckthorn's late-summer and autumn orange berry crop. */
export const SEA_BUCKTHORN_FRUITING: readonly (readonly [number, number])[] = [
  [1, 0.06],
  [120, 0],
  [205, 0.08],
  [235, 0.36],
  [280, 0.42],
  [330, 0.14],
];

/** Common hawthorn's May blossom flush. */
export const HAWTHORN_FLOWERING: readonly (readonly [number, number])[] = [
  [1, 0],
  [110, 0.04],
  [130, 0.42],
  [145, 0.55],
  [162, 0.22],
  [180, 0.02],
  [335, 0],
];

/** European rowan's late-summer and autumn scarlet-orange berry crop. */
export const ROWAN_FRUITING: readonly (readonly [number, number])[] = [
  [1, 0.04],
  [120, 0],
  [205, 0.1],
  [235, 0.38],
  [275, 0.46],
  [320, 0.16],
];

/** The year's length the flowering is laid round (days). */
const YEAR_DAYS = 365.25;

/**
 * How far in flower a species is, 0..1 (the share of its sprays in flower): on `day` (of the year, 1 on the 1st of
 * January), as its `flowering` says, eased between the days it names; with no day given, or no flowering of its own,
 * `bloom` (the style's).
 */
export function bloomShare(look: ScanLook, day: number | null, bloom: number): number {
  const year = look.flowering;
  if (day === null || !Number.isFinite(day) || !year || year.length === 0) return bloom;
  const d = (((day - 1) % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS + 1;
  for (let i = 0; i < year.length; i++) {
    const [d0, s0] = year[i];
    const [d1raw, s1] = year[(i + 1) % year.length];
    const d1 = i + 1 < year.length ? d1raw : d1raw + YEAR_DAYS;
    // (Past the last named day, or before the first: round the year from December to January.)
    const at = d < year[0][0] ? d + YEAR_DAYS : d;
    if (at >= d0 && at <= d1) {
      const f = (at - d0) / Math.max(d1 - d0, 1e-6);
      return s0 + (s1 - s0) * (0.5 - 0.5 * Math.cos(Math.PI * f));
    }
  }
  return year[year.length - 1][1];
}

/** The pictures each of the library's species wears, by name. */
export const SCAN_LOOKS: Readonly<Record<string, ScanLook>> = {
  Oak: { bark: "oak", barkGrow: 2.4, leaves: "oak", leafCm: 11, spray: "alternate", perSpray: 9 },
  // (The plane's leaf on its long stalk: some 16 cm of blade.)
  Plane: { bark: "platanusFoot", barkScale: 0.85, barkFoot: "#7d7260", upper: { set: "plane", from: 0.012, to: 0.075 }, leaves: "londonPlane", leafCm: 16, spray: "alternate", perSpray: 9 },
  // (Its rough stocking, a few metres, giving way to the smooth mottled stem.)
  // (Its adult leaves 12–30 by 1.7–3 cm (EUCLID): narrower than the picture's.)
  Eucalyptus: { bark: "eucalyptus", barkFoot: "#5e4e3e", upper: { set: "eucalyptusUpper", from: 0.045, to: 0.17 }, leaves: "eucalyptus", leafCm: 24, spray: "hanging", leafWidth: 0.74, leafBend: 0.03, hang: 0.82, perSpray: 14 },
  Spruce: { bark: "spruce", leaves: "norwaySpruceShoot", leafCm: 26, spray: "sprays", needleSpray: { needleCm: 1.6, lean: 0.8, sideCm: 11, angle: 0.85, crowded: 1, narrow: 0.6, hue: "#535c3f", even: 1 } },
  // (Its grey-brown plates giving way, from about a third of the way up, to copper-orange flakes: the plates
  // its own grey-brown, not the orange its species is known by from afar.)
  "Scots pine": { bark: "pine", barkFoot: "#66594d", upper: { set: "pineFlakes", from: 0.2, to: 0.44, color: "#c86b38" }, leaves: "scotsPineShoot", leafCm: 28, spray: "tufts", needleCm: 6.5, brush: 1.85, tuftPicture: true, tuftShoot: 1.7, tuftFrom: 0.34, tuftFan: 3 },
  Shrub: { bark: "ridged", barkScale: 0.4, leaves: "elliptic", leafCm: 5, spray: "alternate" },
  Beech: { bark: "beech", leaves: "beech", leafCm: 8, spray: "alternate", perSpray: 10 },
  // (Its own rugged blackish foot giving way to its white upper bark, its thin branches dark purple brown until they
  // are some 8 cm through; its own leaves, 3–6 cm and a thin stalk.)
  "Silver birch": { bark: "birchFoot", barkFoot: "#3e3934", twigColor: "#4a3832", twigCm: 8, upper: { set: "birch", from: 0.015, to: 0.22 }, leaves: "birch", leafCm: 5.5, spray: "weeping", hang: 0.82, perSpray: 11 },
  // (Its own leaves, almost round, 5–9 cm and a short stalk; its own dark bark of small squarish plates.)
  "Black alder": { bark: "alder", leaves: "alder", leafCm: 7.5, spray: "alternate", perSpray: 10 },
  // (Its own leaves, 5–8 cm on a long flattened stalk.)
  "Lombardy poplar": { bark: "poplar", leaves: "poplar", leafCm: 10, spray: "alternate" },
  // (Its own leaves, 8–15 cm and as narrow as they grow; its own netted bark.)
  // (A golden one's hanging twigs are yellow, and seen by the thousand from under its crown.)
  "Weeping willow": { bark: "willow", barkGrow: 1.7, twigColor: "#a8923f", twigCm: 3, leaves: "willow", leafCm: 15, leafWidth: 1.35, spray: "weeping", hang: 0.94, perSpray: 18 },
  // (Its own thorny flowering sprigs and knotted dark scaly bark.)
  Hawthorn: { bark: "hawthorn", barkScale: 0.75, leaves: "hawthornSprig", leafCm: 22, spray: "sprays", flowers: "#f5f0e6", flowering: HAWTHORN_FLOWERING },
  // (Its own sprigs, spines and yellow flowers, whole: a twig's end of a few of them, the flowers kept yellow.)
  // (In flower mainly from January to June, a few flowers most of the year: `GORSE_FLOWERING`, for the host's day.)
  Gorse: { bark: "gorse", barkScale: 0.65, leaves: "gorse", leafCm: 22, spray: "sprays", flowers: "#f2c230", flowering: GORSE_FLOWERING },
  // (Its own bark of loose round scales, its own branch tips of stiff sharp blue-green needles.)
  "Sitka spruce": { bark: "sitkaSpruce", leaves: "sitkaShoot", leafCm: 28, spray: "sprays", needleSpray: { needleCm: 2, lean: 0.85, sideCm: 12, angle: 0.7, crowded: 1, narrow: 0.48 } },
  // (Its own bark of long scaly plates; its own shoots, a stout twig in a brush of long stiff needles in pairs, 10–15
  // cm: its tufts laid from them, `tuftPicture`, the picture some two needles long.)
  "Corsican pine": { bark: "corsicanPine", leaves: "corsicanShoot", leafCm: 32, spray: "tufts", needleCm: 12, tuftPicture: true, tuftShoot: 2.2 },
  // (Its own branch tips, soft flat needles all round the twig, a pointed bud.)
  "Douglas fir": { bark: "douglas", barkScale: 1.4, leaves: "douglasShoot", leafCm: 25, spray: "sprays", needleSpray: { needleCm: 1.9, lean: 0.75, sideCm: 17, angle: 0.55, crowded: 0.6, narrow: 0.62 } },
  "Western red cedar": { bark: "redCedar", leaves: "redCedarSpray", leafCm: 28, spray: "sprays", hang: 0.4 },
  // (Its own bark of long fibrous strips, lichened.)
  "Monterey cypress": { bark: "cypress", leaves: "cypress", leafCm: 26, spray: "sprays", cushion: "cypressPad", padThick: 0.45, cushionCards: 2, cushionSize: 2.25 },
  // (Its own very thick dark ridged bark, reddish in the furrows.)
  "Monterey pine": { bark: "montereyPine", barkGrow: 1.6, leaves: "montereyShoot", leafCm: 32, spray: "tufts", needlesPerFascicle: 3, needleCm: 12, brush: 1.85, cushionSize: 1.32, tuftPicture: true, tuftShoot: 1.65, tuftFrom: 0.3, tuftFan: 3 },
  // Proxy scans. Monterey has the furrowed bark, Torrey the long flexible needles.
  "Canary Island pine": { bark: "montereyPine", leaves: "torreyPine", leafCm: 46, spray: "tufts", needlesPerFascicle: 3, needleCm: 24, brush: 1.45, cushionSize: 1.12, tuftPicture: true, tuftShoot: 1.65, tuftFrom: 0.33, tuftFan: 3 },
  // (Its shoot: a stout twig and a brush of needles 20–30 cm long, grey-green and stiff: its tufts laid from its own
  // shoot pictures, `tuftPicture`, the brush two thirds of the picture.)
  "Torrey pine": { bark: "torreyPine", leaves: "torreyPine", leafCm: 48, spray: "tufts", needlesPerFascicle: 5, needleCm: 25, brush: 1.3, tuftPicture: true, tuftShoot: 1.6, tuftFrom: 0.3, tuftFan: 5, needleStars: true },
  // (Its own bark of broad flat plates.)
  "Aleppo pine": { bark: "aleppoPine", leaves: "aleppoShoot", leafCm: 24, spray: "tufts", needleCm: 8.5, brush: 1.25, tuftPicture: true, tuftShoot: 1.65, tuftFrom: 0.32, tuftFan: 2 },
  "Stone pine": { bark: "stonePine", barkScale: 1, leaves: "stonePineShoot", leafCm: 30, spray: "tufts", needleCm: 14, brush: 2, cushion: "stonePineCushion", cushionFar: "stonePineCanopy", cushionCards: 3, cushionSize: 1.28, tuftPicture: true, tuftShoot: 1.65, tuftFrom: 0.34, tuftFan: 3 },
  "Canary date palm": { bark: "palmLattice", leaves: "frond", leafCm: 450, spray: "whole" },
  "Mexican fan palm": { bark: "palmRings", leaves: "blade", leafCm: 60, spray: "fan" },
  "California fan palm": { bark: "filiferaPalm", barkScale: 1.1, leaves: "blade", leafCm: 70, spray: "fan" },
  "Queen palm": { bark: "queenPalm", barkScale: 0.85, leaves: "frond", leafCm: 400, spray: "whole" },
  "Coast live oak": { bark: "liveOak", leaves: "liveOak", leafCm: 5, spray: "alternate", perSpray: 12 },
  "California sycamore": { bark: "platanusFoot", barkScale: 0.75, barkFoot: "#6a5e50", upper: { set: "plane", from: 0.015, to: 0.09 }, leaves: "sycamore", leafCm: 20, spray: "alternate", perSpray: 7 },
  "Sugar maple": { bark: "maple", barkGrow: 1.6, leaves: "maple", leafCm: 12, spray: "opposite" },
  "Red oak": { bark: "redOak", barkGrow: 1.6, leaves: "redOak", leafCm: 17, spray: "alternate" },
  // (Its own shoots, soft feathery brushes of fine needles 8–12 cm in fives: its tufts laid from them, `tuftPicture`.)
  "Eastern white pine": { bark: "whitePine", barkGrow: 2.2, leaves: "whitePine", leafCm: 26, spray: "tufts", needlesPerFascicle: 5, needleCm: 10, tuftPicture: true },
  // (Its own pale flaky scales; its own branch tips, short stiff needles crowded on the twig's upper side.)
  "White spruce": { bark: "whiteSpruce", leaves: "whiteSpruceShoot", leafCm: 22, spray: "sprays", needleSpray: { needleCm: 1.4, lean: 0.85, sideCm: 14, angle: 0.55, crowded: 1, twig: 0.6, narrow: 0.68 } },
  // (Fourteen European and Pacific Northwest trees and shrubs added 2026-11-25.)
  Ash: { bark: "ash", barkGrow: 2, leaves: "ash", leafCm: 26, spray: "opposite" },
  // (Its own flaky bark and five-lobed sycamore maple leaves.)
  "Sycamore maple": { bark: "sycMaple", leaves: "sycMaple", leafCm: 13, spray: "opposite" },
  "White willow": { bark: "whiteWillow", barkGrow: 1.7, leaves: "whiteWillow", leafCm: 9, spray: "alternate" },
  "European larch": { bark: "larch", leaves: "larchShoot", leafCm: 24, spray: "sprays", needleSpray: { needleCm: 2.8, lean: 1.2, sideCm: 13, angle: 0.6, rosetteCm: 2.6, narrow: 0.75 } },
  "Small-leaved lime": { bark: "lime", leaves: "lime", leafCm: 6, spray: "alternate" },
  "Western hemlock": { bark: "hemlock", leaves: "hemlockShoot", leafCm: 22, spray: "sprays", hang: 0.45, needleSpray: { needleCm: 1.25, lean: 1.15, sideCm: 12, angle: 0.65, crowded: 0.3, narrow: 0.78 } },
  "Red alder": { bark: "redAlder", leaves: "redAlder", leafCm: 10, spray: "alternate" },
  "Norway maple": { bark: "norMaple", leaves: "norMaple", leafCm: 13, spray: "opposite" },
  Hornbeam: { bark: "hornbeam", leaves: "hornbeam", leafCm: 8, spray: "alternate" },
  Aspen: { bark: "aspen", leaves: "aspen", leafCm: 6, spray: "alternate" },
  "Sea buckthorn": { bark: "ridged", barkScale: 0.4, leaves: "seaBuckthornSprig", leafCm: 20, spray: "sprays", flowers: "#e87824", flowering: SEA_BUCKTHORN_FRUITING },
  Elder: { bark: "elder", barkScale: 0.75, leaves: "elderSprig", leafCm: 20, spray: "sprays", flowers: "#f5f1dc", flowering: ELDER_FLOWERING },
  "Scotch broom": { bark: "gorse", barkScale: 0.55, leaves: "broomSprig", leafCm: 24, spray: "sprays", flowers: "#f2c230", flowering: BROOM_FLOWERING },
  Blackthorn: { bark: "hawthorn", barkScale: 0.7, leaves: "blackthorn", leafCm: 4, spray: "alternate", perSpray: 14 },
  Rowan: { bark: "rowan", barkScale: 0.8, leaves: "rowanSprig", leafCm: 24, spray: "sprays", flowers: "#dc4220", flowering: ROWAN_FRUITING },
  "Sweet chestnut": { bark: "sweetChestnut", barkScale: 1.05, barkGrow: 1.6, leaves: "sweetChestnut", leafCm: 18, spray: "alternate" },
  "Black poplar": { bark: "blackPoplar", barkScale: 1.05, barkGrow: 1.6, leaves: "blackPoplar", leafCm: 9.5, spray: "alternate" },
  "Crack willow": { bark: "willow", barkScale: 1.1, barkGrow: 1.6, leaves: "crackWillow", leafCm: 13, spray: "alternate", leafWidth: 0.85 },
  "Holm oak": { bark: "holmOak", barkScale: 0.9, leaves: "holmOak", leafCm: 7.5, spray: "alternate", perSpray: 12 },
  // (The magnolia's own big glossy leaves, 13–25 cm, and smooth grey bark; the sweetgum's own star-shaped leaves and
  // corky furrowed bark; and the Leyland cypress's own stringy bark and flat scale sprays.)
  "Southern magnolia": {
    bark: "magnolia", leaves: "magnolia", leafCm: 18, spray: "alternate", perSpray: 8, flowering: SOUTHERN_MAGNOLIA_CALENDAR,
    // (How many: chosen from pictures of 0.3, 0.6 and all its shoots allow, beside H. Zell's photograph of a tree some 7 m tall.)
    shootFlowers: { form: "southern-magnolia", perM2: 0.3, petal: SOUTHERN_MAGNOLIA_COLOURS.tepal },
  },
  "American sweetgum": { bark: "sweetgum", leaves: "sweetgum", leafCm: 14, spray: "alternate" },
  "Leyland cypress": { bark: "leylandCypress", leaves: "leylandSpray", leafCm: 28, spray: "sprays", hang: 0.2 },
  "Subalpine fir": { bark: "subalpineFir", barkScale: 0.95, leaves: "subalpineFirShoot", leafCm: 24, spray: "sprays", needleSpray: { needleCm: 1.9, lean: 0.8, sideCm: 11, angle: 0.65, crowded: 1.4, twig: 0.6, narrow: 0.5 } },
  // (Two of the Puget Sound shore, in their own bark and leaves: the maple's leaf is measured with its long stalk; the
  // madrone's old plated foot gives way to the smooth red bark a little way up.)
  "Bigleaf maple": { bark: "bigleafMaple", barkFoot: "#85796a", leaves: "bigleafMaple", leafCm: 34, spray: "opposite", hang: 0.3 },
  "Pacific madrone": { bark: "madroneFoot", barkFoot: "#6a5c4e", upper: { set: "madrone", from: 0.04, to: 0.22, color: "#b0603c" }, leaves: "madrone", leafCm: 12, spray: "alternate", perSpray: 10, gather: 0.8 },
  // (Its own felted leaves, a twig of them to a picture; its smooth grey bark is the magnolia's, on far thinner stems.)
  "Grey willow": { bark: "magnolia", barkScale: 0.45, leaves: "greyWillowSprig", leafCm: 22, spray: "sprays" },
};

/**
 * A look's upper bark colour packed in one number for the shaders (a float holds it exactly): its sRGB bytes,
 * red · 65536 + green · 256 + blue, plus 1; 0 where it has none.
 */
export function upperColorCode(look: ScanLook): number {
  const hex = look.upper?.color;
  if (!hex) return 0;
  if (!/^#?[0-9a-f]{6}$/i.test(hex)) throw new Error(`upper bark colour ${hex}: not #rrggbb`);
  return parseInt(hex.replace(/^#/, ""), 16) + 1;
}

/** A look's flower colour packed as an upper bark colour is (`upperColorCode`); 0 where it has none. */
export function flowerColorCode(look: ScanLook): number {
  return look.flowers ? upperColorCode({ ...look, upper: { set: "", from: 0, to: 0, color: look.flowers } }) : 0;
}

/** The sRGB colour (0..1) an upper bark colour code holds (as the shader reads it), or null for none. */
export function upperColorOf(code: number): [number, number, number] | null {
  if (code < 0.5) return null;
  const v = code - 1;
  const r = Math.floor(v / 65536);
  const g = Math.floor((v - r * 65536) / 256);
  return [r / 255, g / 255, (v - r * 65536 - g * 256) / 255];
}

/** What a species with no look of its own here wears: by its kind of leaf. */
const BY_KIND: Readonly<Record<TreeSpecies["leafKind"], ScanLook>> = {
  broad: SCAN_LOOKS.Oak,
  narrow: SCAN_LOOKS["Weeping willow"],
  needle: SCAN_LOOKS.Spruce,
  small: SCAN_LOOKS.Shrub,
  frond: SCAN_LOOKS["Canary date palm"],
  pine: SCAN_LOOKS["Scots pine"],
};

// Unnamed cultivars keep their growth habit when choosing a substitute scan.
function morphologyScanLook(s: TreeSpecies): ScanLook {
  if (s.architecture === "palm") return SCAN_LOOKS[s.palmLeaf === "fan" ? "Mexican fan palm" : "Canary date palm"];
  if (s.leafKind === "small") {
    if (s.architecture === "conifer") return SCAN_LOOKS["Western red cedar"];
    if ((s.pads ?? 0) >= 0.7) return SCAN_LOOKS["Monterey cypress"];
  }
  if (s.architecture === "broadleaf" && s.leafKind === "narrow" && (s.weep ?? 0) < 0.35) return SCAN_LOOKS.Eucalyptus;
  return BY_KIND[s.leafKind] ?? SCAN_LOOKS.Oak;
}

/**
 * A named or host-provided scan set takes priority. Cambium can also choose an unnamed
 * cultivar's substitute by its growth habit, keeping older growers' recipes stable.
 */
export function scanLookOf(s: TreeSpecies, looks?: Readonly<Record<string, Partial<ScanLook>>>, byHabit = false): ScanLook {
  const own = looks?.[s.name];
  const base = SCAN_LOOKS[s.name] ?? (byHabit ? morphologyScanLook(s) : BY_KIND[s.leafKind]) ?? SCAN_LOOKS.Oak;
  if (!own) return base;
  const look = { ...base, ...own };
  // (Shoots are drawn over the species' own pictures only, not over ones a host gives it.)
  if (look.needleSpray && look.leaves !== base.leaves && !own.needleSpray) delete look.needleSpray;
  return look;
}

/** Resolve a host or preset's count before using it as the size of a needle bundle. */
export function fascicleSize(count?: number): 2 | 3 | 5 {
  return count === 3 || count === 5 ? count : 2;
}

/**
 * A species' thin branches, in the realistic look: their own colour (sRGB; null: their bark's, a
 * little darker, `TWIG_DIM` of it), theirs alone up to a radius of `from` (m) and gone by `to`.
 */
export function twigOf(look: ScanLook): { color: string | null; from: number; to: number } {
  const to = look.twigColor && look.twigCm ? look.twigCm / 200 : TWIG_TO;
  return { color: look.twigColor ?? null, from: to * TWIG_FROM, to };
}
export const TWIG_DIM = 0.78;
/** The radius (m) at which a branch has its bark (`ScanLook.twigCm`), and the share of it up to which it is all twig. */
export const TWIG_TO = 0.028;
export const TWIG_FROM = 0.21;

/** Validate a partial or complete `ScanLook` against known bark/leaf sets and parameter ranges. */
export function checkScanLook(look: Partial<ScanLook>): string[] {
  const out: string[] = [];
  if (look.needlesPerFascicle !== undefined && look.needlesPerFascicle !== fascicleSize(look.needlesPerFascicle)) {
    out.push("needlesPerFascicle must be 2, 3 or 5");
  }
  const hex = /^#[0-9a-f]{6}$/i;
  if (look.twigColor !== undefined && (typeof look.twigColor !== "string" || !hex.test(look.twigColor))) {
    out.push("twigColor must be a hex colour like #ac8f42");
  }
  if (look.twigCm !== undefined && !(typeof look.twigCm === "number" && Number.isFinite(look.twigCm) && look.twigCm > 0 && look.twigCm <= 60)) {
    out.push("twigCm must be > 0 and <= 60");
  }
  if (look.bark !== undefined && (typeof look.bark !== "string" || !barkSet(look.bark))) {
    out.push(`bark "${String(look.bark)}" is not a known bark set`);
  }
  if (look.barkScale !== undefined && !(typeof look.barkScale === "number" && Number.isFinite(look.barkScale) && look.barkScale > 0 && look.barkScale <= 10)) {
    out.push("barkScale must be > 0 and <= 10");
  }
  if (look.barkFoot !== undefined && (typeof look.barkFoot !== "string" || !hex.test(look.barkFoot))) {
    out.push("barkFoot must be a hex colour like #6a625a");
  }
  if (look.flowers !== undefined && (typeof look.flowers !== "string" || !hex.test(look.flowers))) {
    out.push("flowers must be a hex colour like #f2c230");
  }
  if (look.shootFlowers !== undefined) {
    const f = look.shootFlowers;
    const within = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
    if (typeof f !== "object" || f === null || f.form !== "southern-magnolia") out.push('shootFlowers.form must be "southern-magnolia"');
    else {
      if (!within(f.perM2, 0, 10)) out.push("shootFlowers.perM2 must be 0 to 10");
      if (typeof f.petal !== "string" || !hex.test(f.petal)) out.push("shootFlowers.petal must be a hex colour like #f5f1e4");
    }
  }
  if (look.upper !== undefined) {
    const u = look.upper;
    if (typeof u !== "object" || u === null || Array.isArray(u)) {
      out.push("upper must be an object");
    } else {
      if (typeof u.set !== "string" || !barkSet(u.set)) out.push(`upper.set "${String(u.set)}" is not a known bark set`);
      if (!(typeof u.from === "number" && Number.isFinite(u.from) && u.from >= 0 && typeof u.to === "number" && Number.isFinite(u.to) && u.from < u.to && u.to <= 1)) {
        out.push("upper.from and upper.to must satisfy 0 <= from < to <= 1");
      }
      if (u.scale !== undefined && !(typeof u.scale === "number" && Number.isFinite(u.scale) && u.scale > 0 && u.scale <= 10)) {
        out.push("upper.scale must be > 0 and <= 10");
      }
      if (u.color !== undefined && (typeof u.color !== "string" || !hex.test(u.color))) {
        out.push("upper.color must be a hex colour like #b4643c");
      }
    }
  }
  if (look.leaves !== undefined && (typeof look.leaves !== "string" || !leafSet(look.leaves))) {
    out.push(`leaves "${String(look.leaves)}" is not a known leaf set`);
  }
  if (look.leafCm !== undefined && !(typeof look.leafCm === "number" && Number.isFinite(look.leafCm) && look.leafCm > 0 && look.leafCm <= 1000)) {
    out.push("leafCm must be > 0 and <= 1000");
  }
  if (look.spray !== undefined && !SPRAY_KINDS.includes(look.spray)) {
    out.push(`spray must be one of ${SPRAY_KINDS.join(", ")}`);
  }
  for (const [k, lo, hi, strictLo] of [
    ["leafWidth", 0, 4, true],
    ["leafBend", -1, 1, false],
    ["hang", 0, 1, false],
    ["perSpray", 1, 60, false],
    ["gather", 0, 1, false],
    ["needleCm", 0, 100, true],
    ["brush", 0, 10, true],
    ["padThick", 0, 4, true],
    ["tuftShoot", 0, 10, true],
    ["tuftFrom", 0, 0.95, false],
    ["tuftFan", 1, 16, false],
    ["cushionCards", 0, 16, false],
    ["cushionSize", 0, 6, true],
  ] as const) {
    const v = look[k];
    if (v === undefined) continue;
    const ok = typeof v === "number" && Number.isFinite(v) && (strictLo ? v > lo : v >= lo) && v <= hi;
    if (!ok) out.push(`${k} must be ${strictLo ? ">" : ">="} ${lo} and <= ${hi}`);
  }
  if (look.tuftPicture !== undefined && typeof look.tuftPicture !== "boolean") {
    out.push("tuftPicture must be a boolean");
  }
  if (look.branchSpray !== undefined && !leafSet(look.branchSpray)) out.push("branchSpray must be a known leaf set");
  for (const ck of ["cushion", "cushionFar"] as const) {
    const c = look[ck];
    if (c !== undefined && (typeof c !== "string" || (c !== "drawn" && !leafSet(c)))) {
      out.push(`${ck} "${String(c)}" must be "drawn" or a known leaf set`);
    }
  }
  return out;
}

/** How far a species' near cards reach from their middle (m): a twig's end, a few shoots with their leaves. */
export function nearCardHalf(look: ScanLook): number {
  const leaf = look.leafCm / 100;
  if (look.spray === "pinnate") return 0;
  // (A fan palm's leaf, whole, a card: about its own width.)
  if (look.spray === "fan") return Math.min(1, leaf * 1.25);
  // (A palm's frond, a stretch of it a card, a couple of metres: the picture holds no finer.)
  if (look.spray === "whole") return Math.min(1.1, leaf * 0.25);
  // (A twig's end of several shoots: some five leaves long for broad leaves, a few shoots' length for needles.)
  if (look.spray === "sprays" || look.spray === "tufts") return Math.min(0.45, Math.max(0.2, leaf * 1.4));
  if (look.spray === "hanging") return Math.min(0.45, Math.max(0.2, leaf * 1.6));
  if (look.spray === "weeping") return Math.min(0.45, Math.max(0.2, leaf * 2.2));
  return Math.min(0.45, Math.max(0.2, leaf * 2.5));
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading.

/** Where the pictures are by default: beside this module in the package (assets/), unless a host says. */
let assetBase: string | null = null;
/**
 * Fetch the pictures from `base` (a folder holding bark/ and leaves/, as assets/ does) instead of from
 * beside the package: for a host whose bundler moves the package's modules away from its files. The default
 * for trees made without a `base` of their own (`scanSource`); one made with its own keeps to it.
 */
export function setScanBase(base: string | null): void {
  assetBase = base;
}

/**
 * Where one set of trees fetches its pictures from: bound when the trees are made, so another set's `base`
 * never changes where this one's come from, even while both are loading.
 */
export interface ScanSource {
  /** A file of assets/ at `path` there; `here` its URL beside the package. */
  asset(path: string, here: string): string;
  /** A picture's URL: a bark set's or a leaf sheet's colour or surface. */
  picture(kind: "bark" | "leaves", id: string, map: "albedo" | "normal"): string;
}

const under = (base: string, path: string): string => `${base.replace(/\/?$/, "/")}${path}`;

function besidePackage(kind: "bark" | "leaves", id: string, map: "albedo" | "normal"): string {
  // (Written out whole, so a bundler sees each folder and copies its pictures.)
  return kind === "bark" ? new URL(`../assets/bark/${id}.${map}.avif`, import.meta.url).href : new URL(`../assets/leaves/${id}.${map}.avif`, import.meta.url).href;
}

/**
 * Pictures fetched from `base`, a folder laid out as assets/ is; with none (undefined), from where
 * `setScanBase` says when they are fetched, else from beside the package; `null`, from beside the package.
 */
export function scanSource(base?: string | null): ScanSource {
  const from = (): string | null => (base === undefined ? assetBase : base);
  return {
    asset: (path, here) => {
      const b = from();
      return b !== null ? under(b, path) : here;
    },
    picture: (kind, id, map) => {
      const b = from();
      return b !== null ? under(b, `${kind}/${id}.${map}.avif`) : besidePackage(kind, id, map);
    },
  };
}

/** The pictures of trees made without a `base`: from where `setScanBase` says, else beside the package. */
export const DEFAULT_SCAN_SOURCE: ScanSource = scanSource();

/** Where a leaf sheet's picture is (`LEAF_SETS`): its colour with its outline in alpha, or its relief. For a host that draws with the leaves itself. */
export function leafPictureUrl(id: string, map: "albedo" | "normal"): string {
  return DEFAULT_SCAN_SOURCE.picture("leaves", id, map);
}

/** A file of assets/ at `path` there: from where `setScanBase` says, if it was set, else `here` (its URL beside the package). */
export function assetUrl(path: string, here: string): string {
  return DEFAULT_SCAN_SOURCE.asset(path, here);
}

/**
 * The pictures fetched, by URL and size: two sets of trees fetching from two places share none. One being fetched
 * is shared by all that ask for it meanwhile; once it came, it is held only as long as something else holds it (a
 * set of trees drawing its textures from it): a page drawing one course's trees keeps none of the pictures
 * (26 of them, 4 MB each, decoded) once its textures are on the graphics card, and fetches them again for another.
 */
const loaded = new Map<string, Promise<Pixels> | WeakRef<Pixels>>();

/** Let go of the pictures fetched (engine.ts `clearTreeCaches`): the next asked for are fetched again. */
export function clearScanCache(): void {
  loaded.clear();
}

function picture(source: ScanSource, kind: "bark" | "leaves", id: string, map: "albedo" | "normal", size?: number): Promise<Pixels> {
  const url = source.picture(kind, id, map);
  const key = `${url}@${size ?? 0}`;
  const had = loaded.get(key);
  if (had instanceof Promise) return had;
  const held = had?.deref();
  if (held) return Promise.resolve(held);
  const p = decode(url, size);
  loaded.set(key, p);
  p.then(
    (px) => {
      if (loaded.get(key) === p) loaded.set(key, new WeakRef(px));
    },
    () => {
      if (loaded.get(key) === p) loaded.delete(key);
    },
  );
  return p;
}

/** A bark set's colour (roughness in alpha) and relief (normal x, y, height), `size` texels square, from `source`. */
export async function loadBark(id: string, size = BARK_SIZE, source: ScanSource = DEFAULT_SCAN_SOURCE): Promise<{ albedo: Pixels; normal: Pixels }> {
  const s = size === BARK_SIZE ? undefined : size;
  const [albedo, normal] = await Promise.all([picture(source, "bark", id, "albedo", s), picture(source, "bark", id, "normal", s)]);
  return { albedo, normal };
}

/** A leaf sheet's colour (coverage in alpha) and surface (normal x, y, light let through), from `source`. */
export async function loadLeaves(id: string, source: ScanSource = DEFAULT_SCAN_SOURCE): Promise<{ albedo: Pixels; normal: Pixels }> {
  const [albedo, normal] = await Promise.all([picture(source, "leaves", id, "albedo"), picture(source, "leaves", id, "normal")]);
  return { albedo, normal };
}
