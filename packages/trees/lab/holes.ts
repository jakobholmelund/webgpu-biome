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
//   mode=load          a course's set made as the game makes it, each way it can be (`steps=sync,async,keep,kept,
//                      on-page`): until made, ready and first drawn, the page's long tasks meanwhile, the longest
//                      wait between frames, and what the graphics card holds once it is let go (`prof=1`: sampled)
//   base=0.4.2         the base the pictures are held to: lab/holes/base-<version>, also not in git
//                      (git archive <commit> src | tar -x -C lab/holes/base-<version>, assets linked as above)
//   async=1            pictures: this library's trees made off the page too (`createTreesAsync`), in workers,
//                      kept between visits and taken from what was kept, and on the page; and the course's set
//                      (`most`, by default 4) by the base and by `createTreesAsync`, against each other
//   mode=heap          what the page's JavaScript holds (its heap and its ArrayBuffers, the garbage collected; read
//                      by tools/holes.mjs, which this mode needs): with nothing made, once a course's set is made as
//                      the game makes it (`createTreesAsync`, `most`, by default 4) and shows the first hole drawn
//                      from each view, after 17 hole changes (`changes=17`, every hole saved in turn), and once it is
//                      let go. `make=sync` (`createTrees`), `make=kept` (made twice, the second from what the first
//                      kept), `lib=base` (the base's)
//   mode=hold          a course's set made off the page (`createTreesAsync`, nothing kept), the page's thread held
//                      `hold=3000` ms from when it says its jobs are with the workers (`dealt`; the base, which does
//                      not say: from the turn after its grow jobs are handed out; `from=handed`: so too), as a host building
//                      its scene holds it (`steps=free,hold,...`: free, not held): how many variants the workers had
//                      grown by the time it was let go (by their own clocks), and how long until the trees were made
//                      (`trees=1000`: only the course's first so many trees; `workers=2`: so many workers;
//                      `cores=4`: the page told it has so many cores, so the library makes cores - 2 workers;
//                      `keep=1`: kept for the next visit, as the game makes it, the store emptied first; `keep=reload`:
//                      not emptied, so a step after the first is a second visit; `standin=1`: a stand-in asked for
//                      after the set, as the README has it, the hold from when both have said `dealt`)
//   mode=same          a set made each way it can be (`createTrees`, and `createTreesAsync` in workers, kept, taken
//                      from what was kept, on the page; `base=0.5.2`: and the base's, each way), every typed array
//                      it holds (geometry, textures, uniforms) compared byte for byte with `createTrees`'s, once its
//                      pictures are in (`ready`), before it is drawn: the course's set (`most`, default 4) and the
//                      first hole's alone; and one tree turned (`createTrees`), which must differ
//   mode=fallback      `createTreesAsync` where its workers fail (`case=throw`: no Worker can be made, `404`: its
//                      module is not there, `never`: it never says it loaded, waited out (30 s), `letgo`: the
//                      workers let go while it grows (`after=250` ms)): the page grows the trees instead, the same
//                      bytes as `createTrees`'s. A page of its own each (a page whose workers failed keeps none)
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
/** This library's trees made off the page too (`createTreesAsync`), in workers and kept between visits (`async=1`). */
const madeAsync = q.has("async");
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
  // (The base's copy is not in git: imported by a name typescript does not follow. `base=0.4.2`: that version's.)
  const basePath = `./holes/base-${q.get("base") ?? "0.2.4"}/src/index.ts`;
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

  /** Every typed array reachable from `root`, by the path it was first reached by, in a stable order. */
  const arrays = (root: unknown): Map<string, ArrayBufferView> => {
    const out = new Map<string, ArrayBufferView>();
    const seen = new Set<unknown>();
    const walk = (v: unknown, path: string, depth: number) => {
      if (!v || typeof v !== "object" || seen.has(v) || depth > 40) return;
      seen.add(v);
      if (ArrayBuffer.isView(v)) {
        out.set(path, v);
        return;
      }
      if (v instanceof ArrayBuffer || v instanceof THREE.WebGPURenderer || v instanceof THREE.Camera) return;
      if (Array.isArray(v)) {
        v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
        return;
      }
      if (v instanceof Map) {
        [...v.entries()].forEach(([k, x], i) => walk(x, `${path}<${typeof k === "object" ? i : String(k)}>`, depth + 1));
        return;
      }
      for (const k of Object.keys(v).sort()) {
        // (Ids and names three hands out as it makes things, and what it caches once something is drawn.)
        if (k === "parent" || k === "uuid" || k === "id" || k === "version" || k.startsWith("_")) continue;
        walk((v as Record<string, unknown>)[k], `${path}.${k}`, depth + 1);
      }
    };
    walk(root, "trees", 0);
    return out;
  };
  const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const compare = (a: Map<string, ArrayBufferView>, b: Map<string, ArrayBufferView>) => {
    let differ = 0;
    let missing = 0;
    const first: string[] = [];
    const bs = [...b.values()];
    const keys = [...a.keys()];
    // (By order found, not path: a path names three's own nodes' properties, the same either way.)
    if (a.size !== b.size) missing = Math.abs(a.size - b.size);
    keys.forEach((k, i) => {
      const x = bytes(a.get(k)!);
      const y = bs[i] ? bytes(bs[i]) : null;
      let same = !!y && x.length === y.length;
      for (let j = 0; same && j < x.length; j++) if (x[j] !== y![j]) same = false;
      if (!same) {
        differ++;
        if (first.length < 5) first.push(`${k} (${x.length} bytes vs ${y?.length ?? "none"})`);
      }
    });
    return { differ, missing, first };
  };
  if (mode === "time") await timeHoles(await loadLib(libName));
  else if (mode === "load") await load();
  else if (mode === "hold") await holdBench();
  else if (mode === "same") await same();
  else if (mode === "fallback") await fallback();
  else if (mode === "mask") await mask();
  else if (mode === "memory") await memory();
  else if (mode === "attrs") await attrs();
  else if (mode === "heap") await heap();
  else if (mode === "loadmem") await loadmem();
  else await pictures();

  /**
   * `mode=same`: every typed array a set holds, reached from it (its object, meshes, geometries, materials and
   * their nodes, textures), found in the same order each way it is made, and compared byte for byte.
   */
  async function same() {
    const now = await loadLib("new");
    const base = q.has("base") ? await loadLib("base") : null;
    const whole = courseOf(now);
    const sets: [string, TreesOptions][] = [
      ["course", { ...optionsFor(holes[0], whole.trees), variants: capped ?? { mostShapes: 4 } }],
      ["hole", optionsFor(holes[0])],
    ];
    for (const [setName, opts] of sets) {
      const made: [string, () => Promise<Trees>][] = [
        ["sync", async () => now.createTrees(opts)],
        ["async", () => now.createTreesAsync(opts, { cache: false })],
        ["keep", async () => (await now.clearStoredTrees(), now.createTreesAsync(opts))],
        ["kept", () => now.createTreesAsync(opts)],
        ["on-page", () => now.createTreesAsync(opts, { cache: false, workers: false })],
        // (A change it must see: one tree turned.)
        ["one-turned", async () => now.createTrees({ ...opts, trees: (opts.trees as NewLib.TreeInstance[]).map((t, i) => (i === 0 ? { ...t, yaw: (t.yaw ?? 0) + 0.5 } : t)) })],
        ...(base
          ? ([
              ["base-sync", async () => base.createTrees(opts)],
              ["base-async", () => base.createTreesAsync(opts, { cache: false })],
            ] as [string, () => Promise<Trees>][])
          : []),
      ];
      let ref: Map<string, ArrayBufferView> | null = null;
      for (const [way, make] of made) {
        now.clearTreeCaches();
        base?.clearTreeCaches();
        const set = await make();
        await set.ready;
        const got = arrays(set);
        const total = [...got.values()].reduce((n, a) => n + a.byteLength, 0);
        if (!ref) {
          ref = got;
          // (The palms' atlas among them, laid from its pictures: its first level, 2560 × 1024 texels.)
          const atlases = [...got.values()].filter((x) => x.byteLength === 2560 * 1024 * 4).length;
          log(`same ${setName} ${way}: ${got.size} arrays, ${(total / 1e6).toFixed(1)} MB, ${set.plan.variants.length} variants, ${atlases} palms' atlas level 0 (the reference)`);
        } else {
          const c = compare(ref, got);
          log(`same ${setName} ${way}: ${got.size} arrays, ${(total / 1e6).toFixed(1)} MB: ${c.differ === 0 && c.missing === 0 ? "identical" : `${c.differ} differ, ${c.missing} more or fewer: ${c.first.join("; ")}`}`);
        }
        // (The reference's arrays are kept; a later set's let go with it.)
        if (way !== "sync") set.dispose();
      }
    }
    log("done");
  }

  /** `mode=fallback`: the first hole's set (2 shapes a species) made by `createTreesAsync` with its workers failing. */
  async function fallback() {
    const lib = await loadLib("new");
    const which = q.get("case") ?? "throw";
    const opts: TreesOptions = { ...optionsFor(holes[0]), variants: capped ?? { mostShapes: 2 } };
    const ref = lib.createTrees(opts);
    await ref.ready;
    const want = arrays(ref);
    // (Its palms' pictures were laid in workers: let go, so the set below makes its own.)
    lib.clearTreeCaches();
    const PageWorker = globalThis.Worker;
    let made = 0;
    const failing: Record<string, typeof Worker> = {
      throw: class {
        constructor() {
          throw new Error("no workers here");
        }
      } as unknown as typeof Worker,
      "404": class extends PageWorker {
        constructor(_url: string | URL, o?: WorkerOptions) {
          super(new URL("./holes/out/no-such-worker.js", location.href), o);
          made++;
        }
      },
      never: class extends PageWorker {
        constructor(_url: string | URL, o?: WorkerOptions) {
          super(URL.createObjectURL(new Blob(["/* never says it loaded */"], { type: "text/javascript" })), o);
          made++;
        }
      },
      letgo: class extends PageWorker {
        constructor(url: string | URL, o?: WorkerOptions) {
          super(url, o);
          made++;
        }
      },
    };
    globalThis.Worker = failing[which];
    let told = 0;
    const t0 = performance.now();
    const making = lib.createTreesAsync(opts, { cache: false, progress: () => told++ });
    if (which === "letgo") setTimeout(() => lib.clearTreeCaches(), Number(q.get("after") ?? 250));
    const set = await making;
    await set.ready;
    const c = compare(want, arrays(set));
    log(`fallback ${which}: made in ${Math.round(performance.now() - t0)} ms, ${made} workers made, progress told ${told} of ${set.plan.variants.length}: ${c.differ === 0 && c.missing === 0 ? "identical to createTrees" : `${c.differ} arrays differ, ${c.missing} more or fewer: ${c.first.join("; ")}`}`);
    globalThis.Worker = PageWorker;
    set.dispose();
    ref.dispose();
    log("done");
  }

  /**
   * `mode=hold`: a course's set made by `createTreesAsync` (nothing kept, or `keep`: kept, none kept before), and the page's thread held for `hold` ms
   * from the turn after the first grow jobs are handed to a worker (`steps`: `hold`; `free` not held). Each worker's
   * answers carry when it made them (`at`, its clock) and how long it took (`ms`); a base's (0.5.2) carry neither,
   * so what it had dealt out before the hold is the most it can have grown in it. Each starts from nothing the page
   * keeps (`clearTreeCaches`: the workers made again).
   */
  async function holdBench() {
    const lib = await loadLib(libName);
    const whole = courseOf(lib);
    const cap = Number(q.get("trees") ?? 0);
    const trees = cap > 0 ? whole.trees.slice(0, cap) : whole.trees;
    const opts: TreesOptions = { ...optionsFor(holes[0], trees), variants: capped ?? { mostShapes: 4 } };
    const holdMs = Number(q.get("hold") ?? 3000);
    // (`cores=4`: the page told it has so many cores, as a phone with fewer: the library's workers are cores - 2.)
    if (q.has("cores")) Object.defineProperty(navigator, "hardwareConcurrency", { get: () => Number(q.get("cores")) });
    const steps = (q.get("steps") ?? "free,hold,free,hold").split(",");
    type Answer = { at: number; ms: number; delivered: number; grow: boolean; atlas: boolean; id: number; by: number };
    let answers: Answer[] = [];
    /** Grow jobs handed to workers: when, and each one's size (by id, the new pool's; the base's has none). */
    let handed: { t: number; n: number }[] = [];
    const sizes = new Map<number, NewLib.TreeSize & { species: string }>();
    let onHanded: (() => void) | null = null;
    /** The palms' atlas this step, hashed (`atlashash=1`): FNV-1a over every level's texels, and its cells' means. */
    let atlasHash: string | null = null;
    const hashLevels = (m: { levels: { data: Uint8Array }[]; means: number[][] }): string => {
      let h = 0x811c9dc5;
      for (const l of m.levels) for (let i = 0; i < l.data.length; i++) h = Math.imul(h ^ l.data[i], 0x01000193);
      return `${(h >>> 0).toString(16)}/${m.levels.length}/${JSON.stringify(m.means)}`;
    };
    /** The library's workers alive, and the most alive at once this step (its pool's size, as a host sees it). */
    const treeWorkers = new Set<Worker>();
    let mostAlive = 0;
    const PageWorker = globalThis.Worker;
    globalThis.Worker = class extends PageWorker {
      constructor(url: string | URL, o?: WorkerOptions) {
        super(url, o);
        if (o?.name === "webgpu-trees") {
          treeWorkers.add(this);
          mostAlive = Math.max(mostAlive, treeWorkers.size);
        }
        this.addEventListener("message", (e: MessageEvent) => {
          const d = e.data as { id?: number; at?: number; ms?: number; by?: number; value?: { grown?: unknown; levels?: unknown } };
          if (typeof d?.id !== "number") return;
          // (`atlashash=1`: the palms' atlas, every level, hashed as its worker hands it over, before it is used.)
          if (q.has("atlashash") && d.value?.levels) atlasHash = hashLevels(d.value as unknown as { levels: { data: Uint8Array }[]; means: number[][] });
          answers.push({ id: d.id, at: d.at !== undefined ? d.at - performance.timeOrigin : NaN, ms: d.ms ?? NaN, delivered: performance.now(), grow: !!d.value?.grown, atlas: !!d.value?.levels, by: d.by ?? 0 });
        });
      }
      terminate(): void {
        treeWorkers.delete(this);
        super.terminate();
      }
      postMessage(m: unknown, t?: Transferable[] | StructuredSerializeOptions): void {
        const d = m as { jobs?: { id: number; job: { kind: string; args?: { size: NewLib.TreeSize; species: { name?: string } } } }[]; job?: { kind: string } };
        const grows = d?.jobs ? d.jobs.filter((j) => j.job.kind === "grow") : [];
        for (const j of grows) sizes.set(j.id, { ...j.job.args!.size, species: j.job.args!.species.name ?? "?" });
        const n = grows.length + (d?.job?.kind === "grow" ? 1 : 0);
        if (n > 0) {
          handed.push({ t: performance.now(), n });
          onHanded?.();
        }
        super.postMessage(m, t as Transferable[]);
      }
    };
    log(`hold: ${trees.length} trees, ${JSON.stringify(opts.variants)}, hold ${holdMs} ms, steps ${steps.join(",")}, lib ${libName}, workers ${q.get("workers") ?? "default"}, cores ${navigator.hardwareConcurrency}`);
    const rows: Record<string, unknown>[] = [];
    for (const step of steps) {
      lib.clearTreeCaches();
      // (`keep=reload`: what the step before kept is left, as a second visit finds it.)
      if (q.has("keep") && q.get("keep") !== "reload") await lib.clearStoredTrees();
      await nextFrame();
      await new Promise((r) => setTimeout(r, 800));
      answers = [];
      mostAlive = treeWorkers.size;
      atlasHash = null;
      handed = [];
      sizes.clear();
      // (The turn after the grow jobs are first handed out: held there, or only marked.)
      let from = NaN;
      let released = NaN;
      let dealtAt = NaN;
      const holdNow = () => {
        from = performance.now();
        if (step === "hold") {
          while (performance.now() - from < holdMs) {
            // (The page's thread held, as a host building its scene holds it.)
          }
        }
        released = performance.now();
      };
      // (The new library says when its jobs are with the workers (`dealt`): held from right there, in that turn.
      // The base says nothing: held in the turn after the grow jobs are first handed out.)
      const fromDealt = libName !== "base" && q.get("from") !== "handed";
      onHanded = fromDealt
        ? null
        : () => {
            onHanded = null;
            setTimeout(holdNow, 0);
          };
      // (With a stand-in, held once both have said so, as a host would.)
      let toldLeft = q.has("standin") ? 2 : 1;
      const t0 = performance.now();
      const make = {
        cache: q.has("keep"),
        ...(q.has("workers") ? { workers: Number(q.get("workers")) } : {}),
        ...(fromDealt
          ? {
              dealt: () => {
                if (--toldLeft > 0) return;
                dealtAt = performance.now();
                holdNow();
              },
            }
          : {}),
      };
      // (`standin=1`: a stand-in asked for after the set, as the README has it, and waited on with it.)
      const making = lib.createTreesAsync(opts, make);
      const standIn = q.has("standin") ? await lib.createTreesStandIn(opts, { cache: make.cache, ...(make.workers !== undefined ? { workers: make.workers } : {}), ...(make.dealt ? { dealt: make.dealt } : {}) }) : null;
      const set = await making;
      const made = performance.now();
      standIn?.dispose();
      const until = step === "hold" ? released : from + holdMs;
      const grows = answers.filter((a) => a.grow);
      const lastDelivered = Math.max(...grows.map((a) => a.delivered));
      const handedBefore = handed.filter((h) => h.t <= from).reduce((n, h) => n + h.n, 0);
      const row = {
        step,
        variants: set.plan.variants.length,
        grownInWorkers: grows.length,
        handedBeforeHold: handedBefore,
        // (By their own clocks: what the workers had made by the time the page was let go, or would have been.)
        grownByThen: grows.length === 0 ? 0 : grows.every((a) => Number.isFinite(a.at)) ? grows.filter((a) => a.at <= until).length : `<= ${handedBefore}`,
        handedMs: Math.round(handed[0]?.t - t0),
        dealtMs: Math.round(dealtAt - t0),
        heldMs: Math.round(released - from),
        lastGrownMs: grows.every((a) => Number.isFinite(a.at)) ? Math.round(Math.max(...grows.map((a) => a.at)) - t0) : null,
        lastHeardMs: Math.round(lastDelivered - t0),
        madeMs: Math.round(made - t0),
        puttingTogetherMs: Math.round(made - lastDelivered),
        workerMsSum: Math.round(grows.reduce((s, a) => s + (Number.isFinite(a.ms) ? a.ms : 0), 0)),
        // (The palms' atlas: when it was made, by its worker's clock, and when the page heard it.)
        atlasMadeMs: (() => {
          const a = answers.find((x) => x.atlas);
          return a && Number.isFinite(a.at) ? Math.round(a.at - t0) : null;
        })(),
        atlasHeardMs: (() => {
          const a = answers.find((x) => x.atlas);
          return a ? Math.round(a.delivered - t0) : null;
        })(),
        // (How long its job took in its worker, from when it was begun: a look in the store first, where kept.)
        atlasJobMs: (() => {
          const a = answers.find((x) => x.atlas);
          return a && Number.isFinite(a.ms) ? Math.round(a.ms) : null;
        })(),
        releasedMs: Number.isFinite(released) ? Math.round(released - t0) : null,
        ...(q.has("atlashash") ? { atlasHash } : {}),
        workersMostAlive: mostAlive,
        workersAnswering: new Set(answers.map((a) => a.by)).size,
      };
      rows.push(row);
      log(`hold ${JSON.stringify(row)}`);
      if (q.has("answers")) {
        // (Each worker's answers, grown (g) or other (o), in ms from the hold's start by its own clock.)
        const workers = [...new Set(answers.map((a) => a.by))];
        for (const [k, w] of workers.entries()) log(`hold answers of worker ${k}: ${answers.filter((a) => a.by === w).sort((a, b) => a.at - b.at).map((a) => `${a.grow ? "g" : "o"}${Math.round(a.at - from)}`).join(" ")}`);
      }
      if (q.has("costs") && sizes.size > 0) {
        const pairs = grows.filter((a) => sizes.has(a.id)).map((a) => ({ ms: a.ms, ...sizes.get(a.id)! }));
        const corr = (f: (p: (typeof pairs)[number]) => number) => {
          const xs = pairs.map(f);
          const ys = pairs.map((p) => p.ms);
          const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
          const my = ys.reduce((a, b) => a + b, 0) / ys.length;
          let sxy = 0;
          let sxx = 0;
          let syy = 0;
          for (let i = 0; i < xs.length; i++) {
            sxy += (xs[i] - mx) * (ys[i] - my);
            sxx += (xs[i] - mx) ** 2;
            syy += (ys[i] - my) ** 2;
          }
          return Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100;
        };
        log(`hold costs: r(h*r^2) ${corr((p) => p.height * p.crownRadius ** 2)}, r(h) ${corr((p) => p.height)}, r(r^2) ${corr((p) => p.crownRadius ** 2)}, r(h*r) ${corr((p) => p.height * p.crownRadius)}, r((h-base)*r^2) ${corr((p) => (p.height - p.crownBase) * p.crownRadius ** 2)}`);
        const ms = pairs.map((p) => p.ms).sort((a, b) => a - b);
        log(`hold job ms: min ${Math.round(ms[0])}, median ${Math.round(ms[ms.length >> 1])}, max ${Math.round(ms[ms.length - 1])}; ${pairs.sort((a, b) => b.ms - a.ms).slice(0, 12).map((p) => `${p.species} ${p.height.toFixed(0)}x${p.crownRadius.toFixed(1)} ${Math.round(p.ms)}`).join(", ")}`);
      }
      set.dispose();
    }
    globalThis.Worker = PageWorker;
    (window as unknown as { __bench: unknown }).__bench = rows;
    await save(`hold-${course}-${libName}-${Date.now()}.json`, JSON.stringify(rows, null, 1));
    log("done");
  }

  /**
   * A course's set of trees made as the game makes it on a course's first hole (`most`, default 4 shapes a
   * species), each way it can be made (`steps`, in order): `sync` (`createTrees`), `async` (`createTreesAsync`,
   * grown in workers, nothing kept), `on-page` (`createTreesAsync` without workers), `keep` (in workers, kept for
   * the next visit, the store emptied first) and `kept` (the next visit: from what was kept). For each: how long
   * until the trees were made, until their pictures were in (`ready`), and until their first frame was drawn, and
   * the page's long tasks over that time (the longest, and all of them told): what a loading card stalls for.
   * Each starts from nothing the page keeps (`clearTreeCaches`).
   */
  async function load() {
    const lib = await loadLib(libName);
    const whole = courseOf(lib);
    const opts: TreesOptions = { ...optionsFor(holes[0], whole.trees), variants: capped ?? { mostShapes: 4 } };
    const steps = (q.get("steps") ?? "sync,async,keep,kept").split(",");
    // (How many workers the page made: the trees' must be among them, or they were grown on the page.)
    let workersMade = 0;
    const PageWorker = globalThis.Worker;
    globalThis.Worker = class extends PageWorker {
      constructor(url: string | URL, o?: WorkerOptions) {
        super(url, o);
        workersMade++;
      }
    };
    const long: { start: number; duration: number }[] = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) long.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: "longtask" });
    look_at(views(holes[0]).high);
    const results: Record<string, unknown>[] = [];
    log(`load: ${whole.trees.length} trees, ${JSON.stringify(opts.variants)}, steps ${steps.join(",")}`);
    for (const step of steps) {
      lib.clearTreeCaches();
      if (step === "keep") await lib.clearStoredTrees();
      await nextFrame();
      await new Promise((r) => setTimeout(r, 500));
      const workersBefore = workersMade;
      const heldBefore = { ...renderer.info.memory };
      let grown = 0;
      const progress = (done: number) => (grown = done);
      // (Frames the page drew meanwhile: the longest wait between two is what a loading card stalls for.)
      let beat = performance.now();
      let longestGap = 0;
      let beating = true;
      const heart = (now: number) => {
        longestGap = Math.max(longestGap, now - beat);
        beat = now;
        if (beating) requestAnimationFrame(heart);
      };
      requestAnimationFrame(heart);
      const profiler = q.get("prof") === "1" && typeof Profiler !== "undefined" ? new Profiler({ sampleInterval: 1, maxBufferSize: 1_000_000 }) : null;
      const t0 = performance.now();
      const trees =
        step === "sync"
          ? lib.createTrees(opts)
          : await lib.createTreesAsync(opts, step === "async" ? { cache: false, progress } : step === "on-page" ? { cache: false, workers: false, progress } : { progress });
      const made = performance.now();
      if (profiler) {
        const trace = await profiler.stop();
        log(`${step}: ${inclusive(trace, t0, made).slice(0, 45).map(([n, ms]) => `${n} ${Math.round(ms)}`).join(", ")}`);
      }
      await trees.ready;
      const ready = performance.now();
      scene.add(trees.object);
      trees.showTrees(whole.idsOf(holes[0]));
      frame(trees);
      await nextFrame();
      const drawn = performance.now();
      beating = false;
      // (Long tasks are told a little after they end.)
      await new Promise((r) => setTimeout(r, 300));
      // (The long tasks up to the first frame; one under way when it began counts too.)
      const mine = long.filter((e) => e.start + e.duration >= t0 && e.start <= drawn);
      const row = {
        step,
        variants: trees.plan.variants.length,
        grown,
        workers: workersMade - workersBefore,
        madeMs: Math.round(made - t0),
        readyMs: Math.round(ready - t0),
        firstFrameMs: Math.round(drawn - t0),
        longestTaskMs: Math.round(Math.max(0, ...mine.map((e) => e.duration))),
        // (While the trees were made, apart from their first frame's (its shaders built): the library's own.)
        longestWhileMakingMs: Math.round(Math.max(0, ...mine.filter((e) => e.start < made).map((e) => Math.min(e.start + e.duration, made) - Math.max(e.start, t0)))),
        longTasks: mine.length,
        longTasksMs: Math.round(mine.reduce((sum, e) => sum + e.duration, 0)),
        longestFrameGapMs: Math.round(longestGap),
      };
      results.push(row);
      log(`load ${JSON.stringify(row)}`);
      scene.remove(trees.object);
      trees.dispose();
      // (What the graphics card holds once they are let go: as it held before them, or they leak.)
      await nextFrame();
      renderer.render(scene, camera);
      const heldAfter = renderer.info.memory;
      log(`load ${step}: held before ${heldBefore.geometries} geometries, ${heldBefore.textures} textures; after dispose ${heldAfter.geometries}, ${heldAfter.textures}`);
      long.length = 0;
    }
    (window as unknown as { __bench: unknown }).__bench = results;
    await save(`load-${course}-${look}-${Date.now()}.json`, JSON.stringify(results, null, 1));
    log("done");
  }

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

  /**
   * What the page's JavaScript holds, garbage collected (tools/holes.mjs answers each mark): with nothing made, a
   * course's set made as the game makes it and drawn on its first hole, after hole changes, and let go.
   */
  /**
   * `mode=loadmem`: one load of a course's set as the game makes it (`createTreesAsync`, kept between visits, `workers`
   * (default 4) at work, `most` (default 4) shapes a species), on a page of its own: `step=first` with the store
   * emptied first (the trees grown), `step=kept` with what the step before kept (a reload). Run by tools/loadmem.mjs,
   * which notes every typed array and ArrayBuffer of 1 MB or more the page makes during the load (its stack, and
   * whether it is alive once the garbage is collected) and reads the tab's and the graphics process's `footprint`
   * meanwhile. `hash=1`: instead, each mesh's attributes and index hashed (SHA-256) once the set is `ready`, before it
   * is drawn (once drawn, the page lets go of them), and the textures' arrays too: a version's trees against another's.
   */
  async function loadmem() {
    const lib = await loadLib(libName);
    const whole = courseOf(lib);
    const opts: TreesOptions = { ...optionsFor(holes[0], whole.trees), variants: capped ?? { mostShapes: 4 } };
    const step = q.get("step") ?? "first";
    const workers = Number(q.get("workers") ?? 4);
    const rec = window as unknown as { __rec?: boolean; __allocSummary?: () => unknown };
    if (step === "first") await lib.clearStoredTrees();
    for (let i = 0; i < 6; i++) {
      await nextFrame();
      renderer.render(scene, camera);
    }
    await new Promise((r) => setTimeout(r, 1000));
    console.log("loadmem start");
    rec.__rec = true;
    const t0 = performance.now();
    let dealtAt = NaN;
    const set = await lib.createTreesAsync(opts, {
      workers,
      dealt: () => {
        dealtAt = performance.now() - t0;
        console.log("loadmem dealt");
      },
    });
    const madeAt = performance.now() - t0;
    console.log("loadmem made");
    await set.ready;
    if (q.has("hash")) {
      rec.__rec = false;
      const hex = async (a: ArrayBufferView) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice()))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
      const out: Record<string, string> = {};
      const names = new Map<string, number>();
      const meshes: THREE.Mesh[] = [];
      set.object.traverse((o) => {
        if ((o as THREE.Mesh).geometry) meshes.push(o as THREE.Mesh);
      });
      for (const m of meshes) {
        const g = m.geometry as THREE.BufferGeometry;
        const n = names.get(m.name) ?? 0;
        names.set(m.name, n + 1);
        const kind = `${m.name}#${n}`;
        const all: [string, THREE.BufferAttribute][] = Object.entries(g.attributes) as [string, THREE.BufferAttribute][];
        if (g.index) all.push(["(index)", g.index]);
        for (const [name, a] of all) out[`${kind} ${name} ${(a.array as ArrayBufferView).constructor.name}×${a.itemSize}`] = await hex(a.array as ArrayBufferView);
      }
      const geometry = Object.keys(out).length;
      // (Every other array the set holds: its textures' (but the far trees' two, drawn on the card) and uniforms.)
      let k = 0;
      for (const [path, a] of arrays(set)) if (!/geometry/.test(path)) out[`other ${k++} ${path.replace(/<\d+>|\[\d+\]/g, "")} ${a.constructor.name}`] = await hex(a);
      let all = "";
      for (const v of Object.values(out)) all += v;
      log(`loadmem hash ${step} ${look}: ${geometry} geometry arrays, ${Object.keys(out).length - geometry} others, all ${await hex(new TextEncoder().encode(all))}, made ${madeAt.toFixed(0)} ms`);
      await save(`loadmem-hash-${course}-${look}-${step}-${q.get("tag") ?? "x"}.json`, JSON.stringify(out, null, 1));
      set.dispose();
      log("done");
      return;
    }
    scene.add(set.object);
    look_at(views(holes[0]).high);
    for (let i = 0; i < 30; i++) {
      await nextFrame();
      frame(set);
    }
    const drawnAt = performance.now() - t0;
    rec.__rec = false;
    console.log("loadmem end");
    // (The workers let go once idle, and the footprint left to settle.)
    await new Promise((r) => setTimeout(r, 4000));
    await new Promise<unknown>((r) => {
      (window as unknown as { __heapAck: (u: unknown) => void }).__heapAck = r;
      console.log("heap? end");
    });
    log(`loadmem ${step} ${look}: dealt ${dealtAt.toFixed(0)} ms, made ${madeAt.toFixed(0)} ms, drawn ${drawnAt.toFixed(0)} ms, ${set.plan.variants.length} variants`);
    if (rec.__allocSummary) log(`loadmem allocs ${JSON.stringify(rec.__allocSummary())}`);
    scene.remove(set.object);
    set.dispose();
    log("done");
  }

  async function heap() {
    const lib = await loadLib(libName);
    const make = q.get("make") ?? "async";
    const changes = Number(q.get("changes") ?? 17);
    const rows: Record<string, unknown>[] = [];
    let empty = 0;
    const mark = async (label: string) => {
      const use = await new Promise<{ usedSize: number; backingStorageSize: number }>((r) => {
        (window as unknown as { __heapAck: (u: unknown) => void }).__heapAck = r as (u: unknown) => void;
        console.log(`heap? ${label}`);
      });
      const mb = (n: number) => +(n / 2 ** 20).toFixed(1);
      const total = use.usedSize + use.backingStorageSize;
      if (!rows.length) empty = total;
      const row = { mark: label, heapMB: mb(use.usedSize), buffersMB: mb(use.backingStorageSize), totalMB: mb(total), overEmptyMB: mb(total - empty), geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
      rows.push(row);
      log(`heap ${JSON.stringify(row)}`);
    };
    const drawViews = async (trees: Trees, h: Hole, n: number) => {
      for (const v of Object.values(views(h))) {
        look_at(v);
        for (let i = 0; i < n; i++) {
          await nextFrame();
          frame(trees);
        }
      }
    };
    for (let i = 0; i < 6; i++) {
      await nextFrame();
      renderer.render(scene, camera);
    }
    await mark("empty");
    const whole = courseOf(lib);
    const opts: TreesOptions = { ...optionsFor(holes[0], whole.trees), variants: capped ?? { mostShapes: 4 } };
    if (make === "kept") {
      // (The first visit's, which keeps what it grew, let go: the measured set is the second's, from what was kept.)
      await lib.clearStoredTrees();
      // (Each set in a function of its own: an async function's locals live as long as it does, disposed or not.)
      await (async () => {
        const first = await lib.createTreesAsync(opts);
        await first.ready;
        first.dispose();
      })();
      lib.clearTreeCaches();
    }
    const course = allHoles.length ? allHoles : holes;
    await (async () => {
      const trees = make === "sync" ? lib.createTrees(opts) : await lib.createTreesAsync(opts, make === "kept" ? {} : { cache: false });
      await trees.ready;
      scene.add(trees.object);
      trees.showTrees(whole.idsOf(holes[0]));
      await drawViews(trees, holes[0], 20);
      await mark("first load");
      const start = course.findIndex((h) => h.hole === holes[0].hole);
      for (let c = 1; c <= changes; c++) {
        const h = course[(start + c) % course.length];
        trees.showTrees(whole.idsOf(h));
        await drawViews(trees, h, 8);
        if ((c === 1 || c === 8) && c < changes) await mark(`after ${c} hole change${c > 1 ? "s" : ""}`);
      }
      await mark(`after ${changes} hole changes`);
      scene.remove(trees.object);
      trees.dispose();
    })();
    for (let i = 0; i < 6; i++) {
      await nextFrame();
      renderer.render(scene, camera);
    }
    await mark("disposed");
    lib.clearTreeCaches();
    await mark("caches cleared");
    (window as unknown as { __bench: unknown }).__bench = rows;
    await save(`heap-${course[0]?.course ?? "course"}-${libName}-${make}-${Date.now()}.json`, JSON.stringify(rows, null, 1));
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
    let baseCourse: Trees | null = null;
    let asyncCourse: Trees | null = null;
    for (const h of holes) {
      const opts = optionsFor(h);
      // (One tree turned a little, the one the low view looks at: the change the comparison must see.)
      const turned = middleOf(h);
      const moved: TreesOptions = { ...opts, trees: (opts.trees as NewLib.TreeInstance[]).map((t, i) => (i === turned ? { ...t, yaw: (t.yaw ?? 0) + 0.6 } : t)) };
      const shots: Record<string, Record<string, ImageData>> = {};
      const run = async (name: string, make: () => Trees | Promise<Trees>) => {
        const trees = await make();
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
      // (`async=1`: made off the page (`createTreesAsync`): grown in workers; and kept between visits, made twice,
      // the second time from what the first kept.)
      if (madeAsync) {
        await run("async", () => now.createTreesAsync(opts, { cache: false }));
        await now.clearStoredTrees();
        await run("async-keep", () => now.createTreesAsync(opts));
        now.clearTreeCaches();
        await run("async-kept", () => now.createTreesAsync(opts));
        await run("async-on-page", () => now.createTreesAsync(opts, { cache: false, workers: false }));
      }
      // (And the course's set of trees showing this hole, made once for all of them.)
      if (!quick && !madeAsync) courseSet ??= now.createTrees(optionsFor(h, whole.trees));
      if (courseSet) {
        courseSet.showTrees(whole.idsOf(h));
        shots.course = await draw(courseSet, h);
      }
      // (`async=1`: the course's set as the game makes it, by the base and made off the page by this library, each
      // showing this hole: the comparison the game's first hole needs.)
      if (madeAsync) {
        const courseOpts = { ...optionsFor(h, whole.trees), variants: capped ?? { mostShapes: 4 } };
        baseCourse ??= base.createTrees(courseOpts);
        baseCourse.showTrees(whole.idsOf(h));
        shots["base-course"] = await draw(baseCourse, h);
        asyncCourse ??= await now.createTreesAsync(courseOpts, { cache: false });
        asyncCourse.showTrees(whole.idsOf(h));
        shots["async-course"] = await draw(asyncCourse, h);
      }
      if (capped) {
        cappedSet ??= madeAsync ? await now.createTreesAsync({ ...optionsFor(h, whole.trees), variants: capped }, { cache: false }) : now.createTrees({ ...optionsFor(h, whole.trees), variants: capped });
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
      if (madeAsync) for (const v of Object.keys(shots.base)) row[`async-course-vs-base-course/${v}`] = diff(shots["base-course"][v], shots["async-course"][v]);
      if (capped) for (const v of Object.keys(shots.base)) row[`course-${cappedName}-vs-course/${v}`] = diff(shots.course[v], shots[`course-${cappedName}`][v]);
      for (const [name, s] of Object.entries(shots)) for (const [v, img] of Object.entries(s)) await save(`pic-${course}-h${h.hole}-${v}-${name}.png`, await png(img));
      results.push(row);
      log(`hole ${h.hole}: ${JSON.stringify(row)}`);
    }
    courseSet?.dispose();
    cappedSet?.dispose();
    baseCourse?.dispose();
    asyncCourse?.dispose();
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
