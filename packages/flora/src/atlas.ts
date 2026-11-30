// Deterministic 8-cell (`1024x512`, `4x2` tiles of `256x256`) botanical sprite & micro-relief atlas
// for `webgpu-flora` v2. Costs 1 fragment texture slot and imports only `three/webgpu`.

import * as THREE from "three/webgpu";
import { buildFloraCoverageMips } from "./mips.ts";

export const FLORA_ATLAS_COLS = 4;
export const FLORA_ATLAS_ROWS = 2;
export const FLORA_ATLAS_CELL = 256;
export const FLORA_ATLAS_WIDTH = FLORA_ATLAS_COLS * FLORA_ATLAS_CELL;
export const FLORA_ATLAS_HEIGHT = FLORA_ATLAS_ROWS * FLORA_ATLAS_CELL;
export const FLORA_SCAN_CELL = 512;
export const FLORA_SCAN_WIDTH = FLORA_ATLAS_COLS * FLORA_SCAN_CELL;
export const FLORA_SCAN_HEIGHT = FLORA_ATLAS_ROWS * FLORA_SCAN_CELL;

export const FLORA_ATLAS_CELLS = {
  heatherSprig: 0,
  pinnateFrond: 1,
  sedgeBlade: 2,
  noddingBells: 3,
  starBlossom: 4,
  basalLeaf: 5,
  fungiCapGill: 6,
  barkMossLichen: 7,
} as const;

export type FloraAtlasCell = (typeof FLORA_ATLAS_CELLS)[keyof typeof FLORA_ATLAS_CELLS];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x >= e0 ? 1 : 0;
  if (e0 > e1) return 1 - smoothstep(e1, e0, x);
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function fbm(u: number, v: number, seed: number): number {
  return 0.56 * vnoise(u, v, 6, seed) + 0.3 * vnoise(u, v, 14, seed + 19) + 0.14 * vnoise(u, v, 30, seed + 43);
}

/** Paint a `256x256` cell (`RGBA8`) via callback returning `[r, g, b, a]` in `0..1`. */
function paintCell(
  atlas: Uint8Array,
  cellIndex: number,
  evalPx: (u: number, v: number) => [number, number, number, number],
): void {
  const col = cellIndex % FLORA_ATLAS_COLS;
  const row = Math.floor(cellIndex / FLORA_ATLAS_COLS);
  const ox = col * FLORA_ATLAS_CELL;
  const oy = row * FLORA_ATLAS_CELL;
  for (let py = 0; py < FLORA_ATLAS_CELL; py++) {
    const v = (py + 0.5) / FLORA_ATLAS_CELL;
    for (let px = 0; px < FLORA_ATLAS_CELL; px++) {
      const u = (px + 0.5) / FLORA_ATLAS_CELL;
      const [r, g, b, a] = evalPx(u, v);
      const o = ((oy + py) * FLORA_ATLAS_WIDTH + (ox + px)) * 4;
      atlas[o] = Math.round(clamp01(r) * 255);
      atlas[o + 1] = Math.round(clamp01(g) * 255);
      atlas[o + 2] = Math.round(clamp01(b) * 255);
      atlas[o + 3] = Math.round(clamp01(a) * 255);
    }
  }
}

/** Distorted elliptical distance metric for botanical leaves & petals. */
function ellipseMask(dx: number, dy: number, rx: number, ry: number): number {
  const d = Math.hypot(dx / Math.max(1e-4, rx), dy / Math.max(1e-4, ry));
  return smoothstep(1.04, 0.86, d);
}

/**
 * Generate the deterministic `1024x512` `RGBA8` botanical sprite & micro-relief atlas texture.
 * Texture row 0 is `flipY = false`, matching shader `(col + uv.x) / 4, (row + uv.y) / 2`.
 */
export function makeFloraAtlasTexture(): THREE.DataTexture {
  const data = new Uint8Array(FLORA_ATLAS_WIDTH * FLORA_ATLAS_HEIGHT * 4);

  // Cell 0: `heatherSprig` — woody branching Calluna/Erica shoot with imbricate scale leaves (`r`),
  // axillary flower-bell buds along upper raceme (`g`), ridge self-highlight (`b`), sprig silhouette (`a`).
  paintCell(data, FLORA_ATLAS_CELLS.heatherSprig, (u, v) => {
    const cx = u - 0.5;
    const sway = 0.03 * Math.sin(v * 5.2);
    const dx = cx - sway;
    const mainStemW = 0.022 * (1 - 0.45 * v);
    let stem = smoothstep(mainStemW * 1.4, mainStemW * 0.5, Math.abs(dx)) * smoothstep(0.0, 0.05, v) * smoothstep(0.99, 0.9, v);

    let leafMask = 0;
    let leafTone = 0.45;
    let budMask = 0;
    let ridge = 0.3;

    // Central shoot + 6 ascending side shoots packed with opposite tiny ericoid needle-scales.
    const branches: { bx: number; by: number; dir: number; len: number; tilt: number }[] = [
      { bx: 0, by: 0.06, dir: 0, len: 0.9, tilt: 0 },
      { bx: 0, by: 0.2, dir: -1, len: 0.42, tilt: 0.42 },
      { bx: 0, by: 0.24, dir: 1, len: 0.44, tilt: 0.42 },
      { bx: 0, by: 0.4, dir: -1, len: 0.38, tilt: 0.36 },
      { bx: 0, by: 0.45, dir: 1, len: 0.36, tilt: 0.36 },
      { bx: 0, by: 0.62, dir: -1, len: 0.25, tilt: 0.3 },
      { bx: 0, by: 0.66, dir: 1, len: 0.23, tilt: 0.3 },
    ];

    for (let bi = 0; bi < branches.length; bi++) {
      const br = branches[bi];
      const bt = clamp01((v - br.by) / Math.max(0.08, br.len));
      if (v < br.by - 0.02 || bt > 1.02) continue;
      const bCenter = br.dir * br.tilt * Math.pow(bt, 0.78) * 0.68 + sway * (1 - Math.abs(br.dir) * 0.5);
      const bdx = cx - bCenter;
      const bw = 0.015 * (1 - 0.5 * bt);
      stem = Math.max(stem, smoothstep(bw * 1.4, bw * 0.5, Math.abs(bdx)) * smoothstep(0, 0.08, bt) * smoothstep(1.04, 0.94, bt));

      const tier = Math.floor(bt * 13);
      for (const sgn of [-1, 1]) {
        const lt = (tier + 0.5) / 13;
        const py = br.by + lt * br.len;
        const px = br.dir * br.tilt * Math.pow(lt, 0.78) * 0.68 + sway * (1 - Math.abs(br.dir) * 0.5) + sgn * 0.032;
        const m = ellipseMask((cx - px) * 1.0 - sgn * (v - py) * 0.4, (v - py) * 1.25, 0.032, 0.024);
        if (m > leafMask) {
          leafMask = m;
          leafTone = 0.55 + 0.35 * lt + 0.1 * Math.sin(tier * 1.7 + bi);
          ridge = 0.5 + 0.4 * (1 - Math.abs(cx - px) / 0.04);
        }
        // Flower buds clustered in racemes along upper 62% of shoots.
        if (lt > 0.36 && (tier + bi) % 2 === 0) {
          const flx = px + sgn * 0.026;
          const fly = py + 0.014;
          const b = ellipseMask(cx - flx, v - fly, 0.032, 0.028);
          if (b > budMask) budMask = b;
        }
      }
    }

    const alpha = Math.max(stem, Math.max(leafMask, budMask));
    return [leafTone, budMask, ridge, alpha];
  });

  // Cell 1: `pinnateFrond` — crisp tapering fern frond with central rachis, 17 serrated pinna pairs,
  // lateral pinna midveins & margin relief (`r`), venationAO (`b`), clean cutout (`a`).
  paintCell(data, FLORA_ATLAS_CELLS.pinnateFrond, (u, v) => {
    const cx = u - 0.5;
    const rachisW = 0.024 * (1 - 0.72 * v);
    const rachis = smoothstep(rachisW * 1.5, rachisW * 0.45, Math.abs(cx));

    // Petiole bare base below v = 0.10.
    const pinnaZone = smoothstep(0.06, 0.12, v) * smoothstep(1.0, 0.95, v);
    const pinnaCount = 17;
    const pPhase = (v - 0.08) * pinnaCount;
    const pIdx = Math.floor(pPhase);
    const pFrac = pPhase - pIdx;

    let pinnaAlpha = 0;
    let veinShade = 0.6;
    let midRidge = 0.4;

    if (pIdx >= 0 && pIdx < pinnaCount && pinnaZone > 0) {
      const vt = (pIdx + 0.5) / pinnaCount;
      const envW = 0.46 * Math.sin(Math.pow(vt, 0.68) * Math.PI * 0.94 + 0.14) * (1 - 0.18 * vt);
      for (const sgn of [-1, 1]) {
        const offY = sgn > 0 ? 0.01 : -0.01;
        const ax = cx * sgn;
        const spanU = (ax - 0.01) / Math.max(0.05, envW);
        if (spanU > -0.05 && spanU < 1.05) {
          const midY = 0.5 + offY + spanU * 0.12;
          const halfH = 0.39 * (1 - 0.58 * spanU * spanU);
          // Secondary crenellated pinnule teeth along pinna edges.
          const teeth = 1 + 0.16 * Math.sin(spanU * Math.PI * 10);
          const distY = Math.abs(pFrac - midY) / Math.max(0.04, halfH * teeth);
          const edge = smoothstep(1.05, 0.74, Math.hypot(Math.max(0, spanU - 0.85) * 3.5, distY));
          if (edge > pinnaAlpha) {
            pinnaAlpha = edge;
            const vein = 1 - 0.25 * Math.pow(Math.sin(spanU * Math.PI * 9), 2);
            veinShade = 0.65 * vein + 0.25 * (1 - distY) + 0.1 * vt;
            midRidge = smoothstep(0.55, 0.0, distY);
          }
        }
      }
    }

    const alpha = Math.max(rachis, pinnaAlpha * pinnaZone);
    return [veinShade, pinnaZone * smoothstep(0.25, 0.0, Math.abs(cx)), midRidge, alpha];
  });

  // Cell 2: `sedgeBlade` — keeled sedge/grass blade (`r` veins), cotton-sedge / royal-fern fertile plume mask (`g`),
  // central keel (`b`), sharp blade alpha (`a`).
  paintCell(data, FLORA_ATLAS_CELLS.sedgeBlade, (u, v) => {
    const cx = u - 0.5;
    const w = 0.26 * Math.sin(clamp01(v * 0.88 + 0.1) * Math.PI * 0.88) * (1 - 0.28 * v * v);
    const blade = smoothstep(w * 1.06, w * 0.78, Math.abs(cx)) * smoothstep(0.0, 0.03, v);
    const ribs = 0.5 + 0.5 * Math.cos((cx / Math.max(0.04, w)) * Math.PI * 10);
    const keel = smoothstep(0.22, 0.0, Math.abs(cx) / Math.max(0.04, w));

    // Terminal silky cotton-plume burst near upper tip (used when `accShare > 0.55`).
    const plumeDist = Math.hypot(cx * 1.15, (v - 0.8) * 1.45);
    const tufts = 0.5 + 0.5 * Math.sin(Math.atan2(v - 0.8, cx) * 14 + plumeDist * 22);
    const plume = smoothstep(0.32, 0.08, plumeDist) * (0.65 + 0.35 * tufts);

    const tone = 0.52 + 0.3 * v + 0.18 * ribs;
    const alpha = Math.max(blade, plume);
    return [tone, plume, keel, alpha];
  });

  // Cell 3: `noddingBells` — raceme of 4 tubular-campanulate nodding flower bells with recurved tips (`a`),
  // bell interior shadow gradient (`r`), throat speckles for foxglove (`b`), petal rim (`g`).
  paintCell(data, FLORA_ATLAS_CELLS.noddingBells, (u, v) => {
    const bells: { bx: number; by: number; rot: number; sc: number }[] = [
      { bx: 0.36, by: 0.72, rot: -0.45, sc: 1.0 },
      { bx: 0.64, by: 0.58, rot: 0.42, sc: 0.95 },
      { bx: 0.38, by: 0.38, rot: -0.38, sc: 0.92 },
      { bx: 0.6, by: 0.24, rot: 0.35, sc: 0.84 },
    ];
    let bellAlpha = 0;
    let shade = 0.5;
    let speckles = 0;
    let lip = 0;

    // Slender central pedicel spine (`u ~ 0.5`).
    const stem = smoothstep(0.03, 0.012, Math.abs(u - 0.5)) * smoothstep(0.02, 0.08, v) * smoothstep(0.95, 0.85, v);
    bellAlpha = stem;

    for (let bi = 0; bi < bells.length; bi++) {
      const b = bells[bi];
      const cr = Math.cos(b.rot);
      const sr = Math.sin(b.rot);
      const dx0 = (u - b.bx) / b.sc;
      const dy0 = (v - b.by) / b.sc;
      const lx = dx0 * cr - dy0 * sr;
      const ly = dx0 * sr + dy0 * cr; // +ly is crown attachment, -ly hangs downward as bell mouth

      // Bell tube flares from `rx = 0.05` at top (`ly = +0.13`) to `rx = 0.13` at flared lip (`ly = -0.14`).
      const tBell = clamp01((0.13 - ly) / 0.28);
      if (ly <= 0.14 && ly >= -0.17) {
        const lobe = 1 + 0.16 * Math.sin((lx / 0.13) * Math.PI * 3) * smoothstep(0.65, 1.0, tBell);
        const rx = (0.048 + 0.095 * Math.pow(tBell, 0.72)) * lobe;
        const inside = smoothstep(rx * 1.08, rx * 0.82, Math.abs(lx)) * smoothstep(0.145, 0.11, ly) * smoothstep(-0.165, -0.115, ly);
        if (inside > bellAlpha) {
          bellAlpha = inside;
          shade = 0.55 + 0.45 * (1 - smoothstep(0.55, 1.0, tBell)) - 0.15 * Math.abs(lx / rx);
          lip = smoothstep(0.62, 0.96, tBell);
          // Foxglove crimson-maroon throat dots inside lower inner bell.
          const spGrid = Math.hypot(((lx * 28) % 1) - 0.5, ((ly * 28) % 1) - 0.5);
          speckles = smoothstep(0.32, 0.14, spGrid) * smoothstep(0.45, 0.78, tBell) * smoothstep(0.75, 0.3, Math.abs(lx / rx));
        }
      }
    }
    return [shade, lip, speckles, bellAlpha];
  });

  // Cell 4: `starBlossom` — 5-petal delicately veined open woodland blossom (`a`),
  // basal blotch (`g`), golden stamen cluster (`b`), fine petal striation (`r`).
  paintCell(data, FLORA_ATLAS_CELLS.starBlossom, (u, v) => {
    const cx = u - 0.5;
    const cy = v - 0.5;
    const rad = Math.hypot(cx, cy) * 2.15;
    const ang = Math.atan2(cy, cx);
    const petalWave = Math.abs(Math.cos(ang * 2.5));
    const notch = 0.86 + 0.12 * Math.cos(ang * 5 + 0.2) * smoothstep(0.55, 0.95, rad);
    const reach = (0.36 + 0.62 * Math.pow(petalWave, 0.65)) * notch;
    const petalMask = smoothstep(reach * 1.04, reach * 0.9, rad);

    const veins = 0.72 + 0.28 * Math.cos(ang * 25) * smoothstep(0.25, 0.85, rad);
    const throatBlotch = smoothstep(0.42, 0.14, rad) * smoothstep(0.08, 0.18, rad);
    const stamenRing = smoothstep(0.16, 0.08, rad) + 0.45 * smoothstep(0.24, 0.15, rad) * Math.max(0, Math.sin(ang * 14));
    return [veins, throatBlotch, clamp01(stamenRing), petalMask];
  });

  // Cell 5: `basalLeaf` — cordate/ovate veined woodland leaf (`r` veins/tone, `b` midrib highlight, `a` serrated margin).
  paintCell(data, FLORA_ATLAS_CELLS.basalLeaf, (u, v) => {
    const cx = u - 0.5;
    const bodyT = clamp01((v - 0.08) / 0.86);
    const halfW = 0.4 * Math.sin(Math.pow(bodyT, 0.65) * Math.PI * 0.92 + 0.12);
    const marginSerr = 1 + 0.055 * Math.sin(v * 68);
    const leaf =
      smoothstep(halfW * marginSerr * 1.05, halfW * marginSerr * 0.85, Math.abs(cx)) *
      smoothstep(0.04, 0.1, v) *
      smoothstep(0.99, 0.92, v);
    const stem = smoothstep(0.025, 0.01, Math.abs(cx)) * smoothstep(0.0, 0.03, v) * smoothstep(0.18, 0.08, v);

    // Arcuate lateral veins radiating outward along +v.
    const uNorm = Math.abs(cx) / Math.max(0.04, halfW);
    const veinCoord = (v - 0.12 - uNorm * 0.18) * 14;
    const latVein = smoothstep(0.28, 0.06, Math.abs(veinCoord - Math.round(veinCoord))) * smoothstep(0.95, 0.25, uNorm);
    const midrib = smoothstep(0.08, 0.015, uNorm);
    const tone = 0.58 + 0.22 * v + 0.16 * fbm(u * 2, v * 2, 77);
    return [clamp01(tone - latVein * 0.14), latVein, clamp01(midrib + latVein * 0.5), Math.max(leaf, stem)];
  });

  // Cell 6: `fungiCapGill` — radial hymenium gill lamellae (`r`), cap velar warts / scales (`g`),
  // radial pileus cuticle streaks (`b`), opaque `a = 1`. uv.x = radial 0 (apex/stipe) -> 1 (rim), uv.y = azimuth.
  paintCell(data, FLORA_ATLAS_CELLS.fungiCapGill, (u, v) => {
    const ang = v * Math.PI * 2;
    // Crisply separated primary + secondary + tertiary gill lamellae radiating toward rim (`u`).
    const g1 = Math.pow(0.5 + 0.5 * Math.cos(ang * 36), 1.6);
    const g2 = Math.pow(0.5 + 0.5 * Math.cos(ang * 72), 2.0) * smoothstep(0.32, 0.58, u);
    const gills = clamp01(Math.max(g1, g2 * 0.85) * (0.45 + 0.55 * smoothstep(0.05, 0.25, u)));

    // Organic polygonal/torn velar warts dispersed over upper pileus (`u` in `0.08..0.85`).
    const wartNoise = vnoise(u, v, 11, 203) * 0.65 + vnoise(u, v, 23, 211) * 0.35;
    const wartMask = smoothstep(0.62, 0.72, wartNoise) * smoothstep(0.92, 0.65, u) * smoothstep(0.04, 0.16, u);

    const cuticle = 0.68 + 0.32 * vnoise(u * 0.5, v * 4.0, 14, 91);
    return [gills, wartMask, cuticle, 1];
  });

  // Cell 7: `barkMossLichen` — fissured deadwood bark ridges (`r`), velvety moss cushions (`g`),
  // bracket fungus concentric growth bands (`b`), lacy branching beard lichen strands (`a`).
  paintCell(data, FLORA_ATLAS_CELLS.barkMossLichen, (u, v) => {
    const barkCrack = fbm(u * 2.5, v * 0.9, 307);
    const bark = clamp01(0.35 + 0.65 * smoothstep(0.28, 0.68, barkCrack));
    const moss = clamp01(0.42 + 0.58 * vnoise(u, v, 18, 419));
    const zones = clamp01(0.5 + 0.5 * Math.sin(u * 28 + vnoise(u, v, 8, 509) * 3.5));

    // Tapering wavy hanging *Usnea* thallus tendrils across `u` with fine lateral fibril fuzz.
    const wobble = 0.05 * Math.sin(v * 11 + Math.floor(u * 16) * 1.9);
    const strandFreq = Math.abs(Math.sin((u + wobble) * Math.PI * 15));
    const fibril = 0.68 + 0.32 * Math.sin(v * 64 + u * 31);
    const taper = smoothstep(0.02, 0.22, v) * (1 - 0.35 * smoothstep(0.25, 0.98, 1 - v));
    const strandAlpha = smoothstep(0.62, 0.86, strandFreq * fibril * (0.75 + 0.35 * taper));
    return [bark, moss, zones, strandAlpha];
  });

  const levels = buildFloraCoverageMips(
    { data, width: FLORA_ATLAS_WIDTH, height: FLORA_ATLAS_HEIGHT },
    FLORA_ATLAS_CELL,
    0.5,
    [0.1, 0.05, 0.04, 0.05, 0.05, 0.08, 0, 0],
  );
  const tex = new THREE.DataTexture(levels[0].data, FLORA_ATLAS_WIDTH, FLORA_ATLAS_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = levels as unknown as typeof tex.mipmaps;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Neutral normal/translucency/accent placeholder texture matching the scan normal sampler layout. */
export function makePlaceholderFloraNormalTexture(): THREE.DataTexture {
  const W = 16;
  const H = 8;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 128;
    data[i * 4 + 1] = 128;
    data[i * 4 + 2] = 150;
    data[i * 4 + 3] = 0;
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export interface FloraScanAtlases {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
}

/** The atlases' decoded texels (the albedo with its coverage mips), kept for the page. */
type FloraAtlasPixels = { levels: { data: Uint8Array; width: number; height: number }[]; normal: Uint8Array };
let pixelsPromise: Promise<FloraAtlasPixels | null> | null = null;
/** The atlases `loadFloraScanAtlases` hands out: one pair for the page, the caller's to keep. */
let cachedFloraPromise: Promise<FloraScanAtlases | null> | null = null;
/** The atlases shared by flora sets (`acquireFloraScanAtlases`), and how many hold them. */
let shared: { atlases: FloraScanAtlases; users: number } | null = null;

async function decodeAtlasImage(url: string, width: number, height: number): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: "high",
  });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  bmp.close();
  return new Uint8Array(img.data.buffer);
}

const canDecode = (): boolean => typeof fetch === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined";

/** The atlases' texels, fetched and decoded once a page. */
function loadFloraAtlasPixels(): Promise<FloraAtlasPixels | null> {
  if (!canDecode()) return Promise.resolve(null);
  if (!pixelsPromise) {
    pixelsPromise = (async () => {
      const albUrl = new URL("./assets/flora.albedo.avif", import.meta.url).href;
      const nrmUrl = new URL("./assets/flora.normal.avif", import.meta.url).href;
      const [albBytes, nrmBytes] = await Promise.all([
        decodeAtlasImage(albUrl, FLORA_SCAN_WIDTH, FLORA_SCAN_HEIGHT),
        decodeAtlasImage(nrmUrl, FLORA_SCAN_WIDTH, FLORA_SCAN_HEIGHT),
      ]);
      const levels = buildFloraCoverageMips(
        { data: albBytes, width: FLORA_SCAN_WIDTH, height: FLORA_SCAN_HEIGHT },
        FLORA_SCAN_CELL,
        0.5,
        [0.12, 0.06, 0.04, 0.05, 0.05, 0.08, 0, 0],
      );
      return { levels, normal: nrmBytes };
    })().catch((err) => {
      pixelsPromise = null;
      console.warn("webgpu-flora: could not load .avif scan atlases:", err);
      return null;
    });
  }
  return pixelsPromise;
}

function atlasesOf(px: FloraAtlasPixels): FloraScanAtlases {
  const levels = px.levels;
  const nrmBytes = px.normal;
  const albedo = new THREE.DataTexture(levels[0].data, FLORA_SCAN_WIDTH, FLORA_SCAN_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  albedo.mipmaps = levels as unknown as typeof albedo.mipmaps;
  albedo.colorSpace = THREE.NoColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.ClampToEdgeWrapping;
  albedo.magFilter = THREE.LinearFilter;
  albedo.minFilter = THREE.LinearMipmapLinearFilter;
  albedo.generateMipmaps = false;
  albedo.anisotropy = 4;
  albedo.needsUpdate = true;

  const normal = new THREE.DataTexture(nrmBytes, FLORA_SCAN_WIDTH, FLORA_SCAN_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  normal.colorSpace = THREE.NoColorSpace;
  normal.wrapS = normal.wrapT = THREE.ClampToEdgeWrapping;
  normal.magFilter = THREE.LinearFilter;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  normal.anisotropy = 4;
  normal.needsUpdate = true;

  return { albedo, normal };
}

/**
 * Load the `2048x1024` `.avif` botanical flora albedo & normal/mask atlases with Castaño coverage mips: one pair
 * for the page, the same each call, which the caller keeps (flora sets made by `createFlora` hold their own,
 * below). Gracefully returns `null` in headless/Node environments where browser image APIs are unavailable.
 */
export function loadFloraScanAtlases(): Promise<FloraScanAtlases | null> {
  if (!canDecode()) return Promise.resolve(null);
  if (!cachedFloraPromise) {
    cachedFloraPromise = loadFloraAtlasPixels().then((px) => {
      if (!px) cachedFloraPromise = null;
      return px ? atlasesOf(px) : null;
    });
  }
  return cachedFloraPromise;
}

/**
 * The atlases for one flora set, shared with every other set that holds them: `release` when done. The last
 * to release disposes them; a set made after that has them made again from the texels kept.
 */
export async function acquireFloraScanAtlases(): Promise<{ atlases: FloraScanAtlases; release(): void } | null> {
  const px = await loadFloraAtlasPixels();
  if (!px) return null;
  if (!shared) shared = { atlases: atlasesOf(px), users: 0 };
  const entry = shared;
  entry.users++;
  let released = false;
  return {
    atlases: entry.atlases,
    release() {
      if (released) return;
      released = true;
      entry.users--;
      if (entry.users > 0) return;
      entry.atlases.albedo.dispose();
      entry.atlases.normal.dispose();
      if (shared === entry) shared = null;
    },
  };
}

/** How many flora sets hold the shared atlases now (0 when none are on the GPU). For tests. */
export function floraScanAtlasesInUse(): number {
  return shared?.users ?? 0;
}
