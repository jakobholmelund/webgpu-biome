// Real-sky instanced star renderer (ESA Gaia DR3 + Wikidata CC0 catalog, lazy-loaded via dynamic import).
// Drawn after the sky mesh (renderOrder -999, additive, no depth write), dimmed by atmospheric transmittance and clouds
// in the vertex stage (2 texture reads in ground mode, 1 in anywhere mode), never entering cloud temporal history.

import * as THREE from "three/webgpu";
import {
  add, attribute, cameraProjectionMatrix, cameraViewMatrix, clamp, div, dot, exp, float, max, mul, normalize, positionLocal, select, sin, smoothstep, sqrt, sub, uniform, varying, vec2, vec3, vec4,
} from "three/tsl";
import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { clampRange } from "../num.ts";
import { SKY_HDR_GAIN } from "./measure.ts";
import { SUN_WIDE } from "./numbers.ts";

export interface StarRecord {
  raDeg: number;
  decDeg: number;
  mag: number;
  bv: number;
}

const RA_STEPS = 16384; // 14 bits
const DEC_STEPS = 8191; // 13 bits
const MAG_MIN = -1.5;
const MAG_SPAN = 7.5; // -1.5 .. +6.0 in 7 bits (0..127)
const BV_MIN = -0.4;
const BV_SPAN = 2.4; // -0.4 .. +2.0 in 6 bits (0..63)

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Packs star records into 5 bytes each (14b RA, 13b Dec, 7b V mag, 6b B-V) and base64-encodes them. */
export function encodeStarList(stars: readonly StarRecord[]): string {
  const bytes = new Uint8Array(stars.length * 5);
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const raNorm = (((s.raDeg % 360) + 360) % 360) / 360;
    const ra14 = Math.min(RA_STEPS - 1, Math.round(raNorm * RA_STEPS) % RA_STEPS);
    const dec13 = Math.round(clampRange((s.decDeg + 90) / 180, 0, 1) * DEC_STEPS);
    const mag7 = Math.round(clampRange((s.mag - MAG_MIN) / MAG_SPAN, 0, 1) * 127);
    const bv6 = Math.round(clampRange((s.bv - BV_MIN) / BV_SPAN, 0, 1) * 63);
    // 40-bit layout: [ra14 (14)] [dec13 (13)] [mag7 (7)] [bv6 (6)]
    const o = i * 5;
    bytes[o] = (ra14 >> 6) & 0xff;
    bytes[o + 1] = ((ra14 & 0x3f) << 2) | ((dec13 >> 11) & 0x03);
    bytes[o + 2] = (dec13 >> 3) & 0xff;
    bytes[o + 3] = ((dec13 & 0x07) << 5) | ((mag7 >> 2) & 0x1f);
    bytes[o + 4] = ((mag7 & 0x03) << 6) | (bv6 & 0x3f);
  }
  return bytesToBase64(bytes);
}

/** Decodes 5-byte packed stars from base64. */
export function decodeStarList(b64: string): StarRecord[] {
  const bytes = base64ToBytes(b64);
  const count = Math.floor(bytes.length / 5);
  const out: StarRecord[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 5;
    const b0 = bytes[o], b1 = bytes[o + 1], b2 = bytes[o + 2], b3 = bytes[o + 3], b4 = bytes[o + 4];
    const ra14 = (b0 << 6) | (b1 >> 2);
    const dec13 = ((b1 & 0x03) << 11) | (b2 << 3) | (b3 >> 5);
    const mag7 = ((b3 & 0x1f) << 2) | (b4 >> 6);
    const bv6 = b4 & 0x3f;
    out[i] = {
      raDeg: (ra14 / RA_STEPS) * 360,
      decDeg: (dec13 / DEC_STEPS) * 180 - 90,
      mag: MAG_MIN + (mag7 / 127) * MAG_SPAN,
      bv: BV_MIN + (bv6 / 63) * BV_SPAN,
    };
  }
  return out;
}

/** Converts Johnson B-V color index to linear sRGB normalized to unit luminance (Ballesteros 2012 blackbody). */
export function bvToRgb(bv: number): [number, number, number] {
  const c = clampRange(bv, -0.4, 2.0);
  const t = clampRange(4600 * (1 / (0.92 * c + 1.7) + 1 / (0.92 * c + 0.62)), 2600, 32000);
  const k = t / 100;
  let r: number, g: number, b: number;
  if (k <= 66) {
    r = 1;
    g = clampRange((99.4708 * Math.log(Math.max(k, 1)) - 161.1196) / 255, 0, 1);
    b = k <= 19 ? 0 : clampRange((138.5177 * Math.log(Math.max(k - 10, 1)) - 305.0448) / 255, 0, 1);
  } else {
    r = clampRange((329.6987 * Math.pow(k - 60, -0.1332)) / 255, 0, 1);
    g = clampRange((288.1222 * Math.pow(k - 60, -0.0755)) / 255, 0, 1);
    b = 1;
  }
  // Convert sRGB to linear and preserve visual V-band luminance = 1
  const lin = (v: number) => Math.pow(clampRange(v, 0, 1), 2.2);
  const rl = lin(r), gl = lin(g), bl = lin(b);
  const lum = 0.2126 * rl + 0.7152 * gl + 0.0722 * bl || 1;
  return [rl / lum, gl / lum, bl / lum];
}

/**
 * Equatorial unit vector (cos dec cos ra, cos dec sin ra, sin dec) transformed by optional column-major 3x3 `stars` matrix from `skyOf`.
 */
export function starDirection(raDeg: number, decDeg: number, turn?: readonly number[]): [number, number, number] {
  const ra = (raDeg * Math.PI) / 180;
  const dec = (decDeg * Math.PI) / 180;
  const cd = Math.cos(dec);
  const x = cd * Math.cos(ra), y = cd * Math.sin(ra), z = Math.sin(dec);
  if (!turn || turn.length < 9) return [x, y, z];
  return [
    turn[0] * x + turn[3] * y + turn[6] * z,
    turn[1] * x + turn[4] * y + turn[7] * z,
    turn[2] * x + turn[5] * y + turn[8] * z,
  ];
}

/** CPU mirror of discrete pixel-grid Gaussian star PSF sum for sub-pixel anti-flicker verification. */
export function starPsfSumCpu(centerX: number, centerY: number, sigmaPx: number): number {
  const s = Math.max(sigmaPx, 0.6);
  const half = Math.ceil(3.5 * s);
  const x0 = Math.floor(centerX) - half, x1 = Math.floor(centerX) + half;
  const y0 = Math.floor(centerY) - half, y1 = Math.floor(centerY) + half;
  const norm = 1 / (2 * Math.PI * s * s);
  let sum = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - centerX;
      const dy = y + 0.5 - centerY;
      sum += norm * Math.exp(-(dx * dx + dy * dy) / (2 * s * s));
    }
  }
  return sum;
}

export interface StarFieldHandle {
  readonly mesh: THREE.Mesh;
  readonly count: number;
  update(params: {
    turn?: readonly number[];
    time: number;
    eye: number;
    eSun: number;
    eyeHighM: number;
    sunOver: readonly [number, number, number];
    width: number;
    height: number;
    tanHalfFov: number;
    pictureTex?: THREE.Texture | null;
    transTex?: THREE.Texture | null;
    sigmaPx?: number;
    sunElevDeg?: number;
    farZ?: number;
  }): void;
  dispose(): void;
}

const RG_KM = ATMOS_CONSTANTS.R_EARTH_KM;
const RT_KM = ATMOS_CONSTANTS.R_ATMOS_KM;

/**
 * Dynamically imports the packed star catalog (`./starlist.ts`) and constructs an instanced billboard star mesh.
 * Never statically imports `starlist.ts`, keeping the main bundle unchanged when stars are disabled.
 */
export async function createStarField(opts: {
  transmittance: THREE.TextureNode;
  picture?: THREE.TextureNode;
  anywhere: boolean;
  sigmaPx?: number;
}): Promise<StarFieldHandle> {
  const { STAR_LIST_BASE64 } = await import("./starlist.ts");
  const stars = decodeStarList(STAR_LIST_BASE64);
  const count = stars.length;

  const dirMag = new Float32Array(count * 4);
  const colPhase = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const s = stars[i];
    const [x, y, z] = starDirection(s.raDeg, s.decDeg);
    const flux = Math.pow(10, -0.4 * (s.mag + 26.74));
    const [r, g, b] = bvToRgb(s.bv);
    // Deterministic per-star phase in [0, 2*PI]
    const phase = ((i * 2.39996322973) % (2 * Math.PI));
    dirMag[i * 4] = x;
    dirMag[i * 4 + 1] = y;
    dirMag[i * 4 + 2] = z;
    dirMag[i * 4 + 3] = flux;
    colPhase[i * 4] = r;
    colPhase[i * 4 + 1] = g;
    colPhase[i * 4 + 2] = b;
    colPhase[i * 4 + 3] = phase;
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute("aDirMag", new THREE.InstancedBufferAttribute(dirMag, 4));
  geo.setAttribute("aColPhase", new THREE.InstancedBufferAttribute(colPhase, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const uTurn = uniform(new THREE.Matrix3());
  const uParams = uniform(new THREE.Vector4(1, 1, 0, Math.max(opts.sigmaPx ?? 0.6, 0.6))); // x: eye, y: eSun, z: time, w: sigmaPx
  const uScreen = uniform(new THREE.Vector4(1280, 720, 0.55, 0.014)); // x: w, y: h, z: tanHalfFov, w: eyeHighKm
  const uSunOver = uniform(new THREE.Vector3(1, 1, 1));
  const uReadAlpha = uniform(opts.anywhere ? 0 : 1);
  const uFarZ = uniform(1);

  const aDirMag = attribute("aDirMag", "vec4");
  const aColPhase = attribute("aColPhase", "vec4");

  const dir = normalize(uTurn.mul(aDirMag.xyz));
  const viewDir = cameraViewMatrix.mul(vec4(dir, 0)).xyz;
  const clipCenter = cameraProjectionMatrix.mul(vec4(viewDir, 0));
  const safeW = max(clipCenter.w, 1e-4);
  const ndcCenter = clipCenter.xy.div(safeW);

  const sigma = max(uParams.w, 0.6);
  const halfPx = sigma.mul(3.5);
  const offPx = positionLocal.xy.mul(halfPx);
  const offNdc = vec2(offPx.x.mul(2).div(max(uScreen.x, 1)), offPx.y.mul(2).div(max(uScreen.y, 1)));

  // Atmospheric transmittance in vertex stage (1 texture read)
  const rKm = clamp(add(float(RG_KM), uScreen.w), float(RG_KM), float(RT_KM));
  const sEdgeRatio = div(float(RG_KM), rKm);
  const horizEdge = sqrt(max(sub(float(1), mul(sEdgeRatio, sEdgeRatio)), float(0))).negate();
  const earthSeen = smoothstep(mul(sEdgeRatio, float(-SUN_WIDE)), mul(sEdgeRatio, float(SUN_WIDE)), sub(dir.y, horizEdge));
  const mu = clamp(max(dir.y, horizEdge), float(-1), float(1));
  const H = float(Math.sqrt(RT_KM * RT_KM - RG_KM * RG_KM));
  const rho = sqrt(max(sub(mul(rKm, rKm), float(RG_KM * RG_KM)), float(0)));
  const disc = add(mul(mul(rKm, rKm), sub(mul(mu, mu), float(1))), float(RT_KM * RT_KM));
  const dAtm = max(float(0), add(mul(rKm.negate(), mu), sqrt(max(float(0), disc))));
  const tu = clamp(div(sub(dAtm, sub(float(RT_KM), rKm)), max(sub(add(rho, H), sub(float(RT_KM), rKm)), float(1e-5))), float(0), float(1));
  const tv = clamp(div(rho, max(H, float(1e-5))), float(0), float(1));
  const tAtm = opts.transmittance.sample(vec2(tu, tv)).level(float(0)).rgb.mul(earthSeen);

  // Cloud transmittance in ground mode (2nd vertex texture read; skipped in anywhere mode where sky.over dims stars)
  const scrUv = vec2(ndcCenter.x.mul(0.5).add(0.5), float(0.5).sub(ndcCenter.y.mul(0.5)));
  const cloudAlpha = opts.picture
    ? select(
        uReadAlpha.greaterThan(0.5),
        clamp(opts.picture.sample(clamp(scrUv, 0, 1)).level(float(0)).a.sub(0.025).div(0.975), 0, 1),
        float(1),
      )
    : float(1);

  // Scintillation / twinkling: stronger near horizon, calm overhead
  const oneMinusY = sub(float(1), clamp(dir.y, 0, 1));
  const freq = add(float(3.0), mul(aColPhase.w, float(0.95)));
  const twinkle = add(float(1), mul(mul(float(0.25), mul(oneMinusY, oneMinusY)), sin(add(mul(uParams.z, freq), aColPhase.w))));

  // Star photometry (dusk-and-night.md §6): E* = flux * E_sun * T * alpha * eye * twinkle; peak = E* / (2*pi*s^2*px^2)
  const pxRad = div(mul(float(2), uScreen.z), max(uScreen.y, 1));
  const denom = max(mul(mul(float(2 * Math.PI), mul(sigma, sigma)), mul(pxRad, pxRad)), float(1e-12));
  const eStar = mul(mul(mul(aDirMag.w, uParams.y), mul(uParams.x, twinkle)), cloudAlpha);
  const peakRgb = mul(mul(tAtm, aColPhase.rgb), mul(uSunOver, div(eStar, denom)));

  const visible = viewDir.z.lessThan(-0.001).and(dir.y.greaterThan(-0.01)).and(uParams.x.greaterThan(0)).and(cloudAlpha.greaterThan(0.001)).and(earthSeen.greaterThan(0.001));
  const posOut = select(visible, vec4(ndcCenter.add(offNdc), uFarZ, float(1)), vec4(2, 2, 2, 1));

  const vOffPx = varying(offPx, "vStarOffPx");
  const vPeakRgb = varying(peakRgb, "vStarPeakRgb");
  const vSigma = varying(sigma, "vStarSigma");

  const r2Px = dot(vOffPx, vOffPx);
  const gauss = exp(div(r2Px.negate(), mul(float(2), mul(vSigma, vSigma))));
  const pixHdr = mul(vPeakRgb, mul(gauss, float(0.54 * SKY_HDR_GAIN)));
  const shown = div(pixHdr, add(vec3(1), div(pixHdr, float(3.5))));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    depthWrite: false,
    toneMapped: true,
    fog: false,
  });
  mat.vertexNode = posOut as unknown as THREE.Node<"vec4">;
  mat.colorNode = shown as unknown as THREE.Node<"vec3">;
  mat.opacityNode = float(1);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "volumetric-stars";
  mesh.frustumCulled = false;
  mesh.renderOrder = -999;

  return {
    mesh,
    count,
    update(p) {
      if (p.turn && p.turn.length >= 9) uTurn.value.fromArray(p.turn as number[]);
      else uTurn.value.identity();
      uParams.value.set(p.eye, p.eSun, p.time, Math.max(p.sigmaPx ?? opts.sigmaPx ?? 0.6, 0.6));
      uScreen.value.set(Math.max(p.width, 1), Math.max(p.height, 1), p.tanHalfFov, Math.max(0.01, p.eyeHighM * 0.001));
      uSunOver.value.fromArray(p.sunOver);
      uFarZ.value = p.farZ ?? 1;
      mesh.visible = (p.sunElevDeg ?? -10) < 6;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
