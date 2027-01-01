// Every scanned rock and log of a group on the ground by a pool, under a sun that casts shadows: for looking at them closely.
//   ?set=woodland|desert|coast  &floor=leaves|redSand|paleSand|ash|turf|shingle  &light=morning|noon|late|overcast  &only=<name,name>  &at=x,z,towardX,towardZ,upDegrees,eye  &moss= &lichen= &litter= &wetness=
//   &bare=1 the asset as baked, nothing laid on  &level=<0..3> one level of detail only  &cycle=N builds and drops it N times

import * as THREE from "three/webgpu";
import { Fn, clamp, dot, float, floor, int, ivec2, max, min, mix, normalize, pass, positionLocal, positionWorld, pow, sRGBTransferOETF, sin, smoothstep, step, texture, textureLoad, uniform, vec2, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { COVER } from "../src/scanned/catalogue.ts";
import { SCANNED, SCANNED_CLIFFS, SCANNED_COAST, SCANNED_DESERT, type ScannedAsset, type ScannedPlacement, createScannedCollider, createScannedRocks, packScannedRocks } from "../src/scanned/index.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

const q = new URLSearchParams(location.search), num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const say = document.querySelector<HTMLElement>("#say")!, canvas = document.querySelector<HTMLCanvasElement>("#view")!;
// (The grove's own lights: packages/biome/lab/grove/hours.ts.)
const LIGHT = {
  morning: { az: 95, el: 14, sun: [1.5, 1.06, 0.62], shade: [0.41, 0.46, 0.58], sky: 0xb9c9d8 },
  noon: { az: 190, el: 58, sun: [1.66, 1.56, 1.38], shade: [0.53, 0.6, 0.7], sky: 0x9fb8d2 },
  late: { az: 252, el: 20, sun: [1.5, 1.24, 0.92], shade: [0.47, 0.54, 0.64], sky: 0xc8c8c4 },
  overcast: { az: 180, el: 60, sun: [0.12, 0.12, 0.12], shade: [0.86, 0.9, 0.96], sky: 0xb4b8bc },
} as const;
const light = LIGHT[(q.get("light") ?? "noon") as keyof typeof LIGHT] ?? LIGHT.noon;
const az = THREE.MathUtils.degToRad(light.az), el = THREE.MathUtils.degToRad(light.el);
const [sunLight, shadeLight] = [light.sun, light.shade].map((c) => vec3(c[0], c[1], c[2]));
const sun = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));

/** A floor with a rise to the north and a pool in the south-east. */
const heightAt = (x: number, z: number) => 0.55 + 0.1 * Math.sin(x * 0.42 + 0.7) * Math.sin(z * 0.37) - 0.13 * Math.max(0, z - 5) + 0.05 * Math.sin(x * 1.3 + z * 0.8) + 0.16 * Math.max(0, -z - 3);
const heightOf = (p: Vec2): Float => float(0.55).add(sin(p.x.mul(0.42).add(0.7)).mul(sin(p.y.mul(0.37))).mul(0.1)).sub(p.y.sub(5).max(0).mul(0.13)).add(sin(p.x.mul(1.3).add(p.y.mul(0.8))).mul(0.05)).add(p.y.negate().sub(3).max(0).mul(0.16)) as unknown as Float;

const SETS = { woodland: SCANNED, desert: SCANNED_DESERT, coast: SCANNED_COAST, cliffs: SCANNED_CLIFFS }, set = (q.get("set") ?? "woodland") as keyof typeof SETS;
const all = Object.values(SETS[set] ?? SCANNED) as ScannedAsset[], only = q.get("only")?.split(",");
const assets = only ? all.filter((a) => only.includes(a.name)) : all;
const placements: ScannedPlacement[] = [];
const gap = set === "cliffs" ? 8.8 : 3.4;
if (only) assets.forEach((a, i) => placements.push({ x: (i - (assets.length - 1) / 2) * (set === "cliffs" ? 8 : 3), z: 0, asset: a, yaw: num("yaw", 0.4), seed: num("seed", 0.37), scale: num("scale", 1) }));
else {
  assets.forEach((a, i) => placements.push({ x: ((i % 5) - 2) * gap, z: (set === "cliffs" ? -19 : -4.6) + Math.floor(i / 5) * gap, asset: a, yaw: 0.4 + i, seed: 0.31 + i * 0.137 }));
  // Along the pool: stones half in the water.
  const wet = set === "cliffs" ? [] : assets.filter((a) => a.stuff === "stone");
  for (let i = 0; i < 26 && wet.length; i++) placements.push({ x: -9 + i * 0.72, z: 8.6 + 0.7 * Math.sin(i * 1.7), asset: wet[(i * 5) % wet.length], scale: 0.35 + 0.35 * ((i * 0.377) % 1), seed: (i * 0.731) % 1 });
}

const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.NoToneMapping;
const report = { ready: false, frames: 0, errors: [] as string[], assets: all.map((a) => a.name), count: placements.length, info: renderer.info, stand(_x: number, _z: number, _tx: number, _tz: number, _up = 0, _eye = 1.65) {} };
Object.assign(window, { __lab: report, __acceptance: report });
addEventListener("unhandledrejection", (e) => report.errors.push(String(e.reason)));
await renderer.init();
(renderer.backend as unknown as { device: GPUDevice }).device.addEventListener("uncapturederror", (e) => { report.errors.push((e as GPUUncapturedErrorEvent).error.message); console.error((e as GPUUncapturedErrorEvent).error.message); });

const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.05, 400), controls = new OrbitControls(camera, canvas);
scene.background = new THREE.Color(light.sky);

// The sun's shadow: one depth picture of the lot.
const HALF = only ? (set === "cliffs" ? 10 : 4) : (set === "cliffs" ? 30 : 13), SIZE = 4096, depth = new THREE.DepthTexture(SIZE, SIZE);
depth.type = THREE.FloatType;
const drawn = new THREE.RenderTarget(SIZE, SIZE, { count: 0, depthTexture: depth }), eye = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, 80), seen = uniform(new THREE.Matrix4());
eye.position.copy(sun).multiplyScalar(40);
eye.lookAt(0, 0, only ? 0 : 1);
const sunOn = (at: Vec3, n: Vec3): Float => Fn(() => {
  const c = seen.mul(vec4(at.add(n.mul(0.012)), 1)).toConst(), uv = vec2(c.x.mul(0.5).add(0.5), float(0.5).sub(c.y.mul(0.5))).toConst(), sum = float(0).toVar();
  for (let i = 0; i < 12; i++) {
    const r = Math.sqrt((i + 0.5) / 12) * 2.6, a = i * 2.39996;
    const d = textureLoad(texture(depth), ivec2(clamp(floor(uv.mul(SIZE).add(vec2(Math.cos(a) * r, Math.sin(a) * r))), 0, SIZE - 1)), int(0)).r;
    sum.addAssign(step(c.z.sub(0.0002), d));
  }
  return sum.div(12);
})() as unknown as Float;

const tile = await new THREE.TextureLoader().loadAsync(COVER.layers[2][0]);
tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
tile.anisotropy = 8;
tile.flipY = false;
tile.colorSpace = THREE.NoColorSpace;
/** Plain grounds for the stones that do not lie in a wood: a colour, broken up by the stones' own grain at two sizes. */
const FLOOR = { redSand: [0.29, 0.118, 0.056], paleSand: [0.36, 0.28, 0.185], ash: [0.055, 0.05, 0.047], turf: [0.07, 0.095, 0.026], shingle: [0.21, 0.2, 0.18] } as const;
const kind = q.get("floor") ?? { woodland: "leaves", desert: "redSand", coast: "turf", cliffs: "turf" }[set], plain = FLOOR[kind as keyof typeof FLOOR];
const speck = await new THREE.TextureLoader().loadAsync(COVER.layers[3][0]);
speck.wrapS = speck.wrapT = THREE.RepeatWrapping;
speck.anisotropy = 8;
speck.flipY = false;
speck.colorSpace = THREE.NoColorSpace;
const grainAt = (p: Vec2): Float => { const g = texture(speck, p).r; return g.mul(g).mul(2.5) as unknown as Float; };
const floorColour = (xz: Vec2): Vec3 => plain ? vec3(...plain).mul(grainAt(xz.mul(1.9) as unknown as Vec2).mul(0.6).add(0.4)).mul(grainAt(xz.mul(0.31).add(0.4) as unknown as Vec2).mul(0.45).add(0.55)) as unknown as Vec3 : pow(mix(texture(tile, xz.mul(0.93)).rgb, texture(tile, vec2(xz.y, xz.x.negate()).mul(0.71).add(0.37)).rgb, smoothstep(0.35, 0.65, sin(xz.x.mul(0.9).add(sin(xz.y.mul(1.1)))).mul(0.5).add(0.5))), vec3(2.2)).mul(0.8) as unknown as Vec3;
const land = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 240, 240).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial());
{
  const p = land.geometry.getAttribute("position");
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  land.material.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z), e = 0.1;
    const n = normalize(vec3(heightOf(xz.sub(vec2(e, 0)) as unknown as Vec2).sub(heightOf(xz.add(vec2(e, 0)) as unknown as Vec2)), 2 * e, heightOf(xz.sub(vec2(0, e)) as unknown as Vec2).sub(heightOf(xz.add(vec2(0, e)) as unknown as Vec2)))).toConst();
    const lit = sunLight.mul(clamp(n.dot(vec3(sun.x, sun.y, sun.z)), 0, 1)).mul(sunOn(at as unknown as Vec3, n as unknown as Vec3)).add(shadeLight);
    return vec4(floorColour(xz as unknown as Vec2).mul(lit).mul(mix(float(0.45), float(1), smoothstep(-0.02, 0.16, at.y))), 1);
  })();
}
scene.add(land);
const water = new THREE.Mesh(new THREE.PlaneGeometry(60, 40).rotateX(-Math.PI / 2).translate(0, 0, 20), new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
water.material.colorNode = vec4(shadeLight.mul(vec3(0.2, 0.26, 0.24)), smoothstep(0, 0.5, heightOf(positionLocal.xz as unknown as Vec2).negate()).mul(0.6).add(0.25));
if (!only) scene.add(water);

if (!assets.length) report.errors.push("nothing by that name");
const instances = packScannedRocks(placements, assets, heightAt);
const collider = createScannedCollider(instances, assets);
Object.assign(report, { collider });
const build = () => {
  const r = createScannedRocks({ instances, assets, world: { ground: heightOf, soil: floorColour, sun3d: sunOn } });
  r.environment.sun.copy(sun); r.environment.sunTint.fromArray(light.sun); r.environment.shadeTint.fromArray(light.shade);
  Object.assign(r.environment, { moss: num("moss", { woodland: 1, desert: 0, coast: 0.45, cliffs: 0.55 }[set]), lichen: num("lichen", { woodland: 0.6, desert: 0.3, coast: 0.8, cliffs: 0.7 }[set]), litter: num("litter", set === "woodland" ? 0.6 : 0), wetness: num("wetness", 0), waterLevel: only ? -999 : 0 });
  if (q.has("bare")) Object.assign(r.environment, { moss: 0, lichen: 0, litter: 0 });
  if (q.has("level")) r.detail.tolerance = [0, 1e3, 1e3, 1e9][num("level", 0)];
  scene.add(r.object);
  return r;
};
for (let i = 0; i < num("cycle", 0); i++) {
  const r = build();
  await r.ready;
  r.update(renderer, camera);
  renderer.render(scene, camera);
  scene.remove(r.object);
  r.dispose();
}
const rocks = build();

report.stand = (x, z, tx, tz, up = 0, tall = 1.65) => {
  camera.position.set(x, heightAt(x, z) + tall, z);
  const d = Math.hypot(tx - x, tz - z);
  controls.target.set(tx, camera.position.y + Math.tan(THREE.MathUtils.degToRad(up)) * d, tz);
  controls.update();
};
const at = (q.get("at") ?? (only ? (set === "cliffs" ? "0,9,0,0,-8,3" : "0,3.4,0,0,-18") : (set === "cliffs" ? "0,34,0,-2,-18,16" : "0,12,0,0,-14"))).split(",").map(Number);
report.stand(at[0], at[1], at[2], at[3], at[4], at[5]);

const fit = () => { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
addEventListener("resize", fit);
fit();
if (!(await rocks.ready)) report.errors.push("the scanned rocks did not load");
say.textContent = `${placements.length} things of ${assets.length} kinds. Drag to look round.`;
const biased = new THREE.Matrix4();
// The grove's finish, in small: its shoulder, contrast and colour (webgpu-stage's `finishTsl`).
const finish = new THREE.RenderPipeline(renderer, Fn(() => {
  const hdr = pass(scene, camera, { samples: 4 }).rgb.mul(num("exposure", 1.16)).toConst(), over = max(hdr.sub(0.92), vec3(0));
  const c = clamp(sRGBTransferOETF(min(hdr, vec3(0.92)).add(over.div(over.mul(1.1).add(1)))) as unknown as Vec3, 0, 1).toConst(), s = mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), 0.14).toConst();
  return vec4(clamp(mix(vec3(dot(s, vec3(0.2126, 0.7152, 0.0722))), s, 1.05), 0, 1), 1);
})());
finish.outputColorTransform = false;
renderer.setAnimationLoop(() => {
  controls.update();
  land.visible = water.visible = false;
  rocks.setShadowPass(true);
  rocks.detail.frustumCull = false;
  rocks.update(renderer, camera);
  eye.updateMatrixWorld();
  renderer.setRenderTarget(drawn);
  renderer.render(scene, eye);
  renderer.setRenderTarget(null);
  seen.value.copy(biased.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
  rocks.setShadowPass(false);
  rocks.detail.frustumCull = true;
  land.visible = water.visible = true;
  rocks.update(renderer, camera);
  finish.render();
  if (++report.frames > 3) report.ready = true;
});
