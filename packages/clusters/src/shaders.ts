// Raw WGSL shaders for the Frontier Pillar 1 Cluster-LOD + Nanite Voxels + Skeletal SO(3) GPU pipeline:
//   Pass 0: ResetArgs / ClearQueueArgs (compute)
//   Pass 1: InstanceCull (compute) -> Frustum + Prev-HiZ + SO(3) Bone Bounds -> BvhQueue[0] or RetryInstances
//   Pass 2: BvhTraverse (compute, indirect ping-pong loop d = 0..maxBvhDepth) -> HW/SW Triangle + Voxel SW/HW + RetryClusters
//   Pass 3a: HwVisBuffer (drawIndirect render pass) -> r32uint visId + depth32float reversed-Z
//   Pass 3b: SwRaster (Tier A compute, `enable atomic_vec2u_min_max;`) -> atomicStoreMax(&swVisBuf[px], vec2u(visId, bits))
//   Pass 3c: VoxelRaster (Tier A compute DDA, `enable atomic_vec2u_min_max;`) -> 4x4x4 occupancy64 DDA into swVisBuf
//   Pass 3d: VoxelHwVisBuffer (Tier B fallback & large/near-crossing bricks) -> instanced cube raycast into visHwTex + depthHwTex
//   Pass 4: HiZBuildMip0 + HiZDownsample (compute) -> currHiZTex
//   Pass 5: InstanceRetry + Pass-2 BvhTraverse + RetryClusters + Pass-2 HW/SW/Voxel Append
//   Pass 6: HiZBuildMip0 + HiZDownsample (compute) -> prevHiZTex
//   Pass 7: ShadowDepth (triangles) + ShadowVoxelDepth (4x4x4 bricks) for orthographic sun-shadow DAG cuts
//   Pass 8: ResolveVisBuffer (fullscreen deferred resolve) -> merges HW + SW vis buffers, analytic barycentrics +
//           analytic SGGX microflake shading (matching packages/trees/src/sggx.ts), sun shadow & aerial haze

export const CLUSTER_WGSL_COMMON = /* wgsl */ `
const QUANT_MAX_U32: u32 = 2097151u;
const INV_QUANT_MAX: f32 = 1.0 / 2097151.0;
const ROOT_PARENT_ERROR: f32 = 1.0e30;
const BVH_EMPTY_CHILD: u32 = 0xFFFFFFFFu;
const BVH_LEAF_BIT: u32 = 0x80000000u;
const FLAG_ORTHO_CUT: u32 = 128u;
const FLAG_SHADOW_REV_Z: u32 = 256u;

const FLAG_HAS_VOXELS: u32 = 8u;
const FLAG_HAS_BONES: u32 = 16u;
const CLUSTER_FLAG_VOXEL: u32 = 1u;
const BONE_UNSKINNED: u32 = 0xFFFFu;
const VOXEL_SW_THRESH_PX: f32 = 64.0;

const SGGX_SIGMA_MIN: f32 = 0.40;
const SGGX_SIGMA_MAX: f32 = 1.70;
const SGGX_GLOSS_MIN: f32 = 0.04;
const SGGX_GLOSS_MAX: f32 = 0.35;
const SGGX_FLASH_MAX: f32 = 0.45;
const PI_F32: f32 = 3.14159265;

struct MeshDesc {
  aabbMinAndScale: vec4f, // xyz = aabbMin, w = extentScale
  rootSphere: vec4f,      // xyz = rootCenter, w = rootRadius
  meshInfo: vec4u,        // x = rootBvhNode, y = dagLevelCount, z = headerFlags, w = voxelBrickBase
}

struct FrameUniforms {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  viewMat: mat4x4f,
  prevViewMat: mat4x4f,
  cullFrustumPlanes: array<vec4f, 6>,
  viewProjParams: vec4f,         // (p00, p11, p22, p32)
  prevProjParams: vec4f,         // (p00, p11, p22, p32)
  cullCamPosAndNear: vec4f,      // xyz = cullCamPos, w = cullZNear
  viewCamPosAndProjScale: vec4f, // xyz = viewCamPos, w = cullProjScale
  meshAabbMinAndScale: vec4f,    // xyz = mesh0 aabbMin, w = extentScale
  rootSphere: vec4f,             // xyz = mesh0 rootCenter, w = rootRadius
  viewportAndTau: vec4f,         // x = width, y = height, z = tau, w = f32(maxDagLevelCount)
  countsAndFlags: vec4u,         // x = instanceCount, y = maxQueueItems, z = maxHwClusters, w = flags
  sunDirAndIntensity: vec4f,     // xyz = sunDir, w = intensity
  skyColorAndFog: vec4f,         // xyz = horizon sky RGB, w = fogDensity
  hizAndSwParams: vec4f,         // x = swThresholdPx, y = prevNear, z = viewNear, w = f32(hizMipCount)
  extraLimits: vec4u,            // x = maxSwClusters, y = maxRetryClusters, z = hizW, w = hizH
  voxelAndBoneLimits: vec4u,     // x = maxVoxClusters, y = voxSwBase, z = voxHwBase, w = boneTransformCount
  voxelHandoff: vec4f,           // x = startM, y = endM, z = handoffActive (0|1), w = shadowFilter (0=all, 1=static, 2=dynamic)
  meshes: array<MeshDesc, 64>,
}

struct InstanceDesc {
  row0: vec4f,         // (m00, m01, m02, tx)
  row1: vec4f,         // (m10, m11, m12, ty)
  row2: vec4f,         // (m20, m21, m22, tz)
  scaleInfo: vec4f,    // (maxScale, minScale, coneCullAllowed, materialId)
  assemblyInfo: vec4u, // (meshId, boneBase, socketBoneIdx, bitcast<u32>(maxBoneDisp))
}

struct BoneTransform {
  quat: vec4f,         // unit quaternion (x, y, z, w) for world-space SO(3) rotation
  transAndGust: vec4f, // xyz = world translation t_w, w = gustActivity (0..1)
}

struct Bvh4Node {
  spheres: array<vec4f, 4>,
  maxParentError: vec4f,
  minSelfError: vec4f,
  childRefs: vec4u,
}

struct ClusterDesc {
  selfGroupSphere: vec4f,
  parentGroupSphere: vec4f,
  cullSphere: vec4f,
  selfError: f32,
  parentError: f32,
  vertexOffset: u32,
  triByteOffset: u32,
  packedCone: u32,
  countsAndMat: u32,
  dagLevelAndGroup: u32,
  primFlagsAndBone: u32,
}

struct PackedVertex {
  pos0: u32,
  pos1: u32,
  normalOct: u32,
  uvF16: u32,
}

struct VoxelBrick {
  occupancyLo: u32,
  occupancyHi: u32,
  albedoAndFlash: u32,
  tintAndTransmittance: u32,
  originAndStep: vec4f,
  octantNormals: vec4u,
  octantAo: vec2u,
  octantLumaVar: vec2u,
}

struct BvhQueueItem {
  instanceId: u32,
  nodeIdx: u32,
}

struct BvhQueueBufferAtomic {
  wgX: atomic<u32>,
  wgY: u32,
  wgZ: u32,
  itemCount: atomic<u32>,
  items: array<BvhQueueItem>,
}

struct BvhQueueBufferRead {
  wgX: u32,
  wgY: u32,
  wgZ: u32,
  itemCount: u32,
  items: array<BvhQueueItem>,
}

struct VisibleClusterSlot {
  instanceId: u32,
  clusterId: u32,
}

struct DrawAndStatsAtomic {
  // Byte 0: Pass 1 HW triangle drawIndirect
  p1HwVertexCount: u32,
  p1HwInstanceCount: atomic<u32>,
  p1HwFirstVertex: u32,
  p1HwFirstInstance: u32,

  // Byte 16: Pass 1 SW triangle dispatchIndirect
  p1SwWgX: u32,
  p1SwWgY: u32,
  p1SwWgZ: u32,
  p1SwCount: atomic<u32>,

  // Byte 32: Pass 2 HW triangle drawIndirect
  p2HwVertexCount: u32,
  p2HwInstanceCount: atomic<u32>,
  p2HwFirstVertex: u32,
  p2HwFirstInstance: u32,

  // Byte 48: Pass 2 SW triangle dispatchIndirect
  p2SwWgX: u32,
  p2SwWgY: u32,
  p2SwWgZ: u32,
  p2SwCount: atomic<u32>,

  // Byte 64: Pass 1 Tier-A Compute Voxel dispatchIndirect
  p1VoxWgX: u32,
  p1VoxWgY: u32,
  p1VoxWgZ: u32,
  p1VoxCount: atomic<u32>,

  // Byte 80: Pass 2 Tier-A Compute Voxel dispatchIndirect
  p2VoxWgX: u32,
  p2VoxWgY: u32,
  p2VoxWgZ: u32,
  p2VoxCount: atomic<u32>,

  // Byte 96: Pass 1 HW Voxel drawIndirect (Tier B & large/near-crossing bricks & shadows)
  p1VoxHwVertexCount: u32,
  p1VoxHwInstanceCount: atomic<u32>,
  p1VoxHwFirstVertex: u32,
  p1VoxHwFirstInstance: u32,

  // Byte 112: Pass 2 HW Voxel drawIndirect
  p2VoxHwVertexCount: u32,
  p2VoxHwInstanceCount: atomic<u32>,
  p2VoxHwFirstVertex: u32,
  p2VoxHwFirstInstance: u32,

  // Byte 128: RetryCluster dispatchIndirect (slots live in visibleClusters[retryBase..])
  retryClusterWgX: atomic<u32>,
  retryClusterWgY: u32,
  retryClusterWgZ: u32,
  retryClusterCount: atomic<u32>,

  // Byte 144..223: Telemetry counters & pass1 watermarks
  visibleInstances: atomic<u32>,
  visitedBvhNodes: atomic<u32>,
  testedClusters: atomic<u32>,
  visibleClusters: atomic<u32>,

  visibleTriangles: atomic<u32>,
  hwClusters: atomic<u32>,
  swClusters: atomic<u32>,
  voxelClusters: atomic<u32>,

  visibleVoxels: atomic<u32>,
  occludedInstances: atomic<u32>,
  disoccludedInstances: atomic<u32>,
  occludedClusters: atomic<u32>,

  disoccludedClusters: atomic<u32>,
  pass1HwCount: u32,
  pass1SwCount: u32,
  pass1VoxCount: u32,

  pass1VoxHwCount: u32,
  queueOverflow: atomic<u32>,
  clusterOverflow: atomic<u32>,
  retryOverflow: atomic<u32>,

  pad0: u32,
  pad1: u32,
  pad2: u32,
  pad3: u32,
  pad4: u32,
  pad5: u32,
  pad6: u32,
  pad7: u32,
}

struct DrawAndStatsRead {
  p1HwVertexCount: u32,
  p1HwInstanceCount: u32,
  p1HwFirstVertex: u32,
  p1HwFirstInstance: u32,

  p1SwWgX: u32,
  p1SwWgY: u32,
  p1SwWgZ: u32,
  p1SwCount: u32,

  p2HwVertexCount: u32,
  p2HwInstanceCount: u32,
  p2HwFirstVertex: u32,
  p2HwFirstInstance: u32,

  p2SwWgX: u32,
  p2SwWgY: u32,
  p2SwWgZ: u32,
  p2SwCount: u32,

  p1VoxWgX: u32,
  p1VoxWgY: u32,
  p1VoxWgZ: u32,
  p1VoxCount: u32,

  p2VoxWgX: u32,
  p2VoxWgY: u32,
  p2VoxWgZ: u32,
  p2VoxCount: u32,

  p1VoxHwVertexCount: u32,
  p1VoxHwInstanceCount: u32,
  p1VoxHwFirstVertex: u32,
  p1VoxHwFirstInstance: u32,

  p2VoxHwVertexCount: u32,
  p2VoxHwInstanceCount: u32,
  p2VoxHwFirstVertex: u32,
  p2VoxHwFirstInstance: u32,

  retryClusterWgX: u32,
  retryClusterWgY: u32,
  retryClusterWgZ: u32,
  retryClusterCount: u32,

  visibleInstances: u32,
  visitedBvhNodes: u32,
  testedClusters: u32,
  visibleClusters: u32,

  visibleTriangles: u32,
  hwClusters: u32,
  swClusters: u32,
  voxelClusters: u32,

  visibleVoxels: u32,
  occludedInstances: u32,
  disoccludedInstances: u32,
  occludedClusters: u32,

  disoccludedClusters: u32,
  pass1HwCount: u32,
  pass1SwCount: u32,
  pass1VoxCount: u32,

  pass1VoxHwCount: u32,
  queueOverflow: u32,
  clusterOverflow: u32,
  retryOverflow: u32,

  pad0: u32,
  pad1: u32,
  pad2: u32,
  pad3: u32,
  pad4: u32,
  pad5: u32,
  pad6: u32,
  pad7: u32,
}

struct ProjectedSphere {
  uvMin: vec2f,
  uvMax: vec2f,
  nearDepth: f32,
  diamPx: f32,
  crossesNear: u32,
  offscreen: u32,
}

struct VoxelHit {
  hit: bool,
  t: f32,
  voxelIdx: u32,
  faceNormalLocal: vec3f,
}

fn quatRotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn quatRotateInv(q: vec4f, v: vec3f) -> vec3f {
  let iq = -q.xyz;
  let t = 2.0 * cross(iq, v);
  return v + q.w * t + cross(iq, t);
}

fn resolveBoneIndex(inst: InstanceDesc, desc: ClusterDesc, meshFlags: u32) -> u32 {
  let sockBone = inst.assemblyInfo.z;
  if (sockBone != BONE_UNSKINNED) {
    return inst.assemblyInfo.y + sockBone;
  }
  if ((meshFlags & FLAG_HAS_BONES) != 0u) {
    let cBone = (desc.primFlagsAndBone >> 16u) & 0xFFFFu;
    if (cBone != BONE_UNSKINNED) {
      return inst.assemblyInfo.y + cBone;
    }
  }
  return BONE_UNSKINNED;
}

fn isTreeAssembly(inst: InstanceDesc, meshFlags: u32) -> bool {
  return inst.assemblyInfo.z != BONE_UNSKINNED || ((meshFlags & FLAG_HAS_BONES) != 0u);
}

fn unpackHandoffImp(packedW: f32, handoffActive: f32) -> f32 {
  if (handoffActive < 0.5 || handoffActive >= 1.5) {
    return 0.0;
  }
  return clamp(floor(max(packedW, 0.0)) * (1.0 / 4095.0), 0.0, 1.0);
}

fn unpackGustActivity(packedW: f32, handoffActive: f32) -> f32 {
  if (handoffActive < 0.5 || handoffActive >= 1.5) {
    return clamp(packedW, 0.0, 1.0);
  }
  return clamp(fract(max(packedW, 0.0)) * (1.0 / 0.99), 0.0, 1.0);
}

fn evalDistanceHandoffImp(inst: InstanceDesc, mesh: MeshDesc, camPos: vec3f, voxHandoff: vec4f, radiusPad: f32) -> f32 {
  if (voxHandoff.z < 1.5 || !isTreeAssembly(inst, mesh.meshInfo.z)) {
    return 0.0;
  }
  let center = transformPoint(inst, mesh.rootSphere.xyz);
  let dist = length(center - camPos);
  var nearImp = 0.0;
  if (voxHandoff.y > voxHandoff.x) {
    nearImp = 1.0 - smoothstep(voxHandoff.x, voxHandoff.y, dist + radiusPad);
  }
  let farStart = floor(voxHandoff.z);
  let farSpan = fract(voxHandoff.z) * 2000.0;
  var farImp = 0.0;
  if (farSpan > 1.0) {
    farImp = smoothstep(farStart, farStart + farSpan, max(0.0, dist - radiusPad));
  }
  return clamp(max(nearImp, farImp), 0.0, 1.0);
}

// Bit-exact screen-space dither hash matching webgpu-trees pixelShare() for zero-double-render handoff.
fn pixelShareCluster(px: u32, py: u32) -> f32 {
  var h: u32 = (px * 0x27d4eb2du) ^ (py * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = h ^ (h >> 12u);
  return f32(h & 0xFFFFu) * (1.0 / 65536.0);
}

fn transformPoint(inst: InstanceDesc, p: vec3f) -> vec3f {
  return vec3f(
    dot(inst.row0.xyz, p) + inst.row0.w,
    dot(inst.row1.xyz, p) + inst.row1.w,
    dot(inst.row2.xyz, p) + inst.row2.w,
  );
}

fn safeNormalize(v: vec3f, fallback: vec3f) -> vec3f {
  let l2 = dot(v, v);
  if (l2 > 1e-12) {
    return v * inverseSqrt(l2);
  }
  return fallback;
}

fn transformNormal(inst: InstanceDesc, n: vec3f) -> vec3f {
  let r0 = inst.row0.xyz;
  let r1 = inst.row1.xyz;
  let r2 = inst.row2.xyz;
  let c0 = cross(r1, r2);
  let c1 = cross(r2, r0);
  let c2 = cross(r0, r1);
  let s = select(1.0, -1.0, dot(r0, c0) < 0.0);
  let wn = vec3f(dot(c0, n), dot(c1, n), dot(c2, n)) * s;
  return safeNormalize(wn, vec3f(0.0, 1.0, 0.0));
}

fn inverseInstanceMatVec(inst: InstanceDesc, v: vec3f) -> vec3f {
  let r0 = inst.row0.xyz;
  let r1 = inst.row1.xyz;
  let r2 = inst.row2.xyz;
  let c0 = cross(r1, r2);
  let c1 = cross(r2, r0);
  let c2 = cross(r0, r1);
  let det = dot(r0, c0);
  let safeDet = select(1.0, det, abs(det) > 1e-12);
  return (c0 * v.x + c1 * v.y + c2 * v.z) / safeDet;
}

fn dequantizeVertexPos(pv: PackedVertex, aabbMin: vec3f, extentScale: f32) -> vec3f {
  let qx = pv.pos0 & QUANT_MAX_U32;
  let qy = (pv.pos0 >> 21u) | ((pv.pos1 & 0x3FFu) << 11u);
  let qz = (pv.pos1 >> 10u) & QUANT_MAX_U32;
  return aabbMin + vec3f(f32(qx), f32(qy), f32(qz)) * (extentScale * INV_QUANT_MAX);
}

fn decodeOctNormal(packed: u32) -> vec3f {
  let oct = unpack2x16snorm(packed);
  var n = vec3f(oct.x, oct.y, 1.0 - abs(oct.x) - abs(oct.y));
  if (n.z < 0.0) {
    let sx = select(-1.0, 1.0, n.x >= 0.0);
    let sy = select(-1.0, 1.0, n.y >= 0.0);
    n = vec3f((1.0 - abs(n.y)) * sx, (1.0 - abs(n.x)) * sy, n.z);
  }
  return safeNormalize(n, vec3f(0.0, 1.0, 0.0));
}

fn decodeOctNormal8(octantNormals: vec4u, oct: u32) -> vec3f {
  let word = octantNormals[oct >> 1u];
  let p16 = select(word & 0xFFFFu, word >> 16u, (oct & 1u) != 0u);
  let oct2 = unpack4x8snorm(p16).xy;
  var n = vec3f(oct2.x, oct2.y, 1.0 - abs(oct2.x) - abs(oct2.y));
  if (n.z < 0.0) {
    let sx = select(-1.0, 1.0, n.x >= 0.0);
    let sy = select(-1.0, 1.0, n.y >= 0.0);
    n = vec3f((1.0 - abs(n.y)) * sx, (1.0 - abs(n.x)) * sy, n.z);
  }
  return safeNormalize(n, vec3f(0.0, 1.0, 0.0));
}

fn unpackRgba8Vec4(packed: u32) -> vec4f {
  return unpack4x8unorm(packed);
}

fn testOccupancy64(occLo: u32, occHi: u32, voxelIdx: u32) -> bool {
  let word = select(occLo, occHi, voxelIdx >= 32u);
  return ((word >> (voxelIdx & 31u)) & 1u) != 0u;
}

struct OccupiedBounds {
  bMin: vec3i,
  bMax: vec3i,
}

fn computeOccupiedBounds(occLo: u32, occHi: u32) -> OccupiedBounds {
  if (occLo == 0u && occHi == 0u) {
    return OccupiedBounds(vec3i(0, 0, 0), vec3i(0, 0, 0));
  }
  let z0 = (occLo & 0xFFFFu) != 0u;
  let z1 = (occLo >> 16u) != 0u;
  let z2 = (occHi & 0xFFFFu) != 0u;
  let z3 = (occHi >> 16u) != 0u;
  let zMin = select(select(select(3i, 2i, z2), 1i, z1), 0i, z0);
  let zMax = select(select(select(1i, 2i, z1), 3i, z2), 4i, z3);

  let xyMask = (occLo & 0xFFFFu) | (occLo >> 16u) | (occHi & 0xFFFFu) | (occHi >> 16u);
  let y0 = (xyMask & 0x000Fu) != 0u;
  let y1 = (xyMask & 0x00F0u) != 0u;
  let y2 = (xyMask & 0x0F00u) != 0u;
  let y3 = (xyMask & 0xF000u) != 0u;
  let yMin = select(select(select(3i, 2i, y2), 1i, y1), 0i, y0);
  let yMax = select(select(select(1i, 2i, y1), 3i, y2), 4i, y3);

  let xMask = (xyMask & 0xFu) | ((xyMask >> 4u) & 0xFu) | ((xyMask >> 8u) & 0xFu) | ((xyMask >> 12u) & 0xFu);
  let x0 = (xMask & 1u) != 0u;
  let x1 = (xMask & 2u) != 0u;
  let x2 = (xMask & 4u) != 0u;
  let x3 = (xMask & 8u) != 0u;
  let xMin = select(select(select(3i, 2i, x2), 1i, x1), 0i, x0);
  let xMax = select(select(select(1i, 2i, x1), 3i, x2), 4i, x3);

  return OccupiedBounds(vec3i(xMin, yMin, zMin), vec3i(xMax, yMax, zMax));
}

// Fast 4x4x4 VoxelBrick DDA with exact 64-bit occupied AABB tightening & near-plane clipping (bit-exact with CPU raycastVoxelBrickDdaCpu).
fn raycastVoxelBrickDda(
  oGrid: vec3f,
  dGrid: vec3f,
  occLo: u32,
  occHi: u32,
  tMinRay: f32,
) -> VoxelHit {
  var res = VoxelHit(false, 0.0, 0u, vec3f(0.0, 1.0, 0.0));
  if (occLo == 0u && occHi == 0u) {
    return res;
  }

  let bounds = computeOccupiedBounds(occLo, occHi);
  let xMinI = bounds.bMin.x;
  let yMinI = bounds.bMin.y;
  let zMinI = bounds.bMin.z;
  let xMaxI = bounds.bMax.x;
  let yMaxI = bounds.bMax.y;
  let zMaxI = bounds.bMax.z;

  let bMin = vec3f(bounds.bMin);
  let bMax = vec3f(bounds.bMax);

  let eps = 1e-8;
  let dx = select(dGrid.x, select(-eps, eps, dGrid.x >= 0.0), abs(dGrid.x) < eps);
  let dy = select(dGrid.y, select(-eps, eps, dGrid.y >= 0.0), abs(dGrid.y) < eps);
  let dz = select(dGrid.z, select(-eps, eps, dGrid.z >= 0.0), abs(dGrid.z) < eps);
  let invD = vec3f(1.0 / dx, 1.0 / dy, 1.0 / dz);

  let t0 = (bMin - oGrid) * invD;
  let t1 = (bMax - oGrid) * invD;
  let tMin3 = min(t0, t1);
  let tMax3 = max(t0, t1);
  let tEnter = max(max(tMin3.x, tMin3.y), tMin3.z);
  let tExit = min(min(tMax3.x, tMax3.y), tMax3.z);
  let tFloor = max(0.0, tMinRay);
  let tStart = max(tEnter, tFloor);
  if (tExit < tStart) {
    return res;
  }

  let tSpan = max(0.0, tExit - tStart);
  let tEps = min(max(1e-5 * tSpan, 1e-7), tSpan * 0.25);
  let entryP = oGrid + dGrid * (tStart + tEps);
  var cell = clamp(vec3i(floor(entryP)), vec3i(xMinI, yMinI, zMinI), vec3i(xMaxI - 1, yMaxI - 1, zMaxI - 1));

  let stepI = vec3i(
    select(-1, 1, dx >= 0.0),
    select(-1, 1, dy >= 0.0),
    select(-1, 1, dz >= 0.0),
  );
  let nextBound = vec3f(
    f32(cell.x + select(0, 1, dx >= 0.0)),
    f32(cell.y + select(0, 1, dy >= 0.0)),
    f32(cell.z + select(0, 1, dz >= 0.0)),
  );
  var tMax = (nextBound - oGrid) * invD;
  let tDelta = abs(invD);

  var faceN = vec3f(0.0, 1.0, 0.0);
  if (tEnter >= tFloor && tEnter > 0.0) {
    if (tMin3.x >= tMin3.y && tMin3.x >= tMin3.z) {
      faceN = vec3f(-f32(stepI.x), 0.0, 0.0);
    } else if (tMin3.y >= tMin3.z) {
      faceN = vec3f(0.0, -f32(stepI.y), 0.0);
    } else {
      faceN = vec3f(0.0, 0.0, -f32(stepI.z));
    }
  }

  var tCur = tStart;
  for (var iter = 0u; iter < 12u; iter = iter + 1u) {
    let vIdx = u32(cell.x) + (u32(cell.y) << 2u) + (u32(cell.z) << 4u);
    if (testOccupancy64(occLo, occHi, vIdx)) {
      res.hit = true;
      res.t = tCur;
      res.voxelIdx = vIdx;
      res.faceNormalLocal = faceN;
      return res;
    }

    if (tMax.x <= tMax.y && tMax.x <= tMax.z) {
      tCur = tMax.x;
      tMax.x = tMax.x + tDelta.x;
      cell.x = cell.x + stepI.x;
      faceN = vec3f(-f32(stepI.x), 0.0, 0.0);
      if (cell.x < xMinI || cell.x >= xMaxI) { break; }
    } else if (tMax.y <= tMax.z) {
      tCur = tMax.y;
      tMax.y = tMax.y + tDelta.y;
      cell.y = cell.y + stepI.y;
      faceN = vec3f(0.0, -f32(stepI.y), 0.0);
      if (cell.y < yMinI || cell.y >= yMaxI) { break; }
    } else {
      tCur = tMax.z;
      tMax.z = tMax.z + tDelta.z;
      cell.z = cell.z + stepI.z;
      faceN = vec3f(0.0, 0.0, -f32(stepI.z));
      if (cell.z < zMinI || cell.z >= zMaxI) { break; }
    }
  }
  return res;
}

fn voxelHashU32(xIn: u32) -> u32 {
  var x = xIn;
  x = ((x >> 16u) ^ x) * 0x45d9f3bu;
  x = ((x >> 16u) ^ x) * 0x45d9f3bu;
  return (x >> 16u) ^ x;
}

fn voxelCellHash1(cell: vec3i, seed: u32) -> f32 {
  let h = voxelHashU32(
    (u32(cell.x) * 73856093u) ^
    (u32(cell.y) * 19349663u) ^
    (u32(cell.z) * 83492791u) ^
    (seed * 2654435761u)
  );
  return f32(h & 0xFFFFu) * (1.0 / 65535.0);
}

fn voxelCellHash3(cell: vec3i, seed: u32) -> vec3f {
  let h0 = voxelHashU32(
    (u32(cell.x) * 73856093u) ^
    (u32(cell.y) * 19349663u) ^
    (u32(cell.z) * 83492791u) ^
    (seed * 2654435761u)
  );
  let h1 = voxelHashU32(h0 ^ 0x9e3779b9u);
  let h2 = voxelHashU32(h1 ^ 0x85ebca6bu);
  return vec3f(f32(h0 & 0xFFFFu), f32(h1 & 0xFFFFu), f32(h2 & 0xFFFFu)) * (1.0 / 65535.0);
}

// Fast 3D local-space value noise for porous sub-voxel leaf-tuft silhouettes (100% locked to tree local space -> zero wind swimming).
fn voxelTuftNoise3(p: vec3f, seed: u32) -> f32 {
  let fl = floor(p);
  let i = vec3i(fl);
  let f = p - fl;
  let u = f * f * (3.0 - 2.0 * f);
  let c000 = voxelCellHash1(i, seed);
  let c100 = voxelCellHash1(i + vec3i(1, 0, 0), seed);
  let c010 = voxelCellHash1(i + vec3i(0, 1, 0), seed);
  let c110 = voxelCellHash1(i + vec3i(1, 1, 0), seed);
  let c001 = voxelCellHash1(i + vec3i(0, 0, 1), seed);
  let c101 = voxelCellHash1(i + vec3i(1, 0, 1), seed);
  let c011 = voxelCellHash1(i + vec3i(0, 1, 1), seed);
  let c111 = voxelCellHash1(i + vec3i(1, 1, 1), seed);
  let x00 = mix(c000, c100, u.x);
  let x10 = mix(c010, c110, u.x);
  let x01 = mix(c001, c101, u.x);
  let x11 = mix(c011, c111, u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}

// Organic sub-voxel sphere/puff DDA inside 4x4x4 VoxelBrick to eliminate crisp cube faces & 90-degree corners.
fn raycastVoxelBrickOrganic(
  oGrid: vec3f,
  dGrid: vec3f,
  occLo: u32,
  occHi: u32,
  tMinRay: f32,
  instSeed: u32,
  isBark: bool,
) -> VoxelHit {
  var res = VoxelHit(false, 0.0, 0u, vec3f(0.0, 1.0, 0.0));
  if (occLo == 0u && occHi == 0u) {
    return res;
  }

  let bounds = computeOccupiedBounds(occLo, occHi);
  let xMinI = bounds.bMin.x;
  let yMinI = bounds.bMin.y;
  let zMinI = bounds.bMin.z;
  let xMaxI = bounds.bMax.x;
  let yMaxI = bounds.bMax.y;
  let zMaxI = bounds.bMax.z;

  let bMin = vec3f(bounds.bMin);
  let bMax = vec3f(bounds.bMax);

  let eps = 1e-8;
  let dx = select(dGrid.x, select(-eps, eps, dGrid.x >= 0.0), abs(dGrid.x) < eps);
  let dy = select(dGrid.y, select(-eps, eps, dGrid.y >= 0.0), abs(dGrid.y) < eps);
  let dz = select(dGrid.z, select(-eps, eps, dGrid.z >= 0.0), abs(dGrid.z) < eps);
  let invD = vec3f(1.0 / dx, 1.0 / dy, 1.0 / dz);

  let t0 = (bMin - oGrid) * invD;
  let t1 = (bMax - oGrid) * invD;
  let tMin3 = min(t0, t1);
  let tMax3 = max(t0, t1);
  let tEnter = max(max(tMin3.x, tMin3.y), tMin3.z);
  let tExit = min(min(tMax3.x, tMax3.y), tMax3.z);
  let tFloor = max(0.0, tMinRay);
  let tStart = max(tEnter, tFloor);
  if (tExit < tStart) {
    return res;
  }

  let tSpan = max(0.0, tExit - tStart);
  let tEps = min(max(1e-5 * tSpan, 1e-7), tSpan * 0.25);
  let entryP = oGrid + dGrid * (tStart + tEps);
  var cell = clamp(vec3i(floor(entryP)), vec3i(xMinI, yMinI, zMinI), vec3i(xMaxI - 1, yMaxI - 1, zMaxI - 1));

  let stepI = vec3i(
    select(-1, 1, dx >= 0.0),
    select(-1, 1, dy >= 0.0),
    select(-1, 1, dz >= 0.0),
  );
  let nextBound = vec3f(
    f32(cell.x + select(0, 1, dx >= 0.0)),
    f32(cell.y + select(0, 1, dy >= 0.0)),
    f32(cell.z + select(0, 1, dz >= 0.0)),
  );
  var tMax = (nextBound - oGrid) * invD;
  let tDelta = abs(invD);

  var faceN = vec3f(0.0, 1.0, 0.0);
  if (tEnter >= tFloor && tEnter > 0.0) {
    if (tMin3.x >= tMin3.y && tMin3.x >= tMin3.z) {
      faceN = vec3f(-f32(stepI.x), 0.0, 0.0);
    } else if (tMin3.y >= tMin3.z) {
      faceN = vec3f(0.0, -f32(stepI.y), 0.0);
    } else {
      faceN = vec3f(0.0, 0.0, -f32(stepI.z));
    }
  }

  let rayA = dot(dGrid, dGrid);
  let invRayA = 1.0 / max(rayA, 1e-12);
  var tCur = tStart;
  for (var iter = 0u; iter < 12u; iter = iter + 1u) {
    let vIdx = u32(cell.x) + (u32(cell.y) << 2u) + (u32(cell.z) << 4u);
    let tNext = min(min(tMax.x, tMax.y), tMax.z);
    if (testOccupancy64(occLo, occHi, vIdx)) {
      let h3 = voxelCellHash3(cell, instSeed);
      let h1 = voxelCellHash1(cell, instSeed ^ 0x517cc1b7u);
      let jitterScale = select(0.24, 0.06, isBark);
      let center = vec3f(cell) + 0.5 + (h3 - 0.5) * jitterScale;
      let maxRad = select(0.56 + h1 * 0.04, 0.54, isBark);

      let ro = oGrid - center;
      let b = dot(ro, dGrid);
      let c = dot(ro, ro) - maxRad * maxRad;
      let disc = b * b - rayA * c;
      if (disc >= 0.0) {
        let sq = sqrt(disc);
        let s0 = (-b - sq) * invRayA;
        let s1 = (-b + sq) * invRayA;
        if (s1 >= tCur && s0 <= tNext) {
          let tEnterCell = max(tCur, s0);
          let tExitCell = min(tNext, s1);
          if (isBark) {
            let hitP = oGrid + dGrid * tEnterCell;
            res.hit = true;
            res.t = tEnterCell;
            res.voxelIdx = vIdx;
            res.faceNormalLocal = safeNormalize(hitP - center, faceN);
            return res;
          }
          // Feathery local-space organic leaf-spray silhouette:
          // evaluate closest point on ray inside cell against a 2-octave perturbed puff radius
          // so outer cell walls break into natural leaf clusters (never flat cube faces).
          let tClosest = clamp(-b * invRayA, tEnterCell, tExitCell);
          let pClosest = oGrid + dGrid * tClosest;
          let rDist = length(pClosest - center);
          var orgR = maxRad;
          if (rDist > 0.25) {
            let seedOff = vec3f(
              f32(instSeed & 31u) * 1.37,
              f32((instSeed >> 5u) & 31u) * 1.13,
              f32((instSeed >> 10u) & 15u) * 0.79,
            );
            let n1 = voxelTuftNoise3(pClosest * 3.4 + seedOff, instSeed ^ 0x27d4eb2du);
            let n2 = voxelTuftNoise3(pClosest * 7.6 + seedOff * 1.7, instSeed ^ 0x9e3779b9u);
            orgR = 0.28 + n1 * 0.21 + n2 * 0.11;
          }
          if (rDist <= orgR) {
            let halfChord = sqrt(max(0.0, orgR * orgR - rDist * rDist)) * sqrt(invRayA);
            let tHit = clamp(tClosest - halfChord, tCur, tNext);
            let hitP = oGrid + dGrid * tHit;
            res.hit = true;
            res.t = tHit;
            res.voxelIdx = vIdx;
            res.faceNormalLocal = safeNormalize(hitP - center, faceN);
            return res;
          }
        }
      }
    }

    if (tMax.x <= tMax.y && tMax.x <= tMax.z) {
      tCur = tMax.x;
      tMax.x = tMax.x + tDelta.x;
      cell.x = cell.x + stepI.x;
      faceN = vec3f(-f32(stepI.x), 0.0, 0.0);
      if (cell.x < xMinI || cell.x >= xMaxI) { break; }
    } else if (tMax.y <= tMax.z) {
      tCur = tMax.y;
      tMax.y = tMax.y + tDelta.y;
      cell.y = cell.y + stepI.y;
      faceN = vec3f(0.0, -f32(stepI.y), 0.0);
      if (cell.y < yMinI || cell.y >= yMaxI) { break; }
    } else {
      tCur = tMax.z;
      tMax.z = tMax.z + tDelta.z;
      cell.z = cell.z + stepI.z;
      faceN = vec3f(0.0, 0.0, -f32(stepI.z));
      if (cell.z < zMinI || cell.z >= zMaxI) { break; }
    }
  }
  return res;
}

// 36-vertex outward-CCW unit cube [0, 1]^3 corner lookup (used by Tier-B HW voxel & shadow voxel passes).
fn cubeCorner(vertexIndex: u32) -> vec3f {
  var lut = array<vec3f, 36>(
    // +Z (normal +Z)
    vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 1.0), vec3f(1.0, 1.0, 1.0),
    vec3f(0.0, 0.0, 1.0), vec3f(1.0, 1.0, 1.0), vec3f(0.0, 1.0, 1.0),
    // -Z (normal -Z)
    vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0),
    vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(1.0, 1.0, 0.0),
    // +X (normal +X)
    vec3f(1.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), vec3f(1.0, 1.0, 0.0),
    vec3f(1.0, 0.0, 1.0), vec3f(1.0, 1.0, 0.0), vec3f(1.0, 1.0, 1.0),
    // -X (normal -X)
    vec3f(0.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 1.0),
    vec3f(0.0, 0.0, 0.0), vec3f(0.0, 1.0, 1.0), vec3f(0.0, 1.0, 0.0),
    // +Y (normal +Y)
    vec3f(0.0, 1.0, 1.0), vec3f(1.0, 1.0, 1.0), vec3f(1.0, 1.0, 0.0),
    vec3f(0.0, 1.0, 1.0), vec3f(1.0, 1.0, 0.0), vec3f(0.0, 1.0, 0.0),
    // -Y (normal -Y)
    vec3f(0.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0), vec3f(1.0, 0.0, 1.0),
    vec3f(0.0, 0.0, 0.0), vec3f(1.0, 0.0, 1.0), vec3f(0.0, 0.0, 1.0),
  );
  return lut[min(vertexIndex, 35u)];
}

fn evalSggxProjectedArea(w: vec3f, n: vec3f, sigmaVert: f32) -> f32 {
  let un = safeNormalize(n, vec3f(0.0, 1.0, 0.0));
  let uw = safeNormalize(w, vec3f(0.0, 1.0, 0.0));
  let cosN = dot(uw, un);
  let sin2N = max(0.0, 1.0 - cosN * cosN);
  let sv = clamp(sigmaVert, 0.25, 2.5);
  return sqrt(max(1e-6, cosN * cosN * sv * sv + sin2N));
}

fn evalSggxNdf(h: vec3f, n: vec3f, sigmaVert: f32) -> f32 {
  let un = safeNormalize(n, vec3f(0.0, 1.0, 0.0));
  let uh = safeNormalize(h, vec3f(0.0, 1.0, 0.0));
  let sv = clamp(sigmaVert, 0.25, 2.5);
  let cosH = dot(uh, un);
  let sin2H = max(0.0, 1.0 - cosH * cosH);
  let q = sin2H + (cosH * cosH) / (sv * sv);
  return 1.0 / (PI_F32 * sv * q * q);
}

// Returns vec2f(specularSheen, undersideGustFlash) matching packages/trees/src/sggx.ts
fn evalSggxMicroflakeSheen(
  sunDir: vec3f,
  viewDir: vec3f,
  macroN: vec3f,
  sigmaVert: f32,
  gloss: f32,
  undersideFlash: f32,
  gustActivity: f32,
) -> vec2f {
  let hSum = sunDir + viewDir;
  let hl2 = dot(hSum, hSum);
  if (hl2 < 1e-12) {
    return vec2f(0.0, 0.0);
  }
  let halfV = hSum * inverseSqrt(hl2);
  let ndf = evalSggxNdf(halfV, macroN, sigmaVert);
  let sigmaV = evalSggxProjectedArea(viewDir, macroN, sigmaVert);
  let sigmaL = evalSggxProjectedArea(sunDir, macroN, sigmaVert);
  let spec = min(0.85, (ndf / max(0.25, 4.0 * (sigmaV + sigmaL))) * gloss * 2.2);

  let forwardScatter = max(0.0, -dot(sunDir, viewDir));
  let grazing = pow(max(0.0, 1.0 - abs(dot(viewDir, macroN))), 1.5);
  let gust = clamp(gustActivity, 0.0, 1.0);
  let underside = undersideFlash * (0.25 + 0.75 * gust) * (0.35 + 0.65 * max(grazing, forwardScatter));
  return vec2f(spec, underside);
}

fn sphereInFrustum(planes: array<vec4f, 6>, center: vec3f, radius: f32) -> bool {
  for (var i = 0u; i < 6u; i = i + 1u) {
    let p = planes[i];
    if (dot(p.xyz, center) + p.w < -radius) {
      return false;
    }
  }
  return true;
}

fn evalScreenError(
  worldCenter: vec3f,
  localRadius: f32,
  localError: f32,
  maxScale: f32,
  camPos: vec3f,
  zNear: f32,
  projScale: f32,
  useFarBound: bool,
) -> f32 {
  if (localError <= 0.0) {
    return 0.0;
  }
  if (localError >= 1.0e29) {
    return ROOT_PARENT_ERROR;
  }
  let dist = length(worldCenter - camPos);
  let rad = localRadius * maxScale;
  let denom = max(select(dist - rad, dist + rad, useFarBound), zNear);
  return (localError * maxScale / denom) * projScale;
}

fn evalCutError(
  worldCenter: vec3f,
  localRadius: f32,
  localError: f32,
  maxScale: f32,
  camPos: vec3f,
  zNear: f32,
  projScale: f32,
  useFarBound: bool,
  isOrtho: bool,
) -> f32 {
  if (localError <= 0.0) {
    return 0.0;
  }
  if (localError >= 1.0e29) {
    return ROOT_PARENT_ERROR;
  }
  if (isOrtho) {
    return (localError * maxScale) * projScale;
  }
  return evalScreenError(worldCenter, localRadius, localError, maxScale, camPos, zNear, projScale, useFarBound);
}

fn projectSphereScreen(
  worldCenter: vec3f,
  worldRadius: f32,
  viewMat: mat4x4f,
  projParams: vec4f,
  zNear: f32,
  vpW: f32,
  vpH: f32,
) -> ProjectedSphere {
  let v = (viewMat * vec4f(worldCenter, 1.0)).xyz;
  let cx = v.x;
  let cy = v.y;
  let cz = -v.z;
  let r = max(0.0, worldRadius);

  if (cz + r <= zNear) {
    return ProjectedSphere(vec2f(0.0), vec2f(0.0), 0.0, 0.0, 0u, 1u);
  }
  if (cz - r <= zNear) {
    return ProjectedSphere(vec2f(0.0), vec2f(1.0), 1.0, max(vpW, vpH) * 2.0, 1u, 0u);
  }

  let p00 = projParams.x;
  let p11 = projParams.y;
  let p22 = projParams.z;
  let p32 = projParams.w;

  let tx = sqrt(max(0.0, cx * cx + cz * cz - r * r));
  let rx = cx * tx + cz * r;
  let rz = cz * tx - cx * r;
  let lx = cx * tx - cz * r;
  let lz = cz * tx + cx * r;
  let ndcMinX = select(-2.0, (lx / lz) * p00, lz > 1e-6);
  let ndcMaxX = select(2.0, (rx / rz) * p00, rz > 1e-6);

  let ty = sqrt(max(0.0, cy * cy + cz * cz - r * r));
  let uy = cy * ty + cz * r;
  let uz = cz * ty - cy * r;
  let dy = cy * ty - cz * r;
  let dz = cz * ty + cy * r;
  let ndcMinY = select(-2.0, (dy / dz) * p11, dz > 1e-6);
  let ndcMaxY = select(2.0, (uy / uz) * p11, uz > 1e-6);

  let diamPx = max((ndcMaxX - ndcMinX) * 0.5 * vpW, (ndcMaxY - ndcMinY) * 0.5 * vpH);
  let offscreen = select(0u, 1u, ndcMaxX < -1.0 || ndcMinX > 1.0 || ndcMaxY < -1.0 || ndcMinY > 1.0);

  let u0 = clamp(ndcMinX * 0.5 + 0.5, 0.0, 1.0);
  let u1 = clamp(ndcMaxX * 0.5 + 0.5, 0.0, 1.0);
  let v0 = clamp(0.5 - ndcMaxY * 0.5, 0.0, 1.0);
  let v1 = clamp(0.5 - ndcMinY * 0.5, 0.0, 1.0);

  let dNear = cz - r;
  let nearDepth = clamp((p32 - p22 * dNear) / dNear, 0.0, 1.0);
  return ProjectedSphere(vec2f(u0, v0), vec2f(u1, v1), nearDepth, diamPx, 0u, offscreen);
}

fn canRouteSw(
  proj: ProjectedSphere,
  maxDiamPx: f32,
  maxAreaPx: f32,
  vpW: f32,
  vpH: f32,
) -> bool {
  if (proj.crossesNear != 0u || proj.offscreen != 0u) {
    return false;
  }
  if (proj.diamPx <= 0.0 || proj.diamPx > maxDiamPx || proj.nearDepth >= 0.992) {
    return false;
  }
  let spanW = max(0.0, (proj.uvMax.x - proj.uvMin.x) * vpW) + 2.0;
  let spanH = max(0.0, (proj.uvMax.y - proj.uvMin.y) * vpH) + 2.0;
  return spanW * spanH <= maxAreaPx;
}

fn isOccludedHiZ(
  hizTex: texture_2d<f32>,
  proj: ProjectedSphere,
  hizW: u32,
  hizH: u32,
  mipCount: u32,
) -> bool {
  if (proj.offscreen != 0u || proj.crossesNear != 0u || mipCount == 0u) {
    return false;
  }
  let maxX = i32(hizW) - 1;
  let maxY = i32(hizH) - 1;
  let px0 = clamp(i32(floor(proj.uvMin.x * f32(hizW))), 0, maxX);
  let px1 = clamp(i32(floor(proj.uvMax.x * f32(hizW))), 0, maxX);
  let py0 = clamp(i32(floor(proj.uvMin.y * f32(hizH))), 0, maxY);
  let py1 = clamp(i32(floor(proj.uvMax.y * f32(hizH))), 0, maxY);

  let span = max(px1 - px0 + 1, py1 - py0 + 1);
  let rawMip = max(0, i32(ceil(log2(f32(max(1, span))))) - 2);
  var mip = u32(clamp(rawMip, 0, i32(mipCount) - 1));

  var mipDims = vec2i(textureDimensions(hizTex, i32(mip)));
  var tx0 = min(mipDims.x - 1, px0 >> mip);
  var tx1 = min(mipDims.x - 1, px1 >> mip);
  var ty0 = min(mipDims.y - 1, py0 >> mip);
  var ty1 = min(mipDims.y - 1, py1 >> mip);
  if (((tx1 - tx0) > 3 || (ty1 - ty0) > 3) && (mip + 1u) < mipCount) {
    mip = mip + 1u;
    mipDims = vec2i(textureDimensions(hizTex, i32(mip)));
    tx0 = min(mipDims.x - 1, px0 >> mip);
    tx1 = min(mipDims.x - 1, px1 >> mip);
    ty0 = min(mipDims.y - 1, py0 >> mip);
    ty1 = min(mipDims.y - 1, py1 >> mip);
  }

  var occMin = 1.0;
  for (var ty = ty0; ty <= ty1; ty = ty + 1) {
    for (var tx = tx0; tx <= tx1; tx = tx + 1) {
      occMin = min(occMin, textureLoad(hizTex, vec2i(tx, ty), i32(mip)).x);
    }
  }

  return proj.nearDepth + 1e-5 < occMin;
}
`;

export const RESET_FRAME_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<storage, read_write> queueA: BvhQueueBufferAtomic;
@group(0) @binding(1) var<storage, read_write> queueB: BvhQueueBufferAtomic;
@group(0) @binding(2) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;
@group(0) @binding(3) var<storage, read_write> retryInstances: BvhQueueBufferAtomic;

@compute @workgroup_size(1)
fn main() {
  atomicStore(&queueA.wgX, 0u);
  queueA.wgY = 1u;
  queueA.wgZ = 1u;
  atomicStore(&queueA.itemCount, 0u);

  atomicStore(&queueB.wgX, 0u);
  queueB.wgY = 1u;
  queueB.wgZ = 1u;
  atomicStore(&queueB.itemCount, 0u);

  atomicStore(&retryInstances.wgX, 0u);
  retryInstances.wgY = 1u;
  retryInstances.wgZ = 1u;
  atomicStore(&retryInstances.itemCount, 0u);

  drawAndStats.p1HwVertexCount = 372u; // MAX_CLUSTER_TRIANGLES (124) * 3
  atomicStore(&drawAndStats.p1HwInstanceCount, 0u);
  drawAndStats.p1HwFirstVertex = 0u;
  drawAndStats.p1HwFirstInstance = 0u;

  drawAndStats.p1SwWgX = 0u;
  drawAndStats.p1SwWgY = 1u;
  drawAndStats.p1SwWgZ = 1u;
  atomicStore(&drawAndStats.p1SwCount, 0u);

  drawAndStats.p2HwVertexCount = 372u;
  atomicStore(&drawAndStats.p2HwInstanceCount, 0u);
  drawAndStats.p2HwFirstVertex = 0u;
  drawAndStats.p2HwFirstInstance = 0u;

  drawAndStats.p2SwWgX = 0u;
  drawAndStats.p2SwWgY = 1u;
  drawAndStats.p2SwWgZ = 1u;
  atomicStore(&drawAndStats.p2SwCount, 0u);

  drawAndStats.p1VoxWgX = 0u;
  drawAndStats.p1VoxWgY = 1u;
  drawAndStats.p1VoxWgZ = 1u;
  atomicStore(&drawAndStats.p1VoxCount, 0u);

  drawAndStats.p2VoxWgX = 0u;
  drawAndStats.p2VoxWgY = 1u;
  drawAndStats.p2VoxWgZ = 1u;
  atomicStore(&drawAndStats.p2VoxCount, 0u);

  drawAndStats.p1VoxHwVertexCount = 36u; // 12 cube triangles per 4x4x4 VoxelBrick
  atomicStore(&drawAndStats.p1VoxHwInstanceCount, 0u);
  drawAndStats.p1VoxHwFirstVertex = 0u;
  drawAndStats.p1VoxHwFirstInstance = 0u;

  drawAndStats.p2VoxHwVertexCount = 36u;
  atomicStore(&drawAndStats.p2VoxHwInstanceCount, 0u);
  drawAndStats.p2VoxHwFirstVertex = 0u;
  drawAndStats.p2VoxHwFirstInstance = 0u;

  atomicStore(&drawAndStats.retryClusterWgX, 0u);
  drawAndStats.retryClusterWgY = 1u;
  drawAndStats.retryClusterWgZ = 1u;
  atomicStore(&drawAndStats.retryClusterCount, 0u);

  atomicStore(&drawAndStats.visibleInstances, 0u);
  atomicStore(&drawAndStats.visitedBvhNodes, 0u);
  atomicStore(&drawAndStats.testedClusters, 0u);
  atomicStore(&drawAndStats.visibleClusters, 0u);

  atomicStore(&drawAndStats.visibleTriangles, 0u);
  atomicStore(&drawAndStats.hwClusters, 0u);
  atomicStore(&drawAndStats.swClusters, 0u);
  atomicStore(&drawAndStats.voxelClusters, 0u);

  atomicStore(&drawAndStats.visibleVoxels, 0u);
  atomicStore(&drawAndStats.occludedInstances, 0u);
  atomicStore(&drawAndStats.disoccludedInstances, 0u);
  atomicStore(&drawAndStats.occludedClusters, 0u);

  atomicStore(&drawAndStats.disoccludedClusters, 0u);
  drawAndStats.pass1HwCount = 0u;
  drawAndStats.pass1SwCount = 0u;
  drawAndStats.pass1VoxCount = 0u;

  drawAndStats.pass1VoxHwCount = 0u;
  atomicStore(&drawAndStats.queueOverflow, 0u);
  atomicStore(&drawAndStats.clusterOverflow, 0u);
  atomicStore(&drawAndStats.retryOverflow, 0u);
}
`;

export const CLEAR_QUEUE_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<storage, read_write> queueOut: BvhQueueBufferAtomic;

@compute @workgroup_size(1)
fn main() {
  atomicStore(&queueOut.wgX, 0u);
  queueOut.wgY = 1u;
  queueOut.wgZ = 1u;
  atomicStore(&queueOut.itemCount, 0u);
}
`;

export const INSTANCE_CULL_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read_write> queueOut: BvhQueueBufferAtomic;
@group(0) @binding(3) var<storage, read_write> retryInstances: BvhQueueBufferAtomic;
@group(0) @binding(4) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;
@group(0) @binding(5) var prevHiZTex: texture_2d<f32>;
@group(0) @binding(6) var<storage, read> boneTransforms: array<BoneTransform>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let instanceId = gid.x;
  if (instanceId >= uFrame.countsAndFlags.x) {
    return;
  }

  let inst = instances[instanceId];
  let meshIdx = min(inst.assemblyInfo.x, 63u);
  let mesh = uFrame.meshes[meshIdx];
  let rootBvhNode = mesh.meshInfo.x;
  let meshFlags = mesh.meshInfo.z;
  let treeAsm = isTreeAssembly(inst, meshFlags);

  // Shadow pass static/dynamic split filter: 0 = all, 1 = static rocks only, 2 = dynamic tree assemblies only.
  let shadowFilter = uFrame.voxelHandoff.w;
  if (shadowFilter > 0.5 && shadowFilter < 1.5 && treeAsm) {
    return;
  }
  if (shadowFilter > 1.5 && !treeAsm) {
    return;
  }

  let flags = uFrame.countsAndFlags.w;
  let isOrtho = (flags & FLAG_ORTHO_CUT) != 0u;
  let handoffActive = uFrame.voxelHandoff.z;

  var worldCenter = transformPoint(inst, mesh.rootSphere.xyz);
  var worldRadius = mesh.rootSphere.w * inst.scaleInfo.x;

  let sockBone = inst.assemblyInfo.z;
  var handoffImp = 0.0;
  if (sockBone != BONE_UNSKINNED) {
    let bIdx = inst.assemblyInfo.y + sockBone;
    if (bIdx < uFrame.voxelAndBoneLimits.w) {
      let bt = boneTransforms[bIdx];
      worldCenter = quatRotate(bt.quat, worldCenter) + bt.transAndGust.xyz;
      handoffImp = unpackHandoffImp(bt.transAndGust.w, handoffActive);
    }
  } else {
    worldRadius = worldRadius + bitcast<f32>(inst.assemblyInfo.w);
    if (treeAsm && handoffActive > 0.5) {
      let crownBoneIdx = inst.assemblyInfo.y + 1u;
      if (crownBoneIdx < uFrame.voxelAndBoneLimits.w) {
        handoffImp = unpackHandoffImp(boneTransforms[crownBoneIdx].transAndGust.w, handoffActive);
      }
    }
  }

  if (treeAsm && handoffActive > 0.5) {
    if (!isOrtho) {
      handoffImp = max(handoffImp, evalDistanceHandoffImp(inst, mesh, uFrame.viewCamPosAndProjScale.xyz, uFrame.voxelHandoff, worldRadius));
    }
    if ((!isOrtho && handoffImp >= 0.998) || (isOrtho && handoffImp > 0.5)) {
      return;
    }
  }

  let enableFrustum = (flags & 2u) != 0u;
  let enableHiZ = ((flags & 16u) != 0u) && !isOrtho;
  let hasPrevHiZ = ((flags & 32u) != 0u) && !isOrtho;

  if (enableFrustum && !sphereInFrustum(uFrame.cullFrustumPlanes, worldCenter, worldRadius)) {
    return;
  }

  if (enableHiZ && hasPrevHiZ) {
    let proj = projectSphereScreen(
      worldCenter,
      worldRadius,
      uFrame.prevViewMat,
      uFrame.prevProjParams,
      uFrame.hizAndSwParams.y,
      uFrame.viewportAndTau.x,
      uFrame.viewportAndTau.y,
    );
    if (isOccludedHiZ(prevHiZTex, proj, uFrame.extraLimits.z, uFrame.extraLimits.w, u32(uFrame.hizAndSwParams.w))) {
      atomicAdd(&drawAndStats.occludedInstances, 1u);
      let rSlot = atomicAdd(&retryInstances.itemCount, 1u);
      if (rSlot < uFrame.countsAndFlags.y) {
        retryInstances.items[rSlot] = BvhQueueItem(instanceId, rootBvhNode);
        atomicMax(&retryInstances.wgX, (rSlot + 64u) / 64u);
      } else {
        atomicAdd(&drawAndStats.retryOverflow, 1u);
      }
      return;
    }
  }

  atomicAdd(&drawAndStats.visibleInstances, 1u);
  let slot = atomicAdd(&queueOut.itemCount, 1u);
  if (slot < uFrame.countsAndFlags.y) {
    queueOut.items[slot] = BvhQueueItem(instanceId, rootBvhNode);
    atomicMax(&queueOut.wgX, (slot + 64u) / 64u);
  } else {
    atomicAdd(&drawAndStats.queueOverflow, 1u);
  }
}
`;

export const INSTANCE_RETRY_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> retryInstances: BvhQueueBufferRead;
@group(0) @binding(3) var<storage, read_write> queueOut: BvhQueueBufferAtomic;
@group(0) @binding(4) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;
@group(0) @binding(5) var currHiZTex: texture_2d<f32>;
@group(0) @binding(6) var<storage, read> boneTransforms: array<BoneTransform>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let itemCount = min(retryInstances.itemCount, uFrame.countsAndFlags.y);
  if (idx >= itemCount) {
    return;
  }

  let rItem = retryInstances.items[idx];
  let instanceId = rItem.instanceId;
  let inst = instances[instanceId];
  let meshIdx = min(inst.assemblyInfo.x, 63u);
  let mesh = uFrame.meshes[meshIdx];

  var worldCenter = transformPoint(inst, mesh.rootSphere.xyz);
  var worldRadius = mesh.rootSphere.w * inst.scaleInfo.x;

  let sockBone = inst.assemblyInfo.z;
  if (sockBone != BONE_UNSKINNED) {
    let bIdx = inst.assemblyInfo.y + sockBone;
    if (bIdx < uFrame.voxelAndBoneLimits.w) {
      let bt = boneTransforms[bIdx];
      worldCenter = quatRotate(bt.quat, worldCenter) + bt.transAndGust.xyz;
    }
  } else {
    worldRadius = worldRadius + bitcast<f32>(inst.assemblyInfo.w);
  }

  let proj = projectSphereScreen(
    worldCenter,
    worldRadius,
    uFrame.viewMat,
    uFrame.viewProjParams,
    uFrame.hizAndSwParams.z,
    uFrame.viewportAndTau.x,
    uFrame.viewportAndTau.y,
  );
  if (isOccludedHiZ(currHiZTex, proj, uFrame.extraLimits.z, uFrame.extraLimits.w, u32(uFrame.hizAndSwParams.w))) {
    return;
  }

  atomicAdd(&drawAndStats.visibleInstances, 1u);
  atomicAdd(&drawAndStats.disoccludedInstances, 1u);
  let slot = atomicAdd(&queueOut.itemCount, 1u);
  if (slot < uFrame.countsAndFlags.y) {
    queueOut.items[slot] = BvhQueueItem(instanceId, rItem.nodeIdx);
    atomicMax(&queueOut.wgX, (slot + 64u) / 64u);
  } else {
    atomicAdd(&drawAndStats.queueOverflow, 1u);
  }
}
`;

export const BVH_TRAVERSE_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> bvhNodes: array<Bvh4Node>;
@group(0) @binding(3) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(4) var<storage, read> queueIn: BvhQueueBufferRead;
@group(0) @binding(5) var<storage, read_write> queueOut: BvhQueueBufferAtomic;
@group(0) @binding(6) var<storage, read_write> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(7) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;
@group(0) @binding(8) var<storage, read> boneTransforms: array<BoneTransform>;
@group(0) @binding(9) var hizTex: texture_2d<f32>;

fn isBackfaceCulled(
  packedCone: u32,
  localCullSphere: vec4f,
  inst: InstanceDesc,
  camPosPreBone: vec3f,
) -> bool {
  if (inst.scaleInfo.z < 0.5) {
    return false;
  }
  let cone = unpack4x8snorm(packedCone);
  if (cone.w >= 0.99) {
    return false;
  }
  let axisLen2 = dot(cone.xyz, cone.xyz);
  if (axisLen2 < 1e-6) {
    return false;
  }
  let localAxis = cone.xyz * inverseSqrt(axisLen2);
  let r0 = inst.row0.xyz;
  let r1 = inst.row1.xyz;
  let r2 = inst.row2.xyz;
  let c0 = cross(r1, r2);
  let c1 = cross(r2, r0);
  let c2 = cross(r0, r1);
  let det = dot(r0, c0);
  if (det <= 1e-12) {
    return false;
  }
  let rel = camPosPreBone - vec3f(inst.row0.w, inst.row1.w, inst.row2.w);
  let localCam = (c0 * rel.x + c1 * rel.y + c2 * rel.z) / det;
  let toCluster = localCullSphere.xyz - localCam;
  return dot(toCluster, localAxis) >= cone.w * length(toCluster) + localCullSphere.w;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let itemIdx = gid.x;
  let itemCount = min(queueIn.itemCount, uFrame.countsAndFlags.y);
  if (itemIdx >= itemCount) {
    return;
  }

  let item = queueIn.items[itemIdx];
  let inst = instances[item.instanceId];
  let meshIdx = min(inst.assemblyInfo.x, 63u);
  let mesh = uFrame.meshes[meshIdx];
  let meshFlags = mesh.meshInfo.z;
  let node = bvhNodes[item.nodeIdx];

  atomicAdd(&drawAndStats.visitedBvhNodes, 1u);

  let maxScale = inst.scaleInfo.x;
  let camPos = uFrame.cullCamPosAndNear.xyz;
  let zNear = uFrame.cullCamPosAndNear.w;
  let projScale = uFrame.viewCamPosAndProjScale.w;
  let tau = uFrame.viewportAndTau.z;
  let flags = uFrame.countsAndFlags.w;
  let isOrtho = (flags & FLAG_ORTHO_CUT) != 0u;
  let enableConeCull = ((flags & 1u) != 0u) && !isOrtho;
  let enableFrustum = (flags & 2u) != 0u;
  let useSwRaster = ((flags & 8u) != 0u) && !isOrtho;
  let enableHiZ = ((flags & 16u) != 0u) && !isOrtho;
  let hasPrevHiZ = ((flags & 32u) != 0u) && !isOrtho;
  let isPass2 = ((flags & 64u) != 0u) && !isOrtho;
  let maxHwClusters = uFrame.countsAndFlags.z;
  let maxSwClusters = uFrame.extraLimits.x;
  let maxRetryClusters = uFrame.extraLimits.y;
  let hizW = uFrame.extraLimits.z;
  let hizH = uFrame.extraLimits.w;
  let hizMips = u32(uFrame.hizAndSwParams.w);
  let swThresh = uFrame.hizAndSwParams.x;
  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;
  let maxVoxClusters = uFrame.voxelAndBoneLimits.x;
  let voxSwBase = uFrame.voxelAndBoneLimits.y;
  let voxHwBase = uFrame.voxelAndBoneLimits.z;
  let retryBase = voxHwBase + maxVoxClusters;
  let boneCount = uFrame.voxelAndBoneLimits.w;

  let sockBone = inst.assemblyInfo.z;
  let hasSockBone = sockBone != BONE_UNSKINNED && (inst.assemblyInfo.y + sockBone) < boneCount;
  var sockBt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  if (hasSockBone) {
    sockBt = boneTransforms[inst.assemblyInfo.y + sockBone];
  }
  let innerBonePad = select(bitcast<f32>(inst.assemblyInfo.w), 0.0, sockBone != BONE_UNSKINNED);

  for (var slot = 0u; slot < 4u; slot = slot + 1u) {
    let cref = node.childRefs[slot];
    if (cref == BVH_EMPTY_CHILD) {
      continue;
    }

    let sph = node.spheres[slot];
    var worldCenter = transformPoint(inst, sph.xyz);
    if (hasSockBone) {
      worldCenter = quatRotate(sockBt.quat, worldCenter) + sockBt.transAndGust.xyz;
    }
    let worldRadius = sph.w * maxScale + innerBonePad;
    let effLocalRad = sph.w + innerBonePad / max(maxScale, 1e-6);

    if (enableFrustum && !sphereInFrustum(uFrame.cullFrustumPlanes, worldCenter, worldRadius)) {
      continue;
    }

    let maxParent = evalCutError(worldCenter, effLocalRad, node.maxParentError[slot], maxScale, camPos, zNear, projScale, false, isOrtho);
    if (maxParent <= tau) {
      continue;
    }
    let minSelf = evalCutError(worldCenter, effLocalRad, node.minSelfError[slot], maxScale, camPos, zNear, projScale, true, isOrtho);
    if (minSelf > tau) {
      continue;
    }

    if ((cref & BVH_LEAF_BIT) != 0u) {
      let firstCluster = cref & 0x00FFFFFFu;
      let clusterCount = (cref >> 24u) & 0x7Fu;
      atomicAdd(&drawAndStats.testedClusters, clusterCount);

      for (var c = 0u; c < clusterCount; c = c + 1u) {
        let cid = firstCluster + c;
        let desc = clusters[cid];

        let bIdx = resolveBoneIndex(inst, desc, meshFlags);
        let hasBone = bIdx != BONE_UNSKINNED && bIdx < boneCount;
        var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
        if (hasBone) {
          bt = boneTransforms[bIdx];
        }

        var selfWorld = transformPoint(inst, desc.selfGroupSphere.xyz);
        var parentWorld = transformPoint(inst, desc.parentGroupSphere.xyz);
        var cullWorld = transformPoint(inst, desc.cullSphere.xyz);
        if (hasBone) {
          selfWorld = quatRotate(bt.quat, selfWorld) + bt.transAndGust.xyz;
          parentWorld = quatRotate(bt.quat, parentWorld) + bt.transAndGust.xyz;
          cullWorld = quatRotate(bt.quat, cullWorld) + bt.transAndGust.xyz;
        }

        let selfErr = evalCutError(selfWorld, desc.selfGroupSphere.w, desc.selfError, maxScale, camPos, zNear, projScale, false, isOrtho);
        if (selfErr > tau) {
          continue;
        }
        let parentErr = evalCutError(parentWorld, desc.parentGroupSphere.w, desc.parentError, maxScale, camPos, zNear, projScale, false, isOrtho);
        if (parentErr <= tau) {
          continue;
        }

        let cullRadius = desc.cullSphere.w * maxScale;
        if (enableFrustum && !sphereInFrustum(uFrame.cullFrustumPlanes, cullWorld, cullRadius)) {
          continue;
        }

        let isVoxel = (desc.primFlagsAndBone & CLUSTER_FLAG_VOXEL) != 0u;
        if (!isVoxel && enableConeCull) {
          let camPreBone = select(camPos, quatRotateInv(bt.quat, camPos - bt.transAndGust.xyz), hasBone);
          if (isBackfaceCulled(desc.packedCone, desc.cullSphere, inst, camPreBone)) {
            continue;
          }
        }

        var routeSw = false;
        var routeVoxSw = false;
        if (isPass2) {
          let liveProj = projectSphereScreen(
            cullWorld,
            cullRadius,
            uFrame.viewMat,
            uFrame.viewProjParams,
            uFrame.hizAndSwParams.z,
            vpW,
            vpH,
          );
          if (enableHiZ && isOccludedHiZ(hizTex, liveProj, hizW, hizH, hizMips)) {
            continue;
          }
          atomicAdd(&drawAndStats.disoccludedClusters, 1u);
          if (useSwRaster) {
            let swProj = projectSphereScreen(
              cullWorld,
              cullRadius * 1.15,
              uFrame.viewMat,
              uFrame.viewProjParams,
              uFrame.hizAndSwParams.z,
              vpW,
              vpH,
            );
            routeSw = !isVoxel && canRouteSw(swProj, min(swThresh, 112.0), 12544.0, vpW, vpH);
            routeVoxSw = isVoxel && canRouteSw(swProj, VOXEL_SW_THRESH_PX, 49152.0, vpW, vpH);
          }
        } else {
          if (enableHiZ && hasPrevHiZ) {
            let prevProj = projectSphereScreen(
              cullWorld,
              cullRadius,
              uFrame.prevViewMat,
              uFrame.prevProjParams,
              uFrame.hizAndSwParams.y,
              vpW,
              vpH,
            );
            if (isOccludedHiZ(hizTex, prevProj, hizW, hizH, hizMips)) {
              atomicAdd(&drawAndStats.occludedClusters, 1u);
              let rSlot = atomicAdd(&drawAndStats.retryClusterCount, 1u);
              if (rSlot < maxRetryClusters) {
                visibleClusters[retryBase + rSlot] = VisibleClusterSlot(item.instanceId, cid);
                atomicMax(&drawAndStats.retryClusterWgX, (rSlot + 64u) / 64u);
              } else {
                atomicAdd(&drawAndStats.retryOverflow, 1u);
              }
              continue;
            }
          }
          if (useSwRaster) {
            let swProj = projectSphereScreen(
              cullWorld,
              cullRadius * 1.15,
              uFrame.viewMat,
              uFrame.viewProjParams,
              uFrame.hizAndSwParams.z,
              vpW,
              vpH,
            );
            routeSw = !isVoxel && canRouteSw(swProj, min(swThresh, 112.0), 12544.0, vpW, vpH);
            routeVoxSw = isVoxel && canRouteSw(swProj, VOXEL_SW_THRESH_PX, 49152.0, vpW, vpH);
          }
        }

        let primCount = (desc.countsAndMat >> 8u) & 0xFFu;
        if (isVoxel) {
          if (routeVoxSw) {
            if (isPass2) {
              let vIdx = atomicAdd(&drawAndStats.p2VoxCount, 1u);
              let totalV = drawAndStats.pass1VoxCount + vIdx;
              if (totalV < maxVoxClusters) {
                visibleClusters[voxSwBase + totalV] = VisibleClusterSlot(item.instanceId, cid);
                atomicAdd(&drawAndStats.visibleClusters, 1u);
                atomicAdd(&drawAndStats.voxelClusters, 1u);
                atomicAdd(&drawAndStats.visibleVoxels, primCount);
              } else {
                atomicAdd(&drawAndStats.clusterOverflow, 1u);
              }
            } else {
              let vIdx = atomicAdd(&drawAndStats.p1VoxCount, 1u);
              if (vIdx < maxVoxClusters) {
                visibleClusters[voxSwBase + vIdx] = VisibleClusterSlot(item.instanceId, cid);
                atomicAdd(&drawAndStats.visibleClusters, 1u);
                atomicAdd(&drawAndStats.voxelClusters, 1u);
                atomicAdd(&drawAndStats.visibleVoxels, primCount);
              } else {
                atomicAdd(&drawAndStats.clusterOverflow, 1u);
              }
            }
          } else {
            if (isPass2) {
              let vhIdx = atomicAdd(&drawAndStats.p2VoxHwInstanceCount, 1u);
              let totalVh = drawAndStats.pass1VoxHwCount + vhIdx;
              if (totalVh < maxVoxClusters) {
                visibleClusters[voxHwBase + totalVh] = VisibleClusterSlot(item.instanceId, cid);
                atomicAdd(&drawAndStats.visibleClusters, 1u);
                atomicAdd(&drawAndStats.voxelClusters, 1u);
                atomicAdd(&drawAndStats.visibleVoxels, primCount);
              } else {
                atomicAdd(&drawAndStats.clusterOverflow, 1u);
              }
            } else {
              let vhIdx = atomicAdd(&drawAndStats.p1VoxHwInstanceCount, 1u);
              if (vhIdx < maxVoxClusters) {
                visibleClusters[voxHwBase + vhIdx] = VisibleClusterSlot(item.instanceId, cid);
                atomicAdd(&drawAndStats.visibleClusters, 1u);
                atomicAdd(&drawAndStats.voxelClusters, 1u);
                atomicAdd(&drawAndStats.visibleVoxels, primCount);
              } else {
                atomicAdd(&drawAndStats.clusterOverflow, 1u);
              }
            }
          }
        } else if (routeSw) {
          if (isPass2) {
            let swIdx = atomicAdd(&drawAndStats.p2SwCount, 1u);
            let totalSw = drawAndStats.pass1SwCount + swIdx;
            if (totalSw < maxSwClusters) {
              visibleClusters[maxHwClusters + totalSw] = VisibleClusterSlot(item.instanceId, cid);
              atomicAdd(&drawAndStats.visibleClusters, 1u);
              atomicAdd(&drawAndStats.swClusters, 1u);
              atomicAdd(&drawAndStats.visibleTriangles, primCount);
            } else {
              atomicAdd(&drawAndStats.clusterOverflow, 1u);
            }
          } else {
            let swIdx = atomicAdd(&drawAndStats.p1SwCount, 1u);
            if (swIdx < maxSwClusters) {
              visibleClusters[maxHwClusters + swIdx] = VisibleClusterSlot(item.instanceId, cid);
              atomicAdd(&drawAndStats.visibleClusters, 1u);
              atomicAdd(&drawAndStats.swClusters, 1u);
              atomicAdd(&drawAndStats.visibleTriangles, primCount);
            } else {
              atomicAdd(&drawAndStats.clusterOverflow, 1u);
            }
          }
        } else {
          if (isPass2) {
            let hwIdx = atomicAdd(&drawAndStats.p2HwInstanceCount, 1u);
            let totalHw = drawAndStats.pass1HwCount + hwIdx;
            if (totalHw < maxHwClusters) {
              visibleClusters[totalHw] = VisibleClusterSlot(item.instanceId, cid);
              atomicAdd(&drawAndStats.visibleClusters, 1u);
              atomicAdd(&drawAndStats.hwClusters, 1u);
              atomicAdd(&drawAndStats.visibleTriangles, primCount);
            } else {
              atomicAdd(&drawAndStats.clusterOverflow, 1u);
            }
          } else {
            let hwIdx = atomicAdd(&drawAndStats.p1HwInstanceCount, 1u);
            if (hwIdx < maxHwClusters) {
              visibleClusters[hwIdx] = VisibleClusterSlot(item.instanceId, cid);
              atomicAdd(&drawAndStats.visibleClusters, 1u);
              atomicAdd(&drawAndStats.hwClusters, 1u);
              atomicAdd(&drawAndStats.visibleTriangles, primCount);
            } else {
              atomicAdd(&drawAndStats.clusterOverflow, 1u);
            }
          }
        }
      }
    } else {
      let qSlot = atomicAdd(&queueOut.itemCount, 1u);
      if (qSlot < uFrame.countsAndFlags.y) {
        queueOut.items[qSlot] = BvhQueueItem(item.instanceId, cref);
        atomicMax(&queueOut.wgX, (qSlot + 64u) / 64u);
      } else {
        atomicAdd(&drawAndStats.queueOverflow, 1u);
      }
    }
  }
}
`;

export const RETRY_CLUSTERS_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read_write> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(4) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;
@group(0) @binding(5) var<storage, read> boneTransforms: array<BoneTransform>;
@group(0) @binding(6) var currHiZTex: texture_2d<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let maxRetry = uFrame.extraLimits.y;
  let itemCount = min(atomicLoad(&drawAndStats.retryClusterCount), maxRetry);
  if (idx >= itemCount) {
    return;
  }

  let maxVoxClusters = uFrame.voxelAndBoneLimits.x;
  let voxSwBase = uFrame.voxelAndBoneLimits.y;
  let voxHwBase = uFrame.voxelAndBoneLimits.z;
  let retryBase = voxHwBase + maxVoxClusters;

  let slot = visibleClusters[retryBase + idx];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let meshFlags = uFrame.meshes[min(inst.assemblyInfo.x, 63u)].meshInfo.z;

  var cullWorld = transformPoint(inst, desc.cullSphere.xyz);
  let bIdx = resolveBoneIndex(inst, desc, meshFlags);
  if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
    let bt = boneTransforms[bIdx];
    cullWorld = quatRotate(bt.quat, cullWorld) + bt.transAndGust.xyz;
  }
  let cullRadius = desc.cullSphere.w * inst.scaleInfo.x;
  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;

  let liveProj = projectSphereScreen(
    cullWorld,
    cullRadius,
    uFrame.viewMat,
    uFrame.viewProjParams,
    uFrame.hizAndSwParams.z,
    vpW,
    vpH,
  );
  if (isOccludedHiZ(currHiZTex, liveProj, uFrame.extraLimits.z, uFrame.extraLimits.w, u32(uFrame.hizAndSwParams.w))) {
    return;
  }

  atomicAdd(&drawAndStats.disoccludedClusters, 1u);

  let flags = uFrame.countsAndFlags.w;
  let useSwRaster = (flags & 8u) != 0u;
  let maxHwClusters = uFrame.countsAndFlags.z;
  let maxSwClusters = uFrame.extraLimits.x;
  let swThresh = uFrame.hizAndSwParams.x;
  let primCount = (desc.countsAndMat >> 8u) & 0xFFu;
  let isVoxel = (desc.primFlagsAndBone & CLUSTER_FLAG_VOXEL) != 0u;
  var routeSw = false;
  var routeVoxSw = false;
  if (useSwRaster) {
    let swProj = projectSphereScreen(
      cullWorld,
      cullRadius * 1.15,
      uFrame.viewMat,
      uFrame.viewProjParams,
      uFrame.hizAndSwParams.z,
      vpW,
      vpH,
    );
    routeSw = !isVoxel && canRouteSw(swProj, min(swThresh, 112.0), 12544.0, vpW, vpH);
    routeVoxSw = isVoxel && canRouteSw(swProj, VOXEL_SW_THRESH_PX, 49152.0, vpW, vpH);
  }

  if (isVoxel) {
    if (routeVoxSw) {
      let vIdx = atomicAdd(&drawAndStats.p2VoxCount, 1u);
      let totalV = drawAndStats.pass1VoxCount + vIdx;
      if (totalV < maxVoxClusters) {
        visibleClusters[voxSwBase + totalV] = slot;
        atomicAdd(&drawAndStats.visibleClusters, 1u);
        atomicAdd(&drawAndStats.voxelClusters, 1u);
        atomicAdd(&drawAndStats.visibleVoxels, primCount);
      } else {
        atomicAdd(&drawAndStats.clusterOverflow, 1u);
      }
    } else {
      let vhIdx = atomicAdd(&drawAndStats.p2VoxHwInstanceCount, 1u);
      let totalVh = drawAndStats.pass1VoxHwCount + vhIdx;
      if (totalVh < maxVoxClusters) {
        visibleClusters[voxHwBase + totalVh] = slot;
        atomicAdd(&drawAndStats.visibleClusters, 1u);
        atomicAdd(&drawAndStats.voxelClusters, 1u);
        atomicAdd(&drawAndStats.visibleVoxels, primCount);
      } else {
        atomicAdd(&drawAndStats.clusterOverflow, 1u);
      }
    }
  } else if (routeSw) {
    let swIdx = atomicAdd(&drawAndStats.p2SwCount, 1u);
    let totalSw = drawAndStats.pass1SwCount + swIdx;
    if (totalSw < maxSwClusters) {
      visibleClusters[maxHwClusters + totalSw] = slot;
      atomicAdd(&drawAndStats.visibleClusters, 1u);
      atomicAdd(&drawAndStats.swClusters, 1u);
      atomicAdd(&drawAndStats.visibleTriangles, primCount);
    } else {
      atomicAdd(&drawAndStats.clusterOverflow, 1u);
    }
  } else {
    let hwIdx = atomicAdd(&drawAndStats.p2HwInstanceCount, 1u);
    let totalHw = drawAndStats.pass1HwCount + hwIdx;
    if (totalHw < maxHwClusters) {
      visibleClusters[totalHw] = slot;
      atomicAdd(&drawAndStats.visibleClusters, 1u);
      atomicAdd(&drawAndStats.hwClusters, 1u);
      atomicAdd(&drawAndStats.visibleTriangles, primCount);
    } else {
      atomicAdd(&drawAndStats.clusterOverflow, 1u);
    }
  }
}
`;

export const CLAMP_DRAW_ARGS_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read_write> drawAndStats: DrawAndStatsAtomic;

@compute @workgroup_size(1)
fn main() {
  let isPass2 = (uFrame.countsAndFlags.w & 64u) != 0u;
  let maxHw = uFrame.countsAndFlags.z;
  let maxSw = uFrame.extraLimits.x;
  let maxVox = uFrame.voxelAndBoneLimits.x;

  if (isPass2) {
    let remHw = maxHw - min(drawAndStats.pass1HwCount, maxHw);
    let hwCount = min(atomicLoad(&drawAndStats.p2HwInstanceCount), remHw);
    atomicStore(&drawAndStats.p2HwInstanceCount, hwCount);

    let remSw = maxSw - min(drawAndStats.pass1SwCount, maxSw);
    let swCount = min(atomicLoad(&drawAndStats.p2SwCount), remSw);
    atomicStore(&drawAndStats.p2SwCount, swCount);
    if (swCount == 0u) {
      drawAndStats.p2SwWgX = 0u;
      drawAndStats.p2SwWgY = 1u;
      drawAndStats.p2SwWgZ = 1u;
    } else {
      drawAndStats.p2SwWgX = min(swCount, 65535u);
      drawAndStats.p2SwWgY = (swCount + 65534u) / 65535u;
      drawAndStats.p2SwWgZ = 1u;
    }

    let remVox = maxVox - min(drawAndStats.pass1VoxCount, maxVox);
    let voxCount = min(atomicLoad(&drawAndStats.p2VoxCount), remVox);
    atomicStore(&drawAndStats.p2VoxCount, voxCount);
    if (voxCount == 0u) {
      drawAndStats.p2VoxWgX = 0u;
      drawAndStats.p2VoxWgY = 1u;
      drawAndStats.p2VoxWgZ = 1u;
    } else {
      drawAndStats.p2VoxWgX = min(voxCount, 65535u);
      drawAndStats.p2VoxWgY = (voxCount + 65534u) / 65535u;
      drawAndStats.p2VoxWgZ = 1u;
    }

    let remVoxHw = maxVox - min(drawAndStats.pass1VoxHwCount, maxVox);
    let voxHwCount = min(atomicLoad(&drawAndStats.p2VoxHwInstanceCount), remVoxHw);
    atomicStore(&drawAndStats.p2VoxHwInstanceCount, voxHwCount);
  } else {
    let hwCount = min(atomicLoad(&drawAndStats.p1HwInstanceCount), maxHw);
    atomicStore(&drawAndStats.p1HwInstanceCount, hwCount);
    drawAndStats.pass1HwCount = hwCount;

    let swCount = min(atomicLoad(&drawAndStats.p1SwCount), maxSw);
    atomicStore(&drawAndStats.p1SwCount, swCount);
    drawAndStats.pass1SwCount = swCount;
    if (swCount == 0u) {
      drawAndStats.p1SwWgX = 0u;
      drawAndStats.p1SwWgY = 1u;
      drawAndStats.p1SwWgZ = 1u;
    } else {
      drawAndStats.p1SwWgX = min(swCount, 65535u);
      drawAndStats.p1SwWgY = (swCount + 65534u) / 65535u;
      drawAndStats.p1SwWgZ = 1u;
    }

    let voxCount = min(atomicLoad(&drawAndStats.p1VoxCount), maxVox);
    atomicStore(&drawAndStats.p1VoxCount, voxCount);
    drawAndStats.pass1VoxCount = voxCount;
    if (voxCount == 0u) {
      drawAndStats.p1VoxWgX = 0u;
      drawAndStats.p1VoxWgY = 1u;
      drawAndStats.p1VoxWgZ = 1u;
    } else {
      drawAndStats.p1VoxWgX = min(voxCount, 65535u);
      drawAndStats.p1VoxWgY = (voxCount + 65534u) / 65535u;
      drawAndStats.p1VoxWgZ = 1u;
    }

    let voxHwCount = min(atomicLoad(&drawAndStats.p1VoxHwInstanceCount), maxVox);
    atomicStore(&drawAndStats.p1VoxHwInstanceCount, voxHwCount);
    drawAndStats.pass1VoxHwCount = voxHwCount;
  }
}
`;

export const HW_VISBUFFER_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> vertices: array<PackedVertex>;
@group(0) @binding(4) var<storage, read> indexWords: array<u32>;
@group(0) @binding(5) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(6) var<storage, read> drawAndStats: DrawAndStatsRead;
@group(0) @binding(7) var<storage, read> boneTransforms: array<BoneTransform>;

struct VsOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(1) @interpolate(flat) handoffImp: f32,
}

@vertex
fn vsMain(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VsOut {
  let isPass2 = (uFrame.countsAndFlags.w & 64u) != 0u;
  let globalSlot = select(instanceIndex, drawAndStats.pass1HwCount + instanceIndex, isPass2);
  let slot = visibleClusters[globalSlot];
  let desc = clusters[slot.clusterId];
  let triCount = (desc.countsAndMat >> 8u) & 0xFFu;
  let triIdx = vertexIndex / 3u;
  let corner = vertexIndex - triIdx * 3u;

  var out: VsOut;
  if (triIdx >= triCount) {
    out.clipPos = vec4f(2.0, 2.0, 2.0, 1.0);
    out.visId = 0u;
    out.handoffImp = 0.0;
    return out;
  }

  let inst = instances[slot.instanceId];
  let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
  let det = dot(inst.row0.xyz, cross(inst.row1.xyz, inst.row2.xyz));
  let swappedCorner = select(corner, 3u - corner, det < 0.0 && corner != 0u);
  let byteIdx = desc.triByteOffset + triIdx * 3u + swappedCorner;
  let word = indexWords[byteIdx >> 2u];
  let localVid = (word >> ((byteIdx & 3u) * 8u)) & 0xFFu;
  let pv = vertices[desc.vertexOffset + localVid];

  let localPos = dequantizeVertexPos(pv, mesh.aabbMinAndScale.xyz, mesh.aabbMinAndScale.w);
  var worldPos = transformPoint(inst, localPos);
  var handoffImp = 0.0;
  let bIdx = resolveBoneIndex(inst, desc, mesh.meshInfo.z);
  if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
    let bt = boneTransforms[bIdx];
    worldPos = quatRotate(bt.quat, worldPos) + bt.transAndGust.xyz;
    handoffImp = unpackHandoffImp(bt.transAndGust.w, uFrame.voxelHandoff.z);
  }
  handoffImp = max(handoffImp, evalDistanceHandoffImp(inst, mesh, uFrame.viewCamPosAndProjScale.xyz, uFrame.voxelHandoff, 0.0));

  out.clipPos = uFrame.viewProj * vec4f(worldPos, 1.0);
  out.visId = ((globalSlot + 1u) << 7u) | (triIdx & 0x7Fu);
  out.handoffImp = handoffImp;
  return out;
}

@fragment
fn fsMain(
  @builtin(position) fragPos: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(1) @interpolate(flat) handoffImp: f32,
) -> @location(0) u32 {
  if (handoffImp > 0.001 && pixelShareCluster(u32(fragPos.x), u32(fragPos.y)) < handoffImp) {
    discard;
  }
  return visId;
}
`;

// Tier A compute software micropolygon rasterizer: only compile when device supports 'atomic-vec2u-min-max'!
export const SW_RASTER_WGSL = /* wgsl */ `
enable atomic_vec2u_min_max;
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> vertices: array<PackedVertex>;
@group(0) @binding(4) var<storage, read> indexWords: array<u32>;
@group(0) @binding(5) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(6) var<storage, read> drawAndStats: DrawAndStatsRead;
@group(0) @binding(7) var<storage, read_write> swVisBuf: array<atomic<vec2u>>;
@group(0) @binding(8) var<storage, read> boneTransforms: array<BoneTransform>;

var<workgroup> shPos: array<vec3f, 64>;
var<workgroup> shValid: array<u32, 64>;

fn readLocalIdx(triByteOffset: u32, triIdx: u32, corner: u32) -> u32 {
  let byteIdx = triByteOffset + triIdx * 3u + corner;
  let word = indexWords[byteIdx >> 2u];
  return (word >> ((byteIdx & 3u) * 8u)) & 0xFFu;
}

fn isTopLeftEdge(a: vec2f, b: vec2f) -> bool {
  return (b.y > a.y) || (b.y == a.y && b.x < a.x);
}

fn edgeFn(a: vec2f, b: vec2f, q: vec2f) -> f32 {
  return (q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x);
}

@compute @workgroup_size(128)
fn main(
  @builtin(workgroup_id) wgId: vec3u,
  @builtin(local_invocation_index) lid: u32,
) {
  let swLocalIdx = wgId.y * 65535u + wgId.x;
  let isPass2 = (uFrame.countsAndFlags.w & 64u) != 0u;
  let activeCount = select(drawAndStats.pass1SwCount, drawAndStats.p2SwCount, isPass2);
  let validCluster = swLocalIdx < activeCount;

  var globalSlot = 0u;
  var vertCount = 0u;
  var triCount = 0u;
  var desc: ClusterDesc;
  var inst: InstanceDesc;
  var meshAabb: vec4f = vec4f(0.0, 0.0, 0.0, 1.0);
  var hasBone = false;
  var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  var handoffImp = 0.0;

  if (validCluster) {
    let swBase = uFrame.countsAndFlags.z;
    let offsetInSw = select(swLocalIdx, drawAndStats.pass1SwCount + swLocalIdx, isPass2);
    globalSlot = swBase + offsetInSw;
    let slot = visibleClusters[globalSlot];
    inst = instances[slot.instanceId];
    desc = clusters[slot.clusterId];
    let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
    meshAabb = mesh.aabbMinAndScale;
    let bIdx = resolveBoneIndex(inst, desc, mesh.meshInfo.z);
    if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
      hasBone = true;
      bt = boneTransforms[bIdx];
      handoffImp = unpackHandoffImp(bt.transAndGust.w, uFrame.voxelHandoff.z);
    }
    handoffImp = max(handoffImp, evalDistanceHandoffImp(inst, mesh, uFrame.viewCamPosAndProjScale.xyz, uFrame.voxelHandoff, 0.0));
    vertCount = desc.countsAndMat & 0xFFu;
    triCount = (desc.countsAndMat >> 8u) & 0xFFu;
  }

  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;

  if (validCluster && lid < vertCount) {
    let pv = vertices[desc.vertexOffset + lid];
    let localPos = dequantizeVertexPos(pv, meshAabb.xyz, meshAabb.w);
    var worldPos = transformPoint(inst, localPos);
    if (hasBone) {
      worldPos = quatRotate(bt.quat, worldPos) + bt.transAndGust.xyz;
    }
    let clip = uFrame.viewProj * vec4f(worldPos, 1.0);
    if (clip.w > 1e-6) {
      let invW = 1.0 / clip.w;
      let ndc = clip.xyz * invW;
      let sx = round((ndc.x * 0.5 + 0.5) * vpW * 16.0) * 0.0625;
      let sy = round((0.5 - ndc.y * 0.5) * vpH * 16.0) * 0.0625;
      shPos[lid] = vec3f(sx, sy, ndc.z);
      shValid[lid] = 1u;
    } else {
      shValid[lid] = 0u;
    }
  }

  workgroupBarrier();

  if (!validCluster || lid >= triCount) {
    return;
  }

  let i0 = readLocalIdx(desc.triByteOffset, lid, 0u);
  var i1 = readLocalIdx(desc.triByteOffset, lid, 1u);
  var i2 = readLocalIdx(desc.triByteOffset, lid, 2u);
  let det = dot(inst.row0.xyz, cross(inst.row1.xyz, inst.row2.xyz));
  if (det < 0.0) {
    let tmp = i1;
    i1 = i2;
    i2 = tmp;
  }
  if (shValid[i0] == 0u || shValid[i1] == 0u || shValid[i2] == 0u) {
    return;
  }

  let p0 = shPos[i0];
  let p1 = shPos[i1];
  let p2 = shPos[i2];

  let signedArea = (p2.x - p0.x) * (p1.y - p0.y) - (p2.y - p0.y) * (p1.x - p0.x);
  if (signedArea <= 0.0) {
    return;
  }

  let minX = min(p0.x, min(p1.x, p2.x));
  let maxX = max(p0.x, max(p1.x, p2.x));
  let minY = min(p0.y, min(p1.y, p2.y));
  let maxY = max(p0.y, max(p1.y, p2.y));

  let vpWi = i32(vpW);
  let vpHi = i32(vpH);
  let x0 = max(0, i32(ceil(minX - 0.5)));
  let x1 = min(vpWi - 1, i32(floor(maxX - 0.5)));
  let y0 = max(0, i32(ceil(minY - 0.5)));
  let y1 = min(vpHi - 1, i32(floor(maxY - 0.5)));
  if (x0 > x1 || y0 > y1) {
    return;
  }
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 16384) {
    return;
  }

  let a0 = p0.xy;
  let a1 = p1.xy;
  let a2 = p2.xy;
  let tl0 = isTopLeftEdge(a1, a2);
  let tl1 = isTopLeftEdge(a2, a0);
  let tl2 = isTopLeftEdge(a0, a1);
  let invArea = 1.0 / signedArea;
  let visId = ((globalSlot + 1u) << 7u) | (lid & 0x7Fu);
  let vpWu = u32(vpWi);

  for (var y = y0; y <= y1; y = y + 1) {
    let qy = f32(y) + 0.5;
    let rowBase = u32(y) * vpWu;
    for (var x = x0; x <= x1; x = x + 1) {
      let q = vec2f(f32(x) + 0.5, qy);
      let e0 = edgeFn(a1, a2, q);
      let e1 = edgeFn(a2, a0, q);
      let e2 = edgeFn(a0, a1, q);

      let pass0 = select(e0 > 0.0, e0 >= 0.0, tl0);
      let pass1 = select(e1 > 0.0, e1 >= 0.0, tl1);
      let pass2 = select(e2 > 0.0, e2 >= 0.0, tl2);
      if (!(pass0 && pass1 && pass2)) {
        continue;
      }
      if (handoffImp > 0.001 && pixelShareCluster(u32(x), u32(y)) < handoffImp) {
        continue;
      }

      let w0 = e0 * invArea;
      let w1 = e1 * invArea;
      let w2 = 1.0 - w0 - w1;
      let depth = p0.z * w0 + p1.z * w1 + p2.z * w2;
      if (depth <= 0.0 || depth > 1.0) {
        continue;
      }

      atomicStoreMax(&swVisBuf[rowBase + u32(x)], vec2u(visId, bitcast<u32>(depth)));
    }
  }
}
`;

// Tier A compute 4x4x4 VoxelBrick DDA rasterizer (only compile when 'atomic-vec2u-min-max' is supported!)
export const VOXEL_RASTER_WGSL = /* wgsl */ `
enable atomic_vec2u_min_max;
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> voxelBricks: array<VoxelBrick>;
@group(0) @binding(4) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(5) var<storage, read> drawAndStats: DrawAndStatsRead;
@group(0) @binding(6) var<storage, read_write> swVisBuf: array<atomic<vec2u>>;
@group(0) @binding(7) var<storage, read> boneTransforms: array<BoneTransform>;

var<workgroup> shCornerPx: array<vec2f, 8>;
var<workgroup> shCornerOk: array<u32, 8>;
var<workgroup> shRect: vec4i; // (x0, y0, x1, y1)
var<workgroup> shValidBrick: u32;

@compute @workgroup_size(64)
fn main(
  @builtin(workgroup_id) wgId: vec3u,
  @builtin(local_invocation_index) lid: u32,
) {
  let voxLocalIdx = wgId.y * 65535u + wgId.x;
  let isPass2 = (uFrame.countsAndFlags.w & 64u) != 0u;
  let activeCount = select(drawAndStats.pass1VoxCount, drawAndStats.p2VoxCount, isPass2);
  let validBrick = voxLocalIdx < activeCount;

  var globalSlot = 0u;
  var instId = 0u;
  var inst: InstanceDesc;
  var desc: ClusterDesc;
  var brick: VoxelBrick;
  var hasBone = false;
  var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  var handoffImp = 0.0;

  if (validBrick) {
    let voxSwBase = uFrame.voxelAndBoneLimits.y;
    let offsetInVox = select(voxLocalIdx, drawAndStats.pass1VoxCount + voxLocalIdx, isPass2);
    globalSlot = voxSwBase + offsetInVox;
    let slot = visibleClusters[globalSlot];
    instId = slot.instanceId;
    inst = instances[instId];
    desc = clusters[slot.clusterId];
    brick = voxelBricks[desc.vertexOffset];
    let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
    let meshFlags = mesh.meshInfo.z;
    let bIdx = resolveBoneIndex(inst, desc, meshFlags);
    if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
      hasBone = true;
      bt = boneTransforms[bIdx];
      handoffImp = unpackHandoffImp(bt.transAndGust.w, uFrame.voxelHandoff.z);
    }
    handoffImp = max(handoffImp, evalDistanceHandoffImp(inst, mesh, uFrame.viewCamPosAndProjScale.xyz, uFrame.voxelHandoff, 0.0));
  }

  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;

  // Threads 0..7 project the 8 corners of the 4x4x4 brick's exact occupied AABB (strictly bounded by cullSphere)
  let hasOcc = validBrick && ((brick.occupancyLo | brick.occupancyHi) != 0u);
  if (hasOcc && lid < 8u) {
    let bounds = computeOccupiedBounds(brick.occupancyLo, brick.occupancyHi);
    let corner01 = vec3f(
      f32(lid & 1u),
      f32((lid >> 1u) & 1u),
      f32((lid >> 2u) & 1u),
    );
    let cellCorner = mix(vec3f(bounds.bMin), vec3f(bounds.bMax), corner01);
    let localP = brick.originAndStep.xyz + cellCorner * brick.originAndStep.w;
    var worldP = transformPoint(inst, localP);
    if (hasBone) {
      worldP = quatRotate(bt.quat, worldP) + bt.transAndGust.xyz;
    }
    let clip = uFrame.viewProj * vec4f(worldP, 1.0);
    if (clip.w > 1e-6) {
      let invW = 1.0 / clip.w;
      let sx = (clip.x * invW * 0.5 + 0.5) * vpW;
      let sy = (0.5 - clip.y * invW * 0.5) * vpH;
      shCornerPx[lid] = vec2f(sx, sy);
      shCornerOk[lid] = 1u;
    } else {
      shCornerOk[lid] = 0u;
    }
  }

  workgroupBarrier();

  if (lid == 0u) {
    shValidBrick = 0u;
    if (hasOcc) {
      var minP = vec2f(1e9, 1e9);
      var maxP = vec2f(-1e9, -1e9);
      var allOk = true;
      for (var k = 0u; k < 8u; k = k + 1u) {
        if (shCornerOk[k] == 0u) {
          allOk = false;
        } else {
          minP = min(minP, shCornerPx[k]);
          maxP = max(maxP, shCornerPx[k]);
        }
      }
      if (allOk) {
        let vpWi = i32(vpW);
        let vpHi = i32(vpH);
        let x0 = max(0, i32(floor(minP.x)));
        let x1 = min(vpWi - 1, i32(ceil(maxP.x)));
        let y0 = max(0, i32(floor(minP.y)));
        let y1 = min(vpHi - 1, i32(ceil(maxP.y)));
        let spanW = x1 - x0 + 1;
        let spanH = y1 - y0 + 1;
        if (spanW > 0 && spanH > 0 && spanW * spanH <= 65536) {
          shRect = vec4i(x0, y0, x1, y1);
          shValidBrick = 1u;
        }
      }
    }
  }

  workgroupBarrier();

  if (shValidBrick == 0u) {
    return;
  }

  let rect = shRect;
  let spanW = u32(rect.z - rect.x + 1);
  let spanH = u32(rect.w - rect.y + 1);
  let totalPx = spanW * spanH;
  let vpWu = u32(i32(vpW));

  let camPos = uFrame.viewCamPosAndProjScale.xyz;
  let instTrans = vec3f(inst.row0.w, inst.row1.w, inst.row2.w);
  let oPreBone = select(camPos, quatRotateInv(bt.quat, camPos - bt.transAndGust.xyz), hasBone);
  let oLocal = inverseInstanceMatVec(inst, oPreBone - instTrans);
  let invStep = 1.0 / max(brick.originAndStep.w, 1e-6);
  let oGrid = (oLocal - brick.originAndStep.xyz) * invStep;
  let isBark = ((desc.countsAndMat >> 16u) & 0xFFFFu) == 1u;

  for (var pIdx = lid; pIdx < totalPx; pIdx = pIdx + 64u) {
    let ly = pIdx / spanW;
    let lx = pIdx - ly * spanW;
    let px = rect.x + i32(lx);
    let py = rect.y + i32(ly);
    if (handoffImp > 0.001 && pixelShareCluster(u32(px), u32(py)) < handoffImp) {
      continue;
    }

    let ndc = vec2f((2.0 * (f32(px) + 0.5)) / vpW - 1.0, 1.0 - (2.0 * (f32(py) + 0.5)) / vpH);
    let pMidH = uFrame.invViewProj * vec4f(ndc, 0.5, 1.0);
    let pMid = pMidH.xyz / pMidH.w;
    let rayDirW = safeNormalize(pMid - camPos, vec3f(0.0, 0.0, -1.0));

    let dPreBone = select(rayDirW, quatRotateInv(bt.quat, rayDirW), hasBone);
    let dLocal = inverseInstanceMatVec(inst, dPreBone);
    let dGrid = dLocal * invStep;

    let hit = raycastVoxelBrickOrganic(oGrid, dGrid, brick.occupancyLo, brick.occupancyHi, 0.0, instId, isBark);
    if (!hit.hit) {
      continue;
    }

    let hitWorld = camPos + rayDirW * hit.t;
    let clipHit = uFrame.viewProj * vec4f(hitWorld, 1.0);
    if (clipHit.w <= 1e-6) {
      continue;
    }
    let hitDepth = clipHit.z / clipHit.w;
    if (hitDepth <= 0.0 || hitDepth > 1.0001) {
      continue;
    }

    let visId = ((globalSlot + 1u) << 7u) | (hit.voxelIdx & 0x3Fu);
    atomicStoreMax(&swVisBuf[u32(py) * vpWu + u32(px)], vec2u(visId, bitcast<u32>(min(hitDepth, 1.0))));
  }
}
`;

// Tier B fallback (& large/near-crossing bricks) instanced hardware VisBuffer 4x4x4 VoxelBrick raycast
export const VOXEL_HW_VISBUFFER_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> voxelBricks: array<VoxelBrick>;
@group(0) @binding(4) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(5) var<storage, read> drawAndStats: DrawAndStatsRead;
@group(0) @binding(6) var<storage, read> boneTransforms: array<BoneTransform>;

struct VoxelHwVsOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(flat) globalSlot: u32,
  @location(1) @interpolate(flat) handoffImp: f32,
}

struct VoxelHwFsOut {
  @location(0) visId: u32,
  @builtin(frag_depth) depth: f32,
}

@vertex
fn vsVoxelHw(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VoxelHwVsOut {
  let isPass2 = (uFrame.countsAndFlags.w & 64u) != 0u;
  let voxHwBase = uFrame.voxelAndBoneLimits.z;
  let localIdx = select(instanceIndex, drawAndStats.pass1VoxHwCount + instanceIndex, isPass2);
  let globalSlot = voxHwBase + localIdx;

  let slot = visibleClusters[globalSlot];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let brick = voxelBricks[desc.vertexOffset];

  // Handle mirrored transforms by swapping triangle corners (1 <-> 2) so backface culling stays exact
  let det = dot(inst.row0.xyz, cross(inst.row1.xyz, inst.row2.xyz));
  var vIdx = vertexIndex;
  if (det < 0.0) {
    let tri = vIdx / 3u;
    let c = vIdx - tri * 3u;
    vIdx = tri * 3u + select(c, 3u - c, c != 0u);
  }

  let bounds = computeOccupiedBounds(brick.occupancyLo, brick.occupancyHi);
  let unitCorner = cubeCorner(vIdx);
  let cellCorner = mix(vec3f(bounds.bMin), vec3f(bounds.bMax), unitCorner);
  let localP = brick.originAndStep.xyz + cellCorner * brick.originAndStep.w;
  var worldP = transformPoint(inst, localP);
  var handoffImp = 0.0;
  let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
  let meshFlags = mesh.meshInfo.z;
  let bIdx = resolveBoneIndex(inst, desc, meshFlags);
  if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
    let bt = boneTransforms[bIdx];
    worldP = quatRotate(bt.quat, worldP) + bt.transAndGust.xyz;
    handoffImp = unpackHandoffImp(bt.transAndGust.w, uFrame.voxelHandoff.z);
  }
  handoffImp = max(handoffImp, evalDistanceHandoffImp(inst, mesh, uFrame.viewCamPosAndProjScale.xyz, uFrame.voxelHandoff, 0.0));

  var out: VoxelHwVsOut;
  out.clipPos = uFrame.viewProj * vec4f(worldP, 1.0);
  out.globalSlot = globalSlot;
  out.handoffImp = handoffImp;
  return out;
}

@fragment
fn fsVoxelHw(in: VoxelHwVsOut) -> VoxelHwFsOut {
  if (in.handoffImp > 0.001 && pixelShareCluster(u32(in.clipPos.x), u32(in.clipPos.y)) < in.handoffImp) {
    discard;
  }
  let slot = visibleClusters[in.globalSlot];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let brick = voxelBricks[desc.vertexOffset];

  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;
  let ndc = vec2f((2.0 * in.clipPos.x) / vpW - 1.0, 1.0 - (2.0 * in.clipPos.y) / vpH);
  let camPos = uFrame.viewCamPosAndProjScale.xyz;
  let pNearH = uFrame.invViewProj * vec4f(ndc, 1.0, 1.0);
  let pNear = pNearH.xyz / pNearH.w;
  let pMidH = uFrame.invViewProj * vec4f(ndc, 0.5, 1.0);
  let pMid = pMidH.xyz / pMidH.w;
  let rayDirW = safeNormalize(pMid - camPos, vec3f(0.0, 0.0, -1.0));
  let tNear = max(0.0, dot(pNear - camPos, rayDirW));

  let meshFlags = uFrame.meshes[min(inst.assemblyInfo.x, 63u)].meshInfo.z;
  let bIdx = resolveBoneIndex(inst, desc, meshFlags);
  let hasBone = bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w;
  var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  if (hasBone) {
    bt = boneTransforms[bIdx];
  }

  let instTrans = vec3f(inst.row0.w, inst.row1.w, inst.row2.w);
  let oPreBone = select(camPos, quatRotateInv(bt.quat, camPos - bt.transAndGust.xyz), hasBone);
  let dPreBone = select(rayDirW, quatRotateInv(bt.quat, rayDirW), hasBone);
  let oLocal = inverseInstanceMatVec(inst, oPreBone - instTrans);
  let dLocal = inverseInstanceMatVec(inst, dPreBone);
  let invStep = 1.0 / max(brick.originAndStep.w, 1e-6);
  let oGrid = (oLocal - brick.originAndStep.xyz) * invStep;
  let dGrid = dLocal * invStep;
  let isBark = ((desc.countsAndMat >> 16u) & 0xFFFFu) == 1u;

  let hit = raycastVoxelBrickOrganic(oGrid, dGrid, brick.occupancyLo, brick.occupancyHi, tNear, slot.instanceId, isBark);
  if (!hit.hit) {
    discard;
  }

  let hitWorld = camPos + rayDirW * hit.t;
  let clipHit = uFrame.viewProj * vec4f(hitWorld, 1.0);
  if (clipHit.w <= 1e-6) {
    discard;
  }
  let hitDepth = clipHit.z / clipHit.w;
  if (hitDepth <= 0.0 || hitDepth > 1.0001) {
    discard;
  }

  var out: VoxelHwFsOut;
  out.visId = ((in.globalSlot + 1u) << 7u) | (hit.voxelIdx & 0x3Fu);
  out.depth = min(hitDepth, 1.0);
  return out;
}
`;

export const HIZ_BUILD_MIP0_WGSL = /* wgsl */ `
struct HiZPassUniforms {
  srcW: u32,
  srcH: u32,
  dstW: u32,
  dstH: u32,
  useSw: u32,
  extW: u32,
  extH: u32,
  extRevZ: u32,
}

@group(0) @binding(0) var<uniform> uHiZ: HiZPassUniforms;
@group(0) @binding(1) var depthHwTex: texture_depth_2d;
@group(0) @binding(2) var<storage, read> swVisBuf: array<vec2u>;
@group(0) @binding(3) var hizDst: texture_storage_2d<r32float, write>;
@group(0) @binding(4) var extDepthTex: texture_depth_2d;

fn loadMergedDepth(sx: i32, sy: i32) -> f32 {
  var d = textureLoad(depthHwTex, vec2i(sx, sy), 0);
  if (uHiZ.useSw != 0u) {
    let sw = swVisBuf[u32(sy) * uHiZ.srcW + u32(sx)];
    if (sw.x != 0u) {
      d = max(d, bitcast<f32>(sw.y));
    }
  }
  return d;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= uHiZ.dstW || gid.y >= uHiZ.dstH) {
    return;
  }

  let maxX = i32(uHiZ.srcW) - 1;
  let maxY = i32(uHiZ.srcH) - 1;
  let bx = i32(gid.x) * 2;
  let by = i32(gid.y) * 2;

  let x0 = min(maxX, bx);
  let x1 = min(maxX, bx + 1);
  let x2 = select(x1, min(maxX, bx + 2), ((uHiZ.srcW & 1u) == 1u) && (gid.x == uHiZ.dstW - 1u));

  let y0 = min(maxY, by);
  let y1 = min(maxY, by + 1);
  let y2 = select(y1, min(maxY, by + 2), ((uHiZ.srcH & 1u) == 1u) && (gid.y == uHiZ.dstH - 1u));

  let xs = array<i32, 3>(x0, x1, x2);
  let ys = array<i32, 3>(y0, y1, y2);

  var minD = 1.0;
  for (var j = 0u; j < 3u; j = j + 1u) {
    for (var i = 0u; i < 3u; i = i + 1u) {
      minD = min(minD, loadMergedDepth(xs[i], ys[j]));
    }
  }

  // Optional conservative fold of external opaque occluder depth (e.g. 256x128 terrain prepass or
  // 512x256 terrain + near Cambium tree prepass). Uses crisp 2x2 min when extW >= 384 so near trunks
  // stay sharp without eroding into adjacent sky pixels, and 3x3 min on coarser targets.
  if (uHiZ.extW > 0u && uHiZ.extH > 0u) {
    let eMaxX = i32(uHiZ.extW) - 1;
    let eMaxY = i32(uHiZ.extH) - 1;
    var extMin = 1.0;
    if (uHiZ.extW >= 384u) {
      let fx = (f32(gid.x) + 0.5) / f32(max(1u, uHiZ.dstW)) * f32(uHiZ.extW) - 0.5;
      let fy = (f32(gid.y) + 0.5) / f32(max(1u, uHiZ.dstH)) * f32(uHiZ.extH) - 0.5;
      let ex0 = clamp(i32(floor(fx)), 0, eMaxX);
      let ey0 = clamp(i32(floor(fy)), 0, eMaxY);
      let ex1 = min(eMaxX, ex0 + 1);
      let ey1 = min(eMaxY, ey0 + 1);
      for (var cy: i32 = ey0; cy <= ey1; cy = cy + 1) {
        for (var cx: i32 = ex0; cx <= ex1; cx = cx + 1) {
          let raw = textureLoad(extDepthTex, vec2i(cx, cy), 0);
          let rev = select(1.0 - raw, raw, uHiZ.extRevZ != 0u);
          extMin = min(extMin, rev);
        }
      }
    } else {
      let ex = clamp(i32(floor((f32(gid.x) + 0.5) / f32(max(1u, uHiZ.dstW)) * f32(uHiZ.extW))), 0, eMaxX);
      let ey = clamp(i32(floor((f32(gid.y) + 0.5) / f32(max(1u, uHiZ.dstH)) * f32(uHiZ.extH))), 0, eMaxY);
      for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
        let cy = clamp(ey + oy, 0, eMaxY);
        for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
          let cx = clamp(ex + ox, 0, eMaxX);
          let raw = textureLoad(extDepthTex, vec2i(cx, cy), 0);
          let rev = select(1.0 - raw, raw, uHiZ.extRevZ != 0u);
          extMin = min(extMin, rev);
        }
      }
    }
    minD = max(minD, extMin * 0.96);
  }

  textureStore(hizDst, vec2i(gid.xy), vec4f(minD, 0.0, 0.0, 1.0));
}
`;

export const HIZ_DOWNSAMPLE_WGSL = /* wgsl */ `
struct HiZPassUniforms {
  srcW: u32,
  srcH: u32,
  dstW: u32,
  dstH: u32,
  useSw: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
}

@group(0) @binding(0) var<uniform> uHiZ: HiZPassUniforms;
@group(0) @binding(1) var hizSrc: texture_2d<f32>;
@group(0) @binding(2) var hizDst: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= uHiZ.dstW || gid.y >= uHiZ.dstH) {
    return;
  }

  let maxX = i32(uHiZ.srcW) - 1;
  let maxY = i32(uHiZ.srcH) - 1;
  let bx = i32(gid.x) * 2;
  let by = i32(gid.y) * 2;

  let x0 = min(maxX, bx);
  let x1 = min(maxX, bx + 1);
  let x2 = select(x1, min(maxX, bx + 2), ((uHiZ.srcW & 1u) == 1u) && (gid.x == uHiZ.dstW - 1u));

  let y0 = min(maxY, by);
  let y1 = min(maxY, by + 1);
  let y2 = select(y1, min(maxY, by + 2), ((uHiZ.srcH & 1u) == 1u) && (gid.y == uHiZ.dstH - 1u));

  let xs = array<i32, 3>(x0, x1, x2);
  let ys = array<i32, 3>(y0, y1, y2);

  var minD = 1.0;
  for (var j = 0u; j < 3u; j = j + 1u) {
    for (var i = 0u; i < 3u; i = i + 1u) {
      minD = min(minD, textureLoad(hizSrc, vec2i(xs[i], ys[j]), 0).x);
    }
  }
  textureStore(hizDst, vec2i(gid.xy), vec4f(minD, 0.0, 0.0, 1.0));
}
`;

export const SHADOW_DEPTH_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> vertices: array<PackedVertex>;
@group(0) @binding(4) var<storage, read> indexWords: array<u32>;
@group(0) @binding(5) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(6) var<storage, read> boneTransforms: array<BoneTransform>;

@vertex
fn vsShadow(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> @builtin(position) vec4f {
  let slot = visibleClusters[instanceIndex];
  let desc = clusters[slot.clusterId];
  let triCount = (desc.countsAndMat >> 8u) & 0xFFu;
  let triIdx = vertexIndex / 3u;
  let corner = vertexIndex - triIdx * 3u;

  if (triIdx >= triCount) {
    return vec4f(2.0, 2.0, 2.0, 1.0);
  }

  let inst = instances[slot.instanceId];
  let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
  let det = dot(inst.row0.xyz, cross(inst.row1.xyz, inst.row2.xyz));
  let swappedCorner = select(corner, 3u - corner, det < 0.0 && corner != 0u);
  let byteIdx = desc.triByteOffset + triIdx * 3u + swappedCorner;
  let word = indexWords[byteIdx >> 2u];
  let localVid = (word >> ((byteIdx & 3u) * 8u)) & 0xFFu;
  let pv = vertices[desc.vertexOffset + localVid];

  let localPos = dequantizeVertexPos(pv, mesh.aabbMinAndScale.xyz, mesh.aabbMinAndScale.w);
  var worldPos = transformPoint(inst, localPos);
  let bIdx = resolveBoneIndex(inst, desc, mesh.meshInfo.z);
  if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
    let bt = boneTransforms[bIdx];
    worldPos = quatRotate(bt.quat, worldPos) + bt.transAndGust.xyz;
  }
  return uFrame.viewProj * vec4f(worldPos, 1.0);
}
`;

// Orthographic sun-shadow 4x4x4 VoxelBrick depth raycaster so voxelized tree crowns cast volumetric shadows
export const SHADOW_VOXEL_DEPTH_WGSL = /* wgsl */ `
${CLUSTER_WGSL_COMMON}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> voxelBricks: array<VoxelBrick>;
@group(0) @binding(4) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(5) var<storage, read> boneTransforms: array<BoneTransform>;

struct ShadowVoxOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(flat) globalSlot: u32,
}

struct ShadowVoxFsOut {
  @builtin(frag_depth) depth: f32,
}

@vertex
fn vsShadowVoxel(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> ShadowVoxOut {
  let globalSlot = uFrame.voxelAndBoneLimits.z + instanceIndex;
  let slot = visibleClusters[globalSlot];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let brick = voxelBricks[desc.vertexOffset];

  let det = dot(inst.row0.xyz, cross(inst.row1.xyz, inst.row2.xyz));
  var vIdx = vertexIndex;
  if (det < 0.0) {
    let tri = vIdx / 3u;
    let c = vIdx - tri * 3u;
    vIdx = tri * 3u + select(c, 3u - c, c != 0u);
  }

  let bounds = computeOccupiedBounds(brick.occupancyLo, brick.occupancyHi);
  let unitCorner = cubeCorner(vIdx);
  let cellCorner = mix(vec3f(bounds.bMin), vec3f(bounds.bMax), unitCorner);
  let localP = brick.originAndStep.xyz + cellCorner * brick.originAndStep.w;
  var worldP = transformPoint(inst, localP);
  let meshFlags = uFrame.meshes[min(inst.assemblyInfo.x, 63u)].meshInfo.z;
  let bIdx = resolveBoneIndex(inst, desc, meshFlags);
  if (bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w) {
    let bt = boneTransforms[bIdx];
    worldP = quatRotate(bt.quat, worldP) + bt.transAndGust.xyz;
  }

  var out: ShadowVoxOut;
  out.clipPos = uFrame.viewProj * vec4f(worldP, 1.0);
  out.globalSlot = globalSlot;
  return out;
}

@fragment
fn fsShadowVoxel(in: ShadowVoxOut) -> ShadowVoxFsOut {
  let slot = visibleClusters[in.globalSlot];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let brick = voxelBricks[desc.vertexOffset];

  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;
  let ndc = vec2f((2.0 * in.clipPos.x) / vpW - 1.0, 1.0 - (2.0 * in.clipPos.y) / vpH);
  let isRevZ = (uFrame.countsAndFlags.w & FLAG_SHADOW_REV_Z) != 0u;
  let nearNdcZ = select(0.0, 1.0, isRevZ);
  let pNearH = uFrame.invViewProj * vec4f(ndc, nearNdcZ, 1.0);
  let pMidH = uFrame.invViewProj * vec4f(ndc, 0.5, 1.0);
  let rayOrigW = pNearH.xyz / pNearH.w;
  let rayDirW = safeNormalize(pMidH.xyz / pMidH.w - rayOrigW, vec3f(0.0, -1.0, 0.0));

  let meshFlags = uFrame.meshes[min(inst.assemblyInfo.x, 63u)].meshInfo.z;
  let bIdx = resolveBoneIndex(inst, desc, meshFlags);
  let hasBone = bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w;
  var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  if (hasBone) {
    bt = boneTransforms[bIdx];
  }

  let instTrans = vec3f(inst.row0.w, inst.row1.w, inst.row2.w);
  let oPreBone = select(rayOrigW, quatRotateInv(bt.quat, rayOrigW - bt.transAndGust.xyz), hasBone);
  let dPreBone = select(rayDirW, quatRotateInv(bt.quat, rayDirW), hasBone);
  let oLocal = inverseInstanceMatVec(inst, oPreBone - instTrans);
  let dLocal = inverseInstanceMatVec(inst, dPreBone);
  let invStep = 1.0 / max(brick.originAndStep.w, 1e-6);
  let oGrid = (oLocal - brick.originAndStep.xyz) * invStep;
  let dGrid = dLocal * invStep;
  let isBark = ((desc.countsAndMat >> 16u) & 0xFFFFu) == 1u;

  let hit = raycastVoxelBrickOrganic(oGrid, dGrid, brick.occupancyLo, brick.occupancyHi, 0.0, slot.instanceId, isBark);
  if (!hit.hit) {
    discard;
  }

  let hitWorld = rayOrigW + rayDirW * hit.t;
  let clipHit = uFrame.viewProj * vec4f(hitWorld, 1.0);
  let hitDepth = clipHit.z / clipHit.w;
  if (hitDepth < -1e-4 || hitDepth > 1.0001) {
    discard;
  }

  var out: ShadowVoxFsOut;
  out.depth = clamp(hitDepth, 0.0, 1.0);
  return out;
}
`;

export const HIZ_TO_DEPTH_WGSL = /* wgsl */ `
struct HiZFoldUniforms {
  hizW: u32,
  hizH: u32,
  dstW: u32,
  dstH: u32,
  mipLevel: u32,
  reversedDepth: u32,
  pad0: u32,
  pad1: u32,
}

@group(0) @binding(0) var<uniform> uFold: HiZFoldUniforms;
@group(0) @binding(1) var hizTex: texture_2d<f32>;

struct FoldOut {
  @builtin(frag_depth) depth: f32,
}

@vertex
fn vsFold(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let x = select(-1.0, 3.0, vi == 1u);
  let y = select(-1.0, 3.0, vi == 2u);
  return vec4f(x, y, 0.0, 1.0);
}

@fragment
fn fsFold(@builtin(position) fragPos: vec4f) -> FoldOut {
  let dx = clamp(u32(fragPos.x), 0u, max(1u, uFold.dstW) - 1u);
  let dy = clamp(u32(fragPos.y), 0u, max(1u, uFold.dstH) - 1u);
  let maxX = i32(uFold.hizW) - 1;
  let maxY = i32(uFold.hizH) - 1;

  let fx0 = (f32(dx) * f32(uFold.hizW)) / f32(max(1u, uFold.dstW));
  let fx1 = (f32(dx + 1u) * f32(uFold.hizW) - 1e-4) / f32(max(1u, uFold.dstW));
  let fy0 = (f32(dy) * f32(uFold.hizH)) / f32(max(1u, uFold.dstH));
  let fy1 = (f32(dy + 1u) * f32(uFold.hizH) - 1e-4) / f32(max(1u, uFold.dstH));

  let sx0 = clamp(i32(floor(fx0)), 0, maxX);
  let sx1 = min(maxX, max(sx0, min(sx0 + 7, i32(floor(fx1)))));
  let sy0 = clamp(i32(floor(fy0)), 0, maxY);
  let sy1 = min(maxY, max(sy0, min(sy0 + 7, i32(floor(fy1)))));

  var minD = 1.0;
  for (var sy = sy0; sy <= sy1; sy = sy + 1) {
    for (var sx = sx0; sx <= sx1; sx = sx + 1) {
      minD = min(minD, textureLoad(hizTex, vec2i(sx, sy), 0).x);
    }
  }

  if (minD <= 0.0) {
    discard;
  }

  var out: FoldOut;
  out.depth = select(1.0 - minD, minD, uFold.reversedDepth != 0u);
  return out;
}
`;

function buildResolveWgsl(offscreenMrt: boolean): string {
  const resolveOutStruct = offscreenMrt
    ? `struct ResolveOut {
  @location(0) color: vec4f,
  @location(1) outDepth: f32,
}`
    : `struct ResolveOut {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}`;
  const writeDepthField = offscreenMrt ? `out.outDepth = winningDepth;` : `out.depth = winningDepth;`;

  return /* wgsl */ `
${CLUSTER_WGSL_COMMON}

struct BiomeEnvUniforms {
  sunTintAndPad: vec4f,
  shadeTintAndWater: vec4f,
  envWeather: vec4f,
  hazeParams: vec4f,
  betaExt: vec4f,
  scanMeanA: vec4f,
  scanMeanB: vec4f,
  cascadeViewProj: mat4x4f,
  cascadeInfo: vec4f,
  shadowArea: vec4f,
  flags: vec4u,
  vsmBasisU: vec4f,
  vsmBasisV: vec4f,
  vsmOrigins: array<vec4f, 5>,
}

struct RockMaterialDesc {
  baseAndRough: vec4f,
  veinAndStrata: vec4f,
  lichenAndTilt: vec4f,
  affAndScan: vec4f,
}

struct TreeMaterialDesc {
  leafColorAndSigma: vec4f,      // xyz = linear seasonal leaf albedo, w = SGGX sigmaVert
  barkColorAndFlash: vec4f,      // xyz = linear species bark albedo, w = SGGX undersideFlash
  throughAndTrans: vec4f,        // xyz = linear foliage through-light tint, w = SGGX transmittance
}

@group(0) @binding(0) var<uniform> uFrame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<InstanceDesc>;
@group(0) @binding(2) var<storage, read> clusters: array<ClusterDesc>;
@group(0) @binding(3) var<storage, read> vertices: array<PackedVertex>;
@group(0) @binding(4) var<storage, read> indexWords: array<u32>;
@group(0) @binding(5) var<storage, read> visibleClusters: array<VisibleClusterSlot>;
@group(0) @binding(6) var visHwTex: texture_2d<u32>;
@group(0) @binding(7) var depthHwTex: texture_depth_2d;
@group(0) @binding(8) var rockDetailTex: texture_2d<f32>;
@group(0) @binding(9) var rockSampler: sampler;
@group(0) @binding(10) var<storage, read> swVisBuf: array<vec2u>;
@group(0) @binding(11) var<storage, read> voxelBricks: array<VoxelBrick>;
@group(0) @binding(12) var<storage, read> boneTransforms: array<BoneTransform>;

@group(1) @binding(0) var<uniform> uBiomeEnv: BiomeEnvUniforms;
@group(1) @binding(1) var<uniform> uMaterials: array<RockMaterialDesc, 16>;
@group(1) @binding(2) var rockAlbedoArray: texture_2d_array<f32>;
@group(1) @binding(3) var rockNormalArray: texture_2d_array<f32>;
@group(1) @binding(4) var skyLutTex: texture_2d<f32>;
@group(1) @binding(5) var shadowMapTex: texture_2d<f32>;
@group(1) @binding(6) var cascadeDepthTex: texture_depth_2d;
@group(1) @binding(7) var clampSampler: sampler;
@group(1) @binding(8) var vsmPageTableTex: texture_2d<f32>;
@group(1) @binding(9) var<uniform> uTreeMaterials: array<TreeMaterialDesc, 32>;

${resolveOutStruct}

@vertex
fn vsFullscreen(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let x = select(-1.0, 3.0, vi == 1u);
  let y = select(-1.0, 3.0, vi == 2u);
  return vec4f(x, y, 0.0, 1.0);
}

fn hashColor(id: u32) -> vec3f {
  var h = id * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  h = (h >> 22u) ^ h;
  let r = f32(h & 0xFFu) / 255.0;
  let g = f32((h >> 8u) & 0xFFu) / 255.0;
  let b = f32((h >> 16u) & 0xFFu) / 255.0;
  return vec3f(0.18 + 0.78 * r, 0.18 + 0.78 * g, 0.18 + 0.78 * b);
}

fn heatmapColor(tRaw: f32) -> vec3f {
  let t = clamp(tRaw, 0.0, 1.0);
  let c0 = vec3f(0.10, 0.25, 0.88);
  let c1 = vec3f(0.06, 0.75, 0.85);
  let c2 = vec3f(0.20, 0.82, 0.28);
  let c3 = vec3f(0.96, 0.80, 0.12);
  let c4 = vec3f(0.92, 0.16, 0.12);
  if (t < 0.25) { return mix(c0, c1, t * 4.0); }
  if (t < 0.50) { return mix(c1, c2, (t - 0.25) * 4.0); }
  if (t < 0.75) { return mix(c2, c3, (t - 0.50) * 4.0); }
  return mix(c3, c4, (t - 0.75) * 4.0);
}

fn readLocalIndex(triByteOffset: u32, triIdx: u32, corner: u32) -> u32 {
  let byteIdx = triByteOffset + triIdx * 3u + corner;
  let word = indexWords[byteIdx >> 2u];
  return (word >> ((byteIdx & 3u) * 8u)) & 0xFFu;
}

fn pcgHash3u(v_in: vec3u) -> f32 {
  var v = v_in * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return f32(v.x & 0x00FFFFFFu) * (1.0 / 16777216.0);
}

fn hash3f(ip: vec3f) -> f32 {
  return pcgHash3u(bitcast<vec3u>(ip + vec3f(0.0)));
}

fn vnoise3fDeriv(p: vec3f) -> vec4f {
  let i = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (vec3f(3.0) - 2.0 * f);
  let du = 6.0 * f * (vec3f(1.0) - f);
  let iu = bitcast<vec3u>(i);
  let c000 = pcgHash3u(iu);
  let c100 = pcgHash3u(bitcast<vec3u>(i + vec3i(1, 0, 0)));
  let c010 = pcgHash3u(bitcast<vec3u>(i + vec3i(0, 1, 0)));
  let c110 = pcgHash3u(bitcast<vec3u>(i + vec3i(1, 1, 0)));
  let c001 = pcgHash3u(bitcast<vec3u>(i + vec3i(0, 0, 1)));
  let c101 = pcgHash3u(bitcast<vec3u>(i + vec3i(1, 0, 1)));
  let c011 = pcgHash3u(bitcast<vec3u>(i + vec3i(0, 1, 1)));
  let c111 = pcgHash3u(bitcast<vec3u>(i + vec3i(1, 1, 1)));
  let x00 = mix(c000, c100, u.x);
  let x10 = mix(c010, c110, u.x);
  let x01 = mix(c001, c101, u.x);
  let x11 = mix(c011, c111, u.x);
  let y0 = mix(x00, x10, u.y);
  let y1 = mix(x01, x11, u.y);
  let val = mix(y0, y1, u.z);
  let dx = mix(mix(c100 - c000, c110 - c010, u.y), mix(c101 - c001, c111 - c011, u.y), u.z);
  let dy = mix(x10 - x00, x11 - x01, u.z);
  let dz = y1 - y0;
  return vec4f(val, vec3f(dx, dy, dz) * du);
}

fn vnoise3f(p: vec3f) -> f32 {
  return vnoise3fDeriv(p).x;
}

fn fbm3fDeriv(p: vec3f) -> vec4f {
  let n0 = vnoise3fDeriv(p);
  let n1 = vnoise3fDeriv(p * 2.23 + vec3f(4.3, 1.9, 7.1));
  let n2 = vnoise3fDeriv(p * 4.87 + vec3f(9.1, 3.7, 2.3));
  let val = n0.x * 0.56 + n1.x * 0.29 + n2.x * 0.15;
  let grad = n0.yzw * 0.56 + n1.yzw * (0.29 * 2.23) + n2.yzw * (0.15 * 4.87);
  return vec4f(val, grad);
}

fn fbm3f(p: vec3f) -> f32 {
  return vnoise3f(p) * 0.56
    + vnoise3f(p * 2.23 + vec3f(4.3, 1.9, 7.1)) * 0.29
    + vnoise3f(p * 4.87 + vec3f(9.1, 3.7, 2.3)) * 0.15;
}

fn sampleBiomeMacroSun(worldPos: vec3f, biomeFlags: u32) -> f32 {
  if ((biomeFlags & 8u) == 0u) {
    return 1.0;
  }
  let uvS = clamp(
    vec2f(
      (worldPos.x - uBiomeEnv.shadowArea.x) * uBiomeEnv.shadowArea.z,
      (worldPos.z - uBiomeEnv.shadowArea.y) * uBiomeEnv.shadowArea.w,
    ),
    vec2f(0.001),
    vec2f(0.999),
  );
  let sTex = textureSampleLevel(shadowMapTex, clampSampler, uvS, 0.0);
  return sTex.r * sTex.g;
}

fn sampleBiomeSunShadow(worldPos: vec3f, litN: vec3f, biomeFlags: u32) -> f32 {
  if ((biomeFlags & 8u) == 0u) {
    return 1.0;
  }
  let posBiased = worldPos + litN * 0.24;
  let uvS = clamp(
    vec2f(
      (posBiased.x - uBiomeEnv.shadowArea.x) * uBiomeEnv.shadowArea.z,
      (posBiased.z - uBiomeEnv.shadowArea.y) * uBiomeEnv.shadowArea.w,
    ),
    vec2f(0.001),
    vec2f(0.999),
  );
  let sTex = textureSampleLevel(shadowMapTex, clampSampler, uvS, 0.0);
  let farSun = sTex.r * sTex.g;

  if ((biomeFlags & 64u) != 0u) {
    let distV = length(posBiased - uFrame.viewCamPosAndProjScale.xyz);
    let c0 = clamp(i32(floor(log2(max(distV * 0.2, 1.0)))), 0, 4);
    var c = c0;
    var org = uBiomeEnv.vsmOrigins[c];
    var pu = dot(posBiased, uBiomeEnv.vsmBasisU.xyz) * org.w;
    var pv = dot(posBiased, uBiomeEnv.vsmBasisV.xyz) * org.w;
    var wu = floor(pu);
    var wv = floor(pv);
    var pt = textureLoad(vsmPageTableTex, vec2i(i32(u32(i32(wu)) & 127u), c * 128 + i32(u32(i32(wv)) & 127u)), 0);
    var physX = u32(round(pt.r * 255.0));
    var inWin = wu >= org.x && wu < org.x + 128.0 && wv >= org.y && wv < org.y + 128.0;
    if (!(inWin && physX < 32u) && c0 < 4) {
      c = c0 + 1;
      org = uBiomeEnv.vsmOrigins[c];
      pu = dot(posBiased, uBiomeEnv.vsmBasisU.xyz) * org.w;
      pv = dot(posBiased, uBiomeEnv.vsmBasisV.xyz) * org.w;
      wu = floor(pu);
      wv = floor(pv);
      pt = textureLoad(vsmPageTableTex, vec2i(i32(u32(i32(wu)) & 127u), c * 128 + i32(u32(i32(wv)) & 127u)), 0);
      physX = u32(round(pt.r * 255.0));
      inWin = wu >= org.x && wu < org.x + 128.0 && wv >= org.y && wv < org.y + 128.0;
    }
    if (!(inWin && physX < 32u)) {
      return farSun;
    }
    let physY = u32(round(pt.g * 255.0));
    let minPi = vec2i(i32(physX * 128u), i32(physY * 128u));
    let maxPi = minPi + vec2i(127, 127);
    let st = vec2f(minPi) + vec2f(1.0) + vec2f(clamp(pu - wu, 0.0, 1.0), clamp(pv - wv, 0.0, 1.0)) * 126.0;
    let sunDir = normalize(uFrame.sunDirAndIntensity.xyz);
    let isRev = (biomeFlags & 32u) != 0u;
    let zStd = (uBiomeEnv.vsmBasisU.w - dot(posBiased, sunDir)) * uBiomeEnv.vsmBasisV.w;
    let zRec = select(zStd, 1.0 - zStd, isRev);
    if (zRec <= 0.001 || zRec >= 0.999) {
      return farSun;
    }
    let sunY = clamp(sunDir.y, 0.15, 1.0);
    let bias = 0.00024 + 0.00018 * org.z * (2.0 - sunY);
    let ic = floor(st);
    let f = fract(st);
    let wx0 = (1.0 - f.x) * (1.0 - f.x) * 0.5;
    let wx1 = 0.5 + f.x * (1.0 - f.x);
    let wx2 = f.x * f.x * 0.5;
    let wy0 = (1.0 - f.y) * (1.0 - f.y) * 0.5;
    let wy1 = 0.5 + f.y * (1.0 - f.y);
    let wy2 = f.y * f.y * 0.5;

    var pcf: f32 = 0.0;
    for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
      let wy = select(select(wy2, wy1, oy == 0), wy0, oy == -1);
      var row: f32 = 0.0;
      for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
        let wx = select(select(wx2, wx1, ox == 0), wx0, ox == -1);
        let px = clamp(vec2i(ic) + vec2i(ox, oy), minPi, maxPi);
        let zTex = textureLoad(cascadeDepthTex, px, 0);
        let lit = select(step(zRec - bias, zTex), step(zTex, zRec + bias), isRev);
        row = row + lit * wx;
      }
      pcf = pcf + row * wy;
    }
    if ((biomeFlags & 128u) != 0u) {
      pcf = pcf + (1.0 - pcf) * pt.a * 0.45;
    }
    return pcf * sTex.g;
  }

  if ((biomeFlags & 16u) == 0u || uBiomeEnv.cascadeInfo.x < 0.5) {
    return farSun;
  }

  let clip = uBiomeEnv.cascadeViewProj * vec4f(posBiased, 1.0);
  let uvC = vec2f(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  let edge = max(abs(clip.x), abs(clip.y));
  let inBox = (clip.z > 0.001) && (clip.z < 0.999) && (edge < 0.98);
  let weight = select(0.0, 1.0 - smoothstep(0.75, 0.96, edge), inBox);
  if (weight <= 0.001) {
    return farSun;
  }

  let isRev = (biomeFlags & 32u) != 0u;
  let invRes = uBiomeEnv.cascadeInfo.z;
  let resF = 1.0 / max(invRes, 1e-5);
  let maxPx = i32(resF) - 1;
  let refZ = select(clip.z, 1.0 - clip.z, isRev);

  let h = fract(sin(dot(posBiased.xz * 13.7, vec2f(127.1, 311.7))) * 43758.5453) * 6.2831853;
  var litSum = 0.0;
  let bias = 0.0018;
  let soft = 0.0014;
  for (var ti = 0; ti < 5; ti = ti + 1) {
    let rr = sqrt((f32(ti) + 0.5) * 0.2) * (1.75 * invRes);
    let ang = h + f32(ti) * 2.39996323;
    let tapUv = clamp(uvC + vec2f(cos(ang), sin(ang)) * rr, vec2f(0.001), vec2f(0.999));
    let px = clamp(vec2i(floor(tapUv * resF)), vec2i(0), vec2i(maxPx));
    let dRaw = textureLoad(cascadeDepthTex, px, 0);
    let tapZ = select(dRaw, 1.0 - dRaw, isRev);
    litSum += 1.0 - smoothstep(bias, bias + soft, refZ - tapZ);
  }
  let nearSun = (litSum * 0.2) * sTex.g;
  return mix(farSun, nearSun, weight);
}

fn applyBiomeAir(colour: vec3f, worldPos: vec3f, camPos: vec3f, biomeFlags: u32) -> vec3f {
  let delta = worldPos - camPos;
  let dist = length(delta);
  if ((biomeFlags & 4u) == 0u) {
    let fogT = 1.0 - exp(-dist * uFrame.skyColorAndFog.w);
    return mix(colour, uFrame.skyColorAndFog.xyz, clamp(fogT, 0.0, 0.75));
  }
  let dir = delta / max(dist, 1e-3);
  let H = max(10.0, uBiomeEnv.hazeParams.x);
  let gElev = uBiomeEnv.hazeParams.y;
  let h0 = max(-2.0, (camPos.y - gElev) / H);
  let h1 = max(-2.0, (worldPos.y - gElev) / H);
  let dh = h1 - h0;
  let hf = (exp(-h0) - exp(-h1)) / (select(-1.0, 1.0, dh >= 0.0) * max(abs(dh), 1e-4));
  let hfFlat = exp(-h0);
  let heightFactor = clamp(mix(hfFlat, hf, smoothstep(1e-4, 1e-3, abs(dh))), 0.05, 4.0);
  let effDist = dist * heightFactor * uBiomeEnv.hazeParams.z;
  let trans = exp(-uBiomeEnv.betaExt.xyz * effDist);

  let skyDir = normalize(vec3f(dir.x, max(dir.y, 0.02), dir.z));
  var inscatter: vec3f;
  if ((biomeFlags & 512u) != 0u) {
    let azim = atan2(skyDir.x, skyDir.z);
    let hu = fract(azim * 0.15915494 + 0.5);
    let horiz = max(1e-5, length(skyDir.xz));
    let elev = atan2(skyDir.y, horiz);
    let signE = select(-1.0, 1.0, elev >= 0.0);
    let vRaw = 0.5 + 0.5 * signE * sqrt(abs(elev) / 1.5707963);
    let hv = clamp(vRaw * (107.0 / 108.0) + (0.5 / 108.0), 0.005, 0.995);
    let lutGain = max(0.01, bitcast<f32>(uBiomeEnv.flags.y));
    inscatter = clamp(textureSampleLevel(skyLutTex, rockSampler, vec2f(hu, hv), 0.0).rgb * lutGain, vec3f(0.02), vec3f(1.6));
  } else {
    let az = atan2(skyDir.z, skyDir.x);
    let u = fract(az * 0.15915494 + 1.0);
    let s = select(-1.0, 1.0, skyDir.y >= 0.0) * sqrt(max(0.0, abs(skyDir.y)));
    let v = clamp(s * 0.5 + 0.5, 0.008, 0.992);
    let enc = textureSampleLevel(skyLutTex, rockSampler, vec2f(u, v), 0.0).rgb;
    inscatter = enc / max(vec3f(1.0) - enc, vec3f(0.01));
  }
  return colour * trans + inscatter * (vec3f(1.0) - trans);
}

fn toneMapOut(linear: vec3f, linearOut: bool) -> vec3f {
  let mapped = (linear * (2.51 * linear + 0.03)) / (linear * (2.43 * linear + 0.59) + 0.14);
  let srgb = pow(clamp(mapped, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  return select(srgb, linear, linearOut);
}

fn shadeFoliageSggx(
  albedoIn: vec3f,
  tintRgb: vec3f,
  macroN: vec3f,
  worldPos: vec3f,
  camPos: vec3f,
  sunDir: vec3f,
  sigmaVert: f32,
  density: f32,
  gloss: f32,
  undersideFlash: f32,
  transmittance: f32,
  crownAo: f32,
  gustActivity: f32,
  biomeFlags: u32,
) -> vec3f {
  let viewDir = safeNormalize(camPos - worldPos, vec3f(0.0, 0.0, 1.0));
  let sheen = evalSggxMicroflakeSheen(sunDir, viewDir, macroN, sigmaVert, gloss, undersideFlash, gustActivity);
  let sigmaL = evalSggxProjectedArea(sunDir, macroN, sigmaVert);
  let sigmaV = evalSggxProjectedArea(viewDir, macroN, sigmaVert);
  let ndlWrap = clamp((dot(macroN, sunDir) + 0.28) / 1.28, 0.0, 1.0);
  let anisoDiff = clamp(ndlWrap * (0.55 + 0.45 * (sigmaL / max(sigmaV, 0.35))), 0.0, 1.25);

  // Leaf-underside silver/pale wind gust flash
  let paleUnder = mix(albedoIn * 1.45 + vec3f(0.07, 0.09, 0.06), vec3f(0.55, 0.62, 0.48), 0.35);
  var leafAlbedo = mix(albedoIn, paleUnder, clamp(sheen.y, 0.0, 0.55));

  // Volumetric crown subsurface transmittance when backlit
  let backLight = pow(max(0.0, dot(-sunDir, viewDir)), 3.0);
  let sssWeight = backLight * transmittance * (0.40 + 0.60 * (1.0 - density * 0.45));

  let useBiome = (biomeFlags & 1u) != 0u;
  if (useBiome) {
    let snowHere = clamp(smoothstep(0.22, 0.78, macroN.y) * uBiomeEnv.envWeather.w * 0.82, 0.0, 0.88);
    leafAlbedo = mix(leafAlbedo, vec3f(0.86, 0.90, 0.96), snowHere);

    let sunCloud = sampleBiomeMacroSun(worldPos, biomeFlags);
    let sunCol = uBiomeEnv.sunTintAndPad.xyz;
    let skyCol = uBiomeEnv.shadeTintAndWater.xyz;

    // Photometrically calibrated to webgpu-trees Cambium twigs:
    // preserves shaded canopy sky fill and backlit leaf translucency without quadruple-AO crushing.
    let deepSky = pow(clamp(crownAo, 0.14, 1.0), 1.35);
    let skyFactor = mix(0.16, 1.02, clamp(deepSky, 0.0, 1.0));
    let sunHem = clamp(dot(macroN, sunDir) * 0.58 + 0.42, 0.0, 1.0);
    let sunVis = clamp(mix(0.28, 1.0, crownAo) * mix(0.22, 1.0, sunHem) * sunCloud, 0.06, 1.0);
    let ndlCambium = clamp(dot(macroN, sunDir) * 0.84 + 0.16, 0.0, 1.0);
    let anisoRatio = clamp(sigmaL / max(sigmaV, 0.35), 0.68, 1.35);
    let directLit = clamp(ndlCambium * (0.74 + 0.26 * anisoRatio) * mix(0.06, 1.06, pow(sunVis, 1.08)), 0.0, 1.08);
    let groundFill = clamp(-macroN.y * 0.45 + 0.35, 0.0, 1.0) * 0.095 * vec3f(0.46, 0.56, 0.34);
    let skySheen = clamp(macroN.y * 0.65 + 0.35, 0.0, 1.0) * 0.105 * crownAo * skyCol;
    let scatterCol = leafAlbedo * tintRgb * sunCol * (pow(sunVis, 0.80) * (0.11 + 0.10 * crownAo) * (1.0 - snowHere));
    // Broad backlit leaf translucency (fires when sun is behind canopy, matching Cambium thru term)
    let thruBroad = max(-dot(macroN, sunDir), 0.0) * 0.42 + backLight * 0.85;
    let backSunVis = clamp(mix(0.32, 1.0, crownAo) * sunCloud, 0.08, 1.0);
    let transCol = leafAlbedo * tintRgb * sunCol * (thruBroad * transmittance * (0.45 + 0.55 * (1.0 - density * 0.35)) * backSunVis * 0.44 * (1.0 - snowHere));
    let specCol = sunCol * (sheen.x * sunVis * (0.28 + 0.72 * crownAo) * (1.0 - snowHere * 0.85) * 0.34);

    var linear = leafAlbedo * (mix(skyCol * skyFactor, sunCol, directLit) + groundFill + skySheen) + scatterCol + transCol + specCol;
    linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
    return linear;
  }

  let sssTint = mix(leafAlbedo * vec3f(1.35, 1.55, 0.65), tintRgb, 0.25);
  let sunLeft = sampleBiomeSunShadow(worldPos, macroN, biomeFlags);
  let sunCol = vec3f(1.24, 1.10, 0.90) * uFrame.sunDirAndIntensity.w;
  let skyCol = vec3f(0.24, 0.34, 0.48);

  let direct = sunCol * (anisoDiff * sunLeft * (0.45 + 0.55 * crownAo));
  let hemiSky = skyCol * (0.55 + 0.45 * macroN.y) * (0.35 + 0.65 * crownAo);
  let groundBounce = vec3f(0.18, 0.20, 0.12) * clamp(0.60 - macroN.y * 0.60, 0.0, 1.0) * (0.4 + 0.6 * crownAo);
  let specCol = sunCol * (sheen.x * sunLeft * (0.35 + 0.65 * crownAo));
  let transCol = sssTint * sunCol * (sssWeight * sunLeft);

  var linear = leafAlbedo * (direct + hemiSky + groundBounce) + specCol + transCol;
  linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
  return linear;
}

@fragment
fn fsResolve(@builtin(position) fragPos: vec4f) -> ResolveOut {
  let px = vec2i(i32(fragPos.x), i32(fragPos.y));
  let hwId = textureLoad(visHwTex, px, 0).x;
  let hwDepth = textureLoad(depthHwTex, px, 0);

  var visId = hwId;
  var winningDepth = hwDepth;

  let useSwRaster = (uFrame.countsAndFlags.w & 8u) != 0u;
  if (useSwRaster) {
    let vpWu = u32(max(1.0, uFrame.viewportAndTau.x));
    let sw = swVisBuf[u32(px.y) * vpWu + u32(px.x)];
    if (sw.x != 0u) {
      let swDepth = bitcast<f32>(sw.y);
      if (visId == 0u || swDepth > winningDepth) {
        visId = sw.x;
        winningDepth = swDepth;
      }
    }
  }

  if (visId == 0u) {
    discard;
  }

  let visSlotIdx = (visId >> 7u) - 1u;
  let primIdx = visId & 0x7Fu;
  let slot = visibleClusters[visSlotIdx];
  let inst = instances[slot.instanceId];
  let desc = clusters[slot.clusterId];
  let mesh = uFrame.meshes[min(inst.assemblyInfo.x, 63u)];
  let isVoxel = (desc.primFlagsAndBone & CLUSTER_FLAG_VOXEL) != 0u;

  let bIdx = resolveBoneIndex(inst, desc, mesh.meshInfo.z);
  let hasBone = bIdx != BONE_UNSKINNED && bIdx < uFrame.voxelAndBoneLimits.w;
  var bt = BoneTransform(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(0.0));
  if (hasBone) {
    bt = boneTransforms[bIdx];
  }

  let vpW = uFrame.viewportAndTau.x;
  let vpH = uFrame.viewportAndTau.y;
  let ndc = vec2f((2.0 * fragPos.x) / vpW - 1.0, 1.0 - (2.0 * fragPos.y) / vpH);
  let debugMode = (uFrame.countsAndFlags.w >> 8u) & 0xFFu;
  let linearOut = ${offscreenMrt ? "true" : "(uFrame.countsAndFlags.w & 4u) != 0u"};
  let sunDir = safeNormalize(uFrame.sunDirAndIntensity.xyz, vec3f(0.0, 1.0, 0.0));
  let camPos = uFrame.viewCamPosAndProjScale.xyz;
  let biomeFlags = uBiomeEnv.flags.x;

  // --- Branch 1: 4x4x4 SGGX Volumetric Voxel Brick Resolve ---
  if (isVoxel) {
    let voxelIdx = primIdx & 0x3Fu;
    let vx = voxelIdx & 3u;
    let vy = (voxelIdx >> 2u) & 3u;
    let vz = (voxelIdx >> 4u) & 3u;
    let oct = (vx >> 1u) | ((vy >> 1u) << 1u) | ((vz >> 1u) << 2u);

    let brick = voxelBricks[desc.vertexOffset];
    let hitClip = uFrame.invViewProj * vec4f(ndc, winningDepth, 1.0);
    let worldPos = hitClip.xyz / hitClip.w;

    let clusterMatId = (desc.countsAndMat >> 16u) & 0xFFFFu;
    let isBark = clusterMatId == 1u;

    let instTrans = vec3f(inst.row0.w, inst.row1.w, inst.row2.w);
    let hitPreBone = select(worldPos, quatRotateInv(bt.quat, worldPos - bt.transAndGust.xyz), hasBone);
    let hitLocal = inverseInstanceMatVec(inst, hitPreBone - instTrans);
    let invStep = 1.0 / max(brick.originAndStep.w, 1e-6);
    let localGridP = (hitLocal - brick.originAndStep.xyz) * invStep;
    let cellCenterGrid = vec3f(f32(vx) + 0.5, f32(vy) + 0.5, f32(vz) + 0.5);
    let puffN = safeNormalize(localGridP - cellCenterGrid, vec3f(0.0, 1.0, 0.0));

    let localMacroN = decodeOctNormal8(brick.octantNormals, oct);
    // High-frequency local-space 3D leaf-tuft bump & cavity variation (locked to tree frame -> zero wind swim)
    let tuftSeed = vec3f(f32(slot.instanceId & 63u) * 1.91, f32((slot.instanceId >> 6u) & 63u) * 1.37, 0.0);
    let tuftPos = hitLocal * 5.8 + tuftSeed;
    let tuftDeriv = fbm3fDeriv(tuftPos);
    let tuftFine = tuftDeriv.x;
    let microBump = tuftDeriv.yzw * (0.18 * select(2.6, 0.4, isBark));
    let localShadedN = safeNormalize(mix(localMacroN, puffN, select(0.14, 0.34, isBark)) + microBump, localMacroN);
    var macroN = transformNormal(inst, localShadedN);
    if (hasBone) {
      macroN = safeNormalize(quatRotate(bt.quat, macroN), macroN);
    }
    let ndl = max(dot(macroN, sunDir), 0.0);

    var outRgb: vec3f;
    if (debugMode == 1u) {
      let cCol = hashColor(slot.clusterId * 2654435761u + slot.instanceId * 1597334677u);
      let srgb = cCol * (0.42 + 0.58 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else if (debugMode == 2u) {
      let vCol = hashColor((slot.clusterId << 6u) ^ voxelIdx ^ (slot.instanceId * 2246822519u));
      let srgb = vCol * (0.48 + 0.52 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else if (debugMode == 3u) {
      let dagLevel = f32(desc.dagLevelAndGroup & 0xFFu);
      let maxLvl = max(f32(mesh.meshInfo.y) - 1.0, 1.0);
      let hCol = heatmapColor(dagLevel / maxLvl);
      let srgb = hCol * (0.45 + 0.55 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else if (debugMode == 4u) {
      var selfWorld = transformPoint(inst, desc.selfGroupSphere.xyz);
      if (hasBone) {
        selfWorld = quatRotate(bt.quat, selfWorld) + bt.transAndGust.xyz;
      }
      let selfErr = evalScreenError(
        selfWorld,
        desc.selfGroupSphere.w,
        desc.selfError,
        inst.scaleInfo.x,
        uFrame.cullCamPosAndNear.xyz,
        uFrame.cullCamPosAndNear.w,
        uFrame.viewCamPosAndProjScale.w,
        false,
      );
      let ratio = selfErr / max(uFrame.viewportAndTau.z, 1e-4);
      let eCol = heatmapColor(ratio);
      let srgb = eCol * (0.45 + 0.55 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else if (debugMode == 5u) {
      // HW voxel (cyan-blue) vs SW compute voxel (amber-emerald)
      let isComputeVox = visSlotIdx < uFrame.voxelAndBoneLimits.z;
      let col = select(vec3f(0.14, 0.58, 0.92), vec3f(0.98, 0.52, 0.12), isComputeVox);
      let srgb = col * (0.45 + 0.55 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else if (debugMode == 6u) {
      // "voxels" / primKind mode: Tier-A Compute Voxel = emerald, Tier-B/HW Voxel = bright cyan-teal, per-voxel micro-grid shading
      let isComputeVox = visSlotIdx < uFrame.voxelAndBoneLimits.z;
      let baseDbg = select(vec3f(0.12, 0.86, 0.88), vec3f(0.14, 0.88, 0.42), isComputeVox);
      let vCellShade = 0.80 + 0.20 * f32(((vx ^ vy ^ vz) & 1u));
      let srgb = baseDbg * vCellShade * (0.45 + 0.55 * ndl);
      outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
    } else {
      let alb4 = unpackRgba8Vec4(brick.albedoAndFlash);
      let tint4 = unpackRgba8Vec4(brick.tintAndTransmittance);

      let aoWord = brick.octantAo[oct >> 2u];
      let octAo = f32((aoWord >> ((oct & 3u) * 8u)) & 0xFFu) / 255.0;
      let lvWord = brick.octantLumaVar[oct >> 2u];
      let lvByte = (lvWord >> ((oct & 3u) * 8u)) & 0xFFu;
      let octBright = 0.65 + (f32(lvByte & 0xFu) / 15.0) * 0.70;
      let octWarmth = f32((lvByte >> 4u) & 0xFu) / 15.0;

      let ihA = hash3f(vec3f(f32(slot.instanceId & 255u), f32((slot.instanceId >> 8u) & 255u), 17.3));
      let ihB = hash3f(vec3f(f32(slot.instanceId & 255u), 31.7, f32((slot.instanceId >> 8u) & 255u)));
      let instLuma = 0.88 + 0.24 * ihA;
      let hasTreeMats = (biomeFlags & 256u) != 0u;
      let treePacked = u32(max(0.0, inst.scaleInfo.w) + 0.5);
      let treeSpIdx = min(treePacked & 31u, 31u);
      let treeTint = vec3f(
        0.5 + f32((treePacked >> 5u) & 63u) * (1.0 / 63.0),
        0.5 + f32((treePacked >> 11u) & 63u) * (1.0 / 63.0),
        0.5 + f32((treePacked >> 17u) & 63u) * (1.0 / 63.0),
      );
      let tMat = uTreeMaterials[treeSpIdx];
      let gustAct = select(0.0, unpackGustActivity(bt.transAndGust.w, uFrame.voxelHandoff.z), hasBone);

      if (isBark) {
        let barkGrain = 0.86 + 0.28 * fbm3f(vec3f(worldPos.x * 2.2, worldPos.y * 0.55, worldPos.z * 2.2));
        let baseBark = select(alb4.rgb * 0.72, tMat.barkColorAndFlash.rgb * mix(vec3f(1.0), treeTint, 0.35), hasTreeMats);
        var barkAlb = baseBark * octBright * instLuma * barkGrain;
        let useBiome = (biomeFlags & 1u) != 0u;
        if (useBiome) {
          let snowBark = clamp(smoothstep(0.32, 0.82, macroN.y) * uBiomeEnv.envWeather.w * 0.75, 0.0, 0.82);
          barkAlb = mix(barkAlb, vec3f(0.86, 0.90, 0.96), snowBark);
          let sunLeft = sampleBiomeSunShadow(worldPos, macroN, biomeFlags);
          let sunCol = uBiomeEnv.sunTintAndPad.xyz;
          let skyCol = uBiomeEnv.shadeTintAndWater.xyz;
          let skyFac = (0.35 + 0.65 * octAo) * (0.55 + 0.45 * macroN.y);
          let directLit = clamp(max(dot(macroN, sunDir), 0.0) * sunLeft * (0.45 + 0.55 * octAo), 0.0, 1.0);
          var linear = barkAlb * mix(skyCol * skyFac, sunCol, directLit);
          linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
          outRgb = toneMapOut(linear, linearOut);
        } else {
          let sunLeft = sampleBiomeSunShadow(worldPos, macroN, biomeFlags);
          let sunCol = vec3f(1.24, 1.10, 0.90) * uFrame.sunDirAndIntensity.w;
          let skyCol = vec3f(0.24, 0.34, 0.48);
          let barkAo = 0.45 + 0.55 * octAo;
          let direct = sunCol * (max(dot(macroN, sunDir), 0.0) * sunLeft * barkAo);
          let hemiSky = skyCol * (0.50 + 0.50 * macroN.y) * barkAo;
          let groundBounce = vec3f(0.14, 0.14, 0.11) * clamp(0.60 - macroN.y * 0.60, 0.0, 1.0) * barkAo;
          var linear = barkAlb * (direct + hemiSky + groundBounce);
          linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
          outRgb = toneMapOut(linear, linearOut);
        }
      } else {
        let brickSigmaVert = SGGX_SIGMA_MIN + (f32((desc.primFlagsAndBone >> 1u) & 0x7Fu) / 127.0) * (SGGX_SIGMA_MAX - SGGX_SIGMA_MIN);
        let density = f32((desc.primFlagsAndBone >> 8u) & 0xFu) / 15.0;
        let gloss = SGGX_GLOSS_MIN + (f32((desc.primFlagsAndBone >> 12u) & 0xFu) / 15.0) * (SGGX_GLOSS_MAX - SGGX_GLOSS_MIN);
        let sigmaVert = select(brickSigmaVert, tMat.leafColorAndSigma.w, hasTreeMats);
        let undersideFlash = select(alb4.a * SGGX_FLASH_MAX * 0.65, tMat.barkColorAndFlash.w, hasTreeMats);
        let transmittance = select(tint4.a, tMat.throughAndTrans.w, hasTreeMats);
        let throughTint = select(tint4.rgb, tMat.throughAndTrans.rgb, hasTreeMats);

        let wShift = (ihB - 0.5) * 0.14;
        let instTint = vec3f(1.0 + wShift, 1.0 + 0.35 * wShift, 1.0 - 0.9 * wShift);
        let clumpAo = mix(0.82, 1.08, tuftFine);
        let foliageDapple = 0.86 + 0.28 * tuftFine;
        let vNoise = 0.93 + 0.14 * hash3f(vec3f(f32(vx), f32(vy), f32(vz)) + vec3f(f32(slot.instanceId & 63u)));
        let heightLift = clamp(0.82 + 0.22 * clamp((hitLocal.y - mesh.aabbMinAndScale.y) / max(mesh.aabbMinAndScale.w * 0.85, 0.4), 0.0, 1.0), 0.80, 1.04);
        let volCrownAo = clamp(octAo * heightLift * clumpAo, 0.20, 0.99);
        let octMod = select(octBright, 0.88 + (f32(lvByte & 0xFu) / 15.0) * 0.24, hasTreeMats);
        // Subtle woody interior branchlet undertone in shadowed crown cavities (matching Cambium twig wood fraction)
        let interiorWood = clamp((1.0 - volCrownAo) * (1.0 - tuftFine) * 0.34, 0.0, 0.16);
        let baseLeafAlb = select(
          mix(alb4.rgb * octMod, tint4.rgb, octWarmth * 0.08) * instLuma * instTint * foliageDapple * vNoise,
          mix(tMat.leafColorAndSigma.rgb * treeTint * 1.02, tMat.barkColorAndFlash.rgb * 0.85, interiorWood) * octMod * foliageDapple * vNoise,
          hasTreeMats,
        );
        let linear = shadeFoliageSggx(
          baseLeafAlb,
          throughTint,
          macroN,
          worldPos,
          camPos,
          sunDir,
          sigmaVert,
          density,
          gloss,
          undersideFlash,
          transmittance,
          volCrownAo,
          gustAct,
          biomeFlags,
        );
        outRgb = toneMapOut(linear, linearOut);
      }
    }

    var out: ResolveOut;
    out.color = vec4f(outRgb, 1.0);
    ${writeDepthField}
    return out;
  }

  // --- Branch 2: Triangle Cluster Resolve (Analytic Homogeneous Barycentrics + textureSampleGrad) ---
  let triIdx = primIdx;
  let i0 = readLocalIndex(desc.triByteOffset, triIdx, 0u);
  let i1 = readLocalIndex(desc.triByteOffset, triIdx, 1u);
  let i2 = readLocalIndex(desc.triByteOffset, triIdx, 2u);

  let v0 = vertices[desc.vertexOffset + i0];
  let v1 = vertices[desc.vertexOffset + i1];
  let v2 = vertices[desc.vertexOffset + i2];

  let aabbMin = mesh.aabbMinAndScale.xyz;
  let extScale = mesh.aabbMinAndScale.w;
  var p0 = transformPoint(inst, dequantizeVertexPos(v0, aabbMin, extScale));
  var p1 = transformPoint(inst, dequantizeVertexPos(v1, aabbMin, extScale));
  var p2 = transformPoint(inst, dequantizeVertexPos(v2, aabbMin, extScale));
  if (hasBone) {
    p0 = quatRotate(bt.quat, p0) + bt.transAndGust.xyz;
    p1 = quatRotate(bt.quat, p1) + bt.transAndGust.xyz;
    p2 = quatRotate(bt.quat, p2) + bt.transAndGust.xyz;
  }

  let c0 = uFrame.viewProj * vec4f(p0, 1.0);
  let c1 = uFrame.viewProj * vec4f(p1, 1.0);
  let c2 = uFrame.viewProj * vec4f(p2, 1.0);

  let dNdcX = 2.0 / vpW;
  let dNdcY = -2.0 / vpH;

  let r0 = c0.xy - ndc * c0.w;
  let r1 = c1.xy - ndc * c1.w;
  let r2 = c2.xy - ndc * c2.w;

  let u0 = r1.x * r2.y - r2.x * r1.y;
  let u1 = r2.x * r0.y - r0.x * r2.y;
  let u2 = r0.x * r1.y - r1.x * r0.y;
  let u = vec3f(u0, u1, u2);
  let D = u.x + u.y + u.z;
  let validD = abs(D) > 1e-30;
  let safeD = select(1.0, D, validD);
  let invD = 1.0 / safeD;
  let lambda = select(vec3f(1.0 / 3.0), u * invD, validD);

  let duDx = vec3f(
    c2.w * r1.y - c1.w * r2.y,
    c0.w * r2.y - c2.w * r0.y,
    c1.w * r0.y - c0.w * r1.y,
  ) * dNdcX;
  let duDy = vec3f(
    c1.w * r2.x - c2.w * r1.x,
    c2.w * r0.x - c0.w * r2.x,
    c0.w * r1.x - c1.w * r0.x,
  ) * dNdcY;
  let dDdx = duDx.x + duDx.y + duDx.z;
  let dDdy = duDy.x + duDy.y + duDy.z;
  let dLambdaDx = select(vec3f(0.0), (duDx - lambda * dDdx) * invD, validD);
  let dLambdaDy = select(vec3f(0.0), (duDy - lambda * dDdy) * invD, validD);

  let worldPos = p0 * lambda.x + p1 * lambda.y + p2 * lambda.z;
  let dPdx = p0 * dLambdaDx.x + p1 * dLambdaDx.y + p2 * dLambdaDx.z;
  let dPdy = p0 * dLambdaDy.x + p1 * dLambdaDy.y + p2 * dLambdaDy.z;

  var n0 = transformNormal(inst, decodeOctNormal(v0.normalOct));
  var n1 = transformNormal(inst, decodeOctNormal(v1.normalOct));
  var n2 = transformNormal(inst, decodeOctNormal(v2.normalOct));
  if (hasBone) {
    n0 = quatRotate(bt.quat, n0);
    n1 = quatRotate(bt.quat, n1);
    n2 = quatRotate(bt.quat, n2);
  }
  let smoothN = safeNormalize(n0 * lambda.x + n1 * lambda.y + n2 * lambda.z, vec3f(0.0, 1.0, 0.0));

  let uv0 = unpack2x16float(v0.uvF16);
  let uv1 = unpack2x16float(v1.uvF16);
  let uv2 = unpack2x16float(v2.uvF16);
  let uv = uv0 * lambda.x + uv1 * lambda.y + uv2 * lambda.z;
  let dUvDx = uv0 * dLambdaDx.x + uv1 * dLambdaDx.y + uv2 * dLambdaDx.z;
  let dUvDy = uv0 * dLambdaDy.x + uv1 * dLambdaDy.y + uv2 * dLambdaDy.z;

  let ndl = max(dot(smoothN, sunDir), 0.0);
  let clusterMatId = (desc.countsAndMat >> 16u) & 0xFFFFu;

  var outRgb: vec3f;
  if (debugMode == 1u) {
    let cCol = hashColor(slot.clusterId * 2654435761u + slot.instanceId * 1597334677u);
    let srgb = cCol * (0.42 + 0.58 * ndl);
    outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
  } else if (debugMode == 2u) {
    let tCol = hashColor((slot.clusterId << 7u) ^ triIdx ^ (slot.instanceId * 2246822519u));
    let srgb = tCol * (0.48 + 0.52 * ndl);
    outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
  } else if (debugMode == 3u) {
    let dagLevel = f32(desc.dagLevelAndGroup & 0xFFu);
    let maxLvl = max(f32(mesh.meshInfo.y) - 1.0, 1.0);
    let hCol = heatmapColor(dagLevel / maxLvl);
    let srgb = hCol * (0.45 + 0.55 * ndl);
    outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
  } else if (debugMode == 4u) {
    var selfWorld = transformPoint(inst, desc.selfGroupSphere.xyz);
    if (hasBone) {
      selfWorld = quatRotate(bt.quat, selfWorld) + bt.transAndGust.xyz;
    }
    let selfErr = evalScreenError(
      selfWorld,
      desc.selfGroupSphere.w,
      desc.selfError,
      inst.scaleInfo.x,
      uFrame.cullCamPosAndNear.xyz,
      uFrame.cullCamPosAndNear.w,
      uFrame.viewCamPosAndProjScale.w,
      false,
    );
    let ratio = selfErr / max(uFrame.viewportAndTau.z, 1e-4);
    let eCol = heatmapColor(ratio);
    let srgb = eCol * (0.45 + 0.55 * ndl);
    outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
  } else if (debugMode == 5u || debugMode == 6u) {
    // HW triangle (blue) vs SW atomic<vec2u> triangle (amber-orange); voxels are emerald/cyan above
    let isSw = visSlotIdx >= uFrame.countsAndFlags.z;
    let col = select(vec3f(0.14, 0.58, 0.92), vec3f(0.98, 0.52, 0.12), isSw);
    let srgb = col * (0.45 + 0.55 * ndl);
    outRgb = select(srgb, pow(clamp(srgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), linearOut);
  } else if (clusterMatId == 1u) {
    // Solid manifold bark / wood shading (using analytic derivatives)
    let barkTex = textureSampleGrad(rockDetailTex, rockSampler, vec2f(uv.x * 4.0, uv.y * 8.0), vec2f(dUvDx.x * 4.0, dUvDx.y * 8.0), vec2f(dUvDy.x * 4.0, dUvDy.y * 8.0));
    let furrow = sin(uv.x * 38.0 + barkTex.r * 5.2) * 0.5 + 0.5;
    let hasTreeMats = (biomeFlags & 256u) != 0u;
    var albedo: vec3f;
    if (hasTreeMats) {
      let treePacked = u32(max(0.0, inst.scaleInfo.w) + 0.5);
      let treeSpIdx = min(treePacked & 31u, 31u);
      let treeTint = vec3f(
        0.5 + f32((treePacked >> 5u) & 63u) * (1.0 / 63.0),
        0.5 + f32((treePacked >> 11u) & 63u) * (1.0 / 63.0),
        0.5 + f32((treePacked >> 17u) & 63u) * (1.0 / 63.0),
      );
      let spBark = uTreeMaterials[treeSpIdx].barkColorAndFlash.rgb * mix(vec3f(1.0), treeTint, 0.35);
      albedo = spBark * (0.76 + 0.44 * (furrow * 0.65 + barkTex.r * 0.35));
    } else {
      let barkDark = vec3f(0.12, 0.085, 0.060);
      let barkRidge = vec3f(0.28, 0.21, 0.15);
      albedo = mix(barkDark, barkRidge, furrow * 0.65 + barkTex.r * 0.35);
    }
    let northMoss = smoothstep(0.15, 0.72, -smoothN.z) * smoothstep(0.42, 0.78, barkTex.g) * smoothstep(5.5, 0.5, worldPos.y);
    albedo = mix(albedo, vec3f(0.12, 0.21, 0.07), northMoss * 0.55);
    let litN = safeNormalize(smoothN + vec3f((barkTex.b - 0.5) * 0.24, 0.0, (furrow - 0.5) * 0.18), smoothN);
    let sunDiff = clamp((dot(litN, sunDir) + 0.15) / 1.15, 0.0, 1.0);
    let sunLeft = sampleBiomeSunShadow(worldPos, litN, biomeFlags);
    let useBiome = (biomeFlags & 1u) != 0u;
    var linear: vec3f;
    if (useBiome) {
      let snowBark = clamp(smoothstep(0.32, 0.82, litN.y) * uBiomeEnv.envWeather.w * 0.75, 0.0, 0.82);
      albedo = mix(albedo, vec3f(0.86, 0.90, 0.96), snowBark);
      let skyFac = (0.55 + 0.45 * barkTex.a) * (0.50 + 0.50 * litN.y);
      let directLit = clamp(sunDiff * sunLeft * (0.55 + 0.45 * barkTex.a), 0.0, 1.0);
      linear = albedo * mix(uBiomeEnv.shadeTintAndWater.xyz * skyFac, uBiomeEnv.sunTintAndPad.xyz, directLit);
    } else {
      let sunTint = vec3f(1.22, 1.08, 0.90) * uFrame.sunDirAndIntensity.w;
      let skyAmb = mix(vec3f(0.16, 0.17, 0.19), vec3f(0.32, 0.42, 0.55), litN.y * 0.5 + 0.5);
      linear = albedo * (skyAmb * (0.55 + 0.45 * barkTex.a) + sunTint * (sunDiff * sunLeft));
    }
    linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
    outRgb = toneMapOut(linear, linearOut);
  } else if (clusterMatId >= 2u) {
    // 3D Close-up Foliage Triangles (pine needles, broadleaf blades, weeping curtains):
    // shares the exact SGGX cuticle sheen & underside gust flash model with distant 4x4x4 voxel bricks!
    let tipFade = clamp(uv.y, 0.0, 1.0);
    let instVar = fract(sin(f32(slot.instanceId) * 12.9898) * 43758.5453);
    var baseFoliage: vec3f;
    var tintFoliage: vec3f;
    var sigmaV = 0.98;
    var gloss = 0.15;
    var flash = 0.06;
    var trans = 0.35;
    if (clusterMatId == 2u) {
      baseFoliage = mix(vec3f(0.065, 0.165, 0.045), vec3f(0.135, 0.285, 0.075), tipFade * 0.72 + instVar * 0.28);
      tintFoliage = vec3f(0.16, 0.25, 0.08);
      sigmaV = 0.96;
      gloss = 0.14;
      flash = 0.05;
      trans = 0.34;
    } else if (clusterMatId == 4u) {
      baseFoliage = mix(vec3f(0.12, 0.27, 0.065), vec3f(0.24, 0.42, 0.11), tipFade * 0.68 + instVar * 0.32);
      tintFoliage = vec3f(0.34, 0.42, 0.14);
      sigmaV = 1.48;
      gloss = 0.20;
      flash = 0.36;
      trans = 0.56;
    } else {
      baseFoliage = mix(vec3f(0.085, 0.21, 0.040), vec3f(0.19, 0.36, 0.082), tipFade * 0.65 + instVar * 0.35);
      tintFoliage = vec3f(0.58, 0.44, 0.12);
      sigmaV = 0.58;
      gloss = 0.22;
      flash = 0.22;
      trans = 0.48;
    }
    let crownAo = clamp(0.52 + 0.48 * tipFade, 0.35, 1.0);
    let triGustAct = select(0.0, unpackGustActivity(bt.transAndGust.w, uFrame.voxelHandoff.z), hasBone);
    let linear = shadeFoliageSggx(
      baseFoliage,
      tintFoliage,
      smoothN,
      worldPos,
      camPos,
      sunDir,
      sigmaV,
      0.75,
      gloss,
      flash,
      trans,
      crownAo,
      triGustAct,
      biomeFlags,
    );
    outRgb = toneMapOut(linear, linearOut);
  } else {
    if ((biomeFlags & 1u) != 0u) {
      let matPacked = u32(max(0.0, inst.scaleInfo.w) + 0.5);
      let matIdx = min(matPacked & 0xFFu, 15u);
      let seedF = f32((matPacked >> 8u) & 0xFFu) / 255.0;
      let mat = uMaterials[matIdx];

      let baseCol = mat.baseAndRough.rgb;
      let roughSpec = mat.baseAndRough.w;
      let veinCol = mat.veinAndStrata.rgb;
      let strataFreq = mat.veinAndStrata.w;
      let lichCol = mat.lichenAndTilt.rgb;
      let strataTilt = mat.lichenAndTilt.w;
      let mossAff = mat.affAndScan.x;
      let lichAff = mat.affAndScan.y;
      let rawTexScale = mat.affAndScan.w;
      let uvMapped = rawTexScale < 0.0;
      let scanLayer = select(clamp(i32(mat.affAndScan.z + 0.5), 0, 5), max(i32(mat.affAndScan.z + 0.5), 0), uvMapped);
      let texScale = max(0.05, abs(rawTexScale));

      let camDist = length(camPos - worldPos);
      let lodDist = max(12.0, uBiomeEnv.scanMeanB.z);
      let microFade = 1.0 - smoothstep(lodDist * 0.75, lodDist * 1.85, camDist);

      let useScans = (biomeFlags & 2u) != 0u;
      var rockAlbVar = baseCol;
      var effRough = roughSpec;
      var nRock = smoothN;
      var ao = 1.0;
      var mossWeight = 0.0;
      var mossAlbLin = vec3f(0.045, 0.115, 0.025);
      var gGrain = 0.5;

      if (uvMapped && useScans) {
        // Real UV-mapped photogrammetry PBR path (zero extra bindings, analytic Cotangent Frame).
        let uvAlb = textureSampleGrad(rockAlbedoArray, rockSampler, uv, scanLayer, dUvDx, dUvDy);
        let uvNrm = textureSampleGrad(rockNormalArray, rockSampler, uv, scanLayer, dUvDx, dUvDy);
        let instTone = 0.90 + seedF * 0.20;
        rockAlbVar = pow(max(uvAlb.rgb, vec3f(0.008)), vec3f(2.2)) * baseCol * instTone;
        effRough = clamp(uvAlb.a * roughSpec, 0.08, 0.98);
        ao = clamp(uvNrm.b, 0.18, 1.0);

        let dp2perp = cross(dPdy, smoothN);
        let dp1perp = cross(smoothN, dPdx);
        let T = dp2perp * dUvDx.x + dp1perp * dUvDy.x;
        let B = dp2perp * dUvDx.y + dp1perp * dUvDy.y;
        let maxTb = max(dot(T, T), dot(B, B));
        let nxy = uvNrm.rg * 2.0 - 1.0;
        // OpenGL nor_gl has +Y up while glTF UV v increases downward -> negate nxy.y
        let nTs = vec3f(nxy.x, -nxy.y, sqrt(max(0.02, 1.0 - clamp(dot(nxy, nxy), 0.0, 0.98))));
        if (maxTb > 1e-10) {
          let invMax = inverseSqrt(maxTb);
          nRock = safeNormalize(T * (nTs.x * invMax) + B * (nTs.y * invMax) + smoothN * nTs.z, smoothN);
        }

        // Optional zero-binding CC0 triplanar micro-detail normal / AO / roughness layer
        // (reuses unused material fields on UV-mapped assets: lichAff=strength, strataFreq=scale, strataTilt=layer).
        let detailStrength = lichAff;
        let detailScale = strataFreq;
        let detailLayer = max(i32(strataTilt + 0.5), 0);
        if (detailStrength > 0.01 && detailScale > 0.01) {
          let wRawD = pow(abs(smoothN), vec3f(4.0));
          let triWD = wRawD / max(wRawD.x + wRawD.y + wRawD.z, 1e-4);
          let pDet = worldPos * detailScale;
          let dpxD = dPdx * detailScale;
          let dpyD = dPdy * detailScale;

          let dnX = textureSampleGrad(rockNormalArray, rockSampler, pDet.zy, detailLayer, dpxD.zy, dpyD.zy);
          let dnY = textureSampleGrad(rockNormalArray, rockSampler, pDet.xz, detailLayer, dpxD.xz, dpyD.xz);
          let dnZ = textureSampleGrad(rockNormalArray, rockSampler, pDet.xy, detailLayer, dpxD.xy, dpyD.xy);

          let nxD = dnX.rg * 2.0 - 1.0;
          let nyD = dnY.rg * 2.0 - 1.0;
          let nzD = dnZ.rg * 2.0 - 1.0;
          let detBump = (
            vec3f(0.0, nxD.y, nxD.x) * triWD.x +
            vec3f(nyD.x, 0.0, nyD.y) * triWD.y +
            vec3f(nzD.x, nzD.y, 0.0) * triWD.z
          ) * (detailStrength * 0.85 * microFade);
          nRock = safeNormalize(nRock + detBump, smoothN);

          let detAo = clamp(dnX.b * triWD.x + dnY.b * triWD.y + dnZ.b * triWD.z, 0.30, 1.0);
          ao *= mix(1.0, detAo, detailStrength * 0.85);
          let detCreviceContrast = mix(0.82, 1.12, detAo);
          rockAlbVar *= mix(1.0, detCreviceContrast, detailStrength * 0.65 * microFade);

          let daX = textureSampleGrad(rockAlbedoArray, rockSampler, pDet.zy, detailLayer, dpxD.zy, dpyD.zy).a;
          let daY = textureSampleGrad(rockAlbedoArray, rockSampler, pDet.xz, detailLayer, dpxD.xz, dpyD.xz).a;
          let daZ = textureSampleGrad(rockAlbedoArray, rockSampler, pDet.xy, detailLayer, dpxD.xy, dpyD.xy).a;
          let detRough = daX * triWD.x + daY * triWD.y + daZ * triWD.z;
          effRough = mix(effRough, clamp(detRough * 0.84, 0.16, 0.95), detailStrength * 0.72);
        }

        if (mossAff > 0.01) {
          let mNoise = fbm3f(worldPos * 1.4 + vec3f(1.1, 3.7, 2.5));
          let mSlope = smoothstep(0.32, 0.78, smoothN.y);
          mossWeight = clamp(smoothstep(0.46, 0.68, mNoise + (1.0 - ao) * 0.22) * mSlope * clamp(mossAff * uBiomeEnv.envWeather.x, 0.0, 1.0), 0.0, 0.78);
          mossAlbLin = mix(vec3f(0.032, 0.082, 0.018), vec3f(0.095, 0.175, 0.038), mNoise);
          rockAlbVar = mix(rockAlbVar, mossAlbLin, mossWeight);
          effRough = mix(effRough, 0.88, mossWeight);
        }
      } else {
        let wRaw = pow(abs(smoothN), vec3f(4.0));
        let triW = wRaw / max(wRaw.x + wRaw.y + wRaw.z, 1e-4);
        let pSeed = worldPos + vec3f(seedF * 17.3, 2.85, seedF * 11.1);
        let pTri = pSeed * texScale;
        let gMacro = fbm3f(pSeed * 0.85);
        gGrain = vnoise3f(pSeed * 19.5);
        let tone = 0.88 + (seedF * 0.2 + 0.06 + (gMacro - 0.5) * 0.24);

        rockAlbVar = mix(baseCol, mix(baseCol * 0.84, baseCol * 1.22, gMacro), 1.0) * tone;
        var rockHeight = 0.5;
        var scanCavity = 0.7;
        mossAlbLin = mix(vec3f(0.036, 0.098, 0.020), vec3f(0.118, 0.225, 0.048), gMacro);

        if (useScans) {
          let albX = textureSampleGrad(rockAlbedoArray, rockSampler, pTri.zy, scanLayer, dPdx.zy * texScale, dPdy.zy * texScale);
          let albY = textureSampleGrad(rockAlbedoArray, rockSampler, pTri.xz, scanLayer, dPdx.xz * texScale, dPdy.xz * texScale);
          let albZ = textureSampleGrad(rockAlbedoArray, rockSampler, pTri.xy, scanLayer, dPdx.xy * texScale, dPdy.xy * texScale);
          let scanAlbSrgb = albX.rgb * triW.x + albY.rgb * triW.y + albZ.rgb * triW.z;
          let scanRough = albX.a * triW.x + albY.a * triW.y + albZ.a * triW.z;
          effRough = mix(effRough, scanRough, 0.85);

          let nrmX = textureSampleGrad(rockNormalArray, rockSampler, pTri.zy, scanLayer, dPdx.zy * texScale, dPdy.zy * texScale);
          let nrmY = textureSampleGrad(rockNormalArray, rockSampler, pTri.xz, scanLayer, dPdx.xz * texScale, dPdy.xz * texScale);
          let nrmZ = textureSampleGrad(rockNormalArray, rockSampler, pTri.xy, scanLayer, dPdx.xy * texScale, dPdy.xy * texScale);
          rockHeight = nrmX.b * triW.x + nrmY.b * triW.y + nrmZ.b * triW.z;
          scanCavity = nrmX.a * triW.x + nrmY.a * triW.y + nrmZ.a * triW.z;

          let nxOff = nrmX.rg * 2.0 - 1.0;
          let nyOff = nrmY.rg * 2.0 - 1.0;
          let nzOff = nrmZ.rg * 2.0 - 1.0;
          let bumpWorld = (
            vec3f(0.0, nxOff.y, nxOff.x) * triW.x +
            vec3f(nyOff.x, 0.0, nyOff.y) * triW.y +
            vec3f(nzOff.x, nzOff.y, 0.0) * triW.z
          ) * (roughSpec * 1.45 * microFade);
          nRock = safeNormalize(smoothN + bumpWorld, smoothN);

          var layerMean = uBiomeEnv.scanMeanA.x;
          if (scanLayer == 1) { layerMean = uBiomeEnv.scanMeanA.y; }
          else if (scanLayer == 2) { layerMean = uBiomeEnv.scanMeanA.z; }
          else if (scanLayer == 3) { layerMean = uBiomeEnv.scanMeanA.w; }
          else if (scanLayer == 4) { layerMean = uBiomeEnv.scanMeanB.x; }
          else if (scanLayer == 5) { layerMean = uBiomeEnv.scanMeanB.y; }

          let baseLum = dot(baseCol, vec3f(0.2126, 0.7152, 0.0722));
          let darkScanLift = max(1.0, baseLum / max(layerMean, 0.005));
          let scanAlbRaw = pow(max(scanAlbSrgb, vec3f(0.01)), vec3f(2.2)) * darkScanLift;
          let scanLum = max(dot(scanAlbRaw, vec3f(0.2126, 0.7152, 0.0722)), 0.08);
          let neutralRG = max(scanAlbRaw.x, scanAlbRaw.y);
          let debluedB = mix(scanAlbRaw.z, min(scanAlbRaw.z, neutralRG * 1.03), 0.68);
          let scanAlbLin = mix(vec3f(scanLum), vec3f(scanAlbRaw.x, scanAlbRaw.y, debluedB), 0.72);
          let matchedScanAlb = scanAlbLin * mix(vec3f(1.0), baseCol / scanLum, 0.55) * 1.06;
          rockAlbVar = mix(rockAlbVar, matchedScanAlb * tone, 0.92);

          let mossUvA = worldPos.xz * 1.55 + vec2f(seedF * 4.1, 1.35);
          let mossUvB = vec2f(worldPos.z, -worldPos.x) * 0.68 + vec2f(1.65, seedF * 1.9);
          let mAlbA = textureSampleGrad(rockAlbedoArray, rockSampler, mossUvA, 5, dPdx.xz * 1.55, dPdy.xz * 1.55).rgb;
          let mAlbB = textureSampleGrad(rockAlbedoArray, rockSampler, mossUvB, 5, vec2f(dPdx.z, -dPdx.x) * 0.68, vec2f(dPdy.z, -dPdy.x) * 0.68).rgb;
          let mossScanSrgb = mAlbA * 0.65 + mAlbB * 0.35;
          let mossNrmSample = textureSampleGrad(rockNormalArray, rockSampler, mossUvA, 5, dPdx.xz * 1.55, dPdy.xz * 1.55);
          let mossCavity = mix(0.62, 1.10, clamp(mossNrmSample.a, 0.0, 1.0));
          let mossAlbScan = pow(max(mossScanSrgb, vec3f(0.015)), vec3f(2.2)) * (1.12 + mossNrmSample.b * 0.58) * mossCavity;
          let mLum = dot(mossAlbScan, vec3f(0.2126, 0.7152, 0.0722));
          mossAlbLin = mix(vec3f(mLum), mossAlbScan * vec3f(0.82, 1.16, 0.54), 0.78) * 0.86;
        }

        let strataCoord = worldPos.y * strataFreq + (worldPos.x + worldPos.z) * 0.5 * strataTilt + gMacro * 0.55;
        let strataBand = sin(strataCoord * 6.2832) * 0.07;
        rockAlbVar *= (1.0 + strataBand);
        let veinField = abs(fbm3f(pSeed * 2.9) - 0.5);
        let veinMask = smoothstep(0.04, 0.008, veinField) * 0.45;
        rockAlbVar = mix(rockAlbVar, veinCol, veinMask);

        let h01 = clamp(uv.y, 0.0, 1.0);
        ao = 0.32 + 0.68 * pow(h01, 0.58);
        let microAO = mix(1.0, 0.78 + scanCavity * 0.36, select(0.0, 1.0, useScans));
        rockAlbVar *= (0.62 + ao * 0.38) * microAO;

        let lichCluster = fbm3f(worldPos * 2.3 + vec3f(seedF * 6.0, 1.7, 4.0));
        let lichThallus = vnoise3f(worldPos * 14.0 + vec3f(3.1, 2.5, seedF * 4.0));
        let lichField = lichCluster * 0.76 + lichThallus * 0.24;
        let lichFill = smoothstep(0.66, 0.71, lichField);
        let lichRim = smoothstep(0.62, 0.66, lichField) * (1.0 - lichFill);
        let lichUp = smoothstep(-0.15, 0.45, smoothN.y);
        let lichAmt = clamp(uBiomeEnv.envWeather.y * lichAff, 0.0, 1.0);
        rockAlbVar *= 1.0 - lichRim * lichAmt * lichUp * 0.45;
        rockAlbVar = mix(rockAlbVar, lichCol * (0.85 + lichThallus * 0.32) * tone, clamp(lichFill * lichAmt * lichUp * 0.82, 0.0, 0.85));

        let mossPatchNoise = fbm3f(worldPos * 1.75 + vec3f(1.1, 3.7, 2.5));
        let northShade = 0.76 + clamp(-smoothN.z, 0.0, 1.0) * 0.38;
        let cavityDrive = (1.0 - ao) * 0.55 + (1.0 - rockHeight) * 0.16 + 0.16;
        let mossPriority = mossPatchNoise * 0.8 + cavityDrive;
        let mossSlope = smoothstep(0.18, 0.66, smoothN.y);
        let mossCover = clamp(mossAff * uBiomeEnv.envWeather.x, 0.0, 1.2);
        let mossThreshold = 1.3 - mossCover * 0.75;
        let mossGate = mossSlope * northShade * smoothstep(0.0, 0.15, mossCover);
        let mossFill = smoothstep(mossThreshold, mossThreshold + 0.12, mossPriority);
        mossWeight = clamp(mossFill * mossGate, 0.0, 0.95);
        rockAlbVar = mix(rockAlbVar, mossAlbLin * (0.86 + gMacro * 0.26), mossWeight);

        let snowMask = smoothstep(0.52, 0.86, smoothN.y) * clamp(uBiomeEnv.envWeather.w, 0.0, 1.0) * smoothstep(0.32, 0.68, mossPatchNoise + 0.2);
        rockAlbVar = mix(rockAlbVar, vec3f(0.88, 0.91, 0.96), clamp(snowMask, 0.0, 0.92));
      }

      let waterLevel = uBiomeEnv.shadeTintAndWater.w;
      let hasWater = step(-900.0, waterLevel);
      let shoreWet = smoothstep(0.55, -0.06, worldPos.y - waterLevel) * hasWater;
      let effWet = max(clamp(uBiomeEnv.envWeather.z, 0.0, 1.0), shoreWet);
      effRough = mix(effRough, 0.16, effWet);

      let ndlWrap = clamp((dot(nRock, sunDir) + 0.12) / 1.12, 0.0, 1.0);
      let viewDir = safeNormalize(camPos - worldPos, vec3f(0.0, 0.0, 1.0));
      let halfVec = safeNormalize(sunDir + viewDir, nRock);
      let specPow = select(mix(64.0, 18.0, effRough), mix(120.0, 14.0, effRough), uvMapped);
      let glintMask = smoothstep(0.86, 0.98, gGrain) * (1.0 - mossWeight);
      let baseSpec = select(glintMask * 0.12, mix(0.28, 0.04, effRough) * (1.0 - mossWeight), uvMapped);
      let specAmt = pow(max(dot(nRock, halfVec), 0.0), specPow) * (effWet * 0.42 + baseSpec) * select(microFade, 1.0, uvMapped);

      let sunLeft = sampleBiomeSunShadow(worldPos, nRock, biomeFlags);
      let sunTintCol = uBiomeEnv.sunTintAndPad.xyz;
      let shadeTintCol = uBiomeEnv.shadeTintAndWater.xyz;
      let direct = sunTintCol * (ndlWrap * sunLeft);
      let hemiSky = shadeTintCol * (0.74 + nRock.y * 0.36);
      let groundBounce = vec3f(0.24, 0.25, 0.16) * (sunTintCol * 0.36 + shadeTintCol * 0.64) * clamp(0.62 - nRock.y * 0.65, 0.0, 1.0) * 0.72;
      let wetDarken = 1.0 - effWet * 0.38 * (1.0 - mossWeight * 0.68);
      var linear = rockAlbVar * wetDarken * (direct + (hemiSky + groundBounce) * ao) + sunTintCol * (specAmt * sunLeft);
      linear = applyBiomeAir(linear, worldPos, camPos, biomeFlags);
      outRgb = toneMapOut(linear, linearOut);
    } else {
      let triScale = 0.22;
      let wAbs = pow(abs(smoothN), vec3f(4.0));
      let wTri = wAbs / max(wAbs.x + wAbs.y + wAbs.z, 1e-5);
      let sX = textureSampleGrad(rockDetailTex, rockSampler, worldPos.zy * triScale, dPdx.zy * triScale, dPdy.zy * triScale);
      let sY = textureSampleGrad(rockDetailTex, rockSampler, worldPos.xz * triScale, dPdx.xz * triScale, dPdy.xz * triScale);
      let sZ = textureSampleGrad(rockDetailTex, rockSampler, worldPos.xy * triScale, dPdx.xy * triScale, dPdy.xy * triScale);
      let rockTex = sX * wTri.x + sY * wTri.y + sZ * wTri.z;
      let uvDetail = textureSampleGrad(rockDetailTex, rockSampler, uv * 2.0, dUvDx * 2.0, dUvDy * 2.0);

      let strata = 0.5 + 0.5 * sin(worldPos.y * 2.4 + rockTex.r * 3.2);
      let granite = mix(vec3f(0.24, 0.23, 0.22), vec3f(0.42, 0.39, 0.35), rockTex.r * 0.72 + uvDetail.g * 0.28);
      let stratified = mix(granite * 0.76, granite * 1.12, strata);
      let mossMask = smoothstep(0.58, 0.86, smoothN.y) * smoothstep(0.32, 0.72, rockTex.g);
      let mossColor = vec3f(0.15, 0.24, 0.10);
      let albedo = mix(stratified, mossColor, mossMask * 0.65);

      let detailBump = (rockTex.b - 0.5) * 0.22;
      let litN = safeNormalize(smoothN + vec3f(detailBump, detailBump * 0.35, -detailBump), smoothN);
      let sunDiff = max(dot(litN, sunDir), 0.0);
      let viewDir = safeNormalize(camPos - worldPos, vec3f(0.0, 0.0, 1.0));
      let halfVec = safeNormalize(sunDir + viewDir, litN);
      let spec = pow(max(dot(litN, halfVec), 0.0), 32.0) * 0.10 * (1.0 - mossMask);

      let skyAmb = mix(vec3f(0.16, 0.17, 0.19), vec3f(0.34, 0.44, 0.58), litN.y * 0.5 + 0.5);
      let cavity = 0.65 + 0.35 * rockTex.a;
      let sunTint = vec3f(1.22, 1.08, 0.90) * uFrame.sunDirAndIntensity.w;
      var linear = albedo * (skyAmb * 0.85 * cavity + sunTint * sunDiff) + vec3f(spec) * sunTint;

      let camDist = length(camPos - worldPos);
      let fogT = 1.0 - exp(-camDist * uFrame.skyColorAndFog.w);
      linear = mix(linear, uFrame.skyColorAndFog.xyz, clamp(fogT, 0.0, 0.75));
      outRgb = toneMapOut(linear, linearOut);
    }
  }

  var out: ResolveOut;
  out.color = vec4f(outRgb, 1.0);
  ${writeDepthField}
  return out;
}
`;
}

export const RESOLVE_VISBUFFER_WGSL = buildResolveWgsl(false);
export const RESOLVE_VISBUFFER_OFFSCREEN_WGSL = buildResolveWgsl(true);
