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
 * Where a species is commonly planted on golf courses, by region: coastal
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
 * wider than it is tall, a plane's full oval, a park eucalyptus between its vase and a Californian park's tall blue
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiT2FrIiwicCI6MCwidGYiOjAsImxjIjoiIzQ3NjUyZSIsImJjIjoiIzYzNWM1MiIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6Ik9hayIsImciOlsxOC40MDgsMjQsMTM3LjUsMywwLjQyLDAuMzcxLDAuMDU2LDAuMzk0LDAuNjgsMC42NCwwLjE2LDAuNTYsMC41NiwwLjY0LDAuNjkxLDAuOTEsNTIuNSwxNSwxLDIuNTUsMy40LDAuNjQsMC42MiwwLjk2LDAuNDU5LDQsMywwLjA4LDEyLjUsMC4xOCwwLDAuMzcsMC4xMyw5NSw5LDAsMC43NCwwLjg1LDAuNjQsMC43MiwxLjcyLDEsMCwwLjc0NSwwLjE1LDAsMCwwLjYwOSwwLjgyOSwwLDAuMTMsMCwwLDAuMTA3LDAuODYsMC44MywwLDAsNzcsNSwwLjczNSwwLjUxLDAuOTQsMTkuMTcyLDAuMDgxLDEsMC4wNSwwLDAuNCwwLDAsMC45NjEsMC4yMiwwLDAsNy43NTIsMC44MiwxLDAuOTUzLDAuMjc4LDEsMC41MSwxLDAuMTk3LDAuOSwwLjkzLDAuNzUsMC45NCwwLjEzLDAuNTcsMC45NiwwLjg2LDAuODcsMC44MywwLjksMC41OCwwLjczLDAuMDAxLDEsMSwwLjk3LDEsMC45MiwwLjhdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUGxhbmUiLCJwIjowLCJ0ZiI6MiwibGMiOiIjNUM3NTM2IiwiYmMiOiIjYzJiNTk4IiwidHQiOlswLjksMSwwLjQ1XSwic3MiOiJQbGFuZSIsImciOlsxOC44NywzNCwxMzcuNSwyLDAuNCwwLjQ2LDAuMDQyLDAuNDAzLDAuNTgsMC42NCwwLjIsMC40NiwwLjQyLDAuNTgsMC43ODEsMC43Miw0My43NDQsMTIsMC41OCwyLjIyLDUsMC42NiwwLjU2LDAuNzgsMC4yLDEsMiwwLDE2LDAuMjIsMC42MiwwLjgyLDAuMTcsNjIsOSwwLDAuNDYsMS40NCwxLjIxNCwwLjc2LDAuNjUsMSwwLDAuNDQsMCwwLDAuNjgsMC41NjgsMC42MzMsMCwwLjEzLDAsMCwwLDAsMC43NCwwLDAsMzgsNiwwLjcsMC42MiwwLjkyLDE5LjQ0LDAuMDc4LDAuNzYsMC4wOCwwLDAuMDgsMC4xNSwwLDAuODYsMC4wNjMsMC4yNDksMCw1Ljk2LDAuNzYsMC4zNSwwLjk2LDAuNDIsMCwwLDAsMCwwLDAsMCwwLjgyLDAuMTgsMC40NCwwLjc0LDAuODQsMC44MiwwLjgsMC41LDAuNTYsMC43MiwwLDEsMC45NSwwLjk0LDAuOTQsMC45OSwwLjg4LDAsMC4xNiwwLDAuMzgsMC41NiwwLDAuNjIsMC4xLDAsMCwwLDAuNzgsMCwwLjk0XX0",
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
    leafColor: "#5C7536",
    leafVariation: 0.25,
    treeVariation: 0.2,
    throughTint: [0.9, 1.0, 0.45],
    barkColor: "#c2b598",
    barkPale: 0.45,
    stiffness: 0.7,
  },
  // Set against the owner's reference pictures: an open-grown blue gum, "broadly rounded" (secondary, in
  // docs/MORPHOLOGY.md), its bole a metre and more through, short, stout and straight, forked at a fifth to a quarter of
  // the height into two (at times three) unequal stems that rise steeply and part all the way up; a few thinner limbs
  // leave low and wide. (Three alike stems that closed in again above stood like a lyre; the plan is `planLeaders` of
  // scaffold.ts, "few".) Few have more than one stem from the ground: the pictures show none. Its crown from 5.4 m (an
  // open-grown live crown of 0.6–0.8), widest near halfway up and broad-shouldered, fuller (open 0.4, its bunches less
  // apart).
  {
    name: "Eucalyptus",
    latin: "Eucalyptus globulus",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRXVjYWx5cHR1cyIsInAiOjAsInRmIjozLCJsYyI6IiM2QzdBNTUiLCJiYyI6IiNlZmUzY2MiLCJ0dCI6WzEuMSwxLDAuNV0sInNzIjoiRXVjYWx5cHR1cyIsImciOlsyNC40LDMwLDEzNy41LDIsMC4zNCwwLjQyLDAuMjgsMC43MiwwLjYsMC43NiwwLjI0LDAuMywwLjI4LDAuNTgsMC43MTIsMC4zNiwxOCwxMywwLjQ4LDIuMzQsMy4xLDAuNTYsMC40NiwwLjU4LDAuNDg3LDEsMywwLjg4LDE4LDAuODYsMC44OCwwLjgyNiwwLjIsMjYsNCwwLjI0LDAuOTYsMC4yMiwwLjg4LDAuNjQsMS43MiwxLDAuMTQsMC4wNCwwLjYsMSwwLDAuNDA3LDAuNDkyLDAuMDA3LDAuMTksMC42NiwwLjc4LDAuMTMsMC43LDAuNjgsMCwwLDQ2LDIsMC4wOCwwLjk4LDAuNTYsMjUsMC4wNDIsMC41MiwwLjA0LDAsMC42MiwwLjMyLDAsMC44OCwwLjU4LDAuMjg2LDAuNDYsNS4yLDAuNzgsMC45LDAuNzQsMCwwLDAuOTQsMC4yMiwwLjQyLDAsMC40NiwwLDAuNCwwLjIsMC41NCwwLjUyLDAsMC4yOCwwLjc0LDAuODQsMC41NiwwLjc2LDAuMSwwLjk4LDAuOSwwLjkyLDAuODgsMC45OSwwLjg2LDAuMjQsMC42MiwwLjA4LDAuNTQsMC4wNiwwLjU0LDAuNzgsMC45MiwwLDAsMCwwLjQ4LDAuMjgsMC44OF19",
    regions: ["california"],
    // Real crowns, stand-grown to open-grown (docs/MORPHOLOGY.md): TALLO's 10–18 m lower quartile;
    // open-grown 0.20–0.35 [est.]. Base: live crown 0.6–0.8 open-grown, 0.25–0.40 in groves [est.].
    crownRatio: [0.08, 0.34],
    baseRatio: [0.2, 0.75],
    // Height (docs/MORPHOLOGY.md): 30–55 m typical, to 70 m (EUCLID); planted in California 30–50 m.
    heightRange: [30, 70],
    architecture: "broadleaf",
    height: 24,
    crownRadius: 7.4,
    crownBase: 5.4,
    trunkRadius: 0.72,
    shape: "hemispherical",
    crownPeak: 0.46,
    crownRound: 2.5,
    lobes: 0.65,
    foliageDepth: 0.3,
    openness: 0.64,
    stems: 1,
    forkShare: 0.72,
    fork: 0.68,
    forkSpread: 0.26,
    forkStems: 2,
    stemShare: 0.1,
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
    lean: 1,
    canopyLift: 0.6,
    clusters: 0.65,
    leafKind: "narrow",
    clumpSize: 1.82,
    clumpSpread: 0.45,
    leafColor: "#6C7A55",
    leafVariation: 0.3,
    treeVariation: 0.3,
    throughTint: [1.1, 1.0, 0.5],
    barkColor: "#efe3cc",
    barkPale: 0.88,
    stiffness: 0.55,
  },
  {
    name: "Spruce",
    latin: "Picea abies",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzJmNGQzNSIsImJjIjoiIzRlNDIzOSIsInR0IjpbMC43LDAuOSwwLjVdLCJzcyI6IlNwcnVjZSIsImciOlsyMC40NzksMzQsMTM3LjUsNSwwLjA1LDAuNTIsMCwwLjk0LDAuMjIsMC41NiwwLjI0LDAuMDMsMC4wNCwwLjMyLDEsMC44OCw1My43NSw4LDAuMDgsMi4yNiwzLjgsMC42NCwwLjc0LDAuNTUsMC43MzksMSw0LDAuNjE5LDMuNCwwLjI0LDAsMC45NSwwLjc0LDEwOS40ODEsMiwwLDAuMTgsMC42MiwxLjksMC45LDEuNiwxLDAsMC4xMywwLDAsMCwwLjYzMSwwLjYxNCwwLDAuMDUsMCwwLDAsMCwwLDAsMCw0MiwxMCwwLDAsMCwwLDAuMDQ2LDAsMCwwLDAuMzYsMC4yODcsMCwwLDAsMC4wOSwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMC40MiwwLDAsMCwxLDAsMCwwLDAuOTgsMC42LDAsMCwwLDAsMC40MiwwLDAuNjgsMC40MiwwLjY4LDAuNTgsMC44NCwwLjgyLDAsMC43NiwwLDEsMCwwLDAsMC4yLDAsMCwwLDEsMC40XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2NvdHMgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiM1NDZiNDgiLCJiYyI6IiNhODY0M2MiLCJ0dCI6WzAuOCwwLjk1LDAuNV0sInNzIjoiU2NvdHMgcGluZSIsImciOlsxOC44NywzMiwxMzcuNSw0LDAuMTYsMC40OCwwLDAuNDQsMC43OCwwLjc2LDAuMiwwLjU2LDAuMzIsMC41NiwwLjcyLDAuNzA1LDQ4LDE1LDAuNzYsMi4xNiw1LjIsMC42NiwwLjI1MywwLjM1LDAuMTYsNSwzLDAsNy41LDAuMDgsMC41MiwwLjg3NCwwLjQyLDgyLDksMCwwLjgyLDAuNjYsMS4yOCwwLjc4LDEuMDUsMSwwLDAuNjgsMC40OCw2LDEuMDUsMC43MiwwLjc0LDAsMC40MiwwLDAsMC4xNCwwLjgsMC44LDAsMCw0MCw1LDAuNTQsMC43MiwwLjc2LDE5LjQ0LDAuMDUyLDAuODIsMCwwLDAuNzYsMCwwLDAsMCwwLDAsNS41LDAuMzIsMC45NCwwLjcyLDAuNjYsMCwwLDAsMC40MSwwLDAuNjYsMCwwLjg0LDAuMiwwLjM4LDAuNjYsMC43OCwwLjgyLDAuODQsMC42OCwwLjQyLDAuNjIsMC4wNSwwLjk2LDAuOSwwLjkyLDAuOTIsMC45OSwwLjM0LDAuMzYsMC41NCwwLjI4LDAuNjgsMC4yLDAsMC42NiwwLjU4LDAsMCwwLDAuOCwwLDAuOTgsMCwwLDAsMCwwLDAsMCwwLDAsMV19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2hydWIiLCJwIjowLCJ0ZiI6NywibGMiOiIjNGY2ZTNiIiwiYmMiOiIjNWE0ZDQyIiwidHQiOlswLjg1LDEsMC41XSwic3MiOiJTaHJ1YiIsImciOlsyLjQ1LDE5LDEzNy41LDIsMC43OTksMC4yMzIsMCwwLjI0LDAuODIsMC41NzksMC4wOTgsMC42NCwwLjU2LDAuNzIsMC42NCwwLjM1Myw0MiwxMi45NCwwLjQ5MiwyLjA2LDIuNCwwLjUzNywwLjM5NywwLjE4LDAuODI1LDEsNCwwLDUsMC4xNSwwLDAuMzYsMC4wOCw2OCw5LDAsMC4xNiwwLjc2OSwwLjg3MywwLjcyMSwxLjYsMTIsMC44NiwwLjI0LDAsMCwwLDAuNTU2LDAuNTM3LDAsMC4wMjUsMC42MiwwLjcsMCwwLDAsMCwwLDM0LDYsMC43MiwwLDAsMCwwLDAuNCwwLDAsMC41NiwwLDAsMC42NCwwLjE4LDAuNTQsMCwwLDAsMC4yNiwwLDAuNTUsMCwwLDAsMCwwLDAsMCwwLjQsMC4yLDAuMzgsMC4zLDAsMCwwLjY4LDAsMCwwLDAsMSwwLjcyLDAuNjgsMC45LDAuOTksMC42LDAuMjgsMC43MiwwLjQsMC4zMiwwLjMyLDAsMC41OCwwLjQyLDAuMiwwLDAsMC42OCwwLDAuODQsMCwwLDAsMjMwXX0",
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
    stems: 12,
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
 * More species, by the same regions (`Region`), keyed by a short id. Each row's size is a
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmVlY2giLCJwIjowLCJ0ZiI6MSwibGMiOiIjNGU3MzMwIiwiYmMiOiIjOWE5OTkwIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiQmVlY2giLCJnIjpbMTguMzYsMzAsMTM3LjUsMiwwLjQ4LDAuNDgsMCwwLjQyLDAuNTgsMC42MiwwLjE4LDAuNTIsMC40NCwwLjUyLDAuNzIsMC40LDQ0LDEyLDAuMywyLjA4LDQuMywwLjY2LDAuNTgsMC44NDMsMC44MzQsMSwxLDAuMSw5LDAuMTQsMC4xLDAuODQsMC4xMSw5MCw5LDAsMC43OCwxLjIyLDEuMjYsMC43NCwxLjgsMSwwLDAuMzQsMC4yLDAsMCwwLjQ0LDAuNDgsMC4wMDQsMC4xLDAsMCwwLDAsMC43MiwwLDAsNjgsOSwwLjU4LDAuNjYsMC44LDE4LjkxLDAuMDgyLDAuMzgsMC4wOCwwLDAuNjQsMC42NTIsMC44NDMsMC44LDAuMjg3LDAsMCwzLjYsMC42NSwwLjU2LDAuODgsMCwwLDAuMzg2LDAuODUsMC4xMywwLDAuOSwwLDAuNTYsMC4xOCwwLDAuNDYsMC43OCwwLjcyLDAuNjQsMC41OCwwLjcyLDAuNjgsMC4wOCwwLjk4LDAuOSwwLjk1LDAuOSwwLjk5LDAuNiwwLDAuNjIsMC40NiwwLjE0LDAuNDgsMCwwLjcyLDAuNjIsMCwwLDAsMC44NiwwLDAuOTQsMC43XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2lsdmVyIGJpcmNoIiwicCI6MCwidGYiOjEsImxjIjoiIzczOTQ0MCIsImJjIjoiI2RjZDljZiIsInR0IjpbMC45NSwxLDAuNV0sInNzIjoiU2lsdmVyIGJpcmNoIiwiZyI6WzE4LjM2LDI4LDEzNy41LDEsMC41NSwwLjQ1LDAsMC42OCwwLjQ4LDAuNjQsMC4yLDAuNDgsMC4yOCwwLjU4LDAuODQsMC4yMDMsMzgsMTIsMC40MiwyLjE4LDIuOCwwLjYyLDAuNDgsMC42LDAuMjQsMSwzLDAuNzgsNS41LDAuNTIsMC45NiwwLjg0LDAuMjQsNDgsMywxLjM4LDAuMjIsMC40NiwxLjE4LDAuNDgsMS42NCwxLDAuMDU0LDAuMTQsMC4xLDAsMC43MiwwLjUsMC40NCwwLDAuMjQsMCwwLDAsMCwwLDAsMCw0Miw4LDAuMjgsMC44NCwwLDE4LjkxLDAuMDU2LDAuNDgsMC4wOCwwLDAuMSwwLDAsMCwwLDAsMC4xMDIsMy4yLDAuODUsMCwwLDAuNjgsMCwwLDAsMC4yNSwwLDAuNDgsMCwwLjY4LDAuMjQsMC40NiwwLjYyLDAuODgsMC43OCwwLjY4LDAuNSwwLjcsMC44MiwwLjA4LDAuOTIsMC45LDAuODgsMC45LDAuOTksMC41OCwwLjgyLDAuMiwwLjcsMC44LDAuNDgsMC44NCwwLjYyLDAuMzQsMCwwLDAsMC43NCwwLDAuNDIsMCwwLDAsMCwwLDAsMCwwLDAsMSwwLDE4LDAsMTgsMC4xOF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2sgYWxkZXIiLCJwIjowLCJ0ZiI6MSwibGMiOiIjM2Q2MTJiIiwiYmMiOiIjNDMzZDM4IiwidHQiOlswLjgsMSwwLjQ1XSwic3MiOiJCbGFjayBhbGRlciIsImciOlsxNS4zLDMzLDEzNy41LDEsMC40OTMsMC40NjEsMCwwLjc4LDAuMjQ1LDAuNjQzLDAuMTg0LDAuMjg4LDAuMjUxLDAuNTA5LDAuOTM5LDAuMzA3LDUwLDEyLDAuMjYyLDIuMzE5LDMuMDE2LDAuNTY0LDAuNDE4LDAuNjUsMC40NTgsMywzLDAuMDQ5LDksMC4xNSwwLDAuOTM3LDAuMTksNzIsOSwwLDAuMTYsMC42NiwxLjI1LDAuNzYxLDEuNzIsMSwwLjA0NSwwLDAsMCwwLDAuNTQ0LDAuNTg2LDAsMC4xNCwwLjY4LDAuNzgsMCwwLDAsMCwwLDU2LDksMC4yOCwwLjgyLDAsMTUuNzYsMC4wNTIsMC4zMiwwLjA2LDAsMC42LDAuMzQsMC40LDAuOTQsMC4xNiwwLjU0LDAuODQ4LDAsMCwwLjU2LDAsMCwwLDAsMC4wOCwwLjE5LDAsMC41NiwwLDAuNCwwLDAsMC40MiwwLjg4LDAsMC41OCwwLjYyLDAsMCwwLDAuOTgsMC43OCwwLjcsMC44OCwwLjk5LDAuNDIsMC45MiwwLjgyLDAuMjIsMC4yNiwwLjQ4LDAsMC42OCwwLjQyLDAsMCwwLDAuODYsMCwwLjkyLDAuNywwLDAsMCwwLDAsMCwwLDAsMCwwLDMyXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTG9tYmFyZHkgcG9wbGFyIiwicCI6MCwidGYiOjEsImxjIjoiIzZhOGEzZSIsImJjIjoiIzZhNjI1OCIsInR0IjpbMC45LDEsMC40NV0sInNzIjoiTG9tYmFyZHkgcG9wbGFyIiwiZyI6WzIyLjQ0LDI2LDEzNy41LDEsMC42OCwwLjM0LDAsMC44NCwwLjI0LDAuNTUsMC4yMiwwLjEsMC44NSwwLjM1LDAuOTUsMC4wNCwxNiw1LDAuMTIsMi4zOCwyLjgsMC42OCwwLjc0LDAuNjgsMC41MiwxLDQsMC4wNSw4LDAuMTQsMC4xLDAuOTYsMC45MSwyMCw5LDAsMC4yOCwwLjMsMS45OTksMC43OCwxLjgsMSwwLDAuMDQsMCwwLDAsMC4zMiwwLjM0LDAsMC4wNCwwLjksMCwwLDAsMCwwLDAsNDQsMTAsMCwwLDAsMjMuMTEsMC4wNjYsMCwwLDAsMC41NCwwLDAsMCwwLDAuMTgsMCwwLDAsMC45NiwwLDAsMCwwLDAuMDYyLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjUyLDAsMCwwLDAsMCwwLjksMCwwLjk2LDAuMTQsMCwwLDAsMCwwLjU0LDAsMC42MiwwLjM0LDAsMCwwLjg0LDAuNzgsMC44OCwwLjk0XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VlcGluZyB3aWxsb3ciLCJwIjowLCJ0ZiI6MywibGMiOiIjYWViZjM0IiwiYmMiOiIjNjY1YTRjIiwidHQiOlsxLDEuMDUsMC40Ml0sInNzIjoiV2VlcGluZyB3aWxsb3ciLCJnIjpbMTEuMjIsMjgsMTM3LjUsMiwwLjQ4LDAuNDgsMCwwLjQ0LDAuNTYsMC42LDAuMTYsMC41NiwwLjU0LDAuNTIsMC43MiwwLjIwOSw1OCwxNCwwLjYyLDIuMDgsMy40LDAuNjgsMC40OCwwLjU1MSwwLjM4LDEsMywwLjk1LDEyLDAuODgsMCwwLjcyLDAuMTYsODQsMywxLjY1LDAuMTgsMS41LDEuMSwwLjMyLDEuNDIsMSwwLDAuNTYsMCwxMCwxLDAuMzQsMC4zLDAsMC4xNiwwLDAsMCwwLDAsMCwwLDM4LDYsMC44NCwwLjQyLDAsMTEuNTYsMC4wNDIsMC43MiwwLDAsMC40OCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAuNTYsMCwwLDAsMCwwLDAsMCwwLjc2LDAuMiwwLjQyLDAuNjIsMC43MiwwLDAuNzgsMC42MiwwLDAsMCwxLDAsMCwwLjksMC45OSwwLjU2LDAuMDgsMC4zLDAuNTgsMC43MiwwLjMyLDAuMzgsMC43NiwwLjY0LDAsMCwwLDAuOCwwLDAuODJdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSGF3dGhvcm4iLCJwIjowLCJ0ZiI6NywibGMiOiIjNDg2OTJlIiwiYmMiOiIjNTQ0OTQwIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiSGF3dGhvcm4iLCJnIjpbNi4xMiwyNiwxMzcuNSwyLDAuNTgsMC4yOCwwLDAuMzYsMC40NCwwLjY0LDAuMDYsMC40OCwwLjYyLDAuNTYsMC40NiwwLjM4LDQ0LDE2LDAuNzgsMi4yNCwyLDAuNjQsMC40NCwwLjM2LDAuNDcsMywzLDAuMSw1LDAuMTQsMCwwLjQzNCwwLjE5LDcyLDksMCwwLjQyMSwwLjc4LDEuMTgsMC43NCwxLjQ0LDEsMCwwLjE4LDAsNSwwLDAuNjQsMC42NiwwLDAuMTksMCwwLDAsMC44MiwwLjcxNCwwLDAuMTE4LDYwLDcsMC4xNSwwLjQ4LDAuODgsMCwwLjA2OCwwLjYsMC4xLDAsMC41MiwwLjEyNCwwLDAuNzgsMC40LDAuMTE0LDAuMTkyLDEuNSwwLjcyLDAuOTQsMC4zNSwwLDAsMCwwLjMsMC4yNSwwLDAuNywwLDAuODA2LDAuMTYsMCwwLDAuNSwwLjYsMC41LDAsMC45LDAuNzIsMC4xLDEsMC45MiwwLjkyLDAuOSwwLjk4LDAuNCwwLDAuNjc4LDAuMDg1LDAuMzUsMC4zNiwwLDAuNjgsMC41NCwwLDAsMCwwLjc2LDAsMC45MiwwLDAsMCwwLDAuNSwwLDAsMCwwLDAsMCwwLDY1XX0",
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
    lean: 5,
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiR29yc2UiLCJwIjowLCJ0ZiI6NywibGMiOiIjNDE1NzJjIiwiYmMiOiIjNWE0YTNhIiwidHQiOlswLjc1LDAuOTUsMC40NV0sInNzIjoiR29yc2UiLCJnIjpbMS41OCwxOCwxMzcuNSwzLDAuOCwwLjE4LDAsMC4yNywwLjY1LDAuNjUsMC4xLDAuNSwwLjA2LDAuNjQsMC42NjEsMC4xNiwzNSwxNSwwLjQ2OSwyLjI4LDIuMiwwLjYyLDAuMzQsMC4xMiwwLjg4MiwxLDQsMC4wNSw1LjUsMC4xMiwwLDAuMzYsMC4wOCw4Nyw5LDAsMC4yOCwwLjcsMC44NCwwLjcyLDEuOCwxMiwwLjk0LDAuMDYsMCwwLDEuMTUsMC43NzUsMC43MzEsMCwwLjAyNSwwLDAsMCwwLDAsMCwwLDMyLDcsMC44OCwwLDAsMCwwLDAuNSwwLDAsMC45MiwwLDAsMC42MiwwLjI0LDAuNDEsMC4zNCwwLDAsMC4yNCwwLDAuMzYsMCwwLDAsMCwwLDAsMCwwLjc2LDAsMCwwLjU2LDAsMCwwLjY4LDAsMCwwLDAsMSwwLDAsMC44NCwwLjk5LDAuNzIsMC4yNCwwLjc4LDAsMC40MiwwLjM0LDAsMC41LDAuMzgsMCwwLDAsMC42LDAsMC45NiwwLDAsMCwxMzBdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2l0a2Egc3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzNlNWY1MiIsImJjIjoiIzZiNWY1NyIsInR0IjpbMC43LDAuOSwwLjU1XSwic3MiOiJTaXRrYSBzcHJ1Y2UiLCJnIjpbMjkuNjE1LDM0LDEzNy41LDUsMC4wNSwwLjUyLDAsMC45NSwwLjIyLDAuNTYsMC4yNCwwLjAzLDAuMDQsMC4zMiwwLjk4LDAuODgsNzYuMjUsOCwwLjA4LDIuMjYsMy44LDAuNjQsMC43NCwwLjU1LDAuNzgsNSw0LDAuNzIsMy40LDAuMjQsMCwwLjk2LDAuNzQsMTAwLDIsMCwwLjE4LDAuNDY3LDIuMDk2LDAuOSwxLjY4LDEsMCwwLjA0LDAsMCwwLDAuNjM3LDAuNjM5LDAsMC4wNjEsMCwwLDAsMCwwLDAsMCw0NiwxMCwwLDAsMCwwLDAuMDQ2LDAsMCwwLDAuMzgsMCwwLDAsMCwwLjU2LDAuNDIsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjM1LDAsMCwwLDEsMCwwLDAsMC45OCwwLjc1LDAsMCwwLDAsMC40NiwwLDAuNzIsMC40NiwwLjc0LDAuNTQsMC45LDAuODgsMCwwLjg0LDAsMSwwLDAsMCwwLjI1LDAsMCwwLDAsMC41XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ29yc2ljYW4gcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiMzNTRkMzIiLCJiYyI6IiM2ZTY1NWQiLCJ0dCI6WzAuNywwLjksMC41XSwic3MiOiJDb3JzaWNhbiBwaW5lIiwiZyI6WzE4LjM2LDM0LDEzNy41LDQsMC4wMiwwLjUwMiwwLDAuODQsMC4zMzUsMC41MDMsMC4xMTgsMC4wMiwwLjEyLDAuNDA4LDAuOTQ3LDAuNzI3LDU4Ljc1LDE1LDAuMzYsMi4yOTIsNS4yLDAuNjIzLDAuNTE4LDAuNywwLjQ1NSw1LDQsMCw5LjUsMC4xNSwwLjI1LDAuOSwwLjYyLDkwLDksMCwwLjgyLDAuODgsMS42NjEsMC44NiwxLjM0LDEsMCwwLjU0LDAsMCwwLDAuODE0LDAuNzg5LDAsMC40LDAsMCwwLDAsMCwwLDAsNDQsNywwLDAsMCwxOC45MSwwLjA1NiwwLDAsMCwwLjE4LDAsMCwwLDAsMC41NiwwLjQyLDAsMCwwLjcyLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMC41NCwwLDAsMCwxLDAsMCwwLDAuOTksMC44MiwwLDAsMCwwLjcyLDAuMTQsMCwwLjY4LDAuNDYsMC4zNCwwLjk0LDAuOCwwLjgyLDAsMC4xOF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRG91Z2xhcyBmaXIiLCJwIjozLCJ0ZiI6NSwibGMiOiIjNDE1ZTM4IiwiYmMiOiIjNWU0NjM2IiwidHQiOlswLjcsMC45LDAuNV0sInNzIjoiRG91Z2xhcyBmaXIiLCJnIjpbMzEuMjYxLDM0LDEzNy41LDUsMC4wNiwwLjU4LDAsMC45NCwwLjIsMC41NiwwLjMyLDAuMDQsMC4wNiwwLjMsMC45NiwwLjgyLDc4LDEyLDAuMTIsMi4zNCw0LDAuNjIsMC42NiwwLjU2LDAuNjU3LDUsNCwwLjIyLDMuNiwwLjE0LDAsMC45NSwwLjksOTYsMiwwLDAuMjIsMC41MjcsMi4xOCwwLjg4LDEuNiwxLDAsMC4wNCwwLDAsMCwwLjU2LDAuNjIsMCwwLjEsMCwwLDAsMCwwLDAsMCw0MiwxMCwwLDAsMCwwLDAuMDQ2LDAsMCwwLDAuMzYsMCwwLDAsMCwwLjU2LDAuNDIsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjM4LDAsMCwwLDEsMCwwLDAsMC45OCwwLjgsMCwwLDAsMCwwLjQyLDAsMC42OCwwLjQyLDAuNjgsMC41OCwwLjg0LDAuODIsMCwwLjc2LDAsMSwwLDAsMCwwLjI1LDAsMCwwLDAsMC41XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VzdGVybiByZWQgY2VkYXIiLCJwIjozLCJ0ZiI6NiwibGMiOiIjM2Y1ZTM2IiwiYmMiOiIjODI1ODQyIiwidHQiOlswLjc1LDAuOTUsMC40NV0sInNzIjoiV2VzdGVybiByZWQgY2VkYXIiLCJnIjpbMjAuNCwyOCwxMzcuNSw1LDAuNTgsMC4zOCwwLDAuOTQsMC4yNCwwLjQ4LDAuMjQsMC4wNiwwLjE0LDAuMzYsMC45NCwwLjg2Nyw2OC40MDgsOCwwLjE2LDIuNCwyLjgsMC41MiwwLjU2LDAuODIsMC43NjgsMiw1LDAuNjgyLDksMC40MiwwLjEsMC45NSwwLjY0NSw5OS4yOSwzLDAsMC4zMiwwLjU5OSwyLjE1LDAuODIsMS42LDEsMCwwLjA0LDAsMCwwLDAuNTQsMC42LDAsMC4wNSwwLDAsMCwwLDAsMCwwLDQyLDEwLDAsMCwwLDIxLjAxLDAuMDUsMCwwLDAsMC41OCwwLDAsMCwwLDAuMDIxLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMC45OCwwLjExMSwwLDAsMCwwLDAuNDIsMCwwLjY4LDAuNDIsMC44LDAuNTgsMC44NCwwLjgyLDAsMC45LDAsMSwwLDAsMCwxLDAuNF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTW9udGVyZXkgY3lwcmVzcyIsInAiOjAsInRmIjo2LCJsYyI6IiMyZDQ3MjkiLCJiYyI6IiM2NTVjNTIiLCJ0dCI6WzAuNywwLjksMC40NV0sInNzIjoiTW9udGVyZXkgY3lwcmVzcyIsImciOlsxMi4yNCwyOSwxMzcuNSwyLDAuNDQsMC4zMiwwLDAuNDc5LDAuNjIsMC43NCwwLjE2LDAuNDQsMC40MiwwLjYyLDAuNjYxLDAuODgsNTIuNSwxMiwwLjgyLDIuMjgsMy42LDAuNjQsMC41NCwwLjUyLDAuMzU0LDEsMywwLjA4LDYsMC4xMiwwLjEsMC43MywwLjIsMTAwLDksMCwwLjgyLDEuNSwwLjgyLDAuNzgsMS4yNCwxLDAsMC44NiwwLjgsMTYsMS40OCwwLjg2LDAuODYsMCwwLjE4LDAsMCwwLDAsMC40LDAsMCw0Miw1LDAuODgsMC4zNiwwLDEyLjYxLDAuMDg4LDAuODgsMCwwLDAuOTgsMCwwLDAsMCwwLDAsMCwwLjUsMC44NCwwLjk2LDAuNzQsMCwwLDAsMCwwLDAsMCwwLjg2LDAuMjIsMC4zMiwwLjc2LDAuOCwwLDAuODYsMCwwLjM1LDAsMCwxLDAsMC40OCwwLjk0LDAuOTksMC40MiwwLjE0LDAuNjIsMC4wOCwwLjg0LDAuMjIsMCwwLjcsMC42OCwwLDAsMCwwLjgyLDAsMV19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTW9udGVyZXkgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiMzNTU4MjYiLCJiYyI6IiMzZTM3MzIiLCJ0dCI6WzAuNzUsMC45NSwwLjQ1XSwic3MiOiJNb250ZXJleSBwaW5lIiwiZyI6WzIwLjQsMzQsMTM3LjUsNCwwLjIyLDAuNTM5LDAuMDI5LDAuMzc2LDAuNzU0LDAuNjU1LDAuMjIyLDAuNTkyLDAuNjAyLDAuNjkxLDAuNjgxLDAuNTE0LDU2LDE4LDAuNzIsMi4wNjEsNS4yLDAuNjcyLDAuNDg1LDAuNSwwLjI4LDEsMywwLDEyLDAuMTUsMC4xLDAuOCwwLjIyLDkwLDksMCwwLjg4LDEuMDQsMS4yMzIsMC43NzYsMC45NiwxLDAsMC4xOCwwLDgsMC45LDAuODYsMC44NiwwLDAuMiwwLDAsMC4xNCwwLjgsMC44MiwwLDAsNDgsNywwLjY0LDAuNTYsMCwyMS4wMSwwLjA3MiwwLjc4LDAsMCwwLjI2LDAsMCwwLDAsMCwwLDAsMCwwLjYyLDAuOTYsMC41OCwwLDAsMCwwLjI1LDAsMC44MiwwLDAuOCwwLjIyLDAuMzgsMC43LDAuNzgsMCwwLjgyLDAsMCwwLDAsMSwwLjkyLDAuNzgsMC45MiwwLjk5LDAuNzIsMC40LDAuNDIsMC4xMiwwLjU2LDAuMzgsMCwwLjcyLDAuNjQsMCwwLDAsMC44MiwwLDAuOThdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiVG9ycmV5IHBpbmUiLCJwIjozLCJ0ZiI6NCwibGMiOiIjNzI4MjYyIiwiYmMiOiIjNzY2MDRmIiwidHQiOlswLjg1LDAuOTUsMC41NV0sInNzIjoiVG9ycmV5IHBpbmUiLCJnIjpbMTIuMjQsMjksMTM3LjUsNCwwLjIxMiwwLjQxOCwwLDAuMzQ0LDAuNzkzLDAuODQ3LDAuMTA0LDAuNjIsMC42NDEsMC42MDYsMC42NTcsMC44LDcwLDIwLDAuNzIsMi4wNiw1LjIsMC42NDUsMC40MjIsMC40MTIsMC40NzUsMSw0LDAuMTIsMjUsMC4xNSwwLjIsMC43OSwwLjI2LDEwMiw5LDAsMC44NjUsMS4xOCwxLjEyMiwwLjc5NCwxLjcyLDEsMCwwLjU0LDAsMjAsMS4zNSwwLjg2LDAuODYsMC4wMTEsMC4yNCwwLDAsMCwwLDAuNTYsMCwwLDQwLDUsMC42OCwwLjQ0LDAuODQsMTIuNjEsMC4wNzMsMC44LDAuMDYsMC4wMTYsMC40OCwwLDAsMC43MiwwLjE4LDAsMC4xMDYsNS4wNCwwLjQ4LDAuNjYxLDAuMzYsMC43NCwwLDAsMCwwLjMxLDAsMC44OCwwLDAuODIsMC4yMiwwLjM2LDAuNzIsMC43OCwwLjcsMC44NCwwLjYxOCwwLjQ4LDAuNzIsMC4wOCwwLjk4LDAuOTIsMC45LDAuOTIsMC45OSwwLjU0LDAuMTgsMC4zNiwwLjE0LDAuODQsMC4xOCwwLDAsMCwwLDAsMCwwLjgsMCwwLjg4XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQWxlcHBvIHBpbmUiLCJwIjozLCJ0ZiI6NCwibGMiOiIjNmQ4MTU5IiwiYmMiOiIjOWU5NjhjIiwidHQiOlswLjgsMC45NSwwLjU1XSwic3MiOiJBbGVwcG8gcGluZSIsImciOlsxNS4zLDMzLDEzNy41LDQsMC4zMzIsMC40NTYsMCwwLjQ0LDAuNjI4LDAuNzQ5LDAuMTYyLDAuNSwwLjU1MiwwLjY0LDAuNzg3LDAuOCw0OC43NSwxOCwwLjY5NywyLjEzOSw1LjIsMC42NDUsMC41NzcsMC4yNSwwLjE2OCwxLDQsMCw4LjUsMC4xNSwwLjM4LDAuODYyLDAuMzQsODYsOSwwLDAuODAzLDAuODIsMS4zOTYsMC43OTQsMS4xNCwxLDAsMC40OCwwLDE4LDEuMTgsMC44NiwwLjg2LDAsMC4zMiwwLDAsMCwwLDAsMCwwLDM4LDUsMC42MiwwLjQ4LDAuNzYsMTUuNzYsMC4wNTYsMC44MiwwLjA0LDAsMC4yMiwwLDAsMCwwLDAsMC4zNTcsNiwwLDAuNzIsMCwwLjcyLDAsMCwwLDAuMzUsMCwwLjY4LDAsMC44NCwwLjIyLDAuMzYsMC42OCwwLjc2LDAuMzYsMC44NCwwLjcsMCwwLDAuMDQsMC45OCwwLjksMCwwLjkyLDAuOTksMC43LDAuMzQsMC40MiwwLjA4LDAuNzYsMC4xOCwwLDAuNjYsMC41NCwwLDAsMCwwLjgsMCwwLjgyXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3RvbmUgcGluZSIsInAiOjMsInRmIjo0LCJsYyI6IiM0MjYzMmIiLCJiYyI6IiM3ZTUyMzgiLCJ0dCI6WzAuOCwwLjk1LDAuNV0sInNzIjoiU3RvbmUgcGluZSIsImciOlsxNSwzMiwxMzcuNSwzLDAuMywwLjQ0LDAsMC4yOCwwLjgyLDAuOCwwLjA4LDAuNDgsMC42OCwwLjYyLDAuNjQsMC43Miw1MiwxMiwwLjU2LDIuNDgsNi40LDAuNjYsMC42MiwwLjY4LDAuNTQsMSw3LDAsMTQsMC4wNiwwLjMsMC43NywwLjM2LDg2LDksMCwwLjksMS4yOCwwLjc0LDAuOCwxLjgsMSwwLDAuODgsMC42NCwwLDAsMC43NCwwLjc2LDAuMDUsMC4zNiwwLjY1LDAuOCwwLjE0LDAuODQsMC44LDAsMCw1Niw3LDAuNiwwLjY4LDAuODQsMTUuMywwLjA3MiwwLjU0LDAuMDQsMCwwLjQ4LDAsMCwwLjksMC4wNiwwLDAsMCwwLjg4LDAuOTgsMC45OCwwLDAsMC41LDAuOTIsMC4zNiwwLDAuOTIsMCwwLjUyLDAuMTQsMC40NiwwLjQsMCwwLjU4LDAuNjYsMC43NCwwLjYyLDAuNzYsMC4wNCwwLjk2LDAuOTIsMC45MiwwLjg2LDAuOTgsMC4xOCwwLDAuNDIsMC4zMiwwLjMsMC4xOCwwLDAuNjgsMC43LDAsMCwwLDAuODUsMCwxXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ29hc3QgbGl2ZSBvYWsiLCJwIjowLCJ0ZiI6MCwibGMiOiIjMzY1MDJjIiwiYmMiOiIjNzY3MjZiIiwidHQiOlswLjgsMC45NSwwLjQ1XSwic3MiOiJDb2FzdCBsaXZlIG9hayIsImciOlsxMi4yNCwyOSwxMzcuNSwyLDAuMzUsMC4zMSwwLDAuNDEsMC43NiwwLjY2LDAuMjIsMC41OCwwLjU1LDAuNTgsMC42NCwwLjcsNDgsMTgsMC43OCwyLjE0LDQuMiwwLjU2LDAuNDYsMC44NSwwLjM4NSwxLDMsMC4xMiw2LjIsMC4xNiwwLjE1LDAuNzc3LDAuMTYsNzgsOSwwLDAuNDIsMS40MiwwLjk1NSwwLjcsMS41MiwxLDAuMDI3LDAuMjgsMC4yMiwwLDAsMC43NCwwLjc1MiwwLjAwNCwwLjE2LDAsMCwwLjEyLDAuODIsMC44OCwwLDAsNjYsOCwwLjU2LDAuNjA4LDAuODgsMTIuNjEsMC4wOTIsMC41OCwwLDAsMC41NiwwLjM1LDAuNDUsMC44NCwwLjE2LDAuMTQxLDAsNS41LDAuNzYsMC45OCwwLjc2LDAsMCwwLjQyLDAuODgsMC4xNywwLDAuOTIsMCwwLjY4LDAuMTYsMC41LDAuNjgsMC44LDAuOCwwLjcyLDAuNzIsMC41NCwwLjcyLDAsMSwwLjksMC45MiwwLjg4LDAuOTksMC40NSwwLDAuNTgsMC4zNiwwLjE4LDAuNCwwLDAuNzgsMC43MiwwLDAsMCwwLjg0LDAsMC45OCwwLDAsMCwwLDAuN119",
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
  // trunks; Virginia Tech Dendrology: 40–100 ft. Crooked and open, pale mottled bark; common in Californian parks.
  // Set against the owner's reference pictures and docs/MORPHOLOGY.md: open, rounded and irregular (VT), 20 m
  // across on 15 m (spread 10–25 m), its bone-white limbs showing between patchy light grey-green masses
  // (#7A8A5A at 50–150 m): few branches, their leaves in smaller bunches apart. Its trunk leans 20 degrees at
  // its foot ("often leaning", MORPHOLOGY.md) and turns up into its crown, forking at 2.4 m when it forks.
  californiaSycamore: {
    name: "California sycamore",
    latin: "Platanus racemosa",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ2FsaWZvcm5pYSBzeWNhbW9yZSIsInAiOjAsInRmIjoyLCJsYyI6IiM2ZDg0NDgiLCJiYyI6IiNjZmM3YjQiLCJ0dCI6WzAuOSwxLDAuNV0sInNzIjoiQ2FsaWZvcm5pYSBzeWNhbW9yZSIsImciOlsxNS4zLDMzLDEzNy41LDEsMC4zNCwwLjM4LDAsMC40MSwwLjYyLDAuNzgsMC4yNiwwLjU0LDAuMzYsMC42NiwwLjY0NywwLjM2LDQ3LjUsMjAsMC44MiwyLjMsMy44LDAuNTgsMC40OCwwLjgyLDAuMjMxLDEsMywwLjE2LDE4LDAuMjQsMC44LDAuNzgsMC4wOCwxMDUsOSwwLDAuNTYsMS41LDAuOTM2LDAuNzIsMS44LDEsMC4wNjgsMC41LDAuMiwyMiwxLjYsMC42NjMsMC42MzQsMCwwLjA4LDAsMCwwLjEzLDAuOCwwLjg0LDAsMCw0Niw1LDAuOTIsMC4zNCwwLjgyLDE1Ljc2LDAuMDc1LDAuOSwwLDAsMC40OCwwLDAsMCwwLDAsMCw2LDAsMCwwLDAuNzgsMCwwLDAsMC4yMSwwLDAuODIsMCwwLjksMC4yMiwwLjMsMC44LDAuOCwwLjQ4LDAuODgsMC43MiwwLDAsMCwwLjk2LDAuODgsMC40MiwwLjk0LDAuOTksMC42LDAuMSwwLjI4LDAuMjYsMC45MiwwLjM2LDAsMC43MiwwLjc0LDAsMCwwLDAuODIsMCwwLjc2XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3VnYXIgbWFwbGUiLCJwIjoxLCJ0ZiI6MiwibGMiOiIjNTU3YTM1IiwiYmMiOiIjNmE2MjU4IiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiU3VnYXIgbWFwbGUiLCJnIjpbMjAuNCwzNCw5MCwyLDAuMzgsMC4zNDEsMCwwLjU3MiwwLjUyLDAuNTYsMC4yLDAuMzIsMC4zOCwwLjUyLDAuNzczLDAuMzQsMzgsMTIsMC4yNTEsMi4zNCwzLjQsMC42NiwwLjQ5OCwwLjc1LDAuNjIzLDEsMywwLjE0LDEzLDAuMiwwLDAuODM5LDAuMTYsNjIsOSwwLDAuMzQsMC43MiwxLjIyMywwLjc2LDEuOCwxLDAsMC4xODEsMCwwLDAsMC41NDksMC42MjUsMCwwLjE2LDAuNywwLjc0LDAsMCwwLjc0LDAsMCw1OCw4LDAuMywwLjY4LDAuNzIsMjEuMDEsMC4wNjQsMC4yNCwwLjA3LDAuMDk2LDAuNTQsMC4zNSwwLjQ1LDAuOCwwLjE0LDAuNSwwLjQ5MSw2LjY0LDAuNzYsMC45NiwwLjc4LDAsMCwwLjQyLDAuODgsMC4xNywwLDAuNjgsMCwwLjQsMC4xNiwwLDAuNDIsMC44LDAuNjQsMC41NCwwLjYyLDAuNTIsMC43NCwwLjEsMC45OCwwLjksMC45LDAuODYsMC45OSwwLjMsMCwwLjY0LDAuMywwLjM2LDAuNTYsMCwwLjcyLDAuNTYsMCwwLDAsMC44NiwwLDAuOTYsMC43XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUmVkIG9hayIsInAiOjAsInRmIjowLCJsYyI6IiM1Njc4M2EiLCJiYyI6IiM2YzY2NWQiLCJ0dCI6WzAuODUsMSwwLjQ1XSwic3MiOiJSZWQgb2FrIiwiZyI6WzIwLjQsMzQsMTM3LjUsMSwwLjQyLDAuNTIsMCwwLjY4MiwwLjY4LDAuNjQsMC4xNiwwLjU2LDAuNTYsMC42NCwwLjgsMC43NCwyNy4zOCwxNSwwLjY2LDIuMDgsNC45LDAuNjQsMC42MiwwLjgyLDAuNTUsMywzLDAuMDgsMTIuNSwwLjE4LDAuMSwwLjg1OCwwLjE3LDY4LDksMCwwLjc0LDAuOTUxLDEuMTY2LDAuNzIsMS44LDEsMCwwLjU2LDAuMSwwLDAsMC41NTUsMC42MiwwLDAuMTcsMCwwLDAsMCwwLjc2LDAsMCwzNiw3LDAuNjYsMC40OCwwLjgyLDIxLjAxLDAuMDcyLDAuNjUsMC4wNywwLDAuNTQsMC4zNSwwLjQ1LDAuODYsMC4xNiwwLjM1MSwwLDYsMC43OCwwLjc2LDAuOCwwLDAsMC40NCwwLjg4LDAsMCwwLDAsMC43NiwwLjE1LDAuNTIsMC43MiwwLjc2LDAuODIsMC43NSwwLjcyLDAuNTYsMC43MiwwLjA4LDEsMC44OCwwLjkyLDAuOSwwLjk5LDAuNDIsMCwwLjYyLDAuMjYsMC4zNiwwLjU0LDAsMC43MiwwLjc0LDAsMCwwLDAuODQsMCwwLjk2XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRWFzdGVybiB3aGl0ZSBwaW5lIiwicCI6MywidGYiOjQsImxjIjoiIzQ4Njg1NSIsImJjIjoiIzVhNTU1MCIsInR0IjpbMC43NSwwLjk1LDAuNTVdLCJzcyI6IkVhc3Rlcm4gd2hpdGUgcGluZSIsImciOlsyMi40NCwzNCwxMzcuNSw0LDAuMDUsMC41NiwwLjAyNywwLjg0LDAuNDYsMC42NDgsMC4yMzEsMC4xNCwwLjEyLDAuMzYsMC44NjUsMC43OCw3MS4xMiwxMCwwLjI0NiwyLjIyNCw1LjIsMC42NDUsMC41MzksMC43LDAuNDE4LDEsNCwwLDgsMC4xNSwwLDAuOSwwLjc0LDEwMy4xMTgsOSwwLDAuODIsMC45OCwxLjU2LDAuOTA5LDEuMjYsMSwwLDAuMDQsMCwwLDAsMC44MTksMC43OCwwLDAuMTUsMCwwLDAsMCwwLDAsMCw0NCw2LDAsMCwwLDIzLjExLDAuMDU2LDAsMCwwLDAuMTYsMCwwLDAsMCwwLDAsMCwwLDAuNjgsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjU0LDAsMCwwLDEsMCwwLDAsMC45OSwwLjg4LDAsMCwwLDAuNzgsMC4xMiwwLDAuNjgsMC40NiwwLjQ0LDAuOTgsMC44MiwwLjgyLDAsMC4xNl19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2hpdGUgc3BydWNlIiwicCI6MywidGYiOjUsImxjIjoiIzQ2NjY1OSIsImJjIjoiIzYwNTc1MCIsInR0IjpbMC43LDAuOSwwLjU1XSwic3MiOiJXaGl0ZSBzcHJ1Y2UiLCJnIjpbMTYuMzIsMzQsMTM3LjUsNSwwLjA1LDAuNTIsMCwwLjk2LDAuMjIsMC41NiwwLjI0LDAuMDMsMC4wNCwwLjMyLDAuOTgsMC44OCw3MS4yNSw4LDAuMDgsMi4yNiwzLjgsMC42NCwwLjc0LDAuNTUsMC43OCw1LDQsMC43MiwzLjQsMC4yNCwwLDAuOTgsMC4wOCwxMTAsMiwwLDAuMTgsMC4zNiwyLjA2NSwwLjksMS4zNCwxLDAsMC4wNCwwLDAsMCwwLjYzMSwwLjYwNCwwLDAuMDYsMCwwLDAsMCwwLDAsMCw0NiwxMCwwLDAsMCwxNi44MSwwLjA0NCwwLDAsMCwwLjYsMCwwLDAsMCwwLjU2LDAuNDIsMCwwLDAuOTYsMCwwLDAsMCwwLDAuMDcsMCwwLjM4LDAsMCwwLDAsMCwwLDAsMCwwLjM1LDAsMCwwLDAuOTgsMCwwLDAsMC45OCwwLjYyLDAsMCwwLDAsMC4zOCwwLDAuNTgsMC4wOCwwLjQyLDAuODQsMC43OCwwLjgyLDAsMC45LDAsMCwwLDAsMCwwLjI1LDAsMCwwLDAsMC41XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQXNoIiwicCI6MSwidGYiOjIsImxjIjoiIzVjN2UzYiIsImJjIjoiIzhmOGQ4NSIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6IkFzaCIsImciOlsyMC40LDM0LDkwLDIsMC4zOSwwLjU1NywwLDAuNTM1LDAuNjgyLDAuNjIxLDAuMjE3LDAuNTQsMC40NjUsMC42NiwwLjc2LDAuMzEyLDMzLjc1LDE0LDAuMjMsMi4xMDUsNC4xNSwwLjY0NSwwLjYwMSwwLjU4LDAuMzk5LDEsMywwLDI2LDAuMTUsMC4wNSwwLjgyMywwLjIxLDc1LDksMCwwLjE2LDAuNzgsMS4xMTksMC43NjUsMS43MiwxLDAsMCwwLjIsMCwwLDAuNTgyLDAuNjEsMCwwLjIxLDAsMCwwLDAsMC41OTQsMCwwLDUyLDgsMC4zMiwwLjc0LDAuNzgsMjEuMDEsMC4wNTIsMC4yOCwwLjA3LDAsMC41MiwwLjMyLDAsMC44NCwwLjE4LDAuNzI0LDAuMDQyLDcuMTUsMC42OCwwLDAuNywwLDAsMCwwLDAuMjIsMCwwLjcyLDAsMC40OCwwLjE2LDAsMCwwLjgyLDAuNzI0LDAuNjIsMC40OCwwLjUxNCwwLjc0LDAuMSwwLjk4LDAuOSwwLjg0NCwwLjg2LDAuOTksMC4zNiwwLDAuNjQsMC4xOCwwLjMyLDAuNDgsMCwwLjU4LDAuNDQsMCwwLDAsMC44NCwwLDAuOTJdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3ljYW1vcmUgbWFwbGUiLCJwIjoxLCJ0ZiI6MiwibGMiOiIjNjQ4ZDJkIiwiYmMiOiIjYjU5YTdmIiwidHQiOlswLjk0LDEuMDUsMC40XSwic3MiOiJTeWNhbW9yZSBtYXBsZSIsImciOlsyMC40LDM0LDkwLDIsMC4zOCwwLjM0LDAsMC40ODYsMC41MiwwLjU2LDAuMiwwLjMyLDAuMzgsMC41MiwwLjcwOCwwLjM0LDQyLDE2Ljk4OSwwLjIyLDIuMzQsMy40LDAuNjYsMC41LDAuNzYsMC42NzEsMSwzLDAuMTQsMTMsMC4yLDAuMiwwLjgxOSwwLjIsNjgsOSwwLDAuNzQsMC44MiwwLjgyLDAuNzYsMS4xNiwxLDAsMC4yMiwwLjI2LDAsMCwwLjU0NCwwLjYyLDAsMC4yLDAuNTkzLDAuNjgsMC4xMywwLjgsMC44NiwwLDAsNDgsOCwwLjM4LDAuNjgsMC43NiwyMS4wMSwwLjA3LDAuMjU3LDAuMTYsMC4wOTEsMC41NiwwLjEzMSwwLDAuODgsMC4xLDAsMC41NDksMCwwLjgyLDAuOTYsMC45NCwwLDAsMC41MiwwLjksMC4yMSwwLDAuNzQsMCwwLDAsMCwwLDAuNzIsMC4zLDAuNjgsMC43NiwwLjY4LDAuNzQsMC4wOCwwLjk4LDAuOSwwLjksMC44OCwwLjk5LDAuMzIsMCwwLjYsMC4yOCwwLjE2LDAuMzIsMCwwLjc0LDAuNiwwLDAsMCwwLjg2LDAsMC45NiwwLjddfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2hpdGUgd2lsbG93IiwicCI6MCwidGYiOjMsImxjIjoiIzdjOTQ3MiIsImJjIjoiIzZkNjQ1OCIsInR0IjpbMC45LDEsMC41NV0sInNzIjoiV2hpdGUgd2lsbG93IiwiZyI6WzE4LjM2LDMwLDEzNy41LDIsMC40MywwLjUzMiwwLDAuNTIsMC42NiwwLjU4NSwwLjE3MywwLjU2LDAuNDg0LDAuNjcyLDAuODIzLDAuNDIsMjQsMTEsMC4xMiwyLjI0LDMuMywwLjQ2LDAuMzkzLDAuODYsMC41MDMsMSwzLDAuNSwxMSwwLjUsMCwwLjgxLDAuMjIsNDQsNCwwLjI4LDAuNTQsMC40NiwwLjg2LDAuNzM1LDEuOCwxLDAuMDM2LDAuMDQsMC40NiwwLDAuMjgsMC4zODUsMC40NjUsMCwwLjIsMCwwLDAuMTQsMC42NiwwLjg0LDAsMCw3MCwxMCwwLjIsMC43MiwwLjYsMTguOTEsMC4wNTYsMC4yNCwwLjA3LDAsMC45NiwwLDAsMC44OCwwLjA2LDAsMC4wMjUsNS41LDAuODIsMC42NCwxLDAsMCwwLjUsMC45LDAuMzYsMCwwLjQ0LDAsMC40NCwwLjE0LDAuNDIsMC40MiwwLjgyLDAuMTQsMC41NCwwLjc2LDAuNjYsMC43OCwwLDAuOTgsMC45MiwwLjksMC44OCwwLjk5LDAuMjIsMCwwLjY2LDAuNDIsMC4xMiwwLjUyLDAuMywwLjY4LDAuNTQsMCwwLDAsMC44OCwwLDFdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRXVyb3BlYW4gbGFyY2giLCJwIjozLCJ0ZiI6NSwibGMiOiIjNmU5MTQzIiwiYmMiOiIjNmI1NDQ4IiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiRXVyb3BlYW4gbGFyY2giLCJnIjpbMjYuNTIsMzQsMTM3LjUsNSwwLjE2OCwwLjU2LDAuMDA0LDAuODksMC4yMTMsMC42MjEsMC4xNzEsMC4wMywwLjEyLDAuMzYsMC45NjMsMC44ODgsNTcuNzUsMTIsMC4yMDUsMi4zNDMsMi44OSwwLjY5MiwwLjc5MiwwLjM1NywwLjQ1MSwxLDQsMC42NCw2LjUsMC4yOCwwLDAuOTcyLDAuMSwxMDUsMiwwLDAuMTM0LDEuMDgsMC43OCwwLjg2LDEuOCwxLDAsMCwwLDAsMCwwLjY0OCwwLjYxMiwwLDAuMDgsMCwwLDAsMCwwLDAsMCw0NiwxMCwwLDAsMCwyNy4zMiwwLjA0NCwwLDAsMCwwLjY4LDAuNjY2LDAsMCwwLjAzOSwwLjI3MSwwLDAsMCwwLjU0LDAuNjUsMCwwLDAuMDYxLDAuMDg4LDAuMTUsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjA3LDAsMCwwLDEsMCwwLDAsMC45OSwwLjU1LDAsMCwwLDAsMC40NiwwLDAuNTgsMC40MiwwLjg0LDAuNTYsMC45LDAuODgsMCwwLjc4LDAsMSwwLDAsMCwwLjYsMCwwLDAsMCwwLjNdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU21hbGwtbGVhdmVkIGxpbWUiLCJwIjowLCJ0ZiI6MSwibGMiOiIjNGI2ZTMyIiwiYmMiOiIjNmU2ODVlIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiU21hbGwtbGVhdmVkIGxpbWUiLCJnIjpbMjIuNDQsMzQsMTM3LjUsMSwwLjM1MSwwLjU0NSwwLDAuNzQzLDAuNDQ2LDAuNDE1LDAuMTUxLDAuMzM5LDAuMzAyLDAuNTU3LDAuODcxLDAuMzEyLDI2LjY1NCwxNC43MTUsMC4yMDUsMi4yNTEsMy4zNzYsMC42NzIsMC4zNywwLjc1LDAuNjYsMSwzLDAsNy41LDAuMTUsMC4wNSwwLjg5NiwwLjE4LDgwLDksMCwwLjE2LDAuNDYsMS40NjIsMC43ODIsMS44LDEsMCwwLjE2LDAuMSwwLDAsMC41NDgsMC42MDcsMCwwLjE3LDAuMTI3LDAsMCwwLDAuNzQsMCwwLDY4LDksMC4zMiwwLjc0LDAuNzIsMjMuMTEsMC4wNiwwLjI2LDAuMDksMCwwLjc0LDAuMzUsMC40NSwwLjgsMC4xNCwwLjAzLDAuMDg1LDYuMywwLjc2LDAuNTgsMC44NiwwLDAsMC40MiwwLjg4LDAsMCwwLjYyLDAsMC40MiwwLjE2LDAsMC40NCwwLjgyLDAuNjQsMC41NiwwLjU4LDAuNTIsMC43NCwwLjEsMC45OCwwLjksMC45LDAuODgsMC45OSwwLjIyLDAsMC43OCwwLjM4LDAuMTQsMC42LDAsMC42OCwwLjUyLDAsMCwwLDAuODYsMCwwLjk2LDAuN119",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiV2VzdGVybiBoZW1sb2NrIiwicCI6MywidGYiOjUsImxjIjoiIzQ0NjEzNiIsImJjIjoiIzVhM2QzMCIsInR0IjpbMC43LDAuOSwwLjVdLCJzcyI6Ildlc3Rlcm4gaGVtbG9jayIsImciOlsyOC41NiwzNCwxMzcuNSw0LDAuMTgsMC41NDksMC4wMDcsMC45NCwwLjIzMywwLjUyNiwwLjE2MiwwLjAzLDAuMTIsMC4zNiwwLjk2MywwLjc4LDc2LjUwNiwxMCwwLjE2NCwyLjM0MywyLjg5LDAuNjc1LDAuNzEsMC4zNSwwLjc4LDEsNCwwLjYsMjIsMC4zMDgsMCwwLjk1LDAuNzQsMTE0LDIsMCwwLjE2LDAuNTMzLDIuMDMsMC44NiwxLjYsMSwwLDAuMDE4LDAsMCwwLDAuNjI4LDAuNiwwLDAuMDU0LDAsMCwwLDAsMCwwLDAsNDIsMTAsMCwwLDAsMjkuNDIsMC4wNDYsMCwwLDAsMC41OCwwLDAsMCwwLjE2LDAuNDIsMC4zNiwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjYsMC41NSwwLDAuOTgsMC44NSwwLDAsMCwwLDAuNDIsMCwwLjY4LDAuNDIsMC4xLDAuNTgsMC44NCwwLjgyLDAsMC45LDAsMCwwLDAsMCwxLDAuODVdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUmVkIGFsZGVyIiwicCI6MCwidGYiOjEsImxjIjoiIzRkNmQzOCIsImJjIjoiI2FiYTlhMiIsInR0IjpbMC44LDEsMC40NV0sInNzIjoiUmVkIGFsZGVyIiwiZyI6WzIwLjMsMjgsMTM3LjUsMiwwLjQyLDAuNTM5LDAuMDY4LDAuNywwLjU0LDAuNTgzLDAuMTg0LDAuMywwLjIzNywwLjUxNiwwLjg4LDAuNDQsMzgsMTIsMC4zLDIuMywzLjEsMC41OTEsMC40NjMsMC41MiwwLjQ2NSwzLDMsMC4xMiwxMC41LDAuMjIsMC4xLDAuOTMxLDAuMjQsNzQsOSwwLDAuNTIsMC42NiwwLjk0LDAuNzQzLDEuOCwxLDAuMDM2LDAuMDYsMC4yOCwwLDAsMC41NDksMC41ODEsMCwwLjI0LDAsMCwwLjEzLDAuNzIsMC43OCwwLDAsNjYsMTAsMC4yNiwwLjcyLDAuNywyMC44LDAuMDQ4LDAuMjQsMC4wNiwwLDAuMzYsMCwwLDAuODYsMC4xOCwwLDAsMCwwLjc4LDAuNzgsMC44NCwwLDAsMC40OCwwLjg2LDAuMjUsMCwwLjYsMCwwLjQsMC4xMywwLjM0LDAuNDIsMC44NiwwLjQ2LDAuNTYsMC42LDAuNiwwLjc4LDAuMSwwLjk2LDAuOSwwLjg4LDAuODYsMC45OCwwLjM4LDAuOTQsMC44NCwwLjE4LDAuMjQsMC40NiwwLDAuNTgsMC40NiwwLDAsMCwwLjc2LDAsMC43OCwwLjddfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTm9yd2F5IG1hcGxlIiwicCI6MSwidGYiOjIsImxjIjoiIzUwNzgzNCIsImJjIjoiIzZkNmI2NCIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6Ik5vcndheSBtYXBsZSIsImciOlsxOC4zNiwzNCw5MCwyLDAuMzgsMC4zNCwwLDAuNTMzLDAuNTIsMC41NiwwLjIsMC4zMiwwLjM4LDAuNTIsMC43MzYsMC4zNCw0MCwxMiwwLjIyLDIuMzQsMy40LDAuNjYsMC41LDAuNzUsMC42NTIsMSwzLDAuMTQsMTMsMC4yLDAsMC44MjEsMC4xNyw2Niw5LDAsMC4zNCwwLjc4LDEuMTEzLDAuNzYsMS44LDEsMCwwLjE4LDAsMCwwLDAuNTQ2LDAuNjIsMCwwLjE3LDAuNywwLjc0LDAsMCwwLjcyLDAsMCw1OCw4LDAuMzQsMC42OCwwLjc2LDE4LjkxLDAuMDY2LDAuMjgsMC4wNywwLDAuNTQsMC4zNSwwLjQ1LDAuOCwwLjE0LDAuNSwwLjQsNS45NiwwLjc0LDAuOTYsMC43OCwwLDAsMC40MiwwLjg4LDAuMTgsMCwwLjcyLDAsMC40NCwwLjE4LDAsMC40NCwwLjgsMC42OCwwLjU4LDAuNjIsMC41MiwwLjc0LDAuMSwwLjk4LDAuOSwwLjkyLDAuODgsMC45OSwwLjMsMCwwLjY0LDAuMywwLjM2LDAuNTYsMCwwLjcyLDAuNTgsMCwwLDAsMC44NiwwLDAuOTYsMC43XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSG9ybmJlYW0iLCJwIjowLCJ0ZiI6MSwibGMiOiIjNTQ3NjM4IiwiYmMiOiIjN2Y4MTdjIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiSG9ybmJlYW0iLCJnIjpbMTYuMywzMCwxMzcuNSwyLDAuNDYzLDAuNTA1LDAsMC40MiwwLjcyLDAuNTAzLDAuMTUxLDAuNjUsMC41MzIsMC42OTksMC43MDgsMC42NCw0MiwxMywwLjUsMi4yOCwzLjQsMC42NzIsMC4zOTEsMC44MiwwLjY0MywxLDMsMC4wOCw4LjUsMC4xOCwwLjA1LDAuODEsMC4xNyw4Miw5LDAsMC41OCwxLjEyLDAuNzQsMC44MywxLjgsMSwwLDAuMjQsMC4xOCwwLDAsMC41NTUsMC42NDcsMCwwLjE3LDAuNywwLjc0LDAuMTUsMC44MiwwLjg0LDAsMCw3MCw4LDAuNTIsMC43MiwwLjc4LDE2LjgsMC4wNTYsMC40MiwwLjA2LDAsMC40OCwwLjM1LDAuNDUsMC45LDAuMSwwLjI5MiwwLjQsNC45NCwwLjg0LDAuOTQsMC45MiwwLDAsMC41LDAuOTQsMC4xOSwwLDAuODYsMCwwLjU0LDAuMTUsMC40NCwwLjUsMCwwLjU2LDAuNjQsMC43MiwwLjY4LDAuNzQsMC4xMiwwLjk2LDAuOTIsMC45MiwwLjg4LDAuOTgsMC4yNiwwLDAuNTgsMC4yNiwwLjI4LDAuNDQsMCwwLjY4LDAuNTgsMCwwLDAsMC44NiwwLDAuOTQsMC43XX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQXNwZW4iLCJwIjowLCJ0ZiI6MSwibGMiOiIjNjc4YzQzIiwiYmMiOiIjOWM5ZDhmIiwidHQiOlswLjksMSwwLjVdLCJzcyI6IkFzcGVuIiwiZyI6WzE4LjM2LDM0LDEzNy41LDEsMC40NTIsMC41MTEsMCwwLjY1OSwwLjQxMywwLjYwNiwwLjE4NCwwLjM2OCwwLjMyLDAuNTU3LDAuODc4LDAuMjgsMzIsMTQsMC4zMDUsMi4yNTEsMy4zNzYsMC41MSwwLjQ1OCwwLjU4LDAuNDQsMywzLDAsNiwwLjE1LDAuMTUsMC44NzYsMC40ODksNzQsOSwwLDAuMTYsMC40NiwxLjY1MSwwLjcxLDEuNzIsMSwwLjAzNiwwLDAsMCwwLDAuNTQyLDAuNTUsMCwwLjI3OCwwLjY2LDAuNzgsMCwwLDAsMCwwLDQ4LDEwLDAsMC43NCwwLDE4LjkxLDAuMDQ0LDAuMywwLDAsMC42OCwwLDAsMC43NiwwLjI0LDAuNTQsMC40NiwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAuODIsMCwwLDAuNDgsMCwwLDAsMSwwLjgsMC42OCwwLDAuOTksMC44NCwwLjg2LDAuMTUsMC4xOCwwLjMyLDAuMzgsMCwwLjU4LDAuNDQsMCwwLDAsMC44LDAsMSwwLjcsMCwwLDAsMCwwLDAsMCwwLDAsMCwzOF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2VhIGJ1Y2t0aG9ybiIsInAiOjAsInRmIjo3LCJsYyI6IiM4OTllODgiLCJiYyI6IiM1MjQ4M2UiLCJ0dCI6WzAuOSwxLDAuNTVdLCJzcyI6IlNlYSBidWNrdGhvcm4iLCJnIjpbMy4xNSwyMSwxMzcuNSwzLDAuNTgsMC4yOCwwLDAuMjQsMC40NCwwLjY0LDAuMDYsMC40OCwwLjA1LDAuNTYsMC42NCwwLjM4LDU2LDE4LDAuNzgsMi4yNCwyLjQsMC42NCwwLjQ0LDAuMTcsMC44NzgsMSw0LDAsMTAsMC4xNSwwLDAuMzYsMC4wOCw3MCw5LDAsMC40LDAuNDgsMC44NzMsMC43NCwxLjE4LDEwLDAuOSwwLjA2LDAsMCwwLDAuNTQyLDAuNzM4LDAsMC4wMjUsMC40LDAuNDIsMCwwLDAsMC40LDAsMzIsNywwLjg2LDAsMCwwLDAsMC40NSwwLDAuMywwLjcsMCwwLDAuNTUsMC4yNiwwLjYyLDAuNDgsMCwwLDAuMjYsMCwwLjEsMCwwLDAsMCwwLDAsMCwwLjIsMCwwLDAuMjUsMCwwLDAuNzYsMCwwLDAsMCwxLDAsMCwwLjc4LDAuOTksMC44MiwwLjI0LDAuNzIsMCwwLjQ1LDAuMzgsMCwwLjU2LDAuNCwwLDAsMCwwLjcsMCwwLjkyLDAsMCwwLDE5MCwwLjQ1XX0",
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
    stems: 10,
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiRWxkZXIiLCJwIjoxLCJ0ZiI6NywibGMiOiIjNDY2YjJkIiwiYmMiOiIjOGE4MDZlIiwidHQiOlswLjg1LDEsMC40NV0sInNzIjoiRWxkZXIiLCJnIjpbNC40NCwyNCw5MCwzLDAuNzk5LDAuMjMyLDAsMC4yNCwwLjgyLDAuNTc5LDAuMDk4LDAuNjQsMC41NiwwLjcyLDAuNjQsMC4zNTMsNDIsMTIuOTQsMC40OTIsMi4wNiwyLjQsMC41MzcsMC4zOTcsMC4xLDAuODI1LDEsNCwwLDguOCwwLjE1LDAsMC4zNiwwLjA4LDcwLDksMCwwLjE2LDEsMC44NzMsMC43MjEsMS43Niw5LDAuODYsMC4yNCwwLDAsMC43NCwwLjU1NiwwLjUzNywwLDAuMDI1LDAuNjIsMC43LDAsMCwwLDAsMCwzNCw2LDAuNzIsMCwwLDAsMCwwLjY0LDAsMCwwLjc2LDAsMCwwLjY0LDAuMTgsMC41NCwwLDAsMCwwLjI2LDAsMC41NSwwLDAsMCwwLDAsMCwwLDAuNjYsMC4yLDAuMzgsMC41NCwwLDAsMC42OCwwLDAsMCwwLDEsMC43MiwwLjY4LDAuOSwwLjk5LDAuNiwwLjI4LDAuNzIsMC42MiwwLjMyLDAuMzIsMCwwLjU4LDAuNDIsMCwwLDAsMC42OCwwLDAuODQsMCwwLDAsMTIwXX0",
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
    stems: 9,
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU2NvdGNoIGJyb29tIiwicCI6MCwidGYiOjcsImxjIjoiIzRjNzMyZSIsImJjIjoiIzRiNjAzNiIsInR0IjpbMC44NSwxLDAuNDVdLCJzcyI6IlNjb3RjaCBicm9vbSIsImciOlsxLjc2LDE4LDEzNy41LDIsMC44MTMsMC4xMywwLDAuNDgsMC44MiwwLjUxOCwwLjA4NiwwLjY0LDAuMDYsMC43MiwwLjY4NSwwLjM0NiwyMiwxMiwwLjEyLDIuMDYsMi40LDAuNDU2LDAuNDc4LDAuMSwwLjg2LDEsNCwwLDYsMC4xNSwwLDAuMzYsMC4wOCw0NCw5LDAsMC4xNiwwLjgsMC44NTEsMC42MDIsMS44LDEyLDAuOTIsMC4wNiwwLDAsMC45OCwwLjY2MiwwLjUxNiwwLDAuMDI1LDAuMTAxLDAsMCwwLDAsMCwwLDMwLDcsMC43NiwwLDAsMS44MSwwLDAuMTIsMCwwLjEwNCwwLjg4LDAsMCwwLjcsMC4yMiwwLjI4MiwwLjM0LDAsMCwwLjI2LDAuOTIsMC4zNiwwLDAsMCwwLDAsMCwwLDAuMTUsMCwwLDAuMTIsMCwwLDAuNjQsMCwwLDAsMCwxLDAuNzIsMCwwLjg0LDAuOTksMC44LDAuMjIsMC44MiwwLDAuMSwwLjM0LDAsMC41LDAuMzYsMCwwLDAsMC42NCwwLDAuOTIsMCwwLDAsMTcwXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2t0aG9ybiIsInAiOjAsInRmIjo3LCJsYyI6IiMzYjU5MjkiLCJiYyI6IiMzZDM1MzAiLCJ0dCI6WzAuODUsMSwwLjQ1XSwic3MiOiJCbGFja3Rob3JuIiwiZyI6WzMuMTQsMjEsMTM3LjUsMywwLjU4LDAuMjgsMCwwLjI0LDAuNDQsMC42NCwwLjA2LDAuNDgsMC4wNSwwLjU2LDAuNjQsMC4zOCw2MiwxOCwwLjc4LDIuMjQsMi41LDAuNjQsMC40NCwwLjIsMC44NzgsMSw0LDAuMSw1LjgsMC4xNCwwLDAuMzYsMC4wOCw3NCw5LDAsMC40LDEuMiwwLjg3MywwLjc0LDEuOCwxMCwwLjksMC4wNiwwLDAsMS4xOCwwLjU0MiwwLjczOCwwLDAuMDI1LDAuNCwwLjQyLDAsMCwwLDAuNCwwLDMyLDcsMC44NiwwLDAsMCwwLDAuNiwwLDAuMywwLjg4LDAsMCwwLjU1LDAuMjYsMC42MiwwLjQ4LDAsMCwwLjI2LDAsMC4xLDAsMCwwLDAsMCwwLDAsMC4yNSwwLDAsMC4zLDAsMCwwLjc2LDAsMCwwLDAsMSwwLDAsMC43OCwwLjk5LDAuODIsMC4yNCwwLjcyLDAsMC40NiwwLjM4LDAsMC41NiwwLjQsMCwwLDAsMC43LDAsMC45MiwwLDAsMCwxOTAsMC4zNV19",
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
    stems: 10,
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUm93YW4iLCJwIjowLCJ0ZiI6MiwibGMiOiIjNjM4YTNiIiwiYmMiOiIjYTI5Zjk2IiwidHQiOlswLjkyLDEuMDQsMC40NF0sInNzIjoiUm93YW4iLCJnIjpbMTAuNzEsMjksMTM3LjUsMSwwLjQzMiwwLjQwMywwLDAuNTgsMC42MjgsMC41NDEsMC4wOTcsMC41LDAuNDI3LDAuNjM2LDAuNzU5LDAuMzA1LDM1LjI1LDEyLDAuMjc5LDIuMTM5LDMuOTcsMC41MzcsMC40NjgsMC4yNSwwLjUzOSwxLDMsMCwyNCwwLjE1LDAuMzIsMC44NTMsMC4yNiw2Ni41NDEsOSwwLDAuMTYsMC42LDEuMTYsMC43MjEsMS40ODksMSwwLDAsMCwwLDAsMC41MzksMC41NjIsMCwwLjI2LDAsMCwwLDAsMC42LDAsMCwzNiw3LDAuMiwwLjY0LDAuODIsMTEuMDMsMC4wNDQsMC40NiwwLjAxMiwwLDAuNTIsMCwwLjIyOCwwLjg4LDAuMjgsMCwwLjEzMyw0LjQxLDAuNjQsMC45MiwwLjcyLDAsMCwwLDAsMC4yNywwLDAuNTgsMCwwLjU4LDAuMTgsMCwwLDAsMC44NiwwLjY4LDAsMC40NiwwLjc2LDAuMTIsMC45OCwwLjk1LDAuODgsMC44OCwwLjk4LDAuNDQsMC43NiwwLjIsMCwwLjE2LDAuMzYsMCwwLjYyLDAuNDYsMCwwLDAsMC43NiwwLDAuOV19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3dlZXQgY2hlc3RudXQiLCJwIjowLCJ0ZiI6MSwibGMiOiIjNjI4YjJjIiwiYmMiOiIjODU3NDVmIiwidHQiOlswLjk0LDEuMDYsMC4zOF0sInNzIjoiU3dlZXQgY2hlc3RudXQiLCJnIjpbMjEuNCwzMCwxMzcuNSwyLDAuNDQsMC41NiwwLjAzNCwwLjQyLDAuNzIsMC41NTMsMC4xNjIsMC42NDMsMC41MDMsMC42ODQsMC42OTEsMC42Miw0NywxMywwLjY0LDIuNDIsMy44LDAuNjA3LDAuNDA1LDAuOTIsMC42NjYsMSw0LDAuMTQsMTQuNSwwLjIyLDAuMTIsMC44MDQsMC4yMiw3NSw5LDAsMC43NiwxLjA2LDAuNywwLjY5MywxLjgsMSwwLDAuMywwLjI2LDAsMCwwLjUzOSwwLjYzMywwLDAuMjIsMC43MzQsMC43MiwwLjEzLDAuODIsMC44NiwwLDAsNzQsOCwwLjU0LDAuNjMsMC44NiwyMiwwLjA4OCwwLjYsMC4wNiwwLjA4MSwwLjU0LDAuMzI4LDAsMC45MiwwLjA2LDAuNTIsMC41MzksMCwwLjg2LDAuOTgsMC45NiwwLDAsMC41NiwwLjkyLDAuMjMsMCwwLjgsMCwwLjY2LDAuMTQsMC40OCwwLjYyLDAuODIsMC41OCwwLjcyLDAuODYsMC42OCwwLjc0LDAuMSwwLjk1LDAuOTIsMC45MiwwLjkyLDAuOTYsMC4yLDAsMC42MiwwLjM0LDAuMjIsMC4zOCwwLDAuNzYsMC43MiwwLDAsMCwwLjg2LDAsMC45NV19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmxhY2sgcG9wbGFyIiwicCI6MCwidGYiOjAsImxjIjoiIzZlOTQzNiIsImJjIjoiIzYwNWE1MCIsInR0IjpbMC45NCwxLjA1LDAuNDJdLCJzcyI6IkJsYWNrIHBvcGxhciIsImciOlsyMy40NiwzMiwxMzcuNSwyLDAuNDMyLDAuNTYsMCwwLjQ0LDAuNjk5LDAuNTg5LDAuMjE1LDAuNTUyLDAuNDc2LDAuNjY1LDAuNzE1LDAuMzU0LDQ0LDE3LjU3NCwwLjQyLDIuMDk1LDQuMjA0LDAuNTUzLDAuNDYyLDAuNTgsMC41NywyLDIsMCw5LjUsMC4xNSwwLjA4LDAuODE4LDAuMTYsNzIsOSwwLDAuNzU0LDAuODgsMC45NywwLjcyOCwxLjcyLDEsMCwwLjI4LDAuMTgsOSwwLDAuNTQxLDAuNjA5LDAsMC4xNiwwLjY4LDAuNzgsMCwwLDAsMCwwLDUyLDgsMC40MSwwLjc0LDAsMjQuMTYsMC4wNzIsMC43MiwwLjA3NSwwLDAuNTIsMC4zNCwwLjQsMC43NiwwLjE2LDAuNzkyLDAuNDIsNC41LDAuNjUsMCwwLjcyLDAuNDIsMCwwLDAsMC4xNywwLDAuNzYsMCwwLjgsMC41MiwwLDAuNDUsMC44MiwwLjgyLDAuOCwwLjQ4LDAuNjgsMC42OCwwLjA4LDAuOTgsMC44OCwwLjkyLDAuOSwwLjk5LDAuMzYsMCwwLjY0LDAuMTgsMC4zMiwwLjQ4LDAsMC41OCwwLjQ0LDAsMCwwLDAuODQsMCwwLjkyXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ3JhY2sgd2lsbG93IiwicCI6MCwidGYiOjMsImxjIjoiIzc1OWE0NSIsImJjIjoiIzg1Nzg2MyIsInR0IjpbMC45NCwxLjA1LDAuNDRdLCJzcyI6IkNyYWNrIHdpbGxvdyIsImciOlsxNS4zLDMzLDEzNy41LDIsMC40NCwwLjQ5MywwLDAuNDg2LDAuNjk5LDAuNTM0LDAuMTYyLDAuNTUyLDAuNDA2LDAuNjY3LDAuNzE1LDAuMzYsMzgsMTYuNTYxLDAuNDEsMi4wOTUsNC4yMDQsMC41MSwwLjQ1MSwwLjU1LDAuNTA4LDEsNCwwLjM0LDExLDAuMzQsMC4xLDAuODIsMC4yMSw3NCw5LDAsMC4xNiwwLjg4LDAuOTUyLDAuNzM4LDEuOCwxLDAsMC4wNDcsMCwwLDAuNywwLjM5MywwLjUwNSwwLDAuMiwwLjEyNywwLDAsMCwwLjcsMCwwLjA3MSw2OCw5LDAuNDYsMC43LDAsMTUuNzYsMC4wNiwwLjQ4LDAuMDcsMCwwLjkyLDAsMCwwLjcwNCwwLDAsMC4xMDMsNS41LDAuNzQsMC41NiwwLjg4LDAsMCwwLDAsMC4yMywwLDAuNzgsMCwwLjYyLDAsMCwwLjUsMC44MiwwLjI4LDAuNjgsMC42NiwwLjU2LDAuNzQsMC4wNCwwLjk4LDAuODgsMC44OCwwLjksMC45OSwwLjIyLDAsMC41OCwwLjQsMC40LDAuNSwwLDAuNywwLjU0LDAsMCwwLDAuODYsMCwxXX0",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiSG9sbSBvYWsiLCJwIjowLCJ0ZiI6MSwibGMiOiIjNTA2ODJjIiwiYmMiOiIjNTg1MjQ5IiwidHQiOlswLjksMSwwLjM2XSwic3MiOiJIb2xtIG9hayIsImciOlsxNS44LDMwLDEzNy41LDMsMC4zNSwwLjMxLDAuMDQxLDAuNCwwLjc0LDAuNjYsMC4yMiwwLjU4LDAuNTUsMC41OCwwLjY4OCwwLjYsNDcsMTIsMC43LDIuMzgsMy40LDAuNTYsMC40NiwwLjg0LDAuNTk5LDEsNCwwLjEsNy41LDAuMTgsMC4wOCwwLjgwMSwwLjE1LDc2LDksMCwwLjg2LDEuMDYsMC43MiwwLjcsMS44LDEsMCwwLjI4LDAuMiwwLDAsMC42ODUsMC42MzQsMCwwLjE1LDAuNjQsMC43MiwwLjEyLDAuODQsMC45LDAsMCw3OCw3LDAuMTUsMC42MiwwLjg2LDE2LjQsMC4wNjgsMC42MiwwLjA2LDAsMC42NCwwLDAsMC45MiwwLjA0LDAuNTIsMC41NzgsMCwwLjksMSwwLjQsMCwwLDAuMywwLjEsMC4yMSwwLDAuODQsMCwwLjYyLDAuMTQsMC40NiwwLjU4LDAuNzgsMC42MiwwLjc2LDAuODIsMC43MiwwLjcyLDAuMSwwLjk0LDAuOSwwLjkyLDAuOSwwLjk2LDAuMSwwLDAuNTgsMC4xLDAuMjIsMC40LDAsMC42OCwwLjY2LDAsMCwwLDAuOSwwLDEsMCwwLDAsMCwwLjZdfQ",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU3ViYWxwaW5lIGZpciIsInAiOjMsInRmIjo1LCJsYyI6IiMyZDRjMzgiLCJiYyI6IiM2ZTcwNmMiLCJ0dCI6WzAuNzIsMC45MiwwLjQ1XSwic3MiOiJTdWJhbHBpbmUgZmlyIiwiZyI6WzE5LjM4LDM0LDEzNy41LDYsMC4wMywwLjUxOCwwLDAuOTUsMC4yLDAuNTAzLDAuMTIyLDAuMDIsMC4xMiwwLjM2LDAuOTgsMC43OCw3MS41LDgsMC4xMTMsMi4zNiwyLjgsMC42NzgsMC42NDYsMC41OCwwLjc4LDUsNSwwLDI0LDAuMTUsMC4xLDAuOTYsMC43MTIsMTA4LDIsMCwwLjA0NCwwLjM0LDIuMTUsMC44NiwxLjY4LDEsMCwwLDAsMCwwLDAuNjI0LDAuNTkxLDAsMC4wNjcsMCwwLDAsMCwwLDAsMCw0NiwxMCwwLDAsMCwxOS45NiwwLjA0NiwwLDAsMCwwLjYyLDAsMCwwLjEzOCwwLDAsMC4wMjYsMCwwLDAuOTYsMC4wNDMsMCwwLDAsMCwwLDAsMC4zNCwwLDAsMCwwLDAsMCwwLDAsMC40NiwwLDAsMCwxLDAsMCwwLDAuOTgsMC41LDAsMCwwLDAsMC40NiwwLDAuNzIsMC40NiwwLjc0LDAuNTQsMC45LDAuODgsMCwwLjk0LDAsMCwxXX0",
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

  // Three that are planted in coastal California: southern magnolia, American sweetgum and Leyland cypress.
  // Wearing other species' pictures until their own are made (scans.ts).

  // UF/IFAS ST-371 (Magnolia grandiflora): 60–80 ft tall, 30–40 ft spread; a dense pyramidal to oval
  // evergreen, branched low (to the ground when open-grown); thick glossy leaves 13–25 cm long, rusty felt
  // beneath; big white fragrant flowers late spring into summer; smooth grey to light brown bark, finely scaly
  // with age.
  southernMagnolia: {
    name: "Southern magnolia",
    latin: "Magnolia grandiflora",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiU291dGhlcm4gbWFnbm9saWEiLCJwIjowLCJ0ZiI6MiwibGMiOiIjMmM0YTI0IiwiYmMiOiIjN2E3NTZkIiwidHQiOlswLjcyLDAuOTIsMC40XSwic3MiOiJTb3V0aGVybiBtYWdub2xpYSIsImciOlsxOC4zNiwzNCwxMzcuNSwxLDAuNDMsMC40ODEsMCwwLjc0NiwwLjQzNSwwLjQ4LDAuMTgyLDAuMzYsMC4yNTgsMC41NTIsMC44NDUsMC4yODIsNDIuNSwxNCwwLjI2OCwyLjI1OCwzLjM0LDAuNjcyLDAuNDM4LDAuODQ2LDAuNzk0LDIsMywwLjA3MiwxOCwwLjE1LDAuMSwwLjg5MywwLjMxLDgwLDksMCwwLjI0OCwwLjQ0LDEuMzI2LDAuNzc2LDEuOCwxLDAsMC4yMzgsMCwwLDAsMC41NDYsMC42MDIsMCwwLjEyLDAsMCwwLDAsMC43MiwwLDAuMDI4LDMyLDcsMC40MjcsMC42NiwwLjgsMTguOTEsMC4wNTYsMC4zNCwwLjA3NiwwLDAuNTQsMC42MjEsMC40NSwwLjgsMC4yNDgsMC4wNiwwLDMuMjQsMC43NCwwLjY5NSwwLjc4LDAsMCwwLjQwNiwwLjkzNiwwLDAsMCwwLDAuNDgsMC4xOCwwLDAuNDQsMC43OCwwLjgxMywwLjU4LDAuNTgsMC41OTcsMC43NCwwLjEsMC45OCwwLjksMC44NDQsMC45MTEsMC45OSwwLjM0LDAuNzgsMC42LDAuMjYsMC4zMiwwLjUsMCwwLjY0LDAuNSwwLDAsMCwwLjc4LDAsMC45NF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQW1lcmljYW4gc3dlZXRndW0iLCJwIjowLCJ0ZiI6MCwibGMiOiIjM2Y2YTJlIiwiYmMiOiIjNWU1NzRmIiwidHQiOlswLjgyLDEsMC40NV0sInNzIjoiQW1lcmljYW4gc3dlZXRndW0iLCJnIjpbMjAuNCwzNCwxMzcuNSwxLDAuMzU1LDAuNTYsMCwwLjg0LDAuMzUyLDAuNDY4LDAuMTczLDAuMywwLjI1NSwwLjUxNiwwLjk1OCwwLjI4LDQ4LDE0LDAuMTMyLDIuMzA5LDMuMDcsMC41NDIsMC40MzgsMC43LDAuNTA2LDIsMywwLDEyLjUsMC4xNSwwLjA0LDAuOTI4LDAuMiw3Niw5LDAsMC4yNDgsMC41OCwxLjQ4NSwwLjc1MSwxLjgsMSwwLDAsMCwwLDAsMC41NCwwLjU5MSwwLDAuMTksMC43LDAuNzQsMCwwLDAsMCwwLDYwLDgsMC4zLDAuNzgsMCwyMS4wMSwwLjA1NiwwLjI0LDAuMDUsMCwwLjc0LDAuNCwwLjQ1LDAuNywwLDAuNSwwLjQsMCwwLDAuNTYsMCwwLDAsMCwwLDAsMCwwLDAsMC4zNCwwLDAsMC4zNiwwLjg2LDAsMC41LDAuNTgsMCwwLDAsMSwwLjgyMiwwLjcyLDAuODYsMC45OSwwLjYyLDAuOSwwLjcsMC4yMiwwLjIsMC40NCwwLDAuNjQsMC40MiwwLDAsMCwwLjgsMCwwLjk2LDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwzNF19",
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
    dna: "CDNA1-eyJ2IjoxLCJuIjoiTGV5bGFuZCBjeXByZXNzIiwicCI6MywidGYiOjYsImxjIjoiIzM0NGUzMCIsImJjIjoiIzZmNTI0NCIsInR0IjpbMC43MiwwLjkyLDAuNDVdLCJzcyI6IkxleWxhbmQgY3lwcmVzcyIsImciOlsyMC40LDM0LDEzNy41LDMsMC4wMywwLjUxOCwwLDAuOTUsMC4yLDAuNTAzLDAuMTIyLDAuMDIsMC4xMiwwLjM2LDAuOTgsMC43OCw3MS41LDgsMC4xMTMsMi4zNiwyLjgsMC42NzgsMC42NDYsMC41OCwwLjksNSw3LDAuMzUsMTQsMC4xNSwwLjEsMC45NiwwLjA4LDEwOCwyLDAsMC4wNDQsMC40LDIuMTUsMC44NiwxLjgsMSwwLDAsMCwwLDAsMC42MjQsMC41OTEsMCwwLjAyLDAsMCwwLDAsMCwwLDAsNDYsMTAsMCwwLDAsMjEuMDEsMC4wNDYsMCwwLDAsMC45MiwwLDAsMC4xMzgsMCwwLDAuMDI2LDAsMCwwLjY1LDAuOTYsMCwwLDAsMCwwLDAsMC4zNCwwLDAsMCwwLDAsMCwwLDAsMC40NiwwLDAsMCwxLDAsMCwwLDAuOTksMCwwLDAsMCwwLDAuNTIsMCwwLjcyLDAuNDYsMCwwLDAuOTIsMC44OCwwLjgyLDAuOThdfQ",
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
  // Cal Poly SelecTree 1035, Pinus canariensis. An upright, open-grown
  // specimen with ascending tips, long needle tassels and a clear bole.
  // Crown ratios and the span of sizes are estimates for landscape trees.
  canaryIslandPine: {
    name: "Canary Island pine",
    latin: "Pinus canariensis",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQ2FuYXJ5IElzbGFuZCBwaW5lIiwicCI6MywidGYiOjQsImxjIjoiIzQwNTgzMiIsImJjIjoiIzc2NTU0OCIsInR0IjpbMC43OCwwLjkyLDAuNDddLCJzcyI6IkNhbmFyeSBJc2xhbmQgcGluZSIsImciOlsyOC41NiwzNiwxMzcuNSw0LDAsMC41NiwwLDAuODUsMC4yMzksMC42MTMsMC4xNjYsMC4wMywwLjE4OSwwLjM2LDAuOTc2LDAuNzgsNTMuNSwxNi45ODMsMC4wOTgsMi4zNCw1LjIsMC42OTQsMC41MTgsMC43LDAuMjY5LDEsNCwwLjMyLDEzLDAuNDgsMC4xNiwwLjkyLDAuNzIsODUsOSwwLDAuNzgsMC43NiwyLjAzOCwwLjg2LDEuMzIsMSwwLDAuMzIsMCwwLDAsMC44MTEsMC43ODYsMCwwLjI4LDAsMCwwLDAsMCwwLDAsNDQsNiwwLDAsMCwwLDAuMDU2LDAsMCwwLDAuMTYsMCwwLDAsMCwwLjM5MSwwLDAsMCwwLjcsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLjU0LDAsMCwwLDEsMCwwLDAsMC45OSwwLjc4LDAsMCwwLDAuNzIsMC4xNCwwLDAuNjgsMC40NiwwLjU2LDAuOTQsMC44NiwwLjg0LDAsMC4xOF19",
    regions: ["california"],
    crownRatio: [0.12, 0.27],
    baseRatio: [0.12, 0.76],
    heightRange: [15, 40],
    architecture: "conifer",
    height: 28,
    crownRadius: 4.6,
    crownBase: 9,
    trunkRadius: 0.42,
    shape: "conical",
    crownPeak: 0.29,
    crownRound: 1.65,
    foliageDepth: 0.53,
    openness: 0.43,
    stems: 1,
    branchAngle: 67,
    branchAngleSpread: 14,
    bend: 0.12,
    crooked: 0.12,
    leader: 0.94,
    whorl: 5,
    whorlsPerMetre: 0.74,
    branchiness: 0.88,
    buttress: 0.28,
    limbAngle: [49, 85],
    limbCurve: 4,
    limbCurveBack: 21,
    sprayHang: 0.17,
    leafKind: "pine",
    clumpSize: 1.45,
    clumpSpread: 0.39,
    leafColor: "#405832",
    leafColors: ["#405832", "#50673c", "#384f30"],
    leafVariation: 0.19,
    treeVariation: 0.14,
    throughTint: [0.78, 0.92, 0.47],
    barkColor: "#765548",
    barkPale: 0.16,
    stiffness: 0.84,
  },

  // Virginia Tech Dendrology and OSU's Oregon Wood Innovation Center (Acer macrophyllum): 12-30 m, trunk
  // 0.6-1.2 m through; in the open a broad rounded crown on a short trunk that soon divides into a few heavy
  // ascending limbs, in a wood a clear stem for 50-70% of its height under a narrow crown; sprouts from its
  // foot. The largest leaves of any maple, 15-30 cm across, five deep lobes, hanging on long stalks.
  bigleafMaple: {
    name: "Bigleaf maple",
    latin: "Acer macrophyllum",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiQmlnbGVhZiBtYXBsZSIsInAiOjEsInRmIjoyLCJsYyI6IiM1ZDZhNDgiLCJiYyI6IiM4NTdiNmQiLCJ0dCI6WzAuODYsMC45LDAuNjJdLCJzcyI6IkJpZ2xlYWYgbWFwbGUiLCJnIjpbMTguNCwyOSw5MCwyLDAuMzUsMC4zMSwwLDAuMzQsMC43NiwwLjY2LDAuMjIsMC41OCwwLjU1LDAuNTgsMC42NCwwLjcsMzYsMTgsMC4zNSwyLjE0LDQuMiwwLjU2LDAuNDYsMC44NSwwLjM4NSwxLDMsMC4zLDI2LDAuNiwwLjEsMC43NzcsMC4xNiw2MCw5LDAsMC45MiwwLjU1LDAuOTU1LDAuNywxLjEsMSwwLjAyNywwLjQsMC4yMiwwLDAsMC43NCwwLjc1MiwwLjAzLDAuMTMsMCwwLDAuMTIsMC44MiwwLjg4LDAsMCw4MCw1LDAuNTYsMC4yNSwwLjg4LDE4LjksMC4wNywwLjMsMCwwLDAuNTYsMC4zNSwwLjQ1LDAuODQsMC41LDAuMTQxLDAsNS41LDAuNiwwLjk4LDAuNzYsMCwwLDEsMC44OCwwLjE3LDAsMC45MiwwLDAuMzUsMC40NSwwLjUsMC4zNSwwLjgsMC4yNSwwLjcyLDAuNzIsMC41NCwwLjMsMCwxLDAuOSwwLjkyLDAuODgsMC45OSwwLjk1LDAsMC4xLDAuMywwLjE4LDAuNCwwLDAuNzgsMC43MiwwLDAsMCwwLjg0LDAsMC45OCwwLDAsMCwwLDAsMCwwLDEsMV0sImxhIjoiQWNlciBtYWNyb3BoeWxsdW0ifQ",
    regions: ["pacific-northwest"],
    // Real crowns: the champions are 28 m across on 36 m and 32 m on 27 m (0.39-0.59, American Forests); a
    // stand-grown one narrow [est. 0.13]. Its own size is one in the open, a quarter wider than tall. Base: a short
    // trunk in the open, 50-70% clear in a wood (OWIC).
    crownRatio: [0.13, 0.62],
    baseRatio: [0.08, 0.7],
    // Height: 15-30 m (OWIC), the champion 36 m.
    heightRange: [15, 36],
    architecture: "broadleaf",
    height: 18,
    crownRadius: 11.1,
    crownBase: 2.9,
    trunkRadius: 0.72,
    shape: "spherical",
    crownPeak: 0.4,
    crownRound: 2.2,
    lobes: 0.35,
    foliageDepth: 0.42,
    openness: 0.2,
    stems: 1,
    forkShare: 0.6,
    fork: 0.85,
    forkSpread: 0.24,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 44,
    branchAngleSpread: 14,
    bend: 0.05,
    crooked: 0.36,
    leader: 0.22,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.85,
    buttress: 0.5,
    scaffolds: 7,
    limbAngle: [28, 68],
    limbCurve: 6,
    limbCurveBack: 12,
    zigzag: 0,
    phyllotaxis: "opposite",
    leafKind: "broad",
    clumpSize: 2.2,
    clumpSpread: 0.32,
    leafColor: "#5d6a48",
    leafVariation: 0.22,
    treeVariation: 0.2,
    throughTint: [0.86, 0.9, 0.62],
    barkColor: "#857b6d",
    barkPale: 0.1,
    stiffness: 0.7,
  },

  // Virginia Tech Dendrology, OSU's Oregon Wood Innovation Center and BC's tree species compendium (Arbutus
  // menziesii): typically 15-24 m at 50-70 years with trunks 25-51 cm through, to about 30 m; a leaning,
  // crooked stem (15-20 degrees toward the light), often several from one foot; an irregular open crown, its
  // smooth orange-red boughs showing between tufts of leaves at the twigs' ends. The thin bark peels in summer
  // to olive green; an old trunk's foot is grey-brown and broken into small plates. Evergreen.
  pacificMadrone: {
    name: "Pacific madrone",
    latin: "Arbutus menziesii",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiUGFjaWZpYyBtYWRyb25lIiwicCI6MCwidGYiOjEsImxjIjoiIzViNjkzZiIsImJjIjoiI2E2NWEzYyIsInR0IjpbMC44OCwwLjksMC41XSwic3MiOiJQYWNpZmljIG1hZHJvbmUiLCJnIjpbMTQuMywyOSwxMzcuNSwxLDAuMzUsMC4zMSwwLDAuMiwwLjc2LDAuNjYsMC4yMiwwLjU4LDAuNTUsMC41OCwwLjY0LDAuNywzMiwxOCwwLjYsMi4xNCw0LjIsMC41NiwwLjQ2LDAuODUsMC4zODUsMSwzLDAuMDgsMTEuNSwwLjE4LDAsMC43NzcsMC4xNiw1OCw5LDAsMC45NSwwLjUsMC45NTUsMC43LDEuMSwxLDAuMDI3LDAuMywwLjIyLDQsMCwwLjc0LDAuNzUyLDAuMDQsMC4xMiwwLDAsMC4xMiwwLjgyLDAuNSwwLDAsNzAsMiwwLjU2LDAuMywwLjg4LDE0LjcsMC4wNDgsMC45LDAsMCwwLjU2LDAuMzUsMC40NSwwLjg0LDAuNSwwLjE0MSwwLDUuNSwwLjYsMC45OCwwLjc2LDAuMiwwLDEsMC44OCwwLjE3LDAsMC45MiwwLDAuNzUsMC40NSwwLjUsMC43LDAuOCwwLjEsMC43MiwwLjcyLDAuNTQsMC4zLDAsMSwwLjksMC45MiwwLjg4LDAuOTksMC45NSwwLDAuMSwwLjMsMC4xOCwwLjQsMCwwLjc4LDAuNzIsMCwwLDAsMC44NCwwLDAuOTgsMCwwLDAsMCwwLjcsMCwwLDAuNSwxXSwibGEiOiJBcmJ1dHVzIG1lbnppZXNpaSJ9",
    regions: ["pacific-northwest", "california"],
    // Real crowns: no measured widths found; from pictures, as wide as tall in the open and an old one a quarter wider
    // (its own size), narrow and one-sided in a wood [est.]. Base: low in the open, a clear stem in dense stands (OWIC) [est.].
    crownRatio: [0.14, 0.64],
    baseRatio: [0.08, 0.6],
    // Height: 6-25 m (OSU, OWIC), to about 30 m (Virginia Tech); the largest known 38 m.
    heightRange: [10, 38],
    architecture: "broadleaf",
    height: 14,
    crownRadius: 8.9,
    crownBase: 2.4,
    trunkRadius: 0.52,
    shape: "hemispherical",
    crownPeak: 0.36,
    crownRound: 1.9,
    lobes: 0.45,
    foliageDepth: 0.26,
    openness: 0.3,
    lean: 4,
    stems: 1,
    forkShare: 0.55,
    fork: 0.78,
    forkSpread: 0.24,
    forkStems: 2,
    forkStemsMost: 3,
    branchAngle: 42,
    branchAngleSpread: 18,
    bend: 0.15,
    crooked: 0.7,
    leader: 0.15,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.6,
    buttress: 0.3,
    scaffolds: 6,
    canopyLift: 0.3,
    clusters: 0.4,
    limbAngle: [30, 68],
    limbCurve: 8,
    limbCurveBack: 14,
    zigzag: 18,
    leafKind: "broad",
    clumpSize: 1.45,
    clumpSpread: 0.38,
    leafColor: "#5b693f",
    leafVariation: 0.24,
    treeVariation: 0.18,
    throughTint: [0.88, 0.9, 0.5],
    barkColor: "#a65a3c",
    barkPale: 0,
    stiffness: 0.75,
  },

  // RHS, TCV and the floras of the Burren and New Zealand (Salix cinerea): a shrub or small tree of wet ground, 4-8 m
  // and to about 10, often only 1-2 m in a thicket. No trunk: many stems from one wide foot, spreading and forking
  // into a low broad dome, clear of the ground on an old bush and down to it on a young one. Leaves oval, about twice
  // as long as wide, dull grey-green above and felted grey beneath; bark smooth and dark grey.
  greyWillow: {
    name: "Grey willow",
    latin: "Salix cinerea",
    dna: "CDNA1-eyJ2IjoxLCJuIjoiR3JleSB3aWxsb3ciLCJwIjowLCJ0ZiI6NywibGMiOiIjNWY3MDUzIiwiYmMiOiIjNjI1ZDUyIiwidHQiOlswLjg2LDAuOTUsMC42OF0sInNzIjoiR3JleSB3aWxsb3ciLCJnIjpbMy41NSwyNCwxMzcuNSwyLDAuNzk5LDAuMjMyLDAsMC4yNCwwLjgyLDAuNTc5LDAuMDk4LDAuNjQsMC41NiwwLjcyLDAuNjQsMC4zNTMsNDIsMTIuOTQsMC40OTIsMi4wNiwyLjQsMC41MzcsMC4zOTcsMC4xOCwwLjgyNSwxLDQsMCw3LDAuMTUsMCwwLjM2LDAuMDgsNTgsOSwwLDAuMTYsMS40LDAuODczLDAuNzIxLDEuNCwxMSwwLjg2LDAuMjQsMCwwLDAuNzQsMC41NTYsMC41MzcsMCwwLjAyNSwwLjYyLDAuNywwLDAsMCwwLDAsMzQsNiwwLjcyLDAsMCwwLDAsMC40LDAsMCwwLjQsMCwwLDAuNjQsMC4xOCwwLjU0LDAsMCwwLDAuMjYsMCwwLjU1LDAsMCwwLDAsMCwwLDAsMC42NiwwLjIsMC4zOCwwLjU0LDAsMCwwLjY4LDAsMCwwLDAsMSwwLjcyLDAuNjgsMC45LDAuOTksMC42LDAuMjgsMSwwLDAuMzIsMC4zMiwwLDAuNTgsMC40MiwxLDAsMCwwLjY4LDAsMC44NCwwLDAsMCwxMzBdfQ",
    regions: ["great-britain", "france", "netherlands", "denmark"],
    heightRange: [2, 10],
    architecture: "shrub",
    height: 3.6,
    crownRadius: 2.7,
    crownBase: 0.12,
    trunkRadius: 0.075,
    shape: "hemispherical",
    foliageDepth: 0.6,
    openness: 0.34,
    stems: 11,
    branchAngle: 40,
    branchAngleSpread: 15,
    bend: -0.1,
    crooked: 0.45,
    leader: 0,
    whorl: 0,
    whorlsPerMetre: 0,
    branchiness: 0.9,
    phyllotaxis: "spiral",
    leafKind: "broad",
    clumpSize: 0.55,
    clumpSpread: 0.35,
    leafColor: "#5f7053",
    leafVariation: 0.22,
    treeVariation: 0.18,
    throughTint: [0.86, 0.95, 0.68],
    barkColor: "#625d52",
    barkPale: 0,
    stiffness: 0.5,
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
