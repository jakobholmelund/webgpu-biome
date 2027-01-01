// Hierarchical bone rig extraction, GPU packing, vertex binding, and bottom-up leaf-to-trunk
// aerodynamic cascade solver for `webgpu-trees`.
//
// Builds a watertight, topologically sorted bone hierarchy (`<= 256` bones by default) from
// `GrownTree.skeleton` + `GrownTree.clumps`, packs pipe-model stiffness/compliance parameters
// into `vec4`s for GPU `variantsR`, binds geometry rings/twigs/foliage via `(boneIdx, boneT)`,
// and mirrors the exact GPU bottom-up wind solver (`stepTreeSkeletonCpu`) on CPU.

import { type Fit, fitToWorld } from "./light.ts";
import { RAILE_BH } from "./geometry.ts";
import { type Architecture } from "./species.ts";
import { type GrownTree, type Skeleton } from "./tree.ts";
import {
  type WindForce,
  boneSwingBasisCpu,
  composeRotVecCpu,
  evalAeroPressureCpu,
  evalBoneContactForcesCpu,
  evalGustDriveCpu,
  evalGustEnvelopeCpu,
  evalWindHeightProfileCpu,
  rotateVec3DispCpu,
} from "./windMath.ts";

/** Default per-variant bone cap: `256 * 32 B = 8,192 B`, well below WebGPU's 16 KB workgroup limit. */
export const DEFAULT_MAX_TREE_BONES = 256;
export const WORKGROUP_BYTES_PER_BONE = 32;
export const WEBGPU_WORKGROUP_SHARED_LIMIT = 16384;
/** Packed `vec4` rows per bone inside `variantsR`. */
export const BONE_RIG_VEC4_STRIDE = 4;

export type BonePlacementFit = Fit;

export interface BoneRigOptions {
  /** Maximum bones to allocate in GPU-rig mode (clamped `8..2048`, default `256`). */
  maxBones?: number;
  /** When true, emit every raw skeleton edge (`parent[i] -> i`) 1:1 without merging or pruning. */
  raw?: boolean;
  /** Optional trunk collar height (m) preserved as an exact joint on order-0 stems (default `RAILE_BH`). */
  collarSplitY?: number;
}

export interface TreeBoneRig {
  count: number;
  rawNodeCount: number;
  maxDepth: number;
  workgroupBytes: number;
  totalSailArea: number;
  headX: Float32Array;
  headY: Float32Array;
  headZ: Float32Array;
  tailX: Float32Array;
  tailY: Float32Array;
  tailZ: Float32Array;
  parent: Int32Array;
  depth: Uint16Array;
  order: Uint8Array;
  radiusHead: Float32Array;
  radiusTail: Float32Array;
  length: Float32Array;
  sailArea: Float32Array;
  exposedSailArea: Float32Array;
  clumpCount: Uint16Array;
  isTip: Uint8Array;
  cpOffX: Float32Array;
  cpOffY: Float32Array;
  cpOffZ: Float32Array;
  nodeBone: Int32Array;
  nodeT: Float32Array;
  clumpBone: Int32Array;
  clumpT: Float32Array;
}

export interface WorldBoneRig {
  headX: Float32Array;
  headY: Float32Array;
  headZ: Float32Array;
  tailX: Float32Array;
  tailY: Float32Array;
  tailZ: Float32Array;
  radiusScale: number;
}

interface PolyChain {
  id: number;
  parentPoly: number;
  children: number[];
  nodes: number[];
  arcS: Float64Array;
  length: number;
  turnRad: number;
  order: number;
  startY: number;
  endY: number;
  subtreeSail: number;
  subtreeWoodLen: number;
  minSegs: number;
  wantSegs: number;
  curSegs: number;
  kept: boolean;
  collarS: number; // >= 0 if collarSplitY falls strictly inside an order-0 chain
  priority: number;
  headBoneIdx: number;
  tailBoneIdx: number;
  knotS: Float64Array | null;
  segBones: Int32Array | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fract = (v: number) => v - Math.floor(v);

function emptyRig(skCount: number, clCount: number): TreeBoneRig {
  return {
    count: 0,
    rawNodeCount: skCount,
    maxDepth: 0,
    workgroupBytes: 0,
    totalSailArea: 0,
    headX: new Float32Array(0),
    headY: new Float32Array(0),
    headZ: new Float32Array(0),
    tailX: new Float32Array(0),
    tailY: new Float32Array(0),
    tailZ: new Float32Array(0),
    parent: new Int32Array(0),
    depth: new Uint16Array(0),
    order: new Uint8Array(0),
    radiusHead: new Float32Array(0),
    radiusTail: new Float32Array(0),
    length: new Float32Array(0),
    sailArea: new Float32Array(0),
    exposedSailArea: new Float32Array(0),
    clumpCount: new Uint16Array(0),
    isTip: new Uint8Array(0),
    cpOffX: new Float32Array(0),
    cpOffY: new Float32Array(0),
    cpOffZ: new Float32Array(0),
    nodeBone: new Int32Array(skCount).fill(-1),
    nodeT: new Float32Array(skCount),
    clumpBone: new Int32Array(clCount).fill(-1),
    clumpT: new Float32Array(clCount),
  };
}

function populateClumps(rig: TreeBoneRig, tree: GrownTree): void {
  const { clumps: cl } = tree;
  const n = rig.count;
  const sumCpX = new Float64Array(n);
  const sumCpY = new Float64Array(n);
  const sumCpZ = new Float64Array(n);
  const sumArea = new Float64Array(n);
  let totalSail = 0;
  for (let c = 0; c < cl.count; c++) {
    const rawNode = clamp(cl.node[c] | 0, 0, Math.max(0, tree.skeleton.count - 1));
    const b = rig.nodeBone[rawNode];
    rig.clumpBone[c] = b;
    rig.clumpT[c] = rig.nodeT[rawNode];
    const area = Math.PI * cl.radius[c] * cl.radius[c];
    totalSail += area;
    if (b >= 0) {
      const exposure = Math.max(0.15, 1 - 0.55 * clamp(cl.depth[c], 0, 1));
      rig.sailArea[b] += area;
      rig.exposedSailArea[b] += area * exposure;
      rig.clumpCount[b] = Math.min(65535, rig.clumpCount[b] + 1);

      const bx = rig.tailX[b] - rig.headX[b];
      const by = rig.tailY[b] - rig.headY[b];
      const bz = rig.tailZ[b] - rig.headZ[b];
      const l2 = bx * bx + by * by + bz * bz;
      let ox = cl.x[c] - rig.headX[b];
      let oy = cl.y[c] - rig.headY[b];
      let oz = cl.z[c] - rig.headZ[b];
      if (l2 > 1e-8) {
        const along = (ox * bx + oy * by + oz * bz) / l2;
        const parX = along * bx;
        const parY = along * by;
        const parZ = along * bz;
        const perpX = ox - parX;
        const perpY = oy - parY;
        const perpZ = oz - parZ;
        const perpLen = Math.hypot(perpX, perpY, perpZ);
        if (perpLen > 1.8) {
          const s = 1.8 / perpLen;
          ox = parX + perpX * s;
          oy = parY + perpY * s;
          oz = parZ + perpZ * s;
        }
      } else {
        const d = Math.hypot(ox, oy, oz);
        if (d > 1.8) {
          const s = 1.8 / d;
          ox *= s;
          oy *= s;
          oz *= s;
        }
      }
      sumCpX[b] += ox * area;
      sumCpY[b] += oy * area;
      sumCpZ[b] += oz * area;
      sumArea[b] += area;
    }
  }
  rig.totalSailArea = totalSail;

  for (let b = 0; b < n; b++) {
    const midX = 0.5 * (rig.tailX[b] - rig.headX[b]);
    const midY = 0.5 * (rig.tailY[b] - rig.headY[b]);
    const midZ = 0.5 * (rig.tailZ[b] - rig.headZ[b]);
    if (sumArea[b] > 1e-8) {
      const fx = sumCpX[b] / sumArea[b];
      const fy = sumCpY[b] / sumArea[b];
      const fz = sumCpZ[b] / sumArea[b];
      const rMean = Math.max(0.008, 0.5 * (rig.radiusHead[b] + rig.radiusTail[b]));
      const woodArea = 0.08 * rMean * rig.length[b];
      const fArea = rig.exposedSailArea[b];
      const totArea = fArea + woodArea;
      if (totArea > 1e-8) {
        rig.cpOffX[b] = (fArea * fx + woodArea * midX) / totArea;
        rig.cpOffY[b] = (fArea * fy + woodArea * midY) / totArea;
        rig.cpOffZ[b] = (fArea * fz + woodArea * midZ) / totArea;
      } else {
        rig.cpOffX[b] = midX;
        rig.cpOffY[b] = midY;
        rig.cpOffZ[b] = midZ;
      }
    } else {
      rig.cpOffX[b] = midX;
      rig.cpOffY[b] = midY;
      rig.cpOffZ[b] = midZ;
    }
  }
}

function finalizeTopologyFlags(rig: TreeBoneRig): void {
  const hasChild = new Uint8Array(rig.count);
  let maxDepth = 0;
  for (let b = 0; b < rig.count; b++) {
    const p = rig.parent[b];
    const d = p >= 0 ? rig.depth[p] + 1 : 0;
    rig.depth[b] = d;
    if (d > maxDepth) maxDepth = d;
    if (p >= 0) hasChild[p] = 1;
  }
  for (let b = 0; b < rig.count; b++) rig.isTip[b] = hasChild[b] ? 0 : 1;
  rig.maxDepth = maxDepth;
}

function buildRawRig(tree: GrownTree): TreeBoneRig {
  const sk = tree.skeleton;
  const cl = tree.clumps;
  if (sk.count < 2) return emptyRig(sk.count, cl.count);

  const kids: number[][] = Array.from({ length: sk.count }, () => []);
  const roots: number[] = [];
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0) roots.push(i);
    else kids[p].push(i);
  }

  const queue: number[] = [...roots];
  for (let q = 0; q < queue.length; q++) {
    for (const c of kids[queue[q]]) queue.push(c);
  }

  const edgeNodes: number[] = [];
  for (const n of queue) {
    if (sk.parent[n] >= 0) edgeNodes.push(n);
  }
  const count = edgeNodes.length;
  if (count === 0) return emptyRig(sk.count, cl.count);

  const boneOfNodeEnd = new Int32Array(sk.count).fill(-1);
  const rig: TreeBoneRig = {
    count,
    rawNodeCount: sk.count,
    maxDepth: 0,
    workgroupBytes: count * WORKGROUP_BYTES_PER_BONE,
    totalSailArea: 0,
    headX: new Float32Array(count),
    headY: new Float32Array(count),
    headZ: new Float32Array(count),
    tailX: new Float32Array(count),
    tailY: new Float32Array(count),
    tailZ: new Float32Array(count),
    parent: new Int32Array(count),
    depth: new Uint16Array(count),
    order: new Uint8Array(count),
    radiusHead: new Float32Array(count),
    radiusTail: new Float32Array(count),
    length: new Float32Array(count),
    sailArea: new Float32Array(count),
    exposedSailArea: new Float32Array(count),
    clumpCount: new Uint16Array(count),
    isTip: new Uint8Array(count),
    cpOffX: new Float32Array(count),
    cpOffY: new Float32Array(count),
    cpOffZ: new Float32Array(count),
    nodeBone: new Int32Array(sk.count).fill(-1),
    nodeT: new Float32Array(sk.count),
    clumpBone: new Int32Array(cl.count).fill(-1),
    clumpT: new Float32Array(cl.count),
  };

  for (let b = 0; b < count; b++) {
    const i = edgeNodes[b];
    const p = sk.parent[i];
    const hx = sk.x[p];
    const hy = sk.y[p];
    const hz = sk.z[p];
    const tx = sk.x[i];
    const ty = sk.y[i];
    const tz = sk.z[i];
    rig.headX[b] = hx;
    rig.headY[b] = hy;
    rig.headZ[b] = hz;
    rig.tailX[b] = tx;
    rig.tailY[b] = ty;
    rig.tailZ[b] = tz;
    rig.length[b] = Math.hypot(tx - hx, ty - hy, tz - hz);
    rig.radiusHead[b] = sk.radius[p];
    rig.radiusTail[b] = sk.radius[i];
    rig.order[b] = sk.order[i];
    rig.parent[b] = sk.parent[p] < 0 ? -1 : boneOfNodeEnd[p];
    boneOfNodeEnd[i] = b;
    rig.nodeBone[i] = b;
    rig.nodeT[i] = 1;
  }

  for (const r of roots) {
    const firstChild = kids[r][0];
    if (firstChild !== undefined && boneOfNodeEnd[firstChild] >= 0) {
      rig.nodeBone[r] = boneOfNodeEnd[firstChild];
      rig.nodeT[r] = 0;
    }
  }
  for (let i = 0; i < sk.count; i++) {
    if (rig.nodeBone[i] < 0) {
      rig.nodeBone[i] = 0;
      rig.nodeT[i] = 0;
    }
  }

  finalizeTopologyFlags(rig);
  populateClumps(rig, tree);
  return rig;
}

function evalChainAtArc(
  sk: Skeleton,
  chain: PolyChain,
  s: number,
): [x: number, y: number, z: number, r: number] {
  const { nodes, arcS, length } = chain;
  if (s <= 0 || nodes.length === 1) {
    const n0 = nodes[0];
    return [sk.x[n0], sk.y[n0], sk.z[n0], sk.radius[n0]];
  }
  if (s >= length) {
    const nm = nodes[nodes.length - 1];
    return [sk.x[nm], sk.y[nm], sk.z[nm], sk.radius[nm]];
  }
  let lo = 0;
  let hi = nodes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arcS[mid] <= s) lo = mid;
    else hi = mid;
  }
  const sA = arcS[lo];
  const sB = arcS[hi];
  const u = sB > sA + 1e-8 ? (s - sA) / (sB - sA) : 0;
  const a = nodes[lo];
  const b = nodes[hi];
  return [
    sk.x[a] + (sk.x[b] - sk.x[a]) * u,
    sk.y[a] + (sk.y[b] - sk.y[a]) * u,
    sk.z[a] + (sk.z[b] - sk.z[a]) * u,
    sk.radius[a] + (sk.radius[b] - sk.radius[a]) * u,
  ];
}

function buildChainKnots(chain: PolyChain): Float64Array {
  const segs = Math.max(1, chain.curSegs);
  const knots = new Float64Array(segs + 1);
  knots[0] = 0;
  knots[segs] = chain.length;
  if (segs === 1) return knots;

  if (chain.collarS > 0 && chain.collarS < chain.length) {
    const nLo = clamp(Math.round((chain.collarS / chain.length) * segs), 1, segs - 1);
    const nHi = segs - nLo;
    for (let i = 1; i < nLo; i++) knots[i] = (chain.collarS * i) / nLo;
    knots[nLo] = chain.collarS;
    for (let i = 1; i < nHi; i++) {
      knots[nLo + i] = chain.collarS + ((chain.length - chain.collarS) * i) / nHi;
    }
    return knots;
  }

  for (let i = 1; i < segs; i++) knots[i] = (chain.length * i) / segs;
  return knots;
}

/**
 * Convert any `GrownTree.skeleton` + `GrownTree.clumps` into a topologically sorted GPU `TreeBoneRig`.
 */
export function buildTreeBoneRig(tree: GrownTree, options?: BoneRigOptions): TreeBoneRig {
  if (options?.raw) return buildRawRig(tree);

  const sk = tree.skeleton;
  const cl = tree.clumps;
  if (sk.count < 2) return emptyRig(sk.count, cl.count);

  const maxBones = clamp(Math.floor(options?.maxBones ?? DEFAULT_MAX_TREE_BONES), 8, 2048);
  const collarSplitY = options?.collarSplitY ?? RAILE_BH;

  const kids: number[][] = Array.from({ length: sk.count }, () => []);
  const roots: number[] = [];
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0) roots.push(i);
    else kids[p].push(i);
  }

  const bfs: number[] = [...roots];
  for (let q = 0; q < bfs.length; q++) {
    for (const c of kids[bfs[q]]) bfs.push(c);
  }

  const directSail = new Float64Array(sk.count);
  for (let c = 0; c < cl.count; c++) {
    const n = clamp(cl.node[c] | 0, 0, sk.count - 1);
    directSail[n] += Math.PI * cl.radius[c] * cl.radius[c];
  }

  const subtreeSail = new Float64Array(sk.count);
  const subtreeWoodLen = new Float64Array(sk.count);
  for (let q = bfs.length - 1; q >= 0; q--) {
    const i = bfs[q];
    let sSum = directSail[i];
    let wSum = 0;
    for (const c of kids[i]) {
      sSum += subtreeSail[c];
      const segL = Math.hypot(sk.x[c] - sk.x[i], sk.y[c] - sk.y[i], sk.z[c] - sk.z[i]);
      wSum += segL + subtreeWoodLen[c];
    }
    subtreeSail[i] = sSum;
    subtreeWoodLen[i] = wSum;
  }

  const chains: PolyChain[] = [];
  const rootChains: number[] = [];
  const stack: { start: number; firstChild: number; parentPoly: number }[] = [];
  for (let i = roots.length - 1; i >= 0; i--) {
    const r = roots[i];
    for (let k = kids[r].length - 1; k >= 0; k--) {
      stack.push({ start: r, firstChild: kids[r][k], parentPoly: -1 });
    }
  }

  while (stack.length > 0) {
    const item = stack.pop()!;
    const polyNodes: number[] = [item.start, item.firstChild];
    const edgeOrder = sk.order[item.firstChild];
    let tip = item.firstChild;
    while (kids[tip].length === 1 && sk.order[kids[tip][0]] === edgeOrder) {
      tip = kids[tip][0];
      polyNodes.push(tip);
    }

    const arcS = new Float64Array(polyNodes.length);
    let len = 0;
    let turnRad = 0;
    let prevDx = 0;
    let prevDy = 0;
    let prevDz = 0;
    let hasPrevDir = false;
    let collarS = -1;

    for (let j = 1; j < polyNodes.length; j++) {
      const a = polyNodes[j - 1];
      const b = polyNodes[j];
      const dx = sk.x[b] - sk.x[a];
      const dy = sk.y[b] - sk.y[a];
      const dz = sk.z[b] - sk.z[a];
      const segL = Math.hypot(dx, dy, dz);
      if (
        edgeOrder === 0 &&
        collarS < 0 &&
        sk.y[a] <= collarSplitY &&
        sk.y[b] >= collarSplitY &&
        Math.abs(dy) > 1e-5
      ) {
        const u = clamp((collarSplitY - sk.y[a]) / dy, 0, 1);
        const sCand = len + u * segL;
        if (sCand > 0.12 && sCand < len + segL + 1e9) collarS = sCand;
      }
      len += segL;
      arcS[j] = len;
      if (segL > 1e-5) {
        const ix = dx / segL;
        const iy = dy / segL;
        const iz = dz / segL;
        if (hasPrevDir) {
          const d = clamp(prevDx * ix + prevDy * iy + prevDz * iz, -1, 1);
          turnRad += Math.acos(d);
        }
        prevDx = ix;
        prevDy = iy;
        prevDz = iz;
        hasPrevDir = true;
      }
    }

    if (collarS >= 0 && (collarS <= 0.12 || collarS >= len - 0.12)) collarS = -1;

    if (len < 1e-4) {
      for (const c of kids[tip]) {
        stack.push({ start: tip, firstChild: c, parentPoly: item.parentPoly });
      }
      continue;
    }

    const rBase = Math.max(sk.radius[item.firstChild], 0.002);
    const sail = subtreeSail[item.firstChild];
    const wood = len + subtreeWoodLen[tip];
    const isWeepChain = edgeOrder >= 1 && sk.y[tip] - sk.y[item.start] < -0.35 * len && len >= 0.4;
    const minSegs = edgeOrder === 0 && collarS > 0 ? 2 : 1;
    let wantSegs = 1;
    if (edgeOrder === 0) {
      wantSegs = clamp(Math.ceil(len / 1.25 + turnRad / 0.44), minSegs, 8);
    } else if (isWeepChain) {
      wantSegs = clamp(Math.ceil(len / 0.75 + turnRad / 0.45), 2, 4);
    } else if (edgeOrder === 1) {
      wantSegs = clamp(Math.ceil(len / 1.05 + turnRad / 0.42), 1, 5);
    } else if (edgeOrder === 2) {
      wantSegs = clamp(Math.ceil(len / 0.95 + turnRad / 0.48), 1, 3);
    } else {
      wantSegs = clamp(Math.ceil(len / 0.85 + turnRad / 0.52), 1, 3);
    }
    wantSegs = Math.max(minSegs, wantSegs);

    const orderWeight = edgeOrder === 1 ? 18 : edgeOrder === 2 ? 6 : 0;
    const priority =
      edgeOrder === 0
        ? 1e6 - sk.y[item.start]
        : orderWeight +
          wood * 1.35 +
          sail * 14 +
          Math.pow(rBase, 1.15) * wood * 5 +
          (isWeepChain ? Math.min(len, 2.5) * 1.1 : 0) +
          (sail > 0 ? 0.4 : 0.012) -
          edgeOrder * 0.05;

    const id = chains.length;
    const chain: PolyChain = {
      id,
      parentPoly: item.parentPoly,
      children: [],
      nodes: polyNodes,
      arcS,
      length: len,
      turnRad,
      order: edgeOrder,
      startY: sk.y[item.start],
      endY: sk.y[tip],
      subtreeSail: sail,
      subtreeWoodLen: wood,
      minSegs,
      wantSegs,
      curSegs: 0,
      kept: false,
      collarS,
      priority,
      headBoneIdx: -1,
      tailBoneIdx: -1,
      knotS: null,
      segBones: null,
    };
    chains.push(chain);
    if (item.parentPoly >= 0) chains[item.parentPoly].children.push(id);
    else rootChains.push(id);

    for (let k = kids[tip].length - 1; k >= 0; k--) {
      stack.push({ start: tip, firstChild: kids[tip][k], parentPoly: id });
    }
  }

  if (chains.length === 0) return emptyRig(sk.count, cl.count);

  const hasWeepChain = chains.some((c) => c.order >= 1 && c.endY - c.startY < -0.35 * c.length && c.length >= 0.4);
  const topoCap = Math.max(1, Math.floor(maxBones * (hasWeepChain ? 0.88 : 0.84)));
  const frontier: number[] = [...rootChains];
  let bonesUsed = 0;

  while (frontier.length > 0 && bonesUsed < maxBones) {
    let bestPos = 0;
    let bestPri = chains[frontier[0]].priority;
    for (let i = 1; i < frontier.length; i++) {
      const p = chains[frontier[i]].priority;
      if (p > bestPri) {
        bestPri = p;
        bestPos = i;
      }
    }
    const cid = frontier[bestPos];
    frontier[bestPos] = frontier[frontier.length - 1];
    frontier.pop();

    const ch = chains[cid];
    if (ch.order > 0 && bonesUsed >= topoCap) continue;

    const avail = maxBones - bonesUsed;
    const alloc = ch.minSegs <= avail ? ch.minSegs : 1;
    ch.kept = true;
    ch.curSegs = alloc;
    bonesUsed += alloc;

    for (const childId of ch.children) frontier.push(childId);
  }

  const subdivGain = (ch: PolyChain): number => {
    if (!ch.kept || ch.curSegs >= ch.wantSegs) return -1;
    const orderBoost = ch.order === 0 ? 1.8 : ch.order === 1 ? 1.45 : ch.order === 2 ? 1.1 : 1.0;
    return ((ch.length * 0.6 + ch.turnRad * 1.55 + Math.sqrt(ch.subtreeSail) * 0.35) * orderBoost) / ch.curSegs;
  };

  while (bonesUsed < maxBones) {
    let bestChain: PolyChain | null = null;
    let bestGain = 0;
    for (const ch of chains) {
      const g = subdivGain(ch);
      if (g > bestGain) {
        bestGain = g;
        bestChain = ch;
      }
    }
    if (!bestChain) break;
    bestChain.curSegs++;
    bonesUsed++;
  }

  if (bonesUsed < maxBones) {
    const rest: number[] = [];
    for (const ch of chains) {
      if (!ch.kept && (ch.parentPoly < 0 || chains[ch.parentPoly].kept)) rest.push(ch.id);
    }
    while (rest.length > 0 && bonesUsed < maxBones) {
      let bestPos = 0;
      let bestPri = chains[rest[0]].priority;
      for (let i = 1; i < rest.length; i++) {
        const p = chains[rest[i]].priority;
        if (p > bestPri) {
          bestPri = p;
          bestPos = i;
        }
      }
      const cid = rest[bestPos];
      rest[bestPos] = rest[rest.length - 1];
      rest.pop();
      const ch = chains[cid];
      ch.kept = true;
      ch.curSegs = 1;
      bonesUsed++;
      for (const c of ch.children) rest.push(c);
    }
  }

  const count = bonesUsed;
  const rig: TreeBoneRig = {
    count,
    rawNodeCount: sk.count,
    maxDepth: 0,
    workgroupBytes: count * WORKGROUP_BYTES_PER_BONE,
    totalSailArea: 0,
    headX: new Float32Array(count),
    headY: new Float32Array(count),
    headZ: new Float32Array(count),
    tailX: new Float32Array(count),
    tailY: new Float32Array(count),
    tailZ: new Float32Array(count),
    parent: new Int32Array(count),
    depth: new Uint16Array(count),
    order: new Uint8Array(count),
    radiusHead: new Float32Array(count),
    radiusTail: new Float32Array(count),
    length: new Float32Array(count),
    sailArea: new Float32Array(count),
    exposedSailArea: new Float32Array(count),
    clumpCount: new Uint16Array(count),
    isTip: new Uint8Array(count),
    cpOffX: new Float32Array(count),
    cpOffY: new Float32Array(count),
    cpOffZ: new Float32Array(count),
    nodeBone: new Int32Array(sk.count).fill(-1),
    nodeT: new Float32Array(sk.count),
    clumpBone: new Int32Array(cl.count).fill(-1),
    clumpT: new Float32Array(cl.count),
  };

  let cursor = 0;
  const emitQueue: number[] = [...rootChains.filter((id) => chains[id].kept)];
  for (let q = 0; q < emitQueue.length; q++) {
    const ch = chains[emitQueue[q]];
    const knots = buildChainKnots(ch);
    ch.knotS = knots;
    const segBones = new Int32Array(ch.curSegs);
    ch.segBones = segBones;
    let parentBone = ch.parentPoly >= 0 ? chains[ch.parentPoly].tailBoneIdx : -1;

    for (let s = 0; s < ch.curSegs; s++) {
      const b = cursor++;
      segBones[s] = b;
      const [hx, hy, hz, hr] = evalChainAtArc(sk, ch, knots[s]);
      const [tx, ty, tz, tr] = evalChainAtArc(sk, ch, knots[s + 1]);
      rig.headX[b] = hx;
      rig.headY[b] = hy;
      rig.headZ[b] = hz;
      rig.tailX[b] = tx;
      rig.tailY[b] = ty;
      rig.tailZ[b] = tz;
      rig.radiusHead[b] = hr;
      rig.radiusTail[b] = tr;
      rig.length[b] = Math.hypot(tx - hx, ty - hy, tz - hz);
      rig.order[b] = ch.order;
      rig.parent[b] = parentBone;
      parentBone = b;
    }
    ch.headBoneIdx = segBones[0];
    ch.tailBoneIdx = segBones[ch.curSegs - 1];

    let segIdx = 0;
    for (let j = 1; j < ch.nodes.length; j++) {
      const node = ch.nodes[j];
      const sVal = ch.arcS[j];
      while (segIdx + 1 < ch.curSegs && sVal > knots[segIdx + 1] + 1e-6) segIdx++;
      const s0 = knots[segIdx];
      const s1 = knots[segIdx + 1];
      rig.nodeBone[node] = segBones[segIdx];
      rig.nodeT[node] = s1 > s0 + 1e-7 ? clamp((sVal - s0) / (s1 - s0), 0, 1) : 1;
    }

    for (const childId of ch.children) {
      if (chains[childId].kept) emitQueue.push(childId);
    }
  }

  for (const cid of rootChains) {
    const ch = chains[cid];
    if (!ch.kept || ch.headBoneIdx < 0) continue;
    const rootNode = ch.nodes[0];
    if (rig.nodeBone[rootNode] < 0) {
      rig.nodeBone[rootNode] = ch.headBoneIdx;
      rig.nodeT[rootNode] = 0;
    }
  }

  for (let i = 0; i < sk.count; i++) {
    if (rig.nodeBone[i] >= 0) continue;
    let p = sk.parent[i];
    const walk: number[] = [i];
    while (p >= 0 && rig.nodeBone[p] < 0) {
      walk.push(p);
      p = sk.parent[p];
    }
    const targetB = p >= 0 && rig.nodeBone[p] >= 0 ? rig.nodeBone[p] : 0;
    const targetT = p >= 0 && rig.nodeBone[p] >= 0 ? rig.nodeT[p] : 0;
    for (const w of walk) {
      rig.nodeBone[w] = targetB;
      rig.nodeT[w] = targetT;
    }
  }

  finalizeTopologyFlags(rig);
  populateClumps(rig, tree);
  return rig;
}

/**
 * Pack a `TreeBoneRig` into GPU `vec4` quadruplets (`BONE_RIG_VEC4_STRIDE = 4` per bone):
 *   row0: [headX, headY, headZ, parent]
 *   row1: [tailX, tailY, tailZ, exposedSailArea]
 *   row2: [woodArea, omega, compliance, maxRad + ordClass * 8 + hashCode * 32]
 *   row3: [cpOffX, cpOffY, cpOffZ, torsionCompliance]
 * Calibrates stiffness-normalized compliance via a unit-pressure reference pass (`q = 1, retention = 1`)
 * so winter defoliation or uneven leaf loading naturally modulates every branch and trunk torque.
 */
export function packVariantBoneRig(rig: TreeBoneRig, tree: GrownTree, isPalm: boolean, architecture?: Architecture): Float32Array {
  const n = rig.count;
  const out = new Float32Array(n * BONE_RIG_VEC4_STRIDE * 4);
  if (n === 0) return out;

  const kids: number[][] = Array.from({ length: n }, () => []);
  for (let b = 0; b < n; b++) {
    const p = rig.parent[b];
    if (p >= 0) kids[p].push(b);
  }

  // Treat diverging V-fork `order === 0` limb arms (`Stone pine`, `Scots pine`, `Oak`, `Beech`, `Monterey cypress`,
  // `California sycamore`) symmetrically as `effOrder = 1` limbs while leaving `rig.order` unchanged.
  const effOrder = new Uint8Array(rig.order);
  for (let b = 0; b < n; b++) {
    const p = rig.parent[b];
    if (p < 0) continue;
    if (effOrder[p] >= 1 && effOrder[b] === 0) {
      effOrder[b] = effOrder[p];
      continue;
    }
    if (effOrder[b] === 0 && kids[p].length >= 2) {
      const hasMajorSibling = kids[p].some(
        (s) => s !== b && rig.order[s] === 1 && rig.radiusTail[s] >= 0.32 * rig.radiusTail[p],
      );
      const dx = rig.tailX[b] - rig.headX[b];
      const dy = rig.tailY[b] - rig.headY[b];
      const dz = rig.tailZ[b] - rig.headZ[b];
      if (hasMajorSibling && Math.hypot(dx, dz) > 0.05 * Math.max(0.1, dy)) effOrder[b] = 1;
    }
  }

  // True serial path segment counts and path lengths along contiguous `effOrder` chains (ignoring lateral child forks)
  // plus contiguous primary-stem (`rig.order === 0`) segment counts.
  const upSegs = new Uint16Array(n);
  const upLen = new Float64Array(n);
  const downSegs = new Uint16Array(n);
  const downLen = new Float64Array(n);
  const stemUp = new Uint16Array(n);
  const stemDown = new Uint16Array(n);
  for (let b = 0; b < n; b++) {
    const p = rig.parent[b];
    if (p >= 0 && effOrder[p] === effOrder[b]) {
      upSegs[b] = upSegs[p] + 1;
      upLen[b] = upLen[p] + rig.length[b];
    } else {
      upSegs[b] = 1;
      upLen[b] = rig.length[b];
    }
    if (rig.order[b] === 0) {
      stemUp[b] = p >= 0 && rig.order[p] === 0 ? stemUp[p] + 1 : 1;
    }
  }
  for (let b = n - 1; b >= 0; b--) {
    const p = rig.parent[b];
    if (p >= 0 && effOrder[p] === effOrder[b]) {
      if (downSegs[b] + 1 > downSegs[p]) downSegs[p] = downSegs[b] + 1;
      if (downLen[b] + rig.length[b] > downLen[p]) downLen[p] = downLen[b] + rig.length[b];
    }
    if (rig.order[b] === 0 && p >= 0 && rig.order[p] === 0) {
      if (stemDown[b] + 1 > stemDown[p]) stemDown[p] = stemDown[b] + 1;
    }
  }
  const chainSegs = new Uint16Array(n);
  const chainTotalLen = new Float64Array(n);
  const stemSegs = new Uint16Array(n);
  for (let b = 0; b < n; b++) {
    chainSegs[b] = Math.max(1, upSegs[b] + downSegs[b]);
    chainTotalLen[b] = Math.max(rig.length[b], upLen[b] + downLen[b]);
    stemSegs[b] = Math.max(1, stemUp[b] + stemDown[b]);
  }

  const woodArea = new Float64Array(n);
  const childF = new Float64Array(n);
  const childM = new Float64Array(n);
  const refM = new Float64Array(n);

  for (let b = 0; b < n; b++) {
    const rMean = Math.max(0.008, 0.5 * (rig.radiusHead[b] + rig.radiusTail[b]));
    woodArea[b] = 0.08 * rMean * rig.length[b];
  }

  // Unit-pressure reference pass (`retention = 1, q = 1`) bottom-up.
  for (let b = n - 1; b >= 0; b--) {
    const ownF = rig.exposedSailArea[b] + woodArea[b];
    const totF = ownF + childF[b];
    const cpArm = rig.cpOffX ? Math.hypot(rig.cpOffX[b], rig.cpOffY[b], rig.cpOffZ[b]) : 0.5 * rig.length[b];
    const mHere = childM[b] * 0.9 + cpArm * ownF + rig.length[b] * childF[b];
    refM[b] = mHere;
    const p = rig.parent[b];
    if (p >= 0) {
      childF[p] += totF;
      childM[p] += mHere;
    }
  }

  const h = Math.max(tree.size.height, 0.6);
  const dbhR = Math.max(tree.size.trunkRadius || (tree.skeleton.radius[0] || h * 0.028) * 0.72, 0.015);
  const geomSlender = clamp(h / (dbhR * 30), 0.55, 2.0);
  const isConifer = !isPalm && architecture === "conifer";
  const r0 = Math.max(tree.skeleton.radius[0] || dbhR, 0.015);
  const rigFlex = (isPalm ? 0.9 : 1.0) * Math.pow(geomSlender, 0.52);
  const omegaBase = isPalm
    ? clamp(3.5 / Math.pow(geomSlender, 0.62), 2.1, 4.3)
    : isConifer
      ? clamp(3.35 / Math.pow(geomSlender, 0.55), 2.1, 4.6)
      : clamp(3.5 / Math.pow(geomSlender, 0.48), 2.3, 5.2);

  const sk = tree.skeleton;
  const maxOffSpan = new Float32Array(n);
  for (let k = 0; k < sk.count; k++) {
    const b = rig.nodeBone[k];
    if (b < 0 || b >= n) continue;
    const bx = rig.tailX[b] - rig.headX[b];
    const by = rig.tailY[b] - rig.headY[b];
    const bz = rig.tailZ[b] - rig.headZ[b];
    const l2 = bx * bx + by * by + bz * bz;
    const proj =
      l2 > 1e-8
        ? clamp(((sk.x[k] - rig.headX[b]) * bx + (sk.y[k] - rig.headY[b]) * by + (sk.z[k] - rig.headZ[b]) * bz) / l2, 0, 1)
        : 0;
    const off = Math.hypot(
      sk.x[k] - (rig.headX[b] + bx * proj),
      sk.y[k] - (rig.headY[b] + by * proj),
      sk.z[k] - (rig.headZ[b] + bz * proj),
    );
    if (off > maxOffSpan[b]) maxOffSpan[b] = off;
  }

  for (let b = 0; b < n; b++) {
    const ord = Math.min(3, effOrder[b]);
    const rMean = Math.max(0.0025, 0.5 * (rig.radiusHead[b] + rig.radiusTail[b]));
    const dy = rig.tailY[b] - rig.headY[b];
    const weepBone = ord >= 1 ? clamp((-dy / Math.max(rig.length[b], 1e-4) - 0.32) / 0.55, 0, 1) : 0;
    const thinBoost = ord === 0 ? 1.0 : clamp(Math.pow((0.2 * r0) / rMean, 0.4), 0.58, 2.25);
    const spanAtten = ord >= 2 ? clamp((weepBone > 0.3 ? 2.4 : 1.35) / Math.max(1.35, maxOffSpan[b]), 0.28, 1.0) : 1.0;
    const segN = chainSegs[b];
    const pendOmega = clamp(Math.sqrt(9.81 / Math.max(chainTotalLen[b], 0.6)) * 1.6, 2.2, 5.8);

    let targetSeg: number;
    let omega: number;
    let maxRad: number;
    if (rig.order[b] === 0) {
      const nStem = Math.max(1, stemSegs[b]);
      targetSeg = ((isPalm ? 0.036 : 0.035) * rigFlex) / Math.pow(nStem, 0.92);
      omega = omegaBase * 1.0;
      maxRad = (isPalm ? 0.14 : 0.095) / Math.pow(nStem, 0.85);
    } else if (ord === 1) {
      targetSeg = ((isPalm ? 0.16 : 0.075) * thinBoost) / Math.pow(segN, 0.85);
      omega = omegaBase * (isPalm ? 1.65 : 1.75);
      maxRad = ((isPalm ? 0.34 : 0.15) * clamp(thinBoost, 0.75, 1.35)) / Math.pow(segN, 0.72);
    } else if (ord === 2) {
      targetSeg = ((0.042 * thinBoost * (1 + 1.4 * weepBone)) / Math.pow(segN, 0.85)) * spanAtten;
      omega = omegaBase * 2.45 * (1 - weepBone) + pendOmega * weepBone;
      maxRad = ((0.11 * (1 + 0.75 * weepBone)) / Math.pow(segN, 0.72)) * spanAtten;
    } else {
      targetSeg = ((0.058 * thinBoost * (1 + 2.1 * weepBone)) / Math.pow(segN, 0.82)) * spanAtten;
      omega = omegaBase * 3.35 * (1 - weepBone) + pendOmega * weepBone;
      maxRad = ((0.15 * (1 + 0.9 * weepBone)) / Math.pow(segN, 0.68)) * spanAtten;
    }
    maxRad = clamp(maxRad, 0.008, 0.95);

    const compliance = targetSeg / Math.max(refM[b], 0.025);
    const hash01 = fract(
      Math.sin((b + 1) * 12.9898 + rig.headX[b] * 78.233 + rig.headY[b] * 37.719) * 43758.5453,
    );
    const hashCode = Math.floor(clamp(hash01, 0, 0.9999) * 255);
    const packedMeta = hashCode * 32.0 + ord * 8.0 + maxRad;

    const o = b * BONE_RIG_VEC4_STRIDE * 4;
    out[o + 0] = rig.headX[b];
    out[o + 1] = rig.headY[b];
    out[o + 2] = rig.headZ[b];
    out[o + 3] = rig.parent[b];
    out[o + 4] = rig.tailX[b];
    out[o + 5] = rig.tailY[b];
    out[o + 6] = rig.tailZ[b];
    out[o + 7] = rig.exposedSailArea[b];
    out[o + 8] = woodArea[b];
    out[o + 9] = omega;
    out[o + 10] = compliance;
    out[o + 11] = packedMeta;
    out[o + 12] = rig.cpOffX ? rig.cpOffX[b] : 0.5 * (rig.tailX[b] - rig.headX[b]);
    out[o + 13] = rig.cpOffY ? rig.cpOffY[b] : 0.5 * (rig.tailY[b] - rig.headY[b]);
    out[o + 14] = rig.cpOffZ ? rig.cpOffZ[b] : 0.5 * (rig.tailZ[b] - rig.headZ[b]);
    out[o + 15] = compliance * (rig.order[b] === 0 ? 0.22 : 0.65);
  }

  return out;
}

/** What `bindPiecesToBoneRig` looks bones up by, for each variant's rig: worked out once for several bindings. */
export interface VariantLookup {
  stemBones: number[];
  branchBones: number[];
  mainChild: Int32Array;
  collarX: Float32Array;
  collarY: Float32Array;
  collarZ: Float32Array;
  collarBuckets: Map<string, number[]>;
}

export function boneRigLookups(rigs: readonly TreeBoneRig[]): VariantLookup[] {
  return rigs.map((rig) => {
    const stemBones: number[] = [];
    const branchBones: number[] = [];
    const mainChild = new Int32Array(rig.count).fill(-1);
    const collarX = new Float32Array(rig.count);
    const collarY = new Float32Array(rig.count);
    const collarZ = new Float32Array(rig.count);
    const collarBuckets = new Map<string, number[]>();

    for (let b = 0; b < rig.count; b++) {
      const p = rig.parent[b];
      if (p >= 0 && rig.order[b] === rig.order[p]) {
        const prevChild = mainChild[p];
        if (prevChild < 0 || rig.radiusHead[b] > rig.radiusHead[prevChild]) mainChild[p] = b;
      }
      if (rig.order[b] === 0) {
        stemBones.push(b);
        collarX[b] = rig.headX[b];
        collarY[b] = rig.headY[b];
        collarZ[b] = rig.headZ[b];
        continue;
      }
      branchBones.push(b);
      let rootB = b;
      while (rig.parent[rootB] >= 0 && rig.order[rig.parent[rootB]] > 0) rootB = rig.parent[rootB];
      collarX[b] = rig.headX[rootB];
      collarY[b] = rig.headY[rootB];
      collarZ[b] = rig.headZ[rootB];
      const key = `${Math.round(collarX[b] * 20)},${Math.round(collarY[b] * 20)},${Math.round(collarZ[b] * 20)}`;
      let arr = collarBuckets.get(key);
      if (!arr) collarBuckets.set(key, (arr = []));
      arr.push(b);
    }
    return { stemBones, branchBones, mainChild, collarX, collarY, collarZ, collarBuckets };
  });
}

/**
 * Bind vertex buffers (`wood`, `foliage` dabs/cards, `sheet`, `stroke`, or `palm`) to each variant's
 * `TreeBoneRig`, returning a `Float32Array` of `[boneIndex, boneT]` pairs (`size = 2`) for attribute `aBone`.
 * When `vertexNodes` (from `Pieces.vertexNodes`) is provided, vertices bind strictly within their own
 * topological limb/frond/stem bone chain so sibling arms or neighboring boughs can never tear a leaf/sheet.
 * `how.lookups`: the rigs' lookups (`boneRigLookups`), worked out once for several calls; `how.out`: written into.
 * Each vertex is bound by its own variant (`aLimb.w`), so variants' pieces bound apart are bound as laid together.
 */
export function bindPiecesToBoneRig(
  attributes: Record<string, { array: Float32Array; size: number }>,
  rigs: readonly TreeBoneRig[],
  kind: "wood" | "foliage" | "sheet" | "stroke" | "palm",
  vertexNodes?: Int32Array,
  how: { lookups?: VariantLookup[]; out?: Float32Array } = {},
): Float32Array {
  const posAttr = attributes.position;
  const limbAttr = attributes.aLimb;
  if (!posAttr || !limbAttr) return new Float32Array(0);
  const pos = posAttr.array;
  const limb = limbAttr.array;
  const vCount = pos.length / 3;
  // (Into `out` where given (its first `vCount` pairs: every one written), else a new array.)
  const out = how.out ? how.out.subarray(0, vCount * 2) : new Float32Array(vCount * 2);
  if (vCount === 0) return out;

  const wood = attributes.aWood?.array ?? null;
  const uv = attributes.aUv?.array ?? null;
  const dab = attributes.aDab?.array ?? null;
  const tangent = attributes.aTangent?.array ?? null;
  const spine = attributes.aSpine?.array ?? null;

  const lookups = how.lookups ?? boneRigLookups(rigs);
  const project = (
    rig: TreeBoneRig,
    px: number,
    py: number,
    pz: number,
    candidates: readonly number[],
    prefOrder: number,
  ): [number, number] => {
    let bestB = candidates.length > 0 ? candidates[0] : 0;
    let bestT = 0;
    let bestD2 = Infinity;
    for (let k = 0; k < candidates.length; k++) {
      const b = candidates[k];
      const hx = rig.headX[b];
      const hy = rig.headY[b];
      const hz = rig.headZ[b];
      const dx = rig.tailX[b] - hx;
      const dy = rig.tailY[b] - hy;
      const dz = rig.tailZ[b] - hz;
      const l2 = dx * dx + dy * dy + dz * dz;
      const t = l2 > 1e-10 ? clamp(((px - hx) * dx + (py - hy) * dy + (pz - hz) * dz) / l2, 0, 1) : 0;
      const qx = hx + dx * t - px;
      const qy = hy + dy * t - py;
      const qz = hz + dz * t - pz;
      let d2 = qx * qx + qy * qy + qz * qz;
      if (prefOrder >= 0 && rig.order[b] === prefOrder) d2 = Math.max(0, d2 - 0.0004);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestB = b;
        bestT = t;
      }
    }
    return [bestB, bestT];
  };

  const chainFor = (rig: TreeBoneRig, lk: VariantLookup, b0: number, allowStem: boolean): number[] => {
    if (allowStem && rig.order[b0] === 0) {
      return lk.stemBones.length > 0 ? lk.stemBones : [b0];
    }
    const chain: number[] = [];
    let cur = b0;
    while (cur >= 0) {
      chain.push(cur);
      const p = rig.parent[cur];
      if (p < 0 || (!allowStem && rig.order[cur] > 0 && rig.order[p] === 0)) break;
      cur = p;
    }
    let child = lk.mainChild[b0];
    while (child >= 0) {
      chain.push(child);
      child = lk.mainChild[child];
    }
    return chain.length > 0 ? chain : [b0];
  };

  let lastPx = NaN;
  let lastPy = NaN;
  let lastPz = NaN;
  let lastV = -1;
  let lastLimbY = NaN;
  let lastNode = -999;
  let lastOrder = -2;
  let lastBone = -1;
  let lastT = 0;

  for (let i = 0; i < vCount; i++) {
    const lx = limb[4 * i];
    const ly = limb[4 * i + 1];
    const lz = limb[4 * i + 2];
    const v = Math.round(limb[4 * i + 3]);
    const vNode = vertexNodes ? vertexNodes[i] : -1;

    if (ly < -1.5 || vNode === -2 || v < 0 || v >= rigs.length || rigs[v].count === 0) {
      out[2 * i] = -1;
      out[2 * i + 1] = 0;
      continue;
    }

    const rig = rigs[v];
    const lk = lookups[v];
    let px = pos[3 * i];
    let py = pos[3 * i + 1];
    let pz = pos[3 * i + 2];

    if (kind === "stroke") {
      // Stroke trunk quads encode center `(0, top/2, 0)` and `aDab.y` `(-1 bottom .. +1 top)`.
      const yFactor = dab ? dab[4 * i + 1] * 0.5 + 0.5 : 0.5;
      const yVar = Math.max(0, py * 2 * yFactor);
      const [sb, st] = project(rig, 0, yVar, 0, lk.stemBones.length > 0 ? lk.stemBones : lk.branchBones, -1);
      out[2 * i] = sb;
      out[2 * i + 1] = st;
      continue;
    }

    if (kind === "sheet" && spine) {
      // All `SHEET_ACROSS` vertices on a sheet row map through their common centerline spine point.
      px += spine[3 * i];
      py += spine[3 * i + 1];
      pz += spine[3 * i + 2];
    } else if (kind === "foliage" && tangent && dab) {
      // Anchor each spray card strictly by its woody foot (`position - aTangent * half * 0.8`).
      const footOff = dab[4 * i + 2] * 0.8;
      px -= tangent[4 * i] * footOff;
      py -= tangent[4 * i + 1] * footOff;
      pz -= tangent[4 * i + 2] * footOff;
    }

    const prefOrder = wood ? Math.max(0, Math.round(wood[4 * i + 1])) : -1;
    const sameAnchor =
      kind === "sheet" || kind === "foliage"
        ? Math.abs(px - lastPx) < 1e-4 && Math.abs(py - lastPy) < 1e-4 && Math.abs(pz - lastPz) < 1e-4
        : px === lastPx && py === lastPy && pz === lastPz;
    if (
      sameAnchor &&
      v === lastV &&
      ly === lastLimbY &&
      vNode === lastNode &&
      prefOrder === lastOrder
    ) {
      out[2 * i] = lastBone;
      out[2 * i + 1] = lastT;
      continue;
    }

    let res: [number, number];
    const hasExactNode = vNode >= 0 && vNode < rig.nodeBone.length && rig.nodeBone[vNode] >= 0;

    if (kind === "foliage" && hasExactNode) {
      const b0 = rig.nodeBone[vNode];
      const p0 = rig.parent[b0];
      const cands = p0 >= 0 && rig.order[p0] === rig.order[b0] ? [b0, p0] : [b0];
      res = project(rig, px, py, pz, cands, -1);
    } else if (kind === "sheet" && hasExactNode) {
      const b0 = rig.nodeBone[vNode];
      res = project(rig, px, py, pz, chainFor(rig, lk, b0, rig.order[b0] === 0), -1);
    } else if (kind === "wood" && hasExactNode) {
      const b0 = rig.nodeBone[vNode];
      const p0 = rig.parent[b0];
      const cands = p0 >= 0 ? [b0, p0] : [b0];
      res = project(rig, px, py, pz, cands, -1);
    } else if (kind === "palm" && hasExactNode && !(uv !== null && Math.round(uv[4 * i + 2]) === 2)) {
      const b0 = rig.nodeBone[vNode];
      res = project(rig, px, py, pz, chainFor(rig, lk, b0, false), -1);
    } else {
      const isSkirt = kind === "palm" && uv !== null && Math.round(uv[4 * i + 2]) === 2;
      const onStem = ly < -0.5 || isSkirt || prefOrder === 0 || lk.branchBones.length === 0;
      if (onStem) {
        res = project(rig, px, py, pz, lk.stemBones.length > 0 ? lk.stemBones : lk.branchBones, -1);
      } else {
        const key = `${Math.round(lx * 20)},${Math.round(ly * 20)},${Math.round(lz * 20)}`;
        let candidates = lk.collarBuckets.get(key);
        if (!candidates || candidates.length === 0) {
          const near: number[] = [];
          for (const b of lk.branchBones) {
            if (Math.hypot(lk.collarX[b] - lx, lk.collarY[b] - ly, lk.collarZ[b] - lz) <= 0.25) near.push(b);
          }
          candidates = near.length > 0 ? near : lk.branchBones;
        }
        res = project(rig, px, py, pz, candidates, prefOrder);
      }
    }

    out[2 * i] = res[0];
    out[2 * i + 1] = res[1];
    lastPx = px;
    lastPy = py;
    lastPz = pz;
    lastV = v;
    lastLimbY = ly;
    lastNode = vNode;
    lastOrder = prefOrder;
    lastBone = res[0];
    lastT = res[1];
  }

  return out;
}

export interface SkeletonWindState {
  boneCount: number;
  thetaX: Float32Array;
  thetaZ: Float32Array;
  thTwist: Float32Array;
  velX: Float32Array;
  velZ: Float32Array;
  cumThetaX: Float32Array;
  cumThetaZ: Float32Array;
  cumOmegaX: Float32Array;
  cumOmegaY: Float32Array;
  cumOmegaZ: Float32Array;
  tailDispX: Float32Array;
  tailDispY: Float32Array;
  tailDispZ: Float32Array;
  headDispX: Float32Array;
  headDispY: Float32Array;
  headDispZ: Float32Array;
  alphaX: Float32Array;
  alphaZ: Float32Array;
}

export interface SkeletonWindStepInput {
  windDirX: number;
  windDirZ: number;
  windSpeed: number;
  gustTheta: number;
  retention: number;
  stiffness: number;
  shelter?: number;
  localFX?: number;
  localFZ?: number;
  forces?: readonly WindForce[];
  treeOrigin?: readonly [number, number, number];
  hasStump?: boolean;
  heightScale?: number;
  architecture?: Architecture;
  dt: number;
}

export function createSkeletonWindState(boneCount: number): SkeletonWindState {
  return {
    boneCount,
    thetaX: new Float32Array(boneCount),
    thetaZ: new Float32Array(boneCount),
    thTwist: new Float32Array(boneCount),
    velX: new Float32Array(boneCount),
    velZ: new Float32Array(boneCount),
    cumThetaX: new Float32Array(boneCount),
    cumThetaZ: new Float32Array(boneCount),
    cumOmegaX: new Float32Array(boneCount),
    cumOmegaY: new Float32Array(boneCount),
    cumOmegaZ: new Float32Array(boneCount),
    tailDispX: new Float32Array(boneCount),
    tailDispY: new Float32Array(boneCount),
    tailDispZ: new Float32Array(boneCount),
    headDispX: new Float32Array(boneCount),
    headDispY: new Float32Array(boneCount),
    headDispZ: new Float32Array(boneCount),
    alphaX: new Float32Array(boneCount),
    alphaZ: new Float32Array(boneCount),
  };
}

/**
 * Exact CPU mirror of the 3-stage 3D `SO(3)` GPU skeletal wind cascade (`treeWindStep`):
 *   1. Reverse pass (`n-1 .. 0`): 3D Vogel aerodynamic drag + crosswind vortex sway + canopy lift
 *      accumulates inward via `mHere = 0.9 * childM + cross(B, 0.5 * ownF + childF)`, projected onto local swing axes `(e1, e2)`.
 *   2. Forward pass (`0 .. n-1`): damped symplectic spring-dampers (`th1, th2, v1, v2`), inertial whip,
 *      and full 3D quaternion rotation composition + Rodrigues FK (`tailDisp`, `cumOmega`).
 */
export function stepTreeSkeletonCpu(
  state: SkeletonWindState,
  packedRig: Float32Array,
  input: SkeletonWindStepInput,
): void {
  const n = state.boneCount;
  if (n === 0) return;

  const {
    windDirX,
    windDirZ,
    windSpeed,
    gustTheta,
    retention,
    stiffness,
    shelter = 1,
    localFX = 0,
    localFZ = 0,
    forces,
    treeOrigin,
    hasStump = false,
    heightScale = 1,
    architecture,
    dt,
  } = input;

  const origX = treeOrigin ? treeOrigin[0] : 0;
  const origY = treeOrigin ? treeOrigin[1] : 0;
  const origZ = treeOrigin ? treeOrigin[2] : 0;
  const stride = packedRig.length >= n * BONE_RIG_VEC4_STRIDE * 4 ? BONE_RIG_VEC4_STRIDE * 4 : 12;

  const wLen = Math.hypot(windDirX, windDirZ) || 1;
  const wx = windDirX / wLen;
  const wz = windDirZ / wLen;
  const perpX = -wz;
  const perpZ = wx;
  const ws = Math.max(0, windSpeed);
  const dampMul = Math.min(1.0, ws * 0.08);
  const ret = clamp(retention, 0, 1);
  const sh = clamp(shelter, 0, 1);
  const stiff = clamp(stiffness, 0, 1);
  const flexMul = 1 - 0.52 * stiff;
  const freqMul = 1 + 0.28 * stiff;
  const hScale = Math.max(heightScale, 0.25);

  const childFX = new Float64Array(n);
  const childFY = new Float64Array(n);
  const childFZ = new Float64Array(n);
  const childMX = new Float64Array(n);
  const childMY = new Float64Array(n);
  const childMZ = new Float64Array(n);
  const totM1 = new Float64Array(n);
  const totM2 = new Float64Array(n);
  const totMTwist = new Float64Array(n);

  // Stage 1: Outward -> Inward 3D force & cross-product moment cascade.
  for (let b = n - 1; b >= 0; b--) {
    const o = b * stride;
    const hx = packedRig[o + 0];
    const hy = packedRig[o + 1];
    const hz = packedRig[o + 2];
    const parent = Math.round(packedRig[o + 3]);
    const tx = packedRig[o + 4];
    const ty = packedRig[o + 5];
    const tz = packedRig[o + 6];
    const exposedSail = packedRig[o + 7];
    const woodArea = packedRig[o + 8];
    const meta = packedRig[o + 11];

    const hashCode = Math.floor(meta / 32.0);
    const rem = meta - hashCode * 32.0;
    const ordClass = Math.floor(rem / 8.0);
    const boneHash = hashCode / 255.0;

    const bx = tx - hx;
    const by = ty - hy;
    const bz = tz - hz;
    const [e1x, e1y, e1z, e2x, e2y, e2z, lenB] = boneSwingBasisCpu(bx, by, bz);
    const invL = lenB > 1e-6 ? 1 / lenB : 0;
    const ux = bx * invL;
    const uy = by * invL;
    const uz = bz * invL;
    const weepK = clamp((-uy - 0.32) / 0.55, 0, 1);

    const mx = 0.5 * (hx + tx);
    const my = 0.5 * (hy + ty);
    const mz = 0.5 * (hz + tz);
    const uBone = ws * evalWindHeightProfileCpu(Math.max(0.25, my * hScale));
    const qDyn = evalAeroPressureCpu(uBone);
    const phaseB = gustTheta + (mx * wx + mz * wz) * 0.35 - my * weepK * 0.55;
    const gustB = evalGustEnvelopeCpu(phaseB, boneHash * 0.5);
    const gDrive = evalGustDriveCpu(gustB);
    const turbAmp = (ordClass >= 2 ? 0.24 : 0.05) * Math.min(1, ws / (ordClass >= 2 ? 4.5 : 6.0));
    const turbB = turbAmp * Math.sin(phaseB * 2.7 + boneHash * 6.283185);
    const driveB = Math.max(0.02, gDrive + turbB) * sh;

    const swayAmp = ordClass >= 2 ? 0.16 : ordClass >= 1 ? 0.11 : 0.04;
    const swayCross = swayAmp * gDrive * Math.sin(phaseB * 1.93 + boneHash * 6.283185) * sh;
    const intoWind = Math.max(0, -(ux * wx + uz * wz));
    const liftY = (0.11 * gustB + 0.2 * intoWind * (1 - weepK)) * qDyn * driveB;

    const effArea = ret * exposedSail + woodArea;
    const wvx = e1x * state.velX[b] + e2x * state.velZ[b];
    const wvy = e1y * state.velX[b] + e2y * state.velZ[b];
    const wvz = e1z * state.velX[b] + e2z * state.velZ[b];
    const tipVx = (wvy * bz - wvz * by) * 0.35;
    const tipVy = (wvz * bx - wvx * bz) * 0.35;
    const tipVz = (wvx * by - wvy * bx) * 0.35;

    let cfX = 0;
    let cfY = 0;
    let cfZ = 0;
    if (forces && forces.length > 0) {
      const cf = evalBoneContactForcesCpu(origX + mx, origY + my * hScale, origZ + mz, forces);
      cfX = cf.fx;
      cfY = cf.fy;
      cfZ = cf.fz;
    }

    const ownFx = effArea * ((wx * driveB + perpX * swayCross) * qDyn + localFX * 0.12 - tipVx * dampMul) + cfX;
    const ownFy = effArea * (liftY - tipVy * dampMul) + cfY;
    const ownFz = effArea * ((wz * driveB + perpZ * swayCross) * qDyn + localFZ * 0.12 - tipVz * dampMul) + cfZ;

    const cpOffX = stride >= 16 ? packedRig[o + 12] : 0.5 * bx;
    const cpOffY = stride >= 16 ? packedRig[o + 13] : 0.5 * by;
    const cpOffZ = stride >= 16 ? packedRig[o + 14] : 0.5 * bz;
    const cpX = 0.5 * bx + (cpOffX - 0.5 * bx) * ret;
    const cpY = 0.5 * by + (cpOffY - 0.5 * by) * ret;
    const cpZ = 0.5 * bz + (cpOffZ - 0.5 * bz) * ret;

    const mHereX = childMX[b] * 0.9 + (cpY * ownFz - cpZ * ownFy) + (by * childFZ[b] - bz * childFY[b]);
    const mHereY = childMY[b] * 0.9 + (cpZ * ownFx - cpX * ownFz) + (bz * childFX[b] - bx * childFZ[b]);
    const mHereZ = childMZ[b] * 0.9 + (cpX * ownFy - cpY * ownFx) + (bx * childFY[b] - by * childFX[b]);

    totM1[b] = mHereX * e1x + mHereY * e1y + mHereZ * e1z;
    totM2[b] = mHereX * e2x + mHereY * e2y + mHereZ * e2z;
    totMTwist[b] = mHereX * ux + mHereY * uy + mHereZ * uz;

    if (parent >= 0 && parent < n) {
      childFX[parent] += ownFx + childFX[b];
      childFY[parent] += ownFy + childFY[b];
      childFZ[parent] += ownFz + childFZ[b];
      childMX[parent] += mHereX;
      childMY[parent] += mHereY;
      childMZ[parent] += mHereZ;
    }
  }

  // Stage 2 + 3: Forward symplectic spring integration + 3D SO(3) Rodrigues FK.
  const cDt = Math.min(Math.max(dt, 0), 0.05);
  const hStep = 0.5 * cDt;

  for (let b = 0; b < n; b++) {
    const o = b * stride;
    const hx = packedRig[o + 0];
    const hy = packedRig[o + 1];
    const hz = packedRig[o + 2];
    const parent = Math.round(packedRig[o + 3]);
    const tx = packedRig[o + 4];
    const ty = packedRig[o + 5];
    const tz = packedRig[o + 6];
    const omega = Math.min(packedRig[o + 9] * freqMul, 36.0);
    const compliance = packedRig[o + 10];
    const meta = packedRig[o + 11];

    const bx = tx - hx;
    const by = ty - hy;
    const bz = tz - hz;
    const [e1x, e1y, e1z, e2x, e2y, e2z, lenB] = boneSwingBasisCpu(bx, by, bz);
    const invL = lenB > 1e-6 ? 1 / lenB : 0;
    const ux = bx * invL;
    const uy = by * invL;
    const uz = bz * invL;

    const hashCode = Math.floor(meta / 32.0);
    const rem = meta - hashCode * 32.0;
    const ordClass = Math.floor(rem / 8.0);
    const maxRad = Math.max(0.004, rem - ordClass * 8.0);
    const torsionCompliance = stride >= 16 ? packedRig[o + 15] : compliance * (ordClass === 0 ? 0.22 : 0.65);

    const pinnedStump = hasStump && ordClass === 0 && ty <= RAILE_BH + 0.02;
    const rawEq1 = totM1[b] * compliance * flexMul;
    const rawEq2 = totM2[b] * compliance * flexMul;
    const eqLen = Math.hypot(rawEq1, rawEq2);
    const softScale = eqLen > 1e-6 ? 1 / (1 + eqLen / maxRad) : 1;
    const eq1 = pinnedStump ? 0 : rawEq1 * softScale;
    const eq2 = pinnedStump ? 0 : rawEq2 * softScale;

    const rawTwist = totMTwist[b] * torsionCompliance * flexMul;
    const maxTwist = maxRad * 0.65;
    const targetTwist = rawTwist / (1 + Math.abs(rawTwist) / maxTwist);

    if (pinnedStump) {
      state.thetaX[b] = 0;
      state.thetaZ[b] = 0;
      state.thTwist[b] = 0;
      state.velX[b] = 0;
      state.velZ[b] = 0;
      state.alphaX[b] = 0;
      state.alphaZ[b] = 0;
    } else if (cDt <= 1e-5) {
      state.thetaX[b] = eq1;
      state.thetaZ[b] = eq2;
      state.thTwist[b] = targetTwist;
      state.velX[b] = 0;
      state.velZ[b] = 0;
      state.alphaX[b] = 0;
      state.alphaZ[b] = 0;
    } else {
      const isPend = ordClass >= 2 && by < -0.45 * lenB;
      const archConifer = architecture === "conifer";
      const archPalm = architecture === "palm";
      const zeta = isPend
        ? 0.18
        : ordClass === 0
          ? archConifer
            ? 0.12
            : archPalm
              ? 0.14
              : 0.17 + 0.05 * stiff
          : ordClass === 1
            ? archConifer
              ? 0.14
              : 0.17
            : 0.16;
      const w2 = omega * omega;
      const d = 2 * zeta * omega;
      const pAx = parent >= 0 ? clamp(state.alphaX[parent], -12, 12) : 0;
      const pAz = parent >= 0 ? clamp(state.alphaZ[parent], -12, 12) : 0;
      let th1 = state.thetaX[b];
      let th2 = state.thetaZ[b];
      let v1 = state.velX[b];
      let v2 = state.velZ[b];
      let ax = 0;
      let az = 0;
      const thLim = maxRad * 1.15;
      for (let s = 0; s < 2; s++) {
        ax = w2 * (eq1 - th1) - d * v1 - 0.05 * pAx;
        az = w2 * (eq2 - th2) - d * v2 - 0.05 * pAz;
        v1 += ax * hStep;
        v2 += az * hStep;
        th1 += v1 * hStep;
        th2 += v2 * hStep;
      }
      const thNorm = Math.hypot(th1, th2);
      if (thNorm > thLim) {
        const s = thLim / thNorm;
        th1 *= s;
        th2 *= s;
        v1 *= 0.5;
        v2 *= 0.5;
      }
      state.thetaX[b] = th1;
      state.thetaZ[b] = th2;
      state.velX[b] = v1;
      state.velZ[b] = v2;
      state.alphaX[b] = ax;
      state.alphaZ[b] = az;

      const twistAlpha = 1 - Math.exp(-Math.min(omega, 24) * 0.65 * cDt);
      state.thTwist[b] = clamp(state.thTwist[b] + (targetTwist - state.thTwist[b]) * twistAlpha, -maxTwist, maxTwist);
    }

    const th1 = state.thetaX[b];
    const th2 = state.thetaZ[b];
    const thTwist = state.thTwist[b];
    const dOx = e1x * th1 + e2x * th2 + ux * thTwist;
    const dOy = e1y * th1 + e2y * th2 + uy * thTwist;
    const dOz = e1z * th1 + e2z * th2 + uz * thTwist;

    const [cx, cy, cz] =
      parent >= 0
        ? composeRotVecCpu(state.cumOmegaX[parent], state.cumOmegaY[parent], state.cumOmegaZ[parent], dOx, dOy, dOz)
        : [dOx, dOy, dOz];
    state.cumOmegaX[b] = cx;
    state.cumOmegaY[b] = cy;
    state.cumOmegaZ[b] = cz;
    state.cumThetaX[b] = cx;
    state.cumThetaZ[b] = cz;

    const hdX = parent >= 0 ? state.tailDispX[parent] : 0;
    const hdY = parent >= 0 ? state.tailDispY[parent] : 0;
    const hdZ = parent >= 0 ? state.tailDispZ[parent] : 0;
    state.headDispX[b] = hdX;
    state.headDispY[b] = hdY;
    state.headDispZ[b] = hdZ;

    const [ax, ay, az] = rotateVec3DispCpu(bx, by, bz, cx, cy, cz);
    state.tailDispX[b] = hdX + ax;
    state.tailDispY[b] = hdY + ay;
    state.tailDispZ[b] = hdZ + az;
  }
}

/**
 * Evaluate exact 3D skinned displacement (in variant coordinates) for point `pVar` bound to `(boneIdx, boneT)`.
 */
export function evalBoneSkinnedDispCpu(
  state: SkeletonWindState,
  rig: TreeBoneRig,
  pVarX: number,
  pVarY: number,
  pVarZ: number,
  boneIdx: number,
  boneT: number,
): [number, number, number] {
  if (boneIdx < 0 || boneIdx >= rig.count) return [0, 0, 0];
  const p = rig.parent[boneIdx];
  const hx = rig.headX[boneIdx];
  const hy = rig.headY[boneIdx];
  const hz = rig.headZ[boneIdx];
  const spineOrigX = hx + (rig.tailX[boneIdx] - hx) * boneT;
  const spineOrigY = hy + (rig.tailY[boneIdx] - hy) * boneT;
  const spineOrigZ = hz + (rig.tailZ[boneIdx] - hz) * boneT;

  const spineDispX = state.headDispX[boneIdx] + (state.tailDispX[boneIdx] - state.headDispX[boneIdx]) * boneT;
  const spineDispY = state.headDispY[boneIdx] + (state.tailDispY[boneIdx] - state.headDispY[boneIdx]) * boneT;
  const spineDispZ = state.headDispZ[boneIdx] + (state.tailDispZ[boneIdx] - state.headDispZ[boneIdx]) * boneT;

  const pOx = p >= 0 ? state.cumOmegaX[p] : 0;
  const pOy = p >= 0 ? state.cumOmegaY[p] : 0;
  const pOz = p >= 0 ? state.cumOmegaZ[p] : 0;
  const ox = pOx + (state.cumOmegaX[boneIdx] - pOx) * boneT;
  const oy = pOy + (state.cumOmegaY[boneIdx] - pOy) * boneT;
  const oz = pOz + (state.cumOmegaZ[boneIdx] - pOz) * boneT;

  const [rx, ry, rz] = rotateVec3DispCpu(pVarX - spineOrigX, pVarY - spineOrigY, pVarZ - spineOrigZ, ox, oy, oz);
  return [spineDispX + rx, spineDispY + ry, spineDispZ + rz];
}

/**
 * Transform a `TreeBoneRig` from variant frame (m) into world space (m), applying optional solved wind pose.
 */
export function transformBoneRigToWorld(
  rig: TreeBoneRig,
  fit: BonePlacementFit,
  windState?: SkeletonWindState | null,
): WorldBoneRig {
  const n = rig.count;
  const headX = new Float32Array(n);
  const headY = new Float32Array(n);
  const headZ = new Float32Array(n);
  const tailX = new Float32Array(n);
  const tailY = new Float32Array(n);
  const tailZ = new Float32Array(n);

  for (let b = 0; b < n; b++) {
    const hdx = windState ? windState.headDispX[b] : 0;
    const hdy = windState ? windState.headDispY[b] : 0;
    const hdz = windState ? windState.headDispZ[b] : 0;
    const tdx = windState ? windState.tailDispX[b] : 0;
    const tdy = windState ? windState.tailDispY[b] : 0;
    const tdz = windState ? windState.tailDispZ[b] : 0;

    const h = fitToWorld(fit, [rig.headX[b] + hdx, rig.headY[b] + hdy, rig.headZ[b] + hdz]);
    const t = fitToWorld(fit, [rig.tailX[b] + tdx, rig.tailY[b] + tdy, rig.tailZ[b] + tdz]);
    headX[b] = h[0];
    headY[b] = h[1];
    headZ[b] = h[2];
    tailX[b] = t[0];
    tailY[b] = t[1];
    tailZ[b] = t[2];
  }

  return {
    headX,
    headY,
    headZ,
    tailX,
    tailY,
    tailZ,
    radiusScale: fit.size.trunkRadius / Math.max(fit.grown.trunkRadius, 0.001),
  };
}
