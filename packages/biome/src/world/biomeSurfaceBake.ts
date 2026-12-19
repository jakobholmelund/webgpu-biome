// Pure CPU geological & province mineral surface baker (zero DOM/Three.js dependencies).
// Shared between `Layer1TileAtlas` synchronous baking and `worldWorker.ts` background streaming.

import { LAYER1_TILE_M } from "./erosionGpu.ts";
import { LITHOLOGY_SPECS, type LithologyId, type MacroWorldConfig, sampleMacroField } from "./macro.ts";
import { clamp01, lerp, smoothstep } from "./noise.ts";
import { computeProvinceWeights } from "./provinces.ts";

export const LAYER1_BIOME_SURFACE_RES = 64; // 16 m texels per 1,024 m tile

const LITHOLOGY_MINERAL_PROPS: Record<LithologyId, { warmth: number; lum: number }> = {
  granite: { warmth: 0.42, lum: 0.48 },
  limestoneKarst: { warmth: 0.52, lum: 0.90 },
  basalt: { warmth: 0.08, lum: 0.16 },
  redSandstone: { warmth: 0.96, lum: 0.56 },
  glacialSlate: { warmth: 0.14, lum: 0.28 },
  alluvialSand: { warmth: 0.72, lum: 0.76 },
};

/** Compute `64x64` RGBA8 mineral warmth, luminance, aridity, and rock-layer hints for tile `(tx, tz)`. */
export function computeBiomeSurfaceRgba8(tx: number, tz: number, config: MacroWorldConfig): Uint8Array {
  const G = 33;
  const gStepM = LAYER1_TILE_M / (G - 1);
  const gWarmth = new Float32Array(G * G);
  const gLum = new Float32Array(G * G);
  const gArid = new Float32Array(G * G);
  const gHint = new Float32Array(G * G);

  for (let gz = 0; gz < G; gz++) {
    const wz = tz * LAYER1_TILE_M + gz * gStepM;
    for (let gx = 0; gx < G; gx++) {
      const wx = tx * LAYER1_TILE_M + gx * gStepM;
      const m = sampleMacroField(wx, wz, config);
      const pw = computeProvinceWeights({
        tempC: m.tempC,
        precip: m.precipitation,
        continentalness: m.continentalness,
        insolation: 0.5,
        saltSpray: m.saltSpray,
        lithology: m.lithology,
      });
      const p0 = LITHOLOGY_MINERAL_PROPS[m.lithology];
      const p1 = LITHOLOGY_MINERAL_PROPS[m.secondaryLithology];
      const rawWarmth = lerp(p0.warmth, p1.warmth, m.lithologyBlend);
      const rawLum = lerp(p0.lum, p1.lum, m.lithologyBlend);
      const baseDry = 1 - smoothstep(0.08, 0.56, m.precipitation);
      const tempDryBoost = 0.72 + 0.35 * smoothstep(8, 25, m.tempC);
      const lithDryBoost = m.lithology === "redSandstone" ? 1.15 : m.lithology === "limestoneKarst" ? 1.08 : 1.0;
      const rawArid = clamp01(baseDry * tempDryBoost * lithDryBoost);
      const rawHint = clamp01(LITHOLOGY_SPECS[m.lithology].bedrockLayerIndex / 5);

      // Anchor geological mineral palettes smoothly to each biogeographic province
      const wRed = pw.redRockSandstoneCanyon;
      const wKarst = pw.mediterraneanLimestoneKarst;
      const wAlp = pw.montaneLarchAlpine + pw.nordicBorealTaiga * 0.7;
      const wPac = pw.pacificCathedralGorge;
      const wTemp = pw.temperateBroadleafValley + pw.autumnContinentalRidge;
      const wProv = wRed + wKarst + wAlp + wPac + wTemp;
      const wBlend = clamp01(wProv * 1.15);

      const provWarmth =
        wProv > 1e-4
          ? (wRed * 0.96 + wKarst * 0.40 + wAlp * 0.14 + wPac * 0.14 + wTemp * 0.42) / wProv
          : rawWarmth;
      const provLum =
        wProv > 1e-4
          ? (wRed * 0.58 + wKarst * 0.92 + wAlp * 0.28 + wPac * 0.20 + wTemp * 0.44) / wProv
          : rawLum;
      const provArid =
        wProv > 1e-4
          ? (wRed * 0.90 + wKarst * 0.68 + wAlp * 0.22 + wPac * 0.04 + wTemp * 0.10) / wProv
          : rawArid;
      const provHint =
        wProv > 1e-4
          ? (wTemp * 0.0 + wAlp * 0.20 + wRed * 0.40 + wKarst * 0.60 + wPac * 0.80) / wProv
          : rawHint;

      const k = gz * G + gx;
      let warmthOut = lerp(rawWarmth, provWarmth, wBlend);
      let aridOut = clamp01(lerp(rawArid, provArid, wBlend * 0.85));
      if (m.lithology === "redSandstone" && m.precipitation < 0.38) {
        warmthOut = Math.max(warmthOut, 0.88 * (1 - m.lithologyBlend * 0.5));
        aridOut = Math.max(aridOut, 0.74);
      }
      let lumOut = lerp(rawLum, provLum, wBlend);
      if (wKarst > 0.25 || (m.tempC > 12 && m.precipitation < 0.36 && m.lithology !== "redSandstone")) {
        lumOut = Math.max(lumOut, 0.80);
        warmthOut = Math.min(warmthOut, 0.45);
      }
      gWarmth[k] = warmthOut;
      gLum[k] = lumOut;
      gArid[k] = aridOut;
      gHint[k] = clamp01(lerp(rawHint, provHint, wBlend * 0.8));
    }
  }

  const res = LAYER1_BIOME_SURFACE_RES;
  const out = new Uint8Array(res * res * 4);
  const scale = (G - 1) / res;
  for (let iz = 0; iz < res; iz++) {
    const fz = (iz + 0.5) * scale;
    const iz0 = Math.min(G - 2, Math.floor(fz));
    const tzF = fz - iz0;
    for (let ix = 0; ix < res; ix++) {
      const fx = (ix + 0.5) * scale;
      const ix0 = Math.min(G - 2, Math.floor(fx));
      const txF = fx - ix0;
      const k00 = iz0 * G + ix0;
      const bilerp = (arr: Float32Array) =>
        lerp(lerp(arr[k00], arr[k00 + 1], txF), lerp(arr[k00 + G], arr[k00 + G + 1], txF), tzF);

      const o = (iz * res + ix) * 4;
      out[o] = Math.round(clamp01(bilerp(gWarmth)) * 255);
      out[o + 1] = Math.round(clamp01(bilerp(gLum)) * 255);
      out[o + 2] = Math.round(clamp01(bilerp(gArid)) * 255);
      out[o + 3] = Math.round(clamp01(bilerp(gHint)) * 255);
    }
  }
  return out;
}
