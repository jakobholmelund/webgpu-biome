// The ground's relief, marched or not (`transitions.groundMarch`, `groundShadow`, `groundGraze`): one species over
// the whole plot, seen from where a golfer stands and from closer, each way of drawing its ground in turn, with
// what the graphics card took to draw a frame of it. tools/grounds.mjs --page relief --shots <dir> saves the pictures.
//
//   lab/relief.html?grass=rough            (a name in `GRASSES`)
//   &leaves=0                               (the ground alone, no leaves over it)
//   &sun=0.35                               (the sun's height, 0..1, as the y of its direction)
//   &ground=0                               (no ground, on black: the leaves' own brightness, and how much they cover)
//   &set=tiers                              (instead of the ways of marching: the whole grass and a cheaper one, a
//                                            phone's, each with and without the march)
//   &set=fields&view=crouched               (fixed wind and time, five batches per preset, median frame time)
//   &living=off|blades|growth|all           (the stages of Living Fields in turn, each including the ones before)
//   &smooth=0                              (with living=all, compare without the coverage and transition changes)
//
//   &motion=walk|strafe|turn|fly|lod       (instead of the still views: 60 frames moving, the wind still, each way of
//                                            drawing scored for flicker: the mean over pixels of |a - 2b + c| over three
//                                            frames in a row, which smooth motion keeps low and shimmer or a pop does not;
//                                            and the frames kept, cropped, for a clip)
//   &motion=lod|range                       (move placement under a fixed view, near the ground or over the horizon handoff)
//   &motion=lift                            (climb from 13 cm to 15 m and return, crossing the shadow and blade transitions)
//   &horizon=0                              (disable the 84 m horizon layer)
//
// A frame's time is the wall time of 40 frames drawn back to back, to when the card has done them all, over 40:
// the card's own timestamps, on Metal, give some passes a negative length.

import * as THREE from "three/webgpu";
import { normalWorld, positionWorld, vec2, vec4 } from "three/tsl";
import { GRASSES, GRASS_PRESETS, type GrassName, type GrassPreset, cloneSpecies, createGrass, heightGrid, speciesMap } from "../src/index";
import { makeMap } from "./world";

const query = new URLSearchParams(location.search);
const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const text = parts.map(String).join(" ");
  logEl.textContent += text + "\n";
  console.log(text);
};
const shots: { name: string; png: string }[] = [];
(window as unknown as { __shots: typeof shots }).__shots = shots;

const VIEWS: [string, { eye: THREE.Vector3; at: THREE.Vector3 }][] = [
  ["standing", { eye: new THREE.Vector3(0, 1.7, 0), at: new THREE.Vector3(0, 0, -9) }],
  ["crouched", { eye: new THREE.Vector3(0, 0.45, 0), at: new THREE.Vector3(0, 0, -2.2) }],
  ["down", { eye: new THREE.Vector3(0, 1.2, 0), at: new THREE.Vector3(0, 0, -0.9) }],
  ["overhead", { eye: new THREE.Vector3(0, 12, 0), at: new THREE.Vector3(0, 0, -9.52) }],
];
type Mode = { groundMarch: number; groundShadow: number; groundGraze: number; amount?: number; leafShadows?: boolean; reachScale?: number };
const MARCHES: [string, Mode][] = [
  ["one-lookup", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3 }],
  ["march16", { groundMarch: 16, groundShadow: 0, groundGraze: 0.3 }],
  ["march16-shadow", { groundMarch: 16, groundShadow: 1, groundGraze: 0.3 }],
  ["march32-shadow-graze", { groundMarch: 32, groundShadow: 1, groundGraze: 0.1 }],
];
// (The presets, and each without its march: `full` is a grass as it is made, every setting at its default.)
const asMode = (p: GrassPreset): Mode => ({ groundMarch: 0, groundShadow: 0, groundGraze: 0.3, ...p.look, ...p.transitions }) as Mode;
const PHONE = GRASS_PRESETS.phone.look;
const TIERS: [string, Mode][] = [
  ["full", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3 }],
  ["desktop", asMode(GRASS_PRESETS.desktop)],
  ["phone-unmarched", { ...asMode(GRASS_PRESETS.phone), groundMarch: 0 }],
  ["phone", asMode(GRASS_PRESETS.phone)],
  // (Cheaper again: a third of the plants, to 0.6 of their reach. Seen crouched they cover under half the view.)
  ["phone-third", { ...asMode(GRASS_PRESETS.phone), amount: 0.35, reachScale: 0.6 }],
];
// (The phone's parts one at a time, to see what each does to the look.)
const PARTS: [string, Mode][] = [
  ["full", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3 }],
  ["amount", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3, amount: PHONE.amount }],
  ["no-leaf-shadows", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3, leafShadows: false }],
  ["reach", { groundMarch: 0, groundShadow: 0, groundGraze: 0.3, reachScale: GRASS_PRESETS.phone.transitions.reachScale }],
];
const setAsked = query.get("set");
const fields = setAsked === "fields";
const MODES = fields ? TIERS.filter(([key]) => key === "desktop" || key === "phone") : setAsked === "tiers" ? TIERS : setAsked === "parts" ? PARTS : MARCHES;

async function start() {
  const name = (query.get("grass") ?? "rough") as GrassName;
  if (!GRASSES[name]) throw new Error(`no grass ${name}`);
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("WebGPU required");
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  device.addEventListener("uncapturederror", (event) => log("failed:", event.error.message));
  renderer.setSize(1280, 720, false);
  const flat = { heights: new Float32Array(129 * 129), nx: 129, nz: 129, x0: -32, z0: -32, cell: 0.5 };
  const stage = query.get("living") ?? "off";
  const motion = query.get("motion");
  const range = motion === "range";
  const locked = range || motion === "lod";
  if (!["off", "blades", "growth", "all"].includes(stage)) throw new Error("unknown Living Fields stage");
  const livingFields = stage === "off" ? false : {
    growth: stage !== "blades",
    seedHeads: stage === "all",
    smoothTransitions: stage === "all" && query.get("smooth") !== "0",
    cutTurf: stage === "all" && query.get("turf") !== "off",
  };
  const grass = createGrass({ livingFields, height: heightGrid(flat), map: speciesMap(makeMap(0, 1), 1), species: cloneSpecies([GRASSES[name]]) });
  grass.show.leaves = grass.show.tufts = query.get("leaves") !== "0";
  grass.distance.horizonLod = query.get("horizon") !== "0";
  if (locked) {
    // A moving parallax lookup and the flowers would otherwise count as blade changes.
    grass.look.relief = 0;
    grass.look.blooms = false;
  }
  const sunY = Number(query.get("sun") ?? 0.45);
  grass.environment.sun.set(0.8, sunY, -0.6).normalize();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#c6d6e2");
  scene.add(grass.object);
  // (The ground, as the lab's: flat here, coloured and lit as the grass on it is.)
  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.colorNode = vec4(grass.groundColor(vec2(positionWorld.x, positionWorld.z)).mul(grass.light(normalWorld)), 1);
  const side = range ? 128 : 64;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2), groundMat);
  scene.add(plane);
  const noGround = query.get("ground") === "0";
  if (noGround) {
    plane.visible = false;
    scene.background = new THREE.Color("#000000");
  }
  const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 0.02, 400);
  const observer = locked ? camera.clone() : camera;
  let t = 0;
  const frame = () => {
    if (!fields) t += 1 / 60;
    grass.update(renderer, camera, t);
    renderer.render(scene, observer);
  };
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  if (fields) grass.environment.wind.set(1, 0, 0);
  frame();
  await grass.bakeGround(renderer, 0);
  log(`grass ${name}, Living Fields ${stage}, leaves ${grass.show.leaves}, sun y ${grass.environment.sun.y.toFixed(2)}`);

  if (motion) {
    grass.environment.wind.set(1, 0, 0);
    const lift = motion === "lift";
    const N = lift ? 145 : 60;
    // (`speed`: a share of the motion's usual pace; slow, the change from frame to frame is mostly pops and shimmer.)
    const pace = Number(query.get("speed") ?? 1);
    const W = 1280;
    const H = 720;
    const pad = document.createElement("canvas");
    pad.width = W;
    pad.height = H;
    const g = pad.getContext("2d", { willReadFrequently: true })!;
    const crop = document.createElement("canvas");
    crop.width = 640;
    crop.height = 360;
    const cg = crop.getContext("2d")!;
    const place = (f: number) => {
      const i = f * pace;
      if (lift) {
        // Ease through log height to give the close cut time on screen.
        // Rise and descend over different patches of turf.
        const t = Math.sin(Math.PI * f / (N - 1)) ** 2;
        const eye = 0.13 * (15 / 0.13) ** t;
        const z = -i * 0.025;
        camera.position.set(0, eye, z);
        camera.lookAt(0, 0, z - eye / Math.tan(0.23 + t * 0.9));
      } else if (motion === "fly" || locked) {
        const eye = Number(query.get("eye") ?? (range ? 6 : 1.6));
        const start = range ? 24 : 0;
        const z = locked ? start + (N - 1 - f) * pace * (range ? 0.2 : 0.025) : -i * 0.05;
        camera.position.set(0, eye, z);
        camera.lookAt(0, 0, z - eye * (range ? 6 : 2.2));
        if (observer !== camera) {
          // Keep the same orientation and stay inside the moving frustum.
          observer.position.set(0, eye, start);
          observer.quaternion.copy(camera.quaternion);
        }
      } else if (motion === "walk") {
        camera.position.set(0, 1.7, -i * 0.02);
        camera.lookAt(0, 0, -9 - i * 0.02);
      } else if (motion === "strafe") {
        camera.position.set(i * 0.01, 0.45, 0);
        camera.lookAt(i * 0.01, 0, -2.2);
      } else {
        const yaw = (i * 0.25 * Math.PI) / 180;
        camera.position.set(0, 1.7, 0);
        camera.lookAt(Math.sin(yaw) * 9, 0, -Math.cos(yaw) * 9);
      }
    };
    for (const [modeName, mode] of MODES) {
      const { amount = 1, leafShadows = true, reachScale = 1, ...relief } = mode;
      Object.assign(grass.transitions, relief, { reachScale });
      grass.look.amount = amount;
      grass.look.leafShadows = leafShadows;
      place(0);
      for (let i = 0; i < 12; i++) {
        frame();
        await nextFrame();
      }
      const lum: Float32Array[] = [];
      let flicker = 0;
      let jumps = 0;
      let peakFlash = 0;
      let counted = 0;
      for (let i = 0; i < N; i++) {
        place(i);
        frame();
        g.drawImage(canvas, 0, 0);
        cg.drawImage(canvas, 320, 360, 640, 360, 0, 0, 640, 360);
        if (motion === "fly" || lift || locked) {
          if (i === 0 || i === N - 1 || (lift && i % 24 === 0)) shots.push({ name: `${name}-${motion}-${modeName}-f${i}`, png: canvas.toDataURL("image/png").split(",")[1] });
        } else {
          shots.push({ name: `${name}-${motion}-${modeName}${grass.show.leaves ? "" : "-ground"}-f${String(i).padStart(3, "0")}`, png: crop.toDataURL("image/png").split(",")[1] });
        }
        // (Below the horizon only: the sky does not move.)
        const px = g.getImageData(0, H / 2, W, H / 2).data;
        const l = new Float32Array(px.length / 4);
        for (let j = 0; j < l.length; j++) l[j] = 0.2126 * px[j * 4] + 0.7152 * px[j * 4 + 1] + 0.0722 * px[j * 4 + 2];
        lum.push(l);
        if (lum.length > 3) lum.shift();
        if (lum.length === 3) {
          const [a, b, c] = lum;
          let sum = 0;
          let big = 0;
          let flash = 0;
          for (let j = 0; j < l.length; j++) {
            const delta = a[j] - 2 * b[j] + c[j];
            const d = Math.abs(delta);
            flash += delta;
            sum += d;
            if (d > 24) big++;
          }
          flicker += sum / l.length;
          // Keep the sign until averaging, so a field-wide lighting jump
          // stands out from individual blades moving across the pixels.
          peakFlash = Math.max(peakFlash, Math.abs(flash / l.length));
          jumps += big / l.length;
          counted++;
        }
        await nextFrame();
      }
      log(`${motion} ${modeName}: flicker ${(flicker / counted).toFixed(2)}, pixels jumping > 24: ${((100 * jumps) / counted).toFixed(2)}%`);
      if (lift) log(`${modeName} peak absolute second difference of mean luma: ${peakFlash.toFixed(2)} / 255`);
    }
    log("done");
    return;
  }

  const rows: string[] = [];
  const views = VIEWS.filter(([name]) => !query.has("view") || name === query.get("view"));
  if (!views.length) throw new Error("unknown view");
  for (const [viewName, v] of views) {
    camera.position.copy(v.eye);
    camera.lookAt(v.at);
    const cells: string[] = [];
    for (const [modeName, mode] of MODES) {
      const { amount = 1, leafShadows = true, reachScale = 1, ...relief } = mode;
      Object.assign(grass.transitions, relief, { reachScale });
      grass.look.amount = amount;
      grass.look.leafShadows = leafShadows;
      for (let i = 0; i < 12; i++) {
        frame();
        await nextFrame();
      }
      await device.queue.onSubmittedWorkDone();
      const n = 40;
      const times: number[] = [];
      for (let batch = 0; batch < (fields ? 5 : 1); batch++) {
        if (fields) await nextFrame();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) frame();
        await device.queue.onSubmittedWorkDone();
        times.push((performance.now() - t0) / n);
      }
      if (fields) {
        const plants = await grass.countDrawn(renderer);
        log(viewName, modeName, "ms", times.map((t) => t.toFixed(2)).join(" "), "plants", plants, "triangles", grass.stats.bladeTriangles);
      }
      frame();
      shots.push({ name: `${name}-${viewName}-${modeName}${grass.show.leaves ? "" : "-ground"}`, png: canvas.toDataURL("image/png").split(",")[1] });
      cells.push(`${modeName} ${times.sort((a, b) => a - b)[times.length >> 1].toFixed(2)} ms`);
    }
    rows.push(`${viewName}: ${cells.join(" | ")}`);
  }
  for (const r of rows) log(r);
  // How much of each view changes from the one lookup: the mean change per pixel (0..255) and the share of
  // pixels changed by more than 8.
  const pixels = async (png: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, c.width, c.height).data;
  };
  // (How bright each view is below the horizon, the mean of its luma: a cheaper way must not be darker.)
  for (let v = 0; v < views.length; v++) {
    const cells: string[] = [];
    for (let m = 0; m < MODES.length; m++) {
      const px = await pixels(shots[v * MODES.length + m].png);
      let sum = 0;
      const from = px.length / 2;
      let lit = 0;
      let covered = 0;
      for (let i = from; i < px.length; i += 4) {
        const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        sum += l;
        // (On black, with no ground: what is not black is a leaf.)
        if (l > 3) {
          lit += l;
          covered++;
        }
      }
      cells.push(`${MODES[m][0]} ${(sum / ((px.length - from) / 4)).toFixed(1)}` + (noGround ? ` (leaves ${(lit / Math.max(covered, 1)).toFixed(1)}, cover ${((400 * covered) / (px.length - from)).toFixed(0)}%)` : ""));
    }
    log(`${views[v][0]} luma: ${cells.join(" | ")}`);
  }
  for (let v = 0; v < views.length; v++) {
    const base = await pixels(shots[v * MODES.length].png);
    const cells: string[] = [];
    for (let m = 1; m < MODES.length; m++) {
      const px = await pixels(shots[v * MODES.length + m].png);
      let sum = 0;
      let big = 0;
      for (let i = 0; i < px.length; i += 4) {
        const d = (Math.abs(px[i] - base[i]) + Math.abs(px[i + 1] - base[i + 1]) + Math.abs(px[i + 2] - base[i + 2])) / 3;
        sum += d;
        if (d > 8) big++;
      }
      const n = px.length / 4;
      cells.push(`${MODES[m][0]} mean ${(sum / n).toFixed(2)}, ${((100 * big) / n).toFixed(1)}% > 8`);
    }
    log(`${views[v][0]} vs ${MODES[0][0]}: ${cells.join(" | ")}`);
  }
  log("done");
}

start().catch((e) => log(`failed: ${e?.stack ?? e}`));
