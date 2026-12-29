// An even rate. A picture that comes sixty times a second and now and then thirty looks worse than one that always comes
// thirty times, so each level is held to a rate the screen can keep: first by drawing fewer dots (rebuild.ts makes the full
// picture of them), then at half the rate, and where the page chooses the level itself, by a plainer one.

import { LEVELS, LEVEL_NAMES, type LevelName } from "./levels.ts";

/** Of the time between two pictures, how much drawing may take: the rest is the page's own work and the browser's. */
const ROOM = 0.84;
/** A dearer level is tried if it should fit with this to spare. */
const SPARE = 0.95;
/** How much of a picture's time goes with the number of its dots; the rest with what stands in it. */
const DOTS = 0.4;
const dotted = (part: number) => 1 - DOTS + DOTS * part * part;
/** What each level costs beside Medium, each with the most dots it draws (measured on an M3 Max at 1600 x 900, two dots to one of the page's). */
export const COST: Readonly<Record<LevelName, number>> = { low: 0.78, medium: 1, high: 2, ultra: 4 };
/** What the page goes through when it chooses for itself, plainest first. */
const STEPS: readonly (readonly [LevelName, 30 | 60])[] = [["low", 30], ["medium", 30], ["medium", 60], ["high", 60], ["ultra", 60]];

const quantile = (list: readonly number[], q: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];

export interface PaceHost {
  /** Draw at this level from now on. */
  use(level: LevelName): void;
  /** Draw this share of the picture's width and height. */
  share(to: number): void;
}

/** `chosen`: a level to keep to, or null for the page to choose. All times in milliseconds. */
export function createPace(host: PaceHost, chosen: LevelName | null = null) {
  let keeps = chosen, level: LevelName = chosen ?? "medium", rate: number = LEVELS[level].rate, share = LEVELS[level].share[1];
  /** The time between two refreshes of the screen. */
  let period = 1000 / 60;
  let last = -1, drawn = -1, looked = 0, slow = 0, passing = 0, eased = -1, wait = 4000, rose = -Infinity, longer = 20000, stepped = 0;
  const gaps: number[] = [], times: number[] = [];

  const skip = () => Math.max(1, Math.round(1000 / rate / period));
  const budget = (at = rate) => Math.max(1, Math.round(1000 / at / period)) * period * ROOM;
  // (The pictures still on their way were drawn as before.)
  const forget = () => { times.length = 0; passing = 6; };
  const to = (name: LevelName, at: number, dots?: number) => {
    const changed = name !== level;
    level = name; rate = at;
    share = dots ?? LEVELS[name].share[1];
    slow = 0; wait = 4000;
    forget();
    if (changed) host.use(name);
    host.share(share);
  };
  const steps = () => (keeps ? (LEVELS[keeps].rate === 60 ? [[keeps, 30], [keeps, 60]] as const : [[keeps, 30]] as const) : STEPS);
  const here = () => steps().findIndex(([name, at]) => name === level && at === rate);

  const look = (now: number) => {
    if (times.length < 16 || now - looked < 400) return;
    looked = now;
    // (Not the middle one: shadows and the pond's picture are drawn in turns, and the dearer of two frames has to fit.)
    const took = quantile(times, 0.7), over = took / budget(), [least, most] = LEVELS[level].share, all = steps(), at = here(), part = share / most;
    /** The share of the level's most dots that would just fit. */
    const fits = Math.sqrt(Math.min(1, Math.max(0, ((0.94 / over) * dotted(part) - (1 - DOTS)) / DOTS)));
    const ease = (dots: number) => { share = dots; eased = now; forget(); host.share(share); };
    if (over > 1) {
      if (share > least + 1e-3) {
        if (now - eased < 6000) wait = Math.min(60000, wait * 2);
        ease(Math.max(least, Math.min(share * 0.96, most * fits)));
      } else if (at > 0 && over > 1.06 && ++slow > 2) {
        // (What was tried and could not be held is tried again later, and later still.)
        if (now - rose < 30000) longer = Math.min(900000, longer * 3);
        stepped = now;
        to(...all[at - 1]);
      }
      return;
    }
    slow = 0;
    if (share < most - 1e-3) {
      if (fits > part * 1.05 && now - eased > wait) ease(Math.min(most, most * fits));
      return;
    }
    const next = all[at + 1];
    if (next && now - stepped > longer && (took * COST[next[0]]) / COST[level] < budget(next[1]) * SPARE) {
      rose = stepped = now;
      to(...next);
    }
  };

  return {
    get level() { return level; }, get rate() { return 1000 / (skip() * period); }, get share() { return share; }, get chosen() { return keeps; }, get period() { return period; },
    /** At every refresh of the screen: is a picture due? */
    due(now: number): boolean {
      const gap = last < 0 ? 0 : now - last;
      last = now;
      if (gap > 400) { drawn = -1; gaps.length = 0; slow = 0; forget(); }
      else if (gap > 1) {
        gaps.push(gap);
        if (gaps.length > 60) gaps.shift();
        // (A busy page misses refreshes and never gains one: the short gaps are the screen's. All of them are long where the
        // graphics card cannot keep up, so only one with time to spare tells of a slower screen.)
        if (gaps.length > 7) {
          const short = Math.min(1000 / 24, Math.max(1000 / 250, quantile(gaps, 0.2)));
          if (short < period || (times.length > 7 && quantile(times, 0.5) < short * 0.6)) period = short;
        }
      }
      if (drawn >= 0 && now - drawn < (skip() - 0.5) * period) return false;
      drawn = now;
      look(now);
      return true;
    },
    /** A picture took the graphics card this long. */
    took(ms: number) { if (passing > 0) { passing--; return; } times.push(ms); if (times.length > 32) times.shift(); },
    /** How long a picture at Medium was found to take, before the first is shown: where to begin. */
    begin(medium: number) {
      if (keeps) return;
      // (Fewer dots give back about a fifth, which Medium at the full rate may count on; a dearer level must have room to spare.)
      const fits = ([name, at]: readonly [LevelName, 30 | 60]) => medium * COST[name] * (name === "medium" && at === 60 ? 0.85 : 1) < budget(at) * (name === "medium" ? 1 : SPARE);
      const best = [...STEPS].reverse().find(fits) ?? STEPS[0];
      to(...best);
    },
    /** Keep to a level, or choose again. */
    choose(name: LevelName | null) {
      keeps = name;
      longer = 20000; wait = 4000; rose = -Infinity; stepped = last;
      if (name) to(name, LEVELS[name].rate);
      else if (here() < 0) to(level, LEVELS[level].rate);
    },
  };
}
export type Pace = ReturnType<typeof createPace>;

/** The name of a level as the page says it. */
export const levelName = (name: LevelName) => name[0].toUpperCase() + name.slice(1);
export { LEVEL_NAMES };
