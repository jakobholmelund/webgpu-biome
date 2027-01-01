// Live "Make a place" bar pills and collapsible drawer for seeded places (`grove.html?seed=...`).

import "./maker.css";
import { sunAtHour } from "../../grove/hours.ts";
import type { Bench, Desk } from "../../steer/desk.ts";
import { LAYOUTS, type Layout, type Plan, type Season } from "./compose.ts";
import { PLACE_WEATHERS, type PlaceWeather } from "./edits.ts";
import type { Chosen, MadePlace } from "./mountain.ts";
import type { MadeDay } from "./sky.ts";
import { WOODS, type Woods, woodsOf } from "./woods.ts";

const LAYOUT_LABELS: Readonly<Record<Layout, string>> = {
  across: "Lake",
  shore: "Shore",
  high: "High",
  tarn: "Tarn",
  stream: "Stream",
  edge: "Meadow",
};

const WOODS_LABELS: Readonly<Record<Woods, string>> = {
  mountain: "Mountain",
  beech: "Beech",
  larch: "Larch",
  heath: "Heath",
  wet: "Wet",
};

const SEASON_LABELS: Readonly<Record<Season, string>> = {
  may: "May",
  june: "June",
  august: "August",
  september: "September",
  october: "October",
};

const WEATHER_LABELS: Readonly<Record<PlaceWeather, string>> = {
  clear: "Clear",
  fair: "Fair",
  broken: "Broken",
  overcast: "Overcast",
  rain: "Rain",
  flocks: "Flocks",
  veiled: "Veiled",
  towers: "Towers",
  storm: "Storm",
};

const made = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  set: Partial<HTMLElementTagNameMap[K]> = {},
  ...inside: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const el = Object.assign(document.createElement(tag), set);
  el.append(...inside);
  return el;
};

/** Finds sunrise and sunset clock hours for the active place & date (falls back cleanly near polar days). */
function sunBounds(place: MadePlace, date: number): { rise: number; set: number } {
  const upAt = (h: number) => sunAtHour(h, date, place.where)[1];
  let r0 = 2, r1 = 12;
  for (let i = 0; i < 16; i++) {
    const m = (r0 + r1) / 2;
    if (upAt(m) > 0) r1 = m;
    else r0 = m;
  }
  let s0 = 13, s1 = 23.5;
  for (let i = 0; i < 16; i++) {
    const m = (s0 + s1) / 2;
    if (upAt(m) > 0) s0 = m;
    else s1 = m;
  }
  return { rise: (r0 + r1) / 2, set: (s0 + s1) / 2 };
}

export interface MakerOptions {
  bar: HTMLElement;
  place: MadePlace;
  bench: Bench<Chosen>;
  desk: Desk<Chosen>;
  day: MadeDay;
  onClock(clock: number, why: string): void;
}

export interface MakerHandle {
  show(): void;
  sync(): void;
  dispose(): void;
}

export function mountMaker({ bar, place, bench, desk, day, onClock }: MakerOptions): MakerHandle {
  let open = false, busy = false;
  const status = made("span", { className: "mk-status" });
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  const shareUrl = (): string => {
    const url = new URL(bench.link(bench.state()));
    const { clock, date } = place.plan.sun;
    if (Math.abs(day.clock - clock) > 0.02) url.searchParams.set("time", String(Math.round(day.clock * 20) / 20));
    if (Math.round(day.date) !== Math.round(date)) url.searchParams.set("date", String(Math.round(day.date)));
    return url.href;
  };

  const copyLink = async (btn: HTMLButtonElement) => {
    const href = shareUrl();
    const prev = btn.textContent ?? "Copy link";
    try {
      await navigator.clipboard.writeText(href);
      btn.textContent = "Copied";
      status.textContent = "Link copied to clipboard";
    } catch {
      window.prompt("Copy this link:", href);
      status.textContent = "Link ready to copy";
    }
    setTimeout(() => { btn.textContent = prev; }, 1800);
  };

  const takeHome = () => {
    const state = bench.state();
    const plan: Plan = place.plan;
    const payload = {
      url: shareUrl(),
      seed: plan.seed,
      woods: plan.woods ?? "mountain",
      layout: plan.layout,
      sky: {
        weather: day.weather ?? plan.sky.weather ?? "fair",
        cover: day.cover,
        shafts: Boolean(day.shafts),
        clock: Math.round(day.clock * 100) / 100,
        date: Math.round(day.date),
      },
      choice: state,
      plan,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `biome-place-${plan.seed}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status.textContent = `Downloaded place ${plan.seed} recipe`;
  };

  const runEdit = async (why: string, edits: readonly Record<string, unknown>[]) => {
    if (busy) return;
    busy = true;
    sync();
    try {
      await desk.change({ why, edits, picture: false });
    } finally {
      busy = false;
      sync();
    }
  };

  const dealSeed = (nextSeed: number) => {
    const clamped = Math.max(0, Math.min(999999, Math.trunc(nextSeed) || 0));
    void runEdit(`Seed ${clamped}`, [{ do: "place", seed: clamped }]);
  };

  const rollSeed = () => {
    const cur = place.plan.seed;
    let next = Math.floor(Math.random() * 999999) + 1;
    if (next === cur) next = (next % 999999) + 1;
    dealSeed(next);
  };

  // ---- Top-left compact pills ----
  const toggleBtn = made("button", { type: "button", className: "mk-pill", textContent: "Customize" });
  const rollPill = made("button", { type: "button", className: "mk-pill", textContent: "Deal another" });
  const copyPill = made("button", { type: "button", className: "mk-pill", textContent: "Copy link" });
  copyPill.dataset.hideNarrow = "1";
  const barGroup = made("div", { className: "mk-bar", hidden: true }, toggleBtn, rollPill, copyPill, status);
  bar.append(barGroup);

  // ---- Collapsible drawer ----
  const drawer = made("section", { className: "mk-drawer", hidden: true, id: "place-maker-drawer" });
  drawer.setAttribute("aria-label", "Make this place");
  toggleBtn.setAttribute("aria-controls", drawer.id);
  toggleBtn.setAttribute("aria-expanded", "false");

  const closeBtn = made("button", { type: "button", className: "mk-close", ariaLabel: "Close" });
  closeBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  const head = made("div", { className: "mk-head" }, made("h2", { textContent: "Make a place" }), closeBtn);

  // Seed
  const seedInput = made("input", { type: "number", min: "0", max: "999999", step: "1", ariaLabel: "Place number" });
  const seedGo = made("button", { type: "button", className: "mk-chip", textContent: "Go" });
  const seedRoll = made("button", { type: "button", className: "mk-chip", textContent: "Deal" });
  const seedGroup = made(
    "div",
    { className: "mk-group" },
    made("span", { className: "mk-label", textContent: "Number" }),
    made("div", { className: "mk-seed" }, seedInput, seedGo, seedRoll),
  );

  // Woods (navigates because each wood set loads its own .ctrees & .grounds)
  const woodsRow = made("div", { className: "mk-chips" });
  const woodsButtons = new Map<Woods, HTMLButtonElement>();
  for (const w of WOODS) {
    const b = made("button", { type: "button", className: "mk-chip", textContent: WOODS_LABELS[w] });
    b.addEventListener("click", () => {
      const cur: Woods = place.plan.woods ?? "mountain";
      if (cur === w) return;
      const url = new URL(shareUrl());
      url.searchParams.set("woods", w);
      url.searchParams.delete("season");
      url.searchParams.delete("leader");
      location.href = url.href;
    });
    woodsButtons.set(w, b);
    woodsRow.append(b);
  }
  const woodsGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label", textContent: "Woods" }), woodsRow);

  // Layout
  const layoutRow = made("div", { className: "mk-chips" });
  const layoutButtons = new Map<Layout, HTMLButtonElement>();
  for (const l of LAYOUTS) {
    const b = made("button", { type: "button", className: "mk-chip", textContent: LAYOUT_LABELS[l] });
    b.addEventListener("click", () => {
      if (place.plan.layout === l) return;
      void runEdit(`Layout: ${LAYOUT_LABELS[l]}`, [{ do: "place", layout: l }]);
    });
    layoutButtons.set(l, b);
    layoutRow.append(b);
  }
  const layoutGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label", textContent: "Layout" }), layoutRow);

  // Season (depends on current woods)
  const seasonRow = made("div", { className: "mk-chips" });
  const stock = woodsOf(place.plan.woods);
  const availSeasons: readonly Season[] = stock ? (Object.keys(stock.seasons) as Season[]) : (["june", "september"] as const);
  const seasonButtons = new Map<Season, HTMLButtonElement>();
  for (const s of availSeasons) {
    const b = made("button", { type: "button", className: "mk-chip", textContent: SEASON_LABELS[s] });
    b.addEventListener("click", () => {
      void runEdit(`Season: ${SEASON_LABELS[s]}`, [{ do: "place", season: s }]);
    });
    seasonButtons.set(s, b);
    seasonRow.append(b);
  }
  const seasonGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label", textContent: "Season" }), seasonRow);

  // Weather (all 9 named webgpu-clouds weathers)
  const weatherRow = made("div", { className: "mk-chips" });
  const weatherButtons = new Map<PlaceWeather, HTMLButtonElement>();
  for (const w of PLACE_WEATHERS) {
    const b = made("button", { type: "button", className: "mk-chip", textContent: WEATHER_LABELS[w] });
    b.addEventListener("click", () => {
      void runEdit(`Weather: ${WEATHER_LABELS[w]}`, [{ do: "place", weather: w }]);
    });
    weatherButtons.set(w, b);
    weatherRow.append(b);
  }
  const weatherGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label", textContent: "Weather" }), weatherRow);

  // Sky extras: Light shafts + quick Hour presets
  const shaftsBtn = made("button", { type: "button", className: "mk-chip", textContent: "Light shafts" });
  shaftsBtn.addEventListener("click", () => {
    const next = !day.shafts;
    void runEdit(`Light shafts ${next ? "on" : "off"}`, [{ do: "sky", shafts: next ? "on" : "off" }]);
  });
  const hourRow = made("div", { className: "mk-chips" });
  for (const [label, pick] of [
    ["Dawn", () => sunBounds(place, day.date).rise + 0.45],
    ["Day", () => 13],
    ["Sunset", () => sunBounds(place, day.date).set - 0.45],
    ["Night", () => 23.5],
  ] as const) {
    const b = made("button", { type: "button", className: "mk-chip", textContent: label });
    b.addEventListener("click", () => {
      const h = Math.max(0, Math.min(24, pick()));
      onClock(h, `${label} light`);
      sync();
    });
    hourRow.append(b);
  }
  hourRow.append(shaftsBtn);
  const skyExtrasGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label", textContent: "Light & shafts" }), hourRow);

  // Wood & Flowers density sliders
  const woodOut = made("output", { textContent: "50%" });
  const woodSlider = made("input", { type: "range", className: "mk-range", min: "0", max: "1", step: "0.05", ariaLabel: "Wood cover" });
  woodSlider.addEventListener("input", () => { woodOut.textContent = `${Math.round(Number(woodSlider.value) * 100)}%`; });
  woodSlider.addEventListener("change", () => { void runEdit("Wood cover", [{ do: "place", wood: Number(woodSlider.value) }]); });
  const woodGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label" }, "Wood", woodOut), woodSlider);

  const flowerOut = made("output", { textContent: "50%" });
  const flowerSlider = made("input", { type: "range", className: "mk-range", min: "0", max: "1", step: "0.05", ariaLabel: "Flower cover" });
  flowerSlider.addEventListener("input", () => { flowerOut.textContent = `${Math.round(Number(flowerSlider.value) * 100)}%`; });
  flowerSlider.addEventListener("change", () => { void runEdit("Flower cover", [{ do: "place", flowers: Number(flowerSlider.value) }]); });
  const flowerGroup = made("div", { className: "mk-group" }, made("span", { className: "mk-label" }, "Flowers", flowerOut), flowerSlider);

  // Footer actions
  const copyBtn = made("button", { type: "button", className: "mk-btn main", textContent: "Copy link" });
  const takeBtn = made("button", { type: "button", className: "mk-btn", textContent: "Take home (.json)" });
  const actions = made("div", { className: "mk-actions" }, copyBtn, takeBtn);

  drawer.append(head, seedGroup, woodsGroup, layoutGroup, seasonGroup, weatherGroup, skyExtrasGroup, woodGroup, flowerGroup, actions);
  document.body.append(drawer);

  const setOpen = (next: boolean) => {
    open = next;
    drawer.hidden = !open;
    toggleBtn.setAttribute("aria-expanded", String(open));
    if (open) sync();
  };

  toggleBtn.addEventListener("click", () => setOpen(!open));
  closeBtn.addEventListener("click", () => { setOpen(false); toggleBtn.focus(); });
  rollPill.addEventListener("click", rollSeed);
  seedRoll.addEventListener("click", rollSeed);
  seedGo.addEventListener("click", () => dealSeed(Number(seedInput.value)));
  seedInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); dealSeed(Number(seedInput.value)); } });
  copyPill.addEventListener("click", () => void copyLink(copyPill));
  copyBtn.addEventListener("click", () => void copyLink(copyBtn));
  takeBtn.addEventListener("click", takeHome);

  // Keep walker keys from firing while interacting with the drawer.
  drawer.addEventListener("keydown", (e) => { if (/^(Arrow|Page|Space|Enter|Home|End|Tab|Key[WASD]|Digit[1-9])/.test(e.code)) e.stopPropagation(); });
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    const inside = drawer.contains(document.activeElement);
    setOpen(false);
    if (inside) toggleBtn.focus();
  };
  addEventListener("keydown", onEscape);

  function sync() {
    const plan = place.plan, state = bench.state();
    if (document.activeElement !== seedInput) seedInput.value = String(plan.seed);
    rollPill.disabled = seedRoll.disabled = seedGo.disabled = busy;
    const activeWoods: Woods = plan.woods ?? "mountain";
    for (const [w, b] of woodsButtons) b.setAttribute("aria-pressed", String(w === activeWoods));
    for (const [l, b] of layoutButtons) b.setAttribute("aria-pressed", String(l === plan.layout));
    const curSeason = state.season ?? (plan.sun.date > 265 ? "october" : plan.sun.date > 245 ? "september" : plan.sun.date > 215 ? "august" : plan.sun.date < 152 ? "may" : "june");
    for (const [s, b] of seasonButtons) b.setAttribute("aria-pressed", String(s === curSeason));
    const activeWeather = day.weather ?? plan.sky.weather ?? "fair";
    for (const [w, b] of weatherButtons) b.setAttribute("aria-pressed", String(w === activeWeather));
    shaftsBtn.setAttribute("aria-pressed", String(Boolean(day.shafts)));
    woodSlider.value = String(plan.wood);
    woodOut.textContent = `${Math.round(plan.wood * 100)}%`;
    flowerSlider.value = String(plan.flowers);
    flowerOut.textContent = `${Math.round(plan.flowers * 100)}%`;
  }
  sync();

  return {
    show() { barGroup.hidden = false; sync(); },
    sync,
    dispose() {
      removeEventListener("keydown", onEscape);
      barGroup.remove();
      drawer.remove();
    },
  };
}
