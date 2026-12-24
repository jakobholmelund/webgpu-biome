// Phase 6: Potential-field lookahead autopilot ("Flight Director") + zero-jolt manual takeover.
// Reads Layer 0/1/2 fields ahead across 500 m / 1,200 m / 2,400 m probes to seek rivers,
// ridges, coastlines, and province ecotones while strictly enforcing >= 5 m AGL clearance.

import * as THREE from "three/webgpu";
import { clamp01, smoothstep } from "./noise.ts";
import { type MacroWorldConfig } from "./macro.ts";
import {
  PROVINCE_IDS,
  PROVINCES,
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

export type FlightObstacleQuery = (
  wx: number,
  wz: number,
  wy: number,
  fwdX: number,
  fwdZ: number,
) => { steerYaw: number; liftY: number };

export class FlightDirector {
  worldX: number;
  worldY: number;
  worldZ: number;
  headingRad: number; // clockwise in XZ from +Z: forward = (sin(h), *, cos(h))
  pitchRad: number;
  rollRad: number;
  speedMps: number;
  altitudeBias: number; // 0 = intimate skim (7-11 m), 0.42 = wingsuit swoop (9-32 m), 1 = ridge vista (38-48 m)
  autopilotEnabled = true;

  private autopilotWeight = 1;
  private targetSpeedMps = 28;
  private distanceFlownM = 0;
  private groundY = 12;
  private aglM = 18;
  private timeS = 0;
  private currentProvince: ProvinceId = PROVINCE_IDS[0];
  private smoothRollRad = 0;
  private smoothPitchRad = 0;
  private smoothYawRateRad = 0;
  private verticalVelMps = 0;
  private smoothCeilingY = -1e9;
  private poseInitialized = false;
  private smoothManualYaw = 0;
  private smoothManualPitch = 0;
  private smoothAvoidYaw = 0;
  private smoothAvoidLift = 0;
  private provinceAnchors: Record<ProvinceId, ProvinceAnchor> | null = null;
  private manualInput: FlightManualInput = {};
  private obstacleQuery: FlightObstacleQuery | null = null;
  private readonly config: MacroWorldConfig;

  constructor(
    config: MacroWorldConfig,
    opts: { startX?: number; startZ?: number; startAglM?: number; speedMps?: number; altitudeBias?: number } = {},
  ) {
    this.config = config;
    this.worldX = opts.startX ?? 120;
    this.worldZ = opts.startZ ?? 120;
    this.aglM = Math.max(6, Math.min(54, opts.startAglM ?? 18));
    this.worldY = this.aglM + 10;
    this.headingRad = 0.45;
    this.pitchRad = -0.075;
    this.rollRad = 0;
    this.speedMps = opts.speedMps ?? 28;
    this.targetSpeedMps = this.speedMps;
    this.altitudeBias = clamp01(opts.altitudeBias ?? 0.42);
  }

  setObstacleQuery(fn: FlightObstacleQuery | null): void {
    this.obstacleQuery = fn;
  }

  setSpeed(mps: number): void {
    this.targetSpeedMps = Math.max(8, Math.min(80, Number.isFinite(mps) ? mps : 28));
  }

  getTargetSpeed(): number {
    return this.targetSpeedMps;
  }

  setAltitudeBias(bias: number): void {
    this.altitudeBias = clamp01(bias);
  }

  setAutopilot(enabled: boolean): void {
    this.autopilotEnabled = enabled;
    if (!enabled) this.autopilotWeight = 0;
  }

  /** Apply direct angle-space mouse-look delta (disengages autopilot persistently without velocity spikes). */
  applyLookDelta(yawDeltaRad: number, pitchDeltaRad: number): void {
    if (Math.abs(yawDeltaRad) < 1e-6 && Math.abs(pitchDeltaRad) < 1e-6) return;
    this.autopilotEnabled = false;
    this.autopilotWeight = Math.max(0, this.autopilotWeight - 0.5);
    this.headingRad += yawDeltaRad;
    this.pitchRad = Math.max(-0.55, Math.min(0.45, this.pitchRad + pitchDeltaRad));
    this.smoothPitchRad = this.pitchRad;
  }

  setManualInput(input: FlightManualInput): void {
    this.manualInput = input;
    const activeSteering =
      Boolean(input.active) ||
      Math.abs(input.yawRate ?? 0) > 1e-3 ||
      Math.abs(input.pitchRate ?? 0) > 1e-3 ||
      Math.abs(input.verticalDelta ?? 0) > 1e-3;
    if (activeSteering) {
      this.autopilotEnabled = false;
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
    this.poseInitialized = true;
    this.smoothCeilingY = this.groundY + 14;
    this.verticalVelMps = 0;
    this.smoothYawRateRad = 0;
    this.smoothManualYaw = 0;
    this.smoothManualPitch = 0;
    this.smoothAvoidYaw = 0;
    this.smoothAvoidLift = 0;
    this.smoothRollRad = 0;
    this.rollRad = 0;
    this.pitchRad = aglM > 32 ? -0.105 : -0.068;
    this.smoothPitchRad = this.pitchRad;
  }

  jumpToProvince(provinceId: ProvinceId, sampler?: WorldEnvSampler, aglM?: number): ProvinceAnchor {
    const anchors = this.getProvinceAnchors();
    const anchor = anchors[provinceId];
    const targetAgl = aglM ?? (this.altitudeBias > 0.65 ? 38 : 12);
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
    if (!this.poseInitialized) {
      this.poseInitialized = true;
      this.worldY = hereH + this.aglM;
      this.smoothCeilingY = hereH + Math.max(12, this.aglM);
    }
    if (this.smoothCeilingY < -1e6) this.smoothCeilingY = hereH + 12;

    const provHere = dominantProvince({
      tempC: macroHere.tempC,
      precip: macroHere.precipitation,
      continentalness: macroHere.continentalness,
      insolation: l1Here?.insolation ?? 0.5,
      saltSpray: macroHere.saltSpray,
      lithology: macroHere.lithology,
    });
    this.currentProvince = provHere.id;

    // Persistent manual mode: any manual steering switches autopilot off until explicitly re-enabled.
    const manualSteering =
      Boolean(this.manualInput.active) ||
      Math.abs(this.manualInput.yawRate ?? 0) > 1e-3 ||
      Math.abs(this.manualInput.pitchRate ?? 0) > 1e-3 ||
      Math.abs(this.manualInput.verticalDelta ?? 0) > 1e-3;

    if (manualSteering) {
      this.autopilotEnabled = false;
      this.autopilotWeight = Math.max(0, this.autopilotWeight - dt * 6.0);
    } else if (this.autopilotEnabled) {
      this.autopilotWeight = Math.min(1, this.autopilotWeight + dt * 1.6);
    } else {
      this.autopilotWeight = Math.max(0, this.autopilotWeight - dt * 6.0);
    }

    // 11-ray corridor-threading lookahead (48 / 120 / 280 / 680 m + 1500 m vista alignment)
    const fanDeg = [-55, -44, -33, -22, -11, 0, 11, 22, 33, 44, 55];
    const rayAngles: number[] = [];
    const rayScores: number[] = [];
    let maxScore = -Infinity;

    for (const deg of fanDeg) {
      const a = this.headingRad + (deg * Math.PI) / 180;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      let score = -Math.abs(deg) * 0.0085;

      for (const [dist, wDist] of [
        [48, 0.24],
        [120, 0.28],
        [280, 0.24],
        [680, 0.16],
        [1500, 0.08],
      ] as const) {
        const px = this.worldX + dx * dist;
        const pz = this.worldZ + dz * dist;
        const pl1 = sampler.sampleLayer1(px, pz);
        const pm = sampler.sampleMacro(px, pz);
        const ph = pl1 ? pl1.height : pm.baseElevationM;

        const riverScore = pl1 ? smoothstep(110, 6, pl1.riverDist) * 1.65 : 0;
        const coastScore = Math.exp(-Math.pow((pm.continentalness - 0.30) / 0.14, 2)) * 0.65;
        const vistaScore = dist >= 680 ? smoothstep(0.22, 0.85, pm.uplift) * 0.72 + smoothstep(30, 180, ph) * 0.40 : 0;
        const blockingCliffPenalty = dist <= 280 ? -2.2 * smoothstep(this.worldY + 4, this.worldY + 26, ph) : 0;
        const oceanPenalty = -1.6 * smoothstep(1.5, -4.5, ph);
        const gradientBonus = Math.min(
          0.45,
          Math.hypot((pm.tempC - macroHere.tempC) * 0.05, (pm.precipitation - macroHere.precipitation) * 0.9),
        );

        score += (riverScore + coastScore + vistaScore + blockingCliffPenalty + oceanPenalty + gradientBonus) * wDist;
      }

      rayAngles.push(a);
      rayScores.push(score);
      if (score > maxScore) maxScore = score;
    }

    let sumSin = 0;
    let sumCos = 0;
    for (let i = 0; i < rayAngles.length; i++) {
      const w = Math.exp((rayScores[i] - maxScore) * 2.1);
      sumSin += Math.sin(rayAngles[i]) * w;
      sumCos += Math.cos(rayAngles[i]) * w;
    }
    const bestHeading = sumSin * sumSin + sumCos * sumCos > 1e-12 ? Math.atan2(sumSin, sumCos) : this.headingRad;

    // Intimate low-altitude wingsuit envelope: 6..48 m AGL (hard autopilot ceiling <= 54 m AGL)
    const swoopCycle = 0.5 + 0.5 * Math.sin(this.timeS * 0.12 - 0.4);
    const autoAgl =
      this.altitudeBias <= 0.15
        ? 7.5 + (this.altitudeBias / 0.15) * 3.5
        : this.altitudeBias >= 0.85
          ? 38 + ((this.altitudeBias - 0.85) / 0.15) * 10
          : 9 + (23 + 16 * this.altitudeBias) * (this.altitudeBias * 0.62 + swoopCycle * 0.38);
    const desiredAgl = Math.max(6.5, Math.min(48, autoAgl));

    // Lateral canyon-wall repulsion + 3D tree-crown/trunk obstacle avoidance along forward vector
    const fwdX = Math.sin(this.headingRad);
    const fwdZ = Math.cos(this.headingRad);
    const rightX = fwdZ;
    const rightZ = -fwdX;
    let rawAvoidYaw = 0;
    let rawAvoidLift = 0;
    const lLeft = sampler.sampleLayer1(this.worldX - rightX * 16 + fwdX * 26, this.worldZ - rightZ * 16 + fwdZ * 26);
    const lRight = sampler.sampleLayer1(this.worldX + rightX * 16 + fwdX * 26, this.worldZ + rightZ * 16 + fwdZ * 26);
    if (lLeft && lRight) {
      const leftWall = Math.max(0, lLeft.height - (this.worldY - 2));
      const rightWall = Math.max(0, lRight.height - (this.worldY - 2));
      rawAvoidYaw += Math.max(-0.45, Math.min(0.45, (rightWall - leftWall) * 0.045));
    }
    if (this.obstacleQuery) {
      const obs = this.obstacleQuery(this.worldX, this.worldZ, this.worldY, fwdX, fwdZ);
      rawAvoidYaw += Math.max(-0.65, Math.min(0.65, obs.steerYaw));
      rawAvoidLift = Math.max(0, Math.min(18, obs.liftY));
    }
    this.smoothAvoidYaw += (rawAvoidYaw - this.smoothAvoidYaw) * (1 - Math.exp(-dt * 4.5));
    this.smoothAvoidLift += (rawAvoidLift - this.smoothAvoidLift) * (1 - Math.exp(-dt * 3.5));

    // 6-point C1 horizon terrain + canopy envelope (>= 5 m AGL clearance without vertical bobbing)
    const canopyScale = PROVINCES[provHere.id].canopyCoverScale;
    const estTreeH = canopyScale > 0.55 ? 23.0 : canopyScale > 0.35 ? 14.0 : 6.0;
    let rawLookaheadCeiling = hereH + 9;
    for (const dCheck of [14, 30, 52, 80, 118, 160]) {
      const lx = this.worldX + fwdX * dCheck;
      const lz = this.worldZ + fwdZ * dCheck;
      const l1A = sampler.sampleLayer1(lx, lz);
      const groundA = l1A ? Math.max(0, Math.max(l1A.height, l1A.waterY)) : hereH;
      const openRiver = l1A ? 1 - smoothstep(10, 34, l1A.riverDist) : 0;
      const estCanopyA = l1A
        ? smoothstep(0.16, 0.44, l1A.soilDepth) *
          smoothstep(0.5, 4.0, groundA) *
          estTreeH *
          (1 - 0.78 * openRiver)
        : 0;
      const horizonReq = groundA + estCanopyA * (1 - dCheck / 240);
      if (horizonReq > rawLookaheadCeiling) rawLookaheadCeiling = horizonReq;
    }
    const ceilAlpha = 1 - Math.exp(-dt * (rawLookaheadCeiling > this.smoothCeilingY ? 2.4 : 0.85));
    this.smoothCeilingY += (rawLookaheadCeiling - this.smoothCeilingY) * ceilAlpha;

    // Compute shortest wrapped yaw delta & 2nd-order critically damped yaw/roll
    let yawDiff = bestHeading - this.headingRad;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    const desiredYawRate = Math.max(-0.26, Math.min(0.26, yawDiff * 0.44 + this.smoothAvoidYaw));
    this.smoothYawRateRad += (desiredYawRate - this.smoothYawRateRad) * (1 - Math.exp(-dt * 2.1));
    this.smoothManualYaw += ((this.manualInput.yawRate ?? 0) - this.smoothManualYaw) * (1 - Math.exp(-dt * 14));
    this.smoothManualPitch += ((this.manualInput.pitchRate ?? 0) - this.smoothManualPitch) * (1 - Math.exp(-dt * 14));
    const yawRate = this.smoothYawRateRad * this.autopilotWeight + this.smoothManualYaw;
    this.headingRad += yawRate * dt;

    // Target roll proportional to damped yaw turn rate, clamped <= 18 deg (~0.314 rad)
    const maxBankRad = (18 * Math.PI) / 180;
    const rawTargetRoll = Math.max(-maxBankRad, Math.min(maxBankRad, -yawRate * 0.85));
    this.smoothRollRad += (rawTargetRoll - this.smoothRollRad) * (1 - Math.exp(-dt * 2.2));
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

    const l1Fwd18 = sampler.sampleLayer1(this.worldX + fwdX * 18, this.worldZ + fwdZ * 18);
    const groundFwd18 = Math.max(0, l1Fwd18 ? Math.max(l1Fwd18.height, l1Fwd18.waterY) : groundNew);
    const slopeVyReq = Math.max(-10, Math.min(18, ((groundFwd18 - groundNew) / 18) * this.speedMps));

    const lookaheadLiftY = this.smoothCeilingY - 9.0 + Math.min(18.0, desiredAgl * 0.72);
    const rawTargetAutoY = Math.min(
      groundNew + 48.5,
      Math.max(groundNew + 7.6, groundNew + desiredAgl, lookaheadLiftY) + this.smoothAvoidLift,
    );
    const omega = 1.45;
    const targetVy = slopeVyReq > 0 && this.worldY < groundNew + 26 ? slopeVyReq * 0.75 : 0;
    let accelY = omega * omega * (rawTargetAutoY - this.worldY) + 2.0 * omega * (targetVy - this.verticalVelMps);
    if (this.worldY < groundNew + 8.5) {
      accelY += (groundNew + 8.5 - this.worldY) * 12.0;
    }
    if (this.worldY > groundNew + 46.5) {
      accelY -= (this.worldY - (groundNew + 46.5)) * 10.0;
    }
    accelY = Math.max(-24, Math.min(24, accelY));
    this.verticalVelMps = Math.max(-18, Math.min(20, this.verticalVelMps + accelY * dt));

    if (this.autopilotWeight > 0.01) {
      this.worldY += this.verticalVelMps * this.autopilotWeight * dt;
      if (this.worldY > groundNew + 54.8 && this.autopilotWeight > 0.5) {
        this.worldY = groundNew + 54.8;
        this.verticalVelMps = Math.min(0, this.verticalVelMps);
      }
    }
    this.worldY += (this.manualInput.verticalDelta ?? 0) * dt;
    this.worldY += Math.sin(this.pitchRad) * this.speedMps * (1 - this.autopilotWeight) * dt;

    if (this.worldY < groundNew + 5.05) {
      this.worldY = groundNew + 5.05;
      this.verticalVelMps = Math.max(0, this.verticalVelMps);
    }
    this.aglM = this.worldY - groundNew;

    // Shallow scenic horizon pitch (-2.5° .. -7.5°) so distant peaks, cliffs, and clouds fill upper frame
    const flightPathAngle = Math.atan2(this.verticalVelMps, Math.max(10, this.speedMps));
    const autoPitch = Math.max(
      -0.16,
      Math.min(0.14, -0.044 - smoothstep(10, 48, this.aglM) * 0.082 + flightPathAngle * 0.50),
    );
    const targetPitch = autoPitch * this.autopilotWeight + Math.max(-0.55, Math.min(0.45, this.pitchRad + this.smoothManualPitch * dt)) * (1 - this.autopilotWeight);
    this.smoothPitchRad += (targetPitch - this.smoothPitchRad) * (1 - Math.exp(-dt * 2.5));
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
