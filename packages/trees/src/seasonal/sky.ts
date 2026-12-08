// Foliage from the previous flush casts shade on the next flush. Each bud sees a
// zenith ray and eight oblique rays, with the neighbours closing part of the sky.
import { closedness, type Stand } from "../stand.ts";
import type { TreeSize } from "../tree.ts";
import type { SeasonalNode } from "./types.ts";

const SKY = Array.from({ length: 8 }, (_, i) => {
  const angle = (i + 0.5) * Math.PI / 4;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

function key(x: number, y: number, z: number): number {
  return x + 1024 * (z + y * 1024);
}

/** Scalar optical density for a bud's eight oblique sight lines followed by the zenith. */
export type NeighbourShade = (bud: SeasonalNode, ray: number) => number;

export class ShootSky {
  private readonly density = new Map<number, number>();
  private readonly horizontal: number;
  private readonly vertical: number;
  private readonly horizon: number[];

  private readonly size: TreeSize;
  private readonly stand?: Stand;
  private readonly neighbours?: NeighbourShade;

  constructor(nodes: readonly SeasonalNode[], size: TreeSize, stand?: Stand, neighbours?: NeighbourShade) {
    this.size = size;
    this.stand = stand;
    this.neighbours = neighbours;
    this.horizontal = Math.max(size.crownRadius / 7, size.height / 50, 0.015);
    this.vertical = Math.max(size.height / 11, 0.025);
    this.horizon = SKY.map(([x, z]) => stand ? closedness(stand, x, z) : 0);
    for (const node of nodes) {
      if (node.foliage <= 0.01) continue;
      const cell = key(Math.floor(node.x / this.horizontal), Math.floor(node.y / this.vertical), Math.floor(node.z / this.horizontal));
      this.density.set(cell, (this.density.get(cell) ?? 0) + node.foliage);
    }
  }

  sample(node: SeasonalNode): { light: number; x: number; z: number } {
    const gx = node.x / this.horizontal, gy = node.y / this.vertical, gz = node.z / this.horizontal;
    let light = 0, x = 0, z = 0;
    const wall = this.stand ? this.size.crownRadius * (1 + this.stand.gap) : 0;
    const rise = this.stand ? Math.max(0, this.stand.canopy * this.size.height - node.y) : 0;
    for (let ray = 0; ray <= SKY.length; ray++) {
      const zenith = ray === SKY.length;
      const ux = zenith ? 0 : SKY[ray][0], uz = zenith ? 0 : SKY[ray][1];
      let density = 0;
      for (let step = 1; step <= 7; step++) {
        const cell = key(Math.floor(gx + ux * step), Math.floor(gy + step * (zenith ? 1 : 0.78)), Math.floor(gz + uz * step));
        density += this.density.get(cell) ?? 0;
      }
      const distance = Math.max(0.12 * this.size.crownRadius, wall - ux * node.x - uz * node.z);
      const blocked = zenith || !rise ? 0 : this.horizon[ray] * rise * rise / (rise * rise + distance * distance);
      if (this.neighbours) density += this.neighbours(node, ray);
      const transmission = Math.exp(-0.48 * density) * (1 - blocked);
      light += transmission * (zenith ? 1.7 : 1);
      x += transmission * ux;
      z += transmission * uz;
    }
    return { light: light / 9.7, x: x / 3, z: z / 3 };
  }
}

interface CrownBounds {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
}

interface ShadowView {
  ux: number;
  uz: number;
  x0: number;
  z0: number;
  width: number;
  depth: number;
  columns: Float32Array;
}

// Project the actual leaf-bearing units onto nine sky views. Each pixel holds
// cumulative leaf density above successive heights. A tall canopy can shade
// a short neighbour far beyond the short tree's own voxel grid. The read-only
// projections are built once per tree per flush and shared by all its neighbours.
export class CrownShadow {
  readonly bounds: CrownBounds;
  private readonly horizontal: number;
  private readonly vertical: number;
  private readonly layers: number;
  private readonly views: ShadowView[] = [];

  constructor(nodes: readonly SeasonalNode[], size: TreeSize) {
    const b: CrownBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
    const leaves: SeasonalNode[] = [];
    for (const n of nodes) {
      if (!n.alive) continue;
      // Include the lower wood in the receiver bounds: latent buds can see a clearing.
      b.minX = Math.min(b.minX, n.x); b.maxX = Math.max(b.maxX, n.x);
      b.minY = Math.min(b.minY, n.y); b.maxY = Math.max(b.maxY, n.y);
      b.minZ = Math.min(b.minZ, n.z); b.maxZ = Math.max(b.maxZ, n.z);
      if (n.foliage > 0.01) leaves.push(n);
    }
    this.bounds = b;
    this.horizontal = Math.max(0.02, size.crownRadius / 8, size.height / 32,
      (b.maxX - b.minX) / 36, (b.maxZ - b.minZ) / 36, (b.maxY - b.minY) / 36);
    this.vertical = Math.max(0.02, size.height / 20, (b.maxY - b.minY) / 28);
    this.layers = Math.ceil((b.maxY - b.minY) / this.vertical) + 2;
    if (!leaves.length) return;
    for (let ray = 0; ray <= SKY.length; ray++) {
      // Oblique samples follow a 45-degree ray in world metres. The final
      // view looks straight up, including shade from a directly overhead crown.
      const [ux, uz] = SKY[ray] ?? [0, 0];
      const x0 = Math.floor((b.minX - Math.max(ux * b.minY, ux * b.maxY)) / this.horizontal) - 1;
      const z0 = Math.floor((b.minZ - Math.max(uz * b.minY, uz * b.maxY)) / this.horizontal) - 1;
      const width = Math.ceil((b.maxX - Math.min(ux * b.minY, ux * b.maxY)) / this.horizontal) - x0 + 2;
      const depth = Math.ceil((b.maxZ - Math.min(uz * b.minY, uz * b.maxY)) / this.horizontal) - z0 + 2;
      const columns = new Float32Array(width * depth * this.layers);
      for (const leaf of leaves) {
        const x = (leaf.x - ux * leaf.y) / this.horizontal - x0;
        const z = (leaf.z - uz * leaf.y) / this.horizontal - z0;
        const ix = Math.floor(x), iz = Math.floor(z);
        const fx = x - ix, fz = z - iz;
        const layer = Math.floor((leaf.y - b.minY) / this.vertical);
        const k = (ix + iz * width) * this.layers + layer;
        columns[k] += leaf.foliage * (1 - fx) * (1 - fz);
        columns[k + this.layers] += leaf.foliage * fx * (1 - fz);
        columns[k + width * this.layers] += leaf.foliage * (1 - fx) * fz;
        columns[k + (width + 1) * this.layers] += leaf.foliage * fx * fz;
      }
      for (let start = 0; start < columns.length; start += this.layers) {
        for (let h = this.layers - 2; h >= 0; h--) columns[start + h] += columns[start + h + 1];
      }
      this.views.push({ ux, uz, x0, z0, width, depth, columns });
    }
  }

  /** dx/dy/dz locate the receiving tree's origin in this caster's local metres. */
  canReach(receiver: CrownBounds, dx: number, dy: number, dz: number): boolean {
    if (!this.views.length) return false;
    const b = this.bounds;
    const rise = b.maxY - (dy + receiver.minY);
    if (rise < 0) return false;
    const margin = rise + 2 * this.horizontal;
    return dx + receiver.maxX >= b.minX - margin && dx + receiver.minX <= b.maxX + margin &&
      dz + receiver.maxZ >= b.minZ - margin && dz + receiver.minZ <= b.maxZ + margin;
  }

  /** Optical density above a receiving bud, expressed in this caster's local metres. */
  density(x: number, y: number, z: number, ray: number): number {
    if (y >= this.bounds.maxY) return 0;
    const v = this.views[ray];
    const ix = Math.round((x - v.ux * y) / this.horizontal) - v.x0;
    const iz = Math.round((z - v.uz * y) / this.horizontal) - v.z0;
    if (ix < 0 || ix >= v.width || iz < 0 || iz >= v.depth) return 0;
    const h = Math.max(0, (y - this.bounds.minY) / this.vertical);
    const ih = Math.floor(h);
    const k = (ix + iz * v.width) * this.layers + ih;
    return v.columns[k] + (v.columns[k + 1] - v.columns[k]) * (h - ih);
  }
}
