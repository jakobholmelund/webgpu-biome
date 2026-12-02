// Unreal-style 3D octahedral bone overlay for `lab:trees`.
// Renders each bone in `TreeBoneRig` as a faceted tapered octahedron with crisp ridge outlines
// and terminal tip markers, and steps the exact same bottom-up leaf-to-trunk aerodynamic cascade
// (`stepTreeSkeletonCpu`) per frame so the debug skeleton moves in lockstep with live wind.

import * as THREE from "three/webgpu";
import {
  type BonePlacementFit,
  type GrownTree,
  type Placement,
  type SkeletonWindState,
  type TreeBoneRig,
  type TreeSpecies,
  buildTreeBoneRig,
  createSkeletonWindState,
  evalTreeSpeciesPhenology,
  evalWorldGustPhaseCpu,
  packVariantBoneRig,
  stepTreeSkeletonCpu,
  transformBoneRigToWorld,
} from "../src/index";

export type BoneOverlayMode = "rig" | "raw";
export type BoneColorMode = "ue" | "order" | "sail";

export interface BoneOverlayOptions {
  placements: readonly Placement[];
  grown: readonly GrownTree[];
  speciesIndices: readonly number[];
  species: readonly TreeSpecies[];
  mode: BoneOverlayMode;
  colorMode: BoneColorMode;
  maxBones: number;
  xray: boolean;
  focusX: number;
  focusZ: number;
  maxTrees?: number;
}

export interface BoneOverlayUpdateParams {
  dt: number;
  windX: number;
  windZ: number;
  windSpeed: number;
  gustPhase: number;
  leafDay: number | null;
  species: readonly TreeSpecies[];
}

export interface BoneOverlayStats {
  treesShown: number;
  totalBones: number;
  bonesPerPrimary: number;
  rawPerPrimary: number;
  maxDepth: number;
  workgroupKB: number;
  sailCoveragePct: number;
}

export interface BoneOverlayController {
  group: THREE.Group;
  stats: BoneOverlayStats;
  update(params: BoneOverlayUpdateParams): void;
  dispose(): void;
}

const ORDER_HEX = [
  [0.52, 0.34, 0.96], // O0 trunk
  [0.24, 0.56, 0.98], // O1 primary bough
  [0.06, 0.74, 0.86], // O2 secondary branch
  [0.96, 0.64, 0.12], // O3+ twig/tip
] as const;

const ORTHO_FALLBACK_A = [1, 0, 0] as const;
const ORTHO_FALLBACK_B = [0, 0, 1] as const;

function basisAround(dx: number, dy: number, dz: number): [number, number, number, number, number, number] {
  const ref = Math.abs(dy) < 0.92 ? [0, 1, 0] : Math.abs(dx) < 0.9 ? ORTHO_FALLBACK_A : ORTHO_FALLBACK_B;
  let ux = ref[1] * dz - ref[2] * dy;
  let uy = ref[2] * dx - ref[0] * dz;
  let uz = ref[0] * dy - ref[1] * dx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;
  return [ux, uy, uz, vx, vy, vz];
}

function boneBaseColor(rig: TreeBoneRig, b: number, colorMode: BoneColorMode): [number, number, number] {
  if (colorMode === "ue") {
    return rig.order[b] === 0 ? [0.16, 0.25, 0.36] : [0.11, 0.18, 0.27];
  }
  if (colorMode === "order") {
    const row = ORDER_HEX[Math.min(rig.order[b], ORDER_HEX.length - 1)];
    return [row[0], row[1], row[2]];
  }
  const sail = rig.exposedSailArea[b];
  if (sail <= 1e-4) return [0.22, 0.28, 0.36];
  const t = Math.min(1, sail / 1.4);
  if (t < 0.5) {
    const k = t * 2;
    return [0.15 + 0.04 * k, 0.55 + 0.3 * k, 0.42 - 0.12 * k];
  }
  const k = (t - 0.5) * 2;
  return [0.19 + 0.78 * k, 0.85 - 0.06 * k, 0.3 - 0.22 * k];
}

function ridgeColor(rig: TreeBoneRig, b: number, colorMode: BoneColorMode): [number, number, number] {
  if (colorMode === "ue") return [0.03, 0.05, 0.08];
  if (colorMode === "order") {
    const [r, g, bl] = boneBaseColor(rig, b, colorMode);
    return [Math.min(1, r * 1.15 + 0.08), Math.min(1, g * 1.15 + 0.08), Math.min(1, bl * 1.15 + 0.08)];
  }
  return rig.exposedSailArea[b] > 1e-4 ? [0.04, 0.08, 0.06] : [0.08, 0.11, 0.16];
}

function writeTriPos(
  arr: Float32Array | number[],
  cursor: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): number {
  arr[cursor++] = ax;
  arr[cursor++] = ay;
  arr[cursor++] = az;
  arr[cursor++] = bx;
  arr[cursor++] = by;
  arr[cursor++] = bz;
  arr[cursor++] = cx;
  arr[cursor++] = cy;
  arr[cursor++] = cz;
  return cursor;
}

function pushTriColors(
  col: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  cr: number,
  cg: number,
  cb: number,
) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  const shade = 0.55 + 0.45 * Math.max(0, Math.min(1, nx * 0.32 + ny * 0.72 + nz * 0.38 + 0.35));
  const fr = Math.min(1, cr * shade);
  const fg = Math.min(1, cg * shade);
  const fb = Math.min(1, cb * shade);
  col.push(fr, fg, fb, fr, fg, fb, fr, fg, fb);
}

function writeLinePos(
  arr: Float32Array | number[],
  cursor: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  arr[cursor++] = ax;
  arr[cursor++] = ay;
  arr[cursor++] = az;
  arr[cursor++] = bx;
  arr[cursor++] = by;
  arr[cursor++] = bz;
  return cursor;
}

function pushLineCol(lcol: number[], r: number, g: number, b: number) {
  lcol.push(r, g, b, r, g, b);
}

export function makeBoneOverlay(options: BoneOverlayOptions): BoneOverlayController {
  const { placements, grown, speciesIndices, species, mode, colorMode, maxBones, xray, focusX, focusZ } = options;
  const limit = options.maxTrees ?? 20;

  let chosen = placements.map((p, idx) => ({ p, idx, d2: (p.x - focusX) ** 2 + (p.z - focusZ) ** 2 }));
  chosen.sort((a, b) => a.d2 - b.d2);
  chosen = chosen.slice(0, limit);

  const rigCache = new Map<number, { rig: TreeBoneRig; packed: Float32Array }>();
  const rawCountCache = new Map<number, number>();
  const getVariantRig = (v: number): { rig: TreeBoneRig; packed: Float32Array } => {
    let hit = rigCache.get(v);
    if (!hit) {
      const tree = grown[v];
      const rig = buildTreeBoneRig(tree, { raw: mode === "raw", maxBones });
      const packed = packVariantBoneRig(rig, tree, !!tree.palm);
      hit = { rig, packed };
      rigCache.set(v, hit);
    }
    return hit;
  };

  interface TreeEntry {
    placement: Placement;
    fit: BonePlacementFit;
    speciesIdx: number;
    rig: TreeBoneRig;
    packed: Float32Array;
    windState: SkeletonWindState;
    activeBones: number[];
    halfW: Float32Array;
  }

  const entries: TreeEntry[] = [];
  const triPosInit: number[] = [];
  const triCol: number[] = [];
  const linePosInit: number[] = [];
  const lineCol: number[] = [];
  let tCurInit = 0;
  let lCurInit = 0;
  let totalBones = 0;

  const emitTreeGeometry = (
    entry: TreeEntry,
    worldRig: ReturnType<typeof transformBoneRigToWorld>,
    triArr: Float32Array | number[],
    tStart: number,
    lineArr: Float32Array | number[],
    lStart: number,
    emitColors: boolean,
  ): [number, number] => {
    let tc = tStart;
    let lc = lStart;
    const { rig, activeBones, halfW } = entry;
    for (let k = 0; k < activeBones.length; k++) {
      const b = activeBones[k];
      const hx = worldRig.headX[b];
      const hy = worldRig.headY[b];
      const hz = worldRig.headZ[b];
      const tx = worldRig.tailX[b];
      const ty = worldRig.tailY[b];
      const tz = worldRig.tailZ[b];
      const vx = tx - hx;
      const vy = ty - hy;
      const vz = tz - hz;
      const len = Math.hypot(vx, vy, vz) || 1e-4;

      const dx = vx / len;
      const dy = vy / len;
      const dz = vz / len;
      const [ux, uy, uz, wx, wy, wz] = basisAround(dx, dy, dz);
      const hw = halfW[k];
      const waistAlong = len * 0.16;
      const mx = hx + dx * waistAlong;
      const my = hy + dy * waistAlong;
      const mz = hz + dz * waistAlong;

      const rx0 = mx + ux * hw;
      const rx1 = mx + wx * hw;
      const rx2 = mx - ux * hw;
      const rx3 = mx - wx * hw;
      const ry0 = my + uy * hw;
      const ry1 = my + wy * hw;
      const ry2 = my - uy * hw;
      const ry3 = my - wy * hw;
      const rz0 = mz + uz * hw;
      const rz1 = mz + wz * hw;
      const rz2 = mz - uz * hw;
      const rz3 = mz - wz * hw;
      const rxs = [rx0, rx1, rx2, rx3];
      const rys = [ry0, ry1, ry2, ry3];
      const rzs = [rz0, rz1, rz2, rz3];

      const [br, bg, bb] = emitColors ? boneBaseColor(rig, b, colorMode) : [0, 0, 0];
      const [lr, lg, lb] = emitColors ? ridgeColor(rig, b, colorMode) : [0, 0, 0];

      for (let s = 0; s < 4; s++) {
        const s1 = (s + 1) & 3;
        tc = writeTriPos(triArr, tc, hx, hy, hz, rxs[s1], rys[s1], rzs[s1], rxs[s], rys[s], rzs[s]);
        if (emitColors) pushTriColors(triCol, hx, hy, hz, rxs[s1], rys[s1], rzs[s1], rxs[s], rys[s], rzs[s], br, bg, bb);

        tc = writeTriPos(triArr, tc, tx, ty, tz, rxs[s], rys[s], rzs[s], rxs[s1], rys[s1], rzs[s1]);
        if (emitColors) pushTriColors(triCol, tx, ty, tz, rxs[s], rys[s], rzs[s], rxs[s1], rys[s1], rzs[s1], br, bg, bb);

        lc = writeLinePos(lineArr, lc, hx, hy, hz, rxs[s], rys[s], rzs[s]);
        lc = writeLinePos(lineArr, lc, rxs[s], rys[s], rzs[s], tx, ty, tz);
        lc = writeLinePos(lineArr, lc, rxs[s], rys[s], rzs[s], rxs[s1], rys[s1], rzs[s1]);
        if (emitColors) {
          pushLineCol(lineCol, lr, lg, lb);
          pushLineCol(lineCol, lr, lg, lb);
          pushLineCol(lineCol, lr, lg, lb);
        }
      }

      const jr = Math.max(0.008, Math.min(0.03, hw * 0.65));
      const writeJoint = (jx: number, jy: number, jz: number, tint: readonly [number, number, number]) => {
        lc = writeLinePos(lineArr, lc, jx - jr, jy, jz, jx + jr, jy, jz);
        lc = writeLinePos(lineArr, lc, jx, jy - jr, jz, jx, jy + jr, jz);
        lc = writeLinePos(lineArr, lc, jx, jy, jz - jr, jx, jy, jz + jr);
        if (emitColors) {
          pushLineCol(lineCol, tint[0], tint[1], tint[2]);
          pushLineCol(lineCol, tint[0], tint[1], tint[2]);
          pushLineCol(lineCol, tint[0], tint[1], tint[2]);
        }
      };
      const jointRgb =
        colorMode === "ue"
          ? ([0.72, 0.9, 1.0] as const)
          : colorMode === "sail" && rig.exposedSailArea[b] > 1e-4
            ? ([0.98, 0.94, 0.35] as const)
            : ([0.92, 0.95, 1.0] as const);
      writeJoint(hx, hy, hz, jointRgb);
      if (rig.isTip[b]) writeJoint(tx, ty, tz, jointRgb);
    }
    return [tc, lc];
  };

  for (const { p } of chosen) {
    const tree = grown[p.variant];
    if (!tree) continue;
    const { rig, packed } = getVariantRig(p.variant);
    if (rig.count === 0) continue;

    const fit: BonePlacementFit = {
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      mirror: p.mirror,
      leanX: p.leanX,
      leanZ: p.leanZ,
      size: p.size,
      grown: tree.size,
    };

    const restWorld = transformBoneRigToWorld(rig, fit);
    const activeBones: number[] = [];
    const widths: number[] = [];
    for (let b = 0; b < rig.count; b++) {
      const len = Math.hypot(
        restWorld.tailX[b] - restWorld.headX[b],
        restWorld.tailY[b] - restWorld.headY[b],
        restWorld.tailZ[b] - restWorld.headZ[b],
      );
      if (len < 1e-4) continue;
      const rWorld = ((rig.radiusHead[b] + rig.radiusTail[b]) * 0.5) * restWorld.radiusScale;
      activeBones.push(b);
      widths.push(Math.max(0.005, Math.min(0.044, len * 0.036 + rWorld * 0.22)));
    }

    const entry: TreeEntry = {
      placement: p,
      fit,
      speciesIdx: speciesIndices[p.variant] ?? 0,
      rig,
      packed,
      windState: createSkeletonWindState(rig.count),
      activeBones,
      halfW: new Float32Array(widths),
    };
    entries.push(entry);
    totalBones += rig.count;

    [tCurInit, lCurInit] = emitTreeGeometry(entry, restWorld, triPosInit, tCurInit, linePosInit, lCurInit, true);
  }

  const group = new THREE.Group();
  group.name = "bones";

  let faceAttr: THREE.Float32BufferAttribute | null = null;
  let lineAttr: THREE.Float32BufferAttribute | null = null;

  if (triPosInit.length > 0) {
    const faceGeo = new THREE.BufferGeometry();
    faceAttr = new THREE.Float32BufferAttribute(triPosInit, 3);
    faceGeo.setAttribute("position", faceAttr);
    faceGeo.setAttribute("color", new THREE.Float32BufferAttribute(triCol, 3));
    const faceMat = new THREE.MeshBasicNodeMaterial({
      vertexColors: true,
      fog: false,
      transparent: xray,
      opacity: xray ? 0.54 : 0.94,
      depthTest: !xray,
      depthWrite: !xray,
      polygonOffset: !xray,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const faceMesh = new THREE.Mesh(faceGeo, faceMat);
    faceMesh.frustumCulled = false;
    if (xray) faceMesh.renderOrder = 25;
    group.add(faceMesh);
  }

  if (linePosInit.length > 0) {
    const lineGeo = new THREE.BufferGeometry();
    lineAttr = new THREE.Float32BufferAttribute(linePosInit, 3);
    lineGeo.setAttribute("position", lineAttr);
    lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(lineCol, 3));
    const lineMat = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      fog: false,
      transparent: xray,
      opacity: xray ? 0.92 : 1.0,
      depthTest: !xray,
      depthWrite: !xray,
    });
    const lineSegs = new THREE.LineSegments(lineGeo, lineMat);
    lineSegs.frustumCulled = false;
    if (xray) lineSegs.renderOrder = 26;
    group.add(lineSegs);
  }

  const primary = chosen[0]?.p;
  const primaryRig = primary ? getVariantRig(primary.variant).rig : null;
  let sailCoveragePct = 0;
  if (primaryRig) {
    const primaryTree = grown[primary.variant];
    const directSet = new Set<number>();
    let covered = 0;
    for (let b = 0; b < primaryRig.count; b++) {
      if (primaryRig.clumpCount[b] > 0) directSet.add(b);
    }
    if (primaryTree.clumps.count > 0) {
      for (let c = 0; c < primaryTree.clumps.count; c++) {
        if (directSet.has(primaryRig.clumpBone[c])) covered++;
      }
      sailCoveragePct = Math.round((covered / primaryTree.clumps.count) * 100);
    } else {
      sailCoveragePct = 100;
    }
    if (!rawCountCache.has(primary.variant)) rawCountCache.set(primary.variant, Math.max(0, primaryTree.skeleton.count - 1));
  }

  const update = (params: BoneOverlayUpdateParams) => {
    if (!faceAttr && !lineAttr) return;
    const triArr = (faceAttr?.array ?? new Float32Array(0)) as Float32Array;
    const lineArr = (lineAttr?.array ?? new Float32Array(0)) as Float32Array;
    const wLen = Math.hypot(params.windX, params.windZ) || 1;
    const wx = params.windX / wLen;
    const wz = params.windZ / wLen;
    let tc = 0;
    let lc = 0;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const p = e.placement;
      const sp = params.species[e.speciesIdx] ?? species[e.speciesIdx];
      const retention = params.leafDay === null ? 1 : evalTreeSpeciesPhenology(sp, params.leafDay).retention;
      const yawC = Math.cos(p.yaw);
      const yawS = Math.sin(p.yaw);
      const dirVarX = (wx * yawC - wz * yawS) * p.mirror;
      const dirVarZ = wz * yawC + wx * yawS;
      const gustTheta = evalWorldGustPhaseCpu(p.x, p.z, wx, wz, params.gustPhase);

      stepTreeSkeletonCpu(e.windState, e.packed, {
        windDirX: dirVarX,
        windDirZ: dirVarZ,
        windSpeed: params.windSpeed,
        gustTheta,
        retention,
        stiffness: sp.stiffness,
        dt: params.dt,
      });

      const worldRig = transformBoneRigToWorld(e.rig, e.fit, e.windState);
      [tc, lc] = emitTreeGeometry(e, worldRig, triArr, tc, lineArr, lc, false);
    }

    if (faceAttr) faceAttr.needsUpdate = true;
    if (lineAttr) lineAttr.needsUpdate = true;
  };

  const dispose = () => {
    for (const child of group.children) {
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  };

  return {
    group,
    stats: {
      treesShown: chosen.length,
      totalBones,
      bonesPerPrimary: primaryRig?.count ?? 0,
      rawPerPrimary: primary ? (rawCountCache.get(primary.variant) ?? 0) : 0,
      maxDepth: primaryRig?.maxDepth ?? 0,
      workgroupKB: primaryRig ? +(primaryRig.workgroupBytes / 1024).toFixed(2) : 0,
      sailCoveragePct,
    },
    update,
    dispose,
  };
}

export function disposeBoneOverlay(controllerOrGroup: BoneOverlayController | THREE.Group) {
  if ("dispose" in controllerOrGroup && typeof controllerOrGroup.dispose === "function") {
    controllerOrGroup.dispose();
    return;
  }
  for (const child of (controllerOrGroup as THREE.Group).children) {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
  }
}
