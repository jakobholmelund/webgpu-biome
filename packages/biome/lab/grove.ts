// The grove: a small wood round a pond, to walk in. Everything in it is the workspace's own (grove/scene.ts).
//   ?view=1..6 starts at a set place and stands still there.

import * as THREE from "three/webgpu";
import { Fn, pass, vec4 } from "three/tsl";
import { type LookGrade, createCloudLayer, finishTsl, initWebGpuRenderer } from "webgpu-stage";
import { openCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { SHAPES, SIDE, SUN, heightAt, shore } from "./grove/layout.ts";
import { WIND, makeGrove } from "./grove/scene.ts";

/** Places worth standing: from (x, z), toward (x, z), pitch (degrees). */
const VIEWS: readonly (readonly [number, number, number, number, number])[] = [
  [13, 41, 17, -20, 5], [35, 33, 24, 18, 7], [-27, 27, -42, -8, 6], [18, -38, 48, -60, 8], [24, -19, -30, 8, 0], [-49, -6, 20, 6, 1],
];
const EYE = 1.68;
/** A light hand: a little more depth in the shade and warmth in the sun. */
const GRADE: LookGrade = { shadow: [-0.008, -0.004, 0.008], light: [0.014, 0.006, -0.012], contrast: 0.14, saturation: 1.05 };
/** How much of the sky the clouds take, 0..1. */
const COVER = Number(new URLSearchParams(location.search).get("cover") ?? 0.12);

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const say = document.querySelector<HTMLElement>("#say")!;
const report = { ready: false, frames: 0, errors: [] as string[], counts: {} as Record<string, number>, pictures: false, steps: {} as Record<string, number> };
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

const sun = new THREE.Vector3(...SUN);
const clouds = createCloudLayer({ device, origin: [0, 2, 0], extent: 768, offset: [2600, 900] });
clouds.setTerrain(heightAt);
clouds.update(0, sun, WIND, COVER);

telling("Fetching the trees");
const file = await fetch(new URL("../grove/trees.ctrees", import.meta.env.DEV ? new URL("/grove/x", location.origin) : document.baseURI));
if (!file.ok) throw new Error("grove/trees.ctrees is missing: run node tools/cook-grove.mjs");
const grove = await makeGrove(renderer, clouds, unpackCookedTrees(await openCookedTrees(await file.arrayBuffer())), telling);
report.steps.made = Math.round(performance.now());
report.counts = grove.counts;
void grove.ready.then((all) => { report.pictures = all; report.steps.pictures = Math.round(performance.now()); });

const camera = new THREE.PerspectiveCamera(52, 1, 0.12, 1900);
const seen = pass(grove.scene, camera, { samples: 4 });
const finish = new THREE.RenderPipeline(renderer, Fn(() => vec4(finishTsl(seen.rgb.mul(1.16), GRADE), 1))());
finish.outputColorTransform = false;

// ---- Walking ----
let yaw = 0, pitch = 0;
const at = new THREE.Vector2(), step = new THREE.Vector2();
const asked = Number(new URLSearchParams(location.search).get("view"));
const stand = (n: number | readonly number[]) => {
  const [x, z, tx, tz, up] = typeof n === "number" ? VIEWS[(n - 1 + VIEWS.length) % VIEWS.length] : n;
  at.set(x, z);
  yaw = Math.atan2(x - tx, z - tz);
  pitch = (up * Math.PI) / 180;
};
stand(asked || 1);
Object.assign(report, { stand, at });
const off = new Set((new URLSearchParams(location.search).get("off") ?? "").split(","));
Object.assign(report, { off });
const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  keys.add(e.code);
  if (/^Digit[1-6]$/.test(e.code)) stand(Number(e.code[5]));
  if (/^Arrow|^Space/.test(e.code)) e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); say.parentElement!.classList.add("gone"); });
canvas.addEventListener("pointermove", (e) => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  yaw += e.movementX * 0.0026;
  pitch = Math.min(1.3, Math.max(-1.2, pitch + e.movementY * 0.0026));
});
const trunks = grove.stand.map((t) => ({ x: t.x, z: t.z, r: SHAPES[t.shape].trunkRadius * t.scale + 0.35 }));
const walk = (dt: number) => {
  const on = (...c: string[]) => (c.some((k) => keys.has(k)) ? 1 : 0);
  const ahead = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown"), side = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft");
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
};

const resize = () => {
  if (!innerWidth || !innerHeight) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener("resize", resize);
resize();

const begun = performance.now();
let last = begun, ground = heightAt(at.x, at.y);
renderer.setAnimationLoop((now: number) => {
  if (!innerWidth || !innerHeight) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)), seconds = (now - begun) / 1000;
  last = now;
  walk(dt);
  const y = heightAt(at.x, at.y);
  ground = Math.abs(y - ground) > 2 ? y : ground + (y - ground) * (1 - Math.exp(-12 * dt));
  camera.position.set(at.x, ground + EYE, at.y);
  camera.rotation.set(pitch, yaw, 0, "YXZ");
  camera.updateMatrixWorld();
  clouds.update(seconds, sun, WIND, COVER);
  grove.update(camera, seconds, off);
  finish.render();
  report.frames++;
  if (report.frames === 3) { report.ready = true; say.textContent = "Drag to look, W A S D to walk, 1 to 6 for places to stand"; }
});

addEventListener("pagehide", (e) => {
  if (e.persisted) return;
  renderer.setAnimationLoop(null);
  finish.dispose(); grove.dispose(); clouds.dispose(); boot.dispose();
});
