// The page behind cost.mjs, steps.mjs and share.mjs: copies of one stand of trees ("sets": with flowers, without,
// from another checkout), of which one is drawn at a time. Everything the scripts call is on `window.flowers`.

import * as THREE from "three/webgpu";
import { float, instanceIndex, uint, uniform, vec3 } from "three/tsl";
import * as here from "webgpu-trees";
import * as base from "base-trees";
import { SCAN_LOOKS as hereLooks } from "/packages/trees/src/scans.ts";
import { SCAN_LOOKS as baseLooks } from "base-scans";
import { floweringShoots } from "/packages/trees/src/flowers/shoots.ts";
import { makeGround, makeSky, tintsFor } from "/packages/trees/lab/stage.ts";

const NAME = "Southern magnolia";
const LIBS = { here: { lib: here, looks: hereLooks }, base: { lib: base, looks: baseLooks } };

// (`?flat`: for counting pixels, so no edge is a blend of two things.)
const renderer = new THREE.WebGPURenderer({ antialias: !location.search.includes("flat"), alpha: false, reversedDepthBuffer: true, trackTimestamp: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
await renderer.init();
const { width: W, height: H } = renderer.domElement;

const scene = new THREE.Scene();
scene.add(makeSky());
const ground = makeGround();
scene.add(ground.mesh);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 20000);
const sun = new THREE.Vector3(-0.55, 0.72, 0.5).normalize();
tintsFor(sun, ground.uSunTint.value, ground.uShadeTint.value);
ground.uSun.value.copy(sun);

let sets = [];
let time = 0;
const setOf = (name) => sets.find((s) => s.name === name);
const refresh = () => new Promise(requestAnimationFrame);

function look({ from, to, fov }) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(...from);
  camera.lookAt(...to);
  camera.updateMatrixWorld();
}

function only(set) {
  for (const s of sets) s.trees.object.visible = s === set;
}

/** variants: { name, lib: "here" | "base", flowers, day, before }. `before` is a day the set has been at first. */
async function build({ species, trees, shapes, foliage, variants, view }) {
  for (const s of sets) {
    scene.remove(s.trees.object);
    s.trees.dispose();
  }
  sets = [];
  for (const v of variants) {
    const { lib, looks } = LIBS[v.lib ?? "here"];
    const list = species.map((name) => {
      const found = lib.ALL_SPECIES.find((s) => s.name === name);
      if (!found) throw new Error(`no species ${name}`);
      return found;
    });
    const own = looks[NAME];
    const bare = v.flowers === false && own.shootFlowers ? { scans: { looks: { [NAME]: { ...own, shootFlowers: { ...own.shootFlowers, perM2: 0 } } } } } : {};
    const t = lib.createTrees({ species: list, trees, shapes, look: "real", growthModel: "cambium", foliage, ...bare });
    const e = t.environment;
    e.day = v.before ?? v.day;
    e.leafDay = null;
    e.sun.copy(sun);
    e.sunTint.copy(ground.uSunTint.value);
    e.shadeTint.copy(ground.uShadeTint.value);
    e.wind.set(1, 0, 0.5);
    scene.add(t.object);
    await t.ready;
    sets.push({ name: v.name, day: v.day, trees: t, detail: { ...t.detail } });
  }
  ground.mesh.material = ground.materialFor(sets[0].trees);
  look(view);
  for (let i = 0; i < 40; i++) for (const s of sets) await frame(s);
  for (const s of sets) s.trees.environment.day = s.day;
  for (let i = 0; i < 100; i++) for (const s of sets) await frame(s);
}

// ---- What a frame costs ----

async function stamps(kind) {
  const pool = () => renderer.backend.timestampQueryPool[kind];
  if (!pool()) return 0;
  await renderer.resolveTimestampsAsync(kind);
  let sum = 0;
  for (const v of pool().timestamps.values()) sum += v;
  return sum;
}

/** Draws one set. In ms: [main thread, render passes, compute passes, from handing over to the GPU being done]. */
async function frame(set, day) {
  only(set);
  const a = performance.now();
  if (day !== undefined) set.trees.environment.day = day;
  set.trees.update(renderer, camera, time);
  renderer.render(scene, camera);
  const b = performance.now();
  await renderer.backend.device.queue.onSubmittedWorkDone();
  const c = performance.now();
  return [b - a, await stamps("render"), await stamps("compute"), c - b];
}

/** `rounds` rounds, each drawing every set once in an order of its own; `paced`: one frame to a screen refresh. */
async function run(rounds, paced) {
  const out = Object.fromEntries(sets.map((s) => [s.name, []]));
  for (let k = 0; k < rounds; k++) {
    time += 1 / 60;
    const order = [...sets];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const s of order) {
      if (paced) await refresh();
      out[s.name].push((await frame(s)).map((x) => +x.toFixed(4)));
    }
  }
  return out;
}

/** Each frame's [main thread, till the GPU is done] as the day goes through `days`, `frames` frames to a day. */
async function steps(name, days, frames) {
  const out = [];
  for (const day of days) {
    const list = [];
    for (let i = 0; i < frames; i++) {
      await refresh();
      time += 1 / 60;
      const f = await frame(setOf(name), day);
      list.push([f[0], f[3]]);
    }
    out.push({ day, list });
  }
  return out;
}

/** How many of each kind of thing a set draws, by its mesh's name. */
async function counts(name) {
  const set = setOf(name);
  await frame(set);
  const read = new Map();
  const out = {};
  for (const m of set.trees.object.children) {
    const args = m.visible && m.geometry?.indirect;
    if (!args) continue;
    if (!read.has(args)) read.set(args, new Uint32Array(await renderer.getArrayBufferAsync(args)));
    for (const byte of [m.geometry.indirectOffset ?? 0].flat()) {
      const n = read.get(args)[byte / 4 + 1];
      if (n) out[m.name || "?"] = (out[m.name || "?"] ?? 0) + n;
    }
  }
  return out;
}

/** Puts the eye `off` m before the flower of the first tree that faces +z most, level with it. */
function face(name, off) {
  const t = setOf(name).trees;
  const twigs = t.grown[0].cambium.twigs;
  const at = floweringShoots(t.grown[0], twigs, t.plan.variants[0].seed, 0.3)
    .map(({ twig: i }) => {
      const reach = twigs.scale[i] * 1.29; // (where a flower's foot stands: src/flowers/pack.ts)
      return { z: twigs.dz[i], at: [twigs.x[i] + twigs.dx[i] * reach, twigs.y[i] + twigs.dy[i] * reach, twigs.z[i] + twigs.dz[i] * reach] };
    })
    .sort((a, b) => b.z - a.z)[0].at;
  look({ from: [at[0], at[1] + 0.1, at[2] + off], to: at, fov: camera.fov });
}

/** Leaves a set on the canvas, for a picture. */
async function draw(name) {
  for (let i = 0; i < 3; i++) {
    await frame(setOf(name));
    await refresh();
  }
  renderer.render(scene, camera);
}

// ---- How much of the crown is flower ----

const canvas = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
function pixels() {
  canvas.drawImage(renderer.domElement, 0, 0);
  return canvas.getImageData(0, 0, W, H).data;
}

/** Nothing but the trees, against black: whatever is drawn adds light. */
function dark(on) {
  for (const c of scene.children) if (!sets.some((s) => s.trees.object === c)) c.visible = !on;
  scene.background = on ? new THREE.Color(0, 0, 0) : null;
}

/**
 * The view, and the sizes on screen at which a tree changes form multiplied by `forms`, so that a tree framed to fill
 * the picture has the form it would have in another one. `flat`: the impostor whatever the size.
 */
async function settle(set, { view, forms, flat }) {
  look(view);
  for (const key of ["nearPx", "farPx", "impostorPx"]) set.trees.detail[key] = set.detail[key] * forms;
  if (flat) Object.assign(set.trees.detail, { nearPx: 2e5, farPx: 1e5, impostorPx: 5e4 });
  only(set);
  for (let i = 0; i < 8; i++) {
    set.trees.update(renderer, camera, time);
    renderer.render(scene, camera);
    await refresh();
  }
  set.trees.update(renderer, camera, time);
  renderer.render(scene, camera);
}

const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

/** The light that flowers add, and the crown's pixels without them: `on` against `off`, for what cannot be told apart by `ids`. */
async function light(at) {
  dark(true);
  await settle(setOf("off"), at);
  const off = pixels();
  await settle(setOf("on"), at);
  const on = pixels();
  dark(false);
  let added = 0;
  let crown = 0;
  for (let i = 0; i < off.length; i += 4) {
    if (off[i] + off[i + 1] + off[i + 2] > 3) crown++;
    added += linear[on[i + 1]] - linear[off[i + 1]];
  }
  return { added, crown };
}

/**
 * The pixels of the crown, of the flowers seen, and of the flowers were there no leaves or wood. Every flower gets a flat
 * colour of its own; leaves and wood keep their shaders, for their cut-outs. The set's flowers stay so: call `light` first.
 * `perM` (pixels to a metre) adds how far each flower stands from the nearest leaf or wood in the picture, in m.
 */
async function ids(at, perM) {
  const set = setOf("on");
  const meshes = [];
  set.trees.object.traverse((m) => {
    if (m.material) meshes.push({ m, kind: /flowers/.test(m.name) ? "flower" : /twig|dabs|foliage|strokes|sheet/.test(m.name) ? "leaf" : "wood" });
  });
  if (!set.flat) {
    // (Drawn once as they are first: the impostor and the shaders are made of the real colours.)
    await settle(set, at);
    set.flat = true;
    const first = uniform(0, "uint").onObjectUpdate(({ object }) => object?.userData.flowerBase ?? 0);
    const id = instanceIndex.add(first);
    for (const { m, kind } of meshes) {
      if (kind !== "flower") continue;
      m.material.colorNode = vec3(float(1), float(id.mod(uint(256))).div(255), float(id.div(uint(256))).div(255));
      m.material.fog = false;
      m.material.needsUpdate = true;
    }
  }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  dark(true);
  await settle(set, at);
  // (No `update` between these: the order of the flowers, and so their numbers, may change with each.)
  const without = (...kinds) => {
    const was = meshes.filter(({ kind }) => kinds.includes(kind)).map(({ m }) => [m, m.visible]);
    for (const [m] of was) m.visible = false;
    renderer.render(scene, camera);
    renderer.render(scene, camera);
    const px = pixels();
    for (const [m, v] of was) m.visible = v;
    return px;
  };
  const all = without();
  const free = without("leaf", "wood");
  const bare = without("flower");
  const wood = without("flower", "leaf");
  dark(false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const flowerAt = (d, i) => (d[i] > 250 && d[i + 2] < 60 ? d[i + 1] + 256 * d[i + 2] : -1);
  const solid = (d, i) => d[i] + d[i + 1] + d[i + 2] > 0;
  const same = (i) => bare[i] === wood[i] && bare[i + 1] === wood[i + 1] && bare[i + 2] === wood[i + 2];
  const out = { crown: 0, seen: 0, free: 0 };
  for (let i = 0; i < all.length; i += 4) {
    const f = flowerAt(free, i);
    if (f >= 0) out.free++;
    if (f >= 0 && flowerAt(all, i) === f) out.seen++;
    if (solid(bare, i) && !(solid(wood, i) && same(i))) out.crown++;
  }
  if (!perM) return out;

  const MOST = 60;
  const hit = (x, y) => x >= 0 && y >= 0 && x < W && y < H && solid(bare, (y * W + x) * 4);
  const gaps = new Map();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const f = flowerAt(free, (y * W + x) * 4);
      let gap = gaps.get(f) ?? MOST;
      if (f < 0 || gap === 0) continue;
      for (let q = 0; q < gap; q++) {
        let near = false;
        for (let k = -q; k <= q && !near; k++) near = hit(x + k, y - q) || hit(x + k, y + q) || hit(x - q, y + k) || hit(x + q, y + k);
        if (near) gap = q;
      }
      gaps.set(f, gap);
    }
  }
  return { ...out, gaps: [...gaps.values()].map((g) => g / perM) };
}

window.flowers = {
  build, run, steps, counts, face, draw, light, ids,
  info: () => ({ drawing: [W, H], ratio: devicePixelRatio, adapter: renderer.backend.device.adapterInfo?.description || renderer.backend.device.adapterInfo?.architecture }),
};
window.__ready = true;
