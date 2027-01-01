// What the person sees of their AI app at work (link.ts has the connection): a small button in a corner of the page, and
// behind it how to connect, what the app is doing, the last steps with "Take back", and "Stop". There is no button where
// the server that the page comes from has no way for an app (tools/steer-link.ts): the public site has none yet.
//
//   mountCard(desk, { corner: "bottom right" })              // 18 px from both sides
//   mountCard(desk, { corner: "top right", away: [18, 74] }) // under what stands there already
//
// Import it with a plain `import` at the top of the page's module: link.ts has to come before the page's first frame.

import "./card.css";
import type { Desk } from "./desk.ts";
import { type State, createLink, drawing, invited, remembered } from "./link.ts";

export type Corner = "top left" | "top right" | "bottom left" | "bottom right";

const SHOWN = 4;
const ASK: Readonly<Record<Desk["page"], string>> = { place: "“Open a clearing by the water, with three birches in it.”", studio: "“Grow an old oak, broad and low, and clear its trunk to two metres.”" };
const made = <K extends keyof HTMLElementTagNameMap>(tag: K, set: Partial<HTMLElementTagNameMap[K]> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] => { const e = Object.assign(document.createElement(tag), set); e.append(...inside); return e; };
const button = (text: string, press: () => void, className = "") => { const b = made("button", { type: "button", className, textContent: text }); b.addEventListener("click", press); return b; };

/** Whether an app can be connected here. Only a server on this machine offers it, so nowhere else is it even asked: every visit would leave a "not found" behind. */
async function offered(): Promise<boolean> {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return false;
  try { const r = await fetch("/steer/here", { cache: "no-store" }); return r.ok && (await r.text()) === "biome-steer"; } catch { return false; }
}

/** Puts the card on the page, where an app can be connected at all. What it gives back takes it away again. */
export function mountCard(desk: Desk, { corner, away = [18, 18] }: { corner: Corner; /** How far from the side and from the top or bottom, px. */ away?: readonly [side: number, end: number] }): () => void {
  // (The public site has no way for an app yet, and does not carry the card.)
  if (import.meta.env.MODE === "site") return () => {};
  let gone = false, card: HTMLElement | null = null;
  void offered().then((is) => { if (is && !gone) card = build(desk, corner, away); });
  return () => { gone = true; card?.dispatchEvent(new Event("away")); card?.remove(); };
}

function build(desk: Desk, corner: Corner, [side, end]: readonly [number, number]): HTMLElement {
  const link = createLink(desk), [upright, across] = corner.split(" "), address = `${location.origin}/mcp`;
  /** What the desk itself is doing (a change, or a step taken back), and whether the link's question is still open. */
  let working: string | null = null, asks = invited && !remembered(), open = asks, stopped = false;
  const seen = new WeakSet(desk.steps);

  // ---- Its parts: made once, so that the keyboard's place is not lost while the app works ----
  const word = made("span"), opener = button("", () => { show(!open); if (open && link.state === "off" && !asks && !stopped) begin(); }, "steer-open");
  opener.append(made("i"), word);
  const title = made("h2"), says = made("p", { className: "steer-now" }), spoken = made("p", { className: "steer-said" });
  spoken.setAttribute("role", "status");
  const line = (text: string, copied: string) => {
    const code = made("code", { textContent: copied }), copy = button("Copy", () => void navigator.clipboard.writeText(copied).then(() => { copy.textContent = "Copied"; spoken.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 2000); }, () => getSelection()?.selectAllChildren(code)));
    copy.setAttribute("aria-label", `Copy: ${text}`);
    return made("li", {}, made("span", { textContent: text }), copy, code);
  };
  const how = made("ol", { className: "steer-how" }, line("Add this to your AI app:", address), line("Or, for Claude Code:", `claude mcp add --transport http biome ${address}`), made("li", {}, made("span", { textContent: `Then ask, for example: ${ASK[desk.page]}` })));
  const letIt = made("div", { className: "steer-pair" }, button("Let it", () => { answered(); begin(); }, "steer-main"), button("Not now", () => { answered(); show(false); }));
  const steps = made("ol", { className: "steer-steps" }), back = button("Take back", () => void takeBack(), "steer-back"), stop = button("Stop", () => { stopped = true; link.disconnect(); again.focus(); }), again = button("Connect again", () => { stopped = false; begin(); stop.focus(); });
  const panel = made("div", { className: "steer-panel", id: "steer-panel" }, title, says, how, letIt, steps, stop, again);
  opener.setAttribute("aria-controls", panel.id);
  const card = made("section", { className: "steer" }, opener, panel, spoken);
  card.setAttribute("aria-label", "Your AI app");
  Object.assign(card.dataset, { upright, across });
  card.style.setProperty("--side", `${side}px`);
  card.style.setProperty("--end", `${end}px`);

  const begin = () => { link.connect(); draw(); };
  const show = (to: boolean) => { open = to; draw(); };
  /** The link's question has its answer: the address does not ask it again. */
  const answered = () => { asks = false; const url = new URL(location.href); url.searchParams.delete("ai"); history.replaceState(history.state, "", url); opener.focus(); draw(); };
  const takeBack = async () => {
    const last = desk.steps.at(-1);
    if (!last || back.getAttribute("aria-disabled") === "true") return;
    // (They may turn to their chat before it is done.)
    const done = drawing();
    try { await desk.back(); spoken.textContent = `Taken back: ${last.why}`; } catch { says.textContent = spoken.textContent = "That could not be taken back."; } finally { done(); }
    if (!desk.steps.length && !card.contains(document.activeElement)) opener.focus();
  };

  // ---- What it says ----
  let told = "";
  const tell = (text: string) => { if (text !== told) spoken.textContent = told = text; };
  function draw(): void {
    const { state, app, doing } = link, busy = working !== null || state === "busy", off = state === "off", what = working ?? doing;
    card.dataset.state = busy ? "busy" : asks ? "asks" : state;
    const lines: Record<State, [title: string, says: string]> = {
      off: stopped ? ["Stopped", "No app reaches this page now."] : ["Connect your AI", ""],
      waiting: ["Connect your AI", "Waiting for your app. It can look at this page and change it. You can take each change back."],
      on: [`${app} is connected`, "Ask it for something, and watch."], busy: [`${app || "Your AI app"} is working`, ""], lost: ["The connection is lost", "The page's server does not answer. Trying again."],
    }, [name, more] = asks ? ["Your AI app opened this page", "Let it look at this page and change it? You can take each change back."] : lines[busy ? "busy" : state];
    const now = what ? what.replace(/^./, (c) => c.toUpperCase()) : "";
    title.textContent = off && busy ? "One moment" : name;
    says.textContent = busy ? now : more;
    word.textContent = busy && now ? (off || /^Taking back/.test(now) ? now : `${app || "Your AI app"}: ${what}`) : off ? "Connect your AI" : state === "waiting" ? "Waiting for your AI" : name;
    opener.title = word.textContent;
    how.hidden = asks || state !== "waiting";
    letIt.hidden = !asks;
    stop.hidden = off;
    again.hidden = !off || !stopped || asks;
    panel.hidden = !open;
    opener.setAttribute("aria-expanded", String(open));
    // (Not `disabled`: the keyboard's place would be lost each time the app does something.)
    back.setAttribute("aria-disabled", String(busy));

    const last = desk.steps.slice(-SHOWN).reverse(), focused = document.activeElement === back;
    steps.hidden = !last.length;
    steps.replaceChildren(...last.map((s, i) => made("li", {}, made("span", { textContent: s.why }), made("small", { textContent: s.by === "person" ? "You" : s.app ?? (app || "Your AI app") }), ...(i ? [] : [back]))));
    if (focused && last.length) back.focus();
    tell(asks ? "Your AI app opened this page and asks to change it." : busy ? (working === null ? told : word.textContent) : off && !stopped ? "" : state === "on" ? (/^(Waiting|The connection)/.test(told) ? name : told) : state === "waiting" ? word.textContent : title.textContent);
  }

  link.onChange = draw;
  // (Whatever the page itself wants to hear of its desk goes on as it was.)
  const { onStep, onBusy } = desk;
  desk.onStep = () => { onStep?.(); const last = desk.steps.at(-1); if (last && !seen.has(last)) { seen.add(last); if (last.by === "app") tell(`Done: ${last.why}`); } draw(); };
  desk.onBusy = (why) => { onBusy?.(why); working = why; draw(); };

  // (The keys that press and leaf belong to the card while it has them. The page would walk, or keep Space for itself.)
  card.addEventListener("keydown", (e) => { if (/^(Arrow|Page|Space|Enter|Home|End|Tab)/.test(e.code)) e.stopPropagation(); });
  const escape = (e: KeyboardEvent) => { if (e.key !== "Escape" || !open) return; const inside = card.contains(document.activeElement); show(false); if (inside) opener.focus(); };
  addEventListener("keydown", escape);
  card.addEventListener("away", () => { removeEventListener("keydown", escape); measure.disconnect(); document.body.style.removeProperty("--steer-high"); link.onChange = null; link.disconnect(); Object.assign(desk, { onStep, onBusy }); });

  document.body.append(card);
  // (For a page that makes room for it: studio.html.)
  const measure = new ResizeObserver(() => document.body.style.setProperty("--steer-high", `${card.offsetHeight}px`));
  measure.observe(card);
  if (remembered()) link.connect();
  draw();
  return card;
}
