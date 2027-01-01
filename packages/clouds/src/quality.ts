// How finely the clouds are drawn, and the rule by which "auto" chooses it. Plain sums on measured times: no clock and no graphics card in here.

import { says } from "./says.ts";

/** One step of quality. Light and shape are the same on all of them: only sharpness and time differ. */
export interface Rung {
  /** The picture's height, as a share of the screen's. */
  height: number;
  /** Steps along a ray at most, seen from the ground, and for a sky that can be flown through. */
  steps: number;
  anywhere: number;
  /** What it takes beside high. Estimates until they are measured. */
  cost: number;
}
export const RUNGS: readonly Readonly<Rung>[] = [
  { height: 0.5, steps: 40, anywhere: 56, cost: 0.28 },
  { height: 0.62, steps: 46, anywhere: 66, cost: 0.41 },
  { height: 0.75, steps: 52, anywhere: 76, cost: 0.56 },
  { height: 0.87, steps: 58, anywhere: 86, cost: 0.77 },
  { height: 1, steps: 64, anywhere: 96, cost: 1 },
  { height: 1, steps: 96, anywhere: 128, cost: 1.3 },
];
/** The names, and which rung each is. "auto" starts at high and never goes above it, so that is its rung before anything is measured. */
export const QUALITIES = { low: 0, medium: 2, high: 4, ultra: 5 } as const;
export type QualityName = keyof typeof QUALITIES;

export function rungOf(name: QualityName | "auto"): number {
  if (name === "auto") return QUALITIES.high;
  if (!Object.hasOwn(QUALITIES, name)) throw says.quality(name, ["auto", ...Object.keys(QUALITIES)]);
  return QUALITIES[name];
}

/** Seconds, shares and counts of the rule. A window is 2 s with 12 readings, or 4 s with 3 where a frame takes that long; it keeps 600 at most. */
const WINDOW = 2, FEWEST = 12, LONG_WINDOW = 4, FEW = 3, MOST = 600, OVER = 1.1, OVERS = 3, UNDER = 0.8, LOOK_BACK = 10, FIRST_WAIT = 10, LAST_WAIT = 600, HELD = 180;
/** Seconds without a reading that are a pause: one, but more where the clouds alone take so long that no reading can come sooner. */
const pause = (ms: number) => Math.min(10, Math.max(1, (12 * ms) / 1000));

/** Everything "auto" knows. Never changed in place: `feedAuto` gives a new one. */
export interface AutoState {
  /** Where it stands in RUNGS: what is to be drawn. */
  readonly rung: number;
  /** Milliseconds of the graphics card the clouds may take. */
  readonly budget: number;
  /** What each rung takes beside high. */
  readonly costs: readonly number[];
  /** When the last reading came, and how long the window has been open (seconds). */
  readonly last: number | null;
  readonly open: number;
  readonly readings: readonly number[];
  /** The windows since the last change, newest last: each one's middle reading, its dear one (four of five are under it), and how long it was. */
  readonly windows: readonly { readonly ms: number; readonly dear: number; readonly seconds: number }[];
  /** Seconds until it may go up; the wait it takes after the next step down; seconds since it last went up. */
  readonly rest: number;
  readonly wait: number;
  readonly sinceUp: number;
  /** What the clouds took (as if at high) before the last step up, and before the last that had to be taken back. */
  readonly before: number;
  readonly refused: number;
}
export interface AutoReading {
  /** Seconds, on a clock that runs as a real one does (`performance.now() / 1000`), not the hour of a game: while it stands, nothing is counted. */
  time: number;
  /** What all the clouds' passes took on the graphics card, milliseconds. */
  ms: number;
  /** How many times slower than at full speed the card runs just now (`slowness`). Default 1. */
  slow?: number;
}

/** "auto" at its start: high. */
export function startAuto({ budget = 4, costs = RUNGS.map((r) => r.cost) }: { budget?: number; costs?: readonly number[] } = {}): AutoState {
  if (!(typeof budget === "number" && budget > 0 && budget < Infinity)) throw says.budget(budget);
  return { rung: QUALITIES.high, budget, costs, last: null, open: 0, readings: [], windows: [], rest: 0, wait: FIRST_WAIT, sinceUp: Infinity, before: 0, refused: 0 };
}

/** Forgets what was measured but not where it stands: for a new size of the screen, a hidden tab, a change of quality by hand. */
export const restAuto = (s: AutoState): AutoState => ({ ...s, last: null, open: 0, readings: [], windows: [] });

/**
 * How many times slower than at full speed the card runs: a card with little to do takes its time. `now` and `full` are what one dot of the
 * gathering pass takes, now and as it was measured under load at the start.
 */
export const slowness = (now: number, full: number) => (full > 0 && now > 0 ? Math.min(6, Math.max(1, now / full)) : 1);

/** The reading that so great a share of them is under. */
const under = (all: readonly number[], share: number) => [...all].sort((a, b) => a - b)[Math.floor(all.length * share)];

/**
 * One more reading. Down when three windows of two seconds running are over the budget by a tenth, up when the dearest of the last ten seconds
 * would be a fifth under it up there: always in one step to the rung that fits, so that one cause gives one change. A step up that has to be
 * taken back within three minutes doubles the wait before the next, up to ten minutes, or until the clouds have become clearly cheaper.
 */
export function feedAuto(state: AutoState, { time, ms, slow = 1 }: AutoReading): AutoState {
  if (!Number.isFinite(time) || !Number.isFinite(ms) || ms < 0) return state;
  const gone = state.last === null ? 0 : time - state.last;
  if (gone === 0 && state.last !== null) return state;
  // (After a pause, or a clock set back, nothing before it counts.)
  const s = gone < 0 || gone > pause(ms) ? restAuto(state) : state, step = s.last === null ? 0 : gone;
  const readings = [...s.readings.slice(1 - MOST), ms / Math.min(6, Math.max(1, Number.isFinite(slow) ? slow : 1))], open = s.open + step;
  const now = { ...s, last: time, open, readings, rest: Math.max(0, s.rest - step), sinceUp: s.sinceUp + step };
  if (!(open >= WINDOW && readings.length >= FEWEST) && !(open >= LONG_WINDOW && readings.length >= FEW)) return now;

  const windows = [...s.windows, { ms: under(readings, 0.5), dear: under(readings, 0.8), seconds: open }].slice(-Math.ceil(LOOK_BACK / WINDOW));
  const { rung, costs, budget } = s, closed: AutoState = { ...now, open: 0, readings: [], windows };
  const at = (to: number, taken: number) => (taken * costs[to]) / costs[rung];
  const lately = windows.slice(-OVERS).map((w) => w.ms);
  if (lately.length === OVERS && lately.every((v) => v > OVER * budget)) {
    if (rung === 0) return closed;
    const taken = under(lately, 0.5);
    let to = rung - 1;
    while (to > 0 && at(to, taken) > budget) to--;
    const back = s.sinceUp < HELD, wait = back ? Math.min(LAST_WAIT, s.wait * 2) : FIRST_WAIT;
    return { ...closed, rung: to, windows: [], rest: wait, wait, sinceUp: Infinity, refused: back ? s.before : 0 };
  }
  if (rung < QUALITIES.high && windows.reduce((sum, w) => sum + w.seconds, 0) >= LOOK_BACK) {
    const dearest = Math.max(...windows.map((w) => w.dear)), asHigh = dearest / costs[rung];
    if (now.rest > 0 && !(asHigh < 0.7 * s.refused)) return closed;
    let to: number = QUALITIES.high;
    while (to > rung && at(to, dearest) >= UNDER * budget) to--;
    if (to > rung) return { ...closed, rung: to, windows: [], sinceUp: 0, before: asHigh };
  }
  return closed;
}
