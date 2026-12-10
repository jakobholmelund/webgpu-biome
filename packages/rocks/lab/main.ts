// The rock lab: pick a species, change its settings, see it near and far under four lights, beside a person
// and a ranging pole, against its reference plate; export or import it as a preset. Everything it draws goes
// through the package's public API (`createRocks`, `packRocks`) and every preset through `parseRockSpecies`.
//
// Page settings: ?species=<id>&view=near|distant|telephoto&light=morning|noon|backlit|overcast
//                &ground=flat|slope&layout=group|single
// The MCP studio (`pnpm --filter webgpu-rocks mcp`) pushes species and settings and captures views.

import * as THREE from "three/webgpu";
import { abs, float, fract, fwidth, length, max, min, mix, normalWorld, positionLocal, positionWorld, smoothstep, step, uniform, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import "../../../tooling/studio/lab.css";
import { type FieldSpec, buildSpeciesForm, download, uncoveredKeys } from "../../../tooling/studio/form.ts";
import { type StudioCaptureReply, type StudioShot, canvasShot, connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";
import {
  ALL_ROCK_SPECIES,
  ROCK_ARCHETYPES,
  ROCK_LOOKS,
  ROCK_PRESETS,
  ROCK_SPECIES_RULES,
  type RockLook,
  type RockPlacement,
  type RockSpecies,
  type Rocks,
  applyRockPreset,
  createRocks,
  packRocks,
  parseRockSpecies,
} from "../src/index.ts";
import { LITHOLOGY_LABEL, ROCK_FIELDS } from "./fields.ts";

// --- What the page shows. ---
const VIEWS = ["near", "distant", "telephoto"] as const;
const LIGHTS = ["morning", "noon", "backlit", "overcast"] as const;
const GROUNDS = ["flat", "slope"] as const;
const LAYOUTS = ["group", "single"] as const;
const PRESETS = ["desktop", "phone"] as const;
type View = (typeof VIEWS)[number];
type Light = (typeof LIGHTS)[number];
type Ground = (typeof GROUNDS)[number];
type Layout = (typeof LAYOUTS)[number];
type PresetName = (typeof PRESETS)[number];

const q = new URLSearchParams(location.search);
const pick = <T extends string>(k: string, all: readonly T[], d: T): T => (all as readonly string[]).includes(q.get(k) ?? "") ? (q.get(k) as T) : d;
const state = {
  view: pick("view", VIEWS, "near"),
  light: pick("light", LIGHTS, "morning"),
  ground: pick("ground", GROUNDS, "flat"),
  layout: pick("layout", LAYOUTS, "group"),
  look: pick("look", ROCK_LOOKS, "real"),
  preset: pick("preset", PRESETS, "desktop"),
  scaleRef: q.get("scaleRef") !== "0",
  plate: q.get("plate") !== "0",
  wetness: 0.1,
  snow: 0,
  moss: 1,
  lichen: 0.45,
};

// --- The species being edited, and what it started as. ---
const shipped = new Map(ALL_ROCK_SPECIES.map((s) => [s.id, s]));
const imported = new Map<string, RockSpecies>();
const clone = (s: RockSpecies): RockSpecies => ({ ...s });
let base: RockSpecies = shipped.get(q.get("species") ?? "") ?? ALL_ROCK_SPECIES[0];
let working: RockSpecies = clone(base);

// --- Light: sun direction from azimuth (degrees clockwise from north, -z) and elevation. ---
const CAMERA_BEARING = 35; // the near view looks from this bearing (degrees, clockwise from north)
const LIGHT: Record<Light, { az: number; el: number; tint: [number, number, number]; shade: [number, number, number]; sky: number }> = {
  morning: { az: CAMERA_BEARING + 85, el: 11, tint: [1.32, 1.02, 0.72], shade: [0.5, 0.6, 0.86], sky: 0xb7c3cf },
  noon: { az: 190, el: 62, tint: [1.14, 1.04, 0.86], shade: [0.6, 0.7, 0.88], sky: 0x9fb8d2 },
  backlit: { az: CAMERA_BEARING + 180, el: 17, tint: [1.25, 1.06, 0.82], shade: [0.55, 0.64, 0.86], sky: 0xc6cbd0 },
  overcast: { az: 180, el: 50, tint: [0.62, 0.64, 0.67], shade: [0.95, 0.98, 1.04], sky: 0xb4b8bc },
};
const sunDir = (az: number, el: number, out: THREE.Vector3) => {
  const a = THREE.MathUtils.degToRad(az);
  const e = THREE.MathUtils.degToRad(el);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
};

// --- Ground: flat, or rising to the east at 20°. ---
const SLOPE_20 = Math.tan(THREE.MathUtils.degToRad(20));
const slopeK = () => (state.ground === "slope" ? SLOPE_20 : 0);
const groundAt = (x: number) => slopeK() * x;

/** How far the near view stands from the hero (m). */
const nearDistance = (sp: RockSpecies) => Math.max(3.4, Math.max(sp.height, sp.radius) * 3.2 + 1.8);

/** The stones laid out for a species: the hero at the origin, then companions in its own radii. */
function layoutFor(sp: RockSpecies, layout: Layout): RockPlacement[] {
  const r = sp.radius;
  const hero: RockPlacement = { x: 0, z: 0, species: 0, scale: 1, yaw: 0.4, seed: 503 };
  if (layout === "single") return [hero];
  const at = (x: number, z: number, scale: number, yaw: number, i: number): RockPlacement => ({ x: x * r, z: z * r, species: 0, scale, yaw, seed: 503 + i * 173 });
  if (sp.archetype === "cliff") {
    return [hero, at(-1.25, -0.75, 0.85, -0.42, 1), at(1.2, -0.7, 0.82, 0.48, 2), at(-2.2, -1.55, 0.7, -0.8, 3), at(2.1, -1.45, 0.68, 0.75, 4)];
  }
  if (sp.archetype === "erratic") {
    return [hero, at(-2.3, -1.3, 0.62, 1.7, 1), at(2.2, -1.1, 0.55, 3.1, 2), at(-1.2, -3.1, 0.45, 4.9, 3), at(1.6, -3.2, 0.42, 0.9, 4)];
  }
  // Talus and cobbles: each stone is a bed of them, so a few beds side by side.
  return [hero, at(-1.45, -0.6, 0.9, 1.6, 1), at(1.5, -0.45, 0.92, 2.7, 2), at(-0.75, 1.1, 0.8, 4.2, 3), at(0.95, 1.0, 0.78, 5.1, 4), at(-2.7, -1.75, 0.72, 0.9, 5), at(2.75, -1.65, 0.75, 3.6, 6)];
}

function main(): void {
  const status = document.getElementById("status")!;
  if (!("gpu" in navigator)) {
    status.textContent = "This browser has no WebGPU.";
    return;
  }
  const missing = uncoveredKeys(ROCK_SPECIES_RULES, ROCK_FIELDS);
  if (missing.length) console.error(`rock lab: no control for ${missing.join(", ")}`);
  void start(status);
}

async function start(status: HTMLElement): Promise<void> {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  // (The canvas fills what the panel leaves: see lab.css.)
  const size = () => {
    renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
    camera.aspect = (canvas.clientWidth || innerWidth) / Math.max(1, canvas.clientHeight || innerHeight);
    camera.updateProjectionMatrix();
  };
  await renderer.init();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 3000);
  if (innerWidth && innerHeight) size();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;

  // --- Light shared by the rocks and the lab's own ground and props. ---
  const sun = new THREE.Vector3();
  const sunTint = new THREE.Vector3();
  const shadeTint = new THREE.Vector3();
  const uSun = uniform(sun);
  const uSunTint = uniform(sunTint);
  const uShade = uniform(shadeTint);
  const lit = (albedo: THREE.Node<"vec3">) => albedo.mul(mix(uShade.mul(0.62), uSunTint, max(normalWorld.dot(uSun), 0)));

  // --- The ground: soil and short turf with a 1 m grid (5 m lines stronger), fading out with distance. ---
  const uGrid = uniform(1);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  const p = positionWorld.xz;
  const turf = mix(vec3(0.27, 0.24, 0.18), vec3(0.19, 0.24, 0.12), smoothstep(float(-0.6), float(0.6), p.x.mul(0.37).sin().mul(p.y.mul(0.29).cos())));
  // (A line fades out as its cells shrink below a dozen pixels, so a zoomed or distant grid does not shimmer.)
  const lineAt = (period: number) => {
    const w = fwidth(p.div(period));
    const g = abs(fract(p.div(period).sub(0.5)).sub(0.5)).div(w);
    const cellPx = float(1).div(max(max(w.x, w.y), float(1e-5)));
    return float(1).sub(min(min(g.x, g.y), float(1))).mul(smoothstep(float(6), float(14), cellPx));
  };
  // (Only about the specimen: out to `uGridR` metres from it, where the scale is wanted.)
  const uGridR = uniform(12);
  const aroundSpecimen = float(1).sub(smoothstep(uGridR, uGridR.mul(1.6), length(p)));
  const grid = max(lineAt(1).mul(0.35), lineAt(5).mul(0.7)).mul(aroundSpecimen).mul(uGrid);
  groundMat.colorNode = vec4(mix(lit(turf), vec3(0.92, 0.9, 0.84), grid.mul(0.5)), 1);
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600, 1, 1).rotateX(-Math.PI / 2), groundMat);
  scene.add(groundMesh);
  const placeGround = () => {
    groundMesh.rotation.set(0, 0, Math.atan(slopeK()));
    groundMesh.updateMatrixWorld();
  };

  // --- The scale reference: a 1.75 m figure and a 2 m ranging pole banded every 0.5 m. ---
  const scaleRef = new THREE.Group();
  const figureMat = new THREE.MeshBasicNodeMaterial();
  figureMat.colorNode = vec4(lit(vec3(0.42, 0.43, 0.45)), 1);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 1.1, 6, 16), figureMat);
  body.position.y = 0.74;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), figureMat);
  head.position.y = 1.63;
  const figure = new THREE.Group();
  figure.add(body, head);
  const poleMat = new THREE.MeshBasicNodeMaterial();
  const band = step(float(0.5), fract(positionLocal.y.add(1)));
  poleMat.colorNode = vec4(lit(mix(vec3(0.62, 0.08, 0.06), vec3(0.9, 0.9, 0.88), band)), 1);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2, 12), poleMat);
  pole.position.y = 1;
  const poleGroup = new THREE.Group();
  poleGroup.add(pole);
  scaleRef.add(figure, poleGroup);
  scene.add(scaleRef);

  // --- The rocks: rebuilt from the working species whenever it changes. ---
  let rocks: Rocks | null = null;
  let scans = "loading scans";
  const rebuild = () => {
    if (rocks) {
      scene.remove(rocks.object);
      rocks.dispose();
    }
    const placements = layoutFor(working, state.layout);
    const k = slopeK();
    rocks = createRocks({
      instances: packRocks(placements, [working], groundAt),
      species: [working],
      look: state.look,
      world: { ground: (xz) => xz.x.mul(k) },
    });
    applyRockPreset(rocks, ROCK_PRESETS[state.preset]);
    const made = rocks;
    void made.ready.then((ok) => {
      if (made === rocks) scans = ok ? "scans loaded" : "scans unavailable (placeholder look)";
    });
    scene.add(rocks.object);
    // The scale reference stands beside the hero, on the ground.
    // (Either side of the hero as the near view sees it, a little towards the camera.)
    const r = working.radius;
    const b = THREE.MathUtils.degToRad(CAMERA_BEARING);
    const side = (d: number, toward: number) => [Math.cos(b) * d + Math.sin(b) * toward, -Math.sin(b) * d + Math.cos(b) * toward] as const;
    // (Level with the hero, out to either side by a share of the near view's distance, so both stand
    // inside its frame at the hero's own distance and compare with it directly.)
    const d = nearDistance(working);
    const lateral = Math.max(r * 1.1 + 0.35, d * 0.3);
    const [fx, fz] = side(lateral, 0);
    const [px, pz] = side(-lateral, 0);
    uGridR.value = Math.max(8, d * 1.4);
    figure.position.set(fx, 0, fz);
    poleGroup.position.set(px, 0, pz);
    for (const g of [figure, poleGroup]) g.position.y = groundAt(g.position.x);
  };

  // --- Camera: near (a few of its sizes away), distant (half its draw distance), telephoto (distant, zoomed). ---
  const setView = (view: View) => {
    state.view = view;
    const bearing = THREE.MathUtils.degToRad(CAMERA_BEARING);
    const nearD = nearDistance(working);
    const d = view === "near" ? nearD : THREE.MathUtils.clamp(working.maxRange * 0.55, 30, 600);
    const x = Math.sin(bearing) * d;
    const z = Math.cos(bearing) * d;
    const eye = view === "near" ? Math.max(1.6, working.height * 0.7) : 1.7;
    camera.position.set(x, groundAt(x) + eye, z);
    controls.target.set(0, working.height * 0.38, 0);
    camera.zoom = view === "telephoto" ? d / nearD : 1;
    camera.updateProjectionMatrix();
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
    for (const arch of ROCK_ARCHETYPES) {
      const group = document.createElement("optgroup");
      group.label = arch[0].toUpperCase() + arch.slice(1);
      for (const s of ALL_ROCK_SPECIES.filter((x) => x.archetype === arch)) group.append(new Option(s.name, `shipped:${s.id}`));
      speciesSel.append(group);
    }
    if (imported.size) {
      const group = document.createElement("optgroup");
      group.label = "Imported";
      for (const s of imported.values()) group.append(new Option(s.name, `imported:${s.id}`));
      speciesSel.append(group);
    }
    speciesSel.value = `${imported.get(base.id) === base ? "imported" : "shipped"}:${base.id}`;
  };

  const message = (text: string, kind: "good" | "bad" | "" = "") => {
    presetMsg.textContent = text;
    presetMsg.className = `note ${kind}`;
  };

  const syncUrl = () => {
    const u = new URLSearchParams({ species: base.id, view: state.view, light: state.light, ground: state.ground, layout: state.layout, look: state.look, preset: state.preset });
    history.replaceState(null, "", `?${u}`);
  };

  const segs: [string, string, () => string, (v: string) => void][] = [
    ["view-seg", "view", () => state.view, (v) => setView(v as View)],
    ["light-seg", "light", () => state.light, (v) => ((state.light = v as Light), applyLight())],
    ["ground-seg", "ground", () => state.ground, (v) => ((state.ground = v as Ground), placeGround(), (dirty = true), setView(state.view))],
    ["layout-seg", "layout", () => state.layout, (v) => ((state.layout = v as Layout), (dirty = true))],
    ["look-seg", "look", () => state.look, (v) => ((state.look = v as RockLook), (dirty = true))],
    ["preset-seg", "preset", () => state.preset, (v) => ((state.preset = v as PresetName), rocks && applyRockPreset(rocks, ROCK_PRESETS[state.preset]))],
  ];
  const syncSegs = () => {
    for (const [id, attr, get] of segs) {
      for (const b of document.getElementById(id)!.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(b.dataset[attr] === get()));
    }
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

  const weatherHost = document.getElementById("weather")!;
  const weatherFields: FieldSpec[] = [
    { key: "wetness", label: "Wetness", kind: "number", slider: [0, 1], step: 0.01, min: 0, max: 1 },
    { key: "moss", label: "Moss", kind: "number", slider: [0, 2], step: 0.01, min: 0, max: 2, help: "Over the whole scene, times each species' own moss." },
    { key: "lichen", label: "Lichen", kind: "number", slider: [0, 1], step: 0.01, min: 0, max: 1 },
    { key: "snow", label: "Snow", kind: "number", slider: [0, 1], step: 0.01, min: 0, max: 1 },
  ];
  const weatherForm = buildSpeciesForm(weatherHost, weatherFields, (key, value) => {
    (state as unknown as Record<string, unknown>)[key] = value;
  });

  let dirty = true;
  const traitForm = buildSpeciesForm(document.getElementById("traits")!, ROCK_FIELDS, (key, value) => {
    const next = { ...working, [key]: value };
    const read = parseRockSpecies(next);
    if (read.error !== null) {
      message(read.error, "bad");
      return;
    }
    working = read.species[0];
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
    plateCap.textContent = `${working.name} · reference plate · ${LITHOLOGY_LABEL[working.scanLayer] ?? ""}`;
    scaleRef.visible = state.scaleRef;
  };

  const choose = (sp: RockSpecies) => {
    base = sp;
    working = clone(sp);
    dirty = true;
    fillPicker();
    refreshPanel();
    setView(state.view);
    syncUrl();
  };

  /** Take a preset (one species or a list): every species is kept under Imported, the first is shown. */
  const importPreset = (value: unknown): string | null => {
    const read = parseRockSpecies(value);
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
  document.getElementById("reset")!.addEventListener("click", () => choose(base));
  document.getElementById("export")!.addEventListener("click", () => {
    download(`${working.id}.rock.json`, `${JSON.stringify(working, null, 2)}\n`);
    message(`Saved ${working.id}.rock.json`, "good");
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
  const frame = () => {
    if (dirty) {
      dirty = false;
      rebuild();
    }
    controls.update();
    camera.updateMatrixWorld();
    const r = rocks!;
    r.environment.sun.copy(sun);
    r.environment.sunTint.copy(sunTint);
    r.environment.shadeTint.copy(shadeTint);
    r.environment.wetness = state.wetness;
    r.environment.snow = state.snow;
    r.environment.moss = state.moss;
    r.environment.lichen = state.lichen;
    r.update(renderer, camera);
    renderer.render(scene, camera);
  };

  // --- The studio: pushes and captures from the MCP server, through the same validator as the panel. ---
  type Push = { speciesId?: string; species?: unknown; view?: View; light?: Light; ground?: Ground; layout?: Layout; look?: RockLook; preset?: PresetName; wetness?: number; snow?: number; moss?: number; lichen?: number };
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
    if (s.ground && GROUNDS.includes(s.ground) && s.ground !== state.ground) ((state.ground = s.ground), placeGround(), (dirty = true));
    if (s.layout && LAYOUTS.includes(s.layout) && s.layout !== state.layout) ((state.layout = s.layout), (dirty = true));
    if (s.look && ROCK_LOOKS.includes(s.look) && s.look !== state.look) ((state.look = s.look), (dirty = true));
    if (s.preset && PRESETS.includes(s.preset)) ((state.preset = s.preset), rocks && applyRockPreset(rocks, ROCK_PRESETS[state.preset]));
    for (const k of ["wetness", "snow", "moss", "lichen"] as const) if (typeof s[k] === "number" && Number.isFinite(s[k])) state[k] = s[k]!;
    applyLight();
    setView(s.view && VIEWS.includes(s.view) ? s.view : state.view);
    syncSegs();
    refreshPanel();
    syncUrl();
    return null;
  };
  const settle = async () => {
    frame();
    await Promise.race([rocks!.ready, new Promise((r) => setTimeout(r, 4000))]);
    // (Draws itself: a tab out of view gets no animation frames, and a capture must work there too.)
    for (let i = 0; i < 3; i++) {
      frame();
      await yieldToPage();
    }
  };
  connectStudio<Push & Record<string, unknown>>(import.meta.hot, {
    channel: "rocks",
    onPush: (s) => {
      const why = applyPush(s);
      if (why) message(`Studio push refused: ${why}`, "bad");
    },
    onCapture: async (ask): Promise<StudioCaptureReply> => {
      const before = { working, base, state: { ...state } };
      const why = applyPush(ask);
      if (why) return { ok: false, error: why };
      const shots: StudioShot[] = [];
      const views = (ask.views ?? ["near", "distant"]).filter((v): v is View => (VIEWS as readonly string[]).includes(v));
      for (const v of views) {
        setView(v);
        await settle();
        frame();
        shots.push(canvasShot(canvas, v, ask.maxPx ?? 768));
      }
      const reply: StudioCaptureReply = { ok: true, shots, species: working.name, scans };
      if (ask.keepState !== true) {
        Object.assign(state, before.state);
        base = before.base;
        working = before.working;
        dirty = true;
        placeGround();
        applyLight();
        setView(state.view);
        syncSegs();
        fillPicker();
        refreshPanel();
      }
      return reply;
    },
  });

  // --- Go. ---
  placeGround();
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
    frame();
    frames++;
    if (now - lastReport > 1000) {
      const fps = (frames * 1000) / (now - lastReport);
      frames = 0;
      lastReport = now;
      const d = camera.position.distanceTo(controls.target);
      status.textContent = `${working.name} · ${rocks!.totalCount} stone${rocks!.totalCount === 1 ? "" : "s"} · camera ${d.toFixed(d < 10 ? 1 : 0)} m${camera.zoom !== 1 ? ` ×${camera.zoom.toFixed(1)}` : ""} · ${scans} · ${fps.toFixed(0)} fps`;
    }
  });

  // For checking the lab by script (a pane out of view draws no frames of its own).
  (window as unknown as Record<string, unknown>).__rockLab = {
    state,
    get working() {
      return working;
    },
    get rocks() {
      return rocks;
    },
    renderer,
    frame,
    settle,
    applyPush,
    importPreset,
  };

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    rocks?.dispose();
    controls.dispose();
    for (const m of [groundMesh, body, head, pole]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    renderer.dispose();
  });
}

main();
