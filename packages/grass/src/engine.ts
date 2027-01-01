// The grass itself: squares of plants that follow the camera, each plant
// placed, grown and lit by a compute pass and stood up as leaves.
//
// Every number that describes a kind of grass is in the species table
// (species.ts).
//
// What is drawn, from the eye outward:
//
//   peak, mid   two squares of fine single leaves, three to a plant, as
//               close together as a real sward near their centres and
//               steadily thinner outward (a leaf left standing where others
//               were thinned out is drawn broader by as much);
//   far         a wide square of tufts, a few broad blades each, out to the
//               grass's range, giving way to the fine leaves where they stand.
//
// A plant stays where it grows: the squares move in whole cells, so the view
// only chooses which plants are drawn.

import * as THREE from "three/webgpu";
import { TILE, appendTiles, groundPlanes } from "./viewTiles.ts";
import { roughSurface } from "./rough.ts";
import { Break, Fn, If, Loop, nodeObject, abs, array, asin, bool, ceil, atomicAdd, atomicStore, attribute, cross, cameraPosition, clamp, cos, dFdx, dFdy, distance, dot, exp, float, floor, fract, globalId, instanceIndex, int, ivec2, length, max, min, mix, mod, normalize, normalWorld, positionGeometry, positionWorld, pow, round, screenCoordinate, sign, sin, smoothstep, sqrt, step, storage, texture, textureLoad, uint, uniform, uniformArray, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { type GrassDistance, PLANT_REACH_LUCK, frustumPlanesPad, plantReach, resolveDistance } from "./distance.ts";
import { ROUGH_FADE, type GrassTransitions, clampTransitions, resolveTransitions, turfShadowFocus } from "./transitions.ts";
import { type HeightSource, type MapSource, type MowSource } from "./field.ts";
import { makeNoiseTexture } from "./noise.ts";
import { MAX_IMPRINTS, createImprints, type TurfImprint } from "./imprints.ts";
import { courseClipmaps } from "./courseScale.ts";
import { virtualCanopy } from "./groundTruth.ts";
import { canopyLighting } from "./canopy.ts";
import { FLOWER_SLOTS, FLOWERS, type Flower, MAX_BLOOMS, MAX_PETALS, makeFlowerTable, packFlowers } from "./flowers.ts";
import { MAX_SPECIES, SPECIES_SLOTS, type Species, makeSpeciesTable, packSpecies } from "./species.ts";
import { HEADS, paintSeedHeads } from "./seedHeads.ts";
import { type FarStreaksController, type FarStreaksOptions, createFarStreaks } from "./streaks.ts";
import { unwrapMixedMap } from "./mix.ts";
import { hashCell, hashCellInline, placeInSquare, rankStore } from "./placement.ts";
import { cardOnly, releaseArray, releaseOnUpload, released } from "./release.ts";
import { COARSE_RING_US, THING_EDGE_CLEAR_M, THING_MAX_DEFLECT, THING_MIN_BLADE_M, THING_PASS2_MARGIN_M, THING_PASS2_REPEATS, THING_PRESS_OUT, THING_PRESS_STEPS, THING_SIGHT_PART_PAD_M, THING_SIGHT_TIP_LIFT_M, THING_SIGHT_WINDOW_PAD_M } from "./things.ts";
import { GUST_ADVECT_RATE, MAX_WIND_FORCES, type WindForce, buildEvalLocalForcesGpu, evalGustEnvelopeGpu, evalGustLightGpu, evalWorldGustPhaseGpu, packWindForces } from "./wind.ts";

type Int = THREE.Node<"int">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
/** A loop in the shader from 0 up to `end`, its counter called `name` (apart from the counter of any loop it is in). */
const namedLoop = (end: Int, name: string, body: (i: Int) => void) =>
  (Loop as unknown as (p: object, f: (inputs: Record<string, Int>) => void) => void)({ start: int(0), end, type: "int", condition: "<", name }, (inputs) => body(inputs[name]));
/**
 * WGSL's `select(b, a, cond)`: `a` where `cond`, else `b`, both worked out and no branch. TSL's own `select` is an
 * `if`, and whatever goes into it that is first needed there is written out again inside each branch: the
 * bake's leaf was written out six times over. (Its `uniformFlow()` gives a `select`, but in r187 it reaches every
 * `select` inside it as well and leaves those an empty variable where they are used again outside.)
 */
class PickNode extends THREE.Node {
  readonly cond: THREE.Node;
  readonly a: THREE.Node;
  readonly b: THREE.Node;
  constructor(cond: THREE.Node, a: THREE.Node, b: THREE.Node) {
    super();
    this.cond = cond;
    this.a = a;
    this.b = b;
  }
  override getNodeType(builder: THREE.NodeBuilder) {
    return this.a.getNodeType(builder);
  }
  override generate(builder: THREE.NodeBuilder, output?: string | null) {
    const type = this.getNodeType(builder);
    const c = this.cond.build(builder, "bool") as string;
    const a = this.a.build(builder, type) as string;
    const b = this.b.build(builder, type) as string;
    // (Both in three's builders, the WebGPU one's and the WebGL one's, if not in its types.)
    const b2 = builder as unknown as { getTernary(c: string, a: string, b: string): string; format(snippet: string, from: string, to?: string | null): string };
    return b2.format(b2.getTernary(c, a, b), type, output);
  }
}
const pick = <T extends THREE.Node>(cond: THREE.Node<"bool">, a: T, b: T | THREE.Node): T => nodeObject(new PickNode(cond, a, b)) as unknown as T;
/** A place's slopes across the picture (d/dx, d/dy), for a texture read inside a branch. */
type Slopes = [Vec2, Vec2];

/** The top of a stand, as a share of its species' height: rough stands reach `Species.height` cleanly. */
const STAND_TOP = 1;

/** Where the top of a stand of `species` really sits (m above the ground), for seating a ball or collider on it. */
export function standTop(species: Pick<Species, "height">): number {
  return Math.max(0, species.height) * STAND_TOP;
}
/**
 * How dark a stand is as a whole beside its leaves' own colour, 0..1: its roots are in its own shade, and
 * what is seen of it from any way off is root to tip together. For a host that says what colour a stand
 * of grass is to be, rather than its leaves: give the species that colour over this. (`sunUp`: the sun's
 * height, as the sine of its angle; `depth`: `look.depth`. The same sum the shaders do.)
 */
export function standTone(species: Pick<Species, "height" | "density" | "rootShade">, sunUp = 0.7, depth = 0.5): number {
  const leafArea = Math.min(6, species.height * 60 + 0.75) * Math.min(1.5, Math.max(0.3, species.density)) * (1.55 - species.rootShade);
  const reaches = Math.exp((-leafArea * 0.5) / Math.max(sunUp, 0.15)) * 0.62 + Math.exp(-leafArea * 0.5) * 0.38;
  const rootDark = species.rootShade + (Math.min(1, Math.max(0.06, reaches)) - species.rootShade) * depth;
  return rootDark + (1 - rootDark) * STAND_MEAN;
}

/** Default edge height ramp, leaf broadening, altitude thinning, and tuft width/melt live in `src/transitions.ts`. */
/** How many points a trail through the grass has at most (see `Grass.setTrail`). */
export const MAX_TRAIL = 24;
/** Two points of a trail further apart than this (m) are not joined. */
const TRAIL_GAP_M = 1.8;
/**
 * Grass a thing went through is back up after this long (s): dry, in about a second (a ball is 46 g, and
 * leaves it bent aside spring back as it leaves them; nothing is left to see); wet, a few seconds, a wet
 * leaf being heavier and clinging to its neighbours. Estimates: nobody has timed it. At its lowest it is
 * this share of its height.
 */
const TRAIL_UP_DRY_S = 1.1;
const TRAIL_UP_WET_S = 3.5;
/**
 * What a thing going through wet grass leaves is not bent leaves but leaves with the water wiped off
 * them: a darker line through grass that is pale with dew, there until the grass dries or is wet again.
 * It is kept this long (s), fading over the last third, and at its darkest the leaves' colour times this
 * (in grass wholly wet: `look.wet`).
 */
const TRAIL_WIPED_S = 240;
const TRAIL_WIPED_TINT = 0.8;
const TRAIL_TALL = 0.5;
/** How crushed grass is under a foot (`flat`), as a share of a trail's crush, and in its print after. */
const FOOT_CRUSH = 0.8;
/**
 * The grid that keeps what went through the grass (`createGrass`, "The grass's memory"): its cells
 * across (m) and how many a side. 30 m about the eye: a track further off than that is let go.
 */
const TRACK_CELL_M = 0.04;
/** How far over the grass in a track is laid, the way the thing went (as a lean: 1 is nearly flat). */
const TRAIL_LAY = 0.85;
/** A stir of the air moves the grass within this far (m) of it. */
const STIR_REACH_M = 0.32;
/** How many things can lie in the grass at once (see `Grass.setThings`). */
export const MAX_THINGS = 4;

/** Something lying in the grass: a sphere. */
export interface GrassThing {
  /** Its centre (m, the world's). */
  x: number;
  y: number;
  z: number;
  radius: number;
  /** The grass is gone within this far (m) of its centre, growing back to full height a little beyond: a nest it has pressed. 0: none. */
  clear?: number;
  /**
   * Keep it in sight: the leaves standing between the eye and it are kept under a line from the eye to
   * it, so that this share of its height shows from the top down (`true`: half, the line to its middle),
   * and how deep it sits can be read off. Grass taller than a ball hides the ball altogether otherwise.
   * To show a lie as it is, give the share of it that stands above the grass, or a little more.
   */
  keepSeen?: boolean | number;
  /**
   * Not a sphere but a place on the ground something stands on, `radius` across (a foot): the grass
   * there is pressed down to a third of its height, coming back up over half as far again. `y`,
   * `clear` and `keepSeen` mean nothing for it.
   */
  flat?: boolean;
}

/**
 * Where the middle of a ball goes (m above its ground) for `showing` of its height, 0..1, to stand above
 * grass `grassTall` high: a ball in rough is held up by the grass, and its lie is how much of it shows.
 * Never lower than resting on the ground.
 */
export function thingMiddleFor(grassTall: number, radius: number, showing: number): number {
  const top = grassTall * STAND_TOP;
  return Math.max(radius, top + (Math.min(1, Math.max(0, showing)) * 2 - 1) * radius);
}

/** One square of plants. */
export interface GrassLayer {
  /** Plants along a side, and their spacing (m). */
  count: number;
  spacing: number;
  /** Leaves to a plant. */
  blades: number;
  /** How far it is drawn (m): a tuft layer from the eye, a fine layer from its own centre. */
  range: number;
}

/** A finer square of fine leaves still, drawn only while the eye is close enough over the ground that its leaves can be seen (by its reach). */
export interface NearLayer extends GrassLayer {
  /** Not read: the square is drawn by its reach, as the others are. Kept so a host that gives it still compiles. */
  within: number;
  /** Only stands shorter than this (m) grow in it: a square fine enough for a green's shoots is far more leaves than rough has. */
  below?: number;
}

export interface GrassLayers {
  far: GrassLayer;
  peak: GrassLayer;
  mid: GrassLayer;
  /**
   * A coarser square of fine leaves beyond `mid`, drawn only when leaves can be seen that far: when the
   * broadest species' leaf is still half a pixel wide in the picture beyond `mid`'s reach (a large
   * display, a long lens, a broad-leaved grass). Left out, the leaves end with `mid`.
   */
  wide?: GrassLayer;
  /** Finer squares for an eye close to the ground, finest first. */
  near: NearLayer[];
  /** How far ahead of the eye the far tufts' square is centred (m). */
  farAhead: number;
  /** Not read: the fine squares are centred by their own reach. Kept so a host that gives them still compiles. */
  peakAhead: number;
  /** Not read, as `peakAhead`. */
  midAhead: number;
}

/**
 * The squares by default. Far: 62,500 tufts of eight blades,
 * 22 cm apart, to 48 m. Peak and mid: 110,000 plants of three leaves each,
 * 2 cm and 3.9 cm apart: 7,200 and 2,000 leaves to the square metre at
 * their centres.
 *
 * Near: the same number of plants 5 mm and 1 cm apart,
 * 120,000 and 29,000 leaves to the square metre, which is what a mown sward
 * has. From standing height that is far more than can be seen, so each is
 * drawn only while the eye is within a stride or two of it. Their plants
 * carry up to six leaves, for a species whose density is set above 1.
 * And a third, 2.2 mm apart, for close-mown turf seen from where a ball lies:
 * a green has some twenty shoots to the square centimetre.
 */
export const DEFAULT_LAYERS: GrassLayers = {
  far: { count: 250, spacing: 0.22, blades: 8, range: 48 },
  peak: { count: 332, spacing: 0.0204, blades: 3, range: 3.38 },
  mid: { count: 332, spacing: 0.0388, blades: 3, range: 6.4 },
  wide: { count: 332, spacing: 0.0776, blades: 3, range: 12.8 },
  near: [
    { count: 332, spacing: 0.0051, blades: 6, range: 0.845, within: 1.2 },
    { count: 332, spacing: 0.0102, blades: 6, range: 1.69, within: 2.6 },
    // (A putting green's own density: 20 shoots to the square centimetre, 2.2 mm apart, about the eye
    // when it is down where a ball lies. Only close-mown turf grows in it.)
    { count: 332, spacing: 0.0022, blades: 6, range: 0.365, within: 0.5, below: 0.03 },
  ],
  farAhead: 21,
  peakAhead: 3.0,
  midAhead: 5.2,
};

/** A plant grows once its root is this far (m) inside its species' ground, so a border is a crowded line and not a spill. */
const EDGE_KEEP = 0.02;
/** A tuft's blade stands at most this far (m) from the tuft's root, and never over the border. */
const REACH_MAX = 0.24;
/** A fine plant's leaves at a density of 1. A denser species has more of its layer's `blades`. */
const PLANT_LEAVES = 3;
/**
 * A tussock's breadth (`Species.tussock`), as the square of its radius over the way between clumps: at
 * hardly any tussock the clumps touch and only the corners between them are open; at 1 a tussock is a
 * quarter of the way across.
 */
/** A stand this tall (m) begins to be drawn as tufts where its leaves are too thin to be seen; one two and a half times it, wholly. */
const TUFTS_FOR_UNSEEN_FROM_M = 0.15;
/**
 * An unmown stand (its leaves grown to points) this tall (m) is drawn as tufts where its leaves are too thin
 * to be seen, wholly from twice it: its uneven tips and tussocks are seen as a texture long after a single
 * leaf is not, where a mown sward is level and its ground carries it. (Unmown fescue at 10 cm, as a course's
 * native ground is, had nothing drawn on it between the last leaves a couple of strides off and the far
 * tufts.)
 */
const UNMOWN_TUFTS_FROM_M = 0.04;
const TUSSOCK_WIDEST = 0.42;
const TUSSOCK_SMALLEST = 0.06;
/** A stem (`Species.stem`): how much of its thickness is left at its tip's foot, and how much darker its edges are than its middle, being turned away. */
const STEM_TAPER = 0.45;
/**
 * A stem's flowers (`Species.flower`): a tuft on one side of it, this far up it and this tall (shares of
 * its length), reaching this many of the stem's own breadths out from its middle. The stem's strip is
 * drawn that much broader and cut back to the stem and the tuft, pixel by pixel, and only where the stem
 * is a few pixels broad in the picture: a tuft on a stem a pixel broad is a speck that comes and goes.
 */
const FLOWER_AT = 0.79;
const FLOWER_TALL = 0.03;
const FLOWER_OUT = 7;
const FLOWER_FROM_PX = 1.6;
/**
 * Within this many metres of its stand's edge a tussocked plant grows everywhere: the tussocks close up
 * into a fringe along the edge. (Half as far as the map can tell an edge is, `MapSource.edgeReach`, if that
 * is less: a fringe as broad as that is the whole stand.)
 */
const TUSSOCK_FRINGE_M = 0.6;
/** The share of a stand of stems that is drawn however thin they are in the picture. */
const STEMS_SEEN_LEAST = 0.7;
/** Radians a stem tilts for a lean of 1. */
const STEM_TILT = 1.1;
const STEM_ROUND = 0.42;
/** How far a leaf fully laid by the mower leans, as its tip's reach over its height: some 25 degrees. */
const LAY_LEAN = 0.45;
/** How far up the face of a leaf looks that is hardly laid over at all (radians from level). */
const LAY_FACE_UP = 0.35;
/** How bright a leaf's under face is beside its upper one: it has the ground on it, not the sky. */
const LAY_UNDER = 0.72;
/**
 * A stand seen from too far to see its leaves: how light it is between its roots' shade (0) and its lit
 * tips (1), and how far up it (0 root, 1 tip) the sun it takes is reckoned. The ground that stands in for
 * a stand, the last leaves of a square and the far tufts all go to this, so they meet.
 */
const STAND_MEAN = 0.55;
const STAND_SUN = 0.65;
/**
 * A square of fine leaves is thinned by distance from the eye, not from its own middle: all of it near the
 * eye, none at `LEAF_REACH` times its `range`, by a curve that is level at both ends (`leavesAt`). So the
 * grass is thick at the eye and thins out from there. Living Rough varies that curve by patch. Where one square's
 * leaves run out the next's are still there: there is no ring on the ground for the eye to find, only
 * less and less. The square itself stands `LEAF_AHEAD` of its range in front of the eye, so that all
 * of what the eye sees within the reach is inside it.
 */
const LEAF_REACH = 1.4;
const LEAF_AHEAD = 0.45;
/**
 * How much a far tuft's brightness follows the way it is laid over: a leaf laid towards the sun shows it
 * more of its face and one laid from it less, by this much of the change in how squarely the sun meets it,
 * and never by more than `LAID_LIT_MOST` either way. This is all a gust does to the look of far grass:
 * nothing is painted on it. (A painted patch of paler grass travelling downwind was an overlay, with
 * the grass under it standing still: it read as cloud shadow, not wind.)
 */
const LAID_LIT = 0.6;
const LAID_LIT_MOST = 0.16;
/** A crown is ground that stands this much (m) above the mean of the ground this far (m) round it; a hollow lies this much below the mean further round. */
const SITE_NEAR_M = 2.5;
const SITE_NEAR_RISE = 0.05;
const SITE_FAR_M = 9;
const SITE_FAR_DROP = 0.3;
/** How bright a leaf (or the ground) in another leaf's shadow is beside one in the sun: it still has the sky, and the light through the leaves. */
const LEAF_IN_SHADE = 0.5;
/** Grass shorter than the first (m) does not swing in the wind at all; grass as tall as the second swings freely. */
const SWING_FROM_M = 0.045;
const SWING_FULL_M = 0.11;
/**
 * The most a leaf's shine adds to its colour (of white, 1 being the sun's light full on a white card). A leaf's
 * glint can be far brighter than this in life; but a host that blooms what is bright (as a game's picture often
 * does) makes a lamp of every glint, and a field of swaying leaves flashes.
 */
const LEAF_SHINE_MOST = 0.3;
/** No leaf is given a colour brighter than this, whatever `look.brightest` says: past it something has gone wrong. */
const LEAF_BRIGHT_MOST = 4;
/** A leaf this many pixels broad in the picture shows its shine as narrow as it is; a narrower leaf shows it spread out. */
const SHINE_FULL_PIXELS = 6;
/** A leaf this many pixels broad in the picture begins to show its own surface (its halves, rib and edges); at two and a half times this, all of it. */
const LEAF_DETAIL_FROM_PX = 5;
/** And its veins from this many: there are `LEAF_VEINS` of them across it, and each needs a few pixels. */
const LEAF_VEINS_FROM_PX = 26;
const LEAF_VEINS = 7;
/** How much lighter the half of a leaf turned to the sun is, and darker the other (of the leaf's colour, at full side-on). */
const LEAF_HALVES = 0.2;
/** How dark the rib's groove is, and how wide (of the leaf's breadth). */
const LEAF_RIB = 0.22;
const LEAF_RIB_WIDE = 0.035;
/** How much darker a leaf is at its very edge. */
const LEAF_RIM = 0.14;
/** How dark the line between two veins is. */
const LEAF_VEIN = 0.07;
/** Grass under something that stands on it is this share of its height. */
const THING_TROD_TALL = 0.35;
/** Mown turf no taller than this (m) is one even sward; by twice this it is plants again. */
const SWARD_BELOW_M = 0.03;
/** The leaves' swing runs downwind in waves this long (m). */
const SWING_WAVE_M = 1.8;
/** How far (radians of its swing, either way) a leaf is out of step with those about it. */
const SWING_OWN_RAD = 0.9;
/** How fast the gusts travel downwind (m/s): this and this much more for each metre a second of wind. */
const GUST_PACE = 1.2;
const GUST_PACE_PER_MS = 0.55;
/**
 * Where the gusts' running offset wraps (m): a whole number of repeats of both noises they are read from
 * (61 m, and 19 m over 1.35), so the wrap shows no seam.
 */
const GUST_REPEAT_M = 61 * 380;
/** How long a dead leaf is beside a live one of the same plant. */
const DEAD_LEAF_TALL = 0.62;
/** The breadth of a patch where a grass is thick with seed heads or has hardly one (m), and of the slower swell over a stand (`Species.seedShare`). */
const SEED_PATCH_M = 3.7;
/** The breadth of a patch of a stand where more of its leaves are dead, or fewer (`Species.dry`). */
const DEAD_PATCH_M = 6.1;
const SEED_DRIFT_M = 23;
/** How much taller than the leaves a stem in seed stands, where only some are (`Species.seedShare`). */
const SEED_STALK_TALL = 1.2;
/** Where a flower's centre is broadest, as a share of the way from its top to its foot. */
const CENTRE_SHOULDER = 0.35;
/** A dead leaf: straw. */
const STRAW = new THREE.Color("#b9ac80");
/** A leaf folded along its rib has each half turned this far (radians) from flat, at a `fold` of 1: a shallow V. */
const FOLD_ANGLE = 0.5;
/** How many pictures the leaves can have between them, and the size each is kept at (across the leaf, up it). */
export const MAX_LEAF_TEXTURES = 16;
const LEAF_TEXTURE_W = 64;
const LEAF_TEXTURE_H = 256;

/** A ground picture's side, in pixels. */
/** The side, in texels, of a species' ground layer (`Grass.groundLayer`, `Grass.setGroundLayer`). */
export const GROUND_LAYER_SIZE = 1024;
const GROUND_SIZE = GROUND_LAYER_SIZE;
/** The most plants a ground picture is made of (`bakeGround`): each drawn nine times, a tile apart. */
const BAKE_PLANTS_MOST = 36000;
/** Ground pictures are made for this long (ms) in one task, then the page has its turn (`bakeGround`). */
const BAKE_STRETCH_MS = 16;
/** A new task, soon: not a timer, which a hidden page has only every second or so. */
const nextTask = () =>
  new Promise<void>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
/** The procedural horizon blade layer's reach (m), centre ahead of the eye (m), and 2-segment blade outline. */
const HORIZON_RANGE = 84;
const HORIZON_AHEAD = 44;
const HORIZON_RINGS: [number, number][] = [[0.72, 0], [0.46, 0.52]];
/** A ground picture's height (its alpha) runs from the ground to this many of its species' leaf heights. */
const PILE_TALL = 1.2;
/** The slope of a ground picture is taken over this many of its pixels. */
const RELIEF_STEP = 4;
const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});
const LINEAR_TO_SRGB = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));

/** What a specimen shows: one leaf, one plant of fine leaves, one tuft as the far field draws it, or a clump of plants. */
export type SpecimenKind = "blade" | "plant" | "tuft" | "clump";

/**
 * A little grass on its own, drawn by the field's own leaf shader: for
 * looking at a species closely, and for pictures of one. It reads the
 * species as they are now each time it is updated.
 */
export interface Specimen {
  object: THREE.Group;
  /** What to show, of which species (its row); `seed` picks another plant of the same kind. */
  set(kind: SpecimenKind, row: number, seed?: number): void;
  /** Once a frame. */
  update(timeS: number): void;
  /** How big it is (m), for framing it: its radius on the ground and its height. */
  readonly radius: number;
  readonly height: number;
  dispose(): void;
}

/** Living Fields enables the standard features. Canopy, Stillwater, Ground Truth, Course Scale and Macro Realism require explicit opt-in. */
export interface LivingFieldsOptions {
  /** Give near plants either folded or flat blades according to their projected width. */
  adaptiveBlades?: boolean;
  /** Coordinate colour, lean and dry leaves across a stand. */
  growth?: boolean;
  /** Draw the species' seed head silhouette where it is large enough to resolve. */
  seedHeads?: boolean;
  /** Keep fine leaves visible from above and fade blade coverage at distance boundaries. */
  smoothTransitions?: boolean;
  /** Give short, cut blades a groomed crown, roller tracks, close shadows and a matching filtered ground. */
  cutTurf?: boolean;
  /** Opt in to the measured response and subpixel filtering of short cut turf. */
  canopy?: boolean;
  /** Enable screen-space budgeting and directional contact marks with smooth transitions. */
  stillwater?: boolean;
  /** Bake blade relief separately and use it to replace unresolved plants. */
  groundTruth?: boolean;
  /** Cache distant turf in scrolling world-space rings. Requires smooth transitions and cut turf. */
  courseScale?: boolean;
  /** Directional mowing lines, filtered coverage and cut texture. Requires Course Scale. */
  mowingEdges?: boolean;
  /** Detail on resolved, folded, cut grass. Requires cutTurf. */
  macroRealism?: boolean;
  /** Fine turf overlap, thatch and lighting through the folded-to-flat transition. Requires macroRealism. */
  turfDetail?: boolean;
  /** Interlocking taller cuts and wet blades. Call loadRoughMaterial for the optional ground maps. */
  livingRough?: boolean;
  /** Vary the phase of repeating ground layers across the course. Requires courseScale. */
  stochasticGround?: boolean;
  /** Persistent world-space tile-cached far-meadow streaks (12–228 m) with live wind & gust-light. */
  farStreaks?: boolean | FarStreaksOptions;
}

export interface GrassOptions {
  height: HeightSource;
  /** How the field was mown, for the species the mower lays over (`Species.lay`). Without it nothing is laid. */
  mow?: MowSource;
  map: MapSource;
  species: readonly Species[];
  layers?: GrassLayers;
  /** Opt into Living Fields. Omit for the original geometry, colour and seed strips. */
  livingFields?: boolean | LivingFieldsOptions;
  /**
   * The light at a place, from what the host has standing over the grass and the grass knows nothing
   * of: clouds, trees, buildings, rain. Each is a function of a place (x, z) the shaders call, in the
   * compute pass and in fragment shaders both, so a texture in one is looked up at a set level.
   */
  world?: WorldLight;
  /** Flowers of the host's own, by the names its species' `blooms` give them: added to `FLOWERS`, or in place of one of the same name. */
  flowers?: Readonly<Record<string, Flower>>;
  /**
   * The host's own noise in place of the grass's: a tiling picture of four unlike noises, one to a
   * channel, that repeats and has mipmaps. A host whose ground asks the grass for its shading
   * (`groundShade`) and has such a picture already gives it here, so the ground's shader looks up one
   * picture and not two: a shader stage has sixteen on any machine.
   */
  noise?: THREE.Texture;
  /** Which distance grass techniques are active (all on by default; `false` disables all). */
  distance?: boolean | Partial<GrassDistance>;
  /** Skip entire offscreen placement tiles before compute. Set false to compare the original full grids. */
  viewTiles?: boolean;
  /** Cells per side of the rolling footprint and trail grid, at 4 cm per cell.
   * 768 keeps a 30.72 m square, 512 keeps 20.48 m, 384 keeps 15.36 m. */
  trackSide?: 384 | 512 | 768;
  /** Fine-tunable borders, falloff curves, sub-pixel thresholds, and handoff matching. */
  transitions?: Partial<GrassTransitions>;
  /**
   * Keep a copy of every species' ground layer on the processor, 4 MB a species, for `groundLayer` to give at
   * once, as every grass did before 0.2.4. Without it (the default) the grass lets go of its copy once the
   * graphics card has the layer: `groundLayer` gives `null` for it then, and `readGroundLayer` reads it back
   * from the card.
   */
  keepGroundLayers?: boolean;
}

/** What the grass already knows of a place when it asks the host for its light there: the ground's height and normal, and the species growing there (its row, or `NO_GRASS`). */
export interface PlaceKnown {
  height: THREE.Node<"float">;
  normal: Vec3;
  species: THREE.Node<"float">;
  /** Pixel width in metres at this root, weighted by the Canopy setting
   * and the stand's cut weight. Zero when filtering is switched off. */
  canopyPixel?: THREE.Node<"float">;
}

/** See `GrassOptions.world`. Any of them may be left out. */
export interface WorldLight {
  /** Loss of cut turf at this place. 0 is intact, 1 exposes the soil.
   * Sampled by Living Fields for the blades and their ground, in world metres. */
  wear?(xz: Vec2): THREE.Node<"float">;
  /** Linear colour of the surface exposed by wear, before shade and light.
   * Inside a branch, so use the supplied world gradients for texture reads. */
  wearColor?(xz: Vec2, wear: THREE.Node<"float">, soil: Vec3, dx: Vec2, dy: Vec2): Vec3;
  /** Lighting multiplier for a ground picture, after parallax. The UV,
   * gradients and U axis in world XZ follow each rotated copy of the tile.
   * Return the supplied slope light unchanged to keep the height-only result. */
  groundLight?(row: Int, uv: Vec2, dx: Vec2, dy: Vec2, axis: Vec2, toEye: Vec3, slope: THREE.Node<"float">): THREE.Node<"float">;
  /** Living Fields patch maturity, 0 lush to 1 dry. Sampled for plants and ground, in world metres. */
  maturity?(xz: Vec2): THREE.Node<"float">;
  /** How much of the sun reaches the place, 0..1: a cloud's shadow, a tree's. The sky still lights it. */
  sun?(xz: Vec2): THREE.Node<"float">;
  /** How much of the sky the place sees, 0..1: under a tree's crown, in a hollow, against a wall. */
  sky?(xz: Vec2): THREE.Node<"float">;
  /**
   * How much of the day's light a place goes without, 0 (open) to 1 (under a closed crown): for what
   * grows there, not for how it is lit now, so it does not move with the sun or sway with the leaves.
   * The flowers of open grassland take little of it (`Flower.colony`). Not given: open everywhere.
   */
  shelter?(xz: Vec2): THREE.Node<"float">;
  /** Optional physical wind shelter multiplier (`0..1`, default `1`) from overhead canopy and leeward terrain slopes. */
  windShelter?(xz: Vec2): THREE.Node<"float">;
  /**
   * What the grass's colour is multiplied by there: wet grass is darker, grass under leaves is lit green.
   * `at`, when given, is what the grass already knows of the place (`PlaceKnown`), for a host that would
   * otherwise look it up again.
   */
  tint?(xz: Vec2, at?: PlaceKnown): Vec3;
  /**
   * What the colour of something in the grass that is not grass (a flower) is multiplied by there: the
   * light's part of `tint` (the shade, the wet), without what a host puts in `tint` to make the grass the
   * colour of its ground. Not given, flowers take `tint`.
   */
  light?(xz: Vec2, at?: PlaceKnown): Vec3;
  /**
   * The air between a leaf and the eye: given the leaf's colour and where it is, the colour that reaches
   * the eye. A host with haze of its own (the scene's fog is applied without this). Called for each
   * corner of a leaf, in a vertex shader.
   */
  air?(colour: Vec3, at: Vec3): Vec3;
}

export interface Grass {
  /** Add this to the scene. */
  object: THREE.Group;
  /**
   * The light and the air, for the host to set. `sun` points at the sun.
   * A leaf is lit as the ground under it would be: `sunTint` where the
   * ground faces the sun, `shadeTint` where it turns away. `wind` is its
   * heading (x, y: unit, in the ground plane's x and z) and its speed in
   * metres a second (z).
   */
  environment: { sun: THREE.Vector3; sunTint: THREE.Vector3; shadeTint: THREE.Vector3; wind: THREE.Vector3 };
  /**
   * How it is drawn, apart from what it is. `broad`, 0..1: fewer and
   * broader leaves. `flat`, 0..1: less of what tells one leaf from the
   * next (tone, the shaded root, sheen, the fold).
   */
  style: { broad: number; flat: number };
  /**
   * The field as a whole. `clumpSize`: metres between clump centres.
   * `macro`: how much the colour drifts over tens of metres. `edgeWobble`:
   * how far (m) a border strays from the map's cells. `leafShadows`: whether the leaves about the eye shadow each other and the ground (they are
   * drawn once more each frame, from the sun: it costs about as much again as drawing them).
   * `amount`: how much of the grass is drawn, 0.05 to 1 (the plants left are broader for the ones
   * left out, so the field keeps its cover: a host's own setting for a slower machine).
   * `brightest`: no leaf is drawn brighter than this (a host that blooms what is bright sets it
   * under its threshold, or a back-lit leaf is a lamp).
   * `blooms`: whether the species' flowers are drawn (`Species.blooms`).
   * `strains`: how unlike its strains a mown stand shows itself (`Species.mosaic`), 0..1: most in early
   * spring and late autumn, when the strains wake and sleep at their own times, hardly at all in summer.
   * `drought`: how dry the ground has been, 0..1: the mown grass browns in spots (`Species.scorch`).
   * `growth` scales Living Fields growth patterns from 0 to 1, with 1 the default.
   * `through`: what a leaf's colour is multiplied by in the light that comes through it (1.25, 1.4, 0.05: without its
   * blue, so a back-lit meadow is a pure yellow green; more blue and it is a duller one).
   * `flowersLie`: how a flower too far off for petals is drawn, 0 (a round dot that faces the eye) to 1 (in the plane
   * its own head lies in, thin from the side, with its middle in it).
   * `straw`: the colour of its dead leaves (`Species.dry`), `#b9ac80` by default: bleached. Those of a green meadow are
   * browner, and in a blue shade the bleached ones are frost.
   * `canopy` toggles directional lighting and filtering when compiled with `livingFields.canopy`.
   * `stillwater` toggles adaptive density and imprints. Render history belongs to createStillwater().
   * `macroRealism` enables close detail on folded cut blades when compiled with `livingFields.macroRealism`.
   * `turfDetail` adds overlapping shoots and thatch to resolved short cuts.
   * The other four switches default to true. `bladeProfile` varies the fold, bevel and veins, `transmission`
   * adjusts backlighting, `microShadows` refines leaf shadows and `motionFilter` softens detail in motion.
   * `mowingEdges` controls the optional Course Scale treatment for adjacent cuts.
   * Toggle edgeShadows, edgeHighlights, edgeOverhang, cutTexture and edgeFilter separately.
   * `wet`: how wet the leaves are, 0 (dry) to 1 (dew, or rain): what a trail through them leaves
   * (`setTrail`). With cut turf it also controls the sheen on the mown surface.
   * `site`: how far the grass's colour follows the lie of the ground, lusher in the hollows
   * and paler on the crowns (it needs the map's `bounds`; patches follow it by each species' `patchSite`).
   * `mown`: whether the field is mown in stripes at all (`GrassOptions.mow` says how): off, no
   * leaf is laid over and there are no stripes. `depth`: how far a stand's
   * roots are as dark as the light's fall through its leaves makes them (by its height, its
   * density and the sun's height), over the species' own `rootShade` alone (0).
   * `fold`: how far a near leaf is folded
   * along its rib, in its geometry (1: a shallow V; 0: flat). `relief`: how deep the ground's
   * picture is: how far what stands high in it moves over what lies low as the eye moves, and
   * how its slopes are lit by the sun (1: as deep as the pile was laid; 0: a flat picture). `leafPixels`: how wide in the
   * picture a leaf must be to be drawn (1: most of a pixel; 0: always).
   * `shadow`: how dark
   * the shade of taller grass is, 0..1. `occlusion`: how much grass beside
   * taller grass loses of the sky's light, 0..1. `stripes`: how much
   * lighter laid grass is seen along its lay, and darker against it, 0..1.
   * `groundShade`: the
   * ground's colour under a stand, as a share of the colour of the stand's
   * roots. `bare`: the
   * ground's colour where nothing grows. `wild`: how strongly the wild meso-scale turf (tussock clumps, thatch
   * drifts and hummock relief from about 8 m out, on species that are not mown) is laid over the ground, 0..1:
   * 1 as drawn, 0 none, for a host whose ground already carries its own drift of colour.
   */
  look: { clumpSize: number; macro: number; edgeWobble: number; groundShade: number; stripes: number; shadow: number; occlusion: number; fold: number; relief: number; leafPixels: number; depth: number; mown: boolean; site: number; leafShadows: boolean; brightest: number; wet: number; blooms: boolean; amount: number; strains: number; drought: number; wild: number; growth: number; gustLight: number; through: [number, number, number]; flowersLie: number; straw: string; canopy: boolean; stillwater: boolean; groundTruth: boolean; courseScale: boolean; mowingEdges: boolean; edgeShadows: boolean; edgeHighlights: boolean; edgeOverhang: boolean; cutTexture: boolean; edgeFilter: boolean; macroRealism: boolean; bladeProfile: boolean; transmission: boolean; microShadows: boolean; motionFilter: boolean; turfDetail: boolean; livingRough: boolean; stochasticGround: boolean; bare: THREE.Color };
  /** Read the species again after changing them (or give another list). */
  setSpecies(list: readonly Species[]): void;
  /**
   * Say that the map (`GrassOptions.map`) has changed what grows where: the grass's picture of how tall it
   * stands, which its shadows and the lie of the ground are found from, is drawn again on the next frame. (It is
   * drawn again now and then in any case, for a host that does not say.)
   */
  mapChanged(): void;
  /**
   * Say that the grass now stands on other ground (the next hole), so that it need not be made again: its
   * materials and compute passes are kept, and with them every shader the renderer has compiled for it. A grass
   * made anew builds all of those again, which on a phone is seconds.
   *
   * First point the sources it was made with at the new ground, keeping their shape: `fieldMap`'s `set`,
   * `speciesMap`'s `moveTo`, `heightGrid`'s `set`, or, for a host's own source, new values in its uniforms,
   * buffers and the `value` of its texture nodes. (A number written into a shader as it is, a JavaScript number
   * where a uniform would do, is part of the shader: changed, it is another shader, compiled again.) Then call
   * this, with the new list of species if it changed (as `setSpecies`).
   *
   * The grass is then as one made on that ground: what went through it and what lies in it are forgotten
   * (`setTrail`, `setThings`, `setStir`, `setForces` as none), the wind's running totals start again, and its
   * picture of how tall it stands is drawn again, over the map's `bounds` as they are now. Its settings
   * (`look`, `style`, `environment`, `show`, `distance`, `transitions`), its leaf pictures and its ground layers
   * stay as they are: a row's ground layer is of the species in it, and needs baking again only if that species changed.
   *
   * What stays the grass's own and cannot move: the map's having `bounds` or not, its `edgeReach`, whether it
   * is a `mixedMap` and of which mixes, the `mow` and `world` it was given, `layers` and `noise`.
   */
  moved(next?: { species?: readonly Species[] }): void;
  /**
   * What lies in the grass (a ball, a stone): at most `MAX_THINGS` spheres. No leaf goes through one:
   * the grass under it is pressed down and out, a leaf that would cross it leans against it, touching it,
   * and the leaves about it are held still. Give them again whenever one moves; none, to clear them.
   */
  setThings(list: readonly GrassThing[]): void;
  /**
   * Where something has gone through the grass, in the order it went: at most `MAX_TRAIL` points, each a
   * place, how broad the thing was there (m) and when it was there (s, on `update`'s clock). The grass is
   * laid over along the track between each point and the next as the thing passes, and is back up in
   * about a second: dry grass keeps no track. Wet grass (`look.wet`) is slower up, and its leaves along
   * the track are a little darker for some minutes, the wet wiped off them. (A faint line, and on the
   * leaves only: a dew track as it is seen on a green, dark through pale, wants the dew drawn and the
   * ground under the leaves to carry the line, and neither is done.) The grass remembers the track after
   * its points are gone, within 15 m or so of the eye. None, to clear it (what it left stays, and fades).
   */
  setTrail(points: readonly { x: number; z: number; radius: number; at: number }[]): void;
  /** Replace the latest short pressure and wear strokes. Empty clears them.
   * Requires livingFields.stillwater. See TurfImprint for units and timing. */
  setImprints(strokes: readonly TurfImprint[]): void;
  /** A stir of the air at a place: the grass within a stride of it is pushed out from it and along (`dx`, `dz`: which way, and how hard, 1 being a club's swing). None, for still. */
  setStir(stir: { x: number; z: number; dx: number; dz: number } | null): void;
  /** Inject up to `MAX_WIND_FORCES` shared radial/vortex/directional wind forces across the turf. */
  setForces(forces: readonly WindForce[]): void;
  /**
   * The pictures the species' leaves can have, by the names the species use
   * (`Species.leafTexture`): at most `MAX_LEAF_TEXTURES`. Each is kept at 64
   * by 256, the leaf's root at its bottom edge.
   */
  setLeafTextures(pictures: Record<string, CanvasImageSource>): void;
  /** A specimen standing at a place. Add its `object` to the scene. */
  /**
   * How many plants the last frame drew, of `stats.plants` computed: read back from the graphics card, so not
   * every frame. It sets `stats.flowersDrawn` too.
   */
  countDrawn(renderer: THREE.WebGPURenderer): Promise<number>;
  createSpecimen(at: { x: number; y: number; z: number }): Specimen;
  /**
   * The ground under a species (its row): a picture of what lies on it,
   * seen from straight above, tiled over the species' ground (`Species.groundTile`).
   * Only its light and dark are used, against its own mean; the colour
   * stays the species'. `null` takes it away.
   */
  setGroundPicture(row: number, picture: CanvasImageSource | null): void;
  /**
   * Make a species' ground picture from the species itself: its leaves,
   * with its colours and its leaf picture, laid over as a mown or trodden
   * sward's are and drawn from straight above. Do it again when the
   * species changes.
   *
   * The pictures asked for together (in the same task, as a host asks for all its species' at once) are made
   * together, and on the graphics card: one shader for every species, drawn straight into the ground's
   * texture. The promise is kept when the picture is drawn with. (On a renderer without WebGPU each is made
   * as before 0.2.0: drawn, read back and put in by the processor, one after another.)
   */
  bakeGround(renderer: THREE.WebGPURenderer, row: number): Promise<void>;
  /** Prewarm Ground Truth for the current species without changing any ground materials. */
  bakeCanopy(renderer: THREE.WebGPURenderer): Promise<void>;
  /** Load the optional taller-cut texture once, keeping procedural ground until ready. */
  loadRoughMaterial(): Promise<void>;
  /**
   * A species' ground layer as it is now (its row): `GROUND_LAYER_SIZE` square, row by row, sRGB in red,
   * green and blue and in alpha how high the pile stands there: what `bakeGround` makes and `setGroundLayer`
   * takes. A copy, read from what the grass keeps on the processor, not from the graphics card. `null` while
   * the row has none. For carrying a baked layer to another grass, so that it need not be baked again
   * (`setGroundLayer`).
   *
   * The processor keeps the layers only with `keepGroundLayers`: then a picture `bakeGround` made on the
   * graphics card is read back from there after it is made, in the background, a few milliseconds after its
   * promise is kept, and until then this is `null` for its row (`readGroundLayer` waits for it). Without it
   * (since 0.2.4) the grass lets go of a layer's pixels once the card has them, and this is `null` but for a
   * layer just put in (`setGroundLayer`) that is not on the card yet: `readGroundLayer` reads one back.
   */
  groundLayer(row: number): Uint8Array | null;
  /**
   * `groundLayer`, once the row's picture can be had: a picture just made on the graphics card is read back
   * for it now if it has not been yet. `null` if the row has none. Without `keepGroundLayers`, a copy read from
   * the card (after the grass has been drawn or has made a picture there) that the grass does not keep.
   */
  readGroundLayer(row: number): Promise<Uint8Array | null>;
  /**
   * Put a ground layer in a species' row at once, as `groundLayer` gave it (from this grass or another made
   * before it): drawn from the next frame on, with nothing read back from the graphics card in between.
   * `null` takes the row's layer away, as `setGroundPicture(row, null)` does.
   *
   * A baked layer is the bake's at the time it was made, and is the very layer a new bake would make only
   * while what the bake reads is the same: the species in that row (its traits) and the row itself (it seeds
   * where the leaves lie), the leaf picture it wears (`setLeafTextures`), the light it was baked in
   * (`environment.sunTint`, `shadeTint` and `sun`), `look.brightest`, `look.depth` and `style`. Nothing
   * else in `look` changes it (`strains`, `drought`, `mown`, `wet` and the rest are drawn over it, not baked
   * in), nor the wind, nor the time. Baked again with all of those the same, it comes out byte for byte the same.
   */
  setGroundLayer(row: number, pixels: Uint8Array | Uint8ClampedArray | null): void;
  /**
   * (With `lookAt.focus`, the leaves are thickest about that place and not about the eye: a picture
   * of something on the ground some way off, a ball at a golfer's feet seen from behind, has its grass
   * where the thing is. They thin out from there as they otherwise do from the eye.)
   * Once a frame, before rendering. The fine leaves are centred a few
   * metres ahead of the eye, by each square's reach. `lookAt.y` is the
   * ground's height where the picture looks, if the host knows it: the
   * finest squares are drawn only while the eye is close enough over it.
   * `lookAt.x` and `z` are used only with `focus` (above), when they are
   * where the leaves are centred. `pictureHeight`: the height in pixels of
   * the picture the grass is about to be drawn into, when that is not the
   * canvas (a small inset): how wide a leaf is in pixels goes by it.
   */
  update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, timeS: number, lookAt?: { x: number; y?: number; z: number; focus?: boolean }, pictureHeight?: number): void;
  /**
   * (Since 0.2.7.) Has the renderer make the grass's compute pipelines now (the trample track's, the draws'
   * emptying, the flowers' places, the fine leaves' and the tufts'), with nothing run: the first `update`
   * otherwise asks for them all at once, and the graphics card compiles them while the frame waits. For a
   * host's loading screen, alongside its own `compileAsync`. The promise is kept when all are made. Called
   * again, or for a renderer that has them, it makes nothing more; never called, `update` makes them as before.
   * After `dispose` it does nothing, and a `prepare` still under way when the grass is disposed lets go of
   * what it made as it ends.
   */
  prepare(renderer: THREE.WebGPURenderer): Promise<void>;
  /** Which of it is drawn: the far tufts, the fine leaves, and optional far-meadow streaks. */
  show: { tufts: boolean; leaves: boolean; farStreaks?: boolean };
  /** Distance rendering switches, toggleable at any time. */
  distance: GrassDistance;
  /** Transition borders, curves, and fine-to-tuft matching parameters, tunable at runtime. */
  transitions: GrassTransitions;
  /**
   * For the host's ground material: the colour the grass standing at a
   * place takes (before light), so ground and grass are one colour and
   * where the leaves thin out there is nothing to see.
   */
  groundColor(xz: Vec2): Vec3;
  /**
   * For a host whose ground has its own colour: what the grass standing at a place does to it, as
   * what to multiply that colour by. The host's colour is taken to be the stand's as a whole (so the
   * species' leaf colour is that colour over `standTone`): far off this is 1. Dark where the eye sees down between the leaves and the stand's
   * own mean where it stands in for leaves too far off to draw, the stand's picture and its relief,
   * its patches, the mower's stripes, the gusts, the grass's own shade. None of the world's light
   * (`GrassOptions.world`), which is the host's to put on its ground itself. In a fragment shader.
   */
  groundShade(xz: Vec2): Vec3;
  /** The light a leaf takes on ground with this normal, for the same reason. */
  light(normal: Vec3): Vec3;
  /**
   * The plants there are in all, the most leaves they can stand up as, and `computed`: how many plants
   * in the active squares. `dispatched` counts fine and tuft shader invocations, including padding.
   * `trackCells` counts footprint and trail cells updated this frame, zero for an idle grid.
   * `flowers`: the places there are for a flower, near and far; `flowersDrawn`: how many flowers stood on them
   * and were drawn, as `countDrawn` last found (none while flowers are not drawn).
   * `bladeTriangles` counts submitted triangles for leaves and tufts in the camera pass at that readback.
   */
  stats: { plants: number; leaves: number; computed: number; dispatched: number; trackCells: number; flowers: number; flowersDrawn: number; bladeTriangles: number; courseTexels: number; courseDraws: number };
  dispose(): void;
}

const hash21 = Fn(
  ([pIn]: [Vec2]) => {
    const p = fract(pIn.mul(vec2(123.34, 456.21))).toVar();
    p.addAssign(dot(p, p.add(45.32)));
    return fract(p.x.mul(p.y));
  },
  { name: "grassHash21", type: "float", inputs: [{ name: "p", type: "vec2" }] },
);

/**
 * (Internal, for the tests and the tools: a grass's compute passes, by name, as `grass[GRASS_PASSES]()` gives
 * them. Not in the package's index.)
 */
export const GRASS_PASSES = Symbol("grass compute passes");
/** (Internal, for the tools: a grass's own materials for its ground's pictures, by name: the canopy's, and the bake's leaves and its putting together.) */
export const GRASS_PICTURES = Symbol("grass picture materials");

export function createGrass(options: GrassOptions): Grass {
  const { height, map, mow } = options;
  /** How broad the fringe of a tussocked stand is (m): see `TUSSOCK_FRINGE_M`. */
  const fringeM = Math.min(TUSSOCK_FRINGE_M, (map.edgeReach ?? Infinity) * 0.5);
  const layers = options.layers ?? DEFAULT_LAYERS;
  const living = options.livingFields === true ? {} : options.livingFields || null;
  const adaptive = living !== null && living.adaptiveBlades !== false && layers.near.length > 0;
  const growth = living !== null && living.growth !== false;
  const seedHeads = living !== null && living.seedHeads !== false;
  const softLod = living !== null && living.smoothTransitions !== false;
  const cutTurf = living !== null && living.cutTurf !== false;
  const livingRough = cutTurf && living?.livingRough ? roughSurface() : null;
  const farStreaksOpt = living?.farStreaks ? (living.farStreaks === true ? {} : living.farStreaks) : null;
  const uStreaksOn = uniform(farStreaksOpt ? 1 : 0);
  const canopy = cutTurf && living?.canopy ? canopyLighting() : null;
  const filtering = softLod ? canopy : null;
  const clips = softLod && cutTurf && living?.courseScale ? courseClipmaps() : null;
  const stochastic = clips && living?.stochasticGround ? uniform(1).setName("grassStochasticGround") : null;
  const edges = clips && living?.mowingEdges ? uniform(new THREE.Vector4()).setName("grassMowingEdges") : null;
  const cutTexture = edges ? uniform(0).setName("grassCutTexture") : null;
  const table = makeSpeciesTable();
  const tableNode = uniformArray(table, "vec4");
  const row = (k: Int, slot: number) => tableNode.element(k.mul(SPECIES_SLOTS).add(slot)) as unknown as Vec4;
  const pileAtlas = softLod && (living?.groundTruth || clips) ? virtualCanopy(!!living?.groundTruth, !!clips, options.species.length, {
    read: (k) => row(k, 21).xy as unknown as Vec2,
    write: (k, x, y) => { if (k >= 0 && k < MAX_SPECIES) table[k * SPECIES_SLOTS + 21].set(x, y, 0, 0); },
    get: (k) => table[k * SPECIES_SLOTS + 21],
  }) : null;
  const truth = living?.groundTruth ? pileAtlas : null;
  const macro = cutTurf && living?.macroRealism ? uniform(new THREE.Vector4()).setName("grassMacro") : null;
  const turfDetail = macro && living?.turfDetail ? uniform(new THREE.Vector3()).setName("grassTurfDetail") : null;
  const motion = clips || macro ? { travel: uniform(new THREE.Vector3()), turn: uniform(new THREE.Vector3()), amount: 0, strength: uniform(0) } : null;
  const stillwater = softLod && living?.stillwater ? uniform(1).setName("grassStillwater") : null;
  const THING_AT_OFFSET = 0;
  const THING_HOW_OFFSET = MAX_THINGS;
  const FORCE_ROWS_OFFSET = MAX_THINGS * 2;
  const IMPRINT_ROWS_OFFSET = FORCE_ROWS_OFFSET + MAX_WIND_FORCES * 2;
  const FRAME_TABLE_SLOTS = IMPRINT_ROWS_OFFSET + (stillwater && cutTurf ? MAX_IMPRINTS * 3 : 0);
  const frameData = Array.from({ length: FRAME_TABLE_SLOTS }, (_, i) =>
    i < THING_HOW_OFFSET ? new THREE.Vector4(0, -9999, 0, 0)
      : i < FORCE_ROWS_OFFSET ? new THREE.Vector4(0, 0, 0, 0)
        : new THREE.Vector4());
  const frameNode = uniformArray(frameData, "vec4");
  const imprints = stillwater && cutTurf ? createImprints({
    values: frameData,
    offset: IMPRINT_ROWS_OFFSET,
    row: (i: Int) => frameNode.element(i.add(IMPRINT_ROWS_OFFSET)) as unknown as Vec4,
  }) : null;
  const uGrowth = uniform(1);

  const group = new THREE.Group();
  /** Buffers whose arrays are let go of once the graphics card has them (release.ts): looked to in `update`. */
  const toCard = cardOnly();

  // The leaves about the eye are drawn again from the sun every other frame
  // at steady scale, and on each appreciable change of the shadow projection.
  // Keep two depth pictures so the sun pass never samples its own target.
  const SHADOW_SIZE = 2048;
  /** Half-widths in metres. A texel spans 2.34 mm in the field, 0.625 mm at ball height. */
  const SHADOW_HALF_M = 2.4;
  const TURF_HALF_M = 0.64;
  /** A leaf is not in its own shadow: what is this much (m) nearer the sun than it does not count. */
  const SHADOW_BIAS_M = 0.006;
  const TURF_BIAS_M = 0.0007;
  /** How many of the picture's pixels apart, along the sun's ray over level ground, two leaves must be for one to shadow the other. */
  const SHADOW_PIXELS_APART = 1.5;
  /** A stand's leaves shadow each other by the picture in full once the stand is this many of its pixels tall, measured along the ground under the sun; at one, not at all. */
  const SHADOW_PIXELS_TALL = 3;
  /** A stand's own leaves reach this many times its height above a point in it, at most (a tall leaf, ground rising a little towards the sun): what shadows it from further up the sun's ray than that is something taller. A golf course's surfaces step up by two or three times each, so this is well under two. */
  const SHADOW_OWN_REACH = 1.6;
  const SHADOW_DEEP_M = 60;
  /** Only the squares of leaves that reach no further than this (m) are drawn into it: the two nearest. */
  const SHADOW_NEAR_RANGE_M = 2;
  /** The widest square of leaves that is drawn into the shadow picture reaches this far (m, its `range`). */
  // (At least a hand: a host's layers with no near square that short would make it -Infinity, and the shader no number.)
  const SHADOW_CAST_RANGE_M = Math.max(0.05, ...layers.near.map((l) => l.range).filter((r) => r < SHADOW_NEAR_RANGE_M));
  /** A point goes from lit to shadowed over this much depth (m) behind what shadows it. */
  const SHADOW_SOFT_M = 0.012;
  const TURF_SOFT_M = 0.002;
  // World metres per texel, depth bias in metres, softness in projection depth.
  // The three change together with the projection of the sampled picture.
  const uShadowScale = cutTurf ? uniform(new THREE.Vector3(2 * SHADOW_HALF_M / SHADOW_SIZE, SHADOW_BIAS_M, SHADOW_SOFT_M / SHADOW_DEEP_M)) : null;
  let turfWeight = 0;
  // (Depth alone, `count: 0`: the lookup reads how far the nearest leaf is, and a colour picture beside it,
  // which three makes unless told not to, was 16 MB to each target that nothing read.)
  const shadowTargets = [0, 1].map(() => {
    const t = new THREE.RenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthBuffer: true, count: 0 });
    t.depthTexture = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE);
    return t;
  });
  const shadowMats = [new THREE.Matrix4(), new THREE.Matrix4()];
  /**
   * What the lookup samples while no shadows are drawn (`look.leafShadows` off, or no sun): one pixel. A
   * target's picture is made on the card when it is first drawn into or first sampled, so with the lookup left
   * on a target, a grass that never drew a shadow still held one of them whole.
   * (A target's depth picture as the others are, not a depth texture by itself: that one three takes for the
   * drawn picture's own depth, with as many samples to a pixel as the picture has, and a shader built while
   * it was read would not take a target's picture after.)
   */
  const noShadowTarget = new THREE.RenderTarget(1, 1, { depthBuffer: true, count: 0 });
  noShadowTarget.depthTexture = new THREE.DepthTexture(1, 1);
  const noShadow = noShadowTarget.depthTexture;
  /**
   * The one node of the sun's picture that every lookup samples (three's `referenceNode`): the picture read is
   * swapped each frame by setting its value. (Not a list of every lookup: a lookup made in a host's material,
   * the ground's, is let go of with that material.)
   */
  const shadowBase = texture(noShadow);
  /** Whether the targets have been drawn into since they were last let go of. */
  let shadowsMade = false;
  const uSunMat = uniform(new THREE.Matrix4());
  /** 1 when the renderer keeps depth reversed (`reversedDepthBuffer`): the sun's picture is then near 1, far 0. */
  const uReversedDepth = uniform(0);
  const uShadowOn = uniform(0);
  /** Where the leaves are thickest, and thin out from: the eye (x, y, z, and its height over the ground in w), or the place the host says the picture is of (w 0). */
  const uThickAt = uniform(new THREE.Vector4());
  /** How far a place is from where the leaves are thickest. */
  const fromThick = (xz: Vec2): THREE.Node<"float"> => length(vec3(xz.x.sub(uThickAt.x), uThickAt.w, xz.y.sub(uThickAt.z)));
  // What lies in the grass: each a sphere (its centre and radius), and how the grass is about it (x: cleared to this far, y: kept in sight).
  // (One uniform array of each, read in the shaders by a loop over the slots: a loop is written out once, where
  // a JavaScript loop over `MAX_THINGS` wrote the same code out once for each slot, and over and over again where
  // such loops nested, which made the near layers' vertex shaders megabytes long and slow to compile on a phone.)
  const thingAtV = frameData.slice(THING_AT_OFFSET, THING_HOW_OFFSET);
  const thingHowV = frameData.slice(THING_HOW_OFFSET, FORCE_ROWS_OFFSET);
  const thingAt = (i: Int): Vec4 => frameNode.element(i) as unknown as Vec4;
  const thingHow = (i: Int): Vec4 => frameNode.element(i.add(THING_HOW_OFFSET)) as unknown as Vec4;
  /** `body` for each slot of the things, as a loop in the shader. `name` is the loop's counter, apart from any loop it is in. */
  const eachThing = (body: (i: Int) => void, name = "thing") => namedLoop(int(MAX_THINGS), name, body);
  const uThingsBound = uniform(new THREE.Vector4(0, -9999, 0, 0));
  const uThingsKeepSeen = uniform(0);
  const uThingCount = uniform(0);
  // Where something has gone through the grass (x, z, how broad, when), in the order it went; and a stir of the air at a place (x, z, and which way and how hard).
  const trail = uniformArray(Array.from({ length: MAX_TRAIL }, () => new THREE.Vector4()), "vec4");
  const uTrailCount = uniform(0);
  /** How wet the leaves are, 0 dry to 1 (`look.wet`). */
  const uWet = uniform(0);
  /** `look.strains`, `look.drought`. */
  const uStrains = uniform(0.5);
  const uDrought = uniform(0);
  /** `look.through` and `look.flowersLie`. */
  const uThrough = uniform(new THREE.Vector3(1.25, 1.4, 0.05));
  const uFlowersLie = uniform(0);
  /** `look.straw`. */
  const uStraw = uniform(new THREE.Vector3(STRAW.r, STRAW.g, STRAW.b)), strawOf = new THREE.Color();
  // (None to start with: a Vector4 is made with w 1, which was a stir at the origin until the host said otherwise.)
  const uStir = uniform(new THREE.Vector4(0, 0, 0, 0));
  // The grass's memory of what has been through it (after bevy-grass's trample buffer): a grid of cells
  // `TRACK_CELL_M` across, `TRACK_SIDE` a side, over the ground about the eye, wrapping round, so a cell
  // stands for whichever place of the world under it is nearest the eye and is cleared when that changes.
  // Each cell keeps how far the grass there is pushed over (x, z), how crushed it is (0..1), and how much
  // of its wet was wiped off (0..1). Each frame a pass fades every cell, at the grass's own pace, and
  // stamps in what is going through it now: the trail (`setTrail`) and anything that stands on the grass
  // (`setThings`, `flat`). A plant reads its four cells, however many things went through.
  const TRACK_SIDE = options.trackSide === 384 || options.trackSide === 512 ? options.trackSide : 768;
  const trackCount = TRACK_SIDE * TRACK_SIDE;
  // A clear grid stays empty until a pair of trail points or a footprint
  // writes to it. Once stamped it keeps fading, even after the source leaves.
  let trackStamped = false;
  // (Two entries to a cell, its numbers and then which place it is of (x), in one buffer: a shader stage is
  // sure of only eight storage buffers, and the plants' pass has six of its own. Only the card writes it: the
  // processor's copy, up to 18 MB, is let go of once the buffer is made, and the grid is cleared on the card, by
  // `uTrackFresh`.)
  const trackAttr = toCard.make(trackCount * 2, 4);
  const trackStore = storage(trackAttr, "vec4", trackCount * 2);
  const cellOf = (slot: Int) => trackStore.element(slot.mul(2)) as unknown as Vec4;
  const keyOf = (slot: Int) => (trackStore.element(slot.mul(2).add(1)) as unknown as Vec4).x;
  /** The window's first cell (in cells, whole): `TRACK_SIDE` cells either way from there are kept. */
  const uTrackOrigin = uniform(new THREE.Vector2());
  /** 1 for the track's pass to clear every cell (as a grass just made, or moved: `moved`), and 0 once it has run. */
  const uTrackFresh = uniform(1);
  /** What a cell keeps from one frame to the next: of its crush and push (x), and of its wiped wet (y). */
  const uTrackFade = uniform(new THREE.Vector2(1, 1));
  /** Where anything is stamped in this frame (m): least x, z, most x, z. None: least past most. */
  const uTrackBox = uniform(new THREE.Vector4(1, 1, 0, 0));
  /** Which stretch of the world a cell is of, as a number: the same cell of the window may be another. */
  const trackKey = (cell: Vec2): THREE.Node<"float"> => floor(cell.x.div(TRACK_SIDE)).add(1024).mul(4096).add(floor(cell.y.div(TRACK_SIDE)).add(1024));
  const trackSlot = (cell: Vec2): Int => {
    const s = cell.sub(floor(cell.div(TRACK_SIDE)).mul(TRACK_SIDE));
    return int(s.y).mul(TRACK_SIDE).add(int(s.x));
  };
  /**
   * What is going through the grass at a place now: how far it pushes it over (x, y), how crushed it is
   * (z, 0..1) and how much of its wet is wiped (w, 0..1). The trail: grass a thing went through is
   * crushed along its track, laid over the way it went and pushed out to either side, and springs back
   * by the time it is `TRAIL_UP_*_S` old; the wet wiped off it is kept `TRAIL_WIPED_S`. Something
   * standing on the grass crushes it to a footprint and wipes its wet.
   */
  const goingThrough = (xz: Vec2): Vec4 => {
    const crushed = float(0).toVar();
    const push = vec2(0, 0).toVar();
    const wiped = float(0).toVar();
    const upAfter = mix(float(TRAIL_UP_DRY_S), float(TRAIL_UP_WET_S), uWet);
    If(uTrailCount.greaterThan(1), () => {
      Loop({ start: int(0), end: int(uTrailCount.sub(1)), type: "int", condition: "<" }, ({ i }: { i: THREE.Node<"int"> }) => {
        const a = trail.element(i) as unknown as Vec4;
        const b = trail.element(i.add(1)) as unknown as Vec4;
        const age = uTime.sub(b.w);
        const from = vec2(a.x, a.y);
        const along = vec2(b.x, b.y).sub(from);
        const span = dot(along, along);
        // (Two points far apart are two visits, not a track between them: then it is the later one alone.)
        const t = mix(float(1), clamp(dot(xz.sub(from), along).div(max(span, float(1e-6))), float(0), float(1)), step(span, float(TRAIL_GAP_M * TRAIL_GAP_M)));
        const off = xz.sub(from.add(along.mul(t)));
        const d = length(off);
        const r = max(b.z, float(0.038));
        const live = step(float(0), age).mul(step(age, float(TRAIL_WIPED_S))).mul(step(float(0.001), b.z)).mul(step(d, r.mul(2)));
        const spring = float(1).sub(smoothstep(upAfter.mul(0.15), upAfter, age)).mul(live);
        wiped.assign(max(wiped, float(1).sub(smoothstep(r.mul(0.7), r.mul(1.5), d)).mul(float(1).sub(smoothstep(float(TRAIL_WIPED_S * 0.67), float(TRAIL_WIPED_S), age))).mul(live)));
        const crush = float(1).sub(smoothstep(r.mul(0.25), r.mul(1.45), d)).mul(spring);
        const ring = float(1).sub(smoothstep(r.mul(0.35), r.mul(1.9), d)).mul(smoothstep(float(0.01), r.mul(0.45), d)).mul(spring);
        push.addAssign(off.div(max(d, float(1e-4))).mul(ring).mul(0.18));
        // (And along the track the grass is laid over the way the thing went, as a roller lays it: it is
        // the laid leaves, showing their sides to the light, that make a track seen; leaves a third shorter
        // in a lane a hand wide are not.)
        push.addAssign(along.div(max(pow(span, float(0.5)), float(1e-4))).mul(crush).mul(TRAIL_LAY).mul(step(span, float(TRAIL_GAP_M * TRAIL_GAP_M))));
        crushed.assign(max(crushed, crush));
      });
    });
    // (A foot: a place something stands on, `flat`. Its print is crushed and its wet wiped.)
    eachThing((i) => {
      const r = thingHow(i).z;
      const d = length(xz.sub(vec2(thingAt(i).x, thingAt(i).z)));
      const print = float(1).sub(smoothstep(r.mul(0.7), r.mul(1.1), d)).mul(step(float(1e-4), r));
      crushed.assign(max(crushed, print.mul(FOOT_CRUSH)));
      wiped.assign(max(wiped, print));
    });
    return vec4(push.x, push.y, crushed, wiped);
  };
  /** The pass that fades the grid and stamps in what is going through it (see above). */
  const trackPass = Fn(() => {
    const slot = float(instanceIndex);
    const inWindow = vec2(mod(slot, float(TRACK_SIDE)), floor(slot.div(TRACK_SIDE)));
    // (The place of the world this cell is now: the one in the window about the eye.)
    const cell = uTrackOrigin.add(mod(inWindow.sub(uTrackOrigin), float(TRACK_SIDE)));
    const key = trackKey(cell);
    const here = int(instanceIndex);
    const was = cellOf(here);
    const same = keyOf(here).equal(key).and(uTrackFresh.equal(0));
    const kept = same.select(was.mul(vec4(uTrackFade.x, uTrackFade.x, uTrackFade.x, uTrackFade.y)), vec4(0, 0, 0, 0)).toVar();
    const xz = cell.add(0.5).mul(TRACK_CELL_M);
    If(xz.x.greaterThanEqual(uTrackBox.x).and(xz.y.greaterThanEqual(uTrackBox.y)).and(xz.x.lessThanEqual(uTrackBox.z)).and(xz.y.lessThanEqual(uTrackBox.w)), () => {
      const now = goingThrough(xz);
      // (The more crushed of what was and what is now, with its push; the more wiped.)
      const newer = now.z.greaterThan(kept.z);
      kept.assign(vec4(newer.select(now.x, kept.x), newer.select(now.y, kept.y), max(now.z, kept.z), max(now.w, kept.w)));
    });
    trackStore.element(here.mul(2)).assign(kept);
    trackStore.element(here.mul(2).add(1)).assign(vec4(key, 0, 0, 0));
  })().compute(trackCount).setName("grass-track");
  /** What the grid keeps at a place, between its four nearest cells; nothing where it keeps another place. */
  const trackAt = (xz: Vec2): Vec4 => {
    const c = xz.div(TRACK_CELL_M).sub(0.5);
    const c0 = floor(c);
    const t = c.sub(c0);
    const at = (dx: number, dz: number) => {
      const cell = c0.add(vec2(dx, dz));
      const slot = trackSlot(cell);
      const same = keyOf(slot).equal(trackKey(cell));
      return same.select(cellOf(slot), vec4(0, 0, 0, 0));
    };
    return mix(mix(at(0, 0), at(1, 0), t.x), mix(at(0, 1), at(1, 1), t.x), t.y);
  };
  /**
   * What a plant rooted at `xz` has of what went through the grass and the stir: which way it is pushed
   * over (x, y), what is left of its height (z) and how much of its wet was wiped off (w, in grass as wet
   * as `look.wet`). The stir pushes it out from where the air was stirred and along.
   */
  const pressedAt = (xz: Vec2): Vec4 => {
    const kept = trackAt(xz);
    const push = vec2(kept.x, kept.y).toVar();
    const way = vec2(uStir.z, uStir.w);
    const hard = length(way);
    const from = xz.sub(vec2(uStir.x, uStir.y));
    const away = length(from);
    const out = normalize(from.div(max(away, float(1e-4))).add(way.div(max(hard, float(1e-4))).mul(1.15)));
    push.addAssign(out.mul(float(1).sub(smoothstep(float(0.05), float(STIR_REACH_M), away)).mul(min(hard, float(1.25))).mul(step(float(0.01), hard)).mul(0.25)));
    return vec4(push.x, push.y, mix(float(1), float(TRAIL_TALL), kept.z), kept.w.mul(uWet));
  };
  /** How tall a plant rooted at `xz` (its ground at `gy`) stands among the things in the grass: `tall`, less whatever they take (trod, nest clear, under-sphere cap). */
  const amongThings = (tall: THREE.Node<"float">, xz: Vec2, gy: THREE.Node<"float">): THREE.Node<"float"> => {
    const t = float(tall).toVar();
    eachThing((i) => {
      const c = thingAt(i);
      const r = c.w;
      const there = step(float(1e-5), r);
      const rel = xz.sub(vec2(c.x, c.z));
      const d = length(rel);
      // (Trodden: pressed down under something that stands on it.)
      const trod = thingHow(i).z;
      t.assign(t.mul(mix(float(1), mix(float(1), float(THING_TROD_TALL), float(1).sub(smoothstep(trod.mul(0.45), max(trod.mul(1.55), float(1e-4)), d))), step(float(1e-4), trod))));
      // (The nest it has pressed.)
      const clear = thingHow(i).x;
      t.assign(t.mul(mix(float(1), smoothstep(clear.mul(0.65), max(clear.mul(1.15), float(1e-4)), d), step(float(1e-4), clear).mul(there))));
      // (Under it: no taller than its underside there.)
      const under = max(c.y.sub(pow(max(r.mul(r).sub(d.mul(d)), float(0)), float(0.5))).sub(gy).sub(0.002), float(0));
      t.assign(mix(t, min(t, under), step(d, r).mul(there)));
    });
    return t;
  };
  /** Minimum distance from point `c` to segment `a->b`. */
  const pointSegmentDistNode = (a: Vec3, b: Vec3, c: Vec3): THREE.Node<"float"> => {
    const d = b.sub(a);
    const f = a.sub(c);
    const t = clamp(dot(f, d).negate().div(max(dot(d, d), float(1e-12))), float(0), float(1));
    return length(f.add(d.mul(t)));
  };
  /** Blade parameter cut in `[0, 1]` where segment `a->b` (spanning `[uA, uB]`) enters sphere `(c, rad)`, or `1` if clear. */
  const segmentSphereCutNode = (a: Vec3, b: Vec3, c: Vec3, rad: THREE.Node<"float">, uA: THREE.Node<"float">, uB: THREE.Node<"float">): THREE.Node<"float"> => {
    const f = a.sub(c);
    const d = b.sub(a);
    const aa = dot(d, d);
    const bb = dot(f, d);
    const cc = dot(f, f).sub(rad.mul(rad));
    const disc = bb.mul(bb).sub(aa.mul(cc));
    const mayHit = cc.greaterThan(0).and(aa.greaterThan(1e-12)).and(bb.lessThan(0)).and(disc.greaterThanEqual(0));
    const rawTau = cc.div(max(bb.negate().add(sqrt(max(disc, float(0)))), float(1e-12)));
    const rayHit = mayHit.and(rawTau.lessThanEqual(1));
    const hitCut = uA.add(uB.sub(uA).mul(clamp(rawTau.mul(0.995), float(0), float(1))));
    return cc.lessThanEqual(0).select(uA, rayHit.select(hitCut, float(1)));
  };
  /** Whether segment `a->b` starts inside or enters sphere `(c, rad)`. */
  const segmentSphereHitNode = (a: Vec3, b: Vec3, c: Vec3, rad: THREE.Node<"float">) => {
    const f = a.sub(c);
    const d = b.sub(a);
    const aa = dot(d, d);
    const bb = dot(f, d);
    const cc = dot(f, f).sub(rad.mul(rad));
    const disc = bb.mul(bb).sub(aa.mul(cc));
    const mayHit = aa.greaterThan(1e-12).and(bb.lessThan(0)).and(disc.greaterThanEqual(0));
    const rawTau = cc.div(max(bb.negate().add(sqrt(max(disc, float(0)))), float(1e-12)));
    return cc.lessThanEqual(0).or(mayHit.and(rawTau.lessThanEqual(1)));
  };
  /** How free a leaf at `at` is to move, 0..1: one against a thing in the grass is held by it. */
  const freeOfThings = (at: Vec3): THREE.Node<"float"> => {
    const f = float(1).toVar();
    eachThing((i) => {
      const c = thingAt(i);
      f.assign(f.mul(mix(float(1), smoothstep(c.w.mul(1.6), max(c.w.mul(6), float(1e-4)), distance(at, vec3(c.x, c.y, c.z))), step(float(1e-5), c.w))));
    });
    return f;
  };
  /** 1 while the leaves are being drawn from the sun: they are then the leaves the eye sees (as broad, turned the same way), not leaves made for a camera where the sun is. */
  const uFromSun = uniform(0);
  const sunCam = new THREE.OrthographicCamera(-SHADOW_HALF_M, SHADOW_HALF_M, SHADOW_HALF_M, -SHADOW_HALF_M, 0.1, SHADOW_DEEP_M);
  /**
   * Whether the sun reaches a point past the leaves about it (x: 1 it does, 0 it does not), how far that
   * is known (y: 0 outside the picture), how far the picture can tell the leaves of a stand `stands` tall
   * apart (z), and whether the sun reaches the point past everything taller than that stand (w).
   */
  const leafShadow = (at: Vec3, stands: THREE.Node<"float">, broad: THREE.Node<"float">, micro?: THREE.Node<"float">): Vec4 => {
    const clip = uSunMat.mul(vec4(at, 1));
    const inPicture = vec2(clip.x.mul(0.5).add(0.5), clip.y.mul(-0.5).add(0.5));
    const node = texture(shadowBase, inPicture).level(float(0));
    // (A renderer that keeps depth reversed draws the sun's picture with near at 1 and far at 0: turned back,
    // both are the share of the way from near to far, as below.)
    const nearest = mix((node as unknown as Vec4).x, float(1).sub((node as unknown as Vec4).x), uReversedDepth);
    const sunDepth = mix(clip.z, float(1).sub(clip.z), uReversedDepth);
    // (Known only as far as the leaves that are drawn into the picture go: they thin out away from the eye
    // as their square does, and past them the picture is empty, which is not the same as sunlit.)
    const casters = leavesAt(fromThick(vec2(at.x, at.z)), SHADOW_CAST_RANGE_M);
    const known = float(1).sub(smoothstep(float(0.8), float(0.98), max(abs(clip.x), abs(clip.y)))).mul(uShadowOn).mul(casters);
    // (In shadow by degrees over a little depth, not all at once: a leaf swaying across a shadow's edge
    // darkens as it goes in, where one that is either lit or not twinkles.)
    const texel = uShadowScale ? uShadowScale.x : float(2 * SHADOW_HALF_M / SHADOW_SIZE);
    const bias = uShadowScale ? uShadowScale.y : float(SHADOW_BIAS_M);
    const soft = uShadowScale ? uShadowScale.z : float(SHADOW_SOFT_M / SHADOW_DEEP_M);
    const sunPast = (gap: THREE.Node<"float">) => clamp(nearest.sub(sunDepth.sub(gap.div(SHADOW_DEEP_M))).div(soft).add(1), float(0), float(1));
    // (The picture cannot tell apart what lies within one of its pixels, and under a low sun a pixel is a
    // long way along the ground: a pixel's breadth over the sun's slope. Leaves nearer each other than that
    // are not in each other's shadow by it, or a short sward comes out in blocks the size of the pixels.)
    const along = pow(max(float(1).sub(uSun.y.mul(uSun.y)), float(0)), float(0.5)).div(max(uSun.y, float(0.05)));
    const apart = along.mul(SHADOW_PIXELS_APART).mul(texel).add(bias);
    // (And a stand no taller than that reach is leaves the picture cannot tell apart at all: there the
    // picture says nothing, and each leaf is in the sun or out of it by how deep in the stand it is.)
    // (Nor can it tell apart leaves narrower than its pixels: such a leaf is in the picture or not by where
    // it happens to lie across a pixel, and as it sways its shadow comes and goes.)
    const toldApart = smoothstep(float(1), float(SHADOW_PIXELS_TALL), stands.div(along.mul(texel))).mul(smoothstep(float(0.5), float(1.1), broad.div(texel)));
    // (What such a stand still takes from the picture is the shadow of anything taller beside it: whatever
    // is further up the sun's ray than the stand's own leaves could be.)
    const ownReach = stands.mul(SHADOW_OWN_REACH).div(max(uSun.y, float(0.05)));
    const distant = sunPast(apart.add(ownReach));
    if (!micro) return vec4(sunPast(apart), known, toldApart, distant);
    // Reuse this blade's sun-depth sample. In the focused map a small
    // blocker can lie inside the usual stand bias. Only trust it when
    // the blade spans at least one shadow texel.
    const trust = micro.mul(smoothstep(float(0.95), float(1.8), broad.div(texel)));
    const gap = min(apart, bias.add(texel.mul(0.56)));
    const visibility = mix(sunPast(apart), sunPast(gap), trust);
    return vec4(visibility, known, max(toldApart, trust.mul(0.8)), distant);
  };
  const noiseTex = options.noise ?? makeNoiseTexture();
  /** Whether the noise is ours to dispose: a host's own is the host's, and may be sampled by everything else it draws. */
  const ownNoise = !options.noise;
  /** Set by `dispose`: a ground picture still being made then stops before it uploads anything. */
  let disposed = false;
  const flowerTable = makeFlowerTable();
  const flowerNode = uniformArray(flowerTable, "vec4");
  /** A flower's slot in the flower table (`packFlowers`). */
  const frow = (f: Int, slot: number) => flowerNode.element(f.mul(FLOWER_SLOTS).add(slot)) as unknown as Vec4;
  /** Whether any species has a flower in it: if none has, nothing of the flowers is worked out or drawn. */
  let anyBlooms = false;
  /** Per-species area-weighted far wildflower palette tint (linear rgb) and cover share (`w`), blended into far ground & tufts past 14 m. */
  const bloomTintTable = Array.from({ length: MAX_SPECIES }, () => new THREE.Vector4());
  const uBloomTint = uniformArray(bloomTintTable, "vec4");
  const uBloomsOn = uniform(1);
  const uGustLight = uniform(1);
  /** `1` once `groundShade` is used (a host supplies its own ground colour calibrated to `STAND_MEAN`). */
  const uHostGround = uniform(0);

  const uSun = uniform(new THREE.Vector3(0.45, 0.7, 0.55).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  /** Direct sun presence (`0..1`, `0` at dusk/night, `1` in daylight) synced from `uSunTint`/`uShadeTint` on CPU. */
  const uSunDirect = uniform(1);
  /** Direct sun colour floored to at least sky-shade luminance across twilight and blended to `uShadeTint` at night. */
  const uLitSun = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uWind = uniform(new THREE.Vector3(1, 0, 3));
  const uEffWind = uniform(new THREE.Vector3(1, 0, 3));
  const uWindStep = uniform(new THREE.Vector4(0, 0, 3, 0));
  const forceData = new Float32Array(MAX_WIND_FORCES * 8);
  const forceRows = frameData.slice(FORCE_ROWS_OFFSET, IMPRINT_ROWS_OFFSET);
  const evalLocalForcesGpu = buildEvalLocalForcesGpu(uWindStep.w, { element: (i) => frameNode.element(i.add(FORCE_ROWS_OFFSET)) });
  let gustPhase = 0;
  let forceCount = 0;
  const uTime = uniform(0);
  /**
   * The wind's running totals, kept on the CPU from one frame to the next (see `update`): how far the gusts
   * have travelled (x, z, m), and a phase for the air's slow turning across z. A gust field placed by time
   * times the wind's speed would jump, all of it at once, whenever the wind's speed or heading changed.
   */
  const uGust = uniform(new THREE.Vector4());
  let lastTimeS: number | null = null;
  /** Running phases (radians): the leaves' swing, a flower's nod, the gusts' flutter, the air's turning across x. */
  const uPhase = uniform(new THREE.Vector4());
  const uCamPos = uniform(new THREE.Vector3());
  const uCamFwd = uniform(new THREE.Vector2(0, 1));
  /**
   * The cosine of how far either side of the heading the fine leaves are kept (beyond 1.5 m): half the picture's
   * width and some, and more as the eye looks down, when the ground at the picture's lower corners lies well
   * to the side of where it is heading. (A fixed 53 degrees left the lower corners of a picture looking down,
   * or of a wide one, without their fine leaves.)
   */
  const uFineCone = uniform(0.6);
  /** Which way the eye looks, up and down too (a camera looking down sees ground behind its heading). */
  const uCamLook = uniform(new THREE.Vector3(0, 0, 1));
  /**
   * How far any part of a flower can be from its root (m), for the tallest flower in use: what the flower
   * pass leaves out behind the eye is out by more than this, so none of a flower at the picture's edge is.
   */
  const uBloomReach = uniform(1);
  /** broad, flat. */
  const uStyle = uniform(new THREE.Vector2(0, 0));
  /** clumpSize, macro, edgeWobble, groundShade. */
  const uLook = uniform(new THREE.Vector4(0.85, 0.3, 0.03, 1));
  const uStripes = uniform(1);
  /** 1 while the field is mown in stripes (`look.mown`), 0 while it is not: then no leaf is laid over. */
  const uMown = uniform(0);
  /** `look.wild`: how strongly the wild meso-scale turf is laid over the ground, 0..1. */
  const uWild = uniform(1).setName("grassWild");
  /** The eye's height over the ground it looks at (m), as near as the host has said. */
  const uEyeUp = uniform(1.5);
  /** The cells' ranks for thinning (placement.ts). */
  const ranks = rankStore();
  /** Distance rendering switches, toggleable at runtime via `grass.distance`. */
  const distanceFlags: GrassDistance = resolveDistance(options.distance);
  /** Transition borders and curves, tunable at runtime via `grass.transitions`. */
  const transitions: GrassTransitions = resolveTransitions(options.transitions);
  /** reachScale, falloffPower, leafFadeStart, leafFadeEnd. */
  const uTransLeafA = uniform(new THREE.Vector4(transitions.reachScale, transitions.falloffPower, transitions.leafFadeStart, transitions.leafFadeEnd));
  /** broadenMax, fineFlatten, heightThinFrom, heightThinLeast. */
  const uTransLeafB = uniform(new THREE.Vector4(transitions.broadenMax, transitions.fineFlatten, transitions.heightThinFrom, transitions.heightThinLeast));
  /** tuftStart, tuftFull, tuftMinDist, unseenTufts. */
  const uTransTuftA = uniform(new THREE.Vector4(transitions.tuftStart, transitions.tuftFull, transitions.tuftMinDist, transitions.unseenTufts));
  /** tuftWidthScale, tuftMinWidth, tuftWidenMax, tuftShadeMatch. */
  const uTransTuftB = uniform(new THREE.Vector4(transitions.tuftWidthScale, transitions.tuftMinWidth, transitions.tuftWidenMax, transitions.tuftShadeMatch));
  /** `transitions.tuftShare`. */
  const uTuftShare = uniform(transitions.tuftShare);
  /** tuftsToGroundStart, tuftsToGroundEnd, horizonStart, horizonEnd. */
  const uTransTuftC = uniform(new THREE.Vector4(transitions.tuftsToGroundStart, transitions.tuftsToGroundEnd, transitions.horizonStart, transitions.horizonEnd));
  /** groundShadeLift, groundDetailTo, groundGrainTo, edgeRamp. */
  const uTransGround = uniform(new THREE.Vector4(transitions.groundShadeLift, transitions.groundDetailTo, transitions.groundGrainTo, transitions.edgeRamp));
  /** groundMarch, groundShadow, groundGraze. */
  const uTransRelief = uniform(new THREE.Vector3(transitions.groundMarch, transitions.groundShadow, transitions.groundGraze));
  const uEdgeBlendScale = uniform(transitions.edgeBlendScale);
  /** x: frustumCull, y: horizonCull, z: grazingLod, w: horizonLod. */
  const uDistCull = uniform(new THREE.Vector4(distanceFlags.frustumCull ? 1 : 0, distanceFlags.horizonCull ? 1 : 0, distanceFlags.grazingLod ? 1 : 0, distanceFlags.horizonLod ? 1 : 0));
  /** x: hexGround, y: windSheen, z: active far range (m), w: max species height (m). */
  const uDistGround = uniform(new THREE.Vector4(distanceFlags.hexGround ? 1 : 0, distanceFlags.windSheen ? 1 : 0, layers.far.range, 0.8));
  const uProjView = uniform(new THREE.Matrix4());
  const uFrustumPad = uniform(new THREE.Vector2(1.5, 2.2));
  const inFrustum = (p: Vec3, radius: THREE.Node<"float">): THREE.Node<"bool"> => {
    const clip = uProjView.mul(vec4(p, 1));
    return clip.w.greaterThan(radius.negate())
      .and(abs(clip.x).lessThanEqual(clip.w.add(radius.mul(uFrustumPad.x))))
      .and(abs(clip.y).lessThanEqual(clip.w.add(radius.mul(uFrustumPad.y))));
  };
  /** The share of a square's plants kept for the eye's height over the ground: `transitions.heightThinFrom`. */
  const heightShare = (): THREE.Node<"float"> => clamp(pow(uTransLeafB.z.div(max(uEyeUp, uTransLeafB.z)), float(2)), uTransLeafB.w, float(1));
  /**
   * The share of a tuft square's plants kept at `dist` m from the eye, for the eye's sake (not its species'):
   * fewer further off, and fewer from high up. Those kept are drawn as much broader (to `TUFT_WIDEN_MOST`),
   * so a stand covers its ground as far as it is drawn: thinned and not broadened, a hillside of long grass
   * twenty metres off was its bare ground with a tuft to every square metre or two.
   */
  const tuftKept = (dist: THREE.Node<"float">, range: number | Vec4, cosView: THREE.Node<"float"> = float(0.5)): THREE.Node<"float"> => {
    // (`range` a number, or a square's row of the table with 0.3 and 0.8 of it: `makeForm`.)
    const [from, to] = typeof range === "number" ? [float(range * 0.3), float(range * 0.8)] : [range.x, range.y];
    const baseKept = float(1).sub(smoothstep(from, to, dist).mul(0.55))
      .mul(mix(float(1.0), float(0.45), smoothstep(float(18), float(38), dist)))
      .mul(heightShare()).mul(uTuftShare);
    const ridgeBoost = mix(float(1), float(1.45), float(1).sub(smoothstep(float(0.08), float(0.45), cosView)));
    const overheadThin = mix(float(1), float(0.42), smoothstep(float(0.65), float(0.95), cosView).mul(smoothstep(float(6), float(18), dist)));
    return clamp(baseKept.mul(mix(float(1), ridgeBoost.mul(overheadThin), uDistCull.z)), float(0.04), float(1));
  };
  /** shadow, occlusion. */
  const uShade = uniform(new THREE.Vector2(0.6, 0.45));
  /** depth: how far the roots' shade follows the light's fall through the stand (0: the species' own `rootShade`). */
  const uLight = uniform(0.5);
  /** How far the grass's colour follows the lie of the ground (`look.site`). */
  const uSite = uniform(0.5);
  const uBrightest = uniform(4);
  const uAmount = uniform(1);
  /** fold, relief, leafPixels. */
  const uDetail = uniform(new THREE.Vector3(1, 1, 1));
  const bare = new THREE.Color("#8a7355");
  const uBare = uniform(new THREE.Vector3(bare.r, bare.g, bare.b));
  const uMidFocus = uniform(new THREE.Vector2());
  /** The metres a pixel covers at a metre from the eye: the picture's zoom and size, for what may be widened to be seen. */
  const uPixel = uniform(0.00078);
  /** How far from the eye the fine leaves go (m): `mid`'s reach, or `wide`'s as far as it is drawn. The tufts grow in towards it. */
  const uLeafReach = uniform(layers.mid.range * LEAF_REACH);

  // Angular travel of the point projected onto the image plane. Forward
  // flight barely moves the centre. A tracking pan can cancel a strafe.
  const imageSpeed = (toEye: Vec3, metres: THREE.Node<"float">) => {
    if (!motion) return float(0);
    const change = motion.travel.div(max(metres, float(0.15))).add(motion.turn);
    return length(cross(toEye, change)).div(max(uPixel, float(1e-6)));
  };

  // The leaves' pictures: one layer to a picture, all one size.
  const leafDepth = MAX_LEAF_TEXTURES + (seedHeads ? HEADS.length : 0);
  const layerBytes = LEAF_TEXTURE_W * LEAF_TEXTURE_H * 4;
  const leafPixels = new Uint8Array(layerBytes * leafDepth).fill(255);
  if (seedHeads) paintSeedHeads(leafPixels.subarray(layerBytes * MAX_LEAF_TEXTURES), LEAF_TEXTURE_W, LEAF_TEXTURE_H);
  const leafTex = new THREE.DataArrayTexture(leafPixels, LEAF_TEXTURE_W, LEAF_TEXTURE_H, leafDepth);
  leafTex.format = THREE.RGBAFormat;
  leafTex.type = THREE.UnsignedByteType;
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.magFilter = leafTex.minFilter = THREE.LinearFilter;
  leafTex.wrapS = leafTex.wrapT = THREE.ClampToEdgeWrapping;
  leafTex.generateMipmaps = false;
  leafTex.needsUpdate = true;
  const leafLayers = new Map<string, number>();

  // The ground's pictures: a layer to a species (its row), each with smaller copies of itself for distance.
  // (As many layers as there are species, not as many as there could be: a layer is 4 MB here and a
  // third more on the card for its smaller copies. A longer list given later grows it.)
  // (Without pixels, the texture is made on the card and nothing is sent: no picture is put in it yet, and a
  // row without one is never shown, its `groundDetail` held at 0. Before 0.2.5 every layer was sent grey, and
  // three sends a layered texture a layer at a time, handing each the whole array: 8 species' 32 MB went as 256.)
  const makeGroundTex = (px: Uint8Array | null, layers: number) => {
    const tex = new THREE.DataArrayTexture(px, GROUND_SIZE, GROUND_SIZE, layers);
    tex.source.dataReady = px !== null;
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    // (Once the card has them, the processor's pixels are let go of, unless every layer is to be kept.)
    if (!keepGround) {
      releaseOnUpload(tex, () => {
        if (tex !== groundTex) return;
        groundPixels = null;
        groundSparse = false;
      });
    }
    return tex;
  };
  /** Whether the processor keeps a copy of every ground layer (`keepGroundLayers`), as every grass did before 0.2.4. */
  const keepGround = options.keepGroundLayers === true;
  let groundLayers = Math.max(1, Math.min(MAX_SPECIES, options.species.length));
  /**
   * The ground's pictures on the processor, as the texture's own array, or null. With `keepGroundLayers`,
   * always: every row but those only on the card (`onCard`). Without it, only the layers put in and not yet
   * on the card (`groundSparse`), each let go of once it is (4 MB a species): the texture starts with none.
   */
  let groundPixels: Uint8Array | null = keepGround ? new Uint8Array(GROUND_SIZE * GROUND_SIZE * 4 * groundLayers).fill(128) : null;
  /**
   * Whether `groundPixels` holds single layers to put in: then only the layers waiting to go (the texture's
   * `layerUpdates`) are the ground's, and the rest of it is zeros. (Never with `keepGroundLayers`.)
   */
  let groundSparse = false;
  let groundTex = makeGroundTex(groundPixels, groundLayers);
  /** `groundPixels`, made again (sparse) if it was let go of. */
  const groundPixelsHere = (): Uint8Array => {
    if (groundPixels) return groundPixels;
    // (Zeros, which the system gives without touching: only the layers written cost memory.)
    groundPixels = new Uint8Array(GROUND_SIZE * GROUND_SIZE * 4 * groundLayers);
    groundSparse = true;
    (groundTex.image as { data: Uint8Array }).data = groundPixels;
    groundTex.source.dataReady = true;
    return groundPixels;
  };
  /**
   * The one node of the ground's pictures that every lookup samples (three's `referenceNode`), so a grown
   * texture is put in all their places at once. (Before 0.2.4 a list of every lookup was kept instead, and a
   * host that made a new ground material for each hole, reading `groundShade`, added its lookups to it every
   * hole: each held its hole's node graph, and with it that hole's textures and their pixels, for good.)
   */
  const groundBase = texture(groundTex);
  const groundSample = (at: Vec2, k: Int, slopes?: Slopes) => {
    const n = texture(groundBase, at);
    // (With the place's slopes, worked out before any branch: inside one a read cannot find its own.)
    return (slopes ? n.grad(slopes[0], slopes[1]).depth(k) : n.depth(k)) as unknown as Vec4;
  };
  /**
   * The rows whose picture was made on the graphics card (`bakeGround`) and is not yet read back into
   * `groundPixels`: there the texture, not `groundPixels`, has it. While any row is, the texture is never put
   * in whole from `groundPixels` again, only a layer at a time (`addLayerUpdate`), and it has been put in
   * whole once already (a copy into it does that first: `Renderer.copyTextureToTexture`).
   */
  const onCard = new Set<number>();
  /** Each row's picture's number, counted up whenever it changes: a read back of an older one is let go. */
  const groundMade = new Uint32Array(MAX_SPECIES);
  /** The renderer the pictures on the card were drawn with, for copying them into a larger texture. */
  let cardRenderer: THREE.WebGPURenderer | null = null;
  /** The renderer the grass was last drawn with (`update`): the card it is on, for reading its pictures back from. */
  let drawnWith: THREE.WebGPURenderer | null = null;
  /** Make room for the ground pictures of `rows` species. */
  const growGround = (rows: number) => {
    if (rows <= groundLayers) return;
    const layers = Math.min(MAX_SPECIES, rows);
    const oldLayers = groundLayers;
    const old = groundTex;
    const renderer = cardRenderer ?? drawnWith;
    // (With `keepGroundLayers` the processor has every layer but those only on the card. Without it, the card
    // has every layer but those waiting to go there: with a renderer, the copy puts them there first; with none
    // yet, they wait to go to the new texture instead, and the card has nothing.)
    const whole = groundPixels !== null && !groundSparse;
    const carried = !whole && groundPixels !== null && !renderer ? [...old.layerUpdates] : [];
    let px: Uint8Array | null = null;
    if (whole || carried.length > 0) {
      px = new Uint8Array(GROUND_SIZE * GROUND_SIZE * 4 * layers);
      if (whole) px.fill(128);
      px.set(groundPixels!);
    }
    groundPixels = px;
    groundSparse = carried.length > 0;
    groundLayers = layers;
    groundTex = makeGroundTex(px, layers);
    for (const r of carried) groundTex.addLayerUpdate(r);
    groundBase.value = groundTex;
    // (The pictures on the card are copied across on it, and the new texture's smaller copies made again after
    // the last. Without `keepGroundLayers` the new texture is sent nothing first: the copy makes it on the card.)
    const rowsOnCard = whole ? [...onCard] : Array.from({ length: oldLayers }, (_, r) => r).filter((r) => groundOf[r] || onCard.has(r));
    if (rowsOnCard.length > 0 && renderer) {
      rowsOnCard.forEach((r, i) => {
        groundTex.mipmapsAutoUpdate = i === rowsOnCard.length - 1;
        renderer.copyTextureToTexture(old, groundTex, new THREE.Box3(new THREE.Vector3(0, 0, r), new THREE.Vector3(GROUND_SIZE, GROUND_SIZE, r + 1)), new THREE.Vector3(0, 0, r));
      });
      groundTex.mipmapsAutoUpdate = true;
    }
    old.dispose();
  };
  /** For each species' row, its ground picture's mean colour (linear), or null if it has no picture. */
  const groundOf: ({ mean: [number, number, number] } | null)[] = Array.from({ length: MAX_SPECIES }, () => null);
  const flowers: Record<string, Flower> = { ...FLOWERS, ...(options.flowers ?? {}) };
  /** Whether the canopy's picture is to be drawn again: at the start, and when the species or the map change. */
  let canopyDirty = 2;
  const repack = () => {
    canopyDirty = 2;
    const used = current.flatMap((s) => (s.blooms ?? []).slice(0, MAX_BLOOMS).filter((b) => b.perM2 > 0 && flowers[b.flower]).map((b) => b.flower));
    const flowerAt = packFlowers(used, flowerTable, flowers);
    anyBlooms = flowerAt.size > 0;
    // (Its stem drawn up by two fifths again, and a quarter taller for its own luck, then bowed and nodding in
    // the wind by at most some half its height: twice and a bit its stem; and its head, its spike's or umbel's
    // length and its petals, on top; and a little for a far dot drawn larger than the flower.)
    uBloomReach.value = used.reduce((most, name) => {
      const fl = flowers[name];
      return Math.max(most, fl.stem * 2.1 + (fl.length ?? 0) + fl.petalLength * 1.2 + fl.centre + 0.1);
    }, 0.1);
    // (The furthest any plant of these species reaches from its root, for the frustum cull's first test.)
    uDistGround.value.w = Math.max(0.05, ...current.map((s) => plantReach(s)));
    packSpecies(current, table, leafLayers, groundOf, flowerAt);
    const flColA = new THREE.Color();
    const flColB = new THREE.Color();
    for (let k = 0; k < MAX_SPECIES; k++) {
      const sp = current[k];
      if (!sp?.blooms?.length) {
        bloomTintTable[k].set(0, 0, 0, 0);
        continue;
      }
      let sumR = 0, sumG = 0, sumB = 0, sumW = 0;
      for (const b of sp.blooms.slice(0, MAX_BLOOMS)) {
        const fl = flowers[b.flower];
        if (!fl || !(b.perM2 > 0)) continue;
        const form = fl.form ?? "disc";
        const lift = Math.max(0, Math.min(1, fl.lift));
        const r = form === "umbel"
          ? (fl.length ?? 0.015) + fl.petalLength * 0.5
          : form === "spike"
            ? Math.sqrt(((fl.length ?? 0.02) * (fl.centre + fl.petalLength)) / Math.PI)
            : (fl.petalLength * (1 - 0.45 * lift) + fl.centre * 0.4) * 0.85;
        const headArea = Math.PI * r * r;
        const patchShare = b.where === "patches" ? Math.max(0.15, sp.patch ?? 0.2) : Math.max(0, Math.min(1, b.cover));
        const w = b.perM2 * patchShare * headArea;
        if (!(w > 0)) continue;
        flColA.set(fl.petalColor);
        flColB.set(fl.centreColor);
        sumR += (flColA.r * 0.84 + flColB.r * 0.16) * w;
        sumG += (flColA.g * 0.84 + flColB.g * 0.16) * w;
        sumB += (flColA.b * 0.84 + flColB.b * 0.16) * w;
        sumW += w;
      }
      if (sumW > 0) bloomTintTable[k].set(sumR / sumW, sumG / sumW, sumB / sumW, Math.min(0.28, sumW * 4.5));
      else bloomTintTable[k].set(0, 0, 0, 0);
    }
    if (cutTurf) turfWeight = current.reduce((weight, _, k) => Math.max(weight, table[k * SPECIES_SLOTS + 20].z), 0);
  };
  /** Put a picture's pixels (sRGB, and in alpha how high each stands; GROUND_SIZE square) in a species' layer, and note its mean. */
  const setGroundLayer = (rowIndex: number, px: Uint8Array | Uint8ClampedArray | null) => {
    groundMade[rowIndex]++;
    onCard.delete(rowIndex);
    if (px === null) groundOf[rowIndex] = null;
    else {
      growGround(rowIndex + 1);
      groundPixelsHere().set(px, rowIndex * GROUND_SIZE * GROUND_SIZE * 4);
      const sum = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += SRGB_TO_LINEAR[px[i + c]];
      const n = px.length / 4;
      groundOf[rowIndex] = { mean: [Math.max(0.004, sum[0] / n), Math.max(0.004, sum[1] / n), Math.max(0.004, sum[2] / n)] };
      // (Only this layer, while others are on the card alone: put in whole, `groundPixels` would undo them.)
      if (onCard.size > 0 || groundSparse) groundTex.addLayerUpdate(rowIndex);
      groundTex.needsUpdate = true;
    }
    repack();
  };
  /** `Grass.groundLayer`. */
  const groundLayerCopy = (rowIndex: number): Uint8Array | null => {
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= groundLayers || !groundOf[rowIndex] || onCard.has(rowIndex)) return null;
    // (Only what the processor has: let go of, or one of the zeros about the layers waiting to go to the card, it has none.)
    if (!groundPixels || (groundSparse && !groundTex.layerUpdates.has(rowIndex))) return null;
    const n = GROUND_SIZE * GROUND_SIZE * 4;
    return groundPixels.slice(rowIndex * n, (rowIndex + 1) * n);
  };
  let current: readonly Species[] = options.species;
  /** The far tufts' materials and the mask each goes without while no species has a cut-out leaf picture. */
  const tuftMasks: { mat: THREE.MeshBasicNodeMaterial; mask: THREE.Node<"bool"> }[] = [];
  const anyCutout = (list: readonly Species[]) => list.some((sp) => sp.textureCutout && !!sp.leafTexture);

  const noise = (uv: Vec2) => texture(noiseTex, uv).level(float(0)) as unknown as Vec4;
  /**
   * `then()` where `when` holds and `otherwise` elsewhere, as a real branch: so work whose answer would be
   * thrown away (multiplied by nothing, or faded out by distance) is not done at all. Nothing inside may
   * read a texture by its own slopes: `noise` reads its top level, the ground's pictures take theirs (`groundSample`).
   */
  const onlyWhere = <T extends THREE.Node>(when: THREE.Node<"bool">, then: () => T, otherwise: T): T =>
    Fn(() => {
      const out = (otherwise as unknown as { toVar(): T & { assign(v: T): void } }).toVar();
      If(when, () => {
        out.assign(then());
      });
      return out;
    })() as unknown as T;

  const mixed = unwrapMixedMap(map);
  const borderNoise = clamp(uLook.z.div(0.03), float(0), float(1));

  /** The species and the border distance at a place, the place wobbled so a border is not the map's steps. */
  const lookup = (xz: Vec2, straight = false) => {
    // (Over a metre or so: a finer wobble is a saw's edge, not a line that strays.)
    const w = noise(xz.div(16).add(0.17));
    const drift = xz.add(vec2(w.g, w.a).sub(0.5).mul(uLook.z.mul(2)));
    // Keep the mower scallops and root noise under the same control as
    // the broad drift. Zero wobble must preserve the supplied contour.
    const strayed = straight ? xz : truth && mow ? drift.add(vec2(
      abs(sin(xz.y.mul(4.9).add(xz.x.mul(0.65)))),
      abs(sin(xz.x.mul(4.6).sub(xz.y.mul(0.82)))),
    ).sub(0.64).mul(0.028).mul(truth.enabled).mul(uMown).mul(borderNoise)) : drift;
    // An edge nobody keeps (`edgeBlend`): the place is asked for a little way off, by three noises, one a
    // few strides wide (the neighbour's tongues), one a stride (its drifts), one a hand (its single
    // plants), each as far as the species here lets its edge stray. So the neighbour comes in among it, and
    // a mown species, which lets nothing stray, keeps its line on its own side.
    const baseMap = mixed ? mixed.base : map;
    // A slow drift along each pass and smaller misses at the roots.
    const wander = clips && !straight ? noise(xz.div(0.32).add(0.73)).ra.sub(0.5).mul(0.023)
      .add(w.rb.sub(0.5).mul(0.054)).mul(clips.enabled).mul(borderNoise) : null;
    const samplePos = wander ? strayed.add(wander) : strayed;
    const own = baseMap.sample(samplePos);
    // (Nothing strays from where nothing grows: a sand's or a path's place would otherwise read a species' row
    // that is not its own, the last, and stray as that one does.)
    const growsHere = step(own.species, float(MAX_SPECIES - 0.5));
    const blend = row(int(min(own.species, float(MAX_SPECIES - 1))), 11).y.mul(uEdgeBlendScale).mul(growsHere);
    // (Asked a second time only for a species that lets its edge stray: for one that does not, the second
    // place is the first. Most of what a map costs is in asking it: a mix's colonies, a host's own ground.)
    const wentAt = onlyWhere(blend.greaterThan(0), () => {
      const tongues = noise(xz.div(9.7).add(0.61));
      const drifts = noise(xz.div(2.3).add(0.29));
      const plants = noise(xz.div(0.37).add(0.83));
      // (The noise keeps near its middle: each is stretched to reach about as far, in metres, as it says.)
      const off = vec2(tongues.r, tongues.a).sub(0.5).mul(4.2).add(vec2(drifts.g, drifts.r).sub(0.5).mul(2.4)).add(vec2(plants.b, plants.g).sub(0.5).mul(1.8));
      const pos2 = strayed.add(off.mul(blend));
      const there = baseMap.sample(pos2);
      return vec4(there.species, there.edge, pos2.x, pos2.y);
    }, vec4(own.species, own.edge, samplePos.x, samplePos.y));
    const went = { species: wentAt.x, edge: wentAt.y, pos: vec2(wentAt.z, wentAt.w) };
    // (A grass strays into its neighbour's grass, not into bare ground: asked a way off into a bunker, a path or
    // water, it keeps its own place, or long grass beside a bunker had bare tongues a metre or two into it where
    // the ground beside it still showed the grass's colour.)
    const intoBare = growsHere.mul(step(float(MAX_SPECIES - 0.5), went.species));
    const baseSpecies = mix(went.species, own.species, intoBare);
    const baseEdge = mix(went.edge, own.edge, intoBare);
    const mixPos = mix(went.pos, samplePos, intoBare);
    if (!mixed) {
      return {
        species: baseSpecies,
        edge: baseEdge,
        neighbour: own.neighbour,
        pos: mixPos,
        ...(own.density !== undefined ? { density: own.density } : {}),
        ...(own.vigor !== undefined ? { vigor: own.vigor } : {}),
      };
    }
    return {
      species: mixed.resolve(mixPos, baseSpecies),
      edge: baseEdge,
      neighbour: undefined as typeof own.neighbour,
      pos: mixPos,
      ...(own.density !== undefined ? { density: own.density } : {}),
      ...(own.vigor !== undefined ? { vigor: own.vigor } : {}),
    };
  };

  // The same edge distance drives material filtering and blade lean.
  const cutLine = (m: ReturnType<typeof lookup>, k: Int, pixel?: THREE.Node<"float">) => {
    if (!clips || !m.neighbour) return null;
    const other = int(min(m.neighbour, float(MAX_SPECIES - 1)));
    const a = row(k, 0).x, b = row(other, 0).x;
    const allowed = step(max(m.neighbour, m.species), float(MAX_SPECIES - 0.5))
      .mul(float(1).sub(smoothstep(float(0.085), float(0.15), max(a, b))))
      .mul(step(float(0.5), abs(m.species.sub(m.neighbour)))).mul(clips.enabled);
    // Both rows must have cut or square tips. The short-turf lighting
    // weight goes to zero on mown rough, so it cannot identify this pair.
    const maintained = max(m.species, m.neighbour).lessThan(MAX_SPECIES)
      .and(min(row(k, 2).x, row(other, 2).x).greaterThan(0)).and(clips.enabled.greaterThan(0));
    // Keep the existing sloping fringe where a stand meets wild grass.
    const width = clamp(max(a, b).mul(2.25).add(0.052), float(0.064), float(0.18));
    const across = m.edge.div(width);
    const blend = float(1).sub(smoothstep(float(0), float(1), across)).mul(allowed);
    const lip = min(a, b).mul(1.14);
    const fringe = smoothstep(float(0.26), float(0.78), across)
      .mul(float(1).sub(smoothstep(float(0.78), float(1.32), across)))
      .mul(allowed).mul(step(b.add(0.0001), a));
    const wildHeight = mix(a, lip, blend).mul(fringe.mul(0.11).add(1));
    // The root determines the cut height right up to the mower line.
    // Only leaves within reach of the line need extra outward lean.
    const height = maintained.select(a, wildHeight);
    const reach = maintained.select(min(width, max(a, b)), width);
    const overhang = float(1).sub(smoothstep(float(0), max(reach, float(1e-5)), m.edge)).mul(allowed).mul(0.5);
    const tipWidth = width.mul(mix(float(0.09), float(0.32), borderNoise));
    const footprint = pixel && edges ? mix(tipWidth, min(a, b).mul(0.27).max(0.00055),
      maintained.select(edges.w, float(0))) : tipWidth;
    const radius = pixel ? max(footprint, min(pixel, float(0.18))) : footprint;
    const amount = float(1).sub(smoothstep(radius.negate(), radius, m.edge)).mul(allowed);
    return { other, maintained, height, amount, overhang, allowed, delta: b.sub(a) };
  };
  // A narrow strip in world metres. Positive distance points into the
  // shorter cut. The projected height difference determines its shadow.
  // Evaluate at surviving roots and on the live ground, never in the cache.
  const edgeLimit = Math.min(0.16, (map.edgeReach ?? 0.32) * 0.65);
  const probe = Math.min(0.035, edgeLimit * 0.4);
  const edgeLight = (xz: Vec2, m: ReturnType<typeof lookup>, seam: ReturnType<typeof cutLine>,
    pixel: THREE.Node<"float">, sun: THREE.Node<"float">) => {
    if (!edges || !seam || !probe) return null;
    const delta = seam.delta;
    const rise = abs(delta);
    const reach = min(rise.div(max(uSun.y, float(0.12))), float(edgeLimit * 0.72));
    const across = m.edge.mul(sign(delta));
    const radius = pixel.mul(edges.w).mul(0.7).add(reach.mul(0.24)).add(0.00035).min(edgeLimit * 0.25);
    const active = seam.maintained.and(seam.allowed.greaterThan(0)).and(rise.greaterThan(0.0001))
      .and(m.edge.lessThan(reach.add(radius))).and(edges.x.add(edges.y).greaterThan(0));
    return onlyWhere<Vec3>(active, () => {
      // One directional difference of the signed field supplies n dot L.
      // A sample across the cut has the opposite sign. A third surface
      // shouldn't project its height across this pair.
      const baseMap = mixed ? mixed.base : map;
      const there = baseMap.sample(m.pos.add(uSun.xz.mul(probe)));
      const signed = there.species.equal(m.species).select(there.edge,
        int(there.species).equal(seam.other).select(there.edge.negate(), m.edge));
      const incidence = clamp(m.edge.sub(signed).mul(sign(delta)).div(probe), float(-1), float(1));
      // Integrate each strip over the pixel. As it gets smaller than a
      // pixel it loses contrast in proportion to coverage, not in one step.
      const cover = (d: THREE.Node<"float">, width: THREE.Node<"float">) =>
        max(float(0), min(d.add(radius), width).sub(max(d.sub(radius), float(0)))).div(radius.mul(2));
      // Sparse, taller cuts admit more light between leaves. Let the
      // shadow taper with the fraction of the stand still above the ray.
      // Break the projected shadow into overlapping tips on the tall bank.
      // Sample the same world positions on the receiving blades and ground.
      const ragged = livingRough ? max(tallCut(int(min(m.species, float(MAX_SPECIES - 1)))), tallCut(seam.other)).mul(livingRough.enabled)
        .mul(noise(xz.div(0.67)).g.sub(0.5)) : null;
      const width = reach.mul(incidence.max(0)).mul(ragged ? ragged.mul(0.84).add(1) : 1);
      const opacity = float(1).sub(smoothstep(float(0.006), float(0.038), rise).mul(0.52));
      const depth = smoothstep(float(0), width.add(radius), across);
      const block = cover(across, width).mul(edges.x).mul(uShade.x).mul(opacity).mul(float(1).sub(depth.mul(0.55)));
      const exposed = cover(across.negate(), min(reach, rise.mul(0.84))).mul(edges.y)
        .mul(incidence.negate().max(0).add(incidence.max(0).mul(0.25)));
      const direct = smoothstep(float(0), float(0.14), uSun.y).mul(sun)
        .mul(float(1).sub(smoothstep(float(edgeLimit * 0.45), float(edgeLimit), pixel)));
      return vec3(1).add(uSunTint.mul(exposed.mul(0.92)).sub(vec3(1.02, 0.96, 0.79).mul(block)).mul(direct));
    }, vec3(1));
  };

  // At playing distance the short cut resolves as clipped tips, the
  // taller one as a mix of bright and shaded shoots. Use the same blade
  // width in the plant and substrate fades.
  const pileDetail = (k: Int, pixel: THREE.Node<"float">) => {
    if (!cutTexture) return null;
    const tall = row(k, 0).x;
    const coarse = smoothstep(float(0.003), float(0.012), tall);
    const width = row(k, 1).x.add(row(k, 1).y.mul(0.5));
    const resolved = float(1).sub(smoothstep(width.mul(0.9), width.mul(4), pixel));
    const velvet = vec3(0.18, 0.26, 0.48).mul(float(1).sub(coarse));
    return { coarse, velvet, amount: cutTexture.mul(shortCut(k)).mul(resolved) };
  };

  const standColour = (k: Int, seam: ReturnType<typeof cutLine>) =>
    seam ? mix(row(k, 4).xyz, row(seam.other, 4).xyz, seam.amount) : row(k, 4).xyz;

  /** A stand's colour at a place: its species' colour, drifting a little over tens of metres and over a few. */
  const tone = (xz: Vec2, base: Vec3, at?: PlaceKnown, staticOnly = false) => {
    const ga = noise(xz.div(208.0));
    // The 208 m field has smooth 52 m and 13 m cells. Shift the smaller
    // patches with both, reusing the same sample in the cache and on leaves.
    const atPatch = clips ? xz.add(ga.rg.sub(0.5).mul(vec2(14, 5.5))) : xz;
    const gb = noise(atPatch.div(36).add(0.37));
    const broad = ga.r.mul(0.6).add(ga.g.mul(0.4));
    const mid = gb.r.mul(0.65).add(gb.a.mul(0.35));
    const drifted = base.mul(float(1).add(broad.sub(0.5).mul(uLook.y))).mul(float(1).add(mid.sub(0.5).mul(0.14)));
    return !staticOnly && options.world?.tint ? drifted.mul(options.world.tint(xz, at)) : drifted;
  };

  /** Sync `uSunDirect` and `uLitSun` from `uSunTint`/`uShadeTint` on CPU once per frame (zero GPU ALU, strictly monotonic across twilight). */
  const syncSun = () => {
    const sun = uSunTint.value;
    const sh = uShadeTint.value;
    const sL = sun.x * 0.3 + sun.y * 0.5 + sun.z * 0.2;
    const shL = sh.x * 0.3 + sh.y * 0.5 + sh.z * 0.2;
    const hi = Math.max(0.4, shL * 1.1);
    const t = Math.min(1, Math.max(0, (sL - 0.05) / Math.max(hi - 0.05, 1e-5)));
    const sd = t * t * (3 - 2 * t);
    const scale = Math.max(1, shL / Math.max(sL, 1e-4));
    uSunDirect.value = sd;
    uLitSun.value.set(
      sh.x + (sun.x * scale - sh.x) * sd,
      sh.y + (sun.y * scale - sh.y) * sd,
      sh.z + (sun.z * scale - sh.z) * sd,
    );
  };
  /** CPU twin of `light(up)` for `specimen` and `bakeGround` so dusk/night baking never dips below sky shade. */
  const litUpCpu = (): [number, number, number] => {
    syncSun();
    const sh = uShadeTint.value;
    const ls = uLitSun.value;
    return [sh.x + (ls.x - sh.x) * 0.62, sh.y + (ls.y - sh.y) * 0.62, sh.z + (ls.z - sh.z) * 0.62];
  };

  /** Lit as the ground is lit, slope and all: a bank facing the sun is lighter, and its grass with it. */
  const light = (n: Vec3): Vec3 => {
    const steep = normalize(vec3(n.x.mul(2.6), n.y, n.z.mul(2.6)));
    const lit = clamp(float(0.62).add(dot(steep, uSun).sub(uSun.y).mul(1.25)), float(0), float(1));
    return mix(uShadeTint, uLitSun, lit);
  };

  /**
   * Whether a species is mown, 0 or 1: its leaves are cut to a level top (`Species.tip` "cut" or "square",
   * which is what draws its blades at the mower's height), or, while the field is mown (`look.mown`), the
   * mower's roller lays them over (`Species.lay`), as `layAt` does. By species, so a green and a fairway are mown and the rough beside them, in the same
   * field, is not: whatever stands for wild, unkept grass (`ground`'s meso-scale tussocks and thatch) is
   * left off where this is 1.
   */
  const mownRow = (k: Int): THREE.Node<"float"> => max(step(float(0.5), row(k, 2).x), step(float(1e-3), row(k, 6).w).mul(uMown));
  /** The way a species' leaves were laid over at a place (x, z), by how far the mower lays that species. */
  const layAt = (xz: Vec2, k: Int): Vec2 => (mow ? mow.sample(xz, k).mul(row(k, 6).w).mul(uMown) : vec2(0, 0));
  const shortCut = (k: Int) => row(k, 20).z;
  const tallCut = (k: Int) => row(k, 20).w.sub(shortCut(k));
  const foldThreshold = (k: Int, luck: THREE.Node<"float">) => {
    const limit = luck.mul(3).add(3);
    return cutTurf ? limit.add(shortCut(k).mul(3)) : limit;
  };
  const pressedLay = (xz: Vec2, k: Int, elevation: THREE.Node<"float">, mark?: Vec4) => {
    const styled = clips && mow?.course ? clips.enabled : null;
    const groomed = truth && mow?.groom ? truth.enabled : null;
    const active = styled && groomed ? max(styled, groomed) : styled ?? groomed;
    const original = active ? onlyWhere<Vec2>(active.lessThan(1), () => layAt(xz, k), vec2(0)) : layAt(xz, k);
    const pass = active && mow ? onlyWhere<Vec3>(active.mul(uMown).greaterThan(0), () => {
      if (!styled) return mow.groom!(xz, k, elevation);
      if (!groomed) return mow.course!(xz, k, elevation);
      return Fn(() => {
        const result = vec3(0).toVar();
        If(styled.greaterThan(0), () => { result.assign(mow.course!(xz, k, elevation)); })
          .Else(() => { result.assign(mow.groom!(xz, k, elevation)); });
        return result;
      })();
    }, vec3(0)) : null;
    const lay = pass && active ? mix(original, pass.xy.mul(row(k, 6).w).mul(uMown), active) : original;
    const direction = mark ? lay.mul(float(1).sub(length(mark.xy))).add(mark.xy) : lay;
    const roll = cutTurf && mow ? roller(k, direction) : float(0);
    return { direction, pressure: pass ? roll.add(pass.z.mul(row(k, 6).w).mul(0.137)) : roll };
  };
  // Keep the rim of a worn patch consistent on both surfaces.
  const wearAt = (xz: Vec2, cut: THREE.Node<"float">, grain: Vec4, mark?: Vec4) => {
    if (!options.world?.wear && !mark) return null;
    const host = options.world?.wear?.(xz) ?? float(0);
    const lost = clamp(mark ? max(host, mark.w) : host, float(0), float(1));
    const edge = min(lost, float(1).sub(lost));
    return cut.mul(lost.add(edge.mul(grain.b.sub(0.5)).mul(1.45)));
  };
  // The lay reverses where successive roller passes overlap. Measure
  // that loss relative to the species' own lay so weakly laid grass
  // doesn't look pressed everywhere.
  const roller = (k: Int, lay: Vec2) => {
    const strength = row(k, 6).w.mul(uMown);
    return max(float(0), strength.sub(length(lay))).mul(0.085);
  };
  // A small shared change in value at the scale of a few shoots. Wet
  // blades darken except where the reflected sky or sun catches the grain.
  // One climate for the virtual stand and the shoots. The canopy map already
  // measures local convexity and drainage. Add slope exposure and fine-scale
  // variation without sampling the terrain again at every root and fragment.
  // x: drying, y: patch damage, z: regrowth, w: contact occlusion.
  const climateAt = (xz: Vec2, y: THREE.Node<"float">, normal: Vec3, k: Int, staticOnly = false) => {
    if (!truth) return undefined;
    return onlyWhere<Vec4>(truth.enabled.greaterThan(0), () => {
      const moisture = noise(xz.div(32).add(0.17));
      const local = noise(xz.div(4.3).add(0.31));
      const exposed = dot(normal, uSun).sub(uSun.y);
      const dry = clamp(dryAt(xz).mul(0.85).add(exposed.mul(2.2)).add(moisture.g.sub(0.5).mul(0.82))
        .add(uDrought.mul(0.5)), float(-1), float(1));
      // Straw collects on dry spots. Sparse pale patches in sheltered damp
      // areas have a ragged edge at the scale of individual shoots.
      const straw = smoothstep(float(0.51), float(1.06), dry.add(local.g.sub(0.5).mul(0.72)));
      const patch = smoothstep(float(0.69), float(0.85), local.r.mul(0.8).add(local.b.mul(0.2)))
        .mul(smoothstep(float(0.52), float(0.78), moisture.r.sub(dry.mul(0.2))));
      const damage = straw.mul(uDrought.mul(0.48).add(0.22)).add(patch.mul(0.72));
      const growth = local.g.sub(0.5).mul(0.07).sub(dry.mul(0.055)).sub(damage.mul(0.12));
      // Restrict the per-object work to the vicinity of actual contacts.
      if (staticOnly) return vec4(dry, damage, growth, 0);
      const contact = onlyWhere<THREE.Node<"float">>(uThingCount.greaterThan(0).and(distance(xz, uThingsBound.xz).lessThan(uThingsBound.w.mul(2.4))), () => {
        const shade = float(0).toVar();
        eachThing(i => {
          const c = thingAt(i);
          const radius = max(c.w, float(1e-5));
          const gap = abs(c.y.sub(y)).sub(row(k, 0).x);
          const proximity = float(1).sub(smoothstep(radius, radius.mul(2.1), gap));
          const falloff = float(1).sub(smoothstep(radius.mul(0.35), radius.mul(1.85), distance(c.xz, xz)));
          shade.assign(max(shade, proximity.mul(falloff).mul(step(float(1e-5), c.w))));
        }, "contact");
        return shade;
      }, float(0));
      return vec4(dry, damage, growth, contact);
    }, vec4(0));
  };
  const climateTint = (site: Vec4) => vec3(1).add(vec3(0.098, 0.036, -0.068).mul(site.x))
    .add(vec3(0.44, 0.035, -0.19).mul(site.y)).mul(float(1).sub(site.w.mul(0.38)));

  const turfLight = (xz: Vec2, lay: Vec2, pressed: THREE.Node<"float">, grain: Vec4, mark?: Vec4, site?: Vec4) => {
    const eye = normalize(vec3(uCamPos.x.sub(xz.x), max(uEyeUp, float(0.02)), uCamPos.z.sub(xz.y)));
    const up = normalize(vec3(lay.x.mul(-0.23), 1, lay.y.mul(-0.23)));
    const glint = pow(max(dot(up, normalize(eye.add(uSun))), float(0)), float(12));
    const grazing = float(1).sub(eye.y);
    const wet = mark ? uWet.sub(mark.z) : uWet;
    const film = site ? wet.mul(float(1).sub(site.x.mul(0.65))) : wet;
    const reflection = glint.mul(0.48).add(grazing.mul(grazing).mul(0.4)).sub(0.12);
    // The tight lobe breaks into small highlights and filters to the
    // mean with the same mip footprint as the turf grain.
    const beads = truth ? smoothstep(float(0.55), float(0.85), grain.b)
      .mul(glint.mul(glint)).mul(max(film, float(0))).mul(truth.enabled).mul(0.68) : null;
    const dew = beads ? film.mul(reflection).add(beads) : film.mul(reflection);
    // Pressed shoots expose the darker base of the stand. Their changed
    // face still catches a directional highlight, even on dry turf.
    const light = grain.g.sub(0.5).mul(0.13).add(grain.b.sub(0.5).mul(0.17)).add(dew).sub(pressed.mul(0.58));
    return mark ? light.add(length(mark.xy).mul(glint.mul(0.17).sub(0.26))) : light;
  };
  /**
   * What laying grass over does to how bright it is: nothing is painted. A mown stripe is leaves that all
   * lean one way, so they all turn their faces one way, and a stand of leaves that face one way sends back
   * more light the more of each face the eye sees and the sun strikes. For a deep stand of such leaves the
   * light sent back towards the eye goes as
   *
   *     |n.s| |n.e| / ( |n.s| e.up + |n.e| s.up )
   *
   * (single scattering in a canopy of oriented leaves: Ross 1981), n the leaves' face, s the sun, e the eye.
   * The stripe beside it leans the other way, and the two are told apart by nothing else: so the stripes
   * are there where the eye looks along the passes and gone where it looks across them, they change places
   * as the eye goes round, and they come and go with the sun. As a share of the mean of the two ways, so
   * that grass not laid over is as it was. From the place, the eye and the sun alone, so the ground and the
   * leaves on it take exactly the same.
   */
  const laidShade = (xz: Vec2, lay: Vec2, k: Int): THREE.Node<"float"> => {
    const eyeVector = vec3(uCamPos.x.sub(xz.x), max(uEyeUp, float(0.02)), uCamPos.z.sub(xz.y));
    const toEye = normalize(eyeVector);
    const laid = min(length(lay), float(1));
    const way = lay.div(max(length(lay), float(1e-4)));
    // (A leaf laid over shows its upper face: the further over, the more that face looks up, and the less back the way it came.)
    const tilt = laid.mul(0.5).add(LAY_FACE_UP);
    const sent = (sign: number) => {
      const face = vec3(way.x.mul(cos(tilt)).mul(-sign), sin(tilt), way.y.mul(cos(tilt)).mul(-sign));
      // (Lit by the sky as well as the sun, and from either side: a leaf passes about as much light as it
      // sends back. But the side it shows matters: its upper face has the sky on it, its under face the ground.)
      const lit = abs(dot(face, uSun)).mul(0.65).add(0.35);
      const facing = dot(face, toEye);
      const seen = max(abs(facing), float(0.08));
      const side = mix(float(LAY_UNDER), float(1), smoothstep(float(-0.15), float(0.15), facing));
      return lit.mul(seen).div(lit.mul(toEye.y).add(seen.mul(max(uSun.y, float(0.05))))).mul(side);
    };
    const here = sent(1);
    const mean = here.add(sent(-1)).mul(0.5);
    const analytic = float(1).add(clamp(here.div(mean).sub(1), float(-0.3), float(0.3)).mul(laid).mul(uStripes));
    if (!canopy) return analytic;
    // At ball height the blades already scatter light individually. Transfer
    // to the measured aggregate with projected width, on both surfaces.
    const width = row(k, 1).x.add(row(k, 1).y.mul(0.5));
    const pixels = width.div(max(length(eyeVector).mul(uPixel), float(1e-6)));
    const strength = shortCut(k).mul(canopy.enabled).mul(float(1).sub(smoothstep(float(2), float(7), pixels))).mul(0.8);
    return onlyWhere(strength.greaterThan(0), () =>
      mix(analytic, canopy.response(toEye, uSun, lay, uStripes), strength), analytic);
  };

  // The canopy: how tall the grass stands at each place, kept as a picture over the map's ground and
  // drawn again when the species or the map may have changed. It is what shadows are found from.
  const CANOPY_SIZE = 512;
  /** The tallest a stand can be kept as (m). */
  const CANOPY_MAX = 1;
  /** The ground the map covers, as it says now (`moved` reads it again): the canopy's picture is drawn over it. */
  let reach = map.bounds;
  /** The same, for the shaders (x0, z0, width, depth): a uniform, so that ground of another size or place is not another shader. */
  const uReach = uniform(new THREE.Vector4(0, 0, 1, 1));
  const putReach = () => {
    if (reach) uReach.value.set(reach.x0, reach.z0, reach.x1 - reach.x0, reach.z1 - reach.z0);
  };
  putReach();
  const reachUv = (xz: Vec2): Vec2 => xz.sub(vec2(uReach.x, uReach.y)).div(vec2(uReach.z, uReach.w));
  const canopyTarget = reach ? new THREE.RenderTarget(CANOPY_SIZE, CANOPY_SIZE, { type: THREE.UnsignedByteType, depthBuffer: false }) : null;
  if (canopyTarget) canopyTarget.texture.minFilter = canopyTarget.texture.magFilter = THREE.LinearFilter;
  /**
   * And a finer one about the eye, `CANOPY_NEAR_M` across at the same size (12 cm to a texel), following it:
   * the whole ground's is a metre or so to a texel over a golf hole, coarser than the first steps a shadow is
   * looked for in. Leaves and flowers read it where they are within it; the host's ground does not, its
   * shader having no texture to spare.
   */
  const CANOPY_NEAR_M = 64;
  /** The near picture moves when the eye has gone this far (m) from its middle, and in steps of this. */
  const CANOPY_NEAR_STEP = 8;
  const canopyNear = reach ? new THREE.RenderTarget(CANOPY_SIZE, CANOPY_SIZE, { type: THREE.UnsignedByteType, depthBuffer: false }) : null;
  if (canopyNear) canopyNear.texture.minFilter = canopyNear.texture.magFilter = THREE.LinearFilter;
  /** The ground a canopy picture is being drawn over (x0, z0, x1, z1), and the near one's (none yet). */
  const uCanopyRect = uniform(new THREE.Vector4(0, 0, 1, 1));
  const uNearRect = uniform(new THREE.Vector4(0, 0, -1, -1));
  let nearAt: { x: number; z: number } | null = null;
  const canopyQuad = (() => {
    if (!reach) return null;
    const at = mix(vec2(uCanopyRect.x, uCanopyRect.y), vec2(uCanopyRect.z, uCanopyRect.w), uv());
    const here = lookup(at);
    const alive = step(here.species, float(MAX_SPECIES - 0.5));
    const tall = row(int(min(here.species, float(MAX_SPECIES - 1))), 0).x.mul(alive);
    // And with it the lie of the ground there, which the grass's own height has nothing to do with but
    // which is wanted at the same places: whether it stands above the ground about it, a few strides
    // round (a crown or a knoll: it sheds water and dries first), and whether it lies below the ground
    // further round (a hollow: water comes to it and stays). Each -1..1, kept as 0..1.
    // (Each ring's eight a loop in the shader, their ways off constants in it: written out, the height's reading
    // was the most of this shader, sixteen times over.)
    const ringMean = (r: number, name: string) =>
      Fn(() => {
        const offs = array(Array.from({ length: 8 }, (_, i) => vec2(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r))).toVar();
        const sum = float(0).toVar();
        namedLoop(int(8), name, (i) => {
          sum.addAssign(height.sample(at.add((offs as unknown as { element(i: Int): Vec2 }).element(i))).height);
        });
        return sum.div(8);
      })();
    const own = height.sample(at).height;
    const crown = clamp(own.sub(ringMean(SITE_NEAR_M, "nearRing")).div(SITE_NEAR_RISE), float(-1), float(1));
    const basin = clamp(ringMean(SITE_FAR_M, "farRing").sub(own).div(SITE_FAR_DROP), float(-1), float(1));
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
    mat.colorNode = vec4(min(tall.div(CANOPY_MAX), float(1)), crown.mul(0.5).add(0.5), basin.mul(0.5).add(0.5), 1);
    return new THREE.QuadMesh(mat);
  })();
  const canopyAt = (xz: Vec2, near = true): THREE.Node<"float"> => {
    if (!reach || !canopyTarget) return float(0);
    const at = reachUv(xz);
    const whole = (texture(canopyTarget.texture, at).level(float(0)) as unknown as Vec4).x.mul(CANOPY_MAX);
    if (!near || !canopyNear) return whole;
    // (Within the near picture, a metre in from its edge, its finer reading; the whole ground's beyond.)
    const nearUv = xz.sub(vec2(uNearRect.x, uNearRect.y)).div(vec2(uNearRect.z, uNearRect.w).sub(vec2(uNearRect.x, uNearRect.y)).max(vec2(1e-3)));
    const fine = (texture(canopyNear.texture, nearUv).level(float(0)) as unknown as Vec4).x.mul(CANOPY_MAX);
    const inside = step(uNearRect.x.add(1), xz.x).mul(step(xz.x, uNearRect.z.sub(1))).mul(step(uNearRect.y.add(1), xz.y)).mul(step(xz.y, uNearRect.w.sub(1)));
    return mix(whole, fine, inside);
  };
  /**
   * How dry a place is for where it lies, -1 (a hollow, where water gathers) to 1 (a crown, which sheds
   * it): from the lie of the ground alone, as the canopy's picture keeps it. 0 where there is no picture.
   */
  const dryAt = (xz: Vec2): THREE.Node<"float"> => {
    if (!reach || !canopyTarget) return float(0);
    const at = reachUv(xz);
    const kept = texture(canopyTarget.texture, at).level(float(0)) as unknown as Vec4;
    return clamp(kept.y.sub(0.5).mul(1.3).sub(kept.z.sub(0.5).mul(1.5)), float(-1), float(1));
  };
  // Anchor the same patch under blades, tufts and cached ground. Blending
  // in a slower colour alone left the 6.1 m outlines in rows. Use that
  // existing read to shift the outlines too, at a different heading.
  const growthAt = (xz: Vec2, k: Int) => {
    const uv = vec2(xz.x.mul(0.94).sub(xz.y.mul(0.342)), xz.y.mul(0.94).add(xz.x.mul(0.342)));
    const broad = noise(uv.div(71.3).add(0.37));
    const shift = vec2(broad.r.sub(0.5).mul(8).add(broad.a.sub(0.5).mul(0.72)), broad.g.sub(0.5).mul(2.55));
    const p = noise((options.world?.maturity ? xz : xz.add(shift)).div(DEAD_PATCH_M).add(0.53));
    const m = options.world?.maturity
      ? clamp(options.world.maturity(xz), float(0), float(1))
      : smoothstep(float(0.29), float(0.76), p.r.mul(0.38).add(p.g.mul(0.29)).add(p.a.mul(0.13)).add(broad.g.mul(0.2)));
    const height = row(k, 0).x;
    const amount = smoothstep(float(0.02), float(0.064), height).mul(uGrowth)
      .mul(float(1).sub(smoothstep(float(0.1), float(0.3), height).mul(0.4)));
    const tint = mix(vec3(1), mix(vec3(0.65, 0.81, 0.93), vec3(1.53, 1.14, 0.7), m), amount);
    // Capped stands retain their calibrated profile. On a mown stand the cut fixes the height.
    const free = amount.mul(float(1).sub(row(k, 19).w));
    const lean = vec2(p.g, p.a).sub(0.5).mul(free).mul(row(k, 3).x).mul(0.85);
    const scale = float(1).sub(free.mul(m).mul(0.08).mul(float(1).sub(mownRow(k))));
    return { tint, lean, scale, straw: amount.mul(m.mul(2).sub(1)), patch: p.r };
  };
  const deadAt = (xz: Vec2, share: THREE.Node<"float">, patch: THREE.Node<"float">) =>
    clamp(share.mul(mix(float(0.35), float(1.6), smoothstep(float(0.25), float(0.75), patch))).mul(float(1).add(dryAt(xz).mul(0.5))), float(0), float(1));
  /** The grass's colour for where it lies: lusher and deeper in the hollows, paler and yellower on the crowns (`look.site`). */
  const siteTint = (xz: Vec2): Vec3 =>
    onlyWhere(uSite.greaterThan(0), () => {
      const dry = dryAt(xz);
      return mix(vec3(1), mix(vec3(0.88, 0.97, 0.86), vec3(1.12, 1.05, 0.84), dry.mul(0.5).add(0.5)), uSite.mul(abs(dry)));
    }, vec3(1));
  /** The steps towards the sun a shadow is looked for in, in a shader loop: each its way off (m) and its edge's softness. */
  const SUN_STEPS = [0.05, 0.12, 0.28, 0.6, 1.2];
  const sunSteps = (body: (far: THREE.Node<"float">, edge: THREE.Node<"float">) => void) => {
    const fars = array(SUN_STEPS.map((far) => float(far))).toVar();
    const edges = array(SUN_STEPS.map((far) => float(0.015 + far * 0.1))).toVar();
    namedLoop(int(SUN_STEPS.length), "sunStep", (sunStep) =>
      body((fars as unknown as { element(i: Int): THREE.Node<"float"> }).element(sunStep), (edges as unknown as { element(i: Int): THREE.Node<"float"> }).element(sunStep)),
    );
  };
  /**
   * How much of the sun reaches a point `up` metres above the ground at a
   * place, 0..1: a few steps towards the sun, each asking whether the grass
   * there stands above the ray. Soft, and never black: a stand of grass is
   * not a wall.
   */
  const sunReach = (xz: Vec2, up: THREE.Node<"float">, world = true, preWorldSun?: THREE.Node<"float">): THREE.Node<"float"> => {
    const flat = vec2(uSun.x, uSun.z);
    const across = max(length(flat), float(0.05));
    const to = flat.div(across);
    const rise = uSun.y.div(across);
    // (The steps in a shader loop, not five copies of the canopy's lookup.)
    const lit = Fn(() => {
      const least = float(1).toVar();
      sunSteps((far, edge) => {
        const over = canopyAt(xz.add(to.mul(far)), world).sub(up.add(rise.mul(far)));
        least.assign(min(least, float(1).sub(smoothstep(float(0), edge, over))));
      });
      return least;
    })() as unknown as THREE.Node<"float">;
    const wSun = preWorldSun ?? (world && options.world?.sun ? clamp(options.world.sun(xz), float(0), float(1)) : float(1));
    return mix(float(1), lit, uShade.x).mul(wSun);
  };
  /**
   * `sunReach` for two heights at one place at once, as (the lower, the higher): the same steps towards the sun
   * read once for both, and the host's sun asked once. (Each plant asks it for its root and its tip.)
   */
  const sunReachPair = (xz: Vec2, low: THREE.Node<"float">, high: THREE.Node<"float">): Vec2 => {
    const flat = vec2(uSun.x, uSun.z);
    const across = max(length(flat), float(0.05));
    const to = flat.div(across);
    const rise = uSun.y.div(across);
    const litLow = float(1).toVar();
    const litHigh = float(1).toVar();
    sunSteps((far, edge) => {
      const there = canopyAt(xz.add(to.mul(far))).sub(rise.mul(far)).toVar();
      litLow.assign(min(litLow, float(1).sub(smoothstep(float(0), edge, there.sub(low)))));
      litHigh.assign(min(litHigh, float(1).sub(smoothstep(float(0), edge, there.sub(high)))));
    });
    const sun = options.world?.sun ? clamp(options.world.sun(xz), float(0), float(1)) : float(1);
    return vec2(mix(float(1), litLow, uShade.x), mix(float(1), litHigh, uShade.x)).mul(sun);
  };
  /** How much of the sky a point sees, 0..1: less beside taller grass, whichever way the sun is. */
  const skyOpen = (xz: Vec2, up: THREE.Node<"float">, world = true): THREE.Node<"float"> => {
    // (The four places about it in a shader loop: east, west, south, north.)
    const shut = Fn(() => {
      const sum = float(0).toVar();
      namedLoop(int(4), "skySide", (skySide) => {
        const along = skySide.lessThan(int(2));
        const way = skySide.mod(2).equal(int(0)).select(float(0.18), float(-0.18));
        sum.addAssign(clamp(canopyAt(xz.add(along.select(vec2(way, 0), vec2(0, way))), world).sub(up).div(0.27), float(0), float(1)));
      });
      return sum;
    })() as unknown as THREE.Node<"float">;
    return float(1).sub(shut.mul(0.25).mul(uShade.y)).mul(world && options.world?.sky ? clamp(options.world.sky(xz), float(0), float(1)) : float(1));
  };
  /** What a leaf or the ground is lit by where the sun does not reach it: the sky's light alone. */
  const inShade = () => uShadeTint.div(max(mix(uShadeTint, uLitSun, 0.62), vec3(1e-5)));

  /**
   * The clump a place belongs to, for a species: the nearest of a scatter of clump centres (`look.clumpSize`
   * apart, times the species' `clumpScale`), as its squared distance in shares of the way between clumps,
   * which clump it is, and the way out from its centre. Within a shader function (`Fn`).
   */
  const nearestClump = (xz: Vec2, k: Int) => {
    const clumpAt = xz.div(uLook.x.mul(max(row(k, 12).w, float(0.25))));
    const clumpCell = floor(clumpAt);
    const best = float(9).toVar();
    const id = vec2(0, 0).toVar();
    const out = vec2(0, 0).toVar();
    // (The nine cells about the place, a row at a time: a shader loop, not nine copies of its body.)
    namedLoop(int(9), "nearCell", (nearCell) => {
      const cc = clumpCell.add(vec2(float(nearCell.mod(3)).sub(1), float(nearCell.div(3)).sub(1)));
      const centre = cc.add(vec2(hash21(cc.add(11.3)), hash21(cc.add(47.9))));
      const away = clumpAt.sub(centre);
      const d2 = dot(away, away);
      If(d2.lessThan(best), () => {
        best.assign(d2);
        id.assign(cc);
        out.assign(away);
      });
    });
    return { best, id, out };
  };
  /**
   * Whether a place is on one of its species' tussocks (`Species.tussock`), 0..1: the plant grows only within
   * some way of its clump's centre, with open ground beyond; the further, the smaller the tussocks; some
   * broad and some small. (In squared shares of the way between clumps, as `nearestClump` says.) Along the
   * stand's edge (`edge`, m) the tussocks close up: what grows at a marsh's margin is a fringe, not islands.
   * `fray` pushes a tussock's edge about a little. 1 everywhere for a species that is not in tussocks.
   */
  const tussockOf = (best: THREE.Node<"float">, id: Vec2, k: Int, edge: THREE.Node<"float">, fray: THREE.Node<"float">) => {
    const tussockAmt = row(k, 12).x;
    const tussockWide = mix(float(TUSSOCK_WIDEST), float(TUSSOCK_SMALLEST), tussockAmt).mul(mix(float(0.45), float(1.5), hash21(id.add(29.9))));
    const inFringe = float(1).sub(smoothstep(float(fringeM * 0.4), float(fringeM), edge));
    return mix(float(1), max(float(1).sub(smoothstep(tussockWide.mul(0.55), tussockWide, best.add(fray))), inFringe), step(float(0.01), tussockAmt));
  };

  /**
   * How much a place is in one of its species' patches, 0..1.
   *
   * A patch is a colony: a plant that came in and spread outward from where it landed, so it is a disc,
   * as old as it is wide, thick at its middle and thinning to single plants at its edge. There are many
   * small ones and few large, they stand where conditions let them in (so they gather in drifts and
   * leave other ground clear), and where two meet they merge into one scalloped shape.
   *
   * So: the ground is squared off at two sizes, and each square has at most one colony, somewhere in its
   * middle half, of a radius drawn so that most are small. Whether it is there at all goes by the
   * species' share and by a slow noise (the drifts). A place is as much in a patch as the nearest colony
   * makes it; its edge is frayed by pushing the place about a little before measuring.
   */
  /**
   * How far a colony reaches from its centre at most, in squares of its own size (`inPatch`), its long way,
   * its ragged edge and all: at the most a centre a square away is three quarters of one from the place.
   */
  const REACH_MOST = 0.68;
  /** Metres from a stand's edge over which `patchEdge` goes from all to none. */
  const PATCH_EDGE_M = [1.5, 7];
  /** The colour a dry spell turns mown grass, as a multiplier on its own (by eye: straw, not dead). */
  const SCORCH_TINT = [1.12, 1.0, 0.68];
  const inPatch = (xz: Vec2, k: THREE.Node<"int">, edge: THREE.Node<"float"> = float(1e3), shadeToo = true): THREE.Node<"float"> => {
    // (More of them where the ground suits them and fewer where it does not: `patchSite`; and towards the
    // stand's edge and in the trees' shade, or away from them, `patchEdge`: in within a few metres of the edge.)
    const towards = row(k, 18).z;
    // (Not for the ground's colour (`shadeToo`): a host's ground shader has its own textures to look up and a
    // stage is sure of only sixteen; with the shelter's too a course with drawn ground had seventeen and drew
    // no ground at all. Its leaves take the shade, and the ground under a green's leaves is near enough.)
    const shaded = shadeToo && options.world?.shelter ? clamp(options.world.shelter(xz), float(0), float(1)) : float(0);
    const edgeward = float(1).sub(smoothstep(float(PATCH_EDGE_M[0]), float(PATCH_EDGE_M[1]), edge)).add(shaded).min(float(1));
    const byEdge = max(float(0), float(1).add(towards.mul(edgeward.mul(2.2).sub(0.6))));
    const share = clamp(row(k, 10).w.mul(float(1).add(row(k, 11).x.mul(dryAt(xz)).mul(1.8))).mul(byEdge), float(0), float(1));
    // (None at all for a species without patches, or where its share is next to nothing: then none of what
    // follows is worked out.)
    return onlyWhere(share.greaterThanEqual(0.005), () => patchesAt(xz, k, share), float(0));
  };
  /** `inPatch` where the species' share of the ground (`share`) is something. Within a shader function (`Fn`). */
  const patchesAt = (xz: Vec2, k: THREE.Node<"int">, share: THREE.Node<"float">): THREE.Node<"float"> => {
    const size = row(k, 8).z;
    const turn = (v: Vec2, c: number, sn: number) => vec2(v.x.mul(c).sub(v.y.mul(sn)), v.x.mul(sn).add(v.y.mul(c)));
    // (Where colonies get in at all: over some ten patches' breadth, more here and none there.)
    const driftRaw = noise(turn(xz, 0.454, -0.891).div(size.mul(40)).add(vec2(0.57, 0.29))).r;
    const drift = smoothstep(float(0.36), float(0.62), driftRaw);
    // (The fraying: a place is measured from a little to one side of where it is, by a finer noise.)
    const fray = noise(turn(xz, 0.921, 0.391).div(size.mul(3.1)).add(0.81));
    let at = xz.add(vec2(fray.g, fray.a).sub(0.5).mul(size).mul(0.5));
    // (All the colonies there could be cover about a quarter of the ground: for a larger share they are wider.)
    let often = clamp(share.div(0.24), float(0), float(1)).mul(drift.mul(1.5).add(0.15));
    let wider = max(float(1), pow(share.div(0.24), float(0.5)));
    // (The plants at a colony's edge: a grain a few runners wide, by which the edge is ragged and not drawn.
    // Not broader: a grain half a colony wide broke its edge into islands and a colony read as a stain.)
    let grain = noise(xz.div(size.mul(0.16)).add(0.23)).b;
    // (`patchKind`: 0 colonies with seedlings about them, 1 blotches, 2 runners, colonies without.)
    const kindCode = row(k, 9).w;
    const isBlotches = float(1).sub(step(float(0.5), abs(kindCode.sub(1))));
    const seeds = float(1).sub(step(float(1.5), kindCode));
    /**
     * The colonies of one size of square: how much the place is in one (x), and how near it is to one,
     * out to twice its breadth (y), which is where its seedlings come up.
     */
    const colonies = (cellM: THREE.Node<"float">, salted: (c: number) => THREE.Node<"float">, saltLobes: THREE.Node<"float">, often1: THREE.Node<"float">, least: THREE.Node<"float">, most1: THREE.Node<"float">): Vec2 => {
      // (No colony is round: it got on better one way than another. The place is measured from where a
      // noise as wide as the colonies puts it, so each has its own bays and lobes.)
      const lobes = noise(turn(xz, 0.719, 0.695).div(cellM.mul(2.6)).add(saltLobes));
      const g = at.add(vec2(lobes.r, lobes.a).sub(0.5).mul(cellM).mul(0.42)).div(cellM).toVar();
      const home = floor(g).toVar();
      const f = g.sub(home);
      // (Only the four squares nearest the place are looked at: a colony in any other has its centre at least
      // three quarters of a square away, so none reaches further than that from its centre, its ragged edge and
      // its long way and all, or it is cut off along the squares' lines: `REACH_MOST`.)
      const side = vec2(step(float(0.5), f.x).mul(2).sub(1), step(float(0.5), f.y).mul(2).sub(1)).toVar();
      const core = float(0).toVar();
      const near = float(0).toVar();
      // (The four squares in a shader loop, not four copies of its body: (0, 0), (1, 0), (0, 1), (1, 1).)
      namedLoop(int(4), "colonySquare", (colonySquare) => {
        const cell = home.add(vec2(side.x.mul(float(colonySquare.mod(2))), side.y.mul(float(colonySquare.div(2)))));
        const key = (c: number) => cell.add(salted(c));
        // (Most squares have no colony: for those none of the rest is worked out.)
        If(often1.greaterThanEqual(hashCell(key(73.1))), () => {
          const centre = cell.add(vec2(hashCell(key(0)), hashCell(key(17.3))).mul(0.5).add(0.25));
          const small = hashCell(key(41.7));
          // (And longer one way than the other, each its own way: up to half as long again.)
          const longer = mix(float(1), float(1.5), hashCell(key(197.9)));
          const reach = min(mix(least, most1, small.mul(small)).mul(wider), float(REACH_MOST).div(longer));
          const lie = hashCell(key(151.3)).mul(3.1416);
          const off = g.sub(centre);
          const along = off.x.mul(cos(lie)).add(off.y.mul(sin(lie)));
          const across = off.y.mul(cos(lie)).sub(off.x.mul(sin(lie)));
          const away = length(vec2(along.div(longer), across)).div(reach);
          // (A colony is one plant's offspring: alike all through, each a little more or less unlike the
          // stand than the next. Its edge is its outermost plants: in or out by the grain, over a tenth of its breadth.)
          const unlike = mix(float(0.45), float(1), hashCell(key(113.9)));
          const inside = smoothstep(float(-0.06), float(0.06), float(0.9).sub(away).add(grain.sub(0.5).mul(0.24)));
          core.assign(max(core, unlike.mul(inside)));
          // (Its seedlings' ground: out to the furthest a square away that can still be seen from here, whatever its size.)
          near.assign(max(near, float(1).sub(smoothstep(min(reach, float(0.45)), float(0.75), length(off)))));
        });
      });
      return vec2(core, near);
    };
    // (A species' patches are one kind or the other: only that kind is worked out.)
    const out = float(0).toVar();
    If(isBlotches.greaterThan(0.5), () => {
      // Blotches are the other kind: not something that grew, but the ground showing through the grass, so
      // they have no centres and no edges. Three lookups of the noise, turned and of unrelated sizes (one
      // alone is the same four shapes in rows), cut where the species' share of the ground lies above.
      const wide = noise(turn(xz, 0.814, 0.581).div(size.mul(9.48)).add(vec2(0.13, 0.71)));
      const pushed = xz.add(vec2(wide.r, wide.a).sub(0.5).mul(size).mul(2.2));
      const lumps = noise(pushed.div(size.mul(4)).add(0.37)).r.mul(0.4).add(wide.r.mul(0.26)).add(driftRaw.mul(0.22)).add(fray.g.mul(0.12));
      const cut = mix(float(0.62), float(0.34), share);
      out.assign(smoothstep(cut.sub(0.07), cut.add(0.1), lumps).mul(mix(float(0.55), float(1), smoothstep(float(0.3), float(0.7), fray.r))));
    }).Else(() => {
      // (Worked out once here, before the loops that read them: or each loop works them out again, in its own text.)
      at = at.toVar();
      often = often.toVar();
      wider = wider.toVar();
      grain = grain.toVar();
      const large = vec2(0, 0).toVar();
      const middling = vec2(0, 0).toVar();
      const seedlings = vec2(0, 0).toVar();
      // The colonies in three sizes, large, middling and seedlings, one loop over the sizes in the shader: each
      // size its own cells, salt, rarity and reach, read from small constant arrays by the loop's counter.
      // (Seedlings: small ones, a hand or two across, thick about the colonies they came from and few elsewhere.
      // None for runners, whose colonies have none: `seeds`.)
      // (The salts are added to the hashes' own offsets here, in single precision, as the shader's compiler
      // added them when both were written as numbers in it: with the salt a number read at run time, the sums
      // would round otherwise, and the colonies sit a hash apart from where they were.)
      const SALTS = [91.3, 3.7, 47.1];
      namedLoop(int(3), "colonySize", (colonySize) => {
        const big = colonySize.equal(int(0));
        const mid = colonySize.equal(int(1));
        const bySize = (a: number, b: number, c: number): THREE.Node<"float"> => (array([float(a), float(b), float(c)]) as unknown as { element(i: Int): THREE.Node<"float"> }).element(colonySize);
        const salted = (c: number) => (c === 0 ? bySize(SALTS[0], SALTS[1], SALTS[2]) : bySize(...(SALTS.map((salt) => Math.fround(Math.fround(salt) + Math.fround(c))) as [number, number, number])));
        If(colonySize.lessThan(int(2)).or(seeds.greaterThan(0.5)), () => {
          const often1 = colonySize.lessThan(int(2)).select(often, often.mul(float(0.12).add(max(large.y, middling.y).mul(1.1))));
          const found = colonies(size.mul(bySize(6.3, 2.2, 0.7)), salted, bySize(91.3 * 0.01, 3.7 * 0.01, 47.1 * 0.01), often1, bySize(0.1, 0.1, 0.12), bySize(0.45, 0.45, 0.34)).toVar();
          If(big, () => {
            large.assign(found);
          }).ElseIf(mid, () => {
            middling.assign(found);
          }).Else(() => {
            seedlings.assign(found);
          });
        });
      });
      out.assign(max(max(large.x, middling.x), seedlings.x.mul(0.85)).mul(mix(float(0.82), float(1), fray.r)));
    });
    return out;
  };
  /** A place's colour for being in a patch or not, as a multiplier. */
  const patchTint = (xz: Vec2, k: THREE.Node<"int">, edge: THREE.Node<"float"> = float(1e3)): Vec3 => mix(vec3(1), vec3(row(k, 10).x, row(k, 10).y, row(k, 10).z), inPatch(xz, k, edge, false));

  /**
   * A place's colour for its strain (`Species.mosaic`), as a multiplier: the ground is shared out among
   * touching patches, each the nearest of a scatter of centres (the larger the strain the further it
   * reaches: weighted), their lines wandering; each patch a shade lighter or darker and a little yellower
   * or bluer than the next, more so as `look.strains` says the season shows it.
   */
  const strainTint = (xz: Vec2, k: THREE.Node<"int">): Vec3 => {
    const amount = row(k, 18).x.mul(uStrains);
    // (Only for a species in strains, in a season that shows them: on the rest it is nothing, nine cells' worth.)
    return onlyWhere(amount.greaterThan(0), () => strainTone(xz, k, amount), vec3(1));
  };
  const strainTone = (xz: Vec2, k: THREE.Node<"int">, amount: THREE.Node<"float">): Vec3 => {
    const size = row(k, 18).y;
    const wander = noise(xz.div(size.mul(2.1)).add(vec2(0.47, 0.19)));
    const g = xz.add(vec2(wander.r, wander.g).sub(0.5).mul(size).mul(0.9)).div(size);
    const home = floor(g);
    const best = float(1e3).toVar();
    const next = float(1e3).toVar();
    const id = vec2(0, 0).toVar();
    const id2 = vec2(0, 0).toVar();
    // (The nine cells about the place, a row at a time: a shader loop, not nine copies of its body.)
    namedLoop(int(9), "strainCell", (strainCell) => {
      const cell = home.add(vec2(float(strainCell.mod(3)).sub(1), float(strainCell.div(3)).sub(1)));
      const hc = mod(cell, float(4096));
      const centre = cell.add(vec2(hash21(hc.add(5.1)), hash21(hc.add(9.3))).mul(0.8).add(0.1));
      const d = dot(g.sub(centre), g.sub(centre)).sub(hash21(hc.add(2.7)).mul(0.45));
      const nearer = d.lessThan(best);
      const second = d.lessThan(next);
      id2.assign(nearer.select(id, second.select(cell, id2)));
      next.assign(nearer.select(best, min(next, d)));
      id.assign(nearer.select(cell, id));
      best.assign(min(best, d));
    });
    // (Each patch's colour, and its neighbour's: where two strains meet they grow in among each other over a
    // hand or so, so the line between them is soft, not drawn.)
    const toneOf = (c: Vec2): Vec3 => {
      const hid = mod(c, float(4096));
      const shade = hash21(hid.add(13.7)).sub(0.5).mul(2);
      const warm = hash21(hid.add(29.1)).sub(0.5).mul(2);
      return vec3(shade).add(vec3(0.5, 0.12, -0.7).mul(warm));
    };
    const among = float(0.5).mul(float(1).sub(smoothstep(float(0), float(0.18), next.sub(best))));
    return vec3(1).add(mix(toneOf(id), toneOf(id2), among).mul(amount)).max(vec3(0.5));
  };

  /**
   * A place's colour for a dry spell (`Species.scorch`, `look.drought`), as a multiplier: small spots,
   * a hand to a foot across, gathered on the crowns and in a few drifts; and a ring along the stand's edge
   * a mower's width in, where the clean-up pass turns. Straw, not dead: a dry green is paler and tanner
   * in places, never bare.
   */
  const scorchTint = (xz: Vec2, k: THREE.Node<"int">, edge: THREE.Node<"float">): Vec3 => {
    const amount = row(k, 18).w.mul(uDrought);
    return onlyWhere(amount.greaterThan(0), () => scorchTone(xz, edge, amount), vec3(1));
  };
  const scorchTone = (xz: Vec2, edge: THREE.Node<"float">, amount: THREE.Node<"float">): Vec3 => {
    const crown = smoothstep(float(0.05), float(0.6), dryAt(xz));
    const drift = smoothstep(float(0.5), float(0.75), noise(xz.div(6.1).add(0.91)).g);
    const spots = smoothstep(float(0.6), float(0.7), noise(xz.div(0.32).add(0.21)).b.mul(0.7).add(noise(xz.div(1.1).add(0.57)).r.mul(0.3)));
    const ring = smoothstep(float(0.08), float(0.25), edge).mul(float(1).sub(smoothstep(float(0.55), float(0.85), edge))).mul(smoothstep(float(0.35), float(0.6), noise(xz.div(0.6).add(0.33)).a));
    const browned = max(spots.mul(max(crown, drift.mul(0.6))), ring.mul(0.7)).mul(amount);
    return mix(vec3(1), vec3(SCORCH_TINT[0], SCORCH_TINT[1], SCORCH_TINT[2]), browned);
  };

  /**
   * How much of the light reaches a stand's roots, 0..1. Light falls off through leaves as exp(-K L)
   * (Monsi and Saeki), L the leaf area passed on the way down. The stand's leaf area index is taken from
   * its height (mown bluegrass was measured at 3.2 at 3.8 cm and 4.9 at 7.6 cm, a putting green at about
   * 1: Lee et al. 2011) and its density; K is 0.5 for the sky's light and 0.5 / sin(sun's height) for the
   * sun's (leaves at all angles: Campbell and Norman 1998), so a low sun leaves the roots darker. The
   * species' own `rootShade` thickens or thins the stand about that, and `look.depth` sets how far this
   * is followed over `rootShade` alone.
   */
  const rootDark = (k: THREE.Node<"int">): THREE.Node<"float"> => {
    const stand = row(k, 0);
    const own = row(k, 3).z;
    const leafArea = min(float(6), stand.x.mul(60).add(0.75)).mul(clamp(stand.z, float(0.3), float(1.5))).mul(float(1.55).sub(own));
    const sunK = float(0.5).div(max(uSun.y, float(0.15)));
    const reaches = exp(leafArea.mul(sunK).negate()).mul(0.62).add(exp(leafArea.mul(-0.5)).mul(0.38));
    return mix(own, clamp(reaches, float(0.06), float(1)), uLight);
  };

  const standNoise = (xz: Vec2) => noise(xz.div(1.3).add(0.61));

  // A fixed patch of rough loses detail at a slightly different rate from its
  // neighbours. Reuse the placement sample (32 cm and 8 cm features). Never
  // perturb the cell, its rank, the true pixel footprint or the culling bounds.
  const patchFade = (k: Int, field: Vec4, away: THREE.Node<"float">, focus?: THREE.Node<"bool">) => {
    if (!livingRough) return null;
    const weight = tallCut(k).mul(livingRough.enabled).mul(smoothstep(float(ROUGH_FADE.start), float(ROUGH_FADE.full), away));
    const drift = mix(field.r, field.g, ROUGH_FADE.fine).sub(ROUGH_FADE.mean);
    return { weight: focus ? focus.select(float(0), weight) : weight, drift };
  };

  /** The share of a square's leaves that stand at `away` metres from the eye, 1 at the eye to 0 at its reach, level at both. */
  const leavesAt = (away: THREE.Node<"float">, range: number | THREE.Node<"float">,
    patch?: ReturnType<typeof patchFade>): THREE.Node<"float"> => {
    const rangeNode = typeof range === "number" ? float(range) : range;
    const reach = max(rangeNode.mul(LEAF_REACH).mul(uTransLeafA.x), float(0.05));
    const q = clamp(away.div(reach), float(0), float(1));
    // Ease the next layer in before the previous one runs out. The correction
    // vanishes at both ends, so even the last plants fade inside their grid.
    const t = patch ? q.add(q.mul(float(1).sub(q)).mul(patch.weight)
      .mul(patch.drift.add(ROUGH_FADE.inner).sub(q.mul(ROUGH_FADE.slope)))) : q;
    return pow(max(float(1).sub(t.mul(t)), float(0)), uTransLeafA.y);
  };
  /** The squares of fine leaves, once they are made: where each is centred, how far it goes, how much of it is drawn. */
  const fineSquares: { uFocus: THREE.UniformNode<"vec2", THREE.Vector2>; uGate: THREE.UniformNode<"float", number>; range: number }[] = [];
  /** The share of a full stand of fine leaves that is left at a place, 0..1: the squares' own thinning, taken together. */
  /**
   * Whether a leaf `wide` metres across is drawn at `away` metres from the eye, 1..0: smoothed over
   * `transitions.leafFadeEnd..leafFadeStart` pixels (scaled by `look.leafPixels`), so fine-leaved stands
   * remain crisp well into the midground instead of vanishing right before the camera.
   */
  const leafSeen = (wide: THREE.Node<"float">, away: THREE.Node<"float">): THREE.Node<"float"> => {
    // (`leafPixels` moves the rule: 1 is as above, 2 stops at twice the width, 0 draws every leaf.)
    const inPicture = wide.div(max(away, float(1e-3)).mul(uPixel));
    const endPx = uDetail.z.mul(uTransLeafA.w);
    const startPx = max(uDetail.z.mul(uTransLeafA.z), endPx.add(1e-3));
    return mix(float(1), smoothstep(endPx, startPx, inPicture), step(float(0.01), uDetail.z).mul(step(float(0.005), uTransLeafA.z)));
  };

  // Keep the original plant rank and fade interval. Only the share changes.
  // Preserve ridges, nearby objects, wind-exposed tall grass and resolved blades.
  const savings = (xz: Vec2, dist: THREE.Node<"float">, width: THREE.Node<"float">,
    cosine: THREE.Node<"float">, tall: THREE.Node<"float">) => {
    if (!stillwater) return null;
    const pixels = width.div(max(dist.mul(uPixel), float(1e-6)));
    const small = float(1).sub(smoothstep(float(0.8), float(4.5), pixels));
    const silhouette = smoothstep(float(0.02), float(0.125), cosine);
    const free = uThingsBound.w.lessThan(1e-5).select(float(1),
      smoothstep(float(0.09), float(0.26), distance(xz, uThingsBound.xz).sub(uThingsBound.w)));
    const moving = smoothstep(float(0.065), float(0.25), tall).mul(smoothstep(float(1), float(7), uWind.z));
    const share = mix(float(0.32), float(0.39), smoothstep(float(3), float(6), dist));
    return stillwater.mul(share).mul(small).mul(silhouette).mul(free).mul(smoothstep(float(0.3), float(1.05), dist))
      .mul(float(1).sub(moving.mul(0.75)));
  };

  // Keep a few more silhouettes across the fine-to-tuft overlap.
  // Use the same canopy transfer for placement and the ground beneath it.
  // Leave the lie, short cuts, wild grass and distant budget unchanged.
  const roughBand = (k: Int, dist: THREE.Node<"float">) => livingRough
    ? tallCut(k).mul(livingRough.enabled).mul(smoothstep(float(1.8), float(4.8), dist))
    : null;
  const canopyTransfer = (k: Int, dist: THREE.Node<"float">, cosine: THREE.Node<"float">, width: THREE.Node<"float">,
    tall: THREE.Node<"float">, band: THREE.Node<"float"> | null) => {
    const transfer = truth?.transfer(k, dist, cosine, width, dist.mul(uPixel), tall);
    if (!transfer || !band) return transfer;
    const overlap = float(1).sub(smoothstep(float(12), float(24), dist));
    return transfer.mul(float(1).sub(band.mul(overlap).mul(0.37)));
  };
  const leavesLeft = (xz: Vec2, wide: THREE.Node<"float">, k: Int, field?: Vec4): THREE.Node<"float"> => {
    // (None beyond the furthest square's reach: `leavesAt` is nothing there for every square.)
    const reach = Math.max(0, ...fineSquares.map((sq) => sq.range * LEAF_REACH * 1.05));
    return onlyWhere(fromThick(xz).lessThan(reach), () => {
      const away = length(vec3(xz.x.sub(uCamPos.x), uEyeUp, xz.y.sub(uCamPos.z)));
      const radius = fromThick(xz);
      const patch = livingRough ? patchFade(k, field ?? standNoise(xz), radius) : null;
      let gone = float(1) as THREE.Node<"float">;
      for (const sq of fineSquares) {
        const share = leavesAt(radius, sq.range, patch).mul(sq.uGate);
        gone = gone.mul(float(1).sub(share));
      }
      return float(1).sub(gone).mul(leafSeen(wide, away));
    }, float(0));
  };

  // Keep the medium grain locked to the plant pass (chB) through the
  // clipmap handoff. Explicit gradients are valid inside both branches.
  const turfSample = (xz: Vec2, dx: Vec2, dy: Vec2) =>
    texture(noiseTex, xz.div(0.41).add(0.19)).grad(dx.div(0.41), dy.div(0.41)) as unknown as Vec4;

  // The course cache stores mean colour. Restore the same filtered
  // clumps on both sides of its crossfade. Two rotated scales break
  // up the lattice, and the longer pixel axis filters grazing views.
  const roughGrain = (k: Int, xz: Vec2, dx: Vec2, dy: Vec2, dist: THREE.Node<"float">) => {
    const band = roughBand(k, dist);
    if (!band) return float(1);
    const weight = band.mul(float(1).sub(smoothstep(float(19), float(44), dist)));
    return onlyWhere(weight.greaterThan(0), () => {
      const turn = (p: Vec2) => vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).div(2.37);
      const clump = texture(noiseTex, turn(xz)).grad(turn(dx), turn(dy));
      const tilt = (p: Vec2) => vec2(p.x.add(p.y.mul(0.36)), p.y.sub(p.x.mul(0.36))).div(1.21);
      const tips = texture(noiseTex, tilt(xz).add(clump.rg.mul(0.027))).grad(tilt(dx), tilt(dy));
      const grain = clump.b.sub(0.5).mul(0.46).add(clump.a.sub(0.5).mul(0.21))
        .add(tips.b.sub(0.5).mul(0.39)).add(tips.g.sub(0.5).mul(0.17));
      return float(1).add(grain.mul(weight));
    }, float(1));
  };
  /**
   * Phase-locked gust-light multiplier (`1 + delta`) for ground and distant course turf,
   * driven by `wind.ts` (`evalWorldGustPhaseGpu`, `evalGustEnvelopeGpu`, `evalGustLightGpu`).
   * Zero-work and identity (`1`) on short mown turf (`height < 0.075`), stiff grass, or calm wind.
   */
  const gustLightAt = (xz: Vec2, k: Int, toEyeDir: Vec3, sunGate: THREE.Node<"float"> = float(1)): THREE.Node<"float"> => {
    const windTakesG = smoothstep(float(0.075), float(0.17), row(k, 0).x).mul(float(1).sub(row(k, 2).w)).mul(1.4);
    const gate = clamp(sunGate, float(0), float(1));
    return onlyWhere<THREE.Node<"float">>(uGustLight.greaterThan(0.001).and(windTakesG.greaterThan(0.02)).and(uEffWind.z.greaterThan(0.1)).and(gate.greaterThan(0.01)), () => {
      const shelterG = options.world?.windShelter ? clamp(options.world.windShelter(xz), float(0), float(1)) : float(1);
      const wDirG = normalize(vec2(uEffWind.x, uEffWind.y).add(vec2(1e-4, 0)));
      const windyG = clamp(uEffWind.z.div(8.0), float(0), float(1.7));
      const gustAtG = xz.sub(vec2(uGust.x, uGust.y));
      const gBroad = noise(gustAtG.div(61.0)).r;
      const gSmall = noise(gustAtG.mul(1.35).div(19.0).add(0.43)).g;
      const ownG = smoothstep(float(0.3), float(0.72), gBroad.mul(0.68).add(gSmall.mul(0.32)));
      const canonG = clamp(float(0.5).add(evalGustEnvelopeGpu(evalWorldGustPhaseGpu(xz.x, xz.y, wDirG, uWindStep.y), float(0.5)).mul(0.5)), float(0), float(1));
      const gustG = mix(ownG, canonG, float(0.55));
      return float(1).add(evalGustLightGpu(mix(float(0.45), gustG, shelterG), windTakesG, wDirG, windyG, uSun, toEyeDir, row(k, 4).w, uGustLight.mul(gate)));
    }, float(1));
  };
  const ground = (xz: Vec2, forHost: boolean, baseDx: Vec2 = dFdx(xz), baseDy: Vec2 = dFdy(xz),
    grainAt: Vec2 = xz, grainDx: Vec2 = baseDx, grainDy: Vec2 = baseDy): Vec3 => {
    const m = lookup(xz);
    const alive = step(m.species, float(MAX_SPECIES - 0.5));
    const k = int(min(m.species, float(MAX_SPECIES - 1)));
    const base = row(k, 4);
    const pixel = distance(positionWorld, uCamPos).mul(uPixel);
    const seam = cutLine(m, k, pixel);
    // Near the eye the ground is what shows between the leaves, in the stand's
    // shade: as dark as the leaves' roots. Far off it stands in for the whole
    // stand, where the tufts have taken its colour and stopped (see `toGround`).
    // (By the eye's whole distance, height and all: from far overhead the ground under the eye is far too.)
    const tgStart = uDistGround.z.mul(uTransTuftC.x);
    const tgEnd = max(uDistGround.z.mul(uTransTuftC.y), tgStart.add(0.5));
    const farOff = smoothstep(tgStart, tgEnd, length(vec3(xz.x.sub(uCamPos.x), uEyeUp, xz.y.sub(uCamPos.z))));
    // Where the leaves stand the ground is what shows between them; where they have thinned out it stands
    // in for them. `groundShadeLift` shapes how quickly the cavity shade lifts toward `STAND_MEAN`.
    const wide = row(k, 1).x.add(row(k, 1).y.mul(0.5));
    const left = leavesLeft(xz, wide, k);
    const toEye = vec3(uCamPos.x.sub(xz.x), uEyeUp, uCamPos.z.sub(xz.y));
    const eyeAway = length(toEye);
    const transfer = filtering?.transfer(wide, eyeAway.mul(uPixel), shortCut(k));
    const budget = savings(xz, eyeAway, wide, abs(dot(normalWorld, normalize(uCamPos.sub(positionWorld)))), row(k, 0).x);
    const kept = transfer ? left.mul(float(1).sub(transfer)) : left;
    const physical = budget ? kept.mul(float(1).sub(budget)) : kept;
    const exchange = canopyTransfer(k, eyeAway, abs(dot(normalWorld, normalize(toEye))), wide, row(k, 0).x, roughBand(k, eyeAway));
    const remaining = exchange ? physical.mul(float(1).sub(exchange)) : physical;
    // Lower quality exposes more of the mat between the surviving blades.
    const coverage = livingRough ? remaining.mul(mix(float(1), uAmount, tallCut(k).mul(livingRough.enabled))) : remaining;
    const thinning = float(1).sub(coverage);
    const lift = uTransGround.x;
    const farBase = max(pow(max(thinning, float(0)), mix(float(2.2), float(1.0), lift)).mul(lift), farOff);
    // Wild meadows (unmown) transition smoothly from near cavity shade to upper-canopy truth as fine leaves thin out,
    // both at eye height and from elevated views (14 m+), without washing out near soil, tree shadows, or mown/host golf turf.
    // Gate sunlit far-canopy lift and gust-light by external world sun (`worldSun`), NOT `sunReach`,
    // because `sunReach` includes internal grass self-shadowing (`STAND_SUN`) which is ~0.35 in open tall meadows.
    // Smoothstep past deep tree shade (`0.05..0.45`) keeps cloud-dappled open meadows bright and alive with gusts.
    const worldSun = !forHost && options.world?.sun ? clamp(options.world.sun(xz), float(0), float(1)).toConst() : float(1);
    const sunlit = forHost ? float(1) : smoothstep(float(0.05), float(0.45), worldSun).toConst();
    const wildHereEarly = float(1).sub(mownRow(k));
    const farCanopy = forHost ? float(0) : smoothstep(float(10), float(26), eyeAway).mul(wildHereEarly).mul(uWild).mul(uSunDirect);
    const farSun = farCanopy.mul(sunlit).toConst();
    const far = max(farBase, farCanopy);

    // (Not as dark as the roots themselves: the ground's picture has the dark between the leaves in it.)
    // Between the leaves it is nearly as dark as their roots; standing in for them it is their mean, root
    // to tip (`STAND_MEAN`), lifted on sunlit wild meadows to match upper-canopy visibility at eye height and
    // from elevated views (where grazing blade silhouettes drop out and flat ground otherwise reads less than half as light).
    const rootShade = seam ? mix(rootDark(k), rootDark(seam.other), seam.amount) : rootDark(k);
    // Where a solid cut is still made of individually resolved shoots,
    // the spaces between them show the dark base of the mat. Relinquish
    // this shade as the ground begins to represent the tops instead.
    const cavity = turfDetail ? smoothstep(float(3), float(9), wide.div(max(eyeAway.mul(uPixel), float(1e-6))))
      .mul(shortCut(k)).mul(turfDetail.x).mul(float(1).sub(far)).mul(0.68) : null;
    const baseShade = cavity ? mix(rootShade, float(1), 0.4).mul(float(1).sub(cavity)) : mix(rootShade, float(1), 0.4);
    const viewElev = clamp(uEyeUp.div(max(eyeAway, float(1))), float(0), float(1));
    const elevLift = float(1).add(smoothstep(float(0.05), float(0.24), viewElev).mul(0.34).mul(farSun));
    const lowSunLift = float(1).add(smoothstep(float(0.55), float(0.14), uSun.y).mul(0.10).mul(farSun));
    const wildFarMean = mix(max(rootShade, float(0.36)), float(1), float(0.72)).mul(lowSunLift).mul(elevLift);
    const standMean = mix(mix(rootShade, float(1), STAND_MEAN), wildFarMean, farSun);
    const under = mix(baseShade, standMean, far).mul(uLook.w);
    // A fine grain, for the leaves' tips where the eye is too far off for leaves: gone by `groundGrainTo`.
    const flatAway = distance(xz, vec2(uCamPos.x, uCamPos.z));
    const grainTo = max(uTransGround.z, float(0.5));
    const cut = cutTurf ? shortCut(k) : null;
    const mark = imprints?.sample(xz);
    const { direction: groundLay, pressure } = pressedLay(xz, k, positionWorld.y, mark);
    const grain = onlyWhere(flatAway.lessThan(grainTo), () => noise(grainAt.div(0.5)).b.sub(0.5).mul(0.1).mul(float(1).sub(smoothstep(grainTo.mul(0.22), grainTo, flatAway))), float(0));
    // chB from the plant pass, filtered across the pixel footprint. Use
    // explicit slopes so a long view along the turf doesn't sparkle.
    const turfGrain = cut ? onlyWhere(cut.greaterThan(0), () =>
      turfSample(grainAt, grainDx, grainDy), vec4(0.5)) : null;
    const site = climateAt(xz, positionWorld.y, normalWorld, k);
    const detail = cut && turfGrain ? mix(grain, turfLight(xz, groundLay, pressure, turfGrain, mark, site), cut) : grain;
    const wear = cut && turfGrain ? wearAt(xz, cut, turfGrain, mark) : null;
    const mapDensity = m.density ? clamp(m.density, float(0), float(1)) : null;
    const coverBase = wear ? alive.mul(float(1).sub(wear)) : alive;
    const cover = mapDensity ? coverBase.mul(mapDensity) : coverBase;
    // The ground's picture: what lies on it, as lighter and darker than the picture's own mean, so
    // the species' colour stands and, far off where the picture is its mean, nothing is left of it.
    // (Never from the very foot of its own stand: that dark is in `under` and in its picture already, and three
    // darks on the ground against sunlit tips is a grain the far ground has not got.)
    const picture = row(k, 8);
    const mean = row(k, 9);
    // (Looked up twice, the second time turned and at another size, and the two mixed by a slow noise: one
    // copy repeated every tile is a pattern of dots from above. And gone by `groundDetailTo`, where its
    // smaller copies are down to the few blobs every tile has in the same places.)
    const turned = vec2(grainAt.x.mul(0.819).sub(grainAt.y.mul(0.574)), grainAt.x.mul(0.574).add(grainAt.y.mul(0.819)));
    // (And not before the picture is made: until then its mean is nothing, and a colour over nothing is not a number.)
    const hasPic = picture.x.mul(step(float(1e-4), mean.y));
    const detailTo = max(uTransGround.y, float(2));
    const nearFade = mix(float(1).sub(smoothstep(detailTo.mul(0.35), detailTo.mul(1.25), eyeAway)), float(1).sub(smoothstep(detailTo.mul(0.45), detailTo, eyeAway)), uDistGround.x);
    const shows = hasPic.mul(nearFade);
    // The ground can match the tufts' mean colour early and still carry leaf
    // detail all the way through the horizon ring.
    const hexReach = softLod ? mix(uDistGround.z, float(HORIZON_RANGE), uDistCull.w) : uDistGround.z;
    const hexFade = smoothstep(detailTo.mul(0.45), detailTo, eyeAway).mul(float(1).sub(smoothstep(hexReach.mul(0.68), hexReach.mul(0.96), eyeAway)));
    const hexShows = hasPic.mul(hexFade).mul(uDistGround.x);
    // Relief. The picture carries, beside its colour, how high what is in it stands (0..1 of `PILE_TALL`
    // leaf heights: its alpha). Two things are made of that, both scaled by `relief`:
    //  - the picture is looked up where the line of sight meets that height and not where it meets the
    //    flat ground, so what stands high moves across what lies low as the eye moves (parallax);
    //  - the slope towards the sun, from the height a little that way, lights what faces the sun and
    //    shades what faces from it, as a slope is lit: by its angle to the light.
    const standHeight = seam?.height ?? row(k, 0).x;
    const wildHere = float(1).sub(mownRow(k));
    const tallCover = smoothstep(float(0.035), float(0.15), standHeight).mul(wildHere);
    // A single height lookup can displace a point by an entire tile in tall
    // grass. Keep the baked leaves in place there unless the ray is marched.
    // A putting surface's blade tips are almost level. Its height map
    // describes the gaps under them, not full-height bumps to light.
    // In taller mown turf the baked layer shows between the live shoots.
    // A full-height displacement scrambles neighbouring tips into speckles.
    const rough = cut ? tallCut(k) : null;
    const pile = standHeight.mul(PILE_TALL).mul(cut && rough ? float(1).sub(cut.mul(0.84)).sub(rough.mul(0.65)) : 1);
    const pileTall = softLod ? pile.mul(mix(float(1).sub(tallCover), float(1), step(float(0.5), uTransRelief.x))) : pile;
    // (How far the sight line runs along the ground for each metre it drops; held, near the horizon.)
    const sightRun = vec2(toEye.x, toEye.z).div(max(toEye.y, eyeAway.mul(uTransRelief.z)));
    const sunAlong = normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)));
    const sunFlat = length(vec2(uSun.x, uSun.z));
    const turn = (v: Vec2) => vec2(v.x.mul(0.819).sub(v.y.mul(0.574)), v.x.mul(0.574).add(v.y.mul(0.819)));
    // (Its reads are made only where it shows, so they take the place's slopes from before that branch: the
    // flat ground's, not the moved place's, which differ by the parallax alone.)
    // Marched (`groundMarch` steps, where the pile is tall for its picture): the line of sight is followed down
    // through the pile, from its top to its foot, to where it first meets what stands there (with a last step
    // between the two heights on either side of that meeting), and not taken to meet it where it meets the
    // height at the flat place (one lookup: right only while the shift is a few of the picture's pixels; from the
    // rough up it is many leaves wide). And from there, `groundShadow`, the same toward the sun: what stands
    // higher than that line hides the place from it.
    const pileMarched = (pileTall: THREE.Node<"float">, tileM: THREE.Node<"float">) =>
      uTransRelief.x.greaterThan(0.5).and(pileTall.mul(uDetail.y).div(tileM).mul(GROUND_SIZE).greaterThan(12));
    const pileAt = (at: Vec2, slopes: Slopes, tileM: THREE.Node<"float">, run: Vec2, sunWay: Vec2, axis: Vec2) => {
      // (How far across the picture the sight line moves for the pile's whole height.)
      const sightUv = run.mul(pileTall).mul(uDetail.y).div(tileM);
      const tall0 = groundSample(at, k, slopes).w;
      const marched = pileMarched(pileTall, tileM);
      const hitTall = onlyWhere(marched, () =>
        Fn(() => {
          // (As many steps as the sight line crosses pixels' worth of the picture, a step to every two of
          // its pixels or to every pixel of the screen, whichever is coarser: up close, `groundMarch`; further
          // off, where a pixel of the screen covers many of the picture, fewer.)
          const across = length(sightUv).mul(GROUND_SIZE);
          const perPixel = max(length(slopes[0]), length(slopes[1])).mul(GROUND_SIZE);
          // (Not rounded: a step's length, and the level read at, change smoothly with the place, where a whole
          // number of steps would jump, a seam that slides across the ground as the eye moves. The last step is
          // shorter, to the foot of the pile.)
          const steps = clamp(across.div(max(perPixel, float(2))), float(3), max(uTransRelief.x, float(3)));
          const stepTall = float(1).div(steps);
          // (Read at the level of the picture whose pixels are a step apart: at the finest, a leaf narrower than a
          // step is stepped over at one pixel and met at the next, a pattern of stripes over the whole pile.)
          const coarser = max(across.div(steps).div(max(perPixel, float(1e-3))), float(1));
          const stepping: Slopes = [slopes[0].mul(coarser), slopes[1].mul(coarser)];
          const tall = float(1).toVar();
          const gapBefore = float(-1e-3).toVar();
          // (The last height over what stands there, and the first in it: the meeting is between them.)
          const over = float(1).toVar();
          const overGap = float(-1e-3).toVar();
          const under = float(0).toVar();
          const underGap = float(0).toVar();
          Loop({ start: int(0), end: int(ceil(steps)).add(1), type: "int", condition: "<" }, () => {
            const gap = groundSample(at.add(sightUv.mul(tall.sub(0.5))), k, stepping).w.sub(tall);
            If(gap.greaterThanEqual(0), () => {
              over.assign(min(tall.add(stepTall), float(1)));
              overGap.assign(gapBefore);
              under.assign(tall);
              underGap.assign(gap);
              Break();
            });
            gapBefore.assign(gap);
            tall.assign(max(tall.sub(stepTall), float(0)));
          });
          // (Narrowed twice, each time where a straight line between the two would cross what stands there:
          // the steps' stairs, at the leaves' edges, are gone.)
          for (let n = 0; n < 2; n++) {
            const at2 = over.sub(over.sub(under).mul(overGap.div(min(overGap.sub(underGap), float(-1e-5)))));
            const gap = groundSample(at.add(sightUv.mul(at2.sub(0.5))), k, stepping).w.sub(at2);
            If(gap.greaterThanEqual(0), () => {
              under.assign(at2);
              underGap.assign(gap);
            }).Else(() => {
              over.assign(at2);
              overGap.assign(min(gap, float(-1e-5)));
            });
          }
          return clamp(over.sub(over.sub(under).mul(overGap.div(min(overGap.sub(underGap), float(-1e-5))))), float(0), float(1));
        })() as unknown as THREE.Node<"float">,
      tall0);
      const seenAt = at.add(sightUv.mul(hitTall.sub(0.5)));
      // Each surface has its own height datum, texel size and normal.
      // Mixing heights before taking a slope makes a false ridge at a cut.
      const surface = (layer: Int, uv: Vec2, grad: Slopes, tile: THREE.Node<"float">, ratio: Vec3) => {
        const sample = groundSample(uv, layer, grad);
        const sunward = groundSample(uv.add(sunWay.mul(RELIEF_STEP / GROUND_SIZE)), layer, grad).w;
        const climb = sunward.sub(sample.w).mul(pileTall).div(tile.mul(RELIEF_STEP / GROUND_SIZE)).mul(uDetail.y);
        const slope = clamp(uSun.y.sub(climb.mul(sunFlat)).div(max(uSun.y, float(0.15)).mul(pow(climb.mul(climb).add(1), float(0.5)))), float(0.6), float(1.15));
        const light = options.world?.groundLight?.(layer, uv, grad[0], grad[1], axis, toEye, slope) ?? slope;
        return vec4(sample.rgb.mul(ratio), light);
      };
      const primary = surface(k, seenAt, slopes, tileM, vec3(1));
      const texel = seam ? onlyWhere<Vec4>(seam.amount.greaterThan(0).and(row(seam.other, 8).x.greaterThan(0)), () => {
        const tile = max(float(0.001), row(seam.other, 8).y);
        // Preserve the 1.31x repeat on the rotated copy on both banks.
        const scale = picture.y.div(tile);
        const ratio = mean.rgb.div(max(row(seam.other, 9).rgb, vec3(0.001)));
        const adjacent = surface(seam.other, seenAt.mul(scale), [slopes[0].mul(scale), slopes[1].mul(scale)], tileM.div(scale), ratio);
        return mix(primary, adjacent, seam.amount);
      }, primary) : primary;
      const lit = texel.w;
      const hidden = onlyWhere(marched.and(uTransRelief.y.greaterThan(0.01)).and(uSun.y.greaterThan(0.02)), () =>
        Fn(() => {
          // (Across the picture per height risen toward the sun, held for a low sun.)
          const sunUv = sunWay.mul(sunFlat.div(max(uSun.y, float(0.12)))).mul(pileTall).mul(uDetail.y).div(tileM);
          const most = float(0).toVar();
          const SHADOW_STEPS = 6;
          // (Read from a coarser level of the picture: a soft shadow needs no finer, and reads close together
          // in the card's memory are quicker; a tall pile's sun line crosses much of the picture.)
          const coarse: Slopes = [slopes[0].mul(4), slopes[1].mul(4)];
          Loop(SHADOW_STEPS, ({ i }: { i: Int }) => {
            const up = float(i).add(1).div(SHADOW_STEPS);
            const tall = mix(hitTall, float(1), up);
            const over = groundSample(seenAt.add(sunUv.mul(tall.sub(hitTall))), k, coarse).w.sub(tall);
            // (Softer the further off what hides it is.)
            most.assign(max(most, over.mul(float(1).sub(up.mul(0.6))).mul(9)));
          });
          return clamp(most, float(0), float(1));
        })() as unknown as THREE.Node<"float">,
      float(0));
      const shade = float(1).sub(hidden.mul(uTransRelief.y).mul(0.45));
      // (Where fewer plants are drawn, `look.amount`, what is seen of the pile stands in for the ones left out:
      // where the sight line meets it high up it is a leaf's tip in the open, not the dark between leaves
      // (`under`), and lit as one; low down it is still that dark. Nothing when every plant is drawn.)
      // (Only the near ground's dark is lifted: further off, `far`, the ground stands in for the whole stand
      // already. And a tip seen against the sun has the sun through it, as a tuft's has.)
      const standIn = float(1).sub(uAmount).mul(hitTall).mul(float(1).sub(far));
      const open = mix(float(1), float(1).div(max(under, float(0.05))), standIn);
      const backSun = pow(max(dot(normalize(toEye).negate(), uSun), float(0)), float(3));
      const litGate = clamp(dot(vec3(base.x, base.y, base.z), vec3(0.3, 0.5, 0.2)).mul(2.8), float(0.28), float(1));
      const through = vec3(1).add(vec3(1.25, 1.4, 0.05).mul(backSun.mul(0.6).mul(litGate).mul(hitTall).mul(standIn)));
      return min(vec3(texel.x, texel.y, texel.z).div(max(vec3(mean.x, mean.y, mean.z), vec3(1e-4))), vec3(3)).mul(lit).mul(shade).mul(open).mul(through);
    };
    const atOne = grainAt.div(picture.y);
    const atTwo = turned.div(picture.y.mul(1.31)).add(vec2(0.37, 0.61));
    // Integrate the tips under each pixel as their ground layer comes
    // into view. Use the same footprint for relief and material maps.
    const sweep = motion && clips ? smoothstep(float(0.45), float(10), imageSpeed(normalize(toEye), eyeAway)).mul(motion.strength) : null;
    const spread = sweep ? sweep.mul(edges && cut ? edges.w.mul(cut).mul(0.68).add(0.78) : 0.78).add(1) : null;
    const footprint = transfer ? transfer.mul(4).add(1).mul(spread ?? 1) : spread;
    const slopesAt = (uv: Vec2): Slopes => footprint
      ? [dFdx(uv).mul(footprint), dFdy(uv).mul(footprint)] : [dFdx(uv), dFdy(uv)];
    const tiled = (v: Vec2) => v.mul(footprint ?? 1).div(picture.y);
    const slopesOne: Slopes = clips ? [tiled(grainDx), tiled(grainDy)] : slopesAt(atOne);
    const slopesTwo: Slopes = clips ? [turn(tiled(grainDx)).div(1.31), turn(tiled(grainDy)).div(1.31)] : slopesAt(atTwo);
    const nearDelta = onlyWhere(shows.greaterThan(0), () => {
      const which = smoothstep(float(0.35), float(0.65), noise(xz.div(5.3).add(0.71)).g);
      // (Each copy only where it has a share: both only in the band where one gives way to the other.)
      return mix(
        onlyWhere(which.lessThan(1), () => pileAt(atOne, slopesOne, picture.y, sightRun, sunAlong, vec2(1, 0)), vec3(1)),
        onlyWhere(which.greaterThan(0), () => pileAt(atTwo, slopesTwo, picture.y.mul(1.31), turn(sightRun), turn(sunAlong), vec2(0.819, -0.574)), vec3(1)),
        which,
      ).sub(1);
    }, vec3(0));
    // Distant variance-preserving 3-tap simplex hex-tiling (Heitz & Neyret): keeps ground texture crisp
    // and non-repeating out to 78 m using only the already-bound `groundTex` and explicit rotated gradients.
    const hexDelta = onlyWhere(hexShows.greaterThan(0), () => {
      const SQRT3 = 1.7320508;
      const F2 = (SQRT3 - 1) / 2;
      // Preserve leaf texture after mip filtering when the ground stands for tall grass.
      const hexTileM = picture.y.mul(softLod ? mix(float(1.8), float(3.6), tallCover) : 1.8);
      const uvHex = xz.div(hexTileM);
      const s = uvHex.x.add(uvHex.y).mul(F2);
      const ci = floor(uvHex.x.add(s));
      const cj = floor(uvHex.y.add(s));
      const fx = uvHex.x.add(s).sub(ci);
      const fy = uvHex.y.add(s).sub(cj);
      const upper = step(fy, fx);
      const b1 = float(1).sub(mix(fy, fx, upper));
      const b2 = abs(fx.sub(fy));
      const b3 = mix(fx, fy, upper);
      const p1 = pow(max(b1, float(0)), float(4));
      const p2 = pow(max(b2, float(0)), float(4));
      const p3 = pow(max(b3, float(0)), float(4));
      const pSum = max(p1.add(p2).add(p3), float(1e-5));
      const w1 = p1.div(pSum);
      const w2 = p2.div(pSum);
      const w3 = p3.div(pSum);
      const normW = max(w1.mul(w1).add(w2.mul(w2)).add(w3.mul(w3)).sqrt(), float(0.57735));
      const rot2 = (v: Vec2, ca: THREE.Node<"float">, sa: THREE.Node<"float">): Vec2 =>
        vec2(v.x.mul(ca).sub(v.y.mul(sa)), v.x.mul(sa).add(v.y.mul(ca)));
      const hexTap = (cell: Vec2) => {
        const hc = mod(cell, float(4096));
        const ang = hash21(hc.add(17.3)).mul(6.2832);
        const ca = cos(ang);
        const sa = sin(ang);
        const off = vec2(hash21(hc.add(3.1)), hash21(hc.add(41.7)));
        const uvTap = rot2(uvHex, ca, sa).add(off);
        const slopes: Slopes = [rot2(baseDx, ca, sa).div(hexTileM), rot2(baseDy, ca, sa).div(hexTileM)];
        const tex = groundSample(uvTap, k, slopes);
        return min(vec3(tex.x, tex.y, tex.z).div(max(vec3(mean.x, mean.y, mean.z), vec3(1e-4))), vec3(3)).sub(1);
      };
      const v1 = vec2(ci, cj);
      const v2 = vec2(ci.add(upper), cj.add(float(1).sub(upper)));
      const v3 = vec2(ci.add(1), cj.add(1));
      const blended = hexTap(v1).mul(w1).add(hexTap(v2).mul(w2)).add(hexTap(v3).mul(w3)).div(normW);
      const detail = softLod ? blended.mul(tallCover.mul(0.45).add(1)) : blended;
      const hexCol = max(vec3(0.25), vec3(1).add(detail));
      const clumpScale = max(row(k, 12).w, float(0.25));
      const mottle = noise(xz.div(uLook.x.mul(clumpScale).mul(2.1)).add(0.41)).g.sub(0.5).mul(0.14).mul(row(k, 3).x);
      return hexCol.mul(float(1).add(mottle)).sub(1);
    }, vec3(0));
    const pileContrast = cut && rough ? float(1).sub(cut.mul(smoothstep(float(0.0003), float(0.003), max(length(baseDx), length(baseDy))).mul(0.36).add(0.37)))
      .sub(rough.mul(0.48)) : null;
    const surface = max(vec3(0.25), vec3(1).add(nearDelta.mul(shows).mul(pileContrast ?? 1)).add(hexDelta.mul(hexShows)));
    const reliefLight = truth && exchange ? onlyWhere(exchange.greaterThan(0.001), () =>
      truth.shade(k, grainAt, grainDx, grainDy, normalize(toEye), uSun, standHeight, groundLay, eyeAway.mul(uPixel)), float(0)) : null;
    const reliefSurface = reliefLight && exchange ? surface.mul(float(1).add(reliefLight.mul(exchange))) : surface;
    const occupancy = clips && pileAtlas ? onlyWhere<THREE.Node<"float">>(clips.enabled.greaterThan(0), () => {
      const dx = grainDx.mul(spread ?? 1), dy = grainDy.mul(spread ?? 1);
      return pileAtlas.coverage(k, grainAt, dx, dy).mul(smoothstep(float(0.31), float(1.5), eyeAway));
    }, float(0)) : null;
    const baked = occupancy ? reliefSurface.mul(occupancy.add(1)) : reliefSurface;
    // Resolve the interwoven lower leaves even when the host thins the
    // geometric layer. Leave the baked stand in charge of distant colour.
    const lying = rough && livingRough ? (() => {
      const share = rough.mul(livingRough.enabled).mul(livingRough.ready)
        .mul(float(1).sub(smoothstep(float(2.2), float(8), eyeAway)));
      return onlyWhere<Vec3>(share.greaterThan(0), () => {
        const shifted = grainAt.add(noise(xz.div(5.7)).rg.sub(0.5).mul(0.093));
        const detail = livingRough.shade(shifted, grainDx, grainDy, normalize(toEye), uSun, uWet,
          options.world?.sun?.(xz) ?? float(1));
        return mix(baked, detail.mul(mix(vec3(1), baked, float(0.18))), share);
      }, baked);
    })() : baked;
    // Wild meso-scale turf (10-180 m): multi-scale tussock clumping, dry thatch/senescence drifts,
    // and sunward hummock normal relief so mid/far meadows never flatten into uniform park lawn (`0` new textures).
    // (Only where the species here is not mown (`mownRow`): a green or a fairway beside the rough has no
    // tussocks or thatch, and the rough keeps them.)
    const mesoFade = smoothstep(float(8), float(22), eyeAway).mul(wildHere).mul(uWild);
    const mesoBaseCol = vec3(base.x, base.y, base.z);
    const wildMesoCol = onlyWhere(mesoFade.greaterThan(0.02), () => {
      const mCoarse = noise(xz.div(34.0).add(vec2(0.19, 0.43)));
      if (softLod) {
        // Vary shade and straw independently, without warping the coordinates
        // of the smaller patches into streaks or giving them artificial slopes.
        const mid = noise(turned.div(11.3).add(vec2(0.61, 0.17)));
        const fine = noise(xz.div(3.7).add(vec2(0.37, 0.79)));
        const shade = mCoarse.g.mul(0.23).add(mid.g.mul(0.32)).add(mid.a.mul(0.22)).add(fine.g.mul(0.23)).sub(0.5);
        const dry = smoothstep(float(0.5), float(0.85), mCoarse.a.mul(0.48).add(mid.r.mul(0.34)).add(fine.a.mul(0.18)));
        const tint = vec3(0.36, 0.12, -0.18).mul(dry).mul(float(0.6).add(uDrought));
        return vec3(1).add(vec3(shade.mul(0.58)).add(tint).mul(mesoFade));
      }
      const warpXz = xz.add(vec2(mCoarse.r, mCoarse.g).sub(0.5).mul(4.5));
      const mMid = noise(warpXz.div(13.5).add(vec2(0.61, 0.17)));
      const mFine = noise(warpXz.div(4.2).add(vec2(0.37, 0.79)));
      const stepM = float(1.35);
      const mSunX = noise(warpXz.add(vec2(stepM, 0)).div(4.2).add(vec2(0.37, 0.79))).r.mul(0.55)
        .add(noise(warpXz.add(vec2(stepM, 0)).div(13.5).add(vec2(0.61, 0.17))).g.mul(0.45));
      const mSunZ = noise(warpXz.add(vec2(0, stepM)).div(4.2).add(vec2(0.37, 0.79))).r.mul(0.55)
        .add(noise(warpXz.add(vec2(0, stepM)).div(13.5).add(vec2(0.61, 0.17))).g.mul(0.45));
      const mCenterH = mFine.r.mul(0.55).add(mMid.g.mul(0.45));
      const gx = mSunX.sub(mCenterH).mul(1.65);
      const gz = mSunZ.sub(mCenterH).mul(1.65);
      const mesoNorm = normalize(vec3(gx.negate(), float(1), gz.negate()));
      const slopeShade = clamp(float(1).add(dot(mesoNorm, uSun).sub(uSun.y).mul(0.85)), float(0.68), float(1.32));
      const clumpField = mFine.g.mul(0.46).add(mMid.r.mul(0.34)).add(mCoarse.b.mul(0.2));
      const clumpGain = mix(float(0.76), float(1.18), smoothstep(float(0.24), float(0.78), clumpField));
      const thatchField = mCoarse.a.mul(0.52).add(mMid.b.mul(0.32)).add(mFine.b.mul(0.16));
      const thatchAmt = smoothstep(float(0.54), float(0.84), thatchField).mul(clamp(float(0.34).add(uDrought.mul(0.55)), float(0), float(0.9)));
      const lumM = max(dot(mesoBaseCol, vec3(0.2126, 0.7152, 0.0722)), float(0.04));
      const strawRel = vec3(0.24, 0.185, 0.078).div(max(lumM.sqrt().mul(0.38), float(0.1)));
      const thatchTint = mix(vec3(1), clamp(strawRel, vec3(0.6), vec3(2.2)), thatchAmt.mul(0.72));
      return mix(vec3(1), thatchTint.mul(clumpGain).mul(slopeShade), mesoFade);
    }, vec3(1));
    // (A stand in seed is paler for its heads, and wild stands show warm sunlit tips & dry straw once leaves give way to ground.)
    const heads = row(k, 6);
    const inSeed = mix(vec3(1), vec3(heads.x, heads.y, heads.z), row(k, 2).z.mul(row(k, 11).w).mul(0.5));
    const tipRow = row(k, 5);
    const tipWarm = mix(vec3(1), mix(vec3(1), vec3(tipRow.x, tipRow.y, tipRow.z), float(0.42)), farSun);
    const strawRatioG = clamp(vec3(uStraw).div(max(vec3(base.x, base.y, base.z), vec3(0.02))), vec3(0.5), vec3(4.0));
    const dryStraw = mix(vec3(1), strawRatioG, clamp(tipRow.w.mul(0.55), float(0), float(0.30)).mul(farSun));
    // Phase-locked gust-light rule shared with near leaves, far tufts, horizon ring, and course rough/fescue.
    const toEyeDir = normalize(vec3(uCamPos.x.sub(xz.x), max(uEyeUp, float(0.05)), uCamPos.z.sub(xz.y)));
    const blown = vec3(gustLightAt(xz, k, toEyeDir, sunlit));
    // (Looking towards the sun the leaves glow with the light through them, and the ground that stands
    // for them further off glows as they do, or a dull band lies where the leaves stop: a leaf's glow,
    // averaged over its length and the ways it faces.)
    const fromEye = toEyeDir.negate();
    const glow = vec3(1).add(vec3(uThrough).mul(pow(max(dot(fromEye, uSun), float(0)), float(4)).mul(0.26).mul(far).mul(smoothstep(float(0.02), float(0.1), row(k, 0).x))));
    // (Bare ground is shaded as grown ground is: a path beside tall grass lies in its shadow.)
    // (Not for a host's own ground: its shader has its own textures to look up, a stage may have sixteen in all on any
    // machine, and the leaves' shadow picture is the one of ours the ground can best do without.)
    const onGround = forHost ? vec4(1, 0, 1, 1) : leafShadow(positionWorld, row(k, 0).x, row(k, 1).x);
    const leafShade = filtering && cut ? onGround.z.mul(float(1).sub(
      smoothstep(float(0.12), float(0.68), eyeAway.mul(uPixel).div(max(wide, float(1e-5)))).mul(cut).mul(filtering.enabled))) : onGround.z;
    const leavesShade = mix(float(1), mix(float(LEAF_IN_SHADE), float(1), mix(onGround.w, onGround.x, leafShade)), onGround.y);
    // What the stand does to the ground's colour, apart from what colour that is.
    // (And the ground's own colour there, which the stand says: sand, peat, mud. `Species.soil`. Not far off,
    // where the ground stands in for the stand seen from there, or a meadow a hundred metres off was the colour
    // of its mud. By distance only: a thin stand's ground stands in for its few leaves near the eye too, and
    // that is just where its soil shows.)
    const soilTint = mix(row(k, 19).xyz, vec3(1), farOff);
    const soil = growth ? soilTint.mul(growthAt(xz, k).tint) : soilTint;
    const tracked = mark ? soil.mul(mix(float(1), float(TRAIL_WIPED_TINT), mark.z)) : soil;
    const substrate = site ? tracked.mul(climateTint(site)) : tracked;
    const edge = edges ? edgeLight(xz, m, seam, pixel, options.world?.sun?.(xz) ?? float(1)) : null;
    const tips = pileDetail(k, pixel);
    const stipple = tips ? onlyWhere<Vec3>(tips.amount.greaterThan(0), () => {
      // A repeating lattice viewed along a fairway reads as rows. Turn
      // the fine tips off-axis, then break their phase with the smoother
      // channels of the grain already sampled above. The warp is in metres.
      const scale = float(12).sub(tips.coarse.mul(6));
      const jitter = turfGrain ? turfGrain.rg.sub(0.5).mul(0.018) : vec2(0);
      const uv = turn(grainAt.add(jitter)).mul(scale);
      const n = texture(noiseTex, uv).grad(turn(grainDx).mul(scale), turn(grainDy).mul(scale));
      const calm = sweep && edges ? float(1).sub(sweep.mul(edges.w)) : float(1);
      const flecks = n.b.sub(0.5).add(n.a.sub(0.5).mul(0.45)).mul(calm);
      // Long, grazing pixels cover many shoots even while their short
      // axis resolves one. Fade just the contrast, keeping the cut's tone.
      const run = max(length(baseDx), length(baseDy)).mul(scale);
      const contrast = float(1).sub(smoothstep(float(0.025), float(0.21), run).mul(0.92));
      return vec3(1).add(tips.velvet.add(flecks.mul(contrast).mul(tips.coarse.mul(0.42).add(0.64))).mul(tips.amount));
    }, vec3(1)) : null;
    let shaded = substrate;
    if (edge) shaded = shaded.mul(edge);
    if (stipple) shaded = shaded.mul(stipple);
    const stand = shaded.mul(leavesShade).mul(siteTint(xz)).mul(patchTint(xz, k, m.edge)).mul(strainTint(xz, k)).mul(scorchTint(xz, k, m.edge)).mul(under).mul(mow || canopy || imprints ? laidShade(xz, groundLay, k) : float(1)).mul(float(1).add(detail)).mul(lying).mul(roughGrain(k, grainAt, grainDx, grainDy, eyeAway)).mul(wildMesoCol).mul(inSeed).mul(tipWarm).mul(dryStraw).mul(blown).mul(glow);
    // (For a host with its own ground: that alone, with the grass's own shade and none of the world's, which is the host's to put on its ground itself.)
    // (As a share of the stand's own mean: the host's colour is the stand's as a whole, so far off, where the
    // ground stands in for the stand, this is 1 and the host's colour is what is seen. See `standTone`.)
    const standsFor = canopyAt(xz, !forHost).mul(STAND_SUN);
    if (forHost) return mix(vec3(1), stand.div(mix(rootDark(k), float(1), STAND_MEAN).mul(uLook.w).max(0.05)), cover).mul(mix(inShade(), vec3(1), sunReach(xz, standsFor, false))).mul(skyOpen(xz, standsFor, false));
    // Carry wildflower meadow colour smoothly past the 16-22 m dot fade band in drifting natural colonies (0 extra textures).
    const bloomInfo = uBloomTint.element(k) as unknown as Vec4;
    const bloomFade = smoothstep(float(14), float(24), eyeAway).mul(uBloomsOn).mul(step(float(1e-4), bloomInfo.w));
    const standLit = tone(xz, standColour(k, seam)).mul(stand);
    const meadowCol = onlyWhere<Vec3>(bloomFade.greaterThan(0.005), () => {
      const bDrift = smoothstep(float(0.28), float(0.78), noise(xz.div(11.5).add(vec2(0.31, 0.67))).r.mul(0.6).add(noise(xz.div(3.4).add(vec2(0.73, 0.19))).g.mul(0.4)));
      const bOpen = options.world?.shelter ? float(1).sub(clamp(options.world.shelter(xz), float(0), float(1))) : float(1);
      const bShare = clamp(bloomInfo.w.mul(uAmount).mul(float(0.35).add(bDrift.mul(1.65))).mul(bloomFade).mul(bOpen), float(0), float(0.36));
      const bloomCol = options.world?.light ? bloomInfo.xyz.mul(options.world.light(xz)) : options.world?.tint ? bloomInfo.xyz.mul(options.world.tint(xz)) : bloomInfo.xyz;
      return mix(standLit, bloomCol.mul(blown), bShare);
    }, standLit);
    // Crumbs of soil and the shadow of the surrounding grass. Only
    // exposed patches pay for this read. Ordinary paths keep their colour.
    const earth = wear && turfGrain ? onlyWhere(wear.greaterThan(0), () => {
      const grit = texture(noiseTex, xz.div(0.092)).grad(baseDx.div(0.092), baseDy.div(0.092)) as unknown as Vec4;
      const value = grit.b.mul(0.46).add(grit.a.mul(0.32)).add(turfGrain.b.mul(0.4)).add(0.17);
      const bare = uBare.mul(value);
      const exposed = options.world?.wearColor?.(xz, wear, bare, baseDx, baseDy) ?? bare;
      return exposed.mul(wear.mul(0.4).add(0.6)).mul(leavesShade);
    }, vec3(uBare)) : uBare;
    return mix(earth, meadowCol, cover).mul(mix(inShade(), vec3(1), sunReach(xz, standsFor, true, worldSun))).mul(skyOpen(xz, standsFor));
  };
  // A clean cut is too narrow to rasterise into the coarse rings.
  // Cache the light on neutral turf and restore the species colour at
  // screen resolution. Leave mixed and deliberately irregular maps baked.
  const cleanCut = mow && !mixed ? uLook.z.equal(0).and(uMown.greaterThan(0)) : null;
  // Reserve headroom for highlights in the RGBA8 cache.
  const neutralTurf = vec3(0.25);

  // The cache contains only world-locked responses. Re-evaluate the
  // viewer-dependent grain, wet film, cloud and object shadows every frame.
  clips?.prepare((xz, shape) => {
    const m = lookup(xz);
    const k = int(min(m.species, float(MAX_SPECIES - 1)));
    const alive = step(m.species, float(MAX_SPECIES - 0.5));
    const aliveEff = m.density ? alive.mul(clamp(m.density, float(0), float(1))) : alive;
    const terrain = height.sample(xz);
    if (shape) {
      const pass = pressedLay(xz, k, terrain.height);
      return vec4(pass.direction.mul(0.5).add(0.5), pass.pressure, shortCut(k)).mul(aliveEff);
    }
    const site = climateAt(xz, terrain.height, terrain.normal, k, true);
    const tint = site ? climateTint(site) : vec3(1);
    const up = canopyAt(xz, false).mul(STAND_SUN);
    const shade = mix(inShade(), vec3(1), sunReach(xz, up, false)).mul(skyOpen(xz, up, false));
    const seam = cutLine(m, k);
    const shadeAtRoot = seam ? mix(rootDark(k), rootDark(seam.other), seam.amount) : rootDark(k);
    const mean = mix(shadeAtRoot, float(1), STAND_MEAN).mul(uLook.w);
    const growthTint = growth ? growthAt(xz, k).tint : vec3(1);
    const colour = standColour(k, seam);
    const pigment = tone(xz, cleanCut ? cleanCut.select(neutralTurf, colour) : colour, undefined, true)
      .mul(tint).mul(siteTint(xz)).mul(growthTint).mul(patchTint(xz, k, m.edge))
      .mul(strainTint(xz, k)).mul(scorchTint(xz, k, m.edge));
    // Premultiply the coverage before filtering. A bare neighbour must
    // not contribute the colour of an unrelated species.
    return vec4(sqrt(max(vec3(0), pigment.mul(mean).mul(shade))).mul(aliveEff), aliveEff);
  });

  const courseGround = (xz: Vec2, forHost: boolean): Vec3 => {
    if (!clips || !motion) return ground(xz, forHost);
    return Fn(() => {
      const dx = dFdx(xz).toVar(), dy = dFdy(xz).toVar();
      const away = distance(positionWorld, uCamPos);
      const weight = smoothstep(float(6), float(11), away).mul(clips.enabled)
        .mul(float(1).sub(smoothstep(float(350), float(400), away)));
      // The repeated pictures of the pile, its relief and the cached cut
      // must agree on the same point. Leave species, mowing, wear positions
      // and the actual roots in world coordinates. Take slopes before the
      // near/far branch so filtering follows the offset on both sides.
      // Keep the phase fixed in world space. The last affected layer
      // (rough grain) fades out at 44 m, before we skip the lookup.
      const phase = stochastic ? onlyWhere<Vec2>(stochastic.greaterThan(0).and(away.lessThan(46)), () => {
        const uv = vec2(xz.x.mul(0.8).sub(xz.y.mul(0.6)), xz.x.mul(0.6).add(xz.y.mul(0.8))).div(14.9);
        return noise(uv).ba.sub(0.5).mul(vec2(0.048, 0.069));
      }, vec2(0)) : null;
      const grainAt = phase ? xz.add(phase) : xz;
      const grainDx = phase ? dx.add(dFdx(phase)).toVar() : dx;
      const grainDy = phase ? dy.add(dFdy(phase)).toVar() : dy;
      const near = onlyWhere<Vec3>(weight.lessThan(1), () => ground(xz, forHost, dx, dy, grainAt, grainDx, grainDy), vec3(0));
      const far = onlyWhere<Vec3>(weight.greaterThan(0), () => {
        const offset = abs(xz.sub(uCamPos.xz));
        const eye = normalize(uCamPos.sub(positionWorld));
        const sweep = smoothstep(float(0.5), float(10), imageSpeed(eye, away)).mul(motion.strength);
        const { base, shape } = clips.sample(xz, max(offset.x, offset.y), dx, dy, sweep);
        const mark = imprints?.sample(xz);
        const layRaw = shape.xy.mul(2).sub(1);
        const lay = mark ? layRaw.mul(float(1).sub(length(mark.xy))).add(mark.xy) : layRaw;
        const gain = dot(eye.xz, lay).mul(0.18).sub(dot(uSun.xz, lay).mul(0.11)).mul(uStripes);
        const analytic = float(1).add(gain);
        const grain = canopy ? mix(analytic, canopy.response(eye, uSun, lay, uStripes), shape.w.mul(canopy.enabled).mul(0.8)) : analytic;
        const sun = options.world?.sun?.(xz) ?? float(1);
        const sky = options.world?.sky?.(xz) ?? float(1);
        const lighting = mix(inShade(), vec3(1), sun).mul(sky);
        // The low sun illuminates the tips against the grain. Use the
        // cached lay for a broad response and a filtered tilt for fibres.
        const low = float(1).sub(smoothstep(float(0.1), float(0.58), uSun.y));
        const back = max(float(0), dot(eye, uSun).negate());
        const rim = back.mul(back).mul(back).mul(low).mul(float(1).sub(eye.y.max(0)));
        const nap = dot(lay, uSun.xz).mul(dot(lay, eye.xz)).mul(0.056);
        const sheen = rim.mul(shape.w.mul(0.14).add(0.04)).add(nap.mul(low));
        // Hosts supply their own lighting and skip the standalone fibre
        // pass below. Carry the same turf sample past the cache boundary
        // until its coarsest variation is lost at playing distance.
        const grainWeight = cutTexture && forHost ? float(1).sub(smoothstep(float(11), float(28), away)).mul(cutTexture) : null;
        const midGrain = grainWeight ? onlyWhere<Vec4>(grainWeight.mul(shape.w).greaterThan(0),
          () => mix(vec4(0.5), turfSample(grainAt, grainDx, grainDy), grainWeight), vec4(0.5)) : vec4(0.5);
        const detail = turfLight(xz, lay, shape.z, midGrain, mark).mul(shape.w).add(1).add(sheen);
        // Integrate the line over a pixel, with a cap at grazing angles
        // so a long footprint along the cut cannot smear it sideways.
        const pixel = min(max(length(dx), length(dy)), away.mul(uPixel).mul(2));
        // Low-frequency colour survives when individual leaves are subpixel.
        const drift = stochastic ? onlyWhere(stochastic.greaterThan(0), () => {
          const uv = (v: Vec2) => vec2(v.x.mul(0.96).add(v.y.mul(0.28)), v.y.mul(0.96).sub(v.x.mul(0.28))).div(173);
          const patch = texture(noiseTex, uv(xz)).grad(uv(dx), uv(dy));
          return dot(patch.rgb.sub(0.5), vec3(0.035, 0.055, 0.044)).mul(smoothstep(float(8), float(28), away));
        }, float(0)) : null;
        const tint = (v: Vec3) => drift ? v.mul(vec3(1).add(vec3(1.24, 1, 0.61).mul(drift))) : v;
        if (forHost) {
          // The host already supplies the mean stand colour and all of
          // the world's lighting. Return only our relative turf response.
          const m = lookup(xz);
          const k = int(min(m.species, float(MAX_SPECIES - 1)));
          const mean = mix(rootDark(k), float(1), STAND_MEAN).mul(uLook.w);
          const seam = cutLine(m, k, pixel);
          const edge = edgeLight(xz, m, seam, pixel, sun);
          const colour = standColour(k, seam);
          const pigment = tone(xz, cleanCut ? cleanCut.select(neutralTurf, colour) : colour, undefined, true).mul(mean);
          const relative = base.rgb.div(max(base.a, float(0.01)));
          const gustMul = gustLightAt(xz, k, eye, smoothstep(float(0.05), float(0.45), sun));
          const value = relative.mul(relative).div(max(pigment, vec3(0.001))).mul(grain).mul(detail).mul(roughGrain(k, grainAt, grainDx, grainDy, away)).mul(gustMul);
          const tinted = tint(value);
          return mix(vec3(1), clamp(edge ? tinted.mul(edge) : tinted, vec3(0.12), vec3(2.5)), base.a);
        }
        const wantEdges = edges && !mixed ? edges.x.add(edges.y).greaterThan(0) : null;
        const paintLine = cleanCut && wantEdges ? cleanCut.or(wantEdges) : cleanCut ?? wantEdges;
        const paint = paintLine ? onlyWhere<Vec3>(paintLine, () => {
          const m = lookup(xz);
          // At a bare edge the filtered coverage belongs to the living
          // neighbour, even if the pixel centre falls outside the turf.
          const id = m.neighbour ? m.species.lessThan(MAX_SPECIES).select(m.species, m.neighbour) : m.species;
          const k = int(min(id, float(MAX_SPECIES - 1)));
          const seam = cutLine(m, k, pixel);
          const edge = edgeLight(xz, m, seam, pixel, sun);
          const colour = cleanCut ? cleanCut.select(standColour(k, seam).div(neutralTurf), vec3(1)) : vec3(1);
          return edge ? colour.mul(edge) : colour;
        }, vec3(1)) : vec3(1);
        const dye = options.world?.tint?.(xz) ?? vec3(1);
        // Integrate a short stroke along the local lay. The stroke stays
        // anchored to the terrain even as the camera pans across a lane.
        const footprint = sweep.mul(0.38).add(1).div(2.7);
        const sample = (p: Vec2) => texture(noiseTex, p.div(2.7)).grad(dx.mul(footprint), dy.mul(footprint));
        const stroke = lay.mul(0.027);
        const a = sample(xz.sub(stroke)), b = sample(xz.add(stroke));
        const fibres = a.b.add(b.b).sub(1).mul(mix(float(0.108), float(0.064),
          smoothstep(float(0.008), float(0.038), away.mul(uPixel)).mul(sweep)));
        const rake = b.a.sub(a.a).mul(dot(lay, uSun.xz)).mul(low).mul(0.22);
        const fibre = float(1).add(fibres).add(rake);
        const clumps = livingRough ? onlyWhere(away.lessThan(46), () =>
          roughGrain(int(min(lookup(xz).species, float(MAX_SPECIES - 1))), grainAt, grainDx, grainDy, away), float(1)) : float(1);
        const courseGust = onlyWhere(uGustLight.greaterThan(0.001).and(uEffWind.z.greaterThan(0.1)).and(shape.w.lessThan(0.99)), () =>
          gustLightAt(xz, int(min(lookup(xz).species, float(MAX_SPECIES - 1))), eye, smoothstep(float(0.05), float(0.45), sun)), float(1));
        const turf = base.rgb.mul(base.rgb).mul(paint).div(max(base.a, float(0.001))).mul(grain).mul(detail).mul(dye).mul(fibre).mul(clumps).mul(courseGust);
        const turfMark = mark ? turf.mul(mix(float(1), float(TRAIL_WIPED_TINT), mark.z)) : turf;
        const hostWear = options.world?.wear?.(xz) ?? float(0);
        const wear = clamp(mark ? max(hostWear, mark.w) : hostWear, float(0), float(1)).mul(shape.w);
        const earth = options.world?.wearColor
          ? onlyWhere<Vec3>(wear.greaterThan(0), () => options.world!.wearColor!(xz, wear, uBare, dx, dy).mul(wear.mul(0.4).add(0.6)), vec3(uBare))
          : uBare;
        return mix(tint(turfMark).add(uBare.mul(float(1).sub(base.a))), earth, wear).mul(lighting);
      }, vec3(0));
      return mix(near, far, weight);
    })() as unknown as Vec3;
  };
  const groundColor = (xz: Vec2): Vec3 => courseGround(xz, false);
  const groundShade = (xz: Vec2): Vec3 => {
    uHostGround.value = 1;
    return courseGround(xz, true);
  };

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // A leaf of grass is narrow where it leaves the stem, nearly parallel-sided
  // for most of its length, and tapers only near its end: [half-width,
  // height] at each joint, then the tip. Enough joints for it to bend over in
  // a curve (a fine leaf in a field is a few pixels wide: three carry it).
  const FINE_RINGS: [number, number][] = [[0.6, 0], [1, 0.34], [0.9, 0.76]];
  // (A tuft's blade stands for several leaves, and is broad for it: but broad low down, where the leaves
  // it stands for are a mass, and drawn out fine above, where they are single tips. Broad to its top it
  // is an agave on a skyline.)
  const TUFT_RINGS: [number, number][] = [[0.62, 0], [1, 0.24], [0.66, 0.5], [0.3, 0.78]];
  /** The same outline with `joints` joints, for a leaf seen close: a specimen. */
  const fineRings = (rings: [number, number][], joints: number): [number, number][] => {
    const top = rings[rings.length - 1][1];
    return Array.from({ length: joints }, (_, i) => {
      const y = (i / (joints - 1)) * top;
      let j = 0;
      while (j < rings.length - 2 && rings[j + 1][1] <= y) j++;
      const t = (y - rings[j][1]) / (rings[j + 1][1] - rings[j][1]);
      return [rings[j][0] + (rings[j + 1][0] - rings[j][0]) * t, y];
    });
  };
  /**
   * `blades` leaves, each a strip of two vertices to a joint and two at the
   * tip (both at the middle: a point; a cut-out leaf spreads them, see
   * `leaf`). `position` is [half-width, height, which leaf]; `aSide` says
   * which edge a vertex is on.
   */
  const bladeGeometry = (blades: number, rings: [number, number][], folded = false) => {
    const all: [number, number][] = [...rings, [0, 1]];
    // A flat leaf has its two edges at each joint. A folded one has its rib there too, twice over (once
    // for each half, so each half can face its own way): `aMid` is the leaf's half-breadth at a rib
    // vertex, which is how far back the fold carries it, and 0 at an edge.
    const perRing = folded ? 4 : 2;
    const VERTS = all.length * perRing;
    const INDICES = (all.length - 1) * (folded ? 12 : 6);
    const pos = new Float32Array(blades * VERTS * 3);
    const sideOf = new Float32Array(blades * VERTS);
    const mid = new Float32Array(blades * VERTS);
    const idx = new Uint16Array(blades * INDICES);
    for (let b = 0; b < blades; b++) {
      const v0 = b * VERTS;
      all.forEach(([w, y], j) => {
        const at = v0 + j * perRing;
        if (folded) {
          pos.set([-w, y, b, 0, y, b, 0, y, b, w, y, b], at * 3);
          sideOf.set([-1, -1, 1, 1], at);
          // Even where the leaf comes to a point the head can spread. Mark its two rib vertices.
          const rib = (seedHeads || turfDetail) && w === 0 ? -1 : w;
          mid.set([0, rib, rib, 0], at);
        } else {
          pos.set([-w, y, b, w, y, b], at * 3);
          sideOf.set([-1, 1], at);
        }
      });
      for (let j = 0; j < all.length - 1; j++) {
        const a = v0 + j * perRing;
        const up = a + perRing;
        if (folded) idx.set([a, a + 1, up, a + 1, up + 1, up, a + 2, a + 3, up + 2, a + 3, up + 3, up + 2], b * INDICES + j * 12);
        else idx.set([a, a + 1, up, a + 1, up + 1, up], b * INDICES + j * 6);
      }
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aSide", new THREE.BufferAttribute(sideOf, 1));
    if (folded) geo.setAttribute("aMid", new THREE.BufferAttribute(mid, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  };

  /**
   * Where a plant grows, and (`plant`, for the ground pictures' bake) what was worked out for it when that
   * is not in the geometry's `aGrassState`, `aGrassShape` and `aGrassColor`.
   */
  interface LeafPlace { hcell: Vec2; r0: THREE.Node<"float">; xz: Vec2; plant?: { st: Vec4; sh: Vec4; col: Vec4; dead?: THREE.Node<"float">; fade?: THREE.Node<"float">; overhang?: THREE.Node<"float"> } }
  interface LeafKind {
    /** A fine single leaf, or a tuft's broad blade. */
    fine: boolean;
    /** In a field (widened with distance, taking the ground's colour far off), or a specimen drawn as it is. */
    field: boolean;
    /** The layer's range (m), for a field. */
    range: number;
    /** The layer's plants' spacing (m), for a field: how far a plant's sward shoots stray from its root. */
    spacing?: number | THREE.Node<"float">;
    /** Close layers dedicated to a ball keep their own shading. */
    lieOnly?: THREE.Node<"bool">;
    /** For a field's tufts, the square's row of 0.3 and 0.8 of its range (`makeForm`), in place of `range`. */
    kept?: Vec4;
    /** Each plant turned its own way, where there is no eye to turn towards: a picture taken from straight above. */
    spin?: boolean;
    /** Its geometry has a rib to fold along (`bladeGeometry`): the squares nearest the eye, and a specimen. */
    folded?: boolean;
    /** Decimated horizon ring (4 blades/tuft, slightly wider optical compensation): or 1 in a uniform for it, 0 not. */
    horizon?: boolean | THREE.Node<"float">;
    /** Geometry ring `y` fractions from root (`0`) to tip (`1`), for exact segment-sphere collision. */
    ringYs?: readonly number[];
    /** For a field's tufts, its square's row of four joint heights (`makeForm`), in place of `ringYs`. */
    tuftRings?: Vec4;
  }

  /**
   * One vertex of a leaf: where it is and what colour, from its plant's
   * place and what was worked out for the plant (`aGrassState`, lean x and z,
   * height, gust; `aGrassShape`, species and reach or broadening;
   * `aGrassColor`, lit colour and the ground's height). The same for a field
   * and for a specimen: a specimen is what the field draws.
   */
  const leaf = (at: LeafPlace, o: LeafKind) => {
    const { hcell, r0, xz } = at;
    const { fine } = o;
    const TOP_HALF_WIDTH = (fine ? FINE_RINGS : TUFT_RINGS).at(-1)![0];
    const st = at.plant?.st ?? (attribute("aGrassState", "vec4") as unknown as Vec4);
    const sh = at.plant?.sh ?? (attribute("aGrassShape", "vec4") as unknown as Vec4);
    const colSt = at.plant?.col ?? (attribute("aGrassColor", "vec4") as unknown as Vec4);
    const edge = attribute("aSide", "float");
    // (The fold: at a rib vertex, the half-breadth it is carried back by; the angle each half is turned through.)
    const ribMarker = o.folded ? attribute("aMid", "float") : float(0);
    const ribBack0 = seedHeads || turfDetail ? max(ribMarker, float(0)) : ribMarker;
    const onRib = step(float(1e-6), ribBack0);
    const tall = st.z;
    const k = int(sh.x.add(0.5));
    const stand = row(k, 0);
    const blade = row(k, 1);
    const form = row(k, 2);
    const habit = row(k, 3);
    const baseCol = row(k, 4);
    const tint = row(k, 5);
    const seedTint = row(k, 6);
    const picture = row(k, 7);
    const sheenAmt = baseCol.w;
    const cutout = picture.w;
    const isCut = step(float(0.5), form.x);
    const isSquare = step(float(1.5), form.x);
    const flat = uStyle.y;
    // (A stem is round: it is not folded, and has no rib to be carried back.)
    const stem = row(k, 12).y;
    const ribBack = ribBack0.mul(float(1).sub(stem));

    const root = vec3(xz.x, colSt.w, xz.y);
    // (Where the leaf is seen from: the eye, also when it is the sun that draws it, for its shadow.)
    const seenFrom = mix(cameraPosition, uCamPos, uFromSun);
    const dist = distance(root, seenFrom);
    const gPos = positionGeometry;
    const b = gPos.z;
    const ang = r0.add(b.mul(0.381966)).mul(6.2832);
    const out2 = vec2(cos(ang), sin(ang));
    const rb = hashCellInline(hcell.add(b.mul(7.3)));
    // A seed head, on the share of the stems that carry one (`seedShare`).
    const seedShare = row(k, 11).w;
    // (Not evenly: a grass flowers in patches, a clone or a run of good ground thick with heads and the next
    // few metres with hardly one, and a stand over tens of metres more or less. So the share is the stand's
    // over its whole ground, some of it twice that and some a fifth: `SEED_PATCH_M`, `SEED_DRIFT_M`.)
    const seedPatch = mix(float(0.2), float(2), smoothstep(float(0.3), float(0.7), noise(xz.div(SEED_PATCH_M).add(0.37)).g))
      .mul(mix(float(0.55), float(1.3), smoothstep(float(0.25), float(0.75), noise(xz.div(SEED_DRIFT_M).add(0.83)).b)));
    const fertile = step(hashCellInline(hcell.add(b.mul(5.9).add(41.0))), seedShare.mul(seedPatch));
    // (So too its dead leaves (`Species.dry`): more where it has stood longest unthinned and on the dry
    // crowns, which burn first, fewer in the hollows; the share is the stand's over its whole ground.)
    const deadShare = at.plant?.dead ?? deadAt(xz, tint.w, noise(xz.div(DEAD_PATCH_M).add(0.53)).r);
    const seed = form.z.mul(fertile);
    // A tuft's blades stand about its root, a mown sward's over its whole cell; none over the border.
    const footRadius = mix(float(0.02).add(rb.mul(0.16)), float(0.03).add(pow(rb, float(0.5)).mul(0.17)), isCut);
    // (Close-mown turf is not plants standing apart: it is one sward, its shoots as near each other one
    // way as another. So a mown plant's leaves stand spread over the whole of the plant's own cell, each
    // its own shoot, and not in a bunch at the cell's middle with bare ground showing round it.)
    const sward = isCut.mul(float(1).sub(smoothstep(float(SWARD_BELOW_M), float(SWARD_BELOW_M * 2), stand.x)));
    // Taller cuts used to collapse all surviving shoots onto one root.
    // Keep a spread even at reduced density, bounded on coarse grids so
    // roots stay close to their sampled height on banks and cut lines.
    const rough = cutTurf && o.field && fine ? tallCut(k) : null;
    const weave = livingRough && rough ? rough.mul(livingRough.enabled)
      .mul(float(1).sub(smoothstep(float(3.2), float(8), dist))) : null;
    const spacing = typeof o.spacing === "number" ? float(o.spacing) : o.spacing ?? float((o.range * 2) / 332);
    const spreadM = rough ? max(spacing.mul(sward), min(spacing, stand.x.mul(0.46)).mul(rough)) : spacing.mul(sward);
    const swardOut = vec2(hashCellInline(hcell.add(b.mul(4.1).add(71.0))), hashCellInline(hcell.add(b.mul(6.7).add(83.0)))).sub(0.5).mul(spreadM);
    const foot = root.add(fine ? vec3(swardOut.x, 0, swardOut.y).mul(o.field ? 1 : 0) : vec3(out2.x, 0, out2.y).mul(min(footRadius, sh.y)));
    const spinTo = hashCellInline(hcell.add(19.3)).mul(6.2832);
    const toCam = o.spin ? vec2(cos(spinTo), sin(spinTo)) : normalize(vec2(seenFrom.x.sub(foot.x), seenFrom.z.sub(foot.z)).add(1e-4));
    // Mown grass has no tip: the mower took it. A cut leaf ends in a slant,
    // its top joint level and its tip moved out over one edge; close-mown
    // turf is cut off square, each leaf the same width all the way up, so
    // the stand reads as a dense pile.
    const isTip = step(float(0.99), gPos.y);
    const isTopJoint = step(float(0.7), gPos.y).mul(float(1).sub(isTip));
    const cutSide = step(float(0.5), rb).mul(2).sub(1);
    const cutLuck = hashCellInline(hcell.add(b.mul(9.7).add(53.0)));
    const tear = clamp(row(k, 1).x.mul(mix(float(0.25), float(1.1), cutLuck)).div(max(tall, float(1e-4))), float(0.006), float(0.14));
    // (Half the leaf's breadth: the strip's vertices stand at -1 and 1 across it.)
    // (A dead leaf has dried and rolled in on itself: half as broad as it was.)
    const leafWidth = blade.x.add(rb.mul(blade.y)).mul(0.5).mul(float(1).add(uStyle.x.mul(2.5))).mul(mix(float(1), mix(float(0.5), float(1), stem), step(hashCellInline(hcell.add(b.mul(9.7).add(63.0))), deadShare)));
    // In a field a leaf is never drawn thinner than a pixel or so, or it
    // flickers in and out; and a leaf broadened for the leaves thinned out
    // about it is never broadened past a few pixels, so what is seen close,
    // or through a long lens, is the leaf at its own breadth.
    const pixel = dist.mul(uPixel);
    // Only the folded field shader sees these operations. Fade to the
    // normal profile at each plant's own adaptive handoff to flat blades.
    const close = macro && fine && o.field && o.folded ? (() => {
      const breadth = blade.x.add(blade.y.mul(0.5)).mul(float(1).add(uStyle.x.mul(2.5)));
      const limit = foldThreshold(k, r0);
      const resolved = smoothstep(limit, limit.add(4), breadth.div(max(pixel, float(1e-6))));
      const weight = resolved.mul(row(k, 20).w).mul(float(1).sub(smoothstep(float(0.45), float(1.1), dist)));
      // Wider rye curls more than fine bent. Let the fold relax near
      // the cut end. Width, rib and the two normals share this profile.
      const broad = smoothstep(float(0.0009), float(0.0021), blade.x);
      return { amount: macro.mul(weight), broad };
    })() : null;
    // Different generations of shoots share the same mower plane. Reuse
    // the leaf's stable length rank for age, so the oldest lie underneath
    // and the same arc is used by the contact solver and the shadow pass.
    const rh = hashCellInline(hcell.add(b.mul(3.1).add(17.0)));
    // Preserve the centreline and mean light across the fold threshold.
    // Fade the entire mat only when a blade starts to cover too few pixels.
    const detail = turfDetail && fine && o.field ? smoothstep(float(2.2), float(7),
      blade.x.add(blade.y.mul(0.5)).div(max(pixel, float(1e-6))))
      .mul(shortCut(k)).mul(turfDetail.x).mul(float(1).sub(smoothstep(float(0.42), float(1.05), dist))) : null;
    const mat = detail ? detail.mul(float(1).sub(smoothstep(float(0.0009), float(0.0021), blade.x).mul(0.58))) : null;
    const litter = mat ? mat.mul(float(1).sub(smoothstep(float(0.025), float(0.085), rh))) : null;
    const foldBy = uDetail.x.mul(FOLD_ANGLE);
    const curl = close ? float(1).add(close.amount.x.mul(
      close.broad.mul(0.28).add(rb.mul(0.28)).sub(gPos.y.mul(0.56)).sub(0.18))) : float(1);
    // Use the existing top joint to give both halves a bevel. The
    // duplicated rib vertices share one height, so the blade stays closed.
    const bevel = close ? tear.mul(float(1).add(close.amount.x.mul(
      gPos.x.mul(cutSide).mul(-0.32).sub(0.45).add(onRib.mul(rb).mul(0.23))))) : tear;
    // Vary the slope of the snip. Only the rib's top joint carries
    // the little notch left by a torn edge.
    const trimmed = mat ? bevel.add(mat.mul(cutLuck).mul(float(0.095).add(onRib.mul(rb).mul(0.085)))) : bevel;
    const snip = weave ? trimmed.add(weave.mul(cutLuck).mul(rb.mul(0.045).add(onRib.mul(0.025)))) : trimmed;
    const gy = mix(mix(gPos.y, mix(gPos.y, mix(float(1).sub(snip), float(0.88), isSquare), isTopJoint), isCut), gPos.y, cutout);
    // Looking down shortens the projected arc. A subpixel leaf that also loses
    // half its samples to alpha-to-coverage leaves the soil visible through the stand.
    const overhead = softLod && o.field && fine
      ? smoothstep(float(0.4), float(0.88), abs(seenFrom.y.sub(root.y)).div(max(dist, float(1e-6)))).mul(float(1).sub(isCut))
      : null;
    const seen = max(leafWidth, pixel.mul(overhead ? overhead.mul(0.22).add(0.6) : 0.6));
    const minHalf = mix(uTransTuftB.y.mul(0.5), uTransTuftB.y.mul(0.95), smoothstep(float(4), float(22), dist));
    const nearTaper = mix(float(0.55), float(1), clamp(dist.div(max(uLeafReach, float(0.5))), float(0), float(1)));
    // (As tufts were always drawn: the species' leaf times `tuftWidthScale`, never under `tuftMinWidth`, widened for
    // those thinned out about it up to `tuftWidenMax`. With the defaults, 3.1, 5.5 mm and 3, a thin-leaved rough's
    // tufts cover their ground as a stand does; narrower, the ground shows between them and the rough reads flat.)
    const classicTuftW = max(leafWidth.mul(uTransTuftB.x), uTransTuftB.y).mul(nearTaper).mul(float(1).add(dist.mul(0.09))).mul(min(float(1).div(tuftKept(dist, o.kept ?? o.range)), uTransTuftB.z));
    const horizonWider = typeof o.horizon === "object" ? o.horizon.greaterThan(0.5).select(float(1.33), float(1)) : o.horizon ? 1.33 : 1;
    const ownTuftW = max(leafWidth.mul(uTransTuftB.x.mul(horizonWider)), minHalf).mul(nearTaper).mul(min(float(1).div(tuftKept(dist, o.kept ?? o.range).sqrt()), uTransTuftB.z));
    const featheredTuftW = max(ownTuftW, pixel.mul(0.62));
    // The two rings already exchange plants in the handoff. Keep the nearer
    // ring at its original width until each tuft fades, even with the horizon on.
    const featherShare = softLod && typeof o.horizon === "object"
      ? o.horizon : uDistCull.w.mul(smoothstep(uTransTuftC.z.mul(0.5), uTransTuftC.z, dist));
    const tuftWidth = mix(classicTuftW, featheredTuftW, featherShare);
    // A compensating tuft in a sparse stand can otherwise grow centimetres
    // wide. Match the last fine leaves at the handoff, then approach one pixel.
    // Only cap the extra width, never the species' own blade or a round stem.
    const fieldLeaf = softLod && o.field ? float(1).sub(isCut).mul(float(1).sub(stem)) : null;
    const wildTuft = !fine ? fieldLeaf : null;
    const halfPixels = mix(float(1.05), float(0.54), smoothstep(float(6), float(16), dist));
    const tuftW = wildTuft ? mix(tuftWidth, min(tuftWidth, max(leafWidth, pixel.mul(halfPixels))), wildTuft) : tuftWidth;
    const fineLimit = float(1.15).add(uTransLeafB.x.mul(0.4));
    const fineMaxPx = pixel.mul(fieldLeaf ? mix(fineLimit, float(1.15), fieldLeaf) : fineLimit);
    const fade = at.plant?.fade;
    // The bench has no ground picture to fill gaps between fine leaves. Keep
    // the widest joint at least 1.6 pixels across. Leave the ground bake alone.
    const specimen = softLod && fine && !o.field && !o.spin;
    const fullWidth = !o.field
      ? specimen ? max(leafWidth, pixel.mul(0.8)) : leafWidth.mul(fine ? float(1) : uTransTuftB.x)
      : fine
        ? min(seen.mul(float(1).add(sh.y)), max(seen, fineMaxPx))
        : tuftW;
    const cut = cutTurf && fine && o.field ? shortCut(k) : null;
    // Let a cut end narrow a little as the blade unfurls. The last
    // joint still has a cut edge, even on a three-millimetre leaf.
    const envelope = fade ? fullWidth.mul(fade) : fullWidth;
    const bladeWidth = cut ? envelope.mul(float(1).sub(cut.mul(gy).mul(0.19))) : envelope;
    // Overlapping mown blades at the same opacity can all write the same
    // MSAA samples, leaving sky visible through an entire ridge of rough.
    // Put the second half of the fade into width instead, even above the
    // height limit for short-turf shading.
    const solid = cut ? row(k, 20).w : null;
    // Keep the rough's pixel-width floor for silhouettes. Only narrow
    // to the subpixel share on short turf with a filtered ground layer.
    const subpixel = cut ? mix(float(1), clamp(leafWidth.div(seen), float(0.5), float(1)), cut) : null;
    const taper = solid && subpixel ? mix(float(1), subpixel.mul(fade ?? 1), solid) : null;
    const span = taper ? bladeWidth.mul(taper) : bladeWidth;
    const profiled = close ? span.mul(float(1).sub(close.amount.x.mul(gPos.y)
      .mul(close.broad.mul(0.14).add(0.04)).mul(rb.mul(0.7).add(0.65)))) : span;
    const width = mat && litter ? profiled.mul(float(1).sub(mat.mul(rb.mul(0.17).add(0.18))).sub(litter.mul(0.34))) : profiled;
    // A mown leaf is not as long as the grass is tall: it grew to its own length, some well past the
    // mower's height and some not up to it, and the mower took off whatever stood above. So it is drawn
    // at its own length and only as far along as where it crosses that height (see `cutAt`): the stand
    // has a level top of cut ends, with the shorter leaves' own tips below it.
    const mown = max(isCut, isSquare);
    // The leaf arches: upright at the root, bending over more and more towards the tip.
    const spread = fine ? float(0.2).add(rb.mul(0.42)) : float(0.25).add(rb.mul(0.3));
    const fan = rough ? spread.add(rough.mul(rb.mul(0.31).add(0.08))) : spread;
    const outward = (cut ? fan.add(cut.mul(0.34)) : fan).mul(blade.z);
    // At green height many tips run across neighbouring shoots. Give
    // individual leaves their own reach before clipping them to the cut.
    const reachOut = mat ? outward.add(mat.mul(float(1.06).sub(rh.mul(0.51)).add(rb.sub(0.5).mul(0.22)))) : outward;
    // The plant carries the local lay. Younger leaves cross it while
    // older leaves curl sideways and settle into the layer below.
    const spreadOut = weave ? reachOut.add(weave.mul(float(0.59).sub(rh.mul(0.50)).sub(uWet.mul(0.1)))) : reachOut;
    const naturalLean = vec2(st.x, st.y).add(out2.mul(spreadOut));
    const packed = at.plant?.overhang;
    const zLean = packed ? round(packed.div(256)) : null;
    const lean0 = packed && zLean ? naturalLean.add(vec2(packed.sub(zLean.mul(256)), zLean)
      .mul(smoothstep(float(0.22), float(0.92), rb).mul(1 / 128))) : naturalLean;
    const capped = row(k, 19).w;
    const capY = stand.x.mul(capped);
    // (A dead leaf is an old one: the plant's lowest, down in the stand under the live ones, not up among their tips.)
    // (A dead stem is last year's, and stands as tall as this year's.)
    const oldLeaf = mix(float(1), mix(float(DEAD_LEAF_TALL), float(1), stem), step(hashCellInline(hcell.add(b.mul(9.7).add(63.0))), deadShare));
    // (Where only some stems are in seed, those stand a fifth over the leaves, as a flowering stem does.)
    const seedStalkRaw = mix(float(1), float(SEED_STALK_TALL), fertile.mul(step(float(1e-3), form.z)).mul(float(1).sub(step(float(0.999), seedShare))));
    const seedStalk = mix(seedStalkRaw, float(1), capped);
    // Compensate curved arc length for rough stands (`>= 2.6 cm`, untouched on greens/fairways `< 1.5 cm` and in Specimen/bakeGround)
    // so arching rough stands reach `Species.height` cleanly without drowning under curved arc-length foreshortening.
    const roughLeaf =
      o.field && fine
        ? smoothstep(float(0.015), float(0.026), stand.x)
            .mul(float(1).sub(smoothstep(float(0.17), float(0.26), stand.x)))
            .mul(float(1).sub(stem))
            .mul(float(1).sub(smoothstep(uLeafReach.mul(0.55), uLeafReach.mul(0.9), dist)))
        : float(0);
    const leanMag0 = max(length(lean0), float(1e-4));
    const bend0 = clamp(leanMag0.mul(float(1.6).add(blade.w.mul(0.4))), float(1e-3), float(2.6));
    // (For a field's tufts, `tuftRings`: the far square's and the horizon's have joints at other heights, and one shader.)
    const peakRings = o.tuftRings ? [o.tuftRings.x, o.tuftRings.y, o.tuftRings.z, o.tuftRings.w] : (o.ringYs ?? (o.folded ? [0, 0.19, 0.38, 0.57, 0.76, 1] : [0, 0.34, 0.76, 1])).filter((u) => u > 0);
    const peakSin = (ang: THREE.Node<"float">): THREE.Node<"float"> => {
      let peak = sin(ang.mul(peakRings[0]));
      for (let i = 1; i < peakRings.length; i++) peak = max(peak, sin(ang.mul(peakRings[i])));
      return peak;
    };
    const archLift = bend0.div(sin(min(bend0, float(1.48))));
    const archLiftCap = bend0.div(max(peakSin(bend0), float(1e-4)));
    const softCapNode = (raw: THREE.Node<"float">, ceiling: THREE.Node<"float">, spread: THREE.Node<"float">): THREE.Node<"float"> => {
      const span = clamp(max(spread, float(0.15)).mul(0.16), float(0.025), float(0.1));
      const knee = float(1).sub(span);
      const r = raw.div(max(ceiling, float(1e-5)));
      return r.lessThanEqual(knee).select(raw, ceiling.mul(float(1).sub(span.mul(exp(knee.sub(r).div(span))))));
    };
    const topBias = sqrt(max(rh, float(0)));
    const roughCut = o.field && fine ? smoothstep(float(0.015), float(0.026), tall).mul(roughLeaf) : float(0);
    const cutTallUncapped = tall.mul(mix(float(1), float(0.96).add(rh.mul(float(0.18).add(stand.y.mul(0.45)))), roughCut));
    const cutCapped = softCapNode(tall.mul(float(0.98).add(topBias.mul(float(0.1).add(stand.y.mul(0.25))))), stand.x, stand.y);
    const cutTall = mix(cutTallUncapped, cutCapped, capped);
    const unmownUncapped = tall.mul(mix(float(1).sub(stand.y.mul(0.5)).add(rh.mul(stand.y)), float(1).sub(stand.y.mul(0.35)).add(rh.mul(stand.y.mul(0.75))).mul(archLift), roughLeaf));
    const unmownCrest = softCapNode(tall.mul(float(1).sub(stand.y.mul(0.16)).add(topBias.mul(stand.y.mul(0.32)))), stand.x, stand.y);
    const unmownCapped = unmownCrest.mul(mix(archLiftCap, float(1), stem));
    const unmownTall = mix(unmownUncapped, unmownCapped, capped);
    const mownUncapped = tall.mul(mix(float(0.85).add(rh.mul(0.95)), archLift.mul(float(1.06).add(rh.mul(0.85))), roughLeaf));
    const mownCapped = max(min(tall, stand.x).mul(archLiftCap).mul(float(1.06).add(rh.mul(0.85))), cutCapped.mul(archLiftCap));
    const mownTall = mix(mownUncapped, mownCapped, capped);
    const live = mat && litter ? mownTall.mul(float(1).add(mat.mul(0.16)).sub(litter.mul(0.28))) : mownTall;
    // A fraction of low, arching leaves never met the mower. Keep
    // their whole arc, including the descending part beyond the crest.
    const bent = weave ? weave.mul(float(1).sub(smoothstep(float(0.18), float(0.72), rh))) : null;
    const arc = bent ? mix(live, cutTall.mul(archLift).mul(rh.mul(0.52).add(0.66).sub(uWet.mul(0.09))), bent) : live;
    const bladeTall = mix(unmownTall, arc, mown).mul(oldLeaf).mul(seedStalk);
    // (A stem in flower: its strip is broader by `FLOWER_OUT`, for the tuft to be drawn on. See `leafMaterial`.)
    const stemPixels = o.field ? leafWidth.mul(2).div(max(pixel, float(1e-6))) : float(40);
    const inFlowerBase = fine ? step(hashCellInline(hcell.add(b.mul(15.1).add(37.0))), row(k, 12).z).mul(stem).mul(smoothstep(float(FLOWER_FROM_PX), float(FLOWER_FROM_PX * 2), stemPixels)).mul(float(1).sub(uFromSun)) : float(0);
    // (The root is sunk a little so no leaf floats on a slope: kept shallow on close rough so blades stand at their true height.)
    const shallow = max(roughLeaf, capped);
    const sink0 = mix(min(float(0.03), bladeTall.mul(0.4)), min(float(0.004), bladeTall.mul(0.12)), cut ? max(shallow, cut) : shallow);
    // A fine plant has three leaves, and more the denser its species is above
    // 1: as many as its density times three, the odd leaf on some plants and
    // not on others. The leaves it has no use for are not drawn.
    const spare = fine ? float(1).sub(step(b.add(hashCellInline(hcell.add(77.7))), max(stand.z, float(1)).mul(PLANT_LEAVES))) : float(0);
    // In a wind no leaf is still, and none only leans: each swings in a small figure of eight, the
    // swing running up the leaf a little late towards its tip, more in a wind and less for a stiff grass.
    const swingWave = dot(xz, vec2(uWind.x, uWind.y)).mul(-6.2832 / SWING_WAVE_M).add(sin(xz.x.mul(1.7).add(xz.y.mul(0.9))).mul(1.3)).add(sin(xz.y.mul(2.1).sub(xz.x.mul(0.6))).mul(1.1));
    const swingBase = uPhase.x.add(swingWave).add(hashCellInline(hcell.add(b.mul(5.3).add(41.0))).sub(0.5).mul(SWING_OWN_RAD * 2));
    // (Only grass long enough to swing, and leaves near a sphere in `setThings` are held still along their leaning arc.)
    const swingByBase = smoothstep(float(SWING_FROM_M), float(SWING_FULL_M), row(k, 0).x).mul(float(1).sub(row(k, 2).w.mul(0.75))).mul(smoothstep(float(0), float(1.5), uWind.z).mul(0.014).add(min(uWind.z.div(8), float(1.5)).mul(0.034)));

    const snipped = mix(float(1), asin(clamp(cutTall.mul(bend0).div(max(bladeTall, float(1e-5))), float(0), float(1))).div(bend0), mown);
    const unbentCutAt = bent ? mix(snipped, float(1), bent) : snipped;
    const tilt0 = clamp(leanMag0.mul(STEM_TILT), float(0), float(1.2));
    const unbentMaxUp = mix(peakSin(bend0.mul(unbentCutAt)).div(bend0), cos(tilt0), stem);
    const unbentCrestY = bladeTall.mul(unbentMaxUp);

    // (A function of the shader's own, written out once and called wherever the things' code needs a point of the
    // leaf: as an expression it was written out again at every one of those places, a score of them.)
    const spineFn = Fn(([footP, lean0P, swingBaseP, swingByP, bladeTallP, sink0P, droopP, cutAtP, stemP, s, addLeanP, crestCapP]: [
      Vec3,
      Vec2,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      Vec2,
      THREE.Node<"float">,
    ]): Vec3 => {
      const sw = swingBaseP.sub(s.mul(1.4));
      const lVec = (o.spin ? lean0P : lean0P.add(vec2(sin(sw), sin(sw.mul(2)).mul(0.5)).mul(swingByP))).add(addLeanP);
      const lBy = max(length(lVec), float(1e-4));
      const lTo = lVec.div(lBy);
      const bAll = clamp(lBy.mul(float(1.6).add(droopP.mul(0.4))), float(1e-3), float(2.6));
      const bHere = bAll.mul(s).mul(cutAtP);
      const tBy = clamp(lBy.mul(STEM_TILT), float(0), float(1.2));
      const maxUp = mix(peakSin(bAll.mul(cutAtP)).div(bAll), cos(tBy), stemP);
      const effBladeTall = crestCapP.greaterThan(1e-5).select(min(bladeTallP, crestCapP.div(max(maxUp, float(1e-4)))), bladeTallP);
      const gOut = mix(float(1).sub(cos(bHere)).div(bAll), sin(tBy).mul(s), stemP);
      const gUp = mix(sin(bHere).div(bAll), cos(tBy).mul(s), stemP);
      const reach = effBladeTall.mul(gOut);
      const rawSpineY = footP.y.add(effBladeTall.mul(gUp)).sub(sink0P.mul(float(1).sub(s)));
      const spineY = crestCapP.greaterThan(1e-5).select(min(rawSpineY, footP.y.add(crestCapP)), rawSpineY);
      return vec3(footP.x.add(lTo.x.mul(reach)), spineY, footP.z.add(lTo.y.mul(reach)));
    }, {
      name: o.spin ? "grassSpineSpun" : "grassSpine",
      type: "vec3",
      inputs: [
        { name: "foot", type: "vec3" },
        { name: "lean0", type: "vec2" },
        { name: "swingBase", type: "float" },
        { name: "swingBy", type: "float" },
        { name: "bladeTall", type: "float" },
        { name: "sink0", type: "float" },
        { name: "droop", type: "float" },
        { name: "cutAt", type: "float" },
        { name: "stem", type: "float" },
        { name: "s", type: "float" },
        { name: "addLean", type: "vec2" },
        { name: "crestCap", type: "float" },
      ],
    });
    const spineWith = (...args: THREE.Node[]): Vec3 => (spineFn as unknown as (...a: THREE.Node[]) => Vec3)(...args);

    type FNode = THREE.Node<"float">;
    // Grow the final segment into a fan only where the head can be resolved. Keep the
    // original pointed tip in the distance, on mown grass and on user-painted leaves.
    const headData = seedHeads && fine && !o.spin ? row(k, 20) : null;
    const halfHead = headData ? (() => {
      const breadth = min(min(stand.x.mul(headData.y), tall.mul(0.15)), float(0.048)).mul(rb.mul(0.4).add(0.8));
      // Open explicit seed-head silhouettes from standing distance (3.2–8.5 px) while keeping
      // unshaped fertile shoots closed until close range so blades never swell into blunt paddles.
      const hasShape = headData.x.greaterThanEqual(0);
      const loPx = pick(hasShape, float(3.2), float(10));
      const hiPx = pick(hasShape, float(8.5), float(22));
      const open = o.field
        ? smoothstep(loPx, hiPx, breadth.div(max(pixel, float(1e-6)))).mul(smoothstep(float(0.68), float(0.92), rh))
        : float(1);
      const plainLeaf = picture.x.lessThan(0).and(mownRow(k).lessThan(0.5)).and(stem.lessThan(0.5)).and(seedShare.greaterThan(0));
      return pick(plainLeaf, breadth.mul(0.5).mul(open).mul(seed).mul(fade ?? 1), float(0));
    })() : null;
    const thingAdj = o.field && fine
      ? Fn(
          ([footP, lean0P, swingBaseP, swingByBaseP, tallP, bladeTallP, sink0P, droopP, cutAtP, stemP, spareP, mownTopUP, mownMaskP, bladePadP, camPosP, rbP, fromSunP, capYP, unbentCrestYP]: [
            Vec3,
            Vec2,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            FNode,
            Vec3,
            FNode,
            FNode,
            FNode,
            FNode,
          ]) => {
            const addLean = vec2(0, 0).toVar();
            const thingCut = float(1).toVar();
            const freeKeep = float(1).toVar();
            const ringList = o.ringYs ?? [...FINE_RINGS.map((r) => r[1]), 1];
            const bCentre = vec3(uThingsBound.x, uThingsBound.y, uThingsBound.z);
            const maxLean = length(lean0P).add(swingByBaseP.mul(1.2));
            const maxHoriz = bladeTallP.mul(min(float(1), maxLean.mul(float(0.88).add(droopP.mul(0.24)))));
            const limXZ = uThingsBound.w.add(bladePadP).mul(1.18).add(maxHoriz).add(0.015);
            const dFootXZ = vec2(footP.x.sub(bCentre.x), footP.z.sub(bCentre.z));
            const nearSphereBound = dot(dFootXZ, dFootXZ)
              .lessThan(limXZ.mul(limXZ))
              .and(footP.y.sub(bCentre.y).lessThan(uThingsBound.w.add(bladePadP).add(0.04)))
              .and(footP.y.add(bladeTallP).sub(bCentre.y).greaterThan(uThingsBound.w.add(bladePadP).add(0.03).negate()));
            const bToCamXZ = vec2(camPosP.x.sub(bCentre.x), camPosP.z.sub(bCentre.z));
            const bEyeFlat = max(length(bToCamXZ), float(1e-4));
            const bDirXZ = bToCamXZ.div(bEyeFlat);
            const relFootB = vec2(footP.x.sub(bCentre.x), footP.z.sub(bCentre.z));
            const tipEstB = relFootB.add(lean0P.mul(bladeTallP.mul(0.75)));
            const alongB0 = dot(relFootB, bDirXZ);
            const alongB1 = dot(tipEstB, bDirXZ);
            const asideB0 = relFootB.x.mul(bDirXZ.y).sub(relFootB.y.mul(bDirXZ.x));
            const asideB1 = tipEstB.x.mul(bDirXZ.y).sub(tipEstB.y.mul(bDirXZ.x));
            const boundW = uThingsBound.w.add(bladePadP.mul(1.5)).add(THING_SIGHT_PART_PAD_M);
            const straddlesB = asideB0.mul(asideB1).lessThanEqual(0);
            const closeAsideB = min(abs(asideB0), abs(asideB1)).lessThan(boundW).or(straddlesB);
            const inSightBound = uThingsKeepSeen
              .greaterThan(0.5)
              .and(max(alongB0, alongB1).greaterThan(uThingsBound.w.add(0.02).negate()))
              .and(min(alongB0, alongB1).lessThan(bEyeFlat.add(0.02)))
              .and(closeAsideB);
            const nearBound = nearSphereBound.or(inSightBound);
            If(fromSunP.lessThan(0.5).and(uThingCount.greaterThan(0.5)).and(uThingsBound.w.greaterThan(1e-5)).and(tallP.greaterThan(1e-4)).and(spareP.lessThan(0.5)).and(nearBound), () => {
              const swingByLocal = swingByBaseP.mul(freeKeep).toVar();
              const spineP = (s: FNode, addP: Vec2, capP: FNode) =>
                spineWith(footP, lean0P, swingBaseP, swingByLocal, bladeTallP, sink0P, droopP, cutAtP, stemP, s, addP, capP);
              // (The leaf's rings, as a loop walks them: their heights in an array the loop reads, a ring's place
              // along the leaf (`ringU`), and `alongRings`, which gives each piece between two rings to `body` with
              // its ends. Written out once in the shader, not once to each piece.)
              const ringYs = array(ringList.map((y) => float(y))).toVar();
              const lastPiece = ringList.length - 2;
              const ringU = (j: Int, curCut: FNode) => {
                const y = (ringYs as unknown as { element(i: Int): FNode }).element(j);
                return j.equal(int(lastPiece)).select(mix(y, mownTopUP, mownMaskP), y).mul(curCut);
              };
              const alongRings = (curCut: FNode, at: (u: FNode) => Vec3, body: (a: Vec3, b: Vec3, uA: FNode, uB: FNode, j: Int) => void, name = "ring") => {
                const uA = ringU(int(0), curCut).toVar();
                const pA = at(uA).toVar();
                namedLoop(int(lastPiece + 1), name, (j) => {
                  const uB = ringU(j.add(1), curCut).toVar();
                  const pB = at(uB).toVar();
                  body(pA, pB, uA, uB, j);
                  pA.assign(pB);
                  uA.assign(uB);
                });
              };
              const crestCapVar = capYP.toVar();
              const trimSpheresPass = (padExtra: number) => {
                const curCut = thingCut.toVar();
                eachThing((i) => {
                  If(float(i).lessThan(uThingCount), () => {
                    const c = thingAt(i);
                    const r = c.w;
                    const cVec = vec3(c.x, c.y, c.z);
                    const R = r.add(bladePadP).add(padExtra);
                    const toC3 = footP.sub(cVec);
                    const limC = bladeTallP.mul(curCut).add(R).add(0.04);
                    If(r.greaterThan(1e-5).and(dot(toC3, toC3).lessThan(limC.mul(limC))), () => {
                      alongRings(curCut, (u) => spineP(u, addLean, crestCapVar), (a, b, uA, uB) => {
                        thingCut.assign(min(thingCut, segmentSphereCutNode(a, b, cVec, R, uA, uB)));
                      });
                    });
                  });
                });
              };

              If(nearSphereBound, () => {
                freeKeep.assign(
                  min(
                    freeOfThings(footP.add(vec3(0, tallP.mul(0.5), 0))),
                    freeOfThings(footP.add(vec3(lean0P.x.mul(0.35), float(0.5), lean0P.y.mul(0.35)).mul(bladeTallP))),
                  ),
                );
                swingByLocal.assign(swingByBaseP.mul(freeKeep));
              });
              // (The tip of the leaf as it stands, before the things move it.)
              const coarseTip = spineP(float(COARSE_RING_US[COARSE_RING_US.length - 1]), vec2(0, 0), capYP).toVar();
              const stageAdd = vec2(0, 0).toVar();
              const maxPartHit = float(0).toVar();
              const pushAway = vec2(0, 0).toVar();

              // Stage 1b: gently part tall blades outward from any active keepSeen sight corridor.
              If(inSightBound, () => {
                eachThing((i) => {
                  If(float(i).lessThan(uThingCount), () => {
                    const c = thingAt(i);
                    const r = c.w;
                    const share = clamp(thingHow(i).y, float(0), float(1));
                    If(r.greaterThan(1e-5).and(share.greaterThan(1e-4)).and(footP.y.sub(c.y).lessThanEqual(bladeTallP.add(r))), () => {
                      const cVec = vec3(c.x, c.y, c.z);
                      const toEye = camPosP.sub(cVec);
                      const d = max(length(toEye), float(1e-4));
                      const eyeFlat = max(length(vec2(toEye.x, toEye.z)), float(1e-4));
                      const dirXZ = vec2(toEye.x, toEye.z).div(eyeFlat);
                      const fwd3 = toEye.negate().div(d);
                      const right3 = vec3(dirXZ.y.negate(), float(0), dirXZ.x);
                      const up3 = vec3(dirXZ.x.negate().mul(toEye.y.div(d)), eyeFlat.div(d), dirXZ.y.negate().mul(toEye.y.div(d)));
                      const rProj = r.mul(d).div(sqrt(max(d.mul(d).sub(r.mul(r)), float(1e-6))));
                      const shareEff = clamp(share.add(sin(share.mul(Math.PI * 2)).mul(0.038)), float(0), float(1));
                      const tipLift = float(1).sub(smoothstep(float(0.9), float(1), share)).mul(float(THING_SIGHT_TIP_LIFT_M).add(rbP.sub(0.5).mul(0.002)));
                      const yLine = float(1).sub(shareEff.mul(2)).mul(rProj).add(tipLift);
                      const nSight = up3.sub(fwd3.mul(yLine.div(d)));

                      const rFoot = footP.sub(camPosP);
                      const zeta = dot(rFoot, fwd3);
                      const xRoot = dot(rFoot, right3);
                      const tip = coarseTip;
                      const hTip = dot(tip.sub(camPosP), nSight);
                      const wCore = rProj.mul(zeta.div(d)).add(bladePadP).add(THING_SIGHT_WINDOW_PAD_M);
                      const shoulderW = clamp(float(0.018).add(max(float(0), hTip).mul(0.48)), float(0.018), float(0.16));
                      const partAmt = float(1)
                        .sub(smoothstep(wCore.mul(0.4), wCore.add(shoulderW), abs(xRoot)))
                        .mul(smoothstep(float(0), float(0.035), hTip))
                        .mul(smoothstep(float(0.01), float(0.06), zeta))
                        .mul(float(1).sub(smoothstep(d.add(r.mul(0.15)), d.add(r.mul(0.65)), zeta)));
                      If(partAmt.greaterThan(1e-4), () => {
                        const sideByRoot = step(float(0), xRoot).mul(2).sub(1);
                        const sideByJitter = step(float(0.5), rbP).mul(2).sub(1);
                        const outSign = abs(xRoot).greaterThan(0.002).select(sideByRoot, sideByJitter);
                        const outDir = vec2(right3.x, right3.z).mul(outSign);
                        const desiredOut = partAmt.mul(clamp(float(0.55).add(max(float(0), hTip).mul(2.4)), float(0.55), float(1.45)));
                        const curOut = dot(lean0P.add(stageAdd), outDir);
                        const needOut = max(float(0), desiredOut.sub(max(float(0), curOut)));
                        stageAdd.addAssign(outDir.mul(needOut));
                        maxPartHit.assign(max(maxPartHit, partAmt));
                        pushAway.addAssign(outDir.mul(partAmt));
                      });
                    });
                  });
                });
              });


              If(maxPartHit.greaterThan(1e-4), () => {
                const origMag = length(lean0P);
                const cand = lean0P.add(stageAdd).toVar();
                const candMag = length(cand);
                const minMag = origMag.mul(float(1).add(maxPartHit.mul(0.08)));
                const lowMax = max(origMag, float(0.78));
                const highMax = max(origMag.mul(float(1).add(maxPartHit.mul(0.16))), float(1.45));
                const maxMag = mix(lowMax, highMax, maxPartHit);
                If(candMag.lessThan(minMag).and(minMag.greaterThan(1e-5)), () => {
                  const pushMag = length(pushAway);
                  const fallback = pushMag.greaterThan(1e-5).select(pushAway.div(max(pushMag, float(1e-5))), vec2(1, 0));
                  const pushDir = candMag.greaterThan(1e-4).select(cand.div(max(candMag, float(1e-4))), fallback);
                  cand.assign(pushDir.mul(minMag));
                }).ElseIf(candMag.greaterThan(maxMag).and(candMag.greaterThan(1e-5)), () => {
                  cand.assign(cand.mul(maxMag.div(candMag)));
                });
                stageAdd.assign(cand.sub(lean0P));
              });

              // Stage 1a: contact, as turf takes a ball resting in it. A leaf that would enter a sphere leans against
              // it instead: it gives up its lean towards the sphere until it only touches it (t up to 1), and if it
              // still crosses it (rooted under its overhang) it is pressed outward as well (t past 1), by the least
              // that keeps it out, found by halving. Along the leaf's own rings, so it touches the sphere as drawn.
              If(nearSphereBound, () => {
                const pressCrest = capYP.greaterThan(1e-5).select(min(unbentCrestYP, capYP), unbentCrestYP);
                const blocks = (addP: Vec2, capP: FNode, cVec: Vec3, R: FNode) => {
                  const hit = bool(false).toVar();
                  alongRings(float(1), (u) => spineP(u, addP, capP), (a, b) => {
                    hit.assign(hit.or(segmentSphereHitNode(a, b, cVec, R)));
                  }, "pressRing");
                  return hit;
                };
                // (Against the sphere whose surface its root is nearest: a leaf is near two balls hardly ever, and
                // the halving is done once, not once for each of `MAX_THINGS`, for the shader's sake.)
                const best = vec4(0, -9999, 0, 0).toVar();
                const bestGap = float(1e9).toVar();
                eachThing((i) => {
                  const c = thingAt(i);
                  const gap = length(footP.sub(vec3(c.x, c.y, c.z))).sub(c.w);
                  const take = float(i).lessThan(uThingCount).and(c.w.greaterThan(1e-5)).and(gap.lessThan(bestGap));
                  best.assign(take.select(c, best));
                  bestGap.assign(take.select(gap, bestGap));
                });
                const r = best.w;
                const cVec = vec3(best.x, best.y, best.z);
                const R = r.add(bladePadP);
                const limC = bladeTallP.add(R).add(0.04);
                const capNow = dot(stageAdd, stageAdd).greaterThan(1e-10).select(pressCrest, capYP);
                If(r.greaterThan(1e-5).and(bestGap.add(r).lessThan(limC)), () => {
                  const base = lean0P.add(stageAdd).toVar();
                  const rel = vec2(footP.x.sub(best.x), footP.z.sub(best.z));
                  const dXZ = length(rel);
                  const baseMag = length(base);
                  const byLean = baseMag.greaterThan(1e-4).select(base.div(max(baseMag, float(1e-4))), vec2(1, 0));
                  const out = dXZ.greaterThan(1e-4).select(rel.div(max(dXZ, float(1e-4))), byLean).toVar();
                  const radIn = max(float(0), dot(base, out).negate()).toVar();
                  const pushAt = (t: FNode): FNode => radIn.mul(min(t, float(1))).add(max(float(0), t.sub(1)).mul(THING_PRESS_OUT));
                  const lo = float(0).toVar();
                  const hi = float(2).toVar();
                  // (The leaf as it is first, t = 0: clear of the sphere, it is left as it is. Then the halving. One
                  // test in the shader, run in a loop, keeps it small.)
                  Loop(THING_PRESS_STEPS + 1, ({ i }: { i: THREE.Node<"int"> }) => {
                    const first = i.equal(int(0));
                    const mid = first.select(float(0), lo.add(hi).mul(0.5)).toVar();
                    const blocked = blocks(stageAdd.add(out.mul(pushAt(mid))), first.select(capNow, pressCrest), cVec, R).toVar();
                    If(first.and(blocked.not()), () => {
                      hi.assign(0);
                      Break();
                    });
                    lo.assign(blocked.select(mid, lo));
                    hi.assign(blocked.select(hi, mid));
                  });
                  stageAdd.addAssign(out.mul(pushAt(hi)));
                });
              });

              const addLen = length(stageAdd);
              addLean.assign(addLen.greaterThan(THING_MAX_DEFLECT).select(stageAdd.mul(float(THING_MAX_DEFLECT).div(max(addLen, float(1e-5)))), stageAdd));
              const deflected = dot(addLean, addLean).greaterThan(1e-10);
              crestCapVar.assign(
                capYP.greaterThan(1e-5).select(deflected.select(min(unbentCrestYP, capYP), capYP), deflected.select(unbentCrestYP, float(0))),
              );

              // Stage 2 Pass 1: sphere contact after Stage 1 deflection & parting.
              If(nearSphereBound, () => trimSpheresPass(0));

              // Stage 3: single-pass perspective keepSeen sight-wedge trimming with soft shoulder.
              If(inSightBound, () => {
                // (The share of a piece of the leaf, `lo` to `hi`, on the inner side of a plane whose distances from
                // its ends are `f0`, `f1`. Kept in variables from one plane to the next: as expressions, each plane's
                // took in the last one's twice over, and six planes wrote the first out 64 times.)
                const clipSlab = (f0: FNode, f1: FNode, lo: FNode, hi: FNode) => {
                  const bothNeg = f0.lessThan(0).and(f1.lessThan(0));
                  const enter = f0.lessThan(0).and(f1.greaterThanEqual(0));
                  const exit = f0.greaterThanEqual(0).and(f1.lessThan(0));
                  const tEnter = clamp(f0.negate().div(max(f1.sub(f0), float(1e-9))), float(0), float(1));
                  const tExit = clamp(f0.div(max(f0.sub(f1), float(1e-9))), float(0), float(1));
                  const nextLo = bothNeg.select(float(2), enter.select(max(lo, tEnter), lo)).toVar();
                  const nextHi = bothNeg.select(float(-1), exit.select(min(hi, tExit), hi)).toVar();
                  lo.assign(nextLo);
                  hi.assign(nextHi);
                };
                const curCut = thingCut.toVar();
                const effLean = lean0P.add(addLean);
                eachThing((i) => {
                  If(float(i).lessThan(uThingCount), () => {
                    const c = thingAt(i);
                    const r = c.w;
                    const share = clamp(thingHow(i).y, float(0), float(1));
                    const cVec = vec3(c.x, c.y, c.z);
                    const toCamXZ = vec2(camPosP.x.sub(c.x), camPosP.z.sub(c.z));
                    const eyeFlatC = max(length(toCamXZ), float(1e-4));
                    const dirXZC = toCamXZ.div(eyeFlatC);
                    const relFootC = vec2(footP.x.sub(c.x), footP.z.sub(c.z));
                    const tipEstC = relFootC.add(effLean.mul(bladeTallP.mul(0.75)));
                    const alongC0 = dot(relFootC, dirXZC);
                    const alongC1 = dot(tipEstC, dirXZC);
                    const asideC0 = relFootC.x.mul(dirXZC.y).sub(relFootC.y.mul(dirXZC.x));
                    const asideC1 = tipEstC.x.mul(dirXZC.y).sub(tipEstC.y.mul(dirXZC.x));
                    const bandW = r.add(bladePadP.mul(1.5)).add(THING_SIGHT_PART_PAD_M);
                    const closeAsideC = min(abs(asideC0), abs(asideC1)).lessThan(bandW).or(asideC0.mul(asideC1).lessThanEqual(0));
                    const inSightBand = r
                      .greaterThan(1e-5)
                      .and(share.greaterThan(1e-4))
                      .and(footP.y.sub(c.y).lessThanEqual(bladeTallP.add(r)))
                      .and(max(alongC0, alongC1).greaterThan(r.add(0.02).negate()))
                      .and(min(alongC0, alongC1).lessThan(eyeFlatC.add(0.02)))
                      .and(closeAsideC);
                    If(inSightBand, () => {
                      const toEye = camPosP.sub(cVec);
                      const d = max(length(toEye), float(1e-4));
                      const eyeFlat = max(length(vec2(toEye.x, toEye.z)), float(1e-4));
                      const dirXZ = vec2(toEye.x, toEye.z).div(eyeFlat);
                      const fwd3 = toEye.negate().div(d);
                      const right3 = vec3(dirXZ.y.negate(), float(0), dirXZ.x);
                      const up3 = vec3(dirXZ.x.negate().mul(toEye.y.div(d)), eyeFlat.div(d), dirXZ.y.negate().mul(toEye.y.div(d)));
                      const rProj = r.mul(d).div(sqrt(max(d.mul(d).sub(r.mul(r)), float(1e-6))));
                      const shareEff = clamp(share.add(sin(share.mul(Math.PI * 2)).mul(0.038)), float(0), float(1));
                      const tipLift = float(1).sub(smoothstep(float(0.9), float(1), share)).mul(float(THING_SIGHT_TIP_LIFT_M).add(rbP.sub(0.5).mul(0.002)));
                      const yLine = float(1).sub(shareEff.mul(2)).mul(rProj).add(tipLift);
                      const nSight = up3.sub(fwd3.mul(yLine.div(d)));
                      const underY = cVec.y.sub(r);
                      const padW = bladePadP.add(THING_SIGHT_WINDOW_PAD_M);
                      const xRoot = dot(footP.sub(camPosP), right3);
                      const leanRight = effLean.x.mul(right3.x).add(effLean.y.mul(right3.z));
                      alongRings(curCut, (u) => spineP(u, addLean, crestCapVar), (a, bPt, uA, uB) => {
                        const rA = a.sub(camPosP);
                        const rB = bPt.sub(camPosP);
                        const hA = dot(rA, nSight);
                        const hB = dot(rB, nSight);
                        const zetaA = dot(rA, fwd3);
                        const zetaB = dot(rB, fwd3);
                        const xA = dot(rA, right3);
                        const xB = dot(rB, right3);
                        const wCoreA = rProj.mul(zetaA.div(d)).add(padW);
                        const wCoreB = rProj.mul(zetaB.div(d)).add(padW);
                        const wCoreMid = wCoreA.add(wCoreB).mul(0.5);
                        const leaningOutOutsideCore = abs(xRoot).greaterThan(wCoreMid.add(0.015)).and(xRoot.mul(leanRight).greaterThan(0));
                        const xNear = xA.mul(xB).lessThanEqual(0).select(float(0), min(abs(xA), abs(xB)));
                        const hMax = max(hA, hB);
                        const shoulderW = clamp(float(0.012).add(max(float(0), hMax).mul(0.25)), float(0.012), float(0.085)).mul(float(0.65).add(rbP.mul(0.7)));
                        const sLat = clamp(xNear.sub(wCoreMid).div(max(shoulderW, float(1e-4))), float(0), float(1));
                        const yFloorBoost = leaningOutOutsideCore.select(float(0), bladeTallP.mul(0.95).mul(sLat).mul(sLat).mul(float(0.8).add(rbP.mul(0.4))));
                        const hEffA = hA.sub(yFloorBoost);
                        const hEffB = hB.sub(yFloorBoost);
                        const wAdd = leaningOutOutsideCore.select(float(0), shoulderW);
                        const wA = wCoreA.add(wAdd);
                        const wB = wCoreB.add(wAdd);
                        const validSeg = hEffA.greaterThan(0).or(hEffB.greaterThan(0)).and(a.y.greaterThan(underY).or(bPt.y.greaterThan(underY)));
                        const tLo = float(0).toVar();
                        const tHi = float(1).toVar();
                        clipSlab(hEffA, hEffB, tLo, tHi);
                        clipSlab(wA.sub(xA), wB.sub(xB), tLo, tHi);
                        clipSlab(wA.add(xA), wB.add(xB), tLo, tHi);
                        clipSlab(zetaA.sub(0.01), zetaB.sub(0.01), tLo, tHi);
                        clipSlab(d.add(r.mul(0.55)).sub(zetaA), d.add(r.mul(0.55)).sub(zetaB), tLo, tHi);
                        clipSlab(a.y.sub(underY), bPt.y.sub(underY), tLo, tHi);
                        const hit = validSeg.and(tLo.lessThanEqual(tHi));
                        const uCut = uA.add(uB.sub(uA).mul(tLo));
                        thingCut.assign(min(thingCut, hit.select(uCut, float(1))));
                      });
                    });
                  });
                });
              });

              // Stage 2 Pass 2: run after Stage 3 so even shortened arcs keep exact polygonal clearance. (Cut shorter,
              // the leaf's rings sit at other places along its arc, and a chord between them can sag into the sphere
              // where the longer leaf's did not: so again, until it holds.)
              Loop(THING_PASS2_REPEATS, () => {
                If(nearSphereBound.and(thingCut.lessThan(0.9999)), () => trimSpheresPass(THING_PASS2_MARGIN_M));
              });

              If(bladeTallP.mul(thingCut).lessThan(THING_MIN_BLADE_M), () => {
                thingCut.assign(float(0));
              });
            });
            return vec4(addLean.x, addLean.y, thingCut, freeKeep);
          },
        )(
          foot,
          lean0,
          swingBase,
          swingByBase,
          cutTall,
          bladeTall,
          sink0,
          blade.w,
          unbentCutAt,
          stem,
          spare,
          mix(float(1).sub(tear), float(0.88), isSquare),
          mown.mul(float(1).sub(cutout)),
          (() => {
            const maxWidthMult = mix(float(1).add(seed.mul(0.9)), float(FLOWER_OUT * 0.5), inFlowerBase);
            const ribExt = o.folded ? envelope.mul(sin(foldBy).div(cos(foldBy))).mul(float(1).sub(stem)) : float(0);
            const pad = sqrt(envelope.mul(maxWidthMult).mul(envelope.mul(maxWidthMult)).add(ribExt.mul(ribExt)));
            return (halfHead ? max(pad, halfHead) : pad).add(THING_EDGE_CLEAR_M);
          })(),
          uCamPos,
          rb,
          uFromSun,
          capY,
          unbentCrestY,
        )
      : vec4(0, 0, 1, 1);
    const addLean = vec2(thingAdj.x, thingAdj.y);
    const thingCut = thingAdj.z;
    const swingBy = swingByBase.mul(thingAdj.w);
    const deflected = dot(addLean, addLean).greaterThan(1e-10);
    // (The crest's cap and what it makes of the leaf as WGSL's `select`, `pick`: as `if`s, the whole leaf up to
    // them was written out again in each branch, six times in the bake's shader.)
    const activeCrestCap = pick(capY.greaterThan(1e-5), pick(deflected, min(unbentCrestY, capY), capY), pick(deflected, unbentCrestY, float(0)));
    const leanVecAt = (s: THREE.Node<"float">, addL: Vec2): Vec2 => {
      const sw = swingBase.sub(s.mul(1.4));
      return (o.spin ? lean0 : lean0.add(vec2(sin(sw), sin(sw.mul(2)).mul(0.5)).mul(swingBy))).add(addL);
    };

    const sEff = gy.mul(thingCut);
    const sAlong = gPos.y.mul(thingCut);
    // A seed head, on the share of the stems that carry one, at the shortened blade's true position.
    const stalk = specimen ? clamp(pixel.mul(0.66).div(max(width, float(1e-6))), float(0.32), float(1)) : float(0.32);
    const seedHead = mix(float(1), mix(stalk, wildTuft ? mix(float(1.9), float(1), wildTuft) : float(1.9), smoothstep(float(0.3), float(0.78), sAlong)), seed);
    const squareX = mix(sign(gPos.x).mul(0.85), float(0), isTip);
    const stemX = mix(sign(gPos.x).mul(mix(float(1), float(STEM_TAPER), sAlong)), float(0), isTip);
    // A folded strip already has two outer vertices and a doubled rib
    // at the tip. Spread the outer pair across part of the snip, keeping
    // both copies of the rib together. Leave unmarked tips collapsed.
    const endX = cutSide.mul(TOP_HALF_WIDTH);
    const snippedX = mat && (seedHeads || turfDetail) && o.folded ? mix(endX,
      edge.mul(step(float(0), ribMarker)).mul(0.7), mat.mul(float(1).sub(cutLuck.mul(0.62)))) : endX;
    const cutTipX = mix(gPos.x, snippedX, isTip.mul(step(float(0.98), thingCut)));
    const shapedX = mix(mix(mix(gPos.x, cutTipX, isCut), squareX, isSquare), stemX, stem).mul(seedHead);
    const leafX = mix(shapedX, edge.mul(float(1).sub(onRib)), cutout);
    const twist = hashCellInline(hcell.add(b.mul(5.9).add(41.0))).sub(0.5);
    const originalTurn = twist.mul(2.1).add(sEff.mul(0.5).mul(cutSide)).mul(form.y);
    const turn = mat ? originalTurn.add(mat.mul(twist.mul(2.1).add(sEff.mul(rb.sub(0.5))))) : originalTurn;
    const side = vec3(toCam.y.negate(), 0, toCam.x).mul(cos(turn)).add(vec3(toCam.x, 0, toCam.y).mul(sin(turn)));

    const lean2 = leanVecAt(sEff, addLean);
    const bendPow = fine ? sEff.mul(sEff) : pow(sEff, float(2.1));
    const leanBy = max(length(lean2), float(1e-4));
    const leanTo = lean2.div(leanBy);
    const bendAll = clamp(leanBy.mul(float(1.6).add(blade.w.mul(0.4))), float(1e-3), float(2.6));
    const baseCutAt = unbentCutAt;
    const bendHere = bendAll.mul(sEff).mul(baseCutAt);
    const tiltBy = clamp(leanBy.mul(STEM_TILT), float(0), float(1.2));
    const maxUp = mix(peakSin(bendAll.mul(baseCutAt)).div(bendAll), cos(tiltBy), stem);
    const effBladeTall = pick(activeCrestCap.greaterThan(1e-5), min(bladeTall, activeCrestCap.div(max(maxUp, float(1e-4)))), bladeTall);
    const goesOut = mix(float(1).sub(cos(bendHere)).div(bendAll), sin(tiltBy).mul(sEff), stem);
    const goesUp = mix(sin(bendHere).div(bendAll), cos(tiltBy).mul(sEff), stem);
    const runAll = normalize(mix(vec3(leanTo.x.mul(sin(bendHere)), cos(bendHere), leanTo.y.mul(sin(bendHere))), vec3(leanTo.x.mul(sin(tiltBy)), cos(tiltBy), leanTo.y.mul(sin(tiltBy))), stem));
    const faceAll = normalize(cross(side, runAll));
    const inFlower = inFlowerBase.mul(step(float(0.85), thingCut));
    const stripBroader = mix(float(1), float(FLOWER_OUT), inFlower);
    const opened = halfHead ? halfHead.mul(step(float(0.999), thingCut)).mul(step(float(0.0001), halfHead)) : null;
    const across = opened ? leafX.mul(width).add(edge.mul(float(1).sub(step(float(1e-6), abs(ribMarker)))).mul(isTip).mul(opened)) : null;
    const offset = across ? side.mul(across) : side.mul(leafX).mul(width);
    // Vary the depth of the existing rib along the curved blade.
    const depth = ribBack.mul(width).mul(sin(foldBy).div(cos(foldBy)));
    const rawPos = foot.add(offset.mul(stripBroader)).add(vec3(0, effBladeTall.mul(goesUp), 0)).add(vec3(leanTo.x, 0, leanTo.y).mul(effBladeTall).mul(goesOut)).sub(faceAll.mul(close ? depth.mul(curl) : depth));
    const rawY0 = rawPos.y.sub(sink0.mul(float(1).sub(sEff)));
    const rawY = pick(activeCrestCap.greaterThan(1e-5), min(rawY0, foot.y.add(activeCrestCap)), rawY0);
    const worldPos = tall.lessThanEqual(1e-4).or(thingCut.lessThanEqual(1e-4)).or(spare.greaterThan(0.5)).select(vec3(0, -9999, 0), vec3(rawPos.x, rawY, rawPos.z));

    const V = normalize(cameraPosition.sub(worldPos));
    // Tip sun reach (`sh.w`) excludes internal grass self-shadowing in open meadows while dropping to `0` in tree shade.
    const leafSun = smoothstep(float(0.05), float(0.45), sh.w).toConst();
    const colLit = o.field ? (() => {
      const leanK = smoothstep(float(0.075), float(0.17), stand.x).mul(float(1).sub(form.w)).mul(1.4);
      const wDirL = normalize(vec2(uEffWind.x, uEffWind.y).add(vec2(1e-4, 0)));
      const windyL = clamp(uEffWind.z.div(8.0), float(0), float(1.7));
      const gustMul = float(1).add(evalGustLightGpu(st.w, leanK, wDirL, windyL, uSun, V, sheenAmt, uGustLight.mul(leafSun)));
      return vec3(colSt.x, colSt.y, colSt.z).mul(gustMul);
    })() : vec3(colSt.x, colSt.y, colSt.z);
    const tipTint = vec3(tint.x, tint.y, tint.z);
    const variation = habit.w.mul(float(1).sub(flat));
    const leafTone = float(1).sub(variation.mul(0.5)).add(rb.mul(variation));
    const rootIs = rootDark(k);
    const rootShade = mix(rootIs, float(1), flat.mul(0.7));
    // (Where fewer plants are drawn, `look.amount`, a leaf's lower part is coloured as the whole stand's leaves
    // are seen at the height they hide each other down to: in the whole stand the lower parts of most leaves are
    // behind the others, and what the eye sees of it is mostly their upper parts; a few broad leaves hide little,
    // and their dark feet, shown, are a darker stand. Its colour only: its shape is as it was. Only the field's
    // fine leaves, about the eye, where the feet are seen: the tufts further off are as they were, and the
    // ground's pictures, made with this material, are the same whatever the amount.)
    // The coarse layers expose more of the roots even at full quality. As the
    // gap between plants grows, shade the exposed part like the
    // upper foliage it represents. Follow the cell's compensated spacing,
    // so adjacent layers blend according to coverage at this patch.
    const exposed = weave && o.lieOnly ? smoothstep(float(0.009), float(0.025), o.lieOnly.select(float(0), spacing.mul(sh.y.add(1))))
      .mul(weave).mul(0.60).mul(sqrt(uAmount)) : null;
    const shownFrom = (h: THREE.Node<"float">): THREE.Node<"float"> => {
      const shown = o.field ? uAmount.lessThan(1).select(float(1).sub(float(1).sub(h).mul(sqrt(uAmount))), h) : h;
      return exposed ? mix(shown, float(1), exposed) : shown;
    };
    const speed = motion && cut && (clips || close || detail) ? imageSpeed(V, dist) : null;
    // Project the travel in blade widths, including a pan that holds
    // the subject in place. No history samples or silhouette changes.
    const travel = speed && (close || detail) ? smoothstep(float(0.045), float(0.85),
      speed.mul(pixel).div(max(leafWidth.mul(2), float(1e-6)))) : null;
    const blur = close && travel ? travel.mul(close.amount.w) : null;
    const moving = detail && travel && turfDetail ? travel.mul(turfDetail.z) : null;
    // Towards the end of their range the tufts take the ground's own flat
    // colour, root to tip, so where they stop there is nothing to see stop.
    const overheadToGround = uDistCull.z.mul(smoothstep(float(0.76), float(0.94), abs(V.y))).mul(smoothstep(float(7), float(18), dist));
    const tgStart = uDistGround.z.mul(uTransTuftC.x);
    const tgEnd = max(uDistGround.z.mul(uTransTuftC.y), tgStart.add(0.5));
    const toGround = fine || !o.field ? float(0) : max(smoothstep(tgStart, tgEnd, dist), overheadToGround);
    const nearStand = fine || !o.field ? float(0) : float(1).sub(smoothstep(uLeafReach.mul(0.45), uLeafReach.mul(2.0), dist)).mul(uTransTuftB.w);

    let leafCol: Vec3;
    if (fine) {
      // A calm pile: each leaf a little lighter or darker than the next, its
      // root in the stand's shade. Low contrast between neighbours is what
      // reads as lush, and a leaf hardly lighter or darker than the ground it
      // stands on is not seen one by one where the leaves are few.
      const plain = mix(colLit.mul(rootShade), colLit.mul(mix(vec3(1), tipTint, 0.5)), smoothstep(float(0), float(0.8), shownFrom(sAlong))).mul(leafTone);
      // (Less of it the smaller the leaf is in the picture: a leaf under a pixel wide is its stand's mean, or a
      // field seen from far above glitters where its near leaves are.)
      const calm = o.field ? float(1).sub(float(1).sub(flat).mul(clamp(leafWidth.div(pixel.mul(1.2)), float(0), float(1)))) : flat;
      // And each leaf takes the light its own way (none of this where the style is calm):
      // the face it turns to the sun or from it, either side of it alike;
      // (Each half of a folded leaf faces its own way: turned about the leaf's length, in towards the rib.)
      const slope = close ? sin(foldBy).mul(curl).mul(float(1).sub(onRib.mul(close.amount.x).mul(0.58))) : sin(foldBy);
      const faceLeaf = o.folded ? normalize(faceAll.mul(cos(foldBy)).sub(side.mul(edge).mul(slope))) : normalize(faceAll.add(side.mul(edge).mul(0.3)));
      // (A stem's face turns away to either side, as a cylinder's does.)
      const face = normalize(mix(faceLeaf, faceAll.add(side.mul(edge).mul(0.9)), stem));
      // (And down in the fold less of the sky is seen than out at the edges: the deeper the fold, the darker its rib.)
      const inFold = float(1).sub(onRib.mul(sin(foldBy)).mul(0.45).mul(float(1).sub(calm)).mul(float(1).sub(stem)));
      // And each leaf is in the sun or out of it: the sun gets down between the others to some depth, a
      // different depth for every leaf, so each has its own line with sun above it and the others' shade
      // below. (How often the sun reaches a height is the same fall through the stand as the roots' shade.)
      const sunGetsTo = pow(max(rootIs, float(0.02)), float(1).sub(shownFrom(sAlong)));
      const ownLuck = hashCellInline(hcell.add(b.mul(11.7).add(87.0)));
      const inSun = smoothstep(ownLuck.mul(0.9).sub(0.06), ownLuck.mul(0.9).add(0.06), sunGetsTo);
      const shadowed = o.field ? leafShadow(worldPos, max(tall, stand.x), row(k, 1).x, close?.amount.z) : vec4(1, 0, 1, 1);
      const byDepth = mix(float(1), mix(float(0.58), float(1.14), inSun), float(1).sub(calm).mul(uLight).mul(1.4).min(1));
      const dapple = mix(byDepth, mix(byDepth.mul(mix(float(LEAF_IN_SHADE), float(1), shadowed.w)), mix(float(LEAF_IN_SHADE), float(1.1), shadowed.x), shadowed.z), shadowed.y);
      // Light through the upper leaves falls off with the depth of
      // overlapping foliage. Keep the exposed cut face and the rib distinct.
      const occlusion = close ? (() => {
        const depth = float(1).sub(sAlong.mul(sAlong));
        const density = clamp(stand.z.mul(0.5), float(0), float(1));
        const shade = depth.mul(density).mul(float(0.39).add(onRib.mul(0.11)))
          .add(float(1).sub(shadowed.x).mul(shadowed.y).mul(shadowed.z).mul(0.14));
        return float(1).sub(shade.mul(close.amount.z).mul(uShadowOn));
      })() : float(1);
      const turned = mix(mix(float(0.8), float(1.18), abs(dot(face, uSun))), float(1), calm).mul(inFold).mul(dapple).mul(occlusion);
      // its own green, a little to the yellow or to the blue of its neighbours';
      const own = vec3(1).add(vec3(0.16, 0.04, -0.2).mul(rh.sub(0.5)).mul(min(habit.w.mul(4), float(1))).mul(float(1).sub(calm)));
      // the sun through it, seen from the far side, strongest towards its tip;
      // (Through it: seen against the sun, bent a little by the leaf's own face, and tight about the sun's
      // direction: Barre-Brisebois and Bouchard 2011. By PROSPECT-D a grass leaf passes about as much green
      // as it sends back, nine tenths as much red and next to no blue: what comes through is the leaf's
      // colour without its blue, a yellower and deeper green.)
      const through = pow(max(dot(V.negate(), normalize(uSun.add(face.mul(0.2)))), float(0)), float(4)).mul(float(1).sub(abs(dot(face, V)).mul(0.5))).mul(sAlong).mul(float(1).sub(calm)).mul(float(1).sub(stem));
      // and the sun off it, where its face lies between the sun and the eye. A leaf's shine is white, not
      // its own colour, weak face on and strong at a glancing angle (Fresnel, for wax of index 1.5), and
      // narrower along the leaf than across it (wheat leaves: roughness 0.18 along the veins, 0.46 across).
      const halfway = normalize(uSun.add(V));
      const offFace = max(abs(dot(face, halfway)), float(0.03));
      // (A leaf only a pixel or two broad in the picture cannot show a narrow shine: all the ways its
      // face turns across that pixel, and from one frame to the next as it sways, are in the one pixel, so
      // the shine there is the same light spread over them all: broader and as much fainter. A narrow
      // shine on such a leaf is a white spark that comes and goes: a field of them twinkles.)
      const resolvedWidth = clamp(leafWidth.mul(2).div(max(pixel, float(1e-6))).div(SHINE_FULL_PIXELS), float(0), float(1));
      const broadInPicture = blur ? resolvedWidth.mul(float(1).sub(blur.mul(0.66))) : resolvedWidth;
      const roughAlong = mix(float(0.6), float(0.18), broadInPicture);
      const roughAcross = mix(float(0.8), float(0.46), broadInPicture);
      const along = dot(runAll, halfway).div(roughAlong);
      const across = dot(side, halfway).div(roughAcross);
      const lobe = exp(along.mul(along).add(across.mul(across)).div(offFace.mul(offFace)).negate()).mul(float(0.18 * 0.46).div(roughAlong.mul(roughAcross)));
      const glance = float(0.04).add(float(0.96).mul(pow(clamp(float(1).sub(dot(V, halfway)), float(0), float(1)), float(5))));
      // A few exposed leaf backs catch a narrow reflection. Reuse the
      // filtered lobe and visibility, so no random spark follows the eye.
      const wax = detail && moving ? sheenAmt.add(detail.mul(smoothstep(float(0.72), float(0.98), ownLuck))
        .mul(float(1).sub(moving)).mul(shadowed.x).mul(inSun).mul(sh.w).mul(2.45)) : sheenAmt;
      const gloss = min(lobe.mul(glance).mul(1.6), float(LEAF_SHINE_MOST)).mul(wax).mul(sAlong).mul(float(1).sub(calm));
      // (In place of the sun off its face, not on top of it: a leaf seen from its far side shows the light
      // through it and not the light it sends back the other way. Added together a back-lit leaf was twice
      // as bright as any leaf is, and a picture that blooms what is bright made a lamp of it.)
      const diffuse = plain.mul(turned).mul(own);
      const transmitted = colLit.mul(vec3(uThrough));
      const baseLight = mix(diffuse, transmitted, through.mul(0.7));
      const lit = close ? (() => {
        // The thick rib absorbs more light than the thin margin. Use
        // opposite sides of the leaf and the optical path through it.
        const incidence = dot(face, uSun);
        const opposite = max(float(0), incidence.mul(dot(face, V)).negate());
        const path = float(1).sub(abs(incidence));
        const thickness = onRib.mul(0.54).add(close.broad.mul(0.14)).add(path.mul(0.32)).add(rb.mul(0.12));
        const transmittance = float(1).div(float(1).add(thickness.mul(2.2)));
        const glow = opposite.mul(0.64).add(through.mul(0.7)).mul(transmittance).mul(sAlong)
          .mul(mix(inSun, shadowed.x, shadowed.y.mul(shadowed.z))).mul(float(1).sub(calm));
        const thin = mix(diffuse, transmitted.mul(vec3(1.07, 1.12, 0.85)), min(glow, float(0.85)));
        return mix(baseLight, thin, close.amount.y);
      })() : baseLight;
      // Recent shoots are cooler. Older leaves are olive, with a few
      // spent fibres in the lower canopy. Keep colour tied to leaf age.
      const pigment = mat && moving && turfDetail ? (() => {
        const tint = vec3(0.85, 0.93, 0.78).add(vec3(0.57, 0.09, -0.18).mul(float(1).sub(rh)));
        const variety = tint.mul(cutLuck.mul(cutLuck).mul(2.70).add(0.65));
        const depth = float(1).sub(sAlong.mul(sAlong).mul(0.94));
        const blocked = float(1).sub(sh.w.mul(0.32).add(ownLuck.mul(0.68)));
        const shade = depth.mul(0.64).add(blocked.mul(0.76)).min(0.84)
          .mul(mat).mul(uShadowOn).mul(turfDetail.y);
        const amount = mat.mul(float(1).sub(moving.mul(0.65)));
        return lit.mul(mix(vec3(1), variety, amount)).mul(float(1).sub(shade));
      })() : lit;
      // A clipped end catches a narrow glint. Tie it to the actual leaf
      // normal and fade it before the blade falls below a pixel.
      const fibre = cutTexture && cut && speed && motion && edges ? (() => {
        const clear = smoothstep(float(0.8), float(2.4), leafWidth.div(max(pixel, float(1e-6))));
        const sweep = smoothstep(float(0.45), float(6), speed).mul(motion.strength).mul(edges.w);
        const show = clear.mul(cutTexture).mul(cut).mul(smoothstep(float(0.10), float(0.34), dist))
          .mul(float(1).sub(sweep));
        const tilt = abs(dot(face, uSun));
        const glint = tilt.mul(tilt).mul(sAlong).mul(sAlong).mul(inSun);
        return pigment.mul(float(1).add(glint.mul(1.68).sub(0.21).mul(show)));
      })() : pigment;
      // Tie hue, rib and wet glints to the leaf, with no screen-space
      // noise. Attenuate highlights before the face becomes subpixel.
      const roughFibre = weave ? (() => {
        const show = weave.mul(smoothstep(float(0.34), float(1.6), leafWidth.div(max(pixel, float(1e-6)))));
        const hue = vec3(0.60, 0.83, 1.19).add(vec3(0.46, 0.20, -0.26).mul(cutLuck));
        const rib = onRib.mul(0.18).add(sAlong.mul(0.54)).add(0.57);
        const film = vec3(1).sub(vec3(0.18, 0.11, 0.04).mul(uWet));
        const sky = float(1).sub(abs(dot(face, V))).mul(sAlong).mul(smoothstep(float(0.75), float(1), ownLuck));
        const shine = gloss.mul(inSun).mul(ownLuck).mul(1.65).add(sky.mul(sky).mul(0.09)).mul(uWet);
        return mix(fibre, fibre.mul(hue).mul(rib).mul(film).add(shine), show);
      })() : fibre;
      leafCol = roughFibre.add(vec3(1, 1, 1).mul(dot(uSunTint, vec3(0.3, 0.5, 0.2))).mul(gloss));
    } else {
      // Near the fine-to-tuft handoff (`nearStand`), match fine-leaf root darkness and canopy depth
      // self-shadowing so tufts seamlessly continue the fine stand without a pale band; lift further out.
      const footShade = mix(mix(rootShade, float(1), 0.6), rootShade, nearStand);
      const plainBase = mix(colLit.mul(footShade), colLit.mul(mix(vec3(1), tipTint, mix(float(0.6), float(0.5), nearStand))).mul(leafTone), pow(gPos.y, float(0.8)));
      const sunGetsTo = pow(max(rootIs, float(0.02)), float(1).sub(gPos.y));
      const ownLuck = hashCellInline(hcell.add(b.mul(11.7).add(87.0)));
      const inSun = smoothstep(ownLuck.mul(0.9).sub(0.06), ownLuck.mul(0.9).add(0.06), sunGetsTo);
      const byDepth = mix(float(1), mix(float(0.58), float(1.14), inSun), nearStand.mul(float(1).sub(flat)).mul(uLight).mul(1.4).min(1).mul(float(1).sub(toGround)));
      const plain = plainBase.mul(byDepth);
      // Light through the leaf, towards the sun.
      const backSun = pow(max(dot(V.negate(), uSun), float(0)), float(3));
      const litGate = clamp(dot(colLit, vec3(0.3, 0.5, 0.2)).mul(2.8), float(0.28), float(1.0));
      // (The leaf's own colour without its blue, as what comes through a leaf is: white light added to a tip is frost on a far field.)
      const back = plain.add(plain.mul(vec3(uThrough)).mul(backSun).mul(0.6).mul(gPos.y).mul(gPos.y).mul(litGate));
      // A leaf is folded along its rib: one half takes the light and the
      // other turns from it. And it is waxy: where it bends over towards the
      // sun's reflection it catches the light, most at the arch near its tip.
      const leafUp = normalize(vec3(lean2.x.mul(bendPow).mul(-1.2), float(1), lean2.y.mul(bendPow).mul(-1.2)).add(vec3(toCam.x, 0, toCam.y).mul(0.35)));
      const sheen = pow(max(dot(leafUp, normalize(uSun.add(V))), float(0)), float(14)).mul(gPos.y).mul(litGate).mul(sheenAmt).mul(float(1).sub(flat));
      const fold = float(1);
      // (A gust shows in the tuft itself: laid over, its leaves meet the sun more squarely or less, and are
      // that much lighter or darker, most at their tips and not at all where the tufts give way to the ground.)
      const laidFace = normalize(vec3(lean2.x.negate(), float(1), lean2.y.negate()));
      const laidLit = float(1).add(clamp(dot(laidFace, uSun).sub(uSun.y).mul(LAID_LIT), float(-LAID_LIT_MOST), float(LAID_LIT_MOST)).mul(gPos.y).mul(float(1).sub(toGround)).mul(float(1).sub(flat)));
      const near = back.mul(fold).mul(laidLit).add(uSunTint.mul(sheen).mul(0.06));
      // (The ground a stand in seed gives way to is paler for its heads, and wild stands match the far ground's upper-canopy lift & tip warmth.)
      const wildFarT = float(1).sub(mown).mul(uWild).mul(float(1).sub(uHostGround)).mul(uSunDirect).mul(leafSun);
      const viewElevT = clamp(uEyeUp.div(max(dist, float(1))), float(0), float(1));
      const elevLiftT = float(1).add(smoothstep(float(0.05), float(0.24), viewElevT).mul(0.34).mul(wildFarT));
      const lowSunLiftT = float(1).add(smoothstep(float(0.55), float(0.14), uSun.y).mul(0.10).mul(wildFarT));
      const farMeanT = mix(mix(rootIs, float(1), STAND_MEAN), mix(max(rootIs, float(0.36)), float(1), float(0.72)).mul(lowSunLiftT).mul(elevLiftT), wildFarT);
      const farTipT = mix(vec3(1), mix(vec3(1), tipTint, float(0.42)), wildFarT);
      const farStrawRatioT = clamp(vec3(STRAW.r, STRAW.g, STRAW.b).div(max(vec3(baseCol.x, baseCol.y, baseCol.z), vec3(0.02))), vec3(0.5), vec3(4.0));
      const farStrawT = mix(vec3(1), farStrawRatioT, clamp(deadShare.mul(0.55), float(0), float(0.30)).mul(wildFarT));
      leafCol = mix(near, colLit.mul(farMeanT).mul(farTipT).mul(farStrawT).mul(mix(vec3(1), vec3(seedTint.x, seedTint.y, seedTint.z), seed.mul(0.5))), toGround);
    }
    // Some leaves are dead: straw, the lighter for standing among green.
    const isDry = step(hashCellInline(hcell.add(b.mul(9.7).add(63.0))), deadShare).mul(float(1).sub(toGround)).mul(float(1).sub(flat));
    // (Straw is its own colour, not the leaf's green gone grey: a grey leaf among green ones looks pink.
    // It is lit as the leaf it was would be: by how bright that leaf is beside its species' own colour.)
    const lum = vec3(0.3, 0.5, 0.2);
    const lightOnIt = dot(colLit, lum).div(max(dot(vec3(baseCol.x, baseCol.y, baseCol.z), lum), float(1e-3)));
    const straw = vec3(uStraw).mul(lightOnIt).mul(mix(rootShade, float(1), fine ? sAlong : gPos.y));
    // A seed head is pale against its stalk.
    const head = smoothstep(float(0.42), float(0.82), fine ? sAlong : gPos.y).mul(seed).mul(float(1).sub(toGround)).mul(float(1).sub(cutout));
    // (A tuft's blade stands for several leaves and is as much broader: its head is paled less, or the tufts are a pale band beyond the leaves.)
    // A cut end dies back: a day or two after mowing the last couple of millimetres of a leaf are straw,
    // the more of the leaves the more the mower tore them (`cutTip`). Only the end, and only on leaves the
    // mower reached: the leaf below it is as green as it was.
    const frayed = step(hashCellInline(hcell.add(b.mul(13.3).add(29.0))), row(k, 11).z).mul(mown).mul(step(baseCutAt, float(0.999)).add(isSquare).min(1)).mul(step(float(0.98), thingCut));
    // (The very end, and a little of it below: the leaf's own green gone yellow, not another colour laid on it.)
    const cutEnd = isTip.add(isTopJoint.mul(0.3)).mul(frayed).mul(float(1).sub(toGround)).mul(float(1).sub(flat));
    const pale = weave ? vec3(1.55, 1.32, 0.5).add(vec3(0.62, 0.28, 0.83).mul(weave).mul(cutLuck)) : vec3(1.55, 1.32, 0.5);
    const cutCol = leafCol.mul(pale).mul(mix(float(0.9), float(1.15), rh));
    // Reuse the dry-leaf colour for the oldest, flattened leaves.
    const dried = litter && moving ? max(isDry, litter.mul(float(1).sub(moving.mul(0.62))).mul(0.87)) : isDry;
    const baseThatch = smoothstep(float(0.32), float(0.02), fine ? sAlong : gPos.y)
      .mul(float(1).sub(mown))
      .mul(uWild)
      .mul(clamp(deadShare.mul(1.8), float(0), float(0.42)))
      .mul(float(1).sub(toGround))
      .mul(float(1).sub(flat));
    const thatch = bent ? max(max(dried, baseThatch), bent.mul(smoothstep(float(0.952), float(1), cutLuck)).mul(0.54)) : max(dried, baseThatch);
    const sunlit = mix(mix(mix(leafCol, cutCol, cutEnd.mul(0.85)), straw, thatch), colLit.mul(vec3(seedTint.x, seedTint.y, seedTint.z)), head.mul(fine ? 0.85 : 0.4));
    // The sun reaches its tip more than its root, by what stands between each and the sun (`sunReach`).
    // (A far tuft is lit root to tip as its top is, because the ground it gives way to is: a tuft with its
    // foot in its stand's shade is a dark blot on ground that stands for the whole stand in the sun.)
    const own = sunlit.mul(mix(inShade(), vec3(1), mix(mix(sh.z, sh.w, fine ? sAlong : mix(gPos.y.mul(0.4).add(0.6), gPos.y, nearStand)), mix(sh.z, sh.w, STAND_SUN), toGround)));
    // Where a square of fine leaves thins out, the few leaves left take the colour of the ground that is
    // taking over from them (the stand's own, lit as its top is): a lone leaf with its own light tip and
    // its own turn to the sun is a pale fleck on that ground, and a band of them is where the leaves end.
    // (How many are left is in how much the leaf was broadened: see the compute pass.)
    const left = fine && o.field ? float(1).div(float(1).add(sh.y).mul(float(1).add(sh.y))) : float(1);
    const asGround = colLit.mul(mix(rootIs, float(1), STAND_MEAN)).mul(mix(vec3(1), vec3(seedTint.x, seedTint.y, seedTint.z), seed.mul(0.5))).mul(mix(inShade(), vec3(1), mix(sh.z, sh.w, STAND_SUN)));
    const flatHi = uTransLeafB.y;
    const flatLo = flatHi.mul(0.25);
    const keepOwn = mix(float(1), smoothstep(flatLo, max(flatHi, flatLo.add(1e-3)), left), step(float(0.01), flatHi));
    const detailKept = cut ? keepOwn.mul(mix(float(1), smoothstep(float(0.4), float(2.1), leafWidth.div(max(pixel, float(1e-6)))), cut)) : keepOwn;
    // As the broad blade breaks into subpixel edges its sunlit and shaded
    // parts contribute to the same sample. Keep its silhouette at full size.
    const filter = filtering && cut ? cut.mul(filtering.enabled).mul(float(1).sub(
      smoothstep(float(0.65), float(4.5), leafWidth.div(max(pixel, float(1e-6)))))).mul(0.72) : null;
    // With many leaves overlapping, the tops contribute more than the
    // shaded roots. Restore their share of the light as contrast falls.
    const tip = smoothstep(float(0), float(0.78), sAlong).mul(0.98).sub(0.42);
    const resolved = filter ? mix(own, asGround.mul(float(1).add(float(1).sub(rootIs).mul(tip))), filter) : own;
    // A blade spanning several pixels can still pass completely through
    // a pixel between frames when skimming the first cut.
    const swept = clips && motion && cut && speed ? smoothstep(float(0.55), float(11), speed).mul(motion.strength)
      .mul(float(1).sub(smoothstep(float(1.2), float(6.5).add(min(speed.mul(0.18), float(8))), leafWidth.div(max(pixel, float(1e-6))))))
      .mul(cut).mul(smoothstep(float(0.04), float(0.14), dist)) : null;
    // A moving blade loses high-frequency contrast first. Its shaded
    // base and brighter tip still contribute to the integrated colour.
    const integrated = swept ? mix(resolved, asGround.mul(float(1).add(
      float(1).sub(rootIs).mul(tip).mul(0.38))), swept.mul(edges ? edges.w.mul(0.19).add(0.56) : 0.56)) : resolved;
    const still = blur ? mix(integrated, asGround, blur.mul(0.48)) : integrated;
    // Filter the additional crossing silhouettes in the moving pixel's
    // footprint. Retain the darker mean and never move the vertices or
    // sample a previous frame. The stable geometry also casts the shadow.
    const tracked = detail && mat && moving ? mix(still, asGround.mul(0.64),
      moving.mul(detail.mul(0.55).add(mat.mul(0.31)))) : still;
    // Blend sparse survivors into the stand before their last few
    // dark roots turn into isolated dots. No extra instance attributes.
    const contrast = livingRough && o.field && at.plant
      ? min(detailKept, float(1).sub(fract(sh.x).mul(4))) : detailKept;
    const detailed = mix(asGround, tracked, contrast);
    // Deep shoots receive green bounce from their neighbours, exposed
    // tips transmit warm sunlight. Fade to the shared stand colour.
    const col = truth && cut ? (() => {
      const root = float(1).sub(sAlong);
      const contact = root.mul(root).mul(float(1).sub(rootIs)).mul(0.34);
      const bounce = vec3(0.034, 0.092, 0.017).mul(root);
      const back = max(float(0), dot(V, uSun).negate());
      const through = vec3(0.44, 0.32, 0.07).mul(back.mul(back).mul(back)).mul(sAlong).mul(sh.w);
      const response = bounce.add(through).sub(vec3(contact));
      // As coverage falls, integrate some neighbouring shoot colour.
      // Preserve the contrast of wide leaves at the camera and the ball.
      const narrow = float(1).sub(smoothstep(float(1.4), float(6), leafWidth.div(max(pixel, float(1e-6)))));
      const optics = truth.enabled.mul(cut);
      const filtered = mix(detailed, asGround, narrow.mul(0.34).mul(optics));
      return filtered.mul(vec3(1).add(response.mul(optics).mul(detailKept)));
    })() : detailed;

    // The picture on the leaf: across it and up it, its layer and how much of
    // it shows. In a field its detail fades out with distance (it has no
    // smaller copies of itself to be seen small by); its outline stays.
    // (Across a stem: its edges at 0 and 1 and, on a strip made to fold, its rib in the middle.)
    const u = mix(mix(gPos.x.mul(0.5).add(0.5), edge.mul(0.5).add(0.5), cutout), edge.mul(float(1).sub(onRib)).mul(0.5).add(0.5), stem);
    const shows = picture.y.mul(o.field ? float(1).sub(smoothstep(float(3), float(9), dist)) : float(1));
    // What the picture's colour is set against: mid grey (a picture of detail) or the species' own colour (a picture of the leaf).
    // (A dead leaf has lost the species' colour: its picture is set against that colour's grey, and stays straw.)
    const ownCol = vec3(baseCol.x, baseCol.y, baseCol.z);
    const against = mix(vec3(0.2140), mix(ownCol, vec3(dot(ownCol, vec3(0.3, 0.5, 0.2))), isDry), headData ? picture.z.mul(step(float(0), picture.x)) : picture.z);
    // How much of the strip drawn is leaf: a leaf thinner than the pixel it was widened to is that much see-through.
    const tuftCover = mix(float(1), clamp(ownTuftW.div(max(featheredTuftW, float(1e-6))), float(0.48), float(1)), featherShare);
    const fineCover = clamp(leafWidth.div(seen), fieldLeaf ? mix(float(0.5), float(1), fieldLeaf) : float(0.5), float(1));
    const cover = o.field ? (fine ? fineCover : tuftCover) : float(1);
    // What is drawn on the leaf itself, pixel by pixel, when it is broad enough in the picture to show it
    // (see `leafMaterial`): how many pixels broad it is there, and how far its face is turned side-on to the sun.
    const apparent = blur ? width.mul(float(1).sub(blur.mul(0.8))) : width;
    const pixelsBroad = o.field || specimen ? apparent.mul(2).div(max(pixel, float(1e-6))).mul(float(1).sub(flat)).mul(float(1).sub(uFromSun)) : float(40).mul(float(1).sub(flat));
    // (Nothing brighter than light itself, and never not a number: one such leaf in a picture that blooms what is bright is a lamp.)
    const inAir = o.field && options.world?.air ? options.world.air(col, worldPos) : col;
    const colSafe = min(max(inAir, vec3(0)), vec3(LEAF_BRIGHT_MOST));
    let uv: Vec4 = vec4(u, gPos.y, max(picture.x, float(0)), shows);
    let mask = cutout;
    if (headData && opened && across) {
      // The array's bottom row is solid all the way down the stalk. One layer per
      // blade, including the rib. Reuse the leaf sample and the existing cutout mask.
      const joint = FINE_RINGS.at(-1)![1];
      const x = clamp(across.div(max(opened, float(1e-6))), float(-1), float(1)).mul(cutSide).mul(0.5).add(0.5);
      const headUv = vec4(x, gPos.y.sub(joint).div(1 - joint), headData.x.add(MAX_LEAF_TEXTURES), 1);
      const visible = step(float(0.0001), opened);
      uv = mix(uv, headUv, visible);
      // Let the solid point fill in as the open head shrinks to a few pixels.
      mask = max(mask, o.field ? smoothstep(pixel.mul(0.5), max(pixel.mul(3), float(1e-6)), opened) : visible);
    }
    const coverage = fade ? cover.mul(fade) : cover;
    return { profile: close ? close.amount.x : null, pos: worldPos, col: colSafe, cover: solid ? mix(coverage, float(1), solid) : coverage, uv, against: vec4(against, mask), surface: vec4(pixelsBroad, dot(side, uSun), stem, stripBroader) };
  };

  /** The leaves' material: unlit (the colour is worked out in `leaf`), the scene's fog applied. */
  const leafMaterial = (at: () => LeafPlace, o: LeafKind, name: string) => {
    const out = leaf(at(), o);
    const vCol = varying(out.col, `vGrassCol${name}`);
    const vUv = varying(out.uv, `vGrassUv${name}`);
    const vAgainst = varying(out.against, `vGrassAgainst${name}`);
    const texel = texture(leafTex, vec2(vUv.x, vUv.y)).depth(int(vUv.z.add(0.5))) as unknown as Vec4;
    // (Without the scene's fog where the host gives its own air: it is in the colour already, `world.air`.)
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !options.world?.air });
    mat.positionNode = out.pos;
    // A leaf's own surface, drawn pixel by pixel across it: nothing of it shows on a leaf a few pixels
    // broad, and from an ankle's height a leaf without it is a strip of green paper.
    //  - its two halves, which fold up from the rib and so take the sun differently, one lit and one not;
    //  - the rib itself, a dark groove down the middle;
    //  - its edges, which turn away and are thin;
    //  - its veins, which in a grass run side by side from root to tip (and need the leaf broader still).
    const vSurface = varying(out.surface, `vGrassSurface${name}`);
    // (On a strip drawn broader for a stem's flowers, the stem is the strip's middle: across it, in the stem's own breadths.)
    const onStem = vUv.x.sub(0.5).mul(vSurface.w);
    const across = clamp(onStem, float(-0.5), float(0.5));
    const outTo = abs(across).mul(2);
    // The flowers: a tuft of small brown flowers that seems to sit on the stem's side, a hand below its tip
    // (what goes on above it is a bract, which looks like more stem). A lumpy oval, its inner end on the stem.
    // (`onStem` runs half a breadth to either side over the stem, and half of `FLOWER_OUT` to the strip's edge.)
    const tuftAcross = onStem.sub(FLOWER_OUT * 0.25 + 0.15).div(FLOWER_OUT * 0.25 - 0.15);
    const tuftAlong = vUv.y.sub(FLOWER_AT).div(FLOWER_TALL * 0.5);
    const lumps = sin(tuftAlong.mul(7.3).add(tuftAcross.mul(4.1))).mul(sin(tuftAcross.mul(9.7).sub(tuftAlong.mul(3.3)))).mul(0.3);
    const inTuft = step(tuftAcross.mul(tuftAcross).add(tuftAlong.mul(tuftAlong)).add(lumps), float(1)).mul(step(float(1.5), vSurface.w));
    const onTheStem = step(abs(onStem), float(0.5));
    const shown = smoothstep(float(LEAF_DETAIL_FROM_PX), float(LEAF_DETAIL_FROM_PX * 2.5), vSurface.x);
    const veinsShown = smoothstep(float(LEAF_VEINS_FROM_PX), float(LEAF_VEINS_FROM_PX * 2), vSurface.x);
    const halves = sign(across).mul(vSurface.y).mul(smoothstep(float(0.02), float(0.12), abs(across))).mul(LEAF_HALVES);
    const rib = exp(across.mul(across).div(LEAF_RIB_WIDE * LEAF_RIB_WIDE).negate()).mul(LEAF_RIB);
    const rim = outTo.mul(outTo).mul(outTo).mul(LEAF_RIM);
    const profile = out.profile ? varying(out.profile, "vGrassProfile") : null;
    const veinWidth = profile ? mix(veinsShown, smoothstep(float(10), float(24), vSurface.x), profile) : veinsShown;
    const phase = vUv.x.mul(6.2832 * LEAF_VEINS);
    const veins = cos(profile ? phase.sub(across.mul(6.2832 * 3).mul(profile)) : phase).mul(0.5).add(0.5).mul(LEAF_VEIN);
    const leafSurface = float(1).add(halves.sub(rib).sub(rim).mul(shown)).sub(veins.mul(veinWidth));
    // (A stem is a cylinder: lighter on the side the sun is, and darker out at both edges, which are turned away.)
    const stemSurface = float(1).add(across.mul(2).mul(vSurface.y).mul(STEM_ROUND).sub(outTo.mul(outTo).mul(STEM_ROUND)).mul(shown));
    const surface = mix(leafSurface, stemSurface, vSurface.z);
    // (No brighter than the host allows, `look.brightest`: by its brightest channel, so a leaf held back keeps its colour.)
    const flowerCol = vec3(0.95, 0.55, 0.3).mul(float(1).add(lumps.mul(0.9)));
    const drawn = vCol.mul(mix(vec3(surface), flowerCol, inTuft)).mul(mix(vec3(1), min(vec3(texel.x, texel.y, texel.z).div(vec3(vAgainst.x, vAgainst.y, vAgainst.z)), vec3(4)), vUv.w));
    mat.colorNode = vec4(drawn.mul(min(float(1), uBrightest.div(max(max(drawn.x, drawn.y), max(drawn.z, float(1e-4)))))), 1);
    const onHead = seedHeads && !o.spin && o.fine ? vUv.z.greaterThan(MAX_LEAF_TEXTURES - 0.5) : null;
    const alpha = onHead ? mix(float(1), texel.w, vAgainst.w) : texel.w;
    const threshold = onHead ? pick(onHead, float(0.25), float(0.5)) : float(0.5);
    const mask = vAgainst.w.lessThan(0.5).or(alpha.greaterThan(threshold)).and(onTheStem.add(inTuft).greaterThan(0.5));
    // (A far tuft's strip is never broadened for flowers, so all it could cut away is a cut-out leaf picture's
    // outline: with none in use it goes without the mask. A mask that might drop a pixel keeps a tiled GPU from
    // hiding what lies behind the tufts before it is shaded, and the tufts cover much of a picture.)
    if (!o.fine && o.field) {
      tuftMasks.push({ mat, mask });
      mat.maskNode = anyCutout(current) ? mask : null;
    } else mat.maskNode = mask;
    if (o.field || (softLod && o.fine && !o.spin)) {
      // (Where the picture has several samples to a pixel, a share of them is the leaf: a far leaf thins out and does not fatten.)
      const opacity = varying(out.cover, `vGrassCover${name}`);
      mat.opacityNode = onHead ? opacity.mul(pick(onHead, alpha, float(1))) : opacity;
      mat.alphaToCoverage = true;
    }
    return mat;
  };

  // The squares of leaves are drawn in forms: the fine leaves' squares, and the tufts' (the far square and the
  // horizon's). A form is one compute pass for all its squares, one set of buffers in which each square has its own
  // stretch, and one shader of the leaves for each kind of geometry (the fine leaves' folded and flat). What tells
  // one square from another (its cells, their spacing, its range, where it is centred, how much of it is drawn) is
  // a row of a uniform table, never a number in a shader's code: on a phone a pipeline is a second or more to make,
  // and before 0.2.5 every square had a compute pass and a shader of its own, the same code with a number changed.
  /** A square of the field, as it is asked for. */
  interface SquareDef {
    L: GrassLayer;
    name: string;
    uFocus: THREE.UniformNode<"vec2", THREE.Vector2>;
    /** The tufts' square toward the horizon. */
    isHorizon?: boolean;
    /** A square about a ball's lie: drawn only while the eye is close to a thing in the grass. */
    isLieOnly?: boolean;
  }
  const lieDefs: NearLayer[] =
    layers.near.length === 0
      ? [
          { count: 64, spacing: 0.0028, blades: 4, range: 0.105, within: 1.35 },
          { count: 112, spacing: 0.0048, blades: 4, range: 0.27, within: 1.35 },
        ]
      : [{ count: 64, spacing: 0.0028, blades: 4, range: 0.105, within: 1.35 }];
  const square = (L: GrassLayer, name: string, more: Partial<SquareDef> = {}): SquareDef => ({ L, name, uFocus: uniform(new THREE.Vector2()), ...more });
  // (In the order they have always been made in, which is the order they are drawn in, and in which the leaves
  // left at a place are taken together, `leavesLeft`: another order rounds otherwise.)
  const squareDefs: SquareDef[] = [
    square(layers.far, "Far"),
    square({ count: 240, spacing: 0.36, blades: 4, range: HORIZON_RANGE }, "Horizon", { isHorizon: true }),
    square(layers.peak, "Peak"),
    square(layers.mid, "Mid", { uFocus: uMidFocus }),
    ...layers.near.map((L, i) => square(L, `Near${i}`)),
    ...lieDefs.map((L, i) => square(L, `NearLie${i}`, { isLieOnly: true })),
    ...(layers.wide ? [square(layers.wide, "Wide")] : []),
  ];
  const isFine = (d: SquareDef) => d.name !== "Far" && d.name !== "Horizon";
  /** A tuft square's joints' heights, four of them, the last again where it has fewer (see `makeForm`, row 5). */
  const ringHeights = (d: SquareDef): [number, number, number, number] => {
    const ys = [...(d.isHorizon ? HORIZON_RINGS : TUFT_RINGS).map((r) => r[1]), 1].filter((u) => u > 0);
    if (ys.length > 4) throw new Error("a tuft has at most four joints above its root");
    return [0, 1, 2, 3].map((i) => ys[Math.max(0, i - (4 - ys.length))]) as [number, number, number, number];
  };
  // One draw per square, a second for each adaptive square, then the flowers' two. Five numbers to a draw,
  // as an indirect draw reads them: indexCount, instanceCount, firstIndex, baseVertex, firstInstance. Each frame one
  // pass empties every draw's instanceCount (`resetDraws`), and the compute passes count into them.
  const folded = (d: SquareDef) => d.name.startsWith("Near") && !d.isLieOnly;
  const flatDraws = new Map<SquareDef, number>();
  if (adaptive) for (const d of squareDefs) if (folded(d)) flatDraws.set(d, squareDefs.length + flatDraws.size);
  const DRAWS = squareDefs.length + flatDraws.size + 2;
  const drawArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array(DRAWS * 5), 5);
  const drawStore = storage(drawArgs, "uint", DRAWS * 5).toAtomic();
  const resetDraws = Fn(() => {
    atomicStore(drawStore.element(instanceIndex.mul(5).add(1)), uint(0));
  })().compute(DRAWS).setName("grass-reset");
  /** How many of a square's rows the table has: see `makeForm`. */
  const SQUARE_ROWS = 6;

  /**
   * A form of squares: its compute pass, its buffers, and its table. A square's rows of the table:
   *  0  its cells a side, their spacing (m), its range (m), the height a stand must be under to grow in it (0: any)
   *  1  where it is centred (x, z), how much of it is drawn (0..1), whether it thins from its own centre (1) or the eye's thick of things (0)
   *  2  where its stretch of the buffers starts, which draw it is, its kind (fine: 0, 1 about a ball's lie, 2 that by
   *     the ball between it and the eye; tufts: 0, 1 the horizon's), whether it casts the leaves' shadows
   *  3  fine: how far from the eye it is worked out at all, its range over `LEAF_REACH`, 0.6 of its height limit;
   *     tufts: its range plus 1 and plus 1.5, 0.12 and 0.88 of it
   *  4  tufts: 0.3 and 0.8 of its range (`tuftKept`), and 31.7 less half its cells a side (`placeInSquare`'s `tuftShift`).
   *     w: the flat draw of a square with adaptive folds, -1 otherwise
   *  5  tufts: the heights of their joints above the ground (shares of the leaf), four of them: a square with
   *     fewer has its own again, which comes to the same where only the most of them is wanted (`leaf`)
   * Rows 0, 2, 3, 4 and 5 are set as it is made; row 1 each frame, before the pass.
   */
  const makeForm = (fine: boolean, defs: SquareDef[], formName: string) => {
    const totals = defs.map((d) => d.L.count * d.L.count);
    const bases = totals.map((_, i) => totals.slice(0, i).reduce((a, b) => a + b, 0));
    const sum = totals.reduce((a, b) => a + b, 0);
    // What the compute pass leaves for each plant: its lean (x, z), height and gust;
    // its species and reach (a tuft) or broadening (a fine plant); its lit colour and the ground's height.
    // (The card writes them all: the processor's zeros are let go of once the buffers are made.)
    const stateAttr = toCard.make(sum, 4);
    const shapeAttr = toCard.make(sum, 4);
    const colAttr = toCard.make(sum, 4);
    const stateStore = storage(stateAttr, "vec4", sum);
    const shapeStore = storage(shapeAttr, "vec4", sum);
    const colStore = storage(colAttr, "vec4", sum);
    // Only the plants that grow and are in view are drawn. The compute pass writes each of those into
    // the next free place in its square's stretch of the buffers (with which plant of the square it is, for the
    // leaf shader to place it again) and counts them into the square's draw, so the draw is of that many and
    // no plant that is not seen costs a vertex.
    const cellAttr = toCard.make(sum, 4);
    const cellStore = storage(cellAttr, "vec4", sum);
    const tableV = defs.flatMap((d, i) => {
      const r = d.L.range;
      const below = (d.L as NearLayer).below ?? 0;
      const kind = fine ? (d.isLieOnly ? (i === defs.findIndex((e) => e.isLieOnly) && layers.near.length > 0 ? 2 : 1) : 0) : d.isHorizon ? 1 : 0;
      const casts = fine && !d.isLieOnly && r < SHADOW_NEAR_RANGE_M ? 1 : 0;
      return [
        new THREE.Vector4(d.L.count, d.L.spacing, r, below),
        new THREE.Vector4(0, 0, d.isLieOnly ? 0 : 1, 0),
        new THREE.Vector4(bases[i], squareDefs.indexOf(d), kind, casts),
        fine ? new THREE.Vector4(Math.min(40, r * LEAF_REACH * 1.05 + 1.5), r / LEAF_REACH, below * 0.6, 0) : new THREE.Vector4(r + 1, r + 1.5, r * 0.12, r * 0.88),
        new THREE.Vector4(r * 0.3, r * 0.8, fine ? 0 : Math.fround(Math.fround(31.7) - d.L.count * 0.5), flatDraws.get(d) ?? -1),
        new THREE.Vector4(...ringHeights(d)),
      ];
    });
    const table = uniformArray(tableV, "vec4");
    /** A square's rows of the table, by its place in the form. */
    const squareOf = (sq: Int) => {
      const rowOf = (j: number) => table.element(sq.mul(SQUARE_ROWS).add(j)) as unknown as Vec4;
      return { size: rowOf(0), focus: rowOf(1), at: rowOf(2), cut: rowOf(3), kept: rowOf(4), rings: rowOf(5) };
    };
    // Stay within the 16 KiB uniform minimum, including with custom grids.
    // The same shader can use a whole square per row (run.z == 0).
    const tiles = defs.reduce((n, d) => n + Math.ceil(d.L.count / TILE) ** 2, 0);
    const tiled = options.viewTiles !== false && tiles <= 1024;
    const runsV = Array.from({ length: tiled ? tiles : defs.length }, () => new THREE.Vector4());
    const runs = uniformArray(runsV, "vec4");

    const compute = Fn(() => {
      // Keep table loads shared across the cull, placement and output branches.
      const run = (runs.element(globalId.y) as unknown as Vec4).toVar();
      const sq = squareOf(int(run.x));
      const size = sq.size.toVar(), sqFocus = sq.focus.toVar(), sqAt = sq.at.toVar();
      const sqCut = sq.cut.toVar(), sqKept = sq.kept.toVar();
      const lane = globalId.x;
      const col = lane.mod(uint(TILE)), rowInTile = lane.div(uint(TILE));
      const subgrid = run.z.greaterThan(0);
      const idx = tiled ? subgrid.select(uint(run.y).add(rowInTile.mul(uint(size.x))).add(col), lane).toVar() : lane;
      const valid = float(idx).lessThan(size.x.mul(size.x));
      const inSquare = tiled ? subgrid.select(float(col).lessThan(run.z).and(float(rowInTile).lessThan(run.w)), valid) : valid;
      // (Into vars here, and what else the nested branches read: or each branch writes them out again, in its own text.)
      const placed = placeInSquare(idx, size.x, size.y, vec2(sqFocus.x, sqFocus.y), fine, sqKept.z);
      const cell = placed.cell.toVar();
      const r0 = placed.r0.toVar();
      const xz = placed.xz.toVar();
      const outState = vec4(0, 0, 0, 0).toVar();
      const outShape = vec4(0, 0, 0, 0).toVar();
      const outCol = vec4(0, 0, 0, 0).toVar();
      const dead = growth ? float(0).toVar() : null;
      const fade = softLod ? float(0).toVar() : null;
      const overhang = clips && fine ? float(0).toVar() : null;
      const toCell = xz.sub(vec2(uCamPos.x, uCamPos.z));
      const dist2d = length(toCell);
      // (The fine leaves are computed only where the picture is: within the frustum, or within some 53 degrees when `frustumCull` is off.)
      // (A tuft square is the far one or the horizon's: `sqAt.z`.)
      const isHorizon = sqAt.z.greaterThan(0.5);
      const coneOk = fine
        ? dist2d.lessThan(40).and(dist2d.lessThan(1.5).or(dot(toCell, uCamFwd).greaterThan(dist2d.mul(uFineCone))))
        : isHorizon.select(
            dist2d.lessThan(sqCut.y).and(dist2d.greaterThan(12)).and(dot(toCell, uCamFwd).greaterThan(dist2d.mul(-0.35))),
            dist2d.lessThan(sqCut.x).and(dist2d.lessThan(3.5).or(dot(toCell, uCamFwd).greaterThan(dist2d.mul(-0.35)))),
          );
      const reachOk = fine ? dist2d.lessThan(sqCut.x) : isHorizon.select(dist2d.lessThan(sqCut.y).and(dist2d.greaterThan(12)), dist2d.lessThan(sqCut.y));
      const inView = uDistCull.x.greaterThan(0.5).select(reachOk, coneOk);

      If(inSquare.and(inView), () => {
        const ground = height.sample(xz);
        const gy = ground.height;
        const root = vec3(xz.x, gy, xz.y);
        const dist = distance(root, uCamPos);
        // (A sphere round the root as wide as the furthest any plant here can reach (`plantReach`): it holds
        // every blade however it leans, so none that leans into the picture from outside it is culled.)
        const maxReach = uDistGround.w;
        const frustumShadowPad = fine ? uShadowOn.mul(min(maxReach.div(max(uSun.y, float(0.15))), float(0.75))).mul(sqAt.w) : float(0);
        const frustumRad = maxReach.add(fine ? 0.2 : 0.45).add(frustumShadowPad);
        const frustumOk = uDistCull.x.lessThan(0.5).or(dist2d.lessThan(0.5)).or(inFrustum(root, frustumRad));

        If(frustumOk, () => {
          const here = lookup(xz);
          const alive = step(here.species, float(MAX_SPECIES - 0.5));
          const k = int(min(here.species, float(MAX_SPECIES - 1)));
          const stand = row(k, 0);
          const habit = row(k, 3);
          const tall0 = stand.x;
          // (Only the squares that cast the leaves' shadows, `sqAt.w`: fine, not the lie's, and near.)
          const shadowPad = fine ? uShadowOn.mul(min(tall0.div(max(uSun.y, float(0.15))), float(0.75))).mul(sqAt.w) : float(0);
          // (This species' own reach, as `plantReach` works it out: its patches, its spread or its mown
          // leaves' length, and the luck of the plant, its stand and its seed.)
          const bladeMost = max(float(1).add(stand.y.mul(0.5)), step(float(0.5), row(k, 2).x).mul(1.8));
          const reach = tall0.mul(max(row(k, 8).w, float(1))).mul(bladeMost).mul(PLANT_REACH_LUCK);
          // On the millimetre grids the blanket 35 cm exemption alone can keep
          // more plants behind the lens than in front. A clipped crown needs
          // only the plant's full reach, its shadow and room for blade width.
          const clipped = cutTurf && fine ? size.y.lessThan(0.012).and(shortCut(k).greaterThan(0.99)) : null;
          const margin = clipped ? clipped.select(float(0.014), float(0.06)) : float(fine ? 0.06 : 0.34);
          const near = dist2d.lessThan(0.35);
          const keepNear = clipped ? near.and(clipped.not()) : near;
          const tightRad = reach.add(margin).add(shadowPad);
          const tightOk = uDistCull.x.lessThan(0.5).or(keepNear).or(inFrustum(root, tightRad));

          If(tightOk, () => {
            const density = here.density ? stand.z.mul(clamp(here.density, float(0), float(1))) : stand.z;
            const tufted = stand.w;
            const stiffness = row(k, 2).w;
            const clumpAmt = habit.x;
            const disorder = habit.y;
            const seam = cutLine(here, k);
            const baseCol = standColour(k, seam);

            // Disorder: grass is not combed. Over a stride or so the leaves stand a
            // little taller or shorter, lean together one way and then another, and
            // grow thicker here and thinner there.
            const chA = standNoise(xz);
            const chB = noise(xz.div(0.41).add(0.19));
            const chaosTall = chA.r.mul(0.6).add(chB.g.mul(0.4));
            const chaosTurn = chA.g.mul(0.7).add(chB.r.mul(0.3)).mul(12.566);
            const chaosThick = chA.b.mul(0.5).add(chB.b.mul(0.5));

            // Thin around the camera or focus, keeping the close lie grids independent.
            const fadeDist = fine ? distance(xz, vec2(sqFocus.x, sqFocus.y)) : dist;
            // (A square about the ball's lie, `sqAt.z`, is always thinned from its own centre.)
            const byFocus = max(sqAt.z, sqFocus.w).greaterThan(0.5);
            const fineDist = byFocus.select(fadeDist, fromThick(xz));
            const fineRange = byFocus.select(sqCut.y, size.z);
            // (Most of a stand of stems is drawn however thin they are in the picture: a stem to the knee is seen as a
            // line long after it is too thin to be seen as a breadth, and from above a marsh without them is its bare floor.)
            // Let the coarser fine-leaf grids overlap the tufts for tall,
            // thread-like leaves. Keep the dense close grids at their usual reach.
            const meanWidth = row(k, 1).x.add(row(k, 1).y.mul(0.5));
            const wisps = softLod && fine ? smoothstep(float(0.07), float(0.2), tall0).mul(float(1).sub(mownRow(k)))
              .mul(smoothstep(float(0.021), float(0.036), size.y)).mul(float(1).sub(smoothstep(float(0.001), float(0.002), meanWidth))) : null;
            const keptLeaves = leafSeen(wisps ? meanWidth.mul(wisps.mul(0.65).add(1)) : meanWidth, dist);
            const falloff = fine ? patchFade(k, chA, fineDist, byFocus) : null;
            const viewShare0 = (fine ? leavesAt(fineDist, fineRange, falloff).mul(max(keptLeaves, row(k, 12).y.mul(STEMS_SEEN_LEAST))) : pow(clamp(float(1).sub(fadeDist.sub(sqCut.z).div(sqCut.w)), float(0), float(1)), float(0.85)))
              .mul(mix(float(1), mix(float(0.74), float(1), chaosThick), disorder))
              .mul(float(1).sub(uStyle.x.mul(0.6)))
              .mul(uAmount)
              // (Fewer seen from higher up, each broader: see `HEIGHT_THIN_FROM_M`.)
              .mul(heightShare());
            const viewShare = viewShare0.mul(sqFocus.z);
            // (A density up to 1 is the share of plants that grow; above it every plant grows, with more leaves: see `leaf`.)
            // (Which stands grow in the square: those shorter than its `below`; in a square about a ball's lie,
            // `sqAt.z`, those short enough to lie in, and in the first of those when there are near squares (2)
            // only the strip between the ball and the eye.)
            let shortEnough: THREE.Node<"float"> = size.w.greaterThan(0).select(float(1).sub(smoothstep(sqCut.z, size.w, tall0)), float(1));
            if (fine) {
              const focusLie = vec2(sqFocus.x, sqFocus.y);
              const toCamLie = vec2(uCamPos.x.sub(focusLie.x), uCamPos.z.sub(focusLie.y));
              const dirLie = toCamLie.div(max(length(toCamLie), float(1e-4)));
              const relLie = xz.sub(focusLie);
              const alongLie = dot(relLie, dirLie);
              const asideLie = abs(relLie.x.mul(dirLie.y).sub(relLie.y.mul(dirLie.x)));
              const byTheBall = smoothstep(float(0.022), float(0.029), tall0)
                .mul(float(1).sub(smoothstep(float(0.0012), float(0.0022), row(k, 1).x)))
                .mul(step(asideLie, float(0.06)))
                .mul(step(float(-0.08), alongLie))
                .mul(step(alongLie, float(0.17)));
              shortEnough = sqAt.z.greaterThan(1.5).select(byTheBall, sqAt.z.greaterThan(0.5).select(smoothstep(float(0.015), float(0.025), tall0), shortEnough));
            }
            const keepShare = viewShare.mul(min(density, float(1))).mul(shortEnough);
            // (Kept by the cell's rank, not a coin of its own: whatever the share, those kept are evenly spread. A
            // tuft square keeps fewer further off, and fewer still from high up; those left are drawn broader.)
            const rank = ranks.rankOf(cell);
            const cosView = clamp(abs(dot(ground.normal, normalize(uCamPos.sub(root)))), float(0), float(1));
            const hStart = uTransTuftC.z;
            const hEnd = max(uTransTuftC.w, hStart.add(2));
            const giveWayToStreaks = float(1).sub(smoothstep(float(0), float(10), dist.sub(14).sub(rank.mul(12))));
            const handoff = mix(float(1), isHorizon.select(float(0), giveWayToStreaks), uStreaksOn)
              .mul(isHorizon.select(smoothstep(hStart, hEnd, dist), mix(float(1), float(1).sub(smoothstep(hStart, hEnd, dist)), uDistCull.w.mul(float(1).sub(uStreaksOn)))));
            const tuftShare = tuftKept(dist, sqKept, cosView).mul(min(density, float(1))).mul(handoff);
            const rawShare = fine ? keepShare : tuftShare;
            // Keep the original viewShare for width and height. Lost coverage
            // goes to the filtered ground. A lie-only square protects the ball.
            const transfer = filtering?.transfer(meanWidth, dist.mul(uPixel), shortCut(k));
            const weight = transfer && fine ? sqAt.z.lessThan(0.5).select(transfer, float(0)) : transfer;
            const normalShare = weight ? rawShare.mul(float(1).sub(weight)) : rawShare;
            const budget = savings(xz, dist, meanWidth, cosView, tall0);
            const saving = budget && fine ? sqAt.z.lessThan(0.5).select(budget, float(0)) : budget;
            const physical = saving ? normalShare.mul(float(1).sub(saving)) : normalShare;
            const activeRough = roughBand(k, dist);
            const bandRough = activeRough && fine ? sqAt.z.lessThan(0.5).select(activeRough, float(0)) : activeRough;
            const exchange = canopyTransfer(k, dist, cosView, meanWidth, tall0, bandRough);
            const visibleShare = exchange && fine ? sqAt.z.lessThan(0.5).select(exchange, float(0)) : exchange;
            const share = visibleShare ? physical.mul(float(1).sub(visibleShare)) : physical;
            const thin = step(rank, share);

            // A fine leaf stands on its root, so it grows right up to the border: every place is one species'
            // or the other's, and kept back from the line on both sides the leaves leave a bare strip along it, a
            // trench with the ground's shade showing in it. A tuft's blades stand out from its root, so its root
            // keeps its distance.
            const rooted = fine ? float(1) : step(float(EDGE_KEEP), here.edge);
            const reach = clamp(here.edge.sub(EDGE_KEEP), float(0), float(REACH_MAX));
            const fadeStart = mix(float(0.6), float(0.82), float(1).sub(smoothstep(float(0.08), float(0.4), cosView)).mul(uDistCull.z));
            const rangeFade = fine ? float(1) : float(1).sub(smoothstep(size.z.mul(fadeStart), size.z, fadeDist));
            const unmown = float(1).sub(step(float(0.5), row(k, 2).x));
            const tuftsForUnseen = max(smoothstep(float(TUFTS_FOR_UNSEEN_FROM_M), float(TUFTS_FOR_UNSEEN_FROM_M * 2.5), tall0), unmown.mul(smoothstep(float(UNMOWN_TUFTS_FROM_M), float(UNMOWN_TUFTS_FROM_M * 2), tall0))).mul(uTransTuftA.w);
            const left = fine ? float(1) : leavesLeft(xz, meanWidth, k, chA);
            const leavesUnseen = float(1).sub(left).mul(tuftsForUnseen);
            const tStart = uLeafReach.mul(uTransTuftA.x);
            const tFull = max(uLeafReach.mul(uTransTuftA.y), tStart.add(0.25));
            const minD = uTransTuftA.z;
            // The 60 mm cut is too short for the wild-grass fallback above.
            // Bring tufts in as its projected blades disappear, including
            // at reduced quality. Reuse the existing tuft cells and ranks.
            const bridge = !fine && bandRough ? bandRough.mul(uTransTuftA.w)
              .mul(smoothstep(float(3.5), float(7), dist))
              .mul(float(1).sub(left.mul(uAmount))).mul(0.86) : null;
            const layerOn = fine ? float(1) : tufted.mul(max(smoothstep(tStart, tFull, dist), bridge ? max(leavesUnseen, bridge) : leavesUnseen)).mul(smoothstep(minD.mul(0.6), max(minD, float(0.2)), dist));
            const preGrow = alive.mul(rooted).mul(rangeFade).mul(thin).mul(layerOn);

            If(preGrow.greaterThan(1e-4), () => {
              // Self-contained 6-step heightfield horizon culling behind terrain ridges and rolls.
              const occluded = float(0).toVar();
              If(uDistCull.y.greaterThan(0.5).and(dist2d.greaterThan(4)), () => {
                const tipY = gy.add(tall0.mul(float(1).add(stand.y.mul(0.5))).mul(1.22)).add(0.02);
                const camXZ = vec2(uCamPos.x, uCamPos.z);
                const tNear1 = clamp(float(1).sub(float(2.8).div(dist2d)), float(0.15), float(0.96));
                const tNear2 = clamp(float(1).sub(float(6.0).div(dist2d)), float(0.15), float(0.92));
                // (The six points along the ray in a shader loop, not six copies of the ground's lookup.)
                const along = array([float(0.2), float(0.42), float(0.64), float(0.82), tNear2, tNear1]).toVar();
                namedLoop(int(6), "rayPoint", (rayPoint) => {
                  const t = (along as unknown as { element(i: Int): THREE.Node<"float"> }).element(rayPoint);
                  const sampleXZ = mix(xz, camXZ, t);
                  const terrainY = height.sample(sampleXZ).height;
                  const rayY = mix(tipY, uCamPos.y, t);
                  If(terrainY.sub(0.02).greaterThanEqual(rayY), () => {
                    occluded.assign(float(1));
                  });
                });
              });
              // Once admitted, a tall plant keeps its height as the eye approaches.
              const grow = fade ? float(1).sub(occluded) : preGrow.mul(float(1).sub(occluded));

              If(grow.greaterThan(1e-4), () => {
                const tallNode = (seam?.height ?? tall0).toVar();
                if (overhang && seam) {
                  // Only roots on the tall bank need the outward direction.
                  // Difference the signed distance on the underlying map so
                  // neighbouring leaves follow the curve, not the root jitter.
                  If(seam.overhang.greaterThan(0.005).and(row(seam.other, 0).x.lessThan(tall0)), () => {
                    const inset = (dx: number, dz: number) => {
                      const s = map.sample(xz.add(vec2(dx, dz)));
                      return s.species.equal(here.species).select(s.edge, s.edge.negate());
                    };
                    const outward = vec2(inset(-0.035, 0).sub(inset(0.035, 0)), inset(0, -0.035).sub(inset(0, 0.035)));
                    const lean = outward.div(max(length(outward), float(1e-4))).mul(seam.overhang).mul(r0.mul(0.5).add(0.6));
                    // Two signed components in the unused cell lane, shared
                    // by the colour and shadow draws.
                    // Let occasional shoots arch over the shorter cut.
                    // Keep both signed bytes in range even at maximum lean.
                    const curl = edges ? seam.maintained.select(edges.z.mul(
                      smoothstep(float(0.08), float(0.7), seam.delta.negate().div(max(tall0, float(1e-5))))
                        .mul(chB.b.mul(1.4).add(r0.mul(0.65)).sub(0.55))), float(0)) : null;
                    const lip = livingRough && edges ? tallCut(k).mul(livingRough.enabled).mul(edges.z)
                      .mul(chB.g.mul(1.2).sub(0.98)) : null;
                    const q = round(curl ? clamp(lean.mul(curl.add(1).add(lip ?? 0)), vec2(-0.98), vec2(0.98)).mul(128) : lean.mul(128));
                    overhang.assign(q.x.add(q.y.mul(256)));
                  });
                }
                if (fade) {
                  // Fade on the kept side of the same rank threshold. A sparse ring
                  // needs a narrower band so even its last few tufts reach full width.
                  // Width and sample coverage each take the square root of the fade.
                  const limit = min(density, float(1)).mul(fine ? shortEnough.mul(uAmount) : 1);
                  const band = clamp(limit.sub(rank), float(0.001), min(float(0.18), rank.mul(0.6).add(0.012)));
                  // Keep the same blue-noise order in world cells while
                  // lengthening the fade of barely resolved shoots.
                  const width = clips ? band.mul(clips.enabled.mul(0.32).mul(
                    float(1).sub(smoothstep(float(0.5), float(2), meanWidth.div(max(dist.mul(uPixel), float(1e-6)))))).add(1)) : band;
                  const visible = smoothstep(float(0), width, share.sub(rank));
                  fade.assign(sqrt(visible.mul(layerOn).mul(rangeFade)));
                }
                const patch = growth ? growthAt(xz, k) : null;
                if (patch && dead) {
                  tallNode.mulAssign(patch.scale);
                  // Carry this in the unused second component of the cell record. Both lookups
                  // for the dead share now happen once per plant, instead of once per vertex.
                  const dry = row(k, 5).w;
                  const added = patch.straw.mul(min(dry.mul(0.8), float(0.07)));
                  dead.assign(deadAt(xz, dry.add(added), patch.patch));
                }
                const capped = row(k, 19).w;
                // (The grass in a patch is its own height; capped stands never grow taller in patches.)
                const patchHere = inPatch(xz, k, here.edge).toVar();
                const patchTall = mix(row(k, 8).w, min(row(k, 8).w, float(1)), capped);
                tallNode.mulAssign(mix(float(1), patchTall, patchHere));
                const cut = cutTurf ? shortCut(k) : null;
                const mark = imprints?.sample(xz);
                const { direction: lay, pressure: roll } = pressedLay(xz, k, gy, mark);
                // The canopy texture averages heights across an edge. Use it
                // to taper wild banks, never to shorten a neighbouring cut.
                const edge = max(smoothstep(float(0), row(k, 11).y.mul(uEdgeBlendScale).mul(0.9).add(uTransGround.w), here.edge), row(k, 12).y);
                const keep = cut ? max(cut, edge) : edge;
                const bank = clamp(canopyAt(xz).div(max(tall0, float(1e-4))), float(0.3), float(1));
                tallNode.mulAssign(mix(bank, float(1), seam ? seam.maintained.select(float(1), keep) : keep));
                const isMown = step(float(0.5), row(k, 2).x);
                const roughScale = fine
                  ? smoothstep(float(0.015), float(0.026), tall0)
                      .mul(float(1).sub(smoothstep(float(0.17), float(0.26), tall0)))
                      .mul(float(1).sub(row(k, 12).y))
                      .mul(smoothstep(float(0.04), float(0.28), viewShare))
                  : float(0);
                const heightScale = max(roughScale, capped);
                if (fine) {
                  // (A pile is a pile only while it is thick. Where the square thins out, lone leaves a centimetre tall on close-mown turf are dark specks on it, so there they sink away and leave the turf to the ground.)
                  const closeMown = float(1).sub(smoothstep(float(0.015), float(0.03), tall0));
                  const shrink = mix(smoothstep(float(0), float(0.5), viewShare), smoothstep(float(0), float(0.35), viewShare), closeMown);
                  tallNode.mulAssign(fade ? mix(float(1), shrink, closeMown) : shrink);
                  const chaosRaw = mix(float(0.74), float(1.26), chaosTall);
                  const chaosRough = mix(float(0.88), float(1.16), chaosTall);
                  const chaosCapped = mix(float(0.96), float(1.06), chaosTall);
                  const chaosBand = mix(mix(chaosRaw, chaosRough, heightScale), chaosCapped, capped);
                  const chaosEff = chaosBand.sub(1).mul(float(1).sub(isMown.mul(heightScale).mul(0.55))).add(1);
                  tallNode.mulAssign(mix(float(1), chaosEff, disorder));
                }

                // Clumps (after Sucker Punch's grass for Ghost of Tsushima, GDC 2021):
                // each plant belongs to the nearest of a scatter of clump centres and
                // takes that clump's height and tone; it stands tallest at the centre
                // and leans out from it.
                const { best: clumpBest, id: clumpId, out: clumpOut } = nearestClump(xz, k);
                // (Near tufts match fine blades' clump strength so the handoff doesn't pop; further tufts use full clumps.)
                const nearTuft = fine ? float(1) : float(1).sub(smoothstep(uLeafReach.mul(0.45), uLeafReach.mul(2.0), dist)).mul(uTransTuftB.w);
                const clumped = clumpAmt.mul(fine ? float(0.5) : mix(float(1), float(0.55), nearTuft));
                const clumpTallRaw = mix(float(0.74), float(1.16), hash21(clumpId.add(3.7))).mul(mix(float(1.08), float(0.85), smoothstep(float(0.05), float(0.6), clumpBest)));
                const clumpTallRough = mix(float(0.9), float(1.12), hash21(clumpId.add(3.7))).mul(mix(float(1.06), float(0.93), smoothstep(float(0.05), float(0.6), clumpBest)));
                const clumpTallCapped = mix(float(0.95), float(1.05), hash21(clumpId.add(3.7))).mul(mix(float(1.03), float(0.96), smoothstep(float(0.05), float(0.6), clumpBest)));
                const clumpTall = mix(mix(clumpTallRaw, mix(clumpTallRough, float(1), isMown.mul(0.55)), heightScale), mix(clumpTallCapped, float(1), isMown.mul(0.55)), capped);
                const clumpTone = hash21(clumpId.add(71.1)).sub(0.5);
                tallNode.mulAssign(mix(float(1), clumpTall, clumped));
                const base = vec3(baseCol.x, baseCol.y, baseCol.z).mul(vec3(1).add(vec3(0.22, 0.12, -0.07).mul(clumpTone).mul(clumped)));
                // Tussocks (`Species.tussock`): the plant grows only within some way of its clump's centre, with
                // open ground beyond: the further, the smaller the tussocks; some broad and some small, and the
                // odd one missing. (In squared shares of the way between clumps, as `clumpBest` is.)
                const inTussock = tussockOf(clumpBest, clumpId, k, here.edge.add(chA.b.sub(0.5).mul(fringeM * 0.3)), chB.r.sub(0.5).mul(0.05));
                tallNode.mulAssign(inTussock);

                const site = climateAt(xz, gy, ground.normal, k);
                if (site) tallNode.mulAssign(float(1).add(site.z));
                const wear = cut ? wearAt(xz, cut, chB, mark) : null;
                if (wear) tallNode.mulAssign(float(1).sub(wear));
                if (mark) tallNode.mulAssign(float(1).sub(length(mark.xy).mul(0.46)));
                const rolled = cut ? float(1).sub(roll.mul(cut)) : float(1);
                if (here.vigor) tallNode.mulAssign(mix(float(0.35), float(1.05), clamp(here.vigor, float(0), float(1))));
                const pressed = fine ? pressedAt(xz) : vec4(0, 0, 1, 0);
                const plantCapped = mix(float(0.96).add(r0.mul(0.09)), float(0.98).add(r0.mul(0.08)), isMown);
                const varied = mix(mix(float(0.78).add(r0.mul(0.3)), mix(float(0.92).add(r0.mul(0.22)), float(0.98).add(r0.mul(0.2)), isMown), heightScale), plantCapped, capped);
                const plantFactor = cut ? mix(varied, float(1).add(r0.sub(0.5).mul(stand.y)), cut) : varied;
                const tall = (fine ? amongThings(tallNode.mul(plantFactor).mul(grow).mul(rolled), xz, gy) : tallNode.mul(float(0.78).add(r0.mul(0.3))).mul(grow).mul(rolled)).mul(pressed.z);

                // Gusts: canonical harmonic travelling wave phase-locked with flora & trees, blended with fine noise patches + windShelter + local WindForces.
                const wDir = normalize(vec2(uEffWind.x, uEffWind.y).add(vec2(1e-4, 0)));
                const windy = clamp(uEffWind.z.div(8.0), float(0), float(1.7));
                const gustAt = xz.sub(vec2(uGust.x, uGust.y));
                const gustBroad = noise(gustAt.div(61.0)).r;
                const gustSmall = noise(gustAt.mul(1.35).div(19.0).add(0.43)).g;
                const flutter = sin(uPhase.z.add(sin(xz.x.mul(1.9).add(xz.y.mul(1.1))).mul(1.4)).add(sin(xz.y.mul(2.3).sub(xz.x.mul(0.7))).mul(1.2)).add(r0.sub(0.5).mul(SWING_OWN_RAD * 2))).mul(0.06);
                const gPhaseCanon = evalWorldGustPhaseGpu(xz.x, xz.y, wDir, uWindStep.y);
                const canonGust = clamp(float(0.5).add(evalGustEnvelopeGpu(gPhaseCanon, r0).mul(0.5)), float(0), float(1));
                const noiseGust = clamp(smoothstep(float(0.3), float(0.72), gustBroad.mul(0.68).add(gustSmall.mul(0.32))).add(flutter), float(0), float(1));
                const gust = clamp(mix(noiseGust, canonGust, float(0.55)).add(flutter.mul(0.5)), float(0), float(1));
                const swirl = vec2(cos(uPhase.w.add(xz.x.mul(0.28))), sin(uGust.z.add(xz.y.mul(0.25)))).mul(0.06).mul(smoothstep(float(0), float(1.5), uEffWind.z));
                const flexibility = float(1).sub(stiffness);
                const windTakes = smoothstep(float(0.075), float(0.17), tall0)
                  .mul(site ? flexibility.mul(float(1).sub(site.x.mul(0.24))) : flexibility).mul(1.4);
                const windShelterMul = options.world?.windShelter ? clamp(options.world.windShelter(xz), float(0), float(1)) : float(1);
                const localF = evalLocalForcesGpu(xz.x, xz.y);
                const lean = wDir.mul(windy.mul(float(0.1).add(gust.mul(0.42)))).add(swirl).mul(windTakes).mul(windShelterMul)
                  .add(vec2(localF.x, localF.y).mul(windTakes).mul(0.42))
                  .add(clumpOut.mul(0.22).mul(clumped))
                  .add(fine ? vec2(cos(chaosTurn), sin(chaosTurn)).mul(disorder.mul(0.24)) : vec2(0, 0))
                  .add(lay.mul(LAY_LEAN))
                  .add(vec2(pressed.x, pressed.y));

                const canopyPixel = filtering && cut ? dist.mul(uPixel).mul(cut).mul(filtering.enabled) : undefined;
                const colLit = tone(xz, base, { height: ground.height, normal: ground.normal, species: here.species, canopyPixel }).mul(mix(float(1), float(TRAIL_WIPED_TINT), mark ? max(pressed.w, mark.z) : pressed.w)).mul(siteTint(xz)).mul(mix(vec3(1), vec3(row(k, 10).x, row(k, 10).y, row(k, 10).z), patchHere)).mul(strainTint(xz, k)).mul(scorchTint(xz, k, here.edge)).mul(light(ground.normal)).mul(laidShade(xz, lay, k)).mul(skyOpen(xz, tall0.mul(STAND_SUN)));
                const broaden = clamp(float(1).div(pow(max(viewShare, float(0.08)), float(0.5))).sub(1), float(0), uTransLeafB.x);
                // Nearby shoots share grain in patches. Reuse the two
                // filtered noise channels already read by placement.
                const flow = livingRough && fine ? chB.rg.sub(0.5)
                  .mul(tallCut(k)).mul(livingRough.enabled).mul(uWet.mul(0.72).add(0.91))
                  .mul(float(1).sub(smoothstep(float(3.2), float(8), dist))).mul(pressed.z) : null;
                const drift = flow ? lean.add(flow) : lean;
                const laid = patch ? drift.add(patch.lean.mul(pressed.z)) : drift;
                outState.assign(vec4(laid.x, laid.y, tall, mix(float(0.45), gust, windShelterMul)));
                const reaches = sunReachPair(xz, float(0), tall0);
                // Width compensation is capped and precedes canopy thinning.
                // Pass the actual loss of contrast in the fractional part of
                // the species lane. Both int(x) and int(x + .5) still read k.
                const speciesLane = bandRough ? (() => {
                  // At lower quality shownFrom() already conceals the dark
                  // bases. Preserve more variation on those lighter blades.
                  const hi = fine ? uTransLeafB.y.mul(sqrt(uAmount)) : float(0.52);
                  const lo = hi.mul(0.25);
                  const remaining = share.mul(layerOn).mul(rangeFade);
                  const loss = float(1).sub(smoothstep(lo, max(hi, lo.add(0.001)), remaining));
                  const strength = fine ? step(float(0.01), uTransLeafB.y) : float(0.78);
                  return float(k).add(bandRough.mul(loss).mul(strength).mul(0.25));
                })() : float(k);
                outShape.assign(vec4(speciesLane, fine ? broaden : reach, reaches.x, reaches.y));
                const grassLight = site ? colLit.mul(climateTint(site)) : colLit;
                const lit = cut ? grassLight.mul(float(1).add(cut.mul(turfLight(xz, lay, roll, chB, mark, site)))) : grassLight;
                const lineLight = edgeLight(xz, here, seam, dist.mul(uPixel), reaches.y);
                const tips = fine ? pileDetail(k, dist.mul(uPixel)) : null;
                const clipped = tips && edges && motion ? (() => {
                  // Preserve the close-up Turf detail treatment. Break up
                  // the flat mid-distance blades with stable plant tones.
                  const weight = tips.amount.mul(smoothstep(float(0.10), float(0.36), dist));
                  const speed = imageSpeed(normalize(uCamPos.sub(root)), dist);
                  const calm = float(1).sub(smoothstep(float(0.45), float(6), speed).mul(motion.strength).mul(edges.w));
                  const variation = r0.sub(0.5).mul(tips.coarse.mul(0.54).add(0.33)).mul(calm);
                  return lit.mul(vec3(1).add(tips.velvet.add(variation).mul(weight)));
                })() : lit;
                const shaded = lineLight ? clipped.mul(lineLight) : clipped;
                outCol.assign(vec4(patch ? shaded.mul(patch.tint) : shaded, gy));
              });
            });
          });
        });
      });

      If(outState.z.greaterThan(1e-4), () => {
        // (Into the square's own stretch of the buffers, `sqAt.x` on, counted in its own draw's arguments, `sqAt.y`.)
        // Two ends of the same allocation. Each survivor increments exactly one counter, so the
        // lists cannot meet until the very last cell. No second placement pass or instance buffer.
        // Stagger the change over 3–6 pixels by the plant's stable luck, independent of its rank.
        const useFlat = fine && adaptive ? (() => {
          const widths = row(int(outShape.x), 1);
          const breadth = widths.x.add(widths.y.mul(0.5)).mul(float(1).add(uStyle.x.mul(2.5)));
          const away = distance(vec3(xz.x, outCol.w, xz.y), uCamPos);
          // The short arc of a cut blade needs fewer joints. Save folds
          // for the foreground where the rib resolves as a separate line.
          const pixels = foldThreshold(int(outShape.x), r0);
          return sqKept.w.greaterThanEqual(0).and(breadth.lessThan(away.mul(uPixel).mul(pixels))).toVar();
        })() : null;
        const draw = uint(useFlat ? useFlat.select(sqKept.w, sqAt.y) : sqAt.y);
        const offset = atomicAdd(drawStore.element(draw.mul(5).add(1)), uint(1)).toVar();
        const slot = uint(sqAt.x).add(useFlat ? useFlat.select(uint(size.x.mul(size.x)).sub(1).sub(offset), offset) : offset);
        stateStore.element(slot).assign(outState);
        shapeStore.element(slot).assign(outShape);
        colStore.element(slot).assign(outCol);
        // The existing cell record has room for both the dry share and the coverage fade.
        cellStore.element(slot).assign(vec4(float(idx), dead ?? 0, fade ?? 0, overhang ?? 0));
      });
    })().computeKernel([64]).setName(`grass-${formName}`);

    /** Compact visible tiles into rows of the existing dispatch. */
    const frame = (squares: { mesh: { visible: boolean }; uFocus: THREE.UniformNode<"vec2", THREE.Vector2>; uGate: THREE.UniformNode<"float", number>; uUseFocusDist: THREE.UniformNode<"float", number> }[]): [number, number, number] | null => {
      const useTiles = tiled && distanceFlags.frustumCull;
      const shadowPad = fine && uShadowOn.value > 0 ? Math.min(uDistGround.value.w / Math.max(uSun.value.y, 0.15), 0.75) : 0;
      const planes = useTiles ? groundPlanes(uProjView.value.elements, uFrustumPad.value.x, uFrustumPad.value.y,
        uDistGround.value.w + (fine ? 0.2 : 0.45) + shadowPad) : [];
      let n = 0, active = 0, most = 0;
      for (let i = 0; i < squares.length; i++) {
        const s = squares[i], focus = s.uFocus.value;
        tableV[i * SQUARE_ROWS + 1].set(focus.x, focus.y, s.uGate.value, s.uUseFocusDist.value);
        if (!s.mesh.visible) continue;
        active++;
        most = Math.max(most, totals[i]);
        if (!useTiles) continue;
        const { L, isLieOnly } = defs[i];
        const local = fine && (isLieOnly || s.uUseFocusDist.value > 0.5);
        // fromThick includes the eye height. A lie uses horizontal distance alone.
        const radius = Math.max(0.05, L.range * (local ? 1 : LEAF_REACH) * uTransLeafA.value.x);
        const reach = !fine ? L.range + 1.5 : local ? radius
          : Math.sqrt(Math.max(0, radius * radius - uThickAt.value.w ** 2));
        n = appendTiles(runsV, n, i, L.count, L.spacing, focus.x, focus.y, {
          planes, eyeX: eye.x, eyeZ: eye.z,
          centerX: local ? focus.x : fine ? uThickAt.value.x : eye.x,
          centerZ: local ? focus.y : fine ? uThickAt.value.z : eye.z, reach,
        });
      }
      const full = Math.ceil(most / 64);
      const groups = TILE * TILE / 64;
      // Looking straight down, a whole grid can be cheaper than padded edge tiles.
      if (useTiles && n * groups < active * full) return n ? [groups, n, 1] : null;
      n = 0;
      for (let i = 0; i < squares.length; i++) if (squares[i].mesh.visible) runsV[n++].set(i, 0, 0, 0);
      return n ? [full, n, 1] : null;
    };
    /**
     * A square's leaves, for its material: where its plant `instanceIndex` of the draw grows and what was worked
     * out for it, from its stretch of the buffers. `uSquare` is the square's place in the form.
     */
    const stateRead = storage(stateAttr, "vec4", sum).toReadOnly();
    const shapeRead = storage(shapeAttr, "vec4", sum).toReadOnly();
    const colRead = storage(colAttr, "vec4", sum).toReadOnly();
    const cellRead = storage(cellAttr, "vec4", sum).toReadOnly();
    const plantOf = (uSquare: THREE.UniformNode<"float", number>, foldedBlade: boolean): LeafPlace => {
      const { size, focus, at, kept } = squareOf(int(uSquare));
      const offset = fine && adaptive && !foldedBlade
        ? kept.w.greaterThanEqual(0).select(uint(size.x.mul(size.x)).sub(1).sub(instanceIndex), instanceIndex)
        : instanceIndex;
      const i = uint(at.x).add(offset);
      const cell = cellRead.element(i) as unknown as Vec4;
      const { hcell, r0, xz } = placeInSquare(cell.x, size.x, size.y, vec2(focus.x, focus.y), fine, kept.z);
      return { hcell, r0, xz, plant: { st: stateRead.element(i) as unknown as Vec4, sh: shapeRead.element(i) as unknown as Vec4, col: colRead.element(i) as unknown as Vec4, dead: growth ? cell.y : undefined, fade: softLod ? cell.z : undefined, overhang: clips && fine ? cell.w : undefined } };
    };
    return { compute, frame, plantOf, squareOf, totals, attrs: [stateAttr, shapeAttr, colAttr, cellAttr] };
  };
  const fineForm = makeForm(true, squareDefs.filter(isFine), "fine");
  const tuftForm = makeForm(false, squareDefs.filter((d) => !isFine(d)), "tufts");

  // The leaves' materials: one to each kind of geometry of a form (the fine leaves' flat and folded, the tufts'),
  // and every square of that kind is drawn with it. The squares of a kind have always come to the same shader, but
  // while each had a material of its own, three built that shader's code again for each of them: it knows a built
  // shader by the nodes it was built from (each node's own id is in the key, `Node.getCacheKey`), not by the code
  // they come to, and each material had nodes of its own. Seven squares were seven builds of two shaders, some 80 ms
  // each on a phone, at every load. What tells a square from the others is its place in its form, and that is a
  // uniform three sets for each mesh as it draws it (`onObjectUpdate`: a mesh's uniforms are in a buffer of its own).
  const squareOfMesh = new Map<THREE.Object3D, number>();
  const kindMaterials = new Map<string, THREE.MeshBasicNodeMaterial>();
  /**
   * The material of a kind of square, made when the first of the kind asks. `key` holds all that the leaves' shader
   * takes from a square as it is written (which form, whether folded, the fine leaves' joints); the rest it reads
   * from the square's rows of the form's table.
   */
  const kindMaterial = (key: string, make: (uSquare: THREE.UniformNode<"float", number>) => THREE.MeshBasicNodeMaterial) => {
    let mat = kindMaterials.get(key);
    if (!mat) {
      const uSquare = uniform(0).onObjectUpdate(({ object }) => (object ? squareOfMesh.get(object) : undefined));
      mat = make(uSquare);
      kindMaterials.set(key, mat);
      materials.push(mat);
    }
    return mat;
  };

  /** A square's leaves: one shader per kind of geometry, including the flat part of a near square. */
  const makeDraw = (d: SquareDef, draw: number, foldedLayer: boolean) => {
    const { L } = d;
    const fine = isFine(d);
    const isHorizon = !!d.isHorizon;
    const form = fine ? fineForm : tuftForm;
    const inForm = squareDefs.filter((e) => isFine(e) === fine).indexOf(d);
    const total = form.totals[inForm];
    // (A leaf of the nearest squares is seen large: it has five joints to bend by, where three carry one further off.)
    // (And those leaves are folded along the rib, in their geometry: far ones are too small for it to show.)
    const layerRings = fine ? (foldedLayer ? fineRings(FINE_RINGS, 5) : FINE_RINGS) : isHorizon ? HORIZON_RINGS : TUFT_RINGS;
    (drawArgs.array as Uint32Array)[draw * 5] = L.blades * layerRings.length * (foldedLayer ? 12 : 6);
    const geo = bladeGeometry(L.blades, layerRings, foldedLayer);
    geo.instanceCount = total;
    geo.setIndirect(drawArgs, draw * 20);
    const kind = fine ? (foldedLayer ? "Folded" : "Flat") : "Tufts";
    // (A tuft's joints are a row of the table, `tuftRings`; a fine leaf's are written into its shader, `ringYs`.
    // `range` is the first such square's and is not read: the shader takes `spacing` and `kept`, from the table.)
    const ringYs = [...layerRings.map((r) => r[1]), 1];
    const mat = kindMaterial(fine ? `${kind}:${ringYs.join()}` : kind, (uSquare) => {
      const { size, at: sqAt, kept, rings } = form.squareOf(int(uSquare));
      return leafMaterial(
        () => form.plantOf(uSquare, foldedLayer),
        { fine, field: true, range: L.range, spacing: size.y, lieOnly: fine ? sqAt.z.greaterThan(0.5) : undefined, kept, folded: foldedLayer, horizon: fine ? false : sqAt.z, ringYs, tuftRings: fine ? undefined : rings },
        kind,
      );
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `grass-${d.name}${draw === flatDraws.get(d) ? "Flat" : ""}`;
    squareOfMesh.set(mesh, inForm);
    // (Its plants are wherever the camera is; there is no box to cull it by.)
    mesh.frustumCulled = false;
    geometries.push(geo);
    return mesh;
  };

  const makeLayer = (d: SquareDef) => {
    const { L, name, uFocus } = d;
    const fine = isFine(d);
    const isHorizon = !!d.isHorizon;
    const isLieOnly = !!d.isLieOnly;
    const total = L.count * L.count;
    const uGate = uniform(isLieOnly ? 0 : 1);
    const uUseFocusDist = uniform(0);
    const draw = squareDefs.indexOf(d);
    const mesh = makeDraw(d, draw, folded(d));
    const flatDraw = flatDraws.get(d);
    // As a child it follows the same visibility gates, including in the sun's pass.
    if (flatDraw !== undefined) mesh.add(makeDraw(d, flatDraw, false));
    group.add(mesh);
    if (fine && !isLieOnly) fineSquares.push({ uFocus, uGate, range: L.range });
    return { uFocus, uGate, uUseFocusDist, mesh, name, fine, isHorizon, isNear: fine && name.startsWith("Near"), isLieOnly, range: L.range, draw, flatDraw, total, leaves: total * L.blades };
  };

  const squares = squareDefs.map(makeLayer);
  const forms = [[fineForm, squares.filter(l => l.fine)], [tuftForm, squares.filter(l => !l.fine)]] as const;
  const layerNamed = (name: string) => squares[squareDefs.findIndex((d) => d.name === name)];
  const far = layerNamed("Far");
  const horizon = layerNamed("Horizon");
  const wide = layers.wide ? layerNamed("Wide") : null;
  const all = [far, horizon, ...squares.filter((l) => l.isNear && !l.isLieOnly), ...squares.filter((l) => l.isLieOnly), layerNamed("Peak"), layerNamed("Mid"), ...(wide ? [wide] : [])];
  const shown = { tufts: true, leaves: true, farStreaks: Boolean(farStreaksOpt) };
  const streaks: FarStreaksController | null = farStreaksOpt
    ? createFarStreaks({
        group,
        geometries,
        materials,
        options: farStreaksOpt,
        hasAir: Boolean(options.world?.air),
        air: options.world?.air,
        sunWorld: options.world?.sun,
        windShelter: options.world?.windShelter,
        sampleHeight: (xz) => height.sample(xz),
        lookup: (xz) => lookup(xz),
        row,
        standColour: (k) => standColour(k, null),
        tone: (xz, base, site, staticOnly) => tone(xz, base, site, staticOnly),
        worldTint: options.world?.tint ? (xz) => options.world!.tint!(xz) : undefined,
        siteTint,
        inPatch,
        strainTint,
        scorchTint,
        nearestClump,
        tussockOf,
        canopyAt,
        climateAt,
        climateTint,
        growthAt: growth ? growthAt : () => null,
        deadAt,
        evalLocalForces: (x, z) => evalLocalForcesGpu(x, z),
        standNoise,
        noise,
        hash21,
        light,
        inShade,
        rootDark,
        skyOpen,
        gustLightAt,
        uCamPos,
        uSun,
        uSunTint,
        uShadeTint,
        uEffWind,
        uGust,
        uPhase,
        uWindStep,
        uPixel,
        uAmount,
        uEyeUp,
        uThrough,
        uStraw,
        uEdgeBlendScale,
        uTransGround,
        uGustLight,
        uSunDirect,
        edgeKeep: EDGE_KEEP,
        fringeM,
        standSun: STAND_SUN,
        seedPatchM: SEED_PATCH_M,
        seedDriftM: SEED_DRIFT_M,
        groundPlanes: (pad) => groundPlanes(uProjView.value.elements, uFrustumPad.value.x, uFrustumPad.value.y, pad),
      })
    : null;

  const createSpecimen = (at: { x: number; y: number; z: number }): Specimen => {
    const object = new THREE.Group();
    /** A plant of the specimen: where it stands from the centre (m), its cell for the shader's hashes, and its own luck. */
    interface Plant { x: number; z: number; cx: number; cz: number; luck: number; tallLuck: number; turn: number; out: number }
    let plants: Plant[] = [];
    let kind: SpecimenKind = "plant";
    let speciesRow = 0;
    let mesh: THREE.Mesh | null = null;
    let state: THREE.InstancedBufferAttribute | null = null;
    let shape: THREE.InstancedBufferAttribute | null = null;
    let colour: THREE.InstancedBufferAttribute | null = null;
    const size = { radius: 0.05, height: 0.05 };
    const clear = () => {
      if (!mesh) return;
      object.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh = null;
    };
    const set = (nextKind: SpecimenKind, nextRow: number, seed = 1) => {
      clear();
      kind = nextKind;
      speciesRow = Math.min(current.length - 1, Math.max(0, nextRow));
      let h = (seed * 2654435761) >>> 0;
      const rnd = () => {
        h = (h + 0x6d2b79f5) >>> 0;
        let t = Math.imul(h ^ (h >>> 15), 1 | h);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const plant = (x: number, z: number, out: number): Plant => ({ x, z, cx: Math.floor(rnd() * 1000), cz: Math.floor(rnd() * 1000), luck: rnd(), tallLuck: rnd(), turn: rnd() * Math.PI * 2, out });
      plants = [];
      if (kind === "clump") {
        // A clump as the field grows one: plants a couple of centimetres apart about a centre, thinning out at its rim.
        const radius = Math.min(0.6, uLook.value.x * 0.5);
        const step = (layers.near[1] ?? layers.peak).spacing;
        const n = Math.ceil(radius / step);
        for (let j = -n; j <= n && plants.length < 7000; j++) {
          for (let i = -n; i <= n && plants.length < 7000; i++) {
            const x = (i + rnd() - 0.5) * step;
            const z = (j + rnd() - 0.5) * step;
            const d = Math.hypot(x, z);
            if (d < radius) plants.push(plant(x, z, d / radius));
          }
        }
      } else plants.push(plant(0, 0, 0));

      const fine = kind !== "tuft";
      const blades = kind === "blade" ? 1 : kind === "tuft" ? layers.far.blades : (layers.near[0] ?? layers.peak).blades;
      // (Seen close, a leaf wants more joints than a field gives it; a clump's leaves are many, and get fewer.)
      const geo = bladeGeometry(blades, fineRings(fine ? FINE_RINGS : TUFT_RINGS, kind === "clump" ? 6 : 14), fine);
      const placeData = new Float32Array(plants.length * 4);
      plants.forEach((p, i) => placeData.set([at.x + p.x, at.z + p.z, p.cx, p.cz], i * 4));
      state = new THREE.InstancedBufferAttribute(new Float32Array(plants.length * 4), 4);
      shape = new THREE.InstancedBufferAttribute(new Float32Array(plants.length * 4), 4);
      colour = new THREE.InstancedBufferAttribute(new Float32Array(plants.length * 4), 4);
      for (const a of [state, shape, colour]) a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute("aGrassPlace", new THREE.InstancedBufferAttribute(placeData, 4));
      geo.setAttribute("aGrassState", state);
      geo.setAttribute("aGrassShape", shape);
      geo.setAttribute("aGrassColor", colour);
      geo.instanceCount = plants.length;
      const mat = leafMaterial(() => {
        const placed = attribute("aGrassPlace", "vec4");
        const hcell = vec2(placed.z, placed.w);
        return { hcell, r0: hashCell(hcell), xz: vec2(placed.x, placed.y) };
      }, { fine, field: false, range: 0, folded: fine }, "Specimen");
      mesh = new THREE.Mesh(geo, mat);
      mesh.name = "grass-specimen";
      mesh.frustumCulled = false;
      object.add(mesh);
      update(uTime.value);
    };
    const smooth = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const base = new THREE.Color();
    const update = (timeS: number) => {
      const s = current[speciesRow];
      if (!mesh || !state || !shape || !colour || !s) return;
      const fine = kind !== "tuft";
      // Lit as level ground is (see `light`), and blown as the field is, without its travelling gusts.
      base.set(s.color);
      const lit = litUpCpu();
      const wind = uWind.value;
      const windy = Math.min(1.7, Math.max(0, wind.z / 8));
      const windTakes = smooth(0.075, 0.17, s.height) * (1 - s.stiffness) * 1.4;
      const clumped = s.clump * 0.5;
      let top = 0;
      plants.forEach((p, i) => {
        const gust = 0.5 + 0.5 * Math.sin(timeS * (0.9 + wind.z * 0.12) + p.x * 1.7 + p.z * 1.1);
        const blow = windy * (0.1 + gust * 0.42) * windTakes;
        const inClump = kind === "clump";
        // (A clump stands tallest at its centre and leans out from it; its rim thins out.)
        const d2 = p.out * p.out * 0.25;
        const clumpTall = inClump ? 1.1 * (1.08 + (0.85 - 1.08) * smooth(0.05, 0.6, d2 * 4)) : 1;
        const grows = !inClump || p.luck < s.density * (1 - smooth(0.7, 1, p.out));
        const disorderTall = fine ? 1 + (0.74 + 0.52 * p.tallLuck - 1) * s.disorder : 1;
        const tall = grows ? s.height * disorderTall * (1 + (clumpTall - 1) * clumped) * (0.78 + p.tallLuck * 0.3 + (inClump ? 0 : 0.15)) : 0;
        const outX = p.out > 1e-6 ? p.x / Math.hypot(p.x, p.z) : 0;
        const outZ = p.out > 1e-6 ? p.z / Math.hypot(p.x, p.z) : 0;
        const chaos = inClump && fine ? 0.24 * s.disorder : 0;
        state!.setXYZW(i, wind.x * blow + outX * p.out * 0.22 * clumped + Math.cos(p.turn) * chaos, wind.y * blow + outZ * p.out * 0.22 * clumped + Math.sin(p.turn) * chaos, tall, (gust - 0.5) * Math.min(windTakes, 1));
        shape!.setXYZW(i, speciesRow, fine ? 0 : REACH_MAX, 1, 1);
        colour!.setXYZW(i, base.r * lit[0], base.g * lit[1], base.b * lit[2], at.y);
        top = Math.max(top, s.heightCap ? Math.min(s.height, tall) : tall * (1 + s.heightSpread * 0.5));
      });
      state.needsUpdate = shape.needsUpdate = colour.needsUpdate = true;
      size.height = Math.max(0.01, top);
      // (A tuft's blades stand up to its reach from its root.)
      size.radius = kind === "clump" ? Math.min(0.6, uLook.value.x * 0.5) : kind === "tuft" ? REACH_MAX : Math.max(0.02, top * 0.6);
    };
    return {
      object,
      set,
      update,
      get radius() {
        return size.radius;
      },
      get height() {
        return size.height;
      },
      dispose: clear,
    };
  };

  /**
   * What a ground picture is drawn of (`bakeGround`): the species' plants laid over in a tile, by the row's own
   * luck. Each plant is drawn nine times, a tile apart, so what hangs over one edge comes in at the other.
   * `each(i, x, z, cx, cz, lean x, lean z, tall, r, g, b, depth)` for each plant in turn.
   */
  const bakePlants = (s: Species, rowIndex: number) => {
    const tile = Math.max(0.05, s.groundTile);
    let seed = (rowIndex + 1) * 2654435761;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // Enough leaves to lie four deep over the ground, as a sward's do: by the leaf's own breadth and length.
    const lying = 1.5;
    const leafArea = Math.max(1e-6, (s.width + s.widthSpread * 0.5) * s.height * lying * 0.8);
    const plants = Math.round(Math.min(BAKE_PLANTS_MOST, Math.max(300, ((4 * Math.min(2, Math.max(0.1, s.density)) * tile * tile) / leafArea / PLANT_LEAVES))));
    const base = new THREE.Color(s.color);
    const lit = litUpCpu();
    return {
      tile,
      plants,
      // (What shows through the leaves is the bottom of the pile, in its shade.)
      floor: new THREE.Color(base.r * lit[0] * 0.3, base.g * lit[1] * 0.3, base.b * lit[2] * 0.3),
      each(fn: (i: number, x: number, z: number, cx: number, cz: number, lx: number, lz: number, tall: number, r: number, g: number, b: number, depth: number) => void) {
        for (let i = 0; i < plants; i++) {
          const x = rnd() * tile;
          const z = rnd() * tile;
          const cx = Math.floor(rnd() * 1000);
          const cz = Math.floor(rnd() * 1000);
          const turn = rnd() * Math.PI * 2;
          // Laid over, each its own way: some nearly flat, some half up.
          const over = (0.5 + rnd() * 1.6) * lying * 0.6;
          const tall = s.height * (0.8 + rnd() * 0.4);
          // (The lower in the pile, the more in the shade of the rest.)
          const depth = rnd();
          const tone = (0.5 + 0.6 * depth) * (0.9 + rnd() * 0.2);
          fn(i, x, z, cx, cz, Math.cos(turn) * over, Math.sin(turn) * over, tall, base.r * lit[0] * tone, base.g * lit[1] * tone, base.b * lit[2] * tone, depth * s.height * 0.5);
        }
      },
    };
  };
  /** A camera straight over a picture's tile. */
  const bakeCamera = (tile: number) => {
    const above = new THREE.OrthographicCamera(-tile / 2, tile / 2, tile / 2, -tile / 2, 0.1, 50);
    above.position.set(tile / 2, 20, tile / 2);
    above.up.set(0, 0, -1);
    above.lookAt(tile / 2, 0, tile / 2);
    return above;
  };

  /**
   * What the ground pictures are made with on the graphics card, made once a grass and kept: one leaf
   * shader for every species (its height and which of its two pictures as uniforms), the plants in one
   * buffer, and the pictures drawn into, put together, measured and copied from. (Those pictures, 20 MB of
   * the card, are its only while pictures are being made: `letGo`. The shader and its pipeline are kept,
   * which are what takes time to make again.)
   * (The pictures are byte for byte those `bakeOneRead` makes, and so those of 0.1.6: lab/grounds.html.
   * What the leaf shader works out must come in as `bakeOneRead`'s attributes did, a value to each plant:
   * the species' row and shape as a uniform instead changed a pixel or so in some pictures, by a step.)
   */
  type BakeKit = ReturnType<typeof makeBakeKit>;
  let bakeKit: BakeKit | null = null;
  const makeBakeKit = () => {
    // Each plant's five: x a tile before, at and after its place, and its cell's x; the same in z; its lean
    // (x, z) and height; its lit colour and depth in the pile; its species' row and shape (`aGrassShape`).
    // Worked out on the processor, as the picture drawn by `bakeOneRead` has them, nine copies of each made
    // by the shader.
    const plantAttr = new THREE.StorageBufferAttribute(BAKE_PLANTS_MOST * 5, 4);
    const plantStore = storage(plantAttr, "vec4", BAKE_PLANTS_MOST * 5).toReadOnly();
    const uPileTall = uniform(1);
    const geo = bladeGeometry(PLANT_LEAVES, FINE_RINGS);
    const place = () => {
      const copy = uint(instanceIndex).mod(9);
      const base = uint(instanceIndex).div(9).mul(5);
      const px = plantStore.element(base) as unknown as Vec4;
      const pz = plantStore.element(base.add(1)) as unknown as Vec4;
      const across = copy.mod(3);
      const along = copy.div(3);
      const x = across.equal(uint(0)).select(px.x, across.equal(uint(1)).select(px.y, px.z));
      const z = along.equal(uint(0)).select(pz.x, along.equal(uint(1)).select(pz.y, pz.z));
      const hcell = vec2(px.w, pz.w);
      return {
        hcell,
        r0: hashCell(hcell),
        xz: vec2(x, z),
        plant: { st: plantStore.element(base.add(2)) as unknown as Vec4, sh: plantStore.element(base.add(4)) as unknown as Vec4, col: plantStore.element(base.add(3)) as unknown as Vec4 },
      };
    };
    const mat = leafMaterial(place, { fine: true, field: false, range: 0, spin: true }, "Bake");
    mat.fog = false;
    // The second picture, by the same shader: each leaf painted by how high it is there, the pile's relief.
    const uRelief = uniform(0);
    mat.colorNode = uRelief.greaterThan(0.5).select(vec4(vec3(clamp(positionWorld.y.div(uPileTall), float(0), float(1))), 1), mat.colorNode as Vec4);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const target = () => new THREE.RenderTarget(GROUND_SIZE, GROUND_SIZE, { type: THREE.UnsignedByteType, depthBuffer: true });
    const colourTarget = target();
    const reliefTarget = target();
    const virtual = pileAtlas?.baker(reliefTarget.texture);
    // Put together: the colour, drawn in linear light, as sRGB (each byte through `LINEAR_TO_SRGB`, as the
    // processor did it), and the relief in alpha. Into a picture of its own, which is copied into the layer.
    const sRGB = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) sRGB[i * 4] = LINEAR_TO_SRGB(i / 255);
    const sRGBTex = new THREE.DataTexture(sRGB, 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    sRGBTex.needsUpdate = true;
    const wholeTarget = new THREE.RenderTarget(GROUND_SIZE, GROUND_SIZE, { type: THREE.UnsignedByteType, depthBuffer: false });
    const at = ivec2(screenCoordinate.xy);
    const lit = textureLoad(colourTarget.texture, at) as unknown as Vec4;
    const toSRGB = (c: THREE.Node<"float">) => (textureLoad(sRGBTex, ivec2(int(round(c.mul(255))), int(0))) as unknown as Vec4).x;
    const wholeMat = new THREE.MeshBasicNodeMaterial({ fog: false });
    // (Not opaque: an opaque material's alpha is made 1.)
    wholeMat.blending = THREE.NoBlending;
    wholeMat.toneMapped = false;
    wholeMat.colorNode = vec4(toSRGB(lit.x), toSRGB(lit.y), toSRGB(lit.z), (textureLoad(reliefTarget.texture, at) as unknown as Vec4).x);
    const whole = new THREE.QuadMesh(wholeMat);
    // Its mean colour (linear), for the species' table: each row of the picture summed, into the row's slot.
    const sumAttr = toCard.make(MAX_SPECIES * GROUND_SIZE, 4);
    const sumStore = storage(sumAttr, "vec4", MAX_SPECIES * GROUND_SIZE);
    const uSumRow = uniform(0, "uint");
    const sum = Fn(() => {
      const y = int(instanceIndex);
      const acc = vec3(0).toVar();
      Loop(GROUND_SIZE, ({ i }: { i: Int }) => {
        const c = (textureLoad(wholeTarget.texture, ivec2(i, y)) as unknown as Vec4).xyz;
        acc.addAssign(mix(c.div(12.92), pow(c.add(0.055).div(1.055), vec3(2.4)), step(vec3(0.04045), c)));
      });
      sumStore.element(uSumRow.mul(GROUND_SIZE).add(uint(instanceIndex))).assign(vec4(acc, 0));
    })().compute(GROUND_SIZE);
    return {
      plantAttr,
      uPileTall,
      uRelief,
      geo,
      scene,
      colourTarget,
      reliefTarget,
      wholeTarget,
      virtual,
      whole,
      sumAttr,
      uSumRow,
      sum,
      /**
       * Let go of the pictures drawn into, once what was drawn has been copied out of them: three makes a
       * target's pictures again when it is next drawn into, as it does for one whose size is changed.
       */
      letGo() {
        virtual?.release();
        colourTarget.dispose();
        reliefTarget.dispose();
        wholeTarget.dispose();
      },
      dispose() {
        sum.dispose();
        geo.dispose();
        mat.dispose();
        plantAttr.dispose?.();
        sumAttr.dispose?.();
        colourTarget.dispose();
        reliefTarget.dispose();
        wholeTarget.dispose();
        virtual?.dispose();
        wholeMat.dispose();
        sRGBTex.dispose();
      },
    };
  };

  let baking = Promise.resolve();
  /** The pictures asked for in this task, made together once it is over (`bakeGround`). */
  let gathering: { renderer: THREE.WebGPURenderer; rows: number[]; done: Promise<void> } | null = null;
  const bakeGround = (renderer: THREE.WebGPURenderer, rowIndex: number): Promise<void> => {
    if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
      // (One at a time: they share the renderer.)
      baking = baking.then(() => bakeOneRead(renderer, rowIndex)).catch((err) => console.warn("[grass] the ground's picture was not made:", err));
      return baking;
    }
    if (gathering && gathering.renderer === renderer) {
      if (!gathering.rows.includes(rowIndex)) gathering.rows.push(rowIndex);
      return gathering.done;
    }
    const asked = { renderer, rows: [rowIndex], done: Promise.resolve() };
    // (After the pictures asked for before, and after this task, so every picture asked for in it is one of these.)
    asked.done = baking
      .then(() => {
        if (gathering === asked) gathering = null;
        return bakeOnCard(renderer, asked.rows);
      })
      .catch((err) => console.warn("[grass] the ground's pictures were not made:", err));
    gathering = asked;
    baking = asked.done;
    return asked.done;
  };
  // Species parameters used for each completed virtual layer.
  const cached: string[] = [];
  let canopyDirtyRows = !!pileAtlas;
  const bakeCanopy = (renderer: THREE.WebGPURenderer) => {
    if (!pileAtlas || !canopyDirtyRows || disposed) return baking;
    if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) return baking;
    canopyDirtyRows = false;
    const rows = current.map((_, i) => i).filter(i => cached[i] !== JSON.stringify(current[i]));
    if (!rows.length) return baking;
    baking = baking.then(() => bakeOnCard(renderer, rows, true)).catch(error => {
      canopyDirtyRows = true;
      console.warn("[grass] virtual canopy bake failed", error);
    });
    return baking;
  };
  const bakeOnCard = async (renderer: THREE.WebGPURenderer, rows: number[], virtualOnly = false) => {
    // (Pictures asked for before the grass was disposed wait their turn behind the others: by then it may be
    // gone, and drawing them would take back the textures just freed.)
    if (disposed) return;
    const todo = rows.filter((r) => current[r] && r < MAX_SPECIES);
    if (todo.length === 0) return;
    const kit = (bakeKit ??= makeBakeKit());
    cardRenderer = renderer;
    if (!virtualOnly) growGround(Math.max(...todo) + 1);
    // (The plants' array is the processor's only while pictures are being made: let go of after, 2.9 MB.)
    if (released(kit.plantAttr)) kit.plantAttr.array = new Float32Array(BAKE_PLANTS_MOST * 5 * 4);
    const plantData = kit.plantAttr.array as Float32Array;
    const made = new Map<number, number>();
    let stretch = performance.now();
    let pause = false;
    for (let n = 0; n < todo.length; n++) {
      // (A host's frames between them, every frame or so: one task drawing many of a course's species is long.)
      if (pause) {
        pause = false;
        await nextTask();
        if (disposed) return;
        stretch = performance.now();
      }
      const rowIndex = todo[n];
      const s = current[rowIndex];
      if (!s) continue;
      if (!virtualOnly) growGround(rowIndex + 1);
      const before = renderer.getRenderTarget();
      try {
        const { tile, plants, floor: pileFloor, each } = bakePlants(s, rowIndex);
        // (In single precision as the attributes of `bakeOneRead` had them: a place a tile on is worked out first.)
        each((i, x, z, cx, cz, lx, lz, tall, r, g, b, depth) => {
          const k = i * 20;
          plantData[k] = x - tile;
          plantData[k + 1] = x;
          plantData[k + 2] = x + tile;
          plantData[k + 3] = cx;
          plantData[k + 4] = z - tile;
          plantData[k + 5] = z;
          plantData[k + 6] = z + tile;
          plantData[k + 7] = cz;
          plantData[k + 8] = lx;
          plantData[k + 9] = lz;
          plantData[k + 10] = tall;
          plantData[k + 11] = 0;
          plantData[k + 12] = r;
          plantData[k + 13] = g;
          plantData[k + 14] = b;
          plantData[k + 15] = depth;
          plantData[k + 16] = rowIndex;
          plantData[k + 17] = 0;
          plantData[k + 18] = 1;
          plantData[k + 19] = 1;
        });
        kit.plantAttr.clearUpdateRanges();
        kit.plantAttr.addUpdateRange(0, plants * 20);
        kit.plantAttr.needsUpdate = true;
        kit.geo.instanceCount = plants * 9;
        kit.uPileTall.value = s.height * PILE_TALL;
        const above = bakeCamera(tile);
        if (!virtualOnly) {
          kit.uRelief.value = 0;
          kit.scene.background = pileFloor;
          renderer.setRenderTarget(kit.colourTarget);
          renderer.render(kit.scene, above);
        }
        kit.uRelief.value = 1;
        kit.scene.background = new THREE.Color(0, 0, 0);
        renderer.setRenderTarget(kit.reliefTarget);
        renderer.render(kit.scene, above);
        pause = n < todo.length - 1 && performance.now() - stretch > BAKE_STRETCH_MS;
        const lastNow = n === todo.length - 1 || pause;
        if (kit.virtual) {
          kit.virtual.write(renderer, rowIndex, tile, lastNow);
          cached[rowIndex] = JSON.stringify(s);
        }
        if (virtualOnly) continue;
        renderer.setRenderTarget(kit.wholeTarget);
        kit.whole.render(renderer);
        renderer.setRenderTarget(before);
        // (The layers' smaller copies made once, after the last of a stretch.)
        groundTex.mipmapsAutoUpdate = lastNow;
        renderer.copyTextureToTexture(kit.wholeTarget.texture, groundTex, null, new THREE.Vector3(0, 0, rowIndex));
        groundTex.mipmapsAutoUpdate = true;
        kit.uSumRow.value = rowIndex;
        renderer.compute(kit.sum);
        groundMade[rowIndex]++;
        made.set(rowIndex, groundMade[rowIndex]);
        onCard.add(rowIndex);
      } finally {
        renderer.setRenderTarget(before);
        groundTex.mipmapsAutoUpdate = true;
      }
    }
    // (Every picture is drawn, and the plants' buffer put on the card for each as it was drawn.)
    releaseArray(kit.plantAttr);
    // (And copied into its layer and summed, by commands the card already has: unless more are asked for
    // and waiting their turn, the kit's own pictures go, to be made again for the next.)
    if (!gathering) kit.letGo();
    if (made.size === 0) return;
    const sums = new Float32Array(await renderer.getArrayBufferAsync(kit.sumAttr));
    if (disposed) return;
    for (const [rowIndex, number] of made) {
      if (groundMade[rowIndex] !== number) continue;
      const mean: [number, number, number] = [0, 0, 0];
      for (let y = 0; y < GROUND_SIZE; y++) for (let c = 0; c < 3; c++) mean[c] += sums[(rowIndex * GROUND_SIZE + y) * 4 + c];
      const n = GROUND_SIZE * GROUND_SIZE;
      groundOf[rowIndex] = { mean: [Math.max(0.004, mean[0] / n), Math.max(0.004, mean[1] / n), Math.max(0.004, mean[2] / n)] };
    }
    repack();
    // The pictures read back for `groundLayer`, after this, if the processor keeps them: none is waited for.
    if (keepGround) for (const [rowIndex, number] of made) void readBack(renderer, rowIndex, number);
  };
  /** The reads back of pictures made on the card, by row. */
  const readingBack = new Map<number, Promise<void>>();
  const readBack = (renderer: THREE.WebGPURenderer, rowIndex: number, number: number): Promise<void> => {
    const already = readingBack.get(rowIndex);
    if (already) return already;
    const read = (async () => {
      try {
        if (disposed || groundMade[rowIndex] !== number || !onCard.has(rowIndex)) return;
        const backend = renderer.backend as unknown as { copyTextureToBuffer(t: THREE.Texture, x: number, y: number, w: number, h: number, layer: number): Promise<Uint8Array> };
        const px = new Uint8Array((await backend.copyTextureToBuffer(groundTex, 0, 0, GROUND_SIZE, GROUND_SIZE, rowIndex)).buffer);
        if (disposed || groundMade[rowIndex] !== number || !onCard.has(rowIndex)) return;
        groundPixels!.set(px, rowIndex * GROUND_SIZE * GROUND_SIZE * 4);
        onCard.delete(rowIndex);
      } finally {
        readingBack.delete(rowIndex);
      }
    })();
    readingBack.set(rowIndex, read);
    return read;
  };
  /** A picture made as before 0.2.0, for a renderer without WebGPU: drawn twice, read back and put in by the processor. */
  const bakeOneRead = async (renderer: THREE.WebGPURenderer, rowIndex: number) => {
    // (A picture asked for before the grass was disposed waits its turn behind the others: by then it may be
    // gone, and drawing it would take back the textures just freed.)
    if (disposed) return;
    const s = current[rowIndex];
    if (!s) return;
    const { tile, plants, floor: pileFloor, each } = bakePlants(s, rowIndex);
    const count = plants * 9;
    const place = new Float32Array(count * 4);
    const state = new Float32Array(count * 4);
    const shape = new Float32Array(count * 4);
    const colour = new Float32Array(count * 4);
    each((i, x, z, cx, cz, lx, lz, tall, r, g, b, depth) => {
      for (let c = 0; c < 9; c++) {
        const k = (i * 9 + c) * 4;
        place.set([x + ((c % 3) - 1) * tile, z + (Math.floor(c / 3) - 1) * tile, cx, cz], k);
        state.set([lx, lz, tall, 0], k);
        shape.set([rowIndex, 0, 1, 1], k);
        colour.set([r, g, b, depth], k);
      }
    });
    const geo = bladeGeometry(PLANT_LEAVES, FINE_RINGS);
    geo.setAttribute("aGrassPlace", new THREE.InstancedBufferAttribute(place, 4));
    geo.setAttribute("aGrassState", new THREE.InstancedBufferAttribute(state, 4));
    geo.setAttribute("aGrassShape", new THREE.InstancedBufferAttribute(shape, 4));
    geo.setAttribute("aGrassColor", new THREE.InstancedBufferAttribute(colour, 4));
    geo.instanceCount = count;
    const mat = leafMaterial(() => {
      const placed = attribute("aGrassPlace", "vec4");
      const hcell = vec2(placed.z, placed.w);
      return { hcell, r0: hashCell(hcell), xz: vec2(placed.x, placed.y) };
    }, { fine: true, field: false, range: 0, spin: true }, "BakeRead");
    mat.fog = false;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.background = pileFloor;
    scene.add(mesh);
    const above = bakeCamera(tile);
    const target = new THREE.RenderTarget(GROUND_SIZE, GROUND_SIZE, { type: THREE.UnsignedByteType, depthBuffer: true });
    try {
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, above);
      renderer.setRenderTarget(before);
      const px = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, GROUND_SIZE, GROUND_SIZE)) as Uint8Array;
      if (disposed) return;
      // And again, each leaf painted by how high it is there: the pile's relief.
      mat.colorNode = vec4(vec3(clamp(positionWorld.y.div(s.height * PILE_TALL), float(0), float(1))), 1);
      mat.needsUpdate = true;
      scene.background = new THREE.Color(0, 0, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, above);
      renderer.setRenderTarget(before);
      const tall = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, GROUND_SIZE, GROUND_SIZE)) as Uint8Array;
      if (disposed) return;
      // (Drawn in linear light; kept, as every picture here is, in sRGB.)
      const out = new Uint8Array(GROUND_SIZE * GROUND_SIZE * 4);
      for (let i = 0; i < out.length; i += 4) {
        out[i] = LINEAR_TO_SRGB(px[i] / 255);
        out[i + 1] = LINEAR_TO_SRGB(px[i + 1] / 255);
        out[i + 2] = LINEAR_TO_SRGB(px[i + 2] / 255);
        out[i + 3] = tall[i];
      }
      setGroundLayer(rowIndex, out);
    } finally {
      target.dispose();
      geo.dispose();
      mat.dispose();
    }
  };

  repack();
  const style = { broad: 0, flat: 0 };
  let frame = 0;

  // Flowers (`Species.blooms`): two squares of places a flower could stand, following the eye as the
  // leaves' squares do. Near the eye a flower is its petals, each a small curved surface about the stem's
  // tip, its centre and its stalk; further off it is a dot of its colour, no smaller than most of a pixel.
  // Which places have one, and which flower, is worked out from the place's own number: nothing is kept
  // from one frame to the next. A compute pass works each place out once a frame (whether it has a
  // flower, where its head is, which way it faces) and the drawing reads it, a vertex at a time.
  const BLOOM_NEAR = { count: 96, spacing: 0.11, ahead: 1.5 };
  const BLOOM_FAR = { count: 192, spacing: 0.16, ahead: 8 };
  /** Metres from the eye over which petals give way to dots, and where the dots end. */
  const BLOOM_PETALS_TO = [4.0, 5.0];
  const BLOOM_DOTS_TO = [16, 22];
  /** A place's number for its species and flower: the flower's row and the species' row times this. */
  const BLOOM_KEY = 32;
  /**
   * Where a flower grows (`Flower.colony`), as plants of open grassland do: in colonies, a plant's runners
   * or its own seed about where it took, clumped round a centre and thinning out from it (as a Thomas
   * cluster process has them); the colonies only where the ground suits that flower, which over tens of
   * metres is some ground and not other; and a few strays between colonies, from seed carried further.
   * So most of a stand's ground has none of a flower, some has it thick, and the edge of each is ragged.
   *
   * `COLONY_APART`: how far apart (in colony radii) the centres could stand, where every place for one
   * held one. `COLONY_SHARE`: the share of the ground within a radius of a centre if all did (pi over
   * the square of `COLONY_APART`): a flower's `cover` over it is how many do. `HABITAT_M`: the breadth of
   * the ground that suits a flower or does not. `STRAYS`: how thick the strays are, as a share of a
   * colony's heart. `SHELTER_FROM`, `SHELTER_TO`: the shelter (`WorldLight.shelter`) from which a meadow
   * flower begins to give way, and by which it has gone.
   */
  const COLONY_APART = 3.2;
  const COLONY_SHARE = Math.PI / (COLONY_APART * COLONY_APART);
  const HABITAT_M = 34;
  const STRAYS = 0.035;
  /**
   * A flower's own plant: its heads come up together from one rosette or one stretch of runner, a hand or
   * two across (as a plant creeps 1 to 27 cm a year: `Flower.colony`). The ground is squared off this
   * broad (m) and a share of its squares (`PLANT_SHARE`) hold a plant, the flowers of those that do
   * standing as thick as all would have.
   */
  const PLANT_M = 0.26;
  const PLANT_SHARE = 0.4;
  /**
   * How a flower's flowering falls with the light it goes without (`WorldLight.shelter`): by this for each
   * tenth of the open's light lost, as meadow herbs at a forest's edge (the chance of one flowering fell
   * 21 and 35 per cent a tenth at two sites, Celis et al. 2019); and none below its least light
   * (`Flower.light`).
   */
  const FLOWERING_PER_TENTH = 0.72;
  /**
   * How thick a flower stands at a place for its colonies, 0.. (1 the heart of a middling colony): the
   * nearest of the colonies about it, each kept if it suits (`kept`, by the ground at its own centre),
   * its own size and its own thickness, plus the strays. Within a shader function (`Fn`).
   */
  const colonyAt = (xz: Vec2, radius: THREE.Node<"float">, kept: (centre: Vec2) => THREE.Node<"float">, salted: Vec2): THREE.Node<"float"> => {
    const cellM = radius.mul(COLONY_APART);
    const g = xz.div(cellM);
    const home = floor(g);
    const thick = float(0).toVar();
    // (The nine squares about the place, a row at a time: a shader loop, not nine copies of its body. `salted`: the
    // colony's salt (`colonySalt`), as the two numbers the squares' hashes are moved by.)
    namedLoop(int(9), "colonyCell", (colonyCell) => {
      {
        const cell = home.add(vec2(float(colonyCell.mod(3)).sub(1), float(colonyCell.div(3)).sub(1)));
        const hc = mod(cell, float(4096)).add(salted);
        // (Somewhere in its square, not on its edge; most small and a few large; some thick, some thin.)
        const centre = cell.add(vec2(hash21(hc.add(1.3)), hash21(hc.add(7.9))).mul(0.7).add(0.15)).mul(cellM);
        const reach = radius.mul(exp(hash21(hc.add(4.1)).sub(0.5).mul(1.3)));
        const heart = mix(float(0.55), float(1.45), hash21(hc.add(9.7)));
        const there = step(hash21(hc.add(2.9)), kept(centre));
        const d2 = dot(xz.sub(centre), xz.sub(centre)).div(reach.mul(reach));
        thick.assign(max(thick, heart.mul(exp(d2.mul(-1.6))).mul(there)));
      }
    });
    return thick;
  };
  /**
   * The squares of places for flowers (the near one and the far one), and the one pass that works them all out.
   * `from` and `to`: the distances from the eye (m) between which a square's flowers are drawn at all; a place
   * outside them is not worked out. (One pass for both, each in its own stretch of the buffers: they are always
   * worked out together, and before 0.2.5 each was a pipeline of its own, the same code with its numbers changed.)
   */
  const bloomSites = (squares: { count: number; spacing: number; ahead: number; from: number; to: number }[]) => {
    const totals = squares.map((L) => L.count * L.count);
    const [nearTotal] = totals;
    const total = totals[0] + totals[1];
    // What the pass leaves for each flower: its root and which flower it is (`BLOOM_KEY`), its head and its own
    // luck, the way its head faces and how tall it stands.
    const rootAttr = toCard.make(total, 4);
    const headAttr = toCard.make(total, 4);
    const upAttr = toCard.make(total, 4);
    const rootStore = storage(rootAttr, "vec4", total);
    const headStore = storage(headAttr, "vec4", total);
    const upStore = storage(upAttr, "vec4", total);
    // Few places hold a flower (well under one in fifty). As the leaves' squares do (`makeLayer`), the pass
    // writes each flower into the next free place in the buffers and counts them into the draw's own
    // arguments, so the draw is of the flowers alone and an empty place costs no vertex. (Four storage
    // buffers of its own, and the host's heights: a shader stage is sure of only eight.) The squares' draws are
    // the grass's last two (`drawArgs`).
    const firstDraw = DRAWS - 2;
    const compute = Fn(() => {
      // (Which square the place is of, and its numbers: the near square's places first, then the far one's.)
      const isFar = instanceIndex.greaterThanEqual(uint(nearTotal));
      const bySquare = (of: (L: (typeof squares)[number]) => number) => isFar.select(float(of(squares[1])), float(of(squares[0])));
      const idx = float(instanceIndex.sub(isFar.select(uint(nearTotal), uint(0))));
      const count = bySquare((L) => L.count);
      const spacing = bySquare((L) => L.spacing);
      const from = bySquare((L) => L.from);
      const to = bySquare((L) => L.to);
      const gx = mod(idx, count);
      const gz = floor(idx.div(count));
      const middle = vec2(uCamPos.x, uCamPos.z).add(uCamFwd.mul(bySquare((L) => L.ahead)));
      const cell = floor(middle.div(spacing)).add(vec2(gx, gz)).sub(bySquare((L) => L.count * 0.5));
      // (The place's hashes: of its cell within a repeat of 1024, moved by the square's own two numbers and by one
      // of the hash's. Those two come added as one number, as the compiler added them while both were written
      // into the code (before 0.2.5), so the flowers stand where they always have: `placeInSquare` says why.)
      const hcell = mod(cell, float(1024));
      const moved = (by: number) => {
        const sum = (a: number) => (by === 0 ? a : Math.fround(Math.fround(a) + Math.fround(by)));
        return hashCell(hcell.add(vec2(bySquare((L) => sum(L.count * 0.37)), bySquare((L) => sum(L.count * 0.11)))));
      };
      const r0 = moved(0);
      const r1 = moved(31.7);
      const xz = cell.add(vec2(r0, r1)).mul(spacing);
      const here = map.sample(xz);
      const k = int(min(here.species, float(MAX_SPECIES - 1)));
      const ids = row(k, 13);
      const outRoot = vec4(0, 0, 0, -1).toVar();
      const outHead = vec4(0, 0, 0, 0).toVar();
      const outUp = vec4(0, 1, 0, 0).toVar();
      // Most places cannot have a flower, and are found out before the colonies are looked for, which is most
      // of the work: those of no grass or of a species that has no flowers, at the stand's very edge, and those
      // further off than the square's flowers are drawn (by the ground's distance first, which is never more
      // than the eye's; then by the eye's own, for the far dots' near end too). And those behind the eye by
      // more than a flower can reach (`uBloomReach`), which no part of a flower there can be seen from.
      const mayFlower = here.species.lessThanEqual(float(MAX_SPECIES - 0.5))
        .and(max(max(ids.x, ids.y), max(ids.z, ids.w)).greaterThan(-0.5))
        .and(here.edge.greaterThanEqual(0.12))
        .and(length(xz.sub(vec2(uCamPos.x, uCamPos.z))).lessThan(to));
      If(mayFlower, () => {
        const ground = height.sample(xz);
        const root = vec3(xz.x, ground.height, xz.y);
        const away = distance(root, uCamPos);
        const backOk = dot(root.sub(uCamPos), uCamLook).greaterThan(uBloomReach.negate());
        const frustumOk = uDistCull.x.greaterThan(0.5).select(inFrustum(root.add(vec3(0, uBloomReach.mul(0.5), 0)), uBloomReach), backOk);
        const inSight = away.lessThan(to).and(away.greaterThan(from)).and(frustumOk);
        If(inSight, () => {
          const luck = moved(57.1);
          const perM2 = row(k, 14);
          const cover = row(k, 15);
          const site = row(k, 16);
          const inPatches = row(k, 17);
          // Each of the species' flowers in colonies of its own (`colonyAt`), where the ground suits it: by a
          // slow noise of its own (some ground and not other), by the lie of the ground (`Bloom.site`), and out
          // of the trees' shade (`WorldLight.shelter`). Or in the species' patches.
          const world = options.world;
          const open = (at: Vec2, least: THREE.Node<"float">) => {
            if (!world?.shelter) return float(1);
            const lit = float(1).sub(clamp(world.shelter(at), float(0), float(1)));
            return pow(float(FLOWERING_PER_TENTH), float(1).sub(lit).mul(10)).mul(smoothstep(least.sub(0.05), least.add(0.05), lit));
          };
          // (Its plants: the place's square, the squares a little warped so they do not line up.)
          const plantWarp = noise(xz.div(1.3).add(0.19));
          const plantCell = floor(xz.add(vec2(plantWarp.r, plantWarp.b).sub(0.5).mul(PLANT_M)).div(PLANT_M));
          // (Each of the flowers' own numbers, one to a bloom of the species', as they always were: `bloom` picks them.)
          const perBloom = (of: (j: number) => [number, number]) => array(Array.from({ length: MAX_BLOOMS }, (_, j) => vec2(...of(j)))).toVar();
          const habitatAt = perBloom((j) => [0.13 + j * 0.29, 0.61 - j * 0.17]);
          const plantAt = perBloom((j) => [3.7 + j * 1.9, 8.3 - j * 2.3]);
          const colonySalt = perBloom((j) => [(11 + j * 17) * 0.731, (11 + j * 17) * 0.317]);
          const nth = <T,>(v: unknown, j: Int) => (v as { element(i: Int): T }).element(j);
          const habitat = (at: Vec2, j: Int) => {
            const n = noise(at.div(HABITAT_M).add(nth<Vec2>(habitatAt, j)));
            return smoothstep(float(0.36), float(0.64), nth<THREE.Node<"float">>(n, j));
          };
          const patched = smoothstep(float(0.35), float(0.65), inPatch(xz, k));
          // (On the species' tussocks: a tussock grass's flowering stems rise from its tussocks, not the open ground.)
          const clump = nearestClump(xz, k);
          const onTussock = step(float(0.5), tussockOf(clump.best, clump.id, k, here.edge, float(0)));
          const pick = moved(91.7);
          const chosen = float(-1).toVar();
          const upTo = float(0).toVar();
          // (The species' blooms in a shader loop, not a copy of its body for each.)
          namedLoop(int(MAX_BLOOMS), "bloom", (j) => {
            const at = (v: Vec4) => nth<THREE.Node<"float">>(v, j);
            // (How many of the places for a colony hold one: its cover over the share all of them would take, twice
            // that where the ground suits it, as about half of it does; more on the ground's lie it likes.)
            const fRow = int(max(at(ids), float(0)));
            const radius = frow(fRow, 2).w;
            const least = frow(fRow, 4).x;
            const suits = (centre: Vec2) => clamp(at(cover).div(COLONY_SHARE).mul(2).mul(float(1).add(at(site).mul(dryAt(centre)).mul(1.8))), float(0), float(1)).mul(habitat(centre, j)).mul(open(centre, least));
            const aPlant = step(hash21(mod(plantCell, float(4096)).add(nth<Vec2>(plantAt, j))), float(PLANT_SHARE)).div(PLANT_SHARE);
            const thick = colonyAt(xz, radius, suits, nth<Vec2>(colonySalt, j)).add(habitat(xz, j).mul(STRAYS)).mul(open(xz, least)).mul(aPlant);
            // (`where`: 0 in colonies, 1 in the patches, 2 in colonies on the tussocks.)
            const inDrifts = thick.mul(step(float(1e-3), at(cover)));
            const inDrift = mix(mix(inDrifts, patched, step(float(0.5), at(inPatches))), inDrifts.mul(onTussock), step(float(1.5), at(inPatches)));
            // (A place has one flower at most: each flower takes its own share of the places, one after another.)
            upTo.addAssign(at(perM2).mul(bySquare((L) => L.spacing * L.spacing)).mul(inDrift).mul(uAmount).mul(step(float(-0.5), at(ids))));
            chosen.assign(chosen.lessThan(0).and(pick.lessThan(upTo)).select(at(ids), chosen));
          });
          const aliveBase = step(here.species, float(MAX_SPECIES - 0.5)).mul(step(float(0), chosen)).mul(step(float(0.12), here.edge));
          // (Where the grass thins out a flower stands whole or not at all: `key` below is a number, and half of one is another flower's.)
          const alive = (here.density ? aliveBase.mul(step(moved(53.3).add(1e-3), smoothstep(float(0.18), float(0.45), clamp(here.density, float(0), float(1))))) : aliveBase).toVar();
          const f = int(max(chosen, float(0)));
          // How tall it stands: its own height, some more and some less; and in grass as tall as it or taller,
          // drawn up towards the light by as much as two fifths again, and no more: a short flower in long
          // grass stands down among the leaves, half seen or not at all, as it does.
          const own = frow(f, 1).y.mul(mix(float(0.8), float(1.25), luck));
          const tall = own.mul(float(1).add(smoothstep(float(0.5), float(1.5), row(k, 0).x.div(max(own, float(1e-3)))).mul(0.4)));
          // The wind: it nods downwind, further in a gust, and swings a little about that.
          const wDir = normalize(vec2(uWind.x, uWind.y).add(vec2(1e-4, 0)));
          const gustAt = xz.sub(vec2(uGust.x, uGust.y));
          const gust = smoothstep(float(0.3), float(0.72), noise(gustAt.div(61.0)).r);
          const swing = sin(uPhase.y.add(luck.mul(6.2832)).sub(dot(xz, wDir).mul(3.2)));
          const nod = wDir.mul(clamp(uWind.z.div(8), float(0), float(1.7)).mul(float(0.22).add(gust.mul(0.5))).add(swing.mul(0.1).mul(min(uWind.z.div(4), float(1))))).mul(tall).mul(0.4);
          const head = root.add(vec3(nod.x, tall, nod.y));
          If(uThingsBound.w.greaterThan(1e-5).and(alive.greaterThan(0.5)), () => {
            const headPad = frow(f, 0).x.add(frow(f, 0).w).add(0.005);
            eachThing((i) => {
              const c = thingAt(i);
              const r = c.w;
              const clear = thingHow(i).x;
              const cVec = vec3(c.x, c.y, c.z);
              const dXZ = length(xz.sub(vec2(c.x, c.z)));
              const inClear = step(float(1e-4), clear).mul(step(dXZ, clear.mul(0.85)));
              const segDist = pointSegmentDistNode(root, head, cVec);
              If(r.greaterThan(1e-5).and(inClear.greaterThan(0.5).or(segDist.lessThan(r.add(headPad)))), () => {
                alive.assign(float(0));
              });
            });
          });
          // (The head faces up the stalk, each tipped a little its own way.)
          const tip = vec2(moved(13.9), moved(71.3)).sub(0.5).mul(0.5);
          const up = normalize(vec3(nod.x.div(tall).add(tip.x), float(1), nod.y.div(tall).add(tip.y)));
          const key = mix(float(-1), float(f).add(float(k).mul(BLOOM_KEY)), alive);
          outRoot.assign(vec4(root, key));
          outHead.assign(vec4(head, luck));
          outUp.assign(vec4(up, tall));
        });
      });
      If(outRoot.w.greaterThan(-0.5), () => {
        const slot = isFar.select(uint(nearTotal), uint(0)).add(atomicAdd(drawStore.element(isFar.select(uint(firstDraw + 1), uint(firstDraw)).mul(5).add(1)), uint(1)));
        rootStore.element(slot).assign(outRoot);
        headStore.element(slot).assign(outHead);
        upStore.element(slot).assign(outUp);
      });
    })().compute(total).setName("grass-sites");
    const rootRead = storage(rootAttr, "vec4", total).toReadOnly();
    const headRead = storage(headAttr, "vec4", total).toReadOnly();
    const upRead = storage(upAttr, "vec4", total).toReadOnly();
    /** The flower as the drawing of square `which` has it, from what the pass left. */
    const read = (which: number) => {
      const i = instanceIndex.add(uint(which === 0 ? 0 : nearTotal));
      const a = rootRead.element(i) as unknown as Vec4;
      const b = headRead.element(i) as unknown as Vec4;
      const c = upRead.element(i) as unknown as Vec4;
      const root = vec3(a.x, a.y, a.z);
      const kf = floor(max(a.w, float(0)).div(BLOOM_KEY));
      const k = int(kf);
      const f = int(max(a.w, float(0)).sub(kf.mul(BLOOM_KEY)));
      return { xz: vec2(a.x, a.z), root, head: vec3(b.x, b.y, b.z), up: vec3(c.x, c.y, c.z), tall: c.w, luck: b.w, k, f, alive: step(float(-0.5), a.w), away: distance(root, uCamPos) };
    };
    /** Draw `geo` once for each flower the pass found in square `which`. */
    const attach = (geo: THREE.InstancedBufferGeometry, which: number) => {
      geo.instanceCount = totals[which];
      (drawArgs.array as Uint32Array)[(firstDraw + which) * 5] = geo.index!.count;
      geo.setIndirect(drawArgs, (firstDraw + which) * 20);
    };
    return { compute, read, attach, draws: [firstDraw, firstDraw + 1], attrs: [rootAttr, headAttr, upAttr] };
  };
  /**
   * A flower's colour as it is lit there, into the host's air, and no brighter than leaves may be. Its head
   * takes the host's light (`world.light`); its stalk, green as a leaf is, the grass's tint (`stalk` 1).
   */
  const bloomLit = (col: Vec3, xz: Vec2, at: Vec3, up: THREE.Node<"float">, facing: Vec3, stalk: THREE.Node<"float"> = float(0)): Vec3 => {
    const lit = col.mul(light(facing)).mul(mix(inShade(), vec3(1), sunReach(xz, up)));
    const world = options.world;
    const tinted = world?.light && world?.tint ? lit.mul(mix(world.light(xz), world.tint(xz), stalk)) : world?.light ? lit.mul(world.light(xz)) : world?.tint ? lit.mul(world.tint(xz)) : lit;
    const inAir = world?.air ? world.air(tinted, at) : tinted;
    return inAir.mul(min(float(1), uBrightest.div(max(max(inAir.x, inAir.y), max(inAir.z, float(1e-4))))));
  };
  const hidden = vec3(0, -9999, 0);
  // (The petals are gone by the end of their fade; the dots are not drawn before it begins, nor past theirs.)
  const sites = bloomSites([
    { ...BLOOM_NEAR, from: 0, to: BLOOM_PETALS_TO[1] },
    { ...BLOOM_FAR, from: BLOOM_PETALS_TO[0], to: BLOOM_DOTS_TO[1] },
  ]);
  const makeBlooms = () => {
    // Near: `position` is (across, along, which petal), `uv.x` which part: 0 a petal, 1 the centre, 2 the stalk.
    const pos: number[] = [];
    const part: number[] = [];
    const index: number[] = [];
    for (let slot = 0; slot < MAX_PETALS; slot++) {
      const v0 = pos.length / 3;
      for (const along of [0, 0.55, 1]) for (const across of [-1, 1]) { pos.push(across, along, slot); part.push(0, 0); }
      index.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2, v0 + 2, v0 + 3, v0 + 4, v0 + 3, v0 + 5, v0 + 4);
    }
    // (The centre: its top, a ring a third of the way down, and its foot's ring: a dome, a knob or a spike's core.)
    const c0 = pos.length / 3;
    pos.push(0, 0, 0);
    part.push(1, 0);
    for (const along of [CENTRE_SHOULDER, 1]) for (let i = 0; i < 8; i++) { pos.push(Math.cos((i / 8) * Math.PI * 2), along, Math.sin((i / 8) * Math.PI * 2)); part.push(1, 0); }
    for (let i = 0; i < 8; i++) index.push(c0, c0 + 1 + i, c0 + 1 + ((i + 1) % 8));
    for (let i = 0; i < 8; i++) {
      const a = c0 + 1 + i;
      const b = c0 + 1 + ((i + 1) % 8);
      index.push(a, a + 8, b, b, a + 8, b + 8);
    }
    const s0 = pos.length / 3;
    for (const along of [0, 0.5, 1]) for (const across of [-1, 1]) { pos.push(across, along, 0); part.push(2, 0); }
    index.push(s0, s0 + 1, s0 + 2, s0 + 1, s0 + 3, s0 + 2, s0 + 2, s0 + 3, s0 + 4, s0 + 3, s0 + 5, s0 + 4);
    const nearGeo = new THREE.InstancedBufferGeometry();
    nearGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    nearGeo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(part), 2));
    nearGeo.setIndex(index);
    sites.attach(nearGeo, 0);

    const near = (() => {
      const site = sites.read(0);
      const g = positionGeometry;
      const isCentre = step(float(0.5), uv().x).mul(step(uv().x, float(1.5)));
      const isStalk = step(float(1.5), uv().x);
      const shape = frow(site.f, 0);
      const kind = frow(site.f, 1);
      const petals = kind.x;
      // Its form (`Flower.form`): 0 a disc, 1 a spike, 2 an umbel, 3 a bell; and a spike's length or an umbel's breadth.
      const isSpike = step(abs(kind.z.sub(1)), float(0.5));
      const isUmbel = step(abs(kind.z.sub(2)), float(0.5));
      const isBell = step(abs(kind.z.sub(3)), float(0.5));
      const span = kind.w;
      // (Smaller as they give way to the dots, and gone where the dots have taken over.)
      const size = float(1).sub(smoothstep(float(BLOOM_PETALS_TO[0]), float(BLOOM_PETALS_TO[1]), site.away));
      // Which way the head faces: up its stalk, or for a bell, hanging from the stalk's top, out to its own side.
      const hang = normalize(vec3(cos(site.luck.mul(6.2832)).mul(0.9), float(-1), sin(site.luck.mul(6.2832)).mul(0.9)));
      const up = normalize(mix(site.up, hang, isBell));
      const axisX = normalize(cross(up, vec3(0, 0, 1)));
      const axisZ = cross(axisX, up);
      const slot = g.z;
      const along = g.y;
      const own = hashCell(vec2(slot.mul(7.13), site.luck.mul(91.7)));
      // A disc's (and a bell's) petal: out from the centre's rim along its own way, rising as it goes (hanging,
      // if its lift is below nothing), broadest past its middle.
      const angle = slot.add(site.luck).add(own.sub(0.5).mul(0.35)).div(petals).mul(6.2832);
      const out = vec2(cos(angle), sin(angle));
      const reach = shape.w.mul(0.4).add(along.mul(shape.x).mul(mix(float(0.86), float(1.1), own)));
      const broad = shape.y.mul(0.5).mul(mix(float(0.4), float(1), smoothstep(float(0), float(0.55), along))).mul(mix(float(1), float(0.45), smoothstep(float(0.55), float(1), along)));
      // (A flat flower's petals lie out; a ball's curl up and over, so the head is as tall as it is broad.)
      const turnUp = shape.z.mul(1.5708).mul(mix(float(0.85), float(1.2), own));
      const outBy = shape.w.mul(0.4).add(reach.sub(shape.w.mul(0.4)).mul(cos(turnUp.mul(along))));
      const upBy = reach.sub(shape.w.mul(0.4)).mul(sin(turnUp.mul(along))).add(own.sub(0.5).mul(shape.x).mul(0.12).mul(along));
      const flat = out.mul(outBy).add(vec2(out.y.negate(), out.x).mul(g.x).mul(broad));
      const discAt = axisX.mul(flat.x).add(axisZ.mul(flat.y)).add(up.mul(upBy));
      // A spike's or an umbel's floret: one of `petals`, placed by the golden angle so none line up. Up the
      // spike from its foot to its tip, round its core; or over the umbel's top, more of them to its edge and
      // its edge a little lower. Each is a small petal pointing out, raised as far as `lift` says.
      // (Kept in 0..1: the centre's and stalk's vertices carry other numbers where a petal has its slot, and a
      // root of less than nothing is not a number, which a mix by nought does not take away.)
      const t = clamp(slot.add(0.5).div(petals), float(0), float(1));
      const fAngle = slot.mul(2.39996).add(site.luck.mul(6.2832));
      const fOut = axisX.mul(cos(fAngle)).add(axisZ.mul(sin(fAngle)));
      const fSide = axisX.mul(sin(fAngle).negate()).add(axisZ.mul(cos(fAngle)));
      const spikeFoot = up.mul(t.mul(span)).add(fOut.mul(shape.w.mul(0.5)));
      const umbelFoot = fOut.mul(t.sqrt().mul(span)).add(up.mul(float(1).sub(t).mul(span).mul(0.3).add(shape.x.mul(0.2))));
      const fRise = clamp(shape.z, float(0), float(1)).mul(1.5708).mul(mix(float(0.8), float(1.2), own));
      const floretAt = mix(spikeFoot, umbelFoot, isUmbel)
        .add(fOut.mul(cos(fRise)).add(up.mul(sin(fRise))).mul(along.mul(shape.x)))
        .add(fSide.mul(g.x).mul(broad));
      const florets = max(isSpike, isUmbel);
      const petalAt = site.head.add(mix(discAt, floretAt, florets).mul(size));
      // The centre: a low dome, or a knob under the petals (`centreTall`); a spike's core, from its foot to its
      // tip; an umbel has none.
      const rim = shape.w.mul(0.5);
      const centreTall = frow(site.f, 3).w;
      // (A dome is round in profile: its shoulder ring most of its breadth, at two thirds of its height. A spike's
      // core is a blunt cylinder: full breadth from the shoulder down.)
      const domeR = float(1).sub(float(1).sub(along).mul(float(1).sub(along))).sqrt();
      const coreR = min(along.div(CENTRE_SHOULDER), float(1));
      // (An umbel's centre is its body: the many florets too small to draw one by one, a low dome as broad as the head.)
      const centreR = mix(rim.mul(mix(domeR, coreR, isSpike)), span.mul(domeR), isUmbel);
      const domeUp = float(1).sub(along).mul(rim).mul(mix(float(0.45), float(2.2), centreTall)).add(shape.x.mul(max(shape.z, float(0))).mul(0.2)).sub(rim.mul(1.3).mul(centreTall));
      const coreUp = min(float(1).sub(along).div(1 - CENTRE_SHOULDER), float(1)).mul(span).add(rim.mul(0.8).mul(float(1).sub(coreR)));
      const umbelUp = float(1).sub(along).mul(span).mul(0.3);
      const centreAt = site.head.add(axisX.mul(g.x.mul(centreR)).add(axisZ.mul(g.z.mul(centreR))).add(up.mul(mix(mix(domeUp, coreUp, isSpike), umbelUp, isUmbel))).mul(size));
      // The stalk: a thread from the ground to the head, bowed the way the head nods.
      const toEye = normalize(cameraPosition.sub(site.root));
      const side = normalize(cross(toEye, vec3(0, 1, 0)));
      const stalkAt = mix(site.root, site.head, along).add(vec3(0, 1, 0).mul(site.tall.mul(0.06).mul(sin(along.mul(3.1416))))).add(side.mul(g.x).mul(0.0006).mul(float(1).add(site.away.mul(0.6))));
      const gone = site.alive.mul(size).lessThan(0.02).or(isCentre.add(isStalk).lessThan(0.5).and(slot.greaterThanEqual(petals.sub(0.5))));
      const at = gone.select(hidden, isStalk.greaterThan(0.5).select(stalkAt, isCentre.greaterThan(0.5).select(centreAt, petalAt)));
      const petalCol = vec3(frow(site.f, 2).x, frow(site.f, 2).y, frow(site.f, 2).z).mul(mix(float(0.78), float(1.04), along)).mul(mix(float(0.93), float(1.05), own));
      const centreCol = vec3(frow(site.f, 3).x, frow(site.f, 3).y, frow(site.f, 3).z).mul(mix(float(1.08), float(0.8), along));
      const stalkCol = vec3(row(site.k, 4).x, row(site.k, 4).y, row(site.k, 4).z).mul(mix(float(0.55), float(0.95), along));
      const petalFacing = mix(up.add(axisX.mul(out.x).add(axisZ.mul(out.y)).mul(shape.z.mul(along))), up.add(fOut.mul(0.6)), florets);
      const facing = normalize(mix(petalFacing, up, max(isCentre, isStalk)));
      const col = bloomLit(mix(mix(petalCol, centreCol, isCentre), stalkCol, isStalk), site.xz, at, site.tall, facing, isStalk);
      const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !options.world?.air });
      mat.positionNode = at;
      mat.colorNode = vec4(varying(col, "vBloomCol"), 1);
      const mesh = new THREE.Mesh(nearGeo, mat);
      mesh.name = "grass-BloomNear";
      mesh.frustumCulled = false;
      return { mesh, mat };
    })();

    // Far: a dot to a flower, turned to the eye, of the flower's own breadth or most of a pixel.
    const farGeo = new THREE.InstancedBufferGeometry();
    farGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    farGeo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    farGeo.setIndex([0, 1, 2, 1, 3, 2]);
    sites.attach(farGeo, 1);
    const far = (() => {
      const site = sites.read(1);
      const g = positionGeometry;
      const shape = frow(site.f, 0);
      const shows = smoothstep(float(BLOOM_PETALS_TO[0]), float(BLOOM_PETALS_TO[1]), site.away).mul(float(1).sub(smoothstep(float(BLOOM_DOTS_TO[0]), float(BLOOM_DOTS_TO[1]), site.away)));
      // Its outline, as half a breadth across and half a height up: a disc's round; a spike tall and thin (its
      // core and florets across, its length up, standing on the stalk's top); an umbel broad and low.
      const farKind = frow(site.f, 1);
      const isSpikeF = step(abs(farKind.z.sub(1)), float(0.5));
      const isUmbelF = step(abs(farKind.z.sub(2)), float(0.5));
      const discOwn = shape.x.mul(mix(float(1), float(0.55), clamp(shape.z, float(0), float(1)))).add(shape.w.mul(0.4)).mul(0.85);
      const ownW = mix(mix(discOwn, shape.w.mul(0.5).add(shape.x.mul(0.6)), isSpikeF), farKind.w.add(shape.x.mul(0.5)), isUmbelF);
      const ownH = mix(mix(discOwn, farKind.w.mul(0.5), isSpikeF), farKind.w.mul(0.35).add(shape.x.mul(0.5)), isUmbelF);
      const least = site.away.mul(uPixel).mul(0.6);
      const drawnW = max(ownW, least);
      const drawnH = max(ownH, least);
      const toEye = normalize(cameraPosition.sub(site.head));
      // (Facing the eye, or in the head's own plane, its nearer rim turned to the eye a little: never quite a line. A spike stands as it did.)
      const facesEye = normalize(cross(vec3(0, 1, 0), toEye));
      const lies = uFlowersLie.mul(float(1).sub(isSpikeF));
      const plane = normalize(mix(toEye, normalize(site.up.add(toEye.mul(0.1))), lies));
      const side = normalize(mix(facesEye, cross(plane, facesEye.cross(plane)), lies));
      const upOn = cross(plane, side);
      const middle = site.head.add(site.up.mul(farKind.w.mul(0.5).mul(isSpikeF)));
      const at = site.alive.mul(shows).lessThan(0.02).select(hidden, middle.add(side.mul(g.x.mul(drawnW)).add(upOn.mul(g.y.mul(drawnH)))));
      const own = ownW.mul(ownH).sqrt();
      const drawn = drawnW.mul(drawnH).sqrt();
      // (Mostly its petals' colour, a little of its centre's; and a dot drawn larger than the flower is as much fainter, toward the grass it stands in.)
      const flowerCol = mix(vec3(frow(site.f, 2).x, frow(site.f, 2).y, frow(site.f, 2).z), vec3(frow(site.f, 3).x, frow(site.f, 3).y, frow(site.f, 3).z), 0.16);
      const grassCol = vec3(row(site.k, 4).x, row(site.k, 4).y, row(site.k, 4).z);
      const strength = clamp(own.div(drawn), float(0), float(1));
      // (Lying in its plane it is drawn in two colours, its petals' and its middle's. Between a daisy's narrow petals there are
      // gaps, a third of the ring of them, where the grass shows: white by itself it is confetti.)
      const isDisc = float(1).sub(max(isSpikeF, isUmbelF)), rimF = shape.w.mul(0.4);
      const closed = clamp(farKind.x.mul(shape.y).mul(shape.x).mul(0.8).div(shape.x.add(rimF).mul(shape.x.add(rimF)).sub(rimF.mul(rimF)).mul(3.1416).max(1e-7)), float(0), float(1));
      const petalsF = mix(grassCol.mul(0.5), vec3(frow(site.f, 2).x, frow(site.f, 2).y, frow(site.f, 2).z).mul(0.92), mix(float(0.9), closed, isDisc));
      const share = mix(float(0.18), float(1), strength.mul(strength)).mul(shows);
      const litF = (c: Vec3) => bloomLit(mix(grassCol, c, share), site.xz, at, site.tall, site.up);
      const col = litF(mix(flowerCol, petalsF, uFlowersLie));
      const midCol = litF(vec3(frow(site.f, 3).x, frow(site.f, 3).y, frow(site.f, 3).z));
      const midWide = shape.w.mul(0.55).div(discOwn.max(1e-5)).mul(isDisc).mul(float(1).sub(smoothstep(float(0.4), float(0.8), shape.z))).mul(uFlowersLie);
      const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !options.world?.air });
      mat.positionNode = at;
      const round = uv().sub(0.5).mul(2);
      const middleF = varying(midWide, "vBloomDotMid");
      // (Never two edges at one place: what smoothstep gives then is each machine's own affair.)
      const rimOfMid = max(middleF, float(1e-3));
      mat.colorNode = vec4(mix(varying(col, "vBloomDotCol"), varying(midCol, "vBloomDotMidCol"), smoothstep(rimOfMid.mul(1.2), rimOfMid.mul(0.8), length(round)).mul(step(float(1e-3), middleF))), 1);
      mat.maskNode = dot(round, round).lessThan(1);
      const mesh = new THREE.Mesh(farGeo, mat);
      mesh.name = "grass-BloomFar";
      mesh.frustumCulled = false;
      return { mesh, mat };
    })();
    geometries.push(nearGeo, farGeo);
    materials.push(near.mat, far.mat);
    group.add(near.mesh, far.mesh);
    return [near.mesh, far.mesh];
  };
  const bloomMeshes = makeBlooms();
  const baseLayers = all.filter((l) => !l.isLieOnly);
  const stats = { plants: baseLayers.reduce((n, l) => n + l.total, 0), leaves: baseLayers.reduce((n, l) => n + l.leaves, 0), computed: 0, dispatched: 0, trackCells: 0, flowers: BLOOM_NEAR.count * BLOOM_NEAR.count + BLOOM_FAR.count * BLOOM_FAR.count, flowersDrawn: 0, bladeTriangles: 0, courseTexels: 0, courseDraws: 0 };
  const look = { clumpSize: 0.85, macro: 0.3, edgeWobble: 0.03, groundShade: 1, stripes: 1, shadow: 0.6, occlusion: 0.45, fold: 1, relief: 1, leafPixels: 1, depth: 0.5, mown: false, site: 0.5, leafShadows: true, brightest: 4, wet: 0, blooms: true, amount: 1, strains: 0.5, drought: 0, wild: 1, growth: 1, gustLight: 1, through: [1.25, 1.4, 0.05] as [number, number, number], flowersLie: 0, straw: "#b9ac80", canopy: !!canopy, stillwater: !!stillwater, groundTruth: !!truth, courseScale: !!clips, mowingEdges: !!edges, edgeShadows: true, edgeHighlights: true, edgeOverhang: true, cutTexture: true, edgeFilter: true, macroRealism: !!macro, bladeProfile: true, transmission: true, microShadows: true, motionFilter: true, turfDetail: !!turfDetail, livingRough: !!livingRough, stochasticGround: !!stochastic, bare };
  const fwd = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const shadowAt = new THREE.Vector3();
  const shadowRight = new THREE.Vector3();
  const shadowUp = new THREE.Vector3();
  let shadowTurn = 0;
  let shadowSkip = 0;
  const bufferSize = new THREE.Vector2();

  // The compute passes, which own pipelines and bind groups in the renderer: none is freed unless disposed by
  // name. (Once more after `dispose` if a `prepare` made them after it.)
  const computePasses = () => [trackPass, resetDraws, sites.compute, fineForm.compute, tuftForm.compute, ...(streaks ? [streaks.compute] : [])];
  const disposePasses = () => {
    for (const form of [fineForm, tuftForm]) {
      form.compute.dispose();
      for (const a of form.attrs) a.dispose();
    }
    resetDraws.dispose();
    drawArgs.dispose();
    // (The trample grid's buffer is the renderer's until disposed: emptying its array frees nothing on the card.)
    trackPass.dispose();
    trackAttr.dispose();
    sites.compute.dispose();
    for (const a of sites.attrs) a.dispose();
  };
  const prepared = new WeakMap<THREE.WebGPURenderer, Promise<void>>();

  const grass: Grass = {
    object: group,
    environment: { sun: uSun.value, sunTint: uSunTint.value, shadeTint: uShadeTint.value, wind: uWind.value },
    style,
    look,
    setImprints(strokes) { imprints?.set(strokes); },
    setTrail(points) {
      const n = Math.min(points.length, MAX_TRAIL);
      for (let i = 0; i < n; i++) (trail.array[i] as THREE.Vector4).set(points[i].x, points[i].z, points[i].radius, points[i].at);
      uTrailCount.value = n;
    },
    setStir(stir) {
      if (stir) uStir.value.set(stir.x, stir.z, stir.dx, stir.dz);
      else uStir.value.set(0, 0, 0, 0);
    },
    setForces(forces) {
      forceCount = packWindForces(forces, forceData);
      for (let i = 0; i < MAX_WIND_FORCES * 2; i++) {
        forceRows[i].set(forceData[i * 4], forceData[i * 4 + 1], forceData[i * 4 + 2], forceData[i * 4 + 3]);
      }
      uWindStep.value.w = forceCount;
    },
    setThings(list) {
      let count = 0;
      let activeSlots = 0;
      let maxKeepSeen = 0;
      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      for (let i = 0; i < MAX_THINGS; i++) {
        const t = list[i];
        if (t) {
          const r = t.flat ? 0 : Math.max(0, t.radius);
          const keep = t.flat ? 0 : t.keepSeen === true ? 0.5 : Math.min(1, Math.max(0, t.keepSeen || 0));
          if (r > 1e-5) {
            count++;
            activeSlots = i + 1;
            maxKeepSeen = Math.max(maxKeepSeen, keep);
            sumX += t.x;
            sumY += t.y;
            sumZ += t.z;
          }
          // (A flat place has no sphere: its radius is kept apart, and what is done about a sphere finds none.)
          thingAtV[i].set(t.x, t.y, t.z, r);
          thingHowV[i].set(t.flat ? 0 : Math.max(0, t.clear ?? 0), keep, t.flat ? Math.max(0, t.radius) : 0, 0);
        } else {
          thingAtV[i].set(0, -9999, 0, 0);
          thingHowV[i].set(0, 0, 0, 0);
        }
      }
      uThingCount.value = activeSlots;
      if (count === 0) {
        uThingsBound.value.set(0, -9999, 0, 0);
        uThingsKeepSeen.value = 0;
      } else {
        const cx = sumX / count;
        const cy = sumY / count;
        const cz = sumZ / count;
        let maxR = 0;
        for (let i = 0; i < MAX_THINGS; i++) {
          const v = thingAtV[i];
          if (v.w > 1e-5) maxR = Math.max(maxR, Math.hypot(v.x - cx, v.y - cy, v.z - cz) + v.w);
        }
        uThingsBound.value.set(cx, cy, cz, maxR);
        uThingsKeepSeen.value = maxKeepSeen > 1e-4 ? 1 : 0;
      }
    },
    mapChanged() {
      clips?.invalidate();
      streaks?.invalidate();
      canopyDirty = 2;
    },
    moved(next) {
      clips?.invalidate();
      streaks?.invalidate();
      const bounds = map.bounds;
      if (!bounds !== !reach) throw new Error(`moved: the map ${bounds ? "has bounds now, and had none" : "has no bounds now, and had"} when the grass was made`);
      reach = bounds;
      putReach();
      if (next?.species) grass.setSpecies(next.species);
      // (As a grass just made: nothing has gone through it, nothing lies in it, the air is still.)
      grass.setTrail([]);
      grass.setImprints([]);
      grass.setStir(null);
      grass.setForces([]);
      grass.setThings([]);
      uTrackFresh.value = 1;
      trackStamped = false;
      // (As they were made: a Vector4 is made with w 1, and the phases run on from there.)
      for (const v of forceRows) v.set(0, 0, 0, 1);
      lastTimeS = null;
      gustPhase = 0;
      uGust.value.set(0, 0, 0, 1);
      uPhase.value.set(0, 0, 0, 1);
      // (Its pictures of the canopy and of the leaves' shadows are drawn again before they are read.)
      frame = 0;
      canopyDirty = 2;
      nearAt = null;
      uNearRect.value.set(0, 0, -1, -1);
      shadowTurn = 0;
      shadowSkip = 0;
      uShadowOn.value = 0;
    },
    setSpecies(list) {
      if (list.length > MAX_SPECIES) throw new Error(`At most ${MAX_SPECIES} species, got ${list.length}`);
      clips?.invalidate();
      streaks?.invalidate();
      if (pileAtlas) {
        canopyDirtyRows = true;
        for (let i = 0; i < MAX_SPECIES; i++) {
          if (i < list.length && cached[i] === JSON.stringify(list[i])) continue;
          pileAtlas.invalidate(i);
          cached[i] = "";
        }
        cached.length = list.length;
        pileAtlas.grow(list.length, cardRenderer ?? drawnWith ?? undefined);
      }
      current = list;
      repack();
      const cut = anyCutout(list);
      for (const t of tuftMasks) {
        const want = cut ? t.mask : null;
        if (t.mat.maskNode !== want) {
          t.mat.maskNode = want;
          t.mat.needsUpdate = true;
        }
      }
    },
    setLeafTextures(pictures) {
      const names = Object.keys(pictures);
      if (names.length > MAX_LEAF_TEXTURES) throw new Error(`At most ${MAX_LEAF_TEXTURES} leaf pictures, got ${names.length}`);
      const canvas = new OffscreenCanvas(LEAF_TEXTURE_W, LEAF_TEXTURE_H);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      leafLayers.clear();
      names.forEach((name, layer) => {
        ctx.clearRect(0, 0, LEAF_TEXTURE_W, LEAF_TEXTURE_H);
        ctx.drawImage(pictures[name], 0, 0, LEAF_TEXTURE_W, LEAF_TEXTURE_H);
        const px = ctx.getImageData(0, 0, LEAF_TEXTURE_W, LEAF_TEXTURE_H).data;
        const rowBytes = LEAF_TEXTURE_W * 4;
        // (The picture's bottom row first: the leaf's root.)
        for (let y = 0; y < LEAF_TEXTURE_H; y++) leafPixels.set(px.subarray((LEAF_TEXTURE_H - 1 - y) * rowBytes, (LEAF_TEXTURE_H - y) * rowBytes), layer * rowBytes * LEAF_TEXTURE_H + y * rowBytes);
        leafLayers.set(name, layer);
      });
      leafTex.needsUpdate = true;
      repack();
    },
    async countDrawn(renderer) {
      const args = new Uint32Array(await renderer.getArrayBufferAsync(drawArgs));
      let plants = 0;
      let triangles = 0;
      const count = (draw: number) => {
        const instances = args[draw * 5 + 1];
        plants += instances;
        triangles += (args[draw * 5] / 3) * instances;
      };
      for (const l of all) if (l.mesh.visible) {
        count(l.draw);
        if (l.flatDraw !== undefined) count(l.flatDraw);
      }
      stats.bladeTriangles = triangles;
      let flowers = 0;
      if (bloomMeshes[0].visible) for (const d of sites.draws) flowers += args[d * 5 + 1];
      stats.flowersDrawn = flowers;
      return plants;
    },
    createSpecimen,
    setGroundPicture(rowIndex, picture) {
      if (picture === null) return setGroundLayer(rowIndex, null);
      const canvas = new OffscreenCanvas(GROUND_SIZE, GROUND_SIZE);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(picture, 0, 0, GROUND_SIZE, GROUND_SIZE);
      // (A picture brings no heights: what is lighter in it is taken to stand higher.)
      const px = ctx.getImageData(0, 0, GROUND_SIZE, GROUND_SIZE).data;
      for (let i = 0; i < px.length; i += 4) px[i + 3] = Math.round(px[i] * 0.3 + px[i + 1] * 0.5 + px[i + 2] * 0.2);
      setGroundLayer(rowIndex, px);
    },
    bakeGround,
    bakeCanopy,
    loadRoughMaterial: () => livingRough?.load() ?? Promise.resolve(),
    groundLayer: groundLayerCopy,
    async readGroundLayer(rowIndex) {
      if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= MAX_SPECIES) return null;
      // (A picture still being made is waited for, then one only on the card is read back.)
      await baking;
      if (keepGround) {
        if (onCard.has(rowIndex) && cardRenderer) await readBack(cardRenderer, rowIndex, groundMade[rowIndex]);
        return groundLayerCopy(rowIndex);
      }
      // (Without a copy on the processor, a copy from the card, which the grass does not keep.)
      const here = groundLayerCopy(rowIndex);
      const renderer = cardRenderer ?? drawnWith;
      if (here || !groundOf[rowIndex] || rowIndex >= groundLayers || !renderer || disposed) return here;
      const tex = groundTex;
      const number = groundMade[rowIndex];
      // (What waits to go to the card goes first.)
      (renderer as unknown as { _textures: { updateTexture(t: THREE.Texture): void } })._textures.updateTexture(tex);
      const backend = renderer.backend as unknown as { copyTextureToBuffer(t: THREE.Texture, x: number, y: number, w: number, h: number, layer: number): Promise<Uint8Array> };
      const px = new Uint8Array((await backend.copyTextureToBuffer(tex, 0, 0, GROUND_SIZE, GROUND_SIZE, rowIndex)).buffer);
      return disposed || groundMade[rowIndex] !== number || tex !== groundTex ? null : px;
    },
    setGroundLayer(rowIndex, pixels) {
      if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= MAX_SPECIES) throw new Error(`setGroundLayer: row ${rowIndex} is not a species' row (0 to ${MAX_SPECIES - 1})`);
      if (pixels !== null && pixels.length !== GROUND_SIZE * GROUND_SIZE * 4) throw new Error(`setGroundLayer: a layer is ${GROUND_SIZE} by ${GROUND_SIZE} RGBA (${GROUND_SIZE * GROUND_SIZE * 4} bytes), got ${pixels.length}`);
      setGroundLayer(rowIndex, pixels);
    },
    update(renderer, camera, timeS, lookAt, pictureHeight) {
      // (What the card has had since the last frame, let go of here; and the ground's pictures put there now if
      // any wait to go, so their pixels are let go of though nothing has drawn the ground yet.)
      toCard.sweep(renderer);
      drawnWith = renderer;
      if (!keepGround && groundPixels) (renderer as unknown as { _textures: { updateTexture(t: THREE.Texture): void } })._textures.updateTexture(groundTex);
      camera.getWorldPosition(eye);
      camera.getWorldDirection(fwd);
      const dt = lastTimeS === null ? 0 : Math.min(0.25, Math.max(0, timeS - lastTimeS));
      lastTimeS = timeS;
      // Translation in metres and rotation in radians per rendered frame.
      // Filter detail, never the rank or position of the plant.
      if (motion) {
        const shift = eye.distanceTo(uCamPos.value), turn = fwd.distanceTo(uCamLook.value);
        if ((!look.courseScale && !look.macroRealism) || !frame || shift >= 2 || turn >= 0.35) {
          motion.amount = 0;
        } else if (shift > 1e-6 || turn > 1e-6) {
          motion.travel.value.subVectors(eye, uCamPos.value);
          motion.turn.value.subVectors(fwd, uCamLook.value);
          motion.amount += (1 - motion.amount) * (1 - Math.exp(-dt * 24));
        } else {
          // Ease out using the last footprint. No frame history is sampled.
          motion.amount *= Math.exp(-dt * 36);
          if (motion.amount < 0.005) motion.amount = 0;
        }
        // Share the camera footprint, gate the two effects once per frame.
        motion.strength.value = look.courseScale ? motion.amount : 0;
        if (macro) {
          turfDetail?.value.set(Number(look.macroRealism && look.turfDetail), +look.microShadows, look.motionFilter ? motion.amount : 0);
          if (look.macroRealism) macro.value.set(+look.bladeProfile, +look.transmission, +look.microShadows, look.motionFilter ? motion.amount : 0);
          else macro.value.set(0, 0, 0, 0);
        }
      }
      const hLen = Math.hypot(fwd.x, fwd.z);
      // (Looking straight down there is no heading: the last one stands.)
      if (hLen > 1e-3) uCamFwd.value.set(fwd.x / hLen, fwd.z / hLen);
      uCamLook.value.copy(fwd);
      const f = uCamFwd.value;
      uCamPos.value.copy(eye);
      // (A perspective camera's projection has 1 / tan(half its field of view) at [5].)
      renderer.getDrawingBufferSize(bufferSize);
      uPixel.value = 2 / Math.max(1e-3, camera.projectionMatrix.elements[5]) / Math.max(1, pictureHeight ?? bufferSize.y);
      {
        // (Half the picture's width as an angle, from the projection's [0], 1 / tan of it; then 12 degrees to
        // spare, and as much again as the eye is pitched down past 15 degrees, half as much once more.)
        const halfWide = Math.atan(1 / Math.max(1e-3, Math.abs(camera.projectionMatrix.elements[0])));
        const down = Math.max(0, Math.asin(Math.min(1, Math.max(-1, -fwd.y))) - (15 * Math.PI) / 180);
        // (Never narrower than the 53 degrees it was: only wider pictures and pictures looking down gain by it.)
        uFineCone.value = Math.min(0.6, Math.cos(Math.min(Math.PI, halfWide + (12 * Math.PI) / 180 + down * 1.5)));
      }
      // The wind's running totals: stateful smoothing + advected gusts phase-locked with flora & trees.
      const wTarget = uWind.value;
      const wEff = uEffWind.value;
      if (dt <= 0) {
        wEff.copy(wTarget);
      } else {
        const alpha = 1 - Math.exp(-dt * 4.5);
        wEff.x += (wTarget.x - wEff.x) * alpha;
        wEff.y += (wTarget.y - wEff.y) * alpha;
        wEff.z += (wTarget.z - wEff.z) * alpha;
      }
      const w = wEff;
      const wLen = Math.hypot(w.x, w.y) || 1;
      const travel = (GUST_PACE + GUST_PACE_PER_MS * Math.max(0, w.z)) * dt;
      const g = uGust.value;
      g.x = (((g.x + (w.x / wLen) * travel) % GUST_REPEAT_M) + GUST_REPEAT_M) % GUST_REPEAT_M;
      g.y = (((g.y + (w.y / wLen) * travel) % GUST_REPEAT_M) + GUST_REPEAT_M) % GUST_REPEAT_M;
      if (dt > 0) {
        gustPhase = (gustPhase + dt * Math.max(w.z, 0.5) * GUST_ADVECT_RATE) % (Math.PI * 2 * 1024);
      }
      uWindStep.value.set(dt, gustPhase, Math.max(0, w.z), forceCount);
      const turn = (phase: number, rate: number) => (phase + rate * dt) % (Math.PI * 2);
      g.z = turn(g.z, 1.05);
      const ph = uPhase.value;
      ph.set(turn(ph.x, 1.3 + 0.22 * w.z), turn(ph.y, 2.1 + 0.2 * w.z), turn(ph.z, 2.3), turn(ph.w, 1.2));
      uTime.value = timeS;
      // The grass's memory: its window about the eye, what each cell keeps of the last frame, and where
      // anything can be stamped in this one.
      uTrackOrigin.value.set(Math.floor(eye.x / TRACK_CELL_M) - TRACK_SIDE / 2, Math.floor(eye.z / TRACK_CELL_M) - TRACK_SIDE / 2);
      const wetNow = Math.min(1, Math.max(0, look.wet));
      imprints?.update(timeS, wetNow, look.stillwater);
      const upAfterS = TRAIL_UP_DRY_S + (TRAIL_UP_WET_S - TRAIL_UP_DRY_S) * wetNow;
      // (Mostly back by `upAfterS`, as the trail's own spring is; the wiped wet over `TRAIL_WIPED_S`.)
      uTrackFade.value.set(Math.exp((-3 * dt) / upAfterS), Math.exp((-3 * dt) / TRAIL_WIPED_S));
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      const take = (x: number, z: number, r: number) => {
        box[0] = Math.min(box[0], x - r);
        box[1] = Math.min(box[1], z - r);
        box[2] = Math.max(box[2], x + r);
        box[3] = Math.max(box[3], z + r);
      };
      const n = uTrailCount.value;
      for (let i = 0; n > 1 && i < n; i++) {
        const q = trail.array[i] as THREE.Vector4;
        if (timeS - q.w <= TRAIL_WIPED_S && q.z > 0) take(q.x, q.y, Math.max(q.z, 0.038) * 2 + TRACK_CELL_M);
      }
      // (A track between two points runs across the box of both, which the points' own boxes cover.)
      for (let i = 0; i < MAX_THINGS; i++) if (thingHowV[i].z > 0) take(thingAtV[i].x, thingAtV[i].z, thingHowV[i].z * 1.1 + TRACK_CELL_M);
      if (box[0] <= box[2]) uTrackBox.value.set(box[0], box[1], box[2], box[3]);
      else uTrackBox.value.set(1, 1, 0, 0);
      uSun.value.normalize();
      syncSun();
      canopy?.update(look.canopy, uSun.value.y);
      if (clips) clips.enabled.value = Number(look.courseScale);
      if (edges && cutTexture) {
        const use = look.courseScale && look.mowingEdges;
        edges.value.set(+(use && look.edgeShadows), +(use && look.edgeHighlights), +(use && look.edgeOverhang), +(use && look.edgeFilter));
        cutTexture.value = +(use && look.cutTexture);
      }
      if (truth) {
        if (truth.enabled.value !== Number(look.groundTruth)) canopyDirty = 2;
        truth.enabled.value = Number(look.groundTruth);
      }
      if (pileAtlas) {
        if ((look.groundTruth || look.courseScale) && canopyDirtyRows) void bakeCanopy(renderer);
        pileAtlas.advance(dt);
      }
      if (stillwater) stillwater.value = Number(look.stillwater);
      uStyle.value.set(style.broad, style.flat);
      uLook.value.set(Math.max(0.05, look.clumpSize), look.macro, look.edgeWobble, look.groundShade);
      uStripes.value = look.stripes;
      uMown.value = look.mown ? 1 : 0;
      uSite.value = look.site;
      uBrightest.value = look.brightest;
      uWet.value = Math.min(1, Math.max(0, look.wet));
      if (stochastic) stochastic.value = +look.stochasticGround;
      if (livingRough) livingRough.enabled.value = +look.livingRough;
      uStrains.value = Math.min(1, Math.max(0, look.strains));
      uDrought.value = Math.min(1, Math.max(0, look.drought));
      uThrough.value.fromArray(look.through);
      uFlowersLie.value = Math.min(1, Math.max(0, look.flowersLie));
      uStraw.value.setFromColor(strawOf.set(look.straw));
      uWild.value = Math.min(1, Math.max(0, Number.isFinite(look.wild) ? look.wild : 1));
      uGustLight.value = Math.min(2, Math.max(0, Number.isFinite(look.gustLight) ? look.gustLight : 1)) * uSunDirect.value;
      uBloomsOn.value = look.blooms && anyBlooms ? 1 : 0;
      for (const m of bloomMeshes) m.visible = look.blooms && anyBlooms;
      uAmount.value = Math.min(1, Math.max(0.05, look.amount));
      uShade.value.set(look.shadow, look.occlusion);
      uDetail.value.set(look.fold, look.relief, look.leafPixels);
      uGrowth.value = Math.max(0, Math.min(1, look.growth));
      uLight.value = look.depth;
      // (The canopy's picture, again every so often: a species may have grown, or the map been painted on.)
      // (Drawn when the species or the map have changed, and every ten seconds or so besides, for a host whose map
      // changes without saying. It was drawn every twentieth frame, which on a still hole is work for nothing.)
      frame++;
      // (In its first ten seconds or so, every twentieth frame as before: a host's map textures may arrive a moment
      // after the grass is made.)
      const redraw = canopyDirty > 0 || frame % (frame < 600 ? 20 : 600) === 0;
      if (canopyTarget && canopyQuad && reach && redraw) {
        canopyDirty = Math.max(0, canopyDirty - 1);
        const before = renderer.getRenderTarget();
        uCanopyRect.value.set(reach.x0, reach.z0, reach.x1, reach.z1);
        renderer.setRenderTarget(canopyTarget);
        canopyQuad.render(renderer);
        renderer.setRenderTarget(before);
      }
      // (The near picture: drawn again when the eye has gone a step from its middle, and whenever the whole is.)
      if (canopyNear && canopyQuad && reach) {
        const cx = Math.round(eye.x / CANOPY_NEAR_STEP) * CANOPY_NEAR_STEP;
        const cz = Math.round(eye.z / CANOPY_NEAR_STEP) * CANOPY_NEAR_STEP;
        if (redraw || !nearAt || nearAt.x !== cx || nearAt.z !== cz) {
          nearAt = { x: cx, z: cz };
          const h = CANOPY_NEAR_M / 2;
          const before = renderer.getRenderTarget();
          uCanopyRect.value.set(cx - h, cz - h, cx + h, cz + h);
          renderer.setRenderTarget(canopyNear);
          canopyQuad.render(renderer);
          renderer.setRenderTarget(before);
          uNearRect.value.set(cx - h, cz - h, cx + h, cz + h);
        }
      }
      uBare.value.set(look.bare.r, look.bare.g, look.bare.b);
      camera.updateWorldMatrix(true, false);
      uProjView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const [padX, padY] = frustumPlanesPad(uProjView.value.elements);
      uFrustumPad.value.set(padX, padY);
      const streaksActive = Boolean(streaks && shown.tufts && shown.farStreaks !== false);
      if (streaks) streaks.enabled = streaksActive;
      uStreaksOn.value = streaksActive ? 1 : 0;
      const horizonOn = distanceFlags.horizonLod && !streaksActive;
      const tr = clampTransitions(transitions);
      const fadeEnd = Math.min(tr.leafFadeEnd, tr.leafFadeStart);
      const tuftFull = Math.max(tr.tuftFull, tr.tuftStart);
      const tgEnd = Math.max(tr.tuftsToGroundEnd, tr.tuftsToGroundStart);
      const hEnd = Math.max(tr.horizonEnd, tr.horizonStart);
      uTransLeafA.value.set(tr.reachScale, tr.falloffPower, tr.leafFadeStart, fadeEnd);
      uTransLeafB.value.set(tr.broadenMax, tr.fineFlatten, tr.heightThinFrom, tr.heightThinLeast);
      uTransTuftA.value.set(tr.tuftStart, tuftFull, tr.tuftMinDist, tr.unseenTufts);
      uTransTuftB.value.set(tr.tuftWidthScale, tr.tuftMinWidth, tr.tuftWidenMax, tr.tuftShadeMatch);
      uTransTuftC.value.set(tr.tuftsToGroundStart, tgEnd, tr.horizonStart, hEnd);
      uTuftShare.value = tr.tuftShare;
      uTransGround.value.set(tr.groundShadeLift, tr.groundDetailTo, tr.groundGrainTo, tr.edgeRamp);
      uTransRelief.value.set(Math.round(tr.groundMarch), tr.groundShadow, tr.groundGraze);
      uEdgeBlendScale.value = tr.edgeBlendScale;
      uDistCull.value.set(
        distanceFlags.frustumCull ? 1 : 0,
        distanceFlags.horizonCull ? 1 : 0,
        distanceFlags.grazingLod ? 1 : 0,
        horizonOn ? 1 : 0,
      );
      uDistGround.value.x = distanceFlags.hexGround ? 1 : 0;
      uDistGround.value.y = distanceFlags.windSheen ? 1 : 0;
      uDistGround.value.z = horizonOn && !softLod ? HORIZON_RANGE : layers.far.range;
      if (clips) {
        const sun = uSun.value;
        const key = [sun.x.toFixed(4), sun.y.toFixed(4), sun.z.toFixed(4), look.mown, look.groundTruth,
          uSunTint.value.toArray().join(","), uShadeTint.value.toArray().join(","),
          look.site, look.drought, look.macro, look.growth, look.strains, look.edgeWobble, look.shadow,
          look.occlusion, look.depth, look.groundShade, tr.edgeBlendScale, mow?.cacheKey?.()].join("/");
        clips.update(renderer, eye, key);
        stats.courseTexels = clips.stats.texels;
        stats.courseDraws = clips.stats.draws;
      }
      far.uFocus.value.set(eye.x + f.x * layers.farAhead, eye.z + f.y * layers.farAhead);
      horizon.uFocus.value.set(eye.x + f.x * HORIZON_AHEAD, eye.z + f.y * HORIZON_AHEAD);
      let nearThing: { x: number; y: number; z: number; r: number; dist: number } | null = null;
      for (let i = 0; i < MAX_THINGS; i++) {
        const tv = thingAtV[i];
        if (tv.w <= 1e-5) continue;
        const dist3d = Math.hypot(tv.x - eye.x, tv.y - eye.y, tv.z - eye.z);
        if (dist3d < 1.8 && (!nearThing || dist3d < nearThing.dist)) {
          nearThing = { x: tv.x, y: tv.y, z: tv.z, r: tv.w, dist: dist3d };
        }
      }
      if (lookAt?.y !== undefined) {
        uEyeUp.value = Math.max(0, eye.y - lookAt.y);
      } else if (nearThing) {
        const gyEst = height.heightAt ? height.heightAt(nearThing.x, nearThing.z) : nearThing.y - nearThing.r;
        uEyeUp.value = Math.max(0, eye.y - gyEst);
      } else if (height.heightAt) {
        const lookDist = Math.max(0.25, Math.min(2.0, -fwd.y > 0.15 ? 1.5 / -fwd.y : 1.0));
        const gyEst = height.heightAt(eye.x + f.x * lookDist, eye.z + f.y * lookDist);
        uEyeUp.value = Math.max(0, eye.y - gyEst);
      }
      if (lookAt?.focus) uThickAt.value.set(lookAt.x, lookAt.y ?? eye.y - uEyeUp.value, lookAt.z, 0);
      else uThickAt.value.set(eye.x, eye.y, eye.z, uEyeUp.value);
      const fovHalf = Math.atan(1 / Math.max(1e-3, camera.projectionMatrix.elements[5]));
      const down = Math.asin(Math.min(1, Math.max(-1, -fwd.y))) + fovHalf;
      const nearestSeen = down <= 0.02 ? Infinity : uEyeUp.value / Math.sin(Math.min(Math.PI / 2, down));
      const aheadScale = Math.min(0.48, LEAF_AHEAD * tr.reachScale);
      for (const l of all) {
        if (!l.fine) continue;
        if (lookAt?.focus) {
          l.uFocus.value.set(lookAt.x, lookAt.z);
          l.uUseFocusDist.value = 0;
          l.uGate.value = l.isLieOnly ? (nearThing && nearThing.dist < 1.35 ? 1 : 0) : 1;
        } else if (l.isLieOnly) {
          l.uUseFocusDist.value = 1;
          if (nearThing && nearThing.dist < 1.35) {
            const dx = eye.x - nearThing.x;
            const dz = eye.z - nearThing.z;
            const dXZ = Math.hypot(dx, dz) || 1;
            const push = l.name === "NearLie0" ? 0.055 : 0.12;
            l.uFocus.value.set(nearThing.x + (dx / dXZ) * push, nearThing.z + (dz / dXZ) * push);
            const t = Math.min(1, Math.max(0, (1.35 - nearThing.dist) / 0.3));
            l.uGate.value = t * t * (3 - 2 * t);
          } else {
            l.uGate.value = 0;
          }
        } else {
          l.uUseFocusDist.value = 0;
          l.uFocus.value.set(eye.x + f.x * l.range * aheadScale, eye.z + f.y * l.range * aheadScale);
          const reach = l.range * LEAF_REACH * tr.reachScale;
          const gateT = Math.min(1, Math.max(0, (reach * 0.95 - nearestSeen) / Math.max(0.05, reach * 0.25)));
          l.uGate.value = gateT * gateT * (3 - 2 * gateT);
        }
      }
      // The widest square is there only as far as leaves can be seen beyond `mid`'s reach.
      const midReach = layers.mid.range * LEAF_REACH * tr.reachScale;
      uLeafReach.value = midReach;
      if (wide) {
        const broadest = current.reduce((w, sp) => Math.max(w, sp.width + sp.widthSpread * 0.5), 0);
        const grazingBoost = distanceFlags.grazingLod ? 1 + 0.25 * Math.max(0, 1 - Math.abs(fwd.y) * 2) : 1;
        const pxEdge = Math.max(0.02, (fadeEnd + tr.leafFadeStart) * 0.45);
        const seenTo = look.leafPixels < 0.01 || tr.leafFadeStart < 0.005 ? Infinity : (broadest * grazingBoost) / (uPixel.value * pxEdge * look.leafPixels);
        const wideReach = wide.range * LEAF_REACH * tr.reachScale;
        const t = Math.min(1, Math.max(0, (seenTo - midReach) / Math.max(0.1, midReach * 0.45)));
        const share = t * t * (3 - 2 * t);
        wide.uGate.value *= share;
        uLeafReach.value = midReach + (wideReach - midReach) * wide.uGate.value;
      }
      let casterGate = 0;
      for (const l of all) {
        l.mesh.visible = l.fine
          ? shown.leaves && l.uGate.value > 0
          : l.isHorizon
            ? shown.tufts && horizonOn
            : shown.tufts;
        if (l.fine && !l.isLieOnly && l.range < SHADOW_NEAR_RANGE_M) casterGate = Math.max(casterGate, l.uGate.value);
      }
      const shadows = look.leafShadows && shown.leaves && uSun.value.y > 0.05;
      // Include offscreen casters in the compute pass even on the first
      // frame of a descent. Apply the gate to lighting only, after culling.
      if (cutTurf) uShadowOn.value = shadows && casterGate > 0 ? 1 : 0;
      stats.computed = all.reduce((n, l) => n + (l.mesh.visible ? l.total : 0), 0);
      // (The track, every draw's count emptied, and the flowers' places; then each form's squares that are drawn,
      // each tile or whole square a row of its form's dispatch.)
      if (box[0] <= box[2]) trackStamped = true;
      const stamp = trackStamped || uTrackFresh.value !== 0;
      stats.trackCells = stamp ? trackCount : 0;
      const passes = stamp ? [trackPass, resetDraws] : [resetDraws];
      if (bloomMeshes[0].visible) passes.push(sites.compute);
      renderer.compute(passes);
      stats.dispatched = 0;
      for (const [form, of] of forms) {
        const dispatch = form.frame(of);
        if (!dispatch) continue;
        stats.dispatched += dispatch[0] * dispatch[1] * 64;
        renderer.compute(form.compute, dispatch);
      }
      if (streaks) {
        stats.dispatched += streaks.frame(renderer, eye, uAmount.value, distanceFlags.frustumCull);
      }

      uTrackFresh.value = 0;

      // The leaves' shadows: the squares nearest the eye, drawn from the sun.
      const focus = turfWeight * turfShadowFocus(uEyeUp.value, -fwd.y, uSun.value.y);
      const half = SHADOW_HALF_M + (TURF_HALF_M - SHADOW_HALF_M) * focus;
      const zoom = SHADOW_HALF_M / half;
      // Reusing a rapidly resizing projection for two frames makes the
      // light pulse during takeoff. Refresh when its scale changes by 2%.
      const resized = Math.abs(zoom - sunCam.zoom) > 0.02 * sunCam.zoom;
      if (cutTurf) uShadowOn.value = shadows ? casterGate : 0;
      if (shadows && cutTurf && casterGate === 0) {
        // No near square in view. Keep the allocations and refresh on
        // re-entry, so the old picture never reappears during a descent.
        shadowSkip = 0;
      } else if (shadows && shadowSkip++ % 2 === 1 && !resized) {
        // Keep the last picture, its projection and its sampling scale.
      } else if (shadows) {
        const write = shadowTurn % 2;
        const read = 1 - write;
        shadowBase.value = shadowTargets[read].depthTexture!;
        uReversedDepth.value = renderer.reversedDepthBuffer ? 1 : 0;
        if (zoom !== sunCam.zoom) {
          sunCam.zoom = zoom;
          sunCam.updateProjectionMatrix();
        }
        shadowAt.set(eye.x + f.x * half * 0.7, eye.y - uEyeUp.value, eye.z + f.y * half * 0.7);
        // (By whole pixels of the picture: moved by part of one, every shadow's edge shifts as the eye does.)
        shadowRight.set(0, uSun.value.y > 0.95 ? 0 : 1, uSun.value.y > 0.95 ? 1 : 0).cross(uSun.value).normalize();
        shadowUp.copy(uSun.value).cross(shadowRight).normalize();
        const texel = (2 * half) / SHADOW_SIZE;
        const offRight = shadowAt.dot(shadowRight);
        const offUp = shadowAt.dot(shadowUp);
        shadowAt.addScaledVector(shadowRight, Math.round(offRight / texel) * texel - offRight).addScaledVector(shadowUp, Math.round(offUp / texel) * texel - offUp);
        sunCam.position.copy(shadowAt).addScaledVector(uSun.value, SHADOW_DEEP_M * 0.5);
        sunCam.up.set(0, uSun.value.y > 0.95 ? 0 : 1, uSun.value.y > 0.95 ? 1 : 0);
        sunCam.lookAt(shadowAt);
        sunCam.updateMatrixWorld();
        // (Flowers cast no shadow on the leaves: they are not in the sun's picture.)
        for (const m of bloomMeshes) m.visible = false;
        const streakWas = streaks ? streaks.mesh.visible : false;
        if (streaks) streaks.mesh.visible = false;
        const were = all.map((l) => l.mesh.visible);
        for (const l of all) l.mesh.visible = l.mesh.visible && l.fine && !l.isLieOnly && l.range < SHADOW_NEAR_RANGE_M;
        const before = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(shadowTargets[write]);
          shadowsMade = true;
          uFromSun.value = 1;
          renderer.render(group, sunCam);
        } finally {
          uFromSun.value = 0;
          renderer.setRenderTarget(before);
          all.forEach((l, i) => (l.mesh.visible = were[i]));
          if (streaks) streaks.mesh.visible = streakWas;
          for (const m of bloomMeshes) m.visible = look.blooms && anyBlooms;
        }
        shadowMats[write].multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse);
        if (uShadowScale) {
          // Publish together after the sun pass. A small, moving footprint
          // would otherwise trail the view by two to three frames.
          shadowBase.value = shadowTargets[write].depthTexture!;
          uSunMat.value.copy(shadowMats[write]);
          const bias = SHADOW_BIAS_M + (TURF_BIAS_M - SHADOW_BIAS_M) * focus;
          const soft = SHADOW_SOFT_M + (TURF_SOFT_M - SHADOW_SOFT_M) * focus;
          uShadowScale.value.set(texel, bias, soft / SHADOW_DEEP_M);
        } else {
          uSunMat.value.copy(shadowMats[read]);
          uShadowOn.value = shadowTurn > 0 ? 1 : 0;
        }
        shadowTurn++;
      } else {
        uShadowOn.value = 0;
        shadowTurn = 0;
        shadowSkip = 0;
        // (And the pictures go, 16 MB each, until shadows are drawn again: three makes a target's anew then.)
        shadowBase.value = noShadow;
        if (shadowsMade) {
          shadowsMade = false;
          for (const t of shadowTargets) {
            t.depthTexture?.dispose();
            t.dispose();
          }
        }
      }
    },
    show: shown,
    distance: distanceFlags,
    transitions,
    groundColor,
    groundShade,
    light,
    stats,
    prepare(renderer) {
      if (disposed) return Promise.resolve();
      let made = prepared.get(renderer);
      if (!made) {
        made = renderer.compileComputeAsync(computePasses()).then(() => {
          // (Disposed while they were being made: what was made after is let go of now.)
          if (disposed) disposePasses();
        });
        prepared.set(renderer, made);
      }
      return made;
    },
    dispose() {
      toCard.clear();
      disposePasses();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      disposed = true;
      bakeKit?.dispose();
      bakeKit = null;
      if (ownNoise) noiseTex.dispose();
      livingRough?.dispose();
      canopy?.dispose();
      streaks?.dispose();
      clips?.dispose();
      pileAtlas?.dispose();
      leafTex.dispose();
      groundTex.dispose();
      ranks.dispose();
      for (const t of shadowTargets) {
        t.depthTexture?.dispose();
        t.dispose();
      }
      noShadow.dispose();
      noShadowTarget.dispose();
      if (canopyQuad) (canopyQuad.material as THREE.Material).dispose();
      canopyTarget?.dispose();
      canopyNear?.dispose();
    },
  };
  (grass as unknown as Record<symbol, unknown>)[GRASS_PASSES] = () => ({ track: trackPass, reset: resetDraws, sites: sites.compute, fine: fineForm.compute, tufts: tuftForm.compute });
  (grass as unknown as Record<symbol, unknown>)[GRASS_PICTURES] = () => {
    const kit = (bakeKit ??= makeBakeKit());
    return { canopy: canopyQuad, bake: kit.scene.children[0] as THREE.Mesh, bakeWhole: kit.whole };
  };
  return grass;
}
