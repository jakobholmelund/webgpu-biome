// The flora lab: pick a species, change its settings, see one plant, a patch, or the same plant on four days
// of its year, beside a 1 m rule and a person, against its reference plate; export or import it as a preset.
// Everything it draws goes through the package's public API (`createFlora`, `packFlora`) and every preset
// through `parseFloraSpecies`.
//
// Page settings: ?species=<id>&view=plant|patch|seasons&light=morning|noon|backlit|overcast&day=1..365&wind=m/s
// The MCP studio (`pnpm --filter webgpu-flora mcp`) pushes species and settings and captures views.

import * as THREE from "three/webgpu";
import { Fn, If, Loop, abs, clamp, cos, cross, dot, exp, float, floor, fract, fwidth, int, ivec2, length, max, min, mix, normalWorld, normalize, positionLocal, positionWorld, pow, select, sin, smoothstep, step, texture, textureLoad, uniform, uniformArray, uv, vec2, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import "../../../tooling/studio/lab.css";
import { type FieldSpec, buildSpeciesForm, download, uncoveredKeys } from "../../../tooling/studio/form.ts";
import { type StudioCaptureReply, type StudioShot, canvasShot, connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";
import labFloorAlbedoUrl from "./assets/lab_woodland_floor.albedo.avif";
import labFloorNormalUrl from "./assets/lab_woodland_floor.normal.avif";
import labBarkAlbedoUrl from "./assets/lab_oak_moss_bark.albedo.avif";
import labBarkNormalUrl from "./assets/lab_oak_moss_bark.normal.avif";
import {
  FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_LOCUS_NAMES,
  FLORA_LOOKS,
  FLORA_PRESETS,
  FLORA_QUALITY_TIERS,
  FLORA_SPECIES_RULES,
  type Flora,
  type FloraDna,
  type FloraLocusName,
  type FloraLook,
  type FloraPlacement,
  type FloraPoolRecipe,
  type FloraQualityTier,
  type FloraSpecies,
  type FloraVariantPool,
  type FloraVariantSet,
  applyFloraPreset,
  breedFloraCohort,
  createFlora,
  evalFloraSeason,
  floraPoolFromRecipe,
  growFloraPool,
  growFloraVariant,
  packFlora,
  parseFloraPoolRecipe,
  parseFloraSpecies,
  pickFloraVariants,
} from "../src/index.ts";
import { DRY_HABITS, DRY_YEAR } from "../src/herbs/drySpecies.ts";
import { FLORA_FIELDS, SEASON_DAYS } from "./fields.ts";

const VIEWS = ["plant", "patch", "seasons", "pool"] as const;
const LIGHTS = ["morning", "noon", "backlit", "overcast"] as const;
const PRESETS = FLORA_QUALITY_TIERS;
type View = (typeof VIEWS)[number];
type Light = (typeof LIGHTS)[number];
type PresetName = FloraQualityTier;

const q = new URLSearchParams(location.search);
const pick = <T extends string>(k: string, all: readonly T[], d: T): T => (all as readonly string[]).includes(q.get(k) ?? "") ? (q.get(k) as T) : d;
const pickPreset = (raw: string | null): PresetName => {
  if (raw === "desktop") return "high";
  if (raw === "phone") return "low";
  return (PRESETS as readonly string[]).includes(raw ?? "") ? (raw as PresetName) : "hero";
};
const num = (k: string, d: number, lo: number, hi: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? THREE.MathUtils.clamp(Number(q.get(k)), lo, hi) : d);

const everySpecies: readonly FloraSpecies[] = Object.values(FLORA_SPECIES);
const shipped = new Map(everySpecies.map((s) => [s.id, s]));
const imported = new Map<string, FloraSpecies>();
let base: FloraSpecies = shipped.get(q.get("species") ?? "") ?? shipped.get("ladyFern") ?? everySpecies[0];
let working: FloraSpecies = { ...base };

/** A day of the year that shows a species well (its bloom or flush), for when it is first chosen. */
const showingDay = (sp: FloraSpecies) => (sp.season === "evergreen" && DRY_YEAR[sp.habit ?? ""]?.bloom?.[1]) || SEASON_DAYS[sp.season][2][0];
/** The plants of the dry lands stand on pale open ground, with company of their own. */
const isDry = (sp: FloraSpecies) => sp.habit !== undefined && sp.habit in DRY_HABITS;

const state = {
  view: pick("view", VIEWS, "plant"),
  light: pick("light", LIGHTS, "morning"),
  look: pick("look", FLORA_LOOKS, "real"),
  preset: pickPreset(q.get("preset")),
  day: num("day", showingDay(base), 1, 365),
  wind: num("wind", 2.5, 0, 20),
  wetness: 0,
  snow: 0,
  scaleRef: q.get("scaleRef") !== "0",
  plate: q.get("plate") !== "0",
};

const CAMERA_BEARING = 35;
const LIGHT: Record<Light, { az: number; el: number; tint: [number, number, number]; shade: [number, number, number]; sky: number }> = {
  morning: { az: CAMERA_BEARING + 85, el: 20, tint: [1.72, 1.38, 0.98], shade: [0.34, 0.44, 0.62], sky: 0xa8b8c8 },
  noon: { az: 190, el: 58, tint: [1.2, 1.1, 0.92], shade: [0.64, 0.74, 0.92], sky: 0x9fb8d2 },
  backlit: { az: CAMERA_BEARING + 180, el: 18, tint: [1.68, 1.40, 1.04], shade: [0.36, 0.46, 0.64], sky: 0xbac4ce },
  overcast: { az: 180, el: 50, tint: [0.68, 0.7, 0.74], shade: [1.0, 1.03, 1.08], sky: 0xb4b8bc },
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
const lookY = (sp: FloraSpecies) => (sp.archetype === "bracket" ? 0.91 : sp.archetype === "epiphyte" ? 1.05 : sp.archetype === "deadwood" ? sp.height * 0.5 : sp.height * 0.4);
/** How far the one-plant view stands from it (m). */
const plantDistance = (sp: FloraSpecies) =>
  state.scaleRef
    ? Math.max(onTrunk(sp) ? 1.4 : 0.9, sizeOf(sp) * 3.2 + 0.5)
    : sp.archetype === "deadwood"
      ? Math.max(1.45, sp.radius * 1.92)
      : Math.max(onTrunk(sp) ? 1.28 : 0.46, Math.max(sp.height * 1.82, sp.radius * 3.1) + 0.24);

let seed = 1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** Plants for one group about (cx, cz): one, a few (on a trunk; else one), or a patch of them. */
function group(sp: FloraSpecies, cx: number, cz: number, kind: "one" | "few" | "patch"): FloraPlacement[] {
  seed = 7;
  if (onTrunk(sp)) {
    // Beard lichen hangs cleanly underneath a mossy lateral oak bough crossing `(cx, 1.16, cz)`.
    if (sp.id === "beardLichen" && kind !== "patch") {
      return [
        { x: cx - 0.16, z: cz + 0.04, y: 0.86, species: 0, scale: 1.08, yaw: -0.18, seed: 101 },
        { x: cx + 0.05, z: cz + 0.09, y: 0.79, species: 0, scale: 1.28, yaw: 0.14, seed: 198 },
        { x: cx + 0.28, z: cz + 0.14, y: 0.74, species: 0, scale: 1.02, yaw: 0.42, seed: 295 },
      ];
    }
    const n = kind === "one" ? 1 : kind === "few" ? 6 : 14;
    return Array.from({ length: n }, (_, i) => {
      const az =
        i === 0
          ? sp.archetype === "bracket"
            ? 0.32
            : 0
          : ((i - 1) / Math.max(1, n - 1) - 0.5) * (kind === "patch" ? Math.PI * 1.6 : 2.2);
      const y = i === 0 ? (sp.archetype === "bracket" ? 0.93 : 1.05) : 0.45 + ((i * 0.37) % 1.4);
      return { x: cx + Math.sin(az) * (TRUNK_R - 0.005), z: cz + Math.cos(az) * (TRUNK_R - 0.005), y, species: 0, scale: i === 0 ? 1.25 : 0.8 + rand() * 0.35, yaw: -az, seed: 101 + i * 97 };
    });
  }
  if (kind !== "patch") return [{ x: cx, z: cz, species: 0, scale: 1, yaw: sp.archetype === "deadwood" ? 1.15 : 0.5, seed: 211 }];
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
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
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
  const skyZenith = new THREE.Vector3(0.32, 0.46, 0.68);
  const skyHorizon = new THREE.Vector3(0.72, 0.78, 0.84);
  const camWorld = new THREE.Vector3();
  const uSun = uniform(sun);
  const uSunTint = uniform(sunTint);
  const uShade = uniform(shadeTint);
  const uSkyZenith = uniform(skyZenith);
  const uSkyHorizon = uniform(skyHorizon);
  const uCamWorld = uniform(camWorld);
  const uWetness = uniform(state.wetness);
  const uSnow = uniform(state.snow);
  const lit = (albedo: THREE.Node<"vec3">) => albedo.mul(mix(uShade.mul(0.58), uSunTint, max(normalWorld.dot(uSun), 0)));

  // --- Async .avif studio staging textures (woodland leaf-litter floor & mossy furrowed oak bark). ---
  const makeLabPlaceholder = (r: number, g: number, b: number, a = 255) => {
    const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]), 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };
  const floorAlbedoPlaceholder = makeLabPlaceholder(58, 46, 34);
  const floorNormalPlaceholder = makeLabPlaceholder(128, 128, 255);
  const barkAlbedoPlaceholder = makeLabPlaceholder(64, 54, 42);
  const barkNormalPlaceholder = makeLabPlaceholder(128, 128, 255);
  const labTexNodes: {
    floorAlbedo: ReturnType<typeof texture>[];
    floorNormal: ReturnType<typeof texture>[];
    barkAlbedo: ReturnType<typeof texture>[];
    barkNormal: ReturnType<typeof texture>[];
  } = { floorAlbedo: [], floorNormal: [], barkAlbedo: [], barkNormal: [] };
  const ownedLabTextures: THREE.DataTexture[] = [];

  const loadAvifTile = async (url: string, nodes: ReturnType<typeof texture>[], placeholder: THREE.DataTexture): Promise<boolean> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const bmp = await createImageBitmap(await res.blob());
      const c2d = document.createElement("canvas");
      c2d.width = bmp.width;
      c2d.height = bmp.height;
      const ctx = c2d.getContext("2d");
      if (!ctx) {
        bmp.close();
        return false;
      }
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
      bmp.close();
      const tex = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      ownedLabTextures.push(tex);
      for (const n of nodes) n.value = tex;
      placeholder.dispose();
      return true;
    } catch {
      return false;
    }
  };
  let labScansPromise: Promise<boolean[]> | null = null;

  // --- Real-time 2048x2048 texel-snapped orthographic sun shadow pass (`3x3` C1 quadratic B-spline PCF). ---
  const LAB_SHADOW_RES = 2048;
  const shadowRenderDepthTex = new THREE.DepthTexture(LAB_SHADOW_RES, LAB_SHADOW_RES);
  shadowRenderDepthTex.type = THREE.FloatType;
  shadowRenderDepthTex.generateMipmaps = false;
  const shadowRenderRt = new THREE.RenderTarget(LAB_SHADOW_RES, LAB_SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: shadowRenderDepthTex,
  });
  const shadowSampleDepthTex = new THREE.DepthTexture(LAB_SHADOW_RES, LAB_SHADOW_RES);
  shadowSampleDepthTex.type = THREE.FloatType;
  shadowSampleDepthTex.generateMipmaps = false;
  const shadowSampleRt = new THREE.RenderTarget(LAB_SHADOW_RES, LAB_SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: shadowSampleDepthTex,
  });
  const shadowDepthNode = texture(shadowSampleDepthTex);
  const shadowCam = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.5, 64);
  const shadowCullCam = new THREE.PerspectiveCamera(60, 1, 0.5, 64);
  const uShadowVP = uniform(new THREE.Matrix4());
  const uShadowInfo = uniform(new THREE.Vector4(1, 1, 1 / LAB_SHADOW_RES, 2));
  const uShadowSunY = uniform(0.5);
  let shadowSampleInit = false;

  const snapRight = new THREE.Vector3();
  const snapUp = new THREE.Vector3();
  const snapFwd = new THREE.Vector3();
  const snapCross = new THREE.Vector3();
  const snapFocus = new THREE.Vector3();
  const snapLightPos = new THREE.Vector3();

  const updateLabShadowCamera = (halfExtent: number, focusY: number) => {
    const ext = Math.max(1.2, halfExtent);
    if (shadowCam.right !== ext) {
      shadowCam.left = -ext;
      shadowCam.right = ext;
      shadowCam.top = ext;
      shadowCam.bottom = -ext;
    }
    snapFocus.set(0, focusY, 0);
    snapLightPos.copy(snapFocus).addScaledVector(sun, 24);
    shadowCam.position.copy(snapLightPos);
    shadowCam.up.set(0, 1, 0);
    if (snapCross.crossVectors(shadowCam.up, sun).lengthSq() < 1e-4) shadowCam.up.set(0, 0, -1);
    shadowCam.lookAt(snapFocus);
    shadowCam.updateMatrixWorld(true);
    shadowCam.matrixWorld.extractBasis(snapRight, snapUp, snapFwd);

    const worldPerTexel = (ext * 2) / LAB_SHADOW_RES;
    const projX = snapFocus.dot(snapRight);
    const projY = snapFocus.dot(snapUp);
    const dxSnap = Math.round(projX / worldPerTexel) * worldPerTexel - projX;
    const dySnap = Math.round(projY / worldPerTexel) * worldPerTexel - projY;
    snapFocus.addScaledVector(snapRight, dxSnap).addScaledVector(snapUp, dySnap);
    snapLightPos.copy(snapFocus).addScaledVector(sun, 24);
    shadowCam.position.copy(snapLightPos);
    shadowCam.lookAt(snapFocus);
    shadowCam.coordinateSystem = THREE.WebGPUCoordinateSystem;
    (shadowCam as unknown as { _reversedDepth: boolean })._reversedDepth = true;
    shadowCam.updateProjectionMatrix();
    shadowCam.updateMatrixWorld(true);
    uShadowVP.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
    uShadowInfo.value.set(1, 1, 1 / LAB_SHADOW_RES, ext);
    uShadowSunY.value = sun.y;

    shadowCullCam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan((ext * 1.45) / 24)), 12, 95);
    shadowCullCam.position.copy(snapLightPos);
    shadowCullCam.up.copy(shadowCam.up);
    shadowCullCam.lookAt(snapFocus);
    shadowCullCam.updateProjectionMatrix();
    shadowCullCam.updateMatrixWorld(true);
  };

  const sampleLabShadow = (posW: THREE.Node<"vec3">, normalW: THREE.Node<"vec3">, biasScale = 0.0016): THREE.Node<"float"> => {
    const nOff = normalW.mul(clamp(uShadowInfo.w.mul(0.0038), float(0.0025), float(0.015)));
    const sOff = uSun.mul(clamp(uShadowInfo.w.mul(0.0018), float(0.001), float(0.008)));
    const pBiased = posW.add(nOff).add(sOff);
    const clip = uShadowVP.mul(vec4(pBiased, 1));
    const uvC = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
    const zRec = clip.z;
    const inBox = step(float(0.01), uvC.x)
      .mul(step(uvC.x, float(0.99)))
      .mul(step(float(0.01), uvC.y))
      .mul(step(uvC.y, float(0.99)))
      .mul(step(float(0.002), zRec))
      .mul(step(zRec, float(0.998)));
    const bias = float(biasScale).add(float(0.002).mul(float(1).sub(clamp(uShadowSunY, float(0.1), float(1)))));

    const st = uvC.mul(float(LAB_SHADOW_RES));
    const ic = floor(st);
    const f = fract(st);
    const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5);
    const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x)));
    const wx2 = f.x.mul(f.x).mul(0.5);
    const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5);
    const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y)));
    const wy2 = f.y.mul(f.y).mul(0.5);
    const rev = uShadowInfo.y.greaterThan(0.5);

    const tapAt = (ox: number, oy: number) => {
      const px = clamp(ic.add(vec2(ox, oy)), vec2(0), vec2(LAB_SHADOW_RES - 1));
      const zTex = textureLoad(shadowDepthNode, ivec2(px), int(0)).r;
      return select(rev, step(zTex, zRec.add(bias)), step(zRec.sub(bias), zTex));
    };
    const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
    const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
    const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
    const pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2));
    return mix(float(1), pcf, inBox.mul(uShadowInfo.x));
  };

  // --- Atmospheric Rayleigh/Mie sky dome + out-of-focus woodland/heathland bokeh horizon in real mode. ---
  const uRealHorizon = uniform(state.look === "real" ? 1 : 0);
  const uIsHeath = uniform(0);
  const uIsDry = uniform(0);
  const skyGeo = new THREE.SphereGeometry(900, 32, 16);
  const evalRealHorizonFog = () =>
    mix(mix(vec3(0.022, 0.032, 0.018), vec3(0.075, 0.095, 0.055), uIsHeath), vec3(0.3, 0.27, 0.22), uIsDry).mul(uSunTint.mul(0.32).add(uShade.mul(0.68)));
  const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  {
    const dir = normalizeSky(positionWorld.sub(uCamWorld));
    const h = clamp(dir.y, float(0), float(1));
    const baseSky = mix(uSkyHorizon, uSkyZenith, pow(h, float(0.32)));
    const mu = max(dot(dir, uSun), float(0));
    const mie = uSunTint.mul(pow(mu, float(10)).mul(0.22).add(pow(mu, float(96)).mul(0.38)));
    const az = dir.x.mul(6.4).add(dir.z.mul(5.3));
    const treeSilhouette = float(0.52).add(sin(az).mul(0.14)).add(cos(dir.z.mul(14.7).sub(dir.x.mul(9.1))).mul(0.09));
    const openHeath = float(0.045).add(sin(dir.x.mul(3.4)).mul(0.018));
    const canopyBand = float(1).sub(smoothstep(float(0.0), mix(treeSilhouette, openHeath, uIsHeath), h));
    const bokehGlow = pow(max(sin(dir.x.mul(27.0).add(dir.z.mul(19.0))).mul(cos(dir.y.mul(42.0).sub(dir.x.mul(11.0)))), float(0)), float(4.0))
      .mul(canopyBand)
      .mul(smoothstep(float(-0.02), float(0.14), h))
      .mul(float(1).sub(uIsHeath.mul(0.65)));
    const woodlandCol = evalRealHorizonFog();
    const dappleRim = uSunTint.mul(vec3(0.32, 0.38, 0.18)).mul(bokehGlow.mul(0.45));
    const habitatSky = mix(baseSky, woodlandCol.add(dappleRim), canopyBand.mul(uRealHorizon).mul(0.95));
    const horizonBase = mix(uSkyHorizon.mul(0.88), woodlandCol, uRealHorizon);
    const mistyHorizon = mix(horizonBase, habitatSky, smoothstep(float(-0.025), float(0.022), dir.y));
    skyMat.colorNode = vec4(mistyHorizon.add(mie), 1);
  }
  function normalizeSky(v: THREE.Node<"vec3">) {
    return v.div(max(length(v), float(1e-4)));
  }
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);

  // --- Shared woodland humus micro-relief terrain (continuous CPU/GPU heightfield) + dual-scale scanned PBR leaf litter + real shadow map + scale grid. ---
  const evalFloorHeightCpu = (x: number, z: number): number => {
    const r2 = x * x + z * z;
    if (r2 >= 484) return 0;
    const env = (1 - r2 / 484) ** 2;
    return (
      env *
      (0.022 * Math.sin(x * 0.68 + z * 0.44) +
        0.014 * Math.cos(x * 1.28 - z * 0.96) +
        0.007 * Math.sin(x * 2.15 + z * 1.85))
    );
  };
  const evalFloorHeightGpu = (xz: THREE.Node<"vec2">) => {
    const r2 = dot(xz, xz);
    const envLin = clamp(float(1).sub(r2.div(484)), float(0), float(1));
    const env = envLin.mul(envLin);
    const relief = sin(xz.x.mul(0.68).add(xz.y.mul(0.44)))
      .mul(0.022)
      .add(cos(xz.x.mul(1.28).sub(xz.y.mul(0.96))).mul(0.014))
      .add(sin(xz.x.mul(2.15).add(xz.y.mul(1.85))).mul(0.007));
    return env.mul(relief);
  };
  const evalFloorNormalGpu = (xz: THREE.Node<"vec2">) => {
    const eps = float(0.05);
    const hx = evalFloorHeightGpu(xz.add(vec2(eps, 0))).sub(evalFloorHeightGpu(xz.sub(vec2(eps, 0)))).div(0.1);
    const hz = evalFloorHeightGpu(xz.add(vec2(0, eps))).sub(evalFloorHeightGpu(xz.sub(vec2(0, eps)))).div(0.1);
    return normalize(vec3(hx.negate(), float(1), hz.negate()));
  };

  const MAX_CASTERS = 64;
  const casterArr = Array.from({ length: MAX_CASTERS }, () => new THREE.Vector4(0, 0, 0, 0));
  const uCasters = uniformArray(casterArr, "vec4");
  const uCasterCount = uniform(0);
  const uShowGrid = uniform(state.scaleRef ? 1 : 0);

  const p = positionWorld.xz;
  const warpX = sin(p.x.mul(0.41).add(p.y.mul(0.29))).mul(1.8).add(cos(p.y.mul(0.67).sub(p.x.mul(0.23))).mul(0.9));
  const warpZ = cos(p.x.mul(0.33).sub(p.y.mul(0.47))).mul(1.8).add(sin(p.x.mul(0.71).add(p.y.mul(0.19))).mul(0.9));
  const wp = vec2(p.x.add(warpX), p.y.add(warpZ));
  const w1 = sin(wp.x.mul(0.62).add(wp.y.mul(0.44))).add(sin(wp.x.mul(1.37).sub(wp.y.mul(1.93))).mul(0.5)).add(cos(wp.x.mul(3.11).add(wp.y.mul(2.47))).mul(0.25));
  const w2 = cos(wp.x.mul(0.91).sub(wp.y.mul(0.58))).add(cos(wp.x.mul(2.23).add(wp.y.mul(1.41))).mul(0.5)).add(sin(wp.x.mul(4.19).sub(wp.y.mul(3.37))).mul(0.25));
  const wetGround = clamp(uWetness, float(0), float(1));
  const snowGround = clamp(uSnow, float(0), float(1));

  // Dual-scale + close-up micro rotated seamless `.avif` woodland humus & autumn beech/oak litter maps + shared forest canopy gobo.
  const floorUvA = p.mul(0.72);
  const cosR = 0.7986;
  const sinR = 0.6018;
  const floorUvB = vec2(p.x.mul(cosR).sub(p.y.mul(sinR)), p.x.mul(sinR).add(p.y.mul(cosR))).mul(0.31);
  const floorUvMicro = vec2(p.x.mul(-sinR).sub(p.y.mul(cosR)), p.x.mul(cosR).sub(p.y.mul(sinR))).mul(3.8);
  const flTexA = texture(floorAlbedoPlaceholder, floorUvA);
  const flTexB = texture(floorAlbedoPlaceholder, floorUvB);
  const flTexMicro = texture(floorAlbedoPlaceholder, floorUvMicro);
  const flNrmA = texture(floorNormalPlaceholder, floorUvA);
  const flNrmB = texture(floorNormalPlaceholder, floorUvB);
  const flNrmMicro = texture(floorNormalPlaceholder, floorUvMicro);
  labTexNodes.floorAlbedo.push(flTexA, flTexB, flTexMicro);
  labTexNodes.floorNormal.push(flNrmA, flNrmB, flNrmMicro);

  const evalCanopyGobo = (xz: THREE.Node<"vec2">) => {
    const c1 = sin(xz.x.mul(1.85).add(xz.y.mul(1.35))).mul(cos(xz.x.mul(1.12).sub(xz.y.mul(2.25))));
    const c2 = cos(xz.x.mul(3.4).sub(xz.y.mul(2.8)).add(0.9)).mul(sin(xz.x.mul(2.1).add(xz.y.mul(3.1))));
    return clamp(float(0.68).add(c1.mul(0.24)).add(c2.mul(0.14)), float(0.34), float(1.0));
  };

  const dualBlend = smoothstep(float(-0.65), float(0.65), sin(wp.x.mul(0.42)).mul(cos(wp.y.mul(0.38))));
  const camDistFl = length(positionWorld.sub(uCamWorld));
  const microFade = float(1).sub(smoothstep(float(1.2), float(3.8), camDistFl));
  const floorBaseMacro = mix(flTexA.rgb, flTexB.rgb, dualBlend);
  const floorMixedSrgb = mix(floorBaseMacro, floorBaseMacro.mul(0.42).add(flTexMicro.rgb.mul(0.58)), microFade.mul(0.52));
  const floorWood = pow(max(floorMixedSrgb, vec3(0, 0, 0)), vec3(2.2, 2.2, 2.2));
  const floorAlbLin = mix(floorWood, vec3(0.4, 0.3, 0.2).mul(dot(floorWood, vec3(1.2, 2.4, 0.6)).add(0.42)), uIsDry);
  const crumbRippleX = sin(p.x.mul(17.3).add(p.y.mul(11.9))).mul(0.14).mul(microFade);
  const crumbRippleY = cos(p.y.mul(19.1).sub(p.x.mul(13.7))).mul(0.14).mul(microFade);
  const floorNrmMacro = mix(flNrmA.xy, flNrmB.xy, dualBlend).sub(0.5).mul(2.0);
  const floorNrmMicroXY = flNrmMicro.xy.sub(0.5).mul(2.0).mul(microFade.mul(0.65));
  const floorNrmXY = floorNrmMacro.add(floorNrmMicroXY).mul(float(1).sub(uIsDry.mul(0.72)));
  const floorGeoNorm = evalFloorNormalGpu(p);
  const floorNorm = normalize(floorGeoNorm.add(vec3(floorNrmXY.x.mul(0.48).add(crumbRippleX), float(0), floorNrmXY.y.mul(0.48).add(crumbRippleY))));
  const floorBase = floorAlbLin.mul(float(0.86).add(w2.mul(0.08))).mul(float(1).sub(wetGround.mul(0.32)));
  const snowPatch = smoothstep(float(-0.45), float(0.65), w1.mul(0.65).add(w2.mul(0.35))).mul(snowGround);
  const floorTex = mix(floorBase, vec3(0.84, 0.88, 0.95), clamp(snowPatch.mul(0.92), float(0), float(0.94)));

  const floorLit = Fn(() => {
    const aoAccum = float(1).toVar();
    Loop({ start: int(0), end: int(MAX_CASTERS), type: "int", condition: "<" }, ({ i }) => {
      If(i.lessThan(int(uCasterCount)), () => {
        const c = uCasters.element(i) as unknown as THREE.Node<"vec4">;
        const rel = p.sub(vec2(c.x, c.y));
        const rad = max(c.z, float(0.08));
        const dAo = length(rel).div(rad.mul(0.82));
        aoAccum.mulAssign(float(1).sub(exp(dAo.mul(dAo).mul(-1.75)).mul(0.56)));
      });
    });
    const canopyGobo = select(uRealHorizon.greaterThan(0.5), mix(evalCanopyGobo(p), float(1), uIsHeath), float(1));
    const realShadow = sampleLabShadow(positionWorld, floorGeoNorm, 0.0014).mul(canopyGobo);
    const shadowVis = mix(float(0.08), float(1.0), realShadow);
    const viewGround = normalize(uCamWorld.sub(positionWorld));
    const halfGround = normalize(uSun.add(viewGround));
    const wetFilmSpec = pow(max(dot(floorNorm, halfGround), float(0)), float(48)).mul(wetGround.mul(0.28)).mul(realShadow);
    const directGround = floorTex
      .mul(mix(uShade.mul(0.44), uSunTint, max(floorNorm.dot(uSun), float(0)).mul(shadowVis)))
      .mul(aoAccum)
      .add(uSunTint.mul(wetFilmSpec));
    const camDistG = length(positionWorld.sub(uCamWorld));
    const horizHaze = float(1).sub(exp(max(camDistG.sub(10), float(0)).mul(-0.025)));
    const groundFogCol = mix(uSkyHorizon.mul(0.88), evalRealHorizonFog(), uRealHorizon);
    return mix(directGround, groundFogCol, clamp(horizHaze, float(0), float(1)));
  })();

  const lineAt = (period: number) => {
    const w = fwidth(p.div(period));
    const g = abs(fract(p.div(period).sub(0.5)).sub(0.5)).div(w);
    const cellPx = float(1).div(max(max(w.x, w.y), float(1e-5)));
    return float(1).sub(min(min(g.x, g.y), float(1))).mul(smoothstep(float(6), float(14), cellPx));
  };
  const uGridR = uniform(4);
  const aroundSpecimen = float(1).sub(smoothstep(uGridR, uGridR.mul(1.6), length(p)));
  const grid = max(lineAt(0.1).mul(0.18), lineAt(1).mul(0.52)).mul(aroundSpecimen).mul(uShowGrid);
  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.colorNode = vec4(mix(floorLit, vec3(0.85, 0.83, 0.76), grid.mul(0.4)), 1);

  const groundGeo = new THREE.PlaneGeometry(48, 48, 160, 160);
  groundGeo.rotateX(-Math.PI / 2);
  {
    const gPos = groundGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < gPos.count; i++) {
      gPos.setY(i, evalFloorHeightCpu(gPos.getX(i), gPos.getZ(i)));
    }
    gPos.needsUpdate = true;
    groundGeo.computeVertexNormals();
  }
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  scene.add(groundMesh);
  const farGroundGeo = new THREE.RingGeometry(23.6, 620, 48);
  farGroundGeo.rotateX(-Math.PI / 2);
  const farGroundMesh = new THREE.Mesh(farGroundGeo, groundMat);
  scene.add(farGroundMesh);

  // --- Sculpted fluted root-flared oak bark, mossy boughs & buttressed trunks using `.avif` oak-moss PBR tiles + real shadows. ---
  const barkMat = new THREE.MeshBasicNodeMaterial();
  {
    const barkUv = vec2(uv().x.mul(2.0), uv().y.mul(3.5));
    const bkTex = texture(barkAlbedoPlaceholder, barkUv);
    const bkNrm = texture(barkNormalPlaceholder, barkUv);
    labTexNodes.barkAlbedo.push(bkTex);
    labTexNodes.barkNormal.push(bkNrm);

    const bkAlbLin = pow(max(bkTex.rgb, vec3(0, 0, 0)), vec3(2.2, 2.2, 2.2));
    const bkShift = bkNrm.xy.sub(0.5).mul(2.0);
    const py = positionWorld.y;
    const dampBase = mix(float(0.68), float(1.04), smoothstep(float(0.0), float(0.65), py));
    const mossSlope = smoothstep(float(0.22), float(0.82), normalWorld.y).add(smoothstep(float(0.6), float(-0.35), normalWorld.x).mul(0.35));
    const bkMossAlb = mix(bkAlbLin.mul(dampBase), vec3(0.085, 0.135, 0.048), clamp(mossSlope.mul(0.28), float(0), float(0.45)));
    const barkWet = bkMossAlb.mul(float(1).sub(uWetness.mul(0.26)));
    const barkSnow = mix(barkWet, vec3(0.84, 0.88, 0.94), smoothstep(float(0.38), float(0.85), normalWorld.y).mul(uSnow).mul(0.86));
    const barkTangX = normalize(cross(vec3(0, 1, 0), normalWorld).add(vec3(1e-4, 0, 1e-4)));
    const barkTangY = normalize(cross(normalWorld, barkTangX));
    const barkBump = normalize(normalWorld.add(barkTangX.mul(bkShift.x).mul(0.42)).add(barkTangY.mul(bkShift.y).mul(0.42)));
    const barkShadow = mix(float(0.18), float(1.0), sampleLabShadow(positionWorld, normalWorld, 0.002));
    const barkLit = barkSnow.mul(mix(uShade.mul(0.62), uSunTint, max(barkBump.dot(uSun), 0).mul(barkShadow)));
    const barkDist = length(positionWorld.xz);
    const barkHaze = clamp(barkDist.sub(2.8).mul(0.085), float(0), float(0.76)).mul(uRealHorizon);
    barkMat.colorNode = vec4(mix(barkLit, evalRealHorizonFog(), barkHaze), 1);
  }
  const trunkGeo = new THREE.CylinderGeometry(TRUNK_R * 0.91, TRUNK_R * 1.18, 4.2, 48, 24);
  {
    const tPos = trunkGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i);
      const y = tPos.getY(i);
      const z = tPos.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1e-4) continue;
      const th = Math.atan2(z, x);
      const hFromGround = y + 2.05;
      // Flared root buttresses near base (y = 0..0.8m) while staying close to TRUNK_R at attach height (0.45..1.8m).
      const buttress = Math.pow(Math.max(0, 1 - hFromGround / 0.88), 1.8) * (0.28 + 0.16 * Math.cos(th * 5 + 0.4));
      const furrow = 0.014 * Math.sin(th * 9 + hFromGround * 1.6) * (0.55 + 0.45 * Math.cos(hFromGround * 2.4));
      const mult = 1 + buttress + furrow / Math.max(TRUNK_R, r);
      tPos.setX(i, x * mult);
      tPos.setZ(i, z * mult);
    }
    tPos.needsUpdate = true;
    trunkGeo.computeVertexNormals();
  }
  const boughGeo = new THREE.CylinderGeometry(0.032, 0.125, 2.2, 24, 10);
  {
    const bPos = boughGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bPos.count; i++) {
      const x = bPos.getX(i);
      const y = bPos.getY(i);
      const z = bPos.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1e-4) continue;
      const th = Math.atan2(z, x);
      const mult = 1 + 0.06 * Math.sin(th * 7 + y * 3.5);
      bPos.setX(i, x * mult);
      bPos.setZ(i, z * mult);
    }
    bPos.needsUpdate = true;
    boughGeo.computeVertexNormals();
  }
  const trunks = new THREE.Group();
  scene.add(trunks);
  const habitatGroup = new THREE.Group();
  scene.add(habitatGroup);
  let habitatFlora: Flora | null = null;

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

  // --- Variant pool (DNA) state & helpers. ---
  let activePool: FloraVariantPool | null = null;
  let activePickedSet: FloraVariantSet | null = null;
  const pickedIndices = new Set<number>([0, 2, 5]);
  const lockedLoci = new Set<FloraLocusName>();
  let poolSeed = 1;
  let poolSpread = 0.24;

  const disposePoolState = () => {
    activePickedSet?.dispose();
    activePickedSet = null;
    activePool?.dispose();
    activePool = null;
  };
  const syncPickedSet = () => {
    activePickedSet?.dispose();
    activePickedSet = null;
    if (!activePool || activePool.variants.length === 0) return;
    const valid = [...pickedIndices].filter((i) => i >= 0 && i < activePool!.variants.length).sort((a, b) => a - b);
    const chosen = valid.length > 0 ? valid : [0];
    if (valid.length === 0) pickedIndices.add(0);
    activePickedSet = pickFloraVariants(activePool, chosen);
  };
  const ensurePool = () => {
    if (!activePool) {
      activePool = growFloraPool(working, { count: 8, seed: poolSeed++, spread: poolSpread, quality: state.preset });
      pickedIndices.clear();
      pickedIndices.add(0);
      pickedIndices.add(Math.min(2, activePool.variants.length - 1));
      pickedIndices.add(Math.min(5, activePool.variants.length - 1));
      syncPickedSet();
    }
    return activePool;
  };
  const growNewPool = () => {
    disposePoolState();
    activePool = growFloraPool(working, { count: 8, seed: poolSeed++, spread: poolSpread, quality: state.preset });
    pickedIndices.clear();
    pickedIndices.add(0);
    pickedIndices.add(Math.min(2, activePool.variants.length - 1));
    pickedIndices.add(Math.min(5, activePool.variants.length - 1));
    syncPickedSet();
    state.view = "pool";
    dirty = true;
    setView("pool");
    refreshPanel();
    syncSegs();
    syncUrl();
  };
  const breedFromPicked = () => {
    const pool = ensurePool();
    const parents: FloraDna[] = [...pickedIndices]
      .filter((i) => i >= 0 && i < pool.variants.length)
      .map((i) => pool.variants[i].dna);
    if (parents.length === 0) parents.push(pool.variants[0].dna);
    const nextGenDnas = breedFloraCohort(parents, {
      count: 8,
      mutationRate: poolSpread,
      seed: poolSeed++,
      locks: [...lockedLoci],
    });
    const nextVariants = nextGenDnas.map((dna, i) =>
      growFloraVariant(dna, { index: i, seed: dna.seed, ecophene: pool.variants[i % pool.variants.length].ecophene, quality: state.preset }),
    );
    disposePoolState();
    activePool = {
      species: { ...working },
      variants: nextVariants,
      toRecipe(): FloraPoolRecipe {
        return {
          version: 1,
          species: { ...working },
          picked: nextVariants.map((v, idx) => ({ index: idx, ecophene: v.ecophene, seed: v.seed, dna: v.code })),
        };
      },
      pick(indices, opts) {
        return pickFloraVariants(this, indices, opts);
      },
      dispose() {
        for (const v of nextVariants) {
          v.tier0.dispose();
          v.tier1.dispose();
        }
      },
    };
    pickedIndices.clear();
    pickedIndices.add(0);
    pickedIndices.add(1);
    syncPickedSet();
    state.view = "pool";
    dirty = true;
    setView("pool");
    refreshPanel();
    syncSegs();
    syncUrl();
  };

  labScansPromise = Promise.all([
    loadAvifTile(labFloorAlbedoUrl, labTexNodes.floorAlbedo, floorAlbedoPlaceholder),
    loadAvifTile(labFloorNormalUrl, labTexNodes.floorNormal, floorNormalPlaceholder),
    loadAvifTile(labBarkAlbedoUrl, labTexNodes.barkAlbedo, barkAlbedoPlaceholder),
    loadAvifTile(labBarkNormalUrl, labTexNodes.barkNormal, barkNormalPlaceholder),
  ]);

  // --- The plants: one set, four (one per day) for seasons, or an 8-variant nursery grid for pool; rebuilt when the species changes. ---
  type Set = { flora: Flora; day: number | null; label: string; at: THREE.Vector3 };
  let sets: Set[] = [];
  let labelPts: THREE.Vector3[] = [];
  let scans = "loading scans";
  const labelHost = document.getElementById("season-labels")!;
  const HEATH_SPECIES = new Set(["heather", "bellHeather", "crowberry", "bilberry", "cottonGrassTussock", "cloudberry", "cistusScrub", "bracken"]);
  const world = {
    height: (xz: THREE.Node<"vec2">) => ({ height: evalFloorHeightGpu(xz), normal: evalFloorNormalGpu(xz) }),
    sun: (xz: THREE.Node<"vec2">) => select(uRealHorizon.greaterThan(0.5), mix(evalCanopyGobo(xz), float(1), uIsHeath), float(1)),
    sun3d: (at: THREE.Node<"vec3">, n: THREE.Node<"vec3">) => sampleLabShadow(at, n, 0.0022),
  };
  const make = (placements: FloraPlacement[], useWholePool = false) => {
    const pool = useWholePool ? activePool : activePickedSet;
    const f = createFlora({
      photographed: true,
      instances: packFlora(placements, [working]),
      species: [working],
      variantPools: pool ? { [working.id]: pool } : undefined,
      world,
      look: state.look,
      quality: state.preset,
    });
    applyFloraPreset(f, FLORA_PRESETS[state.preset]);
    scene.add(f.object);
    return f;
  };
  const poolSpacing = () => Math.max(onTrunk(working) ? 1.4 : 0.7, working.radius * 2.7, working.height * 0.95);
  const rebuild = () => {
    for (const s of sets) {
      scene.remove(s.flora.object);
      s.flora.dispose();
    }
    sets = [];
    labelPts = [];
    trunks.clear();
    if (habitatFlora) {
      scene.remove(habitatFlora.object);
      habitatFlora.dispose();
      habitatFlora = null;
    }
    habitatGroup.clear();
    labelHost.replaceChildren();
    uRealHorizon.value = state.look === "real" ? 1 : 0;
    uIsHeath.value = HEATH_SPECIES.has(working.id) || isDry(working) ? 1 : 0;
    uIsDry.value = isDry(working) ? 1 : 0;
    if (state.view === "pool") {
      const pool = ensurePool();
      const sp = poolSpacing();
      const cols = 4;
      const placements: FloraPlacement[] = [];
      for (let i = 0; i < pool.variants.length; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = (col - (cols - 1) * 0.5) * sp;
        const cz = (row - 0.5) * sp * 1.1;
        placements.push({ x: cx, z: cz, y: onTrunk(working) ? 0.9 : 0, species: 0, scale: 1, yaw: 0.45, seed: i });
        if (onTrunk(working)) {
          const t = new THREE.Mesh(trunkGeo, barkMat);
          t.position.set(cx, 2.05 + evalFloorHeightCpu(cx, cz), cz - (TRUNK_R - 0.005));
          trunks.add(t);
        }
        const el = document.createElement("div");
        const v = pool.variants[i];
        const mark = pickedIndices.has(i) ? " ★" : "";
        el.textContent = `#${i + 1} ${v.ecophene}${mark}`;
        labelHost.append(el);
        labelPts.push(new THREE.Vector3(cx, 0, cz));
      }
      const flora = make(placements, true);
      sets.push({ flora, day: null, label: "", at: new THREE.Vector3(0, 0, 0) });
    } else {
      const spacing = seasonSpacing();
      const centres: [number, number, number | null, string][] =
        state.view === "seasons"
          ? SEASON_DAYS[working.season].map(([day, label], i) => [(i - 1.5) * spacing, 0, day, label])
          : [[0, 0, null, ""]];
      for (const [cx, cz, day, label] of centres) {
        const flora = make(group(working, cx, cz, state.view === "patch" ? "patch" : state.view === "seasons" ? "few" : "one"));
        const at = new THREE.Vector3(cx, 0, cz);
        sets.push({ flora, day, label, at });
        if (onTrunk(working)) {
          const hBase = evalFloorHeightCpu(cx, cz);
          if (working.id === "beardLichen" && state.view !== "patch") {
            const t = new THREE.Mesh(trunkGeo, barkMat);
            t.position.set(cx - 0.56, 2.05 + evalFloorHeightCpu(cx - 0.56, cz - 0.12), cz - 0.12);
            trunks.add(t);
            const bough = new THREE.Mesh(boughGeo, barkMat);
            const p0 = new THREE.Vector3(cx - 0.52, 1.24 + hBase, cz - 0.08);
            const p1 = new THREE.Vector3(cx + 1.04, 0.88 + hBase, cz + 0.34);
            const dirB = new THREE.Vector3().subVectors(p1, p0).normalize();
            bough.position.copy(p0).add(p1).multiplyScalar(0.5);
            bough.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirB);
            trunks.add(bough);
          } else {
            const t = new THREE.Mesh(trunkGeo, barkMat);
            t.position.set(cx, 2.05 + hBase, cz);
            trunks.add(t);
          }
        }
        if (label) {
          const el = document.createElement("div");
          el.textContent = label;
          labelHost.append(el);
          labelPts.push(at);
        }
      }
    }
    const first = sets[0].flora;
    void first.ready.then((ok) => {
      if (sets[0]?.flora === first) scans = ok ? "scans loaded" : "scans unavailable (drawn look)";
    });

    // Build micro-habitat forest dressing (background trunks, fallen mossy branches & real companion understory) with zero leak overhead.
    if (state.view === "plant" || state.view === "patch") {
      const isHeathEnv = HEATH_SPECIES.has(working.id) || isDry(working);
      const clearR = state.view === "patch" ? Math.max(2.6, working.radius * 3.8) : Math.max(0.45, working.radius * 1.6 + 0.18);
      if (!isHeathEnv) {
        const bgTrunks: [number, number, number, number][] = [
          [-6.4, -7.2, 1.45, 0.8],
          [-2.8, -9.8, 1.75, 2.3],
          [1.4, -8.9, 1.35, 4.1],
          [4.9, -7.4, 1.60, 1.7],
          [-8.2, -5.6, 1.25, 3.2],
          [6.8, -11.2, 1.85, 5.1],
          [-9.6, -13.5, 1.95, 1.2],
          [-4.8, -14.8, 2.10, 4.6],
          [-0.6, -13.6, 1.65, 2.9],
          [3.6, -15.2, 2.05, 0.4],
          [8.8, -12.8, 1.70, 3.8],
          [-12.2, -10.4, 1.80, 5.5],
        ];
        for (const [tx, tz, sc, yaw] of bgTrunks) {
          const m = new THREE.Mesh(trunkGeo, barkMat);
          m.scale.set(sc, 2.2, sc);
          m.position.set(tx, 4.4 + evalFloorHeightCpu(tx, tz), tz);
          m.rotation.y = yaw;
          habitatGroup.add(m);
        }
        const twigs: [number, number, number, number][] = [
          [-0.95, -0.75, 0.34, 0.42],
          [1.15, -0.82, 0.28, -0.68],
          [-1.35, 0.35, 0.24, 1.15],
          [0.85, -1.65, 0.32, 0.92],
        ];
        for (const [bx, bz, sc, yaw] of twigs) {
          if (Math.hypot(bx, bz) < clearR + 0.25) continue;
          const m = new THREE.Mesh(boughGeo, barkMat);
          m.scale.set(sc * 0.26, sc * 0.55, sc * 0.26);
          m.position.set(bx, evalFloorHeightCpu(bx, bz) + 0.02, bz);
          m.rotation.set(Math.PI * 0.48, yaw, 0.06);
          habitatGroup.add(m);
        }
      }
      const compSpecies: FloraSpecies[] = isDry(working)
        ? [shipped.get("tumbleweed")!, shipped.get("sagebrush")!]
        : isHeathEnv
        ? [shipped.get("crowberry")!, shipped.get("forestSedge")!]
        : working.id === "nurseLog"
          ? [shipped.get("swordFern")!, shipped.get("woodSorrel")!, shipped.get("ladyFern")!]
          : [shipped.get("woodSorrel")!, shipped.get("swordFern")!, shipped.get("ladyFern")!];
      const compPlacements: FloraPlacement[] = [];
      let hSeed = 91;
      const hRand = () => ((hSeed = (hSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
      const countComp = isHeathEnv ? 22 : 34;
      for (let i = 0; i < countComp; i++) {
        const u = i / countComp;
        const ang = -Math.PI * 0.95 + u * Math.PI * 1.24 + (hRand() - 0.5) * 0.16;
        const dist = clearR + (i < 10 ? 0.28 + hRand() * 1.1 : 1.45 + hRand() * 6.5);
        const px = Math.cos(ang) * dist;
        const pz = Math.sin(ang) * dist;
        if (px > -0.45 && pz > 0.12) continue;
        const spIdx = i < 8 ? 0 : i < 20 ? 1 : Math.min(2, compSpecies.length - 1);
        compPlacements.push({
          x: px,
          z: pz,
          species: spIdx,
          scale: spIdx === 0 ? 0.78 + hRand() * 0.42 : 0.84 + hRand() * 0.52,
          yaw: hRand() * Math.PI * 2,
          seed: 503 + i * 71,
        });
      }
      if (compPlacements.length > 0) {
        habitatFlora = createFlora({
          photographed: true,
          instances: packFlora(compPlacements, compSpecies),
          species: compSpecies,
          world,
          look: state.look,
          quality: state.preset === "low" ? "low" : "medium",
        });
        applyFloraPreset(habitatFlora, FLORA_PRESETS[state.preset === "low" ? "low" : "medium"]);
        scene.add(habitatFlora.object);
      }
    }
    // The rule and the figure stand to either side, level with the plants, inside the view's frame.
    const d = viewDistance();
    const b = THREE.MathUtils.degToRad(CAMERA_BEARING);
    // (For the seasons & pool, the rule stands behind the front row.)
    const half = Math.max(working.radius * 1.2 + 0.15, d * 0.28, onTrunk(working) ? TRUNK_R + 0.45 : 0);
    if (state.view === "seasons" || state.view === "pool") {
      const rz = -(working.radius + 0.35);
      ruleGroup.position.set(0, evalFloorHeightCpu(0, rz), rz);
    } else {
      const rx = -Math.cos(b) * half;
      const rz = Math.sin(b) * half;
      ruleGroup.position.set(rx, evalFloorHeightCpu(rx, rz), rz);
    }
    const fx = Math.cos(b) * (half + 0.4);
    const fz = -Math.sin(b) * (half + 0.4);
    figure.position.set(fx, evalFloorHeightCpu(fx, fz), fz);
    figure.visible = sizeOf(working) > 0.35 && state.view !== "seasons" && state.view !== "pool";
    uGridR.value = Math.max(2.5, d * 1.3);

    // Populate up to 64 directional shadow casters for the woodland floor.
    let sc = 0;
    if (onTrunk(working)) {
      const nTrunks = trunks.children.length;
      for (let i = 0; i < nTrunks && sc < MAX_CASTERS; i++) {
        const tm = trunks.children[i];
        casterArr[sc++].set(tm.position.x, tm.position.z, TRUNK_R * 1.45, 2.2);
      }
    } else if (state.view === "pool") {
      const pool = ensurePool();
      const sp = poolSpacing();
      const cols = 4;
      for (let i = 0; i < pool.variants.length && sc < MAX_CASTERS; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        casterArr[sc++].set((col - (cols - 1) * 0.5) * sp, (row - 0.5) * sp * 1.1, Math.max(0.16, working.radius), Math.max(0.15, working.height));
      }
    } else if (state.view === "seasons") {
      for (const s of sets) {
        if (sc < MAX_CASTERS) casterArr[sc++].set(s.at.x, s.at.z, Math.max(0.16, working.radius), Math.max(0.15, working.height));
      }
    } else {
      const list = group(working, 0, 0, state.view === "patch" ? "patch" : "one");
      const stepN = Math.max(1, Math.floor(list.length / MAX_CASTERS));
      for (let i = 0; i < list.length && sc < MAX_CASTERS; i += stepN) {
        const pl = list[i];
        casterArr[sc++].set(pl.x, pl.z, Math.max(0.16, working.radius * (pl.scale ?? 1)), Math.max(0.15, working.height * (pl.scale ?? 1)));
      }
    }
    uCasterCount.value = sc;
  };

  const seasonSpacing = () => Math.max(onTrunk(working) ? 1.4 : 0.6, sizeOf(working) * 2.4);
  const viewDistance = () => {
    if (state.view === "plant") return plantDistance(working);
    if (state.view === "patch") return Math.max(4, working.radius * 10 * 1.3);
    if (state.view === "pool") {
      const halfWidth = poolSpacing() * 1.5 + sizeOf(working) + 0.45;
      const tanHalfX = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      return Math.max(2.2, halfWidth / tanHalfX);
    }
    // The four seasons in a row across the frame, with a plant's width to spare at each end.
    const halfWidth = seasonSpacing() * 1.5 + sizeOf(working) + 0.3;
    const tanHalfX = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    return Math.max(1.5, halfWidth / tanHalfX);
  };
  const setView = (wanted: View) => {
    const view = wanted === "pool" && working.habit ? "plant" : wanted; // (a species with a habit of its own has its own shapes, no pool)
    const was = state.view;
    state.view = view;
    if (was !== view) dirty = true;
    const d = viewDistance();
    // (The seasons and variant pool are seen square on across the frame.)
    const b = THREE.MathUtils.degToRad(state.view === "seasons" || state.view === "pool" ? 0 : CAMERA_BEARING);
    const y = lookY(working);
    const h = state.view === "patch"
      ? Math.max(1.6, d * 0.45)
      : state.view === "pool"
        ? Math.max(1.0, d * 0.46)
        : state.view === "seasons" || state.scaleRef
          ? Math.max(0.3, y + Math.max(0.15, sizeOf(working) * 0.6))
          : onTrunk(working)
            ? y + 0.14
            : working.archetype === "deadwood"
              ? y + Math.max(0.30, d * 0.21)
              : y + Math.max(0.045, working.height * 0.24 + working.radius * 0.25);
    camera.position.set(Math.sin(b) * d, h, Math.cos(b) * d);
    controls.target.set(0, y, 0);
    controls.update();
  };

  const applyLight = () => {
    const l = LIGHT[state.light];
    sunDir(l.az, l.el, sun);
    sunTint.set(...l.tint);
    shadeTint.set(...l.shade);
    if (state.light === "morning") {
      skyZenith.set(0.16, 0.36, 0.66);
      skyHorizon.set(0.64, 0.67, 0.66);
    } else if (state.light === "noon") {
      skyZenith.set(0.15, 0.38, 0.74);
      skyHorizon.set(0.56, 0.68, 0.82);
    } else if (state.light === "backlit") {
      skyZenith.set(0.2, 0.34, 0.56);
      skyHorizon.set(0.74, 0.69, 0.6);
    } else {
      skyZenith.set(0.46, 0.5, 0.56);
      skyHorizon.set(0.66, 0.68, 0.7);
    }
    scene.background = new THREE.Color(l.sky);
    document.body.style.background = "#1a1d18";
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
      const list = everySpecies.filter((x) => x.archetype === arch);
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
  const syncUrl = () => history.replaceState(null, "", `?${new URLSearchParams({ species: base.id, view: state.view, light: state.light, look: state.look, preset: state.preset, day: String(state.day), wind: String(state.wind) })}`);

  const segs: [string, string, () => string, (v: string) => void][] = [
    ["view-seg", "view", () => state.view, (v) => setView(v as View)],
    ["light-seg", "light", () => state.light, (v) => ((state.light = v as Light), applyLight())],
    ["look-seg", "look", () => state.look, (v) => ((state.look = v as FloraLook), (dirty = true))],
    ["preset-seg", "preset", () => state.preset, (v) => ((state.preset = pickPreset(v)), disposePoolState(), (dirty = true))],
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
    const read = parseFloraSpecies({ ...working, [key]: key === "habit" && value === "" ? undefined : value });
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

  const poolLocksEl = document.getElementById("pool-locks")!;
  const poolChipsEl = document.getElementById("pool-chips")!;
  const poolSummaryEl = document.getElementById("pool-summary")!;
  const poolSpreadEl = document.getElementById("pool-spread") as HTMLInputElement;
  const poolSpreadValEl = document.getElementById("pool-spread-val")!;

  for (const locus of FLORA_LOCUS_NAMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = locus;
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      if (lockedLoci.has(locus)) lockedLoci.delete(locus);
      else lockedLoci.add(locus);
      btn.setAttribute("aria-pressed", String(lockedLoci.has(locus)));
    });
    poolLocksEl.append(btn);
  }

  const refreshPoolUi = () => {
    poolChipsEl.replaceChildren();
    if (!activePool) {
      poolSummaryEl.textContent = "Not grown yet — using default species template.";
      return;
    }
    const gen = activePool.variants[0]?.dna.generation ?? 0;
    for (let i = 0; i < activePool.variants.length; i++) {
      const v = activePool.variants[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `#${i + 1} ${v.ecophene} (${v.metrics.triangleCount}△)`;
      btn.setAttribute("aria-pressed", String(pickedIndices.has(i)));
      btn.addEventListener("click", () => {
        if (pickedIndices.has(i)) {
          if (pickedIndices.size > 1) pickedIndices.delete(i);
        } else {
          pickedIndices.add(i);
        }
        syncPickedSet();
        dirty = true;
        refreshPoolUi();
      });
      poolChipsEl.append(btn);
    }
    poolSummaryEl.textContent = `F${gen} pool · ${pickedIndices.size}/${activePool.variants.length} picked for patches`;
  };

  const refreshPanel = () => {
    traitForm.show({ habit: "", ...working }, { habit: "", ...base });
    weatherForm.show(state as unknown as Record<string, unknown>, state as unknown as Record<string, unknown>);
    // A species with a habit has its own shapes and one look: no pool to grow, no other look to choose.
    document.getElementById("pool-sec")!.hidden = document.querySelector<HTMLElement>('[data-view="pool"]')!.hidden = !!working.habit;
    document.getElementById("look-seg")!.style.display = working.habit ? "none" : "";
    editedNote.hidden = JSON.stringify(working) === JSON.stringify(base);
    if (document.activeElement !== presetText) presetText.value = JSON.stringify(working, null, 2);
    const url = plateFor(working.id);
    plateCard.hidden = !state.plate || !url;
    if (url && plateImg.getAttribute("src") !== url) plateImg.src = url;
    plateCap.textContent = `${working.name}${working.latin ? ` (${working.latin})` : ""} · reference plate`;
    scaleRef.visible = state.scaleRef;
    uShowGrid.value = state.scaleRef ? 1 : 0;
    refreshPoolUi();
  };

  const choose = (sp: FloraSpecies, keepDay = false, keepPool = false) => {
    base = sp;
    working = { ...sp };
    if (!keepDay) state.day = showingDay(sp);
    if (!keepPool) disposePoolState();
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
  document.getElementById("pool-grow")!.addEventListener("click", () => growNewPool());
  document.getElementById("pool-breed")!.addEventListener("click", () => breedFromPicked());
  document.getElementById("pool-clear")!.addEventListener("click", () => {
    disposePoolState();
    if (state.view === "pool") setView("plant");
    dirty = true;
    refreshPanel();
    syncSegs();
    syncUrl();
  });
  poolSpreadEl.addEventListener("input", () => {
    poolSpread = Number(poolSpreadEl.value) / 100;
    poolSpreadValEl.textContent = `${poolSpreadEl.value}%`;
  });
  document.getElementById("pool-copy")!.addEventListener("click", () => {
    if (!activePickedSet) syncPickedSet();
    const recipe = activePickedSet?.toRecipe();
    if (!recipe) {
      message("Grow a variant pool first.", "bad");
      return;
    }
    void navigator.clipboard.writeText(JSON.stringify(recipe, null, 2)).then(
      () => message(`Copied ${recipe.picked.length}-variant pool JSON`, "good"),
      () => message("The browser would not copy; export file instead.", "bad"),
    );
  });
  document.getElementById("pool-export")!.addEventListener("click", () => {
    if (!activePickedSet) syncPickedSet();
    const recipe = activePickedSet?.toRecipe();
    if (!recipe) {
      message("Grow a variant pool first.", "bad");
      return;
    }
    download(`${working.id}.flora-pool.json`, `${JSON.stringify(recipe, null, 2)}\n`);
    message(`Saved ${working.id}.flora-pool.json`, "good");
  });

  const applyText = (text: string, from: string) => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      message(`${from} is not JSON: ${e instanceof Error ? e.message : String(e)}`, "bad");
      return;
    }
    const poolRead = parseFloraPoolRecipe(value);
    if (poolRead.error === null) {
      const sp = poolRead.recipe.species;
      imported.set(sp.id, sp);
      disposePoolState();
      const hydrated = floraPoolFromRecipe(poolRead.recipe);
      activePool = {
        ...hydrated,
        pick(indices, opts) {
          return pickFloraVariants(this, indices, opts);
        },
      };
      pickedIndices.clear();
      for (let i = 0; i < activePool.variants.length; i++) pickedIndices.add(i);
      syncPickedSet();
      state.view = "pool";
      choose(sp, false, true);
      syncSegs();
      message(`Imported ${activePool.variants.length}-variant pool for ${sp.name}`, "good");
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
    camWorld.copy(camera.position);
    uWetness.value = state.wetness;
    uSnow.value = state.snow;
    uRealHorizon.value = state.look === "real" ? 1 : 0;
    const showHab = state.look === "real" && !state.scaleRef && (state.view === "plant" || state.view === "patch");
    habitatGroup.visible = showHab;
    if (habitatFlora) habitatFlora.object.visible = showHab;
    skyMesh.position.copy(camera.position);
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
    }
    if (habitatFlora && showHab) {
      const e = habitatFlora.environment;
      e.sun.copy(sun);
      e.sunTint.copy(sunTint);
      e.shadeTint.copy(shadeTint);
      e.wind.set(0.8, 0.6, state.wind);
      e.day = state.day;
      e.wetness = state.wetness;
      e.snow = state.snow;
      habitatFlora.setForces(activeForces);
    }

    // 1. Real-time 2048x2048 texel-snapped sun shadow pass (trunks, boughs & flora cast crisp shadows onto ground, bark, and lower fronds).
    const halfExt =
      state.view === "patch"
        ? Math.max(5.5, sizeOf(working) * 6.5)
        : state.view === "pool" || state.view === "seasons"
          ? Math.max(3.6, viewDistance() * 0.48)
          : Math.max(1.35, sizeOf(working) * 2.1 + 0.45);
    updateLabShadowCamera(halfExt, lookY(working) * 0.65);

    const prevRt = renderer.getRenderTarget();
    const prevSkyVis = skyMesh.visible;
    const prevGroundVis = groundMesh.visible;
    const prevFarVis = farGroundMesh.visible;
    const prevRefVis = scaleRef.visible;
    try {
      skyMesh.visible = false;
      groundMesh.visible = false;
      farGroundMesh.visible = false;
      scaleRef.visible = false;
      for (const s of sets) {
        s.flora.setShadowPass(true);
        s.flora.update(renderer, shadowCullCam, t);
      }
      if (habitatFlora && showHab) {
        habitatFlora.setShadowPass(true);
        habitatFlora.update(renderer, shadowCullCam, t);
      }
      if (!shadowSampleInit) {
        shadowSampleInit = true;
        renderer.setRenderTarget(shadowSampleRt);
        renderer.clear();
      }
      renderer.setRenderTarget(shadowRenderRt);
      renderer.clear();
      renderer.render(scene, shadowCam);
      renderer.setRenderTarget(prevRt);
      renderer.copyTextureToTexture(shadowRenderDepthTex, shadowSampleDepthTex);
    } finally {
      renderer.setRenderTarget(prevRt);
      skyMesh.visible = prevSkyVis;
      groundMesh.visible = prevGroundVis;
      farGroundMesh.visible = prevFarVis;
      scaleRef.visible = prevRefVis;
      for (const s of sets) s.flora.setShadowPass(false);
      if (habitatFlora) habitatFlora.setShadowPass(false);
    }

    // 2. Main camera pass at identical timestamp `t` (reuses wind bones locked cleanly to shadow pass).
    for (const s of sets) {
      s.flora.update(renderer, camera, t);
    }
    if (habitatFlora && showHab) {
      habitatFlora.update(renderer, camera, t);
    }
    renderer.render(scene, camera);
    // Each season / variant-pool label sits under its plant.
    const labels = labelHost.children;
    for (let i = 0; i < labels.length && i < labelPts.length; i++) {
      projected.copy(labelPts[i]).project(camera);
      const el = labels[i] as HTMLElement;
      el.style.left = `${((projected.x + 1) / 2) * canvas.clientWidth}px`;
      el.style.top = `${((1 - projected.y) / 2) * canvas.clientHeight + 10}px`;
    }
  };

  // --- The studio. ---
  type Push = { speciesId?: string; species?: unknown; view?: View; light?: Light; look?: FloraLook; preset?: PresetName | "desktop" | "phone"; day?: number; wind?: number; wetness?: number; snow?: number };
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
    if (s.look && FLORA_LOOKS.includes(s.look) && s.look !== state.look) ((state.look = s.look), (dirty = true));
    if (s.preset) {
      const nextPreset = pickPreset(s.preset);
      if (nextPreset !== state.preset) ((state.preset = nextPreset), disposePoolState(), (dirty = true));
    }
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
    await Promise.race([
      Promise.all([labScansPromise, ...sets.map((s) => s.flora.ready), ...(habitatFlora ? [habitatFlora.ready] : [])]),
      new Promise((r) => setTimeout(r, 15000)),
    ]);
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
    get pool() {
      return activePool;
    },
    growPool: growNewPool,
    breedPicked: breedFromPicked,
    pickVariants(indices: number[]) {
      ensurePool();
      pickedIndices.clear();
      for (const i of indices) pickedIndices.add(i);
      syncPickedSet();
      dirty = true;
      refreshPoolUi();
    },
    poolRecipe() {
      if (!activePickedSet) syncPickedSet();
      return activePickedSet?.toRecipe() ?? null;
    },
    renderer,
    camera,
    controls,
    labScansReady: labScansPromise,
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
    disposePoolState();
    for (const s of sets) s.flora.dispose();
    habitatFlora?.dispose();
    controls.dispose();
    shadowRenderRt.dispose();
    shadowSampleRt.dispose();
    shadowRenderDepthTex.dispose();
    shadowSampleDepthTex.dispose();
    for (const tx of [floorAlbedoPlaceholder, floorNormalPlaceholder, barkAlbedoPlaceholder, barkNormalPlaceholder, ...ownedLabTextures]) tx.dispose();
    for (const g of [groundMesh.geometry, farGroundMesh.geometry, skyGeo, trunkGeo, boughGeo, body.geometry, head.geometry, rule.geometry]) g.dispose();
    for (const m of [groundMat, skyMat, barkMat, refMat, ruleMat]) m.dispose();
    renderer.dispose();
  });
}

main();
