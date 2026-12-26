// The grove: a small wood round a pond, to walk in. Everything in it is the workspace's own (grove/scene.ts).
//   ?view=1..6 starts at a set place, ?time=5.5 at an hour of the day (5:30 in the morning), ?date=290 on a day of the year (17 October).
//   ?quality=low, medium, high or ultra keeps to that level, ?quality=auto has the page choose, as it does unasked (grove/pace.ts).

import * as THREE from "three/webgpu";
import { initWebGpuRenderer } from "webgpu-stage";
import { openCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { createFinish } from "./grove/finish.ts";
import { FIRST, LAST, OPENS, SUMMER, YEAR_FIRST, YEAR_LAST, clockFace, dateFace, lightAtHour } from "./grove/hours.ts";
import { SHAPES, SIDE, heightAt, shore } from "./grove/layout.ts";
import { LEVELS, LEVEL_NAMES, type LevelName } from "./grove/levels.ts";
import { createPace, levelName } from "./grove/pace.ts";
import { WIND, makeGrove } from "./grove/scene.ts";
import { type GroveDay, createGroveSky } from "./grove/sky.ts";
import { createTake } from "./grove/take.ts";

/** Places worth standing: from (x, z), toward (x, z), pitch (degrees). */
const VIEWS: readonly (readonly [number, number, number, number, number])[] = [
  [2, 42, -14, 28, -3], [36, 34, 24, 20, 3], [33, 90, 14, 50, 1], [-34, 27, -20, 0, 2], [50, -44, 20, -10, -6], [20, 30, 4, 8, 1],
];
const EYE = 1.68;
const query = new URLSearchParams(location.search);
const DAY: GroveDay = { cover: Number(query.get("cover") ?? 0.64), seed: Number(query.get("sky") ?? 83), clock: Math.min(LAST, Math.max(FIRST, Number(query.get("time") ?? OPENS))), date: Math.min(YEAR_LAST, Math.max(YEAR_FIRST, Number(query.get("date") ?? SUMMER))), later: 0 };

const canvas = document.querySelector<HTMLCanvasElement>("#view")!, say = document.querySelector<HTMLElement>("#say")!;
const slider = document.querySelector<HTMLInputElement>("#hour")!, clock = document.querySelector<HTMLOutputElement>("#clock")!, play = document.querySelector<HTMLButtonElement>("#play")!;
const year = document.querySelector<HTMLInputElement>("#year")!, dateSaid = document.querySelector<HTMLOutputElement>("#date")!;
const report = { ready: false, frames: 0, errors: [] as string[], counts: {} as Record<string, number>, pictures: false, steps: {} as Record<string, number>, /** Metres over a walker's eye, for a film. */ rise: 0 };
const telling = (what: string) => { say.textContent = what; report.steps[what] = Math.round(performance.now()); };
Object.assign(window, { __grove: report });

const boot = await initWebGpuRenderer(canvas, { antialias: false, onDeviceLost: (why) => { say.textContent = why; } });
if (!boot) {
  say.textContent = "This page needs WebGPU: a recent Chrome, Edge or Safari.";
  throw new Error("no WebGPU");
}
const { renderer, device } = boot;
device.addEventListener("uncapturederror", (e) => { report.errors.push((e as GPUUncapturedErrorEvent).error.message); });
renderer.toneMapping = THREE.NoToneMapping;

const camera = new THREE.PerspectiveCamera(52, innerWidth / Math.max(1, innerHeight), 0.12, 1900);
const clouds = createGroveSky(renderer, camera, DAY, WIND, lightAtHour(DAY.clock, DAY.date));

telling("Fetching the trees");
const pack = new URL("../grove/trees.ctrees", import.meta.env.DEV ? new URL("/grove/x", location.origin) : document.baseURI).href, file = await fetch(pack);
if (!file.ok) throw new Error("grove/trees.ctrees is missing: run node tools/cook-grove.mjs");
const grove = await makeGrove(renderer, clouds, unpackCookedTrees(await openCookedTrees(await file.arrayBuffer())), lightAtHour(DAY.clock, DAY.date), telling);
report.steps.made = Math.round(performance.now());
report.counts = grove.counts;
void grove.ready.then((all) => { report.pictures = all; report.steps.pictures = Math.round(performance.now()); });

const finish = createFinish(renderer, { scene: grove.scene, camera, shade: grove.shade, sun: grove.sun, noise: grove.noise, time: grove.time });

// ---- Walking ----
let yaw = 0, pitch = 0;
const at = new THREE.Vector2(), step = new THREE.Vector2();
const asked = Number(query.get("view"));
const stand = (n: number | readonly number[]) => {
  const [x, z, tx, tz, up] = typeof n === "number" ? VIEWS[(n - 1 + VIEWS.length) % VIEWS.length] : n;
  at.set(x, z);
  yaw = Math.atan2(x - tx, z - tz);
  pitch = (up * Math.PI) / 180;
  finish.jumped();
};
stand(asked || 1);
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
year.addEventListener("input", () => { DAY.date = Number(year.value); showDate(); });
showDate();
play.addEventListener("click", () => letPass(!passing));
showHour();

const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // (The slider's own keys do not walk.)
  if (e.target instanceof Element && e.target.closest("#day, #take, #fine") && /^Arrow|^Page|^Space|^Enter|^Home|^End|^Tab/.test(e.code)) return;
  keys.add(e.code);
  if (/^Digit[1-6]$/.test(e.code)) stand(Number(e.code[5]));
  if (e.code === "Escape") take.show(null);
  if (/^Arrow|^Space/.test(e.code)) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
// (One finger or the mouse looks round, a second finger held down walks ahead.)
const held: number[] = [], pressed = { x: 0, y: 0, when: 0, alone: false };
const take = createTake({ stand: grove.stand, pack, date: () => DAY.date, card: document.querySelector<HTMLElement>("#take")!, mark: document.querySelector<HTMLElement>("#mark")! });
Object.assign(report, { take, camera });
const letGo = (e: PointerEvent) => { const i = held.indexOf(e.pointerId); if (i >= 0) held.splice(i, 1); };
canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); held.push(e.pointerId); Object.assign(pressed, { x: e.clientX, y: e.clientY, when: e.timeStamp, alone: held.length === 1 }); say.parentElement!.classList.add("gone"); });
canvas.addEventListener("pointerup", (e) => {
  letGo(e);
  // (A short press that has not turned the head chooses a tree.)
  if (pressed.alone && e.timeStamp - pressed.when < 350 && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 6) take.pick(camera, (e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
});
canvas.addEventListener("pointercancel", letGo);
canvas.addEventListener("pointermove", (e) => {
  if (held[0] !== e.pointerId) return;
  yaw += e.movementX * 0.0026;
  pitch = Math.min(1.3, Math.max(-1.2, pitch + e.movementY * 0.0026));
});
const stones = grove.stones.collider;
const trunks = grove.stand.map((t) => ({ x: t.x, z: t.z, r: SHAPES[t.shape].trunkRadius * t.scale + 0.35 }));
const walk = (dt: number) => {
  const on = (...c: string[]) => (c.some((k) => keys.has(k)) ? 1 : 0);
  const ahead = Math.max(on("KeyW", "ArrowUp"), held.length > 1 ? 1 : 0) - on("KeyS", "ArrowDown"), side = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft");
  const pace = on("ShiftLeft", "ShiftRight") ? 6 : 2.4, n = Math.hypot(ahead, side) || 1;
  const want = new THREE.Vector2(-Math.sin(yaw) * ahead + Math.cos(yaw) * side, -Math.cos(yaw) * ahead - Math.sin(yaw) * side).multiplyScalar(pace / n);
  step.lerp(want, 1 - Math.exp(-9 * dt));
  const x = at.x + step.x * dt, z = at.y + step.y * dt;
  // (Not into the pond, through a trunk or off the edge. Along the shore a step keeps the part that stays on land.)
  const dry = (px: number, pz: number) => shore(px, pz) > 1.03 && Math.max(Math.abs(px), Math.abs(pz)) < SIDE / 2 - 40;
  if (dry(x, z)) at.set(x, z); else if (dry(x, at.y)) at.x = x; else if (dry(at.x, z)) at.y = z;
  for (const t of trunks) {
    const d = Math.hypot(at.x - t.x, at.y - t.z);
    if (d < t.r && d > 1e-4) at.set(t.x + ((at.x - t.x) / d) * t.r, t.z + ((at.y - t.z) / d) * t.r);
  }
  // (Round a boulder, over what is no higher than a step.)
  at.fromArray(stones.push(at.x, at.y, 0.3, heightAt(at.x, at.y), 0.35));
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
  clouds.use(high * l.sky.size, l.sky.steps);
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

const begun = performance.now();
let last = begun, ground = heightAt(at.x, at.y);
const draw = (now: number) => {
  if (!innerWidth || !innerHeight) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)), seconds = (now - begun) / 1000;
  last = now;
  walk(dt);
  const y = heightAt(at.x, at.y);
  ground = Math.abs(y - ground) > 2 ? y : ground + (y - ground) * (1 - Math.exp(-12 * dt));
  camera.position.set(at.x, ground + EYE + report.rise, at.y);
  camera.rotation.set(pitch, yaw, 0, "YXZ");
  camera.updateMatrixWorld();
  take.update(camera);
  if (passing) {
    // (Round again: a short night between the last light and the first.)
    DAY.clock += dt * PACE;
    if (DAY.clock > LAST) DAY.clock = FIRST;
    showHour();
  }
  const hour = lightAtHour(DAY.clock, DAY.date);
  if (!off.has("clouds")) clouds.update(seconds, hour);
  finish.begin(share);
  grove.update(camera, seconds, off, hour, high);
  finish.render(hour, off);
  report.frames++;
  if (report.frames === 3) { report.ready = true; document.querySelector<HTMLElement>("#day")!.hidden = false; document.querySelector<HTMLElement>("#fine")!.hidden = false; say.textContent = matchMedia("(pointer: coarse)").matches ? "Drag to look, hold a second finger down to walk, tap a tree to take it home" : "Drag to look, W A S D to walk, click a tree to take it home"; }
};
/** When the graphics card was done with the last picture; and what the first ones took once bark and leaves had come, by which the page chooses its level. */
let free = 0, first: number[] | null = [];
const FIRST_PICTURES = 24;
const tick = (now: number) => {
  if (!innerWidth || !innerHeight || !pace.due(now)) return;
  draw(now);
  const from = performance.now();
  void device.queue.onSubmittedWorkDone().then(() => {
    const done = performance.now(), took = done - Math.max(from, free);
    free = done;
    if (!first) return pace.took(took);
    if (report.pictures) first.push(took);
    if (first.length < FIRST_PICTURES) return;
    // (The first of them wait for the shaders and the pictures' way to the card.)
    pace.begin(first.slice(-15).sort((a, b) => a - b)[7]);
    first = null;
    showLevel();
  });
};
Object.assign(report, { draw, begun });
renderer.setAnimationLoop(tick);

addEventListener("pagehide", (e) => {
  if (e.persisted) return;
  renderer.setAnimationLoop(null);
  take.dispose(); finish.dispose(); grove.dispose(); clouds.dispose(); boot.dispose();
});
