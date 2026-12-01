// The flora lab: pick a species, change its settings, see one plant, a patch, or the same plant on four days
// of its year, beside a 1 m rule and a person, against its reference plate; export or import it as a preset.
// Everything it draws goes through the package's public API (`createFlora`, `packFlora`) and every preset
// through `parseFloraSpecies`.
//
// Page settings: ?species=<id>&view=plant|patch|seasons&light=morning|noon|backlit|overcast&day=1..365&wind=m/s
// The MCP studio (`pnpm --filter webgpu-flora mcp`) pushes species and settings and captures views.

import * as THREE from "three/webgpu";
import { abs, float, fract, fwidth, length, max, min, mix, normalWorld, positionLocal, positionWorld, smoothstep, step, uniform, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import "../../../tooling/studio/lab.css";
import { type FieldSpec, buildSpeciesForm, download, uncoveredKeys } from "../../../tooling/studio/form.ts";
import { type StudioCaptureReply, type StudioShot, canvasShot, connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_SPECIES_RULES,
  type Flora,
  type FloraPlacement,
  type FloraSpecies,
  createFlora,
  evalFloraSeason,
  packFlora,
  parseFloraSpecies,
} from "../src/index.ts";
import { FLORA_FIELDS, SEASON_DAYS } from "./fields.ts";

const VIEWS = ["plant", "patch", "seasons"] as const;
const LIGHTS = ["morning", "noon", "backlit", "overcast"] as const;
type View = (typeof VIEWS)[number];
type Light = (typeof LIGHTS)[number];

const q = new URLSearchParams(location.search);
const pick = <T extends string>(k: string, all: readonly T[], d: T): T => (all as readonly string[]).includes(q.get(k) ?? "") ? (q.get(k) as T) : d;
const num = (k: string, d: number, lo: number, hi: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? THREE.MathUtils.clamp(Number(q.get(k)), lo, hi) : d);

const shipped = new Map(ALL_FLORA_SPECIES.map((s) => [s.id, s]));
const imported = new Map<string, FloraSpecies>();
let base: FloraSpecies = shipped.get(q.get("species") ?? "") ?? shipped.get("ladyFern") ?? ALL_FLORA_SPECIES[0];
let working: FloraSpecies = { ...base };

/** A day of the year that shows a species well (its bloom or flush), for when it is first chosen. */
const showingDay = (sp: FloraSpecies) => SEASON_DAYS[sp.season][2][0];

const state = {
  view: pick("view", VIEWS, "plant"),
  light: pick("light", LIGHTS, "morning"),
  day: num("day", showingDay(base), 1, 365),
  wind: num("wind", 2.5, 0, 20),
  wetness: 0,
  snow: 0,
  scaleRef: q.get("scaleRef") !== "0",
  plate: q.get("plate") !== "0",
};

const CAMERA_BEARING = 35;
const LIGHT: Record<Light, { az: number; el: number; tint: [number, number, number]; shade: [number, number, number]; sky: number }> = {
  morning: { az: CAMERA_BEARING + 85, el: 14, tint: [1.3, 1.03, 0.74], shade: [0.52, 0.62, 0.86], sky: 0xb7c3cf },
  noon: { az: 190, el: 60, tint: [1.14, 1.04, 0.86], shade: [0.6, 0.7, 0.88], sky: 0x9fb8d2 },
  backlit: { az: CAMERA_BEARING + 180, el: 18, tint: [1.25, 1.06, 0.82], shade: [0.55, 0.64, 0.86], sky: 0xc6cbd0 },
  overcast: { az: 180, el: 50, tint: [0.62, 0.64, 0.67], shade: [0.95, 0.98, 1.04], sky: 0xb4b8bc },
};
const sunDir = (az: number, el: number, out: THREE.Vector3) => {
  const a = THREE.MathUtils.degToRad(az);
  const e = THREE.MathUtils.degToRad(el);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
};

/** Bracket fungi and epiphytes grow on a trunk: the lab stands one at each group's centre. */
const onTrunk = (sp: FloraSpecies) => sp.archetype === "bracket" || sp.archetype === "epiphyte";
const TRUNK_R = 0.3;
/** How big a plant reads: its height or spread (a log's diameter and half-length). */
const sizeOf = (sp: FloraSpecies) => Math.max(sp.height, sp.radius);
/** The height the views look at: a trunk's plants are about a metre up it. */
const lookY = (sp: FloraSpecies) => (onTrunk(sp) ? 1.05 : sp.archetype === "deadwood" ? sp.height * 0.5 : sp.height * 0.4);
/** How far the one-plant view stands from it (m). */
const plantDistance = (sp: FloraSpecies) => Math.max(onTrunk(sp) ? 1.4 : 0.9, sizeOf(sp) * 3.2 + 0.5);

let seed = 1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** Plants for one group about (cx, cz): one, a few (on a trunk; else one), or a patch of them. */
function group(sp: FloraSpecies, cx: number, cz: number, kind: "one" | "few" | "patch"): FloraPlacement[] {
  seed = 7;
  if (onTrunk(sp)) {
    // Round the trunk, between knee and head height, facing out.
    const n = kind === "one" ? 1 : kind === "few" ? 6 : 14;
    return Array.from({ length: n }, (_, i) => {
      const az = i === 0 ? 0 : ((i - 1) / Math.max(1, n - 1) - 0.5) * (kind === "patch" ? Math.PI * 1.6 : 2.2);
      return { x: cx + Math.sin(az) * (TRUNK_R - 0.005), z: cz + Math.cos(az) * (TRUNK_R - 0.005), y: i === 0 ? 1.05 : 0.45 + ((i * 0.37) % 1.4), species: 0, scale: i === 0 ? 1.25 : 0.8 + rand() * 0.35, yaw: az, seed: 101 + i * 97 };
    });
  }
  if (kind !== "patch") return [{ x: cx, z: cz, species: 0, scale: 1, yaw: 0.5, seed: 211 }];
  // A patch: as many as cover about half its area, at least 40 and at most 400.
  const side = Math.max(3, sp.radius * 10);
  const n = THREE.MathUtils.clamp(Math.round((side * side * 0.5) / (Math.PI * sp.radius * sp.radius)), 40, 400);
  return Array.from({ length: n }, (_, i) => ({ x: cx + (rand() - 0.5) * side, z: cz + (rand() - 0.5) * side, species: 0, scale: 0.72 + rand() * 0.5, yaw: rand() * Math.PI * 2, seed: 211 + i * 131 }));
}

function main(): void {
  const status = document.getElementById("status")!;
  if (!("gpu" in navigator)) {
    status.textContent = "This browser has no WebGPU.";
    return;
  }
  const missing = uncoveredKeys(FLORA_SPECIES_RULES, FLORA_FIELDS);
  if (missing.length) console.error(`flora lab: no control for ${missing.join(", ")}`);
  void start(status);
}

async function start(status: HTMLElement): Promise<void> {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  await renderer.init();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 1500);
  // (The canvas fills what the panel leaves: see lab.css.)
  const size = () => {
    renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
    camera.aspect = (canvas.clientWidth || innerWidth) / Math.max(1, canvas.clientHeight || innerHeight);
    camera.updateProjectionMatrix();
  };
  if (innerWidth && innerHeight) size();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;

  const sun = new THREE.Vector3();
  const sunTint = new THREE.Vector3();
  const shadeTint = new THREE.Vector3();
  const uSun = uniform(sun);
  const uSunTint = uniform(sunTint);
  const uShade = uniform(shadeTint);
  const lit = (albedo: THREE.Node<"vec3">) => albedo.mul(mix(uShade.mul(0.62), uSunTint, max(normalWorld.dot(uSun), 0)));

  // --- Woodland floor with a 10 cm / 1 m grid about the specimen, fading where its cells get small. ---
  const p = positionWorld.xz;
  const floor = mix(vec3(0.24, 0.19, 0.13), vec3(0.2, 0.22, 0.12), smoothstep(float(-0.6), float(0.6), p.x.mul(1.7).sin().mul(p.y.mul(1.3).cos())));
  const lineAt = (period: number) => {
    const w = fwidth(p.div(period));
    const g = abs(fract(p.div(period).sub(0.5)).sub(0.5)).div(w);
    const cellPx = float(1).div(max(max(w.x, w.y), float(1e-5)));
    return float(1).sub(min(min(g.x, g.y), float(1))).mul(smoothstep(float(6), float(14), cellPx));
  };
  const uGridR = uniform(4);
  const aroundSpecimen = float(1).sub(smoothstep(uGridR, uGridR.mul(1.6), length(p)));
  const grid = max(lineAt(0.1).mul(0.2), lineAt(1).mul(0.6)).mul(aroundSpecimen);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.colorNode = vec4(mix(lit(floor), vec3(0.92, 0.9, 0.84), grid.mul(0.45)), 1);
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), groundMat);
  scene.add(groundMesh);

  // --- Trunks for bracket fungi and epiphytes. ---
  const barkMat = new THREE.MeshBasicNodeMaterial();
  barkMat.colorNode = vec4(lit(mix(vec3(0.22, 0.19, 0.16), vec3(0.3, 0.27, 0.22), fract(positionWorld.y.mul(3.1).add(positionWorld.x.mul(7))).mul(0.6))), 1);
  const trunkGeo = new THREE.CylinderGeometry(TRUNK_R * 0.93, TRUNK_R * 1.1, 2.6, 24, 1);
  const trunks = new THREE.Group();
  scene.add(trunks);

  // --- Scale reference: a 1 m rule banded every 10 cm, and a 1.75 m figure. ---
  const refMat = new THREE.MeshBasicNodeMaterial();
  refMat.colorNode = vec4(lit(vec3(0.42, 0.43, 0.45)), 1);
  const figure = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 1.1, 6, 16), refMat);
  body.position.y = 0.74;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), refMat);
  head.position.y = 1.63;
  figure.add(body, head);
  const ruleMat = new THREE.MeshBasicNodeMaterial();
  ruleMat.colorNode = vec4(lit(mix(vec3(0.62, 0.08, 0.06), vec3(0.9, 0.9, 0.88), step(float(0.5), fract(positionLocal.y.add(0.5).mul(10).div(2))))), 1);
  const rule = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 10), ruleMat);
  rule.position.y = 0.5;
  const ruleGroup = new THREE.Group();
  ruleGroup.add(rule);
  const scaleRef = new THREE.Group();
  scaleRef.add(figure, ruleGroup);
  scene.add(scaleRef);

  // --- The plants: one set, or four (one per day) for the seasons view; rebuilt when the species changes. ---
  type Set = { flora: Flora; day: number | null; label: string; at: THREE.Vector3 };
  let sets: Set[] = [];
  let scans = "loading scans";
  const labelHost = document.getElementById("season-labels")!;
  const world = { height: () => ({ height: float(0), normal: vec3(0, 1, 0) }) };
  const make = (placements: FloraPlacement[]) => {
    const f = createFlora({ instances: packFlora(placements, [working]), species: [working], world });
    scene.add(f.object);
    return f;
  };
  const rebuild = () => {
    for (const s of sets) {
      scene.remove(s.flora.object);
      s.flora.dispose();
    }
    sets = [];
    trunks.clear();
    labelHost.replaceChildren();
    const spacing = seasonSpacing();
    const centres: [number, number, number | null, string][] =
      state.view === "seasons"
        ? SEASON_DAYS[working.season].map(([day, label], i) => [(i - 1.5) * spacing, 0, day, label])
        : [[0, 0, null, ""]];
    for (const [cx, cz, day, label] of centres) {
      const flora = make(group(working, cx, cz, state.view === "patch" ? "patch" : state.view === "seasons" ? "few" : "one"));
      sets.push({ flora, day, label, at: new THREE.Vector3(cx, 0, cz) });
      if (onTrunk(working)) {
        const t = new THREE.Mesh(trunkGeo, barkMat);
        t.position.set(cx, 1.3, cz);
        trunks.add(t);
      }
      if (label) {
        const el = document.createElement("div");
        el.textContent = label;
        labelHost.append(el);
      }
    }
    const first = sets[0].flora;
    void first.ready.then((ok) => {
      if (sets[0]?.flora === first) scans = ok ? "scans loaded" : "scans unavailable (drawn look)";
    });
    // The rule and the figure stand to either side, level with the plants, inside the view's frame.
    const d = viewDistance();
    const b = THREE.MathUtils.degToRad(CAMERA_BEARING);
    // (For the seasons, the rule stands in the middle of the row, a little behind it.)
    const half = Math.max(working.radius * 1.2 + 0.15, d * 0.28, onTrunk(working) ? TRUNK_R + 0.45 : 0);
    if (state.view === "seasons") ruleGroup.position.set(0, 0, -(working.radius + 0.15));
    else ruleGroup.position.set(-Math.cos(b) * half, 0, Math.sin(b) * half);
    figure.position.set(Math.cos(b) * (half + 0.4), 0, -Math.sin(b) * (half + 0.4));
    figure.visible = sizeOf(working) > 0.35 && state.view !== "seasons";
    uGridR.value = Math.max(2.5, d * 1.3);
  };

  const seasonSpacing = () => Math.max(onTrunk(working) ? 1.4 : 0.6, sizeOf(working) * 2.4);
  const viewDistance = () => {
    if (state.view === "plant") return plantDistance(working);
    if (state.view === "patch") return Math.max(4, working.radius * 10 * 1.3);
    // The four seasons in a row across the frame, with a plant's width to spare at each end.
    const halfWidth = seasonSpacing() * 1.5 + sizeOf(working) + 0.3;
    const tanHalfX = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    return Math.max(1.5, halfWidth / tanHalfX);
  };
  const setView = (view: View) => {
    const was = state.view;
    state.view = view;
    if (was !== view) dirty = true;
    const d = viewDistance();
    // (The seasons are seen square on, so the row is level across the frame.)
    const b = THREE.MathUtils.degToRad(state.view === "seasons" ? 0 : CAMERA_BEARING);
    const y = lookY(working);
    const h = state.view === "patch" ? Math.max(1.6, d * 0.45) : Math.max(0.3, y + Math.max(0.15, sizeOf(working) * 0.6));
    camera.position.set(Math.sin(b) * d, h, Math.cos(b) * d);
    controls.target.set(0, y, 0);
    controls.update();
  };

  const applyLight = () => {
    const l = LIGHT[state.light];
    sunDir(l.az, l.el, sun);
    sunTint.set(...l.tint);
    shadeTint.set(...l.shade);
    scene.background = new THREE.Color(l.sky);
    document.body.style.background = `#${l.sky.toString(16).padStart(6, "0")}`;
  };

  // --- Panel. ---
  const speciesSel = document.getElementById("species") as HTMLSelectElement;
  const editedNote = document.getElementById("edited")!;
  const presetText = document.getElementById("preset") as HTMLTextAreaElement;
  const presetMsg = document.getElementById("preset-msg")!;
  const plateCard = document.getElementById("plate-card")!;
  const plateImg = document.getElementById("plate-img") as HTMLImageElement;
  const plateCap = document.getElementById("plate-cap")!;
  const PLATES = import.meta.glob("./references/*.jpg", { eager: true, import: "default" }) as Record<string, string>;
  const plateFor = (id: string) => PLATES[`./references/${id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}.jpg`];

  const fillPicker = () => {
    speciesSel.replaceChildren();
    for (const arch of FLORA_ARCHETYPES) {
      const list = ALL_FLORA_SPECIES.filter((x) => x.archetype === arch);
      if (!list.length) continue;
      const g = document.createElement("optgroup");
      g.label = arch[0].toUpperCase() + arch.slice(1);
      for (const s of list) g.append(new Option(s.name, `shipped:${s.id}`));
      speciesSel.append(g);
    }
    if (imported.size) {
      const g = document.createElement("optgroup");
      g.label = "Imported";
      for (const s of imported.values()) g.append(new Option(s.name, `imported:${s.id}`));
      speciesSel.append(g);
    }
    speciesSel.value = `${imported.get(base.id) === base ? "imported" : "shipped"}:${base.id}`;
  };
  const message = (text: string, kind: "good" | "bad" | "" = "") => {
    presetMsg.textContent = text;
    presetMsg.className = `note ${kind}`;
  };
  const syncUrl = () => history.replaceState(null, "", `?${new URLSearchParams({ species: base.id, view: state.view, light: state.light, day: String(state.day), wind: String(state.wind) })}`);

  const segs: [string, string, () => string, (v: string) => void][] = [
    ["view-seg", "view", () => state.view, (v) => setView(v as View)],
    ["light-seg", "light", () => state.light, (v) => ((state.light = v as Light), applyLight())],
  ];
  const syncSegs = () => {
    for (const [id, attr, get] of segs) for (const b of document.getElementById(id)!.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(b.dataset[attr] === get()));
  };
  for (const [id, attr, , set] of segs) {
    document.getElementById(id)!.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("button");
      if (!b?.dataset[attr]) return;
      set(b.dataset[attr]!);
      syncSegs();
      syncUrl();
    });
  }

  const weatherFields: FieldSpec[] = [
    { key: "day", label: "Day of the year", kind: "number", slider: [1, 365], step: 1, min: 1, max: 365, integer: true, help: "For one plant and a patch; four seasons shows its own four days." },
    { key: "wind", label: "Wind", unit: "m/s", kind: "number", slider: [0, 15], step: 0.1, min: 0, max: 20 },
    { key: "wetness", label: "Wetness", kind: "number", slider: [0, 1], step: 0.01, min: 0, max: 1 },
    { key: "snow", label: "Snow", kind: "number", slider: [0, 1], step: 0.01, min: 0, max: 1 },
  ];
  const weatherForm = buildSpeciesForm(document.getElementById("weather")!, weatherFields, (key, value) => {
    (state as unknown as Record<string, unknown>)[key] = value;
    syncUrl();
  });

  let dirty = true;
  const traitForm = buildSpeciesForm(document.getElementById("traits")!, FLORA_FIELDS, (key, value) => {
    const read = parseFloraSpecies({ ...working, [key]: value });
    if (read.error !== null) {
      message(read.error, "bad");
      return;
    }
    const seasonChanged = read.species[0].season !== working.season;
    working = read.species[0];
    if (seasonChanged) state.day = showingDay(working);
    message("");
    dirty = true;
    refreshPanel();
  });

  const refreshPanel = () => {
    traitForm.show(working as unknown as Record<string, unknown>, base as unknown as Record<string, unknown>);
    weatherForm.show(state as unknown as Record<string, unknown>, state as unknown as Record<string, unknown>);
    editedNote.hidden = JSON.stringify(working) === JSON.stringify(base);
    if (document.activeElement !== presetText) presetText.value = JSON.stringify(working, null, 2);
    const url = plateFor(working.id);
    plateCard.hidden = !state.plate || !url;
    if (url && plateImg.getAttribute("src") !== url) plateImg.src = url;
    plateCap.textContent = `${working.name}${working.latin ? ` (${working.latin})` : ""} · reference plate`;
    scaleRef.visible = state.scaleRef;
  };

  const choose = (sp: FloraSpecies, keepDay = false) => {
    base = sp;
    working = { ...sp };
    if (!keepDay) state.day = showingDay(sp);
    dirty = true;
    fillPicker();
    refreshPanel();
    setView(state.view);
    syncUrl();
  };
  const importPreset = (value: unknown): string | null => {
    const read = parseFloraSpecies(value);
    if (read.error !== null) return read.error;
    for (const s of read.species) imported.set(s.id, s);
    choose(read.species[0]);
    return null;
  };

  speciesSel.addEventListener("change", () => {
    const [where, id] = speciesSel.value.split(":");
    const sp = where === "imported" ? imported.get(id) : shipped.get(id);
    if (sp) choose(sp);
  });
  document.getElementById("reset")!.addEventListener("click", () => choose(base, true));
  document.getElementById("export")!.addEventListener("click", () => {
    download(`${working.id}.flora.json`, `${JSON.stringify(working, null, 2)}\n`);
    message(`Saved ${working.id}.flora.json`, "good");
  });
  document.getElementById("copy")!.addEventListener("click", () => {
    void navigator.clipboard.writeText(JSON.stringify(working, null, 2)).then(
      () => message("Copied", "good"),
      () => message("The browser would not copy; select the text instead.", "bad"),
    );
  });
  const applyText = (text: string, from: string) => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      message(`${from} is not JSON: ${e instanceof Error ? e.message : String(e)}`, "bad");
      return;
    }
    const why = importPreset(value);
    message(why ?? `Imported ${working.name}`, why ? "bad" : "good");
  };
  document.getElementById("apply")!.addEventListener("click", () => applyText(presetText.value, "The text"));
  const fileInput = document.getElementById("import-file") as HTMLInputElement;
  fileInput.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    if (f) void f.text().then((t) => applyText(t, f.name));
    fileInput.value = "";
  });
  (document.getElementById("scale-ref") as HTMLInputElement).checked = state.scaleRef;
  (document.getElementById("plate") as HTMLInputElement).checked = state.plate;
  document.getElementById("scale-ref")!.addEventListener("change", (e) => ((state.scaleRef = (e.target as HTMLInputElement).checked), refreshPanel()));
  document.getElementById("plate")!.addEventListener("change", (e) => ((state.plate = (e.target as HTMLInputElement).checked), refreshPanel()));
  addEventListener("resize", size);

  // --- Frame. ---
  let activeForces: import("../src/index.ts").WindForce[] = [];
  const projected = new THREE.Vector3();
  const frame = (t = performance.now() / 1000) => {
    if (dirty) {
      dirty = false;
      rebuild();
    }
    controls.update();
    camera.updateMatrixWorld();
    for (const s of sets) {
      const e = s.flora.environment;
      e.sun.copy(sun);
      e.sunTint.copy(sunTint);
      e.shadeTint.copy(shadeTint);
      e.wind.set(0.8, 0.6, state.wind);
      e.day = s.day ?? state.day;
      e.wetness = state.wetness;
      e.snow = state.snow;
      s.flora.setForces(activeForces);
      s.flora.update(renderer, camera, t);
    }
    renderer.render(scene, camera);
    // Each season's label sits under its plants.
    const labels = labelHost.children;
    for (let i = 0; i < labels.length; i++) {
      projected.copy(sets[i].at).project(camera);
      const el = labels[i] as HTMLElement;
      el.style.left = `${((projected.x + 1) / 2) * canvas.clientWidth}px`;
      el.style.top = `${((1 - projected.y) / 2) * canvas.clientHeight + 10}px`;
    }
  };

  // --- The studio. ---
  type Push = { speciesId?: string; species?: unknown; view?: View; light?: Light; day?: number; wind?: number; wetness?: number; snow?: number };
  const applyPush = (s: Push): string | null => {
    if (s.species !== undefined) {
      const why = importPreset(s.species);
      if (why) return why;
    } else if (typeof s.speciesId === "string") {
      const sp = shipped.get(s.speciesId) ?? imported.get(s.speciesId);
      if (!sp) return `no species "${s.speciesId}"`;
      choose(sp);
    }
    if (s.light && LIGHTS.includes(s.light)) state.light = s.light;
    if (typeof s.day === "number" && Number.isFinite(s.day)) state.day = THREE.MathUtils.clamp(Math.round(s.day), 1, 365);
    for (const k of ["wind", "wetness", "snow"] as const) if (typeof s[k] === "number" && Number.isFinite(s[k])) state[k] = s[k]!;
    applyLight();
    setView(s.view && VIEWS.includes(s.view) ? s.view : state.view);
    syncSegs();
    refreshPanel();
    syncUrl();
    return null;
  };
  const settle = async () => {
    frame();
    await Promise.race([Promise.all(sets.map((s) => s.flora.ready)), new Promise((r) => setTimeout(r, 4000))]);
    // (Draws itself: a tab out of view gets no animation frames, and a capture must work there too.)
    for (let i = 0; i < 3; i++) {
      frame();
      await yieldToPage();
    }
  };
  connectStudio<Push & Record<string, unknown>>(import.meta.hot, {
    channel: "flora",
    onPush: (s) => {
      const why = applyPush(s);
      if (why) message(`Studio push refused: ${why}`, "bad");
    },
    onCapture: async (ask): Promise<StudioCaptureReply> => {
      const before = { working, base, state: { ...state } };
      const why = applyPush(ask);
      if (why) return { ok: false, error: why };
      const shots: StudioShot[] = [];
      for (const v of (ask.views ?? ["plant", "seasons"]).filter((x): x is View => (VIEWS as readonly string[]).includes(x))) {
        setView(v);
        await settle();
        frame();
        shots.push(canvasShot(canvas, v, ask.maxPx ?? 768));
      }
      const season = evalFloraSeason(working.season, state.day);
      const reply: StudioCaptureReply = { ok: true, shots, species: working.name, scans, day: state.day, season };
      if (ask.keepState !== true) {
        Object.assign(state, before.state);
        base = before.base;
        working = before.working;
        dirty = true;
        applyLight();
        setView(state.view);
        syncSegs();
        fillPicker();
        refreshPanel();
        syncUrl();
      }
      return reply;
    },
  });

  applyLight();
  fillPicker();
  refreshPanel();
  setView(state.view);
  syncSegs();
  syncUrl();

  let frames = 0;
  let lastReport = performance.now();
  renderer.setAnimationLoop((now: number) => {
    if (!innerWidth || !innerHeight) return;
    if (canvas.width === 0) size();
    frame(now / 1000);
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const n = sets.reduce((a, s) => a + s.flora.totalCount, 0);
      const s = evalFloraSeason(working.season, state.day);
      const when = state.view === "seasons" ? "four days" : `day ${state.day} (growth ${s.scale.toFixed(2)}, bloom ${s.bloom.toFixed(2)}, autumn ${s.autumn.toFixed(2)})`;
      status.textContent = `${working.name} · ${n} plant${n === 1 ? "" : "s"} · ${when} · ${scans} · ${fps.toFixed(0)} fps`;
    }
  });

  (window as unknown as Record<string, unknown>).__floraLab = {
    state,
    get working() {
      return working;
    },
    get sets() {
      return sets;
    },
    renderer,
    frame,
    settle,
    setForces(forces: import("../src/index.ts").WindForce[]) {
      activeForces = [...forces];
    },
    applyPush,
    importPreset,
  };

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    for (const s of sets) s.flora.dispose();
    controls.dispose();
    for (const g of [groundMesh.geometry, trunkGeo, body.geometry, head.geometry, rule.geometry]) g.dispose();
    for (const m of [groundMat, barkMat, refMat, ruleMat]) m.dispose();
    renderer.dispose();
  });
}

main();
