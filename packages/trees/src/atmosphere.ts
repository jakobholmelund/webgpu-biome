// Physically based atmospheric scattering (Rayleigh + Mie + ozone absorption)
// and height-integrated aerial perspective for distant landscapes.
//
// `evalSkyScattering` and `evalAerialPerspective` are pure arithmetic so tests
// can verify the physics directly; `createAtmosphere` bakes a filterable RGBA8
// Sky-View LUT and exposes a TSL `air(colour, at)` node for `TreesOptions.world.air`.

import * as THREE from "three/webgpu";
import { Fn, cameraPosition, clamp, dot, exp, float, length, max, mix, normalize, positionGeometry, pow, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";

type Vec3 = THREE.Node<"vec3">;

export interface AtmosphereOptions {
  /** Atmospheric haze turbidity (1 crisp mountain air .. 10 hazy summer day). */
  turbidity: number;
  /** Rayleigh molecular scattering strength multiplier. */
  rayleigh: number;
  /** Mie aerosol scattering strength multiplier. */
  mie: number;
  /** Mie forward-scattering anisotropy g in (-0.95..0.95), typically ~0.76. */
  mieAnisotropy: number;
  /** Stratospheric ozone Chappuis absorption multiplier (deepens zenith blue at twilight). */
  ozone: number;
  /** Exponential ground haze density multiplier. */
  hazeDensity: number;
  /** Exponential scale height of ground aerosols / mist (m). */
  hazeScaleHeight: number;
  /** Overall aerial perspective blend strength, 0..2 (1 = physical). */
  aerialStrength: number;
  /** Solar irradiance multiplier. */
  sunIntensity: number;
  /** World Y height (m) taken as sea/ground level for exponential density. */
  groundElevation: number;
}

export const DEFAULT_ATMOSPHERE: AtmosphereOptions = {
  turbidity: 2.2,
  rayleigh: 1.0,
  mie: 1.0,
  mieAnisotropy: 0.76,
  ozone: 1.0,
  hazeDensity: 1.0,
  hazeScaleHeight: 220,
  aerialStrength: 1.0,
  sunIntensity: 1.0,
  groundElevation: 0,
};

export const ATMOSPHERE_RANGES: Readonly<Record<keyof AtmosphereOptions, { min: number; max: number; step: number }>> = {
  turbidity: { min: 1, max: 10, step: 0.1 },
  rayleigh: { min: 0, max: 3, step: 0.05 },
  mie: { min: 0, max: 4, step: 0.05 },
  mieAnisotropy: { min: 0, max: 0.95, step: 0.01 },
  ozone: { min: 0, max: 3, step: 0.05 },
  hazeDensity: { min: 0, max: 4, step: 0.05 },
  hazeScaleHeight: { min: 20, max: 2000, step: 10 },
  aerialStrength: { min: 0, max: 2, step: 0.05 },
  sunIntensity: { min: 0.2, max: 3, step: 0.05 },
  groundElevation: { min: -200, max: 2000, step: 5 },
};

/** Validate atmosphere parameters; empty array if all finite and in range. */
export function checkAtmosphere(opts: AtmosphereOptions): string[] {
  const out: string[] = [];
  for (const [k, r] of Object.entries(ATMOSPHERE_RANGES) as [keyof AtmosphereOptions, { min: number; max: number }][]) {
    const v = opts[k];
    if (typeof v !== "number" || !Number.isFinite(v)) out.push(`${k} is not a number`);
    else if (v < r.min || v > r.max) out.push(`${k} ${v} is outside ${r.min}..${r.max}`);
  }
  return out;
}

// Physical sea-level scattering coefficients (m^-1) scaled for Earth-like atmosphere.
const BETA_RAYLEIGH: readonly [number, number, number] = [5.8e-6, 13.5e-6, 33.1e-6];
const BETA_OZONE: readonly [number, number, number] = [0.65e-6, 1.88e-6, 0.085e-6];
const RAYLEIGH_SCALE_HEIGHT = 8000;
const MIE_SCALE_HEIGHT = 1200;

function cornetteShanksPhase(cosTheta: number, g: number): number {
  const g2 = g * g;
  const num = 3 * (1 - g2) * (1 + cosTheta * cosTheta);
  const den = 8 * Math.PI * (2 + g2) * Math.pow(Math.max(1e-4, 1 + g2 - 2 * g * cosTheta), 1.5);
  return num / den;
}

function rayleighPhase(cosTheta: number): number {
  return (3 / (16 * Math.PI)) * (1 + cosTheta * cosTheta);
}

/** Optical airmass along elevation cosine `mu = max(dir.y, 0)` using Kasten-Young approximation. */
function airmass(dirY: number, scaleH: number): number {
  const sinE = Math.max(0.015, dirY);
  const deg = (Math.asin(Math.min(1, sinE)) * 180) / Math.PI;
  // Scale Kasten-Young airmass by atmospheric thickness ratio vs 8 km Rayleigh layer.
  const k = 1 / (sinE + 0.50572 * Math.pow(deg + 6.07995, -1.6364));
  return k * scaleH;
}

/**
 * Evaluate physically based single + multiple-scattering sky radiance in linear RGB along unit direction `dir`.
 */
export function evalSkyScattering(
  dir: readonly [number, number, number],
  sun: readonly [number, number, number],
  partial?: Partial<AtmosphereOptions>,
): [number, number, number] {
  const o = { ...DEFAULT_ATMOSPHERE, ...partial };
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / dl;
  const dy = dir[1] / dl;
  const dz = dir[2] / dl;
  const sl = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const sx = sun[0] / sl;
  const sy = sun[1] / sl;
  const sz = sun[2] / sl;

  const cosTheta = Math.min(1, Math.max(-1, dx * sx + dy * sy + dz * sz));
  const pR = rayleighPhase(cosTheta);
  const pM = cornetteShanksPhase(cosTheta, o.mieAnisotropy);

  const viewY = Math.max(0.015, dy);
  const sunY = Math.max(-0.12, sy);
  const sunLift = Math.max(0, Math.min(1, (sunY + 0.12) / 0.22));

  const mViewR = airmass(viewY, RAYLEIGH_SCALE_HEIGHT);
  const mViewM = airmass(viewY, MIE_SCALE_HEIGHT);
  const mSunR = airmass(Math.max(0.015, sunY), RAYLEIGH_SCALE_HEIGHT);
  const mSunM = airmass(Math.max(0.015, sunY), MIE_SCALE_HEIGHT);

  const mieBeta = 2.1e-5 * o.mie * o.turbidity;
  const out: [number, number, number] = [0, 0, 0];

  for (let c = 0; c < 3; c++) {
    const betaR = BETA_RAYLEIGH[c] * o.rayleigh;
    const betaO = BETA_OZONE[c] * o.ozone;
    const tauView = betaR * mViewR + mieBeta * mViewM * 1.11 + betaO * mViewR * 0.6;
    const tauSun = betaR * mSunR + mieBeta * mSunM * 1.11 + betaO * mSunR * 0.6;
    const transView = Math.exp(-tauView);
    const transSun = Math.exp(-tauSun);

    // Analytical single-scattering integral + isotropic multi-scattering floor.
    const scatterCoeff = betaR * pR + mieBeta * pM;
    const totalExt = Math.max(1e-7, betaR + mieBeta * 1.11 + betaO * 0.6);
    const single = ((scatterCoeff / totalExt) * (1 - transView)) * transSun;
    const multi = (0.045 * (betaR / BETA_RAYLEIGH[2] + 0.25) * (1 - Math.exp(-tauView * 0.7))) * (0.35 + 0.65 * Math.max(0, sunY));
    const groundBounce = dy < 0 ? Math.exp(dy * 5) : 1;
    out[c] = Math.max(0, (single * 18 + multi * 1.8) * o.sunIntensity * sunLift * groundBounce);
  }
  return out;
}

/**
 * Evaluate height-integrated aerial perspective (Rayleigh sky fill + Mie haze + extinction)
 * from `eye` to world point `at`.
 */
export function evalAerialPerspective(
  colour: readonly [number, number, number],
  eye: readonly [number, number, number],
  at: readonly [number, number, number],
  sun: readonly [number, number, number],
  partial?: Partial<AtmosphereOptions>,
): [number, number, number] {
  const o = { ...DEFAULT_ATMOSPHERE, ...partial };
  const vx = at[0] - eye[0];
  const vy = at[1] - eye[1];
  const vz = at[2] - eye[2];
  const dist = Math.hypot(vx, vy, vz);
  if (dist < 1e-3 || o.aerialStrength <= 0) return [colour[0], colour[1], colour[2]];

  const dx = vx / dist;
  const dy = vy / dist;
  const dz = vz / dist;
  const H = Math.max(10, o.hazeScaleHeight);

  // Exact exponential height-density integral along ray from eye.y to at.y:
  // int_0^dist exp(-(eye.y - g + dy*s)/H) ds
  const h0 = Math.max(-2, (eye[1] - o.groundElevation) / H);
  const h1 = Math.max(-2, (at[1] - o.groundElevation) / H);
  const dh = h1 - h0;
  const heightFactor = Math.abs(dh) < 1e-4 ? Math.exp(-h0) : (Math.exp(-h0) - Math.exp(-h1)) / dh;
  const effDist = dist * Math.min(4, Math.max(0.05, heightFactor)) * o.aerialStrength;

  const mieExt = 5.5e-5 * o.mie * o.turbidity * o.hazeDensity;
  const inscatter = evalSkyScattering([dx, Math.max(0.02, dy), dz], sun, o);

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const beta = BETA_RAYLEIGH[c] * o.rayleigh * 2.2 + mieExt;
    const trans = Math.exp(-beta * effDist);
    out[c] = colour[c] * trans + inscatter[c] * (1 - trans);
  }
  return out;
}

const LUT_W = 128;
const LUT_H = 64;

function encodeSkyUv(dx: number, dy: number, dz: number): [number, number] {
  const az = Math.atan2(dz, dx);
  const u = (az / (Math.PI * 2) + 1) % 1;
  // Nonlinear elevation mapping concentrates texels near the horizon where scattering changes fastest.
  const s = Math.sign(dy) * Math.sqrt(Math.min(1, Math.abs(dy)));
  const v = s * 0.5 + 0.5;
  return [u, v];
}

function decodeSkyUv(u: number, v: number): [number, number, number] {
  const az = u * Math.PI * 2;
  const s = v * 2 - 1;
  const dy = Math.sign(s) * s * s;
  const r = Math.sqrt(Math.max(0, 1 - dy * dy));
  return [r * Math.cos(az), dy, r * Math.sin(az)];
}

export interface Atmosphere {
  readonly options: AtmosphereOptions;
  /** Sky-View LUT texture (128x64 RGBA8, filterable on all WebGPU devices). */
  readonly skyLut: THREE.DataTexture;
  /** Re-bake the Sky-View LUT and update aerial-perspective uniforms for the current `sun`. */
  update(sun: THREE.Vector3): void;
  /** TSL node suitable for `TreesOptions.world.air(colour, at)`. */
  air(colour: Vec3, at: Vec3): Vec3;
  /** TSL node returning physically based sky radiance + solar disc along unit ray `dir`. */
  skyColor(dir: Vec3): Vec3;
  /** Convenience sky dome mesh matching `atmosphere.skyColor`. */
  makeSkyMesh(radius?: number): THREE.Mesh;
  dispose(): void;
}

/**
 * Create a physically based atmospheric scattering & aerial-perspective system backed by
 * an automatically updated filterable RGBA8 Sky-View LUT and TSL shader nodes.
 */
export function createAtmosphere(initial?: Partial<AtmosphereOptions>): Atmosphere {
  const options: AtmosphereOptions = { ...DEFAULT_ATMOSPHERE, ...initial };
  const lutData = new Uint8Array(LUT_W * LUT_H * 4);
  const skyLut = new THREE.DataTexture(lutData, LUT_W, LUT_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  skyLut.colorSpace = THREE.NoColorSpace;
  skyLut.magFilter = skyLut.minFilter = THREE.LinearFilter;
  skyLut.wrapS = THREE.RepeatWrapping;
  skyLut.wrapT = THREE.ClampToEdgeWrapping;
  skyLut.generateMipmaps = false;

  const uSun = uniform(new THREE.Vector3(0.4, 0.8, 0.3).normalize());
  const uHaze = uniform(new THREE.Vector4(options.hazeScaleHeight, options.groundElevation, options.aerialStrength, options.sunIntensity));
  const uBeta = uniform(new THREE.Vector4(
    BETA_RAYLEIGH[0] * options.rayleigh * 2.2 + 5.5e-5 * options.mie * options.turbidity * options.hazeDensity,
    BETA_RAYLEIGH[1] * options.rayleigh * 2.2 + 5.5e-5 * options.mie * options.turbidity * options.hazeDensity,
    BETA_RAYLEIGH[2] * options.rayleigh * 2.2 + 5.5e-5 * options.mie * options.turbidity * options.hazeDensity,
    options.mieAnisotropy,
  ));

  let lastKey = "";
  const bakeLut = (sun: THREE.Vector3) => {
    const mieExt = 5.5e-5 * options.mie * options.turbidity * options.hazeDensity;
    uSun.value.copy(sun).normalize();
    uHaze.value.set(Math.max(10, options.hazeScaleHeight), options.groundElevation, options.aerialStrength, options.sunIntensity);
    uBeta.value.set(
      BETA_RAYLEIGH[0] * options.rayleigh * 2.2 + mieExt,
      BETA_RAYLEIGH[1] * options.rayleigh * 2.2 + mieExt,
      BETA_RAYLEIGH[2] * options.rayleigh * 2.2 + mieExt,
      options.mieAnisotropy,
    );

    const key = `${uSun.value.x.toFixed(3)},${uSun.value.y.toFixed(3)},${uSun.value.z.toFixed(3)}|${JSON.stringify(options)}`;
    if (key === lastKey) return;
    lastKey = key;

    const sunArr: [number, number, number] = [uSun.value.x, uSun.value.y, uSun.value.z];
    for (let j = 0; j < LUT_H; j++) {
      const v = (j + 0.5) / LUT_H;
      for (let i = 0; i < LUT_W; i++) {
        const u = (i + 0.5) / LUT_W;
        const dir = decodeSkyUv(u, v);
        const c = evalSkyScattering(dir, sunArr, options);
        const o = (j * LUT_W + i) * 4;
        // Reversible Reinhard encoding keeps HDR sky peaks within filterable RGBA8.
        lutData[o] = Math.round(Math.min(1, c[0] / (1 + c[0])) * 255);
        lutData[o + 1] = Math.round(Math.min(1, c[1] / (1 + c[1])) * 255);
        lutData[o + 2] = Math.round(Math.min(1, c[2] / (1 + c[2])) * 255);
        lutData[o + 3] = 255;
      }
    }
    skyLut.needsUpdate = true;
  };

  bakeLut(uSun.value);

  const sqrtSafe = (x: THREE.Node<"float">) => x.max(0).sqrt();
  const absSafe = (x: THREE.Node<"float">) => x.abs();

  const sampleLut = (dir: Vec3): Vec3 => {
    const az = dir.z.atan(dir.x);
    const u = az.div(Math.PI * 2).add(1).fract();
    const s = dir.y.sign().mul(sqrtSafe(absSafe(dir.y)));
    const v = clamp(s.mul(0.5).add(0.5), 0.008, 0.992);
    const enc = texture(skyLut, vec2(u, v)).level(float(0)).rgb;
    return enc.div(max(vec3(1).sub(enc), vec3(0.01)));
  };

  const skyColor = (dir: Vec3): Vec3 => {
    const d = normalize(dir);
    const sky = sampleLut(d);
    const cosTheta = dot(d, uSun);
    const sunDisc = smoothstep(float(0.99965), float(0.99993), cosTheta).mul(14).mul(uHaze.w).mul(smoothstep(float(-0.08), float(0.12), uSun.y));
    const aureole = pow(clamp(cosTheta, 0, 1), float(96)).mul(0.55).mul(uHaze.w).mul(smoothstep(float(-0.08), float(0.15), uSun.y));
    return sky.add(vec3(1.15, 0.98, 0.82).mul(sunDisc.add(aureole)));
  };

  // Affine colour transform: colour * transmittance + inscatter, compatible with `intoAir` decomposition.
  const air = (colour: Vec3, at: Vec3): Vec3 => {
    const delta = at.sub(cameraPosition);
    const dist = length(delta);
    const dir = delta.div(max(dist, float(1e-3)));
    const H = uHaze.x;
    const h0 = max(float(-2), cameraPosition.y.sub(uHaze.y).div(H));
    const h1 = max(float(-2), at.y.sub(uHaze.y).div(H));
    const dh = h1.sub(h0);
    const hf = exp(h0.negate()).sub(exp(h1.negate())).div(dh.sign().mul(max(dh.abs(), float(1e-4))));
    const hfFlat = exp(h0.negate());
    const heightFactor = clamp(mix(hfFlat, hf, smoothstep(float(1e-4), float(1e-3), dh.abs())), 0.05, 4);
    const effDist = dist.mul(heightFactor).mul(uHaze.z);
    const trans = exp(uBeta.xyz.negate().mul(effDist));
    const skyDir = normalize(vec3(dir.x, max(dir.y, float(0.02)), dir.z));
    const inscatter = sampleLut(skyDir);
    return colour.mul(trans).add(inscatter.mul(vec3(1).sub(trans)));
  };

  const makeSkyMesh = (radius = 9000): THREE.Mesh => {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
    mat.colorNode = Fn(() => skyColor(positionGeometry))();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
    mesh.name = "atmosphere-sky";
    mesh.renderOrder = -1;
    return mesh;
  };

  return {
    options,
    skyLut,
    update: bakeLut,
    air,
    skyColor,
    makeSkyMesh,
    dispose() {
      skyLut.dispose();
    },
  };
}

export { encodeSkyUv, decodeSkyUv };
