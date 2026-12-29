// Where the sun stands.

import { clampRange } from "../num.ts";

export function computeSunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const elev = (clampRange(elevationDeg, -8, 88) * Math.PI) / 180;
  const azim = ((Number.isFinite(azimuthDeg) ? azimuthDeg : 215) * Math.PI) / 180;
  const cosEl = Math.cos(elev);
  const x = cosEl * Math.sin(azim);
  const y = Math.sin(elev);
  const z = cosEl * Math.cos(azim);
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}
