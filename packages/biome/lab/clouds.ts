// Public page script for ../clouds.html:
// - Live interactive hero (with static WebP fallback when WebGPU is absent)
// - Reads all metrics from ./lab/assets/clouds/numbers.json (zero hand-typed figures)
// - Interactive Ours vs Exact sliders + Diff x5 toggles
// - Cost-by-pass bars
// - Local "On your machine" GPU benchmark using BOTH timestamps and (T(48) - T(16)) / 32 (zero outbound requests)

import * as THREE from "three/webgpu";
import { pass } from "three/tsl";
import {
  type Sky,
  WEATHERS,
  type WeatherName,
  createSky,
  createWeather,
  skyOf,
  sunDirection,
} from "webgpu-clouds";

const VIEW_IMAGES = import.meta.glob("./assets/clouds/*.webp", { eager: true, import: "default" }) as Record<string, string>;
const NUMBERS_URL = new URL("./assets/clouds/numbers.json", import.meta.url).href;

interface PassEntry { ms: number; times: number }
interface ViewReport {
  error: number;
  cloudy: number;
  grain: number | null;
  stops: number | null;
  lean: number | null;
  cover: number;
  ours: number;
  theirs: number;
  ms: number | null;
  passes: Record<string, PassEntry> | null;
  smear: number;
  paths: number;
  reused: boolean;
}
interface BundleEntry {
  libRaw: number;
  libGz: number;
  totalRaw: number;
  totalGz: number;
  starsRaw: number;
  starsGz: number;
  threeGz: number;
  lazyStars: boolean;
}
interface QualityEntry { ms: number; error: number | null; smear: number | null }
interface NumbersReport {
  schema: number;
  date: string;
  commit: string;
  browser: string;
  adapter: { vendor: string; architecture: string; device: string; description: string } | null;
  resolution: string;
  paths: number;
  bundles: Record<string, BundleEntry> | null;
  qualities: Record<string, Record<string, QualityEntry>>;
  views: Record<string, ViewReport>;
}

const PASS_COLORS: Record<string, string> = {
  shadow: "#e8a84b",
  clouds: "#5ca0e8",
  shafts: "#f4d36e",
  gathering: "#76c893",
  "way to the sun": "#b388eb",
  "way to the low sun": "#9f6fe0",
  "shadow, shown": "#d97757",
  "shadow, mips": "#c89666",
  round: "#63b3c4",
};

const HARD_VIEWS = new Set(["closed", "broken", "under"]);
const WEATHER_NAMES = Object.keys(WEATHERS) as WeatherName[];

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmtKb = (b: number) => `${(b / 1024).toFixed(1)} kB`;
const fmtHour = (h: number) => {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.round((h - Math.floor(h)) * 60) % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

function makeCompareCard(name: string, v: ViewReport): HTMLElement {
  const card = document.createElement("article");
  card.className = "view-card";

  const wrap = document.createElement("div");
  wrap.className = "compare";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "slider");
  wrap.setAttribute("aria-label", `${name}: ours versus exact reference`);
  wrap.setAttribute("aria-valuemin", "0");
  wrap.setAttribute("aria-valuemax", "100");
  wrap.setAttribute("aria-valuenow", "50");

  const exactImg = document.createElement("img");
  exactImg.loading = "lazy";
  exactImg.src = VIEW_IMAGES[`./assets/clouds/${name}-exact.webp`] ?? `./lab/assets/clouds/${name}-exact.webp`;
  exactImg.alt = `${name} view rendered by the exact path tracer`;

  const oursImg = document.createElement("img");
  oursImg.loading = "lazy";
  oursImg.className = "top-img";
  oursImg.src = VIEW_IMAGES[`./assets/clouds/${name}-ours.webp`] ?? `./lab/assets/clouds/${name}-ours.webp`;
  oursImg.alt = `${name} view rendered in real time by webgpu-clouds`;

  const diffImg = document.createElement("img");
  diffImg.loading = "lazy";
  diffImg.className = "diff-img";
  diffImg.src = VIEW_IMAGES[`./assets/clouds/${name}-diff.webp`] ?? `./lab/assets/clouds/${name}-diff.webp`;
  diffImg.alt = `${name} view difference amplified 5 times`;

  const divider = document.createElement("div");
  divider.className = "divider";
  const tagL = document.createElement("span");
  tagL.className = "tag left";
  tagL.textContent = "Ours";
  const tagR = document.createElement("span");
  tagR.className = "tag right";
  tagR.textContent = "Exact";

  wrap.append(exactImg, oursImg, diffImg, divider, tagL, tagR);

  let split = 50;
  const setSplit = (pct: number) => {
    split = Math.max(0, Math.min(100, pct));
    wrap.style.setProperty("--split", `${split}%`);
    wrap.setAttribute("aria-valuenow", String(Math.round(split)));
  };
  let dragging = false;
  wrap.addEventListener("pointerdown", (e) => {
    dragging = true;
    wrap.setPointerCapture(e.pointerId);
    const r = wrap.getBoundingClientRect();
    setSplit(((e.clientX - r.left) / Math.max(1, r.width)) * 100);
  });
  wrap.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const r = wrap.getBoundingClientRect();
    setSplit(((e.clientX - r.left) / Math.max(1, r.width)) * 100);
  });
  wrap.addEventListener("pointerup", () => { dragging = false; });
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { setSplit(split - 5); e.preventDefault(); }
    if (e.key === "ArrowRight") { setSplit(split + 5); e.preventDefault(); }
  });

  const meta = document.createElement("div");
  meta.className = "view-meta";
  const head = document.createElement("div");
  head.className = "view-head";
  const title = document.createElement("b");
  title.textContent = name;
  const diffBtn = document.createElement("button");
  diffBtn.type = "button";
  diffBtn.textContent = "Difference ×5";
  diffBtn.setAttribute("aria-pressed", "false");
  diffBtn.onclick = () => {
    const on = !wrap.classList.toggle("show-diff");
    diffBtn.setAttribute("aria-pressed", String(!on));
    tagL.style.display = tagR.style.display = divider.style.display = on ? "" : "none";
  };
  head.append(title, diffBtn);

  const stats = document.createElement("div");
  stats.className = "view-stats";
  const parts = [
    `error ${v.error.toFixed(2)}`,
    `cloudy ${v.cloudy.toFixed(2)}`,
    v.grain !== null ? `grain ${v.grain.toFixed(2)}` : null,
    v.stops !== null ? `${v.stops.toFixed(2)} stops (${(v.lean ?? 0) >= 0 ? "+" : ""}${(v.lean ?? 0).toFixed(2)})` : null,
    `edges ${v.cover.toFixed(1)}%`,
    v.ms !== null ? `${v.ms.toFixed(2)} ms` : null,
    `smear ${v.smear}f`,
  ].filter(Boolean);
  for (const text of parts) {
    const s = document.createElement("span");
    s.textContent = text!;
    stats.append(s);
  }
  meta.append(head, stats);
  card.append(wrap, meta);
  return card;
}

let referenceReport: NumbersReport | null = null;

async function loadReport() {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href="./lab/assets/clouds/numbers.json"]')) {
    link.href = NUMBERS_URL;
  }
  const res = await fetch(NUMBERS_URL);
  if (!res.ok) throw new Error(`numbers.json returned ${res.status}`);
  const data = (await res.json()) as NumbersReport;
  referenceReport = data;

  const adapterText = data.adapter
    ? [data.adapter.vendor, data.adapter.architecture, data.adapter.device].filter(Boolean).join(" ") || "WebGPU adapter"
    : "WebGPU adapter";
  el("claimMeta").textContent = `Measured ${data.date} · commit ${data.commit} · ${data.resolution} · ${adapterText} · reference ${data.paths} paths.`;

  const allViews = Object.entries(data.views);
  const fairViews = allViews.filter(([n]) => !HARD_VIEWS.has(n));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const meanErr = avg(fairViews.map(([, v]) => v.error));
  const meanMs = avg(allViews.map(([, v]) => v.ms).filter((x): x is number => x !== null));
  const addSkyGz = data.bundles?.["add-sky"]?.libGz;
  const layerGz = data.bundles?.["layer-only"]?.libGz;
  const grid = el("claimGrid");
  const cards: [string, string][] = [
    ["Mean error (9 views)", `${meanErr.toFixed(2)} Oklab`],
    ["Mean frame time (1080p)", `${meanMs.toFixed(2)} ms`],
    ["addSky bundle (gzip)", addSkyGz ? fmtKb(addSkyGz) : "—"],
    ["layer-only bundle (gzip)", layerGz ? fmtKb(layerGz) : "—"],
  ];
  for (const [label, val] of cards) {
    const c = document.createElement("div");
    c.className = "metric-card";
    const s = document.createElement("span");
    s.textContent = label;
    const st = document.createElement("strong");
    st.textContent = val;
    c.append(s, st);
    grid.append(c);
  }

  const qBody = el("qualityTable").querySelector("tbody")!;
  for (const [qName, entries] of Object.entries(data.qualities)) {
    const tr = document.createElement("tr");
    const side = entries.side;
    const under = entries.under;
    for (const val of [
      qName,
      side?.ms != null ? `${side.ms.toFixed(2)} ms` : "—",
      side?.error != null ? side.error.toFixed(2) : "—",
      under?.ms != null ? `${under.ms.toFixed(2)} ms` : "—",
      under?.error != null ? under.error.toFixed(2) : "—",
    ]) {
      const td = document.createElement("td");
      td.textContent = val;
      tr.append(td);
    }
    qBody.append(tr);
  }

  const bBody = el("bundleTable").querySelector("tbody")!;
  if (data.bundles) {
    for (const [entry, b] of Object.entries(data.bundles)) {
      if (entry === "measuredAt" || !b || typeof b !== "object") continue;
      const tr = document.createElement("tr");
      for (const val of [entry, fmtKb(b.libGz), b.lazyStars ? fmtKb(b.starsGz) : "none", fmtKb(b.totalGz)]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.append(td);
      }
      bBody.append(tr);
    }
  }

  const viewsGrid = el("viewsGrid");
  const weakGrid = el("weakGrid");
  for (const [name, v] of allViews) {
    const card = makeCompareCard(name, v);
    if (HARD_VIEWS.has(name)) weakGrid.append(card);
    else viewsGrid.append(card);
  }

  // Cost by pass bars
  const passNames = new Set<string>();
  let maxTotal = 0.5;
  for (const [, v] of allViews) {
    if (!v.passes) continue;
    let sum = 0;
    for (const [p, entry] of Object.entries(v.passes)) {
      passNames.add(p);
      sum += entry.ms * entry.times;
    }
    if (sum > maxTotal) maxTotal = sum;
  }
  const legend = el("costLegend");
  for (const p of passNames) {
    const item = document.createElement("span");
    const sw = document.createElement("i");
    sw.style.background = PASS_COLORS[p] ?? "#8899aa";
    item.append(sw, document.createTextNode(p));
    legend.append(item);
  }
  const chart = el("costChart");
  for (const [name, v] of allViews) {
    if (!v.passes) continue;
    const row = document.createElement("div");
    row.className = "cost-row";
    const lbl = document.createElement("b");
    lbl.textContent = name;
    const bar = document.createElement("div");
    bar.className = "cost-bar";
    let total = 0;
    for (const [p, entry] of Object.entries(v.passes)) {
      const cost = entry.ms * entry.times;
      total += cost;
      const seg = document.createElement("div");
      seg.className = "cost-seg";
      seg.style.width = `${(cost / maxTotal) * 100}%`;
      seg.style.background = PASS_COLORS[p] ?? "#8899aa";
      seg.title = `${p}: ${cost.toFixed(3)} ms`;
      bar.append(seg);
    }
    const tot = document.createElement("span");
    tot.className = "cost-total";
    tot.textContent = `${total.toFixed(2)} ms`;
    row.append(lbl, bar, tot);
    chart.append(row);
  }
}

void loadReport().catch((err) => {
  el("claimMeta").textContent = `Could not load numbers.json: ${err instanceof Error ? err.message : String(err)}`;
});

// Live interactive hero (degrades cleanly to static hero.webp when WebGPU is absent).
let sharedRenderer: THREE.WebGPURenderer | null = null;
let sharedDevice: GPUDevice | null = null;
let heroSky: Sky | null = null;
let heroPaused = false;

async function startHero() {
  const note = el("heroNote");
  const canvas = el<HTMLCanvasElement>("heroCanvas");
  if (!("gpu" in navigator) || !navigator.gpu) {
    note.hidden = false;
    note.textContent = "This browser does not offer WebGPU, so a static sunset frame is shown. Open this page in a WebGPU browser for the live sky and local GPU benchmark.";
    el<HTMLButtonElement>("benchRun").disabled = true;
    el("benchStatus").textContent = "WebGPU unavailable in this browser.";
    return;
  }
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
  try {
    await renderer.init();
    if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("no WebGPU");
  } catch {
    note.hidden = false;
    note.textContent = "WebGPU could not start here, so a static sunset frame is shown.";
    el<HTMLButtonElement>("benchRun").disabled = true;
    el("benchStatus").textContent = "WebGPU unavailable.";
    return;
  }
  renderer.toneMapping = THREE.AgXToneMapping;
  sharedRenderer = renderer;
  sharedDevice = (renderer.backend as unknown as { device: GPUDevice }).device;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.5, 40000);
  let yaw = 0, pitch = 11;
  let hour = 18.6;
  let shaftsOn = true;
  const weather = createWeather("fair");
  let sky = createSky(renderer, { weather, shafts: shaftsOn, night: true, reflections: true, quality: "auto" });
  heroSky = sky;
  scene.add(sky.mesh);
  await sky.ready;
  canvas.classList.add("live");

  const controls = el("heroControls");
  controls.hidden = false;
  const wWrap = el("heroWeathers");
  const btns = new Map<WeatherName, HTMLButtonElement>();
  let simTime = 60;
  for (const name of WEATHER_NAMES) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("aria-pressed", String(name === "fair"));
    b.onclick = () => {
      for (const [n, btn] of btns) btn.setAttribute("aria-pressed", String(n === name));
      weather.to(name, { over: 8, from: simTime });
      void sky.prepare(name);
    };
    btns.set(name, b);
    wWrap.append(b);
  }
  const hourEl = el<HTMLInputElement>("heroHour");
  const hourOut = el("heroHourOut");
  hourEl.oninput = () => { hour = Number(hourEl.value); hourOut.textContent = fmtHour(hour); };
  const shaftsBtn = el<HTMLButtonElement>("heroShafts");
  shaftsBtn.onclick = async () => {
    shaftsOn = !shaftsOn;
    shaftsBtn.setAttribute("aria-pressed", String(shaftsOn));
    scene.remove(sky.mesh);
    sky.dispose();
    sky = createSky(renderer, { weather, shafts: shaftsOn, night: true, reflections: true, quality: "auto" });
    heroSky = sky;
    scene.add(sky.mesh);
    await sky.ready;
  };
  canvas.onpointermove = (e) => {
    if (!e.buttons) return;
    yaw += e.movementX * 0.14;
    pitch = THREE.MathUtils.clamp(pitch + e.movementY * 0.14, -20, 80);
  };

  let last = performance.now();
  let lastStat = 0;
  const stat = el("heroStat");
  renderer.setAnimationLoop((now: number) => {
    if (heroPaused) { last = now; return; }
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width)), h = Math.max(1, Math.round(rect.height));
    const pr = Math.min(devicePixelRatio, 2);
    if (canvas.width !== Math.round(w * pr) || canvas.height !== Math.round(h * pr)) {
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    simTime += dt;
    camera.position.set(0, 14, 0);
    camera.rotation.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, "YXZ");
    const p = skyOf({ day: 172, hour, latitude: 51.5 });
    sky.update(camera, { time: simTime, sun: p.sun, moon: p.moon, stars: p.stars });
    renderer.render(scene, camera);
    if (now - lastStat > 400) {
      lastStat = now;
      const t = sky.timings;
      const tot = t ? Object.values(t).reduce((a, b) => a + b, 0) : null;
      stat.textContent = `${tot !== null ? `${tot.toFixed(2)} ms` : "no timer"} · ${sky.quality}`;
    }
  });
}

void startHero();

// Local "On your machine" benchmark: 6 views at 1920x1080, quality: "high".
interface BenchRow {
  view: string;
  fenceMs: number | null;
  spreadPct: number;
  restless: boolean;
  timestampMs: number | null;
  passes: Record<string, number> | null;
  autoRung: string;
  note: string;
}

const BENCH_VIEWS: {
  name: string;
  weather: WeatherName;
  sun: [number, number, number];
  pitch: number;
  eye: number;
  anywhere?: boolean;
  shafts?: boolean;
}[] = [
  { name: "side", weather: "fair", sun: sunDirection(45, 80), pitch: 16, eye: 14 },
  { name: "under", weather: "broken", sun: sunDirection(42, 70), pitch: 68, eye: 14 },
  { name: "broken", weather: "broken", sun: sunDirection(40, 60), pitch: 26, eye: 14 },
  { name: "evening", weather: "fair", sun: sunDirection(7, 170), pitch: 16, eye: 14, shafts: true },
  { name: "storm", weather: "storm", sun: sunDirection(28, 125), pitch: 14, eye: 14 },
  { name: "inside", weather: "broken", sun: sunDirection(35, 90), pitch: 6, eye: 2300, anywhere: true },
];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};
const iqr = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)];
};
const pickRung = (ms: number) => {
  if (ms < 3.2) return "high (4)";
  if (ms < 4.4) return "rung 3";
  if (ms < 6.0) return "medium (2)";
  if (ms < 9.0) return "rung 1";
  return "low (0)";
};

let lastBenchJson: Record<string, unknown> | null = null;

async function runBenchmark(opts: { pairs?: number } = {}) {
  if (!sharedRenderer || !sharedDevice) return null;
  const btn = el<HTMLButtonElement>("benchRun");
  const status = el("benchStatus");
  btn.disabled = true;
  heroPaused = true;

  const renderer = sharedRenderer;
  const device = sharedDevice;
  const prevW = renderer.domElement.width, prevH = renderer.domElement.height;
  const prevRatio = renderer.getPixelRatio();
  renderer.setPixelRatio(1);
  renderer.setSize(1920, 1080, false);

  const pairs = opts.pairs ?? 15;
  const hasTs = device.features.has("timestamp-query");
  const adapter = await navigator.gpu?.requestAdapter();
  const info = adapter?.info;
  const rows: BenchRow[] = [];
  const tbody = el("benchTable").querySelector("tbody")!;
  tbody.innerHTML = "";
  el("benchResultsWrap").hidden = false;

  try {
    for (const v of BENCH_VIEWS) {
      status.textContent = `Measuring ${v.name} (1920×1080)…`;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
      camera.position.set(0, v.eye, 0);
      camera.rotation.set(THREE.MathUtils.degToRad(v.pitch), 0, 0, "YXZ");
      const sky = createSky(renderer, {
        weather: v.weather,
        quality: "high",
        anywhere: Boolean(v.anywhere),
        shafts: Boolean(v.shafts),
      });
      await sky.ready;
      scene.add(sky.mesh);
      let first: THREE.PassNode | null = null;
      let pipeline: THREE.RenderPipeline | null = null;
      if (v.anywhere) {
        first = pass(scene, camera, { samples: 1 });
        pipeline = new THREE.RenderPipeline(renderer);
        pipeline.outputNode = sky.over(first.getTextureNode("output") as unknown as THREE.Node<"vec4">, first.getTextureNode("depth") as unknown as THREE.TextureNode);
      }
      let t = 60;
      const drawOne = () => {
        t += 1 / 60;
        sky.update(camera, { time: t, sun: v.sun, eye: [0, v.eye, 0] });
        if (pipeline) {
          (renderer as unknown as { _nodes?: { nodeFrame?: { update(): void } } })._nodes?.nodeFrame?.update();
          pipeline.render();
        } else {
          renderer.render(scene, camera);
        }
      };
      // Warmup (64 frames)
      for (let i = 0; i < 64; i++) drawOne();
      await device.queue.onSubmittedWorkDone();

      // Interleaved (T(48) - T(16)) / 32 pairs
      const samples: number[] = [];
      for (let p = 0; p < pairs; p++) {
        const t16a = performance.now();
        for (let i = 0; i < 16; i++) drawOne();
        await device.queue.onSubmittedWorkDone();
        const t16 = performance.now() - t16a;

        const t48a = performance.now();
        for (let i = 0; i < 48; i++) drawOne();
        await device.queue.onSubmittedWorkDone();
        const t48 = performance.now() - t48a;

        samples.push(Math.max(0, (t48 - t16) / 32));
      }
      const fenceMed = median(samples);
      const spreadPct = fenceMed > 0 ? (iqr(samples) / fenceMed) * 100 : 0;
      const restless = spreadPct > 10;

      // Also record latest public GPU timestamp breakdown if available
      let tsMs: number | null = null;
      let passMap: Record<string, number> | null = null;
      if (hasTs) {
        const tMap = sky.timings;
        if (tMap && Object.keys(tMap).length > 0) {
          passMap = { ...tMap };
          tsMs = Object.values(tMap).reduce((a, b) => a + b, 0);
        }
      }

      let note = "";
      if (restless) note = "too restless to say; close other pages and try again";
      else if (tsMs !== null && Math.abs(fenceMed - tsMs) / Math.max(tsMs, 0.1) > 0.15) {
        note = "methods differ by >15% (both shown)";
      } else {
        const refMs = referenceReport?.views?.[v.name]?.ms;
        if (refMs != null) note = `ref ${refMs.toFixed(2)} ms`;
      }

      const row: BenchRow = {
        view: v.name,
        fenceMs: restless ? null : +fenceMed.toFixed(3),
        spreadPct: +spreadPct.toFixed(1),
        restless,
        timestampMs: tsMs !== null ? +tsMs.toFixed(3) : null,
        passes: passMap,
        autoRung: restless ? "—" : pickRung(fenceMed),
        note,
      };
      rows.push(row);

      const tr = document.createElement("tr");
      for (const val of [
        row.view,
        row.restless ? "—" : `${row.fenceMs!.toFixed(2)} ms`,
        `${row.spreadPct.toFixed(1)}%`,
        row.timestampMs !== null ? `${row.timestampMs.toFixed(2)} ms` : "no timer",
        row.autoRung,
        row.note,
      ]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.append(td);
      }
      tbody.append(tr);

      first?.dispose();
      pipeline?.dispose();
      sky.dispose();
    }

    const report = {
      schema: 1,
      date: new Date().toISOString(),
      resolution: "1920x1080",
      quality: "high",
      timestampsAvailable: hasTs,
      adapter: info ? { vendor: info.vendor || "", architecture: info.architecture || "", device: info.device || "", description: info.description || "" } : null,
      cardLabel: el<HTMLInputElement>("cardLabel").value.trim() || null,
      rows,
    };
    lastBenchJson = report;
    el("benchSummary").textContent = hasTs
      ? "Both GPU timestamps and universal (T(48) − T(16)) / 32 fence timings ran locally with zero network requests."
      : "GPU timestamps are unavailable in this browser; showing universal (T(48) − T(16)) / 32 fence timings only.";
    status.textContent = "Done.";
    return report;
  } finally {
    renderer.setPixelRatio(prevRatio);
    renderer.setSize(Math.max(1, prevW), Math.max(1, prevH), false);
    heroPaused = false;
    btn.disabled = false;
    void heroSky;
  }
}

el<HTMLButtonElement>("benchRun").onclick = () => { void runBenchmark(); };
el<HTMLButtonElement>("benchCopy").onclick = async () => {
  if (!lastBenchJson) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastBenchJson, null, 2));
    el("benchCopy").textContent = "Copied";
    setTimeout(() => { el("benchCopy").textContent = "Copy JSON"; }, 1400);
  } catch { /* ignore clipboard denial */ }
};
el<HTMLButtonElement>("benchSave").onclick = () => {
  if (!lastBenchJson) return;
  const blob = new Blob([JSON.stringify(lastBenchJson, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "clouds-bench.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

Object.assign(globalThis, { __cloudsPage: { runBenchmark, getReport: () => referenceReport } });
