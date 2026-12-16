import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import * as THREE from "three/webgpu";
import {
  BONE_UNSKINNED,
  BONE_TRANSFORM_BYTES,
  BVH_TRAVERSE_WGSL,
  CLAMP_DRAW_ARGS_WGSL,
  CLEAR_QUEUE_WGSL,
  CLUSTER_DESC_BYTES,
  CLUSTER_FLAG_VOXEL,
  ClusterRenderer,
  CMESH_MAGIC,
  CMESH_VERSION,
  FLAG_HAS_BONES,
  FLAG_HAS_VOXELS,
  HIZ_BUILD_MIP0_WGSL,
  HIZ_DOWNSAMPLE_WGSL,
  HW_VISBUFFER_WGSL,
  INSTANCE_CULL_WGSL,
  INSTANCE_GPU_DESC_BYTES,
  INSTANCE_RETRY_WGSL,
  MAX_CLUSTER_TRIANGLES,
  MAX_CLUSTER_VERTICES,
  PACKED_VERTEX_BYTES,
  RESET_FRAME_WGSL,
  RESOLVE_VISBUFFER_OFFSCREEN_WGSL,
  RESOLVE_VISBUFFER_WGSL,
  RETRY_CLUSTERS_WGSL,
  SHADOW_DEPTH_WGSL,
  SHADOW_VOXEL_DEPTH_WGSL,
  SW_RASTER_WGSL,
  TREE_ARCHETYPE_ASSET_FILES,
  TREE_CROWN_REF_ASPECTS,
  VOXEL_BRICK_BYTES,
  VOXEL_HW_VISBUFFER_WGSL,
  VOXEL_RASTER_WGSL,
  acquireDefaultRockCmesh,
  acquireRockArchetypeCmeshes,
  acquireTreeArchetypeCmeshes,
  buildProceduralCmesh,
  buildProceduralFoliageCmesh,
  buildProceduralRockArchetypeCmeshes,
  buildProceduralTreeArchetypeCmeshes,
  buildProceduralUnitRockCmesh,
  canRouteClusterSw,
  captureClusterCamera,
  captureClusterOrthoCamera,
  composeTrsColMajor,
  computeAnalyticBarycentrics,
  computeHiZMipLevels,
  dequantizePos21,
  downsampleHiZMinCpu,
  encodeBvhLeafRef,
  evalOrthoTexelError,
  evalSggxMicroflakeSheenCpu,
  evalSggxNdfCpu,
  evalSggxProjectedAreaCpu,
  evaluateBoneTransformedSphere,
  computeOccupiedBrickBoundsCpu,
  evaluateCutCpuBruteforce,
  evaluateCutCpuBvh4,
  evaluateOrthoCutCpuBvh4,
  expandClusterAssemblies,
  extractCoarsestCmeshGeometry,
  extractWebGpuFrustumPlanes,
  float32ToHalfBits,
  floatDepthToSortableU32,
  halfBitsToFloat32,
  invertMat4ColMajor,
  isClusterBackfaceCulled,
  isSphereOccludedHiZCpu,
  multiplyMat4ColMajor,
  packClusterInstances,
  packClusterInstancesGpu,
  packOctNormal,
  packOctNormal8,
  packPos21Bits,
  packPrimFlagsAndBone,
  packRgba8,
  packTreeBoneTransforms,
  packUvF16,
  packVisId32,
  parseCmesh,
  projectSphereScreenBoundsExact,
  quantizePos21,
  quatRotateVec3,
  rasterizeTriangleSwCpu,
  raycastVoxelBrickDdaCpu,
  sortableU32ToFloatDepth,
  sphereInFrustum,
  unpackOctNormal,
  unpackOctNormal8,
  unpackPos21Bits,
  unpackPrimFlagsAndBone,
  unpackRgba8,
  unpackUvF16,
  unpackVisId32,
  unpackVoxelBrick,
  type CpuCutCamera,
  type ParsedCmesh,
  type SkeletonWindStateLike,
  type TreeBoneRigLike,
} from "../src/index.ts";
import {
  evalSggxMicroflakeSheen as treesEvalSggxMicroflakeSheen,
  evalSggxNdf as treesEvalSggxNdf,
  evalSggxProjectedArea as treesEvalSggxProjectedArea,
} from "../../trees/src/sggx.ts";

function checkCutWatertightTs(cmesh: ParsedCmesh, activeClusters: readonly number[]): number {
  const cDv = new DataView(cmesh.clusterBytes.buffer, cmesh.clusterBytes.byteOffset, cmesh.clusterBytes.byteLength);
  const vDv = new DataView(cmesh.vertexBytes.buffer, cmesh.vertexBytes.byteOffset, cmesh.vertexBytes.byteLength);
  const idx = cmesh.indexBytes;
  const edgeBalance = new Map<string, number>();

  for (const cid of activeClusters) {
    const base = cid * CLUSTER_DESC_BYTES;
    const vOff = cDv.getUint32(base + 56, true);
    const tOff = cDv.getUint32(base + 60, true);
    const counts = cDv.getUint32(base + 68, true);
    const triCount = (counts >>> 8) & 0xff;

    for (let t = 0; t < triCount; t++) {
      const q: [number, number, number][] = [];
      for (let k = 0; k < 3; k++) {
        const lid = idx[tOff + t * 3 + k];
        const vb = (vOff + lid) * PACKED_VERTEX_BYTES;
        const pos0 = vDv.getUint32(vb, true);
        const pos1 = vDv.getUint32(vb + 4, true);
        q.push(unpackPos21Bits(pos0, pos1).q);
      }
      const pairs: [[number, number, number], [number, number, number]][] = [
        [q[0], q[1]],
        [q[1], q[2]],
        [q[2], q[0]],
      ];
      for (const [a, b] of pairs) {
        const cmp = a[0] !== b[0] ? a[0] - b[0] : a[1] !== b[1] ? a[1] - b[1] : a[2] - b[2];
        assert.notEqual(cmp, 0, "degenerate zero-length edge in active cut");
        const key = cmp < 0
          ? `${a[0]},${a[1]},${a[2]}:${b[0]},${b[1]},${b[2]}`
          : `${b[0]},${b[1]},${b[2]}:${a[0]},${a[1]},${a[2]}`;
        edgeBalance.set(key, (edgeBalance.get(key) ?? 0) + (cmp < 0 ? 1 : -1));
      }
    }
  }

  let unmatched = 0;
  for (const bal of edgeBalance.values()) {
    if (bal !== 0) unmatched++;
  }
  return unmatched;
}

describe("webgpu-clusters binary format & bit packing parity", () => {
  it("round-trips 21-bit quantized positions, octahedral normals, float16 UVs, and visId32", () => {
    const aabbMin: [number, number, number] = [-100, -40, -80];
    const extent = 200;
    for (const p of [
      [-100, -40, -80],
      [100, 160, 120],
      [12.345, -7.89, 54.321],
    ] as const) {
      const q = quantizePos21(p[0], p[1], p[2], aabbMin, extent);
      for (const signNeg of [false, true]) {
        const [p0, p1] = packPos21Bits(q[0], q[1], q[2], signNeg);
        const dec = unpackPos21Bits(p0, p1);
        assert.deepEqual(dec.q, q);
        assert.equal(dec.tangentSignNeg, signNeg);
      }
      const dp = dequantizePos21(q[0], q[1], q[2], aabbMin, extent);
      for (let k = 0; k < 3; k++) {
        assert.ok(Math.abs(dp[k] - p[k]) < 0.0002, `axis ${k}: ${dp[k]} vs ${p[k]}`);
      }
    }

    for (const n of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
      [-0.57735, -0.57735, -0.57735],
      [0.3, 0.7, -0.648],
    ]) {
      const len = Math.hypot(n[0], n[1], n[2]);
      const u = [n[0] / len, n[1] / len, n[2] / len];
      const dec = unpackOctNormal(packOctNormal(u[0], u[1], u[2]));
      const dot = u[0] * dec[0] + u[1] * dec[1] + u[2] * dec[2];
      assert.ok(dot > 0.9999, `oct normal dot ${dot}`);
    }

    for (const [u, v] of [[0, 0], [1, 1], [-2.5, 3.25], [0.125, 0.875], [0.99999, 1.9999], [3.9999, 7.9999]]) {
      const [du, dv] = unpackUvF16(packUvF16(u, v));
      assert.ok(Math.abs(du - u) < 2e-3 && Math.abs(dv - v) < 2e-3, `f16 round-trip [${u},${v}] -> [${du},${dv}]`);
    }
    assert.ok(Number.isNaN(halfBitsToFloat32(float32ToHalfBits(Number.NaN))));
    assert.equal(halfBitsToFloat32(float32ToHalfBits(Infinity)), Infinity);
    assert.equal(halfBitsToFloat32(float32ToHalfBits(-Infinity)), -Infinity);
    assert.equal(halfBitsToFloat32(float32ToHalfBits(65520)), Infinity);

    assert.equal(unpackVisId32(0), null);
    for (const [slot, tri] of [[0, 0], [0, 123], [123456, 77], [30_000_000, 123]]) {
      const packed = packVisId32(slot, tri);
      assert.notEqual(packed, 0);
      assert.deepEqual(unpackVisId32(packed), { visibleClusterSlot: slot, triIdx: tri });
    }
  });

  it("rejects malformed or truncated .cmesh buffers", () => {
    assert.throws(() => parseCmesh(new Uint8Array(16)), /too small/);
    const badMagic = new Uint8Array(64);
    assert.throws(() => parseCmesh(badMagic), /invalid cmesh magic/);
    const badVer = new Uint8Array(64);
    const dv = new DataView(badVer.buffer);
    dv.setUint32(0, CMESH_MAGIC, true);
    dv.setUint32(4, 99, true);
    assert.throws(() => parseCmesh(badVer), /unsupported cmesh version/);

    // Reject unaligned indexByteCount and non-finite extentScale
    const good = buildProceduralCmesh(5.0, 42);
    const badIdxAlign = good.slice();
    new DataView(badIdxAlign.buffer).setUint32(0x1c, 7, true);
    assert.throws(() => parseCmesh(badIdxAlign), /4-byte aligned/);

    const badExtent = good.slice();
    new DataView(badExtent.buffer).setFloat32(0x2c, Number.NaN, true);
    assert.throws(() => parseCmesh(badExtent), /non-finite bounds/);

    // Reject header-overlapping section offsets, OOB/cyclic BVH4 refs, and OOB cluster offsets/indices
    const parsedGood = parseCmesh(good);
    const [bvhOff, clusterOff, , indexOff] = parsedGood.header.sectionOffsets;

    const badHeaderOverlap = good.slice();
    new DataView(badHeaderOverlap.buffer).setUint32(0x30, 0, true);
    assert.throws(() => parseCmesh(badHeaderOverlap), /overlaps 64-byte header/);

    const badBvhOob = good.slice();
    new DataView(badBvhOob.buffer).setUint32(bvhOff + 96, 999_999, true);
    assert.throws(() => parseCmesh(badBvhOob), /child index .* out of range/);

    const badBvhCycle = good.slice();
    new DataView(badBvhCycle.buffer).setUint32(bvhOff + 96, 0, true);
    assert.throws(() => parseCmesh(badBvhCycle), /contains a cycle/);

    const badLeafOob = good.slice();
    new DataView(badLeafOob.buffer).setUint32(bvhOff + 96, encodeBvhLeafRef(999_999, 5), true);
    assert.throws(() => parseCmesh(badLeafOob), /leaf slice .* out of range/);

    const badVertOff = good.slice();
    new DataView(badVertOff.buffer).setUint32(clusterOff + 56, 999_999, true);
    assert.throws(() => parseCmesh(badVertOff), /vertex range .* exceeds/);

    const badTriOff = good.slice();
    new DataView(badTriOff.buffer).setUint32(clusterOff + 60, 999_999, true);
    assert.throws(() => parseCmesh(badTriOff), /index range .* exceeds/);

    const badLocalIdx = good.slice();
    badLocalIdx[indexOff] = 250;
    assert.throws(() => parseCmesh(badLocalIdx), /local index .* out of range/);

    const badMonoErr = good.slice();
    new DataView(badMonoErr.buffer).setFloat32(clusterOff + 48, 10.0, true);
    new DataView(badMonoErr.buffer).setFloat32(clusterOff + 52, 5.0, true);
    assert.throws(() => parseCmesh(badMonoErr), /invalid error bounds/);
  });

  it("builds and parses pure-TS procedural .cmesh with valid bounds and zero cracks", () => {
    const raw = buildProceduralCmesh(5.0, 42);
    assert.equal(raw.byteLength % 16, 0);
    const parsed = parseCmesh(raw);
    assert.equal(parsed.header.magic, CMESH_MAGIC);
    assert.equal(parsed.header.version, CMESH_VERSION);
    assert.equal(parsed.dagLevelCount, 3);
    assert.ok(parsed.header.clusterCount === 31);

    for (const dist of [4, 25, 200]) {
      const cam: CpuCutCamera = {
        mode: "perspective",
        camPos: [0, 5, dist],
        zNear: 0.1,
        projScale: 1000,
        tau: 1.0,
      };
      const brute = evaluateCutCpuBruteforce(parsed, cam);
      const bvh = evaluateCutCpuBvh4(parsed, cam);
      assert.deepEqual(bvh, brute);
      assert.ok(bvh.length > 0);
      assert.equal(checkCutWatertightTs(parsed, bvh), 0);
    }
  });

  it("parses Rust-baked lab/assets/cliff.cmesh and passes 40 random CPU BVH4 crack-free cuts", () => {
    const cliffPath = resolve(import.meta.dirname, "../lab/assets/cliff.cmesh");
    const buf = readFileSync(cliffPath);
    const parsed = parseCmesh(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));

    assert.equal(parsed.header.magic, CMESH_MAGIC);
    assert.equal(parsed.header.version, CMESH_VERSION);
    assert.ok(parsed.dagLevelCount >= 8, `expected deep DAG, got ${parsed.dagLevelCount}`);
    assert.ok(parsed.sourceTriangleCount >= 90_000, `expected high-poly cliff, got ${parsed.sourceTriangleCount}`);
    assert.ok(parsed.header.maxBvhDepth <= 16);

    // Validate cluster limits
    const cDv = new DataView(parsed.clusterBytes.buffer, parsed.clusterBytes.byteOffset, parsed.clusterBytes.byteLength);
    for (let i = 0; i < parsed.header.clusterCount; i++) {
      const counts = cDv.getUint32(i * CLUSTER_DESC_BYTES + 68, true);
      const vc = counts & 0xff;
      const tc = (counts >>> 8) & 0xff;
      assert.ok(vc > 0 && vc <= MAX_CLUSTER_VERTICES, `cluster ${i} vc=${vc}`);
      assert.ok(tc > 0 && tc <= MAX_CLUSTER_TRIANGLES, `cluster ${i} tc=${tc}`);
    }

    // Deterministic xorshift32 for 30 perspective + 10 orthographic cuts (including non-uniform scales)
    let state = 0x13579bdf;
    const rand = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967295;
    };

    const levelsSeen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const isOrtho = i >= 30;
      const scale: [number, number, number] = i % 3 === 0
        ? [0.7 + rand() * 1.8, 0.7 + rand() * 1.8, 0.7 + rand() * 1.8]
        : [1, 1, 1];
      const cam: CpuCutCamera = isOrtho
        ? {
            mode: "orthographic",
            camPos: [0, 0, 0],
            zNear: 0.1,
            projScale: 1000,
            worldPerTexel: Math.pow(10, -2.5 + rand() * 2.8) * 0.5,
            tau: 0.5 + rand() * 3.0,
            scale,
          }
        : {
            mode: "perspective",
            camPos: [
              (rand() - 0.5) * 2 * (8 + rand() * 240),
              2 + (rand() - 0.3) * 80,
              (rand() - 0.5) * 2 * (8 + rand() * 240),
            ],
            zNear: 0.1,
            projScale: 400 + rand() * 1400,
            tau: 0.5 + rand() * 4.5,
            worldOffset: [(rand() - 0.5) * 40, 0, (rand() - 0.5) * 40],
            scale,
          };

      const brute = evaluateCutCpuBruteforce(parsed, cam);
      const bvh = evaluateCutCpuBvh4(parsed, cam);
      assert.deepEqual(bvh, brute, `cut ${i}: BVH4 cut != brute-force cut`);
      assert.ok(bvh.length > 0, `cut ${i}: empty cut`);
      assert.equal(checkCutWatertightTs(parsed, bvh), 0, `cut ${i}: crack detected in TS parser!`);
      for (const cid of bvh) {
        levelsSeen.add(cDv.getUint32(cid * CLUSTER_DESC_BYTES + 72, true) & 0xff);
      }
    }
    assert.ok(levelsSeen.size >= 6, `expected >= 6 DAG levels exercised, saw ${levelsSeen.size}`);
  });
});

describe("webgpu-clusters frustum, cone culling, analytic derivatives, and Hi-Z parity", () => {
  it("extracts exact WebGPU reversed-Z frustum planes from THREE.PerspectiveCamera", () => {
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 200);
    cam.coordinateSystem = THREE.WebGPUCoordinateSystem;
    (cam as unknown as { _reversedDepth: boolean })._reversedDepth = true;
    cam.position.set(0, 5, 20);
    cam.lookAt(0, 5, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const planes = extractWebGpuFrustumPlanes(vp.elements);

    assert.equal(sphereInFrustum(planes, 0, 5, 0, 1.0), true, "center ahead of camera is visible");
    assert.equal(sphereInFrustum(planes, 0, 5, 25, 1.0), false, "behind camera is culled");
    assert.equal(sphereInFrustum(planes, 0, 5, -250, 2.0), false, "beyond far plane is culled");
    assert.equal(sphereInFrustum(planes, 150, 5, 0, 2.0), false, "far outside right plane is culled");
    assert.equal(sphereInFrustum(planes, 0, 5, 19.8, 0.5), true, "sphere straddling near plane is kept");
  });

  it("respects backface cone culling and disables it under strong non-uniform scale or mirror", () => {
    // Cluster facing +Z (axis = (0, 0, 127), cutoff = 0 => half-angle 0)
    const packedCone = (0 | (0 << 8) | (127 << 16) | (0 << 24)) >>> 0;
    const id3: [number, number, number, number, number, number, number, number, number] = [
      1, 0, 0, 0, 1, 0, 0, 0, 1,
    ];
    // Camera at +Z looking toward origin -> front-facing (not culled)
    assert.equal(isClusterBackfaceCulled(packedCone, [0, 0, 0], 1.0, id3, true, [0, 0, 10]), false);
    // Camera at -Z behind cluster -> back-facing (culled)
    assert.equal(isClusterBackfaceCulled(packedCone, [0, 0, 0], 1.0, id3, true, [0, 0, -10]), true);
    // Disabled via non-uniform scale guard -> never culled
    assert.equal(isClusterBackfaceCulled(packedCone, [0, 0, 0], 1.0, id3, false, [0, 0, -10]), false);

    // packClusterInstances sets coneCullAllowed = 0 when maxScale / minScale > 1.5 or det < 0
    const packed = packClusterInstances([
      { x: 0, y: 0, z: 0, scale: [1, 1.2, 1] },
      { x: 0, y: 0, z: 0, scale: [1, 2.5, 1] },
      { x: 0, y: 0, z: 0, scale: [-1, 1, 1] },
    ]);
    assert.equal(packed[0 * 16 + 14], 1, "mild non-uniform scale <= 1.5 allows cone cull");
    assert.equal(packed[1 * 16 + 14], 0, "strong non-uniform scale > 1.5 disables cone cull");
    assert.equal(packed[2 * 16 + 14], 0, "negative determinant mirror disables cone cull");

    // Regression: mild non-uniform scale [1, 1.45, 1] (allowed since 1.45 <= 1.5) must NOT falsely
    // backface-cull a front-facing sloped cluster (local normal (0, 1/sqrt2, 1/sqrt2)).
    const invS2 = Math.round(127 / Math.SQRT2);
    const slopedCone = (0 | (invS2 << 8) | (invS2 << 16) | (1 << 24)) >>> 0;
    const stretchMat: [number, number, number, number, number, number, number, number, number] = [
      1, 0, 0,
      0, 1.45, 0,
      0, 0, 1,
    ];
    // True world normal is normalize(0, 1/1.45, 1) = (0, 0.5676, 0.8233).
    // Camera at (0, -7.5, 6.6) has dot(cam, trueWorldNormal) = +1.18 > 0 (front-facing!).
    assert.equal(
      isClusterBackfaceCulled(slopedCone, [0, 0, 0], 0.5 * 1.45, stretchMat, true, [0, -7.5, 6.6]),
      false,
      "front-facing cluster under non-uniform scale [1, 1.45, 1] must not be falsely culled",
    );
    // Camera at (0, -7.5, -6.6) is strictly behind the sloped cluster -> must be culled.
    assert.equal(
      isClusterBackfaceCulled(slopedCone, [0, 0, 0], 0.5 * 1.45, stretchMat, true, [0, -7.5, -6.6]),
      true,
      "back-facing cluster under non-uniform scale [1, 1.45, 1] should be culled",
    );
  });

  it("computes analytic perspective-correct barycentric partial derivatives matching finite differences", () => {
    const cam = new THREE.PerspectiveCamera(50, 1280 / 960, 0.1, 500);
    cam.coordinateSystem = THREE.WebGPUCoordinateSystem;
    (cam as unknown as { _reversedDepth: boolean })._reversedDepth = true;
    cam.position.set(1.2, 2.4, 8.5);
    cam.lookAt(0, 1.0, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    // Strongly perspective-foreshortened tilted triangle
    const worldVerts = [
      new THREE.Vector3(-2.5, 0.2, 2.8),
      new THREE.Vector3(3.1, 0.7, -4.2),
      new THREE.Vector3(-0.4, 4.1, -1.5),
    ];
    const clips = worldVerts.map((v) => {
      const c = new THREE.Vector4(v.x, v.y, v.z, 1).applyMatrix4(vp);
      return [c.x, c.y, c.z, c.w] as const;
    });
    const uvs: [number, number][] = [[0.1, 0.2], [2.4, 0.5], [0.9, 3.1]];

    const W = 1280;
    const H = 960;
    // Project triangle centroid to find an interior pixel
    const cx = (clips[0][0] / clips[0][3] + clips[1][0] / clips[1][3] + clips[2][0] / clips[2][3]) / 3;
    const cy = (clips[0][1] / clips[0][3] + clips[1][1] / clips[1][3] + clips[2][1] / clips[2][3]) / 3;
    const px = ((cx + 1) * 0.5) * W;
    const py = ((1 - cy) * 0.5) * H;

    const analytic = computeAnalyticBarycentrics(clips[0], clips[1], clips[2], px, py, W, H);
    assert.equal(analytic.valid, true);
    assert.ok(Math.abs(analytic.lambda[0] + analytic.lambda[1] + analytic.lambda[2] - 1) < 1e-6);

    const eps = 1e-3;
    const bxP = computeAnalyticBarycentrics(clips[0], clips[1], clips[2], px + eps, py, W, H);
    const bxM = computeAnalyticBarycentrics(clips[0], clips[1], clips[2], px - eps, py, W, H);
    const byP = computeAnalyticBarycentrics(clips[0], clips[1], clips[2], px, py + eps, W, H);
    const byM = computeAnalyticBarycentrics(clips[0], clips[1], clips[2], px, py - eps, W, H);

    for (let i = 0; i < 3; i++) {
      const fdX = (bxP.lambda[i] - bxM.lambda[i]) / (2 * eps);
      const fdY = (byP.lambda[i] - byM.lambda[i]) / (2 * eps);
      assert.ok(Math.abs(analytic.dLambdaDx[i] - fdX) < 1e-6, `dLambdaDx[${i}]: ${analytic.dLambdaDx[i]} vs ${fdX}`);
      assert.ok(Math.abs(analytic.dLambdaDy[i] - fdY) < 1e-6, `dLambdaDy[${i}]: ${analytic.dLambdaDy[i]} vs ${fdY}`);
    }

    const evalUv = (b: typeof analytic) => [
      b.lambda[0] * uvs[0][0] + b.lambda[1] * uvs[1][0] + b.lambda[2] * uvs[2][0],
      b.lambda[0] * uvs[0][1] + b.lambda[1] * uvs[1][1] + b.lambda[2] * uvs[2][1],
    ];
    const dUvDxAnalytic = [
      analytic.dLambdaDx[0] * uvs[0][0] + analytic.dLambdaDx[1] * uvs[1][0] + analytic.dLambdaDx[2] * uvs[2][0],
      analytic.dLambdaDx[0] * uvs[0][1] + analytic.dLambdaDx[1] * uvs[1][1] + analytic.dLambdaDx[2] * uvs[2][1],
    ];
    const uvXP = evalUv(bxP);
    const uvXM = evalUv(bxM);
    assert.ok(Math.abs(dUvDxAnalytic[0] - (uvXP[0] - uvXM[0]) / (2 * eps)) < 1e-5);
    assert.ok(Math.abs(dUvDxAnalytic[1] - (uvXP[1] - uvXM[1]) / (2 * eps)) < 1e-5);

    // Degenerate zero-area triangle fallback stays finite
    const deg = computeAnalyticBarycentrics(clips[0], clips[0], clips[0], px, py, W, H);
    assert.equal(deg.valid, false);
    assert.ok(deg.lambda.every((v) => Number.isFinite(v)));

    // Regression: triangle crossing the camera eye plane (c0.w == 0.0) and behind eye plane (c0.w < 0)
    // must evaluate exact barycentrics and finite-difference-matching derivatives with zero NaN/singularity!
    for (const w0 of [0.0, 1e-7, -1.5]) {
      const c0: readonly [number, number, number, number] = [0.3, 2.1, 0.1, w0];
      const c1: readonly [number, number, number, number] = [-2.4, -1.7, 0.1, 2.5];
      const c2: readonly [number, number, number, number] = [2.2, -2.3, 0.1, 1.8];
      const testPx = 610;
      const testPy = 440;
      const b = computeAnalyticBarycentrics(c0, c1, c2, testPx, testPy, W, H);
      assert.equal(b.valid, true, `expected valid barycentrics at w0=${w0}`);
      assert.ok(Math.abs(b.lambda[0] + b.lambda[1] + b.lambda[2] - 1) < 1e-12);
      const bxp = computeAnalyticBarycentrics(c0, c1, c2, testPx + eps, testPy, W, H);
      const bxm = computeAnalyticBarycentrics(c0, c1, c2, testPx - eps, testPy, W, H);
      const byp = computeAnalyticBarycentrics(c0, c1, c2, testPx, testPy + eps, W, H);
      const bym = computeAnalyticBarycentrics(c0, c1, c2, testPx, testPy - eps, W, H);
      for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(b.dLambdaDx[i] - (bxp.lambda[i] - bxm.lambda[i]) / (2 * eps)) < 1e-7);
        assert.ok(Math.abs(b.dLambdaDy[i] - (byp.lambda[i] - bym.lambda[i]) / (2 * eps)) < 1e-7);
      }
    }
  });

  it("maintains strict monotonicity for reversed-Z float-to-u32 bitcast and odd-extent Hi-Z min", () => {
    const depths = [0, 1e-7, 1e-4, 0.001, 0.05, 0.25, 0.5, 0.999, 1.0];
    let prev = -1;
    for (const d of depths) {
      const bits = floatDepthToSortableU32(d);
      assert.ok(bits > prev, `expected strict increase for ${d}: ${bits} <= ${prev}`);
      assert.ok(Math.abs(sortableU32ToFloatDepth(bits) - d) < 1e-7);
      prev = bits;
    }

    // Odd-extent 5x3 base mip: trailing pixel at (4, 2) must fold into mip 1 (1, 0)
    const levels = computeHiZMipLevels(5, 3);
    const total = levels.reduce((s, l) => s + l.width * l.height, 0);
    const buf = new Float32Array(total).fill(0.9);
    buf[2 * 5 + 4] = 0.12; // far background gap on odd trailing corner
    downsampleHiZMinCpu(buf, levels);
    assert.ok(Math.abs(buf[levels[1].offset + 0 * levels[1].width + 1] - 0.12) < 1e-6);
    assert.ok(Math.abs(buf[levels[levels.length - 1].offset] - 0.12) < 1e-6);
  });

  it("keeps WGSL shaders free of implicit derivatives and within universal <= 8 storage buffer limits", () => {
    const resolveCodeOnly = RESOLVE_VISBUFFER_WGSL.replace(/\/\/[^\n]*/g, "");
    assert.equal(/\b(dpdx|dpdy|fwidth|textureSample)\s*\(/.test(resolveCodeOnly), false);
    assert.match(resolveCodeOnly, /\btextureSampleGrad\s*\(/);
    assert.match(resolveCodeOnly, /@builtin\(frag_depth\)/);
    // Ensure singularity-free homogeneous resolve (no division by clip c.w)
    assert.equal(/1\.0\s*\/\s*c[012]\.w/.test(resolveCodeOnly), false);
    // Ensure local-space exact backface cone cull in BVH traversal
    assert.match(BVH_TRAVERSE_WGSL, /localCullSphere/);

    for (const [name, code] of [
      ["RESET_FRAME_WGSL", RESET_FRAME_WGSL],
      ["CLEAR_QUEUE_WGSL", CLEAR_QUEUE_WGSL],
      ["INSTANCE_CULL_WGSL", INSTANCE_CULL_WGSL],
      ["INSTANCE_RETRY_WGSL", INSTANCE_RETRY_WGSL],
      ["BVH_TRAVERSE_WGSL", BVH_TRAVERSE_WGSL],
      ["RETRY_CLUSTERS_WGSL", RETRY_CLUSTERS_WGSL],
      ["CLAMP_DRAW_ARGS_WGSL", CLAMP_DRAW_ARGS_WGSL],
      ["HW_VISBUFFER_WGSL", HW_VISBUFFER_WGSL],
      ["SW_RASTER_WGSL", SW_RASTER_WGSL],
      ["HIZ_BUILD_MIP0_WGSL", HIZ_BUILD_MIP0_WGSL],
      ["HIZ_DOWNSAMPLE_WGSL", HIZ_DOWNSAMPLE_WGSL],
      ["RESOLVE_VISBUFFER_WGSL", RESOLVE_VISBUFFER_WGSL],
    ] as const) {
      const storageCount = (code.match(/var<storage,/g) ?? []).length;
      assert.ok(storageCount <= 8, `${name} uses ${storageCount} storage buffers (> universal 8 limit)`);
    }

    assert.match(SW_RASTER_WGSL, /^enable atomic_vec2u_min_max;/m);
    assert.match(SW_RASTER_WGSL, /\batomicStoreMax\s*\(/);
    assert.equal(/enable atomic_vec2u_min_max/.test(RESOLVE_VISBUFFER_WGSL), false);
    assert.equal(/enable atomic_vec2u_min_max/.test(HIZ_BUILD_MIP0_WGSL), false);
  });

  it("projects spheres via Mara-McGuire tangents and preserves conservative Hi-Z occlusion", () => {
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.25, 400);
    cam.coordinateSystem = THREE.WebGPUCoordinateSystem;
    (cam as unknown as { _reversedDepth: boolean })._reversedDepth = true;
    cam.position.set(0, 5, 30);
    cam.lookAt(0, 5, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    const p = cam.projectionMatrix.elements;
    const projParams: [number, number, number, number] = [p[0], p[5], p[10], p[14]];
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const W = 1280;
    const H = 720;

    // Centered sphere at z = 0 (dist 30, radius 2)
    const centered = projectSphereScreenBoundsExact([0, 5, 0], 2, cam.matrixWorldInverse.elements, projParams, cam.near, W, H);
    assert.equal(centered.offscreen, false);
    assert.equal(centered.crossesNear, false);
    assert.ok(centered.diamPx > 50 && centered.diamPx < 150);

    // Nearest point on sphere is (0, 5, 2) -> verify nearDepth matches THREE projection
    const nearClip = new THREE.Vector4(0, 5, 2, 1).applyMatrix4(vp);
    const expectedNearDepth = nearClip.z / nearClip.w;
    assert.ok(Math.abs(centered.nearDepth - expectedNearDepth) < 1e-5);

    // Off-center sphere: verify every point on sphere projects strictly inside [u0..u1] x [v0..v1]
    const offCenter: [number, number, number] = [7.5, 8.2, -5.0];
    const offR = 2.4;
    const offProj = projectSphereScreenBoundsExact(offCenter, offR, cam.matrixWorldInverse.elements, projParams, cam.near, W, H);
    assert.equal(offProj.offscreen, false);
    for (const [dx, dy, dz] of [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ]) {
      const pt = new THREE.Vector4(offCenter[0] + dx * offR, offCenter[1] + dy * offR, offCenter[2] + dz * offR, 1).applyMatrix4(vp);
      const u = (pt.x / pt.w) * 0.5 + 0.5;
      const v = 0.5 - (pt.y / pt.w) * 0.5;
      assert.ok(u >= offProj.u0 - 1e-4 && u <= offProj.u1 + 1e-4, `u=${u} outside [${offProj.u0}, ${offProj.u1}]`);
      assert.ok(v >= offProj.v0 - 1e-4 && v <= offProj.v1 + 1e-4, `v=${v} outside [${offProj.v0}, ${offProj.v1}]`);
    }

    // Near-plane crossing and behind-camera cases
    const crossing = projectSphereScreenBoundsExact([0, 5, 29.0], 2.0, cam.matrixWorldInverse.elements, projParams, cam.near, W, H);
    assert.equal(crossing.crossesNear, true);
    const behind = projectSphereScreenBoundsExact([0, 5, 40.0], 2.0, cam.matrixWorldInverse.elements, projParams, cam.near, W, H);
    assert.equal(behind.offscreen, true);

    // Odd-extent Hi-Z occlusion check (13x9 half-res):
    // Fill with wall at reversed-Z 0.6, punch one trailing odd-corner gap at (12, 8) with 0.05.
    const levels = computeHiZMipLevels(13, 9);
    const total = levels.reduce((s, l) => s + l.width * l.height, 0);
    const hiz = new Float32Array(total);
    hiz.fill(0.6, 0, 13 * 9);
    hiz[8 * 13 + 12] = 0.05;
    downsampleHiZMinCpu(hiz, levels);

    // Sphere strictly behind the wall on left half (u in [0.1, 0.3], v in [0.2, 0.4], nearDepth = 0.2 < 0.6) -> occluded
    assert.equal(
      isSphereOccludedHiZCpu(hiz, levels, { u0: 0.1, v0: 0.2, u1: 0.3, v1: 0.4, nearDepth: 0.2, diamPx: 40, crossesNear: false, offscreen: false }),
      true,
    );
    // Sphere in front of the wall (nearDepth = 0.7 > 0.6) -> NOT occluded
    assert.equal(
      isSphereOccludedHiZCpu(hiz, levels, { u0: 0.1, v0: 0.2, u1: 0.3, v1: 0.4, nearDepth: 0.7, diamPx: 40, crossesNear: false, offscreen: false }),
      false,
    );
    // Sphere overlapping the trailing odd-corner gap (u in [0.7, 0.99], v in [0.7, 0.99]) -> NOT occluded
    assert.equal(
      isSphereOccludedHiZCpu(hiz, levels, { u0: 0.7, v0: 0.7, u1: 0.99, v1: 0.99, nearDepth: 0.2, diamPx: 40, crossesNear: false, offscreen: false }),
      false,
    );

    // Tight 4x4 mip tap check on 64x64 Hi-Z with an opaque wall in [4..36] x [4..36] and sky (0.0) outside:
    // Old coarse 2x2 tap at mip=5 leaked into sky; <= 4x4 tap at mip=3 stays inside the wall and occludes!
    const wLevels = computeHiZMipLevels(64, 64);
    const wTotal = wLevels.reduce((s, l) => s + l.width * l.height, 0);
    const wHiz = new Float32Array(wTotal);
    for (let y = 4; y <= 36; y++) {
      for (let x = 4; x <= 36; x++) {
        wHiz[y * 64 + x] = 0.65;
      }
    }
    downsampleHiZMinCpu(wHiz, wLevels);
    assert.equal(
      isSphereOccludedHiZCpu(wHiz, wLevels, {
        u0: 8 / 64,
        v0: 8 / 64,
        u1: 31 / 64,
        v1: 31 / 64,
        nearDepth: 0.25,
        diamPx: 48,
        crossesNear: false,
        offscreen: false,
      }),
      true,
    );

    // Punch a single 1-texel sky pinhole at (18, 18) inside the wall -> conservative Hi-Z must NOT occlude
    wHiz.fill(0, 64 * 64);
    wHiz[18 * 64 + 18] = 0.0;
    downsampleHiZMinCpu(wHiz, wLevels);
    assert.equal(
      isSphereOccludedHiZCpu(wHiz, wLevels, {
        u0: 8 / 64,
        v0: 8 / 64,
        u1: 31 / 64,
        v1: 31 / 64,
        nearDepth: 0.25,
        diamPx: 48,
        crossesNear: false,
        offscreen: false,
      }),
      false,
    );
  });

  it("rasterizes adjacent triangles in SW with zero gaps/overlaps via strict top-left rule", () => {
    const W = 32;
    const H = 32;
    const visBuf = new Uint32Array(W * H);
    const depthBuf = new Uint32Array(W * H);

    // Quad covering pixel centers [4..20] x [4..20] split along diagonal into 2 shared-edge triangles (NDC CCW)
    const toNdc = (px: number, py: number, z: number): [number, number, number, number] => [
      (2 * px) / W - 1,
      1 - (2 * py) / H,
      z,
      1,
    ];
    const bl = toNdc(4, 20, 0.5);
    const br = toNdc(20, 20, 0.5);
    const tr = toNdc(20, 4, 0.5);
    const tl = toNdc(4, 4, 0.5);

    const w1 = rasterizeTriangleSwCpu(visBuf, depthBuf, W, H, bl, br, tr, 101);
    const w2 = rasterizeTriangleSwCpu(visBuf, depthBuf, W, H, bl, tr, tl, 102);

    // Exact 16x16 = 256 pixel centers covered: zero gaps AND zero double-writes along the shared diagonal!
    assert.equal(w1 + w2, 16 * 16, `expected exact 256 pixels across shared edge, got ${w1} + ${w2} = ${w1 + w2}`);
    for (let y = 4; y < 20; y++) {
      for (let x = 4; x < 20; x++) {
        assert.ok(visBuf[y * W + x] === 101 || visBuf[y * W + x] === 102, `gap at (${x},${y})`);
      }
    }

    // Backfacing triangle writes 0 pixels
    assert.equal(rasterizeTriangleSwCpu(visBuf, depthBuf, W, H, bl, tr, br, 999), 0);

    // Nearer reversed-Z triangle (z = 0.8 > 0.5) overwrites; farther triangle (z = 0.2 < 0.5) does not
    const nearA = toNdc(8, 12, 0.8);
    const nearB = toNdc(14, 12, 0.8);
    const nearC = toNdc(11, 7, 0.8);
    const farA = toNdc(8, 12, 0.2);
    const farB = toNdc(14, 12, 0.2);
    const farC = toNdc(11, 7, 0.2);
    assert.ok(rasterizeTriangleSwCpu(visBuf, depthBuf, W, H, nearA, nearB, nearC, 200) > 0);
    assert.equal(visBuf[10 * W + 11], 200);
    assert.equal(rasterizeTriangleSwCpu(visBuf, depthBuf, W, H, farA, farB, farC, 300), 0);
    assert.equal(visBuf[10 * W + 11], 200);
  });

  it("matches orthographic BVH4 DAG cut invariants and auto-flips plain-Z perspective cameras", () => {
    const parsed = buildProceduralUnitRockCmesh({ seed: 2 });
    const dv = new DataView(parsed.vertexBytes.buffer, parsed.vertexBytes.byteOffset, parsed.vertexBytes.byteLength);
    let minY = Infinity;
    let maxY = -Infinity;
    const vCount = Math.floor(parsed.vertexBytes.byteLength / PACKED_VERTEX_BYTES);
    assert.ok(vCount > 0);
    for (let v = 0; v < vCount; v++) {
      const { q } = unpackPos21Bits(dv.getUint32(v * PACKED_VERTEX_BYTES, true), dv.getUint32(v * PACKED_VERTEX_BYTES + 4, true));
      const p = dequantizePos21(q[0], q[1], q[2], parsed.header.aabbMin, parsed.header.extentScale);
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    assert.ok(minY >= -0.55 && minY <= -0.25 && maxY >= 0.85 && maxY <= 1.15, `unexpected unit-rock Y range [${minY}, ${maxY}]`);

    const ortho = new THREE.OrthographicCamera(-48, 48, 48, -48, 1, 190);
    ortho.coordinateSystem = THREE.WebGPUCoordinateSystem;
    ortho.position.set(20, 60, 20);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();
    ortho.updateProjectionMatrix();

    const snap = captureClusterOrthoCamera(ortho, 1536, 1536);
    assert.ok(Math.abs(snap.worldPerTexel - 96 / 1536) < 1e-4);

    const packedInst = packClusterInstances([
      { x: 0, y: 0, z: 0, scale: [4.2, 5.5, 4.0], yaw: 0.7 },
      { x: -12, y: 1.5, z: 8, scale: [3.1, 2.8, 3.1], yaw: -0.4 },
    ]);
    const bvhCut = evaluateOrthoCutCpuBvh4(parsed, packedInst, snap, 1.5);
    assert.ok(bvhCut.length > 0, "expected non-empty orthographic shadow cut");
    const cDv = new DataView(parsed.clusterBytes.buffer, parsed.clusterBytes.byteOffset, parsed.clusterBytes.byteLength);
    for (const item of bvhCut) {
      const b = item.clusterId * CLUSTER_DESC_BYTES;
      const selfError = cDv.getFloat32(b + 48, true);
      const parentError = cDv.getFloat32(b + 52, true);
      const maxS = item.instanceId === 0 ? 5.5 : 3.1;
      assert.ok(evalOrthoTexelError(selfError, maxS, snap.worldPerTexel) <= 1.5 + 1e-6);
      assert.ok(evalOrthoTexelError(parentError, maxS, snap.worldPerTexel) > 1.5 - 1e-6);
    }

    const plainCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 500);
    plainCam.coordinateSystem = THREE.WebGPUCoordinateSystem;
    plainCam.position.set(0, 2, 10);
    plainCam.lookAt(0, 2, 0);
    plainCam.updateMatrixWorld();
    plainCam.updateProjectionMatrix();
    const camSnap = captureClusterCamera(plainCam, 720);
    const nearClip = new THREE.Vector4(0, 2, 10 - 0.2, 1).applyMatrix4(
      new THREE.Matrix4().fromArray(camSnap.viewProj),
    );
    const farClip = new THREE.Vector4(0, 2, 10 - 500, 1).applyMatrix4(
      new THREE.Matrix4().fromArray(camSnap.viewProj),
    );
    assert.ok(Math.abs(nearClip.z / nearClip.w - 1) < 1e-4, `expected near flipped to reversed-Z ~1, got ${nearClip.z / nearClip.w}`);
    assert.ok(Math.abs(farClip.z / farClip.w) < 1e-4, `expected far flipped to reversed-Z ~0, got ${farClip.z / farClip.w}`);

    // WebGLCoordinateSystem (default PerspectiveCamera [-1, 1]) must match WebGPUCoordinateSystem [0, 1] bit-for-bit!
    const glCam = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 500);
    glCam.coordinateSystem = THREE.WebGLCoordinateSystem;
    glCam.position.set(0, 2, 10);
    glCam.lookAt(0, 2, 0);
    glCam.updateMatrixWorld();
    glCam.updateProjectionMatrix();
    const glSnap = captureClusterCamera(glCam, 720);
    for (const d of [0.2, 10, 100, 500]) {
      const a = new THREE.Vector4(0, 2, 10 - d, 1).applyMatrix4(new THREE.Matrix4().fromArray(camSnap.viewProj));
      const b = new THREE.Vector4(0, 2, 10 - d, 1).applyMatrix4(new THREE.Matrix4().fromArray(glSnap.viewProj));
      assert.ok(
        Math.abs(a.z / a.w - b.z / b.w) < 1e-5,
        `WebGL vs WebGPU reversed-Z depth mismatch at d=${d}m: ${b.z / b.w} vs ${a.z / a.w}`,
      );
    }
  });
});

describe("Frontier Pillar 1 — Nanite Voxels, Hierarchical Assemblies & Skeletal SO(3) Wind", () => {
  it("round-trips primFlagsAndBone, 8-bit oct normals, RGBA8, and parses procedural + Rust-baked voxel/boned .cmesh files", () => {
    for (const tc of [
      { isVoxel: false, sigmaVert: 0.4, density: 0.0, gloss: 0.04, boneIdx: BONE_UNSKINNED },
      { isVoxel: true, sigmaVert: 0.62, density: 0.73, gloss: 0.22, boneIdx: 12 },
      { isVoxel: true, sigmaVert: 1.48, density: 1.0, gloss: 0.35, boneIdx: 255 },
      { isVoxel: false, sigmaVert: 1.0, density: 0.5, gloss: 0.16, boneIdx: 0 },
    ]) {
      const packed = packPrimFlagsAndBone(tc.isVoxel, tc.sigmaVert, tc.density, tc.gloss, tc.boneIdx);
      const dec = unpackPrimFlagsAndBone(packed, FLAG_HAS_BONES);
      assert.equal(dec.isVoxel, tc.isVoxel);
      assert.ok(Math.abs(dec.sigmaVert - tc.sigmaVert) < 0.015, `sigmaVert mismatch: ${dec.sigmaVert} vs ${tc.sigmaVert}`);
      assert.ok(Math.abs(dec.density - tc.density) < 0.08);
      assert.ok(Math.abs(dec.gloss - tc.gloss) < 0.03);
      assert.equal(dec.boneIdx, tc.boneIdx);

      // Without FLAG_HAS_BONES, boneIdx MUST decode as BONE_UNSKINNED (v1 backwards compatibility)
      const decV1 = unpackPrimFlagsAndBone(packed, 0);
      assert.equal(decV1.boneIdx, BONE_UNSKINNED);
    }

    for (const [nx, ny, nz] of [
      [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
      [0.577, 0.577, 0.577], [-0.4, 0.8, -0.447],
    ]) {
      const len = Math.hypot(nx, ny, nz);
      const p = packOctNormal8(nx / len, ny / len, nz / len);
      const [ux, uy, uz] = unpackOctNormal8(p);
      const dot = (nx / len) * ux + (ny / len) * uy + (nz / len) * uz;
      assert.ok(dot > 0.995, `packOctNormal8 accuracy dot=${dot}`);
    }

    const rgba = packRgba8(0.2, 0.55, 0.85, 0.4);
    const [r, g, b, a] = unpackRgba8(rgba);
    assert.ok(Math.abs(r - 0.2) < 0.005 && Math.abs(g - 0.55) < 0.005 && Math.abs(b - 0.85) < 0.005 && Math.abs(a - 0.4) < 0.005);

    // Pure-TS procedural triangle->voxel foliage cmesh
    const procFoliageBytes = buildProceduralFoliageCmesh({ sigmaVert: 0.65, radius: 1.0 });
    const procFoliage = parseCmesh(procFoliageBytes);
    assert.ok((procFoliage.header.flags & FLAG_HAS_VOXELS) !== 0);
    assert.equal(procFoliage.hasVoxels, true);
    assert.ok(procFoliage.voxelBrickCount > 0);
    assert.equal(procFoliage.voxelBytes.byteLength, procFoliage.voxelBrickCount * VOXEL_BRICK_BYTES);

    // Malformed voxel section must throw
    const badMagic = procFoliageBytes.slice();
    badMagic[badMagic.byteLength - procFoliage.voxelBytes.byteLength - 16] ^= 0xff;
    assert.throws(() => parseCmesh(badMagic), /voxel|magic/i);
    const truncatedVoxel = procFoliageBytes.slice(0, procFoliageBytes.byteLength - 12);
    assert.throws(() => parseCmesh(truncatedVoxel), /truncat|voxel|short/i);

    // Parse & validate all 4 Rust-baked Pillar 1 lab assets
    const assetChecks: Array<{ file: string; expectVoxels: boolean; expectBones: boolean; minSigma: number; maxSigma: number }> = [
      { file: "tree-trunk.cmesh", expectVoxels: false, expectBones: true, minSigma: 0.4, maxSigma: 1.7 },
      { file: "pine-shoot.cmesh", expectVoxels: true, expectBones: false, minSigma: 0.72, maxSigma: 1.25 },
      { file: "broadleaf-bough.cmesh", expectVoxels: true, expectBones: false, minSigma: 0.40, maxSigma: 0.85 },
      { file: "weeping-bough.cmesh", expectVoxels: true, expectBones: false, minSigma: 1.10, maxSigma: 1.70 },
    ];

    for (const ac of assetChecks) {
      const path = resolve(import.meta.dirname, "../lab/assets", ac.file);
      const raw = new Uint8Array(readFileSync(path));
      const parsed = parseCmesh(raw);
      assert.equal(parsed.header.magic, CMESH_MAGIC);
      assert.equal(parsed.header.version, CMESH_VERSION);
      assert.equal((parsed.header.flags & FLAG_HAS_VOXELS) !== 0, ac.expectVoxels, `${ac.file} FLAG_HAS_VOXELS`);
      assert.equal((parsed.header.flags & FLAG_HAS_BONES) !== 0, ac.expectBones, `${ac.file} FLAG_HAS_BONES`);

      const cDv = new DataView(parsed.clusterBytes.buffer, parsed.clusterBytes.byteOffset, parsed.clusterBytes.byteLength);
      const vDv = new DataView(parsed.voxelBytes.buffer, parsed.voxelBytes.byteOffset, parsed.voxelBytes.byteLength);
      let voxelClusters = 0;
      let triClusters = 0;
      const seenBones = new Set<number>();
      let sigmaSum = 0;
      for (let c = 0; c < parsed.header.clusterCount; c++) {
        const off = c * CLUSTER_DESC_BYTES;
        const pfb = cDv.getUint32(off + 76, true);
        const dec = unpackPrimFlagsAndBone(pfb, parsed.header.flags);
        if (dec.isVoxel) {
          voxelClusters++;
          sigmaSum += dec.sigmaVert;
          const brickIdx = cDv.getUint32(off + 56, true);
          assert.ok(brickIdx < parsed.voxelBrickCount, `${ac.file} voxel brick idx OOB`);
          const brick = unpackVoxelBrick(vDv, brickIdx * VOXEL_BRICK_BYTES);
          assert.ok(brick.voxelStep > 0 && Number.isFinite(brick.voxelStep));
          assert.ok((brick.occupancyLo | brick.occupancyHi) !== 0, `${ac.file} empty voxel brick`);
        } else {
          triClusters++;
          if (dec.boneIdx !== BONE_UNSKINNED) seenBones.add(dec.boneIdx);
        }
      }

      if (ac.expectVoxels) {
        assert.ok(voxelClusters > 0 && triClusters > 0, `${ac.file} must have both tri & voxel clusters`);
        const avgSigma = sigmaSum / voxelClusters;
        assert.ok(
          avgSigma >= ac.minSigma && avgSigma <= ac.maxSigma,
          `${ac.file} avg SGGX sigmaVert=${avgSigma.toFixed(3)} outside [${ac.minSigma}, ${ac.maxSigma}]`,
        );

        // Near cut selects triangle clusters; far cut transitions smoothly to voxel bricks with exact BVH4 parity
        const nearCam: CpuCutCamera = {
          mode: "perspective",
          camPos: [0, 0, 2.5],
          zNear: 0.1,
          projScale: 900,
          tau: 1.0,
        };
        const farCam: CpuCutCamera = {
          mode: "perspective",
          camPos: [0, 0, 120],
          zNear: 0.1,
          projScale: 900,
          tau: 1.0,
        };
        const nearBvh = evaluateCutCpuBvh4(parsed, nearCam).sort((a, b) => a - b);
        const nearBrute = evaluateCutCpuBruteforce(parsed, nearCam).sort((a, b) => a - b);
        assert.deepEqual(nearBvh, nearBrute, `${ac.file} near BVH4 vs bruteforce mismatch`);
        const farBvh = evaluateCutCpuBvh4(parsed, farCam).sort((a, b) => a - b);
        const farBrute = evaluateCutCpuBruteforce(parsed, farCam).sort((a, b) => a - b);
        assert.deepEqual(farBvh, farBrute, `${ac.file} far BVH4 vs bruteforce mismatch`);

        const nearVox = nearBvh.filter((cid) => (cDv.getUint32(cid * CLUSTER_DESC_BYTES + 76, true) & CLUSTER_FLAG_VOXEL) !== 0).length;
        const farVox = farBvh.filter((cid) => (cDv.getUint32(cid * CLUSTER_DESC_BYTES + 76, true) & CLUSTER_FLAG_VOXEL) !== 0).length;
        assert.equal(nearVox, 0, `${ac.file} near cut should be pure triangles`);
        assert.ok(farVox > 0, `${ac.file} far cut should engage 4x4x4 voxel bricks`);
      }

      if (ac.expectBones) {
        assert.ok(seenBones.size >= 8, `${ac.file} expected multi-bone skinning, found ${seenBones.size}`);
      }
    }

    // parseCmesh must reject non-finite VoxelBrick origin coordinates (matching Rust format.rs)
    const pineBytes = new Uint8Array(readFileSync(resolve(import.meta.dirname, "../lab/assets/pine-shoot.cmesh")));
    const pineParsed = parseCmesh(pineBytes);
    const corrupted = pineBytes.slice();
    const corDv = new DataView(corrupted.buffer, corrupted.byteOffset, corrupted.byteLength);
    corDv.setFloat32(pineParsed.voxelBytes.byteOffset + 16, Number.NaN, true);
    assert.throws(() => parseCmesh(corrupted), /invalid origin\/voxelStep/i);
  });

  it("matches brute-force 64-voxel slab intersection for 4x4x4 DDA raycast with octant bit-skipping", () => {
    // Brute-force reference ray-vs-64-unit-voxels intersection
    const bruteVoxelHit = (
      ox: number, oy: number, oz: number,
      dx: number, dy: number, dz: number,
      occLo: number, occHi: number,
    ): { hit: boolean; t: number; voxelIdx: number } => {
      let bestT = Infinity;
      let bestIdx = -1;
      for (let idx = 0; idx < 64; idx++) {
        const occ = idx < 32 ? ((occLo >>> idx) & 1) : ((occHi >>> (idx - 32)) & 1);
        if (!occ) continue;
        const vx = idx & 3;
        const vy = (idx >>> 2) & 3;
        const vz = (idx >>> 4) & 3;
        let tmin = 0;
        let tmax = Infinity;
        const axes: Array<[number, number, number, number]> = [
          [ox, dx, vx, vx + 1],
          [oy, dy, vy, vy + 1],
          [oz, dz, vz, vz + 1],
        ];
        let ok = true;
        for (const [o, d, lo, hi] of axes) {
          if (Math.abs(d) < 1e-12) {
            if (o < lo || o > hi) { ok = false; break; }
          } else {
            const t0 = (lo - o) / d;
            const t1 = (hi - o) / d;
            tmin = Math.max(tmin, Math.min(t0, t1));
            tmax = Math.min(tmax, Math.max(t0, t1));
          }
        }
        if (ok && tmax >= tmin && tmin < bestT) {
          bestT = tmin;
          bestIdx = idx;
        }
      }
      return bestIdx >= 0 ? { hit: true, t: bestT, voxelIdx: bestIdx } : { hit: false, t: 0, voxelIdx: 0 };
    };

    // Edge cases: empty brick, inside-voxel origin, axis-aligned rays
    assert.equal(raycastVoxelBrickDdaCpu([-2, 2, 2], [1, 0, 0], 0, 0).hit, false);
    const insideHit = raycastVoxelBrickDdaCpu([1.5, 2.5, 0.5], [0.6, -0.5, 0.62], 1 << (1 + 2 * 4 + 0 * 16), 0);
    assert.equal(insideHit.hit, true);
    assert.equal(insideHit.t, 0);
    assert.equal(insideHit.voxelIdx, 9);

    // Exact occupied brick AABB tightening checks (prevents sparse-brick Tier-A drops)
    assert.deepEqual(computeOccupiedBrickBoundsCpu(0, 0), { min: [0, 0, 0], max: [0, 0, 0] });
    assert.deepEqual(computeOccupiedBrickBoundsCpu(1, 0), { min: [0, 0, 0], max: [1, 1, 1] });
    assert.deepEqual(computeOccupiedBrickBoundsCpu(0, 1 << 31), { min: [3, 3, 3], max: [4, 4, 4] });
    // Single thin shelf cell at (2, 1, 3) -> vIdx = 2 + 4 + 48 = 54
    assert.deepEqual(computeOccupiedBrickBoundsCpu(0, 1 << (54 - 32)), { min: [2, 1, 3], max: [3, 2, 4] });
    assert.deepEqual(computeOccupiedBrickBoundsCpu(0xffffffff, 0xffffffff), { min: [0, 0, 0], max: [4, 4, 4] });

    // Near-plane clipping (`tMinRay > 0`) must advance past near-clipped occupied cells to hit deeper cells
    // Occupy (1, 1, 0) [bit 5] and (1, 1, 3) [bit 53 = hi bit 21]; ray from (1.5, 1.5, 5.0) along -Z:
    // cell (1,1,3) spans t in [1.0, 2.0], gap [2.0, 4.0], cell (1,1,0) spans [4.0, 5.0].
    const nearClipLo = 1 << (1 + 1 * 4 + 0 * 16);
    const nearClipHi = 1 << (1 + 1 * 4 + 3 * 16 - 32);
    const hitNearFull = raycastVoxelBrickDdaCpu([1.5, 1.5, 5.0], [0, 0, -1], nearClipLo, nearClipHi, 0);
    assert.equal(hitNearFull.hit, true);
    assert.equal(hitNearFull.voxelIdx, 53);
    assert.ok(Math.abs(hitNearFull.t - 1.0) < 1e-5);
    // Near plane at tMinRay = 2.5 (in empty gap behind cell 53): must hit cell 5 at t = 4.0!
    const hitPastNear = raycastVoxelBrickDdaCpu([1.5, 1.5, 5.0], [0, 0, -1], nearClipLo, nearClipHi, 2.5);
    assert.equal(hitPastNear.hit, true);
    assert.equal(hitPastNear.voxelIdx, 5);
    assert.ok(Math.abs(hitPastNear.t - 4.0) < 1e-5);
    assert.deepEqual(hitPastNear.faceNormalLocal, [0, 0, 1]);
    // Near plane inside occupied cell 5 at tMinRay = 4.5: must hit cell 5 at t = 4.5!
    const hitSliceInside = raycastVoxelBrickDdaCpu([1.5, 1.5, 5.0], [0, 0, -1], nearClipLo, nearClipHi, 4.5);
    assert.equal(hitSliceInside.hit, true);
    assert.equal(hitSliceInside.voxelIdx, 5);
    assert.ok(Math.abs(hitSliceInside.t - 4.5) < 1e-5);
    // Near plane past entire brick at tMinRay = 5.5: must miss cleanly
    assert.equal(raycastVoxelBrickDdaCpu([1.5, 1.5, 5.0], [0, 0, -1], nearClipLo, nearClipHi, 5.5).hit, false);

    // Axis-parallel ray hitting voxel (2, 1, 3) from -X
    const vIdx = 2 + 1 * 4 + 3 * 16; // 54 (>= 32)
    const axisHit = raycastVoxelBrickDdaCpu([-3, 1.5, 3.5], [1, 0, 0], 0, 1 << (vIdx - 32));
    assert.equal(axisHit.hit, true);
    assert.equal(axisHit.voxelIdx, vIdx);
    assert.ok(Math.abs(axisHit.t - 5.0) < 1e-5);
    assert.deepEqual(axisHit.faceNormalLocal, [-1, 0, 0]);

    // 200 deterministic random rays across sparse, single-octant, and dense 64-bit masks
    let seed = 0x9e3779b9;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const masks: Array<[number, number]> = [
      [0xffffffff, 0xffffffff],
      [0x00000001, 0x80000000],
      [0x12488421, 0x84211248],
      [0x000f0000, 0x0000f000], // single-octant bit-skipping stress
      [0x00330033, 0x00000000], // half-empty brick
    ];

    let hitsChecked = 0;
    for (const [occLo, occHi] of masks) {
      for (let i = 0; i < 40; i++) {
        // Orbit origin around brick center (2,2,2) aimed at jittered point inside [0.2..3.8]^3
        const theta = rand() * Math.PI * 2;
        const phi = (rand() - 0.5) * Math.PI * 0.9;
        const r = 4.5 + rand() * 4.0;
        const ox = 2 + Math.cos(theta) * Math.cos(phi) * r;
        const oy = 2 + Math.sin(phi) * r;
        const oz = 2 + Math.sin(theta) * Math.cos(phi) * r;
        const tx = 0.25 + rand() * 3.5;
        const ty = 0.25 + rand() * 3.5;
        const tz = 0.25 + rand() * 3.5;
        const dLen = Math.hypot(tx - ox, ty - oy, tz - oz);
        const dx = (tx - ox) / dLen;
        const dy = (ty - oy) / dLen;
        const dz = (tz - oz) / dLen;

        const dda = raycastVoxelBrickDdaCpu([ox, oy, oz], [dx, dy, dz], occLo, occHi);
        const ref = bruteVoxelHit(ox, oy, oz, dx, dy, dz, occLo, occHi);

        assert.equal(dda.hit, ref.hit, `DDA vs brute hit mismatch mask=[${occLo},${occHi}] ray #${i}`);
        if (dda.hit) {
          hitsChecked++;
          assert.ok(Math.abs(dda.t - ref.t) < 1e-4, `DDA t=${dda.t} vs ref t=${ref.t}`);
          if (Math.abs(dda.t - ref.t) < 1e-5) {
            assert.equal(dda.voxelIdx, ref.voxelIdx, `DDA voxelIdx=${dda.voxelIdx} vs ref=${ref.voxelIdx}`);
          }
          assert.ok(Math.abs(Math.hypot(dda.faceNormalLocal[0], dda.faceNormalLocal[1], dda.faceNormalLocal[2]) - 1) < 1e-5);
        }
      }
    }
    assert.ok(hitsChecked > 60, `expected substantial hit coverage, got ${hitsChecked}`);
  });

  it("matches packages/trees/src/sggx.ts analytic SGGX microflake math across oblate, isotropic, and prolate regimes", () => {
    const dirs: Array<[number, number, number]> = [
      [0, 1, 0],
      [1, 0, 0],
      [0.5, 0.707, 0.5],
      [-0.3, 0.2, 0.93],
      [0.15, -0.4, 0.9],
    ];
    const normals: Array<[number, number, number]> = [
      [0, 1, 0],
      [0.35, 0.85, -0.39],
      [-0.6, 0.5, 0.62],
    ];
    const sigmas = [0.45, 0.65, 1.0, 1.35, 1.65];

    for (const sv of sigmas) {
      for (const n of normals) {
        const nl = Math.hypot(n[0], n[1], n[2]);
        const un: [number, number, number] = [n[0] / nl, n[1] / nl, n[2] / nl];
        for (const w of dirs) {
          const wl = Math.hypot(w[0], w[1], w[2]);
          const uw: [number, number, number] = [w[0] / wl, w[1] / wl, w[2] / wl];

          const pClusters = evalSggxProjectedAreaCpu(uw[0], uw[1], uw[2], un[0], un[1], un[2], sv);
          const pTrees = treesEvalSggxProjectedArea(uw[0], uw[1], uw[2], un[0], un[1], un[2], sv);
          assert.ok(Math.abs(pClusters - pTrees) < 1e-6, `SGGX sigma parity: ${pClusters} vs ${pTrees}`);

          const dClusters = evalSggxNdfCpu(uw[0], uw[1], uw[2], un[0], un[1], un[2], sv);
          const dTrees = treesEvalSggxNdf(uw[0], uw[1], uw[2], un[0], un[1], un[2], sv);
          assert.ok(Math.abs(dClusters - dTrees) < 1e-6, `SGGX NDF parity: ${dClusters} vs ${dTrees}`);
        }

        const sun: [number, number, number] = [0.55, 0.62, 0.56];
        const sl = Math.hypot(...sun);
        const sU: [number, number, number] = [sun[0] / sl, sun[1] / sl, sun[2] / sl];
        const eye: [number, number, number] = [-0.45, 0.35, 0.82];
        const el = Math.hypot(...eye);
        const eU: [number, number, number] = [eye[0] / el, eye[1] / el, eye[2] / el];

        const sheenC = evalSggxMicroflakeSheenCpu(
          sU[0], sU[1], sU[2],
          eU[0], eU[1], eU[2],
          un[0], un[1], un[2],
          sv, 0.2, 0.3, 0.7,
        );
        const sheenT = treesEvalSggxMicroflakeSheen(
          sU[0], sU[1], sU[2],
          eU[0], eU[1], eU[2],
          un[0], un[1], un[2],
          { sigmaVert: sv, gloss: 0.2, undersideFlash: 0.3 },
          0.7,
        );
        assert.ok(Math.abs(sheenC.specular - sheenT.specular) < 1e-6, `specular parity: ${sheenC.specular} vs ${sheenT.specular}`);
        assert.ok(Math.abs(sheenC.underside - sheenT.underside) < 1e-6, `underside parity: ${sheenC.underside} vs ${sheenT.underside}`);
      }
    }

    // Physical morphology checks:
    // Oblate shelf (sigmaVert < 1): smaller projected area from straight above than grazing
    assert.ok(evalSggxProjectedAreaCpu(0, 1, 0, 0, 1, 0, 0.5) < evalSggxProjectedAreaCpu(1, 0, 0, 0, 1, 0, 0.5));
    // Prolate weeping curtain (sigmaVert > 1): larger projected area along vertical axis than horizontal
    assert.ok(evalSggxProjectedAreaCpu(0, 1, 0, 0, 1, 0, 1.5) > evalSggxProjectedAreaCpu(1, 0, 0, 0, 1, 0, 1.5));
  });

  it("maintains exact SO(3) skeletal lockstep between trunk vertices, socket-mounted shoots, voxel bricks, and cull spheres", () => {
    // 2-bone hierarchical rig matching packages/trees/src/skeletonRig.ts:
    // bone 0 (trunk hinge at y=1.5), bone 1 (bough hinge at (0.8, 3.2, 0.2), parent=0)
    const rig: TreeBoneRigLike = {
      count: 2,
      headX: new Float32Array([0, 0.8]),
      headY: new Float32Array([1.5, 3.2]),
      headZ: new Float32Array([0, 0.2]),
    };
    const wind: SkeletonWindStateLike = {
      cumOmegaX: new Float32Array([0.18, 0.06]),
      cumOmegaY: new Float32Array([0.04, 0.12]),
      cumOmegaZ: new Float32Array([-0.14, 0.08]),
      headDispX: new Float32Array([0.0, 0.31]),
      headDispY: new Float32Array([0.0, -0.04]),
      headDispZ: new Float32Array([0.0, 0.24]),
      tailDispX: new Float32Array([0.31, 0.68]),
      tailDispY: new Float32Array([-0.04, -0.09]),
      tailDispZ: new Float32Array([0.24, 0.52]),
    };

    const treePos: [number, number, number] = [14.0, 2.5, -9.0];
    const treeYaw = 1.15;
    const treeScale = 1.35;

    const boneBuf = new Float32Array(2 * (BONE_TRANSFORM_BYTES / 4));
    const maxDisp = packTreeBoneTransforms(
      rig,
      wind,
      { x: treePos[0], y: treePos[1], z: treePos[2], yaw: treeYaw, scale: treeScale, gustActivity: 0.85 },
      boneBuf,
      0,
    );
    assert.ok(maxDisp > 0.5, `expected non-trivial maxDisp under gust, got ${maxDisp}`);
    const q1Mag = Math.hypot(boneBuf[8], boneBuf[9], boneBuf[10]);
    assert.ok(q1Mag > 0.05, `expected non-identity SO(3) bone quaternion, |q.xyz|=${q1Mag}`);

    // Build a hierarchical assembly: trunk (meshId=0, skinned) + shoot (meshId=1, socket-mounted on bone 1)
    const socketPos: [number, number, number] = [2.1, 3.5, 0.45]; // local point on bough 1
    const expanded = expandClusterAssemblies([
      {
        x: treePos[0],
        y: treePos[1],
        z: treePos[2],
        yaw: treeYaw,
        scale: treeScale,
        boneBase: 0,
        maxBoneDisp: 1.5,
        parts: [
          { meshId: 0 },
          { meshId: 1, boneIdx: 1, offset: socketPos, yaw: 0.4, scale: 0.8 },
        ],
      },
    ]);
    assert.equal(expanded.length, 2);
    assert.equal(expanded[0].meshId, 0);
    assert.equal(expanded[0].socketBoneIdx, BONE_UNSKINNED);
    assert.equal(expanded[1].meshId, 1);
    assert.equal(expanded[1].socketBoneIdx, 1);

    // Verify 80-byte GPU instance packing + mat4 inverse accuracy
    const packedGpu = packClusterInstancesGpu(expanded);
    assert.equal(packedGpu.byteLength, 2 * INSTANCE_GPU_DESC_BYTES);
    const u32 = new Uint32Array(packedGpu.buffer, packedGpu.byteOffset, packedGpu.byteLength / 4);
    assert.equal(u32[16], 0); // inst 0 meshId
    assert.equal(u32[18], BONE_UNSKINNED);
    assert.equal(u32[20 + 16], 1); // inst 1 meshId
    assert.equal(u32[20 + 18], 1); // inst 1 socketBoneIdx

    const m = composeTrsColMajor(3, -2, 5, 0.4, -0.7, 0.25, [1.2, 0.85, 1.5]);
    const invM = invertMat4ColMajor(m);
    const prod = multiplyMat4ColMajor(m, invM, new Float32Array(16));
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const expected = r === c ? 1 : 0;
        assert.ok(Math.abs(prod[c * 4 + r] - expected) < 1e-5, `M * inv(M) error at (${r},${c})`);
      }
    }

    // Exact lockstep test:
    // Point P = socketPos on the trunk (mesh 0, bound to bone 1) MUST map to the EXACT SAME world point
    // as local origin (0, 0, 0) of the socket-mounted shoot (mesh 1, socketBoneIdx = 1), AND the
    // shoot's cullSphere / voxel brick center at (0, 0, 0) must transform to that exact world point
    // with exact radius preservation (zero WPO bounds drift!).
    const applyInstMat = (inst: typeof expanded[number], p: readonly [number, number, number]): [number, number, number] => {
      const mat = inst.matrix!;
      return [
        mat[0] * p[0] + mat[4] * p[1] + mat[8] * p[2] + mat[12],
        mat[1] * p[0] + mat[5] * p[1] + mat[9] * p[2] + mat[13],
        mat[2] * p[0] + mat[6] * p[1] + mat[10] * p[2] + mat[14],
      ];
    };

    const q1: [number, number, number, number] = [boneBuf[8], boneBuf[9], boneBuf[10], boneBuf[11]];
    const t1: [number, number, number] = [boneBuf[12], boneBuf[13], boneBuf[14]];

    const trunkSocketPre = applyInstMat(expanded[0], socketPos);
    const trunkSocketRot = quatRotateVec3(q1, trunkSocketPre);
    const trunkSocketWorld: [number, number, number] = [
      trunkSocketRot[0] + t1[0],
      trunkSocketRot[1] + t1[1],
      trunkSocketRot[2] + t1[2],
    ];

    const shootOriginPre = applyInstMat(expanded[1], [0, 0, 0]);
    const shootOriginRot = quatRotateVec3(q1, shootOriginPre);
    const shootOriginWorld: [number, number, number] = [
      shootOriginRot[0] + t1[0],
      shootOriginRot[1] + t1[1],
      shootOriginRot[2] + t1[2],
    ];

    const drift = Math.hypot(
      trunkSocketWorld[0] - shootOriginWorld[0],
      trunkSocketWorld[1] - shootOriginWorld[1],
      trunkSocketWorld[2] - shootOriginWorld[2],
    );
    assert.ok(drift < 1e-5, `expected zero SO(3) lockstep drift between trunk socket and mounted shoot, got ${drift}`);

    // CullSphere & VoxelBrick sphere center at local (0,0,0) with radius 0.9
    const bone1Slice = boneBuf.subarray(8, 16);
    const sphereRes = evaluateBoneTransformedSphere([0, 0, 0, 0.9], expanded[1].matrix!, bone1Slice);
    const sphereDrift = Math.hypot(
      sphereRes[0] - shootOriginWorld[0],
      sphereRes[1] - shootOriginWorld[1],
      sphereRes[2] - shootOriginWorld[2],
    );
    assert.ok(sphereDrift < 1e-5, `cull sphere center drift=${sphereDrift}`);
    assert.ok(Math.abs(sphereRes[3] - 0.9 * treeScale * 0.8) < 1e-5, `SO(3) must preserve sphere radius exactly`);
    assert.ok(Math.abs(boneBuf[15] - 0.85) < 1e-6, "gustActivity preserved in bone transform");
  });

  it("audits all Pillar 1 WGSL shaders for <= 8 storage bindings, zero implicit derivatives, and Tier-A isolation", () => {
    const allShaders = [
      ["RESET_FRAME_WGSL", RESET_FRAME_WGSL],
      ["CLEAR_QUEUE_WGSL", CLEAR_QUEUE_WGSL],
      ["INSTANCE_CULL_WGSL", INSTANCE_CULL_WGSL],
      ["INSTANCE_RETRY_WGSL", INSTANCE_RETRY_WGSL],
      ["BVH_TRAVERSE_WGSL", BVH_TRAVERSE_WGSL],
      ["RETRY_CLUSTERS_WGSL", RETRY_CLUSTERS_WGSL],
      ["CLAMP_DRAW_ARGS_WGSL", CLAMP_DRAW_ARGS_WGSL],
      ["HW_VISBUFFER_WGSL", HW_VISBUFFER_WGSL],
      ["SW_RASTER_WGSL", SW_RASTER_WGSL],
      ["VOXEL_RASTER_WGSL", VOXEL_RASTER_WGSL],
      ["VOXEL_HW_VISBUFFER_WGSL", VOXEL_HW_VISBUFFER_WGSL],
      ["HIZ_BUILD_MIP0_WGSL", HIZ_BUILD_MIP0_WGSL],
      ["HIZ_DOWNSAMPLE_WGSL", HIZ_DOWNSAMPLE_WGSL],
      ["SHADOW_DEPTH_WGSL", SHADOW_DEPTH_WGSL],
      ["SHADOW_VOXEL_DEPTH_WGSL", SHADOW_VOXEL_DEPTH_WGSL],
      ["RESOLVE_VISBUFFER_WGSL", RESOLVE_VISBUFFER_WGSL],
      ["RESOLVE_VISBUFFER_OFFSCREEN_WGSL", RESOLVE_VISBUFFER_OFFSCREEN_WGSL],
    ] as const;

    for (const [name, code] of allShaders) {
      const storageCount = (code.match(/var<storage,/g) ?? []).length;
      assert.ok(storageCount <= 8, `${name} uses ${storageCount} storage buffers (> universal 8 limit)`);
      const sampledTexCount = (code.match(/\btexture_(?:2d|2d_array|depth_2d|3d|cube)\b/g) ?? []).length;
      assert.ok(sampledTexCount <= 16, `${name} uses ${sampledTexCount} sampled textures (> universal 16 limit)`);

      const codeOnly = code.replace(/\/\/[^\n]*/g, "");
      assert.equal(
        /\b(dpdx|dpdy|fwidth|textureSample)\s*\(/.test(codeOnly),
        false,
        `${name} must not use implicit derivatives`,
      );

      const isTierAOnly = name === "SW_RASTER_WGSL" || name === "VOXEL_RASTER_WGSL";
      assert.equal(
        /^enable atomic_vec2u_min_max;/m.test(code),
        isTierAOnly,
        `${name} atomic_vec2u_min_max enable mismatch`,
      );
    }

    assert.match(VOXEL_RASTER_WGSL, /\batomicStoreMax\s*\(/);
    assert.match(VOXEL_HW_VISBUFFER_WGSL, /@builtin\(frag_depth\)/);
    assert.match(SHADOW_VOXEL_DEPTH_WGSL, /@builtin\(frag_depth\)/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /evalSggxProjectedArea/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /evalSggxNdf/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /shadeFoliageSggx/);
    assert.match(BVH_TRAVERSE_WGSL, /\bcanRouteSw\s*\(/);
    assert.match(RETRY_CLUSTERS_WGSL, /\bcanRouteSw\s*\(/);
  });

  it("extracts coarsest geometry from all 4 rock archetype .cmesh assets and enforces SW->HW safety gates", () => {
    const fallback4 = buildProceduralRockArchetypeCmeshes();
    assert.equal(fallback4.length, 4);

    for (const file of ["rock-crag.cmesh", "rock-erratic.cmesh", "rock-karst.cmesh", "rock-basalt.cmesh"]) {
      const path = resolve(import.meta.dirname, "../src/assets", file);
      const parsed = parseCmesh(readFileSync(path));
      assert.ok(parsed.dagLevelCount >= 8, `${file}: expected deep DAG`);
      const coarsest = extractCoarsestCmeshGeometry(parsed);
      assert.ok(coarsest.clusterCount >= 1 && coarsest.triangleCount > 0, `${file}: empty coarsest cut`);
      assert.equal(coarsest.positions.length % 3, 0);
      assert.equal(coarsest.positions.length, coarsest.normals.length);
      assert.equal(coarsest.indices.length, coarsest.triangleCount * 3);
      for (let i = 0; i < coarsest.positions.length; i++) {
        assert.ok(Number.isFinite(coarsest.positions[i]), `${file}: non-finite coarsest pos`);
        assert.ok(Number.isFinite(coarsest.normals[i]), `${file}: non-finite coarsest norm`);
      }
      const vertCount = coarsest.positions.length / 3;
      for (let i = 0; i < coarsest.indices.length; i++) {
        assert.ok(coarsest.indices[i] < vertCount, `${file}: index out of bounds`);
      }
    }

    assert.equal(
      canRouteClusterSw(
        { crossesNear: 0, offscreen: 0, diamPx: 24, nearDepth: 0.4, uvMin: [0.4, 0.4], uvMax: [0.42, 0.42] },
        112,
        12544,
        1280,
        960,
      ),
      true,
    );
    assert.equal(
      canRouteClusterSw(
        { crossesNear: 1, offscreen: 0, diamPx: 24, nearDepth: 0.999, uvMin: [0.0, 0.0], uvMax: [1.0, 1.0] },
        112,
        12544,
        1280,
        960,
      ),
      false,
    );
    assert.equal(
      canRouteClusterSw(
        { crossesNear: 0, offscreen: 0, diamPx: 40, nearDepth: 0.995, uvMin: [0.45, 0.45], uvMax: [0.48, 0.48] },
        112,
        12544,
        1280,
        960,
      ),
      false,
    );
    assert.equal(
      canRouteClusterSw(
        { crossesNear: 0, offscreen: 0, diamPx: 110, nearDepth: 0.5, uvMin: [0.1, 0.1], uvMax: [0.25, 0.25] },
        112,
        12544,
        1280,
        960,
      ),
      false,
    );
  });

  it("parses all 10 Cambium/Palm tree archetype .cmesh assets within <= 512 KB budget and validates voxel/bone cuts", () => {
    const fallback10 = buildProceduralTreeArchetypeCmeshes();
    assert.equal(fallback10.length, 10);
    assert.equal(TREE_ARCHETYPE_ASSET_FILES.length, 10);
    assert.equal(TREE_CROWN_REF_ASPECTS.length, 7);

    let totalBytes = 0;
    for (let idx = 0; idx < TREE_ARCHETYPE_ASSET_FILES.length; idx++) {
      const file = TREE_ARCHETYPE_ASSET_FILES[idx];
      const bytes = readFileSync(resolve(import.meta.dirname, "../src/assets", file));
      totalBytes += bytes.byteLength;
      const parsed = parseCmesh(bytes);
      assert.ok(parsed.header.clusterCount >= 1, `${file}: empty cluster list`);

      if (idx < 3) {
        // Watertight wood trunks: triangle clusters, valid coarsest geometry, base anchored near y = 0
        const coarsest = extractCoarsestCmeshGeometry(parsed);
        assert.ok(coarsest.triangleCount > 0, `${file}: empty trunk geometry`);
        assert.ok(parsed.header.aabbMin[1] >= -0.25, `${file}: trunk base dips too far below ground (${parsed.header.aabbMin[1]})`);
      } else {
        // Voxel-only Cambium/Palm crowns: 0 leaf vertices, FLAG_HAS_VOXELS + FLAG_HAS_BONES, non-empty voxel bricks
        assert.notEqual((parsed.header.flags & FLAG_HAS_VOXELS), 0, `${file}: missing FLAG_HAS_VOXELS`);
        assert.notEqual((parsed.header.flags & FLAG_HAS_BONES), 0, `${file}: missing FLAG_HAS_BONES`);
        assert.equal(parsed.header.vertexCount, 0, `${file}: voxel-only crown should store 0 vertices`);
        assert.ok(parsed.voxelBrickCount >= 60, `${file}: too few voxel bricks (${parsed.voxelBrickCount})`);
        assert.ok(parsed.dagLevelCount >= 4, `${file}: expected >= 4 voxel DAG levels`);
      }

      // Verify BVH4 cut equals brute-force cut across near/mid/far distances
      for (const dist of [12, 65, 220, 900]) {
        const cam: CpuCutCamera = {
          mode: "perspective",
          camPos: [0, 2, dist],
          zNear: 0.2,
          projScale: 900,
          tau: 1.0,
        };
        const bf = evaluateCutCpuBruteforce(parsed, cam);
        const bvh = evaluateCutCpuBvh4(parsed, cam);
        assert.ok(bvh.length > 0, `${file} @ ${dist}m: empty cut`);
        assert.deepEqual(
          [...bvh].sort((a, b) => a - b),
          [...bf].sort((a, b) => a - b),
          `${file} @ ${dist}m: BVH4 cut diverged from brute-force`,
        );
      }
    }

    assert.ok(totalBytes <= 512 * 1024, `Tree archetype .cmesh bundle exceeded 512 KB (${totalBytes} B)`);

    // Verify handoff + tree material + external Hi-Z occluder WGSL invariants
    assert.match(INSTANCE_CULL_WGSL, /\bunpackHandoffImp\s*\(/);
    assert.match(HW_VISBUFFER_WGSL, /\bpixelShareCluster\s*\(/);
    assert.match(SW_RASTER_WGSL, /\bpixelShareCluster\s*\(/);
    assert.match(VOXEL_RASTER_WGSL, /\bpixelShareCluster\s*\(/);
    assert.match(VOXEL_HW_VISBUFFER_WGSL, /\bpixelShareCluster\s*\(/);
    const shadowVoxelFsBody = SHADOW_VOXEL_DEPTH_WGSL.slice(SHADOW_VOXEL_DEPTH_WGSL.indexOf("fn fsShadowVoxel"));
    assert.doesNotMatch(shadowVoxelFsBody, /\bpixelShareCluster\s*\(/);
    assert.match(HIZ_BUILD_MIP0_WGSL, /\bextDepthTex\b/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /\buTreeMaterials\b/);
    assert.match(RESOLVE_VISBUFFER_OFFSCREEN_WGSL, /\buTreeMaterials\b/);
  });

  it("enforces voxel handoff dither, mirrored triangle winding, PCG noise derivatives, and 0.65..1.35 octBright", () => {
    const vsVoxHwBody = VOXEL_HW_VISBUFFER_WGSL.slice(
      VOXEL_HW_VISBUFFER_WGSL.indexOf("fn vsVoxelHw"),
      VOXEL_HW_VISBUFFER_WGSL.indexOf("fn fsVoxelHw"),
    );
    const fsVoxHwBody = VOXEL_HW_VISBUFFER_WGSL.slice(VOXEL_HW_VISBUFFER_WGSL.indexOf("fn fsVoxelHw"));
    assert.match(vsVoxHwBody, /\bunpackHandoffImp\s*\(/);
    assert.match(fsVoxHwBody, /\bpixelShareCluster\s*\(/);

    assert.match(HW_VISBUFFER_WGSL, /\bdot\s*\(\s*inst\.row0\.xyz\s*,\s*cross\s*\(\s*inst\.row1\.xyz\s*,\s*inst\.row2\.xyz\s*\)\s*\)/);
    assert.match(SW_RASTER_WGSL, /\bdot\s*\(\s*inst\.row0\.xyz\s*,\s*cross\s*\(\s*inst\.row1\.xyz\s*,\s*inst\.row2\.xyz\s*\)\s*\)/);
    assert.match(SHADOW_DEPTH_WGSL, /\bdot\s*\(\s*inst\.row0\.xyz\s*,\s*cross\s*\(\s*inst\.row1\.xyz\s*,\s*inst\.row2\.xyz\s*\)\s*\)/);

    assert.match(RESOLVE_VISBUFFER_WGSL, /0\.65\s*\+\s*\(f32\(lvByte\s*&\s*0xFu\)\s*\/\s*15\.0\)\s*\*\s*0\.70/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /\bfbm3fDeriv\s*\(/);
    assert.match(RESOLVE_VISBUFFER_WGSL, /\bpcgHash3u\s*\(/);
    const hashStart = RESOLVE_VISBUFFER_WGSL.indexOf("fn pcgHash3u");
    const hashEnd = RESOLVE_VISBUFFER_WGSL.indexOf("fn sampleBiomeMacroSun");
    const noiseBlock = RESOLVE_VISBUFFER_WGSL.slice(hashStart, hashEnd);
    assert.equal(/\bsin\s*\(/.test(noiseBlock), false, "noise/hash block must not use sin()");
  });

  it("drops dead 4th vertex from procedural foliage diamonds and evicts failed .cmesh promises", async () => {
    const foliage = parseCmesh(buildProceduralFoliageCmesh({ sigmaVert: 0.65, radius: 1.0 }));
    assert.equal(foliage.header.vertexCount, 48, "16 foliage triangles * 3 vertices = 48 (no dead 4th vertex)");

    const prevFetch = globalThis.fetch;
    let rockAttempts = 0;
    const validBytes = readFileSync(resolve(import.meta.dirname, "../src/assets/rock-crag.cmesh"));
    try {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () => {
        rockAttempts += 1;
        if (rockAttempts === 1) {
          return new Response(null, { status: 503 });
        }
        return new Response(validBytes, { status: 200 });
      }) as typeof fetch;

      const first = await acquireDefaultRockCmesh();
      assert.equal(first, null, "failed fetch returns null");
      const second = await acquireDefaultRockCmesh();
      assert.ok(second !== null && second.header.clusterCount > 0, "subsequent retry after eviction succeeds");
      assert.equal(rockAttempts, 2);

      let archAttempts = 0;
      (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () => {
        archAttempts += 1;
        if (archAttempts <= 4) throw new Error("offline");
        return new Response(validBytes, { status: 200 });
      }) as typeof fetch;
      assert.equal(await acquireRockArchetypeCmeshes(), null);
      const archRetry = await acquireRockArchetypeCmeshes();
      assert.ok(Array.isArray(archRetry) && archRetry.length === 4);

      let treeAttempts = 0;
      (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () => {
        treeAttempts += 1;
        if (treeAttempts <= 10) return new Response(null, { status: 404 });
        return new Response(validBytes, { status: 200 });
      }) as typeof fetch;
      assert.equal(await acquireTreeArchetypeCmeshes(), null);
      const treeRetry = await acquireTreeArchetypeCmeshes();
      assert.ok(treeRetry !== null && treeRetry.meshes.length === 10);
    } finally {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = prevFetch;
    }
  });

  it("updates biomeEnv flags bit 256 in setTreeMaterials and clears boundBiomeTexRefs on dispose", () => {
    const writes: { label: string; offset: number; data: Uint8Array }[] = [];
    const makeTex = () => ({ createView: () => ({}), destroy: () => {} });
    const mockDevice = {
      features: new Set<string>(),
      limits: { maxComputeInvocationsPerWorkgroup: 256 },
      createShaderModule: () => ({}),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createSampler: () => ({}),
      createBindGroup: () => ({}),
      createBuffer: (desc: { label?: string; size: number }) => ({ label: desc.label ?? "", destroy: () => {} }),
      createTexture: () => makeTex(),
      queue: {
        writeTexture: () => {},
        writeBuffer: (buf: { label?: string }, bufOffset: number, data: ArrayBuffer | ArrayBufferView, dataOffset = 0, size?: number) => {
          const view = data instanceof ArrayBuffer
            ? new Uint8Array(data, dataOffset, size ?? data.byteLength - dataOffset)
            : new Uint8Array(data.buffer, data.byteOffset + dataOffset, size ?? data.byteLength - dataOffset);
          writes.push({ label: buf.label ?? "", offset: bufOffset, data: new Uint8Array(view) });
        },
      },
    };
    const renderer = new ClusterRenderer(mockDevice as unknown as GPUDevice);
    try {
      writes.length = 0;
      renderer.setTreeMaterials([{
        leafColor: [0.3, 0.5, 0.2],
        sigmaVert: 0.7,
        barkColor: [0.25, 0.2, 0.15],
        undersideFlash: 0.2,
        throughTint: [0.5, 0.6, 0.2],
        transmittance: 0.35,
      }]);
      const flagWriteOn = writes.find((w) => w.label === "clusters-biome-env");
      assert.ok(flagWriteOn, "setTreeMaterials(non-empty) writes biomeEnvBuf");
      const flagsOn = new DataView(flagWriteOn.data.buffer, flagWriteOn.data.byteOffset, flagWriteOn.data.byteLength).getUint32(0, true);
      assert.notEqual(flagsOn & 256, 0, "bit 256 set when tree materials active");

      writes.length = 0;
      renderer.setTreeMaterials([]);
      const flagWriteOff = writes.find((w) => w.label === "clusters-biome-env");
      assert.ok(flagWriteOff, "setTreeMaterials([]) writes biomeEnvBuf");
      const flagsOff = new DataView(flagWriteOff.data.buffer, flagWriteOff.data.byteOffset, flagWriteOff.data.byteLength).getUint32(0, true);
      assert.equal(flagsOff & 256, 0, "bit 256 cleared when tree materials cleared");

      const extTex = makeTex() as unknown as GPUTexture;
      renderer.setBiomeTextures({ skyLut: extTex });
      const internal = renderer as unknown as { boundBiomeTexRefs: Record<string, GPUTexture | null> };
      assert.equal(internal.boundBiomeTexRefs.skyLut, extTex);
      renderer.dispose();
      for (const k of Object.keys(internal.boundBiomeTexRefs)) {
        assert.equal(internal.boundBiomeTexRefs[k], null, `boundBiomeTexRefs.${k} cleared on dispose`);
      }
    } finally {
      renderer.dispose();
    }
  });
});
