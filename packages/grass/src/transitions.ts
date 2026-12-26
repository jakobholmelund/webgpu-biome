// Runtime-tunable transition borders, falloff curves, sub-pixel culling,
// fine-to-tuft handoff matching, and ground/edge gradients (`grass.transitions`),
// plus plain-number twins for unit testing.

/** Runtime-tunable borders and gradients across fine leaves, far tufts, horizon, ground, and stand edges. */
export interface GrassTransitions {
  // Fine-leaf density & sub-pixel fade
  /** Multiplier on fine-square reach (`LEAF_REACH = 1.4` at `1`). Clamped `0.3..1.05`. */
  reachScale: number;
  /** Radial falloff exponent `p` in `(1 - (away / reach)^2)^p`. Clamped `0.5..4`. */
  falloffPower: number;
  /** Screen-space blade width (px, scaled by `look.leafPixels`) where `leafSeen` begins fading from `1`. Clamped `0..2.5`. */
  leafFadeStart: number;
  /** Screen-space blade width (px, scaled by `look.leafPixels`) where `leafSeen` reaches `0`. Clamped `0..2.0`. */
  leafFadeEnd: number;
  /** Maximum width broadening (`1 + broadenMax`) on thinned fine leaves. Clamped `0..3.5`. */
  broadenMax: number;
  /** Kept-share threshold below which thinned fine blades flatten to `asGround` (`0` = never). Clamped `0..1`. */
  fineFlatten: number;
  /** Eye height (m) above which camera-altitude thinning begins. Clamped `0.5..30`. */
  heightThinFrom: number;
  /** Minimum plant share kept at high camera altitude. Clamped `0.05..1`. */
  heightThinLeast: number;

  // Fine-to-tuft handoff, width & shading match
  /** Share of `uLeafReach` where `Far` tufts start fading in. Clamped `0.05..1.4`. */
  tuftStart: number;
  /** Share of `uLeafReach` where `Far` tufts reach full density. Clamped `0.1..1.8`. */
  tuftFull: number;
  /** Minimum distance (m) from the eye at which a tuft can appear. Clamped `0.4..15`. */
  tuftMinDist: number;
  /** Strength (`0..1`) of early `leavesUnseen` tuft fill where sub-pixel fine leaves thin out. Clamped `0..1`. */
  unseenTufts: number;
  /** Tuft blade breadth multiplier relative to the species' own leaf width. Clamped `0.8..5`. */
  tuftWidthScale: number;
  /** Minimum full tuft blade width (m); toward the horizon with `horizonLod`, half of it near the handoff, swelling with distance (`4..22 m`). Clamped `0..0.015`. */
  tuftMinWidth: number;
  /** Cap on distance-thinning width boost for far tufts. Clamped `1..4.5`. */
  tuftWidenMax: number;
  /** Share of the far tufts drawn: for a slower graphics card, those left broader for the ones left out. Clamped `0.15..1`. */
  tuftShare: number;
  /**
   * How closely tufts near the handoff (`0.45..2.0 * uLeafReach`) match fine-blade `rootShade`,
   * canopy `byDepth` self-shadowing, clump strength, and `sunReach` (`1` = seamless, `0` = legacy). Clamped `0..1`.
   */
  tuftShadeMatch: number;
  /** Share of active far range where tufts start melting to flat ground stand tone. Clamped `0.15..0.98`. */
  tuftsToGroundStart: number;
  /** Share of active far range where tufts finish melting to flat ground stand tone. Clamped `0.2..1.0`. */
  tuftsToGroundEnd: number;
  /** Distance (m) where `Far` -> `Horizon` crossfade begins. Clamped `14..70`. */
  horizonStart: number;
  /** Distance (m) where `Far` -> `Horizon` crossfade completes. Clamped `18..80`. */
  horizonEnd: number;

  // Ground & stand borders
  /** How strongly `ground()` `under` shade lifts toward `STAND_MEAN` as fine leaves thin (`0..1`). Clamped `0..1`. */
  groundShadeLift: number;
  /** Distance (m) where near dual-tile parallax relief fades out (and `hexGround` finishes fading in). Clamped `3..45`. */
  groundDetailTo: number;
  /** Distance (m) where procedural `0.5 m` tip grain fades out. Clamped `1..40`. */
  groundGrainTo: number;
  /** Minimum border width (m) for the canopy height taper. With Course Scale, pairs of mown stands skip it. Clamped `0..1.2`. */
  edgeRamp: number;
  /** Global multiplier on per-species border straying (`Species.edgeBlend`). Clamped `0..3`. */
  edgeBlendScale: number;

  // Ground relief, marched (experimental; off by default)
  /**
   * Steps down the ground picture's pile along the line of sight (parallax occlusion mapping) in place of its
   * one height lookup; `0` keeps the one lookup. Only on species whose pile is tall for its picture (from
   * the rough up: a green's or a fairway's keeps the one lookup). Clamped `0..48`.
   */
  groundMarch: number;
  /** How dark what the pile hides from the sun is, marched from the place seen toward the sun (`0`: no such shadows). Clamped `0..1`. */
  groundShadow: number;
  /** The lowest the line of sight is taken to come to the ground at, as its rise per metre (`0.3`: about 17 degrees). Clamped `0.05..1`. */
  groundGraze: number;
}

export const DEFAULT_TRANSITIONS: Readonly<GrassTransitions> = {
  reachScale: 1,
  falloffPower: 2,
  leafFadeStart: 0.48,
  leafFadeEnd: 0.14,
  broadenMax: 1.5,
  fineFlatten: 0.32,
  heightThinFrom: 4,
  heightThinLeast: 0.25,

  tuftStart: 0.45,
  tuftFull: 1.0,
  // (The tufts' defaults are the values they were drawn with before these became settings: narrower tufts, a
  // later start and a darker foot at the hand-over left a thin-leaved rough reading as a flat carpet.)
  tuftMinDist: 1.5,
  unseenTufts: 1,
  tuftWidthScale: 3.1,
  tuftMinWidth: 0.0055,
  tuftWidenMax: 3,
  tuftShare: 1,
  tuftShadeMatch: 0,
  tuftsToGroundStart: 0.55,
  tuftsToGroundEnd: 0.95,
  horizonStart: 34,
  horizonEnd: 46,

  groundShadeLift: 0.65,
  groundDetailTo: 16,
  groundGrainTo: 14,
  edgeRamp: 0.06,
  edgeBlendScale: 1,

  groundMarch: 0,
  groundShadow: 0,
  groundGraze: 0.3,
};

const RANGES: { [K in keyof GrassTransitions]: readonly [number, number] } = {
  reachScale: [0.3, 1.05],
  falloffPower: [0.5, 4],
  leafFadeStart: [0, 2.5],
  leafFadeEnd: [0, 2.0],
  broadenMax: [0, 3.5],
  fineFlatten: [0, 1],
  heightThinFrom: [0.5, 30],
  heightThinLeast: [0.05, 1],

  tuftStart: [0.05, 1.4],
  tuftFull: [0.1, 1.8],
  tuftMinDist: [0.4, 15],
  unseenTufts: [0, 1],
  tuftWidthScale: [0.8, 5],
  tuftMinWidth: [0, 0.015],
  tuftWidenMax: [1, 4.5],
  tuftShare: [0.15, 1],
  tuftShadeMatch: [0, 1],
  tuftsToGroundStart: [0.15, 0.98],
  tuftsToGroundEnd: [0.2, 1.0],
  horizonStart: [14, 70],
  horizonEnd: [18, 80],

  groundShadeLift: [0, 1],
  groundDetailTo: [3, 45],
  groundGrainTo: [1, 40],
  edgeRamp: [0, 1.2],
  edgeBlendScale: [0, 3],

  groundMarch: [0, 48],
  groundShadow: [0, 1],
  groundGraze: [0.05, 1],
};

function clampVal(v: unknown, fallback: number, [lo, hi]: readonly [number, number]): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

/** Resolve `GrassOptions.transitions` (`undefined` or partial overrides) into a clamped mutable object. */
export function resolveTransitions(init?: Partial<GrassTransitions>): GrassTransitions {
  const out = { ...DEFAULT_TRANSITIONS };
  if (!init || typeof init !== "object") return out;
  for (const k of Object.keys(DEFAULT_TRANSITIONS) as (keyof GrassTransitions)[]) {
    out[k] = clampVal(init[k], DEFAULT_TRANSITIONS[k], RANGES[k]);
  }
  return out;
}

/** Clamp a `GrassTransitions` object in place and enforce ordered start/end pairs for shader uniforms. */
export function clampTransitions(t: GrassTransitions): GrassTransitions {
  for (const k of Object.keys(DEFAULT_TRANSITIONS) as (keyof GrassTransitions)[]) {
    t[k] = clampVal(t[k], DEFAULT_TRANSITIONS[k], RANGES[k]);
  }
  return t;
}

const smoothstepN = (a: number, b: number, x: number) => {
  if (b <= a) return x >= b ? 1 : 0;
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** Hold the fine grid at ball height. Ease back to the field grid on
 * ascent, looking down or with long shadows under a low sun. */
export function turfShadowFocus(eyeHeight: number, downward: number, sunY: number): number {
  const near = 1 - smoothstepN(0.16, 0.5, eyeHeight);
  const grazing = 1 - smoothstepN(0.36, 0.76, downward);
  return near * grazing * smoothstepN(0.15, 0.32, sunY);
}

// Living Rough uses the same world-space sample in placement and on the
// ground. Centre the two channels on their approximate mean in the course
// texture. Shift density from the inner part of each grid towards its edge.
export const ROUGH_FADE = {
  start: 0.32, full: 0.85, fine: 0.58, mean: 0.46, inner: 0.26, slope: 0.44,
} as const;

/** Plain-number twin of `leavesAt(away, range)` using `LEAF_REACH = 1.4`, `reachScale`, and `falloffPower`. */
export function leavesAtShare(away: number, range: number, reachScale = 1, falloffPower = 2): number {
  const reach = Math.max(range * 1.4 * Math.min(1.05, Math.max(0.3, reachScale)), 0.05);
  const q = Math.min(1, Math.max(0, away / reach));
  return Math.pow(Math.max(1 - q * q, 0), falloffPower);
}

/** Plain-number twin of `leafSeen(wide, away)` for screen-space fine blade culling. */
export function leafSeenShare(
  wide: number,
  away: number,
  pixel: number,
  leafPixels = 1,
  fadeStart = DEFAULT_TRANSITIONS.leafFadeStart,
  fadeEnd = DEFAULT_TRANSITIONS.leafFadeEnd,
): number {
  if (leafPixels < 0.01 || fadeStart < 0.005) return 1;
  const inPicture = wide / (Math.max(away, 1e-3) * pixel);
  const endPx = leafPixels * Math.min(fadeEnd, fadeStart);
  const startPx = Math.max(leafPixels * fadeStart, endPx + 1e-3);
  return smoothstepN(endPx, startPx, inPicture);
}

/** Plain-number twin of a tuft blade's width as drawn (`classicTuftW` in `leafMaterial`), short of the horizon. */
export function tuftWidth(leafWidth: number, dist: number, leafReach: number, kept: number, t?: Partial<GrassTransitions>): number {
  const cfg = resolveTransitions(t);
  const nearTaper = 0.55 + 0.45 * Math.min(1, Math.max(0, dist / Math.max(leafReach, 0.5)));
  const widen = Math.min(1 / Math.max(kept, 1e-4), cfg.tuftWidenMax);
  return Math.max(leafWidth * cfg.tuftWidthScale, cfg.tuftMinWidth) * nearTaper * (1 + dist * 0.09) * widen;
}

/** Plain-number twin of the procedural tuft blade half-width (`ownTuftW`) in `leafMaterial`: `horizonLod`'s, toward the horizon. */
export function tuftHalfWidth(
  leafHalfWidth: number,
  dist: number,
  leafReach: number,
  kept: number,
  t?: Partial<GrassTransitions>,
  horizon = false,
): number {
  const cfg = resolveTransitions(t);
  const minHalf = cfg.tuftMinWidth * (0.5 + 0.45 * smoothstepN(4, 22, dist));
  const nearTaper = 0.55 + 0.45 * Math.min(1, Math.max(0, dist / Math.max(leafReach, 0.5)));
  const widen = Math.min(1 / Math.sqrt(Math.max(kept, 1e-4)), cfg.tuftWidenMax);
  return Math.max(leafHalfWidth * cfg.tuftWidthScale * (horizon ? 1.33 : 1), minHalf) * nearTaper * widen;
}

/** Plain-number twin of `ground()`'s `far` shade factor between `leavesLeft` and `farOff`. */
export function groundUnderFar(
  leavesLeftVal: number,
  farOffVal: number,
  lift = DEFAULT_TRANSITIONS.groundShadeLift,
): number {
  const thinning = Math.max(0, 1 - leavesLeftVal);
  const clampedLift = Math.min(1, Math.max(0, lift));
  const powExp = 2.2 + (1.0 - 2.2) * clampedLift;
  return Math.max(Math.pow(thinning, powExp) * clampedLift, farOffVal);
}
