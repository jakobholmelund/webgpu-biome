// The ground pictures' bench (`bakeGround`): a grass of a course's many species, every species' picture made at
// once, as a host does on its first hole, timed from asking to the last picture, with the page's long tasks
// in that time; then again on a warm page. It keeps the pictures (`groundLayer`) for tools/grounds.mjs to save
// or compare byte for byte with another build's.
//
//   lab/grounds.html?rows=15&runs=3        (rows: how many species, from `GRASSES` in order; runs: warm runs)
//   &tweak=4                               (species 4's colour a shade off: a picture the comparison must catch)
//   &dispose=1                             (then the grass disposed: what it held on the card, counted before and after)
//   &lib=base                              (0.1.6's bake, from a copy of its sources, for the times and pictures before:
//                                           git archive <0.1.6 commit> src | tar -x -C lab/grounds/base-0.1.6)
//
// Run it with the page in view, or headless through tools/grounds.mjs: a hidden page draws a frame every second or two.

import * as THREE from "three/webgpu";
import type * as Lib from "../src/index";
import { makeHeights, makeMap } from "./world";

const query = new URLSearchParams(location.search);
const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const text = parts.map(String).join(" ");
  logEl.textContent += text + "\n";
  console.log(text);
};

/** Long tasks as they come, so a run can take the ones in its own time. */
const longTasks: { start: number; ms: number }[] = [];
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) longTasks.push({ start: e.startTime, ms: e.duration });
  }).observe({ type: "longtask", buffered: true });
} catch {
  log("(no long-task timing in this browser)");
}

async function start() {
  const libName = query.get("lib") ?? "new";
  const basePath = "./grounds/base-0.1.6/src/index.ts";
  const lib: typeof Lib = libName === "base" ? await import(/* @vite-ignore */ basePath) : await import("../src/index");
  const { GRASSES, GROUND_LAYER_SIZE, cloneSpecies, createGrass, heightGrid, speciesMap } = lib;
  type GrassName = Lib.GrassName;
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU here");
  renderer.setSize(960, 540, false);

  const rows = Math.max(1, Math.min(16, Number(query.get("rows") ?? 15)));
  const names = (Object.keys(GRASSES) as GrassName[]).slice(0, rows);
  const species = cloneSpecies(names.map((n) => GRASSES[n]));
  const tweak = query.get("tweak");
  if (tweak !== null && species[Number(tweak)]) {
    const s = species[Number(tweak)];
    s.color = "#" + new THREE.Color(s.color).offsetHSL(0, 0, 0.01).getHexString();
    log(`tweak: species ${tweak} (${names[Number(tweak)]}) colour ${s.color}`);
  }
  // (What the renderer holds before there is a grass, for `dispose=1`.)
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#c6d6e2");
  const camera = new THREE.PerspectiveCamera(50, 960 / 540, 0.02, 400);
  camera.position.set(0, 1.6, 6);
  camera.lookAt(0, 0, 0);
  const held = () => {
    const m = renderer.info.memory as unknown as Record<string, number>;
    return Object.fromEntries(Object.keys(m).filter((k) => !k.endsWith("Size") && k !== "total").map((k) => [k, m[k]]));
  };
  for (let i = 0; i < 3; i++) {
    renderer.render(scene, camera);
    await new Promise((r) => requestAnimationFrame(r));
  }
  const heldBefore = held();
  const heights = makeHeights();
  const grass = createGrass({ height: heightGrid(heights), map: speciesMap(makeMap(null, Math.min(rows, 6)), 16), species });
  scene.add(grass.object);

  // Frames all along, as a host draws while its pictures are made.
  let frames = 0;
  let live = true;
  const tick = (t: number) => {
    if (live) grass.update(renderer, camera, t / 1000);
    renderer.render(scene, camera);
    frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  for (let i = 0; i < 20; i++) await nextFrame();

  const plantsOf = names.map((n, i) => `${i}:${n}`).join(" ");
  log(`lib ${libName}; grass: ${rows} species (${plantsOf})`);

  const run = async (label: string) => {
    const t0 = performance.now();
    const f0 = frames;
    await Promise.all(names.map((_, row) => grass.bakeGround(renderer, row)));
    const t1 = performance.now();
    // (When every picture can be had from `groundLayer`.)
    let tRead = t1;
    while (names.some((_, row) => grass.groundLayer(row) === null)) {
      await nextFrame();
      tRead = performance.now();
      if (tRead - t1 > 20000) break;
    }
    await nextFrame();
    await nextFrame();
    const mine = longTasks.filter((l) => l.start >= t0 - 1 && l.start <= tRead + 1);
    const most = mine.reduce((m, l) => Math.max(m, l.ms), 0);
    log(
      `${label}: ${(t1 - t0).toFixed(0)} ms to all ${rows} pictures, ${(tRead - t0).toFixed(0)} ms to all read back;` +
        ` ${frames - f0} frames; long tasks ${mine.length} (longest ${most.toFixed(0)} ms, over 50 ms: ${mine.filter((l) => l.ms > 50).length}): ${mine.map((l) => l.ms.toFixed(0)).join(" ")}`,
    );
    return { ms: t1 - t0, read: tRead - t0, longest: most, long: mine.length };
  };

  const cold = await run("cold");
  const warm: { ms: number }[] = [];
  const runs = Math.max(0, Number(query.get("runs") ?? 3));
  for (let i = 0; i < runs; i++) {
    for (let k = 0; k < 10; k++) await nextFrame();
    warm.push(await run(`warm ${i + 1}`));
  }
  if (warm.length) log(`warm best ${Math.min(...warm.map((w) => w.ms)).toFixed(0)} ms, cold ${cold.ms.toFixed(0)} ms`);

  // The pictures, for the driver to save or compare.
  const layers = names.map((_, row) => grass.groundLayer(row));
  const hashes: string[] = [];
  for (const px of layers) {
    if (!px) {
      hashes.push("none");
      continue;
    }
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", px as Uint8Array<ArrayBuffer>));
    hashes.push(Array.from(d.slice(0, 6), (b) => b.toString(16).padStart(2, "0")).join(""));
  }
  log(`layers ${GROUND_LAYER_SIZE}²: ${hashes.map((h, i) => `${i}:${h}`).join(" ")}`);
  (window as unknown as Record<string, unknown>).__layer = (row: number) => {
    const px = layers[row];
    if (!px) return "";
    let s = "";
    for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode(...px.subarray(i, i + 0x8000));
    return btoa(s);
  };
  (window as unknown as Record<string, unknown>).__rows = rows;
  // (Dispose frees it all: a second grass made and dropped must leave nothing behind.)
  if (query.get("dispose") === "1") {
    log(`held with the grass: ${JSON.stringify(held())}`);
    live = false;
    scene.remove(grass.object);
    grass.dispose();
    for (let i = 0; i < 5; i++) await nextFrame();
    const after = held();
    const left = Object.keys(after).filter((k) => after[k] !== heldBefore[k]).map((k) => `${k} ${heldBefore[k]} -> ${after[k]}`);
    log(`disposed: ${left.length === 0 ? "the renderer holds what it held before the grass" : `left over: ${left.join(", ")}`}`);
  }
  log("done");
}

start().catch((err) => {
  log(`failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
});
