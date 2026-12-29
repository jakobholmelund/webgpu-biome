// The tab's side of the way to a person's own AI app. The app speaks to the server that these pages come from
// (tools/steer-link.ts), which hands each call to this tab as an event; here it goes to the page's desk, and the answer
// goes back. Nothing is connected until the person presses "Connect your AI" (card.ts). From then on the tab remembers
// it as it goes from page to page, until they press "Stop" or close it.

import type { Desk, Said } from "./desk.ts";

/** off: not connected. waiting: no app has come yet. on: one has. busy: it has something done now. lost: the server does not answer. */
export type State = "off" | "waiting" | "on" | "busy" | "lost";
export interface Link {
  readonly state: State;
  /** The app that asked last, by its name; "" before one has. */
  readonly app: string;
  /** What is done for it now, in a few words; "" when nothing is. */
  readonly doing: string;
  connect(): void;
  disconnect(): void;
  onChange: (() => void) | null;
}
interface Call { id: string; tool: string; args: Record<string, unknown>; app: string }

const KEPT = "biome-steer";
interface Kept { key: string; app: string; /** Where this tab was as it last left a page, and the page before the one it is at now, as it was left. */ left: string; back: string }
const kept = (): Kept | null => { try { const k = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Partial<Kept> | null; return k && { key: String(k.key ?? ""), app: String(k.app ?? ""), left: String(k.left ?? ""), back: String(k.back ?? "") }; } catch { return null; } };
const keep = (k: Partial<Kept> | null) => { try { if (k) sessionStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...k })); else sessionStorage.removeItem(KEPT); } catch { /* (Then the next page asks again.) */ } };
const address = () => location.pathname + location.search + location.hash;
/** What this tab left to come here is the page an app can go back to (`go`): with all that was done there, which is in its address. A page loaded anew is no other page. */
const arrive = () => { const k = kept(); if (k?.left && k.left !== address()) keep({ back: k.left, left: "" }); };
/** Whether the person had connected in this tab, on this page or the one before. */
export const remembered = (): boolean => kept() !== null;
/** Whether an app's link brought the person here (tools/steer-link.ts, `open`): then the card asks them at once. */
export const invited = typeof location !== "undefined" && new URLSearchParams(location.search).has("ai");

const APPS: [RegExp, string][] = [[/claude/i, "Claude"], [/codex|openai|chatgpt/i, "Codex"], [/cursor/i, "Cursor"], [/gemini|antigravity/i, "Gemini"]];
export const appCalled = (name: string): string => APPS.find(([is]) => is.test(name))?.[1] ?? (name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 40) || "Your AI app");

// ---- Frames in a covered window ----
// A person who talks to their app has this page behind it or beside it. A browser asks a covered page for no frames at
// all, and slows its timers: a change would never be shown, nor a picture taken. A worker's clock goes on, though. So
// while something is done for an app, frames that the browser does not ask for are run by that clock. Only in a tab that
// was connected, and only then.

/** This many ms without a frame, and the browser is thought to have stopped asking (it says so at once by `hidden`). */
const OVERDUE = 1200, GAP = 60;
let run: (() => void) | null = null, clock: Worker | null = null, jobs = 0;
function takeFrames(): void {
  if (run) return;
  const native = requestAnimationFrame.bind(globalThis), cancel = cancelAnimationFrame.bind(globalThis), FIRST = 2 ** 40;
  let waiting = new Map<number, FrameRequestCallback>(), running = waiting, last = FIRST, asked = 0, ran = 0;
  const frame = (now: number) => {
    ran = now;
    running = waiting;
    waiting = new Map();
    for (const [id, call] of running) if (running.delete(id)) try { call(now); } catch (e) { reportError(e); }
  };
  globalThis.requestAnimationFrame = (call) => {
    waiting.set(++last, call);
    if (!asked) { asked = performance.now(); native((now) => { asked = 0; frame(now); }); }
    return last;
  };
  // (One asked for before this began is the browser's own.)
  globalThis.cancelAnimationFrame = (id) => { if (id <= FIRST) cancel(id); else { waiting.delete(id); running.delete(id); } };
  run = () => { const now = performance.now(); if (asked && waiting.size && now - ran >= GAP && (document.hidden || now - asked > OVERDUE)) frame(now); };
}
/** Frames go on from now until what it gives back is called. */
export function drawing(): () => void {
  takeFrames();
  if (!jobs++) {
    const from = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${GAP / 2})`], { type: "text/javascript" }));
    clock = new Worker(from);
    clock.onmessage = () => run?.();
    URL.revokeObjectURL(from);
  }
  let over = false;
  return () => { if (over) return; over = true; if (!--jobs) { clock?.terminate(); clock = null; } };
}
// (A page that an app sent this tab to may never be in front while it is made: it has frames from its first on, until the app has looked, or for a minute.)
let arriving: (() => void) | null = null;
if (typeof sessionStorage !== "undefined" && remembered()) { arrive(); arriving = drawing(); setTimeout(() => arriving?.(), 60_000); }

// ---- The link ----

const COVERED = "\n\n(The page lies behind another window or tab, where a browser draws nothing. If the person puts it beside this chat there will be pictures.)";

export function createLink(desk: Desk): Link {
  let source: EventSource | null = null, tab = "", line: Promise<unknown> = Promise.resolve(), told = 0;
  const key = kept()?.key || Math.random().toString(36).slice(2) + Date.now().toString(36);
  const now = { state: "off" as State, app: kept()?.app ?? "", doing: "" };
  const set = (to: Partial<typeof now>) => { Object.assign(now, to); link.onChange?.(); };
  const post = (path: string, body: object) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tab, ...body }), keepalive: path === "/steer/bye" }).catch(() => {});

  /** Which tab a call goes to when several are connected: the one the person was last in. */
  const front = () => {
    const t = performance.now();
    if (!source || !tab || (!document.hidden && t - told < 1000)) return;
    told = document.hidden ? 0 : t;
    void post("/steer/front", { hidden: document.hidden });
  };

  const take = async (from: EventSource, { id, tool, args, app }: Call) => {
    if (source !== from) return;
    keep({ key, app: appCalled(app) });
    set({ state: "busy", app: appCalled(app), doing: tool === "look" ? "looking" : tool === "undo" ? "taking its last change back" : (typeof args.why === "string" ? args.why : "").replace(/\s+/g, " ").trim().slice(0, 140) || "changing something" });
    const done = drawing(), mine = tab;
    let said: Said;
    try {
      if (tool === "look") said = await desk.look(args as Parameters<Desk["look"]>[0]);
      else if (tool === "change") said = await desk.change(args as Parameters<Desk["change"]>[0], now.app);
      else if (tool === "undo") said = await desk.undo(now.app);
      else said = { text: `This page does not know "${tool}".`, error: true };
    } catch (e) { said = { text: `That did not work: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`, error: true }; }
    done();
    arriving?.();
    if (document.hidden && !said.error && !said.pictures?.length && args.picture !== false) said = { ...said, text: said.text + COVERED };
    // (If the person pressed Stop meanwhile, the app has its answer already, and this one is not taken.)
    if (source !== from) return;
    await post("/steer/answer", { tab: mine, id, ...said });
    if (source === from) set({ state: "on", doing: "" });
  };

  /** To another page, or the same one with other words: always loaded anew, as from a link. */
  const go = (to: string) => {
    const there = new URL(to, location.href);
    if (there.origin !== location.origin || !/\/(grove|studio)(\.html)?$/.test(there.pathname)) return;
    if (there.pathname + there.search !== location.pathname + location.search) return location.assign(there);
    if (there.hash !== location.hash) keep({ back: address() });
    history.replaceState(null, "", there);
    location.reload();
  };

  const connect = () => {
    if (source) return;
    keep({ key, app: now.app });
    takeFrames();
    const s = (source = new EventSource(`/steer/tab?${new URLSearchParams({ key, page: desk.page, hidden: document.hidden ? "1" : "0", back: kept()?.back ? "1" : "0" })}`)), read = <T,>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;
    s.addEventListener("hello", (e) => { tab = read<{ id: string }>(e).id; if (now.state === "lost") set({ state: now.app ? "on" : "waiting" }); });
    // (One after another, whoever asks.)
    s.addEventListener("call", (e) => { const call = read<Call>(e); line = line.then(() => take(s, call)).catch(() => {}); });
    // (It lets what is being made be finished, but not for ever: the app may be leaving because of it.)
    s.addEventListener("go", (e) => {
      const { to, app } = read<{ to: string; app: string }>(e);
      void Promise.race([line, new Promise((r) => setTimeout(r, 10_000))]).then(() => { if (source !== s) return; keep({ key, app: appCalled(app) }); set({ state: "busy", app: appCalled(app), doing: "opening another page" }); go(to === "back" ? kept()?.back || address() : to); }).catch(() => {});
    });
    s.addEventListener("error", () => {
      if (source !== s) return;
      set({ state: "lost", doing: "" });
      // (The browser tries again by itself, unless it was refused.)
      if (s.readyState === EventSource.CLOSED) setTimeout(() => { if (source === s) { source = null; connect(); } }, 5000);
    });
    set({ state: now.app ? "on" : "waiting", doing: "" });
  };
  const disconnect = () => {
    if (!source) return;
    void post("/steer/bye", {});
    source.close();
    source = null;
    keep(null);
    arriving?.();
    set({ state: "off", app: "", doing: "" });
  };

  addEventListener("focus", front);
  addEventListener("pointerdown", front, { capture: true });
  document.addEventListener("visibilitychange", front);
  // (Kept by the browser for its Back button, a page has no connection: it takes it up again when it is come back to.)
  addEventListener("pagehide", () => { if (source) keep({ left: address() }); source?.close(); source = null; });
  addEventListener("pageshow", (e) => { if (e.persisted && remembered()) { arrive(); connect(); } });

  const link: Link = { get state() { return now.state; }, get app() { return now.app; }, get doing() { return now.doing; }, connect, disconnect, onChange: null };
  return link;
}
