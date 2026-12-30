// One text, six pipelines. What a sky does not have costs nothing only where the shader knows that beforehand: so the numbers that stand
// still for it are written into the text, and the compiler leaves out what they make idle.

import { FAIR, FAIR_ICE, type CloudKind, ICE, type IceSheet, KIND_WGSL, BASE, DEEP, MIDDLE, type MiddleSheet, SWELLS, deepOf, kindNumbers } from "../forms/kind.ts";
import { STORMS } from "../forms/solids.ts";

/**
 * fair: fair-weather clouds under a fair day's ice. low: any kind, with neither towers nor storms. grey: the same with what the grey skies have more.
 * tall: towers and storms among heaps, with no sheet of any kind. mixed: towers and storms with whatever else, but no grey sky. all: everything.
 */
export type SkyText = "fair" | "low" | "grey" | "tall" | "mixed" | "all";

const real = (v: number) => (Number.isInteger(v) ? `${v}.0` : String(v));
/** (Without what goes with the cover: how high they stand, and how much light a closing sky holds.) */
const FAIR_NUMBERS = (() => {
  const all = kindNumbers(FAIR, 0.5, [1, 0]), at = (name: string) => { const [, i, c] = /^extra\.e\[(\d+)\]\.(\w)$/.exec(name)!; return all[(Number(i) - 20) * 4 + "xyzw".indexOf(c)]; };
  const { round, small, full, exact, lid, bend, lumps, hang, mist, holds, far, fadeLow, fadeHigh, rolls, wave } = KIND_WGSL;
  return [...[round, small, full, exact, lid, bend, lumps, hang, mist, holds, far, fadeLow, fadeHigh, rolls, wave].map((name) => [name, real(at(name))]),
    [BASE, real(FAIR.base)], [DEEP, real(deepOf(FAIR))], [`${MIDDLE}.x`, "0.0"], [SWELLS, "0.0"], [`${ICE}.x`, real(FAIR_ICE.high)], [`${ICE}.y`, real(FAIR_ICE.fibres)], [`${ICE}.z`, "0.0"], [`${ICE}.w`, "1.0"]];
})();
/** What makes a kind heaps, whatever their size: neither lid nor rolls. */
const HEAPED = ["exact", "lid", "bend", "hang", "far", "rolls", "wave"] as const;
const TALL_NUMBERS = [...FAIR_NUMBERS.filter(([name]) => HEAPED.some((k) => KIND_WGSL[k] === name)), [KIND_WGSL.bulges, "0.0"], [`${MIDDLE}.x`, "0.0"], [SWELLS, "0.0"], [`${ICE}.z`, "0.0"], [`${ICE}.w`, "1.0"]];
const LOW_NUMBERS = [[KIND_WGSL.towers, "0.0"], [KIND_WGSL.bulges, "0.0"], [STORMS, "0.0"]];
/** The grey skies' own are nought for every other. */
const GREY = ["shelves", "thins", "shreds", "under", "gloom", "falls"] as const;
const NOT_GREY = GREY.map((k) => [KIND_WGSL[k], "0.0"]);

export function settled(text: string, as: SkyText): string {
  if (as === "all") return text;
  const numbers = { fair: [...LOW_NUMBERS, ...NOT_GREY, ...FAIR_NUMBERS], low: [...LOW_NUMBERS, ...NOT_GREY], grey: LOW_NUMBERS, tall: [...NOT_GREY, ...TALL_NUMBERS], mixed: NOT_GREY }[as];
  return numbers.reduce((t, [name, value]) => t.replaceAll(name, value), text);
}

/** Which of them a frame needs. */
export function textFor(kind: CloudKind, middle: MiddleSheet, ice: IceSheet, storms: number): SkyText {
  const grey = GREY.some((k) => kind[k] > 0);
  if (storms > 0 || kind.towers > 0 || kind.bulges > 0) {
    if (grey) return "all";
    return kind.bulges === 0 && kind.exact === 0 && kind.rolls === 0 && kind.hang === 0 && kind.lid === FAIR.lid && middle.cover === 0 && ice.veil === 0 ? "tall" : "mixed";
  }
  if (grey) return "grey";
  const still = (Object.keys(FAIR) as (keyof CloudKind)[]).every((k) => k === "density" || k === "tops" || k === "flattens" || kind[k] === FAIR[k]);
  return still && deepOf(kind) === deepOf(FAIR) && middle.cover === 0 && ice.fibres === FAIR_ICE.fibres && ice.veil === 0 && ice.high === FAIR_ICE.high ? "fair" : "low";
}

const ROOM = 3, DISSOLVE = 100;
/** After so many frames of a fair sky the pipeline for all others is made, in the background: a change of the weather must not make a picture late. */
const AHEAD = 90;

/** The pipelines of one text. `how`: all of a pipeline but its text. */
export class Variants {
  private readonly made = new Map<SkyText, GPURenderPipeline>();
  private readonly asked = new Set<SkyText>();
  private readonly device: GPUDevice;
  private readonly text: string;
  private readonly how: (module: GPUShaderModule) => GPURenderPipelineDescriptor;
  private readonly refused = new Set<SkyText>();
  private frames = 0;
  private last: GPURenderPipeline | null = null;
  private turned = 0;
  /**
   * How far the past may be from what the rays see now (`uni.u[6].w`). Two texts light the same cloud a little otherwise: while a weather goes over the
   * new picture comes through the old one in a good second, and is not taken at once.
   */
  room = ROOM;

  constructor(device: GPUDevice, text: string, how: (module: GPUShaderModule) => GPURenderPipelineDescriptor) { this.device = device; this.text = text; this.how = how; }

  private told(as: SkyText) { return this.how(this.device.createShaderModule({ label: `clouds, ${as}`, code: settled(this.text, as) })); }
  /** Whether that is work for this frame. */
  private ask(as: SkyText): boolean {
    if (this.asked.has(as) || this.made.has(as) || !this.device.createRenderPipelineAsync) return false;
    this.asked.add(as);
    // (A device that is lost meanwhile has no more use for it.)
    this.device.createRenderPipelineAsync(this.told(as)).then((pipe) => this.made.set(as, pipe), () => this.refused.add(as));
    return true;
  }

  /**
   * The one for a frame, or while that is being made the one that can do everything. coming: what a change of weather will need, made in the background
   * from the moment it is known. leapt: this frame has nothing to do with the last one. calm: it is a weather that goes over.
   */
  pick(as: SkyText, coming: readonly SkyText[] = [], leapt = false, calm = false): GPURenderPipeline {
    // (The first picture does not wait for any of these.)
    if (++this.frames === AHEAD) this.ask("all");
    // (One a frame.)
    if (this.last && coming.length) for (const next of ["all", ...coming] as const) if (this.ask(next)) break;
    const own = this.made.get(as);
    let pipe = own ?? this.made.get("all");
    if (pipe && !own) this.ask(as);
    if (!pipe && coming.length && this.last && !leapt) {
      // (A weather goes over so slowly that for these few frames the sky is as it was.)
      this.ask(as);
      if (this.asked.has(as) && !this.refused.has(as)) pipe = this.last;
    }
    if (!pipe) this.made.set(as, (pipe = this.device.createRenderPipeline(this.told(as))));
    this.turned = pipe !== this.last && this.last && calm && !leapt ? DISSOLVE : leapt ? 0 : Math.max(this.turned - 1, 0);
    // (And little by little: let go at once, what is left of the old one would go in one frame.)
    this.room = ROOM * 17 ** (this.turned / DISSOLVE);
    return (this.last = pipe);
  }
}
