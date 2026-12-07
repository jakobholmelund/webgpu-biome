// Analytic symmetric SGGX micro-flake distribution (Heitz et al. 2015) for volumetric
// foliage splats and far impostor crowns in `webgpu-trees`.
//
// Models sub-voxel leaf/needle orientation statistics without per-triangle overdraw:
//  - `sigmaVert < 1` (oblate): horizontal shelving pads (e.g., cedar, stone pine, beech)
//  - `sigmaVert ~ 1` (isotropic): 3D needle tufts / rounded broadleaf sprays (pines, oaks)
//  - `sigmaVert > 1` (prolate / vertical flakes): weeping curtains & fastigiate crowns
//
// Pure TypeScript + Math (zero DOM, zero `three`).

import { type TreeSpecies } from "./species.ts";

export interface SggxFoliageParams {
  /** Vertical-to-horizontal micro-flake variance ratio (`0.42 .. 1.65`; `< 1` oblate shelf, `> 1` vertical curtain). */
  sigmaVert: number;
  /** Cuticle specular sheen weight (`0.04 .. 0.35`). */
  gloss: number;
  /** Wind-flipped leaf underside silver/pale backscatter gain (`0 .. 0.45`). */
  undersideFlash: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Derive physically continuous SGGX micro-flake parameters from species morphology. */
export function speciesSggxParams(sp: Pick<TreeSpecies, "architecture" | "leafKind" | "pads" | "weep" | "clusters" | "clumpSize" | "openness">): SggxFoliageParams {
  const pads = clamp(sp.pads ?? 0, 0, 1);
  const weep = clamp(sp.weep ?? 0, 0, 1);
  const clusters = clamp(sp.clusters ?? 0, 0, 1);
  const leafScale = clamp(sp.clumpSize ?? 0.5, 0.2, 1.4);
  const openness = clamp(sp.openness ?? 0.4, 0, 1);

  let sigmaVert = 1.0;
  if (sp.leafKind === "pine" || sp.architecture === "conifer") {
    sigmaVert = clamp(0.96 - 0.38 * pads + 0.14 * weep, 0.48, 1.25);
  } else if (sp.architecture === "palm") {
    sigmaVert = clamp(0.84 + 0.25 * weep, 0.55, 1.35);
  } else {
    sigmaVert = clamp(0.94 - 0.36 * pads + 0.58 * weep + 0.08 * clusters, 0.44, 1.62);
  }

  const waxByLeaf = sp.architecture === "palm" ? 0.24 : sp.leafKind === "pine" ? 0.14 : 0.18 + 0.04 * leafScale;
  const gloss = clamp(waxByLeaf * (1 - 0.25 * openness), 0.06, 0.32);

  // Broadleaves with exposed slender/hanging foliage catch silver underside flashes in gusts
  const undersideBase =
    sp.leafKind === "pine" || sp.architecture === "palm"
      ? 0.04
      : clamp(0.12 + 0.24 * weep + 0.12 * openness - 0.08 * pads, 0.05, 0.42);

  return { sigmaVert, gloss, undersideFlash: undersideBase };
}

/** Projected micro-flake area `sigma(w)` for symmetric SGGX along unit direction `(wx, wy, wz)` aligned around macro normal `(nx, ny, nz)`. */
export function evalSggxProjectedArea(
  wx: number,
  wy: number,
  wz: number,
  nx: number,
  ny: number,
  nz: number,
  sigmaVert: number,
): number {
  const nl = Math.hypot(nx, ny, nz);
  const ux = nl > 1e-6 ? nx / nl : 0;
  const uy = nl > 1e-6 ? ny / nl : 1;
  const uz = nl > 1e-6 ? nz / nl : 0;
  const wl = Math.hypot(wx, wy, wz);
  const dx = wl > 1e-6 ? wx / wl : 0;
  const dy = wl > 1e-6 ? wy / wl : 1;
  const dz = wl > 1e-6 ? wz / wl : 0;

  const cosN = dx * ux + dy * uy + dz * uz;
  const sin2N = Math.max(0, 1 - cosN * cosN);
  const sv = clamp(sigmaVert, 0.25, 2.5);
  const sVert2 = sv * sv;
  return Math.sqrt(Math.max(1e-6, cosN * cosN * sVert2 + sin2N));
}

/** Analytic SGGX half-vector normal distribution NDF `D(wh)` in the local macro-normal frame. */
export function evalSggxNdf(
  hx: number,
  hy: number,
  hz: number,
  nx: number,
  ny: number,
  nz: number,
  sigmaVert: number,
): number {
  const nl = Math.hypot(nx, ny, nz);
  const ux = nl > 1e-6 ? nx / nl : 0;
  const uy = nl > 1e-6 ? ny / nl : 1;
  const uz = nl > 1e-6 ? nz / nl : 0;
  const hl = Math.hypot(hx, hy, hz);
  const dx = hl > 1e-6 ? hx / hl : 0;
  const dy = hl > 1e-6 ? hy / hl : 1;
  const dz = hl > 1e-6 ? hz / hl : 0;

  const sv = clamp(sigmaVert, 0.25, 2.5);
  const cosH = dx * ux + dy * uy + dz * uz;
  const sin2H = Math.max(0, 1 - cosH * cosH);
  // Inverse quadratic form `h^T S^-1 h = sin^2 + cos^2 / sv^2`
  const q = sin2H + (cosH * cosH) / (sv * sv);
  const detS = sv * sv; // diag(1, 1, sv^2) -> sqrt(det) = sv
  return 1 / (Math.PI * Math.sqrt(detS) * q * q);
}

/** Combined single-scattering SGGX micro-flake sheen factor (`specular` + diffuse/backscatter weight). */
export function evalSggxMicroflakeSheen(
  sunX: number,
  sunY: number,
  sunZ: number,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  nx: number,
  ny: number,
  nz: number,
  params: SggxFoliageParams,
  gustActivity = 0,
): { specular: number; underside: number } {
  const hx = sunX + eyeX;
  const hy = sunY + eyeY;
  const hz = sunZ + eyeZ;
  const hl = Math.hypot(hx, hy, hz);
  if (hl < 1e-6) return { specular: 0, underside: 0 };

  const ndf = evalSggxNdf(hx / hl, hy / hl, hz / hl, nx, ny, nz, params.sigmaVert);
  const sigmaV = evalSggxProjectedArea(eyeX, eyeY, eyeZ, nx, ny, nz, params.sigmaVert);
  const sigmaL = evalSggxProjectedArea(sunX, sunY, sunZ, nx, ny, nz, params.sigmaVert);
  const specRaw = (ndf / Math.max(0.25, 4 * (sigmaV + sigmaL))) * params.gloss * 2.2;
  const specular = Math.min(0.85, specRaw);

  const forwardScatter = Math.max(0, -(sunX * eyeX + sunY * eyeY + sunZ * eyeZ));
  const grazing = Math.pow(Math.max(0, 1 - Math.abs(eyeX * nx + eyeY * ny + eyeZ * nz)), 1.5);
  const gust = clamp(gustActivity, 0, 1);
  const underside = params.undersideFlash * (0.25 + 0.75 * gust) * (0.35 + 0.65 * Math.max(grazing, forwardScatter));

  return { specular, underside };
}
