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

import { leastCrownRadius } from "./age.ts";
import * as THREE from "three/webgpu";
import { branchSky, facingNormal, shootSky, transmittedSky } from "./cambium/shootLight.ts";
import { Fn, If, Loop, abs, acos, asin, atan, dFdx, dFdy, fwidth, int, ivec2, atomicAdd, atomicLoad, atomicMax, atomicStore, attribute, bitXor, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, clamp, computeKernel, context, cos, cross, dot, exp, exp2, float, floor, fract, instanceIndex, length, localId, log2, mat3, max, min, mix, mod, mrt, normalize, positionGeometry, positionWorld, pow, screenCoordinate, select, shiftRight, sign, sin, smoothstep, sqrt, step, storage, texture, texture3D, textureLoad, uint, uniform, uniformArray, varying, vec2, vec3, vec4, vertexIndex, workgroupArray, workgroupBarrier, workgroupId, Discard, uintBitsToFloat, floatBitsToUint, packUnorm2x16, unpackUnorm2x16 } from "three/tsl";
import {
  type BakedPineShootsOptions,
  type BakedPineShootsStats,
  type BakedPineShootsSystem,
  DEFAULT_BAKED_BLEND_START,
  DEFAULT_BAKED_BLEND_WIDTH,
  createBakedPineShoots,
  isBakedPineSpecies,
} from "./bakedPineShoots.ts";
import { makeDabAtlas } from "./dabs.ts";
import { movedByVite } from "./decode.ts";

/** The painted look's brush marks' texels (dabs.ts makes them as a texture). */
function makeDabPixels(): Pixels {
  const tex = makeDabAtlas();
  const img = tex.image as { data: Uint8Array; width: number; height: number };
  tex.dispose();
  return { data: img.data, width: img.width, height: img.height };
}
import { leafAtlasPixels, leafCell } from "./leaves.ts";
import { LEAN_CROWN_SLOPE, LIGHT_CELLS, type LightVolume, SIGMA_MAX, bakeLight, dirToFit, fitToWorld, getQuantizedLight, leafAreaIndex, packLightAtlas, skyAt, sunThrough, worldToCrownFit } from "./light.ts";
import { DEFAULT_FAR_LEAVES, FAR_LEAVES_MODES, type FarLeavesDetail, type FarLeavesMode, LEAF_ALPHA_CUT, buildLeafTable, checkFarLeavesDetail, resolveFarLeavesDetail } from "./leafTable.ts";
import { type FarLeavesController, type FarLeavesGradeFn, type FarLeavesStats, createFarLeaves, readTextureArrayLayers } from "./farLeaves.ts";
import { crownLobes, lobeCount, withLobes } from "./lobes.ts";
import { LEAF_SHARE, LEAF_SIZE_OF, MARK_CELL, MARK_KINDS, PAINTERLY_COLS, PAINTERLY_DENSITIES, PAINTERLY_ROWS, PAINTERLY_VARIANTS, SCULPTED_COLS, SCULPTED_ROWS, SHEET_CELL, SHEET_COLS, SHEET_ROWS, painterlyAtlasPixels, sculptedAtlasPixels, sheetAtlasPixels } from "./marks.ts";
import { evalTreeSpeciesPhenology } from "./phenology.ts";
import { ALPHA_CUT, type ArrayMipLevel, type DrawnMips, type Pixels, buildLeafArrayMips, coverageMips } from "./mips.ts";
import { LOOK_LOBES, LOOK_STYLES, type TreeLook, type TreeStyle } from "./styles.ts";
import { once, packDirection, packHalves, packTens, unpackDirection, unpackHalves, unpackTens } from "./packets.ts";
import { encodeHalfBits, halfAttribute, halfAttributeFromBits, halfAttributeJoined, halfLaid, heldHalf, indexAttribute, indexAttributeJoined } from "./half.ts";
import {
  type CookTreesOptions,
  type CookedCambiumRealData,
  type CookedGeometryData,
  type CookedInstancesData,
  type CookedTreesPack,
  type CookedVariantEntry,
  type ShapeCard,
  cambiumSigOf,
  cloneCookedPieces,
  instancesSigOf,
  scansSigOf,
  seasonalSigOf,
  tintSigOf,
  unpackCookedTrees,
  variantShapeKeyOf,
} from "./cooked.ts";
import { type VariantCullBounds, computeVariantCullBounds, treeCullSphere } from "./cullBounds.ts";
import { type ReachPass, type ReachTree, type ShapeDraws, shapeDraws, shapesInReach } from "./inReach.ts";
import { BOUGH_HANDOFF, INSTANCED_HANDOFF, INSTANCED_NEIGHBOUR, type FixedCards, LEAN_THIN, type Pieces, SPRAY_FOOT, TIER_SHAPES, type TierShape, WOOD_BANDS, aloneAt, cardPieces, dabPieces, joinPieces, sheetPieces, splitNearWoodPieces, tierShapesOf, woodPieces } from "./geometry.ts";
import { PAINTED_LEAF_SHARE, clearPaintedMarksCache, loadPaintedMarks } from "./paintedMarks.ts";
import { BARK_FAR_SHARE, barkFar, barkFarRow } from "./barkFar.ts";
import { BARK_SIZE, TWIG_DIM, TWIG_FROM, TWIG_TO, type LeafSet, type NeedleSpray, type ScanLook, type ScanSource, barkSet, bloomShare, clearScanCache, flowerColorCode, leafSet, loadBark, loadLeaves, nearCardHalf, scanLookOf, scanSource, twigOf, upperColorCode } from "./scans.ts";
import { BIG_CARD, BIG_CARDS, CARD_V, FAR_CARD, FAR_CARDS, NEAR_CARDS, PINE_MIPS, SPRAY_COLS, drawCloseOrgans, drawSprayRow, flowerOf, needleOf, needledCards, pineMip } from "./sprays.ts";
import { BLADE, CONE_ORGAN, NEEDLE, NEEDLE_ARC, SHOOT_WOOD } from "./closeShoots.ts";
import { clothed } from "./grow.ts";
import { type CambiumGrowthOptions } from "./cambium.ts";
import { SHOOT_FULL_M, SHOOT_END_M, SUN_DIRECTIONS, attachShoots, directionalCanopy, packClumpFarTwigsAll } from "./canopy.ts";
import { drawStars, starSet } from "./cambium/needleStars.ts";
import { clusterTufts } from "./cambium/tuftAtlas.ts";
import { inDaylight, needleSpraySteps } from "./cambium/needleSprays.ts";
import { packTwigAssets, twigAssetSteps, twigFormBucketOf } from "./twigAssets.ts";
import { SOUTHERN_MAGNOLIA_COLOURS, SOUTHERN_MAGNOLIA_FLOWER } from "./flowers/description.ts";
import { FLOWER_DETAILS, FLOWER_FULL_M, FLOWER_REDUCED_M, FLOWER_FLOATS, FLOWER_LAYOUT, FLOWER_SHAPES, FLOWER_VERTEX_FLOATS, FLOWER_VERTICES, type PackedFlowers, flowerMeshBank, packFlowers, shootEnd } from "./flowers/pack.ts";
import { type FlowerForm, farFlower, flowerRoom } from "./flowers/shoots.ts";
import { type TwigForm, buildTwigPrototypesLod, clampDna, speciesToCambiumDna } from "./cambium/index.ts";
import { combSpan } from "./cambium/twigs.ts";
import { cornersOfPieces, thickWood } from "./cambium/farWood.ts";
import { STROKE_LENGTHS, strokeHeights, trunkStray, trunkStrokeLight } from "./strokeLight.ts";
import { bareShoots, fewShoots, sparseShoots } from "./cambium/sparse.ts";
import { type SeasonalGrowthOptions } from "./seasonal/types.ts";
import { speciesSggxParams } from "./sggx.ts";
import { PALM_ATLAS, PALM_PICTURES } from "./palmAtlas.ts";
import { grownSizeOf } from "./sizes.ts";
import { pruneStored } from "./store.ts";
import { type GrowArgs, type GrownVariant, type Job, type VariantWood, type LaidPicture, type PalmMips, MadeOnce, drawnPalmMipsOf, buffersOf, growByModel, keepMade, palmBands, runJob, starRowsOf, withOwnBuffers } from "./work.ts";
import { WorkerGone, canUseWorkers, defaultWorkers, inWorker, letWorkersGo, makeWorkersAhead, newGather } from "./workers.ts";
import { palmPieces } from "./palmGeometry.ts";
import { PALM_CELL, type Pruning, palmGirth } from "./palm.ts";
import { LEAF_KIND_ROWS, type TreeSpecies } from "./species.ts";
import { OPEN_STAND, type Stand, levelStand, slopeOf, standingOf, standsOf, withoutSlope } from "./stand.ts";
import { CAMBIUM_GROWTH_RECIPE, type GrownTree, type TreeGrowthModel, type TreeSize } from "./tree.ts";
import { DEFAULT_VARIANT_OPTIONS, type Placement, type Plan, TREE_STRIDE, type TreeInstance, type TreeShape, type Variant, type VariantOptions, believableCrowns, fitToVariant, hash01, linearRgb, packTrees, planShapes, planVariants, seedOfPlace, sizeOf, standOver, variantOfShape, variantsBySpecies } from "./variants.ts";
import { RAILE_BH, RAILE_FOOT, ROOT_SEG_FLOATS, ROOT_SEG_SKIRT_MIN, ROOT_SEG_SKIRT_RADII, STUMP_FLUTE_MIN_INSET, STUMP_FLUTE_SPAN_INSET, type TreeRoot, buildRootTemplateGeometry, evalStumpFlutedRadius, unpackRootSegments } from "./roots.ts";
import {
  type TreeFoot,
  cambiumFootOf,
  cloneFoot,
  evalStemCenter,
  evalStemRadiusAndGrad,
  footOf,
  footVec4Count,
  packFootInto,
  unpackFeet,
} from "./foot.ts";
import { BONE_RIG_VEC4_STRIDE, DEFAULT_MAX_TREE_BONES, type TreeBoneRig, type VariantLookup, bindPiecesToBoneRig, boneRigLookups, buildTreeBoneRig, packVariantBoneRig } from "./skeletonRig.ts";
import { GRAIN_BEARINGS, GRAIN_FULL, GRAIN_TILTS } from "./joinedForks.ts";
import { IMPOSTOR_COLLAR, IMPOSTOR_GUTTER, type ImpostorOptions, impostorBounds, impostorLayout } from "./impostor.ts";
import { HIZ_BASE_H, HIZ_BASE_W, HIZ_MAX_UINT, type OcclusionMode, OCCLUSION_MODES, hizLayout } from "./hiz.ts";
import { VIS_DEPTH_MAX, VIS_ID_BITS, VIS_ID_MAX, VIS_MICRO_MAX, VIS_PATCH_SIZE, VIS_TILE_SIZE } from "./visibility.ts";
import {
  MAX_WIND_FORCES,
  type WindForce,
  boneSwingBasisGpu,
  buildEvalBoneContactForcesGpu,
  buildEvalLocalForcesGpu,
  composeRotVecGpu,
  computeVariantWindRig,
  createPromotedSlotAllocator,
  evalAeroPressureGpu,
  evalGustDriveGpu,
  evalGustEnvelopeGpu,
  evalGustPhaseRateCpu,
  evalWindHeightProfileGpu,
  evalWorldGustPhaseGpu,
  makeRotVec3Gpu,
  packWindForces,
  rotateTreeArmDispGpu,
  rotateVec3DispGpu,
} from "./wind.ts";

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
/** The thinnest limb a tree past `detail.farPx` keeps, its radius as a share of the tree's height (`TreesOptions.midBark`): about a dot across at 80 dots tall. */
const FAR_WOOD = 0.006;
const LISTS = TIERS + WOOD_DEPTHS;
const FOOT_CLOSE_LIST = LISTS;
const FOOT_FAR_LIST = LISTS + 1;
/** The trees at middle distance near enough for their thinnest wood to show (geometry.ts `LEAN_THIN`): it is drawn from this list, the rest of their wood from the tier's own. */
const MID_THIN_LIST = LISTS + 2;
/** How many lists the wood is drawn from. */
const WOOD_LISTS = LISTS + 3;
const CLOSE_LIST = WOOD_LISTS;
const CLOSE_DISTANCE = 15;
// An individual needle becomes subpixel well before a broad leaf. At this distance
// the ordinary shoot already carries its silhouette, including during the handover.
const NEEDLE_CLOSE_DISTANCE = 8;
const ENGINE_MAX_BONES = 64;
/**
 * By default wood thinner than the first (px across) is shrunk to nothing, and drawn whole from the second: a twig thinner
 * than half a pixel shows only as a line blinking in and out between pixels as the eye moves. A band of the
 * near wood whose thickest is under the first where its tree comes nearest the eye is not drawn at all.
 */
const KEEP_THIN = [0.25, 0.6] as const;
/**
 * The middle tier's thinnest wood is built stout enough for the first of `KEEP_THIN` far off (`supportRadius` in `woodPieces`), many times
 * its own width on a tall tree. It is drawn as wide as it is, but no thinner than this (px): a birch's hanging shoots were ropes.
 */
const MID_RIBBON_PX = 0.4;
// The bare near tier can still cover part of a pixel with a fine ribbon.
// Use the same lower bound for whole-band rejection and per-vertex fading.
const BARE_RIBBON_FADE = [0.05, 0.14] as const;
/**
 * The wood of a spray, the twigs its leaves sit on, is 0.2 to 0.9 of a pixel across even from four metres. At its
 * own width it lands on a pixel here and there: dots, and leaves that hang in the air. So where the colour pass can
 * resolve a share of a pixel, wood under `TWIG_WOOD_PX` across is drawn that wide and covers its share of it, never
 * less than `TWIG_WOOD_COVER`; under `TWIG_WOOD_FADE` of a pixel it fades out. (Chosen blind over the wood at its
 * own width, over a least cover of 0.3, and over a darker bark.)
 */
const TWIG_WOOD_PX = 1;
const TWIG_WOOD_COVER = 0.6;
const TWIG_WOOD_FADE = [0.03, 0.08] as const;
/** How much of the light on a branch its bark's hollows leave (the mean over its grain): on a shoot's twigs, whose grain is not drawn. */
const TWIG_BARK_SHADE = 0.86;
/** How much lighter wood is written into a far tree's card than it is, less twice its leaves' gloss (0.1 to 0.23): so it comes out nearest to the near wood, trunks and limbs. */
const CARD_WOOD = 1.4;
/** What a card's trunk has its bark's shade (`barkShade`) written down as a share of: a little over the most there is. */
const TRUNK_SHADE_FULL = 1.1;
/** What the drawn furrows of the realistic look's plain bark come to all round a stem (0.85 to 1.05 of its colour). */
const FURROWS_MEAN = 0.94;
/**
 * The width (pixels) under which a spray's twigs begin to drop out, whole, as they shrink with distance: at half of it
 * half of them are drawn. A twig a tenth of a pixel across darkens what it crosses by a tenth, and drawn a pixel wide
 * at `TWIG_WOOD_COVER` it darkens it six times that; drawn fainter it turns to a dot screen. So fewer are drawn. 0.6
 * would keep the crown's darkness true and was judged worst blind on 15 of 16 oak and beech views (bare rods); 0.2
 * was never worst, and best from a whole tree's distance and from 4 m, where none left grey screens (2026-12-23).
 */
const TWIG_WOOD_THIN = 0.2;
/**
 * The same for a hanging strand (a weeping birch's, a willow's, a eucalyptus's), which lies along hundreds of its
 * like and closes into a screen where a broadleaf's twigs do not. On the birch 0.6 was best blind on 5 of 8 votes
 * against 0.2, none and the old wood, and never worst; against 0.2 alone, bare and close, on 6 of 8 (2026-12-23).
 * The willows and the eucalyptus were not judged.
 */
const TWIG_STRAND_THIN = 0.6;
/** The least of the sky a stand leaves anywhere (engine.ts `standOn`). */
const STAND_SKY = 0.22;
/** Rows (vec4) a tree has in the shaders' list of trees. */
const TREE_ROWS = 6;
/** Rows (vec4) a species has in the shaders' list of species (`0..11` core + `12..14` Cambium twig metadata, `15` its barks some way off, `16` its needles). */
const SPECIES_ROWS = 17;
/** A near tree's big cards: how far they turn to the eye at least (as `faceEye`), and from how many of their half widths off they start to give way to the small sprays over them, gone by the second. */
const BIG_CARD_FACE_EYE = 0.45;
const BIG_CARD_FULL = 8;
const BIG_CARD_GONE = 4.2;
/** How far a pine's cards are turned about their shoots to the eye: its tufts are brushes, alike all round. */
const PINE_FACE_EYE = 0.85;
/**
 * How far before its middle a stylized dab is drawn, in its half widths. It is a flat picture of a ball of leaves:
 * drawn at the ball's middle, every twig in the near half of the ball showed over its leaves, and a big gum's crown
 * was crossed by bare dark wires. (At 1 it hides little more, and starts to cover its neighbours' limbs.)
 */
const DAB_FRONT = 0.7;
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
// A staggered reveal along each spray, with some overlap between neighbouring leaves.
const SPRAY_REVEAL = 0.28;
const LEAF_REVEAL = 0.12;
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
const PINE_RIM = 1.5;
/** How dark a pine's needles are at the foot of their clump, beside its top's (`cardPieces`' height in the clump). */
const PINE_CLUMP_LOW = 0.46;
/** How much of its leaf area a pine's crown shades with, for its needles' clumping into shoots and cushions. */
const PINE_CLUMPING = 0.55;
/** ... and how much lighter, and yellower, its top. */
const PINE_CLUMP_TOP = 1.18;
/** How much of that a cushion picture's big card takes, its own light and shade being in the picture. */
const CUSHION_CLUMP_SHADE = 0.24;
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
const CUSHION_TUFTS = 0.9;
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
const CUSHION_TUFTS_FAR = [38, 62] as const;
/** A cushioned pine's wood thinner than the first (radius, m) is not drawn, and is whole from the second. */
const CUSHION_TWIG = [0.004, 0.008] as const;
/** The most lobes a crown is lit as (styles.ts LOOK_LOBES keeps under it). */
const MAX_LOBES = 32;

/**
 * How distant trees are drawn past `farPx` / `impostorPx`:
 * - `dabs`: gathered far dabs + trunk stroke (classic 3-tier pipeline);
 * - `impostor`: GPU-baked hemi-octahedral G-buffer impostors in a single indirect draw;
 * - `hybrid`: 4-tier transition (`near` -> `mid` -> `far` dabs -> `impostor` below `impostorPx`);
 * - `splat`: compute-driven `atomicMax` software visibility buffer resolved with hardware depth;
 * - `voxels`: near Cambium 3D twigs (`0..R m`) handing off seamlessly to external `webgpu-clusters`
 *   4x4x4 SGGX Nanite voxel assemblies (`R..horizon`) driven by live zero-readback GPU `SO(3)` bones;
 * - `leaves`: visibility-buffer compute far leaves (64-bit `atomic-vec2u-min-max` with automatic
 *   32-bit 2-pass fallback), zero-CPU GPU tree-prep, and multi-look deferred resolve.
 */
export type FarMode = "dabs" | "impostor" | "hybrid" | "splat" | "voxels" | "leaves";
export const FAR_MODES: readonly FarMode[] = ["dabs", "impostor", "hybrid", "splat", "voxels", "leaves"];
export { DEFAULT_FAR_LEAVES, FAR_LEAVES_MODES, type FarLeavesDetail, type FarLeavesGradeFn, type FarLeavesMode, type FarLeavesStats };

/** Hierarchical `SO(3)` wind bones exported per tree into `webgpu-clusters` (`0`: trunk, `1..3`: lower/mid/upper crown). */
export const CLUSTER_BONES_PER_TREE = 4;

/** Zero-readback GPU bone-transform buffer handoff for `webgpu-clusters` voxel tree assemblies. */
export interface ClusterWindBridge {
  readonly buffer: GPUBuffer;
  readonly boneCount: number;
  readonly bonesPerTree: number;
  readonly handoffStart: number;
  readonly handoffEnd: number;
}

/** How tree wind animation is evaluated per frame (`off`, `sway`, `skeleton`). */
export type TreeWindMode = "off" | "sway" | "skeleton";
export const WIND_MODES: readonly TreeWindMode[] = ["off", "sway", "skeleton"];
export type TwigTrim = "off" | "view" | "all";
export const TWIG_TRIMS: readonly TwigTrim[] = ["off", "view", "all"];

/** At what size in the picture each tier takes over, and how far trees are drawn at all. Read each frame. */
export interface TreeDetail {
  /** A tree taller than this in the picture (pixels) is drawn near. */
  nearPx: number;
  /** One shorter than this, far. */
  farPx: number;
  /** In `hybrid` mode, one shorter than this switches to an octahedral impostor (clamped <= 0.8 * farPx). */
  impostorPx: number;
  /** How wide the hand-over is, as a share either side of each size. */
  band: number;
  /** No tree is drawn beyond this (m). */
  range: number;
  /** Distant rendering technique (`dabs`, `impostor`, `hybrid`, `splat`). */
  farMode: FarMode;
  /** GPU Hi-Z occlusion culling mode (`off`, `canopy`, `depth`). */
  occlusion: OcclusionMode;
  /** Break periodic vertical bark tile seams on realistic near trunks (`true` by default). */
  stochasticBark: boolean;
  /** Wind evaluation quality tier (`off`: static, `sway`: ambient spring, `skeleton`: promoted close trees + ambient). */
  windMode: TreeWindMode;
  /** Distance (m) within which near trees use dense 128-sided contoured feet (`0` forces sparse feet everywhere). */
  footDetailDist: number;
  /**
   * How far a Cambium tree's detailed twigs reach, 0.05 to 1, as a share of what is usual (1: they give way to plain
   * ones at 58 to 84 m). For a wood with many trees in reach: past 12 m, the closest being left alone, twigs are drawn
   * as if they stood that much farther off. A tree without leaves and the sun's picture keep their own.
   */
  twigReach: number;
  /**
   * Which passes leave out, one by one, the twigs of a Cambium tree that stand outside the picture (`view`: the main
   * one). `all` adds the passes for mirrors and shadows: only for a host that draws each of them with the very camera
   * it gave `update()`. One that gives a cone round its shadow's box would lose the twigs in the box's corners. `off`
   * leaves out whole trees alone.
   */
  twigTrim: TwigTrim;
  /** Optional compute far-leaf tuning parameters used when `farMode === "leaves"`. */
  farLeaves?: Partial<FarLeavesDetail>;
}

export const DEFAULT_DETAIL: TreeDetail = {
  nearPx: 260,
  farPx: 70,
  impostorPx: 32,
  band: 0.2,
  range: 3000,
  farMode: "hybrid",
  occlusion: "canopy",
  stochasticBark: true,
  windMode: "skeleton",
  footDetailDist: 35,
  twigReach: 1,
  twigTrim: "view",
};

/** Validate a `TreeDetail` object; returns an array of error strings (empty if valid). */
export function checkDetail(d: TreeDetail): string[] {
  const out: string[] = [];
  if (!Number.isFinite(d.nearPx) || d.nearPx <= 0) out.push("nearPx must be > 0");
  if (!Number.isFinite(d.farPx) || d.farPx <= 0) out.push("farPx must be > 0");
  if (!Number.isFinite(d.impostorPx) || d.impostorPx <= 0) out.push("impostorPx must be > 0");
  if (!Number.isFinite(d.band) || d.band < 0 || d.band > 1) out.push("band must be in 0..1");
  if (!Number.isFinite(d.range) || d.range <= 0) out.push("range must be > 0");
  if (!FAR_MODES.includes(d.farMode)) out.push(`farMode must be one of ${FAR_MODES.join(", ")}`);
  if (!OCCLUSION_MODES.includes(d.occlusion)) out.push(`occlusion must be one of ${OCCLUSION_MODES.join(", ")}`);
  if (typeof d.stochasticBark !== "boolean") out.push("stochasticBark must be true or false");
  if (!WIND_MODES.includes(d.windMode)) out.push(`windMode must be one of ${WIND_MODES.join(", ")}`);
  if (!Number.isFinite(d.footDetailDist) || d.footDetailDist < 0) out.push("footDetailDist must be >= 0");
  if (!Number.isFinite(d.twigReach) || d.twigReach < 0.05 || d.twigReach > 1) out.push("twigReach must be in 0.05..1");
  if (!TWIG_TRIMS.includes(d.twigTrim)) out.push(`twigTrim must be one of ${TWIG_TRIMS.join(", ")}`);
  out.push(...checkFarLeavesDetail(d.farLeaves));
  return out;
}

/** See `TreesOptions.world`. Either may be left out. */
export interface TreeWorld {
  /** How much of the sun reaches a place on the ground below, 0..1 (a cloud's shadow), for the leaves above it. */
  sun?(xz: Vec2): Float;
  /** Optional 3D world-space sun visibility `0..1` (for ridge/gorge/neighbour elevation shadows on trunks & crowns). */
  sun3d?(at: Vec3): Float;
  /** Optional per-fragment direct-sun shadow factor (`0..1`) evaluated on near-tier wood/bark (`woodMaterial`, `t === 0`) only, keeping leaf cards free of cascade self-shadowing. */
  woodSun?(at: Vec3, normal: Vec3): Float;
  /**
   * The air between a tree and the eye: given its colour and where it is, the colour that reaches the eye. A host
   * with haze of its own (the scene's fog is applied without this, and not with it). Called in a vertex shader.
   * Air dims a colour and adds its own: on a Cambium tree's twigs a share above 1 of the colour is taken as 1.
   */
  air?(colour: Vec3, at: Vec3): Vec3;
  /**
   * Optional world-space ground height (m) at `xz`. When given, near-tier root flares and
   * radiating surface roots conform smoothly to sloped terrain rather than flat `y = T.r0.y`,
   * keeping root-collar darkening and collar moss anchored to the actual soil surface.
   */
  ground?(xz: Vec2): Float;
  /** Optional topographic/canopy wind exposure multiplier (`0..1`, default `1`) evaluated at `(x, z)`. */
  windShelter?(xz: Vec2): Float;
  /**
   * Optional post-shade colour-grading hook for `farMode: "leaves"`, evaluated per winning leaf pixel
   * before `air`. Zero overhead when omitted; can also be installed or cleared later via
   * `Trees.setFarLeavesGrade(...)`.
   */
  gradeFarLeaves?: FarLeavesGradeFn;
}

/**
 * The light, the air and the season, for the host to set, as the grass library takes them: `sun` points at the sun;
 * a leaf is lit `sunTint` where the sun reaches it and `shadeTint` where only the sky does; `wind` is its heading
 * (x, y: unit, in the ground's x and z) and its speed in metres a second (z); `day` is the day of the year (1 on
 * the 1st of January, to 365 or 366; fractions allowed), from which a flowering species' bloom is worked out
 * (`ScanLook.flowering`), or null for none known (the style's `bloom`). A host south of the equator passes the
 * day half a year on (day + 182.5), the seasons being the other way round there.
 *
 * `leafDay` is the day the leaves keep to (their colour, autumn turn, and how many a deciduous crown holds),
 * when it is not `day`: left out, they follow `day`; `null`, they are held in full summer leaf whatever the
 * day, while flowering still follows `day`; a number, they keep to that day. For a host whose colliders or
 * baked shade assume full crowns, or that shows the season's flowers but not bare winter trees.
 */
export interface TreeEnvironment {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  shadeTint: THREE.Vector3;
  wind: THREE.Vector3;
  day: number | null;
  leafDay?: number | null;
  wetness?: number;
  snow?: number;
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
  /** Built-in grower for shared variants. Defaults to classic. An explicit grow callback takes precedence. */
  growthModel?: TreeGrowthModel;
  /**
   * Real look only. "shared" dresses every grower's clumps with the same species scans, cards and
   * close shoots. "native" (default) keeps grower-specific grafts, scan recipes and Cambium twigs.
   * "instanced" keeps shared cards for coverage and draws close 3D twigs with directional light
   * from the same skeleton and canopy density. It supersedes the optional baked pine and shoot passes.
   */
  foliage?: "native" | "shared" | "instanced";
  /** Optional parameters forwarded to `growSeasonalTree` when `growthModel === "seasonal"`. */
  seasonal?: SeasonalGrowthOptions;
  /** Optional parameters forwarded to `growCambiumTree` when `growthModel === "cambium"`. */
  cambium?: CambiumGrowthOptions;
  /** The look (`stylized` unless given). `style` starts as the look's (`LOOK_STYLES`). */
  look?: TreeLook;
  /** Optional initial far-tree rendering mode (`DEFAULT_DETAIL.farMode` unless given). When `"leaves"`, `createTreesAsync` pre-packs clump far-leaf shoots in workers. */
  farMode?: FarMode;
  /**
   * The realistic look's pictures (scans.ts): bark wrapped round the wood, and leaf cards made of
   * pictures of leaves. Fetched once a page from the package's assets/ (or from `base`, a folder laid out as
   * assets/ is, for a host whose bundler moves the package's modules away from its files); until they come
   * the trees are drawn as without them. `looks` gives species (by name) pictures of their own; `barkSize`
   * the bark's texels across (1024; 512 for less memory); `leafCell` a leaf card's (512 for up to six
   * species, else 256). `false`: none, the drawn bark and sprays. The painterly look's painted marks
   * (paintedMarks.ts) come the same way, from the same place, and `false` leaves its drawn marks.
   */
  scans?: false | {
    base?: string; looks?: Readonly<Record<string, Partial<ScanLook>>>; barkSize?: number; leafCell?: number;
    /** Build foliage on shoots with local three-dimensional detail, including for custom grow callbacks. Defaults on for the built-in Seasonal grower. */
    shootFoliage?: boolean;
    /** Replace pine foliage cards within ~`blendStart` m·tan(fov/2) with baked 3D pine needle shoots and filtered mips (desktop opt-in for all 7 pine species). */
    bakedPineShoots?: boolean | BakedPineShootsOptions;
  };
  /** Optional per-tree world-space lean `[leanX, leanZ]` (`2 * N` floats) in `sin(angle)`. */
  leans?: Float32Array;
  /** Optional per-tree linear leaf tint multiplier `[r, g, b]` (`3 * N` floats). */
  tints?: Float32Array;
  /**
   * Library-generated procedural surface roots (default `true`, matching 0.2.0):
   * - `false`: omitted from near wood geometry for the whole forest.
   * - `Uint8Array | readonly boolean[]` of length `N`: per-tree switch (`0`/`false` hides procedural roots).
   * Any tree referenced in `roots` also suppresses its procedural roots automatically.
   */
  ownRoots?: boolean | Uint8Array | readonly boolean[];
  /** Host-given surface roots (object list, or `ROOT_STRIDE` packed `Float32Array`). */
  roots?: readonly TreeRoot[] | Float32Array;
  /**
   * Raile (1982, eq. 2) stump flare parameter `B` below 1.3716 m:
   *   r(h) = trunkRadius * (1 + B * (1.3716 - h) / (h + 0.3048))
   * - omitted: 0.2.0 flare and buttress ridges.
   * - `number` (e.g. `0.128`): applied to every trunked tree (shrubs / `trunkRadius` `NaN` get no stump).
   * - `Float32Array` of length `N`: per-tree `B` (`NaN` keeps 0.2.0's foot on that tree).
   */
  stump?: number | Float32Array;
  /** Optional per-tree plain-number feet (`TreeFoot` array or `packFeet` buffer). Drawn as stored rather than regenerated. */
  feet?: readonly (TreeFoot | null | undefined)[] | Float32Array;
  /** Resolution options for GPU-baked hemi-octahedral distant impostors (`grid`, `cell`). */
  impostors?: ImpostorOptions;
  /**
   * Two more steps for a Cambium tree's twigs. Between the plain ones and the last, from 22 to 36 m (`detail.twigReach`
   * brings that nearer), and in shadows: half the leaves, each 1.4 times as long and wide, and no wood. And on a tree
   * under `detail.farPx`: three in ten of the last ones' leaves, with the area of them all. For a wood, whose trees that
   * far off are most of the picture's triangles. Left out: they stay plain to 58 m, and the last ones are the last.
   */
  sparseTwigs?: boolean;
  /**
   * The pictures' bark on a Cambium tree's plainer wood as well, its colour without its relief, and past that the
   * colour the picture comes to. Left out: past `detail.nearPx` a trunk is one colour of its species' with streaks
   * drawn on it, which shows as it changes. With it `nearPx` may be taller, and fewer trees need their near wood.
   */
  midBark?: boolean;
  /**
   * The host gathers several frames into each picture (temporal anti-aliasing or upscaling): the pattern of dots by which
   * one level of detail hands over to the next is another each frame, and the frames together come to an even mix. Left
   * out: always the same pattern, which holds still where each frame is shown alone.
   */
  temporal?: boolean;
  /** Maximum skeleton wind bones retained per variant (`1..256`, default `64`). */
  maxBones?: number;
  /**
   * How the graphics card holds the trees' vertices (half.ts): `"half"` (the default), their numbers 16-bit
   * floats but a vertex's place, a dab's own and a palm's fronds (`heldHalf`), a fifth to a quarter less of the card's memory,
   * drawn as the eye sees 32-bit ones drawn; `"full"`, 32-bit floats, as 0.3.0 held them. The indices are 16-bit either way where they fit, which changes nothing drawn.
   */
  vertices?: "half" | "full";
  /**
   * Pre-cooked `.ctrees` binary asset pack (or unpacked `CookedTreesPack`). When matched on variants, growth model,
   * `look`, `ownRoots`, `maxBones`, and `scans`, `createTrees` / `createTreesAsync` skips procedural tree growth,
   * `bakeLight`, meshing, bone rigging, and FP16 conversion at a load. Any variant missing from the pack
   * falls back seamlessly to live generation.
   */
  cooked?: Uint8Array | ArrayBuffer | CookedTreesPack;
  /**
   * Which shapes the set is made of, where it is not to be worked out from its trees: a list of them (to bake a
   * grove of known shapes: each is one variant, in this order), or `"pack"`, the `cooked` pack's, every one and as
   * they were baked: none is grown again, whatever this library would grow today, and each may be drawn by
   * `setTrees`, though no tree is on the ground yet. Each tree is the shape it names (`TreeInstance.shape`), else
   * the nearest in height of its species. Left out, and a tree names a shape with a pack given: `"pack"`.
   * (Shapes baked for another look, or by options that change the meshes, are meshed again: `checkCooked` tells.)
   */
  shapes?: readonly TreeShape[] | "pack";
  /**
   * Preallocated maximum tree instance capacity so `setTrees()` can swap active stands in-place
   * without shader rebuilds, buffer reallocation, or regrowing variants. (Given, there is room kept for the feet
   * the trees moved bring too: `FOOT_ROOM` rows a tree.)
   */
  capacity?: number;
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
  /** Resolved per-tree plain-number feet below 1.4 m (`count` entries, as drawn; after `setTrees`, of the trees it set). */
  readonly feet: readonly TreeFoot[];
  /** Each tier's totals over all variants. Near physical foliage, where present, is counted separately in triangles. */
  readonly pieces: { dabs: number; wood: number; sheets: number; fronds: number; closeTriangles?: number }[];
  /**
   * Once a frame, before rendering. Pass `auxiliaryPass = true` for reflection/probe cameras so main wind & slot state are
   * untouched. `pictureHeight`: the height in pixels of the picture it is drawn into, where that is not the drawing
   * buffer's (a host that draws a smaller picture and scales it up).
   */
  update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, timeS: number, auxiliaryPass?: boolean, pictureHeight?: number): void;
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
  /** The active baked canopy shade DataTexture from the last `bakeShade`. */
  readonly shadeTexture: THREE.DataTexture;
  /**
   * Settles once the realistic look's pictures are in (true), or the painterly look's painted marks (and
   * its palms' pictures), or could not be had or are not used (false): until then the trees are drawn without them.
   */
  readonly ready: Promise<boolean>;
  /** Which tiers are drawn (for looking at one alone). */
  show: { near: boolean; mid: boolean; far: boolean; wood: boolean; leaves: boolean };
  /** Active tree count (`<= capacity`). */
  readonly count: number;
  /** Preallocated tree instance capacity (`>= count`). */
  readonly capacity: number;
  /**
   * Replace active tree placements in-place (up to `capacity`), each tree the variant it names
   * (`TreeInstance.shape`), else the closest pre-grown one of its species, and updating `variantAttr` slice offsets
   * so `visibleAttr` never overflows. A tree is turned, leant, mirrored and tinted as `createTrees` has it, and stands
   * on its own `foot` or `stump` (packed trees: `opts.feet`, `opts.stump`) as there. Its neighbours are not worked
   * out: it is lit as standing alone, but for the `stand` it is given.
   */
  setTrees(
    trees: Float32Array | readonly TreeInstance[],
    opts?: { leans?: Float32Array; tints?: Float32Array; feet?: TreesOptions["feet"]; stump?: TreesOptions["stump"] },
  ): void;
  /** Each variant's key (`plan.variants`, in order): what a tree names its shape by (`TreeInstance.shape`). */
  readonly shapeKeys: readonly string[];
  /** Provide an external scene `DepthTexture` for Hi-Z occlusion culling when `detail.occlusion === "depth"`. */
  setDepthTexture(depthTexture: THREE.Texture | null): void;
  /** Force crisp `0.5` alpha cutoff when rendering into depth-only shadow cascades; optionally override LOD origin (e.g. player camera), or allow full-arena sun-facing impostor shadow casters. */
  setShadowPass(active: boolean, lodOrigin?: THREE.Vector3 | null, allowImpostors?: boolean): void;
  /**
   * Draw only these trees (by number, as in `trees`), and keep the rest as they are, undrawn: they cast no
   * shade, hide nothing and are not promoted for the wind. `null`: all of them (as made). For one set of trees
   * made once for a whole course (`courseTrees`), shown a hole at a time: a new hole is then a list of numbers,
   * and nothing is grown, baked or put together again. A host's roots (`roots`, `setRoots`) of a tree left out
   * are not drawn either, so a course's roots may be given all at once.
   */
  showTrees(which: Iterable<number> | null): void;
  /** Replace or clear host-supplied surface roots without regrowing tree variants. */
  setRoots(roots: readonly TreeRoot[] | Float32Array | null): void;
  /** Inject up to `MAX_WIND_FORCES` external wind impulses / wakes / vortices. */
  setForces(forces: readonly WindForce[]): void;
  /** Current accumulated world gust-advection phase (radians). */
  readonly windPhase: number;
  /** Configure the `[startM, endM]` distance handoff band used when `detail.farMode === "voxels"`. */
  setVoxelHandoff(startM: number, endM: number): void;
  /**
   * Advance live GPU tree wind springs (at most once per `timeS`) and populate a zero-readback
   * `BoneTransform[]` storage buffer (`4` hierarchical `SO(3)` bones/tree) for `webgpu-clusters`.
   */
  syncClusterWind(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    timeS: number,
  ): ClusterWindBridge | null;
  /** Current frame statistics for opt-in `bakedPineShoots` (`null` when disabled). */
  bakedPineStats(): BakedPineShootsStats | null;
  /** Current frame statistics for opt-in `farMode: "leaves"` (`null` when never activated). */
  farLeavesStats(): Promise<FarLeavesStats | null>;
  /**
   * Install, replace, or clear an optional post-shade colour-grading hook for `farMode: "leaves"`
   * (evaluated per winning leaf pixel before `world.air`, with zero overhead when `null`).
   */
  setFarLeavesGrade(grade: FarLeavesGradeFn | null): void;
  dispose(): void;
}

/**
 * An atlas of marks as a texture, with its mips made so a far crown keeps as much of its leaves as a near one
 * (mips.ts): worked out once a page, then shared.
 */
const atlasMips: Partial<Record<"painterly" | "sculpted" | "sheets" | "leaves" | "dabs", Pixels[]>> = {};
function markAtlas(which: "painterly" | "sculpted" | "sheets" | "leaves" | "dabs", cell = MARK_CELL, from?: Pixels | (() => Pixels), fill = 0): THREE.DataTexture {
  // (`from` worked out only where its mips are not had yet: the dabs' are drawn once a page, not for every set.)
  const levels = (atlasMips[which] ??= coverageMips(
    (typeof from === "function" ? from() : from) ??
      (which === "painterly"
        ? painterlyAtlasPixels()
        : which === "sculpted"
          ? sculptedAtlasPixels()
          : which === "sheets"
            ? sheetAtlasPixels()
            : getLeafAtlasPixels()),
    cell,
    ALPHA_CUT,
    fill,
  ));
  return atlasTexture(levels, which === "sheets" ? 4 : 1);
}
let cachedLeafAtlasPixels: Pixels | null = null;
function getLeafAtlasPixels(): Pixels {
  return (cachedLeafAtlasPixels ??= leafAtlasPixels());
}
const drawnCardsCache = new Map<string, Pixels[]>();

/**
 * The painterly look's painted marks' mips (paintedMarks.ts), once they came: worked out once a page for each
 * place they came from (keyed by the atlases `loadPaintedMarks` gave, which it keeps by their URLs).
 */
const paintedMips = new WeakMap<{ painterly: Pixels; sheets: Pixels }, { painterly: Pixels[]; sheets: Pixels[] }>();

/**
 * The palms' atlas drawn by arithmetic (palmAtlas.ts `drawnPalmAtlas`), with its mips: it takes nothing, so it is
 * drawn once a page. Drawn for every set of trees, it was most of the time a hole's trees took to make.
 */
let drawnPalms: PalmMips | null = null;
function drawnPalmMips(): PalmMips {
  return (drawnPalms ??= drawnPalmMipsOf());
}

/**
 * The palms' pictures laid in their atlas (`layPicture`), with its mips: once a page for each kind of look and
 * each place the pictures come from, so a later set of trees shows them from its first frame. `done` once laid.
 * Laid in a worker where there is one (work.ts), fetching the pictures itself, so the page draws on meanwhile;
 * else on the page, a picture at a turn. `keep`: kept between visits (store.ts), and taken from there; kept if any
 * who asks for them wants them kept, whoever asked first (`MadeOnce`). `dealt`: once their jobs are with the
 * workers (or laid, or taken from what was kept). `workers`: how many its first asker would have at work (none: laid
 * on the page).
 */
interface LaidPalms {
  made: MadeOnce<PalmMips>;
  dealt: Promise<void>;
}
const laidPalms = new Map<string, LaidPalms>();
function laidPalmMips(kind: "real" | "painted", source: ScanSource, keep = false, workers = defaultWorkers()): LaidPalms {
  const pics = PALM_PICTURES[kind];
  const key = `${kind}|${source.picture("leaves", pics[0].set, "albedo")}`;
  let entry = laidPalms.get(key);
  if (entry) {
    entry.made.want(keep);
    return entry;
  }
  let dealt!: () => void;
  const dealing = new Promise<void>((r) => (dealt = r));
  const pictures: LaidPicture[] = pics.map((pic) => {
    const set = leafSet(pic.set);
    if (!set) throw new Error(`no leaf set ${pic.set}`);
    return { set, url: source.picture("leaves", set.id, "albedo"), ...(pic.fan !== undefined ? { fan: pic.fan } : {}), ...(pic.mirror ? { mirror: true } : {}) };
  });
  const made = new MadeOnce<PalmMips>(
    keep,
    async (keepNow) => {
      try {
        let mips: PalmMips | null = null;
        if (workers > 0 && canUseWorkers()) {
          // (In workers: what was kept, if asked to keep (looked for at once); else the pictures laid in bands side
          // by side, ahead of any growing, and put together in one.)
          try {
            // (Asked for with as many workers as the laying wants: asking for one would let go of the others made
            // ahead, to be made again a moment later.)
            if (keepNow()) mips = await inWorker<PalmMips | null>({ kind: "kept", of: { kind: "laidPalms", pictures, keep: false }, keep: false }, workers, { now: true });
            if (mips) dealt();
            else {
              // (The far fans' starburst worked out in rows beside the bands, and all of them handed, worker to
              // worker, to the one putting the atlas together: made while the page is held too.)
              const key = newGather();
              const pieces: Job[] = [...palmBands(pictures).map((b): Job => ({ kind: "palmBand", ...b, keep: false })), ...starRowsOf().map((r): Job => ({ kind: "starRows", ...r, keep: false }))];
              let posted = 0;
              const atlas = inWorker<PalmMips>({ kind: "palmAtlas", pictures, pieces: [], keep: keepNow() }, workers, { first: true, gather: { key, count: pieces.length } });
              const done = pieces.map((job) => inWorker<null>(job, workers, { first: true, piece: key, posted: () => ++posted === pieces.length && dealt() }));
              [mips] = await Promise.all([atlas, Promise.all(done)]);
            }
          } catch (err) {
            if (!(err instanceof WorkerGone)) throw err;
          }
        }
        dealt();
        mips ??= (await runJob({ kind: "laidPalms", pictures, keep: keepNow() }, { albedoOf: (pic) => loadLeaves(pic.set.id, source).then((s) => s.albedo), between: yieldToPage })) as PalmMips;
        return mips;
      } finally {
        dealt();
      }
    },
    // (Wanted kept only once they were being laid without: kept from here.)
    (mips) => keepMade({ kind: "laidPalms", pictures, keep: true }, mips),
  );
  // (Not kept if they could not be had: the next set of trees asks again.)
  made.promise.catch(() => {
    if (laidPalms.get(key) === entry) laidPalms.delete(key);
  });
  laidPalms.set(key, (entry = { made, dealt: dealing }));
  return entry;
}

/** The page's turn: whatever it has waiting (a frame, an input) before the trees go on. */
/** How long `createTreesAsync` puts its trees together before giving the page its turn (ms): a frame's worth. */
const STEP_MS = 12;

function yieldToPage(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/**
 * Let go of what the trees keep from one set of trees to the next for as long as the page lives: the drawn and
 * laid palm atlases, the marks' mips, the pictures fetched. A set of trees made after this makes them again.
 * For a host that is done with trees altogether (a course left for a menu); sets of trees alive keep their own.
 */
export function clearTreeCaches(): void {
  drawnPalms = null;
  cachedLeafAtlasPixels = null;
  drawnCardsCache.clear();
  letWorkersGo();
  laidPalms.clear();
  for (const k of Object.keys(atlasMips) as (keyof typeof atlasMips)[]) delete atlasMips[k];
  clearScanCache();
  clearPaintedMarksCache();
}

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

/**
 * A texture whose texels the page lets go of once the graphics card has them (three's `onUpdate`, after its upload),
 * or once it is disposed unuploaded: its image and mips left with their sizes and no data, which is all three reads
 * of them after. Only the texture's own hold is let go: an array a cache shares with it (an atlas's mips) stays the
 * cache's. Uploaded once: nothing of the trees asks for it again, and a lost device reloads the page.
 */
export function freedOnceUploaded<T extends THREE.Texture>(tex: T): T {
  const letGo = () => {
    const img = tex.image as { width: number; height: number; depth?: number } | null;
    if (img) tex.image = { width: img.width, height: img.height, depth: img.depth ?? 1, data: null };
    if (tex.mipmaps?.length) tex.mipmaps = tex.mipmaps.map((m) => ({ width: (m as { width: number }).width, height: (m as { height: number }).height, data: null })) as unknown as typeof tex.mipmaps;
    tex.removeEventListener("dispose", letGo);
  };
  tex.onUpdate = () => {
    tex.onUpdate = null;
    letGo();
  };
  tex.addEventListener("dispose", letGo);
  return tex;
}

/**
 * Lets go of the page's copy of a mesh's vertices as the graphics card takes them (after its draws, three's
 * `onAfterRender`): each attribute the renderer holds a buffer of, and the index, left with an empty array of the
 * same kind, all three reads of them after (a pipeline's vertex format, the draw's index format); their counts
 * stay. Three makes a buffer only of the attributes a shader reads, so one no shader has read yet keeps its numbers
 * until one does. A mesh drawing the same attributes (the impostors' bake) draws them from the card's copy. A set
 * of trees is drawn by one renderer; with no `WebGPURenderer` drawing it, nothing is let go.
 */
function freedOnceDrawn(mesh: THREE.Mesh): THREE.Mesh {
  const before = mesh.onAfterRender;
  mesh.onAfterRender = function (this: THREE.Mesh, ...args: Parameters<THREE.Object3D["onAfterRender"]>) {
    before.apply(this, args);
    const backend = (args[0] as unknown as { backend?: { has?(o: object): boolean } }).backend;
    if (!backend?.has) {
      mesh.onAfterRender = before;
      return;
    }
    const g = mesh.geometry;
    let left = 0;
    for (const a of [...Object.values(g.attributes), ...(g.index ? [g.index] : [])]) {
      if ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
      const b = a as THREE.BufferAttribute;
      if (b.array.length === 0) continue;
      if (backend.has(b)) b.array = new (b.array.constructor as new (n: number) => typeof b.array)(0);
      else left++;
    }
    if (left === 0) mesh.onAfterRender = before;
  };
  return mesh;
}

/** A disposed material's nodes let go of (`Trees.dispose`): what is left of it reaches nothing of the trees. */
function letGoOfNodes(m: THREE.Material): void {
  const slots = m as unknown as Record<string, unknown>;
  for (const k of Object.keys(slots)) if ((slots[k] as { isNode?: boolean } | null)?.isNode) slots[k] = null;
}

/** The page's copy of a set of pieces let go once its meshes are made (`attributesOf`): its ranges stay, for the bake's draws. */
/** A set of pieces' vertex buffers and indices as its meshes draw them. */
interface Drawn {
  attributes: [string, THREE.BufferAttribute][];
  index: THREE.BufferAttribute;
}

/**
 * Variants' pieces (the workers' wood) laid together for drawing, as `joinPieces` lays them and the meshes then make
 * their buffers of them (16-bit where `half` and `heldHalf`, the bones bound, `bindPiecesToBoneRig`), the same numbers,
 * without an array of them all in 32 bits in between: each buffer made straight from the variants' own, each variant
 * bound alone (each vertex is bound by its own variant), into one array kept for the largest. Each variant's pieces
 * let go of once laid. The pieces handed back keep their runs (`ranges`) and nothing else; `drawn`, their buffers.
 */
function joinedForDrawing(parts: Pieces[], rigs: readonly TreeBoneRig[], lookups: VariantLookup[], half: boolean): { pieces: Pieces; drawn: Drawn } {
  const ranges: Pieces["ranges"] = [];
  let indexAt = 0;
  let vertexAt = 0;
  for (const p of parts) {
    for (const r of p.ranges) ranges.push({ ...r, firstIndex: r.firstIndex + indexAt, baseVertex: r.baseVertex + vertexAt });
    indexAt += p.index.length;
    vertexAt += p.attributes.position.array.length / p.attributes.position.size;
  }
  const attributes: [string, THREE.BufferAttribute][] = [];
  const first = parts[0]?.attributes ?? {};
  for (const [name, a] of Object.entries(first)) {
    const arrays = parts.map((p) => p.attributes[name].array);
    if (half && heldHalf(name)) attributes.push([name, halfAttributeJoined(arrays, a.size)]);
    else {
      const array = new Float32Array(arrays.reduce((n, x) => n + x.length, 0));
      let at = 0;
      for (const x of arrays) {
        array.set(x, at);
        at += x.length;
      }
      attributes.push([name, new THREE.BufferAttribute(array, a.size)]);
    }
  }
  // (Bound as `withBoneAttr` binds a set that has pieces: each variant into one array kept for the largest, its numbers
  // then laid in their place.)
  if (indexAt > 0) {
    const halfBones = half && heldHalf("aBone");
    if (!first.position || !first.aLimb) attributes.push(["aBone", halfBones ? halfAttribute(new Float32Array(0), 2) : new THREE.BufferAttribute(new Float32Array(0), 2)]);
    else {
      const nodes = parts.every((p) => p.vertexNodes);
      let most = 0;
      for (const p of parts) most = Math.max(most, p.attributes.position.array.length / 3);
      const scratch = new Float32Array(most * 2);
      const laid = halfBones ? halfLaid(vertexAt, 2) : null;
      const full = halfBones ? null : new Float32Array(vertexAt * 2);
      let at = 0;
      for (const p of parts) {
        const b = bindPiecesToBoneRig(p.attributes, rigs, "wood", nodes ? p.vertexNodes : undefined, { lookups, out: scratch });
        if (laid) laid.put(b);
        else full!.set(b, at);
        at += b.length;
      }
      attributes.push(["aBone", laid ? laid.attribute() : new THREE.BufferAttribute(full!, 2)]);
    }
  }
  const index = indexAttributeJoined(parts.map((p) => p.index));
  for (const p of parts) letGoOfPieces(p);
  return { pieces: { attributes: {}, index: new Uint32Array(0), ranges }, drawn: { attributes, index } };
}

function letGoOfPieces(set: Pieces): void {
  for (const a of Object.values(set.attributes)) {
    a.array = new Float32Array(0);
    a.halfBits = undefined;
  }
  set.index = new Uint32Array(0);
  delete set.vertexNodes;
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
  return freedOnceUploaded(tex);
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

const finiteDay = (day: number | null | undefined): number | null => (day !== null && day !== undefined && Number.isFinite(day) ? day : null);

/** The day a set of trees' leaves keep to: `leafDay` where the host gives one (null: summer leaf), else `day`. */
export function leafDayOf(environment: Pick<TreeEnvironment, "day" | "leafDay">): number | null {
  return environment.leafDay === undefined ? finiteDay(environment.day) : finiteDay(environment.leafDay);
}

const TWIG_LEAF_TEX_SIZE = 256;
const PROC_TWIG_LEAF_TEX_SIZE = 32;
const TWIG_FORM_BUCKET_COUNT = 4;
/** How a Cambium twig is drawn: 0 near, 1 plain, 2 the last, with a quarter of the leaves; with `TreesOptions.sparseTwigs`, 3 between those two, and 4 plainer than the last. */
type TwigLod = 0 | 1 | 2 | 3 | 4;
const TWIG_LODS = 5;
const TWIG_CHUNK_SIZE = 64;
/** Flowers to a group of the compute pass that lists them. */
const FLOWER_CHUNK = 64;
/** How much more bloom a flower takes to open once it is out (0..1). */
const FLOWER_OPENING = 0.04;
/** Its stalk (m). */
const FLOWER_STALK = SOUTHERN_MAGNOLIA_FLOWER.stalk.length / 1000;
const MAX_ACTIVE_TWIG_CHUNKS = 32768;
/**
 * Where the trees in view ask more twigs of one form than there is room for, they share it by one over the square of how far off
 * they stand, past the first so many metres (`roomShare`). What they ask is counted by so many doublings of that, in so many parts of a twig.
 */
const ROOM_FROM = 12;
const ROOM_BINS = 6;
const ROOM_PARTS = 16;
/** Room for every twig, however far off. */
const ROOM_FOR_ALL = 1e9;
/** The farthest the wind is followed when twigs out of the picture are left out (m): a tree moved farther keeps them all. */
const TWIG_SWAY_MOST = 32;
/** The most a leaf flutters (m): `flutterAmp` in the twigs' material. */
const TWIG_FLUTTER = 0.022 * 1.3;

/** Synthesize crisp `32 x 32` RGBA8 leaf-sheet albedo and tangent normal stand-in textures synchronously when scans are absent/loading. */
function buildProceduralLeafSheet256(lSet: LeafSet | undefined, hexColor: string): { albedo: Uint8Array; normal: Uint8Array } {
  const S = PROC_TWIG_LEAF_TEX_SIZE;
  const albedo = new Uint8Array(S * S * 4);
  const normal = new Uint8Array(S * S * 4);
  const col = new THREE.Color(hexColor);
  const sr = Math.min(255, Math.max(0, Math.round(Math.pow(col.r, 1 / 2.2) * 255)));
  const sg = Math.min(255, Math.max(0, Math.round(Math.pow(col.g, 1 / 2.2) * 255)));
  const sb = Math.min(255, Math.max(0, Math.round(Math.pow(col.b, 1 / 2.2) * 255)));
  for (let p = 0; p < S * S; p++) {
    const o = p * 4;
    albedo[o] = sr;
    albedo[o + 1] = sg;
    albedo[o + 2] = sb;
    albedo[o + 3] = 0;
    normal[o] = 128;
    normal[o + 1] = 128;
    normal[o + 2] = 224;
    normal[o + 3] = 0;
  }
  const boxes =
    lSet && lSet.sprites.length > 0
      ? lSet.sprites.map((sp) => ({
          x0: sp.x / Math.max(1, lSet.size[0]),
          y0: sp.y / Math.max(1, lSet.size[1]),
          w: sp.w / Math.max(1, lSet.size[0]),
          h: sp.h / Math.max(1, lSet.size[1]),
        }))
      : [{ x0: 0.08, y0: 0.06, w: 0.84, h: 0.88 }];

  for (const b of boxes) {
    const px0 = Math.max(0, Math.floor(b.x0 * S));
    const py0 = Math.max(0, Math.floor(b.y0 * S));
    const px1 = Math.min(S - 1, Math.ceil((b.x0 + b.w) * S));
    const py1 = Math.min(S - 1, Math.ceil((b.y0 + b.h) * S));
    const pw = Math.max(1, px1 - px0 + 1);
    const ph = Math.max(1, py1 - py0 + 1);
    for (let y = py0; y <= py1; y++) {
      const v = (y - py0 + 0.5) / ph;
      const env = Math.sin(Math.PI * Math.pow(Math.min(1, Math.max(0, v)), 0.78));
      for (let x = px0; x <= px1; x++) {
        const u = ((x - px0 + 0.5) / pw) * 2 - 1;
        const vein = Math.exp(-Math.abs(u) * 6);
        const inside = Math.abs(u) <= Math.max(0.08, env * 0.96);
        if (!inside) continue;
        const o = (y * S + x) * 4;
        const shade = 0.86 + 0.24 * (1 - v) + 0.08 * vein;
        albedo[o] = Math.min(255, Math.round(sr * shade));
        albedo[o + 1] = Math.min(255, Math.round(sg * shade));
        albedo[o + 2] = Math.min(255, Math.round(sb * shade));
        albedo[o + 3] = 255;
        const fold = Math.max(-1, Math.min(1, -u * 0.35));
        normal[o] = Math.round((fold * 0.5 + 0.5) * 255);
        normal[o + 1] = 132;
        normal[o + 2] = 228;
        normal[o + 3] = 0;
      }
    }
  }
  return { albedo, normal };
}

/** How far each texel of a `size`-wide copy of a photographed sheet is a flower or a berry (`flowerOf`), into `out`'s fourth channel. */
function markBlossom(src: Pixels, size: number, out: Uint8Array): void {
  const { width: w, height: h, data: d } = src;
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor((y * h) / size), y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * h) / size));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor((x * w) / size), x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * w) / size));
      let flower = 0, cover = 0;
      for (let v = y0; v < y1; v++) {
        for (let q = (v * w + x0) * 4; q < (v * w + x1) * 4; q += 4) {
          flower += d[q + 3] * flowerOf(d[q] / 255, d[q + 1] / 255, d[q + 2] / 255);
          cover += d[q + 3];
        }
      }
      out[(y * size + x) * 4 + 3] = cover > 0 ? Math.round(255 * Math.min(1, (3 * flower) / cover)) : 0;
    }
  }
}

/** Bilinear-resample an arbitrary `LeafSet` scan to `256 x 256` RGBA8 with a coverage alpha boost, the ground between the leaves filled with their mean colour. */
function resampleLeafSheet256(srcAlb: Pixels, srcNrm: Pixels, tufts?: LeafSet): { albedo: Uint8Array; normal: Uint8Array } {
  const S = TWIG_LEAF_TEX_SIZE;
  const albedo = new Uint8Array(S * S * 4);
  const normal = new Uint8Array(S * S * 4);
  const sampleBilinear = (src: Pixels, dst: Uint8Array, boostAlpha: boolean) => {
    const sw = Math.max(1, src.width);
    const sh = Math.max(1, src.height);
    const sd = src.data;
    for (let y = 0; y < S; y++) {
      const fy = ((y + 0.5) / S) * sh - 0.5;
      const y0 = Math.min(sh - 1, Math.max(0, Math.floor(fy)));
      const y1 = Math.min(sh - 1, y0 + 1);
      const ty = Math.min(1, Math.max(0, fy - y0));
      for (let x = 0; x < S; x++) {
        const fx = ((x + 0.5) / S) * sw - 0.5;
        const x0 = Math.min(sw - 1, Math.max(0, Math.floor(fx)));
        const x1 = Math.min(sw - 1, x0 + 1);
        const tx = Math.min(1, Math.max(0, fx - x0));
        const i00 = (y0 * sw + x0) * 4;
        const i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4;
        const i11 = (y1 * sw + x1) * 4;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const o = (y * S + x) * 4;
        if (boostAlpha) {
          const a00 = sd[i00 + 3] * w00;
          const a10 = sd[i10 + 3] * w10;
          const a01 = sd[i01 + 3] * w01;
          const a11 = sd[i11 + 3] * w11;
          const aSum = a00 + a10 + a01 + a11;
          if (aSum > 1) {
            dst[o] = Math.min(255, Math.round((sd[i00] * a00 + sd[i10] * a10 + sd[i01] * a01 + sd[i11] * a11) / aSum));
            dst[o + 1] = Math.min(255, Math.round((sd[i00 + 1] * a00 + sd[i10 + 1] * a10 + sd[i01 + 1] * a01 + sd[i11 + 1] * a11) / aSum));
            dst[o + 2] = Math.min(255, Math.round((sd[i00 + 2] * a00 + sd[i10 + 2] * a10 + sd[i01 + 2] * a01 + sd[i11 + 2] * a11) / aSum));
          } else {
            dst[o] = Math.round(sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11);
            dst[o + 1] = Math.round(sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11);
            dst[o + 2] = Math.round(sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11);
          }
          dst[o + 3] = Math.min(255, Math.round(aSum * 1.22));
        } else {
          for (let c = 0; c < 4; c++) {
            dst[o + c] = Math.round(sd[i00 + c] * w00 + sd[i10 + c] * w10 + sd[i01 + c] * w01 + sd[i11 + c] * w11);
          }
        }
      }
    }
  };
  sampleBilinear(srcAlb, albedo, true);
  sampleBilinear(srcNrm, normal, false);
  if (tufts?.stars) drawStars(tufts, S, albedo, normal);
  else if (tufts) clusterTufts(tufts, S, albedo, normal);

  // (Under the transparent ground: the leaves' own mean colour in linear light, so every mip keeps its luminance.)
  const mean = [0, 0, 0];
  let covered = 0;
  for (let o = 0; o < albedo.length; o += 4) {
    const a = albedo[o + 3];
    if (a <= 28) continue;
    covered += a;
    for (let c = 0; c < 3; c++) mean[c] += Math.pow(albedo[o + c] / 255, 2.2) * a;
  }
  if (covered > 0) {
    const fill = mean.map((sum) => Math.min(255, Math.max(0, Math.round(Math.pow(sum / covered, 1 / 2.2) * 255))));
    for (let o = 0; o < albedo.length; o += 4) if (albedo[o + 3] <= 28) for (let c = 0; c < 3; c++) albedo[o + c] = fill[c];
  }
  return { albedo, normal };
}

/** The sheet a pine's Cambium twigs take their pictures from: its shoot photographs, or whole brushes drawn from them. */
const twigSheet = (look: ScanLook): LeafSet | undefined => {
  const set = leafSet(look.leaves);
  return set && look.needleStars ? starSet(set, look.needleCm ?? 20) : set;
};

/** Which species' thin wood is still green with needles: a needled evergreen's, drawn needle by needle. (A larch's is bare between its rosettes.) */
const clothedSpecies = (dna: readonly { twigForm: TwigForm }[], looks: readonly ScanLook[], scanned: boolean) => (si: number): boolean => needledSpecies(dna, looks, scanned)(si) === "clothed";
/** Which species' twigs carry sprays drawn needle by needle: those of `clothedSpecies`, and a larch's. */
const needledSpecies = (dna: readonly { twigForm: TwigForm }[], looks: readonly ScanLook[], scanned: boolean) => (si: number): "clothed" | "larch" | false => {
  const spray = scanned && dna[si].twigForm === "conifer-comb" ? looks[si].needleSpray : undefined;
  return spray ? (spray.rosetteCm ? "larch" : "clothed") : false;
};

/**
 * A needled conifer's twigs change form by how large their sprays are in the picture, not by their distance alone: half of
 * them are a third of a leading shoot's size, and a spray of theirs is a dot or two where one of the others is still a
 * feather. One smaller than `size` turns plain and sparse as if it stood as many times farther off as it is smaller, and
 * no more than `most` times. It turns last where the others do: in its last form it is four sprays as broad as they are long,
 * and against the sky, in the top of a spruce, those were leaves. Only where `detail.twigReach` is cut (0.6 and less) does it
 * turn last sooner too, `last` in all and by the reach, 1.6 times at 0.25. (A broadleaf's leaves are as large on a small twig as on a large one's.)
 */
const NEEDLED_STEPS = { size: 0.62, most: 2.2, last: [0.65, 0.24] };
/** And of those of a needled tree that is turning far, this share is drawn, each grown to cover for the rest: its thin wood is clothed (cambium/clothe.ts), which only near to is seen. */
const NEEDLED_FEW = 0.8;
/** How much farther off than they stand (`NEEDLED_STEPS`) a third each of a needled tree's twigs turn plain and sparse, as told before they are looked at one by one. */
const NEEDLED_ASKS = [1, 1.55, 2.15];

/** Build non-indexed LOD 0/1/2 twig prototype banks across active species grouped into `TWIG_FORM_BUCKET_COUNT` draw buckets. */
function buildTwigPrototypeBank(
  species: readonly TreeSpecies[],
  usedSpecies: readonly number[],
  looks: readonly ScanLook[],
  scanned: boolean,
  overrides: CambiumGrowthOptions["dna"],
  closeOnly: boolean,
  cookedReal?: CookedCambiumRealData | null,
  lod0Only = false,
) {
  const leafIds: string[] = [];
  const leafIdRepSpecies: number[] = [];
  const tuftSets: (LeafSet | undefined)[] = [];
  const needleSprays: (NeedleSpray | undefined)[] = [];
  const leafLayerOfSpecies = new Int32Array(Math.max(1, species.length));
  const speciesDna = species.map((sp) => {
    const compiled = speciesToCambiumDna(sp);
    return overrides ? clampDna({ ...compiled, ...overrides }) : compiled;
  });
  const speciesBucket = speciesDna.map((dna) => twigFormBucketOf(dna.twigForm));
  const bucketHasSpecies = new Uint8Array(TWIG_FORM_BUCKET_COUNT);
  const usedSet = new Set(usedSpecies);

  for (let si = 0; si < species.length; si++) {
    if (!usedSet.has(si)) continue;
    const sp = species[si];
    if (sp.architecture === "palm") continue;
    bucketHasSpecies[speciesBucket[si]] = 1;
    const lid = looks[si].leaves;
    // The same source sheet may also back a different DNA form.
    const tuft = speciesDna[si].twigForm === "pine-tuft" && looks[si].tuftPicture ? twigSheet(looks[si]) : undefined;
    const spray = speciesDna[si].twigForm === "conifer-comb" ? looks[si].needleSpray : undefined;
    let layer = leafIds.findIndex((id, j) => id === lid && tuftSets[j] === tuft && needleSprays[j] === spray);
    if (layer < 0) {
      layer = leafIds.length;
      leafIds.push(lid);
      tuftSets.push(tuft);
      needleSprays.push(spray);
      leafIdRepSpecies.push(si);
    }
    leafLayerOfSpecies[si] = layer;
  }
  if (leafIds.length === 0) {
    leafIds.push("oak");
    tuftSets.push(undefined);
    needleSprays.push(undefined);
    leafIdRepSpecies.push(0);
  }

  if (
    cookedReal?.protoVerts &&
    cookedReal.protoOffsets &&
    cookedReal.bucketMaxVerts &&
    cookedReal.bucketHasSpecies &&
    cookedReal.protoOffsets.length === Math.max(1, species.length) * 3
  ) {
    return {
      leafIds,
      leafIdRepSpecies,
      tuftSets,
      needleSprays,
      leafLayerOfSpecies,
      speciesDna,
      speciesBucket,
      bucketHasSpecies: cookedReal.bucketHasSpecies,
      bucketMaxVerts: cookedReal.bucketMaxVerts,
      protoOffsets: cookedReal.protoOffsets,
      protoVerts: cookedReal.protoVerts,
      totalProtoVerts: Math.max(3, Math.floor(cookedReal.protoVerts.length / 12)),
    };
  }

  type BuiltSet = ReturnType<typeof buildTwigPrototypesLod>;
  const builtPerSpecies = new Map<number, [BuiltSet, BuiltSet, BuiltSet]>();
  const bucketMaxVerts: [number, number, number][] = Array.from({ length: TWIG_FORM_BUCKET_COUNT }, () => [0, 0, 0]);
  const PROTO_VARS = 3;

  for (const si of usedSpecies) {
    if (species[si].architecture === "palm") continue;
    const dna = speciesDna[si];
    const sl = looks[si];
    const lSet = dna.twigForm === "pine-tuft" ? twigSheet(sl) : leafSet(sl.leaves);
    const b = speciesBucket[si];
    const opts = {
      leafScaleCm: overrides?.leafScaleCm !== undefined ? dna.leafScaleCm : (sl.leafCm || dna.leafScaleCm),
      tipRadiusM: dna.tipRadiusMm * 0.001,
      leafDroop: dna.leafDroop,
      seed: 713 + si * 31,
      leafSet: scanned ? lSet : undefined,
      lobeDensity: dna.foliageLobeDensity ?? 0,
      pairedTwigs: dna.phyllotaxis === "opposite",
      needleSpray: scanned && dna.twigForm === "conifer-comb" ? sl.needleSpray : undefined,
    };
    const lod0 = buildTwigPrototypesLod(dna.twigForm, 0, PROTO_VARS, opts);
    const lod1 = lod0Only ? [] : buildTwigPrototypesLod(dna.twigForm, 1, PROTO_VARS, opts, lod0);
    const lod2 = lod0Only || closeOnly ? [] : buildTwigPrototypesLod(dna.twigForm, 2, PROTO_VARS, opts, lod0);
    builtPerSpecies.set(si, [lod0, lod1, lod2]);
    for (let l = 0; l < 3; l++) {
      const list = l === 0 ? lod0 : l === 1 ? lod1 : lod2;
      for (const p of list) {
        const vCount = p.index.length;
        if (vCount > bucketMaxVerts[b][l]) bucketMaxVerts[b][l] = vCount;
      }
    }
  }

  let totalProtoVerts = 0;
  for (const [si] of builtPerSpecies) {
    const b = speciesBucket[si];
    for (let l = 0; l < 3; l++) {
      totalProtoVerts += bucketMaxVerts[b][l] * PROTO_VARS;
    }
  }
  const totalProtoVerts1 = Math.max(3, totalProtoVerts);
  const protoVerts = new Float32Array(totalProtoVerts1 * 12);
  const protoOffsets = new Int32Array(Math.max(1, species.length) * 3);
  let vertCursor = 0;

  for (const [si, lods] of builtPerSpecies) {
    const b = speciesBucket[si];
    for (let l = 0; l < 3; l++) {
      const slotVerts = bucketMaxVerts[b][l];
      protoOffsets[si * 3 + l] = vertCursor;
      if (slotVerts === 0) continue;
      const list = lods[l];
      for (let pv = 0; pv < PROTO_VARS; pv++) {
        const p = list[Math.min(pv, list.length - 1)];
        const idxLen = p.index.length;
        const dstStart = vertCursor;
        const fallbackIdx = idxLen > 0 ? p.index[idxLen - 1] : 0;
        for (let k = 0; k < slotVerts; k++) {
          const vi = k < idxLen ? p.index[k] : fallbackIdx;
          const vo = (dstStart + k) * 12;
          protoVerts[vo] = p.position[vi * 3];
          protoVerts[vo + 1] = p.position[vi * 3 + 1];
          protoVerts[vo + 2] = p.position[vi * 3 + 2];
          protoVerts[vo + 3] = p.uv[vi * 2];
          protoVerts[vo + 4] = p.normal[vi * 3];
          protoVerts[vo + 5] = p.normal[vi * 3 + 1];
          protoVerts[vo + 6] = p.normal[vi * 3 + 2];
          protoVerts[vo + 7] = p.uv[vi * 2 + 1];
          protoVerts[vo + 8] = p.aLeafMeta[vi * 4];
          protoVerts[vo + 9] = p.aLeafMeta[vi * 4 + 1];
          protoVerts[vo + 10] = p.aLeafMeta[vi * 4 + 2];
          protoVerts[vo + 11] = p.aLeafMeta[vi * 4 + 3];
        }
        vertCursor += slotVerts;
      }
    }
  }

  return {
    leafIds,
    leafIdRepSpecies,
    tuftSets,
    needleSprays,
    leafLayerOfSpecies,
    speciesDna,
    speciesBucket,
    bucketHasSpecies,
    bucketMaxVerts,
    protoOffsets,
    protoVerts,
    totalProtoVerts: totalProtoVerts1,
  };
}

/**
 * Module-level helper to build a clump far-leaves table so temporary `albData`, `nrmData`, and
 * `clumpBank` typed arrays are never hoisted into a long-lived `ensureFarLeaves` closure context.
 */
function buildClumpFarLeafTable(
  clumpBank: ReturnType<typeof buildTwigPrototypeBank>,
  species: readonly TreeSpecies[],
  usedSpecies: readonly number[],
) {
  const L = clumpBank.leafIds.length;
  const S = PROC_TWIG_LEAF_TEX_SIZE;
  const albData = new Uint8Array(S * S * 4 * L);
  const nrmData = new Uint8Array(S * S * 4 * L);
  for (let layer = 0; layer < L; layer++) {
    const lid = clumpBank.leafIds[layer];
    const repSp = clumpBank.leafIdRepSpecies[layer] ?? 0;
    const synth = buildProceduralLeafSheet256(leafSet(lid), species[repSp]?.leafColor ?? "#4d6b2e");
    albData.set(synth.albedo, layer * S * S * 4);
    nrmData.set(synth.normal, layer * S * S * 4);
  }
  return buildLeafTable({
    species,
    usedSpecies,
    twigVerts: clumpBank.protoVerts,
    speciesBucket: clumpBank.speciesBucket,
    leafLayerOfSpecies: clumpBank.leafLayerOfSpecies,
    firstCorner: (si) => clumpBank.protoOffsets[si * 3],
    cornersOf: (b) => clumpBank.bucketMaxVerts[b][0],
    albedoData: albData,
    normalData: nrmData,
    texSize: S,
    layers: L,
    neutralColor: true,
  });
}

/** Module-level GPU-only StorageBufferAttribute factory + disposer (retains zero CPU backing arrays). */
function createGpuOnlyFloatAttr(
  renderer: THREE.WebGPURenderer,
  data: Float32Array,
  itemSize: number,
  label: string,
): { attr: THREE.StorageBufferAttribute; dispose: () => void } {
  const attr = new THREE.StorageBufferAttribute(new Float32Array(0), itemSize);
  attr.name = label;
  const backend = renderer.backend as unknown as {
    device?: GPUDevice;
    destroyAttribute?: (a: unknown) => void;
    get?: (a: unknown) => { buffer?: GPUBuffer } | undefined;
  } | undefined;
  const dev = backend?.device ?? null;
  if (dev && backend?.get) {
    const byteLen = Math.max(16, Math.ceil(data.byteLength / 4) * 4);
    const buf = dev.createBuffer({ label, size: byteLen, usage: 0x0080 | 0x0020 | 0x0004 | 0x0008 });
    dev.queue.writeBuffer(buf, 0, data);
    backend.get(attr)!.buffer = buf;
  }
  return {
    attr,
    dispose: () => {
      attr.dispose();
      if (backend?.get?.(attr)?.buffer) backend.destroyAttribute?.(attr);
    },
  };
}

/** A tree's Raile stump (its own, else the set's), or null where it has none: a shrub, or a tree with no trunk to meet. */
function stumpOf(trees: TreesOptions["trees"], packed: Float32Array, i: number, sp: TreeSpecies | undefined, stump: TreesOptions["stump"]): number | null {
  const tree = trees instanceof Float32Array ? undefined : trees[i];
  const b = tree?.stump ?? (typeof stump === "number" ? stump : stump && i < stump.length ? stump[i] : NaN);
  const trunk = trees instanceof Float32Array ? packed[i * TREE_STRIDE + 7] : (tree?.trunkRadius ?? 1);
  return sp && sp.architecture !== "shrub" && Number.isFinite(trunk) && trunk > 0 && Number.isFinite(b) && b >= 0 ? Math.fround(b) : null;
}

/** A variant's key: what it had in the pack it is taken from, else what it is grown from (`variantShapeKeyOf`). */
function shapeKeyOf(options: TreesOptions, v: Variant): string {
  return v.key ?? variantShapeKeyOf(growArgs(options, v), laiOf(options.species[v.species]));
}

/** The shapes a set is made of whatever its trees (`TreesOptions.shapes`), or null: worked out from them. */
function fixedShapes(options: TreesOptions, pack?: CookedTreesPack): Variant[] | null {
  const { shapes, species, trees } = options;
  if (shapes && shapes !== "pack") {
    return shapes.map((shape) => {
      const v = variantOfShape(shape, species), { height, crownRadius, crownBase } = v.size;
      const least = options.growthModel === "cambium" ? leastCrownRadius(species[v.species], height, crownBase) : 0;
      return crownRadius >= least ? v : variantOfShape({ ...shape, crownRadius: least }, species);
    });
  }
  if (!pack || !(shapes === "pack" || (!(trees instanceof Float32Array) && trees.some((t) => t.shape !== undefined)))) return null;
  const rows = new Map(species.map((sp, i) => [sp.name, i]));
  // (A shape of a species the set has not is left out: no tree of the set can be it.)
  return pack.variants.flatMap((v, i) => {
    const row = rows.get(v.speciesName);
    if (row === undefined) return [];
    const from: Partial<Omit<Variant, "species">> = v.card ?? pack.geometry?.instances?.variants[i] ?? {};
    return [{
      size: v.grown.size,
      seed: from.seed ?? 0,
      standing: from.standing ?? "open",
      stand: from.stand ?? { ...OPEN_STAND },
      ...(from.pruning ? { pruning: from.pruning } : {}),
      ...(from.singleStem ? { singleStem: true } : {}),
      ...(from.stemCount !== undefined ? { stemCount: from.stemCount } : {}),
      species: row,
      trees: 0,
      key: v.key,
    }];
  });
}

/**
 * What a set of trees is worked out from before anything is grown: the trees packed, their feet and stands, and
 * the plan of variants to grow (`planVariants`). Plain arithmetic, cheap beside the growing.
 */
function treesPlan(options: TreesOptions, pack?: CookedTreesPack) {
  const species = options.species;
  const given = options.trees instanceof Float32Array ? options.trees : packTrees(options.trees);
  const packed = options.growthModel === "cambium" ? believableCrowns(given, species) : given;
  const N = Math.floor(packed.length / TREE_STRIDE);
  const saidStands = options.stands ?? (options.trees instanceof Float32Array ? undefined : options.trees.map((t) => t.stand));
  // (Only Cambium grows for a slope.)
  const stands = options.growthModel === "cambium" ? saidStands : saidStands?.map((s) => s && withoutSlope(s));
  const prunings = options.prunings ?? (options.trees instanceof Float32Array ? undefined : options.trees.map((t) => t.pruning));

  const stumpB = new Float32Array(N);
  const hasStump = new Uint8Array(N);
  const explicitFootFlag = new Uint8Array(N);
  const baseOwnRoots: Uint8Array = new Uint8Array(N).fill(1);
  const globalOwnRoots = options.ownRoots !== false;
  const speciesOfTree = (i: number) => Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])));
  const optFeet = options.feet instanceof Float32Array ? unpackFeet(options.feet, N) : options.feet;
  const varOpts = { ...DEFAULT_VARIANT_OPTIONS, ...options.variants, leans: options.leans, tints: options.tints };
  const allSizes = N > 0 ? Array.from({ length: N }, (_, i) => sizeOf(packed, i, species[speciesOfTree(i)])) : [];
  let workedStands: readonly Stand[] | null = null;
  if (varOpts.stands !== false && N > 0) {
    const xs = new Float64Array(N);
    const zs = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      xs[i] = packed[i * TREE_STRIDE];
      zs[i] = packed[i * TREE_STRIDE + 2];
    }
    workedStands = standsOf(xs, zs, allSizes);
  }
  const effectiveFeet: TreeFoot[] = new Array(N);
  const stemCounts = new Uint16Array(N);
  const isCambiumModel = (options.growthModel ?? "classic") === "cambium";
  const useHostFoot = new Uint8Array(N);

  for (let i = 0; i < N; i++) {
    const sp = species[speciesOfTree(i)];
    const b = stumpOf(options.trees, packed, i, sp, options.stump);
    if (b !== null) {
      hasStump[i] = 1;
      stumpB[i] = b;
    }

    let ownR = globalOwnRoots;
    if (options.ownRoots && typeof options.ownRoots !== "boolean" && i < options.ownRoots.length) ownR = Boolean(options.ownRoots[i]);
    if (!(options.trees instanceof Float32Array) && options.trees[i]?.ownRoots !== undefined) ownR = Boolean(options.trees[i].ownRoots);
    baseOwnRoots[i] = ownR ? 1 : 0;

    const explicit = (!(options.trees instanceof Float32Array) ? options.trees[i]?.foot : undefined) ?? optFeet?.[i] ?? null;
    if (explicit) {
      const cloned = cloneFoot(explicit);
      effectiveFeet[i] = cloned;
      explicitFootFlag[i] = 1;
      if (cloned.raileB !== undefined && Number.isFinite(cloned.raileB)) {
        hasStump[i] = 1;
        stumpB[i] = cloned.raileB;
      } else {
        hasStump[i] = 0;
        stumpB[i] = 0;
      }
    } else {
      const o = i * TREE_STRIDE;
      const mergedStand = standOver(workedStands ? workedStands[i] : { ...OPEN_STAND }, stands?.[i]);
      const inst: Partial<TreeInstance> = {
        x: packed[o],
        y: packed[o + 1],
        z: packed[o + 2],
        species: speciesOfTree(i),
        ...(Number.isFinite(packed[o + 4]) ? { height: packed[o + 4] } : {}),
        ...(Number.isFinite(packed[o + 5]) ? { crownRadius: packed[o + 5] } : {}),
        ...(Number.isFinite(packed[o + 6]) ? { crownBase: packed[o + 6] } : {}),
        ...(Number.isFinite(packed[o + 7]) ? { trunkRadius: packed[o + 7] } : {}),
        ...(Number.isFinite(packed[o + 8]) ? { yaw: packed[o + 8] } : {}),
        ...(Number.isFinite(packed[o + 9]) ? { seed: packed[o + 9] } : {}),
        stand: mergedStand,
        ...(hasStump[i] ? { stump: stumpB[i] } : {}),
      };
      const hostLean: readonly [number, number] | undefined =
        varOpts.leans && i * 2 + 1 < varOpts.leans.length ? [varOpts.leans[i * 2], varOpts.leans[i * 2 + 1]] : undefined;
      effectiveFeet[i] = footOf(sp, inst, {
        stands: varOpts.stands,
        mirror: varOpts.mirror,
        lean: varOpts.lean,
        hostLean,
      });
    }
    useHostFoot[i] = sp.architecture === "palm" || hasStump[i] || explicitFootFlag[i] || !isCambiumModel ? 1 : 0;
    stemCounts[i] = useHostFoot[i] ? Math.max(1, effectiveFeet[i].stems.length) : 0;
  }

  const fixed = fixedShapes(options, pack);
  const list = options.trees instanceof Float32Array ? null : options.trees;
  if (fixed) {
    let keys: Map<string, number> | null = null;
    const named = (i: number): number | undefined => {
      const name = list?.[i]?.shape;
      if (name === undefined) return undefined;
      keys ??= new Map(fixed.map((v, k) => [shapeKeyOf(options, v), k]));
      return keys.get(name);
    };
    const plan = planShapes(packed, species, fixed, varOpts, named, stands, hasStump, true, workedStands ?? undefined);
    // (Turned as they are placed, which for a shape grown in the open is not by its neighbours.)
    plan.placements.forEach((p, i) => {
      if (!explicitFootFlag[i]) effectiveFeet[i] = footOfPlaced(species[speciesOfTree(i)], p, packed, i, hasStump[i] ? stumpB[i] : null, varOpts);
    });
    return { packed, N, stumpB, hasStump, explicitFootFlag, useHostFoot, baseOwnRoots, globalOwnRoots, varOpts, effectiveFeet, plan };
  }
  const plan = planVariants(
    packed,
    species,
    varOpts,
    stands,
    prunings,
    hasStump,
    stemCounts,
    workedStands ?? undefined,
  );
  // (A tree that wears a shape grown for another stand than its own is turned as that shape is.)
  if (varOpts.mostVariants !== undefined) plan.placements.forEach((p, i) => {
    if (!explicitFootFlag[i]) effectiveFeet[i] = footOfPlaced(species[speciesOfTree(i)], p, packed, i, hasStump[i] ? stumpB[i] : null, varOpts);
  });
  return { packed, N, stumpB, hasStump, explicitFootFlag, useHostFoot, baseOwnRoots, globalOwnRoots, varOpts, effectiveFeet, plan };
}
type TreesPlan = ReturnType<typeof treesPlan>;

/**
 * How a variant is grown (`growByModel` arguments): a palm kept otherwise than its species is grown as its species
 * with that word. Default `"classic"` omits `growthModel`/`seasonal`/`cambium` so default store keys stay compact.
 */
function growArgs(options: TreesOptions, v: Plan["variants"][number]): GrowArgs {
  const species = options.species;
  const model = options.growthModel ?? "classic", stand = model === "cambium" ? v.stand : levelStand(v.stand);
  return {
    species: v.pruning ? { ...species[v.species], pruning: v.pruning } : species[v.species],
    size: v.size,
    seed: v.seed,
    ...(!stand || (v.standing === "open" && !slopeOf(stand)) ? {} : { stand }),
    opts: {
      ...(v.singleStem ? { singleStem: true } : {}),
      ...(v.stemCount !== undefined && !v.singleStem ? { footStems: v.stemCount } : {}),
    },
    ...(model !== "classic" ? { growthModel: model } : {}),
    ...(model === "seasonal" && options.seasonal ? { seasonal: options.seasonal } : {}),
    ...(model === "cambium" && options.cambium ? { cambium: options.cambium } : {}),
  };
}

/**
 * The light a variant's crown takes, for its box of light (light.ts): a pine's needles are clumped into shoots and
 * its shoots into cushions, with gaps between: light gets through as through a canopy of so much less leaf (the
 * clumping index, Chen and Black 1992: 0.5 to 0.7 for pines). Spread evenly through each clump's ball, its leaf area
 * shaded even the cushions' sunlit tops.
 */
function laiOf(sp: TreeSpecies): number {
  return leafAreaIndex(sp.openness) * (sp.leafKind === "pine" ? PINE_CLUMPING : 1);
}

/**
 * How long a variant is likely to take to grow (and bake, and build its wood), beside the others: by its size.
 * (Only how the workers' shares are dealt: a poor guess costs a little time, never a different tree.)
 */
function growCost(size: TreeSize): number {
  return size.height * size.crownRadius * size.crownRadius;
}

/** What building a tree's wood costs a worker beside growing the tree and building it. */
const WOOD_COST = 0.05;

/** A variant grown as `createTrees` grows it: by the host's `grow` where it gives one, else `growByModel`. */
function growVariant(options: TreesOptions, a: GrowArgs): GrownTree {
  return options.grow ? options.grow(a.species, a.size, a.seed, a.stand) : growByModel(a);
}

/** What keeps a pack's meshes from being drawn as they are by a set made so, in words; none, and they are. */
function geometryDiffers(options: TreesOptions, pack: CookedTreesPack, pre?: Pick<TreesPlan, "globalOwnRoots">): string[] {
  const geom = pack.geometry;
  if (!geom) return ["the pack holds the trees' shapes without their meshes (`includeGeometry: false`)"];
  const model = options.growthModel ?? "classic";
  const look: TreeLook = options.look ?? "stylized";
  const bones = Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(options.maxBones ?? ENGINE_MAX_BONES)));
  const out: string[] = [];
  const asked = (what: string, baked: unknown, now: unknown) => {
    if (baked !== now) out.push(`${what}: baked with ${JSON.stringify(baked)}, asked for ${JSON.stringify(now)}`);
  };
  asked("look", geom.look, look);
  asked("growthModel", pack.growthModel, model);
  asked("ownRoots", geom.ownRoots, pre?.globalOwnRoots ?? options.ownRoots !== false);
  asked("maxBones", geom.maxBones, bones);
  asked("vertices", geom.vertices, options.vertices ?? "half");
  if (geom.look === look) asked("scans or foliage", geom.scansSig, scansSigOf(options.scans, look, model, options.foliage));
  return out;
}

/** What keeps a pack's meshes from being this plan's, its variants (their keys) not the pack's one by one; or null. */
function variantsDiffer(pack: CookedTreesPack, pre: TreesPlan, keys: readonly string[]): string | null {
  if (pack.variants.length !== keys.length) return `the set has ${keys.length} shapes, the pack ${pack.variants.length}`;
  const other = keys.filter((k, i) => pack.variants[i].key !== k).length;
  if (other > 0) return `${other} of the set's ${keys.length} shapes are not the pack's (or not in its order)`;
  // (The meshes know their species by its row.)
  const rows = pack.geometry?.instances?.variants;
  if (rows && pre.plan.variants.some((v, i) => v.key !== undefined && v.species !== rows[i]?.species)) return "the species are in another order than the pack was baked with";
  return null;
}

/** What `checkCooked` finds of a set's pack. */
export interface CookedCheck {
  /** `"meshes"`: drawn straight from the pack; `"shapes"`: nothing is grown, but the meshes are made again as the page loads; `"grows"`: some trees are grown (seconds each), or all. */
  use: "meshes" | "shapes" | "grows";
  /** How many shapes would be grown. */
  grows: number;
  /** Why it is not `"meshes"`, in words. */
  why: string[];
  /** The shapes trees name (`TreeInstance.shape`) that the set does not have: those trees are drawn as others. */
  missing: string[];
}

/**
 * Whether these options' trees will come from their `cooked` pack, and if not why: what `createTrees` would do,
 * found without doing it. For a host that must never grow a tree on the page, and a bake's own check.
 */
export function checkCooked(options: TreesOptions): CookedCheck {
  const pack = options.cooked ? unpackCookedTrees(options.cooked) : undefined;
  const pre = treesPlan(options, pack);
  const V = pre.plan.variants.length;
  const keys = pre.plan.variants.map((v) => shapeKeyOf(options, v));
  const has = new Set(keys);
  const names = options.trees instanceof Float32Array ? [] : options.trees.flatMap((t) => (t.shape === undefined ? [] : [t.shape]));
  const missing = [...new Set(names)].filter((k) => !has.has(k));
  const lost = missing.length > 0 ? [`${missing.length} named shapes are not among the set's`] : [];
  if (options.grow || !pack) return { use: "grows", grows: V, why: [options.grow ? "the set has a `grow` of its own" : "no pack is given", ...lost], missing };
  if (matchCookedInstancesFast(options, pack)) return { use: "meshes", grows: 0, why: lost, missing };
  const { exactGeometry, byKey } = matchCookedOptions(options, pre, pack)!;
  if (exactGeometry) return { use: "meshes", grows: 0, why: lost, missing };
  const grows = keys.filter((k) => !byKey.has(k)).length;
  const why = geometryDiffers(options, pack, pre);
  const other = variantsDiffer(pack, pre, keys);
  if (other) why.push(other);
  if (grows > 0 && byKey.size < pack.variants.length) why.push("the pack was baked without Cambium's twigs, which this look draws");
  if (grows > 0 && !options.shapes && keys.some((k) => !pack.variants.some((v) => v.key === k)))
    why.push("a shape's key says how it was grown: its size, seed, species and options, and the library's way of growing");
  return { use: grows > 0 ? "grows" : "shapes", grows, why: [...why, ...lost], missing };
}

/** Match an optional `options.cooked` binary pack against `pre`: instant pre-baked geometry or partial variant cache. */
function matchCookedOptions(
  options: TreesOptions,
  pre: TreesPlan,
  preUnpacked?: CookedTreesPack,
): { pack: CookedTreesPack; exactGeometry: boolean; byKey: Map<string, CookedVariantEntry> } | null {
  if (!options.cooked) return null;
  const pack = preUnpacked ?? unpackCookedTrees(options.cooked);
  const keys = pre.plan.variants.map((v) => shapeKeyOf(options, v));
  const setup = resolveFoliageSetup(options);
  const exactGeometry = !options.grow && geometryDiffers(options, pack, pre).length === 0 && variantsDiffer(pack, pre, keys) === null;
  const byKey = new Map<string, CookedVariantEntry>();
  for (const v of pack.variants) {
    if (!exactGeometry && setup.useCambiumTwigs && !v.grown.palm && (v.grown.cambium?.twigs.count ?? 0) === 0) continue;
    byKey.set(v.key, v);
  }
  return { pack, exactGeometry, byKey };
}

/**
 * Fast-path matcher when `pack.geometry.instances` covers the full forest: skips `treesPlan` (`standsOf`,
 * `footOf`, `planVariants`) and `treeData` serialization altogether while keeping lazy accessors for `.feet`
 * and `.plan.placements`.
 */
function matchCookedInstancesFast(
  options: TreesOptions,
  pack: CookedTreesPack,
): { pre: TreesPlan; made: Made } | null {
  const geom = pack.geometry;
  const inst = geom?.instances;
  if (!geom || !inst || options.grow) return null;
  const model = options.growthModel ?? "classic";
  if (pack.growthModel !== model) return null;
  const look: TreeLook = options.look ?? "stylized";
  const globalOwnRoots = options.ownRoots !== false;
  const engineMaxBones = Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(options.maxBones ?? ENGINE_MAX_BONES)));
  const vertices: "half" | "full" = options.vertices ?? "half";
  if (
    geom.look !== look ||
    geom.ownRoots !== globalOwnRoots ||
    geom.maxBones !== engineMaxBones ||
    geom.vertices !== vertices ||
    geom.scansSig !== scansSigOf(options.scans, look, model, options.foliage) ||
    (geom.seasonalSig ?? "") !== seasonalSigOf(model === "seasonal" ? options.seasonal : undefined) ||
    (geom.cambiumSig ?? "") !== cambiumSigOf(model === "cambium" ? options.cambium : undefined) ||
    inst.variants.length !== pack.variants.length
  ) {
    return null;
  }
  const { sig, packed } = instancesSigOf(options);
  if (inst.sig !== sig) return null;

  const varOpts = { ...DEFAULT_VARIANT_OPTIONS, ...options.variants, leans: options.leans, tints: options.tints };
  let fullPre: TreesPlan | null = null;
  const ensureFull = () => (fullPre ??= treesPlan(options, pack));
  const lazyPlan: Plan = {
    variants: inst.variants,
    get placements() {
      return ensureFull().plan.placements;
    },
  };
  const pre: TreesPlan = {
    packed,
    N: inst.N,
    get stumpB() {
      return ensureFull().stumpB;
    },
    get hasStump() {
      return ensureFull().hasStump;
    },
    get explicitFootFlag() {
      return ensureFull().explicitFootFlag;
    },
    get useHostFoot() {
      return ensureFull().useHostFoot;
    },
    baseOwnRoots: inst.baseOwnRoots,
    globalOwnRoots,
    varOpts,
    get effectiveFeet() {
      return ensureFull().effectiveFeet;
    },
    plan: lazyPlan,
  };
  return {
    pre,
    made: {
      grown: pack.variants.map((v) => v.grown),
      volumes: pack.variants.map((v) => v.volume),
      geometry: geom,
      instances: inst,
    },
  };
}

export function createTrees(options: TreesOptions): Trees {
  let preUnpacked: CookedTreesPack | undefined;
  if (options.cooked && !options.grow) {
    preUnpacked = unpackCookedTrees(options.cooked);
    const fast = matchCookedInstancesFast(options, preUnpacked);
    if (fast) return buildTrees(options, fast.pre, fast.made);
  }
  const pre = treesPlan(options, preUnpacked);
  const matched = matchCookedOptions(options, pre, preUnpacked);
  if (matched?.exactGeometry && matched.pack.geometry) {
    return buildTrees(options, pre, {
      grown: matched.pack.variants.map((v) => v.grown),
      volumes: matched.pack.variants.map((v) => v.volume),
      geometry: matched.pack.geometry,
    });
  }
  if (matched) {
    const species = options.species;
    const grown: GrownTree[] = [];
    const volumes: LightVolume[] = [];
    for (const v of pre.plan.variants) {
      const ga = growArgs(options, v);
      const lai = laiOf(species[v.species]);
      const hit = matched.byKey.get(shapeKeyOf(options, v));
      if (hit) {
        grown.push(hit.grown);
        volumes.push(hit.volume);
      } else {
        const g = growVariant(options, ga);
        grown.push(g);
        volumes.push(bakeLight(g, { lai }));
      }
    }
    return buildTrees(options, pre, { grown, volumes });
  }
  return buildTrees(options, pre);
}

/** How `createTreesAsync` makes a set of trees. */
export interface MakeTreesOptions {
  /**
   * How many workers grow the variants side by side (each with its box of light), and lay the palms' pictures: by
   * default the cores less two, one to six: at most (several sets at work together share the largest of theirs).
   * `false`: grown on the page, the palms' pictures laid there too, a variant at a turn, so it still draws
   * between them. Where no worker can be had (no `Worker`, a bundler that did not carry the worker's module), the
   * page grows them so too.
   */
  workers?: number | false;
  /**
   * Keep what is grown between visits (IndexedDB), keyed by this library's version and everything it was grown
   * from, and grow only what was not kept: a second visit grows nothing. Default true. A host's own `grow` is
   * never kept. `clearStoredTrees` lets go of what was.
   */
  cache?: boolean;
  /** Told as each variant is grown (or taken from what was kept): how many are, of how many. */
  progress?: (done: number, all: number) => void;
  /**
   * Told once, as soon as the workers have all the growing and the palms' pictures to do (what was kept looked
   * for first): from then on they need nothing of the page until they are done, so a host may hold it (build its
   * scene) and they grow meanwhile. Told at once where there is nothing for them (all kept, or no workers: then
   * the page grows them, in its turns). Told in the turn the last job is handed over: a host may hold the page
   * from right there.
   */
  dealt?: () => void;
}

/**
 * `createTrees`, its long work done off the page: the variants grown in workers, side by side (or kept from an
 * earlier visit, `cache`), and the palms' pictures laid in one, before the trees are put together. The trees are
 * the same, number for number, as `createTrees` makes; and they start with the palms' pictures where `createTrees`
 * draws its own until they come. The page keeps its turns while they grow: a host's loading card goes on moving.
 */
export async function createTreesAsync(options: TreesOptions, make: MakeTreesOptions = {}): Promise<Trees> {
  let preUnpacked: CookedTreesPack | undefined;
  if (options.cooked && !options.grow) {
    preUnpacked = unpackCookedTrees(options.cooked);
    const fast = matchCookedInstancesFast(options, preUnpacked);
    if (fast) {
      const V = fast.pre.plan.variants.length;
      make.progress?.(V, V);
      make.dealt?.();
      return buildTrees(options, fast.pre, fast.made);
    }
  }
  const pre = treesPlan(options, preUnpacked);
  const matched = matchCookedOptions(options, pre, preUnpacked);
  // Instant fast path: 100% cooked geometry match needs zero Web Workers and zero IndexedDB queries.
  if (matched?.exactGeometry && matched.pack.geometry) {
    const V = pre.plan.variants.length;
    make.progress?.(V, V);
    make.dealt?.();
    return buildTrees(options, pre, {
      grown: matched.pack.variants.map((v) => v.grown),
      volumes: matched.pack.variants.map((v) => v.volume),
      geometry: matched.pack.geometry,
    });
  }
  // (A host's own growing is its own: never kept, and never in a worker, which cannot be handed a function.)
  const keep = make.cache !== false && !options.grow;
  const most = make.workers === false || options.grow ? 0 : Math.max(1, Math.floor(make.workers ?? defaultWorkers()));
  // (The workers made first, to start in the page's next turn: made with their jobs, they would wait out whatever
  // holds the page then (a host building its scene) before they could begin.)
  if (most > 0) makeWorkersAhead(Math.min(most, options.trees instanceof Float32Array ? Math.floor(options.trees.length / TREE_STRIDE) : options.trees.length));
  // (The host told once the growing and the palms' jobs are with the workers: `dealt`.)
  let growDealt!: () => void;
  const growHanded = new Promise<void>((r) => (growDealt = r));
  let palmDealt!: () => void;
  const palmHanded = new Promise<void>((r) => (palmDealt = r));
  let told = false;
  const tellDealt = () => {
    if (told) return;
    told = true;
    make.dealt?.();
  };
  void Promise.all([growHanded, palmHanded]).then(tellDealt);
  try {
    return await grownAndPut(options, make, pre, keep, most, growDealt, palmDealt, matched?.byKey);
  } finally {
    growDealt();
    palmDealt();
  }
}

/** `createTreesAsync`, once it has its plan: the variants grown, the palms' pictures laid, the trees put together. */
async function grownAndPut(
  options: TreesOptions,
  make: MakeTreesOptions,
  pre: TreesPlan,
  keep: boolean,
  most: number,
  growDealt: () => void,
  palmDealt: () => void,
  cookedByKey?: Map<string, CookedVariantEntry>,
): Promise<Trees> {
  await yieldToPage();
  const species = options.species;
  const variants = pre.plan.variants;
  if (keep) await pruneStored();
  let done = 0;
  const told = <T>(v: T): T => {
    make.progress?.(++done, variants.length);
    return v;
  };
  /** A job in a worker, or on the page where none can be had; `posted`, once it is with a worker or begun here. */
  const run = async <T = GrownVariant | PalmMips>(job: Job, how: { cost?: number; now?: boolean; posted?: () => void } = {}): Promise<T> => {
    if (most > 0 && canUseWorkers()) {
      try {
        // (A cooked tree goes as a copy, its buffers handed over: the page keeps its own, to draw with, and to build from here if no worker can.)
        const sent = job.kind === "wood"
          ? { ...job, grown: withOwnBuffers(job.grown), ...(job.farLight ? { farLight: withOwnBuffers(job.farLight) } : {}) }
          : job;
        const transfer = sent.kind === "wood"
          ? [...buffersOf(sent.grown), ...(sent.farLight ? buffersOf(sent.farLight) : [])]
          : undefined;
        return await inWorker<T>(sent, most, transfer ? { ...how, transfer } : how);
      } catch (err) {
        if (!(err instanceof WorkerGone)) throw err;
      }
    }
    how.posted?.();
    await yieldToPage();
    return runJob(job) as Promise<T>;
  };
  // (The palms' atlas first, its jobs ahead of the growing: the look's pictures laid, so the trees start with them; or, with none, drawn.)
  const palmsLikely = variants.some((v) => species[v.species]?.architecture === "palm");
  const scanOpts = options.scans === false ? null : (options.scans ?? {});
  const palming = palmsLikely
    ? (async () => {
        if (scanOpts !== null) {
          const look: TreeLook = options.look ?? "stylized";
          const laid = laidPalmMips(look === "real" ? "real" : "painted", scanSource(scanOpts.base), keep, most);
          void laid.dealt.then(palmDealt);
          try {
            await laid.made.promise;
            return;
          } catch {
            // (As `createTrees` does: drawn until they can be had.)
          }
        }
        if (!drawnPalms) {
          const drawn = (await run({ kind: "drawnPalms", keep }, { posted: palmDealt })) as PalmMips;
          drawnPalms ??= drawn;
        }
        palmDealt();
      })()
    : (palmDealt(), Promise.resolve());
  const prepareFarClump = options.farMode === "leaves" && !resolveFoliageSetup(options).useCambiumTwigs;
  const farMaxBones = prepareFarClump ? Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(options.maxBones ?? ENGINE_MAX_BONES))) : undefined;
  const growing: Promise<GrownVariant[]> = options.grow
    ? (async () => {
        growDealt();
        const out: GrownVariant[] = [];
        for (const v of variants) {
          await yieldToPage();
          const grown = growVariant(options, growArgs(options, v));
          out.push(told({ grown, volume: bakeLight(grown, { lai: laiOf(species[v.species]) }) }));
        }
        return out;
      })()
    : (async () => {
        const jobs: Job[] = variants.map((v, i) => ({ kind: "grow", args: growArgs(options, v), lai: laiOf(species[v.species]), wood: { v: i, ownRoots: pre.globalOwnRoots, real: options.look === "real" }, ...(farMaxBones ? { farMaxBones } : {}), keep }));
        const cookedHits: (GrownVariant | null)[] = cookedByKey
          ? variants.map((v) => {
              const hit = cookedByKey.get(shapeKeyOf(options, v));
              return hit ? { grown: hit.grown, volume: hit.volume } : null;
            })
          : variants.map(() => null);
        // Look up in IndexedDB only the variants not already served by `cooked`.
        const needKeep = jobs.filter((_, i) => !cookedHits[i]);
        const looks = Math.max(1, Math.min(most, Math.max(1, needKeep.length)));
        const share = Math.ceil(needKeep.length / looks);
        const keptNeed: (GrownVariant | null)[] = keep && needKeep.length > 0
          ? (await Promise.all(Array.from({ length: looks }, (_, k) => run({ kind: "keptAll", of: needKeep.slice(k * share, (k + 1) * share), keep: false }, { now: true }) as unknown as Promise<(GrownVariant | null)[]>))).flat()
          : needKeep.map(() => null);
        let needAt = 0;
        const kept: (GrownVariant | null)[] = jobs.map((_, i) => cookedHits[i] ?? keptNeed[needAt++]);
        // (A cooked tree comes grown and lit, and only its wood is to build: seconds for a course's shapes, so in the workers
        // too, or here a shape at a turn. Built with the rest put together, it would hold the page for all of it.)
        const work = kept.map((k, i): Job | null => {
          if (!k) return { ...jobs[i], keep: keep ? "put" : false } as Job;
          if (k.wood) return null;
          let farLight: (NonNullable<Extract<Job, { kind: "wood" }>["farLight"]>) | undefined;
          if (farMaxBones && !k.grown.palm && k.grown.clumps.count > 0) {
            const q = getQuantizedLight(k.volume);
            farLight = {
              nx: k.volume.nx,
              ny: k.volume.ny,
              nz: k.volume.nz,
              min: k.volume.min,
              size: k.volume.size,
              ...(q ? { sigmaQ: q.sigmaQ, skyQ: q.skyQ } : { sigma: k.volume.sigma, sky: k.volume.sky }),
              maxBones: farMaxBones,
            };
          }
          return { kind: "wood", grown: k.grown, wood: { v: i, ownRoots: pre.globalOwnRoots, real: options.look === "real" }, ...(farLight ? { farLight } : {}), keep: false };
        });
        // (Each with how long it is likely to take beside the others: the workers' shares are dealt by it.)
        let left = work.filter((w) => w).length;
        if (left === 0) growDealt();
        const posted = () => --left === 0 && growDealt();
        return Promise.all(
          work.map(async (job, i) => {
            const k = kept[i];
            if (!job) return told(k!);
            const cost = growCost(variants[i].size);
            if (!k) return told(await run<GrownVariant>(job, { cost, posted }));
            return told({ ...k, wood: await run<VariantWood>(job, { cost: cost * WOOD_COST, posted }) });
          }),
        );
      })();
  const [made] = await Promise.all([growing, palming]);
  const wood = made.every((m) => m.wood) ? made.map((m) => m.wood!) : undefined;
  const farTwigs = farMaxBones && made.some((m) => m.wood?.farTwigs && m.wood.farMaxBones === farMaxBones)
    ? made.map((m) => {
        const f = m.wood?.farMaxBones === farMaxBones ? m.wood.farTwigs : undefined;
        if (m.wood) m.wood.farTwigs = undefined;
        return f;
      })
    : undefined;
  // (Put together a step at a time, the page given its turn whenever a frame's worth has gone by.)
  const steps = buildSteps(options, pre, { grown: made.map((m) => m.grown), volumes: made.map((m) => m.volume), ...(wood ? { wood } : {}), ...(farTwigs ? { farTwigs } : {}) });
  for (;;) {
    await yieldToPage();
    const until = performance.now() + STEP_MS;
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
      if (performance.now() >= until) break;
    }
  }
}

/** How many near trees a set gives bones of their own (promoted), at most. */
const TREE_BONE_PROMOTED = 64;
/**
 * How many trees a stand-in has (`createTreesStandIn`): more than `TREE_BONE_PROMOTED`, for a set with as many
 * or fewer draws its trees without the fade by distance a larger set's shaders have.
 */
const STAND_IN_TREES = TREE_BONE_PROMOTED + 1;

/**
 * A stand-in for the set `createTreesAsync(options)` makes, to make its render pipelines before it is grown: a
 * few trees, the first of each species the set has (each kind of piece the set draws, its feet, fronds and
 * sheets among them), one shape each, grown as `createTreesAsync` grows them, and kept as its shapes are (`cache`). Its meshes draw with
 * the same shaders as the whole set's, whatever its number of trees and shapes: compiled, three keeps their
 * pipelines for the set while the stand-in holds them.
 *
 *   const growing = createTreesAsync(options);
 *   const standIn = await createTreesStandIn(options);
 *   scene.add(standIn.object);
 *   await renderer.compileAsync(scene, camera); // the trees' render pipelines, while the set grows
 *   const trees = await growing;
 *   scene.remove(standIn.object);
 *   scene.add(trees.object);
 *   // ... and once the set has been drawn:
 *   standIn.dispose();
 *
 * Disposed before the set has been drawn, three lets go of the pipelines with it. Compile with the render target
 * the set will be drawn into (its formats and samples are a pipeline's too). The trees' compute passes are made
 * as before, when the set is first updated.
 */
export async function createTreesStandIn(options: TreesOptions, make: MakeTreesOptions = {}): Promise<Trees> {
  const packed = options.trees instanceof Float32Array ? options.trees : null;
  const list = packed ? null : (options.trees as readonly TreeInstance[]);
  const n = packed ? Math.floor(packed.length / TREE_STRIDE) : list!.length;
  const speciesOf = (i: number) => (packed ? Math.round(packed[i * TREE_STRIDE + 3]) : list![i].species);
  // The first tree of each species, each again in a row a few metres on from the first, so that each is a tree of its own.
  const firsts = new Map<number, number>();
  for (let i = 0; i < n; i++) if (!firsts.has(speciesOf(i))) firsts.set(speciesOf(i), i);
  const kinds = [...firsts.values()];
  const from = kinds.length === 0 ? [] : Array.from({ length: Math.max(STAND_IN_TREES, kinds.length) }, (_, i) => kinds[i % kinds.length]);
  /** A per-tree list or packed array of the set's, for the stand-in's trees (`from`). */
  const pick = <A extends ArrayLike<unknown>>(a: A | undefined): A | undefined => {
    if (!a || typeof a !== "object" || n === 0) return a;
    const stride = Math.max(1, Math.floor(a.length / n));
    const out: unknown[] = [];
    for (const i of from) for (let k = 0; k < stride; k++) out.push(a[i * stride + k]);
    const Typed = (a as unknown as { constructor: new (x: unknown[]) => A }).constructor;
    return Array.isArray(a) ? (out as unknown as A) : new Typed(out);
  };
  const x0 = packed ? packed[0] : (list![0]?.x ?? 0);
  const trees = packed
    ? (() => {
        const out = pick(packed)!;
        from.forEach((_, i) => (out[i * TREE_STRIDE] = x0 + 4 * i));
        return out;
      })()
    : from.map((i, k) => ({ ...list![i], x: x0 + 4 * k, z: list![kinds[0]].z }));
  const roots = options.roots instanceof Float32Array ? new Float32Array(0) : options.roots?.filter((r) => kinds.includes(r.tree)).map((r) => ({ ...r, tree: from.indexOf(r.tree) }));
  return createTreesAsync(
    {
      ...options,
      trees,
      stands: pick(options.stands),
      prunings: pick(options.prunings),
      leans: pick(options.leans),
      tints: pick(options.tints),
      ownRoots: typeof options.ownRoots === "boolean" ? options.ownRoots : pick(options.ownRoots),
      roots,
      stump: typeof options.stump === "number" ? options.stump : pick(options.stump),
      feet: pick(options.feet),
      variants: { ...options.variants, mostShapes: 1 },
      ...(options.shapes && options.shapes !== "pack" ? { shapes: options.shapes.filter((v, i, all) => firsts.has(v.species) && all.findIndex((o) => o.species === v.species) === i) } : {}),
    },
    make,
  );
}

/** The variants grown and their boxes of light, when made beforehand (`createTreesAsync` or `cooked`). */
interface Made {
  grown: GrownTree[];
  volumes: LightVolume[];
  /** Each variant's wood, built alone (work.ts): laid together (`joinPieces`), it is the wood built at once. */
  wood?: VariantWood[];
  /** Optional per-variant packed clump far-leaf twigs precomputed in workers when `options.farMode === "leaves"`. */
  farTwigs?: (Float32Array | undefined)[];
  /** Pre-meshed, bone-rigged, FP16-encoded GPU asset pack (`cookTrees`). */
  geometry?: CookedGeometryData;
  /** Pre-packed placement & foot storage buffer (`cookTrees`) bypassing `treesPlan`. */
  instances?: CookedInstancesData;
}

/** Resolve look/scan configuration shared between live tree building and `cookTrees`. */
function resolveFoliageSetup(options: TreesOptions) {
  const model = options.growthModel ?? "classic";
  const look: TreeLook = options.look ?? "stylized";
  const real = look === "real";
  const scanOpts = options.scans === false ? null : (options.scans ?? {});
  const scanned = real && scanOpts !== null;
  const source = scanSource(scanOpts?.base);
  const seasonal = model === "seasonal" && !options.grow;
  const cambium = model === "cambium" && !options.grow;
  const instanced = real && options.foliage === "instanced";
  const shared = instanced || (real && options.foliage === "shared");
  const useCambiumTwigs = !shared && model === "cambium" && real;
  const shootFoliage = scanOpts?.shootFoliage ?? (shared || seasonal || cambium);
  const bakedPineConfig = scanOpts && scanOpts.bakedPineShoots ? (scanOpts.bakedPineShoots === true ? {} : scanOpts.bakedPineShoots) : null;
  const bakedPineEnabled = scanned && bakedPineConfig !== null && !useCambiumTwigs && !instanced;
  const useShootPads = (sp: TreeSpecies, sl: ScanLook) => {
    const own = scanOpts?.looks?.[sp.name];
    return shootFoliage && sl.spray === "tufts" && !!sl.cushion && !own?.cushion && !own?.cushionFar;
  };
  const foliageLook = (sp: TreeSpecies): ScanLook => {
    let sl = scanLookOf(sp, scanOpts?.looks, !shared && model === "cambium");
    // Mature Scots pine keeps greyer plates up its main limbs. The copper flakes are most
    // apparent toward the upper branches; don't wash an entire fork in the same orange.
    if ((shared || seasonal || cambium) && sl.upper?.set === "pineFlakes" && !scanOpts?.looks?.[sp.name]?.upper) {
      sl = { ...sl, upper: { ...sl.upper, from: 0.27, to: 0.74, color: "#b48265" } };
    }
    if (sl.branchSpray) return { ...sl, cushion: undefined, cushionFar: undefined };
    // Make each pad out of needle tufts. A whole canopy photograph at every shoot obscures the forks.
    return useShootPads(sp, sl) ? { ...sl, cushion: "drawn", cushionFar: undefined, cushionSize: scanOpts?.looks?.[sp.name]?.cushionSize ?? 1.5 } : sl;
  };
  const detailFor = (sp: TreeSpecies, l: ScanLook): FixedCards["close"] => {
    if (instanced || !scanned || !shootFoliage || l.flowers) return;
    if (bakedPineEnabled && isBakedPineSpecies(sp, l)) return;
    const needles = l.spray === "tufts";
    if (!needles && !(sp.architecture === "broadleaf" && ["alternate", "opposite", "hanging", "weeping"].includes(l.spray))) return;
    const branched = l.spray === "alternate" || l.spray === "opposite"
      ? { reach: 1.44 * nearCardHalf(l), perSpray: l.perSpray, gather: l.gather } : undefined;
    return { needles, replaceBough: needles && !!l.branchSpray, needlesPerFascicle: l.needlesPerFascicle, paired: l.spray === "opposite",
      length: needles ? needleOf(l) : l.leafCm / 100, hang: l.hang ?? 0, branched };
  };
  return {
    look,
    real,
    scanOpts,
    scanned,
    source,
    shared,
    instanced,
    useCambiumTwigs,
    shootFoliage,
    bakedPineConfig,
    bakedPineEnabled,
    useShootPads,
    foliageLook,
    detailFor,
    lobed: !real && look !== "stylized",
  };
}

function hasTwigAssets(setup: ReturnType<typeof resolveFoliageSetup>, grown: readonly GrownTree[]): boolean {
  if (setup.instanced) return grown.some(g => !g.palm && g.clumps.count > 0);
  return setup.useCambiumTwigs && grown.some(g => !g.palm && (g.cambium?.twigs.count ?? 0) > 0);
}

/** Build bone rigs, wind rigs, foliage cards/sheets/dabs/fronds, wood pieces, and bind `aBone`. */
function buildVariantFoliageAndWood(params: {
  options: TreesOptions;
  pre: TreesPlan;
  grown: GrownTree[];
  looks: ScanLook[];
  setup: ReturnType<typeof resolveFoliageSetup>;
  closeByVariant: FixedCards["close"][];
  builtWood?: VariantWood[];
  lobes?: ReturnType<typeof crownLobes>[];
  boneRigs?: ReturnType<typeof buildTreeBoneRig>[];
  forDrawing?: boolean;
}) {
  const { options, pre, grown, looks, setup, closeByVariant, builtWood, forDrawing } = params;
  const { look, real, scanned, lobed } = setup;
  const species = options.species;
  const { plan, globalOwnRoots } = pre;
  const halfVertices = (options.vertices ?? "half") === "half";
  const isPalm = grown.map((g) => !!g.palm);
  const lobeShape = LOOK_LOBES[look];
  const lobes = params.lobes ?? (lobed ? grown.map((g) => crownLobes(g.clumps, Math.min(MAX_LOBES, lobeCount(g, lobeShape.share, lobeShape.least, lobeShape.most)))) : []);
  const engineMaxBones = Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(options.maxBones ?? ENGINE_MAX_BONES)));
  const boneRigs = params.boneRigs ?? grown.map((g) => buildTreeBoneRig(g, { maxBones: engineMaxBones }));
  const rigLookups = boneRigLookups(boneRigs);
  const joinedDrawn = new Map<Pieces, Drawn>();
  const halfBones = new Map<Pieces, THREE.BufferAttribute>();
  const sheetKinds = look === "painterly" || real ? plan.variants.map((v) => sheetKindOf(species[v.species])) : plan.variants.map(() => -1);
  const sheeted = sheetKinds.map((k) => k >= 0);
  const closedOf = (sp: number) => Math.min(1, Math.max(0, (CUSHION_OPEN - species[sp].openness) / (CUSHION_OPEN - CUSHION_CLOSED))) ** 2;
  const cushionCardsOf = (sp: number) => looks[sp].cushionCards ?? Math.round(1 + (CUSHION_CARDS - 1) * closedOf(sp));
  const cushionSizeByClosed = (sp: number) => CUSHION_SIZE_OPEN + (CUSHION_SIZE - CUSHION_SIZE_OPEN) * closedOf(sp);
  const cushionSizeOf = (sp: number) => looks[sp].cushionSize ?? cushionSizeByClosed(sp);
  // A graft list changes both card density and placement. Use only the common clump + skeleton
  // contract for shared foliage. Preserve the original tree for wind, wood, caching and callers.
  const foliageGrown = setup.shared
    ? grown.map((g) => g.grafts ? { ...g, grafts: undefined } : g)
    : setup.useCambiumTwigs
      ? grown.map((g) => (!g.palm && (g.cambium?.twigs.count ?? 0) > 0 ? { ...g, clumps: { ...g.clumps, count: 0 } } : g))
      : grown;
  const fixedCards: (FixedCards | null)[] = plan.variants.map((v, vIdx) => {
    const l = looks[v.species];
    const half = scanned ? nearCardHalf(l) : 0;
    if (half <= 0) return null;
    const sp = species[v.species];
    const hasGrafts = (foliageGrown[vIdx]?.grafts?.count ?? 0) > 0;
    return l.spray === "whole" || l.spray === "fan" ? { half, fill: 1, most: 2, big: 0, bigSize: 1, hang: 0 } : l.spray === "tufts"
      ? l.cushion
        ? { half, fill: (PINE_FILL + PINE_FILL_DENSE * (1 - sp.openness)) * CUSHION_TUFTS, most: 28, big: cushionCardsOf(v.species), bigSize: cushionSizeOf(v.species), hang: 0, rise: 0.8, clothe: 3 }
        : hasGrafts && sp.openness >= 0.38
          ? { half, fill: (PINE_FILL + PINE_FILL_DENSE * (1 - sp.openness)) * (sp.openness >= 0.55 ? 0.92 : 1.12), most: l.branchSpray ? 28 : 44, big: sp.openness >= 0.52 ? 0 : 1, bigSize: 0.62, hang: 0, rise: l.branchSpray ? 0.48 : 0.82, clothe: sp.openness >= 0.52 ? 2 : 4 }
          : { half, fill: PINE_FILL + PINE_FILL_DENSE * (1 - sp.openness), most: l.branchSpray ? 25 : 42, big: l.branchSpray ? (l.cushionCards ?? 3) : sp.openness >= 0.45 ? 1 : 2, bigSize: l.branchSpray ? (l.cushionSize ?? 1) : 0.78, hang: 0, rise: l.branchSpray ? 0.48 : 0.82, clothe: 5 }
      : l.spray === "sprays"
        ? l.cushion
          ? { half, fill: 0.5 * (l.padThick ? 1 : CUSHION_SPRAYS), most: 24, big: cushionCardsOf(v.species), bigSize: cushionSizeOf(v.species), hang: l.padThick ? PAD_SPRAY_HANG : 0, clothe: l.padThick ? PAD_CLOTHE : 0 }
          : { half, fill: 0.58, most: 40, big: 1, bigSize: 0.82, hang: l.hang ?? 0, clothe: 2 }
        : hasGrafts && sp.openness >= 0.34
          ? { half, fill: 0.68, most: 44, big: sp.openness >= 0.40 ? 0 : 1, bigSize: 0.64, hang: l.hang ?? 0, hangTop: l.spray === "weeping" ? WEEPING_HANG_TOP : 0, lift: clothed(sp), clothe: 3 }
          : { half, fill: 0.62, most: 42, big: sp.openness >= 0.35 ? 1 : 2, bigSize: 0.76, hang: l.hang ?? 0, hangTop: l.spray === "weeping" ? WEEPING_HANG_TOP : 0, lift: clothed(sp), clothe: 3 };
  });
  for (let i = 0; i < fixedCards.length; i++) {
    const cards = fixedCards[i];
    if (cards) {
      cards.close = closeByVariant[i];
      cards.instanced = setup.instanced;
    }
  }
  const noDabs = sheeted.map((k, v) => k || isPalm[v]);
  const midRises = plan.variants.map((v) => (looks[v.species].branchSpray ? 0.48 : looks[v.species].spray === "tufts" ? PINE_MID_RISE : 0));
  const cushioned = plan.variants.map((v) => scanned && !!looks[v.species].cushion);
  const midSizes = plan.variants.map((v) => {
    const l = looks[v.species];
    if (!scanned) return 1.06;
    if (l.branchSpray) return (l.cushionSize ?? 1) * 1.10;
    if (l.cushionFar) return CANOPY_SIZE;
    if (!l.cushion) return 1.06;
    return Math.max(
      ((1.45 - CUSHION_MID_OPEN * (1 - closedOf(v.species))) * cushionSizeOf(v.species)) / cushionSizeByClosed(v.species),
      l.padThick ? cushionSizeOf(v.species) * PAD_MID : 0,
    );
  });
  const foliageNoDabs = setup.useCambiumTwigs
    ? grown.map((g, v) => noDabs[v] || (!g.palm && (g.cambium?.twigs.count ?? 0) > 0))
    : noDabs;
  const foliageNoDabsFar = setup.useCambiumTwigs
    ? grown.map((g, v) => isPalm[v] || (!g.palm && (g.cambium?.twigs.count ?? 0) > 0))
    : isPalm;
  const shapes = tierShapesOf(real);
  const dabSets: Pieces[] = shapes.map((s, t) =>
    real && t === 0
      ? cardPieces(foliageGrown, 12, 0.8, foliageNoDabs, fixedCards, undefined, cushioned, undefined, true, undefined, shapes[0])
      : real && t === 1
        ? cardPieces(foliageGrown, 4, 1.06, foliageNoDabs, undefined, midRises, cushioned, midSizes, false, setup.shared ? fixedCards : undefined, shapes[0])
        : lobed
          ? withLobes(dabPieces(foliageGrown, s, "leaves", t <= 1 ? foliageNoDabs : foliageNoDabsFar), lobes)
          : dabPieces(foliageGrown, s, "leaves", foliageNoDabsFar),
  );
  const frondSets: Pieces[] = shapes.map((_, t) => palmPieces(grown, t));
  const sheetSets: Pieces[] = shapes.map((_, t) => {
    const p = sheetPieces(foliageGrown, t <= 1 ? sheetKinds : sheetKinds.map(() => -1), t === 1, shapes[0]);
    return lobed ? withLobes(p, lobes) : p;
  });
  const strokeSets: Pieces[] = shapes.map((s) => dabPieces(grown, s, "stroke"));
  const joinWood = (parts: Pieces[]): Pieces => {
    if (forDrawing) {
      const { pieces, drawn } = joinedForDrawing(parts, boneRigs, rigLookups, halfVertices);
      joinedDrawn.set(pieces, drawn);
      return pieces;
    }
    return joinPieces(parts);
  };
  const nearWood = builtWood
    ? { upper: joinWood(builtWood.map((w) => w.upper)), footClose: joinWood(builtWood.map((w) => w.footClose)), footFar: joinWood(builtWood.map((w) => w.footFar)) }
    : splitNearWoodPieces(grown, shapes[0], globalOwnRoots);
  const woodSets: Pieces[] = shapes.map((s, t) =>
    t === 0 ? nearWood.upper : builtWood ? joinWood(builtWood.map((w) => (t === 1 ? w.mid : w.far))) : woodPieces(grown, s, globalOwnRoots, false),
  );
  for (const w of builtWood ?? []) for (const p of [w.upper, w.footClose, w.footFar, w.mid, w.far]) letGoOfPieces(p);
  let boneScratch = new Float32Array(0);
  const withBoneAttr = (sets: Pieces[], kind: "wood" | "foliage" | "sheet" | "stroke" | "palm") => {
    for (const s of sets) {
      if (s.index.length === 0 || joinedDrawn.has(s)) continue;
      if (forDrawing && halfVertices && heldHalf("aBone", frondSets.includes(s)) && s.attributes.position && s.attributes.aLimb) {
        const n = (s.attributes.position.array.length / 3) * 2;
        if (boneScratch.length < n) boneScratch = new Float32Array(n);
        bindPiecesToBoneRig(s.attributes, boneRigs, kind, s.vertexNodes, { lookups: rigLookups, out: boneScratch });
        const laid = halfLaid(n / 2, 2);
        laid.put(boneScratch.subarray(0, n));
        halfBones.set(s, laid.attribute());
        s.attributes.aBone = { array: new Float32Array(0), size: 2 };
      } else {
        s.attributes.aBone = { array: bindPiecesToBoneRig(s.attributes, boneRigs, kind, s.vertexNodes, { lookups: rigLookups }), size: 2 };
      }
    }
  };
  withBoneAttr(dabSets, "foliage");
  withBoneAttr(sheetSets, "sheet");
  withBoneAttr(strokeSets, "stroke");
  withBoneAttr(frondSets, "palm");
  withBoneAttr(woodSets, "wood");
  withBoneAttr([nearWood.footClose, nearWood.footFar], "wood");
  return { sheeted, lobes, boneRigs, dabSets, frondSets, sheetSets, strokeSets, woodSets, nearWood, joinedDrawn, halfBones };
}

/**
 * Pre-cook all variants, radiative light volumes, bone rigs, wind rigs, and FP16-quantized meshes for a forest
 * into a `CookedTreesPack` (serialize via `packCookedTrees`). Eliminates runtime tree growth and meshing.
 */
export function cookTrees(options: TreesOptions, cookOpts: CookTreesOptions = {}): CookedTreesPack {
  const pre = treesPlan(options);
  const species = options.species;
  const setup = resolveFoliageSetup(options);
  const grown = pre.plan.variants.map((v) => growVariant(options, growArgs(options, v)));
  const volumes = grown.map((g, i) => bakeLight(g, { lai: laiOf(species[pre.plan.variants[i].species]) }));
  const includeGeometry = cookOpts.includeGeometry !== false;
  const keepGrafts = cookOpts.keepGrafts ?? !includeGeometry;
  const maxBones = Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(cookOpts.maxBones ?? options.maxBones ?? ENGINE_MAX_BONES)));
  const vertices: "half" | "full" = options.vertices ?? "half";

  let geometry: CookedGeometryData | undefined;
  if (includeGeometry) {
    const looks = species.map(setup.foliageLook);
    const closeByVariant = pre.plan.variants.map((v) => setup.detailFor(species[v.species], looks[v.species]));
    const isPalm = grown.map((g) => !!g.palm);
    const impBounds = grown.map((g) => impostorBounds(g));
    const windRigs = pre.plan.variants.map((v, i) => computeVariantWindRig(grown[i], species[v.species]));
    const lobeShape = LOOK_LOBES[setup.look];
    const lobes = setup.lobed ? grown.map((g) => crownLobes(g.clumps, Math.min(MAX_LOBES, lobeCount(g, lobeShape.share, lobeShape.least, lobeShape.most)))) : [];
    const boneRigs = grown.map((g) => buildTreeBoneRig(g, { maxBones }));
    const packedRigs = boneRigs.map((rig, i) => packVariantBoneRig(rig, grown[i], isPalm[i], species[pre.plan.variants[i].species].architecture));
    const built = buildVariantFoliageAndWood({
      options: { ...options, maxBones },
      pre,
      grown,
      looks,
      setup,
      closeByVariant,
      lobes,
      boneRigs,
    });
    const finalizePieces = (p: Pieces, isFrondSet: boolean): Pieces => {
      const attrs: Pieces["attributes"] = {};
      for (const [name, a] of Object.entries(p.attributes)) {
        if (vertices === "half" && heldHalf(name, isFrondSet)) {
          attrs[name] = { array: new Float32Array(0), size: a.size, halfBits: encodeHalfBits(a.array, a.size) };
        } else {
          attrs[name] = { array: a.array, size: a.size };
        }
      }
      let idx: Uint32Array | Uint16Array = p.index;
      if (idx instanceof Uint32Array) {
        let most = 0;
        for (let i = 0; i < idx.length; i++) if (idx[i] > most) most = idx[i];
        if (most < 0x10000) idx = new Uint16Array(idx);
      }
      return { attributes: attrs, index: idx, ranges: p.ranges };
    };
    const model = options.growthModel ?? "classic";
    const usedSpecies = [...new Set(pre.plan.variants.map((v) => v.species))].sort((a, b) => a - b);
    let placeholderMips: Pixels[] | undefined;
    if (setup.look === "stylized") {
      placeholderMips = (atlasMips.dabs ??= coverageMips(makeDabPixels(), 128, ALPHA_CUT, 0));
    } else if (setup.scanned && built.dabSets.some((d) => d.index.length > 0)) {
      const cardRows = Math.max(1, usedSpecies.length);
      const C = 32;
      const drawn = getLeafAtlasPixels();
      const px: Pixels = { data: new Uint8Array(SPRAY_COLS * C * cardRows * C * 4), width: SPRAY_COLS * C, height: cardRows * C };
      usedSpecies.forEach((sp, row) => {
        const kind = Math.max(0, LEAF_KIND_ROWS.indexOf(species[sp].leafKind));
        for (let c = 0; c < SPRAY_COLS; c++) {
          const { u0, v0 } = leafCell(kind, c % 2);
          const sx = Math.round(u0 * drawn.width);
          const sy = Math.round(v0 * drawn.height);
          const step = Math.max(1, Math.floor(256 / C));
          for (let j = 0; j < C; j++) {
            const srcRow = (sy + j * step) * drawn.width + sx;
            const dstRow = (row * C + j) * px.width + c * C;
            for (let i = 0; i < C; i++) {
              const si = (srcRow + i * step) * 4;
              const di = (dstRow + i) * 4;
              px.data[di] = drawn.data[si];
              px.data[di + 1] = drawn.data[si + 1];
              px.data[di + 2] = drawn.data[si + 2];
              px.data[di + 3] = drawn.data[si + 3];
            }
          }
        }
        if (setup.detailFor(species[sp], looks[sp])) drawCloseOrgans(px, row, C, undefined, looks[sp]);
      });
      placeholderMips = coverageMips(px, C, ALPHA_CUT, 0);
    }
    const seasonalSig = seasonalSigOf(model === "seasonal" ? options.seasonal : undefined);
    const cambiumSig = cambiumSigOf(model === "cambium" ? options.cambium : undefined);
    const placeholderPalmMips = grown.some((g) => g.palm)
      ? { levels: drawnPalmMips().levels.slice(3), means: drawnPalmMips().means }
      : undefined;
    const { sig: instSig } = instancesSigOf(options);
    const instances: CookedInstancesData = {
      sig: instSig,
      tintSig: tintSigOf(species, options.tints),
      N: pre.N,
      variants: pre.plan.variants,
      treeData: buildPackedTreeData(pre),
      baseOwnRoots: pre.baseOwnRoots,
    };
    const lightAtlas = packLightAtlas(volumes);
    let cambiumReal: CookedCambiumRealData | undefined;
    if (hasTwigAssets(setup, grown)) {
      const protoBank = buildTwigPrototypeBank(species, usedSpecies, looks, setup.scanned, setup.instanced ? undefined : options.cambium?.dna, setup.instanced);
      const packedReal = packTwigAssets(grown, pre.plan.variants, boneRigs,
        setup.instanced ? { volumes, buckets: protoBank.speciesBucket } : undefined, clothedSpecies(protoBank.speciesDna, looks, setup.scanned));
      cambiumReal = {
        ...packedReal,
        protoVerts: protoBank.protoVerts,
        protoOffsets: protoBank.protoOffsets,
        bucketMaxVerts: protoBank.bucketMaxVerts,
        bucketHasSpecies: protoBank.bucketHasSpecies,
      };
    }
    geometry = {
      look: setup.look,
      ownRoots: pre.globalOwnRoots,
      maxBones,
      scansSig: scansSigOf(options.scans, setup.look, model, options.foliage),
      vertices,
      seasonalSig,
      cambiumSig,
      lobes,
      boneRigs,
      windRigs,
      packedRigs,
      impBounds,
      dabSets: built.dabSets.map((s) => finalizePieces(s, false)),
      sheetSets: built.sheetSets.map((s) => finalizePieces(s, false)),
      strokeSets: built.strokeSets.map((s) => finalizePieces(s, false)),
      frondSets: built.frondSets.map((s) => finalizePieces(s, true)),
      woodSets: built.woodSets.map((s) => finalizePieces(s, false)),
      footClose: finalizePieces(built.nearWood.footClose, false),
      footFar: finalizePieces(built.nearWood.footFar, false),
      lightAtlas,
      ...(cambiumReal ? { cambiumReal } : {}),
      ...(placeholderMips ? { placeholderMips } : {}),
      ...(placeholderPalmMips ? { placeholderPalmMips } : {}),
      instances,
    };
  }

  const variants: CookedVariantEntry[] = pre.plan.variants.map((v, i) => {
    const g = grown[i];
    const storedGrown: GrownTree = keepGrafts || !g.grafts
      ? g
      : {
          size: g.size,
          skeleton: g.skeleton,
          clumps: g.clumps,
          ...(g.nodeState ? { nodeState: g.nodeState } : {}),
          ...(g.clumpEthylene ? { clumpEthylene: g.clumpEthylene } : {}),
          ...(g.forkSections ? { forkSections: g.forkSections } : {}),
          ...(g.joinedForks !== undefined ? { joinedForks: g.joinedForks } : {}),
          ...(g.buttress !== undefined ? { buttress: g.buttress } : {}),
          ...(g.habit ? { habit: g.habit } : {}),
          ...(g.palm ? { palm: g.palm } : {}),
          ...(g.leafArea !== undefined ? { leafArea: g.leafArea } : {}),
          ...(g.clumpShare !== undefined ? { clumpShare: g.clumpShare } : {}),
          ...(g.singleStem !== undefined ? { singleStem: g.singleStem } : {}),
          ...(g.cambium ? { cambium: g.cambium } : {}),
        };
    return {
      key: shapeKeyOf(options, v),
      speciesName: species[v.species].name,
      card: cardOf(options, v, g),
      grown: storedGrown,
      volume: volumes[i],
    };
  });

  return {
    version: 1,
    growthModel: options.growthModel ?? "classic",
    ...(setup.useCambiumTwigs ? { cambiumTwigs: true } : {}),
    variants,
    ...(geometry ? { geometry } : {}),
  };
}

/** A baked shape's card (`ShapeCard`). */
function cardOf(options: TreesOptions, v: Variant, g: GrownTree): ShapeCard {
  const sp = options.species[v.species];
  const cambium = options.growthModel === "cambium";
  const alone = { size: g.size, yaw: 0, mirror: 1, leanX: 0, leanZ: 0 };
  const grownSize = grownSizeOf(g);
  return {
    key: shapeKeyOf(options, v),
    species: sp.name,
    size: g.size,
    ...(grownSize ? { grownSize } : {}),
    seed: v.seed,
    standing: v.standing,
    stand: v.stand,
    ...(v.pruning ? { pruning: v.pruning } : {}),
    ...(v.singleStem ? { singleStem: true } : {}),
    ...(v.stemCount !== undefined ? { stemCount: v.stemCount } : {}),
    growthModel: options.growthModel ?? "classic",
    ...(cambium ? { ideal: Math.min(1, Math.max(0, options.cambium?.ideal ?? 0)), growthRecipe: CAMBIUM_GROWTH_RECIPE } : {}),
    foot: footOf(sp, { x: 0, y: 0, z: 0, yaw: 0, seed: v.seed, ...g.size }, { stands: false, mirror: false, lean: 0 }),
    ...(g.cambium ? { grownFoot: cambiumFootOf(g, alone) } : {}),
  };
}

/** The foot of a tree already placed, from its numbers alone (`footOf`), turned as the tree is. */
function footOfPlaced(sp: TreeSpecies, p: Placement, packed: Float32Array, i: number, stump: number | null, options: VariantOptions): TreeFoot {
  const seed = packed[i * TREE_STRIDE + 9];
  const hostLean = options.leans && i * 2 + 1 < options.leans.length ? ([options.leans[i * 2], options.leans[i * 2 + 1]] as const) : undefined;
  return footOf(
    sp,
    { x: p.x, y: p.y, z: p.z, yaw: p.yaw, ...(Number.isFinite(seed) ? { seed } : {}), ...p.size, ...(p.standing === "open" && !slopeOf(p.stand) ? {} : { stand: p.stand }), ...(stump !== null ? { stump } : {}) },
    { stands: options.stands, mirror: options.mirror, lean: options.lean, hostLean },
  );
}

/** One tree's rows (`TREE_ROWS`), as the shaders read them. `mode`: 1 a Raile stump of `stump`, 2 a foot it was given, at `footAt`; 0 its own. */
function writeTreeRows(treeData: Float32Array, i: number, p: Placement, flags: number, mode: number, stump: number, footAt: number): void {
  const st = p.stand;
  const most = st.enclosure + st.lopsided;
  // (A shrub in a wood is grown as in the open but lit as where it stands.)
  const by = p.standing !== "open" || standingOf(st) !== "open" ? 1 : Math.min(1, Math.max(0, (most - 0.3) / 0.2));
  const top = Math.min(1000, Math.round(10 * st.canopy * p.size.height));
  const off = Math.min(1023, Math.round(10 * p.size.crownRadius * (1 + st.gap)));
  treeData.set(
    [
      p.x, p.y, p.z, p.yaw,
      p.size.height, p.size.crownBase, p.size.crownRadius, p.size.trunkRadius,
      p.tint[0], p.tint[1], p.tint[2], p.own,
      p.leanX, p.leanZ, p.mirror, p.variant,
      st.enclosure * by, st.lopsided * st.openX * by, st.lopsided * st.openZ * by, top * 1024 + off,
      stump, flags, mode, footAt,
    ],
    i * TREE_ROWS * 4,
  );
}

/** Rows kept for each tree's foot in a set whose trees are to be moved (`TreesOptions.capacity`): a stem with a ridge all round (`footVec4Count`), or two with a few. */
const FOOT_ROOM = 16;

function buildPackedTreeData(
  pre: Pick<TreesPlan, "N" | "stumpB" | "hasStump" | "explicitFootFlag" | "useHostFoot" | "baseOwnRoots" | "effectiveFeet" | "plan">,
  treesWithRoots?: ReadonlySet<number>,
  capacity = pre.N,
  footRoom = 0,
): Float32Array {
  const { N, stumpB, hasStump, explicitFootFlag, useHostFoot, baseOwnRoots, effectiveFeet, plan } = pre;
  const cap = Math.max(N, capacity);
  const baseTreeVec4s = Math.max(1, cap) * TREE_ROWS;
  let totalFootVec4s = 0;
  const treeFootOffsets = new Uint32Array(N);
  for (let i = 0; i < N; i++) {
    if (useHostFoot[i] && !hasStump[i] && effectiveFeet[i].raileB === undefined) {
      treeFootOffsets[i] = baseTreeVec4s + totalFootVec4s;
      totalFootVec4s += footVec4Count(effectiveFeet[i]);
    }
  }
  const treeData = new Float32Array((baseTreeVec4s + Math.max(totalFootVec4s, footRoom)) * 4);
  plan.placements.forEach((p, i) => {
    const ownRootsFlag = baseOwnRoots[i] && !(treesWithRoots && treesWithRoots.has(i)) ? 1 : 0;
    const footOff = treeFootOffsets[i];
    writeTreeRows(treeData, i, p, ownRootsFlag + 2, hasStump[i] ? 1 : explicitFootFlag[i] ? 2 : 0, hasStump[i] ? stumpB[i] : 0, footOff);
    if (footOff > 0) packFootInto(effectiveFeet[i], treeData, footOff);
  });
  return treeData;
}

function reapplyTreeDataTints(
  treeData: Float32Array,
  packed: Float32Array,
  variants: Plan["variants"],
  species: readonly TreeSpecies[],
  tints?: Float32Array,
): void {
  const N = Math.floor(packed.length / TREE_STRIDE);
  const bases = species.map((sp) => linearRgb(sp.leafColor));
  const palettes = species.map((sp) => (sp.leafColors && sp.leafColors.length > 0 ? sp.leafColors.map(linearRgb) : null));
  for (let i = 0; i < N; i++) {
    const o = i * TREE_STRIDE;
    const rawSeed = packed[o + 9];
    const seed = Number.isFinite(rawSeed) ? rawSeed >>> 0 : seedOfPlace(packed[o], packed[o + 2]);
    const tb = i * TREE_ROWS * 4;
    const vIdx = Math.round(treeData[tb + 15]);
    const spIdx = variants[vIdx]?.species ?? 0;
    const sp = species[spIdx];
    const tv = sp.treeVariation;
    const tone = 1 + (hash01(seed, 5) - 0.5) * 0.3 * tv;
    const warm = (hash01(seed, 6) - 0.5) * 0.2 * tv;
    const base = bases[spIdx];
    const pal = palettes[spIdx];
    const pick = pal ? pal[Math.floor(hash01(seed, 9) * pal.length)] : base;
    let tintR = (pick[0] / Math.max(base[0], 1e-4)) * tone * (1 + warm);
    let tintG = (pick[1] / Math.max(base[1], 1e-4)) * tone;
    let tintB = (pick[2] / Math.max(base[2], 1e-4)) * tone * (1 - warm);
    if (tints && i * 3 + 2 < tints.length) {
      const hr = tints[i * 3];
      const hg = tints[i * 3 + 1];
      const hb = tints[i * 3 + 2];
      if (Number.isFinite(hr) && Number.isFinite(hg) && Number.isFinite(hb)) {
        tintR *= Math.min(1.8, Math.max(0.35, hr));
        tintG *= Math.min(1.8, Math.max(0.35, hg));
        tintB *= Math.min(1.8, Math.max(0.35, hb));
      }
    }
    treeData[tb + 8] = tintR;
    treeData[tb + 9] = tintG;
    treeData[tb + 10] = tintB;
  }
}

/** `buildSteps` run through at once. */
function buildTrees(options: TreesOptions, pre: TreesPlan, made?: Made): Trees {
  const steps = buildSteps(options, pre, made);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * A set of trees put together from its plan (and what was made beforehand, `made`), a step at a time: each `yield`
 * between two steps is where `createTreesAsync` gives the page its turn. `createTrees` runs it through at once.
 */
function* buildSteps(options: TreesOptions, pre: TreesPlan, made?: Made): Generator<undefined, Trees, undefined> {
  let species = options.species;
  const { N, baseOwnRoots, globalOwnRoots, plan } = pre;
  const cap = Math.max(N, Math.floor(options.capacity ?? N));
  let activeN = N;
  const uActiveCount = uniform(N, "uint");
  let unpackedRoots = unpackRootSegments(options.roots, N);
  const grown = made?.grown ?? plan.variants.map((v) => growVariant(options, growArgs(options, v)));
  const V = plan.variants.length;
  const world = options.world ?? {};
  const cookedGeom = made?.geometry;

  const group = new THREE.Group();
  group.name = "trees";
  const setup = resolveFoliageSetup(options);
  const isCambium = !setup.shared && options.growthModel === "cambium";
  const { look, real, scanOpts, scanned, source, useShootPads, foliageLook, detailFor, bakedPineConfig, bakedPineEnabled, useCambiumTwigs, lobed } = setup;
  /**
   * Thin branches in their own tree's bark (`TWIG_DIM`), in the realistic look. The drawn looks keep one near black:
   * before their flat, dark leaves a beech's or a birch's pale branches stood out inside its crown like white sticks.
   */
  const twigsOwnBark = real;
  let looks = species.map(foliageLook);
  const activeTwigs = cap > 0 && V > 0 && (!!cookedGeom?.cambiumReal || hasTwigAssets(setup, grown));
  const activeCambiumTwigs = useCambiumTwigs && activeTwigs;
  const bakedPineMask = species.map((sp, i) => bakedPineEnabled && isBakedPineSpecies(sp, looks[i]));
  const hasBakedPines = bakedPineMask.some(Boolean) && N > 0 && V > 0;
  const bakedBlendStart = bakedPineConfig?.blendStart ?? DEFAULT_BAKED_BLEND_START;
  const bakedBlendWidth = bakedPineConfig?.blendWidth ?? DEFAULT_BAKED_BLEND_WIDTH;
  const closeByVariant = plan.variants.map(v => detailFor(species[v.species], looks[v.species]));
  const closeFoliage = closeByVariant.some(Boolean);
  const cardAnisotropy = closeFoliage || (setup.instanced && activeTwigs) ? 4 : 1;
  const TOTAL_LISTS = WOOD_LISTS + Number(closeFoliage);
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
  // (Whether any species here keeps its flowers on its cards (`ScanLook.flowers`): the shaders colour them only then.)
  const flowered = scanned && usedSpecies.some((s) => !!looks[s].flowers);
  const style: TreeStyle = { ...LOOK_STYLES[look] };
  // (A lobed look's crowns gathered into lobes, which their dabs are lit over: lobes.ts.)
  const lobeShape = LOOK_LOBES[look];
  const lobes = cookedGeom?.lobes ?? (lobed ? grown.map((g) => crownLobes(g.clumps, Math.min(MAX_LOBES, lobeCount(g, lobeShape.share, lobeShape.least, lobeShape.most)))) : []);
  // (Each variant's box of light: its own leaves and wood, and the sky they leave it. light.ts, `laiOf`.)
  const volumes: LightVolume[] = made?.volumes ?? grown.map((g, i) => bakeLight(g, { lai: laiOf(species[plan.variants[i].species]) }));
  if (!cookedGeom) yield;
  const detail: TreeDetail = {
    ...DEFAULT_DETAIL,
    ...(options.farMode ? { farMode: options.farMode } : {}),
    farLeaves: { ...DEFAULT_FAR_LEAVES, band: [DEFAULT_FAR_LEAVES.band[0], DEFAULT_FAR_LEAVES.band[1]] },
  };
  let prepackedFarTwigs: (Float32Array | undefined)[] | null = made?.farTwigs ?? null;
  if (made?.farTwigs) made.farTwigs = undefined;
  const show = { near: true, mid: true, far: true, wood: true, leaves: true };

  // ---- What the shaders read: the trees, the variants, the species. ----

  // Six rows a tree (`T.r5.y` packs `ownRoots` in bit 0 and `shown * 2` in bit 1), followed at the tail by packed `TreeFoot` vec4 records (`T.r5.z` mode, `T.r5.w` vec4Offset).
  let treeData: Float32Array;
  const footRoom = options.capacity === undefined ? 0 : cap * FOOT_ROOM;
  if (made?.instances) {
    const src = made.instances.treeData;
    if (cap > N || footRoom > 0) {
      const baseSrcVec4s = Math.max(1, N) * TREE_ROWS;
      const baseDstVec4s = Math.max(1, cap) * TREE_ROWS;
      const tailFloats = Math.max(0, src.length - baseSrcVec4s * 4);
      treeData = new Float32Array(baseDstVec4s * 4 + Math.max(tailFloats, footRoom * 4));
      treeData.set(src.subarray(0, N * TREE_ROWS * 4), 0);
      if (tailFloats > 0) {
        treeData.set(src.subarray(baseSrcVec4s * 4), baseDstVec4s * 4);
        const shiftVec4 = baseDstVec4s - baseSrcVec4s;
        for (let i = 0; i < N; i++) {
          const fIdx = (i * TREE_ROWS + 5) * 4 + 3;
          if (treeData[fIdx] > 0) treeData[fIdx] += shiftVec4;
        }
      }
    } else {
      treeData = src.slice();
    }
    if (tintSigOf(species, options.tints) !== made.instances.tintSig) {
      reapplyTreeDataTints(treeData, pre.packed, plan.variants, species, options.tints);
    }
    if (unpackedRoots.treesWithRoots.size > 0) {
      for (const i of unpackedRoots.treesWithRoots) {
        if (i >= 0 && i < N) {
          treeData[(i * TREE_ROWS + 5) * 4 + 1] = 2;
        }
      }
    }
  } else {
    treeData = buildPackedTreeData(pre, unpackedRoots.treesWithRoots, cap, footRoom);
  }
  // Three rows a variant: its size as grown; where its lists start, how long each is, its species, and how many
  // lobes its crown has (a lobed look's); its impostor bounding sphere (centre xyz, radius w).
  const counts = plan.variants.map((v) => v.trees);
  const starts: number[] = [];
  counts.reduce((sum, n, v) => ((starts[v] = sum), sum + n), 0);
  const impLayout = impostorLayout(V, options.impostors);
  const impBounds = cookedGeom?.impBounds ?? grown.map((g) => impostorBounds(g));
  const V1 = Math.max(1, V);
  const isPalm = grown.map((g) => !!g.palm);
  const engineMaxBones = Math.max(1, Math.min(DEFAULT_MAX_TREE_BONES, Math.round(options.maxBones ?? ENGINE_MAX_BONES)));
  const boneRigs = cookedGeom?.boneRigs ?? grown.map((g) => buildTreeBoneRig(g, { maxBones: engineMaxBones }));
  let maxRigDepth = 0;
  for (const r of boneRigs) {
    const d = new Int32Array(r.count);
    for (let i = 0; i < r.count; i++) {
      d[i] = r.parent[i] < 0 ? 0 : d[r.parent[i]] + 1;
      if (d[i] > maxRigDepth) maxRigDepth = d[i];
    }
  }
  const rigDepthEnd = Math.max(1, maxRigDepth + 1);
  if (!cookedGeom) yield;
  let activeRenderer: THREE.WebGPURenderer | null = null;
  const makeLeafArrayTexPair = (
    albData: Uint8Array,
    nrmData: Uint8Array,
    size: number,
    layers: number,
  ): [THREE.DataArrayTexture, THREE.DataArrayTexture] => {
    const mips = buildLeafArrayMips(albData, nrmData, size, layers, LEAF_ALPHA_CUT);
    const makeOne = (data: Uint8Array, chain: readonly ArrayMipLevel[]) => {
      const tex = new THREE.DataArrayTexture(data, size, size, layers);
      tex.format = THREE.RGBAFormat;
      tex.type = THREE.UnsignedByteType;
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      (tex as THREE.DataArrayTexture & { mipmapsAutoUpdate: boolean }).mipmapsAutoUpdate = false;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      let extraMips: readonly ArrayMipLevel[] | null = chain.slice(1);
      const dropMips = () => {
        extraMips = null;
        tex.removeEventListener("dispose", dropMips);
      };
      tex.addEventListener("dispose", dropMips);
      freedOnceUploaded(tex);
      const prevOnUpdate = tex.onUpdate;
      tex.onUpdate = (t) => {
        const mList = extraMips;
        extraMips = null;
        tex.removeEventListener("dispose", dropMips);
        if (mList?.length && activeRenderer) {
          const backend = activeRenderer.backend as unknown as {
            device?: GPUDevice;
            get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
          } | undefined;
          const dev = backend?.device;
          const gpuTex = backend?.get?.(tex)?.texture;
          if (dev?.queue?.writeTexture && gpuTex) {
            for (let i = 0; i < mList.length; i++) {
              const m = mList[i];
              dev.queue.writeTexture(
                { texture: gpuTex, mipLevel: i + 1, origin: { x: 0, y: 0, z: 0 } },
                m.data as Uint8Array<ArrayBuffer>,
                { bytesPerRow: m.width * 4, rowsPerImage: m.height },
                { width: m.width, height: m.height, depthOrArrayLayers: layers },
              );
            }
          }
        }
        if (prevOnUpdate) prevOnUpdate(t);
      };
      return tex;
    };
    return [makeOne(albData, mips.albedo), makeOne(nrmData, mips.normal)];
  };
  const windRigs = cookedGeom?.windRigs ?? plan.variants.map((v, i) => computeVariantWindRig(grown[i], species[v.species]));
  if (!cookedGeom) yield;
  const packedRigs = cookedGeom?.packedRigs ?? boneRigs.map((rig, i) => packVariantBoneRig(rig, grown[i], isPalm[i], species[plan.variants[i].species].architecture));
  if (!cookedGeom) yield;
  const totalRigVec4s = packedRigs.reduce((acc, p) => acc + p.length / 4, 0);
  // Extra directory row (V1 * 5) only for scenes with physical foliage.
  // Then one of the slope each variant is grown for, where any is (`slopeOf`: its ground's rise along its x and z).
  // Then two rows of variant-space culling bounds (`cullBounds.ts`), followed by the bone rigs.
  const slopeAt = V1 * (closeFoliage ? 6 : 5), sloping = grown.some((g) => g.cambium?.slope);
  const boundsAt = slopeAt + (sloping ? V1 : 0);
  let rigVec4Cursor = boundsAt + V1 * 2;
  const variantData = new Float32Array((rigVec4Cursor + totalRigVec4s) * 4);
  plan.variants.forEach((v, i) => {
    const g = grown[i].size;
    let grownTrunkR = g.trunkRadius;
    const palmStem = grown[i].palm?.stem;
    if (palmStem && palmStem.y.length > 0) {
      if (v.singleStem) {
        const hRef = Math.min(RAILE_BH, palmStem.y[palmStem.y.length - 1]);
        let k = 0;
        while (k + 1 < palmStem.y.length && palmStem.y[k + 1] < hRef) k++;
        const y0 = palmStem.y[k];
        const y1 = palmStem.y[Math.min(k + 1, palmStem.y.length - 1)];
        const f = y1 > y0 + 1e-5 ? Math.min(1, Math.max(0, (hRef - y0) / (y1 - y0))) : 0;
        grownTrunkR = palmStem.radius[k] + (palmStem.radius[Math.min(k + 1, palmStem.y.length - 1)] - palmStem.radius[k]) * f;
      } else {
        grownTrunkR = palmGirth(species[v.species], g.trunkRadius);
      }
    }
    const b = impBounds[i];
    variantData.set([g.height, g.crownBase, g.crownRadius, grownTrunkR, starts[i] * TOTAL_LISTS, counts[i], v.species, lobes[i]?.length ?? (real && grown[i].cambium ? trunkStray(grown[i].skeleton, g.crownBase) : 0), b.cx, b.cy, b.cz, b.radius], i * 12);
    const rigCount = boneRigs[i].count;
    const wr = windRigs[i];
    variantData.set([rigVec4Cursor, rigCount, wr.omegaTrunk, wr.dragTrunk], (V1 * 3 + i) * 4);
    variantData.set([wr.maxTrunkRad, wr.omegaLimb, wr.dragLimb, wr.maxLimbRad], (V1 * 4 + i) * 4);
    if (sloping) variantData.set(grown[i].cambium?.slope ?? [0, 0], (slopeAt + i) * 4);
    variantData.set(packedRigs[i], rigVec4Cursor * 4);
    rigVec4Cursor += rigCount * BONE_RIG_VEC4_STRIDE;
  });
  // Four rows a species: its leaves' colour (linear) and how much it varies; its bark's, and how pale it
  // goes up the trunk; the colour of light through its leaves, and its stiffness; how fast its crown
  // takes the light (per metre), how deep its leaves go, its kind of leaf, and how much moss its bark
  // takes (none on a palm's stem, less on pale, peeling bark: a birch's, a eucalyptus's, a plane's).
  const twigProtoBank = activeTwigs ? buildTwigPrototypeBank(species, usedSpecies, looks, scanned,
    setup.instanced ? undefined : options.cambium?.dna, setup.instanced, cookedGeom?.cambiumReal) : null;
  const cambiumReal: CookedCambiumRealData | null = twigProtoBank
    ? (cookedGeom?.cambiumReal ?? (yield* twigAssetSteps(grown, plan.variants, boneRigs,
      setup.instanced ? { volumes, buckets: twigProtoBank.speciesBucket } : undefined, clothedSpecies(twigProtoBank.speciesDna, looks, scanned))))
    : null;
  const speciesCount = Math.max(1, species.length);
  const speciesData = new Float32Array(speciesCount * SPECIES_ROWS * 4);
  /** A species' bark in its crown (linear), as its branches there show it close to: its photograph's mean with a share of its own colour over it (`farBark`). */
  const crownBark = (s: TreeSpecies, sl: ScanLook): THREE.Color => {
    const up = sl.upper && barkIds.includes(sl.upper.set) ? sl.upper : undefined;
    const own = up?.color ? linear(up.color) : linear(s.barkColor).lerp(new THREE.Color(0.42, 0.4, 0.35), 0.7 * s.barkPale);
    const photo = isCambium && scanned ? barkSet(up?.set ?? sl.bark)?.meanLinear : undefined;
    return photo ? new THREE.Color(...photo).lerp(own, up ? 0.32 : 0.26) : own;
  };
  /** The day and the style's bloom the species' bloom was last worked out for. */
  const bloomAt = { day: null as number | null, leafDay: null as number | null, bloom: style.bloom };
  const packSpecies = () => {
    species.forEach((s, i) => {
      // (Its photographs: its bark's layers, the share of its height the lower gives way to the upper over,
      // its leaves' row of cards, its bark's scale on each, the upper's own colour where it has one (packed:
      // scans.ts), and its foot's colour where not its bark's.)
      const sl = looks[i] ?? scanLookOf(s, scanOpts?.looks, useCambiumTwigs);
      const up = sl.upper;
      const foot = sl.barkFoot ? linear(sl.barkFoot) : null;
      const lower = barkIds.indexOf(sl.bark);
      const upper = up ? barkIds.indexOf(up.set) : -1;
      speciesData.set([Math.max(0, lower), upper >= 0 ? upper : Math.max(0, lower), up && upper >= 0 ? up.from : 9, up && upper >= 0 ? up.to : 10, leafRowOf.get(i) ?? 0, sl.barkScale ?? 1, up?.scale ?? 1, upperColorCode(sl), foot?.r ?? 0, foot?.g ?? 0, foot?.b ?? 0, foot ? 1 : 0], (i * SPECIES_ROWS + 4) * 4);
      // (And what its two barks come to some way off: `barkAfar`.)
      speciesData.set([sl.barkGrow ?? 1, ...barkFarRow(barkIds[Math.max(0, lower)], barkIds[upper >= 0 ? upper : Math.max(0, lower)])], (i * SPECIES_ROWS + 15) * 4);
      const ph = evalTreeSpeciesPhenology(s, bloomAt.leafDay);
      const bark = linear(s.barkColor);
      // (Its thin branches' own colour, and the radius they have it to: none, their bark's. The twigs of its shoots, on
      // any wood, have the same: its own, or its crown's bark as the branch by them shows it, a little darker.)
      const ownTwig = twigOf(sl);
      const twig = ownTwig.color ? linear(ownTwig.color) : crownBark(s, sl).multiplyScalar(TWIG_DIM);
      speciesData.set(twigsOwnBark ? [twig.r, twig.g, twig.b, ownTwig.color ? ownTwig.to : 0] : [0, 0, 0, 0], (i * SPECIES_ROWS + 10) * 4);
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
      speciesData.set([scanned && sl.cushion ? 1 : 0, scanned && (sl.branchSpray || (sl.cushion && sl.cushion !== "drawn")) ? 1 : 0, scanned && sl.flowers ? 1 : 0, flowerColorCode(sl)], (i * SPECIES_ROWS + 8) * 4);
      // (How far in flower it is, pad thickness, winter leaf retention (`0..1`), and autumn senescence (`0..1`).)
      speciesData[(i * SPECIES_ROWS + 9) * 4] = bloomShare(sl, bloomAt.day, bloomAt.bloom);
      speciesData[(i * SPECIES_ROWS + 9) * 4 + 1] = scanned && sl.cushion && sl.padThick ? 1 : 0;
      speciesData[(i * SPECIES_ROWS + 9) * 4 + 2] = ph.retention;
      speciesData[(i * SPECIES_ROWS + 9) * 4 + 3] = ph.autumn;
      speciesData.set([ph.color[0], ph.color[1], ph.color[2], s.leafVariation, bark.r, bark.g, bark.b, s.barkPale, s.throughTint[0], s.throughTint[1], s.throughTint[2], s.stiffness, k, s.foliageDepth, Math.max(0, LEAF_KIND_ROWS.indexOf(s.leafKind)), s.architecture === "palm" ? 0 : 1 - 0.6 * s.barkPale], i * SPECIES_ROWS * 4);
      const sggx = speciesSggxParams(s);
      speciesData.set([bakedPineMask[i] ? 1 : 0, sggx.sigmaVert, sggx.gloss, sggx.undersideFlash], (i * SPECIES_ROWS + 11) * 4);
      if (twigProtoBank) {
        const lSet = leafSet(sl.leaves);
        const dna = twigProtoBank.speciesDna[i];
        const layer = twigProtoBank.leafLayerOfSpecies[i] ?? 0;
        const spray = scanned && dna.twigForm === "conifer-comb" ? sl.needleSpray : undefined;
        const taken = lSet?.meanLinear ?? [0.24, 0.36, 0.12];
        const lMean = spray ? inDaylight(spray, taken) : taken;
        // (A sheet of single leaves takes the species' colour, as its cards do. A picture of a whole shoot has its twig,
        // its shade and its flowers in its mean, and keeps most of its own.)
        const wholeShoot = sl.spray === "sprays" || sl.spray === "tufts";
        const toneWeight = !wholeShoot ? 1 : setup.instanced ? 0.85 : 0.46;
        speciesData.set([lMean[0], lMean[1], lMean[2], layer], (i * SPECIES_ROWS + 12) * 4);
        speciesData.set([dna.throughTint[0], dna.throughTint[1], dna.throughTint[2], toneWeight], (i * SPECIES_ROWS + 13) * 4);
        // (How evenly its sprays are lit.)
        speciesData[(i * SPECIES_ROWS + 16) * 4] = spray?.even ?? 0;
        speciesData.set([twigProtoBank.protoOffsets[i * 3], twigProtoBank.protoOffsets[i * 3 + 1], twigProtoBank.protoOffsets[i * 3 + 2], twigProtoBank.speciesBucket[i]], (i * SPECIES_ROWS + 14) * 4);
      }
    });
  };
  packSpecies();
  yield;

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
  // (Each bark layer: its mean colour (linear) and its tile's width across the wood (m); its tile's length, and its
  // colour some way off.)
  const layerData = new Float32Array(Math.max(1, barkIds.length) * 8);
  barkIds.forEach((id, i) => {
    const b = barkSet(id)!;
    layerData.set([...b.meanLinear, b.tileCm[0] / 100, b.tileCm[1] / 100, ...barkFar(b).slice(0, 3)], i * 8);
  });
  const layerAttr = new THREE.StorageBufferAttribute(layerData, 4);
  const layersR = storage(layerAttr, "vec4", layerData.length / 4).toReadOnly();
  /** 1 once the photographs' bark is on the graphics card. */
  const uBarkOn = uniform(0);
  /** Whether the wood past the near tier wears the pictures' bark (`TreesOptions.midBark`). */
  const plainPhotoBark = Boolean(options.midBark) && scanned && isCambium;
  /**
   * Whether the wood past the near tier is given the colour and the light the near wood comes to: Cambium's, in the
   * realistic look, where that is the photographs' and is lit dot by dot (`shadeScannedWood`). It had the species' own
   * colour for the photograph's and a light of its own, and a white birch turned a plain grey-brown as it was handed
   * over, a spruce a third as light and an Aleppo pine twice. (A palm's keeps what it had.)
   */
  const barkMatched = real && scanned && isCambium && grown.some((g) => !g.palm);
  /** `now`, and for a palm among such trees what it had, `was`. (Weighed, not chosen: three writes out all that the two sides of a choice share twice.) */
  const orPalm = <N extends "float" | "vec3" | "vec4">(palm: () => Float, was: () => THREE.Node<N>, now: THREE.Node<N>): THREE.Node<N> => {
    if (!grown.some((g) => g.palm)) return now;
    const share = step(float(0.5), palm()), of = (n: THREE.Node<N>, by: Float) => (n as unknown as Vec3).mul(by);
    return of(was(), share).add(of(now, float(1).sub(share))) as unknown as THREE.Node<N>;
  };
  /** Whether a far tree's card lights its bare trunk as wood: where it has its crown's own box of light, and near wood the hull's. */
  const trunkCards = barkMatched && activeCambiumTwigs && !setup.instanced;
  /** A colour packed in one number (`upperColorCode`), linear. */
  const unpacked = (code: Float): Vec3 => {
    const c = max(code.sub(1), float(0));
    return pow(vec3(floor(c.div(65536)), mod(floor(c.div(256)), float(256)), mod(c, float(256))).div(255), vec3(2.2));
  };
  /**
   * What the near wood's bark comes to where a dot holds more of it than a crack or a plate, `up` a share of its tree's
   * height, `paled` its species' own colour there: its colour as `shadeScannedWood` lays it, and the height its lit parts
   * stand at (`barkShade`). `row`: its species' rows; `given`: how much of it is the upper of its two barks, where that is
   * asked dot by dot (`barkTongue`). Until the photographs come it is what the near wood is without them.
   */
  const barkAfar = (row: (k: number) => Vec4, up: Float, paled: Vec3, given?: Float): { colour: Vec3; height: Float } => {
    const S4 = row(4), S6 = row(6), S15 = row(15), code = row(5).w;
    const upper = smoothstep(S4.z, S4.w, up).toConst();
    // (The two barks meet in tongues: low in the band there is less of the upper than its share of the way, high in it more.)
    const share = given ?? smoothstep(float(0), float(1), upper).toConst();
    const foot = select(S6.w.greaterThan(0.5), mix(S6.xyz, mix(S6.xyz, paled, float(0.45)), upper), paled);
    const own = mix(foot, select(code.greaterThan(0.5), unpacked(code), paled), share).toConst();
    const both = vec2(floor(S15.w.div(4096)), mod(S15.w, float(4096))).toConst();
    const high = floor(both.div(64)).toConst(), left = both.sub(high.mul(64)).div(63).mul(BARK_FAR_SHARE[1]).add(BARK_FAR_SHARE[0]).toConst();
    const photo = mix(unpacked(S15.y), unpacked(S15.z), share);
    const laid = mix(photo, own.mul(mix(left.x, left.y, share)), mix(float(0.26), float(0.32), share));
    return { colour: mix(own, laid, uBarkOn), height: mix(float(0.6), mix(high.x, high.y, share).div(63), uBarkOn) };
  };
  /** Whether a tree of the set has two barks: then its plain wood is given both colours, and each dot takes its own. */
  const twoBarks = barkMatched && grown.some((g, v) => !g.palm && looks[plan.variants[v].species]?.upper);
  /** How much of the sky's light is left on bark between its ridges, its lit parts at this height: `old` 0 on a young twig, 1 on wood 5 cm thick or more. */
  const barkShade = (height: Float, old: Float): Float =>
    mix(float(0.68), float(1), height).mul(mix(float(1), mix(float(0.46), float(1.08), height), old.mul(uBarkOn)));
  /**
   * The bark's colour in the impostors, too small for its photograph: Cambium's wood keeps the photograph's own,
   * with a share of the species' laid over it, as near to (`retoned`).
   */
  const farBark = (layers: Vec4, along: Float, own: Vec3): Vec3 => {
    if (!isCambium || !scanned) return own;
    const mean = (layer: Float): Vec3 => layersR.element(uint(layer).mul(2)).xyz;
    return mix(mix(mean(layers.x), mean(layers.y), along), own, mix(float(0.26), float(0.32), along));
  };
  const uLayerTiles = uniformArray(
    barkIds.length > 0
      ? barkIds.map((id) => {
          const b = barkSet(id)!;
          return new THREE.Vector4(b.tileCm[0] / 100, b.tileCm[1] / 100, 0, 0);
        })
      : [new THREE.Vector4(1, 1, 0, 0)],
    "vec4",
  );
  // (Each variant's box of light: its corner and size in its own frame, two rows; its cells in one 3D texture.)
  const lightBoxData = new Float32Array(Math.max(1, V) * 8);
  volumes.forEach((vol, v) => lightBoxData.set([...vol.min, 0, ...vol.size, 0], v * 8));
  const lightBoxAttr = new THREE.StorageBufferAttribute(lightBoxData, 4);
  const lightBoxR = storage(lightBoxAttr, "vec4", lightBoxData.length / 4).toReadOnly();
  // (Its sizes kept, which the shaders read; its cells only the texture's, let go of once the graphics card has them.)
  const { data: lightCells, ...lightPack } = cookedGeom?.lightAtlas ?? packLightAtlas(volumes);
  // Keep `vol.sky` alive until `createBakedPineShoots` samples it below, where `vol.sky` is zeroed.
  const lightTex = freedOnceUploaded(new THREE.Data3DTexture(lightCells, lightPack.width, lightPack.height, lightPack.depth));
  /** The light boxes' slots in their texture, for the render shaders (`uRigsAt`): how many to a column, and the texture's size. */
  const uLightPack = uniform(new THREE.Vector4(lightPack.perColumn, lightPack.width, lightPack.height, lightPack.depth));
  lightTex.format = THREE.RGFormat;
  lightTex.type = THREE.UnsignedByteType;
  lightTex.colorSpace = THREE.NoColorSpace;
  lightTex.magFilter = lightTex.minFilter = THREE.LinearFilter;
  lightTex.generateMipmaps = false;
  lightTex.wrapS = lightTex.wrapT = lightTex.wrapR = THREE.ClampToEdgeWrapping;
  lightTex.unpackAlignment = 1;
  lightTex.needsUpdate = true;
  const cambiumVolBoxAttr = cambiumReal ? new THREE.StorageBufferAttribute(cambiumReal.volBox, 4) : null;
  const cambiumVolBoxR = cambiumVolBoxAttr ? storage(cambiumVolBoxAttr, "vec4", cambiumReal!.volBox.length / 4).toReadOnly() : null;
  const cambiumVolSunTex = cambiumReal
    ? freedOnceUploaded(new THREE.Data3DTexture(cambiumReal.volSun, cambiumReal.volDims[0], cambiumReal.volDims[1], cambiumReal.volDims[2]))
    : null;
  const cambiumVolMetaTex = cambiumReal
    ? freedOnceUploaded(new THREE.Data3DTexture(cambiumReal.volMeta, cambiumReal.volDims[0], cambiumReal.volDims[1], cambiumReal.volDims[2]))
    : null;
  const uCambiumVolPack = cambiumReal
    ? uniform(new THREE.Vector4(cambiumReal.volPerColumn, cambiumReal.volDims[0], cambiumReal.volDims[1], cambiumReal.volDims[2]))
    : null;
  for (const vt of [cambiumVolSunTex, cambiumVolMetaTex]) {
    if (!vt) continue;
    vt.format = THREE.RGBAFormat;
    vt.type = THREE.UnsignedByteType;
    vt.colorSpace = THREE.NoColorSpace;
    vt.magFilter = vt.minFilter = THREE.LinearFilter;
    vt.generateMipmaps = false;
    vt.wrapS = vt.wrapT = vt.wrapR = THREE.ClampToEdgeWrapping;
    vt.unpackAlignment = 1;
    vt.needsUpdate = true;
  }
  const cbSunWeightsNode = (sunDir: Vec3): Vec4 => {
    const d0 = max(dot(sunDir, vec3(...SUN_DIRECTIONS[0])), float(0));
    const d1 = max(dot(sunDir, vec3(...SUN_DIRECTIONS[1])), float(0));
    const d2 = max(dot(sunDir, vec3(...SUN_DIRECTIONS[2])), float(0));
    const d3 = max(dot(sunDir, vec3(...SUN_DIRECTIONS[3])), float(0));
    const raw = vec4(d0.mul(d0), d1.mul(d1), d2.mul(d2), d3.mul(d3));
    const sum = max(dot(raw, vec4(1, 1, 1, 1)), float(1e-4));
    return raw.div(sum);
  };
  const sampleCambiumVol = (vIdx: UInt, pGrown: Vec3, sunW: Vec4) => {
    if (!cambiumVolBoxR || !cambiumVolSunTex || !cambiumVolMetaTex || !uCambiumVolPack) {
      return {
        hasVol: float(0),
        volSun: float(1),
        volSky: float(1),
        crownDepth: float(0),
        volScatter: float(0),
      };
    }
    const lo = cambiumVolBoxR.element(vIdx.mul(uint(2)));
    const span = cambiumVolBoxR.element(vIdx.mul(uint(2)).add(uint(1)));
    const col = floor(float(vIdx).div(uCambiumVolPack.x).add(1e-3));
    const offset = vec3(col.mul(16), 0, float(vIdx).sub(col.mul(uCambiumVolPack.x)).mul(16));
    const dims = uCambiumVolPack.yzw;
    const normP = pGrown.sub(lo.xyz).div(max(span.xyz, vec3(1e-3)));
    const inBoxY = smoothstep(float(-0.18), float(0.04), normP.y).mul(float(1).sub(smoothstep(float(0.98), float(1.18), normP.y)));
    const inBoxXZ = smoothstep(float(-0.22), float(0.02), min(normP.x, normP.z)).mul(float(1).sub(smoothstep(float(0.98), float(1.22), max(normP.x, normP.z))));
    const texel = clamp(normP.mul(vec3(16, 16, 16)), vec3(0.5), vec3(15.5, 15.5, 15.5)).add(offset);
    const uvw = texel.div(dims);
    const sunSample = texture3D(cambiumVolSunTex, uvw, float(0));
    const metaSample = texture3D(cambiumVolMetaTex, uvw, float(0));
    return {
      hasVol: lo.w.mul(inBoxY).mul(inBoxXZ),
      volSun: clamp(dot(sunSample, sunW), float(0.02), float(1.0)),
      volSky: metaSample.x,
      crownDepth: metaSample.y,
      volScatter: metaSample.z,
    };
  };
  yield;

  /** How much of the sun its own crown lets through to a tree's wood, by its box of light. */
  const ownWoodSun = (vol: { hasVol: Float; volSun: Float; crownDepth: Float }): Float =>
    mix(
      float(1),
      clamp(mix(float(0.06), float(1.06), pow(vol.volSun, float(1.08))), 0.06, 1.0),
      vol.hasVol.mul(mix(float(0.35), float(1.0), smoothstep(float(0.28), float(0.82), vol.crownDepth))),
    );

  // The lists: for each variant, a run of places for each tier, as many as it has trees, each depth of the near
  // tier's wood (`WOOD_DEPTHS`), dense/sparse near trunk feet (`FOOT_CLOSE_LIST`, `FOOT_FAR_LIST`), the
  // middle tier's thinnest wood (`MID_THIN_LIST`), optional physical foliage (`CLOSE_LIST`), plus one flat slot `[N * TOTAL_LISTS .. N * (TOTAL_LISTS + 1) - 1]` for distant impostors/splats.
  const visibleAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.max(1, cap * (TOTAL_LISTS + 1))), 1);
  const visibleW = storage(visibleAttr, "uint", Math.max(1, cap * (TOTAL_LISTS + 1)));
  const visibleR = storage(visibleAttr, "uint", Math.max(1, cap * (TOTAL_LISTS + 1))).toReadOnly();
  // How many trees each list of each variant has this frame (list-major: list * V + variant), plus the impostor/splat count at `TOTAL_LISTS * V`.
  const countAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.max(1, V * TOTAL_LISTS + 1)), 1);
  const countStore = storage(countAttr, "uint", Math.max(1, V * TOTAL_LISTS + 1)).toAtomic();
  // Per-visible-tree frame cache written by `cull` (3 vec4s per tree), followed by TREE_BONE_PROMOTED owner headers,
  // compact variant×phase coupled spring states (`TREE_AMB_TOTAL * 3` vec4s), and promoted bone states.
  const N1 = Math.max(1, cap);
  const TREE_FRAME_ROWS = 3;
  const TREE_BONE_PHASE_BINS = 4;
  const TREE_AMB_SLOT_STRIDE = 3;
  const TREE_AMB_TOTAL = V1 * TREE_BONE_PHASE_BINS;
  const TREE_PROM_SLOT_STRIDE = 1 + engineMaxBones * 3;
  const TREE_PROMOTED_OFFSET = N1 * TREE_FRAME_ROWS;
  const TREE_AMB_OFFSET = TREE_PROMOTED_OFFSET + TREE_BONE_PROMOTED;
  const TREE_BONE_OFFSET = TREE_AMB_OFFSET + TREE_AMB_TOTAL * TREE_AMB_SLOT_STRIDE;
  const TREE_BONE_TOTAL = TREE_BONE_PROMOTED;
  const TREE_FRAME_TOTAL = TREE_BONE_OFFSET + TREE_BONE_TOTAL * TREE_PROM_SLOT_STRIDE;
  /**
   * Where a set's layout puts things, for its render shaders: as uniforms, not numbers written into the shaders,
   * so that a set's shaders are the same whatever its number of trees and of shapes, and a few trees made
   * beforehand (`createTreesStandIn`) make the pipelines the whole set will draw with. The variants' bone rig
   * directory (after their rows), the trees' spring states and promoted bones (after their frame rows), the far
   * list (after the lists), and the light boxes' slots in their texture (`perColumn`, and its size).
   */
  const uRigsAt = uniform(V1 * 3, "uint");
  const uAmbAt = uniform(TREE_AMB_OFFSET, "uint");
  const uBonesAt = uniform(TREE_BONE_OFFSET, "uint");
  const uFarAt = uniform(cap * TOTAL_LISTS, "uint");
  const uCloseAt = uniform(V1 * 5, "uint");
  const uBoundsAt = uniform(boundsAt, "uint");
  const uBoundsAt2 = uniform(boundsAt + V1, "uint");
  const treeFrameAttr = new THREE.StorageBufferAttribute(new Float32Array(TREE_FRAME_TOTAL * 4), 4);
  const treeFrameW = storage(treeFrameAttr, "vec4", TREE_FRAME_TOTAL);
  const treeFrameR = storage(treeFrameAttr, "vec4", TREE_FRAME_TOTAL).toReadOnly();
  // Internal Hi-Z occlusion pyramid (`hiz.ts`).
  const hiz = hizLayout(HIZ_BASE_W, HIZ_BASE_H);
  const hizAttr = new THREE.StorageBufferAttribute(new Uint32Array(hiz.total), 1);
  const hizStore = storage(hizAttr, "uint", hiz.total).toAtomic();
  // Which trees are drawn (`showTrees`): 1 a tree drawn, 0 one kept but not drawn, as a course's trees are
  // outside the hole being played (mirrored into `T.r5.y` bit 1 on the GPU to stay within 8 storage buffers).
  const shownData = new Uint32Array(N1);
  shownData.fill(1, 0, N);
  /** Whether each tree set by `setTrees` keeps its own surface roots; before that, as the set was made. */
  let movedOwnRoots: Uint8Array | null = null;
  const ownRootsOf = (i: number): boolean => Boolean(movedOwnRoots ? movedOwnRoots[i] : i < baseOwnRoots.length && baseOwnRoots[i]);
  let occluderCount = 0;
  let rebuildOccluders = () => {};
  const syncTreeRow5Flags = () => {
    let flagsChanged = false;
    for (let i = 0; i < activeN; i++) {
      const idx = (i * TREE_ROWS + 5) * 4 + 1;
      const ownFlag = ownRootsOf(i) && !unpackedRoots.treesWithRoots.has(i) ? 1 : 0;
      const nextFlag = ownFlag + (shownData[i] ? 2 : 0);
      if (treeData[idx] !== nextFlag) {
        treeData[idx] = nextFlag;
        flagsChanged = true;
      }
    }
    for (let i = activeN; i < cap; i++) {
      const idx = (i * TREE_ROWS + 5) * 4 + 1;
      if (treeData[idx] !== 0) {
        treeData[idx] = 0;
        flagsChanged = true;
      }
    }
    if (flagsChanged) {
      treeAttr.needsUpdate = true;
      rebuildOccluders();
    }
  };

  // ---- The pieces, and their draws. ----

  // (The realistic look's near and mid leaves are cards set in the crown; far off, both looks' are dabs.)
  // (Mid trees too: gathered into broad billboards, the leaf sprays smeared into blots; two large cards a
  // clump keep a crown of leaves at a cost the mid tier can carry.)
  // (A conifer's near boughs, in the painterly and the realistic looks, are sheets lying along them, and not
  // dabs or cards: `sheetPieces`.)
  const halfVertices = (options.vertices ?? "half") === "half";
  const built = cookedGeom
    ? {
        sheeted: (look === "painterly" || real ? plan.variants.map((v) => sheetKindOf(species[v.species])) : plan.variants.map(() => -1)).map((k) => k >= 0),
        dabSets: cookedGeom.dabSets.map(cloneCookedPieces),
        frondSets: cookedGeom.frondSets.map(cloneCookedPieces),
        sheetSets: cookedGeom.sheetSets.map(cloneCookedPieces),
        strokeSets: cookedGeom.strokeSets.map(cloneCookedPieces),
        woodSets: cookedGeom.woodSets.map(cloneCookedPieces),
        nearWood: {
          upper: cloneCookedPieces(cookedGeom.woodSets[0]),
          footClose: cloneCookedPieces(cookedGeom.footClose),
          footFar: cloneCookedPieces(cookedGeom.footFar),
        },
        joinedDrawn: new Map<Pieces, Drawn>(),
        halfBones: new Map<Pieces, THREE.BufferAttribute>(),
      }
    : buildVariantFoliageAndWood({
        options,
        pre,
        grown,
        looks,
        setup,
        closeByVariant,
        builtWood: made?.wood,
        lobes,
        boneRigs,
        forDrawing: true,
      });
  const { sheeted, dabSets, frondSets, sheetSets, strokeSets, woodSets, nearWood, joinedDrawn, halfBones } = built;
  const indicesOf = (s: Pieces) => joinedDrawn.get(s)?.index.count ?? s.index.length;
  const hasNearDabs = indicesOf(dabSets[0]) > 0;
  if (!cookedGeom) yield;
  const makeArgs = (sets: Pieces[], lists = TIERS) => {
    const a = new Uint32Array(Math.max(1, lists * V) * 5);
    sets.forEach((set, t) =>
      set.ranges.forEach((r, v) => {
        a.set([r.close?.cardIndexCount ?? r.indexCount, 0, r.firstIndex, r.baseVertex, 0], (t * V + v) * 5);
      }),
    );
    return new THREE.IndirectStorageBufferAttribute(a, 5);
  };
  const dabArgs = makeArgs(dabSets, TIERS + Number(closeFoliage));
  let closeShapes = 0;
  if (closeFoliage) dabSets[0].ranges.forEach((r, v) => {
    if (!r.close) return;
    const { cardIndexCount, radius, minY, maxY } = r.close;
    closeShapes++;
    const detail = closeByVariant[v];
    // Resolve small blades only within a few metres. At equal angular size a red
    // oak's 17 cm leaves hold parallax farther away than a live oak's 5 cm leaves.
    const leafRange = detail?.branched ? Math.min(CLOSE_DISTANCE, Math.max(6, detail.length * 88)) : CLOSE_DISTANCE;
    const range = detail?.needles ? NEEDLE_CLOSE_DISTANCE : leafRange;
    variantData.set([radius, minY, maxY, range], (V1 * 5 + v) * 4);
    dabArgs.array.set([r.indexCount - cardIndexCount, 0, r.firstIndex + cardIndexCount, r.baseVertex, 0], (TIERS * V + v) * 5);
  });
  const variantCullBounds: VariantCullBounds[] = (() => {
    const srcOf = (set: Pieces) => {
      const drawn = joinedDrawn.get(set);
      return drawn ? { pieces: set, attributes: new Map(drawn.attributes), index: drawn.index.array } : { pieces: set };
    };
    const dabs = [dabSets[0], dabSets[1]].filter(Boolean).map(srcOf);
    const sheets = [sheetSets[0], sheetSets[1]].filter(Boolean).map(srcOf);
    const fronds = frondSets.map(srcOf);
    const wood = [woodSets[0], woodSets[1], nearWood.footClose, nearWood.footFar].filter(Boolean).map(srcOf);
    const painterly = look === "painterly";
    return Array.from({ length: V }, (_, v) => {
      const b = computeVariantCullBounds(grown[v], v, { dabs, sheets, fronds, wood, painterly });
      variantData.set([b.cx, b.cz, b.rXZ, b.dabPad], (boundsAt + v) * 4);
      variantData.set([b.minY, b.maxY, b.rSph, 0], (boundsAt + V1 + v) * 4);
      return b;
    });
  })();
  const woodArgs = makeArgs(woodSets, WOOD_LISTS);
  // (With the photographs' bark past the near tier, a far tree keeps its trunk and limbs, in place of a stroke.)
  const farWood = options.midBark && setup.useCambiumTwigs && indicesOf(woodSets[1]) > 0
    ? (() => {
        const drawn = joinedDrawn.get(woodSets[1]), held = drawn && new Map(drawn.attributes);
        const { index, ranges } = thickWood(held
          ? { position: held.get("position")!.array, aRadial: held.get("aRadial")!.array, index: drawn.index.array, ranges: woodSets[1].ranges }
          : cornersOfPieces(woodSets[1]), FAR_WOOD);
        ranges.forEach((r, v) => woodArgs.array.set([r.indexCount, 0, r.firstIndex, r.baseVertex, 0], (2 * V + v) * 5));
        return { index: indexAttribute(index), triangles: index.length / 3 };
      })()
    : null;
  // (The near wood's depths: each draws its variant's first bands, thickest first, for the trees on its list.)
  woodSets[0].ranges.forEach((r, v) => {
    for (let d = 0; d < WOOD_DEPTHS; d++) woodArgs.array.set([r.bands?.[d]?.indexCount ?? r.indexCount, 0, r.firstIndex, r.baseVertex, 0], ((TIERS + d) * V + v) * 5);
  });
  nearWood.footClose.ranges.forEach((r, v) => {
    woodArgs.array.set([r.indexCount, 0, r.firstIndex, r.baseVertex, 0], (FOOT_CLOSE_LIST * V + v) * 5);
  });
  nearWood.footFar.ranges.forEach((r, v) => {
    woodArgs.array.set([r.indexCount, 0, r.firstIndex, r.baseVertex, 0], (FOOT_FAR_LIST * V + v) * 5);
  });
  // (The middle tier's thinnest wood, laid last, is a draw of its own, for the trees on its list.)
  let thinWood = 0;
  woodSets[1].ranges.forEach((r, v) => {
    const stout = r.bands?.[0]?.indexCount ?? r.indexCount;
    if (!grown[v]?.cambium || stout === r.indexCount) return;
    woodArgs.array[(V + v) * 5] = stout;
    woodArgs.array.set([r.indexCount - stout, 0, r.firstIndex + stout, r.baseVertex, 0], (MID_THIN_LIST * V + v) * 5);
    thinWood++;
  });
  const strokeArgs = makeArgs(strokeSets);
  // (Matched to the near wood, a trunk's stroke is several, one over the other: `lengthsOfStrokes`.)
  if (barkMatched) for (let i = 0; i < strokeArgs.array.length; i += 5) {
    strokeArgs.array[i] *= STROKE_LENGTHS;
    strokeArgs.array[i + 2] *= STROKE_LENGTHS;
    strokeArgs.array[i + 3] *= (STROKE_LENGTHS + 1) / 2;
  }
  const sheetArgs = makeArgs(sheetSets);
  const frondArgs = makeArgs(frondSets);
  const impArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0, 0]), 5);
  const dabArgsStore = storage(dabArgs, "uint", dabArgs.array.length);
  const woodArgsStore = storage(woodArgs, "uint", woodArgs.array.length);
  const strokeArgsStore = storage(strokeArgs, "uint", strokeArgs.array.length);
  const sheetArgsStore = storage(sheetArgs, "uint", sheetArgs.array.length);
  const frondArgsStore = storage(frondArgs, "uint", frondArgs.array.length);
  const impArgsStore = storage(impArgs, "uint", 5);
  const impArgsR = storage(impArgs, "uint", 5).toReadOnly();

  // ---- Uniforms. ----

  const uSun = uniform(new THREE.Vector3(0.4, 0.8, 0.3).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.0, 0.96, 0.88));
  const uShadeTint = uniform(new THREE.Vector3(0.42, 0.48, 0.58));
  const uWind = uniform(new THREE.Vector3(1, 0, 3));
  const uTime = uniform(0);
  /** `(dt, gustPhase, speed, forceCount)` */
  const uWindStep = uniform(new THREE.Vector4(0, 0, 3, 0));
  const forceData = new Float32Array(MAX_WIND_FORCES * 8);
  const forceRows: THREE.Vector4[] = Array.from({ length: MAX_WIND_FORCES * 2 }, () => new THREE.Vector4());
  const uForceRows = forceRows.map((v) => uniform(v));
  const evalLocalForcesGpu = buildEvalLocalForcesGpu(uWindStep.w, uForceRows);
  const evalBoneContactForcesGpu = buildEvalBoneContactForcesGpu(uWindStep.w, uForceRows);
  const uCam = uniform(new THREE.Vector3());
  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  /** Host weather conditions: wetness, snow cover (`0..1`). */
  const uWeather = uniform(new THREE.Vector4(0, 0, 0, 0));

  let bakedPines: BakedPineShootsSystem | null = null;
  if (hasBakedPines) {
    bakedPines = createBakedPineShoots({
      species,
      looks,
      bakedMask: bakedPineMask,
      placements: plan.placements,
      grown,
      variants: plan.variants,
      volumes,
      boneRigs,
      packedRigs,
      uSun,
      uSunTint,
      uShadeTint,
      uTime,
      uWind,
      uWeather,
      air: world.air,
      sceneFog: !world.air,
      options: bakedPineConfig ?? undefined,
    });
    group.add(bakedPines.object);
  }
  /** What `twigGrowth` ends at. */
  const TWIG_GROWTH_MOST = 2.02;
  /** Along a flowering shoot of scale 1: where its flower stands, on its far form and its two plainer ones too, and where its wood ends. */
  const flowerShoot = { along: 0.6, far: 0.6, sparse: 0.6, few: 0.6, wood: 0.6 };
  // (Which shoots flower and in what light is worked out when flowers are first drawn, not while the trees load: only
  // the room they need is told here, and the sky of the light boxes they are lit from kept till then.)
  const flowersToBe = (() => {
    if (cap === 0 || V === 0 || (options.growthModel ?? "classic") !== "cambium") return null;
    const tipsOf = new Map<number, [number, number, number][]>();
    const protoTips = (si: number): [number, number, number][] => {
      // (No shoot is drawn: at the edge of its clump's cards, whose radius is some 0.83 of the shoot's scale.)
      if (!twigProtoBank) return [[0, 0, 0.83]];
      // (Clear of its leaves as they are drawn both close by and further off. The farthest form's few large leaves
      // reach further: half way out to their tips as much of the flowers is seen as close by; at the tips some hang in the air.)
      return [0, 1, 2].map((pv) => {
        const [near, mid, far] = [0, 1, 2].map((lod) => {
          const count = twigProtoBank.bucketMaxVerts[twigProtoBank.speciesBucket[si]][lod];
          return shootEnd(twigProtoBank.protoVerts, twigProtoBank.protoOffsets[si * 3 + lod] + pv * count, count);
        });
        const end = near.tip[2] >= mid.tip[2] ? near : mid;
        flowerShoot.along = end.tip[2];
        const halfOut = (last: number) => (end.tip[2] + Math.max(end.tip[2], last)) / 2;
        flowerShoot.far = halfOut(far.tip[2]);
        const added = ([3, 4] as const).map((lod) => cambiumTwigState?.plainerShoot(si, lod, pv));
        flowerShoot.sparse = added[0] ? halfOut(shootEnd(...added[0]).tip[2]) : flowerShoot.along;
        flowerShoot.few = added[1] ? halfOut(shootEnd(...added[1]).tip[2]) : flowerShoot.far;
        flowerShoot.wood = end.wood;
        return end.tip;
      });
    };
    const room = plan.variants.map((variant, v) => {
      const flowers = looks[variant.species].shootFlowers;
      return real && flowers && grown[v]?.cambium && !grown[v].palm ? flowerRoom(grown[v].size, flowers.perM2) : 0;
    });
    const total = room.reduce((a, b) => a + b, 0);
    if (total === 0) return null;
    const boxes = volumes.map((vol, v) => (room[v] > 0 ? { ...vol } : vol));
    const forms: { far: FlowerForm; flat: FlowerForm }[] = [];
    const pack = () => packFlowers(
      plan.variants.map((variant, v) => {
        const flowers = looks[variant.species].shootFlowers;
        const g = grown[v];
        if (room[v] === 0 || !flowers || !g?.cambium) return null;
        // (Where its crown is dressed from its clumps, so are its flowers.)
        const canopy = setup.shared ? directionalCanopy(boxes[v]) : null;
        const twigs = canopy ? attachShoots(g, boneRigs[v], boxes[v], canopy) : g.cambium.twigs;
        const lightAt = canopy
          ? (x: number, y: number, z: number) => [boxes[v], ...canopy].map((c) => skyAt(c, x, y, z)) as [number, number, number, number, number]
          : undefined;
        forms[v] = farFlower(g.size, twigs, setup.instanced ? "shoots" : setup.shared ? "cards" : TWIG_GROWTH_MOST);
        const petal = linear(flowers.petal);
        const tips = tipsOf.get(variant.species) ?? protoTips(variant.species);
        tipsOf.set(variant.species, tips);
        return { tree: g, twigs, seed: variant.seed, flowers, petal: [petal.r, petal.g, petal.b] as const, tips, nodeBone: boneRigs[v].nodeBone, lightAt };
      }),
    );
    return { room, total, most: Math.max(...room), forms, pack: pack as (() => PackedFlowers) | null };
  })();
  for (const vol of volumes) vol.sky = new Float32Array(0);
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));
  const uCamFwd = uniform(new THREE.Vector3(0, 0, -1));
  /** near, far, tanHalfFovY, aspect. */
  const uProjInfo = uniform(new THREE.Vector4(0.1, 20000, Math.tan(THREE.MathUtils.degToRad(25)), 1));
  /** farMode (0 dabs, 1 impostor, 2 hybrid, 3 splat), occlusion (0 off, 1 canopy, 2 depth), impostorPx, reversedDepth (0|1). */
  const uDetailMode = uniform(new THREE.Vector4(2, 1, DEFAULT_DETAIL.impostorPx, 1));
  const uShadowPass = uniform(0);
  const uShadowImpostors = uniform(0);
  /** windMode (0 off, 1 sway, 2 skeleton), footDetailDist (m), skipWindStep (0|1). */
  const uWindCfg = uniform(new THREE.Vector4(2, DEFAULT_DETAIL.footDetailDist, 0, 0));
  /** `detail.twigReach`. */
  const uTwigReach = uniform(1);
  /** Far-leaves twig-by-twig handover `(on, stretchedFrom, stretchedTo, held)` when `farMode === "leaves"`. */
  const uLeafBand = uniform(new THREE.Vector4(0, 1e8, 1e9, 1e9));
  /** Far-leaves impostor distance multiplier (`1` when off, bit-for-bit identical). */
  const uImpFar = uniform(1);
  /** Far-leaves outer transition distance to impostors (`1e9` when off, bit-for-bit identical). */
  const uLeavesTo = uniform(1e9);
  /** Far-leaves backlit floor alignment (`1` when `farMode === "leaves"`, `0` when off). */
  const uLeafMend = uniform(0);
  const uStochasticBark = uniform(DEFAULT_DETAIL.stochasticBark ? 1 : 0);
  /** The room round the picture before a twig is left out of it (`detail.twigTrim`): m, and m for each m from the eye. */
  const uTwigRoom = uniform(new THREE.Vector2(1e6, 0));
  const uPlanes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), "vec4");
  const uPromotedSlots = uniformArray(Array.from({ length: TREE_BONE_PROMOTED }, () => new THREE.Vector4()), "vec4");
  const slotAllocator = createPromotedSlotAllocator(TREE_BONE_PROMOTED, cap);
  const slotPlaneBuf = new Float32Array(24);
  const slotBounds = (() => {
    const N0 = Math.max(1, cap);
    const cx = new Float32Array(N0);
    const cy = new Float32Array(N0);
    const cz = new Float32Array(N0);
    const radius = new Float32Array(N0);
    const heightScale = new Float32Array(N0).fill(1);
    for (let i = 0; i < N; i++) {
      const tb = i * TREE_ROWS * 4;
      const h = treeData[tb + 4];
      const v = Math.round(treeData[tb + 15]);
      const g = grown[v];
      if (g) {
        const s = treeCullSphere(
          {
            x: treeData[tb],
            y: treeData[tb + 1],
            z: treeData[tb + 2],
            yaw: treeData[tb + 3],
            height: h,
            crownBase: treeData[tb + 5],
            crownRadius: treeData[tb + 6],
            leanX: treeData[tb + 12],
            leanZ: treeData[tb + 13],
            mirror: treeData[tb + 14],
            isStump: treeData[tb + 22] > 0.5 && treeData[tb + 22] < 1.5,
          },
          g.size,
          variantCullBounds[v],
          style.dabScale,
        );
        cx[i] = s.x;
        cy[i] = s.y;
        cz[i] = s.z;
        radius[i] = s.radius;
      } else {
        cx[i] = treeData[tb];
        cy[i] = treeData[tb + 1] + h * 0.5;
        cz[i] = treeData[tb + 2];
        radius[i] = Math.max(h * 0.55, treeData[tb + 6]) + h * 0.06;
      }
      const gH = g?.size.height ?? h;
      heightScale[i] = h / Math.max(gH, 0.5);
    }
    return { cx, cy, cz, radius, heightScale, shown: shownData };
  })();
  let lastCamX = Number.NaN;
  let lastCamY = 0;
  let lastCamZ = 0;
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
  /** Crustose/foliose bark lichen cover (styles.ts `lichen`). */
  const uLichen = uniform(style.lichen);
  /** structure, density (styles.ts). */
  const uLight = uniform(new THREE.Vector4(1, 1, 0, 0));
  /** Below this a dab's texel is not drawn: next to nothing with alpha to coverage, half without it. */
  const uAlphaCut = uniform(0.02);
  const uDrawClose = uniform(1);
  const uDrawLeaves = uniform(1);
  // The host can change targets after culling. Only widen the raster
  // footprint when the actual colour pass can resolve fractional coverage.
  const uRibbonAA = uniform(0).onRenderUpdate(({ renderer }) =>
    (renderer?.currentSamples ?? 0) > 1 && !shadowPassActive ? 1 : 0,
  );
  /** A spray's wood is widened to a pixel only where the colour pass can resolve a share of one. */
  const uTwigAA = uniform(0).onRenderUpdate(({ renderer }) => ((renderer?.currentSamples ?? 0) > 1 && !shadowPassActive ? 1 : 0));
  /** `[startM, endM, voxelModeActive, 0]` for near Cambium -> far `webgpu-clusters` voxel handoff. */
  const uVoxelHandoff = uniform(new THREE.Vector4(58, 80, 0, 0));
  /** Main-camera world position used by `clusterWindBridge` to compute exact per-tree handoff weight. */
  const uClusterCam = uniform(new THREE.Vector3());

  // ---- The pass that finds the trees in view. ----

  /** How much of a tree each tier draws: the share of the pattern below which it is drawn, from and to. */
  const tierShares = (px: Float) => {
    const near = clamp(px.sub(uDetail.x.mul(float(1).sub(uDetail.z))).div(uDetail.x.mul(uDetail.z).mul(2)), 0, 1);
    const far = clamp(px.sub(uDetail.y.mul(float(1).sub(uDetail.z))).div(uDetail.y.mul(uDetail.z).mul(2)), 0, 1);
    const imp = clamp(px.sub(uDetailMode.z.mul(float(1).sub(uDetail.z))).div(uDetailMode.z.mul(uDetail.z).mul(2)), 0, 1);
    return { near, far, imp };
  };

  /**
   * How big a tree is for choosing its tier (m): its height; a palm's, at most twice its crown's size, the
   * larger of its crown's width and depth. A tall palm's stem is a line, its crown a small part of it: by its
   * height, a 22 m fan palm drew its near crown from 200 m off.
   */
  const tierSize = (r1: Vec4, species: UInt): Float => {
    const palm = speciesR.element(species.mul(SPECIES_ROWS).add(7)).w;
    const crownDiam = r1.z.mul(2.4);
    const span = max(min(r1.x, r1.z.mul(3.6)), crownDiam);
    const crown = max(r1.z.mul(2), r1.x.sub(r1.y)).mul(2);
    return select(palm.greaterThan(0.5), min(r1.x, crown), span);
  };

  // ---- Hi-Z occlusion culling passes. ----

  let extDepthTex: THREE.Texture | null = null;
  const placeholderDepth = new THREE.DepthTexture(1, 1);
  placeholderDepth.type = THREE.FloatType;
  const extDepthNode = texture(placeholderDepth);

  const hizClear = Fn(() => {
    const k = instanceIndex;
    If(k.lessThan(uint(hiz.total)), () => {
      atomicStore(hizStore.element(k), uint(0));
    });
  })().compute(hiz.total);

  const namedUIntLoop = (name: string, end: THREE.Node<"uint">, body: (idx: THREE.Node<"uint">) => void) =>
    (
      Loop as unknown as (
        p: { start: THREE.Node<"uint">; end: THREE.Node<"uint">; type: "uint"; condition: string; name: string },
        f: (inputs: Record<string, THREE.Node<"uint">>) => void,
      ) => void
    )({ start: uint(0), end, type: "uint", condition: "<", name }, (inputs) => body(inputs[name]));

  const toHizMetric = (z: Float): UInt => {
    const safeZ = max(z, uProjInfo.x);
    const canopyD = uProjInfo.x.div(safeZ);
    const ndcDepth = select(
      uDetailMode.w.greaterThan(0.5),
      uProjInfo.x.mul(uProjInfo.y.sub(safeZ)).div(safeZ.mul(max(float(1e-6), uProjInfo.y.sub(uProjInfo.x)))),
      float(1).sub(uProjInfo.y.mul(safeZ.sub(uProjInfo.x)).div(safeZ.mul(max(float(1e-6), uProjInfo.y.sub(uProjInfo.x))))),
    );
    const metricF = select(uDetailMode.y.lessThan(1.5), canopyD, ndcDepth);
    return uint(clamp(metricF, 0, 1).mul(HIZ_MAX_UINT));
  };

  const setDispatch = (node: unknown, x: number, y = 1, z = 1) => {
    const n = node as { dispatchSize: [number, number, number] };
    const cur = n.dispatchSize;
    if (!cur || cur[0] !== x || cur[1] !== y || cur[2] !== z) n.dispatchSize = [x, y, z];
  };
  const occluderIdsAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.max(1, cap)), 1);
  const occluderIdsR = storage(occluderIdsAttr, "uint", Math.max(1, cap)).toReadOnly();
  const uOccluderCount = uniform(0, "uint");
  rebuildOccluders = () => {
    const dst = occluderIdsAttr.array as Uint32Array;
    let n = 0;
    for (let i = 0; i < activeN; i++) {
      if ((treeData[(i * TREE_ROWS + 5) * 4 + 1] ?? 0) < 1.5) continue;
      const v = Math.max(0, Math.min(V1 - 1, Math.floor(treeData[(i * TREE_ROWS + 3) * 4 + 3] ?? 0)));
      const sp = Math.max(0, Math.min(speciesCount - 1, Math.floor(variantData[v * 12 + 6] ?? 0)));
      const kExt = speciesData[(sp * SPECIES_ROWS + 3) * 4] ?? 0;
      const retention = speciesData[(sp * SPECIES_ROWS + 9) * 4 + 2] ?? 0;
      const trunkR = treeData[(i * TREE_ROWS + 1) * 4 + 3] ?? 0;
      const leanX = treeData[(i * TREE_ROWS + 3) * 4] ?? 0;
      const leanZ = treeData[(i * TREE_ROWS + 3) * 4 + 1] ?? 0;
      if ((kExt >= 0.45 && retention >= 0.75) || (trunkR >= 0.35 && Math.hypot(leanX, leanZ) < 0.08)) {
        dst[n++] = i;
      }
    }
    occluderCount = n;
    uOccluderCount.value = n;
    occluderIdsAttr.needsUpdate = true;
  };
  rebuildOccluders();
  let prevMaxPromotedSlot = -1;

  const hizCanopySplat = computeKernel(
    Fn(() => {
      const occIdx = workgroupId.x;
      If(occIdx.lessThan(uOccluderCount), () => {
        const id = occluderIdsR.element(occIdx);
        If(treesR.element(id.mul(TREE_ROWS).add(5)).y.greaterThan(1.5), () => {
          const r0 = treesR.element(id.mul(TREE_ROWS));
          const r1 = treesR.element(id.mul(TREE_ROWS).add(1));
          const r3 = treesR.element(id.mul(TREE_ROWS).add(3));
          const v = uint(r3.w);
          const vrow = variantsR.element(v.mul(3).add(1));
          const sp = uint(vrow.z);
          const kExt = speciesR.element(sp.mul(SPECIES_ROWS).add(3)).x;
          const retention = speciesR.element(sp.mul(SPECIES_ROWS).add(9)).z;
          const tanY = uProjInfo.z;
          const tanX = tanY.mul(uProjInfo.w);

          // Conservative dense evergreen crown core occluders (`k >= 0.45`, retained foliage >= 0.75).
          If(kExt.greaterThanEqual(float(0.45)).and(retention.greaterThanEqual(float(0.75))), () => {
            const cy = r0.y.add(r1.y).add(r1.x.sub(r1.y).mul(0.42));
            const crownHalf = r1.x.sub(r1.y).mul(0.5);
            const halfW = r1.z.mul(0.44);
            const halfH = min(crownHalf.mul(0.46), r1.z.mul(1.15));
            const rDepth = r1.z.mul(0.65);
            const d = vec3(r0.x, cy, r0.z).sub(uCam);
            const dist = length(d);
            const zc = dot(d, uCamFwd);
            If(halfW.greaterThan(0.2).and(halfH.greaterThan(0.2)).and(dist.lessThan(uDetail.w)).and(zc.sub(rDepth).greaterThan(uProjInfo.x)), () => {
              const xc = dot(d, uCamRight);
              const yc = dot(d, uCamUp);
              const zFar = zc.add(rDepth);
              const uCenter = float(0.5).add(xc.div(zc.mul(tanX).mul(2)));
              const vCenter = float(0.5).sub(yc.div(zc.mul(tanY).mul(2)));
              const halfU = halfW.div(zFar.mul(tanX).mul(2));
              const halfV = halfH.div(zFar.mul(tanY).mul(2));
              const u0 = clamp(uCenter.sub(halfU), 0, 1);
              const u1 = clamp(uCenter.add(halfU), 0, 1);
              const v0 = clamp(vCenter.sub(halfV), 0, 1);
              const v1 = clamp(vCenter.add(halfV), 0, 1);
              If(u1.greaterThan(u0).and(v1.greaterThan(v0)), () => {
                const x0 = uint(clamp(floor(u0.mul(HIZ_BASE_W)), 0, HIZ_BASE_W - 1)).toConst();
                const x1 = uint(clamp(floor(u1.mul(HIZ_BASE_W)), 0, HIZ_BASE_W - 1)).toConst();
                const y0 = uint(clamp(floor(v0.mul(HIZ_BASE_H)), 0, HIZ_BASE_H - 1)).toConst();
                const y1 = uint(clamp(floor(v1.mul(HIZ_BASE_H)), 0, HIZ_BASE_H - 1)).toConst();
                const spanW = x1.sub(x0).add(uint(1)).toConst();
                const totalCells = spanW.mul(y1.sub(y0).add(uint(1))).toConst();
                If(totalCells.lessThanEqual(uint(4096)), () => {
                  const metric = toHizMetric(zFar).toConst();
                  const iters = totalCells.add(uint(31)).div(uint(32)).toConst();
                  namedUIntLoop("ci", iters, (iter) => {
                    const ci = iter.mul(uint(32)).add(localId.x);
                    If(ci.lessThan(totalCells), () => {
                      const dy = ci.div(spanW);
                      const dx = ci.sub(dy.mul(spanW));
                      const idxH = y0.add(dy).mul(uint(HIZ_BASE_W)).add(x0.add(dx));
                      If(atomicLoad(hizStore.element(idxH)).lessThan(metric), () => {
                        atomicMax(hizStore.element(idxH), metric);
                      });
                    });
                  });
                });
              });
            });
          });

          // Thick upright foreground trunks (`trunkRadius >= 0.35 m`, minimal lean).
          If(r1.w.greaterThanEqual(float(0.35)).and(length(r3.xy).lessThan(float(0.08))), () => {
            const yBot = r0.y.add(0.4);
            const yTop = r0.y.add(min(r1.y, r1.x.mul(0.48)));
            const rT = r1.w.mul(0.42);
            If(yTop.greaterThan(yBot.add(1.5)), () => {
              const dBot = vec3(r0.x, yBot, r0.z).sub(uCam);
              const dTop = vec3(r0.x, yTop, r0.z).sub(uCam);
              const zb = dot(dBot, uCamFwd);
              const zt = dot(dTop, uCamFwd);
              If(zb.greaterThan(uProjInfo.x.add(rT)).and(zt.greaterThan(uProjInfo.x.add(rT))).and(zb.lessThan(float(90.0))), () => {
                const xb = dot(dBot, uCamRight);
                const xt = dot(dTop, uCamRight);
                const yb = dot(dBot, uCamUp);
                const yt = dot(dTop, uCamUp);
                const zFarT = max(zb, zt).add(rT);
                const uBot = float(0.5).add(xb.div(zb.mul(tanX).mul(2)));
                const vBot = float(0.5).sub(yb.div(zb.mul(tanY).mul(2)));
                const uTop = float(0.5).add(xt.div(zt.mul(tanX).mul(2)));
                const vTop = float(0.5).sub(yt.div(zt.mul(tanY).mul(2)));
                const halfUT = rT.div(zFarT.mul(tanX).mul(2));
                const rxSpan = uint(floor(halfUT.mul(2.0).mul(HIZ_BASE_W))).toConst();
                If(rxSpan.greaterThanEqual(uint(2)), () => {
                  const y0 = uint(clamp(floor(min(vTop, vBot).mul(HIZ_BASE_H)), 0, HIZ_BASE_H - 1)).toConst();
                  const y1 = uint(clamp(floor(max(vTop, vBot).mul(HIZ_BASE_H)), 0, HIZ_BASE_H - 1)).toConst();
                  const vTopPx = vTop.mul(HIZ_BASE_H);
                  const vBotPx = vBot.mul(HIZ_BASE_H);
                  const totalCellsT = y1.sub(y0).add(uint(1)).mul(rxSpan).toConst();
                  If(totalCellsT.lessThanEqual(uint(4096)), () => {
                    const metricT = toHizMetric(zFarT).toConst();
                    const itersT = totalCellsT.add(uint(31)).div(uint(32)).toConst();
                    namedUIntLoop("ti", itersT, (iter) => {
                      const ti = iter.mul(uint(32)).add(localId.x);
                      If(ti.lessThan(totalCellsT), () => {
                        const row = ti.div(rxSpan);
                        const col = ti.sub(row.mul(rxSpan));
                        const py = y0.add(row);
                        const t = clamp(float(py).add(0.5).sub(vTopPx).div(max(float(1.0), vBotPx.sub(vTopPx))), 0, 1);
                        const uCenterRow = mix(uTop, uBot, t);
                        const pxF = floor(uCenterRow.sub(halfUT).mul(HIZ_BASE_W)).add(float(col));
                        If(pxF.greaterThanEqual(0).and(pxF.lessThan(float(HIZ_BASE_W))), () => {
                          const idxT = py.mul(uint(HIZ_BASE_W)).add(uint(pxF));
                          If(atomicLoad(hizStore.element(idxT)).lessThan(metricT), () => {
                            atomicMax(hizStore.element(idxT), metricT);
                          });
                        });
                      });
                    });
                  });
                });
              });
            });
          });
        });
      });
    })(),
    [32, 1, 1],
  );
  setDispatch(hizCanopySplat, Math.max(1, occluderCount));

  const hizDepthSeed = Fn(() => {
    const k = instanceIndex;
    If(k.lessThan(uint(HIZ_BASE_W * HIZ_BASE_H)), () => {
      const y = k.div(uint(HIZ_BASE_W));
      const x = k.sub(y.mul(uint(HIZ_BASE_W)));
      const texSize = vec2(extDepthNode.size(int(0)) as unknown as Vec2).toConst();
      const maxX = max(float(0), texSize.x.sub(1));
      const maxY = max(float(0), texSize.y.sub(1));
      const ix0 = uint(clamp(floor(float(x).div(HIZ_BASE_W).mul(texSize.x)), 0, maxX)).toConst();
      const ix1 = uint(clamp(float(x).add(1).div(HIZ_BASE_W).mul(texSize.x).ceil().sub(1), float(ix0), maxX)).toConst();
      const iy0 = uint(clamp(floor(float(y).div(HIZ_BASE_H).mul(texSize.y)), 0, maxY)).toConst();
      const iy1 = uint(clamp(float(y).add(1).div(HIZ_BASE_H).mul(texSize.y).ceil().sub(1), float(iy0), maxY)).toConst();
      const spanX = ix1.sub(ix0).add(uint(1)).toConst();
      const total = spanX.mul(iy1.sub(iy0).add(uint(1))).toConst();
      const dMin = float(1).toVar();
      namedUIntLoop("hizS", total, (si) => {
        const dy = si.div(spanX);
        const dx = si.sub(dy.mul(spanX));
        const sx = int(ix0.add(dx));
        const sy = int(iy0.add(dy));
        const raw = textureLoad(extDepthNode, ivec2(sx, sy), int(0)).r;
        const d = select(uDetailMode.w.greaterThan(0.5), raw, float(1).sub(raw));
        dMin.assign(min(dMin, d));
      });
      atomicStore(hizStore.element(k), uint(clamp(dMin, 0, 1).mul(HIZ_MAX_UINT)));
    });
  })().compute(HIZ_BASE_W * HIZ_BASE_H);

  const umin = (a: UInt, b: UInt): UInt => select(a.lessThan(b), a, b);

  const hizDownsamplePasses = (() => {
    if (HIZ_BASE_W === 256 && HIZ_BASE_H === 128 && hiz.levels.length === 9) {
      const [l0, l1, l2, l3, l4, l5, l6, l7, l8] = hiz.levels;
      const workgroupU32 = (count: number) => workgroupArray("uint", count) as unknown as { element(idx: UInt): UInt };
      // Pass 1: 256x128 -> 128x64 -> 64x32 -> 32x16 -> 16x8 in workgroup shared memory.
      const sA = workgroupU32(128);
      const sB = workgroupU32(32);
      const p1 = computeKernel(
        Fn(() => {
          const lx = localId.x;
          const ly = localId.y;
          const wx = workgroupId.x;
          const wy = workgroupId.y;
          const x1 = wx.mul(uint(16)).add(lx);
          const y1 = wy.mul(uint(8)).add(ly);
          const load0 = (px: UInt, py: UInt) => atomicLoad(hizStore.element(py.mul(uint(l0.width)).add(px)));
          const x0 = x1.mul(uint(2));
          const y0 = y1.mul(uint(2));
          const m1 = umin(umin(load0(x0, y0), load0(x0.add(uint(1)), y0)), umin(load0(x0, y0.add(uint(1))), load0(x0.add(uint(1)), y0.add(uint(1))))).toConst();
          atomicStore(hizStore.element(uint(l1.offset).add(y1.mul(uint(l1.width))).add(x1)), m1);
          sA.element(ly.mul(uint(16)).add(lx)).assign(m1);
          workgroupBarrier();

          If(lx.lessThan(uint(8)).and(ly.lessThan(uint(4))), () => {
            const sx = lx.mul(uint(2));
            const sy = ly.mul(uint(2));
            const m2 = umin(
              umin(sA.element(sy.mul(uint(16)).add(sx)), sA.element(sy.mul(uint(16)).add(sx.add(uint(1))))),
              umin(sA.element(sy.add(uint(1)).mul(uint(16)).add(sx)), sA.element(sy.add(uint(1)).mul(uint(16)).add(sx.add(uint(1))))),
            ).toConst();
            const gx2 = wx.mul(uint(8)).add(lx);
            const gy2 = wy.mul(uint(4)).add(ly);
            atomicStore(hizStore.element(uint(l2.offset).add(gy2.mul(uint(l2.width))).add(gx2)), m2);
            sB.element(ly.mul(uint(8)).add(lx)).assign(m2);
          });
          workgroupBarrier();

          If(lx.lessThan(uint(4)).and(ly.lessThan(uint(2))), () => {
            const sx = lx.mul(uint(2));
            const sy = ly.mul(uint(2));
            const m3 = umin(
              umin(sB.element(sy.mul(uint(8)).add(sx)), sB.element(sy.mul(uint(8)).add(sx.add(uint(1))))),
              umin(sB.element(sy.add(uint(1)).mul(uint(8)).add(sx)), sB.element(sy.add(uint(1)).mul(uint(8)).add(sx.add(uint(1))))),
            ).toConst();
            const gx3 = wx.mul(uint(4)).add(lx);
            const gy3 = wy.mul(uint(2)).add(ly);
            atomicStore(hizStore.element(uint(l3.offset).add(gy3.mul(uint(l3.width))).add(gx3)), m3);
            sA.element(ly.mul(uint(4)).add(lx)).assign(m3);
          });
          workgroupBarrier();

          If(lx.lessThan(uint(2)).and(ly.equal(uint(0))), () => {
            const sx = lx.mul(uint(2));
            const m4 = umin(
              umin(sA.element(sx), sA.element(sx.add(uint(1)))),
              umin(sA.element(uint(4).add(sx)), sA.element(uint(4).add(sx.add(uint(1))))),
            ).toConst();
            const gx4 = wx.mul(uint(2)).add(lx);
            atomicStore(hizStore.element(uint(l4.offset).add(wy.mul(uint(l4.width))).add(gx4)), m4);
          });
        })(),
        [16, 8, 1],
      );
      setDispatch(p1, 8, 8, 1);

      // Pass 2: 16x8 -> 8x4 -> 4x2 -> 2x1 -> 1x1 in workgroup shared memory.
      const sC = workgroupU32(32);
      const sD = workgroupU32(8);
      const p2 = computeKernel(
        Fn(() => {
          const lx = localId.x;
          const ly = localId.y;
          const load4 = (px: UInt, py: UInt) => atomicLoad(hizStore.element(uint(l4.offset).add(py.mul(uint(l4.width))).add(px)));
          const x4 = lx.mul(uint(2));
          const y4 = ly.mul(uint(2));
          const m5 = umin(umin(load4(x4, y4), load4(x4.add(uint(1)), y4)), umin(load4(x4, y4.add(uint(1))), load4(x4.add(uint(1)), y4.add(uint(1))))).toConst();
          atomicStore(hizStore.element(uint(l5.offset).add(ly.mul(uint(l5.width))).add(lx)), m5);
          sC.element(ly.mul(uint(8)).add(lx)).assign(m5);
          workgroupBarrier();

          If(lx.lessThan(uint(4)).and(ly.lessThan(uint(2))), () => {
            const sx = lx.mul(uint(2));
            const sy = ly.mul(uint(2));
            const m6 = umin(
              umin(sC.element(sy.mul(uint(8)).add(sx)), sC.element(sy.mul(uint(8)).add(sx.add(uint(1))))),
              umin(sC.element(sy.add(uint(1)).mul(uint(8)).add(sx)), sC.element(sy.add(uint(1)).mul(uint(8)).add(sx.add(uint(1))))),
            ).toConst();
            atomicStore(hizStore.element(uint(l6.offset).add(ly.mul(uint(l6.width))).add(lx)), m6);
            sD.element(ly.mul(uint(4)).add(lx)).assign(m6);
          });
          workgroupBarrier();

          If(lx.lessThan(uint(2)).and(ly.equal(uint(0))), () => {
            const sx = lx.mul(uint(2));
            const m7 = umin(
              umin(sD.element(sx), sD.element(sx.add(uint(1)))),
              umin(sD.element(uint(4).add(sx)), sD.element(uint(4).add(sx.add(uint(1))))),
            ).toConst();
            atomicStore(hizStore.element(uint(l7.offset).add(lx)), m7);
            sC.element(lx).assign(m7);
          });
          workgroupBarrier();

          If(lx.equal(uint(0)).and(ly.equal(uint(0))), () => {
            const m8 = umin(sC.element(uint(0)), sC.element(uint(1)));
            atomicStore(hizStore.element(uint(l8.offset)), m8);
          });
        })(),
        [8, 4, 1],
      );
      setDispatch(p2, 1, 1, 1);
      return [p1, p2];
    }
    return hiz.levels.slice(1).map((lv, idx) => {
      const prev = hiz.levels[idx];
      const count = lv.width * lv.height;
      return Fn(() => {
        const k = instanceIndex;
        If(k.lessThan(uint(count)), () => {
          const y = k.div(uint(lv.width));
          const x = k.sub(y.mul(uint(lv.width)));
          const x0 = uint(clamp(float(x).mul(2), 0, prev.width - 1));
          const x1 = uint(clamp(float(x).mul(2).add(1), 0, prev.width - 1));
          const y0 = uint(clamp(float(y).mul(2), 0, prev.height - 1));
          const y1 = uint(clamp(float(y).mul(2).add(1), 0, prev.height - 1));
          const load = (px: UInt, py: UInt) => atomicLoad(hizStore.element(uint(prev.offset).add(py.mul(uint(prev.width))).add(px)));
          const m = umin(umin(load(x0, y0), load(x1, y0)), umin(load(x0, y1), load(x1, y1))).toVar();
          if ((prev.width & 1) === 1) {
            If(x.equal(uint(lv.width - 1)), () => {
              const x2 = uint(clamp(float(x).mul(2).add(2), 0, prev.width - 1));
              m.assign(umin(m, umin(load(x2, y0), load(x2, y1))));
            });
          }
          if ((prev.height & 1) === 1) {
            If(y.equal(uint(lv.height - 1)), () => {
              const y2 = uint(clamp(float(y).mul(2).add(2), 0, prev.height - 1));
              m.assign(umin(m, umin(load(x0, y2), load(x1, y2))));
            });
          }
          atomicStore(hizStore.element(uint(lv.offset).add(k)), m);
        });
      })().compute(count);
    });
  })();

  // Physical shoot bounds and rendered vertices must undergo the same piecewise vertical fit.
  const heightFit = (size: Vec4, grownSize: Vec4) => {
    const trunkUp = size.y.div(max(grownSize.y, float(0.01)));
    const crownUp = size.x.sub(size.y).div(max(grownSize.x.sub(grownSize.y), float(0.01)));
    const y = (h: Float) => select(h.lessThan(0), h.mul(max(trunkUp, float(0.75))),
      select(h.lessThan(grownSize.y), h.mul(trunkUp), size.y.add(h.sub(grownSize.y).mul(crownUp))));
    return { trunkUp, crownUp, y };
  };

  /** C1 gravitropic J-curve vertical weighting (regular & stump modes), shared by `cull` and `leanBendNode`. */
  const leanBendOf = (y: Float, crownBase: Float, height: Float, stumpMode: Float): Float => {
    const b = max(crownBase, float(0.05));
    const quad = select(y.lessThanEqual(0), y, y.sub(y.mul(y).mul((1 - LEAN_CROWN_SLOPE) * 0.5).div(b)));
    const lin = b.mul((1 - LEAN_CROWN_SLOPE) * 0.5).add(y.mul(LEAN_CROWN_SLOPE));
    const regular = select(y.lessThan(b), quad, lin);
    const yHold = max(float(RAILE_BH), crownBase);
    const ySub = max(y.sub(yHold), float(0));
    const bSub = max(height.sub(yHold).mul(0.5), float(0.25));
    const stumpQuad = ySub.mul(ySub).mul(LEAN_CROWN_SLOPE * 0.5).div(bSub);
    const stumpLin = ySub.sub(bSub.mul(0.5)).mul(LEAN_CROWN_SLOPE);
    const stumpBend = select(y.lessThanEqual(yHold), float(0), select(ySub.lessThan(bSub), stumpQuad, stumpLin));
    return select(stumpMode.greaterThan(0.5).and(stumpMode.lessThan(1.5)), stumpBend, regular);
  };

  const cull = computeKernel(
    Fn(() => {
    const id = instanceIndex;
    If(id.lessThan(uActiveCount), () => {
      const prevF2 = treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).toConst();
      const keepSlot = uWindCfg.z.greaterThan(0.5);
      treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(1))).assign(vec4(0, 0, 0, 0));
      treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).assign(
        vec4(float(0), float(0), select(keepSlot, prevF2.z, float(0)), select(keepSlot, prevF2.w, float(0))),
      );
      const r0 = treesR.element(id.mul(TREE_ROWS));
      const r1 = treesR.element(id.mul(TREE_ROWS).add(1));
      const r3 = treesR.element(id.mul(TREE_ROWS).add(3));
      const r5 = treesR.element(id.mul(TREE_ROWS).add(5));
      const v = uint(r3.w);
      const vrow0 = variantsR.element(v.mul(3)).toConst();
      // (Real-extent sphere matching `cullBounds.ts`: piecewise height fit, J-curve lean, yaw, dab scale, and wind margin.)
      const cbA = variantsR.element(uBoundsAt.add(v)).toConst();
      const cbB = variantsR.element(uBoundsAt2.add(v)).toConst();
      const acrossFit = r1.z.div(max(vrow0.z, float(1e-4)));
      const fitC = heightFit(r1, vrow0);
      const yLo = fitC.y(cbB.x).toConst();
      const yHi = fitC.y(cbB.y).toConst();
      const cyF = yLo.add(yHi).mul(0.5).toConst();
      const halfY = yHi.sub(yLo).mul(0.5).toConst();
      const lyMid = leanBendOf(cyF, r1.y, r1.x, r5.z).toConst();
      const lyLo = leanBendOf(yLo, r1.y, r1.x, r5.z);
      const lyHi = leanBendOf(yHi, r1.y, r1.x, r5.z);
      const qx = cbA.x.mul(r3.z).mul(acrossFit).add(r3.x.mul(lyMid));
      const qz = cbA.y.mul(acrossFit).add(r3.y.mul(lyMid));
      const yc = cos(r0.w);
      const ys = sin(r0.w);
      const centre = vec3(r0.x.add(qx.mul(yc).add(qz.mul(ys))), r0.y.add(cyF), r0.z.add(qz.mul(yc).sub(qx.mul(ys))));
      const leanSpread = length(r3.xy).mul(max(abs(lyHi.sub(lyMid)), abs(lyLo.sub(lyMid))));
      const fitSize = acrossFit.add(fitC.crownUp).mul(0.5);
      const ds = max(uStyle2.x, float(1));
      const dabExtraXZ = max(float(0), ds.mul(fitSize).sub(acrossFit)).mul(cbA.w);
      const dabExtraY = max(float(0), ds.mul(fitSize).sub(fitC.crownUp)).mul(cbA.w);
      const rXZ = cbA.z.mul(acrossFit).add(dabExtraXZ).add(leanSpread);
      const rY = halfY.add(dabExtraY);
      const cylR = sqrt(rXZ.mul(rXZ).add(rY.mul(rY)));
      const maxScale = max(max(acrossFit, fitC.crownUp), max(fitC.trunkUp, float(0.75)));
      const cyErr = abs(fitC.y(cbB.x.add(cbB.y).mul(0.5)).sub(cyF));
      const sphR = cbB.z.mul(maxScale).add(max(float(0), ds.mul(fitSize).sub(maxScale)).mul(cbA.w)).add(cyErr).add(leanSpread);
      const radius = min(cylR, sphR).add(r1.x.mul(0.06));
      // (A tree `showTrees` leaves out is on no list, as one out of view.)
      const seen = select(r5.y.lessThan(1.5), float(0), float(1)).toVar();
      for (let p = 0; p < 6; p++) {
        const plane = uPlanes.element(p) as unknown as Vec4;
        If(dot(plane.xyz, centre).add(plane.w).lessThan(radius.negate()), () => {
          seen.assign(0);
        });
      }
      const dVec = centre.sub(uCam);
      const dist = length(dVec);
      If(seen.greaterThan(0.5).and(dist.lessThan(uDetail.w)), () => {
        // Hi-Z occlusion test against canopy/depth pyramid.
        const occluded = uint(0).toVar();
        If(uDetailMode.y.greaterThan(0.5), () => {
          const zc = dot(dVec, uCamFwd);
          If(zc.sub(radius).greaterThan(uProjInfo.x.mul(1.5)), () => {
            const xc = dot(dVec, uCamRight);
            const yc = dot(dVec, uCamUp);
            const tanY = uProjInfo.z;
            const tanX = tanY.mul(uProjInfo.w);
            const nearZ = max(uProjInfo.x, zc.sub(radius));
            const uCenter = float(0.5).add(xc.div(zc.mul(tanX).mul(2)));
            const vCenter = float(0.5).sub(yc.div(zc.mul(tanY).mul(2)));
            const halfU = radius.div(nearZ.mul(tanX).mul(2));
            const halfV = radius.div(nearZ.mul(tanY).mul(2));
            const u0 = clamp(uCenter.sub(halfU), 0, 1);
            const u1 = clamp(uCenter.add(halfU), 0, 1);
            const v0 = clamp(vCenter.sub(halfV), 0, 1);
            const v1 = clamp(vCenter.add(halfV), 0, 1);
            const spanPx = max(u1.sub(u0).mul(HIZ_BASE_W), v1.sub(v0).mul(HIZ_BASE_H));
            const mip = uint(clamp(max(float(0), log2(max(float(1), spanPx)).ceil()), 0, hiz.levels.length - 1));
            const occMin = uint(HIZ_MAX_UINT).toVar();
            hiz.levels.forEach((lv, lIdx) => {
              If(mip.equal(uint(lIdx)), () => {
                const x0 = uint(clamp(floor(u0.mul(lv.width)), 0, lv.width - 1));
                const x1 = uint(clamp(floor(u1.mul(lv.width)), 0, lv.width - 1));
                const y0 = uint(clamp(floor(v0.mul(lv.height)), 0, lv.height - 1));
                const y1 = uint(clamp(floor(v1.mul(lv.height)), 0, lv.height - 1));
                const getH = (px: UInt, py: UInt) => atomicLoad(hizStore.element(uint(lv.offset).add(py.mul(uint(lv.width))).add(px)));
                occMin.assign(umin(umin(getH(x0, y0), getH(x1, y0)), umin(getH(x0, y1), getH(x1, y1))));
              });
            });
            const treeNear = toHizMetric(nearZ);
            If(occMin.greaterThan(uint(0)).and(treeNear.add(uint(2)).lessThan(occMin)), () => {
              occluded.assign(uint(1));
            });
          });
        });

        If(occluded.equal(uint(0)), () => {
          const vrow = variantsR.element(v.mul(3).add(1));
          const sp = uint(vrow.z);
          const px = tierSize(r1, sp).mul(uPxPerM).div(max(dist, float(0.1)));
          const { near, far, imp } = tierShares(px);
          const gone = smoothstep(uDetail.w.mul(0.9), uDetail.w, dist);
          // Effective impostor/voxel cutoff: 1 in `dabs`, `imp` in `hybrid`, `far` in `impostor`/`splat`,
          // or exact distance handoff `smoothstep(endM, startM, dist)` in `voxels`.
          const voxHandoffImp = float(1.0).sub(smoothstep(uVoxelHandoff.x, uVoxelHandoff.y, dist));
          const impRaw = select(
            uDetailMode.x.lessThan(0.5),
            float(1),
            select(
              uDetailMode.x.greaterThan(3.5),
              voxHandoffImp,
              select(uDetailMode.x.greaterThan(1.5).and(uDetailMode.x.lessThan(2.5)), imp, far),
            ),
          );
          const cbScale = clamp(float(36.0).div(max(uDetailMode.z, float(8.0))), float(0.5), float(2.5)).mul(
            select(uShadowPass.greaterThan(0.5), float(1), uImpFar),
          );
          const cbDistRaw = smoothstep(float(175.0).mul(cbScale), float(135.0).mul(cbScale), dist);
          const cbPxGuard = smoothstep(max(uDetailMode.z.mul(1.25), float(72.0)), max(uDetailMode.z.mul(1.85), float(108.0)), px);
          const cbDistImp = activeCambiumTwigs
            ? select(
                uShadowImpostors.greaterThan(0.5),
                float(0),
                select(
                  uDetailMode.x.lessThan(0.5).or(uDetailMode.x.greaterThan(3.5)).or(uShadowPass.greaterThan(0.5)),
                  float(1),
                  max(cbDistRaw, cbPxGuard),
                ),
              )
            : float(1);
          const leavesDistFade = select(
            uShadowPass.greaterThan(0.5).or(uLeavesTo.greaterThan(1e8)),
            float(1),
            smoothstep(uLeavesTo, uLeavesTo.mul(0.82), dist),
          );
          const impEff = min(min(impRaw, cbDistImp), leavesDistFade);
          const farEff = min(far, impEff);
          const cbNearScale = clamp(float(255.0).div(max(uDetail.x, float(60.0))), float(0.5), float(2.2));
          const cbDistNear = activeCambiumTwigs
            ? select(
                uShadowImpostors.greaterThan(0.5),
                float(0),
                select(
                  uShadowPass.greaterThan(0.5).or(uDrawLeaves.lessThan(0.5)),
                  float(1),
                  smoothstep(float(42.0).mul(cbNearScale), float(30.0).mul(cbNearScale), dist),
                ),
              )
            : float(1);
          const nearEff = min(min(near, farEff), cbDistNear);

          // Hoist per-tree wind gust, height-profile shelter, and ambient phase bin.
          const h = r1.x;
          const stiff = speciesR.element(sp.mul(SPECIES_ROWS).add(2)).w;
          const palm = min(speciesR.element(sp.mul(SPECIES_ROWS).add(7)).w, float(1));
          const speed = max(uWind.z, float(0));
          const wDir = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0)));
          const lag = sqrt(h).mul(0.15);
          const seed01 = fract(treesR.element(id.mul(TREE_ROWS).add(2)).w);
          const shelterC = world.windShelter ? clamp(world.windShelter(vec2(r0.x, r0.z)), float(0), float(1)) : float(1);
          const profInst = evalWindHeightProfileGpu(h.mul(0.65));
          const profVar = evalWindHeightProfileGpu(max(vrow0.x, float(0.5)).mul(0.65));
          const shelterH = shelterC.mul(pow(profInst.div(max(profVar, float(0.2))), float(1.7)));
          const gustCoordC = evalWorldGustPhaseGpu(r0.x, r0.z, wDir, uWindStep.y.sub(lag.mul(0.32)));
          const ambSpatialCoord = evalWorldGustPhaseGpu(r0.x, r0.z, wDir, lag.mul(0.32));
          const binFC = fract(ambSpatialCoord.div(Math.PI * 2)).mul(TREE_BONE_PHASE_BINS);

          const gust = evalGustDriveGpu(evalGustEnvelopeGpu(gustCoordC, seed01));
          const youngFlex = mix(float(0.68), float(1), smoothstep(float(3.5), float(11.0), h));
          const stiffTrunk = stiff.mul(mix(youngFlex, float(1), palm));
          const rawPush = evalAeroPressureGpu(speed.mul(profInst));
          const push = rawPush.mul(float(1).sub(stiffTrunk.mul(0.55))).mul(shelterC);
          treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS))).assign(vec4(gust, push, px, dist));
          treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(1))).assign(vec4(nearEff, farEff, impEff, gone));
          treeFrameW.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).assign(
            vec4(binFC, shelterH, select(keepSlot, prevF2.z, float(0)), select(keepSlot, prevF2.w, float(0))),
          );

          const base = uint(vrow.x);
          const n = uint(vrow.y);
          const put = (t: number) => {
            const slot = atomicAdd(countStore.element(uint(t * V).add(v)), uint(1));
            visibleW.element(base.add(n.mul(t)).add(slot)).assign(id);
          };
          If(nearEff.greaterThan(0), () => {
            put(0);
            if (closeFoliage) {
              const envelope = variantsR.element(uint(V1 * 5).add(v));
              const fit = heightFit(r1, vrow0);
              const low = fit.y(envelope.y), high = fit.y(envelope.z);
              // Basal sweep is at most the height times the instance's lean, including bent stumps.
              const reach = envelope.x.mul(r1.z.div(vrow0.z)).add(length(r3.xy).mul(max(abs(low), abs(high))));
              const dxz = max(float(0), length(uCam.xz.sub(r0.xz)).sub(reach));
              const y = uCam.y.sub(r0.y);
              const dy = max(float(0), max(low.sub(y), y.sub(high)));
              If(envelope.w.mul(uDrawClose).greaterThan(0).and(dxz.mul(dxz).add(dy.mul(dy)).lessThanEqual(envelope.w.add(0.01).pow(2))), () => put(CLOSE_LIST));
            }
            const pxPerR = r1.w.div(vrow0.w).mul(2).mul(uPxPerM).div(max(dist.sub(radius), float(0.1)));
            let depth: Float = float(0);
            const bare = uDrawLeaves.lessThan(0.5).and(uShadowPass.lessThan(0.5));
            const cutoff = select(bare, float(BARE_RIBBON_FADE[0]), float(KEEP_THIN[0]));
            for (const e of WOOD_BANDS) depth = depth.add(step(cutoff, pxPerR.mul(e)));
            const d = uint(depth);
            const slot = atomicAdd(countStore.element(uint(TIERS * V).add(d.mul(V)).add(v)), uint(1));
            visibleW.element(base.add(n.mul(uint(TIERS).add(d))).add(slot)).assign(id);
            If(dist.lessThanEqual(uWindCfg.y), () => put(FOOT_CLOSE_LIST)).Else(() => put(FOOT_FAR_LIST));
          });
          If(nearEff.lessThan(1).and(farEff.greaterThan(0)), () => {
            put(1);
            if (thinWood > 0) {
              // (Its width where the tree comes nearest the eye, as the near wood's bands go by. In a shadow, whose eye is not this one, all of it.)
              const across = r1.w.div(vrow0.w).mul(2 * LEAN_THIN).mul(max(min(vrow0.x, vrow0.z.mul(3.6)), vrow0.z.mul(2.4))).mul(uPxPerM).div(max(dist.sub(radius), float(0.1)));
              If(uShadowPass.greaterThan(0.5).or(across.greaterThan(float(KEEP_THIN[0]))), () => put(MID_THIN_LIST));
            }
          });
          If(farEff.lessThan(impEff), () => put(2));
          If(impEff.lessThan(1).and(uDetailMode.x.lessThan(3.5)), () => {
            const slot = atomicAdd(countStore.element(uint(TOTAL_LISTS * V)), uint(1));
            visibleW.element(uint(cap * TOTAL_LISTS).add(slot)).assign(id);
          });
        });
      });
      });
    })(),
    [64, 1, 1],
  );
  setDispatch(cull, Math.max(1, Math.ceil(activeN / 64)));

  const treeAmbientWindStep = Fn(() => {
    const aSlot = instanceIndex;
    If(aSlot.lessThan(uint(TREE_AMB_TOTAL)), () => {
      const vIdx = aSlot.div(uint(TREE_BONE_PHASE_BINS));
      const pIdx = aSlot.mod(uint(TREE_BONE_PHASE_BINS));
      const vr0 = variantsR.element(vIdx.mul(3));
      const wr0 = variantsR.element(uint(V1 * 3).add(vIdx));
      const wr1 = variantsR.element(uint(V1 * 4).add(vIdx));
      const sp = uint(variantsR.element(vIdx.mul(3).add(1)).z);
      const stiff = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(2)).w, float(0), float(1));
      const leafKind = speciesR.element(sp.mul(SPECIES_ROWS).add(3)).z;
      const isPalmSp = min(speciesR.element(sp.mul(SPECIES_ROWS).add(7)).w, float(1));
      const isNeedlePine = select(
        abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("needle")))).lessThan(0.5)
          .or(abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("pine")))).lessThan(0.5)),
        float(1),
        float(0),
      );
      const retention = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(9)).z, float(0), float(1));
      const leafRetentionMul = float(0.45).add(retention.mul(0.55));

      const ws = max(uWindStep.z, float(0));
      const uLocal = ws.mul(evalWindHeightProfileGpu(max(vr0.x, float(0.5)).mul(0.65)));
      const pressure = evalAeroPressureGpu(uLocal);
      const ambTheta = float(pIdx).div(TREE_BONE_PHASE_BINS).mul(Math.PI * 2).sub(uWindStep.y);
      const gustA = evalGustEnvelopeGpu(ambTheta, float(vIdx).mul(0.13));
      const gustDrive = evalGustDriveGpu(gustA);
      const swayC = sin(ambTheta.mul(1.93).add(float(vIdx).mul(1.7))).mul(0.18).mul(gustDrive);
      const limbBase = max(float(0.12), float(0.5).add(gustA.mul(0.66)).add(sin(ambTheta.mul(2.7)).mul(0.12)));
      const limbDrive = limbBase.mul(limbBase);

      const rawEqT = pressure.mul(gustDrive).mul(wr0.w).mul(leafRetentionMul);
      const rawEqC = pressure.mul(swayC).mul(wr0.w).mul(leafRetentionMul);
      const maxT = max(wr1.x, float(0.005));
      const eqT = rawEqT.div(float(1).add(abs(rawEqT).div(maxT)));
      const eqC = rawEqC.div(float(1).add(abs(rawEqC).div(maxT)));

      const rawEqL = pressure.mul(limbDrive).mul(wr1.z).mul(leafRetentionMul);
      const maxL = max(wr1.w, float(0.005));
      const eqL = rawEqL.div(float(1).add(abs(rawEqL).div(maxL)));

      const sOff = uint(TREE_AMB_OFFSET).add(aSlot.mul(uint(TREE_AMB_SLOT_STRIDE)));
      const st0 = treeFrameW.element(sOff).toVar();
      const st1 = treeFrameW.element(sOff.add(uint(1))).toVar();
      const thT = st0.x.toVar();
      const thC = st0.y.toVar();
      const vT = st0.z.toVar();
      const vC = st0.w.toVar();
      const thL = st1.x.toVar();
      const vL = st1.y.toVar();

      const dtEff = min(max(uWindStep.x, float(0)), float(0.05));
      If(dtEff.lessThanEqual(1e-5), () => {
        thT.assign(eqT);
        thC.assign(eqC);
        vT.assign(0);
        vC.assign(0);
        thL.assign(eqL);
        vL.assign(0);
      }).Else(() => {
        const hStep = dtEff.mul(0.5);
        const wT = min(wr0.z, float(28.0));
        const wT2 = wT.mul(wT);
        const zetaT = select(isPalmSp.greaterThan(0.5), float(0.14), select(isNeedlePine.greaterThan(0.5), float(0.12), float(0.17).add(stiff.mul(0.06))));
        const dT = wT.mul(zetaT).mul(2.0);
        const wL = min(wr1.y, float(36.0));
        const wL2 = wL.mul(wL);
        const zetaL = select(isNeedlePine.greaterThan(0.5), float(0.14), float(0.18));
        const dL = wL.mul(zetaL).mul(2.0);
        for (let s = 0; s < 2; s++) {
          const axT = wT2.mul(eqT.sub(thT)).sub(dT.mul(vT));
          const axC = wT2.mul(eqC.sub(thC)).sub(dT.mul(vC));
          vT.addAssign(axT.mul(hStep));
          vC.addAssign(axC.mul(hStep));
          thT.addAssign(vT.mul(hStep));
          thC.addAssign(vC.mul(hStep));
          const axTC = clamp(axT, float(-12.0), float(12.0));
          const axL = wL2.mul(eqL.sub(thL)).sub(dL.mul(vL)).sub(axTC.mul(0.05));
          vL.addAssign(axL.mul(hStep));
          thL.addAssign(vL.mul(hStep));
        }
      });

      treeFrameW.element(sOff).assign(vec4(thT, thC, vT, vC));
      treeFrameW.element(sOff.add(uint(1))).assign(vec4(thL, vL, 0, 0));
    });
  })().compute(TREE_AMB_TOTAL);

  const boneParallelWind = engineMaxBones <= 64;
  const namedWindLoop = (name: string, end: THREE.Node<"uint">, body: (idx: THREE.Node<"uint">) => void) =>
    (
      Loop as unknown as (
        p: { start: THREE.Node<"uint">; end: THREE.Node<"uint">; type: "uint"; condition: string; name: string },
        f: (inputs: Record<string, THREE.Node<"uint">>) => void,
      ) => void
    )({ start: uint(0), end, type: "uint", condition: "<", name }, (inputs) => body(inputs[name]));

  const treeWindStep = boneParallelWind
    ? (() => {
        const wgV4 = (count: number) => workgroupArray("vec4", count) as unknown as { element(idx: UInt): Vec4 };
        const wgU32 = (count: number) => workgroupArray("uint", count) as unknown as { element(idx: UInt): UInt };
        // ~5.6 KB total shared SRAM (well within WebGPU 16 KB workgroup limit).
        const shF = wgV4(64); // ownF.xyz in Stage A; reused for tailDisp.xyz in Stage C
        const shC = wgV4(64); // childF.xyz in Stage B; reused for cumOmega.xyz in Stage C
        const shM = wgV4(64); // ownM.xyz in Stage A -> mHere.xyz in Stage B
        const shDM = wgV4(64); // childM.xyz in Stage B; reused for vec4(ax, az, deflect, 0) in Stage C
        const shB = wgV4(64); // bVec.xyz in Stage A
        const shParent = wgU32(64); // 0 = root, parent + 1 = non-root
        const shDepth = wgU32(64); // tree depth computed by thread 0 in Stage B

        const k = computeKernel(
          Fn(() => {
            const pSlot = workgroupId.x;
            const b = localId.x;
            const validSlot = pSlot.lessThan(uint(TREE_BONE_PROMOTED)).toConst();
            const safeSlot = umin(pSlot, uint(TREE_BONE_PROMOTED - 1)).toConst();
            const slotOff = uint(TREE_BONE_OFFSET).add(safeSlot.mul(uint(TREE_PROM_SLOT_STRIDE))).toConst();
            const pMeta = (uPromotedSlots.element(safeSlot) as unknown as Vec4).toConst();
            const activeProm = validSlot.and(pMeta.x.greaterThan(0.5)).toConst();
            const safeOwner = uint(clamp(floor(pMeta.x.sub(1.0)), float(0), float(Math.max(0, cap - 1)))).toConst();
            const ownerR0 = treesR.element(safeOwner.mul(uint(TREE_ROWS))).toConst();
            const ownerR1 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(1))).toConst();
            const ownerR3 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(3))).toConst();
            const ownerR5 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(5))).toConst();
            const vIdx = uint(clamp(floor(ownerR3.w), float(0), float(Math.max(0, V1 - 1)))).toConst();
            const vr0 = variantsR.element(vIdx.mul(3)).toConst();
            const dirRow = variantsR.element(uint(V1 * 3).add(vIdx)).toConst();
            const rigOff = uint(dirRow.x).toConst();
            const boneCount = uint(clamp(floor(dirRow.y), float(0), float(engineMaxBones))).toConst();
            const isActiveTree = activeProm.and(boneCount.greaterThan(uint(0))).toConst();
            const isActiveBone = isActiveTree.and(b.lessThan(boneCount)).toConst();

            const prevHdr = select(activeProm, treeFrameW.element(slotOff), vec4(0, 0, 0, 0)).toConst();
            const sp = uint(variantsR.element(vIdx.mul(3).add(1)).z).toConst();
            const stiff = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(2)).w, float(0), float(1)).toConst();
            const leafKind = speciesR.element(sp.mul(SPECIES_ROWS).add(3)).z.toConst();
            const isPalmSp = min(speciesR.element(sp.mul(SPECIES_ROWS).add(7)).w, float(1)).toConst();
            const isNeedlePine = select(
              abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("needle")))).lessThan(0.5)
                .or(abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("pine")))).lessThan(0.5)),
              float(1),
              float(0),
            ).toConst();
            const retention = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(9)).z, float(0), float(1)).toConst();
            const flexMul = float(1).sub(stiff.mul(0.52)).toConst();
            const freqMul = float(1).add(stiff.mul(0.28)).toConst();

            const wDirW = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0))).toConst();
            const yawC = cos(ownerR0.w).toConst();
            const yawS = sin(ownerR0.w).toConst();
            const mirror = ownerR3.z.toConst();
            const wDirVar = normalize(
              vec2(wDirW.x.mul(yawC).sub(wDirW.y.mul(yawS)).mul(mirror), wDirW.y.mul(yawC).add(wDirW.x.mul(yawS))).add(vec2(1e-5, 0)),
            ).toConst();
            const perpVar = vec2(wDirVar.y.negate(), wDirVar.x).toConst();
            const gustTheta = evalWorldGustPhaseGpu(ownerR0.x, ownerR0.z, wDirW, uWindStep.y).toConst();
            const shelterVal = (world.windShelter ? clamp(world.windShelter(vec2(ownerR0.x, ownerR0.z)), float(0), float(1)) : float(1)).toConst();
            const hasStump = ownerR5.z.greaterThan(0.5).toConst();
            const ws = max(uWindStep.z, float(0)).toConst();
            const dampMul = min(float(1.0), ws.mul(0.08)).toConst();
            const hScale = max(pMeta.z, float(0.25)).toConst();
            const hVar = max(vr0.x, float(0.5)).toConst();
            const ownerVal = pMeta.x.toConst();
            const blendW = clamp(pMeta.y, float(0), float(1)).toConst();
            const newOwner = abs(prevHdr.w.sub(ownerVal)).greaterThan(0.5).toConst();
            const dtEff = min(max(uWindStep.x, float(0)), float(0.05)).toConst();
            const hStep = dtEff.mul(0.5).toConst();

            // Per-thread cached bone state (read ONCE in Stage A, reused in Stage C).
            const bVecT = vec3(0, 0, 0).toVar();
            const e1T = vec3(0, 0, 0).toVar();
            const e2T = vec3(0, 0, 0).toVar();
            const uBT = vec3(0, 0, 0).toVar();
            const lenBT = float(0).toVar();
            const prevStateT = vec4(0, 0, 0, 0).toVar();
            const tyT = float(0).toVar();
            const omegaT = float(0).toVar();
            const complianceT = float(0).toVar();
            const ordClassT = float(0).toVar();
            const maxRadT = float(0.004).toVar();
            const twistCompT = float(0).toVar();
            const ambOmegaTrunkT = vec3(0, 0, 0).toVar();
            const ambVelTrunkT = vec3(0, 0, 0).toVar();
            const ambOmegaLimbT = vec3(0, 0, 0).toVar();
            const ambVelLimbT = vec3(0, 0, 0).toVar();

            const bOff = slotOff.add(uint(1)).add(b.mul(uint(3))).toConst();

            // Stage A: parallel per-bone load & aerodynamic force/moment computation.
            If(isActiveBone, () => {
              const fVec = evalLocalForcesGpu(ownerR0.x, ownerR0.z);
              const locFVar = vec2(fVec.x.mul(yawC).sub(fVec.y.mul(yawS)).mul(mirror), fVec.y.mul(yawC).add(fVec.x.mul(yawS)));

              const lagP = sqrt(max(ownerR1.x, float(0.25))).mul(0.15);
              const ambSpatP = evalWorldGustPhaseGpu(ownerR0.x, ownerR0.z, wDirW, lagP.mul(0.32));
              const pFAmb = fract(ambSpatP.div(Math.PI * 2)).mul(TREE_BONE_PHASE_BINS);
              const aP0 = uint(floor(pFAmb)).mod(uint(TREE_BONE_PHASE_BINS));
              const aP1 = aP0.add(uint(1)).mod(uint(TREE_BONE_PHASE_BINS));
              const aAp = fract(pFAmb);
              const baseAmbP = vIdx.mul(uint(TREE_BONE_PHASE_BINS));
              const aOff0 = uint(TREE_AMB_OFFSET).add(baseAmbP.add(aP0).mul(uint(TREE_AMB_SLOT_STRIDE)));
              const aOff1 = uint(TREE_AMB_OFFSET).add(baseAmbP.add(aP1).mul(uint(TREE_AMB_SLOT_STRIDE)));
              const aSt0 = treeFrameW.element(aOff0);
              const aSt1 = treeFrameW.element(aOff1);
              const aL0 = treeFrameW.element(aOff0.add(uint(1)));
              const aL1 = treeFrameW.element(aOff1.add(uint(1)));

              const profInstP = evalWindHeightProfileGpu(ownerR1.x.mul(0.65));
              const profVarP = evalWindHeightProfileGpu(hVar.mul(0.65));
              const shelterHP = shelterVal.mul(pow(profInstP.div(max(profVarP, float(0.2))), float(1.7)));
              const ambThT = mix(aSt0.x, aSt1.x, aAp).mul(shelterHP);
              const ambThC = mix(aSt0.y, aSt1.y, aAp).mul(shelterHP);
              const ambVT = mix(aSt0.z, aSt1.z, aAp).mul(shelterHP);
              const ambVC = mix(aSt0.w, aSt1.w, aAp).mul(shelterHP);
              const ambThL = mix(aL0.x, aL1.x, aAp).mul(shelterHP);
              const ambVL = mix(aL0.y, aL1.y, aAp).mul(shelterHP);
              const ambBT = wDirVar.mul(ambThT).add(perpVar.mul(ambThC));
              const ambBV = wDirVar.mul(ambVT).add(perpVar.mul(ambVC));
              ambOmegaTrunkT.assign(vec3(ambBT.y, float(0), ambBT.x.negate()));
              ambVelTrunkT.assign(vec3(ambBV.y, float(0), ambBV.x.negate()));
              const ambBL = wDirVar.mul(ambThL);
              const ambBVL = wDirVar.mul(ambVL);
              ambOmegaLimbT.assign(vec3(ambBL.y, float(0), ambBL.x.negate()));
              ambVelLimbT.assign(vec3(ambBVL.y, float(0), ambBVL.x.negate()));

              const rOff = rigOff.add(b.mul(uint(BONE_RIG_VEC4_STRIDE)));
              const row0 = variantsR.element(rOff);
              const row1 = variantsR.element(rOff.add(uint(1)));
              const row2 = variantsR.element(rOff.add(uint(2)));
              const row3 = variantsR.element(rOff.add(uint(3)));
              const prevState = treeFrameW.element(bOff.add(uint(1))).toConst();
              prevStateT.assign(prevState);

              const parentF = row0.w;
              const exposedSail = row1.w;
              const woodArea = row2.x;
              const meta = row2.w;
              tyT.assign(row1.y);
              omegaT.assign(min(row2.y.mul(freqMul), float(36.0)));
              complianceT.assign(row2.z);
              twistCompT.assign(row3.w);

              const hashCode = floor(meta.div(32.0));
              const rem = meta.sub(hashCode.mul(32.0));
              const ordClass = floor(rem.div(8.0));
              const boneHash = hashCode.div(255.0);
              ordClassT.assign(ordClass);
              maxRadT.assign(max(float(0.004), rem.sub(ordClass.mul(8.0))));

              const bVec = row1.xyz.sub(row0.xyz);
              const basis = boneSwingBasisGpu(bVec) as unknown as { element: (col: number) => Vec3 };
              const e1 = vec3(basis.element(0));
              const e2 = vec3(basis.element(1));
              const lenB = basis.element(2).x;
              const uB = bVec.div(max(lenB, float(1e-5)));
              bVecT.assign(bVec);
              e1T.assign(e1);
              e2T.assign(e2);
              uBT.assign(uB);
              lenBT.assign(lenB);

              const segFrac = clamp(lenB.div(hVar), float(0.02), float(0.35));
              const ambVelSrc = select(ordClass.lessThan(0.5), ambVelTrunkT.mul(segFrac), select(ordClass.lessThan(1.5), ambVelLimbT.mul(0.35), vec3(0, 0, 0)));
              const velPrev = select(newOwner, vec2(dot(ambVelSrc, e1), dot(ambVelSrc, e2)), prevState.zw);

              const weepK = clamp(uB.y.negate().sub(0.32).div(0.55), float(0), float(1));
              const midB = row0.xyz.add(row1.xyz).mul(0.5);
              const uBone = ws.mul(evalWindHeightProfileGpu(max(float(0.25), midB.y.mul(hScale))));
              const qDyn = evalAeroPressureGpu(uBone);
              const phaseB = gustTheta.add(midB.x.mul(wDirVar.x).add(midB.z.mul(wDirVar.y)).mul(0.35)).sub(midB.y.mul(weepK).mul(0.55));
              const gustB = evalGustEnvelopeGpu(phaseB, boneHash.mul(0.5));
              const gDrive = evalGustDriveGpu(gustB);
              const turbAmp = select(
                ordClass.greaterThanEqual(2.0),
                float(0.24).mul(min(float(1), ws.div(4.5))),
                float(0.05).mul(min(float(1), ws.div(6.0))),
              );
              const turbB = turbAmp.mul(sin(phaseB.mul(2.7).add(boneHash.mul(6.283185))));
              const driveB = max(float(0.02), gDrive.add(turbB)).mul(shelterVal);

              const swayAmp = select(ordClass.greaterThanEqual(2.0), float(0.16), select(ordClass.greaterThanEqual(1.0), float(0.11), float(0.04)));
              const swayCross = swayAmp.mul(gDrive).mul(sin(phaseB.mul(1.93).add(boneHash.mul(6.283185)))).mul(shelterVal);
              const intoWind = max(float(0), uB.x.mul(wDirVar.x).add(uB.z.mul(wDirVar.y)).negate());
              const liftY = float(0.11).mul(gustB).add(float(0.2).mul(intoWind).mul(float(1).sub(weepK))).mul(qDyn).mul(driveB);

              const effArea = retention.mul(exposedSail).add(woodArea);
              const acrossScale = ownerR1.z.div(max(vr0.z, float(0.05)));
              const upScale = ownerR1.x.div(max(vr0.x, float(0.1)));
              const midSx = midB.x.mul(acrossScale).mul(mirror);
              const midSz = midB.z.mul(acrossScale);
              const midWorld = vec3(
                ownerR0.x.add(midSx.mul(yawC).add(midSz.mul(yawS))),
                ownerR0.y.add(midB.y.mul(upScale)),
                ownerR0.z.add(midSz.mul(yawC).sub(midSx.mul(yawS))),
              );
              const contactW = evalBoneContactForcesGpu(midWorld.x, midWorld.y, midWorld.z);
              const contactVar = vec3(
                contactW.x.mul(yawC).sub(contactW.z.mul(yawS)).mul(mirror),
                contactW.y,
                contactW.z.mul(yawC).add(contactW.x.mul(yawS)),
              );
              const wVelVec = e1.mul(velPrev.x).add(e2.mul(velPrev.y));
              const tipVel = cross(wVelVec, bVec).mul(0.35);
              const windVec3 = vec3(
                wDirVar.x.mul(driveB).add(perpVar.x.mul(swayCross)).mul(qDyn).add(locFVar.x.mul(0.12)),
                liftY,
                wDirVar.y.mul(driveB).add(perpVar.y.mul(swayCross)).mul(qDyn).add(locFVar.y.mul(0.12)),
              );
              const ownF = windVec3.sub(tipVel.mul(dampMul)).mul(effArea).add(contactVar.mul(max(effArea, float(0.18))));
              const cpVec = mix(bVec.mul(0.5), row3.xyz, retention);
              const ownM = cross(cpVec, ownF);

              shF.element(b).assign(vec4(ownF.x, ownF.y, ownF.z, 0));
              shC.element(b).assign(vec4(0, 0, 0, 0));
              shM.element(b).assign(vec4(ownM.x, ownM.y, ownM.z, 0));
              shDM.element(b).assign(vec4(0, 0, 0, 0));
              shB.element(b).assign(vec4(bVec.x, bVec.y, bVec.z, 0));
              shParent.element(b).assign(select(parentF.greaterThanEqual(-0.5), uint(parentF.add(1.5)), uint(0)));
            });
            workgroupBarrier();

            // Stage B: inward force/moment cascade + depth computation in SRAM only (thread 0).
            If(isActiveTree.and(b.equal(uint(0))), () => {
              namedWindLoop("br", boneCount, (br) => {
                const kb = boneCount.sub(uint(1)).sub(br);
                const cf = shC.element(kb).xyz;
                const cm = shDM.element(kb).xyz;
                const of = shF.element(kb).xyz;
                const om = shM.element(kb).xyz;
                const bv = shB.element(kb).xyz;
                const totF = of.add(cf);
                const mHere = cm.mul(0.9).add(om).add(cross(bv, cf));
                shM.element(kb).assign(vec4(mHere.x, mHere.y, mHere.z, 0));
                const p1 = shParent.element(kb);
                If(p1.greaterThan(uint(0)), () => {
                  const p = p1.sub(uint(1));
                  const cp = shC.element(p).xyz.add(totF);
                  const dp = shDM.element(p).xyz.add(mHere);
                  shC.element(p).assign(vec4(cp.x, cp.y, cp.z, 0));
                  shDM.element(p).assign(vec4(dp.x, dp.y, dp.z, 0));
                });
              });
              namedWindLoop("kd", boneCount, (kd) => {
                const p1 = shParent.element(kd);
                const dVal = select(p1.greaterThan(uint(0)), shDepth.element(p1.sub(uint(1))).add(uint(1)), uint(0));
                shDepth.element(kd).assign(dVal);
              });
            });
            workgroupBarrier();

            // Stage C: parallel spring precompute before reusing shF/shC/shDM.
            const eqT = vec2(0, 0).toVar();
            const thTwistT = float(0).toVar();
            const myDepthT = uint(0).toVar();
            const myParent1T = uint(0).toVar();
            const pinnedT = float(0).toVar();
            const th1T = float(0).toVar();
            const th2T = float(0).toVar();
            const v1T = float(0).toVar();
            const v2T = float(0).toVar();
            const w2T = float(0).toVar();
            const dT = float(0).toVar();
            If(isActiveBone, () => {
              const mHere = shM.element(b).xyz;
              const m123 = vec3(dot(mHere, e1T), dot(mHere, e2T), dot(mHere, uBT));
              const m12 = m123.xy;
              const pinned = hasStump.and(ordClassT.lessThan(0.5)).and(tyT.lessThanEqual(float(RAILE_BH + 0.02)));
              pinnedT.assign(select(pinned, float(1), float(0)));
              const rawEq = m12.mul(complianceT.mul(flexMul));
              const eqLen = length(rawEq);
              const softScale = select(eqLen.greaterThan(1e-6), float(1).div(float(1).add(eqLen.div(maxRadT))), float(1));
              eqT.assign(select(pinned, vec2(0, 0), rawEq.mul(softScale)));
              const rawTwist = m123.z.mul(twistCompT.mul(flexMul)).mul(retention);
              const maxTwist = max(float(0.003), maxRadT.mul(0.65));
              thTwistT.assign(select(pinned.or(dtEff.lessThanEqual(1e-5)), float(0), rawTwist.div(float(1).add(abs(rawTwist).div(maxTwist)))));
              myDepthT.assign(shDepth.element(b));
              myParent1T.assign(shParent.element(b));

              const segFracF = clamp(lenBT.div(hVar), float(0.02), float(0.35));
              const ambOmSrc = select(ordClassT.lessThan(0.5), ambOmegaTrunkT.mul(segFracF), select(ordClassT.lessThan(1.5), ambOmegaLimbT.mul(0.35), vec3(0, 0, 0)));
              const ambVSrc = select(ordClassT.lessThan(0.5), ambVelTrunkT.mul(segFracF), select(ordClassT.lessThan(1.5), ambVelLimbT.mul(0.35), vec3(0, 0, 0)));
              th1T.assign(select(newOwner, dot(ambOmSrc, e1T), prevStateT.x));
              th2T.assign(select(newOwner, dot(ambOmSrc, e2T), prevStateT.y));
              v1T.assign(select(newOwner, dot(ambVSrc, e1T), prevStateT.z));
              v2T.assign(select(newOwner, dot(ambVSrc, e2T), prevStateT.w));

              const isPend = ordClassT.greaterThanEqual(2.0).and(bVecT.y.lessThan(lenBT.mul(-0.45)));
              const zeta = select(
                isPend,
                float(0.18),
                select(
                  ordClassT.lessThan(0.5),
                  select(
                    isPalmSp.greaterThan(0.5),
                    float(0.14),
                    select(isNeedlePine.greaterThan(0.5), float(0.12), float(0.17).add(stiff.mul(0.05))),
                  ),
                  select(ordClassT.lessThan(1.5), select(isNeedlePine.greaterThan(0.5), float(0.14), float(0.17)), float(0.16)),
                ),
              );
              w2T.assign(omegaT.mul(omegaT));
              dT.assign(zeta.mul(omegaT).mul(2.0));
            });
            workgroupBarrier();

            // Stage C depth-wave spring + SO(3) FK across uniform constant-bound waves.
            namedWindLoop("dw", uint(rigDepthEnd), (dw) => {
              If(isActiveBone.and(myDepthT.equal(dw)), () => {
                const hasP = myParent1T.greaterThan(uint(0));
                const pIdx = select(hasP, myParent1T.sub(uint(1)), uint(0));
                const headDisp = select(hasP, shF.element(pIdx).xyz, vec3(0, 0, 0));
                const pCum = select(hasP, shC.element(pIdx).xyz, vec3(0, 0, 0));
                const pAcc = select(hasP, shDM.element(pIdx).xy, vec2(0, 0));

                const th1 = th1T.toVar();
                const th2 = th2T.toVar();
                const v1 = v1T.toVar();
                const v2 = v2T.toVar();
                const ax = float(0).toVar();
                const az = float(0).toVar();

                If(pinnedT.greaterThan(0.5), () => {
                  th1.assign(0);
                  th2.assign(0);
                  v1.assign(0);
                  v2.assign(0);
                }).Else(() => {
                  If(dtEff.lessThanEqual(1e-5), () => {
                    th1.assign(eqT.x);
                    th2.assign(eqT.y);
                    v1.assign(0);
                    v2.assign(0);
                  }).Else(() => {
                    const pAccC = clamp(pAcc, vec2(-12.0, -12.0), vec2(12.0, 12.0));
                    for (let s = 0; s < 2; s++) {
                      ax.assign(w2T.mul(eqT.x.sub(th1)).sub(dT.mul(v1)).sub(pAccC.x.mul(0.05)));
                      az.assign(w2T.mul(eqT.y.sub(th2)).sub(dT.mul(v2)).sub(pAccC.y.mul(0.05)));
                      v1.addAssign(ax.mul(hStep));
                      v2.addAssign(az.mul(hStep));
                      th1.addAssign(v1.mul(hStep));
                      th2.addAssign(v2.mul(hStep));
                    }
                    const thNorm = length(vec2(th1, th2));
                    const thLim = maxRadT.mul(1.15);
                    If(thNorm.greaterThan(thLim), () => {
                      const sc = thLim.div(thNorm);
                      th1.mulAssign(sc);
                      th2.mulAssign(sc);
                      v1.mulAssign(0.5);
                      v2.mulAssign(0.5);
                    });
                  });
                });

                const dOmega = e1T.mul(th1).add(e2T.mul(th2)).add(uBT.mul(thTwistT));
                const cumOmega = select(hasP, composeRotVecGpu(pCum, dOmega), dOmega);
                const tailDisp = headDisp.add(rotateVec3DispGpu(bVecT, cumOmega));
                const deflect = length(vec2(th1, th2)).add(length(vec2(v1, v2)).mul(0.08));

                shF.element(b).assign(vec4(tailDisp.x, tailDisp.y, tailDisp.z, 0));
                shC.element(b).assign(vec4(cumOmega.x, cumOmega.y, cumOmega.z, 0));
                shDM.element(b).assign(vec4(ax, az, deflect, 0));

                treeFrameW.element(bOff).assign(vec4(tailDisp.x, tailDisp.y, tailDisp.z, cumOmega.x));
                treeFrameW.element(bOff.add(uint(1))).assign(vec4(th1, th2, v1, v2));
                treeFrameW.element(bOff.add(uint(2))).assign(vec4(cumOmega.y, cumOmega.z, ax, az));
              });
              workgroupBarrier();
            });

            // Stage D: header & owner slot update (thread 0).
            If(validSlot.and(b.equal(uint(0))), () => {
              If(isActiveTree, () => {
                const deflectSum = float(0).toVar();
                namedWindLoop("ds", boneCount, (ds) => {
                  deflectSum.addAssign(shDM.element(ds).z);
                });
                const gustCenter = evalGustDriveGpu(evalGustEnvelopeGpu(gustTheta, float(0)));
                const nextPhase = mod(prevHdr.y.add(dtEff.mul(14.0)), float(Math.PI * 200));
                treeFrameW.element(slotOff).assign(vec4(gustCenter, nextPhase, deflectSum, ownerVal));

                const curF2 = treeFrameW.element(safeOwner.mul(uint(TREE_FRAME_ROWS)).add(uint(2)));
                treeFrameW.element(safeOwner.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).assign(
                  vec4(curF2.x, curF2.y, float(pSlot).add(1.0), blendW),
                );
              }).ElseIf(activeProm.not(), () => {
                treeFrameW.element(slotOff).assign(vec4(0, 0, 0, 0));
              });
            });
          })(),
          [64, 1, 1],
        );
        setDispatch(k, TREE_BONE_PROMOTED);
        return k;
      })()
    : (() => {
        const k = computeKernel(
          Fn(() => {
            const pSlot = instanceIndex;
            If(pSlot.lessThan(uint(TREE_BONE_PROMOTED)), () => {
              const slotOff = uint(TREE_BONE_OFFSET).add(pSlot.mul(uint(TREE_PROM_SLOT_STRIDE)));
              const prevHdr = treeFrameW.element(slotOff).toVar();
              const pMeta = uPromotedSlots.element(pSlot) as unknown as Vec4;
              const activeProm = pMeta.x.greaterThan(0.5);
              If(activeProm, () => {
                const safeOwner = uint(clamp(floor(pMeta.x.sub(1.0)), float(0), float(Math.max(0, cap - 1))));
                const ownerR0 = treesR.element(safeOwner.mul(uint(TREE_ROWS)));
                const ownerR1 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(1)));
                const ownerR3 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(3)));
                const ownerR5 = treesR.element(safeOwner.mul(uint(TREE_ROWS)).add(uint(5)));
                const vIdx = uint(clamp(floor(ownerR3.w), float(0), float(Math.max(0, V1 - 1))));
                const vr0 = variantsR.element(vIdx.mul(3));
                const dirRow = variantsR.element(uint(V1 * 3).add(vIdx));
                const rigOff = uint(dirRow.x);
                const boneCount = uint(clamp(floor(dirRow.y), float(0), float(engineMaxBones)));
                If(boneCount.greaterThan(uint(0)), () => {
                  const sp = uint(variantsR.element(vIdx.mul(3).add(1)).z);
                  const stiff = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(2)).w, float(0), float(1));
                  const leafKind = speciesR.element(sp.mul(SPECIES_ROWS).add(3)).z;
                  const isPalmSp = min(speciesR.element(sp.mul(SPECIES_ROWS).add(7)).w, float(1));
                  const isNeedlePine = select(
                    abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("needle")))).lessThan(0.5)
                      .or(abs(leafKind.sub(float(LEAF_KIND_ROWS.indexOf("pine")))).lessThan(0.5)),
                    float(1),
                    float(0),
                  );
                  const retention = clamp(speciesR.element(sp.mul(SPECIES_ROWS).add(9)).z, float(0), float(1));
                  const flexMul = float(1).sub(stiff.mul(0.52));
                  const freqMul = float(1).add(stiff.mul(0.28));
                  const wDirW = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0)));
                  const yawC = cos(ownerR0.w);
                  const yawS = sin(ownerR0.w);
                  const mirror = ownerR3.z;
                  const wDirVar = normalize(
                    vec2(wDirW.x.mul(yawC).sub(wDirW.y.mul(yawS)).mul(mirror), wDirW.y.mul(yawC).add(wDirW.x.mul(yawS))).add(vec2(1e-5, 0)),
                  );
                  const perpVar = vec2(wDirVar.y.negate(), wDirVar.x);
                  const gustTheta = evalWorldGustPhaseGpu(ownerR0.x, ownerR0.z, wDirW, uWindStep.y);
                  const shelterVal = world.windShelter ? clamp(world.windShelter(vec2(ownerR0.x, ownerR0.z)), float(0), float(1)) : float(1);
                  const fVec = evalLocalForcesGpu(ownerR0.x, ownerR0.z);
                  const locFVar = vec2(fVec.x.mul(yawC).sub(fVec.y.mul(yawS)).mul(mirror), fVec.y.mul(yawC).add(fVec.x.mul(yawS)));
                  const hasStump = ownerR5.z.greaterThan(0.5);
                  const ws = max(uWindStep.z, float(0));
                  const dampMul = min(float(1.0), ws.mul(0.08));
                  const hScale = max(pMeta.z, float(0.25));
                  const hVar = max(vr0.x, float(0.5));
                  const lagP = sqrt(max(ownerR1.x, float(0.25))).mul(0.15);
                  const ambSpatP = evalWorldGustPhaseGpu(ownerR0.x, ownerR0.z, wDirW, lagP.mul(0.32));
                  const pFAmb = fract(ambSpatP.div(Math.PI * 2)).mul(TREE_BONE_PHASE_BINS);
                  const aP0 = uint(floor(pFAmb)).mod(uint(TREE_BONE_PHASE_BINS));
                  const aP1 = aP0.add(uint(1)).mod(uint(TREE_BONE_PHASE_BINS));
                  const aAp = fract(pFAmb);
                  const baseAmbP = vIdx.mul(uint(TREE_BONE_PHASE_BINS));
                  const aOff0 = uint(TREE_AMB_OFFSET).add(baseAmbP.add(aP0).mul(uint(TREE_AMB_SLOT_STRIDE)));
                  const aOff1 = uint(TREE_AMB_OFFSET).add(baseAmbP.add(aP1).mul(uint(TREE_AMB_SLOT_STRIDE)));
                  const aSt0 = treeFrameW.element(aOff0);
                  const aSt1 = treeFrameW.element(aOff1);
                  const aL0 = treeFrameW.element(aOff0.add(uint(1)));
                  const aL1 = treeFrameW.element(aOff1.add(uint(1)));
                  const profInstP = evalWindHeightProfileGpu(ownerR1.x.mul(0.65));
                  const profVarP = evalWindHeightProfileGpu(hVar.mul(0.65));
                  const shelterHP = shelterVal.mul(pow(profInstP.div(max(profVarP, float(0.2))), float(1.7)));
                  const ambThT = mix(aSt0.x, aSt1.x, aAp).mul(shelterHP);
                  const ambThC = mix(aSt0.y, aSt1.y, aAp).mul(shelterHP);
                  const ambVT = mix(aSt0.z, aSt1.z, aAp).mul(shelterHP);
                  const ambVC = mix(aSt0.w, aSt1.w, aAp).mul(shelterHP);
                  const ambThL = mix(aL0.x, aL1.x, aAp).mul(shelterHP);
                  const ambVL = mix(aL0.y, aL1.y, aAp).mul(shelterHP);
                  const ambBT = wDirVar.mul(ambThT).add(perpVar.mul(ambThC));
                  const ambBV = wDirVar.mul(ambVT).add(perpVar.mul(ambVC));
                  const ambOmegaTrunk = vec3(ambBT.y, float(0), ambBT.x.negate());
                  const ambVelTrunk = vec3(ambBV.y, float(0), ambBV.x.negate());
                  const ambBL = wDirVar.mul(ambThL);
                  const ambBVL = wDirVar.mul(ambVL);
                  const ambOmegaLimb = vec3(ambBL.y, float(0), ambBL.x.negate());
                  const ambVelLimb = vec3(ambBVL.y, float(0), ambBVL.x.negate());
                  const ownerVal = pMeta.x;
                  const blendW = clamp(pMeta.y, float(0), float(1));
                  const newOwner = abs(prevHdr.w.sub(ownerVal)).greaterThan(0.5);
                  const dtEff = min(max(uWindStep.x, float(0)), float(0.05));
                  const hStep = dtEff.mul(0.5);

                  namedWindLoop("bz", boneCount, (bz) => {
                    const zOff = slotOff.add(uint(1)).add(bz.mul(uint(3)));
                    treeFrameW.element(zOff).assign(vec4(0, 0, 0, 0));
                    treeFrameW.element(zOff.add(uint(2))).assign(vec4(0, 0, 0, 0));
                  });
                  namedWindLoop("br", boneCount, (br) => {
                    const b = boneCount.sub(uint(1)).sub(br);
                    const rOff = rigOff.add(b.mul(uint(BONE_RIG_VEC4_STRIDE)));
                    const row0 = variantsR.element(rOff);
                    const row1 = variantsR.element(rOff.add(uint(1)));
                    const row2 = variantsR.element(rOff.add(uint(2)));
                    const row3 = variantsR.element(rOff.add(uint(3)));
                    const bOff = slotOff.add(uint(1)).add(b.mul(uint(3)));
                    const childF = treeFrameW.element(bOff).xyz.toVar();
                    const prevState = treeFrameW.element(bOff.add(uint(1))).toVar();
                    const childM = treeFrameW.element(bOff.add(uint(2))).xyz.toVar();
                    const parentF = row0.w;
                    const exposedSail = row1.w;
                    const woodArea = row2.x;
                    const meta = row2.w;
                    const hashCode = floor(meta.div(32.0));
                    const rem = meta.sub(hashCode.mul(32.0));
                    const ordClass = floor(rem.div(8.0));
                    const boneHash = hashCode.div(255.0);
                    const bVec = row1.xyz.sub(row0.xyz);
                    const basis = boneSwingBasisGpu(bVec) as unknown as { element: (col: number) => Vec3 };
                    const e1 = vec3(basis.element(0));
                    const e2 = vec3(basis.element(1));
                    const lenB = basis.element(2).x;
                    const segFrac = clamp(lenB.div(hVar), float(0.02), float(0.35));
                    const ambVelSrc = select(ordClass.lessThan(0.5), ambVelTrunk.mul(segFrac), select(ordClass.lessThan(1.5), ambVelLimb.mul(0.35), vec3(0, 0, 0)));
                    const velPrev = select(newOwner, vec2(dot(ambVelSrc, e1), dot(ambVelSrc, e2)), prevState.zw);
                    const uB = bVec.div(max(lenB, float(1e-5)));
                    const weepK = clamp(uB.y.negate().sub(0.32).div(0.55), float(0), float(1));
                    const midB = row0.xyz.add(row1.xyz).mul(0.5);
                    const uBone = ws.mul(evalWindHeightProfileGpu(max(float(0.25), midB.y.mul(hScale))));
                    const qDyn = evalAeroPressureGpu(uBone);
                    const phaseB = gustTheta.add(midB.x.mul(wDirVar.x).add(midB.z.mul(wDirVar.y)).mul(0.35)).sub(midB.y.mul(weepK).mul(0.55));
                    const gustB = evalGustEnvelopeGpu(phaseB, boneHash.mul(0.5));
                    const gDrive = evalGustDriveGpu(gustB);
                    const turbAmp = select(
                      ordClass.greaterThanEqual(2.0),
                      float(0.24).mul(min(float(1), ws.div(4.5))),
                      float(0.05).mul(min(float(1), ws.div(6.0))),
                    );
                    const turbB = turbAmp.mul(sin(phaseB.mul(2.7).add(boneHash.mul(6.283185))));
                    const driveB = max(float(0.02), gDrive.add(turbB)).mul(shelterVal);
                    const swayAmp = select(ordClass.greaterThanEqual(2.0), float(0.16), select(ordClass.greaterThanEqual(1.0), float(0.11), float(0.04)));
                    const swayCross = swayAmp.mul(gDrive).mul(sin(phaseB.mul(1.93).add(boneHash.mul(6.283185)))).mul(shelterVal);
                    const intoWind = max(float(0), uB.x.mul(wDirVar.x).add(uB.z.mul(wDirVar.y)).negate());
                    const liftY = float(0.11).mul(gustB).add(float(0.2).mul(intoWind).mul(float(1).sub(weepK))).mul(qDyn).mul(driveB);
                    const effArea = retention.mul(exposedSail).add(woodArea);
                    const acrossScale = ownerR1.z.div(max(vr0.z, float(0.05)));
                    const upScale = ownerR1.x.div(max(vr0.x, float(0.1)));
                    const midSx = midB.x.mul(acrossScale).mul(mirror);
                    const midSz = midB.z.mul(acrossScale);
                    const midWorld = vec3(
                      ownerR0.x.add(midSx.mul(yawC).add(midSz.mul(yawS))),
                      ownerR0.y.add(midB.y.mul(upScale)),
                      ownerR0.z.add(midSz.mul(yawC).sub(midSx.mul(yawS))),
                    );
                    const contactW = evalBoneContactForcesGpu(midWorld.x, midWorld.y, midWorld.z);
                    const contactVar = vec3(
                      contactW.x.mul(yawC).sub(contactW.z.mul(yawS)).mul(mirror),
                      contactW.y,
                      contactW.z.mul(yawC).add(contactW.x.mul(yawS)),
                    );
                    const wVelVec = e1.mul(velPrev.x).add(e2.mul(velPrev.y));
                    const tipVel = cross(wVelVec, bVec).mul(0.35);
                    const windVec3 = vec3(
                      wDirVar.x.mul(driveB).add(perpVar.x.mul(swayCross)).mul(qDyn).add(locFVar.x.mul(0.12)),
                      liftY,
                      wDirVar.y.mul(driveB).add(perpVar.y.mul(swayCross)).mul(qDyn).add(locFVar.y.mul(0.12)),
                    );
                    const ownF = windVec3.sub(tipVel.mul(dampMul)).mul(effArea).add(contactVar.mul(max(effArea, float(0.18))));
                    const cpVec = mix(bVec.mul(0.5), row3.xyz, retention);
                    const mHere = childM.mul(0.9).add(cross(cpVec, ownF)).add(cross(bVec, childF));
                    If(parentF.greaterThanEqual(-0.5), () => {
                      const pOff = slotOff.add(uint(1)).add(uint(max(parentF, float(0))).mul(uint(3)));
                      const curPF = treeFrameW.element(pOff).toVar();
                      const curPM = treeFrameW.element(pOff.add(uint(2))).toVar();
                      const totF = ownF.add(childF);
                      treeFrameW.element(pOff).assign(vec4(curPF.xyz.add(totF), curPF.w));
                      treeFrameW.element(pOff.add(uint(2))).assign(vec4(curPM.xyz.add(mHere), curPM.w));
                    });
                    treeFrameW.element(bOff).assign(vec4(dot(mHere, e1), dot(mHere, e2), dot(mHere, uB), 0));
                  });
                  const deflectSum = float(0).toVar();
                  namedWindLoop("bf", boneCount, (bf) => {
                    const b = bf;
                    const rOff = rigOff.add(b.mul(uint(BONE_RIG_VEC4_STRIDE)));
                    const row0 = variantsR.element(rOff);
                    const row1 = variantsR.element(rOff.add(uint(1)));
                    const row2 = variantsR.element(rOff.add(uint(2)));
                    const row3 = variantsR.element(rOff.add(uint(3)));
                    const bOff = slotOff.add(uint(1)).add(b.mul(uint(3)));
                    const m123 = treeFrameW.element(bOff).xyz.toVar();
                    const m12 = m123.xy;
                    const prevState = treeFrameW.element(bOff.add(uint(1))).toVar();
                    const parentF = row0.w;
                    const ty = row1.y;
                    const omega = min(row2.y.mul(freqMul), float(36.0));
                    const compliance = row2.z;
                    const meta = row2.w;
                    const bVec = row1.xyz.sub(row0.xyz);
                    const basis = boneSwingBasisGpu(bVec) as unknown as { element: (col: number) => Vec3 };
                    const e1 = vec3(basis.element(0));
                    const e2 = vec3(basis.element(1));
                    const lenB = basis.element(2).x;
                    const hashCode = floor(meta.div(32.0));
                    const rem = meta.sub(hashCode.mul(32.0));
                    const ordClass = floor(rem.div(8.0));
                    const maxRad = max(float(0.004), rem.sub(ordClass.mul(8.0)));
                    const pinned = hasStump.and(ordClass.lessThan(0.5)).and(ty.lessThanEqual(float(RAILE_BH + 0.02)));
                    const rawEq = m12.mul(compliance.mul(flexMul));
                    const eqLen = length(rawEq);
                    const softScale = select(eqLen.greaterThan(1e-6), float(1).div(float(1).add(eqLen.div(maxRad))), float(1));
                    const eq = select(pinned, vec2(0, 0), rawEq.mul(softScale));
                    const hasP = parentF.greaterThanEqual(-0.5);
                    const pOff = slotOff.add(uint(1)).add(uint(max(parentF, float(0))).mul(uint(3)));
                    const pRow0 = select(hasP, treeFrameW.element(pOff), vec4(0, 0, 0, 0)).toVar();
                    const pRow2 = select(hasP, treeFrameW.element(pOff.add(uint(2))), vec4(0, 0, 0, 0)).toVar();
                    const headDisp = pRow0.xyz;
                    const pCum = vec3(pRow0.w, pRow2.x, pRow2.y);
                    const pAcc = pRow2.zw;
                    const segFracF = clamp(lenB.div(hVar), float(0.02), float(0.35));
                    const ambOmSrc = select(ordClass.lessThan(0.5), ambOmegaTrunk.mul(segFracF), select(ordClass.lessThan(1.5), ambOmegaLimb.mul(0.35), vec3(0, 0, 0)));
                    const ambVSrc = select(ordClass.lessThan(0.5), ambVelTrunk.mul(segFracF), select(ordClass.lessThan(1.5), ambVelLimb.mul(0.35), vec3(0, 0, 0)));
                    const th1 = select(newOwner, dot(ambOmSrc, e1), prevState.x).toVar();
                    const th2 = select(newOwner, dot(ambOmSrc, e2), prevState.y).toVar();
                    const v1 = select(newOwner, dot(ambVSrc, e1), prevState.z).toVar();
                    const v2 = select(newOwner, dot(ambVSrc, e2), prevState.w).toVar();
                    const ax = float(0).toVar();
                    const az = float(0).toVar();
                    If(pinned, () => {
                      th1.assign(0); th2.assign(0); v1.assign(0); v2.assign(0);
                    }).Else(() => {
                      If(dtEff.lessThanEqual(1e-5), () => {
                        th1.assign(eq.x); th2.assign(eq.y); v1.assign(0); v2.assign(0);
                      }).Else(() => {
                        const isPend = ordClass.greaterThanEqual(2.0).and(bVec.y.lessThan(lenB.mul(-0.45)));
                        const zeta = select(
                          isPend, float(0.18),
                          select(
                            ordClass.lessThan(0.5),
                            select(isPalmSp.greaterThan(0.5), float(0.14), select(isNeedlePine.greaterThan(0.5), float(0.12), float(0.17).add(stiff.mul(0.05)))),
                            select(ordClass.lessThan(1.5), select(isNeedlePine.greaterThan(0.5), float(0.14), float(0.17)), float(0.16)),
                          ),
                        );
                        const w2 = omega.mul(omega);
                        const d = zeta.mul(omega).mul(2.0);
                        const pAccC = clamp(pAcc, vec2(-12.0, -12.0), vec2(12.0, 12.0));
                        for (let s = 0; s < 2; s++) {
                          ax.assign(w2.mul(eq.x.sub(th1)).sub(d.mul(v1)).sub(pAccC.x.mul(0.05)));
                          az.assign(w2.mul(eq.y.sub(th2)).sub(d.mul(v2)).sub(pAccC.y.mul(0.05)));
                          v1.addAssign(ax.mul(hStep));
                          v2.addAssign(az.mul(hStep));
                          th1.addAssign(v1.mul(hStep));
                          th2.addAssign(v2.mul(hStep));
                        }
                        const thNorm = length(vec2(th1, th2));
                        const thLim = maxRad.mul(1.15);
                        If(thNorm.greaterThan(thLim), () => {
                          const sc = thLim.div(thNorm);
                          th1.mulAssign(sc); th2.mulAssign(sc); v1.mulAssign(0.5); v2.mulAssign(0.5);
                        });
                      });
                    });
                    const bLenInv = float(1).div(max(lenB, float(1e-5)));
                    const uBf = bVec.mul(bLenInv);
                    const rawTwist = m123.z.mul(row3.w.mul(flexMul)).mul(retention);
                    const maxTwist = max(float(0.003), maxRad.mul(0.65));
                    const thTwist = select(pinned.or(dtEff.lessThanEqual(1e-5)), float(0), rawTwist.div(float(1).add(abs(rawTwist).div(maxTwist))));
                    const dOmega = e1.mul(th1).add(e2.mul(th2)).add(uBf.mul(thTwist));
                    const cumOmega = select(hasP, composeRotVecGpu(pCum, dOmega), dOmega);
                    const tailDisp = headDisp.add(rotateVec3DispGpu(bVec, cumOmega));
                    deflectSum.addAssign(length(vec2(th1, th2)).add(length(vec2(v1, v2)).mul(0.08)));
                    treeFrameW.element(bOff).assign(vec4(tailDisp.x, tailDisp.y, tailDisp.z, cumOmega.x));
                    treeFrameW.element(bOff.add(uint(1))).assign(vec4(th1, th2, v1, v2));
                    treeFrameW.element(bOff.add(uint(2))).assign(vec4(cumOmega.y, cumOmega.z, ax, az));
                  });
                  const gustCenter = evalGustDriveGpu(evalGustEnvelopeGpu(gustTheta, float(0)));
                  const nextPhase = mod(prevHdr.y.add(dtEff.mul(14.0)), float(Math.PI * 200));
                  treeFrameW.element(slotOff).assign(vec4(gustCenter, nextPhase, deflectSum, ownerVal));
                  const curF2 = treeFrameW.element(safeOwner.mul(uint(TREE_FRAME_ROWS)).add(uint(2)));
                  treeFrameW.element(safeOwner.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).assign(
                    vec4(curF2.x, curF2.y, float(pSlot).add(1.0), blendW),
                  );
                });
              }).Else(() => {
                treeFrameW.element(slotOff).assign(vec4(0, 0, 0, 0));
              });
            });
          })(),
          [64, 1, 1],
        );
        setDispatch(k, Math.max(1, Math.ceil(TREE_BONE_PROMOTED / 64)));
        return k;
      })();

  const finish = Fn(() => {
    const k = instanceIndex;
    If(k.lessThan(uint(TOTAL_LISTS * V)), () => {
      const c = atomicLoad(countStore.element(k));
      If(k.lessThan(uint(WOOD_LISTS * V)), () => {
        woodArgsStore.element(k.mul(5).add(1)).assign(c);
      });
      If(k.lessThan(uint(TIERS * V)), () => {
        dabArgsStore.element(k.mul(5).add(1)).assign(c);
        strokeArgsStore.element(k.mul(5).add(1)).assign(c);
        sheetArgsStore.element(k.mul(5).add(1)).assign(c);
        frondArgsStore.element(k.mul(5).add(1)).assign(c);
      });
      if (closeFoliage) If(k.greaterThanEqual(uint(CLOSE_LIST * V)), () => {
        const record = k.sub(uint((CLOSE_LIST - TIERS) * V));
        dabArgsStore.element(record.mul(5).add(1)).assign(c);
      });
      atomicStore(countStore.element(k), uint(0));
    });
    If(k.equal(uint(0)), () => {
      const ic = atomicLoad(countStore.element(uint(TOTAL_LISTS * V)));
      impArgsStore.element(uint(1)).assign(ic);
      atomicStore(countStore.element(uint(TOTAL_LISTS * V)), uint(0));
    });
  })().compute(Math.max(1, TOTAL_LISTS * V));

  // ---- What every tree's shaders share: which tree, its fit, its wind, its light. ----

  /** The tree this instance of variant `v` in tier `t` is (drawn from list `list`, the tier's own by default), and its rows. */
  // (Each row read once, into a constant of the shader: a buffer's element is not kept by three as other
  // expressions are, and was written out again wherever it was used, the tree's own number inside each, so that
  // the near feet's vertex shader came to 3,000 lines. A species' rows are made constants when first asked for.)
  const treeById = (t: number, id: UInt) => {
    const row = (k: number) => treesR.element(id.mul(TREE_ROWS).add(k)).toConst();
    const r0 = row(0);
    const r1 = row(1);
    const r2 = row(2);
    const r3 = row(3);
    const r4 = row(4);
    const r5 = row(5);
    const v = uint(r3.w);
    const vrow0 = variantsR.element(v.mul(3)).toConst();
    const vrow1 = variantsR.element(v.mul(3).add(1)).toConst();
    const speciesAt = uint(vrow1.z).mul(SPECIES_ROWS).toConst();
    const rows = Array.from({ length: SPECIES_ROWS }, (_, k) => speciesR.element(speciesAt.add(k)).toConst());
    const srow = (k: number) => rows[k];
    // (Its yaw's cosine and sine, once: every turn into and out of the tree's frame uses them.)
    const yawC = cos(r0.w).toConst();
    const yawS = sin(r0.w).toConst();
    /** What `hoisted` puts first in a vertex shader. */
    const early: THREE.Node[] = [id, r0, r1, r2, r3, r4, r5, vrow0, vrow1, speciesAt, ...rows, yawC, yawS];
    return { id, vrow0, vrow1, r0, r1, r2, r3, r4, r5, srow, yawC, yawS, tier: t, early };
  };
  const treeTransformById = (id: UInt): TreeRows => {
    const row = (k: number) => treesR.element(id.mul(TREE_ROWS).add(k)).toConst();
    const r0 = row(0);
    const r1 = row(1);
    const r3 = row(3);
    const r5 = row(5);
    const v = uint(r3.w);
    const vrow0 = variantsR.element(v.mul(3)).toConst();
    const yawC = cos(r0.w).toConst();
    const yawS = sin(r0.w).toConst();
    return { id, vrow0, r0, r1, r3, r5, yawC, yawS } as unknown as TreeRows;
  };
  /**
   * A vertex shader's position `at`, with the tree's rows (and `more`) read first, where the whole of the shader
   * sees them: a constant three first meets inside one side of an `if` (a `select`, as often as not) it writes
   * out again on the other, and a near foot's shape, met so, was written out six times.
   */
  const hoisted = (T: TreeRows, at: Vec3, more: THREE.Node[] = []): Vec3 =>
    Fn(() => {
      for (const n of [...T.early, ...more]) n.toStack();
      return at;
    })() as unknown as Vec3;
  /**
   * The list a mesh draws its trees from, as the mesh says (`userData.treesList`), for a material drawn by meshes
   * alike but for their lists: the near wood's depths, the near feet close and far, and the mid and far tiers'
   * fronds share one material each, and so one pipeline, where each list's number written into the shader made
   * a pipeline of each.
   */
  const uList = uniform(0, "uint").onObjectUpdate(({ object }) => (object?.userData.treesList as number | undefined) ?? 0);
  const treeOf = (t: number, v: Float, list: number | UInt = t) => {
    const vrow1 = variantsR.element(uint(v).mul(3).add(1)).toConst();
    const id = visibleR.element(uint(vrow1.x).add(uint(vrow1.y).mul(list)).add(instanceIndex)).toConst();
    return treeById(t, id);
  };
  type TreeRows = ReturnType<typeof treeOf>;
  /**
   * How far a branch this thick has its twigs' colour and not its bark's (`pigment`: its species' row 10). One near
   * black served every species on wood up to 22 cm across, and a beech's or an oak's thin branches stood before
   * its pale limbs like wires; the drawn looks keep it, their dark line round a crown's light.
   */
  const twigBarkShare = (radius: Float, pigment: Vec4): Float => {
    if (!twigsOwnBark) return float(1).sub(smoothstep(float(0.03), float(0.11), radius));
    const to = select(pigment.w.greaterThan(0), pigment.w, float(TWIG_TO));
    return float(1).sub(smoothstep(to.mul(TWIG_FROM), to, radius));
  };
  const TWIG_LINE = vec3(0.055, 0.047, 0.038);
  /** A thin branch's colour: its species' own, else its bark's (`bark`), a little darker. */
  const twigBarkColor = (pigment: Vec4, bark: Vec3): Vec3 =>
    select(pigment.w.greaterThan(0), pigment.xyz, twigsOwnBark ? bark.mul(TWIG_DIM) : TWIG_LINE);
  /** ... and how much of it shows at its thinnest. */
  const TWIG_FULL = twigsOwnBark ? 1 : 0.85;

  // Share the draw-list cutoff with the foliage and its supporting wood. A zero
  // range belongs to a variant that only draws the ordinary cards.
  const shootFade = (variant: Float, distance: Float) => {
    const range = variantsR.element(uCloseAt.add(uint(variant))).w;
    const end = max(range, float(0.01));
    return select(range.greaterThan(0), smoothstep(end.div(3), end, distance), float(1));
  };

  /** How a variant is stretched to a tree: across, up its trunk, up its crown; and its wood's thickness. */
  const fitOf = (T: TreeRows) => {
    const across = T.r1.z.div(T.vrow0.z);
    const { trunkUp, crownUp, y } = heightFit(T.r1, T.vrow0);
    const wood = T.r1.w.div(T.vrow0.w);
    const point = (p: Vec3): Vec3 => vec3(p.x.mul(T.r3.z).mul(across), y(p.y), p.z.mul(across));
    const normal = (n: Vec3): Vec3 => normalize(vec3(n.x.mul(T.r3.z).div(across), n.y.div(crownUp), n.z.div(across)));
    const radial = (n: Vec3): Vec3 => vec3(n.x.mul(T.r3.z), n.y, n.z);
    return { across, trunkUp, crownUp, wood, point, normal, radial, size: across.add(crownUp).mul(0.5) };
  };

  const crownSunDirection = (T: TreeRows, fit: ReturnType<typeof fitOf>, s: Vec3) =>
    normalize(vec3(s.x.sub(T.r3.x.mul(LEAN_CROWN_SLOPE).mul(s.y)).mul(T.r3.z).div(fit.across), s.y.div(fit.crownUp), s.z.sub(T.r3.y.mul(LEAN_CROWN_SLOPE).mul(s.y)).div(fit.across)));

  // The backing spray and its 3D shoot use a common world-space fade at the attachment,
  // independent of tree size, camera FOV and distance from the foot.
  const shootWeight = (distance: Float) => float(1).sub(smoothstep(float(SHOOT_FULL_M), float(SHOOT_END_M), distance));

  /** How light a tree's bark is beside its species': a tenth either way, by its own number (its tint and palette are its leaves'). */
  const barkTone = (T: TreeRows): Float => float(0.9).add(T.r2.w.mul(0.2));

  /** C1 gravitropic J-curve vertical weighting using only `T.r1.y` (`crownBase`) and `T.r3.xy` (zero extra buffer bindings). */
  const leanBendNode = (T: TreeRows, y: Float): Float => leanBendOf(y, T.r1.y, T.r1.x, T.r5.z);
  const leanCrownNode = (T: TreeRows, y: Float): Float => {
    const b = max(T.r1.y, float(0.05));
    const reg = b.mul((1 - LEAN_CROWN_SLOPE) * 0.5).add(y.mul(LEAN_CROWN_SLOPE));
    const yHold = max(float(RAILE_BH), T.r1.y);
    const bSub = max(T.r1.x.sub(yHold).mul(0.5), float(0.25));
    const stump = max(y.sub(yHold), float(0)).sub(bSub.mul(0.5)).mul(LEAN_CROWN_SLOPE);
    return select(T.r5.z.greaterThan(0.5).and(T.r5.z.lessThan(1.5)), stump, reg);
  };

  /** Into the world: leant with basal J-curve sweep, turned and stood at the tree's foot. */
  const toWorld = (T: TreeRows, q: Vec3): Vec3 => {
    const ly = leanBendNode(T, q.y);
    const lx = q.x.add(T.r3.x.mul(ly));
    const lz = q.z.add(T.r3.y.mul(ly));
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

  const evalPromotedPoseFn = Fn(
    ([pSlot, vIdxF, pVar, aBone]: [UInt, Float, Vec3, Vec2]) => {
      const outDisp = vec3(0, 0, 0).toVar();
      const outOmega = vec3(0, 0, 0).toVar();
      If(aBone.x.greaterThanEqual(-0.5), () => {
        const vIdx = uint(vIdxF);
        const dirRow = variantsR.element(uRigsAt.add(vIdx));
        const rigOff = uint(dirRow.x);
        const boneCount = uint(clamp(floor(dirRow.y), float(0), float(engineMaxBones)));
        If(boneCount.greaterThan(uint(0)), () => {
          const bIdx = uint(clamp(floor(aBone.x.add(0.5)), float(0), max(dirRow.y.sub(1.0), float(0))));
          const bT = clamp(aBone.y, float(0), float(1));
          const rOff = rigOff.add(bIdx.mul(uint(BONE_RIG_VEC4_STRIDE)));
          const br0 = variantsR.element(rOff);
          const br1 = variantsR.element(rOff.add(uint(1)));
          const hasP = br0.w.greaterThanEqual(-0.5);
          const pIdx = uint(max(br0.w, float(0)));

          const sBase = uBonesAt.add(pSlot.mul(uint(TREE_PROM_SLOT_STRIDE))).add(uint(1));
          const bOff = sBase.add(bIdx.mul(uint(3)));
          const b0 = treeFrameR.element(bOff);
          const b2 = treeFrameR.element(bOff.add(uint(2)));
          const p0 = select(hasP, treeFrameR.element(sBase.add(pIdx.mul(uint(3)))), vec4(0, 0, 0, 0));
          const p2 = select(hasP, treeFrameR.element(sBase.add(pIdx.mul(uint(3))).add(uint(2))), vec4(0, 0, 0, 0));

          const spineOrig = mix(br0.xyz, br1.xyz, bT);
          const spineDisp = mix(p0.xyz, b0.xyz, bT);
          const omegaHere = mix(vec3(p0.w, p2.x, p2.y), vec3(b0.w, b2.x, b2.y), bT);
          outDisp.assign(spineDisp.add(rotateVec3DispGpu(pVar.sub(spineOrig), omegaHere)));
          outOmega.assign(omegaHere);
        });
      });
      return mat3(outDisp, outOmega, vec3(0, 0, 0));
    },
  );

  const evalAmbientWindFn = Fn(
    ([tidF, vIdxF, yawC, yawS, mirrorF, pVar]: [Float, Float, Float, Float, Float, Vec3]) => {
      const outDisp = vec3(0, 0, 0).toVar();
      const outOmega = vec3(0, 0, 0).toVar();
      If(uWindCfg.x.greaterThan(0.5), () => {
        const tid = uint(tidF);
        const f2 = treeFrameR.element(tid.mul(uint(TREE_FRAME_ROWS)).add(uint(2)));
        const vIdx = uint(vIdxF);
        const vr0 = variantsR.element(vIdx.mul(3));
        const pF = max(f2.x, float(0));
        const p0 = uint(floor(pF)).mod(uint(TREE_BONE_PHASE_BINS));
        const p1 = p0.add(uint(1)).mod(uint(TREE_BONE_PHASE_BINS));
        const ap = fract(pF);

        const baseAmb = vIdx.mul(uint(TREE_BONE_PHASE_BINS));
        const off0 = uAmbAt.add(baseAmb.add(p0).mul(uint(TREE_AMB_SLOT_STRIDE)));
        const off1 = uAmbAt.add(baseAmb.add(p1).mul(uint(TREE_AMB_SLOT_STRIDE)));
        const a0 = treeFrameR.element(off0);
        const a1 = treeFrameR.element(off1);
        const l0 = treeFrameR.element(off0.add(uint(1)));
        const l1 = treeFrameR.element(off1.add(uint(1)));

        const shelterMul = f2.y;
        const thT = mix(a0.x, a1.x, ap).mul(shelterMul);
        const thC = mix(a0.y, a1.y, ap).mul(shelterMul);
        const thL = mix(l0.x, l1.x, ap).mul(shelterMul);

        const wDirW = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0)));
        const wlx = wDirW.x.mul(yawC).sub(wDirW.y.mul(yawS)).mul(mirrorF);
        const wlz = wDirW.y.mul(yawC).add(wDirW.x.mul(yawS));

        const hFrac = clamp(pVar.y.div(max(vr0.x, float(0.5))), float(0), float(1));
        const cantileverW = hFrac.mul(float(0.42).add(hFrac.mul(0.58)));
        const bTrunk = vec2(wlx, wlz).mul(thT).add(vec2(wlz.negate(), wlx).mul(thC)).mul(cantileverW);
        const dispTrunk = rotateTreeArmDispGpu(vec3(pVar.x, max(pVar.y, float(0)), pVar.z), bTrunk);

        const attachY = mix(vr0.y, vr0.x, float(0.52));
        const rFrac = clamp(length(vec2(pVar.x, pVar.z)).div(max(vr0.z, float(0.5))), float(0), float(1));
        const crownW = smoothstep(vr0.y.mul(0.75), vr0.x, pVar.y).mul(rFrac);
        const bLimb = vec2(wlx, wlz).mul(thL.mul(crownW));
        const limbArm = vec3(pVar.x, pVar.y.sub(attachY).mul(0.45), pVar.z);
        const dispLimb = rotateTreeArmDispGpu(limbArm, bLimb);

        const bTotal = bTrunk.add(bLimb);
        outDisp.assign(dispTrunk.add(dispLimb));
        outOmega.assign(vec3(bTotal.y, float(0), bTotal.x.negate()));
      });
      return mat3(outDisp, outOmega, vec3(0, 0, 0));
    },
  );

  const evalNearBoneWindFn = Fn(
    ([tidF, vIdxF, yawC, yawS, mirrorF, pVar, aBone]: [Float, Float, Float, Float, Float, Vec3, Vec2]) => {
      const outDisp = vec3(0, 0, 0).toVar();
      const outOmega = vec3(0, 0, 0).toVar();
      If(uWindCfg.x.greaterThan(0.5), () => {
        const tid = uint(tidF);
        const f0 = treeFrameR.element(tid.mul(uint(TREE_FRAME_ROWS)));
        const f2 = treeFrameR.element(tid.mul(uint(TREE_FRAME_ROWS)).add(uint(2)));
        const hasPromSlot = uWindCfg.x.greaterThan(1.5).and(f2.z.greaterThan(0.5));
        const pSlot = uint(clamp(floor(f2.z.sub(1.0)), float(0), float(TREE_BONE_PROMOTED - 1)));
        const pHdr = treeFrameR.element(uBonesAt.add(pSlot.mul(uint(TREE_PROM_SLOT_STRIDE))));
        const pMetaX = (uPromotedSlots.element(pSlot) as unknown as Vec4).x;
        const isOwner = hasPromSlot
          .and(abs(pHdr.w.sub(tidF.add(1.0))).lessThan(0.5))
          .and(abs(pMetaX.sub(tidF.add(1.0))).lessThan(0.5));
        const distFade = cap <= TREE_BONE_PROMOTED ? float(1) : smoothstep(float(68.0), float(50.0), f0.w);
        const promW = select(isOwner, distFade.mul(clamp(f2.w, float(0), float(1))), float(0));
        If(promW.greaterThan(0.999), () => {
          const resP = evalPromotedPoseFn(pSlot, vIdxF, pVar, aBone) as unknown as { element: (col: number) => Vec3 };
          outDisp.assign(resP.element(0));
          outOmega.assign(resP.element(1));
        }).Else(() => {
          const resA = evalAmbientWindFn(tidF, vIdxF, yawC, yawS, mirrorF, pVar) as unknown as { element: (col: number) => Vec3 };
          If(promW.lessThan(0.001), () => {
            outDisp.assign(resA.element(0));
            outOmega.assign(resA.element(1));
          }).Else(() => {
            const resP = evalPromotedPoseFn(pSlot, vIdxF, pVar, aBone) as unknown as { element: (col: number) => Vec3 };
            outDisp.assign(mix(vec3(resA.element(0)), vec3(resP.element(0)), promW));
            outOmega.assign(mix(vec3(resA.element(1)), vec3(resP.element(1)), promW));
          });
        });
      });
      return mat3(outDisp, outOmega, vec3(0, 0, 0));
    },
  );

  /**
   * Evaluate variant-space hierarchical bone displacement and cumulative 3D rotation vector `omegaHere`
   * for vertex `pVar` bound to `aBone = [boneIdx, boneT]`.
   * Tier `>= 1` uses the cheap phase-interpolated ambient spring (`evalAmbientWindFn`);
   * Tier `0` promotes trees within `42 m` (when `windMode === "skeleton"`) with a smooth `34..42 m` blend.
   */
  const boneWindVariant = (T: TreeRows, pVar: Vec3, aBone: Vec2): { dispVar: Vec3; omegaHere: Vec3; early: THREE.Node } => {
    const call = (
      T.tier >= 1
        ? evalAmbientWindFn(float(T.id), T.r3.w, T.yawC, T.yawS, T.r3.z, pVar)
        : evalNearBoneWindFn(float(T.id), T.r3.w, T.yawC, T.yawS, T.r3.z, pVar, aBone)
    ) as unknown as THREE.Node<"mat3">;
    const res = call.toConst() as unknown as { element: (col: number) => Vec3 };
    return {
      dispVar: vec3(res.element(0)),
      omegaHere: vec3(res.element(1)),
      early: res as unknown as THREE.Node,
    };
  };

  /**
   * Evaluate a tree's packed `TreeFoot` record directly from `treesR` in world-relative space:
   * horizontal planar slices (`cx(h), cz(h)`) and radial envelope `r(h, theta)` matching CPU/Rust `foot.ts`.
   * Uses two sequential (non-nested) loops with distinct iterator names to obey WGSL scoping rules.
   */
  const evalTreeFootFn = Fn(
    ([footOff, wantStem, rwX, rwZ, hRaw]: [UInt, UInt, Float, Float, Float]) => {
      const outPosRad = vec3(0, 0, 0).toVar();
      const outNorm = vec3(0, 1, 0).toVar();
      const outMeta = vec3(0, 0, 0).toVar();

      If(footOff.greaterThan(uint(0)).and(hRaw.lessThan(float(2.65))), () => {
        const uH = normalize(vec2(rwX, rwZ).add(vec2(1e-6, 0)));
        const theta = atan(uH.y, uH.x);
        const fHdr = treesR.element(footOff);
        const stemCount = uint(max(fHdr.y, float(1)));
        const sIdx = select(wantStem.lessThan(stemCount), wantStem, stemCount.sub(uint(1)));
        const cur = footOff.add(uint(1)).toVar();
        (
          Loop as unknown as (
            p: { start: THREE.Node<"uint">; end: THREE.Node<"uint">; type: "uint"; condition: string; name: string },
            f: (inputs: Record<string, THREE.Node<"uint">>) => void,
          ) => void
        )({ start: uint(0), end: sIdx, type: "uint", condition: "<", name: "ks" }, () => {
          const rc = uint(clamp(floor(treesR.element(cur.add(uint(2))).w.div(4.0).add(1e-5)), float(0), float(12)));
          cur.addAssign(uint(3).add(rc));
        });

        const s0 = treesR.element(cur);
        const s1 = treesR.element(cur.add(uint(1)));
        const s2 = treesR.element(cur.add(uint(2)));
        const rCount = uint(clamp(floor(s2.w.div(4.0).add(1e-5)), float(0), float(12)));
        const hollow = max(s2.w.sub(float(rCount).mul(4.0)), float(0));
        const sTop = s1.w;

        const hd = clamp(hRaw, float(0), sTop);
        const hAbove = max(hRaw.sub(sTop), float(0));
        const dxTop = s0.z.add(s1.x.mul(2.0).mul(sTop));
        const dzTop = s0.w.add(s1.y.mul(2.0).mul(sTop));
        const cx = s0.x.add(s0.z.mul(hd)).add(s1.x.mul(hd).mul(hd)).add(dxTop.mul(hAbove));
        const cz = s0.y.add(s0.w.mul(hd)).add(s1.y.mul(hd).mul(hd)).add(dzTop.mul(hAbove));
        const inSpine = hRaw.greaterThan(0);
        const dxDh = select(inSpine, select(hRaw.lessThanEqual(sTop), s0.z.add(s1.x.mul(2.0).mul(hd)), dxTop), float(0));
        const dzDh = select(inSpine, select(hRaw.lessThanEqual(sTop), s0.w.add(s1.y.mul(2.0).mul(hd)), dzTop), float(0));

        const hc = clamp(hRaw, float(0), sTop);
        const hf = max(s2.z, float(0.05));
        const eFlare = exp(hc.negate().div(hf));
        const taperRaw = float(1).sub(s2.x.mul(hc));
        const taperK = max(taperRaw, float(0.2));
        const dtaperDh = select(taperRaw.greaterThan(0.2), s2.x.negate(), float(0));
        const fTerm = float(1).add(s2.y.mul(eFlare));
        const dfDh = s2.y.negate().mul(eFlare).div(hf);
        const rAxis = s1.z.mul(taperK).mul(fTerm);
        const drAxisDh = s1.z.mul(dtaperDh.mul(fTerm).add(taperK.mul(dfDh)));

        const hHol = hf.mul(1.25);
        const uHol = max(float(0), float(1).sub(hc.div(hHol)));
        const hol = hollow.mul(uHol).mul(uHol);
        const dholDh = select(hc.lessThan(hHol), hollow.mul(-2.0).mul(uHol).div(hHol), float(0));

        const rSum = float(0).toVar();
        const drDhSum = float(0).toVar();
        const drDthSum = float(0).toVar();
        const ridgeBase = cur.add(uint(3));
        (
          Loop as unknown as (
            p: { start: THREE.Node<"uint">; end: THREE.Node<"uint">; type: "uint"; condition: string; name: string },
            f: (inputs: Record<string, THREE.Node<"uint">>) => void,
          ) => void
        )({ start: uint(0), end: rCount, type: "uint", condition: "<", name: "kr" }, ({ kr }) => {
          const rd = treesR.element(ridgeBase.add(kr));
          const active = hc.lessThan(rd.w).and(rd.w.greaterThan(1e-4)).and(rd.y.greaterThan(0));
          If(active, () => {
            const sig = max(rd.z, float(0.08));
            const rawD = theta.sub(rd.x);
            const dth = rawD.sub(floor(rawD.div(Math.PI * 2).add(0.5)).mul(Math.PI * 2));
            If(abs(dth).lessThan(sig.mul(3.8)), () => {
              const u = float(1).sub(hc.div(rd.w));
              const v = u.mul(u);
              const dvDh = u.mul(-2.0).div(rd.w);
              const z = dth.div(sig);
              const g = exp(z.mul(z).mul(-0.5));
              rSum.addAssign(rd.y.mul(v).mul(g));
              drDhSum.addAssign(rd.y.mul(dvDh).mul(g));
              drDthSum.addAssign(rd.y.mul(v).mul(g.negate()).mul(dth).div(sig.mul(sig)));
            });
          });
        });

        const rRaw = rAxis.sub(hol).add(rSum);
        const rFoot = max(rRaw, float(0.002));
        const derivHActive = hRaw.greaterThan(0).and(hRaw.lessThan(sTop)).and(rRaw.greaterThan(0.002));
        const derivThActive = hRaw.greaterThanEqual(0).and(hRaw.lessThanEqual(sTop)).and(rRaw.greaterThan(0.002));
        const drDh = select(derivHActive, drAxisDh.sub(dholDh).add(drDhSum), float(0));
        const drDth = select(derivThActive, drDthSum, float(0));

        const cs = cos(theta);
        const sn = sin(theta);
        const tTx = rFoot.negate().mul(sn).add(drDth.mul(cs));
        const tTz = rFoot.mul(cs).add(drDth.mul(sn));
        const tHx = dxDh.add(drDh.mul(cs));
        const tHz = dzDh.add(drDh.mul(sn));
        const nWorldFoot = normalize(vec3(tTz, tHz.mul(tTx).sub(tHx.mul(tTz)), tTx.negate()));

        outPosRad.assign(vec3(cx, cz, rFoot));
        outNorm.assign(nWorldFoot);
        outMeta.assign(vec3(sTop, rAxis, 0));
      });

      return mat3(outPosRad, outNorm, outMeta);
    },
  );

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
    const lyCrown = leanCrownNode(T, l.y);
    const lyHere = leanBendNode(T, l.y);
    const qx = l.x.sub(T.r3.x.mul(lyCrown)).mul(T.r3.z).div(fit.across);
    const qz = l.z.sub(T.r3.y.mul(lyCrown)).div(fit.across);
    const qxHere = l.x.sub(T.r3.x.mul(lyHere)).mul(T.r3.z).div(fit.across);
    const qzHere = l.z.sub(T.r3.y.mul(lyHere)).div(fit.across);
    const p = vec3(qx, inCrown, qz);
    const here = vec3(qxHere, pyHere, qzHere);
    const s = dirToTree(T, uSun);
    const d = crownSunDirection(T, fit, s);
    const [cx, cy, cz] = LIGHT_CELLS;
    const cell = span.div(vec3(cx, cy, cz));
    if (setup.instanced && activeTwigs) {
      // One canopy field for cards, shoots and supporting wood. Step out of the cell holding
      // the shoot itself. Convert visibility to optical depth for the normal seasonal density.
      const cbSpan = cambiumVolBoxR ? cambiumVolBoxR.element(vi.mul(uint(2)).add(uint(1))).xyz : span;
      const cbCell = cbSpan.div(vec3(16, 16, 16));
      const lit = sampleCambiumVol(vi, here.add(d.mul(cbCell)), cbSunWeightsNode(d));
      return { tau: log2(lit.volSun).mul(-Math.LN2), sky: lit.volSky };
    }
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
    const col = floor(T.r3.w.div(uLightPack.x).add(1e-3));
    const offset = vec3(col.mul(cx), 0, T.r3.w.sub(col.mul(uLightPack.x)).mul(cz));
    const dims = uLightPack.yzw;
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
   * A tree's crown as the ellipsoid it fills, from `at` (the world): what its leaves take of the light (`k`, a metre of
   * them), how far (m) through them it is along a direction (`leafy`), the sky they leave (`sky`), and which way the
   * crown as a whole faces here (`form`: its normal, the shape a painter lights first).
   */
  const hullAt = (T: TreeRows, at: Vec3) => {
    const retMul = mix(float(0.18), float(1), T.srow(9).z);
    const k = T.srow(3).x.mul(uStyle3.x).mul(retMul);
    const ry = max(T.r1.x.sub(T.r1.y).mul(0.5), float(0.05));
    const rx = max(T.r1.z, float(0.05));
    const centre = toWorld(T, vec3(0, T.r1.y.add(ry), 0));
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
    const sky = mix(float(0.4), float(1), exp(k.negate().mul(0.6).mul(leafy(vec3(0, 1, 0)))));
    return { retMul, k, leafy, sky, form: normalize(p.div(scale)) };
  };

  /**
   * The light on a piece of the tree at `at` (the world) facing `n` (its crown's form, left out): the sun, as
   * much of it as gets through the crown between (Monsi and Saeki: it falls off as exp(-k L) over the length L
   * of crown it crosses), and the sky, as much as the crown above lets through; and both as much as its stand
   * leaves it (`standOn`). The crown is its own leaves and wood (`volumeAt`) as far as the style's `structure`
   * says, and its ellipsoid for the rest; `seed` is the piece's own number, 0..1.
   */
  const crownAt = (T: TreeRows, at: Vec3, n?: Vec3, seed?: Float, steps?: number) => {
    const { retMul, k, leafy, sky: hullSky, form } = hullAt(T, at);
    const vol = volumeAt(T, at, seed ?? float(0.5), steps);
    // (Its own leaves taken as they are, as thick as the style's `density` says: `selfShade` was the ellipsoid's
    // amends for a crown with no gaps. The sky a piece sees past them: never less than what the leaves pass on
    // to one another.)
    const effLightStruct = activeCambiumTwigs && !setup.instanced ? float(0) : uLight.x;
    const sunIn = mix(exp(k.negate().mul(leafy(uSun))), exp(vol.tau.mul(retMul).mul(uLight.y).negate()), effLightStruct);
    const skyFloor = real ? 0.11 : 0.3;
    const skyPow = real ? uLight.y.mul(1.18) : uLight.y;
    const sky = mix(hullSky, mix(float(skyFloor), float(1), pow(vol.sky, skyPow)), effLightStruct);
    const cloud = world.sun3d ? world.sun3d(at) : world.sun ? world.sun(vec2(at.x, at.z)) : float(1);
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
   * side (as a painter lights a form: smoothstep(-wrap, 0.65, n . sun)).
   */
  const sunOn = (C: Crown, n: Vec3, wrap: Float): Float => smoothstep(wrap.negate(), uStyle3.y, dot(n, uSun)).mul(C.sunIn).mul(C.cloud);

  /** What colour the light under a crown has beside the open sky's: it has come off leaves and the ground. (`sky`: how much of the sky is seen, 0.36 to 1.) */
  const underCrown = (sky: Float): Vec3 => (activeCambiumTwigs ? mix(vec3(1.2, 1.03, 0.74), vec3(1), smoothstep(float(0.42), float(1), sky)) : vec3(1));

  /** Into the air between it and the eye. */
  const intoAir = (col: Vec3, at: Vec3): Vec3 => (world.air ? world.air(col, at) : col);
  // (The scene's fog only where the host gives no air of its own: its air is the whole of the haze, in the
  // colour already, and the fog over it would put the haze on twice, the far trees pale where the ground is not.)
  const sceneFog = !world.air;

  /** How much of a tree a tier draws, by its size in the picture: from and to, in the pattern's shares (cached by `cull`). */
  // (`t` the mesh's list (`uList`) for a material the mid and far tiers share: their lists are their tiers.)
  const sharesFor = (t: number | UInt, T: TreeRows): Vec2 => {
    const f1 = treeFrameR.element(T.id.mul(uint(TREE_FRAME_ROWS)).add(uint(1))).toConst();
    const stay = float(1).sub(f1.w);
    if (typeof t !== "number") {
      const mid = t.equal(uint(1));
      return vec2(select(mid, f1.x, f1.y), select(mid, f1.y, f1.z).mul(stay));
    }
    const from = t === 0 ? float(0) : t === 1 ? f1.x : t === 2 ? f1.y : f1.z;
    const to = t === 0 ? f1.x : t === 1 ? f1.y : t === 2 ? f1.z : float(1);
    return vec2(from, to.mul(stay));
  };

  /** How far the pattern below is moved on this frame (`TreesOptions.temporal`), 0 to 1. */
  const uPattern = uniform(0);
  let patterns = 0;
  /** A share of a pattern on the screen, 0..1, per pixel: an integer hash of where the pixel is. */
  const pixelShare = (): Float => {
    const x = uint(screenCoordinate.x);
    const y = uint(screenCoordinate.y);
    let h: UInt = bitXor(x.mul(uint(0x27d4eb2d)), y.mul(uint(0x165667b1)));
    h = bitXor(h, shiftRight(h, uint(15))).mul(uint(0x2c1b3c6d));
    h = bitXor(h, shiftRight(h, uint(12)));
    return fract(float(h.bitAnd(uint(0xffff))).div(65536).add(uPattern));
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
    const key = usedSpecies
      .map((sp) => {
        const d = detailFor(species[sp], looks[sp]);
        return `${species[sp].leafKind}:${d ? `${looks[sp].spray}_${looks[sp].leafWidth ?? 1}_${looks[sp].twigColor ?? ""}` : ""}`;
      })
      .join("|");
    let mips = drawnCardsCache.get(key);
    if (!mips) {
      const drawn = getLeafAtlasPixels();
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
        if (detailFor(species[sp], looks[sp])) drawCloseOrgans(px, row, C, undefined, looks[sp]);
      });
      mips = coverageMips(px, C, ALPHA_CUT, 0);
      drawnCardsCache.set(key, mips);
    }
    return atlasTexture(mips, cardAnisotropy);
  };
  if (cookedGeom?.placeholderMips && look === "stylized") {
    atlasMips.dabs ??= cookedGeom.placeholderMips;
  }
  const hasAnyCardOrSheet = dabSets.some((d) => indicesOf(d) > 0) || sheetSets.some((s) => indicesOf(s) > 0);
  const atlas = !hasAnyCardOrSheet
    ? atlasTexture([{ data: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1 }], 1)
    : cookedGeom?.placeholderMips
      ? atlasTexture(cookedGeom.placeholderMips, scanned ? cardAnisotropy : 1)
      : scanned
        ? drawnCards()
        : real
          ? markAtlas("leaves")
          : look === "painterly"
            ? markAtlas("painterly")
            : look === "sculpted"
              ? markAtlas("sculpted")
              : markAtlas("dabs", 128, makeDabPixels);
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
   * How much of a dot of plain wood is the upper of its two barks, `along` the band they meet in (0 to 1), at a `place` in its
   * tree, `step` from dot to dot: in the tongues the near wood has them in (`shadeScannedWood`). A birch's black foot runs up
   * one side of it higher than the other, and given the mean of both barks a tree came out half as light again as it was, or a
   * fourth darker.
   */
  const barkTongue = (place: Vec3, step: Vec2, along: Float): Float => {
    const round = atan(place.y, place.x), high = place.z;
    // (Narrower than a dot or two, its streaks are left to their mean: an edge between the two as wide as they reach, and no
    // wider, or white ran down into a birch's foot from above.)
    const px = length(step).div(max(length(place.xy), float(0.01))).toConst(), seen = float(1).sub(smoothstep(float(0.05), float(0.18), px));
    const streaks = sin(round.mul(17).add(sin(high.mul(2.4).add(round.mul(4))).mul(2.1))).mul(0.22).add(sin(round.mul(37).sub(high.mul(1.7))).mul(0.11)).mul(seen);
    const tongue = sin(high.mul(4.1).add(round.mul(5))).mul(0.18).add(sin(high.mul(11.3).sub(round.mul(9))).mul(0.13)).add(streaks).add(0.5);
    const edge = mix(float(0.33), px.mul(0.9).add(0.04), seen);
    return smoothstep(edge.negate(), edge, smoothstep(float(0), float(1), along).sub(tongue));
  };

  /**
   * A far trunk's stroke as its near wood comes to (`barkAfar`), at one of its corners: lit there, `up` a share of the
   * tree. Its corners are metres apart, and a birch's black foot ends between two of them: so each hands on the colour of
   * the foot and of the top, and how far it is from the one to the other (`foot.w`).
   */
  const barkStroke = (T: TreeRows, up: Float, at: Vec3, n: Vec3, C: Crown): { foot: Vec4; top: Vec3 } => {
    // (Its species' rows come with its corners (`tellStrokes`): a dozen a tree, where every row would be read again.)
    const told = attribute<"vec4">("aTrunkSky", "vec4"), S1 = T.srow(1), S4 = vec4(0, 0, told.y, told.z);
    const row = (k: number): Vec4 =>
      k === 4 ? S4 : k === 5 ? vec4(0, 0, 0, told.w) : k === 6 ? attribute<"vec4">("aTrunkFoot", "vec4") : vec4(0, attribute<"vec3">("aTrunkFar", "vec3"));
    const two = S4.z.lessThan(1);
    const from = select(two, S4.z, float(0.05)), to = select(two, S4.w, float(0.5));
    // (Darker at its foot, in its own shade, as all wood is.)
    const foot = mix(float(0.82), float(1), smoothstep(float(0), float(1.1), at.y.sub(T.r0.y)));
    const seen = mix(float(0.36), float(1), C.sky).mul(foot);
    const sunT = dirToTree(T, uSun);
    const sunBox = dot(attribute<"vec4">("aTrunkSun", "vec4"), cbSunWeightsNode(normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z))));
    const sky = uShadeTint.mul(underCrown(seen)).mul(seen).mul(told.x);
    const lit = clamp(C.cloud.mul(C.sunIn), float(0), float(1));
    const rest = mix(uShadeTint, uSunTint, float(0.42).mul(lit)).mul(mix(float(0.06), float(0.16), lit)).add(uSunTint.mul(sunOn(C, n, float(0.2))).mul(sunBox)).mul(foot);
    // (And the sheen all round a trunk, which is a third of what it has where it is brightest: `nearLight`.)
    const eye = normalize(cameraPosition.sub(at)), half = normalize(uSun.add(eye)), level = max(length(half.xz), float(1e-4));
    const sheen = pow(level, float(14)).mul(max(dot(half.xz.div(level), normalize(eye.xz.add(vec2(1e-4, 0)))), float(0))).mul(0.045 / 3).mul(uBarkOn).mul(sunBox).mul(C.sunIn).mul(C.cloud).mul(foot);
    const ofBark = (h: Float): Vec3 => {
      const own = mix(S1.xyz, vec3(0.42, 0.4, 0.35), S1.w.mul(smoothstep(float(0.05), float(0.5), h)).mul(0.7));
      const far = barkAfar(row, h, own);
      const lay = far.colour.mul(sky.mul(barkShade(far.height, float(1))).add(rest)).mul(float(1).sub(uWeather.x.mul(0.3)));
      return intoAir(lay.mul(barkTone(T)).add(uSunTint.mul(sheen)), at);
    };
    return { foot: vec4(ofBark(from), up.sub(from).div(max(to.sub(from), float(0.01)))), top: ofBark(to) };
  };

  /**
   * The dabs of a tier: its leaves, or (`stroke`) the far tier's one upright stroke for each trunk; `card`, the
   * realistic look's leaf cards; `sheet`, a conifer's boughs as sheets lying along them (geometry.ts
   * `sheetPieces`): each vertex where it is, the sheet's top and underside lit and drawn each as itself.
   */
  /**
   * `byList`: the painted look's dabs drawn by the mid and the far tier's meshes both, each its own list
   * (`uList`), with `t` 1: where the far tier's light differs (where it is lit from, and the sun through its
   * leaves laid once a dab, not pixel by pixel), the list says which, in a branch the whole draw takes alike.
   */
  const dabMaterial = (t: number, stroke: boolean, card = false, sheet = false, byList = false) => {
    /** Whether a mesh of the shared material is the far tier's. */
    const far = byList ? uList.equal(uint(2)) : null;
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
    const marks = sheet && sheetAtlas ? sheetAtlas : atlas;
    m.alphaToCoverage = !stroke;
    const organProfile = attribute<"vec4">("aDab", "vec4");
    const aNormal = attribute<"vec4">("aNormal", "vec4");
    const aOffset = attribute<"vec4">("aOffset", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const aBone = attribute<"vec2">("aBone", "vec2");
    const physical = closeFoliage && t === 0 && card ? aOffset.w.lessThan(-0.5) : null;
    const needleArc = physical ? aOffset.w.equal(NEEDLE_ARC) : null;
    // The same slot holds a spray card's half-width and an analytic needle's
    // curvature. A shoot carries its own world geometry, so its card size is zero.
    const aDab = needleArc ? vec4(select(needleArc, float(0), organProfile.x), organProfile.y,
      select(needleArc, float(0), organProfile.z), organProfile.w) : organProfile;
    // The two index ranges share the shader and GPU attributes. A physical vertex reads its own compact list.
    const T = treeOf(t, aLimb.w, physical ? select(physical, uint(CLOSE_LIST), byList ? uList : uint(t)) : (byList ? uList : t));
    /** Shared results `hoisted` reads first (the wind's). */
    const early: THREE.Node[] = [];
    /**
     * A value both sides of the mid/far branch read (`byList`), worked out once before it: met first inside one
     * side, three would write it out again inside the other.
     */
    const keep = <N extends THREE.Node>(n: N): N => {
      if (!far) return n;
      const c = (n as unknown as { toConst(): N }).toConst();
      early.push(c);
      return c;
    };
    const fit = fitOf(T);
    const own = aDab.w;
    let shares = sharesFor(byList ? uList : t, T);
    const sprayStart = own.mul(13.71).add(0.37).fract().mul(1 - SPRAY_REVEAL);
    let colour: Vec3 = vec3(0);
    let position: Vec3;
    /** A dab's middle in the world, the same at all its corners: what is chosen once for the dab (its picture) is chosen by it. */
    let middle: Vec3 | null = null;
    // (A lobed look's dabs are lit pixel by pixel, over their lobe: what the vertex hands on for it.)
    let lobeLight: { shade: Vec4; lit: Vec4; rim: Vec3; q: Vec3; eye: Vec3; form: Vec3; corner: Vec3; through: Vec4 } | null = null;
    // (The light through the leaves, for the pixel to finish, and a sheet's two sides' colours, where unlobed.)
    let thruV: { col: Vec4; n: Vec3; eye: Vec3 } | null = null;
    let sheetCols: { top: Vec3; under: Vec3 } | null = null;
    /** 1 on a pine's card (its needles' outline kept soft: `PINE_SOFT`), else 0. */
    let pineCard: Float | null = null;
    let strokeBark: ReturnType<typeof barkStroke> | null = null;
    /** Whether this is a pine's photographed cushion or canopy card (a near big card, a mid card or a far dab), whose warmth its texels keep. */
    let photoBig: Float | null = null;
    /** A flowering species' card (`ScanLook.flowers`): its flowers' colour over its leaves' (linear), and whether it has any; and the air's own light here. */
    let flowerV: Vec4 | null = null;
    let flowerAir: Vec4 | null = null;
    let sheetFace: Vec3 | null = null;
    let closeTissue: Vec4 | null = null;
    // (Which picture in the atlas a sculpted dab takes: a sprig, or one of three discs.)
    // (Only on the upper half of its lobe, as sprigs stand on the tops of clay masses: from below they would
    // show as scraps.)
    const sprig = look === "sculpted" && t === 0 && lobed ? step(float(1).sub(uStyle5.z), own).mul(step(attribute<"vec4">("aLobe", "vec4").y, positionGeometry.y)) : float(0);

    if (!stroke) {
      // Where the dab's centre is, driven by the multi-order hierarchical 3D bone wind cascade.
      let centre = fit.point(positionGeometry);
      const onLimb = select(aLimb.y.lessThan(-0.5), float(0), float(1));
      const bigEarly = scanned && card && t === 0 ? step(float(0.5), aOffset.w) : float(0);
      const cushionEarly = scanned ? T.srow(8).x.mul(card && t === 0 ? bigEarly : sheet ? float(0) : float(1)) : float(0);
      // (A sheet bends: each of its points moves as the wood there does, and its tip bobs as a bough's does.)
      const along = aDab.y.mul(0.5).add(0.5);
      const leafWind = smoothstep(float(0.15), float(5.2), uWind.z).mul(float(1).add(max(uWind.z.sub(5.2), float(0)).mul(0.05)));
      const bob = sheet ? vec3(0, sin(uTime.mul(3.1).add(own.mul(40))).mul(aDab.z.mul(fit.size).mul(0.05).mul(along.mul(along))).mul(leafWind), 0) : vec3(0);
      const aTanCard = card ? attribute<"vec4">("aTangent", "vec4") : null;
      const bindCard = aTanCard ? positionGeometry.sub(aTanCard.xyz.mul(aDab.z.mul(SPRAY_FOOT))) : positionGeometry;
      const bindVar = physical && aTanCard ? select(physical, aTanCard.xyz, bindCard) : bindCard;
      const bw = boneWindVariant(T, bindVar, aBone);
      early.push(bw.early);
      const rotLeaf = makeRotVec3Gpu(bw.omegaHere);
      const blown = aTanCard
        ? fit.point(bindVar.add(rotLeaf(aTanCard.xyz).mul(aDab.z.mul(SPRAY_FOOT))).add(bw.dispVar)).sub(centre).add(bob)
        : fit.point(positionGeometry.add(bw.dispVar)).sub(centre).add(bob);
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
            min(aDab.z.mul(fit.size), float(0.4))
              .mul(0.042)
              .mul(leafWind)
              .mul(float(1).sub(T.srow(2).w.mul(0.45)))
              .mul(float(1).sub(cushionEarly.mul(0.88)))
              .mul(max(onLimb, smoothstep(float(0.15), float(0.45), centre.y.div(max(T.r1.x, float(1)))))),
          )
        : vec3(0);
      const weepCardK = aTanCard ? smoothstep(float(-0.35), float(-0.75), rotLeaf(aTanCard.xyz).y).mul(float(1).sub(bigEarly)) : float(0);
      const wDirCard = normalize(vec3(uWind.x, float(0), uWind.y).add(vec3(1e-4, 0, 0)));
      const streamerWave = wDirCard.mul(
        sin(uTime.mul(4.4).sub(positionGeometry.y.mul(1.9)).add(T.r2.w.mul(12.0)))
          .mul(0.045)
          .mul(clamp(uWind.z.div(8.0), float(0), float(1.4)))
          .mul(weepCardK),
      );
      const at = keep(toWorld(T, centre.add(blown).add(tuftSway)).add(streamerWave));
      middle = at;
      const footAt = toWorld(T, fit.point(bindVar.add(bw.dispVar))).add(tuftSway.mul(0.35)).add(streamerWave);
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
              const ly = leanBendNode(T, q.y);
              const c = vec3(q.x.add(T.r3.x.mul(ly)), q.y, q.z.add(T.r3.y.mul(ly)));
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
      // Both directional shadow maps see the same sun, even when their cameras have different centres.
      const eyeDir = normalize(cameraPosition.sub(at));
      const toEye = keep(setup.shared && card ? select(uShadowPass.greaterThan(0.5), uSun, eyeDir) : eyeDir);
      // Blend on the distance to this bough. A walker may be beside one
      // branch even though the trunk and the opposite crown are a dozen metres away.
      const shootCard = setup.instanced && activeTwigs && card && t === 0;
      const fromShoot = physical || shootCard ? length(cameraPosition.sub(toWorld(T, fit.point(bindVar)))) : float(CLOSE_DISTANCE);
      const contact = physical ? float(1).sub(smoothstep(float(0.7), float(2), fromShoot)).mul(uDrawClose) : float(0);
      const closeView = shootCard ? shootWeight(fromShoot).mul(uDrawClose)
        : physical ? float(1).sub(shootFade(aLimb.w, fromShoot)).mul(uDrawClose)
        .mul(select(physical.or(fract(aOffset.w).greaterThan(0.12)), float(1), float(0))) : float(0);
      // (A far dab stands for a whole gathered group of clumps, its centre deep among them: lit as the group's
      // outside is, half its size out along its facing, as the near leaves it hands over to are.)
      // (A pine's cushion card is lit as its top is, where its picture's light is: lit at its middle, deep in its
      // clump, the light box's shade darkened a picture already dark beneath.)
      const cushionCardEarly = scanned && card ? cushionEarly : float(0);
      if (scanned && !sheet && !stroke) photoBig = T.srow(8).y.mul(t === 0 ? bigEarly : float(1));
      const litFar = () => at.add(dirToWorld(T, fit.normal(aNormal.xyz)).mul(aDab.z.mul(fit.size).mul(0.5)));
      const litNear = () => at.add(vec3(0, aDab.z.mul(fit.size).mul(CUSHION_LIGHT_UP), 0).mul(cushionCardEarly));
      const litAt = far ? select(far, litFar(), litNear()) : t === 2 ? litFar() : litNear();
      // (The photographs' near cards are many and small: four steps each, as a shoot's light hardly differs from
      // its neighbour's.)
      const C = crownAt(T, litAt, undefined, sheet ? own.add(aDab.x.mul(0.37)).add(aDab.y.mul(0.61)) : own, scanned && card && t === 0 ? 4 : undefined);
      // (A card: its own face, turned towards the eye as far as `faceEye` says, and lit from the side the eye
      // sees, as a leaf is: the other side's light is what comes through it.)
      const face0 = dirToWorld(T, fit.normal(rotLeaf(aOffset.xyz)));
      // (A near tree's big cards, the clump's mass under its small sprays (`aOffset.w`), are turned further to the
      // eye: a picture a clump wide seen near edge on is smeared along it, its mip chosen by the way it is
      // squeezed most, a streak through the crown from under it.)
      const big = scanned && card && t === 0 ? step(float(0.5), aOffset.w) : float(0);
      // (A mid tree's cards are big cards too, and are turned as far.)
      const turned = scanned && card && t === 1 ? float(1) : big;
      const sprayEyeBase = card && t === 0 ? uStyle3.w.mul(0.22) : uStyle3.w;
      let face = normalize(mix(face0, toEye, mix(sprayEyeBase, max(uStyle3.w, float(BIG_CARD_FACE_EYE)), turned)));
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
      if (physical) face = normalize(mix(face, face0, select(physical, float(1), closeView.mul(0.95))));
      else if (shootCard) face = normalize(mix(face, face0, closeView.mul(0.95)));
      const seen = face.mul(select(dot(face, toEye).lessThan(0), float(-1), float(1)));
      // (A sheet's own facing, its top's side, as fitted; and its clump's, which its light is laid over.)
      const sheetN = face0;
      const clumpN = dirToWorld(T, fit.normal(rotLeaf(aNormal.xyz)));
      const nClump = card ? normalize(mix(seen, clumpN, uStyle.z)) : sheet ? clumpN : dirToWorld(T, fit.normal(normalize(aNormal.xyz.add(aOffset.xyz.mul(0.6)))));
      const nLit = keep(physical || shootCard ? normalize(mix(nClump, seen, closeView.mul(0.60))) : card ? nClump : normalize(mix(C.form, nClump, uStyle.z)));
      const jit = own.sub(0.5).mul(uStyle.w);
      const leaf = T.srow(0);
      const tone = float(1).add(jit.mul(leaf.w).mul(0.6));
      let albedo = leaf.xyz.mul(T.r2.xyz).mul(tone).mul(vec3(float(1).add(jit.mul(0.06)), 1, float(1).sub(jit.mul(0.1))));
      if (physical) {
        const underside = physical.and(dot(face0, toEye).lessThan(0)).and(aOffset.w.equal(BLADE));
        albedo = select(underside, albedo.mul(vec3(1.18, 1.12, 1.02)), albedo);
        const bladeEth = clamp(attribute<"vec4">("aTangent", "vec4").w, float(0), float(1));
        const bladeAged = mix(albedo, albedo.mul(vec3(1.42, 1.04, 0.42)), smoothstep(float(0.42), float(0.92), bladeEth).mul(0.75));
        albedo = select(aOffset.w.equal(BLADE), bladeAged, albedo);
        // A needle's waxy outer face catches light toward its tip. Young distal
        // fascicles are paler; the older, shaded needles retain a deeper green.
        const fresh = attribute<"vec4">("aTangent", "vec4").w, tip = aDab.y;
        const needleTint = mix(vec3(0.73, 0.84, 0.85), vec3(2.35, 1.67, 0.75), fresh)
          .mul(float(0.69).add(tip.mul(0.76)));
        albedo = select(aOffset.w.lessThanEqual(NEEDLE).and(aOffset.w.greaterThan(float(-4.5))), albedo.mul(needleTint), albedo);
        const coneTint = mix(vec3(0.32, 0.20, 0.10), vec3(0.46, 0.34, 0.16), clamp(aDab.y, float(0), float(1)));
        albedo = select(aOffset.w.equal(CONE_ORGAN), coneTint, albedo);
        const twig = mix(T.srow(1).xyz, vec3(0.18, 0.11, 0.055), float(0.54));
        const twigPigment = T.srow(10);
        const twigTint = select(twigPigment.w.greaterThan(0), twigPigment.xyz, mix(twig, vec3(0.27, 0.145, 0.070), fresh.mul(0.69)));
        const budTint = mix(vec3(0.19, 0.063, 0.022), vec3(0.54, 0.29, 0.10), clamp(aDab.x.sub(1), 0, 1));
        albedo = select(aOffset.w.equal(SHOOT_WOOD), select(aDab.x.greaterThan(1), budTint, twigTint), albedo);
      }
      const foliageSnow = clamp(smoothstep(float(0.22), float(0.78), nLit.y).mul(uWeather.y).mul(0.82), 0, 0.88);
      albedo = mix(albedo, vec3(0.86, 0.9, 0.96), foliageSnow);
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
        const tissueShade = physical ? select(physical, float(0.4), float(1)) : float(1);
        albedo = albedo.mul(mix(vec3(1), cushion, pineCard.mul(mix(float(1), shadeShare, cushionBig)).mul(tissueShade)));
        // (Seen from beneath, a cushion is its underside: as dark as its picture's foot all over.)
        albedo = albedo.mul(mix(float(1), float(CUSHION_BELOW), cushionBelow));
      }
      // Deep interior sub-clump and branch-crossing AO pockets while keeping outer spray shells vibrant (`12-80 m`).
      const pocketDepth = clamp(aNormal.w, float(0), float(1));
      const pocketSkyAo = mix(float(1.12), float(0.20), pow(pocketDepth, float(1.12)).mul(mix(float(1), float(0.72), uLight.x)));
      const pocketSunAo = mix(float(1.14), float(0.32), smoothstep(float(0.18), float(0.88), pocketDepth)).mul(mix(float(0.68), float(1.06), smoothstep(float(-0.45), float(0.45), nLit.y)));
      const sky = C.sky.mul(pocketSkyAo);
      // Leaf cuticle glossiness modulated by species leaf kind (`broad/lobed/scale` waxy, `pine/needle` softer) & wetness.
      const leafKind = T.srow(3).z;
      const isConiferKind = select(
        leafKind.equal(float(LEAF_KIND_ROWS.indexOf("pine"))).or(leafKind.equal(float(LEAF_KIND_ROWS.indexOf("needle")))),
        float(1),
        float(0),
      );
      const isNarrowKind = select(
        leafKind.equal(float(LEAF_KIND_ROWS.indexOf("narrow"))).or(leafKind.equal(float(LEAF_KIND_ROWS.indexOf("small")))),
        float(1),
        float(0),
      );
      const leafGloss = mix(mix(float(0.028), float(0.02), isNarrowKind), float(0.012), isConiferKind)
        .add(uWeather.x.mul(0.08))
        .mul(float(1).sub(foliageSnow.mul(0.85)));
      // (The sun through the leaves, to an eye looking towards it: its colour, and how thin the crown is here.
      // The rest is the leaf's, worked out pixel by pixel: `throughView`.)
      const thin = keep(crownThin(C, aNormal.w, own));
      const throughCol = (a: Vec3): Vec3 => a.mul(T.srow(2).xyz).mul(uSunTint).mul(uStyle2.y.mul(0.9).mul(C.cloud));
      if (physical) {
        const under = smoothstep(float(0.05), float(0.70), dot(face0, toEye).negate());
        const facingSky = clamp(face0.y.mul(0.5).add(0.5), 0, 1);
        // Hemispherical sky and sunlight entering the upper surface reach the
        // underside through the blade's varying thickness.
        const skyIn = sqrt(C.sky).mul(facingSky);
        const sunIn = max(float(0), dot(face0, uSun)).mul(C.cloud).mul(C.sunIn);
        const energy = uShadeTint.mul(skyIn.mul(1.65)).add(uSunTint.mul(sunIn.mul(0.74)));
        const broad = float(1).sub(pineCard ?? float(0));
        const amount = contact.mul(under).mul(broad).mul(select(aOffset.w.equal(BLADE), float(1), float(0))).mul(uStyle2.y);
        closeTissue = vec4(albedo.mul(energy).mul(vec3(1.05, 0.96, 0.49)).mul(amount), amount);
      }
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
        const lit = hueOf(vec3(0.6, 0.85, 0.12), uStyle4.z.mul(0.7)).mul(uSunTint).mul(uStyle5.w).mul(pocketSunAo).add(farThrough);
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
        lobeLight = { shade: vec4(shadeAir, C.sunIn.mul(C.cloud).mul(pocketSunAo)), lit: vec4(litAir, jit.mul(0.35)), rim: rimAir, q: vec3(0), eye: toEye, form: nLit, corner: vec3(0), through: vec4(thruAir, thin) };
      } else {
        const litBy = (n: Vec3): Vec3 => {
          const raw = clamp(sunOn(C, n, uStyle2.z).add(jit.mul(0.35)), 0, 1);
          const bands = max(uStyle.y, float(1));
          const lit = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x).mul(pocketSunAo);
          let c = albedo.mul(mix(uShadeTint.mul(sky), uSunTint, lit));
          if (real && (card || sheet)) {
            const deepBounce = albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(float(1).sub(clamp(sky, 0, 1)).mul(C.sunIn.mul(0.032).add(sky.mul(0.018))));
            c = c.add(deepBounce);
          }
          if (card || sheet) {
            // (A leaf seen from the side away from the sun is lit through: a thin leaf passes on about as much
            // light as it sends back, greener and warmer (throughTint), by how squarely the sun is behind it.)
            const behind = max(dot(n, uSun).negate(), float(0)).mul(C.sunIn).mul(C.cloud).mul(mix(float(1), thin.div(max(sqrt(C.sunIn), float(0.05))), uThrough.z));
            const edgeRim = pow(max(dot(toEye.negate(), uSun), float(0)), float(2.8))
              .mul(float(1).sub(abs(dot(n, toEye)).mul(0.55)))
              .mul(float(1).sub(pocketDepth.mul(0.65)))
              .mul(C.sunIn)
              .mul(C.cloud)
              .mul(0.42);
            c = c.add(albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(behind.mul(0.75).add(edgeRim).mul(uStyle2.y)));
          }
          if (physical) {
            // Diffuse skylight transmitted through the upward-facing blade is
            // visible below it even with the sun outside the view direction.
            const skyOver = max(float(0), face0.y).mul(C.sky);
            const underside = smoothstep(float(0.1), float(0.7), dot(face0, toEye).negate());
            const scattered = skyOver.mul(underside).mul(closeView).mul(uStyle2.y);
            // A cylindrical needle receives diffuse sky all around its axis.
            // Let light entering the far side show through the thinner tips.
            // Waxy needle surfaces catch fine, warm highlights on the sunward
            // side. Keep the change local to exposed needles and their free ends.
            const needleGlint = pow(max(dot(n, normalize(uSun.add(toEye))), float(0)), float(7))
              .mul(C.cloud).mul(sqrt(C.sunIn)).mul(aDab.y.mul(0.72).add(0.28));
            c = c.add(uSunTint.mul(vec3(0.13, 0.135, 0.065)).mul(needleGlint)
              .mul(select(aOffset.w.lessThanEqual(NEEDLE), closeView, float(0))));
            const twigLight = sqrt(C.sky).mul(0.70).add(max(dot(n, uSun), float(0)).mul(C.cloud).mul(sqrt(C.sunIn)).mul(0.40));
            c = c.add(albedo.mul(uShadeTint).mul(twigLight)
              .mul(select(aOffset.w.equal(SHOOT_WOOD), closeView.mul(attribute<"vec4">("aTangent", "vec4").w), float(0))));
            const needleLight = sqrt(C.sky).mul(0.52).add(sqrt(C.sunIn).mul(C.cloud).mul(0.42));
            c = c.add(albedo.mul(uShadeTint).mul(needleLight).mul(aDab.y.mul(0.70).add(0.45))
              .mul(select(aOffset.w.lessThanEqual(NEEDLE), closeView, float(0))).mul(uStyle2.y));
            c = c.add(albedo.mul(vec3(0.54, 0.61, 0.32)).mul(scattered)
              .mul(select(aOffset.w.equal(SHOOT_WOOD), float(0), float(1))));
          }
          // Subtle chlorophyll-tinted cuticle sheen without chalky grey-white specular bleaching on flat cards.
          const halfV = normalize(uSun.add(toEye));
          const ndh = max(dot(n, halfV), float(0));
          const sunGlint = pow(ndh, mix(float(10), float(28), uWeather.x)).mul(0.6);
          const specTint = mix(uSunTint, uSunTint.mul(min(albedo.mul(4.5), vec3(1.15, 1.2, 0.95))), float(0.68));
          const skySheen = pow(float(1).sub(max(dot(n, toEye), float(0))), float(3.2))
            .mul(smoothstep(float(0.12), float(0.88), n.y))
            .mul(sky)
            .mul(leafGloss.mul(float(0.18).add(uWeather.x.mul(0.45))));
          c = c
            .mul(float(1).sub(uWeather.x.mul(0.16)))
            .add(specTint.mul(sunGlint.mul(leafGloss).mul(C.sunIn).mul(C.cloud).mul(pocketSunAo)))
            .add(uShadeTint.mul(skySheen));
          return intoAir(c, at);
        };
        if (sheet) {
          // (Its top and its underside each lit as itself, as far as `round` turns it from its clump's facing; the
          // underside a shade darker, its needles' backs. Which shows is the pixel's to say.)
          const own = real ? float(0.68).add(uStyle.z.mul(0.22)) : float(0.25).add(uStyle.z.mul(0.5));
          sheetCols = { top: litBy(normalize(mix(nClump, sheetN, own))), under: litBy(normalize(mix(nClump, sheetN.negate(), own))).mul(real ? 0.54 : 0.82) };
        }
        colour = keep(litBy(nLit));
        const albedoNow = keep(albedo);
        const farThrough = () => intoAir(throughCol(albedoNow), at).sub(intoAir(vec3(0), at)).mul(thin).mul(throughView(nLit, toEye, float(0.5)));
        if (t === 2) colour = colour.add(farThrough());
        else {
          // (The view term once a corner, as the leaf faces (a sheet's side towards the eye): across a card it
          // hardly changes. The leaf's own thickness is the pixel's.)
          const nSeen = sheet ? sheetN.mul(select(dot(sheetN, toEye).lessThan(0), float(-1), float(1))) : nLit;
          const midThrough = () => vec4(intoAir(throughCol(albedoNow), at).sub(intoAir(vec3(0), at)).mul(thin), throughBent(nSeen, toEye));
          // (Shared by the mid and far tiers: the far one's laid here, the mid one's handed on, none for the far.)
          if (far) colour = select(far, colour.add(farThrough()), colour);
          thruV = { col: far ? select(far, vec4(0), midThrough()) : midThrough(), n: nLit, eye: toEye };
        }
      }

      // The corner: turned to face the eye, and spun to an angle of its own (with a flutter in the wind).
      const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
      const upCam = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
      const flutter = sin(uTime.mul(5.3).add(own.mul(40))).mul(0.08).mul(leafWind);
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
      const fromCard = length(cameraPosition.sub(at));
      let bigNear = mix(float(1), smoothstep(half.mul(BIG_CARD_GONE).mul(beneathFar), half.mul(BIG_CARD_FULL).mul(beneathFar), fromCard), big);
      if (scanned && card && t === 0) {
        // A photographed bough without a cushion is backed by small twig sprays.
        // A large projected picture flattens them even on a distant telephoto view.
        const bough = T.srow(8).y.mul(float(1).sub(T.srow(8).x)).mul(big);
        const halfPx = half.mul(uPxPerM).div(max(fromCard, float(0.1)));
        bigNear = bigNear.mul(float(1).sub(bough.mul(smoothstep(float(22), float(52), halfPx))));
      }
      // (Realistic and painterly: a tree passing between tiers hands its leaves over piece by piece, each card
      // or dab growing in or shrinking away by a share of its own, a sheet coming or going whole: `pieceShare`.
      // Handed over pixel by pixel, a painterly crown at the fairway was a speckle of sky and lone leaves.)
      const pieceWise = real || look === "painterly";
      // A shared spray stays fixed in space. Collapse it only when none of its leaves is in
      // this tier. Moving the whole texture as its quad shrank made the canopy appear to boil.
      if (shootCard) {
        // Retire the tips first, leaving each remaining leaf connected to its stem.
        // Stagger neighbouring sprays by their own stable seed and keep the core intact.
        const retreat = float(1).sub(smoothstep(float(1), float(10), fromShoot));
        const give = select(aOffset.w.equal(INSTANCED_HANDOFF), closeView,
          select(aOffset.w.equal(INSTANCED_NEIGHBOUR), retreat.mul(own.mul(0.40).add(0.51)).mul(uDrawClose), float(0)));
        const end = sprayStart.add(float(1).sub(give).mul(SPRAY_REVEAL));
        shares = vec2(shares.x, min(shares.y, select(give.greaterThan(0), end, float(1))));
      }
      const handPiece = setup.shared
        ? select(sprayStart.lessThan(shares.y).and(sprayStart.add(SPRAY_REVEAL).greaterThan(shares.x)), float(1), float(0))
        : pieceWise ? pieceShare(shares, own) : float(1);
      // (Painterly: each cluster a size of its own, give or take an eighth, so the same picture does not repeat at one size.)
      const ownSize = look === "painterly" && !sheet ? own.mul(5.13).fract().mul(0.26).add(0.87) : float(1);
      // (A pine with cushion cards keeps its tufts' cards close to the eye only: further off its cushions are its
      // needles, and a tuft a few pixels across is a broad leaf's blot on them.)
      const tuftsNear = scanned && card && t === 0 ? mix(float(1), smoothstep(float(CUSHION_TUFTS_FAR[1]), float(CUSHION_TUFTS_FAR[0]), length(cameraPosition.sub(at))), T.srow(8).x.mul(float(1).sub(big))) : float(1);
      // Seasonal leaf retention (`0..1`): sprays drop cleanly twig by twig into winter bare wood.
      const retention = T.srow(9).z;
      const keepSeason = smoothstep(float(1).sub(retention).sub(0.05), float(1).sub(retention).add(0.05), own.mul(0.88).add(0.04));
      // (A cushion tipped over to an eye under it is drawn bigger, so the cushions overhead close into a ceiling
      // and do not show as plates in rings with sky between.)
      const closeGive = mix(mix(float(0.20), float(0.08), pineCard ?? float(0)), float(0.70), big);
      const backed = physical ? select(fract(aOffset.w).greaterThan(0.32), float(1), float(0)) : float(0);
      // A bough card gives its space to the modeled shoot as the eye enters it.
      const boughContact = physical ? select(fract(aOffset.w).equal(BOUGH_HANDOFF),
        float(1).sub(smoothstep(float(1.5), float(3.5), fromShoot)).mul(uDrawClose), float(0)) : float(0);
      const closeMass = float(1).sub(max(contact.mul(backed).mul(0.75), boughContact));
      const giveSize = shootCard ? float(1) : float(1).sub(closeView.mul(closeGive));
      const size = half.mul(uStyle2.x).mul(mix(float(1), float(0.7), sprig)).mul(bigNear).mul(closeMass).mul(giveSize).mul(handPiece).mul(ownSize).mul(tuftsNear).mul(keepSeason).mul(float(1).add(cushionTipped.mul(CUSHION_TIP_GROW)));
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
          const mid = toWorld(T, fit.point(positionGeometry.add(bw.dispVar).add(rotLeaf(aSpine))).add(bob));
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
        position = pieceWise ? select(handPiece.mul(keepSeason).lessThan(0.5), toWorld(T, vec3(0)), turnedAt) : select(keepSeason.lessThan(0.5), toWorld(T, vec3(0)), turnedAt);
        if (lobeLight && frontAt && frontR) {
          const d = position.sub(frontAt);
          lobeLight.q = d.sub(toEye.mul(dot(d, toEye))).div(frontR);
        }
      } else if (card) {
        // (Its twig runs along `aTangent`, fitted and rotated 1:1 with its bone in 3D, and kept square to its face.)
        const aTangent = aTanCard ?? attribute<"vec4">("aTangent", "vec4");
        const twig0 = dirToWorld(T, normalize(fit.radial(rotLeaf(aTangent.xyz)).mul(vec3(fit.across, fit.crownUp, fit.across))));
        const upright = normalize(vec3(0, 1, 0).sub(face.mul(face.y)).add(vec3(face.x, 0, face.z).mul(-1e-3)));
        const ownWay = vec3(cos(own.mul(40.84)), 0, sin(own.mul(40.84)));
        const turnedWay = normalize(ownWay.sub(face.mul(dot(ownWay, face))).add(vec3(0, 1e-4, 0)));
        // (Only well under it: from the tee, looking up at a crown's top, its shelves stay level bands.)
        const beneath = smoothstep(float(PAD_BENEATH[0]), float(PAD_BENEATH[1]), cushionTipped);
        const cushionUp = normalize(mix(upright, turnedWay, beneath));
        const twig = select(cushionBig.greaterThan(0.5), cushionUp, normalize(twig0.sub(face.mul(dot(twig0, face))).add(vec3(0, 1e-4, 0))));
        const across = cross(face, twig);
        const hinge = clamp(aDab.y.add(SPRAY_FOOT).mul(0.55), float(0), float(1)).mul(float(1).sub(cushionBig.mul(0.9)));
        const sway = vec2(aDab.x.add(flutter.mul(hinge)), aDab.y);
        const yFromFoot = select(big.greaterThan(0.5), aDab.y, aDab.y.add(SPRAY_FOOT));
        const footPivot = select(big.greaterThan(0.5), at, footAt);
        const padRound = float(1).add(beneath.mul(T.srow(9).y).mul(PAD_BELOW_ROUND));
        const dihedral =
          t === 0
            ? seen.mul(abs(aDab.x).mul(float(1).sub(big)).mul(float(1).sub(pineCard ?? float(0)).mul(0.7).add(0.3)).mul(-0.2).mul(size))
            : vec3(0);
        position = footPivot.add(across.mul(sway.x.mul(size))).add(twig.mul(yFromFoot.mul(size).mul(padRound))).add(dihedral);
        if (physical && aTanCard) {
          const tissueKept = select(aOffset.w.equal(SHOOT_WOOD).or(aOffset.w.equal(CONE_ORGAN)), float(1), keepSeason);
          const part = rotLeaf(positionGeometry.sub(bindVar)).mul(closeView.mul(handPiece).mul(tissueKept));
          const point = toWorld(T, fit.point(bindVar.add(bw.dispVar).add(part)));
          position = select(physical, point, position);
        }
      } else {
        const cornerW = right.mul(corner.x).add(upCam.mul(corner.y));
        position = at.add(cornerW.mul(size));
        if (look === "stylized") {
          // (Drawn at the near side of its ball of leaves (`DAB_FRONT`): along each corner's own line of sight, so in
          // the picture it stands where it stood, as big as it was; a camera with no vanishing point has one line of
          // sight for them all. A shadow is cast from where it is.)
          const nearer = size.mul(DAB_FRONT).mul(float(1).sub(uShadowPass));
          const share = min(nearer.div(max(length(cameraPosition.sub(at)), float(1e-3))), float(0.5));
          const alongSight = cameraPosition.sub(position).mul(share);
          const level = cameraWorldMatrix.mul(vec4(0, 0, 1, 0)).xyz.mul(nearer);
          position = position.add(select(cameraProjectionMatrix.mul(vec4(0, 0, 0, 1)).w.greaterThan(0.5), level, alongSight));
        }
        if (lobeLight && frontAt && frontR) {
          const d = position.sub(frontAt);
          lobeLight.q = d.sub(toEye.mul(dot(d, toEye))).div(frontR);
          lobeLight.corner = cornerW;
        }
      }
    } else {
      // The trunk's stroke stands upright from the ground into the crown, turned about its own axis to the
      // eye, and is lit as a cylinder seen side-on.
      const yVar = positionGeometry.y.mul(2).mul(aDab.y.mul(0.5).add(0.5));
      const bwS = boneWindVariant(T, vec3(0, yVar, 0), aBone);
      early.push(bwS.early);
      const axis = toWorld(T, fit.point(vec3(0, yVar, 0).add(bwS.dispVar)));
      const toEye = normalize(cameraPosition.sub(axis));
      const side = normalize(cross(vec3(0, 1, 0), toEye).add(vec3(1e-4, 0, 0)));
      const strokeHalf = aNormal.x.mul(fit.wood);
      const strokeFloor = t === 2 && activeCambiumTwigs
        ? (() => {
            const strokePx = strokeHalf.mul(2).mul(uPxPerM).div(max(length(cameraPosition.sub(axis)), float(0.1)));
            return select(
              uLeafBand.x.greaterThan(0.5).and(uShadowPass.lessThan(0.5)),
              clamp(float(1.25).div(max(strokePx, float(1e-4))), float(1.0), float(2.8)).mul(smoothstep(float(0.08), float(0.20), strokePx)),
              float(1.0),
            );
          })()
        : float(1.0);
      position = axis.add(side.mul(aDab.x.mul(strokeHalf.mul(strokeFloor))));
      const n = normalize(side.mul(aDab.x).add(normalize(vec3(toEye.x, 0, toEye.z).add(vec3(0, 0, 1e-4))).mul(0.4)));
      const bark = T.srow(1), seed = aDab.y.mul(0.5).add(0.5);
      const flat = (C: Crown): Vec3 => intoAir(bark.xyz.mul(barkTone(T)).mul(mix(uShadeTint.mul(C.sky), uSunTint, sunOn(C, n, float(0.3)))), position);
      if (barkMatched) {
        // (Its two sides lit so that they come to what a round trunk does: 34 degrees off the eye. At the other looks' 68
        // they had half of a sun that stands behind the eye, and too much of one from the side.)
        const turned = normalize(side.mul(aDab.x).add(normalize(vec3(toEye.x, 0, toEye.z).add(vec3(0, 0, 1e-4))).mul(1.5)));
        // (In the light its bark has, half its trunk's width nearer the eye than its axis: a stout oak's, a good deal more sun.)
        const front = axis.add(turned.mul(aNormal.x.mul(fit.wood)));
        // (A palm's among them where it had it: the crown is asked once, for the one or the other.)
        const palm = () => T.srow(7).w, C = crownAt(T, orPalm(palm, () => position, front), orPalm(palm, () => n, turned), seed);
        const own = barkStroke(T, fit.point(vec3(0, yVar, 0)).y.div(max(T.r1.x, float(0.01))), position, turned, C);
        strokeBark = { foot: orPalm(palm, () => vec4(flat(C), 0), own.foot), top: orPalm(palm, () => flat(C), own.top) };
      } else colour = flat(crownAt(T, position, n, seed));
    }
    m.positionNode = hoisted(T, position, early);
    if (hasBakedPines && !stroke) {
      const vBakedMask = varying(vec2(T.srow(11).x, own.mul(17.31).fract()), "vBakedMask");
      const distFov = positionWorld.distance(cameraPosition).mul(uProjInfo.z);
      m.maskNode = vBakedMask.x.mul(uDrawClose).lessThan(0.5).or(
        distFov.greaterThan(vBakedMask.y.mul(bakedBlendWidth).add(bakedBlendStart)),
      );
    }

    const vShares = varying(shares, "vTreeShares");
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
      const nearCount = physical ? select(fract(aOffset.w).greaterThan(0.12), float(NEAR_CARDS - 1.001), float(NEAR_CARDS - 0.001)) : float(NEAR_CARDS - 0.001);
      const nearCell = physical ? select(physical, float(NEAR_CARDS - 1), floor(own.mul(nearCount))) : floor(own.mul(nearCount));
      const realCell = scanned ? vec2(t === 0 ? select(aOffset.w.greaterThan(0.5), bigCell, nearCell) : farCell, cardRow) : vec2(mod(kind, float(2)).mul(2).add(step(float(0.5), own)), floor(kind.div(2)));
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
      // finer leaves were a shimmer of specks over the crown at the fairway. By how far off the dab's middle is, not
      // each corner: where the corners fell to either side of a step they took different pictures, and the dab was
      // drawn as a long smear of the atlas between them.)
      const leafPx = markSize.mul(share).mul(uPxPerM).div(max(length(cameraPosition.sub(middle ?? position)), float(0.1)));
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
      const crisp = (tex: Vec4): Float =>
        clamp(tex.a.sub(0.5).div(clamp(fwidth(tex.a), float(1e-3), float(1))).add(0.5), 0, 1);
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
      const cellLocalUv = clamp(vec2(aDab.x.mul(mirror).mul(0.5), aDab.y.mul(CARD_V)).add(0.5), vec2(0.004), vec2(0.996));
      const vUv = varying(cell.add(cellLocalUv).div(cells), "vTreeUv");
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
        const vTissue = closeTissue ? varying(closeTissue, "vTreeCloseTissue") : null;
        const vEye = sheetCols && thruV ? varying(thruV.eye, "vTreeEye") : null;
        // (Close to only: further off a soft fringe is a lace the sky shows through, and a far crown goes pale.)
        const vPine = pineCard && t === 0 ? varying(pineCard, "vTreePine") : null;
        const vWarm = photoBig ? varying(photoBig, "vTreeWarm") : null;
        const vFlower = flowerV ? varying(flowerV, "vTreeFlower") : null;
        const vFlowerAir = flowerAir ? varying(flowerAir, "vTreeFlowerAir") : null;
        // Advance from twig base to tip. The atlas green channel varies by leaf, so the
        // edge follows the photographed leaves and stays attached to them as the camera moves.
        const vReveal = setup.shared ? varying(
          sprayStart.add(clamp(aDab.y.mul(0.5).add(0.5), 0, 1).mul(SPRAY_REVEAL - LEAF_REVEAL)),
          "vTreeReveal",
        ) : null;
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
          const tissue = physical ? varying(aOffset.w, "vTreeOrgan") : null;
          const solid = tissue?.lessThan(BLADE);
          let tissueCover: Float = float(1);
          if (tissue) {
            const v = varying(organProfile.xyz, "vTreeNeedleProfile");
            const t = clamp(v.y, 0, 1);
            const off = v.x.sub(v.z.mul(4).mul(t).mul(float(1).sub(t)));
            const radius = smoothstep(float(0), float(0.09), t).mul(float(1).sub(pow(t, float(1.7))));
            const aa = max(float(0.05), fwidth(off).mul(0.50));
            tissueCover = select(tissue.equal(NEEDLE_ARC), float(1).sub(smoothstep(radius.sub(aa), radius.add(aa), abs(off))), float(1));
          }
          const mark = solid ? select(solid, vec4(0.60, 0.48, 0.5, tissueCover), vec4(tex.rgb, cover)) : vec4(tex.rgb, cover);
          if (vReveal) {
            const phase = clamp(vReveal.add(mark.g.mul(LEAF_REVEAL)), 0.0001, 0.9999);
            Discard(phase.lessThan(vShares.x).or(phase.greaterThanEqual(vShares.y)));
          }
          Discard(mark.a.lessThan(uAlphaCut));
          let base: Vec3 = vTop && vUnder ? mix(vTop, vUnder, under) : vCol;
          base = base.mul(mix(float(1), mark.r.mul(scanned ? PHOTO_TONE : 1.12), uStyle2.w));
          // (A photographed cushion's own warmth (blue, 0.5 its mean): its sunlit top yellower, its underside cooler.)
          if (vWarm) {
            const w = mark.b.sub(0.5).mul(CUSHION_WARMTH);
            base = base.mul(mix(vec3(1), vec3(float(1).add(w), float(1).add(w.mul(0.3)), float(1).sub(w.mul(1.2))).max(vec3(0)), vWarm));
          }
          if (vPine && tissue) {
            // Fine, staggered scars where the papery sheaths fell away. Use
            // the twig's own coordinates so the marks follow its wind bend.
            const uv = varying(organProfile.xyz, "vTreeNeedleProfile");
            const row = uv.y.mul(19);
            const band = floor(row);
            const around = uv.x.mul(6).add(band.mul(0.618)).add(sin(band.mul(7.7)).mul(0.17)).fract().sub(0.5);
            const scale = row.fract().sub(abs(around).mul(0.82)).sub(0.36);
            const rim = float(1).sub(smoothstep(float(0.025), float(0.17), abs(scale)));
            const pit = float(1).sub(smoothstep(float(0.04), float(0.29), abs(scale.add(0.21))));
            const isolated = float(1).sub(smoothstep(float(0.20), float(0.43), abs(around)));
            const visible = float(1).sub(smoothstep(float(0.22), float(0.60), fwidth(row)));
            const wood = select(tissue.equal(SHOOT_WOOD).and(uv.x.lessThan(1)), vPine.mul(visible), float(0));
            base = base.mul(float(1).add(rim.mul(0.82).sub(pit.mul(0.33)).mul(isolated).mul(wood)));
            const twig = smoothstep(float(0.24), float(0.55), tex.b.sub(tex.r)).mul(vPine)
              .mul(select(tissue.greaterThan(0).and(tissue.lessThan(0.5)), float(1), float(0)));
            const barkLight = dot(base, vec3(0.2126, 0.7152, 0.0722));
            base = mix(base, vec3(1.42, 0.86, 0.49).mul(barkLight), twig);
          }
          // Light passing through a close blade is filtered by the same pigment
          // as reflected light. A uniform additive term washes its veins away.
          const pigment = tissue ? select(tissue.equal(BLADE), clamp(mark.r.mul(PHOTO_TONE), 0.52, 1.55), float(1)) : float(1);
          if (vThru) {
            const thru = base.add(vThru.xyz.mul(vThru.w).mul(leafThin(ownLeaf ? mark.g : float(0.5))).mul(pigment));
            base = far ? select(far, base, thru) : thru;
          }
          if (vTissue) {
            const lamina = mark.b;
            const midrib = float(1).sub(smoothstep(float(0.20), float(0.66), lamina));
            base = base.mul(float(1).add(midrib.mul(vTissue.w).mul(0.36))).add(vTissue.xyz.mul(lamina).mul(pigment));
          }
          // (Its flowers in their own colour: the light on the leaf there, the air's own taken off and put back.)
          if (vFlower && vFlowerAir && flower) base = mix(base, base.sub(vFlowerAir.xyz).mul(vFlower.xyz).add(vFlowerAir.xyz), flower.mul(inBloom));
          return vec4(base, mark.a);
        })();
      }
    } else if (strokeBark) {
      const vFoot = varying(strokeBark.foot, "vTreeCol"), vTop = varying(strokeBark.top, "vTreeTop");
      m.colorNode = Fn(() => {
        handOver(vShares);
        // (Its two barks as their mean, not in tongues: a stroke is straight where its trunk is not, and they fell elsewhere.)
        return vec4(mix(vFoot.xyz, vTop, smoothstep(float(0), float(1), smoothstep(float(0), float(1), vFoot.w))), 1);
      })();
    } else {
      const vCol = varying(colour, "vTreeCol");
      m.colorNode = Fn(() => {
        handOver(vShares);
        return vec4(vCol, 1);
      })();
    }
    m.name = byList ? "trees-dabs-1-2" : `trees-${stroke ? "strokes" : "dabs"}-${t}`;
    return m;
  };

  // ---- A palm's fronds. ----

  // (The palms' pictures (palmAtlas.ts): drawn by arithmetic until the look's pictures come, then theirs.
  // Each cell's mean colour goes with it, so each frond is brought to its own colour and keeps the picture's
  // light and shade.)
  // (Both kept a page long: the drawn atlas drawn once, the pictures laid once for each look. A set of trees
  // made after the pictures were laid starts with them.)
  const palmPictures = palms && scanOpts !== null ? laidPalmMips(real ? "real" : "painted", source).made : null;
  const palmsAtFirst = palms ? (palmPictures?.done ?? cookedGeom?.placeholderPalmMips ?? drawnPalmMips()) : null;
  let palmTex: THREE.DataTexture | null = palmsAtFirst ? atlasTexture(palmsAtFirst.levels, 4) : null;
  const palmNodes: ReturnType<typeof texture>[] = [];
  const uPalmMeans = uniformArray((palmsAtFirst?.means ?? [[0.2, 0.3, 0.1]]).map((m) => new THREE.Vector3(...m)), "vec3");

  /**
   * A palm's fronds, fans and skirt at a tier (palmGeometry.ts): each vertex where its leaf is, carried by the
   * stem's sway (the crown tilting as the stem's top bends) and by its own frond's: streaming downwind in the
   * gusts, flapping and twisting on its own beat as its age lets it (a dead frond swinging freely, a spear
   * hardly), its leaflets shimmering. Lit as a leaf is, from the side the eye sees, the sun through it from
   * behind; its picture's light and shade over its own colour.
   */
  /** `byList`: drawn by the mid and the far tier's meshes both, each its own list (`uList`). */
  const frondMaterial = (t: number, byList = false) => {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
    m.alphaToCoverage = true;
    const aNormal = attribute<"vec4">("aNormal", "vec4");
    const aUv = attribute<"vec4">("aUv", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const aFrond = attribute<"vec4">("aFrond", "vec4");
    const aAxis = attribute<"vec4">("aAxis", "vec4");
    const aBone = attribute<"vec2">("aBone", "vec2");
    const T = treeOf(t, aLimb.w, byList ? uList : t);
    const fit = fitOf(T);
    const own = aFrond.x;
    const flex = aFrond.w;
    const s = aNormal.w;
    const bw = boneWindVariant(T, positionGeometry, aBone);
    const rotF = makeRotVec3Gpu(bw.omegaHere);
    // Its own frond: driven by the multi-bone palm rachis rig plus fast leaflet flapping, twisting & shimmer.
    const speed = uWind.z;
    const L = aAxis.w.mul(fit.size);
    const axis = normalize(fit.normal(rotF(aAxis.xyz)));
    const n0 = fit.normal(rotF(aNormal.xyz));
    const side = normalize(cross(axis, n0).add(vec3(1e-4, 0, 0)));
    const amp = smoothstep(float(0.15), float(5.2), speed).mul(float(1).add(max(speed.sub(5.2), float(0)).mul(0.05))).mul(flex);
    const k = s.mul(s);
    // (Flapping: up and down across its leaf, on a beat of its own, slower for a long frond; and sideways.)
    const beat = uTime.mul(float(1.3).add(own.mul(0.9)).mul(float(5).div(L.add(2)).sqrt())).add(own.mul(23)).sub(s.mul(1.3));
    const flap = n0.mul(sin(beat).mul(L).mul(0.056).mul(amp).mul(k)).add(side.mul(sin(beat.mul(0.73).add(1.7)).mul(L).mul(0.036).mul(amp).mul(k)));
    // (Twisting about its rachis: its leaflets either side rising and falling against each other.)
    const twist = sin(uTime.mul(2.2).add(own.mul(17))).mul(0.24).mul(amp).mul(s);
    const turned = n0.mul(aUv.w.mul(fit.across).mul(twist));
    const at = toWorld(T, fit.point(positionGeometry.add(bw.dispVar)).add(flap).add(turned));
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
    const heartAo = mix(float(0.52), float(1.05), smoothstep(float(0.0), float(0.52), s));
    const litK = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x).mul(mix(float(0.72), float(1.04), smoothstep(float(0.0), float(0.45), s)));
    // (The painterly looks' light warm and shade cool; the realistic look's as the sun and sky give them.)
    const sky = C.sky.mul(heartAo).mul(mix(float(1), float(0.8), deadK.oneMinus().mul(0.3)));
    // (Dead leaves keep their own straw and grey: a painter's warm and cool are for living green.)
    const living = float(1).sub(deadK.mul(0.85));
    const shadeCol = hueOf(vec3(0.07, 0.4, 0.62), uStyle4.w.mul(0.8).mul(living)).mul(uShadeTint).mul(sky);
    const litCol = hueOf(vec3(0.6, 0.85, 0.12), uStyle4.z.mul(0.7).mul(living)).mul(uSunTint).mul(uStyle5.w);
    let colour: Vec3 = mix(shadeCol, litCol, litK);
    // (The sun through it, to an eye looking towards it through the leaf, and on its side away from the sun.)
    const thin = crownThin(C, float(0.3), own);
    const behind = max(dot(seen, uSun).negate(), float(0)).mul(C.sunIn);
    const rimBack = pow(max(dot(toEye.negate(), uSun), float(0)), float(2.6)).mul(float(0.38)).mul(C.sunIn).mul(smoothstep(float(0.15), float(0.85), s));
    const through = albedo.mul(T.srow(2).xyz).mul(uSunTint).mul(uStyle2.y).mul(C.cloud).mul(behind.mul(0.55).add(rimBack).add(throughBent(seen, toEye).mul(thin)));
    colour = colour.add(through.mul(float(1).sub(deadK.mul(0.6))));
    // Living feather & fan palm leaflets are waxy-glossy: dual-lobe sun glint + upward sky Fresnel sheen.
    const fanLeaf = step(float(PALM_CELL.fan - 0.5), aUv.z).mul(float(1).sub(deadK));
    const frondGloss = mix(float(0.16), float(0.24), fanLeaf).add(uWeather.x.mul(0.22)).mul(float(1).sub(deadK.mul(0.9)));
    const halfFrond = normalize(uSun.add(toEye));
    const ndhFrond = max(dot(seen, halfFrond), float(0));
    const glint = pow(ndhFrond, mix(float(20), float(46), uWeather.x)).add(pow(ndhFrond, float(8)).mul(0.28));
    const frondSkySheen = pow(float(1).sub(max(dot(seen, toEye), float(0))), float(2.8))
      .mul(smoothstep(float(0.0), float(0.8), seen.y))
      .mul(sky)
      .mul(frondGloss.mul(0.4));
    colour = colour
      .add(uSunTint.mul(glint.mul(frondGloss).mul(C.sunIn).mul(C.cloud).mul(float(1).sub(uStyle4.z))))
      .add(uShadeTint.mul(frondSkySheen));
    m.positionNode = hoisted(T, at, [bw.early]);
    // (Into the air as a scale and an offset, so the pixel's picture can scale the colour first.)
    const airAdd = intoAir(vec3(0), at);
    const vCol = varying(intoAir(colour, at).sub(airAdd), "vPalmCol");
    const vAir = varying(airAdd, "vPalmAir");
    const vUv = varying(aUv.xy, "vPalmUv");
    const vCell = varying(aUv.z, "vPalmCell");
    const vShares = varying(sharesFor(byList ? uList : t, T), "vPalmShares");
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
      const footAt = toWorld(T, fit.point(aLimb.xyz));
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
    m.name = byList ? "trees-fronds-1-2" : `trees-fronds-${t}`;
    return m;
  };

  // ---- The wood. ----

  // (The photographs' bark: every set the trees here wear, one layer each, colour and relief; a texel each
  // until they come, and `uBarkOn` 0.)
  const placeholder = (): THREE.DataArrayTexture => barkLayers(new Uint8Array([128, 128, 255, 255]), 1, 1);
  let barkAlbedo = placeholder();
  let barkNormal = placeholder();
  const barkNodes: { node: ReturnType<typeof texture>; normal: boolean }[] = [];
  const barkTex = (tex: THREE.DataArrayTexture, uv: Vec2, layer: THREE.Node<"int">, gradients?: [Vec2, Vec2]): Vec4 => {
    const n = texture(tex, uv);
    barkNodes.push({ node: n, normal: tex === barkNormal });
    const sample = n.depth(layer);
    return (gradients ? sample.grad(...gradients) : sample) as unknown as Vec4;
  };
  const barkTexLod = (tex: THREE.DataArrayTexture, uv: Vec2, layer: THREE.Node<"int">, lod: Float): Vec4 => {
    const n = texture(tex, uv);
    barkNodes.push({ node: n, normal: tex === barkNormal });
    return n.depth(layer).level(lod) as unknown as Vec4;
  };

  /** How much coarser than its scan a species' bark is on a trunk this thick (radius, m): `ScanLook.barkGrow`. */
  const barkGrown = (grow: Float, trunk: Float): Float => mix(float(1), max(grow, float(1)), smoothstep(float(0.12), float(0.6), trunk));
  /**
   * How much coarser than its scan a species' bark is on wood this thick (`radius`) of a tree with such a `trunk` (m): the
   * trunk's own (`barkGrown`) as long as the wood is nearly as thick as that, and from there finer with the wood, to the
   * scan's own on a bough. A picture has one size, so it goes in steps, each a third of a doubling or so: `main` is the
   * step here, `other` the next where the one gives way to it (`both`, 0..1), a good way along the wood each time. (It
   * was one step from the trunk's to the scan's, where a trunk divides: old bark over a line and thin bark above it.)
   */
  const barkSteps = (grow: Float, radius: Float, trunk: Float): { main: Float; other: Float; both: Float } => {
    const whole = barkGrown(grow, trunk).toConst(), doublings = max(log2(whole), float(1e-4)).toConst();
    const steps = max(floor(doublings.div(0.42).add(0.5)), float(1)).toConst();
    const at = min(log2(barkGrown(grow, min(radius.div(0.8), trunk))).div(doublings), float(0.9999)).mul(steps).toConst();
    const low = floor(at), part = at.sub(low).toConst(), high = step(float(0.5), part).toConst();
    const size = (k: Float): Float => pow(whole, k.div(steps));
    return { main: size(low.add(high)), other: size(low.add(1).sub(high)), both: float(1).sub(clamp(abs(part.sub(0.5)).div(0.3), 0, 1)) };
  };
  /** Where on a tree its bark is the trunk's (1), and where a limb's (0): by its radius over the trunk's. */
  const trunkBark = (radius: Float, trunk: Float): Float => smoothstep(float(0.3), float(0.55), radius.div(max(trunk, float(0.01))));

  /** Smooth noise in space, 0..1: a random value at each corner of a unit cube, eased between them. */
  const spotNoise = (p: Vec3): Float => {
    const cell = floor(p), f = p.sub(cell), s = f.mul(f).mul(vec3(3).sub(f.mul(2)));
    const at = (x: number, y: number, z: number): Float => {
      const q = cell.add(vec3(x, y, z)).mul(vec3(0.1031, 0.103, 0.0973)).fract();
      const k = q.add(dot(q, vec3(q.y, q.z, q.x).add(33.33)));
      return k.x.add(k.y).mul(k.z).fract();
    };
    const level = (z: number): Float => mix(mix(at(0, 0, z), at(1, 0, z), s.x), mix(at(0, 1, z), at(1, 1, z), s.x), s.y);
    return mix(level(0), level(1), s.z);
  };

  /** Shared fragment shader for realistic scanned bark (`trees-wood-0` and `trees-roots`). */
  const shadeScannedWood = (
    vE: Vec3,
    vR: Vec3,
    vU: Vec3,
    vD: Vec3,
    vGeo: Vec4,
    vLight: Vec4,
    vWoodAt: Vec3,
    vInfo: Vec4,
    vMossRaw: Vec4,
    vPlace: Vec4,
    vShares: Vec2 | null,
    vFork: Vec4 | null = null,
    vCbVol: Vec4 | null = null,
    vCbSunW: Vec4 | null = null,
  ) =>
    Fn(() => {
      if (vShares) handOver(vShares);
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
      const roundT = atan(vPlace.y, vPlace.x);
      const upT = vPlace.z;
      const streaks = sin(roundT.mul(17).add(sin(upT.mul(2.4).add(roundT.mul(4))).mul(2.1))).mul(0.22).add(sin(roundT.mul(37).sub(upT.mul(1.7))).mul(0.11));
      const tongue = sin(upT.mul(4.1).add(roundT.mul(5))).mul(0.18).add(sin(upT.mul(11.3).sub(roundT.mul(9))).mul(0.13)).add(streaks).add(0.5);
      const spIdx = floor(vInfo.x.add(0.001));
      const treeSeed = vInfo.x.sub(spIdx).mul(2);
      const sp = uint(spIdx).mul(SPECIES_ROWS);
      const S4f = speciesR.element(sp.add(4));
      const upper = smoothstep(S4f.z, S4f.w, vGeo.z);
      const up = step(tongue, upper);
      const upSoft = smoothstep(tongue.sub(0.20), tongue.add(0.20), upper);
      const S5 = speciesR.element(sp.add(5));
      const S6 = speciesR.element(sp.add(6));
      const isDeadStub = step(float(1.5), vInfo.w);
      const isBoots = step(float(0.5), vInfo.w).mul(float(1).sub(isDeadStub));
      const layer = mix(mix(S4f.x, S4f.y, up), mix(float(ballLayer), float(bootsLayer), isBoots), vInfo.z);
      const L0 = layersR.element(uint(layer).mul(2));
      const L1 = layersR.element(uint(layer).mul(2).add(1));
      const tile = vec2(L0.w, L1.x).mul(mix(mix(S5.y, S5.z, up), float(1), vInfo.z));
      const baseA = vec2(r.mul(cw).mul(sa), alongW.negate()).div(tile);
      const baseB = vec2(r.mul(cu).mul(sb).negate(), alongW.negate()).div(tile);
      const li = int(layer);
      const hashOf = (k: Float): Float => sin(k.mul(127.1).add(treeSeed.mul(311.7))).mul(43758.5453).fract();
      const stripOn = uStochasticBark;
      // (Thick wood's bark is coarser than its scan, `barkSteps`: the step here, and the next laid in only where the one
      // gives way to the other. Their slopes are taken before the scale, so that nothing shows where they change places.)
      const bySize = barkSteps(mix(speciesR.element(sp.add(15)).x, float(1), vInfo.z), r, vPlace.w);
      const onTrunk = trunkBark(r, vPlace.w);
      const main = bySize.main.toVar(), both = bySize.both.toVar();
      const dAx = dFdx(baseA), dAy = dFdy(baseA), dBx = dFdx(baseB), dBy = dFdy(baseB);
      const laid = (scale: Float) => {
        const a = baseA.div(scale), b = baseB.div(scale);
        const ga: [Vec2, Vec2] = [dAx.div(scale), dAy.div(scale)], gb: [Vec2, Vec2] = [dBx.div(scale), dBy.div(scale)];
        const halfY = a.y.mul(0.5);
        const off0 = vec2(hashOf(floor(halfY).mul(2)).mul(0.75).mul(stripOn), float(0));
        const off1 = vec2(hashOf(floor(halfY.add(0.5)).mul(2).sub(1)).mul(0.75).mul(stripOn), float(0));
        const nA0 = barkTex(barkNormal, a.add(off0), li, ga);
        const tBlend = abs(halfY.fract().mul(2).sub(1));
        const seam = smoothstep(float(0.28), float(0.72), tBlend.add(nA0.b.sub(0.5).mul(0.22))).mul(stripOn);
        return {
          colA: mix(barkTex(barkAlbedo, a.add(off0), li, ga), barkTex(barkAlbedo, a.add(off1), li, ga), seam),
          colB: mix(barkTex(barkAlbedo, b.add(off0), li, gb), barkTex(barkAlbedo, b.add(off1), li, gb), seam),
          nA: mix(nA0, barkTex(barkNormal, a.add(off1), li, ga), seam),
          nB: mix(barkTex(barkNormal, b.add(off0), li, gb), barkTex(barkNormal, b.add(off1), li, gb), seam),
        };
      };
      const first = laid(main);
      const colA = first.colA.toVar(), colB = first.colB.toVar(), nA = first.nA.toVar(), nB = first.nB.toVar();
      If(abs(bySize.other.sub(main)).greaterThan(0.02).and(both.greaterThan(0.01)), () => {
        const other = laid(bySize.other);
        // (The proud ridges of each stand through first, so the two do not lie over each other like a double exposure.)
        const wayA = smoothstep(float(0.35), float(0.65), both.mul(0.5).add(other.nA.b.sub(nA.b).mul(0.35)));
        const wayB = smoothstep(float(0.35), float(0.65), both.mul(0.5).add(other.nB.b.sub(nB.b).mul(0.35)));
        colA.assign(mix(colA, other.colA, wayA)), colB.assign(mix(colB, other.colB, wayB));
        nA.assign(mix(nA, other.nA, wayA)), nB.assign(mix(nB, other.nB, wayB));
      });
      const wA = pow(abs(cu), float(4)).mul(nA.b.add(0.3));
      const wB = pow(abs(cw), float(4)).mul(nB.b.add(0.3));
      const kA = wA.div(max(wA.add(wB), float(1e-4)));
      const kB = float(1).sub(kA);
      let grain = colA.rgb.mul(kA).add(colB.rgb.mul(kB));
      let forkNormHeight: Float | null = null;
      if (vFork) {
        // A branch divides its cylindrical bark chart at the crotch. Lay the
        // same scan in one rest-space frame across that divide, fading at the rims:
        // as light as the bark either side of it (darkened, a limb stood in a dark patch).
        const p = vFork.xyz;
        const px = dFdx(p).toVar(), py = dFdy(p).toVar();
        const area = abs(cross(px, py)), squared = area.mul(area);
        const weights = squared.div(max(dot(squared, vec3(1)), float(1e-20)));
        const corrected = grain.toVar();
        const forkH = float(0).toVar();
        If(vFork.w.greaterThan(.001), () => {
          const tileHere = tile.mul(main);
          const photo = (uv: Vec2, dx: Vec2, dy: Vec2) => barkTex(barkAlbedo, uv.div(tileHere), li, [dx.div(tileHere), dy.div(tileHere)]).rgb;
          const photoN = (uv: Vec2, dx: Vec2, dy: Vec2) => barkTex(barkNormal, uv.div(tileHere), li, [dx.div(tileHere), dy.div(tileHere)]).b;
          const front = photo(vec2(p.y, p.z.negate()), vec2(px.y, px.z.negate()), vec2(py.y, py.z.negate()));
          const side = photo(vec2(p.x, p.z.negate()), vec2(px.x, px.z.negate()), vec2(py.x, py.z.negate()));
          const end = photo(p.xy, px.xy, py.xy);
          const nF = photoN(vec2(p.y, p.z.negate()), vec2(px.y, px.z.negate()), vec2(py.y, py.z.negate()));
          const nS = photoN(vec2(p.x, p.z.negate()), vec2(px.x, px.z.negate()), vec2(py.x, py.z.negate()));
          const nE = photoN(p.xy, px.xy, py.xy);
          corrected.assign(mix(grain, front.mul(weights.x).add(side.mul(weights.y)).add(end.mul(weights.z)), vFork.w));
          forkH.assign(nF.mul(weights.x).add(nS.mul(weights.y)).add(nE.mul(weights.z)));
        });
        grain = corrected;
        forkNormHeight = forkH;
      }
      const albedo = pow(max(grain, vec3(0)), vec3(2.2));
      const bark = speciesR.element(sp.add(1)).xyz;
      const paled = mix(bark, vec3(0.42, 0.4, 0.35), vLight.w.mul(0.7));
      const upCode = S5.w.sub(1);
      const upR = floor(upCode.div(65536));
      const upG = floor(upCode.sub(upR.mul(65536)).div(256));
      const upB = upCode.sub(upR.mul(65536)).sub(upG.mul(256));
      const upperCol = select(S5.w.greaterThan(0.5), pow(vec3(upR, upG, upB).div(255), vec3(2.2)), paled);
      const footCol = mix(S6.xyz, mix(S6.xyz, paled, 0.45), upper);
      const target = mix(mix(select(S6.w.greaterThan(0.5), footCol, paled), upperCol, upSoft), mix(vec3(0.48, 0.37, 0.2), vec3(0.25, 0.16, 0.085), isBoots), vInfo.z);
      const retoned = isCambium
        ? mix(albedo, albedo.mul(target).div(max(L0.xyz, vec3(0.02))), mix(float(0.26), float(0.32), upSoft))
        : albedo.mul(target).div(max(L0.xyz, vec3(0.005)));
      // (A thin branch's in its twigs' colour, with half its bark's own grain: the mean of the bark drawn here.)
      const light = vec3(0.2126, 0.7152, 0.0722);
      const barkMean = isCambium ? mix(L0.xyz, target, mix(float(0.26), float(0.32), upSoft)) : target;
      const ownTone = clamp(dot(albedo, light).div(max(dot(L0.xyz, light), float(0.01))), 0.45, 1.7);
      const twigSkin = twigBarkColor(speciesR.element(sp.add(10)), barkMean).mul(mix(float(1), ownTone, uBarkOn.mul(0.5)));
      const tintedLive = mix(mix(retoned, target, float(1).sub(uBarkOn)), twigSkin, vGeo.w.mul(TWIG_FULL)).mul(vInfo.y);
      const tinted = mix(tintedLive, vec3(0.45, 0.43, 0.39).mul(vInfo.y), isDeadStub);
      const relief = (nt: Vec4, across: Vec3): Vec3 => {
        const x = nt.r.mul(2).sub(1);
        const y = nt.g.mul(2).sub(1);
        const z = sqrt(max(float(1).sub(x.mul(x)).sub(y.mul(y)), float(0.02)));
        return across.mul(x).add(d.mul(y)).add(e.mul(z));
      };
      const barkMaturity = isCambium ? smoothstep(float(0.006), float(0.055), r) : float(1);
      const reliefMix = isCambium ? uStyle3.z.mul(uBarkOn).mul(mix(float(0.32), float(1.42), barkMaturity)) : uStyle3.z.mul(uBarkOn);
      const n = normalize(mix(e, relief(nA, w.mul(sa)).mul(kA).add(relief(nB, u.mul(sb).negate()).mul(kB)), reliefMix));
      const cylHeight = nA.b.mul(kA).add(nB.b.mul(kB));
      const height = mix(float(0.6), forkNormHeight && vFork ? mix(cylHeight, forkNormHeight, vFork.w) : cylHeight, uBarkOn);
      const cavityAo = isCambium ? mix(float(1), mix(float(0.46), float(1.08), clamp(height, 0, 1)), barkMaturity.mul(uBarkOn)) : float(1);
      const cbVol = vCbVol && vCbSunW ? sampleCambiumVol(uint(vCbVol.w.add(0.5)), vCbVol.xyz, vCbSunW) : null;
      const cbVolSkyMul = cbVol ? mix(float(1), branchSky(cbVol.volSky, cbVol.crownDepth), cbVol.hasVol) : float(1);
      const cbVolSunMul = cbVol ? ownWoodSun(cbVol) : float(1);
      const woodShadow = world.woodSun ? world.woodSun(vWoodAt, e) : float(1);
      const bounceSunVis = clamp(vLight.y.mul(woodShadow), float(0), float(1));
      const groundBounce = mix(uShadeTint, uSunTint, float(0.42).mul(bounceSunVis))
        .mul(mix(float(0.06), float(0.16), bounceSunVis).add(clamp(e.y.negate(), float(0), float(1)).mul(0.10)))
        .mul(vLight.z);
      const skyLight = uShadeTint.mul(underCrown(vLight.x)).mul(vLight.x.mul(cbVolSkyMul)).mul(mix(float(0.68), float(1), height)).mul(cavityAo).add(groundBounce);
      const effWoodSun = mix(float(0.22), float(1), woodShadow).mul(cbVolSunMul);
      const sunOf = (nn: Vec3): Vec3 => uSunTint.mul(vLight.z).mul(smoothstep(float(-0.2), uStyle3.y, dot(nn, uSun)).mul(vLight.y).mul(effWoodSun));
      const wetMul = float(1).sub(uWeather.x.mul(0.3));
      let lit = tinted.mul(wetMul).mul(skyLight.add(sunOf(n)));
      if (isCambium) {
        const viewDir = normalize(cameraPosition.sub(vWoodAt));
        const halfDir = normalize(uSun.add(viewDir));
        const barkSpec = pow(max(dot(n, halfDir), float(0)), float(14)).mul(0.045).mul(uBarkOn).mul(effWoodSun).mul(vLight.y).mul(vLight.z);
        lit = lit.add(uSunTint.mul(barkSpec));
      }
      // (Moss and lichen in patches of no pattern: large ones broken by small ones, in the tree's own space.)
      const spot = vPlace.xyz.add(vec3(treeSeed.mul(17), treeSeed.mul(31), 40));
      const { patch, fine, tongues } = mossPatches(vPlace.xyz, treeSeed);
      const mossAmount = vMossRaw.w.mul(float(1).sub(tongues.mul(0.75).mul(onTrunk)));
      const mossHere = smoothstep(float(1).sub(mossAmount), float(1.18).sub(mossAmount), patch.mul(0.5).add(float(1).sub(height).mul(0.5)));
      lit = mix(lit, vMossRaw.xyz.mul(fine.mul(0.7).add(0.65)).mul(skyLight.mul(mix(float(0.7), float(1.1), height)).add(sunOf(normalize(mix(e, n, 0.6))))), mossHere);
      const lichenPatch = spotNoise(spot.mul(vec3(9, 9, 7)).add(11.7)).mul(0.68).add(spotNoise(spot.mul(vec3(38, 38, 30))).mul(0.32)).sub(0.5).mul(1.35).add(0.5);
      const aboveZone = smoothstep(float(0.35), float(1.35), vPlace.z);
      const notTwig = float(1).sub(vGeo.w);
      const notPalmSpecial = float(1).sub(vInfo.z);
      const roughBark = speciesR.element(sp.add(3)).w;
      const onRidge = smoothstep(float(0.35), float(0.8), height);
      const lichenStrength = clamp(uLichen.mul(roughBark).mul(aboveZone).mul(notTwig).mul(notPalmSpecial).mul(float(0.45).add(onRidge.mul(0.55))), 0, 0.85);
      const lichenHere = smoothstep(float(1.02).sub(lichenStrength.mul(0.72)), float(1.16).sub(lichenStrength.mul(0.72)), lichenPatch).mul(float(1).sub(mossHere));
      // (Most of it grey-green; the yellow kind in a few places, not everywhere.)
      const xanthoria = smoothstep(float(0.7), float(0.78), spotNoise(spot.mul(1.9).add(5.3))).mul(0.7);
      const lichenAlbedo = mix(vec3(0.28, 0.32, 0.25), vec3(0.38, 0.28, 0.08), xanthoria);
      const lichenLit = lichenAlbedo.mul(skyLight.add(sunOf(e)));
      lit = mix(lit, lichenLit, lichenHere.mul(0.78));
      const snowHere = smoothstep(float(0.35), float(0.82), e.y).mul(uWeather.y).mul(float(0.78).add(onRidge.mul(0.22))).mul(float(1).sub(vGeo.w.mul(0.35)));
      lit = mix(lit, vec3(0.88, 0.91, 0.96).mul(skyLight.add(sunOf(e))), clamp(snowHere, 0, 0.9));
      const seen = world.air ? intoAir(lit, vWoodAt) : lit;
      return vec4(seen, 1);
    })();

  /**
   * The photographs' bark as a share of its own mean colour, to lay over wood that is lit corner by corner: from two sides
   * as close to (`shadeScannedWood`), at the same size and in the same bands, so that it stays where it was. `vRound`: which
   * way the surface faces round its stem (two cosines), the bark's radius and how far along; `vOf`: the species and the
   * tree's number, how far up the tree, how much of a trunk it is, its trunk's radius.
   */
  const barkGrain = (vRound: Vec4, vOf: Vec4, upper?: Float): Vec3 => {
    const kind = floor(vOf.x.add(0.001)), seed = vOf.x.sub(kind).mul(2);
    const sp = uint(kind).mul(SPECIES_ROWS);
    const S4 = speciesR.element(sp.add(4)), S5 = speciesR.element(sp.add(5));
    const up = step(float(0.5), upper ?? smoothstep(S4.z, S4.w, vOf.y));
    const layer = mix(S4.x, S4.y, up), li = int(layer);
    const L0 = layersR.element(uint(layer).mul(2)), L1 = layersR.element(uint(layer).mul(2).add(1));
    const tile = vec2(L0.w, L1.x).mul(mix(S5.y, S5.z, up)).mul(barkSteps(speciesR.element(sp.add(15)).x, vRound.z, vOf.w).main);
    const cu = vRound.x, cw = vRound.y, r = vRound.z, along = vRound.w.negate();
    const hash = (k: Float): Float => sin(k.mul(127.1).add(seed.mul(311.7))).mul(43758.5453).fract().mul(0.75).mul(uStochasticBark);
    const y = along.div(tile.y), half = y.mul(0.5);
    const at0 = hash(floor(half).mul(2)), at1 = hash(floor(half.add(0.5)).mul(2).sub(1));
    const seam = smoothstep(float(0.28), float(0.72), abs(half.fract().mul(2).sub(1))).mul(uStochasticBark);
    const side = (x: Float): Vec3 => mix(barkTex(barkAlbedo, vec2(x.add(at0), y), li).rgb, barkTex(barkAlbedo, vec2(x.add(at1), y), li).rgb, seam);
    const a = side(r.mul(cw).mul(sign(cu)).div(tile.x)), b = side(r.mul(cu).mul(sign(cw)).negate().div(tile.x));
    const wa = pow(abs(cu), float(4)), wb = pow(abs(cw), float(4));
    const photo = mix(b, a, wa.div(max(wa.add(wb), float(1e-4))));
    const old = smoothstep(float(0.006), float(0.055), r), bright = pow(max(photo, vec3(0)), vec3(2.2));
    // (Close to, old bark's relief darkens it by about a fifth and its cracks more: that is laid in here, where it has none.)
    const darkened = (): Vec3 => pow(bright.div(max(L0.xyz, vec3(0.02))), vec3(mix(float(1), float(1.55), old))).mul(mix(float(1), float(0.88), old));
    // (Where the wood under it has that darkening already (`barkMatched`), only the cracks' part, as a stretch about the
    // colour the photograph has some way off: its mean stays what the wood under it is.)
    const stretched = (): Vec3 => max(mix(vec3(1), bright.div(max(L1.yzw, vec3(0.01))), mix(float(1), float(1.55), old)), vec3(0.05));
    return mix(vec3(1), barkMatched ? orPalm(() => speciesR.element(sp.add(7)).w, darkened, stretched()) : darkened(), uBarkOn);
  };

  /** The patches moss grows in, of no pattern: large ones broken by small ones, in the tree's own space (`place`: across twice, then up). */
  const mossPatches = (place: Vec3, seed: Float): { patch: Float; fine: Float; tongues: Float } => {
    const spot = place.add(vec3(seed.mul(17), seed.mul(31), 40));
    const broad = spotNoise(spot.mul(vec3(5, 5, 3.4))), fine = spotNoise(spot.mul(vec3(23, 23, 15)));
    // (It climbs a trunk's foot in tongues: its amount is worked out ring by ring, and ended in a level line.)
    const tongues = smoothstep(float(0.1), float(0.8), place.z.add(spotNoise(spot.mul(vec3(6, 6, 1.6)).add(3.1)).sub(0.5).mul(1.1)));
    return { patch: broad.mul(0.55).add(fine.mul(0.45)).sub(0.5).mul(1.5).add(0.5), fine, tongues };
  };

  /**
   * The same from further off, where a dot is `px` across (m): of patches as small as a dot or two, their mean, and `lost`, how
   * much softer the moss' edge is for those left out. (Each is eight numbers drawn by lot, for a pattern no dot could show.)
   */
  const mossFrom = (place: Vec3, seed: Float, px: Float): ReturnType<typeof mossPatches> & { lost: Float } => {
    const spot = place.add(vec3(seed.mul(17), seed.mul(31), 40)).toConst();
    const large = float(1).sub(smoothstep(float(0.06), float(0.14), px)).toConst(), small = float(1).sub(smoothstep(float(0.015), float(0.035), px)).toConst();
    const broad = float(0.5).toVar(), climb = float(0.5).toVar(), fine = float(0.5).toVar();
    If(large.greaterThan(0), () => {
      broad.assign(mix(float(0.5), spotNoise(spot.mul(vec3(5, 5, 3.4))), large));
      climb.assign(mix(float(0.5), spotNoise(spot.mul(vec3(6, 6, 1.6)).add(3.1)), large));
      If(small.greaterThan(0), () => { fine.assign(mix(float(0.5), spotNoise(spot.mul(vec3(23, 23, 15))), small)); });
    });
    const tongues = smoothstep(float(0.1), float(0.8), place.z.add(climb.sub(0.5).mul(1.1)));
    return { patch: broad.mul(0.55).add(fine.mul(0.45)).sub(0.5).mul(1.5).add(0.5), fine, tongues, lost: float(0.18).sub(large.mul(0.12)).sub(small.mul(0.06)) };
  };

  /** Shared fragment shader for procedural/furrowed bark (`trees-wood-*` and non-scanned `trees-roots`). `grain`: the photographs' in place of its furrows. */
  // (`mossAt`: where the moss is, in the near wood's own patches, in place of the furrows' pattern: its share and its tone. `upperBark`: the upper of its two barks as `vCol` is the lower, and its share.)
  const shadeBasicWood = (vCol: Vec3, vMoss: Vec4, vLichen: Vec4, vBark: Vec3, vPalm: Vec4 | null, vShares: Vec2 | null, grain: ((upper?: Float) => Vec3) | null = null, mossAt: ((bark: Vec3) => Vec2) | null = null, matched = false, upperBark: { colour: Vec3; share: () => Float } | null = null) =>
    Fn(() => {
      if (vShares) handOver(vShares);
      const upper = upperBark ? upperBark.share().toConst() : null;
      const barkHere = upperBark && upper ? mix(vCol, upperBark.colour, upper) : vCol;
      const round = atan(vBark.y, vBark.x);
      const ridge = sin(round.mul(9).add(sin(vBark.z.mul(1.7).add(round.mul(2))).mul(1.4)));
      const barkMix = clamp(uStyle3.z, float(0), float(1));
      const furrowed = mix(float(1), float(real ? 0.85 : 0.68).add(smoothstep(float(-0.4), float(0.7), ridge).mul(real ? 0.20 : 0.42)), barkMix);
      const ofPalm = (vPalm: Vec4): Float => {
        const lattice = sin(round.mul(11).add(vBark.z.mul(9))).mul(sin(round.mul(11).sub(vBark.z.mul(9))));
        const stubs = sin(round.mul(16).add(vBark.z.mul(15))).mul(sin(round.mul(16).sub(vBark.z.mul(15))));
        const rings = sin(vBark.z.mul(48).add(sin(round.mul(3)).mul(0.6)));
        const latticeK = mix(lattice, stubs, vPalm.y);
        const palmPattern = select(vPalm.x.greaterThan(1.5).and(vPalm.y.lessThan(0.5)), float(0.86).add(smoothstep(float(-0.6), float(0.9), rings).mul(0.16)), float(0.7).add(smoothstep(float(-0.2), float(0.5), latticeK).mul(0.38)));
        const ringsPx = fwidth(vBark.z.mul(select(vPalm.x.greaterThan(1.5), float(48 / 6.283), float(15 / 6.283))));
        const ringed = vPalm.x.greaterThan(1.5).and(vPalm.y.lessThan(0.5));
        const fine = float(1).sub(smoothstep(float(0.25), float(0.8), ringsPx)).mul(select(ringed, smoothstep(float(0.06), float(0.2), ringsPx).mul(0.6), float(1)));
        return mix(float(1), palmPattern, max(uStyle3.z, float(0.55)).mul(fine));
      };
      const furrows = vPalm ? select(vPalm.x.greaterThan(0.5), ofPalm(vPalm), furrowed) : furrowed;
      // (Beside wood that is as light as the photograph's, their mean is 1: `barkMatched`.)
      const level = () => furrows.div(mix(float(1), float(FURROWS_MEAN), barkMix));
      const drawn = matched ? (vPalm ? select(vPalm.x.greaterThan(0.5), furrows, level()) : level()) : furrows;
      const patch = sin(round.mul(7).add(vBark.z.mul(4.3))).mul(sin(round.mul(4).sub(vBark.z.mul(6.1)))).mul(0.22).add(sin(vBark.z.mul(19.7).add(round.mul(23))).mul(sin(round.mul(31).sub(vBark.z.mul(27.1)))).mul(0.16)).add(0.5);
      const inFurrow = float(1).sub(smoothstep(float(-0.4), float(0.7), ridge));
      const where = patch.mul(0.6).add(inFurrow.mul(0.4));
      const realMix = smoothstep(float(1).sub(vMoss.w), float(1.18).sub(vMoss.w), where);
      const bark = grain ? grain(upper ?? undefined).toConst() : null, spots = mossAt ? mossAt(bark ?? vec3(1)).toConst() : null;
      const ownCover = () => clamp(mix(smoothstep(float(0.4), float(0.5), vMoss.w), realMix, barkMix), float(0), float(1)), ownTone = () => mix(float(1), patch.mul(0.5).add(0.75), barkMix);
      const palm = matched && !bark && vPalm ? vPalm.x.greaterThan(0.5) : null;
      const cover = spots ? (palm ? select(palm, ownCover(), spots.x) : spots.x) : ownCover();
      const moss = vMoss.xyz.mul(spots ? (palm ? select(palm, ownTone(), spots.y) : spots.y) : ownTone());
      const woodAndMoss = mix(barkHere.mul(bark ?? drawn), moss, cover);
      const lichenPatch = sin(round.mul(11).add(vBark.z.mul(7.3))).mul(cos(round.mul(5).sub(vBark.z.mul(9.1)))).mul(0.28).add(sin(vBark.z.mul(29).add(round.mul(37))).mul(0.22)).add(0.5);
      const lichenHere = smoothstep(float(1.02).sub(vLichen.w.mul(0.7)), float(1.16).sub(vLichen.w.mul(0.7)), lichenPatch).mul(smoothstep(float(0.0), float(0.75), ridge)).mul(float(1).sub(cover));
      return vec4(mix(woodAndMoss, vLichen.xyz, lichenHere.mul(0.75)), 1);
    })();

  // (A Cambium tree's thin branches are ribbons at middle distance too: geometry.ts `TierShape.lean`.)
  const midRibbons = grown.some((tree) => tree.cambium);
  /** The wood of tier `t`, drawn for the trees on list `list` (or split foot lists with `withFoot = true`). */
  const woodMaterial = (t: number, list: number | UInt = t, withFoot = false) => {
    const ribbons = t === 0 || (t === 1 && midRibbons);
    // (The near wood's lists are its depths, one tier.)
    // (Nor is the middle tier's thinnest wood a tier: which it is need be asked only where the far trees keep their wood.)
    const tier = t === 1 && farWood && typeof list !== "number" ? select(list.equal(uint(MID_THIN_LIST)), uint(1), list) : t;
    const m = new THREE.MeshBasicNodeMaterial({ side: ribbons ? THREE.DoubleSide : THREE.FrontSide, fog: sceneFog });
    const aRadial = attribute<"vec4">("aRadial", "vec4");
    const aLimb = attribute<"vec4">("aLimb", "vec4");
    const aWood = attribute<"vec4">("aWood", "vec4");
    const aBone = attribute<"vec2">("aBone", "vec2");
    const aAxis = attribute<"vec3">("aAxis", "vec3");
    // (Which way the surface faces: out from the centre line, tipped where the wood swells, at a collar or a buttress.)
    const aNormal = attribute<"vec3">("aNormal", "vec3");
    const T = treeOf(t, aLimb.w, list);
    const fit = fitOf(T);
    const centre = fit.point(positionGeometry);
    const bw = boneWindVariant(T, positionGeometry, aBone);
    const rotVec = makeRotVec3Gpu(bw.omegaHere);
    const movedRaw = fit.point(positionGeometry.add(bw.dispVar));
    const ribbon = ribbons ? float(1).sub(step(float(0.25), dot(aNormal, aNormal))) : float(0);
    const isProcRoot = t === 0 ? step(aLimb.y, float(-1.5)) : float(0);
    const ownRootsHere = T.r5.y.sub(step(float(1.5), T.r5.y).mul(2));
    const hideProcRoot = t === 0 ? isProcRoot.mul(float(1).sub(ownRootsHere)) : float(0);
    const isMainStem = float(1).sub(step(float(0.5), aWood.y)).mul(float(1).sub(isProcRoot));
    const isStumpTree = t <= 1 ? select(T.r5.z.greaterThan(0.5).and(T.r5.z.lessThan(1.5)), float(1), float(0)) : float(0);
    const hasFoot = t === 0 && withFoot;
    const isExplicitFoot = hasFoot ? step(float(1.5), T.r5.z) : float(0);
    const footOff = hasFoot ? uint(T.r5.w) : uint(0);
    const stumpMain = t <= 1 ? isStumpTree.mul(isMainStem) : float(0);
    const yHold = max(float(RAILE_BH), T.r1.y);
    const radFitted = fit.radial(rotVec(aRadial.xyz));
    const radHorizLen = length(vec2(radFitted.x, radFitted.z));
    const radLen = max(length(radFitted), float(1e-4));
    const stumpCapOk = t <= 1
      ? smoothstep(float(0.05), float(0.25), radHorizLen)
          .mul(float(1).sub(smoothstep(float(0.35), float(0.55), abs(radFitted.y).div(radLen))))
          .mul(float(1).sub(ribbon))
      : float(0);
    const stumpPin = stumpMain.mul(float(1).sub(smoothstep(yHold, yHold.add(0.4), centre.y))).mul(stumpCapOk);
    const moved = mix(movedRaw, vec3(0, movedRaw.y, 0), stumpPin);
    const atCentre = toWorld(T, moved);
    const restCentreWorld = toWorld(T, centre);
    // (A fine twig is a ribbon (geometry.ts `ribbonRing`, no normal): turned to the eye, square to the wood as
    // fitted, its two sides out along that. Lit as a round twig is: facing the eye in its middle, and half
    // way out to its sides at its edges.)
    const eyeT = normalize(dirToTree(T, cameraPosition.sub(atCentre)));
    const axisT = fit.point(positionGeometry.add(rotVec(aAxis).mul(0.05))).sub(centre);
    const across = cross(axisT, eyeT);
    const side = across.div(max(length(across), float(1e-6)));
    const radialBase = ribbons ? mix(radFitted, side.mul(aRadial.x), ribbon) : radFitted;
    const radialDirBase = ribbons ? mix(normalize(radFitted), normalize(side.mul(sign(aRadial.x)).add(eyeT.mul(0.01))), ribbon) : normalize(radFitted);
    const rotNormal = fit.radial(rotVec(aNormal));
    const facingBase = ribbons ? mix(rotNormal, normalize(side.mul(sign(aRadial.x)).add(eyeT)), ribbon) : rotNormal;

    // (A palm's stem in places wears not its bark but leaf bases: a pineapple cut's trimmed ones, or old boots; `4` = bleached dead stub.)
    const deadStub = step(float(3.5), aWood.w);
    const special = step(float(1.5), aWood.w).mul(float(1).sub(deadStub));
    const boots = step(float(2.5), aWood.w).mul(float(1).sub(deadStub));

    // Raile (1982) trunk-foot envelope when `stump` is set on this tree (`T.r5.z` in `(0.5, 1.5)`).
    const r0 = aRadial.w.mul(fit.wood);
    const radStump = normalize(vec3(radFitted.x, float(0), radFitted.z).add(vec3(1e-6, 0, 0)));
    const angleStump = atan(radStump.z, radStump.x);
    const hRaw = centre.y;
    const hc = clamp(hRaw, float(0), float(RAILE_BH));
    const rEnv = T.r1.w.mul(float(1).add(T.r5.x.mul(float(RAILE_BH).sub(hc)).div(hc.add(float(RAILE_FOOT)))));
    const stumpPhase = T.r2.w.mul(Math.PI * 2);
    const stumpWave = float(0.5).add(sin(angleStump.mul(5).add(stumpPhase)).mul(0.35)).add(sin(angleStump.mul(7).sub(stumpPhase.mul(1.7))).mul(0.15));
    const fadeB = clamp(T.r5.x.div(0.05), float(0), float(1));
    const uH = float(1).sub(hc.div(float(RAILE_BH)));
    const stumpFade = select(hRaw.lessThan(float(RAILE_BH)), uH.mul(uH).mul(fadeB), float(0));
    const fluteInset = min(rEnv.mul(0.25), float(STUMP_FLUTE_MIN_INSET).add(stumpWave.mul(STUMP_FLUTE_SPAN_INSET)).mul(stumpFade));
    const rFluted = max(rEnv.sub(fluteInset), float(0.002));
    const drDh = select(
      hRaw.greaterThan(float(0)).and(hRaw.lessThan(float(RAILE_BH))),
      T.r1.w.negate().mul(float(RAILE_BH + RAILE_FOOT).mul(T.r5.x)).div(hc.add(float(RAILE_FOOT)).pow(float(2))),
      float(0),
    );
    const rAboveBh = select(special.greaterThan(0.5), max(T.r1.w, r0), T.r1.w);
    const rTarget = select(hRaw.lessThanEqual(float(RAILE_BH)), rFluted, rAboveBh);
    const stumpRegion = stumpMain.mul(float(1).sub(smoothstep(yHold, yHold.add(max(float(0.4), T.r1.x.sub(yHold).mul(0.25))), hRaw))).mul(stumpCapOk);

    // Exact `TreeFoot` evaluation (`treesR` packed data) for near-tier lower stem rings (`hRaw < 2.65`, `footOff > 0`).
    const footActive = hasFoot
      ? footOff
          .greaterThan(uint(0))
          .and(isMainStem.greaterThan(0.5))
          .and(ribbon.lessThan(0.5))
          .and(isStumpTree.lessThan(0.5))
          .and(hRaw.lessThan(float(2.65)))
      : uint(0).greaterThan(uint(1));
    const radWorldXZ = hasFoot ? dirToWorld(T, vec3(aRadial.x.mul(T.r3.z), float(0), aRadial.z)) : vec3(1, 0, 0);
    const uHoriz = hasFoot ? normalize(vec2(radWorldXZ.x, radWorldXZ.z).add(vec2(1e-6, 0))) : vec2(1, 0);
    const wantStem = hasFoot ? uint(clamp(floor(aWood.y.negate().add(0.5)), float(0), float(15))) : uint(0);
    const footRes = hasFoot
      ? ((evalTreeFootFn(select(footActive, footOff, uint(0)), wantStem, radWorldXZ.x, radWorldXZ.z, hRaw) as unknown as THREE.Node<"mat3">).toConst() as unknown as {
          element: (c: number) => Vec3;
        })
      : null;
    const fPos = footRes ? vec3(footRes.element(0)) : vec3(0, 0, 0);
    const nFootWorld = footRes ? vec3(footRes.element(1)) : vec3(0, 1, 0);
    const fMeta = footRes ? vec3(footRes.element(2)) : vec3(0, 0, 0);
    const radialAxisDot = hasFoot ? abs(dot(normalize(aRadial.xyz.add(vec3(1e-6, 0, 0))), normalize(aAxis.add(vec3(0, 1e-6, 0))))) : float(0);
    const footCapOk = hasFoot ? float(1).sub(smoothstep(float(0.65), float(0.85), radialAxisDot)).mul(float(1).sub(ribbon)) : float(0);
    const varFade = hasFoot ? float(1).sub(smoothstep(float(2.40), float(2.55), positionGeometry.y)) : float(0);
    const footBlendSpan = max(float(0.55), min(float(1.1), T.r1.x.sub(fMeta.x).mul(0.28)));
    const footW = hasFoot ? select(footActive, float(1).sub(smoothstep(fMeta.x, fMeta.x.add(footBlendSpan), hRaw)).mul(footCapOk).mul(varFade), float(0)) : float(0);

    const rVar = mix(r0, rTarget, stumpRegion);
    const rEff = hasFoot ? mix(rVar, fPos.z, footW) : rVar;
    const radial = mix(radialBase, radStump, stumpRegion);
    const radialDir = mix(radialDirBase, radStump, stumpRegion);
    const facingStump = normalize(mix(facingBase, normalize(radStump.sub(vec3(0, drDh, 0))), stumpRegion));

    // (A thin ribbon of the middle tier is built stouter than its wood, and says how much of its radius is not its own. Its bark goes
    // by its own: a birch's hanging shoots, brown as they are thin, were pale as its limbs from where the middle tier starts.)
    const thinRibbons = real && ribbons && t === 1;
    const thick = thinRibbons ? rEff.mul(float(1).sub(aRadial.y.mul(ribbon))) : rEff;
    // (Default width fade. Near ribbons get a coverage filter below, where the colour pass has samples for it.)
    const distFromCam = length(cameraPosition.sub(atCentre));
    const pxAcross = rEff.mul(2).mul(uPxPerM).div(max(distFromCam, float(0.1)));
    // (A pine drawn with cushion cards keeps its shoots inside its cushions: its wood thinner than CUSHION_TWIG
    // is not drawn, which crossed over them as sticks; its limbs, the dark fan under its canopy, are.)
    // As a walker approaches, the physical fascicles reveal the wood they grow
    // from. Keep that continuation all the way to the shoot, even below 4 mm.
    const hideTwigs = closeFoliage && t === 0
      ? shootFade(aLimb.w, length(cameraPosition.sub(atCentre))).max(float(1).sub(uDrawClose))
      : float(1);
    // Native twigs and bare inspection both need their supporting wood.
    // Only the card renderer hides the wood inside a cushion.
    const inCushion = scanned && !activeCambiumTwigs ? hideTwigs.mul(uDrawLeaves).mul(T.srow(8).x).mul(step(float(0.5), aWood.y)).mul(float(1).sub(smoothstep(float(CUSHION_TWIG[0]), float(CUSHION_TWIG[1]), rEff))) : float(0);
    const keepFootOrStump = hasFoot ? stumpRegion.greaterThan(0.5).or(footW.greaterThan(0.01)) : stumpRegion.greaterThan(0.5);
    const thin = select(keepFootOrStump, float(1), smoothstep(float(KEEP_THIN[0]), float(KEEP_THIN[1]), pxAcross).mul(float(1).sub(inCushion)));
    let keepThin = thinRibbons ? thin.mul(max(thick.div(max(rEff, float(1e-5))), min(float(1), float(MID_RIBBON_PX).div(max(pxAcross, float(1e-4)))))) : thin;
    let vShares: Vec2;
    if (t === 0 && !withFoot) {
      // Give subpixel ribbons a one-pixel raster radius, blending back to
      // the normal geometry around one pixel across. Keep the original
      // diameter for coverage and bound the expansion near zero radius.
      const width = pxAcross.mul(abs(aRadial.x));
      const filter = ribbon.mul(uRibbonAA).mul(float(1).sub(smoothstep(float(0.55), float(1.1), width)));
      const expand = clamp(float(2).div(max(width, float(1e-4))), 1, 24);
      const noMsaaRibbon = ribbon.mul(float(1).sub(uRibbonAA));
      const keepNoMsaa = smoothstep(float(0.36), float(0.58), pxAcross);
      const boostNoMsaa = clamp(float(0.95).div(max(width, float(1e-4))), float(1.0), float(2.2));
      const thinBase = mix(thin, keepNoMsaa.mul(mix(float(1.0), boostNoMsaa, float(1).sub(smoothstep(float(0.75), float(1.25), width)))), noMsaaRibbon);
      keepThin = mix(thinBase, expand, filter);

      // Pack signed distance and diameter in the spare handover channels.
      // Unfiltered surfaces use (0, 1), giving full sample coverage.
      const fade = smoothstep(float(BARE_RIBBON_FADE[0]), float(BARE_RIBBON_FADE[1]), pxAcross);
      // Four-sample coverage overestimates thin lines in projection.
      // Calibrated against a 3x supersampled, unfaded wood mask.
      const diameter = mix(float(1), width.mul(fade).mul(0.85), filter);
      const profile = varying(vec4(sharesFor(tier, T), sign(aRadial.x).mul(filter), diameter), "vWoodShares");
      vShares = profile.xy;
      // Length of the intersection of the projected strip and a unit
      // pixel, resolved by MSAA without sorting or a second draw.
      const overlap = profile.w.add(1).mul(0.5).sub(abs(profile.z));
      m.alphaToCoverage = true;
      m.opacityNode = clamp(min(profile.w, overlap), 0, 1);
    } else {
      if (t > 0 && activeCambiumTwigs) {
        // Keep Cambium trunks (and lower farWood scaffold boles) visible through the `farMode: "leaves"`
        // distance band (150..420 m) where sub-pixel cylinders would otherwise shrink to 0 under `KEEP_THIN`
        // and drop between pixel centers before far impostors take over. Gated on `uLeafBand.x > 0.5`,
        // `!shadowPass`, distance past `uLeafBand.y`, and below the upper crown tip (`< 0.84 * height`) so
        // near/mid trees, mid-distance Overlook branches, bare winter tips, shadow cascades, and
        // non-`leaves` modes stay untouched.
        const isFarTier = typeof tier === "number" ? float(tier === 2 ? 1 : 0) : select(tier.equal(uint(2)), float(1), float(0));
        const farDistMask = smoothstep(uLeafBand.y, uLeafBand.z.mul(1.8), distFromCam);
        const boleHeightMask = smoothstep(T.vrow0.x.mul(0.84), T.vrow0.x.mul(0.58), positionGeometry.y);
        const trunkOrFarScaffold = max(isMainStem, isFarTier.mul(0.6)).mul(farDistMask).mul(boleHeightMask);
        const farTrunkMask = select(
          uLeafBand.x.greaterThan(0.5).and(uShadowPass.lessThan(0.5)).and(ribbon.lessThan(0.5)),
          trunkOrFarScaffold,
          float(0),
        );
        const farKeep = smoothstep(float(0.10), float(0.24), pxAcross);
        const farFloor = clamp(float(1.35).div(max(pxAcross, float(1e-4))), float(1.0), float(3.2)).mul(farKeep);
        keepThin = mix(thin, farFloor, farTrunkMask);
      }
      vShares = varying(sharesFor(tier, T), "vWoodShares");
    }
    const surface = moved.add(radial.mul(rVar.mul(keepThin)));
    const atVarRaw = toWorld(T, surface);
    const windDelta = atCentre.sub(restCentreWorld);
    const windScale = hasFoot ? select(isExplicitFoot.greaterThan(0.5), float(0), smoothstep(float(0), float(0.08), max(hRaw, float(0)))) : float(0);
    const atFootWorld = hasFoot
      ? vec3(T.r0.x.add(fPos.x).add(uHoriz.x.mul(fPos.z)), T.r0.y.add(hRaw), T.r0.z.add(fPos.y).add(uHoriz.y.mul(fPos.z))).add(windDelta.mul(windScale))
      : atVarRaw;
    const atRaw = hasFoot ? mix(atVarRaw, atFootWorld, footW) : atVarRaw;
    // (The ground it was grown on: level, or its slope's plane. Its base runs down to that, and is draped by what is left.)
    const grownOn = sloping ? (() => {
      const at = dirToTree(T, atRaw.sub(T.r0.xyz)), fall = variantsR.element(uint(slopeAt).add(uint(T.r3.w.add(0.5))));
      return T.r0.y.add(at.x.mul(T.r3.z).mul(fall.x).add(at.z.mul(fall.y)).mul(fit.trunkUp.div(fit.across)));
    })() : T.r0.y;
    const groundY = t === 0 && world.ground ? world.ground(vec2(atRaw.x, atRaw.z)) : grownOn;
    const groundDelta = clamp(groundY.sub(grownOn), float(-3.5), float(3.5));
    const flareTop = max(T.r1.y.mul(0.55), float(1.35));
    const drapeSuppress = max(stumpMain, select(isExplicitFoot.greaterThan(0.5), footW, float(0)));
    const drape = t === 0 && world.ground ? float(1).sub(smoothstep(float(0.22), flareTop, max(surface.y, float(0)))).mul(float(1).sub(drapeSuppress)) : float(0);
    const atDrape = t === 0 && world.ground ? vec3(atRaw.x, atRaw.y.add(groundDelta.mul(drape)), atRaw.z) : atRaw;
    const rotAxisY = t === 0 ? fit.radial(rotVec(aAxis)).y : float(0);
    const weepWoodK = t === 0 ? ribbon.mul(smoothstep(float(-0.35), float(-0.75), rotAxisY)) : float(0);
    const wDirWood = normalize(vec3(uWind.x, float(0), uWind.y).add(vec3(1e-4, 0, 0)));
    const woodWave = wDirWood.mul(
      sin(uTime.mul(4.4).sub(positionGeometry.y.mul(1.9)).add(T.r2.w.mul(12.0)))
        .mul(0.045)
        .mul(clamp(uWind.z.div(8.0), float(0), float(1.4)))
        .mul(weepWoodK),
    );
    const at = select(hideProcRoot.greaterThan(0.5), vec3(T.r0.x, T.r0.y.sub(1), T.r0.z), atDrape.add(woodWave));
    const aboveGround = max(at.y.sub(groundY), float(0));
    const nWorld = normalize(mix(dirToWorld(T, facingStump), nFootWorld, footW));
    const facing = normalize(mix(facingStump, dirToTree(T, nFootWorld), footW));
    const radialDirWorld = normalize(mix(dirToWorld(T, radialDir), vec3(uHoriz.x, float(0), uHoriz.y), footW));
    const C = crownAt(T, at, nWorld, dot(positionGeometry, vec3(0.731, 1.37, 0.513)).fract());
    const bark = T.srow(1);
    // (Paler up the trunk where the species' bark is: a eucalyptus's, a plane's.)
    const pale = bark.w.mul(smoothstep(float(0.05), float(0.5), surface.y.div(T.r1.x)));
    const twigPigment = T.srow(10);
    const twig = twigBarkShare(thick, twigPigment);
    // (Fresh trimmed bases #b8a27a, old boots #8a6f52: MORPHOLOGY.md.)
    const basesCol = mix(vec3(0.48, 0.37, 0.2), vec3(0.25, 0.16, 0.085), boots);
    // (Realistic, its foot's own colour and, up the stem, its upper bark's, where it has them, as its photographs
    // are close to: a Scots pine's copper does not turn grey-brown when it passes from near to mid, nor a birch's
    // black foot white.)
    let barkCol: Vec3 = mix(bark.xyz, vec3(0.42, 0.4, 0.35), pale.mul(0.7));
    /** Lit and coloured as the near wood comes to (`barkMatched`), and how high its bark's lit parts stand. */
    const matched = barkMatched && t > 0;
    let barkHigh: Float = float(0.6);
    /** The upper of its two barks, where each dot has its own: `barkCol` and `barkHigh` are then the lower's. */
    let upperOf: { colour: Vec3; height: Float } | null = null;
    const paled = barkCol;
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
      if (plainPhotoBark && t > 0) barkCol = farBark(S4w, along, barkCol);
    }
    if (matched) {
      const was = barkCol, afar = (share?: Float) => barkAfar(T.srow, surface.y.div(max(T.r1.x, float(0.01))), paled, share);
      const far = afar(twoBarks ? float(0) : undefined);
      barkCol = orPalm(() => T.srow(7).w, () => was, far.colour);
      barkHigh = far.height;
      if (twoBarks) {
        const upper = afar(float(1));
        upperOf = { colour: orPalm(() => T.srow(7).w, () => was, upper.colour), height: upper.height };
      }
    }
    const albedoOf = (bark: Vec3): Vec3 =>
      mix(mix(mix(bark, twigBarkColor(twigPigment, bark), twig.mul(TWIG_FULL)), basesCol, special), vec3(0.45, 0.43, 0.39), deadStub).mul(barkTone(T)).mul(float(0.9).add(aWood.z.mul(0.2)));
    const albedo = albedoOf(barkCol);
    const low = float(1).sub(smoothstep(float(0.1), float(1.6), aboveGround));
    const grooveOld = smoothstep(float(0.99), float(0.91), length(aRadial.xyz)).mul(low).mul(float(1).sub(ribbon));
    const grooveStump = float(1).sub(stumpWave).mul(0.6).mul(low).mul(fadeB).mul(float(1).sub(ribbon));
    const grooveFoot = clamp(fMeta.y.sub(fPos.z).div(max(fMeta.y.mul(0.08), float(1e-3))), float(0), float(1)).mul(low).mul(float(1).sub(ribbon));
    const groove = mix(mix(grooveOld, grooveStump, stumpRegion), grooveFoot, footW);
    // (Darker at its foot, in the grass and its own shade, with warm sky/ground-bounce fill so shaded bark keeps grain relief.)
    const collar = mix(float(0.80), float(1), smoothstep(float(0), float(0.28), aboveGround));
    const foot = mix(float(0.82), float(1), smoothstep(float(0), float(1.1), aboveGround)).mul(collar).mul(float(1).sub(groove.mul(0.24)));
    // (A trunk stands upright: half of what it sees is the open side of the wood, however closed the crown is over it.)
    const woodSky = activeCambiumTwigs ? mix(float(0.36), float(1), C.sky) : max(C.sky, float(real ? 0.18 : 0.45));
    const bounceVis = clamp(C.cloud.mul(C.sunIn), float(0), float(1));
    const groundBounceBase = mix(uShadeTint, uSunTint, float(0.42).mul(bounceVis))
      .mul(mix(float(0.06), float(0.16), bounceVis).add(clamp(nWorld.y.negate(), float(0), float(1)).mul(0.10)))
      .mul(foot);
    // (Past the near tier the bark has no relief of its own to darken it and asked nothing of the host's shadows, so a trunk
    // jumped in brightness where the one gives way to the other, and the hand-over showed as speckle.)
    const plain = activeCambiumTwigs && t > 0;
    const woodSunFar = plain && world.woodSun ? mix(float(0.22), float(1), world.woodSun(at, nWorld)) : float(1);
    // (Nor asked the tree's own box of light, which the near tier reads dot by dot (`shadeScannedWood`): so its limbs were
    // as bright among the leaves as the trunk below them. Here it is read corner by corner.)
    const ownBox = plain && cambiumVolBoxR
      ? (() => {
          const sunT = dirToTree(T, uSun);
          return sampleCambiumVol(uint(T.r3.w.add(0.5)), positionGeometry.add(aRadial.xyz.mul(aRadial.w)), cbSunWeightsNode(normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z))));
        })()
      : null;
    const inBox = ownBox ? mix(float(1), branchSky(ownBox.volSky, ownBox.crownDepth), ownBox.hasVol) : null;
    const boxSun = ownBox ? ownWoodSun(ownBox) : float(1);
    const mixedLight = (): Vec3 => mix(uShadeTint.mul(underCrown(woodSky)).mul(woodSky).mul(inBox ? inBox.mul(TWIG_BARK_SHADE) : float(plain ? 0.74 : 1)), uSunTint, sunOn(C, nWorld, float(0.24)).mul(woodSunFar).mul(boxSun)).mul(foot).add(groundBounceBase).mul(float(1).sub(uWeather.x.mul(0.26)));
    // (The near wood's light, term for term, with its relief's part at its mean. The sun is added to the sky's light: laid over
    // it, it left out of the lit side what the sky gives, a tenth of its light and more. The sky is kept out of the bark's
    // cracks as far as that bark has them, a birch's hardly and a spruce's by a third, where one share did for all.)
    const nearLight = (): { of: (high: Float) => Vec3; sheen: Vec3 } => {
      const sun = sunOn(C, nWorld, float(0.2)).mul(woodSunFar).mul(boxSun);
      const seen = woodSky.mul(foot);
      const lit = clamp(C.cloud.mul(C.sunIn).mul(world.woodSun ? woodSunFar.sub(0.22).div(0.78) : float(1)), float(0), float(1));
      const bounce = mix(uShadeTint, uSunTint, float(0.42).mul(lit)).mul(mix(float(0.06), float(0.16), lit).add(clamp(nWorld.y.negate(), float(0), float(1)).mul(0.10))).mul(foot);
      const old = smoothstep(float(0.006), float(0.055), thick);
      const sky = uShadeTint.mul(underCrown(seen)).mul(seen).mul(inBox ?? float(1)).toConst();
      // (Worked out once for the two barks of a tree, which differ in how much of the sky they keep.)
      const rest = bounce.add(uSunTint.mul(foot).mul(sun)).toConst(), dry = float(1).sub(uWeather.x.mul(0.3));
      const half = normalize(uSun.add(normalize(cameraPosition.sub(at))));
      // (Its sheen is the sun's own colour however dark the bark is: a tenth of what a black alder's trunk shows.)
      const sheen = pow(max(dot(nWorld, half), float(0)), float(14)).mul(0.045).mul(uBarkOn).mul(woodSunFar).mul(boxSun).mul(C.sunIn).mul(C.cloud).mul(foot);
      return { of: (high) => sky.mul(barkShade(high, old)).add(rest).mul(dry), sheen: uSunTint.mul(sheen) };
    };
    const own = matched ? nearLight() : null;
    const light = own ? orPalm(() => T.srow(7).w, mixedLight, own.of(barkHigh)) : mixedLight();
    // (A ribbon's snow lies along its upper side alone, close to: worked out at its two edges, it lay half way down it. So
    // it has the mean of five places across it: a limb as round as the near wood draws it, a twig as flat. Where snow lies at all.)
    const snowAcross = (lies: Float, wide: Float): Float =>
      Fn(() => {
        const got = lies.toVar(), share = wide.toVar(), flat = twig.toVar(), sideUp = dirToWorld(T, side).y.toVar(), eyeUp = dirToWorld(T, eyeT).y.toVar();
        If(uWeather.y.greaterThan(0), () => {
          const over = [-0.8, -0.4, 0, 0.4, 0.8].map((x) => {
            const front = mix(float(Math.sqrt(1 - x * x)), float(1), flat);
            return smoothstep(float(0.35), float(0.82), sideUp.mul(x).add(eyeUp.mul(front)).div(sqrt(front.mul(front).add(x * x))));
          });
          got.assign(mix(got, over.reduce((sum, one) => sum.add(one)).div(over.length), share));
        });
        return got;
      })() as Float;
    const snowLies = smoothstep(float(0.35), float(0.82), nWorld.y);
    const barkSnow = (matched && ribbons ? snowAcross(snowLies, orPalm(() => T.srow(7).w, () => float(0), ribbon)) : snowLies).mul(uWeather.y).mul(float(1).sub(twig.mul(0.45))).mul(0.85);
    const litBark = mix(albedo, vec3(0.88, 0.91, 0.96), barkSnow).mul(light);
    const sheen = own ? orPalm(() => T.srow(7).w, () => vec3(0), own.sheen) : null;
    const col = sheen ? litBark.add(sheen) : litBark;
    const colUpper = upperOf && sheen
      ? mix(albedoOf(upperOf.colour), vec3(0.88, 0.91, 0.96), barkSnow).mul(orPalm(() => T.srow(7).w, mixedLight, own!.of(upperOf.height))).add(sheen)
      : null;
    // (Moss: where the wood faces up and holds the wet, on a limb's top; low on the trunk, and in the grooves
    // between its buttresses, where its surface swells less than round (aRadial shorter than 1); more on its
    // side away from the sun. None on twigs. As much as the style and the species' bark take.)
    const facesUp = smoothstep(float(0.3), float(0.85), nWorld.y);
    const away = smoothstep(float(0.2), float(-0.6), dot(normalize(vec2(nWorld.x, nWorld.z).add(vec2(1e-4, 0))), normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)))));
    const collarMoss = float(1).sub(smoothstep(float(0.05), float(0.35), aboveGround)).mul(0.22).mul(float(1).sub(ribbon));
    const mossAmount = clamp(facesUp.mul(mix(float(0.45), float(1), away)).add(low.mul(mix(float(0.3), float(1), away)).mul(0.75)).add(groove.mul(0.8)).add(collarMoss), 0, 1)
      .mul(smoothstep(float(0.025), float(0.07), thick))
      .mul(uThrough.w.mul(T.srow(3).w).mul(1.6))
      .mul(float(1).sub(deadStub.mul(0.85)));
    // (A painter's moss a soft yellow-green; a real one darker, olive.)
    const mossAlbedo = mix(vec3(0.2, 0.3, 0.06), vec3(0.075, 0.1, 0.028), clamp(uStyle3.z, float(0), float(1)));
    // Seam-free bark-furrow radial vertex displacement on close scanned trunks & buttressed feet (`t === 0`),
    // using the exact dual-axis wrap UVs & stochastic band hashing as `shadeScannedWood`.
    let scannedFrame: {
      uDir: Vec3;
      dDir: Vec3;
      upper: Float;
      barkShare: Float;
      rBark: Float;
      alongW: Float;
    } | null = null;
    let atOut = at;
    let dispEarly: THREE.Node | null = null;
    if (scanned && t === 0) {
      const aFrame = attribute<"vec3">("aFrame", "vec3");
      // (Directions out of the tree's frame, fitted as its normals are.)
      const toW = (v: Vec3): Vec3 => dirToWorld(T, normalize(fit.radial(v)));
      const uDir = toW(rotVec(aFrame));
      const dDir = toW(rotVec(aAxis));
      const upper = surface.y.div(max(T.r1.x, float(0.01)));
      const barkShareRaw = select(aWood.w.greaterThan(0.001).and(aWood.w.lessThan(1.001)), aWood.w, float(1));
      const barkShare = mix(barkShareRaw, clamp(T.r1.w.div(max(rEff, float(1e-4))), float(0.2), float(1)), max(stumpRegion, footW));
      const rBark = rEff.mul(keepThin).mul(barkShare);
      const alongW = aWood.x.mul(fit.trunkUp);
      scannedFrame = { uDir, dDir, upper, barkShare, rBark, alongW };

      const S4v = T.srow(4);
      const S5v = T.srow(5);
      const upV = smoothstep(S4v.z, S4v.w, upper);
      const layerSeamFade = select(
        abs(S4v.y.sub(S4v.x)).greaterThan(0.5),
        smoothstep(float(0.0), float(0.18), abs(upV.sub(0.5))),
        float(1),
      );
      // (No relief of its own where one size of bark gives way to the next.)
      const sizeV = barkSteps(T.srow(15).x, rBark, T.r1.w);
      const scaleSeamFade = select(abs(sizeV.other.sub(sizeV.main)).greaterThan(0.02), float(1).sub(smoothstep(float(0.2), float(0.8), sizeV.both)), float(1));
      const dispMask = uBarkOn
        .mul(select(uShadowPass.greaterThan(0.5), float(0), float(1)))
        .mul(smoothstep(float(0.12), float(0.32), rEff))
        .mul(float(1).sub(ribbon))
        .mul(float(1).sub(special))
        .mul(float(1).sub(deadStub))
        .mul(float(1).sub(hideProcRoot))
        .mul(smoothstep(float(-0.02), float(0.01), aWood.w))
        .mul(float(1).sub(smoothstep(float(20.0), float(38.0), length(cameraPosition.sub(at)))))
        .mul(mix(float(0.35), float(1.0), T.srow(3).w))
        .mul(clamp(uStyle3.z, float(0), float(1.5)))
        .mul(layerSeamFade)
        .mul(scaleSeamFade)
        .mul(mix(float(1.0), float(0.60), smoothstep(float(2.55), float(4.0), positionGeometry.y)));

      const dispOffset = (
        Fn(() => {
          const off = float(0).toVar();
          If(dispMask.greaterThan(0.001), () => {
            const dV = normalize(dDir);
            const uV = normalize(uDir.sub(dV.mul(dot(uDir, dV))));
            const wV = cross(dV, uV);
            const cuV = dot(radialDirWorld, uV);
            const cwV = dot(radialDirWorld, wV);
            const saV = select(cuV.lessThan(0), float(-1), float(1));
            const sbV = select(cwV.lessThan(0), float(-1), float(1));
            const layerV = select(upV.greaterThan(0.5), S4v.y, S4v.x);
            const tileBaseV = (uLayerTiles.element(uint(layerV)) as unknown as Vec4).xy;
            const tileV = tileBaseV.mul(mix(S5v.y, S5v.z, upV)).mul(sizeV.main);
            const baseAV = vec2(rBark.mul(cwV).mul(saV), alongW.negate()).div(tileV);
            const baseBV = vec2(rBark.mul(cuV).mul(sbV).negate(), alongW.negate()).div(tileV);
            const treeSeedV = clamp(T.r2.w, float(0.01), float(0.99));
            const halfYV = baseAV.y.mul(0.5);
            const band0V = floor(halfYV).mul(2);
            const band1V = floor(halfYV.add(0.5)).mul(2).sub(1);
            const hashV = (k: Float): Float => sin(k.mul(127.1).add(treeSeedV.mul(311.7))).mul(43758.5453).fract();
            const off0V = vec2(hashV(band0V).mul(0.75).mul(uStochasticBark), float(0));
            const off1V = vec2(hashV(band1V).mul(0.75).mul(uStochasticBark), float(0));
            const tBlendV = abs(halfYV.fract().mul(2).sub(1));
            const seamBlendV = smoothstep(float(0.28), float(0.72), tBlendV).mul(uStochasticBark);
            const liV = int(layerV);
            const mipV = mix(float(0.45), float(1.35), smoothstep(float(2.2), float(3.2), positionGeometry.y));
            const hA0 = barkTexLod(barkNormal, baseAV.add(off0V), liV, mipV).b;
            const hA1 = barkTexLod(barkNormal, baseAV.add(off1V), liV, mipV).b;
            const hB0 = barkTexLod(barkNormal, baseBV.add(off0V), liV, mipV).b;
            const hB1 = barkTexLod(barkNormal, baseBV.add(off1V), liV, mipV).b;
            const hAV = mix(hA0, hA1, seamBlendV);
            const hBV = mix(hB0, hB1, seamBlendV);
            const wAV = pow(abs(cuV), float(4));
            const wBV = pow(abs(cwV), float(4));
            const barkHV = hAV.mul(wAV).add(hBV.mul(wBV)).div(max(wAV.add(wBV), float(1e-4)));
            const dispAmp = min(rEff.mul(0.095), float(0.052)).mul(dispMask);
            off.assign(barkHV.sub(0.5).mul(dispAmp));
          });
          return off;
        })() as Float
      ).toConst();
      dispEarly = dispOffset as unknown as THREE.Node;
      atOut = at.add(radialDirWorld.mul(dispOffset));
    }
    m.positionNode = hoisted(T, atOut, [bw.early, ...(footRes ? [footRes as unknown as THREE.Node] : []), ...(dispEarly ? [dispEarly] : [])]);
    // (The photographs' bark, close to: wrapped round the wood and lit pixel by pixel. Further off, and until
    // the photographs come, the bark is drawn as without them.)
    if (scanned && t === 0 && scannedFrame) {
      const vE = varying(nWorld, "vWoodE");
      // (A ribbon's sides both point along it, and the photograph wrapped round it was drawn out across: it is wrapped
      // by the way it faces, as the round twig it stands for is.)
      const vR = varying(normalize(mix(radialDirWorld, nWorld, ribbon)), "vWoodR");
      const vU = varying(scannedFrame.uDir, "vWoodU");
      const vD = varying(scannedFrame.dDir, "vWoodD");
      const vGeo = varying(vec4(scannedFrame.rBark, scannedFrame.alongW, scannedFrame.upper, twig), "vWoodGeo");
      const vLight = varying(vec4(woodSky.mul(foot), C.sunIn.mul(C.cloud), foot, pale), "vWoodLight");
      const vWoodAt = varying(atOut, "vWoodWorldAt");
      const vInfo = varying(
        vec4(T.vrow1.z.add(clamp(T.r2.w, float(0.01), float(0.99)).mul(0.5)), barkTone(T).mul(float(0.9).add(aWood.z.mul(0.2))), special, mix(boots, float(2), deadStub)),
        "vWoodInfo",
      );
      const vMossRaw = varying(vec4(mossAlbedo, mossAmount), "vWoodMoss");
      const stillVar = moved.add(radial.mul(rVar.mul(keepThin)));
      const stillFoot = dirToTree(T, atFootWorld.sub(T.r0.xyz));
      const still = mix(stillVar, stillFoot, footW);
      const vPlace = varying(vec4(still.x, still.z, still.y, T.r1.w), "vWoodPlace");
      let vFork: Vec4 | null = null;
      if (grown.some(tree => tree.joinedForks)) {
        const packed = max(aWood.w.negate(), float(0));
        // (`barkGrain`: which way the bark runs, by its tilt and its bearing.)
        const code = max(floor(packed).sub(1), float(0));
        const yaw = mod(code, GRAIN_BEARINGS).mul((2 * Math.PI) / GRAIN_BEARINGS);
        const tilt = floor(code.div(GRAIN_BEARINGS)).mul(Math.PI / GRAIN_TILTS);
        const horizontal = sin(tilt);
        const axis = vec3(cos(yaw).mul(horizontal), cos(tilt), sin(yaw).mul(horizontal));
        const across = vec3(sin(yaw).negate(), 0, cos(yaw));
        const rest = positionGeometry.add(aRadial.xyz.mul(aRadial.w));
        vFork = varying(vec4(dot(rest, across), dot(rest, cross(axis, across)), dot(rest, axis), min(fract(packed).div(GRAIN_FULL), float(1))), "vForkGrain");
      }
      let vCbVol: Vec4 | null = null;
      let vCbSunW: Vec4 | null = null;
      // Shared wood already includes the directional canopy in C.sunIn and woodSky.
      // Only native twig trees need the second, per-pixel volume lookup.
      if (activeCambiumTwigs && cambiumVolBoxR) {
        const pGrown = positionGeometry.add(aRadial.xyz.mul(aRadial.w));
        const sunT = dirToTree(T, uSun);
        const sunGrown = normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z));
        vCbVol = varying(vec4(pGrown.x, pGrown.y, pGrown.z, T.r3.w), "vWoodCbVol");
        vCbSunW = varying(cbSunWeightsNode(sunGrown), "vWoodCbSunW");
      }
      m.colorNode = shadeScannedWood(vE, vR, vU, vD, vGeo, vLight, vWoodAt, vInfo, vMossRaw, vPlace, vShares, vFork, vCbVol, vCbSunW);
    } else {
      const lichenAlbedo = vec3(0.28, 0.32, 0.25);
      const lichenAmt = clamp(uLichen.mul(T.srow(3).w).mul(smoothstep(float(0.35), float(1.35), aboveGround)).mul(float(1).sub(twig)).mul(float(1).sub(special)), 0, 0.85);
      const barkRadius = () => rEff.mul(keepThin).mul(mix(select(aWood.w.greaterThan(0.001).and(aWood.w.lessThan(1.001)), aWood.w, float(1)), clamp(T.r1.w.div(max(rEff, float(1e-4))), float(0.2), float(1)), stumpRegion));
      const stillAt = moved.add(radial.mul(rVar.mul(keepThin)));
      /**
       * What the corners of a matched tree's wood tell its dots, in as few numbers as will do: a trunk's triangles some way off
       * are a dot or two across, and each number kept for each of their corners is most of what they cost (as the twigs' are).
       * Moss and lichen share one light, in the air that every other part of a tree has, a share and a sum; what is one tree's
       * is told once a triangle. `where`: where in its tree a dot is, by which the near wood lays its two barks and its moss.
       */
      const woodTold = () => {
        const add = world.air ? intoAir(vec3(0), at).toConst() : null, by = add ? intoAir(vec3(1), at).sub(add).toConst() : null;
        const air = (c: Vec3): Vec3 => (add && by ? c.mul(by).add(add) : c);
        const S4 = T.srow(4), band = max(S4.w.sub(S4.z), float(1e-3)), tall = max(T.r1.x, float(0.01));
        const tree = once("vWoodTree",
          packUnorm2x16(sharesFor(tier, T)) as unknown as UInt,
          floatBitsToUint(T.vrow1.z.add(clamp(T.r2.w, float(0.01), float(0.99)).mul(0.5))) as unknown as UInt,
          // (How far up its tree the upper of its barks begins, and over what length; a tree of one bark has it nowhere.)
          twoBarks ? select(S4.z.lessThan(1), packHalves(S4.z.mul(tall), band.mul(tall)), packHalves(float(1e4), float(1))) : packHalves(tall, float(1)),
          packHalves(T.r1.w, trunkBark(barkRadius(), T.r1.w)));
        const airAdd = add ? once("vWoodAir", packHalves(add.x, add.y), packHalves(add.z, float(0))) : null;
        const inAir = (c: Vec3): Vec3 => (airAdd ? c.add(vec3(unpackHalves(airAdd.x), unpackHalves(airAdd.y).x)) : c);
        const lit = varying(by ? light.mul(by) : light, "vWoodLit"), amounts = varying(vec2(mossAmount, lichenAmt), "vWoodGrown");
        const where = varying(vec3(stillAt.x, stillAt.z, stillAt.y), "vWoodWhere"), of = (uintBitsToFloat(tree.y) as unknown as Float).toConst(), stem = unpackHalves(tree.w), up = unpackHalves(tree.z);
        return {
          air, where, moss: vec4(inAir(mossAlbedo.mul(lit)), amounts.x), lichen: vec4(inAir(lichenAlbedo.mul(lit)), amounts.y), shares: unpackUnorm2x16(tree.x) as unknown as Vec2,
          seed: of.sub(floor(of.add(0.001))).mul(2), trunk: stem.y, along: where.z.sub(up.x).div(up.y), of: vec4(of, twoBarks ? float(0) : where.z.div(up.x), stem.y, stem.x),
        };
      };
      const told = matched ? woodTold() : null;
      const vCol = varying(told ? told.air(col) : intoAir(col, at), "vWoodCol");
      const vMoss = told ? told.moss : varying(vec4(intoAir(mossAlbedo.mul(light), at), mossAmount), "vWoodMoss");
      const vLichen = told ? told.lichen : varying(vec4(intoAir(lichenAlbedo.mul(light), at), lichenAmt), "vWoodLichen");
      const vBark = varying(vec3(facing.x, facing.z, aWood.x), "vWoodBark");
      const vPalm = matched && !grown.some((g) => g.palm) ? null : varying(vec4(T.srow(7).w, special, boots, T.r1.w.mul(fit.trunkUp.add(1)).mul(0.5)), "vWoodPalm");
      let grain: ((upper?: Float) => Vec3) | null = null, mossAt: ((bark: Vec3) => Vec2) | null = null;
      let upperBark: { colour: Vec3; share: () => Float } | null = null;
      const mossBy = (place: Vec3, seed: () => Float, onTrunk: () => Float) => (bark: Vec3): Vec2 => {
        const got = vec2(0, 1).toVar(), px = matched ? length(fwidth(place)).toConst() : null;
        If(vMoss.w.greaterThan(0.01), () => {
          const { patch, fine, tongues, lost } = px ? mossFrom(place, seed(), px) : { ...mossPatches(place, seed()), lost: null };
          const amount = vMoss.w.mul(float(1).sub(tongues.mul(0.75).mul(onTrunk())));
          // (Its cracks are its dark places: they hold the wet.)
          const height = clamp(dot(bark, vec3(1 / 3)).mul(0.55), 0, 1);
          const none = float(1).sub(amount), full = float(1.18).sub(amount);
          got.assign(vec2(smoothstep(lost ? none.sub(lost) : none, lost ? full.add(lost) : full, patch.mul(0.5).add(float(1).sub(height).mul(0.5))), fine.mul(0.7).add(0.65)));
        });
        return got;
      };
      if (told) mossAt = mossBy(told.where, () => told.seed, () => told.trunk);
      if (colUpper && told) {
        const vUpper = varying(told.air(colUpper), "vWoodUpper");
        // (A tree of one bark, among trees that have two, is not asked for its tongues.)
        upperBark = {
          colour: vUpper,
          share: () => {
            const step = fwidth(told.where.xy).toConst(), along = told.along.toConst(), share = float(0).toVar();
            If(along.greaterThan(-100), () => { share.assign(barkTongue(told.where, step, clamp(along, 0, 1))); });
            return share;
          },
        };
      }
      if (plainPhotoBark && t === 1) {
        const toW = (v: Vec3): Vec3 => normalize(dirToWorld(T, normalize(fit.radial(v))));
        const d = toW(rotVec(aAxis)), u0 = toW(rotVec(attribute<"vec3">("aFrame", "vec3"))), u = normalize(u0.sub(d.mul(dot(u0, d))));
        const rBark = barkRadius();
        // (A ribbon wrapped by the way it faces, as close to (`vWoodR`). Both its sides point straight across it: laid by that it wore
        // the photograph taken from the side it stands edge-on to, with no width on it, drawn out into rings.)
        const faces = ribbons ? normalize(mix(radialDirWorld, nWorld, ribbon)) : radialDirWorld;
        const vRound = varying(vec4(dot(faces, u), dot(faces, cross(d, u)), rBark, aWood.x.mul(fit.trunkUp)), "vWoodRound");
        const vOf = told ? told.of : varying(vec4(T.vrow1.z.add(clamp(T.r2.w, float(0.01), float(0.99)).mul(0.5)), surface.y.div(max(T.r1.x, float(0.01))), trunkBark(rBark, T.r1.w), T.r1.w), "vWoodOf");
        // (Not on a twig, which is one colour close to as well, nor where a leaf base or a dead stub has its own.)
        const vOwn = varying(float(1).sub(twig.mul(0.85)).mul(float(1).sub(special)).mul(float(1).sub(deadStub)), "vWoodOwn");
        grain = (upper) => mix(vec3(1), barkGrain(vRound, vOf, upper), vOwn);
        mossAt ??= mossBy(varying(vec3(stillAt.x, stillAt.z, stillAt.y), "vWoodPlainPlace"), () => vOf.x.sub(floor(vOf.x.add(0.001))).mul(2), () => vOf.z);
      }
      m.colorNode = shadeBasicWood(vCol, vMoss, vLichen, vBark, vPalm, told ? told.shares : vShares, grain, mossAt, matched, upperBark);
    }
    m.name = `trees-wood-${t}`;
    return m;
  };

  // ---- Meshes. ----

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const meshes: { mesh: THREE.Mesh; tier: number; wood: boolean }[] = [];
  let closeMesh: THREE.Mesh | undefined;
  let nearCards: THREE.BufferGeometry | undefined;
  const shareBuffers = (source: THREE.BufferGeometry) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(source.attributes)) g.setAttribute(name, a);
    g.setIndex(source.index);
    g.boundingSphere = source.boundingSphere;
    g.boundingBox = source.boundingBox;
    return g;
  };
  /** What each mesh asks for in a pass: a draw for each shape that has its part and may have a tree on its list (inReach.ts). */
  const drawnShapes: ShapeDraws[] = [];
  /**
   * The draws of a mesh, one a shape: `record` its row of them in `args`, a shape after a shape; `list` the trees it
   * draws. A shape without the part (no fronds, no boughs in sheets) has nothing to draw there at any time.
   */
  const drawShapes = (g: THREE.BufferGeometry, args: THREE.IndirectStorageBufferAttribute, list: number, record = list) => {
    const shapes = Array.from({ length: V }, (_, v) => v).filter((v) => args.array[(record * V + v) * 5] > 0);
    const offsets = shapes.map((v) => (record * V + v) * 5 * 4);
    g.setIndirect(args, offsets);
    drawnShapes.push(shapeDraws(g, list, shapes, offsets));
  };
  /**
   * Each set of pieces' attributes as made for its first mesh: a mesh drawing the same pieces again (the impostors'
   * bake) takes these, so the graphics card holds them once (three.js keeps a buffer for each attribute object).
   */
  const attributesOf = new Map<Pieces, Drawn>();
  const piecesAttributes = (set: Pieces) => {
    let got = attributesOf.get(set);
    if (!got) {
      const frondSet = frondSets.includes(set);
      got = joinedDrawn.get(set) ?? {
        attributes: Object.entries(set.attributes).map(([name, a]) => [
          name,
          name === "aBone" && halfBones.has(set)
            ? halfBones.get(set)!
            : halfVertices && heldHalf(name, frondSet)
              ? a.halfBits
                ? halfAttributeFromBits(a.halfBits, a.size)
                : halfAttribute(a.array, a.size)
              : new THREE.BufferAttribute(a.array, a.size),
        ]),
        index: indexAttribute(set.index),
      };
      attributesOf.set(set, got);
    }
    return got;
  };
  /**
   * Whether a set of pieces has meshes (it has pieces): the impostors' bake draws those sets again from their
   * attributes, after the page has let go of its own copy of their numbers.
   */
  const meshed = (set: Pieces) => attributesOf.has(set);
  const geometryOf = (set: Pieces, args: THREE.IndirectStorageBufferAttribute, t: number, drawn = true) => {
    const g = new THREE.BufferGeometry();
    const { attributes, index } = piecesAttributes(set);
    for (const [name, a] of attributes) g.setAttribute(name, a);
    g.setIndex(index);
    if (drawn) drawShapes(g, args, t);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    // (Its box given too: its numbers are let go once drawn, and are a variant's, not where its trees stand.)
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
    return g;
  };
  /** The far trunks' strokes, four corners a tree, each cut across into its lengths (`strokeHeights`): two corners at each height, as it had them at its ends. */
  const lengthsOfStrokes = (g: THREE.BufferGeometry) => {
    const rows = STROKE_LENGTHS + 1, trunks = g.getAttribute("position").count / 4;
    const at = g.getAttribute("position"), of = g.getAttribute("aLimb");
    const heights = Array.from({ length: trunks }, (_, i) => {
      const top = at.getY(i * 4) * 2, { palm, size: { height } } = grown[Math.round(of.getW(i * 4))];
      // (`dabPieces`: it ends a quarter of the way up its crown.)
      // (A palm's, among such trees, is drawn as it was: one length from end to end, and the others of no height.)
      return { top, ys: palm ? Array.from({ length: rows }, (_, r) => (r ? top : 0)) : strokeHeights(Math.max(0, (top - height * 0.25) / 0.75), top) };
    });
    for (const [name, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
      const n = a.itemSize, from = a.array, to = new (from.constructor as Float32ArrayConstructor)(trunks * rows * 2 * n);
      for (let i = 0; i < trunks; i++) for (let r = 0; r < rows; r++) for (const side of [0, 1]) {
        const corner = i * 4 + (r === 0 ? side : 3 - side);
        to.set(from.subarray(corner * n, (corner + 1) * n) as unknown as Float32Array, ((i * rows + r) * 2 + side) * n);
      }
      const cut = new (a.constructor as typeof THREE.BufferAttribute)(to, n, a.normalized);
      if (name === "aDab") heights.forEach(({ top, ys }, i) => ys.forEach((y, r) => [0, 1].forEach((side) => cut.setY((i * rows + r) * 2 + side, (y / top) * 2 - 1))));
      g.setAttribute(name, cut);
    }
    // (Which bone the wind bends each height by. Read by `getX` and the like: `getComponent` gives a half float's bits, not its number, where the browser has no Float16Array.)
    const floats = (name: string, size: number) => { const a = g.getAttribute(name), of = [a.getX, a.getY, a.getZ, a.getW]; return { array: Float32Array.from({ length: a.count * size }, (_, i) => of[i % size].call(a, Math.floor(i / size))), size }; };
    const bones = bindPiecesToBoneRig({ position: floats("position", 3), aDab: floats("aDab", 4), aLimb: floats("aLimb", 4) }, boneRigs, "stroke");
    const bone = g.getAttribute("aBone");
    for (let i = 0; i < bone.count; i++) bone.setXY(i, bones[i * 2], bones[i * 2 + 1]);
    const index: number[] = [];
    // (As its trees' ranges count them: a variant's corners from the first of its own.)
    for (let i = 0; i < trunks; i++) for (let r = 0; r < STROKE_LENGTHS; r++) index.push(...[0, 1, 3, 0, 3, 2].map((c) => c + r * 2));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(index), 1));
  };
  /**
   * The far trunks' strokes told what `barkStroke` asks: what their trees' boxes of light say of them (`trunkStrokeLight`),
   * and of their species' rows the band its two barks meet in, its upper colour, its foot's, and its barks some way off.
   */
  const tellStrokes = (g: THREE.BufferGeometry) => {
    lengthsOfStrokes(g);
    const at = g.getAttribute("position"), wide = g.getAttribute("aNormal"), up = g.getAttribute("aDab"), of = g.getAttribute("aLimb");
    const sun = new Float32Array(at.count * 4).fill(1), sky = new Float32Array(at.count * 4), foot = new Float32Array(at.count * 4), far = new Float32Array(at.count * 3);
    for (let i = 0; i < at.count; i++) {
      const v = Math.round(of.getW(i)), rows = plan.variants[v].species * SPECIES_ROWS * 4;
      const got = cambiumReal ? trunkStrokeLight(cambiumReal, v, at.getY(i) * (up.getY(i) + 1), wide.getX(i)) : [1, 1, 1, 1, 1];
      sun.set(got.slice(0, 4), i * 4);
      sky.set([got[4], speciesData[rows + 18], speciesData[rows + 19], speciesData[rows + 23]], i * 4);
      foot.set(speciesData.subarray(rows + 24, rows + 28), i * 4);
      far.set(speciesData.subarray(rows + 61, rows + 64), i * 3);
    }
    g.setAttribute("aTrunkSun", new THREE.BufferAttribute(sun, 4));
    g.setAttribute("aTrunkSky", new THREE.BufferAttribute(sky, 4));
    g.setAttribute("aTrunkFoot", new THREE.BufferAttribute(foot, 4));
    g.setAttribute("aTrunkFar", new THREE.BufferAttribute(far, 3));
  };
  /**
   * A material drawn by several meshes (`uList`), made for the first that asks: its node graph put together
   * once, and one pipeline for all of them.
   */
  const sharedMaterials = new Map<string, THREE.Material>();
  const sharedMaterial = (key: string, make: () => THREE.Material) => {
    let m = sharedMaterials.get(key);
    if (!m) {
      m = make();
      sharedMaterials.set(key, m);
      materials.push(m);
    }
    return m;
  };
  /** The middle tier's thinnest wood (`MID_THIN_LIST`): the same corners and the same material as the rest of its wood, `of`. */
  const addThinWood = (of: THREE.BufferGeometry) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(of.attributes)) g.setAttribute(name, a);
    g.setIndex(of.index);
    drawShapes(g, woodArgs, MID_THIN_LIST);
    g.boundingSphere = of.boundingSphere;
    g.boundingBox = of.boundingBox;
    const mesh = freedOnceDrawn(new THREE.Mesh(g, sharedMaterials.get("wood-1")!));
    mesh.userData.treesList = MID_THIN_LIST;
    mesh.frustumCulled = false;
    mesh.name = "trees-wood-1-thin";
    group.add(mesh);
    geometries.push(g);
    meshes.push({ mesh, tier: 1, wood: true });
  };
  for (let t = 0; t < TIERS; t++) {
    if (V === 0) break;
    if (indicesOf(dabSets[t]) > 0) {
      const g = geometryOf(dabSets[t], dabArgs, t);
      // (The painted look's mid and far dabs one material, each mesh drawing its own tier's list. The other
      // looks' differ more between the two: the realistic look's mid tier's are cards, the lobed looks' far ones
      // lit by their own lobe.)
      const byList = t > 0 && look === "stylized";
      const m = byList ? sharedMaterial("dabs", () => dabMaterial(1, false, false, false, true)) : dabMaterial(t, false, real && t <= 1);
      if (!byList) materials.push(m);
      const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
      mesh.userData.treesList = t;
      mesh.frustumCulled = false;
      mesh.name = `trees-dabs-${t}`;
      group.add(mesh);
      geometries.push(g);
      meshes.push({ mesh, tier: t, wood: false });
      if (t === 0 && closeShapes > 0) {
        nearCards = g;
        const closeGeometry = shareBuffers(g);
        drawShapes(closeGeometry, dabArgs, CLOSE_LIST, TIERS);
        closeMesh = freedOnceDrawn(new THREE.Mesh(closeGeometry, m));
        closeMesh.frustumCulled = false;
        closeMesh.name = "trees-foliage-close";
        group.add(closeMesh);
        geometries.push(closeGeometry);
        meshes.push({ mesh: closeMesh, tier: 0, wood: false });
      }
      yield;
    }
    if (indicesOf(sheetSets[t]) > 0) {
      const g = geometryOf(sheetSets[t], sheetArgs, t);
      const m = dabMaterial(t, false, false, true);
      const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
      mesh.frustumCulled = false;
      mesh.name = `trees-sheets-${t}`;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: false });
      yield;
    }
    if (indicesOf(frondSets[t]) > 0) {
      const g = geometryOf(frondSets[t], frondArgs, t);
      // (The mid and far tiers' fronds one material, each mesh drawing its own tier's list.)
      const m = t === 0 ? frondMaterial(t) : sharedMaterial("fronds", () => frondMaterial(1, true));
      if (t === 0) materials.push(m);
      const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
      mesh.userData.treesList = t;
      mesh.frustumCulled = false;
      mesh.name = `trees-fronds-${t}`;
      group.add(mesh);
      geometries.push(g);
      meshes.push({ mesh, tier: t, wood: false });
      yield;
    }
    if (indicesOf(strokeSets[t]) > 0 && !(farWood && t === 2)) {
      const g = geometryOf(strokeSets[t], strokeArgs, t);
      if (barkMatched) tellStrokes(g);
      const m = dabMaterial(t, true);
      const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
      mesh.frustumCulled = false;
      mesh.name = m.name;
      group.add(mesh);
      geometries.push(g);
      materials.push(m);
      meshes.push({ mesh, tier: t, wood: true });
      yield;
    }
    if (farWood && t > 0) {
      // (The mid tier's and the far's wood one material, over the same corners, each mesh drawing its own tier's list.)
      const g = geometryOf(woodSets[1], woodArgs, t);
      if (t === 2) g.setIndex(farWood.index);
      const mesh = freedOnceDrawn(new THREE.Mesh(g, sharedMaterial("wood-1", () => woodMaterial(1, uList, false))));
      mesh.userData.treesList = t;
      mesh.frustumCulled = false;
      mesh.name = `trees-wood-${t}`;
      group.add(mesh);
      geometries.push(g);
      meshes.push({ mesh, tier: t, wood: true });
      if (t === 1 && thinWood > 0) addThinWood(g);
      yield;
    } else if (indicesOf(woodSets[t]) > 0) {
      // (Near, one mesh a depth of its bands, each drawing its trees' first bands from the same buffers.)
      const shared = t === 0 ? geometryOf(woodSets[t], woodArgs, TIERS, false) : null;
      for (let d = 0; d < (t === 0 ? WOOD_DEPTHS : 1); d++) {
        const g = shared ? new THREE.BufferGeometry() : geometryOf(woodSets[t], woodArgs, t);
        if (shared) {
          for (const [name, a] of Object.entries(shared.attributes)) g.setAttribute(name, a);
          g.setIndex(shared.index);
          drawShapes(g, woodArgs, TIERS + d);
          g.boundingSphere = shared.boundingSphere;
          g.boundingBox = shared.boundingBox;
        }
        // (The near wood's depths one material, each mesh drawing its depth's list.)
        const thinToo = t === 1 && thinWood > 0;
        const m = shared ? sharedMaterial("wood-0", () => woodMaterial(t, uList, false)) : thinToo ? sharedMaterial("wood-1", () => woodMaterial(t, uList, false)) : woodMaterial(t, t, false);
        if (!shared && !thinToo) materials.push(m);
        const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
        mesh.userData.treesList = shared ? TIERS + d : t;
        mesh.frustumCulled = false;
        mesh.name = `${m.name}${shared ? `-depth${d}` : ""}`;
        group.add(mesh);
        geometries.push(g);
        meshes.push({ mesh, tier: t, wood: true });
        if (thinToo) addThinWood(g);
        yield;
      }
      if (shared) geometries.push(shared);
    }
    if (t === 0) {
      for (const [footSet, footList, footName] of [
        [nearWood.footClose, FOOT_CLOSE_LIST, "trees-foot-close"],
        [nearWood.footFar, FOOT_FAR_LIST, "trees-foot-far"],
      ] as const) {
        if (indicesOf(footSet) === 0) continue;
        const g = geometryOf(footSet, woodArgs, footList);
        // (The near feet close and far one material, each mesh drawing its own list.)
        const m = sharedMaterial("foot", () => {
          const made = woodMaterial(0, uList, true);
          made.name = "trees-foot";
          return made;
        });
        const mesh = freedOnceDrawn(new THREE.Mesh(g, m));
        mesh.userData.treesList = footList;
        mesh.frustumCulled = false;
        mesh.name = footName;
        group.add(mesh);
        geometries.push(g);
        meshes.push({ mesh, tier: 0, wood: true });
        yield;
      }
    }
    yield;
  }

  // ---- Host-supplied surface roots (flat instanced tapered capsules). ----

  const rootTemplate = buildRootTemplateGeometry();
  const rootIndexCount = rootTemplate.index!.count;
  let activeRootSegs = unpackedRoots.segCount;
  const uRootSegCount = uniform(uint(activeRootSegs));
  const rootCountAttr = new THREE.StorageBufferAttribute(new Uint32Array(1), 1);
  const rootCountStore = storage(rootCountAttr, "uint", 1).toAtomic();
  const rootArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array([rootIndexCount, 0, 0, 0, 0]), 5);
  const rootArgsStore = storage(rootArgs, "uint", 5);
  const rootFinish = Fn(() => {
    If(instanceIndex.equal(uint(0)), () => {
      const c = atomicLoad(rootCountStore.element(uint(0)));
      rootArgsStore.element(uint(1)).assign(c);
      atomicStore(rootCountStore.element(uint(0)), uint(0));
    });
  })().compute(1);

  interface RootPipelineState {
    capacity: number;
    segAttr: THREE.StorageBufferAttribute;
    visAttr: THREE.StorageBufferAttribute;
    cull: typeof rootFinish;
    geom: THREE.BufferGeometry;
    mat: THREE.MeshBasicNodeMaterial;
    mesh: THREE.Mesh;
  }

  const buildRootPipeline = (capacity: number, initialData?: Float32Array): RootPipelineState => {
    const cap = Math.max(1, capacity);
    const segBuf = new Float32Array(cap * ROOT_SEG_FLOATS);
    if (initialData && initialData.length > 0) segBuf.set(initialData.subarray(0, segBuf.length));
    const segAttr = new THREE.StorageBufferAttribute(segBuf, 4);
    const rootSegR = storage(segAttr, "vec4", cap * 4).toReadOnly();
    const visAttr = new THREE.StorageBufferAttribute(new Uint32Array(cap), 1);
    const rootVisW = storage(visAttr, "uint", cap);
    const rootVisR = storage(visAttr, "uint", cap).toReadOnly();

    const cullPass = computeKernel(
      Fn(() => {
      const idx = instanceIndex;
      If(idx.lessThan(uRootSegCount), () => {
        const s0 = rootSegR.element(idx.mul(uint(4)));
        const s1 = rootSegR.element(idx.mul(uint(4)).add(uint(1)));
        const tree = uint(rootSegR.element(idx.mul(uint(4)).add(uint(2))).x.add(0.5));
        const mid = s0.xyz.add(s1.xyz).mul(0.5);
        const halfSpan = length(s1.xyz.sub(s0.xyz)).mul(0.5);
        const maxR = max(s0.w, s1.w);
        const rad = halfSpan.add(maxR).add(ROOT_SEG_SKIRT_MIN).add(maxR.mul(ROOT_SEG_SKIRT_RADII));
        // (A root of a tree `showTrees` leaves out is not drawn either.)
        const rootR5 = treesR.element(umin(tree, uint(N1 - 1)).mul(uint(TREE_ROWS)).add(uint(5)));
        const seen = select(rootR5.y.lessThan(1.5), float(0), float(1)).toVar();
        for (let p = 0; p < 6; p++) {
          const plane = uPlanes.element(p) as unknown as Vec4;
          If(dot(plane.xyz, mid).add(plane.w).lessThan(rad.negate()), () => {
            seen.assign(0);
          });
        }
        const dist = length(mid.sub(uCam));
        const pxDiam = maxR.mul(2).mul(uPxPerM).div(max(dist.sub(rad), float(0.1)));
        If(seen.greaterThan(0.5).and(dist.lessThan(uDetail.w)).and(pxDiam.greaterThanEqual(float(0.45))), () => {
          const slot = atomicAdd(rootCountStore.element(uint(0)), uint(1));
          rootVisW.element(slot).assign(idx);
        });
        });
      })(),
      [64, 1, 1],
    );
    setDispatch(cullPass, Math.max(1, Math.ceil(activeRootSegs / 64)));

    const geom = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(rootTemplate.attributes)) geom.setAttribute(name, attr);
    geom.setIndex(rootTemplate.index);
    geom.setIndirect(rootArgs);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

    const mat = new THREE.MeshBasicNodeMaterial({ fog: sceneFog });
    const aGrid = attribute<"vec4">("aRootGrid", "vec4");
    const segIdx = rootVisR.element(instanceIndex);
    const s0 = rootSegR.element(segIdx.mul(uint(4)));
    const s1 = rootSegR.element(segIdx.mul(uint(4)).add(uint(1)));
    const s2 = rootSegR.element(segIdx.mul(uint(4)).add(uint(2)));
    const s3 = rootSegR.element(segIdx.mul(uint(4)).add(uint(3)));
    const T = treeById(0, uint(s2.x.add(0.5)));

    const dRaw = s1.xyz.sub(s0.xyz);
    const segLen = length(dRaw);
    const uRaw = s3.xyz;
    const dFallbackRaw = vec3(float(1).sub(uRaw.x.mul(uRaw.x)), uRaw.x.mul(uRaw.y).negate(), uRaw.x.mul(uRaw.z).negate());
    const dFallbackLen = length(dFallbackRaw);
    const dFallback = select(dFallbackLen.greaterThan(1e-4), dFallbackRaw.div(max(dFallbackLen, float(1e-6))), vec3(0, 0, 1));
    const dAxis = select(segLen.greaterThan(1e-5), dRaw.div(max(segLen, float(1e-6))), dFallback);
    const uOrtho = uRaw.sub(dAxis.mul(dot(uRaw, dAxis)));
    const uAxis = uOrtho.div(max(length(uOrtho), float(1e-6)));
    const wAxis = cross(uAxis, dAxis);

    const sinAlpha = select(segLen.greaterThan(1e-5), clamp(s0.w.sub(s1.w).div(max(segLen, float(1e-6))), float(-0.999), float(0.999)), float(0));
    const alpha = asin(sinAlpha);

    const isBack = aGrid.x.lessThan(0.5);
    const isBarrel = aGrid.x.greaterThanEqual(0.5).and(aGrid.x.lessThan(1.5));
    const phiBack = float(-Math.PI * 0.5).add(aGrid.y.mul(alpha.add(Math.PI * 0.5)));
    const phiFront = alpha.add(aGrid.y.mul(float(Math.PI * 0.5).sub(alpha)));
    const phi = select(isBack, phiBack, select(isBarrel, alpha, phiFront));
    const cSpine = select(isBack, s0.xyz, select(isBarrel, mix(s0.xyz, s1.xyz, aGrid.y), s1.xyz));
    const rad = select(isBack, s0.w, select(isBarrel, mix(s0.w, s1.w, aGrid.y), s1.w));
    const along = select(isBack, s2.y, select(isBarrel, mix(s2.y, s2.z, aGrid.y), s2.z));

    const rDir = wAxis.mul(cos(aGrid.z)).add(uAxis.mul(sin(aGrid.z)));
    const nWorld = normalize(dAxis.mul(sin(phi)).add(rDir.mul(cos(phi))));
    const pSurf = cSpine.add(nWorld.mul(rad));
    const drop = float(ROOT_SEG_SKIRT_MIN).add(rad.mul(ROOT_SEG_SKIRT_RADII));
    const pSkirt = vec3(cSpine.x.add(pSurf.x.sub(cSpine.x).mul(0.65)), pSurf.y.sub(drop), cSpine.z.add(pSurf.z.sub(cSpine.z).mul(0.65)));
    const at = select(aGrid.w.greaterThan(0.5), pSkirt, pSurf);

    const aboveGround = max(at.y.sub(cSpine.y), float(0));
    const C = crownAt(T, at, nWorld, s2.w);
    const bark = T.srow(1);
    let barkCol: Vec3 = bark.xyz;
    if (real) {
      const S6w = T.srow(6);
      barkCol = select(S6w.w.greaterThan(0.5), S6w.xyz, barkCol);
    }
    const albedo = barkCol.mul(barkTone(T));
    const collar = mix(float(0.86), float(1), smoothstep(float(0), float(0.22), aboveGround));
    const foot = mix(float(0.78), float(1), smoothstep(float(0), float(1.1), aboveGround)).mul(collar);
    const woodSky = max(C.sky, float(real ? 0.18 : 0.45));
    const bounceVis = clamp(C.cloud.mul(C.sunIn), float(0), float(1));
    const groundBounceBase = mix(uShadeTint, uSunTint, float(0.42).mul(bounceVis))
      .mul(mix(float(0.06), float(0.16), bounceVis).add(clamp(nWorld.y.negate(), float(0), float(1)).mul(0.10)))
      .mul(foot);
    const light = mix(uShadeTint.mul(woodSky), uSunTint, sunOn(C, nWorld, float(0.24))).mul(foot).add(groundBounceBase).mul(float(1).sub(uWeather.x.mul(0.26)));
    const barkSnow = smoothstep(float(0.35), float(0.82), nWorld.y).mul(uWeather.y).mul(0.85);
    const col = mix(albedo, vec3(0.88, 0.91, 0.96), barkSnow).mul(light);

    const facesUp = smoothstep(float(0.3), float(0.85), nWorld.y);
    const away = smoothstep(float(0.2), float(-0.6), dot(normalize(vec2(nWorld.x, nWorld.z).add(vec2(1e-4, 0))), normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)))));
    const low = float(1).sub(smoothstep(float(0.1), float(1.6), aboveGround));
    const collarMoss = float(1).sub(smoothstep(float(0.05), float(0.35), aboveGround)).mul(0.22);
    const mossAmount = clamp(facesUp.mul(mix(float(0.45), float(1), away)).add(low.mul(mix(float(0.3), float(1), away)).mul(0.75)).add(collarMoss), 0, 1)
      .mul(smoothstep(float(0.015), float(0.05), rad))
      .mul(uThrough.w.mul(T.srow(3).w).mul(1.6));
    const mossAlbedo = mix(vec3(0.2, 0.3, 0.06), vec3(0.075, 0.1, 0.028), clamp(uStyle3.z, float(0), float(1)));

    mat.positionNode = hoisted(T, at);
    if (scanned) {
      const localAt = dirToTree(T, at.sub(T.r0.xyz));
      const vE = varying(nWorld, "vRootE");
      const vR = varying(rDir, "vRootR");
      const vU = varying(uAxis, "vRootU");
      const vD = varying(dAxis, "vRootD");
      const vGeo = varying(vec4(max(rad, float(0.035)), along, float(0), float(0)), "vRootGeo");
      const vLight = varying(vec4(woodSky.mul(foot), C.sunIn.mul(C.cloud), foot, float(0)), "vRootLight");
      const vWoodAt = varying(at, "vRootWorldAt");
      const vInfo = varying(vec4(T.vrow1.z.add(clamp(T.r2.w, float(0.01), float(0.99)).mul(0.5)), barkTone(T), float(0), float(0)), "vRootInfo");
      const vMossRaw = varying(vec4(mossAlbedo, mossAmount), "vRootMoss");
      const vPlace = varying(vec4(localAt.x, localAt.z, float(0), T.r1.w), "vRootPlace");
      mat.colorNode = shadeScannedWood(vE, vR, vU, vD, vGeo, vLight, vWoodAt, vInfo, vMossRaw, vPlace, null);
    } else {
      const vCol = varying(intoAir(col, at), "vRootCol");
      const vMoss = varying(vec4(intoAir(mossAlbedo.mul(light), at), mossAmount), "vRootMoss");
      const vLichen = varying(vec4(vec3(0), float(0)), "vRootLichen");
      const vBark = varying(vec3(dot(nWorld, wAxis), dot(nWorld, uAxis), along), "vRootBark");
      const vPalm = varying(vec4(float(0), float(0), float(0), rad), "vRootPalm");
      mat.colorNode = shadeBasicWood(vCol, vMoss, vLichen, vBark, vPalm, null);
    }
    mat.name = "trees-roots";

    const mesh = new THREE.Mesh(geom, mat);
    mesh.frustumCulled = false;
    mesh.name = "trees-roots";
    mesh.visible = activeRootSegs > 0;
    group.add(mesh);

    return { capacity: cap, segAttr, visAttr, cull: cullPass, geom, mat, mesh };
  };

  let rootState = buildRootPipeline(Math.max(1, unpackedRoots.segCount), unpackedRoots.data);

  // ---- Instanced 3D twigs. Shared crowns keep their cards for distance, shadows and impostors. ----

  /** How many times its size a twig is drawn at a distance (m), standing in for its thinned neighbours. */
  const twigGrowth = (dist: Float): Float => {
    const comp1 = mix(float(1.0), float(1.36), smoothstep(float(54.0), float(78.0), dist));
    const comp2 = mix(comp1, float(1.82), smoothstep(float(86.0), float(118.0), dist));
    return mix(comp2, float(TWIG_GROWTH_MOST), smoothstep(float(122.0), float(160.0), dist));
  };

  /** How much of a twig is drawn in each of its three forms at a distance (m), each at the root of its share in size. (`last`: the distance its last one goes by.) */
  const twigForms = (dist: Float, seedVar: Float, last = dist): [Float, Float, Float] => {
    const d0 = mix(float(5.5), float(11.5), seedVar);
    const t0 = smoothstep(d0.add(2.0), d0.sub(2.0), dist);
    const d1 = mix(float(58.0), float(84.0), seedVar);
    const t1 = smoothstep(d1.add(4.5), d1.sub(4.5), last);
    return [t0, max(float(0.0), min(float(1.0).sub(t0), t1)), float(1.0).sub(t1)];
  };

  /** Whether a species stands without its leaves. */
  const leaflessNow = (spIdx: UInt) => uDrawLeaves.lessThan(0.5).or(speciesR.element(spIdx.mul(SPECIES_ROWS).add(uint(9))).z.lessThan(0.001));
  /** The distance (m) a tree's twigs change form by: farther than it stands, past 12 m, by `detail.twigReach`; `own`, as it stands. */
  const twigDistance = (dist: Float, own: THREE.Node<"bool">): Float =>
    dist.add(select(own, float(0), max(dist.sub(12), 0).mul(float(1).div(uTwigReach).sub(1))));
  /** Whether twigs have the two plainer forms of `TreesOptions.sparseTwigs`. */
  const plainerTwigs = Boolean(options.sparseTwigs) && !setup.instanced;
  /** Where a plain twig turns sparse, each at a distance of its own between these (m, as `detail.twigReach` stretches them). */
  const SPARSE_FROM = [24, 34] as const;
  /** A species that has lost its leaves, or most of them, keeps its plain twigs: their wood is what is seen. */
  const keepsWood = (spIdx: UInt) => uDrawLeaves.lessThan(0.5).or(speciesR.element(spIdx.mul(SPECIES_ROWS).add(uint(9))).z.lessThan(0.5));
  /** How much of a plain twig has turned sparse at a distance (m). */
  const turnedSparse = (dist: Float, seedVar: Float, spIdx: UInt, plain = keepsWood(spIdx)): Float => {
    const turns = mix(float(SPARSE_FROM[0]), float(SPARSE_FROM[1]), fract(seedVar.mul(17.3)));
    return select(plain, float(0), smoothstep(turns.sub(2), turns.add(2), dist)).toConst();
  };
  /**
   * How far a twig of a tree that is turning far (`detail.farPx`, `share` of it so far) has turned into the few, each at a
   * time of its own, over a quarter of the way.
   */
  const turnedFew = (share: Float, seed: Float): Float => clamp(share.mul(4).sub(fract(seed.mul(53.7)).mul(3)), 0, 1);

  const cambiumTwigState = (() => {
    if (!activeTwigs || !cambiumReal || !twigProtoBank) return null;

    const L = twigProtoBank.leafIds.length;
    const S = PROC_TWIG_LEAF_TEX_SIZE;
    const initAlbData = new Uint8Array(S * S * 4 * L);
    const initNrmData = new Uint8Array(S * S * 4 * L);
    twigProtoBank.leafIds.forEach((lid, layer) => {
      const repSp = twigProtoBank.leafIdRepSpecies[layer] ?? 0;
      const synth = buildProceduralLeafSheet256(leafSet(lid), species[repSp]?.leafColor ?? "#4d6b2e");
      initAlbData.set(synth.albedo, layer * S * S * 4);
      initNrmData.set(synth.normal, layer * S * S * 4);
    });
    let [activeTwigLeafAlbedo, activeTwigLeafNormal] = makeLeafArrayTexPair(initAlbData, initNrmData, S, L);
    const twigLeafNodes: { node: ReturnType<typeof texture>; normal: boolean }[] = [];
    const swapLeafTextures = (nextAlb: THREE.DataArrayTexture, nextNrm: THREE.DataArrayTexture) => {
      const prevAlb = activeTwigLeafAlbedo;
      const prevNrm = activeTwigLeafNormal;
      activeTwigLeafAlbedo = nextAlb;
      activeTwigLeafNormal = nextNrm;
      for (const entry of twigLeafNodes) {
        entry.node.value = entry.normal ? nextNrm : nextAlb;
      }
      prevAlb.dispose();
      prevNrm.dispose();
    };

    const twigsAttr = new THREE.StorageBufferAttribute(cambiumReal.twigs, 4);
    const varTwigsAttr = new THREE.StorageBufferAttribute(cambiumReal.varTwigs, 4);
    // (One bank of twigs for the card, the sparse ones and the few after the rest.)
    const bankOf = (lod: 0 | 1 | 2) => ({
      verts: twigProtoBank.protoVerts, formOf: twigProtoBank.speciesBucket, slots: twigProtoBank.bucketMaxVerts.map((m) => m[lod]), shapes: 3, needled: needledSpecies(twigProtoBank.speciesDna, looks, scanned),
      from: (si: number) => species[si].architecture === "palm" || !twigProtoBank.bucketHasSpecies[twigProtoBank.speciesBucket[si]] ? null : twigProtoBank.protoOffsets[si * 3 + lod],
    });
    const plainer = plainerTwigs ? { sparse: sparseShoots(bankOf(1)), few: fewShoots(bankOf(2)) } : null;
    // (And the needled conifers' bare ones, `fallen`.)
    const bareTwigs = scanned ? bareShoots(bankOf(0), bankOf(1)) : null;
    const banks = [twigProtoBank.protoVerts, ...(plainer ? [plainer.sparse.verts, plainer.few.verts] : []), ...(bareTwigs ? [bareTwigs.verts] : [])];
    const bankAt = banks.map((_, i) => banks.slice(0, i).reduce((sum, b) => sum + b.length / 12, 0));
    const twigVerts = banks.length > 1 ? new Float32Array(banks.reduce((sum, b) => sum + b.length, 0)) : twigProtoBank.protoVerts;
    if (banks.length > 1) banks.forEach((b, i) => twigVerts.set(b, bankAt[i] * 12));
    /** The first corner of a species' bare twigs, -1 where its plain ones have wood of their own. */
    const firstBare = (si: number): number => bareTwigs && bareTwigs.from[si] >= 0 ? bankAt[banks.length - 1] + bareTwigs.from[si] : -1;
    const addedOf = (lod: 3 | 4) => (lod === 3 ? plainer?.sparse : plainer?.few);
    const cornersOf = (bucket: number, lod: TwigLod): number => lod >= 3 ? addedOf(lod as 3 | 4)?.slots[bucket] ?? 0 : twigProtoBank.bucketMaxVerts[bucket][lod as 0 | 1 | 2];
    const firstCorner = (si: number, lod: TwigLod): number => lod >= 3 ? (bankAt[lod - 2] ?? 0) + (addedOf(lod as 3 | 4)?.from[si] ?? 0) : twigProtoBank.protoOffsets[si * 3 + lod];
    const protoVertsAttr = new THREE.StorageBufferAttribute(twigVerts, 4);
    const cambiumTwigsR = storage(twigsAttr, "vec4", cambiumReal.twigs.length / 4).toReadOnly();
    const cambiumVarTwigsR = storage(varTwigsAttr, "vec4", cambiumReal.varTwigs.length / 4).toReadOnly();
    const protoVertsR = storage(protoVertsAttr, "vec4", twigVerts.length / 4).toReadOnly();

    const activeSlices: { bucket: number; lod: TwigLod; baseOffset: number; cap: number; maxVerts: number }[] = [];
    const sliceLutByBucketLod: { sliceIdx: number; baseOffset: number; cap: number; maxVerts: number }[] = Array.from(
      { length: TWIG_FORM_BUCKET_COUNT * TWIG_LODS },
      () => ({ sliceIdx: 0, baseOffset: 0, cap: 0, maxVerts: 0 }),
    );
    let instCursor = 0;
    const perTreeEst = Math.max(64, cambiumReal.maxTwigsPerVariant);
    for (let b = 0; b < TWIG_FORM_BUCKET_COUNT; b++) {
      if (!twigProtoBank.bucketHasSpecies[b]) continue;
      for (const lod of [0, 1, 2, 3, 4] as const) {
        if (setup.instanced && lod === 2) continue;
        const mv = cornersOf(b, lod);
        if (mv <= 0) continue;
        // (The sparse ones stand where the plain ones would have, and the few where the last ones would: they share that room.)
        const maxLimit = setup.instanced ? (lod === 0 ? 8192 : 32768) : lod === 0 ? 140_000 : plainer ? 130_000 : 260_000;
        const sliceCap = Math.max(256, Math.min(maxLimit, cap * perTreeEst));
        const sliceIdx = activeSlices.length;
        const entry = { bucket: b, lod, baseOffset: instCursor, cap: sliceCap, maxVerts: mv };
        activeSlices.push(entry);
        sliceLutByBucketLod[b * TWIG_LODS + lod] = { sliceIdx, baseOffset: instCursor, cap: sliceCap, maxVerts: mv };
        instCursor += sliceCap;
      }
    }
    const M = Math.max(1, activeSlices.length);
    const totalInstCap = Math.max(1, instCursor);
    const twigInstAttr = new THREE.StorageBufferAttribute(new Float32Array(totalInstCap * 4), 4);
    const twigInstW = storage(twigInstAttr, "vec4", totalInstCap);
    const twigInstR = storage(twigInstAttr, "vec4", totalInstCap).toReadOnly();

    const twigArgsArr = new Uint32Array(M * 5);
    activeSlices.forEach((s, m) => twigArgsArr.set([s.maxVerts, 0, 0, 0, 0], m * 5));
    const twigArgs = new THREE.IndirectStorageBufferAttribute(twigArgsArr, 5);
    const twigArgsStore = storage(twigArgs, "uint", M * 5);

    const expandDispatchAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array([0, 1, 1]), 3);
    const expandDispatchStore = storage(expandDispatchAttr, "uint", 3);

    // (The two queues' lengths, then how much of each slice's room there is for its trees: `keep` in `twigExpand`.)
    const EXPAND_ROWS = 2 + TWIG_FORM_BUCKET_COUNT * TWIG_LODS;
    // (What that is reckoned from comes after the lengths: how many twigs the trees in view ask of each slice, by how far
    // off they stand (`ROOM_BINS`), and the same weighed by `roomShare`.)
    const ASK_ROWS = setup.instanced ? EXPAND_ROWS : 2 + TWIG_FORM_BUCKET_COUNT * TWIG_LODS * ROOM_BINS * 2;
    const askRow = (slice: UInt, bin: UInt): UInt => slice.mul(uint(ROOM_BINS)).add(bin).mul(uint(2)).add(uint(2));
    const expandStateAttr = new THREE.StorageBufferAttribute(new Uint32Array(ASK_ROWS), 1);
    const expandStateStore = storage(expandStateAttr, "uint", ASK_ROWS).toAtomic();
    const bucketCountsAttr = new THREE.StorageBufferAttribute(new Uint32Array(M), 1);
    const bucketCountsStore = storage(bucketCountsAttr, "uint", M).toAtomic();

    const rawChunks = Math.max(16, cap * Math.ceil(perTreeEst / TWIG_CHUNK_SIZE));
    const nearMaxChunks = Math.min(MAX_ACTIVE_TWIG_CHUNKS >>> 1, rawChunks);
    // (The far queue takes over at 56 m, and up to 82 m a tree still draws every twig: `twigStrideFor`. So it needs
    // room for whole crowns. Half of that dropped the twigs stored last, the top of the crown.)
    const farMaxChunks = setup.instanced ? 0 : Math.min(MAX_ACTIVE_TWIG_CHUNKS >>> 1, rawChunks);
    const maxChunks = nearMaxChunks + farMaxChunks;
    // (After the chunks, what `twigExpand` reads of the state: a buffer of its own for that would be its ninth, one more
    // than WebGPU promises a compute stage.)
    const STATE_CELLS = Math.ceil(EXPAND_ROWS / 4);
    const twigChunksAttr = new THREE.StorageBufferAttribute(new Float32Array((maxChunks + STATE_CELLS) * 4), 4);
    const twigChunksW = storage(twigChunksAttr, "vec4", maxChunks + STATE_CELLS);
    const twigChunksR = storage(twigChunksAttr, "vec4", maxChunks + STATE_CELLS).toReadOnly();
    const stateOf = (k: UInt): Float =>
      (twigChunksR.element(uint(maxChunks).add(k.div(uint(4)))) as unknown as { element(i: UInt): Float }).element(k.mod(uint(4)));

    // How far a shoot of size 1 reaches from its foot, by form: its leaves, and its wood swollen as far as a pixel's width
    // may ask (`growAA`). And how far its leaves flutter (m).
    const shootReach = new Array<number>(TWIG_FORM_BUCKET_COUNT).fill(0);
    let flutters = 0;
    species.forEach((sp, si) => {
      const b = twigProtoBank.speciesBucket[si], P = twigVerts;
      if (sp.architecture === "palm" || !twigProtoBank.bucketHasSpecies[b]) return;
      for (const l of plainer ? [0, 1, 2, 3, 4] as const : [0, 1, 2] as const) {
        const from = firstCorner(si, l), to = Math.min(P.length / 12, from + cornersOf(b, l) * 3);
        for (let k = from; k < to; k++) {
          const o = k * 12, wood = P[o + 8] > 0.5 ? 0 : Math.abs(P[o + 9]);
          shootReach[b] = Math.max(shootReach[b], Math.hypot(P[o], P[o + 1], P[o + 2]) + wood * 25);
          if (P[o + 8] > 0.5) flutters = Math.max(flutters, P[o + 11] * TWIG_FLUTTER);
        }
      }
    });
    const uShootReach = uniformArray(shootReach, "float");
    /** Whether a species' twigs change form by their size as well (`NEEDLED_STEPS`), if any does. */
    const needled = species.map((_, si) => (needledSpecies(twigProtoBank.speciesDna, looks, scanned)(si) ? 1 : 0));
    const uNeedled = needled.some(Boolean) && !setup.instanced ? uniformArray(needled, "float") : null;
    const needledLast = max(float(1), float(NEEDLED_STEPS.last[0]).add(float(NEEDLED_STEPS.last[1]).div(uTwigReach)));
    /** Each species' first corner of its sparse twigs, and of its few. */
    const uPlainerFrom = uniformArray(species.map((_, si) => new THREE.Vector2(firstCorner(si, 3), firstCorner(si, 4))), "vec2");
    const uBareFrom = bareTwigs ? uniformArray(species.map((_, si) => firstBare(si)), "float") : null;
    const bareFrom = (spIdx: UInt) => uBareFrom!.element(spIdx) as unknown as Float;
    /**
     * A clothed twig's wood is in its sprays' pictures, so it goes with them: one whose needles have fallen (`keepSeason` in
     * its material) is its bare one from then on, each at its own time, and the rest stay as they are. (What `keepsWood` says
     * of a whole tree, by the twig.) With it, how many of a tree's have (0..1), none for a species without bare ones.
     */
    const fallen = (spIdx: UInt, seedVar: Float): THREE.Node<"bool"> =>
      bareFrom(spIdx).greaterThan(-0.5).and(uDrawLeaves.lessThan(0.5).or(seedVar.mul(0.88).add(0.04).lessThan(float(1).sub(speciesR.element(spIdx.mul(SPECIES_ROWS).add(uint(9))).z))));
    const fallenShare = (spIdx: UInt): Float =>
      select(bareFrom(spIdx).lessThan(-0.5), float(0), select(uDrawLeaves.lessThan(0.5), float(1), clamp(float(0.96).sub(speciesR.element(spIdx.mul(SPECIES_ROWS).add(uint(9))).z).div(0.88), 0, 1)));

    const uSliceLut = uniformArray(
      sliceLutByBucketLod.map((e) => new THREE.Vector4(e.sliceIdx, e.baseOffset, e.cap, e.maxVerts)),
      "vec4",
    );
    const uSliceCaps = uniformArray(
      activeSlices.length > 0 ? activeSlices.map((s) => s.cap) : [0],
      "float",
    );

    const twigClear = Fn(() => {
      const m = instanceIndex;
      If(m.equal(uint(0)), () => {
        namedUIntLoop("ck", uint(ASK_ROWS), (ck) => { atomicStore(expandStateStore.element(ck), uint(0)); });
      });
      If(m.lessThan(uint(M)), () => {
        atomicStore(bucketCountsStore.element(m), uint(0));
        twigArgsStore.element(m.mul(uint(5)).add(uint(1))).assign(uint(0));
      });
    })().compute(M);

    /** How far off (m) a tree stands that changes its twigs' form as if at `dist` (`twigDistance`), and how much of a full slice is for one there beside one at `ROOM_FROM`. */
    const roomDistance = (dist: Float): Float => max(dist.sub(12), 0).mul(uTwigReach).add(ROOM_FROM);
    const roomShare = (far: Float): Float => float(ROOM_FROM * ROOM_FROM).div(far.mul(far));
    const wayOver = (d: Float): Float => clamp(d.sub(uLeafBand.y).div(uLeafBand.z.sub(uLeafBand.y)), 0, 1) as unknown as Float;
    const isLeafy = (leafless: THREE.Node<"bool">): THREE.Node<"bool"> =>
      setup.instanced ? float(0).greaterThan(1) : uLeafBand.x.greaterThan(0.5).and(uShadowPass.lessThan(0.5)).and(leafless.not());
    const twigStrideFor = (dist: Float) => setup.instanced ? uint(1) :
      select(
        uShadowPass.greaterThan(0.5),
        select(dist.lessThan(18.0), uint(2), uint(4)),
        select(dist.lessThan(82.0), uint(1), select(dist.lessThan(124.0), uint(2), uint(4))),
      ).toConst();

    const treeGather = computeKernel(
      Fn(() => {
      const id = instanceIndex;
      If(id.lessThan(uActiveCount), () => {
        const vIdx = uint(treesR.element(id.mul(TREE_ROWS).add(3)).w);
        const vw = cambiumVarTwigsR.element(vIdx);
        const tc = uint(vw.y);
        const spIdx = uint(vw.w);
        // (A tree without leaves keeps its sprays for their wood: drawn to the middle distance, where it is under a tenth of a pixel.)
        const leaflessHere = leaflessNow(spIdx);
        // (One that has begun to lose its needles, and its bare twigs with them, goes by its own distance too: `twigExpand`
        // stretches it for those that have theirs.)
        const gone = uBareFrom ? fallenShare(spIdx).toConst() : null;
        const plainOnly = () => gone ? select(bareFrom(spIdx).greaterThan(-0.5), leaflessHere, keepsWood(spIdx)) : keepsWood(spIdx);
        const f0 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)));
        const f1 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(1)));
        // (`detail.twigReach`. Without leaves there are no plain twigs to give way to: the fine wood would just stop.)
        const distTrue = setup.instanced ? f0.w : twigDistance(f0.w, uShadowPass.greaterThan(0.5).or(gone ? leaflessHere.or(gone.greaterThan(0)) : leaflessHere)).toConst();
        const leafy = isLeafy(leaflessHere);
        const dist = (setup.instanced ? distTrue : select(leafy, min(distTrue, uLeafBand.w), distTrue)).toConst() as unknown as Float;
        const over = (setup.instanced ? float(0) : select(leafy, wayOver(distTrue), float(0))).toConst() as unknown as Float;
        const stay = float(1).sub(f1.w);
        const extent = treesR.element(id.mul(TREE_ROWS).add(1));
        const reach = extent.x.mul(0.65).add(extent.z.mul(1.4));
        const active = setup.instanced
          ? f1.x.greaterThan(0).and(dist.lessThan(reach.add(SHOOT_END_M)))
          : select(
          uShadowPass.greaterThan(0.5),
          uShadowImpostors.lessThan(0.5).and(f1.y.greaterThan(0.005)).and(dist.lessThan(72.0)),
          f1.z.mul(stay).greaterThan(0.005),
        );
        // (How far the tree has gone over to its far tier, whose twigs are the few. One without its leaves keeps the rest for their wood.)
        const tiny = plainer ? select(uShadowPass.greaterThan(0.5).or(plainOnly()).or(leafy), float(0), float(1).sub(f1.y)).toConst() : float(0);
        If(active.and(tc.greaterThan(uint(0))), () => {
          const stride = twigStrideFor(dist);
          const effTwigs = tc.add(stride.sub(uint(1))).div(stride);
          const chunksNeeded = effTwigs.add(uint(TWIG_CHUNK_SIZE - 1)).div(uint(TWIG_CHUNK_SIZE));
          if (!setup.instanced) {
            // What this tree will ask of each slice: the share of its twigs `twigExpand` hands each prototype at `dist`.
            // (A needled one's by the size of the twig: a third each as if so many times farther off.)
            const asked = (share: (dist: Float, last: Float) => Float): Float => {
              const own = share(leafy, leafy);
              if (!uNeedled) return own;
              const by = NEEDLED_ASKS.map((k) => share(leafy.mul(k), leafy.mul(k === 1 ? 1 : min(needledLast, float(k))))).reduce((a, b) => a.add(b)).div(NEEDLED_ASKS.length);
              return select((uNeedled.element(spIdx) as unknown as Float).greaterThan(0.5), by, own);
            };
            // (Those with their needles by the distance they change form by, the bare ones by the tree's own.)
            const leafy = gone ? select(gone.greaterThan(0).and(uShadowPass.lessThan(0.5)), twigDistance(dist, leaflessHere), dist).toConst() : dist;
            const strides = gone ? float(stride).div(float(twigStrideFor(leafy))).toConst() : null;
            const near0 = asked((d) => clamp(float(13.5).sub(d).div(6), 0, 1));
            const near1 = (more: (d: Float) => Float) => asked((d, last) => clamp(d.sub(3.5).div(6), 0, 1).mul(clamp(float(88.5).sub(last).div(26), 0, 1)).mul(more(d)));
            const near2 = asked((_, last) => clamp(last.sub(53.5).div(26), 0, 1));
            const inShadow = uShadowPass.greaterThan(0.5);
            const closeShadow = select(dist.lessThan(18.0), float(1), float(0));
            const thinned = plainer ? select(plainOnly(), float(0), float(1)).toConst() : float(0);
            const asLast = float(1).sub(clamp(tiny.mul(4).sub(1).div(3), 0, 1)).toConst();
            const asks = [
              select(inShadow, float(0), near0.mul(asLast)),
              select(inShadow, closeShadow.mul(float(1).sub(thinned)), near1((d) => mix(float(1), clamp(float(SPARSE_FROM[1] + 2).sub(d).div(6), 0, 1), thinned)).mul(asLast)),
              select(inShadow, float(1).sub(closeShadow), select(leaflessHere, float(0), near2.mul(asLast))),
              ...(plainer ? [
                select(inShadow, closeShadow, near1((d) => clamp(d.sub(SPARSE_FROM[0] - 2).div(6), 0, 1)).mul(asLast)).mul(thinned),
                clamp(tiny.mul(4 / 3), 0, 1),
              ] : []),
            ];
            if (gone) {
              const bareAsks = [
                select(inShadow, float(0), clamp(float(13.5).sub(dist).div(6), 0, 1)),
                select(inShadow, closeShadow, clamp(dist.sub(3.5).div(6), 0, 1).mul(clamp(float(88.5).sub(dist).div(26), 0, 1))),
              ];
              asks.forEach((share, lod) => { asks[lod] = mix(share.mul(strides!), bareAsks[lod] ?? float(0), gone); });
            }
            const far = roomDistance(dist).toConst(), bin = clamp(floor(log2(far.div(ROOM_FROM))), 0, ROOM_BINS - 1).toConst();
            const weight = roomShare(far.div(exp2(bin))).toConst();
            asks.forEach((share, lod) => {
              const row = askRow(uint(vw.z).mul(uint(TWIG_LODS)).add(uint(lod)), uint(bin)).toConst(), n = float(effTwigs).mul(share).mul(float(1).sub(over)).ceil().toConst();
              atomicAdd(expandStateStore.element(row), uint(n));
              atomicAdd(expandStateStore.element(row.add(uint(1))), uint(n.mul(weight).mul(ROOM_PARTS).ceil()));
            });
          }
          // How far the wind has moved any of its twigs at most (m, in the variant's measure), for `twigExpand`: the angles of its
          // springs over its whole length (`evalAmbientWindFn`), or its bones as they stand (`evalPromotedPoseFn`).
          const swayed = float(0).toVar();
          if (!setup.instanced) If(uWindCfg.x.greaterThan(0.5), () => {
            const f2 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(2))).toConst();
            const vr0 = variantsR.element(vIdx.mul(uint(3))).toConst(), arm = length(vr0.xz).toConst();
            const phase = max(f2.x, float(0)).toConst(), p0 = uint(floor(phase)).mod(uint(TREE_BONE_PHASE_BINS)).toConst();
            const spring = (bin: UInt, row: number) => treeFrameR.element(uAmbAt.add(vIdx.mul(uint(TREE_BONE_PHASE_BINS)).add(bin).mul(uint(TREE_AMB_SLOT_STRIDE))).add(uint(row)));
            const p1 = p0.add(uint(1)).mod(uint(TREE_BONE_PHASE_BINS)).toConst(), between = fract(phase);
            const trunk = mix(spring(p0, 0).xy, spring(p1, 0).xy, between), limb = mix(spring(p0, 1).x, spring(p1, 1).x, between);
            // (A limb turns about a place up the trunk, under half the height off: 0.45 of it.)
            swayed.assign(length(trunk).add(abs(limb)).mul(abs(f2.y)).mul(arm).mul(1.45));
            If(uWindCfg.x.greaterThan(1.5).and(f2.z.greaterThan(0.5)), () => {
              const bones = uBonesAt.add(uint(clamp(floor(f2.z.sub(1)), float(0), float(TREE_BONE_PROMOTED - 1))).mul(uint(TREE_PROM_SLOT_STRIDE))).add(uint(1)).toConst();
              const count = uint(clamp(floor(variantsR.element(uRigsAt.add(vIdx)).y), float(0), float(engineMaxBones))).toConst();
              namedUIntLoop("cw", count, (cw) => {
                const b0 = treeFrameR.element(bones.add(cw.mul(uint(3)))), b2 = treeFrameR.element(bones.add(cw.mul(uint(3))).add(uint(2)));
                swayed.assign(max(swayed, length(b0.xyz).add(length(vec3(b0.w, b2.x, b2.y)).mul(arm))));
              });
            });
          });
          // (Behind the point of the variant's number, as a share of the farthest.)
          const variantAndSway = float(vIdx).add(clamp(swayed.div(TWIG_SWAY_MOST), 0, 0.996)).toConst();
          // (And behind the point of the number of its first twig, how many of the tree's twigs are the few.)
          const startsAt = (chunk: UInt): Float => float(chunk.mul(uint(TWIG_CHUNK_SIZE))).add(tiny.mul(0.96));
          const appendNear = () => {
            const baseSlot = atomicAdd(expandStateStore.element(uint(0)), chunksNeeded);
            namedUIntLoop("cn", chunksNeeded, (cn) => {
              const dst = baseSlot.add(cn);
              If(dst.lessThan(uint(nearMaxChunks)), () => {
                twigChunksW.element(dst).assign(vec4(float(id), variantAndSway, distTrue, startsAt(cn)));
              });
            });
          };
          if (setup.instanced) appendNear();
          else If(distTrue.lessThan(56.0).and(over.lessThan(1)), appendNear).ElseIf(over.lessThan(1), () => {
            const baseSlot = atomicAdd(expandStateStore.element(uint(1)), chunksNeeded);
            namedUIntLoop("cf", chunksNeeded, (cf) => {
              If(baseSlot.add(cf).lessThan(uint(farMaxChunks)), () => {
                const dst = uint(nearMaxChunks).add(baseSlot).add(cf);
                twigChunksW.element(dst).assign(vec4(float(id), variantAndSway, distTrue, startsAt(cf)));
              });
            });
          });
        });
      });
    })(),
    [64, 1, 1],
  );
  setDispatch(treeGather, Math.max(1, Math.ceil(activeN / 64)));

    /**
     * How much of a slice there is for each tree, times `roomShare` of its distance (`keep` in `twigExpand`): without end where
     * all that is asked fits. Where it does not, the trees that would have more than they ask have that, nearest first, and
     * the others share what is left. (A bin that is part one and part the other is reckoned at the most it can take, so what
     * the shares come to is never over the slice.)
     */
    const roomFor = (slice: number): Float => {
      const { cap } = sliceLutByBucketLod[slice];
      if (cap <= 0) return float(ROOM_FOR_ALL);
      const asked: Float[] = Array.from({ length: ROOM_BINS }, (_, b) => float(atomicLoad(expandStateStore.element(askRow(uint(slice), uint(b))))).toConst());
      const all = asked.reduce((a, b) => a.add(b)).toConst(), got = float(ROOM_FOR_ALL).toVar();
      If(all.greaterThan(cap * 0.98), () => {
        const weighed: Float[] = asked.map((_, b) => float(atomicLoad(expandStateStore.element(askRow(uint(slice), uint(b)).add(uint(1))))).div(ROOM_PARTS * 4 ** b).toConst());
        const room = float(cap * 0.98).toVar(), rest = weighed.reduce((a, b) => a.add(b)).toVar();
        got.assign(room.div(max(rest, float(1e-6))));
        for (let b = 0; b < ROOM_BINS - 1; b++) If(got.mul(weighed[b]).greaterThan(asked[b]), () => {
          room.subAssign(asked[b]);
          rest.subAssign(weighed[b]);
          got.assign(room.div(max(rest, float(1e-6))));
        });
      });
      return got;
    };

    const twigPrepDispatch = Fn(() => {
      const nearCount = umin(atomicLoad(expandStateStore.element(uint(0))), uint(nearMaxChunks));
      const farCount = umin(atomicLoad(expandStateStore.element(uint(1))), uint(farMaxChunks));
      expandDispatchStore.element(uint(0)).assign(nearCount.add(farCount));
      expandDispatchStore.element(uint(1)).assign(uint(1));
      expandDispatchStore.element(uint(2)).assign(uint(1));
      if (!setup.instanced) for (let c = 0; c < STATE_CELLS; c++) {
        const told = [0, 1, 2, 3].map((i) => c * 4 + i).map((k) => k === 0 ? float(nearCount) : k === 1 ? float(farCount) : k < EXPAND_ROWS ? roomFor(k - 2) : float(0));
        twigChunksW.element(uint(maxChunks + c)).assign(vec4(told[0], told[1], told[2], told[3]));
      }
    })().compute(1);

    const wgTwigCounts = workgroupArray("uint", TWIG_LODS).toAtomic() as unknown as { element(idx: UInt): UInt };
    const wgTwigBases = workgroupArray("uint", TWIG_LODS) as unknown as { element(idx: UInt): UInt };

    const twigExpand = computeKernel(
      Fn(() => {
        const chunkSlot = workgroupId.x;
        const inChunk = localId.x;
        // Close shoots use one contiguous queue. Its clamped indirect dispatch already
        // gives the exact number of chunks. Skipping the counters here leaves room for the
        // world transform within WebGPU's eight storage buffers per compute stage.
        const nearCount = setup.instanced ? uint(nearMaxChunks) : uint(stateOf(uint(0))).toConst();
        const farCount = setup.instanced ? uint(0) : uint(stateOf(uint(1))).toConst();
        const validChunk = chunkSlot.lessThan(nearCount.add(farCount)).toConst();

        // Barrier 0: clear workgroup atomic counters for this chunk's bucket.
        If(inChunk.lessThan(uint(TWIG_LODS)), () => {
          atomicStore(wgTwigCounts.element(inChunk), uint(0));
        });
        workgroupBarrier();

        // Per-thread deferred emit records (max 1 emit per LOD slot; 0 in eLocal = none).
        const eLocal = Array.from({ length: TWIG_LODS }, () => uint(0).toVar());
        const eScale = Array.from({ length: TWIG_LODS }, () => float(0).toVar());
        const ePBase = Array.from({ length: TWIG_LODS }, () => uint(0).toVar());
        const outTreeId = float(0).toVar();
        const outGlobalTwig = uint(0).toVar();
        const outBucket = uint(0).toVar();

        If(validChunk, () => {
          const chunkIdx = setup.instanced ? chunkSlot
            : select(chunkSlot.greaterThanEqual(nearCount), uint(nearMaxChunks).add(chunkSlot.sub(nearCount)), chunkSlot);
          const ch = twigChunksR.element(chunkIdx).toConst();
          const vIdx = uint(ch.y);
          const vw = cambiumVarTwigsR.element(vIdx).toConst();
          const spLeafy = uint(vw.w);
          const leafyHere = isLeafy(uDrawLeaves.lessThan(0.5).or(speciesR.element(spLeafy.mul(SPECIES_ROWS).add(uint(9))).z.lessThan(0.001)));
          const own = (setup.instanced ? ch.z : select(leafyHere, min(ch.z, uLeafBand.w), ch.z)).toConst() as unknown as Float;
          const stride = twigStrideFor(own);
          const localTwig = uint(ch.w).add(inChunk).mul(stride);
          const bucket = uint(vw.z).toConst();
          outTreeId.assign(ch.x);
          outBucket.assign(bucket);

          // Warp-uniform whole-tree-inside-frustum fast path (all 64 threads share the exact same tree).
          const wholeTreeIn = (setup.instanced
            ? float(1).greaterThan(0)
            : (() => {
                const T0 = treeTransformById(uint(ch.x));
                const centre = vec3(T0.r0.x, T0.r0.y.add(T0.r1.x.mul(0.5)), T0.r0.z);
                const treeRad = length(vec2(T0.r1.z.mul(1.25), T0.r1.x.mul(0.6))).add(length(T0.r3.xy).mul(T0.r1.x)).add(float(1.0));
                let treeLeast: Float = float(1e9);
                for (let p = 0; p < 6; p++) {
                  const plane = uPlanes.element(p) as unknown as Vec4;
                  treeLeast = min(treeLeast, dot(plane.xyz, centre).add(plane.w));
                }
                return uTwigRoom.x.greaterThan(float(1e5)).or(treeLeast.greaterThan(treeRad));
              })()).toConst();

          If(localTwig.lessThan(uint(vw.y)), () => {
            const globalTwig = uint(vw.x).add(localTwig).toConst();
            outGlobalTwig.assign(globalTwig);
            const seedVar = cambiumTwigsR.element(globalTwig.mul(uint(5)).add(uint(2))).w;
            const spIdx = uint(vw.w);
            const S14 = speciesR.element(spIdx.mul(SPECIES_ROWS).add(uint(14)));
            const pv = umin(uint(floor(clamp(seedVar, 0, 0.9999).mul(3.0))), uint(2));
            const plainerFrom = uPlainerFrom.element(spIdx) as unknown as Vec2;
            const bare = uBareFrom ? fallen(spIdx, seedVar).toConst() : null;
            const plainOnly = () => bare ? select(bareFrom(spIdx).greaterThan(-0.5), bare, keepsWood(spIdx)) : keepsWood(spIdx);
            const plainFrom = () => bare ? select(bare, bareFrom(spIdx), S14.y) : S14.y;
            const dist = bare ? select(bare.or(uShadowPass.greaterThan(0.5)).or(fallenShare(spIdx).lessThanEqual(0)), own, twigDistance(own, leaflessNow(spIdx))).toConst() : own;

            // A twig outside the picture being drawn is left out (`detail.twigTrim`): under a crown that is most of them. Its foot
            // stands where the drawing puts it, but for the wind, which is given room.
            const stillTwig = (setup.instanced ? float(1).greaterThan(0) : leafyHere.not().or(fract(seedVar.mul(29.7)).greaterThanEqual(wayOver(ch.z as unknown as Float)))) as THREE.Node<"bool">;

            const twRoom = float(1e9).toVar();
            const twFootW = float(0).toVar();
            const twSwayed = float(0).toVar();
            const twStretch = float(1).toVar();
            const twLong = float(1).toVar();
            const twSpare = float(0).toVar();
            if (!setup.instanced) {
              If(wholeTreeIn.not().and(stillTwig), () => {
                const T = treeTransformById(uint(ch.x)), fit = fitOf(T);
                const foot = cambiumTwigsR.element(globalTwig.mul(uint(5))).toConst();
                const middle = toWorld(T, fit.point(foot.xyz)).toConst();
                let least: Float = float(1e9);
                for (let p = 0; p < 6; p++) { const plane = uPlanes.element(p) as unknown as Vec4; least = min(least, dot(plane.xyz, middle).add(plane.w)); }
                const share = fract(ch.y).toConst();
                twRoom.assign(least);
                twFootW.assign(foot.w);
                twSwayed.assign(select(share.greaterThan(0.99), float(1e6), share.mul(TWIG_SWAY_MOST).mul(max(float(1), length(foot.xyz).div(max(length(T.vrow0.xz), float(0.1)))))));
                twStretch.assign(max(max(fit.across, fit.crownUp), max(fit.trunkUp, float(0.75))).mul(length(T.r3.xy).add(1)));
                twLong.assign(uShootReach.element(bucket) as unknown as Float);
                twSpare.assign(uTwigRoom.x.add(uTwigRoom.y.mul(length(middle.sub(uCam)))).add(flutters));
              });
            }
            const inPicture = (size: Float): THREE.Node<"bool"> =>
              setup.instanced
                ? float(1).greaterThan(0)
                : wholeTreeIn.or(twRoom.greaterThan(twFootW.mul(size.mul(twLong).add(max(size.sub(1), 0).mul(0.5))).add(twSwayed).mul(twStretch).add(twSpare).negate()));

            const emitLod = (lod: TwigLod, scaleComp: Float, protoOff: Float) => {
              const meta = uSliceLut.element(bucket.mul(uint(TWIG_LODS)).add(uint(lod))) as unknown as Vec4;
              const cap = uint(meta.z);
              // A slice too small for all the trees in view thins them, the same twigs every frame, and the ones kept grow to
              // cover for them: the farther a tree the more (`roomShare`), so that they grow to one size in the picture and
              // the trees in front, which hide the rest, lose least. (Left to the counter, the twigs lost were whichever
              // came last; thinned all alike, a wood's front had one leaf for four, twice as big, and its wood showed.)
              const keep = setup.instanced ? float(1) : clamp(
                stateOf(bucket.mul(uint(TWIG_LODS)).add(uint(2 + lod))).mul(roomShare(roomDistance(own))), 0, 1).toConst();
              const stays = clamp(keep.sub(fract(seedVar.mul(89.3))).mul(10), 0, 1).toConst();
              const kept = select(keep.lessThan(1), stays.div(sqrt(keep)), float(1));
              If(cap.greaterThan(uint(0)).and(stillTwig).and(kept.greaterThan(0.01)), () => {
                If(inPicture(scaleComp.mul(kept)), () => {
                  const localSlot = atomicAdd(wgTwigCounts.element(uint(lod)), uint(1));
                  eLocal[lod].assign(localSlot.add(uint(1)));
                  eScale[lod].assign(scaleComp.mul(kept));
                  ePBase[lod].assign(uint(protoOff).add(pv.mul(uint(meta.w))));
                });
              });
            };

            if (setup.instanced) {
              // Cull individual shoots before emitting vertices. Thin by actual distance to the
              // attachment, never by an integer stride that drops half a tree in one frame.
              const T = treeTransformById(uint(ch.x));
              const root = cambiumTwigsR.element(globalTwig.mul(uint(5))).xyz;
              const fromEye = length(toWorld(T, fitOf(T).point(root)).sub(uCam));
              const weight = shootWeight(fromEye);
              If(weight.greaterThan(0.001), () => {
                const hero = float(1).sub(smoothstep(float(3), float(8), fromEye));
                If(fract(seedVar.mul(3)).lessThan(hero), () => {
                  emitLod(0, weight, S14.x);
                }).Else(() => {
                  emitLod(1, weight, plainFrom());
                });
              });
            } else If(uShadowPass.greaterThan(0.5), () => {
              If(dist.lessThan(18.0), () => {
                if (plainer) If(plainOnly(), () => emitLod(1, float(1.18), plainFrom())).Else(() => emitLod(3, float(1.18), plainerFrom.x));
                else emitLod(1, float(1.18), plainFrom());
              }).Else(() => {
                emitLod(2, float(1.52), S14.z);
              });
            }).Else(() => {
              // Continuous per-twig jittered sub-group tapering & area-preserving dual-emit LOD cross-fade:
              // keeps 100% of shoots at scale 1.0 across 0..54 m with zero thinning or prototype swaps close up.
              const jitter = seedVar.sub(0.5).mul(6.0);
              const isOdd = localTwig.bitAnd(uint(1)).notEqual(uint(0));
              const isPairOdd = localTwig.bitAnd(uint(2)).notEqual(uint(0));
              const wOdd = float(1.0).sub(smoothstep(float(54.0).add(jitter), float(78.0).add(jitter), dist));
              const wPair = float(1.0).sub(smoothstep(float(86.0).add(jitter), float(118.0).add(jitter), dist));
              const subKeep = select(isOdd, wOdd, select(isPairOdd, wPair, float(1.0)));
              const wholeScale = twigGrowth(dist).mul(subKeep).toConst();
              const told = plainer ? turnedFew(fract(ch.w).div(0.96), seedVar) : float(0);
              const few = plainer ? (bare ? select(bare, float(0), told) : told).toConst() : float(0);
              const ofNeedles = uNeedled ? (uNeedled.element(spIdx) as unknown as Float).greaterThan(0.5).toConst() : null;
              const fewScale = ofNeedles ? wholeScale.mul(select(ofNeedles, select(fract(seedVar.mul(71.9)).lessThan(NEEDLED_FEW), float(Math.sqrt(1 / NEEDLED_FEW)), float(0)), float(1))).toConst() : wholeScale;
              if (plainer) If(few.greaterThan(0.005).and(fewScale.greaterThan(0.01)), () => emitLod(4, fewScale.mul(sqrt(few)), plainerFrom.y));
              const finalScale = plainer ? wholeScale.mul(sqrt(float(1).sub(few))).toConst() : wholeScale;
              If(finalScale.greaterThan(0.01), () => {
                // (A needled conifer's small twig as if it stood farther off: `NEEDLED_STEPS`.)
                const sooner = ofNeedles ? select(ofNeedles.and(plainOnly().not()),
                  clamp(float(NEEDLED_STEPS.size).div(max(cambiumTwigsR.element(globalTwig.mul(uint(5))).w, float(0.01))), 1, NEEDLED_STEPS.most), float(1)).toConst() : null;
                const formsAt = sooner ? dist.mul(sooner).toConst() : dist;
                const [w0, w1, last] = twigForms(formsAt, seedVar, sooner ? dist.mul(min(sooner, needledLast)) : dist);
                const w2 = select(bare ? leaflessNow(spIdx).or(bare) : leaflessNow(spIdx), float(0.0), last);
                If(w0.greaterThan(0.005), () => {
                  emitLod(0, finalScale.mul(sqrt(w0)), S14.x);
                });
                const thinned = plainer ? turnedSparse(formsAt, seedVar, spIdx, plainOnly()) : float(0);
                const wPlain = w1.mul(float(1).sub(thinned)), wSparse = w1.mul(thinned);
                If(wPlain.greaterThan(0.005), () => {
                  emitLod(1, finalScale.mul(sqrt(wPlain)), plainFrom());
                });
                if (plainer) If(wSparse.greaterThan(0.005), () => {
                  emitLod(3, finalScale.mul(sqrt(wSparse)), plainerFrom.x);
                });
                If(w2.greaterThan(0.005), () => {
                  emitLod(2, finalScale.mul(sqrt(w2)), S14.z);
                });
              });
            });
          });
        });

        // Barrier 1: flush one global atomicAdd per active LOD per 64-thread workgroup.
        workgroupBarrier();
        If(validChunk.and(inChunk.lessThan(uint(TWIG_LODS))), () => {
          const c = atomicLoad(wgTwigCounts.element(inChunk));
          If(c.greaterThan(uint(0)), () => {
            const meta = uSliceLut.element(outBucket.mul(uint(TWIG_LODS)).add(inChunk)) as unknown as Vec4;
            const mIdx = uint(meta.x);
            wgTwigBases.element(inChunk).assign(atomicAdd(bucketCountsStore.element(mIdx), c));
          });
        });

        // Barrier 2: scatter recorded emits into global twigInstW using workgroup base offsets.
        workgroupBarrier();
        for (let lod = 0; lod < TWIG_LODS; lod++) {
          If(eLocal[lod].greaterThan(uint(0)), () => {
            const meta = uSliceLut.element(outBucket.mul(uint(TWIG_LODS)).add(uint(lod))) as unknown as Vec4;
            const cap = uint(meta.z);
            const slot = wgTwigBases.element(uint(lod)).add(eLocal[lod].sub(uint(1)));
            If(slot.lessThan(cap), () => {
              twigInstW.element(uint(meta.y).add(slot)).assign(vec4(outTreeId, float(outGlobalTwig), eScale[lod], float(ePBase[lod])));
            });
          });
        }
      })(),
      [TWIG_CHUNK_SIZE, 1, 1],
    );
    (twigExpand as unknown as { dispatchSize: THREE.IndirectStorageBufferAttribute }).dispatchSize = expandDispatchAttr;

    const twigFinish = Fn(() => {
      const m = instanceIndex;
      If(m.lessThan(uint(M)), () => {
        const rawCount = atomicLoad(bucketCountsStore.element(m));
        const cap = uint(uSliceCaps.element(m) as unknown as Float);
        twigArgsStore.element(m.mul(uint(5)).add(uint(1))).assign(umin(rawCount, cap));
      });
    })().compute(M);

    const uTwigSliceBase = uniform(0, "uint").onObjectUpdate(({ object }) => (object?.userData.twigSliceBase as number | undefined) ?? 0);

    /** `allLeaves`: for forms without any wood, whose corners need not work out what wood would be. */
    const makeTwigMaterial = (tierMode: 0 | 1, solid = false, allLeaves = false) => {
      const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
      const inst = twigInstR.element(uTwigSliceBase.add(instanceIndex)).toConst();
      const T = treeById(tierMode, uint(inst.x));
      const gTwig = uint(inst.y).mul(uint(5));
      const tw0 = cambiumTwigsR.element(gTwig).toConst();
      const tw1 = cambiumTwigsR.element(gTwig.add(uint(1))).toConst();
      const tw2 = cambiumTwigsR.element(gTwig.add(uint(2))).toConst();
      const tw3 = cambiumTwigsR.element(gTwig.add(uint(3))).toConst();
      const tw4 = cambiumTwigsR.element(gTwig.add(uint(4))).toConst();

      const pvIdx = uint(inst.w).add(vertexIndex).mul(uint(3));
      const pv0 = protoVertsR.element(pvIdx).toConst();
      const pv1 = protoVertsR.element(pvIdx.add(uint(1))).toConst();
      const pv2 = protoVertsR.element(pvIdx.add(uint(2))).toConst();
      const leafMask = allLeaves ? float(1) : pv2.x;

      const fwd = normalize(tw1.xyz);
      const side = normalize(cross(tw2.xyz, fwd).add(vec3(1e-5, 0, 0)));
      const upVec = cross(fwd, side);

      const S9v = T.srow(9);
      const retention = S9v.z;
      const keepSeason = smoothstep(float(1).sub(retention).sub(0.05), float(1).sub(retention).add(0.05), tw2.w.mul(0.88).add(0.04));
      // (Leaves go with the season, and with the host's switch; the wood they sat on stays.)
      const keepVert = select(leafMask.greaterThan(0.5), step(float(0.5), keepSeason).mul(uDrawLeaves), float(1));

      const tScale = tw0.w.mul(inst.z).mul(keepVert);
      // (A far twig stands in for its thinned neighbours at up to twice its size: grown about its middle, not from
      // its foot, or the crown's outline grew with it.)
      const grownBy = max(inst.z, float(1)).sub(1).mul(tw0.w).mul(0.5).mul(keepVert);
      // A spray's wood carries its radius where a leaf carries its translucency (twigs.ts): a tube's, or, negative,
      // a ribbon's, whose corners stand either side of its centre line and whose normal is its axis.
      const isWood = allLeaves ? float(0) : float(1).sub(step(float(0.5), leafMask));
      const rTube = max(pv2.y, float(0)).mul(isWood);
      const rRib = max(pv2.y.negate(), float(0)).mul(isWood);
      // (The slot is a leaf's translucency, and on wood its radius: negative on a ribbon.)
      const leafTrans = pv2.y.mul(float(1).sub(isWood));
      const ribSign = pv0.w.mul(2).sub(1);
      const ribSideL = normalize(cross(pv1.xyz, vec3(0, 1, 0)).add(vec3(1e-6, 0, 0)));
      const localP = pv0.xyz.sub(ribSideL.mul(ribSign.mul(rRib))).mul(tScale).sub(vec3(0, 0, grownBy));
      const rotatedP = side.mul(localP.x).add(upVec.mul(localP.y)).add(fwd.mul(localP.z));

      const intPacked = floor(tw4.w);
      const boneIdxF = floor(intPacked.div(256.0));
      const shell = mod(intPacked, 256.0).div(255.0);
      const boneTF = fract(tw4.w).div(0.99);

      const fit = fitOf(T);
      const bw = boneWindVariant(T, tw0.xyz, vec2(boneIdxF, boneTF));
      const rotTwig = makeRotVec3Gpu(bw.omegaHere);
      const pDisplaced = tw0.xyz.add(rotTwig(rotatedP)).add(bw.dispVar);
      const pFitted = fit.point(pDisplaced);
      const baseWorld = toWorld(T, pFitted);

      const localN = side.mul(pv1.x).add(upVec.mul(pv1.y)).add(fwd.mul(pv1.z));
      const rotNOwn = normalize(dirToWorld(T, fit.normal(rotTwig(localN))));
      const rotLobeN = normalize(dirToWorld(T, fit.normal(rotTwig(tw4.xyz))));

      // Wood under a pixel across is drawn a pixel across and covers its share of it (as the branch wood's
      // ribbons, `uRibbonAA`): a tube swells along its normal, a ribbon stands across the line of sight.
      const toEye0 = cameraPosition.sub(baseWorld);
      const rWood = rTube.add(rRib).mul(tScale);
      const pxWood = rWood.mul(2).mul(uPxPerM).div(max(length(toEye0), float(0.1)));
      const hasWood = step(float(1e-6), rWood);
      const growAA = clamp(float(TWIG_WOOD_PX).div(max(pxWood, float(1e-4))), 1, 24);
      const growBy = mix(float(1), growAA, hasWood.mul(uTwigAA));
      const ribAcross = normalize(cross(rotNOwn, toEye0).add(vec3(1e-6, 0, 0)));
      const isRib = step(float(1e-6), rRib);
      const rotN = normalize(mix(rotNOwn, cross(ribAcross, rotNOwn), isRib));
      const woodOut = ribAcross.mul(ribSign.mul(rRib.mul(tScale).mul(growBy))).add(rotNOwn.mul(rTube.mul(tScale).mul(growBy.sub(1))));
      const woodCover = mix(
        float(1),
        clamp(pxWood.div(TWIG_WOOD_PX), TWIG_WOOD_COVER, 1).mul(smoothstep(float(TWIG_WOOD_FADE[0]), float(TWIG_WOOD_FADE[1]), pxWood)),
        step(float(1.0001), growBy),
      );

      // A spray's thin twigs drop out whole as they shrink (`TWIG_WOOD_THIN`): each from its own width on, by its
      // shoot's number and its spray's, so that the axis they leave is the last to go.
      // (A hanging strand's number is one more: it goes sooner, `TWIG_STRAND_THIN`.)
      const stemTold = max(pv2.w.negate(), float(0));
      const stemNo = fract(stemTold);
      const stemTurn = mix(fract(stemNo.add(tw2.w.mul(7.31))), stemNo, step(stemNo, float(0.03)));
      const thinUnder = mix(float(TWIG_WOOD_THIN), float(TWIG_STRAND_THIN), step(float(1), stemTold));
      const woodKept = mix(float(1), step(stemTurn, clamp(pxWood.div(thinUnder), 0, 1)), step(float(1e-6), stemTold).mul(uTwigAA));

      const flutterAmp = clamp(uWind.z.div(9.0), 0.05, 1.3).mul(pv2.w).mul(leafMask);
      const flutterWave = sin(uTime.mul(6.4).add(dot(baseWorld.xz, vec2(4.3, 5.9))).add(tw2.w.mul(23.0)).add(pv2.z.mul(11.0)));
      const displaced = baseWorld.add(rotNOwn.mul(flutterWave.mul(flutterAmp).mul(0.022)).mul(setup.instanced ? inst.z : float(1))).add(woodOut);

      const f1 = treeFrameR.element(T.id.mul(uint(TREE_FRAME_ROWS)).add(uint(1)));
      const twigShares = setup.instanced ? vec2(float(0), f1.x.mul(float(1).sub(f1.w)))
        : vec2(float(0), select(uShadowPass.greaterThan(0.5), float(1), f1.z.mul(float(1).sub(f1.w))));

      const sunT = dirToTree(T, uSun);
      const sunGrown = setup.instanced ? crownSunDirection(T, fit, sunT)
        : normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z));
      const sunW = cbSunWeightsNode(sunGrown);
      // Sample the foliage where the light reaches it. Far sprays grow to
      // cover culled neighbours, but their light field stays in growth space.
      // (A plain twig's leaf is lit as a whole, by the light and the turn at its middle: halfway to the corner across from
      // its first, the third of the six its two triangles name. Its wood shares corners between neighbouring pieces, and may
      // take the light of the one beside it.)
      const across = uint(inst.w).add(vertexIndex.div(uint(6)).mul(uint(6))).add(uint(2)).mul(uint(3));
      const localM = tierMode === 0 ? localP : pv0.xyz.add(protoVertsR.element(across).xyz).mul(0.5).mul(tScale).sub(vec3(0, 0, grownBy));
      const rotatedM = tierMode === 0 ? rotatedP : side.mul(localM.x).add(upVec.mul(localM.y)).add(fwd.mul(localM.z)).toConst();
      const lightAt = tw0.xyz.add(rotatedM.add(fwd.mul(grownBy)).div(max(inst.z, float(1))));
      const vol = sampleCambiumVol(uint(T.r3.w.add(0.5)), lightAt, sunW);
      const coreShell = smoothstep(float(0.06), float(0.84), shell);
      const coreAo = mix(float(0.56), float(1.04), coreShell).mul(float(1.0).sub(vol.crownDepth.mul(0.22)));
      // (`NeedleSpray.even`: the light of the crown round it changes little from one twig to the next, its own may be three
      // times its neighbour's, and one that stands up over its foot has half as much again by `clumpShade` below.)
      const even = T.srow(16).x;
      const skyAoV = clamp(mix(tw1.w, vol.volSky, even.mul(0.26).add(0.56)).mul(coreAo), 0.02, 1.0);
      const instSunV = clamp(dot(tw3, sunW), float(0.02), float(1.0));
      const baseSunVisV = clamp(mix(instSunV, vol.volSun, float(0.66)), float(0.01), float(1.0));
      const scatterTermV = pow(shell, float(1.25)).mul(0.14).add(vol.volScatter.mul(0.10));
      const clumpShade = mix(clamp(rotatedM.y.mul(fit.crownUp).mul(2.35).add(0.74), 0.32, 1.14), float(0.67), even.mul(0.5));

      const varShift = tw2.w.sub(0.5).mul(0.16).add(pv2.z.sub(0.5).mul(0.18));
      const varMul = vec3(float(1).add(varShift.mul(0.45)), float(1).add(varShift.mul(0.85)), float(1).sub(varShift.mul(0.35)));
      const S0v = T.srow(0);
      const S12v = T.srow(12);
      const S13v = T.srow(13);
      const leafColV = S0v.xyz.mul(T.r2.xyz);
      // (Autumn is the species' colour alone, whatever its picture keeps of its own in summer.)
      const leafGainV = mix(vec3(1.14), leafColV.mul(1.12).div(max(S12v.xyz, vec3(0.04))), max(S13v.w, S9v.w)).mul(varMul);
      const twigWoodColV = T.srow(10).xyz.mul(barkTone(T)).mul(float(0.9).add(tw2.w.mul(0.2)));
      // The sky on a shoot's twigs is the branch's it grows from: what the crown's leaves and the trees round it leave
      // (`hullAt`, `standOn`), what its own box of light does (`branchSky`), and the mean of its bark's shade.
      const twigWoodSkyV = allLeaves ? float(1) : (
        Fn(() => {
          const got = float(1).toVar();
          If(isWood.greaterThan(0.5), () => {
            const hull = hullAt(T, baseWorld);
            const open = max(hull.sky.mul(standOn(T, baseWorld, hull.form, hull.k).sky), float(0.18));
            got.assign(open.mul(mix(float(1), branchSky(vol.volSky, vol.crownDepth), vol.hasVol)).mul(TWIG_BARK_SHADE));
          });
          return got;
        })() as Float
      ).toConst();
      const auxColV = select(leafMask.greaterThan(0.5), S13v.xyz, twigWoodColV);
      const leafLayerV = S12v.w;
      // (A card out of flower is drawn without its blossom: each by its own number, as many of them as `bloom` says.)
      const bareV = flowered ? T.srow(8).z.mul(float(1).sub(smoothstep(pv2.z.sub(0.02), pv2.z.add(0.02), S9v.x))) : float(0);

      mat.positionNode = hoisted(T, displaced, [bw.early]);

      // What its corners hand on to the dots is most of what a small leaf costs a graphics card that draws tile by tile
      // (it keeps every corner of the picture until the tiles are drawn). So what is the same all over a leaf, or as good
      // as, is handed on once, by its first corner, and packed (`once`). Corner by corner go the place in the picture and,
      // close up, the light, the turn and the place. Wood, which has no picture, tells in its place how much of a dot it
      // covers and whether it is still there.
      const tag = tierMode === 0 ? "Near" : "Far", leafy = leafMask.greaterThan(0.5);
      const vAt = varying(vec2(select(leafy, pv0.w, woodCover), select(leafy, pv1.w, woodKept)), `vCbTwig${tag}At`);
      const airAdd = world.air ? intoAir(vec3(0), displaced) : vec3(0);
      const airMul = world.air ? intoAir(vec3(1), displaced).sub(airAdd) : vec3(1);
      const vOf = once(`vCbTwig${tag}Of`,
        packTens(sqrt(auxColV.max(0).div(4)), uint(leafMask.add(0.5))),
        packHalves(leafGainV.x, leafGainV.y),
        packHalves(leafGainV.z, float(0)).bitAnd(uint(0xffff)).bitOr(uint(leafLayerV.add(0.5)).shiftLeft(uint(16))).bitOr(uint(clamp(twigShares.y, 0, 1).mul(255).add(0.5)).shiftLeft(uint(24))),
        packTens(airMul, uint(0)));
      const isLeaf = allLeaves ? float(1) : float(shiftRight(vOf.x, uint(30))).toConst();
      const auxCol = unpackTens(vOf.x).pow2().mul(4).toConst();
      const leafGain = vec3(unpackHalves(vOf.y), unpackHalves(vOf.z.bitAnd(uint(0xffff))).x).toConst();
      const leafLayer = int(shiftRight(vOf.z, uint(16)).bitAnd(uint(255)));
      const share = float(shiftRight(vOf.z, uint(24))).div(255);
      // (A leaf's share of a dot is all of it: it is cut out below, not blended. A twig that drops out part of the way along
      // ends there, cleanly: its fading end would be dithered to dots.)
      if (!solid && !allLeaves) {
        mat.alphaToCoverage = true;
        mat.opacityNode = select(isLeaf.greaterThan(0.5), float(1), vAt.x.mul(step(float(0.5), vAt.y)));
      }
      const leafAlbNode = texture(activeTwigLeafAlbedo, vAt);
      twigLeafNodes.push({ node: leafAlbNode, normal: false });
      const leafNrmNode = tierMode === 0 || flowered ? texture(activeTwigLeafNormal, vAt) : null;
      if (leafNrmNode) twigLeafNodes.push({ node: leafNrmNode, normal: true });

      if (tierMode === 0) {
        const rotSide = normalize(dirToWorld(T, fit.radial(rotTwig(side))));
        const rotFwd = normalize(dirToWorld(T, fit.radial(rotTwig(fwd))));
        // (Its third is a leaf's scattered light, and on wood its sky.)
        const vLight = varying(vec4(skyAoV, baseSunVisV, mix(twigWoodSkyV, scatterTermV, leafMask), clumpShade), "vCbTwigNearLight");
        const vNrm = varying(rotN, "vCbTwigNearNrm");
        const vWorld = varying(displaced, "vCbTwigNearWorld");
        const vTurn = once("vCbTwigNearTurn", packDirection(rotSide), packDirection(rotFwd), packDirection(rotLobeN), packHalves(leafTrans, bareV));
        const vAir = once("vCbTwigNearAir", packHalves(airAdd.x, airAdd.y), packHalves(airAdd.z, float(0)));

        mat.colorNode = Fn(() => {
          handOver(vec2(float(0), share));
          const leafAlbSample = leafAlbNode.depth(leafLayer) as unknown as Vec4;
          const leafNrmSample = leafNrmNode!.depth(leafLayer) as unknown as Vec4;

          const own = unpackHalves(vTurn.w), trans = own.x;
          const cover = flowered ? leafAlbSample.a.mul(float(1).sub(leafNrmSample.w.mul(own.y))) : leafAlbSample.a;
          Discard(isLeaf.greaterThan(0.5).and(cover.lessThan(0.22)));

          const toEye = normalize(cameraPosition.sub(vWorld));
          const geomN = facingNormal(vNrm, toEye);
          const leafTexN = leafNrmSample.xy.mul(2.0).sub(1.0).mul(isLeaf);
          const n = normalize(geomN.add(unpackDirection(vTurn.x).mul(leafTexN.x).add(unpackDirection(vTurn.y).mul(leafTexN.y)).mul(0.45)));
          const lobe = unpackDirection(vTurn.z);
          const macroN = normalize(mix(n, lobe, float(0.68)));

          const leafTexLin = pow(max(leafAlbSample.rgb, vec3(0)), vec3(2.2));
          let albedo = mix(auxCol, leafTexLin.mul(leafGain), isLeaf);
          const snowHere = clamp(smoothstep(float(0.22), float(0.78), n.y).mul(uWeather.y).mul(0.82), 0, 0.88);
          albedo = mix(albedo, vec3(0.86, 0.9, 0.96), snowHere);

          const skyAo = vLight.x;
          const sunCloud = world.sun3d ? world.sun3d(vWorld) : world.sun ? world.sun(vWorld.xz) : float(1);
          const sunVis = vLight.y.mul(sunCloud);
          const skyFactor = shootSky(skyAo, vLight.w, isLeaf);
          const lobeNdl = clamp(dot(lobe, uSun).mul(0.5).add(0.5), 0, 1);
          const ndl = clamp(dot(macroN, uSun).mul(0.68).add(dot(n, uSun).mul(0.32)).mul(0.92).add(0.08), 0, 1);
          const directLit = ndl.mul(mix(float(0.02), float(1.20), pow(sunVis, float(1.14)))).mul(clamp(vLight.w, 0.32, 1.14));
          const groundFill = clamp(macroN.y.negate().mul(0.45).add(0.35), 0, 1).mul(0.12).mul(vec3(0.46, 0.56, 0.34)).mul(mix(float(0.65), float(1.0), skyAo));

          const deepCool = mix(vec3(0.76, 0.90, 1.12), vec3(1.0), smoothstep(float(0.16), float(0.72), skyAo));
          const leafSky = deepCool.mul(skyFactor).mul(mix(float(0.74), float(1.0), smoothstep(float(0.06), float(0.70), skyAo)));
          const skyShade = uShadeTint.mul(mix(vec3(vLight.z), leafSky, isLeaf));
          const sunPop = mix(float(0.92), float(1.32), pow(lobeNdl, float(1.25)).mul(pow(sunVis, float(0.80))));
          let col = albedo.mul(mix(skyShade, uSunTint.mul(sunPop), clamp(directLit, 0, 1)).add(groundFill));

          const skySheen = clamp(macroN.y.mul(0.65).add(0.35), 0, 1).mul(0.08).mul(skyAo).mul(uShadeTint);
          col = col.add(albedo.mul(skySheen));

          const luma = dot(albedo, vec3(0.299, 0.587, 0.114));
          const brightDamp = clamp(float(1.12).sub(luma.mul(0.82)), float(0.24), float(1.0));
          const richAlb = mix(albedo, albedo.mul(albedo).mul(1.55), float(0.20));
          col = col.add(richAlb.mul(auxCol).mul(uSunTint).mul(pow(sunVis, float(0.85))).mul(vLight.z).mul(brightDamp).mul(isLeaf));

          const backAlign = pow(clamp(dot(toEye.negate(), uSun), 0, 1), float(2.6));
          const thru = max(dot(n, uSun).negate(), float(0)).mul(0.42).add(backAlign.mul(0.95));
          const transFactor = mix(trans, clamp(leafNrmSample.z.mul(1.15), 0.1, 1.0), float(0.72));
          const skyThrough = transmittedSky(skyAo, n.y, transFactor, snowHere, uStyle2.y).mul(mix(float(0.68), float(1.0), skyAo));
          col = col.add(albedo.mul(auxCol).mul(uShadeTint).mul(deepCool).mul(skyThrough).mul(brightDamp).mul(isLeaf));
          col = col.add(richAlb.mul(auxCol).mul(uSunTint).mul(thru).mul(transFactor).mul(mix(float(0.15), float(1.0), sunVis)).mul(mix(float(1), sunCloud, uLeafMend)).mul(brightDamp).mul(isLeaf).mul(0.56));

          const halfV = normalize(uSun.add(toEye));
          const gloss = float(0.12).add(uWeather.x.mul(0.14)).mul(float(1).sub(snowHere.mul(0.85)));
          col = col.add(uSunTint.mul(pow(max(dot(n, halfV), float(0)), float(20.0)).mul(gloss).mul(sunVis).mul(isLeaf)));
          return vec4(world.air ? col.mul(unpackTens(vOf.w)).add(vec3(unpackHalves(vAir.x), unpackHalves(vAir.y).x)) : col, 1.0);
        })();
        mat.name = setup.instanced ? "trees-shared-twigs-near" : "trees-cambium-twigs-near";
      } else {
        // (Shorter than 1 where the leaf is bent: it catches as much light as its two ends do between them.)
        const localNM = pv1.xyz.add(protoVertsR.element(across.add(uint(1))).xyz).mul(0.5).toConst();
        const rotNM = normalize(dirToWorld(T, fit.normal(rotTwig(side.mul(localNM.x).add(upVec.mul(localNM.y)).add(fwd.mul(localNM.z))))));
        const toEyeV = normalize(cameraPosition.sub(displaced));
        const geomNV = facingNormal(normalize(mix(rotNM, cross(ribAcross, rotNM), isRib)), toEyeV).mul(length(localNM)).toConst();
        const macroNV = normalize(mix(geomNV, rotLobeN, float(0.68)));
        const snowHereV = clamp(smoothstep(float(0.22), float(0.78), geomNV.y).mul(uWeather.y).mul(0.82), 0, 0.88);
        const skyFactorV = shootSky(skyAoV, clumpShade, leafMask);
        const skyDepthV = mix(float(0.74), float(1.0), smoothstep(float(0.06), float(0.70), skyAoV));
        // (Wood: its branch's sky, with none of the blue of the shade between leaves, which `skyTintV` brings.)
        const skyFactorScaledV = mix(twigWoodSkyV, skyFactorV.mul(skyDepthV), leafMask);
        const skyTintV = mix(float(1), skyAoV, leafMask);
        const skyThroughV = transmittedSky(skyAoV, geomNV.y, leafTrans, snowHereV, uStyle2.y).mul(mix(float(0.68), float(1.0), skyAoV));
        const lobeNdlV = clamp(dot(rotLobeN, uSun).mul(0.5).add(0.5), 0, 1);
        const ndlV = clamp(dot(macroNV, uSun).mul(0.68).add(dot(geomNV, uSun).mul(0.32)).mul(0.92).add(0.08), 0, 1);
        const directLitBaseV = ndlV.mul(mix(float(0.02), float(1.20), pow(baseSunVisV, float(1.14)))).mul(clamp(clumpShade, 0.32, 1.14));
        const sunPopV = mix(float(0.92), float(1.32), pow(lobeNdlV, float(1.25)).mul(pow(baseSunVisV, float(0.80))));
        const skySheenFacV = clamp(macroNV.y.mul(0.65).add(0.35), 0, 1).mul(0.08).mul(skyAoV);
        const backAlignV = pow(clamp(dot(toEyeV.negate(), uSun), 0, 1), float(2.6));
        const thruV = max(dot(geomNV, uSun).negate(), float(0)).mul(0.42).add(backAlignV.mul(0.95));
        const extraSunTermV = pow(baseSunVisV, float(0.85))
          .mul(scatterTermV)
          .add(thruV.mul(leafTrans).mul(mix(float(0.15), float(1.0), baseSunVisV)).mul(0.56));

        const halfVV = normalize(uSun.add(toEyeV));
        const glossV = float(0.12).add(uWeather.x.mul(0.14)).mul(float(1).sub(snowHereV.mul(0.85)));
        const specTermV = pow(max(dot(geomNV, halfVV), float(0)), float(18.0)).mul(glossV).mul(baseSunVisV);

        const vLit = once("vCbTwigFarLit", packHalves(skyFactorScaledV, directLitBaseV), packHalves(snowHereV, extraSunTermV), packHalves(skySheenFacV, skyThroughV), packHalves(sunPopV, skyTintV));
        const from = displaced.sub(cameraPosition);
        const vFar = once("vCbTwigFarAir", packHalves(airAdd.x, airAdd.y), packHalves(airAdd.z, specTermV), packHalves(from.x, from.y), packHalves(from.z, bareV));

        mat.colorNode = Fn(() => {
          if (!solid) handOver(vec2(float(0), share));
          const leafAlbSample = leafAlbNode.depth(leafLayer) as unknown as Vec4;
          const last = unpackHalves(vFar.w);
          const cover = leafNrmNode ? leafAlbSample.a.mul(float(1).sub((leafNrmNode.depth(leafLayer) as unknown as Vec4).w.mul(last.y))) : leafAlbSample.a;
          if (!solid) Discard(isLeaf.greaterThan(0.5).and(cover.lessThan(0.22)));

          const skyAndSun = unpackHalves(vLit.x), snowAndGlow = unpackHalves(vLit.y), sheenAndThrough = unpackHalves(vLit.z), popAndAo = unpackHalves(vLit.w), airAndSpec = unpackHalves(vFar.y);
          const leafTexLin = pow(max(leafAlbSample.rgb, vec3(0)), vec3(2.2));
          const albedo = mix(mix(auxCol, leafTexLin.mul(leafGain), isLeaf), vec3(0.86, 0.9, 0.96), snowAndGlow.x);
          const at = vec3(unpackHalves(vFar.z), last.x).add(cameraPosition);
          const sunCloud = world.sun3d ? world.sun3d(at) : world.sun ? world.sun(at.xz) : float(1);
          const deepCool = mix(vec3(0.76, 0.90, 1.12), vec3(1.0), smoothstep(float(0.16), float(0.72), popAndAo.y));
          const skyShade = uShadeTint.mul(deepCool).mul(skyAndSun.x);
          const groundFill = vec3(0.0207, 0.0252, 0.0153).mul(mix(float(0.65), float(1.0), popAndAo.y));
          let col: Vec3 = albedo.mul(
            mix(skyShade, uSunTint.mul(popAndAo.x), clamp(skyAndSun.y.mul(sunCloud), 0, 1))
              .add(groundFill)
              .add(uShadeTint.mul(sheenAndThrough.x)),
          );
          const luma = dot(albedo, vec3(0.299, 0.587, 0.114));
          const brightDamp = clamp(float(1.12).sub(luma.mul(0.82)), float(0.24), float(1.0));
          const richAlb = mix(albedo, albedo.mul(albedo).mul(1.55), float(0.20));
          col = col.add(richAlb.mul(auxCol).mul(uSunTint.mul(snowAndGlow.y.mul(sunCloud))).mul(brightDamp).mul(isLeaf));
          col = col.add(albedo.mul(auxCol).mul(uShadeTint.mul(deepCool).mul(sheenAndThrough.y)).mul(brightDamp).mul(isLeaf));
          col = col.add(uSunTint.mul(airAndSpec.y.mul(sunCloud).mul(isLeaf)));
          return vec4(world.air ? col.mul(unpackTens(vOf.w)).add(vec3(unpackHalves(vFar.x), airAndSpec.x)) : col, 1.0);
        })();
        mat.name = setup.instanced ? "trees-shared-twigs-reduced" : solid ? "trees-cambium-twigs-few" : "trees-cambium-twigs-far";
      }
      return mat;
    };

    const twigMatNear = makeTwigMaterial(0);
    const twigMatFar = makeTwigMaterial(1);
    materials.push(twigMatNear, twigMatFar);
    // (The fewest-leaved twigs' leaves are a dot or two across: whole leaves, their picture's colour without its outline.
    // Cutting them out keeps the graphics card from hiding what is behind them until each dot is drawn.)
    const twigMatFew = plainer ? makeTwigMaterial(1, true) : twigMatFar;
    if (plainer) materials.push(twigMatFew);
    // (A needled forest is mostly sparse twigs and last ones, all leaves. Drawn by a program of their own they cost a tenth
    // of a millisecond less in 4 at a low detail, for the same picture.)
    const allLeaves = (bucket: number, lod: TwigLod): boolean => {
      if (!uNeedled || !plainer || (lod !== 2 && lod !== 3) || !species.some((_, si) => needled[si] && twigProtoBank.speciesBucket[si] === bucket)) return false;
      return species.every((sp, si) => {
        if (sp.architecture === "palm" || twigProtoBank.speciesBucket[si] !== bucket) return true;
        for (let k = firstCorner(si, lod), to = k + cornersOf(bucket, lod) * 3; k < to; k++) if (twigVerts[k * 12 + 8] < 0.5) return false;
        return true;
      });
    };
    const leafy = activeSlices.map((s) => allLeaves(s.bucket, s.lod));
    const twigMatLeaves = leafy.includes(true) ? makeTwigMaterial(1, false, true) : twigMatFar;
    if (twigMatLeaves !== twigMatFar) materials.push(twigMatLeaves);

    /**
     * The corners of a twig's triangles by number: one that several of them have alike, in every shape drawn with this list,
     * is named once and so worked out once (a leaf's two triangles meet in two).
     */
    const sharedCorners = (bucket: number, lod: TwigLod, corners: number): Uint16Array => {
      const { speciesBucket } = twigProtoBank, P = twigVerts, raw = new Uint32Array(P.buffer, P.byteOffset, P.length), shapes: number[] = [];
      species.forEach((sp, si) => {
        if (sp.architecture !== "palm" && speciesBucket[si] === bucket) for (let v = 0; v < 3; v++) {
          shapes.push(firstCorner(si, lod) + v * corners);
          if (lod === 1 && firstBare(si) >= 0) shapes.push(firstBare(si) + v * corners);
        }
      });
      const alike = (j: number, k: number) => shapes.every((at) => {
        for (let i = 0; i < 12; i++) if (raw[(at + j) * 12 + i] !== raw[(at + k) * 12 + i]) return false;
        return true;
      });
      const list = new Uint16Array(corners), seen = new Map<number, number[]>();
      for (let k = 0; k < corners; k++) {
        let hash = 0;
        for (const at of shapes) for (let i = 0; i < 12; i++) hash = Math.imul(hash ^ raw[(at + k) * 12 + i], 16777619) ^ (hash >>> 15);
        const like = seen.get(hash) ?? [], first = like.find((j) => alike(j, k));
        list[k] = first ?? k;
        if (first === undefined) seen.set(hash, [...like, k]);
      }
      return list;
    };

    const twigMeshes: { mesh: THREE.Mesh; lod: TwigLod; bucket: number; sliceBase: number; cap: number; maxVerts: number }[] = [];
    // (Drawn from the nearest form to the farthest, the sparse one before the last: what a nearer leaf hides already is not
    // worked out.)
    const turn = (lod: TwigLod) => [0, 1, 3, 2, 4].indexOf(lod);
    const nearestFirst = activeSlices.map((s, m) => ({ s, m })).sort((a, b) => turn(a.s.lod) - turn(b.s.lod));
    nearestFirst.forEach(({ s, m }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(s.maxVerts * 3), 3));
      g.setIndex(new THREE.BufferAttribute(sharedCorners(s.bucket, s.lod, s.maxVerts), 1));
      g.setIndirect(twigArgs, m * 20);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
      const mesh = new THREE.Mesh(g, s.lod === 0 ? twigMatNear : s.lod === 4 ? twigMatFew : leafy[m] ? twigMatLeaves : twigMatFar);
      mesh.userData.twigSliceBase = s.baseOffset;
      mesh.frustumCulled = false;
      mesh.name = `trees-${setup.instanced ? "shared" : "cambium"}-twig-b${s.bucket}-l${s.lod}`;
      group.add(mesh);
      geometries.push(g);
      twigMeshes.push({ mesh, lod: s.lod, bucket: s.bucket, sliceBase: s.baseOffset, cap: s.cap, maxVerts: s.maxVerts });
    });

    return {
      get twigLeafAlbedo() {
        return activeTwigLeafAlbedo;
      },
      get twigLeafNormal() {
        return activeTwigLeafNormal;
      },
      swapLeafTextures,
      twigLeafNodes,
      meshes: twigMeshes,
      twigMatNear,
      twigMatFar,
      twigArgs,
      expandDispatchAttr,
      attrs: [twigsAttr, varTwigsAttr, protoVertsAttr, twigInstAttr, expandStateAttr, bucketCountsAttr, twigChunksAttr],
      passes: [twigClear, treeGather, twigPrepDispatch, twigExpand, twigFinish],
      sliceLutByBucketLod,
      cambiumTwigsR,
      cambiumVarTwigsR,
      twigsAttr,
      varTwigsAttr,
      twigVerts,
      firstCorner,
      cornersOf,
      initLeafBytes: { alb: initAlbData, nrm: initNrmData, size: S, layers: L },
      /** The corners of one of a species' plainer shoots, if it has them: their bank, the first and how many. */
      plainerShoot: (si: number, lod: 3 | 4, shape: number): [Float32Array, number, number] | null =>
        plainer ? [twigVerts, firstCorner(si, lod) + shape * cornersOf(twigProtoBank.speciesBucket[si], lod), cornersOf(twigProtoBank.speciesBucket[si], lod)] : null,
      protoVertsR,
    };
  })();

  // ---- Flowers at the shoots' ends (flowers/): a list of their own beside the twigs', for Cambium trees. ----

  const flowerState = (() => {
    if (!flowersToBe) return null;
    const { room, total, most } = flowersToBe;
    const flowersAttr = new THREE.StorageBufferAttribute(new Float32Array(total * FLOWER_FLOATS), 4);
    // (A variant's range, then, past all of them, its flowers' size and reach in its flat picture.)
    const rangesAttr = new THREE.StorageBufferAttribute(new Float32Array(V * 2 * 4), 4);
    const vertsAttr = new THREE.StorageBufferAttribute(new Float32Array(FLOWER_VERTICES * FLOWER_VERTEX_FLOATS), 4);
    const indexAttrs = FLOWER_LAYOUT.map((d) => new THREE.BufferAttribute(new Uint16Array(d.indices), 1));
    const flowersR = storage(flowersAttr, "vec4", (total * FLOWER_FLOATS) / 4).toReadOnly();
    const rangesR = storage(rangesAttr, "vec4", V * 2).toReadOnly();
    const vertsR = storage(vertsAttr, "vec4", (FLOWER_VERTICES * FLOWER_VERTEX_FLOATS) / 4).toReadOnly();
    const uShoot = uniform(new THREE.Vector3(1, 1, 1));
    const uPlainerShoot = uniform(new THREE.Vector2(1, 1));
    /** Works out the flowers and their meshes, the first time any are to be drawn. */
    const fill = () => {
      if (!flowersToBe.pack) return;
      const packed = flowersToBe.pack();
      // (And lets go of what it was worked out from.)
      flowersToBe.pack = null;
      const bank = flowerMeshBank();
      flowersAttr.array.set(packed.flowers.subarray(0, packed.total * FLOWER_FLOATS));
      rangesAttr.array.set(packed.ranges);
      flowersToBe.forms.forEach(({ far, flat }, v) => {
        rangesAttr.array.set([far.size, far.reach], v * 4 + 2);
        rangesAttr.array.set([flat.size, flat.reach], (V + v) * 4);
      });
      vertsAttr.array.set(bank.vertices);
      bank.details.forEach((d, k) => indexAttrs[k].array.set(d.index));
      uShoot.value.set(flowerShoot.wood / flowerShoot.along, 0.5 / flowerShoot.along, flowerShoot.far / flowerShoot.along);
      uPlainerShoot.value.set(flowerShoot.sparse / flowerShoot.along, flowerShoot.few / flowerShoot.along);
      for (const a of [flowersAttr, rangesAttr, vertsAttr, ...indexAttrs]) a.needsUpdate = true;
    };

    // (Room for each form's flowers: the full ones stand within a few metres of the eye.)
    const all = Math.max(1, cap * most);
    const caps = [Math.min(all, 512), Math.min(all, 16_384), Math.min(all, 131_072)];
    const bases = [0, caps[0], caps[0] + caps[1]];
    const instCap = bases[2] + caps[2];
    const instAttr = new THREE.StorageBufferAttribute(new Float32Array(instCap * 4), 4);
    const instW = storage(instAttr, "vec4", instCap);
    const instR = storage(instAttr, "vec4", instCap).toReadOnly();
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(FLOWER_LAYOUT.flatMap((d) => [d.indices, 0, 0, 0, 0])), 5);
    const argsStore = storage(args, "uint", 15);
    const dispatchAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array([0, 1, 1]), 3);
    const dispatchStore = storage(dispatchAttr, "uint", 3);
    // (How many chunks are queued, then how many flowers each form has.)
    const countsAttr = new THREE.StorageBufferAttribute(new Uint32Array(4), 1);
    const countsStore = storage(countsAttr, "uint", 4).toAtomic();
    const maxChunks = Math.min(16_384, cap * Math.ceil(most / FLOWER_CHUNK));
    const chunksAttr = new THREE.StorageBufferAttribute(new Float32Array(maxChunks * 4), 4);
    const chunksW = storage(chunksAttr, "vec4", maxChunks);
    const chunksR = storage(chunksAttr, "vec4", maxChunks).toReadOnly();

    /** How far open a flower is, 0 not out: each opens as the species' bloom passes its rank. */
    const openOf = (bloom: Float, rank: Float) => clamp(bloom.mul(1 + FLOWER_OPENING).sub(rank).div(FLOWER_OPENING), 0, 1);
    const firstVertexOf = (detail: number, rank: Float) =>
      float(FLOWER_LAYOUT[detail].first).add(floor(fract(rank.mul(41.7)).mul(FLOWER_SHAPES - 0.001)).mul(FLOWER_LAYOUT[detail].vertices));

    const clear = Fn(() => {
      atomicStore(countsStore.element(instanceIndex), uint(0));
    })().compute(4);

    const gather = computeKernel(
      Fn(() => {
      const id = instanceIndex;
      If(id.lessThan(uActiveCount), () => {
        const vIdx = uint(treesR.element(id.mul(TREE_ROWS).add(3)).w);
        const range = rangesR.element(vIdx).toConst();
        const f1 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)).add(uint(1)));
        const sp = uint(variantsR.element(vIdx.mul(uint(3)).add(uint(1))).z);
        const bloom = speciesR.element(sp.mul(SPECIES_ROWS).add(uint(9))).x.toConst();
        If(range.y.greaterThan(0).and(bloom.greaterThan(0.001)).and(f1.z.mul(float(1).sub(f1.w)).greaterThan(0.005)), () => {
          // (The first to open come first: a tree with few out queues few.)
          const out = umin(uint(range.y), uint(range.y.mul(bloom).mul(1 + FLOWER_OPENING).ceil()));
          const chunks = out.add(uint(FLOWER_CHUNK - 1)).div(uint(FLOWER_CHUNK));
          const base = atomicAdd(countsStore.element(uint(0)), chunks);
          // (How far the tree has gone over to its far form: its twigs in their growth, or its cards.)
          const gone = setup.shared || setup.instanced
            ? float(1).sub(f1.x)
            : twigGrowth(twigDistance(treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS))).w, leaflessNow(sp))).sub(1).div(TWIG_GROWTH_MOST - 1);
          const size = mix(float(1), range.z, clamp(gone, 0, 1)).toConst();
          const reach = mix(float(1), range.w, clamp(gone, 0, 1)).toConst();
          namedUIntLoop("fc", chunks, (fc) => {
            const at = fc.mul(uint(FLOWER_CHUNK));
            If(base.add(fc).lessThan(uint(maxChunks)), () => {
              chunksW.element(base.add(fc)).assign(vec4(float(id), range.x.add(float(at)), float(umin(out.sub(at), uint(FLOWER_CHUNK))).add(reach.mul(0.998)), floor(size.mul(1024)).add(bloom.mul(0.999))));
            });
          });
        });
        });
      })(),
      [64, 1, 1],
    );
    setDispatch(gather, Math.max(1, Math.ceil(activeN / 64)));

    const prepare = Fn(() => {
      dispatchStore.element(uint(0)).assign(umin(atomicLoad(countsStore.element(uint(0))), uint(maxChunks)));
      dispatchStore.element(uint(1)).assign(uint(1));
      dispatchStore.element(uint(2)).assign(uint(1));
    })().compute(1);

    const expand = computeKernel(
      Fn(() => {
        const chunk = chunksR.element(instanceIndex.div(uint(FLOWER_CHUNK))).toConst();
        const local = instanceIndex.mod(uint(FLOWER_CHUNK));
        If(local.lessThan(uint(chunk.z)), () => {
          const flower = uint(chunk.y).add(local);
          const f0 = flowersR.element(flower.mul(uint(5)));
          const f2 = flowersR.element(flower.mul(uint(5)).add(uint(2))).toConst();
          const rank = f2.w;
          const T = treeById(0, uint(chunk.x));
          const eye = length(toWorld(T, fitOf(T).point(f0.xyz.add(f2.xyz))).sub(uCam)).toConst();
          const own = fract(rank.mul(173.3));
          const size = openOf(fract(chunk.w).div(0.999), rank).mul(floor(chunk.w).div(1024)).toConst();
          const put = (detail: number) => {
            const slot = atomicAdd(countsStore.element(uint(detail + 1)), uint(1));
            If(slot.lessThan(uint(caps[detail])), () => {
              instW.element(uint(bases[detail]).add(slot)).assign(vec4(chunk.x, float(flower), size, firstVertexOf(detail, rank).add(fract(chunk.z))));
            });
          };
          If(size.greaterThan(0.01), () => {
            If(eye.lessThan(mix(float(FLOWER_FULL_M[0]), float(FLOWER_FULL_M[1]), own)), () => put(0))
              .ElseIf(eye.lessThan(mix(float(FLOWER_REDUCED_M[0]), float(FLOWER_REDUCED_M[1]), own)), () => put(1))
              .Else(() => put(2));
          });
        });
      })(),
      [FLOWER_CHUNK, 1, 1],
    );
    (expand as unknown as { dispatchSize: THREE.IndirectStorageBufferAttribute }).dispatchSize = dispatchAttr;

    const finishFlowers = Fn(() => {
      const count = atomicLoad(countsStore.element(instanceIndex.add(uint(1))));
      const most = select(instanceIndex.equal(uint(0)), uint(caps[0]), select(instanceIndex.equal(uint(1)), uint(caps[1]), uint(caps[2])));
      argsStore.element(instanceIndex.mul(uint(5)).add(uint(1))).assign(umin(count, most));
    })().compute(3);

    /** A flower's vertex in the tree's own space, from its shoot's foot, and its normal. */
    const placeVertex = (rows: Vec4[], at: UInt, size: Float, out: Float = float(1)) => {
      const p = vertsR.element(at.mul(uint(2))).toConst();
      const n = vertsR.element(at.mul(uint(2)).add(uint(1))).toConst();
      const y = normalize(rows[1].xyz);
      const x0 = normalize(cross(y, select(abs(y.y).greaterThan(0.95), vec3(1, 0, 0), vec3(0, 1, 0))));
      const z0 = cross(x0, y);
      const turn = fract(rows[2].w.mul(61.3)).mul(Math.PI * 2);
      const x = x0.mul(cos(turn)).add(z0.mul(sin(turn)));
      const z = cross(x, y);
      const into = (q: Vec3) => x.mul(q.x).add(y.mul(q.y)).add(z.mul(q.z));
      // (`out`: as much further along as its shoot is drawn longer. The foot of its stalk stays at the end of the
      // shoot's wood, in among the leaves.)
      const foot = rows[2].xyz.mul(out);
      const inWood = p.w.lessThan(0.5).and(p.y.lessThan(-FLOWER_STALK / 2));
      const from = foot.mul(select(inWood, uShoot.x, float(1))).add(into(p.xyz.add(vec3(0, FLOWER_STALK, 0)).mul(size)));
      return { from, normal: into(n.xyz), part: p.w, along: n.w };
    };
    /** What a flower's parts are coloured, by part (flowers/build.ts `PART`) and how far along it. */
    const partColour = (hex: string) => vec3(...linear(hex).toArray());
    const colourOf = (petal: Vec3, part: Float, along: Float, stalk: Vec3): Vec3 => {
      const c = SOUTHERN_MAGNOLIA_COLOURS;
      const tepal = petal.mul(mix(vec3(0.86, 0.9, 0.72), vec3(1), smoothstep(float(0), float(0.35), along)));
      const stamen = mix(partColour(c.filamentFoot), partColour(c.stamen), smoothstep(float(0.1), float(0.4), along));
      return select(part.lessThan(0.5), stalk, select(part.lessThan(1.5), tepal, select(part.lessThan(2.5), stamen, partColour(c.cone))));
    };
    const sizeOf = (row: Vec4) => floor(row.w).div(1000);
    const rowsOf = (flower: UInt) => [0, 1, 2, 3, 4].map((k) => flowersR.element(flower.mul(uint(5)).add(uint(k))).toConst()) as Vec4[];

    const uBase = uniform(0, "uint").onObjectUpdate(({ object }) => (object?.userData.flowerBase as number | undefined) ?? 0);
    const makeMaterial = (tier: 0 | 1) => {
      const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
      const inst = instR.element(uBase.add(instanceIndex)).toConst();
      const T = treeById(tier, uint(inst.x));
      const rows = rowsOf(uint(inst.y));
      const [f0, f1, f2, f3, f4] = rows;
      const fit = fitOf(T);
      const frame = treeFrameR.element(T.id.mul(uint(TREE_FRAME_ROWS)).add(uint(1))).toConst();
      const seed = fract(f4.w).div(0.99).toConst();
      // (A flower goes in and out with its own shoot as that is drawn, `makeTwigMaterial`: shorter while one form of
      // it gives way to the next, and far off larger, about its middle.)
      const reach = (() => {
        if (!cambiumReal || setup.shared || setup.instanced) return fract(inst.w).div(0.998);
        const sp = uint(variantsR.element(uint(T.r3.w.add(0.5)).mul(uint(3)).add(uint(1))).z).toConst();
        const dist = twigDistance(treeFrameR.element(T.id.mul(uint(TREE_FRAME_ROWS))).w, leaflessNow(sp)).toConst();
        const [w0, w1, w2] = twigForms(dist, seed);
        // (Clear of whichever of the forms being drawn reaches furthest.)
        const out = (form: Float, along: Float) => {
          const long = twigGrowth(dist).mul(sqrt(form));
          return long.mul(along).sub(max(long.sub(1), float(0)).mul(uShoot.y));
        };
        if (!plainerTwigs) return max(out(max(w0, w1), float(1)), out(w2, uShoot.z));
        const thinned = turnedSparse(dist, seed, sp);
        const few = turnedFew(select(keepsWood(sp), float(0), float(1).sub(frame.y)), seed).toConst(), rest = float(1).sub(few);
        return max(
          max(out(max(w0, w1.mul(float(1).sub(thinned))).mul(rest), float(1)), out(w1.mul(thinned).mul(rest), uPlainerShoot.x)),
          max(out(w2.mul(rest), uShoot.z), out(few, uPlainerShoot.y)));
      })();
      // (Its own size in millimetres, however far its tree is stretched from the one it was grown as.)
      const put = placeVertex(rows, uint(inst.w).add(vertexIndex), sizeOf(f4).mul(inst.z).div(max(fit.size, float(0.05))), reach);
      const packedBone = floor(f0.w);
      const shell = mod(packedBone, 256).div(255);
      const bw = boneWindVariant(T, f0.xyz, vec2(floor(packedBone.div(256)), fract(f0.w).div(0.99)));
      const swayed = makeRotVec3Gpu(bw.omegaHere);
      const at = toWorld(T, fit.point(f0.xyz.add(swayed(put.from)).add(bw.dispVar)));
      const n = normalize(dirToWorld(T, fit.normal(swayed(put.normal))));
      mat.positionNode = hoisted(T, at, [bw.early]);

      // (The light where it stands, past its shoot's leaves: its shoot's own, `makeTwigMaterial`, is read at the
      // shoot's foot, inside the crown, and serves where there is no light volume.)
      const sunT = dirToTree(T, uSun);
      const sunW = cbSunWeightsNode(setup.shared ? crownSunDirection(T, fit, sunT) : normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z)));
      // (Its stalk is a piece of its shoot: that one's colour, and the light the shoot's wood has there.)
      const onStalk = put.part.lessThan(0.5);
      const vol = sampleCambiumVol(uint(T.r3.w.add(0.5)), f0.xyz.add(select(onStalk, put.from, f2.xyz)), sunW);
      const inVol = cambiumReal ? vol.hasVol : float(0);
      const ao = mix(float(0.56), float(1.04), smoothstep(float(0.06), float(0.84), mix(shell, float(1), inVol)));
      const sky = Fn(() => {
        const got = clamp(mix(f1.w, vol.volSky, inVol).mul(ao), 0.02, 1).toVar();
        If(onStalk, () => {
          const hull = hullAt(T, at);
          const open = max(hull.sky.mul(standOn(T, at, hull.form, hull.k).sky), float(0.18));
          got.assign(open.mul(mix(float(1), branchSky(vol.volSky, vol.crownDepth), inVol)).mul(TWIG_BARK_SHADE));
        });
        return got;
      })() as Float;
      const sun = clamp(mix(clamp(dot(f3, sunW), 0.02, 1), vol.volSun, inVol.mul(select(onStalk, float(0.66), float(1)))), 0.01, 1);
      const clump = clamp(put.from.y.mul(fit.crownUp).mul(2.35).add(0.74), 0.32, 1.14);
      const stalk = T.srow(10).xyz.mul(barkTone(T)).mul(float(0.9).add(seed.mul(0.2)));

      const tag = tier === 0 ? "Near" : "Far";
      const vWorldShare = varying(vec4(at, frame.z.mul(float(1).sub(frame.w))), `vFlower${tag}World`);
      const vNormalPart = varying(vec4(n, put.part), `vFlower${tag}Normal`);
      const vLight = varying(vec4(sky, sun, put.along, clump), `vFlower${tag}Light`);
      const vPetal = varying(select(onStalk, stalk, f4.xyz), `vFlower${tag}Petal`);
      const airAdd = world.air ? intoAir(vec3(0), at) : null;
      const vAirAdd = airAdd ? varying(airAdd, `vFlower${tag}AirAdd`) : null;
      const vAirMul = airAdd ? varying(intoAir(vec3(1), at).sub(airAdd), `vFlower${tag}AirMul`) : null;

      mat.colorNode = Fn(() => {
        handOver(vec2(float(0), vWorldShare.w));
        const toEye = normalize(cameraPosition.sub(vWorldShare.xyz));
        const face = facingNormal(vNormalPart.xyz, toEye);
        const isPetal = step(float(0.5), vNormalPart.w).mul(float(1).sub(step(float(1.5), vNormalPart.w)));
        let albedo = colourOf(vPetal, vNormalPart.w, vLight.z, vPetal);
        const snow = clamp(smoothstep(float(0.22), float(0.78), face.y).mul(uWeather.y).mul(0.82), 0, 0.88);
        albedo = mix(albedo, vec3(0.86, 0.9, 0.96), snow);
        const cloud = world.sun3d ? world.sun3d(vWorldShare.xyz) : world.sun ? world.sun(vWorldShare.xz) : float(1);
        const sunVis = mix(float(0.02), float(1.2), pow(vLight.y.mul(cloud), float(1.14)));
        // (Deep in the cup less sky comes in.)
        const cup = mix(float(1), mix(float(0.62), float(1), smoothstep(float(0.05), float(0.6), vLight.z)), isPetal);
        const facing = dot(face, uSun);
        const lit = clamp(facing.mul(0.92).add(0.08), 0, 1).mul(sunVis);
        // (Thick petals: a little of the sun on their far side comes through.)
        const through = max(facing.negate(), float(0)).mul(sunVis).mul(isPetal).mul(0.3);
        const skyLit = shootSky(vLight.x, float(0.74), float(1)).mul(mix(float(0.74), float(1), smoothstep(float(0.06), float(0.7), vLight.x))).mul(face.y.mul(0.2).add(0.9)).mul(cup);
        // (White petals pass the sun among themselves: their shade is mostly that light, as bright as the sky's would be
        // and as warm as the petals. By the share taken, shaded petals have as much blue to red as lit ones; photographs
        // show 0.8 to 1 times as much, and the sky alone gives 1.4. Where the sky outshines the sun, its own colour comes back.)
        const luma = vec3(0.21, 0.72, 0.07);
        const passed = uSunTint.mul(vPetal);
        const share = clamp(dot(uSunTint, luma).div(max(dot(uShadeTint, luma), float(1e-4))), 0, 1).mul(0.85).mul(isPetal);
        const shade = mix(uShadeTint, passed.mul(dot(uShadeTint, luma).div(max(dot(passed, luma), float(1e-4)))), share);
        const fill = vec3(0.0207, 0.0252, 0.0153).mul(mix(float(0.65), float(1), vLight.x));
        const petalLit = mix(shade.mul(skyLit), uSunTint, clamp(lit, 0, 1)).add(uSunTint.mul(through));
        // (As `makeTwigMaterial` lights a shoot's wood.)
        const sunPop = mix(float(0.92), float(1.32), pow(facing.mul(0.5).add(0.5), float(1.25)).mul(pow(vLight.y.mul(cloud), float(0.8))));
        const stalkLit = mix(uShadeTint.mul(vLight.x), uSunTint.mul(sunPop), clamp(lit.mul(vLight.w), 0, 1));
        const col = albedo.mul(select(vNormalPart.w.lessThan(0.5), stalkLit, petalLit).add(fill));
        return vec4(vAirAdd && vAirMul ? col.mul(vAirMul).add(vAirAdd) : col, 1);
      })();
      mat.name = `trees-flowers-${tag.toLowerCase()}`;
      return mat;
    };
    const flowerMats = [makeMaterial(0), makeMaterial(1)];
    materials.push(...flowerMats);
    const flowerGeometry = (d: number, index = indexAttrs[d]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(FLOWER_LAYOUT[d].vertices * 3), 3));
      g.setIndex(index);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
      return g;
    };
    const flowerMeshes = FLOWER_DETAILS.map((name, d) => {
      const g = flowerGeometry(d);
      g.setIndirect(args, d * 20);
      const mesh = new THREE.Mesh(g, flowerMats[d === 2 ? 1 : 0]);
      mesh.userData.flowerBase = bases[d];
      mesh.frustumCulled = false;
      mesh.name = `trees-flowers-${name}`;
      group.add(mesh);
      geometries.push(g);
      return mesh;
    });

    /** The flowers of one variant (`uBakeVariant`) in each of the impostor's views (see `ensureBaker`). */
    const bakePiece = (cells: number) => {
      fill();
      const d = 1;
      const g = flowerGeometry(d, new THREE.BufferAttribute(indexAttrs[d].array, 1));
      const a = new Uint32Array(V * 5);
      for (let v = 0; v < V; v++) a.set([FLOWER_LAYOUT[d].indices, rangesAttr.array[v * 4 + 1] * cells, 0, 0, 0], v * 5);
      const bakeArgs = new THREE.IndirectStorageBufferAttribute(a, 5);
      g.setIndirect(bakeArgs, 0);
      const range = rangesR.element(uBakeVariant);
      const flat = rangesR.element(uBakeVariant.add(uint(V)));
      const rows = rowsOf(uint(range.x).add(instanceIndex.div(uint(cells))));
      const sp = uint(variantsR.element(uBakeVariant.mul(uint(3)).add(uint(1))).z).mul(SPECIES_ROWS);
      const size = sizeOf(rows[4]).mul(openOf(speciesR.element(sp.add(uint(9))).x, rows[2].w)).mul(flat.x);
      const put = placeVertex(rows, uint(firstVertexOf(d, rows[2].w)).add(vertexIndex), size, flat.y);
      const vol = sampleCambiumVol(uBakeVariant, rows[0].xyz.add(rows[2].xyz), vec4(0.25, 0.25, 0.25, 0.25));
      return {
        geometry: g,
        args: bakeArgs,
        cell: instanceIndex.mod(uint(cells)),
        at: rows[0].xyz.add(put.from),
        normal: put.normal,
        sky: mix(rows[1].w, vol.volSky, cambiumReal ? vol.hasVol : float(0)),
        albedo: colourOf(rows[4].xyz, put.part, put.along, speciesR.element(sp.add(uint(10))).xyz),
      };
    };

    return {
      meshes: flowerMeshes,
      passes: [clear, gather, prepare, expand, finishFlowers],
      attrs: [flowersAttr, rangesAttr, vertsAttr, instAttr, countsAttr, chunksAttr],
      args,
      dispatchAttr,
      bakePiece,
      fill,
      /** Whether any species that bears them has some out. */
      out: () => plan.variants.some((variant, v) => room[v] > 0 && speciesData[(variant.species * SPECIES_ROWS + 9) * 4] > 0.001),
    };
  })();

  // ---- Distant Octahedral Impostors & Software Visibility Splatting. ----

  const makeImpTex = () => {
    // (No texels of the page's: the graphics card makes a texture cleared to nought, as the page's zeros were, and
    // the bakes draw into it there. Made with no data (`dataReady` false), three makes it on the card and uploads
    // nothing: some 24 MB of zeros a texture the page no longer makes, nor the graphics process stages.)
    const tex = new THREE.DataArrayTexture(null, impLayout.atlasSize, impLayout.atlasSize, impLayout.layers);
    tex.source.dataReady = false;
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.colorSpace = THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.mipmapsAutoUpdate = false;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return freedOnceUploaded(tex);
  };
  const impAlbedoTex = makeImpTex();
  const impAuxTex = makeImpTex();
  /** Whether a card's leaves take their own crown's shade as shoots do (`shadeImpostor`). */
  const asShoots = activeCambiumTwigs && !setup.instanced;

  // TSL hemi-octahedral & octahedral normal codecs matching `src/impostor.ts`.
  const tslHemiOctToDir = (u: Float, v: Float): Vec3 => {
    const a = u.mul(2).sub(1);
    const b = v.mul(2).sub(1);
    const ox = a.add(b).mul(0.5);
    const oz = b.sub(a).mul(0.5);
    const h = max(float(0), float(1).sub(abs(ox)).sub(abs(oz)));
    const dy = clamp(h.mul(1 + IMPOSTOR_COLLAR).sub(IMPOSTOR_COLLAR), -1, 1);
    const rh = sqrt(max(float(0), float(1).sub(dy.mul(dy))));
    const l2 = sqrt(ox.mul(ox).add(oz.mul(oz)));
    return select(l2.lessThan(1e-6), vec3(0, 1, 0), vec3(ox.div(max(l2, float(1e-6))).mul(rh), dy, oz.div(max(l2, float(1e-6))).mul(rh)));
  };

  const tslDirToHemiOct = (d: Vec3): Vec2 => {
    const n = normalize(d);
    const yc = max(n.y, float(-IMPOSTOR_COLLAR));
    const h = yc.add(IMPOSTOR_COLLAR).div(1 + IMPOSTOR_COLLAR);
    const l1 = abs(n.x).add(abs(n.z));
    const ox = float(1).sub(h).mul(n.x.div(max(l1, float(1e-6))));
    const oz = float(1).sub(h).mul(n.z.div(max(l1, float(1e-6))));
    return select(l1.lessThan(1e-6), vec2(0.5, 0.5), vec2(ox.sub(oz).add(1).mul(0.5), ox.add(oz).add(1).mul(0.5)));
  };

  const tslViewBasis = (fwd: Vec3) => {
    const ref = select(abs(fwd.y).greaterThan(0.99), vec3(0, 0, 1), vec3(0, 1, 0));
    const right = normalize(cross(ref, fwd));
    const up = cross(fwd, right);
    return { right, up, fwd };
  };

  const tslOctEncode = (nIn: Vec3): Vec2 => {
    const n = normalize(nIn);
    const l1 = abs(n.x).add(abs(n.y)).add(abs(n.z));
    const x0 = n.x.div(max(l1, float(1e-6)));
    const y0 = n.y.div(max(l1, float(1e-6)));
    const fx = float(1).sub(abs(y0)).mul(select(x0.greaterThanEqual(0), float(1), float(-1)));
    const fy = float(1).sub(abs(x0)).mul(select(y0.greaterThanEqual(0), float(1), float(-1)));
    const ox = select(n.z.lessThan(0), fx, x0);
    const oy = select(n.z.lessThan(0), fy, y0);
    return vec2(ox.mul(0.5).add(0.5), oy.mul(0.5).add(0.5));
  };

  const tslOctDecode = (uv: Vec2): Vec3 => {
    const x0 = uv.x.mul(2).sub(1);
    const y0 = uv.y.mul(2).sub(1);
    const z = float(1).sub(abs(x0)).sub(abs(y0));
    const fx = float(1).sub(abs(y0)).mul(select(x0.greaterThanEqual(0), float(1), float(-1)));
    const fy = float(1).sub(abs(x0)).mul(select(y0.greaterThanEqual(0), float(1), float(-1)));
    const x = select(z.lessThan(0), fx, x0);
    const y = select(z.lessThan(0), fy, y0);
    return normalize(vec3(x, y, z));
  };

  // GPU impostor baker (lazily built on first render so tests without WebGPU incur zero overhead).
  const uBakeVariant = uniform(uint(0));
  const uBakeReversed = uniform(1);
  let impDirty = V > 0;
  let bakeState: {
    rt: THREE.RenderTarget;
    scene: THREE.Scene;
    cam: THREE.OrthographicCamera;
    entries: { geom: THREE.BufferGeometry; args: THREE.IndirectStorageBufferAttribute; mat: THREE.Material }[];
  } | null = null;

  const ensureBaker = () => {
    if (bakeState) return bakeState;
    const rt = new THREE.RenderTarget(impLayout.sheetSize, impLayout.sheetSize, {
      count: 2,
      depthBuffer: true,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });
    rt.textures[0].name = "output";
    rt.textures[1].name = "gbuffer";
    rt.textures[0].colorSpace = THREE.NoColorSpace;
    rt.textures[1].colorSpace = THREE.NoColorSpace;
    rt.textures[0].generateMipmaps = false;
    rt.textures[1].generateMipmaps = false;

    const bakeScene = new THREE.Scene();
    const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    const entries: { geom: THREE.BufferGeometry; args: THREE.IndirectStorageBufferAttribute; mat: THREE.Material }[] = [];

    const padShare = IMPOSTOR_GUTTER / impLayout.cell;
    const usableShare = 1 - 2 * padShare;
    const bakeCount = impLayout.grid * impLayout.grid;

    const makeBakeArgs = (set: Pieces) => {
      const a = new Uint32Array(Math.max(1, V) * 5);
      set.ranges.forEach((r, v) => a.set([r.close?.cardIndexCount ?? r.indexCount, bakeCount, r.firstIndex, r.baseVertex, 0], v * 5));
      return new THREE.IndirectStorageBufferAttribute(a, 5);
    };

    const projectBake = (pVar: Vec3, nVar: Vec3, skyVal: Float, cellIdx: UInt = instanceIndex) => {
      const v = uBakeVariant;
      const b = variantsR.element(v.mul(3).add(2));
      const col = cellIdx.mod(uint(impLayout.grid));
      const row = cellIdx.div(uint(impLayout.grid));
      const fwd = tslHemiOctToDir(float(col).add(0.5).div(impLayout.grid), float(row).add(0.5).div(impLayout.grid));
      const { right, up } = tslViewBasis(fwd);
      const rel = pVar.sub(b.xyz);
      const nx = dot(rel, right).div(b.w);
      const ny = dot(rel, up).div(b.w);
      const nz = dot(rel, fwd).div(b.w);
      const cellU = float(padShare).add(nx.mul(0.5).add(0.5).mul(usableShare));
      const cellV = float(padShare).add(float(0.5).sub(ny.mul(0.5)).mul(usableShare));
      const atlasU = float(col).add(cellU).div(impLayout.grid);
      const atlasV = float(row).add(cellV).div(impLayout.grid);
      const depth01 = clamp(nz.mul(0.5).add(0.5), 0.01, 0.99);
      const clipZ = select(uBakeReversed.greaterThan(0.5), depth01, float(1).sub(depth01));
      const clipPos = vec4(atlasU.mul(2).sub(1), float(1).sub(atlasV.mul(2)), clipZ, float(1));
      const cBounds = vec4(
        float(col).add(padShare).div(impLayout.grid),
        float(row).add(padShare).div(impLayout.grid),
        float(col).add(1 - padShare).div(impLayout.grid),
        float(row).add(1 - padShare).div(impLayout.grid),
      );
      return {
        fwd,
        right,
        up,
        clipPos,
        vFrag: varying(vec2(atlasU, atlasV), "vBakeFrag"),
        vBounds: varying(cBounds, "vBakeBounds"),
        vNorm: varying(nVar, "vBakeNorm"),
        vInfo: varying(vec2(depth01, skyVal), "vBakeInfo"),
      };
    };

    const readVariantSky = (v: UInt, pVar: Vec3): Float => {
      const lo = lightBoxR.element(v.mul(2)).xyz;
      const span = lightBoxR.element(v.mul(2).add(1)).xyz;
      const [cx, cy, cz] = LIGHT_CELLS;
      const col = floor(float(v).div(lightPack.perColumn).add(1e-3));
      const offset = vec3(col.mul(cx), 0, float(v).sub(col.mul(lightPack.perColumn)).mul(cz));
      const dims = vec3(lightPack.width, lightPack.height, lightPack.depth);
      const texel = clamp(pVar.sub(lo).div(max(span, vec3(1e-3))).mul(vec3(cx, cy, cz)), vec3(0.5), vec3(cx - 0.5, cy - 0.5, cz - 0.5)).add(offset);
      return texture3D(lightTex, texel.div(dims), float(0)).g;
    };

    const setupMrt = (m: THREE.MeshBasicNodeMaterial, vFrag: Vec2, vBounds: Vec4, albedo: Vec3, alpha: Float, vNorm: Vec3, vInfo: Vec2, alphaCut = ALPHA_CUT) => {
      m.side = THREE.DoubleSide;
      m.blending = THREE.NoBlending;
      const insideCell = vFrag.x.greaterThanEqual(vBounds.x).and(vFrag.x.lessThanEqual(vBounds.z)).and(vFrag.y.greaterThanEqual(vBounds.y)).and(vFrag.y.lessThanEqual(vBounds.w));
      const keep = Fn(() => {
        Discard(insideCell.not().or(alpha.lessThan(alphaCut)));
        return vec4(sqrt(clamp(albedo, 0, 1)), float(1));
      })();
      m.colorNode = keep;
      m.mrtNode = mrt({
        output: keep,
        gbuffer: vec4(tslOctEncode(vNorm), vInfo.x, vInfo.y),
      });
    };

    const addBakePiece = (set: Pieces, mat: THREE.Material) => {
      if (!meshed(set)) return;
      const args = makeBakeArgs(set);
      const shared = set === dabSets[0] ? nearCards : undefined;
      const geom = shared ? shareBuffers(shared) : new THREE.BufferGeometry();
      if (!shared) {
        // (The drawn meshes' own attributes, not copies: the bake's meshes are freed with them, in `dispose`.)
        const { attributes, index } = piecesAttributes(set);
        for (const [name, a] of attributes) geom.setAttribute(name, a);
        geom.setIndex(index);
        geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
        geom.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
      }
      geom.setIndirect(args, 0);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.frustumCulled = false;
      bakeScene.add(mesh);
      entries.push({ geom, args, mat });
    };

    /** The sky a crown leaves the wood under it and in it (`hullAt`), of a variant as it was grown. */
    const hullSky = (v: UInt, sp: UInt, at: Vec3): Float => {
      const size = variantsR.element(v.mul(3)), S3 = speciesR.element(sp.add(3));
      const high = max(size.x.sub(size.y).mul(0.5), float(0.05)), wide = max(size.z, float(0.05)), least = min(high, wide);
      const p = at.sub(vec3(0, size.y.add(high), 0)).div(vec3(wide, high, wide));
      const out = high.mul(sqrt(max(float(1).sub(p.x.mul(p.x)).sub(p.z.mul(p.z)), float(0))).sub(p.y));
      const leaves = min(max(out.sub(least.mul(0.18)), float(0)), max(S3.y, float(0.15)).mul(least).mul(2));
      const k = S3.x.mul(uStyle3.x).mul(mix(float(0.18), float(1), speciesR.element(sp.add(9)).z));
      return mix(float(0.4), float(1), exp(k.negate().mul(0.6).mul(leaves)));
    };
    /**
     * How open to the sky a card's bare trunk is written down as. The card is lit as leaves are, which under a crown have far
     * less of the sky than a trunk standing there (`shadeImpostor`, `shootSky`): an oak's went dark as its tree became a card.
     * It is given the openness at which a leaf would have the light it has close to, less the bit the leaves' own light
     * through them puts over it. (Where the card can tell its trunk, it lights it as wood instead: `trunkCards`.)
     */
    const trunkSky = (v: UInt, sp: UInt, at: Vec3, sky: Float, high: Float): Float => {
      const vol = sampleCambiumVol(v, at, vec4(1, 0, 0, 0));
      const open = mix(float(0.36), float(1), asShoots ? hullSky(v, sp, at) : mix(float(0.11), float(1), pow(sky, uLight.y.mul(1.18))));
      const seen = open.mul(mix(float(1), branchSky(vol.volSky, vol.crownDepth), vol.hasVol)).mul(barkShade(high, float(1))).mul(0.85);
      // (`shootSky` of a leaf turned about: near enough 0.055 + 0.755 s^1.42, over all of its range.)
      return clamp(asShoots
        ? pow(clamp(seen.sub(0.055).div(0.755), 0, 1), float(0.704)).div(mix(float(1), mix(float(1.04), float(0.8), vol.crownDepth), vol.hasVol))
        : seen.sub(0.17).div(0.77), 0, 1);
    };

    // 1. Bake wood (`woodSets[0]`).
    if (meshed(woodSets[0])) {
      const m = new THREE.MeshBasicNodeMaterial();
      const v = uBakeVariant;
      const vrow1 = variantsR.element(v.mul(3).add(1));
      const sp = uint(vrow1.z).mul(SPECIES_ROWS);
      const aRadial = attribute<"vec4">("aRadial", "vec4");
      const aNormal = attribute<"vec3">("aNormal", "vec3");
      const aWood = attribute<"vec4">("aWood", "vec4");
      const aAxis = attribute<"vec3">("aAxis", "vec3");
      const col = instanceIndex.mod(uint(impLayout.grid));
      const row = instanceIndex.div(uint(impLayout.grid));
      const fwd = tslHemiOctToDir(float(col).add(0.5).div(impLayout.grid), float(row).add(0.5).div(impLayout.grid));
      const ribbon = float(1).sub(step(float(0.25), dot(aNormal, aNormal)));
      const side = normalize(cross(aAxis, fwd).add(vec3(1e-6, 0, 0)));
      const radial = mix(aRadial.xyz, side.mul(aRadial.x), ribbon);
      const b = variantsR.element(v.mul(3).add(2));
      const vrow0 = variantsR.element(v.mul(3));
      const isMainStem = float(1).sub(step(float(0.5), aWood.y));
      const belowCrown = smoothstep(vrow0.y.mul(1.05), vrow0.y.mul(0.65), positionGeometry.y);
      const minStemR = min(b.w.mul(1.15 / (impLayout.cell * usableShare)), aRadial.w.mul(1.75)).mul(isMainStem).mul(belowCrown);
      const rBake = max(aRadial.w, minStemR);
      const pVar = positionGeometry.add(radial.mul(rBake));
      const nVar = normalize(mix(aNormal, normalize(side.mul(sign(aRadial.x)).add(fwd)), ribbon));
      const S1 = speciesR.element(sp.add(1));
      const pale = S1.w.mul(smoothstep(float(0.05), float(0.5), pVar.y.div(max(vrow0.x, float(0.1)))));
      const twigPigment = speciesR.element(sp.add(10));
      const twig = twigBarkShare(aRadial.w, twigPigment);
      const deadStub = step(float(3.5), aWood.w);
      const special = step(float(1.5), aWood.w).mul(float(1).sub(deadStub));
      const boots = step(float(2.5), aWood.w).mul(float(1).sub(deadStub));
      const basesCol = mix(vec3(0.48, 0.37, 0.2), vec3(0.25, 0.16, 0.085), boots);
      const flatBark = mix(S1.xyz, vec3(0.42, 0.4, 0.35), pale.mul(0.7));
      const S4b = speciesR.element(sp.add(4));
      const upB = smoothstep(S4b.z, S4b.w, pVar.y.div(max(vrow0.x, float(0.1))));
      const palmHere = () => speciesR.element(sp.add(7)).w, wasBark = farBark(S4b, upB, flatBark);
      const far = barkMatched ? barkAfar((k) => speciesR.element(sp.add(k)), pVar.y.div(max(vrow0.x, float(0.1))), flatBark) : null;
      const barkCol = far ? orPalm(palmHere, () => wasBark, far.colour) : wasBark;
      const sky = readVariantSky(v, pVar), bareTrunk = isMainStem.mul(smoothstep(vrow0.y.mul(1.2), vrow0.y.mul(0.95), pVar.y));
      const proj = projectBake(pVar, nVar, far ? orPalm(palmHere, () => sky, mix(sky, trunkCards ? barkShade(far.height, float(1)).div(TRUNK_SHADE_FULL) : trunkSky(v, sp, pVar, sky, far.height), bareTrunk)) : sky);
      m.vertexNode = proj.clipPos;
      const albedo = mix(mix(mix(barkCol, twigBarkColor(twigPigment, barkCol), twig.mul(TWIG_FULL)), basesCol, special), vec3(0.45, 0.43, 0.39), deadStub).mul(float(0.9).add(aWood.z.mul(0.2)))
        // (A card's wood is lit as its leaves are: the sun laid over the sky's light, not added to it, a fifth too little on its
        // lit side, and their gloss over it, which makes up for that where they shine and hardly under a pine's needles. A bare
        // trunk is lit as wood there, and has its own colour.)
        .mul(far ? orPalm(palmHere, () => float(plainPhotoBark ? 0.62 : 1), mix(float(CARD_WOOD).sub(speciesR.element(sp.add(11)).z.mul(2)), float(1), trunkCards ? bareTrunk : float(0))) : float(plainPhotoBark ? 0.62 : 1));
      const vCol = varying(albedo, "vBakeWoodCol");
      setupMrt(m, proj.vFrag, proj.vBounds, vCol, float(1), proj.vNorm, proj.vInfo);
      addBakePiece(woodSets[0], m);
      addBakePiece(nearWood.footFar, m);
    }

    // 2. Bake dabs/cards (`dabSets[0]`) and sheets (`sheetSets[0]`).
    const makeBakeLeaf = (set: Pieces, isSheet: boolean) => {
      if (!meshed(set)) return;
      const m = new THREE.MeshBasicNodeMaterial();
      const v = uBakeVariant;
      const vrow1 = variantsR.element(v.mul(3).add(1));
      const sp = uint(vrow1.z).mul(SPECIES_ROWS);
      const aDab = attribute<"vec4">("aDab", "vec4");
      const aNormal = attribute<"vec4">("aNormal", "vec4");
      const aOffset = attribute<"vec4">("aOffset", "vec4");
      const col = instanceIndex.mod(uint(impLayout.grid));
      const row = instanceIndex.div(uint(impLayout.grid));
      const fwd = tslHemiOctToDir(float(col).add(0.5).div(impLayout.grid), float(row).add(0.5).div(impLayout.grid));
      const { right, up } = tslViewBasis(fwd);
      let pVar: Vec3 = positionGeometry;
      if (!isSheet) {
        const ang = aDab.w.mul(6.283);
        const ca = cos(ang);
        const sa = sin(ang);
        const corner = vec2(ca.mul(aDab.x).sub(sa.mul(aDab.y)), sa.mul(aDab.x).add(ca.mul(aDab.y)));
        if (real) {
          const aTangent = attribute<"vec4">("aTangent", "vec4");
          const face = normalize(mix(aOffset.xyz, fwd, float(0.65)));
          const twig = normalize(aTangent.xyz.sub(face.mul(dot(aTangent.xyz, face))).add(vec3(0, 1e-4, 0)));
          const across = cross(face, twig);
          pVar = positionGeometry.add(across.mul(aDab.x.mul(aDab.z))).add(twig.mul(aDab.y.mul(aDab.z)));
        } else {
          pVar = positionGeometry.add(right.mul(corner.x).add(up.mul(corner.y)).mul(aDab.z));
        }
      }
      const S9 = speciesR.element(sp.add(9));
      const keepBake = smoothstep(float(1).sub(S9.z).sub(0.05), float(1).sub(S9.z).add(0.05), aDab.w.mul(0.88).add(0.04));
      pVar = mix(vec3(0), pVar, step(float(0.5), keepBake));
      const nVar = isSheet ? aOffset.xyz : normalize(aNormal.xyz);
      const proj = projectBake(pVar, nVar, readVariantSky(v, pVar));
      m.vertexNode = proj.clipPos;

      const S0 = speciesR.element(sp);
      const S3 = speciesR.element(sp.add(3));
      const S5 = speciesR.element(sp.add(5));
      const kind = S3.z;
      const own = aDab.w;
      const bigCell = float(BIG_CARD).add(floor(own.mul(7.31).add(0.13).fract().mul(BIG_CARDS - 0.001)));
      const nearCount = closeFoliage && !isSheet ? select(fract(aOffset.w).greaterThan(0.12), float(NEAR_CARDS - 1.001), float(NEAR_CARDS - 0.001)) : float(NEAR_CARDS - 0.001);
      const realCell = scanned ? vec2(select(aOffset.w.greaterThan(0.5), bigCell, floor(own.mul(nearCount))), S5.x) : vec2(mod(kind, float(2)).mul(2).add(step(float(0.5), own)), floor(kind.div(2)));
      const paintedCell = vec2(mod(floor(own.mul(4)), float(2)), floor(floor(own.mul(4)).div(2)));
      const painterlyCell = vec2(floor(own.mul(PAINTERLY_VARIANTS - 0.001)), kind);
      const sculptedCell = vec2(mod(floor(own.mul(7.31).fract().mul(2.999)), float(2)), floor(floor(own.mul(7.31).fract().mul(2.999)).div(2)));
      const sheetCell = scanned ? vec2(float(BIG_CARD), S5.x) : real ? vec2(aOffset.w.mul(2), 1) : vec2(select(aOffset.w.equal(float(0)), floor(own.mul(1.999)), float(2)), 0);
      const cell = isSheet ? sheetCell : real ? realCell : look === "painterly" ? painterlyCell : look === "sculpted" ? sculptedCell : paintedCell;
      const cells = isSheet && !real ? vec2(SHEET_COLS, SHEET_ROWS) : scanned ? uCardGrid : real ? vec2(4, Math.ceil(LEAF_KIND_ROWS.length / 2)) : look === "painterly" ? vec2(PAINTERLY_COLS, PAINTERLY_ROWS) : look === "sculpted" ? vec2(SCULPTED_COLS, SCULPTED_ROWS) : vec2(2, 2);
      const uv = cell.add(vec2(aDab.x.mul(0.5), aDab.y.mul(CARD_V)).add(0.5)).div(cells);
      const vUv = varying(uv, "vBakeLeafUv");
      const vCol = varying(S0.xyz.mul(float(1).add(own.sub(0.5).mul(S0.w).mul(0.25))), "vBakeLeafCol");
      const marks = isSheet && sheetAtlas ? sheetAtlas : atlas;
      const tex = markTex(marks, vUv);
      const albedo = vCol.mul(mix(float(1), tex.r.mul(scanned ? PHOTO_TONE : 1.12), uStyle2.w));
      setupMrt(m, proj.vFrag, proj.vBounds, albedo, tex.a, proj.vNorm, proj.vInfo);
      addBakePiece(set, m);
    };
    makeBakeLeaf(dabSets[0], false);
    makeBakeLeaf(sheetSets[0], true);

    // 2b. Bake Cambium 3D twigs (`LOD 1` prototypes) for woody variants.
    if (activeCambiumTwigs && cambiumTwigState && twigProtoBank) {
      for (let bucket = 0; bucket < TWIG_FORM_BUCKET_COUNT; bucket++) {
        if (!twigProtoBank.bucketHasSpecies[bucket]) continue;
        const maxVerts1 = twigProtoBank.bucketMaxVerts[bucket][1];
        if (maxVerts1 <= 0) continue;
        const argsArr = new Uint32Array(Math.max(1, V) * 5);
        for (let v = 0; v < V; v++) {
          const vBucket = Math.round(cambiumReal!.varTwigs[v * 4 + 2]);
          const tc = Math.round(cambiumReal!.varTwigs[v * 4 + 1]);
          argsArr.set([maxVerts1, vBucket === bucket ? tc * bakeCount : 0, 0, 0, 0], v * 5);
        }
        const args = new THREE.IndirectStorageBufferAttribute(argsArr, 5);
        const m = new THREE.MeshBasicNodeMaterial();
        const v = uBakeVariant;
        const vw = cambiumTwigState.cambiumVarTwigsR.element(v);
        const spIdx = uint(vw.w);
        const sp = spIdx.mul(SPECIES_ROWS);
        const S0 = speciesR.element(sp);
        const S9 = speciesR.element(sp.add(9));
        const S12 = speciesR.element(sp.add(12));
        const S13 = speciesR.element(sp.add(13));
        const S14 = speciesR.element(sp.add(14));

        const localTwig = instanceIndex.div(uint(bakeCount));
        const cellIdx = instanceIndex.mod(uint(bakeCount));
        const globalTwig = uint(vw.x).add(localTwig);
        const gTwig = globalTwig.mul(uint(5));
        const tw0 = cambiumTwigState.cambiumTwigsR.element(gTwig).toConst();
        const tw1 = cambiumTwigState.cambiumTwigsR.element(gTwig.add(uint(1))).toConst();
        const tw2 = cambiumTwigState.cambiumTwigsR.element(gTwig.add(uint(2))).toConst();
        const pv = umin(uint(floor(clamp(tw2.w, 0, 0.9999).mul(3.0))), uint(2));
        const pBase = uint(S14.y).add(pv.mul(uint(maxVerts1)));
        const pvIdx = pBase.add(vertexIndex).mul(uint(3));
        const pv0 = cambiumTwigState.protoVertsR.element(pvIdx).toConst();
        const pv1 = cambiumTwigState.protoVertsR.element(pvIdx.add(uint(1))).toConst();
        const pv2 = cambiumTwigState.protoVertsR.element(pvIdx.add(uint(2))).toConst();

        const fwd = normalize(tw1.xyz);
        const side = normalize(cross(tw2.xyz, fwd).add(vec3(1e-5, 0, 0)));
        const upVec = cross(fwd, side);
        const keepBake = smoothstep(float(1).sub(S9.z).sub(0.05), float(1).sub(S9.z).add(0.05), tw2.w.mul(0.88).add(0.04));
        const keepVert = select(pv2.x.greaterThan(0.5), step(float(0.5), keepBake), step(float(0.001), S9.z));
        const localP = pv0.xyz.mul(tw0.w.mul(1.12).mul(keepVert));
        const hung = side.mul(localP.x).add(upVec.mul(localP.y)).add(fwd.mul(localP.z));
        const pVar = tw0.xyz.add(hung);
        // (What the twigs are lit by near to, kept in the picture: a hanging shoot in its own shade, and the lobe it
        // sits on. Left out, the picture of a birch or a spruce was up to twice as bright as the tree.)
        const ownShade = mix(float(1), clamp(hung.y.div(1.12).mul(2.35).add(0.74), 0.32, 1.14).div(0.74), float(0.6));
        const viewDir = tslHemiOctToDir(float(cellIdx.mod(uint(impLayout.grid))).add(0.5).div(impLayout.grid), float(cellIdx.div(uint(impLayout.grid))).add(0.5).div(impLayout.grid));
        // (A ribbon of wood keeps its axis where its normal was: its face is across that, as it was baked before.)
        const ribBake = step(pv2.x, float(0.5)).mul(step(pv2.y, float(-1e-6)));
        const nBake = mix(pv1.xyz, cross(normalize(cross(pv1.xyz, vec3(0, 1, 0)).add(vec3(1e-6, 0, 0))), pv1.xyz), ribBake);
        const leafN = facingNormal(side.mul(nBake.x).add(upVec.mul(nBake.y)).add(fwd.mul(nBake.z)), viewDir);
        const lobeN = cambiumTwigState.cambiumTwigsR.element(gTwig.add(uint(4))).xyz;
        const nVar = normalize(mix(leafN, lobeN, float(0.46)));
        const skyVol = sampleCambiumVol(v, tw0.xyz, vec4(0.25, 0.25, 0.25, 0.25));
        const skyBake = select(skyVol.hasVol.greaterThan(0.5), skyVol.volSky, tw1.w);
        const proj = projectBake(pVar, nVar, skyBake, cellIdx);
        m.vertexNode = proj.clipPos;

        const vUv = varying(vec2(pv0.w, pv1.w), "vBakeCbTwigUv");
        const vLeafMask = varying(pv2.x, "vBakeCbTwigMask");
        const vLeafSeed = varying(pv2.z, "vBakeCbTwigSeed");
        const vVarSeed = varying(tw2.w, "vBakeCbTwigVar");
        const leafAlbNode = texture(cambiumTwigState.twigLeafAlbedo, vUv);
        cambiumTwigState.twigLeafNodes.push({ node: leafAlbNode, normal: false });
        const leafAlbSample = leafAlbNode.depth(int(S12.w.add(0.5))) as unknown as Vec4;
        const leafTexLin = pow(max(leafAlbSample.rgb, vec3(0)), vec3(2.2));
        const retonedLeaf = leafTexLin.div(max(S12.xyz, vec3(0.04))).mul(S0.xyz).mul(1.12);
        const varShift = vVarSeed.sub(0.5).mul(0.16).add(vLeafSeed.sub(0.5).mul(0.18));
        const varMul = vec3(float(1).add(varShift.mul(0.45)), float(1).add(varShift.mul(0.85)), float(1).sub(varShift.mul(0.35)));
        const leafCol = mix(leafTexLin.mul(1.14), retonedLeaf, max(S13.w, S9.w)).mul(varMul);
        const twigCol = speciesR.element(sp.add(10)).xyz;
        const albedo = mix(twigCol, leafCol, vLeafMask).mul(varying(ownShade, "vBakeCbTwigShade"));
        let cover: Float = leafAlbSample.a;
        if (flowered) {
          const blossomNode = texture(cambiumTwigState.twigLeafNormal, vUv);
          cambiumTwigState.twigLeafNodes.push({ node: blossomNode, normal: true });
          const bare = varying(speciesR.element(sp.add(8)).z.mul(float(1).sub(smoothstep(pv2.z.sub(0.02), pv2.z.add(0.02), S9.x))), "vBakeCbTwigBare");
          cover = cover.mul(float(1).sub((blossomNode.depth(int(S12.w.add(0.5))) as unknown as Vec4).w.mul(bare)));
        }
        const alpha = select(vLeafMask.greaterThan(0.5), cover, float(1));
        setupMrt(m, proj.vFrag, proj.vBounds, albedo, alpha, proj.vNorm, proj.vInfo, 0.18);

        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(maxVerts1 * 3), 3));
        const idxArr = new Uint16Array(maxVerts1);
        for (let k = 0; k < maxVerts1; k++) idxArr[k] = k;
        g.setIndex(new THREE.BufferAttribute(idxArr, 1));
        g.setIndirect(args, 0);
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
        g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
        const bakeMesh = new THREE.Mesh(g, m);
        bakeMesh.frustumCulled = false;
        bakeScene.add(bakeMesh);
        entries.push({ geom: g, args, mat: m });
      }
    }

    // 2c. Bake the flowers at the shoots' ends, those the day has out.
    if (flowerState) {
      const m = new THREE.MeshBasicNodeMaterial();
      const piece = flowerState.bakePiece(bakeCount);
      const viewDir = tslHemiOctToDir(float(piece.cell.mod(uint(impLayout.grid))).add(0.5).div(impLayout.grid), float(piece.cell.div(uint(impLayout.grid))).add(0.5).div(impLayout.grid));
      const proj = projectBake(piece.at, facingNormal(piece.normal, viewDir), piece.sky, piece.cell);
      m.vertexNode = proj.clipPos;
      setupMrt(m, proj.vFrag, proj.vBounds, varying(piece.albedo, "vBakeFlowerCol"), float(1), proj.vNorm, proj.vInfo);
      const mesh = new THREE.Mesh(piece.geometry, m);
      mesh.frustumCulled = false;
      bakeScene.add(mesh);
      entries.push({ geom: piece.geometry, args: piece.args, mat: m });
    }

    // 3. Bake palm fronds (`frondSets[0]`).
    if (meshed(frondSets[0]) && palmTex) {
      const m = new THREE.MeshBasicNodeMaterial();
      const v = uBakeVariant;
      const vrow1 = variantsR.element(v.mul(3).add(1));
      const sp = uint(vrow1.z).mul(SPECIES_ROWS);
      const aNormal = attribute<"vec4">("aNormal", "vec4");
      const aUv = attribute<"vec4">("aUv", "vec4");
      const aFrond = attribute<"vec4">("aFrond", "vec4");
      const proj = projectBake(positionGeometry, aNormal.xyz, readVariantSky(v, positionGeometry));
      m.vertexNode = proj.clipPos;
      const S0 = speciesR.element(sp);
      const S7 = speciesR.element(sp.add(7));
      const deadK = clamp(aFrond.y, 0, 1);
      const albedoBase = mix(S0.xyz, S7.xyz, deadK).mul(aFrond.z);
      const vUv = varying(aUv.xy, "vBakeFrondUv");
      const vCol = varying(albedoBase, "vBakeFrondCol");
      const tex = texture(palmTex, vUv);
      palmNodes.push(tex);
      setupMrt(m, proj.vFrag, proj.vBounds, vCol, tex.a, proj.vNorm, proj.vInfo);
      addBakePiece(frondSets[0], m);
    }

    bakeState = { rt, scene: bakeScene, cam: bakeCam, entries };
    return bakeState;
  };

  /**
   * Draw, and say whether everything asked for could be: where a host has the programs made beside its frames, a mesh
   * whose program is not there yet is left out without a word. One that failed never comes, so it is not waited for.
   */
  const drawnWhole = (renderer: THREE.WebGPURenderer, draw: () => void): boolean => {
    type Lookup = { get?: (o: object) => { pipeline?: object; error?: boolean } | undefined };
    const programs = (renderer as unknown as { _pipelines?: Lookup & { isReady?: (o: object) => boolean; backend?: Lookup } })._pipelines;
    const asked = programs?.isReady;
    if (!programs || typeof asked !== "function") { draw(); return true; }
    const own = Object.hasOwn(programs, "isReady");
    const failed = (o: object): boolean => { const program = programs.get?.(o)?.pipeline; return !!program && programs.backend?.get?.(program)?.error === true; };
    let whole = true;
    programs.isReady = (o) => { const there = asked.call(programs, o); if (!there && !failed(o)) whole = false; return there; };
    try { draw(); } finally {
      if (own) programs.isReady = asked;
      else delete programs.isReady;
    }
    return whole;
  };

  const bakeImpostors = (renderer: THREE.WebGPURenderer) => {
    activeRenderer = renderer;
    if (V === 0) return;
    const state = ensureBaker();
    const prevTarget = renderer.getRenderTarget();
    const prevMrt = renderer.getMRT();
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();
    const prevAutoClear = renderer.autoClear;
    try {
      renderer.setMRT(null);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = false;
      uBakeReversed.value = renderer.reversedDepthBuffer ? 1 : 0;
      for (let v = 0; v < V; v++) {
        uBakeVariant.value = v;
        for (const e of state.entries) e.geom.indirectOffset = v * 20;
        renderer.setRenderTarget(state.rt);
        renderer.clear();
        // (Not all of it yet: what was baked before stays, and the next frame tries again. Every variant is drawn with the same programs, so the first one tells.)
        if (!drawnWhole(renderer, () => renderer.render(state.scene, state.cam))) return;
        const layer = Math.floor(v / impLayout.perLayer);
        const inLayer = v % impLayout.perLayer;
        const dstX = (inLayer % impLayout.perRow) * impLayout.sheetSize;
        const dstY = Math.floor(inLayer / impLayout.perRow) * impLayout.sheetSize;
        const isLast = v === V - 1;
        impAlbedoTex.mipmapsAutoUpdate = isLast;
        impAuxTex.mipmapsAutoUpdate = isLast;
        renderer.copyTextureToTexture(state.rt.textures[0], impAlbedoTex, null, new THREE.Vector3(dstX, dstY, layer));
        renderer.copyTextureToTexture(state.rt.textures[1], impAuxTex, null, new THREE.Vector3(dstX, dstY, layer));
      }
      impDirty = false;
    } finally {
      renderer.setMRT(prevMrt);
      renderer.setClearColor(prevClear, prevAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  };

  // Shared hemi-octahedral G-buffer sampling and shading helpers for both `impMat` and `trees-splats`.
  // (The atlas's layout, which its number of variants chooses, as uniforms: the impostors' and splats' shaders
  // are a stand-in's too, `createTreesStandIn`.)
  const impPadShare = IMPOSTOR_GUTTER / impLayout.cell;
  const impUsableShare = 1 - 2 * impPadShare;
  /** The gutter's share of a cell, the rest's, and the bounds a place in a cell is held to. */
  const uImpPad = uniform(new THREE.Vector4(impPadShare, impUsableShare, impPadShare * 0.5, 1 - impPadShare * 0.5));
  /** Sheets to a layer and to a row, a sheet's texels, and the atlas's. */
  const uImpSlots = uniform(new THREE.Vector4(impLayout.perLayer, impLayout.perRow, impLayout.sheetSize, impLayout.atlasSize));
  const uImpSheetScale = uniform(impLayout.sheetSize / impLayout.atlasSize);
  const impCellUv = (ci: Float, cj: Float, sx: Float, sy: Float, slotOff: Vec2): Vec2 => {
    const cu = clamp(uImpPad.x.add(sx.mul(0.5).add(0.5).mul(uImpPad.y)), uImpPad.z, uImpPad.w);
    const cv = clamp(uImpPad.x.add(float(0.5).sub(sy.mul(0.5)).mul(uImpPad.y)), uImpPad.z, uImpPad.w);
    return slotOff.add(vec2(ci.add(cu), cj.add(cv)).div(impLayout.grid).mul(uImpSheetScale));
  };
  const impHemiSimplex = (oct: Vec2) => {
    const maxC = impLayout.grid - 1;
    const gu = clamp(oct.x.mul(impLayout.grid).sub(0.5), 0, maxC - 1e-5);
    const gv = clamp(oct.y.mul(impLayout.grid).sub(0.5), 0, maxC - 1e-5);
    const i0 = floor(gu);
    const j0 = floor(gv);
    const fu = gu.sub(i0);
    const fv = gv.sub(j0);
    const diag = fu.greaterThanEqual(fv);
    const i1 = select(diag, i0.add(1), i0);
    const j1 = select(diag, j0, j0.add(1));
    const i2 = i0.add(1);
    const j2 = j0.add(1);
    const w0 = select(diag, float(1).sub(fu), float(1).sub(fv));
    const w1 = select(diag, fu.sub(fv), fv.sub(fu));
    const w2 = select(diag, fv, fu);
    return { i0, j0, w0, i1, j1, w1, i2, j2, w2 };
  };
  /**
   * How much of a card's texel is its tree's bare trunk, and the light it has there as near wood has it (`nearLight`). The
   * leaves' light over it could be made right for one crown and one sun at a time: a pale trunk lost their tint and gloss, an
   * oak's in the open lost a sixth of its light. `shade`: the sky its cracks leave it, which its card has written down in
   * the place of the leaves' openness.
   */
  const trunkOnCard = (Tf: TreeRows, grownAt: Vec3): Float => {
    // (As far off its foot's middle as its trunk strays: a leaning sycamore's, half as far as it is high. In the row of its lobes' number, which no realistic crown has.)
    const off = length(grownAt.xz), stray = max(grownAt.y, float(0)).mul(Tf.vrow1.w), thick = Tf.vrow0.w;
    const near = smoothstep(thick.mul(2.5).add(stray.mul(1.5)), thick.mul(2).add(stray.mul(1.1)), off);
    const low = smoothstep(Tf.vrow0.y.mul(1.2), Tf.vrow0.y.mul(0.95), grownAt.y).mul(near);
    return grown.some((g) => g.palm) ? low.mul(float(1).sub(step(float(0.5), Tf.srow(7).w))) : low;
  };
  const trunkCardLight = (Tf: TreeRows, at: Vec3, n: Vec3, own: { volSky: Float; volSun: Float; crownDepth: Float; hasVol: Float }, shade: Float, cloud: Float, toEye: Vec3): { light: Vec3; sheen: Vec3 } => {
    const hull = hullAt(Tf, at), stand = standOn(Tf, at, n, hull.k);
    const sunIn = exp(hull.k.negate().mul(hull.leafy(uSun))).mul(stand.sun).mul(cloud);
    const above = at.y.sub(Tf.r0.y);
    const foot = mix(float(0.82), float(1), smoothstep(float(0), float(1.1), above)).mul(mix(float(0.8), float(1), smoothstep(float(0), float(0.28), above)));
    const seen = mix(float(0.36), float(1), hull.sky.mul(stand.sky)).mul(foot), box = ownWoodSun(own);
    const sky = uShadeTint.mul(underCrown(seen)).mul(seen).mul(mix(float(1), branchSky(own.volSky, own.crownDepth), own.hasVol)).mul(shade);
    const lit = clamp(sunIn, float(0), float(1));
    const bounce = mix(uShadeTint, uSunTint, float(0.42).mul(lit)).mul(mix(float(0.06), float(0.16), lit).add(clamp(n.y.negate(), float(0), float(1)).mul(0.1))).mul(foot);
    const sun = smoothstep(float(-0.2), uStyle3.y, dot(n, uSun)).mul(sunIn).mul(box).mul(foot);
    const sheen = pow(max(dot(n, normalize(uSun.add(toEye))), float(0)), float(14)).mul(0.045).mul(uBarkOn).mul(box).mul(sunIn).mul(foot);
    return { light: sky.add(bounce).add(uSunTint.mul(sun)).mul(float(1).sub(uWeather.x.mul(0.3))), sheen: uSunTint.mul(sheen) };
  };
  const shadeImpostor = (
    Tf: TreeRows,
    fitF: ReturnType<typeof fitOf>,
    sumCol: Vec4,
    sumAux: Vec4,
    worldAt: Vec3,
    crownBound?: Vec4,
    /** Where in the grown crown the texel is, for the crown's own shade on it, as its twigs take it (Cambium). */
    grownAt?: Vec3,
    /** Whether the dot shows any of the tree: most of a card does not, and a dot thrown away goes on being worked out. */
    shown?: THREE.Node<"bool">,
  ): Vec3 => {
    const invA = float(1).div(max(sumCol.a, float(1e-4)));
    const albedoSqrt = sumCol.rgb.mul(invA);
    let albedo: Vec3 = albedoSqrt.mul(albedoSqrt).mul(Tf.r2.xyz);
    const aux = sumAux.mul(invA);
    const nWorld = normalize(dirToWorld(Tf, fitF.normal(tslOctDecode(aux.xy))));
    albedo = mix(albedo, vec3(0.86, 0.9, 0.96), clamp(smoothstep(float(0.22), float(0.78), nWorld.y).mul(uWeather.y).mul(0.8), 0, 0.85));
    const own = grownAt && asShoots
      ? (() => {
          const sunT = dirToTree(Tf, uSun);
          return sampleCambiumVol(uint(Tf.r3.w.add(0.5)), grownAt, cbSunWeightsNode(normalize(vec3(sunT.x.mul(Tf.r3.z), sunT.y, sunT.z))));
        })()
      : null;
    const ownSun = own ? mix(float(1), mix(float(0.02), float(1.2), pow(own.volSun, float(1.14))), own.hasVol) : float(1);
    const sky = own ? aux.w.mul(mix(float(1), mix(float(1.04), float(0.8), own.crownDepth), own.hasVol)) : aux.w;
    // Sample 3D shadow on the sun-facing front crown shell so flat camera-facing impostors
    // never slice themselves diagonally against the sun-facing ortho shadow billboard plane.
    const crownInfo =
      crownBound ??
      (() => {
        const bImp = variantsR.element(uint(Tf.r3.w).mul(3).add(2));
        const cc = toWorld(Tf, fitF.point(bImp.xyz));
        const cr = max(fitF.across.mul(Tf.r3.z), fitF.crownUp).mul(bImp.w);
        return vec4(cc.x, cc.y, cc.z, cr);
      })();
    const crownCentre = crownInfo.xyz;
    const crownRad = crownInfo.w;
    const backOff = max(float(0), dot(crownCentre.sub(worldAt), uSun));
    const shadowAt = worldAt
      .add(uSun.mul(backOff.add(crownRad.mul(0.55)).add(float(0.95))))
      .add(nWorld.mul(crownRad.mul(0.18)));
    const cloudHere = world.sun3d ? world.sun3d(shadowAt) : world.sun ? world.sun(vec2(worldAt.x, worldAt.z)) : float(1);
    // (What the host gives is asked at every dot: it may read a picture, which is not for a branch.)
    const cloud = shown && (world.sun3d || world.sun) ? cloudHere.toVar() : cloudHere;
    const lightOf = (): Vec3 => {
      const stand = standOn(Tf, worldAt, nWorld, Tf.srow(3).x.mul(uStyle3.x));
      const toEye = normalize(cameraPosition.sub(worldAt));

      let litCol: Vec3;
      if (lobed) {
        const grey = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        albedo = max(mix(vec3(grey), albedo, uStyle5.x), vec3(0));
        const lum = (c: Vec3): Float => dot(c, vec3(0.2126, 0.7152, 0.0722));
        const hueOf = (hue: Vec3, by: Float): Vec3 => mix(albedo, hue.mul(lum(albedo).div(max(lum(hue), float(1e-4)))), by);
        const shade = hueOf(vec3(0.07, 0.4, 0.62), uStyle4.w.mul(0.8)).mul(uShadeTint).mul(sky.mul(stand.sky));
        const lit = hueOf(vec3(0.6, 0.85, 0.12), uStyle4.z.mul(0.7)).mul(uSunTint).mul(uStyle5.w);
        const raw = clamp(smoothstep(uStyle2.z.negate(), uStyle3.y, dot(nWorld, uSun)).mul(stand.sun).mul(cloud), 0, 1);
        const bands = max(uStyle.y, float(1));
        const kLit = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x);
        const edge = pow(float(1).sub(max(dot(nWorld, toEye), float(0))), float(2));
        const rimCol = albedo.mul(Tf.srow(2).xyz).mul(uSunTint).mul(cloud).add(albedo.mul(uShadeTint).mul(stand.sky).mul(0.35)).mul(uStyle5.y).mul(2.2);
        const thru = albedo.mul(Tf.srow(2).xyz).mul(uSunTint).mul(uStyle2.y.mul(0.8).mul(cloud)).mul(throughView(nWorld, toEye, float(0.5)));
        litCol = mix(shade, lit, kLit).add(rimCol.mul(edge)).add(thru);
      } else {
        const raw = clamp(smoothstep(uStyle2.z.negate(), uStyle3.y, dot(nWorld, uSun)).mul(stand.sun).mul(cloud).mul(ownSun), 0, 1);
        const bands = max(uStyle.y, float(1));
        const kLit = mix(raw, floor(raw.mul(bands).add(0.5)).div(bands), uStyle.x);
        const sggxRow = Tf.srow(11);
        const sv = clamp(sggxRow.y, float(0.35), float(2.0));
        const hVec = normalize(uSun.add(toEye).add(vec3(0, 1e-5, 0)));
        const cosH = dot(hVec, nWorld);
        const qSggx = max(float(1e-3), float(1).sub(cosH.mul(cosH)).add(cosH.mul(cosH).div(sv.mul(sv))));
        const dSggx = float(1 / Math.PI).div(sv.mul(qSggx).mul(qSggx));
        const ndl = dot(uSun, nWorld);
        const ndv = dot(toEye, nWorld);
        const sigL = sqrt(max(float(0.04), float(1).sub(ndl.mul(ndl)).add(ndl.mul(ndl).mul(sv.mul(sv)))));
        const sigV = sqrt(max(float(0.04), float(1).sub(ndv.mul(ndv)).add(ndv.mul(ndv).mul(sv.mul(sv)))));
        const sggxSpec = min(float(0.28), dSggx.div(max(float(0.25), sigL.add(sigV).mul(4))).mul(sggxRow.z).mul(1.2)).mul(kLit).mul(cloud);
        const windAct = clamp(uWind.z.div(11.0), float(0), float(1))
          .mul(float(0.55).add(float(0.45).mul(sin(uTime.mul(3.4).add(Tf.r0.x.mul(0.19)).add(Tf.r0.z.mul(0.17)).add(Tf.r2.w.mul(6.283))))));
        const graze = pow(clamp(float(1).sub(abs(ndv)), float(0), float(1)), float(1.4));
        const underFlash = clamp(sggxRow.w.mul(windAct).mul(float(0.35).add(graze.mul(0.65))), float(0), float(0.22));
        const sunFlashGate = mix(float(0.20), float(1.0), kLit);
        const flashedAlbedo = albedo.mul(mix(vec3(1.0), vec3(1.36, 1.44, 1.22), underFlash.mul(sunFlashGate)));
        const thru = flashedAlbedo.mul(Tf.srow(2).xyz).mul(uSunTint).mul(uStyle2.y.mul(0.30).mul(cloud)).mul(throughView(nWorld, toEye, float(0.5)));
        const plainSky = vec3(mix(float(0.17), float(0.94), pow(clamp(sky, float(0), float(1)), float(0.96))));
        const impSky = own
          ? mix(plainSky, mix(vec3(0.76, 0.90, 1.12), vec3(1.0), smoothstep(float(0.16), float(0.72), sky)).mul(shootSky(sky, float(0.74), float(1))), own.hasVol)
          : plainSky;
        litCol = flashedAlbedo.mul(mix(uShadeTint.mul(impSky.mul(max(stand.sky, float(0.40)))), uSunTint.mul(0.94), kLit)).add(uSunTint.mul(sggxSpec)).add(thru);
        if (trunkCards && own && grownAt) {
          const both = litCol.toVar();
          // (Most of what shows is crown, and one row tells it so. The rows that only a trunk asks for are read below it, where
          // they are asked for: as constants of the tree's they were read at every dot of its card.)
          If(grownAt.y.lessThan(Tf.vrow0.y.mul(1.2)), () => {
            const rowOf = (k: number) => speciesR.element(uint(Tf.vrow1.z).mul(SPECIES_ROWS).add(k)) as unknown as Vec4;
            const T: TreeRows = { ...Tf, r5: treesR.element(Tf.id.mul(TREE_ROWS).add(5)) as unknown as typeof Tf.r5, srow: ((k: number) => (k === 7 || k === 9 ? rowOf(k) : Tf.srow(k))) as unknown as typeof Tf.srow };
            const trunk = trunkOnCard(T, grownAt).toConst();
            If(trunk.greaterThan(0.004), () => {
              // (The second picture of a card is cleared to 1 in its last channel, so past a trunk's edge its shade is mixed with that.)
              const shade = clamp(sumAux.w.sub(float(1).sub(min(sumCol.a, float(1)))).mul(invA), 0, 1).mul(TRUNK_SHADE_FULL);
              const wood = trunkCardLight(T, toWorld(T, fitF.point(grownAt)), nWorld, own, shade, cloud, toEye);
              both.assign(mix(both, albedoSqrt.mul(albedoSqrt).mul(barkTone(T)).mul(wood.light).add(wood.sheen), trunk));
            });
          });
          litCol = both;
        }
      }
      return litCol;
    };
    if (!shown) return intoAir(lightOf(), worldAt);
    const seen = vec3(0).toVar();
    If(shown, () => { seen.assign(lightOf()); });
    return intoAir(seen, worldAt);
  };

  // Single-draw-call octahedral impostor mesh (`trees-impostors`).
  const impQuadGeom = new THREE.BufferGeometry();
  impQuadGeom.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  impQuadGeom.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2, 0, 2, 3]), 1));
  impQuadGeom.setIndirect(impArgs, 0);
  impQuadGeom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

  const impMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog });
  impMat.alphaToCoverage = true;
  {
    const id = visibleR.element(uFarAt.add(instanceIndex));
    const T = treeById(2, id);
    const fit = fitOf(T);
    const b = variantsR.element(uint(T.r3.w).mul(3).add(2));
    const f0 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)));
    const swayAmt = f0.x.mul(f0.y).mul(T.r1.x).mul(0.018);
    const wDirTree = dirToTree(T, vec3(uWind.x, 0, uWind.y));
    const topLean = vec3(wDirTree.x, 0, wDirTree.z).mul(swayAmt);
    const centreFit = fit.point(b.xyz);
    const centreWorld = toWorld(T, centreFit.add(topLean.mul(clamp(centreFit.y.div(max(T.r1.x, float(0.1))), 0, 1))));
    const camInTree = dirToTree(T, cameraPosition.sub(centreWorld));
    const camVar = normalize(vec3(camInTree.x.mul(T.r3.z).div(max(fit.across, float(1e-3))), camInTree.y.div(max(fit.crownUp, float(1e-3))), camInTree.z.div(max(fit.across, float(1e-3)))));
    const { right: rVar, up: uVar } = tslViewBasis(camVar);
    const localOffsetVar = rVar.mul(positionGeometry.x).add(uVar.mul(positionGeometry.y)).mul(b.w);
    const offsetFit = vec3(localOffsetVar.x.mul(T.r3.z).mul(fit.across), localOffsetVar.y.mul(fit.crownUp), localOffsetVar.z.mul(fit.across));
    const posY = clamp(centreFit.y.add(offsetFit.y).div(max(T.r1.x, float(0.1))), 0, 1);
    const worldPos = toWorld(T, centreFit.add(offsetFit).add(topLean.mul(posY.mul(posY))));
    impMat.positionNode = worldPos;

    const vLocal = varying(positionGeometry.xy, "vImpLocal");
    const vDirVar = varying(camVar, "vImpDir");
    const vTreeId = varying(float(id), "vImpId");
    const vShares = varying(sharesFor(3, T), "vImpShares");
    const vWorldAt = varying(worldPos, "vImpWorld");
    const vImpCrown = varying(vec4(centreWorld.x, centreWorld.y, centreWorld.z, max(fit.across.mul(T.r3.z), fit.crownUp).mul(b.w)), "vImpCrown");
    impMat.colorNode = Fn(() => {
      handOver(vShares);
      Discard(max(abs(vLocal.x), abs(vLocal.y)).greaterThan(0.965));
      const vid = uint(vTreeId.add(0.5));
      const Tf = treeById(2, vid);
      const fitF = fitOf(Tf);
      const varIdx = uint(Tf.r3.w);
      const perLayer = uint(uImpSlots.x);
      const perRow = uint(uImpSlots.y);
      const layer = varIdx.div(perLayer);
      const inLayer = varIdx.sub(layer.mul(perLayer));
      const slotX = inLayer.mod(perRow);
      const slotY = inLayer.div(perRow);
      const slotOff = vec2(float(slotX).mul(uImpSlots.z), float(slotY).mul(uImpSlots.z)).div(uImpSlots.w);

      const fwd = normalize(vDirVar);
      const { right, up } = tslViewBasis(fwd);
      const { i0, j0, w0, i1, j1, w1, i2, j2, w2 } = impHemiSimplex(tslDirToHemiOct(fwd));

      const tap = (ci: Float, cj: Float, w: Float) => {
        const uv0 = impCellUv(ci, cj, vLocal.x, vLocal.y, slotOff);
        const g0 = texture(impAuxTex, uv0).depth(int(layer)) as unknown as Vec4;
        const a0 = (texture(impAlbedoTex, uv0).depth(int(layer)) as unknown as Vec4).a;
        const dOff = g0.b.div(max(a0, float(1e-3))).sub(0.5).mul(0.32);
        const vDir = tslHemiOctToDir(ci.add(0.5).div(impLayout.grid), cj.add(0.5).div(impLayout.grid));
        const pxOff = dot(vDir.sub(fwd), right).mul(dOff).negate();
        const pyOff = dot(vDir.sub(fwd), up).mul(dOff);
        const uv = impCellUv(ci, cj, vLocal.x.add(pxOff), vLocal.y.add(pyOff), slotOff);
        const tCol = texture(impAlbedoTex, uv).depth(int(layer)) as unknown as Vec4;
        const tAux = texture(impAuxTex, uv).depth(int(layer)) as unknown as Vec4;
        return { c: tCol.mul(w), g: tAux.mul(w) };
      };

      const t0 = tap(i0, j0, w0);
      const t1 = tap(i1, j1, w1);
      const t2 = tap(i2, j2, w2);
      const sumCol = t0.c.add(t1.c).add(t2.c);
      // (Read at every dot, before any branch: how fine a picture is read hangs on the dots beside.)
      const seenAux = t0.g.add(t1.g).add(t2.g), sumAux = trunkCards ? seenAux.toConst() : seenAux;
      const alpha = sumCol.a;
      const covered = clamp(alpha.mul(1.22).sub(0.34).div(clamp(fwidth(alpha), float(1e-3), float(1))).add(0.5), 0, 1), cover = trunkCards ? covered.toConst() : covered;
      Discard(cover.lessThan(uAlphaCut));

      const bF = variantsR.element(varIdx.mul(3).add(2));
      const depthAt = sumAux.z.div(max(sumCol.a, float(1e-4))).mul(2).sub(1);
      const grownAt = bF.xyz.add(right.mul(vLocal.x).add(up.mul(vLocal.y)).add(fwd.mul(depthAt)).mul(bF.w));
      return vec4(shadeImpostor(Tf, fitF, sumCol, sumAux, vWorldAt, vImpCrown, grownAt, trunkCards ? cover.greaterThanEqual(uAlphaCut) : undefined), cover);
    })();
  }
  impMat.name = "trees-impostors";
  const impostorMesh = new THREE.Mesh(impQuadGeom, impMat);
  impostorMesh.frustumCulled = false;
  impostorMesh.visible = false;
  impostorMesh.name = impMat.name;
  group.add(impostorMesh);

  // Tile-culled deferred visibility buffer pipeline (`farMode === "splat"`).
  const VIS_MAX_W = 3840;
  const VIS_MAX_H = 2160;
  const uVisScreen = uniform(new THREE.Vector2(1, 1));
  const passCache = new Map<string, THREE.ComputeNode[]>();

  const buildVisSplat = (tw: number, th: number) => {
    const pixels = tw * th;
    const tilesX = Math.ceil(tw / VIS_TILE_SIZE);
    const tilesY = Math.ceil(th / VIS_TILE_SIZE);
    const numTiles = Math.max(1, tilesX * tilesY);
    const maxSplats = Math.min(Math.max(1, cap), VIS_ID_MAX + 1);
    const screenPatches = Math.ceil(tw / VIS_PATCH_SIZE) * Math.ceil(th / VIS_PATCH_SIZE);
    const maxPatches = Math.max(131_072, Math.min(524_288, Math.max(maxSplats * 128, screenPatches * 6)));

    const visAttr = new THREE.StorageBufferAttribute(new Uint32Array(pixels), 1);
    const visStore = storage(visAttr, "uint", pixels).toAtomic();
    const visRead = storage(visAttr, "uint", pixels).toReadOnly();

    // Per-splat compact record (4 vec4s per splatIdx):
    // row0 = [cxPx, cyPx, invHalfPxX, invHalfPxY]
    // row1 = [shareFrom, shareTo, d14Center, d14Dome]
    // row2 = [octU, octV, mip, float(treeId)]
    // row3 = [slotOff.x, slotOff.y, float(layer), maxHalfPx]
    const splatDataAttr = new THREE.StorageBufferAttribute(new Float32Array(maxSplats * 16), 4);
    const splatDataW = storage(splatDataAttr, "vec4", maxSplats * 4);
    const splatDataR = storage(splatDataAttr, "vec4", maxSplats * 4).toReadOnly();

    // Packed u32 work buffer:
    // [0] microCount, [1] patchCount, [2] activeTileCount, [3] prevActiveTileCount,
    // [4 .. +numTiles] tileFlags, [+numTiles] activeTiles, [+maxSplats] microQueue, [+maxPatches*2] patchQueue.
    const FLAGS_OFF = 4;
    const ACTIVE_OFF = FLAGS_OFF + numTiles;
    const MICRO_OFF = ACTIVE_OFF + numTiles;
    const PATCH_OFF = MICRO_OFF + maxSplats;
    const WORK_TOTAL = PATCH_OFF + maxPatches * 2;
    const visWorkAttr = new THREE.StorageBufferAttribute(new Uint32Array(WORK_TOTAL), 1);
    const visWorkStore = storage(visWorkAttr, "uint", WORK_TOTAL).toAtomic();
    const visWorkR = storage(visWorkAttr, "uint", WORK_TOTAL).toReadOnly();

    const tileDrawArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0, 0]), 5);
    const tileDrawArgsStore = storage(tileDrawArgs, "uint", 5);

    const visZMin = max(uProjInfo.x, float(0.5));
    const visZMax = max(uDetail.w.mul(1.25), visZMin.mul(4));
    const visLogSpan = log2(visZMax.div(visZMin));
    const reconstructZc = (d: UInt): Float => {
      const d01 = float(d).div(VIS_DEPTH_MAX);
      const t = clamp(float(1).sub(d01), 0, 1);
      return visZMin.mul(exp2(t.mul(visLogSpan)));
    };

    const CLEAR_WGS = Math.min(2048, numTiles);
    const clear = Fn(() => {
      const prev = atomicLoad(visWorkStore.element(uint(3))).toVar();
      const nClear = select(
        workgroupId.x.lessThan(prev),
        prev.sub(workgroupId.x).add(uint(CLEAR_WGS - 1)).div(uint(CLEAR_WGS)),
        uint(0),
      );
      Loop({ start: uint(0), end: nClear, type: "uint", condition: "<" }, ({ i }) => {
        const t = workgroupId.x.add(i.mul(uint(CLEAR_WGS)));
        const tileIdx = atomicLoad(visWorkStore.element(uint(ACTIVE_OFF).add(t))).toVar();
        const tileY = tileIdx.div(uint(tilesX));
        const tileX = tileIdx.sub(tileY.mul(uint(tilesX)));
        const px = tileX.mul(uint(VIS_TILE_SIZE)).add(localId.x.bitAnd(uint(VIS_TILE_SIZE - 1)));
        const py = tileY.mul(uint(VIS_TILE_SIZE)).add(localId.x.shiftRight(uint(4)));
        If(px.lessThan(uint(tw)).and(py.lessThan(uint(th))), () => {
          atomicStore(visStore.element(py.mul(uint(tw)).add(px)), uint(0));
        });
        If(localId.x.equal(uint(0)), () => {
          atomicStore(visWorkStore.element(uint(FLAGS_OFF).add(tileIdx)), uint(0));
        });
      });
      If(instanceIndex.equal(uint(0)), () => {
        atomicStore(visWorkStore.element(uint(0)), uint(0));
        atomicStore(visWorkStore.element(uint(1)), uint(0));
        atomicStore(visWorkStore.element(uint(2)), uint(0));
      });
    })().compute(CLEAR_WGS * 256, [256]);

    const prepare = Fn(() => {
      const idx = instanceIndex;
      const total = umin(impArgsR.element(uint(1)), uint(maxSplats));
      If(idx.lessThan(total), () => {
        const id = visibleR.element(uint(cap * TOTAL_LISTS).add(idx));
        const T = treeById(2, id);
        const fit = fitOf(T);
        const b = variantsR.element(uint(T.r3.w).mul(3).add(2));
        const f0 = treeFrameR.element(id.mul(uint(TREE_FRAME_ROWS)));
        const shares = sharesFor(3, T);
        const swayAmt = f0.x.mul(f0.y).mul(T.r1.x).mul(0.018);
        const wDirTree = dirToTree(T, vec3(uWind.x, 0, uWind.y));
        const topLean = vec3(wDirTree.x, 0, wDirTree.z).mul(swayAmt);
        const centreFit = fit.point(b.xyz);
        const centreWorld = toWorld(T, centreFit.add(topLean.mul(clamp(centreFit.y.div(max(T.r1.x, float(0.1))), 0, 1))));
        const dVec = centreWorld.sub(uCam);
        const zc = dot(dVec, uCamFwd);
        If(zc.greaterThan(uProjInfo.x).and(shares.y.greaterThan(shares.x)), () => {
          const camInTree = dirToTree(T, uCam.sub(centreWorld));
          const camVar = normalize(vec3(camInTree.x.mul(T.r3.z).div(max(fit.across, float(1e-3))), camInTree.y.div(max(fit.crownUp, float(1e-3))), camInTree.z.div(max(fit.across, float(1e-3)))));
          const { right: rVar, up: uVar } = tslViewBasis(camVar);
          const halfWorldX = length(vec3(rVar.x.mul(T.r3.z).mul(fit.across), rVar.y.mul(fit.crownUp), rVar.z.mul(fit.across))).mul(b.w);
          const halfWorldY = length(vec3(uVar.x.mul(T.r3.z).mul(fit.across), uVar.y.mul(fit.crownUp), uVar.z.mul(fit.across))).mul(b.w);
          const tanY = uProjInfo.z;
          const tanX = tanY.mul(uProjInfo.w);
          const cxPx = float(0.5).add(dot(dVec, uCamRight).div(zc.mul(tanX).mul(2))).mul(tw);
          const cyPx = float(0.5).sub(dot(dVec, uCamUp).div(zc.mul(tanY).mul(2))).mul(th);
          const halfPxX = max(float(0.5), halfWorldX.div(zc.mul(tanX).mul(2)).mul(tw));
          const halfPxY = max(float(0.5), halfWorldY.div(zc.mul(tanY).mul(2)).mul(th));
          const sx0 = int(max(floor(cxPx.sub(halfPxX)), float(0))).toVar();
          const sx1 = int(min(floor(cxPx.add(halfPxX)), float(tw - 1))).toVar();
          const sy0 = int(max(floor(cyPx.sub(halfPxY)), float(0))).toVar();
          const sy1 = int(min(floor(cyPx.add(halfPxY)), float(th - 1))).toVar();
          const spanW = sx1.sub(sx0).add(int(1)).toVar();
          const spanH = sy1.sub(sy0).add(int(1)).toVar();
          If(spanW.greaterThan(int(0)).and(spanH.greaterThan(int(0))).and(spanW.lessThanEqual(int(768))).and(spanH.lessThanEqual(int(768))), () => {
            const oct = tslDirToHemiOct(camVar);
            const maxHalfPx = max(halfPxX, halfPxY);
            const mip = clamp(log2(max(float(impLayout.cell).div(maxHalfPx.mul(2)), float(1))), 0, 5);
            const zcClamped = max(visZMin, zc);
            const d01Center = clamp(float(1).sub(log2(zcClamped.div(visZMin)).div(visLogSpan)), 0, 1);
            const d14Center = d01Center.mul(VIS_DEPTH_MAX);
            const rDepth = max(halfWorldX, halfWorldY);
            const d14Dome = rDepth.mul((VIS_DEPTH_MAX * 0.45) / Math.LN2).div(zcClamped.mul(visLogSpan));
            const varIdx = uint(T.r3.w);
            const layer = varIdx.div(uint(impLayout.perLayer));
            const inLayer = varIdx.sub(layer.mul(uint(impLayout.perLayer)));
            const slotOff = vec2(float(inLayer.mod(uint(impLayout.perRow))).mul(impLayout.sheetSize), float(inLayer.div(uint(impLayout.perRow))).mul(impLayout.sheetSize)).div(impLayout.atlasSize);
            const base = idx.mul(uint(4));
            splatDataW.element(base).assign(vec4(cxPx, cyPx, T.r3.z.div(halfPxX), float(1).div(halfPxY)));
            splatDataW.element(base.add(uint(1))).assign(vec4(shares.x, shares.y, d14Center, d14Dome));
            splatDataW.element(base.add(uint(2))).assign(vec4(oct.x, oct.y, mip, float(id)));
            splatDataW.element(base.add(uint(3))).assign(vec4(slotOff.x, slotOff.y, float(layer), maxHalfPx));
            If(spanW.lessThanEqual(int(VIS_MICRO_MAX)).and(spanH.lessThanEqual(int(VIS_MICRO_MAX))), () => {
              const slot = atomicAdd(visWorkStore.element(uint(0)), uint(1)).toVar();
              If(slot.lessThan(uint(maxSplats)), () => {
                atomicStore(visWorkStore.element(uint(MICRO_OFF).add(slot)), idx);
              });
            }).Else(() => {
              const gx0 = uint(sx0).shiftRight(uint(3));
              const gx1 = uint(sx1).shiftRight(uint(3));
              const gy0 = uint(sy0).shiftRight(uint(3));
              const gy1 = uint(sy1).shiftRight(uint(3));
              const nx = gx1.sub(gx0).add(uint(1));
              const ny = gy1.sub(gy0).add(uint(1));
              const np = nx.mul(ny);
              const qBase = atomicAdd(visWorkStore.element(uint(1)), np).toVar();
              const cap = select(qBase.lessThan(uint(maxPatches)), umin(np, uint(maxPatches).sub(qBase)), uint(0));
              Loop({ start: uint(0), end: cap, type: "uint", condition: "<" }, ({ i }) => {
                const py = i.div(nx);
                const px = i.sub(py.mul(nx));
                const gx = gx0.add(px);
                const gy = gy0.add(py);
                const pOff = uint(PATCH_OFF).add(qBase.add(i).mul(uint(2)));
                atomicStore(visWorkStore.element(pOff), idx);
                atomicStore(visWorkStore.element(pOff.add(uint(1))), gy.shiftLeft(uint(16)).bitOr(gx));
              });
            });
          });
        });
      });
    })().compute(maxSplats, [64]);

    const splatPixel = (splatIdx: UInt, x: THREE.Node<"int">, y: THREE.Node<"int">, r0: Vec4, r1: Vec4, r2: Vec4, r3: Vec4) => {
      const lx = float(x).add(0.5).sub(r0.x).mul(r0.z);
      const ly = r0.y.sub(float(y).add(0.5)).mul(r0.w);
      If(abs(lx).lessThanEqual(float(1)).and(abs(ly).lessThanEqual(float(1))), () => {
        const pxS = uint(float(x).add(0.5).mul(uVisScreen.x));
        const pyS = uint(float(y).add(0.5).mul(uVisScreen.y));
        let h: UInt = bitXor(pxS.mul(uint(0x27d4eb2d)), pyS.mul(uint(0x165667b1)));
        h = bitXor(h, shiftRight(h, uint(15))).mul(uint(0x2c1b3c6d));
        h = bitXor(h, shiftRight(h, uint(12)));
        const pShare = float(h.bitAnd(uint(0xffff))).div(65536);
        If(pShare.greaterThanEqual(r1.x).and(pShare.lessThan(r1.y)), () => {
          const r2rad = lx.mul(lx).add(ly.mul(ly));
          const d14 = uint(clamp(r1.z.add(r1.w.mul(max(float(0), float(1).sub(r2rad.mul(0.65))))).add(0.5), 1, VIS_DEPTH_MAX)).toVar();
          const packed = d14.shiftLeft(uint(VIS_ID_BITS)).bitOr(splatIdx).toVar();
          const pixIdx = uint(y).mul(uint(tw)).add(uint(x)).toVar();
          const cur = atomicLoad(visStore.element(pixIdx)).toVar();
          If(cur.lessThan(packed), () => {
            const s = impHemiSimplex(r2.xy);
            const swap01 = s.w1.greaterThan(s.w0);
            const wA0 = select(swap01, s.w1, s.w0);
            const ciA0 = select(swap01, s.i1, s.i0);
            const cjA0 = select(swap01, s.j1, s.j0);
            const wB0 = select(swap01, s.w0, s.w1);
            const ciB0 = select(swap01, s.i0, s.i1);
            const cjB0 = select(swap01, s.j0, s.j1);
            const top2 = s.w2.greaterThan(wA0);
            const mid2 = top2.not().and(s.w2.greaterThan(wB0));
            const ciA = select(top2, s.i2, ciA0);
            const cjA = select(top2, s.j2, cjA0);
            const wA = select(top2, s.w2, wA0);
            const ciB = select(top2, ciA0, select(mid2, s.i2, ciB0));
            const cjB = select(top2, cjA0, select(mid2, s.j2, cjB0));
            const wB = select(top2, wA0, select(mid2, s.w2, wB0));

            const layer = int(r3.z.add(0.5));
            const mipAlpha = min(r2.z, float(1.25));
            const uvA = impCellUv(ciA, cjA, lx, ly, r3.xy);
            const aA = (texture(impAlbedoTex, uvA).depth(layer).level(mipAlpha) as unknown as Vec4).a;
            const alpha = aA.toVar();
            If(r3.w.greaterThan(float(8)).and(wB.greaterThan(float(0.14))), () => {
              const uvB = impCellUv(ciB, cjB, lx, ly, r3.xy);
              const aB = (texture(impAlbedoTex, uvB).depth(layer).level(mipAlpha) as unknown as Vec4).a;
              alpha.assign(aA.mul(wA).add(aB.mul(wB)).div(wA.add(wB)));
            });
            const alphaBoost = float(1).add(mipAlpha.mul(0.55));
            If(alpha.mul(alphaBoost).greaterThanEqual(float(0.28)), () => {
              const prev = atomicMax(visStore.element(pixIdx), packed).toVar();
              If(prev.equal(uint(0)), () => {
                const tileIdx = uint(y).shiftRight(uint(4)).mul(uint(tilesX)).add(uint(x).shiftRight(uint(4)));
                const oldFlag = atomicMax(visWorkStore.element(uint(FLAGS_OFF).add(tileIdx)), uint(1)).toVar();
                If(oldFlag.equal(uint(0)), () => {
                  const slot = atomicAdd(visWorkStore.element(uint(2)), uint(1)).toVar();
                  If(slot.lessThan(uint(numTiles)), () => {
                    atomicStore(visWorkStore.element(uint(ACTIVE_OFF).add(slot)), tileIdx);
                  });
                });
              });
            });
          });
        });
      });
    };

    const PATCH_WGS = 2048;
    const splatPatches = Fn(() => {
      const pcRaw = atomicLoad(visWorkStore.element(uint(1))).toVar();
      const pc = umin(pcRaw, uint(maxPatches)).toVar();
      const nPatch = select(
        workgroupId.x.lessThan(pc),
        pc.sub(workgroupId.x).add(uint(PATCH_WGS - 1)).div(uint(PATCH_WGS)),
        uint(0),
      );
      Loop({ start: uint(0), end: nPatch, type: "uint", condition: "<" }, ({ i }) => {
        const p = workgroupId.x.add(i.mul(uint(PATCH_WGS)));
        const pOff = uint(PATCH_OFF).add(p.mul(uint(2)));
        const splatIdx = atomicLoad(visWorkStore.element(pOff)).toVar();
        const packedCoord = atomicLoad(visWorkStore.element(pOff.add(uint(1)))).toVar();
        const gx = packedCoord.bitAnd(uint(0xffff));
        const gy = packedCoord.shiftRight(uint(16));
        const x = int(gx.mul(uint(VIS_PATCH_SIZE)).add(localId.x.bitAnd(uint(VIS_PATCH_SIZE - 1))));
        const y = int(gy.mul(uint(VIS_PATCH_SIZE)).add(localId.x.shiftRight(uint(3))));
        If(x.lessThan(int(tw)).and(y.lessThan(int(th))), () => {
          const sBase = splatIdx.mul(uint(4));
          const r0 = splatDataR.element(sBase);
          const r1 = splatDataR.element(sBase.add(uint(1)));
          const r2 = splatDataR.element(sBase.add(uint(2)));
          const r3 = splatDataR.element(sBase.add(uint(3)));
          splatPixel(splatIdx, x, y, r0, r1, r2, r3);
        });
      });
    })().compute(PATCH_WGS * 64, [64]);

    const splatMicro = Fn(() => {
      const idx = instanceIndex;
      const mcRaw = atomicLoad(visWorkStore.element(uint(0))).toVar();
      const mc = umin(mcRaw, uint(maxSplats));
      If(idx.lessThan(mc), () => {
        const splatIdx = atomicLoad(visWorkStore.element(uint(MICRO_OFF).add(idx))).toVar();
        const sBase = splatIdx.mul(uint(4));
        const r0 = splatDataR.element(sBase);
        const r1 = splatDataR.element(sBase.add(uint(1)));
        const r2 = splatDataR.element(sBase.add(uint(2)));
        const r3 = splatDataR.element(sBase.add(uint(3)));
        const halfPxX = float(1).div(max(abs(r0.z), float(1e-6)));
        const halfPxY = float(1).div(max(abs(r0.w), float(1e-6)));
        const sx0 = int(max(floor(r0.x.sub(halfPxX).sub(1e-4)), float(0))).toVar();
        const sx1 = int(min(floor(r0.x.add(halfPxX).add(1e-4)), float(tw - 1))).toVar();
        const sy0 = int(max(floor(r0.y.sub(halfPxY).sub(1e-4)), float(0))).toVar();
        const sy1 = int(min(floor(r0.y.add(halfPxY).add(1e-4)), float(th - 1))).toVar();
        const spanW = sx1.sub(sx0).add(int(1)).toVar();
        const spanH = sy1.sub(sy0).add(int(1)).toVar();
        const totalCells = select(spanW.greaterThan(int(0)).and(spanH.greaterThan(int(0))), spanW.mul(spanH), int(0)).toVar();
        Loop({ start: int(0), end: totalCells, type: "int", condition: "<" }, ({ i }) => {
          const dy = i.div(spanW);
          const dx = i.sub(dy.mul(spanW));
          splatPixel(splatIdx, sx0.add(dx), sy0.add(dy), r0, r1, r2, r3);
        });
      });
    })().compute(maxSplats, [64]);

    const visFinish = Fn(() => {
      const tcRaw = atomicLoad(visWorkStore.element(uint(2))).toVar();
      const tc = umin(tcRaw, uint(numTiles)).toVar();
      tileDrawArgsStore.element(uint(1)).assign(tc);
      atomicStore(visWorkStore.element(uint(3)), tc);
    })().compute(1, [1]);

    // Tile-culled deferred hardware resolve mesh: 1 instanced quad per active 16x16 screen tile.
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    geom.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 2, 1, 0, 3, 2]), 1));
    geom.setIndirect(tileDrawArgs, 0);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: sceneFog, depthWrite: true, depthTest: true });
    {
      const tileIdx = visWorkR.element(uint(ACTIVE_OFF).add(instanceIndex));
      const tileY = tileIdx.div(uint(tilesX));
      const tileX = tileIdx.sub(tileY.mul(uint(tilesX)));
      const u0 = float(tileX.mul(uint(VIS_TILE_SIZE))).div(tw);
      const u1 = min(float(1), float(tileX.add(uint(1)).mul(uint(VIS_TILE_SIZE))).div(tw));
      const v0 = float(tileY.mul(uint(VIS_TILE_SIZE))).div(th);
      const v1 = min(float(1), float(tileY.add(uint(1)).mul(uint(VIS_TILE_SIZE))).div(th));
      const u = mix(u0, u1, positionGeometry.x);
      const v = mix(v0, v1, positionGeometry.y);
      mat.vertexNode = vec4(u.mul(2).sub(1), float(1).sub(v.mul(2)), float(0.5), float(1));
    }

    const loadPacked = () => {
      const px = uint(clamp(floor(screenCoordinate.x.div(uVisScreen.x)), 0, tw - 1));
      const py = uint(clamp(floor(screenCoordinate.y.div(uVisScreen.y)), 0, th - 1));
      return visRead.element(py.mul(uint(tw)).add(px));
    };
    mat.contextNode = context({
      getViewZ: () => {
        const packed = loadPacked();
        const dRaw = packed.shiftRight(uint(VIS_ID_BITS)).bitAnd(uint(VIS_DEPTH_MAX));
        const d = select(dRaw.equal(uint(0)), uint(1), dRaw);
        return reconstructZc(d).negate();
      },
    } as Record<string, unknown>) as unknown as typeof mat.contextNode;

    mat.colorNode = Fn(() => {
      const packed = loadPacked();
      const d = packed.shiftRight(uint(VIS_ID_BITS)).bitAnd(uint(VIS_DEPTH_MAX));
      Discard(d.equal(uint(0)));
      const zc = reconstructZc(d);
      const splatIdx = packed.bitAnd(uint(VIS_ID_MAX));
      const sBase = splatIdx.mul(uint(4));
      const r0 = splatDataR.element(sBase);
      const r2 = splatDataR.element(sBase.add(uint(2)));
      const r3 = splatDataR.element(sBase.add(uint(3)));
      const vid = uint(r2.w.add(0.5));
      const Tf = treeById(2, vid);
      const fitF = fitOf(Tf);

      const pxF = screenCoordinate.x.div(uVisScreen.x);
      const pyF = screenCoordinate.y.div(uVisScreen.y);
      const uvX = pxF.div(tw);
      const uvY = pyF.div(th);
      const lx = clamp(pxF.sub(r0.x).mul(r0.z), -1, 1);
      const ly = clamp(r0.y.sub(pyF).mul(r0.w), -1, 1);

      const fwd = tslHemiOctToDir(r2.x, r2.y);
      const { right, up } = tslViewBasis(fwd);
      const s = impHemiSimplex(r2.xy);
      const layer = int(r3.z.add(0.5));
      const mip = min(r2.z, float(1.75));
      const sumCol = vec4(0, 0, 0, 0).toVar();
      const sumAux = vec4(0, 0, 0, 0).toVar();
      const tapInto = (ci: Float, cj: Float, w: Float) => {
        If(w.greaterThan(float(0.05)), () => {
          const uv0 = impCellUv(ci, cj, lx, ly, r3.xy);
          const g0 = texture(impAuxTex, uv0).depth(layer).level(mip) as unknown as Vec4;
          const a0 = (texture(impAlbedoTex, uv0).depth(layer).level(mip) as unknown as Vec4).a;
          const dOff = g0.b.div(max(a0, float(1e-3))).sub(0.5).mul(0.32);
          const vDir = tslHemiOctToDir(ci.add(0.5).div(impLayout.grid), cj.add(0.5).div(impLayout.grid));
          const pxOff = dot(vDir.sub(fwd), right).mul(dOff).negate();
          const pyOff = dot(vDir.sub(fwd), up).mul(dOff);
          const uv = impCellUv(ci, cj, lx.add(pxOff), ly.add(pyOff), r3.xy);
          const tCol = texture(impAlbedoTex, uv).depth(layer).level(mip) as unknown as Vec4;
          const tAux = texture(impAuxTex, uv).depth(layer).level(mip) as unknown as Vec4;
          sumCol.addAssign(tCol.mul(w));
          sumAux.addAssign(tAux.mul(w));
        });
      };
      tapInto(s.i0, s.j0, s.w0);
      tapInto(s.i1, s.j1, s.w1);
      tapInto(s.i2, s.j2, s.w2);

      // Primary-view fallback so silhouette edge parallax never produces pinholes on winning pixels.
      const ciDom0 = select(s.w1.greaterThan(s.w0), s.i1, s.i0);
      const cjDom0 = select(s.w1.greaterThan(s.w0), s.j1, s.j0);
      const wDom0 = max(s.w0, s.w1);
      const ciDom = select(s.w2.greaterThan(wDom0), s.i2, ciDom0);
      const cjDom = select(s.w2.greaterThan(wDom0), s.j2, cjDom0);
      If(sumCol.a.lessThan(float(0.15)), () => {
        const uvFb = impCellUv(ciDom, cjDom, lx, ly, r3.xy);
        sumCol.assign(texture(impAlbedoTex, uvFb).depth(layer).level(mip) as unknown as Vec4);
        sumAux.assign(texture(impAuxTex, uvFb).depth(layer).level(mip) as unknown as Vec4);
      });

      const rx = uvX.sub(0.5).mul(2).mul(uProjInfo.z.mul(uProjInfo.w)).mul(zc);
      const ry = float(0.5).sub(uvY).mul(2).mul(uProjInfo.z).mul(zc);
      const worldPos = uCam.add(uCamFwd.mul(zc)).add(uCamRight.mul(rx)).add(uCamUp.mul(ry));
      const bF = variantsR.element(uint(Tf.r3.w).mul(3).add(2));
      const depthAt = sumAux.z.div(max(sumCol.a, float(1e-4))).mul(2).sub(1);
      const grownAt = bF.xyz.add(right.mul(lx).add(up.mul(ly)).add(fwd.mul(depthAt)).mul(bF.w));
      return vec4(shadeImpostor(Tf, fitF, sumCol, sumAux, worldPos, undefined, grownAt), 1);
    })();

    mat.depthNode = Fn(() => {
      const packed = loadPacked();
      const dRaw = packed.shiftRight(uint(VIS_ID_BITS)).bitAnd(uint(VIS_DEPTH_MAX));
      const d = select(dRaw.equal(uint(0)), uint(1), dRaw);
      const zc = reconstructZc(d);
      const ndcRev = clamp(
        uProjInfo.x.mul(uProjInfo.y.sub(zc)).div(zc.mul(max(float(1e-6), uProjInfo.y.sub(uProjInfo.x)))),
        0,
        1,
      );
      return select(uDetailMode.w.greaterThan(0.5), ndcRev, float(1).sub(ndcRev));
    })();

    mat.name = "trees-splats";
    const mesh = new THREE.Mesh(geom, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 1;
    mesh.name = mat.name;
    group.add(mesh);
    return { w: tw, h: th, visAttr, splatDataAttr, visWorkAttr, tileDrawArgs, clear, prepare, splatPatches, splatMicro, finish: visFinish, mesh, geom, mat };
  };
  let visState: ReturnType<typeof buildVisSplat> | null = null;

  const ensureVisSplat = (w: number, h: number) => {
    const scale = Math.min(1, VIS_MAX_W / Math.max(1, w), VIS_MAX_H / Math.max(1, h));
    const tw = Math.max(1, Math.round(Math.max(1, w) * scale));
    const th = Math.max(1, Math.round(Math.max(1, h) * scale));
    if (visState && visState.w === tw && visState.h === th) return visState;
    passCache.clear();
    if (visState) {
      visState.clear.dispose();
      visState.prepare.dispose();
      visState.splatPatches.dispose();
      visState.splatMicro.dispose();
      visState.finish.dispose();
      visState.visAttr.dispose();
      visState.splatDataAttr.dispose();
      visState.visWorkAttr.dispose();
      visState.tileDrawArgs.dispose();
      visState.geom.dispose();
      visState.mat.dispose();
      group.remove(visState.mesh);
    }
    visState = buildVisSplat(tw, th);
    return visState;
  };
  ensureVisSplat(1, 1);

  // ---- The trees' shade on the ground. ----

  const shadeTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  shadeTex.magFilter = shadeTex.minFilter = THREE.LinearFilter;
  shadeTex.needsUpdate = true;
  const shadeNode = texture(shadeTex);
  const uShadeArea = uniform(new THREE.Vector4(0, 0, 1, 1));
  const uShadeSize = uniform(new THREE.Vector2(1, 1));
  let warnedDepth = false;
  const bakeShade = (area: { x0: number; z0: number; width: number; depth: number; cell: number }) => {
    const nx = Math.max(1, Math.ceil(area.width / area.cell));
    const nz = Math.max(1, Math.ceil(area.depth / area.cell));
    const sun = uSun.value.clone().normalize();
    const canopyGrid = new Float32Array(nx * nz).fill(1);
    const boleGrid = new Float32Array(nx * nz).fill(1);
    const trans = new Float32Array(nx * nz).fill(1);
    if (sun.y > 0.02) {
      const phenos = species.map((sp) => evalTreeSpeciesPhenology(sp, leafDayOf(environment)));
      const rets = phenos.map((ph) => 0.16 + 0.84 * ph.retention);
      const ks = species.map((sp, i) => 0.5 * (0.3 + (1 - sp.openness) * 1.1) * rets[i]);
      const structure = Math.min(1, Math.max(0, style.structure));
      const density = style.density;
      const sunArr = [sun.x, sun.y, sun.z];
      for (let tIdx = 0; tIdx < activeN; tIdx++) {
        // (A tree `showTrees` leaves out casts no shade.)
        if (!shownData[tIdx]) continue;
        const tb = tIdx * TREE_ROWS * 4;
        const tx = treeData[tb];
        const ty = treeData[tb + 1];
        const tz = treeData[tb + 2];
        const yaw = treeData[tb + 3];
        const s: TreeSize = {
          height: treeData[tb + 4],
          crownBase: treeData[tb + 5],
          crownRadius: treeData[tb + 6],
          trunkRadius: treeData[tb + 7],
        };
        const leanX = treeData[tb + 12];
        const leanZ = treeData[tb + 13];
        const mirror = treeData[tb + 14];
        const pVariant = Math.round(treeData[tb + 15]);
        const ry = Math.max(0.05, (s.height - s.crownBase) / 2);
        const rx = Math.max(0.05, s.crownRadius);
        const cy = s.crownBase + ry;
        const spIdx = plan.variants[pVariant].species;
        const sp = species[spIdx];
        const k = ks[spIdx];
        const retFactor = rets[spIdx];
        const shell = Math.max(sp.foliageDepth, 0.15) * Math.min(rx, ry);
        const air = Math.min(rx, ry) * 0.18;
        // (Where the crown's shadow may fall: its box of light's corners carried down the sun's ray to the
        // ground at its foot, and its ellipsoid's.)
        const vol = volumes[pVariant];
        const fit = { x: tx, y: ty, z: tz, yaw, leanX, leanZ, mirror, size: s, grown: grown[pVariant].size };
        let sx0 = tx - (sun.x * cy) / sun.y - rx - Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sx1 = tx - (sun.x * cy) / sun.y + rx + Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sz0 = tz - (sun.z * cy) / sun.y - rx - Math.max(rx, ry) / Math.max(sun.y, 0.15);
        let sz1 = tz - (sun.z * cy) / sun.y + rx + Math.max(rx, ry) / Math.max(sun.y, 0.15);
        if (structure > 0) {
          for (let c = 0; c < 8; c++) {
            const w = fitToWorld(fit, [vol.min[0] + (c & 1 ? vol.size[0] : 0), vol.min[1] + (c & 2 ? vol.size[1] : 0), vol.min[2] + (c & 4 ? vol.size[2] : 0)]);
            const down = (w[1] - ty) / sun.y;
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
        const sh2 = sun.x * sun.x + sun.z * sun.z;
        const boleTop = Math.max(0.5, s.crownBase * 1.08);
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const gx = area.x0 + (i + 0.5) * area.cell;
            const gz = area.z0 + (j + 0.5) * area.cell;
            let shade = 1;
            if (structure < 1) {
              // (The ray from this place on the ground towards the sun, in the crown's own unit sphere.)
              const px = (gx - tx) / rx;
              const py = -cy / ry;
              const pz = (gz - tz) / rx;
              const b = px * dx + py * dy + pz * dz;
              const c = px * px + py * py + pz * pz - 1;
              const disc = b * b - a * c;
              if (disc > 0) {
                const chord = (2 * Math.sqrt(disc)) / a;
                shade = Math.exp(-k * Math.min(Math.max(chord - air, 0), shell * 2));
              }
            }
            // (Its own leaves and wood: the same box the shaders march, from the ground up the sun's ray.)
            const through = structure > 0 ? sunThrough(vol, worldToCrownFit(fit, [gx, ty, gz]), ray.dir, density * retFactor * 1.45) : 1;
            const cap = 0.35 + 0.65 * shade;
            const hSmooth = Math.max(0, 0.14 - Math.abs(through - cap)) / 0.14;
            // (None of the rounding where neither shades: it left every tree's whole box a little dark, a square on the ground.)
            const lower = Math.min(through, cap);
            const boundedThrough = lower - hSmooth * hSmooth * (0.14 * 0.25) * Math.min(1, (1 - lower) / 0.14);
            const canopyTrans = shade + (boundedThrough - shade) * structure;
            // Root-collar ambient occlusion & bandlimited analytic ray-cylinder trunk cast shadow.
            const dFoot = Math.hypot(gx - tx, gz - tz);
            const collarAo = 1 - 0.52 * Math.exp(-((dFoot / Math.max(0.22, s.trunkRadius * 2.2)) ** 2));
            let trunkTrans = 1;
            if (sh2 > 1e-6) {
              const tClosest = ((tx - gx) * sun.x + (tz - gz) * sun.z) / sh2;
              if (tClosest > 0) {
                const yHit = tClosest * sun.y;
                if (yHit >= 0 && yHit <= boleTop) {
                  const rBole = s.trunkRadius * (1 + 0.55 * Math.exp(-yHit / 0.45));
                  const dPerp = Math.hypot(gx + sun.x * tClosest - tx, gz + sun.z * tClosest - tz);
                  const rEff = Math.max(rBole, area.cell * 0.55);
                  const halfEdge = Math.max(rBole * 0.45, area.cell * 0.65);
                  const inner = rEff - halfEdge * 0.5;
                  const outer = rEff + halfEdge * 0.5;
                  if (dPerp < outer) {
                    const u = Math.min(1, Math.max(0, (dPerp - inner) / Math.max(1e-4, outer - inner)));
                    const sStep = u * u * (3 - 2 * u);
                    const maxDrop = Math.min(0.94, 0.94 * (rBole / rEff));
                    trunkTrans = 1 - maxDrop * (1 - sStep);
                  }
                }
              }
            }
            const idx = j * nx + i;
            canopyGrid[idx] *= canopyTrans;
            boleGrid[idx] *= trunkTrans * collarAo;
          }
        }
      }
      if (nx > 1 && nz > 1) {
        const tmp = new Float32Array(nx * nz);
        for (let j = 0; j < nz; j++) {
          const row = j * nx;
          for (let i = 0; i < nx; i++) {
            const im = i > 0 ? i - 1 : 0;
            const ip = i < nx - 1 ? i + 1 : nx - 1;
            tmp[row + i] = (canopyGrid[row + im] + 2 * canopyGrid[row + i] + canopyGrid[row + ip]) * 0.25;
          }
        }
        for (let j = 0; j < nz; j++) {
          const jm = (j > 0 ? j - 1 : 0) * nx;
          const j0 = j * nx;
          const jp = (j < nz - 1 ? j + 1 : nz - 1) * nx;
          for (let i = 0; i < nx; i++) {
            canopyGrid[j0 + i] = (tmp[jm + i] + 2 * tmp[j0 + i] + tmp[jp + i]) * 0.25;
          }
        }
      }
      for (let q = 0; q < nx * nz; q++) {
        trans[q] = canopyGrid[q] * boleGrid[q];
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
    uShadeSize.value.set(nx, nz);
  };
  const sampleShadeBspline = (uvIn: Vec2): Float => {
    const invTex = vec2(1).div(max(uShadeSize, vec2(1)));
    const tc = uvIn.mul(uShadeSize).sub(0.5);
    const base = floor(tc);
    const f = tc.sub(base);
    const oneMinusF = vec2(1).sub(f);
    const f2 = f.mul(f);
    const f3 = f2.mul(f);
    const w0 = oneMinusF.mul(oneMinusF).mul(oneMinusF).mul(1 / 6);
    const w1 = f3.mul(3).sub(f2.mul(6)).add(4).mul(1 / 6);
    const w3 = f3.mul(1 / 6);
    const g0 = w0.add(w1);
    const g1 = vec2(1).sub(g0);
    const h0 = base.sub(0.5).add(w1.div(max(g0, vec2(1e-5)))).mul(invTex);
    const h1 = base.add(1.5).add(w3.div(max(g1, vec2(1e-5)))).mul(invTex);
    const s00 = shadeNode.sample(clamp(vec2(h0.x, h0.y), vec2(0), vec2(1))).level(float(0)).r;
    const s10 = shadeNode.sample(clamp(vec2(h1.x, h0.y), vec2(0), vec2(1))).level(float(0)).r;
    const s01 = shadeNode.sample(clamp(vec2(h0.x, h1.y), vec2(0), vec2(1))).level(float(0)).r;
    const s11 = shadeNode.sample(clamp(vec2(h1.x, h1.y), vec2(0), vec2(1))).level(float(0)).r;
    return mix(mix(s11, s01, g0.x), mix(s10, s00, g0.x), g0.y);
  };
  const sunAt = (xz: Vec2): Float => {
    const invArea = vec2(1).div(max(vec2(uShadeArea.z, uShadeArea.w), vec2(1e-4)));
    const uvRaw = xz.sub(vec2(uShadeArea.x, uShadeArea.y)).mul(invArea);
    const inside = step(float(0), uvRaw.x).mul(step(float(0), uvRaw.y)).mul(step(uvRaw.x, float(1))).mul(step(uvRaw.y, float(1)));
    const wLen = max(length(uWind.xy), float(1e-4));
    const wDir = uWind.xy.div(wLen);
    const swayAmp = clamp(uWind.z.mul(0.004), float(0), float(0.04));
    const gustPhase = xz.x.mul(0.31).add(xz.y.mul(0.23)).sub(uTime.mul(uWind.z.mul(0.28)));
    const xzSample = xz.add(
      wDir.mul(sin(gustPhase).mul(swayAmp)).add(vec2(wDir.y.negate(), wDir.x).mul(cos(gustPhase.mul(1.6)).mul(0.5).mul(swayAmp))),
    );
    const uvSample = xzSample.sub(vec2(uShadeArea.x, uShadeArea.y)).mul(invArea);
    return mix(float(1), sampleShadeBspline(uvSample), inside);
  };

  // ---- The photographs: fetched, then put in place of the drawn bark and cards. ----

  let disposed = false;
  let farLeavesState: FarLeavesController | null = null;
  let farLeavesGrade: FarLeavesGradeFn | null = world.gradeFarLeaves ?? null;
  let scannedTwigLeavesLoaded = false;
  let farLeavesReadbackDone = false;
  let farLeavesReadbackInFlight = false;
  const maybeReadbackScannedLeaves = (renderer: THREE.WebGPURenderer) => {
    if (!scannedTwigLeavesLoaded || farLeavesReadbackDone || farLeavesReadbackInFlight || !cambiumTwigState || !farLeavesState) return;
    farLeavesReadbackInFlight = true;
    void Promise.all([
      readTextureArrayLayers(renderer, cambiumTwigState.twigLeafAlbedo),
      readTextureArrayLayers(renderer, cambiumTwigState.twigLeafNormal),
    ]).then(([albR, nrmR]) => {
      farLeavesReadbackInFlight = false;
      if (disposed || !farLeavesState) return;
      if (!albR || !nrmR) return; // Texture not yet uploaded to GPU; retry on next frame.
      farLeavesReadbackDone = true;
      farLeavesState.rebuildTable(buildCambiumLeafTable(albR.data, nrmR.data, albR.S, albR.L));
    }).catch((err) => {
      farLeavesReadbackInFlight = false;
      farLeavesReadbackDone = true;
      console.warn("[webgpu-trees] farLeaves scanned leaf readback failed:", err);
    });
  };
  const buildCambiumLeafTable = (albData: Uint8Array, nrmData: Uint8Array, texSize: number, layers: number) =>
    buildLeafTable({
      species,
      usedSpecies,
      twigVerts: cambiumTwigState!.twigVerts,
      speciesBucket: twigProtoBank!.speciesBucket,
      leafLayerOfSpecies: twigProtoBank!.leafLayerOfSpecies,
      firstCorner: (si, lod) => cambiumTwigState!.firstCorner(si, lod),
      cornersOf: (b, lod) => cambiumTwigState!.cornersOf(b, lod),
      albedoData: albData,
      normalData: nrmData,
      texSize,
      layers,
    });
  const ensureFarLeaves = (renderer: THREE.WebGPURenderer, initDetail?: FarLeavesDetail | null): FarLeavesController => {
    if (farLeavesState) return farLeavesState;
    const variantSizes = plan.variants.map((v, i) => ({
      height: grown[i]?.size.height ?? v.size.height,
      crownRadius: grown[i]?.size.crownRadius ?? v.size.crownRadius,
      isPalm: isPalm[i] ?? false,
    }));
    if (cambiumTwigState && twigProtoBank && cambiumReal) {
      const { alb, nrm, size: texSize, layers: texLayers } = cambiumTwigState.initLeafBytes;
      const table = buildCambiumLeafTable(alb, nrm, texSize, texLayers);
      farLeavesState = createFarLeaves({
        renderer,
        group,
        look,
        cambiumMode: activeCambiumTwigs,
        cap,
        variantCount: V,
        speciesCount: species.length,
        treeRows: TREE_ROWS,
        speciesRows: SPECIES_ROWS,
        variantSizes,
        world,
        intoAir,
        treesAttr: treeAttr,
        treeFrameAttr,
        speciesAttr,
        treeFrameR,
        cambiumTwigsR: cambiumTwigState.cambiumTwigsR,
        twigsArray: cambiumTwigState.twigsAttr.array as Float32Array,
        varTwigsArray: cambiumTwigState.varTwigsAttr.array as Float32Array,
        volBoxArray: cambiumReal.volBox,
        volSunTex: cambiumVolSunTex,
        volMetaTex: cambiumVolMetaTex,
        uCambiumVolPack,
        treeById,
        fitOf,
        boneWindVariant,
        toWorld,
        dirToWorld,
        dirToTree,
        cbSunWeightsNode,
        makeRotVec3Gpu,
        uSun,
        uSunTint,
        uShadeTint,
        uWeather,
        uStyle,
        uStyle2,
        uStyle3,
        uStyle4,
        uStyle5,
        uThrough,
        uWind,
        uTime,
        uDrawLeaves,
        table,
        grade: farLeavesGrade,
        letGoOfMaterial: letGoOfNodes,
        initialMode: initDetail?.mode,
        initialMean: initDetail?.mean,
      });
      // Late-toggle upgrade: if scanned textures already loaded before `farMode = "leaves"` was turned on,
      // read back the uploaded 256x256 layers once asynchronously (retrying if texture hasn't uploaded yet).
      maybeReadbackScannedLeaves(renderer);
      return farLeavesState;
    }

    // Non-Cambium / clump-based forest (e.g. painterly or shared-card real):
    // build LOD-0 prototypes + packed clump shoots (reusing worker pre-pack or quantized `skyQ`/`sigmaQ`
    // without rebuilding 3D directional canopy atlases) and release CPU arrays immediately after GPU upload.
    // Module-level helpers ensure zero long-lived closures share a V8 context with temporary typed arrays.
    const clumpBank = buildTwigPrototypeBank(species, usedSpecies, looks, false, undefined, false, null, true);
    const clumpReal = packClumpFarTwigsAll(grown, plan.variants, boneRigs, volumes, clumpBank.speciesBucket, prepackedFarTwigs ?? undefined);
    prepackedFarTwigs = null;
    const table = buildClumpFarLeafTable(clumpBank, species, usedSpecies);
    // Calibrate per-variant leaf coverage conservatively against `grown.clumps` without expanding
    // twig reach outside the crown silhouette (avoiding overlapping-clump shrub bloat).
    const variantGrowBoost = new Float32Array(Math.max(1, V)).fill(1.0);
    for (let v = 0; v < V; v++) {
      const g = grown[v];
      if (!g || g.palm || g.clumps.count === 0) continue;
      const f = Math.round(clumpReal.varTwigs[v * 4] ?? 0);
      const n = Math.round(clumpReal.varTwigs[v * 4 + 1] ?? 0);
      const sp = Math.round(clumpReal.varTwigs[v * 4 + 3] ?? 0);
      const protoArea = table.info[sp * 3]?.[3] ?? 0;
      if (n <= 0 || protoArea <= 1e-6) continue;
      let clumpArea = 0;
      const rad = g.clumps.radius;
      for (let c = 0; c < g.clumps.count; c++) {
        const r = rad[c];
        clumpArea += r * r * Math.PI * 0.55;
      }
      let twigArea = 0;
      for (let i = 0; i < n; i++) {
        const s = clumpReal.twigs[(f + i) * 20 + 3];
        twigArea += s * s * protoArea * 0.5;
      }
      variantGrowBoost[v] = Math.min(1.85, Math.max(1.0, Math.sqrt(clumpArea / Math.max(twigArea, 1e-5))));
    }
    const { attr: clumpTwigsAttr, dispose: disposeClumpTwigs } = createGpuOnlyFloatAttr(renderer, clumpReal.twigs, 4, "far-leaves-clump-twigs");
    const clumpTwigsR = storage(clumpTwigsAttr, "vec4", clumpReal.twigs.length / 4).toReadOnly();
    farLeavesState = createFarLeaves({
      renderer,
      group,
      look,
      cambiumMode: false,
      cap,
      variantCount: V,
      speciesCount: species.length,
      treeRows: TREE_ROWS,
      speciesRows: SPECIES_ROWS,
      variantSizes,
      world,
      intoAir,
      treesAttr: treeAttr,
      treeFrameAttr,
      speciesAttr,
      treeFrameR,
      cambiumTwigsR: clumpTwigsR,
      twigsArray: clumpReal.twigs,
      varTwigsArray: clumpReal.varTwigs,
      volBoxArray: null,
      volSunTex: null,
      volMetaTex: null,
      uCambiumVolPack: null,
      treeById,
      fitOf,
      boneWindVariant,
      toWorld,
      dirToWorld,
      dirToTree,
      cbSunWeightsNode,
      makeRotVec3Gpu,
      uSun,
      uSunTint,
      uShadeTint,
      uWeather,
      uStyle,
      uStyle2,
      uStyle3,
      uStyle4,
      uStyle5,
      uThrough,
      uWind,
      uTime,
      uDrawLeaves,
      table,
      grade: farLeavesGrade,
      variantGrowBoost,
      letGoOfMaterial: letGoOfNodes,
      disposeOwned: disposeClumpTwigs,
      initialMode: initDetail?.mode,
      initialMean: initDetail?.mean,
    });
    return farLeavesState;
  };
  // (The palms' pictures, in any look but with none asked for: the photographs for the realistic look, the
  // painted ones for the others.)
  const palmsReady: Promise<boolean> = !palmPictures
    ? Promise.resolve(false)
    : palmPictures.done
      ? Promise.resolve(true)
      : (async () => {
          try {
            const laid = await palmPictures.promise;
            if (disposed) return false;
            const tex = atlasTexture(laid.levels, 4);
            for (const n of palmNodes) n.value = tex;
            laid.means.forEach((m, k) => (uPalmMeans.array[k] as THREE.Vector3).set(...m));
            palmTex?.dispose();
            palmTex = tex;
            return true;
          } catch (err) {
            console.warn(`webgpu-trees: the palms' pictures could not be loaded, so they are drawn without them.${movedByVite(err)}`, err);
            return false;
          }
        })();
  /** Mips drawn for one layer of a twig sheet, laid over the graphics card's own before the next picture (three uploads only an array's first level). */
  let waitingMips: { layer: number; levels: Uint8Array[]; into: THREE.DataArrayTexture }[] = [];
  const layMips = (renderer: THREE.WebGPURenderer): void => {
    for (const { layer, levels, into } of waitingMips) {
      levels.forEach((data, i) => {
        const n = Math.round(Math.sqrt(data.length / 4));
        const from = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
        from.needsUpdate = true;
        renderer.copyTextureToTexture(from, into, null, new THREE.Vector3(0, 0, layer), 0, i + 1);
        from.dispose();
      });
    }
    waitingMips = [];
  };
  const cardsReady: Promise<boolean> = !scanned
    ? Promise.resolve(false)
    : (async () => {
        try {
          await Promise.resolve();
          if (disposed) return false;
          const size = scanOpts?.barkSize ?? BARK_SIZE;
          const sets = await Promise.all(barkIds.map((id) => loadBark(id, size, source)));
          if (disposed) return false;
          const layers = (pick: (s: (typeof sets)[number]) => Pixels): THREE.DataArrayTexture => {
            const data = new Uint8Array(size * size * 4 * sets.length);
            sets.forEach((s, i) => data.set(pick(s).data.subarray(0, size * size * 4), i * size * size * 4));
            return freedOnceUploaded(barkLayers(data, size, sets.length));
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
          if (cambiumTwigState && twigProtoBank) {
            const loadedSheets = await Promise.all(twigProtoBank.leafIds.map((id) => loadLeaves(id, source)));
            if (disposed) return false;
            const S = TWIG_LEAF_TEX_SIZE;
            const L = twigProtoBank.leafIds.length;
            const albBuf = new Uint8Array(S * S * 4 * L);
            const nrmBuf = new Uint8Array(S * S * 4 * L);
            // (A needled conifer's sprays bring mips of their own; the graphics card averages the others'.)
            const drawnMips: { layer: number; albedo: Uint8Array[]; normal: Uint8Array[] }[] = [];
            for (let layer = 0; layer < loadedSheets.length; layer++) {
              if (disposed) return false;
              const sh = loadedSheets[layer];
              const resampled = resampleLeafSheet256(sh.albedo, sh.normal, twigProtoBank.tuftSets[layer]);
              const spray = twigProtoBank.needleSprays[layer], set = leafSet(twigProtoBank.leafIds[layer]);
              if (spray && set) {
                // (A frame's worth at a time: a sheet is a tenth of a second's work and more.)
                const steps = needleSpraySteps(set, spray, (sprite) => 100 * combSpan(set, sprite), S, resampled.albedo, resampled.normal);
                let since = performance.now(), drawn = steps.next();
                for (; !drawn.done; drawn = steps.next()) {
                  if (performance.now() - since < STEP_MS) continue;
                  await yieldToPage();
                  if (disposed) return false;
                  since = performance.now();
                }
                const { albedo, normal } = drawn.value;
                [resampled.albedo, resampled.normal] = [albedo[0], normal[0]];
                drawnMips.push({ layer, albedo: albedo.slice(1), normal: normal.slice(1) });
              }
              if (flowered) markBlossom(sh.albedo, S, resampled.normal);
              albBuf.set(resampled.albedo, layer * S * S * 4);
              nrmBuf.set(resampled.normal, layer * S * S * 4);
              if (layer + 1 < loadedSheets.length) {
                await new Promise((done) => setTimeout(done, 0));
                if (disposed) return false;
              }
            }
            const [loadedAlb, loadedNrm] = makeLeafArrayTexPair(albBuf, nrmBuf, S, L);
            cambiumTwigState.swapLeafTextures(loadedAlb, loadedNrm);
            waitingMips = drawnMips.flatMap(({ layer, albedo, normal }) => [{ layer, levels: albedo, into: loadedAlb }, { layer, levels: normal, into: loadedNrm }]);
            scannedTwigLeavesLoaded = true;
            const liveLeaves = farLeavesState as FarLeavesController | null;
            if (liveLeaves) {
              farLeavesReadbackDone = true;
              liveLeaves.rebuildTable(buildCambiumLeafTable(albBuf, nrmBuf, S, L));
            }
            impDirty = true;
          }
          if (!hasAnyCardOrSheet) return true;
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
            const sheet = await loadLeaves(set.id, source);
            // (A pine's cushions, where it has pictures of them: its big cards.)
            const coarseSpray = l.branchSpray ?? l.cushion;
            const cushionSet = coarseSpray ? leafSet(coarseSpray) : undefined;
            const cushions = cushionSet ? { set: cushionSet, ...(await loadLeaves(cushionSet.id, source)) } : undefined;
            const farSet = l.cushionFar ? leafSet(l.cushionFar) : undefined;
            const far = farSet ? { set: farSet, ...(await loadLeaves(farSet.id, source)) } : undefined;
            if (disposed) return false;
            // Several shoots overlap at a seasonal pine's tip. Air between their individual needle
            // brushes breaks up the edge, even where the joined crown is dense.
            const density = (1 - species[sp].openness) * (useShootPads(species[sp], l) ? 0.62 : 1);
            const close = detailFor(species[sp], l);
            // A whole scanned brush on the near sprites repeats as a solid
            // leaf-shaped patch seen from below. Resolve its individual needles
            // here, keeping the larger crown pads for the distant silhouette.
            const nearLook = (close?.needles || (setup.instanced && l.spray === "tufts")) && !scanOpts?.looks?.[species[sp].name]?.tuftPicture ? { ...l, tuftPicture: false } : l;
            drawSprayRow(px, row, C, { set, ...sheet }, l, 1.45 * species[sp].clumpSize, sp * 101 + 7, density, cushions, far, 1, nearLook);
            if (close) drawCloseOrgans(px, row, C, { set, ...sheet }, l);
            // (A pine's tufts drawn again for its first mips, each needle as wide as a texel there and as many
            // fewer: averaged down, they were a disc a few dozen metres off, a broad leaf's blot.)
            const needled = needledCards(l, cushions, far);
            if (nearLook !== l) needled.fill(true, 0, close ? NEAR_CARDS - 1 : NEAR_CARDS);
            if (close) needled[NEAR_CARDS - 1] = false;
            drawnCells.push(...needled);
            if (needled.some(Boolean)) {
              for (let i = 0; i < PINE_MIPS && C >> (i + 1) >= 1; i++) {
                // (A mip at a time, so a page keeps drawing between them.)
                await new Promise((done) => setTimeout(done, 0));
                if (disposed) return false;
                const m = pineMip(i + 1, C, { set, ...sheet }, l, 1.45 * species[sp].clumpSize, sp * 101 + 7, density, cushions, far, nearLook);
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
            const big = looks[sp].cushion || looks[sp].branchSpray ? 0 : PINE_BIG_FILL;
            return Array.from({ length: SPRAY_COLS }, (_, c) => (c < NEAR_CARDS ? near : big));
          });
          const drawn: DrawnMips | undefined = drawnLevels.length > 0 ? { levels: drawnLevels, cells: drawnCells } : undefined;
          const cards = atlasTexture(coverageMips(px, C, ALPHA_CUT, fills, drawn), cardAnisotropy);
          // (Shaders are built when first drawn: those built already are given the new cards, the rest read them.)
          for (const n of atlasNodes) n.value = cards;
          cardsTex = cards;
          atlas.dispose();
          return true;
        } catch (err) {
          console.warn(`webgpu-trees: the bark and leaf pictures could not be loaded, so the trees are drawn without them.${movedByVite(err)}`, err);
          return false;
        }
      })();
  // (The painterly look's painted marks, in place of the drawn ones: paintedMarks.ts.)
  const marksReady: Promise<boolean> = look !== "painterly" || scanOpts === null
    ? Promise.resolve(false)
    : (async () => {
        try {
          const px = await loadPaintedMarks(source);
          if (disposed) return false;
          let mips = paintedMips.get(px);
          if (!mips) paintedMips.set(px, (mips = { painterly: coverageMips(px.painterly, MARK_CELL, ALPHA_CUT, 0), sheets: coverageMips(px.sheets, SHEET_CELL, ALPHA_CUT, 0.3) }));
          const marks = atlasTexture(mips.painterly, 1);
          for (const n of atlasNodes) n.value = marks;
          cardsTex = marks;
          atlas.dispose();
          if (sheetAtlas) {
            const sheets = atlasTexture(mips.sheets, 4);
            for (const n of sheetNodes) n.value = sheets;
            // (The sheets in use now, the drawn ones the first time: each disposed once, here or at teardown.)
            sheetTex?.dispose();
            sheetTex = sheets;
          }
          MARK_KINDS.forEach((k, row) => (uLeafShare[row].value = PAINTED_LEAF_SHARE[k]));
          uMidDensity.value = 0;
          return true;
        } catch (err) {
          console.warn(`webgpu-trees: the painterly look's painted marks could not be loaded, so drawn ones stand in.${movedByVite(err)}`, err);
          return false;
        }
      })();
  const ready: Promise<boolean> = Promise.all([cardsReady, palmsReady, marksReady]).then(([cards, palmsIn, marksIn]) => {
    const any = scanned ? cards : look === "painterly" ? marksIn && (palmsIn || !palms) : palmsIn;
    if (any && !disposed) impDirty = true;
    return any;
  });

  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const size = new THREE.Vector2();
  const camRightTmp = new THREE.Vector3();
  const camUpTmp = new THREE.Vector3();
  const camFwdTmp = new THREE.Vector3();

  const environment: TreeEnvironment = { sun: uSun.value, sunTint: uSunTint.value, shadeTint: uShadeTint.value, wind: uWind.value, day: null, wetness: 0, snow: 0 };
  let lastImpPhenoSig = "";
  let shadowPassActive = false;
  let shadowImpostorsActive = false;
  let windInitialized = false;
  const shadowLodOrigin = new THREE.Vector3();
  let hasShadowLodOrigin = false;
  const lastMainCamPos = new THREE.Vector3();
  let hasMainCamPos = false;
  let lastSamples = 0;
  let lastTimeS = Number.NaN;
  let lastBakedPineTimeS = Number.NaN;
  let gustPhase = 0;
  const syncCambiumTwigVisibility = () => {
    if (!cambiumTwigState) return;
    const twigsOn = activeN > 0 && !shadowImpostorsActive;
    for (const tm of cambiumTwigState.meshes) {
      tm.mesh.visible =
        twigsOn &&
        (setup.instanced
          ? !shadowPassActive && show.near
          : tm.lod === 0
            ? !shadowPassActive && (show.near || show.mid)
            : tm.lod === 1 || tm.lod === 3
              ? show.near || show.mid
              : shadowPassActive
                ? show.near || show.mid
                : show.mid || show.far);
    }
  };
  let forceCount = 0;
  const pieces = TIER_SHAPES.map((_, t) => {
    const dabs = dabSets[t];
    const cardIndices = dabs.ranges.reduce((total, r) => total + (r.close?.cardIndexCount ?? r.indexCount), 0);
    const closeTriangles = (indicesOf(dabs) - cardIndices) / 3;
    return {
      dabs: cardIndices / 6,
      wood: farWood && t === 2 ? farWood.triangles : indicesOf(woodSets[t]) / 3,
      sheets: indicesOf(sheetSets[t]) / 3,
      fronds: indicesOf(frondSets[t]) / 3,
      ...(closeTriangles ? { closeTriangles } : {}),
    };
  });
  // (The pieces' numbers are their meshes' now, let go of once the graphics card has them (`freedOnceDrawn`): the
  // page's own copies of them let go of here. Their ranges stay, for the impostors' bake; the near wood a host asks
  // of the page is built again, a variant at a time (`extractNearWoodTrianglesCpu`).)
  for (const set of [...dabSets, ...sheetSets, ...frondSets, ...strokeSets, ...woodSets, nearWood.footClose, nearWood.footFar]) letGoOfPieces(set);

  let resolvedFeet: TreeFoot[] | null = null;
  /** The feet of the trees `setTrees` last set. */
  let movedFeet: (() => TreeFoot[]) | null = null;
  const getFeet = (): TreeFoot[] => {
    if (resolvedFeet) return resolvedFeet;
    if (movedFeet) return (resolvedFeet = movedFeet());
    const baseFeet = pre.effectiveFeet;
    if ((options.growthModel ?? "classic") !== "cambium") return (resolvedFeet = baseFeet);
    const placements = plan.placements;
    const hostMask = pre.useHostFoot;
    resolvedFeet = baseFeet.map((f, i) => {
      if (hostMask[i]) return f;
      const p = placements[i];
      const g = grown[p.variant];
      return g && g.cambium ? cambiumFootOf(g, p) : f;
    });
    return resolvedFeet;
  };

  const syncPhenology = () => {
    const day = finiteDay(environment.day);
    const leafDay = leafDayOf(environment);
    if (day !== bloomAt.day || leafDay !== bloomAt.leafDay || style.bloom !== bloomAt.bloom) {
      const dayChanged = leafDay !== bloomAt.leafDay;
      bloomAt.day = day;
      bloomAt.leafDay = leafDay;
      bloomAt.bloom = style.bloom;
      species.forEach((s, i) => {
        speciesData[(i * SPECIES_ROWS + 9) * 4] = bloomShare(looks[i], day, style.bloom);
        if (dayChanged) {
          const ph = evalTreeSpeciesPhenology(s, leafDay);
          speciesData[i * SPECIES_ROWS * 4] = ph.color[0];
          speciesData[i * SPECIES_ROWS * 4 + 1] = ph.color[1];
          speciesData[i * SPECIES_ROWS * 4 + 2] = ph.color[2];
          speciesData[(i * SPECIES_ROWS + 9) * 4 + 2] = ph.retention;
          speciesData[(i * SPECIES_ROWS + 9) * 4 + 3] = ph.autumn;
        }
      });
      speciesAttr.needsUpdate = true;
      const twigBloom = (flowered && cambiumTwigState !== null) || flowerState !== null;
      if (dayChanged) {
        rebuildOccluders();
      }
      if (dayChanged || twigBloom) {
        const sig = usedSpecies.map((si) => {
          const r = Math.round(speciesData[(si * SPECIES_ROWS + 9) * 4 + 2] * 16);
          const a = Math.round(speciesData[(si * SPECIES_ROWS + 9) * 4 + 3] * 16);
          const share = speciesData[(si * SPECIES_ROWS + 9) * 4];
          // (None out is a step of its own: a bloom that ends little by little leaves none in the far trees.)
          const f = twigBloom ? (share > 0 ? Math.round(share * 16) : -1) : 0;
          return `${r}_${a}_${f}`;
        }).join(",");
        if (sig !== lastImpPhenoSig) impDirty = true;
        lastImpPhenoSig = sig;
      }
    }
  };

  let clusterWindState: {
    boneAttr: THREE.StorageBufferAttribute;
    bridgePass: THREE.ComputeNode;
    boneCount: number;
  } | null = null;

  const ensureClusterWind = () => {
    if (clusterWindState) return clusterWindState;
    const boneCount = Math.max(1, cap * CLUSTER_BONES_PER_TREE);
    const initArr = new Float32Array(boneCount * 8);
    // Initialize every BoneTransform.quat to identity (0, 0, 0, 1).
    for (let i = 0; i < boneCount; i++) {
      initArr[i * 8 + 3] = 1;
    }
    const boneAttr = new THREE.StorageBufferAttribute(initArr, 4);
    const boneW = storage(boneAttr, "vec4", boneCount * 2);

    const bridgePass = Fn(() => {
      const id = instanceIndex;
      If(id.lessThan(uActiveCount), () => {
        const r0 = treesR.element(id.mul(uint(TREE_ROWS)));
        const r1 = treesR.element(id.mul(uint(TREE_ROWS)).add(uint(1)));
        const r2 = treesR.element(id.mul(uint(TREE_ROWS)).add(uint(2)));
        const r3 = treesR.element(id.mul(uint(TREE_ROWS)).add(uint(3)));
        const r5 = treesR.element(id.mul(uint(TREE_ROWS)).add(uint(5)));

        const h = max(r1.x, float(0.5));
        const crownBase = clamp(r1.y, float(0), h.mul(0.95));
        const crownH = max(h.sub(crownBase), float(0.5));
        const centre = vec3(r0.x, r0.y.add(r1.x.mul(0.5)), r0.z);
        const dist = length(centre.sub(uClusterCam));
        const shown = step(float(1.5), r5.y);
        const inRange = dist.lessThan(uDetail.w);
        const rangeFade = smoothstep(uDetail.w.mul(0.9), uDetail.w, dist);
        const rawImp = max(float(1.0).sub(smoothstep(uVoxelHandoff.x, uVoxelHandoff.y, dist)), rangeFade);
        const impEff = select(
          uVoxelHandoff.z.greaterThan(0.5),
          select(shown.greaterThan(0.5).and(inRange), rawImp, float(1.0)),
          float(0.0),
        );

        const gustAct = clamp(uWind.z.div(11.0), float(0), float(1)).mul(
          float(0.55).add(
            float(0.45).mul(
              sin(uTime.mul(3.4).add(r0.x.mul(0.19)).add(r0.z.mul(0.17)).add(r2.w.mul(6.283))),
            ),
          ),
        );
        const vIdx = uint(clamp(floor(r3.w), float(0), float(Math.max(0, V1 - 1))));
        const vr0 = variantsR.element(vIdx.mul(3));
        const sp = uint(variantsR.element(vIdx.mul(3).add(uint(1))).z);
        const retention = clamp(speciesR.element(sp.mul(uint(SPECIES_ROWS)).add(uint(9))).z, float(0), float(1));
        const crownImpEff = select(
          uVoxelHandoff.z.greaterThan(0.5),
          select(retention.lessThan(0.05), float(1.0), impEff),
          float(0.0),
        );
        const gustFrac = clamp(gustAct, float(0), float(0.99)).mul(0.99);
        const packedWTrunk = select(
          uVoxelHandoff.z.greaterThan(0.5),
          floor(clamp(impEff, float(0), float(1)).mul(4095.0)).add(gustFrac),
          gustAct,
        );
        const packedWCrown = select(
          uVoxelHandoff.z.greaterThan(0.5),
          floor(clamp(crownImpEff, float(0), float(1)).mul(4095.0)).add(gustFrac),
          gustAct,
        );
        const wDirW = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0)));
        const perpW = vec2(wDirW.y.negate(), wDirW.x);

        const lag = sqrt(h).mul(0.15);
        const ambSpatialCoord = evalWorldGustPhaseGpu(r0.x, r0.z, wDirW, lag.mul(0.32));
        const pF = fract(ambSpatialCoord.div(Math.PI * 2)).mul(TREE_BONE_PHASE_BINS);
        const p0 = uint(floor(pF)).mod(uint(TREE_BONE_PHASE_BINS));
        const p1 = p0.add(uint(1)).mod(uint(TREE_BONE_PHASE_BINS));
        const ap = fract(pF);

        const baseAmb = vIdx.mul(uint(TREE_BONE_PHASE_BINS));
        const off0 = uAmbAt.add(baseAmb.add(p0).mul(uint(TREE_AMB_SLOT_STRIDE)));
        const off1 = uAmbAt.add(baseAmb.add(p1).mul(uint(TREE_AMB_SLOT_STRIDE)));
        const a0 = treeFrameR.element(off0);
        const a1 = treeFrameR.element(off1);
        const l0 = treeFrameR.element(off0.add(uint(1)));
        const l1 = treeFrameR.element(off1.add(uint(1)));

        const shelterC = world.windShelter ? clamp(world.windShelter(vec2(r0.x, r0.z)), float(0), float(1)) : float(1);
        const varH = max(vr0.x, float(0.5));
        const profInst = evalWindHeightProfileGpu(h.mul(0.65));
        const profVar = evalWindHeightProfileGpu(varH.mul(0.65));
        const shelterH = shelterC.mul(pow(profInst.div(max(profVar, float(0.2))), float(1.7)));
        const windOn = select(uWindCfg.x.greaterThan(0.5), float(1), float(0));

        const thT = mix(a0.x, a1.x, ap).mul(shelterH).mul(windOn);
        // Cross-wind flips sign on mirrored instances (`r3.z == -1`) in `evalAmbientWindFn` + `fitOf`.
        const thC = mix(a0.y, a1.y, ap).mul(shelterH).mul(windOn).mul(r3.z);
        const thL = mix(l0.x, l1.x, ap).mul(shelterH).mul(windOn);
        const bWindW = wDirW.mul(thT).add(perpW.mul(thC));

        const varCrownBase = clamp(vr0.y, float(0), varH.mul(0.95));
        const varCrownH = max(varH.sub(varCrownBase), float(0.5));
        const across = r1.z.div(max(vr0.z, float(0.05)));
        const trunkUp = crownBase.div(max(varCrownBase, float(0.05)));
        const crownUp = crownH.div(varCrownH);
        const attachY = mix(varCrownBase, varH, float(0.52));

        const yawC = cos(r0.w);
        const yawS = sin(r0.w);
        const baseOut = id.mul(uint(CLUSTER_BONES_PER_TREE * 2));

        // Exact C1 gravitropic J-curve lean matching `leanBendNode` in Cambium wood/twigs.
        const evalLean = (y: Float): Float => {
          const b = max(crownBase, float(0.05));
          const quad = select(y.lessThanEqual(0), y, y.sub(y.mul(y).mul((1 - LEAN_CROWN_SLOPE) * 0.5).div(b)));
          const lin = b.mul((1 - LEAN_CROWN_SLOPE) * 0.5).add(y.mul(LEAN_CROWN_SLOPE));
          const regular = select(y.lessThan(b), quad, lin);
          const yHold = max(float(RAILE_BH), crownBase);
          const ySub = max(y.sub(yHold), float(0));
          const bSub = max(h.sub(yHold).mul(0.5), float(0.25));
          const stumpQuad = ySub.mul(ySub).mul(LEAN_CROWN_SLOPE * 0.5).div(bSub);
          const stumpLin = ySub.sub(bSub.mul(0.5)).mul(LEAN_CROWN_SLOPE);
          const stumpBend = select(y.lessThanEqual(yHold), float(0), select(ySub.lessThan(bSub), stumpQuad, stumpLin));
          return select(r5.z.greaterThan(0.5).and(r5.z.lessThan(1.5)), stumpBend, regular);
        };

        const restPos = (y: Float): Vec3 => {
          const ly = evalLean(y);
          const lx = r3.x.mul(ly);
          const lz = r3.y.mul(ly);
          return vec3(
            r0.x.add(lx.mul(yawC).add(lz.mul(yawS))),
            r0.y.add(y),
            r0.z.add(lz.mul(yawC).sub(lx.mul(yawS))),
          );
        };

        // Exact world-space wind displacement of centerline knot `(0, yVar, 0)` matching `evalAmbientWindFn` + `fitOf`.
        const knotDisp = (yVar: Float, yScale: Float, limbGain: Float): Vec3 => {
          const hf = clamp(yVar.div(varH), float(0), float(1));
          const cw = hf.mul(float(0.42).add(hf.mul(0.58)));
          const dT = rotateTreeArmDispGpu(vec3(float(0), yVar, float(0)), bWindW.mul(cw));
          const limbW = smoothstep(varCrownBase.mul(0.75), varH, yVar).mul(limbGain);
          const dL = rotateTreeArmDispGpu(vec3(float(0), yVar.sub(attachY).mul(0.45), float(0)), wDirW.mul(thL.mul(limbW)));
          const dV = dT.add(dL);
          return vec3(dV.x.mul(across), dV.y.mul(yScale), dV.z.mul(across));
        };

        // C0-continuous 5-knot secant-chord SO(3) bone chain across trunk (0) + 3 crown bands (1..3).
        const y1 = crownBase;
        const y2 = crownBase.add(crownH.mul(0.35));
        const y3 = crownBase.add(crownH.mul(0.70));
        const y4 = h;
        const yv1 = varCrownBase;
        const yv2 = varCrownBase.add(varCrownH.mul(0.35));
        const yv3 = varCrownBase.add(varCrownH.mul(0.70));
        const yv4 = varH;

        const kp0 = vec3(r0.x, r0.y, r0.z);
        const d0 = vec3(float(0), float(0), float(0));
        const kp1 = restPos(y1);
        const d1 = knotDisp(yv1, select(crownBase.greaterThan(0.05), trunkUp, crownUp), float(0));
        const kp2 = restPos(y2);
        const d2 = knotDisp(yv2, crownUp, float(0.28));
        const kp3 = restPos(y3);
        const d3 = knotDisp(yv3, crownUp, float(0.36));
        const kp4 = restPos(y4);
        const d4 = knotDisp(yv4, crownUp, float(0.42));

        // Guard short-trunk shrubs (crownBase < 0.25m) so trunk chord vector is never degenerate.
        const useFallbackTrunkEnd = crownBase.lessThan(0.25);
        const yTrunkEnd = max(crownBase, h.mul(0.25));
        const yvTrunkEnd = max(varCrownBase, varH.mul(0.25));
        const pTrunkEnd = select(useFallbackTrunkEnd, restPos(yTrunkEnd), kp1);
        const dTrunkEnd = select(useFallbackTrunkEnd, knotDisp(yvTrunkEnd, crownUp, float(0)), d1);

        const emitSegmentBone = (
          slotK: number,
          pStart: Vec3,
          dispStart: Vec3,
          pEnd: Vec3,
          dispEnd: Vec3,
          packedW: Float,
        ) => {
          const vRest = pEnd.sub(pStart);
          const vDef = vRest.add(dispEnd.sub(dispStart));
          const u0 = normalize(vRest.add(vec3(float(0), float(1e-5), float(0))));
          const u1 = normalize(vDef.add(vec3(float(0), float(1e-5), float(0))));
          // Shortest-arc right-handed SO(3) swing quaternion mapping u0 -> u1 (identity when wind == 0).
          const qAxis = cross(u0, u1);
          const qW = float(1.0).add(dot(u0, u1));
          const qRaw = vec4(qAxis.x, qAxis.y, qAxis.z, qW);
          const q = qRaw.div(max(length(qRaw), float(1e-6)));
          const qVec = vec3(q.x, q.y, q.z);

          // Pivot-compensated translation so `quatRotate(q, pStart) + transW == pStart + dispStart`.
          const tq = cross(qVec, pStart).mul(2.0);
          const qPivot = pStart.add(tq.mul(q.w)).add(cross(qVec, tq));
          const transW = pStart.add(dispStart).sub(qPivot);

          boneW.element(baseOut.add(uint(slotK * 2))).assign(q);
          boneW.element(baseOut.add(uint(slotK * 2 + 1))).assign(vec4(transW.x, transW.y, transW.z, packedW));
        };

        emitSegmentBone(0, kp0, d0, pTrunkEnd, dTrunkEnd, packedWTrunk);
        emitSegmentBone(1, kp1, d1, kp2, d2, packedWCrown);
        emitSegmentBone(2, kp2, d2, kp3, d3, packedWCrown);
        emitSegmentBone(3, kp3, d3, kp4, d4, packedWCrown);
      });
    })().compute(Math.max(1, cap));

    clusterWindState = { boneAttr, bridgePass, boneCount };
    return clusterWindState;
  };

  // Which shapes a pass may have a tree of, by list, so that no draw is asked for the others (inReach.ts). A tree is read
  // here as the cull pass reads it, from the rows it reads.
  const reach = shapesInReach({
    shapes: V,
    lists: { near: 0, mid: 1, far: 2, depths: TIERS, footClose: FOOT_CLOSE_LIST, footFar: FOOT_FAR_LIST, midThin: thinWood > 0 ? MID_THIN_LIST : -1, close: closeFoliage ? CLOSE_LIST : -1 },
    bands: WOOD_BANDS,
    keepThin: KEEP_THIN[0],
    keepThinBare: BARE_RIBBON_FADE[0],
    byDistance: activeCambiumTwigs,
  });
  const everyList = new Uint32Array(V).fill(0xffffffff);
  let reachStale = true;
  let lastDabScale = style.dabScale;
  const readForReach = (i: number, into: ReachTree): boolean => {
    if (!shownData[i]) return false;
    const r = i * TREE_ROWS * 4, height = treeData[r + 4], crownBase = treeData[r + 5], crownRadius = treeData[r + 6], trunkRadius = treeData[r + 7];
    const v = treeData[r + 15], own = v * 12, wasTall = variantData[own], wasBase = variantData[own + 1], wasWide = variantData[own + 2];
    const across = Math.max(Math.min(height, crownRadius * 3.6), crownRadius * 2.4), palm = speciesData[(plan.variants[v].species * SPECIES_ROWS + 7) * 4 + 3] > 0.5;
    const s = treeCullSphere(
      {
        x: treeData[r],
        y: treeData[r + 1],
        z: treeData[r + 2],
        yaw: treeData[r + 3],
        height,
        crownBase,
        crownRadius,
        leanX: treeData[r + 12],
        leanZ: treeData[r + 13],
        mirror: treeData[r + 14],
        isStump: treeData[r + 22] > 0.5 && treeData[r + 22] < 1.5,
      },
      { height: wasTall, crownBase: wasBase, crownRadius: wasWide },
      variantCullBounds[v],
      style.dabScale,
    );
    into.shape = v;
    into.x = s.x;
    into.y = s.y;
    into.z = s.z;
    into.radius = s.radius;
    into.size = palm ? Math.min(height, Math.max(crownRadius * 2, height - crownBase) * 2) : across;
    into.wood = (trunkRadius / variantData[own + 3]) * 2;
    into.thin = into.wood * LEAN_THIN * Math.max(Math.min(wasTall, wasWide * 3.6), wasWide * 2.4);
    into.closeWithin = 0;
    if (closeFoliage) {
      const [wide, lowest, highest, within] = variantData.subarray((V1 * 5 + v) * 4, (V1 * 5 + v) * 4 + 4);
      const trunkUp = crownBase / Math.max(wasBase, 0.01), crownUp = (height - crownBase) / Math.max(wasTall - wasBase, 0.01);
      const up = (h: number) => (h < 0 ? h * Math.max(trunkUp, 0.75) : h < wasBase ? h * trunkUp : crownBase + (h - wasBase) * crownUp);
      const low = up(lowest), high = up(highest), out = wide * (crownRadius / wasWide) + Math.hypot(treeData[r + 12], treeData[r + 13]) * Math.max(Math.abs(low), Math.abs(high));
      if (within > 0) into.closeWithin = within + 0.01 + Math.hypot(out + Math.hypot(s.qx, s.qz), Math.max(Math.abs(low - s.cyF), Math.abs(high - s.cyF)));
    }
    return true;
  };
  const reachPass: ReachPass = {
    planes: slotPlaneBuf, camera: uCam.value, pxPerM: 1, nearPx: 1, farPx: 1, band: 0, range: 0, farMode: 0, impostorPx: 1, impFar: 1, leavesTo: 1e9, voxelStart: 0, voxelEnd: 1,
    shadow: false, shadowImpostors: false, leaves: true, close: true, footDetailDist: 0,
  };
  /** Leaves out of each mesh the draws of shapes with no tree on its list in the pass about to be culled: read from that pass's own uniforms. */
  const keepShapesInReach = () => {
    if (style.dabScale !== lastDabScale) {
      lastDabScale = style.dabScale;
      reachStale = true;
    }
    if (reachStale) {
      reach.setTrees(activeN, readForReach);
      reachStale = false;
    }
    const p = reachPass;
    p.pxPerM = uPxPerM.value;
    p.nearPx = uDetail.value.x;
    p.farPx = uDetail.value.y;
    p.band = uDetail.value.z;
    p.range = uDetail.value.w;
    p.farMode = uDetailMode.value.x;
    p.impostorPx = uDetailMode.value.z;
    p.impFar = uImpFar.value;
    p.leavesTo = uLeavesTo.value;
    p.voxelStart = uVoxelHandoff.value.x;
    p.voxelEnd = uVoxelHandoff.value.y;
    p.shadow = uShadowPass.value > 0.5;
    p.shadowImpostors = uShadowImpostors.value > 0.5;
    p.leaves = uDrawLeaves.value > 0.5;
    p.close = uDrawClose.value > 0;
    p.footDetailDist = uWindCfg.value.y;
    // (Draws recorded once and played again, three's render bundles, are to do for every pass: those keep them all.)
    let bundled = false;
    for (let at: THREE.Object3D | null = group; at; at = at.parent) if ((at as THREE.Object3D & { isBundleGroup?: boolean }).isBundleGroup) bundled = true;
    const got = bundled ? everyList : reach.of(p);
    for (let i = 0; i < drawnShapes.length; i++) drawnShapes[i].keep(got, p.shadow);
  };

  const variantRows = variantsBySpecies(plan.variants);
  const variantStrides = boundsAt + V1 * 2;
  let shapeKeyList: string[] | null = null;
  const shapeKeys = () => (shapeKeyList ??= plan.variants.map((v) => shapeKeyOf(options, v)));
  let shapeByKey: Map<string, number> | null = null;
  const movedOptions = { ...DEFAULT_VARIANT_OPTIONS, ...options.variants };
  const hostFeet = (options.growthModel ?? "classic") !== "cambium";
  /** How many rows of feet the trees' storage has room for, after its trees. */
  const footRows = treeData.length / 4 - Math.max(1, cap) * TREE_ROWS;
  let toldFootRoom = false;

  const out: Trees = {
    object: group,
    environment,
    style,
    detail,
    plan,
    grown,
    get feet() {
      return getFeet();
    },
    pieces,
    show,
    get count() {
      return activeN;
    },
    capacity: cap,
    get shapeKeys() {
      return shapeKeys();
    },
    setTrees(nextInput, opts) {
      if (disposed) return;
      const nextGiven = nextInput instanceof Float32Array ? nextInput : packTrees(nextInput);
      const packed = hostFeet ? nextGiven : believableCrowns(nextGiven, species);
      const list = nextInput instanceof Float32Array ? null : nextInput;
      const nextN = Math.min(cap, Math.floor(packed.length / TREE_STRIDE));
      const nextCounts = new Uint32Array(V);
      const placing = { ...movedOptions, leans: opts?.leans, tints: opts?.tints };
      const givenFeet = opts?.feet instanceof Float32Array ? unpackFeet(opts.feet, nextN) : opts?.feet;
      const stumps = opts?.stump ?? (typeof options.stump === "number" ? options.stump : undefined);
      if (list?.some((t) => t.shape !== undefined)) shapeByKey ??= new Map(shapeKeys().map((k, v) => [k, v]));
      const placements: Placement[] = [];
      const feet: { given: TreeFoot | null; stump: number | null }[] = [];
      movedOwnRoots = new Uint8Array(cap);
      let foot = Math.max(1, cap) * TREE_ROWS;
      const footEnd = foot + footRows;
      const wanting: number[] = [];
      let unfit = 0;
      const packFoot = (f: TreeFoot): number => {
        const at = foot;
        if (at + footVec4Count(f) > footEnd) return 0;
        foot = packFootInto(f, treeData, at);
        return at;
      };
      if (V === 0 && nextN > 0) throw new Error("webgpu-trees: setTrees on a set made with no shapes (`TreesOptions.shapes`, or a tree of each species to start with)");

      for (let i = 0; i < nextN; i++) {
        const tree = list?.[i];
        const sp = species[Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])))];
        const given = tree?.foot ?? givenFeet?.[i] ?? null;
        // (A foot given is over a stump given, but one that is itself a Raile stump's.)
        const raile = given ? (given.raileB !== undefined && Number.isFinite(given.raileB) ? given.raileB : null) : stumpOf(nextInput, packed, i, sp, stumps);
        const named = tree?.shape === undefined ? undefined : shapeByKey?.get(tree.shape);
        const stand = standOver({ ...OPEN_STAND }, hostFeet && tree?.stand ? withoutSlope(tree.stand) : tree?.stand);
        const p = fitToVariant(packed, i, species, plan.variants, variantRows, named, stand, placing, raile !== null, true);
        placements.push(p);
        nextCounts[p.variant]++;
        let at = 0;
        if (given && raile === null) {
          at = packFoot(given);
          if (at === 0) unfit++;
        } else if (raile === null && (hostFeet || sp.architecture === "palm")) wanting.push(i);
        feet.push({ given: given && raile === null && at === 0 ? null : given, stump: raile });
        movedOwnRoots[i] = (tree?.ownRoots ?? globalOwnRoots) ? 1 : 0;
        const flags = (movedOwnRoots[i] && !unpackedRoots.treesWithRoots.has(i) ? 1 : 0) + 2;
        writeTreeRows(treeData, i, p, flags, raile !== null ? 1 : at > 0 ? 2 : 0, raile ?? 0, at);

        const sb = treeCullSphere(
          {
            x: p.x,
            y: p.y,
            z: p.z,
            yaw: p.yaw,
            height: p.size.height,
            crownBase: p.size.crownBase,
            crownRadius: p.size.crownRadius,
            leanX: p.leanX,
            leanZ: p.leanZ,
            mirror: p.mirror,
            isStump: raile !== null,
          },
          grown[p.variant].size,
          variantCullBounds[p.variant],
          style.dabScale,
        );
        slotBounds.cx[i] = sb.x;
        slotBounds.cy[i] = sb.y;
        slotBounds.cz[i] = sb.z;
        slotBounds.radius[i] = sb.radius;
        const gH = grown[p.variant]?.size.height ?? p.size.height;
        slotBounds.heightScale[i] = p.size.height / Math.max(gH, 0.5);
      }
      const ownFoot = (i: number): TreeFoot => footOfPlaced(species[plan.variants[placements[i].variant].species], placements[i], packed, i, feet[i].stump, placing);
      // (The feet a set not Cambium's works out of its trees' numbers, as `createTrees` does, where there is room left
      // after those given; a tree without is drawn on its shape's own.)
      for (const i of wanting) {
        const at = packFoot(ownFoot(i));
        if (at === 0) break;
        treeData[(i * TREE_ROWS + 5) * 4 + 3] = at;
      }
      if (unfit > 0 && !toldFootRoom) {
        toldFootRoom = true;
        console.warn(`webgpu-trees: setTrees had no room for ${unfit} of the feet it was given (make the set with \`capacity\`): those trees stand on their shapes' own`);
      }
      resolvedFeet = null;
      movedFeet = () => placements.map((p, i) => feet[i].given ?? (grown[p.variant]?.cambium && feet[i].stump === null ? cambiumFootOf(grown[p.variant], p) : ownFoot(i)));

      for (let i = nextN; i < cap; i++) {
        treeData[(i * TREE_ROWS + 5) * 4 + 1] = 0;
      }

      let cursor = 0;
      for (let v = 0; v < V; v++) {
        variantData[v * 12 + 4] = cursor * TOTAL_LISTS;
        variantData[v * 12 + 5] = nextCounts[v];
        cursor += nextCounts[v];
      }
      if (variantStrides > 0) variantAttr.needsUpdate = true;

      activeN = nextN;
      uActiveCount.value = nextN;
      shownData.fill(1, 0, nextN);
      shownData.fill(0, nextN, cap);
      reachStale = true;
      lastCamX = Number.NaN;
      treeAttr.needsUpdate = true;
      rebuildOccluders();

      const cpuState = WOOD_CPU_STATES.get(out);
      if (cpuState) cpuState.N = activeN;
      if (activeN === 0) {
        for (const m of meshes) m.mesh.visible = false;
        impostorMesh.visible = false;
        farLeavesState?.setVisible(false);
        syncCambiumTwigVisibility();
      }
    },
    setDepthTexture(depthTexture) {
      extDepthTex = depthTexture;
      extDepthNode.value = depthTexture ?? placeholderDepth;
    },
    setShadowPass(active, lodOrigin, allowImpostors = false) {
      shadowPassActive = active;
      shadowImpostorsActive = Boolean(active && allowImpostors);
      if (active && lodOrigin) {
        shadowLodOrigin.copy(lodOrigin);
        hasShadowLodOrigin = true;
      } else {
        hasShadowLodOrigin = false;
      }
      uDrawClose.value = active ? 0 : 1;
      uShadowPass.value = active ? 1 : 0;
      uShadowImpostors.value = shadowImpostorsActive ? 1 : 0;
      if (closeMesh) closeMesh.visible = !active && show.near && show.leaves;
      if (bakedPines) bakedPines.object.visible = !active && show.leaves && (show.near || show.mid);
      syncCambiumTwigVisibility();
      if (active) {
        uLeafBand.value.x = 0;
        uImpFar.value = 1;
        uLeavesTo.value = 1e9;
        uLeafMend.value = 0;
        farLeavesState?.setVisible(false);
      }
      uAlphaCut.value = active ? (shadowImpostorsActive ? 0.44 : 0.5) : lastSamples > 1 ? 0.02 : 0.5;
    },
    setForces(forces) {
      forceCount = packWindForces(forces, forceData);
      for (let i = 0; i < MAX_WIND_FORCES * 2; i++) {
        forceRows[i].set(forceData[i * 4], forceData[i * 4 + 1], forceData[i * 4 + 2], forceData[i * 4 + 3]);
      }
      uWindStep.value.w = forceCount;
    },
    get windPhase() {
      return gustPhase;
    },
    setVoxelHandoff(startM, endM) {
      const s = Number.isFinite(startM) ? Math.max(4, startM) : 58;
      const e = Number.isFinite(endM) ? Math.max(s + 2, endM) : s + 22;
      uVoxelHandoff.value.x = s;
      uVoxelHandoff.value.y = e;
    },
    syncClusterWind(renderer, camera, timeS) {
      activeRenderer = renderer;
      if (disposed || activeN === 0 || V === 0) return null;
      syncPhenology();
      const cw = ensureClusterWind();
      camera.updateWorldMatrix(true, false);
      uClusterCam.value.setFromMatrixPosition(camera.matrixWorld);
      uTime.value = timeS;
      uDetail.value.w = detail.range;
      uVoxelHandoff.value.z = detail.farMode === "voxels" ? 1 : 0;

      const windSpd = Math.max(0, environment.wind.z);
      const windIdx = WIND_MODES.indexOf(detail.windMode);
      const effWindIdx = windIdx >= 0 ? windIdx : 2;
      const rawDt = Number.isFinite(lastTimeS) ? timeS - lastTimeS : 0;
      const windChanged = Math.abs(windSpd - uWindStep.value.z) > 1e-4;
      const needStep = !windInitialized || windChanged || Math.abs(rawDt) > 1e-6;
      const passes: THREE.ComputeNode[] = [];

      if (needStep) {
        const dtStep = Number.isFinite(lastTimeS) && rawDt >= 0 ? Math.max(0, Math.min(0.05, rawDt)) : 0;
        const firstFrame = !windInitialized || rawDt < -1e-6;
        lastTimeS = timeS;
        windInitialized = true;
        if (dtStep > 0) {
          gustPhase = (gustPhase + dtStep * evalGustPhaseRateCpu(windSpd)) % (Math.PI * 2 * 1024);
        }
        uWindStep.value.set(dtStep, gustPhase, windSpd, forceCount);
        uCam.value.copy(uClusterCam.value);
        lastMainCamPos.copy(uClusterCam.value);
        hasMainCamPos = true;
        pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(pv, THREE.WebGPUCoordinateSystem);
        frustum.planes.forEach((p, i) => {
          slotPlaneBuf[i * 4] = p.normal.x;
          slotPlaneBuf[i * 4 + 1] = p.normal.y;
          slotPlaneBuf[i * 4 + 2] = p.normal.z;
          slotPlaneBuf[i * 4 + 3] = p.constant;
        });
        const camJump = Number.isFinite(lastCamX)
          ? Math.hypot(uClusterCam.value.x - lastCamX, uClusterCam.value.y - lastCamY, uClusterCam.value.z - lastCamZ) > 12.0
          : true;
        lastCamX = uClusterCam.value.x;
        lastCamY = uClusterCam.value.y;
        lastCamZ = uClusterCam.value.z;
        if (effWindIdx === 2) {
          slotAllocator.update(slotBounds, {
            camX: uClusterCam.value.x,
            camY: uClusterCam.value.y,
            camZ: uClusterCam.value.z,
            planes: slotPlaneBuf,
            forceData,
            forceCount,
            dt: dtStep,
            instant: firstFrame || camJump,
          });
          let maxSlot = -1;
          for (let s = 0; s < TREE_BONE_PROMOTED; s++) {
            const owner = slotAllocator.slotOwner[s];
            if (owner >= 0 && s > maxSlot) maxSlot = s;
            (uPromotedSlots.array[s] as THREE.Vector4).set(
              owner >= 0 ? owner + 1 : 0,
              slotAllocator.slotSmoothBlend[s],
              slotAllocator.slotHeightScale[s],
              0,
            );
          }
          const promDispatch = Math.max(maxSlot, prevMaxPromotedSlot) + 1;
          prevMaxPromotedSlot = maxSlot;
          uWindCfg.value.set(effWindIdx, Math.max(0, detail.footDetailDist), 0, 0);
          if (effWindIdx >= 1) passes.push(treeAmbientWindStep);
          if (promDispatch > 0) {
            setDispatch(treeWindStep, boneParallelWind ? promDispatch : Math.max(1, Math.ceil(promDispatch / 64)));
            passes.push(treeWindStep);
          }
        } else {
          uWindCfg.value.set(effWindIdx, Math.max(0, detail.footDetailDist), 0, 0);
          if (effWindIdx >= 1) passes.push(treeAmbientWindStep);
        }
      } else {
        uWindCfg.value.set(effWindIdx, Math.max(0, detail.footDetailDist), 1, 0);
      }

      passes.push(cw.bridgePass);
      renderer.compute(passes);

      const backend = renderer.backend as unknown as {
        get?: (obj: unknown) => { buffer?: GPUBuffer } | undefined;
      } | undefined;
      const gpuBuf = backend?.get?.(cw.boneAttr)?.buffer ?? null;
      if (!gpuBuf) return null;
      return {
        buffer: gpuBuf,
        boneCount: cw.boneCount,
        bonesPerTree: CLUSTER_BONES_PER_TREE,
        handoffStart: uVoxelHandoff.value.x,
        handoffEnd: uVoxelHandoff.value.y,
      };
    },
    bakedPineStats() {
      return bakedPines ? bakedPines.stats() : null;
    },
    async farLeavesStats() {
      return farLeavesState ? farLeavesState.stats() : null;
    },
    setFarLeavesGrade(grade) {
      farLeavesGrade = grade ?? null;
      farLeavesState?.setGrade(farLeavesGrade);
    },
    update(renderer, camera, timeS, auxiliaryPass = false, pictureHeight) {
      activeRenderer = renderer;
      if (!warnedDepth && !renderer.reversedDepthBuffer) {
        warnedDepth = true;
        console.warn("webgpu-trees: the renderer's depth is not reversed (reversedDepthBuffer: true): neighbouring crowns' leaves will flicker, their dabs lying closer in depth than it can tell apart.");
      }
      if (waitingMips.length > 0) layMips(renderer);
      const isAux = shadowPassActive || auxiliaryPass;
      // (By the golden section, so that however few frames are gathered, each dot's shares lie evenly.)
      if (options.temporal) uPattern.value = isAux ? 0 : (patterns = (patterns + 0.6180339887) % 1);
      const windSpd = Math.max(0, environment.wind.z);
      const rawDt = Number.isFinite(lastTimeS) ? timeS - lastTimeS : 0;
      const skipWindStep = windInitialized && (isAux || Math.abs(rawDt) <= 1e-6);
      uTime.value = timeS;
      uTwigReach.value = Math.min(1, Math.max(0.05, detail.twigReach));
      // (Its parents too: a host's rig may have moved since the scene's matrices were last brought up to date.)
      camera.updateWorldMatrix(true, false);
      if (!isAux) {
        uCam.value.setFromMatrixPosition(camera.matrixWorld);
        lastMainCamPos.copy(uCam.value);
        hasMainCamPos = true;
      } else if (shadowPassActive && shadowImpostorsActive) {
        uCam.value.setFromMatrixPosition(camera.matrixWorld);
      } else if (shadowPassActive && hasShadowLodOrigin) {
        uCam.value.copy(shadowLodOrigin);
      } else if (shadowPassActive && hasMainCamPos) {
        uCam.value.copy(lastMainCamPos);
      } else {
        uCam.value.setFromMatrixPosition(camera.matrixWorld);
      }
      camera.matrixWorld.extractBasis(camRightTmp, camUpTmp, camFwdTmp);
      uCamRight.value.copy(camRightTmp).normalize();
      uCamUp.value.copy(camUpTmp).normalize();
      uCamFwd.value.copy(camFwdTmp).negate().normalize();
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv, THREE.WebGPUCoordinateSystem);
      frustum.planes.forEach((p, i) => {
        (uPlanes.array[i] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant);
        slotPlaneBuf[i * 4] = p.normal.x;
        slotPlaneBuf[i * 4 + 1] = p.normal.y;
        slotPlaneBuf[i * 4 + 2] = p.normal.z;
        slotPlaneBuf[i * 4 + 3] = p.constant;
      });
      renderer.getDrawingBufferSize(size);
      if (pictureHeight) size.multiplyScalar(pictureHeight / Math.max(1, size.y)).round();
      const isPersp = Boolean((camera as THREE.PerspectiveCamera).isPerspectiveCamera);
      if (isPersp) {
        const pCam = camera as THREE.PerspectiveCamera;
        const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(pCam.fov) / 2) / Math.max(1e-4, pCam.zoom);
        uProjInfo.value.set(pCam.near, pCam.far, tanHalfFov, Math.max(0.1, pCam.aspect));
        uPxPerM.value = (size.y * pCam.zoom) / (2 * Math.tan(THREE.MathUtils.degToRad(pCam.fov) / 2));
      } else if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        const oCam = camera as THREE.OrthographicCamera;
        const orthoW = Math.abs(oCam.right - oCam.left);
        const orthoH = Math.max(1e-4, Math.abs(oCam.top - oCam.bottom));
        uProjInfo.value.set(oCam.near, oCam.far, 0.5, Math.max(0.1, orthoW / orthoH));
        if (!shadowPassActive || shadowImpostorsActive) {
          uPxPerM.value = Math.max(1, (size.y * oCam.zoom) / orthoH);
        }
      }
      // (A pixel of it is for a host that shifts the picture by part of one after this, to smooth it over time.)
      if (detail.twigTrim === "all" || (detail.twigTrim === "view" && !isAux)) uTwigRoom.value.set(isPersp || isAux ? 0.02 : 0.02 + 1 / uPxPerM.value, isPersp ? 1 / uPxPerM.value : 0);
      else uTwigRoom.value.set(1e6, 0);

      // In bare-wood inspection mode (`!show.leaves`), or during shadow passes (unless impostors explicitly enabled), fall back from `splat`/impostor.
      uDrawLeaves.value = show.leaves ? 1 : 0;
      const allowShadowImp = shadowPassActive && shadowImpostorsActive;
      const rawMode: FarMode = (!shadowPassActive || allowShadowImp) && show.leaves ? detail.farMode : "dabs";
      const leavesActive = !isAux && show.leaves && show.far && rawMode === "leaves" && activeN > 0 && V > 0;
      const flDetail = leavesActive ? resolveFarLeavesDetail(detail.farLeaves) : null;
      // Auxiliary passes (shadows, pond mirrors) never use compute far leaves; fall back to `hybrid` (Cambium) or `dabs`.
      const effMode: FarMode = rawMode === "leaves" && !leavesActive ? (activeCambiumTwigs ? "hybrid" : "dabs") : rawMode;
      const effImpPx = leavesActive && flDetail
        ? (flDetail.impostorPx > 0 ? Math.min(flDetail.impostorPx, detail.farPx * 0.8) : 0.001)
        : effMode === "hybrid"
          ? Math.min(detail.impostorPx, detail.farPx * 0.8)
          : detail.farPx;
      const modeIdx = leavesActive ? FAR_MODES.indexOf("hybrid") : FAR_MODES.indexOf(effMode);
      if (leavesActive && flDetail) {
        uLeavesTo.value = flDetail.impostorPx > 0 ? flDetail.to : 1e9;
        if (activeCambiumTwigs) {
          const reach = Math.min(1, Math.max(0.05, detail.twigReach));
          const stretched = (d: number) => d + Math.max(d - 12, 0) * (1 / reach - 1);
          uLeafBand.value.set(1, stretched(flDetail.band[0]), stretched(flDetail.band[1]), flDetail.held);
          const baseScale = Math.min(2.5, Math.max(0.5, 36 / Math.max(effImpPx, 8)));
          uImpFar.value = Math.max(1, flDetail.to / (135 * baseScale));
          uLeafMend.value = 1;
        } else {
          uLeafBand.value.set(0, 1e8, 1e9, 1e9);
          uImpFar.value = 1;
          uLeafMend.value = 0;
        }
      } else {
        uLeafBand.value.set(0, 1e8, 1e9, 1e9);
        uImpFar.value = 1;
        uLeavesTo.value = 1e9;
        uLeafMend.value = 0;
      }
      const rawOccMode: OcclusionMode = isAux || !isPersp || (detail.occlusion === "depth" && !extDepthTex) ? "off" : detail.occlusion;
      const occMode: OcclusionMode = rawOccMode === "canopy" && (occluderCount === 0 || activeN <= 1) ? "off" : rawOccMode;
      const occIdx = OCCLUSION_MODES.indexOf(occMode);
      const windIdx = WIND_MODES.indexOf(detail.windMode);
      const effWindIdx = windIdx >= 0 ? windIdx : 2;
      let maxSlotNow = prevMaxPromotedSlot;
      if (!isAux && !skipWindStep) {
        const dtStep = Number.isFinite(lastTimeS) && rawDt >= 0 ? Math.max(0, Math.min(0.05, rawDt)) : 0;
        const firstFrame = !windInitialized || rawDt < -1e-6;
        lastTimeS = timeS;
        windInitialized = true;
        if (dtStep > 0) {
          gustPhase = (gustPhase + dtStep * evalGustPhaseRateCpu(windSpd)) % (Math.PI * 2 * 1024);
        }
        uWindStep.value.set(dtStep, gustPhase, windSpd, forceCount);
        const camJump = Number.isFinite(lastCamX)
          ? Math.hypot(uCam.value.x - lastCamX, uCam.value.y - lastCamY, uCam.value.z - lastCamZ) > 12.0
          : true;
        lastCamX = uCam.value.x;
        lastCamY = uCam.value.y;
        lastCamZ = uCam.value.z;
        if (effWindIdx === 2 && activeN > 0) {
          slotAllocator.update(slotBounds, {
            camX: uCam.value.x,
            camY: uCam.value.y,
            camZ: uCam.value.z,
            planes: slotPlaneBuf,
            forceData,
            forceCount,
            dt: dtStep,
            instant: firstFrame || camJump,
          });
          maxSlotNow = -1;
          for (let s = 0; s < TREE_BONE_PROMOTED; s++) {
            const owner = slotAllocator.slotOwner[s];
            if (owner >= 0 && s > maxSlotNow) maxSlotNow = s;
            (uPromotedSlots.array[s] as THREE.Vector4).set(
              owner >= 0 ? owner + 1 : 0,
              slotAllocator.slotSmoothBlend[s],
              slotAllocator.slotHeightScale[s],
              0,
            );
          }
        }
      } else if (!windInitialized) {
        uWindStep.value.set(0, gustPhase, windSpd, forceCount);
      }
      uDetail.value.set(detail.nearPx, detail.farPx, detail.band, detail.range);
      uDetailMode.value.set(modeIdx >= 0 ? modeIdx : 2, occIdx >= 0 ? occIdx : 0, effImpPx, renderer.reversedDepthBuffer ? 1 : 0);
      uWindCfg.value.set(effWindIdx, Math.max(0, detail.footDetailDist), skipWindStep ? 1 : 0, 0);
      uStochasticBark.value = detail.stochasticBark ? 1 : 0;

      uStyle.value.set(style.steps, style.bands, style.round, style.jitter);
      uStyle2.value.set(style.dabScale, style.through, style.wrap, style.strokes);
      uStyle3.value.set(style.selfShade, style.fullLight, style.bark, style.faceEye);
      uStyle4.value.set(style.lobe, style.bulge, style.warm, style.cool);
      uStyle5.value.set(style.chroma, style.rim, style.sprigs, style.bright);
      uLeafSize.value = style.leafSize;
      uThrough.value.set(style.throughPower, style.throughWarp, style.throughVary, style.moss);
      uLichen.value = style.lichen;
      uLight.value.set(style.structure, style.density, style.bloom, 0);
      uWeather.value.set(Math.min(1, Math.max(0, environment.wetness ?? 0)), Math.min(1, Math.max(0, environment.snow ?? 0)), 0, 0);
      // (Flowering & 365-day seasonal leaf phenology: updates bloom, leaf colour, winter leaf retention, and re-bakes impostors across seasons.)
      syncPhenology();
      if (impDirty && V > 0 && activeN > 0 && (effMode === "impostor" || effMode === "hybrid" || effMode === "splat" || (leavesActive && (flDetail?.impostorPx ?? 0) > 0))) bakeImpostors(renderer);
      lastSamples = renderer.samples ?? 0;
      uAlphaCut.value = shadowPassActive ? (shadowImpostorsActive ? 0.44 : 0.5) : lastSamples > 1 ? 0.02 : 0.5;
      const flActive = leavesActive && flDetail ? ensureFarLeaves(renderer, flDetail) : null;
      const flReady = Boolean(flActive && flDetail && flActive.readyFor(flDetail));
      for (const { mesh, tier, wood } of meshes) {
        const hideFarDabs = Boolean(flReady && !activeCambiumTwigs && tier === 2 && !wood && !mesh.name.startsWith("trees-fronds-"));
        mesh.visible = !hideFarDabs && activeN > 0 && (tier === 0 ? show.near : tier === 1 ? show.mid : show.far) && (wood ? show.wood : show.leaves) && (mesh !== closeMesh || !shadowPassActive);
      }
      impostorMesh.visible = (!shadowPassActive || allowShadowImp) && V > 0 && activeN > 0 && show.far && show.leaves && (effMode === "impostor" || effMode === "hybrid" || (leavesActive && (flDetail?.impostorPx ?? 0) > 0));
      if (!shadowPassActive && V > 0 && activeN > 0 && show.far && show.leaves && effMode === "splat") {
        const vs = ensureVisSplat(size.x, size.y);
        vs.mesh.visible = true;
        uVisScreen.value.set(size.x / vs.w, size.y / vs.h);
      } else if (visState) {
        visState.mesh.visible = false;
      }

      const rootsOn = activeRootSegs > 0 && show.wood && (show.near || show.mid);
      rootState.mesh.visible = rootsOn;
      if (bakedPines) {
        bakedPines.object.visible = !shadowPassActive && show.leaves && (show.near || show.mid);
        if (bakedPines.object.visible && isPersp) {
          const rawBakedDt = Number.isFinite(lastBakedPineTimeS) ? timeS - lastBakedPineTimeS : 0;
          const dtStepBaked = Number.isFinite(lastBakedPineTimeS) && rawBakedDt >= 0 ? Math.max(0, Math.min(0.05, rawBakedDt)) : 0;
          lastBakedPineTimeS = timeS;
          bakedPines.update(camera as THREE.PerspectiveCamera, size.y, {
            timeS,
            dtStep: dtStepBaked,
            wind: environment.wind,
            windPhase: gustPhase,
            sun: environment.sun,
          });
        }
      }

      const twigsOn = Boolean(cambiumTwigState && !shadowImpostorsActive && (!setup.instanced || (!shadowPassActive && show.near)));
      if (cambiumTwigState) {
        uShadowPass.value = shadowPassActive ? 1 : 0;
        uShadowImpostors.value = shadowImpostorsActive ? 1 : 0;
        syncCambiumTwigVisibility();
      }
      const flowersOn = Boolean(flowerState?.out() && show.leaves && !shadowPassActive && (show.near || show.mid || show.far));
      if (flowersOn && activeN > 0) flowerState?.fill();
      if (flowerState) for (const mesh of flowerState.meshes) mesh.visible = activeN > 0 && flowersOn;

      if (activeN > 0 && V > 0) {
        const treeGroups = Math.max(1, Math.ceil(activeN / 64));
        setDispatch(cull, treeGroups);
        if (occMode === "canopy") setDispatch(hizCanopySplat, Math.max(1, occluderCount));
        if (twigsOn && cambiumTwigState) setDispatch(cambiumTwigState.passes[1], treeGroups);
        if (flowersOn && flowerState) setDispatch(flowerState.passes[1], treeGroups);
        if (rootsOn) setDispatch(rootState.cull, Math.max(1, Math.ceil(activeRootSegs / 64)));
        const promDispatch = effWindIdx === 2 && !skipWindStep ? Math.max(maxSlotNow, prevMaxPromotedSlot) + 1 : 0;
        if (effWindIdx === 2 && !skipWindStep) prevMaxPromotedSlot = maxSlotNow;
        if (promDispatch > 0) setDispatch(treeWindStep, boneParallelWind ? promDispatch : Math.max(1, Math.ceil(promDispatch / 64)));
        const runWindBone = promDispatch > 0 ? 1 : 0;
        const splatOn = !shadowPassActive && show.far && show.leaves && effMode === "splat" && !!visState;
        const flBatch = Boolean(flReady && flActive?.canBatch && flDetail);
        const key = `${occMode}:${splatOn ? 1 : 0}:${rootsOn ? 1 : 0}:${effWindIdx}:${twigsOn ? 1 : 0}:${flowersOn ? 1 : 0}:${shadowPassActive ? 1 : 0}:${skipWindStep ? 1 : 0}:${runWindBone}:${flBatch ? 1 : 0}`;
        let passes = passCache.get(key);
        if (!passes) {
          passes = [];
          if (occMode === "canopy") {
            passes.push(hizClear, hizCanopySplat, ...hizDownsamplePasses);
          } else if (occMode === "depth") {
            passes.push(hizDepthSeed, ...hizDownsamplePasses);
          }
          if (effWindIdx === 0 || skipWindStep) {
            passes.push(cull, finish);
          } else if (effWindIdx === 1 || shadowPassActive || !runWindBone) {
            passes.push(cull, treeAmbientWindStep, finish);
          } else {
            passes.push(cull, treeAmbientWindStep, treeWindStep, finish);
          }
          if (twigsOn && cambiumTwigState) passes.push(...cambiumTwigState.passes);
          if (flowersOn && flowerState) passes.push(...flowerState.passes);
          if (rootsOn) passes.push(rootState.cull, rootFinish);
          if (splatOn && visState) {
            passes.push(visState.clear, visState.prepare, visState.splatPatches, visState.splatMicro, visState.finish);
          }
          if (flBatch && flActive) passes.push(flActive.placeCompute);
          passCache.set(key, passes);
        }
        keepShapesInReach();
        const flParams = flActive && flDetail ? {
          camera,
          activeN,
          width: Math.max(1, Math.round(size.x)),
          height: Math.max(1, Math.round(size.y)),
          pxPerM: uPxPerM.value,
          reversedDepth: Boolean(renderer.reversedDepthBuffer),
          detail: flDetail,
          twigReach: detail.twigReach,
          drawLeaves: show.leaves,
        } : null;
        let flBatched = false;
        if (flActive && flParams) {
          maybeReadbackScannedLeaves(renderer);
          flActive.setVisible(true);
          if (flBatch) flBatched = flActive.beginBatch(passes, flParams);
        } else if (farLeavesState) {
          farLeavesState.setVisible(false);
        }
        let batchOk = false;
        try {
          renderer.compute(passes);
        } finally {
          if (flBatched && flActive) batchOk = flActive.endBatch();
        }
        if (flActive && flParams && !batchOk) {
          flActive.draw(flParams);
        }
      } else if (farLeavesState) {
        farLeavesState.setVisible(false);
      }
    },
    bakeShade,
    sunAt,
    get shadeTexture() {
      return shadeNode.value as THREE.DataTexture;
    },
    ready,
    setSpecies(list) {
      species = list.length > speciesCount ? list.slice(0, speciesCount) : list;
      looks = species.map(foliageLook);
      packSpecies();
      speciesAttr.needsUpdate = true;
      rebuildOccluders();
      impDirty = true;
      reachStale = true;
    },
    showTrees(which) {
      if (which === null) shownData.fill(1, 0, activeN);
      else {
        shownData.fill(0);
        for (const i of which) if (i >= 0 && i < activeN) shownData[Math.floor(i)] = 1;
      }
      reachStale = true;
      syncTreeRow5Flags();
    },
    setRoots(nextRoots) {
      unpackedRoots = unpackRootSegments(nextRoots, activeN);
      syncTreeRow5Flags();

      activeRootSegs = unpackedRoots.segCount;
      uRootSegCount.value = activeRootSegs;
      if (activeRootSegs === 0) {
        rootArgs.array[1] = 0;
        rootArgs.needsUpdate = true;
        rootState.mesh.visible = false;
      } else if (activeRootSegs > rootState.capacity) {
        group.remove(rootState.mesh);
        rootState.cull.dispose();
        rootState.segAttr.dispose();
        rootState.visAttr.dispose();
        rootState.geom.dispose();
        rootState.mat.dispose();
        rootState = buildRootPipeline(Math.max(activeRootSegs, rootState.capacity * 2), unpackedRoots.data);
        passCache.clear();
      } else {
        (rootState.segAttr.array as Float32Array).fill(0, activeRootSegs * ROOT_SEG_FLOATS);
        (rootState.segAttr.array as Float32Array).set(unpackedRoots.data);
        rootState.segAttr.needsUpdate = true;
      }
    },
    async countDrawn(renderer) {
      const out = [0, 0, 0];
      // (No trees: nothing is culled, and the counts were never on the graphics card to read back.)
      if (activeN === 0 || V === 0) return out;
      const readFromWood = Boolean(activeCambiumTwigs && !hasNearDabs);
      const [bufRaw, impRaw] = await Promise.all([renderer.getArrayBufferAsync(readFromWood ? woodArgs : dabArgs), renderer.getArrayBufferAsync(impArgs)]);
      const buf = new Uint32Array(bufRaw);
      const impBuf = new Uint32Array(impRaw);
      // (A tier counts only as drawn when its meshes are shown: `show`.)
      const shown = [show.near, show.mid, show.far].map((on) => on && (show.wood || show.leaves));
      if (readFromWood) {
        if (shown[0]) {
          for (let d = 0; d < WOOD_DEPTHS; d++) {
            for (let v = 0; v < V; v++) out[0] += buf[((TIERS + d) * V + v) * 5 + 1];
          }
        }
        for (let t = 1; t < TIERS; t++) if (shown[t]) for (let v = 0; v < V; v++) out[t] += buf[(t * V + v) * 5 + 1];
      } else {
        for (let t = 0; t < TIERS; t++) if (shown[t]) for (let v = 0; v < V; v++) out[t] += buf[(t * V + v) * 5 + 1];
      }
      if (show.far && show.leaves && detail.farMode !== "dabs" && detail.farMode !== "voxels") out[2] += impBuf[1] ?? 0;
      return out;
    },
    dispose() {
      // (The compute passes own pipelines and bind groups in the renderer, and the storage buffers live
      // apart from any geometry: none of them is freed unless disposed by name.)
      disposed = true;
      cull.dispose();
      bakedPines?.dispose();
      treeAmbientWindStep.dispose();
      treeWindStep.dispose();
      finish.dispose();
      rootFinish.dispose();
      rootState.cull.dispose();
      hizClear.dispose();
      hizCanopySplat.dispose();
      hizDepthSeed.dispose();
      for (const p of hizDownsamplePasses) p.dispose();
      for (const a of [treeAttr, variantAttr, speciesAttr, lobeAttr, layerAttr, lightBoxAttr, visibleAttr, countAttr, treeFrameAttr, hizAttr, occluderIdsAttr, dabArgs, woodArgs, strokeArgs, sheetArgs, frondArgs, impArgs, rootCountAttr, rootArgs, rootState.segAttr, rootState.visAttr]) a.dispose();
      rootTemplate.dispose();
      rootState.geom.dispose();
      rootState.mat.dispose();
      palmTex?.dispose();
      lightTex.dispose();
      impAlbedoTex.dispose();
      impAuxTex.dispose();
      placeholderDepth.dispose();
      impQuadGeom.dispose();
      impMat.dispose();
      if (bakeState) {
        bakeState.rt.dispose();
        const bakeMats = new Set<THREE.Material>();
        for (const e of bakeState.entries) {
          e.args.dispose();
          e.geom.dispose();
          bakeMats.add(e.mat);
        }
        for (const m of bakeMats) m.dispose();
      }
      if (visState) {
        visState.clear.dispose();
        visState.prepare.dispose();
        visState.splatPatches.dispose();
        visState.splatMicro.dispose();
        visState.finish.dispose();
        visState.visAttr.dispose();
        visState.splatDataAttr.dispose();
        visState.visWorkAttr.dispose();
        visState.tileDrawArgs.dispose();
        visState.geom.dispose();
        visState.mat.dispose();
      }
      prepackedFarTwigs = null;
      if (farLeavesState) {
        farLeavesState.dispose();
        farLeavesState = null;
      }
      if (clusterWindState) {
        clusterWindState.bridgePass.dispose();
        clusterWindState.boneAttr.dispose();
        clusterWindState = null;
      }
      if (cambiumTwigState) {
        for (const p of cambiumTwigState.passes) p.dispose();
        for (const a of cambiumTwigState.attrs) a.dispose();
        cambiumTwigState.twigArgs.dispose();
        cambiumTwigState.expandDispatchAttr.dispose();
        cambiumTwigState.twigLeafAlbedo.dispose();
        cambiumTwigState.twigLeafNormal.dispose();
      }
      if (flowerState) {
        for (const p of flowerState.passes) p.dispose();
        for (const a of flowerState.attrs) a.dispose();
        flowerState.args.dispose();
        flowerState.dispatchAttr.dispose();
      }
      cambiumVolBoxAttr?.dispose();
      cambiumVolSunTex?.dispose();
      cambiumVolMetaTex?.dispose();
      passCache.clear();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      cardsTex.dispose();
      barkAlbedo.dispose();
      barkNormal.dispose();
      // (The sheets in use: the drawn ones, or the painted ones that took their place and disposed them.)
      sheetTex?.dispose();
      sheetTex = null;
      if (shadeNode.value !== shadeTex) shadeNode.value.dispose();
      shadeTex.dispose();
      // (three keeps the last material each of its shared material nodes was drawn with (MaterialNode's
      // `_propertyCache`), and a material's nodes reach everything these trees were made of: theirs let go of, a
      // set disposed is not held until something else is drawn.)
      for (const m of [...materials, rootState.mat, impMat, ...(bakeState ? new Set(bakeState.entries.map((e) => e.mat)) : []), ...(visState ? [visState.mat] : [])]) letGoOfNodes(m);
    },
  };
  WOOD_CPU_STATES.set(out, { N, treeData, variantData, grown, ownRoots: globalOwnRoots, near: tierShapesOf(real)[0], built: new Map() });
  return out;
}

/** How many variants' near wood `extractNearWoodTrianglesCpu` keeps built, the last asked. */
const NEAR_WOOD_KEPT = 4;

const WOOD_CPU_STATES = new WeakMap<
  Trees,
  {
    N: number;
    treeData: Float32Array;
    variantData: Float32Array;
    /** The variants grown, whose near wood is built again when asked (as the workers build it, a variant alone). */
    grown: readonly GrownTree[];
    ownRoots: boolean;
    /** What its near wood is drawn as. */
    near: TierShape;
    /** The near wood built of the last variants asked (`NEAR_WOOD_KEPT`), by variant, last asked last. */
    built: Map<number, { upper: Pieces; footClose: Pieces }>;
  }
>();

/** A variant's near wood (its upper wood and its close foot), built alone as the workers build it: its range the first. */
function nearWoodOf(state: NonNullable<ReturnType<typeof WOOD_CPU_STATES.get>>, v: number): { upper: Pieces; footClose: Pieces } {
  let got = state.built.get(v);
  if (got) state.built.delete(v);
  else {
    const near = splitNearWoodPieces(aloneAt(state.grown[v], v), state.near, state.ownRoots);
    got = { upper: near.upper, footClose: near.footClose };
  }
  state.built.set(v, got);
  while (state.built.size > NEAR_WOOD_KEPT) state.built.delete(state.built.keys().next().value!);
  return got;
}

export interface ExtractedNearWoodMesh {
  /** World-space triangle vertices `[x0, y0, z0, x1, y1, z1, x2, y2, z2, ...]` (9 floats per triangle). */
  positions: Float32Array;
  /** Per-triangle root stem index (`0..K-1`), or `-1` for branches / ribbons / procedural roots. */
  stemIndices: Int16Array;
  /** Per-vertex `TreeFoot` blend weight (`3` floats per triangle, `1.0` inside `TreeFoot`). */
  footWeights: Float32Array;
}

const cpuSmoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / Math.max(1e-9, e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Evaluate near-tier wood mesh triangles for tree `treeIndex` in world space at rest (`wind = 0`),
 * mirroring the exact vertex equations of `woodMaterial(0)` on `trees`'s GPU buffers.
 */
export function extractNearWoodTrianglesCpu(trees: Trees, treeIndex: number): ExtractedNearWoodMesh {
  const state = WOOD_CPU_STATES.get(trees);
  if (!state) throw new Error("extractNearWoodTrianglesCpu: unknown Trees instance");
  const { N, treeData, variantData } = state;
  if (treeIndex < 0 || treeIndex >= N) throw new RangeError(`treeIndex ${treeIndex} out of bounds [0, ${N})`);

  const tb = treeIndex * TREE_ROWS * 4;
  const rx = treeData[tb], ry = treeData[tb + 1], rz = treeData[tb + 2], yaw = treeData[tb + 3];
  const r1x = treeData[tb + 4], r1y = treeData[tb + 5], r1z = treeData[tb + 6], r1w = treeData[tb + 7];
  const r2w = treeData[tb + 11];
  const r3x = treeData[tb + 12], r3y = treeData[tb + 13], mirror = treeData[tb + 14], vIdx = Math.round(treeData[tb + 15]);
  const r5x = treeData[tb + 20], r5y = treeData[tb + 21], r5z = treeData[tb + 22], footOff = Math.round(treeData[tb + 23]);

  const vb = vIdx * 12;
  const v0x = variantData[vb], v0y = variantData[vb + 1], v0z = variantData[vb + 2], v0w = variantData[vb + 3];
  const across = r1z / v0z;
  const trunkUp = r1y / Math.max(v0y, 0.01);
  const crownUp = (r1x - r1y) / Math.max(v0x - v0y, 0.01);
  const woodScale = r1w / v0w;
  const yawC = Math.cos(yaw);
  const yawS = Math.sin(yaw);

  const isStumpTree = r5z > 0.5 && r5z < 1.5;
  const yHold = Math.max(RAILE_BH, r1y);
  const leanBend = (y: number) => {
    const b = Math.max(r1y, 0.05);
    const quad = y <= 0 ? y : y - (y * y * ((1 - LEAN_CROWN_SLOPE) * 0.5)) / b;
    const lin = b * ((1 - LEAN_CROWN_SLOPE) * 0.5) + y * LEAN_CROWN_SLOPE;
    const regular = y < b ? quad : lin;
    if (!isStumpTree) return regular;
    const ySub = Math.max(y - yHold, 0);
    const bSub = Math.max((r1x - yHold) * 0.5, 0.25);
    if (y <= yHold) return 0;
    return ySub < bSub ? (ySub * ySub * LEAN_CROWN_SLOPE * 0.5) / bSub : (ySub - bSub * 0.5) * LEAN_CROWN_SLOPE;
  };
  const toWorld = (qx: number, qy: number, qz: number): [number, number, number] => {
    const ly = leanBend(qy);
    const lx = qx + r3x * ly;
    const lz = qz + r3y * ly;
    return [rx + lx * yawC + lz * yawS, ry + qy, rz + lz * yawC - lx * yawS];
  };
  const dirToWorldXZ = (dx: number, dz: number): [number, number] => [dx * yawC + dz * yawS, dz * yawC - dx * yawS];

  const foot = trees.feet[treeIndex];
  const { upper: nearWood, footClose } = nearWoodOf(state, vIdx);
  const upperRange = nearWood.ranges[0];
  const footRange = footClose.ranges[0];
  const upperTris = upperRange ? Math.floor(upperRange.indexCount / 3) : 0;
  const footTris = footRange ? Math.floor(footRange.indexCount / 3) : 0;
  const totalTris = upperTris + footTris;
  if (totalTris === 0) {
    return { positions: new Float32Array(0), stemIndices: new Int16Array(0), footWeights: new Float32Array(0) };
  }

  const positions = new Float32Array(totalTris * 9);
  const stemIndices = new Int16Array(totalTris);
  const footWeights = new Float32Array(totalTris * 3);

  const emitPieces = (pieces: Pieces, range: Pieces["ranges"][number] | undefined, triBase: number, withFoot: boolean) => {
    if (!range || range.indexCount === 0) return;
    const posArr = pieces.attributes.position.array;
    const radArr = pieces.attributes.aRadial.array;
    const nrmArr = pieces.attributes.aNormal.array;
    const limbArr = pieces.attributes.aLimb.array;
    const woodArr = pieces.attributes.aWood.array;
    const axisArr = pieces.attributes.aAxis.array;

    const evalVert = (vi: number): { pos: [number, number, number]; stemIdx: number; footW: number } => {
      const px = posArr[3 * vi], py = posArr[3 * vi + 1], pz = posArr[3 * vi + 2];
      const ax0 = radArr[4 * vi], ay0 = radArr[4 * vi + 1], az0 = radArr[4 * vi + 2], rBase = radArr[4 * vi + 3];
      const nx0 = nrmArr[3 * vi], ny0 = nrmArr[3 * vi + 1], nz0 = nrmArr[3 * vi + 2];
      const limbY = limbArr[4 * vi + 1];
      const woodY = woodArr[4 * vi + 1];
      const woodW = woodArr[4 * vi + 3];
      const axisX = axisArr[3 * vi], axisY = axisArr[3 * vi + 1], axisZ = axisArr[3 * vi + 2];

      const cy = py < 0 ? py * Math.max(trunkUp, 0.75) : py < v0y ? py * trunkUp : r1y + (py - v0y) * crownUp;
      const cx = px * mirror * across;
      const cz = pz * across;

      const isRibbon = nx0 * nx0 + ny0 * ny0 + nz0 * nz0 < 0.25;
      const isProcRoot = limbY <= -1.5;
      const ownRoots = r5y >= 1.5 ? r5y - 2 : r5y;
      if (isProcRoot && ownRoots < 0.5) return { pos: [rx, ry - 1, rz], stemIdx: -1, footW: 0 };

      const isMainStem = woodY < 0.5 && !isProcRoot;
      const r0 = rBase * woodScale;
      const fx = ax0 * mirror;
      const fy = ay0;
      const fz = az0;
      const hRaw = cy;

      let stumpRegion = 0;
      let rVar = r0;
      let radX = fx, radY = fy, radZ = fz;
      if (isStumpTree && isMainStem && !isRibbon) {
        const fhl = Math.hypot(fx, fz);
        const fl = Math.max(Math.hypot(fx, fy, fz), 1e-4);
        const stumpCapOk = cpuSmoothstep(0.05, 0.25, fhl) * (1 - cpuSmoothstep(0.35, 0.55, Math.abs(fy) / fl));
        const hcS = Math.max(0, Math.min(RAILE_BH, hRaw));
        const sPhase = r2w * Math.PI * 2;
        const srl = Math.hypot(fx, fz) || 1;
        const sx = fx / srl, sz = fz / srl;
        const angS = Math.atan2(sz, sx);
        const { r: rFluted } = evalStumpFlutedRadius(r1w, r5x, hcS, angS, sPhase);
        const special = woodW >= 1.5;
        const rAbove = special ? Math.max(r1w, r0) : r1w;
        const rTarget = hRaw <= RAILE_BH ? rFluted : rAbove;
        stumpRegion = (1 - cpuSmoothstep(yHold, yHold + Math.max(0.4, (r1x - yHold) * 0.25), hRaw)) * stumpCapOk;
        rVar = r0 * (1 - stumpRegion) + rTarget * stumpRegion;
        radX = fx * (1 - stumpRegion) + sx * stumpRegion;
        radY = fy * (1 - stumpRegion);
        radZ = fz * (1 - stumpRegion) + sz * stumpRegion;
      }

      const stumpPin = isStumpTree && isMainStem && !isRibbon
        ? (1 - cpuSmoothstep(yHold, yHold + 0.4, cy)) * cpuSmoothstep(0.05, 0.25, Math.hypot(fx, fz)) * (1 - cpuSmoothstep(0.35, 0.55, Math.abs(fy) / Math.max(Math.hypot(fx, fy, fz), 1e-4)))
        : 0;
      const mx = cx * (1 - stumpPin);
      const mz = cz * (1 - stumpPin);
      const atVar = toWorld(mx + radX * rVar, cy + radY * rVar, mz + radZ * rVar);

      let footW = 0;
      let stemIdx = -1;
      let atFoot: [number, number, number] = atVar;
      const inFootZone = withFoot && hRaw < 2.65 && isMainStem && !isRibbon && !isStumpTree && foot && foot.stems.length > 0;
      if (inFootZone && footOff > 0) {
        const wantStem = Math.max(0, Math.min(15, Math.floor(-woodY + 0.5)));
        stemIdx = Math.min(wantStem, foot.stems.length - 1);
        const stem = foot.stems[stemIdx];
        const [rwX, rwZ] = dirToWorldXZ(fx, fz);
        const rwl = Math.hypot(rwX + 1e-6, rwZ) || 1;
        const ux = (rwX + 1e-6) / rwl;
        const uz = rwZ / rwl;
        const theta = Math.atan2(uz, ux);
        const [scx, scz] = evalStemCenter(stem, hRaw);
        const { r: rFoot } = evalStemRadiusAndGrad(stem, foot.raileB, hRaw, theta);
        const aL = Math.hypot(ax0, ay0, az0) || 1;
        const bL = Math.hypot(axisX, axisY, axisZ) || 1;
        const rDot = Math.abs((ax0 * axisX + ay0 * axisY + az0 * axisZ) / (aL * bL));
        const footCapOk = 1 - cpuSmoothstep(0.65, 0.85, rDot);
        const varFade = 1 - cpuSmoothstep(2.40, 2.55, py);
        const blendSpan = Math.max(0.55, Math.min(1.1, (r1x - stem.top) * 0.28));
        footW = (1 - cpuSmoothstep(stem.top, stem.top + blendSpan, hRaw)) * footCapOk * varFade;
        atFoot = [rx + scx + ux * rFoot, ry + hRaw, rz + scz + uz * rFoot];
      } else if (inFootZone) {
        const wantStem = Math.max(0, Math.min(15, Math.floor(-woodY + 0.5)));
        stemIdx = Math.min(wantStem, foot.stems.length - 1);
      }

      return {
        pos: [
          atVar[0] * (1 - footW) + atFoot[0] * footW,
          atVar[1] * (1 - footW) + atFoot[1] * footW,
          atVar[2] * (1 - footW) + atFoot[2] * footW,
        ],
        stemIdx: footW > 0 || (footOff === 0 && stemIdx >= 0) ? stemIdx : -1,
        footW,
      };
    };

    const triCount = Math.floor(range.indexCount / 3);
    const cache = new Map<number, ReturnType<typeof evalVert>>();
    const getV = (idx: number) => {
      let v = cache.get(idx);
      if (!v) {
        v = evalVert(idx);
        cache.set(idx, v);
      }
      return v;
    };
    for (let t = 0; t < triCount; t++) {
      const i0 = range.baseVertex + pieces.index[range.firstIndex + t * 3];
      const i1 = range.baseVertex + pieces.index[range.firstIndex + t * 3 + 1];
      const i2 = range.baseVertex + pieces.index[range.firstIndex + t * 3 + 2];
      const v0 = getV(i0), v1 = getV(i1), v2 = getV(i2);
      const tri = triBase + t;
      const po = tri * 9;
      positions[po] = v0.pos[0]; positions[po + 1] = v0.pos[1]; positions[po + 2] = v0.pos[2];
      positions[po + 3] = v1.pos[0]; positions[po + 4] = v1.pos[1]; positions[po + 5] = v1.pos[2];
      positions[po + 6] = v2.pos[0]; positions[po + 7] = v2.pos[1]; positions[po + 8] = v2.pos[2];
      stemIndices[tri] = v0.stemIdx >= 0 && v1.stemIdx === v0.stemIdx && v2.stemIdx === v0.stemIdx ? v0.stemIdx : -1;
      footWeights[tri * 3] = v0.footW;
      footWeights[tri * 3 + 1] = v1.footW;
      footWeights[tri * 3 + 2] = v2.footW;
    }
  };

  emitPieces(footClose, footRange, 0, true);
  emitPieces(nearWood, upperRange, footTris, false);
  return { positions, stemIndices, footWeights };
}
