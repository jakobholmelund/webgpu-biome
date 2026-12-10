// Device presets (`ROCK_PRESETS`, `applyRockPreset`) for `webgpu-rocks`.

import { type RockDetail, resolveRockDetail } from "./detail.ts";

export interface RockPreset {
  detail: Partial<RockDetail>;
}

/**
 * - `desktop`: full draw range, density, detail projection, and hi-res near LOD switch (`52 m`).
 * - `phone`: trimmed draw distance, 65% cobble/talus density, stricter pixel floor, and earlier `30 m` LOD switch.
 */
export const ROCK_PRESETS: { readonly desktop: Readonly<RockPreset>; readonly phone: Readonly<RockPreset> } = {
  desktop: {
    detail: { rangeScale: 1, densityScale: 1, frustumCull: true, minScreenPx: 2.5, lodDistance: 52 },
  },
  phone: {
    detail: { rangeScale: 0.72, densityScale: 0.65, frustumCull: true, minScreenPx: 4.5, lodDistance: 30 },
  },
};

/** Apply `preset` to a rock instance's `detail`, clamping via `resolveRockDetail`. */
export function applyRockPreset(rocks: { detail: RockDetail }, preset: RockPreset): void {
  Object.assign(rocks.detail, resolveRockDetail({ ...rocks.detail, ...preset.detail }));
}
