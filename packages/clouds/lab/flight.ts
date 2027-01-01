// Clouds for an eye anywhere: fly among them, over them and past the peaks that stand in them. Drag to look, W and S to fly on and back,
// Q and E down and up, Shift for five times as fast. In the address: ?at=x,height,z &yaw= &pitch= &cover= &sun= &side= &time= &fov=
// &bright= &two (split screen) &msaa &reversed &log &still (one picture, after &frames= of them) &fly=metres a second &plain (no clouds put over).

import * as THREE from "three/webgpu";
import { float, mix, normalWorld, normalize, pass, positionWorld, screenUV, select, smoothstep, uniform, vec3, vec4, cameraPosition } from "three/tsl";
import { CLEAR_DAY, createVolumetricSky } from "../src/index.ts";

const asked = new URLSearchParams(location.search), still = asked.has("still"), num = (name: string, or: number) => Number(asked.get(name) ?? or);
const day = { cover: num("cover", 0.55), sun: num("sun", 32), side: num("side", 70), speed: num("fly", 0) };
const eye = { yaw: num("yaw", 0), pitch: num("pitch", 0) }, at = (asked.get("at") ?? "0,2600,0").split(",").map(Number);
document.body.classList.toggle("still", still);

const canvas = document.querySelector("canvas")!, renderer = new THREE.WebGPURenderer({ canvas, antialias: false, reversedDepthBuffer: asked.has("reversed"), logarithmicDepthBuffer: asked.has("log") });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = num("bright", 1.9);
const device = (renderer.backend as unknown as { device: GPUDevice }).device, gpuErrors: string[] = [];
device.addEventListener("uncapturederror", (e) => { gpuErrors.push((e as GPUUncapturedErrorEvent).error.message); console.error((e as GPUUncapturedErrorEvent).error.message); });
Object.assign(globalThis, { __demo: { gpuErrors } });

const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(num("fov", 58), 1, 1, 90000), sky = createVolumetricSky({ anywhere: true });
camera.position.fromArray(at);
scene.add(sky.mesh);

/** A range of mountains, highest some 3.6 km, with valleys that lie under the clouds. */
const N = 640, WIDE = 64000;
const noise = (() => {
  const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  return (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * f * (f * (f * 6 - 15) + 10), v = g * g * g * (g * (g * 6 - 15) + 10); return hash(i, j) * (1 - u) * (1 - v) + hash(i + 1, j) * u * (1 - v) + hash(i, j + 1) * (1 - u) * v + hash(i + 1, j + 1) * u * v; };
})();
const heightAt = (x: number, z: number) => {
  let sum = 0, amp = 0.5, f = 1 / 7600, last = 1;
  for (let i = 0; i < 8; i++) { const r = (1 - Math.abs(noise(x * f + i * 17.3, z * f + i * 9.1) * 2 - 1)) ** 2; sum += r * amp * last; last = Math.min(1, r * 1.6); amp *= 0.5; f *= 2.07; }
  const range = noise(x / 15000 + 3.2, z / 15000 + 8.8);
  return Math.max(0, sum * 5200 * Math.min(1, Math.max(0, (range - 0.3) * 2.2)) - 120);
};
const land = new THREE.PlaneGeometry(WIDE, WIDE, N, N).rotateX(-Math.PI / 2), place = land.attributes.position as THREE.BufferAttribute;
for (let i = 0; i < place.count; i++) place.setY(i, heightAt(place.getX(i), place.getZ(i)));
land.computeVertexNormals();
const uSun = uniform(new THREE.Vector3(0, 1, 0)), warm = uniform(new THREE.Color());
const rock = new THREE.MeshBasicNodeMaterial(), high = positionWorld.y, slope = normalWorld.y;
const ground = mix(mix(vec3(0.07, 0.11, 0.035), vec3(0.16, 0.145, 0.13), smoothstep(0.86, 0.7, slope)), vec3(0.78, 0.81, 0.86), smoothstep(1900, 2500, high.add(slope.mul(500))).mul(smoothstep(0.55, 0.75, slope)));
const sunOn = normalWorld.dot(uSun).max(0).mul(sky.transmission(positionWorld as never)), far = positionWorld.sub(cameraPosition).length();
const lit = ground.mul(vec3(warm.r, warm.g, warm.b).mul(sunOn).mul(2.6).add(vec3(0.34, 0.44, 0.6).mul(slope.mul(0.4).add(0.6))));
const away = normalize(positionWorld.sub(cameraPosition)), hazy = float(1).sub(far.mul(-0.000022).exp());
rock.colorNode = vec4(mix(lit, sky.air(away as never), hazy), 1);
scene.add(new THREE.Mesh(land, rock));
// Something thin and near: a mast on a peak, and a small plane before the eye (`&plane`).
if (asked.has("plane")) {
  const plane = new THREE.Group(), grey = new THREE.MeshBasicNodeMaterial({ color: 0x9aa4b0 });
  plane.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.7, 7, 6, 12).rotateX(Math.PI / 2), grey), new THREE.Mesh(new THREE.BoxGeometry(11, 0.14, 1.5), grey), new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.8).translate(0, 0.3, 3.8), grey), new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.6, 1).translate(0, 0.9, 3.8), grey));
  plane.position.set(0, -2.2, -26);
  camera.add(plane);
  scene.add(camera);
}

const pipeline = new THREE.RenderPipeline(renderer), samples = asked.has("msaa") ? 4 : 0, second = camera.clone() as THREE.PerspectiveCamera;
const eyeOf = (c: THREE.PerspectiveCamera) => { const p = pass(scene, c, { samples }), color = p.getTextureNode("output") as unknown as THREE.Node<"vec4">; return { p, out: asked.has("plain") ? color : sky.over(color, p.getTextureNode("depth") as unknown as THREE.TextureNode) }; };
const left = eyeOf(camera), right = asked.has("two") ? eyeOf(second) : null;
pipeline.outputNode = right ? (select(screenUV.x.lessThan(0.5), left.out, right.out) as unknown as THREE.Node) : left.out;

const sun = new THREE.Vector3(), keys = new Set<string>();
let time = num("time", 60), before = 0;
const frame = (dt: number) => {
  time += still ? 0 : dt;
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== Math.round(w * devicePixelRatio) || camera.aspect !== w / h) { renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  camera.rotation.set(THREE.MathUtils.degToRad(eye.pitch), THREE.MathUtils.degToRad(eye.yaw), 0, "YXZ");
  const fast = (keys.has("shift") ? 500 : 100) * dt;
  camera.translateZ(((keys.has("s") ? 1 : 0) - (keys.has("w") ? 1 : 0)) * fast - day.speed * dt);
  camera.position.y = Math.max(heightAt(camera.position.x, camera.position.z) + 3, camera.position.y + ((keys.has("e") ? 1 : 0) - (keys.has("q") ? 1 : 0)) * fast);
  camera.updateMatrixWorld();
  if (right) { second.copy(camera); second.position.y += 2500; second.rotation.x -= 0.3; second.updateMatrixWorld(); }
  sun.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - day.sun), THREE.MathUtils.degToRad(180 - day.side));
  uSun.value.copy(sun);
  const low = THREE.MathUtils.smoothstep(day.sun, 2, 26);
  warm.value.setRGB(1, 0.55 + 0.45 * low, 0.28 + 0.72 * low);
  sky.update(renderer, camera, { time, sun: [sun.x, sun.y, sun.z], coverage: day.cover, air: CLEAR_DAY });
  pipeline.render();
};

const panel = document.querySelector("form")!, note = document.createElement("p");
note.textContent = "Drag to look. W S fly, Q E down and up, Shift faster.";
panel.append(note);
for (const [name, key, least, most, step] of [["How many", "cover", 0.05, 0.95, 0.01], ["Sun, height", "sun", 1, 80, 1], ["Sun, side", "side", -180, 180, 1], ["Flying, m/s", "speed", 0, 400, 5]] as const) {
  const label = document.createElement("label"), s = Object.assign(document.createElement("input"), { type: "range", min: String(least), max: String(most), step: String(step) });
  label.textContent = name; s.value = String(day[key]); s.oninput = () => { day[key] = Number(s.value); };
  panel.append(label, s);
}
canvas.onpointermove = (e) => { if (e.buttons) { eye.yaw += e.movementX * 0.12; eye.pitch = THREE.MathUtils.clamp(eye.pitch + e.movementY * 0.12, -89, 89); } };
addEventListener("keydown", (e) => keys.add(e.key.toLowerCase())); addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase())); addEventListener("blur", () => keys.clear());

if (still) {
  // (three.js draws a pass once for each frame of its own clock: here that clock is wound by hand.)
  const { nodeFrame } = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes;
  for (let i = 0; i < num("frames", 64); i++) { nodeFrame.update(); frame(1 / 60); if (i % 8 === 0) await device.queue.onSubmittedWorkDone(); }
  await device.queue.onSubmittedWorkDone();
  Object.assign(globalThis, { ready: true });
} else renderer.setAnimationLoop((ms: number) => { frame(Math.min((ms - before) / 1000 || 0, 0.1)); before = ms; });
