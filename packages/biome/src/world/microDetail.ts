// Pass 4: Amortized Near-Camera Micro-Litter (fallen twigs, bark slabs, shoreline pebbles)
// & Epiphytes (moss tufts on boulder crests and trunk/bough bark ledges) in the inner 85 m bubble.

import {
  Fn,
  add,
  clamp,
  dot,
  float,
  mix,
  mul,
  positionWorld,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { ROCK_STRIDE } from "webgpu-rocks";
import { TREE_STRIDE } from "webgpu-trees";
import { makeSharedNoiseTexture } from "../ground.ts";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { type WorldEnvSampler } from "./standSolver.ts";
import { type EndlessVsmShadows } from "./vsmWorldShadows.ts";

export interface EndlessMicroDetail {
  readonly group: THREE.Group;
  readonly counts: { readonly twigs: number; readonly chips: number; readonly epiphytes: number };
  update(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    sampler: WorldEnvSampler,
    treesPacked: Float32Array,
    treeCount: number,
    rocksPacked: Float32Array,
    rockCount: number,
    env: {
      sunDir: readonly [number, number, number];
      sunTint: readonly [number, number, number];
      shadeTint: readonly [number, number, number];
      aridity: number;
      moss: number;
    },
    force?: boolean,
  ): void;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

const MAX_TWIGS = 260;
const MAX_CHIPS = 320;
const MAX_EPI = 360;
const RADIUS_M = 84;
const REBUILD_MOVE_M = 24;

function hashU32(a: number, b: number): number {
  let x = ((a * 73856093) ^ (b * 19349663)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

export function createEndlessMicroDetail(opts: {
  noiseTex?: THREE.Texture;
  vsmShadows?: EndlessVsmShadows;
} = {}): EndlessMicroDetail {
  const ownedNoise = !opts.noiseTex;
  const noiseTex = opts.noiseTex ?? makeSharedNoiseTexture(128);

  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.1, 1.0, 0.9));
  const uShadeTint = uniform(new THREE.Vector3(0.45, 0.55, 0.75));
  const uOrigin = uniform(new THREE.Vector2(0, 0));

  const buildMat = (baseTintA: [number, number, number], baseTintB: [number, number, number]): THREE.MeshBasicNodeMaterial => {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    mat.colorNode = Fn(() => {
      const wx = add(positionWorld.x, uOrigin.x);
      const wz = add(positionWorld.z, uOrigin.y);
      const n = texture(noiseTex, mul(vec2(wx, wz), float(0.45))).level(float(0));
      const grain = clamp(add(mul(n.r, float(0.65)), mul(n.g, float(0.35))), float(0), float(1));
      const base = mix(vec3(...baseTintA), vec3(...baseTintB), grain);

      const vsm = opts.vsmShadows
        ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.08), float(0))), float(0.0020))
        : vec2(float(1), float(0));
      const sunVis = mix(float(1), vsm.x, vsm.y);
      const litUp = clamp(add(float(0.35), mul(float(0.65), maxUp(uSunDir))), float(0), float(1));
      const lightCol = mix(mul(uShadeTint, float(0.45)), mul(clamp(uSunTint, vec3(0.3), vec3(1.3)), float(0.75)), mul(litUp, sunVis));
      return mul(base, add(lightCol, vec3(0.10)));
    })();
    return mat;
  };

  // Geometries kept compact and convex for high instancing throughput
  const twigGeo = new THREE.BoxGeometry(0.055, 0.045, 1.0);
  const chipGeo = new THREE.DodecahedronGeometry(0.22, 0);
  chipGeo.scale(1.2, 0.38, 0.9);
  const epiGeo = new THREE.IcosahedronGeometry(0.28, 1);
  epiGeo.scale(1.1, 0.65, 1.1);

  const twigMat = buildMat([0.11, 0.075, 0.045], [0.22, 0.16, 0.10]);
  const chipMat = buildMat([0.16, 0.14, 0.11], [0.34, 0.29, 0.23]);
  const epiMat = buildMat([0.055, 0.125, 0.038], [0.14, 0.24, 0.065]);

  const twigMesh = new THREE.InstancedMesh(twigGeo, twigMat, MAX_TWIGS);
  twigMesh.name = "endless-micro-twigs";
  twigMesh.frustumCulled = false;
  twigMesh.count = 0;

  const chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_CHIPS);
  chipMesh.name = "endless-micro-chips";
  chipMesh.frustumCulled = false;
  chipMesh.count = 0;

  const epiMesh = new THREE.InstancedMesh(epiGeo, epiMat, MAX_EPI);
  epiMesh.name = "endless-micro-epiphytes";
  epiMesh.frustumCulled = false;
  epiMesh.count = 0;

  const group = new THREE.Group();
  group.name = "endless-micro-detail";
  group.add(twigMesh, chipMesh, epiMesh);

  const _dummy = new THREE.Object3D();
  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastOriginX = Infinity;
  let lastOriginZ = Infinity;
  let twigCount = 0;
  let chipCount = 0;
  let epiCount = 0;
  let disposed = false;

  return {
    group,
    get counts() {
      return { twigs: twigCount, chips: chipCount, epiphytes: epiCount };
    },
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, sampler, treesPacked, treeCount, rocksPacked, rockCount, env, force = false) {
      if (disposed) return;
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uShadeTint.value.set(env.shadeTint[0], env.shadeTint[1], env.shadeTint[2]);
      uOrigin.value.set(originWorldX, originWorldZ);

      const moved = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
      const originChanged = originWorldX !== lastOriginX || originWorldZ !== lastOriginZ;
      if (!force && !originChanged && moved < REBUILD_MOVE_M) return;

      lastCenterX = camWorldX;
      lastCenterZ = camWorldZ;
      lastOriginX = originWorldX;
      lastOriginZ = originWorldZ;

      const camLX = camWorldX - originWorldX;
      const camLZ = camWorldZ - originWorldZ;
      const rSq = RADIUS_M * RADIUS_M;

      let tw = 0;
      let ch = 0;
      let ep = 0;

      // 1. Place fallen twigs, bark chips, and trunk-bark epiphytes around nearby trees
      const dryScale = 1 - Math.min(0.75, Math.max(0, env.aridity - 0.35));
      for (let i = 0; i < treeCount && (tw < MAX_TWIGS || ch < MAX_CHIPS || ep < MAX_EPI); i++) {
        const o = i * TREE_STRIDE;
        const lx = treesPacked[o];
        const ty = treesPacked[o + 1];
        const lz = treesPacked[o + 2];
        if (ty < -100) continue;
        const dx = lx - camLX;
        const dz = lz - camLZ;
        if (dx * dx + dz * dz > rSq) continue;

        const h = Number.isFinite(treesPacked[o + 4]) ? treesPacked[o + 4] : 14;
        const cr = Number.isFinite(treesPacked[o + 5]) ? treesPacked[o + 5] : h * 0.26;
        const cb = Number.isFinite(treesPacked[o + 6]) ? treesPacked[o + 6] : h * 0.32;
        const tr = Number.isFinite(treesPacked[o + 7]) ? treesPacked[o + 7] : 0.28;
        const wx = lx + originWorldX;
        const wz = lz + originWorldZ;

        // 2 fallen twigs per tree inside crown drip ring
        const twigN = dryScale > 0.4 ? 2 : 1;
        for (let k = 0; k < twigN && tw < MAX_TWIGS; k++) {
          const r1 = hashU32(Math.round(wx), Math.round(wz) + k * 97);
          const r2 = hashU32(Math.round(wz) + 19, Math.round(wx) + k * 53);
          const ang = r1 * Math.PI * 2;
          const rad = 1.1 + r2 * Math.max(2.0, cr * 0.95);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const gy = sampler.sampleLayer1(px, pz)?.height ?? ty;
          _dummy.position.set(px - originWorldX, gy + 0.04, pz - originWorldZ);
          _dummy.rotation.set((r1 - 0.5) * 0.16, r2 * Math.PI * 2, (r2 - 0.5) * 0.16);
          const len = 0.65 + r1 * 0.95;
          _dummy.scale.set(0.8 + r2 * 0.5, 0.8 + r1 * 0.5, len);
          _dummy.updateMatrix();
          twigMesh.setMatrixAt(tw++, _dummy.matrix);
        }

        // 2 bark chips / root collar debris
        for (let k = 0; k < 2 && ch < MAX_CHIPS; k++) {
          const r1 = hashU32(Math.round(wx) + 31, Math.round(wz) + k * 67);
          const r2 = hashU32(Math.round(wz) + 43, Math.round(wx) + k * 89);
          const ang = r1 * Math.PI * 2;
          const rad = 0.8 + r2 * Math.max(1.5, tr * 5.0);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const gy = sampler.sampleLayer1(px, pz)?.height ?? ty;
          _dummy.position.set(px - originWorldX, gy + 0.04, pz - originWorldZ);
          _dummy.rotation.set((r1 - 0.5) * 0.25, r2 * Math.PI * 2, (r2 - 0.5) * 0.25);
          const s = 0.7 + r1 * 0.9;
          _dummy.scale.set(s, 0.55 + r2 * 0.4, s * 1.15);
          _dummy.updateMatrix();
          chipMesh.setMatrixAt(ch++, _dummy.matrix);
        }

        // Bark epiphytes (fern/lichen/moss rosettes) hugging shaded lower trunk above root collar
        if (env.moss > 0.18 && cb >= 1.8 && tr >= 0.20 && ep < MAX_EPI) {
          const r1 = hashU32(Math.round(wx) + 113, Math.round(wz) + 7);
          const r2 = hashU32(Math.round(wz) + 127, Math.round(wx) + 13);
          const elevOnTrunk = cb * (0.28 + r1 * 0.42);
          const ang = r2 * Math.PI * 2;
          _dummy.position.set(
            lx + Math.cos(ang) * (tr * 0.92),
            ty + elevOnTrunk,
            lz + Math.sin(ang) * (tr * 0.92),
          );
          _dummy.rotation.set((r1 - 0.5) * 0.4, ang, (r2 - 0.5) * 0.4);
          const es = 0.65 + r1 * 0.55;
          _dummy.scale.set(es, es * 0.85, es);
          _dummy.updateMatrix();
          epiMesh.setMatrixAt(ep++, _dummy.matrix);
        }
      }

      // 2. Place pebbles around boulders and moss cushions on rock crests
      for (let i = 0; i < rockCount && (ch < MAX_CHIPS || ep < MAX_EPI); i++) {
        const o = i * ROCK_STRIDE;
        const lx = rocksPacked[o];
        const ry = rocksPacked[o + 1];
        const lz = rocksPacked[o + 2];
        if (ry < -100) continue;
        const dx = lx - camLX;
        const dz = lz - camLZ;
        if (dx * dx + dz * dz > rSq) continue;

        const hS = Number.isFinite(rocksPacked[o + 4]) ? rocksPacked[o + 4] : 1.2;
        const rS = Number.isFinite(rocksPacked[o + 5]) ? rocksPacked[o + 5] : 1.6;
        const wx = lx + originWorldX;
        const wz = lz + originWorldZ;

        if (ch < MAX_CHIPS) {
          const r1 = hashU32(Math.round(wx) + 211, Math.round(wz));
          const r2 = hashU32(Math.round(wz) + 223, Math.round(wx));
          const ang = r1 * Math.PI * 2;
          const rad = rS * (0.95 + r2 * 0.75);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const gy = sampler.sampleLayer1(px, pz)?.height ?? ry;
          _dummy.position.set(px - originWorldX, gy + 0.05, pz - originWorldZ);
          _dummy.rotation.set(r1 * 0.3, r2 * Math.PI * 2, r2 * 0.3);
          const s = 0.85 + r1 * 0.9;
          _dummy.scale.set(s, s * 0.75, s);
          _dummy.updateMatrix();
          chipMesh.setMatrixAt(ch++, _dummy.matrix);
        }

        if (env.moss > 0.22 && ep < MAX_EPI) {
          const r1 = hashU32(Math.round(wx) + 307, Math.round(wz) + 17);
          const r2 = hashU32(Math.round(wz) + 313, Math.round(wx) + 29);
          _dummy.position.set(
            lx + (r1 - 0.5) * rS * 0.55,
            ry + hS * 0.72,
            lz + (r2 - 0.5) * rS * 0.55,
          );
          _dummy.rotation.set((r1 - 0.5) * 0.35, r2 * Math.PI * 2, (r2 - 0.5) * 0.35);
          const es = Math.max(0.55, Math.min(1.6, rS * (0.38 + r1 * 0.28)));
          _dummy.scale.set(es, es * 0.65, es);
          _dummy.updateMatrix();
          epiMesh.setMatrixAt(ep++, _dummy.matrix);
        }
      }

      twigCount = tw;
      chipCount = ch;
      epiCount = ep;
      twigMesh.count = tw;
      chipMesh.count = ch;
      epiMesh.count = ep;
      twigMesh.instanceMatrix.needsUpdate = true;
      chipMesh.instanceMatrix.needsUpdate = true;
      epiMesh.instanceMatrix.needsUpdate = true;
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 12, textures: ownedNoise ? 1 : 0 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      twigMesh.dispose();
      chipMesh.dispose();
      epiMesh.dispose();
      twigGeo.dispose();
      chipGeo.dispose();
      epiGeo.dispose();
      twigMat.dispose();
      chipMat.dispose();
      epiMat.dispose();
      if (ownedNoise) noiseTex.dispose();
    },
  };
}

function maxUp(dir: THREE.Node<"vec3">) {
  return clamp(dot(dir, vec3(0, 1, 0)), float(0), float(1));
}
