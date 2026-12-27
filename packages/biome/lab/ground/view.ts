// The ground maker's window on the ground: from near by, under a sun that can be moved, or one of its maps alone.
// It is drawn when something has changed, not all the time.

import * as THREE from "three/webgpu";
import { cameraPosition, clamp, dot, exp, float, max, mix, normalize, positionWorld, pow, reflect, saturate, select, uniform, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { initWebGpuRenderer, pipelinesOf } from "webgpu-stage";
import { type GroundScan, type GroundTextures, groundTextures, seeGround } from "../../src/index.ts";

export const SHOWN = ["lit", "color", "normal", "height", "roughness", "occlusion"] as const;
export type Shown = (typeof SHOWN)[number];

export interface GroundView {
  /** Puts a ground there. */
  show(scan: GroundScan): void;
  /** The sun: how high it stands and where from (degrees). */
  sun(height: number, turn: number): void;
  as(what: Shown): void;
  /** Looks at it again from where one first does, or from straight above. */
  look(from: "near" | "above"): void;
  /** Called with how many pixels a metre is, where the eye rests. */
  onScale(tell: (pixels: number) => void): void;
  /** Resolves when what was asked for is on the screen. */
  drawn(): Promise<void>;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
}

type Vec3 = THREE.Node<"vec3">;

/** Null where there is no WebGPU to draw with. `lost`: called when the graphics card stops. */
export async function createView(canvas: HTMLCanvasElement, lost: () => void): Promise<GroundView | null> {
  const boot = await initWebGpuRenderer(canvas, { antialias: false, onDeviceLost: (why) => { console.warn(why); lost(); } });
  if (!boot) return null;
  const { renderer } = boot;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.02, 60), controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, minPolarAngle: 0, maxPolarAngle: 1.26, minDistance: 0.22, maxDistance: 7, screenSpacePanning: false, zoomSpeed: 0.8 });
  const sun = uniform(new THREE.Vector3(0.5, 0.6, 0.4)), sunTint = uniform(new THREE.Vector3(1, 0.95, 0.87)), skyTint = uniform(new THREE.Vector3(0.85, 0.95, 1.1)), haze = uniform(new THREE.Vector3(0.6, 0.66, 0.7)), what = uniform(0), far = uniform(6);

  // One plane and one material to each size of ground: a new ground of a size already seen only fills its textures.
  const grounds = new Map<number, { textures: GroundTextures; mesh: THREE.Mesh }>();
  const groundOf = (scan: GroundScan) => {
    const had = grounds.get(scan.n);
    if (had) { had.textures.set(scan); return had; }
    const textures = groundTextures(scan), material = new THREE.MeshBasicNodeMaterial(), eye = positionWorld.sub(cameraPosition).toVar(), s = normalize(sun).toVar();
    const seen = seeGround(textures, { xz: positionWorld.xz, view: eye, sun: s });
    const N = seen.normal.toVar(), V = normalize(eye).negate().toVar(), H = normalize(s.add(V)), rough = clamp(seen.roughness, 0.045, 1).toVar();
    const nl = saturate(dot(N, s)).mul(seen.sunlit).toVar(), nv = max(dot(N, V), 0.03).toVar(), nh = saturate(dot(N, H)), open2 = seen.open.mul(seen.open).toVar();
    // (The sun on it, and the whole sky: as much of it as it is open to.)
    const a2 = pow(rough, 4), D = a2.div(pow(nh.mul(nh).mul(a2.sub(1)).add(1), 2).mul(Math.PI)), shine = float(0.04).mul(D).mul(0.25).div(max(nv, 0.12)).mul(nl).mul(3.4);
    const out = reflect(V.negate(), N), sky = mix(haze as unknown as Vec3, vec3(0.2, 0.36, 0.66).mul(skyTint), pow(saturate(out.y), 0.55)), fresnel = float(0.03).add(float(0.97).mul(pow(float(1).sub(nv), 5)));
    const light = sunTint.mul(nl.mul(3.4)).add(skyTint.mul(open2.mul(float(0.62).add(N.y.mul(0.38))).mul(1.05)));
    const glow = seen.color.mul(light).add(sunTint.mul(shine.min(6))).add(sky.mul(fresnel).mul(pow(float(1).sub(rough), 1.4)).mul(open2)).mul(0.46);
    const away = eye.length(), lit = mix(haze as unknown as Vec3, glow, exp(away.div(far).pow(2).negate())), film = lit.mul(lit.mul(2.51).add(0.03)).div(lit.mul(lit.mul(2.43).add(0.59)).add(0.14)).saturate();
    const raw = (v: Vec3 | THREE.Node<"float">): Vec3 => pow(vec3(v as Vec3), vec3(2.2));
    const maps: Vec3[] = [film, seen.color, raw(vec3(N.x, N.z.negate(), N.y).mul(0.5).add(0.5)), raw(float(1).sub(seen.deep.div(textures.depth))), raw(seen.roughness), raw(seen.open)];
    material.colorNode = vec4(maps.reduceRight((rest, m, i) => (i === maps.length - 1 ? m : (select(what.lessThan(i + 0.5), m, rest) as unknown as Vec3))), 1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const one = { textures, mesh };
    grounds.set(scan.n, one);
    return one;
  };

  let wanted = true, width = 0, tell: (pixels: number) => void = () => {}, waiting: (() => void)[] = [];
  const again = () => { wanted = true; };
  controls.addEventListener("change", again);
  const fit = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // (On a tall narrow screen as much of the ground is seen across as on a square one.)
    camera.fov = w / h < 1 ? (2 * Math.atan(Math.tan((32 * Math.PI) / 360) / Math.sqrt(w / h)) * 180) / Math.PI : 32;
    camera.updateProjectionMatrix();
    again();
  };
  new ResizeObserver(fit).observe(canvas);
  renderer.setAnimationLoop(() => {
    controls.update();
    if (!wanted || !grounds.size) return;
    const d = camera.position.distanceTo(controls.target);
    far.value = Math.max(9, d * 5);
    renderer.render(scene, camera);
    // (A shader that is still being built draws nothing yet: again until it does.)
    wanted = (pipelinesOf(renderer)?.pending() ?? 0) > 0;
    if (wanted) return;
    tell(canvas.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360) * d));
    for (const done of waiting.splice(0)) done();
  });
  const look = (from: "near" | "above") => {
    const w = width || 1.2;
    controls.target.set(0, 0, 0);
    if (from === "above") camera.position.set(0, w * 1.75, 0.001);
    else camera.position.set(-w * 0.32, w * 0.86, w * 0.98);
    controls.update();
    again();
  };
  fit();
  return {
    camera, controls,
    show(scan) {
      const now = groundOf(scan), first = width === 0;
      for (const g of grounds.values()) g.mesh.visible = g === now;
      width = scan.size;
      if (first) look("near");
      again();
    },
    sun(height, turn) {
      const h = (height * Math.PI) / 180, a = (turn * Math.PI) / 180, warm = 1 - Math.min(1, Math.max(0, (height - 4) / 34));
      sun.value.set(Math.cos(a) * Math.cos(h), Math.sin(h), -Math.sin(a) * Math.cos(h));
      sunTint.value.set(1, 0.95 - 0.3 * warm ** 1.4, 0.87 - 0.5 * warm ** 1.2).multiplyScalar(1.02 - 0.2 * warm);
      skyTint.value.set(0.85 - 0.08 * warm, 0.95 - 0.08 * warm, 1.1).multiplyScalar(1 - 0.25 * warm);
      haze.value.set(0.52 + 0.3 * warm, 0.6 + 0.02 * warm, 0.68 - 0.2 * warm).multiplyScalar(0.78);
      again();
    },
    as(kind) { what.value = SHOWN.indexOf(kind); again(); },
    look,
    onScale(t) { tell = t; again(); },
    drawn: () => new Promise((done) => { waiting.push(done); again(); }),
  };
}
