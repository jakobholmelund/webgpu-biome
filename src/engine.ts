// The trees themselves: a few grown, every tree on the ground fitted to one,
// and each drawn at the distance it is seen from.
//
// Each frame a compute pass looks at every tree: is it in view, and how tall
// is it in the picture? By that it is put on the list of one of three tiers
// (near: wood and many small dabs; mid: limbs and one dab a clump; far: a few
// broad dabs and a stroke for the trunk), or of two while it passes from one
// to the next. The lists are kept apart by variant, and the graphics card
// draws each variant's pieces once for every tree on its list: one mesh a
// tier draws every variant, and nothing the eye cannot see costs a vertex.
//
// A tree passing between tiers is drawn by both, each in the pixels the
// other leaves (a fixed pattern on the screen, the share of it going over as
// the tree's size in the picture changes), so it never jumps from one to the
// other.
//
// Wind, light and the fit to each tree's size are worked out in the vertex
// shaders from the tree's own numbers and the time: nothing is kept from one
// frame to the next.

import * as THREE from "three/webgpu";
import { Fn, If, Loop, abs, acos, atan, fwidth, int, atomicAdd, atomicLoad, atomicStore, attribute, bitXor, cameraPosition, cameraWorldMatrix, clamp, cos, cross, dot, exp, float, floor, instanceIndex, length, max, min, mix, mod, normalize, positionGeometry, pow, screenCoordinate, select, shiftRight, sign, sin, smoothstep, sqrt, step, storage, texture, texture3D, uint, uniform, uniformArray, varying, vec2, vec3, vec4, Discard } from "three/tsl";
import { makeDabAtlas } from "./dabs.ts";

/** The painted look's brush marks' texels (dabs.ts makes them as a texture). */
function makeDabPixels(): Pixels {
  const tex = makeDabAtlas();
  const img = tex.image as { data: Uint8Array; width: number; height: number };
  tex.dispose();
  return { data: img.data, width: img.width, height: img.height };
}
import { leafAtlasPixels, leafCell } from "./leaves.ts";
import { LIGHT_CELLS, type LightVolume, SIGMA_MAX, bakeLight, dirToFit, fitToWorld, leafAreaIndex, packLightAtlas, sunThrough, worldToCrownFit } from "./light.ts";
import { crownLobes, lobeCount, withLobes } from "./lobes.ts";
import { LEAF_SHARE, LEAF_SIZE_OF, MARK_CELL, MARK_KINDS, PAINTERLY_COLS, PAINTERLY_DENSITIES, PAINTERLY_ROWS, PAINTERLY_VARIANTS, SCULPTED_COLS, SCULPTED_ROWS, SHEET_CELL, SHEET_COLS, SHEET_ROWS, painterlyAtlasPixels, sculptedAtlasPixels, sheetAtlasPixels } from "./marks.ts";
import { ALPHA_CUT, type DrawnMips, type Pixels, coverageMips } from "./mips.ts";
import { LOOK_LOBES, LOOK_STYLES, type TreeLook, type TreeStyle } from "./styles.ts";
import { type FixedCards, type Pieces, TIER_SHAPES, WOOD_BANDS, cardPieces, dabPieces, sheetPieces, woodPieces } from "./geometry.ts";
import { PAINTED_LEAF_SHARE, loadPaintedMarks } from "./paintedMarks.ts";
import { BARK_SIZE, type ScanLook, barkSet, bloomShare, leafSet, loadBark, loadLeaves, flowerColorCode, nearCardHalf, scanLookOf, setScanBase, upperColorCode } from "./scans.ts";
import { BIG_CARD, BIG_CARDS, CARD_V, FAR_CARD, FAR_CARDS, NEAR_CARDS, PINE_MIPS, SPRAY_COLS, drawSprayRow, needleOf, needledCards, pineMip } from "./sprays.ts";
import { clothed, growTree } from "./grow.ts";
import { PALM_ATLAS, PALM_ATLAS_CELL, PALM_PICTURES, drawnPalmAtlas, emptyPalmAtlas, layPicture, layStarburst } from "./palmAtlas.ts";
import { palmPieces } from "./palmGeometry.ts";
import { PALM_CELL, type Pruning } from "./palm.ts";
import { LEAF_KIND_ROWS, type TreeSpecies } from "./species.ts";
import { type Stand, standingOf } from "./stand.ts";
import { type GrownTree, type TreeSize } from "./tree.ts";
import { DEFAULT_VARIANT_OPTIONS, type Plan, type TreeInstance, type VariantOptions, packTrees, planVariants } from "./variants.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type UInt = THREE.Node<"uint">;

const TIERS = 3;
/**
 * How many bands of the near tier's wood a tree may be drawn with (geometry.ts `WOOD_BANDS`: the thickest, and
 * one more for each edge), and so how many lists the near wood is drawn from: a near tree is on the list of
 * the bands it needs (the cull pass), after the tiers' own.
 */
const WOOD_DEPTHS = WOOD_BANDS.length + 1;
const LISTS = TIERS + WOOD_DEPTHS;
/**
 * Wood thinner than the first (px across) is shrunk to nothing, and drawn whole from the second: a twig thinner
 * than half a pixel shows only as a line blinking in and out between pixels as the eye moves. A band of the
 * near wood whose thickest is under the first where its tree comes nearest the eye is not drawn at all.
 */
const KEEP_THIN = [0.25, 0.6] as const;
/** The least of the sky a stand leaves anywhere (engine.ts `standOn`). */
const STAND_SKY = 0.22;
/** Rows (vec4) a tree has in the shaders' list of trees. */
const TREE_ROWS = 5;
/** Rows (vec4) a species has in the shaders' list of species. */
const SPECIES_ROWS = 10;
/** A near tree's big cards: how far they turn to the eye at least (as `faceEye`), and from how many of their half widths off they start to give way to the small sprays over them, gone by the second. */
const BIG_CARD_FACE_EYE = 0.65;
const BIG_CARD_FULL = 5;
const BIG_CARD_GONE = 2.5;
/** How far a pine's cards are turned about their shoots to the eye: its tufts are brushes, alike all round. */
const PINE_FACE_EYE = 0.85;
/** A painterly dab's leaves are no smaller than this in the picture (px): it takes a coarser density of them. */
const LEAF_PX_LEAST = 4;
/** Painterly leaves this many pixels across and fewer are drawn softly (their tone and own number towards their mean), and as themselves from the second. */
const LEAF_PX_SOFT: [number, number] = [2, 7];
/** How much of a leaf's own tone and number a far painterly leaf keeps, at the least. */
const LEAF_SOFT_LEAST = 0.35;
/**
 * A painterly sheet is turned about its middle line towards the eye until it faces it at least this much
 * (the cosine), far and close to (from the first of its half lengths off to the second), and no further than
 * SHEET_TURN_MOST (rad).
 */
const SHEET_FACE_LEAST: [number, number] = [0.25, 0.6];
const SHEET_FACE_NEAR: [number, number] = [12, 3];
const SHEET_TURN_MOST = 1.1;
/** A painterly sheet facing the eye less than the first (|cos|) is drawn only where its picture is as dense as SHEET_EDGE_CUT; past the second, whole. */
const SHEET_EDGE: [number, number] = [0.05, 0.2];
/** ... the second, close to (from SHEET_FACE_NEAR[0] of its half lengths off to SHEET_FACE_NEAR[1]). */
const SHEET_EDGE_NEAR = 0.42;
const SHEET_EDGE_CUT = 1.02;
/** A painterly sheet nearer the eye than the first of its half lengths starts to break into its sprays, the most at the second, when this share of them is gone. */
const SHEET_NEAR: [number, number] = [5, 1.5];
const SHEET_NEAR_GONE = 0.5;
/** ... and nearer than the first, the rest go, all by the second: a sheet at the eye, its picture magnified, was a smear. */
const SHEET_GONE: [number, number] = [1.6, 0.6];
/** A painted mark's mean tone (tools/marks/build.mjs brings every cell to it). */
const MARK_TONE_MEAN = 0.82;
/** How much of a tier's hand-over each realistic piece of leaves takes to grow in or shrink away (`pieceShare`). */
const PIECE_BAND = 0.3;
/** How much less a weeping tree's sprays hang over its crown's top (`FixedCards.hangTop`). */
const WEEPING_HANG_TOP = 0.6;
/** How far a pine card's alpha is left soft rather than sharpened at the cut, and how steep it is then about the cut. */
const PINE_SOFT = 0.7;
/** How far a pine's near cards and its big card close over the gaps between their needles a mip (`coverageMips`). */
const PINE_NEAR_FILL = 0.18;
/** A pine's needles as long as this (m) or longer keep their near cards' gaps open as they are mipped. */
const PINE_SHORT = 0.15;
/** How many near cards to a pine's clump, as `FixedCards.fill`: this, and this much more for a dense one (openness 0). */
const PINE_FILL = 0.45;
const PINE_FILL_DENSE = 1.2;
const PINE_BIG_FILL = 0.05;
/** How far a pine's mid cards turn up along their twigs (`cardPieces`' `rises`). */
const PINE_MID_RISE = 1;
/** A pine more closed than this has a cushion card under its near tufts. */
const PINE_CUSHION_OPEN = 0.45;
const PINE_RIM = 1.5;
/** How dark a pine's needles are at the foot of their clump, beside its top's (`cardPieces`' height in the clump). */
const PINE_CLUMP_LOW = 0.18;
/** How much of its leaf area a pine's crown shades with, for its needles' clumping into shoots and cushions. */
const PINE_CLUMPING = 0.55;
/** ... and how much lighter, and yellower, its top. */
const PINE_CLUMP_TOP = 1.75;
/** How much of that a cushion picture's big card takes, its own light and shade being in the picture. */
const CUSHION_CLUMP_SHADE = 0.55;
/** ... and a photographed one, whose picture's light carries it. */
const CUSHION_PHOTO_SHADE = 0.12;
/** How high up a cushion card it is lit, in its half widths from its middle. */
const CUSHION_LIGHT_UP = 0.5;
/** How far a photographed cushion's warmth tints it (red up and blue down by this times its warmth's offset). */
const CUSHION_WARMTH = 1.4;
/** A pine with cushion pictures: its big cards to a clump near to, their size (half width over the clump's radius), and its tufts over them (a share of a pine's). */
const CUSHION_CARDS = 4;
const CUSHION_SIZE = 2;
/** ... for the openest crown (`closedOf` 0): one card a clump, this size; and its mid cards this much smaller than 1.45. */
const CUSHION_SIZE_OPEN = 1.1;
const CUSHION_MID_OPEN = 0.45;
/** The openness at which a cushioned crown is as closed as it goes, and as open. */
const CUSHION_CLOSED = 0.25;
const CUSHION_OPEN = 0.6;
const CUSHION_TUFTS = 0.3;
/** ... and a padded crown's whole sprays over its pad pictures, a share of its kind's. */
const CUSHION_SPRAYS = 0.5;
/** How steeply the eye looks at a cushion card (the sine) where it starts to tip over to the eye, and where it faces it. */
const CUSHION_TIP = [0.35, 0.9] as const;
/** A pine with pictures of its canopy: its mid cards' half width, in its clumps' radii. */
const CANOPY_SIZE = 2.6;
/** How much bigger a cushion card is drawn once tipped right over to the eye. */
const CUSHION_TIP_GROW = 0.6;
/** How many times further off a pine's cushion card seen from beneath gives way to its tufts than other big cards do. */
const PINE_BENEATH_FAR = 2.5;
/** How dark a cushion card is seen from beneath it (its underside, beside its picture's tone). */
const CUSHION_BELOW = 0.45;
/** A crown of thick pads (`ScanLook.padThick`): how far its sprays hang, and its mid cards' size beside its near pads' (two a clump, not four: as big again). */
const PAD_SPRAY_HANG = 0.35;
const PAD_MID = 0.95;
/** ... and how much longer up its picture a pad's card is drawn tipped over to an eye under it, so its shelf seen from beneath is round, not a band. */
const PAD_BELOW_ROUND = 0.8;
/** How far a cushion card is tipped over to the eye (0..1) where it begins to be turned its own way about it, and where it is turned all the way. */
const PAD_BENEATH = [0.6, 0.95] as const;
/** ... and how many short sprays clothe the wood leading up into each of its shelves (geometry.ts `FixedCards.clothe`). */
const PAD_CLOTHE = 5;
/**
 * How a photographed card's tone (sprays.ts: a leaf's lightness over its sheet's mean, 0.6 on average) is brought
 * to the species' colour: a card's mean to the species' own. A species' colour is its crown's as it is seen from
 * some way off (docs/MORPHOLOGY.md), its own leaves' shade in it; taken at the drawn marks' 0.67 of it, the
 * pictures' own shade under their leaves was laid over it again, and the crown's own shade over both.
 */
const PHOTO_TONE = 1 / 0.6;
/** How far off a cushioned pine's tuft cards are whole, and where they are gone (m). */
const CUSHION_TUFTS_FAR = [9, 15] as const;
/** A cushioned pine's wood thinner than the first (radius, m) is not drawn, and is whole from the second. */
const CUSHION_TWIG = [0.02, 0.035] as const;
/** The most lobes a crown is lit as (styles.ts LOOK_LOBES keeps under it). */
const MAX_LOBES = 32;

/** At what size in the picture each tier takes over, and how far trees are drawn at all. Read each frame. */
export interface TreeDetail {
  /** A tree taller than this in the picture (pixels) is drawn near. */
  nearPx: number;
  /** One shorter than this, far. */
  farPx: number;
  /** How wide the hand-over is, as a share either side of each size. */
  band: number;
  /** No tree is drawn beyond this (m). */
  range: number;
}

export const DEFAULT_DETAIL: TreeDetail = { nearPx: 260, farPx: 70, band: 0.2, range: 3000 };

/** See `TreesOptions.world`. Either may be left out. */
export interface TreeWorld {
  /** How much of the sun reaches a place on the ground below, 0..1 (a cloud's shadow), for the leaves above it. */
  sun?(xz: Vec2): Float;
  /**
   * The air between a tree and the eye: given its colour and where it is, the colour that reaches the eye. A host
   * with haze of its own (the scene's fog is applied without this, and not with it). Called in a vertex shader.
   */
  air?(colour: Vec3, at: Vec3): Vec3;
}

/**
 * The light, the air and the season, for the host to set, as the grass library takes them: `sun` points at the sun;
 * a leaf is lit `sunTint` where the sun reaches it and `shadeTint` where only the sky does; `wind` is its heading
 * (x, y: unit, in the ground's x and z) and its speed in metres a second (z); `day` is the day of the year (1 on
 * the 1st of January, to 365 or 366; fractions allowed), from which a flowering species' bloom is worked out
 * (`ScanLook.flowering`), or null for none known (the style's `bloom`). A host south of the equator passes the
 * day half a year on (day + 182.5), the seasons being the other way round there.
 */
export interface TreeEnvironment {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  shadeTint: THREE.Vector3;
  wind: THREE.Vector3;
  day: number | null;
}

export interface TreesOptions {
  /** The trees on the ground: a list, or packed (see `packTrees`). */
  trees: readonly TreeInstance[] | Float32Array;
  species: readonly TreeSpecies[];
  variants?: Partial<VariantOptions>;
  world?: TreeWorld;
  /**
   * Where each tree stands among the others (by tree, as in `trees`), over what is worked out from its
   * neighbours (stand.ts): any part of it, or nothing. A list of trees may say it of each tree instead.
   */
  stands?: readonly (Partial<Stand> | null | undefined)[];
  /**
   * How each palm is kept (palm.ts `Pruning`), by tree, as in `trees`, over its species' `pruning`: a list of
   * trees may say it of each tree instead. Left out, its species' (a feather palm pineapple cut, a fan palm
   * skinned, unless the species says otherwise).
   */
  prunings?: readonly (Pruning | null | undefined)[];
  /** Grow trees some other way than this library's (see `growTree`; `stand` left out, a tree alone). */
  grow?: (species: TreeSpecies, size: TreeSize, seed: number, stand?: Stand) => GrownTree;
  /** The look (`stylized` unless given). `style` starts as the look's (`LOOK_STYLES`). */
  look?: TreeLook;
  /**
   * The realistic look's photographs (scans.ts): scanned bark wrapped round the wood, and leaf cards made of
   * scanned leaves. Fetched once a page from the package's assets/ (or from `base`, a folder laid out as
   * assets/ is, for a host whose bundler moves the package's modules away from its files); until they come
   * the trees are drawn as without them. `looks` gives species (by name) photographs of their own; `barkSize`
   * the bark's texels across (1024; 512 for less memory); `leafCell` a leaf card's (512 for up to six
   * species, else 256). `false`: none, the drawn bark and sprays. The painterly look's painted marks
   * (paintedMarks.ts) come the same way, from the same place, and `false` leaves its drawn marks.
   */
  scans?: false | { base?: string; looks?: Readonly<Record<string, Partial<ScanLook>>>; barkSize?: number; leafCell?: number };
}

export interface Trees {
  /** Add this to the scene. */
  object: THREE.Group;
  /** The light, the air and the season, for the host to set (`TreeEnvironment`). */
  environment: TreeEnvironment;
  style: TreeStyle;
  detail: TreeDetail;
  /** What was grown and how the trees were fitted to it. */
  readonly plan: Plan;
  /** The trees as grown, by variant. */
  readonly grown: readonly GrownTree[];
  /** Each tier's pieces for one tree of each variant, all told: dabs, pieces of wood, and the triangles of conifers' sheets. */
  readonly pieces: { dabs: number; wood: number; sheets: number; fronds: number }[];
  /** Once a frame, before rendering. */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, timeS: number): void;
  /** How many trees each tier drew last frame (none for a tier `show` hides, or with no trees): read back from the graphics card, so not every frame. */
  countDrawn(renderer: THREE.WebGPURenderer): Promise<number[]>;
  /**
   * Read the species' colours, light and stiffness again (or from another list in the same order). What
   * shapes a tree (its branching, clumps, crown) is read when it is grown: for those, create the trees again.
   */
  setSpecies(list: readonly TreeSpecies[]): void;
  /**
   * Work out the trees' shade on the ground over an area (`cell` metres to a texel), for the sun as
   * `environment.sun` has it now: how much of the sun reaches each place past the crowns, which take it
   * as their leaves do (exp(-k L) over the leaves and wood it crosses, in each tree's own box of light, as
   * far as the style's `structure` says, and over its ellipsoid's leafy shell for the rest), so a crown's
   * shadow has its gaps. The ground is taken as level at each tree's foot. Do it again when the sun has
   * moved, or `structure` or `density` has changed.
   */
  bakeShade(area: { x0: number; z0: number; width: number; depth: number; cell: number }): void;
  /**
   * How much of the sun reaches a place on the ground past the trees, 0..1, from the last `bakeShade` (1
   * outside it, or before it): for a host's ground and grass (the grass library's `world.sun`).
   */
  sunAt(xz: Vec2): Float;
  /**
   * Settles once the realistic look's photographs are in (true), or the painterly look's painted marks (and
   * its palms' pictures), or could not be had or are not used (false): until then the trees are drawn without them.
   */
  readonly ready: Promise<boolean>;
  /** Which tiers are drawn (for looking at one alone). */
  show: { near: boolean; mid: boolean; far: boolean; wood: boolean; leaves: boolean };
  dispose(): void;
}

/**
 * An atlas of marks as a texture, with its mips made so a far crown keeps as much of its leaves as a near one
 * (mips.ts): worked out once a page, then shared.
 */
const atlasMips: Partial<Record<"painterly" | "sculpted" | "sheets" | "leaves" | "dabs", Pixels[]>> = {};
function markAtlas(which: "painterly" | "sculpted" | "sheets" | "leaves" | "dabs", cell = MARK_CELL, from?: Pixels, fill = 0): THREE.DataTexture {
  const levels = (atlasMips[which] ??= coverageMips(from ?? (which === "painterly" ? painterlyAtlasPixels() : which === "sculpted" ? sculptedAtlasPixels() : which === "sheets" ? sheetAtlasPixels() : leafAtlasPixels()), cell, ALPHA_CUT, fill));
  return atlasTexture(levels, which === "sheets" ? 4 : 1);
}

/** The painterly look's painted marks' mips (paintedMarks.ts), once they came: worked out once a page. */
let paintedMips: { painterly: Pixels[]; sheets: Pixels[] } | null = null;

/**
 * The bark sets' texture (`size` texels square, `count` layers), and the one texel standing in for it until the
 * photographs come. Both sampled alike: the shader is built from whichever is there when the wood is first drawn
 * (a host drawing before `ready`, as the lab does), and three builds a texture with nearest filtering on both sides
 * as a load of one texel and its wrapping into the code. Built from the stand-in, the photographs were read texel by
 * texel at the edge of the tile wherever the bark ran past it: long streaks up every stem close to.
 */
export function barkLayers(data: Uint8Array, size: number, count: number): THREE.DataArrayTexture {
  const tex = new THREE.DataArrayTexture(data, size, size, count);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** An atlas's texture from its mips (`coverageMips`). */
function atlasTexture(levels: Pixels[], anisotropy: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(levels[0].data, levels[0].width, levels[0].height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = levels as unknown as typeof tex.mipmaps;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  // (Sheets and cards are seen aslant, from under a bough: sampled along the slant, they keep their needles.)
  tex.anisotropy = anisotropy;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Which kind of sheet a species' boughs are (marks.ts `SHEET_KINDS`), or -1 if its leaves are dabs or cards:
 * a needled conifer's a fir's comb, a scaled one's (a cedar's) lace. Only a conifer grown whorl by whorl has
 * boughs to lay them along: an old pine grown as a broadleaf carries its needles in tufts at its twigs' ends,
 * which sheets made a crown of fronds, a palm's; a shrub's needles (gorse) a mound.
 */
function sheetKindOf(s: TreeSpecies): number {
  if (s.architecture !== "conifer") return -1;
  return s.leafKind === "needle" ? 0 : s.leafKind === "small" ? 1 : -1;
}

function linear(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

export function createTrees(options: TreesOptions): Trees {
  let species = options.species;
  const packed = options.trees instanceof Float32Array ? options.trees : packTrees(options.trees);
  const stands = options.stands ?? (options.trees instanceof Float32Array ? undefined : options.trees.map((t) => t.stand));
  const prunings = options.prunings ?? (options.trees instanceof Float32Array ? undefined : options.trees.map((t) => t.pruning));
  const plan = planVariants(packed, species, { ...DEFAULT_VARIANT_OPTIONS, ...options.variants }, stands, prunings);
  const grow = options.grow ?? growTree;
  // (A palm kept otherwise than its species is grown as its species with that word.)
  const grown = plan.variants.map((v) => grow(v.pruning ? { ...species[v.species], pruning: v.pruning } : species[v.species], v.size, v.seed, v.standing === "open" ? undefined : v.stand));
  const N = plan.placements.length;
  const V = plan.variants.length;
  const world = options.world ?? {};

  const group = new THREE.Group();
  group.name = "trees";
  const look: TreeLook = options.look ?? "stylized";
  const real = look === "real";
  // (The realistic look's photographs: which each species wears, and the bark sets the trees here need, each
  // a layer of the bark texture (scans.ts).)
  const scanOpts = options.scans === false ? null : (options.scans ?? {});
  const scanned = real && scanOpts !== null;
  if (scanOpts?.base !== undefined) setScanBase(scanOpts.base);
  let looks = species.map((s) => scanLookOf(s, scanOpts?.looks));
  const usedSpecies = [...new Set(plan.variants.map((v) => v.species))].sort((a, b) => a - b);
  const leafRowOf = new Map(usedSpecies.map((s, i) => [s, i] as const));
  const barkIds: string[] = [];
  const layerOf = (id: string | undefined): number => {
    if (!id || !barkSet(id)) return 0;
    let i = barkIds.indexOf(id);
    if (i < 0) i = barkIds.push(id) - 1;
    return i;
  };
  if (scanned) for (const s of usedSpecies) {
    layerOf(looks[s].bark);
    layerOf(looks[s].upper?.set);
  }
  // (A palm's stem also wears its old leaf bases, and a pineapple cut's trimmed ones: palm.ts.)
  const palms = grown.some((g) => g.palm);
  const ballLayer = scanned && palms ? layerOf("palmPineapple") : 0;
  const bootsLayer = scanned && palms ? layerOf("palmLattice") : 0;
  // (Every look but the realistic one lays its leaves as dabs lit over the crown's lobes, as far as its style's
  // `lobe` says: the painted look's says not at all.)
  const lobed = !real && look !== "stylized";
  // (Whether any species here keeps its flowers on its cards (`ScanLook.flowers`): the shaders colour them only then.)
  const flowered = scanned && usedSpecies.some((s) => !!looks[s].flowers);
  const style: TreeStyle = { ...LOOK_STYLES[look] };
  // (A lobed look's crowns gathered into lobes, which their dabs are lit over: lobes.ts.)
  const lobeShape = LOOK_LOBES[look];
  const lobes = lobed ? grown.map((g) => crownLobes(g, Math.min(MAX_LOBES, lobeCount(g, lobeShape.share, lobeShape.least, lobeShape.most)))) : [];
  // (Each variant's box of light: its own leaves and wood, and the sky they leave it. light.ts.)
  // (A pine's needles are clumped into shoots and its shoots into cushions, with gaps between: light gets
  // through as through a canopy of so much less leaf (the clumping index, Chen and Black 1992: 0.5 to 0.7
  // for pines). Spread evenly through each clump's ball, its leaf area shaded even the cushions' sunlit tops.)
  const volumes: LightVolume[] = grown.map((g, i) => {
    const sp = species[plan.variants[i].species];
    return bakeLight(g, { lai: leafAreaIndex(sp.openness) * (sp.leafKind === "pine" ? PINE_CLUMPING : 1) });
  });
  const detail: TreeDetail = { ...DEFAULT_DETAIL };
  const show = { near: true, mid: true, far: true, wood: true, leaves: true };

  // ---- What the shaders read: the trees, the variants, the species. ----

  // Five rows a tree: where (x, y, z) and which way (yaw); its size; its tint and a number of its own; its
  // lean (x, z), whether mirrored, and its variant; its stand (stand.ts): how enclosed, which way open by how
  // much (on the ground), and its walls' top and how far off they stand (decimetres, packed in one number:
  // top * 1024 + off). A tree that stands in the open has none: whatever little its neighbours hide of its
  // sky (a park's next tree, 30 m off) fades out, and it is lit as it always was.
  const treeData = new Float32Array(Math.max(1, N) * TREE_ROWS * 4);
  plan.placements.forEach((p, i) => {
    const st = p.stand;
    const most = st.enclosure + st.lopsided;
    // (A shrub in a wood is grown as in the open but lit as where it stands.)
    const by = p.standing !== "open" || standingOf(st) !== "open" ? 1 : Math.min(1, Math.max(0, (most - 0.3) / 0.2));
    const top = Math.min(1000, Math.round(10 * st.canopy * p.size.height));
    const off = Math.min(1023, Math.round(10 * p.size.crownRadius * (1 + st.gap)));
    treeData.set([p.x, p.y, p.z, p.yaw, p.size.height, p.size.crownBase, p.size.crownRadius, p.size.trunkRadius, p.tint[0], p.tint[1], p.tint[2], p.own, p.leanX, p.leanZ, p.mirror, p.variant, st.enclosure * by, st.lopsided * st.openX * by, st.lopsided * st.openZ * by, top * 1024 + off], i * TREE_ROWS * 4);
  });
  // Two rows a variant: its size as grown; where its lists start, how long each is, its species, and how many
  // lobes its crown has (a lobed look's).
  const counts = plan.variants.map((v) => v.trees);
  const starts: number[] = [];
  counts.reduce((sum, n, v) => ((starts[v] = sum), sum + n), 0);
  const variantData = new Float32Array(Math.max(1, V) * 8);
  plan.variants.forEach((v, i) => {
    const g = grown[i].size;
    variantData.set([g.height, g.crownBase, g.crownRadius, g.trunkRadius, starts[i] * LISTS, counts[i], v.species, lobes[i]?.length ?? 0], i * 8);
  });
  // Four rows a species: its leaves' colour (linear) and how much it varies; its bark's, and how pale it
  // goes up the trunk; the colour of light through its leaves, and its stiffness; how fast its crown
  // takes the light (per metre), how deep its leaves go, its kind of leaf, and how much moss its bark
  // takes (none on a palm's stem, less on pale, peeling bark: a birch's, a eucalyptus's, a plane's).
  const speciesData = new Float32Array(Math.max(1, species.length) * SPECIES_ROWS * 4);
  /** The day and the style's bloom the species' bloom was last worked out for. */
  const bloomAt = { day: null as number | null, bloom: style.bloom };
  const packSpecies = () => {
    species.forEach((s, i) => {
      // (Its photographs: its bark's layers, the share of its height the lower gives way to the upper over,
      // its leaves' row of cards, its bark's scale on each, the upper's own colour where it has one (packed:
      // scans.ts), and its foot's colour where not its bark's.)
      const sl = looks[i] ?? scanLookOf(s, scanOpts?.looks);
      const up = sl.upper;
      const foot = sl.barkFoot ? linear(sl.barkFoot) : null;
      const lower = barkIds.indexOf(sl.bark);
      const upper = up ? barkIds.indexOf(up.set) : -1;
      speciesData.set([Math.max(0, lower), upper >= 0 ? upper : Math.max(0, lower), up && upper >= 0 ? up.from : 9, up && upper >= 0 ? up.to : 10, leafRowOf.get(i) ?? 0, sl.barkScale ?? 1, up?.scale ?? 1, upperColorCode(sl), foot?.r ?? 0, foot?.g ?? 0, foot?.b ?? 0, foot ? 1 : 0], (i * SPECIES_ROWS + 4) * 4);
      const leaf = linear(s.leafColor);
      const bark = linear(s.barkColor);
      // (Leaf area per cubic metre of crown, about 0.3 in an open crown to 1.4 in a dense one, half of it
      // facing any one way: Monsi and Saeki's extinction through a crown, with G = 0.5.)
      const k = 0.5 * (0.3 + (1 - s.openness) * 1.1);
      // (A palm's: its dead leaves' colour, and that it is a palm, whose stem bends further and later in the wind.)
      const dead = linear(s.deadColor ?? "#9c8664");
      // (1 a palm whose stem is a lattice of old leaf bases, 2 one ringed with their scars.)
      speciesData.set([dead.r, dead.g, dead.b, s.architecture === "palm" ? (sl.bark === "palmLattice" ? 1 : 2) : 0], (i * SPECIES_ROWS + 7) * 4);
      // (Whether its big cards are pictures of its cushions (`ScanLook.cushion`), stood upright and turned to the eye.)
      // (And whether they are photographs, whose warmth the cards keep: sprays.ts `Layer.warm`.)
      // (And whether its cards keep its flowers (`ScanLook.flowers`), and their colour, packed as an upper bark's.)
      speciesData.set([scanned && sl.cushion ? 1 : 0, scanned && sl.cushion && sl.cushion !== "drawn" ? 1 : 0, scanned && sl.flowers ? 1 : 0, flowerColorCode(sl)], (i * SPECIES_ROWS + 8) * 4);
      // (How far in flower it is: the share of its sprays in flower, for the day the host gives, or the style's;
      // written again by `update` when either changes.)
      speciesData[(i * SPECIES_ROWS + 9) * 4] = bloomShare(sl, bloomAt.day, bloomAt.bloom);
      // (Whether its cushions are thin pads laid in layers (`padThick`): seen from beneath, laid round, `PAD_BELOW_ROUND`.)
      speciesData[(i * SPECIES_ROWS + 9) * 4 + 1] = scanned && sl.cushion && sl.padThick ? 1 : 0;
      speciesData.set([leaf.r, leaf.g, leaf.b, s.leafVariation, bark.r, bark.g, bark.b, s.barkPale, s.throughTint[0], s.throughTint[1], s.throughTint[2], s.stiffness, k, s.foliageDepth, Math.max(0, LEAF_KIND_ROWS.indexOf(s.leafKind)), s.architecture === "palm" ? 0 : 1 - 0.6 * s.barkPale], i * SPECIES_ROWS * 4);
    });
  };
  packSpecies();

  const treeAttr = new THREE.StorageBufferAttribute(treeData, 4);
  const variantAttr = new THREE.StorageBufferAttribute(variantData, 4);
  const speciesAttr = new THREE.StorageBufferAttribute(speciesData, 4);
  const treesR = storage(treeAttr, "vec4", treeData.length / 4).toReadOnly();
  const variantsR = storage(variantAttr, "vec4", variantData.length / 4).toReadOnly();
  const speciesR = storage(speciesAttr, "vec4", speciesData.length / 4).toReadOnly();
  // (A lobed look's lobes, MAX_LOBES places a variant: centre (its own frame) and radius, 0 where there is none.)
  const lobeData = new Float32Array(Math.max(1, V) * MAX_LOBES * 4);
  lobes.forEach((list, v) => list.slice(0, MAX_LOBES).forEach((l, i) => lobeData.set([l.x, l.y, l.z, l.radius], (v * MAX_LOBES + i) * 4)));
  const lobeAttr = new THREE.StorageBufferAttribute(lobeData, 4);
  const lobesR = storage(lobeAttr, "vec4", lobeData.length / 4).toReadOnly();
  // (Each bark layer: its mean colour (linear) and its tile's width across the wood (m); its tile's length.)
  const layerData = new Float32Array(Math.max(1, barkIds.length) * 8);
  barkIds.forEach((id, i) => {
    const b = barkSet(id)!;
    layerData.set([...b.meanLinear, b.tileCm[0] / 100, b.tileCm[1] / 100, 0, 0, 0], i * 8);
  });
  const layerAttr = new THREE.StorageBufferAttribute(layerData, 4);
  const layersR = storage(layerAttr, "vec4", layerData.length / 4).toReadOnly();
  // (Each variant's box of light: its corner and size in its own frame, two rows; its cells in one 3D texture.)
  const lightBoxData = new Float32Array(Math.max(1, V) * 8);
  volumes.forEach((vol, v) => lightBoxData.set([...vol.min, 0, ...vol.size, 0], v * 8));
  const lightBoxAttr = new THREE.StorageBufferAttribute(lightBoxData, 4);
  const lightBoxR = storage(lightBoxAttr, "vec4", lightBoxData.length / 4).toReadOnly();
  const lightPack = packLightAtlas(volumes);
  // (The sky is in the texture now; the ground's shade marches only the leaves.)
  for (const vol of volumes) vol.sky = new Float32Array(0);
  const lightTex = new THREE.Data3DTexture(lightPack.data, lightPack.width, lightPack.height, lightPack.depth);
  lightTex.format = THREE.RGFormat;
  lightTex.type = THREE.UnsignedByteType;
  lightTex.colorSpace = THREE.NoColorSpace;
  lightTex.magFilter = lightTex.minFilter = THREE.LinearFilter;
  lightTex.generateMipmaps = false;
  lightTex.wrapS = lightTex.wrapT = lightTex.wrapR = THREE.ClampToEdgeWrapping;
  lightTex.unpackAlignment = 1;
  lightTex.needsUpdate = true;

  // The lists: for each variant, a run of places for each tier, as many as it has trees, and for each depth of
  // the near tier's wood (`WOOD_DEPTHS`).
  const visibleAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.max(1, N * LISTS)), 1);
  const visibleW = storage(visibleAttr, "uint", Math.max(1, N * LISTS));
  const visibleR = storage(visibleAttr, "uint", Math.max(1, N * LISTS)).toReadOnly();
  // How many trees each list of each variant has this frame (list-major: list * V + variant).
  const countAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.max(1, V * LISTS)), 1);
  const countStore = storage(countAttr, "uint", Math.max(1, V * LISTS)).toAtomic();

  // ---- The pieces, and their draws. ----

  // (The realistic look's near and mid leaves are cards set in the crown; far off, both looks' are dabs.)
  // (Mid trees too: gathered into broad billboards, the leaf sprays smeared into blots; two large cards a
  // clump keep a crown of leaves at a cost the mid tier can carry.)
  // (A conifer's near boughs, in the painterly and the realistic looks, are sheets lying along them, and not
  // dabs or cards: `sheetPieces`.)
  const sheetKinds = look === "painterly" || real ? plan.variants.map((v) => sheetKindOf(species[v.species])) : plan.variants.map(() => -1);
  const sheeted = sheetKinds.map((k) => k >= 0);
  // (With the photographs, the near cards are a species' own sprays at their size, a third of a metre or so,
  // many to a clump; a palm's, its whole leaves, as before.)
  /** How closed a pine's crown is, for its cushions: 1 a stone pine's or a Monterey pine's (openness 0.25), 0 an Aleppo pine's (0.6). */
  // (Squared: a crown half way (a Scots pine's, 0.4) is more open than half way, its heavy limbs showing between its clumps.)
  const closedOf = (sp: number) => Math.min(1, Math.max(0, (CUSHION_OPEN - species[sp].openness) / (CUSHION_OPEN - CUSHION_CLOSED))) ** 2;
  // (How many cushion cards to a clump near to, and how big (half width over the clump's radius): as closed as the
  // crown is, or as its look says (`ScanLook.cushionCards`, `cushionSize`); a mid card as much bigger as its big card is.)
  const cushionCardsOf = (sp: number) => looks[sp].cushionCards ?? Math.round(1 + (CUSHION_CARDS - 1) * closedOf(sp));
  const cushionSizeByClosed = (sp: number) => CUSHION_SIZE_OPEN + (CUSHION_SIZE - CUSHION_SIZE_OPEN) * closedOf(sp);
  const cushionSizeOf = (sp: number) => looks[sp].cushionSize ?? cushionSizeByClosed(sp);
  const fixedCards: (FixedCards | null)[] = plan.variants.map((v) => {
    const l = looks[v.species];
    const half = scanned ? nearCardHalf(l) : 0;
    if (half <= 0) return null;
    // (A palm's: two of its leaves (or long stretches of one) a clump, and no big cards under them.)
    return l.spray === "whole" || l.spray === "fan" ? { half, fill: 1, most: 2, big: 0, bigSize: 1, hang: 0 } : l.spray === "tufts"
        ? // (A pine's shoots, each a few tufts with air between: as many to a clump as it is dense, and no big
          // card under them, whose picture a clump wide, close to, was a lump, a broad leaf's.)
          // (A dense pine's clump is a cushion, nearly opaque: under its tufts one big card a clump wide, its
          // branch's tufts at their size (`pineBranch`), the mass the near ones lay their spikes over.)
          // (One with pictures of its cushions: those on its big cards, a few a clump, and fewer tufts over them,
          // at its rim and close to.)
          l.cushion
          ? { half, fill: (PINE_FILL + PINE_FILL_DENSE * (1 - species[v.species].openness)) * CUSHION_TUFTS, most: 24, big: cushionCardsOf(v.species), bigSize: cushionSizeOf(v.species), hang: 0, rise: 0.8 }
          : { half, fill: PINE_FILL + PINE_FILL_DENSE * (1 - species[v.species].openness), most: 36, big: species[v.species].openness < PINE_CUSHION_OPEN ? 1 : 0, bigSize: 1, hang: 0, rise: 0.8 }
        : l.spray === "sprays"
        ? // (Needles and scales in whole sprays leave more air between them: three big cards under them.)
          // (One with pictures of its pads (a Monterey cypress's shelves): those on its big cards, as a pine's
          // cushions, and its sprays fewer over them.)
          l.cushion
          ? // (A pad thickened in layers (`padThick`, a coastal cypress's) has as many sprays as a crown without pads, some
            // hanging from its underside: the wood leading into a shelf clothed near it, not bare sticks up to a disc.)
            // (And its limbs clothed in short sprays below each shelf, `clothe`.)
            { half, fill: 0.5 * (l.padThick ? 1 : CUSHION_SPRAYS), most: 24, big: cushionCardsOf(v.species), bigSize: cushionSizeOf(v.species), hang: l.padThick ? PAD_SPRAY_HANG : 0, clothe: l.padThick ? PAD_CLOTHE : 0 }
          : { half, fill: 0.5, most: 36, big: 3, bigSize: 1.3, hang: l.hang ?? 0 }
        : // (A weeping tree's sprays hang less over its crown's top, over the arches of its limbs.)
          { half, fill: 0.5, most: 36, big: 2, bigSize: 1.15, hang: l.hang ?? 0, hangTop: l.spray === "weeping" ? WEEPING_HANG_TOP : 0, lift: clothed(species[v.species]) };
  });
  // (A palm's leaves are its fronds, drawn as they are: `frondSets`. Its clumps are only for its light.)
  const isPalm = grown.map((g) => !!g.palm);
  const noDabs = sheeted.map((k, v) => k || isPalm[v]);
  // (A pine's mid cards stand up, its big card's cushion of tufts flat beneath and domed above.)
  const midRises = plan.variants.map((v) => (looks[v.species].spray === "tufts" ? PINE_MID_RISE : 0));
  // (A pine with pictures of its cushions stands its big cards upright, its mid tree's too: the shader turns them to the eye.)
  const cushioned = plan.variants.map((v) => scanned && !!looks[v.species].cushion);
  // (One with pictures of its canopy has bigger mid cards, each a strip of several cushions as wide as they are.)
  // (An open pine's mid cards smaller, as its near ones are: its clumps with air between.)
  const midSizes = plan.variants.map((v) => (scanned && looks[v.species].cushionFar ? CANOPY_SIZE : scanned && looks[v.species].cushion ? Math.max((1.45 - CUSHION_MID_OPEN * (1 - closedOf(v.species))) * (cushionSizeOf(v.species) / cushionSizeByClosed(v.species)), looks[v.species].padThick ? cushionSizeOf(v.species) * PAD_MID : 0) : 1.45));
  const dabSets: Pieces[] = TIER_SHAPES.map((s, t) => (real && t === 0 ? cardPieces(grown, 12, 0.8, noDabs, fixedCards, undefined, cushioned) : real && t === 1 ? cardPieces(grown, 2, 1.45, noDabs, undefined, midRises, cushioned, midSizes) : lobed ? withLobes(dabPieces(grown, s, "leaves", t <= 1 ? noDabs : isPalm), lobes) : dabPieces(grown, s, "leaves", isPalm)));
  const frondSets: Pieces[] = TIER_SHAPES.map((_, t) => palmPieces(grown, t));
  // (Mid trees too, in longer, coarser sheets: drawn as dabs, a conifer passing from near to mid changed
  // from boughs to blots, pixel by pixel, a speckle over the whole hand-over.)
  const sheetSets: Pieces[] = TIER_SHAPES.map((_, t) => {
    const p = sheetPieces(grown, t <= 1 ? sheetKinds : sheetKinds.map(() => -1), t === 1);
    return lobed ? withLobes(p, lobes) : p;
  });
  const strokeSets: Pieces[] = TIER_SHAPES.map((s) => dabPieces(grown, s, "stroke"));
  const woodSets: Pieces[] = TIER_SHAPES.map((s) => woodPieces(grown, s));
  const makeArgs = (sets: Pieces[], lists = TIERS) => {
    const a = new Uint32Array(Math.max(1, lists * V) * 5);
    sets.forEach((set, t) =>
      set.ranges.forEach((r, v) => {
        a.set([r.indexCount, 0, r.firstIndex, r.baseVertex, 0], (t * V + v) * 5);
      }),
    );
    return new THREE.IndirectStorageBufferAttribute(a, 5);
  };
  const dabArgs = makeArgs(dabSets);
  const woodArgs = makeArgs(woodSets, LISTS);
  // (The near wood's depths: each draws its variant's first bands, thickest first, for the trees on its list.)
  woodSets[0].ranges.forEach((r, v) => {
    for (let d = 0; d < WOOD_DEPTHS; d++) woodArgs.array.set([r.bands?.[d]?.indexCount ?? r.indexCount, 0, r.firstIndex, r.baseVertex, 0], ((TIERS + d) * V + v) * 5);
  });
  const strokeArgs = makeArgs(strokeSets);
  const sheetArgs = makeArgs(sheetSets);
  const frondArgs = makeArgs(frondSets);
  const dabArgsStore = storage(dabArgs, "uint", dabArgs.array.length);
  const woodArgsStore = storage(woodArgs, "uint", woodArgs.array.length);
  const strokeArgsStore = storage(strokeArgs, "uint", strokeArgs.array.length);
  const sheetArgsStore = storage(sheetArgs, "uint", sheetArgs.array.length);
  const frondArgsStore = storage(frondArgs, "uint", frondArgs.array.length);

  // ---- Uniforms. ----

  const uSun = uniform(new THREE.Vector3(0.4, 0.8, 0.3).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.0, 0.96, 0.88));
  const uShadeTint = uniform(new THREE.Vector3(0.42, 0.48, 0.58));
  const uWind = uniform(new THREE.Vector3(1, 0, 3));
  const uTime = uniform(0);
  const uCam = uniform(new THREE.Vector3());
  const uPlanes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), "vec4");
  /** Pixels in the picture a metre a metre away covers. */
  const uPxPerM = uniform(1000);
  const uDetail = uniform(new THREE.Vector4(DEFAULT_DETAIL.nearPx, DEFAULT_DETAIL.farPx, DEFAULT_DETAIL.band, DEFAULT_DETAIL.range));
  const uStyle = uniform(new THREE.Vector4());
  const uStyle2 = uniform(new THREE.Vector4());
  /** selfShade, fullLight, bark, faceEye. */
  const uStyle3 = uniform(new THREE.Vector4(0.5, 0.65, 0, 0.35));
  /** lobe, bulge, warm, cool. */
  const uStyle4 = uniform(new THREE.Vector4(0, 0, 0, 0));
  /** chroma, rim, sprigs, bright. */
  const uStyle5 = uniform(new THREE.Vector4(1, 0, 0, 1));
  /** leafSize (m). */
  const uLeafSize = uniform(0.22);
  /** Each kind's leaf at the coarsest density, a share of its mark's half width: the drawn marks', then the painted ones' once in (paintedMarks.ts). */
  const uLeafShare = MARK_KINDS.map((k) => uniform(LEAF_SHARE[k]));
  /**
   * The finest a mid dab's cluster may be at the coarsest, a density's index: a gathered dab the second with
   * the drawn marks; with the painted ones, whose coarsest clusters' leaves are already small, as its leaf size says.
   */
  const uMidDensity = uniform(1);
  /** throughPower, throughWarp, throughVary, moss. */
  const uThrough = uniform(new THREE.Vector4(4, 0, 0, 0));
  /** structure, density (styles.ts). */
  const uLight = uniform(new THREE.Vector4(1, 1, 0, 0));
  /** Below this a dab's texel is not drawn: next to nothing with alpha to coverage, half without it. */
  const uAlphaCut = uniform(0.02);

  // ---- The pass that finds the trees in view. ----

  /** How much of a tree each tier draws: the share of the pattern below which it is drawn, from and to. */
  const tierShares = (px: Float) => {
    const near = clamp(px.sub(uDetail.x.mul(float(1).sub(uDetail.z))).div(uDetail.x.mul(uDetail.z).mul(2)), 0, 1);
    const far = clamp(px.sub(uDetail.y.mul(float(1).sub(uDetail.z))).div(uDetail.y.mul(uDetail.z).mul(2)), 0, 1);
    return { near, far };
  };

  /**
   * How big a tree is for choosing its tier (m): its height; a palm's, at most twice its crown's size, the
   * larger of its crown's width and depth. A tall palm's stem is a line, its crown a small part of it: by its
   * height, a 22 m fan palm drew its near crown from 200 m off.
   */
  const tierSize = (r1: Vec4, species: UInt): Float => {
    const palm = speciesR.element(species.mul(SPECIES_ROWS).add(7)).w;
    const crown = max(r1.z.mul(2), r1.x.sub(r1.y)).mul(2);
    return select(palm.greaterThan(0.5), min(r1.x, crown), r1.x);
  };

  const cull = Fn(() => {
    const id = instanceIndex;
    If(id.lessThan(uint(N)), () => {
      const r0 = treesR.element(id.mul(TREE_ROWS));
      const r1 = treesR.element(id.mul(TREE_ROWS).add(1));
      const r3 = treesR.element(id.mul(TREE_ROWS).add(3));
      const v = uint(r3.w);
      // (A sphere round the whole tree, foot to top and crown wide, leant as far as it may.)
      const centre = vec3(r0.x, r0.y.add(r1.x.mul(0.5)), r0.z);
      const radius = max(r1.x.mul(0.55), r1.z).add(r1.x.mul(0.06));
      const seen = float(1).toVar();
      for (let p = 0; p < 6; p++) {
        const plane = uPlanes.element(p) as unknown as Vec4;
        If(dot(plane.xyz, centre).add(plane.w).lessThan(radius.negate()), () => {
          seen.assign(0);
        });
      }
      const dist = length(centre.sub(uCam));
      If(seen.greaterThan(0.5).and(dist.lessThan(uDetail.w)), () => {
        const vrow = variantsR.element(v.mul(2).add(1));
        const px = tierSize(r1, uint(vrow.z)).mul(uPxPerM).div(max(dist, float(0.1)));
        const { near, far } = tierShares(px);
        const base = uint(vrow.x);
        const n = uint(vrow.y);
        const put = (t: number) => {
          const slot = atomicAdd(countStore.element(uint(t * V).add(v)), uint(1));
          visibleW.element(base.add(n.mul(t)).add(slot)).assign(id);
        };
        If(near.greaterThan(0), () => {
          put(0);
          // (And on the list of its wood's depth: the bands whose thickest is a pixel's fraction across or more
          // where it comes nearest the eye.)
          const vrow0 = variantsR.element(v.mul(2));
          const pxPerR = r1.w.div(vrow0.w).mul(2).mul(uPxPerM).div(max(dist.sub(radius), float(0.1)));
          let depth: Float = float(0);
          for (const e of WOOD_BANDS) depth = depth.add(step(float(KEEP_THIN[0]), pxPerR.mul(e)));
          const d = uint(depth);
          const slot = atomicAdd(countStore.element(uint(TIERS * V).add(d.mul(V)).add(v)), uint(1));
          visibleW.element(base.add(n.mul(uint(TIERS).add(d))).add(slot)).assign(id);
        });
        If(near.lessThan(1).and(far.greaterThan(0)), () => put(1));
        If(far.lessThan(1), () => put(2));
      });
    });
  })().compute(Math.max(1, N));

  // The counts go into the draws' arguments, and are cleared for the next frame.
  const finish = Fn(() => {
    const k = instanceIndex;
    If(k.lessThan(uint(LISTS * V)), () => {
      const c = atomicLoad(countStore.element(k));
      woodArgsStore.element(k.mul(5).add(1)).assign(c);
      If(k.lessThan(uint(TIERS * V)), () => {
        dabArgsStore.element(k.mul(5).add(1)).assign(c);
        strokeArgsStore.element(k.mul(5).add(1)).assign(c);
        sheetArgsStore.element(k.mul(5).add(1)).assign(c);
        frondArgsStore.element(k.mul(5).add(1)).assign(c);
      });
      atomicStore(countStore.element(k), uint(0));
    });
  })().compute(Math.max(1, LISTS * V));

  // ---- What every tree's shaders share: which tree, its fit, its wind, its light. ----

  /** The tree this instance of variant `v` in tier `t` is (drawn from list `list`, the tier's own by default), and its rows. */
  const treeOf = (t: number, v: Float, list = t) => {
    const vrow0 = variantsR.element(uint(v).mul(2));
    const vrow1 = variantsR.element(uint(v).mul(2).add(1));
    const id = visibleR.element(uint(vrow1.x).add(uint(vrow1.y).mul(list)).add(instanceIndex));
    const r0 = treesR.element(id.mul(TREE_ROWS));
    const r1 = treesR.element(id.mul(TREE_ROWS).add(1));
    const r2 = treesR.element(id.mul(TREE_ROWS).add(2));
    const r3 = treesR.element(id.mul(TREE_ROWS).add(3));
    const r4 = treesR.element(id.mul(TREE_ROWS).add(4));
    const rows = Array.from({ length: SPECIES_ROWS }, (_, k) => speciesR.element(uint(vrow1.z).mul(SPECIES_ROWS).add(k)));
    const srow = (k: number) => rows[k];
    // (Its yaw's cosine and sine, once: every turn into and out of the tree's frame uses them.)
    const yawC = cos(r0.w);
    const yawS = sin(r0.w);
    return { vrow0, vrow1, r0, r1, r2, r3, r4, srow, yawC, yawS, tier: t };
  };
  type TreeRows = ReturnType<typeof treeOf>;

  /** How a variant is stretched to a tree: across, up its trunk, up its crown; and its wood's thickness. */
  const fitOf = (T: TreeRows) => {
    const across = T.r1.z.div(T.vrow0.z);
    const trunkUp = T.r1.y.div(max(T.vrow0.y, float(0.01)));
    const crownUp = T.r1.x.sub(T.r1.y).div(max(T.vrow0.x.sub(T.vrow0.y), float(0.01)));
    const wood = T.r1.w.div(T.vrow0.w);
    const point = (p: Vec3): Vec3 => {
      const y = select(p.y.lessThan(T.vrow0.y), p.y.mul(trunkUp), T.r1.y.add(p.y.sub(T.vrow0.y).mul(crownUp)));
      return vec3(p.x.mul(T.r3.z).mul(across), y, p.z.mul(across));
    };
    const normal = (n: Vec3): Vec3 => normalize(vec3(n.x.mul(T.r3.z).div(across), n.y.div(crownUp), n.z.div(across)));
    const radial = (n: Vec3): Vec3 => vec3(n.x.mul(T.r3.z), n.y, n.z);
    return { across, trunkUp, crownUp, wood, point, normal, radial, size: across.add(crownUp).mul(0.5) };
  };

  /** How light a tree's bark is beside its species': a tenth either way, by its own number (its tint and palette are its leaves'). */
  const barkTone = (T: TreeRows): Float => float(0.9).add(T.r2.w.mul(0.2));

  /** Into the world: leant, turned and stood at the tree's foot. */
  const toWorld = (T: TreeRows, q: Vec3): Vec3 => {
    const lx = q.x.add(T.r3.x.mul(q.y));
    const lz = q.z.add(T.r3.y.mul(q.y));
    const c = T.yawC;
    const s = T.yawS;
    return vec3(T.r0.x.add(lx.mul(c).add(lz.mul(s))), T.r0.y.add(q.y), T.r0.z.add(lz.mul(c).sub(lx.mul(s))));
  };
  const dirToWorld = (T: TreeRows, n: Vec3): Vec3 => {
    const c = T.yawC;
    const s = T.yawS;
    return vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s)));
  };
  /** A direction in the world, into the tree's own frame (before its yaw). */
  const dirToTree = (T: TreeRows, n: Vec3): Vec3 => {
    const c = T.yawC;
    const s = T.yawS;
    return vec3(n.x.mul(c).sub(n.z.mul(s)), n.y, n.z.mul(c).add(n.x.mul(s)));
  };

  /**
   * How a point of the tree (its own frame, fitted) moves in the wind. The whole tree leans with the gusts
   * as they reach it, a tall one later and slower; each limb swings about its foot on its own beat, by how
   * far out along it the point is. `limb` is the limb's foot (fitted); `onLimb` 0 for a stem.
   */
  const windAt = (T: TreeRows, p: Vec3, limb: Vec3, onLimb: Float): Vec3 => {
    const h = T.r1.x;
    const stiff = T.srow(2).w;
    const speed = uWind.z;
    const dir = vec2(uWind.x, uWind.y);
    const dirTree = dirToTree(T, vec3(dir.x, 0, dir.y));
    // (The gust at the tree, as it was a moment ago at its crown: gusts roll downwind at about the wind's speed, in waves of tens of metres.)
    const lag = sqrt(h).mul(0.15);
    const along = dot(vec2(T.r0.x, T.r0.z), dir);
    const across = dot(vec2(T.r0.x, T.r0.z), vec2(dir.y.negate(), dir.x));
    const wave = along.sub(speed.mul(uTime.sub(lag)));
    const gust = float(0.55)
      .add(sin(wave.mul(0.11)).mul(0.24))
      .add(sin(wave.mul(0.047).add(across.mul(0.021))).mul(0.2))
      .add(sin(wave.mul(0.34).add(across.mul(0.13)).sub(uTime.mul(0.45))).mul(0.14));
    // (Its own sway: about half a cycle a second for a tree of 15 m, slower for a taller one.)
    // (A palm's tall unbranched stem bends far further than a tree's trunk, and its crown follows its foot a
    // moment late, the bend running up it; shorter young trees flex slightly more than mature timber.)
    const palm = min(T.srow(7).w, float(1));
    const youngFlex = mix(float(0.68), float(1), smoothstep(float(3.5), float(11.0), h));
    const stiffTrunk = stiff.mul(mix(youngFlex, float(1), palm));
    const rawPush = min(float(0.008).add(speed.mul(0.032)).add(speed.mul(speed).div(115)), float(4));
    const push = rawPush.mul(float(1).sub(stiffTrunk.mul(0.82)));
    const up = clamp(p.y.div(h), 0, 1);
    const beat = float(2.6).div(sqrt(max(h, float(1)))).mul(uTime).add(T.r2.w.mul(6.283)).sub(up.mul(palm).mul(0.9));
    const lean = push.mul(gust).add(sin(beat).mul(push.mul(0.25).add(0.02))).mul(h).mul(0.03).mul(float(1).add(palm.mul(1.6)));
    const trunk = vec3(dirTree.x, 0, dirTree.z).mul(lean.mul(up.mul(up)));
    // (A limb: its own beat, from where it leaves the trunk, decorrelated within whorls.)
    const arm = length(p.sub(limb));
    const armEff = arm.add(min(arm, float(0.6)).mul(0.35));
    const phase = sin(limb.x.mul(31.7).add(limb.y.mul(13.3)).add(limb.z.mul(27.1))).mul(3.1416).add(T.r2.w.mul(17));
    const swing = sin(uTime.mul(float(2.1).add(speed.mul(0.06))).add(phase)).add(gust.sub(0.5).mul(1.2));
    const limbMove = vec3(dirTree.x.mul(0.7), 0.45, dirTree.z.mul(0.7))
      .mul(swing.mul(armEff).mul(float(0.014).add(push.mul(0.018))).mul(float(1).sub(stiffTrunk.mul(0.52))))
      .mul(onLimb);
    return trunk.add(limbMove);
  };

  /**
   * Steps a ray towards the sun is marched in through a tree's box of light, by tier: fewer far off, where a
   * dab is a few pixels and there are thousands of trees. Each step is put at a place of its own along its
   * share of the way, so fewer steps are as bright on the whole, only rougher dab to dab.
   */
  const LIGHT_STEPS = [6, 3, 3];
  /**
   * What a tree's own leaves and wood leave of the sun and the sky at `at` (the world), from its variant's box of
   * light (light.ts): the point carried back into the variant's frame (the fit undone), and marched from there
   * towards the sun, the sun's direction stretched as the crown is, adding up the extinction crossed (Monsi and
   * Saeki: exp(-sum)), in its tier's LIGHT_STEPS steps each a share of the way out of the box, put at a place along its share
   * of its own (`seed`, 0..1, a piece's own number: the same every frame); the sky, read where it is.
   */
  const volumeAt = (T: TreeRows, at: Vec3, seed: Float, stepsOver?: number) => {
    const fit = fitOf(T);
    const vi = uint(T.r3.w);
    const lo = lightBoxR.element(vi.mul(2)).xyz;
    const span = lightBoxR.element(vi.mul(2).add(1)).xyz;
    // (Into the tree's frame, unleant, unstretched, unmirrored: fitOf's `point` undone. The ray towards the sun
    // starts where the crown's stretch alone puts it, below the crown's base too, as its direction is the
    // crown's stretch's (light.ts `worldToCrownFit`): the trunk's below the base bent a ray from the lower trunk
    // where it met the crown. The sky is read where the point is, the trunk's stretch and all.)
    const l = dirToTree(T, at.sub(T.r0.xyz));
    const inCrown = T.vrow0.y.add(l.y.sub(T.r1.y).div(max(fit.crownUp, float(1e-4))));
    const pyHere = select(l.y.lessThan(T.r1.y), l.y.div(max(fit.trunkUp, float(1e-4))), inCrown);
    const qx = l.x.sub(T.r3.x.mul(l.y)).mul(T.r3.z).div(fit.across);
    const qz = l.z.sub(T.r3.y.mul(l.y)).div(fit.across);
    const p = vec3(qx, inCrown, qz);
    const here = vec3(qx, pyHere, qz);
    const s = dirToTree(T, uSun);
    const d = normalize(vec3(s.x.sub(T.r3.x.mul(s.y)).mul(T.r3.z).div(fit.across), s.y.div(fit.crownUp), s.z.sub(T.r3.y.mul(s.y)).div(fit.across)));
    const [cx, cy, cz] = LIGHT_CELLS;
    const cell = span.div(vec3(cx, cy, cz));
    // (Where the ray leaves the box.)
    const safe = (c: Float): Float => select(c.abs().lessThan(1e-5), float(1e-5), c);
    const inv = vec3(1).div(vec3(safe(d.x), safe(d.y), safe(d.z)));
    const ta = lo.sub(p).mul(inv);
    const tb = lo.add(span).sub(p).mul(inv);
    const tFar = max(ta, tb);
    const t1 = min(min(tFar.x, tFar.y), tFar.z);
    const tNear = min(ta, tb);
    // (The box's cells are a blur of the leaves about a metre wide: from a shoot on the crown's sunny side, the
    // first cell and a half towards the sun is mostly its own and its neighbours' blur, which would shade it as
    // if it were inside. The shoot's own side away from the sun is its facing's to darken.)
    const reach = min(min(cell.x, cell.y), cell.z).mul(1.5);
    const t0 = max(max(max(tNear.x, tNear.y), tNear.z), reach);
    const steps = stepsOver ?? LIGHT_STEPS[T.tier];
    const dt = max(t1.sub(t0), float(0)).div(steps);
    // (Its variant's slot in the texture.)
    const col = floor(T.r3.w.div(lightPack.perColumn).add(1e-3));
    const offset = vec3(col.mul(cx), 0, T.r3.w.sub(col.mul(lightPack.perColumn)).mul(cz));
    const dims = vec3(lightPack.width, lightPack.height, lightPack.depth);
    const read = (q: Vec3): Vec4 => {
      const texel = clamp(q.sub(lo).div(span).mul(vec3(cx, cy, cz)), vec3(0.5), vec3(cx - 0.5, cy - 0.5, cz - 0.5)).add(offset);
      return texture3D(lightTex, texel.div(dims), float(0));
    };
    const jitter = seed.mul(12.9898).add(78.233).sin().mul(43758.5453).fract();
    // (Only where the style asks for it: with `structure` 0 the reads are skipped, the branch the same for all.)
    const got = Fn(() => {
      const r = vec2(0, 1).toVar();
      If(uLight.x.greaterThan(0), () => {
        let tau: Float = float(0);
        for (let i = 0; i < steps; i++) {
          const q = read(p.add(d.mul(t0.add(dt.mul(jitter.add(i)))))).r;
          tau = tau.add(q.mul(q));
        }
        tau = tau.mul(dt).mul(SIGMA_MAX).mul(select(t1.greaterThan(t0), float(1), float(0)));
        // (The sky: read a cell out from the crown's middle, past the same blur; at the nearest cell where a point
        // is past the box's sides, whose outermost cells see it all.)
        const mid = lo.add(span.mul(0.5));
        const out = normalize(vec3(here.x.sub(mid.x), here.y.sub(mid.y).mul(0.5), here.z.sub(mid.z)).add(vec3(0, 1e-3, 0)));
        r.assign(vec2(tau, read(here.add(out.mul(cell))).g));
      });
      return r;
    })();
    return { tau: got.x, sky: got.y };
  };

  /**
   * The light on a piece of the tree at `at` (the world) facing `n` (its crown's form, left out): the sun, as
   * much of it as gets through the crown between (Monsi and Saeki: it falls off as exp(-k L) over the length L
   * of crown it crosses), and the sky, as much as the crown above lets through; and both as much as its stand
   * leaves it (`standOn`). The crown is its own leaves and wood (`volumeAt`) as far as the style's `structure`
   * says, and its ellipsoid for the rest; `seed` is the piece's own number, 0..1.
   */
  const crownAt = (T: TreeRows, at: Vec3, n?: Vec3, seed?: Float, steps?: number) => {
    const k = T.srow(3).x.mul(uStyle3.x);
    const ry = max(T.r1.x.sub(T.r1.y).mul(0.5), float(0.05));
    const rx = max(T.r1.z, float(0.05));
    const centre = vec3(T.r0.x, T.r0.y.add(T.r1.y).add(ry), T.r0.z);
    const scale = vec3(rx, ry, rx);
    const p = at.sub(centre).div(scale);
    /** How far (m) from `p` along `d` until the crown is left. */
    const crossing = (d: Vec3): Float => {
      const ds = d.div(scale);
      const a = dot(ds, ds);
      const b = dot(p, ds);
      const c = dot(p, p).sub(1);
      return max(b.negate().add(sqrt(max(b.mul(b).sub(a.mul(c)), float(0)))).div(a), float(0));
    };
    // (The light crosses leaves only in the crown's leafy shell: its outer `foliageDepth`, at least a
    // clump deep. It goes through the shell here and the shell on the far side, and the hollow heart
    // between costs it nothing; and a crown's outline is not its ellipsoid, so the first metre or so of
    // what the ellipsoid counts is air about a narrower crown.)
    const shell = max(T.srow(3).y, float(0.15)).mul(min(rx, ry));
    const leafy = (d: Vec3): Float => min(max(crossing(d).sub(min(rx, ry).mul(0.18)), float(0)), shell.mul(2));
    const vol = volumeAt(T, at, seed ?? float(0.5), steps);
    // (Its own leaves taken as they are, as thick as the style's `density` says: `selfShade` was the ellipsoid's
    // amends for a crown with no gaps. The sky a piece sees past them: never less than what the leaves pass on
    // to one another.)
    const sunIn = mix(exp(k.negate().mul(leafy(uSun))), exp(vol.tau.mul(uLight.y).negate()), uLight.x);
    const sky = mix(mix(float(0.4), float(1), exp(k.negate().mul(0.6).mul(leafy(vec3(0, 1, 0))))), mix(float(0.3), float(1), pow(vol.sky, uLight.y)), uLight.x);
    const cloud = world.sun ? world.sun(vec2(at.x, at.z)) : float(1);
    // (Which way the crown as a whole faces here: its ellipsoid's normal. The shape a painter lights first.)
    const form = normalize(p.div(scale));
    const stand = standOn(T, at, n ?? form, k);
    return { sunIn: sunIn.mul(stand.sun), sky: sky.mul(stand.sky), standSky: stand.sky, form, cloud };
  };

  /**
   * What a tree's stand (stand.ts) leaves of the sky and the sun at `at`, facing `n`: its neighbours' crowns
   * are walls standing round it, as far as each way is closed, up to their top. The sky they hide is what
   * lies below their top as seen from here (sin² of its elevation, of a uniform sky): the way the piece
   * faces, as far as it faces sideways, and all round, as far as it faces up. The sun is hidden as far as its
   * ray, rising to the walls' top, runs through them first (exp(-k L), their leaves taken as the tree's own).
   * So a wood's interior is dark from its floor up to its canopy, and an edge tree's open side is lit.
   */
  const standOn = (T: TreeRows, at: Vec3, n: Vec3, k: Float) => {
    const S = T.r4;
    const top = floor(S.w.div(1024));
    const wall = S.w.sub(top.mul(1024)).mul(0.1);
    const rise = max(top.mul(0.1).sub(at.y.sub(T.r0.y)), float(0));
    const q = vec2(at.x.sub(T.r0.x), at.z.sub(T.r0.z));
    const nearest = T.r1.z.mul(0.15);
    const below = (d: Float): Float => rise.mul(rise).div(rise.mul(rise).add(d.mul(d)).add(1e-4));
    const nh = vec2(n.x, n.z);
    const side = length(nh);
    const u = nh.div(max(side, float(1e-4)));
    const closedThere = clamp(S.x.sub(dot(u, S.yz)), 0, 1);
    const lostThere = closedThere.mul(below(max(wall.sub(dot(q, u)), nearest)));
    const lostRound = S.x.mul(below(max(wall, nearest)));
    // (Never below STAND_SKY: light comes down through the canopy's gaps and off the leaves round about, and
    // a wood's floor is dim, not black.)
    const sky = max(float(1).sub(mix(lostRound, lostThere, side)), float(STAND_SKY));
    // (The sun: closed the way it comes from as far as the stand is; its ray runs `inside` metres through the
    // walls before it is over their top.)
    const sunH = vec2(uSun.x, uSun.z);
    const sunSide = max(length(sunH), float(1e-4));
    const s = sunH.div(sunSide);
    const closedSun = clamp(S.x.sub(dot(s, S.yz)), 0, 1);
    const run = rise.mul(sunSide).div(max(uSun.y, float(0.05)));
    const inside = max(run.sub(max(wall.sub(dot(q, s)), float(0))), float(0));
    const sun = float(1).sub(closedSun.mul(float(1).sub(exp(k.negate().mul(inside).div(sunSide)))));
    return { sky, sun };
  };
  type Crown = ReturnType<typeof crownAt>;
  /**
   * How much sun a piece facing `n` gets: all of it from well short of square-on, none from `wrap` past its
   * side (as a painter lights a form, and Couch Golf Club's own trees: smoothstep(-wrap, 0.65, n . sun)).
   */
  const sunOn = (C: Crown, n: Vec3, wrap: Float): Float => smoothstep(wrap.negate(), uStyle3.y, dot(n, uSun)).mul(C.sunIn).mul(C.cloud);

  /** Into the air between it and the eye. */
  const intoAir = (col: Vec3, at: Vec3): Vec3 => (world.air ? world.air(col, at) : col);
  // (The scene's fog only where the host gives no air of its own: its air is the whole of the haze, in the
  // colour already, and the fog over it would put the haze on twice, the far trees pale where the ground is not.)
  const sceneFog = !world.air;

  /** How much of a tree a tier draws, by its size in the picture: from and to, in the pattern's shares. */
  const sharesFor = (t: number, T: TreeRows): Vec2 => {
    const centre = vec3(T.r0.x, T.r0.y.add(T.r1.x.mul(0.5)), T.r0.z);
    const dist = length(centre.sub(cameraPosition));
    const px = tierSize(T.r1, uint(T.vrow1.z)).mul(uPxPerM).div(max(dist, float(0.1)));
    const { near, far } = tierShares(px);
    // (Thinned out to nothing over the last tenth of the range.)
    const gone = smoothstep(uDetail.w.mul(0.9), uDetail.w, dist);
    const to = t === 0 ? near : t === 1 ? far : float(1);
    const from = t === 0 ? float(0) : t === 1 ? near : far;
    return vec2(from, to.mul(float(1).sub(gone)));
  };

  /** A share of a fixed pattern on the screen, 0..1, per pixel: an integer hash of where the pixel is. */
  const pixelShare = (): Float => {
    const x = uint(screenCoordinate.x);
    const y = uint(screenCoordinate.y);
    let h: UInt = bitXor(x.mul(uint(0x27d4eb2d)), y.mul(uint(0x165667b1)));
    h = bitXor(h, shiftRight(h, uint(15))).mul(uint(0x2c1b3c6d));
    h = bitXor(h, shiftRight(h, uint(12)));
    return float(h.bitAnd(uint(0xffff))).div(65536);
  };
  /**
   * How much of a piece of leaves (a realistic card, dab or sheet) a tier draws, 0..1, by its own number: the
   * pieces of a tree passing between tiers are handed over one by one, each growing in over a share of
   * PIECE_BAND of the hand-over as the other tier's shrinks away, the same in both tiers for the same share.
   * Handed over pixel by pixel instead, the two tiers' leaves, which do not lie in the same places, were a
   * speckle of sky inside the crown and of leaves outside it over the whole hand-over.
   */
  const pieceShare = (shares: Vec2, own: Float): Float => {
    // (Its own share, decorrelated from the number that chooses its picture and its turn.)
    const u = own.mul(13.71).add(0.37).fract().mul(1 - PIECE_BAND);
    const grow = (s: Float) => smoothstep(u, u.add(PIECE_BAND), s);
    return grow(shares.y).mul(float(1).sub(grow(shares.x)));
  };
  const handOver = (shares: Vec2) => {
    const s = pixelShare();
    Discard(s.lessThan(shares.x).or(s.greaterThanEqual(shares.y)));
  };

  // (The realistic look's cards with photographs: a row of cards for each species here, its three near ones
  // and its big one (sprays.ts); until the photographs come, its kind's two drawn sprays in their places.)
  const cardRows = Math.max(1, usedSpecies.length);
  /** A card's cell in the photographs' atlas (texels square). */
  const cardCell = scanOpts?.leafCell ?? (cardRows <= 6 ? 512 : 256);
  const uCardGrid = uniform(new THREE.Vector2(SPRAY_COLS, cardRows));
  const drawnCards = (): THREE.DataTexture => {
    const drawn = leafAtlasPixels();
    const C = 256;
    const px: Pixels = { data: new Uint8Array(SPRAY_COLS * C * cardRows * C * 4), width: SPRAY_COLS * C, height: cardRows * C };
    usedSpecies.forEach((sp, row) => {
      const kind = Math.max(0, LEAF_KIND_ROWS.indexOf(species[sp].leafKind));
      for (let c = 0; c < SPRAY_COLS; c++) {
        const { u0, v0 } = leafCell(kind, c % 2);
        const sx = Math.round(u0 * drawn.width);
        const sy = Math.round(v0 * drawn.height);
        for (let j = 0; j < C; j++) px.data.set(drawn.data.subarray(((sy + j) * drawn.width + sx) * 4, ((sy + j) * drawn.width + sx + C) * 4), ((row * C + j) * px.width + c * C) * 4);
      }
    });
    return atlasTexture(coverageMips(px, C, ALPHA_CUT, 0), 1);
  };
  const atlas = scanned ? drawnCards() : real ? markAtlas("leaves") : look === "painterly" ? markAtlas("painterly") : look === "sculpted" ? markAtlas("sculpted") : markAtlas("dabs", 128, makeDabPixels());
  // (A painterly conifer's sheets carry boughs of needles of their own; a realistic one's, its needle sprays.)
  const sheetAtlas = look === "painterly" && sheeted.some((k) => k) ? markAtlas("sheets", SHEET_CELL, undefined, 0.3) : null;

  /** The leaf texture nodes that read the atlas, so the photographs' cards can take its place. */
  const atlasNodes: ReturnType<typeof texture>[] = [];
  // (The cards as they are now: a shader built after the photographs came reads theirs from the start.)
  let cardsTex: THREE.DataTexture = atlas;
  // (The painterly look's sheets as they are now: drawn, then painted.)
  const sheetNodes: ReturnType<typeof texture>[] = [];
  let sheetTex: THREE.DataTexture | null = sheetAtlas;
  const markTex = (marks: THREE.Texture, uv: Vec2) => {
    const n = texture(marks === atlas ? cardsTex : marks === sheetAtlas && sheetTex ? sheetTex : marks, uv);
    if (marks === atlas) atlasNodes.push(n);
    if (marks === sheetAtlas) sheetNodes.push(n);
    return n;
  };

  // ---- The dabs. ----

  /**
   * The light through a leaf, as Barré-Brisebois's model has it (GDC 2011): to an eye looking towards the sun
   * through it, the sun's light bent a little by the leaf's facing `n` (`throughWarp`), gathered about the sun
   * as `throughPower` says, and as thin as the leaf is: `own` (0..1) its own number, which `throughVary`
   * turns into a thickness of its own (each leaf its own, so a backlit crown is not one lime green).
   */
  const throughView = (n: Vec3, eye: Vec3, own: Float): Float => throughBent(n, eye).mul(leafThin(own));
  /** The model's view term alone: how squarely the eye looks into the sun through a leaf facing `n`. */
  const throughBent = (n: Vec3, eye: Vec3): Float => pow(clamp(dot(eye, uSun.add(n.mul(uThrough.y)).negate()), 0, 1), uThrough.x);
  /** How thin a leaf is for its own number (0..1), as far as `throughVary` says: 1 on average. */
  const leafThin = (own: Float): Float => mix(float(1), own.mul(1.3).add(0.35), uThrough.z);
  /**
   * How thin the crown is to the sun here, for the light through its leaves: the share of the sun that reaches
   * a leaf (Monsi and Saeki) and how deep its clump is, and each card or sheet a thickness of its own, as far
   * as `throughVary` says. With none, the square root of the sun's share, as the looks had it.
   */
  const crownThin = (C: Crown, depth: Float, own: Float): Float => mix(sqrt(C.sunIn), pow(C.sunIn, float(0.75)).mul(float(1).sub(depth.mul(0.6))).mul(own.add(0.5)), uThrough.z);

  /**
   * The dabs of a tier: its leaves, or (`stroke`) the far tier's one upright stroke for each trunk; `card`, the
   * realistic look's leaf cards; `sheet`, a conifer's boughs as sheets lying along them (geometry.ts
   * `sheetPieces`): each vertex where it is, the sheet's top and underside lit and drawn each as itself.
   */
  const dabMaterial = (t: number, stroke: boolean, card = false, sheet = false) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
    const marks = sheet && sheetAtlas ? sheetAtlas : atlas;
    m.alphaToCoverage = !stroke;
    const aDab = attribute<"vec4">("aDab", "vec4");
    const aNormal = attribute<"vec4">("aNormal", "vec4");
    const aOffset = attribute<"vec4">("aOffset", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const T = treeOf(t, aLimb.w);
    const fit = fitOf(T);
    const own = aDab.w;
    let colour: Vec3 = vec3(0);
    let position: Vec3;
    // (A lobed look's dabs are lit pixel by pixel, over their lobe: what the vertex hands on for it.)
    let lobeLight: { shade: Vec4; lit: Vec4; rim: Vec3; q: Vec3; eye: Vec3; form: Vec3; corner: Vec3; through: Vec4 } | null = null;
    // (The light through the leaves, for the pixel to finish, and a sheet's two sides' colours, where unlobed.)
    let thruV: { col: Vec4; n: Vec3; eye: Vec3 } | null = null;
    let sheetCols: { top: Vec3; under: Vec3 } | null = null;
    /** 1 on a pine's card (its needles' outline kept soft: `PINE_SOFT`), else 0. */
    let pineCard: Float | null = null;
    /** Whether this is a pine's photographed cushion or canopy card (a near big card, a mid card or a far dab), whose warmth its texels keep. */
    let photoBig: Float | null = null;
    /** A flowering species' card (`ScanLook.flowers`): its flowers' colour over its leaves' (linear), and whether it has any; and the air's own light here. */
    let flowerV: Vec4 | null = null;
    let flowerAir: Vec4 | null = null;
    let sheetFace: Vec3 | null = null;
    // (Which picture in the atlas a sculpted dab takes: a sprig, or one of three discs.)
    // (Only on the upper half of its lobe, as sprigs stand on the tops of clay masses: from below they would
    // show as scraps.)
    const sprig = look === "sculpted" && t === 0 && lobed ? step(float(1).sub(uStyle5.z), own).mul(step(attribute<"vec4">("aLobe", "vec4").y, positionGeometry.y)) : float(0);

    if (!stroke) {
      // Where the dab's centre is, in the wind.
      let centre = fit.point(positionGeometry);
      const limb = fit.point(aLimb.xyz);
      const onLimb = select(aLimb.y.lessThan(-0.5), float(0), float(1));
      // (A sheet bends: each of its points moves as the wood there does, and its tip bobs as a bough's does.)
      const along = aDab.y.mul(0.5).add(0.5);
      const bob = sheet ? vec3(0, sin(uTime.mul(3.1).add(own.mul(40))).mul(aDab.z.mul(fit.size).mul(0.05).mul(along.mul(along))).mul(clamp(uWind.z.div(6), 0.1, 1.5)), 0) : vec3(0);
      const blown = windAt(T, centre, limb, onLimb).add(bob);
      // (Its lobe's centre, carried by the same wind as the dab, and how far it reaches: lobes.ts.)
      const aLobe = lobed ? attribute<"vec4">("aLobe", "vec4") : null;
      const lobeAt = aLobe ? toWorld(T, fit.point(aLobe.xyz).add(blown)) : null;
      const lobeR = aLobe ? max(aLobe.w.mul(fit.size), float(0.05)) : null;
      // (A sprig stands out of its own clump, away from its lobe's middle, where it shows: not on the lobe's
      // ball, which reaches past the crown's dabs here and there and would leave it in the air.)
      if (aLobe && look === "sculpted") {
        const lc = fit.point(aLobe.xyz);
        const out = centre.sub(lc);
        const onSkin = centre.add(out.div(max(length(out), float(1e-3))).mul(aDab.z.mul(fit.size).mul(0.6)));
        centre = mix(centre, onSkin, sprig);
      }
      const tuftSway = !sheet
        ? vec3(
            sin(uTime.mul(2.9).add(own.mul(37.0))),
            cos(uTime.mul(2.3).add(own.mul(53.0))).mul(0.6),
            cos(uTime.mul(2.6).add(own.mul(41.0))),
          ).mul(
            aDab.z
              .mul(fit.size)
              .mul(0.035)
              .mul(clamp(uWind.z.div(5), 0.08, 1.4))
              .mul(float(1).sub(T.srow(2).w.mul(0.45)))
              .mul(max(onLimb, smoothstep(float(0.15), float(0.45), centre.y.div(max(T.r1.x, float(1)))))),
          )
        : vec3(0);
      const at = toWorld(T, centre.add(blown).add(tuftSway));
      // (The lobe it is lit by: the one whose ball the eye's ray through it meets first, as solid masses hide
      // one another; its own, nearest, where the ray meets none (a leaf standing out of the crown's outline).
      // Lobes overlap, and lit each by its own the dabs of two lobes would interleave in a patchwork.)
      let frontAt: Vec3 | null = null;
      let frontR: Float | null = null;
      if (lobeAt && lobeR && sheet) {
        // (A sheet is lit by its own lobe: it lies along its bough and faces as the bough does, and that, more
        // than the lobe, is how its light runs; the search over the crown's lobes, for every one of its
        // vertices, was most of what a conifer cost.)
        frontAt = lobeAt;
        frontR = lobeR;
      } else if (lobeAt && lobeR && t === 2) {
        // (A far dab is a few pixels, standing for a gathered group of clumps: lit by its own lobe. The search
        // below, for every vertex of every far crown, cost more than the rest of their light.)
        frontAt = lobeAt;
        frontR = lobeR;
      } else if (lobeAt && lobeR) {
        // (Statements, so a function of their own: TSL keeps a loop only inside one.)
        // (In the tree's leant frame, its turn and its foot undone: the eye and the ray carried in once, so each
        // lobe needs only fitting and leaning, not the whole way into the world. Turning and moving keep lengths,
        // so the balls are the same balls and the ray meets them where it did.)
        const front = Fn(() => {
          const best = vec4(dirToTree(T, lobeAt.sub(T.r0.xyz)), lobeR).toVar();
          const nearest = float(1e9).toVar();
          const eye = dirToTree(T, cameraPosition.sub(T.r0.xyz));
          const ray = dirToTree(T, normalize(at.sub(cameraPosition)));
          Loop({ start: uint(0), end: uint(T.vrow1.w), type: "uint", condition: "<" }, ({ i }) => {
            const L = lobesR.element(uint(aLimb.w).mul(MAX_LOBES).add(i));
            If(L.w.greaterThan(0), () => {
              const q = fit.point(L.xyz).add(blown);
              const c = vec3(q.x.add(T.r3.x.mul(q.y)), q.y, q.z.add(T.r3.y.mul(q.y)));
              const r = L.w.mul(fit.size);
              const oc = c.sub(eye);
              const along = dot(oc, ray);
              const miss = dot(oc, oc).sub(along.mul(along));
              const enter = along.sub(sqrt(max(r.mul(r).sub(miss), float(0))));
              If(miss.lessThan(r.mul(r)).and(enter.lessThan(nearest)), () => {
                nearest.assign(enter);
                best.assign(vec4(c, r));
              });
            });
          });
          return best;
        })();
        frontAt = T.r0.xyz.add(dirToWorld(T, front.xyz));
        frontR = max(front.w, float(0.05));
      }

      // Which way it faces: the crown's outside here, turned towards its clump's face and its own place on
      // the clump as far as `round` says (the crown's form first, then its clumps'); lit as one stroke of
      // paint, in steps.
      const toEye = normalize(cameraPosition.sub(at));
      // (A far dab stands for a whole gathered group of clumps, its centre deep among them: lit as the group's
      // outside is, half its size out along its facing, as the near leaves it hands over to are.)
      // (A pine's cushion card is lit as its top is, where its picture's light is: lit at its middle, deep in its
      // clump, the light box's shade darkened a picture already dark beneath.)
      const bigEarly = scanned && card && t === 0 ? step(float(0.5), aOffset.w) : float(0);
      const cushionEarly = scanned && card ? T.srow(8).x.mul(t === 0 ? bigEarly : float(1)) : float(0);
      if (scanned && !sheet && !stroke) photoBig = T.srow(8).y.mul(t === 0 ? bigEarly : float(1));
      const litAt = t === 2 ? at.add(dirToWorld(T, fit.normal(aNormal.xyz)).mul(aDab.z.mul(fit.size).mul(0.5))) : at.add(vec3(0, aDab.z.mul(fit.size).mul(CUSHION_LIGHT_UP), 0).mul(cushionEarly));
      // (The photographs' near cards are many and small: four steps each, as a shoot's light hardly differs from
      // its neighbour's.)
      const C = crownAt(T, litAt, undefined, sheet ? own.add(aDab.x.mul(0.37)).add(aDab.y.mul(0.61)) : own, scanned && card && t === 0 ? 4 : undefined);
      // (A card: its own face, turned towards the eye as far as `faceEye` says, and lit from the side the eye
      // sees, as a leaf is: the other side's light is what comes through it.)
      const face0 = dirToWorld(T, fit.normal(aOffset.xyz));
      // (A near tree's big cards, the clump's mass under its small sprays (`aOffset.w`), are turned further to the
      // eye: a picture a clump wide seen near edge on is smeared along it, its mip chosen by the way it is
      // squeezed most, a streak through the crown from under it.)
      const big = scanned && card && t === 0 ? step(float(0.5), aOffset.w) : float(0);
      // (A mid tree's cards are big cards too, and are turned as far.)
      const turned = scanned && card && t === 1 ? float(1) : big;
      let face = normalize(mix(face0, toEye, mix(uStyle3.w, max(uStyle3.w, float(BIG_CARD_FACE_EYE)), turned)));
      // (A pine's cushion picture (`ScanLook.cushion`) on a big card: stood upright on its twig (geometry.ts
      // `upright`) and turned to the eye about the vertical, a cylindrical billboard, so its flat base stays
      // level however it is seen.)
      const cushionBig = scanned && card ? T.srow(8).x.mul(t === 0 ? big : float(1)) : float(0);
      /** How far a cushion card is seen from beneath it, tipped over to the eye: its flat dark underside, not its lit side. */
      let cushionBelow: Float = float(0);
      /** ... and how far it is tipped over to the eye at all. */
      let cushionTipped: Float = float(0);
      if (scanned && card) {
        // (A pine's tuft is a brush, the same all round its shoot: its card is turned about its shoot to the eye,
        // as far as PINE_FACE_EYE says. Seen aslant, a card of needles is squeezed, its mip chosen by the way it
        // is squeezed most, and its tufts were blots, a broad leaf's.)
        const tan = attribute<"vec4">("aTangent", "vec4");
        const along = dirToWorld(T, normalize(fit.radial(tan.xyz).mul(vec3(fit.across, fit.crownUp, fit.across))));
        const round = normalize(toEye.sub(along.mul(dot(toEye, along))).add(vec3(0, 1e-4, 0)));
        pineCard = select(T.srow(3).z.equal(float(LEAF_KIND_ROWS.indexOf("pine"))), float(1), float(0));
        face = normalize(mix(face, round, pineCard.mul(PINE_FACE_EYE)));
        // (Seen from well below or above, it tips over to the eye as far: a cushion overhead is a mass, not
        // a card seen edge on, a streak.)
        const level = normalize(vec3(toEye.x, 0, toEye.z).add(vec3(1e-4, 0, 0)));
        const tip = smoothstep(float(CUSHION_TIP[0]), float(CUSHION_TIP[1]), abs(toEye.y));
        face = select(cushionBig.greaterThan(0.5), normalize(mix(level, toEye, tip)), face);
        cushionBelow = cushionBig.mul(tip).mul(step(toEye.y, float(0)));
        cushionTipped = cushionBig.mul(tip);
      }
      const seen = face.mul(select(dot(face, toEye).lessThan(0), float(-1), float(1)));
      // (A sheet's own facing, its top's side, as fitted; and its clump's, which its light is laid over.)
      const sheetN = face0;
      const clumpN = dirToWorld(T, fit.normal(aNormal.xyz));
      const nClump = card ? normalize(mix(seen, clumpN, uStyle.z)) : sheet ? clumpN : dirToWorld(T, fit.normal(normalize(aNormal.xyz.add(aOffset.xyz.mul(0.6)))));
      const nLit = card ? nClump : normalize(mix(C.form, nClump, uStyle.z));
      const jit = own.sub(0.5).mul(uStyle.w);
      const leaf = T.srow(0);
      const tone = float(1).add(jit.mul(leaf.w).mul(0.6));
      let albedo = leaf.xyz.mul(T.r2.xyz).mul(tone).mul(vec3(float(1).add(jit.mul(0.06)), 1, float(1).sub(jit.mul(0.1))));
      if (flowered && !sheet) {
        // (Its flowers lit as its leaves are, in their own colour: the leaves' light over the leaf's colour, times the
        // flower's. Chosen, not mixed: a species with no flowers has a code of 0, which decodes to nonsense.)
        const code = T.srow(8).w;
        const c = code.sub(1);
        const r = floor(c.div(65536));
        const g = floor(c.sub(r.mul(65536)).div(256));
        const b = c.sub(r.mul(65536)).sub(g.mul(256));
        const lin = pow(max(vec3(r, g, b), vec3(0)).div(255), vec3(2.2));
        flowerV = vec4(select(code.greaterThan(0.5), lin.div(max(albedo, vec3(0.004))), vec3(1)), T.srow(8).z);
        // (And whether this card is in flower: as many of them as `bloom` says, each by its own number, so a bush
        // part in flower is some sprays all yellow and some all spines, not every flower half faded.)
        flowerAir = vec4(intoAir(vec3(0), at), smoothstep(own.sub(0.02), own.add(0.02), T.srow(9).x));
      }
      if (pineCard) {
        // (A pine's clump is a dense cushion of needles: those low in it are in its own shade, a light box
        // a clump to its cell cannot hold. Each clump lit on top and dark beneath, as a pine's are seen.)
        const inClump = attribute<"vec4">("aTangent", "vec4").w;
        // (Its top's needle tips catch the sun, yellower: the young shoots' paler needles.)
        const up = smoothstep(float(-1), float(0.8), inClump);
        const cushion = mix(vec3(PINE_CLUMP_LOW), vec3(PINE_CLUMP_TOP * 1.08, PINE_CLUMP_TOP, PINE_CLUMP_TOP * 0.78), up.mul(up));
        // (A cushion's picture has its own light and shade, top and beneath: only a little of this over it.)
        // (A photograph's, its own light all but alone: CUSHION_PHOTO_SHADE.)
        const shadeShare = mix(float(CUSHION_CLUMP_SHADE), float(CUSHION_PHOTO_SHADE), T.srow(8).y);
        albedo = albedo.mul(mix(vec3(1), cushion, pineCard.mul(mix(float(1), shadeShare, cushionBig))));
        // (Seen from beneath, a cushion is its underside: as dark as its picture's foot all over.)
        albedo = albedo.mul(mix(float(1), float(CUSHION_BELOW), cushionBelow));
      }
      // (Deep in the crown the leaves see little sky as well as little sun: the crown's own shade.)
      // (Less so where the crown's own leaves say how much sky it sees: `structure`.)
      const sky = C.sky.mul(mix(float(1), float(0.7), aNormal.w.mul(float(1).sub(uLight.x.mul(0.7)))));
      // (The sun through the leaves, to an eye looking towards it: its colour, and how thin the crown is here.
      // The rest is the leaf's, worked out pixel by pixel: `throughView`.)
      const thin = crownThin(C, aNormal.w, own);
      const throughCol = (a: Vec3): Vec3 => a.mul(T.srow(2).xyz).mul(uSunTint).mul(uStyle2.y.mul(0.9).mul(C.cloud));
      if (lobed) {
        // (Its colour as rich as the style says: away from its own grey, or towards it.)
        const grey = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        albedo = max(mix(vec3(grey), albedo, uStyle5.x), vec3(0));
        // (The light turned warm and the shade cool, as a painter lays them, each keeping about its brightness:
        // a yellow-green where the sun falls, a teal blue-green where only the sky does. The host's tints
        // stay in charge; the style turns them.)
        const lum = (c: Vec3): Float => dot(c, vec3(0.2126, 0.7152, 0.0722));
        const hueOf = (hue: Vec3, by: Float): Vec3 => mix(albedo, hue.mul(lum(albedo).div(lum(hue))), by);
        // (Far off, the light through the leaves is laid once a dab, as its crown's form faces: a far dab is a
        // few pixels, and worked out pixel by pixel it cost more than all the rest of the far crowns' light.)
        const farThrough = t === 2 ? throughCol(albedo).mul(thin).mul(throughView(nLit, toEye, float(0.5))) : vec3(0);
        const shade = hueOf(vec3(0.07, 0.4, 0.62), uStyle4.w.mul(0.8)).mul(uShadeTint).mul(sky).add(farThrough);
        const lit = hueOf(vec3(0.6, 0.85, 0.12), uStyle4.z.mul(0.7)).mul(uSunTint).mul(uStyle5.w).add(farThrough);
        // (The rim of a lobe, against the light: the sun through its thin edge, more the more the eye looks
        // towards the sun, and the sky's light round it.)
        const against = float(0.3).add(smoothstep(float(-0.3), float(0.9), dot(toEye.negate(), uSun)).mul(0.9));
        const rimCol = albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(against.mul(C.cloud).mul(sqrt(C.sunIn))).add(albedo.mul(uShadeTint).mul(C.standSky).mul(0.35)).mul(uStyle5.y).mul(3);
        const shadeAir = intoAir(shade, at);
        const litAir = intoAir(lit, at);
        const rimAir = intoAir(rimCol, at).sub(intoAir(vec3(0), at));
        // (Its corner and where it is on its lobe's ball as the eye sees it: the corner's offset from the lobe's
        // centre, square to the eye, in the lobe's radii. Across the dab this runs linearly, so the pixel's own
        // place on the ball comes out of it exactly.)
        const thruAir = intoAir(throughCol(albedo), at).sub(intoAir(vec3(0), at));
        lobeLight = { shade: vec4(shadeAir, C.sunIn.mul(C.cloud)), lit: vec4(litAir, jit.mul(0.35)), rim: rimAir, q: vec3(0), eye: toEye, form: nLit, corner: vec3(0), through: vec4(thruAir, thin) };
      } else {
        const litBy = (n: Vec3): Vec3 => {
          const raw = clamp(sunOn(C, n, uStyle2.z).add(jit.mul(0.35)), 0, 1);
          const bands = max(uStyle.y, float(1));
          const lit = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x);
          let c = albedo.mul(mix(uShadeTint.mul(sky), uSunTint, lit));
          if (card || sheet) {
            // (A leaf seen from the side away from the sun is lit through: a thin leaf passes on about as much
            // light as it sends back, greener and warmer (throughTint), by how squarely the sun is behind it.)
            const behind = max(dot(n, uSun).negate(), float(0)).mul(C.sunIn).mul(C.cloud).mul(mix(float(1), thin.div(max(sqrt(C.sunIn), float(0.05))), uThrough.z));
            c = c.add(albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(behind.mul(uStyle2.y).mul(0.75)));
          }
          return intoAir(c, at);
        };
        if (sheet) {
          // (Its top and its underside each lit as itself, as far as `round` turns it from its clump's facing; the
          // underside a shade darker, its needles' backs. Which shows is the pixel's to say.)
          const own = float(0.25).add(uStyle.z.mul(0.5));
          sheetCols = { top: litBy(normalize(mix(nClump, sheetN, own))), under: litBy(normalize(mix(nClump, sheetN.negate(), own))).mul(0.82) };
        }
        colour = litBy(nLit);
        if (t === 2) colour = colour.add(intoAir(throughCol(albedo), at).sub(intoAir(vec3(0), at)).mul(thin).mul(throughView(nLit, toEye, float(0.5))));
        else {
          // (The view term once a corner, as the leaf faces (a sheet's side towards the eye): across a card it
          // hardly changes. The leaf's own thickness is the pixel's.)
          const nSeen = sheet ? sheetN.mul(select(dot(sheetN, toEye).lessThan(0), float(-1), float(1))) : nLit;
          thruV = { col: vec4(intoAir(throughCol(albedo), at).sub(intoAir(vec3(0), at)).mul(thin), throughBent(nSeen, toEye)), n: nLit, eye: toEye };
        }
      }

      // The corner: turned to face the eye, and spun to an angle of its own (with a flutter in the wind).
      const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
      const upCam = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
      const flutter = sin(uTime.mul(5.3).add(own.mul(40))).mul(0.08).mul(clamp(uWind.z.div(6), 0.1, 1.5));
      let ang: Float = own.mul(6.283).add(flutter);
      // (A far dab of a pine with cushion pictures stands upright, its cushion's flat base down.)
      if (scanned && !card && !sheet) ang = mix(ang, flutter.mul(0.5), T.srow(8).x);
      if (look === "painterly") {
        // (A painterly conifer's sprays are boughs, a pine's plates of tufts: kept level, give or take a little.)
        const needle = select(T.srow(3).z.equal(float(LEAF_KIND_ROWS.indexOf("needle"))).or(T.srow(3).z.equal(float(LEAF_KIND_ROWS.indexOf("pine")))), float(1), float(0));
        ang = mix(ang, own.sub(0.5).mul(0.5).add(flutter), needle);
        // (A willow's or a birch's sprays hang, their leaves' tips down: kept upright, give or take.)
        const hanging = select(T.srow(3).z.equal(float(LEAF_KIND_ROWS.indexOf("narrow"))).or(T.srow(3).z.equal(float(LEAF_KIND_ROWS.indexOf("small")))), float(1), float(0));
        ang = mix(ang, own.sub(0.5).mul(0.7).add(flutter), hanging);
      }
      if (lobeAt && look === "sculpted") {
        // (A sprig stands up out of its lobe, as the eye sees it: its picture's up turned away from the lobe's middle.)
        const out = at.sub(lobeAt);
        ang = mix(ang, atan(dot(out, upCam), dot(out, right)).sub(1.5708).add(flutter), sprig);
      }
      const ca = cos(ang);
      const sa = sin(ang);
      const corner = vec2(ca.mul(aDab.x).sub(sa.mul(aDab.y)), sa.mul(aDab.x).add(ca.mul(aDab.y)));
      // (And close to, where a big card's texels would be larger than a pixel and it blurs, it gives way to the
      // small sprays over it: drawn in to nothing from BIG_CARD_GONE of its half widths off to BIG_CARD_FULL.)
      const half = aDab.z.mul(fit.size);
      // (A pine's cushion seen from beneath gives way to its tufts from further off, PINE_BENEATH_FAR times as far:
      // under a stone pine a player sees its brushes on their branches with sky between, not the cushions' dark
      // undersides, stacked plates.)
      const beneathFar = float(1).add(cushionBelow.mul(pineCard ?? float(0)).mul(PINE_BENEATH_FAR - 1));
      const bigNear = mix(float(1), smoothstep(half.mul(BIG_CARD_GONE).mul(beneathFar), half.mul(BIG_CARD_FULL).mul(beneathFar), length(cameraPosition.sub(at))), big);
      // (Realistic and painterly: a tree passing between tiers hands its leaves over piece by piece, each card
      // or dab growing in or shrinking away by a share of its own, a sheet coming or going whole: `pieceShare`.
      // Handed over pixel by pixel, a painterly crown at the fairway was a speckle of sky and lone leaves.)
      const pieceWise = real || look === "painterly";
      const handPiece = pieceWise ? pieceShare(sharesFor(t, T), own) : float(1);
      // (Painterly: each cluster a size of its own, give or take an eighth, so the same picture does not repeat at one size.)
      const ownSize = look === "painterly" && !sheet ? own.mul(5.13).fract().mul(0.26).add(0.87) : float(1);
      // (A pine with cushion cards keeps its tufts' cards close to the eye only: further off its cushions are its
      // needles, and a tuft a few pixels across is a broad leaf's blot on them.)
      const tuftsNear = scanned && card && t === 0 ? mix(float(1), smoothstep(float(CUSHION_TUFTS_FAR[1]), float(CUSHION_TUFTS_FAR[0]), length(cameraPosition.sub(at))), T.srow(8).x.mul(float(1).sub(big))) : float(1);
      // (A cushion tipped over to an eye under it is drawn bigger, so the cushions overhead close into a ceiling
      // and do not show as plates in rings with sky between.)
      const size = half.mul(uStyle2.x).mul(mix(float(1), float(0.7), sprig)).mul(bigNear).mul(handPiece).mul(ownSize).mul(tuftsNear).mul(float(1).add(cushionTipped.mul(CUSHION_TIP_GROW)));
      if (sheet) {
        // (A sheet's point is where it is (realistic), or turned a little about its middle line to the eye
        // (painterly). One handed over is drawn to its tree's foot, its triangles to nothing.)
        let turnedAt = at;
        sheetFace = sheetN;
        if (look === "painterly" && t === 0) {
          // (Painterly: turned about its middle line towards the eye, as a card is turned to it, so it is never
          // seen edge-on: a sheet aslant, its picture squeezed across its sprays, was streaks along its bough,
          // and from under a crown a smear of them.)
          const aSpine = attribute<"vec3">("aSpine", "vec3");
          const mid = toWorld(T, fit.point(positionGeometry.add(aSpine)).add(blown));
          const across = at.sub(mid);
          const reach = length(across);
          const axis = normalize(cross(across, sheetN).add(vec3(1e-6, 0, 0)));
          const eyeIn = normalize(toEye.sub(axis.mul(dot(toEye, axis))).add(vec3(0, 1e-6, 0)));
          const towards = eyeIn.mul(select(dot(sheetN, eyeIn).lessThan(0), float(-1), float(1)));
          const off = atan(dot(cross(sheetN, towards), axis), dot(sheetN, towards));
          // (Only as far as it faces the eye less than SHEET_FACE_LEAST says, more close to: a bough seen from the
          // tee keeps lying as it lies, its tiers so, and one overhead is never a streak.)
          const halves = length(cameraPosition.sub(at)).div(max(aDab.z.mul(fit.size), float(0.05)));
          const least = mix(float(SHEET_FACE_LEAST[0]), float(SHEET_FACE_LEAST[1]), smoothstep(float(SHEET_FACE_NEAR[0]), float(SHEET_FACE_NEAR[1]), halves));
          const over = max(abs(off).sub(acos(least)), float(0));
          const angle = sign(off).mul(min(over, float(SHEET_TURN_MOST))).mul(step(float(1e-4), reach));
          const turn = (v: Vec3): Vec3 => v.mul(cos(angle)).add(cross(axis, v).mul(sin(angle))).add(axis.mul(dot(axis, v)).mul(float(1).sub(cos(angle))));
          turnedAt = mid.add(turn(across));
          sheetFace = turn(sheetN);
        }
        position = pieceWise ? select(handPiece.lessThan(0.5), toWorld(T, vec3(0)), turnedAt) : turnedAt;
        if (lobeLight && frontAt && frontR) {
          const d = position.sub(frontAt);
          lobeLight.q = d.sub(toEye.mul(dot(d, toEye))).div(frontR);
        }
      } else if (card) {
        // (Its twig runs along `aTangent`, fitted and turned as the tree is, and kept square to its face.)
        const aTangent = attribute<"vec4">("aTangent", "vec4");
        const twig0 = dirToWorld(T, normalize(fit.radial(aTangent.xyz).mul(vec3(fit.across, fit.crownUp, fit.across))));
        // (A cushion stands upright, turned to the eye about the vertical. Tipped over to an eye under it, its up was
        // the way out from under the eye, the same for every cushion overhead: their pictures, wide and low, lay in
        // rings round the eye, a thin pad's (`padThick`) as stretched bands. So, tipped, each is turned its own way
        // about the eye, and a thin pad's picture drawn longer up it, so its shelf seen from beneath is about as
        // deep as it is wide, as a shelf is from under it.)
        const upright = normalize(vec3(0, 1, 0).sub(face.mul(face.y)).add(vec3(face.x, 0, face.z).mul(-1e-3)));
        const ownWay = vec3(cos(own.mul(40.84)), 0, sin(own.mul(40.84)));
        const turnedWay = normalize(ownWay.sub(face.mul(dot(ownWay, face))).add(vec3(0, 1e-4, 0)));
        // (Only well under it: from the tee, looking up at a crown's top, its shelves stay level bands.)
        const beneath = smoothstep(float(PAD_BENEATH[0]), float(PAD_BENEATH[1]), cushionTipped);
        const cushionUp = normalize(mix(upright, turnedWay, beneath));
        const twig = select(cushionBig.greaterThan(0.5), cushionUp, normalize(twig0.sub(face.mul(dot(twig0, face))).add(vec3(0, 1e-4, 0))));
        const across = cross(face, twig);
        const sway = vec2(aDab.x, aDab.y).add(vec2(flutter.mul(0.5), flutter));
        const padRound = float(1).add(beneath.mul(T.srow(9).y).mul(PAD_BELOW_ROUND));
        position = at.add(across.mul(sway.x.mul(size))).add(twig.mul(sway.y.mul(size).mul(padRound)));
      } else {
        const cornerW = right.mul(corner.x).add(upCam.mul(corner.y));
        position = at.add(cornerW.mul(size));
        if (lobeLight && frontAt && frontR) {
          const d = position.sub(frontAt);
          lobeLight.q = d.sub(toEye.mul(dot(d, toEye))).div(frontR);
          lobeLight.corner = cornerW;
        }
      }
    } else {
      // The trunk's stroke stands upright from the ground into the crown, turned about its own axis to the
      // eye, and is lit as a cylinder seen side-on.
      const top = fit.point(vec3(0, positionGeometry.y.mul(2), 0)).y;
      const y = aDab.y.mul(0.5).add(0.5).mul(top);
      const axis = toWorld(T, vec3(0, y, 0).add(windAt(T, vec3(0, y, 0), vec3(0, 0, 0), float(0))));
      const toEye = normalize(cameraPosition.sub(axis));
      const side = normalize(cross(vec3(0, 1, 0), toEye).add(vec3(1e-4, 0, 0)));
      position = axis.add(side.mul(aDab.x.mul(aNormal.x).mul(fit.wood)));
      const n = normalize(side.mul(aDab.x).add(normalize(vec3(toEye.x, 0, toEye.z).add(vec3(0, 0, 1e-4))).mul(0.4)));
      const C = crownAt(T, position, n, aDab.y.mul(0.5).add(0.5));
      const bark = T.srow(1);
      colour = intoAir(bark.xyz.mul(barkTone(T)).mul(mix(uShadeTint.mul(C.sky), uSunTint, sunOn(C, n, float(0.3)))), position);
    }
    m.positionNode = position;

    const vShares = varying(sharesFor(t, T), "vTreeShares");
    if (!stroke) {
      // (Which picture in the atlas: one of four brush marks; for the realistic look, one of the two sprays of
      // the species' kind of leaf, four columns by two rows, `leafCell` in leaves.ts; for the painterly look,
      // one of three clusters of its kind of leaf near, the cluster of smaller leaves for a gathered dab
      // (marks.ts); for the sculpted, one of three discs or a sprig.)
      const kind = T.srow(3).z;
      // (With the photographs: the species' row, one of its three near cards close to, one of its big cards further off.)
      const cardRow = T.srow(5).x;
      // (A near tier's big cards, a clump's mass under its small ones, are marked by `aOffset.w`.)
      // (A big card one of the row's big cards, by a number of its own decorrelated from its turn.)
      const bigCell = float(BIG_CARD).add(floor(own.mul(7.31).add(0.13).fract().mul(BIG_CARDS - 0.001)));
      // (A mid or far tree's, one of its far cards: a stone pine's strip of canopy.)
      const farCell = float(FAR_CARD).add(floor(own.mul(7.31).add(0.13).fract().mul(FAR_CARDS - 0.001)));
      const realCell = scanned ? vec2(t === 0 ? select(aOffset.w.greaterThan(0.5), bigCell, floor(own.mul(NEAR_CARDS - 0.001))) : farCell, cardRow) : vec2(mod(kind, float(2)).mul(2).add(step(float(0.5), own)), floor(kind.div(2)));
      const paintedCell = vec2(mod(floor(own.mul(4)), float(2)), floor(floor(own.mul(4)).div(2)));
      // (Painterly: the coarsest density whose leaves keep under leafSize in metres on this dab, the leaf of its
      // kind being LEAF_SHARE of the dab's half width at the coarsest; a gathered dab at least the second.)
      const markSize = aDab.z.mul(fit.size).mul(uStyle2.x);
      let share: Float = uLeafShare[0];
      let allowed: Float = float(LEAF_SIZE_OF.broad);
      MARK_KINDS.forEach((k, row) => {
        share = select(kind.equal(float(row)), uLeafShare[row], share);
        allowed = select(kind.equal(float(row)), float(LEAF_SIZE_OF[k]), allowed);
      });
      const want = uLeafSize.mul(allowed).div(max(markSize.mul(share), float(1e-4)));
      let density: Float = float(PAINTERLY_DENSITIES.length - 1);
      for (let d = PAINTERLY_DENSITIES.length - 2; d >= 0; d--) density = select(want.greaterThanEqual(float(PAINTERLY_DENSITIES[d])), float(d), density);
      // (And no finer than leaves of LEAF_PX_LEAST pixels: further off, a leaf's size in metres is not seen, and
      // finer leaves were a shimmer of specks over the crown at the fairway.)
      const leafPx = markSize.mul(share).mul(uPxPerM).div(max(length(cameraPosition.sub(position)), float(0.1)));
      let byPx: Float = float(0);
      for (let d = 1; d < PAINTERLY_DENSITIES.length; d++) byPx = select(leafPx.mul(PAINTERLY_DENSITIES[d]).greaterThanEqual(float(LEAF_PX_LEAST)), float(d), byPx);
      if (look === "painterly") density = min(density, byPx);
      if (t > 0) density = max(density, uMidDensity);
      // (How far its leaves are drawn each as itself, by how big they are in the picture: a far crown's leaves
      // a few pixels across are its masses' texture, softly, and not specks each its own tone.)
      let leafDensity: Float = float(PAINTERLY_DENSITIES[0]);
      for (let d = 1; d < PAINTERLY_DENSITIES.length; d++) leafDensity = select(density.equal(float(d)), float(PAINTERLY_DENSITIES[d]), leafDensity);
      const leafSharp = smoothstep(float(LEAF_PX_SOFT[0]), float(LEAF_PX_SOFT[1]), leafPx.mul(leafDensity));
      const painterlyCell = vec2(floor(own.mul(PAINTERLY_VARIANTS - 0.001)).add(density.mul(PAINTERLY_VARIANTS)), kind);
      const disc = floor(own.mul(7.31).fract().mul(2.999));
      const sculptedCell = mix(vec2(mod(disc, float(2)), floor(disc.div(2))), vec2(1, 1), sprig);
      // (A sheet: its kind's top in the sheet atlas (its underside is the row above, chosen by the pixel), a
      // fir one of two by its own number; realistic, its kind's needle or scale spray in the leaf atlas.)
      const sheetKind = aOffset.w;
      const sheetCell = scanned ? vec2(float(BIG_CARD), cardRow) : real ? vec2(sheetKind.mul(2), 1) : vec2(select(sheetKind.equal(float(0)), floor(own.mul(1.999)), float(2)), 0);
      const cell = sheet ? sheetCell : real ? realCell : look === "painterly" ? painterlyCell : look === "sculpted" ? sculptedCell : paintedCell;
      const cells: Vec2 = sheet && !real ? vec2(SHEET_COLS, SHEET_ROWS) : scanned ? uCardGrid : real ? vec2(4, Math.ceil(LEAF_KIND_ROWS.length / 2)) : look === "painterly" ? vec2(PAINTERLY_COLS, PAINTERLY_ROWS) : look === "sculpted" ? vec2(SCULPTED_COLS, SCULPTED_ROWS) : vec2(2, 2);
      /** A mark's alpha, kept crisp at any distance (see below). */
      const crisp = (tex: Vec4): Float => {
        // (Its outline kept crisp: the edge's ramp drawn over one pixel, not over however many a texel spans
        // close to, nor smeared over a far pixel's many texels. The mips keep each cell's share at or over the
        // cut as at full size (mips.ts), so a far crown sharpened at the cut keeps the coverage it should, and
        // its overlapping leaves add up as near ones do: alpha to coverage gives two leaves of the same soft
        // alpha the same samples, and a crown of soft far leaves showed the sky through.)
        return clamp(tex.a.sub(0.5).div(clamp(fwidth(tex.a), float(1e-3), float(1))).add(0.5), 0, 1);
      };
      /**
       * A painterly sheet's alpha. As it turns edge-on to the eye (`facing`, 0 edge-on) its sprays go one by
       * one, by their own numbers (green), and the soft far ones thin to their hearts (its cut raised); and close
       * to (`near.x`, 0..1) a share of its sprays go, so it breaks into them, with air between (`near.y`, how
       * close it is for its facing).
       */
      const sprays = (tex: Vec4, facing: Float, near: Vec2): Float => {
        // (Edge-on is wider close to, where a sheet is its picture's full width and a streak shows.)
        const edge = float(1).sub(smoothstep(float(SHEET_EDGE[0]), mix(float(SHEET_EDGE[1]), float(SHEET_EDGE_NEAR), near.y), facing));
        const cut = mix(float(0.5), float(SHEET_EDGE_CUT), edge);
        const gone = max(edge, near.x);
        // (A spray's own number, sure only where the picture is sharp: far off, its mip's mean is a half.)
        const kept = step(gone, tex.g.mul(0.98).add(0.01));
        return clamp(tex.a.sub(cut).div(clamp(fwidth(tex.a), float(1e-3), float(1))).add(0.5), 0, 1).mul(kept);
      };
      // (Which side of a sheet the eye sees: its top or its underside, pixel by pixel.)
      const vSheetN = sheetFace ? varying(sheetFace, "vTreeSheet") : null;
      const underOf = (eye: Vec3): Float => (vSheetN ? step(dot(vSheetN, eye), float(0)) : float(0));
      const sheetUv = (uv: Vec2, under: Float): Vec2 => (sheet && !real ? uv.add(vec2(0, under.div(SHEET_ROWS))) : uv);
      // (Where in the atlas each corner is: linear across the dab, so worked out once a corner.)
      // (Painterly: half the clusters mirrored, by their own numbers, so no two dabs show one picture the same way.)
      const mirror = look === "painterly" && !sheet ? select(own.mul(17.3).fract().lessThan(0.5), float(-1), float(1)) : float(1);
      // (A card's first row at its twig's foot, `aDab.y` -1: sprays.ts `CARD_V`.)
      const vUv = varying(cell.add(vec2(aDab.x.mul(mirror).mul(0.5), aDab.y.mul(CARD_V)).add(0.5)).div(cells), "vTreeUv");
      if (lobeLight) {
        const L = lobeLight;
        const vShade = varying(L.shade, "vTreeShade");
        const vLit = varying(L.lit, "vTreeLit");
        const vRim = varying(L.rim, "vTreeRim");
        const vQ = varying(L.q, "vTreeLobe");
        const vEye = varying(L.eye, "vTreeEye");
        const vForm = varying(L.form, "vTreeForm");
        const vCorner = varying(L.corner, "vTreeCorner");
        const vThru = t < 2 ? varying(L.through, "vTreeThrough") : null;
        const vSharp = look === "painterly" && !sheet ? varying(leafSharp, "vTreeLeafSharp") : null;
        // (How many of a painterly sheet's sprays go for its being close, by how many of its half lengths off it
        // is: SHEET_NEAR_GONE of them from SHEET_NEAR[0] to SHEET_NEAR[1], the rest by SHEET_GONE[1]: `sprays`.)
        const sheetOff = length(cameraPosition.sub(position)).div(max(aDab.z.mul(fit.size), float(0.05)));
        const vNear = look === "painterly" && sheet && t === 0 ? varying(vec2(smoothstep(float(SHEET_NEAR[0]), float(SHEET_NEAR[1]), sheetOff).mul(SHEET_NEAR_GONE).add(smoothstep(float(SHEET_GONE[0]), float(SHEET_GONE[1]), sheetOff).mul(1 - SHEET_NEAR_GONE)), smoothstep(float(SHEET_FACE_NEAR[0]), float(SHEET_FACE_NEAR[1]), sheetOff)), "vTreeSheetNear") : null;
        // (Whether its marks are leaves, whose own number lights each leaf its own way.)
        const leafy = look === "painterly" || look === "sculpted" ? 1 : 0;
        m.colorNode = Fn(() => {
          // (Painterly leaves are handed over piece by piece, in the vertex shader: `pieceShare`.)
          if (look !== "painterly") handOver(vShares);
          const eye = normalize(vEye);
          const under = underOf(eye);
          const uv = sheetUv(vUv, under);
          const tex = markTex(marks, uv);
          // (A far crown's leaves, a few pixels each, softened towards their tone's mean and one number: its masses.)
          const rg = vSharp ? mix(vec2(MARK_TONE_MEAN, 0.5), tex.rg, mix(float(LEAF_SOFT_LEAST), float(1), vSharp)) : tex.rg;
          // (A sheet seen edge-on thins away to its densest sprays, and then to nothing: drawn so, its picture
          // squeezed across its width was a streak, many of them a smear.)
          const mark = vec4(rg, tex.b, vSheetN && vNear ? sprays(tex, abs(dot(normalize(vSheetN), eye)), vNear) : crisp(tex));
          Discard(mark.a.lessThan(uAlphaCut));
          // (A point on a ball seen from the eye, from where it is across the ball's disc in its radii; held
          // just inside the disc's edge, where a dab reaches past its lobe's outline.)
          const ball = (q: Vec3): Vec3 => {
            const l2 = dot(q, q);
            const qs = q.mul(min(float(1), float(0.995).div(sqrt(max(l2, float(1e-6))))));
            return normalize(qs.add(eye.mul(sqrt(max(float(1).sub(dot(qs, qs)), float(0))))));
          };
          const nLobe = ball(vQ);
          const nBulge = ball(vCorner.div(0.9));
          let n = normalize(mix(mix(normalize(vForm), nLobe, uStyle4.x), nBulge, uStyle4.y));
          // (A sheet's own facing, its top's or its underside's, over its lobe's: neighbouring sheets shade as
          // one mass, and a bough's top still catches the light its underside does not.)
          if (vSheetN) n = normalize(mix(n, normalize(vSheetN).mul(float(1).sub(under.mul(2))), float(0.55).add(uStyle.z.mul(0.3))));
          const ownLeaf = mark.g.sub(0.5).mul(uStyle.w).mul(0.5 * leafy);
          const raw = clamp(smoothstep(uStyle2.z.negate(), uStyle3.y, dot(n, uSun)).mul(vShade.w).add(vLit.w).add(ownLeaf), 0, 1);
          const bands = max(uStyle.y, float(1));
          const lit = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x);
          const edge = pow(float(1).sub(max(dot(n, eye), float(0))), float(2));
          let col = mix(vShade.xyz, vLit.xyz, lit).add(vRim.mul(edge));
          // (The sun through the leaves, each leaf as thin as its own number makes it.)
          const ownThin = leafy ? mark.g.mul(0.7).add(0.15) : float(0.5);
          if (vThru) col = col.add(vThru.xyz.mul(vThru.w).mul(throughView(n, eye, ownThin)));
          // (A bough's underside, under a sunlit top: the sun through its needles, as a card's back has it.)
          if (vThru && vSheetN) col = col.add(vThru.xyz.mul(vThru.w).mul(under.mul(max(dot(normalize(vSheetN), uSun), float(0))).mul(0.6).mul(leafThin(ownThin))));
          // (A sprig is a little lighter than the clay it stands on.)
          col = col.mul(float(1).add(mark.b.mul(0.45)));
          return vec4(col.mul(mix(float(1), mark.r.mul(1.12), uStyle2.w)), mark.a);
        })();
      } else {
        const vCol = varying(colour, "vTreeCol");
        const vUnder = sheetCols ? varying(sheetCols.under, "vTreeUnder") : null;
        const vTop = sheetCols ? varying(sheetCols.top, "vTreeTop") : null;
        const vThru = thruV ? varying(thruV.col, "vTreeThrough") : null;
        const vEye = sheetCols && thruV ? varying(thruV.eye, "vTreeEye") : null;
        // (Close to only: further off a soft fringe is a lace the sky shows through, and a far crown goes pale.)
        const vPine = pineCard && t === 0 ? varying(pineCard, "vTreePine") : null;
        const vWarm = photoBig ? varying(photoBig, "vTreeWarm") : null;
        const vFlower = flowerV ? varying(flowerV, "vTreeFlower") : null;
        const vFlowerAir = flowerAir ? varying(flowerAir, "vTreeFlowerAir") : null;
        // (The painted look's marks have no leaves of their own: each mark one thickness.)
        const ownLeaf = look === "stylized" ? 0 : 1;
        m.colorNode = Fn(() => {
          // (Realistic and painterly leaves are handed over piece by piece, in the vertex shader: `pieceShare`.)
          if (!real && look !== "painterly") handOver(vShares);
          const eye = vEye ? normalize(vEye) : vec3(0, 1, 0);
          const under = underOf(eye);
          const uv = sheetUv(vUv, under);
          const tex = markTex(marks, uv);
          // (A pine's needles: their outline only part sharpened, so a tuft's rim of needle tips, finer than a
          // pixel a few dozen metres off, stays a soft fringe and not the hard edge of a leaf. Only while a pixel
          // is a few of the card's texels: further off its needles are averaged into its mip, and left soft
          // there the tufts were a pale lace the sky showed through.)
          const perPixel = max(fwidth(vUv.x), fwidth(vUv.y)).mul(cells.x).mul(cardCell);
          const soft = vPine ? vPine.mul(PINE_SOFT).mul(float(1).sub(smoothstep(float(1.5), float(5), perPixel))) : null;
          let cover: Float = soft ? mix(crisp(tex), clamp(tex.a.sub(0.5).mul(PINE_RIM).add(0.5), 0, 1), soft) : crisp(tex);
          // (A flowering species' flowers (blue, how far each texel is one) go as far as it is out of bloom (`bloom`).)
          const flower = vFlower ? tex.b.mul(vFlower.w) : null;
          const inBloom = vFlowerAir ? vFlowerAir.w : float(1);
          if (flower) cover = cover.mul(float(1).sub(flower.mul(float(1).sub(inBloom))));
          const mark = vec4(tex.rgb, cover);
          Discard(mark.a.lessThan(uAlphaCut));
          let base: Vec3 = vTop && vUnder ? mix(vTop, vUnder, under) : vCol;
          base = base.mul(mix(float(1), mark.r.mul(scanned ? PHOTO_TONE : 1.12), uStyle2.w));
          // (A photographed cushion's own warmth (blue, 0.5 its mean): its sunlit top yellower, its underside cooler.)
          if (vWarm) {
            const w = mark.b.sub(0.5).mul(CUSHION_WARMTH);
            base = base.mul(mix(vec3(1), vec3(float(1).add(w), float(1).add(w.mul(0.3)), float(1).sub(w.mul(1.2))).max(vec3(0)), vWarm));
          }
          if (vThru) base = base.add(vThru.xyz.mul(vThru.w).mul(leafThin(ownLeaf ? mark.g : float(0.5))));
          // (Its flowers in their own colour: the light on the leaf there, the air's own taken off and put back.)
          if (vFlower && vFlowerAir && flower) base = mix(base, base.sub(vFlowerAir.xyz).mul(vFlower.xyz).add(vFlowerAir.xyz), flower.mul(inBloom));
          return vec4(base, mark.a);
        })();
      }
    } else {
      const vCol = varying(colour, "vTreeCol");
      m.colorNode = Fn(() => {
        handOver(vShares);
        return vec4(vCol, 1);
      })();
    }
    m.name = `trees-${stroke ? "strokes" : "dabs"}-${t}`;
    return m;
  };

  // ---- A palm's fronds. ----

  // (The palms' pictures (palmAtlas.ts): drawn by arithmetic until the look's pictures come, then theirs.
  // Each cell's mean colour goes with it, so each frond is brought to its own colour and keeps the picture's
  // light and shade.)
  const drawnPalms = palms ? drawnPalmAtlas() : null;
  let palmTex: THREE.DataTexture | null = drawnPalms ? atlasTexture(coverageMips(drawnPalms.px, PALM_ATLAS_CELL, ALPHA_CUT, 0), 4) : null;
  const palmNodes: ReturnType<typeof texture>[] = [];
  const uPalmMeans = uniformArray((drawnPalms?.means ?? [[0.2, 0.3, 0.1]]).map((m) => new THREE.Vector3(...m)), "vec3");

  /**
   * A palm's fronds, fans and skirt at a tier (palmGeometry.ts): each vertex where its leaf is, carried by the
   * stem's sway (the crown tilting as the stem's top bends) and by its own frond's: streaming downwind in the
   * gusts, flapping and twisting on its own beat as its age lets it (a dead frond swinging freely, a spear
   * hardly), its leaflets shimmering. Lit as a leaf is, from the side the eye sees, the sun through it from
   * behind; its picture's light and shade over its own colour.
   */
  const frondMaterial = (t: number) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
    m.alphaToCoverage = true;
    const aNormal = attribute<"vec4">("aNormal", "vec4");
    const aUv = attribute<"vec4">("aUv", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const aFrond = attribute<"vec4">("aFrond", "vec4");
    const aAxis = attribute<"vec4">("aAxis", "vec4");
    const T = treeOf(t, aLimb.w);
    const fit = fitOf(T);
    const own = aFrond.x;
    const flex = aFrond.w;
    const s = aNormal.w;
    const p0 = fit.point(positionGeometry);
    const foot = fit.point(aLimb.xyz);
    // The crown on the stem: moved as the stem's top is, and tilted as it bends there.
    const atFoot = windAt(T, foot, vec3(0), float(0));
    const tilt = windAt(T, foot.add(vec3(0, 1, 0)), vec3(0), float(0)).sub(atFoot);
    const rel = p0.sub(foot);
    const crown = atFoot.add(vec3(tilt.x, 0, tilt.z).mul(rel.y)).sub(vec3(0, dot(vec3(tilt.x, 0, tilt.z), vec3(rel.x, 0, rel.z)), 0));
    // Its own frond: how hard the wind is on it, by gusts as they roll through.
    const speed = uWind.z;
    const dirTree = dirToTree(T, vec3(uWind.x, 0, uWind.y));
    const L = aAxis.w.mul(fit.size);
    const axis = normalize(fit.normal(aAxis.xyz));
    const n0 = fit.normal(aNormal.xyz);
    const side = normalize(cross(axis, n0).add(vec3(1e-4, 0, 0)));
    const along = dot(vec2(T.r0.x, T.r0.z), vec2(uWind.x, uWind.y));
    const wave = along.sub(speed.mul(uTime));
    const gust = float(0.55).add(sin(wave.mul(0.11)).mul(0.3)).add(sin(wave.mul(0.047).add(own.mul(3))).mul(0.25));
    const push = min(speed.mul(speed).div(100), float(3)).mul(gust).mul(flex);
    const amp = clamp(speed.div(7), 0.04, 1.6).mul(flex);
    const k = s.mul(s);
    // (Streaming: pushed downwind, the more the further out; a frond into the wind is folded back over the crown.)
    const stream = dirTree.mul(L.mul(0.32).mul(push).mul(k));
    // (Flapping: up and down across its leaf, on a beat of its own, slower for a long frond; and sideways.)
    const beat = uTime.mul(float(1.3).add(own.mul(0.9)).mul(float(5).div(L.add(2)).sqrt())).add(own.mul(23)).sub(s.mul(1.3));
    const flap = n0.mul(sin(beat).mul(L).mul(0.055).mul(amp).mul(k)).add(side.mul(sin(beat.mul(0.73).add(1.7)).mul(L).mul(0.035).mul(amp).mul(k)));
    // (Twisting about its rachis: its leaflets either side rising and falling against each other.)
    const twist = sin(uTime.mul(2.2).add(own.mul(17))).mul(0.16).mul(amp).mul(s);
    const turned = n0.mul(aUv.w.mul(fit.across).mul(twist));
    const blown = crown.add(stream).add(flap).add(turned);
    const at = toWorld(T, p0.add(blown));
    // (Its leaflets shimmer: each turning a little on its own, fast, as the light catches them.)
    const shimmer = sin(uTime.mul(7.3).add(s.mul(19)).add(own.mul(41)).add(aUv.w.mul(9))).mul(0.22).mul(amp).mul(step(float(0.01), abs(aUv.w)));
    const n = normalize(dirToWorld(T, normalize(n0.add(axis.mul(shimmer)))));
    // Its light.
    const C = crownAt(T, at, n, own.add(s.mul(0.37)));
    const toEye = normalize(cameraPosition.sub(at));
    const seen = n.mul(select(dot(n, toEye).lessThan(0), float(-1), float(1)));
    const leaf = T.srow(0);
    const deadCol = T.srow(7).xyz;
    // (Its own colour: its species' green (its tree's tint, its own tone) going to straw as it dies, the young
    // ones paler.)
    const green = leaf.xyz.mul(T.r2.xyz).mul(float(1).add(own.sub(0.5).mul(leaf.w).mul(0.5)));
    // (Past 1, a fan palm's dead leaves: at 1 freshly dead, tan to ochre; to 2 weathered, as an old skirt is, a
    // pale silvery grey-beige.)
    const deadK = clamp(aFrond.y, 0, 1);
    const pastDead = step(float(1.001), aFrond.y);
    const weathered = clamp(aFrond.y.sub(1), 0, 1);
    const deadHere = deadCol.mul(float(0.9).add(own.mul(0.2)));
    const fresh = deadHere.mul(vec3(0.95, 0.74, 0.46));
    const silver = vec3(0.53, 0.485, 0.395).mul(float(0.9).add(own.mul(0.2)));
    let albedo = mix(mix(green, deadHere, deadK), mix(fresh, silver, weathered), pastDead).mul(aFrond.z);
    const grey = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    albedo = max(mix(vec3(grey), albedo, uStyle5.x), vec3(0));
    const lum = (c: Vec3): Float => dot(c, vec3(0.2126, 0.7152, 0.0722));
    const hueOf = (hue: Vec3, by: Float): Vec3 => mix(albedo, hue.mul(lum(albedo).div(lum(hue))), by);
    const jit = own.sub(0.5).mul(uStyle.w);
    const raw = clamp(sunOn(C, seen, uStyle2.z).add(jit.mul(0.25)), 0, 1);
    const bands = max(uStyle.y, float(1));
    const litK = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x);
    // (The painterly looks' light warm and shade cool; the realistic look's as the sun and sky give them.)
    const sky = C.sky.mul(mix(float(1), float(0.8), deadK.oneMinus().mul(0.3)));
    // (Dead leaves keep their own straw and grey: a painter's warm and cool are for living green.)
    const living = float(1).sub(deadK.mul(0.85));
    const shadeCol = hueOf(vec3(0.07, 0.4, 0.62), uStyle4.w.mul(0.8).mul(living)).mul(uShadeTint).mul(sky);
    const litCol = hueOf(vec3(0.6, 0.85, 0.12), uStyle4.z.mul(0.7).mul(living)).mul(uSunTint).mul(uStyle5.w);
    let colour: Vec3 = mix(shadeCol, litCol, litK);
    // (The sun through it, to an eye looking towards it through the leaf, and on its side away from the sun.)
    const thin = crownThin(C, float(0.3), own);
    const behind = max(dot(seen, uSun).negate(), float(0)).mul(C.sunIn);
    const through = albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(uStyle2.y).mul(C.cloud).mul(behind.mul(0.55).add(throughBent(seen, toEye).mul(thin)));
    colour = colour.add(through.mul(float(1).sub(deadK.mul(0.6))));
    // (A fan palm's leaves are glossy: the sun's glint off them, where the eye sees its reflection.)
    const fanLeaf = step(float(PALM_CELL.fan - 0.5), aUv.z).mul(float(1).sub(deadK));
    const glint = pow(max(dot(normalize(uSun.negate().sub(seen.mul(dot(uSun.negate(), seen).mul(2)))), toEye), float(0)), float(18));
    colour = colour.add(uSunTint.mul(glint.mul(0.22).mul(C.sunIn).mul(C.cloud).mul(fanLeaf).mul(float(1).sub(uStyle4.z))));
    m.positionNode = at;
    // (Into the air as a scale and an offset, so the pixel's picture can scale the colour first.)
    const airAdd = intoAir(vec3(0), at);
    const vCol = varying(intoAir(colour, at).sub(airAdd), "vPalmCol");
    const vAir = varying(airAdd, "vPalmAir");
    const vUv = varying(aUv.xy, "vPalmUv");
    const vCell = varying(aUv.z, "vPalmCell");
    const vShares = varying(sharesFor(t, T), "vPalmShares");
    // (A near fan small in the picture is drawn as its starburst, as the mid and far tiers draw it: its photograph
    // mipped down to a few pixels is a disc. The whole fan goes over together, by its own blade's size in the
    // picture, and each fan at a size of its own (its own number): gone over pixel by pixel through a fixed pattern,
    // half of each fan's pixels its photograph and half its thin starburst, a crown at the tee was a speckled lace.)
    let vFanFar: Float | null = null;
    let vFanOff: Vec2 | null = null;
    if (t === 0) {
      const cells = PALM_ATLAS.cells;
      const off = (k: number) => [(cells[PALM_CELL.fanFar].x - cells[k].x) / PALM_ATLAS.width, (cells[PALM_CELL.fanFar].y - cells[k].y) / PALM_ATLAS.height];
      const [a3, b3] = off(PALM_CELL.fan);
      const [a4, b4] = off(PALM_CELL.fanB);
      const isFan = step(float(PALM_CELL.fan - 0.5), aUv.z).mul(step(aUv.z, float(PALM_CELL.fanB + 0.5)));
      const b = aUv.z.greaterThan(float(PALM_CELL.fanB - 0.5));
      const footAt = toWorld(T, foot.add(atFoot));
      const bladePx = L.mul(0.3).mul(uPxPerM).div(max(length(cameraPosition.sub(footAt)), float(0.1)));
      vFanFar = varying(step(own.mul(0.9).add(0.05), smoothstep(float(40), float(22), bladePx)).mul(isFan), "vPalmFanFar");
      vFanOff = varying(vec2(select(b, float(a4), float(a3)), select(b, float(b4), float(b3))), "vPalmFanOff");
    }
    m.colorNode = Fn(() => {
      handOver(vShares);
      const starburst = vFanFar && vFanOff ? step(float(0.5), vFanFar) : null;
      const uv = starburst && vFanOff ? vUv.add(vFanOff.mul(starburst)) : vUv;
      const cellNow = starburst ? mix(vCell, float(PALM_CELL.fanFar), starburst) : vCell;
      const tex = texture(palmTex!, uv);
      palmNodes.push(tex);
      const a = clamp(tex.a.sub(0.5).div(clamp(fwidth(tex.a), float(1e-3), float(1))).add(0.5), 0, 1);
      Discard(a.lessThan(uAlphaCut));
      // (The picture's colour over its cell's mean: its light and shade, its rachis paler, its tips browner.)
      const lin = pow(max(tex.rgb, vec3(0)), vec3(2.2));
      const mean = uPalmMeans.element(int(cellNow.add(0.5))) as unknown as Vec3;
      const ratio = clamp(lin.div(max(mean, vec3(0.004))), vec3(0), vec3(3));
      // (The painted look keeps less of it: its marks are flat.)
      const kept = mix(vec3(1), ratio, mix(float(1), float(0.6), uStyle.x));
      return vec4(vCol.mul(kept).add(vAir), a);
    })();
    m.name = `trees-fronds-${t}`;
    return m;
  };

  // ---- The wood. ----

  // (The photographs' bark: every set the trees here wear, one layer each, colour and relief; a texel each
  // until they come, and `uBarkOn` 0.)
  const placeholder = (): THREE.DataArrayTexture => barkLayers(new Uint8Array([128, 128, 255, 255]), 1, 1);
  let barkAlbedo = placeholder();
  let barkNormal = placeholder();
  const uBarkOn = uniform(0);
  const barkNodes: { node: ReturnType<typeof texture>; normal: boolean }[] = [];
  const barkTex = (tex: THREE.DataArrayTexture, uv: Vec2, layer: THREE.Node<"int">): Vec4 => {
    const n = texture(tex, uv);
    barkNodes.push({ node: n, normal: tex === barkNormal });
    return n.depth(layer) as unknown as Vec4;
  };

  /** The wood of tier `t`, drawn for the trees on list `list` (the near tier's: a depth of its bands, `WOOD_DEPTHS`). */
  const woodMaterial = (t: number, list = t) => {
    const m = new THREE.MeshBasicNodeMaterial({ fog: sceneFog });
    const aRadial = attribute<"vec4">("aRadial", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const aWood = attribute<"vec4">("aWood", "vec4");
    // (Which way the surface faces: out from the centre line, tipped where the wood swells, at a collar or a buttress.)
    const aNormal = attribute<"vec3">("aNormal", "vec3");
    const T = treeOf(t, aLimb.w, list);
    const fit = fitOf(T);
    const centre = fit.point(positionGeometry);
    const limb = fit.point(aLimb.xyz);
    const onLimb = select(aLimb.y.lessThan(-0.5), float(0), float(1));
    const moved = centre.add(windAt(T, centre, limb, onLimb));
    const atCentre = toWorld(T, moved);
    // (A near twig is a ribbon (geometry.ts `ribbonRing`, no normal): turned to the eye, square to the wood as
    // fitted, its two sides out along that. Lit as a round twig is: facing the eye in its middle, and half
    // way out to its sides at its edges.)
    const ribbon = t === 0 ? float(1).sub(step(float(0.25), dot(aNormal, aNormal))) : float(0);
    const eyeT = normalize(dirToTree(T, cameraPosition.sub(atCentre)));
    const axisT = fit.point(positionGeometry.add(attribute<"vec3">("aAxis", "vec3").mul(0.05))).sub(centre);
    const across = cross(axisT, eyeT);
    const side = across.div(max(length(across), float(1e-6)));
    const radial = t === 0 ? mix(fit.radial(aRadial.xyz), side.mul(aRadial.x), ribbon) : fit.radial(aRadial.xyz);
    const radialDir = t === 0 ? mix(normalize(fit.radial(aRadial.xyz)), normalize(side.mul(sign(aRadial.x)).add(eyeT.mul(0.01))), ribbon) : normalize(fit.radial(aRadial.xyz));
    const facing = t === 0 ? mix(fit.radial(aNormal), normalize(side.mul(sign(aRadial.x)).add(eyeT)), ribbon) : fit.radial(aNormal);
    // (A twig thinner than half a pixel in the picture is shrunk away (`KEEP_THIN`). The trunk and limbs never are.)
    const r0 = aRadial.w.mul(fit.wood);
    const pxAcross = r0.mul(2).mul(uPxPerM).div(max(length(cameraPosition.sub(atCentre)), float(0.1)));
    // (A pine drawn with cushion cards keeps its shoots inside its cushions: its wood thinner than CUSHION_TWIG
    // is not drawn, which crossed over them as sticks; its limbs, the dark fan under its canopy, are.)
    const inCushion = scanned ? T.srow(8).x.mul(float(1).sub(smoothstep(float(CUSHION_TWIG[0]), float(CUSHION_TWIG[1]), r0))) : float(0);
    const keepThin = smoothstep(float(KEEP_THIN[0]), float(KEEP_THIN[1]), pxAcross).mul(float(1).sub(inCushion));
    const surface = moved.add(radial.mul(r0.mul(keepThin)));
    const at = toWorld(T, surface);
    const nWorld = dirToWorld(T, facing);
    const C = crownAt(T, at, nWorld, dot(positionGeometry, vec3(0.731, 1.37, 0.513)).fract());
    const bark = T.srow(1);
    // (Paler up the trunk where the species' bark is: a eucalyptus's, a plane's.)
    const pale = bark.w.mul(smoothstep(float(0.05), float(0.5), surface.y.div(T.r1.x)));
    // (Twigs are a twig's dark grey-brown whatever the trunk is: a birch is white only on its trunk and big
    // limbs, and white sticks out of its crown read as bones.)
    const thick = aRadial.w.mul(fit.wood);
    const twig = float(1).sub(smoothstep(float(0.03), float(0.11), thick));
    // (A palm's stem in places wears not its bark but leaf bases: a pineapple cut's trimmed ones, or old boots.)
    const special = step(float(1.5), aWood.w);
    const boots = step(float(2.5), aWood.w);
    // (Fresh trimmed bases #b8a27a, old boots #8a6f52: MORPHOLOGY.md.)
    const basesCol = mix(vec3(0.48, 0.37, 0.2), vec3(0.25, 0.16, 0.085), boots);
    // (Realistic, its foot's own colour and, up the stem, its upper bark's, where it has them, as its photographs
    // are close to: a Scots pine's copper does not turn grey-brown when it passes from near to mid, nor a birch's
    // black foot white.)
    let barkCol: Vec3 = mix(bark.xyz, vec3(0.42, 0.4, 0.35), pale.mul(0.7));
    if (real) {
      const S4w = T.srow(4);
      const code = T.srow(5).w;
      const c = code.sub(1);
      const r = floor(c.div(65536));
      const g = floor(c.sub(r.mul(65536)).div(256));
      const b = c.sub(r.mul(65536)).sub(g.mul(256));
      const along = smoothstep(S4w.z, S4w.w, surface.y.div(max(T.r1.x, float(0.01))));
      // (And its foot's own colour below, as close to: a birch's black, a Scots pine's grey-brown plates.)
      const S6w = T.srow(6);
      const footed = mix(S6w.xyz, mix(S6w.xyz, barkCol, 0.45), along);
      // (Chosen, not mixed: a species with no upper colour has a code of 0, which decodes to nonsense.)
      const footOrBark = select(S6w.w.greaterThan(0.5), footed, barkCol);
      barkCol = select(code.greaterThan(0.5), mix(footOrBark, pow(max(vec3(r, g, b), vec3(0)).div(255), vec3(2.2)), along), footOrBark);
    }
    const albedo = mix(mix(barkCol, vec3(0.055, 0.047, 0.038), twig.mul(0.85)), basesCol, special).mul(barkTone(T)).mul(float(0.9).add(aWood.z.mul(0.2)));
    // (Darker at its foot, in the grass and its own shade.)
    const foot = mix(float(0.6), float(1), smoothstep(float(0), float(1.2), surface.y));
    const light = mix(uShadeTint.mul(C.sky), uSunTint, sunOn(C, nWorld, float(0.2))).mul(foot);
    const col = albedo.mul(light);
    // (Moss: where the wood faces up and holds the wet, on a limb's top; low on the trunk, and in the grooves
    // between its buttresses, where its surface swells less than round (aRadial shorter than 1); more on its
    // side away from the sun. None on twigs. As much as the style and the species' bark take.)
    const facesUp = smoothstep(float(0.3), float(0.85), nWorld.y);
    const away = smoothstep(float(0.2), float(-0.6), dot(normalize(vec2(nWorld.x, nWorld.z).add(vec2(1e-4, 0))), normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)))));
    const low = float(1).sub(smoothstep(float(0.1), float(1.6), surface.y));
    const groove = smoothstep(float(0.99), float(0.91), length(aRadial.xyz)).mul(low).mul(float(1).sub(ribbon));
    const mossAmount = clamp(facesUp.mul(mix(float(0.45), float(1), away)).add(low.mul(mix(float(0.3), float(1), away)).mul(0.75)).add(groove.mul(0.8)), 0, 1)
      .mul(smoothstep(float(0.025), float(0.07), thick))
      .mul(uThrough.w.mul(T.srow(3).w).mul(1.6));
    // (A painter's moss a soft yellow-green; a real one darker, olive.)
    const mossAlbedo = mix(vec3(0.2, 0.3, 0.06), vec3(0.075, 0.1, 0.028), uStyle3.z);
    m.positionNode = at;
    const vShares = varying(sharesFor(t, T), "vWoodShares");
    // (The photographs' bark, close to: wrapped round the wood and lit pixel by pixel. Further off, and until
    // the photographs come, the bark is drawn as without them.)
    if (scanned && t === 0) {
      const aFrame = attribute<"vec3">("aFrame", "vec3");
      const aAxis = attribute<"vec3">("aAxis", "vec3");
      // (Directions out of the tree's frame, fitted as its normals are.)
      const toW = (v: Vec3): Vec3 => dirToWorld(T, normalize(fit.radial(v)));
      // (Where it is up the tree, as a share of its height: where one bark gives way to the next.)
      // (Its height as a share, handed on as it is and eased pixel by pixel: eased once a vertex, a forked stem's or a
      // clump's tubes, whose first ring is where the stems part, had the whole of the upper bark from there up, the
      // lower ending in a line round the top of the root plate.)
      const upper = surface.y.div(max(T.r1.x, float(0.01)));
      const vE = varying(nWorld, "vWoodE");
      // (Which way round the wood the point is, for laying the bark: out from the centre line, not the way the
      // surface faces, which turns aside on a buttress's flank and up on a flare, and drew the bark across them.)
      const vR = varying(dirToWorld(T, radialDir), "vWoodR");
      const vU = varying(toW(aFrame), "vWoodU");
      const vD = varying(toW(aAxis), "vWoodD");
      // (The radius its bark is laid round: over a stem's root flare the stem's own above it, a share of the
      // flare's (geometry.ts `flareBark`; a palm's surface code is no share), so the furrows run on down the
      // flare, spreading, and do not cross in chevrons where the bark's two sides meet.)
      const barkShare = select(aWood.w.greaterThan(0.001).and(aWood.w.lessThan(1.001)), aWood.w, float(1));
      const vGeo = varying(vec4(r0.mul(keepThin).mul(barkShare), aWood.x.mul(fit.trunkUp), upper, twig), "vWoodGeo");
      // (Its light: the sky's, darker at its foot; the sun's share past the crown; its foot's dark; how pale.)
      const vLight = varying(vec4(C.sky.mul(foot), C.sunIn.mul(C.cloud), foot, pale), "vWoodLight");
      const vInfo = varying(vec4(T.vrow1.z, barkTone(T).mul(float(0.9).add(aWood.z.mul(0.2))), special, boots), "vWoodInfo");
      // (The air between it and the eye, as a scale and an offset: only if the host has any.)
      const airAdd = world.air ? intoAir(vec3(0), at) : null;
      const vAirAdd = airAdd ? varying(airAdd, "vWoodAirAdd") : null;
      const vAirMul = airAdd ? varying(intoAir(vec3(1), at).sub(airAdd), "vWoodAirMul") : null;
      const vMossRaw = varying(vec4(mossAlbedo, mossAmount), "vWoodMoss");
      // (Where it is in the tree's own frame, still (out from the stem's foot, and up), for where one bark gives way to
      // the next: the same pattern on a trunk and on the stems it parts into, with no line where they meet.)
      const still = centre.add(radial.mul(r0.mul(keepThin)));
      const vPlace = varying(vec3(still.x, still.z, still.y), "vWoodPlace");
      m.colorNode = Fn(() => {
        handOver(vShares);
        // The photograph wrapped round the wood, at its size in metres: seen from two sides square to the wood,
        // each side's picture laid as the bark runs (up the wood), the two blended by which way the surface
        // faces (and by their relief, the proud parts showing through), so there is no seam round the stem.
        const e = normalize(vE);
        const d = normalize(vD);
        const u = normalize(vU.sub(d.mul(dot(vU, d))));
        const w = cross(d, u);
        const er = normalize(vR);
        const cu = dot(er, u);
        const cw = dot(er, w);
        const sa = select(cu.lessThan(0), float(-1), float(1));
        const sb = select(cw.lessThan(0), float(-1), float(1));
        const r = vGeo.x;
        const alongW = vGeo.y;
        const round = atan(cw, cu);
        // (Where the upper bark takes over, in tongues up and down the furrows, not in a line round the stem.)
        // (Its edge ragged at two sizes, and drawn out up and down in streaks, as bark gives way along its furrows.)
        // (Laid round the tree's own axis and up its height, not round each tube and along it: a forked stem's or a
        // clump's stems each took up the pattern afresh where they part, the lower bark ending in a line round the top
        // of the root plate.)
        const roundT = atan(vPlace.y, vPlace.x);
        const upT = vPlace.z;
        const streaks = sin(roundT.mul(23).add(sin(upT.mul(2.1).add(roundT.mul(5))).mul(2.2))).mul(0.12).add(sin(roundT.mul(41).sub(upT.mul(1.3))).mul(0.06));
        const tongue = sin(upT.mul(5.3).add(roundT.mul(3))).mul(0.18).add(sin(upT.mul(13.1).sub(roundT.mul(7))).mul(0.12)).add(sin(upT.mul(2.3).add(roundT.mul(11))).mul(0.1)).add(streaks).add(0.5);
        const sp = uint(vInfo.x).mul(SPECIES_ROWS);
        const S4f = speciesR.element(sp.add(4));
        const upper = smoothstep(S4f.z, S4f.w, vGeo.z);
        const up = step(tongue, upper);
        const S5 = speciesR.element(sp.add(5));
        const S6 = speciesR.element(sp.add(6));
        const layer = mix(mix(S4f.x, S4f.y, up), mix(float(ballLayer), float(bootsLayer), vInfo.w), vInfo.z);
        const L0 = layersR.element(uint(layer).mul(2));
        const L1 = layersR.element(uint(layer).mul(2).add(1));
        const tile = vec2(L0.w, L1.x).mul(mix(mix(S5.y, S5.z, up), float(1), vInfo.z));
        const uvA = vec2(r.mul(cw).mul(sa), alongW.negate()).div(tile);
        const uvB = vec2(r.mul(cu).mul(sb).negate(), alongW.negate()).div(tile);
        const li = int(layer);
        const colA = barkTex(barkAlbedo, uvA, li);
        const colB = barkTex(barkAlbedo, uvB, li);
        const nA = barkTex(barkNormal, uvA, li);
        const nB = barkTex(barkNormal, uvB, li);
        const wA = pow(abs(cu), float(4)).mul(nA.b.add(0.3));
        const wB = pow(abs(cw), float(4)).mul(nB.b.add(0.3));
        const kA = wA.div(max(wA.add(wB), float(1e-4)));
        const kB = float(1).sub(kA);
        // (Its colour, light as it adds (the picture is sRGB), scaled from the set's own mean to the species'
        // bark (paler up the trunk where the species' is), or to its foot's where it has one of its own, or up
        // the stem to the upper bark's where that has one (a Scots pine's copper: its sRGB bytes in one number,
        // plus one).)
        const albedo = pow(max(colA.rgb.mul(kA).add(colB.rgb.mul(kB)), vec3(0)), vec3(2.2));
        const bark = speciesR.element(sp.add(1)).xyz;
        const paled = mix(bark, vec3(0.42, 0.4, 0.35), vLight.w.mul(0.7));
        const upCode = S5.w.sub(1);
        const upR = floor(upCode.div(65536));
        const upG = floor(upCode.sub(upR.mul(65536)).div(256));
        const upB = upCode.sub(upR.mul(65536)).sub(upG.mul(256));
        const upperCol = select(S5.w.greaterThan(0.5), pow(vec3(upR, upG, upB).div(255), vec3(2.2)), paled);
        // (A foot's own colour lightens up the stem as it gives way: a birch's black, deepest at the ground.)
        const footCol = mix(S6.xyz, mix(S6.xyz, paled, 0.45), upper);
        const target = mix(mix(select(S6.w.greaterThan(0.5), footCol, paled), upperCol, up), mix(vec3(0.48, 0.37, 0.2), vec3(0.25, 0.16, 0.085), vInfo.w), vInfo.z);
        const tinted = mix(albedo.mul(target).div(max(L0.xyz, vec3(0.005))), target, float(1).sub(uBarkOn)).mul(vInfo.y);
        // (Its relief: each side's normal from its picture, round the wood (across the picture) and along it
        // (up the picture), as far as the style's `bark` takes it.)
        const relief = (nt: Vec4, across: Vec3): Vec3 => {
          const x = nt.r.mul(2).sub(1);
          const y = nt.g.mul(2).sub(1);
          const z = sqrt(max(float(1).sub(x.mul(x)).sub(y.mul(y)), float(0.02)));
          return across.mul(x).add(d.mul(y)).add(e.mul(z));
        };
        const n = normalize(mix(e, relief(nA, w.mul(sa)).mul(kA).add(relief(nB, u.mul(sb).negate()).mul(kB)), uStyle3.z.mul(uBarkOn)));
        const height = mix(float(0.6), nA.b.mul(kA).add(nB.b.mul(kB)), uBarkOn);
        // (The sky's light less deep in its furrows; the sun's on the side of each ridge that faces it.)
        const skyLight = uShadeTint.mul(vLight.x).mul(mix(float(0.5), float(1), height));
        const sunOf = (nn: Vec3): Vec3 => uSunTint.mul(vLight.z).mul(smoothstep(float(-0.2), uStyle3.y, dot(nn, uSun)).mul(vLight.y));
        let lit = tinted.mul(skyLight.add(sunOf(n)));
        // (A twig is a twig's dark grey-brown, lit as its round.)
        const twigCol = vec3(0.055, 0.047, 0.038).mul(vInfo.y).mul(uShadeTint.mul(vLight.x).add(sunOf(e)));
        lit = mix(lit, twigCol, vGeo.w.mul(0.85));
        // (Moss in its furrows first, and in patches, lit as the bark's sky and sun.)
        const patch = sin(round.mul(7).add(alongW.mul(4.3))).mul(sin(round.mul(4).sub(alongW.mul(6.1)))).mul(0.22).add(sin(alongW.mul(19.7).add(round.mul(23))).mul(sin(round.mul(31).sub(alongW.mul(27.1)))).mul(0.16)).add(0.5);
        const mossHere = smoothstep(float(1).sub(vMossRaw.w), float(1.18).sub(vMossRaw.w), patch.mul(0.55).add(float(1).sub(height).mul(0.45)));
        lit = mix(lit, vMossRaw.xyz.mul(patch.mul(0.5).add(0.75)).mul(skyLight.add(sunOf(e))), mossHere);
        const seen = vAirAdd && vAirMul ? lit.mul(vAirMul).add(vAirAdd) : lit;
        return vec4(seen, 1);
      })();
    } else {
      const vCol = varying(intoAir(col, at), "vWoodCol");
      const vMoss = varying(vec4(intoAir(mossAlbedo.mul(light), at), mossAmount), "vWoodMoss");
      // (Its furrows: ridges running up the wood, some nine round a trunk, wandering a little as they go; round
      // by the way its surface faces, so where a limb leaves its parent, lit as its parent, they run on from its.)
      const vBark = varying(vec3(aNormal.x, aNormal.z, aWood.x), "vWoodBark");
      // (A palm's stem: how it is patterned (lattice or rings), and its trunk's girth for the pattern's size.)
      const vPalm = varying(vec4(T.srow(7).w, special, boots, T.r1.w.mul(fit.trunkUp.add(1)).mul(0.5)), "vWoodPalm");
      m.colorNode = Fn(() => {
        handOver(vShares);
        const round = atan(vBark.y, vBark.x);
        const ridge = sin(round.mul(9).add(sin(vBark.z.mul(1.7).add(round.mul(2))).mul(1.4)));
        // (A palm's stem drawn with the record of its leaves even where bark is painted flat: a Canary palm's
        // diamond lattice of leaf bases, a fan palm's rings of scars a hand apart, a pineapple's stubs.)
        const lattice = sin(round.mul(11).add(vBark.z.mul(9))).mul(sin(round.mul(11).sub(vBark.z.mul(9))));
        const stubs = sin(round.mul(16).add(vBark.z.mul(15))).mul(sin(round.mul(16).sub(vBark.z.mul(15))));
        const rings = sin(vBark.z.mul(48).add(sin(round.mul(3)).mul(0.6)));
        const latticeK = mix(lattice, stubs, vPalm.y);
        const palmPattern = select(vPalm.x.greaterThan(1.5).and(vPalm.y.lessThan(0.5)), float(0.86).add(smoothstep(float(-0.6), float(0.9), rings).mul(0.16)), float(0.7).add(smoothstep(float(-0.2), float(0.5), latticeK).mul(0.38)));
        // (Faded where its period nears a pixel, so it never shimmers far off.)
        // (A fan palm's rings, close to, would read as fine stripes on a painted stem: they come in only once
        // they are a few pixels apart.)
        const ringsPx = fwidth(vBark.z.mul(select(vPalm.x.greaterThan(1.5), float(48 / 6.283), float(15 / 6.283))));
        const ringed = vPalm.x.greaterThan(1.5).and(vPalm.y.lessThan(0.5));
        const fine = float(1).sub(smoothstep(float(0.25), float(0.8), ringsPx)).mul(select(ringed, smoothstep(float(0.06), float(0.2), ringsPx).mul(0.6), float(1)));
        const furrows = select(vPalm.x.greaterThan(0.5), mix(float(1), palmPattern, max(uStyle3.z, float(0.55)).mul(fine)), mix(float(1), float(0.68).add(smoothstep(float(-0.4), float(0.7), ridge).mul(0.42)), uStyle3.z));
        // (The moss: flat and soft where the bark is painted; where it is furrowed, in the furrows first and
        // in patches, a cheap wobble of the furrows' own coordinates.)
        const patch = sin(round.mul(7).add(vBark.z.mul(4.3))).mul(sin(round.mul(4).sub(vBark.z.mul(6.1)))).mul(0.22).add(sin(vBark.z.mul(19.7).add(round.mul(23))).mul(sin(round.mul(31).sub(vBark.z.mul(27.1)))).mul(0.16)).add(0.5);
        const inFurrow = float(1).sub(smoothstep(float(-0.4), float(0.7), ridge));
        const where = patch.mul(0.6).add(inFurrow.mul(0.4));
        const real = smoothstep(float(1).sub(vMoss.w), float(1.18).sub(vMoss.w), where);
        const cover = mix(smoothstep(float(0.4), float(0.5), vMoss.w), real, uStyle3.z);
        const moss = vMoss.xyz.mul(mix(float(1), patch.mul(0.5).add(0.75), uStyle3.z));
        return vec4(mix(vCol.mul(furrows), moss, cover), 1);
      })();
    }
    m.name = `trees-wood-${t}`;
    return m;
  };

  // ---- Meshes. ----

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const meshes: { mesh: THREE.Mesh; tier: number; wood: boolean }[] = [];
  const offsetsFor = (t: number) => Array.from({ length: V }, (_, v) => (t * V + v) * 5 * 4);
  const geometryOf = (set: Pieces, args: THREE.IndirectStorageBufferAttribute, t: number) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(set.attributes)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.size));
    g.setIndex(new THREE.BufferAttribute(set.index, 1));
    g.setIndirect(args, offsetsFor(t));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    return g;
  };
  for (let t = 0; t < TIERS; t++) {
    if (V === 0) break;
    if (dabSets[t].index.length > 0) {
      const g = geometryOf(dabSets[t], dabArgs, t);
      const m = dabMaterial(t, false, real && t <= 1);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.name = m.name;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: false });
    }
    if (sheetSets[t].index.length > 0) {
      const g = geometryOf(sheetSets[t], sheetArgs, t);
      const m = dabMaterial(t, false, false, true);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.name = `trees-sheets-${t}`;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: false });
    }
    if (frondSets[t].index.length > 0) {
      const g = geometryOf(frondSets[t], frondArgs, t);
      const m = frondMaterial(t);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.name = m.name;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: false });
    }
    if (strokeSets[t].index.length > 0) {
      const g = geometryOf(strokeSets[t], strokeArgs, t);
      const m = dabMaterial(t, true);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.name = m.name;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: true });
    }
    if (woodSets[t].index.length > 0) {
      // (Near, one mesh a depth of its bands, each drawing its trees' first bands from the same buffers.)
      const shared = t === 0 ? geometryOf(woodSets[t], woodArgs, TIERS) : null;
      for (let d = 0; d < (t === 0 ? WOOD_DEPTHS : 1); d++) {
        const g = shared ? new THREE.BufferGeometry() : geometryOf(woodSets[t], woodArgs, t);
        if (shared) {
          for (const [name, a] of Object.entries(shared.attributes)) g.setAttribute(name, a);
          g.setIndex(shared.index);
          g.setIndirect(woodArgs, offsetsFor(TIERS + d));
          g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
        }
        const m = woodMaterial(t, shared ? TIERS + d : t);
        const mesh = new THREE.Mesh(g, m);
        mesh.frustumCulled = false;
        mesh.name = `${m.name}${shared ? `-depth${d}` : ""}`;
        group.add(mesh);
        geometries.push(g);
        materials.push(m);
        meshes.push({ mesh, tier: t, wood: true });
      }
      if (shared) geometries.push(shared);
    }
  }

  // ---- The trees' shade on the ground. ----

  const shadeTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  shadeTex.magFilter = shadeTex.minFilter = THREE.LinearFilter;
  shadeTex.needsUpdate = true;
  const shadeNode = texture(shadeTex);
  const uShadeArea = uniform(new THREE.Vector4(0, 0, 1, 1));
  let warnedDepth = false;
  const bakeShade = (area: { x0: number; z0: number; width: number; depth: number; cell: number }) => {
    const nx = Math.max(1, Math.ceil(area.width / area.cell));
    const nz = Math.max(1, Math.ceil(area.depth / area.cell));
    const sun = uSun.value.clone().normalize();
    const trans = new Float32Array(nx * nz).fill(1);
    if (sun.y > 0.02) {
      const ks = species.map((sp) => 0.5 * (0.3 + (1 - sp.openness) * 1.1));
      const structure = Math.min(1, Math.max(0, style.structure));
      const density = style.density;
      const sunArr = [sun.x, sun.y, sun.z];
      for (const p of plan.placements) {
        const s = p.size;
        const ry = Math.max(0.05, (s.height - s.crownBase) / 2);
        const rx = Math.max(0.05, s.crownRadius);
        const cy = s.crownBase + ry;
        const sp = species[plan.variants[p.variant].species];
        const k = ks[plan.variants[p.variant].species];
        const shell = Math.max(sp.foliageDepth, 0.15) * Math.min(rx, ry);
        const air = Math.min(rx, ry) * 0.18;
        // (Where the crown's shadow may fall: its box of light's corners carried down the sun's ray to the
        // ground at its foot, and its ellipsoid's.)
        const vol = volumes[p.variant];
        const fit = { x: p.x, y: p.y, z: p.z, yaw: p.yaw, leanX: p.leanX, leanZ: p.leanZ, mirror: p.mirror, size: s, grown: grown[p.variant].size };
        let sx0 = p.x - (sun.x * cy) / sun.y - rx - Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sx1 = p.x - (sun.x * cy) / sun.y + rx + Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sz0 = p.z - (sun.z * cy) / sun.y - rx - Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sz1 = p.z - (sun.z * cy) / sun.y + rx + Math.max(rx, ry) / Math.max(sun.y, 0.15);
        if (structure > 0) {
          for (let c = 0; c < 8; c++) {
            const w = fitToWorld(fit, [vol.min[0] + (c & 1 ? vol.size[0] : 0), vol.min[1] + (c & 2 ? vol.size[1] : 0), vol.min[2] + (c & 4 ? vol.size[2] : 0)]);
            const down = (w[1] - p.y) / sun.y;
            sx0 = Math.min(sx0, w[0] - sun.x * down);
            sx1 = Math.max(sx1, w[0] - sun.x * down);
            sz0 = Math.min(sz0, w[2] - sun.z * down);
            sz1 = Math.max(sz1, w[2] - sun.z * down);
          }
        }
        const i0 = Math.max(0, Math.floor((sx0 - area.x0) / area.cell));
        const i1 = Math.min(nx - 1, Math.ceil((sx1 - area.x0) / area.cell));
        const j0 = Math.max(0, Math.floor((sz0 - area.z0) / area.cell));
        const j1 = Math.min(nz - 1, Math.ceil((sz1 - area.z0) / area.cell));
        const dx = sun.x / rx;
        const dy = sun.y / ry;
        const dz = sun.z / rx;
        const a = dx * dx + dy * dy + dz * dz;
        const ray = dirToFit(fit, sunArr);
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const gx = area.x0 + (i + 0.5) * area.cell;
            const gz = area.z0 + (j + 0.5) * area.cell;
            let shade = 1;
            if (structure < 1) {
              // (The ray from this place on the ground towards the sun, in the crown's own unit sphere.)
              const px = (gx - p.x) / rx;
              const py = -cy / ry;
              const pz = (gz - p.z) / rx;
              const b = px * dx + py * dy + pz * dz;
              const c = px * px + py * py + pz * pz - 1;
              const disc = b * b - a * c;
              if (disc > 0) {
                const chord = (2 * Math.sqrt(disc)) / a;
                shade = Math.exp(-k * Math.min(Math.max(chord - air, 0), shell * 2));
              }
            }
            // (Its own leaves and wood: the same box the shaders march, from the ground up the sun's ray.)
            const through = structure > 0 ? sunThrough(vol, worldToCrownFit(fit, [gx, p.y, gz]), ray.dir, density) : 1;
            trans[j * nx + i] *= shade + (through - shade) * structure;
          }
        }
      }
    }
    const data = new Uint8Array(nx * nz * 4);
    for (let q = 0; q < nx * nz; q++) {
      const v = Math.round(trans[q] * 255);
      data[q * 4] = data[q * 4 + 1] = data[q * 4 + 2] = v;
      data[q * 4 + 3] = 255;
    }
    const next = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat);
    next.magFilter = next.minFilter = THREE.LinearFilter;
    next.wrapS = next.wrapT = THREE.ClampToEdgeWrapping;
    next.needsUpdate = true;
    const old = shadeNode.value;
    shadeNode.value = next;
    if (old !== shadeTex) old.dispose();
    uShadeArea.value.set(area.x0, area.z0, nx * area.cell, nz * area.cell);
  };
  const sunAt = (xz: Vec2): Float => {
    const uv = xz.sub(vec2(uShadeArea.x, uShadeArea.y)).div(vec2(uShadeArea.z, uShadeArea.w));
    const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
    return mix(float(1), shadeNode.sample(uv).level(float(0)).r, inside);
  };

  // ---- The photographs: fetched, then put in place of the drawn bark and cards. ----

  let disposed = false;
  // (The palms' pictures, in any look but with none asked for: the photographs for the realistic look, the
  // painted ones for the others.)
  const palmsReady: Promise<boolean> = !palms || scanOpts === null
    ? Promise.resolve(false)
    : (async () => {
        try {
          const pics = PALM_PICTURES[real ? "real" : "painted"];
          const out = emptyPalmAtlas();
          const means: [number, number, number][] = [];
          for (const [cell, pic] of pics.entries()) {
            const set = leafSet(pic.set);
            if (!set) throw new Error(`no leaf set ${pic.set}`);
            const sheet = await loadLeaves(set.id);
            if (disposed) return false;
            means.push(layPicture(out, cell, { set, albedo: sheet.albedo }, pic.fan, pic.mirror));
            await new Promise((done) => setTimeout(done, 0));
          }
          if (disposed) return false;
          // (The far fans' starburst, in the colours of the near fan's picture.)
          means.push(layStarburst(out, PALM_CELL.fanFar, PALM_CELL.fan));
          const tex = atlasTexture(coverageMips(out, PALM_ATLAS_CELL, ALPHA_CUT, 0), 4);
          for (const n of palmNodes) n.value = tex;
          means.forEach((m, k) => (uPalmMeans.array[k] as THREE.Vector3).set(...m));
          palmTex?.dispose();
          palmTex = tex;
          return true;
        } catch (err) {
          console.warn("webgpu-trees: the palms' pictures could not be had; drawing them without.", err);
          return false;
        }
      })();
  const cardsReady: Promise<boolean> = !scanned
    ? Promise.resolve(false)
    : (async () => {
        try {
          const size = scanOpts?.barkSize ?? BARK_SIZE;
          const sets = await Promise.all(barkIds.map((id) => loadBark(id, size)));
          if (disposed) return false;
          const layers = (pick: (s: (typeof sets)[number]) => Pixels): THREE.DataArrayTexture => {
            const data = new Uint8Array(size * size * 4 * sets.length);
            sets.forEach((s, i) => data.set(pick(s).data.subarray(0, size * size * 4), i * size * size * 4));
            return barkLayers(data, size, sets.length);
          };
          if (sets.length > 0) {
            const albedo = layers((s) => s.albedo);
            const normal = layers((s) => s.normal);
            for (const b of barkNodes) b.node.value = b.normal ? normal : albedo;
            barkAlbedo.dispose();
            barkNormal.dispose();
            barkAlbedo = albedo;
            barkNormal = normal;
            uBarkOn.value = 1;
          }
          // The cards: each species' row drawn from its leaves' photographs (sprays.ts).
          const C = cardCell;
          const px: Pixels = { data: new Uint8Array(SPRAY_COLS * C * cardRows * C * 4), width: SPRAY_COLS * C, height: cardRows * C };
          // (A pine's needled cards' first mips, drawn for themselves (sprays.ts `pineMip`), and which cells they are.)
          const drawnLevels: Pixels[] = [];
          const drawnCells: boolean[] = [];
          for (const [row, sp] of usedSpecies.entries()) {
            const l = looks[sp];
            const set = leafSet(l.leaves);
            if (!set) throw new Error(`no leaf set ${l.leaves}`);
            const sheet = await loadLeaves(set.id);
            // (A pine's cushions, where it has pictures of them: its big cards.)
            const cushionSet = l.cushion ? leafSet(l.cushion) : undefined;
            const cushions = cushionSet ? { set: cushionSet, ...(await loadLeaves(cushionSet.id)) } : undefined;
            const farSet = l.cushionFar ? leafSet(l.cushionFar) : undefined;
            const far = farSet ? { set: farSet, ...(await loadLeaves(farSet.id)) } : undefined;
            if (disposed) return false;
            // (Its big card a mid card's width: a clump's, half again.)
            drawSprayRow(px, row, C, { set, ...sheet }, l, 1.45 * species[sp].clumpSize, sp * 101 + 7, 1 - species[sp].openness, cushions, far);
            // (A pine's tufts drawn again for its first mips, each needle as wide as a texel there and as many
            // fewer: averaged down, they were a disc a few dozen metres off, a broad leaf's blot.)
            const needled = needledCards(l, cushions, far);
            drawnCells.push(...needled);
            if (needled.some(Boolean)) {
              for (let i = 0; i < PINE_MIPS && C >> (i + 1) >= 1; i++) {
                // (A mip at a time, so a page keeps drawing between them.)
                await new Promise((done) => setTimeout(done, 0));
                if (disposed) return false;
                const m = pineMip(i + 1, C, { set, ...sheet }, l, 1.45 * species[sp].clumpSize, sp * 101 + 7, 1 - species[sp].openness, cushions, far);
                const into = (drawnLevels[i] ??= { data: new Uint8Array((px.width >> (i + 1)) * (px.height >> (i + 1)) * 4), width: px.width >> (i + 1), height: px.height >> (i + 1) });
                into.data.set(m.data, row * m.width * m.height * 4);
              }
            }
            // (A row at a time, so a page keeps drawing between them.)
            await new Promise((done) => setTimeout(done, 0));
          }
          if (disposed) return false;
          // (A pine's cards close up over the gaps between their needles as they are mipped down, its big card
          // more: far off a tuft is a tuft's shape and a branch of them a mass of tufts, not a lace of needles
          // the sky shows through.)
          // (Its near cards close up only as far as its needles are short: a long-needled pine's tufts are big
          // enough to keep their spikes, a short-needled one's are a lace of small ones.)
          const fills = usedSpecies.flatMap((sp) => {
            if (looks[sp].spray !== "tufts") return Array.from({ length: SPRAY_COLS }, () => 0);
            const near = PINE_NEAR_FILL * Math.min(1, Math.max(0, 1 - needleOf(looks[sp]) / PINE_SHORT));
            // (A photograph of a cushion is closed already.)
            const big = looks[sp].cushion ? 0 : PINE_BIG_FILL;
            return Array.from({ length: SPRAY_COLS }, (_, c) => (c < NEAR_CARDS ? near : big));
          });
          const drawn: DrawnMips | undefined = drawnLevels.length > 0 ? { levels: drawnLevels, cells: drawnCells } : undefined;
          const cards = atlasTexture(coverageMips(px, C, ALPHA_CUT, fills, drawn), 1);
          // (Shaders are built when first drawn: those built already are given the new cards, the rest read them.)
          for (const n of atlasNodes) n.value = cards;
          cardsTex = cards;
          atlas.dispose();
          return true;
        } catch (err) {
          console.warn("webgpu-trees: the realistic look's photographs could not be had; drawing without them.", err);
          return false;
        }
      })();
  // (The painterly look's painted marks, in place of the drawn ones: paintedMarks.ts.)
  const marksReady: Promise<boolean> = look !== "painterly" || scanOpts === null
    ? Promise.resolve(false)
    : (async () => {
        try {
          const px = await loadPaintedMarks();
          if (disposed) return false;
          const mips = (paintedMips ??= { painterly: coverageMips(px.painterly, MARK_CELL, ALPHA_CUT, 0), sheets: coverageMips(px.sheets, SHEET_CELL, ALPHA_CUT, 0.3) });
          const marks = atlasTexture(mips.painterly, 1);
          for (const n of atlasNodes) n.value = marks;
          cardsTex = marks;
          atlas.dispose();
          if (sheetAtlas) {
            const sheets = atlasTexture(mips.sheets, 4);
            for (const n of sheetNodes) n.value = sheets;
            sheetTex?.dispose();
            sheetTex = sheets;
          }
          MARK_KINDS.forEach((k, row) => (uLeafShare[row].value = PAINTED_LEAF_SHARE[k]));
          uMidDensity.value = 0;
          return true;
        } catch (err) {
          console.warn("webgpu-trees: the painterly look's painted marks could not be had; drawing its marks.", err);
          return false;
        }
      })();
  const ready: Promise<boolean> = Promise.all([cardsReady, palmsReady, marksReady]).then(([cards, palmsIn, marksIn]) => (scanned ? cards : look === "painterly" ? marksIn && (palmsIn || !palms) : palmsIn));

  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const size = new THREE.Vector2();

  const environment: TreeEnvironment = { sun: uSun.value, sunTint: uSunTint.value, shadeTint: uShadeTint.value, wind: uWind.value, day: null };
  const pieces = TIER_SHAPES.map((_, t) => ({ dabs: dabSets[t].index.length / 6, wood: woodSets[t].index.length / 3, sheets: sheetSets[t].index.length / 3, fronds: frondSets[t].index.length / 3 }));

  return {
    object: group,
    environment,
    style,
    detail,
    plan,
    grown,
    pieces,
    show,
    update(renderer, camera, timeS) {
      if (!warnedDepth && !renderer.reversedDepthBuffer) {
        warnedDepth = true;
        console.warn("webgpu-trees: the renderer's depth is not reversed (reversedDepthBuffer: true): neighbouring crowns' leaves will flicker, their dabs lying closer in depth than it can tell apart.");
      }
      uTime.value = timeS;
      camera.updateMatrixWorld();
      uCam.value.setFromMatrixPosition(camera.matrixWorld);
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv, THREE.WebGPUCoordinateSystem);
      frustum.planes.forEach((p, i) => (uPlanes.array[i] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
      renderer.getDrawingBufferSize(size);
      uPxPerM.value = (size.y * camera.zoom) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      uDetail.value.set(detail.nearPx, detail.farPx, detail.band, detail.range);
      uStyle.value.set(style.steps, style.bands, style.round, style.jitter);
      uStyle2.value.set(style.dabScale, style.through, style.wrap, style.strokes);
      uStyle3.value.set(style.selfShade, style.fullLight, style.bark, style.faceEye);
      uStyle4.value.set(style.lobe, style.bulge, style.warm, style.cool);
      uStyle5.value.set(style.chroma, style.rim, style.sprigs, style.bright);
      uLeafSize.value = style.leafSize;
      uThrough.value.set(style.throughPower, style.throughWarp, style.throughVary, style.moss);
      uLight.value.set(style.structure, style.density, style.bloom, 0);
      // (A flowering species' bloom, for the day if the host gives one: written to the species' rows when it changes.)
      const day = environment.day !== null && Number.isFinite(environment.day) ? environment.day : null;
      if (day !== bloomAt.day || style.bloom !== bloomAt.bloom) {
        bloomAt.day = day;
        bloomAt.bloom = style.bloom;
        species.forEach((_, i) => (speciesData[(i * SPECIES_ROWS + 9) * 4] = bloomShare(looks[i], day, style.bloom)));
        speciesAttr.needsUpdate = true;
      }
      uAlphaCut.value = (renderer.samples ?? 0) > 1 ? 0.02 : 0.5;
      for (const { mesh, tier, wood } of meshes) {
        mesh.visible = (tier === 0 ? show.near : tier === 1 ? show.mid : show.far) && (wood ? show.wood : show.leaves);
      }
      if (N > 0 && V > 0) renderer.compute([cull, finish]);
    },
    bakeShade,
    sunAt,
    ready,
    setSpecies(list) {
      species = list;
      looks = species.map((s) => scanLookOf(s, scanOpts?.looks));
      packSpecies();
      speciesAttr.needsUpdate = true;
    },
    async countDrawn(renderer) {
      const out = [0, 0, 0];
      // (No trees: nothing is culled, and the counts were never on the graphics card to read back.)
      if (N === 0 || V === 0) return out;
      const buf = new Uint32Array(await renderer.getArrayBufferAsync(dabArgs));
      // (A tier counts only as drawn when its meshes are shown: `show`.)
      const shown = [show.near, show.mid, show.far].map((on) => on && (show.wood || show.leaves));
      for (let t = 0; t < TIERS; t++) if (shown[t]) for (let v = 0; v < V; v++) out[t] += buf[(t * V + v) * 5 + 1];
      return out;
    },
    dispose() {
      // (The compute passes own pipelines and bind groups in the renderer, and the storage buffers live
      // apart from any geometry: none of them is freed unless disposed by name.)
      disposed = true;
      cull.dispose();
      finish.dispose();
      for (const a of [treeAttr, variantAttr, speciesAttr, lobeAttr, layerAttr, lightBoxAttr, visibleAttr, countAttr, dabArgs, woodArgs, strokeArgs, sheetArgs, frondArgs]) a.dispose();
      palmTex?.dispose();
      lightTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      cardsTex.dispose();
      barkAlbedo.dispose();
      barkNormal.dispose();
      sheetAtlas?.dispose();
      if (shadeNode.value !== shadeTex) shadeNode.value.dispose();
      shadeTex.dispose();
    },
  };
}
