// Rock & Flora contact-sheet gallery over live WebGPU studio renders.
// Reaches `webgpu-biome` strictly through `../src/index.ts`.

import * as THREE from "three/webgpu";
import {
  Fn,
  clamp,
  dot,
  float,
  length,
  max,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { DEFAULT_CLIMATE, evalDaylightTints, evalSolarDirection, makeSharedNoiseTexture } from "../src/index.ts";
import { createAtmosphere } from "webgpu-trees";
import { ALL_ROCK_SPECIES, ROCK_ARCHETYPES, ROCK_STRIDE, type RockSpecies, type Rocks, createRocks } from "webgpu-rocks";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_STRIDE,
  type Flora,
  type FloraSpecies,
  createFlora,
} from "webgpu-flora";

const CELL_W = 440;
const CELL_H = 330;

type DomainFilter = "all" | "rocks" | "flora";
type SeasonFilter = "auto" | "spring" | "summer" | "heather" | "autumn" | "winter";

interface ViewPose {
  label: string;
  eye: [number, number, number];
  look: [number, number, number];
}

interface GalleryItem {
  key: string;
  domain: "rocks" | "flora";
  name: string;
  latin: string;
  archetype: string;
  facts: string;
  refSlug: string;
  refUrl?: string;
  rockSpecies?: RockSpecies;
  floraSpecies?: FloraSpecies;
  views: ViewPose[];
}

interface GalleryRow {
  item: GalleryItem;
  rowEl: HTMLElement;
  pics: {
    pic: HTMLElement;
    img: HTMLImageElement;
    caption: HTMLElement;
    view: ViewPose;
  }[];
  rendered: boolean;
}

const HOUR_PRESETS: readonly [string, number][] = [
  ["Dawn", 6.2],
  ["Morning", 9.6],
  ["Noon", 13.0],
  ["Golden", 17.6],
];

const SEASON_DAYS: Record<SeasonFilter, number> = {
  auto: 172,
  spring: 112,
  summer: 172,
  heather: 225,
  autumn: 266,
  winter: 18,
};

// The reference plates live with their libraries' labs (rocks/lab/references, flora/lab/references).
const REFS_GLOB = import.meta.glob(["../../rocks/lab/references/*.jpg", "../../flora/lab/references/*.jpg"], { import: "default" }) as Record<
  string,
  () => Promise<string>
>;

function camelToKebab(id: string): string {
  return id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function rockViewsFor(sp: RockSpecies): ViewPose[] {
  const r = sp.radius;
  const h = sp.height;
  if (sp.archetype === "cliff") {
    return [
      { label: "Outcrop", eye: [r * 0.25, h * 0.72, r * 2.25 - 1.4], look: [0, h * 0.42, -1.4] },
      { label: "Close macro", eye: [r * 0.14, h * 0.58, r * 1.2 - 1.4], look: [0, h * 0.46, -1.4] },
      { label: "Crest / oblique", eye: [-r * 1.45, h * 1.06, r * 1.4 - 1.4], look: [0, h * 0.36, -1.4] },
    ];
  }
  if (sp.archetype === "erratic") {
    return [
      { label: "Outcrop", eye: [r * 0.55, h * 1.04 + 0.32, r * 2.3], look: [0, h * 0.42, 0] },
      { label: "Close macro", eye: [r * 0.24, h * 0.72 + 0.14, r * 1.26], look: [0, h * 0.48, 0] },
      { label: "Crest / oblique", eye: [-r * 1.55, h * 1.52 + 0.52, r * 1.65], look: [0, h * 0.36, 0] },
    ];
  }
  const s = Math.max(r * 1.15, h * 1.45, 0.48);
  return [
    { label: "Outcrop", eye: [s * 0.62, s * 1.24 + 0.22, s * 2.55], look: [0, h * 0.32, 0] },
    { label: "Close macro", eye: [s * 0.25, s * 0.84 + 0.12, s * 1.42], look: [0, h * 0.36, 0] },
    { label: "Crest / oblique", eye: [-s * 1.62, s * 1.58 + 0.34, s * 1.5], look: [0, h * 0.28, 0] },
  ];
}

function floraViewsFor(sp: FloraSpecies): ViewPose[] {
  if (sp.archetype === "bracket" || sp.archetype === "epiphyte") {
    return [
      { label: "Habit on bark", eye: [0.46, 1.16, 1.92], look: [0, 1.02, 0.22] },
      { label: "Close macro", eye: [0.22, 1.08, 1.12], look: [0, 1.04, 0.28] },
      { label: "Trunk profile", eye: [-1.04, 1.32, 1.28], look: [0, 1.0, 0.22] },
    ];
  }
  if (sp.archetype === "deadwood") {
    return [
      { label: "Nurse log", eye: [1.35, 1.24, 3.25], look: [0, 0.34, 0] },
      { label: "Bark & moss macro", eye: [0.45, 0.82, 1.62], look: [0, 0.36, 0] },
      { label: "End rings & oblique", eye: [-2.15, 1.42, 2.15], look: [0, 0.32, 0] },
    ];
  }
  const R = Math.max(sp.radius, 0.18);
  const H = Math.max(sp.height, 0.12);
  const d = Math.max(R * 2.35, H * 2.6, 0.48);
  return [
    { label: "Clump habit", eye: [0.42 * d, 0.68 * d + H * 0.24, 1.62 * d], look: [0, H * 0.4, 0] },
    { label: "Close macro", eye: [0.2 * d, 0.46 * d + H * 0.35, 1.02 * d], look: [0, H * 0.45, 0] },
    { label: "Crown / oblique", eye: [-0.82 * d, 1.34 * d + H * 0.28, 0.96 * d], look: [0, H * 0.32, 0] },
  ];
}

function buildItems(): GalleryItem[] {
  const rocks: GalleryItem[] = ALL_ROCK_SPECIES.map((sp) => ({
    key: `rock:${sp.id}`,
    domain: "rocks",
    name: sp.name,
    latin: `${sp.archetype} lithology`,
    archetype: sp.archetype,
    facts: `h ${sp.height.toFixed(1)} m · r ${sp.radius.toFixed(1)} m · moss ${(sp.mossAffinity * 100).toFixed(0)}% · lichen ${(sp.lichenAffinity * 100).toFixed(0)}%`,
    refSlug: `../../rocks/lab/references/${camelToKebab(sp.id)}.jpg`,
    rockSpecies: sp,
    views: rockViewsFor(sp),
  }));

  const flora: GalleryItem[] = ALL_FLORA_SPECIES.map((sp) => ({
    key: `flora:${sp.id}`,
    domain: "flora",
    name: sp.name,
    latin: sp.latin,
    archetype: sp.archetype,
    facts: `h ${(sp.height * 100).toFixed(0)} cm · r ${(sp.radius * 100).toFixed(0)} cm · ${sp.season}`,
    refSlug: `../../flora/lab/references/${camelToKebab(sp.id)}.jpg`,
    floraSpecies: sp,
    views: floraViewsFor(sp),
  }));

  return [...rocks, ...flora];
}

function defaultDayFor(sp: FloraSpecies, season: SeasonFilter): number {
  if (season !== "auto") return SEASON_DAYS[season];
  if (sp.season === "vernal") return 115;
  if (sp.season === "heather") return 225;
  if (sp.season === "autumnFungi") return 262;
  return 172;
}

function raf(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function boot() {
  const gridEl = document.getElementById("grid")!;
  const statusLine = document.getElementById("gstatus-line")!;
  const domainHost = document.getElementById("domain")!;
  const archSelect = document.getElementById("archetype") as HTMLSelectElement;
  const hourHost = document.getElementById("hour")!;
  const seasonSelect = document.getElementById("season") as HTMLSelectElement;
  const refsBtn = document.getElementById("refs") as HTMLButtonElement;
  const saveBtn = document.getElementById("save") as HTMLButtonElement;
  const zoomDlg = document.getElementById("zoom") as HTMLDialogElement;
  const zoomImg = document.getElementById("zoom-img") as HTMLImageElement;
  const zoomNote = document.getElementById("zoom-note")!;
  document.getElementById("zoom-close")!.onclick = () => zoomDlg.close();

  const barEl = document.getElementById("gbar")!;
  const syncBarH = () => document.documentElement.style.setProperty("--bar-h", `${Math.ceil(barEl.getBoundingClientRect().height)}px`);
  new ResizeObserver(syncBarH).observe(barEl);
  syncBarH();

  document.documentElement.style.setProperty("--cols", "3");
  document.documentElement.style.setProperty("--cell-aspect", `${CELL_W} / ${CELL_H}`);

  const params = new URLSearchParams(location.search);
  const state = {
    domain: ((params.get("domain") as DomainFilter) || "all") as DomainFilter,
    archetype: params.get("archetype") || "all",
    hour: Number(params.get("hour") || 9.6),
    season: ((params.get("season") as SeasonFilter) || "auto") as SeasonFilter,
    refs: params.get("refs") === "1",
  };
  if (!["all", "rocks", "flora"].includes(state.domain)) state.domain = "all";
  if (!Number.isFinite(state.hour)) state.hour = 9.6;

  if (!("gpu" in navigator)) {
    statusLine.textContent = "This page needs WebGPU, which this browser does not have.";
    return;
  }

  // Initialize shared offscreen WebGPU renderer BEFORE resizing/configuring swapchain.
  const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false, reversedDepthBuffer: true });
  try {
    await renderer.init();
  } catch (err) {
    statusLine.textContent = `WebGPU unavailable: ${err instanceof Error ? err.message : String(err)}`;
    return;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(CELL_W, CELL_H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const grab = document.createElement("canvas");
  grab.width = CELL_W;
  grab.height = CELL_H;
  const grabCtx = grab.getContext("2d")!;
  grabCtx.imageSmoothingEnabled = true;
  grabCtx.imageSmoothingQuality = "high";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, CELL_W / CELL_H, 0.08, 20000);
  window.addEventListener("pagehide", () => renderer.dispose());

  const atmosphere = createAtmosphere(DEFAULT_CLIMATE.atmosphere);
  const skyMesh = atmosphere.makeSkyMesh(3000);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  const noiseTex = makeSharedNoiseTexture(128);
  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  const uEnv = uniform(new THREE.Vector4(0.1, 0, 0, 1.6));

  const plinthMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  plinthMat.colorNode = Fn(() => {
    const xz = positionWorld.xz;
    const nMacro = texture(noiseTex, xz.mul(0.06)).r;
    const nMed = texture(noiseTex, xz.mul(0.42)).g;
    const nFine = texture(noiseTex, xz.mul(2.1)).b;
    const turf = mix(vec3(0.095, 0.165, 0.045), vec3(0.165, 0.245, 0.072), nMacro.mul(0.6).add(nMed.mul(0.4)));
    const moss = mix(vec3(0.065, 0.135, 0.036), vec3(0.125, 0.215, 0.055), nFine);
    const gravel = mix(vec3(0.16, 0.145, 0.125), vec3(0.24, 0.22, 0.195), nFine);
    const soilMix = smoothstep(float(0.58), float(0.86), nMacro.mul(0.7).add(nMed.mul(0.3)));
    const meadow = mix(turf, moss, smoothstep(float(0.35), float(0.78), nMed));
    const centerRing = float(1).sub(smoothstep(float(0.6), uEnv.w.mul(1.8), length(xz)));
    const rockPad = mix(meadow, gravel, clamp(soilMix.mul(0.65).add(centerRing.mul(0.32)), float(0), float(1)));
    let alb = mix(meadow, rockPad, uEnv.z);
    const snowMask = clamp(uEnv.y.mul(float(0.72).add(nMacro.mul(0.4))), float(0), float(0.92));
    alb = mix(alb, vec3(0.84, 0.88, 0.94), snowMask);

    const contactAo = mix(float(0.38), float(1), smoothstep(float(0.15), max(uEnv.w, float(0.5)), length(xz)));
    const ndl = max(uSun.y, float(0));
    const direct = uSunTint.mul(clamp(ndl.mul(0.88).add(0.12), float(0), float(1)));
    const sky = uShadeTint.mul(0.76);
    const wetDark = float(1).sub(clamp(uEnv.x, float(0), float(1)).mul(0.26));
    const lit = alb.mul(mix(sky, direct, clamp(ndl.mul(1.2), float(0.15), float(1)))).mul(contactAo).mul(wetDark);
    return atmosphere.air(lit, positionWorld);
  })();
  const plinth = new THREE.Mesh(new THREE.CircleGeometry(220, 64), plinthMat);
  plinth.rotation.x = -Math.PI / 2;
  plinth.position.y = -0.005;
  scene.add(plinth);

  const barkMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  barkMat.colorNode = Fn(() => {
    const u = uv();
    const nB = texture(noiseTex, vec2(u.x.mul(3.5), u.y.mul(1.8))).r;
    const ridge = sin(u.x.mul(6.2832 * 10).add(nB.mul(3.2))).mul(0.5).add(0.5);
    const bark = mix(vec3(0.08, 0.065, 0.05), vec3(0.18, 0.145, 0.115), ridge.mul(0.75).add(nB.mul(0.25)));
    const mossPatch = smoothstep(float(0.55), float(0.82), texture(noiseTex, u.mul(vec2(2.2, 4.0))).g).mul(0.45);
    const alb = mix(bark, vec3(0.075, 0.14, 0.042), mossPatch);
    const n = normalize(normalWorld);
    const ndl = max(dot(n, uSun), float(0));
    const lit = alb.mul(mix(uShadeTint.mul(0.68), uSunTint, clamp(ndl.mul(0.85).add(0.15), float(0), float(1))));
    return atmosphere.air(lit, positionWorld);
  })();
  const hostTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 2.6, 24, 8), barkMat);
  hostTrunk.position.set(0, 1.25, 0);
  hostTrunk.visible = false;
  scene.add(hostTrunk);

  const waterMat = new THREE.MeshBasicMaterial({
    color: 0x164a54,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const waterDisc = new THREE.Mesh(new THREE.CircleGeometry(24, 48), waterMat);
  waterDisc.rotation.x = -Math.PI / 2;
  waterDisc.position.y = 0.03;
  waterDisc.visible = false;
  scene.add(waterDisc);

  const allItems = buildItems();
  let rows: GalleryRow[] = [];
  let renderToken = 0;

  const syncUrl = () => {
    const q = new URLSearchParams();
    if (state.domain !== "all") q.set("domain", state.domain);
    if (state.archetype !== "all") q.set("archetype", state.archetype);
    if (Math.abs(state.hour - 9.6) > 0.05) q.set("hour", String(state.hour));
    if (state.season !== "auto") q.set("season", state.season);
    if (state.refs) q.set("refs", "1");
    const qs = q.toString();
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
  };

  // Controls
  const domainChoices: readonly [string, DomainFilter][] = [
    [`All (${allItems.length})`, "all"],
    [`Rocks (${ALL_ROCK_SPECIES.length})`, "rocks"],
    [`Flora (${ALL_FLORA_SPECIES.length})`, "flora"],
  ];
  for (const [label, val] of domainChoices) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.dataset.val = val;
    btn.onclick = () => {
      state.domain = val;
      state.archetype = "all";
      populateArchetypes();
      syncUrl();
      rebuildGrid();
    };
    domainHost.appendChild(btn);
  }

  for (const [label, hourVal] of HOUR_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.dataset.hour = String(hourVal);
    btn.onclick = () => {
      state.hour = hourVal;
      syncUrl();
      rebuildGrid();
    };
    hourHost.appendChild(btn);
  }

  for (const [val, label] of [
    ["auto", "Peak / Auto season"],
    ["spring", "Spring (vernal)"],
    ["summer", "Summer"],
    ["heather", "Late Summer (heather)"],
    ["autumn", "Autumn (fungi & russet)"],
    ["winter", "Winter (snow dust)"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = label;
    seasonSelect.appendChild(opt);
  }
  seasonSelect.value = state.season;
  seasonSelect.onchange = () => {
    state.season = seasonSelect.value as SeasonFilter;
    syncUrl();
    rebuildGrid();
  };

  function populateArchetypes() {
    archSelect.innerHTML = "";
    const addOpt = (v: string, label: string) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      archSelect.appendChild(o);
    };
    addOpt("all", "All archetypes");
    if (state.domain !== "flora") {
      for (const a of ROCK_ARCHETYPES) addOpt(`rock:${a}`, `Rock · ${a}`);
    }
    if (state.domain !== "rocks") {
      for (const a of FLORA_ARCHETYPES) addOpt(`flora:${a}`, `Flora · ${a}`);
    }
    archSelect.value = state.archetype;
  }
  populateArchetypes();
  archSelect.onchange = () => {
    state.archetype = archSelect.value;
    syncUrl();
    rebuildGrid();
  };

  refsBtn.onclick = () => {
    state.refs = !state.refs;
    refsBtn.setAttribute("aria-pressed", String(state.refs));
    syncUrl();
    rebuildGrid();
  };

  const syncButtons = () => {
    domainHost.querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.val === state.domain));
    });
    hourHost.querySelectorAll("button").forEach((b) => {
      b.setAttribute("aria-pressed", String(Math.abs(Number(b.dataset.hour) - state.hour) < 0.25));
    });
    refsBtn.setAttribute("aria-pressed", String(state.refs));
  };

  const openZoom = (src: string, note: string) => {
    zoomImg.src = src;
    zoomNote.textContent = note;
    zoomDlg.showModal();
  };

  const buildRow = (item: GalleryItem): GalleryRow => {
    const rowEl = document.createElement("section");
    rowEl.className = "grow";

    const who = document.createElement("div");
    who.className = "who";
    const h2 = document.createElement("h2");
    h2.textContent = item.name;
    const lat = document.createElement("div");
    lat.className = "latin";
    lat.textContent = item.latin;
    const facts = document.createElement("div");
    facts.className = "facts";
    facts.textContent = item.facts;
    const tags = document.createElement("div");
    tags.className = "tags";
    const tDom = document.createElement("span");
    tDom.className = "tag";
    tDom.textContent = item.domain === "rocks" ? "rock" : "flora";
    const tArch = document.createElement("span");
    tArch.className = "tag";
    tArch.textContent = item.archetype;
    tags.append(tDom, tArch);

    who.append(h2, lat, facts, tags);

    if (state.refs && item.refSlug in REFS_GLOB) {
      const thumb = document.createElement("img");
      thumb.className = "ref-thumb";
      thumb.alt = `${item.name} reference plate`;
      thumb.title = "Click to zoom studio reference plate";
      thumb.onclick = () => {
        if (thumb.src) openZoom(thumb.src, `${item.name} — reference plate`);
      };
      who.appendChild(thumb);
      void REFS_GLOB[item.refSlug]().then((url) => {
        item.refUrl = url;
        thumb.src = url;
      });
    }

    rowEl.appendChild(who);

    const pics: GalleryRow["pics"] = [];
    for (const view of item.views) {
      const fig = document.createElement("figure");
      fig.className = "cell";
      const pic = document.createElement("div");
      pic.className = "pic waiting";
      const img = document.createElement("img");
      img.alt = `${item.name} — ${view.label}`;
      img.onclick = () => {
        if (img.src) openZoom(img.src, `${item.name} · ${view.label}`);
      };
      pic.appendChild(img);
      const caption = document.createElement("figcaption");
      caption.textContent = view.label;
      fig.append(pic, caption);
      rowEl.appendChild(fig);
      pics.push({ pic, img, caption, view });
    }

    return { item, rowEl, pics, rendered: false };
  };

  const renderRockItem = async (row: GalleryRow, day: number, snow: number) => {
    const sp = row.item.rockSpecies!;
    const dir = evalSolarDirection(DEFAULT_CLIMATE.latitude, day, state.hour);
    const sunVec = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    atmosphere.update(sunVec);
    const { sunTint, shadeTint } = evalDaylightTints(dir, DEFAULT_CLIMATE.atmosphere);
    uSun.value.copy(sunVec);
    uSunTint.value.set(sunTint[0], sunTint[1], sunTint[2]);
    uShadeTint.value.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    uEnv.value.set(sp.archetype === "cobble" ? 0.35 : 0.08, snow, 1, Math.max(1.2, sp.radius * 1.4));
    hostTrunk.visible = false;
    waterDisc.visible = sp.archetype === "cobble";

    const slots: [number, number, number, number][] =
      sp.archetype === "cliff"
        ? [
            [0, -1.4, 1.12, 0.06],
            [-4.2, -2.5, 0.85, -0.42],
            [4.1, -2.3, 0.82, 0.48],
          ]
        : sp.archetype === "erratic"
          ? [
              [0, 0, 1.15, 0.4],
              [-3.2, -1.8, 0.82, 1.7],
              [3.1, -1.5, 0.78, 3.1],
            ]
          : [
              [0, 0.1, 1.2, 0.3],
              [-1.5, -0.6, 1.04, 1.6],
              [1.6, -0.45, 1.06, 2.7],
              [-0.8, 1.1, 0.94, 4.2],
              [0.95, 1.0, 0.92, 5.1],
            ];
    const arr = new Float32Array(slots.length * ROCK_STRIDE);
    for (let i = 0; i < slots.length; i++) {
      const [x, z, sc, yaw] = slots[i];
      const o = i * ROCK_STRIDE;
      arr[o] = x;
      arr[o + 1] = 0;
      arr[o + 2] = z;
      arr[o + 3] = 0;
      arr[o + 4] = sp.height * sc;
      arr[o + 5] = sp.radius * sc;
      arr[o + 6] = yaw;
      arr[o + 7] = 503 + i * 173;
    }

    const rocks: Rocks = createRocks({
      instances: arr,
      species: [sp],
      detail: { lodDistance: 120, rangeScale: 2.0 },
      world: {
        ground: () => float(0),
        sun: () => float(1),
        sky: () => float(1),
        air: (c, p) => atmosphere.air(c, p),
      },
    });
    rocks.environment.sun.copy(sunVec);
    rocks.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
    rocks.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    rocks.environment.moss = 1.0;
    rocks.environment.lichen = 0.55;
    rocks.environment.wetness = sp.archetype === "cobble" ? 0.35 : 0.08;
    rocks.environment.snow = snow;
    rocks.environment.waterLevel = sp.archetype === "cobble" ? 0.03 : -999;

    scene.add(rocks.object);
    try {
      await rocks.ready;
      for (const slot of row.pics) {
        camera.position.set(...slot.view.eye);
        camera.lookAt(...slot.view.look);
        camera.updateMatrixWorld();
        for (let pass = 0; pass < 2; pass++) {
          rocks.update(renderer, camera);
          renderer.render(scene, camera);
        }
        grabCtx.drawImage(renderer.domElement, 0, 0, CELL_W, CELL_H);
        slot.img.src = grab.toDataURL("image/png");
        slot.pic.classList.remove("waiting");
        await raf();
      }
    } finally {
      scene.remove(rocks.object);
      rocks.dispose();
    }
  };

  const renderFloraItem = async (row: GalleryRow, snow: number) => {
    const sp = row.item.floraSpecies!;
    const day = defaultDayFor(sp, state.season);
    const dir = evalSolarDirection(DEFAULT_CLIMATE.latitude, day, state.hour);
    const sunVec = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    atmosphere.update(sunVec);
    const { sunTint, shadeTint } = evalDaylightTints(dir, DEFAULT_CLIMATE.atmosphere);
    uSun.value.copy(sunVec);
    uSunTint.value.set(sunTint[0], sunTint[1], sunTint[2]);
    uShadeTint.value.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    uEnv.value.set(0.08, snow, 0, Math.max(0.6, sp.radius * 1.6));

    const isHosted = sp.archetype === "bracket" || sp.archetype === "epiphyte";
    hostTrunk.visible = isHosted;
    waterDisc.visible = false;

    const n = 9;
    const arr = new Float32Array(n * FLORA_STRIDE);
    for (let i = 0; i < n; i++) {
      const o = i * FLORA_STRIDE;
      if (isHosted) {
        const az = i === 0 ? 0 : ((i - 1) / (n - 1) - 0.5) * 2.1;
        const distTrunk = 0.295;
        arr[o] = Math.sin(az) * distTrunk;
        arr[o + 1] = i === 0 ? 1.05 : 0.48 + ((i * 0.37) % 1.4);
        arr[o + 2] = Math.cos(az) * distTrunk;
        arr[o + 3] = 0;
        const sc = i === 0 ? 1.32 : 0.86 + ((i * 23) % 4) * 0.1;
        arr[o + 4] = sp.height * sc;
        arr[o + 5] = sp.radius * sc;
        arr[o + 6] = az;
        arr[o + 7] = 101 + i * 97;
      } else {
        const ang = (i / Math.max(1, n - 1)) * Math.PI * 2 + (i % 3) * 0.24;
        const ringR = i === 0 ? 0 : (0.85 + (i % 3) * 0.4) * Math.max(0.55, sp.radius * 2.0);
        arr[o] = Math.cos(ang) * ringR;
        arr[o + 1] = 0;
        arr[o + 2] = Math.sin(ang) * ringR;
        arr[o + 3] = 0;
        const sc = i === 0 ? 1.18 : 0.8 + ((i * 17) % 5) * 0.1;
        arr[o + 4] = sp.height * sc;
        arr[o + 5] = sp.radius * sc;
        arr[o + 6] = (i * 1.37) % (Math.PI * 2);
        arr[o + 7] = 211 + i * 131;
      }
    }

    const flora: Flora = createFlora({
      photographed: true,
      instances: arr,
      species: [sp],
      detail: { lodDistance: 120, rangeScale: 2.0 },
      world: {
        height: () => ({ height: float(0), normal: vec3(0, 1, 0) }),
        sun: () => float(1),
        sky: () => float(1),
        air: (c, p) => atmosphere.air(c, p),
      },
    });
    flora.environment.sun.copy(sunVec);
    flora.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
    flora.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    flora.environment.wind.set(0.6, 0.2, 0.4);
    flora.environment.day = day;
    flora.environment.wetness = 0.08;
    flora.environment.snow = snow;

    scene.add(flora.object);
    try {
      await flora.ready;
      for (const slot of row.pics) {
        camera.position.set(...slot.view.eye);
        camera.lookAt(...slot.view.look);
        camera.updateMatrixWorld();
        for (let pass = 0; pass < 2; pass++) {
          flora.update(renderer, camera, 1.5);
          renderer.render(scene, camera);
        }
        grabCtx.drawImage(renderer.domElement, 0, 0, CELL_W, CELL_H);
        slot.img.src = grab.toDataURL("image/png");
        slot.pic.classList.remove("waiting");
        await raf();
      }
    } finally {
      scene.remove(flora.object);
      flora.dispose();
    }
  };

  function pickVisibleRow(pending: GalleryRow[]): GalleryRow | null {
    if (pending.length === 0) return null;
    const vh = window.innerHeight || 900;
    let best: GalleryRow | null = null;
    let bestScore = Infinity;
    for (const r of pending) {
      const rect = r.rowEl.getBoundingClientRect();
      const inView = rect.bottom >= 0 && rect.top <= vh;
      const dist = inView ? Math.abs((rect.top + rect.bottom) * 0.5 - vh * 0.5) : 10_000 + Math.abs(rect.top);
      if (dist < bestScore) {
        bestScore = dist;
        best = r;
      }
    }
    return best;
  }

  async function processQueue(token: number) {
    const snow = state.season === "winter" ? 0.72 : 0;
    const rockDay = SEASON_DAYS[state.season];
    let done = 0;
    const total = rows.length;

    while (token === renderToken) {
      const pending = rows.filter((r) => !r.rendered);
      const next = pickVisibleRow(pending);
      if (!next) break;
      statusLine.textContent = `Rendering ${done}/${total} — ${next.item.name} (${next.item.archetype})…`;
      if (next.item.domain === "rocks") {
        await renderRockItem(next, rockDay, snow);
      } else {
        await renderFloraItem(next, snow);
      }
      if (token !== renderToken) return;
      next.rendered = true;
      done++;
    }
    if (token === renderToken) {
      statusLine.textContent = `Rendered ${done} specimens (${done * 3} live WebGPU cells) · Scans active`;
    }
  }

  function rebuildGrid() {
    syncButtons();
    renderToken++;
    const token = renderToken;
    gridEl.innerHTML = "";

    const head = document.createElement("header");
    head.className = "grow head";
    head.innerHTML =
      `<div>Specimen</div>` +
      `<div>Outcrop / Clump<span class="note">Full silhouette &amp; ecological grounding</span></div>` +
      `<div>Close Macro<span class="note">.avif micro-relief, moss &amp; blossom scans</span></div>` +
      `<div>Crest / Oblique<span class="note">Crown profile, strata &amp; translucency</span></div>`;
    gridEl.appendChild(head);

    const filtered = allItems.filter((it) => {
      if (state.domain !== "all" && it.domain !== state.domain) return false;
      if (state.archetype !== "all" && `${it.domain === "rocks" ? "rock" : "flora"}:${it.archetype}` !== state.archetype) {
        return false;
      }
      return true;
    });

    rows = filtered.map(buildRow);
    for (const r of rows) gridEl.appendChild(r.rowEl);
    statusLine.textContent = `Queued ${rows.length} specimens…`;
    void processQueue(token);
  }

  saveBtn.onclick = () => {
    const readyRows = rows.filter((r) => r.rendered);
    if (readyRows.length === 0) return;
    const cols = 3;
    const pad = 12;
    const labelW = 240;
    const sheet = document.createElement("canvas");
    sheet.width = labelW + cols * (CELL_W + pad) + pad;
    sheet.height = readyRows.length * (CELL_H + pad) + pad;
    const ctx = sheet.getContext("2d")!;
    ctx.fillStyle = "#f6f1e4";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.font = "600 18px Georgia, serif";
    ctx.fillStyle = "#1f3a2b";

    readyRows.forEach((r, ri) => {
      const y = pad + ri * (CELL_H + pad);
      ctx.fillStyle = "#1f3a2b";
      ctx.font = "600 18px Georgia, serif";
      ctx.fillText(r.item.name, 14, y + 34);
      ctx.fillStyle = "#55695c";
      ctx.font = "italic 14px Georgia, serif";
      ctx.fillText(r.item.latin, 14, y + 58);
      r.pics.forEach((p, ci) => {
        const x = labelW + pad + ci * (CELL_W + pad);
        if (p.img.complete && p.img.naturalWidth > 0) {
          ctx.drawImage(p.img, x, y, CELL_W, CELL_H);
        }
      });
    });

    const a = document.createElement("a");
    a.download = `webgpu-biome-${state.domain}-gallery.png`;
    a.href = sheet.toDataURL("image/png");
    a.click();
  };

  rebuildGrid();
}

boot().catch((err) => {
  console.error("webgpu-biome gallery boot failed:", err);
  const el = document.getElementById("gstatus-line");
  if (el) el.textContent = `Gallery error: ${err instanceof Error ? err.message : String(err)}`;
});
