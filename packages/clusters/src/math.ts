// CPU parity mirrors for Cluster-LOD frustum culling, BVH4/DAG cuts, backface cones,
// analytic screen-space barycentrics/derivatives, and reversed-Z IEEE-754 depth bitcast.

import {
  BONE_UNSKINNED,
  BVH4_NODE_BYTES,
  BVH_EMPTY_CHILD,
  BVH_LEAF_BIT,
  CLUSTER_DESC_BYTES,
  type ParsedCmesh,
  ROOT_PARENT_ERROR,
  decodeBvhLeafRef,
} from "./format.ts";

export interface ClusterInstanceTransform {
  x: number;
  y: number;
  z: number;
  /** Euler YXZ or quaternion? Use yaw/pitch/roll in radians (default 0) or explicit 4x4 column-major matrix. */
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** Uniform scale (default 1) or per-axis `[sx, sy, sz]`. */
  scale?: number | readonly [number, number, number];
  /** Optional explicit column-major 16-element matrix (overrides position/rotation/scale). */
  matrix?: ArrayLike<number>;
  /** Optional material/color tint seed (`(spIdx & 0xFF) | ((seedByte & 0xFF) << 8)` stored in `scaleInfo.w`). */
  materialId?: number;
  /** Prototype mesh index in multi-mesh assemblies (default `0`). */
  meshId?: number;
  /** Base index into the renderer's `boneTransforms` buffer for this tree/asset (default `0`). */
  boneBase?: number;
  /** Optional socket bone offset (`0..65534`) overriding per-cluster bones for modular sub-mesh parts (`0xFFFF` = none). */
  socketBoneIdx?: number;
  /** Conservative world-space bone sway radius padding (m) for multi-bone skinned meshes (`0` for static or socket-bound parts). */
  maxBoneDisp?: number;
}

export interface ClusterOrthoCameraLike {
  matrixWorldInverse: { elements: ArrayLike<number> };
  projectionMatrix: { elements: ArrayLike<number> };
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ClusterOrthoCameraSnapshot {
  viewProj: Float32Array; // 16 floats column-major
  frustumPlanes: Float32Array; // 24 floats (6 x vec4f inward-pointing normalized)
  worldPerTexel: number;
  width: number;
  height: number;
  reversedDepth: boolean;
}

export function multiplyMat4ColMajor(a: ArrayLike<number>, b: ArrayLike<number>, out: Float32Array): Float32Array {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4 + 0];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
    return out;
}


/**
 * Capture an orthographic camera snapshot (for sun-shadow DAG cuts compatible with `THREE.OrthographicCamera`).
 * Expects WebGPU clip depth (`z in [0, w]`): reversed-Z if `p[10] > 0`, forward-Z if `p[10] < 0`.
 */
export function captureClusterOrthoCamera(
  camera: ClusterOrthoCameraLike,
  width: number,
  height: number,
  reversedDepth?: boolean,
): ClusterOrthoCameraSnapshot {
  const vm = camera.matrixWorldInverse.elements;
  const p = camera.projectionMatrix.elements;
  const viewProj = new Float32Array(16);
  multiplyMat4ColMajor(p, vm, viewProj);
  const frustumPlanes = extractWebGpuFrustumPlanes(viewProj);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const worldPerTexel = Math.max(
    Math.abs(camera.right - camera.left) / w,
    Math.abs(camera.top - camera.bottom) / h,
    1e-6,
  );
  return {
    viewProj,
    frustumPlanes,
    worldPerTexel,
    width: w,
    height: h,
    reversedDepth: reversedDepth ?? (p[10] >= 0),
  };
}

export const INSTANCE_DESC_BYTES = 64; // 4 x vec4f (legacy/CPU packed stride)
export const INSTANCE_GPU_DESC_BYTES = 80; // 5 x vec4 (4 x vec4f transform/scale + 1 x vec4u assemblyInfo)
export const BONE_TRANSFORM_BYTES = 32; // 2 x vec4f: quat (x,y,z,w) + transAndGust (tx,ty,tz,gust)

/** Compute exact column-major 4x4 matrix inverse (used for `invViewProj` in voxel raycasting & resolve). */
export function invertMat4ColMajor(m: ArrayLike<number>, out = new Float32Array(16)): Float32Array {
  const n11 = m[0], n21 = m[1], n31 = m[2], n41 = m[3];
  const n12 = m[4], n22 = m[5], n32 = m[6], n42 = m[7];
  const n13 = m[8], n23 = m[9], n33 = m[10], n43 = m[11];
  const n14 = m[12], n24 = m[13], n34 = m[14], n44 = m[15];

  const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
  const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
  const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
  const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;

  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-24) {
    out.fill(0);
    out[0] = 1; out[5] = 1; out[10] = 1; out[15] = 1;
    return out;
  }
  const detInv = 1 / det;

  out[0] = t11 * detInv;
  out[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * detInv;
  out[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * detInv;
  out[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * detInv;

  out[4] = t12 * detInv;
  out[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * detInv;
  out[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * detInv;
  out[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * detInv;

  out[8] = t13 * detInv;
  out[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * detInv;
  out[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * detInv;
  out[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * detInv;

  out[12] = t14 * detInv;
  out[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * detInv;
  out[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * detInv;
  out[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * detInv;
  return out;
}

/**
 * Pack instances into GPU `InstanceDesc[]` (`80 B` per instance = 4 x vec4f transform/scale +
 * `assemblyInfo = vec4u(meshId, boneBase, socketBoneIdx, bitcast<u32>(maxBoneDisp))`).
 */
export function packClusterInstancesGpu(instances: readonly ClusterInstanceTransform[]): Uint8Array {
  const base64 = packClusterInstances(instances);
  const bytes = new Uint8Array(instances.length * INSTANCE_GPU_DESC_BYTES);
  const dv = new DataView(bytes.buffer);
  for (let i = 0; i < instances.length; i++) {
    const srcO = i * 16;
    const dstO = i * INSTANCE_GPU_DESC_BYTES;
    for (let k = 0; k < 16; k++) {
      dv.setFloat32(dstO + k * 4, base64[srcO + k], true);
    }
    const inst = instances[i];
    dv.setUint32(dstO + 64, (inst.meshId ?? 0) >>> 0, true);
    dv.setUint32(dstO + 68, (inst.boneBase ?? 0) >>> 0, true);
    dv.setUint32(dstO + 72, (inst.socketBoneIdx ?? BONE_UNSKINNED) & 0xffff, true);
    dv.setFloat32(dstO + 76, Math.max(0, inst.maxBoneDisp ?? 0), true);
  }
  return bytes;
}

/**
 * Pack instance transforms into `InstanceDesc[]` (`64 B` per instance: 3 affine rows `row0..row2`
 * + `scaleInfo = vec4f(maxScale, minScale, coneCullEnabled ? 1 : 0, materialId)`).
 */
export function packClusterInstances(instances: readonly ClusterInstanceTransform[]): Float32Array {
  const out = new Float32Array(instances.length * 16);
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    let m00: number, m01: number, m02: number, tx: number;
    let m10: number, m11: number, m12: number, ty: number;
    let m20: number, m21: number, m22: number, tz: number;

    if (inst.matrix) {
      const m = inst.matrix;
      // Column-major 4x4 -> row-major 3x4
      m00 = m[0]; m01 = m[4]; m02 = m[8];  tx = m[12];
      m10 = m[1]; m11 = m[5]; m12 = m[9];  ty = m[13];
      m20 = m[2]; m21 = m[6]; m22 = m[10]; tz = m[14];
    } else {
      const sx = Array.isArray(inst.scale) ? inst.scale[0] : (typeof inst.scale === "number" ? inst.scale : 1);
      const sy = Array.isArray(inst.scale) ? inst.scale[1] : (typeof inst.scale === "number" ? inst.scale : 1);
      const sz = Array.isArray(inst.scale) ? inst.scale[2] : (typeof inst.scale === "number" ? inst.scale : 1);
      const yaw = inst.yaw ?? 0;
      const pitch = inst.pitch ?? 0;
      const roll = inst.roll ?? 0;
      const cy = Math.cos(yaw), syaw = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const cr = Math.cos(roll), sr = Math.sin(roll);
      // Rotation R = Ry(yaw) * Rx(pitch) * Rz(roll)
      const r00 = cy * cr + syaw * sp * sr;
      const r01 = -cy * sr + syaw * sp * cr;
      const r02 = syaw * cp;
      const r10 = cp * sr;
      const r11 = cp * cr;
      const r12 = -sp;
      const r20 = -syaw * cr + cy * sp * sr;
      const r21 = syaw * sr + cy * sp * cr;
      const r22 = cy * cp;

      m00 = r00 * sx; m01 = r01 * sy; m02 = r02 * sz; tx = inst.x;
      m10 = r10 * sx; m11 = r11 * sy; m12 = r12 * sz; ty = inst.y;
      m20 = r20 * sx; m21 = r21 * sy; m22 = r22 * sz; tz = inst.z;
    }

    const c0 = Math.hypot(m00, m10, m20);
    const c1 = Math.hypot(m01, m11, m21);
    const c2 = Math.hypot(m02, m12, m22);
    const maxScale = Math.max(c0, c1, c2, 1e-6);
    const minScale = Math.min(c0, c1, c2);
    const det =
      m00 * (m11 * m22 - m12 * m21) -
      m01 * (m10 * m22 - m12 * m20) +
      m02 * (m10 * m21 - m11 * m20);
    const coneCullEnabled = det > 0 && minScale > 1e-6 && maxScale / minScale <= 1.5 ? 1 : 0;

    const base = i * 16;
    out[base + 0] = m00; out[base + 1] = m01; out[base + 2] = m02; out[base + 3] = tx;
    out[base + 4] = m10; out[base + 5] = m11; out[base + 6] = m12; out[base + 7] = ty;
    out[base + 8] = m20; out[base + 9] = m21; out[base + 10] = m22; out[base + 11] = tz;
    out[base + 12] = maxScale;
    out[base + 13] = minScale;
    out[base + 14] = coneCullEnabled;
    out[base + 15] = inst.materialId ?? 0;
  }
    return out;
}


/**
 * Extract 6 inward-pointing normalized frustum planes `[a, b, c, d]` (`a*x + b*y + c*z + d >= 0` inside)
 * from a column-major 4x4 WebGPU `viewProj` matrix (`x, y in [-w, w]`, `z in [0, w]`).
 * Works identically for both reversed-Z (`near = w, far = 0`) and forward-Z (`near = 0, far = w`).
 */
export function extractWebGpuFrustumPlanes(viewProjColMajor: ArrayLike<number>): Float32Array {
  const m = viewProjColMajor;
  // Rows of M (column-major: row r is [m[r], m[4+r], m[8+r], m[12+r]])
  const r00 = m[0], r01 = m[4], r02 = m[8],  r03 = m[12];
  const r10 = m[1], r11 = m[5], r12 = m[9],  r13 = m[13];
  const r20 = m[2], r21 = m[6], r22 = m[10], r23 = m[14];
  const r30 = m[3], r31 = m[7], r32 = m[11], r33 = m[15];

  const raw: [number, number, number, number][] = [
    [r30 + r00, r31 + r01, r32 + r02, r33 + r03], // Left:   x >= -w
    [r30 - r00, r31 - r01, r32 - r02, r33 - r03], // Right:  x <=  w
    [r30 + r10, r31 + r11, r32 + r12, r33 + r13], // Bottom: y >= -w
    [r30 - r10, r31 - r11, r32 - r12, r33 - r13], // Top:    y <=  w
    [r20,       r21,       r22,       r23      ], // z >= 0 (Far in reversed-Z, Near in forward-Z)
    [r30 - r20, r31 - r21, r32 - r22, r33 - r23], // z <= w (Near in reversed-Z, Far in forward-Z)
  ];

  const out = new Float32Array(24);
  for (let i = 0; i < 6; i++) {
    const [a, b, c, d] = raw[i];
    const len = Math.hypot(a, b, c);
    const inv = len > 1e-12 ? 1 / len : 0;
    out[i * 4 + 0] = a * inv;
    out[i * 4 + 1] = b * inv;
    out[i * 4 + 2] = c * inv;
    out[i * 4 + 3] = d * inv;
  }
    return out;
}


/** Returns `true` if sphere `(cx, cy, cz, radius)` intersects or is inside the frustum planes. */
export function sphereInFrustum(
  planes: ArrayLike<number>,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): boolean {
  for (let i = 0; i < 6; i++) {
    const dist =
      planes[i * 4 + 0] * cx +
      planes[i * 4 + 1] * cy +
      planes[i * 4 + 2] * cz +
      planes[i * 4 + 3];
    if (dist < -radius) return false;
  }
  return true;
}

/**
 * Perspective screen-space error in pixels (identical to Rust baker and WGSL Pass 2).
 * Set `useFarBound = true` for conservative BVH `minSelfError` lower-bound pruning.
 */
export function evalPerspectiveScreenError(
  worldCenterX: number,
  worldCenterY: number,
  worldCenterZ: number,
  localRadius: number,
  localError: number,
  maxScale: number,
  camPos: readonly [number, number, number],
  zNear: number,
  projScale: number,
  useFarBound = false,
): number {
  if (localError <= 0) return 0;
  if (localError >= 1e29) return ROOT_PARENT_ERROR;
  const dist = Math.hypot(
    worldCenterX - camPos[0],
    worldCenterY - camPos[1],
    worldCenterZ - camPos[2],
  );
  const rad = localRadius * maxScale;
  const denom = Math.max(useFarBound ? dist + rad : dist - rad, zNear);
  return ((localError * maxScale) / denom) * projScale;
}

/** Orthographic error in shadow texels (identical to Rust baker and Trap 6). */
export function evalOrthoTexelError(
  localError: number,
  maxScale: number,
  worldPerTexel: number,
): number {
  if (localError <= 0) return 0;
  if (localError >= 1e29) return ROOT_PARENT_ERROR;
  return (localError * maxScale) / Math.max(worldPerTexel, 1e-9);
}

/**
 * Unpack `packedCone` (`i8x3 axis | i8 cutoff`) and test backface culling in exact local space
 * via `M^-1`, matching GPU Pass 2 (`BVH_TRAVERSE_WGSL`) with zero distortion under non-uniform scale.
 * Returns `true` if the cluster is completely backfacing and can be culled.
 */
export function isClusterBackfaceCulled(
  packedCone: number,
  worldCullCenter: readonly [number, number, number],
  worldCullRadius: number,
  worldAxisMatrix3x3: readonly [
    number, number, number,
    number, number, number,
    number, number, number,
  ],
  coneCullAllowed: boolean,
  camPos: readonly [number, number, number],
): boolean {
  if (!coneCullAllowed) return false;
  const u = packedCone >>> 0;
  const s8 = (shift: number) => {
    const b = (u >>> shift) & 0xff;
    return Math.max(-1, (b >= 128 ? b - 256 : b) / 127);
  };
  const cutoff = s8(24);
  if (cutoff >= 0.99) return false;
  const lx = s8(0), ly = s8(8), lz = s8(16);
  const aLen = Math.hypot(lx, ly, lz);
  if (aLen < 1e-6) return false;
  const ax = lx / aLen, ay = ly / aLen, az = lz / aLen;

  // Row-major 3x3 M: rows r0, r1, r2 -> cofactor rows c0, c1, c2 -> M^-1 * v = (c0*vx + c1*vy + c2*vz) / det
  const m = worldAxisMatrix3x3;
  const r00 = m[0], r01 = m[1], r02 = m[2];
  const r10 = m[3], r11 = m[4], r12 = m[5];
  const r20 = m[6], r21 = m[7], r22 = m[8];

  const c0x = r11 * r22 - r12 * r21;
  const c0y = r12 * r20 - r10 * r22;
  const c0z = r10 * r21 - r11 * r20;

  const c1x = r21 * r02 - r22 * r01;
  const c1y = r22 * r00 - r20 * r02;
  const c1z = r20 * r01 - r21 * r00;

  const c2x = r01 * r12 - r02 * r11;
  const c2y = r02 * r10 - r00 * r12;
  const c2z = r00 * r11 - r01 * r10;

  const det = r00 * c0x + r01 * c0y + r02 * c0z;
  if (det <= 1e-12) return false;

  const vx = worldCullCenter[0] - camPos[0];
  const vy = worldCullCenter[1] - camPos[1];
  const vz = worldCullCenter[2] - camPos[2];
  const invDet = 1 / det;
  const tx = (c0x * vx + c1x * vy + c2x * vz) * invDet;
  const ty = (c0y * vx + c1y * vy + c2y * vz) * invDet;
  const tz = (c0z * vx + c1z * vy + c2z * vz) * invDet;

  const maxScale = Math.max(
    Math.hypot(r00, r10, r20),
    Math.hypot(r01, r11, r21),
    Math.hypot(r02, r12, r22),
    1e-6,
  );
  const localRadius = worldCullRadius / maxScale;
  const tLen = Math.hypot(tx, ty, tz);
  const d = tx * ax + ty * ay + tz * az;
  return d >= cutoff * tLen + localRadius;
}

export interface CpuCutCamera {
  mode: "perspective" | "orthographic";
  camPos: [number, number, number];
  zNear: number;
  projScale: number;
  worldPerTexel?: number;
  tau: number;
  worldOffset?: [number, number, number];
  scale?: [number, number, number];
}

function evalCutErr(
  sx: number,
  sy: number,
  sz: number,
  sr: number,
  err: number,
  cam: CpuCutCamera,
  useFarBound: boolean,
): number {
  const sc = cam.scale ?? [1, 1, 1];
  const off = cam.worldOffset ?? [0, 0, 0];
  const ms = Math.max(Math.abs(sc[0]), Math.abs(sc[1]), Math.abs(sc[2]), 1e-6);
  if (cam.mode === "orthographic") {
    return evalOrthoTexelError(err, ms, cam.worldPerTexel ?? 0.05);
  }
  return evalPerspectiveScreenError(
    sx * sc[0] + off[0],
    sy * sc[1] + off[1],
    sz * sc[2] + off[2],
    sr,
    err,
    ms,
    cam.camPos,
    cam.zNear,
    cam.projScale,
    useFarBound,
  );
}

/** CPU brute-force DAG cut on a `ParsedCmesh` (for unit-test parity against BVH4). */
export function evaluateCutCpuBruteforce(cmesh: ParsedCmesh, cam: CpuCutCamera): number[] {
  const dv = new DataView(cmesh.clusterBytes.buffer, cmesh.clusterBytes.byteOffset, cmesh.clusterBytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < cmesh.header.clusterCount; i++) {
    const b = i * CLUSTER_DESC_BYTES;
    const selfErr = evalCutErr(
      dv.getFloat32(b + 0, true),
      dv.getFloat32(b + 4, true),
      dv.getFloat32(b + 8, true),
      dv.getFloat32(b + 12, true),
      dv.getFloat32(b + 48, true),
      cam,
      false,
    );
    const parentErr = evalCutErr(
      dv.getFloat32(b + 16, true),
      dv.getFloat32(b + 20, true),
      dv.getFloat32(b + 24, true),
      dv.getFloat32(b + 28, true),
      dv.getFloat32(b + 52, true),
      cam,
      false,
    );
    if (selfErr <= cam.tau && cam.tau < parentErr) {
      out.push(i);
    }
  }
    return out;
}


/** CPU BVH4 traversal mirror of GPU Pass 2 (returns sorted active cluster indices). */
export function evaluateCutCpuBvh4(cmesh: ParsedCmesh, cam: CpuCutCamera): number[] {
  const bvhDv = new DataView(cmesh.bvhBytes.buffer, cmesh.bvhBytes.byteOffset, cmesh.bvhBytes.byteLength);
  const cDv = new DataView(cmesh.clusterBytes.buffer, cmesh.clusterBytes.byteOffset, cmesh.clusterBytes.byteLength);
  const stack: number[] = [0];
  const out: number[] = [];

  while (stack.length > 0) {
    const nodeIdx = stack.pop()!;
    const nb = nodeIdx * BVH4_NODE_BYTES;
    for (let slot = 0; slot < 4; slot++) {
      const ref = bvhDv.getUint32(nb + 96 + slot * 4, true);
      if (ref === BVH_EMPTY_CHILD) continue;
      const sx = bvhDv.getFloat32(nb + slot * 16 + 0, true);
      const sy = bvhDv.getFloat32(nb + slot * 16 + 4, true);
      const sz = bvhDv.getFloat32(nb + slot * 16 + 8, true);
      const sr = bvhDv.getFloat32(nb + slot * 16 + 12, true);
      const maxParent = bvhDv.getFloat32(nb + 64 + slot * 4, true);
      const minSelf = bvhDv.getFloat32(nb + 80 + slot * 4, true);

      if (evalCutErr(sx, sy, sz, sr, maxParent, cam, false) <= cam.tau) continue;
      if (evalCutErr(sx, sy, sz, sr, minSelf, cam, true) > cam.tau) continue;

      if ((ref & BVH_LEAF_BIT) !== 0) {
        const { firstCluster, clusterCount } = decodeBvhLeafRef(ref);
        for (let cid = firstCluster; cid < firstCluster + clusterCount; cid++) {
          const b = cid * CLUSTER_DESC_BYTES;
          const selfErr = evalCutErr(
            cDv.getFloat32(b + 0, true),
            cDv.getFloat32(b + 4, true),
            cDv.getFloat32(b + 8, true),
            cDv.getFloat32(b + 12, true),
            cDv.getFloat32(b + 48, true),
            cam,
            false,
          );
          const parentErr = evalCutErr(
            cDv.getFloat32(b + 16, true),
            cDv.getFloat32(b + 20, true),
            cDv.getFloat32(b + 24, true),
            cDv.getFloat32(b + 28, true),
            cDv.getFloat32(b + 52, true),
            cam,
            false,
          );
          if (selfErr <= cam.tau && cam.tau < parentErr) {
            out.push(cid);
          }
        }
      } else {
        stack.push(ref);
      }
    }
  }
  out.sort((a, b) => a - b);
    return out;
}


export interface AnalyticBarycentrics {
  lambda: [number, number, number];
  dLambdaDx: [number, number, number];
  dLambdaDy: [number, number, number];
  valid: boolean;
}

/**
 * Exact singularity-free pixel-centered homogeneous perspective-correct barycentrics and
 * screen-space partial derivatives (`dLambda/dx_px`, `dLambda/dy_px`), matching WGSL Pass 8
 * (`RESOLVE_VISBUFFER_WGSL`). Works accurately even when a clipped vertex has `c.w <= 0`
 * (on or behind the camera plane) and avoids `f32` cancellation on sub-pixel corner triangles.
 * `px, py` are pixel-center coordinates in `[0..width, 0..height]` (`y = 0` top).
 */
export function computeAnalyticBarycentrics(
  clip0: readonly [number, number, number, number],
  clip1: readonly [number, number, number, number],
  clip2: readonly [number, number, number, number],
  px: number,
  py: number,
  viewportWidth: number,
  viewportHeight: number,
): AnalyticBarycentrics {
  const ndcX = (2 * px) / viewportWidth - 1;
  const ndcY = 1 - (2 * py) / viewportHeight;
  const dNdcX = 2 / viewportWidth;
  const dNdcY = -2 / viewportHeight;

  // Pixel-centered homogeneous clip coordinates: r_i = c_i.xy - ndc * c_i.w
  const r0x = clip0[0] - ndcX * clip0[3];
  const r0y = clip0[1] - ndcY * clip0[3];
  const r1x = clip1[0] - ndcX * clip1[3];
  const r1y = clip1[1] - ndcY * clip1[3];
  const r2x = clip2[0] - ndcX * clip2[3];
  const r2y = clip2[1] - ndcY * clip2[3];

  const u0 = r1x * r2y - r2x * r1y;
  const u1 = r2x * r0y - r0x * r2y;
  const u2 = r0x * r1y - r1x * r0y;
  const D = u0 + u1 + u2;

  if (Math.abs(D) < 1e-30 || !Number.isFinite(D)) {
    return {
      lambda: [1 / 3, 1 / 3, 1 / 3],
      dLambdaDx: [0, 0, 0],
      dLambdaDy: [0, 0, 0],
      valid: false,
    };
  }

  const invD = 1 / D;
  const l0 = u0 * invD;
  const l1 = u1 * invD;
  const l2 = u2 * invD;

  // Exact partial derivatives: dr_i.x/dndcX = -c_i.w, dr_i.y/dndcY = -c_i.w
  const du0dx = (clip2[3] * r1y - clip1[3] * r2y) * dNdcX;
  const du1dx = (clip0[3] * r2y - clip2[3] * r0y) * dNdcX;
  const du2dx = (clip1[3] * r0y - clip0[3] * r1y) * dNdcX;
  const dDdx = du0dx + du1dx + du2dx;

  const du0dy = (clip1[3] * r2x - clip2[3] * r1x) * dNdcY;
  const du1dy = (clip2[3] * r0x - clip0[3] * r2x) * dNdcY;
  const du2dy = (clip0[3] * r1x - clip1[3] * r0x) * dNdcY;
  const dDdy = du0dy + du1dy + du2dy;

  return {
    lambda: [l0, l1, l2],
    dLambdaDx: [
      (du0dx - l0 * dDdx) * invD,
      (du1dx - l1 * dDdx) * invD,
      (du2dx - l2 * dDdx) * invD,
    ],
    dLambdaDy: [
      (du0dy - l0 * dDdy) * invD,
      (du1dy - l1 * dDdy) * invD,
      (du2dy - l2 * dDdy) * invD,
    ],
    valid: true,
  };
}

const _bitF32 = new Float32Array(1);
const _bitU32 = new Uint32Array(_bitF32.buffer);

/** Reinterpret a non-negative IEEE-754 reversed-Z float in `[0, 1]` as monotonic `u32` (Trap 4). */
export function floatDepthToSortableU32(depth: number): number {
  _bitF32[0] = Math.max(0, depth);
  return _bitU32[0] >>> 0;
}

/** Inverse of `floatDepthToSortableU32`. */
export function sortableU32ToFloatDepth(bits: number): number {
  _bitU32[0] = bits >>> 0;
  return _bitF32[0];
}

export interface HiZMipLevel {
  width: number;
  height: number;
  offset: number;
}

/** Conservative reversed-Z Hi-Z mip layout & odd-extent 3x3 downsample mirror (shared with Phase 3). */
export function computeHiZMipLevels(baseWidth: number, baseHeight: number): HiZMipLevel[] {
  const levels: HiZMipLevel[] = [];
  let w = Math.max(1, Math.floor(baseWidth));
  let h = Math.max(1, Math.floor(baseHeight));
  let offset = 0;
  while (true) {
    levels.push({ width: w, height: h, offset });
    offset += w * h;
    if (w === 1 && h === 1) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  return levels;
}

/** Conservative min downsample of reversed-Z float depths (`0` = far, `1` = near) with odd-extent 3x3 rule. */
export function downsampleHiZMinCpu(depths: Float32Array, levels: readonly HiZMipLevel[]): void {
  for (let l = 1; l < levels.length; l++) {
    const prev = levels[l - 1];
    const cur = levels[l];
    for (let y = 0; y < cur.height; y++) {
      const y0 = Math.min(prev.height - 1, y * 2);
      const y1 = Math.min(prev.height - 1, y * 2 + 1);
      const y2 = (prev.height & 1) === 1 && y === cur.height - 1 ? Math.min(prev.height - 1, y * 2 + 2) : y1;
      for (let x = 0; x < cur.width; x++) {
        const x0 = Math.min(prev.width - 1, x * 2);
        const x1 = Math.min(prev.width - 1, x * 2 + 1);
        const x2 = (prev.width & 1) === 1 && x === cur.width - 1 ? Math.min(prev.width - 1, x * 2 + 2) : x1;
        let m = 1.0;
        const ys = [y0, y1, y2];
        const xs = [x0, x1, x2];
        for (let j = 0; j < 3; j++) {
          for (let i = 0; i < 3; i++) {
            const v = depths[prev.offset + ys[j] * prev.width + xs[i]];
            if (v < m) m = v;
          }
        }
        depths[cur.offset + y * cur.width + x] = m;
      }
    }
  }
}

export interface ProjectedSphereBounds {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  nearDepth: number;
  diamPx: number;
  crossesNear: boolean;
  offscreen: boolean;
}

/**
 * Exact Mara-McGuire (2013) view-space sphere tangent projection onto `[0, 1]^2` screen UVs
 * and reversed-Z nearest depth (`1` = near, `0` = far), matching WGSL `projectSphereScreen`.
 */
export function projectSphereScreenBoundsExact(
  worldCenter: readonly [number, number, number],
  worldRadius: number,
  viewMatColMajor: ArrayLike<number>,
  projParams: readonly [number, number, number, number], // [p00, p11, p22, p32]
  zNear: number,
  vpW: number,
  vpH: number,
): ProjectedSphereBounds {
  const m = viewMatColMajor;
  const wx = worldCenter[0];
  const wy = worldCenter[1];
  const wz = worldCenter[2];
  const vx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
  const vy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
  const vz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
  const cx = vx;
  const cy = vy;
  const cz = -vz; // Three.js view space looks down -Z -> cz > 0 forward
  const r = Math.max(0, worldRadius);

  if (cz + r <= zNear) {
    return {
      u0: 0,
      v0: 0,
      u1: 0,
      v1: 0,
      nearDepth: 0,
      diamPx: 0,
      crossesNear: false,
      offscreen: true,
    };
  }
  if (cz - r <= zNear) {
    return {
      u0: 0,
      v0: 0,
      u1: 1,
      v1: 1,
      nearDepth: 1.0,
      diamPx: Math.max(vpW, vpH) * 2,
      crossesNear: true,
      offscreen: false,
    };
  }

  const p00 = projParams[0];
  const p11 = projParams[1];
  const p22 = projParams[2];
  const p32 = projParams[3];

  const cxz2 = cx * cx + cz * cz;
  const tx = Math.sqrt(Math.max(0, cxz2 - r * r));
  const rx = cx * tx + cz * r;
  const rz = cz * tx - cx * r;
  const lx = cx * tx - cz * r;
  const lz = cz * tx + cx * r;
  const ndcMinX = lz > 1e-6 ? (lx / lz) * p00 : -2.0;
  const ndcMaxX = rz > 1e-6 ? (rx / rz) * p00 : 2.0;

  const cyz2 = cy * cy + cz * cz;
  const ty = Math.sqrt(Math.max(0, cyz2 - r * r));
  const uy = cy * ty + cz * r;
  const uz = cz * ty - cy * r;
  const dy = cy * ty - cz * r;
  const dz = cz * ty + cy * r;
  const ndcMinY = dz > 1e-6 ? (dy / dz) * p11 : -2.0;
  const ndcMaxY = uz > 1e-6 ? (uy / uz) * p11 : 2.0;

  const diamPx = Math.max(
    (ndcMaxX - ndcMinX) * 0.5 * vpW,
    (ndcMaxY - ndcMinY) * 0.5 * vpH,
  );
  const offscreen = ndcMaxX < -1 || ndcMinX > 1 || ndcMaxY < -1 || ndcMinY > 1;

  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const u0 = clamp01(ndcMinX * 0.5 + 0.5);
  const u1 = clamp01(ndcMaxX * 0.5 + 0.5);
  const v0 = clamp01(0.5 - ndcMaxY * 0.5);
  const v1 = clamp01(0.5 - ndcMinY * 0.5);

  const dNear = cz - r;
  const nearDepth = clamp01((p32 - p22 * dNear) / dNear);

  return {
    u0,
    v0,
    u1,
    v1,
    nearDepth,
    diamPx,
    crossesNear: false,
    offscreen,
  };
}

/**
 * Conservative reversed-Z Hi-Z occlusion test (`true` if sphere is strictly behind all <= 4x4 mip texels).
 * Matches WGSL `isOccludedHiZ`.
 */
export function isSphereOccludedHiZCpu(
  hizBuf: Float32Array,
  levels: readonly HiZMipLevel[],
  proj: ProjectedSphereBounds,
): boolean {
  if (proj.offscreen || proj.crossesNear || levels.length === 0) return false;
  const base = levels[0];
  const hizW = base.width;
  const hizH = base.height;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  const px0 = clamp(Math.floor(proj.u0 * hizW), 0, hizW - 1);
  const px1 = clamp(Math.floor(proj.u1 * hizW), 0, hizW - 1);
  const py0 = clamp(Math.floor(proj.v0 * hizH), 0, hizH - 1);
  const py1 = clamp(Math.floor(proj.v1 * hizH), 0, hizH - 1);
  const span = Math.max(px1 - px0 + 1, py1 - py0 + 1);
  let mip = Math.min(levels.length - 1, Math.max(0, Math.ceil(Math.log2(Math.max(1, span))) - 2));
  let lv = levels[mip];

  let tx0 = Math.min(lv.width - 1, px0 >> mip);
  let tx1 = Math.min(lv.width - 1, px1 >> mip);
  let ty0 = Math.min(lv.height - 1, py0 >> mip);
  let ty1 = Math.min(lv.height - 1, py1 >> mip);
  if ((tx1 - tx0 > 3 || ty1 - ty0 > 3) && mip + 1 < levels.length) {
    mip += 1;
    lv = levels[mip];
    tx0 = Math.min(lv.width - 1, px0 >> mip);
    tx1 = Math.min(lv.width - 1, px1 >> mip);
    ty0 = Math.min(lv.height - 1, py0 >> mip);
    ty1 = Math.min(lv.height - 1, py1 >> mip);
  }

  let occMin = 1.0;
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const d = hizBuf[lv.offset + ty * lv.width + tx];
      if (d < occMin) occMin = d;
    }
  }

  return proj.nearDepth + 1e-5 < occMin;
}

/**
 * CPU reference mirror of `SW_RASTER_WGSL` using 1/16 subpixel snapping, strict top-left fill rule
 * matching HW triangle rasterization, and lexicographic 64-bit `(depthBits, visId)` max update.
 * Returns the number of pixels written.
 */
export function rasterizeTriangleSwCpu(
  bufVisId: Uint32Array,
  bufDepthBits: Uint32Array,
  width: number,
  height: number,
  clip0: readonly [number, number, number, number],
  clip1: readonly [number, number, number, number],
  clip2: readonly [number, number, number, number],
  visId: number,
): number {
  if (clip0[3] <= 1e-6 || clip1[3] <= 1e-6 || clip2[3] <= 1e-6) return 0;

  const snap16 = (v: number) => Math.round(v * 16) * 0.0625;
  const toScreen = (c: readonly [number, number, number, number]): [number, number, number] => {
    const invW = 1 / c[3];
    const ndcX = c[0] * invW;
    const ndcY = c[1] * invW;
    const ndcZ = c[2] * invW;
    const sx = snap16((ndcX * 0.5 + 0.5) * width);
    const sy = snap16((0.5 - ndcY * 0.5) * height);
    return [sx, sy, ndcZ];
  };

  const p0 = toScreen(clip0);
  const p1 = toScreen(clip1);
  const p2 = toScreen(clip2);

  // NDC CCW maps to screen-Y-down CW: signedArea > 0 is front-facing.
  const signedArea = (p2[0] - p0[0]) * (p1[1] - p0[1]) - (p2[1] - p0[1]) * (p1[0] - p0[0]);
  if (signedArea <= 0) return 0;

  const minX = Math.min(p0[0], p1[0], p2[0]);
  const maxX = Math.max(p0[0], p1[0], p2[0]);
  const minY = Math.min(p0[1], p1[1], p2[1]);
  const maxY = Math.max(p0[1], p1[1], p2[1]);

  const x0 = Math.max(0, Math.ceil(minX - 0.5));
  const x1 = Math.min(width - 1, Math.floor(maxX - 0.5));
  const y0 = Math.max(0, Math.ceil(minY - 0.5));
  const y1 = Math.min(height - 1, Math.floor(maxY - 0.5));
  if (x0 > x1 || y0 > y1) return 0;

  // For screen-Y-down CW triangle (p0, p1, p2), interior is >= 0 for edge(a, b, q) = (q-a) x (b-a).
  const isTopLeft = (ax: number, ay: number, bx: number, by: number) =>
    by > ay || (by === ay && bx < ax);

  const tl0 = isTopLeft(p1[0], p1[1], p2[0], p2[1]);
  const tl1 = isTopLeft(p2[0], p2[1], p0[0], p0[1]);
  const tl2 = isTopLeft(p0[0], p0[1], p1[0], p1[1]);

  const edge = (ax: number, ay: number, bx: number, by: number, qx: number, qy: number) =>
    (qx - ax) * (by - ay) - (qy - ay) * (bx - ax);

  const invArea = 1 / signedArea;
  const uid = visId >>> 0;
  let written = 0;

  for (let y = y0; y <= y1; y++) {
    const qy = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const qx = x + 0.5;
      const e0 = edge(p1[0], p1[1], p2[0], p2[1], qx, qy);
      const e1 = edge(p2[0], p2[1], p0[0], p0[1], qx, qy);
      const e2 = edge(p0[0], p0[1], p1[0], p1[1], qx, qy);

      const pass0 = tl0 ? e0 >= 0 : e0 > 0;
      const pass1 = tl1 ? e1 >= 0 : e1 > 0;
      const pass2 = tl2 ? e2 >= 0 : e2 > 0;
      if (!pass0 || !pass1 || !pass2) continue;

      const w0 = e0 * invArea;
      const w1 = e1 * invArea;
      const w2 = 1 - w0 - w1;
      const depth = p0[2] * w0 + p1[2] * w1 + p2[2] * w2;
      if (depth <= 0 || depth > 1) continue;

      const depthBits = floatDepthToSortableU32(depth);
      const idx = y * width + x;
      const curD = bufDepthBits[idx] >>> 0;
      const curId = bufVisId[idx] >>> 0;
      if (depthBits > curD || (depthBits === curD && uid > curId)) {
        bufDepthBits[idx] = depthBits;
        bufVisId[idx] = uid;
        written++;
      }
    }
  }
  return written;
}

/**
 * Multi-instance CPU mirror of the orthographic sun-shadow BVH4/DAG cut with frustum culling.
 * Returns `{ instanceId, clusterId }` slots matching GPU `renderShadowCut`.
 */
export function evaluateOrthoCutCpuBvh4(
  cmesh: ParsedCmesh,
  packedInstances: Float32Array,
  ortho: ClusterOrthoCameraSnapshot,
  tauTexels: number,
): { instanceId: number; clusterId: number }[] {
  const instCount = Math.floor(packedInstances.length / 16);
  const bvhDv = new DataView(cmesh.bvhBytes.buffer, cmesh.bvhBytes.byteOffset, cmesh.bvhBytes.byteLength);
  const cDv = new DataView(cmesh.clusterBytes.buffer, cmesh.clusterBytes.byteOffset, cmesh.clusterBytes.byteLength);
  const out: { instanceId: number; clusterId: number }[] = [];

  for (let iid = 0; iid < instCount; iid++) {
    const o = iid * 16;
    const m00 = packedInstances[o + 0], m01 = packedInstances[o + 1], m02 = packedInstances[o + 2], tx = packedInstances[o + 3];
    const m10 = packedInstances[o + 4], m11 = packedInstances[o + 5], m12 = packedInstances[o + 6], ty = packedInstances[o + 7];
    const m20 = packedInstances[o + 8], m21 = packedInstances[o + 9], m22 = packedInstances[o + 10], tz = packedInstances[o + 11];
    const maxScale = packedInstances[o + 12];

    const rx = m00 * cmesh.rootSphere[0] + m01 * cmesh.rootSphere[1] + m02 * cmesh.rootSphere[2] + tx;
    const ry = m10 * cmesh.rootSphere[0] + m11 * cmesh.rootSphere[1] + m12 * cmesh.rootSphere[2] + ty;
    const rz = m20 * cmesh.rootSphere[0] + m21 * cmesh.rootSphere[1] + m22 * cmesh.rootSphere[2] + tz;
    if (!sphereInFrustum(ortho.frustumPlanes, rx, ry, rz, cmesh.rootSphere[3] * maxScale)) continue;

    const stack: number[] = [0];
    while (stack.length > 0) {
      const nodeIdx = stack.pop()!;
      const nb = nodeIdx * BVH4_NODE_BYTES;
      for (let slot = 0; slot < 4; slot++) {
        const ref = bvhDv.getUint32(nb + 96 + slot * 4, true);
        if (ref === BVH_EMPTY_CHILD) continue;
        const lx = bvhDv.getFloat32(nb + slot * 16 + 0, true);
        const ly = bvhDv.getFloat32(nb + slot * 16 + 4, true);
        const lz = bvhDv.getFloat32(nb + slot * 16 + 8, true);
        const lr = bvhDv.getFloat32(nb + slot * 16 + 12, true);
        const wx = m00 * lx + m01 * ly + m02 * lz + tx;
        const wy = m10 * lx + m11 * ly + m12 * lz + ty;
        const wz = m20 * lx + m21 * ly + m22 * lz + tz;
        if (!sphereInFrustum(ortho.frustumPlanes, wx, wy, wz, lr * maxScale)) continue;

        const maxParent = bvhDv.getFloat32(nb + 64 + slot * 4, true);
        const minSelf = bvhDv.getFloat32(nb + 80 + slot * 4, true);
        if (evalOrthoTexelError(maxParent, maxScale, ortho.worldPerTexel) <= tauTexels) continue;
        if (evalOrthoTexelError(minSelf, maxScale, ortho.worldPerTexel) > tauTexels) continue;

        if ((ref & BVH_LEAF_BIT) !== 0) {
          const { firstCluster, clusterCount } = decodeBvhLeafRef(ref);
          for (let cid = firstCluster; cid < firstCluster + clusterCount; cid++) {
            const b = cid * CLUSTER_DESC_BYTES;
            const selfErr = evalOrthoTexelError(cDv.getFloat32(b + 48, true), maxScale, ortho.worldPerTexel);
            if (selfErr > tauTexels) continue;
            const parentErr = evalOrthoTexelError(cDv.getFloat32(b + 52, true), maxScale, ortho.worldPerTexel);
            if (parentErr <= tauTexels) continue;

            const cx = cDv.getFloat32(b + 32, true);
            const cy = cDv.getFloat32(b + 36, true);
            const cz = cDv.getFloat32(b + 40, true);
            const cr = cDv.getFloat32(b + 44, true);
            const wcx = m00 * cx + m01 * cy + m02 * cz + tx;
            const wcy = m10 * cx + m11 * cy + m12 * cz + ty;
            const wcz = m20 * cx + m21 * cy + m22 * cz + tz;
            if (!sphereInFrustum(ortho.frustumPlanes, wcx, wcy, wcz, cr * maxScale)) continue;
            out.push({ instanceId: iid, clusterId: cid });
          }
        } else {
          stack.push(ref);
        }
      }
    }
  }
    return out;
}

// --- Hierarchical Sub-Mesh Assemblies & Skeletal SO(3) Cluster Wind ---

export interface ClusterAssemblyPart {
  /** Index of the mounted `.cmesh` prototype in `ClusterRenderer.uploadMeshes(...)`. */
  meshId: number;
  /** Optional explicit 4x4 column-major socket transform in parent-local space. */
  socketMatrix?: ArrayLike<number>;
  /** Local socket offset `(x, y, z)` in parent space (ignored when `socketMatrix` is provided). */
  offset?: readonly [number, number, number];
  yaw?: number;
  pitch?: number;
  roll?: number;
  scale?: number | readonly [number, number, number];
  /** Optional bone index (`0..65534`) on the parent skeleton that rigidly drives this socket part (`0xFFFF` = use cluster bones). */
  boneIdx?: number;
  materialId?: number;
}

export interface ClusterAssemblyInstance {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  scale?: number | readonly [number, number, number];
  /** Base offset of this parent tree/asset's bones in `boneTransforms`. */
  boneBase?: number;
  /** Conservative sway radius padding (m) for multi-bone parts (e.g. skinned trunk). */
  maxBoneDisp?: number;
  materialId?: number;
  parts: readonly ClusterAssemblyPart[];
}

/** Compose TRS `(x,y,z, yaw, pitch, roll, scale)` into a column-major 4x4 matrix (`Ry * Rx * Rz * S`). */
export function composeTrsColMajor(
  x: number,
  y: number,
  z: number,
  yaw = 0,
  pitch = 0,
  roll = 0,
  scale: number | readonly [number, number, number] = 1,
  out = new Float32Array(16),
): Float32Array {
  const sx = Array.isArray(scale) ? scale[0] : (scale as number);
  const sy = Array.isArray(scale) ? scale[1] : (scale as number);
  const sz = Array.isArray(scale) ? scale[2] : (scale as number);
  const cy = Math.cos(yaw), syaw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r00 = cy * cr + syaw * sp * sr;
  const r01 = -cy * sr + syaw * sp * cr;
  const r02 = syaw * cp;
  const r10 = cp * sr;
  const r11 = cp * cr;
  const r12 = -sp;
  const r20 = -syaw * cr + cy * sp * sr;
  const r21 = syaw * sr + cy * sp * cr;
  const r22 = cy * cp;
  out[0] = r00 * sx; out[1] = r10 * sx; out[2] = r20 * sx; out[3] = 0;
  out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0;
  out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
  return out;
}

/**
 * Expand Hierarchical Sub-Mesh Assemblies (e.g., parent trees mounting trunk + modular 3D shoot/bough
 * prototypes at socket transforms bound to per-tree `SO(3)` bones) into flat `ClusterInstanceTransform[]`.
 */
export function expandClusterAssemblies(
  assemblies: readonly ClusterAssemblyInstance[],
): ClusterInstanceTransform[] {
  const out: ClusterInstanceTransform[] = [];
  const parentMat = new Float32Array(16);
  const partMat = new Float32Array(16);
  for (const asm of assemblies) {
    composeTrsColMajor(asm.x, asm.y, asm.z, asm.yaw ?? 0, asm.pitch ?? 0, asm.roll ?? 0, asm.scale ?? 1, parentMat);
    const boneBase = asm.boneBase ?? 0;
    const asmPad = Math.max(0, asm.maxBoneDisp ?? 0);
    for (const part of asm.parts) {
      let sock: ArrayLike<number>;
      if (part.socketMatrix) {
        sock = part.socketMatrix;
      } else {
        const off = part.offset ?? [0, 0, 0];
        composeTrsColMajor(off[0], off[1], off[2], part.yaw ?? 0, part.pitch ?? 0, part.roll ?? 0, part.scale ?? 1, partMat);
        sock = partMat;
      }
      const worldMat = new Float32Array(16);
      multiplyMat4ColMajor(parentMat, sock, worldMat);
      const sockBone = part.boneIdx ?? BONE_UNSKINNED;
      out.push({
        x: worldMat[12],
        y: worldMat[13],
        z: worldMat[14],
        matrix: worldMat,
        materialId: part.materialId ?? asm.materialId ?? 0,
        meshId: part.meshId,
        boneBase,
        socketBoneIdx: sockBone,
        // Socket-mounted parts transform their root & BVH spheres directly by their exact SO(3) bone;
        // multi-bone skinned parts (socketBoneIdx == 0xFFFF) use conservative maxBoneDisp padding.
        maxBoneDisp: sockBone === BONE_UNSKINNED ? asmPad : 0,
      });
    }
  }
  return out;
}

/** Exact `SO(3)` exponential map converting 3D Rodrigues rotation vector `omega` -> unit quaternion `[x,y,z,w]`. */
export function rotVecToQuat(ox: number, oy: number, oz: number): [number, number, number, number] {
  const ang = Math.hypot(ox, oy, oz);
  if (ang < 1e-6) return [ox * 0.5, oy * 0.5, oz * 0.5, 1];
  const half = ang * 0.5;
  const s = Math.sin(half) / ang;
  return [ox * s, oy * s, oz * s, Math.cos(half)];
}

/** Hamilton quaternion product `a * b` (`[x, y, z, w]`). */
export function quatMul(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Rotate 3D vector `v` by unit quaternion `q = [x, y, z, w]` (matches WGSL `quatRotate`). */
export function quatRotateVec3(
  q: readonly [number, number, number, number],
  v: readonly [number, number, number],
): [number, number, number] {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]);
  const ty = 2 * (q[2] * v[0] - q[0] * v[2]);
  const tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [
    v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
    v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
    v[2] + q[3] * tz + (q[0] * ty - q[1] * tx),
  ];
}

/** Inverse-rotate 3D vector `v` by unit quaternion `q = [x, y, z, w]` (matches WGSL `quatRotateInv`). */
export function quatRotateInvVec3(
  q: readonly [number, number, number, number],
  v: readonly [number, number, number],
): [number, number, number] {
  return quatRotateVec3([-q[0], -q[1], -q[2], q[3]], v);
}

/** Structural match for `TreeBoneRig` from `packages/trees/src/skeletonRig.ts`. */
export interface TreeBoneRigLike {
  count: number;
  headX: ArrayLike<number>;
  headY: ArrayLike<number>;
  headZ: ArrayLike<number>;
  tailX?: ArrayLike<number>;
  tailY?: ArrayLike<number>;
  tailZ?: ArrayLike<number>;
}

/** Structural match for `SkeletonWindState` from `packages/trees/src/skeletonRig.ts`. */
export interface SkeletonWindStateLike {
  cumOmegaX: ArrayLike<number>;
  cumOmegaY: ArrayLike<number>;
  cumOmegaZ: ArrayLike<number>;
  headDispX: ArrayLike<number>;
  headDispY: ArrayLike<number>;
  headDispZ: ArrayLike<number>;
  tailDispX?: ArrayLike<number>;
  tailDispY?: ArrayLike<number>;
  tailDispZ?: ArrayLike<number>;
}

export interface BoneTransformWritePlacement {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  scale?: number | readonly [number, number, number];
  gustActivity?: number;
}

/**
 * Pack solved `TreeBoneRig` + `SkeletonWindState` into world-space rigid `SO(3)` `BoneTransform`s
 * (`32 B` = `quat (xyzw)` + `transAndGust (tx, ty, tz, gust)`) starting at `outBoneOffset`.
 * Any point `p_w0 = M_inst * p_local` (trunk vertex, mounted shoot vertex, voxel brick, or cull sphere)
 * transforms cleanly via `p_world = quatRotate(q, p_w0) + trans`, keeping near 3D shoots and distant
 * voxel bricks in exact mathematical lockstep under gusts!
 * Returns the maximum world-space bone displacement (m) for conservative multi-bone BVH padding.
 */
export function packTreeBoneTransforms(
  rig: TreeBoneRigLike,
  wind: SkeletonWindStateLike,
  placement: BoneTransformWritePlacement,
  out: Float32Array,
  outBoneOffset = 0,
): number {
  const sx = Array.isArray(placement.scale) ? placement.scale[0] : (placement.scale ?? 1);
  const sy = Array.isArray(placement.scale) ? placement.scale[1] : (placement.scale ?? 1);
  const sz = Array.isArray(placement.scale) ? placement.scale[2] : (placement.scale ?? 1);
  const maxS = Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz), 1e-6);
  const yaw = placement.yaw ?? 0;
  const cy = Math.cos(yaw), syaw = Math.sin(yaw);
  const qTree: [number, number, number, number] = [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)];
  const qTreeInv: [number, number, number, number] = [0, -qTree[1], 0, qTree[3]];
  const gust = Math.min(1, Math.max(0, placement.gustActivity ?? 0));

  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => {
    const px = lx * sx;
    const py = ly * sy;
    const pz = lz * sz;
    return [
      cy * px + syaw * pz + placement.x,
      py + placement.y,
      -syaw * px + cy * pz + placement.z,
    ];
  };

  let maxDisp = 0;
  for (let b = 0; b < rig.count; b++) {
    const qLocal = rotVecToQuat(wind.cumOmegaX[b], wind.cumOmegaY[b], wind.cumOmegaZ[b]);
    const qWorld = quatMul(quatMul(qTree, qLocal), qTreeInv);
    const qLen = Math.hypot(qWorld[0], qWorld[1], qWorld[2], qWorld[3]) || 1;
    const qn: [number, number, number, number] = [
      qWorld[0] / qLen,
      qWorld[1] / qLen,
      qWorld[2] / qLen,
      qWorld[3] / qLen,
    ];

    const hx = rig.headX[b];
    const hy = rig.headY[b];
    const hz = rig.headZ[b];
    const hdx = wind.headDispX[b];
    const hdy = wind.headDispY[b];
    const hdz = wind.headDispZ[b];

    const hWorld = toWorld(hx, hy, hz);
    const hDefWorld = toWorld(hx + hdx, hy + hdy, hz + hdz);
    const rH = quatRotateVec3(qn, hWorld);

    const o = (outBoneOffset + b) * 8;
    out[o + 0] = qn[0];
    out[o + 1] = qn[1];
    out[o + 2] = qn[2];
    out[o + 3] = qn[3];
    out[o + 4] = hDefWorld[0] - rH[0];
    out[o + 5] = hDefWorld[1] - rH[1];
    out[o + 6] = hDefWorld[2] - rH[2];
    out[o + 7] = gust;

    const hd = Math.hypot(hdx, hdy, hdz) * maxS;
    if (hd > maxDisp) maxDisp = hd;
    if (wind.tailDispX && wind.tailDispY && wind.tailDispZ) {
      const td = Math.hypot(wind.tailDispX[b], wind.tailDispY[b], wind.tailDispZ[b]) * maxS;
      if (td > maxDisp) maxDisp = td;
    }
  }
  return maxDisp;
}

/**
 * CPU parity mirror for transforming a cluster sphere (`selfGroupSphere`, `parentGroupSphere`, or `cullSphere`)
 * by `M_inst` and an optional world-space `SO(3)` `BoneTransform` (`[qx,qy,qz,qw, tx,ty,tz,gust]`).
 * Because `R(q) in SO(3)` is a pure orthogonal rotation, radius is preserved identically!
 */
export function evaluateBoneTransformedSphere(
  localSphere: readonly [number, number, number, number],
  instColMajor: ArrayLike<number>,
  boneTransform?: ArrayLike<number> | null,
): [number, number, number, number] {
  const m = instColMajor;
  const wx0 = m[0] * localSphere[0] + m[4] * localSphere[1] + m[8] * localSphere[2] + m[12];
  const wy0 = m[1] * localSphere[0] + m[5] * localSphere[1] + m[9] * localSphere[2] + m[13];
  const wz0 = m[2] * localSphere[0] + m[6] * localSphere[1] + m[10] * localSphere[2] + m[14];
  const maxS = Math.max(
    Math.hypot(m[0], m[1], m[2]),
    Math.hypot(m[4], m[5], m[6]),
    Math.hypot(m[8], m[9], m[10]),
    1e-6,
  );
  const radius = localSphere[3] * maxS;
  if (!boneTransform || boneTransform.length < 7) {
    return [wx0, wy0, wz0, radius];
  }
  const q: [number, number, number, number] = [
    boneTransform[0],
    boneTransform[1],
    boneTransform[2],
    boneTransform[3],
  ];
  const rot = quatRotateVec3(q, [wx0, wy0, wz0]);
  return [
    rot[0] + boneTransform[4],
    rot[1] + boneTransform[5],
    rot[2] + boneTransform[6],
    radius,
  ];
}

// --- CPU Parity Mirrors: 4x4x4 Voxel Brick DDA Raycast & SGGX Microflake Shading ---

export interface VoxelBrickDdaHit {
  hit: boolean;
  t: number;
  voxelIdx: number;
  faceNormalLocal: [number, number, number];
}

export interface OccupiedBrickBounds {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * Compute exact tight integer `[min, max]` cell bounds in `[0..4]^3` from a 64-bit `4x4x4`
 * occupancy mask (`voxelIdx = x + 4*y + 16*z`), matching WGSL `computeOccupiedBounds`.
 */
export function computeOccupiedBrickBoundsCpu(occLo: number, occHi: number): OccupiedBrickBounds {
  const lo = occLo >>> 0;
  const hi = occHi >>> 0;
  if (lo === 0 && hi === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  const z0 = (lo & 0xffff) !== 0;
  const z1 = (lo >>> 16) !== 0;
  const z2 = (hi & 0xffff) !== 0;
  const z3 = (hi >>> 16) !== 0;
  const zMin = z0 ? 0 : z1 ? 1 : z2 ? 2 : 3;
  const zMax = z3 ? 4 : z2 ? 3 : z1 ? 2 : 1;

  const xyMask = ((lo & 0xffff) | (lo >>> 16) | (hi & 0xffff) | (hi >>> 16)) & 0xffff;
  const y0 = (xyMask & 0x000f) !== 0;
  const y1 = (xyMask & 0x00f0) !== 0;
  const y2 = (xyMask & 0x0f00) !== 0;
  const y3 = (xyMask & 0xf000) !== 0;
  const yMin = y0 ? 0 : y1 ? 1 : y2 ? 2 : 3;
  const yMax = y3 ? 4 : y2 ? 3 : y1 ? 2 : 1;

  const xMask = ((xyMask & 0xf) | ((xyMask >>> 4) & 0xf) | ((xyMask >>> 8) & 0xf) | ((xyMask >>> 12) & 0xf)) & 0xf;
  const x0 = (xMask & 1) !== 0;
  const x1 = (xMask & 2) !== 0;
  const x2 = (xMask & 4) !== 0;
  const x3 = (xMask & 8) !== 0;
  const xMin = x0 ? 0 : x1 ? 1 : x2 ? 2 : 3;
  const xMax = x3 ? 4 : x2 ? 3 : x1 ? 2 : 1;

  return { min: [xMin, yMin, zMin], max: [xMax, yMax, zMax] };
}

/**
 * Exact CPU parity mirror of WGSL `raycastVoxelBrickDda`:
 * 1. Tightens `[0, 4]^3` brick bounds to the exact occupied cell AABB directly from the 64-bit mask.
 * 2. Runs 3D Amanatides-Woo DDA starting at `max(tEnter, tMinRay)`, testing `voxelIdx = x + 4*y + 16*z`.
 */
export function raycastVoxelBrickDdaCpu(
  oGrid: readonly [number, number, number],
  dGrid: readonly [number, number, number],
  occLo: number,
  occHi: number,
  tMinRay = 0,
): VoxelBrickDdaHit {
  const lo = occLo >>> 0;
  const hi = occHi >>> 0;
  if (lo === 0 && hi === 0) {
    return { hit: false, t: 0, voxelIdx: 0, faceNormalLocal: [0, 1, 0] };
  }

  const { min: [xMin, yMin, zMin], max: [xMax, yMax, zMax] } = computeOccupiedBrickBoundsCpu(lo, hi);

  const eps = 1e-8;
  const dx = Math.abs(dGrid[0]) < eps ? (dGrid[0] >= 0 ? eps : -eps) : dGrid[0];
  const dy = Math.abs(dGrid[1]) < eps ? (dGrid[1] >= 0 ? eps : -eps) : dGrid[1];
  const dz = Math.abs(dGrid[2]) < eps ? (dGrid[2] >= 0 ? eps : -eps) : dGrid[2];
  const invDx = 1 / dx;
  const invDy = 1 / dy;
  const invDz = 1 / dz;

  const tx0 = (xMin - oGrid[0]) * invDx;
  const tx1 = (xMax - oGrid[0]) * invDx;
  const ty0 = (yMin - oGrid[1]) * invDy;
  const ty1 = (yMax - oGrid[1]) * invDy;
  const tz0 = (zMin - oGrid[2]) * invDz;
  const tz1 = (zMax - oGrid[2]) * invDz;

  const tMinX = Math.min(tx0, tx1), tMaxX = Math.max(tx0, tx1);
  const tMinY = Math.min(ty0, ty1), tMaxY = Math.max(ty0, ty1);
  const tMinZ = Math.min(tz0, tz1), tMaxZ = Math.max(tz0, tz1);

  const tEnter = Math.max(tMinX, tMinY, tMinZ);
  const tExit = Math.min(tMaxX, tMaxY, tMaxZ);
  const tStart = Math.max(tEnter, Math.max(0, tMinRay));
  if (tExit < tStart) {
    return { hit: false, t: 0, voxelIdx: 0, faceNormalLocal: [0, 1, 0] };
  }

  const tEps = Math.min(Math.max(1e-5 * (tExit - tStart), 1e-7), Math.max(0, (tExit - tStart) * 0.25));
  const ex = oGrid[0] + dGrid[0] * (tStart + tEps);
  const ey = oGrid[1] + dGrid[1] * (tStart + tEps);
  const ez = oGrid[2] + dGrid[2] * (tStart + tEps);

  let cx = Math.min(xMax - 1, Math.max(xMin, Math.floor(ex)));
  let cy = Math.min(yMax - 1, Math.max(yMin, Math.floor(ey)));
  let cz = Math.min(zMax - 1, Math.max(zMin, Math.floor(ez)));

  const stepX = dx >= 0 ? 1 : -1;
  const stepY = dy >= 0 ? 1 : -1;
  const stepZ = dz >= 0 ? 1 : -1;

  let tNextX = ((cx + (dx >= 0 ? 1 : 0)) - oGrid[0]) * invDx;
  let tNextY = ((cy + (dy >= 0 ? 1 : 0)) - oGrid[1]) * invDy;
  let tNextZ = ((cz + (dz >= 0 ? 1 : 0)) - oGrid[2]) * invDz;
  const tDeltaX = Math.abs(invDx);
  const tDeltaY = Math.abs(invDy);
  const tDeltaZ = Math.abs(invDz);

  let faceN: [number, number, number] = [0, 1, 0];
  if (tEnter >= Math.max(0, tMinRay) && tEnter > 0) {
    if (tMinX >= tMinY && tMinX >= tMinZ) faceN = [-stepX, 0, 0];
    else if (tMinY >= tMinZ) faceN = [0, -stepY, 0];
    else faceN = [0, 0, -stepZ];
  }

  let tCur = tStart;
  for (let iter = 0; iter < 12; iter++) {
    const vIdx = cx + (cy << 2) + (cz << 4);
    const word = vIdx >= 32 ? hi : lo;
    if (((word >>> (vIdx & 31)) & 1) !== 0) {
      return { hit: true, t: tCur, voxelIdx: vIdx, faceNormalLocal: faceN };
    }
    if (tNextX <= tNextY && tNextX <= tNextZ) {
      tCur = tNextX;
      tNextX += tDeltaX;
      cx += stepX;
      faceN = [-stepX, 0, 0];
      if (cx < xMin || cx >= xMax) break;
    } else if (tNextY <= tNextZ) {
      tCur = tNextY;
      tNextY += tDeltaY;
      cy += stepY;
      faceN = [0, -stepY, 0];
      if (cy < yMin || cy >= yMax) break;
    } else {
      tCur = tNextZ;
      tNextZ += tDeltaZ;
      cz += stepZ;
      faceN = [0, 0, -stepZ];
      if (cz < zMin || cz >= zMax) break;
    }
  }
  return { hit: false, t: 0, voxelIdx: 0, faceNormalLocal: [0, 1, 0] };
}

/** Exact CPU parity mirror of WGSL `evalSggxProjectedArea` and `packages/trees/src/sggx.ts`. */
export function evalSggxProjectedAreaCpu(
  wx: number, wy: number, wz: number,
  nx: number, ny: number, nz: number,
  sigmaVert: number,
): number {
  const nl = Math.hypot(nx, ny, nz);
  const ux = nl > 1e-6 ? nx / nl : 0;
  const uy = nl > 1e-6 ? ny / nl : 1;
  const uz = nl > 1e-6 ? nz / nl : 0;
  const wl = Math.hypot(wx, wy, wz);
  const dx = wl > 1e-6 ? wx / wl : 0;
  const dy = wl > 1e-6 ? wy / wl : 1;
  const dz = wl > 1e-6 ? wz / wl : 0;
  const cosN = dx * ux + dy * uy + dz * uz;
  const sin2N = Math.max(0, 1 - cosN * cosN);
  const sv = Math.min(2.5, Math.max(0.25, sigmaVert));
  return Math.sqrt(Math.max(1e-6, cosN * cosN * sv * sv + sin2N));
}

/** Exact CPU parity mirror of WGSL `evalSggxNdf` and `packages/trees/src/sggx.ts`. */
export function evalSggxNdfCpu(
  hx: number, hy: number, hz: number,
  nx: number, ny: number, nz: number,
  sigmaVert: number,
): number {
  const nl = Math.hypot(nx, ny, nz);
  const ux = nl > 1e-6 ? nx / nl : 0;
  const uy = nl > 1e-6 ? ny / nl : 1;
  const uz = nl > 1e-6 ? nz / nl : 0;
  const hl = Math.hypot(hx, hy, hz);
  const dx = hl > 1e-6 ? hx / hl : 0;
  const dy = hl > 1e-6 ? hy / hl : 1;
  const dz = hl > 1e-6 ? hz / hl : 0;
  const sv = Math.min(2.5, Math.max(0.25, sigmaVert));
  const cosH = dx * ux + dy * uy + dz * uz;
  const sin2H = Math.max(0, 1 - cosH * cosH);
  const q = sin2H + (cosH * cosH) / (sv * sv);
  return 1 / (Math.PI * sv * q * q);
}

/** Exact CPU parity mirror of WGSL `evalSggxMicroflakeSheen` and `packages/trees/src/sggx.ts`. */
export function evalSggxMicroflakeSheenCpu(
  sunX: number, sunY: number, sunZ: number,
  eyeX: number, eyeY: number, eyeZ: number,
  nx: number, ny: number, nz: number,
  sigmaVert: number,
  gloss: number,
  undersideFlash: number,
  gustActivity = 0,
): { specular: number; underside: number } {
  const hx = sunX + eyeX;
  const hy = sunY + eyeY;
  const hz = sunZ + eyeZ;
  const hl = Math.hypot(hx, hy, hz);
  if (hl < 1e-6) return { specular: 0, underside: 0 };
  const ndf = evalSggxNdfCpu(hx / hl, hy / hl, hz / hl, nx, ny, nz, sigmaVert);
  const sigmaV = evalSggxProjectedAreaCpu(eyeX, eyeY, eyeZ, nx, ny, nz, sigmaVert);
  const sigmaL = evalSggxProjectedAreaCpu(sunX, sunY, sunZ, nx, ny, nz, sigmaVert);
  const specular = Math.min(0.85, (ndf / Math.max(0.25, 4 * (sigmaV + sigmaL))) * gloss * 2.2);
  const forwardScatter = Math.max(0, -(sunX * eyeX + sunY * eyeY + sunZ * eyeZ));
  const grazing = Math.pow(Math.max(0, 1 - Math.abs(eyeX * nx + eyeY * ny + eyeZ * nz)), 1.5);
  const gust = Math.min(1, Math.max(0, gustActivity));
  const underside = undersideFlash * (0.25 + 0.75 * gust) * (0.35 + 0.65 * Math.max(grazing, forwardScatter));
  return { specular, underside };
}

/**
 * Exact CPU parity mirror of WGSL `canRouteSw`: routes any cluster crossing the near plane,
 * clipping off-screen, or whose padded screen bbox exceeds SW/voxel caps safely to HW VisBuffer.
 */
export function canRouteClusterSw(
  proj: {
    crossesNear: boolean | number;
    offscreen: boolean | number;
    diamPx: number;
    nearDepth: number;
    uvMin: readonly [number, number];
    uvMax: readonly [number, number];
  },
  maxDiamPx: number,
  maxAreaPx: number,
  vpW: number,
  vpH: number,
): boolean {
  if (Number(proj.crossesNear) !== 0 || Number(proj.offscreen) !== 0) return false;
  if (!(proj.diamPx > 0 && proj.diamPx <= maxDiamPx)) return false;
  if (proj.nearDepth >= 0.992) return false;
  const spanW = Math.max(0, (proj.uvMax[0] - proj.uvMin[0]) * vpW) + 2;
  const spanH = Math.max(0, (proj.uvMax[1] - proj.uvMin[1]) * vpH) + 2;
  return spanW * spanH <= maxAreaPx;
}
