// The page behind shots.mjs: one tree of one species on plain ground under a plain sky, seen level from a few metres
// off. Everything the script calls is on `window.needles`.

import * as THREE from "three/webgpu";
import { makeGround, makeSky, tintsFor } from "/packages/trees/lab/stage.ts";

// (The library's copy that shots.mjs names, or `?from=`, the folder of another.)
const other = new URLSearchParams(location.search).get("from");
const trees = await (other ? import(/* @vite-ignore */ `/@fs${other}/src/index.ts`) : import("shot-trees"));

const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true, trackTimestamp: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();
const { width: W, height: H } = renderer.domElement;

const scene = new THREE.Scene();
const sky = makeSky();
const ground = makeGround();
scene.add(sky, ground.mesh);
const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.05, 20000);
const sun = new THREE.Vector3(-0.55, 0.72, 0.5).normalize();
tintsFor(sun, ground.uSunTint.value, ground.uShadeTint.value);
ground.uSun.value.copy(sun);

let set = null;
let time = 0;
let edge = { eye: 1.7, z: 0, x: 0 };
const refresh = () => new Promise(requestAnimationFrame);

async function build({ species, seed, height, ideal, look = "real", growthModel = "cambium", foliage, day = null, ...more }) {
  if (set) {
    scene.remove(set.object);
    set.dispose();
  }
  const found = trees.ALL_SPECIES.find((s) => s.name === species);
  if (!found) throw new Error(`no species ${species}`);
  const from = performance.now();
  // (A crown grown in the open, down to near the ground.)
  const tree = { species: 0, seed, height, crownBase: 0.07 * height };
  set = trees.createTrees({
    species: [found], trees: [{ ...tree, x: 0, y: 0, z: 0, yaw: 0 }], shapes: [tree], look, growthModel, foliage,
    ...(growthModel === "cambium" ? { cambium: { ideal } } : {}), ...more,
  });
  const e = set.environment;
  e.day = day;
  e.sun.copy(sun);
  e.sunTint.copy(ground.uSunTint.value);
  e.shadeTint.copy(ground.uShadeTint.value);
  e.wind.set(0, 0, 0);
  scene.add(set.object);
  const grown = performance.now();
  await set.ready;
  const ready = performance.now();
  ground.mesh.material = ground.materialFor(set);

  // Level with the lower crown, or a man's eye where the crown comes down to it, and where its outermost shoots are there.
  const tw = set.grown[0].cambium?.twigs;
  if (tw) {
    const low = [...tw.y].sort((a, b) => a - b)[Math.floor(tw.count * 0.03)];
    const eye = Math.max(1.7, low + 0.9);
    let z = 0;
    let x = 0;
    for (let i = 0; i < tw.count; i++) {
      const tip = tw.z[i] + 0.6 * tw.scale[i] * tw.dz[i];
      if (Math.abs(tw.y[i] - eye) < 1 && Math.abs(tw.x[i]) < 1.5 && tip > z) [z, x] = [tip, tw.x[i]];
    }
    edge = { eye, z, x };
  } else edge = { eye: Math.max(1.7, 0.07 * height + 0.9), z: set.grown[0].size.crownRadius, x: 0 };
  return { grow: grown - from, pictures: ready - grown, twigs: tw?.count, scale: tw ? [...tw.scale].reduce((a, b) => a + b, 0) / tw.count : 0, edge };
}

function draw() {
  time += 1 / 30;
  set.update(renderer, camera, time);
  renderer.render(scene, camera);
}

/** Level, `distance` m before the outermost shoots, `side` m to the right. */
async function stand({ distance, side = 0, up = 0, fov = 48, frames = 40 }) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(side, edge.eye + up, edge.z + distance);
  camera.rotation.set(0, 0, 0);
  camera.updateMatrixWorld();
  for (let i = 0; i < frames; i++) {
    draw();
    await refresh();
  }
  draw();
}

const canvas = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
function pixels() {
  canvas.drawImage(renderer.domElement, 0, 0);
  return canvas.getImageData(0, 0, W, H).data;
}

/** How much of each dot is sky, and how light the tree is there: the tree alone, on white and on black. */
async function cover(view) {
  await stand(view);
  sky.visible = ground.mesh.visible = false;
  const on = (c) => {
    scene.background = new THREE.Color(c, c, c);
    for (let i = 0; i < 2; i++) renderer.render(scene, camera);
    return pixels();
  };
  const black = on(0);
  const white = on(1);
  sky.visible = ground.mesh.visible = true;
  scene.background = null;
  const open = new Array(W * H);
  let light = 0;
  let shut = 0;
  for (let i = 0; i < W * H; i++) {
    open[i] = Math.min(1, Math.max(0, linear[white[i * 4 + 1]] - linear[black[i * 4 + 1]]));
    light += linear[black[i * 4 + 1]];
    shut += 1 - open[i];
  }
  return { W, H, open: open.map((o) => Math.round(o * 255)), light: light / shut };
}

/** A frame's time on the graphics card (ms): the median of `rounds`. */
async function cost(view, rounds = 60) {
  await stand(view);
  const out = [];
  for (let i = 0; i < rounds; i++) {
    draw();
    await renderer.backend.device.queue.onSubmittedWorkDone();
    const pool = () => renderer.backend.timestampQueryPool.render;
    await renderer.resolveTimestampsAsync("render");
    let sum = 0;
    for (const v of pool().timestamps.values()) sum += v;
    out.push(sum);
  }
  out.sort((a, b) => a - b);
  return out[rounds >> 1];
}

window.needles = { species: trees.ALL_SPECIES.map((s) => s.name), build, stand, cover, cost, renderer, get set() { return set; }, info: () => ({ drawing: [W, H], memory: renderer.info.memory }) };
window.__ready = true;
