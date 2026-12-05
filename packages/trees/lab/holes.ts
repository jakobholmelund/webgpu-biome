// A course's hole changes, replayed: each hole's trees as the game hands them over, built one after another as
// the game does (the next made, drawn, and the last freed three frames later), timed function by function, and
// the shaders made in each hole's first frame counted. `?mode=pictures` draws each hole as 0.2.4 drew it and as
// this library draws it, and tells how far the two differ.
//
// The holes come from the game (Couch Golf Club), saved by hand into lab/holes/out/ (not in git: a course's
// trees are the course's data): `<course>-species.json`, the species list as the game hands it over, and
// `<course>-hNN.json`, a hole's `{ list, swell }`. 0.2.4's source is put beside them, also not in git:
//   git archive 53e0f20 src | tar -x -C lab/holes/base-0.2.4 && ln -s ../../../assets lab/holes/base-0.2.4/assets
//
// Query:
//   course=c01         which course's holes
//   holes=1-6          which holes, in order (1-18, 3,5,7, ...)
//   look=real          the trees' look
//   lib=new|base       this library, or 0.2.4 (`mode=time`)
//   per=course         one set of trees made once of all the course's holes there are (`courseTrees`), each hole
//                      then shown with `showTrees` (`lib=new`); `per=hole` (the default) a set made for each hole
//   most=4, stretch=1.5  a course's set with fewer variants (`VariantOptions.mostShapes`, `stretch`): time and
//                      memory make the course's set so; pictures add it beside the course's set as made
//   prof=0             time without the JS sampler (which slows what it samples)
//   mode=time          each hole's times, function by function, and the shaders built in its first frame
//   mode=pictures      each hole drawn by 0.2.4, by 0.2.4 again (how far it differs from itself), by this library,
//                      by this library with the tree the low view looks at turned (a change it must see), and by
//                      a course's set showing the hole; each against 0.2.4's
//   mode=memory        the graphics card's memory a set made for each hole holds, and a course's set
//   mode=mask          how many trees a course's set draws of the first hole asked, tier by tier, against a set
//                      of that hole alone, and with none and all shown
//
// Measure with the page in view: hidden, it draws a frame every second or two and every time is wrong.

import * as THREE from "three/webgpu";
import type * as NewLib from "../src/index";

type Lib = typeof NewLib;
type Trees = NewLib.Trees;
type TreesOptions = NewLib.TreesOptions;
interface Hole {
  course: string;
  hole: number;
  list: NewLib.TreeInstance[];
  swell: number | string | null;
}

// (The JS Self-Profiling API: Chromium, on a page served with `Document-Policy: js-profiling` (vite.config.ts).)
interface ProfilerTrace {
  frames: { name: string; line?: number; resourceId?: number }[];
  stacks: { frameId: number; parentId?: number }[];
  samples: { timestamp: number; stackId?: number }[];
  resources: string[];
}
declare const Profiler: { new (o: { sampleInterval: number; maxBufferSize: number }): { stop(): Promise<ProfilerTrace> } } | undefined;

const q = new URLSearchParams(location.search);
const course = q.get("course") ?? "c01";
const look = (q.get("look") ?? "real") as NewLib.TreeLook;
const mode = q.get("mode") ?? "time";
const libName = q.get("lib") ?? "new";
const perCourse = q.get("per") === "course";
/** The variant options asked for a course's set (`most`, `stretch`), or none. */
const capped: Partial<NewLib.VariantOptions> | null = q.has("most") || q.has("stretch") ? { ...(q.has("most") ? { mostShapes: Number(q.get("most")) } : {}), ...(q.has("stretch") ? { stretch: Number(q.get("stretch")) } : {}) } : null;
/** Where the pictures' clock starts, in seconds (`at=3.6e6`, as the game's bench holds it): 0 unless given. */
const clockAt = Number(q.get("at") ?? 0);
/** The vertices' numbers as `vertices=full` or `half` say (the library's own default left out). */
const vertices = (q.get("vertices") ?? undefined) as "half" | "full" | undefined;
/** Only this library's trees, 32-bit against 16-bit (`quick=1`): none of 0.2.4's, nor the course's. */
const quick = q.has("quick");
const cappedName = capped ? Object.entries(capped).map(([k, v]) => `${k}${v}`).join("-") : "";
const holeNumbers = (q.get("holes") ?? "1-6").split(",").flatMap((part) => {
  const [a, b] = part.split("-").map(Number);
  return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
});

const logEl = document.getElementById("log")!;
const log = (...parts: unknown[]) => {
  const line = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ");
  logEl.textContent += line + "\n";
  console.log(line);
};

const save = async (name: string, body: Blob | string) => {
  try {
    await fetch(`/__gallery/save?name=${encodeURIComponent(name)}`, { method: "POST", body });
  } catch {
    // Not the dev server, or no GALLERY_OUT.
  }
};

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

async function loadLib(which: string): Promise<Lib> {
  // (0.2.4's copy is not in git: imported by a name typescript does not follow.)
  const basePath = "./holes/base-0.2.4/src/index.ts";
  return which === "base" ? ((await import(/* @vite-ignore */ basePath)) as Lib) : await import("../src/index");
}

async function main() {
  const species = (await (await fetch(`./holes/out/${course}-species.json`)).json()) as NewLib.TreeSpecies[];
  const fetchHole = async (h: number): Promise<Hole | null> => {
    const res = await fetch(`./holes/out/${course}-h${String(h).padStart(2, "0")}.json`);
    return res.ok && (res.headers.get("content-type") ?? "").includes("json") ? ((await res.json()) as Hole) : null;
  };
  const holes: Hole[] = [];
  for (const h of holeNumbers) holes.push((await fetchHole(h))!);
  // (A course's set of trees is made of all its holes saved, whichever are timed.)
  const allHoles: Hole[] = [];
  for (let h = 1; h <= 18; h++) {
    const got = await fetchHole(h);
    if (got) allHoles.push(got);
  }
  log(`${course}: holes ${holeNumbers.join(",")} (${holes.map((h) => h.list.length).join(", ")} trees), look ${look}, ${mode}${mode === "time" ? `, lib ${libName}, per ${perCourse ? "course" : "hole"}` : ""}${capped ? `, course's set with ${JSON.stringify(capped)}` : ""}`);

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(960, 540, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#9fb7c9");
  const camera = new THREE.PerspectiveCamera(50, 960 / 540, 0.1, 20000);

  // (Every shader three puts together, by what it is for: a material's name, or a compute pass's.)
  const backend = renderer.backend as unknown as { createNodeBuilder(o: unknown, r: unknown): unknown; device: GPUDevice };
  const createNodeBuilder = backend.createNodeBuilder.bind(backend);
  const builds: string[] = [];
  backend.createNodeBuilder = (object: unknown, r: unknown) => {
    // (A compute pass is built with no object.)
    const o = object as { material?: { name?: string }; name?: string } | null;
    builds.push(o ? o.material?.name || o.name || "?" : "compute");
    return createNodeBuilder(object, r);
  };

  const optionsFor = (h: Hole, trees: NewLib.TreeInstance[] = h.list): TreesOptions => {
    const swell = typeof h.swell === "number" ? h.swell : 0;
    // (As the game hands them over: its own feet in the list, its roots (none here), and its trunks' swell.)
    return { trees, species, look, ownRoots: false, roots: new Float32Array(0), ...(swell > 0 ? { stump: swell } : {}), ...(vertices ? { vertices } : {}) };
  };
  /** The course's trees, every one once, and each hole's by number (`courseTrees`), for the holes saved. */
  const courseOf = (lib: Lib) => {
    const made = lib.courseTrees(allHoles.map((h) => h.list));
    const ids = new Map(allHoles.map((h, i) => [h.hole, made.holes[i]] as const));
    return { trees: made.trees, idsOf: (h: Hole) => ids.get(h.hole)! };
  };

  /** The tree nearest a hole's middle (by number in its list). */
  const middleOf = (h: Hole): number => {
    const n = h.list.length;
    const cx = h.list.reduce((s, t) => s + t.x, 0) / n;
    const cz = h.list.reduce((s, t) => s + t.z, 0) / n;
    let best = 0;
    h.list.forEach((t, i) => {
      const b = h.list[best];
      if ((t.x - cx) ** 2 + (t.z - cz) ** 2 < (b.x - cx) ** 2 + (b.z - cz) ** 2) best = i;
    });
    return best;
  };
  /** Where to look at a hole from: over it, and from beside a tree near its middle. */
  const views = (h: Hole) => {
    const n = h.list.length;
    const cx = h.list.reduce((s, t) => s + t.x, 0) / n;
    const cz = h.list.reduce((s, t) => s + t.z, 0) / n;
    const ys = h.list.map((t) => t.y).sort((a, b) => a - b);
    const cy = ys[n >> 1];
    const mid = h.list[middleOf(h)];
    const palms = h.list.filter((t) => species[t.species]?.architecture === "palm");
    const palm = palms.length ? palms.reduce((a, b) => (Math.hypot(b.x - cx, b.z - cz) < Math.hypot(a.x - cx, a.z - cz) ? b : a)) : null;
    const ht = mid.height ?? 10;
    return {
      high: { from: new THREE.Vector3(cx - 220, cy + 110, cz - 140), at: new THREE.Vector3(cx, cy, cz) },
      low: { from: new THREE.Vector3(mid.x - 22, mid.y + 2.5, mid.z - 9), at: new THREE.Vector3(mid.x, mid.y + ht * 0.45, mid.z) },
      // (Up to the same tree's foot: its bark and the leaves over it, nearest of all.)
      near: { from: new THREE.Vector3(mid.x - 3.2, mid.y + 1.7, mid.z - 1.4), at: new THREE.Vector3(mid.x, mid.y + 1.4, mid.z) },
      // (And the palm nearest the middle, its crown from a little below and beside it, where a hole has palms.)
      ...(palm ? { palm: { from: new THREE.Vector3(palm.x - 7, palm.y + (palm.height ?? 10) * 0.6, palm.z - 3), at: new THREE.Vector3(palm.x, palm.y + (palm.height ?? 10) * 0.9, palm.z) } } : {}),
    };
  };
  const look_at = (v: { from: THREE.Vector3; at: THREE.Vector3 }) => {
    camera.position.copy(v.from);
    camera.lookAt(v.at);
    camera.updateMatrixWorld();
  };
  let time = 0;
  const frame = (trees: Trees, dt = 1 / 60) => {
    time += dt;
    trees.update(renderer, camera, time);
    renderer.render(scene, camera);
  };

  if (mode === "time") await timeHoles(await loadLib(libName));
  else if (mode === "mask") await mask();
  else if (mode === "memory") await memory();
  else if (mode === "attrs") await attrs();
  else await pictures();

  /**
   * What the course's meshes' attributes hold, mesh by mesh and number by number: the least, the most, the largest
   * step a 16-bit float would make there, and whether every value is a whole number. What a leaner format must keep.
   */
  async function attrs() {
    const now = await loadLib("new");
    const whole = courseOf(now);
    const set = now.createTrees({ ...optionsFor(holes[0], whole.trees), ...(capped ? { variants: capped } : {}) });
    const seen = new Set<unknown>();
    const out: Record<string, unknown> = {};
    set.object.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g) return;
      const kind = o.name.replace(/-\d+$/, "");
      const all: [string, THREE.BufferAttribute][] = Object.entries(g.attributes) as [string, THREE.BufferAttribute][];
      if (g.index) all.push(["(index)", g.index]);
      for (const [name, a] of all) {
        const arr = a.array as ArrayLike<number>;
        if (seen.has(arr)) continue;
        seen.add(arr);
        const n = a.itemSize;
        const comps = Array.from({ length: n }, () => ({ min: Infinity, max: -Infinity, whole: true, mag: 0 }));
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          const c = comps[i % n];
          if (v < c.min) c.min = v;
          if (v > c.max) c.max = v;
          if (c.whole && v !== Math.round(v)) c.whole = false;
        }
        for (const c of comps) c.mag = Math.max(Math.abs(c.min), Math.abs(c.max));
        const key = `${kind} ${name}`;
        out[key] = { items: a.count, comps: comps.map((c) => `[${+c.min.toPrecision(4)}, ${+c.max.toPrecision(4)}]${c.whole ? " whole" : ""}`) };
        log(`${key} ×${a.count}: ${(out[key] as { comps: string[] }).comps.join(" · ")}`);
      }
    });
    set.dispose();
    await save(`attrs-${course}-${look}-${Date.now()}.json`, JSON.stringify(out, null, 1));
    log("done");
  }

  /**
   * The graphics card's memory a set of trees holds: every buffer and texture the device makes from here on, less
   * those destroyed (a texture's bytes counted from its size, format and mips). A set made for each hole in turn,
   * held alone (the last freed first), against one course's set.
   */
  async function memory() {
    const now = await loadLib("new");
    const dev = backend.device;
    const live = { buffers: 0, textures: 0 };
    // (Buffers by what they are for: vertices, indices, storage, draw arguments, uniforms.)
    const byUse = new Map<string, number>();
    // (GPUBufferUsage's flags: INDIRECT, INDEX, VERTEX, STORAGE, UNIFORM. A storage attribute is a vertex buffer too.)
    const useOf = (u: number) => (u & 0x100 ? "indirect" : u & 0x10 ? "index" : u & 0x20 ? "vertex or storage" : u & 0x80 ? "storage" : u & 0x40 ? "uniform" : "other");
    const counted = <T extends { destroy(): void }>(made: T, key: "buffers" | "textures", bytes: number, use = "texture"): T => {
      live[key] += bytes;
      byUse.set(use, (byUse.get(use) ?? 0) + bytes);
      const destroy = made.destroy.bind(made);
      let gone = false;
      made.destroy = () => {
        if (!gone) {
          live[key] -= bytes;
          byUse.set(use, byUse.get(use)! - bytes);
        }
        gone = true;
        destroy();
      };
      return made;
    };
    const makeBuffer = dev.createBuffer.bind(dev);
    dev.createBuffer = (d: GPUBufferDescriptor) => counted(makeBuffer(d), "buffers", d.size, useOf(d.usage));
    const texel: Record<string, number> = { r8unorm: 1, r8uint: 1, rg8unorm: 2, r16float: 2, r32float: 4, r32uint: 4, rgba8unorm: 4, "rgba8unorm-srgb": 4, bgra8unorm: 4, "bgra8unorm-srgb": 4, rg16float: 4, rg32float: 8, rgba16float: 8, rgba32float: 16, depth24plus: 4, "depth24plus-stencil8": 4, depth32float: 4, depth16unorm: 2 };
    const makeTexture = dev.createTexture.bind(dev);
    dev.createTexture = (d: GPUTextureDescriptor) => {
      const sz = d.size as { width: number; height?: number; depthOrArrayLayers?: number } | number[];
      const [w, h, l] = Array.isArray(sz) ? [sz[0], sz[1] ?? 1, sz[2] ?? 1] : [sz.width, sz.height ?? 1, sz.depthOrArrayLayers ?? 1];
      let bytes = 0;
      for (let m = 0; m < (d.mipLevelCount ?? 1); m++) bytes += Math.max(1, w >> m) * Math.max(1, h >> m) * (d.dimension === "3d" ? Math.max(1, l >> m) : l);
      return counted(makeTexture(d), "textures", bytes * (texel[d.format] ?? 4) * (d.sampleCount ?? 1));
    };
    const settle = async (trees: Trees | null) => {
      for (let i = 0; i < 6; i++) {
        await nextFrame();
        if (trees) frame(trees);
        else renderer.render(scene, camera);
      }
      await dev.queue.onSubmittedWorkDone();
    };
    const mb = (n: number) => +(n / 2 ** 20).toFixed(1);
    await settle(null);
    const empty = { ...live };
    const emptyUse = new Map(byUse);
    const held = () => ({ by: Object.fromEntries([...byUse].map(([k, v]) => [k, mb(v - (emptyUse.get(k) ?? 0))])), buffersMB: mb(live.buffers - empty.buffers), texturesMB: mb(live.textures - empty.textures), totalMB: mb(live.buffers + live.textures - empty.buffers - empty.textures) });
    const rows: Record<string, unknown>[] = [];
    for (const h of holes) {
      const trees = now.createTrees(optionsFor(h));
      scene.add(trees.object);
      look_at(views(h).high);
      await settle(trees);
      await trees.ready;
      await settle(trees);
      rows.push({ hole: h.hole, trees: h.list.length, variants: trees.plan.variants.length, ...held() });
      log(`per hole, hole ${h.hole}: ${JSON.stringify(rows[rows.length - 1])}`);
      scene.remove(trees.object);
      trees.dispose();
      await settle(null);
    }
    log(`per hole, after the last freed: ${JSON.stringify(held())}`);
    const whole = courseOf(now);
    const set = now.createTrees({ ...optionsFor(holes[0], whole.trees), ...(capped ? { variants: capped } : {}) });
    set.showTrees(whole.idsOf(holes[0]));
    scene.add(set.object);
    look_at(views(holes[0]).high);
    await settle(set);
    await set.ready;
    await settle(set);
    const course = { trees: whole.trees.length, variants: set.plan.variants.length, ...held() };
    log(`per course: ${JSON.stringify(course)}`);
    // (The meshes' attributes, each counted once, by name: what the vertex buffers hold.)
    const attrs = new Map<string, { bytes: number; itemSize: number; type: string; count: number }>();
    const seen = new Set<unknown>();
    set.object.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g) return;
      const all: [string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute][] = Object.entries(g.attributes);
      if (g.index) all.push(["(index)", g.index]);
      for (const [name, a] of all) {
        const arr = (a as THREE.BufferAttribute).array ?? (a as THREE.InterleavedBufferAttribute).data.array;
        if (seen.has(arr)) continue;
        seen.add(arr);
        const e = attrs.get(name) ?? { bytes: 0, itemSize: a.itemSize, type: arr.constructor.name, count: 0 };
        e.bytes += arr.byteLength;
        e.count += a.count;
        attrs.set(name, e);
      }
    });
    log(`per course, the meshes' attributes: ${[...attrs].sort((a, b) => b[1].bytes - a[1].bytes).map(([n, e]) => `${n} ${mb(e.bytes)} MB (${e.type} ×${e.itemSize}, ${e.count} items)`).join(" · ")}`);
    scene.remove(set.object);
    set.dispose();
    await settle(null);
    log(`per course, after it is freed: ${JSON.stringify(held())}`);
    await save(`memory-${course}-${look}${vertices ? `-${vertices}` : ""}${cappedName ? `-${cappedName}` : ""}-${Date.now()}.json`, JSON.stringify({ perHole: rows, perCourse: course }, null, 1));
    log("done");
  }

  /** What a course's set draws of a hole (`showTrees`) against a set made for the hole alone, tier by tier. */
  async function mask() {
    const now = await loadLib("new");
    const whole = courseOf(now);
    const h = holes[0];
    const counts = async (trees: Trees, show: (t: Trees) => void) => {
      scene.add(trees.object);
      show(trees);
      const out: Record<string, number[]> = {};
      for (const [name, v] of Object.entries(views(h))) {
        look_at(v);
        for (let i = 0; i < 4; i++) {
          await nextFrame();
          frame(trees);
        }
        out[name] = await trees.countDrawn(renderer);
      }
      scene.remove(trees.object);
      return out;
    };
    const alone = now.createTrees(optionsFor(h));
    log("alone", await counts(alone, () => {}));
    alone.dispose();
    const set = now.createTrees(optionsFor(h, whole.trees));
    log("course, hole shown", await counts(set, (t) => t.showTrees(whole.idsOf(h))));
    log("course, none shown", await counts(set, (t) => t.showTrees([])));
    log("course, all shown", await counts(set, (t) => t.showTrees(null)));
    const ids = whole.idsOf(h);
    log("ids", ids.length, "unique", new Set(ids).size, "max", Math.max(...ids));
    set.dispose();
    log("done");
  }

  async function timeHoles(lib: Lib) {
    const results: unknown[] = [];
    let current: Trees | null = null;
    const whole = perCourse ? courseOf(lib) : null;
    if (whole) log(`course: ${whole.trees.length} trees in ${allHoles.length} holes`);
    for (const h of holes) {
      await nextFrame();
      await nextFrame();
      const opts = optionsFor(h);
      // (`prof=0`: no sampling, which slows what it samples: the times alone.)
      const profiler = typeof Profiler !== "undefined" && q.get("prof") !== "0" ? new Profiler({ sampleInterval: 1, maxBufferSize: 1_000_000 }) : null;
      const b0 = builds.length;
      const t0 = performance.now();
      let trees: Trees;
      const reuse = !!whole && !!current;
      if (whole) {
        trees = current ?? lib.createTrees({ ...optionsFor(h, whole.trees), ...(capped ? { variants: capped } : {}) });
        trees.showTrees(whole.idsOf(h));
      } else trees = lib.createTrees(opts);
      const t1 = performance.now();
      const trace = profiler ? await profiler.stop() : null;
      const buildBuilds = builds.length - b0;
      const old = reuse ? null : current;
      current = trees;
      if (!reuse) scene.add(trees.object);
      look_at(views(h).high);
      const b1 = builds.length;
      const f0 = performance.now();
      frame(trees);
      const f1 = performance.now();
      await backend.device.queue.onSubmittedWorkDone();
      const f2 = performance.now();
      const firstBuilds = builds.slice(b1);
      // (The last hole freed three frames after this one is drawn, as the game does.)
      for (let i = 0; i < 3; i++) {
        await nextFrame();
        frame(trees);
      }
      let freeMs = 0;
      if (old) {
        const d0 = performance.now();
        scene.remove(old.object);
        old.dispose();
        freeMs = performance.now() - d0;
      }
      const r0 = performance.now();
      const pictures = await trees.ready;
      const readyMs = performance.now() - r0;
      const b2 = builds.length;
      let worst = 0;
      for (let i = 0; i < 30; i++) {
        await nextFrame();
        const s = performance.now();
        frame(trees);
        worst = Math.max(worst, performance.now() - s);
      }
      // (A frame's time to the graphics card's finish, waited on one at a time: what the trees cost a frame.)
      let settled = 0;
      for (let i = 0; i < 10; i++) {
        await nextFrame();
        const s = performance.now();
        frame(trees);
        await backend.device.queue.onSubmittedWorkDone();
        settled += (performance.now() - s) / 10;
      }
      const laterBuilds = builds.slice(b2);
      const fns = trace ? inclusive(trace, t0, t1) : [];
      const row = {
        hole: h.hole,
        trees: h.list.length,
        variants: trees.plan.variants.length,
        createMs: Math.round(t1 - t0),
        firstFrameCpuMs: Math.round(f1 - f0),
        firstFrameGpuMs: Math.round(f2 - f0),
        buildsInCreate: buildBuilds,
        firstFrameBuilds: firstBuilds.length,
        firstFrameBuilt: summarize(firstBuilds),
        freeOldMs: Math.round(freeMs),
        readyMs: Math.round(readyMs),
        pictures,
        laterBuilds: summarize(laterBuilds),
        worstLaterFrameMs: Math.round(worst),
        frameToGpuDoneMs: +settled.toFixed(2),
        // (Sampled: a function's JS time, its own and what it called. Collecting garbage and the browser's own
        // work have no JS on the stack, so these add up to less than `createMs`.)
        sampledMs: Math.round(trace ? sampledTotal(trace, t0, t1) : 0),
        top: fns.slice(0, 200).map(([n, ms]) => `${n} ${ms.toFixed(0)}`),
      };
      results.push(row);
      log(`hole ${h.hole}: ${h.list.length} trees, ${row.variants} variants — create ${row.createMs} ms, first frame ${row.firstFrameCpuMs} ms (gpu done ${row.firstFrameGpuMs}), shaders built ${row.firstFrameBuilds} [${row.firstFrameBuilt}], free old ${row.freeOldMs} ms, ready +${row.readyMs} ms (${pictures}), later builds [${row.laterBuilds}], a frame ${row.frameToGpuDoneMs} ms to gpu done`);
      log(`  ${row.top.slice(0, 24).join(" · ")}`);
    }
    (window as unknown as { __bench: unknown }).__bench = results;
    await save(`time-${course}-${look}-${libName}${perCourse ? "-course" : ""}${cappedName ? `-${cappedName}` : ""}-${Date.now()}.json`, JSON.stringify(results, null, 1));
    log("done");
  }

  async function pictures() {
    const base = await loadLib("base");
    const now = await loadLib("new");
    const grab = document.createElement("canvas");
    grab.width = 960;
    grab.height = 540;
    const ctx = grab.getContext("2d", { willReadFrequently: true })!;
    /** A hole's trees drawn from both views, after their pictures came, the same frames at the same times. */
    const draw = async (trees: Trees, h: Hole): Promise<Record<string, ImageData>> => {
      scene.add(trees.object);
      await trees.ready;
      const out: Record<string, ImageData> = {};
      for (const [name, v] of Object.entries(views(h))) {
        look_at(v);
        time = clockAt;
        for (let i = 0; i < 24; i++) {
          await nextFrame();
          frame(trees);
        }
        ctx.drawImage(renderer.domElement, 0, 0);
        out[name] = ctx.getImageData(0, 0, 960, 540);
      }
      scene.remove(trees.object);
      return out;
    };
    const diff = (a: ImageData, b: ImageData) => {
      let differ = 0;
      let most = 0;
      let sum = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
        if (d > 2) differ++;
        most = Math.max(most, d);
        sum += d;
      }
      return { pixels: differ, most, mean: +(sum / (a.data.length / 4)).toFixed(4) };
    };
    const png = async (img: ImageData) => {
      ctx.putImageData(img, 0, 0);
      return await new Promise<Blob>((r) => grab.toBlob((b) => r(b!), "image/png"));
    };
    const results: unknown[] = [];
    const whole = courseOf(now);
    let courseSet: Trees | null = null;
    let cappedSet: Trees | null = null;
    for (const h of holes) {
      const opts = optionsFor(h);
      // (One tree turned a little, the one the low view looks at: the change the comparison must see.)
      const turned = middleOf(h);
      const moved: TreesOptions = { ...opts, trees: (opts.trees as NewLib.TreeInstance[]).map((t, i) => (i === turned ? { ...t, yaw: (t.yaw ?? 0) + 0.6 } : t)) };
      const shots: Record<string, Record<string, ImageData>> = {};
      const run = async (name: string, make: () => Trees) => {
        const trees = make();
        shots[name] = await draw(trees, h);
        trees.dispose();
      };
      await run("base", () => (quick ? now.createTrees({ ...opts, vertices: "full" }) : base.createTrees(opts)));
      if (!quick) await run("base-again", () => base.createTrees(opts));
      await run("new", () => now.createTrees(opts));
      // (Its vertices as 32-bit floats, as 0.3.0 held them: against which "new", 16-bit ones, shows what they change.)
      if (!quick) await run("new-full", () => now.createTrees({ ...opts, vertices: "full" }));
      if (quick) shots["new-full"] = shots.base;
      if (!quick) await run("new-one-tree-turned", () => now.createTrees(moved));
      // (And the course's set of trees showing this hole, made once for all of them.)
      if (!quick) courseSet ??= now.createTrees(optionsFor(h, whole.trees));
      if (courseSet) {
        courseSet.showTrees(whole.idsOf(h));
        shots.course = await draw(courseSet, h);
      }
      if (capped) {
        cappedSet ??= now.createTrees({ ...optionsFor(h, whole.trees), variants: capped });
        cappedSet.showTrees(whole.idsOf(h));
        shots[`course-${cappedName}`] = await draw(cappedSet, h);
      }
      const row: Record<string, unknown> = { hole: h.hole };
      for (const name of Object.keys(shots)) {
        if (name === "base") continue;
        for (const v of Object.keys(shots.base)) row[`${name}/${v}`] = diff(shots.base[v], shots[name][v]);
      }
      for (const v of Object.keys(shots.base)) {
        row[`new-vs-new-full/${v}`] = diff(shots["new-full"][v], shots.new[v]);
        // (Where 16-bit vertices drew otherwise than 32-bit ones, brightened fourfold, on black.)
        const a = shots["new-full"][v].data;
        const b = shots.new[v].data;
        const d = new ImageData(960, 540);
        for (let i = 0; i < a.length; i += 4) {
          for (let c = 0; c < 3; c++) d.data[i + c] = Math.min(255, Math.abs(a[i + c] - b[i + c]) * 4);
          d.data[i + 3] = 255;
        }
        shots["half-vs-full-diff"] = { ...(shots["half-vs-full-diff"] ?? {}), [v]: d };
      }
      // (And the course's set with fewer variants against the course's set as made.)
      if (capped) for (const v of Object.keys(shots.base)) row[`course-${cappedName}-vs-course/${v}`] = diff(shots.course[v], shots[`course-${cappedName}`][v]);
      for (const [name, s] of Object.entries(shots)) for (const [v, img] of Object.entries(s)) await save(`pic-${course}-h${h.hole}-${v}-${name}.png`, await png(img));
      results.push(row);
      log(`hole ${h.hole}: ${JSON.stringify(row)}`);
    }
    courseSet?.dispose();
    cappedSet?.dispose();
    (window as unknown as { __bench: unknown }).__bench = results;
    await save(`pictures-${course}-${look}-${Date.now()}.json`, JSON.stringify(results, null, 1));
    log("done");
  }
}

/** The milliseconds between `from` and `to` that some JS was on the stack. */
function sampledTotal(trace: ProfilerTrace, from: number, to: number): number {
  const samples = trace.samples.filter((s) => s.timestamp >= from && s.timestamp <= to);
  let ms = 0;
  for (let i = 0; i < samples.length; i++) if (samples[i].stackId !== undefined) ms += (i + 1 < samples.length ? samples[i + 1].timestamp : to) - samples[i].timestamp;
  return ms;
}

/** The milliseconds each function was on the stack between `from` and `to` (its own and what it called), most first. */
function inclusive(trace: ProfilerTrace, from: number, to: number): [string, number][] {
  const total = new Map<string, number>();
  const samples = trace.samples.filter((s) => s.timestamp >= from && s.timestamp <= to);
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dt = (i + 1 < samples.length ? samples[i + 1].timestamp : to) - s.timestamp;
    const seen = new Set<string>();
    for (let id = s.stackId; id !== undefined; id = trace.stacks[id].parentId) {
      const f = trace.frames[trace.stacks[id].frameId];
      const name = f.name || "(anonymous)";
      if (seen.has(name)) continue;
      seen.add(name);
      total.set(name, (total.get(name) ?? 0) + dt);
    }
  }
  return [...total.entries()].sort((a, b) => b[1] - a[1]);
}

function summarize(names: string[]): string {
  const by = new Map<string, number>();
  for (const n of names) by.set(n, (by.get(n) ?? 0) + 1);
  return [...by.entries()].map(([n, c]) => (c > 1 ? `${n}×${c}` : n)).join(", ");
}

main().catch((err) => log(`failed: ${err instanceof Error ? err.stack : String(err)}`));
