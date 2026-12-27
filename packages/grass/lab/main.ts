// The grass lab: a plot of ground, the package's grass on it, and a panel
// that edits the species, the style and the field while you look.
//
// It uses the package through its public face only (../src/index.ts), as a
// stranger's project would: what the lab cannot do through that, the
// package cannot do.
//
//   pnpm exec vite, then /grass/lab/
//   ?plot=3      the whole plot one species (its row)
//   ?eye=0.15    start at this eye height (m)
//   ?show=blade  start on a specimen: blade, plant, tuft or clump
//   ?scene=links-in-seed&show=clump&overhead  start above the fescue
//   ?living=off  use the original field and leaf shaders
//   ?scene=golf-green&camera=putt&condition=dew   one lie, five views
//   &materials=generated   start with the Golf Turf pictures (M to switch)
//   &materials=full        include normal, roughness and occlusion maps
//   &canopy=on             directional canopy lighting and subpixel filtering (C)
//   &stillwater=on        temporal reconstruction and adaptive blades (T)
//   &camera=green-collar  inspect a cut line without moving the ball
//   &macro=on             close-up blade shape, lighting and motion filtering (R)
//   &edges=on             Mowing Edges (X), includes Course Scale
//   &course=on            Course Scale (B)
//   &truth=on             Ground Truth (V)
//   &rough=off   compare the tall cut without Living Rough
//   &turf=off    compare that cut without the turf and ball changes

import * as THREE from "three/webgpu";
import { dot, float, length, max, mix, normalWorld, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import GUI from "three/addons/libs/lil-gui.module.min.js";
import { DEFAULT_TRANSITIONS, FLOWERS, GRASS_PRESETS, applyPreset, GRASSES, type GrassDistance, type GrassName, type GrassTransitions, MAX_BLOOMS, MAX_LEAF_TEXTURES, TURF_SPECIES, finePlace, grassRanks, probePlacement, rankOf, resolveDistance, resolveTransitions, type Species, type SpecimenKind, checkSpecies, cloneSpecies, createGrass, createStillwater, parseSpecies, heightAt, heightGrid, mowStripes, MOW_PATTERNS, speciesMap, thingMiddleFor } from "../src/index";
import { LEAF_ART } from "./leafart";
import { turfContacts, type ContactAction } from "./contact";
import { BALL_RADIUS, ballMaterial, ballShadow } from "./ball";
import { TURF_SHOTS, studyCamera, type TurfShot } from "./turfStudy";
import { golfMaterials } from "./materials";
import { CONDITIONS, conditionKey, conditionSpecies, courseMower, turfWear, type Condition } from "./turf";
import { type PlotLayout, TURF_LAYOUT, makeHeights, makeMap } from "./world";
import { SCENES, TURF_VIEWS, TURF_INSPECTIONS, type TurfInspection, type TurfView, type Scene } from "./scenes";
import { type ReferenceCard, type StudioRefView, referencesForSpecies } from "./reference";
import { connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";

// (v2: a leaf's width became its whole breadth, where it had been half of it.)
// (v3: the lab starts from the named turf grasses, eight of them.)
const STORE_KEY = "grass-lab-preset-v3";
/** Which lab this is, shown in the status strip: so a picture of it says what was drawn. Change it with the grass. */
const LAB_BUILD = "b99";
const query = new URLSearchParams(location.search);
/** The most species a scene of the lab's has. */
const LAB_ROWS = 16;

interface Preset {
  version: 1;
  species: Species[];
  style: { broad: number; flat: number };
  look: { clumpSize: number; macro: number; edgeWobble: number; groundShade: number; stripes?: number; growth?: number; mown?: boolean; wet?: number };
  distance?: Partial<GrassDistance>;
  transitions?: Partial<GrassTransitions>;
}

function fail(text: string): never {
  document.getElementById("fail-text")!.textContent = text;
  document.getElementById("fail")!.classList.add("on");
  throw new Error(text);
}

async function start() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const study = document.getElementById("green-study") as HTMLDialogElement;
  const studies = import.meta.glob<string>(["./reference/green-{low,high}.jpg", "./reference/collar.jpg"], { eager: true, query: "?url", import: "default" });
  const studyUrl = (key: TurfShot) => studies[key === "collar" ? "./reference/collar.jpg" : `./reference/green-${key}.jpg`];
  const shotsFor = (scene?: string) => {
    const shots: [string, TurfShot][] = scene === "golf-collar" ? [["High angle", "collar"]]
      : scene === "golf-green" ? [["Low angle", "low"], ["High angle", "high"]] : [];
    return shots.filter(([, key]) => studyUrl(key));
  };
  if (!("gpu" in navigator)) fail("This page needs WebGPU, which this browser does not have.");
  // (Timestamps: the graphics card times its own passes, for the benchmark. They cost a little.)
  // (Not see-through: a far leaf is drawn with less than its whole pixel (alpha to coverage), and on a
  // canvas that keeps its alpha the page behind shows through those pixels as pale flecks.)
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, trackTimestamp: true });
  try {
    await renderer.init();
  } catch (err) {
    fail(`WebGPU could not be started here: ${err instanceof Error ? err.message : String(err)}`);
  }
  // (For checking by script: the card's first few complaints, which come before a flood of their echoes.)
  const gpuErrors: string[] = [];
  (window as unknown as Record<string, unknown>).__gpuErrors = gpuErrors;
  (renderer.backend as unknown as { device?: GPUDevice }).device?.addEventListener("uncapturederror", (e) => {
    if (gpuErrors.length < 5) gpuErrors.push((e as GPUUncapturedErrorEvent).error.message);
  });
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) fail("This page needs WebGPU; only WebGL is available here.");
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  // The sky: pale at the horizon (the haze the plot fades into), bluer overhead, lighter about the sun.
  const SKY = new THREE.Color("#c6d6e2");
  const OVERHEAD = new THREE.Color("#5f93cf");
  const DUSK = new THREE.Color("#ecd3b6");
  const DEEP = new THREE.Color("#4672b4");
  const scene = new THREE.Scene();
  scene.background = SKY;
  scene.fog = new THREE.Fog(SKY, 38, 120);
  const skySun = uniform(new THREE.Vector3(0, 1, 0));
  // (And the hour shows in it: a low sun warms the horizon on its own side and deepens the blue overhead,
  // and warms the light on the grass with it. See `tick`.)
  const skyHorizon = uniform(SKY.clone());
  const skyOverhead = uniform(OVERHEAD.clone());
  const skyLow = uniform(0);
  const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  {
    const up = normalize(positionGeometry);
    const blue = mix(skyHorizon, skyOverhead, pow(smoothstep(float(0), float(0.75), up.y), float(0.6)));
    const toSun = max(dot(up, skySun), float(0));
    const glare = vec3(1.0, 0.93, 0.78).mul(pow(toSun, float(6)).mul(0.22).add(pow(toSun, float(220)).mul(1.4)));
    // (The glow of a low sun: along the horizon, on the sun's side of the sky.)
    const sunFlat = normalize(vec3(skySun.x, 0, skySun.z).add(vec3(1e-4, 0, 0)));
    const upFlat = normalize(vec3(up.x, 0, up.z).add(vec3(1e-4, 0, 0)));
    const glow = vec3(1.0, 0.62, 0.3).mul(pow(max(dot(upFlat, sunFlat), float(0)), float(2.5))).mul(float(1).sub(smoothstep(float(0), float(0.4), up.y))).mul(skyLow).mul(0.5);
    skyMat.colorNode = vec4(blue.add(glare.add(glow).mul(smoothstep(float(-0.02), float(0.04), up.y))), 1);
  }
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 400);

  // The plot, and the package's grass on it.
  const heights = makeHeights();
  const plotAsked = query.get("plot");
  const field = { plot: plotAsked !== null && Number.isInteger(Number(plotAsked)) ? Number(plotAsked) : -1 };
  let species = cloneSpecies(TURF_SPECIES);
  let plotLayout: PlotLayout = TURF_LAYOUT;
  let plotGrid = makeMap(field.plot >= 0 ? field.plot : null, species.length, plotLayout);
  // (Room for as many species as the lab's largest scene has, and no more: a channel to each, four to a texture.)
  const map = speciesMap(plotGrid, LAB_ROWS);
  // (Mown up and down the strip of turf, a little off its line, by a mower two and a half metres wide.)
  const mow = mowStripes({ width: 2.5, heading: 12 });
  // The host's own light over the grass (`GrassOptions.world`): here, clouds' shadows drifting across.
  const clouds = { on: false };
  const uClouds = uniform(new THREE.Vector2(0, 0));
  const cloudShade = (xz: THREE.Node<"vec2">) => {
    const t = uClouds.y;
    const sum = sin(xz.x.mul(0.11).add(t.mul(0.3))).add(sin(xz.y.mul(0.09).sub(t.mul(0.21)))).add(sin(xz.x.add(xz.y).mul(0.05).add(t.mul(0.1))));
    return mix(float(1), float(1).sub(smoothstep(float(0.5), float(1.3), sum).mul(0.85)), uClouds.x);
  };
  const livingFields = query.get("living") !== "off";
  const turf = livingFields && query.get("turf") !== "off";
  const shade = ballShadow(skySun);
  const marks = turfWear();
  const materials = golfMaterials(skySun);
  const course = courseMower(mow);
  const world = turf ? {
    sun: (xz: THREE.Node<"vec2">) => cloudShade(xz).mul(shade.sun(xz)), sky: shade.sky,
    wear: marks.wear, wearColor: materials.wearColor, tint: materials.tint, groundLight: materials.groundLight,
  } : { sun: cloudShade };
  const grass = createGrass({ livingFields: livingFields && { cutTurf: turf, canopy: turf, stillwater: turf, groundTruth: turf, courseScale: turf, mowingEdges: turf, macroRealism: turf, turfDetail: turf, livingRough: turf }, height: heightGrid(heights), map, mow: turf ? course.source : mow, species, world });
  grass.look.canopy = false;
  grass.look.stillwater = false;
  grass.look.groundTruth = false;
  grass.look.courseScale = false;
  grass.look.macroRealism = false;
  scene.add(grass.object);

  // The ground: the plot's heights as a mesh, coloured and lit as the grass on it is.
  let ground!: THREE.Mesh;
  {
    const { nx, nz, x0, z0, cell } = heights;
    const pos = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) pos.set([x0 + i * cell, heights.heights[j * nx + i], z0 + j * cell], (j * nx + i) * 3);
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let o = 0;
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        idx.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], o);
        o += 6;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicNodeMaterial();
    // (`?hostground`: as a host with its own ground would have it, one flat colour of the host's with the stand's shading over it: `groundShade`.)
    const at = vec2(positionWorld.x, positionWorld.z);
    mat.colorNode = new URLSearchParams(location.search).has("hostground")
      ? vec4(vec3(0.1, 0.19, 0.05).mul(grass.groundShade(at)).mul(grass.light(normalWorld)), 1)
      : vec4(grass.groundColor(at).mul(grass.light(normalWorld)), 1);
    ground = new THREE.Mesh(geo, mat);
    scene.add(ground);
  }

  // (For checking by script, `__grassLab.cutAway`: how near the eye anything is drawn on the plot, m. Further
  // than the eye's own few centimetres, it cuts away the grass between the eye and what it looks at.)
  const cutAway = { near: 0.02 };
  // The view: an eye carried over the ground at a height.
  const eyeAsked = Number(query.get("eye"));
  const view = { x: 10.6, z: 21, eye: eyeAsked > 0 ? eyeAsked : 0.5, yaw: 0.36, pitch: -0.13, fov: 50 };
  // (?at=x,z,eye,yaw,pitch,fov: exactly a view, as "Copy view" writes it.)
  const atAsked = (query.get("at") ?? "").split(",").map(Number);
  const requestedView = atAsked.length === 6 && atAsked.every(Number.isFinite) ? {
    x: atAsked[0], z: atAsked[1], eye: atAsked[2], yaw: atAsked[3], pitch: atAsked[4], fov: atAsked[5],
  } : undefined;
  Object.assign(view, requestedView);
  // (A sun a third of the way up and off to one side: light that rakes the grass and comes through it.)
  const light = { sunAzimuth: 300, sunElevation: 32, windHeading: 70, windSpeed: 3 };
  const sunAsked = (query.get("sun") ?? "").split(",").map(Number);
  if (sunAsked.length === 2 && sunAsked.every(Number.isFinite)) [light.sunAzimuth, light.sunElevation] = sunAsked;
  const show = { tufts: true, fineLeaves: true };

  // The bench: a little grass on its own on a stand, in place of the plot, turned about by dragging.
  const BENCH_AT = { x: 0, y: heightAt(heights, 0, 0), z: 0 };
  const specimen = grass.createSpecimen(BENCH_AT);
  scene.add(specimen.object);

  // A golf ball, for the scenes that have something lying in the grass.
  const skyFill = uniform(0.82);
  const ballMat = turf ? ballMaterial(skySun, skyFill) : new THREE.MeshBasicNodeMaterial();
  if (!turf) ballMat.colorNode = vec4(vec3(0.93).mul(grass.light(normalWorld)), 1);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 80, 48), ballMat);
  ball.visible = false;
  let ballOn = false;
  scene.add(ball);
  /** The ball as it is set: there or not, how far before the eye, how much of it stands above the grass, how much the grass before it is kept clear of. */
  const ballSet = { on: false, ahead: 0.45, showing: 0.47, uncover: 0.55 };
  const placeBall = (x = view.x - Math.sin(view.yaw) * ballSet.ahead, z = view.z - Math.cos(view.yaw) * ballSet.ahead) => {
    ballOn = ballSet.on;
    if (!ballSet.on) {
      shade.centre.value.w = 0;
      return grass.setThings([]);
    }
    const id = plotGrid.ids[Math.floor((z - plotGrid.z0) / plotGrid.cell) * plotGrid.nx + Math.floor((x - plotGrid.x0) / plotGrid.cell)];
    const tall = species[id]?.height ?? 0;
    const middle = thingMiddleFor(tall, BALL_RADIUS, ballSet.showing);
    ball.position.set(x, heightAt(heights, x, z) + middle, z);
    shade.centre.value.set(x, Math.max(0, middle - tall * 0.8) / BALL_RADIUS, z, 1);
    const delta = 0.05;
    shade.slope.value.set(
      (heightAt(heights, x + delta, z) - heightAt(heights, x - delta, z)) / (2 * delta),
      (heightAt(heights, x, z + delta) - heightAt(heights, x, z - delta)) / (2 * delta),
    );
    grass.setThings([{ x, y: ball.position.y, z, radius: BALL_RADIUS, keepSeen: ballSet.uncover }]);
  };
  const contacts = turfContacts(grass, ball, placeBall);
  const setBall = (b: Scene["ball"] | null) => {
    Object.assign(ballSet, { on: !!b }, b ?? {});
    placeBall();
  };
  // (A round of soil that pales away into the backdrop at its rim: nothing with an edge to look at but the grass.)
  const standMat = new THREE.MeshBasicNodeMaterial({ fog: false });
  const soil = new THREE.Color("#5f5142");
  const rim = length(uv().sub(0.5)).mul(2);
  standMat.colorNode = vec4(mix(vec3(soil.r, soil.g, soil.b), vec3(SKY.r, SKY.g, SKY.b), smoothstep(float(0.42), float(1), rim)), 1);
  const stand = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), standMat);
  stand.position.set(BENCH_AT.x, BENCH_AT.y, BENCH_AT.z);
  scene.add(stand);
  const KINDS: Record<string, SpecimenKind | null> = { "The plot": null, "One blade": "blade", "One plant": "plant", "One tuft": "tuft", "One clump": "clump" };
  const asked = query.get("show");
  const requestedShow = Object.keys(KINDS).find((label) => KINDS[label] === asked);
  const bench = { show: requestedShow ?? "The plot", another: 1, yaw: 0.7, pitch: 0.22, zoom: 1 };

  // The leaves' pictures: the lab's own, and any brought in from files.
  const pictures: Record<string, CanvasImageSource> = Object.fromEntries(Object.entries(LEAF_ART).map(([name, art]) => [name, art.picture()]));
  grass.setLeafTextures(pictures);

  // The ground under each species: made from the species' own leaves, and made again a moment after
  // the species changes; or, for a species given one, a picture from a file.
  const groundFromFile = new Set<number>();
  const bakeTimers = new Map<number, number>();
  const modes = ["procedural", "generated", "full"] as const;
  type MaterialMode = typeof modes[number];
  let materialMode: MaterialMode = modes.find(mode => mode === query.get("materials")) ?? "procedural";
  let generated = false;
  let baking = Promise.resolve();
  const procedural = (row: number) => !groundFromFile.has(row) && !(generated && row < materials.rows);
  const bake = (row: number) => {
    clearTimeout(bakeTimers.get(row));
    if (procedural(row)) return baking = grass.bakeGround(renderer, row);
  };
  const bakeSoon = (row: number, wait = 500) => {
    materials.tile(row, groundFromFile.has(row) ? 0 : species[row].groundTile);
    clearTimeout(bakeTimers.get(row));
    if (procedural(row)) bakeTimers.set(row, window.setTimeout(() => bake(row), wait));
  };
  const bakeAll = () => species.forEach((_, row) => bakeSoon(row, 0));
  const groundPicker = document.createElement("input");
  groundPicker.type = "file";
  groundPicker.accept = "image/*";
  const keys = new Set<string>();
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest?.("input:not(#turf-canopy, #turf-stillwater, #turf-truth, #turf-course, #turf-macro, #turf-rough, #turf-edges, #edge-parts input, #macro-parts input), textarea, select")) return;
    if (!study.open) keys.add(e.key.toLowerCase());
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => keys.clear());
  let dragging = false;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    if (KINDS[bench.show]) {
      bench.yaw -= e.movementX * 0.008;
      bench.pitch = Math.min(1.45, Math.max(-0.05, bench.pitch + e.movementY * 0.008));
      return;
    }
    view.yaw -= e.movementX * 0.004;
    view.pitch = Math.min(1.2, Math.max(-1.5, view.pitch - e.movementY * 0.004));
  });
  const endDrag = () => {
    dragging = false;
    canvas.classList.remove("dragging");
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (KINDS[bench.show]) {
      bench.zoom = Math.min(6, Math.max(0.15, bench.zoom * Math.exp(e.deltaY * 0.0015)));
      return;
    }
    view.eye = Math.min(30, Math.max(0.03, view.eye * Math.exp(e.deltaY * 0.0015)));
    refreshNumbers();
    refreshEye();
  }, { passive: false });

  // The panel: the lab's own bar, rail and inspector (index.html, lab.css), with lil-gui for the rows of numbers.
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const hud = el("status-line");
  const speciesGui = new GUI({ container: el("species-gui"), title: "" });
  const sceneGui = new GUI({ container: el("scene-gui"), title: "" });
  const refreshNumbers = () => [speciesGui, sceneGui].forEach((g) => g.controllersRecursive().forEach((c) => c.updateDisplay()));
  const save = () => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(preset()));
    } catch {
      // No storage here (a private window): the lab works without it.
    }
  };
  const preset = (): Preset => ({
    version: 1,
    species: cloneSpecies(species),
    style: { ...grass.style },
    look: { clumpSize: grass.look.clumpSize, macro: grass.look.macro, edgeWobble: grass.look.edgeWobble, groundShade: grass.look.groundShade, stripes: grass.look.stripes, growth: grass.look.growth, mown: grass.look.mown, wet: grass.look.wet },
    distance: { ...grass.distance },
    transitions: { ...grass.transitions },
  });
  /** Take a preset in; the reason if it cannot be. */
  const load = (value: unknown): string | null => {
    const p = value as Partial<Preset> | null;
    if (typeof p !== "object" || p === null || p.version !== 1) return "not a grass lab preset (version 1)";
    // (Read, checked and with what an older preset has not got filled in, in one: what is read can be drawn.)
    const read = parseSpecies(p.species);
    if (read.error !== null) return read.error;
    const num = (o: unknown, keys: string[]) => typeof o === "object" && o !== null && keys.every((k) => Number.isFinite((o as Record<string, unknown>)[k]));
    if (!num(p.style, ["broad", "flat"]) || !num(p.look, ["clumpSize", "macro", "edgeWobble", "groundShade"])) return "style or look is missing a number";
    species = read.species;
    Object.assign(grass.style, { broad: p.style!.broad, flat: p.style!.flat });
    Object.assign(grass.look, { clumpSize: p.look!.clumpSize, macro: p.look!.macro, edgeWobble: p.look!.edgeWobble, groundShade: p.look!.groundShade, stripes: Number.isFinite(p.look!.stripes) ? p.look!.stripes : 1, growth: Number.isFinite(p.look!.growth) ? p.look!.growth : 1, mown: p.look!.mown === true });
    Object.assign(grass.distance, resolveDistance(p.distance));
    grass.look.wet = Number.isFinite(p.look?.wet) ? p.look!.wet! : 0;
    Object.assign(grass.transitions, resolveTransitions(p.transitions));
    grass.setSpecies(species);
    rebuildSpecies();
    refreshNumbers();
    bakeAll();
    return null;
  };

  /** A row of buttons of which one is pressed. Returns what presses the right one again after a change from elsewhere. */
  const segment = <T,>(host: HTMLElement, options: [string, T][], current: () => T | null, pick: (value: T) => void) => {
    const buttons = options.map(([label, value]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", () => {
        pick(value);
        refresh();
      });
      host.append(b);
      return [b, value] as const;
    });
    const refresh = () => buttons.forEach(([b, value]) => b.setAttribute("aria-pressed", String(current() === value)));
    refresh();
    return refresh;
  };

  /**
   * A setting shown in the unit a person would say it in, and kept in the
   * unit the package has it in: `per` of the shown unit to one of the kept
   * (a width kept in metres is shown in millimetres with `per` 1000; a
   * share kept as 0..1 is shown as a percentage with `per` 100).
   */
  const shownAs = (folder: GUI, target: object, key: string, per: number, min: number, max: number, label: string, decimals = 0) => {
    const kept = target as Record<string, number>;
    const proxy = {
      get v() {
        return kept[key] * per;
      },
      set v(x: number) {
        kept[key] = x / per;
      },
    };
    return folder.add(proxy, "v", min, max).name(label).decimals(decimals);
  };

  // The scene: what holds for every species.
  const viewPanel = sceneGui.addFolder("View");
  viewPanel.add(view, "eye", 0.03, 30).name("eye height (m)").decimals(2).onChange(() => refreshEye());
  viewPanel.add(view, "fov", 20, 90, 1).name("field of view (°)");
  viewPanel.add(show, "tufts").name("far tufts");
  viewPanel.add(show, "fineLeaves").name("near leaves");
  const stylePanel = sceneGui.addFolder("Style");
  shownAs(stylePanel, grass.style, "broad", 100, 0, 100, "fewer, broader (%)").onChange(save);
  shownAs(stylePanel, grass.style, "flat", 100, 0, 100, "flatter shading (%)").onChange(save);
  const lightPanel = sceneGui.addFolder("Light and wind");
  lightPanel.add(light, "sunAzimuth", 0, 360, 1).name("sun heading (°)");
  lightPanel.add(light, "sunElevation", 4, 88, 1).name("sun height (°)");
  lightPanel.add(light, "windHeading", 0, 360, 1).name("wind heading (°)");
  lightPanel.add(light, "windSpeed", 0, 16, 0.1).name("wind (m/s)");
  shownAs(lightPanel, grass.look, "shadow", 100, 0, 100, "shade of taller grass (%)");
  shownAs(lightPanel, grass.look, "occlusion", 100, 0, 100, "sky hidden by it (%)");
  shownAs(lightPanel, grass.look, "depth", 100, 0, 100, "light lost in the stand (%)");
  lightPanel.add(grass.look, "leafShadows").name("leaves shadow each other");
  lightPanel.add(clouds, "on").name("clouds' shadows (the host's own light)");
  // What a close look is made of: each can be turned down to nothing to see what it adds.
  const detailPanel = sceneGui.addFolder("Detail");
  shownAs(detailPanel, grass.look, "fold", 100, 0, 250, "fold of near leaves (%)");
  shownAs(detailPanel, grass.look, "relief", 100, 0, 200, "depth of the ground (%)");
  detailPanel.add(grass.look, "leafPixels", 0, 3, 0.05).name("drop leaves thinner than (px)");
  const distancePanel = sceneGui.addFolder("Distance");
  distancePanel.add(grass.distance, "frustumCull").name("frustum culling").onChange(save);
  distancePanel.add(grass.distance, "horizonCull").name("horizon occlusion culling").onChange(save);
  distancePanel.add(grass.distance, "grazingLod").name("grazing-angle LOD").onChange(save);
  distancePanel.add(grass.distance, "horizonLod").name("horizon blade LOD (84 m)").onChange(save);
  distancePanel.add(grass.distance, "hexGround").name("hex-tiled far ground").onChange(save);
  distancePanel.add(grass.distance, "windSheen").name("wind sheen on far ground").onChange(save);
  const transitionsPanel = sceneGui.addFolder("Transitions");
  transitionsPanel.close();
  shownAs(transitionsPanel, grass.transitions, "reachScale", 100, 30, 105, "fine reach (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "falloffPower", 0.5, 4, 0.1).name("fine falloff curve").onChange(save);
  transitionsPanel.add(grass.transitions, "leafFadeStart", 0, 2.0, 0.02).name("leaf fade start (px)").onChange(save);
  transitionsPanel.add(grass.transitions, "leafFadeEnd", 0, 1.5, 0.02).name("leaf fade end (px)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "broadenMax", 100, 0, 300, "max fine broaden (%)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "fineFlatten", 100, 0, 100, "flatten thinned fine (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "heightThinFrom", 0.5, 20, 0.5).name("altitude thin from (m)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "heightThinLeast", 100, 5, 100, "altitude min kept (%)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftStart", 100, 5, 140, "tuft fade start (% reach)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftFull", 100, 10, 180, "tuft fade full (% reach)").onChange(save);
  transitionsPanel.add(grass.transitions, "tuftMinDist", 0.4, 10, 0.1).name("min tuft distance (m)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "unseenTufts", 100, 0, 100, "early unseen tufts (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "tuftWidthScale", 0.8, 5, 0.1).name("tuft width (x leaf)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftMinWidth", 1000, 0, 12, "min tuft width (mm)", 1).onChange(save);
  transitionsPanel.add(grass.transitions, "tuftWidenMax", 1, 4.5, 0.1).name("max far tuft widen (x)").onChange(save);
  transitionsPanel.add(grass.transitions, "tuftShare", 0.15, 1, 0.05).name("far tufts drawn (share)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftShadeMatch", 100, 0, 100, "near tuft shade match (%)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftsToGroundStart", 100, 15, 98, "tufts to ground start (%)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "tuftsToGroundEnd", 100, 20, 100, "tufts to ground end (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "horizonStart", 14, 70, 1).name("horizon fade start (m)").onChange(save);
  transitionsPanel.add(grass.transitions, "horizonEnd", 18, 80, 1).name("horizon fade end (m)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "groundShadeLift", 100, 0, 100, "ground under shade lift (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "groundDetailTo", 3, 40, 0.5).name("ground relief to (m)").onChange(save);
  transitionsPanel.add(grass.transitions, "groundMarch", 0, 48, 1).name("ground relief march (steps, 0 off)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "groundShadow", 100, 0, 100, "ground pile shadows (%)").onChange(save);
  transitionsPanel.add(grass.transitions, "groundGraze", 0.05, 1, 0.01).name("ground sight lowest rise").onChange(save);
  transitionsPanel.add(grass.transitions, "groundGrainTo", 1, 35, 0.5).name("ground tip grain to (m)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "edgeRamp", 100, 0, 100, "unmown edge ramp (cm)").onChange(save);
  shownAs(transitionsPanel, grass.transitions, "edgeBlendScale", 100, 0, 300, "border straying (%)").onChange(save);
  transitionsPanel.add({ reset: () => { Object.assign(grass.transitions, DEFAULT_TRANSITIONS); refreshNumbers(); save(); } }, "reset").name("Reset transitions");
  // (The presets, `GRASS_PRESETS`: what each sets of the look and of these.)
  transitionsPanel.add({ desktop: () => { applyPreset(grass, GRASS_PRESETS.desktop); refreshNumbers(); save(); } }, "desktop").name("Preset: desktop");
  transitionsPanel.add({ phone: () => { applyPreset(grass, GRASS_PRESETS.phone); refreshNumbers(); save(); } }, "phone").name("Preset: phone");
  const fieldPanel = sceneGui.addFolder("Field");
  shownAs(fieldPanel, grass.look, "clumpSize", 100, 20, 300, "clump size (cm)").onChange(save);
  shownAs(fieldPanel, grass.look, "macro", 100, 0, 100, "colour drift (%)").onChange(save);
  if (livingFields) shownAs(fieldPanel, grass.look, "growth", 100, 0, 100, "growth patterns (%)").onChange(save);
  shownAs(fieldPanel, grass.look, "site", 100, 0, 100, "colour follows the ground (%)");
  shownAs(fieldPanel, grass.look, "edgeWobble", 100, 0, 60, "border wobble (cm)").onChange(save);
  shownAs(fieldPanel, grass.look, "groundShade", 100, 50, 110, "ground under it (%)").onChange(save);
  // How the plot was mown: it shows on the species the mower lays over (Species, Behaviour).
  const ballPanel = sceneGui.addFolder("A ball in the grass");
  ballPanel.add(ballSet, "on").name("a ball before the eye").onChange(() => placeBall());
  shownAs(ballPanel, ballSet, "showing", 100, 0, 100, "its lie: showing above the grass (%)").onChange(() => placeBall());
  shownAs(ballPanel, ballSet, "uncover", 100, 0, 100, "kept in sight from the eye (%)").onChange(() => placeBall());
  shownAs(ballPanel, ballSet, "ahead", 100, 8, 5000, "before the eye (cm)").onChange(() => placeBall());
  shownAs(ballPanel, grass.look, "wet", 100, 0, 100, "wet grass (%)");
  const mowPanel = sceneGui.addFolder("Mowing");
  mowPanel.add(grass.look, "mown").name("mown in stripes").onChange(save);
  mowPanel.add(mow, "width", 0.4, 6).name("pass width (m)").decimals(1);
  mowPanel.add(mow, "heading", -180, 180, 1).name("heading (°)");
  shownAs(mowPanel, grass.look, "stripes", 100, 0, 150, "how much it shows (%): 100 is as the light makes it").onChange(save);

  // The bar: what is looked at, and from where.
  /** Put the species being edited on the bench, as what the bench shows. */
  const setBench = () => {
    const kind = KINDS[bench.show];
    if (kind) specimen.set(kind, chosen.row, bench.another);
  };
  const refreshBar = () => {
    const onBench = KINDS[bench.show] !== null;
    el("eye-group").hidden = onBench;
    el("hour-group").hidden = onBench;
    el("bench-group").hidden = !onBench;
    el("status-keys").textContent = `${LAB_BUILD} · ` + (onBench ? "Drag to turn it · wheel: nearer and further · H: picture only" : "Drag to look · W A S D to walk (Shift: faster) · wheel: eye height · H: picture only");
  };
  const refreshShow = segment(el("show"), [["Plot", "The plot"], ["Blade", "One blade"], ["Plant", "One plant"], ["Tuft", "One tuft"], ["Clump", "One clump"]], () => bench.show, (label) => {
    bench.show = label;
    setBench();
    refreshBar();
  });
  const EYES: [string, number][] = [["Ankle", 0.15], ["Knee", 0.5], ["Standing", 1.7], ["Overhead", 12]];
  const refreshEye = segment(el("eye"), EYES, () => EYES.find(([, eye]) => Math.abs(view.eye - eye) < eye * 0.02)?.[1] ?? null, (eye) => {
    view.eye = eye;
    view.pitch = eye > 5 ? -0.9 : eye > 1 ? -0.3 : -0.12;
    refreshNumbers();
  });
  // The time of day: the sun's height and heading in one press (the sliders are under Scene, Light and wind).
  const HOURS: [string, [number, number]][] = [["Dawn", [95, 8]], ["Morning", [125, 28]], ["Noon", [180, 68]], ["Evening", [280, 12]]];
  const refreshLight = segment(el("hour"), HOURS, () => HOURS.find(([, [az, up]]) => az === light.sunAzimuth && up === light.sunElevation)?.[1] ?? null, ([az, up]) => {
    light.sunAzimuth = az;
    light.sunElevation = up;
    refreshNumbers();
  });
  el("another").addEventListener("click", () => {
    bench.another = (bench.another % 40) + 1;
    setBench();
  });
  const setBare = (on: boolean) => {
    document.body.classList.toggle("bare", on);
    el("bare").setAttribute("aria-pressed", String(on));
  };
  el("bare").addEventListener("click", () => setBare(!document.body.classList.contains("bare")));
  // A link to exactly what is on the screen: the view, the plot, the light, and the species as they are
  // now (as a preset in the link itself), with the picture's size and this build's stamp for whoever opens it.
  el("copy-view").addEventListener("click", () => {
    const q = new URLSearchParams();
    q.set("at", [view.x, view.z, view.eye, view.yaw, view.pitch, view.fov].map((n) => Number(n.toFixed(3))).join(","));
    if (field.plot >= 0) q.set("plot", String(field.plot));
    q.set("sun", `${light.sunAzimuth},${light.sunElevation}`);
    q.set("size", `${canvas.width}x${canvas.height}`);
    q.set("build", LAB_BUILD);
    if (!livingFields) q.set("living", "off");
    else if (!turf) q.set("turf", "off");
    const sc = SCENES[at.scene];
    if (sc?.turfView) {
      q.set("scene", sc.id);
      q.set("condition", condition.value);
      if (grass.look.canopy) q.set("canopy", "on");
      if (temporalOn) q.set("stillwater", "on");
      q.set("rough", grass.look.livingRough ? "on" : "off");
      if (grass.look.macroRealism) q.set("macro", "on");
      for (const key of macroParts) if (!grass.look[key]) q.set(key, "off");
      if (grass.look.courseScale) {
        q.set("course", "on");
        if (grass.look.mowingEdges) q.set("edges", "on");
        for (const key of edgeParts) if (!grass.look[key]) q.set(key, "off");
        q.set("pattern", mow.pattern);
        q.set("grain", mow.previousPattern + "," + mow.previousHeading);
      }
      if (grass.look.groundTruth) q.set("truth", "on");
      if (generated) q.set("materials", materialMode);
      q.set("mow", `${mow.width},${mow.heading}`);
      q.set("lie", [ball.position.x, ball.position.z, ballSet.showing, ballSet.uncover, Number(ballSet.on)].join(","));
      const camera = turfViews.find(key => TURF_VIEWS[key].ahead === ballSet.ahead);
      if (camera) q.set("camera", camera);
      if (inspection.value) q.set("inspect", inspection.value);
    }
    q.set("preset", JSON.stringify(preset()));
    navigator.clipboard.writeText(`${location.origin}${location.pathname}?${q.toString()}`).then(() => said("The link to this view is copied."), () => said("The link could not be copied."));
  });
  addEventListener("keydown", (e) => {
    if (study.open || e.key.toLowerCase() !== "h" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, select")) return;
    setBare(!document.body.classList.contains("bare"));
  });
  for (const b of el("tabs").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      for (const other of el("tabs").querySelectorAll("button")) {
        other.setAttribute("aria-pressed", String(other === b));
        el(`tab-${other.dataset.tab}`).hidden = other !== b;
      }
    });
  }

  // The species: the rail to choose one, the inspector to change it.
  const chosen = { row: Math.max(0, Math.min(species.length - 1, field.plot >= 0 ? field.plot : 2)) };
  const tallLabel = (m: number) => (m < 0.05 ? `${(m * 1000).toFixed(1).replace(/\.0$/, "")} mm` : `${(m * 100).toFixed(0)} cm`);
  const setPlot = (row: number) => {
    field.plot = row;
    plotGrid = makeMap(row >= 0 ? row : null, species.length, plotLayout);
    map.moveTo(plotGrid);
    // (The grass's picture of how tall it stands is drawn again only when told: shadows and the lie follow the new plot.)
    grass.mapChanged();
    el("fill").setAttribute("aria-pressed", String(row >= 0));
  };
  el("fill").addEventListener("click", () => setPlot(field.plot >= 0 ? -1 : chosen.row));
  el("fill").setAttribute("aria-pressed", String(field.plot >= 0));
  /** The rail and the inspector's heading, from the species as they are now. */
  const refreshRail = () => {
    const rows = species.map((sp, i) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.title = sp.name;
      b.setAttribute("aria-current", String(i === chosen.row));
      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.background = sp.color;
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = sp.name;
      const tall = document.createElement("span");
      tall.className = "tall";
      tall.textContent = tallLabel(sp.height);
      b.append(swatch, name, tall);
      b.addEventListener("click", () => {
        chosen.row = i;
        if (field.plot >= 0) setPlot(i);
        rebuildSpecies();
      });
      li.append(b);
      return li;
    });
    el("species").replaceChildren(...rows);
    el("who-swatch").style.background = species[chosen.row].color;
    const nameBox = el<HTMLInputElement>("who-name");
    if (document.activeElement !== nameBox) nameBox.value = species[chosen.row].name;
  };
  el<HTMLInputElement>("who-name").addEventListener("input", (e) => {
    species[chosen.row].name = (e.target as HTMLInputElement).value;
    refreshRail();
    refreshPhoto();
    save();
  });
  el<HTMLInputElement>("who-name").addEventListener("blur", (e) => {
    const box = e.target as HTMLInputElement;
    if (box.value.trim() === "") species[chosen.row].name = box.value = "Unnamed grass";
    refreshRail();
    save();
  });

  const filePicker = document.createElement("input");
  filePicker.type = "file";
  filePicker.accept = "image/*";
  filePicker.multiple = true;
  /** Take pictures in from files, each under its file's name; the species being edited is given the first of them. */
  const addPictures = async (files: File[]) => {
    let first: string | null = null;
    const left: string[] = [];
    for (const file of files) {
      const name = file.name.replace(/\.[^.]+$/, "");
      if (!(name in pictures) && Object.keys(pictures).length >= MAX_LEAF_TEXTURES) {
        left.push(`${file.name} (no room: the leaves share ${MAX_LEAF_TEXTURES} pictures)`);
        continue;
      }
      try {
        pictures[name] = await createImageBitmap(file);
        first ??= name;
      } catch {
        left.push(`${file.name} (not a picture)`);
      }
    }
    if (left.length > 0) said(`Not taken in: ${left.join(", ")}.`);
    if (first === null) return;
    grass.setLeafTextures(pictures);
    Object.assign(species[chosen.row], { leafTexture: first, textureMode: "color", textureCutout: false });
    grass.setSpecies(species);
    rebuildSpecies();
    save();
    bakeAll();
  };
  filePicker.addEventListener("change", () => {
    const files = [...(filePicker.files ?? [])];
    filePicker.value = "";
    void addPictures(files);
  });

  /** Which of the inspector's folders are shut, by title, so that making it again leaves them as they were. */
  // Reference card beside the lab: multi-view studio plates (`clump`, `grazing`) + any user photo.
  type StudioViewName = "clump" | "tuft" | "grazing" | "sward" | "ball-lie" | "stripes";
  const photo = { on: true, activeView: "clump" as StudioRefView };
  let activeRefCard: ReferenceCard | null = null;
  let applyStudioView = (_v: StudioViewName, _row?: number) => {};
  const refreshPhoto = () => {
    const cards = referencesForSpecies(species[chosen.row]?.name ?? "");
    el("open-photo").hidden = cards.length === 0;
    el("open-photo").setAttribute("aria-pressed", String(photo.on));
    el("photo").hidden = cards.length === 0 || !photo.on;
    if (cards.length === 0) {
      activeRefCard = null;
      return;
    }
    const card = cards.find((c) => c.view === photo.activeView) ?? cards[0];
    photo.activeView = card.view;
    activeRefCard = card;

    const img = el<HTMLImageElement>("photo-img");
    if (img.src !== card.url) img.src = card.url;
    img.alt = card.shows;
    el("photo-shows").textContent = card.shows;

    const credit = el<HTMLAnchorElement>("photo-credit");
    credit.textContent = card.credit;
    if (card.source) {
      credit.href = card.source;
      credit.hidden = false;
    } else {
      credit.removeAttribute("href");
      credit.hidden = !card.credit;
    }

    const viewsHost = el("photo-views");
    viewsHost.replaceChildren(
      ...cards.map((c) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = c.label;
        b.setAttribute("aria-pressed", String(c.view === card.view));
        b.addEventListener("click", () => {
          photo.activeView = c.view;
          refreshPhoto();
          if (c.view !== "photo") applyStudioView(c.view, chosen.row);
        });
        return b;
      }),
    );
    const matchBtn = el("photo-match");
    matchBtn.hidden = card.view === "photo";
  };
  el("open-photo").addEventListener("click", () => {
    photo.on = !photo.on;
    refreshPhoto();
  });
  el("photo-match").addEventListener("click", () => {
    if (activeRefCard && activeRefCard.view !== "photo") applyStudioView(activeRefCard.view, chosen.row);
  });
  el("photo-close").addEventListener("click", () => {
    photo.on = false;
    refreshPhoto();
  });
  el("photo-big").addEventListener("click", () => el("photo").classList.toggle("big"));

  const shut = new Set<string>();
  function rebuildSpecies() {
    refreshPhoto();
    for (const f of speciesGui.folders) (f._closed ? shut.add(f._title) : shut.delete(f._title));
    [...speciesGui.controllers].forEach((c) => c.destroy());
    [...speciesGui.folders].forEach((f) => f.destroy());
    chosen.row = Math.min(chosen.row, species.length - 1);
    const s = species[chosen.row];
    const changed = () => {
      grass.setSpecies(species);
      refreshRail();
      save();
      bakeSoon(chosen.row);
    };
    const folder = (title: string) => {
      const f = speciesGui.addFolder(title);
      if (shut.has(title)) f.close();
      return f;
    };
    const standPanel = folder("Stand");
    shownAs(standPanel, s, "height", 100, 0.3, 90, "height (cm)", 2).onChange(changed);
    shownAs(standPanel, s, "heightSpread", 100, 0, 100, "height spread (%)").onChange(changed);
    // (100% is a full sward; above it, more leaves to a plant.)
    shownAs(standPanel, s, "density", 100, 5, 200, "density (%)").onChange(changed);
    standPanel.add(s, "tufted").name("tufts far off").onChange(changed);
    const leafPanel = folder("Leaf");
    shownAs(leafPanel, s, "width", 1000, 0.5, 20, "width (mm)", 1).onChange(changed);
    shownAs(leafPanel, s, "widthSpread", 1000, 0, 20, "width spread (mm)", 1).onChange(changed);
    leafPanel.add(s, "tip", ["point", "cut", "square"]).onChange(changed);
    shownAs(leafPanel, s, "splay", 100, 0, 200, "splay (%)").onChange(changed);
    shownAs(leafPanel, s, "droop", 100, 0, 200, "droop (%)").onChange(changed);
    // (A leaf is turned up to 60 degrees from square-on at a twist of 1.)
    shownAs(leafPanel, s, "twist", 60, 0, 60, "twist (°)").onChange(changed);
    shownAs(leafPanel, s, "seedHead", 100, 0, 100, "seed head (%)").onChange(changed);
    shownAs(leafPanel, s, "seedShare", 100, 0, 100, "stems in seed (%)").onChange(changed);
    if (livingFields) leafPanel.add(s, "seedShape", ["plain", "panicle", "spike", "plume", "cotton"]).name("seed shape").onChange(changed);
    shownAs(leafPanel, s, "stem", 100, 0, 100, "round stem (%)").onChange(changed);
    shownAs(leafPanel, s, "flower", 100, 0, 100, "stems in flower (%)").onChange(changed);
    const habitPanel = folder("Behaviour");
    shownAs(habitPanel, s, "stiffness", 100, 0, 100, "stiffness (%)").onChange(changed);
    shownAs(habitPanel, s, "clump", 100, 0, 100, "clumping (%)").onChange(changed);
    habitPanel.add(s, "clumpScale", 0.25, 4, 0.05).name("clumps apart (x field's)").onChange(changed);
    shownAs(habitPanel, s, "tussock", 100, 0, 100, "tussocks (%)").onChange(changed);
    shownAs(habitPanel, s, "disorder", 100, 0, 100, "disorder (%)").onChange(changed);
    shownAs(habitPanel, s, "lay", 100, 0, 100, "laid by the mower (%)").onChange(changed);
    // Its flowers: four places for one, each a flower (or none), how many, on how much ground, and where.
    const bloomPanel = folder("Flowers");
    const slots = Array.from({ length: MAX_BLOOMS }, (_, j) => {
      const b = s.blooms[j];
      return { flower: b?.flower ?? "none", perM2: b?.perM2 ?? 20, cover: Math.round((b?.cover ?? 0.15) * 100), site: b?.site ?? 0, where: b?.where ?? "drifts" };
    });
    const bloomsChanged = () => {
      s.blooms = slots.filter((p) => p.flower !== "none").map((p) => ({ flower: p.flower, perM2: p.perM2, cover: p.cover / 100, site: p.site, where: p.where }));
      changed();
    };
    slots.forEach((p, j) => {
      bloomPanel.add(p, "flower", ["none", ...Object.keys(FLOWERS)]).name(`flower ${j + 1}`).onChange(bloomsChanged);
      bloomPanel.add(p, "perM2", 0, 40, 1).name("  to the square metre").onChange(bloomsChanged);
      bloomPanel.add(p, "cover", 0, 100, 1).name("  ground they bloom on (%)").onChange(bloomsChanged);
      bloomPanel.add(p, "site", -1, 1, 0.1).name("  hollows (-1) or crowns (1)").onChange(bloomsChanged);
      bloomPanel.add(p, "where", ["drifts", "patches", "tussocks"]).name("  where").onChange(bloomsChanged);
    });
    const colourPanel = folder("Colour");
    colourPanel.addColor(s, "color").name("colour").onChange(changed);
    (["red", "green", "blue"] as const).forEach((ch, i) => shownAs(colourPanel, s.tipTint, String(i), 100, 60, 160, `tip ${ch} (%)`).onChange(changed));
    (["red", "green", "blue"] as const).forEach((ch, i) => shownAs(colourPanel, s.seedTint, String(i), 100, 60, 200, `seed head ${ch} (%)`).onChange(changed));
    shownAs(colourPanel, s, "rootShade", 100, 10, 100, "root brightness (%)").onChange(changed);
    shownAs(colourPanel, s, "variation", 100, 0, 60, "leaf to leaf (%)").onChange(changed);
    shownAs(colourPanel, s, "dry", 100, 0, 100, "dead leaves (%)", 1).onChange(changed);
    shownAs(colourPanel, s, "sheen", 100, 0, 200, "sheen (%)").onChange(changed);

    // A leaf's picture: the pictures stood in a row to pick from, then how the one picked is used.
    const picturePanel = folder("Leaf picture");
    const row = document.createElement("div");
    row.id = "pictures";
    const nameLine = document.createElement("div");
    nameLine.id = "picture-name";
    const tiles: [HTMLButtonElement, string][] = [];
    const press = () => {
      tiles.forEach(([b, name]) => b.setAttribute("aria-pressed", String(s.leafTexture === name)));
      nameLine.replaceChildren(...(s.leafTexture ? [Object.assign(document.createElement("b"), { textContent: s.leafTexture })] : ["A plain leaf"]));
    };
    const tile = (name: string, label: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => {
        s.leafTexture = name;
        // (One of the lab's own pictures knows what it is for.)
        const art = LEAF_ART[name];
        if (art) Object.assign(s, { textureMode: art.mode, textureCutout: art.cutout });
        changed();
        press();
        refreshNumbers();
      });
      tiles.push([b, name]);
      row.append(b);
      return b;
    };
    tile("", "A plain leaf").className = "none";
    for (const [name, picture] of Object.entries(pictures)) {
      const thumb = document.createElement("canvas");
      thumb.width = 48;
      thumb.height = 148;
      thumb.getContext("2d")!.drawImage(picture, 0, 0, thumb.width, thumb.height);
      tile(name, name).append(thumb);
    }
    const add = document.createElement("button");
    add.type = "button";
    add.className = "add";
    add.textContent = "+";
    add.title = "Add pictures from files";
    add.setAttribute("aria-label", "Add pictures from files");
    add.addEventListener("click", () => filePicker.click());
    row.append(add);
    picturePanel.$children.append(row, nameLine);
    press();
    picturePanel.add(s, "textureMode", { "its light and dark": "detail", "its colour": "color" }).name("it gives the leaf").onChange(changed);
    shownAs(picturePanel, s, "textureStrength", 100, 0, 100, "how much shows (%)").onChange(changed);
    picturePanel.add(s, "textureCutout").name("cut to its outline").onChange(changed);
    shownAs(folder("Cut"), s, "cutTip", 100, 0, 100, "cut ends gone to straw (%)").onChange(changed);
    // Its edge: mown to a line, or left to run into its neighbour.
    const edgePanel = folder("Edge");
    shownAs(edgePanel, s, "edgeBlend", 100, 0, 200, "strays into it (cm): 0 is mown").onChange(changed);
    // Patches: another grass come in, or this one doing worse, over part of its ground.
    const patchPanel = folder("Patches");
    patchPanel.add(s, "patchKind", ["colonies", "runners", "blotches"]).name("they are").onChange(changed);
    shownAs(patchPanel, s, "patch", 100, 0, 100, "share of the ground (%)").onChange(changed);
    shownAs(patchPanel, s, "patchSite", 100, -100, 100, "hollows (-) or crowns (+)").onChange(changed);
    shownAs(patchPanel, s, "patchSize", 100, 5, 400, "across (cm)").onChange(changed);
    shownAs(patchPanel, s, "patchTall", 100, 30, 200, "height there (%)").onChange(changed);
    (["red", "green", "blue"] as const).forEach((ch, i) => shownAs(patchPanel, s.patchTint, String(i), 100, 50, 160, `${ch} there (%)`).onChange(changed));
    // The ground under it: what lies there, seen between the leaves.
    const groundPanel = folder("Ground");
    shownAs(groundPanel, s, "groundDetail", 100, 0, 100, "leaves lying on it (%)").onChange(changed);
    shownAs(groundPanel, s, "groundTile", 100, 10, 300, "its picture covers (cm)").onChange(changed);
    groundPanel.add({ file: () => groundPicker.click() }, "file").name("A picture from a file…");
    groundPanel.add({ own: () => {
      groundFromFile.delete(chosen.row);
      if (generated && chosen.row < materials.rows) void setTurfMaterials(materialMode, true);
      else bakeSoon(chosen.row, 0);
    } }, "own").name("Restore ground");
    refreshRail();
    setBench();
  }
  groundPicker.addEventListener("change", async () => {
    const file = groundPicker.files?.[0];
    groundPicker.value = "";
    if (!file) return;
    try {
      const row = chosen.row;
      const list = species;
      const image = await createImageBitmap(file);
      if (list === species) {
        grass.setGroundPicture(row, image);
        groundFromFile.add(row);
        materials.tile(row, 0);
      }
      image.close();
    } catch {
      said(`${file.name} could not be read as a picture.`);
    }
  });
  rebuildSpecies();
  refreshBar();
  refreshShow();

  // The gallery: its scenes, each one press. A scene sets everything the lab has.
  const LOOK_AS_MADE = { growth: 1, site: 0.5, mown: false, depth: 0.5, clumpSize: 0.85, macro: 0.3, edgeWobble: 0.03, groundShade: 1, stripes: 1, shadow: 0.6, occlusion: 0.45, wet: 0, strains: 0.5 };
  const gallery = el<HTMLDialogElement>("gallery");
  let linkedPreset: Preset | undefined;
  const at = { scene: -1 };
  const stillwater = el<HTMLInputElement>("turf-stillwater");
  stillwater.checked = query.get("stillwater") === "on";
  let temporal: ReturnType<typeof createStillwater> | undefined;
  let temporalOn = false;
  let releaseHistory = 0;
  const disposeHistory = () => {
    temporal?.dispose();
    temporal = undefined;
  };
  const setStillwater = (on: boolean) => {
    stillwater.checked = on;
    temporalOn = turf && !!SCENES[at.scene]?.turfView && on;
    grass.look.stillwater = temporalOn;
    el("turf-contacts").hidden = !temporalOn;
    clearTimeout(releaseHistory);
    if (!temporalOn) {
      contacts.finish();
      if (temporal) releaseHistory = window.setTimeout(disposeHistory, 5000);
    }
    temporal?.reset();
  };
  stillwater.addEventListener("change", () => setStillwater(stillwater.checked));
  window.addEventListener("pagehide", e => { if (!e.persisted) disposeHistory(); });
  const pattern = el<HTMLSelectElement>("turf-pattern");
  const parsePattern = (s?: string | null) => MOW_PATTERNS.find(p => p === s) ?? "diamond";
  mow.pattern = parsePattern(query.get("pattern"));
  pattern.value = mow.pattern;
  pattern.addEventListener("change", () => {
    mow.pattern = parsePattern(pattern.value);
    temporal?.reset();
  });
  const roughToggle = el<HTMLInputElement>("turf-rough");
  roughToggle.checked = query.get("rough") !== "off";
  const setLivingRough = (on: boolean) => {
    roughToggle.checked = on;
    grass.look.livingRough = turf && !!SCENES[at.scene]?.turfView && on;
    temporal?.reset();
    if (grass.look.livingRough) void grass.loadRoughMaterial().catch(() => {
      said("Couldn’t load the rough material. Using procedural ground.");
    });
  };
  roughToggle.addEventListener("change", () => setLivingRough(roughToggle.checked));
  const macro = el<HTMLInputElement>("turf-macro");
  const macroParts = ["turfDetail", "bladeProfile", "transmission", "microShadows", "motionFilter"] as const;
  macro.checked = query.get("macro") === "on";
  const setMacroRealism = (on: boolean) => {
    macro.checked = on;
    grass.look.macroRealism = turf && !!SCENES[at.scene]?.turfView && on;
    el<HTMLFieldSetElement>("macro-parts").disabled = !grass.look.macroRealism;
    temporal?.reset();
  };
  macro.addEventListener("change", () => setMacroRealism(macro.checked));
  const edgeParts = ["edgeShadows", "edgeHighlights", "edgeOverhang", "cutTexture", "edgeFilter"] as const;
  for (const key of [...macroParts, ...edgeParts]) {
    const input = el<HTMLInputElement>(key);
    input.checked = grass.look[key] = query.get(key) !== "off";
    input.addEventListener("change", () => {
      grass.look[key] = input.checked;
      temporal?.reset();
    });
  }
  const scale = el<HTMLInputElement>("turf-course");
  const edges = el<HTMLInputElement>("turf-edges");
  edges.checked = query.get("edges") === "on";
  scale.checked = query.get("course") === "on" || edges.checked;
  const syncEdges = () => {
    grass.look.mowingEdges = edges.checked && grass.look.courseScale;
    el<HTMLFieldSetElement>("edge-parts").disabled = !grass.look.mowingEdges;
    temporal?.reset();
  };
  const setCourseScale = (on: boolean) => {
    scale.checked = on;
    grass.look.courseScale = turf && !!SCENES[at.scene]?.turfView && on;
    pattern.hidden = !grass.look.courseScale;
    if (!on) edges.checked = false;
    syncEdges();
  };
  scale.addEventListener("change", () => setCourseScale(scale.checked));
  const setMowingEdges = (on: boolean) => {
    edges.checked = on;
    if (on && !scale.checked) setCourseScale(true);
    else syncEdges();
  };
  edges.addEventListener("change", () => setMowingEdges(edges.checked));
  const truth = el<HTMLInputElement>("turf-truth");
  truth.checked = query.get("truth") === "on";
  const setGroundTruth = (on: boolean) => {
    truth.checked = on;
    grass.look.groundTruth = turf && !!SCENES[at.scene]?.turfView && on;
    temporal?.reset();
  };
  truth.addEventListener("change", () => setGroundTruth(truth.checked));
  const canopy = el<HTMLInputElement>("turf-canopy");
  canopy.checked = query.get("canopy") === "on";
  const setCanopy = (on: boolean) => {
    temporal?.reset();
    canopy.checked = on;
    grass.look.canopy = turf && !!SCENES[at.scene]?.turfView && on;
  };
  canopy.addEventListener("change", () => setCanopy(canopy.checked));
  const materialBar = el("turf-materials");
  let tiles: ReturnType<typeof materials.load> | undefined;
  let maps: Promise<boolean> | undefined;
  const surfaceReady = () => maps ??= materials.loadSurface().then(() => true, () => {
    maps = undefined;
    return false;
  });
  let materialChange = Promise.resolve();
  let revision = 0;
  const setTurfMaterials = (mode: MaterialMode, reset = false) => {
    const use = turf && !!SCENES[at.scene]?.turfView && mode !== "procedural";
    if (!reset && mode === materialMode && use === generated) return materialChange;
    const install = reset || !generated || !materials.enabled.value;
    materialMode = mode;
    generated = use;
    temporal?.reset();
    const current = ++revision;
    refreshMaterials();
    materialBar.setAttribute("aria-busy", "true");
    materialChange = (async () => {
      if (use) {
        // A queued procedural bake may still write a row after a switch.
        // Finish it before replacing the four layers together.
        const [layers, available] = await Promise.all([
          tiles ??= materials.load().catch(error => { tiles = undefined; throw error; }),
          mode === "full" ? surfaceReady() : true,
          baking,
        ]);
        if (current !== revision) return;
        if (!available) {
          materialMode = "generated";
          refreshMaterials();
          said("Couldn’t load surface maps. Using generated colour and height.");
        }
        if (install) layers.forEach((layer, row) => {
          if (species[row] && !groundFromFile.has(row)) {
            materials.tile(row, species[row].groundTile);
            grass.setGroundLayer(row, layer);
          }
        });
      } else if (!reset) {
        await Promise.all(species.slice(0, materials.rows).map((_, row) => bake(row)));
      }
      if (current === revision) {
        materials.enabled.value = Number(use);
        materials.full.value = Number(use && materialMode === "full");
      }
    })().catch(() => {
      if (current !== revision) return;
      said("Couldn’t load Golf Turf materials. Using procedural turf.");
      return setTurfMaterials("procedural");
    }).finally(() => {
      if (current === revision) materialBar.setAttribute("aria-busy", "false");
    });
    return materialChange;
  };
  const refreshMaterials = segment<MaterialMode>(materialBar, [["Procedural", "procedural"], ["Generated", "generated"], ["Full", "full"]],
    () => materialMode, mode => void setTurfMaterials(mode));
  const condition = el<HTMLSelectElement>("turf-condition");
  for (const [key, label] of Object.entries(CONDITIONS)) condition.add(new Option(label, key));
  const setTurfCondition = (key: Condition) => {
    const sc = SCENES[at.scene];
    if (!turf || !sc?.turfView) return;
    temporal?.reset();
    contacts.clear();
    condition.value = key;
    materials.repair.value = Number(key === "repair");
    conditionSpecies(species, sc.species, key);
    grass.look.wet = key === "dew" ? 1 : 0;
    grass.look.strains = key === "autumn" ? 1 : 0.5;
    marks.set(ball.position.x, ball.position.z, sc.row < 2, key);
    grass.setSpecies(species);
    placeBall(ball.position.x, ball.position.z);
    refreshRail();
    refreshNumbers();
    bakeAll();
    refreshCaption();
  };
  condition.addEventListener("change", () => setTurfCondition(conditionKey(condition.value)));
  const turfViews = Object.keys(TURF_VIEWS) as TurfView[];
  // Keep the close cameras above the 60 mm canopy and aim through
  // the crown at the lie instead of looking horizontally into the tips.
  const framing = (key: TurfView) => {
    const base = TURF_VIEWS[key];
    if (SCENES[at.scene]?.id !== "golf-rough") return base;
    if (key === "putt") return { ...base, eye: 0.36, fov: 31 };
    if (key === "macro") return { ...base, eye: 0.135 };
    return base;
  };
  const turfCamera = (key: TurfView) => {
    const { ahead, eye, fov } = framing(key);
    const yaw = SCENES[at.scene].view.yaw;
    const x = ball.position.x + Math.sin(yaw) * ahead;
    const z = ball.position.z + Math.cos(yaw) * ahead;
    const pitch = Math.atan2(ball.position.y - heightAt(heights, x, z) - eye, ahead);
    return { x, z, eye, yaw, pitch, fov };
  };
  const inspection = el<HTMLSelectElement>("turf-inspect");
  const inspectionKeys = Object.keys(TURF_INSPECTIONS) as TurfInspection[];
  for (const key of inspectionKeys) inspection.add(new Option(TURF_INSPECTIONS[key].label, key));
  const inspectCamera = (key: TurfInspection) => {
    const aim = TURF_INSPECTIONS[key];
    const { yaw, ahead, eye, fov } = aim;
    const x = aim.x + Math.sin(yaw) * ahead;
    const z = aim.z + Math.cos(yaw) * ahead;
    const rise = heightAt(heights, aim.x, aim.z) + aim.focus - heightAt(heights, x, z) - eye;
    return { x, z, yaw, eye, fov, pitch: Math.atan2(rise, ahead) };
  };
  const setTurfView = (key: TurfView) => {
    inspection.value = "";
    refreshCaption();
    temporal?.reset();
    ballSet.ahead = TURF_VIEWS[key].ahead;
    Object.assign(view, turfCamera(key));
    refreshNumbers();
    refreshEye();
    refreshTurf();
  };
  const setInspection = (key: TurfInspection | "") => {
    if (!key) {
      setTurfView(turfViews.find(k => TURF_VIEWS[k].ahead === ballSet.ahead) ?? "putt");
      return;
    }
    contacts.finish();
    temporal?.reset();
    inspection.value = key;
    refreshCaption();
    Object.assign(view, inspectCamera(key));
    refreshNumbers();
    refreshTurf();
  };
  el("edge-line").addEventListener("click", () => setInspection("mowing-line"));
  el("edge-high").addEventListener("click", () => setInspection("mowing-high"));
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-edge-light]")) {
    button.addEventListener("click", () => {
      [light.sunAzimuth, light.sunElevation] = button.dataset.edgeLight!.split(",").map(Number);
      refreshLight();
      refreshNumbers();
      temporal?.reset();
    });
  }
  inspection.addEventListener("change", () => setInspection(inspection.value as TurfInspection | ""));
  function interact(action: ContactAction) {
    if (inspection.value && action !== "clear") setTurfView("putt");
    if (!temporalOn) return;
    if (action !== "clear" && ballSet.ahead > 2) setTurfView("putt");
    if (action === "step" && view.eye < 0.3) setTurfView("address");
    if (action === "divot" && view.eye < 0.1) setTurfView("putt");
    if (action === "roll" && !ballSet.on) {
      ballSet.on = true;
      placeBall();
    }
    contacts.act(action, last, view.yaw, ballSet.ahead);
    temporal?.reset();
  }
  for (const button of el("turf-contacts").querySelectorAll("button")) {
    button.addEventListener("click", () => interact(button.dataset.contact as ContactAction));
  }
  const refreshTurf = segment<TurfView>(el("turf-views"), turfViews.map(key => [TURF_VIEWS[key].label, key]),
    () => inspection.value ? null : turfViews.find(key => framing(key).eye === view.eye) ?? null, setTurfView);
  const refreshCaption = () => {
    const sc = SCENES[at.scene];
    el("eye").hidden = !!sc?.turfView;
    el("turf-views").hidden = !sc?.turfView;
    condition.hidden = !turf || !sc?.turfView;
    el("turf-options").hidden = condition.hidden;
    inspection.hidden = condition.hidden;
    el("compare-green").hidden = condition.hidden || !shotsFor(sc?.id).length;
    materialBar.hidden = condition.hidden;
    el("caption").hidden = !sc;
    if (!sc) return;
    el("caption-title").textContent = sc.turfView && species[sc.row]
      ? sc.title.split(" · ")[0] + " · " + tallLabel(species[sc.row].height) : sc.title;
    const inspect = sc.turfView && inspectionKeys.find(k => k === inspection.value);
    const target = inspect && TURF_INSPECTIONS[inspect];
    if (target) el("caption-title").textContent = target.label;
    el("caption-blurb").textContent = target
      ? "cuts" in target ? target.cuts.map(i => tallLabel(species[i].height)).join(" → ")
        : "The green, collar and fairway from 75 cm above the turf."
      : sc.blurb;
    el("caption-count").textContent = `${at.scene + 1} of ${SCENES.length}`;
    for (const card of el("gallery-cards").querySelectorAll("button")) card.setAttribute("aria-current", String(card.dataset.scene === sc.id));
  };
  const applyScene = (index: number, fromLink = false) => {
    const sc: Scene | undefined = SCENES[(index + SCENES.length) % SCENES.length];
    if (!sc) return;
    contacts.clear();
    at.scene = SCENES.indexOf(sc);
    setCanopy(canopy.checked);
    setStillwater(stillwater.checked);
    setGroundTruth(truth.checked);
    setCourseScale(scale.checked);
    setMacroRealism(macro.checked);
    setLivingRough(roughToggle.checked);
    inspection.querySelector<HTMLOptionElement>('option[value="fairway-rough"]')!.hidden = sc.id !== "golf-rough";
    condition.value = "fresh";
    materials.repair.value = 0;
    marks.set(0, 0, false, "fresh");
    course.mode.value = sc.turfView ? (sc.row < 2 ? 1 : 2) : 0;
    species = cloneSpecies(sc.species);
    plotLayout = sc.layout ?? TURF_LAYOUT;
    groundFromFile.clear();
    void setTurfMaterials(materialMode, true);
    grass.setSpecies(species);
    Object.assign(grass.style, sc.style ?? { broad: 0, flat: 0 });
    Object.assign(grass.look, LOOK_AS_MADE, sc.look ?? {});
    if (sc.mow) {
      mow.width = sc.mow[0];
      mow.heading = sc.mow[1];
      grass.look.mown = true;
    }
    if (sc.turfView) {
      mow.previousPattern = "stripes";
      mow.previousHeading = mow.heading + 90;
    }
    Object.assign(view, sc.view, fromLink && !sc.turfView ? requestedView : undefined);
    [light.sunAzimuth, light.sunElevation] = sc.sun;
    [light.windHeading, light.windSpeed] = sc.wind;
    chosen.row = Math.min(sc.row, species.length - 1);
    setPlot(sc.plot);
    setBall(sc.ball ?? null);
    if (sc.turfView) {
      if (fromLink && query.has("condition")) setTurfCondition(conditionKey(query.get("condition")));
      if (fromLink) {
        if (linkedPreset && linkedPreset.species.length === sc.species.length) {
          species = linkedPreset.species;
          grass.setSpecies(species);
          Object.assign(grass.look, linkedPreset.look);
          Object.assign(grass.style, linkedPreset.style);
          if (plotAsked !== null && Number.isInteger(+plotAsked) && +plotAsked >= 0 && +plotAsked < species.length) setPlot(+plotAsked);
        }
        const passes = (query.get("mow") ?? "").split(",").map(Number);
        if (passes.length === 2 && passes.every(Number.isFinite)) [mow.width, mow.heading] = passes;
        if (query.has("grain")) {
          const [prior, angle] = query.get("grain")!.split(",");
          mow.previousPattern = parsePattern(prior);
          if (Number.isFinite(Number(angle))) mow.previousHeading = Number(angle);
        }
        if (sunAsked.length === 2 && sunAsked.every(Number.isFinite)) [light.sunAzimuth, light.sunElevation] = sunAsked;
        const lie = (query.get("lie") ?? "").split(",").map(Number);
        if (lie.length === 5 && lie.every(Number.isFinite)) {
          Object.assign(ballSet, { on: !!lie[4], showing: lie[2], uncover: lie[3] });
          placeBall(lie[0], lie[1]);
        }
      }
      const askedView = fromLink && turfViews.find(key => key === query.get("camera"));
      setTurfView(askedView || sc.turfView);
      const inspect = fromLink && inspectionKeys.find(k => k === (query.get("inspect") ?? query.get("camera")));
      if (inspect && (inspect !== "fairway-rough" || sc.id === "golf-rough")) setInspection(inspect);
      if (fromLink && requestedView) {
        Object.assign(view, requestedView);
        refreshTurf();
      }
    }
    bench.show = (fromLink && requestedShow) || sc.show || "The plot";
    Object.assign(bench, { yaw: 0.7, pitch: 0.22, zoom: 1 });
    setBench();
    refreshBar();
    refreshShow();
    refreshEye();
    refreshLight();
    rebuildSpecies();
    refreshNumbers();
    bakeAll();
    save();
    refreshCaption();
  };
  const THUMBS = import.meta.glob<string>("./thumbs/*.jpg", {
    eager: true,
    query: "?url",
    import: "default",
  });
  const cards = SCENES.map((sc, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.dataset.scene = sc.id;
    const picture = document.createElement("span");
    picture.className = "picture";
    // (Until its picture is there, a card is its grass's own colour.)
    const main = sc.species[sc.row];
    picture.style.background = `linear-gradient(to top, color-mix(in srgb, ${main.color} 78%, black), ${main.color} 58%, #c6d6e2 58%, #7fa7d6)`;
    const thumbUrl = THUMBS[`./thumbs/${sc.id}.jpg`];
    if (thumbUrl) {
      const img = new Image();
      img.alt = "";
      img.addEventListener("error", () => img.remove());
      img.src = thumbUrl;
      picture.append(img);
    }
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = sc.title;
    const blurb = document.createElement("span");
    blurb.className = "blurb";
    blurb.textContent = sc.blurb;
    card.append(picture, title, blurb);
    card.addEventListener("click", () => {
      applyScene(i);
      gallery.close();
    });
    return card;
  });
  for (const golf of [true, false]) {
    const title = document.createElement("h2");
    title.textContent = golf ? "Golf Turf" : "Field studies";
    el("gallery-cards").append(title, ...cards.filter((_, i) => !!SCENES[i].turfView === golf));
  }
  el("open-gallery").addEventListener("click", () => gallery.showModal());
  el("gallery-close").addEventListener("click", () => gallery.close());
  gallery.addEventListener("click", (e) => {
    if (e.target === gallery) gallery.close();
  });
  // Compare on the original canvas. No second renderer or shared history
  // between shots. The 3:2 buffer keeps the blades resolved in small panes.
  let studyKey: TurfShot = "low";
  let savedStudy: { camera: typeof view; sun: typeof light; x: number; z: number; macro: boolean; detail: boolean; clouds: boolean } | undefined;
  const chooseDetail = (value: boolean) => {
    el<HTMLInputElement>("turfDetail").checked = grass.look.turfDetail = value;
    el("study-state").textContent = value ? "· Turf detail" : "· Original";
    temporal?.reset();
  };
  const chooseShot = (key: TurfShot) => {
    studyKey = key;
    const shot = TURF_SHOTS[key];
    el<HTMLImageElement>("study-image").src = studyUrl(key);
    study.style.setProperty("--contact-x", `${100 * shot.x / 2496}%`);
    Object.assign(view, studyCamera(key, ball.position, BALL_RADIUS,
      (x, z) => heightAt(heights, x, z)));
    Object.assign(light, { sunAzimuth: shot.azimuth, sunElevation: shot.elevation, windSpeed: 0 });
    temporal?.reset();
  };
  const refreshDetail = segment(el("study-detail"), [["Original", false], ["Turf detail", true]], () => grass.look.turfDetail, chooseDetail);
  const openStudy = (requested?: TurfShot) => {
    const scene = SCENES[at.scene];
    const shots = shotsFor(scene?.id);
    if (study.open || !turf || !shots.length) return;
    const key = shots.find(([, k]) => k === (requested ?? studyKey))?.[1] ?? shots[0][1];
    if (requested && requested !== key) return;
    if (!ballSet.on || KINDS[bench.show]) return said("Show the ball on the plot to compare the turf.");
    contacts.finish();
    keys.clear();
    savedStudy = { camera: { ...view }, sun: { ...light }, x: ball.position.x, z: ball.position.z, macro: macro.checked, detail: grass.look.turfDetail, clouds: clouds.on };
    clouds.on = false;
    setMacroRealism(true);
    // The normal collar scene straddles two cuts. Fill the reference
    // frame with one cut, keeping the lie and the same physical ball.
    if (key === "collar") placeBall(10.5, 0);
    el("study-title").textContent = scene.title;
    el<HTMLImageElement>("study-image").alt = key === "collar" ? "White ball on the collar" : "White ball on a putting green";
    const angles = el("study-angle");
    angles.replaceChildren();
    angles.hidden = shots.length < 2;
    const refreshShot = segment(angles, shots, () => studyKey, chooseShot);
    chooseShot(key);
    chooseDetail(grass.look.turfDetail);
    refreshShot();
    refreshDetail();
    el("study-live").append(canvas);
    study.showModal();
  };
  el("compare-green").addEventListener("click", () => openStudy());
  el("study-zoom").addEventListener("click", () => {
    el("study-zoom").setAttribute("aria-pressed", String(study.classList.toggle("zoom")));
  });
  study.addEventListener("keydown", e => {
    if (e.key.toLowerCase() === "d" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      chooseDetail(!grass.look.turfDetail);
      refreshDetail();
    }
  });
  el("study-exit").addEventListener("click", () => study.close());
  study.addEventListener("close", () => {
    if (!savedStudy) return;
    document.body.prepend(canvas);
    Object.assign(view, savedStudy.camera);
    if (studyKey === "collar") placeBall(savedStudy.x, savedStudy.z);
    Object.assign(light, savedStudy.sun);
    clouds.on = savedStudy.clouds;
    chooseDetail(savedStudy.detail);
    setMacroRealism(savedStudy.macro);
    savedStudy = undefined;
  });
  const referenceView = (sceneId: string, azimuth: number, elevation: number) => {
    applyScene(SCENES.findIndex(s => s.id === sceneId));
    setMacroRealism(true);
    setTurfView("macro");
    light.sunAzimuth = azimuth;
    light.sunElevation = elevation;
    light.windSpeed = 0;
    refreshNumbers();
    refreshLight();
  };
  el("ref-green").addEventListener("click", () => referenceView("golf-green", 112, 24));
  el("ref-cut").addEventListener("click", () => referenceView("golf-first-cut", 178, 12));
  el("caption-prev").addEventListener("click", () => applyScene(at.scene - 1));
  el("caption-next").addEventListener("click", () => applyScene(at.scene + 1));
  el("caption-all").addEventListener("click", () => gallery.showModal());
  addEventListener("keydown", (e) => {
    if (study.open || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.("input:not(#turf-canopy, #turf-stillwater, #turf-truth, #turf-course, #turf-macro, #turf-rough, #turf-edges, #edge-parts input, #macro-parts input), textarea, select, dialog")) return;
    if (e.key === "g" || e.key === "G") gallery.showModal();
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "x") setMowingEdges(!edges.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "r") setMacroRealism(!macro.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "b") setCourseScale(!scale.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "v") setGroundTruth(!truth.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "t") setStillwater(!stillwater.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "c") setCanopy(!canopy.checked);
    if (!condition.hidden && !e.repeat && e.key.toLowerCase() === "m") {
      const step = e.shiftKey ? modes.length - 1 : 1;
      void setTurfMaterials(modes[(modes.indexOf(materialMode) + step) % modes.length]);
    }
    if (e.key === "]") applyScene(at.scene + 1);
    if (e.key === "[") applyScene(at.scene - 1);
  });

  // Presets: the lab's state as JSON, to keep and to hand to a game.
  const box = el<HTMLDialogElement>("preset");
  const text = el<HTMLTextAreaElement>("preset-text");
  const note = el("preset-note");
  const starter = (): Preset => ({ version: 1, species: cloneSpecies(TURF_SPECIES), style: { broad: 0, flat: 0 }, look: { clumpSize: 0.85, macro: 0.3, edgeWobble: 0.03, groundShade: 1 } });
  el("open-preset").addEventListener("click", () => {
    text.value = JSON.stringify(preset(), null, 2);
    note.textContent = "";
    box.showModal();
  });
  el("preset-close").addEventListener("click", () => box.close());
  el("preset-copy").addEventListener("click", () => {
    navigator.clipboard.writeText(text.value).then(() => (note.textContent = "Copied."), () => (note.textContent = "Could not copy: select the text instead."));
  });
  el("preset-reset").addEventListener("click", () => {
    load(starter());
    save();
    text.value = JSON.stringify(preset(), null, 2);
    note.textContent = "Back to the lab's own grasses.";
  });
  el("preset-load").addEventListener("click", () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.value);
    } catch {
      note.textContent = "That is not JSON.";
      return;
    }
    const bad = load(parsed);
    note.textContent = bad ? `Not loaded: ${bad}.` : "Loaded.";
    if (!bad) save();
  });
  try {
    // (A preset in the link, from "Copy view", goes before what the lab kept; neither is kept over the other.)
    const linked = query.get("preset");
    const kept = localStorage.getItem(STORE_KEY);
    if (linked) {
      if (load(JSON.parse(linked)) === null) linkedPreset = preset();
    }
    else if (kept && !query.has("fresh")) load(JSON.parse(kept));
  } catch {
    // Nothing kept, or not readable: the starter species stand.
  }
  // (A first visit, or a link that asks for one, starts on a scene with the gallery open over it.)
  const sceneAsked = SCENES.findIndex((sc) => sc.id === query.get("scene"));
  let keptAny = false;
  try {
    keptAny = localStorage.getItem(STORE_KEY) !== null && !query.has("fresh");
  } catch {
    // No storage: a first visit every time.
  }
  if (sceneAsked >= 0) applyScene(sceneAsked, true);
  else if (!query.get("preset") && !keptAny && !query.has("at") && !query.has("plot") && !query.has("show")) {
    applyScene(1);
    if (!query.has("quiet")) gallery.showModal();
  }
  if (KINDS[bench.show] && query.has("overhead")) Object.assign(bench, { pitch: 1.45, zoom: 1.2 });
  refreshCaption();
  bakeAll();

  /** Say something in the status strip that stays a few seconds, over the running readout. */
  let saidUntil = 0;
  function said(message: string) {
    hud.textContent = message;
    saidUntil = performance.now() + 6000;
  }
  const fwd = new THREE.Vector3();
  let frames = 0;
  const initialShot = query.get("study");
  if (initialShot === "low" || initialShot === "high" || initialShot === "collar") openStudy(initialShot);
  let drawn = 0;
  let counting = false;
  let fpsSince = performance.now();
  let fps = 0;
  let last = performance.now() / 1000;

  function tick(now: number) {
    const dt = Math.min(0.1, Math.max(0, now - last));
    last = now;
    const w = study.open ? 1620 / renderer.getPixelRatio() : canvas.clientWidth;
    const h = study.open ? 1080 / renderer.getPixelRatio() : canvas.clientHeight;
    // (A pane out of view has no size, and there is no picture of no size to draw.)
    if (w === 0 || h === 0) return;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.fov = view.fov;
    const onBench = KINDS[bench.show] !== null;
    grass.object.visible = ground.visible = !onBench;
    ball.visible = ballOn && !onBench;
    specimen.object.visible = stand.visible = onBench;

    const speed = (1.2 + view.eye * 1.5) * (keys.has("shift") ? 4 : 1) * dt;
    const along = (keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0);
    const across = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    const fx = -Math.sin(view.yaw);
    const fz = -Math.cos(view.yaw);
    if (onBench) {
      // The eye goes round the specimen, far enough off to hold all of it.
      specimen.update(now);
      const tall = specimen.height;
      const span = Math.max(tall, specimen.radius * 2) * 1.3;
      const away = ((span / 2 / Math.tan((view.fov * Math.PI) / 360)) * bench.zoom) / Math.min(1, camera.aspect);
      const mid = BENCH_AT.y + tall * 0.45;
      camera.position.set(BENCH_AT.x + Math.sin(bench.yaw) * Math.cos(bench.pitch) * away, mid + Math.sin(bench.pitch) * away, BENCH_AT.z + Math.cos(bench.yaw) * Math.cos(bench.pitch) * away);
      camera.lookAt(BENCH_AT.x, mid, BENCH_AT.z);
      camera.near = away * 0.05;
      stand.scale.setScalar(Math.max(specimen.radius * 2.6, tall * 1.2, 0.02));
    } else {
      view.x = Math.min(60, Math.max(-60, view.x + (fx * along - fz * across) * speed));
      view.z = Math.min(60, Math.max(-60, view.z + (fz * along + fx * across) * speed));
      camera.position.set(view.x, heightAt(heights, view.x, view.z) + view.eye, view.z);
      camera.rotation.set(view.pitch, view.yaw, 0, "YXZ");
      camera.near = cutAway.near;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    contacts.tick(now);
    sky.position.copy(camera.position);
    materials.eye.value.copy(camera.position);
    materials.wet.value = grass.look.wet;

    const sunAz = (light.sunAzimuth * Math.PI) / 180;
    const sunEl = (light.sunElevation * Math.PI) / 180;
    grass.environment.sun.set(Math.sin(sunAz) * Math.cos(sunEl), Math.sin(sunEl), Math.cos(sunAz) * Math.cos(sunEl));
    skySun.value.copy(grass.environment.sun);
    // The hour's light: white and high at noon, warm and long at either end of the day.
    const low = 1 - Math.min(1, Math.max(0, (light.sunElevation - 5) / 27));
    const lowS = low * low * (3 - 2 * low);
    grass.environment.sunTint.set(1.14 + 0.2 * lowS, 1.04 - 0.12 * lowS, 0.86 - 0.3 * lowS);
    grass.environment.shadeTint.set(0.6 - 0.08 * lowS, 0.7 - 0.1 * lowS, 0.88 - 0.04 * lowS);
    // Both comparison states share the same clear-sun lighting. The
    // reference shadows have much less sky fill than the normal lab.
    skyFill.value = study.open ? 0.49 : 0.82;
    if (study.open) {
      grass.environment.sunTint.set(1.16, 1.02, 0.83);
      grass.environment.shadeTint.set(0.11, 0.15, 0.24);
    }
    skyHorizon.value.copy(SKY).lerp(DUSK, lowS);
    skyOverhead.value.copy(OVERHEAD).lerp(DEEP, lowS);
    skyLow.value = lowS;
    (scene.fog as THREE.Fog).color.copy(skyHorizon.value);
    const windAz = (light.windHeading * Math.PI) / 180;
    grass.environment.wind.set(Math.sin(windAz), Math.cos(windAz), light.windSpeed);
    uClouds.value.set(clouds.on ? 1 : 0, now);
    grass.show.tufts = show.tufts;
    grass.show.leaves = show.fineLeaves;

    // The fine leaves go where the picture's lower third meets the ground (the foreground is where a leaf is
    // largest), or a few metres ahead when it does not.
    camera.getWorldDirection(fwd);
    const hLen = Math.hypot(fwd.x, fwd.z);
    // (Further off through a longer lens.)
    const ahead = Math.min(Math.min(12, 3 * (Math.tan((25 * Math.PI) / 180) / Math.tan((view.fov * Math.PI) / 360))), Math.max(0.4, view.eye / Math.tan(Math.max(-view.pitch + (view.fov * Math.PI) / 720, 0.05))));
    const lookX = view.x + (fwd.x / Math.max(hLen, 1e-3)) * ahead;
    const lookZ = view.z + (fwd.z / Math.max(hLen, 1e-3)) * ahead;
    const lookAt = hLen > 1e-3 ? { x: lookX, y: heightAt(heights, lookX, lookZ), z: lookZ } : undefined;
    grass.update(renderer, camera, now, lookAt);
    if (temporalOn && !onBench) {
      temporal ??= createStillwater();
      temporal.render(renderer, scene, camera, ballOn ? { x: ball.position.x, y: ball.position.y, z: ball.position.z, radius: BALL_RADIUS } : undefined);
    } else {
      temporal?.reset();
      renderer.render(scene, camera);
    }

    // (How many plants were drawn: asked of the graphics card now and then, as it is a wait.)
    if (!measuring && !counting && frames % 12 === 0) {
      counting = true;
      grass.countDrawn(renderer).then((n) => (drawn = n), () => undefined).finally(() => (counting = false));
    }
    frames++;
    const wall = performance.now();
    if (wall - fpsSince > 250) {
      fps = (frames * 1000) / (wall - fpsSince);
      frames = 0;
      fpsSince = wall;
      const fmtPlants = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
      if (wall > saidUntil) hud.textContent = onBench
        ? `${bench.show} · ${species[chosen.row].name} · ${tallLabel(specimen.height)} tall`
        : `${fps.toFixed(0)} frames a second · ${fmtPlants(drawn)} of ${(grass.stats.plants / 1000).toFixed(0)}k plants drawn · eye at ${view.eye < 1 ? `${(view.eye * 100).toFixed(0)} cm` : `${view.eye.toFixed(1)} m`}`;
    }
  }
  renderer.setAnimationLoop(() => {
    if (!measuring) tick(performance.now() / 1000);
  });

  // The benchmark: five fixed views, the graphics card's own time for each.
  let measuring = false;
  const BENCH_VIEWS: [string, { x: number; z: number; eye: number; yaw: number; pitch: number }][] = [
    ["Standing, the mixed plot", { x: 14, z: 12, eye: 1.7, yaw: 0.9, pitch: -0.22 }],
    ["Knee height, the mown strip", { x: 10.6, z: 21, eye: 0.5, yaw: 0.36, pitch: -0.13 }],
    ["Ankle height, the rough's edge", { x: 9.5, z: 4, eye: 0.2, yaw: 0.5, pitch: -0.16 }],
    ["1.3 m, in the meadow", { x: 38, z: -16, eye: 1.3, yaw: -0.927, pitch: -0.35 }],
    ["Overhead, 12 m", { x: -4, z: 2, eye: 12, yaw: 0.3, pitch: -0.9 }],
  ];
  const measure = async () => {
    if (measuring) return null;
    measuring = true;
    contacts.finish();
    const was = { ...view };
    const prevShow = bench.show;
    bench.show = "The plot";
    const rows: { view: string; compute: number; draw: number }[] = [];
    try {
      if (SCENES[at.scene]?.turfView) {
        const queue = (renderer.backend as unknown as { device: GPUDevice }).device.queue;
        // A scene change schedules its bakes for the next task. Flush
        // those together with the scene's light before any timed frames.
        await materialChange;
        if (grass.look.livingRough) await grass.loadRoughMaterial().catch(() => undefined);
        if (grass.look.groundTruth || grass.look.courseScale) await grass.bakeCanopy(renderer);
        tick(last);
        await Promise.all(species.map((_, row) => bake(row)));
        const times: { view: string; ms: number; triangles: number }[] = [];
        const cameras = turfViews.map(key => ({ label: TURF_VIEWS[key].label, camera: turfCamera(key) }));
        const inspect = inspectionKeys.find(k => k === inspection.value);
        if (inspect) cameras.push({ label: TURF_INSPECTIONS[inspect].label, camera: inspectCamera(inspect) });
        for (const { label, camera } of cameras) {
          Object.assign(view, camera);
          for (let i = 0; i < 12; i++) tick(last);
          await queue.onSubmittedWorkDone();
          const batches = [];
          for (let j = 0; j < 5; j++) {
            const start = performance.now();
            for (let i = 0; i < 24; i++) tick(last);
            await queue.onSubmittedWorkDone();
            batches.push((performance.now() - start) / 24);
          }
          await grass.countDrawn(renderer);
          times.push({ view: label, ms: batches.sort((a, b) => a - b)[2], triangles: grass.stats.bladeTriangles });
        }
        const text = [
          `${el("caption-title").textContent} · ${turf ? CONDITIONS[conditionKey(condition.value)] + " · " + materialMode + " · Canopy " + (grass.look.canopy ? "on" : "off") + " · Stillwater " + (temporalOn ? "on" : "off") + " · Ground Truth " + (grass.look.groundTruth ? "on" : "off") + " · Course Scale " + (grass.look.courseScale ? "on" : "off") + " · Mowing Edges " + (grass.look.mowingEdges ? "on" : "off") + " · Macro Realism " + (grass.look.macroRealism ? macroParts.filter(k => grass.look[k]).join(", ") || "no features" : "off") : "Original turf"} · ${canvas.width} × ${canvas.height}`,
          "Median of 5 × 24 frames, including GPU completion",
          "", "view        ms/frame    grass triangles",
          ...times.map(r => `${r.view.padEnd(10)}${r.ms.toFixed(2).padStart(9)}${r.triangles.toLocaleString().padStart(19)}`),
        ].join("\n");
        return { rows: times, text };
      }
      for (const [name, at] of BENCH_VIEWS) {
        Object.assign(view, at, { fov: 50 });
        for (let i = 0; i < 20; i++) tick(last + 1 / 60);
        await renderer.resolveTimestampsAsync("compute");
        await renderer.resolveTimestampsAsync("render");
        const frames = 40;
        let compute = 0;
        let draw = 0;
        for (let i = 0; i < frames; i++) {
          tick(last + 1 / 60);
          compute += Number(await renderer.resolveTimestampsAsync("compute")) || 0;
          draw += Number(await renderer.resolveTimestampsAsync("render")) || 0;
        }
        rows.push({ view: name, compute: compute / frames, draw: draw / frames });
      }
    } finally {
      Object.assign(view, was);
      bench.show = prevShow;
      measuring = false;
      refreshEye();
      refreshNumbers();
    }
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const info = (await navigator.gpu.requestAdapter())?.info;
    const lines = [
      `${[info?.vendor, info?.architecture].filter(Boolean).join(" ") || "unknown graphics"} · ${size.x} x ${size.y} · ${(grass.stats.plants / 1000).toFixed(0)}k plants`,
      "",
      "view                              compute    draw    total",
      ...rows.map((r) => `${r.view.padEnd(32)} ${r.compute.toFixed(2).padStart(6)} ms ${r.draw.toFixed(2).padStart(6)} ms ${(r.compute + r.draw).toFixed(2).padStart(6)} ms`),
    ];
    return { rows, text: lines.join("\n") };
  };
  const benchBox = el<HTMLDialogElement>("bench");
  el("open-bench").addEventListener("click", async () => {
    el("bench-text").textContent = "Measuring…";
    el("bench-note").textContent = "";
    benchBox.showModal();
    const found = await measure();
    if (found) el("bench-text").textContent = found.text;
  });
  el("bench-close").addEventListener("click", () => benchBox.close());
  el("bench-copy").addEventListener("click", () => {
    navigator.clipboard.writeText(el("bench-text").textContent ?? "").then(() => (el("bench-note").textContent = "Copied."), () => (el("bench-note").textContent = "Could not copy: select the text instead."));
  });

  applyStudioView = (viewName, row = chosen.row) => {
    chosen.row = Math.max(0, Math.min(species.length - 1, row));
    const sp = species[chosen.row];
    if (viewName === "clump" || viewName === "tuft") {
      bench.show = viewName === "tuft" ? "One tuft" : "One clump";
      bench.another = 1;
      bench.yaw = viewName === "tuft" ? 0.55 : 0.7;
      bench.pitch = viewName === "tuft" ? 0.16 : 0.2;
      bench.zoom = viewName === "tuft" ? 0.92 : 0.95;
      light.sunAzimuth = 300;
      light.sunElevation = 32;
      light.windHeading = 70;
      light.windSpeed = viewName === "tuft" ? 1.0 : 1.5;
      setBench();
    } else if (viewName === "grazing") {
      bench.show = "The plot";
      setPlot(chosen.row);
      setBall(null);
      grass.look.mown = false;
      const eye = Math.min(0.88, Math.max(0.24, (sp?.height ?? 0.3) * 1.25));
      Object.assign(view, { x: -14, z: 6, eye, yaw: 2.35, pitch: -0.14, fov: 44 });
      light.sunAzimuth = 315;
      light.sunElevation = 16;
      light.windHeading = 210;
      light.windSpeed = 3.5;
    } else if (viewName === "sward") {
      bench.show = "The plot";
      setPlot(chosen.row);
      setBall(null);
      grass.look.mown = false;
      Object.assign(view, { x: -14, z: 8, eye: 1.55, yaw: 2.35, pitch: -0.26, fov: 48 });
      light.sunAzimuth = 205;
      light.sunElevation = 34;
      light.windHeading = 240;
      light.windSpeed = 3.5;
    } else if (viewName === "ball-lie") {
      bench.show = "The plot";
      setPlot(chosen.row);
      grass.look.mown = true;
      Object.assign(view, { x: 10.6, z: 21, eye: 0.22, yaw: 0.36, pitch: -0.38, fov: 36 });
      setBall({ ahead: 0.45, showing: 0.5, uncover: 0.55 });
      light.sunAzimuth = 140;
      light.sunElevation = 36;
      light.windHeading = 90;
      light.windSpeed = 2.0;
    } else if (viewName === "stripes") {
      bench.show = "The plot";
      setPlot(chosen.row);
      setBall(null);
      grass.look.mown = true;
      mow.width = 2.6;
      mow.heading = 10;
      Object.assign(view, { x: 2, z: 24, eye: 4.5, yaw: 0.18, pitch: -0.28, fov: 48 });
      light.sunAzimuth = 215;
      light.sunElevation = 24;
      light.windHeading = 70;
      light.windSpeed = 2.0;
    }
    refreshBar();
    refreshShow();
    refreshEye();
    refreshLight();
    refreshRail();
    refreshNumbers();
  };

  interface McpPayload {
    speciesKey?: string;
    species?: Species;
    studioView?: "clump" | "tuft" | "grazing" | "sward" | "ball-lie" | "stripes";
    sceneId?: string;
    sun?: [number, number];
    wind?: [number, number];
    style?: Partial<{ broad: number; flat: number }>;
    distance?: Partial<GrassDistance>;
    transitions?: Partial<GrassTransitions>;
    showPhoto?: boolean;
  }

  const applyMcpPayload = async (payload: McpPayload) => {
    if (typeof payload.sceneId === "string") {
      const idx = SCENES.findIndex((sc) => sc.id === payload.sceneId);
      if (idx >= 0) applyScene(idx);
    }

    let nextSp: Species | null = null;
    if (payload.species && !checkSpecies([payload.species])) {
      nextSp = cloneSpecies([payload.species])[0];
    } else if (typeof payload.speciesKey === "string" && payload.speciesKey in GRASSES) {
      nextSp = cloneSpecies([GRASSES[payload.speciesKey as GrassName]])[0];
    }

    if (nextSp) {
      const existingRow = species.findIndex((s) => s.name.toLowerCase() === nextSp!.name.toLowerCase());
      if (existingRow >= 0) chosen.row = existingRow;
      species[chosen.row] = nextSp;
      grass.setSpecies(species);
      await bake(chosen.row);
      rebuildSpecies();
      save();
    }

    if (payload.style) Object.assign(grass.style, payload.style);
    if (payload.distance) Object.assign(grass.distance, resolveDistance({ ...grass.distance, ...payload.distance }));
    if (payload.transitions) Object.assign(grass.transitions, resolveTransitions({ ...grass.transitions, ...payload.transitions }));
    if (Array.isArray(payload.sun) && payload.sun.length === 2) {
      light.sunAzimuth = Number(payload.sun[0]);
      light.sunElevation = Number(payload.sun[1]);
    }
    if (Array.isArray(payload.wind) && payload.wind.length === 2) {
      light.windHeading = Number(payload.wind[0]);
      light.windSpeed = Number(payload.wind[1]);
    }
    if (payload.studioView) applyStudioView(payload.studioView, chosen.row);
    if (typeof payload.showPhoto === "boolean") {
      photo.on = payload.showPhoto;
      refreshPhoto();
    }
    refreshNumbers();
  };

  const captureMcpViews = async (ask: {
    speciesKey?: string;
    species?: Species;
    views?: string[];
    maxPx?: number;
    keepState?: boolean;
  }) => {
    const prevShow = bench.show;
    const prevPlot = field.plot;
    const prevRow = chosen.row;
    const prevView = { ...view };
    const prevLight = { ...light };
    const prevMown = grass.look.mown;
    const prevBall = { ...ballSet };

    try {
      if (ask.species || ask.speciesKey) {
        await applyMcpPayload({ species: ask.species, speciesKey: ask.speciesKey });
      }
      const requested = Array.isArray(ask.views) && ask.views.length > 0 ? ask.views : ["clump", "grazing", "sward"];
      const maxPx = typeof ask.maxPx === "number" ? Math.max(240, Math.min(1200, Math.round(ask.maxPx))) : 768;
      const shots: { view: string; width: number; height: number; data: string; species: string }[] = [];
      const out = document.createElement("canvas");
      const outCtx = out.getContext("2d")!;

      for (const v of requested) {
        if (v === "clump" || v === "tuft" || v === "grazing" || v === "sward" || v === "ball-lie" || v === "stripes") {
          applyStudioView(v, chosen.row);
        }
        for (let i = 0; i < 4; i++) {
          tick(last + 1 / 60);
          await yieldToPage();
        }

        const cw = canvas.width;
        const ch = canvas.height;
        const srcW = Math.min(cw, Math.round((ch * 3) / 2));
        const srcH = Math.round((srcW * 2) / 3);
        const sx = Math.round((cw - srcW) * 0.5);
        const sy = Math.round((ch - srcH) * 0.5);
        out.width = maxPx;
        out.height = Math.round((maxPx * 2) / 3);
        outCtx.drawImage(canvas, sx, sy, srcW, srcH, 0, 0, out.width, out.height);
        const pngData = out.toDataURL("image/png").split(",")[1] ?? "";
        shots.push({ view: v, width: out.width, height: out.height, data: pngData, species: species[chosen.row]?.name ?? "Unknown" });
      }
      return { ok: true, shots };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      if (!ask.keepState) {
        chosen.row = prevRow;
        bench.show = prevShow;
        setPlot(prevPlot);
        Object.assign(view, prevView);
        Object.assign(light, prevLight);
        grass.look.mown = prevMown;
        setBall(prevBall.on ? { ahead: prevBall.ahead, showing: prevBall.showing, uncover: prevBall.uncover } : null);
        setBench();
        refreshBar();
        refreshShow();
        refreshEye();
        refreshLight();
        refreshRail();
        refreshNumbers();
        tick(last + 1 / 60);
      }
    }
  };

  connectStudio<McpPayload & Record<string, unknown>>(import.meta.hot, {
    channel: "grass",
    onPush: (payload) => applyMcpPayload(payload),
    onCapture: (ask) => captureMcpViews(ask),
  });

  // For checking the lab by script: a pane out of view draws no frames of its own.
  (window as unknown as Record<string, unknown>).__grassLab = {
    renderer,
    view,
    light,
    show,
    grass,
    measure,
    bakeAll,
    mow,
    setBare,
    refreshShow,
    refreshBar,
    bench,
    specimen,
    setBench,
    applyStudioView,
    applyMcpPayload,
    captureMcpViews,
    addPictures,
    /** Draw `n` frames, `dt` seconds apart. */
    frame(n = 1, dt = 1 / 60) {
      for (let i = 0; i < n; i++) tick(last + dt);
      return last;
    },
    preset,
    load,
    /**
     * The card's placement set against its twin in plain numbers (src/rank.ts): for some squares, each
     * plant's place, its cell's rank and its hash, as the card works them out and as the twin does.
     */
    /** The card's placement of a square's first `plants` plants (`probePlacement`): x, z, rank, hash each. */
    probe: (sq: { count: number; spacing: number; focusX: number; focusZ: number; plants: number }) => probePlacement(renderer, sq),
    async checkPlacement() {
      const ranks = grassRanks();
      const report = [];
      for (const sq of [{ count: 96, spacing: 0.03, focusX: 1.7, focusZ: -2.2 }, { count: 160, spacing: 0.06, focusX: -517.3, focusZ: 902.6 }, { count: 200, spacing: 0.12, focusX: 31.25, focusZ: 7.5 }]) {
        const plants = sq.count * sq.count;
        const card = await probePlacement(renderer, { ...sq, plants });
        let place = 0;
        let rankOff = 0;
        let hashOff = 0;
        const firstOff: unknown[] = [];
        for (let i = 0; i < plants; i++) {
          const p = finePlace(i, sq.count, sq.spacing, sq.focusX, sq.focusZ);
          place = Math.max(place, Math.abs(card[i * 4] - p.x), Math.abs(card[i * 4 + 1] - p.z));
          if (card[i * 4 + 2] !== rankOf(ranks, p.cx, p.cz)) rankOff++;
          if (card[i * 4 + 3] !== p.r0) {
            hashOff++;
            if (firstOff.length < 4) firstOff.push({ i, cx: p.cx, cz: p.cz, card: card[i * 4 + 3], twin: p.r0 });
          }
        }
        report.push({ ...sq, plants, worstPlaceM: place, ranksOff: rankOff, hashesOff: hashOff, firstOff });
      }
      return report;
    },
    scenes: SCENES,
    setTurfView,
    setInspection,
    setTurfMaterials,
    setCanopy,
    setStillwater,
    setGroundTruth,
    setCourseScale,
    setMowingEdges,
    setMacroRealism,
    setLivingRough,
    interact,
    setTurfCondition,
    clouds,
    setBall,
    ballSet,
    placeBall,
    ball,
    ground,
    cutAway,
    applyScene,
    /** The picture as it is now, as a JPEG `wide` pixels across (3:2, cut from its middle). */
    shot(wide = 720) {
      tick(last + 1 / 60);
      const out = document.createElement("canvas");
      out.width = wide;
      out.height = Math.round((wide * 2) / 3);
      const cut = Math.min(canvas.width, (canvas.height * 3) / 2);
      out.getContext("2d")!.drawImage(canvas, (canvas.width - cut) / 2, (canvas.height - (cut * 2) / 3) / 2, cut, (cut * 2) / 3, 0, 0, out.width, out.height);
      return out.toDataURL("image/jpeg", 0.86);
    },
  };
}

start().catch((err) => console.error(err));
