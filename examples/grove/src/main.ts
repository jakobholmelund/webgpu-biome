// The page: it starts WebGPU, has the grove made (src/grove), puts your own things in it (src/yours.ts), and draws.
// `?time=6.5&date=280&view=3&quality=high` in the address opens it at another hour, day, spot and level of detail.

import * as THREE from "three/webgpu";
import { initWebGpuRenderer, pipelinesOf } from "webgpu-stage";
import { openCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { createFinish } from "./grove/finish.ts";
import { FIRST, LAST, OPENS, SUMMER, YEAR_FIRST, YEAR_LAST, clockFace, dateFace, lightAtHour } from "./grove/hours.ts";
import { LEVELS, LEVEL_NAMES, type LevelName } from "./grove/levels.ts";
import { createPace } from "./grove/pace.ts";
import { WIND, makeGrove } from "./grove/scene.ts";
import { GREEN_LAND, type GroveDay, createGroveSky } from "./grove/sky.ts";
import TREES from "./grove/trees.ctrees?url";
import { addYours } from "./yours.ts";
import { createWalk } from "./walk.ts";

/** Places worth standing, by the number keys: from (x, z), toward (x, z), degrees up. */
const VIEWS = [[2, 42, -14, 28, -3], [36, 34, 24, 20, 3], [33, 90, 14, 50, 1], [-34, 27, -20, 0, 2], [50, -44, 20, -10, -6], [20, 30, 4, 8, 1]] as const;

/** The page shows the grove after so many whole frames. */
const OPEN = 12;

const canvas = document.querySelector("canvas")!, say = document.querySelector<HTMLElement>("#say")!;
const query = new URLSearchParams(location.search);
const asked = (name: string, otherwise: number, least: number, most: number) => (query.has(name) && Number.isFinite(Number(query.get(name))) ? Math.min(most, Math.max(least, Number(query.get(name)))) : otherwise);

let lost = false;
/** Tell the reader something. (Once the graphics card is gone, only that.) */
const tell = (words: string) => { if (!lost) say.textContent = words; };

async function main() {
  const boot = await initWebGpuRenderer(canvas, { antialias: false, onDeviceLost: () => { say.hidden = false; tell("The browser lost its graphics card. Load the page again."); lost = true; } });
  if (!boot) throw new Error("This page needs WebGPU: a current Chrome on a computer has it.");
  const { renderer, device } = boot;
  // (The finish has a film curve of its own.)
  renderer.toneMapping = THREE.NoToneMapping;
  const camera = new THREE.PerspectiveCamera(52, 1, 0.12, 1900);

  // ---- The day: change `clock` and `date` whenever you like, and the light, the leaves and the flowers follow ----
  const day: GroveDay = { clock: asked("time", OPENS, FIRST, LAST), date: asked("date", SUMMER, YEAR_FIRST, YEAR_LAST), cover: 0.64, seed: 83, land: GREEN_LAND, later: 0 };
  const light = () => lightAtHour(day.clock, day.date);

  // ---- The grove ----
  // (They come while the ground is laid out.)
  const trees = fetch(TREES).then(async (file) => {
    if (!file.ok) throw new Error(`The trees did not come: ${file.status}`);
    return unpackCookedTrees(await openCookedTrees(new Uint8Array(await file.arrayBuffer())));
  });
  const sky = createGroveSky(renderer, camera, day, WIND, light());
  const grove = await makeGrove(renderer, sky, trees, light(), tell);
  const finish = createFinish(renderer, { scene: grove.scene, camera, shade: grove.shade, sun: grove.sun, noise: grove.noise, time: grove.time });
  const yours = await addYours(grove);
  const walk = createWalk(canvas, camera, { trees: grove.stand, stones: grove.stones.collider, posts: yours.posts, views: VIEWS, jumped: finish.jumped });
  walk.stand(VIEWS[asked("view", 1, 1, VIEWS.length) - 1]);

  // ---- How finely it is drawn: a level of grove/levels.ts, chosen by how fast this computer draws, or by you ----
  const chosen = LEVEL_NAMES.find((n) => n === query.get("quality")) ?? null;
  let level: LevelName = chosen ?? "medium", share = LEVELS[level].share[1], high = 1;
  const fit = () => {
    if (!innerWidth || !innerHeight) return;
    const l = LEVELS[level], ratio = Math.min(devicePixelRatio, l.sharp);
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    high = Math.round(innerHeight * ratio * l.share[1]);
    sky.use(high * l.sky.size, l.sky.steps);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  const use = (name: LevelName) => {
    level = name;
    share = LEVELS[name].share[1];
    grove.use(LEVELS[name]);
    finish.use(LEVELS[name].beams, LEVELS[name].corners);
    fit();
  };
  use(level);
  addEventListener("resize", fit);
  const pace = createPace({ use, share: (to) => { share = to; } }, chosen);

  // ---- Each frame ----
  const nothing: ReadonlySet<string> = new Set(), begun = performance.now();
  let last = begun, free = 0;
  /** What the first pictures took once bark and leaves were in, by which the level is chosen. */
  let first: number[] | null = [], pictures = false;
  /** Frames drawn with everything there. The first visit has to wait for the graphics card's programs: the browser keeps them for the next. */
  let whole = 0, late = false;
  const programs = pipelinesOf(renderer);
  void grove.ready.then(() => { pictures = true; });
  renderer.setAnimationLoop((now: number) => {
    if (lost || !innerWidth || !innerHeight || !pace.due(now)) return;
    const seconds = (now - begun) / 1000, dt = Math.min(0.1, Math.max(0, (now - last) / 1000)), hour = light();
    last = now;
    walk.update(dt);
    yours.update(dt, seconds);
    const draw = () => {
      sky.update(seconds, hour);
      finish.begin(share);
      grove.update(camera, seconds, nothing, hour, high);
      finish.render(hour, nothing);
    };
    // (What has no program yet is left out until it has, and the page goes on meanwhile.)
    if (programs) programs.async(draw); else draw();
    if (whole <= OPEN) {
      if (!pictures || programs?.pending()) { whole = 0; return; }
      // (The shadows drawn so far lack what was not there yet.)
      if (++whole === 1) grove.shade.again();
      if (whole > OPEN) open();
      return;
    }
    // (Something new has its programs now: into the shadows with it.)
    if (programs?.pending()) late = true; else if (late) { late = false; grove.shade.again(); }
    // (How long the graphics card took, for the pace.)
    const from = performance.now();
    void device.queue.onSubmittedWorkDone().then(() => {
      const done = performance.now(), took = done - Math.max(from, free);
      free = done;
      if (!first) return pace.took(took);
      first.push(took);
      if (first.length < 24) return;
      pace.begin(first.slice(-15).sort((a, b) => a - b)[7]);
      first = null;
    });
  });

  // ---- The two sliders ----
  const slider = (id: "hour" | "date", key: "clock" | "date", [least, most]: readonly [number, number], face: (v: number) => string) => {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!, out = document.querySelector<HTMLOutputElement>(`output[for=${id}]`)!;
    const show = () => { out.value = face(day[key]); input.setAttribute("aria-valuetext", out.value); };
    input.min = String(least); input.max = String(most); input.value = String(day[key]);
    input.addEventListener("input", () => { day[key] = Number(input.value); show(); });
    show();
  };
  slider("hour", "clock", [FIRST, LAST], clockFace);
  slider("date", "date", [YEAR_FIRST, YEAR_LAST], dateFace);
  tell("Getting the graphics card ready (the first visit takes longest)");
  function open() {
    canvas.classList.add("there");
    document.querySelector<HTMLElement>("#day")!.hidden = false;
    tell("Drag to look, W A S D to walk, 1 to 6 for other spots");
    canvas.addEventListener("pointerdown", () => { say.hidden = !lost; });
  }

  // (To look at from the browser's console, and for checks.)
  Object.assign(globalThis, { app: { THREE, renderer, camera, day, grove, walk, pace, yours } });
}

main().catch((fault: unknown) => {
  say.hidden = false;
  tell(fault instanceof Error ? fault.message : String(fault));
  throw fault;
});
