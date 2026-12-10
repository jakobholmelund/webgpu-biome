// Unified forest floor, mineral substrate, and turf ground mesh.
//
// Shares a single 4-channel seamless noise texture with `webgpu-grass` and stays well
// below WebGPU's 16-sampled-textures-per-stage limit while blending rock scree, coastal
// sand, acid peat, rich loam, deciduous/conifer duff, shaded moss, and `grass.groundColor`.

import * as THREE from "three/webgpu";
import { Discard, Fn, If, Loop, abs, cameraPosition, clamp, cos, cross, dot, exp, float, int, length, log2, max, min, mix, normalWorld, normalize, positionLocal, positionWorld, pow, select, sin, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import { type Grass, type MapSource, NO_GRASS } from "webgpu-grass";
import { type Atmosphere, type Trees } from "webgpu-trees";
import { type BiomeCanopy } from "./canopy.ts";
import { MOSS_SCAN_LAYER, acquireRockScanArrays, makePlaceholderRockArrays } from "webgpu-rocks";
import { WOODLAND_FLOOR_LAYER, acquireBiomeFloorScans, makePlaceholderBiomeFloorScans } from "./floor-scans.ts";
import { type BiomeSubstrate, type SubstrateGrid } from "./substrate.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

function hash2d(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const a = hash2d(x0, y0, freq, seed);
  const b = hash2d(x0 + 1, y0, freq, seed);
  const c = hash2d(x0, y0 + 1, freq, seed);
  const d = hash2d(x0 + 1, y0 + 1, freq, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/**
 * Deterministic 4-channel seamless periodic noise texture (`RepeatWrapping`, mipmapped)
 * shared between `webgpu-grass` (`GrassOptions.noise`) and `createBiomeGround`.
 */
export function makeSharedNoiseTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const o = (y * size + x) * 4;
      const n0 = 0.65 * periodicValueNoise(u, v, 8, 11) + 0.35 * periodicValueNoise(u, v, 24, 19);
      const n1 = 0.65 * periodicValueNoise(u, v, 10, 37) + 0.35 * periodicValueNoise(u, v, 32, 43);
      const n2 = 0.55 * periodicValueNoise(u, v, 14, 61) + 0.45 * periodicValueNoise(u, v, 40, 73);
      const n3 = 0.5 * periodicValueNoise(u, v, 6, 89) + 0.5 * periodicValueNoise(u, v, 20, 101);
      data[o] = Math.round(n0 * 255);
      data[o + 1] = Math.round(n1 * 255);
      data[o + 2] = Math.round(n2 * 255);
      data[o + 3] = Math.round(n3 * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface BiomeGround {
  readonly mesh: THREE.Mesh;
  readonly nearMesh: THREE.Mesh;
  /** Resolves `true` once `.avif` rock/moss/sand PBR scan arrays finish uploading. */
  readonly ready: Promise<boolean>;
  /** Clip fragments below `y` during inverted planar reflection passes (pass `-9999` to disable). */
  setReflectionClipY(y: number): void;
  /** Scale parallax occlusion relief and self-shadowing (`0` disables POM, `1` full balanced relief). */
  setPomStrength(strength: number): void;
  /** Hand over inner terrain region to CBT micropolygon terrain (hides `nearMesh` and opens clean outer hole). */
  setCbtBounds(cx: number, cz: number, half: number, active: boolean): void;
  updateCamera(camX: number, camY: number, camZ: number): void;
  updateLights(
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    wetness: number,
    snow?: number,
    autumnTurn?: number,
    timeS?: number,
  ): void;
  dispose(): void;
}

/** Build the displaced terrain mesh and unified `.avif`-scan + grass-ground TSL material. */
export function createBiomeGround(opts: {
  grid: SubstrateGrid;
  substrate: BiomeSubstrate;
  canopy: BiomeCanopy;
  trees: Trees;
  grass: Grass;
  map: MapSource;
  atmosphere: Atmosphere;
  noiseTex: THREE.DataTexture;
  grassTintTex?: THREE.DataTexture;
  grassMapBounds?: readonly [number, number, number, number];
  sunAt?: (xz: Vec2, yWorld?: Float) => Float;
  vsmDebugAt?: (posW: Vec3) => Vec4;
  obstacleAt?: (xz: Vec2) => Float;
  recipeId?: string;
  windHeading?: number;
  waterLevel?: number;
  /** Primary regional bedrock layer in `ROCK_SCAN_IDS` (`0..4`, default `0`). */
  bedrockLayer?: number;
  /** Load `.avif` rock/moss/sand PBR scans asynchronously in browser environments (default `true`). */
  scans?: boolean;
}): BiomeGround {
  const { grid, substrate, canopy, trees, map, atmosphere, noiseTex } = opts;
  const { nx, nz, x0, z0, cell } = grid;

  const positions = new Float32Array(nx * nz * 3);
  const normals = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      positions[k * 3] = x0 + i * cell;
      positions[k * 3 + 1] = grid.heights[k];
      positions[k * 3 + 2] = z0 + j * cell;
      normals[k * 3] = grid.normals[k * 3];
      normals[k * 3 + 1] = grid.normals[k * 3 + 1];
      normals[k * 3 + 2] = grid.normals[k * 3 + 2];
    }
  }

  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let ptr = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      indices[ptr++] = a;
      indices[ptr++] = a + nx;
      indices[ptr++] = a + 1;
      indices[ptr++] = a + 1;
      indices[ptr++] = a + nx;
      indices[ptr++] = a + nx + 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();

  const nearHalf = Math.max(8, Math.round(10 / cell) * cell);
  const nearInner = Math.max(4, Math.min(nearHalf - cell, Math.round(5 / cell) * cell));
  const innerSub = Math.max(4, Math.round(cell / 0.25));
  const outerSub = Math.max(2, Math.round(cell / 0.5));
  const innerStep = cell / innerSub;
  const nearCellsEachSide = Math.round(nearHalf / cell);
  const axisCoords: number[] = [];
  for (let c = -nearCellsEachSide; c < nearCellsEachSide; c++) {
    const cStart = c * cell;
    const cEnd = (c + 1) * cell;
    const subCount = cStart >= -nearInner - 1e-6 && cEnd <= nearInner + 1e-6 ? innerSub : outerSub;
    const stepSize = cell / subCount;
    for (let s = 0; s < subCount; s++) {
      axisCoords.push(cStart + s * stepSize);
    }
  }
  axisCoords.push(nearHalf);
  const nearVerts = axisCoords.length;
  const nearSteps = nearVerts - 1;
  const nearPos = new Float32Array(nearVerts * nearVerts * 3);
  const nearNrm = new Float32Array(nearVerts * nearVerts * 3);
  for (let j = 0; j < nearVerts; j++) {
    const lz = axisCoords[j];
    for (let i = 0; i < nearVerts; i++) {
      const k = j * nearVerts + i;
      nearPos[k * 3] = axisCoords[i];
      nearPos[k * 3 + 1] = 0;
      nearPos[k * 3 + 2] = lz;
      nearNrm[k * 3 + 1] = 1;
    }
  }
  const nearIndices = new Uint32Array(nearSteps * nearSteps * 6);
  let nearPtr = 0;
  for (let j = 0; j < nearSteps; j++) {
    for (let i = 0; i < nearSteps; i++) {
      const a = j * nearVerts + i;
      nearIndices[nearPtr++] = a;
      nearIndices[nearPtr++] = a + nearVerts;
      nearIndices[nearPtr++] = a + 1;
      nearIndices[nearPtr++] = a + 1;
      nearIndices[nearPtr++] = a + nearVerts;
      nearIndices[nearPtr++] = a + nearVerts + 1;
    }
  }
  const nearGeo = new THREE.BufferGeometry();
  nearGeo.setAttribute("position", new THREE.BufferAttribute(nearPos, 3));
  nearGeo.setAttribute("normal", new THREE.BufferAttribute(nearNrm, 3));
  nearGeo.setIndex(new THREE.BufferAttribute(nearIndices, 1));
  nearGeo.computeBoundingSphere();
  const uNearCenter = uniform(new THREE.Vector4(0, 0, nearHalf, 0));

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  const uWet = uniform(0);
  const uSnow = uniform(0);
  const uAutumn = uniform(0);
  const uTime = uniform(0);
  const uReflClipY = uniform(-9999);
  const uPomStrength = uniform(1.0);
  const uWaterLevel = uniform(opts.waterLevel ?? -999);
  const uBedrockLayer = uniform(opts.bedrockLayer ?? 0);
  // Encode biome ground identity: [karst, lagoon, heath, windRad] (0 extra textures).
  const isKarst = opts.recipeId === "mediterraneanKarst" ? 1 : 0;
  const isLagoon = opts.recipeId === "palmLagoon" ? 1 : 0;
  const isHeath = opts.recipeId === "danishCoastalHeath" ? 1 : 0;
  const wRad = ((opts.windHeading ?? 225) * Math.PI) / 180;
  const uBiomeGround = uniform(new THREE.Vector4(isKarst, isLagoon, isHeath, wRad));
  const uIsRedwood = uniform(opts.recipeId === "coastRedwood" ? 1 : 0);
  const uWindDir = uniform(new THREE.Vector2(Math.sin(wRad), Math.cos(wRad)));

  // Shared race-free `.avif` PBR scan array bindings (`activeAlbedo` + `activeNormal` = 2 texture slots total).
  const placeholders = makePlaceholderRockArrays();
  const uScanOn = uniform(0);
  let activeAlbedo: THREE.DataArrayTexture = placeholders.albedo;
  let activeNormal: THREE.DataArrayTexture = placeholders.normal;
  const scanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleScanLayerLod = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">, lod: Float): Vec4 => {
    const tNode = texture(isNormal ? activeNormal : activeAlbedo, uvNode);
    scanNodes.push({ node: tNode, isNormal });
    return tNode.depth(layerNode).level(lod) as unknown as Vec4;
  };
  // LOD-0 scan sampler for non-uniform `If(...)` POM raymarch steps (0 extra texture bindings).
  const sampleScanLayerLod0 = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 =>
    sampleScanLayerLod(isNormal, uvNode, layerNode, float(0));
  // 2-tap stochastic dual-grid rotation breaks visible periodicity in close `.avif` scans with zero extra texture bindings.
  const sampleScanUntiledLod = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">, blend: Float, lod: Float): Vec4 => {
    const uvB = vec2(uvNode.y, uvNode.x.negate()).add(vec2(0.37, 0.71));
    return mix(sampleScanLayerLod(isNormal, uvNode, layerNode, lod), sampleScanLayerLod(isNormal, uvB, layerNode, lod), blend) as unknown as Vec4;
  };

  // Ref-counted 512x512x2 forest-floor & mossy-bark PBR scan array bindings (`activeFloorAlbedo` + `activeFloorNormal`).
  const floorPlaceholders = makePlaceholderBiomeFloorScans();
  const uFloorScanOn = uniform(0);
  let activeFloorAlbedo: THREE.DataArrayTexture = floorPlaceholders.albedo;
  let activeFloorNormal: THREE.DataArrayTexture = floorPlaceholders.normal;
  const floorScanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleFloorScanLod = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">, lod: Float): Vec4 => {
    const tNode = texture(isNormal ? activeFloorNormal : activeFloorAlbedo, uvNode);
    floorScanNodes.push({ node: tNode, isNormal });
    return tNode.depth(layerNode).level(lod) as unknown as Vec4;
  };
  const sampleFloorScanLod0 = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 =>
    sampleFloorScanLod(isNormal, uvNode, layerNode, float(0));

  let disposed = false;
  // (The rock scans are shared with the stand's rocks, held until `dispose`; the placeholders are the ground's own until then.)
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  let floorPlaceholdersOwned = true;
  let floorScanLease: { release(): void } | null = null;

  const rockReady: Promise<boolean> =
    opts.scans === false
      ? Promise.resolve(false)
      : acquireRockScanArrays().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          scanLease = lease;
          const arrays = lease.arrays;
          activeAlbedo = arrays.albedo;
          activeNormal = arrays.normal;
          for (const s of scanNodes) s.node.value = s.isNormal ? arrays.normal : arrays.albedo;
          uScanOn.value = 1;
          placeholders.albedo.dispose();
          placeholders.normal.dispose();
          placeholdersOwned = false;
          return true;
        });

  const floorReady: Promise<boolean> =
    opts.scans === false
      ? Promise.resolve(false)
      : acquireBiomeFloorScans().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          floorScanLease = lease;
          const arrays = lease.arrays;
          activeFloorAlbedo = arrays.albedo;
          activeFloorNormal = arrays.normal;
          for (const s of floorScanNodes) s.node.value = s.isNormal ? arrays.normal : arrays.albedo;
          uFloorScanOn.value = 1;
          floorPlaceholders.albedo.dispose();
          floorPlaceholders.normal.dispose();
          floorPlaceholdersOwned = false;
          return true;
        });

  const ready: Promise<boolean> = Promise.all([rockReady, floorReady]).then(([r, f]) => Boolean(r || f));

  const cosR = 0.7986;
  const sinR = 0.6018;
  const floorUvRotB = (p: Vec2): Vec2 => vec2(p.x.mul(cosR).sub(p.y.mul(sinR)), p.x.mul(sinR).add(p.y.mul(cosR))).mul(0.28);
  const floorUvRotMicro = (p: Vec2): Vec2 =>
    vec2(p.x.mul(-sinR).sub(p.y.mul(cosR)), p.x.mul(cosR).sub(p.y.mul(sinR))).mul(2.4);
  const evalRedwoodTrailMaskGpu = (p: Vec2): Float => {
    const cx = sin(p.y.mul(0.048).add(0.35)).mul(3.5).add(cos(p.y.mul(0.11).sub(0.4)).mul(1.4));
    const absD = abs(p.x.sub(cx));
    const hw = float(1.45).add(sin(p.y.mul(0.21)).mul(0.22)).add(cos(p.y.mul(0.47)).mul(0.12));
    const edgeFade = smoothstep(float(148), float(126), max(abs(p.x), abs(p.y)));
    return smoothstep(hw.add(0.28), hw.mul(0.40), absD).mul(edgeFade).mul(uIsRedwood);
  };

  const makeGroundColorNode = (isNear: boolean, baseNormalNode: Vec3) =>
    Fn(() => {
      Discard(positionWorld.y.lessThan(uReflClipY));

      const xz = vec2(positionWorld.x, positionWorld.z).toConst();
      if (!isNear) {
        const nearBox = max(abs(xz.x.sub(uNearCenter.x)), abs(xz.y.sub(uNearCenter.y)));
        Discard(uNearCenter.w.greaterThan(0.5).and(nearBox.lessThan(uNearCenter.z.sub(0.35))));
      }
      const n = normalize(baseNormalNode).toConst();

      const edaphic = substrate.sampleEdaphic(xz);
      const edMoist = edaphic.moisture.toConst();
      const edFert = edaphic.fertility.toConst();
      const edExpo = edaphic.exposure.toConst();
      const edPh = edaphic.soilPh.toConst();
      const litInfo = canopy.litterAt(xz);
      const litAmount = litInfo.litter.toConst();
      const litConifer = litInfo.coniferShare.toConst();
      const shelter = canopy.shelterAt(xz).toConst();
      const skyVis = canopy.skyAt(xz).toConst();
      const canopyTint = canopy.tintAt(xz).toConst();

      // Two scales of seamless tiling noise on XZ.
      const nBroad = texture(noiseTex, xz.div(23.0)).toConst();
      const nFine = texture(noiseTex, xz.div(3.4).add(vec2(0.17, 0.53))).toConst();
      const tileMix = smoothstep(float(0.28), float(0.72), nBroad.a).toConst();

      const micro = nFine.r.mul(0.6).add(nFine.g.mul(0.4)).toConst();
      const macro = nBroad.b.mul(0.65).add(nBroad.a.mul(0.35)).toConst();

      // Macro substrate weights, canopy shelter, grass stand feathering, and slope/snow masks at `xz`.
      const camDist = length(cameraPosition.sub(positionWorld)).toConst();
      const microFade = float(1).sub(smoothstep(float(45), float(95), camDist)).mul(max(uScanOn, uFloorScanOn)).toConst();
      const closeNoiseFade = float(1).sub(smoothstep(float(2.5), float(12.5), camDist)).toConst();
      const trailM = evalRedwoodTrailMaskGpu(xz).toConst();

      const lagoonDrySand = uBiomeGround.y.mul(smoothstep(float(0.76), float(0.32), edMoist)).toConst();
      const heathBlowSand = uBiomeGround.z.mul(smoothstep(float(0.4), float(0.76), edExpo)).mul(smoothstep(float(0.32), float(0.52), edPh)).toConst();
      const sandyShare = clamp(
        smoothstep(float(0.46), float(0.14), edFert)
          .mul(smoothstep(float(0.26), float(0.68), edExpo))
          .add(lagoonDrySand)
          .add(heathBlowSand),
        float(0),
        float(1),
      ).toConst();
      const peatyShare = clamp(
        smoothstep(float(0.42), float(0.16), edPh)
          .mul(smoothstep(float(0.4), float(0.82), edMoist).add(uBiomeGround.z.mul(0.28))),
        float(0),
        float(1),
      ).mul(float(1).sub(lagoonDrySand)).mul(float(1).sub(heathBlowSand)).toConst();
      const limestoneExpo = uBiomeGround.x.mul(smoothstep(float(0.55), float(0.24), edFert)).mul(smoothstep(float(0.35), float(0.8), edExpo)).toConst();

      const obs = (opts.obstacleAt ? opts.obstacleAt(xz) : float(0)).toConst();
      const driftBoost = clamp(obs.mul(0.75), float(0), float(0.55)).toConst();
      const duffNoise = nFine.g.mul(0.6).add(nBroad.b.mul(0.4)).sub(0.5).mul(0.32);
      const duffGate = smoothstep(float(0.32), float(0.62), clamp(shelter.add(driftBoost), float(0), float(1)));
      const sandyDuffSuppression = mix(
        float(1),
        smoothstep(float(0.62), float(0.86), shelter).mul(smoothstep(float(0.46), float(0.74), edMoist)),
        sandyShare,
      );
      const duffMask = smoothstep(float(0.16), float(0.62), clamp(litAmount.add(duffNoise).add(driftBoost.mul(0.5)), float(0), float(1)))
        .mul(duffGate)
        .mul(sandyDuffSuppression)
        .toConst();

      const collarMoss = smoothstep(float(0.52), float(0.82), litAmount).mul(smoothstep(float(0.28), float(0.68), nFine.r)).mul(0.62);
      const redwoodMoss = uIsRedwood
        .mul(smoothstep(float(0.22), float(0.65), shelter))
        .mul(smoothstep(float(0.26), float(0.62), macro))
        .mul(0.55);
      const mossSuit = clamp(
        smoothstep(float(0.34), float(0.82), edMoist)
          .mul(smoothstep(float(0.25), float(0.72), shelter))
          .mul(smoothstep(float(0.35), float(0.75), macro))
          .add(collarMoss)
          .add(redwoodMoss),
        float(0),
        float(1),
      ).mul(float(1).sub(trailM.mul(0.92))).toConst();

      const steep = smoothstep(float(0.87), float(0.77), n.y).toConst();
      const snowAmt = clamp(uSnow, float(0), float(1)).toConst();
      const elevSnowBoost = clamp(positionWorld.y.add(2).div(22), float(0), float(0.22));
      const cliffShed = smoothstep(float(0.58), float(0.76), n.y);
      const patchThresh = float(0.72).sub(snowAmt.mul(0.72)).sub(elevSnowBoost.mul(clamp(snowAmt.mul(3), float(0), float(1))));
      const patchSnow = smoothstep(patchThresh.sub(0.22), patchThresh.add(0.16), macro.mul(0.7).add(micro.mul(0.3)));
      const snowMask = clamp(patchSnow.mul(smoothstep(float(0.01), float(0.18), snowAmt)).mul(cliffShed), float(0), float(0.96)).toConst();

      // Feathered bare-to-grass border across 0.6 m and 1.55 m stand cells + base turf RGB from shared `grassTintTex` (0 duplicate cascades / 0 grass.groundColor loops).
      let standAvg: Float;
      let standWide: Float;
      let gRgb: Vec3;
      if (opts.grassTintTex && opts.grassMapBounds) {
        const gBounds = opts.grassMapBounds;
        const grassTintNode = texture(opts.grassTintTex);
        const gUv = clamp(
          vec2(xz.x.sub(gBounds[0]).mul(gBounds[2]), xz.y.sub(gBounds[1]).mul(gBounds[3])),
          vec2(0.001),
          vec2(0.999),
        ).toConst();
        const gTap = grassTintNode.sample(gUv).level(float(0)).toConst();
        const off06 = vec2(0.6 * gBounds[2], 0.6 * gBounds[3]);
        const aE = grassTintNode.sample(clamp(gUv.add(vec2(off06.x, 0)), vec2(0.001), vec2(0.999))).level(float(0)).a;
        const aW = grassTintNode.sample(clamp(gUv.sub(vec2(off06.x, 0)), vec2(0.001), vec2(0.999))).level(float(0)).a;
        const aN = grassTintNode.sample(clamp(gUv.add(vec2(0, off06.y)), vec2(0.001), vec2(0.999))).level(float(0)).a;
        const aS = grassTintNode.sample(clamp(gUv.sub(vec2(0, off06.y)), vec2(0.001), vec2(0.999))).level(float(0)).a;
        standAvg = gTap.a.mul(0.4).add(aE.add(aW).add(aN).add(aS).mul(0.15)).toConst();
        const standWideVar = standAvg.toVar();
        If(sandyShare.greaterThan(0.09), () => {
          const off155 = vec2(1.55 * gBounds[2], 1.55 * gBounds[3]);
          const wE = grassTintNode.sample(clamp(gUv.add(vec2(off155.x, 0)), vec2(0.001), vec2(0.999))).level(float(0)).a;
          const wW = grassTintNode.sample(clamp(gUv.sub(vec2(off155.x, 0)), vec2(0.001), vec2(0.999))).level(float(0)).a;
          const wN = grassTintNode.sample(clamp(gUv.add(vec2(0, off155.y)), vec2(0.001), vec2(0.999))).level(float(0)).a;
          const wS = grassTintNode.sample(clamp(gUv.sub(vec2(0, off155.y)), vec2(0.001), vec2(0.999))).level(float(0)).a;
          standWideVar.assign(standAvg.mul(0.4).add(wE.add(wW).add(wN).add(wS).mul(0.15)));
        });
        standWide = standWideVar.toConst();
        gRgb = gTap.rgb.toConst();
      } else {
        const m = map.sample(xz);
        const mE = map.sample(xz.add(vec2(0.6, 0)));
        const mW = map.sample(xz.add(vec2(-0.6, 0)));
        const mN = map.sample(xz.add(vec2(0, 0.6)));
        const mS = map.sample(xz.add(vec2(0, -0.6)));
        const inC = step(m.species, float(NO_GRASS - 0.5));
        standAvg = inC
          .mul(0.4)
          .add(step(mE.species, float(NO_GRASS - 0.5)).mul(0.15))
          .add(step(mW.species, float(NO_GRASS - 0.5)).mul(0.15))
          .add(step(mN.species, float(NO_GRASS - 0.5)).mul(0.15))
          .add(step(mS.species, float(NO_GRASS - 0.5)).mul(0.15))
          .toConst();
        standWide = standAvg;
        gRgb = vec3(0.085, 0.145, 0.042).toConst();
      }
      const inStand = smoothstep(float(0.18), float(0.82), standAvg.add(micro.sub(0.5).mul(0.28))).toConst();
      const hasGrass = inStand.mul(float(1).sub(smoothstep(float(0.86), float(0.78), n.y))).toConst();
      const needBareScans = hasGrass.lessThan(float(0.995)).toConst();

      const hitXZ = xz.toVar();
      const pomSelfShadow = float(1.0).toVar();
      const pomCavityAo = float(1.0).toVar();

      if (isNear) {
        // Distance-, slope-, grass-, and snow-gated 8-step Ground POM + 5-step sun self-shadowing (nearMesh only).
        const pomFade = float(1)
          .sub(smoothstep(float(8.5), float(15.0), camDist))
          .mul(uPomStrength)
          .mul(float(1).sub(steep.mul(0.85)))
          .mul(float(1).sub(hasGrass.mul(0.75)))
          .mul(float(1).sub(snowMask.mul(0.85)))
          .toConst();

        const sampleFloorHeightLod0 = (pXZ: Vec2): Float => {
          const nH = texture(noiseTex, pXZ.div(3.4).add(vec2(0.17, 0.53))).level(float(0));
          const procH = nH.r.mul(0.65).add(nH.g.mul(0.35));
          const mossH = smoothstep(float(0.14), float(0.84), sampleScanLayerLod0(true, pXZ.mul(1.15), int(MOSS_SCAN_LAYER)).b);
          const flH = smoothstep(float(0.05), float(0.40), sampleFloorScanLod0(true, pXZ.mul(0.68), int(WOODLAND_FLOOR_LAYER)).b);
          const sandH = sampleScanLayerLod0(true, pXZ.mul(0.75), int(3)).b;
          const organicH = mix(mossH, clamp(flH.add(mossH.mul(0.32).mul(mossSuit)), float(0), float(1)), uFloorScanOn.mul(max(duffMask, uIsRedwood)));
          const scanH = mix(organicH, sandH, sandyShare.mul(float(1).sub(duffMask)));
          const scanW = max(uScanOn, uFloorScanOn).mul(
            mix(float(0.52), float(0.88), max(max(mossSuit, duffMask), max(uIsRedwood, sandyShare.mul(float(1).sub(duffMask))))),
          );
          return mix(procH, scanH, scanW);
        };

        If(pomFade.greaterThan(0.01), () => {
          const tAxis = normalize(vec3(float(1), float(0), float(0)).sub(n.mul(n.x))).toConst();
          const bAxis = normalize(cross(tAxis, n)).toConst();
          const viewDirPom = normalize(cameraPosition.sub(positionWorld)).toConst();
          const vDotN = max(dot(viewDirPom, n), float(0.28));
          const reliefDepth = mix(float(0.048), float(0.022), sandyShare.mul(float(1).sub(duffMask))).mul(pomFade);
          const fullOffsetXZ = vec2(dot(viewDirPom, tAxis), dot(viewDirPom, bAxis)).div(vDotN).mul(reliefDepth).toConst();

          const hitFound = float(0.0).toVar();
          const hitP = xz.toVar();
          const prevP = xz.toVar();
          const prevH = sampleFloorHeightLod0(xz).toVar();
          const hitH = prevH.toVar();
          const prevDiff = float(1.0).sub(prevH).toVar();

          Loop({ start: int(1), end: int(8), type: "int", condition: "<=" }, ({ i }) => {
            const stepT = float(i).div(8.0);
            const layerH = float(1.0).sub(stepT);
            const tapP = xz.sub(fullOffsetXZ.mul(stepT)).toConst();
            const tapH = sampleFloorHeightLod0(tapP).toConst();
            const currDiff = layerH.sub(tapH).toConst();
            const crossed = hitFound.lessThan(0.5).and(currDiff.lessThanEqual(0.0));
            const alpha = clamp(prevDiff.div(max(prevDiff.sub(currDiff), float(1e-4))), float(0), float(1));
            hitP.assign(select(crossed, mix(prevP, tapP, alpha), hitP));
            hitH.assign(select(crossed, mix(prevH, tapH, alpha), hitH));
            hitFound.assign(select(crossed, float(1.0), hitFound));
            prevP.assign(tapP);
            prevH.assign(tapH);
            prevDiff.assign(currDiff);
          });
          hitXZ.assign(hitP);

          const sunDenom = max(dot(uSun, n), float(0.16));
          const sunOffsetXZ = vec2(dot(uSun, tAxis), dot(uSun, bAxis)).div(sunDenom).mul(float(0.082).mul(pomFade)).toConst();
          const maxHorizExcess = float(0.0).toVar();
          Loop({ start: int(1), end: int(5), type: "int", condition: "<=" }, ({ i }) => {
            const st = float(i).div(5.0);
            const sTapH = sampleFloorHeightLod0(hitP.add(sunOffsetXZ.mul(st)));
            const rayH = hitH.add(st.mul(0.56));
            maxHorizExcess.assign(max(maxHorizExcess, sTapH.sub(rayH)));
          });
          pomSelfShadow.assign(mix(float(1.0), float(0.38), clamp(maxHorizExcess.mul(2.85), float(0), float(1)).mul(pomFade)));
          pomCavityAo.assign(mix(float(1.0), mix(float(0.54), float(1.08), hitH), pomFade));
        });
      }

      const pHit = hitXZ.toConst();
      const scanLod = clamp(log2(max(camDist, float(1.0)).mul(0.25)), float(0.0), float(5.0)).toConst();

      // Sample close-range surface scans and micro details at `pHit` (explicit LOD, skipped under dense grass!).
      const nFineHitVar = nFine.toVar();
      if (isNear) {
        If(needBareScans, () => {
          nFineHitVar.assign(texture(noiseTex, pHit.div(3.4).add(vec2(0.17, 0.53))).level(scanLod));
        });
      }
      const nFineHit = nFineHitVar.toConst();
      const microHit = (isNear ? nFineHit.r.mul(0.6).add(nFineHit.g.mul(0.4)) : micro).toConst();

      const sandScanSrgbVar = vec3(0.36, 0.31, 0.22).toVar();
      const sandScanNrmVar = vec4(0.5, 0.5, 0.5, 1.0).toVar();
      If(needBareScans.or(sandyShare.greaterThan(0.09)).and(uScanOn.greaterThan(0.5)), () => {
        const sandUv = pHit.mul(0.75);
        sandScanSrgbVar.assign(sampleScanUntiledLod(false, sandUv, int(3), tileMix, scanLod).rgb);
        sandScanNrmVar.assign(sampleScanUntiledLod(true, sandUv, int(3), tileMix, scanLod));
      });
      const sandScanSrgb = sandScanSrgbVar.toConst();
      const sandScanNrm = sandScanNrmVar.toConst();
      const sandLin = pow(max(sandScanSrgb, vec3(0.01)), vec3(2.2));
      const coralSand = vec3(0.48, 0.43, 0.32);
      const silverSand = vec3(0.41, 0.4, 0.36);
      const stdSand = vec3(0.36, 0.31, 0.22);
      const sandTarget = mix(mix(stdSand, coralSand, uBiomeGround.y), silverSand, uBiomeGround.z);
      const sandLum = max(dot(sandLin, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
      const sandGrain = clamp(float(0.76).add(sandLum.mul(1.15)), float(0.72), float(1.26));
      const sandMatched = mix(sandLin, sandTarget.mul(sandGrain), float(0.9));
      const sandProc = sandTarget.mul(float(0.9).add(microHit.mul(0.2)));
      const sandCol = mix(sandProc, sandMatched.mul(float(0.92).add(macro.mul(0.18))), uScanOn).toConst();

      const snowAlb = vec3(0.86, 0.89, 0.95).mul(float(0.95).add(micro.mul(0.1))).toConst();
      const hasWater = step(float(-900), uWaterLevel).toConst();
      const aboveWater = positionWorld.y.sub(uWaterLevel).toConst();
      const shoreNoise = macro.mul(0.62).add(micro.mul(0.38));
      const shorePocket = smoothstep(float(0.25), float(0.75), shoreNoise).toConst();
      const wetReach = mix(float(0.14), float(0.46), shorePocket);
      const wetShore = smoothstep(wetReach, float(-0.04), aboveWater).mul(hasWater).toConst();
      const capDark = smoothstep(float(0.18), float(-0.03), aboveWater).mul(hasWater).toConst();
      const wrackBand = smoothstep(float(0.08), float(0.18), aboveWater).mul(smoothstep(float(0.32), float(0.2), aboveWater)).mul(smoothstep(float(0.45), float(0.75), nFine.g)).mul(hasWater).toConst();
      const slopeGentle = smoothstep(float(0.82), float(0.96), n.y).toConst();
      const beachBand = smoothstep(mix(float(0.32), float(0.95), shorePocket), float(0.06), aboveWater)
        .mul(slopeGentle)
        .mul(smoothstep(float(0.9), float(0.3), edMoist))
        .mul(hasWater)
        .toConst();
      const underwaterWash = smoothstep(float(0.12), float(-0.35), aboveWater).mul(hasWater).mul(0.68).toConst();
      const shoreSandMix = clamp(max(beachBand.mul(0.85), underwaterWash), float(0), float(0.92)).toConst();

      const bumpMeso = vec3(nBroad.r.sub(0.5), float(0), nBroad.g.sub(0.5)).mul(0.16).mul(float(1).sub(steep)).toConst();
      const nGrass = normalize(n.add(bumpMeso.mul(0.42))).toConst();
      const sunLeft = (opts.sunAt ? opts.sunAt(xz, positionWorld.y) : trees.sunAt(xz)).toConst();

      // Bare ground, duff, moss, scree, triplanar cliff, shoreline, and underwater caustics: skipped cleanly on 100%-covered grass pixels!
      const bareLitVar = vec3(0.0, 0.0, 0.0).toVar();
      If(needBareScans, () => {
        const peatCol = mix(vec3(0.065, 0.048, 0.036), vec3(0.048, 0.032, 0.021), uBiomeGround.z).mul(float(0.82).add(microHit.mul(0.35))).toConst();
        const terraRossaCol = vec3(0.32, 0.145, 0.082).mul(float(0.82).add(microHit.mul(0.36)));

        const flSrgbVar = vec3(0.14, 0.10, 0.072).toVar();
        const flNrmXYVar = vec2(0.0, 0.0).toVar();
        If(uFloorScanOn.greaterThan(0.5).and(duffMask.greaterThan(0.01).or(uIsRedwood.greaterThan(0.5))), () => {
          const fBlendHit = smoothstep(float(-0.5), float(0.5), sin(pHit.x.mul(0.45)).mul(cos(pHit.y.mul(0.41)))).toConst();
          const flAlbMacro = mix(
            sampleFloorScanLod(false, pHit.mul(0.68), int(WOODLAND_FLOOR_LAYER), scanLod).rgb,
            sampleFloorScanLod(false, floorUvRotB(pHit), int(WOODLAND_FLOOR_LAYER), scanLod).rgb,
            fBlendHit,
          ).toConst();
          flSrgbVar.assign(
            mix(
              flAlbMacro,
              flAlbMacro.mul(0.48).add(sampleFloorScanLod(false, floorUvRotMicro(pHit), int(WOODLAND_FLOOR_LAYER), scanLod).rgb.mul(0.52)),
              closeNoiseFade.mul(0.52),
            ),
          );
          const flNrmMacro = mix(
            sampleFloorScanLod(true, pHit.mul(0.68), int(WOODLAND_FLOOR_LAYER), scanLod).xy,
            sampleFloorScanLod(true, floorUvRotB(pHit), int(WOODLAND_FLOOR_LAYER), scanLod).xy,
            fBlendHit,
          ).toConst();
          flNrmXYVar.assign(
            flNrmMacro
              .sub(0.5)
              .mul(2.0)
              .add(sampleFloorScanLod(true, floorUvRotMicro(pHit), int(WOODLAND_FLOOR_LAYER), scanLod).xy.sub(0.5).mul(closeNoiseFade.mul(1.22))),
          );
        });
        const flLin = pow(max(flSrgbVar, vec3(0.004)), vec3(2.2)).toConst();
        const flNrmXY = flNrmXYVar.toConst();

        const redwoodFloorScan = mix(flLin.mul(vec3(0.62, 0.44, 0.30)), flLin.mul(vec3(1.48, 0.88, 0.52)), trailM).toConst();
        const redwoodTrailProc = mix(vec3(0.088, 0.052, 0.030), vec3(0.20, 0.105, 0.056), trailM).mul(float(0.82).add(macro.mul(0.36)));
        const redwoodTrailCol = mix(redwoodTrailProc, redwoodFloorScan, uFloorScanOn);
        const loamBaseRaw = vec3(0.14, 0.1, 0.072).mul(float(0.84).add(macro.mul(0.32)));
        const loamBase = mix(loamBaseRaw, redwoodTrailCol, uIsRedwood);
        const loamCol = mix(loamBase, terraRossaCol, uBiomeGround.x.mul(smoothstep(float(0.22), float(0.62), edFert.add(edMoist.mul(0.5)))));

        const karstPavement = vec3(0.48, 0.45, 0.39).mul(float(0.84).add(microHit.mul(0.28)));
        const mineral = mix(mix(mix(loamCol, peatCol, peatyShare), sandCol, sandyShare), karstPavement, limestoneExpo.mul(0.78)).toConst();

        const mossUv = pHit.mul(1.15);
        const hitMicroUv = vec2(pHit.y.mul(2.55).sub(pHit.x.mul(1.1)), pHit.x.mul(2.55).add(pHit.y.mul(1.1)));
        const bedLayer = int(uBedrockLayer);
        const mossScanSrgbVar = vec3(0.095, 0.165, 0.045).toVar();
        const mossScanNrmVar = vec4(0.5, 0.5, 0.5, 1.0).toVar();
        const mossMicroSrgbVar = vec3(0.095, 0.165, 0.045).toVar();
        const mossMicroNrmVar = vec4(0.5, 0.5, 0.5, 1.0).toVar();
        const bedMicroSrgbVar = vec3(0.19, 0.185, 0.17).toVar();
        const bedMicroNrmVar = vec4(0.5, 0.5, 0.5, 1.0).toVar();
        const screeScanVar = vec3(0.19, 0.185, 0.17).toVar();
        const screeBand = smoothstep(float(0.905), float(0.86), n.y).mul(smoothstep(float(0.81), float(0.855), n.y)).toConst();
        If(uScanOn.greaterThan(0.5), () => {
          mossScanSrgbVar.assign(sampleScanUntiledLod(false, mossUv, int(MOSS_SCAN_LAYER), tileMix, scanLod).rgb);
          mossScanNrmVar.assign(sampleScanUntiledLod(true, mossUv, int(MOSS_SCAN_LAYER), tileMix, scanLod));
          mossMicroSrgbVar.assign(sampleScanLayerLod(false, hitMicroUv, int(MOSS_SCAN_LAYER), scanLod).rgb);
          mossMicroNrmVar.assign(sampleScanLayerLod(true, hitMicroUv, int(MOSS_SCAN_LAYER), scanLod));
          bedMicroSrgbVar.assign(sampleScanLayerLod(false, pHit.mul(2.1), bedLayer, scanLod).rgb);
          bedMicroNrmVar.assign(sampleScanLayerLod(true, pHit.mul(2.1), bedLayer, scanLod));
          If(screeBand.greaterThan(0.005).or(shoreSandMix.greaterThan(0.005)), () => {
            screeScanVar.assign(pow(max(sampleScanLayerLod(false, pHit.mul(0.85), bedLayer, scanLod).rgb, vec3(0.01)), vec3(2.2)));
          });
        });
        const mossScanSrgb = mossScanSrgbVar.toConst();
        const mossScanNrm = mossScanNrmVar.toConst();
        const mossMicroSrgb = mossMicroSrgbVar.toConst();
        const mossMicroNrm = mossMicroNrmVar.toConst();
        const bedMicroSrgb = bedMicroSrgbVar.toConst();
        const bedMicroNrm = bedMicroNrmVar.toConst();

        const mossLin = pow(max(mossScanSrgb, vec3(0.01)), vec3(2.2));
        const mossMicroL = dot(mossMicroSrgb, vec3(0.2126, 0.7152, 0.0722));
        const bedMicroL = dot(bedMicroSrgb, vec3(0.2126, 0.7152, 0.0722));
        const scanDetail = mix(
          smoothstep(float(0.10), float(0.52), mossMicroL),
          smoothstep(float(0.14), float(0.56), bedMicroL),
          float(0.45).mul(float(1).sub(duffMask.mul(0.5))),
        );
        const nMicroA = texture(noiseTex, pHit.mul(4.8)).level(scanLod).toConst();
        const nMicroB = texture(noiseTex, vec2(pHit.y.mul(8.6), pHit.x.negate().mul(7.9))).level(scanLod).toConst();
        const needleGrain = clamp(
          float(0.44).add(scanDetail.mul(0.88).mul(uScanOn)).add(nMicroA.r.mul(0.38)).sub(nMicroB.g.mul(0.28)),
          float(0.36),
          float(1.56),
        );
        const closeMicroMod = mix(float(1.0), needleGrain, closeNoiseFade.mul(0.92)).toConst();
        const floorCavity = mix(float(1), float(0.72).add(mossScanNrm.a.mul(0.42)), uScanOn).toConst();

        const leafHueVar = smoothstep(float(0.35), float(0.78), nFineHit.b);
        const leafBase = mix(vec3(0.15, 0.082, 0.042), vec3(0.26, 0.145, 0.048), leafHueVar.mul(float(0.45).add(uAutumn.mul(0.55))));
        const leafDuff = leafBase.mul(float(0.76).add(microHit.mul(0.44))).mul(floorCavity);
        const pineNeedlesBase = mix(vec3(0.11, 0.068, 0.036), vec3(0.23, 0.14, 0.052), smoothstep(float(0.38), float(0.82), nFineHit.a).mul(float(0.45).add(uAutumn.mul(0.55)).add(uBiomeGround.x.mul(0.35))));
        const redwoodNeedles = mix(vec3(0.068, 0.040, 0.022), vec3(0.155, 0.088, 0.044), smoothstep(float(0.34), float(0.82), nFineHit.a));
        const pineNeedles = mix(pineNeedlesBase, redwoodNeedles, uIsRedwood);
        const palmChaff = vec3(0.41, 0.35, 0.23).mul(float(0.86).add(microHit.mul(0.28))).mul(floorCavity);
        const needleDuff = mix(pineNeedles.mul(floorCavity), palmChaff, uBiomeGround.y);
        const duffCol = mix(leafDuff, needleDuff, clamp(litConifer.add(uBiomeGround.y), float(0), float(1)));

        const nTwigA = texture(noiseTex, vec2(pHit.x.mul(1.85).add(pHit.y.mul(0.75)), pHit.y.mul(0.28).sub(pHit.x.mul(0.14)))).level(scanLod).toConst();
        const twigMask = smoothstep(float(0.66), float(0.88), nTwigA.r).mul(smoothstep(float(0.52), float(0.85), nFineHit.g)).mul(duffMask).mul(float(1).sub(sandyShare.mul(0.85)));
        const coneCell = texture(noiseTex, pHit.mul(3.9)).level(scanLod).b;
        const coneMask = smoothstep(float(0.82), float(0.93), coneCell).mul(litConifer).mul(duffMask).mul(float(1).sub(sandyShare.mul(0.85)));
        const duffColRichProc = mix(mix(duffCol, vec3(0.062, 0.042, 0.026), twigMask.mul(0.76)), vec3(0.052, 0.032, 0.018), coneMask.mul(0.72))
          .mul(mix(float(1.0), closeMicroMod, float(1).sub(sandyShare)));
        const stdScannedDuff = flLin
          .mul(mix(vec3(0.88, 0.72, 0.52), vec3(1.18, 0.78, 0.36), uAutumn.mul(0.75)))
          .mul(float(0.72).add(macro.mul(0.46)));
        const duffColScanned = mix(
          mix(duffColRichProc, stdScannedDuff, uFloorScanOn.mul(float(1).sub(uBiomeGround.y)).mul(0.72)),
          redwoodFloorScan,
          uIsRedwood.mul(uFloorScanOn),
        );
        const duffColRich = mix(duffColRichProc, duffColScanned, uFloorScanOn).toConst();
        const withDuff = mix(mineral.mul(mix(float(1.0), closeMicroMod, uIsRedwood.mul(float(1).sub(uFloorScanOn)))), duffColRich, duffMask.mul(float(1).sub(trailM.mul(0.85))).mul(0.94));

        const mossProc = vec3(0.095, 0.165, 0.045).mul(float(0.82).add(microHit.mul(0.35)));
        const mossColBase = mix(mossProc, mossLin.mul(float(0.85).add(macro.mul(0.28))), uScanOn);
        const mossCol = mix(mossColBase, mossColBase.mul(vec3(0.82, 1.04, 0.62)), uIsRedwood).toConst();
        const organicFloor = mix(withDuff, mossCol, mossSuit.mul(0.82)).toConst();

        const mossNrmBlend = mix(
          mossScanNrm.rg.mul(0.52).add(mossMicroNrm.rg.mul(0.48)),
          bedMicroNrm.rg,
          uIsRedwood.mul(float(1).sub(mossSuit)).mul(0.55),
        );
        const floorNrmOff = mix(mossNrmBlend, sandScanNrm.rg, sandyShare.mul(float(1).sub(duffMask))).mul(2).sub(1);
        const floorNrmScanned = mix(
          floorNrmOff,
          flNrmXY,
          uFloorScanOn.mul(max(duffMask, uIsRedwood)).mul(float(1).sub(mossSuit.mul(0.55))).mul(float(1).sub(sandyShare)),
        );
        const bumpFloor = vec3(floorNrmScanned.x, float(0), floorNrmScanned.y).mul(
          mix(float(0.75), float(1.10), max(max(duffMask, mossSuit), uIsRedwood)),
        ).toConst();

        const screeProc = vec3(0.19, 0.185, 0.17).mul(float(0.76).add(micro.mul(0.42)));
        const screeCol = mix(screeProc, screeScanVar.mul(float(0.78).add(microHit.mul(0.36))), uScanOn).toConst();
        const withScree = mix(organicFloor, screeCol, screeBand.mul(0.84)).toConst();

        const rockBaseVar = vec3(0.18, 0.175, 0.17).toVar();
        const rockColVar = vec3(0.18, 0.175, 0.17).toVar();
        const bumpRockVar = vec3(0.0, 0.0, 0.0).toVar();

        If(steep.greaterThan(0.005), () => {
          const triAbs = pow(abs(n), vec3(4)).add(vec3(1e-4)).toConst();
          const triW = triAbs.div(triAbs.x.add(triAbs.y).add(triAbs.z)).toConst();
          const triLod = clamp(log2(max(camDist, float(1.0)).mul(0.28)), float(0.0), float(5.0)).toConst();
          const nCliffYZ = texture(noiseTex, vec2(positionWorld.z, positionWorld.y).div(4.2)).level(triLod);
          const nCliffXY = texture(noiseTex, vec2(positionWorld.x, positionWorld.y).div(4.2)).level(triLod);
          const nTri = nCliffYZ.mul(triW.x).add(nFine.mul(triW.y)).add(nCliffXY.mul(triW.z)).toConst();
          const triGrain = nTri.r.mul(0.58).add(nTri.g.mul(0.42));

          const pTri = positionWorld.mul(0.28).toConst();
          const rockUvX = vec2(pTri.z, pTri.y);
          const rockUvY = pHit.mul(0.28);
          const rockUvZ = vec2(pTri.x, pTri.y);

          const rAlbX = sampleScanLayerLod(false, rockUvX, bedLayer, triLod).toConst();
          const rAlbY = sampleScanUntiledLod(false, rockUvY, bedLayer, tileMix, triLod).toConst();
          const rAlbZ = sampleScanLayerLod(false, rockUvZ, bedLayer, triLod).toConst();
          const rockScanLin = pow(max(rAlbX.rgb.mul(triW.x).add(rAlbY.rgb.mul(triW.y)).add(rAlbZ.rgb.mul(triW.z)), vec3(0.01)), vec3(2.2)).toConst();

          const rNrmX = sampleScanLayerLod(true, rockUvX, bedLayer, triLod).toConst();
          const rNrmY = sampleScanUntiledLod(true, rockUvY, bedLayer, tileMix, triLod).toConst();
          const rNrmZ = sampleScanLayerLod(true, rockUvZ, bedLayer, triLod).toConst();
          const rockCavity = rNrmX.a.mul(triW.x).add(rNrmY.a.mul(triW.y)).add(rNrmZ.a.mul(triW.z));

          const rxOff = rNrmX.rg.mul(2).sub(1);
          const ryOff = rNrmY.rg.mul(2).sub(1);
          const rzOff = rNrmZ.rg.mul(2).sub(1);
          bumpRockVar.assign(
            vec3(float(0), rxOff.y, rxOff.x)
              .mul(triW.x)
              .add(vec3(ryOff.x, float(0), ryOff.y).mul(triW.y))
              .add(vec3(rzOff.x, rzOff.y, float(0)).mul(triW.z))
              .mul(1.15),
          );

          const tiltedY = positionWorld.y.mul(1.85).add(positionWorld.x.mul(0.14)).add(positionWorld.z.mul(0.11)).add(nBroad.r.mul(1.9));
          const strataWave = sin(tiltedY.mul(6.283)).mul(0.5).add(0.5);
          const cleftShadow = float(1).sub(smoothstep(float(0.28), float(0.08), abs(nTri.b.sub(0.5))).mul(0.28));
          const rockTarget = vec3(0.18, 0.175, 0.17);
          const rockScanLum = max(dot(rockScanLin, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
          const rockScanMatched = rockScanLin.mul(mix(vec3(1, 1, 1), rockTarget.div(rockScanLum), float(0.45)));
          const rockBaseProc = rockTarget.mul(float(0.72).add(strataWave.mul(0.28)).add(triGrain.mul(0.24))).mul(cleftShadow);
          const rockBaseScan = rockScanMatched.mul(float(0.78).add(strataWave.mul(0.24))).mul(float(0.68).add(rockCavity.mul(0.44))).mul(cleftShadow);
          const rockBase = mix(rockBaseProc, rockBaseScan, uScanOn).toConst();
          rockBaseVar.assign(rockBase);
          const lichPatch = smoothstep(float(0.56), float(0.78), nTri.a).mul(0.42);
          rockColVar.assign(mix(rockBase, vec3(0.29, 0.28, 0.19), lichPatch));
        });
        const rockBase = rockBaseVar.toConst();
        const rockCol = rockColVar.toConst();
        const bumpRock = bumpRockVar.toConst();
        const rockAndFloor = mix(withScree, rockCol, steep);

        const shoreWashedVar = rockAndFloor.toVar();
        const pebbleBumpVar = vec3(0.0, 0.0, 0.0).toVar();
        If(shoreSandMix.greaterThan(0.005), () => {
          const pebbleA = texture(noiseTex, pHit.mul(2.4)).level(scanLod).r.toConst();
          const pebbleB = texture(noiseTex, vec2(pHit.y.mul(4.9), pHit.x.mul(-5.3))).level(scanLod).g.toConst();
          const shingleCell = smoothstep(float(0.42), float(0.88), pebbleA.mul(0.6).add(pebbleB.mul(0.4)));
          const shingleCol = mix(screeCol.mul(0.76), screeCol.mul(1.28), shingleCell);
          const bankMaterial = mix(
            sandCol.mul(float(0.88).add(shingleCell.mul(0.2))),
            mix(shingleCol, peatCol, peatyShare.mul(0.72)),
            float(1).sub(sandyShare).mul(float(0.55).add(shorePocket.mul(0.35))),
          );
          shoreWashedVar.assign(
            mix(
              rockAndFloor,
              mix(bankMaterial, vec3(0.055, 0.042, 0.028), wrackBand.mul(0.55)).mul(mix(float(1.0), float(0.82), smoothstep(float(0.18), float(-0.3), aboveWater))),
              shoreSandMix,
            ),
          );
          pebbleBumpVar.assign(vec3(pebbleA.sub(0.5), float(0), pebbleB.sub(0.5)).mul(0.28).mul(shoreSandMix).mul(float(1).sub(capDark.mul(0.5))).mul(microFade));
        });
        const shoreWashed = shoreWashedVar.toConst();
        const pebbleBump = pebbleBumpVar.toConst();
        const bareAlbedo = mix(shoreWashed, snowAlb, snowMask)
          .mul(float(1).sub(uWet.mul(float(1).sub(snowMask)).mul(0.28)))
          .mul(float(1).sub(wetShore.mul(float(1).sub(snowMask)).mul(0.26)))
          .mul(float(1).sub(capDark.mul(float(1).sub(snowMask)).mul(0.34)))
          .toConst();

        const crossWind = pHit.x.mul(uWindDir.y.negate()).add(pHit.y.mul(uWindDir.x));
        const windWarp = sin(crossWind.mul(1.4).add(nBroad.r.mul(5.2))).mul(3.6).add(nFineHit.r.mul(4.2));
        const windPhase = dot(pHit, uWindDir).mul(32.0).add(windWarp);
        const closeSandFade = float(1).sub(smoothstep(float(2.2), float(8.0), camDist));
        const sandRippleMask = clamp(
          sandyShare
            .mul(float(1).sub(hasGrass))
            .mul(smoothstep(float(0.12), float(0.55), aboveWater))
            .mul(float(1).sub(duffMask))
            .mul(uBiomeGround.y.add(uBiomeGround.z.mul(0.75))),
          float(0),
          float(1),
        )
          .mul(microFade)
          .mul(closeSandFade);
        const rippleSlope = sin(windPhase).mul(0.055).mul(sandRippleMask);
        const sandRippleBump = vec3(uWindDir.x.mul(rippleSlope), float(0), uWindDir.y.mul(rippleSlope));
        const nPerturbed = normalize(n.add(mix(bumpFloor, bumpRock, steep).mul(microFade)).add(bumpMeso).add(pebbleBump).add(sandRippleBump)).toConst();
        const ndl = max(dot(nPerturbed, uSun), float(0)).toConst();
        const bareDayLight = mix(uShadeTint.mul(skyVis), uSunTint, ndl.mul(sunLeft).mul(pomSelfShadow)).toConst();
        const bareAo = mix(float(1.0), pomCavityAo, float(1).sub(snowMask)).toConst();
        const viewDir = normalize(cameraPosition.sub(positionWorld));
        const halfVec = normalize(uSun.add(viewDir));
        const wetSheen = pow(max(dot(nPerturbed, halfVec), float(0)), float(36)).mul(clamp(uWet.add(wetShore.mul(0.7)), float(0), float(1))).mul(sunLeft).mul(float(1).sub(duffMask.mul(0.68))).mul(0.16).toConst();

        const causticLightVar = vec3(0.0, 0.0, 0.0).toVar();
        If(hasWater.greaterThan(0.5).and(aboveWater.lessThan(-0.02)).and(snowMask.lessThan(0.95)), () => {
          const subDepth = max(aboveWater.negate(), float(0));
          const cUvA = xz.mul(0.065).add(vec2(uTime.mul(0.022), uTime.mul(-0.017))).add(nFine.rg.sub(0.5).mul(0.08));
          const cUvB = vec2(xz.y.mul(0.072), xz.x.negate().mul(0.068)).add(vec2(uTime.mul(-0.019), uTime.mul(0.024)));
          const cWaveA = abs(texture(noiseTex, cUvA).level(float(0)).r.sub(0.5)).mul(2);
          const cWaveB = abs(texture(noiseTex, cUvB).level(float(0)).g.sub(0.5)).mul(2);
          const causticCell = pow(clamp(float(1).sub(min(cWaveA, cWaveB)), float(0), float(1)), float(5));
          const sunHigh = smoothstep(float(0.18), float(0.65), uSun.y);
          const causticMask = smoothstep(float(-0.03), float(-0.16), aboveWater)
            .mul(exp(subDepth.negate().mul(1.8)))
            .mul(sunLeft)
            .mul(ndl)
            .mul(sunHigh)
            .mul(float(1).sub(snowMask))
            .mul(hasWater);
          causticLightVar.assign(bareAlbedo.mul(uSunTint).mul(causticCell.mul(causticMask).mul(0.55)));
        });
        const causticLight = causticLightVar.toConst();

        const bareLitBase = bareAlbedo.mul(bareAo).mul(canopyTint).mul(bareDayLight).add(uSunTint.mul(wetSheen)).add(causticLight).toConst();
        const onDryLand = smoothstep(float(-0.02), float(0.18), aboveWater).mul(hasWater).add(float(1).sub(hasWater));
        const gritSeed = nFineHit.r.mul(0.58).add(nTwigA.g.mul(0.42));
        const pebbleSpeck = smoothstep(float(0.56), float(0.84), gritSeed).mul(float(1).sub(snowMask)).mul(onDryLand);
        const rutGravelMask = clamp(
          float(1)
            .sub(inStand)
            .mul(slopeGentle)
            .mul(float(1).sub(beachBand))
            .mul(float(1).sub(smoothstep(float(0.15), float(0.38), sandyShare)))
            .mul(0.48),
          float(0),
          float(1),
        ).toConst();
        const pebbleAlb = mix(screeCol.mul(0.95), rockBase.mul(1.08), nTwigA.b);
        const bridgedBare = mix(bareAlbedo, mix(pebbleAlb, duffColRich, smoothstep(float(0.15), float(0.55), shelter)), clamp(pebbleSpeck.mul(rutGravelMask), float(0), float(0.65)));
        bareLitVar.assign(mix(bareLitBase, bridgedBare.mul(bareAo).mul(canopyTint).mul(bareDayLight).add(uSunTint.mul(wetSheen)).add(causticLight), rutGravelMask));
      });
      const bareLit = bareLitVar.toConst();

      // Lightweight turf shading matching CBT_RENDER_WGSL & webgpu-grass (reuses `sunLeft`, zero duplicate cascades/loops).
      const grassLitVar = bareLit.toVar();
      If(hasGrass.greaterThan(0.005), () => {
        const grassBase = pow(max(gRgb, vec3(0.002)), vec3(2.2));
        const wetLush = smoothstep(float(0.48), float(0.86), edMoist).mul(float(0.45).add(edFert.mul(0.55)));
        const drySun = smoothstep(float(0.44), float(0.12), edMoist).mul(float(0.4).add(edExpo.mul(0.6)));
        const acidic = smoothstep(float(0.4), float(0.16), edPh);
        const foliarTint = mix(
          mix(mix(vec3(1, 1, 1), vec3(0.84, 1.09, 0.92), wetLush), vec3(1.16, 1.02, 0.74), drySun),
          vec3(1.05, 0.95, 0.86),
          acidic.mul(0.55),
        );
        const grassSnowTint = mix(vec3(1, 1, 1), vec3(2.15, 0.88, 2.35), clamp(snowAmt.mul(0.85), float(0), float(0.75)));
        const steepG = normalize(vec3(nGrass.x.mul(2.6), nGrass.y, nGrass.z.mul(2.6)));
        const grassLitFac = clamp(float(0.62).add(dot(steepG, uSun).sub(uSun.y).mul(1.25)), float(0), float(1));
        const grassLight = mix(uShadeTint, uSunTint, grassLitFac);
        const flatLight = mix(uShadeTint, uSunTint, float(0.62));
        const inShadeCol = uShadeTint.div(max(flatLight, vec3(0.01)));
        const grassTone = grassBase.mul(canopyTint).mul(foliarTint).mul(grassSnowTint).mul(float(0.93).add(macro.mul(0.14)));
        const grassColRaw = grassTone.mul(grassLight).mul(mix(inShadeCol, vec3(1, 1, 1), sunLeft)).mul(skyVis);

        const drySandUnderTurf = clamp(
          smoothstep(float(0.12), float(0.42), sandyShare).mul(smoothstep(float(0.74), float(0.30), edMoist)),
          float(0),
          float(1),
        );
        const borderSand = float(1).sub(smoothstep(float(0.18), float(0.92), standWide));
        const sandFloorMix = clamp(
          max(drySandUnderTurf.mul(0.95), smoothstep(float(0.10), float(0.34), sandyShare).mul(borderSand).mul(0.97)),
          float(0),
          float(0.97),
        );
        const turfDayLight = mix(uShadeTint.mul(skyVis), uSunTint, max(dot(nGrass, uSun), float(0)).mul(sunLeft));
        const sandSurfaceLit = sandCol.mul(canopyTint).mul(turfDayLight).mul(float(1).sub(wetShore.mul(0.24)));
        const grassMixedSand = mix(grassColRaw, sandSurfaceLit, sandFloorMix);
        const snowLit = snowAlb.mul(turfDayLight);
        grassLitVar.assign(mix(grassMixedSand, snowLit, clamp(snowMask.mul(smoothstep(float(0.25), float(0.78), snowMask)), float(0), float(0.92))));
      });
      const grassLit = grassLitVar.toConst();

      // Substrate contact AO darkening right around boulder collars and veteran root flares (0 extra textures).
      const groundContactAo = mix(float(1.0), float(0.46), clamp(obs.mul(0.9), float(0), float(0.85)));
      const combined = mix(bareLit, grassLit, clamp(hasGrass, 0, 1)).mul(groundContactAo);
      const airCol = atmosphere.air(combined, positionWorld) as Vec3;
      if (opts.vsmDebugAt) {
        const dbg = opts.vsmDebugAt(positionWorld).toConst();
        return vec4(mix(airCol, dbg.rgb, dbg.a), 1);
      }
      return vec4(airCol, 1);
    })();

  const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  mat.colorNode = makeGroundColorNode(false, normalWorld);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "biome-ground";
  mesh.receiveShadow = false;

  // Camera-centered 2-zone graded (0.25 m inner / 0.50 m outer) displaced near-terrain patch carving
  // real 3D redwood trail ruts & mossy/woodland floor mounds while outer mesh handles `> 10 m`.
  const nearMat = new THREE.MeshBasicNodeMaterial({
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const localX = positionLocal.x;
  const localZ = positionLocal.z;
  const worldXZ = vec2(uNearCenter.x.add(localX), uNearCenter.y.add(localZ));
  const sub = substrate.sample(worldXZ);
  const edgeDist = max(abs(localX), abs(localZ));
  const edgeFade = float(1).sub(smoothstep(uNearCenter.z.sub(3.5), uNearCenter.z.sub(1.0), edgeDist));
  const dispStrength = clamp(uPomStrength, float(0), float(1.25)).mul(edgeFade);
  const hasWaterV = step(float(-900), uWaterLevel);
  const dryOk = select(hasWaterV.greaterThan(0.5), smoothstep(float(0.08), float(0.45), sub.height.sub(uWaterLevel)), float(1));
  const slopeOk = smoothstep(float(0.74), float(0.90), sub.normal.y);
  const shelterV = canopy.shelterAt(worldXZ);
  const edV = substrate.sampleEdaphic(worldXZ);
  const woodlandW = clamp(shelterV.mul(0.75).add(edV.moisture.mul(0.25)).add(uIsRedwood.mul(0.35)), float(0), float(1));
  const hummockAmp = mix(float(0.022), float(0.060), woodlandW);
  const macroMask = dryOk.mul(slopeOk).mul(dispStrength);
  const evalMacroDisp = (pXZ: Vec2): { disp: Float; trailCore: Float } => {
    const cx = sin(pXZ.y.mul(0.048).add(0.35)).mul(3.5).add(cos(pXZ.y.mul(0.11).sub(0.4)).mul(1.4));
    const absD = abs(pXZ.x.sub(cx));
    const hw = float(1.45).add(sin(pXZ.y.mul(0.21)).mul(0.22)).add(cos(pXZ.y.mul(0.47)).mul(0.12));
    const trailEdge = smoothstep(float(148), float(126), max(abs(pXZ.x), abs(pXZ.y)));
    const rutTrack = exp(pow(absD.sub(0.56).div(0.26), float(2)).negate());
    const centerCrown = exp(pow(absD.div(0.26), float(2)).negate());
    const vergeBerm = exp(pow(absD.sub(hw.mul(1.02)).div(0.48), float(2)).negate());
    const nTrail = texture(noiseTex, pXZ.mul(0.18).add(vec2(0.13, 0.29))).level(float(0)).r;
    const trailDisp = centerCrown
      .mul(0.020)
      .sub(rutTrack.mul(0.068))
      .add(vergeBerm.mul(0.038))
      .mul(float(0.78).add(nTrail.mul(0.44)))
      .mul(trailEdge)
      .mul(uIsRedwood);
    const trailCore = smoothstep(hw.mul(0.95), hw.mul(0.30), absD).mul(trailEdge).mul(uIsRedwood);

    const nH1 = texture(noiseTex, pXZ.div(5.2).add(vec2(0.11, 0.37))).level(float(0));
    const nH2 = texture(noiseTex, pXZ.div(1.9).add(vec2(0.61, 0.23))).level(float(0));
    const hummock = nH1.r.mul(0.62).add(nH2.g.mul(0.38)).sub(0.5);
    const floorMacro = hummock.mul(hummockAmp).mul(float(1).sub(trailCore.mul(0.65)));
    return { disp: trailDisp.add(floorMacro).mul(macroMask), trailCore };
  };
  const dResC = evalMacroDisp(worldXZ);
  const dC = dResC.disp;
  const dX = evalMacroDisp(worldXZ.add(vec2(innerStep, 0))).disp;
  const dZ = evalMacroDisp(worldXZ.add(vec2(0, innerStep))).disp;
  const floorH = sampleFloorScanLod(true, worldXZ.mul(0.68), int(WOODLAND_FLOOR_LAYER), float(1.1)).b;
  const mossH = sampleScanLayerLod(true, worldXZ.mul(1.15), int(MOSS_SCAN_LAYER), float(1.1)).b;
  const scanRelief = mix(mossH.sub(0.5), floorH.sub(0.30), uFloorScanOn.mul(max(shelterV, uIsRedwood))).mul(max(uScanOn, uFloorScanOn)).mul(0.048);
  const scanDisp = scanRelief.mul(float(1).sub(dResC.trailCore.mul(0.65))).mul(macroMask);
  const nDisp = normalize(vec3(sub.normal.x.sub(dX.sub(dC).div(innerStep)), sub.normal.y, sub.normal.z.sub(dZ.sub(dC).div(innerStep))));
  const vNearNormal = varying(nDisp, "vNearGroundNormal");
  nearMat.positionNode = vec3(worldXZ.x, sub.height.add(dC).add(scanDisp), worldXZ.y);
  nearMat.colorNode = makeGroundColorNode(true, vNearNormal);

  const nearMesh = new THREE.Mesh(nearGeo, nearMat);
  nearMesh.name = "biome-ground-near";
  nearMesh.receiveShadow = false;
  nearMesh.frustumCulled = false;
  nearMesh.renderOrder = -1;
  nearMesh.visible = false;
  mesh.add(nearMesh);

  let nearDesiredActive = false;
  let nearCx = 0;
  let nearCz = 0;
  let cbtOverrideActive = false;
  let cbtCx = 0;
  let cbtCz = 0;
  let cbtHalf = nearHalf;
  let reflActive = false;
  const canUseNear = grid.width >= nearHalf * 2 + cell * 2 && grid.depth >= nearHalf * 2 + cell * 2;
  const syncNearVisible = () => {
    if (cbtOverrideActive && !reflActive) {
      nearMesh.visible = false;
      uNearCenter.value.set(cbtCx, cbtCz, cbtHalf, 1);
      return;
    }
    const active = canUseNear && nearDesiredActive && !reflActive && uPomStrength.value > 0.01;
    nearMesh.visible = active;
    uNearCenter.value.set(nearCx, nearCz, nearHalf, active ? 1 : 0);
  };

  return {
    mesh,
    nearMesh,
    ready,
    setReflectionClipY(y) {
      uReflClipY.value = y;
      reflActive = y > -9000;
      syncNearVisible();
    },
    setPomStrength(strength) {
      uPomStrength.value = Math.min(1.5, Math.max(0, strength));
      syncNearVisible();
    },
    setCbtBounds(cx, cz, half, active) {
      cbtOverrideActive = Boolean(active);
      cbtCx = cx;
      cbtCz = cz;
      cbtHalf = Math.max(4, half);
      syncNearVisible();
    },
    updateCamera(camX, camY, camZ) {
      if (!canUseNear) {
        nearDesiredActive = false;
        syncNearVisible();
        return;
      }
      const gY = substrate.sampleCpu(camX, camZ).height;
      nearDesiredActive = camY - gY <= 18.0;
      const maxX = x0 + (nx - 1) * cell - nearHalf;
      const maxZ = z0 + (nz - 1) * cell - nearHalf;
      nearCx = Math.min(maxX, Math.max(x0 + nearHalf, x0 + Math.round((camX - x0) / cell) * cell));
      nearCz = Math.min(maxZ, Math.max(z0 + nearHalf, z0 + Math.round((camZ - z0) / cell) * cell));
      syncNearVisible();
    },
    updateLights(sun, sunTint, shadeTint, wetness, snow = 0, autumnTurn = 0, timeS = 0) {
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uWet.value = Math.min(1, Math.max(0, wetness));
      uSnow.value = Math.min(1, Math.max(0, snow));
      uAutumn.value = Math.min(1, Math.max(0, autumnTurn));
      uTime.value = timeS;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (placeholdersOwned) {
        placeholders.albedo.dispose();
        placeholders.normal.dispose();
        placeholdersOwned = false;
      }
      if (floorPlaceholdersOwned) {
        floorPlaceholders.albedo.dispose();
        floorPlaceholders.normal.dispose();
        floorPlaceholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      floorScanLease?.release();
      floorScanLease = null;
      geo.dispose();
      mat.dispose();
      nearGeo.dispose();
      nearMat.dispose();
    },
  };
}
