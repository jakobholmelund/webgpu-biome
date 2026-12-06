// Look sheets, painted/early-light styles, shared noise/cloud/ridge textures,
// ground height/canopy bake, paper grain overlay, and display grading.

import * as THREE from "three/webgpu";

export type Tint = [number, number, number];

export interface Skyline {
  near?: number[];
  far?: number[];
  perViewpoint?: string;
}

export interface VenueLook {
  palette: string[];
  trunk: string;
  paleTrunk: string;
  broadleaf: string[];
  conifer: string[];
  shrub: string[];
  roughHeight: [number, number, number];
  horizon: number;
  ridge?: Skyline;
}

export type CourseLook = VenueLook;

export interface Grade {
  warmth: number;
  saturation: number;
  lift: number;
}

export interface LookGrade {
  shadow: [number, number, number];
  light: [number, number, number];
  contrast: number;
  saturation: number;
}

export interface Style {
  id: string;
  name: string;
  grade: Grade;
  sun: [number, number, number];
  sunTint: Tint;
  shadeTint: Tint;
  treeShadeTint: Tint;
  lipTint: Tint;
  warmTint: Tint;
  haze: string;
  hazeSun: string;
  skyTop: string;
  lights: { sky: string; ground: string; skyStrength: number; sun: string; sunStrength: number };
  ground: Look["ground"];
  crowns: Pick<Look["trees"], "jitter" | "steps" | "dabSize" | "dabs" | "dabKind" | "far">;
  sky: Omit<Look["sky"], "hills" | "ridge">;
  tufts: { tip: Tint; height: number };
  paper: number;
}

export interface Look {
  id: string;
  name: string;
  styled: boolean;
  palette: string[];
  sun: [number, number, number];
  sunTint: Tint;
  shadeTint: Tint;
  treeShadeTint: Tint;
  lipTint: Tint;
  warmTint: Tint;
  haze: string;
  hazeSun: string;
  skyTop: string;
  lights: { sky: string; ground: string; skyStrength: number; sun: string; sunStrength: number };
  ground: {
    macro: number;
    grain: number;
    grainKind: "strokes" | "speckle";
    stripes: [number, number];
    sheen: number;
    shadeBlur: number;
    shadeDark: number;
  };
  trees: {
    crown: "facet" | "dab";
    trunk: string;
    paleTrunk: string;
    broadleaf: string[];
    conifer: string[];
    shrub: string[];
    jitter: number;
    steps: number;
    dabSize: number;
    dabs: number;
    dabKind: "brush" | "leaves";
    far: string;
  };
  sky: {
    cloud: number;
    cloudSoft: number;
    cloudLit: string;
    cloudShade: string;
    hills: number;
    ridge?: Skyline;
    hillFar: string;
    hillNear: string;
    disc: number;
    glow: number;
    sunColor: string;
  };
  grass: {
    tufts: boolean;
    tip: Tint;
    heights: [number, number, number];
  };
  paper: number;
}

export const EARLY_LIGHT: Style = {
  id: "light",
  name: "C · Early light",
  grade: { warmth: 0, saturation: 1, lift: 0 },
  sun: [0.45, 0.52, 0.72],
  sunTint: [1.14, 1.04, 0.86],
  shadeTint: [0.6, 0.7, 0.88],
  treeShadeTint: [0.5, 0.62, 0.84],
  lipTint: [0.6, 0.57, 0.62],
  warmTint: [1.08, 1.03, 0.8],
  haze: "#d9e3ec",
  hazeSun: "#fbe9cc",
  skyTop: "#5f9bd1",
  lights: { sky: "#dce7ff", ground: "#98ab7f", skyStrength: 1.0, sun: "#ffe2b0", sunStrength: 2.1 },
  ground: { macro: 0.16, grain: 0.12, grainKind: "speckle", stripes: [0.1, 0.045], sheen: 1, shadeBlur: 2.6, shadeDark: 0.85 },
  crowns: { jitter: 0.3, steps: 0, dabSize: 0.36, dabs: 84, dabKind: "leaves", far: "#9cb1c8" },
  sky: { cloud: 0.3, cloudSoft: 1, cloudLit: "#fff6e8", cloudShade: "#c4cde0", hillFar: "#a3b9d6", hillNear: "#8aa3bf", disc: 0.4, glow: 0.9, sunColor: "#ffe9c0" },
  tufts: { tip: [1.28, 1.22, 0.86], height: 1 },
  paper: 0,
};

export const PLEIN_AIR: Style = {
  id: "pleinair",
  name: "A · Plein air",
  grade: { warmth: 6, saturation: 1.16, lift: 0.02 },
  sun: [-0.8, 0.52, 0.3],
  sunTint: [1.12, 1.05, 0.9],
  shadeTint: [0.6, 0.7, 0.9],
  treeShadeTint: [0.52, 0.62, 0.86],
  lipTint: [0.6, 0.55, 0.66],
  warmTint: [1.1, 1.03, 0.74],
  haze: "#d3dfe9",
  hazeSun: "#f4e6cf",
  skyTop: "#5d9bd3",
  lights: { sky: "#dfe9ff", ground: "#a3b37e", skyStrength: 1.05, sun: "#ffe7bb", sunStrength: 2.1 },
  ground: { macro: 0.22, grain: 0.085, grainKind: "strokes", stripes: [0.075, 0.045], sheen: 0.25, shadeBlur: 2.2, shadeDark: 0.9 },
  crowns: { jitter: 0.5, steps: 0.55, dabSize: 0.46, dabs: 46, dabKind: "brush", far: "#9db2c6" },
  sky: { cloud: 0.5, cloudSoft: 0.7, cloudLit: "#fffaf0", cloudShade: "#b9bfd6", hillFar: "#9fb4cf", hillNear: "#87a1b6", disc: 0, glow: 0.5, sunColor: "#fff1cf" },
  tufts: { tip: [1.4, 1.28, 0.78], height: 1.25 },
  paper: 0.5,
};

export const LOOK_GRADES: Record<string, LookGrade> = {
  light: { shadow: [-0.012, 0.0, 0.03], light: [0.03, 0.012, -0.025], contrast: 0.16, saturation: 1.08 },
  pleinair: { shadow: [-0.006, -0.01, 0.035], light: [0.04, 0.02, -0.03], contrast: 0.08, saturation: 1.12 },
};

export const PARK_DEFAULT_LOOK: VenueLook = {
  palette: [
    "#7fb363", // 0: mown_lawn
    "#598249", // 1: rough_grass (park meadow)
    "#dfd3bc", // 2: gravel court
    "#a88d6c", // 3: dirt path
    "#9c9d98", // 4: cobble terrace
    "#6aa3bd", // 5: pond water
  ],
  trunk: "#66564a",
  paleTrunk: "#b3a592",
  broadleaf: ["#567f47", "#668a49", "#4a7346", "#738f4e"],
  conifer: ["#456f4d", "#527a4c"],
  shrub: ["#5f8546", "#6e8f4a", "#527848"],
  roughHeight: [0.09, 0.18, 0.34],
  horizon: 0.055,
};

export const colour = (hex: string): THREE.Color => new THREE.Color(hex);

export function graded(hex: string, grade: Grade): string {
  if (grade.warmth === 0 && grade.saturation === 1 && grade.lift === 0) return hex;
  const c = new THREE.Color(hex);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  let hue = hsl.h * 360;
  const green = THREE.MathUtils.smoothstep(hue, 35, 60) * (1 - THREE.MathUtils.smoothstep(hue, 140, 170));
  hue -= grade.warmth * green;
  c.setHSL(
    hue / 360,
    Math.min(1, hsl.s * grade.saturation),
    Math.min(1, hsl.l + grade.lift),
    THREE.SRGBColorSpace,
  );
  return `#${c.getHexString(THREE.SRGBColorSpace)}`;
}

export function resolveLook(venue: VenueLook, style: Style): Look {
  const g = (hex: string) => graded(hex, style.grade);
  const { grade: _grade, crowns, sky, tufts, ...light } = style;
  return {
    ...light,
    styled: true,
    palette: venue.palette.map(g),
    trees: {
      crown: "dab",
      trunk: g(venue.trunk),
      paleTrunk: g(venue.paleTrunk),
      broadleaf: venue.broadleaf.map(g),
      conifer: venue.conifer.map(g),
      shrub: venue.shrub.map(g),
      ...crowns,
    },
    sky: { ...sky, hills: venue.horizon, ridge: venue.ridge },
    grass: {
      tufts: true,
      tip: tufts.tip,
      heights: venue.roughHeight.map((h) => h * tufts.height) as [number, number, number],
    },
  };
}

export function makeClassicLook(venue: VenueLook): Look {
  return {
    id: "classic",
    name: "Before",
    styled: false,
    palette: [...venue.palette],
    sun: [0.52, 0.7, 0.49],
    sunTint: [1.07, 1.07, 1.07],
    shadeTint: [0.7, 0.7, 0.7],
    treeShadeTint: [0.66, 0.66, 0.66],
    lipTint: [0.64, 0.6, 0.54],
    warmTint: [1, 1, 1],
    haze: "#e9efe6",
    hazeSun: "#e9efe6",
    skyTop: "#9fcbe6",
    lights: { sky: "#ffffff", ground: "#8fae8c", skyStrength: 1.15, sun: "#fff6e0", sunStrength: 1.9 },
    ground: { macro: 0, grain: 0, grainKind: "strokes", stripes: [0.085, 0.05], sheen: 0, shadeBlur: 1.6, shadeDark: 0.55 },
    trees: {
      crown: "facet",
      trunk: "#7a5c43",
      paleTrunk: "#7a5c43",
      broadleaf: ["#3f8f55", "#57a35f", "#2f7a4c"],
      conifer: ["#2f6f52", "#3b7d58"],
      shrub: ["#4f8a4a", "#5f9650", "#44804f"],
      jitter: 0,
      steps: 0,
      dabSize: 0,
      dabs: 0,
      dabKind: "brush",
      far: "#e9efe6",
    },
    sky: { cloud: 0, cloudSoft: 1, cloudLit: "#ffffff", cloudShade: "#cfd6e0", hills: 0, hillFar: "#b9c9d6", hillNear: "#9db3bf", disc: 0, glow: 0, sunColor: "#fff6e0" },
    grass: { tufts: false, tip: [1, 1, 1], heights: [0, 0, 0] },
    paper: 0,
  };
}

export function resolveVenueLooks(venue: VenueLook): Look[] {
  return [resolveLook(venue, EARLY_LIGHT), resolveLook(venue, PLEIN_AIR), makeClassicLook(venue)];
}

export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function tileNoise(size: number, cells: number, seed: number): Float32Array {
  const rnd = seeded(seed);
  const lattice = new Float32Array(cells * cells);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rnd();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * cells;
    const j = Math.floor(v);
    let fy = v - j;
    fy = fy * fy * (3 - 2 * fy);
    const j1 = (j + 1) % cells;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const i = Math.floor(u);
      let fx = u - i;
      fx = fx * fx * (3 - 2 * fx);
      const i1 = (i + 1) % cells;
      const a = lattice[j * cells + i] + (lattice[j * cells + i1] - lattice[j * cells + i]) * fx;
      const b = lattice[j1 * cells + i] + (lattice[j1 * cells + i1] - lattice[j1 * cells + i]) * fx;
      out[y * size + x] = a + (b - a) * fy;
    }
  }
  return out;
}

let cachedNoiseTex: THREE.DataTexture | null = null;

export function noiseTexture(): THREE.DataTexture {
  if (cachedNoiseTex) return cachedNoiseTex;
  const size = 256;
  const channels = [
    tileNoise(size, 4, 11),
    tileNoise(size, 16, 23),
    tileNoise(size, 64, 37),
    tileNoise(size, 32, 53),
  ];
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 4; c++) data[i * 4 + c] = Math.round(channels[c][i] * 255);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cachedNoiseTex = tex;
  return tex;
}

const CLOUD_TILE = 12;
const CLOUD_PX = 512;
const CLOUD_SUN_STEP = 0.2;
const RIDGE_PX = 1024;

export function relightCloudTexture(tex: THREE.DataTexture, sunX: number, sunZ: number): void {
  const n = tex.image.width;
  const sun = new THREE.Vector2(sunX, sunZ).normalize();
  const px = n / CLOUD_TILE;
  const ox = Math.round(sun.x * CLOUD_SUN_STEP * px);
  const oy = Math.round(sun.y * CLOUD_SUN_STEP * px);
  const data = tex.image.data as Uint8Array;
  for (let y = 0; y < n; y++) {
    const row = ((y + oy + n) % n) * n;
    for (let x0 = 0; x0 < n; x0++) {
      data[(y * n + x0) * 4 + 1] = data[(row + ((x0 + ox + n) % n)) * 4];
    }
  }
  tex.needsUpdate = true;
}

export function makeCloudTexture(sunX: number, sunZ: number, size = CLOUD_PX): THREE.DataTexture {
  const n = size;
  const field = new Float32Array(n * n);
  let amp = 0.5;
  for (let octave = 0; octave < 5; octave++, amp *= 0.5) {
    const layer = tileNoise(n, CLOUD_TILE << octave, 301 + octave * 13);
    for (let i = 0; i < field.length; i++) field[i] += layer[i] * amp;
  }
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = Math.round((field[i] / 0.96875) * 255);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  relightCloudTexture(tex, sunX, sunZ);
  return tex;
}

function ridgeTexelCompass(x: number, n: number): number {
  const bearing = (x / n - 0.5) * Math.PI * 2;
  return Math.atan2(Math.cos(bearing), -Math.sin(bearing));
}

function sampleMeasuredRidge(slopes: ArrayLike<number>, compass: number, hills: number): number {
  const u = ((((compass / (Math.PI * 2)) % 1) + 1) % 1) * slopes.length;
  const i = Math.floor(u);
  const a = slopes[i % slopes.length];
  const b = slopes[(i + 1) % slopes.length];
  return hills > 0 ? (a + (b - a) * (u - i)) / hills : 0;
}

export function makeRidgeTexture(look: Pick<Look, "sky">): THREE.DataTexture {
  const n = RIDGE_PX;
  const measured = look.sky.ridge;
  const ring = (cells: number, seed: number) => {
    const rnd = seeded(seed);
    const heights = Array.from({ length: cells }, () => rnd());
    return (turn: number) => {
      const u = turn * cells;
      const i = Math.floor(u);
      let f = u - i;
      f = f * f * (3 - 2 * f);
      return heights[i % cells] + (heights[(i + 1) % cells] - heights[i % cells]) * f;
    };
  };
  const farBroad = ring(7, 5);
  const farFine = ring(29, 6);
  const nearBroad = ring(11, 7);
  const nearFine = ring(47, 8);
  const ridgeByte = (h: number) => Math.round(Math.min(h / 1.5, 1) * 255);
  const data = new Uint8Array(n * 4);
  for (let x = 0; x < n; x++) {
    const turn = x / n;
    const bearing = (turn - 0.5) * Math.PI * 2;
    const north = THREE.MathUtils.smoothstep(-Math.sin(bearing), -0.6, 0.8);
    const compass = ridgeTexelCompass(x, n);
    const far = measured?.far
      ? sampleMeasuredRidge(measured.far, compass, look.sky.hills)
      : (0.3 + 0.7 * north) * (0.35 + 0.85 * farBroad(turn) + 0.22 * farFine(turn));
    const near = measured?.near
      ? sampleMeasuredRidge(measured.near, compass, look.sky.hills)
      : 0.55 * (0.4 + 0.6 * north) * (0.25 + 0.9 * nearBroad(turn) + 0.3 * nearFine(turn));
    data[x * 4] = ridgeByte(far);
    data[x * 4 + 1] = ridgeByte(near);
    data[x * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Bake terrain hollow/crest concavity (R) and tree canopy darkness (G) into an RGBA8 DataTexture.
 */
export function bakeGroundHeightsAndCanopy(
  heights: Float32Array,
  nx: number,
  nz: number,
  spacing: number,
  trees: readonly { x: number; z: number; crownRadius: number }[],
  x0: number,
  z0: number,
): THREE.DataTexture {
  const n = nx * nz;
  const blur = (src: Float32Array, radiusM: number): Float32Array => {
    const r = Math.max(1, Math.round(radiusM / spacing));
    let a = src.slice();
    let b = new Float32Array(n);
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < nz; j++) {
        let sum = 0;
        let count = 0;
        for (let i = -r; i <= r; i++) {
          if (i >= 0 && i < nx) {
            sum += a[j * nx + i];
            count++;
          }
        }
        for (let i = 0; i < nx; i++) {
          b[j * nx + i] = sum / Math.max(1, count);
          const out = i - r;
          const into = i + r + 1;
          if (out >= 0) {
            sum -= a[j * nx + out];
            count--;
          }
          if (into < nx) {
            sum += a[j * nx + into];
            count++;
          }
        }
      }
      [a, b] = [b, a];
      for (let i = 0; i < nx; i++) {
        let sum = 0;
        let count = 0;
        for (let j = -r; j <= r; j++) {
          if (j >= 0 && j < nz) {
            sum += a[j * nx + i];
            count++;
          }
        }
        for (let j = 0; j < nz; j++) {
          b[j * nx + i] = sum / Math.max(1, count);
          const out = j - r;
          const into = j + r + 1;
          if (out >= 0) {
            sum -= a[out * nx + i];
            count--;
          }
          if (into < nz) {
            sum += a[into * nx + i];
            count++;
          }
        }
      }
      [a, b] = [b, a];
    }
    return a;
  };

  const smooth = blur(heights, 2.5);
  const broad = blur(heights, 10.0);
  const data = new Uint8Array(n * 4);

  for (let j = 0; j < nz; j++) {
    const z = z0 + j * spacing;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x = x0 + i * spacing;
      const hollow = Math.max(-1, Math.min(1, (broad[k] - smooth[k]) * 1.4));
      let canopy = 0;
      for (const t of trees) {
        const d = Math.hypot(x - t.x, z - t.z) / Math.max(1, t.crownRadius);
        if (d < 1.15) {
          canopy = Math.max(canopy, Math.min(1, Math.max(0, (1.15 - d) / 0.55)));
        }
      }
      data[k * 4] = Math.round((hollow * 0.5 + 0.5) * 255);
      data[k * 4 + 1] = Math.round(canopy * 255);
      data[k * 4 + 2] = 0;
      data[k * 4 + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface PaperGrainOptions {
  container?: HTMLElement;
  after?: Element | null;
  id?: string;
  zIndex?: number | null;
}

export function installPaperGrain(
  paperStrength: number,
  target?: HTMLElement | PaperGrainOptions,
): () => void {
  if (typeof document === "undefined" || paperStrength <= 0) return () => {};
  const opts: PaperGrainOptions =
    target && typeof Element !== "undefined" && target instanceof Element
      ? { container: target as HTMLElement }
      : (target as PaperGrainOptions | undefined) ?? {};
  const id = opts.id ?? "couchengine-paper-grain";
  const existing = document.getElementById(id);
  existing?.remove();

  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const img = ctx.createImageData(size, size);
  const rnd = seeded(1234567);
  for (let i = 0; i < size * size; i++) {
    const v = 128 + (rnd() - 0.5) * 64 * paperStrength + (rnd() < 0.012 ? -22 * paperStrength : 0);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const grain = document.createElement("div");
  grain.id = id;
  const zRule = opts.zIndex === null ? "" : `z-index:${opts.zIndex ?? 5};`;
  grain.style.cssText = `position:fixed;inset:0;pointer-events:none;${zRule}mix-blend-mode:soft-light;opacity:0.55;background:url(${canvas.toDataURL()});background-size:${size / 2}px ${size / 2}px;`;
  if ("after" in opts) {
    opts.after?.after(grain);
  } else {
    (opts.container ?? document.body).appendChild(grain);
  }
  return () => grain.remove();
}

/**
 * Draw sharp shapes onto a padded offscreen 2D canvas, then composite once through `ctx.filter`
 * so Chrome/Adreno allocates one blur layer instead of blurring hundreds of shapes individually.
 */
export function softLayer(ctx: CanvasRenderingContext2D, blurPx: number): {
  soft: CanvasRenderingContext2D;
  lay: () => void;
} {
  const pad = Math.ceil(3 * blurPx);
  const layer = document.createElement("canvas");
  layer.width = ctx.canvas.width + 2 * pad;
  layer.height = ctx.canvas.height + 2 * pad;
  const soft = layer.getContext("2d")!;
  soft.translate(pad, pad);
  return {
    soft,
    lay: () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.filter = blurPx > 0 ? `blur(${blurPx}px)` : "none";
      ctx.drawImage(layer, -pad, -pad);
      ctx.restore();
      layer.width = layer.height = 0;
    },
  };
}

/**
 * Smooth a 4-channel RGBA byte mask with three separable 3x3 box-filter passes so bilinear lookups
 * cross 0.5 along clean interpolated edges rather than cell steps.
 */
export function smoothMask(mask: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(mask.length);
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  for (let c = 0; c < 4; c++) {
    for (let k = 0; k < w * h; k++) a[k] = mask[k * 4 + c];
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < h; j++) {
        const row = j * w;
        for (let i = 0; i < w; i++) {
          b[row + i] = (a[row + Math.max(0, i - 1)] + a[row + i] + a[row + Math.min(w - 1, i + 1)]) / 3;
        }
      }
      for (let j = 0; j < h; j++) {
        const r0 = Math.max(0, j - 1) * w;
        const r1 = j * w;
        const r2 = Math.min(h - 1, j + 1) * w;
        for (let i = 0; i < w; i++) {
          a[r1 + i] = (b[r0 + i] + b[r1 + i] + b[r2 + i]) / 3;
        }
      }
    }
    for (let k = 0; k < w * h; k++) out[k * 4 + c] = Math.round(a[k]);
  }
  return out;
}
