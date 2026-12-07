// The hole change's bench (`Grass.moved`): a grass on hole A, then on hole B, either made anew for B (as a host
// did before 0.2.2, and as `mode=fresh` does) or the same grass moved there (`mode=moved`). Each hole is drawn
// from the same three views (standing, a ball's lie, from high up), and hole B's are kept as pictures for
// tools/grounds.mjs to save (`--shots`); tools/pngdiff.mjs compares two runs' pictures. While hole B is set up and
// first drawn, the renderer's node builds, shader modules and pipelines are counted, and the time it takes.
//
//   lab/holes.html?mode=moved|fresh
//   &tweak=1        (hole B's rough a shade lighter: a change the comparison must see)
//   &lib=base       (another build's sources, for the pictures before: git archive <commit> src | tar -x -C lab/holes-base)
//   &b=A            (hole B is hole A again)
//   &again=1        (then hole B once more, the grass moved to where it is: pictures `<view>-again`, the same as the first)
//   &debug=1        (with again=1: every uniform the renderer binds, compared between the two passes)
//   &look=site:0    (settings of `grass.look` for both modes, to narrow down where a difference comes from)
//   &ground=shade   (the ground is the host's own colour under `groundShade`, as a game draws it, not `groundColor`)
//   &only=ground    (the ground alone: no leaves, tufts or flowers)
//   &plainground=1  (with holes: a ground material that reads nothing of the grass, for comparison)
//   &gpu=1          (frame time: after hole B's pictures, each view drawn 60 frames more: the compute passes as the
//                    graphics card times them, the whole frame from update to the card's having done it, and the
//                    processor's time in update and render)
//   &unbaked=4      (that species' row has no ground picture: neither baked nor carried to hole B)
//   &grow=1         (the grass made with the first three species and then given them all, so its ground's texture
//                    grows: in moved mode while three rows are on the card, in fresh mode while three wait to go)
//   &uploads=1      (what is sent to textures, by writeTexture: the calls, the bytes they are handed and the bytes of
//                    the texels they write, from the renderer's start to hole A drawn, and to hole B drawn)
//   &holes=17       (memory: after hole A, the grass moved that many times between B and A, each hole with a new
//                    ground material of the host's that reads the grass's ground, as a game makes one; the page asks
//                    tools/grounds.mjs to measure the heap after the first load, after the changes and after dispose)
//
// Run it headless through tools/grounds.mjs --page holes (add --cpu 4 for a phone's pace).

import * as THREE from "three/webgpu";
import { normalWorld, positionWorld, vec2, vec3, vec4 } from "three/tsl";
import type * as Lib from "../src/index";

const query = new URLSearchParams(location.search);
const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const text = parts.map(String).join(" ");
  logEl.textContent += text + "\n";
  console.log(text);
};
const shots: { name: string; png: string }[] = [];
(window as unknown as { __shots: typeof shots }).__shots = shots;
/** Asks tools/grounds.mjs to measure the heap (after a collection) now, and waits until it has. */
const measure = (label: string) =>
  new Promise<void>((resolve) => {
    (window as unknown as { __measured: () => void }).__measured = resolve;
    log(`measure ${label}`);
  });

/** A hole: its ground (heights 0.5 m apart) and its map (cells 0.125 m), `side` metres square from (`x0`, `z0`). */
interface Hole {
  name: string;
  x0: number;
  z0: number;
  side: number;
  /** The ground's lie: a phase for its waves. */
  phase: number;
  /** Where the turf's line winds, and how far out each band goes. */
  wind: number;
  bands: number[];
  mowHeading: number;
  /** Where a ball lies in its rough, for the lie's view. */
  ball: [number, number];
}
const HOLES: Hole[] = [
  { name: "A", x0: -64, z0: -64, side: 128, phase: 0, wind: 26, bands: [5, 6.2, 11, 13, 19, 25], mowHeading: 12, ball: [17, 2.6] },
  { name: "B", x0: -50, z0: -58, side: 112, phase: 1.7, wind: 19, bands: [3, 4, 8.5, 10.5, 15, 22], mowHeading: -35, ball: [26, 2.6] },
];
const HEIGHT_CELL = 0.5;
const MAP_CELL = 0.125;

function heightsOf(h: Hole): Lib.HeightGrid {
  const n = h.side / HEIGHT_CELL + 1;
  const heights = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = h.x0 + i * HEIGHT_CELL;
      const z = h.z0 + j * HEIGHT_CELL;
      heights[j * n + i] = 1.2 * Math.sin(x / 17 + 0.4 + h.phase) * Math.cos(z / 23 - h.phase) + 0.6 * Math.sin((x + z) / 9 + h.phase) + 0.12 * Math.sin(x / 3.1) * Math.sin(z / 3.7);
    }
  }
  return { heights, nx: n, nz: n, x0: h.x0, z0: h.z0, cell: HEIGHT_CELL };
}

function mapOf(h: Hole, rows: number, noGrass: number): Lib.GrassMap {
  const n = h.side / MAP_CELL;
  const ids = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = h.x0 + (i + 0.5) * MAP_CELL;
      const z = h.z0 + (j + 0.5) * MAP_CELL;
      const off = x - 14 * Math.sin(z / h.wind + h.phase);
      const band = h.bands.findIndex((out) => Math.abs(off) < out);
      let id = Math.min(band >= 0 ? band : off > 0 ? 7 : 6, rows - 1);
      if (Math.abs(x * 0.6 + z * 0.8 - 10 - h.phase * 6) < 0.7) id = noGrass;
      if (Math.hypot(x + 9, z - 4 + h.phase * 3) < 2.6) id = noGrass;
      ids[j * n + i] = id;
    }
  }
  return { ids, nx: n, nz: n, x0: h.x0, z0: h.z0, cell: MAP_CELL };
}

/** The views each hole is drawn from: where the eye is and what it looks at (m over the ground there), and for the lie, both from the hole's ball. */
const VIEWS = [
  { name: "standing", eye: [4, 1.7, 9], at: [1, 0, 2], lie: false },
  { name: "lie", eye: [-0.9, 0.42, 0.8], at: [0, 0, 0], lie: true },
  { name: "high", eye: [-14, 14, 30], at: [6, 0, -6], lie: false },
] as const;
const BALL_RADIUS = 0.021335;
/** Frames drawn of each view before its picture is taken (and the first of them timed). */
const FRAMES = 24;

async function start() {
  const mode = query.get("mode") === "fresh" ? "fresh" : "moved";
  const libName = query.get("lib") ?? "new";
  const basePath = "./holes-base/src/index.ts";
  const lib: typeof Lib = libName === "base" ? await import(/* @vite-ignore */ basePath) : await import("../src/index");
  const { TURF_SPECIES, NO_GRASS, cloneSpecies, createGrass, heightGrid, speciesMap, mowStripes } = lib;

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const gpuBench = query.get("gpu") === "1";
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, trackTimestamp: gpuBench });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU here");
  renderer.setSize(960, 540, false);
  const device = (renderer.backend as unknown as { device: GPUDevice }).device;
  const uploads = { calls: 0, handed: 0, written: 0 };
  if (query.get("uploads") === "1") {
    const queue = device.queue;
    const own = queue.writeTexture.bind(queue);
    (queue as unknown as { writeTexture: unknown }).writeTexture = (dest: GPUTexelCopyTextureInfo, data: AllowSharedBufferSource, layout: GPUTexelCopyBufferLayout, size: GPUExtent3D) => {
      const s = size as GPUExtent3DDict;
      uploads.calls++;
      uploads.handed += ArrayBuffer.isView(data) ? data.byteLength : (data as ArrayBuffer).byteLength;
      // (Four bytes a texel: the grass's textures are rgba8 or r32float.)
      uploads.written += s.width * (s.height ?? 1) * (s.depthOrArrayLayers ?? 1) * 4;
      return own(dest, data, layout, size);
    };
  }
  const uploadsSoFar = (label: string) => {
    if (query.get("uploads") !== "1") return;
    const mb = (b: number) => (b / 1048576).toFixed(1);
    log(`uploads to ${label}: ${uploads.calls} writeTexture calls, handed ${mb(uploads.handed)} MB for ${mb(uploads.written)} MB of texels`);
  };

  // What the renderer builds: node graphs (one to a material and object, or a compute pass), shader modules, pipelines.
  const states = new Set<object>();
  const built = { nodes: 0, programs: 0, renderPipelines: 0, computePipelines: 0, nodeMs: 0, what: [] as string[] };
  {
    const backend = renderer.backend as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const [name, key] of [["createNodeBuilder", "nodes"], ["createProgram", "programs"], ["createRenderPipeline", "renderPipelines"], ["createComputePipeline", "computePipelines"]] as const) {
      const own = backend[name].bind(backend);
      backend[name] = (...a: unknown[]) => {
        built[key]++;
        return own(...a);
      };
    }
    const nodes = (renderer as unknown as { _nodes: Record<string, (...a: unknown[]) => unknown> })._nodes;
    for (const name of ["getForRender", "getForCompute"]) {
      const own = nodes[name].bind(nodes);
      nodes[name] = (...a: unknown[]) => {
        const t = performance.now();
        const was = built.nodes;
        const out = own(...a);
        built.nodeMs += performance.now() - t;
        // (Only for `debug=1`: kept, they keep every material's graph the renderer ever built, the memory bench's included.)
        if (query.get("debug") === "1" && out && typeof (out as Promise<unknown>).then !== "function") states.add(out as object);
        // (What was built, by name: a render object's mesh, or a compute pass's own name or number.)
        if (built.nodes > was) {
          const o = a[0] as { object?: { name?: string }; name?: string; id?: number };
          built.what.push(name === "getForRender" ? `render ${o.object?.name || "?"}` : `compute ${o.name || o.id}`);
        }
        return out;
      };
    }
  }
  // (`debug=1`: every uniform the renderer binds, as it is at a frame, to find what one pass has and another not.)
  const snapshot = () => {
    const out = new Map<string, string>();
    let n = 0;
    for (const st of states) {
      n++;
      for (const group of ((st as { bindings?: { name: string; bindings: Record<string, unknown>[] }[] }).bindings ?? [])) {
        for (const b of group.bindings) {
          const us = (b as { uniforms?: { name: string; getValue(): unknown }[] }).uniforms;
          if (us) for (const u of us) {
            const v = u.getValue() as { toArray?(): number[] } | number;
            out.set(`${n}:${group.name}:${String(b.name)}:${u.name}`, JSON.stringify(typeof v === "object" && v?.toArray ? v.toArray() : v));
          }
          const tex = (b as { texture?: { id: number; version: number } }).texture;
          if (tex) out.set(`${n}:${group.name}:${String(b.name)}:texture`, `${tex.id}`);
        }
      }
    }
    return out;
  };
  const dumps: Map<string, string>[] = [];
  const count = () => ({ ...built, what: [...built.what] });
  const since = (b: typeof built) => ({ nodes: built.nodes - b.nodes, programs: built.programs - b.programs, renderPipelines: built.renderPipelines - b.renderPipelines, computePipelines: built.computePipelines - b.computePipelines, nodeMs: Math.round(built.nodeMs - b.nodeMs), what: built.what.slice(b.what.length) });
  const held = () => {
    const m = renderer.info.memory as unknown as Record<string, number>;
    return Object.fromEntries(Object.keys(m).filter((k) => !k.endsWith("Size") && k !== "total").map((k) => [k, m[k]]));
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#c6d6e2");
  const camera = new THREE.PerspectiveCamera(50, 960 / 540, 0.02, 400);
  for (let i = 0; i < 3; i++) renderer.render(scene, camera);
  await device.queue.onSubmittedWorkDone();
  const heldBefore = held();
  const holes = Math.max(0, Number(query.get("holes") ?? 0));
  if (holes) await measure("empty");

  const species = cloneSpecies(TURF_SPECIES);
  const rows = species.length;
  const grow = query.get("grow") === "1";
  const unbaked = query.has("unbaked") ? Number(query.get("unbaked")) : -1;
  log(`lib ${libName}, mode ${mode}: ${rows} species`);

  // The ground under the grass, as a host has it: a mesh of the hole's heights, its colour the grass's (`groundColor`)
  // lit as the grass is. One mesh of the same posts for every hole, its places written again for each.
  const GROUND_POSTS = 257;
  const groundGeo = new THREE.PlaneGeometry(1, 1, GROUND_POSTS - 1, GROUND_POSTS - 1);
  const putGround = (h: Hole, grid: Lib.HeightGrid) => {
    const pos = groundGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let j = 0; j < GROUND_POSTS; j++) {
      for (let i = 0; i < GROUND_POSTS; i++) {
        const x = h.x0 + (i / (GROUND_POSTS - 1)) * h.side;
        const z = h.z0 + (j / (GROUND_POSTS - 1)) * h.side;
        pos.setXYZ(j * GROUND_POSTS + i, x, lib.heightAt(grid, x, z), z);
      }
    }
    pos.needsUpdate = true;
    groundGeo.computeVertexNormals();
    groundGeo.computeBoundingSphere();
  };
  const groundMatOf = (grass: Lib.Grass) => {
    const groundMat = new THREE.MeshBasicNodeMaterial();
    // (`plainground=1`: a ground that reads nothing of the grass, to tell what the memory bench's changes keep of the grass from what three keeps of a material.)
    // (`ground=shade`: the host's own ground under the grass's shade, `groundShade`, as a game draws it: here a flat green.)
    const xz = vec2(positionWorld.x, positionWorld.z);
    groundMat.colorNode =
      query.get("plainground") === "1"
        ? vec4(normalWorld.mul(0.5).add(0.5), 1)
        : query.get("ground") === "shade"
          ? vec4(grass.groundShade(xz).mul(vec3(0.16, 0.3, 0.08)).mul(grass.light(normalWorld)), 1)
          : vec4(grass.groundColor(xz).mul(grass.light(normalWorld)), 1);
    return groundMat;
  };
  type GrassMade = { grass: Lib.Grass; height: Lib.HeightSource & { set?(g: Lib.HeightGrid): void }; map: Lib.MapSource & { moveTo?(m: Lib.GrassMap): void }; mow: Lib.MowStripes; ground: THREE.Mesh };
  const make = (h: Hole): GrassMade => {
    const grid = heightsOf(h);
    const height = heightGrid(grid);
    const map = speciesMap(mapOf(h, rows, NO_GRASS), rows);
    const mow = mowStripes({ width: 2.5, heading: h.mowHeading });
    const grass = createGrass({ height, map, mow, species: grow ? species.slice(0, 3) : species });
    if (grow) grass.setSpecies(species);
    putGround(h, grid);
    const ground = new THREE.Mesh(groundGeo, groundMatOf(grass));
    ground.name = "ground";
    scene.add(ground);
    grass.look.mown = true;
    // (`look=site:0,shadow:0`: settings for both modes, to find what a difference comes from.)
    for (const kv of (query.get("look") ?? "").split(",").filter(Boolean)) {
      const [k, v] = kv.split(":");
      (grass.look as unknown as Record<string, unknown>)[k] = v === "true" ? true : v === "false" ? false : Number(v);
    }
    // (`only=ground`: no leaves, tufts or flowers, so the ground's pictures can be compared bit for bit: the leaves' order on the card is not fixed.)
    if (query.get("only") === "ground") {
      grass.show.leaves = false;
      grass.show.tufts = false;
      grass.look.blooms = false;
    }
    scene.add(grass.object);
    return { grass, height, map, mow, ground };
  };

  const ballMat = new THREE.MeshBasicNodeMaterial();
  ballMat.colorNode = vec4(0.9, 0.9, 0.88, 1);
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 32, 24), ballMat);
  scene.add(ballMesh);
  /** Draws each view; the pictures of the last frame of each are kept as `<hole>-<view>`; the first frame of each is timed. */
  let clock = 0;
  const play = async (made: GrassMade, hole: Hole, keep: boolean) => {
    const firsts: number[] = [];
    for (const v of VIEWS) {
      // (Heights over the ground under the eye and under what it looks at.)
      const ground = (x: number, z: number) => made.height.heightAt!(x, z);
      const [ox, oz] = v.lie ? hole.ball : [0, 0];
      camera.position.set(ox + v.eye[0], ground(ox + v.eye[0], oz + v.eye[2]) + v.eye[1], oz + v.eye[2]);
      camera.lookAt(ox + v.at[0], ground(ox + v.at[0], oz + v.at[2]) + v.at[1], oz + v.at[2]);
      camera.updateMatrixWorld();
      const ball = v.lie ? { x: hole.ball[0], z: hole.ball[1] } : null;
      ballMesh.visible = !!ball;
      if (ball) {
        const y = made.height.heightAt!(ball.x, ball.z) + lib.thingMiddleFor(species[4].height, BALL_RADIUS, 0.6);
        ballMesh.position.set(ball.x, y, ball.z);
        made.grass.setThings([{ x: ball.x, y, z: ball.z, radius: BALL_RADIUS, keepSeen: 0.6 }]);
      } else made.grass.setThings([]);
      for (let i = 0; i < FRAMES; i++) {
        const t0 = performance.now();
        made.grass.update(renderer, camera, 1000 + clock / 60, ball ? { x: ball.x, z: ball.z, focus: false } : undefined);
        renderer.render(scene, camera);
        clock++;
        if (i === 5 && v.name === "lie" && query.get("debug") === "1") dumps.push(snapshot());
        if (i === 0) {
          await device.queue.onSubmittedWorkDone();
          firsts.push(performance.now() - t0);
        }
        if (i === FRAMES - 1 && keep) shots.push({ name: `${hole.name}-${v.name}`, png: canvas.toDataURL("image/png").split(",")[1] });
        await new Promise((r) => requestAnimationFrame(r));
      }
      if (keep && gpuBench) {
        // (The view held still, the clock running: the graphics card's own time for the compute passes and the
        // drawing, and the processor's for update and render, each the mean of 60 frames after 10 not counted.)
        await renderer.resolveTimestampsAsync("compute");
        await renderer.resolveTimestampsAsync("render");
        let compute = 0;
        let whole = 0;
        let cpu = 0;
        const n = 60;
        for (let i = 0; i < n + 10; i++) {
          const t0 = performance.now();
          made.grass.update(renderer, camera, 1000 + clock / 60, ball ? { x: ball.x, z: ball.z, focus: false } : undefined);
          renderer.render(scene, camera);
          const t1 = performance.now();
          await device.queue.onSubmittedWorkDone();
          const t2 = performance.now();
          clock++;
          const c = Number(await renderer.resolveTimestampsAsync("compute")) || 0;
          await renderer.resolveTimestampsAsync("render");
          if (i >= 10) {
            compute += c;
            whole += t2 - t0;
            cpu += t1 - t0;
          }
          await new Promise((r) => requestAnimationFrame(r));
        }
        log(`gpu ${hole.name}-${v.name}: compute ${(compute / n).toFixed(3)} ms on the card, the frame ${(whole / n).toFixed(2)} ms to done; update and render ${(cpu / n).toFixed(3)} ms of the processor`);
      }
    }
    return firsts;
  };
  const bakeAll = async (g: Lib.Grass) => {
    const baked = species.map((_, row) => row).filter((row) => row !== unbaked);
    // (`grow`: the first three, on the card before the texture grows for the rest.)
    if (grow) await Promise.all(baked.filter((row) => row < 3).map((row) => g.bakeGround(renderer, row)));
    await Promise.all(baked.filter((row) => !grow || row >= 3).map((row) => g.bakeGround(renderer, row)));
    await Promise.all(baked.map((row) => g.readGroundLayer(row)));
  };

  // Hole A: made, its ground layers baked, drawn from every view, a ball's track through the standing view.
  const tA = performance.now();
  // (`let`: the memory bench lets go of it after disposing it, to see what the heap keeps of it then.)
  let a = make(HOLES[0]);
  await bakeAll(a.grass);
  a.grass.setTrail([
    { x: 0, z: 0, radius: 0.04, at: 1000 },
    { x: 3, z: 6, radius: 0.04, at: 1000.2 },
  ]);
  const firstA = await play(a, HOLES[0], false);
  uploadsSoFar("hole A");
  log(`hole A: ${(performance.now() - tA).toFixed(0)} ms, first frames ${firstA.map((ms) => ms.toFixed(0)).join(" ")} ms; built ${JSON.stringify(since({ nodes: 0, programs: 0, renderPipelines: 0, computePipelines: 0, nodeMs: 0, what: [] }))}`);
  // (The track again, just before the change, so a grass that kept it would show it on B.)
  a.grass.setTrail([
    { x: 0, z: 0, radius: 0.05, at: 1000 + clock / 60 },
    { x: 3, z: 6, radius: 0.05, at: 1000 + clock / 60 + 0.05 },
  ]);
  for (let i = 0; i < 4; i++) {
    a.grass.update(renderer, camera, 1000 + clock / 60);
    renderer.render(scene, camera);
    clock++;
  }
  await device.queue.onSubmittedWorkDone();
  const heldA = held();
  if (holes) {
    await measure("first-load");
    // The grass moved from hole to hole, B and A in turn, each hole drawn from every view as on the first, and given
    // a new ground material of the host's (the old one disposed), as a game makes one for each hole.
    for (let k = 1; k <= holes; k++) {
      const h = HOLES[k % 2];
      const grid = heightsOf(h);
      a.height.set!(grid);
      putGround(h, grid);
      a.map.moveTo!(mapOf(h, rows, NO_GRASS));
      a.mow.heading = h.mowHeading;
      a.grass.moved({ species });
      const old = a.ground.material as THREE.Material;
      a.ground.material = groundMatOf(a.grass);
      old.dispose();
      clock = 0;
      const t = performance.now();
      await play(a, h, false);
      log(`change ${k} (to ${h.name}): ${(performance.now() - t).toFixed(0)} ms`);
      if (k === 1 || k === 8 || k === 17 || k === holes) await measure(`after-${k}`);
    }
    log(`held after A ${JSON.stringify(heldA)}, after the changes ${JSON.stringify(held())}`);
    scene.remove(a.grass.object);
    scene.remove(a.ground);
    (a.ground.material as THREE.Material).dispose();
    groundGeo.dispose();
    scene.remove(ballMesh);
    ballMesh.geometry.dispose();
    ballMat.dispose();
    a.grass.dispose();
    a.height.dispose();
    a.map.dispose();
    a = null as unknown as GrassMade;
    for (let i = 0; i < 4; i++) {
      renderer.render(scene, camera);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await device.queue.onSubmittedWorkDone();
    const after = held();
    const left = Object.keys(after).filter((k) => after[k] !== heldBefore[k]).map((k) => `${k} ${heldBefore[k]} -> ${after[k]}`);
    log(`disposed: ${left.length === 0 ? "the renderer holds what it held before the grass" : `left over: ${left.join(", ")}`}`);
    await measure("disposed");
    log("done");
    return;
  }

  // Hole B.
  const hole = HOLES[query.get("b") === "A" ? 0 : 1];
  const bSpecies = species;
  if (query.get("tweak") === "1") {
    const s = bSpecies[4];
    s.color = "#" + new THREE.Color(s.color).offsetHSL(0, 0, 0.01).getHexString();
    log(`tweak: species 4 (${s.name}) colour ${s.color}`);
  }
  clock = 0;
  const before = count();
  const tB = performance.now();
  let b: GrassMade;
  if (mode === "fresh") {
    // As a host did: the old grass dropped, a new one made, the last hole's ground layers carried to it.
    // (Read back from the card: since 0.2.4 the grass keeps no copy of its own, `groundLayer` has none.)
    const carried = await Promise.all(species.map((_, row) => a.grass.readGroundLayer(row)));
    scene.remove(a.grass.object);
    scene.remove(a.ground);
    (a.ground.material as THREE.Material).dispose();
    a.grass.dispose();
    a.height.dispose();
    a.map.dispose();
    b = make(hole);
    carried.forEach((px, row) => px && b.grass.setGroundLayer(row, px));
  } else {
    const grid = heightsOf(hole);
    a.height.set!(grid);
    putGround(hole, grid);
    a.map.moveTo!(mapOf(hole, rows, NO_GRASS));
    a.mow.heading = hole.mowHeading;
    a.grass.moved({ species: bSpecies });
    b = a;
  }
  const tMade = performance.now();
  // (A new grass bakes its own ground layers, as a host has it do, over the carried ones: the same pictures, but
  // drawn on the card, as the moved grass's are. Waited for here, and not counted in its time: a host goes on drawing meanwhile.)
  let bakeMs = 0;
  if (mode === "fresh") {
    const t = performance.now();
    await bakeAll(b.grass);
    bakeMs = performance.now() - t;
  }
  const tPlay = performance.now();
  // (Its pictures are of these very frames: the moved grass's and the new one's clocks both start here.)
  const firstB = await play(b, hole, true);
  uploadsSoFar("hole B");
  await device.queue.onSubmittedWorkDone();
  const tDrawn = performance.now();
  const builtB = since(before);
  log(
    `hole B (${mode}): set up ${(tMade - tB).toFixed(0)} ms, to every view drawn ${(tMade - tB + tDrawn - tPlay).toFixed(0)} ms` +
      `${mode === "fresh" ? ` (and its ground layers baked again in ${bakeMs.toFixed(0)} ms besides)` : ""};` +
      ` first frames ${firstB.map((ms) => ms.toFixed(0)).join(" ")} ms; built ${JSON.stringify(builtB)}`,
  );
  // (`again=1`: the same hole again, moved to where it is: its pictures must be the same as the first time's.)
  if (query.get("again") === "1") {
    b.grass.moved();
    clock = 0;
    const firsts = shots.length;
    await play(b, hole, true);
    for (let i = firsts; i < shots.length; i++) shots[i].name += "-again";
    if (dumps.length >= 2) {
      const [x, y] = dumps.slice(-2);
      const keys = new Set([...x.keys(), ...y.keys()]);
      const differ = [...keys].filter((k) => x.get(k) !== y.get(k));
      log(`uniforms that differ, first pass and again: ${differ.length} of ${keys.size}`);
      for (const k of differ.slice(0, 40)) log(`  ${k}: ${x.get(k)} | ${y.get(k)}`);
    }
  }
  log(`held after A ${JSON.stringify(heldA)}, after B ${JSON.stringify(held())}`);
  scene.remove(b.grass.object);
  scene.remove(b.ground);
  (b.ground.material as THREE.Material).dispose();
  groundGeo.dispose();
  scene.remove(ballMesh);
  ballMesh.geometry.dispose();
  ballMat.dispose();
  b.grass.dispose();
  b.height.dispose();
  b.map.dispose();
  for (let i = 0; i < 4; i++) {
    renderer.render(scene, camera);
    await new Promise((r) => requestAnimationFrame(r));
  }
  await device.queue.onSubmittedWorkDone();
  const after = held();
  const left = Object.keys(after).filter((k) => after[k] !== heldBefore[k]).map((k) => `${k} ${heldBefore[k]} -> ${after[k]}`);
  log(`disposed: ${left.length === 0 ? "the renderer holds what it held before the grass" : `left over: ${left.join(", ")}`}`);
  log("done");
}

start().catch((err) => {
  log(`failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
});
