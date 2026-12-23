// Cambium WebGPU TSL Renderer (`render.ts`).
//
// Renders a `CambiumTree` natively using:
// 1. Welded-collar, buttressed tubular wood mesh with dual-zone 1024px scanned bark, callus stubs, & directional sky/sun AO
// 2. Instanced 3D botanical twigs with scanned alpha-cutout leaves/needle shoots, coverage-preserving mipmaps,
//    coherent multi-level wind, volumetric `sunVis4` canopy shadowing, and backlit subsurface translucency
// 3. Soft baked ground canopy + root-collar contact shadow disc

import * as THREE from "three/webgpu";
import { facingNormal, shootSky, transmittedSky } from "./shootLight.ts";
import {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
  float,
  floor,
  frontFacing,
  instanceIndex,
  length,
  max,
  min,
  mix,
  normalLocal,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  smoothstep,
  storage,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type CambiumTree } from "./simulate.ts";
import { CAMBIUM_SUN_CARDINALS } from "./sky.ts";
import { buildCambiumWoodMesh } from "./mesh.ts";
import { buildTwigPrototypes } from "./twigs.ts";
import { SCAN_LOOKS, type ScanLook, barkSet, leafSet, loadBark, loadLeaves } from "../scans.ts";

type Vec3 = THREE.Node<"vec3">;

export interface CambiumRenderOptions {
  bare?: boolean;
  useScannedBark?: boolean;
  useScannedLeaves?: boolean;
  groundShadow?: boolean;
  barkId?: string;
  groundHeightAt?: (dx: number, dz: number) => number;
  seed?: number;
}

export interface CambiumRenderHandle {
  group: THREE.Group;
  woodTriangles: number;
  twigCount: number;
  twigTriangles: number;
  setBare(bare: boolean): void;
  update(timeS: number, sun: THREE.Vector3, sunTint: THREE.Vector3, shadeTint: THREE.Vector3, wind: THREE.Vector3): void;
  dispose(): void;
}

function hexToLinearVec3(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}

function makePlaceholderTex(r: number, g: number, b: number, a: number, srgb = false): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

const SRGB_TO_LIN = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    lut[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function linToSrgbByte(lin: number): number {
  const c = lin <= 0 ? 0 : lin >= 1 ? 1 : lin;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(s * 255)));
}

/**
 * Generate full coverage-preserving linear-weighted mipmaps (starting at mip 0)
 * so foliage cutouts stay crisp at 25 m – 80 m distances without thinning out or haloing.
 */
function buildCoverageMipmaps(
  baseData: Uint8Array,
  width: number,
  height: number,
  alphaBoost = 1.16,
): { data: Uint8Array; width: number; height: number }[] {
  const mips: { data: Uint8Array; width: number; height: number }[] = [{ data: baseData, width, height }];
  let w = width;
  let h = height;
  let src = baseData;

  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const dst = new Uint8Array(nw * nh * 4);

    for (let y = 0; y < nh; y++) {
      const sy0 = Math.min(h - 1, y * 2);
      const sy1 = Math.min(h - 1, sy0 + 1);
      for (let x = 0; x < nw; x++) {
        const sx0 = Math.min(w - 1, x * 2);
        const sx1 = Math.min(w - 1, sx0 + 1);
        const idx00 = (sy0 * w + sx0) * 4;
        const idx10 = (sy0 * w + sx1) * 4;
        const idx01 = (sy1 * w + sx0) * 4;
        const idx11 = (sy1 * w + sx1) * 4;

        const a00 = src[idx00 + 3];
        const a10 = src[idx10 + 3];
        const a01 = src[idx01 + 3];
        const a11 = src[idx11 + 3];
        const aSum = a00 + a10 + a01 + a11;

        let rLin = 0;
        let gLin = 0;
        let bLin = 0;
        if (aSum > 0) {
          rLin = (SRGB_TO_LIN[src[idx00]] * a00 + SRGB_TO_LIN[src[idx10]] * a10 + SRGB_TO_LIN[src[idx01]] * a01 + SRGB_TO_LIN[src[idx11]] * a11) / aSum;
          gLin = (SRGB_TO_LIN[src[idx00 + 1]] * a00 + SRGB_TO_LIN[src[idx10 + 1]] * a10 + SRGB_TO_LIN[src[idx01 + 1]] * a01 + SRGB_TO_LIN[src[idx11 + 1]] * a11) / aSum;
          bLin = (SRGB_TO_LIN[src[idx00 + 2]] * a00 + SRGB_TO_LIN[src[idx10 + 2]] * a10 + SRGB_TO_LIN[src[idx01 + 2]] * a01 + SRGB_TO_LIN[src[idx11 + 2]] * a11) / aSum;
        } else {
          rLin = (SRGB_TO_LIN[src[idx00]] + SRGB_TO_LIN[src[idx10]] + SRGB_TO_LIN[src[idx01]] + SRGB_TO_LIN[src[idx11]]) * 0.25;
          gLin = (SRGB_TO_LIN[src[idx00 + 1]] + SRGB_TO_LIN[src[idx10 + 1]] + SRGB_TO_LIN[src[idx01 + 1]] + SRGB_TO_LIN[src[idx11 + 1]]) * 0.25;
          bLin = (SRGB_TO_LIN[src[idx00 + 2]] + SRGB_TO_LIN[src[idx10 + 2]] + SRGB_TO_LIN[src[idx01 + 2]] + SRGB_TO_LIN[src[idx11 + 2]]) * 0.25;
        }

        const outIdx = (y * nw + x) * 4;
        dst[outIdx] = linToSrgbByte(rLin);
        dst[outIdx + 1] = linToSrgbByte(gLin);
        dst[outIdx + 2] = linToSrgbByte(bLin);
        dst[outIdx + 3] = Math.min(255, Math.round((aSum * 0.25) * alphaBoost));
      }
    }

    mips.push({ data: dst, width: nw, height: nh });
    src = dst;
    w = nw;
    h = nh;
  }
  return mips;
}

const SUN_DIRS_NORM = CAMBIUM_SUN_CARDINALS.map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());

function resolveScanLook(tree: CambiumTree): ScanLook {
  if (tree.dna.scanSpecies && SCAN_LOOKS[tree.dna.scanSpecies]) {
    return SCAN_LOOKS[tree.dna.scanSpecies];
  }
  if (SCAN_LOOKS[tree.dna.name]) {
    return SCAN_LOOKS[tree.dna.name];
  }
  const n = tree.dna.name.toLowerCase();
  if (n.includes("birch")) return SCAN_LOOKS["Silver birch"];
  if (n.includes("willow")) return SCAN_LOOKS["Weeping willow"];
  if (n.includes("scots")) return SCAN_LOOKS["Scots pine"];
  if (n.includes("stone") && n.includes("pine")) return SCAN_LOOKS["Stone pine"];
  if (n.includes("pine")) return SCAN_LOOKS["Scots pine"];
  if (n.includes("douglas")) return SCAN_LOOKS["Douglas fir"];
  if (n.includes("spruce") || n.includes("fir")) return SCAN_LOOKS.Spruce;
  if (n.includes("beech")) return SCAN_LOOKS.Beech;
  if (n.includes("plane") || n.includes("sycamore")) return SCAN_LOOKS.Plane;
  if (n.includes("live oak")) return SCAN_LOOKS["Coast live oak"];
  if (n.includes("maple")) return SCAN_LOOKS["Sugar maple"];
  if (n.includes("gorse")) return SCAN_LOOKS.Gorse;
  return SCAN_LOOKS.Oak;
}

/**
 * Create a self-contained WebGPU `THREE.Group` rendering a `CambiumTree` with 1024px dual-zone bark,
 * scanned alpha-cutout 3D foliage twigs, directional volumetric shadows, and baked ground shadow.
 */
export function createCambiumGroup(tree: CambiumTree, options?: CambiumRenderOptions): CambiumRenderHandle {
  const group = new THREE.Group();
  group.name = `cambium-${tree.dna.name}`;

  const look = resolveScanLook(tree);
  const bId = options?.barkId ?? look.bark;
  const bSet = barkSet(bId);
  const uId = look.upper?.set;
  const uSet = uId ? barkSet(uId) : undefined;
  const lSet = leafSet(look.leaves);

  const barkScale = look.barkScale ?? 1;
  const barkTileCm: [number, number] = bSet ? [bSet.tileCm[0] * barkScale, bSet.tileCm[1] * barkScale] : [65, 65];
  const upperScale = look.upper?.scale ?? barkScale;
  const upperTileCm: [number, number] = uSet ? [uSet.tileCm[0] * upperScale, uSet.tileCm[1] * upperScale] : barkTileCm;

  const woodMeshData = buildCambiumWoodMesh(tree, {
    groundHeightAt: options?.groundHeightAt,
    barkTileCm,
  });
  const twigProtos = buildTwigPrototypes(tree.dna.twigForm, 3, {
    leafScaleCm: tree.dna.leafScaleCm,
    tipRadiusM: tree.dna.tipRadiusMm / 1000,
    leafDroop: tree.dna.leafDroop,
    seed: options?.seed ?? tree.seed,
    leafSet: options?.useScannedLeaves === false ? undefined : lSet,
    lobeDensity: tree.dna.foliageLobeDensity ?? 0,
  });

  // Shared per-group uniforms updated smoothly each frame
  const uSun = uniform(new THREE.Vector3(0.55, 0.72, 0.42).normalize());
  const uSunWeights = uniform(new THREE.Vector4(0.85, 0.05, 0.05, 0.05));
  const uSunTint = uniform(new THREE.Vector3(1.26, 1.16, 0.98));
  const uShadeTint = uniform(new THREE.Vector3(0.42, 0.52, 0.58));
  const uWind = uniform(new THREE.Vector3(1, 0, 2.5));
  const uTime = uniform(0);
  const uTreeH = uniform(Math.max(1.0, tree.height));
  const uStiff = uniform(tree.dna.woodStiffness);
  const uBarkCol = uniform(hexToLinearVec3(tree.dna.barkColor));
  const uFootCol = uniform(hexToLinearVec3(look.barkFoot ?? tree.dna.barkColor));
  const uUpperCol = uniform(hexToLinearVec3(look.upper?.color ?? tree.dna.barkColor));
  const uBarkMean = uniform(new THREE.Vector3(...(bSet?.meanLinear ?? [0.22, 0.19, 0.16])));
  const uUpperMean = uniform(new THREE.Vector3(...(uSet?.meanLinear ?? bSet?.meanLinear ?? [0.28, 0.25, 0.22])));
  const uUpperUvScale = uniform(new THREE.Vector2(barkTileCm[0] / Math.max(10, upperTileCm[0]), barkTileCm[1] / Math.max(10, upperTileCm[1])));
  const uUpperFrom = uniform(look.upper?.from ?? 0.28);
  const uUpperTo = uniform(look.upper?.to ?? 0.62);
  const uBarkPale = uniform(tree.dna.barkPale);
  const uLeafCol = uniform(hexToLinearVec3(tree.dna.leafColor));
  const uLeafMean = uniform(new THREE.Vector3(...(lSet?.meanLinear ?? [0.24, 0.36, 0.12])));
  const uLeafToneWeight = uniform(lSet?.tone ? 0.62 : 0.46);
  const uThroughTint = uniform(new THREE.Vector3(...tree.dna.throughTint));
  const uBarkOn = uniform(0);
  const uUpperBarkOn = uniform(0);
  const uLeafTexOn = uniform(0);

  const uVolMin = uniform(new THREE.Vector3(...(tree.lightVolume?.min ?? [-8, 0, -8])));
  const uVolSize = uniform(
    new THREE.Vector3(
      Math.max(0.5, tree.lightVolume?.size[0] ?? 16),
      Math.max(0.5, tree.lightVolume?.size[1] ?? 16),
      Math.max(0.5, tree.lightVolume?.size[2] ?? 16),
    ),
  );
  const uTipR = uniform(tree.dna.tipRadiusMm / 1000);
  const lv = tree.lightVolume;
  const volTex = new THREE.DataTexture(
    lv ? lv.data : new Uint8Array(16 * 8 * 4).fill(220),
    lv ? lv.atlasWidth : 16,
    lv ? lv.atlasHeight : 8,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  volTex.colorSpace = THREE.NoColorSpace;
  volTex.wrapS = volTex.wrapT = THREE.ClampToEdgeWrapping;
  volTex.minFilter = THREE.LinearFilter;
  volTex.magFilter = THREE.LinearFilter;
  volTex.generateMipmaps = false;
  volTex.needsUpdate = true;

  const sampleCanopyVolume = (pos: Vec3) => {
    if (!lv || lv.ny !== 16) {
      return {
        volSun: float(0.85),
        volSky: float(0.85),
        crownDepth: float(0.0),
        volScatter: float(0.0),
      };
    }
    const uvw = clamp(pos.sub(uVolMin).div(uVolSize), 0.0, 1.0);
    const sliceF = uvw.y.mul(15.0);
    const s0 = min(floor(sliceF), float(14.0));
    const s1 = s0.add(1.0);
    const fy = clamp(sliceF.sub(s0), 0.0, 1.0);
    const uTile = uvw.x.mul(31.0 / 32.0).add(0.5 / 32.0);
    const vTile = uvw.z.mul(31.0 / 32.0).add(0.5 / 32.0);
    const row0 = floor(s0.mul(0.125));
    const col0 = s0.sub(row0.mul(8.0));
    const row1 = floor(s1.mul(0.125));
    const col1 = s1.sub(row1.mul(8.0));
    const sun0 = texture(volTex, vec2(col0.add(uTile).mul(0.125), row0.add(vTile).mul(0.25)));
    const sun1 = texture(volTex, vec2(col1.add(uTile).mul(0.125), row1.add(vTile).mul(0.25)));
    const meta0 = texture(volTex, vec2(col0.add(uTile).mul(0.125), float(0.5).add(row0.add(vTile).mul(0.25))));
    const meta1 = texture(volTex, vec2(col1.add(uTile).mul(0.125), float(0.5).add(row1.add(vTile).mul(0.25))));
    const volSun4 = mix(sun0, sun1, fy);
    const volMeta = mix(meta0, meta1, fy);
    const volSun = clamp(dot(volSun4, uSunWeights), 0.02, 1.0);
    return {
      volSun,
      volSky: volMeta.x,
      crownDepth: volMeta.y,
      volScatter: volMeta.z,
    };
  };

  // Coherent 2-level wind offset shared between wood mesh and 3D twig origins
  const evalWind = (pos: Vec3, limbAnchor: Vec3): Vec3 => {
    const wDir = normalize(vec3(uWind.x, float(0), uWind.y));
    const speed = uWind.z;
    const gust = float(0.75).add(sin(uTime.mul(0.65).add(dot(pos.xz, vec2(0.08, 0.06)))).mul(0.25));
    const amp = clamp(speed.div(8.5), 0, 1.6).mul(gust).mul(float(1.05).sub(uStiff.mul(0.72)));

    // Primary trunk & crown sway
    const hNorm = clamp(pos.y.div(uTreeH), 0, 1.4);
    const trunkBend = pow(hNorm, float(1.65)).mul(uTreeH).mul(0.055).mul(amp);
    const swayPhase = sin(uTime.mul(1.35).add(hNorm.mul(1.4))).mul(0.35).add(0.65);
    const trunkOff = wDir.mul(trunkBend.mul(swayPhase));

    // Secondary limb oscillation around limb collar anchor
    const hasLimb = smoothstep(float(0.05), float(0.35), limbAnchor.y);
    const rel = pos.sub(limbAnchor);
    const limbDist = length(rel);
    const limbPhase = uTime.mul(float(2.1).add(float(1).sub(uStiff).mul(1.2))).add(dot(limbAnchor.xz, vec2(1.9, 2.7))).add(limbAnchor.y.mul(0.8));
    const limbSide = normalize(cross(wDir, vec3(0, 1, 0)).add(vec3(1e-4, 0, 0)));
    const limbOff = wDir.mul(sin(limbPhase).mul(0.028))
      .add(limbSide.mul(cos(limbPhase.mul(0.83)).mul(0.018)))
      .add(vec3(0, sin(limbPhase.mul(1.15)).mul(0.012), 0))
      .mul(limbDist)
      .mul(amp)
      .mul(hasLimb);

    return trunkOff.add(limbOff);
  };

  // ---- 1. Wood Mesh ----
  const woodGeo = new THREE.BufferGeometry();
  woodGeo.setAttribute("position", new THREE.BufferAttribute(woodMeshData.position, 3));
  woodGeo.setAttribute("normal", new THREE.BufferAttribute(woodMeshData.normal, 3));
  woodGeo.setAttribute("uv", new THREE.BufferAttribute(woodMeshData.uv, 2));
  woodGeo.setAttribute("aWoodMeta", new THREE.BufferAttribute(woodMeshData.aWoodMeta, 4));
  woodGeo.setAttribute("aLimb", new THREE.BufferAttribute(woodMeshData.aLimb, 3));
  woodGeo.setAttribute("aSunVis4", new THREE.BufferAttribute(woodMeshData.aSunVis4, 4));
  woodGeo.setAttribute("aTangent", new THREE.BufferAttribute(woodMeshData.aTangent, 4));
  woodGeo.setIndex(new THREE.BufferAttribute(woodMeshData.index, 1));
  woodGeo.computeBoundingSphere();

  const barkAlbTex = makePlaceholderTex(160, 145, 130, 210, true);
  const barkNrmTex = makePlaceholderTex(128, 128, 128, 255, false);
  const barkUpperAlbTex = makePlaceholderTex(190, 170, 150, 195, true);
  const barkUpperNrmTex = makePlaceholderTex(128, 128, 128, 255, false);
  const woodMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });

  const aWoodMeta = attribute<"vec4">("aWoodMeta", "vec4");
  const aLimbW = attribute<"vec3">("aLimb", "vec3");
  const aSunVisW = attribute<"vec4">("aSunVis4", "vec4");
  const aTanW = attribute<"vec4">("aTangent", "vec4");
  const aUvW = attribute<"vec2">("uv", "vec2");

  const wPosLocal = positionGeometry;
  const wDisplaced = wPosLocal.add(evalWind(wPosLocal, aLimbW));
  woodMat.positionNode = wDisplaced;

  const vWoodBase = varying(wPosLocal, "vWoodBase");
  const vWoodWorld = varying(wDisplaced, "vWoodWorld");
  const vWoodNrm = varying(normalLocal, "vWoodNrm");
  const vWoodTan = varying(aTanW, "vWoodTan");
  const vWoodUv = varying(aUvW, "vWoodUv");
  const vWoodMeta = varying(aWoodMeta, "vWoodMeta");
  const vWoodSunVis = varying(aSunVisW, "vWoodSunVis");

  const barkAlbSample = texture(barkAlbTex, vWoodUv);
  const barkNrmSample = texture(barkNrmTex, vWoodUv);
  const barkUpperAlbSample = texture(barkUpperAlbTex, vWoodUv.mul(uUpperUvScale));
  const barkUpperNrmSample = texture(barkUpperNrmTex, vWoodUv.mul(uUpperUvScale));

  woodMat.colorNode = Fn(() => {
    const baseN = normalize(select(frontFacing, vWoodNrm, vWoodNrm.negate()));
    const skyAo = vWoodMeta.x;
    const radialR = vWoodMeta.z;
    const ownRand = vWoodMeta.w;
    const crotch = clamp(vWoodTan.w, 0.0, 1.0);
    const hFrac = clamp(vWoodWorld.y.div(uTreeH), 0, 1);

    // Radius-driven bark maturity (circumferential strain from shoot tip to buttressed bole)
    const strain = radialR.div(max(uTipR, float(0.002)));
    const barkMaturity = smoothstep(float(2.2), float(14.0), strain);

    // Ragged fissure-guided upper/young bark transition driven smoothly by stem radius & crown height
    const fissureNoise = barkNrmSample.z.sub(0.5).mul(0.24);
    const heightTrans = smoothstep(uUpperFrom, uUpperTo, hFrac.add(fissureNoise));
    const thinBranchMask = float(1.0).sub(smoothstep(float(0.018), float(0.088), radialR.add(fissureNoise.mul(0.022))));
    const upperMask = clamp(max(heightTrans, thinBranchMask), 0, 1).mul(uUpperBarkOn);

    // True orthonormal tangent-space bark normal mapping + furrow relief scaled by radial maturity
    const tOrtho = normalize(vWoodTan.xyz.sub(baseN.mul(dot(vWoodTan.xyz, baseN))).add(vec3(1e-5, 0, 0)));
    const bOrtho = cross(baseN, tOrtho);
    const furrow = sin(vWoodUv.x.mul(28.0).add(sin(vWoodUv.y.mul(6.5)).mul(1.6)));
    const texN0 = barkNrmSample.xy.mul(2.0).sub(1.0);
    const texN1 = barkUpperNrmSample.xy.mul(2.0).sub(1.0);
    const texN = mix(texN0, texN1, upperMask).mul(uBarkOn);
    const bumpScale = mix(float(0.28), float(1.38), barkMaturity).mul(float(1.0).add(crotch.mul(0.28)));
    const uPerturb = texN.x.mul(1.25).add(furrow.mul(0.14).mul(float(1).sub(uBarkOn.mul(0.5)))).mul(bumpScale);
    const vPerturb = texN.y.mul(0.85).mul(bumpScale);
    const n = normalize(baseN.add(tOrtho.mul(uPerturb)).add(bOrtho.mul(vPerturb)));

    // Preserve natural photographic bark contrast & blend smooth periderm on very young shoots
    const lowerTint = mix(uFootCol, uBarkCol, smoothstep(float(0.04), float(0.24), hFrac));
    const retoned0 = barkAlbSample.rgb.div(max(uBarkMean, vec3(0.04))).mul(lowerTint);
    const scan0 = mix(barkAlbSample.rgb, retoned0, float(0.26));

    const retonedU = barkUpperAlbSample.rgb.div(max(uUpperMean, vec3(0.04))).mul(uUpperCol);
    const scanU = mix(barkUpperAlbSample.rgb, retonedU, float(0.32));

    const procLower = lowerTint.mul(1.15).mul(float(1.0).sub(smoothstep(float(-0.2), float(0.9), furrow).mul(0.18)));
    const procPale = mix(procLower, procLower.mul(1.45), smoothstep(float(0.26), float(0.74), hFrac).mul(uBarkPale));
    let barkAlb = mix(procPale, mix(scan0, scanU, upperMask), uBarkOn);

    // Sculpted bark fissure cavity AO scaled by radial maturity + fork-collar ridge darkening
    const scanCavity = clamp(barkNrmSample.z.mul(0.85).add(furrow.mul(0.12)).add(0.12), float(0.0), float(1.0));
    const matureFissure = mix(float(0.54), float(1.16), scanCavity);
    const youngSmooth = mix(float(0.84), float(1.06), scanCavity);
    const fissureAo = mix(youngSmooth, matureFissure, barkMaturity);
    barkAlb = barkAlb.mul(mix(fissureAo, float(1.0), upperMask.mul(0.65).add(uBarkPale.mul(0.25))));
    barkAlb = barkAlb.mul(float(1.0).sub(crotch.mul(0.22)));

    // Subtle olive-brown periderm transition on slender shoots without dedicated upper bark texture
    const youngTint = mix(lowerTint.mul(0.82), vec3(0.25, 0.24, 0.16), float(0.32));
    barkAlb = mix(youngTint, barkAlb, clamp(barkMaturity.add(uUpperBarkOn.mul(0.75)), 0.0, 1.0));

    // Dead self-pruned callus stub heartwood cap (`ownRand < 0`)
    const isStubCap = smoothstep(float(-0.02), float(-0.14), ownRand);
    barkAlb = mix(barkAlb, vec3(0.18, 0.14, 0.11), isStubCap.mul(0.78));

    // Root-collar soil/moss & turf blending near y = 0
    const collarDark = smoothstep(float(0.0), float(0.58), vWoodWorld.y);
    const footTurf = float(1.0).sub(smoothstep(float(0.0), float(0.24), vWoodWorld.y.add(fissureNoise.mul(0.35))));
    const mossMix = clamp(
      footTurf.mul(0.68).add(float(1.0).sub(smoothstep(float(0.05), float(0.55), vWoodWorld.y)).mul(smoothstep(float(0.15), float(0.75), n.y)).mul(0.38)),
      float(0.0),
      float(0.78),
    );
    barkAlb = barkAlb.mul(mix(float(0.54), float(1.0), collarDark));
    barkAlb = mix(barkAlb, vec3(0.13, 0.19, 0.08), mossMix);

    // Per-pixel 3D volumetric canopy umbra & solar transmittance
    const vol = sampleCanopyVolume(vWoodBase);
    const effSky = mix(skyAo, min(skyAo, vol.volSky.mul(1.08)), float(0.75));
    const umbraDepth = smoothstep(float(0.28), float(0.82), vol.crownDepth);
    const woodOcc = mix(
      pow(clamp(effSky, 0.03, 1.0), float(1.35)),
      float(0.82),
      uBarkPale.mul(0.50).mul(float(1.0).sub(umbraDepth.mul(0.65))),
    );
    const shadeFloor = mix(float(0.20), float(0.045), umbraDepth);
    const sunVis = min(clamp(dot(vWoodSunVis, uSunWeights), float(0.02), float(1.0)), vol.volSun.mul(1.12));
    const ndl = clamp(dot(n, uSun).mul(0.84).add(0.16), 0, 1);
    const directLit = ndl.mul(mix(float(0.015), float(1.04), pow(sunVis, float(1.10))));
    const groundBounce = clamp(n.y.negate().mul(0.5).add(0.5), 0, 1)
      .mul(0.22)
      .mul(mix(float(0.42), float(1.0), sunVis))
      .mul(float(1.0).sub(umbraDepth.mul(0.78)))
      .mul(vec3(0.52, 0.56, 0.38));
    let lit = barkAlb.mul(mix(uShadeTint.mul(mix(shadeFloor, float(0.96), woodOcc)), uSunTint, directLit).add(groundBounce));

    // Roughness-modulated bark grazing sheen
    const toEye = normalize(cameraPosition.sub(vWoodWorld));
    const rough = mix(float(0.84), mix(barkAlbSample.a, barkUpperAlbSample.a, upperMask), uBarkOn);
    const halfV = normalize(uSun.add(toEye));
    const specPow = mix(float(4.0), float(22.0), clamp(float(1.0).sub(rough), 0, 1));
    const barkSpec = pow(max(dot(n, halfV), float(0)), specPow).mul(float(0.045).mul(float(1.0).sub(rough))).mul(sunVis);
    lit = lit.add(uSunTint.mul(barkSpec));

    return vec4(lit, 1.0);
  })();

  const woodMesh = new THREE.Mesh(woodGeo, woodMat);
  woodMesh.name = "cambium-wood";
  group.add(woodMesh);

  // ---- 2. Multi-Variant Instanced 3D Twigs with Volumetric Lobe-Normal Foliage Shading ----
  const tw = tree.twigs;
  const leafAlbTex = makePlaceholderTex(140, 175, 90, 255, true);
  const leafNrmTex = makePlaceholderTex(128, 128, 160, 255, false);

  const variantCount = twigProtos.length;
  const buckets: number[][] = Array.from({ length: variantCount }, () => []);
  for (let i = 0; i < tw.count; i++) {
    const vIdx = Math.min(variantCount - 1, Math.max(0, Math.floor(tw.seedVar[i] * variantCount)));
    buckets[vIdx].push(i);
  }
  if (tw.count === 0) buckets[0].push(-1);

  const twigGeos: THREE.BufferGeometry[] = [];
  const twigMats: THREE.MeshBasicNodeMaterial[] = [];
  const twigMeshes: THREE.InstancedMesh[] = [];
  const twigStorageAttrs: THREE.StorageBufferAttribute[] = [];
  const leafAlbSamples: ReturnType<typeof texture>[] = [];
  const leafNrmSamples: ReturnType<typeof texture>[] = [];
  let totalTwigTriangles = 0;
  const anySpriteMapped = twigProtos.some((p) => p.spriteMapped);

  for (let vIdx = 0; vIdx < variantCount; vIdx++) {
    const bucket = buckets[vIdx];
    const hasDummy = bucket.length === 1 && bucket[0] === -1;
    const activeCount = hasDummy ? 0 : bucket.length;
    if (!hasDummy && activeCount === 0) continue;

    const proto = twigProtos[vIdx];
    const twigGeo = new THREE.BufferGeometry();
    twigGeo.setAttribute("position", new THREE.BufferAttribute(proto.position, 3));
    twigGeo.setAttribute("normal", new THREE.BufferAttribute(proto.normal, 3));
    twigGeo.setAttribute("uv", new THREE.BufferAttribute(proto.uv, 2));
    twigGeo.setAttribute("aLeafMeta", new THREE.BufferAttribute(proto.aLeafMeta, 4));
    twigGeo.setIndex(new THREE.BufferAttribute(proto.index, 1));
    twigGeo.computeBoundingSphere();

    const tc = Math.max(1, activeCount);
    const posScaleArr = new Float32Array(tc * 4);
    const tanSkyArr = new Float32Array(tc * 4);
    const upVarArr = new Float32Array(tc * 4);
    const limbRadArr = new Float32Array(tc * 4);
    const sunVisArr = new Float32Array(tc * 4);
    const lobeNrmArr = new Float32Array(tc * 4);

    for (let bi = 0; bi < activeCount; bi++) {
      const i = bucket[bi];
      posScaleArr.set([tw.x[i], tw.y[i], tw.z[i], tw.scale[i]], bi * 4);
      tanSkyArr.set([tw.dx[i], tw.dy[i], tw.dz[i], tw.sky[i]], bi * 4);
      upVarArr.set([tw.ux[i], tw.uy[i], tw.uz[i], tw.seedVar[i]], bi * 4);
      limbRadArr.set([tw.limbX[i], tw.limbY[i], tw.limbZ[i], tw.baseRadius[i]], bi * 4);
      if (tw.sunVis4 && i * 4 + 3 < tw.sunVis4.length) {
        sunVisArr.set([tw.sunVis4[i * 4], tw.sunVis4[i * 4 + 1], tw.sunVis4[i * 4 + 2], tw.sunVis4[i * 4 + 3]], bi * 4);
      } else {
        sunVisArr.set([tw.sky[i], tw.sky[i], tw.sky[i], tw.sky[i]], bi * 4);
      }
      if (tw.lobeNx && i < tw.lobeNx.length) {
        lobeNrmArr.set([tw.lobeNx[i], tw.lobeNy[i], tw.lobeNz[i], tw.crownShell?.[i] ?? 0.65], bi * 4);
      } else {
        const ll = Math.hypot(tw.x[i], tw.y[i] * 0.5 + 1.0, tw.z[i]) || 1;
        lobeNrmArr.set([tw.x[i] / ll, (tw.y[i] * 0.5 + 1.0) / ll, tw.z[i] / ll, 0.35 + 0.65 * tw.sky[i]], bi * 4);
      }
    }

    const posScaleAttr = new THREE.StorageBufferAttribute(posScaleArr, 4);
    const tanSkyAttr = new THREE.StorageBufferAttribute(tanSkyArr, 4);
    const upVarAttr = new THREE.StorageBufferAttribute(upVarArr, 4);
    const limbRadAttr = new THREE.StorageBufferAttribute(limbRadArr, 4);
    const sunVisAttr = new THREE.StorageBufferAttribute(sunVisArr, 4);
    const lobeNrmAttr = new THREE.StorageBufferAttribute(lobeNrmArr, 4);
    twigStorageAttrs.push(posScaleAttr, tanSkyAttr, upVarAttr, limbRadAttr, sunVisAttr, lobeNrmAttr);

    const posScaleBuf = storage(posScaleAttr, "vec4", tc).toReadOnly();
    const tanSkyBuf = storage(tanSkyAttr, "vec4", tc).toReadOnly();
    const upVarBuf = storage(upVarAttr, "vec4", tc).toReadOnly();
    const limbRadBuf = storage(limbRadAttr, "vec4", tc).toReadOnly();
    const sunVisBuf = storage(sunVisAttr, "vec4", tc).toReadOnly();
    const lobeNrmBuf = storage(lobeNrmAttr, "vec4", tc).toReadOnly();

    const twigMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const aLeafMeta = attribute<"vec4">("aLeafMeta", "vec4");

    const instPosScale = posScaleBuf.element(instanceIndex);
    const instTanSky = tanSkyBuf.element(instanceIndex);
    const instUpVar = upVarBuf.element(instanceIndex);
    const instLimbRad = limbRadBuf.element(instanceIndex);
    const instSunVis = sunVisBuf.element(instanceIndex);
    const instLobeNrm = lobeNrmBuf.element(instanceIndex);

    const fwd = normalize(instTanSky.xyz);
    const upRaw = instUpVar.xyz;
    const side = normalize(cross(upRaw, fwd).add(vec3(1e-5, 0, 0)));
    const upVec = cross(fwd, side);

    const tScale = instPosScale.w;
    const localP = positionGeometry.mul(tScale);
    const rotatedP = side.mul(localP.x).add(upVec.mul(localP.y)).add(fwd.mul(localP.z));

    const worldBase = instPosScale.xyz;
    const worldP0 = worldBase.add(rotatedP);

    // Leaf-blade micro-flutter proportional to `flutterWeight` (`aLeafMeta.w`) and wind speed
    const flutterAmp = clamp(uWind.z.div(9.0), 0.05, 1.3).mul(aLeafMeta.w).mul(aLeafMeta.x);
    const flutterWave = sin(uTime.mul(6.4).add(dot(worldBase.xz, vec2(4.3, 5.9))).add(instUpVar.w.mul(23.0)).add(aLeafMeta.z.mul(11.0)));
    const rotatedN = normalize(side.mul(normalLocal.x).add(upVec.mul(normalLocal.y)).add(fwd.mul(normalLocal.z)));

    const displacedTwig = worldP0
      .add(evalWind(worldBase, instLimbRad.xyz))
      .add(rotatedN.mul(flutterWave.mul(flutterAmp).mul(0.022)));

    twigMat.positionNode = displacedTwig;

    const vTwigBase = varying(worldP0, "vTwigBase");
    const vTwigWorld = varying(displacedTwig, "vTwigWorld");
    const vTwigNrm = varying(rotatedN, "vTwigNrm");
    const vTwigUv = varying(uv(), "vTwigUv");
    const vTwigSide = varying(side, "vTwigSide");
    const vTwigFwd = varying(fwd, "vTwigFwd");
    const vLeafMeta = varying(aLeafMeta, "vTwigMeta");
    const vInstSky = varying(instTanSky.w, "vInstSky");
    const vInstVar = varying(instUpVar.w, "vInstVar");
    const vInstSunVis = varying(instSunVis, "vInstSunVis");
    const vLobeN = varying(normalize(instLobeNrm.xyz), "vLobeN");
    const vShell = varying(instLobeNrm.w, "vShell");
    const vClumpShade = varying(clamp(rotatedP.y.mul(2.1).add(0.78), 0.36, 1.14), "vClumpShade");

    const leafAlbSample = texture(leafAlbTex, vTwigUv);
    const leafNrmSample = texture(leafNrmTex, vTwigUv);
    leafAlbSamples.push(leafAlbSample);
    leafNrmSamples.push(leafNrmSample);

    twigMat.colorNode = Fn(() => {
      const isLeaf = vLeafMeta.x;
      // (On wood the slot is its radius: twigs.ts.)
      const trans = vLeafMeta.y.mul(isLeaf);
      const leafSeed = vLeafMeta.z;

      // Alpha cutout for scanned leaf & conifer shoot sprites
      Discard(isLeaf.greaterThan(0.5).and(uLeafTexOn.greaterThan(0.5)).and(leafAlbSample.a.lessThan(0.20)));

      const toEye = normalize(cameraPosition.sub(vTwigWorld));
      const geomN = facingNormal(vTwigNrm, toEye);
      const leafTexN = leafNrmSample.xy.mul(2.0).sub(1.0).mul(isLeaf).mul(uLeafTexOn);
      const n = normalize(geomN.add(vTwigSide.mul(leafTexN.x).add(vTwigFwd.mul(leafTexN.y)).mul(0.45)));
      const macroN = normalize(mix(n, vLobeN, float(0.68)));

      // Per-twig + per-leaf biological color variation
      const varShift = vInstVar.sub(0.5).mul(0.16).add(leafSeed.sub(0.5).mul(0.18));
      const varMul = vec3(float(1).add(varShift.mul(0.45)), float(1).add(varShift.mul(0.85)), float(1).sub(varShift.mul(0.35)));

      const procLeafAlb = uLeafCol.mul(1.10).mul(varMul);
      const retonedLeaf = leafAlbSample.rgb.div(max(uLeafMean, vec3(0.04))).mul(uLeafCol).mul(1.12);
      const scannedLeafAlb = mix(leafAlbSample.rgb.mul(1.14), retonedLeaf, uLeafToneWeight).mul(varMul);
      const leafAlb = mix(procLeafAlb, scannedLeafAlb, uLeafTexOn);

      const twigWoodCol = mix(uBarkCol.mul(0.86), vec3(0.25, 0.23, 0.15), float(0.38));
      const albedo = mix(twigWoodCol, leafAlb, isLeaf);

      // Per-pixel 3D volumetric canopy radiance + instance cleft AO + lobe normals
      const vol = sampleCanopyVolume(vTwigBase);
      const skyAo = clamp(mix(vInstSky, vol.volSky, float(0.52)).mul(float(1.0).sub(vol.crownDepth.mul(0.18))), 0.02, 1.0);
      const instSun = clamp(dot(vInstSunVis, uSunWeights), float(0.03), float(1.0));
      const sunVis = clamp(mix(instSun, vol.volSun, float(0.62)), float(0.02), float(1.0));
      const skyFactor = shootSky(skyAo, vClumpShade, isLeaf);
      const ndl = clamp(dot(macroN, uSun).mul(0.64).add(dot(n, uSun).mul(0.36)).mul(0.88).add(0.12), 0, 1);
      const directLit = ndl.mul(mix(float(0.03), float(1.16), pow(sunVis, float(1.12)))).mul(clamp(vClumpShade, 0.44, 1.12));
      const groundFill = clamp(macroN.y.negate().mul(0.45).add(0.35), 0, 1).mul(0.10).mul(vec3(0.46, 0.56, 0.34));

      let col = albedo.mul(mix(uShadeTint.mul(skyFactor), uSunTint, directLit).add(groundFill));
      const skySheen = clamp(macroN.y.mul(0.65).add(0.35), 0, 1).mul(0.11).mul(skyAo).mul(uShadeTint);
      col = col.add(albedo.mul(skySheen));

      // Volumetric warm multi-scattering inside sunlit outer foliage shells + volume scatter glow
      const scatterTerm = pow(vShell, float(1.20)).mul(0.20).add(vol.volScatter.mul(0.14));
      const multiScatter = albedo.mul(uThroughTint).mul(uSunTint).mul(pow(sunVis, float(0.80))).mul(scatterTerm).mul(isLeaf);
      col = col.add(multiScatter);

      // Subsurface warm translucency modulated by scanned translucency channel (`leafNrm.z`) & `sunVis`
      const backAlign = pow(clamp(dot(toEye.negate(), uSun), 0, 1), float(3.0));
      const thru = max(dot(n, uSun).negate(), float(0)).mul(0.45).add(backAlign.mul(0.85));
      const transFactor = mix(trans, clamp(leafNrmSample.z.mul(1.15), 0.1, 1.0), uLeafTexOn.mul(0.72));
      const skyThrough = transmittedSky(skyAo, n.y, transFactor, float(0), float(1));
      col = col.add(albedo.mul(uThroughTint).mul(uShadeTint).mul(skyThrough).mul(isLeaf));
      const subsurf = albedo.mul(uThroughTint).mul(uSunTint).mul(thru).mul(transFactor).mul(mix(float(0.16), float(1.0), sunVis)).mul(isLeaf).mul(0.46);
      col = col.add(subsurf);

      // Botanical cuticle specular highlight
      const halfV = normalize(uSun.add(toEye));
      const spec = pow(max(dot(n, halfV), float(0)), float(20.0)).mul(0.12).mul(sunVis).mul(isLeaf);
      col = col.add(uSunTint.mul(spec));

      return vec4(col, 1.0);
    })();

    const twigMesh = new THREE.InstancedMesh(twigGeo, twigMat, tc);
    twigMesh.count = activeCount;
    twigMesh.visible = activeCount > 0 && !(options?.bare ?? false);
    twigMesh.frustumCulled = false;
    twigMesh.name = `cambium-twigs-v${vIdx}`;
    group.add(twigMesh);

    twigGeos.push(twigGeo);
    twigMats.push(twigMat);
    twigMeshes.push(twigMesh);
    totalTwigTriangles += activeCount * proto.triangleCount;
  }

  // ---- 3. Soft Baked Ground Canopy + Root-Collar Shadow Disc ----
  let shadowMesh: THREE.Mesh | null = null;
  let shadowGeo: THREE.PlaneGeometry | null = null;
  let shadowMat: THREE.MeshBasicNodeMaterial | null = null;
  let shadowTex: THREE.DataTexture | null = null;

  if (options?.groundShadow !== false && tree.shadowMap) {
    const sm = tree.shadowMap;
    shadowTex = new THREE.DataTexture(sm.data, sm.size, sm.size, THREE.RGBAFormat, THREE.UnsignedByteType);
    shadowTex.colorSpace = THREE.NoColorSpace;
    shadowTex.wrapS = shadowTex.wrapT = THREE.ClampToEdgeWrapping;
    shadowTex.minFilter = THREE.LinearFilter;
    shadowTex.magFilter = THREE.LinearFilter;
    shadowTex.needsUpdate = true;

    shadowGeo = new THREE.PlaneGeometry(sm.radiusM * 2, sm.radiusM * 2);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const invDiam = 1 / Math.max(2, sm.radiusM * 2);
    const hLow = Math.max(1.2, tree.crownBase * 0.65 + tree.height * 0.25);
    const hHigh = Math.max(2.0, tree.crownBase * 0.35 + tree.height * 0.52);
    shadowMat.colorNode = Fn(() => {
      const baseUv = vec2(uv().x, float(1.0).sub(uv().y));
      const sunSlope = vec2(uSun.x, uSun.z).div(max(uSun.y, float(0.30)));
      const uv1 = baseUv.add(sunSlope.mul(float(hLow * invDiam)));
      const uv2 = baseUv.add(sunSlope.mul(float(hHigh * invDiam)));
      const fade1 = smoothstep(float(0.01), float(0.09), uv1.x)
        .mul(smoothstep(float(0.99), float(0.91), uv1.x))
        .mul(smoothstep(float(0.01), float(0.09), uv1.y))
        .mul(smoothstep(float(0.99), float(0.91), uv1.y));
      const fade2 = smoothstep(float(0.01), float(0.09), uv2.x)
        .mul(smoothstep(float(0.99), float(0.91), uv2.x))
        .mul(smoothstep(float(0.01), float(0.09), uv2.y))
        .mul(smoothstep(float(0.99), float(0.91), uv2.y));
      const occ1 = texture(shadowTex!, clamp(uv1, float(0.005), float(0.995))).r.mul(fade1);
      const occ2 = texture(shadowTex!, clamp(uv2, float(0.005), float(0.995))).r.mul(fade2);
      const contact = texture(shadowTex!, clamp(baseUv, float(0.005), float(0.995))).g;
      const projOcc = occ1.mul(0.58).add(occ2.mul(0.42));
      const alpha = clamp(max(projOcc.mul(0.58), contact.mul(0.76)), float(0.0), float(0.62));
      return vec4(vec3(0.03, 0.05, 0.06), alpha);
    })();
    shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    const gY = options?.groundHeightAt ? options.groundHeightAt(0, 0) : 0;
    shadowMesh.position.y = gY + 0.015;
    shadowMesh.renderOrder = -1;
    shadowMesh.name = "cambium-shadow";
    group.add(shadowMesh);
  }

  let disposed = false;
  const createdTextures: THREE.DataTexture[] = [];

  if (options?.useScannedBark !== false) {
    void loadBark(bId, 1024)
      .then(({ albedo, normal }) => {
        if (disposed) return;
        const aTex = new THREE.DataTexture(albedo.data, albedo.width, albedo.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        aTex.colorSpace = THREE.SRGBColorSpace;
        aTex.wrapS = aTex.wrapT = THREE.RepeatWrapping;
        aTex.magFilter = THREE.LinearFilter;
        aTex.minFilter = THREE.LinearMipmapLinearFilter;
        aTex.generateMipmaps = true;
        aTex.anisotropy = 4;
        aTex.needsUpdate = true;

        const nTex = new THREE.DataTexture(normal.data, normal.width, normal.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        nTex.colorSpace = THREE.NoColorSpace;
        nTex.wrapS = nTex.wrapT = THREE.RepeatWrapping;
        nTex.magFilter = THREE.LinearFilter;
        nTex.minFilter = THREE.LinearMipmapLinearFilter;
        nTex.generateMipmaps = true;
        nTex.anisotropy = 4;
        nTex.needsUpdate = true;

        barkAlbSample.value = aTex;
        barkNrmSample.value = nTex;
        createdTextures.push(aTex, nTex);
        uBarkOn.value = 1;
      })
      .catch(() => {});

    if (uId && uId !== bId) {
      void loadBark(uId, 1024)
        .then(({ albedo, normal }) => {
          if (disposed) return;
          const aTex = new THREE.DataTexture(albedo.data, albedo.width, albedo.height, THREE.RGBAFormat, THREE.UnsignedByteType);
          aTex.colorSpace = THREE.SRGBColorSpace;
          aTex.wrapS = aTex.wrapT = THREE.RepeatWrapping;
          aTex.magFilter = THREE.LinearFilter;
          aTex.minFilter = THREE.LinearMipmapLinearFilter;
          aTex.generateMipmaps = true;
          aTex.anisotropy = 4;
          aTex.needsUpdate = true;

          const nTex = new THREE.DataTexture(normal.data, normal.width, normal.height, THREE.RGBAFormat, THREE.UnsignedByteType);
          nTex.colorSpace = THREE.NoColorSpace;
          nTex.wrapS = nTex.wrapT = THREE.RepeatWrapping;
          nTex.magFilter = THREE.LinearFilter;
          nTex.minFilter = THREE.LinearMipmapLinearFilter;
          nTex.generateMipmaps = true;
          nTex.anisotropy = 4;
          nTex.needsUpdate = true;

          barkUpperAlbSample.value = aTex;
          barkUpperNrmSample.value = nTex;
          createdTextures.push(aTex, nTex);
          uUpperBarkOn.value = 1;
        })
        .catch(() => {});
    }
  }

  if (options?.useScannedLeaves !== false && look.leaves && anySpriteMapped) {
    void loadLeaves(look.leaves)
      .then(({ albedo, normal }) => {
        if (disposed) return;
        const aTex = new THREE.DataTexture(albedo.data, albedo.width, albedo.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        aTex.mipmaps = buildCoverageMipmaps(albedo.data, albedo.width, albedo.height, 1.34) as unknown as ImageData[];
        aTex.generateMipmaps = false;
        aTex.colorSpace = THREE.SRGBColorSpace;
        aTex.wrapS = aTex.wrapT = THREE.ClampToEdgeWrapping;
        aTex.magFilter = THREE.LinearFilter;
        aTex.minFilter = THREE.LinearMipmapLinearFilter;
        aTex.anisotropy = 4;
        aTex.needsUpdate = true;

        const nTex = new THREE.DataTexture(normal.data, normal.width, normal.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        nTex.colorSpace = THREE.NoColorSpace;
        nTex.wrapS = nTex.wrapT = THREE.ClampToEdgeWrapping;
        nTex.magFilter = THREE.LinearFilter;
        nTex.minFilter = THREE.LinearMipmapLinearFilter;
        nTex.generateMipmaps = true;
        nTex.anisotropy = 4;
        nTex.needsUpdate = true;

        for (const s of leafAlbSamples) s.value = aTex;
        for (const s of leafNrmSamples) s.value = nTex;
        createdTextures.push(aTex, nTex);
        uLeafTexOn.value = 1;
      })
      .catch(() => {});
  }

  return {
    group,
    woodTriangles: woodMeshData.triangleCount,
    twigCount: tw.count,
    twigTriangles: totalTwigTriangles,
    setBare(bare: boolean) {
      for (const m of twigMeshes) m.visible = m.count > 0 && !bare;
    },
    update(timeS: number, sun: THREE.Vector3, sunTint: THREE.Vector3, shadeTint: THREE.Vector3, wind: THREE.Vector3) {
      uTime.value = timeS;
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uWind.value.copy(wind);

      const s = uSun.value;
      const w0 = Math.max(0.02, s.dot(SUN_DIRS_NORM[0])) ** 2;
      const w1 = Math.max(0.02, s.dot(SUN_DIRS_NORM[1])) ** 2;
      const w2 = Math.max(0.02, s.dot(SUN_DIRS_NORM[2])) ** 2;
      const w3 = Math.max(0.02, s.dot(SUN_DIRS_NORM[3])) ** 2;
      const wSum = w0 + w1 + w2 + w3;
      uSunWeights.value.set(w0 / wSum, w1 / wSum, w2 / wSum, w3 / wSum);
    },
    dispose() {
      disposed = true;
      woodGeo.dispose();
      woodMat.dispose();
      for (const a of twigStorageAttrs) a.dispose();
      for (const m of twigMeshes) m.dispose();
      for (const g of twigGeos) g.dispose();
      for (const m of twigMats) m.dispose();
      shadowGeo?.dispose();
      shadowMat?.dispose();
      shadowTex?.dispose();
      volTex.dispose();
      barkAlbTex.dispose();
      barkNrmTex.dispose();
      barkUpperAlbTex.dispose();
      barkUpperNrmTex.dispose();
      leafAlbTex.dispose();
      leafNrmTex.dispose();
      for (const tex of createdTextures) tex.dispose();
    },
  };
}
