// Distance rendering switches and their plain-number twins: frustum culling,
// heightfield horizon culling, grazing-angle LOD, clump impostor cards,
// variance-preserving hex-tiling on distant ground, and wind-tilted canopy sheen.

/** Which distance grass techniques are active. All default to true; `distance: false` disables all. */
export interface GrassDistance {
  /** Exact Gribb-Hartmann clip-space sphere frustum culling in compute (preserving near shadow casters). */
  frustumCull: boolean;
  /** Self-contained 6-tap heightfield ray occlusion culling behind ridges and dunes. */
  horizonCull: boolean;
  /** Grazing-angle tuft/card density & range boost along ridges, plus overhead thinning to avoid stars. */
  grazingLod: boolean;
  /** Procedural 16-tri horizon blade ring out to 84 m with sub-pixel tuft feathering. */
  horizonLod: boolean;
  /** Variance-preserving 3-tap simplex hex-tiling on distant ground (7–84 m) with zero extra textures: it reads the ground pictures `groundShade` binds already. */
  hexGround: boolean;
  /** Analytical wind-tilted canopy normal & waxy Fresnel sheen waves on distant tall grass. */
  windSheen: boolean;
}

export const DEFAULT_DISTANCE: Readonly<GrassDistance> = {
  frustumCull: true,
  horizonCull: true,
  grazingLod: true,
  horizonLod: true,
  hexGround: true,
  windSheen: true,
};

/** Resolve `GrassOptions.distance` (`undefined`, `boolean`, or partial overrides) into a mutable flags object. */
export function resolveDistance(init?: boolean | (Partial<GrassDistance> & { clumpCards?: boolean })): GrassDistance {
  if (init === false) {
    return {
      frustumCull: false,
      horizonCull: false,
      grazingLod: false,
      horizonLod: false,
      hexGround: false,
      windSheen: false,
    };
  }
  if (init === true || init === undefined) return { ...DEFAULT_DISTANCE };
  const horizonLodVal = init.horizonLod !== undefined ? init.horizonLod : init.clumpCards;
  return {
    frustumCull: init.frustumCull !== undefined ? Boolean(init.frustumCull) : DEFAULT_DISTANCE.frustumCull,
    horizonCull: init.horizonCull !== undefined ? Boolean(init.horizonCull) : DEFAULT_DISTANCE.horizonCull,
    grazingLod: init.grazingLod !== undefined ? Boolean(init.grazingLod) : DEFAULT_DISTANCE.grazingLod,
    horizonLod: horizonLodVal !== undefined ? Boolean(horizonLodVal) : DEFAULT_DISTANCE.horizonLod,
    hexGround: init.hexGround !== undefined ? Boolean(init.hexGround) : DEFAULT_DISTANCE.hexGround,
    windSheen: init.windSheen !== undefined ? Boolean(init.windSheen) : DEFAULT_DISTANCE.windSheen,
  };
}

/**
 * How far above its root (and so, leaning, to any side) a plant of a species can reach, as a multiple of the
 * species' `height`: the most each of the compute pass's height factors can give at once. The plant's own
 * luck and the disorder of the stand (up to 1.26), its clump (up to 1.25), a patch of taller grass (`patchTall`),
 * a blade's own length (its share of the height spread above the mean, or a mown leaf's up to 1.8 of the cut),
 * and a seed stalk (1.2). The frustum cull sizes its sphere round each root from this, so no blade that leans
 * into the picture from a plant outside it is lost.
 */
export const PLANT_REACH_LUCK = 1.26 * 1.25 * 1.2;
export function plantReach(s: { height: number; heightSpread: number; patchTall?: number; tip?: string }): number {
  const mown = s.tip === "cut" || s.tip === "square";
  const blade = Math.max(1 + 0.5 * s.heightSpread, mown ? 1.8 : 0);
  return s.height * Math.max(1, s.patchTall ?? 1) * blade * PLANT_REACH_LUCK;
}

/**
 * Given a column-major projection-view matrix `m`, return `[padX, padY]`: the max Euclidean norm
 * of the Left/Right and Bottom/Top Gribb-Hartmann frustum plane xyz normals so a world-space
 * sphere of `radius` can be tested conservatively in clip space via `|cx| <= cw + radius * padX`.
 */
export function frustumPlanesPad(m: ArrayLike<number>): [number, number] {
  const lenL = Math.hypot(m[3] + m[0], m[7] + m[4], m[11] + m[8]);
  const lenR = Math.hypot(m[3] - m[0], m[7] - m[4], m[11] - m[8]);
  const lenB = Math.hypot(m[3] + m[1], m[7] + m[5], m[11] + m[9]);
  const lenT = Math.hypot(m[3] - m[1], m[7] - m[5], m[11] - m[9]);
  return [Math.max(lenL, lenR), Math.max(lenB, lenT)];
}

/**
 * Conservative clip-space sphere test against a column-major projection-view matrix `m`,
 * using the plane normal lengths from `frustumPlanesPad(m)`.
 */
export function inFrustumSphere(
  m: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  radius: number,
  padX: number,
  padY: number,
): boolean {
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  return cw > -radius && Math.abs(cx) <= cw + radius * padX && Math.abs(cy) <= cw + radius * padY;
}

const HORIZON_FIXED_STEPS = [0.2, 0.42, 0.64, 0.82] as const;

/**
 * Plain-number twin of the 6-tap heightfield ray occlusion check in compute:
 * discards mid/far plants whose tips sit below a terrain ridge between the plant and the camera.
 */
export function isHorizonOccluded(
  heightAt: (x: number, z: number) => number,
  x: number,
  gy: number,
  z: number,
  tall0: number,
  camX: number,
  camY: number,
  camZ: number,
  heightSpread = 0.4,
): boolean {
  const dist2d = Math.hypot(x - camX, z - camZ);
  if (dist2d <= 4) return false;
  const tipY = gy + tall0 * (1 + heightSpread * 0.5) * 1.22 + 0.02;
  const tNear1 = Math.min(0.96, Math.max(0.15, 1 - 2.8 / dist2d));
  const tNear2 = Math.min(0.92, Math.max(0.15, 1 - 6.0 / dist2d));
  for (const t of [...HORIZON_FIXED_STEPS, tNear2, tNear1]) {
    const px = x + (camX - x) * t;
    const pz = z + (camZ - z) * t;
    const rayY = tipY + (camY - tipY) * t;
    if (heightAt(px, pz) - 0.02 >= rayY) return true;
  }
  return false;
}

const SQRT3 = Math.sqrt(3);
const F2 = (SQRT3 - 1) / 2;
const G2 = (3 - SQRT3) / 6;

/**
 * Plain-number twin of the simplex triangle-grid barycentric lookup & power-4 sharpened
 * weights used for variance-preserving 3-tap hex-tiling (Heitz & Neyret).
 */
export function hexTileWeights(u: number, v: number): {
  v1: [number, number];
  v2: [number, number];
  v3: [number, number];
  w: [number, number, number];
  normW: number;
} {
  // Skewed simplex coordinates
  const s = (u + v) * F2;
  const i = Math.floor(u + s);
  const j = Math.floor(v + s);
  const t = (i + j) * G2;
  const x0 = u - (i - t);
  const y0 = v - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;

  // Barycentric weights within the simplex triangle (using symmetric falloff from vertices)
  // Note: standard simplex triangle weights for hex-tiling:
  // In the equilateral triangle formed by skewing (1,0), (0,1), (1,1) by inverse skew,
  // or directly from affine coordinates in the skewed grid:
  // Let's use exact affine barycentric coordinates in the skewed grid!
  // In skewed space: p = (u+s, v+s) = (i, j) + (fx, fy) where fx = u+s-i, fy = v+s-j in [0,1)^2.
  // If fx >= fy: triangle is (0,0), (1,0), (1,1) -> b1 = 1 - fx, b2 = fx - fy, b3 = fy!
  // If fx < fy: triangle is (0,0), (0,1), (1,1) -> b1 = 1 - fy, b2 = fy - fx, b3 = fx!
  const fx = u + s - i;
  const fy = v + s - j;
  const b1 = fx >= fy ? 1 - fx : 1 - fy;
  const b2 = Math.abs(fx - fy);
  const b3 = fx >= fy ? fy : fx;

  // Power-4 sharpening normalized to sum to 1 (continuous C1/C2 across edges, zero at opposite edge)
  const p1 = Math.pow(Math.max(0, b1), 4);
  const p2 = Math.pow(Math.max(0, b2), 4);
  const p3 = Math.pow(Math.max(0, b3), 4);
  const pSum = Math.max(p1 + p2 + p3, 1e-6);
  const w1 = p1 / pSum;
  const w2 = p2 / pSum;
  const w3 = p3 / pSum;
  const normW = Math.max(Math.hypot(w1, w2, w3), 0.57735);
  void x1; void y1; void x2; void y2;
  return {
    v1: [i, j],
    v2: [i + i1, j + j1],
    v3: [i + 1, j + 1],
    w: [w1, w2, w3],
    normW,
  };
}
