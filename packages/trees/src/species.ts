// A species: what one kind of tree is. Its form and behaviour, as plain data,
// so a wood is described and not programmed.
//
// Nothing that draws a tree names a species: growing reads the row, and the
// shaders read what growing made of it. A tree's size is not the species'
// but its own (`TreeInstance`): a species says how a tree of that kind is
// built, and a measured tree says how big this one is.

/**
 * How the tree is put together (Hallé and Oldeman's models, by the handful that matter on a course):
 *
 * - `broadleaf`: a short trunk that soon divides into a few great limbs, which divide again (oak, maple,
 *   plane, eucalyptus; an old pine, whose leader has given up the lead). Grown from its buds, in the light,
 *   inside its crown's outline.
 * - `conifer`: one leader to the top, with branches in whorls along it, longest low down (spruce, fir,
 *   most pines when young). Grown whorl by whorl.
 * - `shrub`: several stems from the ground, no trunk to speak of (holly, gorse, broom, rhododendron).
 * - `palm`: one unbranched stem, as thick at the top as at the foot, crowned with a head of fronds that
 *   arch out from its top and hang (date palm, fan palm). `whorl` is how many fronds the head carries,
 *   `bend` how far they arch over, and `crownRadius` how far they reach.
 */
export type Architecture = "broadleaf" | "conifer" | "shrub" | "palm";

/**
 * What its leaves are like, for the looks' sprays of them: broad (oak, maple, plane), narrow (eucalyptus,
 * willow), needle (a fir's or a spruce's short needles all along its shoots), small (box, holly, a shrub's),
 * frond (a palm's: a pinnate frond or a fan), pine (a pine's long needles in brushes at its shoots' ends,
 * the shoots behind bare: a pine keeps its needles only a few years). A whorled conifer with needles has its
 * near boughs drawn as sheets; a pine's tufts are not boughs, and are drawn as sprays.
 */
export type LeafKind = "broad" | "narrow" | "needle" | "small" | "frond" | "pine";
export const LEAF_KIND_ROWS: readonly LeafKind[] = ["broad", "narrow", "needle", "small", "frond", "pine"];

/**
 * The outline of the crown seen from the side: how wide it is at each height, from its base to its top.
 * Weber and Penn's shapes (1995), less the ones that serve only a tree's first branches, made round
 * (`CROWN_OUTLINES` in tree.ts): each is widest somewhere up the crown, upright there, and curves in above
 * and below. A row's `crownPeak` and `crownRound` say where and how, over its shape's own.
 */
export type CrownShape = "conical" | "spherical" | "hemispherical" | "cylindrical" | "taperedCylindrical" | "flame" | "inverseConical" | "tendFlame";

/**
 * Where a species is commonly found on courses, by the places Couch Golf Club's courses are in: coastal
 * California (Los Angeles, San Diego, San Francisco), the Pacific Northwest's coast, Great Britain's
 * heaths, France (Paris), Ontario (Toronto), the Dutch coast and Denmark.
 */
export type Region = "california" | "pacific-northwest" | "great-britain" | "france" | "ontario" | "netherlands" | "denmark";
export const REGION_ROWS: readonly Region[] = ["california", "pacific-northwest", "great-britain", "france", "ontario", "netherlands", "denmark"];

export interface TreeSpecies {
  name: string;
  /** Its botanical name, when it is one species (a generic row has none). */
  latin?: string;
  /** Where it is commonly found on courses (`REGION_ROWS`). Read by no grower or shader: for a host choosing a region's trees. */
  regions?: Region[];
  /**
   * The crown proportions its real trees are documented to take, from drawn up in a stand to open-grown,
   * [least, most]: `crownRatio` its crown's radius over its height (a beech in a wood, 0.14, to a parkland
   * beech's dome, 0.5), `baseRatio` its crown's base over its height (branches to the ground in the open to
   * a wood's long clean bole). Read by no grower or shader: for a host telling which species a measured tree
   * is, by the range of its kind and not by the one specimen the row grows when nothing gives a tree's size
   * (`height`, `crownRadius`, `crownBase`), which is set to a showpiece and may be retuned. From
   * docs/MORPHOLOGY.md and its sources, noted on each species. Left out: no source gives them, and a host
   * has only the specimen's.
   */
  crownRatio?: [number, number];
  baseRatio?: [number, number];
  /**
   * How tall its real trees grow (m), [typical, most]: the low end of the height its grown trees commonly
   * reach, and the most the sources give for the species (beyond the odd record tree). Read by no grower or
   * shader: for a host telling which species a measured tree is, so a tree taller than its kind grows is not
   * taken for it (a young tree is well under the typical). From docs/MORPHOLOGY.md and its sources, noted on
   * each species.
   */
  heightRange?: [number, number];
  architecture: Architecture;

  // A tree of this kind, when nothing gives its own size (the lab's specimen, a host with no survey).
  /** How tall (m). */
  height: number;
  /** How far its crown reaches from the trunk (m). */
  crownRadius: number;
  /** How high its lowest leaves are above the ground (m). */
  crownBase: number;
  /** Its trunk's radius at breast height (m). */
  trunkRadius: number;

  // The crown.
  shape: CrownShape;
  /**
   * How deep into the crown its leaves go, 0..1: 0, on its outside only (a beech in summer, all its
   * leaves in the light); 1, through to the trunk (a young conifer, a shrub). Real crowns are mostly
   * shells: a leaf in deep shade costs the tree more than it gives.
   */
  foliageDepth: number;
  /** How see-through the crown is, 0 (solid) to 1 (sky through it everywhere): a pine's open crown, a birch's. */
  openness: number;
  /**
   * Where the crown is widest, as a share of the way up it (0 its base, 1 its top), over its shape's own: an
   * open-grown oak is widest a sixth of the way up, an old Scots pine's top nearly a third.
   */
  crownPeak?: number;
  /**
   * How round the crown is above its widest, over its shape's own: the exponent of the superellipse its
   * outline follows there (Rautiainen et al. 2008), 1 a cone, 2 an ellipse, 3 or more a flat top.
   */
  crownRound?: number;
  /** How lumpy the crown's outline is, 0..1: 0 smooth all round, 1 bulging out and falling back by nearly a third between. */
  lobes?: number;

  // The branches.
  /** How many stems rise from the ground: 1 for a tree, several for a shrub or a coppiced stool. */
  stems: number;
  /** The angle a branch leaves its parent at (degrees), and how much that differs branch to branch. */
  branchAngle: number;
  branchAngleSpread: number;
  /**
   * How the branches bend as they grow, -1..1: up towards the light (1, a fastigiate poplar), level, or
   * down under their own weight (-1, a spruce's lower boughs, a weeping beech).
   */
  bend: number;
  /** How crooked the branches are, 0 (straight) to 1 (an old oak's). */
  crooked: number;
  /**
   * How much the leader keeps the lead, 0..1: 1, one stem to the top (a conifer); 0, it divides early and
   * none leads (an oak in the open).
   */
  leader: number;
  /** How many branches to a whorl (conifers), and how many whorls a metre of leader carries. */
  whorl: number;
  whorlsPerMetre: number;
  /** How many branches it carries, as a share of what fills its crown: 0.3, a sparse old pine; 1, full. */
  branchiness: number;
  /**
   * How many great limbs (scaffolds) a broadleaf's trunk carries into its crown, below its leader. Left out:
   * 4, and one more for every third of `leader` (an oak's few, a birch's many along its leader); a shrub's
   * stems are its scaffolds, and it has none besides.
   */
  scaffolds?: number;
  /**
   * How readily a broadleaf or a shrub sheds its shaded branches, 0..1: the light a branch must gather for
   * each of its pieces of wood to be kept (Takenaka 1994). Left out: from `openness` and `branchiness`.
   */
  shed?: number;
  /**
   * How many dead branch stubs a long clean bole keeps, 0..1: the lower branches a tree grown in a wood
   * has lost, broken off short (a birch's, an oak's, an alder's). A pine or a beech prunes itself clean:
   * 0 or left out, none.
   */
  boleStubs?: number;

  // How its limbs grow along their length (Weber and Penn's curvature, SeedThree's per-order settings): all
  // left out, as the rest of the row has them.
  /**
   * The angle its first-order limbs (a broadleaf's great limbs, a conifer's boughs) leave the trunk at
   * (degrees from upright), at the top of its crown and at its base: [top, base]. A spruce's top boughs
   * rise and its low ones droop ([55, 115]); an oak's scaffolds leave steeper above than below. Left out:
   * `branchAngle`, swung wider low and steeper high.
   */
  limbAngle?: [number, number];
  /**
   * How a first-order limb turns along its length (degrees; up +, down -): over all of it, or, when
   * `limbCurveBack` is given, over its inner half, its outer half turning by that instead. A spruce's
   * J-curved bough droops (-35) and its tip turns up (+45); a Torrey pine's limb runs out level and turns up
   * at its end (0, +50); a willow's rises and arches over (+10, -60). Left out: from `bend`.
   */
  limbCurve?: number;
  limbCurveBack?: number;
  /**
   * How far a twig turns at each node where its tip died and a side bud took the lead (sympodial growth,
   * degrees): a plane's or a sycamore's zigzag twigs (25), a maple's or an ash's straight ones (0, its
   * terminal bud goes on). Left out: 15.
   */
  zigzag?: number;
  /**
   * How far its wood runs straight between elbows (m): a crooked tree whose limbs and branches zigzag at
   * angular elbows (a California sycamore's), all their wandering and turning to the light at once at each,
   * rather than a little at every internode, which drawn through its nodes is a wavy line. Left out: they
   * wander as they grow, and `zigzag` sets their twigs aside internode by internode.
   */
  zigzagRun?: number;
  /**
   * How its side buds are set round a shoot: one at a node turning by the golden angle (`spiral`, most
   * trees), opposite in pairs crossed at right angles (`opposite`: maple, ash; one of each pair is grown, so
   * its shoots alternate side to side and cross), or in two ranks in the shoot's plane (`distichous`: beech,
   * elm, whose shoots lie in flat fans). Left out: spiral.
   */
  phyllotaxis?: "spiral" | "opposite" | "distichous";
  /**
   * How far a conifer's side shoots hang from their bough, 0..1: 0 level, in the bough's plane (a fir's flat
   * spray, a pine's plate); 1 straight down (a Norway spruce's comb of hanging shoots, a cedar's hanging
   * sprays). Left out: from `bend`.
   */
  sprayHang?: number;
  /** Seasonal pine shoots may flush repeatedly within a growing season, extending lateral needle-bearing sprays. Defaults to single. */
  shootFlushes?: "single" | "multiple";
  /**
   * How much of the crown's underside is cleared of leaves, 0..1, so its limbs show beneath it (a stone
   * pine's umbrella on bare limbs, a park oak's raised skirt): the leaves under a bowl from the crown's base at
   * its rim up to this share of the way to its heart at its middle are not grown.
   */
  canopyLift?: number;
  /**
   * Where a broadleaf's trunk divides into its great limbs, as a share of its crown's base's height (a stone
   * pine's stem forks a third to half of the way up its height, its limbs rising bare in V-forks to the
   * umbrella, the ribs under it): left out, at its crown's base.
   */
  fork?: number;
  /**
   * How many stems a forked stem (`fork`) divides into there, 2 to 4 (a stone pine's few thick crooked stems),
   * each as thick as the pipe model makes it, the stem's wood shared among them; with it, the stem leans or
   * sways on the way up as `crooked` says. Left out: its great limbs leave it one by one, as `scaffolds` says.
   */
  forkStems?: number;
  /**
   * How many times each of those stems divides again in V-forks, rising then spreading, before its arms are
   * limbs (a stone pine's). Left out: its stems are trunks of their own, each leaning out from the fork and
   * turning up, with its share of the crown, its own great limbs (`scaffolds`) and its own leader (a forked
   * oak's two trunks, a coast live oak's leaning ones).
   */
  forkSplits?: number;
  /**
   * The share of its trees whose trunk forks (`fork`, `forkStems`), 0..1: each tree's seed decides, so a
   * stand is a mix (a parkland oak's forked trunk, a coast live oak's two or three leaning trunks). Fewer in
   * a closed wood, where a tree is drawn up on one stem, and those fork higher. Left out: every tree if
   * `fork` and `forkStems` are given, else none.
   */
  forkShare?: number;
  /**
   * How far one tree's fork strays from `fork`, either way, as a share of its crown base's height: a fork
   * near the ground (one root plate, its trunks leaning apart from it) to one under the crown. Left out: 0.
   */
  forkSpread?: number;
  /** The most stems a forked trunk divides into (`forkStems` the least), each tree its own. Left out: `forkStems`. */
  forkStemsMost?: number;
  /**
   * The share of its trees that grow as a clump of a few stems from one root plate, 0..1 (a silver birch's or
   * a black alder's from a stool): each a tree's stem, leaning out a little and turning up, with its share of
   * one crown. Each tree's seed decides; fewer in a closed wood. Left out: none (a shrub's `stems` are its own).
   */
  stemShare?: number;
  /** How many stems such a clump has, [least, most], 2..4. Left out: [2, 3]. */
  stemRange?: [number, number];
  /**
   * How far its leaves gather into flat-topped pads, 0..1: each branch off a great limb keeps only the leaves
   * near its top, so the crown is shelves of foliage with air and bare wood under each (a Monterey cypress
   * on a headland, an old Scots pine's plates, a cloud-pruned pine). 0 or left out: an even skin.
   */
  pads?: number;
  /**
   * How far its leaves gather into a few separate bunches hanging at its branches' ends, with sky between
   * them, 0..1 (a blue gum's pendulous clumps of sickle leaves): each branch off a great limb keeps its leaves
   * only on its last shoots, the bunch hanging under them, bigger the more it gathers, and a share of its
   * branches bear none, their wood shed back to the limb. 0 or left out: an even skin.
   */
  clusters?: number;
  /**
   * How far a tree of one stem leans where it leaves the ground (degrees from upright), its trunk easing back
   * upright by its crown's base, so its crown stands over its foot and its stem is a curve under it (a
   * California sycamore's, by a creek); each tree leans its own way. Left out: 0, it stands upright (a host
   * may lean a whole tree a little).
   */
  lean?: number;
  /**
   * How much its trunk's foot spreads into buttresses and flutes, 0..1 (a western red cedar's, a Sitka
   * spruce's): the root flare wider and higher. Left out: 0, an ordinary flare.
   */
  buttress?: number;

  // The leaves, gathered into clumps: a twig's spray, a branchlet's.
  leafKind: LeafKind;
  /** How big a clump of leaves is (m across), on a tree of this kind at its own size. */
  clumpSize: number;
  /** How much one clump differs in size from the next, 0..1. */
  clumpSpread: number;

  // Its colour. Hex colours are sRGB.
  /** The colour of the crown in sunlight, seen from a way off (leaves, not one leaf). */
  leafColor: string;
  /**
   * Colours its trees take instead, one each, chosen by the tree's seed: a host whose look gives each kind
   * of tree a few greens. Left out, every tree is `leafColor`, varied by `treeVariation`.
   */
  leafColors?: string[];
  /** How much one clump differs in tone from the next, and one tree from the next, 0..1. */
  leafVariation: number;
  treeVariation: number;
  /** What the sun through the leaves is tinted by (it comes through greener and warmer than it falls). */
  throughTint: [number, number, number];
  barkColor: string;
  /** How much lighter its bark is up the trunk than at its foot, 0..1: a eucalyptus's, a birch's. */
  barkPale: number;

  // How it behaves.
  /** How little the wind moves it, 0 (a willow's whips) to 1 (an old oak's trunk). */
  stiffness: number;

  /**
   * How much of the crown hangs in whips, 0..1: twigs that grow out and then fall straight down under their
   * own weight, to as low as the crown's base, leaved along all their length (a weeping willow's curtain,
   * a weeping birch's tresses). 0 or left out: none.
   */
  weep?: number;
  /** Developmental Cambium genotype (`CDNA1-...`) calibrated for this species' open-grown habit; left out on palms or custom species. */
  dna?: string;

  // A palm's (architecture "palm"; palm.ts). All left out, a feather palm's, kept as a palm on a course is.
  /** Its leaf: a feather palm's (leaflets along a rachis: date palm, queen palm) or a fan palm's (a pleated fan on a long stalk). */
  palmLeaf?: "feather" | "fan";
  /**
   * How its trees are kept unless a host says otherwise of a tree: `natural` (its dead leaves hanging under
   * its green, a fan palm's skirt), `skirt` (cut back to a short one), `skinned` (dead and drooping leaves cut,
   * the stem cleaned), `pineapple` (cut back to the leaves above the level, its leaf bases trimmed into a ball
   * under the crown). Left out: a feather palm pineapple cut, a fan palm skinned.
   */
  pruning?: "natural" | "skirt" | "skinned" | "pineapple";
  /** How far a feather palm's leaflets stand in several planes, 0..1 (a queen palm's plumose leaf); 0, two flat rows in a V. */
  plumose?: number;
  /** A dead leaf's colour (hex): straw to grey-brown. */
  deadColor?: string;
  /** How far down its stem a palm's skirt of dead leaves hangs when it is kept natural, 0..1 of the way to the ground. */
  skirt?: number;
  /** How wide its leaves are beside its kind's (1): a feather palm's leaflets' reach, a fan palm's blade. */
  frondWidth?: number;
  /** How far a fan palm's split segment tips droop, beside its kind's (1). */
  fanDroop?: number;
}

/** The members of a type that may be left out. */
type OptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];

/** What kind of value a species field read from JSON must be: a number, a string, a list of strings, two numbers, or one of some words. */
export type SpeciesFieldKind = "number" | "string" | "strings" | "pair" | readonly string[];

/**
 * Every field a species may leave out (`TreeSpecies`'s optional members), and what it must be when given: for
 * a host reading species from JSON (the lab's presets). The compiler holds the list to the type: a member
 * missing or one too many will not build. The rest of a species must all be there; `checkSpecies` then says
 * whether the values are sound.
 */
export const OPTIONAL_SPECIES_FIELDS = {
  latin: "string",
  regions: "strings",
  crownRatio: "pair",
  baseRatio: "pair",
  heightRange: "pair",
  crownPeak: "number",
  crownRound: "number",
  lobes: "number",
  scaffolds: "number",
  shed: "number",
  boleStubs: "number",
  limbAngle: "pair",
  limbCurve: "number",
  limbCurveBack: "number",
  zigzag: "number",
  zigzagRun: "number",
  phyllotaxis: ["spiral", "opposite", "distichous"],
  sprayHang: "number",
  shootFlushes: ["single", "multiple"],
  canopyLift: "number",
  fork: "number",
  forkStems: "number",
  forkSplits: "number",
  forkShare: "number",
  forkSpread: "number",
  forkStemsMost: "number",
  stemShare: "number",
  stemRange: "pair",
  pads: "number",
  clusters: "number",
  lean: "number",
  buttress: "number",
  leafColors: "strings",
  weep: "number",
  dna: "string",
  palmLeaf: ["feather", "fan"],
  pruning: ["natural", "skirt", "skinned", "pineapple"],
  plumose: "number",
  deadColor: "string",
  skirt: "number",
  frondWidth: "number",
  fanDroop: "number",
} as const satisfies Record<OptionalKeys<TreeSpecies>, SpeciesFieldKind>;

/** Whether `value` is of `kind` (`SpeciesFieldKind`). */
export function isSpeciesFieldKind(value: unknown, kind: SpeciesFieldKind): boolean {
  if (typeof kind !== "string") return typeof value === "string" && kind.includes(value);
  if (kind === "number") return typeof value === "number" && Number.isFinite(value);
  if (kind === "string") return typeof value === "string";
  if (kind === "strings") return Array.isArray(value) && value.every((v) => typeof v === "string");
  return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "number" && Number.isFinite(v));
}

/**
 * The trees a course in a temperate place is likely to have, at the sizes they reach there. By eye: the oak,
 * the plane, the eucalyptus and the Scots pine set against photographs of open-grown trees (an oak's crown
 * wider than it is tall, a plane's full oval, a park eucalyptus between its vase and Riviera's tall blue
 * gums, a Scots pine's flat lopsided top on a thin trunk). The oak's, the Scots pine's and the spruce's
 * outlines and proportions (crown reach and base for height) are measured from photographs of open-grown
 * trees (test/outlines.json): an open-grown spruce is much wider than a forest one. An old Scots pine has
 * given up its leader, and is grown as a broadleaf, with needles.
 */
export const STARTER_SPECIES: readonly TreeSpecies[] = [
  // Set against the owner's reference pictures: a parkland oak's broad dome on heavy limbs, the limbs seen
  // through it (open 0.45), dark green; its bark grey-brown. Wider than it is tall, as the pictures have it and
  // TSO says: 27 m across on 18 m (r/H 0.75; TSO's open-grown 18–24 m tall and 20–30 m across), its clumps
  // bigger to fill so wide a dome; its trunk 1.4 m through, as Hemery's open-grown oaks have for such a crown.
  {
    name: "Oak",
    latin: "Quercus robur",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiT2FrIiwicCI6MCwidGYiOjAsImxjIjoiIzQ3NjUyZSIsImJjIjoiIzYzNWM1MiIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6Ik9hayIsImciOlsyMS45MTIsMzQsMTM3LjUsMiwwLjQyLDAuNTI3LDAuMDU2LDAuNDY3LDAuNzM3LDAuNjEsMC4xODQsMC41OTcsMC41MjcsMC42ODQsMC42OTEsMC40NDUsNTIuNSwxNSwwLjY4OCwyLjA3MSw0LjMzLDAuNjQ1LDAuNDgzLDAuNiwwLjQ1OSw0LDMsMCwxMSwwLjE1LDAsMC44MDEsMC4yMTksOTUsOSwwLDAuNjkyLDEuMzIsMC44LDAuNzY1LDEuNCwxLDAsMC4wMjIsMC4xNSwwLDAsMC42MDksMC44MjldfQ",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; TSO's
    // open-grown 20–30 m across on 18–24 m, wider than high (the photographed one in test/outlines.json,
    // 0.66). Base: live crown 0.75–0.90 open-grown, 0.30–0.45 in a wood [est.].
    crownRatio: [0.18, 0.8],
    baseRatio: [0.1, 0.7],
    // Height (docs/MORPHOLOGY.md): TSO's open-grown 18–24 m; 20–30 m, exceptionally 40 m.
    heightRange: [18, 40],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 13.4,
    crownBase: 2.5,
    trunkRadius: 0.7,
    shape: "hemispherical",
    crownPeak: 0.15,
    crownRound: 2.0,
    foliageDepth: 0.35,
    openness: 0.42,
    stems: 1,
    branchAngle: 60,
    branchAngleSpread: 15,
    bend: -0.2,
    crooked: 0.78,
    leader: 0.15,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    scaffolds: 8,
    forkShare: 0.65,
    fork: 0.72,
    forkSpread: 0.34,
    forkStems: 2,
    forkStemsMost: 3,
    boleStubs: 0.8,
    buttress: 0.6,
    canopyLift: 0.15,
    limbAngle: [50, 95],
    limbCurve: -15,
    limbCurveBack: 25,
    zigzag: 24,
    pads: 0.15,
    leafKind: "broad",
    clumpSize: 1.78,
    clumpSpread: 0.35,
    leafColor: "#47652e",
    leafVariation: 0.3,
    treeVariation: 0.25,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#635c52",
    barkPale: 0,
    stiffness: 0.75,
  },
  {
    name: "Plane",
    latin: "Platanus × hispanica",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUGxhbmUiLCJwIjowLCJ0ZiI6MiwibGMiOiIjNzY5ODM4IiwiYmMiOiIjYzJiNTk4IiwidHQiOlswLjksMSwwLjQ1XSwic3MiOiJQbGFuZSIsImciOlsyMi4zNjYsMzQsMTM3LjUsMiwwLjQyLDAuNDA5LDAuMDQyLDAuNTUxLDAuNjgyLDAuNTg3LDAuMTg0LDAuNTU2LDAuNjg0LDAuNjYsMC43MjUsMC4yMDgsMzQuMjAxLDEyLDAuNTQsMi4wODEsMy4yMTYsMC43MzcsMC41NTQsMC43NSwwLjUwNiwxLDMsMCwxNiwwLjE1LDAuNDUsMC45OCwwLjI1NCw2Miw5LDAsMC42MzUsMS4xODEsMC45NCwwLjY0NiwxLjQyNiwxLDAsMC4wNTgsMCwwLDAsMC41NjgsMC42MzNdfQ",
    regions: ["france", "great-britain", "netherlands", "california"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): open-grown r/H 0.30–0.45; street and stand trees to
    // 0.2 [est.]. Base: low in parks, raised on streets [est.].
    crownRatio: [0.2, 0.78],
    baseRatio: [0.1, 0.6],
    // Height (docs/MORPHOLOGY.md): 25–35 m typical, to 50 m (TSO; one tree at Pau past 52 m).
    heightRange: [25, 50],
    architecture: "broadleaf",
    height: 18.5,
    crownRadius: 12.0,
    crownBase: 2.8,
    trunkRadius: 0.78,
    shape: "hemispherical",
    crownPeak: 0.38,
    crownRound: 2.4,
    foliageDepth: 0.36,
    openness: 0.36,
    stems: 1,
    forkShare: 0.75,
    fork: 0.68,
    forkSpread: 0.34,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 48,
    branchAngleSpread: 12,
    bend: -0.05,
    crooked: 0.58,
    leader: 0.25,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    buttress: 0.75,
    scaffolds: 7,
    limbAngle: [35, 62],
    limbCurve: -8,
    limbCurveBack: 16,
    zigzag: 26,
    leafKind: "broad",
    clumpSize: 1.48,
    clumpSpread: 0.3,
    leafColor: "#769838",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.45],
    barkColor: "#c2b598",
    barkPale: 0.45,
    stiffness: 0.7,
  },
  // Set against the owner's reference pictures: an open-grown blue gum, "broadly rounded" (secondary, in
  // docs/MORPHOLOGY.md), 20 m across (the top of 10–20 m), its bole a metre and more through, most of them
  // forked low into a V of ascending limbs, few leading; its crown from 6 m (an open-grown live crown of
  // 0.6–0.8), widest near halfway up and broad-shouldered, fuller (open 0.4, its bunches less apart).
  {
    name: "Eucalyptus",
    latin: "Eucalyptus globulus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRXVjYWx5cHR1cyIsInAiOjAsInRmIjozLCJsYyI6IiM2YjgwNTIiLCJiYyI6IiNhYjlkODgiLCJ0dCI6WzAuOTUsMSwwLjZdLCJzcyI6IkV1Y2FseXB0dXMiLCJnIjpbMzEuNzQ2LDM1LDEzNy41LDIsMC4zODgsMC42MjQsMC4xNywwLjU5OSwwLjU4NywwLjYyOSwwLjI3MSwwLjA2LDAuNTgsMC42NiwwLjcyNSwwLjMyOCw2OS4xNjMsMTQsMC4zNjksMi4wMzQsMi4xLDAuNjA0LDAuMjY3LDAuMzUsMC40OTksMSwyLDAuNzM5LDI0LDAuODI3LDAuNjUsMC42NzEsMC4zMjIsNTEuNTI1LDMsMC42MjksMC45MiwwLjY4NywxLjI3MywwLjY1MywxLjYsMSwwLjA5LDAuMDQzLDAsMCwwLDAuNDA3LDAuNDkyXX0",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.20–0.35 [est.]. Base: live crown 0.6–0.8 open-grown, 0.25–0.40 in groves [est.].
    crownRatio: [0.08, 0.52],
    baseRatio: [0.2, 0.75],
    // Height (docs/MORPHOLOGY.md): 30–55 m typical, to 70 m (EUCLID); planted in California 30–50 m.
    heightRange: [30, 70],
    architecture: "broadleaf",
    height: 24,
    crownRadius: 12.0,
    crownBase: 5.0,
    trunkRadius: 0.72,
    shape: "hemispherical",
    crownPeak: 0.46,
    crownRound: 2.5,
    lobes: 0.65,
    foliageDepth: 0.36,
    openness: 0.3,
    stems: 1,
    forkShare: 0.72,
    fork: 0.68,
    forkSpread: 0.26,
    forkStems: 2,
    stemShare: 0.2,
    stemRange: [2, 3],
    branchAngle: 32,
    branchAngleSpread: 14,
    bend: -0.15,
    crooked: 0.45,
    leader: 0.25,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.64,
    buttress: 0.35,
    scaffolds: 6,
    limbAngle: [35, 75],
    limbCurve: 6,
    limbCurveBack: -12,
    zigzag: 5,
    clusters: 0.65,
    leafKind: "narrow",
    clumpSize: 1.82,
    clumpSpread: 0.45,
    leafColor: "#6b8052",
    leafVariation: 0.3,
    treeVariation: 0.3,
    throughTint: [0.95, 1.0, 0.6],
    barkColor: "#ab9d88",
    barkPale: 0.65,
    stiffness: 0.55,
  },
  {
    name: "Spruce",
    latin: "Picea abies",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzJmNGQzNSIsImJjIjoiIzRlNDIzOSIsInR0IjpbMC43LDAuOSwwLjVdLCJzcyI6IlNwcnVjZSIsImciOlsyMS40OSwzNCwxMzcuNSw1LDAuMjUyLDAuNDc2LDAsMC43ODUsMC4wOCwwLjQ4OCwwLjE0LDAuMTQ5LDAuMTA5LDAuMzYsMC45OCwwLjIwOSwxMDIsOCwwLjEyMywyLjM2LDMuNjQzLDAuNjI0LDAuNzMzLDAuMzUsMC45MSwxLDQsMC41LDI2LDAuMTUsMCwwLjk1MywwLjc0LDExNiwyLDAuNTUsMC41LDAuNzIxLDIuMDg4LDAuNzg5LDEuNiwxLDAsMC4wNDMsMCwwLDAsMC42MzEsMC42MTRdfQ",
    regions: ["denmark", "netherlands", "ontario"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; the
    // photographed open-grown one (test/outlines.json), 0.31. Base: to the ground open-grown (photographed,
    // 0), live crown 0.35–0.55 in plantations [est.].
    crownRatio: [0.09, 0.31],
    baseRatio: [0, 0.65],
    // Height (docs/MORPHOLOGY.md): 30–50 m typical, up to 50–60 m (EUAT); the record 62.7 m (GDB).
    heightRange: [30, 60],
    architecture: "conifer",
    height: 20,
    crownRadius: 5.8,
    crownBase: 1,
    trunkRadius: 0.35,
    shape: "conical",
    foliageDepth: 0.6,
    openness: 0.1,
    stems: 1,
    branchAngle: 80,
    branchAngleSpread: 8,
    bend: -0.45,
    crooked: 0.15,
    leader: 1,
    whorl: 5,
    whorlsPerMetre: 1.6,
    branchiness: 1,
    limbAngle: [45, 115],
    limbCurve: -30,
    limbCurveBack: 50,
    sprayHang: 0.5,
    buttress: 0.35,
    leafKind: "needle",
    clumpSize: 1.0,
    clumpSpread: 0.25,
    leafColor: "#2f4d35",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.5],
    barkColor: "#4e4239",
    barkPale: 0,
    stiffness: 0.85,
  },
  // Set against the owner's reference pictures: its crown more open, its clumps apart with sky between (open
  // 0.5; its outline stays the photographed tree's, test/outlines.json), grey-green rather than teal, olive where
  // lit. Most old ones fork into two or three sub-leaders at the crown's base (MORPHOLOGY.md 5: "old trees often
  // fork into 2–4 sub-leaders"), the heavy orange limbs the references show; a stem straight to there, and
  // thicker (a mature tree's).
  {
    name: "Scots pine",
    latin: "Pinus sylvestris",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2NvdHMgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiM1NDZiNDgiLCJiYyI6IiNhODY0M2MiLCJ0dCI6WzAuOCwwLjk1LDAuNV0sInNzIjoiU2NvdHMgcGluZSIsImciOlsyNi43MTcsMzQsMTM3LjUsNCwwLjE4LDAuNTEzLDAsMC40MTQsMC43MSwwLjYxLDAuMTk1LDAuNTYsMC43MDksMC42NzIsMC43MDgsMC42OTYsNjQuMjYyLDIwLDAuMjg3LDIuMDg4LDUuMiwwLjY3MiwwLjUzMiwwLjM4LDAuMzA4LDEsNCwwLDYuNSwwLjE1LDAuNSwwLjg5OCwwLjQ2Nyw5NC43OTQsOSwwLDAuOTIsMC42MjcsMS4zNjIsMC40NDcsMS40OCwxLDAsMC4yNzEsMCw1LDAsMC44NiwwLjg2XX0",
    regions: ["great-britain", "denmark", "netherlands"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; the
    // photographed open-grown one (test/outlines.json), 0.43. Base: live crown 0.5–0.8 open-grown
    // (photographed, base 0.46), 0.25–0.40 in plantations [est.].
    crownRatio: [0.1, 0.48],
    baseRatio: [0.2, 0.75],
    // Height (docs/MORPHOLOGY.md): 23–27 m on average, over 40 m possible (EUAT); to 40 m (GDB).
    heightRange: [23, 40],
    architecture: "broadleaf",
    height: 18.5,
    crownRadius: 9.2,
    crownBase: 7.8,
    trunkRadius: 0.48,
    lean: 5,
    shape: "hemispherical",
    crownPeak: 0.4,
    crownRound: 2.4,
    lobes: 0.25,
    foliageDepth: 0.36,
    openness: 0.42,
    stems: 1,
    branchAngle: 65,
    branchAngleSpread: 20,
    bend: -0.1,
    crooked: 0.35,
    leader: 0.2,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.75,
    scaffolds: 6,
    limbAngle: [45, 90],
    limbCurve: -5,
    limbCurveBack: 35,
    zigzag: 10,
    fork: 1,
    forkStems: 2,
    forkStemsMost: 3,
    forkSplits: 1,
    forkShare: 0.75,
    pads: 0.88,
    leafKind: "pine",
    clumpSize: 2.15,
    clumpSpread: 0.4,
    leafColor: "#546b48",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.8, 0.95, 0.5],
    barkColor: "#a8643c",
    barkPale: 0.5,
    stiffness: 0.8,
  },
  {
    name: "Shrub",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2hydWIiLCJwIjowLCJ0ZiI6NywibGMiOiIjNGY2ZTNiIiwiYmMiOiIjNWE0ZDQyIiwidHQiOlswLjg1LDEsMC41XSwic3MiOiJTaHJ1YiIsImciOlsyLjA0LDE5LDEzNy41LDMsMC44MDYsMC4xOCwwLjgyLDAuMjgsMC44MiwwLjUwNywwLjA5MiwwLjY0LDAuNTYsMC43MiwwLjY2OCwwLjM4MSwzMCwxNSwwLjQxLDIuMDYsMi40LDAuNTY0LDAuNDYsMC4xLDAuODY3LDEsNCwwLDUsMC4xNSwwLDAuMzYsMC4wOCw1NCw5LDAsMC42OCwwLjc2NywwLjg2MiwwLjczMiwxLjQ4LDUsMC44NjgsMC4wNCwwLDAsMCwwLjY3OCwwLjU0NF19",
    regions: ["california", "pacific-northwest", "great-britain", "france", "ontario", "netherlands", "denmark"],
    // Height (docs/MORPHOLOGY.md): a course's understorey and rough, 0.5–3 m (MORPHOLOGY.md 30).
    heightRange: [0.5, 3],
    architecture: "shrub",
    height: 2.4,
    crownRadius: 1.6,
    crownBase: 0.1,
    trunkRadius: 0.05,
    shape: "hemispherical",
    foliageDepth: 0.7,
    openness: 0.15,
    stems: 5,
    branchAngle: 30,
    branchAngleSpread: 15,
    bend: 0.2,
    crooked: 0.5,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    leafKind: "small",
    clumpSize: 0.55,
    clumpSpread: 0.3,
    leafColor: "#4f6e3b",
    leafVariation: 0.25,
    treeVariation: 0.25,
    throughTint: [0.85, 1.0, 0.5],
    barkColor: "#5a4d42",
    barkPale: 0,
    stiffness: 0.6,
  },
];

/**
 * More species, by the regions Couch Golf Club's courses are in, keyed by a short id. Each row's size is a
 * typical open-grown tree of its kind on a course or in a park there (not a forest-grown record tree),
 * taken from the source named over it; its form, colours and the rest are by eye, from photographs.
 * "UF/IFAS" is Gilman and Watson's tree fact sheets (University of Florida, Environmental Horticulture).
 */
export const MORE_SPECIES: Readonly<Record<string, TreeSpecies>> = {
  // UF/IFAS ST-244 (European beech): 50–75 ft tall, 40–60 ft spread. A dense dome, leaves only on its
  // outside, low-branched when open-grown; smooth grey bark.
  // Set against the owner's reference pictures: an open-grown beech's broad dome, widest low, skirted nearly to
  // the ground at its rim (crown from 1.5 m), its limbs seen sweeping out under it (canopyLift 0.3), 24 m across on 18 m (r/H 0.67: UF's 60 ft spread on a 50 ft tree, 0.6, and
  // the 15–25 m open-grown spread of MORPHOLOGY.md), its many limbs spreading wide and low; silver-grey bark
  // (EUAT, #9A9A91 to #B5B5AC), its trunk 1.4 m through (Hemery's open-grown beech for a 24 m crown). Its
  // branches grown all round its limbs: two-ranked, every branch lay in its
  // limb's plane and the crown came out a stack of shelves (its sprays' flat fans are its leaves').
  beech: {
    name: "Beech",
    latin: "Fagus sylvatica",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmVlY2giLCJwIjowLCJ0ZiI6MSwibGMiOiIjNGU3MzMwIiwiYmMiOiIjOWE5OTkwIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiQmVlY2giLCJnIjpbMjIuMTIyLDM0LDEzNy41LDIsMC40NiwwLjUzNSwwLjA3OCwwLjQ4MywwLjU1OSwwLjQ5NiwwLjE0LDAuNjA0LDAuNDU0LDAuNjQ4LDAuNzQyLDAuNjcxLDM3LjUsMTIsMC4yNDYsMi4wNzcsNS4xMDYsMC43NzQsMC40ODEsMC42LDAuOTIsMSwzLDAsOCwwLjE1LDAuMSwwLjgyMiwwLjM1NywxMTYsOSwwLDAuNjUzLDEuMTgsMC42NSwwLjc5MSwxLjQ4LDEsMCwwLjAyOCwwLjMsMCwwLDAuNTUyLDAuNjMyXX0",
    regions: ["denmark", "great-britain", "netherlands", "france"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.35–0.50 [est.] (TSO: spreading, low-branched). Base: live crown 0.85–0.95 open-grown,
    // 0.35–0.50 in a wood [est.].
    crownRatio: [0.14, 0.78],
    baseRatio: [0.05, 0.65],
    // Height (docs/MORPHOLOGY.md): commonly 30–40 m, up to 50 m (EUAT); the record 49.2 m (TSO).
    heightRange: [30, 50],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 12,
    crownBase: 1.5,
    trunkRadius: 0.72,
    shape: "hemispherical",
    crownPeak: 0.2,
    crownRound: 2.2,
    foliageDepth: 0.4,
    openness: 0.12,
    stems: 1,
    forkShare: 0.4,
    fork: 0.8,
    forkSpread: 0.35,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 45,
    branchAngleSpread: 12,
    bend: -0.15,
    crooked: 0.3,
    leader: 0.3,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 1,
    scaffolds: 9,
    buttress: 0.6,
    limbAngle: [35, 95],
    limbCurve: -15,
    limbCurveBack: 22,
    canopyLift: 0.3,
    zigzag: 12,
    leafKind: "broad",
    clumpSize: 2,
    clumpSpread: 0.25,
    leafColor: "#4e7330",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#9a9990",
    barkPale: 0.1,
    stiffness: 0.8,
  },
  // UF/IFAS ST-97 (European birch): 40–50 ft tall, 15–25 ft spread. A narrow open oval with a leader,
  // drooping twigs (some of them hang in tresses), light yellow-green; white bark, dark and fissured at its
  // foot.
  // Set against the owner's reference pictures: 12 m across (the top of 6–12 m, MORPHOLOGY.md) on 18 m (15–25 m),
  // its black rugged base up to 1–3 m (WT: the lowest 0.5–3 m; scans.ts), 0.6 m through (Hemery); full (open 0.3), and its twigs hanging in
  // curtains (weep 0.45: "pendulous, hanging 150–180 degrees ... in long whip-like curtains"), its top open.
  silverBirch: {
    name: "Silver birch",
    latin: "Betula pendula",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2lsdmVyIGJpcmNoIiwicCI6MCwidGYiOjMsImxjIjoiIzczOTQ0MCIsImJjIjoiI2RjZDljZiIsInR0IjpbMC45NSwxLDAuNV0sInNzIjoiU2lsdmVyIGJpcmNoIiwiZyI6WzE5LjMzNiwzNCwxMzcuNSwxLDAuNDQ1LDAuNTU0LDAuMTAyLDAuNjc5LDAuODYyLDAuNTY0LDAuMTYyLDAuMzQsMC4zOTksMC42MDUsMC44MDMsMC4yNTYsNTIuOTM4LDEyLDAuMjQ2LDIuMTgzLDMuNzM2LDAuNDkzLDAuMzU2LDAuMjUsMC42NzMsNCwzLDAuODIsNS41LDAuNTc5LDAuMywwLjk0NywwLjI1OCw1NSw0LDAuNzg3LDAuNDI4LDAuODc2LDEuMTcxLDAuNDgxLDEuNTE1LDEsMC4wNTQsMC4wMDYsMCwwLDAsMC41ODEsMC4zNzNdfQ",
    regions: ["great-britain", "denmark", "netherlands"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.20–0.30 [est.]. Base: live crown 0.6–0.8 open-grown, 0.3–0.5 in a stand [est.].
    crownRatio: [0.1, 0.48],
    baseRatio: [0.2, 0.7],
    // Height (docs/MORPHOLOGY.md): 15–25 m typical, to 30 m (WT).
    heightRange: [15, 30],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 6,
    crownBase: 2.5,
    trunkRadius: 0.3,
    shape: "spherical",
    foliageDepth: 0.3,
    openness: 0.3,
    stems: 1,
    forkShare: 0.55,
    fork: 0.85,
    forkSpread: 0.15,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.12,
    stemRange: [2, 4],
    branchAngle: 40,
    branchAngleSpread: 12,
    bend: -0.35,
    crooked: 0.3,
    leader: 0.48,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    scaffolds: 8,
    boleStubs: 0.7,
    buttress: 0.25,
    limbAngle: [32, 55],
    limbCurve: 12,
    limbCurveBack: -35,
    zigzag: 15,
    leafKind: "small",
    clumpSize: 1.2,
    clumpSpread: 0.35,
    leafColor: "#739440",
    leafVariation: 0.3,
    treeVariation: 0.25,
    throughTint: [0.95, 1.0, 0.5],
    barkColor: "#dcd9cf",
    barkPale: 0.3,
    stiffness: 0.35,
    weep: 0.45,
  },
  // UF/IFAS ST-70 (common alder): 40–50 ft tall, 20–40 ft spread. Conical to oval on a leader that keeps
  // on, by water; dark green, dark bark.
  blackAlder: {
    name: "Black alder",
    latin: "Alnus glutinosa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2sgYWxkZXIiLCJwIjowLCJ0ZiI6MSwibGMiOiIjM2Q2MTJiIiwiYmMiOiIjNDMzZDM4IiwidHQiOlswLjgsMSwwLjQ1XSwic3MiOiJCbGFjayBhbGRlciIsImciOlsxMy4xOSwzMywxMzcuNSwxLDAuNDIsMC42MjMsMC4wODUsMC44NDUsMC4yMjEsMC41ODcsMC4xODQsMC41NzMsMC4zNzQsMC41MDksMC45MzksMC4wOCw4OC4xODYsMTIsMC4yODcsMi4zODcsMy4yMDMsMC41OTEsMC41NDEsMC40MiwwLjQ2LDMsMywwLDcuNSwwLjE1LDAsMC45MzcsMC45NCw3OCw5LDAsMC41MjIsMS4yNDYsMS41NzcsMC41MjYsMS40MjMsMSwwLjA0NSwwLDAsMCwwLDAuNTQ0LDAuNTg2XX0",
    regions: ["denmark", "netherlands", "france"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.15–0.25 [est.]. Base: live crown 0.6–0.8 open-grown, 0.35–0.55 in a stand [est.].
    crownRatio: [0.09, 0.46],
    baseRatio: [0.2, 0.65],
    // Height (docs/MORPHOLOGY.md): usually 15–25 m [est.], to 35 m (TSO).
    heightRange: [15, 35],
    architecture: "broadleaf",
    height: 15,
    crownRadius: 6.5,
    crownBase: 2.8,
    trunkRadius: 0.32,
    shape: "conical",
    crownPeak: 0.2,
    crownRound: 1.7,
    foliageDepth: 0.35,
    openness: 0.36,
    stems: 1,
    forkShare: 0.25,
    fork: 0.72,
    forkSpread: 0.2,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.1,
    stemRange: [2, 4],
    branchAngle: 66,
    branchAngleSpread: 12,
    bend: -0.08,
    crooked: 0.35,
    leader: 0.88,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    boleStubs: 0.6,
    limbAngle: [55, 78],
    limbCurve: 0,
    limbCurveBack: 0,
    zigzag: 8,
    scaffolds: 10,
    buttress: 0.42,
    leafKind: "broad",
    clumpSize: 1.15,
    clumpSpread: 0.3,
    leafColor: "#3d612b",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.8, 1.0, 0.45],
    barkColor: "#433d38",
    barkPale: 0,
    stiffness: 0.6,
  },
  // UF/IFAS ST-501 (Lombardy poplar): 40–60 ft tall, 10–12 ft spread (taller in Europe's lines of them).
  // A column of short branches that all turn up, from near the ground.
  lombardyPoplar: {
    name: "Lombardy poplar",
    latin: "Populus nigra 'Italica'",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTG9tYmFyZHkgcG9wbGFyIiwicCI6MCwidGYiOjEsImxjIjoiIzZhOGEzZSIsImJjIjoiIzZhNjI1OCIsInR0IjpbMC45LDEsMC40NV0sInNzIjoiTG9tYmFyZHkgcG9wbGFyIiwiZyI6WzIyLDM1LDEzNy41LDEsMC40NCwwLjUyOCwwLjAxNiwwLjgsMC4wOCwwLjU0NSwwLjE2MiwwLjEzNSwwLjM2OCwwLjUxNiwwLjk4LDAuMDQsMTgsNiwwLjEyMywyLjM5MiwzLjA3LDAuNDU2LDAuNzc3LDAuMzUsMC42MjUsMSwzLDAsMTAsMC4xNSwwLjEsMC44MzIsMC44NCwyNSw5LDAsMC41MjcsMC41MDIsMS43ODYsMC41ODYsMS4wNjcsMSwwLDAsMCwwLDAsMC4zOTcsMC40NTFdfQ",
    regions: ["france", "netherlands"],
    // Real crowns (docs/MORPHOLOGY.md): the clone's column, r/H 0.06–0.10; TALLO's species (not split by
    // clone) 0.10–0.21, so up to 0.16 [est.]. Base: branched from low on the stem [est.].
    crownRatio: [0.05, 0.16],
    baseRatio: [0.03, 0.5],
    // Height (docs/MORPHOLOGY.md): about 15 m at 25 years, the largest 30–35 m (TSO; the UK champion 38.5 m).
    heightRange: [15, 35],
    architecture: "broadleaf",
    height: 22,
    crownRadius: 2.5,
    crownBase: 2,
    trunkRadius: 0.4,
    shape: "tendFlame",
    foliageDepth: 0.45,
    openness: 0.25,
    stems: 1,
    branchAngle: 15,
    branchAngleSpread: 6,
    bend: 0.9,
    crooked: 0.15,
    leader: 0.85,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    limbAngle: [10, 25],
    limbCurve: 8,
    zigzag: 5,
    scaffolds: 12,
    buttress: 0.35,
    leafKind: "broad",
    clumpSize: 0.9,
    clumpSpread: 0.25,
    leafColor: "#6a8a3e",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.45],
    barkColor: "#6a6258",
    barkPale: 0.1,
    stiffness: 0.4,
  },
  // UF/IFAS ENH-734 (weeping willow): 30–50 ft tall and as wide. A broad weeping dome, light yellow-green,
  // by lakes: limbs that rise and arch, and from them a curtain of whips hanging nearly to the ground.
  weepingWillow: {
    name: "Weeping willow",
    latin: "Salix × sepulcralis",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VlcGluZyB3aWxsb3ciLCJwIjowLCJ0ZiI6MywibGMiOiIjYWViZjM0IiwiYmMiOiIjNjY1YTRjIiwidHQiOlsxLDEuMDUsMC40Ml0sInNzIjoiV2VlcGluZyB3aWxsb3ciLCJnIjpbMTYuNjg3LDI5LDEzNy41LDIsMC40MzYsMC40ODcsMC4wOTUsMC41ODEsMC43NTksMC41NTYsMC4wOTQsMC42NzMsMC41MjIsMC42OTYsMC42ODgsMC40OTUsNDkuODcyLDE1LDAuMjg3LDIuMDM4LDQuMzc5LDAuNDI4LDAuNDkxLDAuNCwwLjUxOCwxLDMsMC45MjgsMTUsMC45LDAsMC45OCwwLjIwNCw1NS40OTMsMywxLjkzNywwLjY2MiwxLjI1NywwLjk5OCwwLjMxNSwxLjI1OCwxLDAsMC4wNTMsMCwwLDAsMC4yMiwwLjI4MV19",
    regions: ["france", "denmark", "netherlands"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): open-grown r/H 0.45–0.60; crowded by water 0.3 [est.].
    // Base: its curtains hang near the ground [est.].
    crownRatio: [0.3, 0.78],
    baseRatio: [0, 0.4],
    // Height (docs/MORPHOLOGY.md): 15–23 m; the largest 'Chrysocoma' 23 m (TSO).
    heightRange: [15, 23],
    architecture: "broadleaf",
    height: 11,
    crownRadius: 7.5,
    crownBase: 1,
    trunkRadius: 0.5,
    shape: "hemispherical",
    foliageDepth: 0.42,
    openness: 0.28,
    stems: 1,
    forkShare: 0.4,
    fork: 0.7,
    forkSpread: 0.3,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 50,
    branchAngleSpread: 15,
    bend: 0.1,
    crooked: 0.35,
    leader: 0.1,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.88,
    limbAngle: [40, 45],
    limbCurve: 5,
    limbCurveBack: -35,
    zigzag: 5,
    buttress: 0.4,
    leafKind: "narrow",
    clumpSize: 1.48,
    clumpSpread: 0.35,
    leafColor: "#aebf34",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [1.0, 1.05, 0.42],
    barkColor: "#665a4c",
    barkPale: 0,
    stiffness: 0.1,
    weep: 0.85,
  },
  // The Conservation Volunteers' tree library (hawthorn): typically 5–8 m. A small crooked tree, or a hedge
  // left to grow up; dense small leaves, dark.
  hawthorn: {
    name: "Hawthorn",
    latin: "Crataegus monogyna",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSGF3dGhvcm4iLCJwIjowLCJ0ZiI6NywibGMiOiIjNDg2OTJlIiwiYmMiOiIjNTQ0OTQwIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiSGF3dGhvcm4iLCJnIjpbNi40MDgsMjgsMTM3LjUsMiwwLjQ0LDAuMjUzLDAuMTUzLDAuMTU5LDAuNTY4LDAuNTQxLDAuMDkyLDAuNjI4LDAuMzkxLDAuNjk2LDAuNjc0LDAuMzcxLDQ4LjI1LDE4LDAuODM0LDIuMDI5LDQuNDIsMC42MTgsMC4yNTIsMC42NSwwLjU1LDEsMywwLDIyLDAuMTUsMCwwLjgwMywwLjI4Miw1NC42NTYsOSwwLDAuNjYyLDEuNDgsMC44OTQsMC43NTQsMS40NjMsMSwwLjA4MSwwLDAsOSwwLDAuNjk3LDAuODAzXX0",
    regions: ["great-britain", "denmark", "netherlands", "france"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 3–10 m lower quartile (its
    // height); open-grown 0.40–0.60 [est.]. Base: live crown 0.7–0.9 [est.].
    crownRatio: [0.17, 0.62],
    baseRatio: [0.1, 0.3],
    // Height (docs/MORPHOLOGY.md): usually 5–10 m [est.], to about 15 m (WT).
    heightRange: [5, 15],
    architecture: "broadleaf",
    height: 6,
    crownRadius: 3.8,
    crownBase: 1.5,
    trunkRadius: 0.24,
    lean: 9,
    shape: "hemispherical",
    crownPeak: 0.35,
    crownRound: 2.3,
    foliageDepth: 0.45,
    openness: 0.24,
    stems: 1,
    forkShare: 0.72,
    fork: 0.62,
    forkSpread: 0.32,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.18,
    stemRange: [2, 4],
    branchAngle: 58,
    branchAngleSpread: 18,
    bend: -0.05,
    crooked: 0.92,
    leader: 0.1,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    buttress: 0.65,
    limbAngle: [45, 70],
    limbCurve: -10,
    limbCurveBack: 10,
    zigzag: 28,
    leafKind: "small",
    clumpSize: 0.72,
    clumpSpread: 0.35,
    leafColor: "#48692e",
    leafVariation: 0.25,
    treeVariation: 0.25,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#544940",
    barkPale: 0,
    stiffness: 0.7,
  },
  // RHS (Ulex europaeus): 1.5–2.5 m tall and across. A dense spiny heath shrub, dark green spines (the
  // yellow flowers are spring's, left out).
  gorse: {
    name: "Gorse",
    latin: "Ulex europaeus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiR29yc2UiLCJwIjowLCJ0ZiI6NywibGMiOiIjNDE1NzJjIiwiYmMiOiIjNWE0YTNhIiwidHQiOlswLjc1LDAuOTUsMC40NV0sInNzIjoiR29yc2UiLCJnIjpbMS4yLDE4LDEzNy41LDMsMC44MiwwLjEzOSwwLjk2LDAuNjYxLDAuNTgxLDAuNDgsMC4wOCwwLjY0LDAuNjczLDAuNzIsMC42NjEsMC4zLDE4LDE1LDAuNTc0LDIuMjA3LDUuMDAyLDAuNTM1LDAuODgsMC4xLDAuOTIsMSw0LDAsMTAsMC4xNSwwLDAuMzkzLDAuMDgsOTIuODgzLDksMCwwLjY4LDAuNzk3LDAuNzI4LDAuOTUsMS40OSwxMiwwLjk0LDAuMDQsMCwwLDAsMC43NzUsMC43MzFdfQ",
    regions: ["great-britain", "denmark", "netherlands"],
    // Height (docs/MORPHOLOGY.md): usually about 2 m, up to 4 m left uncut (BSBI).
    heightRange: [1.5, 4],
    architecture: "shrub",
    height: 1.6,
    crownRadius: 1.0,
    crownBase: 0.15,
    trunkRadius: 0.03,
    shape: "hemispherical",
    foliageDepth: 1,
    openness: 0.08,
    stems: 12,
    branchAngle: 35,
    branchAngleSpread: 15,
    bend: 0.15,
    crooked: 0.7,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 1,
    crownPeak: 0.05,
    crownRound: 2.2,
    leafKind: "pine",
    clumpSize: 0.3,
    clumpSpread: 0.3,
    leafColor: "#41572c",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.75, 0.95, 0.45],
    barkColor: "#5a4a3a",
    barkPale: 0,
    stiffness: 0.65,
  },
  // NC State Extension (Picea sitchensis): 20–30 ft wide; the Gymnosperm Database for its form (a conical
  // crown of level boughs). A big coastal conifer, blue-green, in Danish plantations and the PNW.
  sitkaSpruce: {
    name: "Sitka spruce",
    latin: "Picea sitchensis",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2l0a2Egc3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzNlNWY1MiIsImJjIjoiIzZiNWY1NyIsInR0IjpbMC43LDAuOSwwLjU1XSwic3MiOiJTaXRrYSBzcHJ1Y2UiLCJnIjpbMjkuMzAzLDM2LDEzNy41LDUsMC4xNTYsMC41NjIsMCwwLjk4LDAuMDgsMC41MjYsMC4xNTEsMC4wMiwwLjA3NywwLjM2LDAuOTgsMC45NCw4NS4xNDksOCwwLjEyMywyLjM0MSwzLjg4MSwwLjQ4NSwwLjc4NSwwLjYsMC43NywxLDQsMC40NSwyOCwwLjE1LDAsMC45MDgsMC45MjIsMTE2LDIsMC41MiwwLjUsMC4zNjEsMS44OTMsMC45MDMsMS4zNDgsMSwwLDAuMDc1LDAsMCwwLDAuNjM3LDAuNjM5XX0",
    regions: ["denmark", "pacific-northwest"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's only 10 records (14–33 m tall),
    // their quartiles 0.13–0.21; open-grown 0.15–0.22 [est.]. Base: long trunks with no lower limbs in the
    // forest (FEIS), live crown 0.30–0.50 in plantations, 0.85–1.0 open-grown [est.].
    crownRatio: [0.13, 0.22],
    baseRatio: [0, 0.7],
    // Height (docs/MORPHOLOGY.md): British plantations 25–40 m at harvest [est.]; in Europe rarely over 50 m
    // (EUAT), in its own range to 80 m (GDB).
    heightRange: [25, 80],
    architecture: "conifer",
    height: 28,
    crownRadius: 4.5,
    crownBase: 2.0,
    trunkRadius: 0.5,
    shape: "conical",
    foliageDepth: 0.5,
    openness: 0.2,
    stems: 1,
    branchAngle: 80,
    branchAngleSpread: 8,
    bend: -0.2,
    crooked: 0.15,
    leader: 1,
    whorl: 5,
    whorlsPerMetre: 1.2,
    branchiness: 0.95,
    limbAngle: [75, 100],
    limbCurve: -10,
    limbCurveBack: 20,
    sprayHang: 0.45,
    buttress: 0.6,
    leafKind: "needle",
    clumpSize: 1.1,
    clumpSpread: 0.25,
    leafColor: "#3e5f52",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.55],
    barkColor: "#6b5f57",
    barkPale: 0,
    stiffness: 0.85,
  },
  // UF/IFAS ENH-627 (Pinus nigra): 40–60 ft in the landscape; Virginia Tech Extension: about 30 ft spread.
  // Dark and dense, the pine of the Dutch dunes and Danish coasts, broad-crowned when old; grey-brown plated
  // bark, pinker up the trunk.
  corsicanPine: {
    name: "Corsican pine",
    latin: "Pinus nigra",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ29yc2ljYW4gcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiMzNTRkMzIiLCJiYyI6IiM2ZTY1NWQiLCJ0dCI6WzAuNywwLjksMC41XSwic3MiOiJDb3JzaWNhbiBwaW5lIiwiZyI6WzIwLjE2LDM0LDEzNy41LDQsMC4xMDgsMC41MDIsMCwwLjcxLDAuMzQ1LDAuNjAyLDAuMTUxLDAuMDcsMC4xMiwwLjM2LDAuOTQ3LDAuNzgsNzEuMDg3LDE1LDAuMDgyLDIuMjkyLDUuMiwwLjc2NSwwLjU4NSwwLjMsMC40NTUsMSw0LDAsMTIsMC4xNSwwLjI1LDAuOTgsMC43NCw5MCw5LDAsMC41MzYsMC40NTQsMS40NywwLjkyMiwxLjQ2NCwxLDAsMC4zNDcsMCwwLDAsMC44MTQsMC43ODldfQ",
    regions: ["netherlands", "denmark", "france", "great-britain"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m quartiles, wider than
    // the open-grown 0.15–0.22 [est.]. Base: live crown 0.6–0.8 open-grown, 0.25–0.40 in plantations
    // [est.].
    crownRatio: [0.16, 0.26],
    baseRatio: [0.2, 0.75],
    // Height (docs/MORPHOLOGY.md): UK plantations 25–35 m [est.]; commonly 30 m, exceptionally 40 m (EUAT); to
    // 50 m (GDB).
    heightRange: [25, 50],
    architecture: "conifer",
    height: 18,
    crownRadius: 4.5,
    crownBase: 5.5,
    trunkRadius: 0.35,
    shape: "conical",
    crownPeak: 0.4,
    foliageDepth: 0.65,
    openness: 0.4,
    stems: 1,
    branchAngle: 70,
    branchAngleSpread: 15,
    bend: 0.25,
    crooked: 0.1,
    leader: 0.8,
    whorl: 4,
    whorlsPerMetre: 1.0,
    branchiness: 0.95,
    buttress: 0.3,
    limbAngle: [55, 90],
    limbCurve: 0,
    limbCurveBack: 15,
    sprayHang: 0,
    crownRound: 2.4,
    leafKind: "pine",
    clumpSize: 1.6,
    clumpSpread: 0.35,
    leafColor: "#354d32",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.5],
    barkColor: "#6e655d",
    barkPale: 0.25,
    stiffness: 0.85,
  },
  // UF/IFAS (Pseudotsuga menziesii): 40–60 ft tall, 15–25 ft spread in a landscape; taller on the PNW's
  // courses, so 30 m here. A tall conifer, somewhat open, its boughs drooping and their tips turned up.
  douglasFir: {
    name: "Douglas fir",
    latin: "Pseudotsuga menziesii",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRG91Z2xhcyBmaXIiLCJwIjozLCJ0ZiI6NSwibGMiOiIjNDE1ZTM4IiwiYmMiOiIjNWU0NjM2IiwidHQiOlswLjcsMC45LDAuNV0sInNzIjoiRG91Z2xhcyBmaXIiLCJnIjpbMzMuNiwzNiwxMzcuNSw1LDAuMTA4LDAuNTYsMC4wMSwwLjkzMiwwLjI2NSwwLjYyMSwwLjE5NSwwLjAyNCwwLjEyLDAuMzYsMC45NDYsMC4wOTEsOTguNzUzLDEwLDAuMjQ2LDIuMDgxLDMuNzg4LDAuNTg0LDAuODc2LDAuNDUsMC42OTcsMSw0LDAuNDUsMjUsMC4xNSwwLDAuNzIsMC44ODMsMTE2LDIsMC41MiwwLjUxOCwwLjQyOSwxLjYyNywwLjU4MSwxLjQ4NCwxLDAsMC4wNzQsMCwwLDAsMC42NTUsMC42MjRdfQ",
    regions: ["pacific-northwest", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.15–0.22 [est.]. Base: branches near the ground when young and open-grown (FEIS), live
    // crown 0.30–0.50 in managed stands [est.].
    crownRatio: [0.08, 0.22],
    baseRatio: [0, 0.7],
    // Height (docs/MORPHOLOGY.md): plantations in Europe 35–55 m [est.]; old growth commonly 76 m (FEIS),
    // exceptionally over 100 m (EUAT).
    heightRange: [35, 100],
    architecture: "conifer",
    height: 30,
    crownRadius: 5,
    crownBase: 3,
    trunkRadius: 0.55,
    shape: "conical",
    foliageDepth: 0.45,
    openness: 0.45,
    stems: 1,
    branchAngle: 75,
    branchAngleSpread: 10,
    bend: -0.3,
    crooked: 0.3,
    leader: 0.9,
    whorl: 5,
    whorlsPerMetre: 1.0,
    branchiness: 0.75,
    buttress: 0.45,
    limbAngle: [65, 115],
    limbCurve: -24,
    limbCurveBack: 48,
    sprayHang: 0.45,
    leafKind: "needle",
    clumpSize: 1.3,
    clumpSpread: 0.3,
    leafColor: "#415e38",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.5],
    barkColor: "#5e4636",
    barkPale: 0,
    stiffness: 0.85,
  },
  // UF/IFAS ST-631 (Thuja plicata): 50–70 ft tall, 30–40 ft spread. A PNW conifer with drooping boughs and
  // hanging sprays of scale leaves, reddish fibrous bark. Its buttressed foot is not grown (the trunk tapers
  // by the pipe model alone).
  westernRedCedar: {
    name: "Western red cedar",
    latin: "Thuja plicata",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VzdGVybiByZWQgY2VkYXIiLCJwIjozLCJ0ZiI6NiwibGMiOiIjM2Y1ZTM2IiwiYmMiOiIjODI1ODQyIiwidHQiOlswLjc1LDAuOTUsMC40NV0sInNzIjoiV2VzdGVybiByZWQgY2VkYXIiLCJnIjpbMjIuNCwzNCwxMzcuNSwzLDAuNDkyLDAuNDk1LDAuMDIxLDAuNzM1LDAuMzE0LDAuNTA3LDAuMTUxLDAuMDUzLDAuMTIsMC4zNiwwLjkyOSwwLjcwOCw5OC4xODQsMTYsMC4xNjQsMS45NjIsMi42MjYsMC42NTIsMC41MzEsMC44LDAuODI0LDEsNCwwLjYyLDI4LDAuMjksMC4xLDAuOTAxLDAuOTQsMTE2LDIsMC42MjIsMC41MjcsMC40MjcsMS41MywwLjg0MywxLjYsMSwwLDAuMDg0LDAsMCwwLDAuNjg1LDAuNjQ1XX0",
    regions: ["pacific-northwest"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's lower quartile over 25 m and
    // upper quartile at 3–10 m (no 10–18 m band). Base: live crown 0.85–1.0 open-grown, 0.4–0.6 in a stand
    // [est.].
    crownRatio: [0.1, 0.27],
    baseRatio: [0, 0.6],
    // Height (docs/MORPHOLOGY.md): ornamental and UK trees 20–35 m [est.]; 50(–70) m (GDB).
    heightRange: [20, 70],
    architecture: "conifer",
    height: 20,
    crownRadius: 4.5,
    crownBase: 1,
    trunkRadius: 0.5,
    shape: "conical",
    foliageDepth: 0.5,
    openness: 0.15,
    stems: 1,
    branchAngle: 80,
    branchAngleSpread: 16,
    bend: -0.55,
    crooked: 0.2,
    leader: 0.85,
    whorl: 3,
    whorlsPerMetre: 2.6,
    branchiness: 0.95,
    limbAngle: [65, 120],
    limbCurve: -40,
    limbCurveBack: 60,
    sprayHang: 0.62,
    buttress: 0.8,
    leafKind: "small",
    clumpSize: 1.1,
    clumpSpread: 0.3,
    leafColor: "#3f5e36",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.75, 0.95, 0.45],
    barkColor: "#825842",
    barkPale: 0.1,
    stiffness: 0.75,
  },
  // UF/IFAS ENH-383 (Hesperocyparis macrocarpa): 40–70 ft tall, 30–40 ft spread. On the coast, wind-shaped:
  // a few great limbs holding a broad flat-topped mass of dark scale leaves.
  // Set against the owner's reference pictures: a headland tree, low, wide and flat-topped, 24 m across on 12 m
  // (r/H 1.0, the top of MORPHOLOGY.md's 0.50–1.00; GDB: "often wider than tall"), widest high and flat
  // across its top (crownRound 5); a short massive trunk (1.5 m through) forking low into a few heavy limbs
  // that run out at 55–85 degrees, bare under the canopy (canopyLift 0.8), its foliage in thin pads on them
  // (pads 1) with sky between (open 0.45). Fitted narrow (a sheltered tree inland), it is neither lifted nor
  // so thinly padded (grow.ts).
  montereyCypress: {
    name: "Monterey cypress",
    latin: "Hesperocyparis macrocarpa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTW9udGVyZXkgY3lwcmVzcyIsInAiOjAsInRmIjo2LCJsYyI6IiMyZDQ3MjkiLCJiYyI6IiM2NTVjNTIiLCJ0dCI6WzAuNywwLjksMC40NV0sInNzIjoiTW9udGVyZXkgY3lwcmVzcyIsImciOlsxNy4wMywyOSwxMzcuNSwyLDAuNDIsMC40NDYsMCwwLjQxLDAuNzgyLDAuNjIxLDAuMTA0LDAuNDgyLDAuNjQsMC43MiwwLjY2MSwwLjk0LDUyLjYyMiwxMiwwLjU3NCwyLjA2NSwzLjkyNywwLjU0MywwLjU2MiwwLjM4LDAuMzgsMSwzLDAsMjYsMC4xNSwwLjEsMC42MzYsMC4yOTEsOTguNTc0LDksMCwwLjkyLDEuMjk2LDAuNzM1LDAuNTA1LDEuNTY0LDEsMCwwLjk1LDAuOCwwLDAsMC44NiwwLjg2XX0",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): GDB: broad-spreading, wider than tall on
    // headlands, more upright where sheltered; 0.50–1.00 exposed, 0.25 sheltered [est.]. Base: GDB's few
    // major limbs near the trunk's foot, live crown 0.6–1.0 [est.].
    crownRatio: [0.25, 1],
    baseRatio: [0, 0.4],
    // Height (docs/MORPHOLOGY.md): no low end is given (its specimen's); typical maximum 25 m, planted trees to
    // 31 m in the US and 48 m in San Francisco (GDB).
    heightRange: [12, 48],
    architecture: "broadleaf",
    height: 12,
    crownRadius: 12,
    crownBase: 3.5,
    trunkRadius: 0.75,
    shape: "inverseConical",
    crownPeak: 0.7,
    crownRound: 5,
    lobes: 0.6,
    foliageDepth: 0.2,
    openness: 0.45,
    stems: 1,
    forkShare: 1,
    fork: 0.6,
    forkSpread: 0.3,
    forkStems: 3,
    forkStemsMost: 3,
    branchAngle: 45,
    branchAngleSpread: 12,
    bend: 0.15,
    crooked: 0.7,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    scaffolds: 4,
    limbAngle: [55, 85],
    limbCurve: -20,
    limbCurveBack: 10,
    zigzag: 5,
    pads: 1,
    canopyLift: 0.8,
    leafKind: "small",
    clumpSize: 1.5,
    clumpSpread: 0.35,
    leafColor: "#2d4729",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.7, 0.9, 0.45],
    barkColor: "#655c52",
    barkPale: 0.1,
    stiffness: 0.85,
  },

  // Britannica (Monterey pine): commonly 12–18 m within 25 years of planting; State Herbarium of South
  // Australia's Plant Selector: 8–10 m spread. An irregular rounded crown going flat, long grass-green
  // needles, dark furrowed bark.
  montereyPine: {
    name: "Monterey pine",
    latin: "Pinus radiata",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTW9udGVyZXkgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiMzNTU4MjYiLCJiYyI6IiMzZTM3MzIiLCJ0dCI6WzAuNzUsMC45NSwwLjQ1XSwic3MiOiJNb250ZXJleSBwaW5lIiwiZyI6WzIyLjc2NiwzNCwxMzcuNSw0LDAuMjIsMC42MzYsMC4wMjksMC40NjIsMC43NTEsMC42ODUsMC4yMjIsMC42ODMsMC41MjQsMC42OTEsMC42ODEsMC40MjEsNTYsMTgsMC41NTgsMS45NDEsNS4yLDAuODQ3LDAuMzI5LDAuNSwwLjU5LDEsNCwwLDEyLDAuMTUsMC4xLDAuOCwwLjQzLDkxLjA2OCw5LDAsMC45MiwwLjc5NiwxLjI2NSwwLjg0LDEuNDcyLDEsMCwwLjUwMywwLDAsMCwwLjg2LDAuODZdfQ",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.30–0.45 [est.]. Base: GDB's stands' crowns 10–20 % of height, open-grown live crown
    // 0.6–0.9 [est.].
    crownRatio: [0.12, 0.68],
    baseRatio: [0.1, 0.9],
    // Height (docs/MORPHOLOGY.md): 15–30 m typical (GDB), 15–35 m (FEIS); occasionally 64 m (GDB).
    heightRange: [15, 64],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 11.8,
    crownBase: 3.6,
    trunkRadius: 0.68,
    shape: "hemispherical",
    crownPeak: 0.38,
    crownRound: 2.8,
    lobes: 0.55,
    foliageDepth: 0.42,
    openness: 0.42,
    stems: 1,
    branchAngle: 68,
    branchAngleSpread: 18,
    bend: -0.08,
    crooked: 0.68,
    leader: 0.12,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    buttress: 0.5,
    limbAngle: [52, 88],
    limbCurve: 0,
    limbCurveBack: 20,
    zigzag: 10,
    pads: 0.55,
    // (Its foliage in distinct rounded clumps at its branches' ends, sky between them, some branches bare: `clusters`.)
    clusters: 0.75,
    leafKind: "pine",
    clumpSize: 1.85,
    clumpSpread: 0.4,
    leafColor: "#355826",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.75, 0.95, 0.45],
    barkColor: "#3e3732",
    barkPale: 0.1,
    stiffness: 0.8,
  },
  // California Native Plant Society, San Diego (Pinus torreyana): 40–70 ft tall, 35 ft spread, an open
  // picturesque form. Few crooked limbs, long grey-green needles in tufts, so grown as a broadleaf, with
  // needles. Coastal ones lean, wind-sculpted on the bluffs (MORPHOLOGY.md 19, the owner's reference): each
  // grown leaning 16 degrees its own way, its crown back over its foot (`lean`); its limbs less looped
  // and its brushes smaller and more of them (0.9 m clumps, branchier), so its crown is layered tufts on crooked
  // limbs and not a broad leaf's lobes. Set
  // against the owner's reference pictures (lab/references): a crown wider than it is tall (r/H 0.67, the top
  // of docs/MORPHOLOGY.md's 0.40–0.70), from low limbs that run out level and turn up at their ends, open,
  // the sky between its brushes, which are grey-green.
  torreyPine: {
    name: "Torrey pine",
    latin: "Pinus torreyana",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiVG9ycmV5IHBpbmUiLCJwIjozLCJ0ZiI6NCwibGMiOiIjNzI4MjYyIiwiYmMiOiIjNzY2MDRmIiwidHQiOlswLjg1LDAuOTUsMC41NV0sInNzIjoiVG9ycmV5IHBpbmUiLCJnIjpbMTUuNjM1LDI5LDEzNy41LDQsMC4yMiwwLjQxOCwwLjAwOSwwLjM0NCwwLjgxMSwwLjc1NCwwLjEwNCwwLjYyLDAuNjQsMC43MDgsMC42NTcsMC41OCw3MCwyMCwwLjM2OSwyLjA0Miw1LjIsMC42NDUsMC40NjcsMC4zOCwwLjQ3NiwxLDQsMCwyNSwwLjE1LDAuMiwwLjc5LDAuMzE1LDEwNSw5LDAsMC45MiwwLjg1NiwxLjEyMiwwLjc2NSwxLjE2OCwxLDAsMC42ODEsMCwxNiwwLDAuODYsMC44Nl19",
    regions: ["california"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): open-grown r/H 0.40–0.70 from the species notes; the
    // stand-grown end at 0.25 [est.]. Base: crowns from low on the bluffs to high in a stand [est.].
    crownRatio: [0.25, 0.7],
    baseRatio: [0.1, 0.55],
    // Height (docs/MORPHOLOGY.md): natural trees often 5–12 m [est.]; to 15(–23) m, the tallest cultivated
    // (GDB).
    heightRange: [5, 23],
    architecture: "broadleaf",
    height: 12,
    crownRadius: 8,
    crownBase: 2.5,
    trunkRadius: 0.38,
    shape: "hemispherical",
    crownPeak: 0.25,
    crownRound: 3,
    lobes: 0.5,
    foliageDepth: 0.15,
    openness: 0.8,
    stems: 1,
    branchAngle: 55,
    branchAngleSpread: 20,
    bend: -0.2,
    crooked: 0.45,
    lean: 16,
    leader: 0.05,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    scaffolds: 5,
    limbAngle: [75, 105],
    limbCurve: -10,
    limbCurveBack: 20,
    zigzag: 6,
    pads: 0.85,
    leafKind: "pine",
    clumpSize: 0.9,
    clumpSpread: 0.45,
    leafColor: "#728262",
    leafVariation: 0.25,
    treeVariation: 0.25,
    throughTint: [0.85, 0.95, 0.55],
    barkColor: "#76604f",
    barkPale: 0.2,
    stiffness: 0.75,
  },
  // CSU Stanislaus campus tree map, after Cal Poly's SelecTree (Pinus halepensis): 30–60 ft tall, 20–40 ft
  // wide. The high-crowned pine of Los Angeles' parks and courses: an irregular open crown of crooked
  // boughs, grey-green, grown as a broadleaf with needles; grey bark. It leans in the wild; the grower
  // stands it upright. Its crown's reach and base are a photographed open-grown tree's (test/outlines.json).
  aleppoPine: {
    name: "Aleppo pine",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQWxlcHBvIHBpbmUiLCJwIjozLCJ0ZiI6NCwibGMiOiIjNmQ4MTU5IiwiYmMiOiIjOWU5NjhjIiwidHQiOlswLjgsMC45NSwwLjU1XSwic3MiOiJBbGVwcG8gcGluZSIsImciOlsxNi41NjEsMzMsMTM3LjUsNCwwLjM0LDAuNDU2LDAsMC40NDEsMC42MjgsMC42OTMsMC4xNjIsMC41LDAuNTUyLDAuNjM2LDAuNzg3LDAuNjM0LDQzLjE5MywxOCwwLjY5NywyLjEzOSw1LjIsMC42NDUsMC41NiwwLjI1LDAuMzU4LDEsNCwwLDguNSwwLjE1LDAuMzgsMC44NjIsMC41MTQsNzEuMTYxLDksMCwwLjkyLDAuNjUzLDEuMzk2LDAuNzY1LDEuMjk4LDEsMCwwLjEzMiwwLDE0LDAsMC44NiwwLjg2XX0",
    shootFlushes: "multiple",
    latin: "Pinus halepensis",
    regions: ["california", "france"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; the
    // photographed open-grown one (test/outlines.json), 0.48. Base: live crown 0.4–0.7 (EUAT), the
    // photographed one's base 0.125.
    crownRatio: [0.18, 0.62],
    baseRatio: [0.12, 0.6],
    // Height (docs/MORPHOLOGY.md): 15–25 m (GDB); up to 20 m (EUAT).
    heightRange: [15, 25],
    architecture: "broadleaf",
    height: 15,
    crownRadius: 8.8,
    crownBase: 5.8,
    trunkRadius: 0.42,
    lean: 14,
    shape: "hemispherical",
    crownRound: 2.2,
    lobes: 0.5,
    foliageDepth: 0.2,
    openness: 0.64,
    stems: 1,
    branchAngle: 60,
    branchAngleSpread: 18,
    bend: 0.2,
    crooked: 0.85,
    leader: 0.35,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    buttress: 0.25,
    scaffolds: 7,
    limbAngle: [45, 80],
    limbCurve: 0,
    limbCurveBack: 30,
    zigzag: 10,
    pads: 0.78,
    leafKind: "pine",
    clumpSize: 1.68,
    clumpSpread: 0.4,
    leafColor: "#6d8159",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.8, 0.95, 0.55],
    barkColor: "#9e968c",
    barkPale: 0.38,
    stiffness: 0.75,
  },
  // UF/IFAS ST-472 (Pinus pinea): 35–60 ft tall, 35–45 ft spread. The umbrella pine: a stem that forks a
  // third of the way up into a few crooked limbs rising in V-forks and spreading under a flat wide crown of
  // dense cushions, some three times as wide as deep, its underside flat and bare; so grown as a broadleaf,
  // with needles; orange-brown plated bark. Its reach as old trees photographed open-grown have it
  // (test/outlines.json, and the owner's references: wider than UF's landscape trees). As the references and
  // the owner's photographs: a thick short stem forking into three thick sinuous limbs, a shallow smooth
  // canopy of many smaller cushions.
  stonePine: {
    name: "Stone pine",
    latin: "Pinus pinea",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3RvbmUgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiM0MjYzMmIiLCJiYyI6IiM3ZTUyMzgiLCJ0dCI6WzAuOCwwLjk1LDAuNV0sInNzIjoiU3RvbmUgcGluZSIsImciOlsxNy4xOTMsMzMsMTM3LjUsNCwwLjIyLDAuNDYxLDAsMC4zMiwwLjgyLDAuNTQ1LDAuMTg0LDAuNjQsMC41NiwwLjcyLDAuNjQ3LDAuNDkzLDMwLDEwLDAuNDEsMi4wNiw1LjIsMC42NzIsMC40MzgsMC40NSwwLjMwNCwxLDQsMCwxNCwwLjE1LDAuMywwLjgxMywwLjUyMyw0MCw5LDAsMC42OCwxLjA3NSwwLjkzNSwwLjc3NiwxLjQ3MywxLDAsMC45NSwwLjYsMCwwLDAuODEsMC43OTddfQ",
    regions: ["california", "france"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; the
    // photographed open-grown one (test/outlines.json), 0.74. Base: no low branches (EUAT), live crown
    // 0.25–0.45 when mature [est.], the photographed one's base 0.25.
    crownRatio: [0.22, 0.82],
    baseRatio: [0.25, 0.75],
    // Height (docs/MORPHOLOGY.md): 12–25(–35) m (GDB); up to 25–30 m (EUAT).
    heightRange: [12, 35],
    architecture: "broadleaf",
    height: 15,
    crownRadius: 11.5,
    crownBase: 8,
    trunkRadius: 0.7,
    buttress: 0.45,
    shape: "hemispherical",
    crownPeak: 0.45,
    crownRound: 4,
    foliageDepth: 0.2,
    openness: 0.25,
    stems: 1,
    branchAngle: 45,
    branchAngleSpread: 10,
    bend: 0.05,
    crooked: 0.5,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    scaffolds: 5,
    limbAngle: [25, 40],
    limbCurve: -30,
    limbCurveBack: -10,
    zigzag: 5,
    canopyLift: 0.6,
    fork: 0.66,
    forkSpread: 0.08,
    forkStems: 3,
    forkStemsMost: 3,
    forkSplits: 2,
    leafKind: "pine",
    clumpSize: 2.2,
    clumpSpread: 0.35,
    leafColor: "#42632b",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.8, 0.95, 0.5],
    barkColor: "#7e5238",
    barkPale: 0.3,
    stiffness: 0.8,
  },
  // UF/IFAS, Gilman and Watson's fact sheet (Phoenix canariensis): 40–60 ft tall, 20–40 ft spread, a trunk
  // to 3 ft across. California's grand avenue palm: a thick trunk patterned with old leaf bases, a big round
  // head of arching pinnate fronds 3–6 m long (UF: 130–150 on a healthy palm; a course's are cut back), the
  // old ones hanging. On courses mostly pineapple cut (MORPHOLOGY.md). As the owner's reference pictures
  // have a course's: 12 m, its head 12 m across (the top of 8–12 m) and deep, its fronds down to 3.5 m, a
  // trunk over a metre through; its fronds arching over in a fountain (bend -0.8; "the rachis arches along its
  // whole length; tips droop"), their leaflets reaching 0.55 m either side (20–70 cm, in a V).
  canaryDatePalm: {
    name: "Canary date palm",
    latin: "Phoenix canariensis",
    regions: ["california"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): r/H 0.30–0.60, falling with age as the trunk grows;
    // tall old palms to 0.2 [est.]. Base: the head's lowest fronds, half to most of the height [est.].
    crownRatio: [0.2, 0.6],
    baseRatio: [0.2, 0.85],
    // Height (docs/MORPHOLOGY.md): UF/IFAS 40–60 ft (12–18 m); old planted palms 15–20 m [est.]; 6 m in the
    // Santa Monica range, potentially 15 m or more (SMM).
    heightRange: [12, 20],
    architecture: "palm",
    height: 12,
    crownRadius: 6,
    crownBase: 3.5,
    trunkRadius: 0.55,
    shape: "spherical",
    foliageDepth: 0.5,
    openness: 0.3,
    stems: 1,
    branchAngle: 60,
    branchAngleSpread: 20,
    bend: -0.8,
    crooked: 0.2,
    leader: 1,
    whorl: 80,
    whorlsPerMetre: 0,
    branchiness: 1,
    buttress: 0.15,
    leafKind: "frond",
    clumpSize: 0.8,
    clumpSpread: 0.2,
    leafColor: "#556f2f",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#8a7b66",
    barkPale: 0,
    stiffness: 0.55,
    palmLeaf: "feather",
    pruning: "pineapple",
    deadColor: "#9c8664",
    skirt: 0.35,
    frondWidth: 0.7,
  },
  // UF/IFAS, Gilman and Watson's fact sheet (Washingtonia robusta): 80–100 ft tall, 10–15 ft spread, a trunk
  // about 1 ft across. The tall thin palm of Los Angeles' streets and courses: a pole flared at its foot with a
  // small tight head of 30 or so fan leaves on long stalks; skinned on courses, a straw skirt in the wild.
  // As the owner's reference pictures have a course's: 18 m (SMM: under 16 m in the range, to 25 m), its head
  // 6 m across and 6 m deep (blades 0.9–1.5 m across on stalks of 1.2–1.8 m, UF), its leaves held out round a
  // collar of boots down the top 2 m of its stem (palm.ts), a trunk half a metre through.
  mexicanFanPalm: {
    name: "Mexican fan palm",
    latin: "Washingtonia robusta",
    regions: ["california"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): r/H 0.05–0.12; young palms wider, to 0.2 [est.]. Base:
    // a small head at the top of a tall trunk [est.].
    crownRatio: [0.05, 0.2],
    baseRatio: [0.4, 0.92],
    // Height (docs/MORPHOLOGY.md): under 16 m in the Santa Monica range, old cultivated palms over 30 m (SMM);
    // UF/IFAS 80–100 ft (24–30 m).
    heightRange: [16, 30],
    architecture: "palm",
    height: 18,
    crownRadius: 3,
    crownBase: 12,
    trunkRadius: 0.26,
    shape: "spherical",
    foliageDepth: 0.5,
    openness: 0.25,
    stems: 1,
    branchAngle: 50,
    branchAngleSpread: 20,
    bend: 0,
    crooked: 0.35,
    leader: 1,
    whorl: 38,
    whorlsPerMetre: 0,
    branchiness: 1,
    buttress: 0.6,
    leafKind: "frond",
    clumpSize: 1,
    clumpSpread: 0.2,
    leafColor: "#466229",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.9, 1.0, 0.45],
    barkColor: "#857866",
    barkPale: 0.1,
    stiffness: 0.35,
    palmLeaf: "fan",
    pruning: "skinned",
    deadColor: "#a88f68",
    skirt: 0.55,
  },
  // University of Redlands tree species accounts (Quercus agrifolia): 25–80 ft tall in cultivation; UC Davis
  // Arboretum: 20–50 ft tall and wide. A broad spreading evergreen oak, low on crooked limbs, small dark
  // holly-like leaves.
  // Set against the owner's reference pictures: a broad low dome (spread "often greater than height", VT),
  // its limbs reclining at its rim (FEIS), dark glossy green (#2F4A2A at 50–150 m); its bark the grey of its
  // broad ridges (VT: mature ridges #7E7A73), not near black. 22 m across on 12 m (r/H 0.92: spread 10–30 m);
  // a massive short trunk, dividing at 2 m and more (FEIS: 1.2–2.4 m) into its heavy limbs, or forked near the
  // ground into two or three leaning trunks, seen under its raised rim and through its crown (open 0.5, its
  // leaves a shell, canopyLift 0.5).
  coastLiveOak: {
    name: "Coast live oak",
    latin: "Quercus agrifolia",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ29hc3QgbGl2ZSBvYWsiLCJwIjowLCJ0ZiI6MCwibGMiOiIjMzY1MDJjIiwiYmMiOiIjNzY3MjZiIiwidHQiOlswLjgsMC45NSwwLjQ1XSwic3MiOiJDb2FzdCBsaXZlIG9hayIsImciOlsxMC41NjYsMjksMTM3LjUsMiwwLjMyOCwwLjQzMiwwLjA1MSwwLjMzMSwwLjU5MiwwLjY0LDAuMDk4LDAuNjEzLDAuNDQzLDAuNzIsMC42NCwwLjY1Niw2NC4xOTYsMTgsMC42OTcsMi4yMzUsMy40NDMsMC42NDgsMC40ODMsMC4zOCwwLjEzNywxLDMsMCw1LDAuMTUsMC4xNSwwLjczNiwwLjA5LDk1LjQ5OCw5LDAsMC43NTgsMS41LDAuOTc5LDAuODU4LDEuMTYxLDEsMC4wMjcsMC40MzksMC41LDAsMCwwLjc0LDAuNzUyXX0",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): VT: spread often more than height
    // (0.50–0.80 open-grown); in dense stands irregular crowns (FEIS), 0.25 [est.]. Base: open-grown trunks
    // 1.2–2.4 m and foliage to the ground, branchless to about 6 m in dense stands (FEIS).
    crownRatio: [0.25, 0.8],
    baseRatio: [0, 0.5],
    // Height (docs/MORPHOLOGY.md): 6–25 m (FEIS); up to 30 m (VT).
    heightRange: [6, 30],
    architecture: "broadleaf",
    height: 12,
    crownRadius: 11,
    crownBase: 2,
    trunkRadius: 0.65,
    shape: "hemispherical",
    lobes: 0.3,
    foliageDepth: 0.35,
    openness: 0.5,
    stems: 1,
    forkShare: 0.45,
    fork: 0.72,
    forkSpread: 0.2,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.06,
    stemRange: [2, 3],
    branchAngle: 70,
    branchAngleSpread: 18,
    bend: -0.2,
    crooked: 0.85,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    limbAngle: [65, 100],
    limbCurve: -10,
    limbCurveBack: 25,
    zigzag: 15,
    scaffolds: 6,
    leafKind: "small",
    clumpSize: 1.9,
    clumpSpread: 0.35,
    leafColor: "#36502c",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.8, 0.95, 0.45],
    barkColor: "#76726b",
    barkPale: 0.15,
    stiffness: 0.8,
    crownRound: 2.2,
    canopyLift: 0.5,
  },
  // California Native Plant Society, San Diego (Platanus racemosa): 40+ ft tall, 30 ft spread, often several
  // trunks; Virginia Tech Dendrology: 40–100 ft. Crooked and open, pale mottled bark; Riviera has many.
  // Set against the owner's reference pictures and docs/MORPHOLOGY.md: open, rounded and irregular (VT), 20 m
  // across on 15 m (spread 10–25 m), its bone-white limbs showing between patchy light grey-green masses
  // (#7A8A5A at 50–150 m): few branches, their leaves in smaller bunches apart. Its trunk leans 20 degrees at
  // its foot ("often leaning", MORPHOLOGY.md) and turns up into its crown, forking at 2.4 m when it forks.
  californiaSycamore: {
    name: "California sycamore",
    latin: "Platanus racemosa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ2FsaWZvcm5pYSBzeWNhbW9yZSIsInAiOjAsInRmIjoyLCJsYyI6IiM2ZDg0NDgiLCJiYyI6IiNjZmM3YjQiLCJ0dCI6WzAuOSwxLDAuNV0sInNzIjoiQ2FsaWZvcm5pYSBzeWNhbW9yZSIsImciOlsxOC40NDgsMzMsMTM3LjUsMSwwLjM0LDAuNDc4LDAuMTI4LDAuNDEsMC44MiwwLjcxNiwwLjI3MiwwLjcyLDAuNjA4LDAuNzIsMC42NDcsMC40ODksNDcuNSwyMCwwLjY2OCwyLjA2LDQuNiwwLjU5MSwwLjQ5OCwwLjM1LDAuMjMxLDEsMywwLDIwLDAuMTUsMC42NSwwLjc4LDAuMjQ2LDkwLDksMCwwLjgzNiwxLjM1NSwwLjgsMC43NDMsMS4xODIsMSwwLjA2OCwwLjA2NiwwLjIsMjAsMS4xLDAuNjYzLDAuNjM0XX0",
    regions: ["california"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): open-grown r/H 0.30–0.50; stand-grown end 0.2 [est.].
    // Base: forked low or leaning by creeks, higher in a riparian stand [est.].
    crownRatio: [0.2, 0.82],
    baseRatio: [0.1, 0.5],
    // Height (docs/MORPHOLOGY.md): 12–30 m (VT, 40–100 ft); to about 40 m (TSO).
    heightRange: [12, 40],
    architecture: "broadleaf",
    height: 15,
    crownRadius: 11.4,
    crownBase: 3.0,
    trunkRadius: 0.56,
    shape: "hemispherical",
    lobes: 0.3,
    foliageDepth: 0.25,
    openness: 0.7,
    lean: 20,
    stems: 1,
    forkShare: 0.6,
    fork: 0.76,
    forkSpread: 0.24,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.15,
    stemRange: [2, 3],
    branchAngle: 55,
    branchAngleSpread: 20,
    bend: 0.05,
    crooked: 0.6,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.4,
    scaffolds: 6,
    buttress: 0.35,
    canopyLift: 0.2,
    limbAngle: [45, 90],
    limbCurve: -10,
    limbCurveBack: 18,
    zigzag: 25,
    zigzagRun: 1.1,
    pads: 0.3,
    leafKind: "broad",
    clumpSize: 1.32,
    clumpSpread: 0.4,
    leafColor: "#6d8448",
    leafVariation: 0.3,
    treeVariation: 0.25,
    throughTint: [0.9, 1.0, 0.5],
    barkColor: "#cfc7b4",
    barkPale: 0.65,
    stiffness: 0.65,
    crownPeak: 0.35,
  },
  // Cornell Woody Plants Database (Acer saccharum): 60–75 ft tall; UF/IFAS ENH-210: 35–50 ft spread. A dense
  // oval crown, its leaves on its outside.
  sugarMaple: {
    name: "Sugar maple",
    latin: "Acer saccharum",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3VnYXIgbWFwbGUiLCJwIjoxLCJ0ZiI6MiwibGMiOiIjNTU3YTM1IiwiYmMiOiIjNmE2MjU4IiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiU3VnYXIgbWFwbGUiLCJnIjpbMzQuMTkxLDM0LDkwLDIsMC40NSwwLjUyNywwLjAzMiwwLjM3OSwwLjgyMSwwLjUwMywwLjE1MSwwLjQzNywwLjQyNywwLjYzNiwwLjc3MywwLjI4NiwyNS4xMjQsMTIsMC4xOCwyLjI4MywzLjk3LDAuNiwwLjIwMSwwLjYsMC43MjIsMSwzLDAsMTIsMC4xNSwwLDAuNzMsMC4yODYsNTMuMDY2LDksMCwwLjYxNywwLjU3NywxLjQzNSwwLjYwMSwxLjQ4LDEsMCwwLDAsMCwwLDAuNTQ5LDAuNjI1XX0",
    regions: ["ontario"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile; Silvics'
    // champion 20.1 m across on 23.8 m (0.42), open-grown 0.30–0.45. Base: two-thirds clear bole in the
    // forest (NRCAN), live crown 0.75–0.90 open-grown [est.].
    crownRatio: [0.13, 0.45],
    baseRatio: [0.1, 0.7],
    // Height (docs/MORPHOLOGY.md): 27–37 m, exceptionally 40 m (FEIS); up to 35 m (NRCAN).
    heightRange: [27, 40],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 7.4,
    crownBase: 3.2,
    trunkRadius: 0.52,
    shape: "spherical",
    crownPeak: 0.36,
    crownRound: 1.85,
    foliageDepth: 0.4,
    openness: 0.14,
    stems: 1,
    forkShare: 0.45,
    fork: 0.95,
    forkSpread: 0.18,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 40,
    branchAngleSpread: 12,
    bend: 0.1,
    crooked: 0.22,
    leader: 0.35,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.95,
    buttress: 0.6,
    scaffolds: 8,
    limbAngle: [22, 48],
    limbCurve: 6,
    limbCurveBack: -8,
    phyllotaxis: "opposite",
    zigzag: 0,
    leafKind: "broad",
    clumpSize: 2.0,
    clumpSpread: 0.3,
    leafColor: "#557a35",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#6a6258",
    barkPale: 0,
    stiffness: 0.75,
  },
  // UF/IFAS ST-560 (northern red oak): 60–70 ft tall, 40–60 ft spread open-grown. Rounded, on a few big
  // limbs; grey bark with paler stripes.
  redOak: {
    name: "Red oak",
    latin: "Quercus rubra",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUmVkIG9hayIsInAiOjAsInRmIjoyLCJsYyI6IiM1Njc4M2EiLCJiYyI6IiM2YzY2NWQiLCJ0dCI6WzAuODUsMSwwLjQ1XSwic3MiOiJSZWQgb2FrIiwiZyI6WzIxLjgxNywzNCwxMzcuNSwxLDAuNDMsMC41MjMsMC4wMjMsMC40NzIsMC41MTcsMC41MzQsMC4xNzMsMC40NiwwLjM4OSwwLjYxMiwwLjgsMC4zMDcsNDQuMDUxLDE1LDAuMjMsMi4yMDQsNC40NjUsMC43ODIsMC40NjIsMC41NSwwLjUxMSwzLDMsMCwxNywwLjE1LDAuMSwwLjc1NCwwLjg4NCw4MS4xOSw5LDAsMC41OTksMC45NTQsMS4yOTcsMC43MywxLjU5LDEsMCwwLDAuMSwwLDAsMC41NTUsMC42Ml19",
    regions: ["ontario", "denmark", "netherlands"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.35–0.50 [est.] (Silvics: short boles and spreading crowns in the open). Base: live crown
    // 0.70–0.85 open-grown, 0.35–0.45 in the forest [est.].
    crownRatio: [0.16, 0.5],
    baseRatio: [0.15, 0.65],
    // Height (docs/MORPHOLOGY.md): 20–30 m, up to 49 m on good sites (FEIS).
    heightRange: [20, 49],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 8.8,
    crownBase: 3.4,
    trunkRadius: 0.55,
    shape: "spherical",
    crownPeak: 0.4,
    foliageDepth: 0.32,
    openness: 0.22,
    stems: 1,
    branchAngle: 50,
    branchAngleSpread: 15,
    bend: 0.05,
    crooked: 0.28,
    leader: 0.45,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    buttress: 0.55,
    boleStubs: 0.5,
    scaffolds: 8,
    canopyLift: 0.1,
    limbAngle: [32, 68],
    limbCurve: 8,
    limbCurveBack: -10,
    zigzag: 7,
    leafKind: "broad",
    clumpSize: 1.7,
    clumpSpread: 0.3,
    leafColor: "#56783a",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#6c665d",
    barkPale: 0.1,
    stiffness: 0.75,
  },
  // UF/IFAS ST-476 (Pinus strobus): 50–80 ft tall, 25–35 ft spread. Tiers of level boughs far apart, soft
  // blue-green needles, dark grey bark.
  easternWhitePine: {
    name: "Eastern white pine",
    latin: "Pinus strobus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRWFzdGVybiB3aGl0ZSBwaW5lIiwicCI6MywidGYiOjQsImxjIjoiIzQ4Njg1NSIsImJjIjoiIzVhNTU1MCIsInR0IjpbMC43NSwwLjk1LDAuNTVdLCJzcyI6IkVhc3Rlcm4gd2hpdGUgcGluZSIsImciOlsyMy4wMjUsMzUsMTM3LjUsNSwwLjA1LDAuNTg1LDAuMDI3LDAuOTcxLDAuNDYsMC42NDgsMC4xNzMsMC4xNywwLjA5OCwwLjM2LDAuODY1LDAuNjc5LDcxLjU1NCwxMCwwLjI0NiwyLjIyNCw1LjIsMC41NywwLjQ1MiwwLjM1LDAuNTgyLDEsNCwwLDEwLDAuMTUsMCwwLjcyLDAuNzQsMTEwLjMzOCw5LDAsMC41NzIsMC41MTUsMi4wMDIsMC43MDEsMS4zNTgsMSwwLDAsMCwwLDAsMC44MTksMC43OF19",
    regions: ["ontario"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.25–0.35 [est.]. Base: branch-free for the lower two-thirds in the forest (NRCAN, FEIS),
    // live crown 0.6–0.9 open-grown [est.].
    crownRatio: [0.14, 0.35],
    baseRatio: [0.1, 0.7],
    // Height (docs/MORPHOLOGY.md): to 30 m, occasionally more (NRCAN), so 20 m its low end [est.];
    // virgin-forest trees 46 m (FEIS; the record 57.6 m, GDB).
    heightRange: [20, 46],
    architecture: "conifer",
    height: 22,
    crownRadius: 5.5,
    crownBase: 3,
    trunkRadius: 0.45,
    shape: "tendFlame",
    foliageDepth: 0.6,
    openness: 0.52,
    stems: 1,
    branchAngle: 80,
    branchAngleSpread: 10,
    bend: 0.15,
    crooked: 0.3,
    leader: 0.6,
    whorl: 5,
    whorlsPerMetre: 0.55,
    branchiness: 0.85,
    buttress: 0.35,
    limbAngle: [56, 98],
    limbCurve: -8,
    limbCurveBack: 26,
    sprayHang: 0,
    leafKind: "pine",
    clumpSize: 1.7,
    clumpSpread: 0.35,
    leafColor: "#486855",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.75, 0.95, 0.55],
    barkColor: "#5a5550",
    barkPale: 0,
    stiffness: 0.75,
  },
  // Hodel 2014 (UC Cooperative Extension), UF/IFAS and Virginia Tech (Washingtonia filifera): 12–18 m in
  // cultivation, a stout grey trunk 50–90 cm through, only slightly flared; 20–30 grey-green fans 1–1.8 m
  // across on stalks as long, their segments split with white threads, the old green ones hanging 30–60
  // degrees below the level (so its crown's base 4–5 m under its top). In the wild its dead leaves hang in a
  // skirt to the ground; on courses it is skinned (MORPHOLOGY.md 31).
  californiaFanPalm: {
    name: "California fan palm",
    latin: "Washingtonia filifera",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): UF/IFAS: 3–4.5 m across on 12–18 m; a
    // healthy planted palm 5–7 m across on 12 m [est.].
    crownRatio: [0.08, 0.28],
    // Height (docs/MORPHOLOGY.md): commonly 12–15 m, capable of 24 m (UF/IFAS); 9–15 m (FEIS), to 20 m (HOD14).
    heightRange: [12, 24],
    architecture: "palm",
    height: 12,
    crownRadius: 3.2,
    crownBase: 7.5,
    trunkRadius: 0.38,
    shape: "spherical",
    foliageDepth: 0.5,
    openness: 0.25,
    stems: 1,
    branchAngle: 50,
    branchAngleSpread: 20,
    bend: -0.15,
    crooked: 0.15,
    leader: 1,
    whorl: 36,
    whorlsPerMetre: 0,
    branchiness: 1,
    buttress: 0.25,
    leafKind: "frond",
    clumpSize: 1.2,
    clumpSpread: 0.2,
    leafColor: "#637556",
    leafVariation: 0.15,
    treeVariation: 0.12,
    throughTint: [0.9, 1.0, 0.55],
    barkColor: "#8d8579",
    barkPale: 0.05,
    stiffness: 0.5,
    palmLeaf: "fan",
    pruning: "skinned",
    deadColor: "#a39373",
    skirt: 0.92,
    frondWidth: 1.1,
    fanDroop: 0.8,
  },
  // UF/IFAS (Syagrus romanzoffiana) and Noblick 2017: 8–15 m, a smooth grey ringed trunk 20–40 cm through;
  // 7–25 soft feather leaves 3–5 m long, their leaflets in several planes (plumose), drooping. Not
  // self-cleaning: courses cut its dead leaves, leaving the clean trunk (MORPHOLOGY.md 32).
  queenPalm: {
    name: "Queen palm",
    latin: "Syagrus romanzoffiana",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): UF/IFAS: 6–7.5 m across, up to 15 m
    // tall; 8–12 m tall on a course [est.].
    crownRatio: [0.2, 0.47],
    // Height (docs/MORPHOLOGY.md): usually 10–15 m, to 20 m (BBNE); up to 15 m (UF/IFAS, VT).
    heightRange: [10, 20],
    architecture: "palm",
    height: 10,
    crownRadius: 3.2,
    crownBase: 5.5,
    trunkRadius: 0.17,
    shape: "spherical",
    foliageDepth: 0.5,
    openness: 0.4,
    stems: 1,
    branchAngle: 50,
    branchAngleSpread: 20,
    bend: -0.65,
    crooked: 0.25,
    leader: 1,
    whorl: 20,
    whorlsPerMetre: 0,
    branchiness: 1,
    buttress: 0.1,
    leafKind: "frond",
    clumpSize: 0.8,
    clumpSpread: 0.2,
    leafColor: "#527832",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#a8a49a",
    barkPale: 0,
    stiffness: 0.4,
    palmLeaf: "feather",
    pruning: "skinned",
    plumose: 1,
    deadColor: "#8c7352",
    frondWidth: 1.25,
  },
  // UF/IFAS (Picea glauca): 40–60 ft tall, 15–20 ft spread. Narrow and conical, to the ground, blue-green.
  whiteSpruce: {
    name: "White spruce",
    latin: "Picea glauca",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2hpdGUgc3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzQ2NjY1OSIsImJjIjoiIzYwNTc1MCIsInR0IjpbMC43LDAuOSwwLjU1XSwic3MiOiJXaGl0ZSBzcHJ1Y2UiLCJnIjpbMTcuOTIsMzQsMTM3LjUsNSwwLjMsMC4zMzksMCwwLjk4LDAuMiwwLjQ4OCwwLjE0LDAuMTkyLDAuMjUsMC4zNiwwLjk4LDAuOTAzLDk2LjgxMSw4LDAuMTIzLDIuNTE4LDIuNjc5LDAuNDE0LDAuNjc4LDAuMjUsMC45MDksMSw0LDAuMjgsMjIsMC4xNSwwLDAuOTgsMC42NCwxMTIuODUsMiwwLjQxOCwwLjUsMC40OTEsMi4yMzIsMC43OCwxLjM5MiwxLDAsMCwwLDAsMCwwLjYzMSwwLjYwNF19",
    regions: ["ontario"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.12–0.18 [est.]. Base: live crown close to the ground (FEIS), 0.5–0.7 in a stand [est.].
    crownRatio: [0.08, 0.18],
    baseRatio: [0, 0.5],
    // Height (docs/MORPHOLOGY.md): Ontario 15–30 m [est.]; average about 25 m, over 30 m on good sites (FEIS);
    // up to 50 m (GDB).
    heightRange: [15, 50],
    architecture: "conifer",
    height: 16,
    crownRadius: 2.8,
    crownBase: 0.8,
    trunkRadius: 0.25,
    shape: "conical",
    foliageDepth: 0.6,
    openness: 0.1,
    stems: 1,
    branchAngle: 75,
    branchAngleSpread: 8,
    bend: -0.2,
    crooked: 0.15,
    leader: 1,
    whorl: 5,
    whorlsPerMetre: 1.8,
    branchiness: 1,
    buttress: 0.25,
    limbAngle: [70, 110],
    limbCurve: -10,
    limbCurveBack: 20,
    sprayHang: 0.28,
    leafKind: "needle",
    clumpSize: 0.9,
    clumpSpread: 0.25,
    leafColor: "#466659",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.55],
    barkColor: "#605750",
    barkPale: 0,
    stiffness: 0.85,
  },
  // EUAT, WT, TSO, PFAF and Bruns (Fraxinus excelsior): 20–35 m typical (to 45 m), open-grown spread 20–30 m.
  // Airy high-canopied broadleaf, limbs ascending with tips curving up; opposite buds, straight twigs (zigzag 0).
  ash: {
    name: "Ash",
    latin: "Fraxinus excelsior",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQXNoIiwicCI6MSwidGYiOjIsImxjIjoiIzVjN2UzYiIsImJjIjoiIzhmOGQ4NSIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6IkFzaCIsImciOlsyMS45NTgsMzQsOTAsMiwwLjM5LDAuNTU3LDAuMDI4LDAuNTQxLDAuNjY0LDAuNjIxLDAuMjE3LDAuNjc1LDAuNDI2LDAuNjYsMC43NiwwLjE0NywzMy43NSwxNCwwLjIzLDIuMTcyLDQuMTUsMC41NjksMC41NzUsMC40NSwwLjI4NSwxLDMsMCwyNiwwLjE1LDAuMDUsMC44NCwwLjQsODMuODM3LDksMCwwLjYzNSwwLjc2NiwxLjQ4NiwwLjc2NSwxLjM4NiwxLDAsMCwwLjIsMCwwLDAuNTgyLDAuNjFdfQ",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.08);
    // open-grown 20–30 m spread (PFAF, Bruns), r/H 0.33–0.48. Base: slow self-pruning open-grown (Hein &
    // Spiecker 2008), clear bole in woods [est.].
    crownRatio: [0.08, 0.48],
    baseRatio: [0.1, 0.65],
    // Height (docs/MORPHOLOGY.md): commonly 20–35 m, occasionally to 45 m (EUAT).
    heightRange: [20, 45],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 9,
    crownBase: 3.5,
    trunkRadius: 0.52,
    shape: "spherical",
    crownPeak: 0.35,
    foliageDepth: 0.3,
    openness: 0.45,
    stems: 1,
    forkShare: 0.5,
    fork: 0.9,
    forkSpread: 0.15,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 45,
    branchAngleSpread: 14,
    bend: 0.25,
    crooked: 0.28,
    leader: 0.25,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.65,
    scaffolds: 6,
    buttress: 0.45,
    canopyLift: 0.2,
    limbAngle: [30, 75],
    limbCurve: -5,
    limbCurveBack: 40,
    zigzag: 0,
    phyllotaxis: "opposite",
    leafKind: "broad",
    clumpSize: 1.6,
    clumpSpread: 0.35,
    leafColor: "#5c7e3b",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#8f8d85",
    barkPale: 0.05,
    stiffness: 0.75,
  },
  // EUAT, TSO, UF/IFAS and Ebben (Acer pseudoplatanus): 25–35 m (to 40+ m), broad dense dome whose diameter
  // can exceed its height; flaking grey-pinkish bark, opposite buds (zigzag 0).
  sycamoreMaple: {
    name: "Sycamore maple",
    latin: "Acer pseudoplatanus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3ljYW1vcmUgbWFwbGUiLCJwIjoxLCJ0ZiI6MiwibGMiOiIjNjQ4ZDJkIiwiYmMiOiIjYjU5YTdmIiwidHQiOlswLjk0LDEuMDUsMC40XSwic3MiOiJTeWNhbW9yZSBtYXBsZSIsImciOlsyNC4yNjMsMzQsOTAsMiwwLjQ0OCwwLjU2LDAsMC40ODYsMC43MSwwLjQ4LDAuMTUzLDAuNTYsMC40ODQsMC42NzIsMC43MDgsMC4zNjMsMzkuNSwxNCwwLjI3OSwyLjA4OCw0LjI0LDAuNjQ1LDAuNDY4LDAuNTUsMC42NzEsMSwzLDAsMTMsMC4xNSwwLjIsMC44MTksMC4zMjIsNzQsOSwwLDAuNjQ0LDEuMTExLDAuOTM3LDAuNzY1LDEuNDgsMSwwLDAuMDQzLDAuMiwwLDAsMC41NDQsMC42Ml19",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.09);
    // open-grown dome wider than tall in places (EUAT), 0.30–0.68. Base: slow self-pruning (Hein & Spiecker
    // 2008), woodland bole [est.].
    crownRatio: [0.09, 0.68],
    baseRatio: [0.1, 0.65],
    // Height (docs/MORPHOLOGY.md): 25–35 m, up to 40+ m (TSO, Monumental Trees 40.7 m).
    heightRange: [25, 40],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 12.2,
    crownBase: 4.6,
    trunkRadius: 0.6,
    shape: "hemispherical",
    crownPeak: 0.26,
    crownRound: 2.35,
    foliageDepth: 0.56,
    openness: 0.08,
    stems: 1,
    forkShare: 0.65,
    fork: 0.85,
    forkSpread: 0.2,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 50,
    branchAngleSpread: 14,
    bend: -0.1,
    crooked: 0.34,
    leader: 0.2,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.94,
    scaffolds: 9,
    buttress: 0.55,
    canopyLift: 0.2,
    limbAngle: [36, 74],
    limbCurve: -11,
    limbCurveBack: 16,
    zigzag: 0,
    phyllotaxis: "opposite",
    leafKind: "broad",
    clumpSize: 2.05,
    clumpSpread: 0.28,
    leafColor: "#648d2d",
    leafVariation: 0.22,
    treeVariation: 0.2,
    throughTint: [0.94, 1.05, 0.4],
    barkColor: "#b59a7f",
    barkPale: 0.2,
    stiffness: 0.75,
  },
  // EUAT, WT, TSO and MOBOT (Salix alba): up to 30 m (to 32 m), broad rounded crown of upswept limbs, often
  // leaning or multi-stemmed by water, silvery grey-green narrow leaves; not weeping (weep <= 0.1).
  whiteWillow: {
    name: "White willow",
    latin: "Salix alba",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2hpdGUgd2lsbG93IiwicCI6MCwidGYiOjMsImxjIjoiIzdjOTQ3MiIsImJjIjoiIzZkNjQ1OCIsInR0IjpbMC45LDEsMC41NV0sInNzIjoiV2hpdGUgd2lsbG93IiwiZyI6WzIyLjI4MywzNCwxMzcuNSwyLDAuNDMsMC41MzIsMC4wNjgsMC41ODcsMC43MSwwLjU4MywwLjE3MywwLjU2LDAuNDI0LDAuNjcyLDAuNzE1LDAuMzAxLDMzLDE0LDAuMjg3LDIuMDg4LDQuMjQsMC40NTYsMC40MjEsMC40LDAuNTAzLDEsMywwLjA4NSw5LDAuMjM5LDAsMC44MSwwLjIzMiw1Ni42OTYsOSwwLDAuNjQ0LDAuNjgxLDEuMTQ2LDAuNjY1LDEuNDMxLDEsMC4wMzYsMCwwLjE1LDE1LDAsMC4zODUsMC40NjVdfQ",
    regions: ["france", "netherlands", "denmark", "great-britain"],
    // Real crowns (docs/MORPHOLOGY.md, not in TALLO): broad rounded free-standing crown (EUAT), 10–21 m
    // spread (PFAF, MOBOT), r/H 0.25–0.45; narrower when crowded by water [est.]. Base: low-forked or leaning
    // by water [est.].
    crownRatio: [0.2, 0.45],
    baseRatio: [0.1, 0.45],
    // Height (docs/MORPHOLOGY.md): 18–30 m typical, up to 32 m (TSO).
    heightRange: [18, 32],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 7.5,
    crownBase: 2.5,
    trunkRadius: 0.5,
    shape: "spherical",
    crownPeak: 0.45,
    foliageDepth: 0.35,
    openness: 0.35,
    lean: 15,
    stems: 1,
    forkShare: 0.65,
    fork: 0.78,
    forkSpread: 0.18,
    forkStems: 2,
    forkStemsMost: 3,
    stemShare: 0.08,
    stemRange: [2, 3],
    branchAngle: 42,
    branchAngleSpread: 14,
    bend: 0.05,
    crooked: 0.35,
    leader: 0.2,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    buttress: 0.4,
    canopyLift: 0.15,
    limbAngle: [30, 58],
    limbCurve: 18,
    limbCurveBack: -15,
    zigzag: 8,
    leafKind: "narrow",
    clumpSize: 1.4,
    clumpSpread: 0.35,
    leafColor: "#7c9472",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.55],
    barkColor: "#6d6458",
    barkPale: 0,
    stiffness: 0.45,
    weep: 0.1,
  },
  // EUAT, TSO and American Conifer Society (Larix decidua): 25–45 m (rarely over 50 m), open conical deciduous
  // conifer, branches drooping with upturned tips, light green soft needles.
  europeanLarch: {
    name: "European larch",
    latin: "Larix decidua",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRXVyb3BlYW4gbGFyY2giLCJwIjozLCJ0ZiI6NSwibGMiOiIjNmU5MTQzIiwiYmMiOiIjNmI1NDQ4IiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiRXVyb3BlYW4gbGFyY2giLCJnIjpbMjguMzQ3LDM1LDEzNy41LDUsMC4xNjgsMC40NDcsMC4wMDQsMC45OCwwLjE1MywwLjYyMSwwLjE3MSwwLjE2NSwwLjA1NSwwLjM2LDAuOTYzLDAuOTQsODAuODYzLDEyLDAuMjA1LDIuNDI0LDMuMzMyLDAuNzkyLDAuODgsMC40LDAuNDk5LDEsNCwwLjUsMjQsMC4xNSwwLDAuOTYxLDAuOTQsMTExLjcxMywyLDAuNTUsMC41MDksMC45OTYsMi4wMjYsMC43MzcsMS4xMTQsMSwwLDAsMCwwLDAsMC42NDgsMC42MTJdfQ",
    regions: ["great-britain", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.14;
    // 25 m+ 0.08); open-grown spread 12–15 m to 20 m (ACS, PFAF), r/H 0.20–0.32 [est.]. Base: low open-grown
    // to high-pruned stand [est.].
    crownRatio: [0.1, 0.32],
    baseRatio: [0.05, 0.65],
    // Height (docs/MORPHOLOGY.md): 25–45 m, rarely over 50 m (EUAT; record 53.8 m, Monumental Trees).
    heightRange: [25, 50],
    architecture: "conifer",
    height: 26,
    crownRadius: 7.4,
    crownBase: 3.2,
    trunkRadius: 0.48,
    shape: "conical",
    foliageDepth: 0.5,
    openness: 0.45,
    stems: 1,
    branchAngle: 75,
    branchAngleSpread: 12,
    bend: -0.25,
    crooked: 0.25,
    leader: 0.95,
    whorl: 5,
    whorlsPerMetre: 1.25,
    branchiness: 0.86,
    buttress: 0.4,
    limbAngle: [52, 102],
    limbCurve: -32,
    limbCurveBack: 62,
    sprayHang: 0.5,
    leafKind: "needle",
    clumpSize: 1.2,
    clumpSpread: 0.3,
    leafColor: "#6e9143",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#6b5448",
    barkPale: 0,
    stiffness: 0.8,
  },
  // EUAT, WT, UF/IFAS and Ebben (Tilia cordata): 20–40 m, straight trunk, dense taller oval-dome of heart-shaped
  // leaves.
  smallLeavedLime: {
    name: "Small-leaved lime",
    latin: "Tilia cordata",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU21hbGwtbGVhdmVkIGxpbWUiLCJwIjowLCJ0ZiI6MSwibGMiOiIjNGI2ZTMyIiwiYmMiOiIjNmU2ODVlIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiU21hbGwtbGVhdmVkIGxpbWUiLCJnIjpbMjEuOTIyLDM1LDEzNy41LDEsMC40NSwwLjU5NCwwLjAyMiwwLjc0OCwwLjQ0NiwwLjQ4OCwwLjE1MSwwLjM2NCwwLjE5OSwwLjU1NywwLjg3MSwwLjMsMzAsMTIsMC4yMDUsMi4yMTYsNC4wNTQsMC42NzEsMC40MDgsMC4zNSwwLjY2LDEsMywwLDYsMC4xNSwwLjA1LDAuODk2LDAuNTYyLDk1LjI4NCw5LDAsMC41NTgsMC43NDIsMS4zNDksMC40MzgsMS4zMjksMSwwLDAuMTYsMC4xLDAsMCwwLjU0OCwwLjYwN119",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.12;
    // 18–25 m 0.07); open-grown spread 10–15 m (PFAF, Ebben, UF/IFAS), r/H 0.22–0.35 [est.]. Base: 10–15 m
    // branch-free bole in 30–40 m forest trees (EUAT), low open-grown [est.].
    crownRatio: [0.1, 0.35],
    baseRatio: [0.1, 0.55],
    // Height (docs/MORPHOLOGY.md): 20–40 m (EUAT, TSO).
    heightRange: [20, 40],
    architecture: "broadleaf",
    height: 22,
    crownRadius: 7,
    crownBase: 3,
    trunkRadius: 0.48,
    shape: "spherical",
    crownPeak: 0.28,
    crownRound: 1.48,
    foliageDepth: 0.35,
    openness: 0.1,
    stems: 1,
    branchAngle: 45,
    branchAngleSpread: 12,
    bend: -0.15,
    crooked: 0.25,
    leader: 0.68,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.95,
    scaffolds: 9,
    buttress: 0.35,
    limbAngle: [25, 82],
    limbCurve: 8,
    limbCurveBack: -24,
    canopyLift: 0.1,
    zigzag: 5,
    leafKind: "broad",
    clumpSize: 1.7,
    clumpSpread: 0.25,
    leafColor: "#4b6e32",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#6e685e",
    barkPale: 0.05,
    stiffness: 0.8,
  },
  // USDA Silvics/FEIS, Farr et al. 1989 and Van den Berk (Tsuga heterophylla): 30–61 m (to 79–83 m), narrow
  // conical PNW conifer with drooping branch tips (from sprayHang) and a nodding leader (no field exists for a
  // nodding leader, so the stem is grown straight to its top).
  westernHemlock: {
    name: "Western hemlock",
    latin: "Tsuga heterophylla",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VzdGVybiBoZW1sb2NrIiwicCI6MywidGYiOjUsImxjIjoiIzQ0NjEzNiIsImJjIjoiIzVhM2QzMCIsInR0IjpbMC43LDAuOSwwLjVdLCJzcyI6Ildlc3Rlcm4gaGVtbG9jayIsImciOlszMS4zNiwzNiwxMzcuNSw0LDAuMywwLjU2LDAuMDA3LDAuOTQ2LDAuMjMzLDAuNTI2LDAuMTYyLDAuMDMsMC4xMiwwLjM2LDAuOTYzLDAuNzgsNjguNTA4LDEwLDAuMTY0LDIuMzQzLDMuMjAzLDAuNjc1LDAuNzEsMC4zNSwwLjc4OCwxLDQsMC42LDIyLDAuMzA4LDAsMC45NTMsMC43NCwxMTQsMiwwLjYxLDAuNTA5LDAuNDg2LDIuMDMsMC44OTEsMS40OCwxLDAsMC4yODQsMCwwLDAsMC42MjgsMC42XX0",
    regions: ["pacific-northwest"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 25 m+ lower quartile (0.10);
    // open-grown 8–15 m spread (Van den Berk) and Farr et al. 1989 (max crown width 1.7–11.1 m), r/H
    // 0.15–0.28 [est.]. Base: live branches down the trunk open-grown (FEIS), forest self-prunes 30–40 m.
    crownRatio: [0.1, 0.28],
    baseRatio: [0, 0.65],
    // Height (docs/MORPHOLOGY.md): 30–61 m typical, up to 79 m (FEIS; record 82.8 m).
    heightRange: [30, 80],
    architecture: "conifer",
    height: 28,
    crownRadius: 4.8,
    crownBase: 1.5,
    trunkRadius: 0.5,
    shape: "conical",
    foliageDepth: 0.55,
    openness: 0.2,
    stems: 1,
    branchAngle: 80,
    branchAngleSpread: 10,
    bend: -0.4,
    crooked: 0.2,
    leader: 0.95,
    whorl: 4,
    whorlsPerMetre: 1.8,
    branchiness: 0.9,
    buttress: 0.35,
    limbAngle: [70, 115],
    limbCurve: -25,
    limbCurveBack: 30,
    sprayHang: 0.6,
    leafKind: "needle",
    clumpSize: 1.0,
    clumpSpread: 0.3,
    leafColor: "#446136",
    leafVariation: 0.2,
    treeVariation: 0.15,
    throughTint: [0.7, 0.9, 0.5],
    barkColor: "#5a3d30",
    barkPale: 0,
    stiffness: 0.75,
  },
  // USDA Silvics and TSO (Alnus rubra): 21–37 m (to 40 m), narrow dome on pale mottled grey bark, clear bole
  // 60–70% in dense stands.
  redAlder: {
    name: "Red alder",
    latin: "Alnus rubra",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUmVkIGFsZGVyIiwicCI6MCwidGYiOjEsImxjIjoiIzRkNmQzOCIsImJjIjoiI2FiYTlhMiIsInR0IjpbMC44LDEsMC40NV0sInNzIjoiUmVkIGFsZGVyIiwiZyI6WzIyLjgwMywzNCwxMzcuNSwxLDAuNDIsMC40MjUsMC4wNjgsMC45NTIsMC4zNTIsMC41ODMsMC4xODQsMC4zLDAuMzE2LDAuNTE2LDAuOTI5LDAuMjgsNTcuNzA5LDEyLDAuMTgsMi4zMDksMi41OTQsMC41OTEsMC40OTIsMC4zLDAuNDU3LDMsMywwLDEwLDAuMTUsMC4xLDAuOTMxLDAuNzg4LDEwNy4wMjcsOSwwLDAuNTI3LDAuNzk2LDEuNTA3LDAuNzQzLDEuNDE5LDEsMC4wMzYsMCwwLDAsMCwwLjU0OSwwLjU4MV19",
    regions: ["pacific-northwest"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 18–25 m lower quartile (0.09);
    // open-grown 6–10 m spread (LBJ, Ebben), r/H 0.15–0.32 [est.]. Base: 60–70% clear bole in dense stands
    // (Silvics), lower branches retained open-grown [est.].
    crownRatio: [0.09, 0.32],
    baseRatio: [0.15, 0.7],
    // Height (docs/MORPHOLOGY.md): 21–37 m typical, max 40 m (Silvics).
    heightRange: [20, 40],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 5.8,
    crownBase: 3.6,
    trunkRadius: 0.38,
    shape: "conical",
    crownPeak: 0.24,
    crownRound: 1.4,
    foliageDepth: 0.3,
    openness: 0.35,
    stems: 1,
    forkShare: 0.22,
    fork: 0.78,
    forkSpread: 0.15,
    forkStems: 2,
    stemShare: 0.08,
    stemRange: [2, 3],
    branchAngle: 52,
    branchAngleSpread: 12,
    bend: 0,
    crooked: 0.22,
    leader: 0.85,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    buttress: 0.3,
    boleStubs: 0.5,
    limbAngle: [38, 82],
    limbCurve: -5,
    limbCurveBack: 10,
    zigzag: 5,
    scaffolds: 11,
    leafKind: "broad",
    clumpSize: 1.3,
    clumpSpread: 0.3,
    leafColor: "#4d6d38",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.8, 1.0, 0.45],
    barkColor: "#aba9a2",
    barkPale: 0.1,
    stiffness: 0.65,
  },
  // EUAT, WT and UF/IFAS ENH-187 (Acer platanoides): 20–30 m (record 37.9 m), dense round crown, opposite buds
  // (zigzag 0), close ridged grey bark.
  norwayMaple: {
    name: "Norway maple",
    latin: "Acer platanoides",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTm9yd2F5IG1hcGxlIiwicCI6MSwidGYiOjIsImxjIjoiIzUwNzgzNCIsImJjIjoiIzZkNmI2NCIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6Ik5vcndheSBtYXBsZSIsImciOlsyNC41MjgsMzQsOTAsMiwwLjQ1LDAuNTIzLDAuMDQsMC41MzMsMC42ODIsMC40ODgsMC4xNTEsMC41NzMsMC40NjUsMC42NiwwLjczNiwwLjMyOSwzMS41LDEyLDAuMjA1LDIuMDg3LDQuMTUsMC42MDEsMC40NDgsMC41NSwwLjY1MiwxLDMsMCwxMywwLjE1LDAsMC44MjEsMC4yNjMsNjYsOSwwLDAuNjM1LDAuODcyLDEuMTkxLDAuNzc1LDEuNTAxLDEsMCwwLjAwMSwwLDAsMCwwLjU0NiwwLjYyXX0",
    regions: ["denmark", "france", "netherlands"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.13);
    // open-grown 10–15 m spread (UF/IFAS, Bruns), r/H 0.30–0.50 [est.]. Base: open-grown to woodland [est.].
    crownRatio: [0.13, 0.5],
    baseRatio: [0.1, 0.55],
    // Height (docs/MORPHOLOGY.md): 20–30 m (EUAT, VT), up to 36–38 m (TSO).
    heightRange: [20, 38],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 8.2,
    crownBase: 2.8,
    trunkRadius: 0.5,
    shape: "spherical",
    crownPeak: 0.4,
    crownRound: 2.1,
    foliageDepth: 0.4,
    openness: 0.1,
    stems: 1,
    forkShare: 0.6,
    fork: 0.9,
    forkSpread: 0.25,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 42,
    branchAngleSpread: 12,
    bend: 0.08,
    crooked: 0.25,
    leader: 0.25,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.95,
    buttress: 0.55,
    scaffolds: 8,
    limbAngle: [28, 66],
    limbCurve: 8,
    limbCurveBack: -14,
    zigzag: 0,
    phyllotaxis: "opposite",
    leafKind: "broad",
    clumpSize: 1.9,
    clumpSpread: 0.3,
    leafColor: "#507834",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#6d6b64",
    barkPale: 0,
    stiffness: 0.75,
  },
  // EUAT, WT, TSO and UF/IFAS (Carpinus betulus): 15–25 m (to 34 m), smaller than beech, fluted steel-grey
  // trunk, dense dome whose branches grow in 3D round its limbs rather than shelf-stacking.
  hornbeam: {
    name: "Hornbeam",
    latin: "Carpinus betulus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSG9ybmJlYW0iLCJwIjowLCJ0ZiI6MSwibGMiOiIjNTQ3NjM4IiwiYmMiOiIjN2Y4MTdjIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiSG9ybmJlYW0iLCJnIjpbMTUuNzY4LDM0LDEzNy41LDIsMC40NSwwLjQ5LDAuMDU0LDAuNjc1LDAuODg4LDAuNTAzLDAuMTUxLDAuNTYsMC40ODQsMC42NzIsMC43MDgsMC4zMTYsMzEuNSwxMiwwLjI4NywyLjExNiw0LjExNCwwLjcwMiwwLjQxNSwwLjc1LDAuNjQzLDEsMywwLDgsMC4xNSwwLjA1LDAuOTE0LDAuNDU1LDgwLjczNyw5LDAsMC42NDQsMC44ODcsMS4wOTcsMC43NjksMS41NTEsMSwwLDAsMCwwLDAsMC41NTUsMC42NDddfQ",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.14);
    // open-grown 12–18 m spread (UF/IFAS, TCV, PFAF), r/H 0.30–0.48 [est.]. Base: low-branched open-grown to
    // stand-grown [est.].
    crownRatio: [0.14, 0.48],
    baseRatio: [0.08, 0.55],
    // Height (docs/MORPHOLOGY.md): 15–25 m typical, to 34 m (EUAT, TSO).
    heightRange: [15, 34],
    architecture: "broadleaf",
    height: 16,
    crownRadius: 7.4,
    crownBase: 2.2,
    trunkRadius: 0.45,
    shape: "spherical",
    crownPeak: 0.38,
    crownRound: 2.1,
    foliageDepth: 0.4,
    openness: 0.14,
    stems: 1,
    forkShare: 0.65,
    fork: 0.85,
    forkSpread: 0.25,
    forkStems: 2,
    forkStemsMost: 4,
    branchAngle: 42,
    branchAngleSpread: 12,
    bend: -0.1,
    crooked: 0.35,
    leader: 0.2,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.95,
    scaffolds: 9,
    limbAngle: [28, 74],
    limbCurve: 10,
    limbCurveBack: -18,
    buttress: 0.75,
    zigzag: 8,
    leafKind: "broad",
    clumpSize: 1.6,
    clumpSpread: 0.25,
    leafColor: "#547638",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#7f817c",
    barkPale: 0.05,
    stiffness: 0.8,
  },
  // EUAT, WT, TSO and EUFORGEN (Populus tremula): 15–30 m (to 40+ m), narrow open crown on a long slender pale
  // grey-green trunk, non-weeping.
  aspen: {
    name: "Aspen",
    latin: "Populus tremula",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQXNwZW4iLCJwIjowLCJ0ZiI6MSwibGMiOiIjNjc4YzQzIiwiYmMiOiIjOWM5ZDhmIiwidHQiOlswLjksMSwwLjVdLCJzcyI6IkFzcGVuIiwiZyI6WzE4LjkzOSwzNCwxMzcuNSwxLDAuNDA3LDAuNjQ1LDAuMDY4LDAuNjA3LDAuNDQ3LDAuNjAyLDAuMTg0LDAuNDk2LDAuMTMyLDAuNTU3LDAuODc4LDAuMjg1LDU4LjI4NSwxNCwwLjIzLDIuMzgzLDMuMzU2LDAuNjE5LDAuMzk5LDAuMiwwLjQ0NiwzLDMsMCw2LDAuMTUsMC4xNSwwLjg2OCwwLjg1LDcwLjM2MSw5LDAsMC41ODcsMC41NywxLjQzNiwwLjc5NiwxLjYzNiwxLDAuMDM2LDAuMjY3LDAsMCwwLDAuNTQyLDAuNTVdfQ",
    regions: ["denmark", "great-britain", "netherlands"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile (0.11;
    // 25 m+ 0.07); open-grown 5–12 m spread (Ebben, PFAF), r/H 0.16–0.30 [est.]. Base: long slender trunk
    // (EUAT), open to stand [est.].
    crownRatio: [0.1, 0.3],
    baseRatio: [0.2, 0.7],
    // Height (docs/MORPHOLOGY.md): 15–30 m typical, up to 40 m (EUFORGEN; record 45.5 m).
    heightRange: [15, 40],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 4.9,
    crownBase: 5,
    trunkRadius: 0.32,
    shape: "spherical",
    crownPeak: 0.48,
    crownRound: 1.85,
    foliageDepth: 0.3,
    openness: 0.4,
    stems: 1,
    forkShare: 0.25,
    fork: 0.82,
    forkSpread: 0.15,
    forkStems: 2,
    stemShare: 0.08,
    stemRange: [2, 3],
    branchAngle: 45,
    branchAngleSpread: 14,
    bend: 0.05,
    crooked: 0.28,
    leader: 0.68,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.8,
    buttress: 0.2,
    scaffolds: 8,
    boleStubs: 0.5,
    limbAngle: [28, 62],
    limbCurve: 8,
    limbCurveBack: 6,
    zigzag: 10,
    leafKind: "broad",
    clumpSize: 1.3,
    clumpSpread: 0.35,
    leafColor: "#678c43",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.5],
    barkColor: "#9c9d8f",
    barkPale: 0.15,
    stiffness: 0.5,
  },
  // RHS, PFAF and TSO (Hippophae rhamnoides): 2–8 m (to 9–12 m), thorny coastal shrub with silvery narrow
  // leaves and orange berries.
  seaBuckthorn: {
    name: "Sea buckthorn",
    latin: "Hippophae rhamnoides",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2VhIGJ1Y2t0aG9ybiIsInAiOjAsInRmIjo3LCJsYyI6IiM4OTllODgiLCJiYyI6IiM1MjQ4M2UiLCJ0dCI6WzAuOSwxLDAuNTVdLCJzcyI6IlNlYSBidWNrdGhvcm4iLCJnIjpbMi43MiwyMSwxMzcuNSwzLDAuODA2LDAuMiwwLjg2LDAuMjc1LDAuODE2LDAuNTQ1LDAuMDkyLDAuNjU0LDAuNTYsMC43MiwwLjY0NywwLjE5NSwzNi45MjEsMTYsMC42MTUsMi4wNDcsMi40LDAuOTYsMC40MzgsMC4xLDAuODQ1LDEsNCwwLjEsMTAsMC4xNSwwLDAuMjY1LDAuMDgsNjIsOSwwLDAuNjgsMC44NDgsMC44MzEsMC43NTEsMS4zMDUsNywwLjg5MiwwLjEwNSwwLDAsMCwwLjQxNSwwLjY1MV19",
    regions: ["netherlands", "denmark", "great-britain"],
    // Height (docs/MORPHOLOGY.md): 4–8 m (RHS), up to 4 m (WT), to 9–12 m (TSO).
    heightRange: [2, 9],
    architecture: "shrub",
    height: 3.2,
    crownRadius: 2.0,
    crownBase: 0.15,
    trunkRadius: 0.06,
    shape: "hemispherical",
    foliageDepth: 0.8,
    openness: 0.25,
    stems: 7,
    branchAngle: 38,
    branchAngleSpread: 16,
    bend: 0.05,
    crooked: 0.75,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    leafKind: "narrow",
    clumpSize: 0.55,
    clumpSpread: 0.3,
    leafColor: "#899e88",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.55],
    barkColor: "#52483e",
    barkPale: 0,
    stiffness: 0.65,
  },
  // RHS, PFAF and WT (Sambucus nigra): 3–10 m, large arching multi-stemmed shrub with opposite pinnate leaves.
  elder: {
    name: "Elder",
    latin: "Sambucus nigra",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRWxkZXIiLCJwIjoxLCJ0ZiI6NywibGMiOiIjNDY2YjJkIiwiYmMiOiIjOGE4MDZlIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiRWxkZXIiLCJnIjpbMy4xMDUsMjQsOTAsMywwLjc5OSwwLjIzLDAuODQsMC4yNCwwLjgzNCwwLjU3OSwwLjA5OCwwLjczNSwwLjUxOSwwLjcyLDAuNjQsMC4yODYsNDcuNjMxLDE1LDAuNDkyLDIuMTQ0LDIuODU1LDAuMzQ4LDAuNDM4LDAuMSwwLjg2MSwxLDQsMCwxMCwwLjE1LDAsMC4zODMsMC4xMDksNzIuNDgxLDksMCwwLjY4LDAuNzg0LDAuODM5LDAuNzIxLDEuNDU1LDYsMC44MTUsMC4wMzEsMCwwLDAsMC41NTYsMC41MzddfQ",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Height (docs/MORPHOLOGY.md): 4–8 m (RHS), up to 10 m (WT), 4.5–9 m (TSO).
    heightRange: [3, 10],
    architecture: "shrub",
    height: 4.5,
    crownRadius: 2.6,
    crownBase: 0.3,
    trunkRadius: 0.06,
    shape: "hemispherical",
    foliageDepth: 0.48,
    openness: 0.34,
    stems: 6,
    branchAngle: 42,
    branchAngleSpread: 15,
    bend: -0.22,
    crooked: 0.6,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    limbCurve: 12,
    limbCurveBack: -38,
    phyllotaxis: "opposite",
    leafKind: "broad",
    clumpSize: 0.62,
    clumpSpread: 0.35,
    leafColor: "#466b2d",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#8a806e",
    barkPale: 0,
    stiffness: 0.55,
  },
  // RHS, PFAF and FEIS (Cytisus scoparius): 1–4 m, bushy shrub of slender green ridged whippy stems.
  scotchBroom: {
    name: "Scotch broom",
    latin: "Cytisus scoparius",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2NvdGNoIGJyb29tIiwicCI6MCwidGYiOjcsImxjIjoiIzRjNzMyZSIsImJjIjoiIzRiNjAzNiIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6IlNjb3RjaCBicm9vbSIsImciOlsxLjUzLDE4LDEzNy41LDMsMC44MTMsMC4xNjUsMC45NiwwLjMwNCwwLjgyLDAuNTE4LDAuMDg2LDAuNjQsMC41NiwwLjcyLDAuNjg1LDAuMzQ2LDIyLDEyLDAuMjg3LDIuMDYsMi40LDAuNDU2LDAuNDc4LDAuMSwwLjg2LDEsNCwwLDEwLDAuMTUsMCwwLjM2LDAuMDgsNDYsOSwwLDAuNjgsMC43MTYsMC44NTEsMC42ODgsMS40OCwxMiwwLjkxNiwwLjA0LDAsMCwwLDAuNjYyLDAuNTE2XX0",
    regions: ["great-britain", "france", "netherlands", "denmark", "pacific-northwest"],
    // Height (docs/MORPHOLOGY.md): 1–1.5 m (RHS), 2.4 m (PFAF), 2–4 m (FEIS).
    heightRange: [1, 4],
    architecture: "shrub",
    height: 1.8,
    crownRadius: 1.0,
    crownBase: 0.1,
    trunkRadius: 0.03,
    shape: "hemispherical",
    foliageDepth: 0.9,
    openness: 0.18,
    stems: 12,
    branchAngle: 22,
    branchAngleSpread: 12,
    bend: 0.32,
    crooked: 0.35,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.95,
    crownPeak: 0.15,
    crownRound: 2.0,
    leafKind: "small",
    clumpSize: 0.4,
    clumpSpread: 0.3,
    leafColor: "#4c732e",
    leafVariation: 0.2,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#4b6036",
    barkPale: 0,
    stiffness: 0.4,
  },
  // RHS, WT, TSO and EUFORGEN (Prunus spinosa): 2–7 m, dense thorny suckering thicket shrub with dark bark.
  blackthorn: {
    name: "Blackthorn",
    latin: "Prunus spinosa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2t0aG9ybiIsInAiOjAsInRmIjo3LCJsYyI6IiMzYjU5MjkiLCJiYyI6IiMzZDM1MzAiLCJ0dCI6WzAuODUsMSwwLjQ1XSwic3MiOiJCbGFja3Rob3JuIiwiZyI6WzIuNzIsMjEsMTM3LjUsMywwLjc5OSwwLjIsMC44OCwwLjI1MSwwLjksMC40ODgsMC4wOTgsMC42NjgsMC42MiwwLjcyLDAuNjQsMC4zNzQsNTAsMTgsMC43NzcsMi4wNiwyLjQsMC42MDYsMC40MywwLjEsMC44NzgsMSw0LDAsNCwwLjE1LDAsMC4zNiwwLjA4LDc2LjI3NCw5LDAsMC42OCwwLjc0OCwwLjk0NywwLjc2NiwxLjQ4LDgsMC45MDQsMC4wNCwwLDAsMCwwLjU0MiwwLjczOF19",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    // Height (docs/MORPHOLOGY.md): 2.5–4 m (RHS), up to 5 m (EUFORGEN), up to 7 m (WT).
    heightRange: [2, 7],
    architecture: "shrub",
    height: 3.2,
    crownRadius: 2.0,
    crownBase: 0.15,
    trunkRadius: 0.06,
    shape: "hemispherical",
    foliageDepth: 0.85,
    openness: 0.1,
    stems: 8,
    branchAngle: 50,
    branchAngleSpread: 18,
    bend: 0,
    crooked: 0.85,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    zigzag: 28,
    leafKind: "broad",
    clumpSize: 0.5,
    clumpSpread: 0.3,
    leafColor: "#3b5929",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.85, 1.0, 0.45],
    barkColor: "#3d3530",
    barkPale: 0,
    stiffness: 0.7,
  },
  // EUFORGEN & WT (Sorbus aucuparia): 8–18 m upland/woodland broadleaf with airy pinnate crown.
  rowan: {
    name: "Rowan",
    latin: "Sorbus aucuparia",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUm93YW4iLCJwIjowLCJ0ZiI6MiwibGMiOiIjNjM4YTNiIiwiYmMiOiIjYTI5Zjk2IiwidHQiOlswLjkyLDEuMDQsMC40NF0sInNzIjoiUm93YW4iLCJnIjpbMTIuNTE5LDI5LDEzNy41LDEsMC40MzIsMC40MDMsMCwwLjU4LDAuNjI4LDAuNTQxLDAuMDk3LDAuNSwwLjQyNywwLjYzNiwwLjc1OSwwLjMwNSwzNS4yNSwxMiwwLjI3OSwyLjEzOSwzLjk3LDAuNTM3LDAuNDY4LDAuMjUsMC41MzksMSwzLDAsMjQsMC4xNSwwLjMyLDAuODUzLDAuNDA5LDYwLDksMCwwLjYxNywwLjgyMywxLjE2LDAuNzIxLDEuNDgsMSwwLDAsMCwwLDAsMC41MzksMC41NjJdfQ",
    regions: ["great-britain", "france", "netherlands", "denmark", "ontario"],
    crownRatio: [0.16, 0.48],
    baseRatio: [0.18, 0.5],
    heightRange: [8, 18],
    architecture: "broadleaf",
    height: 10.5,
    crownRadius: 4.5,
    crownBase: 3.1,
    trunkRadius: 0.16,
    shape: "spherical",
    crownPeak: 0.34,
    crownRound: 2.0,
    foliageDepth: 0.52,
    openness: 0.24,
    stems: 1,
    forkShare: 0.55,
    fork: 0.72,
    forkSpread: 0.25,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 45,
    branchAngleSpread: 12,
    bend: -0.06,
    crooked: 0.34,
    leader: 0.35,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.86,
    buttress: 0.25,
    scaffolds: 7,
    limbAngle: [32, 60],
    limbCurve: -9,
    limbCurveBack: 14,
    zigzag: 10,
    leafKind: "broad",
    clumpSize: 1.0,
    clumpSpread: 0.38,
    leafColor: "#638a3b",
    leafVariation: 0.24,
    treeVariation: 0.2,
    throughTint: [0.92, 1.04, 0.44],
    barkColor: "#a29f96",
    barkPale: 0.32,
    stiffness: 0.55,
  },
  // EUFORGEN & RHS (Castanea sativa): 16–35 m spreading broad-domed broadleaf with furrowed trunk.
  sweetChestnut: {
    name: "Sweet chestnut",
    latin: "Castanea sativa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3dlZXQgY2hlc3RudXQiLCJwIjowLCJ0ZiI6MiwibGMiOiIjNjI4YjJjIiwiYmMiOiIjODU3NDVmIiwidHQiOlswLjk0LDEuMDYsMC4zOF0sInNzIjoiU3dlZXQgY2hlc3RudXQiLCJnIjpbMjUuNTA2LDM1LDEzNy41LDIsMC40NCwwLjU2LDAuMDM0LDAuNDY3LDAuNzM3LDAuNDg4LDAuMTYyLDAuNjI5LDAuNTAzLDAuNjg0LDAuNjkxLDAuMzY2LDM4LjcyMywxNCwwLjQ3NiwyLjA3MSw0LjMzLDAuNDU4LDAuNDY1LDAuNzgsMC43MDgsMSwzLDAsMTgsMC4xNSwwLjEyLDAuODA0LDAuMjQyLDc4LDksMCwwLjc1NywxLjEyOSwwLjc4OCwwLjcxOSwxLjYsMSwwLDAuMDQzLDAuMjIsMCwwLDAuNTM5LDAuNjMzXX0",
    regions: ["great-britain", "france", "netherlands"],
    crownRatio: [0.22, 0.78],
    baseRatio: [0.14, 0.45],
    heightRange: [16, 35],
    architecture: "broadleaf",
    height: 21,
    crownRadius: 13.0,
    crownBase: 3.6,
    trunkRadius: 0.78,
    shape: "hemispherical",
    crownPeak: 0.25,
    crownRound: 2.35,
    lobes: 0.4,
    foliageDepth: 0.56,
    openness: 0.1,
    stems: 1,
    forkShare: 0.62,
    fork: 0.68,
    forkSpread: 0.32,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 54,
    branchAngleSpread: 14,
    bend: -0.12,
    crooked: 0.58,
    leader: 0.15,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    buttress: 0.78,
    scaffolds: 8,
    canopyLift: 0.22,
    boleStubs: 0.2,
    limbAngle: [38, 78],
    limbCurve: -12,
    limbCurveBack: 16,
    zigzag: 14,
    leafKind: "broad",
    clumpSize: 2.05,
    clumpSpread: 0.3,
    leafColor: "#628b2c",
    leafVariation: 0.26,
    treeVariation: 0.2,
    throughTint: [0.94, 1.06, 0.38],
    barkColor: "#85745f",
    barkPale: 0.12,
    stiffness: 0.68,
  },
  // EUFORGEN & WT (Populus nigra): 18–35 m broad riverine/floodplain broadleaf with burred trunk.
  blackPoplar: {
    name: "Black poplar",
    latin: "Populus nigra",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2sgcG9wbGFyIiwicCI6MCwidGYiOjAsImxjIjoiIzZlOTQzNiIsImJjIjoiIzYwNWE1MCIsInR0IjpbMC45NCwxLjA1LDAuNDJdLCJzcyI6IkJsYWNrIHBvcGxhciIsImciOlsyNy44NjQsMzUsMTM3LjUsMiwwLjQzMiwwLjU2LDAuMDI0LDAuNDkzLDAuNTk1LDAuNTg5LDAuMjE1LDAuNDUyLDAuNDc2LDAuNjY3LDAuNzE1LDAuMzU0LDM5LjUsMTUsMC41MDgsMi4wOTUsNC4yMDQsMC41NTMsMC40NjIsMC42OCwwLjU3LDIsMiwwLDkuNSwwLjE1LDAuMDgsMC44MTgsMC4yNjksNzQsOSwwLDAuOTIsMC45MTQsMC45NywwLjcyOCwxLjQ4LDEsMCwwLDAsOSwwLDAuNTQxLDAuNjA5XX0",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    crownRatio: [0.2, 0.68],
    baseRatio: [0.16, 0.5],
    heightRange: [18, 35],
    architecture: "broadleaf",
    height: 23,
    crownRadius: 13.4,
    crownBase: 4.2,
    trunkRadius: 0.88,
    shape: "spherical",
    crownPeak: 0.3,
    crownRound: 1.9,
    lobes: 0.65,
    clusters: 0.55,
    foliageDepth: 0.48,
    openness: 0.22,
    stems: 1,
    lean: 9,
    forkShare: 0.58,
    fork: 0.65,
    forkSpread: 0.3,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 50,
    branchAngleSpread: 15,
    bend: -0.1,
    crooked: 0.62,
    leader: 0.22,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.86,
    buttress: 0.68,
    scaffolds: 8,
    boleStubs: 0.35,
    limbAngle: [36, 74],
    limbCurve: -10,
    limbCurveBack: 14,
    zigzag: 14,
    leafKind: "broad",
    clumpSize: 1.75,
    clumpSpread: 0.36,
    leafColor: "#6e9436",
    leafVariation: 0.28,
    treeVariation: 0.22,
    throughTint: [0.94, 1.05, 0.42],
    barkColor: "#605a50",
    barkPale: 0.08,
    stiffness: 0.58,
  },
  // WT & TSO (Salix fragilis): 10–25 m waterside leaning willow with multi-stem forks and glossy narrow leaves.
  crackWillow: {
    name: "Crack willow",
    latin: "Salix fragilis",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ3JhY2sgd2lsbG93IiwicCI6MCwidGYiOjMsImxjIjoiIzc1OWE0NSIsImJjIjoiIzg1Nzg2MyIsInR0IjpbMC45NCwxLjA1LDAuNDRdLCJzcyI6IkNyYWNrIHdpbGxvdyIsImciOlsxNi41NjEsMzMsMTM3LjUsMiwwLjQ0LDAuNDg4LDAuMDA5LDAuNDU5LDAuNTc3LDAuNTM0LDAuMTYyLDAuNTMxLDAuNDgzLDAuNjY3LDAuNzE1LDAuMzYsNTQuNTAzLDE0LDAuNDEsMi4wMDcsMy41ODQsMC41MSwwLjU0NCwwLjU1LDAuNjU3LDEsMywwLDEzLDAuMTUsMC4xLDAuODIxLDAuMzEyLDY4LDksMCwwLjY0LDEuMDg5LDAuNjUsMC43MSwxLjYsMSwwLDAsMCw3LDAsMC4zOTMsMC41MDVdfQ",
    regions: ["great-britain", "france", "netherlands", "denmark", "ontario"],
    crownRatio: [0.25, 0.66],
    baseRatio: [0.12, 0.38],
    heightRange: [10, 25],
    architecture: "broadleaf",
    height: 15,
    crownRadius: 9.0,
    crownBase: 3.1,
    trunkRadius: 0.6,
    shape: "hemispherical",
    crownPeak: 0.36,
    crownRound: 2.2,
    foliageDepth: 0.48,
    openness: 0.22,
    stems: 1,
    lean: 7,
    forkShare: 0.9,
    fork: 0.34,
    forkSpread: 0.14,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 50,
    branchAngleSpread: 14,
    bend: -0.1,
    crooked: 0.5,
    leader: 0.22,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    buttress: 0.55,
    scaffolds: 8,
    limbAngle: [34, 68],
    limbCurve: -11,
    limbCurveBack: 14,
    zigzag: 10,
    leafKind: "narrow",
    clumpSize: 1.62,
    clumpSpread: 0.34,
    leafColor: "#759a45",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.94, 1.05, 0.44],
    barkColor: "#857863",
    barkPale: 0.1,
    stiffness: 0.5,
  },
  // EUFORGEN & RHS (Quercus ilex): 12–27 m evergreen Mediterranean domed oak with dense dark sclerophyll canopy.
  holmOak: {
    name: "Holm oak",
    latin: "Quercus ilex",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSG9sbSBvYWsiLCJwIjowLCJ0ZiI6MCwibGMiOiIjNTA2ODJjIiwiYmMiOiIjNTg1MjQ5IiwidHQiOlswLjksMSwwLjM2XSwic3MiOiJIb2xtIG9hayIsImciOlsxNi40MDIsMzMsMTM3LjUsMiwwLjQ0OCwwLjQ4NCwwLjA0MSwwLjQ2MywwLjg3OSwwLjQ3MywwLjE1MywwLjcxNSwwLjQ2LDAuNjg2LDAuNjg4LDAuMjA2LDQwLjUsMTQsMC40OTIsMi4wNjgsNS4wNzQsMC42MjEsMC40NTksMC42NSwwLjcsMSwzLDAsNy41LDAuMTUsMC4wOCwwLjYxMSwwLjIzOSw3OCw5LDAsMC43NTQsMS4xNjksMC44ODgsMC43NzIsMS40OCwxLDAsMC4wMiwwLjIyLDAsMCwwLjY4NSwwLjYzNF19",
    regions: ["great-britain", "france", "california"],
    crownRatio: [0.24, 0.74],
    baseRatio: [0.12, 0.4],
    heightRange: [12, 27],
    architecture: "broadleaf",
    height: 15.5,
    crownRadius: 10.0,
    crownBase: 2.5,
    trunkRadius: 0.72,
    shape: "hemispherical",
    crownPeak: 0.22,
    crownRound: 2.25,
    lobes: 0.38,
    foliageDepth: 0.56,
    openness: 0.06,
    stems: 1,
    forkShare: 0.65,
    fork: 0.62,
    forkSpread: 0.3,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 54,
    branchAngleSpread: 14,
    bend: -0.12,
    crooked: 0.6,
    leader: 0.14,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.94,
    canopyLift: 0.22,
    buttress: 0.65,
    scaffolds: 9,
    limbAngle: [36, 78],
    limbCurve: -11,
    limbCurveBack: 14,
    zigzag: 16,
    leafKind: "small",
    clumpSize: 1.85,
    clumpSpread: 0.28,
    leafColor: "#50682c",
    leafVariation: 0.22,
    treeVariation: 0.18,
    throughTint: [0.9, 1.0, 0.36],
    barkColor: "#585249",
    barkPale: 0.08,
    stiffness: 0.78,
  },
  // FEIS & USFS (Abies lasiocarpa): 14–35 m narrow spire alpine fir with snow-shedding drooping whorls.
  subalpineFir: {
    name: "Subalpine fir",
    latin: "Abies lasiocarpa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3ViYWxwaW5lIGZpciIsInAiOjMsInRmIjo1LCJsYyI6IiMyZDRjMzgiLCJiYyI6IiM2ZTcwNmMiLCJ0dCI6WzAuNzIsMC45MiwwLjQ1XSwic3MiOiJTdWJhbHBpbmUgZmlyIiwiZyI6WzIxLjYwNywzNCwxMzcuNSw2LDAuNTUyLDAuNTE4LDAsMC45NiwwLjU0NCwwLjUwMywwLjE1MywwLjAzLDAuMTIsMC4zNiwwLjk4LDAuOTQsNzkuOTEzLDgsMC4wNjYsMi4yNzgsMi44LDAuNDE1LDAuNDgsMC4yNSwwLjc4LDEsNCwwLDI0LDAuMTUsMC4xLDAuODczLDAuNzE4LDExNiwyLDAuNDA2LDAuNSwwLjIsMi40NDMsMC44MTMsMS4zOTYsMSwwLDAsMCwwLDAsMC42MjQsMC41OTFdfQ",
    regions: ["pacific-northwest", "ontario"],
    crownRatio: [0.09, 0.2],
    baseRatio: [0.04, 0.24],
    heightRange: [14, 35],
    architecture: "conifer",
    height: 19,
    crownRadius: 2.3,
    crownBase: 1.5,
    trunkRadius: 0.3,
    shape: "conical",
    crownRound: 1.15,
    foliageDepth: 0.55,
    openness: 0.14,
    stems: 1,
    branchAngle: 82,
    branchAngleSpread: 8,
    bend: -0.26,
    crooked: 0.08,
    leader: 1,
    whorl: 6,
    whorlsPerMetre: 2.85,
    branchiness: 0.94,
    buttress: 0.25,
    limbAngle: [68, 108],
    clumpSize: 0.92,
    clumpSpread: 0.24,
    leafKind: "needle",
    leafColor: "#2d4c38",
    leafVariation: 0.18,
    treeVariation: 0.18,
    throughTint: [0.72, 0.92, 0.45],
    barkColor: "#6e706c",
    barkPale: 0.1,
    stiffness: 0.76,
  },

  // Asked for by a game whose courses name them (Riviera, Los Angeles: southern magnolia and American
  // sweetgum, named by Golf Digest as part of the course's planting; Torrey Pines, San Diego: a Leyland
  // cypress). Wearing other species' pictures until their own are made (scans.ts).

  // UF/IFAS ST-371 (Magnolia grandiflora): 60–80 ft tall, 30–40 ft spread; a dense pyramidal to oval
  // evergreen, branched low (to the ground when open-grown); thick glossy leaves 13–25 cm long, rusty felt
  // beneath; big white fragrant flowers late spring into summer; smooth grey to light brown bark, finely scaly
  // with age.
  southernMagnolia: {
    name: "Southern magnolia",
    latin: "Magnolia grandiflora",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU291dGhlcm4gbWFnbm9saWEiLCJwIjowLCJ0ZiI6MiwibGMiOiIjMmM0YTI0IiwiYmMiOiIjN2E3NTZkIiwidHQiOlswLjcyLDAuOTIsMC40XSwic3MiOiJTb3V0aGVybiBtYWdub2xpYSIsImciOlsxNy43OTMsMzQsMTM3LjUsMSwwLjQzLDAuNTExLDAuMDM4LDAuNzkyLDAuNjIyLDAuNDgsMC4xNzMsMC4xOTMsMC4yNzgsMC41NTIsMC44ODUsMC44NDQsNDkuMDQ0LDE0LDAuMjg3LDIuMjI3LDIuNTMxLDAuNjcyLDAuNjAyLDAuMywwLjkyLDIsMywwLDE4LDAuMTUsMC4xLDAuNzk0LDAuNzE0LDY1LjExMyw5LDAsMC42MTksMC43MjEsMS44NzEsMC42NjgsMS41MjEsMSwwLDAsMCwwLDAsMC41NDYsMC42MDJdfQ",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown: UF/IFAS's 30–40 ft on 60–80 ft (0.19–0.33), wider on a lawn
    // [est. to 0.42]. Base: branched to the ground in the open, a few metres clear when limbed up [est.].
    crownRatio: [0.18, 0.42],
    baseRatio: [0, 0.25],
    // Height: 60–80 ft cultivated (UF/IFAS), to about 30 m wild [est. range].
    heightRange: [12, 30],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 6,
    crownBase: 1.2,
    trunkRadius: 0.38,
    shape: "conical",
    crownPeak: 0.28,
    crownRound: 2.4,
    lobes: 0.25,
    foliageDepth: 0.45,
    openness: 0.08,
    stems: 1,
    forkShare: 0.25,
    fork: 0.65,
    forkSpread: 0.2,
    forkStems: 2,
    branchAngle: 50,
    branchAngleSpread: 14,
    bend: 0.05,
    crooked: 0.35,
    leader: 0.7,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    buttress: 0.3,
    boleStubs: 0.3,
    scaffolds: 9,
    limbAngle: [40, 80],
    limbCurve: 10,
    limbCurveBack: -6,
    zigzag: 10,
    leafKind: "broad",
    clumpSize: 1.6,
    clumpSpread: 0.3,
    leafColor: "#2c4a24",
    leafVariation: 0.16,
    treeVariation: 0.15,
    throughTint: [0.72, 0.92, 0.4],
    barkColor: "#7a756d",
    barkPale: 0.1,
    stiffness: 0.8,
  },

  // UF/IFAS ST-358 (Liquidambar styraciflua): 60–75 ft tall, 40–50 ft spread; pyramidal while young on a
  // strong central leader, oval to rounded with age; star-shaped leaves of five to seven pointed lobes, 10–18 cm,
  // glossy, turning red, purple, orange and yellow late in autumn; grey-brown bark deeply furrowed into narrow
  // corky ridges.
  americanSweetgum: {
    name: "American sweetgum",
    latin: "Liquidambar styraciflua",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQW1lcmljYW4gc3dlZXRndW0iLCJwIjowLCJ0ZiI6MiwibGMiOiIjM2Y2YTJlIiwiYmMiOiIjNWU1NzRmIiwidHQiOlswLjgyLDEsMC40NV0sInNzIjoiQW1lcmljYW4gc3dlZXRndW0iLCJnIjpbMjIuODU1LDM0LDEzNy41LDEsMC40MywwLjU0LDAuMDA5LDAuODA2LDAuMzUyLDAuNTM0LDAuMTczLDAuMywwLjIzNywwLjUxNiwwLjkzNiwwLjI4LDQ2LjI1LDE0LDAuMjQ2LDIuMzA5LDMuMDcsMC41OTEsMC40MzgsMC40LDAuNTczLDIsMywwLDE0LDAuMTUsMC4wNCwwLjkyOCwwLjQwOSw4MCw5LDAsMC41OTIsMC42MjYsMS4zNjIsMC43NDMsMS40OCwxLDAsMCwwLDAsMCwwLjU0LDAuNTkxXX0",
    regions: ["california"],
    // Real crowns: pyramidal and narrow in a stand to UF/IFAS's 40–50 ft on 60–75 ft open-grown (0.27–0.42)
    // [est. range]. Base: a few metres clear open-grown, half the height in a stand [est.].
    crownRatio: [0.15, 0.42],
    baseRatio: [0.1, 0.5],
    // Height: 60–75 ft cultivated (UF/IFAS), to 35–40 m in its native forests [est.].
    heightRange: [18, 40],
    architecture: "broadleaf",
    height: 20,
    crownRadius: 6.5,
    crownBase: 3,
    trunkRadius: 0.42,
    shape: "conical",
    crownPeak: 0.3,
    crownRound: 2,
    lobes: 0.25,
    foliageDepth: 0.35,
    openness: 0.22,
    stems: 1,
    forkShare: 0.15,
    fork: 0.8,
    forkSpread: 0.2,
    forkStems: 2,
    branchAngle: 50,
    branchAngleSpread: 14,
    bend: 0.05,
    crooked: 0.3,
    leader: 0.85,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    buttress: 0.4,
    boleStubs: 0.4,
    scaffolds: 10,
    limbAngle: [45, 80],
    limbCurve: 4,
    limbCurveBack: -4,
    zigzag: 10,
    leafKind: "broad",
    clumpSize: 1.5,
    clumpSpread: 0.3,
    leafColor: "#3f6a2e",
    leafVariation: 0.2,
    treeVariation: 0.22,
    throughTint: [0.82, 1.0, 0.45],
    barkColor: "#5e574f",
    barkPale: 0.04,
    stiffness: 0.65,
  },

  // RHS (× Cuprocyparis leylandii): over 12 m, 4–8 m across, columnar to narrowly conical and very dense, fast
  // (often a metre a year); flattened sprays of dark grey-green scale leaves; reddish-brown, shallowly fissured,
  // stringy bark. Monterey cypress × Nootka cypress.
  leylandCypress: {
    name: "Leyland cypress",
    latin: "× Cuprocyparis leylandii",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTGV5bGFuZCBjeXByZXNzIiwicCI6MywidGYiOjYsImxjIjoiIzM0NGUzMCIsImJjIjoiIzZmNTI0NCIsInR0IjpbMC43MiwwLjkyLDAuNDVdLCJzcyI6IkxleWxhbmQgY3lwcmVzcyIsImciOlsyMi40LDM0LDEzNy41LDMsMC42MiwwLjUzNCwwLjAxNiwwLjkzMiwwLjU0NCwwLjQ2OSwwLjE1MSwwLjM3MywwLjEyLDAuMzYsMC45NDYsMC43ODMsNDAsMTAsMC4xMjMsMi4zMDMsMy4zNTQsMC42MzQsMC42MzcsMC41LDAuNzgsMSw0LDAuMywyOCwwLjIyLDAuMDgsMC45OCwwLjc0LDc2LjkyOSwyLDAuNDMsMC41MTgsMC40NjgsMS44MDksMC44MjIsMS40MjUsMSwwLDAuMDQsMCwwLDAsMC42NzgsMC42MTVdfQ",
    regions: ["great-britain", "california"],
    // Real crowns: columnar in a hedge-like row to RHS's 4–8 m across open-grown, about 0.1–0.25 of its
    // height [est.]. Base: feathered to the ground unless limbed up [est.].
    crownRatio: [0.1, 0.25],
    baseRatio: [0, 0.2],
    // Height: commonly 20–35 m, records over 40 m [est.].
    heightRange: [15, 40],
    architecture: "conifer",
    height: 20,
    crownRadius: 3.2,
    crownBase: 0.5,
    trunkRadius: 0.4,
    shape: "conical",
    foliageDepth: 0.55,
    openness: 0.05,
    stems: 1,
    branchAngle: 55,
    branchAngleSpread: 10,
    bend: -0.1,
    crooked: 0.15,
    leader: 0.9,
    whorl: 3,
    whorlsPerMetre: 3.2,
    branchiness: 0.95,
    limbAngle: [35, 75],
    limbCurve: -10,
    limbCurveBack: 20,
    sprayHang: 0.3,
    buttress: 0.5,
    leafKind: "small",
    clumpSize: 1,
    clumpSpread: 0.28,
    leafColor: "#344e30",
    leafVariation: 0.15,
    treeVariation: 0.12,
    throughTint: [0.72, 0.92, 0.45],
    barkColor: "#6f5244",
    barkPale: 0.08,
    stiffness: 0.75,
  },
};

/** Every species: the starters, then the regional ones. */
export const ALL_SPECIES: readonly TreeSpecies[] = [...STARTER_SPECIES, ...Object.values(MORE_SPECIES)];

/** A copy to change, that changes no one else's. */
export function cloneSpecies(s: TreeSpecies): TreeSpecies {
  return {
    ...s,
    throughTint: [...s.throughTint],
    ...(s.limbAngle ? { limbAngle: [s.limbAngle[0], s.limbAngle[1]] as [number, number] } : {}),
    ...(s.stemRange ? { stemRange: [s.stemRange[0], s.stemRange[1]] as [number, number] } : {}),
    ...(s.leafColors ? { leafColors: [...s.leafColors] } : {}),
    ...(s.regions ? { regions: [...s.regions] } : {}),
    ...(s.crownRatio ? { crownRatio: [s.crownRatio[0], s.crownRatio[1]] as [number, number] } : {}),
    ...(s.baseRatio ? { baseRatio: [s.baseRatio[0], s.baseRatio[1]] as [number, number] } : {}),
    ...(s.heightRange ? { heightRange: [s.heightRange[0], s.heightRange[1]] as [number, number] } : {}),
  };
}

/** What is wrong with a species, if anything: a list of plain sentences, empty when it is sound. */
export function checkSpecies(s: TreeSpecies): string[] {
  const out: string[] = [];
  if (!(s.height > 0)) out.push("height must be above 0");
  if (!(s.crownRadius > 0)) out.push("crownRadius must be above 0");
  if (!(s.crownBase >= 0 && s.crownBase < s.height)) out.push("crownBase must be from 0 to under height");
  if (!(s.trunkRadius > 0)) out.push("trunkRadius must be above 0");
  if (!(s.stems >= 1)) out.push("stems must be 1 or more");
  if (s.architecture === "conifer" && !(s.whorl >= 1 && s.whorlsPerMetre > 0)) out.push("a conifer needs whorl and whorlsPerMetre");
  if (s.architecture === "palm" && !(s.whorl >= 3)) out.push("a palm needs whorl (its fronds) of 3 or more");
  if (s.weep !== undefined && !(s.weep >= 0 && s.weep <= 1)) out.push("weep must be 0..1");
  if (s.dna !== undefined && !/^CDNA1-[A-Za-z0-9_-]{16,}$/.test(s.dna)) out.push("dna must be a CDNA1-... genotype string");
  if (s.palmLeaf !== undefined && !["feather", "fan"].includes(s.palmLeaf)) out.push("palmLeaf must be feather or fan");
  if (s.pruning !== undefined && !["natural", "skirt", "skinned", "pineapple"].includes(s.pruning)) out.push("pruning must be natural, skirt, skinned or pineapple");
  for (const k of ["plumose", "skirt"] as const) if (s[k] !== undefined && !((s[k] as number) >= 0 && (s[k] as number) <= 1)) out.push(`${k} must be 0..1`);
  for (const k of ["frondWidth", "fanDroop"] as const) if (s[k] !== undefined && !((s[k] as number) >= 0.3 && (s[k] as number) <= 2)) out.push(`${k} must be 0.3..2`);
  if (s.deadColor !== undefined && !/^#[0-9a-f]{6}$/i.test(s.deadColor)) out.push("deadColor must be a hex colour like #a88f68");
  if (s.crownPeak !== undefined && !(s.crownPeak >= 0 && s.crownPeak <= 0.95)) out.push("crownPeak must be 0..0.95");
  if (s.crownRound !== undefined && !(s.crownRound >= 0.8 && s.crownRound <= 8)) out.push("crownRound must be 0.8..8");
  if (s.lobes !== undefined && !(s.lobes >= 0 && s.lobes <= 1)) out.push("lobes must be 0..1");
  if (s.scaffolds !== undefined && !(Number.isInteger(s.scaffolds) && s.scaffolds >= 0 && s.scaffolds <= 12)) out.push("scaffolds must be a whole number 0..12");
  if (s.forkStems !== undefined && !(Number.isInteger(s.forkStems) && s.forkStems >= 1 && s.forkStems <= 4)) out.push("forkStems must be a whole number 1..4");
  if (s.forkSplits !== undefined && !(Number.isInteger(s.forkSplits) && s.forkSplits >= 0 && s.forkSplits <= 3)) out.push("forkSplits must be a whole number 0..3");
  if (s.forkStemsMost !== undefined && !(Number.isInteger(s.forkStemsMost) && s.forkStemsMost >= (s.forkStems ?? 2) && s.forkStemsMost <= 4)) out.push("forkStemsMost must be a whole number from forkStems to 4");
  if (s.forkSpread !== undefined && !(s.forkSpread >= 0 && s.forkSpread <= 1)) out.push("forkSpread must be 0..1");
  if (s.stemRange !== undefined && !(s.stemRange.length === 2 && s.stemRange.every((n) => Number.isInteger(n) && n >= 2 && n <= 4) && s.stemRange[0] <= s.stemRange[1])) out.push("stemRange must be [least, most], whole numbers 2..4");
  if ((s.forkShare ?? 0) + (s.stemShare ?? 0) > 1) out.push("forkShare and stemShare together must be 1 or less");
  if (s.shed !== undefined && !(s.shed >= 0 && s.shed <= 1)) out.push("shed must be 0..1");
  if (s.boleStubs !== undefined && !(s.boleStubs >= 0 && s.boleStubs <= 1)) out.push("boleStubs must be 0..1");
  if (s.limbAngle !== undefined && !(s.limbAngle.length === 2 && s.limbAngle.every((a) => a >= 0 && a <= 175))) out.push("limbAngle must be [top, base], each 0..175 degrees");
  for (const k of ["limbCurve", "limbCurveBack"] as const) if (s[k] !== undefined && !(Math.abs(s[k] as number) <= 180)) out.push(`${k} must be -180..180 degrees`);
  if (s.zigzag !== undefined && !(s.zigzag >= 0 && s.zigzag <= 60)) out.push("zigzag must be 0..60 degrees");
  if (s.lean !== undefined && !(s.lean >= 0 && s.lean <= 35)) out.push("lean must be 0..35 degrees");
  if (s.zigzagRun !== undefined && !(s.zigzagRun >= 0 && s.zigzagRun <= 5)) out.push("zigzagRun must be 0..5 m");
  if (s.shootFlushes !== undefined && s.shootFlushes !== "single" && s.shootFlushes !== "multiple") out.push("shootFlushes must be single or multiple");
  if (s.phyllotaxis !== undefined && !["spiral", "opposite", "distichous"].includes(s.phyllotaxis)) out.push("phyllotaxis must be spiral, opposite or distichous");
  for (const k of ["sprayHang", "canopyLift", "pads", "clusters", "buttress", "fork", "forkShare", "stemShare"] as const) if (s[k] !== undefined && !((s[k] as number) >= 0 && (s[k] as number) <= 1)) out.push(`${k} must be 0..1`);
  if (!(s.clumpSize > 0)) out.push("clumpSize must be above 0");
  if (!LEAF_KIND_ROWS.includes(s.leafKind)) out.push(`leafKind must be one of ${LEAF_KIND_ROWS.join(", ")}`);
  for (const k of ["foliageDepth", "openness", "leader", "branchiness", "crooked", "leafVariation", "treeVariation", "barkPale", "stiffness", "clumpSpread"] as const) {
    if (!(s[k] >= 0 && s[k] <= 1)) out.push(`${k} must be 0..1`);
  }
  if (!(s.bend >= -1 && s.bend <= 1)) out.push("bend must be -1..1");
  if (s.crownRatio !== undefined && !(s.crownRatio.length === 2 && s.crownRatio[0] > 0 && s.crownRatio[0] < s.crownRatio[1] && s.crownRatio[1] <= 1.5)) out.push("crownRatio must be [least, most], above 0 and to 1.5, the least under the most");
  if (s.baseRatio !== undefined && !(s.baseRatio.length === 2 && s.baseRatio[0] >= 0 && s.baseRatio[0] < s.baseRatio[1] && s.baseRatio[1] < 1)) out.push("baseRatio must be [least, most], from 0 to under 1, the least under the most");
  if (s.heightRange !== undefined && !(s.heightRange.length === 2 && s.heightRange[0] > 0 && s.heightRange[0] < s.heightRange[1] && s.heightRange[1] <= 150)) out.push("heightRange must be [typical, most] in metres, above 0 and to 150, the typical under the most");
  if (s.regions && !s.regions.every((r) => REGION_ROWS.includes(r))) out.push(`regions must be from ${REGION_ROWS.join(", ")}`);
  if (s.leafColors && !s.leafColors.every((c) => /^#[0-9a-f]{6}$/i.test(c))) out.push("leafColors must be hex colours like #5b7f3a");
  return out;
}
