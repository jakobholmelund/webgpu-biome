export function clampRange(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
