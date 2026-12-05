// The ground layers' bench on the card (0.2.4): with the processor's copies let go of once the card has them,
// a layer put in, a texture grown for more species, a picture baked, each read back from the card byte for
// byte, and the same with `keepGroundLayers`. Logs `ok ...` or `FAIL ...` for each, then `done`.
//
//   lab/layers.html[?keep=1]
//
// Run it headless through tools/grounds.mjs --page layers.

import * as THREE from "three/webgpu";
import * as lib from "../src/index";

const query = new URLSearchParams(location.search);
const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const text = parts.map(String).join(" ");
  logEl.textContent += text + "\n";
  console.log(text);
};
let failures = 0;
const check = (what: string, good: boolean, more = "") => {
  if (!good) failures++;
  log(`${good ? "ok" : "FAIL"} ${what}${more ? `: ${more}` : ""}`);
};
const SIDE = lib.GROUND_LAYER_SIZE;
/** A layer of its own for `seed`: every byte some function of its place. */
const pattern = (seed: number) => {
  const px = new Uint8Array(SIDE * SIDE * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7 + seed * 31 + (i >> 12) * 3) & 255;
  return px;
};
const same = (a: Uint8Array | null, b: Uint8Array) => {
  if (!a || a.length !== b.length) return `${a ? a.length : "null"} bytes`;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n === 0 ? "" : `${n} bytes differ`;
};

async function start() {
  const keep = query.get("keep") === "1";
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU here");
  renderer.setSize(320, 180, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 200);
  camera.position.set(0, 1.7, 6);
  camera.lookAt(0, 0, 0);

  const all = lib.cloneSpecies(lib.TURF_SPECIES);
  const n = 32 / 0.125;
  const ids = new Uint8Array(n * n).map((_, k) => (k % n < n / 2 ? 0 : 1));
  const heights = new Float32Array(65 * 65);
  const height = lib.heightGrid({ heights, nx: 65, nz: 65, x0: -16, z0: -16, cell: 0.5 });
  const map = lib.speciesMap({ ids, nx: n, nz: n, x0: -16, z0: -16, cell: 0.125 }, all.length);
  // (Two species to start with: the texture has two layers, and grows when the list does.)
  const grass = lib.createGrass({ height, map, species: all.slice(0, 2), keepGroundLayers: keep });
  scene.add(grass.object);
  let t = 0;
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) {
      grass.update(renderer, camera, 1000 + t++ / 60);
      renderer.render(scene, camera);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await (renderer.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone();
  };
  log(`keepGroundLayers ${keep}`);
  await frames(3);

  // A layer put in after the card has the texture (without keep: into an array made for it alone).
  const p0 = pattern(1);
  grass.setGroundLayer(0, p0);
  check("a layer put in is there at once, before the card has it", same(grass.groundLayer(0), p0) === "", same(grass.groundLayer(0), p0));
  await frames(2);
  // (Nothing here draws the ground, so the texture goes to the card when it is read back from there.)
  check("readGroundLayer gives the layer put in, byte for byte", same(await grass.readGroundLayer(0), p0) === "", same(await grass.readGroundLayer(0), p0));
  check(`a layer on the card ${keep ? "is still kept" : "is not kept"} (groundLayer)`, keep ? same(grass.groundLayer(0), p0) === "" : grass.groundLayer(0) === null);

  // The texture grown for more species, after its pixels were let go of: the layers on the card copied across.
  grass.setSpecies(all);
  const p5 = pattern(2);
  grass.setGroundLayer(5, p5);
  await frames(2);
  check("after the texture grew, the first layer is the same", same(await grass.readGroundLayer(0), p0) === "", same(await grass.readGroundLayer(0), p0));
  check("after the texture grew, the new layer is there", same(await grass.readGroundLayer(5), p5) === "", same(await grass.readGroundLayer(5), p5));
  check("a row with no layer has none", (await grass.readGroundLayer(3)) === null);

  // A picture baked on the card, read back from there.
  await grass.bakeGround(renderer, 1);
  await frames(2);
  const baked = await grass.readGroundLayer(1);
  check("a baked picture can be read back", !!baked && baked.length === SIDE * SIDE * 4 && baked.some((v) => v !== baked[0]));
  check(`a baked picture ${keep ? "is kept on the processor" : "is not kept on the processor"}`, keep ? !!grass.groundLayer(1) : grass.groundLayer(1) === null);
  check("the other layers are as they were", same(await grass.readGroundLayer(0), p0) === "" && same(await grass.readGroundLayer(5), p5) === "");

  // Put in again over a layer on the card.
  const p0b = pattern(3);
  grass.setGroundLayer(0, p0b);
  await frames(2);
  check("a layer put in again over one on the card", same(await grass.readGroundLayer(0), p0b) === "", same(await grass.readGroundLayer(0), p0b));
  check("and the others are untouched", same(await grass.readGroundLayer(5), p5) === "" && same(await grass.readGroundLayer(1), baked!) === "");

  // The track cleared on the card when moved, and the grass drawn on.
  grass.setTrail([{ x: 0, z: 0, radius: 0.05, at: 1000 }, { x: 1, z: 1, radius: 0.05, at: 1000.1 }]);
  await frames(3);
  grass.moved();
  await frames(3);
  check("moved, and drawn on", true);

  scene.remove(grass.object);
  grass.dispose();
  height.dispose();
  map.dispose();
  log(failures === 0 ? "all ok" : `${failures} FAILED`);
  log("done");
}

start().catch((err) => {
  log(`failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
});
