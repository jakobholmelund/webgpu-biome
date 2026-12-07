import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_SPECIES,
  CAMBIUM_ARCHETYPES,
  decodeCambiumDna,
  encodeCambiumDna,
  simulateCambiumTree,
  speciesToCambiumDna,
} from "../src/index.ts";

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): string {
  const pad = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function meanFloat32(arr: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return arr.length > 0 ? sum / arr.length : 0;
}

test("Ethylene DNA genes: legacy 47-gene CDNA1- decode and 49-gene round-trip", () => {
  const pine = CAMBIUM_ARCHETYPES.find((d) => d.name === "Scots Pine")!;
  const encoded49 = encodeCambiumDna(pine);
  assert.ok(encoded49.startsWith("CDNA1-"));

  const payload = JSON.parse(fromBase64Url(encoded49.slice(6))) as {
    v: number;
    n?: string;
    p?: number;
    tf?: number;
    lc?: string;
    bc?: string;
    tt?: [number, number, number];
    ss?: string;
    g: number[];
  };
  assert.equal(payload.g.length, 49, "Encoded Cambium DNA carries 49 numeric genes");

  const decoded49 = decodeCambiumDna(encoded49);
  assert.ok(Math.abs(decoded49.ethyleneSensitivity - pine.ethyleneSensitivity) < 1e-3);
  assert.ok(Math.abs(decoded49.thigmoThickening - pine.thigmoThickening) < 1e-3);

  // Legacy 47-gene CDNA1- code (pre-ethylene) must decode cleanly without throwing
  const legacyPayload = { ...payload, g: payload.g.slice(0, 47) };
  const legacyCode = `CDNA1-${toBase64Url(JSON.stringify(legacyPayload))}`;
  const decodedLegacy = decodeCambiumDna(legacyCode);
  assert.equal(decodedLegacy.name, pine.name);
  assert.ok(Math.abs(decodedLegacy.matureHeight - pine.matureHeight) < 1e-3);
  assert.ok(decodedLegacy.ethyleneSensitivity >= 0 && decodedLegacy.ethyleneSensitivity <= 1);
  assert.ok(decodedLegacy.thigmoThickening >= 0 && decodedLegacy.thigmoThickening <= 1);

  for (const arch of CAMBIUM_ARCHETYPES) {
    const rt = decodeCambiumDna(encodeCambiumDna(arch));
    assert.ok(Math.abs(rt.ethyleneSensitivity - arch.ethyleneSensitivity) < 1e-3);
    assert.ok(Math.abs(rt.thigmoThickening - arch.thigmoThickening) < 1e-3);
  }

  for (const sp of ALL_SPECIES) {
    const dna = speciesToCambiumDna(sp);
    assert.ok(dna.ethyleneSensitivity >= 0 && dna.ethyleneSensitivity <= 1, `${sp.name}: ethyleneSensitivity in [0,1]`);
    assert.ok(dna.thigmoThickening >= 0 && dna.thigmoThickening <= 1, `${sp.name}: thigmoThickening in [0,1]`);
  }
});

test("Thigmomorphogenesis: chronic wind stunts height, boosts trunkRadius/height, flags crown +X, and raises nodeEthylene", () => {
  for (const name of ["Scots Pine", "Pedunculate Oak"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    const calm = simulateCambiumTree(dna, 42, { years: dna.matureYears, windBias: [0, 0], computeShadows: false });
    const windy = simulateCambiumTree(dna, 42, { years: dna.matureYears, windBias: [0.85, 0], computeShadows: false });

    assert.equal(windy.nodeEthylene.length, windy.skeleton.count);
    assert.equal(windy.twigs.ethylene.length, windy.twigs.count);

    assert.ok(
      windy.height < calm.height,
      `${name}: wind stunts height (${windy.height.toFixed(2)}m < ${calm.height.toFixed(2)}m)`,
    );

    const calmRatio = calm.trunkRadius / calm.height;
    const windyRatio = windy.trunkRadius / windy.height;
    assert.ok(
      windyRatio > calmRatio,
      `${name}: wind raises trunkRadius/height (${windyRatio.toFixed(4)} > ${calmRatio.toFixed(4)})`,
    );

    const calmCentroidX = meanFloat32(calm.twigs.x);
    const windyCentroidX = meanFloat32(windy.twigs.x);
    assert.ok(
      windyCentroidX > calmCentroidX + 0.35,
      `${name}: wind flags crown centroid +X (${windyCentroidX.toFixed(2)}m > ${calmCentroidX.toFixed(2)}m)`,
    );

    const calmEth = meanFloat32(calm.nodeEthylene);
    const windyEth = meanFloat32(windy.nodeEthylene);
    assert.ok(
      windyEth > calmEth + 0.08,
      `${name}: wind increases mean nodeEthylene (${windyEth.toFixed(3)} > ${calmEth.toFixed(3)})`,
    );

    // Bitwise determinism with windBias
    const windy2 = simulateCambiumTree(dna, 42, { years: dna.matureYears, windBias: [0.85, 0], computeShadows: false });
    assert.deepEqual(windy.nodeEthylene, windy2.nodeEthylene);
    assert.deepEqual(windy.twigs.ethylene, windy2.twigs.ethylene);
  }
});

test("Shade senescence ethylene: shaded inner nodes exceed bright upper canopy tips under zero wind", () => {
  for (const name of ["Pedunculate Oak", "European Beech", "Norway Spruce"]) {
    const dna = CAMBIUM_ARCHETYPES.find((d) => d.name === name)!;
    const tree = simulateCambiumTree(dna, 42, { years: dna.matureYears, windBias: [0, 0], computeShadows: false });

    let shadedEthSum = 0;
    let shadedCount = 0;
    let brightTipEthSum = 0;
    let brightTipCount = 0;

    for (let k = 0; k < tree.twigs.count; k++) {
      const eth = tree.twigs.ethylene[k];
      const ni = tree.twigs.nodeIndex[k];
      assert.ok(eth >= 0 && eth <= 0.88 + 1e-6, `${name}: retained twig ethylene ${eth.toFixed(3)} <= 0.88`);
      assert.ok(Math.abs(eth - tree.nodeEthylene[ni]) < 1e-6, `${name}: twig ethylene matches nodeEthylene`);

      if (tree.twigs.sky[k] < 0.22 && tree.twigs.y[k] < tree.height * 0.72) {
        shadedEthSum += eth;
        shadedCount++;
      } else if (tree.twigs.sky[k] > 0.36 && tree.twigs.y[k] > tree.height * 0.72) {
        brightTipEthSum += eth;
        brightTipCount++;
      }
    }

    // Also verify skeleton-level shaded interior nodes vs bright upper tips
    let skShadedSum = 0;
    let skShadedCnt = 0;
    let skBrightSum = 0;
    let skBrightCnt = 0;
    for (let i = 1; i < tree.skeleton.count; i++) {
      if (tree.nodeState[i] !== 1) continue;
      const e = tree.nodeEthylene[i];
      assert.ok(e >= 0 && e <= 1);
      if (tree.skeleton.order[i] >= 1 && tree.skeleton.y[i] < tree.height * 0.65 && tree.nodeSunVis4[i * 4] < 0.22) {
        skShadedSum += e;
        skShadedCnt++;
      } else if (tree.skeleton.y[i] > tree.height * 0.72 && tree.nodeSunVis4[i * 4] > 0.36) {
        skBrightSum += e;
        skBrightCnt++;
      }
    }

    assert.ok(shadedCount > 0 && brightTipCount > 0, `${name}: has both shaded inner twigs (${shadedCount}) and bright upper twigs (${brightTipCount})`);
    const shadedMean = shadedEthSum / shadedCount;
    const brightMean = brightTipEthSum / brightTipCount;
    assert.ok(
      shadedMean > brightMean,
      `${name}: shaded inner twigs ethylene (${shadedMean.toFixed(3)}) > bright upper tips (${brightMean.toFixed(3)})`,
    );
    assert.ok(skShadedCnt > 0 && skBrightCnt > 0, `${name}: has both shaded inner and bright upper nodes`);
    const skShadedMean = skShadedSum / skShadedCnt;
    const skBrightMean = skBrightSum / skBrightCnt;
    assert.ok(
      skShadedMean > skBrightMean,
      `${name}: shaded inner skeleton nodes (${skShadedMean.toFixed(3)}) > bright upper tips (${skBrightMean.toFixed(3)})`,
    );
  }
});
