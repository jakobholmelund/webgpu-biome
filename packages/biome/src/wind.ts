// Ecosystem-level wind shelter & shared local WindForce wiring for `webgpu-biome`.
// Couples canopy crown density (`BiomeCanopy`) and terrain normal leeward shelter (`BiomeSubstrate`)
// to `webgpu-grass`, `webgpu-flora`, and `webgpu-trees` without re-exporting library values.

import type * as THREE from "three/webgpu";
import { clamp, float, normalize, smoothstep, vec2 } from "three/tsl";
import { type BiomeCanopy } from "./canopy.ts";
import { type BiomeSubstrate } from "./substrate.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;

export type WindForceKind = "radial" | "vortex" | "directional";

export interface WindForce {
  id?: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  strength: number;
  kind?: WindForceKind;
  dirX?: number;
  dirZ?: number;
}

export interface UnderstoryWindShelterSample {
  canopyShelter: number;
  slopeNormalX: number;
  slopeNormalZ: number;
  windDirX: number;
  windDirZ: number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth01 = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/**
 * Physical CPU wind exposure factor `[0.22, 1.0]` combining overhead canopy attenuation
 * (`canopyShelter = 1` reduces understory wind to `0.32`) and leeward slope shielding
 * (terrain slopes facing away from the wind attenuate gusts down toward `0.48`).
 */
export function evalUnderstoryWindShelterCpu(s: UnderstoryWindShelterSample): number {
  const wLen = Math.hypot(s.windDirX, s.windDirZ) || 1;
  const wx = s.windDirX / wLen;
  const wz = s.windDirZ / wLen;
  const slopeProj = s.slopeNormalX * wx + s.slopeNormalZ * wz;
  const topoFactor = 1.0 - smooth01(0.04, 0.42, slopeProj) * 0.52;
  const canopyFactor = 1.0 - smooth01(0.15, 0.85, clamp01(s.canopyShelter)) * 0.68;
  return Math.min(1.0, Math.max(0.22, topoFactor * canopyFactor));
}

export interface BiomeWind {
  /** Combined canopy + leeward slope wind exposure `[0.22, 1.0]` for understory flora & grass. */
  understoryShelterAt(xz: Vec2): Float;
  /** Topographic leeward slope exposure `[0.48, 1.0]` for canopy trees. */
  overstoryShelterAt(xz: Vec2): Float;
}

export function createBiomeWind(opts: {
  canopy: BiomeCanopy;
  substrate: BiomeSubstrate;
  windDirUniform: { value: THREE.Vector2 };
  windDirNode: Vec2;
}): BiomeWind {
  const { canopy, substrate, windDirNode } = opts;

  const topoShelterAt = (xz: Vec2): Float => {
    const nXZ = substrate.sampleNormalXZTex(xz);
    const wDir = normalize(windDirNode.add(vec2(1e-4, 0)));
    const slopeProj = nXZ.x.mul(wDir.x).add(nXZ.y.mul(wDir.y));
    return clamp(float(1).sub(smoothstep(float(0.04), float(0.42), slopeProj).mul(0.52)), float(0.48), float(1));
  };

  return {
    overstoryShelterAt: topoShelterAt,
    understoryShelterAt(xz: Vec2): Float {
      const sh = clamp(canopy.shelterAt(xz), float(0), float(1));
      const canopyFactor = float(1).sub(smoothstep(float(0.15), float(0.85), sh).mul(0.68));
      return clamp(topoShelterAt(xz).mul(canopyFactor), float(0.22), float(1));
    },
  };
}
