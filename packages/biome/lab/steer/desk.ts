// The desk of a page: what a person's own AI app can do there, and how each change is kept so that it can be taken back.
// A page (a made place, the studio) gives a `Bench`: its state as plain data, what an edit makes of it, and how it is
// shown. The desk does the rest the same way for both. It holds no connection: link.ts brings the calls.

import { type Edit, type Words, guideOf, readEdit, trimmed } from "./words.ts";

export interface Picture { /** Base64, without its head. */ data: string; type: "image/jpeg" | "image/png" }
export interface Said { text: string; pictures?: Picture[]; error?: boolean }
export interface Became { done: boolean; says: string }
/** Where a picture is taken from. "here": as the person sees it now. "start": as the page opens. "map": from above, with names. Or any spot, each page in its own words. */
export type From = string | Readonly<Record<string, number>>;

export interface Bench<S> {
  page: "place" | "studio";
  words: Words;
  /** What an app has to know beside the table of edits: a few lines. */
  about: string;
  state(): S;
  /** What `state` becomes with these edits, and what became of each. Nothing is drawn, and `state` stays as it is. */
  with(state: S, edits: readonly Edit[]): { state: S; became: Became[] };
  /** Resolves when it is on the screen. */
  show(state: S): Promise<void>;
  /** What is there, in words that are enough without a picture. `near`: name what stands within so many metres; 0 after a change, when only what may be otherwise now has to be told. `from`: where the picture beside it is taken from. */
  tell(near: number, from?: From): string;
  picture(from: From): Promise<Picture | { why: string }>;
  /** The page's address with all of this in it. */
  link(state: S): string;
  /** What to go back to when this step is taken back, where that is not simply how it was before. */
  back?(step: Step<S>): S;
}
export interface Step<S> { by: "app" | "person"; app?: string; why: string; before: S; after: S }
export interface Desk<S = unknown> {
  readonly page: Bench<S>["page"];
  look(o: { from?: From; near?: number; picture?: boolean; guide?: boolean }): Promise<Said>;
  change(o: { why?: string; edits?: unknown; picture?: boolean }, app?: string): Promise<Said>;
  undo(app?: string): Promise<Said>;
  /** The person changed something themself, by hand: kept as a step like any other. The same thing right after (a slider moved twice) is one step with the first. */
  did(why: string, before: S): void;
  /** Takes the last step back, whoever made it. */
  back(): Promise<void>;
  readonly steps: readonly Step<S>[];
  /** Called when a step was made or taken back, and when work begins (`busy`, with its why) and ends (null). */
  onStep: (() => void) | null;
  onBusy: ((why: string | null) => void) | null;
}

export const MOST_EDITS = 40;
const KEPT = 60;
/** A tab remembers the steps of its last few pages, so that they can still be taken back after it was somewhere else (the studio, say) and came back. */
const ON = "biome-steps", PAGES = 4, LEFT = 20;
interface Page<S> { at: string; steps: Step<S>[] }
/** Neither what was wanted nor what was before could be shown. */
class Halfway extends Error {}
const oneLine = (v: unknown, most: number) => String(v ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, most);

/** `box`: where a tab keeps what it has to remember (`() => sessionStorage`; a browser may refuse it). */
export function createDesk<S>(bench: Bench<S>, box?: () => Pick<Storage, "getItem" | "setItem">): Desk<S> {
  const pages = (): Page<S>[] => { try { const all: unknown = JSON.parse(box?.().getItem(ON) ?? "[]"); return (Array.isArray(all) ? all : []).filter((p: Partial<Page<S>> | null): p is Page<S> => typeof p?.at === "string" && Array.isArray(p.steps) && p.steps.every((s) => s && typeof s.why === "string" && !!s.before && !!s.after)); } catch { return []; } };
  const addressNow = () => bench.link(bench.state()), steps: Step<S>[] = box ? pages().find((p) => p.at === addressNow())?.steps ?? [] : [];
  let left = box ? addressNow() : "";
  /** Something was done or taken back: it is written down, and told. */
  const stepped = () => {
    if (steps.length > KEPT) steps.shift();
    if (box) { const at = addressNow(), others = pages().filter((p) => p.at !== at && p.at !== left); left = at; try { box().setItem(ON, JSON.stringify([...others, { at, steps: steps.slice(-LEFT) }].slice(-PAGES))); } catch { /* (Then they last as long as the page.) */ } }
    desk.onStep?.();
  };
  let told = false, line: Promise<unknown> = Promise.resolve();
  /** One thing at a time: whoever comes while something is being made waits for it. */
  const inTurn = <T,>(job: () => Promise<T>): Promise<T> => { const mine = line.then(job); line = mine.catch(() => {}); return mine; };
  const guide = () => { told = true; return `${bench.about}\n\nTHE EDITS (each is an object: { "do": <name>, ... })\n\n${guideOf(bench.words)}`; };
  const photo = async (from: From, wanted: boolean): Promise<{ pictures?: Picture[]; note: string }> => {
    if (!wanted) return { note: "" };
    const p = await bench.picture(from);
    return "why" in p ? { note: `\n\n(No picture: ${p.why})` } : { pictures: [p], note: "" };
  };
  const failed = (e: unknown): Said => ({ text: `That did not work: ${oneLine(e instanceof Error ? e.message : e, 300)}. ${e instanceof Halfway ? "And the page could not be put back as it was: ask the person to load it again." : "The page is as it was."}`, error: true });
  /** Shows it, or goes back to how it was. */
  const show = async (state: S, why: string) => {
    const before = bench.state();
    desk.onBusy?.(why);
    try { await bench.show(state).catch(async (e) => { await bench.show(before).catch(() => { throw new Halfway(e instanceof Error ? e.message : String(e)); }); throw e; }); } finally { desk.onBusy?.(null); }
  };
  const takeBack = async (step: Step<S>) => { await show(bench.back?.(step) ?? step.before, `Taking back: ${step.why}`); steps.splice(steps.indexOf(step), 1); stepped(); };

  const desk: Desk<S> = {
    page: bench.page, steps, onStep: null, onBusy: null,
    look: ({ from = "here", near = 25, picture = true, guide: wanted = !told } = {}) => inTurn(async () => {
      const { pictures, note } = await photo(from, picture), words = bench.tell(Math.min(120, Math.max(0, Number(near) || 0)), from);
      return { text: `${wanted ? `${guide()}\n\nWHAT IS THERE NOW\n\n` : ""}${words}${note}`, pictures };
    }).catch(failed),

    change: ({ why, edits, picture = true } = {}, app) => inTurn(async (): Promise<Said> => {
      const said = oneLine(why, 140), help = told ? "" : `\n\n${guide()}`;
      if (!said) return { text: `Say in a few plain words what this changes ("why"): the person reads it.${help}`, error: true };
      if (!Array.isArray(edits) || !edits.length) return { text: `"edits" is a list of edits.${help}`, error: true };
      if (edits.length > MOST_EDITS) return { text: `At most ${MOST_EDITS} edits at a time; these are ${edits.length}. Nothing was changed.`, error: true };
      const read = edits.map((e) => readEdit(bench.words, e)), bad = read.flatMap((e, i) => ("why" in e ? [`${i + 1}. ${e.why}`] : []));
      if (bad.length) return { text: `Nothing was changed, because not all of it was understood:\n${bad.join("\n")}${help}`, error: true };
      const before = bench.state(), { state: after, became } = bench.with(before, read as Edit[]), done = became.filter((b) => b.done).length, report = became.map((b, i) => `${i + 1}. ${(read[i] as Edit).do}: ${b.done ? "" : "NOT DONE, "}${[b.says, ...(b.done ? trimmed(bench.words, edits[i], read[i] as Edit) : [])].join("; ")}`).join("\n"), missing = became.length - done;
      if (!done) return { text: `Nothing was changed:\n${report}`, error: true };
      await show(after, said);
      steps.push({ by: "app", app, why: missing ? `${said} (${missing} of ${became.length} not possible)` : said, before, after });
      stepped();
      const { pictures, note } = await photo("here", picture);
      return { text: `${report}\n\nThe person sees ${missing ? "what was done" : "it"}, and can take it back.${note}\n\n${bench.tell(0)}`, pictures };
    }).catch(failed),

    undo: (_app) => inTurn(async (): Promise<Said> => {
      const last = steps.at(-1);
      if (!last) return { text: "There is nothing to take back.", error: true };
      if (last.by === "person") return { text: `The person has changed something since (${last.why}), and that is theirs. Change it forward instead, or ask them.`, error: true };
      await takeBack(last);
      const { pictures, note } = await photo("here", true);
      return { text: `Taken back: ${last.why}.${note}\n\n${bench.tell(0)}`, pictures };
    }).catch(failed),

    did(why, before) {
      const step: Step<S> = { by: "person", why: oneLine(why, 140), before, after: bench.state() }, last = steps.at(-1);
      if (last?.by === "person" && last.why === step.why) last.after = step.after; else steps.push(step);
      stepped();
    },
    back: () => inTurn(async () => { const last = steps.at(-1); if (last) await takeBack(last); }),
  };
  return desk;
}
