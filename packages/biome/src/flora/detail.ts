// Runtime culling, density, and range controls for `webgpu-flora`,
// plus a plain-number CPU visibility evaluator matching GPU `cullPass`.

export interface FloraDetail {
  /** Multiplier on each species' `maxRange` (`0.15..3`, default `1`). */
  rangeScale: number;
  /** Deterministic low-discrepancy fraction of instances kept (`0.05..1`, default `1`). */
  densityScale: number;
  /** Conservative camera-cone frustum culling in compute (`true` by default). */
  frustumCull: boolean;
  /** Minimum projected screen height in pixels before culling (`0..6`, default `0.75`). */
  minScreenPx: number;
  /** Distance (metres) where complex sprigs/details smoothly fold into distant domes/cards (`6..120`, default `22`). */
  lodDistance: number;
}

export const DEFAULT_FLORA_DETAIL: Readonly<FloraDetail> = {
  rangeScale: 1,
  densityScale: 1,
  frustumCull: true,
  minScreenPx: 0.75,
  lodDistance: 22,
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

/** Resolve partial or unvalidated `FloraDetail` settings into clamped runtime values. */
export function resolveFloraDetail(init?: Partial<FloraDetail>): FloraDetail {
  if (!init) return { ...DEFAULT_FLORA_DETAIL };
  return {
    rangeScale: clampNum(init.rangeScale, DEFAULT_FLORA_DETAIL.rangeScale, 0.15, 3),
    densityScale: clampNum(init.densityScale, DEFAULT_FLORA_DETAIL.densityScale, 0.05, 1),
    frustumCull: init.frustumCull !== undefined ? Boolean(init.frustumCull) : DEFAULT_FLORA_DETAIL.frustumCull,
    minScreenPx: clampNum(init.minScreenPx, DEFAULT_FLORA_DETAIL.minScreenPx, 0, 6),
    lodDistance: clampNum(init.lodDistance, DEFAULT_FLORA_DETAIL.lodDistance, 6, 120),
  };
}

/** CPU twin of `src/flora/engine.ts` compute culling and range fade. */
export function evalFloraVisibility(params: {
  away: number;
  maxRange: number;
  height: number;
  seasonScale: number;
  seed: number;
  detail?: Partial<FloraDetail>;
  pxPerMetreAt1m?: number;
  inFrustum?: boolean;
}): { visible: boolean; fade: number } {
  const d = resolveFloraDetail(params.detail);
  const effRange = params.maxRange * d.rangeScale;
  const rank = ((params.seed * 0.61803398875) % 1 + 1) % 1;
  const pxPerM = params.pxPerMetreAt1m ?? 900;
  const projPx = (params.height * params.seasonScale * pxPerM) / Math.max(params.away, 0.25);
  const frustumOk = d.frustumCull ? (params.inFrustum ?? true) : true;
  const visible =
    params.away < effRange &&
    params.seasonScale > 0.05 &&
    rank <= d.densityScale &&
    projPx >= d.minScreenPx &&
    frustumOk;
  const fade = visible ? 1 - smoothstep(effRange * 0.76, effRange, params.away) : 0;
  return { visible, fade };
}
