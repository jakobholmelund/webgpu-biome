// Phase 6: Potential-field lookahead autopilot ("Flight Director") + zero-jolt manual takeover.
// Reads Layer 0/1/2 fields ahead across 500 m / 1,200 m / 2,400 m probes to seek rivers,
// ridges, coastlines, and province ecotones while strictly enforcing >= 5 m AGL clearance.

import * as THREE from "three/webgpu";
import { clamp01, smoothstep } from "./noise.ts";
import { type MacroWorldConfig } from "./macro.ts";
import {
  PROVINCE_IDS,
  type ProvinceAnchor,
  type ProvinceId,
  dominantProvince,
  findProvinceLocations,
} from "./provinces.ts";
import { type WorldEnvSampler } from "./standSolver.ts";
import { type FloatingOrigin } from "./floatingOrigin.ts";

export interface FlightManualInput {
  yawRate?: number; // rad/s
  pitchRate?: number; // rad/s
  forwardDelta?: number; // -1..1 speed trim
  verticalDelta?: number; // m/s climb/descend
  active?: boolean;
}

export interface FlightTelemetry {
  worldX: number;
  worldY: number;
  worldZ: number;
  groundY: number;
  aglM: number;
  speedMps: number;
  headingRad: number;
  pitchRad: number;
  rollRad: number;
  autopilotWeight: number;
  autopilotEnabled: boolean;
  distanceFlownM: number;
  provinceId: ProvinceId;
}

export class FlightDirector {
  worldX: number;
  worldY: number;
  worldZ: number;
  headingRad: number; // clockwise in XZ from +Z: forward = (sin(h), *, cos(h))
  pitchRad: number;
  rollRad: number;
  speedMps: number;
  altitudeBias: number; // 0 = low skim, 0.5 = auto-swoop, 1 = high vista
  autopilotEnabled = true;

  private autopilotWeight = 1;
  private manualInactiveS = 99;
  private targetSpeedMps = 28;
  private distanceFlownM = 0;
  private groundY = 12;
  private aglM = 28;
  private timeS = 0;
  private currentProvince: ProvinceId = PROVINCE_IDS[0];
  private smoothRollRad = 0;
  private smoothPitchRad = 0;
  private provinceAnchors: Record<ProvinceId, ProvinceAnchor> | null = null;
  private manualInput: FlightManualInput = {};
  private readonly config: MacroWorldConfig;

  constructor(
    config: MacroWorldConfig,
    opts: { startX?: number; startZ?: number; startAglM?: number; speedMps?: number; altitudeBias?: number } = {},
  ) {
    this.config = config;
    this.worldX = opts.startX ?? 120;
    this.worldZ = opts.startZ ?? 120;
    this.aglM = Math.max(8, opts.startAglM ?? 32);
    this.worldY = this.aglM + 10;
    this.headingRad = 0.45;
    this.pitchRad = -0.14;
    this.rollRad = 0;
    this.speedMps = opts.speedMps ?? 28;
    this.targetSpeedMps = this.speedMps;
    this.altitudeBias = clamp01(opts.altitudeBias ?? 0.42);
  }

  setSpeed(mps: number): void {
    this.targetSpeedMps = Math.max(8, Math.min(80, Number.isFinite(mps) ? mps : 28));
  }

  setAltitudeBias(bias: number): void {
    this.altitudeBias = clamp01(bias);
  }

  setAutopilot(enabled: boolean): void {
    this.autopilotEnabled = enabled;
    if (!enabled) this.autopilotWeight = 0;
  }

  setManualInput(input: FlightManualInput): void {
    this.manualInput = input;
    const active =
      Boolean(input.active) ||
      Math.abs(input.yawRate ?? 0) > 1e-3 ||
      Math.abs(input.pitchRate ?? 0) > 1e-3 ||
      Math.abs(input.forwardDelta ?? 0) > 1e-3 ||
      Math.abs(input.verticalDelta ?? 0) > 1e-3;
    if (active) {
      this.manualInactiveS = 0;
      this.autopilotWeight = Math.max(0, this.autopilotWeight - 0.35);
    }
  }

  getProvinceAnchors(): Record<ProvinceId, ProvinceAnchor> {
    if (!this.provinceAnchors) {
      this.provinceAnchors = findProvinceLocations(this.config, 27000, 540);
    }
    return this.provinceAnchors;
  }

  jumpTo(worldX: number, worldZ: number, aglM: number, sampler?: WorldEnvSampler, headingRad?: number): void {
    this.worldX = worldX;
    this.worldZ = worldZ;
    if (headingRad !== undefined) this.headingRad = headingRad;
    if (sampler) {
      const l1 = sampler.sampleLayer1(worldX, worldZ);
      this.groundY = l1 ? Math.max(0, l1.height) : 0;
    }
    this.aglM = Math.max(5.5, aglM);
    this.worldY = this.groundY + this.aglM;
    this.smoothRollRad = 0;
    this.rollRad = 0;
    this.pitchRad = aglM > 90 ? -0.26 : -0.11;
    this.smoothPitchRad = this.pitchRad;
  }

  jumpToProvince(provinceId: ProvinceId, sampler?: WorldEnvSampler, aglM?: number): ProvinceAnchor {
    const anchors = this.getProvinceAnchors();
    const anchor = anchors[provinceId];
    const targetAgl = aglM ?? (this.altitudeBias > 0.65 ? 185 : 22);
    this.jumpTo(anchor.x, anchor.z, targetAgl, sampler, anchor.headingRad);
    this.currentProvince = provinceId;
    return anchor;
  }

  /** Advance flight trajectory, lookahead potential field, and obstacle clearance by `dtS`. */
  step(dtS: number, sampler: WorldEnvSampler): FlightTelemetry {
    const dt = Math.max(0.001, Math.min(0.1, dtS));
    this.timeS += dt;

    const l1Here = sampler.sampleLayer1(this.worldX, this.worldZ);
    const macroHere = sampler.sampleMacro(this.worldX, this.worldZ);
    const hereH = Math.max(0, l1Here ? Math.max(l1Here.height, l1Here.waterY) : macroHere.baseElevationM);
    this.groundY = hereH;

    const provHere = dominantProvince({
      tempC: macroHere.tempC,
      precip: macroHere.precipitation,
      continentalness: macroHere.continentalness,
      insolation: l1Here?.insolation ?? 0.5,
      saltSpray: macroHere.saltSpray,
      lithology: macroHere.lithology,
    });
    this.currentProvince = provHere.id;

    // Manual takeover vs 3.5 s idle autopilot re-blend
    const manualActive =
      Boolean(this.manualInput.active) ||
      Math.abs(this.manualInput.yawRate ?? 0) > 1e-3 ||
      Math.abs(this.manualInput.pitchRate ?? 0) > 1e-3 ||
      Math.abs(this.manualInput.forwardDelta ?? 0) > 1e-3 ||
      Math.abs(this.manualInput.verticalDelta ?? 0) > 1e-3;

    if (manualActive) {
      this.manualInactiveS = 0;
      this.autopilotWeight = Math.max(0, this.autopilotWeight - dt * 5.0);
    } else if (this.autopilotEnabled) {
      this.manualInactiveS += dt;
      if (this.manualInactiveS >= 3.5) {
        this.autopilotWeight = Math.min(1, this.autopilotWeight + dt * 0.9);
      }
    } else {
      this.autopilotWeight = 0;
    }

    // 7-ray multi-horizon potential-field probes (500 m, 1,200 m, 2,400 m) across ±55 deg
    const fanDeg = [-55, -34, -16, 0, 16, 34, 55];
    let bestHeading = this.headingRad;
    let bestScore = -Infinity;
    let desiredAgl = 28;

    for (const deg of fanDeg) {
      const a = this.headingRad + (deg * Math.PI) / 180;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      let score = -Math.abs(deg) * 0.008; // gentle forward momentum preference

      for (const [dist, wDist] of [
        [500, 0.45],
        [1200, 0.35],
        [2400, 0.2],
      ] as const) {
        const px = this.worldX + dx * dist;
        const pz = this.worldZ + dz * dist;
        const pl1 = sampler.sampleLayer1(px, pz);
        const pm = sampler.sampleMacro(px, pz);
        const ph = pl1 ? pl1.height : pm.baseElevationM;

        const riverScore = pl1 ? smoothstep(140, 8, pl1.riverDist) * 1.35 : 0;
        const reliefScore = pl1 ? smoothstep(4, 28, pl1.slopeDeg) * 0.9 + smoothstep(15, 160, ph) * 0.45 : smoothstep(0.25, 0.85, pm.uplift);
        const coastScore = Math.exp(-Math.pow((pm.continentalness - 0.3) / 0.14, 2)) * 0.85;
        const oceanPenalty = ph < -0.5 ? -1.8 : 0;
        const pAhead = dominantProvince({
          tempC: pm.tempC,
          precip: pm.precipitation,
          continentalness: pm.continentalness,
          insolation: pl1?.insolation ?? 0.5,
          saltSpray: pm.saltSpray,
          lithology: pm.lithology,
        }).id;
        const ecotoneBonus = pAhead !== this.currentProvince ? 0.65 : 0;

        score += (riverScore + reliefScore + coastScore + oceanPenalty + ecotoneBonus) * wDist;
      }

      if (score > bestScore) {
        bestScore = score;
        bestHeading = a;
      }
    }

    // Dynamic altitude wave: swoop between 12 m river/canopy skim and 190 m ridge vistas
    const swoopCycle = 0.5 + 0.5 * Math.sin(this.timeS * 0.085 - 0.4);
    const dynamicAgl = 14 + 178 * Math.pow(clamp01(this.altitudeBias * 0.8 + swoopCycle * (1 - Math.abs(this.altitudeBias - 0.5) * 1.6)), 1.25);
    const autoAgl = this.altitudeBias < 0.15 ? 10 + 10 * this.altitudeBias * 6 : this.altitudeBias > 0.85 ? 175 + 45 * (this.altitudeBias - 0.85) : dynamicAgl;
    desiredAgl = autoAgl;

    // Lookahead 120 m terrain + estimated canopy clearance cone (>= 5 m AGL safety floor)
    const fwdX = Math.sin(this.headingRad);
    const fwdZ = Math.cos(this.headingRad);
    let maxLookaheadCeiling = hereH + 14;
    for (const dCheck of [24, 56, 92, 128]) {
      const lx = this.worldX + fwdX * dCheck;
      const lz = this.worldZ + fwdZ * dCheck;
      const l1A = sampler.sampleLayer1(lx, lz);
      const groundA = l1A ? Math.max(0, Math.max(l1A.height, l1A.waterY)) : hereH;
      const estCanopyA = l1A && l1A.soilDepth > 0.25 && groundA > 1 ? 16 : 0;
      if (groundA + estCanopyA > maxLookaheadCeiling) maxLookaheadCeiling = groundA + estCanopyA;
    }

    // Compute shortest wrapped yaw delta & spring-damped banking
    let yawDiff = bestHeading - this.headingRad;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    const autoYawRate = Math.max(-0.28, Math.min(0.28, yawDiff * 0.72));
    const yawRate = autoYawRate * this.autopilotWeight + (this.manualInput.yawRate ?? 0);
    this.headingRad += yawRate * dt;

    // Target roll proportional to yaw turn rate, clamped <= 18 deg (~0.314 rad)
    const maxBankRad = (18 * Math.PI) / 180;
    const rawTargetRoll = Math.max(-maxBankRad, Math.min(maxBankRad, -yawRate * 0.95));
    this.smoothRollRad += (rawTargetRoll - this.smoothRollRad) * Math.min(1, dt * 2.8);
    this.rollRad = this.smoothRollRad;

    // Cruise speed modulation
    const targetSpd = Math.max(8, Math.min(80, this.targetSpeedMps + (this.manualInput.forwardDelta ?? 0) * 24));
    this.speedMps += (targetSpd - this.speedMps) * Math.min(1, dt * 2.4);

    // Advance horizontal position
    const moveX = Math.sin(this.headingRad) * this.speedMps * dt;
    const moveZ = Math.cos(this.headingRad) * this.speedMps * dt;
    this.worldX += moveX;
    this.worldZ += moveZ;
    this.distanceFlownM += Math.hypot(moveX, moveZ);

    // Re-sample ground directly at updated XZ for vertical ceiling enforcement
    const l1New = sampler.sampleLayer1(this.worldX, this.worldZ);
    const groundNew = Math.max(0, l1New ? Math.max(l1New.height, l1New.waterY) : macroHere.baseElevationM);
    this.groundY = groundNew;

    const safeFloorY = Math.max(groundNew + 5.5, maxLookaheadCeiling - 10 + 5.5);
    const targetAutoY = Math.max(safeFloorY, groundNew + desiredAgl);

    if (this.autopilotWeight > 0.05) {
      const climbVel = (targetAutoY - this.worldY) * 0.85;
      this.worldY += climbVel * this.autopilotWeight * dt;
    }
    this.worldY += (this.manualInput.verticalDelta ?? 0) * dt;
    this.worldY += Math.sin(this.pitchRad) * this.speedMps * (1 - this.autopilotWeight) * dt;

    // Hard >= 5 m AGL clearance clamp regardless of manual or autopilot state
    if (this.worldY < groundNew + 5.0) {
      this.worldY = groundNew + 5.0;
    }
    this.aglM = this.worldY - groundNew;

    // Compute scenic pitch angle tilted subtly toward terrain horizon
    const autoPitch = Math.max(-0.34, Math.min(0.24, -0.06 - smoothstep(25, 180, this.aglM) * 0.14 + Math.atan2(targetAutoY - this.worldY, 160) * 0.55));
    const targetPitch = autoPitch * this.autopilotWeight + (this.pitchRad + (this.manualInput.pitchRate ?? 0) * dt) * (1 - this.autopilotWeight);
    this.smoothPitchRad += (targetPitch - this.smoothPitchRad) * Math.min(1, dt * 3.2);
    this.pitchRad = this.smoothPitchRad;

    return this.getTelemetry();
  }

  /** Sync Three.js camera transform using current quantized `FloatingOrigin`. */
  applyToCamera(camera: THREE.PerspectiveCamera, origin: FloatingOrigin): void {
    const [lx, lz] = origin.worldToLocal(this.worldX, this.worldZ);
    camera.position.set(lx, this.worldY, lz);
    // In Three.js default camera (-Z local forward): rotation.order = "YXZ", yaw = heading + PI makes forward = (+sin(h), *, +cos(h))
    camera.rotation.order = "YXZ";
    camera.rotation.y = this.headingRad + Math.PI;
    camera.rotation.x = this.pitchRad;
    camera.rotation.z = this.rollRad;
    camera.updateMatrixWorld();
  }

  getTelemetry(): FlightTelemetry {
    return {
      worldX: this.worldX,
      worldY: this.worldY,
      worldZ: this.worldZ,
      groundY: this.groundY,
      aglM: this.aglM,
      speedMps: this.speedMps,
      headingRad: this.headingRad,
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      autopilotWeight: this.autopilotWeight,
      autopilotEnabled: this.autopilotEnabled,
      distanceFlownM: this.distanceFlownM,
      provinceId: this.currentProvince,
    };
  }
}
