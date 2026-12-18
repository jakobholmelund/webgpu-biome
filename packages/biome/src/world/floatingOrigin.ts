// Quantized floating origin keeping f32 render-space geometry, shadow texels, and particles
// strictly within +/- 384 m of the camera over hundreds of kilometers of seamless flight.

export const FLOATING_ORIGIN_STEP_M = 256; // exact multiple of 64 m CBT, 4 m Layer 1 texels, 0.5 m grass
export const FLOATING_ORIGIN_THRESHOLD_M = 384;

export interface OriginShiftEvent {
  shifted: boolean;
  deltaX: number;
  deltaZ: number;
  worldOriginX: number;
  worldOriginZ: number;
  recenterCount: number;
}

export class FloatingOrigin {
  private _worldOriginX: number;
  private _worldOriginZ: number;
  private _recenterCount = 0;
  readonly stepM: number;
  readonly thresholdM: number;

  constructor(
    initialWorldX = 0,
    initialWorldZ = 0,
    stepM = FLOATING_ORIGIN_STEP_M,
    thresholdM = FLOATING_ORIGIN_THRESHOLD_M,
  ) {
    this.stepM = Math.max(64, stepM);
    this.thresholdM = Math.max(this.stepM, thresholdM);
    this._worldOriginX = Math.round(initialWorldX / this.stepM) * this.stepM;
    this._worldOriginZ = Math.round(initialWorldZ / this.stepM) * this.stepM;
  }

  get worldOriginX(): number {
    return this._worldOriginX;
  }

  get worldOriginZ(): number {
    return this._worldOriginZ;
  }

  get recenterCount(): number {
    return this._recenterCount;
  }

  /** Recenter quantized world origin whenever camera local coords exceed `thresholdM`. */
  recenterIfNeeded(worldCamX: number, worldCamZ: number): OriginShiftEvent {
    const lx = worldCamX - this._worldOriginX;
    const lz = worldCamZ - this._worldOriginZ;
    if (Math.abs(lx) <= this.thresholdM && Math.abs(lz) <= this.thresholdM) {
      return {
        shifted: false,
        deltaX: 0,
        deltaZ: 0,
        worldOriginX: this._worldOriginX,
        worldOriginZ: this._worldOriginZ,
        recenterCount: this._recenterCount,
      };
    }

    const nextOriginX = Math.round(worldCamX / this.stepM) * this.stepM;
    const nextOriginZ = Math.round(worldCamZ / this.stepM) * this.stepM;
    const deltaX = nextOriginX - this._worldOriginX;
    const deltaZ = nextOriginZ - this._worldOriginZ;
    if (deltaX === 0 && deltaZ === 0) {
      return {
        shifted: false,
        deltaX: 0,
        deltaZ: 0,
        worldOriginX: this._worldOriginX,
        worldOriginZ: this._worldOriginZ,
        recenterCount: this._recenterCount,
      };
    }

    this._worldOriginX = nextOriginX;
    this._worldOriginZ = nextOriginZ;
    this._recenterCount++;
    return {
      shifted: true,
      deltaX,
      deltaZ,
      worldOriginX: nextOriginX,
      worldOriginZ: nextOriginZ,
      recenterCount: this._recenterCount,
    };
  }

  /** Convert f64 world coordinates to camera-near f32 render coordinates. */
  worldToLocalX(wx: number): number {
    return wx - this._worldOriginX;
  }

  worldToLocalZ(wz: number): number {
    return wz - this._worldOriginZ;
  }

  worldToLocal(wx: number, wz: number): [number, number] {
    return [wx - this._worldOriginX, wz - this._worldOriginZ];
  }

  localToWorld(lx: number, lz: number): [number, number] {
    return [lx + this._worldOriginX, lz + this._worldOriginZ];
  }
}
