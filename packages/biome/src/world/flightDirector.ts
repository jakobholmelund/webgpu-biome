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
  private smoothYawRateRad = 0;
  private verticalVelMps = 0;
  private smoothCeilingY = 20;
  private smoothManualYaw = 0;
  private smoothManualPitch = 0;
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
    this.smoothCeilingY = this.groundY + 14;
    this.verticalVelMps = 0;
    this.smoothYawRateRad = 0;
    this.smoothManualYaw = 0;
    this.smoothManualPitch = 0;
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

    // 11-ray continuous softmax circular-mean potential field (eliminates hard argmax heading snaps)
    const fanDeg = [-55, -44, -33, -22, -11, 0, 11, 22, 33, 44, 55];
    const rayAngles: number[] = [];
    const rayScores: number[] = [];
    let maxScore = -Infinity;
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

        const riverScore = pl1 ? smoothstep(140, 8, pl1.riverDist) * 0.95 : 0;
        const reliefScore = smoothstep(0.20, 0.85, pm.uplift) * 0.75 + smoothstep(12, 165, ph) * 0.45;
        const coastScore = Math.exp(-Math.pow((pm.continentalness - 0.30) / 0.14, 2)) * 0.80;
        const oceanPenalty = -1.8 * smoothstep(2.0, -4.5, ph);
        const gradientBonus = Math.min(
          0.55,
          Math.hypot((pm.tempC - macroHere.tempC) * 0.06, (pm.precipitation - macroHere.precipitation) * 1.1),
        );

        score += (riverScore + reliefScore + coastScore + oceanPenalty + gradientBonus) * wDist;
      }

      rayAngles.push(a);
      rayScores.push(score);
      if (score > maxScore) maxScore = score;
    }

    let sumSin = 0;
    let sumCos = 0;
    for (let i = 0; i < rayAngles.length; i++) {
      const w = Math.exp((rayScores[i] - maxScore) * 2.0);
      sumSin += Math.sin(rayAngles[i]) * w;
      sumCos += Math.cos(rayAngles[i]) * w;
    }
    const bestHeading = sumSin * sumSin + sumCos * sumCos > 1e-12 ? Math.atan2(sumSin, sumCos) : this.headingRad;

    // Dynamic altitude wave: swoop between 14 m river/canopy skim and 192 m ridge vistas
    const swoopCycle = 0.5 + 0.5 * Math.sin(this.timeS * 0.085 - 0.4);
    const dynamicAgl = 14 + 178 * Math.pow(clamp01(this.altitudeBias * 0.8 + swoopCycle * (1 - Math.abs(this.altitudeBias - 0.5) * 1.6)), 1.25);
    const autoAgl = this.altitudeBias < 0.15 ? 10 + 10 * this.altitudeBias * 6 : this.altitudeBias > 0.85 ? 175 + 45 * (this.altitudeBias - 0.85) : dynamicAgl;
    desiredAgl = autoAgl;

    // 8-point C1 horizon terrain + canopy envelope (>= 5 m AGL safety floor without 4 m bobbing)
    const fwdX = Math.sin(this.headingRad);
    const fwdZ = Math.cos(this.headingRad);
    let rawLookaheadCeiling = hereH + 14;
    for (const dCheck of [16, 36, 60, 88, 120, 156, 196, 240]) {
      const lx = this.worldX + fwdX * dCheck;
      const lz = this.worldZ + fwdZ * dCheck;
      const l1A = sampler.sampleLayer1(lx, lz);
      const groundA = l1A ? Math.max(0, Math.max(l1A.height, l1A.waterY)) : hereH;
      const estCanopyA = l1A ? smoothstep(0.14, 0.42, l1A.soilDepth) * smoothstep(0.5, 4.0, groundA) * 16 : 0;
      const horizonReq = groundA + estCanopyA * (1 - dCheck / 320);
      if (horizonReq > rawLookaheadCeiling) rawLookaheadCeiling = horizonReq;
    }
    const ceilAlpha = 1 - Math.exp(-dt * (rawLookaheadCeiling > this.smoothCeilingY ? 2.6 : 0.75));
    this.smoothCeilingY += (rawLookaheadCeiling - this.smoothCeilingY) * ceilAlpha;

    // Compute shortest wrapped yaw delta & 2nd-order critically damped yaw/roll
    let yawDiff = bestHeading - this.headingRad;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    const desiredYawRate = Math.max(-0.22, Math.min(0.22, yawDiff * 0.42));
    this.smoothYawRateRad += (desiredYawRate - this.smoothYawRateRad) * (1 - Math.exp(-dt * 1.85));
    this.smoothManualYaw += ((this.manualInput.yawRate ?? 0) - this.smoothManualYaw) * (1 - Math.exp(-dt * 14));
    this.smoothManualPitch += ((this.manualInput.pitchRate ?? 0) - this.smoothManualPitch) * (1 - Math.exp(-dt * 14));
    const yawRate = this.smoothYawRateRad * this.autopilotWeight + this.smoothManualYaw;
    this.headingRad += yawRate * dt;

    // Target roll proportional to damped yaw turn rate, clamped <= 18 deg (~0.314 rad)
    const maxBankRad = (18 * Math.PI) / 180;
    const rawTargetRoll = Math.max(-maxBankRad, Math.min(maxBankRad, -yawRate * 0.85));
    this.smoothRollRad += (rawTargetRoll - this.smoothRollRad) * (1 - Math.exp(-dt * 2.0));
    this.rollRad = this.smoothRollRad;

    // Cruise speed modulation
    const targetSpd = Math.max(8, Math.min(80, this.targetSpeedMps + (this.manualInput.forwardDelta ?? 0) * 24));
    this.speedMps += (targetSpd - this.speedMps) * (1 - Math.exp(-dt * 2.4));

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

    const rawTargetAutoY = Math.max(groundNew + 5.8, this.smoothCeilingY - 8.5 + 5.8, this.smoothCeilingY - 12 + desiredAgl);
    const omega = 1.35;
    const accelY = omega * omega * (rawTargetAutoY - this.worldY) - 2.0 * omega * this.verticalVelMps;
    this.verticalVelMps = Math.max(-24, Math.min(26, this.verticalVelMps + accelY * dt));

    if (this.autopilotWeight > 0.01) {
      this.worldY += this.verticalVelMps * this.autopilotWeight * dt;
    }
    this.worldY += (this.manualInput.verticalDelta ?? 0) * dt;
    this.worldY += Math.sin(this.pitchRad) * this.speedMps * (1 - this.autopilotWeight) * dt;

    // Soft-cushion floor + hard >= 5.05 m AGL clearance clamp regardless of manual or autopilot state
    if (this.worldY < groundNew + 6.8) {
      this.verticalVelMps = Math.max(this.verticalVelMps, (groundNew + 6.8 - this.worldY) * 3.0);
    }
    if (this.worldY < groundNew + 5.05) {
      this.worldY = groundNew + 5.05;
      this.verticalVelMps = Math.max(0, this.verticalVelMps);
    }
    this.aglM = this.worldY - groundNew;

    // Velocity-aligned scenic pitch angle (zero yank on 4 m terrain micro-bumps)
    const flightPathAngle = Math.atan2(this.verticalVelMps, Math.max(10, this.speedMps));
    const autoPitch = Math.max(
      -0.32,
      Math.min(0.22, -0.065 - smoothstep(25, 180, this.aglM) * 0.135 + flightPathAngle * 0.55),
    );
    const targetPitch = autoPitch * this.autopilotWeight + (this.pitchRad + this.smoothManualPitch * dt) * (1 - this.autopilotWeight);
    this.smoothPitchRad += (targetPitch - this.smoothPitchRad) * (1 - Math.exp(-dt * 2.4));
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
