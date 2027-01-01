// Where the sun stands.

import { clampRange } from "../num.ts";

/** Unit direction towards the sun (x east, y up, z south). Elevation in degrees (-18 to 88), azimuth round from +z towards +x. */
export function computeSunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const elev = (clampRange(elevationDeg, -18, 88) * Math.PI) / 180;
  const azim = ((Number.isFinite(azimuthDeg) ? azimuthDeg : 215) * Math.PI) / 180;
  const cosEl = Math.cos(elev);
  const x = cosEl * Math.sin(azim);
  const y = Math.sin(elev);
  const z = cosEl * Math.cos(azim);
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/** Shorter alias for `computeSunDirection`. */
export const sunDirection = computeSunDirection;
