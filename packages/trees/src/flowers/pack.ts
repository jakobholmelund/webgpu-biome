// A tree's flowers as the graphics card reads them: their meshes, and a list of them for each grown variant. Worked
// out when the trees are made, from what a cooked pack already holds of each tree, so no pack needs them stored.

import { type FlowerMesh, buildFlower } from "./build.ts";
import { SOUTHERN_MAGNOLIA_FLOWER } from "./description.ts";
import { type FloweringShoot, floweringShoots } from "./shoots.ts";
import type { GrownTree, TwigInstances } from "../tree.ts";

/** The flowers a species bears at its shoots' ends (`ScanLook.shootFlowers`). */
export interface ShootFlowers {
  form: "southern-magnolia";
  /** Open at once at the height of its bloom, to a square metre of crown surface. */
  perM2: number;
  /** Its petals' colour (sRGB). */
  petal: string;
  /** How many times its size a flower far off is drawn, so that it is not lost between the leaves (1: its own size). */
  farSize: number;
}

/** The forms a flower is drawn in, nearest first. */
export const FLOWER_DETAILS = ["full", "reduced", "bowl"] as const;
/** Where one gives way to the next (m from the eye), each flower somewhere between the two by its own number. */
export const FLOWER_FULL_M: readonly [number, number] = [3, 4.5];
export const FLOWER_REDUCED_M: readonly [number, number] = [16, 24];

/** The shapes flowers come in: how open, and which small differences. */
const SHAPES = [
  { openness: 0.1, seed: 1 },
  { openness: 0.45, seed: 2 },
  { openness: 0.75, seed: 3 },
  { openness: 1, seed: 4 },
] as const;
export const FLOWER_SHAPES = SHAPES.length;

/** Numbers a vertex: place (m) and part, then normal and how far along its part it is. */
export const FLOWER_VERTEX_FLOATS = 8;
/** Numbers a flower (see `packFlowers`). */
export const FLOWER_FLOATS = 20;

export interface FlowerMeshBank {
  /** Every shape of every form, one after another (`FLOWER_VERTEX_FLOATS` a vertex). */
  vertices: Float32Array;
  /** Each form's triangles (the same for all its shapes), its vertices to a shape, and where its first shape starts. */
  details: { index: Uint16Array; vertexCount: number; first: number }[];
}

export function flowerMeshBank(): FlowerMeshBank {
  const details: FlowerMeshBank["details"] = [];
  const meshes: FlowerMesh[] = [];
  let first = 0;
  for (const detail of FLOWER_DETAILS) {
    const shapes = SHAPES.map((s) => buildFlower(SOUTHERN_MAGNOLIA_FLOWER, { ...s, detail }));
    const vertexCount = shapes[0].part.length;
    details.push({ index: shapes[0].indices, vertexCount, first });
    first += vertexCount * shapes.length;
    meshes.push(...shapes);
  }
  const vertices = new Float32Array(first * FLOWER_VERTEX_FLOATS);
  let o = 0;
  for (const m of meshes) {
    for (let i = 0; i < m.part.length; i++, o += FLOWER_VERTEX_FLOATS) {
      for (let k = 0; k < 3; k++) {
        vertices[o + k] = m.positions[i * 3 + k] / 1000;
        vertices[o + 4 + k] = m.normals[i * 3 + k];
      }
      vertices[o + 3] = m.part[i];
      vertices[o + 7] = m.along[i];
    }
  }
  return { vertices, details };
}

/** One grown variant's flowers to be: its tree, its shoots, and where on a shoot of scale 1 its tip is. */
export interface FloweringVariant {
  tree: Pick<GrownTree, "size" | "skeleton">;
  twigs: TwigInstances;
  seed: number;
  flowers: ShootFlowers;
  /** The petals' colour, linear. */
  petal: readonly [number, number, number];
  /** The tip of a shoot of scale 1 (across, up, along), by the twig's own variant (0..2). */
  tips: readonly (readonly [number, number, number])[];
  /** The bone a node hangs on. */
  nodeBone: ArrayLike<number>;
  /**
   * The sky and the four suns at a place in the crown, read where the flower stands. Without it, its shoot's own
   * light (a shoot laid from a clump has the light of the clump's inside).
   */
  lightAt?: (x: number, y: number, z: number) => readonly [number, number, number, number, number];
}

export interface PackedFlowers {
  /**
   * `FLOWER_FLOATS` a flower, a variant's together, the first to open first:
   * its shoot's foot and its bone (packed as a twig's: bone, crown shell, place along the bone); the way it faces
   * and the sky it sees; its own foot from its shoot's and its rank; the sun it sees from four sides; its petals'
   * colour and its size over the description's.
   */
  flowers: Float32Array;
  /** Four numbers a variant: its first flower, how many, and two spare. */
  ranges: Float32Array;
  most: number;
  total: number;
}

/** How far a flower turns from its shoot's own direction towards the sky. Shaped by eye: it faces out and up. */
const TURN_UP = 0.45;

export function packFlowers(variants: readonly (FloweringVariant | null)[]): PackedFlowers {
  const picks: FloweringShoot[][] = variants.map((v) => (v ? floweringShoots(v.tree, v.twigs, v.seed, v.flowers.perM2) : []));
  const total = picks.reduce((n, p) => n + p.length, 0);
  const flowers = new Float32Array(Math.max(1, total) * FLOWER_FLOATS);
  const ranges = new Float32Array(Math.max(1, variants.length) * 4);
  let at = 0;
  variants.forEach((v, vi) => {
    ranges.set([at, picks[vi].length, 0, 0], vi * 4);
    if (!v) return;
    const t = v.twigs;
    for (const { twig: i, rank } of picks[vi]) {
      const f: V3 = unit([t.dx[i], t.dy[i], t.dz[i]]);
      const side = unit(cross([t.upx[i], t.upy[i], t.upz[i]], f));
      const up = cross(f, side);
      const tip = v.tips[t.variant[i] % v.tips.length];
      const offset = [0, 1, 2].map((k) => (side[k] * tip[0] + up[k] * tip[1] + f[k] * tip[2]) * t.scale[i]);
      const faces = unit([f[0], f[1] + TURN_UP, f[2]]);
      const [sky, ...suns] = v.lightAt?.(t.x[i] + offset[0], t.y[i] + offset[1], t.z[i] + offset[2])
        ?? [t.sky[i], ...t.sunVis4.subarray(i * 4, i * 4 + 4)];
      // (Light read where it stands is already that of its depth in the crown.)
      const shell = v.lightAt ? 255 : Math.min(255, Math.max(0, Math.round(t.crownShell[i] * 255)));
      const bone = Math.max(0, v.nodeBone[t.nodeIndex[i]] ?? 0) * 256 + shell + Math.min(0.99, Math.max(0, t.boneT[i] * 0.99));
      // (Flowers differ in size by a third: 170 to 230 mm across when open, inside the 150-300 of description.ts.)
      const size = 0.87 + 0.3 * ((rank * 97.31 + 0.137) % 1);
      flowers.set(
        [t.x[i], t.y[i], t.z[i], bone, ...faces, sky, ...offset, rank, ...suns, ...v.petal, size],
        at * FLOWER_FLOATS,
      );
      at++;
    }
  });
  return { flowers, ranges, most: Math.max(0, ...picks.map((p) => p.length)), total };
}

/**
 * A twig prototype's tip (across, up, along): the middle of the last of its wood, of vertices of 12 numbers whose
 * ninth says leaf (1) or wood (0) (engine.ts `protoVerts`).
 */
export function shootTip(vertices: Float32Array, first: number, count: number): [number, number, number] {
  let end = -Infinity;
  for (let i = first; i < first + count; i++) if (vertices[i * 12 + 8] < 0.5) end = Math.max(end, vertices[i * 12 + 2]);
  const sum: [number, number, number] = [0, 0, 0];
  let n = 0;
  for (let i = first; i < first + count; i++) {
    if (vertices[i * 12 + 8] >= 0.5 || vertices[i * 12 + 2] < end - 0.01) continue;
    for (let k = 0; k < 3; k++) sum[k] += vertices[i * 12 + k];
    n++;
  }
  return n > 0 ? [sum[0] / n, sum[1] / n, sum[2] / n] : [0, 0, 0.9];
}

type V3 = [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
