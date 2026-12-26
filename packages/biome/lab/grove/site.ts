import type { FloraSiteSample } from "webgpu-flora";

/**
 * What a plant is told of a spot it might stand on; the slope is worked out only if it asks. (A class, since there are some
 * hundred thousand spots to a place: an object with a getter of its own takes V8 many times as long to make.)
 */
export class PlantSite implements FloraSiteSample {
  readonly x: number; readonly z: number; readonly height: number;
  readonly moisture: number; readonly soilPh: number; readonly fertility: number; readonly exposure: number; readonly shelter: number; readonly litter: number; readonly coniferShare: number; readonly mycorrhiza: number;
  readonly #slopeAt: (x: number, z: number) => number;
  /** `slopeAt`: in degrees. */
  constructor(x: number, z: number, height: number, soil: Omit<FloraSiteSample, "x" | "z" | "height" | "slopeDeg">, slopeAt: (x: number, z: number) => number) {
    this.x = x; this.z = z; this.height = height;
    this.moisture = soil.moisture; this.soilPh = soil.soilPh; this.fertility = soil.fertility; this.exposure = soil.exposure;
    this.shelter = soil.shelter; this.litter = soil.litter; this.coniferShare = soil.coniferShare; this.mycorrhiza = soil.mycorrhiza;
    this.#slopeAt = slopeAt;
  }
  get slopeDeg(): number { return this.#slopeAt(this.x, this.z); }
}
