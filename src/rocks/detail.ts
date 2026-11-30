// Runtime culling, range, and depth-prepass controls for `webgpu-rocks`,
// shared identically across visible and Hi-Z depth passes.

export interface RockDetail {
  /** Multiplier on each rock species' `maxRange` (`0.15..3`, default `1`). */
  rangeScale: number;
  /** Deterministic low-discrepancy fraction of rock instances kept (`0.05..1`, default `1`). */
  densityScale: number;
  /** Conservative camera-cone frustum culling in compute (`true` by default). */
  frustumCull: boolean;
  /** Minimum projected screen height in pixels (`0..8`, default `0.8`). */
  minScreenPx: number;
  /** Render cliffs & erratics into `depthGroup` for terrain Hi-Z occlusion (`true` by default). */
  depthPrepass: boolean;
  /** Distance (metres) where 3-axis cleavage/crevice micro-relief fades into macro shading (`15..250`, default `55`). */
  lodDistance: number;
}

export const DEFAULT_ROCK_DETAIL: Readonly<RockDetail> = {
  rangeScale: 1,
  densityScale: 1,
  frustumCull: true,
  minScreenPx: 0.8,
  depthPrepass: true,
  lodDistance: 55,
};

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return n < min ? min : n > max ? max : n;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Resolve partial or unvalidated `RockDetail` settings into clamped runtime values. */
export function resolveRockDetail(init?: Partial<RockDetail>): RockDetail {
  if (!init) return { ...DEFAULT_ROCK_DETAIL };
  return {
    rangeScale: clampNum(init.rangeScale, DEFAULT_ROCK_DETAIL.rangeScale, 0.15, 3),
    densityScale: clampNum(init.densityScale, DEFAULT_ROCK_DETAIL.densityScale, 0.05, 1),
    frustumCull: init.frustumCull !== undefined ? Boolean(init.frustumCull) : DEFAULT_ROCK_DETAIL.frustumCull,
    minScreenPx: clampNum(init.minScreenPx, DEFAULT_ROCK_DETAIL.minScreenPx, 0, 8),
    depthPrepass: init.depthPrepass !== undefined ? Boolean(init.depthPrepass) : DEFAULT_ROCK_DETAIL.depthPrepass,
    lodDistance: clampNum(init.lodDistance, DEFAULT_ROCK_DETAIL.lodDistance, 15, 250),
  };
}

/** CPU twin of `src/rocks/engine.ts` compute culling and range shrink (`0.6..1`). */
export function evalRockVisibility(params: {
  away: number;
  maxRange: number;
  height: number;
  seed: number;
  detail?: Partial<RockDetail>;
  pxPerMetreAt1m?: number;
  inFrustum?: boolean;
}): { visible: boolean; scale: number } {
  const d = resolveRockDetail(params.detail);
  const effRange = params.maxRange * d.rangeScale;
  const rank = ((params.seed * 0.61803398875) % 1 + 1) % 1;
  const pxPerM = params.pxPerMetreAt1m ?? 900;
  const projPx = (params.height * pxPerM) / Math.max(params.away, 0.25);
  const frustumOk = d.frustumCull ? (params.inFrustum ?? true) : true;
  const visible =
    params.away < effRange &&
    rank <= d.densityScale &&
    projPx >= d.minScreenPx &&
    frustumOk;
  if (!visible) return { visible: false, scale: 0 };
  const fade = 1 - smoothstep(effRange * 0.88, effRange, params.away);
  return { visible: true, scale: 0.6 + fade * 0.4 };
}
