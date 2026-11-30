// Unified forest floor, mineral substrate, and turf ground mesh.
//
// Shares a single 4-channel seamless noise texture with `webgpu-grass` and stays well
// below WebGPU's 16-sampled-textures-per-stage limit while blending rock scree, coastal
// sand, acid peat, rich loam, deciduous/conifer duff, shaded moss, and `grass.groundColor`.

import * as THREE from "three/webgpu";
import { Discard, Fn, abs, cameraPosition, clamp, dot, exp, float, int, length, max, min, mix, normalWorld, normalize, positionWorld, pow, sin, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { type Grass, type MapSource, NO_GRASS } from "webgpu-grass";
import { type Atmosphere, type Trees } from "webgpu-trees";
import { type BiomeCanopy } from "./canopy.ts";
import { MOSS_SCAN_LAYER, acquireRockScanArrays, makePlaceholderRockArrays } from "webgpu-rocks";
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
  /** Resolves `true` once `.avif` rock/moss/sand PBR scan arrays finish uploading. */
  readonly ready: Promise<boolean>;
  /** Clip fragments below `y` during inverted planar reflection passes (pass `-9999` to disable). */
  setReflectionClipY(y: number): void;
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
  sunAt?: (xz: Vec2, yWorld?: Float) => Float;
  obstacleAt?: (xz: Vec2) => Float;
  recipeId?: string;
  windHeading?: number;
  waterLevel?: number;
  /** Primary regional bedrock layer in `ROCK_SCAN_IDS` (`0..4`, default `0`). */
  bedrockLayer?: number;
  /** Load `.avif` rock/moss/sand PBR scans asynchronously in browser environments (default `true`). */
  scans?: boolean;
}): BiomeGround {
  const { grid, substrate, canopy, trees, grass, map, atmosphere, noiseTex } = opts;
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

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  const uWet = uniform(0);
  const uSnow = uniform(0);
  const uAutumn = uniform(0);
  const uTime = uniform(0);
  const uReflClipY = uniform(-9999);
  const uWaterLevel = uniform(opts.waterLevel ?? -999);
  const uBedrockLayer = uniform(opts.bedrockLayer ?? 0);
  // Encode biome ground identity: [karst, lagoon, heath, windRad] (0 extra textures).
  const isKarst = opts.recipeId === "mediterraneanKarst" ? 1 : 0;
  const isLagoon = opts.recipeId === "palmLagoon" ? 1 : 0;
  const isHeath = opts.recipeId === "danishCoastalHeath" ? 1 : 0;
  const wRad = ((opts.windHeading ?? 225) * Math.PI) / 180;
  const uBiomeGround = uniform(new THREE.Vector4(isKarst, isLagoon, isHeath, wRad));
  const uWindDir = uniform(new THREE.Vector2(Math.sin(wRad), Math.cos(wRad)));

  // Shared race-free `.avif` PBR scan array bindings (`activeAlbedo` + `activeNormal` = 2 texture slots total).
  const placeholders = makePlaceholderRockArrays();
  const uScanOn = uniform(0);
  let activeAlbedo: THREE.DataArrayTexture = placeholders.albedo;
  let activeNormal: THREE.DataArrayTexture = placeholders.normal;
  const scanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleScanLayer = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 => {
    const tNode = texture(isNormal ? activeNormal : activeAlbedo, uvNode);
    scanNodes.push({ node: tNode, isNormal });
    return tNode.depth(layerNode) as unknown as Vec4;
  };
  // 2-tap stochastic dual-grid rotation breaks visible periodicity in close `.avif` scans with zero extra texture bindings.
  const sampleScanUntiled = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">, blend: Float): Vec4 => {
    const uvB = vec2(uvNode.y, uvNode.x.negate()).add(vec2(0.37, 0.71));
    return mix(sampleScanLayer(isNormal, uvNode, layerNode), sampleScanLayer(isNormal, uvB, layerNode), blend) as unknown as Vec4;
  };
  let disposed = false;
  // (The rock scans are shared with the stand's rocks, held until `dispose`; the placeholders are the ground's own until then.)
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  const ready: Promise<boolean> =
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

  const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  mat.colorNode = Fn(() => {
    Discard(positionWorld.y.lessThan(uReflClipY));

    const xz = vec2(positionWorld.x, positionWorld.z);
    const n = normalize(normalWorld);

    const edaphic = substrate.sampleEdaphic(xz);
    const litInfo = canopy.litterAt(xz);
    const shelter = canopy.shelterAt(xz);
    const skyVis = canopy.skyAt(xz);

    // Two scales of seamless tiling noise on XZ, plus triplanar cliff YZ/XY projection.
    const nBroad = texture(noiseTex, xz.div(23.0));
    const nFine = texture(noiseTex, xz.div(3.4).add(vec2(0.17, 0.53)));
    const tileMix = smoothstep(float(0.28), float(0.72), nBroad.a);
    const triAbs = pow(abs(n), vec3(4)).add(vec3(1e-4));
    const triW = triAbs.div(triAbs.x.add(triAbs.y).add(triAbs.z));
    const nCliffYZ = texture(noiseTex, vec2(positionWorld.z, positionWorld.y).div(4.2));
    const nCliffXY = texture(noiseTex, vec2(positionWorld.x, positionWorld.y).div(4.2));
    const nTri = nCliffYZ.mul(triW.x).add(nFine.mul(triW.y)).add(nCliffXY.mul(triW.z));

    const micro = nFine.r.mul(0.6).add(nFine.g.mul(0.4));
    const macro = nBroad.b.mul(0.65).add(nBroad.a.mul(0.35));
    const triGrain = nTri.r.mul(0.58).add(nTri.g.mul(0.42));

    // Shared `.avif` PBR scan layers with stochastic untiling.
    const camDist = length(cameraPosition.sub(positionWorld));
    const microFade = float(1).sub(smoothstep(float(45), float(95), camDist)).mul(uScanOn);

    const sandUv = xz.mul(0.75);
    const sandScanSrgb = sampleScanUntiled(false, sandUv, int(3), tileMix).rgb;
    const sandScanNrm = sampleScanUntiled(true, sandUv, int(3), tileMix);
    const sandLin = pow(max(sandScanSrgb, vec3(0.01)), vec3(2.2));
    // Authentic regional sand & blowout hues (linear RGB): warm cream/coral in palmLagoon, quartz in coastal heath.
    const coralSand = vec3(0.48, 0.43, 0.32);
    const silverSand = vec3(0.41, 0.4, 0.36);
    const stdSand = vec3(0.36, 0.31, 0.22);
    const sandTarget = mix(mix(stdSand, coralSand, uBiomeGround.y), silverSand, uBiomeGround.z);
    const sandLum = max(dot(sandLin, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
    const sandGrain = clamp(float(0.76).add(sandLum.mul(1.15)), float(0.72), float(1.26));
    const sandMatched = mix(sandLin, sandTarget.mul(sandGrain), float(0.9));
    const sandProc = sandTarget.mul(float(0.9).add(micro.mul(0.2)));
    const sandCol = mix(sandProc, sandMatched.mul(float(0.92).add(macro.mul(0.18))), uScanOn);

    const peatCol = mix(vec3(0.065, 0.048, 0.036), vec3(0.048, 0.032, 0.021), uBiomeGround.z).mul(float(0.82).add(micro.mul(0.35)));
    const terraRossaCol = vec3(0.32, 0.145, 0.082).mul(float(0.82).add(micro.mul(0.36)));
    const loamBase = vec3(0.14, 0.1, 0.072).mul(float(0.84).add(macro.mul(0.32)));
    const loamCol = mix(loamBase, terraRossaCol, uBiomeGround.x.mul(smoothstep(float(0.22), float(0.62), edaphic.fertility.add(edaphic.moisture.mul(0.5)))));

    // Coastal heath: dark chocolate peat hags inland (`soilPh < 0.38`) vs wind-scoured quartz blowouts seaward.
    // Palm lagoon: dry ridges/spits are 100% pale coral sand; only wet hollows grade to dark seep humus.
    const lagoonDrySand = uBiomeGround.y.mul(smoothstep(float(0.76), float(0.32), edaphic.moisture));
    const heathBlowSand = uBiomeGround.z.mul(smoothstep(float(0.4), float(0.76), edaphic.exposure)).mul(smoothstep(float(0.32), float(0.52), edaphic.soilPh));
    const sandyShare = clamp(
      smoothstep(float(0.46), float(0.14), edaphic.fertility)
        .mul(smoothstep(float(0.26), float(0.68), edaphic.exposure))
        .add(lagoonDrySand)
        .add(heathBlowSand),
      float(0),
      float(1),
    );
    const peatyShare = clamp(
      smoothstep(float(0.42), float(0.16), edaphic.soilPh)
        .mul(smoothstep(float(0.4), float(0.82), edaphic.moisture).add(uBiomeGround.z.mul(0.28))),
      float(0),
      float(1),
    ).mul(float(1).sub(lagoonDrySand)).mul(float(1).sub(heathBlowSand));
    const limestoneExpo = uBiomeGround.x.mul(smoothstep(float(0.55), float(0.24), edaphic.fertility)).mul(smoothstep(float(0.35), float(0.8), edaphic.exposure));
    const karstPavement = vec3(0.48, 0.45, 0.39).mul(float(0.84).add(micro.mul(0.28)));
    const mineral = mix(mix(mix(loamCol, peatCol, peatyShare), sandCol, sandyShare), karstPavement, limestoneExpo.mul(0.78));

    // Bryophyte moss + species-matched fallen litter platelets & root-collar moss mounds (`MOSS_SCAN_LAYER = 5`).
    const mossUv = xz.mul(1.15);
    const mossScanSrgb = sampleScanUntiled(false, mossUv, int(MOSS_SCAN_LAYER), tileMix).rgb;
    const mossScanNrm = sampleScanUntiled(true, mossUv, int(MOSS_SCAN_LAYER), tileMix);
    const mossLin = pow(max(mossScanSrgb, vec3(0.01)), vec3(2.2));
    const floorCavity = mix(float(1), float(0.72).add(mossScanNrm.a.mul(0.42)), uScanOn);

    const obs = opts.obstacleAt ? opts.obstacleAt(xz) : float(0);
    const driftBoost = clamp(obs.mul(0.75), float(0), float(0.55));
    const leafHueVar = smoothstep(float(0.35), float(0.78), nFine.b);
    const leafBase = mix(vec3(0.15, 0.082, 0.042), vec3(0.26, 0.145, 0.048), leafHueVar.mul(float(0.45).add(uAutumn.mul(0.55))));
    const leafDuff = leafBase.mul(float(0.76).add(micro.mul(0.44))).mul(floorCavity);
    const pineNeedles = mix(vec3(0.11, 0.068, 0.036), vec3(0.23, 0.14, 0.052), smoothstep(float(0.38), float(0.82), nFine.a).mul(float(0.45).add(uAutumn.mul(0.55)).add(uBiomeGround.x.mul(0.35))));
    const palmChaff = vec3(0.41, 0.35, 0.23).mul(float(0.86).add(micro.mul(0.28))).mul(floorCavity);
    const needleDuff = mix(pineNeedles.mul(floorCavity), palmChaff, uBiomeGround.y);
    const duffCol = mix(leafDuff, needleDuff, clamp(litInfo.coniferShare.add(uBiomeGround.y), float(0), float(1)));
    const duffNoise = nFine.g.mul(0.6).add(nBroad.b.mul(0.4)).sub(0.5).mul(0.32);
    const duffGate = smoothstep(float(0.32), float(0.62), clamp(shelter.add(driftBoost), float(0), float(1)));
    const sandyDuffSuppression = mix(
      float(1),
      smoothstep(float(0.62), float(0.86), shelter).mul(smoothstep(float(0.46), float(0.74), edaphic.moisture)),
      sandyShare,
    );
    const duffMask = smoothstep(float(0.16), float(0.62), clamp(litInfo.litter.add(duffNoise).add(driftBoost.mul(0.5)), float(0), float(1)))
      .mul(duffGate)
      .mul(sandyDuffSuppression);
    // Fallen twig/bark micro-splinters, pine cones & wind-banked leaf/frond drifts (0 new textures).
    const nTwigA = texture(noiseTex, vec2(xz.x.mul(1.85).add(xz.y.mul(0.75)), xz.y.mul(0.28).sub(xz.x.mul(0.14))));
    const twigMask = smoothstep(float(0.66), float(0.88), nTwigA.r).mul(smoothstep(float(0.52), float(0.85), nFine.g)).mul(duffMask).mul(float(1).sub(sandyShare.mul(0.85)));
    const coneCell = texture(noiseTex, xz.mul(3.9)).b;
    const coneMask = smoothstep(float(0.82), float(0.93), coneCell).mul(litInfo.coniferShare).mul(duffMask).mul(float(1).sub(sandyShare.mul(0.85)));
    const duffColRich = mix(mix(duffCol, vec3(0.062, 0.042, 0.026), twigMask.mul(0.76)), vec3(0.052, 0.032, 0.018), coneMask.mul(0.72));
    const withDuff = mix(mineral, duffColRich, duffMask.mul(0.94));

    // Bryophyte moss in cool moist shaded hollows and concentrated on heavy root-collar litter rings.
    const collarMoss = smoothstep(float(0.52), float(0.82), litInfo.litter).mul(smoothstep(float(0.28), float(0.68), nFine.r)).mul(0.62);
    const mossSuit = clamp(
      smoothstep(float(0.34), float(0.82), edaphic.moisture)
        .mul(smoothstep(float(0.25), float(0.72), shelter))
        .mul(smoothstep(float(0.35), float(0.75), macro))
        .add(collarMoss),
      float(0),
      float(1),
    );
    const mossProc = vec3(0.095, 0.165, 0.045).mul(float(0.82).add(micro.mul(0.35)));
    const mossCol = mix(mossProc, mossLin.mul(float(0.85).add(macro.mul(0.28))), uScanOn);
    const organicFloor = mix(withDuff, mossCol, mossSuit.mul(0.82));

    // Triplanar `.avif` regional bedrock projection (`bedrockLayer`) + intermediate scree apron.
    const bedLayer = int(uBedrockLayer);
    const pTri = positionWorld.mul(0.28);
    const rockUvX = vec2(pTri.z, pTri.y);
    const rockUvY = vec2(pTri.x, pTri.z);
    const rockUvZ = vec2(pTri.x, pTri.y);

    const rAlbX = sampleScanLayer(false, rockUvX, bedLayer);
    const rAlbY = sampleScanUntiled(false, rockUvY, bedLayer, tileMix);
    const rAlbZ = sampleScanLayer(false, rockUvZ, bedLayer);
    const rockScanLin = pow(max(rAlbX.rgb.mul(triW.x).add(rAlbY.rgb.mul(triW.y)).add(rAlbZ.rgb.mul(triW.z)), vec3(0.01)), vec3(2.2));

    const rNrmX = sampleScanLayer(true, rockUvX, bedLayer);
    const rNrmY = sampleScanUntiled(true, rockUvY, bedLayer, tileMix);
    const rNrmZ = sampleScanLayer(true, rockUvZ, bedLayer);
    const rockCavity = rNrmX.a.mul(triW.x).add(rNrmY.a.mul(triW.y)).add(rNrmZ.a.mul(triW.z));

    const rxOff = rNrmX.rg.mul(2).sub(1);
    const ryOff = rNrmY.rg.mul(2).sub(1);
    const rzOff = rNrmZ.rg.mul(2).sub(1);
    const bumpRock = vec3(float(0), rxOff.y, rxOff.x)
      .mul(triW.x)
      .add(vec3(ryOff.x, float(0), ryOff.y).mul(triW.y))
      .add(vec3(rzOff.x, rzOff.y, float(0)).mul(triW.z))
      .mul(1.15);

    const floorNrmOff = mix(mossScanNrm.rg, sandScanNrm.rg, sandyShare.mul(float(1).sub(duffMask))).mul(2).sub(1);
    const bumpFloor = vec3(floorNrmOff.x, float(0), floorNrmOff.y).mul(mix(float(0.55), float(0.85), mossSuit));

    const screeBand = smoothstep(float(0.905), float(0.86), n.y).mul(smoothstep(float(0.81), float(0.855), n.y));
    const screeScan = pow(max(sampleScanLayer(false, xz.mul(0.85), bedLayer).rgb, vec3(0.01)), vec3(2.2));
    const screeProc = vec3(0.19, 0.185, 0.17).mul(float(0.76).add(triGrain.mul(0.42)));
    const screeCol = mix(screeProc, screeScan.mul(float(0.78).add(micro.mul(0.36))), uScanOn);
    const withScree = mix(organicFloor, screeCol, screeBand.mul(0.84));

    const steep = smoothstep(float(0.87), float(0.77), n.y);
    const tiltedY = positionWorld.y.mul(1.85).add(positionWorld.x.mul(0.14)).add(positionWorld.z.mul(0.11)).add(nBroad.r.mul(1.9));
    const strataWave = sin(tiltedY.mul(6.283)).mul(0.5).add(0.5);
    const cleftShadow = float(1).sub(smoothstep(float(0.28), float(0.08), abs(nTri.b.sub(0.5))).mul(0.28));
    const rockTarget = vec3(0.18, 0.175, 0.17);
    const rockScanLum = max(dot(rockScanLin, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
    const rockScanMatched = rockScanLin.mul(mix(vec3(1, 1, 1), rockTarget.div(rockScanLum), float(0.45)));
    const rockBaseProc = rockTarget.mul(float(0.72).add(strataWave.mul(0.28)).add(triGrain.mul(0.24))).mul(cleftShadow);
    const rockBaseScan = rockScanMatched.mul(float(0.78).add(strataWave.mul(0.24))).mul(float(0.68).add(rockCavity.mul(0.44))).mul(cleftShadow);
    const rockBase = mix(rockBaseProc, rockBaseScan, uScanOn);
    const lichPatch = smoothstep(float(0.56), float(0.78), nTri.a).mul(0.42);
    const rockCol = mix(rockBase, vec3(0.29, 0.28, 0.19), lichPatch);
    const rockAndFloor = mix(withScree, rockCol, steep);

    // Wind-drifted winter snow blanket shedding cleanly off steep mountain crags (`n.y < 0.76`).
    const snowAmt = clamp(uSnow, float(0), float(1));
    const elevSnowBoost = clamp(positionWorld.y.add(2).div(22), float(0), float(0.22));
    const cliffShed = smoothstep(float(0.58), float(0.76), n.y);
    const patchThresh = float(0.72).sub(snowAmt.mul(0.72)).sub(elevSnowBoost.mul(clamp(snowAmt.mul(3), float(0), float(1))));
    const patchSnow = smoothstep(patchThresh.sub(0.22), patchThresh.add(0.16), macro.mul(0.7).add(micro.mul(0.3)));
    const snowMask = clamp(patchSnow.mul(smoothstep(float(0.01), float(0.18), snowAmt)).mul(cliffShed), float(0), float(0.96));
    const snowAlb = vec3(0.86, 0.89, 0.95).mul(float(0.95).add(micro.mul(0.1)));

    // Natural broken sandy/shingle/peat shorelines with capillary dark wet margin, wrack strandline, & caustics.
    const hasWater = step(float(-900), uWaterLevel);
    const aboveWater = positionWorld.y.sub(uWaterLevel);
    const shoreNoise = macro.mul(0.62).add(micro.mul(0.38));
    const shorePocket = smoothstep(float(0.25), float(0.75), shoreNoise);
    const wetReach = mix(float(0.14), float(0.46), shorePocket);
    const wetShore = smoothstep(wetReach, float(-0.04), aboveWater).mul(hasWater);
    const capDark = smoothstep(float(0.18), float(-0.03), aboveWater).mul(hasWater);
    const wrackBand = smoothstep(float(0.08), float(0.18), aboveWater).mul(smoothstep(float(0.32), float(0.2), aboveWater)).mul(smoothstep(float(0.45), float(0.75), nFine.g)).mul(hasWater);
    const slopeGentle = smoothstep(float(0.82), float(0.96), n.y);
    const beachBand = smoothstep(mix(float(0.32), float(0.95), shorePocket), float(0.06), aboveWater)
      .mul(slopeGentle)
      .mul(smoothstep(float(0.9), float(0.3), edaphic.moisture))
      .mul(hasWater);
    const underwaterWash = smoothstep(float(0.12), float(-0.35), aboveWater).mul(hasWater).mul(0.68);
    // Shingle/pebble grain on banks & flats using existing shared noiseTex (0 extra texture bindings).
    const pebbleA = texture(noiseTex, xz.mul(2.4)).r;
    const pebbleB = texture(noiseTex, vec2(xz.y.mul(4.9), xz.x.mul(-5.3))).g;
    const shingleCell = smoothstep(float(0.42), float(0.88), pebbleA.mul(0.6).add(pebbleB.mul(0.4)));
    const shingleCol = mix(screeCol.mul(0.76), screeCol.mul(1.28), shingleCell);
    const bankMaterial = mix(
      sandCol.mul(float(0.88).add(shingleCell.mul(0.2))),
      mix(shingleCol, peatCol, peatyShare.mul(0.72)),
      float(1).sub(sandyShare).mul(float(0.55).add(shorePocket.mul(0.35))),
    );
    const shoreSandMix = clamp(max(beachBand.mul(0.85), underwaterWash), float(0), float(0.92));
    const shoreWashed = mix(
      rockAndFloor,
      mix(bankMaterial, vec3(0.055, 0.042, 0.028), wrackBand.mul(0.55)).mul(mix(float(1.0), float(0.82), smoothstep(float(0.18), float(-0.3), aboveWater))),
      shoreSandMix,
    );
    const bareAlbedo = mix(shoreWashed, snowAlb, snowMask)
      .mul(float(1).sub(uWet.mul(float(1).sub(snowMask)).mul(0.28)))
      .mul(float(1).sub(wetShore.mul(float(1).sub(snowMask)).mul(0.26)))
      .mul(float(1).sub(capDark.mul(float(1).sub(snowMask)).mul(0.34)));

    // Feathered bare-to-grass border across 0.5 m and 1.55 m stand cells (reuses existing map binding, 0 extra textures).
    const m = map.sample(xz);
    const mE = map.sample(xz.add(vec2(0.6, 0)));
    const mW = map.sample(xz.add(vec2(-0.6, 0)));
    const mN = map.sample(xz.add(vec2(0, 0.6)));
    const mS = map.sample(xz.add(vec2(0, -0.6)));
    const inC = step(m.species, float(NO_GRASS - 0.5));
    const standAvg = inC
      .mul(0.4)
      .add(step(mE.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mW.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mN.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mS.species, float(NO_GRASS - 0.5)).mul(0.15));
    const mWE = map.sample(xz.add(vec2(1.55, 0)));
    const mWW = map.sample(xz.add(vec2(-1.55, 0)));
    const mWN = map.sample(xz.add(vec2(0, 1.55)));
    const mWS = map.sample(xz.add(vec2(0, -1.55)));
    const standWide = standAvg
      .mul(0.4)
      .add(step(mWE.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mWW.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mWN.species, float(NO_GRASS - 0.5)).mul(0.15))
      .add(step(mWS.species, float(NO_GRASS - 0.5)).mul(0.15));
    const inStand = smoothstep(float(0.18), float(0.82), standAvg.add(micro.sub(0.5).mul(0.28)));
    const hasGrass = inStand.mul(float(1).sub(smoothstep(float(0.86), float(0.78), n.y)));

    // Close-range domain-warped wind-rippled sand micro-normals on bare dry sand ONLY (`hasGrass = 0`, `<= 8 m`) + scans + shingle bump.
    const bumpMeso = vec3(nBroad.r.sub(0.5), float(0), nBroad.g.sub(0.5)).mul(0.16).mul(float(1).sub(steep));
    const pebbleBump = vec3(pebbleA.sub(0.5), float(0), pebbleB.sub(0.5)).mul(0.28).mul(shoreSandMix).mul(float(1).sub(capDark.mul(0.5))).mul(microFade);
    const crossWind = xz.x.mul(uWindDir.y.negate()).add(xz.y.mul(uWindDir.x));
    const windWarp = sin(crossWind.mul(1.4).add(nBroad.r.mul(5.2))).mul(3.6).add(nFine.r.mul(4.2));
    const windPhase = dot(xz, uWindDir).mul(32.0).add(windWarp);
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
    const nGrass = normalize(n.add(bumpMeso.mul(0.42)));
    const nPerturbed = normalize(n.add(mix(bumpFloor, bumpRock, steep).mul(microFade)).add(bumpMeso).add(pebbleBump).add(sandRippleBump));
    const ndl = max(dot(nPerturbed, uSun), float(0));
    const sunLeft = opts.sunAt ? opts.sunAt(xz, positionWorld.y) : trees.sunAt(xz);
    const dayLight = mix(uShadeTint.mul(skyVis), uSunTint, ndl.mul(sunLeft));
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const halfVec = normalize(uSun.add(viewDir));
    const wetSheen = pow(max(dot(nPerturbed, halfVec), float(0)), float(36)).mul(clamp(uWet.add(wetShore.mul(0.7)), float(0), float(1))).mul(sunLeft).mul(0.16);

    // Albedo-modulated dual-layer noise solar caustics on shallow bright sandy/stony beds (`aboveWater < 0`).
    const subDepth = max(aboveWater.negate(), float(0));
    const cUvA = xz.mul(0.065).add(vec2(uTime.mul(0.022), uTime.mul(-0.017))).add(nFine.rg.sub(0.5).mul(0.08));
    const cUvB = vec2(xz.y.mul(0.072), xz.x.negate().mul(0.068)).add(vec2(uTime.mul(-0.019), uTime.mul(0.024)));
    const cWaveA = abs(texture(noiseTex, cUvA).r.sub(0.5)).mul(2);
    const cWaveB = abs(texture(noiseTex, cUvB).g.sub(0.5)).mul(2);
    const causticCell = pow(clamp(float(1).sub(min(cWaveA, cWaveB)), float(0), float(1)), float(5));
    const sunHigh = smoothstep(float(0.18), float(0.65), uSun.y);
    const causticMask = smoothstep(float(-0.03), float(-0.16), aboveWater)
      .mul(exp(subDepth.negate().mul(1.8)))
      .mul(sunLeft)
      .mul(ndl)
      .mul(sunHigh)
      .mul(float(1).sub(snowMask))
      .mul(hasWater);
    const causticLight = bareAlbedo.mul(uSunTint).mul(causticCell.mul(causticMask).mul(0.55));

    const bareLitBase = bareAlbedo.mul(canopy.tintAt(xz)).mul(dayLight).add(uSunTint.mul(wetSheen)).add(causticLight);
    const snowLit = snowAlb.mul(dayLight);

    // Crushed gravel grit + fallen leaf/twig flecks bridging bare wheel-rut tracks & shrub/boulder verges.
    const onDryLand = smoothstep(float(-0.02), float(0.18), aboveWater).mul(hasWater).add(float(1).sub(hasWater));
    const gritSeed = nFine.r.mul(0.58).add(nTwigA.g.mul(0.42));
    const pebbleSpeck = smoothstep(float(0.56), float(0.84), gritSeed).mul(float(1).sub(snowMask)).mul(onDryLand);
    const rutGravelMask = float(1)
      .sub(inStand)
      .mul(slopeGentle)
      .mul(float(1).sub(beachBand))
      .mul(float(1).sub(smoothstep(float(0.15), float(0.38), sandyShare)))
      .mul(0.48);
    const pebbleAlb = mix(screeCol.mul(0.95), rockBase.mul(1.08), nTwigA.b);
    const bridgedBare = mix(bareAlbedo, mix(pebbleAlb, duffColRich, smoothstep(float(0.15), float(0.55), shelter)), clamp(pebbleSpeck.mul(rutGravelMask), float(0), float(0.65)));
    const bareLit = mix(bareLitBase, bridgedBare.mul(canopy.tintAt(xz)).mul(dayLight).add(uSunTint.mul(wetSheen)).add(causticLight), clamp(rutGravelMask, float(0), float(1)));

    const grassColRaw = grass.groundColor(xz).mul(grass.light(nGrass));
    const drySandUnderTurf = clamp(
      smoothstep(float(0.12), float(0.42), sandyShare).mul(smoothstep(float(0.74), float(0.30), edaphic.moisture)),
      float(0),
      float(1),
    );
    const borderSand = float(1).sub(smoothstep(float(0.18), float(0.92), standWide));
    const sandFloorMix = clamp(
      max(drySandUnderTurf.mul(0.95), smoothstep(float(0.10), float(0.34), sandyShare).mul(borderSand).mul(0.97)),
      float(0),
      float(0.97),
    );
    const sandSurfaceLit = sandCol.mul(canopy.tintAt(xz)).mul(dayLight).mul(float(1).sub(wetShore.mul(0.24)));
    const grassMixedSand = mix(grassColRaw, sandSurfaceLit, sandFloorMix);
    const grassLit = mix(grassMixedSand, snowLit, clamp(snowMask.mul(smoothstep(float(0.25), float(0.78), snowMask)), float(0), float(0.92)));

    // Substrate contact AO darkening right around boulder collars and veteran root flares (0 extra textures).
    const groundContactAo = mix(float(1.0), float(0.46), clamp(obs.mul(0.9), float(0), float(0.85)));
    const combined = mix(bareLit, grassLit, clamp(hasGrass, 0, 1)).mul(groundContactAo);
    return vec4(atmosphere.air(combined, positionWorld) as Vec3, 1);
  })();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "biome-ground";
  mesh.receiveShadow = false;

  return {
    mesh,
    ready,
    setReflectionClipY(y) {
      uReflClipY.value = y;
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
      scanLease?.release();
      scanLease = null;
      geo.dispose();
      mat.dispose();
    },
  };
}
