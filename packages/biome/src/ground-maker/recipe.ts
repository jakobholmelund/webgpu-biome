// What a ground is made of, written down: what lies at the bottom, and what falls on it, in order. A recipe is plain
// data: keep it in a file, change a number, send it to a friend. The same recipe and seed give the same ground.

import type { GroundKind } from "./field.ts";

/** From, to: each thing takes its own between them. */
export type Span = readonly [number, number];

/** Where a thing lies thick and where not at all. */
export interface GroundPatch {
  /** How many patches there are across the ground. */
  cells: number;
  /** How much of the ground they take (0..1). */
  share: number;
  /** How sharp their edge is: 0 a drift, 1 a line. */
  sharp?: number;
  seed?: number;
  /** Only where nothing is, or everywhere but there. */
  not?: boolean;
}
interface Falls {
  patch?: GroundPatch;
  /** It lies only on these. */
  on?: readonly GroundKind[];
  /** It gathers in the hollows (1) or on the heights (-1); 0 it does not care. */
  low?: number;
  /** How far its tone drifts from place to place over the ground (0..1). Left out: as much as its kind does. (Stones, bits and sticks do not.) */
  drift?: number;
}

export interface LeavesFall extends Falls {
  fall: "leaves";
  /** Whose leaves: names of `FALLEN_LEAVES`, or of pictures of your own. */
  of: readonly string[];
  /** How many layers deep they lie: 1 is as much leaf as ground. */
  deep: number;
  /** How long they are for their kind's own length (1). */
  size?: number;
  /** The colours they have turned (as on the web). Left out: their kind's own. */
  tones?: readonly string[];
  /** How much of the living leaf's own colour is left (0). */
  green?: number;
  /** How brown they are from the edges in, and how far gone to mould. */
  spots?: Span; rot?: Span;
  /** How many of them are only pieces (0.22). */
  torn?: number;
  /** How they have dried, and how flat the rain has laid them. */
  curl?: Span; limp?: Span;
}
export interface NeedlesFall extends Falls {
  fall: "needles";
  deep: number;
  /** How long and how wide (m), and how many to a bunch. */
  long: Span; wide: number; bunch: number;
  tones: readonly string[];
}
export interface SticksFall extends Falls {
  fall: "sticks";
  /** How many to a square metre. */
  many: number;
  /** How long, and how thick through (m). */
  long: Span; thick: Span;
  tones: readonly string[]; bark?: number;
  /** How crooked they are (0..1), and how deep they are sunk. */
  crook?: number; sink?: number;
}
export interface BladesFall extends Falls {
  fall: "blades";
  deep: number; long: Span; wide: Span; tones: readonly string[]; tips?: readonly string[];
  /** They lie one way as far as this (0..1). */
  combed?: number; limp?: Span;
}
export interface BitsFall extends Falls {
  fall: "bits";
  /** A sheet of pieces (`GROUND_BITS`), and which of them (all). */
  of: string; pick?: readonly number[];
  many: number; long: Span;
  /** How high each is for its width: 1 as round as a nut. */
  high: number; sink?: Span; relief?: number;
  /** What it is taken for. */
  as: GroundKind; tint?: string; rough?: number;
}
export interface MossFall extends Falls {
  fall: "moss";
  of: "feather" | "star";
  deep: number; long?: Span; tones?: readonly string[];
}
export interface StonesFall extends Falls {
  fall: "stones";
  /** How much of the ground they cover before no more are laid (0..1), and how wide they are (m): many small ones, few large. */
  cover: number; size: Span; power?: number;
  round: number; middle: Span; least: Span; bedded?: number; jagged?: number;
  tones: readonly string[];
  /** A pictured rock's face (one of `webgpu-rocks`' `ROCK_SCAN_IDS`) and how much of it shows. */
  rock?: string; own?: number;
  /** Which way the picture's own grain runs: along each stone (left out), or one way over the whole ground, as in 0.2.0. */
  grain?: "stone" | "ground";
  flecks?: number; bands?: number; rough?: number;
  /** Bubbles in it, as in a cinder (0..1). */
  pits?: number;
  sink?: Span; dust?: number; dustTone?: string; as?: GroundKind;
}
export interface FillFall {
  fall: "fill";
  /** How much of the ground it buries (0..1), hollows first. */
  share: number; tone: string; tone2?: string;
  /** How uneven it lies (m). */
  uneven: number; as?: GroundKind; rough?: number;
}
export interface RootsFall { fall: "roots"; many: number; thick: Span; tones: readonly string[]; sink: Span }
/** Feet, wheels and rain press what lies there flat. */
export interface PressFall { fall: "press"; flat: number; patch?: GroundPatch }

export type GroundFall = LeavesFall | NeedlesFall | SticksFall | BladesFall | BitsFall | MossFall | StonesFall | FillFall | RootsFall | PressFall;

export interface GroundBed {
  as: GroundKind;
  tone: string; tone2?: string;
  /** How far it rises and falls over the whole ground, and over a hand's breadth (m). */
  broad: number; fine: number;
  rough?: number;
  /** Crumbs of itself: how much of it they cover, how wide they are (m). */
  crumbs?: { cover: number; size: Span; round?: number };
  /** Wind's or water's ripples: how far apart, how high (m), which way they run (radians), how steady they are (0..1). */
  ripples?: { apart: number; high: number; turn: number; even: number };
  /** Dried and cracked: how wide the plates are, how wide the cracks (m), how deep, and how far the plates' edges have curled up. */
  cracks?: { plate: number; gap: number; deep: number; curl: number };
  /** Salt, lime or ash on it, come up out of it as it dried or left there: how much of it (0..1). */
  bloom?: { share: number; tone: string };
  /** Stones, bricks or slabs laid on it: it is what lies in their joints. */
  paved?: GroundPaving;
}
export interface GroundPaving {
  /** In rows that break joint; two by two at right angles (for bricks twice as long as wide); or slabs of no shape, fitted. */
  laid: "rows" | "herringbone" | "fitted";
  /** A stone's length and width, and the joint between two (m). */
  long: number; wide: number; joint: number;
  /** How far its top stands over the bed (m), and how worn it is: 0 as it was sawn, 1 a cobble. */
  deep: number; round: number;
  /** How unlike each other they lie: 0 a new pavement, 1 one that carts have used for three hundred years. */
  uneven: number;
  tones: readonly string[];
  /** A pictured rock's face (one of `webgpu-rocks`' `ROCK_SCAN_IDS`) and how much of it shows. */
  rock?: string; own?: number; flecks?: number; rough?: number;
  /** The dirt on its flanks and in its pits, and how much of it lies on top (0..1). */
  dirt?: string; grime?: number;
  as?: GroundKind;
}

export interface GroundRecipe {
  /** Its short name, and what a person reads. */
  id: string; name: string; about?: string;
  /** How wide it is (m). */
  size: number;
  bed: GroundBed;
  falls: readonly GroundFall[];
  /** Rain on it: 0 dry, 1 soaked. */
  wet?: number;
  /** Water stands in its hollows: how much of the ground is under it (0..1). */
  water?: number; waterTone?: string;
  /** Snow on what is open to the sky: 0 none, 1 all of it white. */
  snow?: number;
  /** Rime, on what stands up and is thin first: 0 none, 1 a hard white morning. */
  frost?: number;
}
