// Both kinds of clouds over the same plain with a lake in it. (To fly among them and over them: flight.html.)
// Everything on the panel is in the address too:
// ?mode=sky|anywhere|layer &form=domes|towers &cover=0..1 &sun=degrees &side=degrees &yaw= &pitch= &time=seconds &still (one picture, no panel).
// ?cycle=N makes every kind N times and throws it away, and counts what is left on the graphics card (`pnpm smoke:clouds`).
// ?bench times a frame of each kind.

import * as THREE from "three/webgpu";
import { cameraPosition, float, mix, normalize, normalWorld, pass, positionWorld, reflect, smoothstep, uniform, vec3, vec4 } from "three/tsl";
import { CLEAR_DAY, type CloudBillow, type CloudLayer, type VolumetricSky, createCloudLayer, createVolumetricSky } from "../src/index.ts";

const asked = new URLSearchParams(location.search), still = asked.has("still");
const day = {
  mode: asked.get("mode") ?? "sky", form: (asked.get("form") ?? "domes") as "domes" | "towers",
  cover: Number(asked.get("cover") ?? 0.4), sun: Number(asked.get("sun") ?? 38), side: Number(asked.get("side") ?? 60), speed: Number(asked.get("speed") ?? 1),
};
const eye = { yaw: Number(asked.get("yaw") ?? 0), pitch: Number(asked.get("pitch") ?? 12) };
let time = Number(asked.get("time") ?? 60);

const canvas = document.querySelector("canvas")!, renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
document.body.classList.toggle("still", still);
try {
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU");
} catch {
  document.body.insertAdjacentHTML("beforeend", "<p>This page needs a browser with WebGPU.</p>");
  throw new Error("This page needs a browser with WebGPU.");
}
renderer.toneMapping = THREE.AgXToneMapping;
const device = (renderer.backend as unknown as { device: GPUDevice }).device;
const gpuErrors: string[] = [], alive = { textures: 0, buffers: 0 };
device.addEventListener("uncapturederror", (e) => gpuErrors.push((e as GPUUncapturedErrorEvent).error.message));
const counted = <T extends { destroy(): void }>(thing: T, of: keyof typeof alive): T => {
  let there = true;
  alive[of]++;
  const destroy = thing.destroy.bind(thing);
  thing.destroy = () => { if (there) alive[of]--; there = false; destroy(); };
  return thing;
};
if (asked.has("cycle")) {
  const { createTexture, createBuffer } = GPUDevice.prototype;
  device.createTexture = (d) => counted(createTexture.call(device, d), "textures");
  device.createBuffer = (d) => counted(createBuffer.call(device, d), "buffers");
}
Object.assign(globalThis, { __demo: { gpuErrors } });
const camera = new THREE.PerspectiveCamera(58, 1, 0.5, 40000);
camera.position.set(0, 14, 0);

const sun = new THREE.Vector3(), uSun = uniform(sun), warm = uniform(new THREE.Color());
/** The light mode has no colours of its own: these are the page's. */
const own = {
  air: (d: THREE.Node<"vec3">) => mix(vec3(0.5, 0.63, 0.76), vec3(0.075, 0.19, 0.46), smoothstep(0, 0.7, d.y)),
  /** Over the air, as much cloud as there is: lit where the sun gets in, the air's grey where it does not. */
  color(layer: CloudLayer, d: THREE.Node<"vec3">) {
    const c = layer.sample(d), lit = mix(vec3(0.3, 0.37, 0.48), vec3(2.6, 2.5, 2.35).mul(warm), c.g.pow(1.4)), far = smoothstep(0, 0.16, d.y);
    return mix(own.air(d), mix(own.air(d), lit, far.mul(0.75).add(0.25)), c.r.mul(smoothstep(0, 0.03, d.y)));
  },
};
/** Heaps set up by hand in the light mode (`?banks`), as a game does for a view it wants. */
const heaps: CloudBillow[] = [];
if (asked.has("banks")) for (const [x, z, s] of [[-3500, -9000, 1], [2600, -11500, 1.3], [7800, -9500, 0.8]]) for (const [dx, up, dz, r, h] of [[0, 700, 0, 1300, 900], [-1100, 420, 200, 900, 600], [1200, 480, -100, 1000, 700], [250, 1500, 0, 800, 800], [-300, 1150, 300, 850, 700]]) heaps.push([x + dx * s, 1800 + up * s, z + dz * s, r * s, h * s]);

let scene = new THREE.Scene(), sky: VolumetricSky | null = null, layer: CloudLayer | null = null;
/** Of the sky for an eye anywhere: it is put over the finished scene. */
let whole: { pipeline: THREE.RenderPipeline; first: THREE.PassNode } | null = null;
function clear() {
  sky?.dispose(); layer?.dispose();
  whole?.first.dispose(); whole?.pipeline.dispose(); whole = null;
  scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  scene = new THREE.Scene(); sky = layer = null;
}
function build() {
  clear();
  let color: (d: THREE.Node<"vec3">) => THREE.Node<"vec3">, lit: THREE.Node<"float">;
  if (day.mode !== "layer") {
    const anywhere = day.mode === "anywhere", s = (sky = createVolumetricSky({ form: anywhere ? "domes" : day.form, steps: 96, anywhere }));
    scene.add(s.mesh);
    color = (d) => s.color(d);
    lit = s.transmission(positionWorld);
  } else {
    const l = (layer = createCloudLayer({ device, form: day.form, origin: [0, 14, 0], extent: 12000, offset: [4180, 15930], ...(heaps.length && { billows: heaps, clearing: 15500 }) }));
    l.setTerrain(() => 0);
    color = (d) => own.color(l, d) as unknown as THREE.Node<"vec3">;
    lit = l.transmission(positionWorld.xz);
    const dome = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
    dome.colorNode = color(normalize(positionWorld.sub(cameraPosition)));
    const shell = new THREE.Mesh(new THREE.SphereGeometry(30000, 64, 32), dome);
    shell.frustumCulled = false;
    scene.add(shell);
  }
  const plain = new THREE.MeshBasicNodeMaterial();
  const haze = smoothstep(500, 14000, positionWorld.sub(cameraPosition).length()), away = normalize(positionWorld.sub(cameraPosition));
  const strips = positionWorld.x.mul(0.004).sin().mul(positionWorld.z.mul(0.0031).sin()).mul(0.5).add(0.5), light = lit.mul(uSun.y).mul(2.1).mul(warm.r).add(0.42);
  const air = color(vec3(away.x, float(0.02), away.z));
  plain.colorNode = vec4(mix(mix(vec3(0.075, 0.125, 0.035), vec3(0.15, 0.17, 0.06), strips).mul(light), air, haze.mul(0.85)), 1);
  const land = new THREE.Mesh(new THREE.CircleGeometry(16000, 96).rotateX(-Math.PI / 2), plain);
  const water = new THREE.MeshBasicNodeMaterial(), back = reflect(away, normalWorld);
  const mirror = color(normalize(vec3(back.x, back.y.max(0.02), back.z)));
  water.colorNode = vec4(mix(vec3(0.01, 0.03, 0.04), mirror, float(1).sub(away.y.negate().max(0)).pow(4).mul(0.9).add(0.06)), 1);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(420, 64).scale(1.7, 1, 1).rotateX(-Math.PI / 2), water);
  lake.position.set(0, 0.5, -620);
  scene.add(land, lake);
  if (sky && day.mode === "anywhere") {
    const first = pass(scene, camera, { samples: 4 }), pipeline = new THREE.RenderPipeline(renderer);
    pipeline.outputNode = sky.over(first.getTextureNode("output") as unknown as THREE.Node<"vec4">, first.getTextureNode("depth") as unknown as THREE.TextureNode);
    whole = { pipeline, first };
  }
}

const frame = () => {
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== Math.round(w * devicePixelRatio) || camera.aspect !== w / h) { renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  camera.rotation.set(THREE.MathUtils.degToRad(eye.pitch), THREE.MathUtils.degToRad(eye.yaw), 0, "YXZ");
  camera.updateMatrixWorld();
  sun.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - day.sun), THREE.MathUtils.degToRad(180 - day.side));
  const low = THREE.MathUtils.smoothstep(day.sun, 2, 26);
  warm.value.setRGB(1, 0.55 + 0.45 * low, 0.28 + 0.72 * low);
  sky?.update(renderer, camera, { time, sun: [sun.x, sun.y, sun.z], coverage: day.cover, air: CLEAR_DAY });
  layer?.update(time, sun, new THREE.Vector3(0.9, 0.4, 14), day.cover);
  if (whole) whole.pipeline.render(); else renderer.render(scene, camera);
};

const panel = document.querySelector("form")!;
const field = (name: string, input: HTMLElement) => { const label = document.createElement("label"); label.textContent = name; panel.append(label, input); };
const choose = (name: string, key: "mode" | "form", of: Record<string, string>) => {
  const s = document.createElement("select");
  for (const [value, text] of Object.entries(of)) s.add(new Option(text, value, false, value === day[key]));
  s.onchange = () => { (day as Record<string, unknown>)[key] = s.value; build(); };
  field(name, s);
};
const slide = (name: string, key: "cover" | "sun" | "side" | "speed", least: number, most: number, step: number) => {
  const s = Object.assign(document.createElement("input"), { type: "range", min: String(least), max: String(most), step: String(step) });
  s.value = String(day[key]);
  s.oninput = () => { day[key] = Number(s.value); };
  field(name, s);
};
choose("Mode", "mode", { sky: "full: the whole sky", anywhere: "full, for an eye anywhere", layer: "light: for games" });
choose("Clouds", "form", { domes: "domes", towers: "towers" });
slide("How many", "cover", 0, 1, 0.01);
slide("Sun, height", "sun", 1, 80, 1);
slide("Sun, side", "side", -180, 180, 1);
slide("Speed", "speed", 0, 60, 1);
canvas.onpointermove = (e) => { if (e.buttons) { eye.yaw += e.movementX * 0.12; eye.pitch = THREE.MathUtils.clamp(eye.pitch + e.movementY * 0.12, -20, 89); } };

/** (three.js draws a pass once for each frame of its own clock: outside of its loop that is wound by hand.) */
const tick = () => (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame.update();
const KINDS = [["sky", "domes"], ["sky", "towers"], ["anywhere", "domes"], ["layer", "domes"], ["layer", "towers"]] as const;
if (asked.has("cycle")) {
  const report: object[] = [];
  const count = (cycle: number) => {
    const { geometries, textures } = (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
    // (A buffer nobody gave back counts with the geometries, for the check knows two numbers.)
    report.push({ cycle, geometries: geometries + alive.buffers, textures: textures + alive.textures, buffers: alive.buffers });
  };
  count(0);
  for (let n = 1; n <= Number(asked.get("cycle")); n++) {
    for (const [mode, form] of KINDS) {
      Object.assign(day, { mode, form });
      build();
      for (let i = 0; i < 20; i++) { time += 1 / 30; tick(); frame(); }
      await device.queue.onSubmittedWorkDone();
    }
    clear();
    renderer.render(scene, camera);
    await device.queue.onSubmittedWorkDone();
    count(n);
  }
  Object.assign(globalThis, { __cycleReport: report });
} else if (asked.has("bench")) {
  const took: Record<string, number> = {};
  for (let round = 0; round < 3; round++) for (const [mode, form] of KINDS) {
    Object.assign(day, { mode, form });
    build();
    for (let i = 0; i < 40; i++) { time += 1 / 60; tick(); frame(); }
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < 160; i++) { time += 1 / 60; tick(); frame(); if (i % 8 === 7) await device.queue.onSubmittedWorkDone(); }
    await device.queue.onSubmittedWorkDone();
    const ms = (performance.now() - t0) / 160, name = `${mode} ${form}`;
    took[name] = Math.min(took[name] ?? Infinity, ms);
  }
  document.title = JSON.stringify(took);
  Object.assign(window, { ready: true, took });
} else if (still) {
  build();
  // (The full mode gathers its picture over some frames; the light one draws a sixteenth of it a frame.)
  for (let i = 0; i < 48; i++) { time += 1 / 30; tick(); frame(); }
  await device.queue.onSubmittedWorkDone();
  Object.assign(window, { ready: true });
} else {
  build();
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => { time += Math.min(0.1, (now - last) / 1000) * day.speed; last = now; frame(); });
}
