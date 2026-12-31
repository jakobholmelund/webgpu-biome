import type { CambiumDna } from "./dna.ts";
import type { SkyGrid } from "./sky.ts";

type Axes = { order: Uint8Array; parent: Int32Array; isCont: Uint8Array };
type Openings = Pick<SkyGrid, "sampleColonizationInto">;

/**
 * Per-seedling history, indexed by stable arena node IDs. The annual light
 * pass reduces live foliage up the tree. A second, parent-first pass gives
 * nested branch families a common direction and sets the next vigor split.
 * No new buds, random draws or post-growth displacement are involved.
 */
export class BoughGrowth {
  coordination: number;
  readonly share: Float32Array;
  private response: number;
  private readonly exposure = new Uint32Array(64);
  private shadeLimit: number;
  private compensation = 0;
  private patience: number;
  private reach: number;
  private family: Int32Array;
  private readonly leaf: Float64Array;
  private readonly light: Float32Array;
  private readonly peak: Float32Array;
  private debt: Float32Array;
  private leanYears: Uint8Array;
  private x: Float64Array;
  private y: Float64Array;
  private z: Float64Array;
  private dx: Float32Array;
  private dy: Float32Array;
  private dz: Float32Array;
  private readonly tmp = new Float64Array(4);

  static create(capacity: number, dna: CambiumDna): BoughGrowth | undefined {
    if (!(dna.boughCoordination || dna.shadeResponse)) return;
    return new BoughGrowth(capacity, dna);
  }

  /** Zero `[0..used)` so a pooled instance starts bit-identical to a freshly constructed one. */
  clearRange(used: number): void {
    this.exposure.fill(0);
    this.compensation = 0;
    if (used <= 0) return;
    this.share.fill(0, 0, used);
    this.leaf.fill(0, 0, used);
    this.light.fill(0, 0, used);
    this.peak.fill(0, 0, used);
    if (this.debt.length) {
      this.debt.fill(0, 0, used);
      this.leanYears.fill(0, 0, used);
    }
    if (this.family.length) {
      this.family.fill(0, 0, used);
      this.x.fill(0, 0, used);
      this.y.fill(0, 0, used);
      this.z.fill(0, 0, used);
      this.dx.fill(0, 0, used);
      this.dy.fill(0, 0, used);
      this.dz.fill(0, 0, used);
    }
  }

  /** Reconfigure a cleared pooled instance for `dna`. */
  reconfigure(capacity: number, dna: CambiumDna): void {
    this.coordination = dna.boughCoordination ?? 0;
    this.response = dna.shadeResponse ?? 0;
    this.shadeLimit = (0.70 - 0.28 * dna.shadeTolerance) * (0.60 + 0.40 * this.response);
    this.patience = 2.1 + 1.8 * dna.shadeTolerance + 1.5 * (1 - this.response);
    this.reach = Math.max(2.5 * dna.internodeLen, 0.06 * dna.matureHeight);
    if (this.response && this.debt.length < capacity) {
      this.debt = new Float32Array(capacity);
      this.leanYears = new Uint8Array(capacity);
    }
    if (this.coordination && this.family.length < capacity) {
      this.family = new Int32Array(capacity);
      this.x = new Float64Array(capacity);
      this.y = new Float64Array(capacity);
      this.z = new Float64Array(capacity);
      this.dx = new Float32Array(capacity);
      this.dy = new Float32Array(capacity);
      this.dz = new Float32Array(capacity);
    }
  }

  private constructor(n: number, dna: CambiumDna) {
    this.coordination = dna.boughCoordination ?? 0;
    this.response = dna.shadeResponse ?? 0;
    this.shadeLimit = (0.70 - 0.28 * dna.shadeTolerance) * (0.60 + 0.40 * this.response);
    this.patience = 2.1 + 1.8 * dna.shadeTolerance + 1.5 * (1 - this.response);
    this.reach = Math.max(2.5 * dna.internodeLen, 0.06 * dna.matureHeight);
    this.share = new Float32Array(n);
    this.leaf = new Float64Array(n);
    this.light = new Float32Array(n);
    this.peak = new Float32Array(n);
    this.debt = new Float32Array(this.response ? n : 0);
    this.leanYears = new Uint8Array(this.debt.length);
    const m = this.coordination ? n : 0;
    this.family = new Int32Array(m);
    this.x = new Float64Array(m);
    this.y = new Float64Array(m);
    this.z = new Float64Array(m);
    this.dx = new Float32Array(m);
    this.dy = new Float32Array(m);
    this.dz = new Float32Array(m);
  }

  start(i: number, x: number, y: number, z: number, sky: number, leaf: number): void {
    if (leaf) this.exposure[Math.min(63, Math.floor(64 * sky))]++;
    this.leaf[i] = leaf;
    this.light[i] = sky * leaf;
    this.peak[i] = leaf ? sky : 0;
    if (this.coordination) {
      this.x[i] = x * leaf;
      this.y[i] = y * leaf;
      this.z[i] = z * leaf;
    }
  }

  include(i: number, child: number): void {
    this.leaf[i] += this.leaf[child];
    this.light[i] += this.light[child];
    this.peak[i] = Math.max(this.peak[i], this.peak[child]);
    if (this.coordination) {
      this.x[i] += this.x[child];
      this.y[i] += this.y[child];
      this.z[i] += this.z[child];
    }
  }

  develop({ order, parent, isCont }: Axes, live: Int32Array, count: number, grid: Openings): void {
    // Grid transmittance varies with foliage density and voxel size. Use
    // exposed foliage (90th percentile) as a reference each season, with
    // an absolute floor so a completely overtopped tree still loses wood.
    let samples = 0;
    for (const n of this.exposure) samples += n;
    let bin = 63, brighter = 0;
    while (bin > 0 && brighter + this.exposure[bin] < samples * 0.1) {
      brighter += this.exposure[bin--];
    }
    this.exposure.fill(0);
    const exposed = Math.max(0.11, (bin + 0.5) / 64);
    this.compensation = exposed * this.shadeLimit;
    for (let k = 0; k < count; k++) {
      const i = live[k];
      this.share[i] = 1;
      if (!order[i]) continue;
      const leaves = this.leaf[i];
      const mean = leaves ? this.light[i] / leaves : 0;
      if (this.response && order[i] >= 2) {
        // Partly sunlit descendants can support a shaded collar. Count
        // equivalent years of light deficit and repay them in brighter years.
        const supply = 0.72 * mean + 0.28 * this.peak[i];
        const deficit = 1 - supply / this.compensation;
        this.debt[i] = Math.max(0, Math.min(this.patience + 1, this.debt[i] + Math.max(-1.5, deficit)));
        this.share[i] -= 0.65 * this.response * Math.min(1, this.debt[i] / this.patience);
      }
      if (!this.coordination) continue;
      const p = parent[i];
      const outer = p < 0 ? 0 : this.family[p];
      // Primary, secondary and tertiary laterals form nested groups. Fine
      // shoots keep their nearest group's signal, including at further forks.
      if (isCont[i] || order[i] > 3 || !leaves) {
        this.family[i] = outer;
        continue;
      }
      this.family[i] = i;
      this.x[i] /= leaves;
      this.y[i] /= leaves;
      this.z[i] /= leaves;
      const reach = this.reach * (1.6 - 0.3 * order[i]);
      grid.sampleColonizationInto(this.x[i], this.y[i], this.z[i], reach, this.tmp);
      const gap = this.tmp[3];
      // The shared grid accounts for other boughs and neighboring trees.
      // Blend last year's course with the parent's course and local openings.
      const inherit = outer ? 0.30 : 0;
      const local = (0.65 - inherit) * gap;
      this.dx[i] = 0.35 * this.dx[i] + inherit * this.dx[outer] + local * this.tmp[0];
      this.dy[i] = 0.35 * this.dy[i] + inherit * this.dy[outer] + local * this.tmp[1];
      this.dz[i] = 0.35 * this.dz[i] + inherit * this.dz[outer] + local * this.tmp[2];
      if (!outer) continue;
      // The difference from the parent's centroid points away from the
      // other daughters. It vanishes for an only child. Cap the response
      // at short range to avoid widening already separated boughs.
      const ax = this.x[i] - this.x[outer], ay = this.y[i] - this.y[outer], az = this.z[i] - this.z[outer];
      const separation = 0.34 * reach / (reach * reach + ax * ax + ay * ay + az * az);
      this.dx[i] += ax * separation;
      this.dy[i] += ay * separation;
      this.dz[i] += az * separation;
      this.share[i] *= 1 + this.coordination * (0.20 * (Math.min(1, mean / exposed) - 0.65) + 0.12 * (gap - 0.5));
    }
  }

  /** A soft pull towards the family's advancing front, bounded even on long limbs. */
  steer(from: number, x: number, y: number, z: number): Float64Array {
    const f = this.family[from];
    const out = this.tmp;
    if (!f) {
      out[0] = out[1] = out[2] = 0;
      return out;
    }
    const ax = this.x[f] - x, ay = this.y[f] - y, az = this.z[f] - z;
    const pull = 0.52 / Math.max(this.reach, Math.sqrt(ax * ax + ay * ay + az * az));
    const gain = 0.26 * this.coordination;
    out[0] = gain * (this.dx[f] + pull * ax);
    out[1] = gain * (0.48 * this.dy[f] + pull * ay);
    out[2] = gain * (this.dz[f] + pull * az);
    return out;
  }

  shed(i: number, underLit: boolean): boolean {
    if (!this.response) return underLit;
    if (!underLit) this.leanYears[i] = 0;
    if (!this.leaf[i]) return underLit;
    // A productive tip keeps its supporting path. Acute shade gets a grace
    // period, while chronic competition can retire even a previously safe limb.
    if (underLit) {
      // Do not keep a weak lateral indefinitely just because the entire
      // crown is dim. Limit the reprieve to at most two annual checks.
      return ++this.leanYears[i] > Math.round(2 * this.response) || this.debt[i] >= this.patience;
    }
    return this.peak[i] < 1.45 * this.compensation && this.debt[i] >= this.patience;
  }
}
