// The grove: a small wood round a pond, to walk in. Everything in it is the workspace's own (grove/scene.ts).
//   ?place=desert goes to another of the places (places/index.ts).
//   ?view=1..6 starts at a set spot, ?time=5.5 at an hour of the day (5:30 in the morning), ?date=290 on a day of the year (17 October).
//   ?quality=low, medium, high or ultra keeps to that level, ?quality=auto has the page choose, as it does unasked (grove/pace.ts).

import * as THREE from "three/webgpu";
import { initWebGpuRenderer, pipelinesOf } from "webgpu-stage";
import { workDone } from "./answered.ts";
import { didNotCome } from "./came.ts";
import { createFinish } from "./grove/finish.ts";
import { clockFace, dateFace, lightAtHour } from "./grove/hours.ts";
import { LEVELS, LEVEL_NAMES, type LevelName } from "./grove/levels.ts";
import { createPace, levelName } from "./grove/pace.ts";
import { GREEN_LAND, createGroveSky } from "./grove/sky.ts";
import { createTake } from "./grove/take.ts";
import { pageAt, placeAt } from "./links.ts";
import { PLACES, type PlaceSky } from "./places/index.ts";
import type { openPlace } from "./places/made/bench.ts";
import type { MakerHandle } from "./places/made/maker.ts";
import type { MadeDay } from "./places/made/sky.ts";
import { type PlaceName, placeAsked } from "./places/names.ts";
import { MissingFile, arrived } from "./places/pack.ts";
import { type Why, shut } from "./shut.ts";
import { mountCard } from "./steer/card.ts";
import { createDesk } from "./steer/desk.ts";

const EYE = 1.68;
const query = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>("#view")!, say = document.querySelector<HTMLElement>("#say")!;

// ---- Where ----
const placeName = placeAsked();
let clearLoading = () => { say.classList.remove("loading"); delete say.dataset.busy; say.style.removeProperty("--pct"); };
/** The page ends here: it says why, and nothing after this runs. */
const stop = (why: Why, fault: unknown): never => {
  clearLoading();
  // (Who runs the page from its source is told how the file is made.)
  shut(why, { note: import.meta.env.DEV && fault instanceof MissingFile ? fault.make : undefined });
  throw fault;
};
/** A place made from a number (`?seed=7`, places/made/), or one of those with a name. */
const made = query.has("seed"), opened: { valley?: ReturnType<typeof openPlace> } = {}, asked = made ? { name: "Make a place", megabytes: 18, load: async () => { const { openPlace } = await import("./places/made/bench.ts"); return (opened.valley = openPlace(query)).place; } } : PLACES[placeName];
const place = await asked.load().catch((fault) => stop("fetch", fault));
document.title = `${asked.name} · Biome Graphics`;
canvas.setAttribute("aria-label", place.says);
const places = document.querySelector<HTMLSelectElement>("#place")!;
for (const [id, { name }] of Object.entries(PLACES)) places.add(new Option(name, id, false, !made && id === placeName));
if (made) places.add(new Option("Make a place", "", false, true), 0);
else places.add(new Option("Make a place", "__make__", false, false));
places.addEventListener("change", () => {
  if (places.value === "__make__") {
    const to = new URL(`${pageAt("grove")}?seed=7`, location.href);
    if (query.has("quality")) to.searchParams.set("quality", query.get("quality")!);
    location.href = to.href;
    return;
  }
  const to = new URL(placeAt(places.value as PlaceName), location.href);
  if (query.has("quality")) to.searchParams.set("quality", query.get("quality")!);
  location.href = to.href;
});
// (Come back to by the browser's Back button, the page is as it was left: with the place gone to in its list.)
addEventListener("pageshow", () => { places.value = made ? "" : placeName; });
const [FIRST, LAST] = place.day, [YEAR_FIRST, YEAR_LAST] = place.year ?? [place.opens.date, place.opens.date];
const DAY: MadeDay = {
  cover: Number(query.get("cover") ?? place.clouds.cover),
  seed: Number(query.get("sky") ?? place.clouds.seed),
  land: place.clouds.land ?? GREEN_LAND,
  clock: Math.min(LAST, Math.max(FIRST, Number(query.get("time") ?? place.opens.clock))),
  date: Math.min(YEAR_LAST, Math.max(YEAR_FIRST, Number(query.get("date") ?? place.opens.date))),
  later: 0,
  weather: place.clouds.weather,
  shafts: Boolean(place.clouds.shafts),
};
let clouds: PlaceSky | null = null;
const lightNow = (seconds = 0) => (clouds?.lightFor ? clouds.lightFor(DAY.clock, DAY.date, place.where, seconds) : lightAtHour(DAY.clock, DAY.date, place.where));

const slider = document.querySelector<HTMLInputElement>("#hour")!, clock = document.querySelector<HTMLOutputElement>("#clock")!, play = document.querySelector<HTMLButtonElement>("#play")!;
const year = document.querySelector<HTMLInputElement>("#year")!, dateSaid = document.querySelector<HTMLOutputElement>("#date")!;
const report = { ready: false, frames: 0, errors: [] as string[], counts: {} as Record<string, number>, pictures: false, steps: {} as Record<string, number>, /** Metres over a walker's eye, for a film. */ rise: 0 };
/** What is being done, and how much of all that is fetched has come: the trees and grounds as they come, the rest file by file. */
const what = new Text("Opening"), far = Object.assign(document.createElement("span"), { ariaHidden: "true" });
let come = 0, lost = false, lastBytes = 0, lastByteAt = performance.now();
say.classList.add("loading");
say.replaceChildren(what, far);
const ALL = asked.megabytes;
// (A dev server has the files uncut, and the code in pieces: what comes there is another number.)
const sayFar = () => {
  const bytes = come + arrived.bytes;
  if (bytes > lastBytes) { lastBytes = bytes; lastByteAt = performance.now(); }
  const fetching = arrived.active > 0 || /^Opening|^Fetching/i.test(what.data);
  if (fetching) {
    const pct = Math.min(0.95, Math.max(0.06, bytes / (ALL * 1e6)));
    say.style.setProperty("--pct", pct.toFixed(3));
    let suffix = import.meta.env.DEV ? "" : `, ${Math.min(ALL, Math.round(bytes / 1e6))} of ${ALL} MB`;
    if (arrived.retries > 0) {
      suffix += " — retrying…";
      say.dataset.busy = "1";
    } else if (arrived.active > 0 && performance.now() - lastByteAt >= 4000) {
      suffix += " — waiting on server…";
      say.dataset.busy = "1";
    } else {
      delete say.dataset.busy;
    }
    far.textContent = suffix;
  } else {
    far.textContent = "";
    say.dataset.busy = "1";
  }
};
const telling = (step: string) => { what.data = step; sayFar(); report.steps[step] ??= Math.round(performance.now()); };
new PerformanceObserver((list) => { for (const e of list.getEntries() as PerformanceResourceTiming[]) if (!/\.(ctrees|grounds)(\?|$)/.test(e.name)) come += e.encodedBodySize; }).observe({ type: "resource", buffered: true });
const sayOn = setInterval(sayFar, 250);
clearLoading = () => { clearInterval(sayOn); say.classList.remove("loading"); delete say.dataset.busy; say.style.removeProperty("--pct"); };
Object.assign(window, { __grove: report });

const boot = await initWebGpuRenderer(canvas, { antialias: false, onDeviceLost: (why) => { console.warn(why); lost = true; shut("lost"); } });
if (!boot) throw stop("gpu" in navigator ? "off" : "none", new Error("no WebGPU"));
const { renderer, device } = boot;
device.addEventListener("uncapturederror", (e) => { report.errors.push((e as GPUUncapturedErrorEvent).error.message); });
// (The plants' and rocks' draws start past the first of their list: without this feature a browser draws nothing for them, and says nothing.)
const lacks = document.querySelector<HTMLElement>("#lacks")!;
lacks.hidden = device.features.has("indirect-first-instance");
renderer.toneMapping = THREE.NoToneMapping;

const camera = new THREE.PerspectiveCamera(52, innerWidth / Math.max(1, innerHeight), 0.12, 1900);
const sky: PlaceSky = made
  ? (await import("./places/made/sky.ts")).createMadeSky(renderer, camera, DAY, place.wind, lightNow(), () => place.where)
  : createGroveSky(renderer, camera, DAY, place.wind, lightNow());
clouds = sky;
const grove = await place.make(renderer, sky, lightNow(), telling).catch((fault) => stop(didNotCome(fault) ? "fetch" : "broke", fault));
report.steps.made = Math.round(performance.now());
report.counts = grove.counts;
void grove.ready.then((all) => { report.pictures = all; report.steps.pictures = Math.round(performance.now()); });

const finish = createFinish(renderer, { scene: grove.scene, camera, shade: grove.shade, sun: grove.sun, noise: grove.noise, time: grove.time });

// ---- Walking ----
let yaw = 0, pitch = 0;
/** Frames are drawn for a picture or a change of the place (at the end) and not by the browser's clock; and the walker is held where they were put for it. */
let driven = 0, posed = false;
const at = new THREE.Vector2(), step = new THREE.Vector2();
const viewAsked = Number(query.get("view"));
/** Stands at one of the place's views, or at [x, z, towards x, towards z, degrees up]. `cut: false` is a step of a walk: the picture goes on from the last. */
const stand = (n: number | readonly number[], cut = true) => {
  const [x, z, tx, tz, up] = typeof n === "number" ? place.views[(n - 1 + place.views.length) % place.views.length] : n;
  at.set(x, z);
  yaw = Math.atan2(x - tx, z - tz);
  pitch = (up * Math.PI) / 180;
  if (cut) finish.jumped();
};
stand(viewAsked || 1);
Object.assign(report, { stand, at, turn: (by: number) => { yaw += by; } });
const off = new Set((query.get("off") ?? "").split(","));
Object.assign(report, { off, day: DAY, grove, renderer });

// ---- The day ----
/** Hours of the day that pass in a second, when it is let go by. */
const PACE = 0.32;
let passing = 0;
const showHour = () => {
  slider.value = String(DAY.clock);
  clock.value = clockFace(DAY.clock);
  slider.setAttribute("aria-valuetext", clock.value);
};
const letPass = (on: boolean) => { passing = on ? 1 : 0; play.setAttribute("aria-pressed", String(on)); play.setAttribute("aria-label", on ? "Stop the day" : "Let the day pass"); };
slider.min = String(FIRST);
slider.max = String(LAST);
slider.addEventListener("input", () => { letPass(false); DAY.clock = Number(slider.value); showHour(); });
// (`step="any"` would move it by a hundredth of its length: a quarter of an hour is kinder.)
slider.addEventListener("keydown", (e) => {
  const by = { ArrowLeft: -0.25, ArrowDown: -0.25, ArrowRight: 0.25, ArrowUp: 0.25, PageDown: -1, PageUp: 1 }[e.key];
  if (!by) return;
  e.preventDefault();
  letPass(false);
  DAY.clock = Math.min(LAST, Math.max(FIRST, DAY.clock + by));
  showHour();
});
const showDate = () => { year.value = String(DAY.date); dateSaid.value = dateFace(DAY.date); year.setAttribute("aria-valuetext", dateSaid.value); };
year.min = String(YEAR_FIRST);
year.max = String(YEAR_LAST);
year.hidden = dateSaid.hidden = !place.year;
year.addEventListener("input", () => { DAY.date = Number(year.value); showDate(); });
showDate();
play.addEventListener("click", () => letPass(!passing));
showHour();

const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // (The slider's own keys do not walk.)
  if (e.target instanceof Element && e.target.closest("#day, #take, #fine, #where") && /^Arrow|^Page|^Space|^Enter|^Home|^End|^Tab/.test(e.code)) return;
  keys.add(e.code);
  if (/^Digit[1-9]$/.test(e.code) && Number(e.code[5]) <= place.views.length) stand(Number(e.code[5]));
  if (e.code === "Escape") take?.show(null);
  if (/^Arrow|^Space/.test(e.code)) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
// (One finger or the mouse looks round, a second finger held down walks ahead.)
const held: number[] = [], pressed = { x: 0, y: 0, when: 0, alone: false };
const take = grove.wood ? createTake({ ...grove.wood, date: () => DAY.date, card: document.querySelector<HTMLElement>("#take")!, mark: document.querySelector<HTMLElement>("#mark")! }) : null;
Object.assign(report, { take, camera });
const letGo = (e: PointerEvent) => { const i = held.indexOf(e.pointerId); if (i >= 0) held.splice(i, 1); };
canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); held.push(e.pointerId); Object.assign(pressed, { x: e.clientX, y: e.clientY, when: e.timeStamp, alone: held.length === 1 }); if (!still) for (const said of [say.parentElement!, lacks]) said.classList.add("gone"); });
canvas.addEventListener("pointerup", (e) => {
  letGo(e);
  // (A short press that has not turned the head chooses a tree.)
  if (pressed.alone && e.timeStamp - pressed.when < 350 && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 6) take?.pick(camera, (e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
});
canvas.addEventListener("pointercancel", letGo);
canvas.addEventListener("pointermove", (e) => {
  if (held[0] !== e.pointerId || posed) return;
  yaw += e.movementX * 0.0026;
  pitch = Math.min(1.3, Math.max(-1.2, pitch + e.movementY * 0.0026));
});
const walk = (dt: number) => {
  const on = (...c: string[]) => (c.some((k) => keys.has(k)) ? 1 : 0);
  const ahead = Math.max(on("KeyW", "ArrowUp"), held.length > 1 ? 1 : 0) - on("KeyS", "ArrowDown"), side = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft");
  const pace = on("ShiftLeft", "ShiftRight") ? 6 : 2.4, n = Math.hypot(ahead, side) || 1;
  const want = new THREE.Vector2(-Math.sin(yaw) * ahead + Math.cos(yaw) * side, -Math.cos(yaw) * ahead - Math.sin(yaw) * side).multiplyScalar(pace / n);
  step.lerp(want, 1 - Math.exp(-9 * dt));
  const x = at.x + step.x * dt, z = at.y + step.y * dt, wasX = at.x, wasZ = at.y;
  // (Not into the pond, through a trunk or off the edge. Along the shore a step keeps the part that stays on land.)
  if (place.dry(x, z)) at.set(x, z); else if (place.dry(x, at.y)) at.x = x; else if (place.dry(at.x, z)) at.y = z;
  for (const t of grove.posts) {
    const d = Math.hypot(at.x - t.x, at.y - t.z);
    if (d < t.r && d > 1e-4) at.set(t.x + ((at.x - t.x) / d) * t.r, t.z + ((at.y - t.z) / d) * t.r);
  }
  // (Round a boulder, over what is no higher than a step.)
  if (grove.stones) at.fromArray(grove.stones.push(at.x, at.y, 0.3, place.heightAt(at.x, at.y), 0.35));
  // (A block at the water's edge may push a walker into the water, where no step would be allowed any more.)
  if (!place.dry(at.x, at.y) && place.dry(wasX, wasZ)) at.set(wasX, wasZ);
};

// ---- How finely it is drawn (grove/levels.ts), and how often (grove/pace.ts) ----
const choice = document.querySelector<HTMLSelectElement>("#quality")!, KEPT = "grove-quality";
const levelOf = (name: string | null | undefined) => LEVEL_NAMES.find((n) => n === name) ?? null;
const remembered = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
const chosen = levelOf(query.get("quality") ?? remembered());
let level: LevelName = chosen ?? "medium";
/** The drawn picture's size beside the finished one's, and how high the picture is that detail is chosen for (dots). */
let share = LEVELS[level].share[1], high = 1;
const resize = () => {
  if (!innerWidth || !innerHeight) return;
  const l = LEVELS[level], ratio = Number(query.get("sharp")) || Math.min(devicePixelRatio, l.sharp);
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight, false);
  high = Math.round(innerHeight * ratio * l.share[1]);
  clouds!.use(high * l.sky.size, l.sky.steps);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
const use = (name: LevelName) => {
  const l = LEVELS[level = name];
  share = Number(query.get("share")) || l.share[1];
  grove.use(l);
  finish.use(l.beams, l.corners);
  resize();
};
addEventListener("resize", resize);
use(level);
const showLevel = () => {
  choice.options[0].textContent = pace.chosen ? "Automatic" : `Automatic (${levelName(level)})`;
  choice.value = pace.chosen ?? "auto";
};
const pace = createPace({ use: (name) => { use(name); showLevel(); }, share: (to) => { share = Number(query.get("share")) || to; } }, chosen);
showLevel();
choice.addEventListener("change", () => {
  const name = levelOf(choice.value);
  try { if (name) localStorage.setItem(KEPT, name); else localStorage.removeItem(KEPT); } catch { /* (A page that may not remember asks again next time.) */ }
  pace.choose(name);
  showLevel();
});
Object.assign(report, { use, pace, levels: LEVELS, setShare: (to: number) => { share = to; } });

let maker: MakerHandle | null = null;
/** The picture that stands there while the place is made (grove.html), and how many frames have been whole since. */
let still = document.querySelector<HTMLElement>("#still"), whole = 0;
const uncover = () => {
  const gone = still!;
  still = null;
  // (It goes when the place is wholly there, not after so long: a slow machine takes its time, and would show neither.)
  if (document.documentElement.dataset.opens) canvas.addEventListener("transitionend", () => gone.remove(), { once: true });
  else gone.remove();
  canvas.classList.add("there");
  // (Only now does a drag turn anything that can be seen.)
  clearLoading();
  const touch = matchMedia("(pointer: coarse)").matches;
  say.textContent = `${touch ? "Drag to look, hold a second finger down to walk" : "Drag to look, W A S D to walk"}${take ? (touch ? ", tap a tree to take it home" : ", click a tree to take it home") : ""}`;
  for (const id of ["day", "fine", "where"]) document.getElementById(id)!.hidden = false;
  maker?.show();
};
// (Whatever may be missing: a place that draws is shown. A slow card's first visit takes its time over the programs, and shows holes before.)
setTimeout(() => { if (still) uncover(); }, 45000);
/** Something has been left out of the picture for want of its program: out of the shadows too. */
let late = false;

const begun = performance.now();
let last = begun, ground = place.heightAt(at.x, at.y);
const draw = (now: number) => {
  if (!innerWidth || !innerHeight) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)), seconds = (now - begun) / 1000;
  last = now;
  if (!posed) walk(dt);
  const y = place.heightAt(at.x, at.y);
  ground = Math.abs(y - ground) > 2 ? y : ground + (y - ground) * (1 - Math.exp(-12 * dt));
  camera.position.set(at.x, ground + EYE + report.rise, at.y);
  camera.rotation.set(pitch, yaw, 0, "YXZ");
  camera.updateMatrixWorld();
  take?.update(camera);
  if (passing) {
    // (Round again: a short night between the last light and the first.)
    DAY.clock += dt * PACE;
    if (DAY.clock > LAST) DAY.clock = FIRST;
    showHour();
  }
  const hour = lightNow(seconds), programs = pipelinesOf(renderer);
  const show = () => {
    if (!off.has("clouds")) clouds!.update(seconds, hour, finish.depth);
    finish.begin(share);
    grove.update(camera, seconds, off, hour, high);
    finish.render(hour, off);
  };
  // (What the graphics card has no program for yet is left out until it has: a first visit would stand still for a quarter of a minute.)
  if (programs) programs.async(show); else show();
  report.frames++;
  // (The far shadows are drawn only now and then: again, once everything is there.)
  if (programs?.pending()) late = true; else if (late && report.pictures) { late = false; grove.shade.again(); }
  whole = !report.pictures || programs?.pending() ? 0 : whole + 1;
  if (still && whole > 12) uncover();
  if (report.frames === 3) { report.ready = true; if (still) telling("Nearly there, the first visit takes longest"); }
};
/** When the graphics card was done with the last picture; and what the first ones took once bark and leaves had come, by which the page chooses its level. */
let free = 0, first: number[] | null = [];
const FIRST_PICTURES = 24;
const tick = (now: number) => {
  if (lost || driven || !innerWidth || !innerHeight || !pace.due(now)) return;
  draw(now);
  const from = performance.now();
  void device.queue.onSubmittedWorkDone().then(() => {
    const done = performance.now(), took = done - Math.max(from, free);
    free = done;
    if (!first) return pace.took(took);
    // (Only whole pictures tell how heavy the place is.)
    if (whole) first.push(took);
    if (first.length < FIRST_PICTURES) return;
    // (The first of them wait for the shaders and the pictures' way to the card.)
    pace.begin(first.slice(-15).sort((a, b) => a - b)[7]);
    first = null;
    showLevel();
  });
};
Object.assign(report, { draw, begun });
renderer.setAnimationLoop(tick);

// ---- A made place can be worked on by the visitor's own AI app (places/made/bench.ts, steer/) ----
if (opened.valley) {
  /** No longer than this for a picture (ms): a page just opened may still be waiting for its programs. */
  const PATIENCE = 30000;
  // (Between two of the browser's frames three.js would take several for one and the same, and leave out what it does once in each.)
  const { nodeFrame } = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes, frame = () => { nodeFrame.update(); draw(performance.now()); };
  const { bench, took, land } = opened.valley.bench({
    place: opened.valley.place, grove, canvas, day: DAY,
    where: () => ({ x: at.x, z: at.y, yaw, pitch }),
    put(to) { at.set(to.x, to.z); step.set(0, 0); ({ yaw, pitch } = to); ground = place.heightAt(at.x, at.y); finish.jumped(); },
    frame,
    async frames(many, held = false) {
      const from = performance.now(), was = posed;
      driven++;
      posed ||= held;
      try {
        for (let n = 0; n < many; n = whole ? n + 1 : 0) {
          if (lost || !innerWidth || !innerHeight || performance.now() - from > PATIENCE) return false;
          frame();
          await workDone(device);
        }
        return true;
      } finally { driven--; posed = was; }
    },
    changed() { showHour(); showDate(); report.counts = grove.counts; maker?.sync(); },
    onSkyChange(w, s, over) { clouds?.setWeather?.(w, over); clouds?.setShafts?.(s); },
    saying(what) { if (what) say.textContent = what; say.parentElement!.classList.toggle("gone", !what); },
  }), desk = createDesk(bench, () => sessionStorage);
  report.steps.laid = land.took;
  Object.assign(window, { __desk: desk });
  // (The hour and the day that the person moves are steps as well: an app does not go back past them, and they can be taken back.)
  let was: ReturnType<typeof bench.state> | null = null;
  const moving = () => { was ??= bench.state(); }, moved = (why: string) => { const before = was; was = null; const after = bench.state(); if (before && JSON.stringify(before.hand) !== JSON.stringify(after.hand)) desk.did(why, { ...after, hand: before.hand }); };
  for (const [input, why] of [[slider, "The hour"], [year, "The day of the year"]] as const) {
    for (const begin of ["input", "keydown"]) input.addEventListener(begin, moving, { capture: true });
    // (Its own keys move the hour's without a `change`.)
    for (const end of ["change", "keyup"]) input.addEventListener(end, () => moved(why));
  }
  play.addEventListener("click", moving, { capture: true });
  play.addEventListener("click", () => { if (!passing) moved("The day let pass"); });
  Object.assign(report, { took, land, garden: opened.valley.garden });
  const { mountMaker } = await import("./places/made/maker.ts");
  maker = mountMaker({
    bar: document.querySelector<HTMLElement>("#bar")!,
    place: opened.valley.place,
    bench,
    desk,
    day: DAY,
    onClock(nextClock, why) {
      letPass(false);
      const before = bench.state();
      DAY.clock = Math.min(LAST, Math.max(FIRST, nextClock));
      showHour();
      desk.did(why, before);
    },
  });
  if (!still) maker.show();
  mountCard(desk, { corner: "top right", away: [18, 74] });
}

addEventListener("pagehide", (e) => {
  if (e.persisted) return;
  renderer.setAnimationLoop(null);
  maker?.dispose(); take?.dispose(); finish.dispose(); grove.dispose(); clouds?.dispose(); boot.dispose();
});
